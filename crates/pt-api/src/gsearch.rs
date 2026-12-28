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

pub(crate) const STRATEGIES: [&str; 2] = ["differential_evolution", "gorilla"];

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
            assert_eq!(got.evaluations, 30 + 120 * if s == "gorilla" { 60 } else { 30 });
        }
    }
}
