//! Design assistant (0.28), mirrored by designStart / designReview in engine.js.
//!
//! `design_start`: a starting design from a specification (focal length, f-number,
//! half field, band): a best-form singlet (Coddington shape factor
//! K = 2(n² − 1)/(n + 2) for an object at infinity), a cemented achromat (thin-lens
//! powers φa = φV₁/(V₁ − V₂), φb = −φV₂/(V₁ − V₂), crown equiconvex), a Cooke triplet
//! (the classic SK16/F2 design scaled to the focal length, stop set for the f-number)
//! or a paraboloidal mirror. Centre thicknesses come from an edge rule
//! (edge ≥ max(1 mm, 4 % of the diameter), centre ≥ max(1 mm, 3 % of the diameter));
//! the curvatures and the image distance are then optimised for polychromatic RMS
//! spot over the field with the focal length held, the clear apertures are set from
//! the paraxial marginal and chief ray heights, and the image is refocused.
//!
//! `design_review`: findings on a design, each with a severity and, where there is
//! one, a fix the app can apply: focus, f-number, diffraction limit, vignetting,
//! the dominant third-order aberration against the Airy radius with what usually
//! cures it, field curvature against the depth of focus, edge and centre
//! thicknesses, intersecting surfaces, apertures larger than a surface, and
//! uncoated surfaces that reflect more than 1 %.
use serde_json::{json, Value};

fn call(r: &Value) -> Result<Value, String> {
    let o = crate::run_value(r)?;
    if let Some(e) = o["error"].as_str() {
        return Err(e.to_string());
    }
    Ok(o)
}
fn cat(n: &str) -> Value {
    json!({"Catalog": {"name": n}})
}
fn row(name: &str, radius: Option<f64>, t: f64, mat: Value, sd: Option<f64>) -> Value {
    json!({"name": name, "radius": radius, "conic": 0.0, "asphere": [], "thickness": t, "material": mat, "semi_diameter": sd})
}
fn n_of(m: &Value, wl: f64) -> f64 {
    serde_json::from_value::<pt_core::material::Material>(m.clone()).map(|m| m.index(wl).re).unwrap_or(f64::NAN)
}
/// Sag of a conic surface of curvature c and conic k at height h (NaN beyond its edge).
pub(crate) fn sag(c: f64, k: f64, h: f64) -> f64 {
    let a = 1.0 - (1.0 + k) * c * c * h * h;
    if a < 0.0 { f64::NAN } else { c * h * h / (1.0 + a.sqrt()) }
}
const FL: f64 = 0.4861327;
const DL: f64 = 0.5875618;
const CL: f64 = 0.6562725;

/// Cooke triplet (SK16 / F2, f ≈ 50 mm, stop at the second element's back face).
fn cooke() -> Vec<(f64, f64, &'static str)> {
    vec![(22.01359, 3.25896, "N-SK16"), (-435.76044, 6.00755, "AIR"), (-22.21328, 0.99997, "N-F2"), (20.29192, 4.75041, "AIR"), (79.68360, 2.95208, "N-SK16"), (-18.39533, 42.20778, "AIR")]
}

