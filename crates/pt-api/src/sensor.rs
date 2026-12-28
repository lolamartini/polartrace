//! `sensor`: an image sensor behind the optics — pixel sampling, photon and
//! electron conversion, noise, quantization, and polarization cameras.
//!
//! **Input** (`input`): a sampled irradiance pattern `image` (row-major,
//! `nx` × `ny`, sample pitch `dx_um`, `dy_um`, e.g. the `image` of `image_sim`)
//! and/or its Stokes maps `stokes` [S0, S1, S2, S3]; `irradiance_w_m2` is the
//! irradiance of a sample of value 1, `wl` the wavelength (µm).
//!
//! **Pixels** (`sensor`): pitch `pixel_um` on a grid centered on the input,
//! square active area of side pitch·√`fill_factor`, integrated over
//! `subsample`² points with bilinear interpolation of the input (edge values
//! held). Photons per pixel N = v̄·E·A·t·λ/(hc), electrons
//! QE(λ)·N·(1 + PRNU) + dark·t + DSNU; shot noise Poisson (exact below a mean
//! of 30 e⁻, normal above), read noise normal, clipped to the full well;
//! DN = e/gain + offset, rounded and clipped to `bits` (0: no quantization).
//! Random numbers: mulberry32 seeded by `seed` (fixed-pattern noise from a
//! second stream), the same in both engines. `noise: false` gives the expected
//! values.
//!
//! **Polarization camera** (`polarizer`: `extinction_ratio`): a 2 × 2 mosaic of
//! wire-grid micro-polarizers at 90°, 45° / 135°, 0° (rows); a pixel at
//! analyzer angle θ receives ½[(q + r)S0 + (q − r)(S1 cos 2θ + S2 sin 2θ)] with
//! q = 1, r = 1/ER. Each 2 × 2 super-pixel is reconstructed as S0 = ΣI/(2(q + r)),
//! S1 = (I₀ − I₉₀)/(q − r), S2 = (I₄₅ − I₁₃₅)/(q − r), and DoLP, AoLP compared
//! with the input's.
use super::*;
use crate::tolerance::Rng;
use std::f64::consts::PI;

const H_PLANCK: f64 = 6.62607015e-34;
const C_LIGHT: f64 = 2.99792458e8;

fn normal(r: &mut Rng) -> f64 {
    let u1 = 1.0 - r.next();
    let u2 = r.next();
    (-2.0 * u1.ln()).sqrt() * (2.0 * PI * u2).cos()
}
fn poisson(r: &mut Rng, mean: f64) -> f64 {
    if mean <= 0.0 {
        return 0.0;
    }
    if mean < 30.0 {
        let l = (-mean).exp();
        let mut k = 0.0;
        let mut p = 1.0;
        loop {
            p *= r.next();
            if p <= l {
                return k;
            }
            k += 1.0;
        }
    }
    (mean + mean.sqrt() * normal(r)).round().max(0.0)
}

