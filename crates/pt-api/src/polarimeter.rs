//! `polarimeter`: design, simulate, calibrate and use a polarimeter.
//!
//! **Architectures** (`type`), every intensity I = aᵀ M g with g the light
//! sent in and a the analyzer vector (Mueller rows), ideal elements:
//!
//! * `rotating_retarder` — a Stokes polarimeter: a retarder (δ) at angles θₖ
//!   (+ offset θ₀), then a linear polarizer at ψ_a: aₖ = row 0 of
//!   P(ψ_a)·R(δ, θₖ + θ₀).
//! * `lcvr` — two variable retarders with fixed axes (a₁ + o₁, a₂ + o₂) and
//!   retardances (s·δ₁ₖ, s·δ₂ₖ), then a polarizer at ψ_a (Stokes).
//! * `drr` — the dual rotating retarder Mueller polarimeter (Azzam 1978):
//!   polarizer ψ_p, retarder δ₁ at θₖ + o₁, sample, retarder δ₂ at
//!   r·θₖ + o₂, polarizer ψ_a; θₖ = 180°·k/N (N = 36 by default, ≥ 25 for
//!   1 : 5); each intensity is
//!   Σ aᵢ gⱼ Mᵢⱼ, so the 16 elements are measured at once.
//!
//! **Figures of merit** of the N × 4 (or N × 16) measurement matrix W:
//! condition number κ = √(λ_max/λ_min) of WᵀW (Jacobi eigenvalues; κ ≥ √3
//! for a Stokes polarimeter, reached by a regular tetrahedron of analyzer
//! states), equally weighted variance EWV = tr (WᵀW)⁻¹ and the variance of
//! each parameter for unit intensity noise, diag (WᵀW)⁻¹. `optimize` minimises κ
//! (or EWV) over the free angles and retardances by Nelder–Mead from
//! deterministic Halton starts.
//!
//! **Simulate** — intensities for given samples with the true system
//! parameters and Gaussian noise σ (mulberry32, `seed`). **Measure** — the
//! least-squares estimate (WᵀW)⁻¹Wᵀ I. **Calibrate** — the system parameters
//! (retardances, axis offsets, polarizer angles, a scale; each optional) and
//! the source intensity fitted by Levenberg–Marquardt to the intensities
//! measured on reference samples (air, polarizers, retarders, any Mueller
//! matrix), with 1σ uncertainties from the covariance.
use super::*;
use crate::polsynth::{el_rot, halton, lm, solve_lin, El};

type M4 = [[f64; 4]; 4];
const D2R: f64 = std::f64::consts::PI / 180.0;

fn retarder(delta: f64, axis: f64) -> M4 {
    let r = el_rot(&El { kind: 0, ret: delta, axis }, 1.0);
    let mut m = [[0.0; 4]; 4];
    m[0][0] = 1.0;
    for i in 0..3 {
        for j in 0..3 {
            m[i + 1][j + 1] = r[i][j];
        }
    }
    m
}
fn polarizer(psi: f64) -> M4 {
    let (c, s) = ((2.0 * psi * D2R).cos(), (2.0 * psi * D2R).sin());
    [[0.5, 0.5 * c, 0.5 * s, 0.0], [0.5 * c, 0.5 * c * c, 0.5 * c * s, 0.0], [0.5 * s, 0.5 * c * s, 0.5 * s * s, 0.0], [0.0; 4]]
}
fn mm(a: &M4, b: &M4) -> M4 {
    let mut o = [[0.0; 4]; 4];
    for i in 0..4 {
        for j in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[i][k] * b[k][j];
            }
            o[i][j] = s;
        }
    }
    o
}

#[derive(Clone)]
struct Design {
    kind: u8, // 0 rotating retarder, 1 LCVR, 2 DRR
    n: usize,
    angles: Vec<f64>,       // rotating retarder angles (deg)
    lcvr: Vec<[f64; 2]>,    // LCVR retardance pairs (deg)
    axes: [f64; 2],         // LCVR axes (deg)
    ratio: f64,             // DRR angle ratio
}

/// System parameters: [δ₁, δ₂, o₁, o₂, ψ_a, ψ_p, s]
const PNAMES: [&str; 7] = ["retardance1_deg", "retardance2_deg", "offset1_deg", "offset2_deg", "analyzer_deg", "polarizer_deg", "retardance_scale"];

fn sys_default(kind: u8) -> [f64; 7] {
    match kind {
        0 => [132.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0],
        1 => [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0],
        _ => [127.0, 127.0, 0.0, 0.0, 0.0, 0.0, 1.0],
    }
}

