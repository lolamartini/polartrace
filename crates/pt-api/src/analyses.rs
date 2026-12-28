//! Classical lens-design analyses: ray and OPD fans, field curvature and
//! distortion, and third-order (Seidel) aberration sums.
//!
//! **Fans** (`fans`). For each field and wavelength, rays across the pupil
//! along y (tangential, `px = 0`) and along x (sagittal, `py = 0`), in the
//! same normalized pupil coordinates as the Jones pupil (on the stop when rays
//! are aimed at it, otherwise on the first vertex plane). Transverse ray
//! aberration `(εx, εy)` is the landing point on the image surface (its own
//! frame) minus that of the primary-wavelength chief ray of the field, so lateral
//! color appears as an offset. OPD is referred to each wavelength's own chief
//! ray and reference sphere (centered on that chief ray's image point, through the
//! exit pupil), as in the Jones pupil.
//!
//! **Field curves** (`field_curves`, collimated sources). For field angles
//! from 0 to `max_field` along +y, the tangential and sagittal foci are found
//! from two rays a small pupil distance either side of the chief ray (Coddington
//! limit): with landing points `y±` and slopes `s± = k_y/k_z` in the image frame the
//! foci lie at `Δz_T = −(y₊ − y₋)/(s₊ − s₋)` (and the same with x for S), measured
//! from the image surface along its normal. Distortion is
//! `(y_chief − y_ref)/y_ref` with `y_ref = y_chief(θ₀) tan θ / tan θ₀` from a
//! field 10⁻⁴ of the maximum (the paraxial image height for this system).
//!
//! **Seidel sums** (`seidel`): paraxial marginal and chief rays through a
//! coaxial system (no tilts or decenters), W. T. Welford, *Aberrations of
//! Optical Systems* (1986), ch. 7–8. With `A = n(u + yc)`, `Ā = n(ū + ȳc)`,
//! `H = n(ūy − uȳ)`:
//! `S_I = −A²yΔ(u/n)`, `S_II = −AĀyΔ(u/n)`, `S_III = −Ā²yΔ(u/n)`,
//! `S_IV = −H²cΔ(1/n)`, `S_V = (Ā/A)(S_III + S_IV)`; aspheric terms with
//! `b = κc³/8 + a₄`: `δS_I = 8b y⁴ Δn`, `δS_II = δS_I ȳ/y`, `δS_III = δS_I (ȳ/y)²`,
//! `δS_V = δS_I (ȳ/y)³`; chromatic `C_I = A y Δ(δn/n)`, `C_II = Ā y Δ(δn/n)` with δn
//! the index difference between the shortest and longest wavelengths. Mirrors
//! reverse the sign of the index. Wavefront coefficients `W040 = S_I/8`,
//! `W131 = S_II/2`, `W222 = S_III/2`, `W220 = S_IV/4`, `W311 = S_V/2`.
//! With this engine's slope sign (n′u′ < 0 for a converging beam) the marginal
//! transverse aberrations are `ε = S/(2n′u′)` (×3 for tangential coma, ×2 for
//! astigmatism and color), the S and T foci lie `−(S_III + S_IV)/(2n′u′²)` and
//! `−(3S_III + S_IV)/(2n′u′²)` from the paraxial image, and the fractional
//! distortion at the edge of the field is `−S_V/(2H)` — checked against real
//! rays in the validation suite.
use super::*;

/// Launches rays at normalized pupil coordinates of one field, as the Jones pupil does.
pub(crate) struct Launcher {
    pub launch: Launch,
    aim_sys: Option<System>,
    ext: (f64, f64),
    radius: f64,
}

impl Launcher {
    pub fn new(t: &TraceReq, sys: &System, fi: usize) -> Result<Launcher, String> {
        if t.kind() == "list" {
            return Err("this analysis needs a collimated beam or a point source, not a ray list".into());
        }
        let launches = t.launches()?;
        let (launch, _) = launches.get(fi).ok_or("no such field")?.clone();
        let stop = t.aim_stop()?;
        let radius = t.radius();
        Ok(Launcher {
            launch,
            aim_sys: stop.map(|s| analysis::aiming_system(sys, s)),
            ext: stop.map(|s| analysis::stop_extent(sys, s, radius)).unwrap_or((radius, radius)),
            radius,
        })
    }
    pub fn with_launch(&self, launch: Launch) -> Launcher {
        Launcher { launch, aim_sys: self.aim_sys.clone(), ext: self.ext, radius: self.radius }
    }
    pub fn ray(&self, px: f64, py: f64, wl: f64) -> Ray {
        match &self.aim_sys {
            Some(a) => {
                let ap = a.prepare(wl);
                let ((x, y), _) = analysis::aim(&ap, &self.launch, (px * self.ext.0, py * self.ext.1), wl);
                self.launch.ray(x, y, wl)
            }
            None => self.launch.ray(px * self.radius, py * self.radius, wl),
        }
    }
}