pub(crate) fn run_start(req: &Value) -> Result<Value, String> {
    let kind = req["kind"].as_str().unwrap_or("achromat");
    let efl = req["efl"].as_f64().unwrap_or(100.0);
    let fno = req["fno"].as_f64().unwrap_or(5.0);
    let field = req["field_deg"].as_f64().unwrap_or(1.0).max(0.0);
    if !(efl > 0.0) || !(fno >= 0.5) {
        return Err("design_start needs efl > 0 and fno ≥ 0.5".into());
    }
    let wls: Vec<f64> = req["wavelengths"].as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).filter(|v: &Vec<f64>| !v.is_empty()).unwrap_or(vec![FL, DL, CL]);
    let wl = req["wl"].as_f64().unwrap_or(wls[wls.len() / 2]);
    let crown = req["crown"].as_str().unwrap_or(if kind == "triplet" { "N-SK16" } else { "N-BK7" }).to_string();
    let flint = req["flint"].as_str().unwrap_or("N-F2").to_string();
    let d = efl / fno;
    let a = d / 2.0;
    let sd0 = 1.08 * a + 0.3;
    let te = 1.0f64.max(0.04 * d);
    let tmin = 1.0f64.max(0.03 * d);
    let phi = 1.0 / efl;
    let mut notes: Vec<String> = vec![];
    // centre thickness of a lens with curvatures c1, c2 at semi-diameter h by the edge rule
    let centre = |c1: f64, c2: f64, h: f64| -> Result<f64, String> {
        let (s1, s2) = (sag(c1, 0.0, h), sag(c2, 0.0, h));
        if !(s1.is_finite() && s2.is_finite()) {
            let what = match kind {
                "achromat" => "an achromat",
                "singlet" => "a singlet",
                "triplet" => "a Cooke triplet",
                "paraboloid" => "a paraboloid",
                _ => "this design",
            };
            return Err(format!("f/{fno} is too fast for {what} of this focal length: a surface is smaller than the beam"));
        }
        Ok((te + s1 - s2).max(tmin))
    };
    let mut stop = 0usize;
    let mut aim = "first";
    let mut mirror = false;
    let rows: Vec<Value> = match kind {
        "singlet" => {
            let n = n_of(&cat(&crown), wl);
            let k = 2.0 * (n * n - 1.0) / (n + 2.0);
            let (c1, c2) = (phi / (n - 1.0) * (k + 1.0) / 2.0, phi / (n - 1.0) * (k - 1.0) / 2.0);
            notes.push(format!("Best-form singlet in {crown} (n = {n:.4}): Coddington shape factor K = 2(n² − 1)/(n + 2) = {k:.3}, R₁ = {:.2} mm, R₂ = {:.2} mm, before optimisation.", 1.0 / c1, 1.0 / c2));
            let tc = centre(c1, c2, sd0)?;
            vec![row("Lens front (stop)", Some(1.0 / c1), tc, cat(&crown), Some(sd0)), row("Lens back", Some(1.0 / c2), efl, cat("AIR"), Some(sd0)), row("Image", None, 0.0, cat("AIR"), None)]
        }
        "achromat" => {
            let (m1, m2) = (cat(&crown), cat(&flint));
            let v = |m: &Value| (n_of(m, DL) - 1.0) / (n_of(m, FL) - n_of(m, CL));
            let (v1, v2) = (v(&m1), v(&m2));
            if !(v1 - v2).is_finite() || (v1 - v2).abs() < 5.0 {
                return Err(format!("{crown} and {flint} have Abbe numbers {v1:.1} and {v2:.1}: too close for an achromat"));
            }
            let (pa, pb) = (phi * v1 / (v1 - v2), -phi * v2 / (v1 - v2));
            let (n1, n2) = (n_of(&m1, wl), n_of(&m2, wl));
            let c1 = pa / (2.0 * (n1 - 1.0));
            let c2 = -c1;
            let c3 = c2 - pb / (n2 - 1.0);
            notes.push(format!("Thin-lens achromat {crown} (V = {v1:.2}) + {flint} (V = {v2:.2}): crown power {:.3} D, flint {:.3} D (φa/V₁ + φb/V₂ = 0); crown equiconvex to start.", pa * 1000.0, pb * 1000.0));
            let tc = centre(c1, c2, sd0)?;
            vec![row("Crown front (stop)", Some(1.0 / c1), tc, m1, Some(sd0)), row("Cemented", Some(1.0 / c2), tmin, m2, Some(sd0)), row("Flint back", Some(1.0 / c3), efl, cat("AIR"), Some(sd0)), row("Image", None, 0.0, cat("AIR"), None)]
        }
        "triplet" => {
            let s = efl / 50.0;
            stop = 3;
            aim = "stop";
            notes.push(format!("Cooke triplet (SK16 / F2, the classic 50 mm design) scaled by {s:.3}; stop at the second element, sized for f/{fno}."));
            let mut r: Vec<Value> = cooke().iter().enumerate().map(|(i, (rr, t, m))| {
                let mm = if *m == "N-SK16" { crown.clone() } else { m.to_string() };
                row(["L1 front", "L1 back", "L2 front", "L2 back (stop)", "L3 front", "L3 back"][i], Some(rr * s), t * s, cat(&mm), None)
            }).collect();
            r[3]["semi_diameter"] = json!(0.4 * a);
            r.push(row("Image", None, 0.0, cat("AIR"), None));
            r
        }
        "paraboloid" => {
            mirror = true;
            notes.push(format!("Paraboloidal mirror R = −2f = {:.2} mm, conic −1: free of spherical aberration on axis; coma limits the field.", -2.0 * efl));
            let mut m = row("Mirror (stop)", Some(-2.0 * efl), -efl, cat("AIR"), Some(sd0));
            m["conic"] = json!(-1.0);
            m["mirror"] = json!(true);
            vec![m, row("Image", None, 0.0, cat("AIR"), None)]
        }
        k => return Err(format!("unknown design kind '{k}' (singlet, achromat, triplet, paraboloid)")),
    };
    let mut p = json!({"name": req["name"].as_str().unwrap_or(match kind { "singlet" => "Singlet", "achromat" => "Achromatic doublet", "triplet" => "Cooke triplet", _ => "Paraboloid" }), "ambient": cat("AIR"), "rows": rows, "stop": stop});
    let fields: Vec<[f64; 2]> = if field > 0.0 { vec![[0.0, 0.0], [0.0, 0.7 * field], [0.0, field]] } else { vec![[0.0, 0.0]] };
    let mut src = json!({"kind": "collimated", "fields": fields, "radius": a, "pattern": "grid", "n": 7});
    if aim == "stop" {
        src["aim"] = json!("stop");
    }
    let base = |p: &Value, extra: Value| -> Value {
        let mut r = json!({"prescription": p, "wl": wl, "wavelengths": wls, "source": src});
        for (k, v) in extra.as_object().unwrap() {
            r[k] = v.clone();
        }
        r
    };
    // the stop of an internal-stop design sized for the entrance pupil (paraxial: linear in its radius)
    let size_stop = |p: &mut Value| -> Result<(), String> {
        if aim != "stop" {
            return Ok(());
        }
        for _ in 0..3 {
            let si = call(&json!({"cmd": "stop_info", "prescription": p, "wl": wl}))?;
            let epd = si["epd"].as_f64().ok_or("no entrance pupil")?;
            let r0 = p["rows"][stop]["semi_diameter"].as_f64().unwrap_or(a);
            p["rows"][stop]["semi_diameter"] = json!(r0 * d / epd);
        }
        Ok(())
    };
    let refocus = |p: &mut Value| -> Result<(), String> {
        let n = p["rows"].as_array().map_or(0, |r| r.len());
        let fo = call(&json!({"cmd": "first_order", "prescription": p, "wl": wl}))?;
        if let Some(b) = fo["bfl"].as_f64() {
            let t = p["rows"][n - 2]["thickness"].as_f64().unwrap_or(0.0);
            p["rows"][n - 2]["thickness"] = json!(t + b);
        }
        Ok(())
    };
    size_stop(&mut p)?;
    refocus(&mut p)?;
    // optimise the curvatures and the image distance, focal length held
    let n = p["rows"].as_array().map_or(0, |r| r.len());
    let mut vars: Vec<Value> = (0..n - 1).filter(|&i| p["rows"][i]["radius"].is_number()).map(|i| json!({"row": i, "param": "curvature"})).collect();
    let ncurv = vars.len();
    if kind == "triplet" {
        // the two air spaces (kept at least 0.5 mm × scale)
        for i in [1usize, 3] {
            vars.push(json!({"row": i, "param": "thickness", "min": 0.5}));
        }
    }
    vars.push(json!({"row": n - 2, "param": "thickness"}));
    let iters = req["max_iter"].as_u64().unwrap_or(25);
    let optimise = req["optimize"].as_bool().unwrap_or(true) && !mirror && iters > 0;
    let run_opt = |p: &Value, vars: &[Value], iters: u64| -> Result<(Value, Value), String> {
        let o = call(&base(p, json!({"cmd": "optimize", "variables": vars, "max_iter": iters, "operands": {"spot_weight": 1.0, "efl": {"value": efl, "weight": 5.0}}})))?;
        // the new values written into the request's own rows (as optimize::set_var does)
        let mut q = p.clone();
        for (v, x) in vars.iter().zip(o["variables"].as_array().cloned().unwrap_or_default()) {
            let (Some(i), Some(x)) = (v["row"].as_u64(), x["value"].as_f64()) else { continue };
            match v["param"].as_str() {
                Some("curvature") => q["rows"][i as usize]["radius"] = if x.abs() < 1e-15 { Value::Null } else { json!(1.0 / x) },
                Some("thickness") => q["rows"][i as usize]["thickness"] = json!(x),
                _ => {}
            }
        }
        Ok((q, o))
    };
    let (mut m_start, mut m_end, mut its) = (Value::Null, Value::Null, 0u64);
    if optimise {
        let (q, o) = run_opt(&p, &vars, iters)?;
        p = q;
        m_start = o["merit_start"].clone();
        m_end = o["merit"].clone();
        its = o["iterations"].as_u64().unwrap_or(0);
        notes.push(format!("Optimised {ncurv} curvatures{} and the image distance for RMS spot over {} field{} and {} wavelength{}, f held at {efl} mm ({its} iterations).", if kind == "triplet" { ", both air spaces" } else { "" }, fields.len(), if fields.len() > 1 { "s" } else { "" }, wls.len(), if wls.len() > 1 { "s" } else { "" }));
        size_stop(&mut p)?;
    }
    // clear apertures from the paraxial marginal and chief ray heights, then the edge rule again
    let sei = call(&base(&p, json!({"cmd": "seidel"})))?;
    if let Some(ss) = sei["surfaces"].as_array() {
        for s in ss {
            let (Some(i), Some(y), Some(yb)) = (s["row"].as_u64(), s["y"].as_f64(), s["ybar"].as_f64()) else { continue };
            let i = i as usize;
            if i == stop {
                // the stop is the pupil: exactly the beam for a front stop, sized by size_stop otherwise
                // (plus 1 % and 0.02 mm: an oblique beam lands slightly shifted on a curved stop surface)
                if aim != "stop" {
                    p["rows"][i]["semi_diameter"] = json!(((1.01 * a + 0.02) * 1000.0).round() / 1000.0);
                }
                continue;
            }
            p["rows"][i]["semi_diameter"] = json!(((1.06 * (y.abs() + yb.abs()) + 0.3) * 100.0).round() / 100.0);
        }
    }
    let nrows = p["rows"].as_array().map_or(0, |r| r.len());
    for i in 0..nrows.saturating_sub(2) {
        let m = &p["rows"][i]["material"];
        if mirror || n_of(m, wl) < 1.01 {
            continue;
        }
        let h = p["rows"][i]["semi_diameter"].as_f64().unwrap_or(sd0).max(p["rows"][i + 1]["semi_diameter"].as_f64().unwrap_or(sd0));
        let c = |j: usize| p["rows"][j]["radius"].as_f64().map(|r| 1.0 / r).unwrap_or(0.0);
        let (s1, s2) = (sag(c(i), 0.0, h), sag(c(i + 1), 0.0, h));
        let t = p["rows"][i]["thickness"].as_f64().unwrap_or(0.0);
        if s1.is_finite() && s2.is_finite() && t - s1 + s2 < te {
            p["rows"][i]["thickness"] = json!(t + te - (t - s1 + s2));
        }
    }
    if optimise {
        // the apertures and edges are set: a short re-optimisation (thicknesses of glass stay) for best RMS focus
        let (q, o) = run_opt(&p, &vars, 8)?;
        p = q;
        m_end = o["merit"].clone();
        size_stop(&mut p)?;
    } else {
        refocus(&mut p)?;
    }
    let fo = call(&json!({"cmd": "first_order", "prescription": p, "wl": wl}))?;
    let sp = call(&base(&p, json!({"cmd": "spots"})))?;
    let spots: Vec<Value> = sp["fields"].as_array().cloned().unwrap_or_default().iter().map(|f| json!({"field": f["field"], "rms_um": f["rms"].as_f64().map(|x| x * 1000.0), "airy_um": f["airy"].as_f64().map(|x| x * 1000.0)})).collect();
    Ok(json!({"kind": kind, "prescription": p, "source": src, "wl": wl, "wavelengths": wls, "notes": notes, "first_order": fo, "spots": spots,
        "merit_start": m_start, "merit": m_end, "iterations": its}))
}

