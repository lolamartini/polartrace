//! Element drawings and CAD export.
//!
//! The optical elements are read from the prescription: a lens is a row whose
//! material after it is not the ambient medium, together with the next row
//! (cemented groups give one element per glass); a mirror is a mirror row with
//! a substrate behind it (`mirror_thickness`, default a third of its radius, on
//! the side away from the incoming light). Each surface ends at its clear
//! aperture; a flat annulus carries it out to the element's radius (the larger
//! clear aperture plus `edge_margin`), and a cylinder joins the two rims.
//!
//! * `drawing`: an SVG element drawing (meridional section with the centre and
//!   edge thickness and diameter dimensioned, surface data, ISO 10110 style
//!   tolerance codes) for one element, plus the data of every element.
//! * `cad_export`: `format` `"stl"` (ASCII, any surface shape, `segments`
//!   around and `rings` across each surface) or `"step"` (AP214 B-rep with exact
//!   spherical, flat and cylindrical faces; needs spheres or flats on a common
//!   axis). Coordinates are global, in mm.
//!
//! Numbers are written with a fixed number of decimals by [`fmt`], which both
//! engines implement identically, so the text matches between them.
use super::*;
use pt_core::surface::Surface;

/// Fixed-point text with `d` decimals, rounding half away from zero; no "-0".
pub fn fmt(x: f64, d: usize) -> String {
    if !x.is_finite() {
        return "0".into();
    }
    let p = 10f64.powi(d as i32);
    let v = (x.abs() * p).round();
    if v == 0.0 {
        return if d == 0 { "0".into() } else { format!("0.{}", "0".repeat(d)) };
    }
    let mut s = format!("{}", v as u64);
    if d > 0 {
        while s.len() < d + 1 {
            s.insert(0, '0');
        }
        s.insert(s.len() - d, '.');
    }
    if x < 0.0 {
        s.insert(0, '-');
    }
    s
}

struct Elem {
    mirror: bool,
    front: usize,
    back: Option<usize>,
    /// Mirror substrate: back plane z in the front frame.
    zb: f64,
    rmax: f64,
    sd_f: f64,
    sd_b: f64,
}

fn extent(s: &Surface) -> Option<f64> {
    s.aperture.extent().map(|(a, b)| a.max(b)).filter(|r| *r > 0.0 && r.is_finite())
}

fn sag(s: &Surface, x: f64, y: f64) -> Result<f64, String> {
    s.intersect_local(&V3::new(x, y, -1.0e3), &V3::z()).map(|h| h.1.z).ok_or_else(|| format!("surface {} has no sag at ({x:.3}, {y:.3})", s.name))
}

fn glob(s: &Surface, p: V3) -> V3 {
    s.origin + s.rotation * p
}

fn elements(p: &Prescription, sys: &System, wl: f64, req: &Value) -> Result<Vec<Elem>, String> {
    let n_amb = sys.ambient.index(wl).re;
    let margin = req.get("edge_margin").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0);
    let mut out = vec![];
    let n = p.rows.len();
    for i in 0..n.saturating_sub(1) {
        let row = &p.rows[i];
        if row.nonsequential {
            continue;
        }
        let s = &sys.surfaces[i];
        if row.mirror {
            let sd = extent(s).ok_or_else(|| format!("mirror on row {} needs a clear aperture", i + 1))?;
            let rmax = sd + margin;
            let dir = if i > 0 && p.rows[i - 1].thickness < 0.0 { -1.0 } else { 1.0 };
            let tsub = req.get("mirror_thickness").and_then(|v| v.as_f64()).filter(|t| *t > 0.0).unwrap_or(rmax / 3.0);
            let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
            for j in 0..64 {
                let a = 2.0 * std::f64::consts::PI * j as f64 / 64.0;
                let z = sag(s, sd * a.cos(), sd * a.sin())?;
                lo = lo.min(z);
                hi = hi.max(z);
            }
            let zb = if dir > 0.0 { hi.max(0.0) + tsub } else { lo.min(0.0) - tsub };
            out.push(Elem { mirror: true, front: i, back: None, zb, rmax, sd_f: sd, sd_b: rmax });
            continue;
        }
        let glassy = (row.material.index(wl).re - n_amb).abs() > 1e-6;
        if glassy && i + 1 < n {
            let sd_f = extent(s).ok_or_else(|| format!("row {} needs a clear aperture (semi-diameter) for its element", i + 1))?;
            // a medium that runs up to the image plane (an encapsulant, an immersion layer) takes the front aperture there
            let sd_b = extent(&sys.surfaces[i + 1])
                .or(if i + 1 == n - 1 { Some(sd_f) } else { None })
                .ok_or_else(|| format!("row {} needs a clear aperture (semi-diameter) for its element", i + 2))?;
            out.push(Elem { mirror: false, front: i, back: Some(i + 1), zb: 0.0, rmax: sd_f.max(sd_b) + margin, sd_f, sd_b });
        }
    }
    if out.is_empty() {
        return Err("no lens or mirror elements (rows with glass after them, or mirrors, with clear apertures)".into());
    }
    Ok(out)
}

