//! Inverse illumination design (`illum_design`): a rotationally symmetric
//! freeform lens or reflector that turns a point source's intensity I(θ) into
//! a prescribed irradiance E(ρ) on a target plane.
//!
//! Energy mapping: the source flux inside the cone θ, G(θ) ∝ ∫ I sin θ dθ,
//! equals the target flux inside the circle ρ, F(ρ) ∝ ∫ E ρ dρ, so ray θ is sent
//! to ρ(θ) = F⁻¹(G(θ)) (or F⁻¹(1 − G) for a crossed mapping). The surface, in
//! polar form r(θ) about the source, then follows from the vector law of
//! refraction or reflection, N ∝ m·e_r − u_out (m = n for a lens whose inner
//! face is a sphere about the source, 1 for a mirror):
//! dr/dθ = r (u_out·e_θ) / (m − u_out·e_r), integrated by RK4 from the vertex.
//! The profile is fitted by least squares (QR) with a paraboloid base (conic
//! −1) plus even-asphere terms ρ⁴…, giving an ordinary row; the fit
//! error is reported. Optionally the design is verified by Monte Carlo
//! (nsc_trace) and the radial irradiance returned.
//!
//! Mirrors are aluminium (n = 0.958 + 6.69i) unless `mirror_material` is given.
//!
//! Geometry: lens — source at z = −r_i, inner sphere (radius −r_i) at z = 0,
//! outer vertex at z = r₀ − r_i, target at z = D − r_i (D from the source).
//! Reflector — source at z = −s in front of the mirror vertex (z = 0), light
//! sent back past the source to the target at z = −s − D.
use super::*;

