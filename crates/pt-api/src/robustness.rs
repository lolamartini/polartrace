//! Validation group "Numerical robustness: limits, continuity and invariance".
//!
//! Each case drives an algorithm to an edge of its domain — exactly grazing
//! incidence, critical and Brewster angles, degenerate eigenvalues, Rayleigh
//! anomalies, rays tangent to a surface, dispersion formulas outside their
//! range — or sweeps it finely through one, and checks that the answer is
//! finite, conserves energy, is continuous, and is unchanged by a rigid motion
//! of the whole system. Several cases are regression tests for defects found
//! by this review (0.27): NaN at 90° incidence, a failed mode classification of
//! uniaxial layers near their optic axis, a NaN flux factor for a tangent ray,
//! garbage at grazing incidence on a grating, silent NaN from out-of-range
//! dispersion data.
use super::*;
use pt_core::validation::Report;

fn run_cmd(req: &Value) -> Value {
    serde_json::from_str(&crate::call(&req.to_string())).unwrap()
}
fn cst(n: f64, k: f64) -> Value {
    json!({"Constant": {"n": n, "k": k}})
}
fn lay(n: f64, nm: f64) -> Value {
    json!({"Layer": {"medium": {"Iso": cst(n, 0.0)}, "thickness": {"Nm": nm}, "label": ""}})
}
fn biax(n: [f64; 3], phi: f64, theta: f64, psi: f64, nm: f64) -> Value {
    json!({"Layer": {"medium": {"Biaxial": {"n": [cst(n[0], 0.0), cst(n[1], 0.0), cst(n[2], 0.0)], "phi_deg": phi, "theta_deg": theta, "psi_deg": psi}}, "thickness": {"Nm": nm}, "label": ""}})
}
fn row(radius: Option<f64>, t: f64, m: Value, sd: Option<f64>, extra: Value) -> Value {
    let mut r = json!({"name": "", "radius": radius, "conic": 0.0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "coating": {"name": "", "items": []}, "mirror": false});
    if let Value::Object(e) = extra {
        for (k, v) in e {
            r[k] = v;
        }
    }
    r
}
/// Largest |x| over the numbers of a JSON array (NaN/null → infinity).
fn arr_max(v: &Value, f: impl Fn(f64) -> f64) -> f64 {
    v.as_array().map(|a| a.iter().map(|x| x.as_f64().map(&f).unwrap_or(f64::INFINITY)).fold(0.0, f64::max)).unwrap_or(f64::INFINITY)
}
/// Count of non-finite numbers (null in JSON) anywhere in a value.
fn nonfinite(v: &Value) -> usize {
    match v {
        Value::Null => 1,
        Value::Number(x) => usize::from(!x.as_f64().unwrap_or(f64::NAN).is_finite()),
        Value::Array(a) => a.iter().map(nonfinite).sum(),
        Value::Object(o) => o.values().map(nonfinite).sum(),
        _ => 0,
    }
}

type M3r = [[f64; 3]; 3];
fn rx(a: f64) -> M3r { [[1.0, 0.0, 0.0], [0.0, a.cos(), -a.sin()], [0.0, a.sin(), a.cos()]] }
fn ry(a: f64) -> M3r { [[a.cos(), 0.0, a.sin()], [0.0, 1.0, 0.0], [-a.sin(), 0.0, a.cos()]] }
fn rz(a: f64) -> M3r { [[a.cos(), -a.sin(), 0.0], [a.sin(), a.cos(), 0.0], [0.0, 0.0, 1.0]] }
fn mm(a: &M3r, b: &M3r) -> M3r {
    let mut o = [[0.0; 3]; 3];
    for i in 0..3 { for j in 0..3 { for k in 0..3 { o[i][j] += a[i][k] * b[k][j]; } } }
    o
}
fn mv(a: &M3r, v: [f64; 3]) -> [f64; 3] {
    [0, 1, 2].map(|i| a[i][0] * v[0] + a[i][1] * v[1] + a[i][2] * v[2])
}
fn mtv(a: &M3r, v: [f64; 3]) -> [f64; 3] {
    [0, 1, 2].map(|i| a[0][i] * v[0] + a[1][i] * v[1] + a[2][i] * v[2])
}
/// Angles (deg) with R = Rx(a)·Ry(b)·Rz(c), the convention of `global.tilt`.
fn to_xyz(m: &M3r) -> [f64; 3] {
    let b = m[0][2].clamp(-1.0, 1.0).asin();
    let a = (-m[1][2]).atan2(m[2][2]);
    let c = (-m[0][1]).atan2(m[0][0]);
    [a.to_degrees(), b.to_degrees(), c.to_degrees()]
}

