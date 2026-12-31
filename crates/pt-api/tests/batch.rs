//! `trace_batch` and `gpu_info`: the batch tracer agrees with the full tracer, and the request is checked.
use serde_json::{json, Value};

fn call(v: Value) -> Value {
    serde_json::from_str(&pt_api::call(&v.to_string())).unwrap()
}

/// A triplet from `design_start`, with a small grid of rays per field.
fn triplet(n: u64) -> Value {
    let d = call(json!({"cmd": "design_start", "kind": "triplet", "efl": 50, "fno": 4, "field_deg": 20}));
    assert!(d.get("error").is_none(), "{d}");
    let mut src = d["source"].clone();
    src["n"] = json!(n);
    src["pattern"] = json!("grid");
    json!({"prescription": d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"], "source": src})
}

fn with(base: &Value, extra: Value) -> Value {
    let mut r = base.clone();
    for (k, v) in extra.as_object().unwrap() {
        r[k] = v.clone();
    }
    r
}

#[test]
fn cpu_f64_matches_trace() {
    let base = triplet(7);
    let full = call(with(&base, json!({"cmd": "trace"})));
    let batch = call(with(&base, json!({"cmd": "trace_batch", "output": "rays"})));
    assert!(batch.get("error").is_none(), "{batch}");
    let (a, b) = (full["rays"].as_array().unwrap(), batch["rays"].as_array().unwrap());
    assert_eq!(a.len(), b.len());
    assert!(!a.is_empty());
    let mut compared = 0;
    for (f, g) in a.iter().zip(b) {
        let full_ok = f["status"] == "ok" || f["status"] == "Ok";
        let batch_ok = g["status"] == "ok";
        assert_eq!(full_ok, batch_ok, "fate differs: {} vs {}", f["status"], g["status"]);
        assert_eq!(f["field_index"], g["field_index"]);
        if !full_ok {
            continue;
        }
        let last = f["points"].as_array().unwrap().last().unwrap();
        for i in 0..3 {
            let d = last[i].as_f64().unwrap() - g["r"][i].as_f64().unwrap();
            assert!(d.abs() < 1e-9, "position differs by {d} mm");
        }
        compared += 1;
    }
    assert!(compared > 10);
}

#[test]
fn every_cpu_precision_is_checked_against_dd() {
    let base = triplet(5);
    for (p, bound) in [("f32", 1e-3), ("df64", 1e-10), ("f64", 1e-11), ("qf128", 1e-24), ("dd", 1e-26)] {
        let r = call(with(&base, json!({"cmd": "trace_batch", "precision": p, "check": true, "output": "summary"})));
        assert!(r.get("error").is_none(), "{p}: {r}");
        assert_eq!(r["precision"], p);
        assert!(r.get("rays").is_none());
        let c = &r["check"];
        // this grid aims rays at the very edge of the stop: f32's wider edge tolerance (256 roundoffs)
        // keeps them from being decided by rounding, so every precision agrees with dd on every fate
        assert_eq!(c["fates_differ"], 0, "{p}");
        let dr = c["max_dr_mm"].as_f64().unwrap();
        assert!(dr <= bound, "{p}: max |Δr| {dr} mm > {bound}");
        assert!(!r["spots"].as_array().unwrap().is_empty());
    }
}

#[test]
fn high_precision_rays_carry_low_words() {
    let r = call(with(&triplet(3), json!({"cmd": "trace_batch", "precision": "qf128", "output": "rays"})));
    let ray = &r["rays"][0];
    assert!(ray["r_lo"].is_array() && ray["opl_lo"].is_number(), "{ray}");
}

#[test]
fn bad_requests_are_refused() {
    let base = triplet(3);
    for (extra, needle) in [
        (json!({"backend": "tpu"}), "unknown backend"),
        (json!({"precision": "f16"}), "precision"),
        (json!({"output": "pictures"}), "unknown output"),
    ] {
        let r = call(with(&base, with(&json!({"cmd": "trace_batch"}), extra)));
        let e = r["error"].as_str().unwrap_or_default();
        assert!(e.contains(needle), "expected '{needle}' in {r}");
    }
}

#[test]
fn unsupported_surfaces_are_refused() {
    let mut base = triplet(3);
    let row = &mut base["prescription"]["rows"][1];
    row["crystal"] = json!({"kind": "uniaxial", "indices": [{"Constant": {"n": 1.544, "k": 0.0}}, {"Constant": {"n": 1.553, "k": 0.0}}], "axis": [0.0, 1.0, 0.0]});
    let r = call(with(&base, json!({"cmd": "trace_batch"})));
    let e = r["error"].as_str().unwrap_or_default();
    assert!(e.contains("full tracer"), "{r}");
}

#[test]
fn gpu_info_answers() {
    let r = call(json!({"cmd": "gpu_info"}));
    assert!(r["available"].is_boolean(), "{r}");
}

// ── the optimizer with the batch tracer (`backend`, `precision`) ──

fn opt_request(base: &Value) -> Value {
    let vars: Vec<Value> = (0..6).map(|row| json!({"row": row, "param": "curvature"})).chain([json!({"row": 1, "param": "thickness", "min": 0.5})]).collect();
    with(base, json!({"cmd": "optimize", "variables": vars, "operands": {"efl": {"value": 50, "weight": 100}}, "max_iter": 6}))
}

#[test]
fn optimizer_batch_cpu_matches_full_tracer() {
    let req = opt_request(&triplet(7));
    let full = call(with(&req, json!({"backend": "full"})));
    assert!(full.get("error").is_none(), "{full}");
    assert!(full.get("precision").is_none() && full["backend"] == "full");
    let mf = full["merit"].as_f64().unwrap();
    // the default: the batch tracer in f64, which gives the full tracer's answer here
    let auto = call(req.clone());
    assert!(auto["backend"] == "cpu" && auto["backend_auto"] == true, "{auto}");
    assert!(((auto["merit"].as_f64().unwrap() - mf) / mf).abs() < 1e-9);
    for (p, rel) in [("f64", 1e-9), ("dd", 1e-9), ("qf128", 1e-9), ("df64", 1e-6), ("f32", 0.1)] {
        let r = call(with(&req, json!({"backend": "cpu", "precision": p})));
        assert!(r.get("error").is_none(), "{p}: {r}");
        assert_eq!(r["precision"], p);
        assert_eq!(r["backend"], "cpu");
        let m = r["merit"].as_f64().unwrap();
        assert!(m < r["merit_start"].as_f64().unwrap());
        assert!(((m - mf) / mf).abs() < rel, "{p}: merit {m} vs full tracer {mf}");
    }
}

#[test]
fn optimizer_batch_gpu_matches_cpu() {
    if call(json!({"cmd": "gpu_info"}))["available"] != true {
        eprintln!("no GPU adapter: skipped");
        return;
    }
    let req = opt_request(&triplet(5));
    for p in ["f32", "df64"] {
        let cpu = call(with(&req, json!({"backend": "cpu", "precision": p})));
        let gpu = call(with(&req, json!({"backend": "gpu", "precision": p})));
        assert!(gpu.get("error").is_none(), "{gpu}");
        let (a, b) = (cpu["merit"].as_f64().unwrap(), gpu["merit"].as_f64().unwrap());
        // f32: the GPU's square root and division need not round as the CPU's do, and an f32
        // merit's finite differences amplify that (the CPU f32 merit is itself 10 % from the full tracer's)
        let rel = if p == "f32" { 1e-2 } else { 1e-6 };
        assert!(((a - b) / a).abs() < rel, "{p}: cpu {a} gpu {b}");
    }
    let r = call(with(&req, json!({"backend": "gpu", "precision": "f64"})));
    assert!(r["error"].as_str().unwrap_or_default().contains("GPU backend has no 'f64'"), "{r}");
}

/// The triplet with a quarter-wave MgF₂ layer on every surface.
fn coated(n: u64) -> Value {
    let mut base = triplet(n);
    let ar = json!({"name": "ar", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 1.38, "k": 0}}}, "thickness": {"Qwot": {"at_um": 0.55}}, "label": ""}}]});
    let rows = base["prescription"]["rows"].as_array_mut().unwrap();
    let last = rows.len() - 1;
    for r in &mut rows[..last] {
        r["coating"] = ar.clone();
    }
    base
}

