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
//! * `drawing`: an SVG element drawing (meridional section with the center and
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

/// Lateral outline of an element in its front surface's frame: round (radius
/// `rmax`, the lens case), or a rectangle (half-widths) when the front surface
/// has a rectangular aperture: a prism, a cube half, a wedge.
#[derive(Clone, Copy, PartialEq)]
enum Outline {
    Round,
    Rect(f64, f64),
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
    outline: Outline,
    /// Row whose frame the element is built in: its front surface, or its back
    /// surface when only that one sits square on the axis (the second half of a
    /// cube, the exit wedge of a Wollaston prism).
    axis: usize,
    /// A prism of flat faces (see [`poly_build`]): its rows in order, empty for other elements.
    poly: Vec<usize>,
    /// Prism sides from the convex hull of its end faces (a run joined by total internal reflection), or
    /// else from the face `axis` drawn along its own axis (a cube half whose faces meet inside its outline).
    hull: bool,
    /// Edge chamfer of a prism (mm, a 45° bevel on every edge); see the request's `chamfers`.
    chamfer: f64,
}

/// Whether a row sits square on the running axis (no tilt, decenter or placement of its own).
fn square(r: &RowSpec) -> bool {
    r.tilt.iter().all(|t| *t == 0.0) && r.decenter.iter().all(|d| *d == 0.0) && r.global.is_none()
}

fn extent(s: &Surface) -> Option<f64> {
    s.aperture.extent().map(|(a, b)| a.max(b)).filter(|r| *r > 0.0 && r.is_finite())
}

fn rect_half(s: &Surface) -> Option<(f64, f64)> {
    match s.aperture {
        Aperture::Rectangular { half_x, half_y } if half_x > 0.0 && half_y > 0.0 && half_x.is_finite() && half_y.is_finite() => Some((half_x, half_y)),
        _ => None,
    }
}

pub(crate) fn sag(s: &Surface, x: f64, y: f64) -> Result<f64, String> {
    s.intersect_local(&V3::new(x, y, -1.0e3), &V3::z()).map(|h| h.1.z).ok_or_else(|| format!("surface {} has no sag at ({x:.3}, {y:.3})", s.name))
}

fn glob(s: &Surface, p: V3) -> V3 {
    s.origin + s.rotation * p
}

/// Height, in the frame of `sf`, at which the line through (x, y) parallel to
/// `sf`'s axis meets surface `s` (tilted and decentered surfaces included).
fn cap_z(sf: &Surface, s: &Surface, x: f64, y: f64) -> Result<f64, String> {
    let o = glob(sf, V3::new(x, y, -1.0e3));
    let d = sf.rotation * V3::z();
    let rt = s.rotation.transpose();
    let h = s
        .intersect_local(&(rt * (o - s.origin)), &(rt * d))
        .ok_or_else(|| format!("surface {} is not met at ({x:.3}, {y:.3}) of the element's outline", s.name))?;
    Ok((sf.rotation.transpose() * (glob(s, h.1) - sf.origin)).z)
}

fn flat_row(r: &RowSpec) -> bool {
    !r.mirror && r.kind == SurfaceKind::Standard && r.radius.is_none_or(|x| !x.is_finite() || x == 0.0) && r.asphere.iter().all(|a| *a == 0.0) && r.deformation.is_none()
}

/// Whether the plane of row `b` meets the plane of row `a` inside `a`'s outline (or only touches it there).
fn crossing(sys: &System, a: usize, b: usize) -> bool {
    let (sa, sb) = (&sys.surfaces[a], &sys.surfaces[b]);
    let pts: Vec<(f64, f64)> = match (rect_half(sa), extent(sa)) {
        (Some((hx, hy)), _) => vec![(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)],
        (None, Some(r)) => (0..16).map(|k| { let t = 2.0 * std::f64::consts::PI * k as f64 / 16.0; (r * t.cos(), r * t.sin()) }).collect(),
        _ => return false,
    };
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for (x, y) in pts {
        match cap_z(sa, sb, x, y) {
            Ok(z) => {
                lo = lo.min(z);
                hi = hi.max(z);
            }
            Err(_) => return true,
        }
    }
    let tol = 1e-9 * (1.0 + hi.abs().max(lo.abs()));
    lo < tol && hi > -tol
}

fn pdot(a: &V3, b: &V3) -> f64 {
    a.x * b.x + a.y * b.y + a.z * b.z
}
fn pcross(a: &V3, b: &V3) -> V3 {
    V3::new(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
}
fn punit(a: V3) -> V3 {
    let l = pdot(&a, &a).sqrt();
    V3::new(a.x / l, a.y / l, a.z / l)
}

/// A prism of flat faces: its corners, and its faces as corner loops (anticlockwise seen from outside) with their
/// outward normal and the row each optical face comes from.
struct Poly {
    v: Vec<V3>,
    f: Vec<(Vec<usize>, V3, Option<usize>)>,
}

/// The solid bounded by the planes of the rows `e.poly`, each on its glass side (the side the axis enters it from;
/// for the first face, the side it leaves into), and by side walls: for a total-internal-reflection run the convex
/// hull of the two end faces (each its aperture rectangle; a round aperture its circumscribed square), otherwise the
/// outline of face `e.axis` drawn along its own axis.
fn poly_build(sys: &System, e: &Elem) -> Result<Poly, String> {
    let rows = &e.poly;
    let m = rows.len();
    let s = |k: usize| &sys.surfaces[rows[k]];
    let name = format!("rows {}–{}", rows[0] + 1, rows[m - 1] + 1);
    let half = |q: &Surface, r: usize| rect_half(q).or_else(|| extent(q).map(|x| (x, x))).ok_or_else(|| format!("row {} needs a clear aperture for its prism", r + 1));
    let mut dirs = vec![];
    for k in 0..m - 1 {
        let d = s(k + 1).origin - s(k).origin;
        if pdot(&d, &d) == 0.0 {
            return Err(format!("{name}: two faces of the prism share a vertex"));
        }
        dirs.push(punit(d));
    }
    let mut pl: Vec<(V3, f64, Option<usize>)> = vec![];
    for k in 0..m {
        let n = s(k).rotation * V3::z();
        let c = pdot(&n, &dirs[if k == 0 { 0 } else { k - 1 }]);
        if c.abs() < 1e-9 {
            return Err(format!("row {}: the axis runs along this face", rows[k] + 1));
        }
        let mo = if (k == 0) == (c > 0.0) { V3::new(-n.x, -n.y, -n.z) } else { n };
        pl.push((mo, pdot(&mo, &s(k).origin), Some(rows[k])));
    }
    let mut pts: Vec<V3> = vec![];
    let ends: Vec<usize> = if e.hull { vec![rows[0], rows[m - 1]] } else { vec![e.axis] };
    for &r in &ends {
        let q = &sys.surfaces[r];
        let (hx, hy) = half(q, r)?;
        for (x, y) in [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)] {
            pts.push(glob(q, V3::new(x, y, 0.0)));
        }
    }
    let mut sc: f64 = 1.0;
    for q in &pts {
        sc = sc.max(q.x.abs()).max(q.y.abs()).max(q.z.abs());
    }
    let (tol, dtol) = (1e-7 * sc, 1e-6 * sc);
    if e.hull {
        let np = pts.len();
        for a in 0..np {
            for b in a + 1..np {
                for c in b + 1..np {
                    let nn = pcross(&(pts[b] - pts[a]), &(pts[c] - pts[a]));
                    let l = pdot(&nn, &nn).sqrt();
                    if l < 1e-9 * sc * sc {
                        continue;
                    }
                    let n = V3::new(nn.x / l, nn.y / l, nn.z / l);
                    let d = pdot(&n, &pts[a]);
                    let (mut pos, mut neg) = (false, false);
                    for q in &pts {
                        let t = pdot(&n, q) - d;
                        if t > tol {
                            pos = true;
                        } else if t < -tol {
                            neg = true;
                        }
                    }
                    if pos && neg {
                        continue;
                    }
                    pl.push(if pos { (V3::new(-n.x, -n.y, -n.z), -d, None) } else { (n, d, None) });
                }
            }
        }
    } else {
        let q = &sys.surfaces[e.axis];
        let (hx, hy) = half(q, e.axis)?;
        let (ax, ay) = (q.rotation * V3::x(), q.rotation * V3::y());
        for (n, h) in [(ax, hx), (V3::new(-ax.x, -ax.y, -ax.z), hx), (ay, hy), (V3::new(-ay.x, -ay.y, -ay.z), hy)] {
            pl.push((n, pdot(&n, &q.origin) + h, None));
        }
    }
    let mut planes: Vec<(V3, f64, Option<usize>)> = vec![];
    for q in pl {
        if !planes.iter().any(|p| pdot(&p.0, &q.0) > 1.0 - 1e-9 && (p.1 - q.1).abs() < dtol) {
            planes.push(q);
        }
    }
    let mut pp = poly_solve(&planes, dtol, &name)?;
    if e.chamfer > 0.0 {
        // a bevel on every edge: the plane along the edge, on the bisector of its faces' normals, through the lines a
        // chamfer width in from the edge on each face (each bevel then cuts the same width; corners take the union)
        let mut done: Vec<(usize, usize)> = vec![];
        let mut add = vec![];
        for (fi, (ids, n1, _)) in pp.f.iter().enumerate() {
            for t in 0..ids.len() {
                let (a, b) = (ids[t], ids[(t + 1) % ids.len()]);
                let key = (a.min(b), a.max(b));
                if done.contains(&key) {
                    continue;
                }
                done.push(key);
                let Some((_, n2, _)) = pp.f.iter().enumerate().find(|(fj, (q, _, _))| *fj != fi && q.contains(&a) && q.contains(&b)).map(|x| x.1) else { continue };
                let ed = punit(pp.v[b] - pp.v[a]);
                // into face 1, square to the edge
                let mut t1 = punit(pcross(n1, &ed));
                let mid = V3::new((pp.v[a].x + pp.v[b].x) / 2.0, (pp.v[a].y + pp.v[b].y) / 2.0, (pp.v[a].z + pp.v[b].z) / 2.0);
                let c1 = ids.iter().fold(V3::zeros(), |c, &i| c + pp.v[i]) / ids.len() as f64;
                if pdot(&t1, &(c1 - mid)) < 0.0 {
                    t1 = V3::new(-t1.x, -t1.y, -t1.z);
                }
                let nb = punit(n1 + n2);
                let p1 = V3::new(mid.x + t1.x * e.chamfer, mid.y + t1.y * e.chamfer, mid.z + t1.z * e.chamfer);
                add.push((nb, pdot(&nb, &p1), None));
            }
        }
        planes.extend(add);
        pp = poly_solve(&planes, dtol, &name)?;
    }
    Ok(pp)
}

