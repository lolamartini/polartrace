//! Population searches in a box, shared by `global_optimize` and `coating_optimize`. Both take a
//! start point x₀ (member 0 of the population), a box [lo, hi] per variable, a seeded mulberry32
//! generator and a function that returns the merits of a list of points (evaluated together: one
//! batch-tracer call, or across the threads). Every draw is made in a fixed order and only from
//! +, −, ×, ÷ (no library cos, log or pow), so the JavaScript port (`web/engine.js`, `popSearch`)
//! follows the same path bit for bit.
//!
//! * `differential_evolution`: Storn & Price, J. Global Optim. 11, 341 (1997), DE/rand/1/bin:
//!   trial a + F(b − c) (F = `mutation` 0.7), binomial crossover `crossover` 0.9 with one
//!   coordinate always crossed; a trial no worse than its parent replaces it.
//! * `gorilla`: the Gorilla Troops Optimizer, Abdollahzadeh, Soleimanian Gharehchopogh & Mirjalili,
//!   Int. J. Intell. Syst. 36, 5887 (2021). Each iteration t of T has an exploration and an
//!   exploitation phase, each one evaluation of the whole troop; a candidate replaces its gorilla
//!   only if strictly better, and the silverback is the best gorilla so far. With
//!   C = (cos 2r + 1)(1 − t/T) and L = C·l, l ∈ [−1, 1]:
//!   - exploration: with probability p (`migration`, 0.03) a uniform point in the box; else with
//!     probability ½ (r − C)·X_r + L·Z∘X_i, Z uniform in [−C, C] per coordinate (X_r a random
//!     gorilla); else X_i − L·(L·(X_i − X_r) + r₃·(X_i − X_r));
//!   - exploitation: when C ≥ w (`follow`, 0.8), following the silverback S,
//!     L·M∘(X_i − S) + X_i with M = |mean of the troop| per coordinate (the paper's
//!     (|mean|^g)^(1/g) with g = 2^L, which is |mean|); else competing for adult females,
//!     S − (S·Q − X_i·Q)∘A with Q = 2r − 1 and A = β·E (β = `beta`, 3), E a standard normal
//!     vector or, with probability ½, one standard normal number for every coordinate.
//!
//!   Here cos is the Taylor series to x³⁰ (exact to rounding on [0, 2]) and a standard normal
//!   number is the sum of twelve uniforms minus six (Irwin–Hall), so both engines draw the same
//!   numbers. Points are clamped to the box.
//! * `particle_swarm`: Kennedy & Eberhart, Proc. IEEE ICNN (1995), with Clerc & Kennedy's
//!   constriction, IEEE Trans. Evol. Comput. 6, 58 (2002): v ← χ(v + c·r₁(p − x) + c·r₂(g − x)),
//!   χ = `inertia` 0.7298, c = `attraction` 1.49618, p each particle's best, g the swarm's; speeds
//!   start uniform in ±¼ of the box and are capped at half of it; a particle stopped by a wall
//!   loses that component of its speed.
//! * `cma_es`: covariance matrix adaptation, Hansen & Ostermeier, Evol. Comput. 9, 159 (2001), with
//!   the constants of Hansen's tutorial (arXiv:1604.00772): in box units, mean at x₀, step
//!   σ = `sigma` 0.3, λ = `population` samples m + σ·B·D·z per generation, weighted recombination of
//!   the best μ = λ/2 (weights ln(μ + ½) − ln i), cumulative step-size adaptation and rank-one plus
//!   rank-μ covariance updates. A sample outside the box is clamped, and the clamped point is
//!   the one used in the update. C = B·D²·Bᵀ by cyclic Jacobi rotations.
//! * `basin_hopping`: Wales & Doye, J. Phys. Chem. A 101, 5111 (1997). Each of the `generations`
//!   hops displaces the current point by up to `step` (0.1 of the box) per coordinate, descends
//!   (BFGS with forward-difference gradients, step 1e-5 of the box; `local_steps` 10, each step a batch of n + 1 gradient points
//!   and 8 line-search points), and accepts the new minimum by the Metropolis rule at
//!   `temperature` 0.1 of the current merit.
//! * `simulated_annealing`: Kirkpatrick, Gelatt & Vecchi, Science 220, 671 (1983); `population`
//!   independent chains (chain 0 starts at x₀) each propose a move of up to `step` (0.1 of the
//!   box) per coordinate and accept it by the Metropolis rule; the temperature falls geometrically
//!   from `temperature` (0.1 of the start merit) to a thousandth of it, and the step with it.
//!
//! The exponentials and logarithms are series in the same operations in both engines
//! ([`exp_neg`], [`ln_series`]).
use crate::tolerance::Rng;
use serde_json::{json, Value};