#[test]
fn trace_batch_polarization_matches_pupil() {
    let base = coated(5);
    let full = call(with(&base, json!({"cmd": "pupil"})));
    let batch = call(with(&base, json!({"cmd": "trace_batch", "polarization": true, "output": "rays", "check": true})));
    assert!(batch.get("error").is_none(), "{batch}");
    let (a, b) = (full["points"].as_array().unwrap(), batch["rays"].as_array().unwrap());
    assert_eq!(a.len(), b.len());
    let mut compared = 0;
    for (f, g) in a.iter().zip(b) {
        if f["ok"] != true {
            continue;
        }
        for key in ["transmission", "diattenuation", "retardance_deg"] {
            let d = f[key].as_f64().unwrap() - g[key].as_f64().unwrap();
            assert!(d.abs() < 1e-11, "{key} differs by {d}");
        }
        compared += 1;
    }
    assert!(compared > 50, "{compared} rays");
    let pol = &batch["polarization"];
    assert!(pol["transmission_mean"].as_f64().unwrap() > 0.9 && pol["diattenuation_mean"].as_f64().unwrap() > 0.0, "{pol}");
    assert!(batch["check"]["max_dprt"].as_f64().unwrap() < 1e-13, "{}", batch["check"]);
    // without `polarization` there are no polarization figures
    let geo = call(with(&base, json!({"cmd": "trace_batch", "output": "rays"})));
    assert!(geo.get("polarization").is_none() && geo["rays"][0].get("transmission").is_none());
}

#[test]
fn trace_batch_polarization_on_gpu() {
    if call(json!({"cmd": "gpu_info"}))["available"] != true {
        eprintln!("no GPU adapter: skipped");
        return;
    }
    let base = coated(5);
    for (p, bound) in [("df64", 1e-12), ("qf128", 1e-25)] {
        let r = call(with(&base, json!({"cmd": "trace_batch", "backend": "gpu", "precision": p, "polarization": true, "check": true, "output": "summary"})));
        assert!(r.get("error").is_none(), "{p}: {r}");
        assert!(r["check"]["max_dprt"].as_f64().unwrap() < bound, "{p}: {}", r["check"]);
        assert!(r["check"]["max_dflux"].as_f64().unwrap() < bound, "{p}: {}", r["check"]);
    }
}

#[test]
fn optimizer_batch_takes_polarization_operands() {
    let mut req = opt_request(&coated(5));
    req["operands"] = json!({"efl": {"value": 50, "weight": 100}, "retardance": {"value": 0, "weight": 10}, "diattenuation": {"value": 0, "weight": 100}, "transmission_min": {"value": 0.99, "weight": 10}});
    // two iterations: this merit is flat enough that one rounding apart grows by ~10³ per step
    req["max_iter"] = json!(2);
    let full = call(with(&req, json!({"backend": "full"})));
    assert!(full.get("error").is_none(), "{full}");
    let (m0, mf) = (full["merit_start"].as_f64().unwrap(), full["merit"].as_f64().unwrap());
    // (so the final merits are held to the start's bound times 10⁶ and a little: how far apart they end
    // depends on the machine's maths library, 1.4e-9 in dd on one and under 1e-9 on another)
    for (p, rel0, rel) in [("f64", 1e-13, 1e-7), ("dd", 1e-12, 1e-7), ("qf128", 1e-12, 1e-7), ("df64", 1e-11, 1e-5)] {
        let r = call(with(&req, json!({"backend": "cpu", "precision": p})));
        assert!(r.get("error").is_none(), "{p}: {r}");
        let s = r["merit_start"].as_f64().unwrap();
        assert!(((s - m0) / m0).abs() < rel0, "{p}: start {s} vs full tracer {m0}");
        let m = r["merit"].as_f64().unwrap();
        assert!(m < s && ((m - mf) / mf).abs() < rel, "{p}: merit {m} vs full tracer {mf}");
    }
    for k in ["dia_mean", "t_mean", "ret_rms_deg"] {
        assert!(full["start"][k].as_f64().unwrap() > 0.0, "{k}");
    }
    // a surface whose polarization the batch tracer cannot follow
    let mut stressed = req.clone();
    stressed["prescription"]["rows"][0]["stress"] = json!({"kind": "uniform", "nm_per_cm": 20.0, "angle_deg": 30.0});
    let r = call(with(&stressed, json!({"precision": "dd"})));
    assert!(r["error"].as_str().unwrap_or_default().contains("needs the full tracer for polarization"), "{r}");
}

#[test]
fn optimizer_batch_refuses_unknowns() {
    let req = opt_request(&triplet(3));
    let r = call(with(&req, json!({"backend": "quantum"})));
    assert!(r["error"].as_str().unwrap_or_default().contains("unknown backend"), "{r}");
    let r = call(with(&req, json!({"precision": "f8"})));
    assert!(r["error"].as_str().unwrap_or_default().contains("unknown precision"), "{r}");
}

#[test]
fn global_and_tolerance_take_the_batch_tracer() {
    let base = triplet(5);
    let g = call(with(&opt_request(&base), json!({"cmd": "global_optimize", "backend": "cpu", "precision": "dd", "max_iter": 3, "trials": 2, "seed": 1})));
    assert!(g.get("error").is_none(), "{g}");
    let t = call(with(&base, json!({"cmd": "tolerance", "n": 3, "backend": "cpu", "precision": "df64",
        "compensators": [{"row": 5, "param": "thickness"}], "tolerances": {"radius_frac": 0.002, "thickness_mm": 0.02, "decenter_mm": 0, "tilt_deg": 0, "index": 0}})));
    assert!(t.get("error").is_none(), "{t}");
    let bad = call(with(&base, json!({"cmd": "tolerance", "n": 3, "backend": "tpu", "compensators": [{"row": 5, "param": "thickness"}], "tolerances": {"radius_frac": 0.002}})));
    assert!(bad.to_string().contains("unknown backend"), "{bad}");
}