fn poly_solve(planes: &[(V3, f64, Option<usize>)], dtol: f64, name: &str) -> Result<Poly, String> {
    let mut v: Vec<V3> = vec![];
    let np = planes.len();
    for i in 0..np {
        for j in i + 1..np {
            for k in j + 1..np {
                let (a, b, c) = (&planes[i], &planes[j], &planes[k]);
                let bc = pcross(&b.0, &c.0);
                let det = pdot(&a.0, &bc);
                if det.abs() < 1e-9 {
                    continue;
                }
                let (ca, ab) = (pcross(&c.0, &a.0), pcross(&a.0, &b.0));
                let x = V3::new((a.1 * bc.x + b.1 * ca.x + c.1 * ab.x) / det, (a.1 * bc.y + b.1 * ca.y + c.1 * ab.y) / det, (a.1 * bc.z + b.1 * ca.z + c.1 * ab.z) / det);
                if planes.iter().any(|p| pdot(&p.0, &x) - p.1 > dtol) {
                    continue;
                }
                if v.iter().any(|w| { let d = w - x; pdot(&d, &d) < dtol * dtol }) {
                    continue;
                }
                v.push(x);
            }
        }
    }
    let mut f = vec![];
    for p in planes {
        let mut ids: Vec<usize> = (0..v.len()).filter(|&i| (pdot(&p.0, &v[i]) - p.1).abs() <= dtol).collect();
        if ids.len() < 3 {
            continue;
        }
        let mut c = V3::zeros();
        for &i in &ids {
            c += v[i];
        }
        let c = c / ids.len() as f64;
        let u = punit(v[ids[0]] - c);
        let w = pcross(&p.0, &u);
        let ang = |i: usize| {
            let d = v[i] - c;
            pdot(&d, &w).atan2(pdot(&d, &u))
        };
        ids.sort_by(|a, b| ang(*a).partial_cmp(&ang(*b)).unwrap_or(std::cmp::Ordering::Equal));
        f.push((ids, p.0, p.2));
    }
    // a closed solid: every edge in exactly two faces, once each way
    let mut used: Vec<(usize, usize, i32)> = vec![];
    for (ids, _, _) in &f {
        for t in 0..ids.len() {
            let (a, b) = (ids[t], ids[(t + 1) % ids.len()]);
            let (lo, hi, d) = if a < b { (a, b, 1) } else { (b, a, -1) };
            match used.iter_mut().find(|q| q.0 == lo && q.1 == hi) {
                Some(q) => q.2 += d * 10,
                None => used.push((lo, hi, d)),
            }
        }
    }
    if v.len() < 4 || f.len() < 4 || used.iter().any(|q| q.2.abs() != 9) {
        return Err(format!("{name}: the prism's faces do not close a solid (check the clear apertures and chamfers)"));
    }
    Ok(Poly { v, f })
}

fn elements(p: &Prescription, sys: &System, wl: f64, req: &Value) -> Result<Vec<Elem>, String> {
    let n_amb = sys.ambient.index(wl).re;
    let margin = req.get("edge_margin").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0);
    let mut out = vec![];
    let n = p.rows.len();
    let mut skip = 0;
    for i in 0..n.saturating_sub(1) {
        let row = &p.rows[i];
        if row.nonsequential || i < skip {
            continue;
        }
        let s = &sys.surfaces[i];
        let axis = if !row.mirror && i + 1 < n && !square(row) && square(&p.rows[i + 1]) { i + 1 } else { i };
        let outline = rect_half(&sys.surfaces[axis]).map(|(a, b)| Outline::Rect(a + margin, b + margin)).unwrap_or(Outline::Round);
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
            out.push(Elem { mirror: true, front: i, back: None, zb, rmax, sd_f: sd, sd_b: rmax, outline, axis, poly: vec![], hull: false, chamfer: 0.0 });
            continue;
        }
        let glassy = (row.material.index(wl).re - n_amb).abs() > 1e-6;
        if glassy && i + 1 < n {
            // flat faces joined by total internal reflection (a right-angle prism, a rhomb) make one solid; so does a
            // pair of flat faces that meet inside the outline (a cube half) or have a rectangular outline (a plate, a wedge)
            let mut j = i + 1;
            while j + 1 < n && !p.rows[j].mirror && p.rows[j].follow == pt_core::system::Follow::Fold && !p.rows[j].nonsequential {
                j += 1;
            }
            let tir = j > i + 1 && (i..=j).all(|k| flat_row(&p.rows[k]));
            if tir || (flat_row(row) && flat_row(&p.rows[i + 1]) && (crossing(sys, i, i + 1) || outline != Outline::Round)) {
                let last = if tir { j } else { i + 1 };
                let s0 = &sys.surfaces[i];
                let (hx, hy) = rect_half(&sys.surfaces[axis]).or_else(|| extent(&sys.surfaces[axis]).map(|r| (r, r))).ok_or_else(|| format!("row {} needs a clear aperture for its prism", axis + 1))?;
                let sd_f = extent(s0).unwrap_or(hx.max(hy));
                let sd_b = extent(&sys.surfaces[last]).unwrap_or(sd_f);
                out.push(Elem { mirror: false, front: i, back: Some(last), zb: 0.0, rmax: hx.max(hy), sd_f, sd_b, outline: Outline::Rect(hx, hy), axis, poly: (i..=last).collect(), hull: tir, chamfer: 0.0 });
                skip = if tir { j } else { 0 };
                continue;
            }
            let sd_f = extent(s).ok_or_else(|| format!("row {} needs a clear aperture (semi-diameter) for its element", i + 1))?;
            // a medium that runs up to the image plane (an encapsulant, an immersion layer) takes the front aperture there
            let sd_b = extent(&sys.surfaces[i + 1])
                .or(if i + 1 == n - 1 { Some(sd_f) } else { None })
                .ok_or_else(|| format!("row {} needs a clear aperture (semi-diameter) for its element", i + 2))?;
            let rmax = match outline {
                Outline::Rect(a, b) => a.max(b),
                Outline::Round => sd_f.max(sd_b) + margin,
            };
            out.push(Elem { mirror: false, front: i, back: Some(i + 1), zb: 0.0, rmax, sd_f, sd_b, outline, axis, poly: vec![], hull: false, chamfer: 0.0 });
        }
    }
    if out.is_empty() {
        return Err(NO_ELEMENTS.into());
    }
    // chamfers: [{row (0-based front row of the element), size (mm)}]
    for c in req["chamfers"].as_array().into_iter().flatten() {
        if let (Some(r), Some(z)) = (c["row"].as_u64(), c["size"].as_f64()) {
            if let Some(e) = out.iter_mut().find(|e| e.front as u64 == r) {
                e.chamfer = z.max(0.0);
            }
        }
    }
    Ok(out)
}
const NO_ELEMENTS: &str = "no lens or mirror elements (rows with glass after them, or mirrors, with clear apertures)";

/// One round cap: a fan at the center, `nr` rings out to `sd`, then a flat
/// annulus out to `rmax`; `zf` gives the height in the front frame. Returns
/// the rim (global).
#[allow(clippy::too_many_arguments)]
fn round_cap(tris: &mut Vec<[V3; 3]>, sf: &Surface, zf: &dyn Fn(f64, f64) -> Result<f64, String>, sd: f64, rmax: f64, na: usize, nr: usize, sign: f64) -> Result<Vec<V3>, String> {
    let ang = |j: usize| 2.0 * std::f64::consts::PI * (j % na) as f64 / na as f64;
    let mut rings: Vec<Vec<V3>> = vec![];
    let c0 = V3::new(0.0, 0.0, zf(0.0, 0.0)?);
    for k in 1..=nr {
        let r = sd * k as f64 / nr as f64;
        rings.push((0..na).map(|j| { let (c, sn) = (ang(j).cos(), ang(j).sin()); zf(r * c, r * sn).map(|z| V3::new(r * c, r * sn, z)) }).collect::<Result<_, _>>()?);
    }
    if rmax > sd + 1e-9 {
        let last = rings.last().unwrap().clone();
        rings.push(last.iter().enumerate().map(|(j, q)| V3::new(rmax * ang(j).cos(), rmax * ang(j).sin(), q.z)).collect());
    }
    let g = |q: &V3| glob(sf, *q);
    let c0g = g(&c0);
    let mut add = |a: V3, b: V3, c: V3| if sign > 0.0 { tris.push([a, b, c]) } else { tris.push([a, c, b]) };
    for j in 0..na {
        add(c0g, g(&rings[0][j]), g(&rings[0][(j + 1) % na]));
    }
    for k in 0..rings.len() - 1 {
        for j in 0..na {
            let (i0, o0, o1, i1) = (g(&rings[k][j]), g(&rings[k + 1][j]), g(&rings[k + 1][(j + 1) % na]), g(&rings[k][(j + 1) % na]));
            add(i0, o0, o1);
            add(i0, o1, i1);
        }
    }
    Ok(rings.last().unwrap().iter().map(g).collect())
}

fn orient(tris: &mut [[V3; 3]]) {
    let vol: f64 = tris.iter().map(|t| t[0].dot(&t[1].cross(&t[2]))).sum();
    if vol < 0.0 {
        for t in tris.iter_mut() {
            t.swap(1, 2);
        }
    }
}

/// Closed triangle mesh of one element (global coordinates, outward normals),
/// and whether its two faces had to be kept from crossing.
fn mesh_el(sys: &System, e: &Elem, na: usize, nr: usize) -> Result<(Vec<[V3; 3]>, bool), String> {
    if !e.poly.is_empty() {
        let pp = poly_build(sys, e)?;
        let mut tris: Vec<[V3; 3]> = vec![];
        for (ids, _, _) in &pp.f {
            for t in 1..ids.len() - 1 {
                tris.push([pp.v[ids[0]], pp.v[ids[t]], pp.v[ids[t + 1]]]);
            }
        }
        orient(&mut tris);
        return Ok((tris, false));
    }
    let sf = &sys.surfaces[e.axis];
    let mut tris: Vec<[V3; 3]> = vec![];
    let on = |i: usize, x: f64, y: f64| if i == e.axis { sag(sf, x, y) } else { cap_z(sf, &sys.surfaces[i], x, y) };
    let front = |x: f64, y: f64| on(e.front, x, y);
    let back = |x: f64, y: f64| match e.back {
        Some(b) => on(b, x, y),
        None => Ok(e.zb),
    };
    let mut clamped = false;
    match e.outline {
        Outline::Round => {
            let fr = round_cap(&mut tris, sf, &front, e.sd_f, e.rmax, na, nr, -1.0)?;
            let br = round_cap(&mut tris, sf, &back, if e.back.is_some() { e.sd_b } else { e.rmax }, e.rmax, na, nr, 1.0)?;
            for j in 0..na {
                let (f0, f1, b0, b1) = (fr[j], fr[(j + 1) % na], br[j], br[(j + 1) % na]);
                tris.push([f0, f1, b1]);
                tris.push([f0, b1, b0]);
            }
        }
        Outline::Rect(hx, hy) => {
            let g = (na / 4).max(2);
            let (gx, gy) = if hx >= hy { (g, ((g as f64 * hy / hx).round() as usize).max(2)) } else { (((g as f64 * hx / hy).round() as usize).max(2), g) };
            let xy = |i: usize, j: usize| (-hx + 2.0 * hx * i as f64 / gx as f64, -hy + 2.0 * hy * j as f64 / gy as f64);
            let mut zf = vec![vec![0.0; gy + 1]; gx + 1];
            let mut zb = vec![vec![0.0; gy + 1]; gx + 1];
            let mut sum = 0.0;
            for i in 0..=gx {
                for j in 0..=gy {
                    let (x, y) = xy(i, j);
                    zf[i][j] = front(x, y)?;
                    zb[i][j] = back(x, y)?;
                    sum += zb[i][j] - zf[i][j];
                }
            }
            let up = sum >= 0.0;
            for i in 0..=gx {
                for j in 0..=gy {
                    if (up && zb[i][j] < zf[i][j]) || (!up && zb[i][j] > zf[i][j]) {
                        zb[i][j] = zf[i][j];
                        clamped = true;
                    }
                }
            }
            let pf = |i: usize, j: usize| { let (x, y) = xy(i, j); glob(sf, V3::new(x, y, zf[i][j])) };
            let pb = |i: usize, j: usize| { let (x, y) = xy(i, j); glob(sf, V3::new(x, y, zb[i][j])) };
            for i in 0..gx {
                for j in 0..gy {
                    tris.push([pb(i, j), pb(i + 1, j), pb(i + 1, j + 1)]);
                    tris.push([pb(i, j), pb(i + 1, j + 1), pb(i, j + 1)]);
                    tris.push([pf(i, j), pf(i + 1, j + 1), pf(i + 1, j)]);
                    tris.push([pf(i, j), pf(i, j + 1), pf(i + 1, j + 1)]);
                }
            }
            let mut per: Vec<(usize, usize)> = vec![];
            per.extend((0..gx).map(|i| (i, 0)));
            per.extend((0..gy).map(|j| (gx, j)));
            per.extend((1..=gx).rev().map(|i| (i, gy)));
            per.extend((1..=gy).rev().map(|j| (0, j)));
            let l = per.len();
            for k in 0..l {
                let ((i0, j0), (i1, j1)) = (per[k], per[(k + 1) % l]);
                let (f0, f1, b0, b1) = (pf(i0, j0), pf(i1, j1), pb(i0, j0), pb(i1, j1));
                tris.push([f0, f1, b1]);
                tris.push([f0, b1, b0]);
            }
        }
    }
    orient(&mut tris);
    Ok((tris, clamped))
}

