//! `metrics`: one table of the numbers a design is judged by, with
//! requirements checked against them; `compare`: the same for two designs.
//!
//! Metrics (all from existing analyses at `wl`): first order (EFL, BFL,
//! working f-number (1/Φ)/(2r) for a collimated source of radius r, total track
//! Σ|t|), spots (mean and worst RMS radius at the image plane, RMS refocused,
//! best-focus shift, Airy radius 0.61λ/NA, worst RMS/Airy, transmission
//! through/launched), distortion of the chief ray against (1/Φ)·tan θ (worst
//! field, %), from the Jones pupil of the first field the RMS wavefront and
//! Strehl, and with `polarization` (true or an input polarization) the peak
//! retardance and diattenuation over every field's pupil.
//!
//! A requirement is {metric, op, value} with op one of <, <=, >, >=, = (with
//! `tol`), or {metric, min, max}. The margin is signed so that ≥ 0 passes:
//! target − value for upper limits, value − target for lower limits, tol − |value − target| for
//! equality, and the distance to the nearer bound for a range.
use super::*;

const UNITS: &[(&str, &str, &str)] = &[
    ("efl_mm", "Effective focal length (image space, n'/Φ)", "mm"),
    ("efl_air_mm", "Focal length reduced to air (1/Φ)", "mm"),
    ("bfl_mm", "Back focal length", "mm"),
    ("f_number", "Working f-number", ""),
    ("total_track_mm", "Total track", "mm"),
    ("rms_spot_um", "RMS spot (mean over fields)", "µm"),
    ("max_rms_spot_um", "RMS spot (worst field)", "µm"),
    ("rms_spot_refocused_um", "RMS spot at best focus", "µm"),
    ("best_focus_shift_mm", "Best-focus shift", "mm"),
    ("airy_radius_um", "Airy radius", "µm"),
    ("spot_to_airy", "Worst RMS spot / Airy radius", ""),
    ("transmission", "Rays through / launched", ""),
    ("distortion_pct", "Distortion (worst field)", "%"),
    ("wavefront_rms_waves", "RMS wavefront (first field)", "waves"),
    ("strehl", "Strehl (first field)", ""),
    ("retardance_max_deg", "Peak retardance (all fields)", "°"),
    ("diattenuation_max", "Peak diattenuation (all fields)", ""),
];

fn fin(x: f64) -> Value {
    if x.is_finite() { json!(x) } else { Value::Null }
}

