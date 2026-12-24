//! `pop`: physical optics propagation of a sampled complex field through a
//! coaxial sequential system.
//!
//! The field lives on an N × N grid (N a power of two, 64…2048) and is carried
//! with a Gaussian *pilot beam* (q-parameter through the paraxial ABCD of each
//! surface). Near the pilot's waist (within `near` Rayleigh ranges, default 1)
//! the field is sampled on a uniform grid of the plane and propagated by the
//! angular spectrum (exact scalar diffraction). Far from it, the field is held
//! on a uniform grid of **direction cosines** (L, M) seen from the pilot waist,
//! against an exact spherical reference (the plane point is
//! |s|(L, M)/√(1 − L² − M²), amplitude scaled by N_z²/|s|); waist ↔ far is then
//! one FFT (a Fraunhofer transform with a Fresnel chirp in the waist plane
//! only), so fast beams keep their exact spherical wavefronts and a focus is
//! resolved however small it is.
//!
//! Each surface is crossed by local rays: from every output sample the
//! entrance point on the vertex plane is found (3 fixed-point steps) whose ray,
//! along the incoming wavefront's direction, meets the surface, refracts (or
//! reflects) exactly and returns to the vertex plane there; the field is
//! interpolated at the entrance point, given the ray's optical path (sag and
//! obliquity included) and the ray-tube Jacobian (√(dA_in/dA_out), by finite
//! differences of the entrance → exit map), masked by the clear aperture and scaled by the normal
//! incidence transmission (or reflectance) of the coating or bare interface.
//! Tilts and decenters are not supported (the system must be coaxial).
//!
//! Input `beam`: `kind` `gaussian` (`waist` [x, y] or one number, `waist_z`),
//! `tophat` (`radius`), or `fiber` (`mode_radius` or `mfd_um`), `start_z`
//! (default −1); `n` (default 256), `width` (mm at the start; default 8 w or
//! 2.5 × the top-hat radius), `near`. Optional `fiber` at the image
//! (`mode_radius`/`mfd_um`, `offset`) for an exact overlap coupling. Output:
//! per plane the power, D4σ radii, peak and axis irradiance, sample spacing and
//! zone; the final irradiance (on at most `out_n`² samples, 128, over `out_span`
//! mm, default 16 × the beam radius) and coupling.
use super::*;
use crate::psf::fft2;

const PI: f64 = std::f64::consts::PI;

/// Swap quadrants of an N × N array (N even): centered ↔ FFT order.
fn shift(a: &mut [f64], n: usize) {
    let h = n / 2;
    for j in 0..h {
        for i in 0..n {
            let (p, q) = (j * n + i, (j + h) * n + (i + h) % n);
            a.swap(p, q);
        }
    }
}

/// The sampled field. `far = None`: uniform plane grid of spacing `d` (mm).
/// `far = Some(s)`: uniform direction-cosine grid of spacing `d`, the plane at
/// signed distance `s` from the pilot waist, spherical reference.
struct Field {
    n: usize,
    d: f64,
    re: Vec<f64>,
    im: Vec<f64>,
    far: Option<f64>,
}