pub fn extend(rep: &mut Report) {
    let g = "Numerical robustness: limits, continuity and invariance";
    let none = json!({"name": "", "items": []});
    let hr = json!({"name": "HR", "items": (0..16).map(|i| if i % 2 == 0 { lay(2.35, 58.5) } else { lay(1.46, 94.2) }).collect::<Vec<_>>()});

    // ROB-1: exactly grazing incidence
    {
        let mut worst = 0.0f64;
        let mut bad = 0usize;
        for (a, b, c) in [(cst(1.0, 0.0), cst(1.5, 0.0), none.clone()), (cst(1.5, 0.0), cst(1.0, 0.0), none.clone()), (cst(1.0, 0.0), cst(0.13, 3.3), none.clone()), (cst(1.0, 0.0), cst(1.52, 0.0), hr.clone()), (cst(1.0, 0.0), cst(1.52, 0.0), json!({"name": "bi", "items": [biax([1.5, 1.7, 1.9], 20.0, 35.0, -50.0, 210.0)]}))] {
            let r = run_cmd(&json!({"cmd": "coating_scan", "coating": c, "n_in": a, "n_out": b, "scan": "angle", "from": 89.0, "to": 90.0, "steps": 10, "wl": 0.55}));
            bad += nonfinite(&r);
            let last = |k: &str| r[k].as_array().and_then(|x| x.last()).and_then(|x| x.as_f64()).unwrap_or(f64::NAN);
            worst = worst.max((1.0 - last("rs")).abs()).max((1.0 - last("rp")).abs()).max(last("ts").abs()).max(last("tp").abs());
        }
        rep.add("ROB-1", g, "Reflection at exactly 90° incidence (bare dielectric both ways, silver, a 16-layer HR stack, a biaxial film)", "Grazing incidence: R → 1, T → 0, every coefficient finite (the p admittance N²/cos θ has no finite value there)", "max |R−1|, |T|", 0.0, worst + bad as f64, 1e-9,
            &format!("{bad} non-finite numbers. Regression guard: an earlier build returned NaN at 90° in both engines."));
    }
    // ROB-2: lossless stacks conserve energy through critical and Brewster angles
    {
        let crit = (1.0f64 / 1.5).asin().to_degrees();
        let brew = 1.5f64.atan().to_degrees();
        let mut worst = 0.0f64;
        for (a, b, c, f, t) in [(1.0, 1.5, none.clone(), brew - 0.5, brew + 0.5), (1.5, 1.0, none.clone(), crit - 0.5, crit + 0.5), (1.5, 1.0, none.clone(), 0.0, 90.0), (1.0, 1.52, hr.clone(), 0.0, 90.0), (1.52, 1.0, hr.clone(), 0.0, 90.0)] {
            let r = run_cmd(&json!({"cmd": "coating_scan", "coating": c, "n_in": cst(a, 0.0), "n_out": cst(b, 0.0), "scan": "angle", "from": f, "to": t, "steps": 2000, "wl": 0.55}));
            worst = worst.max(arr_max(&r["abs_s"], f64::abs)).max(arr_max(&r["abs_p"], f64::abs));
        }
        rep.add("ROB-2", g, "Lossless interfaces and a 16-layer HR stack swept 0–90° in steps of 0.045° and through the critical and Brewster angles in steps of 0.0005° (the steps land on both angles)", "Energy conservation R + T = 1 at every angle", "max |1 − R − T|", 0.0, worst, 1e-12, "");
    }
    // ROB-3: anisotropic layers near the optic axis (degenerate o/e waves)
    {
        let mut worst = 0.0f64;
        let mut errs = 0usize;
        for (layer, f, t) in [
            (biax([1.55, 1.55, 1.75], 0.0, 0.0, 0.0, 300.0), 0.0, 1e-3), (biax([1.55, 1.55, 1.75], 0.0, 0.0, 0.0, 300.0), 0.0, 1e-6), (biax([1.55, 1.55, 1.75], 0.0, 0.0, 0.0, 300.0), 0.0, 90.0),
            (biax([1.55, 1.55, 1.75], 0.0, 30.0, 0.0, 300.0), 0.0, 1e-3), (biax([1.55, 1.55, 1.75], 0.0, 90.0, 0.0, 300.0), 0.0, 90.0), (biax([1.6, 1.6, 1.6000001], 0.0, 0.0, 0.0, 300.0), 0.0, 90.0),
            (biax([1.5, 1.7, 1.9], 20.0, 35.0, -50.0, 300.0), 0.0, 90.0),
        ] {
            let r = run_cmd(&json!({"cmd": "coating_scan", "coating": {"name": "a", "items": [layer]}, "n_in": cst(1.0, 0.0), "n_out": cst(1.52, 0.0), "scan": "angle", "from": f, "to": t, "steps": 300, "wl": 0.55}));
            if r.get("error").is_some() {
                errs += 1;
                continue;
            }
            worst = worst.max(arr_max(&r["abs_s"], f64::abs)).max(arr_max(&r["abs_p"], f64::abs));
        }
        rep.add("ROB-3", g, "Uniaxial films with the optic axis normal, tilted and in-plane, a nearly isotropic film and a biaxial film, at 0–1e-6°, 0–1e-3° and 0–90° (ordinary and extraordinary waves degenerate near the axis)", "No failures; lossless films conserve energy to rounding", "max |1 − R − T|", 0.0, worst + errs as f64, 1e-12,
            &format!("{errs} failures. Regression guard: in an earlier build the quartic's near-double roots (accurate only to √ε ≈ 1e-8) gave errors up to 1e-8 and a failed mode classification near 1e-4°; near-degenerate roots are now split on the wave matrix and polished."));
    }
    // ROB-4: RCWA collapses to thin films and bare interfaces
    {
        let mut worst = 0.0f64;
        for (th, ph) in [(0.0, 0.0), (25.0, 0.0), (40.0, 30.0), (60.0, 90.0)] {
            for (fill, depth) in [(1.0, 0.3), (0.0, 0.3), (0.5, 0.0)] {
                let r = run_cmd(&json!({"cmd": "grating_efficiency", "wl": 0.6328, "grating": {"period_um": 0.9, "depth_um": depth, "fill": fill, "ridge": cst(2.0, 0.0), "groove": cst(1.3, 0.0), "harmonics": 12}, "incident": cst(1.0, 0.0), "substrate": cst(1.5, 0.0), "theta_deg": th, "phi_deg": ph}));
                let film = if depth == 0.0 { none.clone() } else { json!({"name": "", "items": [lay(if fill > 0.5 { 2.0 } else { 1.3 }, depth * 1000.0)]}) };
                let f = run_cmd(&json!({"cmd": "coating_scan", "coating": film, "n_in": cst(1.0, 0.0), "n_out": cst(1.5, 0.0), "scan": "angle", "from": th, "to": th, "steps": 1, "wl": 0.6328}));
                let z = r["orders"].as_array().unwrap().iter().find(|o| o["m"] == 0).unwrap();
                let rg = 0.5 * (z["r_te"].as_f64().unwrap() + z["r_tm"].as_f64().unwrap());
                let rf = 0.5 * (f["rs"][0].as_f64().unwrap() + f["rp"][0].as_f64().unwrap());
                let tg = 0.5 * (r["sum"]["t_te"].as_f64().unwrap() + r["sum"]["t_tm"].as_f64().unwrap());
                let tf = 0.5 * (f["ts"][0].as_f64().unwrap() + f["tp"][0].as_f64().unwrap());
                worst = worst.max((rg - rf).abs()).max((tg - tf).abs());
            }
        }
        rep.add("ROB-4", g, "RCWA with the ridge filling the period, with none of it, and with zero depth, in planar and conical incidence (θ, φ) = (0, 0), (25°, 0), (40°, 30°), (60°, 90°)", "A homogeneous layer: identical to the thin-film (characteristic-matrix) solver; zero depth: the bare Fresnel interface", "max |ΔR|, |ΔT| (unpolarized)", 0.0, worst, 1e-12, "Two independent algorithms (Fourier modal method and Macleod matrices) must agree to rounding.");
    }
    // ROB-5: RCWA exactly at Rayleigh anomalies
    {
        let mut worst = 0.0f64;
        let mut bad = 0usize;
        for th in [0.0f64, 10.0, 30.0] {
            let s = th.to_radians().sin();
            for wl in [1.0 + s, 1.0 - s, 1.5 + s, (1.5 - s) / 2.0] {
                for d in [-1e-9, 0.0, 1e-9] {
                    let r = run_cmd(&json!({"cmd": "grating_efficiency", "wl": wl + d, "grating": {"period_um": 1.0, "depth_um": 0.3, "fill": 0.5, "ridge": cst(1.5, 0.0), "harmonics": 10}, "incident": cst(1.0, 0.0), "substrate": cst(1.5, 0.0), "theta_deg": th, "phi_deg": 0.0}));
                    let (te, tm) = (r["te_total"].as_f64().unwrap_or(f64::NAN), r["tm_total"].as_f64().unwrap_or(f64::NAN));
                    if !(te.is_finite() && tm.is_finite()) {
                        bad += 1;
                    }
                    worst = worst.max((te - 1.0).abs()).max((tm - 1.0).abs());
                }
            }
        }
        rep.add("ROB-5", g, "A lossless lamellar grating at wavelengths where an order grazes (Rayleigh anomalies in air and in the substrate, orders ±1 and 2), exactly and ±1e-9 µm away", "Energy conserved and finite (the grazing order's normal wavevector is 0)", "max |ΣR + ΣT − 1|", 0.0, worst + bad as f64, 1e-11, &format!("{bad} non-finite totals."));
    }
    // ROB-6: invariance under rigid motions of the whole system
    {
        let doublet = vec![(Some(61.47), json!({"Catalog": {"name": "N-BK7"}}), Some(12.7), 0.0, json!({})), (Some(-44.64), json!({"Catalog": {"name": "N-SF11"}}), Some(12.7), 6.0, json!({})), (Some(-129.94), json!({"Catalog": {"name": "AIR"}}), Some(12.7), 8.5, json!({})), (None, json!({"Catalog": {"name": "AIR"}}), None, 103.5, json!({}))];
        let crystal = vec![(None, cst(1.6, 0.0), Some(12.0), 0.0, json!({"crystal": {"kind": "biaxial", "indices": [cst(1.6, 0.0), cst(1.65, 0.0), cst(1.72, 0.0)], "euler": [20, 35, -10], "mode": "slow", "frame": "local"}})), (Some(-40.0), cst(1.0, 0.0), Some(12.0), 3.0, json!({})), (None, cst(1.0, 0.0), None, 40.0, json!({}))];
        let grating = vec![(None, cst(1.5, 0.0), Some(10.0), 0.0, json!({"grating": {"model": "rcwa", "period_um": 1.2, "depth_um": 0.3, "fill": 0.5, "angle_deg": 20, "order": 1, "ridge": cst(1.5, 0.0), "groove": null, "harmonics": 8}})), (None, cst(1.0, 0.0), Some(10.0), 2.0, json!({})), (None, cst(1.0, 0.0), None, 30.0, json!({}))];
        let mirror = vec![(Some(-200.0), cst(0.13, 3.3), Some(40.0), 0.0, json!({"conic": -1.0, "mirror": true})), (None, cst(1.0, 0.0), None, -100.0, json!({}))];
        let systems: [(Vec<(Option<f64>, Value, Option<f64>, f64, Value)>, [f64; 3], [f64; 3]); 4] = [(doublet, [3.1, -2.2, -20.0], [0.02, 0.01, 1.0]), (crystal, [1.0, 0.5, -5.0], [0.05, -0.03, 1.0]), (grating, [1.0, 2.0, -5.0], [0.1, 0.0, 1.0]), (mirror, [20.0, 5.0, -50.0], [0.0, 0.0, 1.0])];
        let moves: [([f64; 3], [f64; 3]); 6] = [([0.0, 0.0, 0.0], [0.0, 0.0, 0.0]), ([30.0, 0.0, 0.0], [5.0, -3.0, 7.0]), ([0.0, 47.0, 0.0], [-20.0, 0.0, 0.0]), ([12.0, -33.0, 71.0], [1e3, -2e3, 500.0]), ([0.0, 0.0, 180.0], [0.0, 0.0, 0.0]), ([179.9, 89.9, -45.0], [1e-3, 2e3, -1e4])];
        let mut worst = 0.0f64;
        for (spec, r0, k0) in systems.iter() {
            let kn: f64 = (k0[0] * k0[0] + k0[1] * k0[1] + k0[2] * k0[2]).sqrt();
            let k0 = [k0[0] / kn, k0[1] / kn, k0[2] / kn];
            let mut base: Option<Vec<f64>> = None;
            for (ang, t) in moves.iter() {
                let q = mm(&mm(&rx(ang[0].to_radians()), &ry(ang[1].to_radians())), &rz(ang[2].to_radians()));
                let rows: Vec<Value> = spec.iter().map(|(r, m, sd, z, x)| {
                    let o = mv(&q, [0.0, 0.0, *z]);
                    let mut rr = row(*r, 0.0, m.clone(), *sd, x.clone());
                    rr["global"] = json!({"origin": [o[0] + t[0], o[1] + t[1], o[2] + t[2]], "tilt": to_xyz(&q)});
                    rr
                }).collect();
                let start = mv(&q, *r0);
                let res = run_cmd(&json!({"cmd": "inspect", "prescription": {"name": "g", "ambient": {"Catalog": {"name": "AIR"}}, "rows": rows}, "wl": 0.55, "ray": {"r": [start[0] + t[0], start[1] + t[1], start[2] + t[2]], "k": mv(&q, k0)}}));
                let h = res["hits"].as_array().and_then(|a| a.last()).cloned().unwrap_or(Value::Null);
                let p = [0, 1, 2].map(|i| h["r"][i].as_f64().unwrap_or(f64::NAN) - t[i]);
                let pl = mtv(&q, p);
                let kl = mtv(&q, [0, 1, 2].map(|i| res["end_k"][i].as_f64().unwrap_or(f64::NAN)));
                let v = vec![h["opl_cum"].as_f64().unwrap_or(f64::NAN), h["transmission_cum"].as_f64().unwrap_or(f64::NAN), h["diattenuation_cum"].as_f64().unwrap_or(f64::NAN), h["retardance_cum_deg"].as_f64().unwrap_or(f64::NAN) / 100.0, pl[0], pl[1], pl[2], kl[0], kl[1], kl[2]];
                match &base {
                    None => base = Some(v),
                    Some(b) => {
                        for (x, y) in v.iter().zip(b) {
                            // an undefined quantity (the retardance of a single crystal eigenmode) must stay undefined
                            let d = if x.is_nan() && y.is_nan() { 0.0 } else if x.is_finite() && y.is_finite() { (x - y).abs() } else { f64::INFINITY };
                            worst = worst.max(d);
                        }
                    }
                }
            }
        }
        rep.add("ROB-6", g, "A doublet, a biaxial crystal plate, an RCWA grating and an off-axis silver paraboloid, each described in global coordinates and moved rigidly (rotations up to (179.9°, 89.9°, −45°), translations up to 10 m) together with the ray", "Optical path, transmission, diattenuation, retardance, and the exit point and direction in the system's own frame are unchanged", "max change (mm, or relative; retardance in units of 100°)", 0.0, worst, 1e-9, "");
    }
    // ROB-7: continuity of the PRT matrix through normal incidence
    {
        let mut worst = 0.0f64;
        let ar = json!({"name": "AR", "items": [lay(2.1, 18.0), lay(1.38, 99.0)]});
        for (m, coat, mirror) in [(cst(1.5, 0.0), none.clone(), false), (cst(1.5, 0.0), ar.clone(), false), (cst(0.13, 3.3), none.clone(), true)] {
            let p = json!({"name": "p", "ambient": cst(1.0, 0.0), "rows": [row(None, 5.0, m.clone(), Some(20.0), json!({"coating": coat, "mirror": mirror})), row(None, 10.0, cst(1.0, 0.0), Some(20.0), json!({})), row(None, 0.0, cst(1.0, 0.0), Some(20.0), json!({}))]});
            let prt = |th: f64, ph: f64| -> Vec<f64> {
                let (t, f) = (th.to_radians(), ph.to_radians());
                let r = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [0.3, -0.2, -5.0], "k": [t.sin() * f.cos(), t.sin() * f.sin(), t.cos()]}}));
                let h = r["hits"].as_array().unwrap().last().unwrap().clone();
                let mut out = vec![];
                for i in 0..3 { for j in 0..3 { out.push(h["prt_cum"][i][j][0].as_f64().unwrap_or(f64::NAN)); out.push(h["prt_cum"][i][j][1].as_f64().unwrap_or(f64::NAN)); } }
                out
            };
            let p0 = prt(0.0, 0.0);
            for ph in [0.0, 37.0, 90.0, 200.0] {
                for (x, y) in prt(1e-9, ph).iter().zip(&p0) {
                    worst = worst.max((x - y).abs());
                }
            }
        }
        rep.add("ROB-7", g, "PRT matrix of a plate (bare, AR-coated) and of a silver mirror for rays at exactly 0° and at 1e-9° from four azimuths", "Although the s/p basis is undefined at normal incidence, the 3×3 PRT matrix is continuous there and independent of the azimuth of approach", "max |ΔP|", 0.0, worst, 1e-9, "");
    }
    // ROB-8: a ray exactly tangent to a sphere, and exactly at the critical angle
    {
        let p = json!({"name": "t", "ambient": cst(1.0, 0.0), "rows": [row(Some(10.0), 5.0, cst(1.5, 0.0), Some(10.0), json!({})), row(None, 20.0, cst(1.0, 0.0), Some(30.0), json!({})), row(None, 0.0, cst(1.0, 0.0), Some(50.0), json!({}))]});
        let r = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [10.0, 0.0, -5.0], "k": [0.0, 0.0, 1.0]}}));
        let bad_t = nonfinite(&r["hits"].as_array().unwrap().iter().map(|h| json!([h["flux_factor"], h["transmission_cum"], h["opl_cum"]])).collect::<Vec<_>>().into());
        let t = r["hits"][0]["transmission_cum"].as_f64().unwrap_or(f64::NAN);
        let crit = (1.0f64 / 1.5).asin().to_degrees();
        let pc = json!({"name": "c", "ambient": cst(1.0, 0.0), "rows": [row(None, 10.0, cst(1.5, 0.0), Some(20.0), json!({})), row(None, 10.0, cst(1.0, 0.0), Some(20.0), json!({"tilt": [crit, 0.0, 0.0]})), row(None, 0.0, cst(1.0, 0.0), Some(60.0), json!({}))]});
        let rc = run_cmd(&json!({"cmd": "inspect", "prescription": pc, "wl": 0.55, "ray": {"r": [0.0, 0.0, -5.0], "k": [0.0, 0.0, 1.0]}}));
        let bad_c = nonfinite(&rc["hits"].as_array().map(|a| a.iter().map(|h| json!([h["flux_factor"], h["transmission_cum"], h["opl_cum"]])).collect::<Vec<_>>()).unwrap_or_default().into());
        rep.add("ROB-8", g, "A ray exactly tangent to the rim of a hemisphere (90° incidence) and a ray exactly at the critical angle of a tilted glass–air face", "Finite flux factor, transmission and path; the tangent ray carries no power across the surface (T = 0)", "|T| + non-finite count", 0.0, t.abs() + (bad_t + bad_c) as f64, 1e-12,
            &format!("{} non-finite numbers. Regression guard: in an earlier build the tangent ray had flux factor n′cos θ′/(n cos θ) = NaN.", bad_t + bad_c));
    }
    // ROB-9: dispersion formulas outside their range
    {
        let p = json!({"name": "sf11", "ambient": {"Catalog": {"name": "AIR"}}, "rows": [row(Some(50.0), 5.0, json!({"Catalog": {"name": "N-SF11"}}), Some(10.0), json!({})), row(None, 90.0, json!({"Catalog": {"name": "AIR"}}), Some(10.0), json!({})), row(None, 0.0, json!({"Catalog": {"name": "AIR"}}), None, json!({}))]});
        let bad = run_cmd(&json!({"cmd": "first_order", "prescription": p, "wl": 0.243}));
        let good = run_cmd(&json!({"cmd": "first_order", "prescription": p, "wl": 0.55}));
        let ok = bad["error"].as_str().map(|e| e.contains("no real refractive index")).unwrap_or(false) && good["efl"].as_f64().map(|x| x.is_finite()).unwrap_or(false);
        rep.add("ROB-9", g, "An N-SF11 lens traced at 0.243 µm, where its Sellmeier formula gives n² < 0, and at 0.55 µm", "A clear error naming the material and wavelength instead of NaN rays; normal results inside the range", "pass (1) / fail (0)", 1.0, if ok { 1.0 } else { 0.0 }, 0.0, "Regression guard: an earlier build returned NaN directions and null focal lengths for such requests, without an explanation.");
    }
    // ROB-10: crystal plate with its optic axis swept through the ray, against the index ellipsoid
    {
        let (no, ne) = (1.658f64, 1.486f64);
        let mut worst = 0.0f64;
        let mut fails = 0usize;
        for mode in ["e", "o"] {
            for i in 0..=360 {
                let a = (i as f64 * 0.5).to_radians();
                let p = json!({"name": "cal", "ambient": cst(1.0, 0.0), "rows": [row(None, 2.0, cst(1.6, 0.0), Some(12.0), json!({"crystal": {"kind": "uniaxial", "indices": [cst(no, 0.0), cst(ne, 0.0)], "axis": [a.sin(), 0.0, a.cos()], "mode": mode}})), row(None, 10.0, cst(1.0, 0.0), Some(12.0), json!({})), row(None, 0.0, cst(1.0, 0.0), None, json!({}))]});
                let r = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.589, "ray": {"r": [0.0, 0.0, -1.0], "k": [0.0, 0.0, 1.0]}}));
                match r["hits"].as_array().and_then(|h| h.last()).and_then(|h| h["opl_cum"].as_f64()) {
                    Some(o) if o.is_finite() => {
                        let n = if mode == "o" { no } else { 1.0 / ((a.cos() / no).powi(2) + (a.sin() / ne).powi(2)).sqrt() };
                        worst = worst.max((o - (1.0 + 2.0 * n + 10.0)).abs());
                    }
                    _ => fails += 1,
                }
            }
        }
        rep.add("ROB-10", g, "A 2 mm calcite-like plate (n_o = 1.658, n_e = 1.486) at normal incidence with its optic axis turned through 180° in steps of 0.5°, including along the ray where the o and e waves coincide; both waves traced", "Optical path 1 mm + d·n(θ) + 10 mm with n_e(θ) = (cos²θ/n_o² + sin²θ/n_e²)^(−1/2) from the index ellipsoid (Born & Wolf §15.3), n_o for the o-wave", "max |ΔOPL| (mm) + failures", 0.0, worst + fails as f64, 1e-12, "");
    }
    // ROB-11: POP reports its own far-zone accuracy for fast beams
    {
        let free = |z: f64| json!({"name": "free", "ambient": cst(1.0, 0.0), "rows": [row(None, z, cst(1.0, 0.0), Some(50.0), json!({})), row(None, 0.0, cst(1.0, 0.0), None, json!({}))]});
        let (w0, wl) = (0.001, 0.5);
        let zr = std::f64::consts::PI * w0 * w0 / (wl * 1e-3);
        let far = run_cmd(&json!({"cmd": "pop", "prescription": free(1.05 * zr), "wl": wl, "beam": {"kind": "gaussian", "waist": w0, "waist_z": 0.0, "start_z": 0.0}, "n": 256}));
        let exact = run_cmd(&json!({"cmd": "pop", "prescription": free(1.05 * zr), "wl": wl, "beam": {"kind": "gaussian", "waist": w0, "waist_z": 0.0, "start_z": 0.0}, "n": 1024, "near": 8.0, "width": 0.02}));
        let pk = |r: &Value| r["planes"].as_array().unwrap().last().unwrap()["peak"].as_f64().unwrap();
        let actual = (pk(&far) / pk(&exact) - 1.0).abs();
        let est = far["far_zone_error_est"].as_f64().unwrap_or(f64::NAN);
        let warned = far["warnings"].as_array().map(|a| !a.is_empty()).unwrap_or(false);
        rep.add("ROB-11", g, "A fast Gaussian beam (w₀ = 1 µm at 0.5 µm, divergence 0.16 rad) propagated 1.05 Rayleigh ranges: far-zone representation (default) against the exact angular spectrum (8 Rayleigh ranges of near zone, 1024² samples)", "The reported far-zone error estimate 1/(k|s|) matches the actual peak-irradiance error within 25 %, and a warning is issued", "|estimate/actual − 1|", 0.0, (est / actual - 1.0).abs() + if warned { 0.0 } else { 1.0 }, 0.25,
            &format!("Actual {:.3} %, estimated {:.3} %. The far zone is the leading term of a stationary-phase expansion; for slow beams the error (θ²/2)(z_R/z) is negligible.", 100.0 * actual, 100.0 * est));
    }
    // ROB-12: Lu–Chipman decomposition at degenerate points
    {
        let ret = |d: f64, th: f64| -> Value {
            let (c2, s2, cd, sd) = ((2.0 * th).cos(), (2.0 * th).sin(), d.cos(), d.sin());
            json!([[1, 0, 0, 0], [0.0, c2 * c2 + s2 * s2 * cd, c2 * s2 * (1.0 - cd), -s2 * sd], [0.0, c2 * s2 * (1.0 - cd), s2 * s2 + c2 * c2 * cd, c2 * sd], [0.0, s2 * sd, -c2 * sd, cd]])
        };
        let mut dev = 0.0f64;
        for (m, want) in [(ret(std::f64::consts::PI, 0.0), 180.0), (ret(std::f64::consts::PI, std::f64::consts::PI / 8.0), 180.0), (ret(std::f64::consts::PI - 1e-12, 0.3), 180.0), (ret(1e-14, 0.2), 0.0), (json!([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, -1, 0], [0, 0, 0, -1]]), 180.0)] {
            let r = run_cmd(&json!({"cmd": "mueller_decompose", "mueller": m}));
            dev = dev.max((r["retardance_deg"].as_f64().unwrap_or(f64::NAN) - want).abs());
            dev = dev.max(r["diattenuation"].as_f64().unwrap_or(f64::NAN).abs()).max((r["depolarization_index"].as_f64().unwrap_or(f64::NAN) - 1.0).abs());
        }
        let pol = run_cmd(&json!({"cmd": "mueller_decompose", "mueller": [[0.5, 0.5, 0, 0], [0.5, 0.5, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]}));
        dev = dev.max((pol["diattenuation"].as_f64().unwrap_or(f64::NAN) - 1.0).abs());
        rep.add("ROB-12", g, "Lu–Chipman decomposition of half-wave retarders (axes 0° and 22.5°), a retarder at π − 1e-12, one at 1e-14 rad, a mirror and an ideal polarizer", "Retardance 180° (the arccos argument reaches −1), 0, 180°; no diattenuation or depolarization for the retarders; D = 1 for the polarizer", "max deviation (deg, or absolute)", 0.0, dev, 1e-6, "Quantities that are undefined at these points (the axis of zero diattenuation, the retardance of an ideal polarizer) are reported as null by design.");
    }
}
