//! `metrics`: one table of the numbers a design is judged by, with
//! requirements checked against them; `compare`: the same for two designs.
//!
//! Metrics (all from existing analyses; the spots over every one of the
//! request's `wavelengths` unless `monochromatic`, the rest at `wl`): first order (EFL, BFL,
//! working f-number (1/Φ)/(2r) for a collimated source of radius r, total track
//! Σ|t|), spots (mean and worst RMS radius at the image plane, RMS refocused,
//! best-focus shift, Airy radius 0.61λ/NA, worst RMS/Airy, transmission
//! through/launched), distortion of the chief ray against (1/Φ)·tan θ (worst
//! field, %), from the Jones pupils the RMS wavefront and Strehl of the first
//! and of the worst field, and with `polarization` (true or an input
//! polarization) the peak retardance and diattenuation over every field's
//! pupil. `mtf` is the lowest polychromatic MTF over the fields and the
//! tangential and sagittal directions at `mtf_nu` or a requirement's `nu`.
//!
//! A requirement is {metric, op, value} with op one of <, <=, >, >=, = (with
//! `tol`), or {metric, min and/or max}. The margin is signed so that ≥ 0 passes:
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
    ("wavefront_rms_worst_waves", "RMS wavefront (worst field)", "waves"),
    ("strehl_worst", "Strehl (worst field)", ""),
    ("mtf", "MTF (worst field and direction)", ""),
    ("retardance_max_deg", "Peak retardance (all fields)", "°"),
    ("diattenuation_max", "Peak diattenuation (all fields)", ""),
];

fn fin(x: f64) -> Value {
    if x.is_finite() { json!(x) } else { Value::Null }
}

fn compute(req: &Value, p: &Value) -> Result<Value, String> {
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
    let mut sreq = json!({"cmd": "spots", "prescription": p, "wl": wl, "source": src, "track": {"polarization": false}});
    if req["monochromatic"].as_bool() != Some(true) && req["wavelengths"].as_array().is_some_and(|a| !a.is_empty()) {
        sreq["wavelengths"] = req["wavelengths"].clone();
    }
    let sp = super::handle_req(&sreq)?;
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
        let (key, flds) = source_fields(&src);
        let (mut ret, mut dia) = (f64::NAN, f64::NAN);
        let (mut wmax, mut smin, mut failed) = (f64::NAN, f64::NAN, false);
        for (k, f0) in flds.iter().enumerate() {
            let mut s1 = src.clone();
            if s1.is_object() && !f0.is_null() {
                s1[key] = json!([f0]);
            }
            match super::handle_req(&json!({"cmd": "jones_pupil", "prescription": p, "wl": wl, "wavelengths": [wl], "source": s1, "n": n})) {
                Ok(jp) => {
                    let (w, s) = (jp["rms_waves"].as_f64().unwrap_or(f64::NAN), jp["strehl"].as_f64().unwrap_or(f64::NAN));
                    if k == 0 {
                        m.insert("wavefront_rms_waves".into(), fin(w));
                        m.insert("strehl".into(), fin(s));
                    }
                    wmax = wmax.max(w);
                    smin = smin.min(s);
                    if pol {
                        let pts = jp["points"].as_array().cloned().unwrap_or_default();
                        let mx = |k: &str, a: f64| pts.iter().filter_map(|q| q[k].as_f64()).fold(a, f64::max);
                        ret = mx("retardance_deg", ret);
                        dia = mx("diattenuation", dia);
                    }
                }
                Err(_) => {
                    if k == 0 {
                        m.insert("wavefront_rms_waves".into(), Value::Null);
                        m.insert("strehl".into(), Value::Null);
                    }
                    failed = true;
                }
            }
        }
        // a field without a pupil (every ray lost) has no wavefront: the worst field is then unknown, not the worst of the rest
        m.insert("wavefront_rms_worst_waves".into(), if failed { Value::Null } else { fin(wmax) });
        m.insert("strehl_worst".into(), if failed { Value::Null } else { fin(smin) });
        if pol {
            m.insert("retardance_max_deg".into(), fin(ret));
            m.insert("diattenuation_max".into(), fin(dia));
        }
    }
    if let Some(nu) = req["mtf_nu"].as_f64() {
        m.insert("mtf".into(), fin(worst_mtf(req, p, &src, wl, nu)?));
    }
    Ok(Value::Object(m))
}

