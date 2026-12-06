//! Gaussian beams and fibre coupling.
//!
//! * `gaussian_beam`: a (possibly elliptical, M² > 1) Gaussian beam is carried
//!   through the system with the complex beam parameter q. The ray-transfer
//!   (ABCD) matrices come from real rays traced next to the beam's central ray
//!   (a position and an angle offset in each transverse direction), so tilted,
//!   decentred and folded systems work; reduced angles n·u keep det = 1:
//!   q̃′ = (A q̃ + B)/(C q̃ + D), q̃ = q/n, q = z + i z_R, z_R = π n w₀²/(M² λ).
//! * `fiber_coupling`: the beam is sampled at a start plane (amplitude and
//!   wavefront curvature of the Gaussian there), traced as rays, and each exit ray
//!   is followed to a plane ⟂ the fibre axis just after the last surface before
//!   the image (field there: amplitude from the ray density, phase k₀·OPL). The
//!   coupling is the overlap with the fibre mode backed up to that plane (Gaussian
//!   amplitude from q, wavefront the exact sphere of the beam's radius R),
//!   η = |Σ √(I dA dA′) (ê·E) e^{iφ} F*|² / (P · ∫|F|²dA′), dA′ = |∂(X,Y)/∂(u,v)| dA
//!   from neighbouring rays and E the PRT field times √(flux factor). A single-mode fibre sums its two polarization modes;
//!   a PM fibre reports the slow and fast axes and the extinction ratio.

use pt_core::math::*;
use pt_core::prt::transverse_basis;
use pt_core::ray::{Ray, RayPath};
use pt_core::system::Prescription;
use serde_json::{json, Value};

fn de(e: serde_json::Error) -> String {
    format!("bad request: {e}")
}
fn pair(v: &Value, d: f64) -> [f64; 2] {
    match v {
        Value::Array(a) if a.len() >= 2 => [a[0].as_f64().unwrap_or(d), a[1].as_f64().unwrap_or(d)],
        Value::Number(n) => {
            let x = n.as_f64().unwrap_or(d);
            [x, x]
        }
        _ => [d, d],
    }
}
fn opt_inf(x: f64) -> Value {
    if x.is_finite() { json!(x) } else { Value::Null }
}

/// The input beam of both commands.
pub(crate) struct Beam {
    pub w0: [f64; 2],
    pub waist_z: f64,
    pub start_z: f64,
    pub m2: f64,
    pub center: [f64; 2],
    pub k0: V3,
    pub ex: V3,
    pub ey: V3,
}

pub(crate) fn beam_of(req: &Value) -> Result<Beam, String> {
    let b = &req["beam"];
    let w0 = pair(&b["waist"], 1.0);
    if !(w0[0] > 0.0 && w0[1] > 0.0) {
        return Err("the beam waist must be positive".into());
    }
    let start_z = b["start_z"].as_f64().unwrap_or(-1.0);
    let waist_z = b["waist_z"].as_f64().unwrap_or(start_z);
    let m2 = b["m2"].as_f64().unwrap_or(1.0);
    if !(m2 >= 1.0) {
        return Err("M² must be at least 1".into());
    }
    let ang = pair(&b["angle_deg"], 0.0);
    let k0 = V3::new(ang[0].to_radians().tan(), ang[1].to_radians().tan(), 1.0).normalize();
    let (ex, ey) = transverse_basis(&k0);
    Ok(Beam { w0, waist_z, start_z, m2, center: pair(&b["center"], 0.0), k0, ex, ey })
}

impl Beam {
    fn origin(&self) -> V3 {
        V3::new(self.center[0], self.center[1], self.start_z)
    }
    /// q at the start plane (axis 0 = x, 1 = y), in a medium of index n.
    fn q_start(&self, a: usize, n: f64, lam: f64) -> C {
        let zr = std::f64::consts::PI * n * self.w0[a] * self.w0[a] / (self.m2 * lam);
        c((self.start_z - self.waist_z) / self.k0.z, zr)
    }
}

/// Beam radius, wavefront radius, waist radius and distance to the waist for q in index n.
fn beam_props(q: C, n: f64, lam_m2: f64) -> (f64, f64, f64, f64) {
    let inv = c(1.0, 0.0) / q;
    let w = (-lam_m2 / (std::f64::consts::PI * n * inv.im)).sqrt();
    let r = if inv.re.abs() < 1e-300 { f64::INFINITY } else { 1.0 / inv.re };
    let w0 = (q.im * lam_m2 / (std::f64::consts::PI * n)).sqrt();
    (w, r, w0, -q.re)
}