fn mesh(sys: &System, e: &Elem, na: usize, nr: usize) -> Result<Vec<[V3; 3]>, String> {
    mesh_el(sys, e, na, nr).map(|m| m.0)
}

fn volume(tris: &[[V3; 3]]) -> f64 {
    tris.iter().map(|t| t[0].dot(&t[1].cross(&t[2]))).sum::<f64>() / 6.0
}

fn material_name(p: &Prescription, i: usize, req: &Value) -> String {
    if let Some(s) = req["material_names"][i].as_str() {
        return s.to_string();
    }
    mat_label(&p.rows[i].material)
}

fn mat_label(m: &pt_core::material::Material) -> String {
    use pt_core::material::Material as M;
    match m {
        M::Catalog { name } | M::Zemax { name, .. } | M::Rii { name, .. } => name.clone(),
        M::Constant { n, .. } => format!("n = {}", fmt(*n, 4)),
        // a database page: the glass for a catalog page (specs/SCHOTT-optical/N-BK7), else the material (main/SiO2/Malitson)
        M::RiiDb { page, .. } => {
            let q: Vec<&str> = page.split('/').collect();
            if q.len() >= 3 { if q[0] == "specs" { q[2] } else { q[1] } } else { page.as_str() }.to_string()
        }
        M::Offset { base, .. } => mat_label(base),
        _ => "glass".into(),
    }
}

/// Volume of a round element on one axis with faces of revolution, integrated from its profile (Pappus: 2π∫ r·t(r) dr,
/// Simpson's rule between the kinks at the clear apertures); None for other elements, whose mesh volume is used.
fn exact_volume(p: &Prescription, sys: &System, e: &Elem) -> Result<Option<f64>, String> {
    let rev = |i: usize| matches!(p.rows[i].kind, SurfaceKind::Standard | SurfaceKind::Qcon) && p.rows[i].deformation.is_none();
    if !e.poly.is_empty() || e.outline != Outline::Round || e.axis != e.front || !rev(e.front) {
        return Ok(None);
    }
    let sf = &sys.surfaces[e.front];
    let back = match e.back {
        Some(b) => {
            let sb = &sys.surfaces[b];
            let rel = sf.rotation.transpose() * sb.rotation;
            let off = sf.rotation.transpose() * (sb.origin - sf.origin);
            if !rev(b) || (rel - M3::identity()).abs().max() > 1e-9 || off.x.abs() > 1e-9 || off.y.abs() > 1e-9 {
                return Ok(None);
            }
            Some((sb, off.z))
        }
        None => None,
    };
    let t = |r: f64| -> Result<f64, String> {
        let zf = sag(sf, r.min(e.sd_f), 0.0)?;
        let zb = match back {
            Some((sb, tb)) => sag(sb, r.min(e.sd_b), 0.0)? + tb,
            None => e.zb,
        };
        Ok(r * (zb - zf))
    };
    let (a, b) = (e.sd_f.min(e.sd_b).min(e.rmax), e.sd_f.max(e.sd_b).min(e.rmax));
    let mut sum = 0.0;
    for (lo, hi) in [(0.0, a), (a, b), (b, e.rmax)] {
        if hi <= lo {
            continue;
        }
        let n = 256;
        let h = (hi - lo) / n as f64;
        let mut s = t(lo)? + t(hi)?;
        for k in 1..n {
            s += t(lo + h * k as f64)? * if k % 2 == 1 { 4.0 } else { 2.0 };
        }
        sum += s * h / 3.0;
    }
    Ok(Some(2.0 * std::f64::consts::PI * sum.abs()))
}

/// Element summaries (numbers) shared by both commands.
fn summary(p: &Prescription, sys: &System, e: &Elem, req: &Value, na: usize, nr: usize) -> Result<Value, String> {
    if !e.poly.is_empty() {
        let tris = mesh(sys, e, na, nr)?;
        // glass path along the axis
        let mut path = 0.0;
        for w in e.poly.windows(2) {
            let d = sys.surfaces[w[1]].origin - sys.surfaces[w[0]].origin;
            path += pdot(&d, &d).sqrt();
        }
        let (hx, hy) = match e.outline {
            Outline::Rect(a, b) => (a, b),
            Outline::Round => (e.rmax, e.rmax),
        };
        return Ok(json!({"kind": "prism", "front": e.front, "back": e.back, "rows": e.poly, "material": material_name(p, e.front, req),
            "radius_front": null, "radius_back": null, "sd_front": e.sd_f, "sd_back": e.sd_b, "diameter": 2.0 * e.rmax,
            "center_thickness": path, "edge_thickness": path, "sag_front": 0.0, "sag_back": 0.0, "volume_mm3": volume(&tris),
            "outline": [2.0 * hx, 2.0 * hy]}));
    }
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
    // the faces' own shape where it can be integrated, else a fine mesh (the export resolution would read low)
    let vol = match exact_volume(p, sys, e)? {
        Some(v) => v,
        None => volume(&mesh(sys, e, 1024, 64)?),
    };
    let rr = |i: usize| p.rows[i].radius.filter(|r| r.is_finite() && *r != 0.0);
    Ok(json!({"kind": if e.mirror { "mirror" } else { "lens" }, "front": e.front, "back": e.back, "material": material_name(p, e.front, req),
        "radius_front": rr(e.front), "radius_back": e.back.and_then(rr), "sd_front": e.sd_f, "sd_back": e.sd_b, "diameter": 2.0 * e.rmax,
        "center_thickness": ct, "edge_thickness": et, "sag_front": z1, "sag_back": z2, "volume_mm3": vol,
        "outline": match e.outline { Outline::Round => json!("round"), Outline::Rect(a, b) => json!([2.0 * a, 2.0 * b]) }}))
}

/// A closed solid for the mesh formats: triangles in global mm, and the frame
/// (origin, rotation local → global) it is written in with `frame: "local"`.
struct Body {
    name: String,
    kind: &'static str,
    tris: Vec<[V3; 3]>,
    origin: V3,
    rot: M3,
}

/// A closed polygon (r, z) turned about the z axis of the frame (origin, rot).
fn revolve(profile: &[(f64, f64)], o: V3, rot: &M3, na: usize) -> Vec<[V3; 3]> {
    let ang = |j: usize| 2.0 * std::f64::consts::PI * (j % na) as f64 / na as f64;
    let n = profile.len();
    let mut tris = vec![];
    for k in 0..n {
        let ((r1, z1), (r2, z2)) = (profile[k], profile[(k + 1) % n]);
        if r1 < 1e-12 && r2 < 1e-12 {
            continue;
        }
        for j in 0..na {
            let p = |r: f64, z: f64, a: f64| o + rot * V3::new(r * a.cos(), r * a.sin(), z);
            let (a0, a1) = (ang(j), ang(j + 1));
            let (q00, q01, q10, q11) = (p(r1, z1, a0), p(r1, z1, a1), p(r2, z2, a0), p(r2, z2, a1));
            if r2 > 1e-12 {
                tris.push([q00, q10, q11]);
            }
            if r1 > 1e-12 {
                tris.push([q00, q11, q01]);
            }
        }
    }
    orient(&mut tris);
    tris
}

/// Triangles (global, outward normals) of a revolved body {profile [[r, z]…], origin,
/// axis_z, axis_x}: the `bodies` extras of `cad_export` and the `housing` of `nsc_trace`.
pub(crate) fn body_triangles(bv: &Value, k: usize, na: usize) -> Result<Vec<[V3; 3]>, String> {
    let prof: Vec<(f64, f64)> = bv["profile"].as_array().map(|a| a.iter().filter_map(|q| Some((q[0].as_f64()?, q[1].as_f64()?))).collect()).unwrap_or_default();
    if prof.len() < 3 {
        return Err(format!("body {}: 'profile' needs at least three [r, z] points", k + 1));
    }
    let (o, rot) = frame_of(vec3(&bv["origin"]), vec3(&bv["axis_z"]), vec3(&bv["axis_x"]))?;
    Ok(revolve(&prof, o, &rot, na))
}

/// A box |x| ≤ hx, |y| ≤ hy, z0 ≤ z ≤ z1 in the frame (origin, rot).
fn cuboid(hx: f64, hy: f64, z0: f64, z1: f64, o: V3, rot: &M3) -> Vec<[V3; 3]> {
    let c = |i: usize| o + rot * V3::new(if i & 1 == 1 { hx } else { -hx }, if i & 2 == 2 { hy } else { -hy }, if i & 4 == 4 { z1 } else { z0 });
    let f = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
    let mut tris = vec![];
    for q in f {
        tris.push([c(q[0]), c(q[1]), c(q[2])]);
        tris.push([c(q[0]), c(q[2]), c(q[3])]);
    }
    let mut out = vec![];
    for t in tris {
        out.push(t);
    }
    orient(&mut out);
    out
}

/// Thin round tubes (`m` sides) along each segment of each polyline: the ray bundle.
fn tubes(lines: &[Vec<V3>], radius: f64, m: usize) -> Vec<[V3; 3]> {
    let mut all = vec![];
    for l in lines {
        for w in l.windows(2) {
            let (a, b) = (w[0], w[1]);
            let d = b - a;
            let len = d.norm();
            if !(len > 1e-9) {
                continue;
            }
            let u = d / len;
            let v = if u.x.abs() < 0.9 { V3::x() } else { V3::y() };
            let e1 = u.cross(&v).normalize();
            let e2 = u.cross(&e1);
            let ring = |c: V3| -> Vec<V3> { (0..m).map(|k| { let t = 2.0 * std::f64::consts::PI * k as f64 / m as f64; c + (e1 * t.cos() + e2 * t.sin()) * radius }).collect() };
            let (ra, rb) = (ring(a), ring(b));
            let mut tris = vec![];
            for k in 0..m {
                let k1 = (k + 1) % m;
                tris.push([ra[k], ra[k1], rb[k1]]);
                tris.push([ra[k], rb[k1], rb[k]]);
                tris.push([a, ra[k1], ra[k]]);
                tris.push([b, rb[k], rb[k1]]);
            }
            orient(&mut tris);
            all.extend(tris);
        }
    }
    all
}

