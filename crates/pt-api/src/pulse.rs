//! `pulse`: ultrafast pulses through the system — group delay, group-delay
//! dispersion and third-order dispersion across the pupil, the pulse-front
//! delay of lenses, and the temporal pulse at focus.
//!
//! **Spectral phase.** The Jones pupil of the field is computed at five
//! frequencies ω₀ + kh (k = −2…2, h = 0.005 ω₀) on the reference sphere of the
//! central wavelength (`jones_pupil_at` with a common reference). At every
//! pupil sample the phase is φ(ω) = ω L(ω)/c + φ_J(ω): L is the optical path to
//! the sphere (chief-ray path plus the sample's OPD) and φ_J the phase of the
//! Jones element for the input polarization `pulse.polarization` (`x` or `y`) with the OPD
//! removed — Fresnel and coating phases, so a chirped mirror adds its GDD.
//! Five-point central differences give GD = φ′, GDD = φ″ and TOD = φ‴
//! (fs, fs², fs³; c = 2.99792458·10⁻⁴ mm/fs).
//!
//! **Pulse-front delay.** (GD − φ/ω₀) at each pupil sample relative to the
//! chief ray: how far the pulse front lags the phase front (geometric paths
//! cancel; only dispersion remains), Bor's propagation-time difference (Bor,
//! J. Mod. Opt. 35, 1907 (1988)); `pulse_front_delay_fs` is its spread.
//! `gd_rel_fs` is the raw group-delay difference to the reference sphere.
//!
//! **Pulse at focus.** An input pulse (`pulse`: `fwhm_fs`, `shape`
//! `gaussian` or `sech2`, optional input chirp `gdd_fs2`) is summed coherently
//! over the pupil at the reference point: E(Δ) = Σ a S(Δ) exp(i[φ(ω₀) − φ_c(ω₀) +
//! (GD − GD_c)Δ + ½(GDD + gdd_in)Δ² + ⅙TOD Δ³]), Δ = ω − ω₀, then E(t) by a
//! discrete Fourier sum. Output: intensity against time (fs, relative to the
//! chief ray's group delay), its FWHM, the chief ray's alone, and the peak
//! relative to the transform-limited pulse with the same pupil amplitudes.
use super::*;
use crate::psf::{jones_pupil_at, sphere_t, JonesPupil};
use std::f64::consts::PI;

pub const C_MM_FS: f64 = 2.99792458e-4;

/// FWHM of a sampled peak (linear interpolation of the half-maximum crossings).
pub fn fwhm(t: &[f64], y: &[f64]) -> f64 {
    let (im, &ym) = y.iter().enumerate().fold((0, &f64::NEG_INFINITY), |a, b| if b.1 > a.1 { b } else { a });
    if !(ym > 0.0) {
        return f64::NAN;
    }
    let half = 0.5 * ym;
    let mut lo = t[0];
    for i in (1..=im).rev() {
        if y[i - 1] < half {
            lo = t[i - 1] + (half - y[i - 1]) / (y[i] - y[i - 1]) * (t[i] - t[i - 1]);
            break;
        }
    }
    let mut hi = t[t.len() - 1];
    for i in im..y.len() - 1 {
        if y[i + 1] < half {
            hi = t[i] + (y[i] - half) / (y[i] - y[i + 1]) * (t[i + 1] - t[i]);
            break;
        }
    }
    hi - lo
}

