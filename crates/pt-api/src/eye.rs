//! Schematic eye and eye-box analysis.
//!
//! **Eye**: the Navarro (1985) / Escudero-Sanz & Navarro (1999) schematic
//! eye — aspheric cornea and crystalline lens, homogeneous media — with
//! Navarro's accommodation laws (radii, conics, thicknesses and lens index
//! as functions of the accommodation A in dioptres, axial length kept). Media
//! dispersion: Cauchy fits to n_d with Abbe numbers 56 (cornea), 53 (aqueous,
//! vitreous) and 50 (lens). `eye_rows` returns the rows and the eye's power.
//!
//! **Eye box** (`eyebox`): the eye is appended behind the last row of the
//! instrument (cornea `relief_mm` beyond it), translated over an nx × ny grid
//! of positions across ±`half` mm, looking straight along the axis. For each
//! position and field the request's source is traced to the retina:
//! brightness = rays reaching the retina / rays launched (the eye pupil
//! vignettes), blur = RMS retinal spot as an angle (spot / the eye's
//! equivalent focal length, arcmin), perceived direction = −centroid / f
//! (degrees). Summary: brightness uniformity over the eye box (min/max where
//! the first field is seen), pupil swim (largest change in perceived
//! direction across the positions that see the field), and the area where
//! brightness is at least half its peak.
use super::*;

/// Navarro eye rows (relative to an incoming medium of index ≈ 1), accommodation `acc` D.
pub fn rows(acc: f64, pupil_mm: f64) -> Vec<Value> {
    let l = (acc.max(0.0) + 1.0).ln();
    let cauchy = |a: f64, b: f64| json!({"Cauchy": {"a": a, "b": b, "c": 0.0}});
    let dn_lens = 9e-5 * (10.0 * acc + acc * acc);
    let aq = 3.05 - 0.05 * l;
    let lt = 4.0 + 0.1 * l;
    let vit = 24.00398 - 0.55 - aq - lt;
    vec![
        json!({"name": "Cornea (anterior)", "radius": 7.72, "conic": -0.26, "thickness": 0.55, "material": cauchy(1.365821, 0.0035146), "semi_diameter": 5.5}),
        json!({"name": "Cornea (posterior)", "radius": 6.50, "conic": 0.0, "thickness": aq, "material": cauchy(1.327749, 0.0033323), "semi_diameter": 5.5}),
        json!({"name": "Eye pupil", "radius": null, "thickness": 0.0, "material": cauchy(1.327749, 0.0033323), "semi_diameter": 0.5 * pupil_mm}),
        json!({"name": "Lens (anterior)", "radius": 10.2 - 1.75 * l, "conic": -3.1316 - 0.34 * l, "thickness": lt, "material": cauchy(1.407265 + dn_lens, 0.004397), "semi_diameter": 4.5}),
        json!({"name": "Lens (posterior)", "radius": -6.0 + 0.2294 * l, "conic": -1.0 - 0.125 * l, "thickness": vit, "material": cauchy(1.326389, 0.0033185), "semi_diameter": 4.5}),
        json!({"name": "Retina", "radius": -12.0, "conic": 0.0, "thickness": 0.0, "material": cauchy(1.326389, 0.0033185), "semi_diameter": 11.0}),
    ]
}

fn eye_params(e: &Value) -> (f64, f64, f64) {
    (e["accommodation_d"].as_f64().unwrap_or(0.0).clamp(0.0, 10.0), e["pupil_mm"].as_f64().unwrap_or(4.0).clamp(1.0, 8.0), e["relief_mm"].as_f64().unwrap_or(0.0))
}

