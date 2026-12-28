//! STOP (structural–thermal–optical performance) analysis.
//!
//! **`fit_deformation`**: surface displacements from a structural or thermal
//! FEA (`nodes`: [[x, y, dz], …] in mm, local surface coordinates, dz along the
//! surface normal ≈ local z) are fitted with Fringe (or `set: "standard"`)
//! Zernike terms over `norm_radius` (default the largest node radius) by least
//! squares (modified Gram–Schmidt QR). `remove` lists terms to drop as
//! rigid-body motion or refocus — `piston`, `tilt`, `power` (default piston and
//! tilt); they are fitted and reported but left out of `zernike`. Output: the
//! coefficients (mm), the removed ones, the RMS and PV of the data, of the fit
//! and of the residual.
//!
//! **`stop_analysis`**: load cases applied to the nominal design. A case has
//! `rows`: [{`row`, `zernike`, `norm_radius`, `set`, `decenter` [dx, dy],
//! `tilt` [tx, ty] (deg), `dz` (mm along the axis, the following surfaces stay
//! put)}] and optionally `temperature_c` (uniform soak, glass dn/dT and
//! expansion from the thermal model). For the nominal design and every case:
//! per field the RMS spot radius and centroid on the image surface (µm), the
//! boresight shift of the centroid relative to nominal (µm), the best-focus
//! shift and RMS at best focus, and the RMS wavefront error and Strehl ratio of
//! the first field (waves, from the Jones pupil).
use super::*;
use pt_core::freeform::zernike_sag;

fn call(r: &Value) -> Result<Value, String> {
    let v: Value = serde_json::from_str(&crate::call(&r.to_string())).map_err(|e| e.to_string())?;
    if let Some(e) = v["error"].as_str() {
        return Err(e.to_string());
    }
    Ok(v)
}

/// Zernike term value at (x, y) (single coefficient).
fn zterm(j: usize, norm: f64, standard: bool, x: f64, y: f64) -> f64 {
    let mut c = vec![0.0; j + 1];
    c[j] = 1.0;
    zernike_sag(&c, norm, standard, x, y).0
}

pub fn run_fit(req: &Value) -> Result<Value, String> {
    let nodes: Vec<[f64; 3]> = req["nodes"].as_array().ok_or("nodes: [[x, y, dz], …] is required")?.iter().filter_map(|n| Some([n[0].as_f64()?, n[1].as_f64()?, n[2].as_f64()?])).collect();
    let standard = req["set"].as_str() == Some("standard");
    let terms = (req["terms"].as_u64().unwrap_or(37) as usize).clamp(1, if standard { 45 } else { 37 });
    if nodes.len() < terms {
        return Err(format!("{} nodes cannot determine {} Zernike terms", nodes.len(), terms));
    }
    let norm = req["norm_radius"].as_f64().filter(|r| *r > 0.0).unwrap_or_else(|| nodes.iter().map(|n| n[0].hypot(n[1])).fold(0.0, f64::max).max(1e-9));
    let remove: Vec<String> = req["remove"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()).unwrap_or_else(|| vec!["piston".into(), "tilt".into()]);
    // indices (0-based) of the rigid-body / focus terms in either ordering
    // piston, tilts and defocus are terms 1, 2–3 and 4 in both the Fringe and the Noll ordering
    let (piston, tilt, power): (Vec<usize>, Vec<usize>, Vec<usize>) = (vec![0], vec![1, 2], vec![3]);
    let mut drop = vec![];
    for r in &remove {
        match r.as_str() {
            "piston" => drop.extend(&piston),
            "tilt" => drop.extend(&tilt),
            "power" => drop.extend(&power),
            k => return Err(format!("unknown term to remove '{k}' (piston, tilt, power)")),
        }
    }
    let a: Vec<Vec<f64>> = nodes.iter().map(|n| (0..terms).map(|j| zterm(j, norm, standard, n[0], n[1])).collect()).collect();
    let y: Vec<f64> = nodes.iter().map(|n| n[2]).collect();
    let c = crate::illum::lstsq(&a, &y);
    let stats = |v: &[f64]| { let m = v.iter().sum::<f64>() / v.len() as f64; let rms = (v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / v.len() as f64).sqrt(); let (lo, hi) = v.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |s, &x| (s.0.min(x), s.1.max(x))); (rms, hi - lo) };
    let fit: Vec<f64> = a.iter().map(|row| row.iter().zip(&c).map(|(p, q)| p * q).sum()).collect();
    let kept: Vec<f64> = (0..terms).map(|j| if drop.contains(&j) { 0.0 } else { c[j] }).collect();
    let fit_kept: Vec<f64> = a.iter().map(|row| row.iter().zip(&kept).map(|(p, q)| p * q).sum()).collect();
    let resid: Vec<f64> = y.iter().zip(&fit).map(|(p, q)| p - q).collect();
    let (d_rms, d_pv) = stats(&y);
    let (k_rms, k_pv) = stats(&fit_kept);
    let (r_rms, r_pv) = stats(&resid);
    Ok(json!({"zernike": kept, "all": c, "removed": drop.iter().map(|j| json!({"term": j + 1, "value": c[*j]})).collect::<Vec<_>>(),
        "norm_radius": norm, "set": if standard { "standard" } else { "fringe" }, "nodes": nodes.len(),
        "data_rms": d_rms, "data_pv": d_pv, "surface_rms": k_rms, "surface_pv": k_pv, "residual_rms": r_rms, "residual_pv": r_pv}))
}

