//! `partial_coherence`: partially coherent imaging of one-dimensional objects
//! (Abbe's source-point method, equivalent to Hopkins' transmission cross
//! coefficient).
//!
//! **Pupil.** The Jones pupil of the field at the primary wavelength gives the
//! scalar pupil P(p) = √(mean intensity of J)·e^{i2π OPD} on the normalized
//! pupil grid (bilinear interpolation, 0 outside the traced pupil). A pupil
//! coordinate p corresponds to the image-plane spatial frequency
//! f = n′ s_α p / λ, so the coherent cutoff is f_c = NA/λ with NA = n′ s_α.
//!
//! **Illumination.** Köhler illumination by an incoherent source filling a
//! disk of radius σ (`sigma`), an annulus (`sigma_in`…`sigma_out`) or a dipole
//! (two disks of radius `radius` centered at ±`sigma_c` along x), in units of the
//! pupil radius, sampled on a square grid of `source_n` points across the
//! largest σ.
//!
//! **Object** (image-space coordinates, µm): `sine` — amplitude
//! 1 + ε cos(2πx/Λ) (`depth` ε); `bars` — binary amplitude grating of period Λ
//! and duty cycle `duty`, transmission 1 in the bars and `background`
//! (default 0) between them; `edge` — a square wave of period `period_um`
//! (default 40 λ/NA) seen around one edge. Orders O_m with |p_m| ≤ 1 + σ_max are
//! kept.
//!
//! **Image.** I(x) = Σ_s w_s |Σ_m O_m P(p_m + s) e^{i2π m x/Λ}|², normalized to
//! the clear field Σ_s w_s |P(s)|². Output: the image over one period (or
//! around the edge), its contrast (I_max − I_min)/(I_max + I_min), the edge's
//! 10–90 % width and overshoot, and optionally the contrast against frequency
//! (`sweep`: from, to, steps in cycles/mm).
use super::*;
use crate::psf::jones_pupil_at;
use std::f64::consts::PI;

struct Pupil {
    n: usize,
    re: Vec<f64>,
    im: Vec<f64>,
    ok: Vec<bool>,
}
impl Pupil {
    /// Bilinear interpolation at normalized pupil coordinates over the traced
    /// samples only (weights renormalized), so a round pupil keeps a hard edge
    /// at |p| = 1; 0 outside.
    fn at(&self, x: f64, y: f64) -> (f64, f64) {
        if x * x + y * y > 1.0 + 1e-12 {
            return (0.0, 0.0);
        }
        let n = self.n;
        let fx = (x + 1.0) * 0.5 * (n - 1) as f64;
        let fy = (y + 1.0) * 0.5 * (n - 1) as f64;
        let i0 = (fx.floor() as isize).clamp(0, n as isize - 2) as usize;
        let j0 = (fy.floor() as isize).clamp(0, n as isize - 2) as usize;
        let (tx, ty) = (fx - i0 as f64, fy - j0 as f64);
        let corners = [(i0, j0, (1.0 - tx) * (1.0 - ty)), (i0 + 1, j0, tx * (1.0 - ty)), (i0, j0 + 1, (1.0 - tx) * ty), (i0 + 1, j0 + 1, tx * ty)];
        let (mut re, mut im, mut ws) = (0.0, 0.0, 0.0);
        for (i, j, w) in corners {
            if self.ok[j * n + i] {
                re += w * self.re[j * n + i];
                im += w * self.im[j * n + i];
                ws += w;
            }
        }
        if ws > 0.0 { (re / ws, im / ws) } else { (0.0, 0.0) }
    }
}

/// Overlap area of two disks (radii a, b, centers d apart).
pub fn disk_overlap(a: f64, b: f64, d: f64) -> f64 {
    if d >= a + b {
        return 0.0;
    }
    if d <= (a - b).abs() {
        return PI * a.min(b).powi(2);
    }
    let ca = ((d * d + a * a - b * b) / (2.0 * d * a)).clamp(-1.0, 1.0);
    let cb = ((d * d + b * b - a * a) / (2.0 * d * b)).clamp(-1.0, 1.0);
    a * a * ca.acos() + b * b * cb.acos() - 0.5 * ((-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b)).max(0.0).sqrt()
}