/// Analyzer vectors a (and generator vectors g for the DRR) of each measurement.
fn vectors(d: &Design, p: &[f64; 7]) -> Vec<([f64; 4], [f64; 4])> {
    let mut o = vec![];
    match d.kind {
        0 => {
            let pa = polarizer(p[4]);
            for &t in &d.angles {
                let m = mm(&pa, &retarder(p[0], t + p[2]));
                o.push((m[0], [1.0, 0.0, 0.0, 0.0]));
            }
        }
        1 => {
            let pa = polarizer(p[4]);
            for r in &d.lcvr {
                let m = mm(&pa, &mm(&retarder(p[6] * r[1], d.axes[1] + p[3]), &retarder(p[6] * r[0], d.axes[0] + p[2])));
                o.push((m[0], [1.0, 0.0, 0.0, 0.0]));
            }
        }
        _ => {
            let (pa, pp) = (polarizer(p[4]), polarizer(p[5]));
            for k in 0..d.n {
                let t = 180.0 * k as f64 / d.n as f64;
                let gen = mm(&retarder(p[0], t + p[2]), &pp);
                let ana = mm(&pa, &retarder(p[1], d.ratio * t + p[3]));
                o.push((ana[0], [gen[0][0], gen[1][0], gen[2][0], gen[3][0]]));
            }
        }
    }
    o
}

fn wmat(d: &Design, p: &[f64; 7]) -> Vec<Vec<f64>> {
    vectors(d, p).iter().map(|(a, g)| if d.kind == 2 { (0..16).map(|e| a[e / 4] * g[e % 4]).collect() } else { a.to_vec() }).collect()
}

/// Eigenvalues of a symmetric matrix (cyclic Jacobi), ascending.
fn sym_eig(a0: &[Vec<f64>]) -> Vec<f64> {
    let n = a0.len();
    let mut a = a0.to_vec();
    for _ in 0..100 {
        let mut off = 0.0;
        for i in 0..n {
            for j in 0..n {
                if i != j {
                    off += a[i][j] * a[i][j];
                }
            }
        }
        if off < 1e-30 {
            break;
        }
        for p in 0..n {
            for q in p + 1..n {
                if a[p][q].abs() < 1e-300 {
                    continue;
                }
                let th = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
                let t = th.signum() / (th.abs() + (th * th + 1.0).sqrt());
                let t = if th == 0.0 { 1.0 } else { t };
                let c = 1.0 / (t * t + 1.0).sqrt();
                let s = t * c;
                for k in 0..n {
                    let (akp, akq) = (a[k][p], a[k][q]);
                    a[k][p] = c * akp - s * akq;
                    a[k][q] = s * akp + c * akq;
                }
                for k in 0..n {
                    let (apk, aqk) = (a[p][k], a[q][k]);
                    a[p][k] = c * apk - s * aqk;
                    a[q][k] = s * apk + c * aqk;
                }
            }
        }
    }
    let mut e: Vec<f64> = (0..n).map(|i| a[i][i]).collect();
    e.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    e
}

fn gram(w: &[Vec<f64>]) -> Vec<Vec<f64>> {
    let m = w[0].len();
    let mut g = vec![vec![0.0; m]; m];
    for row in w {
        for i in 0..m {
            for j in 0..m {
                g[i][j] += row[i] * row[j];
            }
        }
    }
    g
}

fn inv(a: &[Vec<f64>]) -> Option<Vec<Vec<f64>>> {
    let n = a.len();
    let mut cols = vec![];
    for k in 0..n {
        let mut e = vec![0.0; n];
        e[k] = 1.0;
        cols.push(solve_lin(a.to_vec(), e)?);
    }
    Some((0..n).map(|i| (0..n).map(|j| cols[j][i]).collect()).collect())
}

fn figures(w: &[Vec<f64>]) -> (f64, f64, Vec<f64>) {
    let g = gram(w);
    let e = sym_eig(&g);
    let (lo, hi) = (e[0], e[e.len() - 1]);
    let kappa = if lo > hi * 1e-14 { (hi / lo).sqrt() } else { f64::INFINITY };
    match inv(&g).filter(|_| kappa.is_finite()) {
        Some(gi) => {
            let d: Vec<f64> = (0..g.len()).map(|i| gi[i][i]).collect();
            (kappa, d.iter().sum(), d)
        }
        None => (kappa, f64::INFINITY, vec![f64::INFINITY; g.len()]),
    }
}