/// Transverse offset and reduced slope of ray `b` against ray `a` at hit `s`, along `e`.
fn measure(a: &RayPath, b: &RayPath, s: usize, e: &V3) -> (f64, f64) {
    let (ha, hb) = (&a.hits[s], &b.hits[s]);
    let (ka, kb) = (ha.k_out, hb.k_out);
    let w = hb.r - ha.r;
    let w0 = w - kb * (w.dot(&ka) / kb.dot(&ka));
    (w0.dot(e), kb.dot(e) / kb.dot(&ka) * ha.n_out.re)
}

pub fn run_beam(req: &Value) -> Result<Value, String> {
    let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(de)?;
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let bm = beam_of(req)?;
    let sys = p.build();
    let prep = sys.prepare(wl);
    let n_amb = sys.ambient.index(wl).re;
    let lam = wl * 1e-3;
    let lm = lam * bm.m2;
    let o = bm.origin();
    let chief = prep.trace(&Ray::new(o, bm.k0, wl));
    if !chief.ok() || chief.hits.is_empty() {
        return Err("the beam's central ray does not get through the system".into());
    }
    let (h, u) = (1e-4, 1e-5);
    let es = [bm.ex, bm.ey];
    let mut pos = vec![];
    let mut ang = vec![];
    for e in &es {
        let a = prep.trace(&Ray::new(o + e * h, bm.k0, wl));
        let b = prep.trace(&Ray::new(o, (bm.k0 + e * u).normalize(), wl));
        if !a.ok() || !b.ok() || a.hits.len() != chief.hits.len() || b.hits.len() != chief.hits.len() {
            return Err("rays next to the beam's central ray do not follow it through the system".into());
        }
        pos.push(a);
        ang.push(b);
    }
    let nh = chief.hits.len();
    let qin = [bm.q_start(0, n_amb, lam) / n_amb, bm.q_start(1, n_amb, lam) / n_amb];
    let mut surfaces = vec![];
    let (mut pz, mut pwx, mut pwy) = (vec![], vec![], vec![]);
    let steps = (req["steps"].as_f64().unwrap_or(24.0) as usize).clamp(2, 400);
    // first gap: start plane to the first surface, in the ambient medium
    let mut zc = 0.0;
    let mut prev_r = o;
    let mut prev_q = [qin[0] * n_amb, qin[1] * n_amb];
    let mut prev_n = n_amb;
    let mut coupling: f64 = 0.0;
    let mut last = Value::Null;
    for s in 0..nh {
        let hit = &chief.hits[s];
        let len = (hit.r - prev_r).norm();
        for k in 0..steps {
            let t = len * k as f64 / steps as f64;
            pz.push(zc + t);
            pwx.push(beam_props(prev_q[0] + t, prev_n, lm).0);
            pwy.push(beam_props(prev_q[1] + t, prev_n, lm).0);
        }
        zc += len;
        let ns = hit.n_out.re;
        let kc = hit.k_out;
        let ex_s = {
            let v = hit.q_cum * bm.ex;
            (v - kc * v.dot(&kc)).normalize()
        };
        let ey_s = kc.cross(&ex_s);
        let ef = [ex_s, ey_s];
        let mut abcd = [[0.0; 4]; 2];
        let mut q = [c(0.0, 0.0); 2];
        for ax in 0..2 {
            let (ya, sa) = measure(&chief, &pos[ax], s, &ef[ax]);
            let (yb, sb) = measure(&chief, &ang[ax], s, &ef[ax]);
            let m = [ya / h, yb / (n_amb * u), sa / h, sb / (n_amb * u)];
            let (yc, _) = measure(&chief, &pos[ax], s, &ef[1 - ax]);
            let (ycb, _) = measure(&chief, &ang[ax], s, &ef[1 - ax]);
            coupling = coupling.max((yc / h).abs()).max((ycb / (n_amb * u)).abs() / (m[1].abs() + 1.0));
            let qt = (qin[ax] * m[0] + m[1]) / (qin[ax] * m[2] + m[3]);
            q[ax] = qt * ns;
            abcd[ax] = m;
        }
        let (wx, rx, w0x, dx) = beam_props(q[0], ns, lm);
        let (wy, ry, w0y, dy) = beam_props(q[1], ns, lm);
        let o = json!({"surface": hit.surface, "z": zc, "n": ns, "w": [wx, wy], "radius": [opt_inf(rx), opt_inf(ry)], "waist": [w0x, w0y], "waist_distance": [dx, dy],
            "rayleigh": [q[0].im, q[1].im], "abcd": abcd, "position": [hit.r.x, hit.r.y, hit.r.z]});
        surfaces.push(o.clone());
        last = o;
        prev_r = hit.r;
        prev_q = q;
        prev_n = ns;
    }
    // after the image surface: out to just past the farther waist (or the last gap's length)
    let ext = req["after"].as_f64().unwrap_or(0.0).max(0.0);
    if ext > 0.0 {
        for k in 0..=steps {
            let t = ext * k as f64 / steps as f64;
            pz.push(zc + t);
            pwx.push(beam_props(prev_q[0] + t, prev_n, lm).0);
            pwy.push(beam_props(prev_q[1] + t, prev_n, lm).0);
        }
    } else {
        pz.push(zc);
        pwx.push(beam_props(prev_q[0], prev_n, lm).0);
        pwy.push(beam_props(prev_q[1], prev_n, lm).0);
    }
    let (wi_x, ri_x, _, _) = beam_props(qin[0] * n_amb, n_amb, lm);
    let (wi_y, ri_y, _, _) = beam_props(qin[1] * n_amb, n_amb, lm);
    Ok(json!({"input": {"w": [wi_x, wi_y], "radius": [opt_inf(ri_x), opt_inf(ri_y)], "rayleigh": [qin[0].im * n_amb, qin[1].im * n_amb], "n": n_amb,
        "divergence_mrad": [lm / (std::f64::consts::PI * n_amb * bm.w0[0]) * 1e3, lm / (std::f64::consts::PI * n_amb * bm.w0[1]) * 1e3]},
        "surfaces": surfaces, "image": last, "profile": {"z": pz, "wx": pwx, "wy": pwy}, "cross_coupling": coupling,
        "astigmatic_coupling": coupling > 1e-6}))
}