/// Landing point and direction in the image surface's frame.
fn local_end(sys: &System, path: &pt_core::ray::RayPath) -> Option<(V3, V3)> {
    let ls = sys.image()?;
    let rt = ls.rotation.transpose();
    Some((rt * (path.end.r - ls.origin), rt * path.end.k))
}

fn nz(x: f64) -> Value {
    if x.is_finite() { json!(x) } else { Value::Null }
}

pub(crate) fn run_fans(req: &Value) -> Result<Value, String> {
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad fans request: {e}"))?;
    let n = (req.get("n").and_then(|v| v.as_u64()).unwrap_or(21) as usize).clamp(3, 201);
    let sys = t.prescription.build();
    let wls = t.wavelengths();
    let nf = t.launches()?.len();
    let n_amb = sys.ambient.index(t.wl).re;
    let ps: Vec<f64> = (0..n).map(|i| -1.0 + 2.0 * i as f64 / (n - 1) as f64).collect();
    let mut fields = vec![];
    for fi in 0..nf {
        let la = Launcher::new(&t, &sys, fi)?;
        // primary chief ray: the reference for transverse aberrations
        let cp0 = sys.prepare(t.wl).trace(&la.ray(0.0, 0.0, t.wl));
        if !cp0.ok() {
            return Err(format!("the chief ray of field {} does not reach the image surface", fi + 1));
        }
        let (c0, _) = local_end(&sys, &cp0).ok_or("empty system")?;
        let mut per_wl = vec![];
        for &wl in &wls {
            let prep = sys.prepare(wl);
            let jp = psf::jones_pupil_at(&t, 3, fi, wl, None)?;
            let chief = la.ray(0.0, 0.0, wl);
            let cp = prep.trace(&chief);
            let n_img = cp.hits.last().map(|h| h.n_out.re).unwrap_or(1.0);
            let opl_c = psf::total_opl(&la.launch, &chief, &cp, n_amb);
            let tt_c = psf::sphere_t(&cp.end.r, &cp.end.k, &jp.p0, jp.s);
            let fan = |sag: bool| {
                let (mut ex, mut ey, mut opd) = (vec![], vec![], vec![]);
                for &p in &ps {
                    let ray = if sag { la.ray(p, 0.0, wl) } else { la.ray(0.0, p, wl) };
                    let path = prep.trace(&ray);
                    match (path.ok(), local_end(&sys, &path)) {
                        (true, Some((r, _))) => {
                            ex.push(json!(r.x - c0.x));
                            ey.push(json!(r.y - c0.y));
                            let tt = psf::sphere_t(&path.end.r, &path.end.k, &jp.p0, jp.s);
                            let o = (psf::total_opl(&la.launch, &ray, &path, n_amb) - n_img * tt) - (opl_c - n_img * tt_c);
                            opd.push(nz(o / (wl / 1000.0)));
                        }
                        _ => {
                            ex.push(Value::Null);
                            ey.push(Value::Null);
                            opd.push(Value::Null);
                        }
                    }
                }
                json!({"ex": ex, "ey": ey, "opd": opd})
            };
            let (cl, _) = local_end(&sys, &cp).ok_or("empty system")?;
            per_wl.push(json!({"wl": wl, "chief": [cl.x - c0.x, cl.y - c0.y], "tangential": fan(false), "sagittal": fan(true)}));
        }
        fields.push(json!({"field": fi, "chief": [c0.x, c0.y], "wavelengths": per_wl}));
    }
    Ok(json!({"n": n, "p": ps, "fields": fields}))
}