pub fn run(req: &Value) -> Result<Value, String> {
    let inp = &req["input"];
    let s = &req["sensor"];
    let nx = inp["nx"].as_u64().ok_or("input.nx is required")? as usize;
    let ny = inp["ny"].as_u64().unwrap_or(nx as u64) as usize;
    let dx = inp["dx_um"].as_f64().ok_or("input.dx_um is required")?;
    let dy = inp["dy_um"].as_f64().unwrap_or(dx);
    if nx < 2 || ny < 2 || !(dx > 0.0 && dy > 0.0) {
        return Err("the input needs at least 2 × 2 samples and a positive pitch".into());
    }
    let get = |v: &Value| -> Option<Vec<f64>> { v.as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(0.0)).collect()) };
    let image = get(&inp["image"]);
    let stokes: Option<Vec<Vec<f64>>> = inp["stokes"].as_array().map(|a| a.iter().filter_map(get).collect());
    for m in image.iter().chain(stokes.iter().flatten()) {
        if m.len() != nx * ny {
            return Err(format!("an input map has {} values, expected nx·ny = {}", m.len(), nx * ny));
        }
    }
    let pol = s["polarizer"].as_object().is_some();
    if pol && stokes.as_ref().map(|v| v.len() < 3).unwrap_or(true) {
        return Err("a polarization camera needs the input's Stokes maps (input.stokes)".into());
    }
    if !pol && image.is_none() && stokes.is_none() {
        return Err("input.image or input.stokes is required".into());
    }
    let e0 = inp["irradiance_w_m2"].as_f64().unwrap_or(1.0);
    let wl = inp["wl"].as_f64().unwrap_or(0.55);
    let p = s["pixel_um"].as_f64().unwrap_or(3.45);
    let ff = s["fill_factor"].as_f64().unwrap_or(1.0).clamp(1e-6, 1.0);
    let qe = match &s["qe"] {
        Value::Number(x) => x.as_f64().unwrap_or(0.7),
        Value::Array(a) => {
            let pts: Vec<(f64, f64)> = a.iter().filter_map(|q| Some((q[0].as_f64()?, q[1].as_f64()?))).collect();
            let xs: Vec<f64> = pts.iter().map(|q| q.0).collect();
            let ys: Vec<f64> = pts.iter().map(|q| q.1).collect();
            if xs.is_empty() { 0.7 } else { crate::colour::interp(&xs, &ys, wl) }
        }
        _ => 0.7,
    };
    let fw = s["full_well_e"].as_f64().unwrap_or(10_000.0);
    let rn = s["read_noise_e"].as_f64().unwrap_or(2.5);
    let dark = s["dark_e_per_s"].as_f64().unwrap_or(5.0);
    let t = s["exposure_s"].as_f64().unwrap_or(0.01);
    let bits = s["bits"].as_u64().unwrap_or(12) as u32;
    let gain = s["gain_e_per_dn"].as_f64().unwrap_or(if bits > 0 { fw / ((1u64 << bits) as f64) } else { 1.0 });
    let offset = s["offset_dn"].as_f64().unwrap_or(0.0);
    let prnu = s["prnu"].as_f64().unwrap_or(0.0);
    let dsnu = s["dsnu_e"].as_f64().unwrap_or(0.0);
    let noise = s["noise"].as_bool().unwrap_or(true);
    let sub = (s["subsample"].as_u64().unwrap_or(4) as usize).clamp(1, 32);
    let seed = s["seed"].as_u64().unwrap_or(1) as u32;
    let er = s["polarizer"]["extinction_ratio"].as_f64().unwrap_or(f64::INFINITY);
    let (q, r) = (1.0, if er.is_finite() && er > 0.0 { 1.0 / er } else { 0.0 });
    // sensor grid
    let nxs = (((nx - 1) as f64 * dx) / p).floor() as usize;
    let nys = (((ny - 1) as f64 * dy) / p).floor() as usize;
    let (nxs, nys) = (nxs.clamp(1, 2048), nys.clamp(1, 2048));
    let interp = |m: &[f64], x: f64, y: f64| -> f64 {
        let fx = (x / dx + (nx - 1) as f64 / 2.0).clamp(0.0, (nx - 1) as f64);
        let fy = (y / dy + (ny - 1) as f64 / 2.0).clamp(0.0, (ny - 1) as f64);
        let (i0, j0) = ((fx.floor() as usize).min(nx - 2), (fy.floor() as usize).min(ny - 2));
        let (tx, ty) = (fx - i0 as f64, fy - j0 as f64);
        let g = |i: usize, j: usize| m[j * nx + i];
        (1.0 - tx) * (1.0 - ty) * g(i0, j0) + tx * (1.0 - ty) * g(i0 + 1, j0) + (1.0 - tx) * ty * g(i0, j0 + 1) + tx * ty * g(i0 + 1, j0 + 1)
    };
    let a = p * ff.sqrt();
    let area_m2 = (a * 1e-6) * (a * 1e-6);
    let ph_per_value = e0 * area_m2 * t * (wl * 1e-6) / (H_PLANCK * C_LIGHT);
    let angle = |i: usize, j: usize| -> f64 { [[90.0f64, 45.0], [135.0, 0.0]][j % 2][i % 2].to_radians() };
    let mut fixed = Rng(seed ^ 0x9E37_79B9);
    let mut rng = Rng(seed);
    let maxdn = if bits > 0 { ((1u64 << bits) - 1) as f64 } else { f64::INFINITY };
    let npx = nxs * nys;
    let (mut dn, mut expect, mut truth) = (vec![0.0; npx], vec![0.0; npx], vec![[0.0f64; 3]; npx]);
    let mut saturated = 0usize;
    for j in 0..nys {
        for i in 0..nxs {
            let (xc, yc) = ((i as f64 - (nxs - 1) as f64 / 2.0) * p, (j as f64 - (nys - 1) as f64 / 2.0) * p);
            let (mut v, mut s0, mut s1, mut s2) = (0.0, 0.0, 0.0, 0.0);
            for sj in 0..sub {
                for si in 0..sub {
                    let (x, y) = (xc + ((si as f64 + 0.5) / sub as f64 - 0.5) * a, yc + ((sj as f64 + 0.5) / sub as f64 - 0.5) * a);
                    if let Some(st) = &stokes {
                        s0 += interp(&st[0], x, y);
                        s1 += interp(&st[1], x, y);
                        s2 += interp(&st[2], x, y);
                    }
                    if !pol {
                        v += match &image { Some(m) => interp(m, x, y), None => interp(&stokes.as_ref().unwrap()[0], x, y) };
                    }
                }
            }
            let ns = (sub * sub) as f64;
            let (s0, s1, s2) = (s0 / ns, s1 / ns, s2 / ns);
            let k = j * nxs + i;
            truth[k] = [s0, s1, s2];
            let val = if pol { let th = angle(i, j); 0.5 * ((q + r) * s0 + (q - r) * (s1 * (2.0 * th).cos() + s2 * (2.0 * th).sin())) } else { v / ns };
            let gk = if prnu > 0.0 { 1.0 + prnu * normal(&mut fixed) } else { 1.0 };
            let dk = if dsnu > 0.0 { dsnu * normal(&mut fixed) } else { 0.0 };
            let photo = qe * val.max(0.0) * ph_per_value * gk;
            let mean_e = (photo + dark * t + dk).max(0.0);
            expect[k] = mean_e;
            let e = if noise { poisson(&mut rng, mean_e) + rn * normal(&mut rng) } else { mean_e };
            let e = e.clamp(0.0, fw);
            if e >= fw {
                saturated += 1;
            }
            let mut d = e / gain + offset;
            if bits > 0 {
                d = d.round();
            }
            dn[k] = d.clamp(0.0, maxdn);
        }
    }
    let peak = expect.iter().cloned().fold(0.0, f64::max);
    let sig = (peak - dark * t).max(0.0);
    let snr = sig / (sig + dark * t + rn * rn + (gain * gain) / 12.0 * if bits > 0 { 1.0 } else { 0.0 }).sqrt().max(1e-300);
    let mean_dn = dn.iter().sum::<f64>() / npx as f64;
    let nyq = 1000.0 / (2.0 * p);
    let sinc = |x: f64| if x.abs() < 1e-12 { 1.0 } else { (PI * x).sin() / (PI * x) };
    let mut out = json!({"nx": nxs, "ny": nys, "pixel_um": p, "dn": dn, "electrons_expected": expect, "qe": qe,
        "photons_per_unit": ph_per_value, "mean_dn": mean_dn, "max_dn": dn.iter().cloned().fold(0.0, f64::max), "saturated_pixels": saturated,
        "peak_signal_e": sig, "snr_peak": snr, "dynamic_range_db": 20.0 * (fw / rn.max(1e-300)).log10(), "gain_e_per_dn": gain,
        "nyquist_per_mm": nyq, "pixel_mtf_nyquist": sinc(ff.sqrt() * 0.5).abs()});
    if pol {
        let (sx, sy) = (nxs / 2, nys / 2);
        let (mut dolp, mut aolp, mut t_dolp, mut t_aolp) = (vec![], vec![], vec![], vec![]);
        let (mut e2d, mut e2a, mut cnt) = (0.0, 0.0, 0usize);
        let s0max = truth.iter().map(|v| v[0]).fold(0.0, f64::max);
        for jj in 0..sy {
            for ii in 0..sx {
                let mut iv = [0.0f64; 4]; // 0, 45, 90, 135
                let mut tr = [0.0f64; 3];
                for (di, dj) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                    let (i, j) = (2 * ii + di, 2 * jj + dj);
                    let k = j * nxs + i;
                    let e = (dn[k] - offset) * gain - dark * t;
                    let th = angle(i, j).to_degrees().round() as i64;
                    let idx = match th { 0 => 0, 45 => 1, 90 => 2, _ => 3 };
                    iv[idx] = e;
                    for c in 0..3 {
                        tr[c] += 0.25 * truth[k][c];
                    }
                }
                let s0 = (iv[0] + iv[1] + iv[2] + iv[3]) / (2.0 * (q + r));
                let s1 = (iv[0] - iv[2]) / (q - r);
                let s2 = (iv[1] - iv[3]) / (q - r);
                let d = if s0 > 0.0 { (s1 * s1 + s2 * s2).sqrt() / s0 } else { 0.0 };
                let an = 0.5 * s2.atan2(s1);
                let td = if tr[0] > 0.0 { (tr[1] * tr[1] + tr[2] * tr[2]).sqrt() / tr[0] } else { 0.0 };
                let ta = 0.5 * tr[2].atan2(tr[1]);
                dolp.push(d);
                aolp.push(an.to_degrees());
                t_dolp.push(td);
                t_aolp.push(ta.to_degrees());
                if tr[0] > 0.05 * s0max {
                    e2d += (d - td).powi(2);
                    let mut da = an - ta;
                    da = (da + PI / 2.0).rem_euclid(PI) - PI / 2.0;
                    if td > 0.05 {
                        e2a += da.to_degrees().powi(2);
                    }
                    cnt += 1;
                }
            }
        }
        out["polarization"] = json!({"nx": sx, "ny": sy, "dolp": dolp, "aolp_deg": aolp, "true_dolp": t_dolp, "true_aolp_deg": t_aolp,
            "dolp_rms_error": if cnt > 0 { (e2d / cnt as f64).sqrt() } else { 0.0 }, "aolp_rms_error_deg": if cnt > 0 { (e2a / cnt as f64).sqrt() } else { 0.0 }, "extinction_ratio": er});
    }
    Ok(out)
}