/// The best point of a search, its merit, and how the search went.
pub(crate) struct Found {
    pub x: Vec<f64>,
    pub merit: f64,
    /// Population size, iterations, evaluations, and the best merit after each iteration (and at the start).
    pub population: usize,
    pub generations: usize,
    pub evaluations: usize,
    pub curve: Vec<f64>,
}

impl Found {
    pub fn report(&self, strategy: &str) -> Value {
        json!({"strategy": strategy, "population": self.population, "generations": self.generations, "evaluations": self.evaluations, "best_merit": self.curve, "best_member_merit": self.merit})
    }
}

pub(crate) const STRATEGIES: [&str; 6] = ["differential_evolution", "gorilla", "particle_swarm", "cma_es", "basin_hopping", "simulated_annealing"];

/// exp x for x ≤ 0: x = k·ln 2 + r with |r| ≤ ½ ln 2, a Taylor series of e^r to r²⁰, then halved
/// k times (exact); the same operations in both engines.
pub(crate) fn exp_neg(x: f64) -> f64 {
    if x.is_nan() || x < -745.0 {
        return 0.0;
    }
    if x >= 0.0 {
        return 1.0;
    }
    let k = (-x / std::f64::consts::LN_2 + 0.5).floor();
    let r = x + k * std::f64::consts::LN_2;
    let (mut s, mut t) = (1.0, 1.0);
    for i in 1..=20 {
        t = t * r / i as f64;
        s += t;
    }
    for _ in 0..k as i64 {
        s *= 0.5;
    }
    s
}

/// ln x for x > 0: x = m·2ᵏ with m in [¾, 3⁄2), then 2·atanh((m − 1)/(m + 1)) by its series.
pub(crate) fn ln_series(x: f64) -> f64 {
    if !(x > 0.0) || !x.is_finite() {
        return f64::NAN;
    }
    let (mut m, mut k) = (x, 0i32);
    while m >= 1.5 {
        m *= 0.5;
        k += 1;
    }
    while m < 0.75 {
        m *= 2.0;
        k -= 1;
    }
    let z = (m - 1.0) / (m + 1.0);
    let z2 = z * z;
    let (mut s, mut t) = (0.0, z);
    for i in 0..30 {
        s += t / (2 * i + 1) as f64;
        t *= z2;
    }
    2.0 * s + k as f64 * std::f64::consts::LN_2
}

/// Eigen-decomposition of a symmetric matrix by cyclic Jacobi rotations: (eigenvalues, the
/// eigenvectors as the columns of B). At most 50 sweeps, until the off-diagonal part is
/// negligible.
pub(crate) fn jacobi_eigen(a: &[Vec<f64>]) -> (Vec<f64>, Vec<Vec<f64>>) {
    let n = a.len();
    let mut a: Vec<Vec<f64>> = a.to_vec();
    let mut v: Vec<Vec<f64>> = (0..n).map(|i| (0..n).map(|j| if i == j { 1.0 } else { 0.0 }).collect()).collect();
    for _ in 0..50 {
        let mut off = 0.0;
        let mut diag = 0.0;
        for i in 0..n {
            diag += a[i][i] * a[i][i];
            for j in i + 1..n {
                off += a[i][j] * a[i][j];
            }
        }
        if !(off > 1e-30 * diag) {
            break;
        }
        for p in 0..n {
            for q in p + 1..n {
                if a[p][q] == 0.0 {
                    continue;
                }
                let theta = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
                let t = (if theta >= 0.0 { 1.0 } else { -1.0 }) / (theta.abs() + (theta * theta + 1.0).sqrt());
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
                for row in v.iter_mut() {
                    let (vkp, vkq) = (row[p], row[q]);
                    row[p] = c * vkp - s * vkq;
                    row[q] = s * vkp + c * vkq;
                }
            }
        }
    }
    ((0..n).map(|i| a[i][i]).collect(), v)
}

/// A merit that sorts: NaN as +∞.
fn sortable(f: f64) -> f64 {
    if f.is_nan() { f64::INFINITY } else { f }
}