/// Nelder–Mead minimisation (standard coefficients), deterministic.
fn nelder_mead(f: &dyn Fn(&[f64]) -> f64, x0: &[f64], step: f64, iters: usize) -> (Vec<f64>, f64) {
    let n = x0.len();
    let mut s: Vec<Vec<f64>> = vec![x0.to_vec()];
    for i in 0..n {
        let mut x = x0.to_vec();
        x[i] += step;
        s.push(x);
    }
    let mut fv: Vec<f64> = s.iter().map(|x| f(x)).collect();
    for _ in 0..iters {
        let mut idx: Vec<usize> = (0..=n).collect();
        idx.sort_by(|&a, &b| fv[a].partial_cmp(&fv[b]).unwrap_or(std::cmp::Ordering::Equal).then(a.cmp(&b)));
        s = idx.iter().map(|&i| s[i].clone()).collect();
        fv = idx.iter().map(|&i| fv[i]).collect();
        if (fv[n] - fv[0]).abs() <= 1e-13 * fv[0].abs().max(1e-13) {
            break;
        }
        let mut cen = vec![0.0; n];
        for x in &s[..n] {
            for i in 0..n {
                cen[i] += x[i] / n as f64;
            }
        }
        let pt = |t: f64| -> Vec<f64> { (0..n).map(|i| cen[i] + t * (s[n][i] - cen[i])).collect() };
        let xr = pt(-1.0);
        let fr = f(&xr);
        if fr < fv[0] {
            let xe = pt(-2.0);
            let fe = f(&xe);
            if fe < fr {
                s[n] = xe;
                fv[n] = fe;
            } else {
                s[n] = xr;
                fv[n] = fr;
            }
        } else if fr < fv[n - 1] {
            s[n] = xr;
            fv[n] = fr;
        } else {
            let (xc, fc) = if fr < fv[n] { let x = pt(-0.5); let v = f(&x); (x, v) } else { let x = pt(0.5); let v = f(&x); (x, v) };
            if fc < fv[n].min(fr) {
                s[n] = xc;
                fv[n] = fc;
            } else {
                for k in 1..=n {
                    let x: Vec<f64> = (0..n).map(|i| s[0][i] + 0.5 * (s[k][i] - s[0][i])).collect();
                    fv[k] = f(&x);
                    s[k] = x;
                }
            }
        }
    }
    let mut b = 0;
    for i in 1..=n {
        if fv[i] < fv[b] {
            b = i;
        }
    }
    (s[b].clone(), fv[b])
}

fn parse_design(req: &Value) -> Result<(Design, [f64; 7], Vec<bool>), String> {
    let t = req["type"].as_str().unwrap_or("rotating_retarder");
    let kind = match t {
        "rotating_retarder" => 0u8,
        "lcvr" => 1,
        "drr" => 2,
        o => return Err(format!("unknown polarimeter type '{o}' (rotating_retarder, lcvr, drr)")),
    };
    let mut p = sys_default(kind);
    let sys = &req["system"];
    for (i, nme) in PNAMES.iter().enumerate() {
        if let Some(v) = sys[*nme].as_f64() {
            p[i] = v;
        }
    }
    if kind == 0 {
        if let Some(v) = req["retardance_deg"].as_f64() {
            p[0] = v;
        }
    }
    if kind == 2 {
        if let Some(v) = req["retardance1_deg"].as_f64() {
            p[0] = v;
        }
        if let Some(v) = req["retardance2_deg"].as_f64() {
            p[1] = v;
        }
    }
    let n = req["n"].as_u64().map(|v| v as usize);
    let mut d = Design { kind, n: 0, angles: vec![], lcvr: vec![], axes: [0.0, 45.0], ratio: req["ratio"].as_f64().unwrap_or(5.0) };
    let mut free_angles = false;
    match kind {
        0 => {
            if let Some(a) = req["angles_deg"].as_array() {
                d.angles = a.iter().map(|v| v.as_f64().ok_or("angles are numbers")).collect::<Result<_, _>>()?;
            } else {
                let nn = n.unwrap_or(4).max(4);
                d.angles = (0..nn).map(|k| 180.0 * k as f64 / nn as f64).collect();
                free_angles = req["angles_deg"].as_str() == Some("free");
            }
            d.n = d.angles.len();
            if d.n < 4 {
                return Err("a Stokes polarimeter needs at least 4 measurements".into());
            }
        }
        1 => {
            if let Some(a) = req["axes_deg"].as_array() {
                if a.len() != 2 {
                    return Err("axes_deg is [first, second]".into());
                }
                d.axes = [a[0].as_f64().unwrap_or(0.0), a[1].as_f64().unwrap_or(45.0)];
            }
            if let Some(a) = req["retardances_deg"].as_array() {
                for r in a {
                    let x = r.as_array().filter(|x| x.len() == 2).ok_or("retardances_deg is a list of [δ₁, δ₂] pairs")?;
                    d.lcvr.push([x[0].as_f64().unwrap_or(0.0), x[1].as_f64().unwrap_or(0.0)]);
                }
            } else {
                let nn = n.unwrap_or(4).max(4);
                d.lcvr = (0..nn).map(|k| [90.0 + 360.0 * halton(k + 1, 2), 90.0 + 360.0 * halton(k + 1, 3)]).collect();
                free_angles = true;
            }
            d.n = d.lcvr.len();
            if d.n < 4 {
                return Err("a Stokes polarimeter needs at least 4 measurements".into());
            }
        }
        _ => {
            d.n = n.unwrap_or(36).max(16);
        }
    }
    let mut free = vec![];
    // design variables: the retardance (rotating retarder, DRR) and the angles or LCVR settings
    if req["optimize"].as_bool().unwrap_or(false) {
        match kind {
            0 => {
                free.push(true); // δ
                free.extend(std::iter::repeat_n(true, d.n));
            }
            1 => free.extend(std::iter::repeat_n(true, 2 * d.n)),
            _ => free.extend([true, true]),
        }
    }
    let _ = free_angles;
    Ok((d, p, free))
}