#[test]
fn rays_aimed_on_the_gpu_land_where_cpu_aimed_rays_do() {
    if call(json!({"cmd": "gpu_info"}))["available"] != true {
        eprintln!("no GPU adapter: skipped");
        return;
    }
    // enough rays that the Newton rounds reach the GPU (rounds under AIM_GPU_MIN_RAYS stay on the CPU)
    let base = with(&triplet(40), json!({"cmd": "trace_batch", "output": "rays", "backend": "gpu", "precision": "df64"}));
    let on_gpu = call(with(&base, json!({"gpu_aim": true})));
    let on_cpu = call(base.clone());
    assert!(on_gpu.get("error").is_none(), "{on_gpu}");
    let (a, b) = (on_gpu["rays"].as_array().unwrap(), on_cpu["rays"].as_array().unwrap());
    assert_eq!(a.len(), b.len());
    let mut ok = 0;
    for (x, y) in a.iter().zip(b) {
        assert_eq!(x["status"], y["status"]);
        if x["status"] == "ok" {
            for i in 0..3 {
                let d = (x["r"][i].as_f64().unwrap() - y["r"][i].as_f64().unwrap()).abs();
                // the aim asks for 1e-10 mm at the stop; df64 places a ray to about 1e-12 mm
                assert!(d < 1e-9, "{d} mm");
            }
            ok += 1;
        }
    }
    assert!(ok > 100);
    // the optimizer: the same merit with the rays aimed on the GPU or the CPU
    let req = with(&opt_request(&triplet(8)), json!({"backend": "gpu", "precision": "df64"}));
    let (g, c) = (call(with(&req, json!({"gpu_aim": true}))), call(req.clone()));
    // before any step the merits agree closely; after the steps to df64's level (the Jacobian's
    // finite differences see the aims' last digits, as in optimizer_batch_gpu_matches_cpu)
    let (sg, sc) = (g["merit_start"].as_f64().unwrap(), c["merit_start"].as_f64().unwrap());
    assert!(((sg - sc) / sc).abs() < 1e-10, "start: gpu aim {sg} vs cpu aim {sc}");
    let (mg, mc) = (g["merit"].as_f64().unwrap(), c["merit"].as_f64().unwrap());
    assert!(((mg - mc) / mc).abs() < 1e-6, "gpu aim {mg} vs cpu aim {mc}");
    let bad = call(with(&req, json!({"gpu_aim": "yes"})));
    assert!(bad["error"].as_str().unwrap_or_default().contains("gpu_aim"), "{bad}");
}

/// Tolerancing through the batch tracer: every build's figures (nominal, the
/// sensitivity table, the Monte Carlo) in one call, matching the full tracer.
#[test]
fn tolerance_figures_through_the_batch_tracer_match_the_full_tracer() {
    let base = triplet(5);
    let req = |extra: Value| {
        call(with(&base, with(&json!({"cmd": "tolerance", "n": 5, "tolerances": {"radius_frac": 0.002, "thickness_mm": 0.02, "decenter_mm": 0.01, "tilt_deg": 0.01, "index": 0.0005, "coating_frac": 0.02},
            "monte_carlo": {"trials": 12, "seed": 3}, "polarization": {"jones": [[1, 0], [0, 0]]}}), extra)))
    };
    let full = req(json!({}));
    assert!(full.get("error").is_none(), "{full}");
    let mut runs = vec![("cpu f64", req(json!({"backend": "cpu", "precision": "f64"})), 1e-9), ("cpu qf128", req(json!({"backend": "cpu", "precision": "qf128"})), 1e-9)];
    if call(json!({"cmd": "gpu_info"}))["available"] == true {
        runs.push(("gpu df64", req(json!({"backend": "gpu"})), 1e-6));
    }
    for (name, r, tol) in runs {
        assert!(r.get("error").is_none(), "{name}: {r}");
        let close = |a: &Value, b: &Value, what: &str| {
            let (a, b) = (a.as_f64().unwrap(), b.as_f64().unwrap());
            assert!((a - b).abs() <= tol * (1.0 + b.abs()), "{name} {what}: {a} vs {b}");
        };
        close(&r["nominal"], &full["nominal"], "nominal");
        for m in ["retardance_rms_deg", "diattenuation_mean", "leak_mean", "transmission_mean"] {
            close(&r["nominal_metrics"][m], &full["nominal_metrics"][m], m);
        }
        let (pa, pb) = (r["perturbations"].as_array().unwrap(), full["perturbations"].as_array().unwrap());
        assert_eq!(pa.len(), pb.len());
        for (a, b) in pa.iter().zip(pb) {
            close(&a["plus"], &b["plus"], "plus");
            close(&a["minus"], &b["minus"], "minus");
        }
        let (va, vb) = (r["monte_carlo"]["values"].as_array().unwrap(), full["monte_carlo"]["values"].as_array().unwrap());
        assert_eq!(va.len(), vb.len(), "{name}");
        for (a, b) in va.iter().zip(vb) {
            close(a, b, "trial");
        }
    }
}

/// Spot diagrams through the batch tracer (CPU and GPU) match the full tracer's.
#[test]
fn spots_through_the_batch_tracer_match_the_full_tracer() {
    let base = with(&triplet(9), json!({"cmd": "spots"}));
    let full = call(base.clone());
    assert!(full.get("error").is_none(), "{full}");
    let mut runs = vec![("cpu f64", call(with(&base, json!({"backend": "cpu"}))), 1e-12), ("cpu qf128", call(with(&base, json!({"precision": "qf128"}))), 1e-12)];
    if call(json!({"cmd": "gpu_info"}))["available"] == true {
        runs.push(("gpu df64", call(with(&base, json!({"backend": "gpu"}))), 1e-10));
    }
    for (name, r, tol) in runs {
        assert!(r.get("error").is_none(), "{name}: {r}");
        for (a, b) in r["fields"].as_array().unwrap().iter().zip(full["fields"].as_array().unwrap()) {
            assert_eq!(a["through"], b["through"], "{name}");
            let (x, y) = (a["rms"].as_f64().unwrap(), b["rms"].as_f64().unwrap());
            assert!((x - y).abs() < tol, "{name}: rms {x} vs {y}");
        }
        assert!((r["rms_at_best"].as_f64().unwrap() - full["rms_at_best"].as_f64().unwrap()).abs() < tol, "{name}");
    }
    let bad = call(with(&base, json!({"backend": "cpu", "surface": 2})));
    assert!(bad["error"].as_str().unwrap_or_default().contains("image only"), "{bad}");
}

