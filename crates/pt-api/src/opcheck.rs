//! Validation of the optimizer itself:
//!
//! * **Operands** (OPD): every operand's contribution to the merit function is
//!   recomputed independently, from other commands or from closed forms, and
//!   compared with the optimizer's own value. One-sided operands must vanish
//!   when satisfied; weights must act quadratically; the parts must add up;
//!   configurations must combine with their weights; a custom operand must
//!   read the same number its command gives when run directly; malformed
//!   operands must be rejected instead of ignored.
//! * **Variables** (OPD): every kind of variable is written back into the
//!   prescription by hand (JSON fields, not the optimizer's own setter) and the
//!   merit re-evaluated: it must equal the merit the optimizer reported.
//! * **Algorithms** (ALG): damped least squares, central differences, the
//!   trust region, Nelder–Mead and differential evolution on problems with
//!   known answers, with and without active bounds.
use pt_core::validation::Report;
use serde_json::{json, Value};

const G_OPD: &str = "Optimizer operands and variables (merit function)";
const G_ALG: &str = "Optimizer algorithms";

fn call(req: &Value) -> Value {
    serde_json::from_str(&crate::call(&req.to_string())).unwrap()
}
fn ok(req: &Value) -> Value {
    let v = call(req);
    assert!(v.get("error").is_none(), "{} → {}", req["cmd"], v["error"]);
    v
}
fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}
fn cst(n: f64, k: f64) -> Value {
    json!({"Constant": {"n": n, "k": k}})
}
fn row(radius: Option<f64>, t: f64, m: Value, sd: Option<f64>) -> Value {
    json!({"name": "", "radius": radius, "conic": 0.0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "coating": {"name": "", "items": []}, "mirror": false})
}
fn with(mut v: Value, extra: Value) -> Value {
    for (k, x) in extra.as_object().unwrap() {
        v[k] = x.clone();
    }
    v
}
fn presc(name: &str, rows: Vec<Value>) -> Value {
    json!({"name": name, "ambient": cst(1.0, 0.0), "stop": 0, "rows": rows})
}
/// Relative difference, safe at zero.
fn rel(a: f64, b: f64) -> f64 {
    (a - b).abs() / b.abs().max(1e-300).max(1.0)
}
/// The merit of a request with no iterations (the merit function at the start).
fn merit0(req: &Value) -> f64 {
    num(&ok(&with(req.clone(), json!({"max_iter": 0})))["merit_start"])
}
fn layer(n: f64, nm: f64) -> Value {
    json!({"Layer": {"medium": {"Iso": cst(n, 0.0)}, "thickness": {"Nm": nm}, "label": ""}})
}

/// Write an optimizer variable into a prescription through its JSON fields
/// (independently of `optimize::set_var`).
fn write_var(p: &mut Value, v: &Value, x: f64) {
    let r = v["row"].as_u64().unwrap() as usize;
    let term = v["term"].as_u64().unwrap_or(0) as usize;
    let put = |a: &mut Value, i: usize, x: f64| {
        if !a.is_array() {
            *a = json!([]);
        }
        let arr = a.as_array_mut().unwrap();
        while arr.len() <= i {
            arr.push(json!(0.0));
        }
        arr[i] = json!(x);
    };
    let row = &mut p["rows"][r];
    match v["param"].as_str().unwrap() {
        "curvature" => row["radius"] = if x.abs() < 1e-15 { Value::Null } else { json!(1.0 / x) },
        "thickness" => row["thickness"] = json!(x),
        "conic" => row["conic"] = json!(x),
        "a4" => put(&mut row["asphere"], 0, x),
        "a6" => put(&mut row["asphere"], 1, x),
        "a8" => put(&mut row["asphere"], 2, x),
        "a10" => put(&mut row["asphere"], 3, x),
        "a12" => put(&mut row["asphere"], 4, x),
        "a20" => put(&mut row["asphere"], 8, x),
        "curvature_x" => row["radius_x"] = if x.abs() < 1e-15 { Value::Null } else { json!(1.0 / x) },
        "conic_x" => row["conic_x"] = json!(x),
        "tilt" => {
            let z = row["tilt"][2].as_f64().unwrap_or(0.0);
            put(&mut row["tilt"], 2, z);
            put(&mut row["tilt"], term, x)
        }
        "decenter" => {
            let z = row["decenter"][1].as_f64().unwrap_or(0.0);
            put(&mut row["decenter"], 1, z);
            put(&mut row["decenter"], term, x)
        }
        "crystal_euler" => put(&mut row["crystal"]["euler"], term, x),
        "zernike" => put(&mut row["zernike"], term, x),
        "qcon" => put(&mut row["qcon"], term, x),
        "poly" => row["poly"][term][2] = json!(x),
        "layer_nm" => {
            let l = v["layer"].as_u64().unwrap() as usize;
            row["coating"]["items"][l]["Layer"]["thickness"] = json!({"Nm": x});
            for t in v["tied"].as_array().cloned().unwrap_or_default() {
                let (tr, tl) = (t[0].as_u64().unwrap() as usize, t[1].as_u64().unwrap() as usize);
                p["rows"][tr]["coating"]["items"][tl]["Layer"]["thickness"] = json!({"Nm": x});
            }
        }
        other => panic!("write_var: {other}"),
    }
}

/// Run an optimization, write its variables back by hand, and return the
/// relative difference between the re-evaluated merit and the reported one.
fn writeback(req: &Value) -> (f64, Value) {
    let out = ok(req);
    let mut p = req["prescription"].clone();
    for (v, got) in req["variables"].as_array().unwrap().iter().zip(out["variables"].as_array().unwrap()) {
        write_var(&mut p, v, num(&got["value"]));
    }
    let again = merit0(&with(req.clone(), json!({"prescription": p})));
    (rel(again, num(&out["merit"])), out)
}

/// Complex helpers for the fold-mirror closed forms.
fn cmul(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0)
}
fn cdiv(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    let d = b.0 * b.0 + b.1 * b.1;
    ((a.0 * b.0 + a.1 * b.1) / d, (a.1 * b.0 - a.0 * b.1) / d)
}
fn csqrt(a: (f64, f64)) -> (f64, f64) {
    let r = a.0.hypot(a.1);
    let re = ((r + a.0) / 2.0).sqrt();
    let im = ((r - a.0) / 2.0).sqrt().copysign(a.1);
    (re, im)
}