pub(crate) fn run_field_curves(req: &Value) -> Result<Value, String> {
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad field_curves request: {e}"))?;
    if t.kind() != "collimated" {
        return Err("field curvature and distortion need a collimated source (object at infinity)".into());
    }
    let sys = t.prescription.build();
    let fmax_src = t.source.as_ref().map(|s| {
        let mut f: Vec<[f64; 2]> = s.fields.clone();
        if f.is_empty() {
            f.push(s.field.unwrap_or(t.field));
        }
        f.iter().map(|x| x[0].hypot(x[1])).fold(0.0, f64::max)
    }).unwrap_or(t.field[0].hypot(t.field[1]));
    let max_field = req.get("max_field").and_then(|v| v.as_f64()).unwrap_or(if fmax_src > 0.0 { fmax_src } else { 1.0 });
    if !(max_field > 0.0 && max_field < 89.0) {
        return Err("max_field must be between 0 and 89 degrees".into());
    }
    let steps = (req.get("steps").and_then(|v| v.as_u64()).unwrap_or(21) as usize).clamp(2, 201);
    let d = req.get("delta").and_then(|v| v.as_f64()).unwrap_or(1e-3);
    let la0 = Launcher::new(&t, &sys, 0)?;
    let back = match la0.launch {
        Launch::Collimated { back, .. } => back,
        _ => 20.0,
    };
    let at = |f: f64| {
        let dir = V3::new(0.0, f.to_radians().tan(), 1.0).normalize();
        la0.with_launch(Launch::Collimated { dir, back })
    };
    let fields: Vec<f64> = (0..steps).map(|i| max_field * i as f64 / (steps - 1) as f64).collect();
    let wls = t.wavelengths();
    let mut curves = vec![];
    for &wl in &wls {
        let prep = sys.prepare(wl);
        let (mut zt, mut zs, mut yc) = (vec![], vec![], vec![]);
        for &f in &fields {
            let la = at(f);
            let tr = |px: f64, py: f64| {
                let p = prep.trace(&la.ray(px, py, wl));
                if p.ok() { local_end(&sys, &p) } else { None }
            };
            let foc = |a: Option<(V3, V3)>, b: Option<(V3, V3)>, y: bool| -> f64 {
                match (a, b) {
                    (Some((ra, ka)), Some((rb, kb))) => {
                        let (pa, pb) = if y { (ra.y, rb.y) } else { (ra.x, rb.x) };
                        let (sa, sb) = if y { (ka.y / ka.z, kb.y / kb.z) } else { (ka.x / ka.z, kb.x / kb.z) };
                        if (sa - sb).abs() < 1e-300 { f64::NAN } else { -(pa - pb) / (sa - sb) }
                    }
                    _ => f64::NAN,
                }
            };
            zt.push(nz(foc(tr(0.0, d), tr(0.0, -d), true)));
            zs.push(nz(foc(tr(d, 0.0), tr(-d, 0.0), false)));
            yc.push(match tr(0.0, 0.0) {
                Some((r, _)) => r.y,
                None => f64::NAN,
            });
        }
        // distortion against the paraxial height scaled from a tiny field
        let f0 = max_field * 1e-4;
        let y0 = {
            let la = at(f0);
            let p = prep.trace(&la.ray(0.0, 0.0, wl));
            if p.ok() { local_end(&sys, &p).map(|(r, _)| r.y).unwrap_or(f64::NAN) } else { f64::NAN }
        };
        let scale = y0 / f0.to_radians().tan();
        let dist: Vec<Value> = fields.iter().zip(yc.iter()).map(|(f, y)| {
            if *f == 0.0 {
                return json!(0.0);
            }
            let yr = scale * f.to_radians().tan();
            nz(100.0 * (y - yr) / yr)
        }).collect();
        curves.push(json!({"wl": wl, "tangential": zt, "sagittal": zs, "chief_height": yc.iter().map(|y| nz(*y)).collect::<Vec<_>>(), "distortion_percent": dist, "paraxial_scale": nz(scale)}));
    }
    Ok(json!({"fields": fields, "max_field": max_field, "curves": curves}))
}