/// Differential evolution evaluates each generation in one call: the batch tracer
/// on the CPU reaches the full tracer's result, the GPU the same to its precision.
#[test]
fn differential_evolution_takes_the_batch_tracer() {
    let base = with(&opt_request(&triplet(5)), json!({"cmd": "global_optimize", "strategy": "differential_evolution", "generations": 4, "population": 12, "max_iter": 3, "seed": 4}));
    let full = call(with(&base, json!({"backend": "full"})));
    assert!(full.get("error").is_none(), "{full}");
    let cpu = call(with(&base, json!({"backend": "cpu"})));
    assert!((cpu["merit"].as_f64().unwrap() - full["merit"].as_f64().unwrap()).abs() <= 1e-9 * full["merit"].as_f64().unwrap(), "{} vs {}", cpu["merit"], full["merit"]);
    if call(json!({"cmd": "gpu_info"}))["available"] == true {
        let gpu = call(with(&base, json!({"backend": "gpu"})));
        assert!((gpu["merit"].as_f64().unwrap() - full["merit"].as_f64().unwrap()).abs() <= 1e-5 * full["merit"].as_f64().unwrap(), "{} vs {}", gpu["merit"], full["merit"]);
    }
}

/// A transmission grating (rcwa and ideal, two orders) and a tilted concave reflection grating.
fn grating_systems() -> Vec<(&'static str, Value)> {
    let c = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
    let row = |r: Value, t: f64, m: Value, sd: Value, extra: Value| {
        let mut v = json!({"name": "", "radius": r, "conic": 0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "mirror": false});
        for (k, x) in extra.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    };
    let gt = |g: Value| {
        json!({"name": "transmission grating", "ambient": c(1.0), "rows": [
            row(Value::Null, 2.0, c(1.5), json!(12), json!({"grating": g})),
            row(Value::Null, 5.0, c(1.5), json!(12), json!({})),
            row(json!(40), 60.0, c(1.0), json!(12), json!({})),
            row(Value::Null, 0.0, c(1.0), Value::Null, json!({}))]})
    };
    let conc = json!({"name": "concave grating", "ambient": c(1.0), "rows": [
        row(json!(-100), -100.0, json!({"Constant": {"n": 0.2, "k": 5.0}}), json!(15), json!({"mirror": true, "tilt": [5, 0, 0],
            "grating": {"period_um": 1.2, "depth_um": 0.12, "fill": 0.5, "ridge": {"Constant": {"n": 0.2, "k": 5.0}}, "order": 1, "harmonics": 6}})),
        row(Value::Null, 0.0, c(1.0), Value::Null, json!({}))]});
    vec![
        ("rcwa +1", gt(json!({"period_um": 1.6, "depth_um": 0.5, "fill": 0.45, "ridge": c(1.5), "order": 1, "angle_deg": 90, "harmonics": 6}))),
        ("ideal -2", gt(json!({"period_um": 2.5, "model": "ideal", "order": -2, "angle_deg": 30}))),
        // λ/Λ = 0.55 / 0.3 > 1.5: the first order cannot propagate in the glass
        ("evanescent", gt(json!({"period_um": 0.3, "model": "ideal", "order": 1}))),
        ("concave", conc),
    ]
}

#[test]
fn gratings_through_the_batch_tracer_match_the_full_tracer() {
    for (name, sys) in grating_systems() {
        let (src, wl) = if name == "concave" {
            (json!({"kind": "point", "position": [0, -5, -100], "radius": 6, "pattern": "grid", "n": 9}), 0.6)
        } else {
            (json!({"kind": "collimated", "fields": [[0, 0], [2, 1]], "radius": 4, "pattern": "grid", "n": 9}), 0.55)
        };
        let base = json!({"prescription": sys, "wl": wl, "source": src});
        let full = call(with(&base, json!({"cmd": "trace"})));
        assert!(full.get("error").is_none(), "{name}: {full}");
        let mut evanescent = 0;
        for prec in ["f64", "qf128", "dd", "f32"] {
            let batch = call(with(&base, json!({"cmd": "trace_batch", "output": "rays", "precision": prec, "check": prec != "dd"})));
            assert!(batch.get("error").is_none(), "{name} {prec}: {batch}");
            let (a, b) = (full["rays"].as_array().unwrap(), batch["rays"].as_array().unwrap());
            assert_eq!(a.len(), b.len());
            let mut compared = 0;
            for (f, g) in a.iter().zip(b) {
                let fs = f["status"].as_str().unwrap().to_lowercase();
                assert_eq!(fs, g["status"].as_str().unwrap(), "{name} {prec}: fate differs");
                if fs == "evanescent" {
                    evanescent += 1;
                }
                if fs != "ok" {
                    continue;
                }
                let tol = if prec == "f32" { 1e-3 } else { 1e-9 };
                let last = f["points"].as_array().unwrap().last().unwrap();
                for i in 0..3 {
                    let d = last[i].as_f64().unwrap() - g["r"][i].as_f64().unwrap();
                    assert!(d.abs() < tol, "{name} {prec}: position differs by {d} mm");
                }
                compared += 1;
            }
            if name != "evanescent" {
                assert!(compared > 20, "{name} {prec}: {compared} rays compared");
            }
            if prec != "dd" {
                let ch = &batch["check"];
                let bound = match prec { "f32" => 1e-3, "f64" => 1e-11, _ => 1e-24 };
                assert!(ch["max_dr_mm"].as_f64().unwrap() < bound && ch["max_dopl_mm"].as_f64().unwrap() < bound, "{name} {prec}: {ch}");
            }
        }
        if name == "evanescent" {
            assert!(evanescent > 0);
        }
        // the polarization through an RCWA grating needs the full tracer
        let r = call(with(&base, json!({"cmd": "trace_batch", "polarization": true})));
        if name == "rcwa +1" || name == "concave" {
            assert!(r["error"].as_str().unwrap_or("").contains("an RCWA grating"), "{name}: {r}");
        } else {
            assert!(r.get("error").is_none(), "{name}: {r}");
        }
    }
}

#[test]
fn gratings_on_the_gpu_match_cpu() {
    let info = call(json!({"cmd": "gpu_info"}));
    if info["available"] != true {
        eprintln!("no GPU: skipped");
        return;
    }
    for (name, sys) in grating_systems() {
        let src = if name == "concave" {
            json!({"kind": "point", "position": [0, -5, -100], "radius": 6, "pattern": "grid", "n": 9})
        } else {
            json!({"kind": "collimated", "fields": [[0, 0], [2, 1]], "radius": 4, "pattern": "grid", "n": 9})
        };
        let base = json!({"prescription": sys, "wl": 0.55, "source": src});
        for (prec, bound) in [("f32", 1e-3), ("df64", 1e-10), ("qf128", 1e-24)] {
            let r = call(with(&base, json!({"cmd": "trace_batch", "backend": "gpu", "precision": prec, "check": true})));
            assert!(r.get("error").is_none(), "{name} {prec}: {r}");
            let ch = &r["check"];
            assert_eq!(ch["fates_differ"], 0, "{name} {prec}: {ch}");
            assert!(ch["max_dr_mm"].as_f64().unwrap() < bound && ch["max_dopl_mm"].as_f64().unwrap() < bound, "{name} {prec}: {ch}");
        }
    }
}