pub fn run_fiber(req: &Value) -> Result<Value, String> {
    let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(de)?;
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let bm = beam_of(req)?;
    let fb = &req["fiber"];
    let wf = match (fb["mode_radius"].as_f64(), fb["mfd_um"].as_f64()) {
        (Some(r), _) => r,
        (None, Some(d)) => d * 5e-4,
        _ => return Err("the fibre needs a mode_radius (mm) or mfd_um".into()),
    };
    if !(wf > 0.0) {
        return Err("the fibre mode radius must be positive".into());
    }
    let pm = fb["kind"].as_str() == Some("pm");
    let off = pair(&fb["offset"], 0.0);
    let dz = fb["defocus"].as_f64().unwrap_or(0.0);
    let tilt = pair(&fb["tilt_deg"], 0.0);
    let slow = fb["slow_axis_deg"].as_f64().unwrap_or(0.0).to_radians();
    let jv = &req["polarization"]["jones"];
    let jx = c(jv[0][0].as_f64().unwrap_or(1.0), jv[0][1].as_f64().unwrap_or(0.0));
    let jy = c(jv[1][0].as_f64().unwrap_or(0.0), jv[1][1].as_f64().unwrap_or(0.0));
    let jn = (jx.norm_sqr() + jy.norm_sqr()).sqrt();
    if !(jn > 0.0) {
        return Err("the polarization needs a non-zero Jones vector".into());
    }
    let (jx, jy) = (jx / jn, jy / jn);
    let n = (req["n"].as_f64().unwrap_or(64.0) as usize).clamp(8, 400);
    let extent = req["extent"].as_f64().unwrap_or(2.5).clamp(1.0, 5.0);
    let sys = p.build();
    let prep = sys.prepare(wl);
    let n_amb = sys.ambient.index(wl).re;
    let lam = wl * 1e-3;
    let k0 = 2.0 * std::f64::consts::PI / lam;
    let o = bm.origin();
    let chief = prep.trace(&Ray::new(o, bm.k0, wl));
    if !chief.ok() || chief.hits.is_empty() {
        return Err("the beam's central ray does not get through the system".into());
    }
    let hc = chief.hits.last().unwrap();
    let (p0, kc, n_img) = (hc.r, hc.k_out, hc.n_out.re);
    let exc = {
        let v = hc.q_cum * bm.ex;
        (v - kc * v.dot(&kc)).normalize()
    };
    let eyc = kc.cross(&exc);
    let pf = p0 + exc * off[0] + eyc * off[1] + kc * dz;
    let af = (kc + exc * tilt[0].to_radians().tan() + eyc * tilt[1].to_radians().tan()).normalize();
    let fx = (exc - af * af.dot(&exc)).normalize();
    let fy = af.cross(&fx);
    let (sa, ca) = slow.sin_cos();
    let es = fx * ca + fy * sa;
    let ef = fy * ca - fx * sa;
    // the beam at the start plane
    let mut wst = [0.0; 2];
    let mut rst = [0.0; 2];
    for a in 0..2 {
        let (w, r, _, _) = beam_props(bm.q_start(a, n_amb, lam), n_amb, lam * bm.m2);
        wst[a] = w;
        rst[a] = r;
    }
    let e_in = cv(&bm.ex) * jx + cv(&bm.ey) * jy;
    let du = 2.0 * extent * wst[0] / n as f64;
    let dv = 2.0 * extent * wst[1] / n as f64;
    let da = du * dv;
    // overlap plane ⟂ fibre axis, through the chief ray just after the last surface before the image
    let nh = chief.hits.len();
    let (q_pt, n_pl) = if nh >= 2 { (chief.hits[nh - 2].r, chief.hits[nh - 2].n_out.re) } else { (o, n_amb) };
    if (n_pl - n_img).abs() > 1e-12 {
        return Err("the medium before the image surface differs from the one after it".into());
    }
    let dist = (pf - q_pt).dot(&af);
    let cp = pf - af * dist;
    let zr_f = std::f64::consts::PI * n_img * wf * wf / lam;
    // per sample: ok, plane coordinates, (slow, fast) field with phase
    let nn = n * n;
    let mut ok = vec![false; nn];
    let mut xy = vec![(0.0, 0.0); nn];
    let mut amp = vec![(c(0.0, 0.0), c(0.0, 0.0)); nn];
    let (mut p_through, mut p_trans) = (0.0, 0.0);
    for j in 0..n {
        for i in 0..n {
            let u = -extent * wst[0] + (i as f64 + 0.5) * du;
            let v = -extent * wst[1] + (j as f64 + 0.5) * dv;
            let inten = (-2.0 * (u * u / (wst[0] * wst[0]) + v * v / (wst[1] * wst[1]))).exp();
            let curv_x = if rst[0].is_finite() { u / rst[0] } else { 0.0 };
            let curv_y = if rst[1].is_finite() { v / rst[1] } else { 0.0 };
            let ph_in = n_amb * (if rst[0].is_finite() { u * u / (2.0 * rst[0]) } else { 0.0 } + if rst[1].is_finite() { v * v / (2.0 * rst[1]) } else { 0.0 });
            let r0 = o + bm.ex * u + bm.ey * v;
            let d0 = (bm.k0 + bm.ex * curv_x + bm.ey * curv_y).normalize();
            let path = prep.trace(&Ray::new(r0, d0, wl));
            if !path.ok() || path.hits.len() != nh {
                continue;
            }
            let hl = path.hits.last().unwrap();
            let e = hl.prt_cum * e_in;
            let fl = hl.flux_factor_cum.max(0.0);
            let (r, k, opl) = if nh >= 2 { let h = &path.hits[nh - 2]; (h.r, h.k_out, h.opl_cum) } else { (r0, d0, 0.0) };
            let t = (cp - r).dot(&af) / k.dot(&af);
            let x = r + k * t - cp;
            let phase = k0 * (ph_in + opl + n_img * t);
            let rot = c(phase.cos(), phase.sin()) * (inten * fl).sqrt();
            let idx = j * n + i;
            ok[idx] = true;
            xy[idx] = (x.dot(&fx), x.dot(&fy));
            amp[idx] = (cv(&es).dot(&e) * rot, cv(&ef).dot(&e) * rot);
            p_through += inten * da;
            p_trans += inten * da * e.norm_squared() * fl;
        }
    }
    // Jacobian of the plane coordinates on the grid
    let jac = |idx: usize| -> f64 {
        let (i, j) = (idx % n, idx / n);
        let d = |ia: usize, ja: usize, ib: usize, jb: usize, h: f64| -> Option<(f64, f64)> {
            let (a, b) = (ja * n + ia, jb * n + ib);
            if ok[a] && ok[b] {
                Some(((xy[b].0 - xy[a].0) / h, (xy[b].1 - xy[a].1) / h))
            } else {
                None
            }
        };
        let gu = if i > 0 && i + 1 < n { d(i - 1, j, i + 1, j, 2.0 * du) } else { None }
            .or_else(|| if i + 1 < n { d(i, j, i + 1, j, du) } else { None })
            .or_else(|| if i > 0 { d(i - 1, j, i, j, du) } else { None });
        let gv = if j > 0 && j + 1 < n { d(i, j - 1, i, j + 1, 2.0 * dv) } else { None }
            .or_else(|| if j + 1 < n { d(i, j, i, j + 1, dv) } else { None })
            .or_else(|| if j > 0 { d(i, j - 1, i, j, dv) } else { None });
        match (gu, gv) {
            (Some(a), Some(b)) => (a.0 * b.1 - a.1 * b.0).abs(),
            _ => 0.0,
        }
    };
    let p_in = std::f64::consts::PI * wst[0] * wst[1] / 2.0;
    let mut sj = vec![0.0; nn];
    for idx in 0..nn {
        if ok[idx] {
            sj[idx] = jac(idx).sqrt() * da;
        }
    }
    // overlap with the fibre mode backed up to the plane
    let overlap = |d: f64| -> (f64, f64) {
        // field exp(i k n ρ²/(2q)) with q = z − i z_R (phase convention e^{+ikz}); here z = −D
        let q = c(-d, -zr_f);
        let g = c(0.0, k0 * n_img / 2.0) / q;
        let wp2 = -1.0 / g.re;
        let f_norm = std::f64::consts::PI * wp2 / 2.0;
        let (mut os, mut of) = (c(0.0, 0.0), c(0.0, 0.0));
        for idx in 0..nn {
            if sj[idx] == 0.0 {
                continue;
            }
            let (x, y) = xy[idx];
            let r2 = x * x + y * y;
            // Gaussian amplitude; the wavefront is the exact sphere of radius R (paraxially Im g·ρ²)
            let ph = if g.im == 0.0 { 0.0 } else { let rs = k0 * n_img / (2.0 * g.im); rs.signum() * k0 * n_img * ((r2 + rs * rs).sqrt() - rs.abs()) };
            let fm = c((g.re * r2).exp() * ph.cos(), -(g.re * r2).exp() * ph.sin()) * sj[idx];
            os += amp[idx].0 * fm;
            of += amp[idx].1 * fm;
        }
        (os.norm_sqr() / (p_in * f_norm), of.norm_sqr() / (p_in * f_norm))
    };
    let (es_, ef_) = overlap(dist);
    let mut out = json!({"efficiency": es_ + ef_, "slow": es_, "fast": ef_, "kind": if pm { "pm" } else { "sm" },
        "efficiency_db": opt_inf(10.0 * (es_ + ef_).log10()),
        "through": p_through / p_in, "transmitted": p_trans / p_in, "mode_radius": wf, "fiber_na": lam / (std::f64::consts::PI * n_img * wf),
        "fiber_position": [pf.x, pf.y, pf.z], "fiber_axis": [af.x, af.y, af.z], "beam_at_start": wst, "samples": ok.iter().filter(|x| **x).count()});
    if pm {
        out["per_db"] = opt_inf(10.0 * (es_ / ef_).log10());
    }
    if let Some(sc) = req.get("defocus_scan") {
        let (from, to) = (sc["from"].as_f64().unwrap_or(-0.1), sc["to"].as_f64().unwrap_or(0.1));
        let st = (sc["steps"].as_f64().unwrap_or(40.0) as usize).clamp(1, 400);
        let (mut zs, mut ef2) = (vec![], vec![]);
        for k in 0..=st {
            let z = from + (to - from) * k as f64 / st as f64;
            let (a, b) = overlap(dist + z);
            zs.push(dz + z);
            ef2.push(a + b);
        }
        out["scan"] = json!({"defocus": zs, "efficiency": ef2});
    }
    Ok(out)
}