pub fn validation(rep: &mut Report) {
    operands(rep);
    variables(rep);
    algorithms(rep);
}

fn operands(rep: &mut Report) {
    let g = G_OPD;
    // a singlet, two fields, two wavelengths, square-grid pupil
    let sg = presc("singlet", vec![row(Some(60.0), 5.0, cst(1.6, 0.0), None), row(Some(-200.0), 90.0, cst(1.0, 0.0), None), row(None, 0.0, cst(1.0, 0.0), None)]);
    let src = json!({"kind": "collimated", "fields": [[0, 0], [0, 4]], "radius": 8.0, "n": 7});
    let base = |p: &Value, ops: Value| json!({"cmd": "optimize", "prescription": p, "wl": 0.55, "wavelengths": [0.5, 0.6], "source": src, "variables": [{"row": 1, "param": "thickness"}], "operands": ops});

    // spot: the pooled RMS about each field's centroid, from an independent trace
    let spot_ref = |p: &Value| -> (f64, usize, usize) {
        let tr = ok(&json!({"cmd": "trace", "prescription": p, "wl": 0.55, "wavelengths": [0.5, 0.6], "source": with(src.clone(), json!({"pattern": "grid"}))}));
        let rays = tr["rays"].as_array().unwrap();
        let mut by: std::collections::BTreeMap<u64, Vec<(f64, f64)>> = Default::default();
        let mut failed = 0;
        for r in rays {
            if r["status"] != json!("ok") {
                failed += 1;
                continue;
            }
            let pts = r["points"].as_array().unwrap();
            let last = &pts[pts.len() - 1];
            by.entry(r["field_index"].as_u64().unwrap()).or_default().push((num(&last[0]), num(&last[1])));
        }
        let mut ss = 0.0;
        for v in by.values() {
            let (cx, cy) = (v.iter().map(|p| p.0).sum::<f64>() / v.len() as f64, v.iter().map(|p| p.1).sum::<f64>() / v.len() as f64);
            ss += v.iter().map(|p| (p.0 - cx).powi(2) + (p.1 - cy).powi(2)).sum::<f64>();
        }
        // a failed ray counts as 1 mm in x and in y
        ((ss + 2.0 * failed as f64) / rays.len() as f64 * 1e6, rays.len(), failed)
    };
    let (want, n, _) = spot_ref(&sg);
    let m1 = merit0(&base(&sg, json!({"spot_weight": 1})));
    rep.add("OPD-1", g, &format!("Spot operand: merit with spot_weight 1 against the pooled RMS² from an independent trace ({n} rays, 2 fields × 2 wavelengths)"), "Merit = (1/N) Σ |landing − centroid of its field|², in µm² (definition, optimize.rs)", "relative Δ", 0.0, rel(m1, want), 1e-12, "The reference traces the same square-grid pupil with the trace command and takes the centroids itself.");
    let m3 = merit0(&base(&sg, json!({"spot_weight": 3})));
    rep.add("OPD-2", g, "Spot operand: weight 3 multiplies the merit by 9", "Merit = Σ (weight · residual)²", "ratio", 9.0, m3 / m1, 1e-12, "");
    let vig = presc("vignetted", vec![row(Some(60.0), 5.0, cst(1.6, 0.0), None), row(Some(-200.0), 90.0, cst(1.0, 0.0), Some(5.0)), row(None, 0.0, cst(1.0, 0.0), None)]);
    let (want, n, failed) = spot_ref(&vig);
    let mv = merit0(&with(base(&vig, json!({"spot_weight": 1})), json!({"ignore_apertures": false})));
    rep.add("OPD-3", g, &format!("Spot operand with vignetting (apertures kept): {failed} of {n} rays fail"), "A failed ray counts as a 1 mm miss in x and in y; the centroids use the rays that arrive", "relative Δ", 0.0, rel(mv, want), 1e-12, "A ray that fails must cost more than any ray that lands, or the optimizer could improve the merit by losing rays.");

    let fo = ok(&json!({"cmd": "first_order", "prescription": sg, "wl": 0.55}));
    let efl = num(&fo["efl"]);
    let me = merit0(&base(&sg, json!({"spot_weight": 0, "efl": {"value": 80.0, "weight": 2.0}})));
    rep.add("OPD-4", g, &format!("EFL operand (target 80 mm, weight 2) against first_order (EFL {efl:.4} mm)"), "Merit = ((EFL − target) · weight)²", "relative Δ", 0.0, rel(me, ((efl - 80.0) * 2.0).powi(2)), 1e-12, "");
    let mt = merit0(&base(&sg, json!({"spot_weight": 0, "track_max": {"value": 90.0, "weight": 3.0}})));
    let mt0 = merit0(&base(&sg, json!({"spot_weight": 0, "track_max": {"value": 100.0, "weight": 3.0}})));
    rep.add("OPD-5", g, "Track limit 90 mm on a 95 mm track (weight 3)", "Merit = ((track − limit) · weight)² = (5 · 3)² when over the limit", "", 225.0, mt, 1e-9, "Track = sum of thicknesses from the first vertex to the image.");
    rep.add("OPD-6", g, "Track limit 100 mm on the same 95 mm track", "A one-sided limit that is met adds nothing", "", 0.0, mt0, 0.0, "");

    // polarization operands: a collimated beam on a 45° metal fold mirror, every ray at exactly 45°
    let (nr, ni) = (0.2, 3.4);
    let fold = presc("fold", vec![row(None, 20.0, cst(1.0, 0.0), None), with(row(None, -30.0, cst(nr, ni), None), json!({"mirror": true, "tilt": [45.0, 0.0, 0.0], "follow": "Fold"})), row(None, 0.0, cst(1.0, 0.0), None)]);
    let s2 = std::f64::consts::FRAC_1_SQRT_2;
    let fsrc = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 2.0, "n": 5});
    let fq = |ops: Value| json!({"cmd": "optimize", "prescription": fold, "wl": 0.55, "source": fsrc, "polarization": {"jones": [[s2, 0.0], [s2, 0.0]]}, "variables": [{"row": 0, "param": "thickness"}], "operands": ops});
    // Fresnel at 45°: r_s = (c − q)/(c + q), r_p = (N²c − q)/(N²c + q), q = √(N² − sin²θ) (r_s = −r_p at normal incidence)
    let c45 = std::f64::consts::FRAC_PI_4.cos();
    let n2 = cmul((nr, ni), (nr, ni));
    let q = csqrt((n2.0 - 0.5, n2.1));
    let rs = cdiv((c45 - q.0, -q.1), (c45 + q.0, q.1));
    let n2c = (n2.0 * c45, n2.1 * c45);
    let rp = cdiv((n2c.0 - q.0, n2c.1 - q.1), (n2c.0 + q.0, n2c.1 + q.1));
    let (rs2, rp2) = (rs.0 * rs.0 + rs.1 * rs.1, rp.0 * rp.0 + rp.1 * rp.1);
    // retardance: phase of r_p/(−r_s), zero for an ideal (non-polarizing) mirror
    let z = cdiv(rp, (-rs.0, -rs.1));
    let ret = z.1.atan2(z.0).to_degrees().abs();
    let dia = (rs2 - rp2).abs() / (rs2 + rp2);
    let tr = (rs2 + rp2) / 2.0;
    // leak for a 45° input: 1 − |r_s + (−r_p)|² / (2(|r_s|² + |r_p|²))
    let sum = (rs.0 - rp.0, rs.1 - rp.1);
    let leak = 1.0 - (sum.0 * sum.0 + sum.1 * sum.1) / (2.0 * (rs2 + rp2));
    // state error against horizontal (1, 0, 0): s = x, so s₁ = (R_s − R_p)/(R_s + R_p)
    let ang = ((rs2 - rp2) / (rs2 + rp2)).acos().to_degrees();
    let fres = "Fresnel coefficients of N = 0.2 + 3.4i at 45° (Born & Wolf §14.2); input linear at 45°";
    let cases = [
        ("OPD-7", "Retardance operand (target 0°)", json!({"spot_weight": 0, "retardance": {"value": 0.0, "weight": 1.0}}), ret * ret, format!("retardance = |arg(r_p / −r_s)| = {ret:.6}°")),
        ("OPD-8", "Diattenuation operand (target 0)", json!({"spot_weight": 0, "diattenuation": {"value": 0.0, "weight": 1.0}}), dia * dia, format!("D = |R_s − R_p|/(R_s + R_p) = {dia:.6}")),
        ("OPD-9", "Transmission operand (at least 1, active)", json!({"spot_weight": 0, "transmission_min": {"value": 1.0, "weight": 1.0}}), (1.0 - tr).powi(2), format!("T = (R_s + R_p)/2 = {tr:.6}")),
        ("OPD-10", "Leak operand (target 0)", json!({"spot_weight": 0, "leak": {"value": 0.0, "weight": 1.0}}), leak, format!("leak = {leak:.6}; its residual is √leak, so the merit is the leak itself")),
        ("OPD-11", "State-error operand, target horizontal (1, 0, 0)", json!({"spot_weight": 0, "state_error": {"target": [1.0, 0.0, 0.0], "weight": 1.0}}), ang * ang, format!("angle on the Poincaré sphere = acos s₁ = {ang:.6}°")),
    ];
    for (id, title, ops, want, note) in cases {
        let m = merit0(&fq(ops));
        rep.add(id, g, &format!("{title} on a 45° metal fold mirror"), fres, "relative Δ", 0.0, rel(m, want), 1e-12, &note);
    }
    let m = merit0(&fq(json!({"spot_weight": 0, "transmission_min": {"value": 0.5, "weight": 1.0}})));
    rep.add("OPD-12", g, "Transmission operand (at least 0.5) when T = 0.94", "A one-sided limit that is met adds nothing", "", 0.0, m, 0.0, "");

    // thickness limits: a biconvex lens 2 mm thick, R = ±60 mm, semi-diameter 10 mm, 20 mm in front of a mirror
    let biconvex = presc("biconvex", vec![row(Some(60.0), 2.0, cst(1.6, 0.0), Some(10.0)), row(Some(-60.0), 20.0, cst(1.0, 0.0), Some(10.0)), with(row(None, -30.0, cst(1.0, 0.0), Some(10.0)), json!({"mirror": true})), row(None, 0.0, cst(1.0, 0.0), None)]);
    let sag = 60.0 - (60.0f64 * 60.0 - 100.0).sqrt();
    let lim = |key: &str, value: f64, weight: f64| merit0(&base(&biconvex, json!({"spot_weight": 0, key: {"value": value, "weight": weight}})));
    let eg = 2.0 - 2.0 * sag;
    rep.add("OPD-22", g, "Glass edge limit (at least 1 mm, weight 3) on a biconvex lens, R = ±60 mm, 2 mm thick, 20 mm across", "Edge = t − 2(R − √(R² − h²)); merit = ((limit − edge) · weight)²", "", ((1.0 - eg) * 3.0).powi(2), lim("min_edge_glass", 1.0, 3.0), 1e-12, &format!("Edge {eg:.6} mm."));
    // air: the 20 mm space to the mirror and the −30 mm space after it, which counts as +30 mm; the edge of the first is t + sag
    let ea = 20.0 + sag;
    let got = lim("min_center_air", 35.0, 2.0) + lim("min_edge_air", 21.0, 2.0) + lim("min_center_glass", 1.5, 2.0);
    let want = ((35.0f64 - 20.0) * 2.0).powi(2) + ((35.0f64 - 30.0) * 2.0).powi(2) + ((21.0 - ea) * 2.0).powi(2);
    rep.add("OPD-23", g, "Air limits on the same lens in front of a mirror (center at least 35 mm, edge at least 21 mm) and a glass center limit that is met", "Spaces are measured along the light, so the −30 mm after the mirror counts as 30 mm; edge = t + sag; a limit that is met adds nothing", "relative Δ", 0.0, rel(got, want), 1e-12, "");
    // weights: a zero weight leaves the merit of the rest alone; equal weights change nothing
    let ones = |f: Value, w: Value| merit0(&json!({"cmd": "optimize", "prescription": sg, "wl": 0.55, "wavelengths": w, "source": with(src.clone(), json!({"fields": f})), "variables": [{"row": 1, "param": "thickness"}], "operands": {"spot_weight": 1}}));
    let wm = |o: Value| merit0(&base(&sg, with(json!({"spot_weight": 1}), o)));
    let dev = rel(wm(json!({"field_weights": [0, 5]})), ones(json!([[0, 4]]), json!([0.5, 0.6])))
        .max(rel(wm(json!({"wavelength_weights": [0, 2]})), ones(json!([[0, 0], [0, 4]]), json!([0.6]))))
        .max(rel(wm(json!({"field_weights": [3, 3], "wavelength_weights": [2, 2]})), m1))
        .max(rel(wm(json!({"field_weights": [1, 3]})), 0.25 * ones(json!([[0, 0]]), json!([0.5, 0.6])) + 0.75 * ones(json!([[0, 4]]), json!([0.5, 0.6]))));
    rep.add("OPD-24", g, "Field and wavelength weights: weight 0 on one of two fields or wavelengths, equal weights, and field weights 1 : 3", "The merit of the other field or wavelength alone; the unweighted merit; ¼ and ¾ of the two single-field merits", "max relative Δ", 0.0, dev, 1e-12, "");

    // custom operands
    let cu = |c: Value| base(&sg, json!({"spot_weight": 0, "custom": [c]}));
    let m = merit0(&cu(json!({"cmd": {"cmd": "first_order"}, "path": "efl", "value": 80.0, "weight": 2.0})));
    rep.add("OPD-13", g, "Custom operand reading first_order → efl (target 80, weight 2) against the built-in EFL operand", "The same residual, ((EFL − 80) · 2)²", "relative Δ", 0.0, rel(m, me), 1e-12, "");
    let mut dev = 0.0f64;
    let mut note = String::new();
    for (op, v, active) in [("min", 80.0, true), ("min", 70.0, false), ("max", 70.0, true), ("max", 80.0, false)] {
        let m = merit0(&cu(json!({"cmd": {"cmd": "first_order"}, "path": "efl", "op": op, "value": v, "weight": 2.0})));
        let want = if active { ((efl - v) * 2.0).powi(2) } else { 0.0 };
        dev = dev.max((m - want).abs());
        note += &format!("{op} {v}: {} ; ", if active { "active" } else { "inactive" });
    }
    rep.add("OPD-14", g, &format!("Custom one-sided operands on EFL = {efl:.3} mm: min 80 and max 70 active, min 70 and max 80 inactive"), "min penalizes values below the limit, max values above it; a met limit adds nothing", "max |Δ merit|", 0.0, dev, 1e-9, &note);
    // aggregates: spots fields[*].rms, the command run directly with the same beam
    let sp = ok(&json!({"cmd": "spots", "prescription": sg, "wl": 0.55, "wavelengths": [0.5, 0.6], "source": src}));
    let rms: Vec<f64> = sp["fields"].as_array().unwrap().iter().map(|f| num(&f["rms"])).collect();
    let nn = rms.len() as f64;
    let aggs = [
        ("mean", rms.iter().sum::<f64>() / nn),
        ("max", rms.iter().cloned().fold(f64::MIN, f64::max)),
        ("min", rms.iter().cloned().fold(f64::MAX, f64::min)),
        ("sum", rms.iter().sum::<f64>()),
        ("rms", (rms.iter().map(|x| x * x).sum::<f64>() / nn).sqrt()),
        ("maxabs", rms.iter().map(|x| x.abs()).fold(0.0, f64::max)),
    ];
    let ops: Vec<Value> = aggs.iter().map(|(a, _)| json!({"cmd": {"cmd": "spots"}, "path": "fields[*].rms", "agg": a, "value": 0.0})).collect();
    let o = ok(&with(base(&sg, json!({"spot_weight": 0, "custom": ops})), json!({"max_iter": 0})));
    let got: Vec<f64> = o["start"]["custom"].as_array().unwrap().iter().map(num).collect();
    let dev = aggs.iter().zip(&got).map(|((_, w), g)| rel(*g, *w)).fold(0.0, f64::max);
    rep.add("OPD-15", g, "Custom operand aggregates (mean, max, min, sum, rms, maxabs) of spots → fields[*].rms, the spots command given no beam of its own", "The same numbers from the spots command run directly with the optimization's source and wavelengths", "max relative Δ", 0.0, dev, 1e-12, &format!("Field RMS {:.4} and {:.4} mm. The operand's command inherits the optimization's source, wavelengths and polarization unless it sets its own; before this, it traced a single chief ray and read 0.", rms[0], rms[1]));
    let m = merit0(&cu(json!({"cmd": {"cmd": "first_order"}, "path": "no_such_key", "value": 0.0, "weight": 2.0})));
    let w = ok(&with(cu(json!({"cmd": {"cmd": "first_order"}, "path": "no_such_key", "value": 0.0, "weight": 2.0})), json!({"max_iter": 0})));
    rep.add("OPD-16", g, "Custom operand whose path matches nothing (weight 2)", "Adds the constant (1000 · weight)² and says so in warnings", "", 4e6, m, 0.0, &format!("Warning: {}", w["warnings"][0].as_str().unwrap_or("none")));
    let nw = w["warnings"].as_array().map_or(0, |a| a.len()) + ok(&with(cu(json!({"cmd": {"cmd": "first_order"}, "path": "efl", "value": 80.0})), json!({"max_iter": 0})))["warnings"].as_array().map_or(0, |a| a.len());
    rep.add("OPD-17", g, "Warnings: one for the operand that matched nothing, none for a working operand", "Every operand that gives no value is reported", "warnings", 1.0, nw as f64, 0.0, "");
    // malformed operands are rejected, not ignored
    let bad = [
        json!({"spot": 1}),
        json!({"efl": {"value": 100.0, "wieght": 3.0}}),
        json!({"custom": [{"cmd": {"cmd": "first_order"}, "path": "efl", "value": 1.0, "aggregate": "max"}]}),
        json!({"state_error": {"target": [1, 0, 0], "angle": 2.0}}),
        json!({"custom": [{"cmd": {"cmd": "first_order"}, "path": "efl", "value": 1.0, "op": "below"}]}),
        json!({"custom": [{"cmd": {"cmd": "first_order"}, "path": "efl", "value": 1.0, "agg": "median"}]}),
        json!({"custom": [{"cmd": {"cmd": "optimize"}, "path": "merit", "value": 1.0}]}),
    ];
    let rejected = bad.iter().filter(|o| call(&with(base(&sg, (*o).clone()), json!({"max_iter": 0}))).get("error").is_some()).count();
    let vbad = call(&json!({"cmd": "optimize", "prescription": sg, "wl": 0.55, "source": src, "variables": [{"row": 0, "param": "curvature", "minimum": 0.0}]})).get("error").is_some();
    rep.add("OPD-18", g, "Malformed operands and variables: a misspelt operand, weight, aggregate key, state-error field, op name, aggregate name, a nested optimization, a misspelt variable bound", "Each is an error naming the problem; none is silently ignored", "rejected (of 8)", 8.0, (rejected + usize::from(vbad)) as f64, 0.0, "Before this, a misspelt key such as \"wieght\" or \"minimum\" was dropped without a word.");
    // the parts add up
    let parts = [json!({"spot_weight": 1}), json!({"spot_weight": 0, "efl": {"value": 80.0, "weight": 2.0}}), json!({"spot_weight": 0, "track_max": {"value": 90.0, "weight": 3.0}}), json!({"spot_weight": 0, "custom": [{"cmd": {"cmd": "spots"}, "path": "fields[*].rms", "agg": "max", "value": 0.0, "weight": 1000.0}]})];
    let sum: f64 = parts.iter().map(|o| merit0(&base(&sg, o.clone()))).sum();
    let all = merit0(&base(&sg, json!({"spot_weight": 1, "efl": {"value": 80.0, "weight": 2.0}, "track_max": {"value": 90.0, "weight": 3.0}, "custom": [{"cmd": {"cmd": "spots"}, "path": "fields[*].rms", "agg": "max", "value": 0.0, "weight": 1000.0}]})));
    rep.add("OPD-19", g, "Additivity: spot + EFL + track + custom together against the sum of each alone", "Merit = Σ of every operand's squared residuals", "relative Δ", 0.0, rel(all, sum), 1e-12, "");
    // configurations combine with their weights
    let c1 = json!({"spot_weight": 0, "efl": {"value": 80.0, "weight": 2.0}});
    let c2 = json!({"spot_weight": 1});
    let sg2 = presc("singlet", vec![row(Some(60.0), 5.0, cst(1.6, 0.0), None), row(Some(-150.0), 90.0, cst(1.0, 0.0), None), row(None, 0.0, cst(1.0, 0.0), None)]);
    let mc = merit0(&with(base(&sg, json!({})), json!({"configs": [{"prescription": sg, "operands": c1, "weight": 2.0}, {"prescription": sg2, "operands": c2, "weight": 0.5}]})));
    let want = 2.0 * merit0(&base(&sg, c1.clone())) + 0.5 * merit0(&base(&sg2, c2.clone()));
    rep.add("OPD-20", g, "Two configurations (different prescriptions and operands, weights 2 and 0.5)", "Merit = Σ weight_k · merit_k", "relative Δ", 0.0, rel(mc, want), 1e-12, "The shared variable (the back thickness) takes its start value from the request's prescription in every configuration.");
}