fn vec3(v: &Value) -> Option<V3> {
    let a = v.as_array()?;
    if a.len() != 3 {
        return None;
    }
    Some(V3::new(a[0].as_f64()?, a[1].as_f64()?, a[2].as_f64()?))
}

/// Frame from an origin, a z axis and an x direction (made orthogonal to z).
fn frame_of(o: Option<V3>, z: Option<V3>, x: Option<V3>) -> Result<(V3, M3), String> {
    let z = z.unwrap_or(V3::z());
    if !(z.norm() > 1e-12) {
        return Err("a body's axis_z is zero".into());
    }
    let z = z.normalize();
    let mut x = x.unwrap_or(if z.x.abs() < 0.9 { V3::x() } else { V3::y() });
    x -= z * x.dot(&z);
    if !(x.norm() > 1e-9) {
        x = if z.x.abs() < 0.9 { V3::x() } else { V3::y() };
        x -= z * x.dot(&z);
    }
    let x = x.normalize();
    let y = z.cross(&x);
    Ok((o.unwrap_or(V3::zeros()), M3::from_columns(&[x, y, z])))
}

fn safe_name(s: &str) -> String {
    let n: String = s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    if n.is_empty() { "body".into() } else { n }
}

fn xml_esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

/// Points of a body as written: in its own frame for `local`, then scaled to the unit.
fn out_pts(b: &Body, local: bool, scale: f64) -> Vec<[V3; 3]> {
    let rt = b.rot.transpose();
    b.tris.iter().map(|t| t.map(|q| (if local { rt * (q - b.origin) } else { q }) * scale)).collect()
}

fn unit_normal(t: &[V3; 3]) -> V3 {
    let nv = (t[1] - t[0]).cross(&(t[2] - t[0]));
    let l = nv.norm();
    if l > 0.0 { nv / l } else { V3::zeros() }
}

fn stl_ascii(bodies: &[(String, Vec<[V3; 3]>)]) -> String {
    let mut s = String::new();
    for (name, tris) in bodies {
        s += &format!("solid {name}\n");
        for t in tris {
            let nv = unit_normal(t);
            s += &format!("facet normal {} {} {}\n outer loop\n", fmt(nv.x, 6), fmt(nv.y, 6), fmt(nv.z, 6));
            for q in t {
                s += &format!("  vertex {} {} {}\n", fmt(q.x, 6), fmt(q.y, 6), fmt(q.z, 6));
            }
            s += " endloop\nendfacet\n";
        }
        s += &format!("endsolid {name}\n");
    }
    s
}

fn stl_binary(title: &str, bodies: &[(String, Vec<[V3; 3]>)]) -> Vec<u8> {
    let mut h: Vec<u8> = format!("Polartrace binary STL: {title}").into_bytes();
    h.truncate(80);
    h.resize(80, b' ');
    let n: usize = bodies.iter().map(|b| b.1.len()).sum();
    h.extend_from_slice(&(n as u32).to_le_bytes());
    for (_, tris) in bodies {
        for t in tris {
            let nv = unit_normal(t);
            for q in std::iter::once(nv).chain(t.iter().copied()) {
                for c in [q.x, q.y, q.z] {
                    h.extend_from_slice(&(c as f32).to_le_bytes());
                }
            }
            h.extend_from_slice(&[0, 0]);
        }
    }
    h
}

/// Vertices shared within a body (by their written text) and the triangles
/// that are not degenerate after sharing.
fn indexed(tris: &[[V3; 3]]) -> (Vec<[String; 3]>, Vec<[usize; 3]>) {
    let mut map: std::collections::HashMap<String, usize> = Default::default();
    let mut verts: Vec<[String; 3]> = vec![];
    let mut faces = vec![];
    for t in tris {
        let mut ix = [0usize; 3];
        for (k, q) in t.iter().enumerate() {
            let v = [fmt(q.x, 6), fmt(q.y, 6), fmt(q.z, 6)];
            let key = v.join(" ");
            ix[k] = *map.entry(key).or_insert_with(|| {
                verts.push(v);
                verts.len() - 1
            });
        }
        if ix[0] != ix[1] && ix[1] != ix[2] && ix[0] != ix[2] {
            faces.push(ix);
        }
    }
    (verts, faces)
}

fn obj(unit: &str, bodies: &[(String, Vec<[V3; 3]>)]) -> String {
    let mut s = format!("# Polartrace OBJ, units {unit}\n");
    let mut base = 0;
    for (name, tris) in bodies {
        let (v, f) = indexed(tris);
        s += &format!("o {name}\n");
        for q in &v {
            s += &format!("v {} {} {}\n", q[0], q[1], q[2]);
        }
        for t in &f {
            s += &format!("f {} {} {}\n", base + t[0] + 1, base + t[1] + 1, base + t[2] + 1);
        }
        base += v.len();
    }
    s
}

fn model_3mf(unit: &str, bodies: &[(String, Vec<[V3; 3]>)]) -> String {
    let mut s = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<model unit=\"{unit}\" xml:lang=\"en-US\" xmlns=\"http://schemas.microsoft.com/3dmanufacturing/core/2015/02\">\n<resources>\n");
    for (k, (name, tris)) in bodies.iter().enumerate() {
        let (v, f) = indexed(tris);
        s += &format!("<object id=\"{}\" name=\"{}\" type=\"model\"><mesh><vertices>\n", k + 1, xml_esc(name));
        for q in &v {
            s += &format!("<vertex x=\"{}\" y=\"{}\" z=\"{}\"/>\n", q[0], q[1], q[2]);
        }
        s += "</vertices><triangles>\n";
        for t in &f {
            s += &format!("<triangle v1=\"{}\" v2=\"{}\" v3=\"{}\"/>\n", t[0], t[1], t[2]);
        }
        s += "</triangles></mesh></object>\n";
    }
    s += "</resources>\n<build>\n";
    for k in 0..bodies.len() {
        s += &format!("<item objectid=\"{}\"/>\n", k + 1);
    }
    s += "</build>\n</model>\n";
    s
}

pub(crate) fn crc32(data: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for &b in data {
        c ^= b as u32;
        for _ in 0..8 {
            c = if c & 1 == 1 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}

/// A zip archive with the files stored (no compression) and a fixed date
/// (1980-01-01), so the bytes depend only on the contents.
pub(crate) fn zip_store(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out: Vec<u8> = vec![];
    let mut central: Vec<u8> = vec![];
    let le16 = |v: &mut Vec<u8>, x: u16| v.extend_from_slice(&x.to_le_bytes());
    let le32 = |v: &mut Vec<u8>, x: u32| v.extend_from_slice(&x.to_le_bytes());
    for (name, data) in files {
        let (crc, size, off) = (crc32(data), data.len() as u32, out.len() as u32);
        le32(&mut out, 0x0403_4b50);
        for x in [20u16, 0x0800, 0, 0, 0x0021] {
            le16(&mut out, x);
        }
        for x in [crc, size, size] {
            le32(&mut out, x);
        }
        le16(&mut out, name.len() as u16);
        le16(&mut out, 0);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(data);
        le32(&mut central, 0x0201_4b50);
        for x in [20u16, 20, 0x0800, 0, 0, 0x0021] {
            le16(&mut central, x);
        }
        for x in [crc, size, size] {
            le32(&mut central, x);
        }
        for x in [name.len() as u16, 0, 0, 0, 0] {
            le16(&mut central, x);
        }
        le32(&mut central, 0);
        le32(&mut central, off);
        central.extend_from_slice(name.as_bytes());
    }
    let (cd_off, cd_len) = (out.len() as u32, central.len() as u32);
    out.extend_from_slice(&central);
    le32(&mut out, 0x0605_4b50);
    for x in [0u16, 0, files.len() as u16, files.len() as u16] {
        le16(&mut out, x);
    }
    le32(&mut out, cd_len);
    le32(&mut out, cd_off);
    le16(&mut out, 0);
    out
}

pub(crate) fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..4 {
            if k <= c.len() {
                s.push(T[(n >> (18 - 6 * k) & 63) as usize] as char);
            } else {
                s.push('=');
            }
        }
    }
    s
}

fn three_mf(unit: &str, bodies: &[(String, Vec<[V3; 3]>)]) -> Vec<u8> {
    let types = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"model\" ContentType=\"application/vnd.ms-package.3dmanufacturing-3dmodel+xml\"/></Types>\n";
    let rels = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Target=\"/3D/3dmodel.model\" Id=\"rel0\" Type=\"http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel\"/></Relationships>\n";
    zip_store(&[("[Content_Types].xml".into(), types.as_bytes().to_vec()), ("_rels/.rels".into(), rels.as_bytes().to_vec()), ("3D/3dmodel.model".into(), model_3mf(unit, bodies).into_bytes())])
}

struct Step {
    lines: Vec<String>,
    /// Faces written as interpolating B-splines: (row of the element's front face, largest height error in mm, grid).
    fit: Vec<(usize, f64, usize)>,
}

fn fit_json(f: &[(usize, f64, usize)]) -> Value {
    Value::Array(f.iter().map(|(r, e, g)| json!({"row": r, "max_error_nm": e * 1e6, "grid": g})).collect())
}

/// Surfaces written as B-splines are refined until they follow the true face to this height (mm).
const FIT_TOL: f64 = 1e-5;