/// Apply one load case to a prescription (JSON).
pub fn apply_case(p: &Value, case: &Value) -> Result<Value, String> {
    let mut p = p.clone();
    let nrows = p["rows"].as_array().map(|a| a.len()).unwrap_or(0);
    if let Some(mods) = case["rows"].as_array() {
        for m in mods {
            let i = m["row"].as_u64().ok_or("every case row needs its row index")? as usize;
            if i >= nrows {
                return Err(format!("load case refers to row {} but the design has {nrows}", i + 1));
            }
            if let Some(z) = m["zernike"].as_array() {
                let mut d = json!({"zernike": z});
                if let Some(r) = m["norm_radius"].as_f64() { d["norm_radius"] = json!(r); }
                if let Some(s) = m["set"].as_str() { d["set"] = json!(s); }
                p["rows"][i]["deformation"] = d;
            }
            for (k, key) in [(0usize, "decenter"), (1, "tilt")] {
                if let Some(v) = m[key].as_array() {
                    let mut cur: Vec<f64> = p["rows"][i][key].as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(0.0)).collect()).unwrap_or_default();
                    let want = if k == 0 { 2 } else { 3 };
                    cur.resize(want, 0.0);
                    for (j, x) in v.iter().enumerate().take(want) {
                        cur[j] += x.as_f64().unwrap_or(0.0);
                    }
                    p["rows"][i][key] = json!(cur);
                }
            }
            if let Some(dz) = m["dz"].as_f64() {
                if i > 0 {
                    let t = p["rows"][i - 1]["thickness"].as_f64().unwrap_or(0.0);
                    p["rows"][i - 1]["thickness"] = json!(t + dz);
                } else {
                    return Err("dz on the first row would move the object space: decenter/tilt it or shift the source instead".into());
                }
                let t = p["rows"][i]["thickness"].as_f64().unwrap_or(0.0);
                p["rows"][i]["thickness"] = json!(t - dz);
            }
        }
    }
    if let Some(t) = case["temperature_c"].as_f64() {
        let mut th = p["thermal"].clone();
        if !th.is_object() {
            th = json!({"reference_c": 20.0, "mount_cte": 23.6e-6});
        }
        th["temperature_c"] = json!(t);
        p["thermal"] = th;
    }
    Ok(p)
}

fn metrics(req: &Value, p: &Value) -> Result<Value, String> {
    let mut sp = json!({"cmd": "spots", "prescription": p, "wl": req["wl"], "source": req["source"]});
    if !req["wavelengths"].is_null() { sp["wavelengths"] = req["wavelengths"].clone(); }
    let s = call(&sp)?;
    let mut jp = json!({"cmd": "jones_pupil", "prescription": p, "wl": req["wl"], "source": req["source"], "n": req["pupil_n"].as_u64().unwrap_or(21)});
    if !req["polarization"].is_null() { jp["polarization"] = req["polarization"].clone(); }
    let j = call(&jp)?;
    let fields: Vec<Value> = s["fields"].as_array().cloned().unwrap_or_default().iter().map(|f| json!({"field": f["field"], "rms_um": f["rms"].as_f64().map(|x| x * 1000.0), "centroid_um": [f["centroid"][0].as_f64().map(|x| x * 1000.0), f["centroid"][1].as_f64().map(|x| x * 1000.0)], "through": f["through"]})).collect();
    Ok(json!({"fields": fields, "focus_shift_mm": s["focus_shift"], "rms_at_best_um": s["rms_at_best"].as_f64().map(|x| x * 1000.0), "wavefront_rms_waves": j["rms_waves"], "wavefront_pv_waves": j["pv_waves"], "strehl": j["strehl"]}))
}