/// Closed triangle mesh of one element (global coordinates, outward normals).
fn mesh(sys: &System, e: &Elem, na: usize, nr: usize) -> Result<Vec<[V3; 3]>, String> {
    let sf = &sys.surfaces[e.front];
    let ang = |j: usize| 2.0 * std::f64::consts::PI * (j % na) as f64 / na as f64;
    // front cap rings (local front frame)
    let ring = |s: &Surface, r: f64| -> Result<Vec<V3>, String> {
        (0..na).map(|j| { let (c, sn) = (ang(j).cos(), ang(j).sin()); sag(s, r * c, r * sn).map(|z| V3::new(r * c, r * sn, z)) }).collect()
    };
    let mut tris: Vec<[V3; 3]> = vec![];
    // one side: cap rings 0..=nr, then out to rmax; `sign` +1 = normals toward +z of that frame
    let mut side = |s: &Surface, sd: f64, sign: f64, flat_z: Option<f64>| -> Result<Vec<V3>, String> {
        let mut rings: Vec<Vec<V3>> = vec![];
        let c0 = match flat_z { Some(z) => V3::new(0.0, 0.0, z), None => V3::new(0.0, 0.0, sag(s, 0.0, 0.0)?) };
        for k in 1..=nr {
            let r = sd * k as f64 / nr as f64;
            rings.push(match flat_z { Some(z) => (0..na).map(|j| V3::new(r * ang(j).cos(), r * ang(j).sin(), z)).collect(), None => ring(s, r)? });
        }
        if e.rmax > sd + 1e-9 {
            let last = rings.last().unwrap().clone();
            rings.push(last.iter().enumerate().map(|(j, q)| V3::new(e.rmax * ang(j).cos(), e.rmax * ang(j).sin(), q.z)).collect());
        }
        let g = |q: &V3| glob(s, *q);
        let c0g = g(&c0);
        let add = |t: &mut Vec<[V3; 3]>, a: V3, b: V3, c: V3| if sign > 0.0 { t.push([a, b, c]) } else { t.push([a, c, b]) };
        for j in 0..na {
            add(&mut tris, c0g, g(&rings[0][j]), g(&rings[0][(j + 1) % na]));
        }
        for k in 0..rings.len() - 1 {
            for j in 0..na {
                let (i0, o0, o1, i1) = (g(&rings[k][j]), g(&rings[k + 1][j]), g(&rings[k + 1][(j + 1) % na]), g(&rings[k][(j + 1) % na]));
                add(&mut tris, i0, o0, o1);
                add(&mut tris, i0, o1, i1);
            }
        }
        Ok(rings.last().unwrap().iter().map(g).collect())
    };
    let front_rim = side(sf, e.sd_f, -1.0, None)?;
    let back_rim = match e.back {
        Some(b) => side(&sys.surfaces[b], e.sd_b, 1.0, None)?,
        None => side(sf, e.rmax, 1.0, Some(e.zb))?,
    };
    for j in 0..na {
        let (f0, f1, b0, b1) = (front_rim[j], front_rim[(j + 1) % na], back_rim[j], back_rim[(j + 1) % na]);
        tris.push([f0, f1, b1]);
        tris.push([f0, b1, b0]);
    }
    let vol: f64 = tris.iter().map(|t| t[0].dot(&t[1].cross(&t[2]))).sum();
    if vol < 0.0 {
        for t in tris.iter_mut() {
            t.swap(1, 2);
        }
    }
    Ok(tris)
}

fn volume(tris: &[[V3; 3]]) -> f64 {
    tris.iter().map(|t| t[0].dot(&t[1].cross(&t[2]))).sum::<f64>() / 6.0
}

fn material_name(p: &Prescription, i: usize, req: &Value) -> String {
    if let Some(s) = req["material_names"][i].as_str() {
        return s.to_string();
    }
    match &p.rows[i].material {
        pt_core::material::Material::Catalog { name } | pt_core::material::Material::Zemax { name, .. } => name.clone(),
        pt_core::material::Material::Constant { n, .. } => format!("n = {}", fmt(*n, 4)),
        _ => "glass".into(),
    }
}

/// Element summaries (numbers) shared by both commands.
fn summary(p: &Prescription, sys: &System, e: &Elem, req: &Value, na: usize, nr: usize) -> Result<Value, String> {
    let sf = &sys.surfaces[e.front];
    let z1 = sag(sf, 0.0, e.sd_f)?;
    let (ct, et, z2) = match e.back {
        Some(b) => {
            let sb = &sys.surfaces[b];
            let zb = sag(sb, 0.0, e.sd_b)?;
            let back_v = sf.rotation.transpose() * (glob(sb, V3::new(0.0, 0.0, sag(sb, 0.0, 0.0)?)) - sf.origin);
            let back_r = sf.rotation.transpose() * (glob(sb, V3::new(0.0, e.sd_b, zb)) - sf.origin);
            (back_v.z - sag(sf, 0.0, 0.0)?, back_r.z - z1, zb)
        }
        None => (e.zb.abs(), (e.zb - z1).abs(), e.zb),
    };
    let tris = mesh(sys, e, na, nr)?;
    let rr = |i: usize| p.rows[i].radius.filter(|r| r.is_finite() && *r != 0.0);
    Ok(json!({"kind": if e.mirror { "mirror" } else { "lens" }, "front": e.front, "back": e.back, "material": material_name(p, e.front, req),
        "radius_front": rr(e.front), "radius_back": e.back.and_then(rr), "sd_front": e.sd_f, "sd_back": e.sd_b, "diameter": 2.0 * e.rmax,
        "center_thickness": ct, "edge_thickness": et, "sag_front": z1, "sag_back": z2, "volume_mm3": volume(&tris)}))
}

fn stl(sys: &System, els: &[Elem], name: &str, na: usize, nr: usize) -> Result<String, String> {
    let mut s = format!("solid {name}\n");
    for e in els {
        for t in mesh(sys, e, na, nr)? {
            let nv = (t[1] - t[0]).cross(&(t[2] - t[0]));
            let l = nv.norm();
            let nv = if l > 0.0 { nv / l } else { V3::zeros() };
            s += &format!("facet normal {} {} {}\n outer loop\n", fmt(nv.x, 6), fmt(nv.y, 6), fmt(nv.z, 6));
            for q in &t {
                s += &format!("  vertex {} {} {}\n", fmt(q.x, 6), fmt(q.y, 6), fmt(q.z, 6));
            }
            s += " endloop\nendfacet\n";
        }
    }
    s += &format!("endsolid {name}\n");
    Ok(s)
}

