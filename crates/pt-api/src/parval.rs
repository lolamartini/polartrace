//! Validation of parallel runs (PAR-1, PAR-2): a parallel run must give exactly the serial result.
use serde_json::{json, Value};

fn run(mut r: Value, mode: &str) -> String {
    r["parallel"] = json!(mode);
    let mut out: Value = serde_json::from_str(&crate::call(&r.to_string())).unwrap_or(Value::Null);
    if let Some(o) = out.as_object_mut() {
        o.remove("parallel");
    }
    out.to_string()
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Parallel runs";
    let row = |r: Value, t: f64, m: &str, sd: Value| json!({"name": "", "radius": r, "conic": 0.0, "asphere": [], "thickness": t, "material": {"Catalog": {"name": m}}, "semi_diameter": sd});
    let doublet = json!({"name": "doublet", "ambient": {"Catalog": {"name": "AIR"}}, "rows": [row(json!(61.47), 6.0, "N-BK7", json!(12.7)), row(json!(-44.64), 2.5, "N-SF11", json!(12.7)), row(json!(-129.94), 95.0, "AIR", json!(12.7)), row(Value::Null, 0.0, "AIR", Value::Null)]});
    let src = json!({"kind": "collimated", "fields": [[0, 0], [0, 1.5]], "radius": 8, "pattern": "grid", "n": 15});
    let reqs = vec![
        ("spots", json!({"cmd": "spots", "prescription": doublet, "wl": 0.5876, "wavelengths": [0.4861, 0.5876, 0.6563], "source": src})),
        ("tolerance", json!({"cmd": "tolerance", "prescription": doublet, "wl": 0.5876, "source": src, "n": 7, "monte_carlo": {"trials": 40, "seed": 7}})),
        ("tolerance with a compensator", json!({"cmd": "tolerance", "prescription": doublet, "wl": 0.5876, "source": src, "n": 5, "compensator": "none", "compensators": [{"row": 2, "param": "thickness"}], "monte_carlo": {"trials": 12, "seed": 3}})),
        ("optimize", json!({"cmd": "optimize", "prescription": doublet, "wl": 0.5876, "source": src, "variables": [{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}, {"row": 2, "param": "curvature"}], "max_iter": 4})),
        ("nsc_trace", json!({"cmd": "nsc_trace", "prescription": doublet, "wl": 0.5876, "seed": 11, "paths": 5, "sources": [{"kind": "lambertian", "position": [0, 0, -20], "radius": 1, "half_angle_deg": 15, "rays": 3000}], "detectors": [{"row": 3, "nx": 16, "half_x": 6}]})),
        ("jones_pupil", json!({"cmd": "jones_pupil", "prescription": doublet, "wl": 0.5876, "source": src, "field": [0, 1.5], "n": 33})),
    ];
    let mut differ = vec![];
    let mut errors = vec![];
    for (name, r) in &reqs {
        let a = run(r.clone(), "off");
        let b = run(r.clone(), "on");
        if a != b {
            differ.push(*name);
        }
        if a.contains("\"error\"") {
            errors.push(format!("{name}: {}", &a[..a.len().min(120)]));
        }
    }
    rep.add("PAR-1", g, "Spot diagrams, tolerancing (with and without a compensator), optimisation, non-sequential Monte Carlo and a Jones pupil of a doublet, each run serially and with every independent loop forced parallel",
        "Bit-identical output: independent items are collected in order and random draws come from per-item streams (trial k, ray k), so scheduling cannot change a number", "requests that differ (+1 per request that failed)",
        0.0, (differ.len() + errors.len()) as f64, 0.5, &format!("{} threads available{}{}", pt_core::par::available(), if differ.is_empty() { String::new() } else { format!("; differ: {}", differ.join(", ")) }, if errors.is_empty() { String::new() } else { format!("; errors: {}", errors.join("; ")) }));
    // PAR-2: the auto rule
    let (small, _, _) = pt_core::par::predict(10, 1_000.0);
    let (big, ps, pp) = pt_core::par::predict(10_000, 50_000.0);
    let th = pt_core::par::threads();
    let fails = if th >= 2 { (small as usize) + (!big as usize) } else { (small as usize) + (big as usize) };
    rep.add("PAR-2", g, "The automatic choice for 10 items of 1 µs (10 µs of work) and for 10 000 items of 50 µs (0.5 s of work)",
        "Serial for the tiny loop (thread start-up costs more than it saves); parallel for the large one when the machine has two or more threads", "wrong choices", 0.0, fails as f64, 0.5,
        &format!("{th} threads; measured start-up {:.0} µs; large loop predicted {:.0} ms serial, {:.0} ms parallel", if th >= 2 { pt_core::par::startup_ns() / 1e3 } else { f64::NAN }, ps / 1e6, pp / 1e6));
}