impl Field {
    fn g(&self, i: usize) -> f64 {
        (i as f64 - (self.n / 2) as f64) * self.d
    }
    /// Plane position of sample (i, j) and the factor turning |A|² into irradiance.
    fn point(&self, i: usize, j: usize) -> Option<(f64, f64, f64)> {
        let (a, b) = (self.g(i), self.g(j));
        match self.far {
            None => Some((a, b, 1.0)),
            Some(s) => {
                let nz2 = 1.0 - a * a - b * b;
                if nz2 <= 0.0 {
                    return None;
                }
                let nz = nz2.sqrt();
                Some((s.abs() * a / nz, s.abs() * b / nz, nz2 * nz2 / (s * s)))
            }
        }
    }
    fn power(&self) -> f64 {
        self.re.iter().zip(&self.im).map(|(a, b)| a * a + b * b).sum::<f64>() * self.d * self.d
    }
    fn chirp(&mut self, coef: f64) {
        let n = self.n;
        for j in 0..n {
            let y = self.g(j);
            for i in 0..n {
                let x = self.g(i);
                let ph = coef * (x * x + y * y);
                let k = j * n + i;
                let (c, s) = (ph.cos(), ph.sin());
                let (r, m) = (self.re[k], self.im[k]);
                self.re[k] = r * c - m * s;
                self.im[k] = r * s + m * c;
            }
        }
    }
    fn scale(&mut self, s: f64) {
        for v in self.re.iter_mut().chain(self.im.iter_mut()) {
            *v *= s;
        }
    }
    /// The physical field U at a plane point (bilinear interpolation).
    fn at(&self, x: f64, y: f64, lm: f64) -> Option<(f64, f64)> {
        let n = self.n;
        let (gx, gy, amp, ph) = match self.far {
            None => (x, y, 1.0, 0.0),
            Some(s) => {
                let rho = (x * x + y * y + s * s).sqrt();
                let nz = s.abs() / rho;
                (x / rho, y / rho, nz * nz / s.abs(), 2.0 * PI / lm * s.signum() * (rho - s.abs()))
            }
        };
        let (fx, fy) = (gx / self.d + (n / 2) as f64, gy / self.d + (n / 2) as f64);
        let (i0, j0) = (fx.floor(), fy.floor());
        if i0 < 0.0 || j0 < 0.0 || i0 + 1.0 >= n as f64 || j0 + 1.0 >= n as f64 {
            return None;
        }
        let (tx, ty) = (fx - i0, fy - j0);
        let (i0, j0) = (i0 as usize, j0 as usize);
        let w = [(1.0 - tx) * (1.0 - ty), tx * (1.0 - ty), (1.0 - tx) * ty, tx * ty];
        let ks = [j0 * n + i0, j0 * n + i0 + 1, (j0 + 1) * n + i0, (j0 + 1) * n + i0 + 1];
        let (mut re, mut im) = (0.0, 0.0);
        for q in 0..4 {
            re += w[q] * self.re[ks[q]];
            im += w[q] * self.im[ks[q]];
        }
        let (c, sn) = (amp * ph.cos(), amp * ph.sin());
        Some((re * c - im * sn, re * sn + im * c))
    }
}

/// Angular-spectrum propagation of a plane-sampled field over `d` (mm).
fn angular(f: &mut Field, d: f64, lm: f64) {
    if d == 0.0 {
        return;
    }
    let n = f.n;
    shift(&mut f.re, n);
    shift(&mut f.im, n);
    fft2(&mut f.re, &mut f.im, n, -1.0);
    let df = 1.0 / (n as f64 * f.d);
    let k = 2.0 * PI / lm;
    for j in 0..n {
        let fy = (if j < n / 2 { j as f64 } else { j as f64 - n as f64 }) * df;
        for i in 0..n {
            let fx = (if i < n / 2 { i as f64 } else { i as f64 - n as f64 }) * df;
            let q = 1.0 - (lm * fx) * (lm * fx) - (lm * fy) * (lm * fy);
            let idx = j * n + i;
            if q <= 0.0 {
                f.re[idx] = 0.0;
                f.im[idx] = 0.0;
                continue;
            }
            // the plane-wave phase k·d common to all is dropped (a global phase)
            let ph = k * d * (q.sqrt() - 1.0);
            let (c, s) = (ph.cos(), ph.sin());
            let (r, m) = (f.re[idx], f.im[idx]);
            f.re[idx] = r * c - m * s;
            f.im[idx] = r * s + m * c;
        }
    }
    fft2(&mut f.re, &mut f.im, n, 1.0);
    f.scale(1.0 / (n * n) as f64);
    shift(&mut f.re, n);
    shift(&mut f.im, n);
}

/// Waist plane (plane grid) → far field at signed distance `s` (direction-cosine grid).
fn to_far(f: &mut Field, s: f64, lm: f64) {
    let n = f.n;
    let dx = f.d;
    f.chirp(PI / (lm * s));
    shift(&mut f.re, n);
    shift(&mut f.im, n);
    fft2(&mut f.re, &mut f.im, n, if s > 0.0 { -1.0 } else { 1.0 });
    shift(&mut f.re, n);
    shift(&mut f.im, n);
    f.scale(dx * dx / lm);
    f.d = lm / (n as f64 * dx);
    f.far = Some(s);
}

