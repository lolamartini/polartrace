//! `thermal_sweep`: a design over a range of soak temperatures.
//!
//! Each temperature T sets the prescription's `thermal` block (soak at T,
//! reference t_ref, mount expansion α_m) and uses [`Prescription::at_temperature`]:
//! glasses with thermal data take the Schott dn/dT model and expand with their
//! own α, air spaces grow with the mount. Optional stresses that scale with
//! ΔT = T − t_ref:
//!
//! * `mount_stress`: per row, a radial stress birefringence b = c·|ΔT| (nm/cm
//!   at the semi-diameter, r² profile), c in nm/cm/K from a mount model or a
//!   measurement (CTE mismatch between a lens and its cell);
//! * `gradient`: per row, a radial temperature difference ΔT_edge = g·ΔT
//!   (transient soak), turned into stress birefringence as for
//!   `thermal_gradient`.
//!
//! At each temperature: EFL, BFL, the best-focus shift from the nominal image
//! plane (all fields, least squares over the ray bundle) and its change from the
//! reference temperature (`focus_change`, which sets the drift and the athermal test), RMS spot at the fixed
//! image plane and refocused, and (with `polarization` or any stress) the
//! RMS and peak retardance over the pupil of the first field, with the RMS
//! wavefront error. Slopes are least-squares lines in T. The depth of focus is
//! ±λ/(2 NA²) (Rayleigh quarter wave), NA from the spot bundle at t_ref.
//!
//! Thin-lens check: d(ln f)/dT = α_g − (dn/dT)/(n − 1), and a singlet in a mount
//! of expansion α_m holds focus when α_m equals that slope.
use super::*;

fn temps(req: &Value) -> Result<Vec<f64>, String> {
    if let Some(a) = req["temperatures"].as_array() {
        let v: Vec<f64> = a.iter().filter_map(|x| x.as_f64()).collect();
        if v.is_empty() {
            return Err("temperatures is empty".into());
        }
        return Ok(v);
    }
    let from = req["from_c"].as_f64().unwrap_or(-20.0);
    let to = req["to_c"].as_f64().unwrap_or(60.0);
    let steps = req["steps"].as_u64().unwrap_or(8).clamp(1, 200) as usize;
    Ok((0..=steps).map(|i| from + (to - from) * i as f64 / steps as f64).collect())
}

pub(crate) fn slope(x: &[f64], y: &[f64]) -> f64 {
    let pts: Vec<(f64, f64)> = x.iter().zip(y).filter(|(a, b)| a.is_finite() && b.is_finite()).map(|(a, b)| (*a, *b)).collect();
    let n = pts.len() as f64;
    if pts.len() < 2 {
        return f64::NAN;
    }
    let mx = pts.iter().map(|p| p.0).sum::<f64>() / n;
    let my = pts.iter().map(|p| p.1).sum::<f64>() / n;
    let sxx: f64 = pts.iter().map(|p| (p.0 - mx).powi(2)).sum();
    let sxy: f64 = pts.iter().map(|p| (p.0 - mx) * (p.1 - my)).sum();
    if sxx > 0.0 { sxy / sxx } else { f64::NAN }
}

fn num(v: &Value) -> Value {
    match v.as_f64() {
        Some(x) if x.is_finite() => json!(x),
        _ => Value::Null,
    }
}