#[test]
fn pupils_and_mtf_through_the_batch_tracer_match_the_full_tracer() {
    let mut base = triplet(5);
    base["field_index"] = json!(1);
    let pupil = |extra: Value| {
        let r = call(with(&base, with(&json!({"cmd": "jones_pupil", "n": 15}), extra)));
        assert!(r.get("error").is_none(), "{r}");
        r
    };
    let opds = |r: &Value| -> Vec<f64> { r["points"].as_array().unwrap().iter().filter(|p| !p["jones"].is_null()).map(|p| p["opd_waves"].as_f64().unwrap()).collect() };
    let full = pupil(json!({}));
    let reference = pupil(json!({"precision": "dd"}));
    let gpu = call(json!({"cmd": "gpu_info"}))["available"] == true;
    let mut cases = vec![("cpu", "f64", 1e-9), ("cpu", "qf128", 1e-9), ("cpu", "df64", 1e-6), ("cpu", "f32", 0.5)];
    if gpu {
        cases.extend([("gpu", "df64", 1e-6), ("gpu", "qf128", 1e-9)]);
    }
    for (backend, prec, tol) in cases {
        let r = pupil(json!({"backend": backend, "precision": prec}));
        let (a, b) = (opds(&r), opds(&full));
        assert_eq!(a.len(), b.len(), "{backend} {prec}");
        let worst = a.iter().zip(&b).map(|(x, y)| (x - y).abs()).fold(0.0, f64::max);
        eprintln!("{backend} {prec}: worst OPD difference {worst:e} waves");
        assert!(worst < tol, "{backend} {prec}: OPD differs by {worst:e} waves");
        let strehl = (r["strehl"].as_f64().unwrap() - full["strehl"].as_f64().unwrap()).abs();
        assert!(strehl < tol.max(1e-9), "{backend} {prec}: Strehl differs by {strehl:e}");
    }
    // the extended precisions agree with each other far below f64's own error
    let q = pupil(json!({"precision": "qf128"}));
    let worst = opds(&q).iter().zip(&opds(&reference)).map(|(x, y)| (x - y).abs()).fold(0.0, f64::max);
    assert!(worst < 1e-15, "qf128 vs dd: {worst:e} waves");
    let mtf = |extra: Value| {
        let r = call(with(&base, with(&json!({"cmd": "mtf", "n": 15, "m": 64, "nu_steps": 10}), extra)));
        assert!(r.get("error").is_none(), "{r}");
        r["tangential"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect::<Vec<_>>()
    };
    let (a, b) = (mtf(json!({})), mtf(json!({"precision": "f64"})));
    for (x, y) in a.iter().zip(&b) {
        assert!((x - y).abs() < 1e-9, "mtf: {x} vs {y}");
    }
    if gpu {
        for (x, y) in a.iter().zip(&mtf(json!({"backend": "gpu"}))) {
            assert!((x - y).abs() < 1e-4, "gpu mtf: {x} vs {y}");
        }
    }
    let r = call(with(&base, json!({"cmd": "psf_matrix", "n": 9, "m": 32, "backend": "tpu"})));
    assert!(r["error"].as_str().unwrap().contains("unknown backend"), "{r}");
}

/// Ideal-model gratings: a transmission grating that passes E across the grooves better than along them,
/// and a tilted concave reflection grating.
fn ideal_grating_systems() -> Vec<(&'static str, Value, Value, f64)> {
    let mut out = vec![];
    for (name, sys) in grating_systems() {
        let mut sys = sys;
        let g = &mut sys["rows"][0]["grating"];
        match name {
            "ideal -2" => {
                g["t_pass"] = json!(0.9);
                g["t_block"] = json!(0.3);
            }
            "concave" => {
                g["model"] = json!("ideal");
                g["t_pass"] = json!(0.8);
                g["t_block"] = json!(0.5);
            }
            _ => continue,
        }
        let (src, wl) = if name == "concave" {
            (json!({"kind": "point", "position": [0, -5, -100], "radius": 6, "pattern": "grid", "n": 9}), 0.6)
        } else {
            (json!({"kind": "collimated", "fields": [[0, 0], [2, 1]], "radius": 4, "pattern": "grid", "n": 9}), 0.55)
        };
        out.push((name, sys, src, wl));
    }
    out
}

#[test]
fn ideal_gratings_carry_the_polarization_through_the_batch_tracer() {
    let gpu = call(json!({"cmd": "gpu_info"}))["available"] == true;
    for (name, sys, src, wl) in ideal_grating_systems() {
        let base = json!({"prescription": sys, "wl": wl, "source": src, "polarization": {"jones": [[0.6, 0], [0.8, 0]]}});
        let full = call(with(&base, json!({"cmd": "pupil"})));
        assert!(full.get("error").is_none(), "{name}: {full}");
        let batch = call(with(&base, json!({"cmd": "trace_batch", "output": "rays", "check": true})));
        assert!(batch.get("error").is_none(), "{name}: {batch}");
        let (a, b) = (full["points"].as_array().unwrap(), batch["rays"].as_array().unwrap());
        assert_eq!(a.len(), b.len());
        let mut compared = 0;
        for (f, g) in a.iter().zip(b) {
            if f["ok"] != true {
                continue;
            }
            for key in ["transmission", "diattenuation", "retardance_deg"] {
                let d = f[key].as_f64().unwrap() - g[key].as_f64().unwrap();
                assert!(d.abs() < 1e-10, "{name}: {key} differs by {d}");
            }
            compared += 1;
        }
        assert!(compared > 20, "{name}: {compared} rays");
        let pol = &batch["polarization"];
        // the grating is a partial polarizer
        assert!(pol["diattenuation_mean"].as_f64().unwrap() > 0.1, "{name}: {pol}");
        assert!(batch["check"]["max_dprt"].as_f64().unwrap() < 1e-13, "{name}: {}", batch["check"]);
        for prec in ["qf128", "f32"] {
            let r = call(with(&base, json!({"cmd": "trace_batch", "precision": prec, "check": true})));
            let bound = if prec == "f32" { 1e-5 } else { 1e-26 };
            assert!(r["check"]["max_dprt"].as_f64().unwrap() < bound, "{name} {prec}: {}", r["check"]);
        }
        if gpu {
            for (prec, bound) in [("f32", 1e-5), ("df64", 1e-12), ("qf128", 1e-26)] {
                let r = call(with(&base, json!({"cmd": "trace_batch", "backend": "gpu", "precision": prec, "check": true})));
                assert!(r.get("error").is_none(), "{name} {prec}: {r}");
                let ch = &r["check"];
                assert_eq!(ch["fates_differ"], 0, "{name} {prec}: {ch}");
                assert!(ch["max_dprt"].as_f64().unwrap() < bound && ch["max_dflux"].as_f64().unwrap() < bound, "{name} {prec}: {ch}");
            }
        }
    }
}

/// A GRIN rod (a quarter pitch: collimated light focuses at its back face) and a curved lens whose
/// gradient-index glass varies along z and absorbs a little.
fn grin_systems() -> Vec<(&'static str, Value, Value, f64)> {
    let c = |n: f64, k: f64| json!({"Constant": {"n": n, "k": k}});
    let row = |r: Value, t: f64, m: Value, sd: Value, extra: Value| {
        let mut v = json!({"name": "", "radius": r, "conic": 0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "mirror": false});
        for (k, x) in extra.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    };
    let (g, n0) = (0.3f64, 1.6f64);
    let len = std::f64::consts::PI / (2.0 * g);
    let rod = json!({"name": "grin rod", "ambient": c(1.0, 0.0), "rows": [
        row(Value::Null, len, c(n0, 0.0), json!(1), json!({"grin": {"nr2": -n0 * g * g / 2.0, "nr4": 0.002}})),
        row(Value::Null, 3.0, c(1.0, 0.0), json!(1), json!({})),
        row(Value::Null, 0.0, c(1.0, 0.0), Value::Null, json!({}))]});
    let curved = json!({"name": "grin curved", "ambient": c(1.0, 0.0), "rows": [
        row(json!(8), 4.0, c(1.55, 1e-6), json!(3), json!({"grin": {"nr2": -0.01, "nz1": 0.004, "nz2": -1e-4, "step_mm": 0.2}})),
        row(json!(-12), 10.0, c(1.0, 0.0), json!(3), json!({})),
        row(Value::Null, 0.0, c(1.0, 0.0), Value::Null, json!({}))]});
    vec![
        ("rod", rod, json!({"kind": "collimated", "radius": 0.8, "n": 9, "pattern": "grid", "fields": [[0, 0], [0, 2]]}), 0.55),
        ("curved", curved, json!({"kind": "collimated", "radius": 2, "n": 9, "pattern": "grid", "fields": [[0, 0], [1, 2]]}), 0.6),
    ]
}

#[test]
fn gradient_index_media_through_the_batch_tracer_match_the_full_tracer() {
    let gpu = call(json!({"cmd": "gpu_info"}))["available"] == true;
    for (name, sys, src, wl) in grin_systems() {
        let base = json!({"prescription": sys, "wl": wl, "source": src});
        let full = call(with(&base, json!({"cmd": "trace"})));
        assert!(full.get("error").is_none(), "{name}: {full}");
        let batch = call(with(&base, json!({"cmd": "trace_batch", "output": "rays", "check": true})));
        assert!(batch.get("error").is_none(), "{name}: {batch}");
        let (a, b) = (full["rays"].as_array().unwrap(), batch["rays"].as_array().unwrap());
        assert_eq!(a.len(), b.len());
        let mut compared = 0;
        for (f, g) in a.iter().zip(b) {
            let fs = f["status"].as_str().unwrap().to_lowercase();
            assert_eq!(fs, g["status"].as_str().unwrap(), "{name}: fate differs");
            if fs != "ok" {
                continue;
            }
            let last = f["points"].as_array().unwrap().last().unwrap();
            for i in 0..3 {
                let d = last[i].as_f64().unwrap() - g["r"][i].as_f64().unwrap();
                assert!(d.abs() < 1e-9, "{name}: position differs by {d} mm");
            }
            compared += 1;
        }
        assert!(compared > 50, "{name}: {compared} rays");
        // the polarization (parallel transport, bulk absorption) against the pupil
        let pb = with(&base, json!({"polarization": {"jones": [[0.6, 0], [0.8, 0]]}}));
        let pupil = call(with(&pb, json!({"cmd": "pupil"})));
        let pbatch = call(with(&pb, json!({"cmd": "trace_batch", "output": "rays", "check": true})));
        assert!(pbatch.get("error").is_none(), "{name}: {pbatch}");
        let mut compared = 0;
        for (f, g) in pupil["points"].as_array().unwrap().iter().zip(pbatch["rays"].as_array().unwrap()) {
            if f["ok"] != true {
                continue;
            }
            for key in ["transmission", "diattenuation", "retardance_deg"] {
                let d = f[key].as_f64().unwrap() - g[key].as_f64().unwrap();
                assert!(d.abs() < 1e-9, "{name}: {key} differs by {d}");
            }
            compared += 1;
        }
        assert!(compared > 50, "{name}: {compared} polarized rays");
        for (prec, bound) in [("f32", 1e-3), ("df64", 1e-9), ("qf128", 1e-24)] {
            let r = call(with(&pb, json!({"cmd": "trace_batch", "precision": prec, "check": true})));
            assert!(r.get("error").is_none(), "{name} {prec}: {r}");
            let ch = &r["check"];
            eprintln!("{name} cpu {prec}: {ch}");
            assert!(ch["max_dr_mm"].as_f64().unwrap() < bound && ch["max_dprt"].as_f64().unwrap() < bound.max(1e-12), "{name} {prec}: {ch}");
            if gpu {
                let r = call(with(&pb, json!({"cmd": "trace_batch", "backend": "gpu", "precision": prec, "check": true})));
                assert!(r.get("error").is_none(), "{name} gpu {prec}: {r}");
                let ch = &r["check"];
                eprintln!("{name} gpu {prec}: {ch}");
                assert_eq!(ch["fates_differ"], 0, "{name} gpu {prec}: {ch}");
                assert!(ch["max_dr_mm"].as_f64().unwrap() < bound && ch["max_dprt"].as_f64().unwrap() < bound.max(1e-12), "{name} gpu {prec}: {ch}");
            }
        }
    }
}

/// A dome with a three-layer AR coating whose thickness falls off across both curved faces.
fn tapered_system() -> Value {
    let c = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
    let items: Vec<Value> = [(1.38, 95.0), (2.1, 60.0), (1.38, 110.0)].iter().map(|(n, d)| json!({"Layer": {"medium": {"Iso": c(*n)}, "thickness": {"Nm": d}, "label": ""}})).collect();
    let film = json!({"name": "AR3", "items": items});
    let row = |r: Value, t: f64, m: Value, sd: Value| json!({"name": "", "radius": r, "conic": 0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "mirror": false});
    let mut a = row(json!(14), 6.0, c(1.52), json!(12));
    a["coating"] = film.clone();
    a["coating_taper"] = json!({"power": 1.3, "a2": 0.05, "a4": -0.02});
    let mut b = row(json!(-30), 20.0, c(1.0), json!(12));
    b["coating"] = film;
    b["coating_taper"] = json!({"power": 0.8});
    json!({"name": "tapered dome", "ambient": c(1.0), "rows": [a, b, row(Value::Null, 0.0, c(1.0), Value::Null)]})
}

#[test]
fn tapered_coatings_carry_the_polarization_through_the_batch_tracer() {
    let gpu = call(json!({"cmd": "gpu_info"}))["available"] == true;
    let src = json!({"kind": "collimated", "radius": 11, "n": 9, "pattern": "grid", "fields": [[0, 0], [0, 15]]});
    let base = json!({"prescription": tapered_system(), "wl": 0.55, "source": src, "polarization": {"jones": [[0.6, 0], [0.8, 0]]}});
    let full = call(with(&base, json!({"cmd": "pupil"})));
    assert!(full.get("error").is_none(), "{full}");
    let batch = call(with(&base, json!({"cmd": "trace_batch", "output": "rays", "check": true})));
    assert!(batch.get("error").is_none(), "{batch}");
    let (a, b) = (full["points"].as_array().unwrap(), batch["rays"].as_array().unwrap());
    assert_eq!(a.len(), b.len());
    let mut compared = 0;
    for (f, g) in a.iter().zip(b) {
        if f["ok"] != true {
            continue;
        }
        for key in ["transmission", "diattenuation", "retardance_deg"] {
            let d = f[key].as_f64().unwrap() - g[key].as_f64().unwrap();
            assert!(d.abs() < 1e-10, "{key} differs by {d}");
        }
        compared += 1;
    }
    assert!(compared > 40, "{compared} rays");
    // the taper matters: without it the figures differ
    let mut flat = base.clone();
    for i in 0..2 {
        flat["prescription"]["rows"][i].as_object_mut().unwrap().remove("coating_taper");
    }
    let r = call(with(&flat, json!({"cmd": "trace_batch"})));
    let (t0, t1) = (r["polarization"]["diattenuation_mean"].as_f64().unwrap(), batch["polarization"]["diattenuation_mean"].as_f64().unwrap());
    assert!((t0 - t1).abs() > 1e-5, "{t0} vs {t1}");
    assert!(batch["check"]["max_dprt"].as_f64().unwrap() < 1e-13, "{}", batch["check"]);
    for (prec, bound) in [("qf128", 1e-26), ("df64", 1e-12), ("f32", 1e-4)] {
        let r = call(with(&base, json!({"cmd": "trace_batch", "precision": prec, "check": true})));
        assert!(r["check"]["max_dprt"].as_f64().unwrap() < bound, "{prec}: {}", r["check"]);
        eprintln!("taper cpu {prec}: {}", r["check"]);
    }
    if gpu {
        for (prec, bound) in [("f32", 1e-4), ("df64", 1e-12), ("qf128", 1e-26)] {
            let r = call(with(&base, json!({"cmd": "trace_batch", "backend": "gpu", "precision": prec, "check": true})));
            assert!(r.get("error").is_none(), "{prec}: {r}");
            let ch = &r["check"];
            eprintln!("taper gpu {prec}: {ch}");
            assert_eq!(ch["fates_differ"], 0, "{prec}: {ch}");
            assert!(ch["max_dprt"].as_f64().unwrap() < bound && ch["max_dflux"].as_f64().unwrap() < bound, "{prec}: {ch}");
        }
    }
}

/// A lens and a mirror with Zernike deformations on every kind of base the batch tracer folds them into.
fn deformed_systems() -> Vec<(&'static str, Value)> {
    let c = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
    let row = |extra: Value| {
        let mut v = json!({"name": "", "radius": null, "conic": 0, "asphere": [], "thickness": 5.0, "material": c(1.5), "semi_diameter": 10, "mirror": false});
        for (k, x) in extra.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    };
    let df = |z: Value| json!({"zernike": z, "norm_radius": 10.0});
    let back = |extra: Value| {
        let mut r = row(json!({"radius": -40.0, "thickness": 30.0, "material": c(1.0)}));
        for (k, x) in extra.as_object().unwrap() {
            r[k] = x.clone();
        }
        r
    };
    let img = row(json!({"semi_diameter": null, "thickness": 0.0, "material": c(1.0)}));
    let sys = |name: &str, a: Value, b: Value| json!({"name": name, "ambient": c(1.0), "rows": [a, b, img.clone()]});
    vec![
        ("plane", sys("plane", row(json!({"deformation": df(json!([0, 0, 0, 0, 0.002, 0.001, -0.0015, 0.0008]))})), back(json!({})))),
        ("conic", sys("conic", row(json!({"radius": 30.0, "conic": -0.5, "deformation": df(json!([0, 0, 0, 0.003, 0, 0, 0, 0, 0.0005]))})), back(json!({"deformation": {"zernike": [0, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, 0, -0.0004], "norm_radius": 10.0, "set": "standard"}})))),
        ("asphere", sys("asphere", row(json!({"radius": 25.0, "conic": -1.0, "asphere": [1e-5, -2e-8, 3e-11], "deformation": df(json!([0, 0, 0, 0, 0, 0, 0.0012]))})), back(json!({})))),
        ("polynomial", sys("polynomial", row(json!({"kind": "polynomial", "radius": 30.0, "poly": [[2, 0, 0.001], [0, 2, -0.0005], [2, 1, 2e-5]], "deformation": df(json!([0, 0, 0, 0.002, 0.001]))})), back(json!({})))),
        ("zernike", sys("zernike", row(json!({"kind": "zernike", "radius": 30.0, "zernike": [0, 0, 0, 0.002, 0, 0.001], "norm_radius": 10.0, "deformation": df(json!([0, 0, 0, 0.001, 0, 0, 0, 0.0003]))})), back(json!({})))),
    ]
}

#[test]
fn deformations_through_the_batch_tracer_match_the_full_tracer() {
    let gpu = call(json!({"cmd": "gpu_info"}))["available"] == true;
    let src = json!({"kind": "collimated", "fields": [[0, 0], [2, 3]], "radius": 8, "pattern": "grid", "n": 9});
    for (name, sys) in deformed_systems() {
        let base = json!({"prescription": sys, "wl": 0.55, "source": src});
        let full = call(with(&base, json!({"cmd": "trace"})));
        assert!(full.get("error").is_none(), "{name}: {full}");
        let batch = call(with(&base, json!({"cmd": "trace_batch", "output": "rays", "check": true})));
        assert!(batch.get("error").is_none(), "{name}: {batch}");
        let (a, b) = (full["rays"].as_array().unwrap(), batch["rays"].as_array().unwrap());
        assert_eq!(a.len(), b.len());
        let mut compared = 0;
        for (f, g) in a.iter().zip(b) {
            let fs = f["status"].as_str().unwrap().to_lowercase();
            assert_eq!(fs, g["status"].as_str().unwrap(), "{name}: fate differs");
            if fs != "ok" {
                continue;
            }
            let last = f["points"].as_array().unwrap().last().unwrap();
            for i in 0..3 {
                let d = last[i].as_f64().unwrap() - g["r"][i].as_f64().unwrap();
                assert!(d.abs() < 1e-9, "{name}: position differs by {d}");
            }
            compared += 1;
        }
        assert!(compared > 50, "{name}: {compared} rays");
        // the deformation matters
        let mut plain = base.clone();
        plain["prescription"]["rows"][0].as_object_mut().unwrap().remove("deformation");
        let p = call(with(&plain, json!({"cmd": "trace_batch"})));
        let (s0, s1) = (p["spots"][1]["rms"].as_f64().unwrap(), batch["spots"][1]["rms"].as_f64().unwrap());
        assert!((s0 - s1).abs() > 1e-6, "{name}: the deformation changes nothing ({s0} vs {s1})");
        for (prec, bound) in [("qf128", 1e-25), ("df64", 1e-11)] {
            let r = call(with(&base, json!({"cmd": "trace_batch", "precision": prec, "check": true})));
            assert!(r["check"]["max_dr_mm"].as_f64().unwrap() < bound, "{name} {prec}: {}", r["check"]);
        }
        if gpu {
            for (prec, bound) in [("f32", 1e-4), ("df64", 1e-11), ("qf128", 1e-25)] {
                let r = call(with(&base, json!({"cmd": "trace_batch", "backend": "gpu", "precision": prec, "check": true})));
                assert!(r.get("error").is_none(), "{name} {prec}: {r}");
                eprintln!("deform {name} gpu {prec}: {}", r["check"]);
                assert!(r["check"]["max_dr_mm"].as_f64().unwrap() < bound, "{name} {prec}: {}", r["check"]);
            }
        }
    }
}

/// Triangles approximating z = sag(x, y) over a square of half-width `h`, `n` cells a side.
fn faceted(h: f64, n: usize, sag: impl Fn(f64, f64) -> f64) -> Value {
    let mut tris = vec![];
    let p = |i: usize, j: usize| {
        let (x, y) = (-h + 2.0 * h * i as f64 / n as f64, -h + 2.0 * h * j as f64 / n as f64);
        [x, y, sag(x, y)]
    };
    for i in 0..n {
        for j in 0..n {
            let (a, b, c, d) = (p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1));
            tris.push([a, b, c].concat());
            tris.push([a, c, d].concat());
        }
    }
    json!(tris)
}