pub fn run(req: &Value) -> Result<Value, String> {
    let p = req["prescription"].clone();
    let nominal = metrics(req, &p)?;
    let cases = req["cases"].as_array().cloned().unwrap_or_default();
    let mut out = vec![];
    for (k, c) in cases.iter().enumerate() {
        let pc = apply_case(&p, c)?;
        let mut m = metrics(req, &pc)?;
        let nf = nominal["fields"].as_array().unwrap();
        let mf = m["fields"].as_array().cloned().unwrap_or_default();
        let bs: Vec<Value> = mf.iter().zip(nf).map(|(a, b)| {
            let d = |i: usize| a["centroid_um"][i].as_f64().unwrap_or(f64::NAN) - b["centroid_um"][i].as_f64().unwrap_or(f64::NAN);
            json!({"dx_um": d(0), "dy_um": d(1), "rms_change_um": a["rms_um"].as_f64().unwrap_or(f64::NAN) - b["rms_um"].as_f64().unwrap_or(f64::NAN)})
        }).collect();
        m["boresight"] = json!(bs);
        m["name"] = json!(c["name"].as_str().map(|s| s.to_string()).unwrap_or(format!("Case {}", k + 1)));
        m["focus_change_mm"] = json!(m["focus_shift_mm"].as_f64().unwrap_or(f64::NAN) - nominal["focus_shift_mm"].as_f64().unwrap_or(f64::NAN));
        out.push(m);
    }
    Ok(json!({"nominal": nominal, "cases": out}))
}