/// Equivalent focal length (mm) and power (D) of the eye alone at a wavelength.
fn eye_power(acc: f64, pupil: f64, wl: f64) -> Result<(f64, f64), String> {
    let mut r = rows(acc, pupil);
    r.insert(0, json!({"name": "Air", "radius": null, "thickness": 10.0, "material": {"Constant": {"n": 1.0, "k": 0.0}}, "semi_diameter": 6.0}));
    let p = json!({"name": "eye", "ambient": {"Constant": {"n": 1.0, "k": 0.0}}, "rows": r});
    let fo = crate::run_value(&json!({"cmd": "first_order", "prescription": p, "wl": wl}))?;
    if let Some(e) = fo["error"].as_str() {
        return Err(e.to_string());
    }
    // first_order gives the focal length in the image medium (f′ = n′/P); the eye's equivalent focal length is f′/n′
    let fp = fo["efl"].as_f64().ok_or("first-order data of the eye unavailable")?;
    let nv = 1.326389 + 0.0033185 / (wl * wl);
    let f = fp / nv;
    Ok((f, 1000.0 / f))
}

pub fn run_rows(req: &Value) -> Result<Value, String> {
    let (acc, pupil, _) = eye_params(req);
    let wl = req["wl"].as_f64().unwrap_or(0.5876);
    let (f, p) = eye_power(acc, pupil, wl)?;
    Ok(json!({"rows": rows(acc, pupil), "efl_mm": f, "power_d": p, "accommodation_d": acc, "pupil_mm": pupil, "axial_length_mm": 24.00398}))
}