struct Step {
    lines: Vec<String>,
}
impl Step {
    fn add(&mut self, s: String) -> usize {
        self.lines.push(s);
        self.lines.len()
    }
    fn pt(&mut self, p: V3) -> usize {
        self.add(format!("CARTESIAN_POINT('',({},{},{}))", fmt(p.x, 6), fmt(p.y, 6), fmt(p.z, 6)))
    }
    fn dir(&mut self, d: V3) -> usize {
        self.add(format!("DIRECTION('',({},{},{}))", fmt(d.x, 9), fmt(d.y, 9), fmt(d.z, 9)))
    }
    fn ax(&mut self, o: V3, z: V3, x: V3) -> usize {
        let (a, b, c) = (self.pt(o), self.dir(z), self.dir(x));
        self.add(format!("AXIS2_PLACEMENT_3D('',#{a},#{b},#{c})"))
    }
}

/// B-rep of one element whose faces are spheres or planes on the front surface's axis.
/// Cox–de Boor basis functions of degree 3 at `u` (span `k`): N_{k-3..k}.
fn bs_basis(knots: &[f64], k: usize, u: f64) -> [f64; 4] {
    let mut n = [0.0; 4];
    let (mut left, mut right) = ([0.0; 4], [0.0; 4]);
    n[0] = 1.0;
    for j in 1..=3 {
        left[j] = u - knots[k + 1 - j];
        right[j] = knots[k + j] - u;
        let mut saved = 0.0;
        for r in 0..j {
            let d = right[r + 1] + left[j - r];
            let t = if d != 0.0 { n[r] / d } else { 0.0 };
            n[r] = saved + right[r + 1] * t;
            saved = left[j - r] * t;
        }
        n[j] = saved;
    }
    n
}

fn bs_span(knots: &[f64], ncp: usize, u: f64) -> usize {
    if u >= knots[ncp] {
        return ncp - 1;
    }
    let mut k = 3;
    while k + 1 < ncp && u >= knots[k + 1] {
        k += 1;
    }
    k
}

/// Clamped cubic B-spline through the (r, z) points (chord-length parameters, averaged knots; Piegl & Tiller 9.1).
fn bs_interp(q: &[(f64, f64)]) -> Option<(Vec<(f64, f64)>, Vec<f64>)> {
    let n = q.len();
    if n < 4 {
        return None;
    }
    let mut u = vec![0.0; n];
    for i in 1..n {
        u[i] = u[i - 1] + ((q[i].0 - q[i - 1].0).powi(2) + (q[i].1 - q[i - 1].1).powi(2)).sqrt();
    }
    let tot = u[n - 1];
    if tot <= 0.0 {
        return None;
    }
    for x in u.iter_mut() {
        *x /= tot;
    }
    let mut knots = vec![0.0; 4];
    for j in 1..n - 3 {
        knots.push((u[j] + u[j + 1] + u[j + 2]) / 3.0);
    }
    knots.extend([1.0; 4]);
    let mut a = vec![vec![0.0; n]; n];
    for (i, &ui) in u.iter().enumerate() {
        let k = bs_span(&knots, n, ui);
        let b = bs_basis(&knots, k, ui);
        for j in 0..4 {
            a[i][k - 3 + j] = b[j];
        }
    }
    let (mut br, mut bz): (Vec<f64>, Vec<f64>) = q.iter().cloned().unzip();
    for c in 0..n {
        let piv = (c..n).max_by(|&x, &y| a[x][c].abs().total_cmp(&a[y][c].abs()))?;
        if a[piv][c].abs() < 1e-14 {
            return None;
        }
        a.swap(c, piv);
        br.swap(c, piv);
        bz.swap(c, piv);
        for r in c + 1..n {
            let f = a[r][c] / a[c][c];
            if f != 0.0 {
                for k in c..n {
                    a[r][k] -= f * a[c][k];
                }
                br[r] -= f * br[c];
                bz[r] -= f * bz[c];
            }
        }
    }
    let mut cp = vec![(0.0, 0.0); n];
    for r in (0..n).rev() {
        let (mut sr, mut sz) = (br[r], bz[r]);
        for k in r + 1..n {
            sr -= a[r][k] * cp[k].0;
            sz -= a[r][k] * cp[k].1;
        }
        cp[r] = (sr / a[r][r], sz / a[r][r]);
    }
    Some((cp, knots))
}

fn bs_eval(cp: &[(f64, f64)], knots: &[f64], u: f64) -> (f64, f64) {
    let k = bs_span(knots, cp.len(), u);
    let b = bs_basis(knots, k, u);
    (0..4).fold((0.0, 0.0), |acc, j| (acc.0 + b[j] * cp[k - 3 + j].0, acc.1 + b[j] * cp[k - 3 + j].1))
}