pub(crate) fn run_seidel(req: &Value) -> Result<Value, String> {
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad seidel request: {e}"))?;
    let p = &t.prescription;
    let wl = t.wl;
    let wls = t.wavelengths();
    let rows: Vec<(usize, &RowSpec)> = p.rows.iter().enumerate().filter(|(_, r)| !r.nonsequential).collect();
    for (i, r) in &rows {
        if r.tilt.iter().any(|x| *x != 0.0) || r.decenter.iter().any(|x| *x != 0.0) || r.global.is_some() {
            return Err(format!("Seidel sums need a coaxial system: row {} is tilted, decentered or placed globally", i + 1));
        }
        if !matches!(r.kind, SurfaceKind::Standard) {
            return Err(format!("Seidel sums support standard (conic / even asphere) surfaces only; row {} is not", i + 1));
        }
        if r.grin.is_some() {
            return Err(format!("Seidel sums need homogeneous media: row {} has a gradient index; use real-ray fans and spots", i + 1));
        }
    }
    if rows.len() < 2 {
        return Err("Seidel sums need at least one surface before the image".into());
    }
    let nsurf = rows.len() - 1; // the last row is the image
    // indices (real part) after each surface; mirrors reverse the sign
    let idx_after = |w: f64| -> Vec<f64> {
        let mut sign = 1.0;
        let mut cur = p.ambient.index(w).re;
        let mut out = vec![];
        for (_, r) in &rows {
            if r.mirror {
                sign = -sign;
            } else {
                cur = r.material.index(w).re;
            }
            out.push(sign * cur);
        }
        out
    };
    let n0 = p.ambient.index(wl).re;
    let na = idx_after(wl);
    let (wmin, wmax) = (wls.iter().cloned().fold(f64::INFINITY, f64::min), wls.iter().cloned().fold(0.0, f64::max));
    let (nlo, nhi) = (idx_after(wmin), idx_after(wmax));
    let n0d = p.ambient.index(wmin).re - p.ambient.index(wmax).re;
    let curv: Vec<f64> = rows.iter().map(|(_, r)| r.radius.map(|x| if x != 0.0 { 1.0 / x } else { 0.0 }).unwrap_or(0.0)).collect();
    // paraxial trace: returns (y, u_before, u_after) at each surface
    let trace = |y0: f64, u0: f64| -> Vec<(f64, f64, f64)> {
        let (mut y, mut u, mut n) = (y0, u0, n0);
        let mut out = vec![];
        for j in 0..nsurf {
            let np = na[j];
            let up = (n * u - y * curv[j] * (np - n)) / np;
            out.push((y, u, up));
            y += rows[j].1.thickness * up;
            u = up;
            n = np;
        }
        out
    };
    // object space: collimated (u = 0) or a point at z0 on the axis
    let (finite, z0) = match t.kind() {
        "point" => {
            let pt = t.source.as_ref().and_then(|s| s.points.first().cloned().or(s.position)).ok_or("point source needs a position")?;
            (true, pt[2])
        }
        "collimated" => (false, 0.0),
        _ => return Err("Seidel sums need a collimated beam or a point source".into()),
    };
    let stop = p.stop.filter(|s| *s < nsurf).unwrap_or(0);
    let sys = p.build();
    let aims = t.source.as_ref().map(|s| s.aim == "stop").unwrap_or(false);
    // marginal ray: through the edge of the stop (aiming) or of the beam on the first surface
    let (ym, um) = {
        let (y1, u1) = if finite { (1.0, 1.0 / (-z0)) } else { (1.0, 0.0) };
        let tr = trace(y1, u1);
        if aims && p.stop.is_some() {
            let (_, ay) = analysis::stop_extent(&sys, stop, t.radius());
            let k = ay / tr[stop].0;
            (y1 * k, u1 * k)
        } else {
            let r = t.radius();
            (r, u1 * r)
        }
    };
    // chief ray: through the center of the stop at the largest field
    let fields: Vec<[f64; 2]> = t.source.as_ref().map(|s| {
        let mut f = s.fields.clone();
        if f.is_empty() {
            f.push(s.field.unwrap_or(t.field));
        }
        f
    }).unwrap_or(vec![t.field]);
    let (yb, ub) = if finite {
        let pts: Vec<[f64; 3]> = t.source.as_ref().map(|s| if s.points.is_empty() { s.position.into_iter().collect() } else { s.points.clone() }).unwrap_or_default();
        let h = pts.iter().map(|q| q[0].hypot(q[1])).fold(0.0, f64::max);
        // ray from (h, z0): y(z=0) = h + u·(−z0); choose u so it crosses the stop center
        let a = trace(h, 0.0)[stop].0 - 0.0;
        let b = trace(-z0, 1.0)[stop].0;
        let u = if b.abs() > 1e-300 { -a / b } else { 0.0 };
        (h + u * (-z0), u)
    } else {
        let th = fields.iter().map(|f| f[0].hypot(f[1])).fold(0.0, f64::max).to_radians();
        let ub = th.tan();
        let a = trace(0.0, ub)[stop].0;
        let b = trace(1.0, 0.0)[stop].0;
        let y = if b.abs() > 1e-300 { -a / b } else { 0.0 };
        (y, ub)
    };
    let mr = trace(ym, um);
    let cr = trace(yb, ub);
    let lag = n0 * (ub * ym - um * yb);
    let mut per = vec![];
    let mut tot = [0.0f64; 7];
    let mut n = n0;
    let (mut nl, mut nh) = (p.ambient.index(wmin).re, p.ambient.index(wmax).re);
    let _ = n0d;
    for j in 0..nsurf {
        let (y, u, up) = mr[j];
        let (yb_, ubar, _) = cr[j];
        let c = curv[j];
        let np = na[j];
        let a = n * (u + y * c);
        let ab = n * (ubar + yb_ * c);
        let duo = up / np - u / n;
        let mut s1 = -a * a * y * duo;
        let mut s2 = -a * ab * y * duo;
        let mut s3 = -ab * ab * y * duo;
        let s4 = -lag * lag * c * (1.0 / np - 1.0 / n);
        let mut s5 = if a.abs() > 1e-300 { ab / a * (s3 + s4) } else { 0.0 };
        let r = rows[j].1;
        let b4 = r.conic * c * c * c / 8.0 + r.asphere.first().cloned().unwrap_or(0.0);
        if b4 != 0.0 && y != 0.0 {
            let d1 = 8.0 * b4 * y.powi(4) * (np - n);
            let q = yb_ / y;
            s1 += d1;
            s2 += d1 * q;
            s3 += d1 * q * q;
            s5 += d1 * q * q * q;
        }
        // chromatic: δn = n(short) − n(long), signed like the index
        let (dn, dnp) = (nl - nh, nlo[j] - nhi[j]);
        let dd = if n != 0.0 && np != 0.0 { dnp / np - dn / n } else { 0.0 };
        let c1 = a * y * dd;
        let c2 = ab * y * dd;
        let v = [s1, s2, s3, s4, s5, c1, c2];
        for k in 0..7 {
            tot[k] += v[k];
        }
        per.push(json!({"row": rows[j].0, "name": r.name, "S1": s1, "S2": s2, "S3": s3, "S4": s4, "S5": s5, "CL": c1, "CT": c2,
            "y": y, "u_out": up, "ybar": yb_, "ubar_out": cr[j].2}));
        n = np;
        nl = nlo[j];
        nh = nhi[j];
    }
    let lam = wl / 1000.0;
    let (npk, upk) = (na[nsurf - 1], mr[nsurf - 1].2);
    let tsc = if (npk * upk).abs() > 1e-300 { 1.0 / (2.0 * npk * upk) } else { f64::NAN };
    Ok(json!({
        "surfaces": per,
        "total": {"S1": tot[0], "S2": tot[1], "S3": tot[2], "S4": tot[3], "S5": tot[4], "CL": tot[5], "CT": tot[6]},
        "wavefront_waves": {"W040": tot[0] / 8.0 / lam, "W131": tot[1] / 2.0 / lam, "W222": tot[2] / 2.0 / lam, "W220": tot[3] / 4.0 / lam, "W311": tot[4] / 2.0 / lam, "W020": tot[5] / 2.0 / lam, "W111": tot[6] / lam},
        "transverse_mm": {"spherical": tot[0] * tsc, "coma_sagittal": tot[1] * tsc, "coma_tangential": 3.0 * tot[1] * tsc, "astigmatism": 2.0 * tot[2] * tsc, "petzval": tot[3] * tsc, "distortion": tot[4] * tsc, "axial_color": 2.0 * tot[5] * tsc, "lateral_color": 2.0 * tot[6] * tsc},
        "longitudinal_mm": {"sagittal_focus": -(tot[2] + tot[3]) * tsc / upk, "tangential_focus": -(3.0 * tot[2] + tot[3]) * tsc / upk, "petzval_focus": -tot[3] * tsc / upk, "axial_color": -2.0 * tot[5] * tsc / upk},
        "distortion_percent": if lag != 0.0 { -100.0 * tot[4] / (2.0 * lag) } else { 0.0 },
        "lagrange": lag, "marginal": {"y": ym, "u": um}, "chief": {"y": yb, "u": ub}, "stop": stop, "final_nu": npk * upk, "wavelengths": [wmin, wmax],
    }))
}