/// A lens whose front is a faceted sphere, and a faceted (bent) fold mirror.
fn mesh_systems() -> Vec<(&'static str, Value)> {
    let c = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
    let row = |extra: Value| {
        let mut v = json!({"name": "", "radius": null, "conic": 0, "asphere": [], "thickness": 5.0, "material": c(1.5), "semi_diameter": null, "mirror": false});
        for (k, x) in extra.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    };
    let r = 30.0f64;
    let lens = json!({"name": "faceted lens", "ambient": c(1.0), "rows": [
        row(json!({"kind": "mesh", "mesh": faceted(12.0, 24, |x, y| r - (r * r - x * x - y * y).sqrt())})),
        row(json!({"radius": -40.0, "thickness": 30.0, "material": c(1.0), "semi_diameter": 12.0})),
        row(json!({"thickness": 0.0, "material": c(1.0)}))]});
    let fold = json!({"name": "faceted fold", "ambient": c(1.0), "rows": [
        row(json!({"thickness": 20.0, "material": c(1.0)})),
        row(json!({"kind": "mesh", "mesh": faceted(15.0, 9, |x, y| 0.002 * (x * x - 0.5 * y * y)), "mirror": true, "material": {"Constant": {"n": 0.13, "k": 3.3}},
            "tilt": [45.0, 0.0, 0.0], "follow": "Fold", "thickness": -20.0})),
        row(json!({"thickness": 0.0, "material": c(1.0)}))]});
    vec![("lens", lens), ("fold", fold)]
}