/// Profile z(r), r ∈ [0, sd], of a rotationally symmetric surface as a cubic B-spline (control points, knots), refined
/// until it stays within 0.1 nm of the true sag between the interpolation points, or the finest sampling.
fn asphere_profile(s: &Surface, sd: f64) -> Result<(Vec<(f64, f64)>, Vec<f64>), String> {
    let mut best: Option<(f64, Vec<(f64, f64)>, Vec<f64>)> = None;
    for &m in &[16usize, 32, 64, 128, 256] {
        let pts: Vec<(f64, f64)> = (0..=m).map(|k| { let r = sd * k as f64 / m as f64; sag(s, r, 0.0).map(|z| (r, z)) }).collect::<Result<_, _>>()?;
        let Some((cp, kn)) = bs_interp(&pts) else { continue };
        // deviation at the curve points nearest the mid-radii of the samples
        let mut err: f64 = 0.0;
        for k in 0..m {
            let rm = sd * (k as f64 + 0.5) / m as f64;
            // find u with r(u) = rm by bisection (r is monotonic along the profile)
            let (mut lo, mut hi) = (0.0, 1.0);
            for _ in 0..60 {
                let mid = 0.5 * (lo + hi);
                if bs_eval(&cp, &kn, mid).0 < rm { lo = mid } else { hi = mid }
            }
            let (r, z) = bs_eval(&cp, &kn, 0.5 * (lo + hi));
            err = err.max((z - sag(s, r, 0.0)?).abs());
        }
        if best.as_ref().is_none_or(|b| err < b.0) {
            best = Some((err, cp, kn));
        }
        if err < 1e-7 {
            break;
        }
    }
    best.map(|b| (b.1, b.2)).ok_or_else(|| format!("surface {}: could not fit its profile", s.name))
}