// ───────────── MTF, through-focus MTF, encircled energy ─────────────
//
// For each wavelength the Jones pupil of the field is traced against ONE
// reference sphere — the primary wavelength's (centered on its chief-ray image
// point) — so lateral and axial color appear as wavefront tilt and defocus. The
// unpolarized PSF of a wavelength is m₀₀ = ½ Σ |ARM_ij|² (the incoherent sum
// over polarizations; with shared-mode depolarizing surfaces, summed over the
// components), sampled at dx = λ/(n′ m Δα) as in `psf_matrix`. Its Fourier
// transform, normalized to 1 at zero frequency, is that wavelength's OTM, which
// is resampled onto a common frequency axis; the polychromatic OTM is the
// weighted complex sum Σ wλ Tλ OTMλ / Σ wλ Tλ (Tλ the pupil throughput), and the
// MTF its modulus. Tangential = frequencies along y (the field direction),
// sagittal = along x. The diffraction-limited reference is the same with the
// wavefront set to zero. Through focus, the reference center moves by dz along
// the chief ray (radius s − dz). Encircled energy integrates each wavelength's
// PSF over discs about the reference point (pixel centers), weighted the same;
// the geometric curve counts ray landing points (weighted by power).

/// The Jones elements of a pupil: one set (four elements, real and imaginary, n × n) per depolarizer component.
struct Mono {
    n: usize,
    m: usize,
    valid: f64,
    sets: Vec<(Vec<Vec<f64>>, Vec<Vec<f64>>)>,
    dx: f64,
    dy: f64,
    t: f64,
}

/// The pupil as the MTF needs it, for an m × m transform; `flat` drops the wavefront.
fn mono_pupil(jp: &psf::JonesPupil, m: usize, flat: bool) -> Mono {
    let n = jp.n;
    let valid = jp.points.iter().filter(|p| p.jones.is_some()).count().max(1) as f64;
    let has_comps = jp.points.iter().any(|p| p.comps.is_some());
    let mut sets: Vec<(Vec<Vec<f64>>, Vec<Vec<f64>>)> = vec![];
    let mut tsum = 0.0;
    for p in &jp.points {
        if let Some(j) = &p.comps {
            tsum += j.iter().map(|(_, x)| pt_core::polarization::mean_intensity(x)).sum::<f64>();
        } else if let Some(j) = p.jones {
            tsum += pt_core::polarization::mean_intensity(&j);
        }
        let Some(j0) = p.jones else { continue };
        let list: Vec<CM2> = match &p.comps {
            Some(c) if has_comps => c.iter().map(|(_, j)| *j).collect(),
            _ => vec![j0],
        };
        while sets.len() < list.len() {
            sets.push((vec![vec![0.0; n * n]; 4], vec![vec![0.0; n * n]; 4]));
        }
        for (set, j) in sets.iter_mut().zip(&list) {
            let j = if flat { j * C::from_polar(1.0, -2.0 * std::f64::consts::PI * p.opd_waves) } else { *j };
            for (e, z) in [j[(0, 0)], j[(0, 1)], j[(1, 0)], j[(1, 1)]].iter().enumerate() {
                set.0[e][p.j * n + p.i] = z.re;
                set.1[e][p.j * n + p.i] = z.im;
            }
        }
    }
    let dp = 2.0 / (n - 1) as f64;
    let lam = jp.wl / 1000.0;
    let dx = lam / (jp.n_img * m as f64 * jp.s_alpha.abs() * dp);
    let dy = lam / (jp.n_img * m as f64 * jp.s_beta.abs() * dp);
    Mono { n, m, valid, sets, dx, dy, t: tsum / valid }
}