/// Validation cases (group "Image sensors").
pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Image sensors (sampling, noise, polarization cameras)";
    let call = |r: Value| -> Value { serde_json::from_str(&crate::call(&r.to_string())).unwrap() };
    let n = 401usize;
    let flat = vec![1.0f64; n * n];
    let base = json!({"pixel_um": 4.0, "fill_factor": 0.8, "qe": 0.6, "full_well_e": 1e6, "read_noise_e": 3.0, "dark_e_per_s": 10.0, "exposure_s": 0.01, "bits": 0, "gain_e_per_dn": 1.0, "noise": false});
    let with = |b: &Value, extra: Value| { let mut o = b.clone(); if let Value::Object(e) = extra { for (k, v) in e { o[k] = v; } } o };
    // SEN-1
    {
        let r = call(json!({"cmd": "sensor", "input": {"nx": n, "ny": n, "dx_um": 1.0, "image": flat, "irradiance_w_m2": 0.01, "wl": 0.55}, "sensor": base}));
        let want = 0.6 * 0.01 * (4e-6f64).powi(2) * 0.8 * 0.01 * 0.55e-6 / (H_PLANCK * C_LIGHT) + 10.0 * 0.01;
        let got = r["electrons_expected"][0].as_f64().unwrap_or(f64::NAN);
        rep.add("SEN-1", g, "Uniform 0.01 W/m² at 550 nm on 4 µm pixels (80 % fill), QE 0.6, 10 ms, dark current 10 e⁻/s", "Photo-electrons QE·E·A·t·λ/(hc) + dark·t", "electrons", want, got, 1e-9 * want, "");
    }
    // SEN-2 photon transfer
    {
        let r = call(json!({"cmd": "sensor", "input": {"nx": n, "ny": n, "dx_um": 1.0, "image": flat, "irradiance_w_m2": 0.01, "wl": 0.55}, "sensor": with(&base, json!({"noise": true, "seed": 7}))}));
        let d: Vec<f64> = r["dn"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
        let m = d.iter().sum::<f64>() / d.len() as f64;
        let v = d.iter().map(|x| (x - m).powi(2)).sum::<f64>() / (d.len() - 1) as f64;
        let mean_e = r["electrons_expected"][0].as_f64().unwrap();
        let want = mean_e + 9.0;
        let sig = want * (2.0 / d.len() as f64).sqrt();
        rep.add("SEN-2", g, "Photon-transfer test: a flat field on 10 000 pixels with shot and read noise (3 e⁻), 1 e⁻/DN", "Variance = mean signal (Poisson shot noise, dark included) + read noise² (Janesick, Photon Transfer, 2007); within 4 standard errors of a sample variance", "variance (e⁻²)", want, v, 4.0 * sig, &format!("Mean {m:.1} e⁻ (expected {mean_e:.1})."));
    }
    // SEN-3 pixel MTF
    {
        let (nn, dx, per) = (801usize, 0.25f64, 10.0f64);
        let mut sine = vec![0.0f64; nn * nn];
        for j in 0..nn {
            for i in 0..nn {
                let x = (i as f64 - (nn - 1) as f64 / 2.0) * dx;
                sine[j * nn + i] = 1.0 + 0.5 * (2.0 * PI * x / per).cos();
            }
        }
        let sinc = |x: f64| if x.abs() < 1e-12 { 1.0 } else { (PI * x).sin() / (PI * x) };
        let mut worst = 0.0f64;
        for ff in [1.0f64, 0.25] {
            let r = call(json!({"cmd": "sensor", "input": {"nx": nn, "ny": nn, "dx_um": dx, "image": sine, "irradiance_w_m2": 0.01, "wl": 0.55}, "sensor": with(&base, json!({"pixel_um": 2.5, "fill_factor": ff, "subsample": 16, "dark_e_per_s": 0.0}))}));
            let (nx, ny) = (r["nx"].as_u64().unwrap() as usize, r["ny"].as_u64().unwrap() as usize);
            let row: Vec<f64> = (0..nx).map(|i| r["dn"][(ny / 2) * nx + i].as_f64().unwrap()).collect();
            let m = row.iter().sum::<f64>() / nx as f64;
            let (mut cr, mut ci) = (0.0, 0.0);
            for (i, v) in row.iter().enumerate() {
                let x = (i as f64 - (nx - 1) as f64 / 2.0) * 2.5;
                cr += (v - m) * (2.0 * PI * x / per).cos();
                ci += (v - m) * (2.0 * PI * x / per).sin();
            }
            let modu = 2.0 * (cr * cr + ci * ci).sqrt() / nx as f64 / m / 0.5;
            let want = sinc(2.5 * ff.sqrt() / per) * sinc(dx / per).powi(2);
            worst = worst.max((modu - want).abs());
        }
        rep.add("SEN-3", g, "A sinusoidal irradiance (period 10 µm, modulation 0.5) on 2.5 µm pixels with 100 % and 25 % fill factor", "Pixel aperture MTF sinc(a·f) for a square active area of side a (Boreman, Modulation Transfer Function in Optical and Electro-Optical Systems, §2.1), times sinc²(Δx·f) for the bilinear interpolation of the input samples", "max |Δmodulation|", 0.0, worst, 2e-3, "");
    }
    // SEN-4 polarization camera
    {
        let mut worst = 0.0f64;
        for (d, a, er) in [(1.0, 30.0, None), (0.3, -60.0, Some(100.0)), (0.75, 85.0, Some(20.0))] {
            let (c2, s2) = ((2.0 * a * PI / 180.0f64).cos(), (2.0 * a * PI / 180.0f64).sin());
            let st = vec![vec![1.0; n * n], vec![d * c2; n * n], vec![d * s2; n * n], vec![0.0; n * n]];
            let mut sen = base.clone();
            sen["polarizer"] = match er { Some(e) => json!({"extinction_ratio": e}), None => json!({}) };
            let r = call(json!({"cmd": "sensor", "input": {"nx": n, "ny": n, "dx_um": 1.0, "stokes": st, "irradiance_w_m2": 0.01, "wl": 0.55}, "sensor": sen}));
            let p = &r["polarization"];
            worst = worst.max((p["dolp"][3].as_f64().unwrap_or(f64::NAN) - d).abs()).max((p["aolp_deg"][3].as_f64().unwrap_or(f64::NAN) - a).abs() / 100.0).max(p["dolp_rms_error"].as_f64().unwrap_or(f64::NAN));
        }
        rep.add("SEN-4", g, "Division-of-focal-plane polarization camera (0/45/90/135° micro-polarizers in 2 × 2 super-pixels), uniform light of DoLP 1, 0.3, 0.75 at AoLP 30°, −60°, 85°, extinction ratio ∞, 100, 20, noise off", "Stokes reconstruction S1 = (I₀ − I₉₀)/(q − r), S2 = (I₄₅ − I₁₃₅)/(q − r), S0 = ΣI/(2(q + r)) recovers the input exactly when the extinction ratio is known (Tyo et al., Appl. Opt. 45, 5453 (2006))", "max |ΔDoLP|, |ΔAoLP|/100°", 0.0, worst, 1e-12, "");
    }
}