pub fn run(req: &Value) -> Result<Value, String> {
    let p0 = req["prescription"].clone();
    if !p0.is_object() {
        return Err("prescription is required".into());
    }
    let ts = temps(req)?;
    let th0 = &p0["thermal"];
    let tref = req["reference_c"].as_f64().or(th0["reference_c"].as_f64()).unwrap_or(20.0);
    let mcte = req["mount_cte"].as_f64().or(th0["mount_cte"].as_f64()).unwrap_or(23.6e-6);
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let nrows = p0["rows"].as_array().map(|a| a.len()).unwrap_or(0);
    let row_list = |k: &str| -> Result<Vec<(usize, f64)>, String> {
        let mut v = vec![];
        if let Some(a) = req[k].as_array() {
            for e in a {
                let r = e["row"].as_u64().ok_or(format!("{k}: each entry needs a row"))? as usize;
                if r >= nrows {
                    return Err(format!("{k}: row {r} is out of range"));
                }
                let c = e[if k == "mount_stress" { "nm_per_cm_per_k" } else { "k_per_k" }].as_f64().ok_or(format!("{k}: row {r} needs {}", if k == "mount_stress" { "nm_per_cm_per_k" } else { "k_per_k" }))?;
                v.push((r, c));
            }
        }
        Ok(v)
    };
    let ms = row_list("mount_stress")?;
    let gr = row_list("gradient")?;
    let pol = req["polarization"].as_bool().unwrap_or(false) || !ms.is_empty() || !gr.is_empty();
    let pupil_n = req["pupil_n"].as_u64().map(|n| (n as usize).max(3) | 1).unwrap_or(11);
    let mut src = req["source"].clone();
    if src.is_null() {
        src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 1.0, "n": 7});
    }
    let mut rows_out = vec![];
    let mut na_ref = f64::NAN;
    for &t in &ts {
        let dt = t - tref;
        let mut p = p0.clone();
        p["thermal"] = json!({"temperature_c": t, "reference_c": tref, "mount_cte": mcte});
        for &(r, c) in &ms {
            let sd = p["rows"][r]["semi_diameter"].as_f64().unwrap_or(10.0);
            p["rows"][r]["stress"] = json!({"kind": "radial", "nm_per_cm": c * dt.abs(), "angle_deg": 0.0, "radius": sd, "power": 2.0});
        }
        for &(r, g) in &gr {
            if p["rows"][r]["stress"].is_null() {
                let mut tg = p["rows"][r]["thermal_gradient"].clone();
                if !tg.is_object() {
                    tg = json!({});
                }
                tg["delta_k"] = json!(g * dt);
                p["rows"][r]["thermal_gradient"] = tg;
            }
        }
        let fo = super::handle_req(&json!({"cmd": "first_order", "prescription": p, "wl": wl}))?;
        let sp = super::handle_req(&json!({"cmd": "spots", "prescription": p, "wl": wl, "source": src, "track": {"polarization": false}}))?;
        let fields = sp["fields"].as_array().cloned().unwrap_or_default();
        let mean = |k: &str| {
            let v: Vec<f64> = fields.iter().filter_map(|f| f[k].as_f64()).collect();
            if v.is_empty() { f64::NAN } else { v.iter().sum::<f64>() / v.len() as f64 }
        };
        let rms_fixed = mean("rms");
        if (t - tref).abs() < 1e-9 || !na_ref.is_finite() {
            let na = mean("na");
            if (t - tref).abs() < 1e-9 || na_ref.is_nan() {
                na_ref = na;
            }
        }
        let mut o = json!({"temperature_c": t, "efl": num(&fo["efl"]), "bfl": num(&fo["bfl"]), "focus_shift": num(&sp["focus_shift"]),
            "rms_spot": if rms_fixed.is_finite() { json!(rms_fixed) } else { Value::Null }, "rms_spot_refocused": num(&sp["rms_at_best"]),
            "through": fields.iter().map(|f| f["through"].as_u64().unwrap_or(0)).sum::<u64>()});
        if pol {
            let mut s1 = src.clone();
            if let Some(fs) = s1["fields"].as_array().and_then(|a| a.first()).cloned() {
                s1["fields"] = json!([fs]);
            }
            let jp = super::handle_req(&json!({"cmd": "jones_pupil", "prescription": p, "wl": wl, "wavelengths": [wl], "source": s1, "n": pupil_n}))?;
            let rs: Vec<f64> = jp["points"].as_array().map(|a| a.iter().filter_map(|q| q["retardance_deg"].as_f64()).collect()).unwrap_or_default();
            let (rr, rm) = if rs.is_empty() { (f64::NAN, f64::NAN) } else { ((rs.iter().map(|x| x * x).sum::<f64>() / rs.len() as f64).sqrt(), rs.iter().cloned().fold(0.0, f64::max)) };
            o["retardance_rms_deg"] = if rr.is_finite() { json!(rr) } else { Value::Null };
            o["retardance_max_deg"] = if rm.is_finite() { json!(rm) } else { Value::Null };
            o["wavefront_rms_waves"] = num(&jp["rms_waves"]);
        }
        rows_out.push(o);
    }
    let col = |rs: &Vec<Value>, k: &str| -> Vec<f64> { rs.iter().map(|r| r[k].as_f64().unwrap_or(f64::NAN)).collect() };
    let efl = col(&rows_out, "efl");
    let fs = col(&rows_out, "focus_shift");
    let iref = ts.iter().enumerate().min_by(|a, b| (a.1 - tref).abs().total_cmp(&(b.1 - tref).abs())).map(|x| x.0).unwrap_or(0);
    let efl_ref = efl[iref];
    let fs_ref = fs[iref];
    let fs: Vec<f64> = fs.iter().map(|x| x - fs_ref).collect();
    for (r, x) in rows_out.iter_mut().zip(&fs) {
        r["focus_change"] = num(&json!(x));
    }
    let dof = if na_ref > 0.0 { wl * 1e-3 / (2.0 * na_ref * na_ref) } else { f64::NAN };
    let span = fs.iter().filter(|x| x.is_finite()).fold(0.0f64, |m, x| m.max(x.abs()));
    let efl_ppm = slope(&ts, &efl) / efl_ref * 1e6;
    let mut warnings: Vec<String> = vec![];
    if dof.is_finite() && span > dof {
        warnings.push(format!("focus moves {:.1} µm over the range, beyond the ±{:.1} µm depth of focus", span * 1e3, dof * 1e3));
    }
    if !p0["rows"].as_array().is_some_and(|a| a.iter().any(|r| serde_json::from_value::<pt_core::material::Material>(r["material"].clone()).ok().and_then(|m: pt_core::material::Material| m.thermal()).is_some())) {
        warnings.push("no glass in the design has thermal data (dn/dT); only the mount expands".into());
    }
    let mut summary = json!({"reference_c": tref, "mount_cte": mcte, "efl_ref": num(&json!(efl_ref)),
        "efl_ppm_per_k": num(&json!(efl_ppm)), "focus_um_per_k": num(&json!(slope(&ts, &fs) * 1e3)),
        "max_focus_shift_mm": span, "na": num(&json!(na_ref)), "depth_of_focus_mm": num(&json!(dof)), "athermal": dof.is_finite() && span <= dof});
    if pol {
        let r: Vec<f64> = rows_out.iter().map(|q| q["retardance_max_deg"].as_f64().unwrap_or(f64::NAN)).collect();
        summary["retardance_max_deg"] = num(&json!(r.iter().filter(|x| x.is_finite()).fold(0.0f64, |m, x| m.max(*x))));
    }
    Ok(json!({"rows": rows_out, "summary": summary, "warnings": warnings}))
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Thermal sweep";
    let bk7 = json!({"Catalog": {"name": "N-BK7"}});
    let air = json!({"Constant": {"n": 1.0, "k": 0}});
    let row = |r: Value, t: f64, m: &Value, sd: Value| json!({"name": "", "radius": r, "conic": 0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "mirror": false});
    // a thin equiconvex N-BK7 singlet, f ≈ 100 mm at 587.6 nm
    let wl = 0.5876;
    let n20 = pt_core::material::Material::builtin("N-BK7").unwrap().index(wl).re;
    let rr = 2.0 * (n20 - 1.0) * 100.0;
    let p = json!({"name": "singlet", "ambient": air, "rows": [row(json!(rr), 1.0, &bk7, json!(12)), row(json!(-rr), 99.9, &air, json!(12)), row(Value::Null, 0.0, &air, Value::Null)]});
    // dn/dT from the Schott model at the reference (central difference of the thermal material)
    let td = pt_core::material::Material::builtin("N-BK7").unwrap();
    let data = pt_core::material::Material::Catalog { name: "N-BK7".into() }.thermal().unwrap();
    let nt = |dt: f64| pt_core::material::Material::Thermal { base: Box::new(td.clone()), dt, data }.index(wl).re;
    let dndt = (nt(1.0) - nt(-1.0)) / 2.0;
    let pred = (data.cte - dndt / (n20 - 1.0)) * 1e6;
    let src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 3.0, "n": 9});
    let o = run(&json!({"prescription": p, "wl": wl, "source": src, "temperatures": [-20, 0, 20, 40, 60]})).unwrap_or(json!({}));
    let got = o["summary"]["efl_ppm_per_k"].as_f64().unwrap_or(f64::NAN);
    rep.add("TSW-1", g, "Thin N-BK7 singlet (f ≈ 100 mm, 1 mm thick) soaked −20 … 60 °C: EFL slope against the thin-lens thermo-optic coefficient", "d ln f/dT = α − (dn/dT)/(n − 1)", "ppm/K", pred, got, 0.02 * pred.abs(),
        &format!("dn/dT = {:.3e}/K, n = {n20:.5}", dndt));
    // THM-2: the same lens in a mount whose expansion equals that slope holds focus
    let a = pred * 1e-6;
    let o2 = run(&json!({"prescription": p, "wl": wl, "source": src, "temperatures": [-20, 0, 20, 40, 60], "mount_cte": a})).unwrap_or(json!({}));
    let o3 = run(&json!({"prescription": p, "wl": wl, "source": src, "temperatures": [-20, 0, 20, 40, 60]})).unwrap_or(json!({}));
    let s2 = o2["summary"]["focus_um_per_k"].as_f64().unwrap_or(f64::NAN);
    let s3 = o3["summary"]["focus_um_per_k"].as_f64().unwrap_or(f64::NAN);
    rep.add("TSW-2", g, "The singlet in a mount with α_m = d ln f/dT (passive athermalisation) against an aluminium mount", "Focus drift ≈ 0 (vs f(slope − α_Al))", "µm/K", 0.0, s2, 0.02 * s3.abs(),
        &format!("aluminium mount {s3:.3} µm/K (thin-lens {:.3}); matched mount {s2:.4} µm/K", 100.0 * (a - 23.6e-6) * 1e3));
    // TSW-3: a mount-stress coefficient on a 5 mm N-BK7 window: edge retardance b(ΔT)·t at the rim (radial r² profile)
    let win = json!({"name": "window", "ambient": air, "rows": [row(Value::Null, 5.0, &bk7, json!(12)), row(Value::Null, 10.0, &air, json!(14)), row(Value::Null, 0.0, &air, Value::Null)]});
    let o4 = run(&json!({"prescription": win, "wl": wl, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 11.999, "n": 9}, "temperatures": [20, 60], "pupil_n": 9,
        "mount_stress": [{"row": 0, "nm_per_cm_per_k": 0.25}]})).unwrap_or(json!({}));
    let r20 = o4["rows"][0]["retardance_max_deg"].as_f64().unwrap_or(f64::NAN);
    let r60 = o4["rows"][1]["retardance_max_deg"].as_f64().unwrap_or(f64::NAN);
    let exp = 0.25 * 40.0 * 0.5 * (11.999f64 / 12.0).powi(2) / (wl * 1e3) * 360.0;
    rep.add("TSW-3", g, "Mount stress 0.25 nm/cm/K on a 5 mm N-BK7 window (radial, r² to the 12 mm rim), 40 K above reference: peak pupil retardance", "δ = 360°·b·t/λ at the rim (b = 10 nm/cm, t = 0.5 cm); zero at the reference temperature", "deg", exp, r60 + r20.abs() * 1e6, 2e-3 * exp,
        &format!("{r60:.5}° at 60 °C, {r20:.2e}° at 20 °C"));
}