fn variables(rep: &mut Report) {
    let g = G_OPD;
    let src2 = json!({"kind": "collimated", "fields": [[0, 0], [0, 3]], "radius": 6.0, "n": 7});
    // every geometric variable on an aspheric singlet
    let asph = presc("asphere", vec![with(row(Some(60.0), 5.0, cst(1.6, 0.0), None), json!({"asphere": [0.0, 0.0, 0.0]})), row(Some(-200.0), 90.0, cst(1.0, 0.0), None), row(None, 0.0, cst(1.0, 0.0), None)]);
    let vars = json!([{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}, {"row": 1, "param": "thickness", "min": 80.0}, {"row": 0, "param": "conic"},
        {"row": 0, "param": "a4"}, {"row": 0, "param": "a6"}, {"row": 1, "param": "a8"}, {"row": 1, "param": "tilt", "term": 0}, {"row": 1, "param": "decenter", "term": 1}]);
    let r1 = json!({"cmd": "optimize", "prescription": asph, "wl": 0.55, "source": src2, "variables": vars, "operands": {"spot_weight": 1, "efl": {"value": 95.0, "weight": 10.0}}, "max_iter": 4});
    // freeform terms
    let ff = presc("freeform", vec![
        with(row(None, 4.0, cst(1.52, 0.0), Some(12.0)), json!({"kind": "zernike", "radius": 70.0, "zernike": [0.0, 0.0, 0.0, 0.01, 0.0], "norm_radius": 12.0})),
        with(row(None, 4.0, cst(1.0, 0.0), Some(12.0)), json!({"kind": "qcon", "radius": -90.0, "qcon": [0.0, 0.0], "norm_radius": 11.0})),
        with(row(None, 3.0, cst(1.6, 0.0), Some(12.0)), json!({"kind": "polynomial", "radius": 120.0, "poly": [[2, 0, 1e-4], [0, 2, -1e-4]]})),
        row(Some(-150.0), 60.0, cst(1.0, 0.0), Some(12.0)), row(None, 0.0, cst(1.0, 0.0), None)]);
    let r2 = json!({"cmd": "optimize", "prescription": ff, "wl": 0.55, "source": src2, "variables": [{"row": 0, "param": "zernike", "term": 3}, {"row": 1, "param": "qcon", "term": 1}, {"row": 2, "param": "poly", "term": 1}, {"row": 3, "param": "thickness"}], "operands": {"spot_weight": 1}, "max_iter": 3});
    // coating layers, one tied to another surface
    let lay = |nm: f64| json!({"name": "ar", "items": [layer(1.38, nm)]});
    let plate = presc("coated plate", vec![with(row(None, 5.0, cst(1.52, 0.0), None), json!({"coating": lay(60.0)})), with(row(None, 10.0, cst(1.0, 0.0), None), json!({"coating": lay(60.0)})), row(None, 0.0, cst(1.0, 0.0), None)]);
    let r3 = json!({"cmd": "optimize", "prescription": plate, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 1.0, "n": 3}, "variables": [{"row": 0, "param": "layer_nm", "layer": 0, "min": 0.0, "max": 300.0, "tied": [[1, 0]]}], "operands": {"spot_weight": 0, "transmission_min": {"value": 1.0, "weight": 100.0}}, "max_iter": 5});
    // a crystal plate's orientation
    let xtal = presc("plate", vec![with(row(None, 0.8, cst(1.6, 0.0), Some(6.0)), json!({"crystal": {"kind": "biaxial", "indices": [cst(1.54, 0.0), cst(1.55, 0.0), cst(1.553, 0.0)], "euler": [20.0, 0.0, 0.0], "mode": "slow"}})), row(None, 10.0, cst(1.0, 0.0), Some(6.0)), row(None, 0.0, cst(1.0, 0.0), None)]);
    let r4 = json!({"cmd": "optimize", "prescription": xtal, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 2.0, "n": 3}, "variables": [{"row": 0, "param": "crystal_euler", "term": 0, "min": -90.0, "max": 90.0}], "operands": {"spot_weight": 0, "state_error": {"target": [0.0, 0.0, 1.0], "weight": 1.0}}, "max_iter": 4});
    // higher asphere terms and the x section of a biconic surface
    let bic = presc("biconic", vec![with(row(Some(60.0), 5.0, cst(1.6, 0.0), None), json!({"kind": "biconic", "radius_x": 70.0, "conic_x": 0.1})), row(Some(-200.0), 90.0, cst(1.0, 0.0), None), row(None, 0.0, cst(1.0, 0.0), None)]);
    let r5 = json!({"cmd": "optimize", "prescription": bic, "wl": 0.55, "source": src2, "variables": [{"row": 0, "param": "curvature_x"}, {"row": 0, "param": "conic_x"}, {"row": 1, "param": "a10"}, {"row": 1, "param": "a12"}, {"row": 1, "param": "a20"}], "operands": {"spot_weight": 1}, "max_iter": 4});
    let mut worst = 0.0f64;
    let mut note = String::new();
    for (name, r) in [("aspheric singlet", &r1), ("freeform", &r2), ("coating", &r3), ("crystal", &r4), ("biconic", &r5)] {
        for alg in ["dls", "trust_region", "nelder_mead"] {
            let req = with(r.clone(), json!({"algorithm": alg}));
            let (d, out) = writeback(&req);
            worst = worst.max(d);
            if alg == "dls" {
                note += &format!("{name}: merit {:.4e} → {:.4e}; ", num(&out["merit_start"]), num(&out["merit"]));
            }
        }
    }
    rep.add("OPD-21", g, "Every kind of variable (curvature, thickness, conic, a4 to a20, the x curvature and conic of a biconic surface, tilt, decenter, Zernike, Q-con and polynomial terms, a tied coating layer, a crystal orientation), each algorithm: the reported values written back into the prescription by hand", "Re-evaluating the written-back design gives the merit the optimizer reported", "max relative Δ", 0.0, worst, 1e-9, &format!("15 runs. The write-back goes through the prescription's JSON fields, not the optimizer's setter. {note}"));
}