fn step_solid(st: &mut Step, p: &Prescription, sys: &System, e: &Elem) -> Result<usize, String> {
    let sf = &sys.surfaces[e.front];
    let (zx, xx) = (sf.rotation * V3::z(), sf.rotation * V3::x());
    // a cap is flat (None), a sphere (Some(R)), or a rotationally symmetric asphere (Rev(row)) swept from its profile
    #[derive(Clone, Copy)]
    enum Cap {
        Elem(Option<f64>),
        Rev(usize),
    }
    let simple = |i: usize| -> Option<Cap> {
        let r = &p.rows[i];
        if r.crystal.is_some() || !matches!(r.kind, SurfaceKind::Standard | SurfaceKind::Qcon) {
            return None;
        }
        let plain = r.kind == SurfaceKind::Standard && r.asphere.iter().all(|a| *a == 0.0) && r.conic == 0.0;
        Some(if plain { Cap::Elem(r.radius.filter(|x| x.is_finite() && *x != 0.0)) } else { Cap::Rev(i) })
    };
    let r1 = simple(e.front).ok_or_else(|| format!("row {}: STEP export needs rotationally symmetric surfaces (sphere, conic, asphere, Q-con); export STL instead", e.front + 1))?;
    // the back surface in the front frame
    let (r2, tb) = match e.back {
        Some(b) => {
            let sb = &sys.surfaces[b];
            let r2 = simple(b).ok_or_else(|| format!("row {}: STEP export needs rotationally symmetric surfaces (sphere, conic, asphere, Q-con); export STL instead", b + 1))?;
            let rel = sf.rotation.transpose() * sb.rotation;
            let off = sf.rotation.transpose() * (sb.origin - sf.origin);
            if (rel - M3::identity()).abs().max() > 1e-9 || off.x.abs() > 1e-9 || off.y.abs() > 1e-9 {
                return Err(format!("rows {} and {}: STEP export needs the two surfaces of an element on a common axis (export STL instead)", e.front + 1, b + 1));
            }
            (r2, off.z)
        }
        None => (Cap::Elem(None), e.zb),
    };
    let up = tb > 0.0; // back above front along the axis
    let gp = |z: f64, r: f64| sf.origin + zx * z + xx * r;
    let sag_r = |cap: Cap, r: f64, v: f64| -> Result<f64, String> {
        match cap {
            Cap::Rev(i) => Ok(v + sag(&sys.surfaces[i], r, 0.0)?),
            Cap::Elem(None) => Ok(v),
            Cap::Elem(Some(rr)) => {
                let c = 1.0 / rr;
                let q = 1.0 - c * c * r * r;
                if q < 0.0 {
                    return Err("a clear aperture is larger than its sphere".into());
                }
                Ok(v + c * r * r / (1.0 + q.sqrt()))
            }
        }
    };
    let z1 = sag_r(r1, e.sd_f, 0.0)?;
    let z2 = sag_r(r2, e.sd_b, tb)?;
    // circles: (z, radius) → (edge id, vertex id)
    let circle = |st: &mut Step, z: f64, r: f64| -> (usize, usize) {
        let a = st.ax(sf.origin + zx * z, zx, xx);
        let c = st.add(format!("CIRCLE('',#{a},{})", fmt(r, 6)));
        let pv = st.pt(gp(z, r));
        let v = st.add(format!("VERTEX_POINT('',#{pv})"));
        let ec = st.add(format!("EDGE_CURVE('',#{v},#{v},#{c},.T.)"));
        (ec, v)
    };
    let tf = |b: bool| if b { ".T." } else { ".F." };
    let mut faces = vec![];
    // a cap (sphere or plane) at vertex z0 bounded by edge `ed`, outward along +axis if `out_up`
    let cap = |st: &mut Step, rad: Cap, z0: f64, sd: f64, ed: usize, out_up: bool| -> Result<usize, String> {
        let oe = st.add(format!("ORIENTED_EDGE('',*,*,#{ed},{})", tf(out_up)));
        let lp = st.add(format!("EDGE_LOOP('',(#{oe}))"));
        let fb = st.add(format!("FACE_OUTER_BOUND('',#{lp},.T.)"));
        let (surf, same) = match rad {
            Cap::Rev(i) => {
                let (cp, kn) = asphere_profile(&sys.surfaces[i], sd)?;
                let ids: Vec<String> = cp.iter().map(|(r, z)| format!("#{}", st.pt(gp(z0 + z, *r)))).collect();
                // knots as distinct values with multiplicities
                let (mut kv, mut km): (Vec<f64>, Vec<usize>) = (vec![], vec![]);
                for &k in &kn {
                    if kv.last().is_some_and(|l: &f64| (k - l).abs() < 1e-15) {
                        *km.last_mut().unwrap() += 1;
                    } else {
                        kv.push(k);
                        km.push(1);
                    }
                }
                let ks: Vec<String> = kv.iter().map(|k| fmt(*k, 12)).collect();
                let ms: Vec<String> = km.iter().map(|m| m.to_string()).collect();
                let cv = st.add(format!("B_SPLINE_CURVE_WITH_KNOTS('',3,({}),.UNSPECIFIED.,.F.,.F.,({}),({}),.UNSPECIFIED.)", ids.join(","), ms.join(","), ks.join(",")));
                let (o, d) = (st.pt(sf.origin + zx * z0), st.dir(zx));
                let a1 = st.add(format!("AXIS1_PLACEMENT('',#{o},#{d})"));
                // swept about +axis from the vertex outward, the surface normal (∂/∂angle × ∂/∂curve) points along −axis
                (st.add(format!("SURFACE_OF_REVOLUTION('',#{cv},#{a1})")), !out_up)
            }
            Cap::Elem(None) => {
                let a = st.ax(sf.origin + zx * z0, if out_up { zx } else { -zx }, xx);
                (st.add(format!("PLANE('',#{a})")), true)
            }
            Cap::Elem(Some(rr)) => {
                let a = st.ax(sf.origin + zx * (z0 + rr), zx, xx);
                // the sphere's normal at the vertex is −sign(R) along the axis
                (st.add(format!("SPHERICAL_SURFACE('',#{a},{})", fmt(rr.abs(), 6))), (rr < 0.0) == out_up)
            }
        };
        Ok(st.add(format!("ADVANCED_FACE('',(#{fb}),#{surf},{})", tf(same))))
    };
    let annulus = |st: &mut Step, z: f64, outer: usize, inner: usize, out_up: bool| -> usize {
        let o1 = st.add(format!("ORIENTED_EDGE('',*,*,#{outer},{})", tf(out_up)));
        let l1 = st.add(format!("EDGE_LOOP('',(#{o1}))"));
        let b1 = st.add(format!("FACE_OUTER_BOUND('',#{l1},.T.)"));
        let o2 = st.add(format!("ORIENTED_EDGE('',*,*,#{inner},{})", tf(!out_up)));
        let l2 = st.add(format!("EDGE_LOOP('',(#{o2}))"));
        let b2 = st.add(format!("FACE_BOUND('',#{l2},.T.)"));
        let a = st.ax(sf.origin + zx * z, if out_up { zx } else { -zx }, xx);
        let pl = st.add(format!("PLANE('',#{a})"));
        st.add(format!("ADVANCED_FACE('',(#{b1},#{b2}),#{pl},.T.)"))
    };
    // front side (outward away from the back)
    let (ef, vf) = circle(st, z1, e.sd_f);
    let front_out = !up;
    let front_rim = if e.rmax > e.sd_f + 1e-9 {
        let (eo, vo) = circle(st, z1, e.rmax);
        faces.push(cap(st, r1, 0.0, e.sd_f, ef, front_out)?);
        faces.push(annulus(st, z1, eo, ef, front_out));
        (eo, vo, z1)
    } else {
        faces.push(cap(st, r1, 0.0, e.sd_f, ef, front_out)?);
        (ef, vf, z1)
    };
    let back_rim = if e.back.is_some() {
        let (eb, vb) = circle(st, z2, e.sd_b);
        if e.rmax > e.sd_b + 1e-9 {
            let (eo, vo) = circle(st, z2, e.rmax);
            faces.push(cap(st, r2, tb, e.sd_b, eb, up)?);
            faces.push(annulus(st, z2, eo, eb, up));
            (eo, vo, z2)
        } else {
            faces.push(cap(st, r2, tb, e.sd_b, eb, up)?);
            (eb, vb, z2)
        }
    } else {
        let (eb, vb) = circle(st, e.zb, e.rmax);
        faces.push(cap(st, Cap::Elem(None), e.zb, e.rmax, eb, up)?);
        (eb, vb, e.zb)
    };
    // cylinder: bottom circle .T., seam up .T., top circle .F., seam down .F.
    let (bot, top) = if up { (front_rim, back_rim) } else { (back_rim, front_rim) };
    let pb = st.pt(gp(bot.2, e.rmax));
    let dz = st.dir(zx);
    let vec = st.add(format!("VECTOR('',#{dz},{})", fmt(top.2 - bot.2, 6)));
    let ln = st.add(format!("LINE('',#{pb},#{vec})"));
    let seam = st.add(format!("EDGE_CURVE('',#{},#{},#{ln},.T.)", bot.1, top.1));
    let o1 = st.add(format!("ORIENTED_EDGE('',*,*,#{},.T.)", bot.0));
    let o2 = st.add(format!("ORIENTED_EDGE('',*,*,#{seam},.T.)"));
    let o3 = st.add(format!("ORIENTED_EDGE('',*,*,#{},.F.)", top.0));
    let o4 = st.add(format!("ORIENTED_EDGE('',*,*,#{seam},.F.)"));
    let lp = st.add(format!("EDGE_LOOP('',(#{o1},#{o2},#{o3},#{o4}))"));
    let fb = st.add(format!("FACE_OUTER_BOUND('',#{lp},.T.)"));
    let ac = st.ax(sf.origin + zx * bot.2, zx, xx);
    let cyl = st.add(format!("CYLINDRICAL_SURFACE('',#{ac},{})", fmt(e.rmax, 6)));
    faces.push(st.add(format!("ADVANCED_FACE('',(#{fb}),#{cyl},.T.)")));
    let fl: Vec<String> = faces.iter().map(|f| format!("#{f}")).collect();
    let sh = st.add(format!("CLOSED_SHELL('',({}))", fl.join(",")));
    Ok(st.add(format!("MANIFOLD_SOLID_BREP('element {}',#{sh})", e.front + 1)))
}

