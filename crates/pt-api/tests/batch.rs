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
        // f32 resolves a position to ~1e-7 relative, coarser than the 1e-9 aperture-edge tolerance:
        // rays aimed at the very edge of the stop (this grid has some) may change fate. Never at the others.
        if p != "f32" {
            assert_eq!(c["fates_differ"], 0, "{p}");
        }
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
    row["kind"] = json!("biconic");
    row["radius_x"] = json!(-500.0);
    row["conic_x"] = json!(0.0);
    let r = call(with(&base, json!({"cmd": "trace_batch"})));
    let e = r["error"].as_str().unwrap_or_default();
    assert!(e.contains("full tracer"), "{r}");
}

#[test]
fn gpu_info_answers() {
    let r = call(json!({"cmd": "gpu_info"}));
    assert!(r["available"].is_boolean(), "{r}");
}