fn algorithms(rep: &mut Report) {
    let g = G_ALG;
    let algs: [(&str, Value); 4] = [
        ("damped least squares", json!({})),
        ("damped least squares, central differences", json!({"jacobian": "central"})),
        ("trust region (dogleg)", json!({"algorithm": "trust_region"})),
        ("Nelder–Mead simplex", json!({"algorithm": "nelder_mead"})),
    ];
    // a sphere becomes a paraboloid: one variable, exact answer K = −1
    let mirror = with(row(Some(-200.0), -100.0, cst(1.5, 0.0), Some(30.0)), json!({"mirror": true}));
    let par = presc("mirror", vec![mirror, row(None, 0.0, cst(1.0, 0.0), None)]);
    let preq = json!({"cmd": "optimize", "prescription": par, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 25.0, "n": 9}, "variables": [{"row": 0, "param": "conic"}], "operands": {"spot_weight": 1}, "max_iter": 60});
    // the best-form singlet with its EFL held
    let sg = presc("singlet", vec![row(Some(100.0), 1.0, cst(1.5, 0.0), None), row(Some(-100.0), 99.0, cst(1.0, 0.0), None), row(None, 0.0, cst(1.0, 0.0), None)]);
    let sreq = json!({"cmd": "optimize", "prescription": sg, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 2.0, "n": 9},
        "variables": [{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}, {"row": 1, "param": "thickness"}], "operands": {"spot_weight": 1, "efl": {"value": 100.0, "weight": 100.0}}, "max_iter": 200});
    let n: f64 = 1.5;
    let q_theory = 2.0 * (n * n - 1.0) / (n + 2.0);
    for (k, (name, extra)) in algs.iter().enumerate() {
        let o = ok(&with(preq.clone(), extra.clone()));
        rep.add(&format!("ALG-{}", 1 + 2 * k), g, &format!("{name}: a spherical mirror (R = −200 mm, f/4) made stigmatic by its conic constant"), "Only the paraboloid, K = −1, images an axial point at infinity without aberration", "", -1.0, num(&o["variables"][0]["value"]), 1e-6, &format!("{} iterations, {} merit evaluations, RMS spot {:.2e} µm.", o["iterations"], o["evaluations"], num(&o["now"]["rms_um"])));
        let o = ok(&with(sreq.clone(), extra.clone()));
        let (c1, c2) = (num(&o["variables"][0]["value"]), num(&o["variables"][1]["value"]));
        rep.add(&format!("ALG-{}", 2 + 2 * k), g, &format!("{name}: best-form singlet (n = 1.5, f = 100 mm, f/25), shape factor"), "Third-order thin-lens theory: q = 2(n²−1)/(n+2) = 0.714 (as OPT-3)", "", q_theory, (c1 + c2) / (c1 - c2), 0.02, &format!("EFL {:.6} mm, merit {:.6e}, {} merit evaluations.", num(&o["now"]["efl"]), num(&o["merit"]), o["evaluations"]));
    }
    // a two-layer AR coating (MgF₂-like 1.38 over 2.1 on 1.52) from a poor start: a multimodal merit with active bounds
    let vc = |d1: f64, d2: f64| presc("v-coat", vec![with(row(None, 5.0, cst(1.52, 0.0), None), json!({"coating": {"name": "v", "items": [layer(1.38, d1), layer(2.1, d2)]}})), row(None, 10.0, cst(1.0, 0.0), None), row(None, 0.0, cst(1.0, 0.0), None)]);
    let vreq = json!({"cmd": "optimize", "prescription": vc(180.0, 100.0), "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 1.0, "n": 3},
        "variables": [{"row": 0, "param": "layer_nm", "layer": 0, "min": 0.0, "max": 400.0}, {"row": 0, "param": "layer_nm", "layer": 1, "min": 0.0, "max": 400.0}],
        "operands": {"spot_weight": 0, "transmission_min": {"value": 1.0, "weight": 100.0}}, "max_iter": 100});
    // the best possible: a perfect front surface, only the bare back surface reflects
    let t_best = 1.0 - ((1.52f64 - 1.0) / 2.52).powi(2);
    let mut viol = 0.0f64;
    let mut seen = vec![];
    let runs: Vec<(&str, Value)> = vec![
        ("damped least squares", vreq.clone()),
        ("trust region", with(vreq.clone(), json!({"algorithm": "trust_region"}))),
        ("Nelder–Mead", with(vreq.clone(), json!({"algorithm": "nelder_mead"}))),
        ("multi-start (8)", with(vreq.clone(), json!({"cmd": "global_optimize", "starts": 8, "seed": 1, "algorithm": "trust_region"}))),
        ("differential evolution", with(vreq.clone(), json!({"cmd": "global_optimize", "strategy": "differential_evolution", "seed": 1, "algorithm": "trust_region"}))),
        ("gorilla troops", with(vreq.clone(), json!({"cmd": "global_optimize", "strategy": "gorilla", "seed": 1, "algorithm": "trust_region"}))),
    ];
    for (name, r) in &runs {
        let o = ok(r);
        for v in o["variables"].as_array().unwrap() {
            let x = num(&v["value"]);
            viol = viol.max((-x).max(x - 400.0).max(0.0));
        }
        seen.push((*name, num(&o["now"]["t_mean"]), o["variables"].as_array().unwrap().iter().map(|v| num(&v["value"])).collect::<Vec<_>>()));
    }
    let desc: String = seen.iter().map(|(n, t, v)| format!("{n}: T = {t:.6} at ({:.1}, {:.1}) nm; ", v[0], v[1])).collect();
    rep.add("ALG-9", g, "Two-layer AR coating from a poor start (180, 100 nm), layers bounded to 0–400 nm: every algorithm and the three global strategies stay inside the bounds", "Bounds are hard limits", "largest violation (nm)", 0.0, viol, 0.0, &desc);
    for (k, idx) in [(10, 1usize), (11, 2), (12, 4), (17, 5)] {
        let (name, t, _) = &seen[idx];
        rep.add(&format!("ALG-{k}"), g, &format!("Same coating, {name}: transmission reached"), "A perfect two-layer AR front surface leaves only the bare back surface: T = 1 − ((1.52 − 1)/2.52)² = 0.957420", "", t_best, *t, 2e-5, if idx == 1 { "Damped least squares from this start drives the first layer to its 400 nm bound and stops there, a genuine constrained local minimum; the trust region takes a different path into the global one. Neither local method is guaranteed to; the global strategies exist for this." } else { "" });
    }
    // differential evolution: deterministic for a seed, and seed-independent at convergence
    let de = |seed: u64| ok(&with(vreq.clone(), json!({"cmd": "global_optimize", "strategy": "differential_evolution", "seed": seed, "algorithm": "trust_region"})));
    let (a, b, c) = (de(1), de(1), de(7));
    let same = a["variables"] == b["variables"] && a["merit"] == b["merit"] && a["evolution"] == b["evolution"];
    rep.add("ALG-13", g, "Differential evolution run twice with the same seed", "Identical results (seeded generator; trials of a generation are built before any is evaluated, so parallel evaluation cannot change them)", "identical", 1.0, f64::from(u8::from(same)), 0.0, "");
    rep.add("ALG-14", g, "Differential evolution with another seed (7)", "The same optimum, T = 0.957420", "", t_best, num(&c["now"]["t_mean"]), 2e-5, &format!("{} merit evaluations in {} generations.", c["evolution"]["evaluations"], c["evolution"]["generations"]));
    let curve: Vec<f64> = a["evolution"]["best_merit"].as_array().unwrap().iter().map(num).collect();
    let rises = curve.windows(2).filter(|w| w[1] > w[0]).count();
    rep.add("ALG-15", g, "Differential evolution: best merit of the population, generation by generation", "Selection keeps a trial only if it is no worse than its parent, so the best never rises", "rises", 0.0, rises as f64, 0.0, &format!("{:.4e} → {:.4e} over {} generations.", curve[0], curve[curve.len() - 1], curve.len() - 1));
    // the gorilla troops: deterministic for a seed, seed-independent at convergence, and the silverback never worsens
    let gto = |seed: u64| ok(&with(vreq.clone(), json!({"cmd": "global_optimize", "strategy": "gorilla", "seed": seed, "algorithm": "trust_region"})));
    let (a, b, c) = (gto(1), gto(1), gto(7));
    let same = a["variables"] == b["variables"] && a["merit"] == b["merit"] && a["evolution"] == b["evolution"];
    rep.add("ALG-18", g, "Gorilla troops optimizer run twice with the same seed", "Identical results (seeded generator; each phase builds every candidate before any is evaluated)", "identical", 1.0, f64::from(u8::from(same)), 0.0, "");
    rep.add("ALG-19", g, "Gorilla troops optimizer with another seed (7)", "The same optimum, T = 0.957420", "", t_best, num(&c["now"]["t_mean"]), 2e-5, &format!("{} merit evaluations in {} generations.", c["evolution"]["evaluations"], c["evolution"]["generations"]));
    let curve: Vec<f64> = a["evolution"]["best_merit"].as_array().unwrap().iter().map(num).collect();
    let rises = curve.windows(2).filter(|w| w[1] > w[0]).count();
    rep.add("ALG-20", g, "Gorilla troops optimizer: the silverback's merit, generation by generation", "A candidate replaces its gorilla only if strictly better, so the best never rises", "rises", 0.0, rises as f64, 0.0, &format!("{:.4e} → {:.4e} over {} generations.", curve[0], curve[curve.len() - 1], curve.len() - 1));
    // the other population searches on the same coating: each reaches the optimum, is deterministic
    // for a seed, and its best merit never rises
    let others = [("ALG-21", "particle_swarm", "Particle swarm"), ("ALG-22", "cma_es", "CMA-ES"), ("ALG-23", "basin_hopping", "Basin hopping"), ("ALG-24", "simulated_annealing", "Simulated annealing")];
    let (mut rises, mut differ) = (0usize, 0usize);
    for (id, strategy, name) in others {
        let run = || ok(&with(vreq.clone(), json!({"cmd": "global_optimize", "strategy": strategy, "seed": 1, "algorithm": "trust_region"})));
        let (a, b) = (run(), run());
        if !(a["variables"] == b["variables"] && a["merit"] == b["merit"] && a["evolution"] == b["evolution"]) {
            differ += 1;
        }
        let curve: Vec<f64> = a["evolution"]["best_merit"].as_array().unwrap().iter().map(num).collect();
        rises += curve.windows(2).filter(|w| w[1] > w[0]).count();
        rep.add(id, g, &format!("Same coating, {name} (seed 1, then the local polish): transmission reached"), "T = 1 − ((1.52 − 1)/2.52)² = 0.957420", "", t_best, num(&a["now"]["t_mean"]), 2e-5, &format!("{} merit evaluations in {} generations.", a["evolution"]["evaluations"], a["evolution"]["generations"]));
    }
    rep.add("ALG-25", g, "Particle swarm, CMA-ES, basin hopping and simulated annealing: each run twice with the same seed, and the best merit generation by generation", "Identical results for a seed (every draw from the seeded generator, in a fixed order); the best kept so far never rises", "runs that differ + rises", 0.0, (differ + rises) as f64, 0.0, "");
    // thin films: analytic thickness derivatives, and needle optimization
    let lossy = vec![
        pt_core::thinfilm::isotropic::IsoLayer { n: pt_core::math::c(2.1, 0.01), d_nm: 80.0 },
        pt_core::thinfilm::isotropic::IsoLayer { n: pt_core::math::c(1.46, 0.0), d_nm: 110.0 },
        pt_core::thinfilm::isotropic::IsoLayer { n: pt_core::math::c(0.13, 3.3), d_nm: 8.0 },
        pt_core::thinfilm::isotropic::IsoLayer { n: pt_core::math::c(1.46, 0.0), d_nm: 95.0 },
    ];
    let worst = crate::coatdesign::derivative_check(&lossy, 1.0, 1.52, 0.55, 40.0);
    rep.add("ALG-26", g, "Coating optimization: analytic thickness derivatives of R, T, A, Rs, Rp, Ts, Tp, retardance and diattenuation (reflected and transmitted), a 4-layer stack with a silver layer at 40°", "Central differences (±0.001 nm)", "largest relative difference", 0.0, worst, 1e-6, "");
    let ar = |strategy: &str| ok(&json!({"cmd": "coating_optimize", "coating": {"name": "AR", "items": [layer(1.46, 94.0)]}, "n_in": cst(1.0, 0.0), "n_out": cst(1.52, 0.0),
        "needle_materials": [{"Iso": cst(2.3, 0.0)}, {"Iso": cst(1.46, 0.0)}], "strategy": strategy, "max_iter": 50,
        "targets": [{"quantity": "R", "wl": [0.42, 0.68], "aoi_deg": 0, "points": 27, "value": 0}]}));
    let (one, grown) = (ar("local"), ar("needle"));
    let mean_r = |o: &Value| { let v = o["targets"][0]["now"].as_array().unwrap(); v.iter().map(num).sum::<f64>() / v.len() as f64 };
    let quarter = ((1.52f64 - 1.46 * 1.46) / (1.52 + 1.46 * 1.46)).powi(2);
    rep.add("ALG-27", g, "Needle optimization with gradual evolution: a broadband AR coating (420–680 nm, glass 1.52) grown from one low-index layer with materials 2.30 and 1.46", "Tikhonravov, Trubetskov & DeBell, Appl. Opt. 35, 5493 (1996): needles and grown layers reach designs no thickness optimization of the start can. A single 1.46 layer cannot go below its quarter-wave minimum, R = ((1.52 − 1.46²)/(1.52 + 1.46²))² = 2.81 %; the grown design's mean R must be below a fifth of that", "mean R above 0.56 %", 0.0, (mean_r(&grown) - quarter / 5.0).max(0.0), 0.0,
        &format!("single layer optimized: mean R {:.3} %; grown: {} layers, {:.0} nm, mean R {:.3} %, {} passes.", 100.0 * mean_r(&one), grown["layers"], num(&grown["thickness_nm"]), 100.0 * mean_r(&grown), grown["needle"]["passes"].as_array().map_or(0, |p| p.len())));
    // the default tracer: the batch tracer where it gives the full tracer's answer, else the full tracer
    let s20 = with(sreq.clone(), json!({"max_iter": 20}));
    let (auto, full) = (ok(&s20), ok(&with(s20.clone(), json!({"backend": "full"}))));
    let mut coated = sreq["prescription"].clone();
    coated["rows"][0]["coating"] = json!({"name": "b", "items": [{"Layer": {"medium": {"Biaxial": {"n": [cst(1.6, 0.0), cst(1.5, 0.0), cst(1.5, 0.0)], "phi_deg": 30, "theta_deg": 0, "psi_deg": 0}}, "thickness": {"Nm": 100.0}, "label": ""}}]});
    let fallback = ok(&with(s20.clone(), json!({"prescription": coated})));
    let wrong = usize::from(auto["backend"] != "cpu") + usize::from(full["backend"] != "full") + usize::from(fallback["backend"] != "full");
    rep.add("ALG-28", g, "The optimizer's default tracer: the singlet above (20 iterations), and the same lens with a birefringent coating, which the batch tracer cannot trace with polarization", "The batch tracer (CPU, f64) where its start equals the full tracer's, with the same result; else the full tracer", "relative merit difference + wrong choices", 0.0, rel(num(&auto["merit"]), num(&full["merit"])) + wrong as f64, 1e-9,
        &format!("merit {:.12} (batch) against {:.12} (full); with the birefringent coating: {}.", num(&auto["merit"]), num(&full["merit"]), fallback["backend"]));
    // a request for an unknown method is an error
    let sreq0 = with(sreq.clone(), json!({"max_iter": 0}));
    let errs = [json!({"algorithm": "newton"}), json!({"jacobian": "complex_step"}), json!({"cmd": "global_optimize", "strategy": "anneal"})].iter().filter(|e| call(&with(sreq0.clone(), (*e).clone())).get("error").is_some()).count();
    rep.add("ALG-16", g, "Unknown algorithm, Jacobian and strategy names", "Rejected with the list of choices", "rejected (of 3)", 3.0, errs as f64, 0.0, "");
}