fn design_vars(d: &Design, p: &[f64; 7]) -> Vec<f64> {
    match d.kind {
        0 => std::iter::once(p[0]).chain(d.angles.iter().cloned()).collect(),
        1 => d.lcvr.iter().flat_map(|r| [r[0], r[1]]).collect(),
        _ => vec![p[0], p[1]],
    }
}
fn set_design(d: &mut Design, p: &mut [f64; 7], x: &[f64]) {
    match d.kind {
        0 => {
            p[0] = x[0];
            for (i, a) in d.angles.iter_mut().enumerate() {
                *a = x[i + 1];
            }
        }
        1 => {
            for (i, r) in d.lcvr.iter_mut().enumerate() {
                *r = [x[2 * i], x[2 * i + 1]];
            }
        }
        _ => {
            p[0] = x[0];
            p[1] = x[1];
        }
    }
}

fn design_json(d: &Design, p: &[f64; 7]) -> Value {
    let w = wmat(d, p);
    let (k, ewv, var) = figures(&w);
    let tname = ["rotating_retarder", "lcvr", "drr"][d.kind as usize];
    let mut o = json!({"type": tname, "measurements": d.n, "condition_number": if k.is_finite() { json!(k) } else { Value::Null },
        "ewv": if ewv.is_finite() { json!(ewv) } else { Value::Null }, "variance": var.iter().map(|v| if v.is_finite() { json!(v) } else { Value::Null }).collect::<Vec<_>>(),
        "w": w, "system": PNAMES.iter().zip(p.iter()).map(|(n, v)| (n.to_string(), json!(v))).collect::<serde_json::Map<_, _>>()});
    match d.kind {
        0 => {
            o["angles_deg"] = json!(d.angles);
            o["retardance_deg"] = json!(p[0]);
        }
        1 => {
            o["axes_deg"] = json!(d.axes);
            o["retardances_deg"] = json!(d.lcvr);
        }
        _ => {
            o["ratio"] = json!(d.ratio);
            o["retardance1_deg"] = json!(p[0]);
            o["retardance2_deg"] = json!(p[1]);
        }
    }
    // analyzer states on the sphere (Stokes types)
    if d.kind < 2 {
        o["analyzer_states"] = json!(vectors(d, p).iter().map(|(a, _)| { let n = (a[1] * a[1] + a[2] * a[2] + a[3] * a[3]).sqrt().max(1e-300); [a[1] / n, a[2] / n, a[3] / n] }).collect::<Vec<_>>());
    }
    o
}