fn step(p: &Prescription, sys: &System, els: &[Elem], name: &str) -> Result<String, String> {
    let nm = name.replace('\'', "");
    let mut st = Step { lines: vec![] };
    st.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')".into());
    st.add("APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#1)".into());
    st.add("PRODUCT_CONTEXT('',#1,'mechanical')".into());
    st.add("PRODUCT_DEFINITION_CONTEXT('part definition',#1,'design')".into());
    st.add(format!("PRODUCT('{nm}','{nm}','',(#3))"));
    st.add("PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#5))".into());
    st.add("PRODUCT_DEFINITION_FORMATION('','',#5)".into());
    st.add("PRODUCT_DEFINITION('design','',#7,#4)".into());
    st.add("PRODUCT_DEFINITION_SHAPE('','',#8)".into());
    st.add("(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))".into());
    st.add("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))".into());
    st.add("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())".into());
    st.add("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),#10,'distance_accuracy_value','confusion accuracy')".into());
    st.add("(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#13))GLOBAL_UNIT_ASSIGNED_CONTEXT((#10,#11,#12))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))".into());
    let origin = st.ax(V3::zeros(), V3::z(), V3::x());
    let mut solids = vec![format!("#{origin}")];
    for e in els {
        solids.push(format!("#{}", step_solid(&mut st, p, sys, e)?));
    }
    let rep = st.add(format!("ADVANCED_BREP_SHAPE_REPRESENTATION('{nm}',({}),#14)", solids.join(",")));
    st.add(format!("SHAPE_DEFINITION_REPRESENTATION(#9,#{rep})"));
    let mut s = String::from("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('Polartrace optical elements'),'2;1');\n");
    s += &format!("FILE_NAME('{nm}.step','',('Polartrace'),(''),'Polartrace','Polartrace','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN {{ 1 0 10303 214 1 1 1 1 }}'));\nENDSEC;\nDATA;\n");
    for (i, l) in st.lines.iter().enumerate() {
        s += &format!("#{}={};\n", i + 1, l);
    }
    s += "ENDSEC;\nEND-ISO-10303-21;\n";
    Ok(s)
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// SVG drawing of one element.
fn svg(p: &Prescription, sys: &System, e: &Elem, d: &Value, req: &Value) -> Result<String, String> {
    let sf = &sys.surfaces[e.front];
    let tl = &req["tolerances"];
    let g = |k: &str, dv: f64| tl[k].as_f64().unwrap_or(dv);
    let (t_ct, t_dia, t_rad, t_cen) = (g("thickness_mm", 0.05), g("diameter_mm", 0.05), g("radius_frac", 0.002), g("centring_arcmin", 3.0));
    let (f_pow, f_irr) = (g("form_power", 3.0), g("form_irregularity", 1.0));
    let stress = g("stress_nm_per_cm", 10.0);
    let digs = tl["imperfections"].as_str().unwrap_or("5/ 3×0.16").to_string();
    // meridional profile in the front frame: (z, y)
    let m = 40;
    let mut front = vec![];
    for i in 0..=m {
        let y = -e.sd_f + 2.0 * e.sd_f * i as f64 / m as f64;
        front.push((sag(sf, 0.0, y)?, y));
    }
    let mut back = vec![];
    match e.back {
        Some(b) => {
            let sb = &sys.surfaces[b];
            for i in 0..=m {
                let y = -e.sd_b + 2.0 * e.sd_b * i as f64 / m as f64;
                let q = sf.rotation.transpose() * (glob(sb, V3::new(0.0, y, sag(sb, 0.0, y)?)) - sf.origin);
                back.push((q.z, q.y));
            }
        }
        None => {
            back.push((e.zb, -e.rmax));
            back.push((e.zb, e.rmax));
        }
    }
    // outline: front from −y to +y, annulus out to rmax, wall, back from +y to −y
    let (zf0, zf1) = (front[0].0, front[m].0);
    let (zb0, zb1) = (back[0].0, back[back.len() - 1].0);
    let mut poly: Vec<(f64, f64)> = vec![(zf0, -e.rmax)];
    poly.extend(front.iter().cloned());
    poly.push((zf1, e.rmax));
    poly.push((zb1, e.rmax));
    poly.extend(back.iter().rev().cloned());
    poly.push((zb0, -e.rmax));
    let (mut zlo, mut zhi) = (f64::INFINITY, f64::NEG_INFINITY);
    for (z, _) in &poly {
        zlo = zlo.min(*z);
        zhi = zhi.max(*z);
    }
    // sheet 840 × 594; drawing area x 40..500, y 70..500
    let (aw, ah) = (380.0, 330.0);
    let raw = (aw / (zhi - zlo).max(1e-6)).min(ah / (2.0 * e.rmax));
    let steps = [100.0, 50.0, 20.0, 10.0, 5.0, 2.0, 1.0, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
    let scale = steps.iter().cloned().find(|s| *s <= raw).unwrap_or(0.01);
    let (cx, cy) = (270.0 - scale * (zlo + zhi) / 2.0, 285.0);
    let px = |z: f64| cx + scale * z;
    let py = |y: f64| cy - scale * y;
    let pts: Vec<String> = poly.iter().map(|(z, y)| format!("{},{}", fmt(px(*z), 2), fmt(py(*y), 2))).collect();
    let mut s = String::new();
    s += "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 840 594\" width=\"840\" height=\"594\" font-family=\"Helvetica, Arial, sans-serif\" font-size=\"11\">\n";
    s += "<defs><pattern id=\"h\" width=\"6\" height=\"6\" patternUnits=\"userSpaceOnUse\" patternTransform=\"rotate(45)\"><line x1=\"0\" y1=\"0\" x2=\"0\" y2=\"6\" stroke=\"#9aa4b2\" stroke-width=\"0.8\"/></pattern>";
    s += "<marker id=\"a\" viewBox=\"0 0 10 10\" refX=\"10\" refY=\"5\" markerWidth=\"7\" markerHeight=\"7\" orient=\"auto-start-reverse\"><path d=\"M0,1 L10,5 L0,9 z\" fill=\"#222\"/></marker></defs>\n";
    s += "<rect x=\"10\" y=\"10\" width=\"820\" height=\"574\" fill=\"#fff\" stroke=\"#222\" stroke-width=\"1.2\"/>\n";
    let title = format!("{} {} — {}", if e.mirror { "Mirror" } else { "Lens" }, e.front + 1, esc(d["material"].as_str().unwrap_or("")));
    s += &format!("<text x=\"30\" y=\"40\" font-size=\"16\" font-weight=\"bold\">{title}</text>\n");
    s += &format!("<text x=\"30\" y=\"58\" fill=\"#555\">{} · scale {}:1 · dimensions in mm</text>\n", esc(&p.name), fmt(scale / 3.7795, 2));
    s += &format!("<polygon points=\"{}\" fill=\"url(#h)\" stroke=\"#222\" stroke-width=\"1.4\"/>\n", pts.join(" "));
    // axis
    s += &format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#c33\" stroke-width=\"0.8\" stroke-dasharray=\"12 3 2 3\"/>\n", fmt(px(zlo) - 25.0, 2), fmt(cy, 2), fmt(px(zhi) + 25.0, 2), fmt(cy, 2));
    // centre thickness dimension below the part
    let yd = py(-e.rmax) + 28.0;
    let za = front[m / 2].0;
    let zb_ = if e.back.is_some() { back[m / 2].0 } else { e.zb };
    let dim_h = |s: &mut String, x1: f64, x2: f64, y: f64, txt: String| {
        *s += &format!("<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"#222\" stroke-width=\"0.8\" marker-start=\"url(#a)\" marker-end=\"url(#a)\"/>\n", fmt(x1, 2), fmt(y, 2), fmt(x2, 2), fmt(y, 2));
        *s += &format!("<text x=\"{}\" y=\"{}\" text-anchor=\"middle\">{}</text>\n", fmt((x1 + x2) / 2.0, 2), fmt(y - 5.0, 2), txt);
    };
    for z in [za, zb_] {
        s += &format!("<line x1=\"{0}\" y1=\"{1}\" x2=\"{0}\" y2=\"{2}\" stroke=\"#888\" stroke-width=\"0.6\"/>\n", fmt(px(z), 2), fmt(cy, 2), fmt(yd + 4.0, 2));
    }
    dim_h(&mut s, px(za.min(zb_)), px(za.max(zb_)), yd, format!("{} ± {}", fmt(d["center_thickness"].as_f64().unwrap_or(0.0), 3), fmt(t_ct, 3)));
    // edge thickness above
    let ye = py(e.rmax) - 18.0;
    let (ea, eb) = (zf1, zb1);
    for z in [ea, eb] {
        s += &format!("<line x1=\"{0}\" y1=\"{1}\" x2=\"{0}\" y2=\"{2}\" stroke=\"#888\" stroke-width=\"0.6\"/>\n", fmt(px(z), 2), fmt(py(e.rmax), 2), fmt(ye - 4.0, 2));
    }
    dim_h(&mut s, px(ea.min(eb)), px(ea.max(eb)), ye, format!("{} (edge)", fmt(d["edge_thickness"].as_f64().unwrap_or(0.0), 3)));
    // diameter at the right
    let xd = px(zhi) + 45.0;
    s += &format!("<line x1=\"{0}\" y1=\"{1}\" x2=\"{0}\" y2=\"{2}\" stroke=\"#222\" stroke-width=\"0.8\" marker-start=\"url(#a)\" marker-end=\"url(#a)\"/>\n", fmt(xd, 2), fmt(py(e.rmax), 2), fmt(py(-e.rmax), 2));
    for y in [e.rmax, -e.rmax] {
        s += &format!("<line x1=\"{0}\" y1=\"{1}\" x2=\"{2}\" y2=\"{1}\" stroke=\"#888\" stroke-width=\"0.6\"/>\n", fmt(px(zb1.max(zf1)), 2), fmt(py(y), 2), fmt(xd + 4.0, 2));
    }
    s += &format!("<text x=\"{}\" y=\"{}\" transform=\"rotate(-90 {} {})\" text-anchor=\"middle\">⌀ {} −{}</text>\n", fmt(xd - 6.0, 2), fmt(cy, 2), fmt(xd - 6.0, 2), fmt(cy, 2), fmt(2.0 * e.rmax, 3), fmt(t_dia, 3));
    // data table on the right
    let mut y = 90.0;
    let row = |s: &mut String, y: &mut f64, k: &str, v: String, bold: bool| {
        *s += &format!("<text x=\"540\" y=\"{}\" fill=\"#555\">{}</text><text x=\"650\" y=\"{}\"{}>{}</text>\n", fmt(*y, 2), k, fmt(*y, 2), if bold { " font-weight=\"bold\"" } else { "" }, v);
        *y += 17.0;
    };
    let rad = |r: Option<f64>| match r { Some(r) => format!("R {} ± {}", fmt(r, 3), fmt(r.abs() * t_rad, 3)), None => "flat (∞)".into() };
    let surf_txt = |i: usize| -> String {
        let r = &p.rows[i];
        let mut t = String::new();
        if r.kind != SurfaceKind::Standard {
            t += &format!(" · {:?}", r.kind).to_lowercase();
        } else if r.conic != 0.0 || !r.asphere.is_empty() {
            t += &format!(" · asphere k {}", fmt(r.conic, 4));
        }
        t
    };
    let coat = |i: usize| -> Option<String> {
        let r = &p.rows[i];
        if r.coating.layer_count() == 0 {
            return None;
        }
        let n: String = r.coating.name.chars().take(30).collect();
        Some(esc(&(if r.coating.name.chars().count() > 30 { n + "…" } else { n })))
    };
    let ca = |sd: f64| fmt(2.0 * sd, 3);
    s += "<line x1=\"525\" y1=\"70\" x2=\"525\" y2=\"570\" stroke=\"#ccc\"/>\n";
    row(&mut s, &mut y, "Material", esc(d["material"].as_str().unwrap_or("")), true);
    row(&mut s, &mut y, "Surface 1", rad(d["radius_front"].as_f64()) + &surf_txt(e.front), false);
    row(&mut s, &mut y, "  clear aperture", format!("⌀ {}", ca(e.sd_f)), false);
    if let Some(c) = coat(e.front) {
        row(&mut s, &mut y, "  coating", c, false);
    }
    if let Some(b) = e.back {
        row(&mut s, &mut y, "Surface 2", rad(d["radius_back"].as_f64()) + &surf_txt(b), false);
        row(&mut s, &mut y, "  clear aperture", format!("⌀ {}", ca(e.sd_b)), false);
        if let Some(c) = coat(b) {
            row(&mut s, &mut y, "  coating", c, false);
        }
    } else {
        row(&mut s, &mut y, "Back", "flat, fine ground".into(), false);
    }
    row(&mut s, &mut y, "Centre thickness", format!("{} ± {}", fmt(d["center_thickness"].as_f64().unwrap_or(0.0), 3), fmt(t_ct, 3)), false);
    row(&mut s, &mut y, "Edge thickness", fmt(d["edge_thickness"].as_f64().unwrap_or(0.0), 3), false);
    row(&mut s, &mut y, "Diameter", format!("{} +0/−{}", fmt(2.0 * e.rmax, 3), fmt(t_dia, 3)), false);
    row(&mut s, &mut y, "Sag 1 / 2", format!("{} / {}", fmt(d["sag_front"].as_f64().unwrap_or(0.0), 4), fmt(d["sag_back"].as_f64().unwrap_or(0.0) - if e.back.is_some() { 0.0 } else { e.zb }, 4)), false);
    row(&mut s, &mut y, "Volume", format!("{} mm³", fmt(d["volume_mm3"].as_f64().unwrap_or(0.0), 1)), false);
    y += 8.0;
    row(&mut s, &mut y, "ISO 10110", "".into(), true);
    row(&mut s, &mut y, "  0/ stress birefr.", fmt(stress, 0) + " nm/cm", false);
    row(&mut s, &mut y, "  3/ form (both)", format!("3/ {}({})", fmt(f_pow, 0), fmt(f_irr, 0)), false);
    row(&mut s, &mut y, "  4/ centring", format!("4/ {}′", fmt(t_cen, 1)), false);
    row(&mut s, &mut y, "  5/ imperfections", esc(&digs), false);
    s += &format!("<text x=\"30\" y=\"572\" fill=\"#888\" font-size=\"9\">Polartrace · form tolerances in fringes at 546.07 nm · design wavelength {} µm · ISO 10110 codes as given in the request</text>\n", fmt(req["wl"].as_f64().unwrap_or(0.55), 4));
    s += "</svg>\n";
    Ok(s)
}

pub fn run_drawing(req: &Value) -> Result<Value, String> {
    let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(|e| format!("bad request: {e}"))?;
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let sys = p.build();
    let els = elements(&p, &sys, wl, req)?;
    let k = req["element"].as_u64().unwrap_or(0) as usize;
    let e = els.get(k).ok_or_else(|| format!("there are {} elements; element {} does not exist", els.len(), k + 1))?;
    let all: Vec<Value> = els.iter().map(|e| summary(&p, &sys, e, req, 256, 64)).collect::<Result<_, _>>()?;
    let d = all[k].clone();
    let svg = svg(&p, &sys, e, &d, req)?;
    Ok(json!({"element": k, "elements": all, "svg": svg}))
}

pub fn run_cad(req: &Value) -> Result<Value, String> {
    let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(|e| format!("bad request: {e}"))?;
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let sys = p.build();
    let mut els = elements(&p, &sys, wl, req)?;
    if let Some(list) = req["elements"].as_array() {
        let want: Vec<usize> = list.iter().filter_map(|v| v.as_u64().map(|x| x as usize)).collect();
        els = els.into_iter().enumerate().filter(|(i, _)| want.contains(i)).map(|x| x.1).collect();
        if els.is_empty() {
            return Err("none of the requested elements exist".into());
        }
    }
    let name: String = p.name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    let name = if name.is_empty() { "polartrace".to_string() } else { name };
    let format = req["format"].as_str().unwrap_or("step");
    let na = (req["segments"].as_u64().unwrap_or(64) as usize).clamp(8, 720);
    let nr = (req["rings"].as_u64().unwrap_or(16) as usize).clamp(1, 200);
    let text = match format {
        "stl" => stl(&sys, &els, &name, na, nr)?,
        "step" => step(&p, &sys, &els, &name)?,
        f => return Err(format!("unknown CAD format '{f}' (step or stl)")),
    };
    let all: Vec<Value> = els.iter().map(|e| summary(&p, &sys, e, req, na, nr)).collect::<Result<_, _>>()?;
    Ok(json!({"format": format, "file_name": format!("{name}.{}", if format == "stl" { "stl" } else { "step" }), "text": text, "elements": all}))
}