pub fn run(req: &Value) -> Result<Value, String> {
    let p = req.get("prescription").filter(|v| v.is_object()).ok_or("bad eyebox request: missing prescription")?;
    let base_rows = p["rows"].as_array().filter(|a| !a.is_empty()).ok_or("bad eyebox request: the prescription has no rows")?;
    let e = &req["eye"];
    let (acc, pupil, relief) = eye_params(e);
    let wl = req["wl"].as_f64().unwrap_or(0.5876);
    let nx = (req["nx"].as_u64().unwrap_or(5) as usize).clamp(1, 41);
    let ny = (req["ny"].as_u64().unwrap_or(nx as u64) as usize).clamp(1, 41);
    let (hx, hy) = match &req["half"] {
        Value::Array(a) => (a.first().and_then(|v| v.as_f64()).unwrap_or(4.0), a.get(1).and_then(|v| v.as_f64()).unwrap_or(4.0)),
        Value::Number(n) => (n.as_f64().unwrap_or(4.0), n.as_f64().unwrap_or(4.0)),
        _ => (4.0, 4.0),
    };
    if !(hx >= 0.0 && hy >= 0.0) {
        return Err("half: the eye box half-widths must be ≥ 0".into());
    }
    let (f_eye, p_eye) = eye_power(acc, pupil, wl)?;
    let coord = |i: usize, n: usize, h: f64| if n == 1 { 0.0 } else { -h + 2.0 * h * i as f64 / (n - 1) as f64 };
    let xs: Vec<f64> = (0..nx).map(|i| coord(i, nx, hx)).collect();
    let ys: Vec<f64> = (0..ny).map(|j| coord(j, ny, hy)).collect();
    let eye = rows(acc, pupil);
    let mut fields: Vec<(Value, Vec<f64>, Vec<f64>, Vec<[f64; 2]>)> = vec![];
    // every eye position is an independent trace: parallel when worth it, collected in grid order
    let outs = pt_core::par::map_range(nx * ny, |at| -> Result<Value, String> {
        let (i, j) = (at % nx, at / nx);
        {
            let mut r: Vec<Value> = base_rows.clone();
            let last = r.len() - 1;
            r[last]["thickness"] = json!(relief);
            for er in &eye {
                let mut q = er.clone();
                q["decenter"] = json!([xs[i], ys[j]]);
                r.push(q);
            }
            let mut pp = p.clone();
            pp["rows"] = json!(r);
            let mut sr = json!({"cmd": "spots", "prescription": pp, "wl": wl});
            for k in ["wavelengths", "source", "polarization"] {
                if let Some(v) = req.get(k).filter(|v| !v.is_null()) {
                    sr[k] = v.clone();
                }
            }
            crate::run_value(&sr)
        }
    });
    for (at, o) in outs.into_iter().enumerate() {
        let (i, j) = (at % nx, at / nx);
        let _ = (i, j);
        {
            let o = o?;
            if let Some(er) = o["error"].as_str() {
                return Err(er.to_string());
            }
            let fs = o["fields"].as_array().cloned().unwrap_or_default();
            if fields.is_empty() {
                for fd in &fs {
                    fields.push((fd["field"].clone(), vec![0.0; nx * ny], vec![f64::NAN; nx * ny], vec![[f64::NAN; 2]; nx * ny]));
                }
            }
            for (k, fd) in fs.iter().enumerate().take(fields.len()) {
                let launched = fd["launched"].as_f64().unwrap_or(0.0);
                let through = fd["through"].as_f64().unwrap_or(0.0);
                let at = j * nx + i;
                fields[k].1[at] = if launched > 0.0 { through / launched } else { 0.0 };
                if through > 0.0 {
                    if let Some(rms) = fd["rms"].as_f64() {
                        fields[k].2[at] = rms / f_eye * (180.0 / std::f64::consts::PI) * 60.0;
                    }
                    if let (Some(cx), Some(cy)) = (fd["centroid"][0].as_f64(), fd["centroid"][1].as_f64()) {
                        fields[k].3[at] = [-(cx / f_eye).atan().to_degrees(), -(cy / f_eye).atan().to_degrees()];
                    }
                }
            }
        }
    }
    let mut out_fields = vec![];
    let mut summary = json!({});
    for (k, (fv, b, blur, dir)) in fields.iter().enumerate() {
        let bmax = b.iter().cloned().fold(0.0, f64::max);
        let seen: Vec<usize> = (0..b.len()).filter(|&a| bmax > 0.0 && b[a] >= 0.1 * bmax && dir[a][0].is_finite()).collect();
        let (mut dx0, mut dx1, mut dy0, mut dy1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for &a in &seen {
            dx0 = dx0.min(dir[a][0]);
            dx1 = dx1.max(dir[a][0]);
            dy0 = dy0.min(dir[a][1]);
            dy1 = dy1.max(dir[a][1]);
        }
        let swim = if seen.is_empty() { f64::NAN } else { (dx1 - dx0).hypot(dy1 - dy0) };
        let bmin = seen.iter().map(|&a| b[a]).fold(f64::INFINITY, f64::min);
        let half = b.iter().filter(|v| bmax > 0.0 && **v >= 0.5 * bmax).count();
        let cell = (if nx > 1 { 2.0 * hx / (nx - 1) as f64 } else { 0.0 }) * (if ny > 1 { 2.0 * hy / (ny - 1) as f64 } else { 0.0 });
        let fin = |v: f64| if v.is_finite() { json!(v) } else { Value::Null };
        let blur_seen: Vec<f64> = seen.iter().map(|&a| blur[a]).filter(|v| v.is_finite()).collect();
        let f = json!({"field": fv, "brightness": b, "rms_arcmin": blur.iter().map(|v| fin(*v)).collect::<Vec<_>>(),
            "direction_deg": dir.iter().map(|d| if d[0].is_finite() { json!(d) } else { Value::Null }).collect::<Vec<_>>(),
            "peak_brightness": bmax, "uniformity": if seen.is_empty() { Value::Null } else { fin(bmin / bmax) }, "swim_deg": fin(swim),
            "half_area_mm2": half as f64 * cell, "rms_arcmin_mean": fin(if blur_seen.is_empty() { f64::NAN } else { blur_seen.iter().sum::<f64>() / blur_seen.len() as f64 })});
        if k == 0 {
            summary = json!({"uniformity": f["uniformity"], "swim_deg": f["swim_deg"], "half_area_mm2": f["half_area_mm2"], "rms_arcmin_mean": f["rms_arcmin_mean"]});
        }
        out_fields.push(f);
    }
    let worst_swim = out_fields.iter().filter_map(|f| f["swim_deg"].as_f64()).fold(f64::NAN, f64::max);
    summary["worst_swim_deg"] = if worst_swim.is_finite() { json!(worst_swim) } else { Value::Null };
    Ok(json!({"eye": {"model": "navarro", "accommodation_d": acc, "pupil_mm": pupil, "relief_mm": relief, "efl_mm": f_eye, "power_d": p_eye},
        "grid": {"nx": nx, "ny": ny, "half": [hx, hy], "x": xs, "y": ys}, "fields": out_fields, "summary": summary}))
}