fn run_design(req: &Value) -> Result<Value, String> {
    let (mut d, mut p, free) = parse_design(req)?;
    let before = design_json(&d, &p);
    if free.is_empty() {
        return Ok(json!({"mode": "design", "design": before}));
    }
    let ewv_obj = req["objective"].as_str() == Some("ewv");
    let starts = (req["starts"].as_u64().unwrap_or(8) as usize).clamp(1, 64);
    let x0 = design_vars(&d, &p);
    let obj = |x: &[f64]| -> f64 {
        let (mut dd, mut pp) = (d.clone(), p);
        set_design(&mut dd, &mut pp, x);
        let (k, e, _) = figures(&wmat(&dd, &pp));
        let v = if ewv_obj { e } else { k };
        if v.is_finite() { v } else { 1e12 }
    };
    let mut best: Option<(Vec<f64>, f64)> = None;
    for s in 0..starts {
        let xs: Vec<f64> = if s == 0 { x0.clone() } else { x0.iter().enumerate().map(|(i, v)| v + 60.0 * (halton(s + 1, [2, 3, 5, 7, 11, 13, 17, 19, 23, 29][i % 10]) - 0.5)).collect() };
        let (mut x, _) = nelder_mead(&obj, &xs, 20.0, 4000);
        for _ in 0..3 {
            let r = nelder_mead(&obj, &x, 2.0, 4000);
            x = r.0;
        }
        let v = obj(&x);
        if best.as_ref().is_none_or(|b| v < b.1 - 1e-12) {
            best = Some((x, v));
        }
    }
    let (x, _) = best.unwrap();
    set_design(&mut d, &mut p, &x);
    // canonical ranges: angles mod 180, retardances mod 360
    match d.kind {
        0 => {
            for a in d.angles.iter_mut() {
                *a = crate::polsynth::wrap(*a, 180.0);
            }
            p[0] = crate::polsynth::wrap(p[0], 360.0);
        }
        1 => {
            for r in d.lcvr.iter_mut() {
                *r = [crate::polsynth::wrap(r[0], 360.0), crate::polsynth::wrap(r[1], 360.0)];
            }
        }
        _ => {
            p[0] = crate::polsynth::wrap(p[0], 360.0);
            p[1] = crate::polsynth::wrap(p[1], 360.0);
        }
    }
    Ok(json!({"mode": "design", "objective": if ewv_obj { "ewv" } else { "condition" }, "initial": before, "design": design_json(&d, &p)}))
}

/// A sample's Mueller matrix (Stokes polarimeters: its first column is the light measured).
fn sample_mueller(v: &Value) -> Result<M4, String> {
    if v.as_str() == Some("air") || v.is_null() {
        let mut m = [[0.0; 4]; 4];
        for i in 0..4 {
            m[i][i] = 1.0;
        }
        return Ok(m);
    }
    if let Some(p) = v["polarizer_deg"].as_f64() {
        let mut m = polarizer(p);
        for r in m.iter_mut() {
            for x in r.iter_mut() {
                *x *= 2.0;
            }
        }
        return Ok(m);
    }
    if v["retarder"].is_object() {
        return Ok(retarder(v["retarder"]["retardance_deg"].as_f64().unwrap_or(90.0), v["retarder"]["axis_deg"].as_f64().unwrap_or(0.0)));
    }
    if let Some(s) = v["stokes"].as_array() {
        let mut m = [[0.0; 4]; 4];
        for i in 0..4 {
            m[i][0] = s.get(i).and_then(|x| x.as_f64()).ok_or("stokes is [S0, S1, S2, S3]")?;
        }
        return Ok(m);
    }
    if let Some(a) = v["mueller"].as_array() {
        let mut m = [[0.0; 4]; 4];
        for i in 0..4 {
            for j in 0..4 {
                m[i][j] = a.get(i).and_then(|r| r.get(j)).and_then(|x| x.as_f64()).ok_or("mueller is a 4 × 4 array")?;
            }
        }
        return Ok(m);
    }
    Err("a sample is \"air\", {polarizer_deg}, {retarder: {retardance_deg, axis_deg}}, {stokes} or {mueller}".into())
}

fn intensities(d: &Design, p: &[f64; 7], m: &M4, scale: f64) -> Vec<f64> {
    vectors(d, p).iter().map(|(a, g)| {
        let mut s = 0.0;
        for i in 0..4 {
            for j in 0..4 {
                s += a[i] * m[i][j] * g[j];
            }
        }
        scale * s
    }).collect()
}