/// The source's field points: their key in the source and the points, or one null (the source as it is).
fn source_fields(src: &Value) -> (&'static str, Vec<Value>) {
    let key = match src["kind"].as_str().unwrap_or("collimated") { "point" => "points", _ => "fields" };
    (key, src[key].as_array().cloned().filter(|a| !a.is_empty()).unwrap_or_else(|| vec![Value::Null]))
}

/// The lowest MTF at `nu` (cycles/mm) over the fields and both directions, over the request's wavelengths and
/// `weights`; NaN when a field has no light.
pub(crate) fn worst_mtf(req: &Value, p: &Value, src: &Value, wl: f64, nu: f64) -> Result<f64, String> {
    if !(nu > 0.0) {
        return Err("mtf: nu must be a positive spatial frequency (cycles/mm)".into());
    }
    let (key, flds) = source_fields(src);
    let mut worst = f64::INFINITY;
    for f0 in &flds {
        let mut s1 = src.clone();
        if s1.is_object() && !f0.is_null() {
            s1[key] = json!([f0]);
        }
        let mut r = json!({"cmd": "mtf", "prescription": p, "wl": wl, "source": s1, "nu_max": nu, "nu_steps": 2, "encircled": false});
        if req["monochromatic"].as_bool() != Some(true) {
            for k in ["wavelengths", "weights"] {
                if req[k].as_array().is_some_and(|a| !a.is_empty()) {
                    r[k] = req[k].clone();
                }
            }
        }
        for k in ["n", "m"] {
            // pupil samples and transform size (tolerancing uses fewer than the command's defaults)
            if req[k].is_u64() {
                r[k] = req[k].clone();
            }
        }
        let Ok(o) = super::handle_req(&r) else { return Ok(f64::NAN) };
        for d in ["tangential", "sagittal"] {
            match o[d].as_array().and_then(|a| a.last()).and_then(|v| v.as_f64()) {
                Some(v) => worst = worst.min(v),
                None => return Ok(f64::NAN),
            }
        }
    }
    Ok(worst)
}

/// The requirements with, for `mtf` at a requirement's own `nu`, its value filled in: {index: value}.
fn mtf_values(req: &Value, p: &Value) -> Result<Vec<Option<f64>>, String> {
    let mut src = req["source"].clone();
    if src.is_null() {
        src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 1.0, "n": 7});
    }
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let mut done: Vec<(f64, f64)> = vec![];
    let mut out = vec![];
    for (i, r) in req["requirements"].as_array().into_iter().flatten().enumerate() {
        out.push(match (r["metric"].as_str() == Some("mtf"), r["nu"].as_f64()) {
            (true, Some(nu)) => Some(match done.iter().find(|d| d.0 == nu) {
                Some(d) => d.1,
                None => {
                    let v = worst_mtf(req, p, &src, wl, nu).map_err(|e| format!("requirement {i}: {e}"))?;
                    done.push((nu, v));
                    v
                }
            }),
            (true, None) if req["mtf_nu"].as_f64().is_none() => return Err(format!("requirement {i}: mtf needs nu, the spatial frequency (cycles/mm)")),
            _ => None,
        });
    }
    Ok(out)
}