pub fn run(req: &Value) -> Result<Value, String> {
    let batch_mode = crate::batch::mode(req)?;
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad pulse request: {e}"))?;
    t.batch = batch_mode;
    let n = req["n"].as_u64().unwrap_or(15) as usize;
    let fi = req["field_index"].as_u64().unwrap_or(0) as usize;
    let pu = &req["pulse"];
    let pol = if pu["polarization"].as_str() == Some("y") { 1 } else { 0 };
    let tau0 = pu["fwhm_fs"].as_f64().unwrap_or(50.0);
    if !(tau0 > 0.0) {
        return Err("pulse.fwhm_fs must be positive".into());
    }
    let chirp_in = pu["gdd_fs2"].as_f64().unwrap_or(0.0);
    let sech = pu["shape"].as_str() == Some("sech2");
    let wl0 = t.wl;
    let w0 = 2.0 * PI * C_MM_FS / (wl0 * 1e-3);
    let h = 5e-3 * w0;
    let jp0 = jones_pupil_at(&t, n, fi, wl0, None)?;
    let reference = Some((jp0.p0, jp0.s));
    let mut jps: Vec<JonesPupil> = vec![];
    let mut wls = vec![];
    for k in -2i32..=2 {
        let w = w0 + k as f64 * h;
        let wl = 2.0 * PI * C_MM_FS / w * 1e3;
        wls.push(wl);
        jps.push(if k == 0 { jp0.clone() } else { jones_pupil_at(&t, n, fi, wl, reference)? });
    }
    // chief path to the sphere at each frequency
    let chief_l: Vec<f64> = jps.iter().map(|jp| {
        let (cr, ck, opl) = jp.chief_end;
        opl - jp.n_img * sphere_t(&cr, &ck, &jp.p0, jp.s)
    }).collect();
    let np = jp0.points.len();
    struct Pt {
        px: f64,
        py: f64,
        amp: f64,
        phi0: f64,
        gd: f64,
        gdd: f64,
        tod: f64,
    }
    let mut pts: Vec<Pt> = vec![];
    let mut chief: Option<usize> = None;
    for p in 0..np {
        let mut ph = [0.0f64; 5];
        let mut coat = [0.0f64; 5];
        let mut ok = true;
        for k in 0..5 {
            let pt = &jps[k].points[p];
            let Some(j) = pt.jones else { ok = false; break };
            let z = j[(pol, pol)] * C::from_polar(1.0, -2.0 * PI * pt.opd_waves);
            coat[k] = if z.norm() > 0.0 { z.arg() } else { 0.0 };
        }
        if !ok {
            continue;
        }
        for k in 0..5 {
            // Fresnel/coating phase unwrapped against the central frequency
            let c2 = coat[2];
            let ck = if k == 2 { c2 } else { c2 + (coat[k] - c2 + PI).rem_euclid(2.0 * PI) - PI };
            let lam = wls[k] * 1e-3;
            let l = chief_l[k] + jps[k].points[p].opd_waves * lam;
            let w = w0 + (k as f64 - 2.0) * h;
            ph[k] = w * l / C_MM_FS + ck;
        }
        let gd = (ph[0] - 8.0 * ph[1] + 8.0 * ph[3] - ph[4]) / (12.0 * h);
        let gdd = (-ph[0] + 16.0 * ph[1] - 30.0 * ph[2] + 16.0 * ph[3] - ph[4]) / (12.0 * h * h);
        let tod = (-ph[0] + 2.0 * ph[1] - 2.0 * ph[3] + ph[4]) / (2.0 * h * h * h);
        let j = jps[2].points[p].jones.unwrap();
        let amp = j[(pol, pol)].norm();
        let pt = &jps[2].points[p];
        if pt.px == 0.0 && pt.py == 0.0 {
            chief = Some(pts.len());
        }
        pts.push(Pt { px: pt.px, py: pt.py, amp, phi0: ph[2], gd, gdd, tod });
    }
    let ci = chief.ok_or("the chief ray did not reach the image")?;
    let (gd_c, gdd_c, tod_c, phi_c) = (pts[ci].gd, pts[ci].gdd, pts[ci].tod, pts[ci].phi0);
    // pulse-front delay: lag of the pulse front behind the phase front, (GD − φ/ω₀) relative to the chief ray
    let pfd_of = |p: &Pt| (p.gd - p.phi0 / w0) - (gd_c - phi_c / w0);
    let (mut lo, mut hi, mut glo, mut ghi) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for p in &pts {
        lo = lo.min(pfd_of(p));
        hi = hi.max(pfd_of(p));
        glo = glo.min(p.gdd);
        ghi = ghi.max(p.gdd);
    }
    let pfd = hi - lo;
    // spectral grid and the pulse at focus
    let ln2 = 2f64.ln();
    let gtot = gdd_c + chirp_in;
    let tau_b = tau0 * (1.0 + (4.0 * ln2 * gtot / (tau0 * tau0)).powi(2)).sqrt();
    let span = 6.0 * (tau_b + pfd + tau0) + (tod_c.abs() / (tau0 * tau0)) * 6.0;
    let nw = 1024usize;
    let nt = 512usize;
    // spectral sampling: the spectrum must be resolved (dω ≤ 2π/span) and wide enough (±10 bandwidths)
    let bw = 4.0 * ln2 / tau0;
    let dw = (2.0 * PI / span).min(20.0 * bw / nw as f64);
    let tmax = (PI / dw).min(0.5 * span);
    let spec = |d: f64| -> f64 {
        if sech {
            let ts = tau0 / 1.762_747_174_039_086;
            1.0 / (0.5 * PI * ts * d).cosh()
        } else {
            (-(tau0 * tau0) * d * d / (8.0 * ln2)).exp()
        }
    };
    let ds: Vec<f64> = (0..nw).map(|j| (j as f64 - nw as f64 / 2.0) * dw).collect();
    let mut er = vec![0.0; nw];
    let mut ei = vec![0.0; nw];
    let mut cr_ = vec![0.0; nw];
    let mut ci_ = vec![0.0; nw];
    let mut asum = 0.0;
    for p in &pts {
        asum += p.amp;
        for j in 0..nw {
            let d = ds[j];
            let ph = (p.phi0 - phi_c) + (p.gd - gd_c) * d + 0.5 * (p.gdd + chirp_in) * d * d + p.tod * d * d * d / 6.0;
            let s = p.amp * spec(d);
            er[j] += s * ph.cos();
            ei[j] += s * ph.sin();
        }
    }
    for j in 0..nw {
        let d = ds[j];
        let ph = 0.5 * (gdd_c + chirp_in) * d * d + tod_c * d * d * d / 6.0;
        let s = spec(d);
        cr_[j] = s * ph.cos();
        ci_[j] = s * ph.sin();
    }
    let ts: Vec<f64> = (0..nt).map(|m| -tmax + 2.0 * tmax * m as f64 / (nt - 1) as f64).collect();
    let dft = |re: &[f64], im: &[f64]| -> Vec<f64> {
        ts.iter().map(|&tt| {
            let (mut a, mut b) = (0.0, 0.0);
            for j in 0..nw {
                let (c, s) = ((ds[j] * tt).cos(), (ds[j] * tt).sin());
                // E(t) = Σ E(Δ) e^{−iΔt}
                a += re[j] * c + im[j] * s;
                b += im[j] * c - re[j] * s;
            }
            a * a + b * b
        }).collect()
    };
    let it = dft(&er, &ei);
    let ic = dft(&cr_, &ci_);
    // transform-limited peak with the same pupil amplitudes: (Σa · Σ_j S)²
    let s_sum: f64 = ds.iter().map(|&d| spec(d)).sum();
    let tl_peak = (asum * s_sum).powi(2);
    let pk = it.iter().cloned().fold(0.0, f64::max);
    let ic_pk = ic.iter().cloned().fold(0.0, f64::max).max(1e-300);
    let pupil: Vec<Value> = pts.iter().map(|p| json!({"px": p.px, "py": p.py, "pfd_fs": pfd_of(p), "gd_rel_fs": p.gd - gd_c, "gdd_fs2": p.gdd, "tod_fs3": p.tod, "amplitude": p.amp})).collect();
    Ok(json!({
        "wl": wl0, "omega0_rad_fs": w0, "n": n,
        "group_delay_fs": gd_c, "phase_delay_fs": phi_c / w0, "gdd_fs2": gdd_c, "tod_fs3": tod_c,
        "pulse_front_delay_fs": pfd, "pfd_range_fs": [lo, hi], "gdd_range_fs2": [glo, ghi],
        "pupil": pupil,
        "focus": {
            "t_fs": ts, "intensity": it.iter().map(|v| v / tl_peak).collect::<Vec<_>>(), "chief_intensity": ic.iter().map(|v| v / ic_pk).collect::<Vec<_>>(),
            "fwhm_fs": fwhm(&ts, &it), "chief_fwhm_fs": fwhm(&ts, &ic), "input_fwhm_fs": tau0, "peak_rel_transform_limited": pk / tl_peak,
            "gaussian_estimate_fs": tau_b
        }
    }))
}