fn run_simulate(req: &Value) -> Result<Value, String> {
    let (d, p, _) = parse_design(req)?;
    let sigma = req["noise"].as_f64().unwrap_or(0.0);
    let i0 = req["source_intensity"].as_f64().unwrap_or(1.0);
    let mut rng = crate::tolerance::Rng(req["seed"].as_u64().unwrap_or(1) as u32);
    let samples = req["samples"].as_array().ok_or("simulate needs samples")?;
    let mut out = vec![];
    for s in samples {
        let m = sample_mueller(&s["sample"])?;
        let mut v = intensities(&d, &p, &m, i0);
        if sigma > 0.0 {
            for x in v.iter_mut() {
                let u1 = 1.0 - rng.next();
                let u2 = rng.next();
                *x += sigma * (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos();
            }
        }
        out.push(json!({"sample": s["sample"], "intensities": v}));
    }
    // a Monte Carlo of the estimate's error against theory, for the first sample
    let mut mc = Value::Null;
    if let Some(trials) = req["trials"].as_u64() {
        let w = wmat(&d, &p);
        let g = gram(&w);
        if let (Some(gi), Some(first)) = (inv(&g), samples.first()) {
            let m = sample_mueller(&first["sample"])?;
            let truth: Vec<f64> = if d.kind == 2 { (0..16).map(|e| m[e / 4][e % 4]).collect() } else { (0..4).map(|i| m[i][0]).collect() };
            let clean = intensities(&d, &p, &m, 1.0);
            let np = truth.len();
            let mut var = vec![0.0; np];
            for _ in 0..trials {
                let noisy: Vec<f64> = clean.iter().map(|&x| { let u1 = 1.0 - rng.next(); let u2 = rng.next(); x + sigma * (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos() }).collect();
                let est = lsq(&w, &gi, &noisy);
                for i in 0..np {
                    var[i] += (est[i] - truth[i]).powi(2) / trials as f64;
                }
            }
            mc = json!({"trials": trials, "variance": var, "predicted": (0..np).map(|i| sigma * sigma * gi[i][i]).collect::<Vec<_>>()});
        }
    }
    Ok(json!({"mode": "simulate", "design": design_json(&d, &p), "data": out, "monte_carlo": mc}))
}

fn lsq(w: &[Vec<f64>], gi: &[Vec<f64>], y: &[f64]) -> Vec<f64> {
    let m = w[0].len();
    let mut wty = vec![0.0; m];
    for (row, &v) in w.iter().zip(y) {
        for i in 0..m {
            wty[i] += row[i] * v;
        }
    }
    (0..m).map(|i| (0..m).map(|j| gi[i][j] * wty[j]).sum()).collect()
}

fn run_measure(req: &Value) -> Result<Value, String> {
    let (d, p, _) = parse_design(req)?;
    let y: Vec<f64> = req["intensities"].as_array().ok_or("measure needs intensities")?.iter().map(|v| v.as_f64().ok_or("intensities are numbers")).collect::<Result<_, _>>()?;
    if y.len() != d.n {
        return Err(format!("{} intensities for {} measurements", y.len(), d.n));
    }
    let w = wmat(&d, &p);
    let (kappa, _, _) = figures(&w);
    if !(kappa < 1e8) {
        return Err(format!("the measurement matrix is singular or nearly so (condition number {kappa:.3e}): this design cannot measure everything"));
    }
    let gi = inv(&gram(&w)).ok_or("the measurement matrix is singular: this design cannot measure everything")?;
    let est = lsq(&w, &gi, &y);
    let fit: Vec<f64> = w.iter().map(|r| r.iter().zip(&est).map(|(a, b)| a * b).sum()).collect();
    let rms = (fit.iter().zip(&y).map(|(a, b)| (a - b).powi(2)).sum::<f64>() / y.len() as f64).sqrt();
    let mut o = json!({"mode": "measure", "residual_rms": rms});
    if d.kind == 2 {
        let m: Vec<Vec<f64>> = (0..4).map(|i| est[4 * i..4 * i + 4].to_vec()).collect();
        o["mueller"] = json!(m);
        let mut mm4 = [[0.0; 4]; 4];
        for i in 0..4 {
            for j in 0..4 {
                mm4[i][j] = m[i][j];
            }
        }
        if let Some(lc) = crate::decompose::lu_chipman(&mm4) {
            o["decomposition"] = crate::decompose::lc_json(&lc);
        }
    } else {
        o["stokes"] = json!(est);
        let s0 = est[0];
        o["dop"] = json!(if s0 > 0.0 { (est[1] * est[1] + est[2] * est[2] + est[3] * est[3]).sqrt() / s0 } else { f64::NAN });
    }
    Ok(o)
}

fn run_calibrate(req: &Value) -> Result<Value, String> {
    let (d, p0, _) = parse_design(req)?;
    let data = req["data"].as_array().ok_or("calibrate needs data: [{sample, intensities}]")?;
    let mut sm = vec![];
    for e in data {
        let m = sample_mueller(&e["sample"])?;
        let y: Vec<f64> = e["intensities"].as_array().ok_or("each data entry has intensities")?.iter().map(|v| v.as_f64().ok_or("intensities are numbers")).collect::<Result<_, _>>()?;
        if y.len() != d.n {
            return Err(format!("{} intensities for {} measurements", y.len(), d.n));
        }
        sm.push((m, y));
    }
    let default_free: &[usize] = match d.kind {
        0 => &[0, 2, 4],
        1 => &[6, 2, 3, 4],
        _ => &[0, 1, 2, 3, 4],
    };
    let free: Vec<usize> = match req["free"].as_array() {
        Some(a) => a.iter().map(|v| v.as_str().and_then(|n| PNAMES.iter().position(|x| *x == n)).ok_or_else(|| format!("free names are {}", PNAMES.join(", ")))).collect::<Result<_, _>>()?,
        None => default_free.to_vec(),
    };
    let i0 = req["source_intensity"].as_f64().unwrap_or(1.0);
    let np = free.len() + 1;
    let build = |x: &[f64]| -> ([f64; 7], f64) {
        let mut p = p0;
        for (k, &i) in free.iter().enumerate() {
            p[i] = x[k];
        }
        (p, x[free.len()])
    };
    let res = |x: &[f64]| -> Vec<f64> {
        let (p, s) = build(x);
        let mut r = vec![];
        for (m, y) in &sm {
            let v = intensities(&d, &p, m, s);
            for (a, b) in v.iter().zip(y) {
                r.push(a - b);
            }
        }
        r
    };
    let x0: Vec<f64> = free.iter().map(|&i| p0[i]).chain(std::iter::once(i0)).collect();
    let (x, cost) = lm(&res, x0, 300);
    let nres = sm.len() * d.n;
    let jac = crate::polsynth::jacobian(&res, &x, nres);
    let mut a = vec![vec![0.0; np]; np];
    for i in 0..np {
        for j in 0..np {
            a[i][j] = (0..nres).map(|q| jac[q][i] * jac[q][j]).sum();
        }
    }
    let s2 = if nres > np { cost / (nres - np) as f64 } else { f64::NAN };
    let cov = inv(&a);
    let mut prm = vec![];
    for (k, &i) in free.iter().enumerate() {
        let sg = cov.as_ref().map(|c| (s2 * c[k][k]).max(0.0).sqrt()).unwrap_or(f64::NAN);
        prm.push(json!({"name": PNAMES[i], "value": x[k], "sigma": if sg.is_finite() { json!(sg) } else { Value::Null }}));
    }
    let sg = cov.as_ref().map(|c| (s2 * c[np - 1][np - 1]).max(0.0).sqrt()).unwrap_or(f64::NAN);
    prm.push(json!({"name": "source_intensity", "value": x[np - 1], "sigma": if sg.is_finite() { json!(sg) } else { Value::Null }}));
    let (p, _) = build(&x);
    Ok(json!({"mode": "calibrate", "parameters": prm, "rms_residual": (cost / nres as f64).sqrt(), "n_intensities": nres, "design": design_json(&d, &p)}))
}

pub fn run(req: &Value) -> Result<Value, String> {
    match req["mode"].as_str().unwrap_or("design") {
        "design" => run_design(req),
        "simulate" => run_simulate(req),
        "measure" => run_measure(req),
        "calibrate" => run_calibrate(req),
        m => Err(format!("unknown polarimeter mode '{m}' (design, simulate, measure, calibrate)")),
    }
}

fn call(r: Value) -> Value {
    serde_json::from_str(&crate::call(&r.to_string())).unwrap_or(Value::Null)
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Polarimeters";
    // PMT-1: optimum rotating-retarder Stokes polarimeter, 4 measurements (Sabatke et al. 2000)
    let o = call(json!({"cmd": "polarimeter", "type": "rotating_retarder", "n": 4, "angles_deg": [-45, 0, 30, 60], "retardance_deg": 100, "optimize": true}));
    let k = o["design"]["condition_number"].as_f64().unwrap_or(f64::NAN);
    let d = o["design"]["retardance_deg"].as_f64().unwrap_or(f64::NAN);
    let dd = if d > 180.0 { 360.0 - d } else { d };
    rep.add("PMT-1", g, "Rotating-retarder Stokes polarimeter with 4 measurements, retardance and angles free, minimum condition number", "κ = √3 (regular tetrahedron of analyzer states) at δ ≈ 132° (Sabatke et al. 2000)", "κ", 3f64.sqrt(), k, 1e-6, &format!("δ = {dd:.2}°, angles {}", o["design"]["angles_deg"]));
    // PMT-2: noise propagation: Monte Carlo against σ² diag (WᵀW)⁻¹
    let o = call(json!({"cmd": "polarimeter", "mode": "simulate", "type": "rotating_retarder", "angles_deg": [15.1, 51.7, 128.3, 164.9], "retardance_deg": 132, "samples": [{"sample": {"stokes": [1, 0.3, -0.5, 0.4]}}], "noise": 0.01, "trials": 20000, "seed": 3}));
    let (v, pr) = (&o["monte_carlo"]["variance"], &o["monte_carlo"]["predicted"]);
    let mut worst = 0.0f64;
    for i in 0..4 {
        worst = worst.max((v[i].as_f64().unwrap_or(f64::NAN) / pr[i].as_f64().unwrap_or(f64::NAN) - 1.0).abs());
    }
    rep.add("PMT-2", g, "Stokes estimates from 20 000 noisy measurements (σ = 0.01) of the near-optimal rotating-retarder polarimeter", "Variance of each Stokes parameter = σ² [(WᵀW)⁻¹]ᵢᵢ (least squares)", "max |MC/theory − 1|", 0.0, worst, 0.05, "");
    // PMT-3: the dual rotating retarder recovers a Mueller matrix exactly without noise
    let m = json!([[1, 0.1, -0.05, 0.02], [0.08, 0.6, 0.3, -0.2], [-0.04, -0.25, 0.7, 0.35], [0.03, 0.15, -0.3, 0.75]]);
    let sim = call(json!({"cmd": "polarimeter", "mode": "simulate", "type": "drr", "retardance1_deg": 90, "retardance2_deg": 90, "samples": [{"sample": {"mueller": m}}]}));
    let meas = call(json!({"cmd": "polarimeter", "mode": "measure", "type": "drr", "retardance1_deg": 90, "retardance2_deg": 90, "intensities": sim["data"][0]["intensities"]}));
    let mut worst = 0.0f64;
    for i in 0..4 {
        for j in 0..4 {
            worst = worst.max((meas["mueller"][i][j].as_f64().unwrap_or(f64::NAN) - m[i][j].as_f64().unwrap()).abs());
        }
    }
    rep.add("PMT-3", g, "Dual rotating retarder (quarter-wave plates, 1 : 5, 36 measurements in 5° steps; Azzam 1978): an arbitrary Mueller matrix measured without noise", "Recovered exactly (the 36 × 16 measurement matrix has full rank; 16 equally spaced measurements alias, 25 are the minimum)", "max |ΔM|", 0.0, worst, 1e-12, &format!("κ = {:.3}", sim["design"]["condition_number"].as_f64().unwrap_or(f64::NAN)));
    // PMT-4: calibration of a DRR from air, two polarizers and a retarder
    let truth = json!({"retardance1_deg": 128.4, "retardance2_deg": 125.9, "offset1_deg": 1.3, "offset2_deg": -0.7, "analyzer_deg": 0.4});
    let samples = json!([{"sample": "air"}, {"sample": {"polarizer_deg": 0}}, {"sample": {"polarizer_deg": 45}}, {"sample": {"retarder": {"retardance_deg": 90, "axis_deg": 30}}}]);
    let sim = call(json!({"cmd": "polarimeter", "mode": "simulate", "type": "drr", "system": truth, "samples": samples, "noise": 0.001, "seed": 8, "n": 24}));
    let cal = call(json!({"cmd": "polarimeter", "mode": "calibrate", "type": "drr", "n": 24, "data": sim["data"]}));
    let mut z = 0.0f64;
    let mut txt = String::new();
    for prm in cal["parameters"].as_array().cloned().unwrap_or_default() {
        let n = prm["name"].as_str().unwrap_or("");
        if let Some(t) = truth[n].as_f64() {
            let (v, s) = (prm["value"].as_f64().unwrap_or(f64::NAN), prm["sigma"].as_f64().unwrap_or(f64::NAN));
            z = z.max(((v - t) / s).abs());
            txt.push_str(&format!("{n} {v:.3} ± {s:.3}; "));
        }
    }
    rep.add("PMT-4", g, "Dual-rotating-retarder calibration (24 measurements, noise 0.001) from air, polarizers at 0° and 45° and a quarter-wave plate at 30°: retardances 128.4°/125.9°, offsets 1.3°/−0.7°, analyzer 0.4°", "Every parameter recovered within 4σ", "max |fit − truth|/σ", 0.0, z, 4.0, &txt);
}