fn check(reqs: &Value, m: &Value, mtf: &[Option<f64>]) -> Result<Vec<Value>, String> {
    let mut out = vec![];
    let Some(a) = reqs.as_array() else { return Ok(out) };
    for (i, r) in a.iter().enumerate() {
        let key = r["metric"].as_str().ok_or(format!("requirement {i}: metric is required"))?;
        if !UNITS.iter().any(|u| u.0 == key) {
            return Err(format!("requirement {i}: unknown metric {key}"));
        }
        let v = match mtf.get(i).copied().flatten() { Some(x) => Some(x).filter(|x| x.is_finite()), None => m[key].as_f64() };
        let unit = UNITS.iter().find(|u| u.0 == key).map(|u| u.2).unwrap_or("");
        let (target, margin) = match (r["min"].as_f64(), r["max"].as_f64()) {
            (Some(lo), Some(hi)) => (format!("{lo} … {hi}"), v.map(|v| (v - lo).min(hi - v))),
            (Some(lo), None) => (format!(">= {lo}"), v.map(|v| v - lo)),
            (None, Some(hi)) => (format!("<= {hi}"), v.map(|v| hi - v)),
            (None, None) => {
            let op = r["op"].as_str().unwrap_or("<=");
            let t = r["value"].as_f64().ok_or(format!("requirement {i}: value (or min and/or max) is required"))?;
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
            }
        };
        let strict = r["min"].as_f64().is_none() && r["max"].as_f64().is_none() && matches!(r["op"].as_str(), Some("<") | Some(">"));
        let pass = margin.map(|x| if strict { x > 0.0 } else { x >= 0.0 });
        let nu = r["nu"].as_f64().filter(|_| key == "mtf");
        let name = UNITS.iter().find(|u| u.0 == key).map(|u| u.1).unwrap_or_default();
        let name = match nu { Some(nu) => format!("MTF at {nu} cycles/mm (worst field and direction)"), None => name.to_string() };
        let mut q = json!({"label": r["label"].as_str().map(|s| s.to_string()).unwrap_or(name),
            "metric": key, "unit": unit, "value": v, "target": target, "margin": margin.map(fin).unwrap_or(Value::Null), "pass": pass});
        if let Some(nu) = nu {
            q["nu"] = json!(nu);
        }
        out.push(q);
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
    let checks = check(&req["requirements"], &m, &mtf_values(req, p)?)?;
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
    let ca = check(&req["requirements"], &ma, &mtf_values(req, a)?)?;
    let cb = check(&req["requirements"], &mb, &mtf_values(req, b)?)?;
    let rows: Vec<Value> = UNITS.iter().filter(|u| ma.get(u.0).is_some() || mb.get(u.0).is_some()).map(|u| {
        let (x, y) = (ma[u.0].as_f64(), mb[u.0].as_f64());
        let d = match (x, y) { (Some(x), Some(y)) => fin(y - x), _ => Value::Null };
        let rel = match (x, y) { (Some(x), Some(y)) if x != 0.0 => fin((y - x) / x.abs() * 100.0), _ => Value::Null };
        json!({"metric": u.0, "label": u.1, "unit": u.2, "a": ma[u.0], "b": mb[u.0], "delta": d, "delta_pct": rel})
    }).collect();
    let differs = |u: &Value, v: &Value| !match (u.as_f64(), v.as_f64()) { (Some(p), Some(q)) => (p - q).abs() <= 1e-12 * p.abs().max(q.abs()).max(1.0), _ => u == v };
    // row-by-row differences of the prescriptions, then (row null) what belongs to the whole system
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
                    if differs(&u, &v) {
                        changes.push(json!({"row": i, "field": k, "a": u, "b": v}));
                    }
                }
            }
            (Some(_), None) => changes.push(json!({"row": i, "field": "row", "a": "present", "b": "removed"})),
            (None, Some(_)) => changes.push(json!({"row": i, "field": "row", "a": "absent", "b": "added"})),
            _ => {}
        }
    }
    for k in ["ambient", "stop", "thermal"] {
        if differs(&a[k], &b[k]) {
            changes.push(json!({"row": Value::Null, "field": k, "a": a[k], "b": b[k]}));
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
    // REQ-3: a paraboloid mirror on axis is aberration-free, so its MTF at ν is the diffraction limit of a circular pupil
    // (Goodman, Introduction to Fourier Optics, 6.4.3): 2/π·(acos s − s√(1−s²)), s = ν/ν_c, ν_c = 2NA/λ
    let mrow = |r: f64, t: f64, mir: bool| json!({"name": "", "radius": r, "conic": -1.0, "asphere": [], "thickness": t, "material": if mir { json!({"Constant": {"n": 0.2, "k": 3.4}}) } else { air.clone() }, "semi_diameter": 20, "mirror": mir});
    let mut par = json!({"name": "paraboloid", "ambient": air, "stop": 0, "rows": [mrow(-400.0, -200.0, true), mrow(1.0, 0.0, false)]});
    par["rows"][1]["radius"] = Value::Null;
    let (wl, r) = (0.55, 10.0);
    // the marginal ray leaves the paraboloid with tan(θ/2) = r/(2f): sin θ = (r/f)/(1 + (r/2f)²)
    let na = (r / 200.0) / (1.0 + (r / 400.0f64).powi(2));
    let nc = 2.0 * na / (wl * 1e-3);
    let lim = |nu: f64| { let s = nu / nc; 2.0 / std::f64::consts::PI * (s.acos() - s * (1.0 - s * s).sqrt()) };
    let nu = 0.4 * nc;
    let o = run(&json!({"prescription": par, "wl": wl, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": r, "n": 9},
        "requirements": [{"metric": "mtf", "nu": nu, "min": 0.5}, {"metric": "strehl_worst", "min": 0.8}]})).unwrap_or(json!({}));
    let got = o["requirements"][0]["value"].as_f64().unwrap_or(f64::NAN);
    let flags = o["requirements"][0]["pass"] == json!(true) && o["requirements"][1]["pass"] == json!(true);
    rep.add("REQ-3", g, "MTF requirement on axis of an f/10 paraboloid mirror at 0.4 of the cutoff, with lone lower limits", "Diffraction MTF of a circular pupil, 2/π·(acos s − s√(1−s²)) with s = ν·λ/2NA (Goodman, Introduction to Fourier Optics); both requirements pass", "MTF", lim(nu), if flags { got } else { f64::NAN }, 0.01,
        &format!("ν = {nu:.1} cycles/mm, MTF {got:.4} against {:.4}", lim(nu)));
    // REQ-4: the worst spot of a singlet over F, d and C light is the spots command's, not the primary wavelength's
    let mut focused = p.clone();
    focused["rows"][1]["thickness"] = json!(97.2);
    let base = json!({"prescription": focused, "wl": 0.5876, "wavelengths": [0.4861, 0.5876, 0.6563], "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 5, "n": 7}, "wavefront": false});
    let mut mono = base.clone();
    mono["monochromatic"] = json!(true);
    let mut sreq = base.clone();
    sreq["cmd"] = json!("spots");
    let g3 = |v: Result<Value, String>| v.ok().and_then(|o| o["metrics"]["max_rms_spot_um"].as_f64()).unwrap_or(f64::NAN);
    let (poly, one) = (g3(run(&base)), g3(run(&mono)));
    let sp = super::handle_req(&sreq).ok().and_then(|o| o["fields"][0]["rms"].as_f64()).unwrap_or(f64::NAN) * 1e3;
    rep.add("REQ-4", g, "RMS spot metric of the plano-convex singlet over F, d and C light", "The spot over all wavelengths (the `spots` command's); larger than at the primary wavelength alone, which `monochromatic` gives", "RMS spot (µm)", sp, if one < poly { poly } else { f64::NAN }, 1e-9,
        &format!("three wavelengths {poly:.3} µm, primary only {one:.3} µm"));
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