/// Far field (direction-cosine grid) → waist plane (plane grid).
fn to_waist(f: &mut Field, lm: f64) {
    let n = f.n;
    let s = f.far.unwrap_or(1.0);
    let dl = f.d;
    shift(&mut f.re, n);
    shift(&mut f.im, n);
    fft2(&mut f.re, &mut f.im, n, if s > 0.0 { 1.0 } else { -1.0 });
    shift(&mut f.re, n);
    shift(&mut f.im, n);
    f.scale(dl * dl / lm);
    f.d = lm / (n as f64 * dl);
    f.far = None;
    f.chirp(-PI / (lm * s));
}

/// Second-moment (D4σ/2) radii, centroid, peak and axis irradiance (× power).
fn moments(f: &Field) -> ([f64; 2], [f64; 2], f64, f64) {
    let n = f.n;
    let (mut p, mut sx, mut sy, mut sxx, mut syy, mut pk) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0f64);
    for j in 0..n {
        for i in 0..n {
            let Some((x, y, w)) = f.point(i, j) else { continue };
            let k = j * n + i;
            let a = f.re[k] * f.re[k] + f.im[k] * f.im[k];
            p += a;
            sx += a * x;
            sy += a * y;
            sxx += a * x * x;
            syy += a * y * y;
            pk = pk.max(a * w);
        }
    }
    let kc = (n / 2) * n + n / 2;
    let axis = (f.re[kc] * f.re[kc] + f.im[kc] * f.im[kc]) * f.point(n / 2, n / 2).map(|p| p.2).unwrap_or(0.0);
    if p <= 0.0 {
        return ([0.0, 0.0], [0.0, 0.0], 0.0, axis);
    }
    let (cx, cy) = (sx / p, sy / p);
    ([2.0 * (sxx / p - cx * cx).max(0.0).sqrt(), 2.0 * (syy / p - cy * cy).max(0.0).sqrt()], [cx, cy], pk, axis)
}