fn sinc(x: f64) -> f64 {
    if x.abs() < 1e-12 { 1.0 } else { (PI * x).sin() / (PI * x) }
}

pub fn run(req: &Value) -> Result<Value, String> {
    let batch_mode = crate::batch::mode(req)?;
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad partial_coherence request: {e}"))?;
    t.batch = batch_mode;
    let n = req["n"].as_u64().unwrap_or(33) as usize;
    let fi = req["field_index"].as_u64().unwrap_or(0) as usize;
    let jp = jones_pupil_at(&t, n, fi, t.wl, None)?;
    let mut pu = Pupil { n, re: vec![0.0; n * n], im: vec![0.0; n * n], ok: vec![false; n * n] };
    for p in &jp.points {
        if let Some(j) = p.jones {
            let a = pt_core::polarization::mean_intensity(&j).sqrt();
            let ph = 2.0 * PI * p.opd_waves;
            pu.re[p.j * n + p.i] = a * ph.cos();
            pu.im[p.j * n + p.i] = a * ph.sin();
            pu.ok[p.j * n + p.i] = true;
        }
    }
    let na = jp.n_img * jp.s_alpha.abs();
    if !(na > 0.0) {
        return Err("the image-space numerical aperture is zero (afocal system?)".into());
    }
    let lam_mm = t.wl * 1e-3;
    let fc = na / lam_mm; // cycles/mm
    // source points (σ units) and weights
    let il = &req["illumination"];
    let kind = il["kind"].as_str().unwrap_or("disk");
    let ns = (il["source_n"].as_u64().unwrap_or(21) as usize).clamp(1, 401);
    let (smax, inside): (f64, Box<dyn Fn(f64, f64) -> bool>) = match kind {
        "disk" => {
            let s = il["sigma"].as_f64().unwrap_or(0.5).max(0.0);
            (s, Box::new(move |x: f64, y: f64| x * x + y * y <= s * s * (1.0 + 1e-12)))
        }
        "annular" => {
            let (si, so) = (il["sigma_in"].as_f64().unwrap_or(0.5), il["sigma_out"].as_f64().unwrap_or(0.8));
            (so, Box::new(move |x: f64, y: f64| { let r2 = x * x + y * y; r2 <= so * so * (1.0 + 1e-12) && r2 >= si * si * (1.0 - 1e-12) }))
        }
        "dipole" => {
            let (sc, r) = (il["sigma_c"].as_f64().unwrap_or(0.6), il["radius"].as_f64().unwrap_or(0.2));
            (sc + r, Box::new(move |x: f64, y: f64| ((x - sc).powi(2) + y * y <= r * r * (1.0 + 1e-12)) || ((x + sc).powi(2) + y * y <= r * r * (1.0 + 1e-12))))
        }
        k => return Err(format!("unknown illumination kind '{k}' (disk, annular, dipole)")),
    };
    let mut src: Vec<(f64, f64)> = vec![];
    if smax == 0.0 || ns == 1 {
        src.push((0.0, 0.0));
    } else {
        for j in 0..ns {
            for i in 0..ns {
                let (x, y) = (smax * (2.0 * (i as f64 + 0.5) / ns as f64 - 1.0), smax * (2.0 * (j as f64 + 0.5) / ns as f64 - 1.0));
                if inside(x, y) {
                    src.push((x, y));
                }
            }
        }
        if src.is_empty() {
            return Err("no source point falls inside the illumination shape: raise source_n".into());
        }
    }
    let w = 1.0 / src.len() as f64;
    let clear: f64 = src.iter().map(|&(x, y)| { let p = pu.at(x, y); w * (p.0 * p.0 + p.1 * p.1) }).sum();
    if !(clear > 0.0) {
        return Err("no illumination passes the pupil (dark field): reduce σ".into());
    }
    let obj = &req["object"];
    let okind = obj["kind"].as_str().unwrap_or("bars");
    let period_of = |o: &Value| -> f64 { o["period_um"].as_f64().unwrap_or(if okind == "edge" { 40.0 * t.wl / na } else { 2.0 * t.wl / na }) };
    // orders of the object with period Λ (µm)
    let orders = |lam_um: f64| -> Result<Vec<(i64, f64, f64)>, String> {
        let mmax = ((1.0 + smax) * lam_um * 1e-3 * fc).floor() as i64 + 1;
        if mmax > 4000 {
            return Err("too many diffraction orders: use a shorter period".into());
        }
        let mut o = vec![];
        for m in -mmax..=mmax {
            let (re, im) = match okind {
                "sine" => {
                    let e = obj["depth"].as_f64().unwrap_or(0.1);
                    match m { 0 => (1.0, 0.0), 1 | -1 => (0.5 * e, 0.0), _ => (0.0, 0.0) }
                }
                "bars" | "edge" => {
                    let duty = if okind == "edge" { 0.5 } else { obj["duty"].as_f64().unwrap_or(0.5).clamp(0.0, 1.0) };
                    let bg = obj["background"].as_f64().unwrap_or(0.0);
                    let c = duty * sinc(m as f64 * duty);
                    (bg * if m == 0 { 1.0 } else { 0.0 } + (1.0 - bg) * c, 0.0)
                }
                k => return Err(format!("unknown object kind '{k}' (sine, bars, edge)")),
            };
            if re != 0.0 || im != 0.0 {
                o.push((m, re, im));
            }
        }
        Ok(o)
    };
    let image = |lam_um: f64, xs: &[f64]| -> Result<Vec<f64>, String> {
        let ords = orders(lam_um)?;
        let step = lam_um * 1e-3 * fc; // pupil-coordinate spacing of the orders: p_m = m/(Λ f_c)
        let mut out = vec![0.0; xs.len()];
        // each source point's coherent image is independent (parallel when worth it); summed in source order
        let parts = pt_core::par::map(&src, |&(sx, sy)| {
            let amps: Vec<(f64, f64, f64)> = ords.iter().map(|&(m, ore, oim)| {
                let p = pu.at(m as f64 / step + sx, sy);
                (m as f64, ore * p.0 - oim * p.1, ore * p.1 + oim * p.0)
            }).filter(|a| a.1 != 0.0 || a.2 != 0.0).collect();
            xs.iter().map(|&x| {
                let (mut a, mut b) = (0.0, 0.0);
                for &(m, re, im) in &amps {
                    let ph = 2.0 * PI * m * x / lam_um;
                    let (c, s) = (ph.cos(), ph.sin());
                    a += re * c - im * s;
                    b += re * s + im * c;
                }
                w * (a * a + b * b)
            }).collect::<Vec<f64>>()
        });
        for part in parts {
            for (o, v) in out.iter_mut().zip(part) {
                *o += v;
            }
        }
        Ok(out.into_iter().map(|v| v / clear).collect())
    };
    let contrast = |v: &[f64]| { let (lo, hi) = v.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |a, &b| (a.0.min(b), a.1.max(b))); if hi + lo > 0.0 { (hi - lo) / (hi + lo) } else { 0.0 } };
    let lam_um = period_of(obj);
    if !(lam_um > 0.0) {
        return Err("object.period_um must be positive".into());
    }
    let nx = req["nx"].as_u64().unwrap_or(if okind == "edge" { 201 } else { 64 }) as usize;
    let xs: Vec<f64> = if okind == "edge" {
        // around the rising edge at x = −Λ/4 (bars are centered on 0): window ±6 λ/NA
        let half = (6.0 * t.wl / na).min(0.24 * lam_um);
        (0..nx).map(|k| -0.25 * lam_um - half + 2.0 * half * k as f64 / (nx - 1).max(1) as f64).collect()
    } else {
        (0..nx).map(|k| -0.5 * lam_um + lam_um * k as f64 / nx as f64).collect()
    };
    let img = image(lam_um, &xs)?;
    let mut out = json!({"na": na, "wl": t.wl, "coherent_cutoff_per_mm": fc, "incoherent_cutoff_per_mm": 2.0 * fc, "source_points": src.len(), "sigma_max": smax,
        "period_um": lam_um, "frequency_per_mm": 1e3 / lam_um, "x_um": xs, "intensity": img, "contrast": contrast(&img), "strehl": jp.strehl});
    if okind == "edge" {
        // edge metrics: 10–90 % width (of the far-field step 0 → 1) and overshoot
        let (x10, x90) = {
            let cross = |lev: f64| -> f64 {
                for k in 1..img.len() {
                    if img[k - 1] < lev && img[k] >= lev {
                        return xs[k - 1] + (lev - img[k - 1]) / (img[k] - img[k - 1]) * (xs[k] - xs[k - 1]);
                    }
                }
                f64::NAN
            };
            (cross(0.1), cross(0.9))
        };
        let mx = img.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        let at_edge = image(lam_um, &[-0.25 * lam_um])?[0];
        out["edge"] = json!({"width_10_90_um": x90 - x10, "overshoot": mx - 1.0, "max": mx, "at_edge": at_edge});
    }
    if let Some(sw) = req.get("sweep").filter(|v| v.is_object()) {
        let (f0, f1) = (sw["from"].as_f64().unwrap_or(0.05 * fc), sw["to"].as_f64().unwrap_or(2.0 * fc));
        let steps = (sw["steps"].as_u64().unwrap_or(40) as usize).clamp(2, 400);
        let mut fr = vec![];
        let mut cs = vec![];
        for k in 0..steps {
            let f = f0 + (f1 - f0) * k as f64 / (steps - 1) as f64;
            if !(f > 0.0) {
                continue;
            }
            let l = 1e3 / f;
            let x2: Vec<f64> = (0..32).map(|q| -0.5 * l + l * q as f64 / 32.0).collect();
            fr.push(f);
            cs.push(contrast(&image(l, &x2)?));
        }
        out["sweep"] = json!({"frequency_per_mm": fr, "contrast": cs});
    }
    Ok(out)
}

