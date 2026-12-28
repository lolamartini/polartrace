//! `tolerance_cost`: cost-aware tolerance allocation.
//!
//! 1. **Sensitivities.** The tolerancing analysis is run at the request's
//!    tolerances (no Monte Carlo): each perturbation i (row, kind) gives the
//!    worse criterion change Δᵢ at ±tᵢ⁰, so sᵢ = max(Δᵢ, 0)/tᵢ⁰ (linear model).
//! 2. **Cost model.** Tightening a tolerance costs c(t) = c₀·t₀/t (a reciprocal
//!    cost law; t₀ is the kind's commercial tolerance, costing c₀ = 1 unit per
//!    perturbation by default), within manufacturable limits [t_min, t_max]
//!    (`cost`: {kind: {c0, t0, min, max}} overrides the defaults; kinds radius,
//!    thickness, decenter, tilt, index, coating, stress, element_decenter, element_tilt).
//! 3. **Allocation.** Minimize Σ c₀t₀/tᵢ subject to the RSS budget
//!    √Σ(sᵢtᵢ)² = B (`budget`, the allowed rise of the criterion). Lagrange:
//!    tᵢ = κ (bᵢ/sᵢ²)^{1/3}, bᵢ = c₀t₀, κ set by the budget; tolerances that
//!    hit a limit are fixed there and the rest re-solved with the remaining
//!    budget (active set) until none moves. Insensitive perturbations get t_max.
//! 4. **Verification.** A Monte Carlo of the allocated tolerances (per-row
//!    overrides, the request's compensators and shim steps included) gives the
//!    distribution and the yield: the fraction of builds within nominal + B.
//!
//! Output: per perturbation the sensitivity, nominal and allocated tolerance
//! and their costs; the total costs; the RSS prediction; the Monte Carlo.
use super::*;

fn call(r: &Value) -> Result<Value, String> {
    let v: Value = serde_json::from_str(&crate::call(&r.to_string())).map_err(|e| e.to_string())?;
    if let Some(e) = v["error"].as_str() {
        return Err(e.to_string());
    }
    Ok(v)
}

/// Default (t₀, t_min, t_max) per perturbation kind; c₀ = 1.
pub fn defaults(kind: &str) -> (f64, f64, f64) {
    match kind {
        "radius" => (0.005, 0.0005, 0.02),
        "thickness" => (0.1, 0.01, 0.5),
        "decenter_x" | "decenter_y" => (0.05, 0.005, 0.2),
        "tilt_x" | "tilt_y" => (0.05, 0.005, 0.3),
        "index" => (0.001, 0.0001, 0.003),
        "coating" => (0.02, 0.005, 0.05),
        "stress" => (10.0, 2.0, 20.0),
        "element_decenter_x" | "element_decenter_y" => (0.05, 0.005, 0.2),
        "element_tilt_x" | "element_tilt_y" => (0.05, 0.005, 0.3),
        _ => (1.0, 1e-6, 1e6),
    }
}
fn family(kind: &str) -> &str {
    match kind {
        "decenter_x" | "decenter_y" => "decenter",
        "tilt_x" | "tilt_y" => "tilt",
        "element_decenter_x" | "element_decenter_y" => "element_decenter",
        "element_tilt_x" | "element_tilt_y" => "element_tilt",
        k => k,
    }
}