/// Validation cases (group "Ultrafast pulses").
pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Ultrafast pulses (group delay, dispersion, pulse fronts)";
    let call = |r: Value| -> Value { serde_json::from_str(&crate::call(&r.to_string())).unwrap() };
    let row = |radius: Option<f64>, t: f64, m: Value, sd: Option<f64>, x: Value| -> Value {
        let mut r = json!({"name": "", "radius": radius, "conic": 0.0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "coating": {"name": "", "items": []}, "mirror": false});
        if let Value::Object(e) = x { for (k, v) in e { r[k] = v; } }
        r
    };
    let cat = |n: &str| json!({"Catalog": {"name": n}});
    // index derivatives of a catalog glass by central differences (independent of the ray tracer)
    let dn = |name: &str, wl: f64| -> (f64, f64, f64) {
        let m: Material = serde_json::from_value(json!({"Catalog": {"name": name}})).unwrap();
        let d = 1e-3;
        let (a, b, c) = (m.index(wl - d).re, m.index(wl).re, m.index(wl + d).re);
        (b, (c - a) / (2.0 * d), (c - 2.0 * b + a) / (d * d))
    };
    // PUL-1: GDD of a fused-silica window from d²n/dλ²
    {
        let p = json!({"name": "FS window", "ambient": cat("AIR"), "rows": [row(None, 10.0, cat("SIO2"), Some(10.0), json!({})), row(None, 20.0, cat("AIR"), Some(10.0), json!({})), row(None, 0.0, cat("AIR"), None, json!({}))]});
        let r = call(json!({"cmd": "pulse", "prescription": p, "wl": 0.8, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 1.0}, "n": 3, "pulse": {"fwhm_fs": 30.0}}));
        let (_, _, d2) = dn("SIO2", 0.8);
        let (_, _, a2) = dn("AIR", 0.8);
        // GDD = λ³/(2πc²) · d²n/dλ² · L (λ in µm, d²n/dλ² in µm⁻²: λ³ d²n/dλ² is dimensionless; ×L/(2πc²) with c in µm/fs)
        let c_um = C_MM_FS * 1e3;
        let lam = 0.8f64;
        let want = lam.powi(3) / (2.0 * PI * c_um * c_um) * (d2 * 10_000.0 + a2 * 20_000.0);
        rep.add("PUL-1", g, "10 mm fused-silica window (Malitson Sellmeier) plus 20 mm of air, 800 nm", "GDD = λ³/(2πc²)·(d²n/dλ²)·L from the index formula; about 36.2 fs²/mm for fused silica at 800 nm (e.g. Diels & Rudolph, Ultrashort Laser Pulse Phenomena, table 2.2)", "GDD (fs²)", want, r["gdd_fs2"].as_f64().unwrap_or(f64::NAN), 1e-3 * want.abs(),
            &format!("Ray-traced spectral phase (five frequencies, finite differences) against differentiating the index formula; TOD {:.1} fs³.", r["tod_fs3"].as_f64().unwrap_or(f64::NAN)));
    }
    // PUL-2: Gaussian pulse broadening
    {
        let p = json!({"name": "SF11 block", "ambient": cat("AIR"), "rows": [row(None, 100.0, cat("N-SF11"), Some(10.0), json!({})), row(None, 20.0, cat("AIR"), Some(10.0), json!({})), row(None, 0.0, cat("AIR"), None, json!({}))]});
        let r = call(json!({"cmd": "pulse", "prescription": p, "wl": 0.8, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 1.0}, "n": 3, "pulse": {"fwhm_fs": 100.0}}));
        let gdd = r["gdd_fs2"].as_f64().unwrap_or(f64::NAN);
        let tau = 100.0 * (1.0 + (4.0 * 2f64.ln() * gdd / 1e4).powi(2)).sqrt();
        let got = r["focus"]["chief_fwhm_fs"].as_f64().unwrap_or(f64::NAN);
        rep.add("PUL-2", g, "A 100 fs Gaussian pulse through 100 mm of N-SF11 at 800 nm", "τ = τ₀√(1 + (4 ln 2 · GDD/τ₀²)²) for a linearly chirped Gaussian (Diels & Rudolph §2.2); TOD changes it by < 0.1 %", "|τ/τ_formula − 1|", 0.0, (got / tau - 1.0).abs(), 1e-3, &format!("GDD {gdd:.0} fs², τ = {got:.2} fs (formula {tau:.2} fs)."));
    }
    // PUL-3: Bor's pulse-front delay of a singlet
    {
        let (n, dndl, _) = dn("N-BK7", 0.8);
        let r1 = 51.68;
        let p = json!({"name": "singlet", "ambient": cat("AIR"), "rows": [row(Some(r1), 2.0, cat("N-BK7"), Some(12.0), json!({})), row(None, 100.0, cat("AIR"), Some(12.0), json!({})), row(None, 0.0, cat("AIR"), None, json!({}))]});
        let fo = call(json!({"cmd": "first_order", "prescription": p, "wl": 0.8}));
        let f = fo["efl"].as_f64().unwrap_or(f64::NAN);
        let rho = 10.0;
        let want = rho * rho / (2.0 * C_MM_FS * f) * (-0.8 * dndl) / (n - 1.0);
        let r = call(json!({"cmd": "pulse", "prescription": p, "wl": 0.8, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": rho}, "n": 11, "pulse": {"fwhm_fs": 20.0}}));
        let edge = r["pupil"].as_array().unwrap().iter().filter(|q| (q["px"].as_f64().unwrap().abs() - 1.0).abs() < 1e-12 && q["py"].as_f64().unwrap() == 0.0).map(|q| q["pfd_fs"].as_f64().unwrap().abs()).fold(0.0, |a: f64, b| a.max(b));
        rep.add("PUL-3", g, "Plano-convex N-BK7 singlet (R = 51.68 mm, 2 mm thick, f ≈ 101 mm) at 800 nm: pulse-front delay at a pupil radius of 10 mm", "Bor's propagation-time difference ΔT = ρ²/(2cf) · (−λ dn/dλ)/(n − 1) for a thin lens: the pulse front at the rim leads the phase front by ΔT relative to the center (Bor, J. Mod. Opt. 35, 1907 (1988))", "|ΔT| (fs)", want, edge, 0.02 * want, "The 2 % tolerance covers the thin-lens approximation (the lens is 2 mm thick).");
    }
    // PUL-4: an achromatic (reflective) system
    {
        let p = json!({"name": "paraboloid", "ambient": json!({"Constant": {"n": 1.0, "k": 0.0}}), "rows": [row(Some(-200.0), -100.0, json!({"Constant": {"n": 0.13, "k": 3.3}}), Some(15.0), json!({"conic": -1.0, "mirror": true})), row(None, 0.0, json!({"Constant": {"n": 1.0, "k": 0.0}}), None, json!({}))]});
        let r = call(json!({"cmd": "pulse", "prescription": p, "wl": 0.8, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": 11, "pulse": {"fwhm_fs": 20.0}}));
        let f = &r["focus"];
        let dev = r["gdd_fs2"].as_f64().unwrap_or(f64::NAN).abs() + r["pulse_front_delay_fs"].as_f64().unwrap_or(f64::NAN) + (f["fwhm_fs"].as_f64().unwrap_or(f64::NAN) / 20.0 - 1.0).abs() + (1.0 - f["peak_rel_transform_limited"].as_f64().unwrap_or(f64::NAN)).abs();
        rep.add("PUL-4", g, "f/5 paraboloidal mirror (silver, dispersion-free in vacuum), 20 fs at 800 nm, focused", "No GDD, no pulse-front delay, and the focal pulse equals the input pulse (FWHM and peak) to the sampling", "|GDD| + PFD + |τ/τ₀ − 1| + |1 − peak|", 0.0, dev, 5e-3, "");
    }
}