/// Largest height error (mm, along the local axis) of the bicubic B-spline through `grid` (local points), sampled
/// at the centers of its cells against the true face `f`.
fn grid_fit_error(grid: &[Vec<V3>], f: &dyn Fn(f64, f64) -> Result<f64, String>) -> Result<f64, String> {
    let net = interp_grid(grid)?;
    let (nu, nv) = (net.len(), net[0].len());
    let (ku, kv) = (uniform_knots(nu), uniform_knots(nv));
    let mut worst: f64 = 0.0;
    for i in 0..nu - 1 {
        for j in 0..nv - 1 {
            let (u, v) = ((i as f64 + 0.5) / (nu - 1) as f64, (j as f64 + 0.5) / (nv - 1) as f64);
            let (su, sv) = (bs_span(&ku, nu, u), bs_span(&kv, nv, v));
            let (bu, bv) = (bs_basis(&ku, su, u), bs_basis(&kv, sv, v));
            let (mut x, mut y, mut z) = (0.0, 0.0, 0.0);
            for a in 0..4 {
                for b in 0..4 {
                    let w = bu[a] * bv[b];
                    let q = net[su - 3 + a][sv - 3 + b];
                    x += q.x * w;
                    y += q.y * w;
                    z += q.z * w;
                }
            }
            worst = worst.max((z - f(x, y)?).abs());
        }
    }
    Ok(worst)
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

/// Distinct knot values and their multiplicities, as STEP lists them.
fn knot_lists(kn: &[f64]) -> (String, String) {
    let (mut kv, mut km): (Vec<f64>, Vec<usize>) = (vec![], vec![]);
    for &k in kn {
        if kv.last().is_some_and(|l: &f64| (k - l).abs() < 1e-15) {
            *km.last_mut().unwrap() += 1;
        } else {
            kv.push(k);
            km.push(1);
        }
    }
    (km.iter().map(|m| m.to_string()).collect::<Vec<_>>().join(","), kv.iter().map(|k| fmt(*k, 12)).collect::<Vec<_>>().join(","))
}

/// Knots of a clamped cubic B-spline through `n` points at uniform parameters (averaged knots: uniform inside).
fn uniform_knots(n: usize) -> Vec<f64> {
    let mut k = vec![0.0; 4];
    // averaged knots (de Boor) for the parameters i/(n−1): (j+1)/(n−1)
    for j in 1..n - 3 {
        k.push((j + 1) as f64 / (n - 1) as f64);
    }
    k.extend([1.0; 4]);
    k
}

/// Control points of the clamped cubic B-splines through each row of points (uniform parameters, all rows the same length ≥ 4).
fn interp_rows(rows: &[Vec<V3>]) -> Result<Vec<Vec<V3>>, String> {
    let n = rows.first().map(|r| r.len()).unwrap_or(0);
    if n < 4 {
        return Err("too few points for a B-spline".into());
    }
    let kn = uniform_knots(n);
    let mut a = vec![vec![0.0; n]; n];
    for (i, row) in a.iter_mut().enumerate() {
        let u = i as f64 / (n - 1) as f64;
        let k = bs_span(&kn, n, u);
        let b = bs_basis(&kn, k, u);
        for j in 0..4 {
            row[k - 3 + j] = b[j];
        }
    }
    // LU with partial pivoting, reused for every row
    let mut perm: Vec<usize> = (0..n).collect();
    for c in 0..n {
        let piv = (c..n).max_by(|&x, &y| a[x][c].abs().total_cmp(&a[y][c].abs())).unwrap();
        if a[piv][c].abs() < 1e-14 {
            return Err("singular B-spline interpolation".into());
        }
        a.swap(c, piv);
        perm.swap(c, piv);
        for r in c + 1..n {
            let f = a[r][c] / a[c][c];
            a[r][c] = f;
            if f != 0.0 {
                for k in c + 1..n {
                    a[r][k] -= f * a[c][k];
                }
            }
        }
    }
    Ok(rows
        .iter()
        .map(|row| {
            let mut y: Vec<V3> = perm.iter().map(|&i| row[i]).collect();
            for r in 0..n {
                for k in 0..r {
                    let t = y[k];
                    y[r] -= t * a[r][k];
                }
            }
            for r in (0..n).rev() {
                for k in r + 1..n {
                    let t = y[k];
                    y[r] -= t * a[r][k];
                }
                y[r] /= a[r][r];
            }
            y
        })
        .collect())
}

/// Control net of the bicubic B-spline surface through a grid of points `g[i][j]` (i along u, j along v).
fn interp_grid(g: &[Vec<V3>]) -> Result<Vec<Vec<V3>>, String> {
    let nv = g[0].len();
    // along v for each i, then along u for each j
    let c1 = interp_rows(g)?;
    let cols: Vec<Vec<V3>> = (0..nv).map(|j| c1.iter().map(|r| r[j]).collect()).collect();
    let c2 = interp_rows(&cols)?;
    Ok((0..g.len()).map(|i| (0..nv).map(|j| c2[j][i]).collect()).collect())
}

fn bs_curve(st: &mut Step, cp: &[V3], deg: usize) -> usize {
    let kn = if deg == 1 { vec![0.0, 0.0, 1.0, 1.0] } else { uniform_knots(cp.len()) };
    let ids: Vec<String> = cp.iter().map(|q| format!("#{}", st.pt(*q))).collect();
    let (ms, ks) = knot_lists(&kn);
    st.add(format!("B_SPLINE_CURVE_WITH_KNOTS('',{deg},({}),.UNSPECIFIED.,.F.,.F.,({ms}),({ks}),.UNSPECIFIED.)", ids.join(",")))
}

/// B-spline surface from a control net (degree 3 along u; 3 along v, or 1 for a ruled surface).
fn bs_surface(st: &mut Step, net: &[Vec<V3>], dv: usize) -> usize {
    let rows: Vec<String> = net.iter().map(|r| format!("({})", r.iter().map(|q| format!("#{}", st.pt(*q))).collect::<Vec<_>>().join(","))).collect();
    let (mu, ku) = knot_lists(&uniform_knots(net.len()));
    let (mv, kv) = knot_lists(&if dv == 1 { vec![0.0, 0.0, 1.0, 1.0] } else { uniform_knots(net[0].len()) });
    st.add(format!("B_SPLINE_SURFACE_WITH_KNOTS('',3,{dv},({}),.UNSPECIFIED.,.F.,.F.,.F.,({mu}),({mv}),({ku}),({kv}),.UNSPECIFIED.)", rows.join(",")))
}

fn line_edge(st: &mut Step, va: usize, vb: usize, a: V3, b: V3) -> usize {
    let d = b - a;
    let pa = st.pt(a);
    let dd = st.dir(d / d.norm());
    let vc = st.add(format!("VECTOR('',#{dd},{})", fmt(d.norm(), 6)));
    let ln = st.add(format!("LINE('',#{pa},#{vc})"));
    st.add(format!("EDGE_CURVE('',#{va},#{vb},#{ln},.T.)"))
}

fn vertex(st: &mut Step, p: V3) -> usize {
    let q = st.pt(p);
    st.add(format!("VERTEX_POINT('',#{q})"))
}

/// Face from loops of (edge, forward) and a surface, with its sense.
fn face(st: &mut Step, loops: &[Vec<(usize, bool)>], surf: usize, same: bool) -> usize {
    let mut b = vec![];
    for (k, lp) in loops.iter().enumerate() {
        let oes: Vec<String> = lp.iter().map(|(e, f)| format!("#{}", st.add(format!("ORIENTED_EDGE('',*,*,#{e},{})", if *f { ".T." } else { ".F." })))).collect();
        let l = st.add(format!("EDGE_LOOP('',({}))", oes.join(",")));
        b.push(format!("#{}", st.add(format!("{}('',#{l},.T.)", if k == 0 { "FACE_OUTER_BOUND" } else { "FACE_BOUND" }))));
    }
    st.add(format!("ADVANCED_FACE('',({}),#{surf},{})", b.join(","), if same { ".T." } else { ".F." }))
}

fn plane(st: &mut Step, o: V3, n: V3) -> usize {
    let n = n / n.norm();
    let t = if n.x.abs() < 0.9 { V3::x() } else { V3::y() };
    let x = (t - n * t.dot(&n)).normalize();
    let a = st.ax(o, n, x);
    st.add(format!("PLANE('',#{a})"))
}

/// Natural normal ∂S/∂u × ∂S/∂v of a control net near its middle.
fn net_normal(net: &[Vec<V3>]) -> V3 {
    let (i, j) = (net.len() / 2, net[0].len() / 2);
    let (i0, i1) = (i.saturating_sub(1), (i + 1).min(net.len() - 1));
    let (j0, j1) = (j.saturating_sub(1), (j + 1).min(net[0].len() - 1));
    (net[i1][j] - net[i0][j]).cross(&(net[i][j1] - net[i][j0]))
}

/// Solid of an element that is not a coaxial lens of revolution: a prism, a cube half or a rectangular part
/// (rectangular outline: plane faces exactly, curved faces as interpolating bicubic B-splines, plane walls), or a
/// round part with a tilted, decentered or freeform face (faces as polar B-spline patches, a ruled annulus out to
/// the edge, a cylindrical wall).
fn step_general(st: &mut Step, sys: &System, e: &Elem) -> Result<usize, String> {
    let sf = &sys.surfaces[e.axis];
    let on = |i: usize, x: f64, y: f64| if i == e.axis { sag(sf, x, y) } else { cap_z(sf, &sys.surfaces[i], x, y) };
    let front = |x: f64, y: f64| on(e.front, x, y);
    let back = |x: f64, y: f64| match e.back {
        Some(b) => on(b, x, y),
        None => Ok(e.zb),
    };
    let g = |q: V3| glob(sf, q);
    let gz = sf.rotation * V3::z();
    let solid_name = format!("element {}", e.front + 1);
    match e.outline {
        Outline::Rect(hx, hy) => {
            let dims = |m: usize| if hx >= hy { (m, ((m as f64 * hy / hx).round() as usize).max(4)) } else { (((m as f64 * hx / hy).round() as usize).max(4), m) };
            // the coarsest grid whose B-splines follow both faces to FIT_TOL
            let mut m = 32usize;
            let fit_err = loop {
                let (gx, gy) = dims(m);
                let mut fit_err = 0.0f64;
                for f in [&front as &dyn Fn(f64, f64) -> Result<f64, String>, &back] {
                    let grid: Vec<Vec<V3>> = (0..=gx)
                        .map(|i| (0..=gy).map(|j| { let (x, y) = (-hx + 2.0 * hx * i as f64 / gx as f64, -hy + 2.0 * hy * j as f64 / gy as f64); f(x, y).map(|z| V3::new(x, y, z)) }).collect::<Result<Vec<_>, _>>())
                        .collect::<Result<_, _>>()?;
                    fit_err = fit_err.max(grid_fit_error(&grid, f)?);
                }
                if fit_err <= FIT_TOL || m >= 128 {
                    break fit_err;
                }
                m *= 2;
            };
            let (gx, gy) = dims(m);
            let xy = |i: usize, j: usize| (-hx + 2.0 * hx * i as f64 / gx as f64, -hy + 2.0 * hy * j as f64 / gy as f64);
            let mut zf = vec![vec![0.0; gy + 1]; gx + 1];
            let mut zb = vec![vec![0.0; gy + 1]; gx + 1];
            let mut sum = 0.0;
            for i in 0..=gx {
                for j in 0..=gy {
                    let (x, y) = xy(i, j);
                    zf[i][j] = front(x, y)?;
                    zb[i][j] = back(x, y)?;
                    sum += zb[i][j] - zf[i][j];
                }
            }
            let up = sum >= 0.0;
            let sc = hx.max(hy);
            let tol = 1e-7 * sc.max(1.0);
            if zf.iter().zip(&zb).any(|(a, b)| a.iter().zip(b).any(|(f, bb)| if up { bb - f < -tol } else { f - bb < -tol })) {
                return Err(format!("row {}: the two faces of this element cross inside its outline; STEP needs a solid without self-intersection (export a mesh instead)", e.front + 1));
            }
            // a face that is a plane is written as one
            let planar = |z: &Vec<Vec<f64>>| -> Option<(f64, f64, f64)> {
                let c = z[0][0];
                let b = (z[gx][0] - c) / (2.0 * hx);
                let d = (z[0][gy] - c) / (2.0 * hy);
                let pl = |x: f64, y: f64| c + b * (x + hx) + d * (y + hy);
                for (i, row) in z.iter().enumerate() {
                    for (j, v) in row.iter().enumerate() {
                        let (x, y) = xy(i, j);
                        if (v - pl(x, y)).abs() > 1e-9 * sc.max(1.0) {
                            return None;
                        }
                    }
                }
                Some((c, b, d))
            };
            let pls = [planar(&zf), planar(&zb)];
            let zs = [&zf, &zb];
            let nets: Vec<Option<Vec<Vec<V3>>>> = (0..2)
                .map(|k| -> Result<Option<Vec<Vec<V3>>>, String> {
                    if pls[k].is_some() {
                        return Ok(None);
                    }
                    let grid: Vec<Vec<V3>> = (0..=gx).map(|i| (0..=gy).map(|j| { let (x, y) = xy(i, j); g(V3::new(x, y, zs[k][i][j])) }).collect()).collect();
                    interp_grid(&grid).map(Some)
                })
                .collect::<Result<_, _>>()?;
            if nets.iter().any(|n| n.is_some()) {
                st.fit.push((e.front, fit_err, m));
            }
            // corners counterclockwise seen from +z, as grid indices
            let ci = [(0, 0), (gx, 0), (gx, gy), (0, gy)];
            let cpt = |k: usize, c: usize| { let (i, j) = ci[c]; let (x, y) = xy(i, j); g(V3::new(x, y, zs[k][i][j])) };
            let mut vf = [0usize; 4];
            let mut vb = [0usize; 4];
            let mut merged = [false; 4];
            for c in 0..4 {
                vf[c] = vertex(st, cpt(0, c));
                let (i, j) = ci[c];
                merged[c] = (zb[i][j] - zf[i][j]).abs() <= tol;
                vb[c] = if merged[c] { vf[c] } else { vertex(st, cpt(1, c)) };
            }
            // side c runs from corner c to c+1: its grid points
            let side = |c: usize| -> Vec<(usize, usize)> {
                match c {
                    0 => (0..=gx).map(|i| (i, 0)).collect(),
                    1 => (0..=gy).map(|j| (gx, j)).collect(),
                    2 => (0..=gx).rev().map(|i| (i, gy)).collect(),
                    _ => (0..=gy).rev().map(|j| (0, j)).collect(),
                }
            };
            let edge = |st: &mut Step, k: usize, c: usize, va: usize, vb2: usize| -> usize {
                match &nets[k] {
                    None => line_edge(st, va, vb2, cpt(k, c), cpt(k, (c + 1) % 4)),
                    Some(net) => {
                        let cp: Vec<V3> = side(c).iter().map(|&(i, j)| net[i][j]).collect();
                        let cv = bs_curve(st, &cp, 3);
                        st.add(format!("EDGE_CURVE('',#{va},#{vb2},#{cv},.T.)"))
                    }
                }
            };
            let mut ef = [0usize; 4];
            let mut eb = [0usize; 4];
            let mut wall = [true; 4];
            for c in 0..4 {
                ef[c] = edge(st, 0, c, vf[c], vf[(c + 1) % 4]);
                let gone = merged[c] && merged[(c + 1) % 4] && side(c).iter().all(|&(i, j)| (zb[i][j] - zf[i][j]).abs() <= tol);
                if gone {
                    wall[c] = false;
                    eb[c] = ef[c];
                } else {
                    eb[c] = edge(st, 1, c, vb[c], vb[(c + 1) % 4]);
                }
            }
            let mut vert = [None; 4];
            for c in 0..4 {
                if !merged[c] {
                    vert[c] = Some(line_edge(st, vf[c], vb[c], cpt(0, c), cpt(1, c)));
                }
            }
            let mut faces = vec![];
            // caps: counterclockwise seen from +z, reversed when the outward side is −z
            for k in 0..2 {
                let es = if k == 0 { ef } else { eb };
                let out_up = (k == 1) == up;
                let lp: Vec<(usize, bool)> = if out_up { (0..4).map(|c| (es[c], true)).collect() } else { (0..4).rev().map(|c| (es[c], false)).collect() };
                let outward = if out_up { gz } else { -gz };
                let (surf, same) = match (&nets[k], pls[k]) {
                    (Some(net), _) => (bs_surface(st, net, 3), net_normal(net).dot(&outward) > 0.0),
                    (None, Some((_, b, d))) => {
                        let n = sf.rotation * V3::new(-b, -d, 1.0);
                        let n = if n.dot(&outward) > 0.0 { n } else { -n };
                        (plane(st, cpt(k, 0), n), true)
                    }
                    _ => unreachable!(),
                };
                faces.push(face(st, &[lp], surf, same));
            }
            // walls: plane x = ±hx or y = ±hy with the outward normal
            let wn = [V3::new(0.0, -1.0, 0.0), V3::new(1.0, 0.0, 0.0), V3::new(0.0, 1.0, 0.0), V3::new(-1.0, 0.0, 0.0)];
            for c in 0..4 {
                if !wall[c] {
                    continue;
                }
                let d = (c + 1) % 4;
                let mut lp = vec![(ef[c], true)];
                if let Some(v) = vert[d] {
                    lp.push((v, true));
                }
                lp.push((eb[c], false));
                if let Some(v) = vert[c] {
                    lp.push((v, false));
                }
                let outward = sf.rotation * wn[c];
                // the loop above runs counterclockwise seen from outside when the back lies above the front
                let lp: Vec<(usize, bool)> = if up { lp } else { lp.into_iter().rev().map(|(e2, f)| (e2, !f)).collect() };
                let pl = plane(st, cpt(0, c), outward);
                faces.push(face(st, &[lp], pl, true));
            }
            let fl: Vec<String> = faces.iter().map(|f| format!("#{f}")).collect();
            let sh = st.add(format!("CLOSED_SHELL('',({}))", fl.join(",")));
            Ok(st.add(format!("MANIFOLD_SOLID_BREP('{solid_name}',#{sh})")))
        }
        Outline::Round => {
            let na = 128usize;
            // cos and sin of 2πa/128 by rotation from fixed constants: the same arithmetic in every engine
            let (c1, s1) = (0.9987954562051724, 0.049067674327418015);
            let mut cs = vec![(1.0f64, 0.0f64); na];
            for a in 1..na {
                let (c, sn) = cs[a - 1];
                cs[a] = (c * c1 - sn * s1, sn * c1 + c * s1);
            }
            let cosa = |a: usize| cs[a % na].0;
            let sina = |a: usize| cs[a % na].1;
            // local nets: [angle][radius], radius 0 … sd
            let cap_grid = |zf: &dyn Fn(f64, f64) -> Result<f64, String>, sd: f64, nr: usize| -> Result<Vec<Vec<V3>>, String> {
                let z0 = zf(0.0, 0.0)?;
                let grid: Vec<Vec<V3>> = (0..=na)
                    .map(|a| {
                        let (c, s2) = (cosa(a), sina(a));
                        (0..=nr).map(|k| { let r = sd * k as f64 / nr as f64; if k == 0 { Ok(V3::new(0.0, 0.0, z0)) } else { zf(r * c, r * s2).map(|z| V3::new(r * c, r * s2, z)) } }).collect::<Result<Vec<_>, _>>()
                    })
                    .collect::<Result<_, _>>()?;
                Ok(grid)
            };
            let sdb = if e.back.is_some() { e.sd_b } else { e.rmax };
            // the coarsest radial grid whose B-splines follow both caps to FIT_TOL
            let mut nr = 24usize;
            let (nf, nb, fit_err) = loop {
                let (gf, gb) = (cap_grid(&front, e.sd_f, nr)?, cap_grid(&back, sdb, nr)?);
                let fit_err = grid_fit_error(&gf, &front)?.max(grid_fit_error(&gb, &back)?);
                if fit_err <= FIT_TOL || nr >= 96 {
                    break (interp_grid(&gf)?, interp_grid(&gb)?, fit_err);
                }
                nr *= 2;
            };
            let up = nb[0][0].z >= nf[0][0].z;
            let tol = 1e-7 * e.rmax.max(1.0);
            // the faces as written: each cap out to its clear aperture, then level at its rim out to the edge
            for a in 0..na {
                for k in 0..=16 {
                    let r = e.rmax * k as f64 / 16.0;
                    let (rf, rb) = (r.min(e.sd_f), r.min(sdb));
                    let d = back(rb * cosa(a), rb * sina(a))? - front(rf * cosa(a), rf * sina(a))?;
                    if (up && d < -tol) || (!up && d > tol) {
                        return Err(format!("row {}: the two faces of this element cross inside its outline; STEP needs a solid without self-intersection (export a mesh instead)", e.front + 1));
                    }
                }
            }
            let gnet = |net: &Vec<Vec<V3>>| -> Vec<Vec<V3>> { net.iter().map(|r| r.iter().map(|q| g(*q)).collect()).collect() };
            // a flat cap (a plane face, tilted or not): its local unit normal
            let flat_cap = |net: &Vec<Vec<V3>>| -> Option<V3> {
                let c = net[0][0];
                let n = pcross(&(net[0][nr] - c), &(net[na / 4][nr] - c));
                let l = pdot(&n, &n).sqrt();
                if l == 0.0 {
                    return None;
                }
                let n = V3::new(n.x / l, n.y / l, n.z / l);
                for r in net {
                    for q in r {
                        if pdot(&n, &(q - c)).abs() > tol {
                            return None;
                        }
                    }
                }
                Some(n)
            };
            let mut faces = vec![];
            // one side: cap (+ ruled annulus to rmax); returns the outer rim edge, its vertex and the rim curve's control points (local)
            let mut side = |st: &mut Step, net: &Vec<Vec<V3>>, sd: f64, out_up: bool| -> (usize, usize) {
                let outward = if out_up { gz } else { -gz };
                let rim: Vec<V3> = net.iter().map(|r| r[nr]).collect();
                let v = vertex(st, g(rim[0]));
                let cv = bs_curve(st, &rim.iter().map(|q| g(*q)).collect::<Vec<_>>(), 3);
                let ed = st.add(format!("EDGE_CURVE('',#{v},#{v},#{cv},.T.)"));
                let (surf, same) = match flat_cap(net) {
                    Some(n) => {
                        let ng = sf.rotation * n;
                        let ng = if pdot(&ng, &outward) < 0.0 { V3::new(-ng.x, -ng.y, -ng.z) } else { ng };
                        (plane(st, g(net[0][0]), ng), true)
                    }
                    None => {
                        let gn = gnet(net);
                        let surf = bs_surface(st, &gn, 3);
                        (surf, net_normal(&gn).dot(&outward) > 0.0)
                    }
                };
                faces.push(face(st, &[vec![(ed, out_up)]], surf, same));
                if e.rmax > sd + 1e-9 {
                    let s = e.rmax / sd;
                    let outer: Vec<V3> = rim.iter().map(|q| V3::new(q.x * s, q.y * s, q.z)).collect();
                    let vo = vertex(st, g(outer[0]));
                    let co = bs_curve(st, &outer.iter().map(|q| g(*q)).collect::<Vec<_>>(), 3);
                    let eo = st.add(format!("EDGE_CURVE('',#{vo},#{vo},#{co},.T.)"));
                    let ruled: Vec<Vec<V3>> = rim.iter().zip(&outer).map(|(a, b)| vec![g(*a), g(*b)]).collect();
                    let sr = bs_surface(st, &ruled, 1);
                    let same = (ruled[na / 4][0] - ruled[0][0]).cross(&(ruled[0][1] - ruled[0][0])).dot(&outward) > 0.0;
                    faces.push(face(st, &[vec![(eo, out_up)], vec![(ed, !out_up)]], sr, same));
                    (eo, vo)
                } else {
                    (ed, v)
                }
            };
            if flat_cap(&nf).is_none() || flat_cap(&nb).is_none() {
                st.fit.push((e.front, fit_err, nr));
            }
            let fr = side(st, &nf, e.sd_f, !up);
            let br = side(st, &nb, sdb, up);
            let (bot, top) = if up { (fr, br) } else { (br, fr) };
            // the wall: a cylinder of radius rmax; seam at angle 0
            let zb_ = |net: &Vec<Vec<V3>>| net[0][nr].z;
            let (zbot, ztop) = if up { (zb_(&nf), zb_(&nb)) } else { (zb_(&nb), zb_(&nf)) };
            let seam = line_edge(st, bot.1, top.1, g(V3::new(e.rmax, 0.0, zbot)), g(V3::new(e.rmax, 0.0, ztop)));
            let ac = st.ax(sf.origin, gz, sf.rotation * V3::x());
            let cyl = st.add(format!("CYLINDRICAL_SURFACE('',#{ac},{})", fmt(e.rmax, 6)));
            faces.push(face(st, &[vec![(bot.0, true), (seam, true), (top.0, false), (seam, false)]], cyl, true));
            let fl: Vec<String> = faces.iter().map(|f| format!("#{f}")).collect();
            let sh = st.add(format!("CLOSED_SHELL('',({}))", fl.join(",")));
            Ok(st.add(format!("MANIFOLD_SOLID_BREP('{solid_name}',#{sh})")))
        }
    }
}

/// Exact B-rep of one element: a coaxial lens or mirror of revolution (`step_solid`), anything else (`step_general`).
/// B-rep of a prism of flat faces ([`poly_build`]): planes bounded by straight edges.
fn step_poly(st: &mut Step, sys: &System, e: &Elem) -> Result<usize, String> {
    let pp = poly_build(sys, e)?;
    let vid: Vec<usize> = pp.v.iter().map(|q| vertex(st, *q)).collect();
    let mut edges: Vec<(usize, usize, usize)> = vec![];
    let mut faces = vec![];
    for (ids, n, _) in &pp.f {
        let mut lp = vec![];
        for t in 0..ids.len() {
            let (a, b) = (ids[t], ids[(t + 1) % ids.len()]);
            let (lo, hi) = (a.min(b), a.max(b));
            let id = match edges.iter().find(|q| q.0 == lo && q.1 == hi) {
                Some(q) => q.2,
                None => {
                    let id = line_edge(st, vid[lo], vid[hi], pp.v[lo], pp.v[hi]);
                    edges.push((lo, hi, id));
                    id
                }
            };
            lp.push((id, a == lo));
        }
        let pl = plane(st, pp.v[ids[0]], *n);
        faces.push(face(st, &[lp], pl, true));
    }
    let fl: Vec<String> = faces.iter().map(|f| format!("#{f}")).collect();
    let sh = st.add(format!("CLOSED_SHELL('',({}))", fl.join(",")));
    Ok(st.add(format!("MANIFOLD_SOLID_BREP('element {}',#{sh})", e.front + 1)))
}

fn step_element(st: &mut Step, p: &Prescription, sys: &System, e: &Elem) -> Result<usize, String> {
    if !e.poly.is_empty() {
        return step_poly(st, sys, e);
    }
    match step_solid(st, p, sys, e)? {
        Some(id) => Ok(id),
        None => step_general(st, sys, e),
    }
}

fn step_solid(st: &mut Step, p: &Prescription, sys: &System, e: &Elem) -> Result<Option<usize>, String> {
    if e.outline != Outline::Round || e.axis != e.front {
        return Ok(None);
    }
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
    let Some(r1) = simple(e.front) else { return Ok(None) };
    // the back surface in the front frame
    let (r2, tb) = match e.back {
        Some(b) => {
            let sb = &sys.surfaces[b];
            let Some(r2) = simple(b) else { return Ok(None) };
            let rel = sf.rotation.transpose() * sb.rotation;
            let off = sf.rotation.transpose() * (sb.origin - sf.origin);
            if (rel - M3::identity()).abs().max() > 1e-9 || off.x.abs() > 1e-9 || off.y.abs() > 1e-9 {
                return Ok(None);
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
    let et = if up { z2 - z1 } else { z1 - z2 };
    if et <= 0.0 {
        return Err(format!("row {}: the two faces of this element meet before its edge (edge thickness {} mm); add center thickness or reduce the clear apertures", e.front + 1, fmt(et, 3)));
    }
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
    // a surface of revolution is bounded by its rim circle and the profile curve as a seam, apex to rim, both ways
    let cap = |st: &mut Step, rad: Cap, z0: f64, sd: f64, ed: usize, vr: usize, out_up: bool| -> Result<usize, String> {
        let mut seam = None;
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
                let va = vertex(st, gp(z0 + cp[0].1, cp[0].0));
                seam = Some(st.add(format!("EDGE_CURVE('',#{va},#{vr},#{cv},.T.)")));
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
        let oe = st.add(format!("ORIENTED_EDGE('',*,*,#{ed},{})", tf(out_up)));
        let lp = match seam {
            Some(sm) => {
                let (s1, s2) = (st.add(format!("ORIENTED_EDGE('',*,*,#{sm},.T.)")), st.add(format!("ORIENTED_EDGE('',*,*,#{sm},.F.)")));
                st.add(format!("EDGE_LOOP('',(#{s1},#{oe},#{s2}))"))
            }
            None => st.add(format!("EDGE_LOOP('',(#{oe}))")),
        };
        let fb = st.add(format!("FACE_OUTER_BOUND('',#{lp},.T.)"));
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
        faces.push(cap(st, r1, 0.0, e.sd_f, ef, vf, front_out)?);
        faces.push(annulus(st, z1, eo, ef, front_out));
        (eo, vo, z1)
    } else {
        faces.push(cap(st, r1, 0.0, e.sd_f, ef, vf, front_out)?);
        (ef, vf, z1)
    };
    let back_rim = if e.back.is_some() {
        let (eb, vb) = circle(st, z2, e.sd_b);
        if e.rmax > e.sd_b + 1e-9 {
            let (eo, vo) = circle(st, z2, e.rmax);
            faces.push(cap(st, r2, tb, e.sd_b, eb, vb, up)?);
            faces.push(annulus(st, z2, eo, eb, up));
            (eo, vo, z2)
        } else {
            faces.push(cap(st, r2, tb, e.sd_b, eb, vb, up)?);
            (eb, vb, z2)
        }
    } else {
        let (eb, vb) = circle(st, e.zb, e.rmax);
        faces.push(cap(st, Cap::Elem(None), e.zb, e.rmax, eb, vb, up)?);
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
    Ok(Some(st.add(format!("MANIFOLD_SOLID_BREP('element {}',#{sh})", e.front + 1))))
}

/// Name of an element as a part: its rows' names, else its kind and number.
/// A STEP string: quoted, apostrophes doubled, outside printable ASCII as \X2\ hex (ISO 10303-21).
fn step_str(t: &str) -> String {
    let mut o = String::from("'");
    for ch in t.chars() {
        match ch {
            '\'' => o.push_str("''"),
            '\\' => o.push_str("\\\\"),
            ' '..='~' => o.push(ch),
            _ => {
                let mut b = [0u16; 2];
                let hex: String = ch.encode_utf16(&mut b).iter().map(|u| format!("{u:04X}")).collect();
                o.push_str(&format!("\\X2\\{hex}\\X0\\"));
            }
        }
    }
    o.push('\'');
    o
}

fn el_name(p: &Prescription, e: &Elem, k: usize) -> String {
    let rn = |i: usize| p.rows[i].name.trim().to_string();
    match e.back {
        Some(b) if !rn(e.front).is_empty() || !rn(b).is_empty() => format!("{} / {}", rn(e.front), rn(b)),
        None if !rn(e.front).is_empty() => rn(e.front),
        _ => format!("{} {}", if e.mirror { "Mirror" } else { "Element" }, k + 1),
    }
}

/// STEP text (AP214): an assembly with one part per element, each with its solid (global coordinates), name and
/// material; and the B-spline fits.
fn step(p: &Prescription, sys: &System, els: &[Elem], name: &str, summaries: &[Value]) -> Result<(String, Vec<(usize, f64, usize)>), String> {
    let nm = name.replace('\'', "");
    let mut st = Step { lines: vec![], fit: vec![] };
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
    let top = st.add(format!("SHAPE_REPRESENTATION('{nm}',(#{origin}),#14)"));
    st.add(format!("SHAPE_DEFINITION_REPRESENTATION(#9,#{top})"));
    for (k, e) in els.iter().enumerate() {
        let sid = step_element(&mut st, p, sys, e)?;
        let pn = step_str(&el_name(p, e, k));
        let pr = st.add(format!("PRODUCT({pn},{pn},'',(#3))"));
        st.add(format!("PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#{pr}))"));
        let pf = st.add(format!("PRODUCT_DEFINITION_FORMATION('','',#{pr})"));
        let pd = st.add(format!("PRODUCT_DEFINITION('design','',#{pf},#4)"));
        let ps = st.add(format!("PRODUCT_DEFINITION_SHAPE('','',#{pd})"));
        let pa = st.ax(V3::zeros(), V3::z(), V3::x());
        let rp = st.add(format!("ADVANCED_BREP_SHAPE_REPRESENTATION({pn},(#{pa},#{sid}),#14)"));
        st.add(format!("SHAPE_DEFINITION_REPRESENTATION(#{ps},#{rp})"));
        let nu = st.add(format!("NEXT_ASSEMBLY_USAGE_OCCURRENCE('{}',{pn},'',#8,#{pd},$)", k + 1));
        let ns = st.add(format!("PRODUCT_DEFINITION_SHAPE('','',#{nu})"));
        let it = st.add(format!("ITEM_DEFINED_TRANSFORMATION('','',#{pa},#{origin})"));
        let rr = st.add(format!("(REPRESENTATION_RELATIONSHIP('','',#{rp},#{top})REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#{it})SHAPE_REPRESENTATION_RELATIONSHIP())"));
        st.add(format!("CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#{rr},#{ns})"));
        if let Some(m) = summaries.get(k).and_then(|q| q["material"].as_str()).filter(|m| !m.is_empty()) {
            st.add(format!("MATERIAL_DESIGNATION({},(#{pd}))", step_str(m)));
        }
    }
    let mut s = String::from("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('Polartrace optical elements'),'2;1');\n");
    s += &format!("FILE_NAME('{nm}.step','',('Polartrace'),(''),'Polartrace','Polartrace','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN {{ 1 0 10303 214 1 1 1 1 }}'));\nENDSEC;\nDATA;\n");
    for (i, l) in st.lines.iter().enumerate() {
        s += &format!("#{}={};\n", i + 1, l);
    }
    s += "ENDSEC;\nEND-ISO-10303-21;\n";
    Ok((s, st.fit))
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
    // center thickness dimension below the part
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
    row(&mut s, &mut y, "Center thickness", format!("{} ± {}", fmt(d["center_thickness"].as_f64().unwrap_or(0.0), 3), fmt(t_ct, 3)), false);
    row(&mut s, &mut y, "Edge thickness", fmt(d["edge_thickness"].as_f64().unwrap_or(0.0), 3), false);
    row(&mut s, &mut y, "Diameter", format!("{} +0/−{}", fmt(2.0 * e.rmax, 3), fmt(t_dia, 3)), false);
    row(&mut s, &mut y, "Sag 1 / 2", format!("{} / {}", fmt(d["sag_front"].as_f64().unwrap_or(0.0), 4), fmt(d["sag_back"].as_f64().unwrap_or(0.0) - if e.back.is_some() { 0.0 } else { e.zb }, 4)), false);
    row(&mut s, &mut y, "Volume", format!("{} mm³", fmt(d["volume_mm3"].as_f64().unwrap_or(0.0), 1)), false);
    y += 8.0;
    row(&mut s, &mut y, "ISO 10110", "".into(), true);
    row(&mut s, &mut y, "  0/ stress birefr.", fmt(stress, 0) + " nm/cm", false);
    row(&mut s, &mut y, "  3/ form (both)", format!("3/ {}({})", fmt(f_pow, 0), fmt(f_irr, 0)), false);
    row(&mut s, &mut y, "  4/ centering", format!("4/ {}′", fmt(t_cen, 1)), false);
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
    let extra = req["bodies"].as_array().map(|a| !a.is_empty()).unwrap_or(false) || req["rays"].as_array().map(|a| !a.is_empty()).unwrap_or(false);
    let mut els = match elements(&p, &sys, wl, req) {
        Ok(v) => v,
        // with `rows: []` only the bodies and rays are wanted: the optical elements need not be valid
        Err(e) if (e == NO_ELEMENTS || req["rows"].as_array().map(|a| a.is_empty()).unwrap_or(false)) && extra => vec![],
        Err(e) => return Err(e),
    };
    if let Some(list) = req["elements"].as_array() {
        let want: Vec<usize> = list.iter().filter_map(|v| v.as_u64().map(|x| x as usize)).collect();
        els = els.into_iter().enumerate().filter(|(i, _)| want.contains(i)).map(|x| x.1).collect();
        if els.is_empty() && !extra {
            return Err("none of the requested elements exist".into());
        }
    }
    if let Some(keep) = req["rows"].as_array() {
        let keep: Vec<usize> = keep.iter().filter_map(|v| v.as_u64().map(|x| x as usize)).collect();
        els.retain(|e| keep.contains(&e.front));
    }
    if let Some(skip) = req["skip_rows"].as_array() {
        let skip: Vec<usize> = skip.iter().filter_map(|v| v.as_u64().map(|x| x as usize)).collect();
        els.retain(|e| !skip.contains(&e.front));
    }
    let name: String = p.name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    let name = if name.is_empty() { "polartrace".to_string() } else { name };
    let format = req["format"].as_str().unwrap_or("step");
    let (dna, dnr) = match req["quality"].as_str() {
        Some("draft") => (32, 6),
        Some("normal") => (96, 24),
        Some("fine") => (256, 64),
        _ => (64, 16),
    };
    let mut na = (req["segments"].as_u64().map(|x| x as usize).unwrap_or(dna)).clamp(8, 720);
    let mut nr = (req["rings"].as_u64().map(|x| x as usize).unwrap_or(dnr)).clamp(1, 200);
    if let Some(tol) = req["chord_tolerance"].as_f64().filter(|t| *t > 0.0 && t.is_finite()) {
        let rr = els.iter().map(|e| e.rmax).fold(1.0, f64::max);
        let c = (1.0 - tol / rr).clamp(-1.0, 1.0);
        let a = c.acos();
        na = (if a > 0.0 { (std::f64::consts::PI / a).ceil() as usize } else { 720 }).clamp(8, 720);
        nr = (na / 4).clamp(2, 200);
    }
    let mut warnings: Vec<String> = vec![];
    let mut body_info: Vec<Value> = vec![];
    let mut spline_fit: Option<Value> = None;
    let mut spline_fit_out: Option<Value> = None;
    let summaries: Vec<Value> = els.iter().map(|e| summary(&p, &sys, e, req, na, nr)).collect::<Result<_, _>>()?;
    for e in els.iter().filter(|e| e.chamfer > 0.0 && e.poly.is_empty()) {
        warnings.push(format!("row {}: the engine cuts chamfers on flat-faced prisms only; this part is written without one", e.front + 1));
    }
    let (text, data, ext, mime) = if format == "step" {
        if extra || req["stop_plate"].as_bool() == Some(true) || req["detector"].as_bool() == Some(true) {
            warnings.push("STEP holds the optical elements only; rays, plates and other bodies are written to the mesh formats (stl, stl_binary, obj, 3mf)".into());
        }
        if els.is_empty() {
            return Err(NO_ELEMENTS.into());
        }
        if req["step_fragment"].as_bool() == Some(true) {
            // the solids' entities alone, numbered from 1, for a client that writes them into its own STEP file
            let mut st = Step { lines: vec![], fit: vec![] };
            let ids: Vec<usize> = els.iter().map(|e| step_element(&mut st, &p, &sys, e)).collect::<Result<_, _>>()?;
            return Ok(json!({"format": "step", "entities": st.lines, "solids": ids, "elements": summaries, "warnings": warnings, "spline_fit": fit_json(&st.fit)}));
        }
        let (text, fit) = step(&p, &sys, &els, &name, &summaries)?;
        spline_fit = Some(fit_json(&fit));
        (Some(text), None, "step", "application/step")
    } else {
        if !["stl", "stl_binary", "obj", "3mf"].contains(&format) {
            return Err(format!("unknown CAD format '{format}' (step, stl, stl_binary, obj or 3mf)"));
        }
        let mut bodies: Vec<Body> = vec![];
        for (k, e) in els.iter().enumerate() {
            let (tris, clamped) = mesh_el(&sys, e, na, nr)?;
            let rn = |i: usize| p.rows[i].name.trim().to_string();
            let nm = match e.back {
                Some(b) if !rn(e.front).is_empty() || !rn(b).is_empty() => format!("{} / {}", rn(e.front), rn(b)),
                None if !rn(e.front).is_empty() => rn(e.front),
                _ => format!("{} {}", if e.mirror { "Mirror" } else { "Element" }, k + 1),
            };
            if clamped {
                warnings.push(format!("{nm}: its faces cross inside the outline; the solid was closed where they meet"));
            } else if e.back.is_some() && e.outline == Outline::Round {
                let (ct, et) = (summaries[k]["center_thickness"].as_f64().unwrap_or(0.0), summaries[k]["edge_thickness"].as_f64().unwrap_or(0.0));
                if ct * et <= 0.0 {
                    let s = if ct < 0.0 { -1.0 } else { 1.0 };
                    warnings.push(format!("{nm}: its faces meet before the edge (edge thickness {} mm), so the mesh crosses itself; add center thickness or reduce the clear apertures", fmt(et * s, 3)));
                }
            }
            let sf = &sys.surfaces[e.axis];
            bodies.push(Body { name: nm, kind: if e.mirror { "mirror" } else { "lens" }, tris, origin: sf.origin, rot: sf.rotation });
        }
        if req["stop_plate"].as_bool() == Some(true) {
            match p.stop.filter(|i| *i < sys.surfaces.len()) {
                Some(i) => {
                    let s = &sys.surfaces[i];
                    let ri = extent(s).ok_or("the stop needs a semi-diameter for its plate")?;
                    let ro = req["stop_outer"].as_f64().filter(|r| *r > ri).unwrap_or(ri * 1.4 + 2.0);
                    let tt = 0.25;
                    bodies.push(Body { name: "Aperture stop".into(), kind: "stop", tris: revolve(&[(ri, -tt), (ro, -tt), (ro, tt), (ri, tt)], s.origin, &s.rotation, na), origin: s.origin, rot: s.rotation });
                }
                None => warnings.push("no aperture stop is set; no stop plate written".into()),
            }
        }
        if req["detector"].as_bool() == Some(true) {
            let s = sys.surfaces.last().ok_or("no rows")?;
            let t = req["detector_thickness"].as_f64().filter(|t| *t > 0.0).unwrap_or(0.5);
            let tris = match (rect_half(s), extent(s)) {
                (Some((hx, hy)), _) => Some(cuboid(hx, hy, 0.0, t, s.origin, &s.rotation)),
                (None, Some(r)) => Some(revolve(&[(0.0, 0.0), (r, 0.0), (r, t), (0.0, t)], s.origin, &s.rotation, na)),
                _ => None,
            };
            match tris {
                Some(tris) => bodies.push(Body { name: "Detector".into(), kind: "detector", tris, origin: s.origin, rot: s.rotation }),
                None => warnings.push("the image row has no aperture; no detector plate written".into()),
            }
        }
        if let Some(list) = req["bodies"].as_array() {
            for (k, bv) in list.iter().enumerate() {
                let tris = body_triangles(bv, k, na)?;
                let (o, rot) = frame_of(vec3(&bv["origin"]), vec3(&bv["axis_z"]), vec3(&bv["axis_x"]))?;
                let nm = bv["name"].as_str().map(|s| s.to_string()).unwrap_or_else(|| format!("Body {}", k + 1));
                bodies.push(Body { name: nm, kind: "part", tris, origin: o, rot });
            }
        }
        if let Some(list) = req["rays"].as_array() {
            let lines: Vec<Vec<V3>> = list.iter().map(|l| l.as_array().map(|a| a.iter().filter_map(vec3).collect()).unwrap_or_default()).collect();
            let rad = req["ray_diameter"].as_f64().filter(|d| *d > 0.0).unwrap_or(0.2) / 2.0;
            let tris = tubes(&lines, rad, 8);
            if !tris.is_empty() {
                bodies.push(Body { name: "Rays".into(), kind: "rays", tris, origin: V3::zeros(), rot: M3::identity() });
            }
        }
        if bodies.is_empty() {
            return Err("nothing to export".into());
        }
        body_info = bodies.iter().map(|b| json!({"name": b.name, "kind": b.kind, "triangles": b.tris.len(), "volume_mm3": volume(&b.tris)})).collect();
        let inch = req["units"].as_str() == Some("in");
        let local = req["frame"].as_str() == Some("local");
        let scale = if inch { 1.0 / 25.4 } else { 1.0 };
        let mut seen: Vec<String> = vec![];
        let named: Vec<(String, Vec<[V3; 3]>)> = bodies
            .iter()
            .map(|b| {
                let base = safe_name(&b.name);
                let mut nm = base.clone();
                let mut k = 2;
                while seen.contains(&nm) {
                    nm = format!("{base}_{k}");
                    k += 1;
                }
                seen.push(nm.clone());
                (if format == "3mf" { b.name.clone() } else { nm }, out_pts(b, local, scale))
            })
            .collect();
        let unit_word = if inch { "inch" } else { "millimeter" };
        let separate = req["parts"].as_str() == Some("separate") && format != "3mf";
        let one = |f: &str, set: &[(String, Vec<[V3; 3]>)]| -> Vec<u8> {
            match f {
                "stl" => stl_ascii(set).into_bytes(),
                "stl_binary" => stl_binary(&name, set),
                _ => obj(if inch { "in" } else { "mm" }, set).into_bytes(),
            }
        };
        let fext = if format == "obj" { "obj" } else { "stl" };
        if separate {
            let files: Vec<(String, Vec<u8>)> = named.iter().map(|b| (format!("{}.{fext}", b.0), one(format, std::slice::from_ref(b)))).collect();
            (None, Some(zip_store(&files)), "zip", "application/zip")
        } else {
            match format {
                "stl" => (Some(stl_ascii(&named)), None, "stl", "model/stl"),
                "obj" => (Some(obj(if inch { "in" } else { "mm" }, &named)), None, "obj", "model/obj"),
                "stl_binary" => (None, Some(stl_binary(&name, &named)), "stl", "model/stl"),
                _ => (None, Some(three_mf(unit_word, &named)), "3mf", "model/3mf"),
            }
        }
    };
    if let Some(f) = spline_fit {
        warnings.extend(f.as_array().into_iter().flatten().filter(|q| q["max_error_nm"].as_f64().unwrap_or(0.0) > FIT_TOL * 1e6).map(|q| {
            format!("row {}: a face written as a B-spline departs up to {} nm from its true shape (finest grid {}); export a mesh at a fine resolution if that matters", q["row"].as_u64().unwrap_or(0) + 1, fmt(q["max_error_nm"].as_f64().unwrap_or(0.0), 1), q["grid"])
        }));
        spline_fit_out = Some(f);
    }
    let mut out = json!({"format": format, "file_name": format!("{name}.{ext}"), "mime": mime, "elements": summaries, "bodies": body_info, "warnings": warnings, "units": if req["units"].as_str() == Some("in") && format != "step" { "in" } else { "mm" }});
    if let Some(t) = text {
        out["text"] = json!(t);
    }
    if let Some(f) = spline_fit_out {
        out["spline_fit"] = f;
    }
    if let Some(d) = data {
        out["data"] = json!(base64(&d));
        out["encoding"] = json!("base64");
    }
    Ok(out)
}