/// Validation cases (group "STOP analysis").
pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "STOP analysis (surface deformations, rigid-body motion)";
    let callv = |r: Value| -> Value { serde_json::from_str(&crate::call(&r.to_string())).unwrap() };
    let cst = |n: f64, k: f64| json!({"Constant": {"n": n, "k": k}});
    let row = |radius: Option<f64>, t: f64, m: Value, sd: Option<f64>, x: Value| -> Value {
        let mut r = json!({"name": "", "radius": radius, "conic": 0.0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "coating": {"name": "", "items": []}, "mirror": false});
        if let Value::Object(e) = x { for (k, v) in e { r[k] = v; } }
        r
    };
    // STOP-1: a Fringe Z4 deformation of a flat mirror is a paraboloid
    {
        let (a, rn) = (2e-3f64, 20.0f64);
        let ceq = 4.0 * a / (rn * rn);
        // Z1 = +a cancels the piston of Z4, leaving z = 2a r²/R²: a paraboloid of curvature 4a/R²
        let def = json!({"name": "d", "ambient": cst(1.0, 0.0), "rows": [row(None, -500.0, cst(0.13, 3.3), Some(20.0), json!({"mirror": true, "deformation": {"zernike": [a, 0, 0, a], "norm_radius": rn}})), row(None, 0.0, cst(1.0, 0.0), None, json!({}))]});
        let par = json!({"name": "p", "ambient": cst(1.0, 0.0), "rows": [row(Some(1.0 / ceq), -500.0, cst(0.13, 3.3), Some(20.0), json!({"mirror": true, "conic": -1.0})), row(None, 0.0, cst(1.0, 0.0), None, json!({}))]});
        let mut worst = 0.0f64;
        for (x, y) in [(3.0, 0.0), (7.0, -5.0), (-12.0, 9.0), (0.0, 18.0)] {
            let ray = json!({"r": [x, y, -10.0], "k": [0.01, -0.02, 1.0]});
            let r1 = callv(json!({"cmd": "inspect", "prescription": def, "wl": 0.55, "ray": ray}));
            let r2 = callv(json!({"cmd": "inspect", "prescription": par, "wl": 0.55, "ray": ray}));
            let (h1, h2) = (r1["hits"].as_array().unwrap().last().unwrap().clone(), r2["hits"].as_array().unwrap().last().unwrap().clone());
            for i in 0..3 {
                worst = worst.max((h1["r"][i].as_f64().unwrap_or(f64::NAN) - h2["r"][i].as_f64().unwrap_or(f64::NAN)).abs());
                worst = worst.max((r1["end_k"][i].as_f64().unwrap_or(f64::NAN) - r2["end_k"][i].as_f64().unwrap_or(f64::NAN)).abs());
            }
        }
        rep.add("STOP-1", g, "A flat mirror deformed by Fringe a·(Z1 + Z4) = 2aρ² (a = 2 µm over 20 mm) against the paraboloid it describes (curvature 4a/R²), skew rays", "Identical surface ⇒ identical ray intercepts and directions (the deformation is traced exactly, not as a phase)", "max |Δ| (mm, direction cosines)", 0.0, worst, 1e-11, "");
    }
    // STOP-2: Zernike fit of synthetic FEA nodes
    {
        let c = [3e-4, 1e-4, -2e-4, 5e-5, 2e-5, -1e-5, 0.0, 3e-6, -4e-6, 1.5e-6, -7e-7];
        let rn = 25.0;
        let mut nodes = vec![];
        let mut rng = crate::tolerance::Rng(12345);
        for _ in 0..500 {
            let (r, t) = (rn * rng.next().sqrt(), 2.0 * std::f64::consts::PI * rng.next());
            let (x, y) = (r * t.cos(), r * t.sin());
            nodes.push(json!([x, y, zernike_sag(&c, rn, false, x, y).0]));
        }
        let f = callv(json!({"cmd": "fit_deformation", "nodes": nodes, "norm_radius": rn, "terms": 11, "remove": ["piston", "tilt"]}));
        let mut worst = 0.0f64;
        for j in 0..11 {
            let want = if j < 3 { 0.0 } else { c[j] };
            worst = worst.max((f["zernike"][j].as_f64().unwrap_or(f64::NAN) - want).abs());
        }
        for (k, j) in [0usize, 1, 2].iter().enumerate() {
            worst = worst.max((f["removed"][k]["value"].as_f64().unwrap_or(f64::NAN) - c[*j]).abs());
        }
        rep.add("STOP-2", g, "500 FEA-style nodal displacements (random points on a 25 mm disk) synthesised from 11 Fringe Zernike terms, fitted with piston and tilt removed", "Least squares recovers the coefficients exactly; piston and tilt are reported separately as rigid-body motion", "max |Δa| (mm)", 0.0, worst, 1e-15, "");
    }
    // STOP-3: a mirror doubles a surface error in the wavefront
    {
        let (a, rad) = (5e-5f64, 25.0f64);
        let par = json!({"name": "p", "ambient": cst(1.0, 0.0), "rows": [row(Some(-1000.0), -500.0, cst(0.13, 3.3), Some(25.0), json!({"conic": -1.0, "mirror": true})), row(None, 0.0, cst(1.0, 0.0), None, json!({}))]});
        let n = 31usize;
        let r = callv(json!({"cmd": "stop_analysis", "prescription": par, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": rad, "n": 5}, "pupil_n": n, "cases": [{"name": "astig", "rows": [{"row": 0, "zernike": [0, 0, 0, 0, a], "norm_radius": rad}]}]}));
        // expected: 2 × the RMS of Z5 over the same pupil samples, in waves
        let (mut s1, mut s2, mut cnt) = (0.0, 0.0, 0.0);
        for j in 0..n {
            for i in 0..n {
                let (px, py) = (-1.0 + 2.0 * i as f64 / (n - 1) as f64, -1.0 + 2.0 * j as f64 / (n - 1) as f64);
                if px * px + py * py <= 1.0 {
                    let w = 2.0 * a * (px * px - py * py) / 0.55e-3;
                    s1 += w;
                    s2 += w * w;
                    cnt += 1.0;
                }
            }
        }
        let want = (s2 / cnt - (s1 / cnt).powi(2)).sqrt();
        let got = r["cases"][0]["wavefront_rms_waves"].as_f64().unwrap_or(f64::NAN);
        rep.add("STOP-3", g, "f/10 paraboloidal mirror with a Fringe Z5 (astigmatism) surface deformation of 50 nm amplitude", "A mirror at near-normal incidence doubles a surface error in the reflected wavefront: W = 2δ (e.g. Malacara, Optical Shop Testing)", "RMS wavefront (waves)", want, got, 5e-3 * want, "Expected value: 2δ/λ over the same 31 × 31 pupil samples; the tolerance covers the obliquity (f/10: cos² of the marginal angle).");
    }
    // STOP-4: a decentered paraboloid stays stigmatic
    {
        let par = json!({"name": "p", "ambient": cst(1.0, 0.0), "rows": [row(Some(-400.0), -200.0, cst(0.13, 3.3), Some(30.0), json!({"conic": -1.0, "mirror": true})), row(None, 0.0, cst(1.0, 0.0), Some(10.0), json!({}))]});
        let r = callv(json!({"cmd": "stop_analysis", "prescription": par, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0, "n": 7}, "cases": [{"name": "decentre", "rows": [{"row": 0, "decenter": [0.1, -0.05]}]}]}));
        let b = &r["cases"][0]["boresight"][0];
        let dev = (b["dx_um"].as_f64().unwrap_or(f64::NAN) - 100.0).abs() + (b["dy_um"].as_f64().unwrap_or(f64::NAN) + 50.0).abs() + r["cases"][0]["fields"][0]["rms_um"].as_f64().unwrap_or(f64::NAN).abs();
        rep.add("STOP-4", g, "f/10 paraboloidal mirror decentered by (0.1, −0.05) mm, collimated beam along the axis", "The paraboloid still focuses every axis-parallel ray at its own focus: the image moves by exactly the decenter and stays a point", "|Δ boresight − decenter| + RMS spot (µm)", 0.0, dev, 1e-6, "");
    }
}