/// cos x by its Taylor series to x³⁰, the same operations in both engines (|x| ≤ 2 here).
pub(crate) fn cos_series(x: f64) -> f64 {
    let x2 = x * x;
    let (mut s, mut t) = (1.0, 1.0);
    for k in 1..=15 {
        let k = k as f64;
        t = -t * x2 / ((2.0 * k - 1.0) * (2.0 * k));
        s += t;
    }
    s
}

/// A standard normal number from twelve uniforms (Irwin–Hall).
fn normal(rng: &mut Rng) -> f64 {
    let mut s = 0.0;
    for _ in 0..12 {
        s += rng.next();
    }
    s - 6.0
}

fn int(req: &Value, key: &str) -> Option<usize> {
    req.get(key).and_then(|v| v.as_u64()).map(|x| x as usize)
}

fn num(req: &Value, key: &str, d: f64) -> f64 {
    req.get(key).and_then(|v| v.as_f64()).unwrap_or(d)
}

/// Run `strategy` from `x0` in the box [`lo`, `hi`]; the options are read from `req`: `population`
/// (max(10, 5n), 4–60), `generations` (30, at most 500) and the strategy's own.
pub(crate) fn search(strategy: &str, req: &Value, x0: &[f64], lo: &[f64], hi: &[f64], rng: &mut Rng, mut merits: impl FnMut(&[Vec<f64>]) -> Vec<f64>) -> Found {
    let nv = x0.len();
    let np = int(req, "population").unwrap_or((5 * nv).max(10)).clamp(4, 60);
    let gens = int(req, "generations").unwrap_or(30).min(500);
    let boxed = |x: &mut Vec<f64>| {
        for j in 0..nv {
            x[j] = x[j].max(lo[j]).min(hi[j]);
        }
    };
    match strategy {
        "cma_es" => return cma_es(req, x0, lo, hi, np, gens, rng, merits),
        "basin_hopping" => return basin_hopping(req, x0, lo, hi, gens, rng, merits),
        _ => {}
    }
    let mut pop: Vec<Vec<f64>> = vec![x0.to_vec()];
    for _ in 1..np {
        pop.push((0..nv).map(|j| lo[j] + rng.next() * (hi[j] - lo[j])).collect());
    }
    let mut fit = merits(&pop);
    let mut evaluations = np;
    let best_of = |fit: &[f64]| fit.iter().enumerate().fold((0usize, f64::INFINITY), |b, (i, &f)| if f < b.1 { (i, f) } else { b });
    let mut curve = vec![best_of(&fit).1];
    let index = |rng: &mut Rng| ((rng.next() * np as f64) as usize).min(np - 1);
    let pick = |rng: &mut Rng, not: &[usize]| -> usize {
        loop {
            let k = index(rng);
            if !not.contains(&k) {
                return k;
            }
        }
    };
    if strategy == "particle_swarm" {
        let chi = num(req, "inertia", 0.7298);
        let ca = num(req, "attraction", 1.49618);
        let span: Vec<f64> = (0..nv).map(|j| hi[j] - lo[j]).collect();
        let mut vel: Vec<Vec<f64>> = (0..np).map(|_| (0..nv).map(|j| (rng.next() - 0.5) * 0.5 * span[j]).collect()).collect();
        let mut best = pop.clone();
        let mut bfit = fit.clone();
        for _ in 0..gens {
            let (ig, _) = best_of(&bfit);
            let g = best[ig].clone();
            let mut moved = Vec::with_capacity(np);
            for i in 0..np {
                let mut x = pop[i].clone();
                for j in 0..nv {
                    let (r1, r2) = (rng.next(), rng.next());
                    let v = chi * (vel[i][j] + ca * r1 * (best[i][j] - x[j]) + ca * r2 * (g[j] - x[j]));
                    let v = v.max(-0.5 * span[j]).min(0.5 * span[j]);
                    let y = x[j] + v;
                    if y < lo[j] || y > hi[j] {
                        x[j] = y.max(lo[j]).min(hi[j]);
                        vel[i][j] = 0.0;
                    } else {
                        x[j] = y;
                        vel[i][j] = v;
                    }
                }
                moved.push(x);
            }
            let fm = merits(&moved);
            evaluations += np;
            for (i, (x, f)) in moved.into_iter().zip(fm).enumerate() {
                if f < bfit[i] {
                    best[i] = x.clone();
                    bfit[i] = f;
                }
                pop[i] = x;
                fit[i] = f;
            }
            curve.push(best_of(&bfit).1);
        }
        let (ib, fb) = best_of(&bfit);
        return Found { x: best[ib].clone(), merit: fb, population: np, generations: gens, evaluations, curve };
    }
    if strategy == "simulated_annealing" {
        let span: Vec<f64> = (0..nv).map(|j| hi[j] - lo[j]).collect();
        let step = num(req, "step", 0.1);
        let f0 = sortable(fit[0]);
        let scale = if f0.is_finite() && f0 > 0.0 { f0 } else { 1.0 };
        let t0 = num(req, "temperature", 0.1) * scale;
        // T falls from t0 to t0/1000 over the generations: by this factor each
        let cool = exp_neg(ln_series(1e-3) / gens.max(1) as f64);
        let mut ratio = 1.0;
        let mut best = pop.clone();
        let mut bfit = fit.clone();
        for _ in 0..gens {
            let (temp, st) = (t0 * ratio, step * ratio);
            let props: Vec<Vec<f64>> = pop.iter().map(|x| (0..nv).map(|j| (x[j] + (2.0 * rng.next() - 1.0) * st * span[j]).max(lo[j]).min(hi[j])).collect()).collect();
            let fp = merits(&props);
            evaluations += np;
            for (i, (x, f)) in props.into_iter().zip(fp).enumerate() {
                let (f, fi) = (sortable(f), sortable(fit[i]));
                let u = rng.next();
                let accept = f <= fi || (temp > 0.0 && f.is_finite() && u < exp_neg(-(f - fi) / temp));
                if accept {
                    if f < bfit[i] {
                        best[i] = x.clone();
                        bfit[i] = f;
                    }
                    pop[i] = x;
                    fit[i] = f;
                }
            }
            ratio *= cool;
            curve.push(best_of(&bfit).1);
        }
        let (ib, fb) = best_of(&bfit);
        return Found { x: best[ib].clone(), merit: fb, population: np, generations: gens, evaluations, curve };
    }
    if strategy == "gorilla" {
        let p = num(req, "migration", 0.03);
        let w = num(req, "follow", 0.8);
        let beta = num(req, "beta", 3.0);
        // replace a gorilla by its candidate when strictly better
        let mut step = |cand: Vec<Vec<f64>>, pop: &mut Vec<Vec<f64>>, fit: &mut Vec<f64>, evaluations: &mut usize| {
            let fc = merits(&cand);
            *evaluations += np;
            for (i, (x, f)) in cand.into_iter().zip(fc).enumerate() {
                if f < fit[i] {
                    pop[i] = x;
                    fit[i] = f;
                }
            }
        };
        for t in 0..gens {
            let c = (cos_series(2.0 * rng.next()) + 1.0) * (1.0 - t as f64 / gens as f64);
            let l = c * (2.0 * rng.next() - 1.0);
            // exploration
            let mut cand = Vec::with_capacity(np);
            for i in 0..np {
                let mut x: Vec<f64> = if rng.next() < p {
                    (0..nv).map(|j| lo[j] + rng.next() * (hi[j] - lo[j])).collect()
                } else if rng.next() >= 0.5 {
                    let r = pick(rng, &[i]);
                    (0..nv).map(|j| {
                        let a = rng.next() - c;
                        let z = c * (2.0 * rng.next() - 1.0);
                        a * pop[r][j] + l * z * pop[i][j]
                    }).collect()
                } else {
                    let r = pick(rng, &[i]);
                    (0..nv).map(|j| {
                        let d = pop[i][j] - pop[r][j];
                        pop[i][j] - l * (l * d + rng.next() * d)
                    }).collect()
                };
                boxed(&mut x);
                cand.push(x);
            }
            step(cand, &mut pop, &mut fit, &mut evaluations);
            // exploitation, around the silverback
            let s = pop[best_of(&fit).0].clone();
            let mut cand = Vec::with_capacity(np);
            if c >= w {
                let m: Vec<f64> = (0..nv).map(|j| (pop.iter().map(|x| x[j]).sum::<f64>() / np as f64).abs()).collect();
                for x in &pop {
                    let mut y: Vec<f64> = (0..nv).map(|j| l * m[j] * (x[j] - s[j]) + x[j]).collect();
                    boxed(&mut y);
                    cand.push(y);
                }
            } else {
                for x in &pop {
                    let q = 2.0 * rng.next() - 1.0;
                    let e: Vec<f64> = if rng.next() >= 0.5 {
                        (0..nv).map(|_| normal(rng)).collect()
                    } else {
                        vec![normal(rng); nv]
                    };
                    let mut y: Vec<f64> = (0..nv).map(|j| s[j] - (s[j] * q - x[j] * q) * (beta * e[j])).collect();
                    boxed(&mut y);
                    cand.push(y);
                }
            }
            step(cand, &mut pop, &mut fit, &mut evaluations);
            curve.push(best_of(&fit).1);
        }
    } else {
        let fmut = num(req, "mutation", 0.7);
        let cr = num(req, "crossover", 0.9);
        for _ in 0..gens {
            let mut trials = Vec::with_capacity(np);
            for i in 0..np {
                let a = pick(rng, &[i]);
                let b = pick(rng, &[i, a]);
                let c = pick(rng, &[i, a, b]);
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
            let ft = merits(&trials);
            evaluations += np;
            for (i, (t, f)) in trials.into_iter().zip(ft).enumerate() {
                if f <= fit[i] {
                    pop[i] = t;
                    fit[i] = f;
                }
            }
            curve.push(best_of(&fit).1);
        }
    }
    let (ib, fb) = best_of(&fit);
    Found { x: pop[ib].clone(), merit: fb, population: np, generations: gens, evaluations, curve }
}

/// CMA-ES in box units, restarted with twice the population when it has converged (IPOP; see the
/// module documentation).
#[allow(clippy::too_many_arguments)]
fn cma_es(req: &Value, x0: &[f64], lo: &[f64], hi: &[f64], lambda0: usize, gens: usize, rng: &mut Rng, mut merits: impl FnMut(&[Vec<f64>]) -> Vec<f64>) -> Found {
    let n = x0.len();
    let nf = n as f64;
    let span: Vec<f64> = (0..n).map(|j| hi[j] - lo[j]).collect();
    let to_box = |y: &[f64]| -> Vec<f64> { (0..n).map(|j| lo[j] + y[j] * span[j]).collect() };
    let sigma0 = num(req, "sigma", 0.3);
    let identity: Vec<Vec<f64>> = (0..n).map(|i| (0..n).map(|j| if i == j { 1.0 } else { 0.0 }).collect()).collect();
    let f0 = merits(&[x0.to_vec()])[0];
    let mut evaluations = 1;
    let (mut bx, mut bf) = (x0.to_vec(), sortable(f0));
    let mut curve = vec![bf];
    let mut mean: Vec<f64> = (0..n).map(|j| if span[j] > 0.0 { (x0[j] - lo[j]) / span[j] } else { 0.0 }).collect();
    let mut lambda = lambda0;
    let mut g = 0usize;
    while g < gens {
        let mu = (lambda / 2).max(1);
        let raw: Vec<f64> = (1..=mu).map(|i| ln_series(mu as f64 + 0.5) - ln_series(i as f64)).collect();
        let wsum: f64 = raw.iter().sum();
        let w: Vec<f64> = raw.iter().map(|x| x / wsum).collect();
        let mueff = 1.0 / w.iter().map(|x| x * x).sum::<f64>();
        let cc = (4.0 + mueff / nf) / (nf + 4.0 + 2.0 * mueff / nf);
        let cs = (mueff + 2.0) / (nf + mueff + 5.0);
        let c1 = 2.0 / ((nf + 1.3) * (nf + 1.3) + mueff);
        let cmu = (1.0 - c1).min(2.0 * (mueff - 2.0 + 1.0 / mueff) / ((nf + 2.0) * (nf + 2.0) + mueff));
        let damps = 1.0 + 2.0 * (((mueff - 1.0) / (nf + 1.0)).sqrt() - 1.0).max(0.0) + cs;
        let chin = nf.sqrt() * (1.0 - 1.0 / (4.0 * nf) + 1.0 / (21.0 * nf * nf));
        let mut sigma = sigma0;
        let mut cmat = identity.clone();
        let (mut pc, mut ps) = (vec![0.0; n], vec![0.0; n]);
        let (mut dvals, mut bvec) = (vec![1.0; n], identity.clone());
        let mut decay = 1.0; // (1 − c_s)^(2·generations of this run)
        let mut run_best: Vec<f64> = vec![]; // the best of each generation of this run
        let window = 10 + (30 * n).div_ceil(lambda);
        while g < gens {
            g += 1;
            // λ samples y = B·D·z, clamped to the box
            let mut ys: Vec<Vec<f64>> = Vec::with_capacity(lambda);
            let mut pts: Vec<Vec<f64>> = Vec::with_capacity(lambda);
            for _ in 0..lambda {
                let z: Vec<f64> = (0..n).map(|_| normal(rng)).collect();
                let dz: Vec<f64> = (0..n).map(|k| dvals[k] * z[k]).collect();
                let mut y: Vec<f64> = (0..n).map(|i| (0..n).map(|k| bvec[i][k] * dz[k]).sum()).collect();
                let x: Vec<f64> = (0..n).map(|j| (mean[j] + sigma * y[j]).clamp(0.0, 1.0)).collect();
                for j in 0..n {
                    y[j] = (x[j] - mean[j]) / sigma;
                }
                pts.push(to_box(&x));
                ys.push(y);
            }
            let fs: Vec<f64> = merits(&pts).into_iter().map(sortable).collect();
            evaluations += lambda;
            let mut order: Vec<usize> = (0..lambda).collect();
            order.sort_by(|&a, &b| fs[a].partial_cmp(&fs[b]).unwrap().then(a.cmp(&b)));
            if fs[order[0]] < bf {
                bf = fs[order[0]];
                bx = pts[order[0]].clone();
            }
            curve.push(bf);
            run_best.push(fs[order[0]]);
            // recombination
            let yw: Vec<f64> = (0..n).map(|j| (0..mu).map(|k| w[k] * ys[order[k]][j]).sum()).collect();
            for j in 0..n {
                mean[j] += sigma * yw[j];
            }
            // C^(-1/2)·yw = B·D⁻¹·Bᵀ·yw
            let bt: Vec<f64> = (0..n).map(|k| (0..n).map(|i| bvec[i][k] * yw[i]).sum::<f64>() / dvals[k]).collect();
            let cinv: Vec<f64> = (0..n).map(|i| (0..n).map(|k| bvec[i][k] * bt[k]).sum()).collect();
            let a = (cs * (2.0 - cs) * mueff).sqrt();
            for j in 0..n {
                ps[j] = (1.0 - cs) * ps[j] + a * cinv[j];
            }
            let psn = ps.iter().map(|x| x * x).sum::<f64>().sqrt();
            decay *= (1.0 - cs) * (1.0 - cs);
            let hsig = psn / (1.0 - decay).sqrt() / chin < 1.4 + 2.0 / (nf + 1.0);
            let b = (cc * (2.0 - cc) * mueff).sqrt();
            for j in 0..n {
                pc[j] = (1.0 - cc) * pc[j] + if hsig { b * yw[j] } else { 0.0 };
            }
            let dh = if hsig { 0.0 } else { cc * (2.0 - cc) };
            for i in 0..n {
                for j in 0..n {
                    let rmu: f64 = (0..mu).map(|k| w[k] * ys[order[k]][i] * ys[order[k]][j]).sum();
                    cmat[i][j] = (1.0 - c1 - cmu) * cmat[i][j] + c1 * (pc[i] * pc[j] + dh * cmat[i][j]) + cmu * rmu;
                }
            }
            // σ ← σ·exp((c_s/d_σ)(|p_σ|/E|N(0,I)| − 1)), at most the box
            let e = (cs / damps) * (psn / chin - 1.0);
            sigma *= if e <= 0.0 { exp_neg(e) } else { 1.0 / exp_neg(-e) };
            sigma = sigma.min(1.0);
            let (vals, vecs) = jacobi_eigen(&cmat);
            dvals = vals.iter().map(|v| v.max(1e-20).sqrt()).collect();
            bvec = vecs;
            // converged: the samples spread less than 1e-12 of the box, or the best of a generation
            // has stayed within 1e-12 (relative) over the last 10 + ⌈30n/λ⌉ generations (Hansen's
            // TolX and TolHistFun): restart
            let stalled = run_best.len() >= window && {
                let last = &run_best[run_best.len() - window..];
                let (a, b) = last.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), &v| (a.min(v), b.max(v)));
                b - a <= 1e-12 * a.abs().max(1e-300)
            };
            if stalled || sigma * dvals.iter().fold(0.0f64, |a, &b| a.max(b)) < 1e-12 {
                break;
            }
        }
        // a restart from a uniform point with twice the population
        mean = (0..n).map(|_| rng.next()).collect();
        lambda = (2 * lambda).min(16 * lambda0);
    }
    Found { x: bx, merit: bf, population: lambda0, generations: gens, evaluations, curve }
}