/// Unpolarized PSF (FFT order, m × m).
fn mono_psf(mo: &Mono) -> Vec<f64> {
    let (n, m, half) = (mo.n, mo.m, (mo.n - 1) / 2);
    let mut out = vec![0.0; m * m];
    for (pr, pi) in &mo.sets {
        for e in 0..4 {
            let (mut re, mut im) = (vec![0.0; m * m], vec![0.0; m * m]);
            for j in 0..n {
                for i in 0..n {
                    let q = ((j + m - half) % m) * m + (i + m - half) % m;
                    re[q] = pr[e][j * n + i];
                    im[q] = pi[e][j * n + i];
                }
            }
            psf::fft2(&mut re, &mut im, m, 1.0);
            for k in 0..m * m {
                let (a, b) = (re[k] / mo.valid, im[k] / mo.valid);
                out[k] += 0.5 * (a * a + b * b);
            }
        }
    }
    out
}

/// OTM along ν_x and ν_y at the bins up to frequency `nu`, normalized to 1 at zero: the
/// overlap of the pupil with itself shifted by k samples, which is the PSF's transform
/// (Wiener–Khinchin; m ≥ 2n, so nothing wraps).
fn otm_axes(mo: &Mono, nu: f64) -> (Vec<C>, Vec<C>) {
    let (n, m) = (mo.n, mo.m);
    let d: f64 = mo.sets.iter().flat_map(|(re, im)| re.iter().chain(im)).flatten().map(|x| x * x).sum();
    let axis = |step: f64, along_x: bool| -> Vec<C> {
        let len = (m / 2).min(((nu / step).floor() as usize).saturating_add(3));
        // each shift on its own (across the threads; every sum in the same order as serially)
        pt_core::par::map_range(len, |k| {
            let (mut a, mut b) = (0.0, 0.0);
            for (re, im) in mo.sets.iter().filter(|_| k < n) {
                for (r, i) in re.iter().zip(im) {
                    let (rows, cols, shift) = if along_x { (n, n - k, k) } else { (n - k, n, k * n) };
                    for j in 0..rows {
                        for q in j * n..j * n + cols {
                            let w = q + shift;
                            a += r[w] * r[q] + i[w] * i[q];
                            b += i[w] * r[q] - r[w] * i[q];
                        }
                    }
                }
            }
            c(a, b) / d
        })
    };
    (axis(1.0 / (m as f64 * mo.dx), true), axis(1.0 / (m as f64 * mo.dy), false))
}

fn interp(v: &[C], step: f64, nu: f64) -> C {
    let f = nu / step;
    let i = f.floor() as usize;
    if i + 1 >= v.len() {
        return c(0.0, 0.0);
    }
    let t = f - i as f64;
    v[i] * (1.0 - t) + v[i + 1] * t
}