pub(crate) fn compute(req: &Value, p: &Value) -> Result<Value, String> {
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let mut src = req["source"].clone();
    if src.is_null() {
        src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 1.0, "n": 7});
    }
    let mut m = serde_json::Map::new();
    let fo = super::handle_req(&json!({"cmd": "first_order", "prescription": p, "wl": wl}))?;
    let efl = fo["efl"].as_f64().unwrap_or(f64::NAN);
    m.insert("efl_mm".into(), fin(efl));
    // f-number and distortion use 1/Φ: with the image in a medium n', f' = n'/Φ overstates the image scale by n'
    let efl_air = fo["efl_air"].as_f64().unwrap_or(efl);
    m.insert("efl_air_mm".into(), fin(efl_air));
    // first_order measures to the paraxial focus from the last row, which is the image plane; the back focal
    // length is measured from the last optical vertex, so add the gap in front of the image (as the Lens tab does)
    let rows = p["rows"].as_array().map(|a| a.as_slice()).unwrap_or(&[]);
    let gap = if rows.len() >= 2 { rows[rows.len() - 2]["thickness"].as_f64().unwrap_or(0.0) } else { 0.0 };
    m.insert("bfl_mm".into(), fin(fo["bfl"].as_f64().unwrap_or(f64::NAN) + gap));
    let collimated = src["kind"].as_str().unwrap_or("collimated") == "collimated";
    let r = src["radius"].as_f64().unwrap_or(f64::NAN);
    m.insert("f_number".into(), if collimated && r > 0.0 { fin((efl_air / (2.0 * r)).abs()) } else { Value::Null });
    let track: f64 = p["rows"].as_array().map(|a| a.iter().map(|r| r["thickness"].as_f64().unwrap_or(0.0).abs()).sum()).unwrap_or(0.0);
    m.insert("total_track_mm".into(), json!(track));
    let sp = super::handle_req(&json!({"cmd": "spots", "prescription": p, "wl": wl, "source": src, "track": {"polarization": false}}))?;
    let fields = sp["fields"].as_array().cloned().unwrap_or_default();
    let rms: Vec<f64> = fields.iter().filter_map(|f| f["rms"].as_f64()).collect();
    let mean = if rms.is_empty() { f64::NAN } else { rms.iter().sum::<f64>() / rms.len() as f64 };
    let worst = rms.iter().cloned().fold(f64::NAN, f64::max);
    m.insert("rms_spot_um".into(), fin(mean * 1e3));
    m.insert("max_rms_spot_um".into(), fin(worst * 1e3));
    m.insert("rms_spot_refocused_um".into(), fin(sp["rms_at_best"].as_f64().unwrap_or(f64::NAN) * 1e3));
    m.insert("best_focus_shift_mm".into(), fin(sp["focus_shift"].as_f64().unwrap_or(f64::NAN)));
    let airy = fields.iter().filter_map(|f| f["airy"].as_f64()).next().unwrap_or(f64::NAN);
    m.insert("airy_radius_um".into(), fin(airy * 1e3));
    let s2a = fields.iter().filter_map(|f| match (f["rms"].as_f64(), f["airy"].as_f64()) { (Some(a), Some(b)) if b > 0.0 => Some(a / b), _ => None }).fold(f64::NAN, f64::max);
    m.insert("spot_to_airy".into(), fin(s2a));
    let (th, la) = fields.iter().fold((0u64, 0u64), |a, f| (a.0 + f["through"].as_u64().unwrap_or(0), a.1 + f["launched"].as_u64().unwrap_or(0)));
    m.insert("transmission".into(), if la > 0 { json!(th as f64 / la as f64) } else { Value::Null });
    let mut dist = f64::NAN;
    if collimated && efl_air.is_finite() {
        for f in &fields {
            let (fx, fy) = (f["field"][0].as_f64().unwrap_or(0.0), f["field"][1].as_f64().unwrap_or(0.0));
            let ideal = efl_air.abs() * (fx.to_radians().tan().powi(2) + fy.to_radians().tan().powi(2)).sqrt();
            if ideal > 1e-9 {
                if let (Some(cx), Some(cy)) = (f["chief"][0].as_f64(), f["chief"][1].as_f64()) {
                    let d = ((cx * cx + cy * cy).sqrt() - ideal) / ideal * 100.0;
                    if !dist.is_finite() || d.abs() > dist.abs() {
                        dist = d;
                    }
                }
            }
        }
    }
    m.insert("distortion_pct".into(), fin(dist));
    // `polarization`: true, or any input polarization object (the peaks are properties of the system, not of the input)
    let pol = !matches!(req["polarization"], Value::Null | Value::Bool(false));
    let n = req["pupil_n"].as_u64().map(|n| (n as usize).max(3) | 1).unwrap_or(11);
    if req["wavefront"].as_bool() != Some(false) || pol {
        let flds = src["fields"].as_array().cloned().filter(|a| !a.is_empty()).unwrap_or_else(|| vec![json!([0, 0])]);
        let (mut ret, mut dia) = (f64::NAN, f64::NAN);
        for (k, f0) in flds.iter().enumerate() {
            if k > 0 && !pol {
                break;
            }
            let mut s1 = src.clone();
            if s1.is_object() {
                s1["fields"] = json!([f0]);
            }
            match super::handle_req(&json!({"cmd": "jones_pupil", "prescription": p, "wl": wl, "wavelengths": [wl], "source": s1, "n": n})) {
                Ok(jp) => {
                    if k == 0 {
                        m.insert("wavefront_rms_waves".into(), fin(jp["rms_waves"].as_f64().unwrap_or(f64::NAN)));
                        m.insert("strehl".into(), fin(jp["strehl"].as_f64().unwrap_or(f64::NAN)));
                    }
                    if pol {
                        let pts = jp["points"].as_array().cloned().unwrap_or_default();
                        let mx = |k: &str, a: f64| pts.iter().filter_map(|q| q[k].as_f64()).fold(a, f64::max);
                        ret = mx("retardance_deg", ret);
                        dia = mx("diattenuation", dia);
                    }
                }
                Err(_) if k == 0 => {
                    m.insert("wavefront_rms_waves".into(), Value::Null);
                    m.insert("strehl".into(), Value::Null);
                }
                Err(_) => {}
            }
        }
        if pol {
            m.insert("retardance_max_deg".into(), fin(ret));
            m.insert("diattenuation_max".into(), fin(dia));
        }
    }
    Ok(Value::Object(m))
}