/// Basin hopping with a BFGS descent from difference gradients (see the module documentation).
fn basin_hopping(req: &Value, x0: &[f64], lo: &[f64], hi: &[f64], gens: usize, rng: &mut Rng, mut merits: impl FnMut(&[Vec<f64>]) -> Vec<f64>) -> Found {
    let n = x0.len();
    let span: Vec<f64> = (0..n).map(|j| hi[j] - lo[j]).collect();
    let step = num(req, "step", 0.1);
    let tfac = num(req, "temperature", 0.1);
    let local_steps = int(req, "local_steps").unwrap_or(10).min(100);
    let mut evaluations = 0usize;
    let clamp = |x: &mut Vec<f64>| {
        for j in 0..n {
            x[j] = x[j].max(lo[j]).min(hi[j]);
        }
    };
    // BFGS in box units from x (merit f): each step one batch of n gradient points and one of 8 steps
    let descend = |x: Vec<f64>, f: f64, evaluations: &mut usize, merits: &mut dyn FnMut(&[Vec<f64>]) -> Vec<f64>| -> (Vec<f64>, f64) {
        let (mut x, mut f) = (x, f);
        let mut hinv: Vec<Vec<f64>> = (0..n).map(|i| (0..n).map(|j| if i == j { 1.0 } else { 0.0 }).collect()).collect();
        let h = 1e-5;
        let grad = |x: &[f64], f: f64, evaluations: &mut usize, merits: &mut dyn FnMut(&[Vec<f64>]) -> Vec<f64>| -> Vec<f64> {
            let pts: Vec<Vec<f64>> = (0..n).map(|j| {
                let mut y = x.to_vec();
                let dj = h * span[j];
                y[j] = if y[j] + dj > hi[j] { y[j] - dj } else { y[j] + dj };
                y
            }).collect();
            let fs = merits(&pts);
            *evaluations += n;
            // per box unit; 0 where it cannot be formed (a flat box side, an infinite merit)
            (0..n).map(|j| {
                let g = (sortable(fs[j]) - f) / ((pts[j][j] - x[j]) / span[j]);
                if g.is_finite() { g } else { 0.0 }
            }).collect()
        };
        let mut g = grad(&x, f, evaluations, merits);
        for _ in 0..local_steps {
            let d: Vec<f64> = (0..n).map(|i| -(0..n).map(|k| hinv[i][k] * g[k]).sum::<f64>()).collect();
            let dn = d.iter().map(|v| v * v).sum::<f64>().sqrt();
            if !(dn > 0.0) {
                break;
            }
            // at most a tenth of the box per step
            let a0 = if dn > 0.1 { 0.1 / dn } else { 1.0 };
            let alphas: Vec<f64> = (0..8).map(|k| a0 / (1u32 << k) as f64).collect();
            let tries: Vec<Vec<f64>> = alphas.iter().map(|a| {
                let mut y: Vec<f64> = (0..n).map(|j| x[j] + a * d[j] * span[j]).collect();
                clamp(&mut y);
                y
            }).collect();
            let ft: Vec<f64> = merits(&tries).into_iter().map(sortable).collect();
            *evaluations += 8;
            let (kb, fb) = ft.iter().enumerate().fold((0usize, f64::INFINITY), |b, (i, &v)| if v < b.1 { (i, v) } else { b });
            if !(fb < f) {
                break;
            }
            let xn = tries[kb].clone();
            let gn = grad(&xn, fb, evaluations, merits);
            let sv: Vec<f64> = (0..n).map(|j| if span[j] > 0.0 { (xn[j] - x[j]) / span[j] } else { 0.0 }).collect();
            let yv: Vec<f64> = (0..n).map(|j| gn[j] - g[j]).collect();
            let sy: f64 = (0..n).map(|j| sv[j] * yv[j]).sum();
            if sy > 1e-300 {
                // H ← (I − ρsyᵀ)H(I − ρysᵀ) + ρssᵀ
                let rho = 1.0 / sy;
                let hy: Vec<f64> = (0..n).map(|i| (0..n).map(|k| hinv[i][k] * yv[k]).sum()).collect();
                let yhy: f64 = (0..n).map(|i| yv[i] * hy[i]).sum();
                for i in 0..n {
                    for j in 0..n {
                        hinv[i][j] += -rho * (hy[i] * sv[j] + sv[i] * hy[j]) + (rho * rho * yhy + rho) * sv[i] * sv[j];
                    }
                }
            }
            let gain = f - fb;
            x = xn;
            f = fb;
            g = gn;
            if gain <= 1e-12 * f.abs() {
                break;
            }
        }
        (x, f)
    };
    let f0 = sortable(merits(&[x0.to_vec()])[0]);
    evaluations += 1;
    let (mut xc, mut fc) = descend(x0.to_vec(), f0, &mut evaluations, &mut merits);
    let (mut bx, mut bf) = (xc.clone(), fc);
    let mut curve = vec![f0.min(bf)];
    if f0 < bf {
        bx = x0.to_vec();
        bf = f0;
    }
    for _ in 0..gens {
        let mut y: Vec<f64> = (0..n).map(|j| xc[j] + (2.0 * rng.next() - 1.0) * step * span[j]).collect();
        clamp(&mut y);
        let fy = sortable(merits(std::slice::from_ref(&y))[0]);
        evaluations += 1;
        let (xn, fnew) = descend(y, fy, &mut evaluations, &mut merits);
        let temp = tfac * if fc.is_finite() && fc > 0.0 { fc } else { 1.0 };
        let u = rng.next();
        if fnew <= fc || (fnew.is_finite() && temp > 0.0 && u < exp_neg(-(fnew - fc) / temp)) {
            xc = xn;
            fc = fnew;
        }
        if fc < bf {
            bf = fc;
            bx = xc.clone();
        }
        curve.push(bf);
    }
    Found { x: bx, merit: bf, population: 1, generations: gens, evaluations, curve }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cos_series_is_cos() {
        for k in 0..=200 {
            let x = k as f64 * 0.01;
            assert!((cos_series(x) - x.cos()).abs() < 4e-16, "{x}");
        }
    }

    /// Both strategies find the global minimum of the Rastrigin function in two variables (many
    /// local minima), where the start is in a wrong basin.
    #[test]
    fn strategies_find_the_rastrigin_minimum() {
        let f = |x: &[f64]| x.iter().map(|v| v * v - 10.0 * (2.0 * std::f64::consts::PI * v).cos() + 10.0).sum::<f64>();
        for s in STRATEGIES {
            let req = json!({"population": 30, "generations": 120});
            let mut rng = Rng(3);
            let got = search(s, &req, &[3.1, -2.2], &[-5.12, -5.12], &[5.12, 5.12], &mut rng, |xs| xs.iter().map(|x| f(x)).collect());
            assert!(got.merit < 1e-2, "{s}: {} at {:?}", got.merit, got.x);
            if s == "gorilla" || s == "differential_evolution" {
                assert_eq!(got.evaluations, 30 + 120 * if s == "gorilla" { 60 } else { 30 });
            }
        }
    }

    #[test]
    fn series_are_exp_and_ln() {
        for k in 0..=400 {
            let x = -(k as f64) * 0.25;
            assert!((exp_neg(x) - x.exp()).abs() <= 1e-13 * x.exp() + 1e-300, "exp {x}");
        }
        for k in 1..=400 {
            let x = k as f64 * 0.37;
            assert!((ln_series(x) - x.ln()).abs() < 1e-15 * (1.0 + x.ln().abs()), "ln {x}");
        }
    }

    #[test]
    fn jacobi_diagonalizes() {
        let a = vec![vec![4.0, 1.0, -2.0, 0.5], vec![1.0, 3.0, 0.0, 1.0], vec![-2.0, 0.0, 5.0, 0.3], vec![0.5, 1.0, 0.3, 2.0]];
        let (d, b) = jacobi_eigen(&a);
        for i in 0..4 {
            for j in 0..4 {
                let r: f64 = (0..4).map(|k| b[i][k] * d[k] * b[j][k]).sum();
                assert!((r - a[i][j]).abs() < 1e-12);
            }
        }
    }

    /// Every strategy beats a smooth valley (Rosenbrock, 4 variables) from a poor start.
    #[test]
    fn strategies_descend_rosenbrock() {
        let f = |x: &[f64]| (0..x.len() - 1).map(|i| 100.0 * (x[i + 1] - x[i] * x[i]).powi(2) + (1.0 - x[i]).powi(2)).sum::<f64>();
        let x0 = [-1.2, 1.0, -0.5, 0.8];
        for s in STRATEGIES {
            let req = json!({"population": 24, "generations": 150});
            let mut rng = Rng(5);
            let got = search(s, &req, &x0, &[-2.0; 4], &[2.0; 4], &mut rng, |xs| xs.iter().map(|x| f(x)).collect());
            assert!(got.merit < 0.05 * f(&x0), "{s}: {} at {:?}", got.merit, got.x);
            assert!(got.curve.windows(2).all(|w| w[1] <= w[0]), "{s}: best rose");
        }
    }
}