fn trap_cum(x: &[f64], y: &[f64]) -> Vec<f64> {
    let mut c = vec![0.0; x.len()];
    for i in 1..x.len() {
        c[i] = c[i - 1] + 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]);
    }
    c
}
/// Inverse of a non-decreasing table c(x) at value v (linear).
fn inv(x: &[f64], c: &[f64], v: f64) -> f64 {
    if v <= c[0] {
        return x[0];
    }
    let n = c.len();
    if v >= c[n - 1] {
        return x[n - 1];
    }
    let (mut lo, mut hi) = (0usize, n - 1);
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        if c[mid] <= v {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let d = c[hi] - c[lo];
    if d <= 0.0 { x[lo] } else { x[lo] + (x[hi] - x[lo]) * (v - c[lo]) / d }
}

/// Least squares by modified Gram–Schmidt QR: minimise |A b − y| (A row-major, m × k).
pub(crate) fn lstsq(a: &[Vec<f64>], y: &[f64]) -> Vec<f64> {
    let (m, k) = (a.len(), a[0].len());
    let mut q: Vec<Vec<f64>> = (0..k).map(|j| (0..m).map(|i| a[i][j]).collect()).collect();
    let mut r = vec![vec![0.0; k]; k];
    for j in 0..k {
        for p in 0..j {
            let d: f64 = (0..m).map(|i| q[p][i] * q[j][i]).sum();
            r[p][j] = d;
            for i in 0..m {
                q[j][i] -= d * q[p][i];
            }
        }
        let nrm = (0..m).map(|i| q[j][i] * q[j][i]).sum::<f64>().sqrt();
        r[j][j] = nrm;
        if nrm > 0.0 {
            for i in 0..m {
                q[j][i] /= nrm;
            }
        }
    }
    let qty: Vec<f64> = (0..k).map(|j| (0..m).map(|i| q[j][i] * y[i]).sum()).collect();
    let mut b = vec![0.0; k];
    for j in (0..k).rev() {
        let mut s = qty[j];
        for p in j + 1..k {
            s -= r[j][p] * b[p];
        }
        b[j] = if r[j][j] != 0.0 { s / r[j][j] } else { 0.0 };
    }
    b
}

pub fn run(req: &Value) -> Result<Value, String> {
    let kind = req["kind"].as_str().unwrap_or("lens");
    if kind != "lens" && kind != "reflector" {
        return Err(format!("unknown design kind '{kind}' (lens, reflector)"));
    }
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let deg = std::f64::consts::PI / 180.0;
    let t0 = req["min_angle_deg"].as_f64().unwrap_or(0.0).max(0.0) * deg;
    let t1 = req["max_angle_deg"].as_f64().unwrap_or(if kind == "lens" { 60.0 } else { 110.0 }) * deg;
    if !(t1 > t0) || (kind == "lens" && t1 >= 89.0 * deg) || t1 >= 179.0 * deg {
        return Err("collection angles: min < max, max below 89° for a lens and 179° for a reflector".into());
    }
    let tg = &req["target"];
    let dist = tg["distance_mm"].as_f64().unwrap_or(500.0);
    let rt = tg["radius_mm"].as_f64().unwrap_or(100.0);
    if !(dist > 0.0 && rt > 0.0) {
        return Err("target: distance_mm and radius_mm must be positive".into());
    }
    let profile = tg["profile"].as_str().unwrap_or("uniform");
    let n_tab = 2001usize;
    // target E(ρ)
    let rho: Vec<f64> = (0..n_tab).map(|i| rt * i as f64 / (n_tab - 1) as f64).collect();
    let sigma = tg["sigma_mm"].as_f64().unwrap_or(rt / 2.0);
    let inner = tg["inner_mm"].as_f64().unwrap_or(0.5 * rt);
    // keep only complete [r, value] pairs, so the two columns stay the same length
    let user: Option<(Vec<f64>, Vec<f64>)> = tg["radial"].as_array().map(|a| a.iter().filter_map(|p| Some((p[0].as_f64()?, p[1].as_f64()?))).unzip());
    let e: Vec<f64> = rho.iter().map(|&p| match profile {
        "uniform" => 1.0,
        "gaussian" => (-(p * p) / (2.0 * sigma * sigma)).exp(),
        "ring" => if p >= inner { 1.0 } else { 0.0 },
        "radial" => user.as_ref().map(|(x, y)| colour::interp(x, y, p).max(0.0)).unwrap_or(1.0),
        _ => f64::NAN,
    }).collect();
    if e.iter().any(|v| v.is_nan()) {
        return Err(format!("unknown target profile '{profile}' (uniform, gaussian, ring, radial)"));
    }
    let fe = trap_cum(&rho, &rho.iter().zip(&e).map(|(p, v)| p * v).collect::<Vec<_>>());
    if !(fe[n_tab - 1] > 0.0) {
        return Err("the target profile carries no flux".into());
    }
    // source I(θ)
    let src = &req["source"];
    let law = src["intensity"].as_str().unwrap_or("lambertian");
    let lum_avg: Option<(Vec<f64>, Vec<f64>)> = match src.get("luminaire").filter(|v| v.is_object()) {
        Some(l) => {
            let v: Vec<f64> = l["v_deg"].as_array().ok_or("luminaire: missing v_deg")?.iter().map(|x| x.as_f64().unwrap_or(0.0)).collect();
            let rows = l["candela"].as_array().ok_or("luminaire: missing candela")?;
            let avg: Vec<f64> = (0..v.len()).map(|j| rows.iter().map(|r| r[j].as_f64().unwrap_or(0.0)).sum::<f64>() / rows.len().max(1) as f64).collect();
            Some((v, avg))
        }
        None => None,
    };
    let th: Vec<f64> = (0..n_tab).map(|i| t0 + (t1 - t0) * i as f64 / (n_tab - 1) as f64).collect();
    let iof = |t: f64| -> f64 {
        match &lum_avg {
            Some((v, a)) => colour::interp(v, a, t / deg).max(0.0),
            None => if law == "isotropic" { 1.0 } else { t.cos().max(0.0) },
        }
    };
    let gs = trap_cum(&th, &th.iter().map(|&t| iof(t) * t.sin()).collect::<Vec<_>>());
    let gtot = gs[n_tab - 1];
    if !(gtot > 0.0) {
        return Err("the source emits nothing into the collection angles".into());
    }
    let crossed = req["mapping"].as_str() == Some("crossed");
    let target_rho = |t: f64| -> f64 {
        let g = colour::interp(&th, &gs, t) / gtot;
        let gg = if crossed { 1.0 - g } else { g };
        inv(&rho, &fe, gg * fe[n_tab - 1])
    };
    let n_glass = match req.get("material").filter(|v| !v.is_null()) {
        Some(m) => serde_json::from_value::<Material>(m.clone()).map_err(|e| format!("bad material: {e}"))?.index(wl).re,
        None => 1.5,
    };
    let (m, src_z, tgt_z, r0) = if kind == "lens" {
        let ri = req["inner_radius_mm"].as_f64().unwrap_or(5.0);
        let r0 = req["vertex_mm"].as_f64().unwrap_or(2.0 * ri);
        if !(ri > 0.0 && r0 > ri && dist > r0) {
            return Err("lens: need 0 < inner_radius_mm < vertex_mm < target distance".into());
        }
        (n_glass, -ri, dist - ri, r0)
    } else {
        let s = req["vertex_mm"].as_f64().unwrap_or(10.0);
        if !(s > 0.0) {
            return Err("reflector: vertex_mm (source to mirror vertex) must be positive".into());
        }
        (1.0, -s, -s - dist, s)
    };
    // RK4 on r(θ)
    let steps = (req["steps"].as_u64().unwrap_or(2000) as usize).clamp(100, 20000);
    let deriv = |t: f64, r: f64| -> f64 {
        let (st, ct) = (t.sin(), t.cos());
        let (pr, pz) = (r * st, src_z + r * ct);
        let tr = target_rho(t);
        let (ux, uz) = (tr - pr, tgt_z - pz);
        let un = ux.hypot(uz);
        let (ux, uz) = (ux / un, uz / un);
        let ue = ux * ct - uz * st; // u·e_θ, e_θ = (cos θ, −sin θ)
        let ur = ux * st + uz * ct; // u·e_r
        r * ue / (m - ur)
    };
    let mut t = t0;
    let mut r = r0;
    let h = (t1 - t0) / steps as f64;
    let mut pts: Vec<(f64, f64, f64, f64)> = vec![(t, r, r * t.sin(), src_z + r * t.cos())];
    for _ in 0..steps {
        let k1 = deriv(t, r);
        let k2 = deriv(t + 0.5 * h, r + 0.5 * h * k1);
        let k3 = deriv(t + 0.5 * h, r + 0.5 * h * k2);
        let k4 = deriv(t + h, r + h * k3);
        r += h / 6.0 * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
        t += h;
        if !(r.is_finite() && r > 0.0) {
            return Err("the surface could not be integrated (the mapping asks for a turning surface): try a smaller collection angle or a larger target distance".into());
        }
        pts.push((t, r, r * t.sin(), src_z + r * t.cos()));
    }
    // the profile must be a function of ρ (monotonic) for a sag surface
    if pts.windows(2).any(|w| w[1].2 <= w[0].2) {
        return Err("the surface folds back (ρ not increasing): reduce the collection angle".into());
    }
    let vz = pts[0].3;
    let rmax = pts.last().unwrap().2;
    let prof: Vec<(f64, f64)> = pts.iter().map(|p| (p.2, p.3 - vz)).collect();
    // paraboloid base (conic −1: sag = ρ²·c/2, real at any height) plus even-asphere terms, all linear: one QR fit
    let terms = (req["terms"].as_u64().unwrap_or(8) as usize).clamp(1, 12);
    let sub: Vec<&(f64, f64)> = prof.iter().step_by((prof.len() / 400).max(1)).collect();
    let a: Vec<Vec<f64>> = sub.iter().map(|p| { let u = p.0 / rmax; (0..=terms).map(|i| u.powi(2 * i as i32 + 2)).collect() }).collect();
    let y: Vec<f64> = sub.iter().map(|p| p.1).collect();
    let beta = lstsq(&a, &y);
    let c = 2.0 * beta[0] / (rmax * rmax);
    let asph: Vec<f64> = beta[1..].iter().enumerate().map(|(i, b)| b / rmax.powi(2 * i as i32 + 4)).collect();
    let fit = |p: f64| 0.5 * c * p * p + asph.iter().enumerate().map(|(i, a)| a * p.powi(2 * i as i32 + 4)).sum::<f64>();
    let (mut ss, mut mx) = (0.0, 0.0f64);
    for p in &prof {
        let d = fit(p.0) - p.1;
        ss += d * d;
        mx = mx.max(d.abs());
    }
    let rms = (ss / prof.len() as f64).sqrt();
    let radius = if c == 0.0 { Value::Null } else { json!(1.0 / c) };
    let conic = if c == 0.0 { 0.0 } else { -1.0 };
    let sd = rmax * 1.02;
    let mat = req.get("material").filter(|v| !v.is_null()).cloned().unwrap_or(json!({"Constant": {"n": 1.5, "k": 0.0}}));
    let air = json!({"Constant": {"n": 1.0, "k": 0.0}});
    let rows = if kind == "lens" {
        let ri = -src_z;
        let inner_sd = (ri * t1.sin() * 1.02).min(ri * 0.999);
        vec![
            json!({"name": "Inner face (sphere about the source)", "radius": -ri, "thickness": r0 - ri, "material": mat, "semi_diameter": inner_sd}),
            json!({"name": "Freeform outer face", "radius": radius, "conic": conic, "asphere": asph, "thickness": dist - r0, "material": air, "semi_diameter": sd}),
            json!({"name": "Target", "radius": null, "thickness": 0.0, "material": air, "semi_diameter": rt * 1.3}),
        ]
    } else {
        vec![
            json!({"name": "Freeform reflector", "radius": radius, "conic": conic, "asphere": asph, "thickness": -(-src_z + dist), "material": req.get("mirror_material").filter(|v| !v.is_null()).cloned().unwrap_or(json!({"Constant": {"n": 0.958, "k": 6.69}})), "semi_diameter": sd, "mirror": true}),
            json!({"name": "Target", "radius": null, "thickness": 0.0, "material": air, "semi_diameter": rt * 1.3}),
        ]
    };
    let prescription = json!({"name": format!("Illumination {kind}: {profile} target"), "ambient": air, "rows": rows});
    let mut source = json!({"position": [0.0, 0.0, src_z], "direction": [0.0, 0.0, 1.0], "power": 1.0});
    match &lum_avg {
        Some(_) => {
            source["kind"] = json!("luminaire");
            source["luminaire"] = src["luminaire"].clone();
        }
        None if law == "isotropic" => {
            source["kind"] = json!("point");
            source["cone_deg"] = json!(t1 / deg);
        }
        None => {
            source["kind"] = json!("lambertian");
            source["radius"] = json!(1e-4);
            source["cone_deg"] = json!(t1 / deg);
        }
    }
    let det_row = rows.len() - 1;
    let mut out = json!({"kind": kind, "profile": prof.iter().step_by((prof.len() / 200).max(1)).map(|p| json!([p.0, p.1])).collect::<Vec<_>>(),
        "surface": {"radius": radius, "conic": conic, "asphere": asph, "semi_diameter": sd}, "fit_rms_mm": rms, "fit_max_mm": mx, "n": n_glass,
        "collected_fraction": match (&lum_avg, law) { (Some(_), _) => Value::Null, (None, "isotropic") => json!((t0.cos() - t1.cos()) / 2.0), _ => json!(t1.min(std::f64::consts::FRAC_PI_2).sin().powi(2) - t0.sin().powi(2)) },
        "prescription": prescription, "source": source, "detector_row": det_row});
    let vr = req["verify_rays"].as_u64().unwrap_or(0) as usize;
    if vr > 0 {
        let nb = 20usize;
        let mut s2 = out["source"].clone();
        s2["rays"] = json!(vr.min(500000));
        s2["wavelengths"] = json!([[wl, 1.0]]);
        let nx = 200;
        let o = crate::run_value(&json!({"cmd": "nsc_trace", "prescription": out["prescription"], "wl": wl, "seed": req["seed"].as_u64().unwrap_or(1), "paths": 0, "sources": [s2],
            "detectors": [{"row": det_row, "nx": nx, "half_x": rt * 1.3, "half_y": rt * 1.3}]}))?;
        if let Some(er) = o["error"].as_str() {
            return Err(er.to_string());
        }
        let d = &o["detectors"][0];
        let irr: Vec<f64> = d["irradiance"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap_or(0.0)).collect();
        let hw = rt * 1.3;
        let px = 2.0 * hw / nx as f64;
        let (mut sum, mut area) = (vec![0.0; nb], vec![0.0; nb]);
        let mut inside = 0.0;
        for j in 0..nx {
            for i in 0..nx {
                let (x, yy) = (-hw + (i as f64 + 0.5) * px, -hw + (j as f64 + 0.5) * px);
                let rr = x.hypot(yy);
                let v = irr[j * nx + i];
                if rr < rt {
                    inside += v * px * px;
                }
                let b = (rr / (1.3 * rt) * nb as f64).floor() as usize;
                if b < nb {
                    sum[b] += v * px * px;
                    area[b] += px * px;
                }
            }
        }
        let radial: Vec<Value> = (0..nb).map(|b| json!([(b as f64 + 0.5) * 1.3 * rt / nb as f64, if area[b] > 0.0 { sum[b] / area[b] } else { 0.0 }])).collect();
        let det_pw = d["power"].as_f64().unwrap_or(0.0);
        // uniformity over the inner 80 % of the target (ring targets: over the ring)
        let vals: Vec<f64> = (0..nb).filter(|&b| { let rc = (b as f64 + 0.5) * 1.3 * rt / nb as f64; rc < 0.8 * rt && (profile != "ring" || rc > inner * 1.1) }).map(|b| if area[b] > 0.0 { sum[b] / area[b] } else { 0.0 }).collect();
        let mean = vals.iter().sum::<f64>() / vals.len().max(1) as f64;
        let sd2 = (vals.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / vals.len().max(1) as f64).sqrt();
        out["verify"] = json!({"rays": vr.min(500000), "detected": det_pw, "inside_target": inside, "radial": radial, "uniformity_cv": if mean > 0.0 { sd2 / mean } else { f64::NAN }, "target_mean": mean});
    }
    Ok(out)
}