pub(crate) fn check(reqs: &Value, m: &Value) -> Result<Vec<Value>, String> {
    let mut out = vec![];
    let Some(a) = reqs.as_array() else { return Ok(out) };
    for (i, r) in a.iter().enumerate() {
        let key = r["metric"].as_str().ok_or(format!("requirement {i}: metric is required"))?;
        if !UNITS.iter().any(|u| u.0 == key) {
            return Err(format!("requirement {i}: unknown metric {key}"));
        }
        let v = m[key].as_f64();
        let unit = UNITS.iter().find(|u| u.0 == key).map(|u| u.2).unwrap_or("");
        let (target, margin) = if let (Some(lo), Some(hi)) = (r["min"].as_f64(), r["max"].as_f64()) {
            (format!("{lo} … {hi}"), v.map(|v| (v - lo).min(hi - v)))
        } else {
            let op = r["op"].as_str().unwrap_or("<=");
            let t = r["value"].as_f64().ok_or(format!("requirement {i}: value (or min and max) is required"))?;
            let mg = match op {
                "<" | "<=" => v.map(|v| t - v),
                ">" | ">=" => v.map(|v| v - t),
                "=" | "==" => {
                    let tol = r["tol"].as_f64().unwrap_or(0.0);
                    v.map(|v| tol - (v - t).abs())
                }
                _ => return Err(format!("requirement {i}: op must be <, <=, >, >= or =")),
            };
            let txt = if op == "=" || op == "==" { format!("= {t} ± {}", r["tol"].as_f64().unwrap_or(0.0)) } else { format!("{op} {t}") };
            let strict = op == "<" || op == ">";
            (txt, mg.map(|x| if strict && x == 0.0 { -0.0 } else { x }))
        };
        let strict = matches!(r["op"].as_str(), Some("<") | Some(">"));
        let pass = margin.map(|x| if strict { x > 0.0 } else { x >= 0.0 });
        out.push(json!({"label": r["label"].as_str().map(|s| s.to_string()).unwrap_or_else(|| UNITS.iter().find(|u| u.0 == key).map(|u| u.1.to_string()).unwrap_or_default()),
            "metric": key, "unit": unit, "value": v, "target": target, "margin": margin.map(fin).unwrap_or(Value::Null), "pass": pass}));
    }
    Ok(out)
}

fn catalog() -> Value {
    Value::Array(UNITS.iter().map(|u| json!({"metric": u.0, "label": u.1, "unit": u.2})).collect())
}

pub fn run(req: &Value) -> Result<Value, String> {
    let p = &req["prescription"];
    if !p.is_object() {
        return Err("prescription is required".into());
    }
    let m = compute(req, p)?;
    let checks = check(&req["requirements"], &m)?;
    let failed = checks.iter().filter(|c| c["pass"] != json!(true)).count();
    Ok(json!({"metrics": m, "catalog": catalog(), "requirements": checks, "passed": checks.len() - failed, "failed": failed}))
}