#[test]
fn meshes_through_the_batch_tracer_match_the_full_tracer() {
    let gpu = call(json!({"cmd": "gpu_info"}))["available"] == true;
    // the grid puts rays on the facets' shared edges and vertices
    let src = json!({"kind": "collimated", "fields": [[0, 0], [1, 2]], "radius": 9, "pattern": "grid", "n": 13});
    for (name, sys) in mesh_systems() {
        let base = json!({"prescription": sys, "wl": 0.55, "source": src});
        let full = call(with(&base, json!({"cmd": "trace"})));
        assert!(full.get("error").is_none(), "{name}: {full}");
        let batch = call(with(&base, json!({"cmd": "trace_batch", "output": "rays", "check": true})));
        assert!(batch.get("error").is_none(), "{name}: {batch}");
        let (a, b) = (full["rays"].as_array().unwrap(), batch["rays"].as_array().unwrap());
        assert_eq!(a.len(), b.len());
        let mut compared = 0;
        for (f, g) in a.iter().zip(b) {
            let fs = f["status"].as_str().unwrap().to_lowercase();
            assert_eq!(fs, g["status"].as_str().unwrap(), "{name}: fate differs");
            if fs != "ok" {
                continue;
            }
            let last = f["points"].as_array().unwrap().last().unwrap();
            for i in 0..3 {
                let d = last[i].as_f64().unwrap() - g["r"][i].as_f64().unwrap();
                assert!(d.abs() < 1e-9, "{name}: position differs by {d}");
            }
            compared += 1;
        }
        assert!(compared > 200, "{name}: {compared} rays");
        let pb = with(&base, json!({"polarization": {"jones": [[0.6, 0], [0.8, 0]]}}));
        let pupil = call(with(&pb, json!({"cmd": "pupil"})));
        let pbatch = call(with(&pb, json!({"cmd": "trace_batch", "output": "rays"})));
        assert!(pbatch.get("error").is_none(), "{name}: {pbatch}");
        for (f, g) in pupil["points"].as_array().unwrap().iter().zip(pbatch["rays"].as_array().unwrap()) {
            if f["ok"] == true {
                for key in ["transmission", "diattenuation", "retardance_deg"] {
                    let d = f[key].as_f64().unwrap() - g[key].as_f64().unwrap();
                    assert!(d.abs() < 1e-9, "{name}: {key} differs by {d}");
                }
            }
        }
        for (prec, bound) in [("qf128", 1e-25), ("df64", 1e-11), ("f32", 1e-4)] {
            let r = call(with(&base, json!({"cmd": "trace_batch", "precision": prec, "check": true})));
            assert_eq!(r["check"]["fates_differ"], 0, "{name} {prec}: {}", r["check"]);
            assert!(r["check"]["max_dr_mm"].as_f64().unwrap() < bound, "{name} {prec}: {}", r["check"]);
            eprintln!("mesh {name} cpu {prec}: {}", r["check"]);
        }
        if gpu {
            for (prec, bound, req) in [("f32", 1e-4, &base), ("df64", 1e-11, &base), ("qf128", 1e-25, &base), ("f32", 1e-4, &pb), ("df64", 1e-11, &pb), ("qf128", 1e-25, &pb)] {
                let r = call(with(req, json!({"cmd": "trace_batch", "backend": "gpu", "precision": prec, "check": true})));
                assert!(r.get("error").is_none(), "{name} {prec}: {r}");
                eprintln!("mesh {name} gpu {prec}: {}", r["check"]);
                assert_eq!(r["check"]["fates_differ"], 0, "{name} {prec}: {}", r["check"]);
                assert!(r["check"]["max_dr_mm"].as_f64().unwrap() < bound, "{name} {prec}: {}", r["check"]);
            }
        }
    }
}