fn finding(id: &str, sev: &str, title: String, detail: String, fix: Value) -> Value {
    let mut o = json!({"id": id, "severity": sev, "title": title, "detail": detail});
    if !fix.is_null() {
        o["fix"] = fix;
    }
    o
}

pub(crate) fn run_review(req: &Value) -> Result<Value, String> {
    let p = &req["prescription"];
    let rows = p["rows"].as_array().ok_or("design_review needs a prescription")?;
    let n = rows.len();
    if n < 2 {
        return Err("design_review needs at least one surface and the image".into());
    }
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let lam = wl / 1000.0;
    let mut out: Vec<Value> = vec![];
    // worst RMS spot / Airy radius over the field (from the spot diagrams below; NaN if not computed)
    let mut spot_ratio = f64::NAN;
    let fo = call(&json!({"cmd": "first_order", "prescription": p, "wl": wl}))?;
    let efl = fo["efl"].as_f64();
    let si = call(&json!({"cmd": "stop_info", "prescription": p, "wl": wl})).unwrap_or(Value::Null);
    let epd = si["epd"].as_f64().or(req["source"]["radius"].as_f64().map(|r| 2.0 * r));
    let fno = match (efl, epd) {
        (Some(f), Some(e)) if e > 0.0 => Some(f.abs() / e),
        _ => None,
    };
    let dof = fno.map(|nn| 2.0 * lam * nn * nn);
    match (efl, fno) {
        (Some(f), Some(nn)) => out.push(finding("first_order", "info", format!("f = {f:.3} mm, f/{nn:.2}"), format!("Entrance pupil {:.3} mm; depth of focus ±2λN² = ±{:.4} mm at {:.1} nm.", epd.unwrap_or(f64::NAN), dof.unwrap_or(f64::NAN), wl * 1000.0), Value::Null)),
        _ => out.push(finding("first_order", "warn", "No paraxial focus".into(), "The system is afocal or its axial ray is lost: first-order quantities are undefined.".into(), Value::Null)),
    }
    // focus: against the best RMS focus of the spot diagrams when there is a source, else the paraxial focus
    let t_img = rows[n - 2]["thickness"].as_f64().unwrap_or(0.0);
    if !req["source"].is_object() {
        if let (Some(b), Some(dz)) = (fo["bfl"].as_f64(), dof) {
            if b.abs() > dz.max(1e-4) {
                out.push(finding("focus", "warn", format!("Image plane {:.4} mm from the paraxial focus", -b), format!("Beyond the depth of focus (±{dz:.4} mm): row {} thickness {:.4} mm puts the image at the paraxial focus.", n - 1, t_img + b), json!({"kind": "set", "row": n - 2, "param": "thickness", "value": t_img + b})));
            }
        }
    }
    // spots: diffraction limit and vignetting
    if req["source"].is_object() {
        let mut sr = json!({"cmd": "spots", "prescription": p, "wl": wl, "source": req["source"]});
        if let Some(w) = req.get("wavelengths") {
            sr["wavelengths"] = w.clone();
        }
        sr["source"]["pattern"] = json!("grid");
        if sr["source"]["n"].is_null() {
            sr["source"]["n"] = json!(9);
        }
        if let Ok(sp) = call(&sr) {
            let fs = sp["fields"].as_array().cloned().unwrap_or_default();
            let (mut dl, mut worst, mut wf) = (0usize, 0.0f64, 0usize);
            for (k, f) in fs.iter().enumerate() {
                let (rms, airy) = (f["rms"].as_f64().unwrap_or(f64::NAN), f["airy"].as_f64().unwrap_or(f64::NAN));
                if rms <= airy {
                    dl += 1;
                }
                if rms / airy > worst {
                    worst = rms / airy;
                    wf = k;
                }
                let (l, t) = (f["launched"].as_f64().unwrap_or(0.0), f["through"].as_f64().unwrap_or(0.0));
                if l > 0.0 && t < l {
                    out.push(finding("vignetting", if t < 0.5 * l { "issue" } else { "warn" }, format!("Field {}: {:.0} % of the rays are lost", k + 1, 100.0 * (1.0 - t / l)), "Clipped by an aperture or failed (total internal reflection, missed surface). Enlarge the clear apertures that clip, or accept the vignetting.".into(), Value::Null));
                }
            }
            // best RMS focus (one plane for all fields and wavelengths)
            let mean_rms = fs.iter().filter_map(|f| f["rms"].as_f64()).sum::<f64>() / fs.len().max(1) as f64;
            if let (Some(sh), Some(best), Some(dz)) = (sp["focus_shift"].as_f64(), sp["rms_at_best"].as_f64(), dof) {
                if sh.abs() > dz.max(1e-4) && best < 0.95 * mean_rms {
                    let para = fo["bfl"].as_f64().map(|b| format!(" The paraxial focus is {:.4} mm away.", -b)).unwrap_or_default();
                    out.push(finding("focus", "warn", format!("Image plane {:.4} mm from the best focus", -sh), format!("Refocusing (row {} thickness {:.4} mm) brings the mean RMS spot from {:.2} µm to {:.2} µm.{para}", n - 1, t_img + sh, mean_rms * 1000.0, best * 1000.0), json!({"kind": "set", "row": n - 2, "param": "thickness", "value": t_img + sh})));
                }
            }
            if !fs.is_empty() {
                spot_ratio = worst;
                if dl == fs.len() {
                    out.push(finding("diffraction", "ok", "Diffraction-limited over the field".into(), format!("The RMS spot is inside the Airy radius at all {} field{}.", fs.len(), if fs.len() > 1 { "s" } else { "" }), Value::Null));
                } else {
                    out.push(finding("diffraction", if worst > 5.0 { "warn" } else { "info" }, format!("RMS spot up to {worst:.1}× the Airy radius (field {})", wf + 1), format!("{dl} of {} fields are diffraction-limited.", fs.len()), Value::Null));
                }
            }
        }
    }
    // third order
    if req["source"].is_object() {
        let mut sr = json!({"cmd": "seidel", "prescription": p, "wl": wl, "source": req["source"]});
        if let Some(w) = req.get("wavelengths") {
            sr["wavelengths"] = w.clone();
        }
        if let (Ok(se), Some(nn)) = (call(&sr), fno) {
            let airy = 1.22 * lam * nn;
            let tr = &se["transverse_mm"];
            // blur terms, against the Airy radius (distortion moves the image without blurring it: reported in %)
            let cures: [(&str, &str, &str); 6] = [
                ("spherical", "Spherical aberration", "Bend the lenses (shape factor), split the power over more elements, use a higher-index glass, or an asphere near the stop."),
                ("coma_tangential", "Coma", "Bend the elements or move the stop; symmetry about the stop cancels it."),
                ("astigmatism", "Astigmatism", "Move the stop or bend the elements away from it; a meniscus concentric with the stop helps."),
                ("petzval", "Field curvature (Petzval)", "Add negative power far from the stop or a field flattener near the image; high-index positive and low-index negative glasses reduce the Petzval sum."),
                ("axial_color", "Axial colour", "Achromatise: pair a crown and a flint (φa/V₁ + φb/V₂ = 0)."),
                ("lateral_color", "Lateral colour", "Make the design more symmetric about the stop, or correct colour in each group."),
            ];
            let mut ranked: Vec<(f64, usize)> = cures.iter().enumerate().map(|(i, c)| (tr[c.0].as_f64().unwrap_or(0.0).abs(), i)).collect();
            ranked.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
            // third-order terms are balanced against higher orders in a corrected design: reported when the
            // spot is not diffraction-limited, and as warnings only when it is also poor (> 3 Airy radii)
            let poor = !(spot_ratio <= 3.0);
            for (v, i) in ranked.into_iter().take(2) {
                if v > airy && !(spot_ratio <= 1.0) {
                    let c = cures[i];
                    // the surface contributing most (Seidel sums by surface)
                    let key = match c.0 { "spherical" => "S1", "coma_tangential" => "S2", "astigmatism" => "S3", "petzval" => "S4", "axial_color" => "CL", _ => "CT" };
                    let mut top = (0.0f64, usize::MAX);
                    for s in se["surfaces"].as_array().cloned().unwrap_or_default() {
                        let x = s[key].as_f64().unwrap_or(0.0).abs();
                        if x > top.0 {
                            top = (x, s["row"].as_u64().unwrap_or(0) as usize);
                        }
                    }
                    let at = if top.1 != usize::MAX { format!(" Largest contribution: row {}.", top.1 + 1) } else { String::new() };
                    let bal = if poor { String::new() } else { format!(" (Third order; balanced against higher orders here, the RMS spot is within {spot_ratio:.1} Airy radii.)") };
                    out.push(finding("third_order", if v > 4.0 * airy && poor { "warn" } else { "info" }, format!("{}: {:.4} mm transverse, {:.1}× the Airy radius", c.1, v, v / airy), format!("{}{}{}", c.2, at, bal), Value::Null));
                }
            }
            if let Some(dp) = se["distortion_percent"].as_f64() {
                if dp.abs() > 1.0 {
                    out.push(finding("distortion", "info", format!("Distortion {dp:.2} % at the edge of the field"), "It moves image points without blurring them; a design symmetric about the stop has little.".into(), Value::Null));
                }
            }
            if let (Some(pz), Some(dz)) = (se["longitudinal_mm"]["petzval_focus"].as_f64(), dof) {
                if pz.abs() > dz {
                    out.push(finding("field_curvature", "info", format!("Petzval surface sags {:.4} mm at the edge of the field", pz), format!("More than the depth of focus (±{dz:.4} mm): the image is curved."), Value::Null));
                }
            }
        }
    }
    // geometry: thicknesses, intersecting surfaces, apertures
    let cv = |r: &Value| r["radius"].as_f64().map(|x| 1.0 / x).unwrap_or(0.0);
    let k_of = |r: &Value| r["conic"].as_f64().unwrap_or(0.0);
    for i in 0..n - 1 {
        let (a, b) = (&rows[i], &rows[i + 1]);
        let h = a["semi_diameter"].as_f64().unwrap_or(0.0).max(b["semi_diameter"].as_f64().unwrap_or(0.0));
        if h <= 0.0 || a["mirror"].as_bool().unwrap_or(false) || i + 1 == n - 1 {
            continue;
        }
        let (s1, s2) = (sag(cv(a), k_of(a), a["semi_diameter"].as_f64().unwrap_or(h)), sag(cv(b), k_of(b), b["semi_diameter"].as_f64().unwrap_or(h)));
        if !s1.is_finite() || !s2.is_finite() {
            let j = if s1.is_finite() { i + 1 } else { i };
            out.push(finding("aperture", "issue", format!("Row {}: the clear aperture is larger than the surface", j + 1), "The semi-diameter exceeds the extent of the sphere or conic; reduce it.".into(), Value::Null));
            continue;
        }
        let t = a["thickness"].as_f64().unwrap_or(0.0);
        let edge = t - s1 + s2;
        let glass = n_of(&a["material"], wl) > 1.01;
        if glass {
            if edge < 0.5 {
                out.push(finding("edge", "issue", format!("Row {}: edge thickness {:.3} mm", i + 1, edge), format!("Too thin to make (at least about 0.5–1 mm). Thicken the element to an edge of 1 mm: centre {:.3} mm.", t + 1.0 - edge), json!({"kind": "set", "row": i, "param": "thickness", "value": t + 1.0 - edge})));
            }
            if t < 0.5 {
                out.push(finding("centre", "warn", format!("Row {}: centre thickness {:.3} mm", i + 1, t), "Very thin at the centre: fragile and hard to polish.".into(), Value::Null));
            }
        } else if edge < 0.0 {
            out.push(finding("overlap", "issue", format!("Rows {} and {} intersect at the edge ({:.3} mm)", i + 1, i + 2, edge), format!("Widen the air space to clear the edges by 0.2 mm: {:.3} mm.", t - edge + 0.2), json!({"kind": "set", "row": i, "param": "thickness", "value": t - edge + 0.2})));
        }
    }
    // uncoated surfaces that reflect more than 1 %
    let amb = &p["ambient"];
    let mut bare: Vec<usize> = vec![];
    let mut loss = 1.0;
    let mut nprev = n_of(amb, wl);
    for (i, r) in rows.iter().enumerate().take(n - 1) {
        let nn = n_of(&r["material"], wl);
        let coated = r["coating"]["items"].as_array().map(|a| !a.is_empty()).unwrap_or(false);
        if !r["mirror"].as_bool().unwrap_or(false) && nn.is_finite() && nprev.is_finite() {
            let rf = ((nn - nprev) / (nn + nprev)).powi(2);
            if !coated && rf > 0.01 {
                bare.push(i);
                loss *= 1.0 - rf;
            }
            nprev = nn;
        }
    }
    if !bare.is_empty() {
        out.push(finding("coatings", "warn", format!("{} uncoated surface{} reflect{} more than 1 %", bare.len(), if bare.len() > 1 { "s" } else { "" }, if bare.len() > 1 { "" } else { "s" }),
            format!("Rows {}: together {:.1} % lost to reflection (and ghost light). An anti-reflection coating on each recovers most of it.", bare.iter().map(|i| (i + 1).to_string()).collect::<Vec<_>>().join(", "), 100.0 * (1.0 - loss)),
            json!({"kind": "ar_coat", "rows": bare})));
    }
    let worst = out.iter().map(|f| match f["severity"].as_str().unwrap_or("info") { "issue" => 3, "warn" => 2, "info" => 1, _ => 0 }).max().unwrap_or(0);
    let summary = ["no remarks", "notes only", "worth a look", "needs fixing"][worst];
    Ok(json!({"findings": out, "summary": summary, "efl": efl, "fno": fno}))
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Design assistant";
    // AST-1: the best-form bending minimises third-order spherical aberration (Coddington; Welford, Aberrations of Optical Systems §12.2)
    {
        let n = 1.5168f64;
        let k0 = 2.0 * (n * n - 1.0) / (n + 2.0);
        let s1 = |k: f64| -> f64 {
            let (c1, c2) = (0.01 / (n - 1.0) * (k + 1.0) / 2.0, 0.01 / (n - 1.0) * (k - 1.0) / 2.0);
            let p = json!({"name": "s", "ambient": cat("AIR"), "stop": 0, "rows": [row("", Some(1.0 / c1), 0.01, cat("N-BK7"), None), row("", Some(1.0 / c2), 100.0, cat("AIR"), None), row("", None, 0.0, cat("AIR"), None)]});
            call(&json!({"cmd": "seidel", "prescription": p, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 2.0}})).ok().and_then(|o| o["total"]["S1"].as_f64()).unwrap_or(f64::NAN)
        };
        let (a, b, c) = (s1(k0 - 0.2), s1(k0), s1(k0 + 0.2));
        let ks: Vec<f64> = (0..41).map(|i| k0 - 1.0 + 0.05 * i as f64).collect();
        let best = ks.iter().cloned().min_by(|x, y| s1(*x).abs().partial_cmp(&s1(*y).abs()).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(f64::NAN);
        rep.add("AST-1", g, "Thin N-BK7 singlet (f = 100 mm, object at infinity) bent through shape factors K₀ − 1 … K₀ + 1, third-order spherical aberration S_I", "Minimum at the Coddington best form K₀ = 2(n² − 1)/(n + 2) = 0.740 (Welford, Aberrations of Optical Systems §12.2)", "|K at minimum S_I − K₀| (grid step 0.05)", 0.0, (best - k0).abs(), 0.051,
            &format!("S_I(K₀ − 0.2) = {a:.4e}, S_I(K₀) = {b:.4e}, S_I(K₀ + 0.2) = {c:.4e}"));
    }
    // AST-2: the thin-lens achromat (before optimisation): f and the F–C focal difference
    {
        let o = call(&json!({"cmd": "design_start", "kind": "achromat", "efl": 100.0, "fno": 10.0, "field_deg": 0.0, "optimize": false}));
        let (mut df, mut ef, mut note) = (f64::NAN, f64::NAN, String::new());
        if let Ok(o) = o {
            let p = &o["prescription"];
            let f = |wl: f64| call(&json!({"cmd": "first_order", "prescription": p, "wl": wl})).ok().and_then(|v| v["efl"].as_f64()).unwrap_or(f64::NAN);
            let (ff, fd, fc) = (f(FL), f(DL), f(CL));
            df = (ff - fc).abs() / fd;
            ef = (fd / 100.0 - 1.0).abs();
            // a singlet of the same power for comparison: f_F − f_C ≈ f/V
            note = format!("f_d = {fd:.3} mm, f_F − f_C = {:.4} mm (a singlet: ≈ f/V = {:.2} mm)", ff - fc, 100.0 / 64.17);
        }
        rep.add("AST-2", g, "Cemented N-BK7 / N-F2 achromat from the thin-lens condition φa/V₁ + φb/V₂ = 0 (f = 100 mm, before optimisation, real thicknesses)", "F and C focal lengths nearly equal (thick-lens residue ≪ a singlet's f/V ≈ 1.6 mm); f within the thick-lens correction (2 %)", "|f_F − f_C|/f + max(0, |f_d/100 − 1| − 0.02)", 0.0, df + (ef - 0.02).max(0.0), 2e-3, &note);
    }
    // AST-3: paraboloid on axis
    {
        let o = call(&json!({"cmd": "design_start", "kind": "paraboloid", "efl": 200.0, "fno": 4.0, "field_deg": 0.0}));
        let rms = o.ok().and_then(|o| o["spots"][0]["rms_um"].as_f64()).unwrap_or(f64::NAN);
        rep.add("AST-3", g, "Paraboloidal mirror f = 200 mm, f/4, on axis", "A paraboloid images an axial point at infinity perfectly (Descartes; no spherical aberration of any order)", "RMS spot (µm)", 0.0, rms, 1e-6, "");
    }
    // AST-4: the review finds what is wrong and does not complain about a good design
    {
        let bad = json!({"name": "bad", "ambient": cat("AIR"), "stop": 0, "rows": [row("", Some(30.0), 2.0, cat("N-SF11"), Some(14.0)), row("", Some(-80.0), 0.1, cat("AIR"), Some(14.0)), row("", Some(-60.0), 3.0, cat("N-BK7"), Some(12.0)), row("", Some(-200.0), 40.0, cat("AIR"), Some(12.0)), row("", None, 0.0, cat("AIR"), None)]});
        let src = json!({"kind": "collimated", "fields": [[0, 0], [0, 3]], "radius": 9});
        let r = call(&json!({"cmd": "design_review", "prescription": bad, "wl": 0.5876, "source": src})).unwrap_or(Value::Null);
        let ids: Vec<String> = r["findings"].as_array().cloned().unwrap_or_default().iter().filter(|f| f["severity"] != json!("info") && f["severity"] != json!("ok")).filter_map(|f| f["id"].as_str().map(|s| s.to_string())).collect();
        let want = ["focus", "edge", "coatings"];
        let missing = want.iter().filter(|w| !ids.iter().any(|i| i == *w)).count();
        let par = call(&json!({"cmd": "design_start", "kind": "paraboloid", "efl": 100.0, "fno": 6.0, "field_deg": 0.2})).unwrap_or(Value::Null);
        let rv = call(&json!({"cmd": "design_review", "prescription": par["prescription"], "wl": par["wl"], "wavelengths": par["wavelengths"], "source": par["source"]})).unwrap_or(Value::Null);
        let spurious = rv["findings"].as_array().cloned().unwrap_or_default().iter().filter(|f| f["severity"] == json!("warn") || f["severity"] == json!("issue")).count();
        rep.add("AST-4", g, "Design review of a fast lens with a knife-edge element, a defocused image and bare N-SF11, and of a generated f/6 paraboloid", "The first is flagged for focus, edge thickness and coatings (each with a fix); the second has no warnings", "findings missed + spurious warnings", 0.0, (missing + spurious) as f64, 0.5,
            &format!("flagged: {}", ids.join(", ")));
    }
}