pub fn run_compare(req: &Value) -> Result<Value, String> {
    let (a, b) = (&req["a"], &req["b"]);
    if !a.is_object() || !b.is_object() {
        return Err("compare needs prescriptions a and b".into());
    }
    let ma = compute(req, a)?;
    let mb = compute(req, b)?;
    let ca = check(&req["requirements"], &ma)?;
    let cb = check(&req["requirements"], &mb)?;
    let rows: Vec<Value> = UNITS.iter().filter(|u| ma.get(u.0).is_some() || mb.get(u.0).is_some()).map(|u| {
        let (x, y) = (ma[u.0].as_f64(), mb[u.0].as_f64());
        let d = match (x, y) { (Some(x), Some(y)) => fin(y - x), _ => Value::Null };
        let rel = match (x, y) { (Some(x), Some(y)) if x != 0.0 => fin((y - x) / x.abs() * 100.0), _ => Value::Null };
        json!({"metric": u.0, "label": u.1, "unit": u.2, "a": ma[u.0], "b": mb[u.0], "delta": d, "delta_pct": rel})
    }).collect();
    // row-by-row differences of the prescriptions
    let ra = a["rows"].as_array().cloned().unwrap_or_default();
    let rb = b["rows"].as_array().cloned().unwrap_or_default();
    let mut changes = vec![];
    for i in 0..ra.len().max(rb.len()) {
        match (ra.get(i), rb.get(i)) {
            (Some(x), Some(y)) => {
                let mut keys: Vec<String> = x.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
                for k in y.as_object().map(|o| o.keys().cloned().collect::<Vec<_>>()).unwrap_or_default() {
                    if !keys.contains(&k) {
                        keys.push(k);
                    }
                }
                keys.sort();
                for k in keys {
                    let (u, v) = (x.get(&k).cloned().unwrap_or(Value::Null), y.get(&k).cloned().unwrap_or(Value::Null));
                    let same = match (u.as_f64(), v.as_f64()) { (Some(p), Some(q)) => (p - q).abs() <= 1e-12 * p.abs().max(q.abs()).max(1.0), _ => u == v };
                    if !same {
                        changes.push(json!({"row": i, "field": k, "a": u, "b": v}));
                    }
                }
            }
            (Some(_), None) => changes.push(json!({"row": i, "field": "row", "a": "present", "b": "removed"})),
            (None, Some(_)) => changes.push(json!({"row": i, "field": "row", "a": "absent", "b": "added"})),
            _ => {}
        }
    }
    Ok(json!({"a": {"name": a["name"], "metrics": ma, "requirements": ca}, "b": {"name": b["name"], "metrics": mb, "requirements": cb}, "rows": rows, "changes": changes}))
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Requirements";
    // REQ-1: an ideal-ish thin singlet: f-number = EFL/(2r) and distortion ≈ 0 on axis, requirement margins signed
    let air = json!({"Constant": {"n": 1.0, "k": 0}});
    let row = |r: Value, t: f64, m: Value| json!({"name": "", "radius": r, "conic": 0, "asphere": [], "thickness": t, "material": m, "semi_diameter": 10, "mirror": false});
    let p = json!({"name": "pcx", "ambient": air, "rows": [row(json!(51.68), 4.0, json!({"Catalog": {"name": "N-BK7"}})), row(Value::Null, 96.0, air.clone()), row(Value::Null, 0.0, air.clone())]});
    let o = run(&json!({"prescription": p, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 0], [0, 5]], "radius": 5, "n": 7},
        "requirements": [{"metric": "f_number", "op": "<=", "value": 10.5}, {"metric": "efl_mm", "min": 99, "max": 101}, {"metric": "rms_spot_um", "op": "<", "value": 1}]})).unwrap_or(json!({}));
    let efl = o["metrics"]["efl_mm"].as_f64().unwrap_or(f64::NAN);
    let fno = o["metrics"]["f_number"].as_f64().unwrap_or(f64::NAN);
    let m0 = o["requirements"][0]["margin"].as_f64().unwrap_or(f64::NAN);
    let m1 = o["requirements"][1]["margin"].as_f64().unwrap_or(f64::NAN);
    let pass = [o["requirements"][0]["pass"] == json!(true), o["requirements"][1]["pass"] == json!(true), o["requirements"][2]["pass"] == json!(false)];
    let err = (fno - efl / 10.0).abs() + (m0 - (10.5 - fno)).abs() + (m1 - (efl - 99.0).min(101.0 - efl)).abs() + if pass.iter().all(|x| *x) { 0.0 } else { 1.0 };
    rep.add("REQ-1", g, "Plano-convex singlet f ≈ 100 mm, 10 mm beam: metrics and requirement margins (f/# ≤ 10.5, EFL 99 … 101 mm, RMS spot < 1 µm)", "f/# = EFL/(2r); margins target − value, distance to the nearer bound; the spot requirement fails", "sum of |errors|", 0.0, err, 1e-12,
        &format!("EFL {efl:.4} mm, f/{fno:.3}, spot {:.2} µm, {} passed / {} failed", o["metrics"]["rms_spot_um"].as_f64().unwrap_or(f64::NAN), o["passed"], o["failed"]));
    // REQ-2: comparing a design with itself shifted in thickness reports exactly that row change and Δ BFL = Δt for a flat last surface
    let mut p2 = p.clone();
    p2["rows"][0]["thickness"] = json!(4.5);
    let c = run_compare(&json!({"a": p, "b": p2, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 2, "n": 5}, "wavefront": false})).unwrap_or(json!({}));
    let ch = c["changes"].as_array().cloned().unwrap_or_default();
    let defl = c["rows"].as_array().and_then(|r| r.iter().find(|x| x["metric"] == "efl_mm").cloned()).map(|x| x["delta"].as_f64().unwrap_or(f64::NAN)).unwrap_or(f64::NAN);
    let dbfl = c["rows"].as_array().and_then(|r| r.iter().find(|x| x["metric"] == "bfl_mm").cloned()).map(|x| x["delta"].as_f64().unwrap_or(f64::NAN)).unwrap_or(f64::NAN);
    let n = pt_core::material::Material::builtin("N-BK7").unwrap().index(0.5876).re;
    // plano-convex, curved side first: EFL = R/(n − 1) independent of thickness; BFL = EFL − t/n
    let exp = -0.5 / n;
    rep.add("REQ-2", g, "Compare: the same plano-convex lens 0.5 mm thicker", "One row change reported; ΔEFL = 0 and ΔBFL = −Δt/n (convex side first)", "ΔBFL (mm)", exp, dbfl + defl.abs() * 1e6 + if ch.len() == 1 { 0.0 } else { 1.0 }, 1e-9,
        &format!("changes: {}; ΔEFL = {defl:.2e} mm", ch.len()));
}