pub fn run(req: &Value) -> Result<Value, String> {
    let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(|e| format!("bad request: {e}"))?;
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let lam = wl * 1e-3;
    let n = req["n"].as_u64().unwrap_or(256) as usize;
    if !(64..=2048).contains(&n) || !n.is_power_of_two() {
        return Err("the grid size n must be a power of two from 64 to 2048".into());
    }
    let near = req["near"].as_f64().unwrap_or(1.0).max(0.01);
    let sys = p.build();
    let n_amb = sys.ambient.index(wl).re;
    for (i, r) in p.rows.iter().enumerate() {
        if r.nonsequential {
            continue;
        }
        if r.global.is_some() || r.tilt.iter().any(|t| *t != 0.0) || r.decenter.iter().any(|d| *d != 0.0) {
            return Err(format!("row {}: physical optics propagation needs a coaxial system (no tilts, decenters or global placement)", i + 1));
        }
    }
    let b = &req["beam"];
    let kind = b["kind"].as_str().unwrap_or("gaussian");
    let start_z = b["start_z"].as_f64().unwrap_or(-1.0);
    let pair = |v: &Value, d: f64| -> [f64; 2] {
        match v {
            Value::Array(a) if a.len() >= 2 => [a[0].as_f64().unwrap_or(d), a[1].as_f64().unwrap_or(d)],
            Value::Number(x) => [x.as_f64().unwrap_or(d); 2],
            _ => [d, d],
        }
    };
    let (w0, waist_z, tophat) = match kind {
        "gaussian" => (pair(&b["waist"], 1.0), b["waist_z"].as_f64().unwrap_or(start_z), None),
        "tophat" => {
            let r = b["radius"].as_f64().unwrap_or(1.0);
            ([r, r], start_z, Some(r))
        }
        "fiber" => {
            let w = b["mode_radius"].as_f64().or_else(|| b["mfd_um"].as_f64().map(|d| d * 5e-4)).ok_or("a fiber beam needs mode_radius (mm) or mfd_um")?;
            ([w, w], start_z, None)
        }
        k => return Err(format!("unknown beam kind '{k}' (gaussian, tophat, fiber)")),
    };
    if !(w0[0] > 0.0 && w0[1] > 0.0) {
        return Err("the beam size must be positive".into());
    }
    // pilot beam: one radius (the mean of x and y)
    let wp = 0.5 * (w0[0] + w0[1]);
    let mut nm = n_amb;
    let mut q = c(start_z - waist_z, PI * nm * wp * wp / lam);
    let wq = |q: C, nm: f64| -> f64 { (lam / (PI * nm)).sqrt() * (q.norm_sqr() / q.im).sqrt() };
    let w_start = wq(q, nm);
    let width = b["width"].as_f64().or_else(|| req["width"].as_f64()).unwrap_or(match tophat { Some(r) => 2.5 * r, None => 8.0 * w_start * w0[0].max(w0[1]) / wp });
    // the start field: analytic, sampled on the plane grid or (far from the pilot waist) the sphere grid
    let mut f = {
        let lm = lam / nm;
        let s0 = q.re;
        let far = s0.abs() > near * q.im;
        let d = if far { width / (n as f64 * s0.abs()) } else { width / n as f64 };
        let mut f = Field { n, d, re: vec![0.0; n * n], im: vec![0.0; n * n], far: if far { Some(s0) } else { None } };
        let z = start_z - waist_z;
        let gx = |a: usize| { let zr = PI * nm * w0[a] * w0[a] / lam; (w0[a] * (1.0 + (z / zr) * (z / zr)).sqrt(), if z == 0.0 { f64::INFINITY } else { z * (1.0 + (zr / z) * (zr / z)) }) };
        let ((wx, rx), (wy, ry)) = (gx(0), gx(1));
        for j in 0..n {
            for i in 0..n {
                let Some((x, y, w)) = f.point(i, j) else { continue };
                let (a, mut ph) = match tophat {
                    Some(r) => (if x * x + y * y <= r * r { 1.0 } else { 0.0 }, 0.0),
                    None => ((-(x * x) / (wx * wx) - (y * y) / (wy * wy)).exp(), PI / lm * (if rx.is_finite() { x * x / rx } else { 0.0 } + if ry.is_finite() { y * y / ry } else { 0.0 })),
                };
                let mut amp = a;
                if let Some(s) = f.far {
                    let rho = (x * x + y * y + s * s).sqrt();
                    ph -= 2.0 * PI / lm * s.signum() * (rho - s.abs());
                    amp /= w.sqrt();
                }
                let k = j * n + i;
                f.re[k] = amp * ph.cos();
                f.im[k] = amp * ph.sin();
            }
        }
        f
    };
    let p0 = f.power();
    let mut planes = vec![];
    let mut prev = V3::new(0.0, 0.0, start_z);
    let mut cum = 0.0;
    let nrows = p.rows.len();
    let mut stopped: Option<usize> = None;
    // the far-zone representation is the leading term of a stationary-phase expansion:
    // its next-order error is 1/(k|s|) = (θ²/2)(z_R/|s|), negligible for slow beams but
    // about θ²/2 just past the switch for fast ones
    let mut far_err = 0.0f64;
    for (i, row) in p.rows.iter().enumerate() {
        let s = &sys.surfaces[i];
        if row.nonsequential || s.behaviour == pt_core::surface::Behaviour::Pass {
            continue;
        }
        let dist = (s.origin - prev).norm();
        prev = s.origin;
        // propagate with the pilot
        let lm = lam / nm;
        let s1 = q.re;
        let s2 = s1 + dist;
        let zr = q.im;
        let far2 = s2.abs() > near * zr;
        match (f.far, far2) {
            (None, false) => angular(&mut f, dist, lm),
            (None, true) => {
                angular(&mut f, -s1, lm);
                to_far(&mut f, s2, lm);
            }
            (Some(_), false) => {
                to_waist(&mut f, lm);
                angular(&mut f, s2, lm);
            }
            (Some(_), true) => {
                to_waist(&mut f, lm);
                to_far(&mut f, s2, lm);
            }
        }
        if far2 {
            far_err = far_err.max(lm / (2.0 * PI * s2.abs()));
        }
        q = c(s2, zr);
        cum += dist;
        let (rms, cen, pk, axis) = moments(&f);
        let pin = f.power();
        let spacing = match f.far { Some(sf) => f.d * sf.abs(), None => f.d };
        let mut rec = json!({"surface": i, "name": s.name, "z": cum, "power": pin / p0, "radius": rms, "centroid": cen, "peak": pk / p0, "axis": axis / p0, "dx": spacing,
            "zone": if f.far.is_some() { "far" } else { "near" }, "pilot_w": wq(q, nm)});
        if i + 1 == nrows {
            planes.push(rec);
            break;
        }
        if s.behaviour == pt_core::surface::Behaviour::Absorb {
            rec["absorbed"] = json!(true);
            planes.push(rec);
            stopped = Some(i);
            break;
        }
        planes.push(rec);
        // the surface: local rays from the vertex plane through it and back
        let mirror = s.mode == pt_core::surface::Mode::Reflect;
        let n1 = nm;
        let n2 = if mirror { n1 } else { row.material.index(wl).re };
        let coat = row.coating.eval(c(n1, 0.0), if mirror { s.material_after.index(wl) } else { c(n2, 0.0) }, wl, &V3::z(), None)?;
        let amp = if mirror { (0.5 * (coat.rs() + coat.rp())).sqrt() } else { (0.5 * (coat.ts() + coat.tp())).sqrt() };
        let cv = row.radius.filter(|r| r.is_finite() && *r != 0.0).map(|r| 1.0 / r).unwrap_or(0.0);
        let phi = if mirror { -2.0 * n1 * cv } else { (n2 - n1) * cv };
        let q2 = (c(1.0, 0.0) / (c(1.0, 0.0) / (q / n1) - phi)) * n2;
        let lm1 = lam / n1;
        let lm2 = lam / n2;
        let s_new = q2.re;
        let far_new = s_new.abs() > near * q2.im;
        let k0 = 2.0 * PI / lam;
        let ap = s.aperture;
        // incoming local directions: from (or toward) the pilot waist when far, else along the axis
        let src_far = f.far;
        let ray = |x: f64, y: f64| -> Option<(f64, f64, f64)> {
            let d = match src_far { Some(sf) => V3::new(x * sf.signum(), y * sf.signum(), sf.abs()).normalize(), None => V3::z() };
            let l = 1.0e3;
            let o = V3::new(x, y, 0.0) - d * l;
            let (t, h, nl) = s.intersect_local(&o, &d)?;
            let t1 = t - l;
            let eta = if nl.dot(&d) < 0.0 { -nl } else { nl };
            let (dout, nn) = if mirror { (pt_core::prt::reflect(&d, &eta), n1) } else { (pt_core::prt::refract(&d, &eta, n1, n2)?, n2) };
            if dout.z.abs() < 1e-12 {
                return None;
            }
            let t2 = -h.z / dout.z;
            Some((h.x + dout.x * t2, h.y + dout.y * t2, n1 * t1 + nn * t2))
        };
        // output sampling: the same physical spacing at this plane
        let out_far = if far_new { Some(s_new) } else { None };
        let d_out = match out_far { Some(sn) => spacing / sn.abs(), None => spacing };
        let hj = 1e-3 * spacing;
        let mut g = Field { n, d: d_out, re: vec![0.0; n * n], im: vec![0.0; n * n], far: out_far };
        for j in 0..n {
            for i2 in 0..n {
                let Some((u, v, w)) = g.point(i2, j) else { continue };
                let (mut x, mut y) = (u, v);
                let mut ok = true;
                for _ in 0..3 {
                    match ray(x, y) {
                        Some((ex, ey, _)) => {
                            x += u - ex;
                            y += v - ey;
                        }
                        None => {
                            ok = false;
                            break;
                        }
                    }
                }
                if !ok || !ap.contains(x, y) {
                    continue;
                }
                let (Some((ex, ey, o)), Some((re, im))) = (ray(x, y), f.at(x, y, lm1)) else { continue };
                // the ray-tube Jacobian: irradiance scales as dA_in / dA_out
                let (Some((ax, ay, _)), Some((bx, by, _))) = (ray(x + hj, y), ray(x, y + hj)) else { continue };
                let det = ((ax - ex) * (by - ey) - (ay - ey) * (bx - ex)) / (hj * hj);
                if !(det.abs() > 1e-9) {
                    continue;
                }
                let mut ph = k0 * o;
                let mut a = amp / det.abs().sqrt();
                if let Some(sn) = out_far {
                    let rho = (u * u + v * v + sn * sn).sqrt();
                    ph -= 2.0 * PI / lm2 * sn.signum() * (rho - sn.abs());
                    a /= w.sqrt();
                }
                let (c0, s0) = (a * ph.cos(), a * ph.sin());
                let k = j * n + i2;
                g.re[k] = re * c0 - im * s0;
                g.im[k] = re * s0 + im * c0;
            }
        }
        f = g;
        q = q2;
        nm = n2;
    }
    let mut out = json!({"planes": planes, "n": n, "launched": p0, "start_width": width, "stopped_at": stopped, "far_zone_error_est": far_err});
    if far_err > 1e-3 {
        out["warnings"] = json!([format!("the beam is fast: the far-zone propagation is accurate to about {:.2} % here; raise near (with a larger n and width) to keep the exact angular spectrum further from the waist", 100.0 * far_err)]);
    }
    // final irradiance (fraction of the launched power per mm²) on a uniform plane grid
    let out_n = (req["out_n"].as_u64().unwrap_or(128) as usize).clamp(16, n);
    let m = out_n.next_power_of_two().min(n);
    let full = match f.far { Some(sf) => f.d * sf.abs(), None => f.d } * n as f64;
    let (rr, cc, _, _) = moments(&f);
    let span = match req["out_span"].as_f64() {
        Some(v) if v > 0.0 => v,
        _ => {
            let r = rr[0].max(rr[1]) + cc[0].abs().max(cc[1].abs());
            if r > 0.0 { full.min(16.0 * r) } else { full }
        }
    };
    let dxm = span / m as f64;
    let lm = lam / nm;
    let mut irr = vec![0.0; m * m];
    for j in 0..m {
        let y = (j as f64 - (m / 2) as f64) * dxm;
        for i in 0..m {
            let x = (i as f64 - (m / 2) as f64) * dxm;
            if let Some((a, b2)) = f.at(x, y, lm) {
                irr[j * m + i] = (a * a + b2 * b2) / p0;
            }
        }
    }
    out["image"] = json!({"m": m, "dx": dxm, "irradiance": irr, "far": f.far.is_some()});
    // exact fiber coupling at the last plane
    if let Some(fb) = req.get("fiber").filter(|v| !v.is_null()) {
        let wf = fb["mode_radius"].as_f64().or_else(|| fb["mfd_um"].as_f64().map(|d| d * 5e-4)).ok_or("the fiber needs mode_radius (mm) or mfd_um")?;
        let off = pair(&fb["offset"], 0.0);
        let (mut or_, mut oi, mut fp) = (0.0, 0.0, 0.0);
        for j in 0..n {
            for i in 0..n {
                let Some((x, y, w)) = f.point(i, j) else { continue };
                let k = j * n + i;
                // the physical field and the plane area of the sample
                let (mut a, mut b2) = (f.re[k], f.im[k]);
                let mut da = f.d * f.d;
                if let Some(sf) = f.far {
                    let rho = (x * x + y * y + sf * sf).sqrt();
                    let ph = 2.0 * PI / lm * sf.signum() * (rho - sf.abs());
                    let sw = w.sqrt();
                    let (cc, ss) = (sw * ph.cos(), sw * ph.sin());
                    let t = a * cc - b2 * ss;
                    b2 = a * ss + b2 * cc;
                    a = t;
                    da /= w;
                }
                let gm = (-((x - off[0]) * (x - off[0]) + (y - off[1]) * (y - off[1])) / (wf * wf)).exp();
                or_ += a * gm * da;
                oi += b2 * gm * da;
                fp += gm * gm * da;
            }
        }
        out["coupling"] = json!((or_ * or_ + oi * oi) / (p0 * fp));
    }
    Ok(out)
}