/// Validation cases (group "Partially coherent imaging").
pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Partially coherent imaging";
    let call = |r: Value| -> Value { serde_json::from_str(&crate::call(&r.to_string())).unwrap() };
    let cst = |n: f64, k: f64| json!({"Constant": {"n": n, "k": k}});
    let par = json!({"name": "paraboloid f/5", "ambient": cst(1.0, 0.0), "rows": [
        {"name": "", "radius": -200.0, "conic": -1.0, "asphere": [], "thickness": -100.0, "material": cst(1.5, 0.0), "semi_diameter": 15.0, "coating": {"name": "", "items": []}, "mirror": true},
        {"name": "", "radius": null, "conic": 0.0, "asphere": [], "thickness": 0.0, "material": cst(1.0, 0.0), "semi_diameter": null, "coating": {"name": "", "items": []}, "mirror": false}]});
    let base = |obj: Value, il: Value| json!({"cmd": "partial_coherence", "prescription": par, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": 65, "object": obj, "illumination": il});
    let fc = call(base(json!({"kind": "sine", "depth": 1e-4, "period_um": 10.0}), json!({"kind": "disk", "sigma": 0.0})))["coherent_cutoff_per_mm"].as_f64().unwrap();
    // PCI-1 / PCI-2: weak-object transfer = source–pupil overlap
    for (id, sigmas, title) in [("PCI-1", vec![0.25, 0.6], "Weak sinusoidal amplitude object (ε = 1e-4) through an aberration-free f/5 paraboloid, disk sources σ = 0.25 and 0.6, at f/f_c = 0.3 … 1.5"), ("PCI-2", vec![1.0], "Same with σ = 1 (illumination filling the pupil)")] {
        let mut worst = 0.0f64;
        for s in sigmas {
            for ff in [0.3, 0.7, 0.95, 1.2, 1.5] {
                let r = call(base(json!({"kind": "sine", "depth": 1e-4, "period_um": 1e3 / (ff * fc)}), json!({"kind": "disk", "sigma": s, "source_n": 101})));
                let i = r["intensity"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect::<Vec<_>>();
                let m = (i.iter().cloned().fold(f64::NEG_INFINITY, f64::max) - i.iter().cloned().fold(f64::INFINITY, f64::min)) / 2.0 / 2e-4;
                let want = disk_overlap(1.0, s, ff) / (PI * s * s);
                worst = worst.max((m - want).abs());
            }
        }
        let refr = if id == "PCI-1" { "Hopkins (1953): for a weak object the image modulation is 2ε·T(f), T = area of the source disk inside the pupil shifted by f, divided by the source area (Born & Wolf §10.5.3)" } else { "For σ = 1 the overlap of two unit circles gives the incoherent MTF at half the frequency: T(f) = (2/π)[acos(f/2f_c) − (f/2f_c)√(1 − (f/2f_c)²)] (Goodman, Fourier Optics §6.3)" };
        rep.add(id, g, title, refr, "max |modulation/2ε − T|", 0.0, worst, 2e-3, "Source sampled on 101 × 101 points across its diameter; the tolerance is the sampling of the source edge.");
    }
    // PCI-3: coherent bar target at and beyond the cutoff
    {
        let below = call(base(json!({"kind": "bars", "duty": 0.5, "period_um": 1e3 / (fc / 1.01)}), json!({"kind": "disk", "sigma": 0.0})));
        let above = call(base(json!({"kind": "bars", "duty": 0.5, "period_um": 1e3 / (fc / 0.99)}), json!({"kind": "disk", "sigma": 0.0})));
        let i = below["intensity"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect::<Vec<_>>();
        let mx = i.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        let want = (0.5 + 2.0 / PI).powi(2);
        let dev = (mx - want).abs() + above["contrast"].as_f64().unwrap().abs();
        rep.add("PCI-3", g, "Coherent (σ = 0) image of a 50 % bar target with its first orders just inside (f = 0.99 f_c) and just outside (1.01 f_c) the coherent cutoff NA/λ", "Three-beam image |½ + (2/π)cos(2πx/Λ)|², peak (½ + 2/π)²; beyond the cutoff only the zero order passes (uniform image, contrast 0)", "|ΔI_peak| + contrast beyond cutoff", 0.0, dev, 1e-5, "The mirror's Fresnel reflectance varies by ~1e-4 across the f/5 pupil, so the first orders are not quite as bright as the zero order.");
    }
    // PCI-4: coherent edge
    {
        let mut q = base(json!({"kind": "edge"}), json!({"kind": "disk", "sigma": 0.0}));
        q["nx"] = json!(1201);
        let r = call(q);
        let e = &r["edge"];
        let si_pi = 1.851937051982466;
        let want = (0.5 + si_pi / PI).powi(2);
        let dev = (e["at_edge"].as_f64().unwrap() - 0.25).abs() + (e["max"].as_f64().unwrap() - want).abs();
        rep.add("PCI-4", g, "Coherent image of an amplitude edge (a square wave of period 40 λ/NA), aberration-free f/5", "Coherent edge response |½ + Si(2πf_c x)/π|²: I = ¼ at the edge and a Gibbs overshoot to (½ + Si(π)/π)² = 1.18699 (Goodman, Fourier Optics §6.5)", "|ΔI(0)| + |ΔI_max|", 0.0, dev, 1e-3, "The square wave's finite period leaves a residual of ~2e-4 in the overshoot.");
    }
}