pub(crate) fn run_mtf(req: &Value) -> Result<Value, String> {
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad mtf request: {e}"))?;
    t.batch = crate::batch::mode(req)?;
    let fi = req.get("field_index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
    // n is rounded up to odd and m up to a power of two of at least 2n, so any sizes work; the sizes used are returned
    let n = (req.get("n").and_then(|v| v.as_f64()).map(|x| x.round().max(0.0) as usize).unwrap_or(33) | 1).max(3);
    let m = (req.get("m").and_then(|v| v.as_f64()).map(|x| x.max(1.0).ceil() as usize).unwrap_or(128)).max(2 * n).next_power_of_two();
    let wls = t.wavelengths();
    let weights: Vec<f64> = match req.get("weights").and_then(|v| v.as_array()) {
        Some(a) if a.len() == wls.len() => a.iter().map(|x| x.as_f64().unwrap_or(1.0).max(0.0)).collect(),
        _ => vec![1.0; wls.len()],
    };
    let base = psf::jones_pupil_at(&t, n, fi, t.wl, None)?;
    let refpt = (base.p0, base.s);
    let monos: Vec<(f64, f64, Mono, Mono, psf::JonesPupil)> = wls.iter().zip(weights.iter()).map(|(&wl, &w)| {
        // the primary wavelength's pupil is the reference itself
        let jp = if wl == t.wl { base.clone() } else { psf::jones_pupil_at(&t, n, fi, wl, Some(refpt))? };
        let a = mono_pupil(&jp, m, false);
        let b = mono_pupil(&jp, m, true);
        Ok((wl, w, a, b, jp))
    }).collect::<Result<_, String>>()?;
    let na = base.n_img * base.s_alpha.abs().max(base.s_beta.abs());
    let lam_min = wls.iter().cloned().fold(f64::INFINITY, f64::min) / 1000.0;
    let cutoff = 2.0 * na / lam_min;
    let nu_max = req.get("nu_max").and_then(|v| v.as_f64()).filter(|v| *v > 0.0).unwrap_or(cutoff);
    let steps = (req.get("nu_steps").and_then(|v| v.as_u64()).unwrap_or(100) as usize).clamp(2, 2000);
    let nus: Vec<f64> = (0..=steps).map(|k| nu_max * k as f64 / steps as f64).collect();
    let poly = |pick: &dyn Fn(&(f64, f64, Mono, Mono, psf::JonesPupil)) -> &Mono| -> (Vec<f64>, Vec<f64>) {
        let mut sx = vec![c(0.0, 0.0); nus.len()];
        let mut sy = vec![c(0.0, 0.0); nus.len()];
        let mut wsum = 0.0;
        for mo in &monos {
            let p = pick(mo);
            let w = mo.1 * p.t;
            let (ox, oy) = otm_axes(p, nu_max);
            let (stx, sty) = (1.0 / (m as f64 * p.dx), 1.0 / (m as f64 * p.dy));
            for (k, nu) in nus.iter().enumerate() {
                sx[k] += interp(&ox, stx, *nu) * w;
                sy[k] += interp(&oy, sty, *nu) * w;
            }
            wsum += w;
        }
        let f = |v: Vec<C>| v.iter().map(|z| if wsum > 0.0 { z.norm() / wsum } else { 0.0 }).collect();
        (f(sx), f(sy))
    };
    let (ms, mt) = poly(&|x| &x.2);
    let (rs, rt) = poly(&|x| &x.3);
    let mut out = json!({
        "field_index": fi, "nu": nus, "tangential": mt, "sagittal": ms, "reference_tangential": rt, "reference_sagittal": rs,
        "cutoff": cutoff, "na": na, "n": n, "m": m,
        "wavelengths": monos.iter().map(|x| json!({"wl": x.0, "weight": x.1, "transmission": x.2.t, "dx_um": x.2.dx * 1000.0, "rms_waves": x.4.rms_waves})).collect::<Vec<_>>(),
    });
    // through focus
    if let Some(tf) = req.get("through_focus") {
        let range = tf.get("range_mm").and_then(|v| v.as_f64()).unwrap_or(0.05);
        let tsteps = (tf.get("steps").and_then(|v| v.as_u64()).unwrap_or(11) as usize).clamp(2, 101);
        let nu0 = tf.get("nu").and_then(|v| v.as_f64()).unwrap_or(cutoff / 4.0);
        let dzs: Vec<f64> = (0..tsteps).map(|k| -range + 2.0 * range * k as f64 / (tsteps - 1) as f64).collect();
        let (mut tt, mut ts) = (vec![], vec![]);
        for dz in &dzs {
            let rp = (base.p0 + base.kc * *dz, base.s - *dz);
            let (mut sx, mut sy, mut wsum) = (c(0.0, 0.0), c(0.0, 0.0), 0.0);
            for (k, w) in weights.iter().enumerate() {
                let jp = psf::reref(&monos[k].4, rp.0, rp.1);
                let mo = mono_pupil(&jp, m, false);
                let (ox, oy) = otm_axes(&mo, nu0);
                let ww = w * mo.t;
                sx += interp(&ox, 1.0 / (m as f64 * mo.dx), nu0) * ww;
                sy += interp(&oy, 1.0 / (m as f64 * mo.dy), nu0) * ww;
                wsum += ww;
            }
            ts.push(if wsum > 0.0 { sx.norm() / wsum } else { 0.0 });
            tt.push(if wsum > 0.0 { sy.norm() / wsum } else { 0.0 });
        }
        out["through_focus"] = json!({"dz": dzs, "nu": nu0, "tangential": tt, "sagittal": ts});
    }
    if req["encircled"] == false {
        return Ok(out); // the caller wants the MTF alone: the encircled energy traces 41 × 41 more rays per wavelength
    }
    // encircled energy (radius range: 5 Airy radii, or more if the geometric spot is larger)
    // geometric: ray landing points about the reference point, in the image frame
    let sys = t.prescription.build();
    let la = Launcher::new(&t, &sys, fi)?;
    let ls = sys.image().ok_or("empty system")?;
    let rt_ = ls.rotation.transpose();
    let c0 = rt_ * (base.p0 - ls.origin);
    let mut pts: Vec<(f64, f64)> = vec![];
    let ng = 41usize;
    for (wl, w) in wls.iter().zip(weights.iter()) {
        let prep = sys.prepare(*wl);
        for j in 0..ng {
            for i in 0..ng {
                let (px, py) = (-1.0 + 2.0 * i as f64 / (ng - 1) as f64, -1.0 + 2.0 * j as f64 / (ng - 1) as f64);
                if px * px + py * py > 1.0 + 1e-12 {
                    continue;
                }
                let path = prep.trace(&la.ray(px, py, *wl));
                if path.ok() {
                    let l = rt_ * (path.end.r - ls.origin) - c0;
                    pts.push((l.x.hypot(l.y), w * path.transmission_unpolarized()));
                }
            }
        }
    }
    let lam_max = wls.iter().cloned().fold(0.0, f64::max) / 1000.0;
    let airy = 0.61 * lam_max / na.max(1e-12);
    let r98 = {
        let mut v = pts.clone();
        v.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let tot: f64 = v.iter().map(|x| x.1).sum();
        let mut acc = 0.0;
        let mut r = 0.0;
        for (d, w) in &v {
            acc += w;
            r = *d;
            if acc >= 0.98 * tot {
                break;
            }
        }
        r
    };
    let r_max = req.get("ee_radius_mm").and_then(|v| v.as_f64()).filter(|v| *v > 0.0).unwrap_or((5.0 * airy).max(1.25 * r98));
    let rn = 60usize;
    let rs_: Vec<f64> = (0..=rn).map(|k| r_max * k as f64 / rn as f64).collect();
    let ee_of = |pick: &dyn Fn(&(f64, f64, Mono, Mono, psf::JonesPupil)) -> &Mono| -> Vec<f64> {
        let mut acc = vec![0.0; rs_.len()];
        let mut wsum = 0.0;
        for mo in &monos {
            let p = pick(mo);
            let w = mo.1 * p.t;
            let mut re = mono_psf(p);
            let mut im = vec![0.0; m * m];
            psf::fft2(&mut re, &mut im, m, -1.0);
            let d = re[0];
            if !(d > 0.0) {
                continue;
            }
            let (dnx, dny) = (1.0 / (m as f64 * p.dx), 1.0 / (m as f64 * p.dy));
            let lim = 1.05 * 2.0 * na / (mo.0 / 1000.0);
            let mut terms: Vec<(f64, f64)> = vec![];
            for v in 0..m {
                let fy = if v < m / 2 { v as f64 } else { v as f64 - m as f64 } * dny;
                for u in 0..m {
                    let fx = if u < m / 2 { u as f64 } else { u as f64 - m as f64 } * dnx;
                    let rho = fx.hypot(fy);
                    if rho <= lim {
                        terms.push((rho, re[v * m + u] / d));
                    }
                }
            }
            // each radius on its own (across the threads; every sum in the same order as serially)
            let sums = pt_core::par::map(&rs_, |r| {
                let mut sum = 0.0;
                for (rho, o) in &terms {
                    let wgt = if *rho == 0.0 { std::f64::consts::PI * r * r } else { r * bessel_j1(2.0 * std::f64::consts::PI * r * rho) / rho };
                    sum += o * wgt;
                }
                sum
            });
            for (k, sum) in sums.into_iter().enumerate() {
                acc[k] += w * (sum * dnx * dny).clamp(0.0, 1.0);
            }
            wsum += w;
        }
        acc.iter().map(|x| if wsum > 0.0 { x / wsum } else { 0.0 }).collect()
    };
    let ee = ee_of(&|x| &x.2);
    let ee_ref = ee_of(&|x| &x.3);
    let gtot: f64 = pts.iter().map(|x| x.1).sum();
    let geo: Vec<f64> = rs_.iter().map(|r| if gtot > 0.0 { pts.iter().filter(|(d, _)| *d <= *r * (1.0 + 1e-9)).map(|x| x.1).sum::<f64>() / gtot } else { 0.0 }).collect();
    out["encircled"] = json!({"r_mm": rs_, "diffraction": ee, "reference": ee_ref, "geometric": geo, "airy_radius_mm": airy});
    Ok(out)
}

/// Bessel J₁ (rational approximations, Numerical Recipes §6.5; |error| < 1e-8),
/// written identically in the JavaScript port.
pub(crate) fn bessel_j1(x: f64) -> f64 {
    let ax = x.abs();
    if ax < 8.0 {
        let y = x * x;
        let a1 = x * (72362614232.0 + y * (-7895059235.0 + y * (242396853.1 + y * (-2972611.439 + y * (15704.48260 + y * (-30.16036606))))));
        let a2 = 144725228442.0 + y * (2300535178.0 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y))));
        a1 / a2
    } else {
        let z = 8.0 / ax;
        let y = z * z;
        let xx = ax - 2.356194491;
        let a1 = 1.0 + y * (0.183105e-2 + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * (-0.240337019e-6))));
        let a2 = 0.04687499995 + y * (-0.2002690873e-3 + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)));
        let ans = (std::f64::consts::FRAC_2_PI / ax).sqrt() * (xx.cos() * a1 - z * xx.sin() * a2);
        if x < 0.0 { -ans } else { ans }
    }
}