/// The allocation itself (exposed for validation): sensitivities s, cost
/// weights b = c₀t₀, bounds, budget. Returns the tolerances.
pub fn allocate(s: &[f64], b: &[f64], lo: &[f64], hi: &[f64], budget: f64) -> Vec<f64> {
    let n = s.len();
    let mut t = vec![0.0; n];
    let mut fixed = vec![false; n];
    for i in 0..n {
        if !(s[i] > 0.0) {
            t[i] = hi[i];
            fixed[i] = true;
        }
    }
    for _ in 0..(2 * n + 2) {
        let used: f64 = (0..n).filter(|&i| fixed[i]).map(|i| (s[i] * t[i]).powi(2)).sum();
        let left = (budget * budget - used).max(0.0);
        let denom: f64 = (0..n).filter(|&i| !fixed[i]).map(|i| (s[i] * s[i]).powf(1.0 / 3.0) * b[i].powf(2.0 / 3.0)).sum();
        if denom <= 0.0 {
            break;
        }
        let kappa = left.sqrt() / denom.sqrt();
        let mut changed = false;
        for i in 0..n {
            if fixed[i] {
                continue;
            }
            t[i] = kappa * (b[i] / (s[i] * s[i])).powf(1.0 / 3.0);
        }
        // fix the worst violator(s) of each bound, then re-solve
        for i in 0..n {
            if fixed[i] {
                continue;
            }
            if t[i] > hi[i] {
                t[i] = hi[i];
                fixed[i] = true;
                changed = true;
            } else if t[i] < lo[i] {
                t[i] = lo[i];
                fixed[i] = true;
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    t
}

pub fn run(req: &Value) -> Result<Value, String> {
    let budget = req["budget"].as_f64().ok_or("budget (the allowed rise of the criterion) is required")?;
    if !(budget > 0.0) {
        return Err("budget must be positive".into());
    }
    let mut sens = req.clone();
    sens["cmd"] = json!("tolerance");
    sens["monte_carlo"] = json!({"trials": 0});
    let s0 = call(&sens)?;
    let nominal = s0["nominal"].as_f64().unwrap_or(f64::NAN);
    let perts = s0["perturbations"].as_array().cloned().unwrap_or_default();
    let mut rows = vec![];
    let (mut sv, mut bv, mut lov, mut hiv) = (vec![], vec![], vec![], vec![]);
    for p in &perts {
        let kind = p["kind"].as_str().unwrap_or("");
        let t0n = p["tolerance"].as_f64().unwrap_or(0.0);
        let worst = p["worst"].as_f64().unwrap_or(f64::INFINITY);
        let (dt0, dlo, dhi) = defaults(kind);
        let cfg = &req["cost"][family(kind)];
        let c0 = cfg["c0"].as_f64().unwrap_or(1.0);
        let t0 = cfg["t0"].as_f64().unwrap_or(dt0);
        let lo = cfg["min"].as_f64().unwrap_or(dlo);
        let hi = cfg["max"].as_f64().unwrap_or(dhi);
        let s = if worst.is_finite() && t0n > 0.0 { worst.max(0.0) / t0n } else { f64::INFINITY };
        sv.push(if s.is_finite() { s } else { 1e12 });
        bv.push(c0 * t0);
        lov.push(lo);
        hiv.push(hi);
        rows.push((p["row"].as_u64().unwrap_or(0), kind.to_string(), p["name"].clone(), t0n, s, c0, t0));
    }
    let t = allocate(&sv, &bv, &lov, &hiv, budget);
    let (mut cost_nom, mut cost_new, mut rss) = (0.0, 0.0, 0.0);
    let mut table = vec![];
    for (i, (row, kind, name, t0n, s, c0, t0)) in rows.iter().enumerate() {
        let cn = c0 * t0 / t0n;
        let cnew = c0 * t0 / t[i];
        cost_nom += cn;
        cost_new += cnew;
        rss += (sv[i] * t[i]).powi(2);
        table.push(json!({"row": row, "name": name, "kind": kind, "sensitivity": if s.is_finite() { json!(s) } else { Value::Null }, "tolerance_nominal": t0n, "tolerance": t[i],
            "cost_nominal": cn, "cost": cnew, "at_limit": if (t[i] - lov[i]).abs() < 1e-15 { "min" } else if (t[i] - hiv[i]).abs() < 1e-15 { "max" } else { "" }}));
    }
    let rss = rss.sqrt();
    let mut ver = req.clone();
    ver["cmd"] = json!("tolerance");
    ver["_mc_only"] = json!(true); // the sensitivities are known
    // the allocated tolerances, and the perturbations the request itself drops (tol 0)
    let mut per: Vec<Value> = rows.iter().enumerate().map(|(i, r)| json!({"row": r.0, "kind": r.1, "tol": t[i]})).collect();
    per.extend(req["per_row"].as_array().into_iter().flatten().filter(|o| o["tol"].as_f64() == Some(0.0)).cloned());
    ver["per_row"] = json!(per);
    if ver["monte_carlo"].is_null() {
        ver["monte_carlo"] = json!({"trials": 100});
    }
    let v = call(&ver)?;
    let vals: Vec<f64> = v["monte_carlo"]["values"].as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
    let lost = v["monte_carlo"]["lost"].as_u64().unwrap_or(0) as usize;
    let trials = vals.len() + lost;
    // a criterion whose fall is the degradation
    let falls = matches!(s0["criterion"].as_str(), Some("transmission_mean") | Some("mtf"));
    let good = vals.iter().filter(|&&x| if falls { x >= nominal - budget } else { x <= nominal + budget }).count();
    let mut out = json!({"criterion": s0["criterion"], "nominal": nominal, "budget": budget, "allocation": table,
        "cost_nominal": cost_nom, "cost": cost_new, "rss_nominal": s0["rss"], "rss": rss,
        "monte_carlo": v["monte_carlo"], "yield": if trials > 0 { good as f64 / trials as f64 } else { f64::NAN },
        "yield_builds": [good, trials],
        "yield_note": format!("{good} of {trials} Monte Carlo builds keep the criterion at or {}; builds that lose rays count as failures", if falls { "above nominal − budget" } else { "below nominal + budget" }),
        "compensators": v["compensators"]});
    if !s0["warnings"].is_null() {
        out["warnings"] = s0["warnings"].clone();
    }
    Ok(out)
}

/// Validation cases (group "Cost-aware tolerancing and assembly").
pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Cost-aware tolerancing and assembly simulation";
    // COST-1: closed-form Lagrange allocation for two tolerances
    {
        let (s, b) = ([3.0, 0.5], [2.0, 1.0]);
        let t = allocate(&s, &b, &[1e-9, 1e-9], &[1e9, 1e9], 1.0);
        // t₁/t₂ = (b₁ s₂² / (b₂ s₁²))^{1/3}, and s₁²t₁² + s₂²t₂² = 1
        let ratio = (b[0] * s[1] * s[1] / (b[1] * s[0] * s[0])).powf(1.0 / 3.0);
        let t2 = 1.0 / (s[0] * s[0] * ratio * ratio + s[1] * s[1]).sqrt();
        let dev = (t[0] - ratio * t2).abs() + (t[1] - t2).abs();
        rep.add("COST-1", g, "Two tolerances with sensitivities 3 and 0.5 and cost weights 2 and 1, RSS budget 1", "Minimum of Σbᵢ/tᵢ subject to Σ(sᵢtᵢ)² = B²: tᵢ ∝ (bᵢ/sᵢ²)^{1/3} (Lagrange multipliers; e.g. Fischer et al., Optical System Design, ch. 19)", "max |Δt|", 0.0, dev, 1e-14, "");
    }
    // COST-2: a real lens: budget met, optimality (KKT) and cheaper than uniform scaling
    {
        let cst = |n: &str| json!({"Catalog": {"name": n}});
        let row = |r: Option<f64>, t: f64, m: Value, sd: f64| json!({"name": "", "radius": r, "conic": 0.0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "coating": {"name": "", "items": []}, "mirror": false});
        let doublet = json!({"name": "doublet", "ambient": cst("AIR"), "rows": [row(Some(61.47), 6.0, cst("N-BK7"), 12.7), row(Some(-44.64), 2.5, cst("N-SF11"), 12.7), row(Some(-129.94), 95.0, cst("AIR"), 12.7), row(None, 0.0, cst("AIR"), 5.0)]});
        let req = json!({"cmd": "tolerance_cost", "prescription": doublet, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 0], [0, 2]], "radius": 10.0}, "n": 5,
            "tolerances": {"radius_frac": 0.005, "thickness_mm": 0.05, "decenter_mm": 0.02, "tilt_deg": 0.02, "index": 0.0005}, "budget": 3.0, "monte_carlo": {"trials": 10, "seed": 1}});
        let r: Value = serde_json::from_str(&crate::call(&req.to_string())).unwrap();
        let alloc = r["allocation"].as_array().cloned().unwrap_or_default();
        let mut lam: Vec<f64> = vec![];
        let mut uniform = 0.0;
        let k = 3.0 / r["rss_nominal"].as_f64().unwrap_or(f64::NAN);
        for a in &alloc {
            let kind = a["kind"].as_str().unwrap_or("");
            let t0 = defaults(kind).0;
            let (s, t) = (a["sensitivity"].as_f64().unwrap_or(0.0), a["tolerance"].as_f64().unwrap_or(f64::NAN));
            if a["at_limit"].as_str() == Some("") && s > 0.0 {
                lam.push(t0 / (s * s * t * t * t));
            }
            uniform += t0 / (a["tolerance_nominal"].as_f64().unwrap_or(f64::NAN) * k);
        }
        let spread = lam.iter().cloned().fold(0.0, f64::max) / lam.iter().cloned().fold(f64::INFINITY, f64::min) - 1.0;
        let budget_dev = (r["rss"].as_f64().unwrap_or(f64::NAN) - 3.0).abs();
        let cheaper = if r["cost"].as_f64().unwrap_or(f64::INFINITY) < uniform { 0.0 } else { 1.0 };
        rep.add("COST-2", g, "Achromatic doublet, RMS-spot budget +3 µm: allocation from the traced sensitivities of all 19 perturbations (radii, thicknesses, decenters, tilts, indices)", "The allocation spends exactly the budget, satisfies the optimality condition bᵢ/(sᵢ²tᵢ³) = const for every tolerance not at a manufacturing limit, and costs less than scaling all tolerances uniformly to the same budget", "|RSS − B| + KKT spread + (1 if not cheaper)", 0.0, budget_dev + spread + cheaper, 1e-9,
            &format!("Cost {:.2} units against {:.2} for uniform scaling (reciprocal cost law); {} free tolerances.", r["cost"].as_f64().unwrap_or(f64::NAN), uniform, lam.len()));
    }
    // ASM-1: shims are chosen from the kit
    {
        let cst = |n: &str| json!({"Catalog": {"name": n}});
        let row = |r: Option<f64>, t: f64, m: Value, sd: f64| json!({"name": "", "radius": r, "conic": 0.0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "coating": {"name": "", "items": []}, "mirror": false});
        let doublet = json!({"name": "doublet", "ambient": cst("AIR"), "rows": [row(Some(61.47), 6.0, cst("N-BK7"), 12.7), row(Some(-44.64), 2.5, cst("N-SF11"), 12.7), row(Some(-129.94), 95.0, cst("AIR"), 12.7), row(None, 0.0, cst("AIR"), 5.0)]});
        let req = json!({"cmd": "tolerance", "prescription": doublet, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": 5, "compensator": "none",
            "tolerances": {"radius_frac": 0.02, "thickness_mm": 0.2, "decenter_mm": 0.0, "tilt_deg": 0.0, "index": 0.002},
            "compensators": [{"row": 2, "param": "thickness", "min": 100.0, "max": 130.0, "step": 0.025}], "monte_carlo": {"trials": 12, "seed": 4}});
        let r: Value = serde_json::from_str(&crate::call(&req.to_string())).unwrap();
        let c = &r["compensators"][0];
        let off = |x: f64| { let q = x / 0.025; (q - q.round()).abs() };
        let dev = off(c["nominal"].as_f64().unwrap_or(f64::NAN) - 95.0) + off(c["max_move"].as_f64().unwrap_or(f64::NAN)) + off(c["mean_move"].as_f64().unwrap_or(f64::NAN) * 12.0);
        rep.add("ASM-1", g, "Assembly simulation of 12 doublets: the air space before the image is a spacer chosen from a kit in 25 µm steps after each build is measured (best RMS spot), then the build is evaluated", "Every chosen spacer (nominal and per build) is the design value plus a whole number of kit steps", "max fractional step", 0.0, dev, 1e-6, &format!("Spacer moves: mean {:.3} mm, largest {:.3} mm.", c["mean_move"].as_f64().unwrap_or(f64::NAN), c["max_move"].as_f64().unwrap_or(f64::NAN)));
    }
}
