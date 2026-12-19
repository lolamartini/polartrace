//! `global_optimize`: searches around the local optimiser.
//!
//! 1. A local optimisation of the design as given (`max_iter`, default 20).
//! 2. **Glass substitution** (`glass`: `rows`, `candidates` [{name, material}],
//!    `passes`): for each listed row in turn, every candidate glass replaces the
//!    row's material and the variables are re-optimised; the best candidate is
//!    kept if it lowers the merit. Rows are visited in order, `passes` times.
//! 3. **Multi-start** (`starts`, default 8; `spread`, default 1; `seed`): each
//!    start moves every variable from the best design so far by
//!    spread·(2U − 1)·max(0.3|x|, s) (s the optimiser's scale for that kind of
//!    variable; U from the same mulberry32 generator as the tolerancing),
//!    clamps it to its bounds and optimises locally; a better result replaces
//!    the best design and later starts spread around it.
//!
//! 3′. **Differential evolution** instead of multi-start (`strategy:
//!    "differential_evolution"`; Storn & Price, J. Global Optim. 11, 341 (1997)):
//!    a population (`population`, default max(10, 5n) up to 60) in a box per
//!    variable (its bounds, or the best value ± spread·max(0.3|x|, s) where a bound
//!    is missing), member 0 the best design so far, the others uniform in the box.
//!    Each generation (`generations`, default 30) builds every trial from the
//!    previous population (DE/rand/1/bin: a + F(b − c), F = `mutation` 0.7,
//!    crossover `crossover` 0.9, one coordinate always crossed), evaluates the
//!    trials, and keeps a trial that is no worse than its parent. The best member
//!    is then polished by the local optimiser; it replaces the best design if better.
//!    A generation's merits are evaluated together (with `backend`/`precision`, one
//!    batch-tracer call: one GPU launch).
//!
//! The local runs use the request's `algorithm` and `jacobian`.
//!
//! The answer is the best local run's result (variables, merit, diagnostics)
//! plus `merit_initial`, the list of `starts` and the `glass` changes. Both
//! engines run the same sequence, so they agree to the optimiser's tolerance.
use super::*;
use crate::optimize::{self, VarSpec};
use crate::tolerance::Rng;

fn set_values(req: &Value, vars: &[VarSpec], vals: &[f64]) -> Result<Value, String> {
    let de = |e: serde_json::Error| format!("bad optimize request: {e}");
    let mut r = req.clone();
    let mut base: Prescription = serde_json::from_value(r["prescription"].clone()).map_err(de)?;
    let mut cfgs: Vec<Prescription> = match r.get("configs").and_then(|v| v.as_array()) {
        Some(a) => a.iter().map(|c| serde_json::from_value(c["prescription"].clone()).map_err(de)).collect::<Result<_, _>>()?,
        None => vec![],
    };
    for (v, x) in vars.iter().zip(vals) {
        match v.config {
            Some(k) => {
                if let Some(p) = cfgs.get_mut(k) {
                    optimize::set_var(p, v, *x);
                }
            }
            None => {
                optimize::set_var(&mut base, v, *x);
                for p in cfgs.iter_mut() {
                    optimize::set_var(p, v, *x);
                }
            }
        }
    }
    r["prescription"] = serde_json::to_value(&base).map_err(|e| e.to_string())?;
    for (k, p) in cfgs.iter().enumerate() {
        r["configs"][k]["prescription"] = serde_json::to_value(p).map_err(|e| e.to_string())?;
    }
    Ok(r)
}

/// Current values of the variables in a request (shared ones from its prescription).
fn values_now(req: &Value, vars: &[VarSpec]) -> Result<Vec<f64>, String> {
    let de = |e: serde_json::Error| format!("bad optimize request: {e}");
    let base: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(de)?;
    vars.iter().map(|v| match v.config {
        Some(k) => optimize::get_var(&serde_json::from_value::<Prescription>(req["configs"][k]["prescription"].clone()).map_err(de)?, v),
        None => optimize::get_var(&base, v),
    }).collect()
}

fn values_of(out: &Value) -> Vec<f64> {
    out["variables"].as_array().map(|a| a.iter().map(|v| v["value"].as_f64().unwrap_or(0.0)).collect()).unwrap_or_default()
}

fn set_material(req: &Value, row: usize, m: &Value) -> Value {
    let mut r = req.clone();
    r["prescription"]["rows"][row]["material"] = m.clone();
    if let Some(a) = r.get_mut("configs").and_then(|v| v.as_array_mut()) {
        for c in a.iter_mut() {
            c["prescription"]["rows"][row]["material"] = m.clone();
        }
    }
    r
}

pub fn run(req: &Value) -> Result<Value, String> {
    let de = |e: serde_json::Error| format!("bad optimize request: {e}");
    let vars: Vec<VarSpec> = serde_json::from_value(req.get("variables").cloned().unwrap_or(json!([]))).map_err(de)?;
    if vars.is_empty() {
        return Err("choose at least one variable".into());
    }
    let scales: Vec<f64> = vars.iter().map(|v| optimize::scale_of(&v.param)).collect::<Result<_, _>>()?;
    let mut cur = req.clone();
    cur["max_iter"] = json!(req.get("max_iter").and_then(|v| v.as_u64()).unwrap_or(20));
    let first = optimize::run(&cur)?;
    let merit_initial = first["merit_start"].as_f64().unwrap_or(f64::NAN);
    cur = set_values(&cur, &vars, &values_of(&first))?;
    let mut m_best = first["merit"].as_f64().unwrap_or(f64::INFINITY);
    let mut best = first;
    let mut calls = 1usize;
    // glass substitution
    let mut changes = vec![];
    if let Some(gs) = req.get("glass").filter(|v| !v.is_null()) {
        let rows: Vec<usize> = gs["rows"].as_array().map(|a| a.iter().filter_map(|x| x.as_u64().map(|k| k as usize)).collect()).unwrap_or_default();
        let cands: Vec<(String, Value)> = gs["candidates"].as_array().map(|a| a.iter().map(|c| (c["name"].as_str().unwrap_or("").to_string(), c["material"].clone())).collect()).unwrap_or_default();
        let passes = gs["passes"].as_u64().unwrap_or(1).clamp(1, 5) as usize;
        let nrows = cur["prescription"]["rows"].as_array().map_or(0, |a| a.len());
        // the materials as the request wrote them (the working copy is re-serialised)
        let mut mats: Vec<Value> = (0..nrows).map(|i| req["prescription"]["rows"][i]["material"].clone()).collect();
        for pass in 0..passes {
            let mut changed = false;
            for &row in &rows {
                if row >= nrows {
                    return Err(format!("glass substitution refers to row {} which does not exist", row + 1));
                }
                let mut ranked: Vec<(f64, usize)> = vec![];
                let mut best_row: Option<(f64, Value, Value, usize)> = None;
                // every candidate glass is an independent re-optimisation: parallel when worth it, then
                // ranked in candidate order exactly as before
                let todo: Vec<usize> = (0..cands.len()).filter(|&ci| mats[row] != cands[ci].1).collect();
                calls += todo.len();
                let cur_ref = &cur;
                let outs = pt_core::par::map(&todo, |&ci| {
                    let trial = set_material(cur_ref, row, &cands[ci].1);
                    let out = optimize::run(&trial);
                    (trial, out)
                });
                for (&ci, (trial, out)) in todo.iter().zip(outs) {
                    let Ok(out) = out else { continue };
                    let m = out["merit"].as_f64().unwrap_or(f64::INFINITY);
                    if !m.is_finite() {
                        continue;
                    }
                    ranked.push((m, ci));
                    if best_row.as_ref().is_none_or(|b| m < b.0) {
                        best_row = Some((m, trial, out, ci));
                    }
                }
                ranked.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
                let mut entry = json!({"pass": pass, "row": row, "kept": false, "merit_before": m_best,
                    "ranked": ranked.iter().take(8).map(|(m, ci)| json!({"name": cands[*ci].0, "merit": m})).collect::<Vec<_>>()});
                if let Some((m, trial, out, ci)) = best_row {
                    if m < m_best * (1.0 - 1e-6) {
                        cur = set_values(&trial, &vars, &values_of(&out))?;
                        m_best = m;
                        best = out;
                        changed = true;
                        mats[row] = cands[ci].1.clone();
                        entry["kept"] = json!(true);
                        entry["name"] = json!(cands[ci].0);
                        entry["material"] = cands[ci].1.clone();
                        entry["merit"] = json!(m);
                    }
                }
                changes.push(entry);
            }
            if !changed {
                break;
            }
        }
    }
    let strategy = req.get("strategy").and_then(|v| v.as_str()).unwrap_or("multistart");
    if !matches!(strategy, "multistart" | "differential_evolution") {
        return Err(format!("unknown strategy '{strategy}' (multistart, differential_evolution)"));
    }
    let spread = req.get("spread").and_then(|v| v.as_f64()).unwrap_or(1.0);
    let mut rng = Rng(req.get("seed").and_then(|v| v.as_u64()).unwrap_or(1) as u32);
    if strategy == "differential_evolution" {
        let nv = vars.len();
        let np = req.get("population").and_then(|v| v.as_u64()).map(|x| x as usize).unwrap_or((5 * nv).max(10)).clamp(4, 60);
        let gens = req.get("generations").and_then(|v| v.as_u64()).unwrap_or(30).min(500) as usize;
        let fmut = req.get("mutation").and_then(|v| v.as_f64()).unwrap_or(0.7);
        let cr = req.get("crossover").and_then(|v| v.as_f64()).unwrap_or(0.9);
        let x0 = values_now(&cur, &vars)?;
        let (mut blo, mut bhi) = (vec![0.0; nv], vec![0.0; nv]);
        for (j, v) in vars.iter().enumerate() {
            let half = spread * (0.3 * x0[j].abs()).max(scales[j]);
            blo[j] = v.min.unwrap_or(x0[j] - half);
            bhi[j] = v.max.unwrap_or(x0[j] + half);
            if v.param == "layer_nm" {
                blo[j] = blo[j].max(0.0);
            }
            if bhi[j] < blo[j] {
                bhi[j] = blo[j];
            }
        }
        let boxed = |x: &mut Vec<f64>| {
            for j in 0..nv {
                x[j] = x[j].max(blo[j]).min(bhi[j]);
            }
        };
        let mut pop: Vec<Vec<f64>> = vec![x0.clone()];
        for _ in 1..np {
            pop.push((0..nv).map(|j| blo[j] + rng.next() * (bhi[j] - blo[j])).collect());
        }
        // a generation's merits, all traced together (one GPU launch with `backend: "gpu"`); a set the
        // optimiser cannot evaluate counts as infinitely bad
        let merits = |xs: &[Vec<f64>]| -> Vec<f64> {
            let mut q = cur.clone();
            q["_merits_at"] = json!(xs);
            match optimize::run(&q) {
                Ok(o) => (0..xs.len()).map(|i| o["merits"][i].as_f64().unwrap_or(f64::INFINITY)).collect(),
                Err(_) => vec![f64::INFINITY; xs.len()],
            }
        };
        let mut fit: Vec<f64> = merits(&pop);
        let mut evaluations = np;
        let best_of = |fit: &[f64]| fit.iter().enumerate().fold((0usize, f64::INFINITY), |b, (i, &f)| if f < b.1 { (i, f) } else { b });
        let mut curve = vec![best_of(&fit).1];
        let pick = |rng: &mut Rng, not: &[usize]| -> usize {
            loop {
                let k = ((rng.next() * np as f64) as usize).min(np - 1);
                if !not.contains(&k) {
                    return k;
                }
            }
        };
        for _ in 0..gens {
            let mut trials = Vec::with_capacity(np);
            for i in 0..np {
                let a = pick(&mut rng, &[i]);
                let b = pick(&mut rng, &[i, a]);
                let c = pick(&mut rng, &[i, a, b]);
                let jr = ((rng.next() * nv as f64) as usize).min(nv - 1);
                let mut t = pop[i].clone();
                for j in 0..nv {
                    if rng.next() < cr || j == jr {
                        t[j] = pop[a][j] + fmut * (pop[b][j] - pop[c][j]);
                    }
                }
                boxed(&mut t);
                trials.push(t);
            }
            let ft: Vec<f64> = merits(&trials);
            evaluations += np;
            for (i, (t, f)) in trials.into_iter().zip(ft).enumerate() {
                if f <= fit[i] {
                    pop[i] = t;
                    fit[i] = f;
                }
            }
            curve.push(best_of(&fit).1);
        }
        let (ib, fb) = best_of(&fit);
        let trial = set_values(&cur, &vars, &pop[ib])?;
        calls += 1;
        let mut polished = json!(null);
        if let Ok(out) = optimize::run(&trial) {
            let m = out["merit"].as_f64().unwrap_or(f64::INFINITY);
            polished = json!(m);
            if m < m_best * (1.0 - 1e-6) {
                best = out;
            }
        }
        let mut out = best;
        out["merit_initial"] = json!(merit_initial);
        out["strategy"] = json!(strategy);
        out["evolution"] = json!({"population": np, "generations": gens, "evaluations": evaluations, "best_merit": curve, "best_member_merit": fb, "polished_merit": polished});
        out["glass"] = json!(changes);
        out["local_runs"] = json!(calls);
        return Ok(out);
    }
    // multi-start
    let starts = req.get("starts").and_then(|v| v.as_u64()).unwrap_or(8).min(200) as usize;
    let mut list = vec![json!({"start": 0, "merit": m_best, "kept": true})];
    for s in 1..=starts {
        let base: Prescription = serde_json::from_value(cur["prescription"].clone()).map_err(de)?;
        let mut x = vec![];
        for (j, v) in vars.iter().enumerate() {
            let p0 = match v.config {
                Some(k) => serde_json::from_value::<Prescription>(cur["configs"][k]["prescription"].clone()).map_err(de)?,
                None => base.clone(),
            };
            let x0 = optimize::get_var(&p0, v)?;
            let mut xn = x0 + spread * (2.0 * rng.next() - 1.0) * (0.3 * x0.abs()).max(scales[j]);
            if let Some(lo) = v.min {
                xn = xn.max(lo);
            }
            if let Some(hi) = v.max {
                xn = xn.min(hi);
            }
            if v.param == "layer_nm" {
                xn = xn.max(0.0);
            }
            x.push(xn);
        }
        let trial = set_values(&cur, &vars, &x)?;
        calls += 1;
        match optimize::run(&trial) {
            Ok(out) => {
                let m = out["merit"].as_f64().unwrap_or(f64::INFINITY);
                let kept = m < m_best * (1.0 - 1e-6);
                list.push(json!({"start": s, "merit": m, "merit_start": out["merit_start"], "kept": kept}));
                if kept {
                    cur = set_values(&trial, &vars, &values_of(&out))?;
                    m_best = m;
                    best = out;
                }
            }
            Err(e) => list.push(json!({"start": s, "error": e, "kept": false})),
        }
    }
    let mut out = best;
    out["merit_initial"] = json!(merit_initial);
    out["starts"] = json!(list);
    out["strategy"] = json!(strategy);
    out["glass"] = json!(changes);
    out["local_runs"] = json!(calls);
    Ok(out)
}
