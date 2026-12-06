//! `pol_synth`: polarization synthesis on the Poincaré sphere.
//!
//! A non-depolarizing, non-diattenuating element acts on the normalised Stokes
//! vector s = (s₁, s₂, s₃) as a rotation R ∈ SO(3). With this engine's
//! conventions (`exp[i(kz − ωt)]`, S₃ > 0 for (1, −i)/√2):
//!
//! * a **linear retarder** with fast axis at azimuth θ and retardance δ is
//!   R = Rot(f̂, −δ), f̂ = (cos 2θ, sin 2θ, 0), Jones
//!   J = e^{−iδ/2} û ûᵀ + e^{+iδ/2} v̂ v̂ᵀ with û = (cos θ, sin θ), v̂ ⟂ û;
//! * a **rotator** by ρ is R = Rot(ŝ₃, 2ρ), Jones [[cos ρ, −sin ρ], [sin ρ, cos ρ]];
//! * a sequence in light order 1…n is R = Rₙ⋯R₁ (Jones Jₙ⋯J₁).
//!
//! Rot(â, t) is the right-handed (Rodrigues) rotation, so the Lu–Chipman
//! fast axis of Rot(f̂, −δ) is +f̂ (validation SYN-1 checks both against
//! `jones_to_mueller`).
//!
//! **Modes** (`mode`):
//!
//! * `decompose` — the target operator (`jones`, `mueller`, `retarder` or
//!   `sequence`, optionally `invert`) is reported as an elliptical retarder
//!   (retardance, fast-axis Stokes vector, linear-retarder + rotator form) and
//!   solved for every element *template*: Euler-type sequences of waveplates,
//!   variable retarders and rotators whose free angles make Rₙ⋯R₁ = R_t.
//! * `connect` — every template is solved for R s_in = s_out (from → to).
//! * `achromat` — N plates (retardance at λ₀, zero-order δ ∝ 1/λ, multi-order
//!   or a crystal's Δn(λ)) with free azimuths, fitted so that the stack equals
//!   the target operator over the band (least squares over K wavelengths).
//! * `compensate` — the system's chief-ray Jones matrix (from `jones_pupil` of
//!   the request's design) is cancelled (R_comp R_sys = I), or a `preserve`
//!   state is restored; the residual retardance over the whole pupil is reported.
//! * `geometric_phase` — solid angle Ω and Pancharatnam phase −Ω/2 of the
//!   closed geodesic polygon through the given states.
//! * `tolerance` — Monte Carlo of a fixed `sequence`: each trial perturbs
//!   every axis (rotator rotation) by ε·t_axis and every linear retardance by
//!   (1 + ε·t_ret/100), ε standard normal (Box–Muller) or uniform on [−1, 1],
//!   drawn from mulberry32 seeded by `item_seed(seed, trial)` in element
//!   order (axis, then retardance). Optionally the `adjust` parameters are
//!   re-optimised (LM) to the goal, as on a bench. The error is the angle on
//!   the sphere between the output and the target state (`from`/`to`) or the
//!   rotation angle of R R_tᵀ (operator), worst over `band` when given.
//!   Reported: mean, RMS, nearest-rank percentiles, yield ≤ `spec_deg`, a
//!   histogram, up to 400 output states, and the first-order budget
//!   σ_k = g_k t_k s (s = 1 normal, 1/√3 uniform), g_k = |∂s_out/∂x_k| (state)
//!   or √(½ Σ_probes |∂(R p)/∂x_k|²) (operator, = the rotation-angle
//!   derivative), linear RMS √Σσ_k².
//!
//! **Solver.** Free parameters (degrees) are found by Levenberg–Marquardt
//! (central-difference Jacobian, h = 10⁻⁶°) from deterministic Halton starts;
//! converged solutions (Σr² ≤ 10⁻¹⁸) are reduced to canonical ranges (axes mod
//! 180° — a half-wave plate turned by 90° acts the same at λ₀ but not across
//! a band, so both are kept — rotations mod 180°, free retardances
//! mod 360° inside their bounds) and de-duplicated. The rank of the Jacobian
//! at a solution gives `family_dim`, the dimension of the continuous family it
//! lies on (0: isolated). When no start converges the closest setting is given
//! with its error. Every solution carries its Jones and Mueller matrices, the
//! path of a probe state on the sphere, its length, the sensitivity to axis
//! (°/°) and retardance (° per 1 %) errors and, with `band`, the error across
//! the band for zero-order plates. Rotators are taken as achromatic.
use super::*;
use crate::decompose::lu_chipman;
use pt_core::polarization::jones_to_mueller;

type R3 = [[f64; 3]; 3];
const D2R: f64 = std::f64::consts::PI / 180.0;
const PRIMES: [usize; 12] = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37];

fn ident() -> R3 {
    [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
}
pub(crate) fn rot(a: [f64; 3], t: f64) -> R3 {
    let (s, c) = t.sin_cos();
    let k = 1.0 - c;
    [
        [c + a[0] * a[0] * k, a[0] * a[1] * k - a[2] * s, a[0] * a[2] * k + a[1] * s],
        [a[1] * a[0] * k + a[2] * s, c + a[1] * a[1] * k, a[1] * a[2] * k - a[0] * s],
        [a[2] * a[0] * k - a[1] * s, a[2] * a[1] * k + a[0] * s, c + a[2] * a[2] * k],
    ]
}
fn mul(a: &R3, b: &R3) -> R3 {
    let mut o = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            o[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
        }
    }
    o
}
fn tr(a: &R3) -> R3 {
    [[a[0][0], a[1][0], a[2][0]], [a[0][1], a[1][1], a[2][1]], [a[0][2], a[1][2], a[2][2]]]
}
fn app(a: &R3, v: &[f64; 3]) -> [f64; 3] {
    [a[0][0] * v[0] + a[0][1] * v[1] + a[0][2] * v[2], a[1][0] * v[0] + a[1][1] * v[1] + a[1][2] * v[2], a[2][0] * v[0] + a[2][1] * v[1] + a[2][2] * v[2]]
}
fn dot(a: &[f64; 3], b: &[f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: &[f64; 3], b: &[f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn norm(a: &[f64; 3]) -> f64 {
    dot(a, a).sqrt()
}
/// Angle between two directions (degrees).
fn ang(a: &[f64; 3], b: &[f64; 3]) -> f64 {
    norm(&cross(a, b)).atan2(dot(a, b)) / D2R
}
/// Rotation angle of R (degrees, 0…180).
pub(crate) fn rot_angle(r: &R3) -> f64 {
    let v = [(r[2][1] - r[1][2]) / 2.0, (r[0][2] - r[2][0]) / 2.0, (r[1][0] - r[0][1]) / 2.0];
    norm(&v).atan2((r[0][0] + r[1][1] + r[2][2] - 1.0) / 2.0) / D2R
}
pub(crate) fn sumsq(r: &[f64]) -> f64 {
    let mut s = 0.0;
    for x in r {
        s += x * x;
    }
    s
}

#[derive(Clone)]
pub(crate) struct El {
    pub(crate) kind: u8, // 0 linear retarder, 1 rotator
    pub(crate) ret: f64, // linear: retardance at λ₀ (deg)
    pub(crate) axis: f64, // linear: fast-axis azimuth (deg); rotator: rotation (deg)
}

pub(crate) fn el_rot(e: &El, scale: f64) -> R3 {
    if e.kind == 0 {
        let t = 2.0 * e.axis * D2R;
        rot([t.cos(), t.sin(), 0.0], -e.ret * scale * D2R)
    } else {
        rot([0.0, 0.0, 1.0], 2.0 * e.axis * D2R)
    }
}
/// Rotation by the fraction `t` of the element (for drawing paths).
fn el_rot_part(e: &El, t: f64) -> R3 {
    if e.kind == 0 {
        let a = 2.0 * e.axis * D2R;
        rot([a.cos(), a.sin(), 0.0], -e.ret * t * D2R)
    } else {
        rot([0.0, 0.0, 1.0], 2.0 * e.axis * t * D2R)
    }
}
fn el_axis(e: &El) -> [f64; 3] {
    if e.kind == 0 {
        let a = 2.0 * e.axis * D2R;
        [a.cos(), a.sin(), 0.0]
    } else {
        [0.0, 0.0, 1.0]
    }
}
fn el_turn(e: &El) -> f64 {
    if e.kind == 0 {
        e.ret
    } else {
        2.0 * e.axis
    }
}
fn el_jones(e: &El, scale: f64) -> CM2 {
    if e.kind == 0 {
        let (s, c) = (e.axis * D2R).sin_cos();
        let h = 0.5 * e.ret * scale * D2R;
        let em = C::new(h.cos(), -h.sin());
        let ep = C::new(h.cos(), h.sin());
        let off = (em - ep) * (c * s);
        CM2::new(em * (c * c) + ep * (s * s), off, off, em * (s * s) + ep * (c * c))
    } else {
        let (s, c) = (e.axis * D2R).sin_cos();
        CM2::new(C::new(c, 0.0), C::new(-s, 0.0), C::new(s, 0.0), C::new(c, 0.0))
    }
}

#[derive(Clone)]
pub(crate) struct Slot {
    pub(crate) kind: u8,
    pub(crate) ret: Option<f64>,
    pub(crate) axis: Option<f64>, // linear axis or rotator rotation
    pub(crate) lo: f64,
    pub(crate) hi: f64,
    pub(crate) label: String,
}

fn num_or_free(v: &Value) -> Result<Option<f64>, String> {
    if v.is_null() || v.as_str() == Some("free") {
        return Ok(None);
    }
    v.as_f64().map(Some).ok_or_else(|| format!("expected a number or \"free\", got {v}"))
}

pub(crate) fn parse_slot(v: &Value) -> Result<Slot, String> {
    let lin = |ret: Option<f64>, axis: Option<f64>, label: String| Slot { kind: 0, ret, axis, lo: 0.0, hi: 360.0, label };
    if let Some(s) = v.as_str() {
        let u = s.trim();
        let up = u.to_ascii_uppercase();
        return Ok(match up.as_str() {
            "QWP" => lin(Some(90.0), None, "QWP".into()),
            "HWP" => lin(Some(180.0), None, "HWP".into()),
            "RETARDER" => lin(None, None, "retarder".into()),
            "ROTATOR" => Slot { kind: 1, ret: None, axis: None, lo: 0.0, hi: 180.0, label: "rotator".into() },
            "LCVR0" => lin(None, Some(0.0), "LCVR@0°".into()),
            "LCVR45" => lin(None, Some(45.0), "LCVR@45°".into()),
            "LCVR90" => lin(None, Some(90.0), "LCVR@90°".into()),
            _ => {
                if let Some(x) = up.strip_prefix("LCVR@") {
                    let a: f64 = x.trim_end_matches('°').parse().map_err(|_| format!("bad element \"{s}\""))?;
                    lin(None, Some(a), format!("LCVR@{a}°"))
                } else if let Some(x) = up.strip_prefix("PLATE:") {
                    let d: f64 = x.trim_end_matches('°').parse().map_err(|_| format!("bad element \"{s}\""))?;
                    lin(Some(d), None, format!("{d}° plate"))
                } else {
                    return Err(format!("unknown element \"{s}\" (QWP, HWP, plate:δ, LCVR0, LCVR45, LCVR@θ, retarder, rotator)"));
                }
            }
        });
    }
    let t = v["type"].as_str().unwrap_or("linear");
    if t == "rotator" {
        return Ok(Slot { kind: 1, ret: None, axis: num_or_free(&v["rotation_deg"])?, lo: 0.0, hi: 180.0, label: v["label"].as_str().unwrap_or("rotator").to_string() });
    }
    if t != "linear" {
        return Err(format!("unknown element type \"{t}\" (linear or rotator)"));
    }
    let ret = num_or_free(&v["retardance_deg"])?;
    let axis = num_or_free(&v["axis_deg"])?;
    let lo = v["min_deg"].as_f64().unwrap_or(0.0);
    let hi = v["max_deg"].as_f64().unwrap_or(lo + 360.0);
    if hi <= lo {
        return Err("element max_deg must exceed min_deg".into());
    }
    let label = match v["label"].as_str() {
        Some(l) => l.to_string(),
        None => match (ret, axis) {
            (Some(d), None) => format!("{d}° plate"),
            (None, Some(a)) => format!("variable retarder @{a}°"),
            (None, None) => "retarder".into(),
            (Some(d), Some(a)) => format!("{d}° plate @{a}°"),
        },
    };
    Ok(Slot { kind: 0, ret, axis, lo, hi, label })
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum PK {
    Ret,
    Axis,
    Rot,
}
pub(crate) struct Par {
    pub(crate) slot: usize,
    pub(crate) kind: PK,
    pub(crate) lo: f64,
    pub(crate) hi: f64,
    pub(crate) period: f64,
}

pub(crate) fn params(slots: &[Slot]) -> Vec<Par> {
    let mut ps = vec![];
    for (i, s) in slots.iter().enumerate() {
        if s.kind == 0 {
            if s.ret.is_none() {
                ps.push(Par { slot: i, kind: PK::Ret, lo: s.lo, hi: s.hi, period: 360.0 });
            }
            if s.axis.is_none() {
                ps.push(Par { slot: i, kind: PK::Axis, lo: 0.0, hi: 180.0, period: 180.0 });
            }
        } else if s.axis.is_none() {
            ps.push(Par { slot: i, kind: PK::Rot, lo: 0.0, hi: 180.0, period: 180.0 });
        }
    }
    ps
}

pub(crate) fn build(slots: &[Slot], ps: &[Par], x: &[f64]) -> Vec<El> {
    let mut els: Vec<El> = slots.iter().map(|s| El { kind: s.kind, ret: s.ret.unwrap_or(0.0), axis: s.axis.unwrap_or(0.0) }).collect();
    for (p, v) in ps.iter().zip(x) {
        match p.kind {
            PK::Ret => els[p.slot].ret = *v,
            _ => els[p.slot].axis = *v,
        }
    }
    els
}

/// Light-order product Rₙ⋯R₁ with linear retardances scaled by `scale` and
/// multi-order plates carrying `order` × 360°.
pub(crate) fn seq_rot(els: &[El], scale: f64, order: f64) -> R3 {
    let mut r = ident();
    for e in els {
        let mut e2 = e.clone();
        if e.kind == 0 {
            e2.ret = e.ret + 360.0 * order;
        }
        r = mul(&el_rot(&e2, scale), &r);
    }
    r
}

enum Goal {
    Op(R3),
    State([f64; 3], [f64; 3]),
    Achro(R3, Vec<f64>, f64),
}

fn residual(goal: &Goal, els: &[El]) -> Vec<f64> {
    match goal {
        Goal::Op(t) => {
            let r = seq_rot(els, 1.0, 0.0);
            let mut o = Vec::with_capacity(9);
            for i in 0..3 {
                for j in 0..3 {
                    o.push(r[i][j] - t[i][j]);
                }
            }
            o
        }
        Goal::State(a, b) => {
            let s = app(&seq_rot(els, 1.0, 0.0), a);
            vec![s[0] - b[0], s[1] - b[1], s[2] - b[2]]
        }
        Goal::Achro(t, scales, order) => {
            let mut o = Vec::with_capacity(9 * scales.len());
            for &sc in scales {
                let r = seq_rot(els, sc, *order);
                for i in 0..3 {
                    for j in 0..3 {
                        o.push(r[i][j] - t[i][j]);
                    }
                }
            }
            o
        }
    }
}

pub(crate) fn solve_lin(mut a: Vec<Vec<f64>>, mut b: Vec<f64>) -> Option<Vec<f64>> {
    let n = b.len();
    for col in 0..n {
        let mut piv = col;
        for row in col + 1..n {
            if a[row][col].abs() > a[piv][col].abs() {
                piv = row;
            }
        }
        if a[piv][col].abs() < 1e-300 {
            return None;
        }
        a.swap(col, piv);
        b.swap(col, piv);
        for row in col + 1..n {
            let f = a[row][col] / a[col][col];
            for k in col..n {
                a[row][k] -= f * a[col][k];
            }
            b[row] -= f * b[col];
        }
    }
    let mut x = vec![0.0; n];
    for row in (0..n).rev() {
        let mut s = b[row];
        for k in row + 1..n {
            s -= a[row][k] * x[k];
        }
        x[row] = s / a[row][row];
    }
    Some(x)
}

pub(crate) fn jacobian(res: &dyn Fn(&[f64]) -> Vec<f64>, x: &[f64], m: usize) -> Vec<Vec<f64>> {
    let n = x.len();
    let h = 1e-6;
    let mut jac = vec![vec![0.0; n]; m];
    for k in 0..n {
        let mut xp = x.to_vec();
        xp[k] += h;
        let mut xm = x.to_vec();
        xm[k] -= h;
        let rp = res(&xp);
        let rm = res(&xm);
        for i in 0..m {
            jac[i][k] = (rp[i] - rm[i]) / (2.0 * h);
        }
    }
    jac
}

pub(crate) fn lm(res: &dyn Fn(&[f64]) -> Vec<f64>, x0: Vec<f64>, iters: usize) -> (Vec<f64>, f64) {
    let n = x0.len();
    let mut x = x0;
    let mut r = res(&x);
    let mut cost = sumsq(&r);
    let mut lam = 1e-3;
    for _ in 0..iters {
        if cost < 1e-30 {
            break;
        }
        let m = r.len();
        let jac = jacobian(res, &x, m);
        let mut a = vec![vec![0.0; n]; n];
        let mut g = vec![0.0; n];
        for i in 0..n {
            for j in 0..n {
                let mut s = 0.0;
                for q in 0..m {
                    s += jac[q][i] * jac[q][j];
                }
                a[i][j] = s;
            }
            let mut s = 0.0;
            for q in 0..m {
                s += jac[q][i] * r[q];
            }
            g[i] = s;
        }
        let mut improved = false;
        while lam < 1e12 {
            let mut b = a.clone();
            for i in 0..n {
                b[i][i] += lam * a[i][i] + 1e-15;
            }
            let rhs: Vec<f64> = g.iter().map(|v| -v).collect();
            if let Some(d) = solve_lin(b, rhs) {
                let xn: Vec<f64> = (0..n).map(|i| x[i] + d[i]).collect();
                let rn = res(&xn);
                let cn = sumsq(&rn);
                if cn < cost {
                    x = xn;
                    r = rn;
                    cost = cn;
                    lam = (lam / 3.0).max(1e-12);
                    improved = true;
                    break;
                }
            }
            lam *= 4.0;
        }
        if !improved {
            break;
        }
    }
    (x, cost)
}

/// Order by key, treating keys within 1e-9 (relative) as equal and then
/// ordering by the parameters (lexicographic, 1e-6° apart), so near-ties are
/// broken the same way in every engine.
fn cmp_key(ka: f64, xa: &[f64], kb: f64, xb: &[f64]) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    if (ka - kb).abs() > 1e-9 * ka.abs().max(kb.abs()).max(1.0) {
        return if ka < kb { Less } else { Greater };
    }
    for i in 0..xa.len().min(xb.len()) {
        if (xa[i] - xb[i]).abs() > 1e-6 {
            return if xa[i] < xb[i] { Less } else { Greater };
        }
    }
    Equal
}

/// Newton polish of Σr² for problems whose minimum is not zero (closest
/// settings, achromats), where Gauss–Newton converges slowly: gradient 2Jᵀr
/// from the residual Jacobian, Hessian by central differences of the gradient.
/// A step is kept while it lowers the gradient without raising the cost.
fn polish(res: &dyn Fn(&[f64]) -> Vec<f64>, x0: Vec<f64>) -> (Vec<f64>, f64) {
    let n = x0.len();
    let grad = |x: &[f64]| -> Vec<f64> {
        let r = res(x);
        let jac = jacobian(res, x, r.len());
        (0..n).map(|k| {
            let mut s = 0.0;
            for q in 0..r.len() {
                s += 2.0 * jac[q][k] * r[q];
            }
            s
        }).collect()
    };
    let mut x = x0;
    let mut cost = sumsq(&res(&x));
    if n == 0 {
        return (x, cost);
    }
    let mut g = grad(&x);
    for _ in 0..20 {
        let h = 1e-4;
        let mut hm = vec![vec![0.0; n]; n];
        for k in 0..n {
            let mut xp = x.clone();
            xp[k] += h;
            let mut xm = x.clone();
            xm[k] -= h;
            let gp = grad(&xp);
            let gm = grad(&xm);
            for i in 0..n {
                hm[i][k] = (gp[i] - gm[i]) / (2.0 * h);
            }
        }
        for i in 0..n {
            for k in 0..i {
                let a = 0.5 * (hm[i][k] + hm[k][i]);
                hm[i][k] = a;
                hm[k][i] = a;
            }
        }
        let rhs: Vec<f64> = g.iter().map(|v| -v).collect();
        let d = match solve_lin(hm, rhs) {
            Some(d) => d,
            None => break,
        };
        let xn: Vec<f64> = (0..n).map(|i| x[i] + d[i]).collect();
        let cn = sumsq(&res(&xn));
        let gn = grad(&xn);
        if !(cn <= cost * (1.0 + 1e-14) + 1e-300) || !(sumsq(&gn) < sumsq(&g)) {
            break;
        }
        let step = sumsq(&d).sqrt();
        x = xn;
        cost = cn;
        g = gn;
        if step < 1e-10 {
            break;
        }
    }
    (x, cost)
}

pub(crate) fn halton(mut i: usize, b: usize) -> f64 {
    let mut f = 1.0;
    let mut r = 0.0;
    while i > 0 {
        f /= b as f64;
        r += f * (i % b) as f64;
        i /= b;
    }
    r
}

pub(crate) fn wrap(v: f64, p: f64) -> f64 {
    let mut w = v % p;
    if w < 0.0 {
        w += p;
    }
    if p - w < 1e-9 {
        w = 0.0;
    }
    w
}

/// Canonical parameter values, or None when a free retardance has no
/// equivalent inside its bounds.
fn canon(ps: &[Par], x: &[f64]) -> Option<Vec<f64>> {
    let mut o = Vec::with_capacity(x.len());
    for (p, &v) in ps.iter().zip(x) {
        if p.kind == PK::Ret {
            let w = wrap(v, 360.0);
            let mut pick = None;
            for k in -2..=2 {
                let c = w + 360.0 * k as f64;
                if c >= p.lo - 1e-9 && c <= p.hi + 1e-9 {
                    pick = Some(c);
                    break;
                }
            }
            o.push(pick?);
        } else {
            o.push(wrap(v, p.period));
        }
    }
    Some(o)
}

fn same(ps: &[Par], a: &[f64], b: &[f64], tol: f64) -> bool {
    for i in 0..ps.len() {
        let d = wrap(a[i] - b[i], ps[i].period);
        if d.min(ps[i].period - d) > tol {
            return false;
        }
    }
    true
}

fn rank(jac: &[Vec<f64>], n: usize) -> usize {
    // modified Gram–Schmidt on the columns
    let m = jac.len();
    let mut cols: Vec<Vec<f64>> = (0..n).map(|k| (0..m).map(|i| jac[i][k]).collect()).collect();
    let mut big = 0.0f64;
    for c in &cols {
        big = big.max(sumsq(c).sqrt());
    }
    if big == 0.0 {
        return 0;
    }
    let mut basis: Vec<Vec<f64>> = vec![];
    for c in cols.iter_mut() {
        for q in &basis {
            let mut s = 0.0;
            for i in 0..m {
                s += q[i] * c[i];
            }
            for i in 0..m {
                c[i] -= s * q[i];
            }
        }
        let l = sumsq(c).sqrt();
        if l > 1e-7 * big {
            basis.push(c.iter().map(|v| v / l).collect());
        }
    }
    basis.len()
}

struct Ctx {
    probe: [f64; 3],
    scales: Vec<(f64, f64)>, // (wavelength, retardance scale) for the chromatic check
    order: f64,
}

fn state_err(goal: &Goal, r: &R3) -> f64 {
    match goal {
        Goal::Op(t) | Goal::Achro(t, _, _) => rot_angle(&mul(r, &tr(t))),
        Goal::State(a, b) => ang(&app(r, a), b),
    }
}

fn path_of(els: &[El], start: &[f64; 3], n: usize) -> (Vec<[f64; 3]>, f64) {
    let mut pts = vec![*start];
    let mut cur = *start;
    let mut len = 0.0;
    for e in els {
        let a = el_axis(e);
        let c = dot(&a, &cur).clamp(-1.0, 1.0);
        len += el_turn(e).abs() * (1.0 - c * c).max(0.0).sqrt();
        for k in 1..=n {
            pts.push(app(&el_rot_part(e, k as f64 / n as f64), &cur));
        }
        cur = app(&el_rot(e, 1.0), &cur);
        let l = pts.len();
        pts[l - 1] = cur;
    }
    (pts, len)
}

/// Solid angle (sr) enclosed by the closed polygon `pts` (geodesic edges), fan from pts[0].
fn solid_angle(pts: &[[f64; 3]]) -> f64 {
    let a = pts[0];
    let mut om = 0.0;
    for i in 1..pts.len() - 1 {
        let b = pts[i];
        let c = pts[i + 1];
        let num = dot(&a, &cross(&b, &c));
        let den = 1.0 + dot(&a, &b) + dot(&b, &c) + dot(&c, &a);
        om += 2.0 * num.atan2(den);
    }
    om
}

fn slerp_edge(a: &[f64; 3], b: &[f64; 3], n: usize) -> Vec<[f64; 3]> {
    let th = norm(&cross(a, b)).atan2(dot(a, b));
    let mut o = vec![];
    for k in 1..=n {
        let t = k as f64 / n as f64;
        if th < 1e-12 {
            o.push(*b);
            continue;
        }
        let (s0, s1) = (((1.0 - t) * th).sin() / th.sin(), (t * th).sin() / th.sin());
        o.push([s0 * a[0] + s1 * b[0], s0 * a[1] + s1 * b[1], s0 * a[2] + s1 * b[2]]);
    }
    o
}

fn sens(goal: &Goal, els: &[El], ctx: &Ctx) -> (f64, f64) {
    let probes: Vec<[f64; 3]> = match goal {
        Goal::State(a, _) => vec![*a],
        _ => vec![[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
    };
    let _ = ctx;
    let r0 = seq_rot(els, 1.0, 0.0);
    let dev = |r: &R3| {
        let mut m = 0.0f64;
        for p in &probes {
            m = m.max(ang(&app(r, p), &app(&r0, p)));
        }
        m
    };
    let (mut sa, mut sr) = (0.0, 0.0);
    for i in 0..els.len() {
        if els[i].kind != 0 {
            continue;
        }
        let h = 1e-3;
        let mut e = els.to_vec();
        e[i].axis += h;
        let d = dev(&seq_rot(&e, 1.0, 0.0)) / h;
        sa += d * d;
        let mut e = els.to_vec();
        e[i].ret *= 1.001;
        let d = dev(&seq_rot(&e, 1.0, 0.0)) * 10.0;
        sr += d * d;
    }
    (sa.sqrt(), sr.sqrt())
}

fn sol_json(goal: &Goal, slots: &[Slot], els: &[El], ctx: &Ctx, cost: f64, family: usize) -> (Value, f64) {
    let r = seq_rot(els, 1.0, 0.0);
    let mut jt = CM2::identity();
    let mut jl = vec![];
    for e in els {
        let j = el_jones(e, 1.0);
        jt = j * jt;
        jl.push(cm2(&j));
    }
    let mu = jones_to_mueller(&jt);
    let mut chk = 0.0f64;
    for i in 0..3 {
        for j in 0..3 {
            chk = chk.max((mu[(i + 1, j + 1)] / mu[(0, 0)] - r[i][j]).abs());
        }
    }
    let start = match goal {
        Goal::State(a, _) => *a,
        _ => ctx.probe,
    };
    let (path, len) = path_of(els, &start, 24);
    let elements: Vec<Value> = slots
        .iter()
        .zip(els)
        .map(|(s, e)| {
            if e.kind == 0 {
                json!({"label": s.label, "type": "linear", "retardance_deg": e.ret, "axis_deg": e.axis, "free": [s.ret.is_none(), s.axis.is_none()]})
            } else {
                json!({"label": s.label, "type": "rotator", "rotation_deg": e.axis, "free": [s.axis.is_none()]})
            }
        })
        .collect();
    let (sa, sr) = sens(goal, els, ctx);
    let err = state_err(goal, &r);
    let mut o = json!({
        "elements": elements, "error_deg": err, "residual": cost.sqrt(), "family_dim": family,
        "jones": cm2(&jt), "element_jones": jl, "mueller": m4(&mu), "mueller_check": chk,
        "path": path, "path_length_deg": len / 1.0,
        "axis_sensitivity_deg_per_deg": sa, "retardance_sensitivity_deg_per_pct": sr,
        "total_retardance_deg": els.iter().filter(|e| e.kind == 0).map(|e| e.ret.abs()).sum::<f64>(),
    });
    if let Goal::State(a, b) = goal {
        // close the loop with the geodesic back to the start: Pancharatnam phase −Ω/2
        let (mut fine, _) = path_of(els, a, 128);
        let end = *fine.last().unwrap();
        let _ = b;
        fine.extend(slerp_edge(&end, a, 128));
        let om = solid_angle(&fine);
        o["solid_angle_sr"] = json!(om);
        o["geometric_phase_deg"] = json!(-om / 2.0 / D2R);
    }
    let mut key = sa + len * 1e-6;
    if !ctx.scales.is_empty() {
        let mut errs = vec![];
        let mut mx = 0.0f64;
        let mut ss = 0.0;
        for &(_, sc) in &ctx.scales {
            let e = state_err(goal, &seq_rot(els, sc, ctx.order));
            mx = mx.max(e);
            ss += e * e;
            errs.push(e);
        }
        o["chromatic"] = json!({"wl": ctx.scales.iter().map(|x| x.0).collect::<Vec<_>>(), "error_deg": errs, "max_deg": mx, "rms_deg": (ss / ctx.scales.len() as f64).sqrt()});
        key = mx * 1e3 + sa + len * 1e-6;
    }
    (o, key)
}

fn parse_state(v: &Value) -> Result<[f64; 3], String> {
    if let Some(s) = v.as_str() {
        return Ok(match s.to_ascii_uppercase().as_str() {
            "H" => [1.0, 0.0, 0.0],
            "V" => [-1.0, 0.0, 0.0],
            "D" | "+45" => [0.0, 1.0, 0.0],
            "A" | "-45" => [0.0, -1.0, 0.0],
            "R" | "RCP" => [0.0, 0.0, 1.0],
            "L" | "LCP" => [0.0, 0.0, -1.0],
            _ => return Err(format!("unknown state \"{s}\" (H, V, D, A, R, L)")),
        });
    }
    let raw: Vec<f64> = if let Some(a) = v.as_array() {
        a.iter().map(|x| x.as_f64().ok_or("states are numbers")).collect::<Result<_, _>>()?
    } else if v.get("azimuth_deg").is_some() || v.get("ellipticity_deg").is_some() {
        let p = v["azimuth_deg"].as_f64().unwrap_or(0.0) * D2R;
        let x = v["ellipticity_deg"].as_f64().unwrap_or(0.0) * D2R;
        vec![(2.0 * x).cos() * (2.0 * p).cos(), (2.0 * x).cos() * (2.0 * p).sin(), (2.0 * x).sin()]
    } else {
        return Err("a state is a name (H, V, D, A, R, L), [s1, s2, s3], [S0, S1, S2, S3] or {azimuth_deg, ellipticity_deg}".into());
    };
    let s = match raw.len() {
        3 => [raw[0], raw[1], raw[2]],
        4 => [raw[1], raw[2], raw[3]],
        _ => return Err("a Stokes state has 3 or 4 components".into()),
    };
    let l = norm(&s);
    if !(l > 1e-12) {
        return Err("the state is unpolarized: it has no point on the sphere".into());
    }
    Ok([s[0] / l, s[1] / l, s[2] / l])
}

fn retarder_of_mueller(m: &[[f64; 4]; 4]) -> Result<R3, String> {
    let lc = lu_chipman(m).ok_or("the matrix has no retarder part (zero transmission or a perfect polarizer)")?;
    let mr = lc.mr.ok_or("the matrix has no retarder part (zero transmission or a perfect polarizer)")?;
    Ok([[mr[1][1], mr[1][2], mr[1][3]], [mr[2][1], mr[2][2], mr[2][3]], [mr[3][1], mr[3][2], mr[3][3]]])
}

fn mueller_of_jones(j: &CM2) -> [[f64; 4]; 4] {
    let mu = jones_to_mueller(j);
    let mut o = [[0.0; 4]; 4];
    for i in 0..4 {
        for k in 0..4 {
            o[i][k] = mu[(i, k)];
        }
    }
    o
}

fn parse_jones(v: &Value) -> Result<CM2, String> {
    let g = |i: usize, k: usize| -> Result<C, String> {
        let z = &v[i][k];
        match (z[0].as_f64(), z[1].as_f64()) {
            (Some(re), Some(im)) => Ok(C::new(re, im)),
            _ => z.as_f64().map(|re| C::new(re, 0.0)).ok_or_else(|| "jones is [[[re, im], [re, im]], [[re, im], [re, im]]]".to_string()),
        }
    };
    Ok(CM2::new(g(0, 0)?, g(0, 1)?, g(1, 0)?, g(1, 1)?))
}

fn parse_elements(v: &Value) -> Result<Vec<El>, String> {
    let a = v.as_array().ok_or("sequence is a list of elements")?;
    let mut o = vec![];
    for e in a {
        let s = parse_slot(e)?;
        if s.kind == 0 {
            o.push(El { kind: 0, ret: s.ret.ok_or("sequence elements need numeric retardance_deg")?, axis: s.axis.ok_or("sequence elements need numeric axis_deg")? });
        } else {
            o.push(El { kind: 1, ret: 0.0, axis: s.axis.ok_or("sequence rotators need numeric rotation_deg")? });
        }
    }
    Ok(o)
}

/// The target operator of `decompose` / `achromat` from `jones`, `mueller`,
/// `retarder` {retardance_deg, fast_axis | azimuth_deg, ellipticity_deg},
/// `rotation_deg` or `sequence`.
fn parse_op(v: &Value) -> Result<R3, String> {
    let mut r = if !v["jones"].is_null() {
        retarder_of_mueller(&mueller_of_jones(&parse_jones(&v["jones"])?))?
    } else if let Some(m) = v["mueller"].as_array() {
        let mut a = [[0.0; 4]; 4];
        for i in 0..4 {
            for k in 0..4 {
                a[i][k] = m.get(i).and_then(|r| r.get(k)).and_then(|x| x.as_f64()).ok_or("mueller is a 4 × 4 array of numbers")?;
            }
        }
        retarder_of_mueller(&a)?
    } else if v["retarder"].is_object() {
        let rt = &v["retarder"];
        let d = rt["retardance_deg"].as_f64().ok_or("retarder needs retardance_deg")?;
        let f = if let Some(fa) = rt["fast_axis"].as_array() {
            let s: Vec<f64> = fa.iter().filter_map(|x| x.as_f64()).collect();
            if s.len() != 3 {
                return Err("fast_axis is [s1, s2, s3]".into());
            }
            let l = norm(&[s[0], s[1], s[2]]);
            if !(l > 0.0) {
                return Err("fast_axis is zero".into());
            }
            [s[0] / l, s[1] / l, s[2] / l]
        } else {
            parse_state(&json!({"azimuth_deg": rt["azimuth_deg"].as_f64().unwrap_or(0.0), "ellipticity_deg": rt["ellipticity_deg"].as_f64().unwrap_or(0.0)}))?
        };
        rot(f, -d * D2R)
    } else if let Some(r) = v["rotation_deg"].as_f64() {
        rot([0.0, 0.0, 1.0], 2.0 * r * D2R)
    } else if v["sequence"].is_array() {
        seq_rot(&parse_elements(&v["sequence"])?, 1.0, 0.0)
    } else {
        return Err("give the target as jones, mueller, retarder {retardance_deg, fast_axis | azimuth_deg, ellipticity_deg}, rotation_deg or sequence".into());
    };
    if v["invert"].as_bool() == Some(true) {
        r = tr(&r);
    }
    Ok(r)
}

fn op_json(r: &R3) -> Value {
    let mut m = [[0.0; 4]; 4];
    m[0][0] = 1.0;
    for i in 0..3 {
        for k in 0..3 {
            m[i + 1][k + 1] = r[i][k];
        }
    }
    match lu_chipman(&m) {
        Some(lc) => {
            let f = lc.rvec;
            let ok = f[0].is_finite();
            json!({
                "retardance_deg": lc.ret / D2R,
                "fast_axis": if ok { json!(f) } else { Value::Null },
                "fast_azimuth_deg": if ok && (f[0].abs() + f[1].abs()) > 1e-12 { json!(0.5 * f[1].atan2(f[0]) / D2R) } else { Value::Null },
                "fast_ellipticity_deg": if ok { json!(0.5 * f[2].clamp(-1.0, 1.0).asin() / D2R) } else { Value::Null },
                "linear_retardance_deg": lc.lin_ret / D2R,
                "linear_axis_deg": if lc.lin_axis.is_finite() { json!(lc.lin_axis / D2R) } else { Value::Null },
                "rotation_deg": lc.rotation / D2R,
                "rotation_matrix": r,
            })
        }
        None => json!({"rotation_matrix": r}),
    }
}

fn template_list(req: &Value, def: &[&[&str]]) -> Result<Vec<Vec<Slot>>, String> {
    if let Some(ts) = req["templates"].as_array() {
        let mut o = vec![];
        for t in ts {
            let a = t.as_array().ok_or("templates is a list of element lists")?;
            if a.is_empty() || a.len() > 8 {
                return Err("a template has 1 to 8 elements".into());
            }
            o.push(a.iter().map(parse_slot).collect::<Result<Vec<_>, _>>()?);
        }
        if o.is_empty() {
            return Err("templates is empty".into());
        }
        Ok(o)
    } else {
        def.iter().map(|t| t.iter().map(|s| parse_slot(&json!(s))).collect()).collect()
    }
}

/// Parameters that can carry a family's free directions: greedily, those whose
/// column can be dropped from the Jacobian without lowering its rank.
fn family_pins(jac: &[Vec<f64>], n: usize, fam: usize) -> Vec<usize> {
    let r = rank(jac, n);
    let mut keep: Vec<usize> = (0..n).collect();
    let mut pins = vec![];
    for i in 0..n {
        if pins.len() == fam {
            break;
        }
        let trial: Vec<usize> = keep.iter().cloned().filter(|&k| k != i).collect();
        let sub: Vec<Vec<f64>> = jac.iter().map(|row| trial.iter().map(|&k| row[k]).collect()).collect();
        if rank(&sub, trial.len()) == r {
            keep = trial;
            pins.push(i);
        }
    }
    pins
}

/// Multi-start search with some parameters fixed: (converged, canonical and
/// distinct; the others, polished and canonical).
fn search(res: &dyn Fn(&[f64]) -> Vec<f64>, ps: &[Par], fixed: &[(usize, f64)], starts: usize) -> (Vec<(Vec<f64>, f64)>, Vec<(Vec<f64>, f64)>) {
    let n = ps.len();
    let keep: Vec<usize> = (0..n).filter(|i| !fixed.iter().any(|f| f.0 == *i)).collect();
    let mut base = vec![0.0; n];
    for f in fixed {
        base[f.0] = f.1;
    }
    let full = |y: &[f64]| -> Vec<f64> {
        let mut z = base.clone();
        for (j, &k) in keep.iter().enumerate() {
            z[k] = y[j];
        }
        z
    };
    let sub = |y: &[f64]| res(&full(y));
    let mut conv: Vec<(Vec<f64>, f64)> = vec![];
    let mut other: Vec<(Vec<f64>, f64)> = vec![];
    let ns = if keep.is_empty() { 1 } else if starts > 0 { starts } else { (12 * keep.len()).clamp(12, 96) };
    for k in 0..ns {
        let y0: Vec<f64> = keep.iter().map(|&i| ps[i].lo + (ps[i].hi - ps[i].lo) * halton(k + 1, PRIMES[i % PRIMES.len()])).collect();
        let (y, c) = lm(&sub, y0, 100);
        if c <= 1e-18 {
            if let Some(cx) = canon(ps, &full(&y)) {
                if !conv.iter().any(|(z, _)| same(ps, z, &cx, 1e-4)) {
                    conv.push((cx, c));
                }
            }
        } else {
            let (y, c) = polish(&sub, y);
            let x = full(&y);
            other.push((canon(ps, &x).unwrap_or(x), c));
        }
    }
    (conv, other)
}

/// The closest setting: among the candidates within 1e-6 of the lowest cost, the smallest parameters.
fn closest(near: &[(Vec<f64>, f64)]) -> Option<(Vec<f64>, f64)> {
    let cmin = near.iter().map(|v| v.1).fold(f64::INFINITY, f64::min);
    let mut pick: Option<(Vec<f64>, f64)> = None;
    for (x, c) in near {
        if *c <= cmin * (1.0 + 1e-6) + 1e-20 && pick.as_ref().is_none_or(|p| cmp_key(0.0, x, 0.0, &p.0) == std::cmp::Ordering::Less) {
            pick = Some((x.clone(), *c));
        }
    }
    pick
}

/// Grid of pinned values for a family: 15° steps for one free direction, 45° for more.
fn pin_grid(ps: &[Par], pins: &[usize]) -> Vec<Vec<(usize, f64)>> {
    let step = if pins.len() == 1 { 15.0 } else { 45.0 };
    let mut combos: Vec<Vec<(usize, f64)>> = vec![vec![]];
    for &p in pins {
        let mut vals = vec![];
        let mut v = ps[p].lo;
        while v < ps[p].hi - 1e-9 {
            vals.push(v);
            v += step;
        }
        let mut next = vec![];
        for c in &combos {
            for &v in &vals {
                let mut c2 = c.clone();
                c2.push((p, v));
                next.push(c2);
            }
        }
        combos = next;
    }
    combos
}

/// Solve one template: every distinct exact solution (up to `max`), or the closest.
fn run_template(goal: &Goal, slots: &[Slot], ctx: &Ctx, starts: usize, max: usize) -> Value {
    let ps = params(slots);
    let label = slots.iter().map(|s| s.label.clone()).collect::<Vec<_>>().join(" → ");
    let res = |x: &[f64]| residual(goal, &build(slots, &ps, x));
    let nfree = ps.len();
    let mut found: Vec<(Vec<f64>, f64)> = vec![];
    let mut best: Option<(Vec<f64>, f64)> = None;
    let tol = 1e-18;
    if nfree == 0 {
        let c = sumsq(&res(&[]));
        if c <= tol {
            found.push((vec![], c));
        } else {
            best = Some((vec![], c));
        }
    } else {
        let (conv, near) = search(&res, &ps, &[], starts);
        // a continuous family is sampled at round values of the parameters
        // that carry it, so the samples do not depend on the solver's path
        let at = if let Some(x) = conv.first() { Some(x.0.clone()) } else { closest(&near).map(|b| b.0) };
        let mut fam = 0;
        let mut pins = vec![];
        if let Some(x) = &at {
            let jac = jacobian(&res, x, res(x).len());
            fam = nfree - rank(&jac, nfree);
            if fam > 0 {
                pins = family_pins(&jac, nfree, fam);
            }
        }
        if fam > 0 && pins.len() == fam {
            let mut near2 = vec![];
            for combo in pin_grid(&ps, &pins) {
                let (c2, o2) = search(&res, &ps, &combo, starts);
                for (x, c) in c2 {
                    if !found.iter().any(|(y, _)| same(&ps, y, &x, 1e-4)) {
                        found.push((x, c));
                    }
                }
                near2.extend(o2);
            }
            if found.is_empty() {
                best = closest(&near2).or_else(|| closest(&near));
            }
        } else {
            found = conv;
            if found.is_empty() {
                best = closest(&near);
            }
        }
    }
    let spec: Vec<Value> = slots
        .iter()
        .map(|s| {
            if s.kind == 0 {
                json!({"label": s.label, "type": "linear", "retardance_deg": s.ret.map_or(json!("free"), |v| json!(v)), "axis_deg": s.axis.map_or(json!("free"), |v| json!(v))})
            } else {
                json!({"label": s.label, "type": "rotator", "rotation_deg": s.axis.map_or(json!("free"), |v| json!(v))})
            }
        })
        .collect();
    if found.is_empty() {
        let (x, c) = best.unwrap();
        let els = build(slots, &ps, &canon(&ps, &x).unwrap_or(x));
        let (s, _) = sol_json(goal, slots, &els, ctx, c, 0);
        return json!({"template": label, "elements": spec, "free_parameters": nfree, "reachable": false, "solutions": [], "closest": s});
    }
    let mut sols: Vec<(Value, f64, Vec<f64>)> = found
        .iter()
        .map(|(x, c)| {
            let els = build(slots, &ps, x);
            let fam = if nfree == 0 { 0 } else { nfree - rank(&jacobian(&res, x, res(x).len()), nfree) };
            let (v, k) = sol_json(goal, slots, &els, ctx, *c, fam);
            (v, k, x.clone())
        })
        .collect();
    let n_found = sols.len();
    sols.sort_by(|a, b| cmp_key(a.1, &a.2, b.1, &b.2));
    let fam = sols.iter().map(|s| s.0["family_dim"].as_u64().unwrap_or(0)).max().unwrap_or(0);
    let out: Vec<Value> = sols.into_iter().take(max).map(|s| s.0).collect();
    json!({"template": label, "elements": spec, "free_parameters": nfree, "reachable": true, "family_dim": fam, "found": n_found, "solutions": out})
}

fn chroma_ctx(req: &Value, probe: [f64; 3]) -> Result<Ctx, String> {
    let mut ctx = Ctx { probe, scales: vec![], order: 0.0 };
    if let Some(b) = req["band"].as_array() {
        let (a, z) = (b.first().and_then(|x| x.as_f64()).ok_or("band is [from, to] (µm)")?, b.get(1).and_then(|x| x.as_f64()).ok_or("band is [from, to] (µm)")?);
        let wl0 = req["wl"].as_f64().unwrap_or(0.5 * (a + z));
        let k = req["band_points"].as_u64().unwrap_or(11).clamp(2, 101) as usize;
        for i in 0..k {
            let l = a + (z - a) * i as f64 / (k - 1) as f64;
            ctx.scales.push((l, wl0 / l));
        }
    }
    Ok(ctx)
}

fn summary(templates: &[Value]) -> Value {
    let mut all: Vec<(f64, usize, usize, usize)> = vec![];
    for (ti, t) in templates.iter().enumerate() {
        if let Some(ss) = t["solutions"].as_array() {
            for (si, s) in ss.iter().enumerate() {
                let n = s["elements"].as_array().map_or(0, |a| a.len());
                let key = s["chromatic"]["max_deg"].as_f64().unwrap_or(0.0) * 1e3 + s["axis_sensitivity_deg_per_deg"].as_f64().unwrap_or(0.0);
                all.push((key, n, ti, si));
            }
        }
    }
    all.sort_by(|a, b| a.1.cmp(&b.1).then(cmp_key(a.0, &[a.2 as f64, a.3 as f64], b.0, &[b.2 as f64, b.3 as f64])));
    json!(all.iter().take(8).map(|x| json!({"template": x.2, "solution": x.3, "name": templates[x.2]["template"]})).collect::<Vec<_>>())
}

const OP_TEMPLATES: &[&[&str]] = &[
    &["QWP", "HWP", "QWP"],
    &["QWP", "QWP", "HWP"],
    &["LCVR0", "LCVR45", "LCVR0"],
    &["LCVR45", "LCVR0", "LCVR45"],
    &["retarder", "rotator"],
    &["retarder"],
    &["HWP", "HWP"],
];
const STATE_TEMPLATES: &[&[&str]] = &[
    &["retarder"],
    &["QWP"],
    &["HWP"],
    &["LCVR0"],
    &["LCVR45"],
    &["rotator"],
    &["QWP", "HWP"],
    &["HWP", "QWP"],
    &["QWP", "QWP"],
    &["LCVR0", "LCVR45"],
    &["LCVR45", "LCVR0"],
];

fn solve_all(goal: &Goal, req: &Value, def: &[&[&str]], ctx: &Ctx) -> Result<Vec<Value>, String> {
    let ts = template_list(req, def)?;
    let starts = req["starts"].as_u64().unwrap_or(0) as usize;
    let max = req["max_solutions"].as_u64().unwrap_or(6).clamp(1, 64) as usize;
    let goal_ref = goal;
    let out = pt_core::par::map_range(ts.len(), |i| run_template(goal_ref, &ts[i], ctx, starts, max));
    Ok(out)
}

fn run_achromat(req: &Value) -> Result<Value, String> {
    let target = parse_op(&req["target"])?;
    let b = req["band"].as_array().ok_or("achromat needs band [from, to] (µm)")?;
    let (a, z) = (b.first().and_then(|x| x.as_f64()).ok_or("band is [from, to]")?, b.get(1).and_then(|x| x.as_f64()).ok_or("band is [from, to]")?);
    if !(z > a && a > 0.0) {
        return Err("band must be increasing and positive".into());
    }
    let wl0 = req["wl"].as_f64().unwrap_or(0.5 * (a + z));
    let k = req["band_points"].as_u64().unwrap_or(11).clamp(3, 101) as usize;
    let order = req["order"].as_f64().unwrap_or(0.0);
    let wls: Vec<f64> = (0..k).map(|i| a + (z - a) * i as f64 / (k - 1) as f64).collect();
    let scales: Vec<f64> = if req["plate"].is_object() {
        let no: Material = serde_json::from_value(req["plate"]["no"].clone()).map_err(|e| format!("bad plate.no: {e}"))?;
        let ne: Material = serde_json::from_value(req["plate"]["ne"].clone()).map_err(|e| format!("bad plate.ne: {e}"))?;
        let bi = |l: f64| (ne.index(l).re - no.index(l).re) / l;
        let b0 = bi(wl0);
        if !(b0.abs() > 0.0) {
            return Err("the plate has no birefringence at wl".into());
        }
        wls.iter().map(|&l| bi(l) / b0).collect()
    } else {
        wls.iter().map(|&l| wl0 / l).collect()
    };
    let slots: Vec<Slot> = if req["templates"].is_array() {
        template_list(req, &[])?.remove(0)
    } else {
        let n = req["plates"].as_u64().unwrap_or(3).clamp(1, 8) as usize;
        let rets: Vec<f64> = match &req["retardance_deg"] {
            Value::Array(a) => a.iter().filter_map(|x| x.as_f64()).collect(),
            v => vec![v.as_f64().unwrap_or(180.0); n],
        };
        if rets.len() != n {
            return Err("retardance_deg lists one value per plate".into());
        }
        rets.iter().map(|&d| parse_slot(&json!(format!("plate:{d}")))).collect::<Result<_, _>>()?
    };
    let ps = params(&slots);
    if ps.is_empty() {
        return Err("achromat needs at least one free parameter".into());
    }
    let goal = Goal::Achro(target, scales.clone(), order);
    let res = |x: &[f64]| residual(&goal, &build(&slots, &ps, x));
    let ns = req["starts"].as_u64().unwrap_or(0) as usize;
    let ns = if ns > 0 { ns } else { (16 * ps.len()).clamp(16, 128) };
    let runs = pt_core::par::map_range(ns, |kk| {
        let x0: Vec<f64> = ps.iter().enumerate().map(|(i, p)| p.lo + (p.hi - p.lo) * halton(kk + 1, PRIMES[i % PRIMES.len()])).collect();
        let (x, _c) = lm(&res, x0, 200);
        polish(&res, x)
    });
    let mut found: Vec<(Vec<f64>, f64)> = vec![];
    for (x, c) in runs {
        if let Some(cx) = canon(&ps, &x) {
            if let Some(f) = found.iter_mut().find(|(y, _)| same(&ps, y, &cx, 1e-3)) {
                if c < f.1 {
                    f.1 = c;
                }
            } else {
                found.push((cx, c));
            }
        }
    }
    found.sort_by(|a, b| cmp_key(a.1, &a.0, b.1, &b.0));
    let curve = |els: &[El]| -> (Vec<f64>, f64, f64) {
        let e: Vec<f64> = scales.iter().map(|&s| rot_angle(&mul(&seq_rot(els, s, order), &tr(&target)))).collect();
        let mx = e.iter().cloned().fold(0.0, f64::max);
        let rms = (e.iter().map(|v| v * v).sum::<f64>() / e.len() as f64).sqrt();
        (e, mx, rms)
    };
    let ctx = Ctx { probe: [1.0, 0.0, 0.0], scales: wls.iter().zip(&scales).map(|(&l, &s)| (l, s)).collect(), order };
    let max = req["max_solutions"].as_u64().unwrap_or(4).clamp(1, 32) as usize;
    let sols: Vec<Value> = found
        .iter()
        .take(max)
        .map(|(x, c)| {
            let els = build(&slots, &ps, x);
            let (mut s, _) = sol_json(&Goal::Op(target), &slots, &els, &ctx, *c, 0);
            let (e, mx, rms) = curve(&els);
            let per: Vec<Value> = scales.iter().map(|&sc| op_json(&seq_rot(&els, sc, order))).collect();
            s["band"] = json!({"wl": wls, "error_deg": e, "max_deg": mx, "rms_deg": rms, "operator": per});
            s
        })
        .collect();
    // reference: one plate with the target's retardance (linear targets) or the target's own form
    let t = op_json(&target);
    let reference = match (t["linear_axis_deg"].as_f64(), t["rotation_deg"].as_f64()) {
        (Some(ax), Some(rr)) if rr.abs() < 1e-6 => {
            let el = vec![El { kind: 0, ret: t["linear_retardance_deg"].as_f64().unwrap_or(0.0), axis: ax }];
            let (e, mx, rms) = curve(&el);
            json!({"elements": [{"type": "linear", "retardance_deg": el[0].ret, "axis_deg": ax}], "error_deg": e, "max_deg": mx, "rms_deg": rms})
        }
        _ => Value::Null,
    };
    Ok(json!({"mode": "achromat", "target": t, "wl": wl0, "order": order, "wavelengths": wls, "retardance_scale": scales, "solutions": sols, "single_plate": reference, "starts": ns}))
}

fn run_compensate(req: &Value) -> Result<Value, String> {
    let mut jr = req.clone();
    jr["cmd"] = json!("jones_pupil");
    jr["n"] = json!(req["n"].as_u64().unwrap_or(11));
    if let Some(o) = jr.as_object_mut() {
        o.remove("parallel");
    }
    let jp = super::handle_req(&jr)?;
    let pts = jp["points"].as_array().ok_or("jones_pupil returned no points")?;
    let mut js: Vec<(f64, f64, CM2)> = vec![];
    for p in pts {
        if p["jones"].is_null() {
            continue;
        }
        js.push((p["px"].as_f64().unwrap_or(0.0), p["py"].as_f64().unwrap_or(0.0), parse_jones(&p["jones"])?));
    }
    if js.is_empty() {
        return Err("no ray reached the image".into());
    }
    let mut ci = 0;
    for i in 1..js.len() {
        if js[i].0 * js[i].0 + js[i].1 * js[i].1 < js[ci].0 * js[ci].0 + js[ci].1 * js[ci].1 {
            ci = i;
        }
    }
    let rsys = retarder_of_mueller(&mueller_of_jones(&js[ci].2))?;
    let preserve = if req["preserve"].is_null() { None } else { Some(parse_state(&req["preserve"])?) };
    let goal = match preserve {
        Some(s) => Goal::State(app(&rsys, &s), s),
        None => Goal::Op(tr(&rsys)),
    };
    let ctx = chroma_ctx(req, [1.0, 0.0, 0.0])?;
    let def = if preserve.is_some() { STATE_TEMPLATES } else { OP_TEMPLATES };
    let mut temps = solve_all(&goal, req, def, &ctx)?;
    let stats = |jc: &CM2| -> Value {
        let (mut ss, mut mx, mut n, mut es, mut emx) = (0.0, 0.0f64, 0.0, 0.0, 0.0f64);
        for (_, _, j) in &js {
            let jj = jc * j;
            let r = pt_core::polarization::retardance(&jj) / D2R;
            if r.is_finite() {
                ss += r * r;
                mx = mx.max(r);
                n += 1.0;
            }
            if let Some(s) = preserve {
                let m = mueller_of_jones(&jj);
                let o = [m[1][0] + m[1][1] * s[0] + m[1][2] * s[1] + m[1][3] * s[2], m[2][0] + m[2][1] * s[0] + m[2][2] * s[1] + m[2][3] * s[2], m[3][0] + m[3][1] * s[0] + m[3][2] * s[1] + m[3][3] * s[2]];
                let e = ang(&o, &s);
                es += e * e;
                emx = emx.max(e);
            }
        }
        let mut o = json!({"retardance_rms_deg": if n > 0.0 { (ss / n).sqrt() } else { f64::NAN }, "retardance_max_deg": mx, "samples": js.len()});
        if preserve.is_some() {
            o["state_error_rms_deg"] = json!((es / js.len() as f64).sqrt());
            o["state_error_max_deg"] = json!(emx);
        }
        o
    };
    let before = stats(&CM2::identity());
    for t in temps.iter_mut() {
        if let Some(ss) = t["solutions"].as_array_mut() {
            for s in ss.iter_mut() {
                let jc = parse_jones(&s["jones"])?;
                s["pupil_after"] = stats(&jc);
            }
        }
    }
    let best = summary(&temps);
    Ok(json!({"mode": "compensate", "system": op_json(&rsys), "chief": [js[ci].0, js[ci].1], "preserve": preserve, "pupil_before": before, "templates": temps, "best": best}))
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let mode = req["mode"].as_str().unwrap_or(if req.get("from").is_some() { "connect" } else { "decompose" });
    match mode {
        "decompose" => {
            let t = parse_op(req)?;
            let probe = if req["probe"].is_null() { [1.0, 0.0, 0.0] } else { parse_state(&req["probe"])? };
            let ctx = chroma_ctx(req, probe)?;
            let temps = solve_all(&Goal::Op(t), req, OP_TEMPLATES, &ctx)?;
            let best = summary(&temps);
            Ok(json!({"mode": "decompose", "target": op_json(&t), "probe": probe, "templates": temps, "best": best}))
        }
        "connect" => {
            let a = parse_state(&req["from"])?;
            let b = parse_state(&req["to"])?;
            let ctx = chroma_ctx(req, a)?;
            let temps = solve_all(&Goal::State(a, b), req, STATE_TEMPLATES, &ctx)?;
            let best = summary(&temps);
            Ok(json!({"mode": "connect", "from": a, "to": b, "separation_deg": ang(&a, &b), "templates": temps, "best": best}))
        }
        "achromat" => run_achromat(req),
        "compensate" => run_compensate(req),
        "tolerance" => run_tolerance(req),
        "geometric_phase" => {
            let st = req["states"].as_array().ok_or("geometric_phase needs states (at least 3)")?;
            if st.len() < 3 {
                return Err("geometric_phase needs at least 3 states".into());
            }
            let v: Vec<[f64; 3]> = st.iter().map(parse_state).collect::<Result<_, _>>()?;
            let mut pts = vec![v[0]];
            for i in 0..v.len() {
                let nx = v[(i + 1) % v.len()];
                pts.extend(slerp_edge(&v[i], &nx, 32));
            }
            let mut poly = v.clone();
            poly.push(v[0]);
            let om = solid_angle(&poly);
            Ok(json!({"mode": "geometric_phase", "states": v, "solid_angle_sr": om, "geometric_phase_deg": -om / 2.0 / D2R, "path": pts}))
        }
        m => Err(format!("unknown pol_synth mode \"{m}\" (decompose, connect, achromat, compensate, geometric_phase, tolerance)")),
    }
}

/// One draw from the tolerance distribution, in units of the tolerance:
/// standard normal (Box–Muller, two uniforms) or uniform on [−1, 1].
fn tol_draw(r: &mut crate::tolerance::Rng, normal: bool) -> f64 {
    if normal {
        let u1 = 1.0 - r.next();
        let u2 = r.next();
        (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos()
    } else {
        2.0 * r.next() - 1.0
    }
}

/// Nearest-rank percentile of sorted data.
fn pct_rank(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return f64::NAN;
    }
    let k = ((p * sorted.len() as f64).ceil() as usize).clamp(1, sorted.len());
    sorted[k - 1]
}

/// `tolerance`: Monte Carlo of a fixed sequence under axis and retardance errors.
fn run_tolerance(req: &Value) -> Result<Value, String> {
    let els = parse_elements(&req["sequence"])?;
    if els.is_empty() {
        return Err("tolerance needs a sequence of at least one element".into());
    }
    let n_el = els.len();
    let nom = seq_rot(&els, 1.0, 0.0);
    let state_mode = !req["from"].is_null();
    let goal = if state_mode {
        let a = parse_state(&req["from"])?;
        let b = if req["to"].is_null() { app(&nom, &a) } else { parse_state(&req["to"])? };
        Goal::State(a, b)
    } else if req["target"].is_object() {
        Goal::Op(parse_op(&req["target"])?)
    } else {
        Goal::Op(nom)
    };
    let normal = match req["distribution"].as_str().unwrap_or("normal") {
        "normal" => true,
        "uniform" => false,
        d => return Err(format!("unknown distribution \"{d}\" (normal or uniform)")),
    };
    let ax_def = req["axis_tol_deg"].as_f64().unwrap_or(0.5);
    let rt_def = req["retardance_tol_pct"].as_f64().unwrap_or(1.0);
    if !(ax_def >= 0.0) || !(rt_def >= 0.0) {
        return Err("tolerances must be zero or positive".into());
    }
    // per-element tolerances: [axis (deg), retardance (%)]
    let mut tol: Vec<[f64; 2]> = vec![[ax_def, rt_def]; n_el];
    if let Some(t) = req["tolerances"].as_array() {
        for (i, v) in t.iter().enumerate().take(n_el) {
            if let Some(a) = v["axis_deg"].as_f64() {
                tol[i][0] = a.max(0.0);
            }
            if let Some(r) = v["retardance_pct"].as_f64() {
                tol[i][1] = r.max(0.0);
            }
        }
    }
    for (i, e) in els.iter().enumerate() {
        if e.kind == 1 {
            tol[i][1] = 0.0;
        }
    }
    let trials = (req["trials"].as_u64().unwrap_or(2000) as usize).clamp(10, 20000);
    let seed = req["seed"].as_u64().unwrap_or(1) as u32;
    let spec = req["spec_deg"].as_f64().unwrap_or(1.0);
    let ctx = chroma_ctx(req, [1.0, 0.0, 0.0])?;
    let scales: Vec<f64> = if ctx.scales.is_empty() { vec![1.0] } else { ctx.scales.iter().map(|x| x.1).collect() };
    let err_of = |e: &[El]| -> f64 {
        let mut m = 0.0f64;
        for &sc in &scales {
            m = m.max(state_err(&goal, &seq_rot(e, sc, 0.0)));
        }
        m
    };
    // re-alignment after the errors: [element, 0 axis / 1 retardance]
    let mut adjust: Vec<(usize, u8)> = vec![];
    if let Some(a) = req["adjust"].as_array() {
        for v in a {
            let (i, k) = if let Some(i) = v.as_u64() {
                (i as usize, 0u8)
            } else {
                let i = v["element"].as_u64().ok_or("adjust entries are element indices or {element, parameter}")? as usize;
                let k = match v["parameter"].as_str().unwrap_or("axis") {
                    "axis" => 0u8,
                    "retardance" => 1u8,
                    p => return Err(format!("unknown adjust parameter \"{p}\" (axis or retardance)")),
                };
                (i, k)
            };
            if i >= n_el {
                return Err(format!("adjust element {i} is outside the sequence (0…{})", n_el - 1));
            }
            if k == 1 && els[i].kind == 1 {
                return Err(format!("element {i} is a rotator: only its rotation (axis) can be adjusted"));
            }
            adjust.push((i, k));
        }
    }
    let realign = |e: &mut Vec<El>| {
        if adjust.is_empty() {
            return;
        }
        let base = e.clone();
        let x0: Vec<f64> = adjust.iter().map(|&(i, k)| if k == 0 { base[i].axis } else { base[i].ret }).collect();
        let res = |x: &[f64]| {
            let mut t = base.clone();
            for (j, &(i, k)) in adjust.iter().enumerate() {
                if k == 0 {
                    t[i].axis = x[j];
                } else {
                    t[i].ret = x[j];
                }
            }
            residual(&goal, &t)
        };
        let (x, _) = lm(&res, x0, 40);
        for (j, &(i, k)) in adjust.iter().enumerate() {
            if k == 0 {
                e[i].axis = x[j];
            } else {
                e[i].ret = x[j];
            }
        }
    };
    let nominal_err = err_of(&els);
    let mut errs = Vec::with_capacity(trials);
    let mut cloud = vec![];
    let probe = if let Goal::State(a, _) = &goal { *a } else { [1.0, 0.0, 0.0] };
    let mut moves = vec![0.0f64; adjust.len()];
    for k in 0..trials {
        let mut rng = crate::tolerance::Rng(pt_core::par::item_seed(seed, k as u32));
        let mut e = els.clone();
        for i in 0..n_el {
            e[i].axis += tol_draw(&mut rng, normal) * tol[i][0];
            if e[i].kind == 0 {
                e[i].ret *= 1.0 + tol_draw(&mut rng, normal) * tol[i][1] / 100.0;
            }
        }
        if !adjust.is_empty() {
            let before = e.clone();
            realign(&mut e);
            for (j, &(i, kk)) in adjust.iter().enumerate() {
                let d = if kk == 0 { e[i].axis - before[i].axis } else { e[i].ret - before[i].ret };
                moves[j] = moves[j].max(d.abs());
            }
        }
        errs.push(err_of(&e));
        if cloud.len() < 400 {
            cloud.push(app(&seq_rot(&e, 1.0, 0.0), &probe));
        }
    }
    let n = errs.len() as f64;
    let mean = errs.iter().sum::<f64>() / n;
    let rms = (errs.iter().map(|x| x * x).sum::<f64>() / n).sqrt();
    let pass = errs.iter().filter(|&&x| x <= spec).count();
    let mut sorted = errs.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mx = *sorted.last().unwrap();
    let nb = 30usize;
    let top = if mx > 0.0 { mx } else { 1.0 };
    let mut hist = vec![0usize; nb];
    for &x in &errs {
        hist[((x / top * nb as f64) as usize).min(nb - 1)] += 1;
    }
    // first-order budget at λ₀ (before any re-alignment): output-state (or
    // operator) change per unit error, scaled by the error's standard deviation
    let sd = if normal { 1.0 } else { 1.0 / 3f64.sqrt() };
    let probes: Vec<[f64; 3]> = if state_mode { vec![probe] } else { vec![[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] };
    let wgt = if state_mode { 1.0 } else { 0.5 };
    let outs = |e: &[El]| -> Vec<[f64; 3]> {
        let r = seq_rot(e, 1.0, 0.0);
        probes.iter().map(|p| app(&r, p)).collect()
    };
    let mut budget = vec![];
    let mut var = 0.0;
    for i in 0..n_el {
        for kind in 0..2u8 {
            if kind == 1 && els[i].kind == 1 {
                continue;
            }
            let h = 1e-4;
            let (mut a, mut b) = (els.clone(), els.clone());
            if kind == 0 {
                a[i].axis += h;
                b[i].axis -= h;
            } else {
                a[i].ret *= 1.0 + h / 100.0;
                b[i].ret *= 1.0 - h / 100.0;
            }
            let (oa, ob) = (outs(&a), outs(&b));
            let mut s2 = 0.0;
            for q in 0..oa.len() {
                for c in 0..3 {
                    let d = (oa[q][c] - ob[q][c]) / (2.0 * h);
                    s2 += d * d;
                }
            }
            let g = (wgt * s2).sqrt() / D2R;
            let t = tol[i][kind as usize];
            let c = g * t * sd;
            var += c * c;
            budget.push((i, kind, g, t, c));
        }
    }
    let mut bud: Vec<Value> = budget.iter().map(|&(i, kind, g, t, c)| json!({
        "element": i, "parameter": if kind == 0 { if els[i].kind == 1 { "rotation" } else { "axis" } } else { "retardance" },
        "tolerance": t, "unit": if kind == 0 { "deg" } else { "%" },
        "sensitivity": g, "rms_contribution_deg": c, "share": if var > 0.0 { c * c / var } else { 0.0 },
    })).collect();
    bud.sort_by(|a, b| {
        let (x, y) = (a["rms_contribution_deg"].as_f64().unwrap_or(0.0), b["rms_contribution_deg"].as_f64().unwrap_or(0.0));
        y.partial_cmp(&x).unwrap_or(std::cmp::Ordering::Equal).then(a["element"].as_u64().cmp(&b["element"].as_u64()))
    });
    let el_json: Vec<Value> = els.iter().map(|e| if e.kind == 0 { json!({"type": "linear", "retardance_deg": e.ret, "axis_deg": e.axis}) } else { json!({"type": "rotator", "rotation_deg": e.axis}) }).collect();
    let mut o = json!({
        "mode": "tolerance", "elements": el_json, "goal": if state_mode { "state" } else { "operator" },
        "distribution": if normal { "normal" } else { "uniform" }, "trials": trials, "seed": seed,
        "tolerances": tol.iter().map(|t| json!({"axis_deg": t[0], "retardance_pct": t[1]})).collect::<Vec<_>>(),
        "spec_deg": spec, "nominal_error_deg": nominal_err,
        "error_deg": {"mean": mean, "rms": rms, "p50": pct_rank(&sorted, 0.5), "p90": pct_rank(&sorted, 0.9), "p95": pct_rank(&sorted, 0.95), "p99": pct_rank(&sorted, 0.99), "max": mx},
        "yield": pass as f64 / n,
        "histogram": {"bin_width_deg": top / nb as f64, "counts": hist},
        "linear_rms_deg": var.sqrt(), "budget": bud,
        "cloud": cloud, "probe": probe,
        "band_points": scales.len(),
    });
    if let Goal::State(_, b) = &goal {
        o["target"] = json!(b);
    }
    if !adjust.is_empty() {
        o["adjust"] = json!(adjust.iter().zip(&moves).map(|(&(i, k), m)| json!({"element": i, "parameter": if k == 0 { "axis" } else { "retardance" }, "max_move_deg": m})).collect::<Vec<_>>());
    }
    Ok(o)
}

fn call(r: Value) -> Value {
    serde_json::from_str(&crate::call(&r.to_string())).unwrap_or(Value::Null)
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Polarization synthesis";
    // SYN-1: element Jones ↔ rotation, and the Lu–Chipman fast axis
    let mut worst = 0.0f64;
    let mut ax_err = 0.0f64;
    for k in 0..40 {
        let th = 180.0 * halton(k + 1, 2);
        let d = 360.0 * halton(k + 1, 3);
        for e in [El { kind: 0, ret: d, axis: th }, El { kind: 1, ret: 0.0, axis: th }] {
            let m = mueller_of_jones(&el_jones(&e, 1.0));
            let r = el_rot(&e, 1.0);
            for i in 0..3 {
                for j in 0..3 {
                    worst = worst.max((m[i + 1][j + 1] - r[i][j]).abs());
                }
            }
            if e.kind == 0 && d > 5.0 && d < 175.0 {
                let lc = lu_chipman(&m).unwrap();
                let f = el_axis(&e);
                ax_err = ax_err.max(ang(&lc.rvec, &f)).max((lc.ret / D2R - d).abs());
            }
        }
    }
    rep.add("SYN-1", g, "40 linear retarders (fast axis θ, retardance δ) and 40 rotators: Mueller matrix of the Jones matrix against the Poincaré-sphere rotation the synthesis solver uses (Rot(f̂, −δ), f̂ = (cos 2θ, sin 2θ, 0); rotators Rot(ŝ₃, 2ρ))",
        "Identical; Lu–Chipman returns fast axis f̂ and retardance δ", "max |ΔM| + axis/retardance error (deg)", 0.0, worst + ax_err, 1e-9, &format!("max |ΔM| {worst:.1e}, Lu–Chipman {ax_err:.1e}°"));
    // SYN-2: H → right circular with one quarter-wave plate: fast axis at 45° only
    let o = call(json!({"cmd": "pol_synth", "mode": "connect", "from": "H", "to": "R", "templates": [["QWP"]]}));
    let s = &o["templates"][0]["solutions"];
    let n = s.as_array().map_or(0, |a| a.len());
    let a = s[0]["elements"][0]["axis_deg"].as_f64().unwrap_or(f64::NAN);
    rep.add("SYN-2", g, "Connect H to right-circular (S₃ = +1) with one rotatable quarter-wave plate", "Exactly one setting: fast axis at 45° (Born & Wolf convention, exp[i(kz − ωt)])", "deg", 45.0, if n == 1 { a } else { f64::NAN }, 1e-6, &format!("{n} solution(s)"));
    // SYN-3: a half-wave plate at θ turns H into linear at 2θ
    let o = call(json!({"cmd": "pol_synth", "mode": "connect", "from": "H", "to": {"azimuth_deg": 30}, "templates": [["HWP"]]}));
    let ax: Vec<f64> = o["templates"][0]["solutions"].as_array().map_or(vec![], |a| a.iter().filter_map(|s| s["elements"][0]["axis_deg"].as_f64()).collect());
    let m = ax.iter().map(|&x| (x - 15.0).abs().min((x - 105.0).abs())).fold(0.0, f64::max);
    rep.add("SYN-3", g, "Connect H to linear at 30° with one half-wave plate", "Fast axis at 15° or 105° (half the rotation of the plane)", "max deviation (deg)", 0.0, if ax.len() == 2 { m } else { f64::NAN }, 1e-6, &format!("axes {ax:?}"));
    // SYN-4/5: universality of Q-H-Q (Simon & Mukunda) and of the 0°/45°/0° variable-retarder Euler sequence
    let mut errs = [0.0f64; 2];
    let mut miss = [0usize; 2];
    for k in 0..20 {
        let az = 180.0 * halton(k + 1, 2) - 90.0;
        let el = 90.0 * halton(k + 1, 3) - 45.0;
        let d = 360.0 * halton(k + 1, 5);
        let o = call(json!({"cmd": "pol_synth", "mode": "decompose", "retarder": {"retardance_deg": d, "azimuth_deg": az, "ellipticity_deg": el}, "templates": [["QWP", "HWP", "QWP"], ["LCVR0", "LCVR45", "LCVR0"]], "max_solutions": 1}));
        for t in 0..2 {
            let s = &o["templates"][t]["solutions"][0];
            match s["error_deg"].as_f64() {
                Some(e) => errs[t] = errs[t].max(e),
                None => miss[t] += 1,
            }
        }
    }
    rep.add("SYN-4", g, "20 elliptical retarders spread over the retarder group: decompose each into quarter-wave → half-wave → quarter-wave plates with free azimuths", "Every one reachable (Simon & Mukunda 1990: Q-H-Q is a universal SU(2) gadget)", "max operator error (deg) + misses", 0.0, errs[0] + miss[0] as f64, 1e-8, &format!("{} unreachable", miss[0]));
    rep.add("SYN-5", g, "The same 20 targets as variable retarders at 0°, 45°, 0° (Euler X-Y-X angles on the Poincaré sphere)", "Every one reachable: any rotation is a product of rotations about two perpendicular axes", "max operator error (deg) + misses", 0.0, errs[1] + miss[1] as f64, 1e-8, &format!("{} unreachable", miss[1]));
    // SYN-6: linear retarder + rotator form = Lu–Chipman's
    let o = call(json!({"cmd": "pol_synth", "mode": "decompose", "retarder": {"retardance_deg": 120, "azimuth_deg": 10, "ellipticity_deg": 15}, "templates": [["retarder", "rotator"]]}));
    let t = &o["target"];
    let mut best = f64::INFINITY;
    for s in o["templates"][0]["solutions"].as_array().cloned().unwrap_or_default() {
        let e = &s["elements"];
        let dr = (e[0]["retardance_deg"].as_f64().unwrap_or(f64::NAN) - t["linear_retardance_deg"].as_f64().unwrap_or(f64::NAN)).abs();
        let da = wrap(e[0]["axis_deg"].as_f64().unwrap_or(f64::NAN) - t["linear_axis_deg"].as_f64().unwrap_or(f64::NAN), 180.0);
        let dq = wrap(e[1]["rotation_deg"].as_f64().unwrap_or(f64::NAN) - t["rotation_deg"].as_f64().unwrap_or(f64::NAN), 180.0);
        best = best.min(dr + da.min(180.0 - da) + dq.min(180.0 - dq));
    }
    rep.add("SYN-6", g, "Elliptical retarder (120°, fast axis at azimuth 10°, ellipticity 15°) solved as a linear retarder followed by a rotator", "The solver's setting equals the Lu–Chipman linear-retardance / rotation split of the target", "deg", 0.0, best, 1e-6, "");
    // SYN-7: geometric phase of the octant H → D → R
    let o = call(json!({"cmd": "pol_synth", "mode": "geometric_phase", "states": ["H", "D", "R"]}));
    rep.add("SYN-7", g, "Pancharatnam phase of the closed geodesic triangle H → D → R (one octant of the sphere)", "Solid angle π/2, geometric phase −Ω/2 = −45°", "deg", -45.0, o["geometric_phase_deg"].as_f64().unwrap_or(f64::NAN), 1e-9, "");
    // SYN-8: Pancharatnam achromatic half-wave plate
    let o = call(json!({"cmd": "pol_synth", "mode": "achromat", "target": {"retarder": {"retardance_deg": 180, "azimuth_deg": 0}}, "band": [0.45, 0.65], "wl": 0.55, "plates": 3, "retardance_deg": 180}));
    let single = o["single_plate"]["max_deg"].as_f64().unwrap_or(f64::NAN);
    let s = &o["solutions"][0];
    let stack = s["band"]["max_deg"].as_f64().unwrap_or(f64::NAN);
    let a1 = s["elements"][0]["axis_deg"].as_f64().unwrap_or(f64::NAN);
    let a3 = s["elements"][2]["axis_deg"].as_f64().unwrap_or(f64::NAN);
    let sym = (a1 - a3).abs();
    rep.add("SYN-8", g, "Achromatic half-wave plate from three zero-order half-wave plates, 450–650 nm (Pancharatnam 1955)", "The fitted stack is symmetric (outer plates parallel) and cuts the worst operator error across the band at least four-fold against one plate", "stack / single-plate worst error (+ asymmetry, deg)", 0.0, stack / single + sym, 0.25,
        &format!("single plate {single:.2}°, stack {stack:.2}° (azimuths {a1:.2}°, {:.2}°, {a3:.2}°)", s["elements"][1]["axis_deg"].as_f64().unwrap_or(f64::NAN)));
    // SYN-9: QWP + HWP reach every state from H
    let mut miss = 0;
    let mut worst = 0.0f64;
    for i in 0..5 {
        for j in 0..8 {
            let el = -90.0 + 180.0 * (i as f64 + 0.5) / 5.0;
            let az = 22.5 * j as f64;
            let o = call(json!({"cmd": "pol_synth", "mode": "connect", "from": "H", "to": {"azimuth_deg": az, "ellipticity_deg": el / 2.0}, "templates": [["QWP", "HWP"]], "max_solutions": 1}));
            match o["templates"][0]["solutions"][0]["error_deg"].as_f64() {
                Some(e) => worst = worst.max(e),
                None => miss += 1,
            }
        }
    }
    rep.add("SYN-9", g, "40 target states spread over the sphere, each from H with a rotatable quarter-wave then half-wave plate", "All reachable (the classic polarization synthesizer)", "max state error (deg) + misses", 0.0, worst + miss as f64, 1e-8, &format!("{miss} unreachable"));
    // SYN-10: compensating a silver fold mirror
    let row = |r: Value, t: f64, mat: Value, sd: Value| json!({"name": "", "radius": r, "conic": 0, "asphere": [], "thickness": t, "material": mat, "semi_diameter": sd, "mirror": false});
    let mut mirror = row(Value::Null, -25.0, json!({"Constant": {"n": 1.5, "k": 0}}), json!(18));
    mirror["mirror"] = json!(true);
    mirror["tilt"] = json!([45, 0, 0]);
    mirror["follow"] = json!("Fold");
    mirror["coating"] = json!({"name": "Ag", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 0.13, "k": 3.3}}}, "thickness": {"Nm": 200}, "label": ""}}]});
    let p = json!({"name": "fold", "ambient": {"Constant": {"n": 1, "k": 0}}, "rows": [row(Value::Null, 5.0, json!({"Catalog": {"name": "N-BK7"}}), json!(12)), row(Value::Null, 30.0, json!({"Constant": {"n": 1, "k": 0}}), json!(12)), mirror, row(Value::Null, 0.0, json!({"Constant": {"n": 1, "k": 0}}), Value::Null)]});
    let o = call(json!({"cmd": "pol_synth", "mode": "compensate", "prescription": p, "wl": 0.633, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 5}, "n": 7, "templates": [["QWP", "HWP", "QWP"]], "max_solutions": 1}));
    let after = o["templates"][0]["solutions"][0]["pupil_after"]["retardance_max_deg"].as_f64().unwrap_or(f64::NAN);
    let before = o["pupil_before"]["retardance_max_deg"].as_f64().unwrap_or(f64::NAN);
    rep.add("SYN-10", g, "A window and a 45° silver fold mirror at 633 nm in a collimated beam: Q-H-Q compensator designed from the chief ray (mode compensate)", "Every ray of the collimated beam meets the mirror at 45°, so the compensated system is retardance-free over the whole pupil", "max residual retardance (deg)", 0.0, after, 1e-6, &format!("before {before:.2}° (local basis, the reflection's 180° included)"));
    // SYN-11: tolerance of the one-plate H → R converter, axis errors only
    let o = call(json!({"cmd": "pol_synth", "mode": "tolerance", "sequence": [{"type": "linear", "retardance_deg": 90, "axis_deg": 45}], "from": "H", "to": "R", "axis_tol_deg": 0.5, "retardance_tol_pct": 0, "trials": 4000, "seed": 7}));
    let rms = o["error_deg"]["rms"].as_f64().unwrap_or(f64::NAN);
    let mean = o["error_deg"]["mean"].as_f64().unwrap_or(f64::NAN);
    let lin = o["linear_rms_deg"].as_f64().unwrap_or(f64::NAN);
    rep.add("SYN-11", g, "Quarter-wave plate at 45° taking H to R, fast-axis error normal with σ = 0.5°, 4000 trials (mode tolerance)", "The output moves 2° per degree of axis error: RMS error 2σ = 1°, mean 2σ√(2/π) = 0.798°, first-order budget 1°", "RMS error (deg)", 1.0, rms, 0.03,
        &format!("mean {mean:.4}° (expected 0.7979°), linear budget {lin:.6}°"));
    // SYN-12: retardance errors only: the output moves along the great circle by Δδ
    let o = call(json!({"cmd": "pol_synth", "mode": "tolerance", "sequence": [{"type": "linear", "retardance_deg": 90, "axis_deg": 45}], "from": "H", "to": "R", "axis_tol_deg": 0, "retardance_tol_pct": 1.0, "distribution": "uniform", "trials": 4000, "seed": 3}));
    let mx = o["error_deg"]["max"].as_f64().unwrap_or(f64::NAN);
    let rms = o["error_deg"]["rms"].as_f64().unwrap_or(f64::NAN);
    rep.add("SYN-12", g, "The same plate with its retardance uniform within ±1 % (±0.9°), 4000 trials", "Error = |Δδ|: largest just under 0.9°, RMS 0.9°/√3 = 0.5196°", "RMS error (deg)", 0.9 / 3f64.sqrt(), rms, 0.02, &format!("largest {mx:.4}°"));
    // SYN-13: Monte Carlo against the first-order budget for small errors, Q-H-Q operator, and re-alignment
    let seq = json!([{"type": "linear", "retardance_deg": 90, "axis_deg": 12}, {"type": "linear", "retardance_deg": 180, "axis_deg": 71}, {"type": "linear", "retardance_deg": 90, "axis_deg": 133}]);
    let o = call(json!({"cmd": "pol_synth", "mode": "tolerance", "sequence": seq, "axis_tol_deg": 0.02, "retardance_tol_pct": 0.05, "trials": 6000, "seed": 11}));
    let (rms, lin) = (o["error_deg"]["rms"].as_f64().unwrap_or(f64::NAN), o["linear_rms_deg"].as_f64().unwrap_or(f64::NAN));
    let o2 = call(json!({"cmd": "pol_synth", "mode": "tolerance", "sequence": seq, "from": "H", "axis_tol_deg": 0.5, "retardance_tol_pct": 1, "adjust": [2], "trials": 300, "seed": 5}));
    let o3 = call(json!({"cmd": "pol_synth", "mode": "tolerance", "sequence": seq, "from": "H", "axis_tol_deg": 0.5, "retardance_tol_pct": 1, "trials": 300, "seed": 5}));
    let (a, b) = (o2["error_deg"]["rms"].as_f64().unwrap_or(f64::NAN), o3["error_deg"]["rms"].as_f64().unwrap_or(f64::NAN));
    rep.add("SYN-13", g, "Q-H-Q retarder (operator error) with small errors (0.02°, 0.05 %), 6000 trials: Monte Carlo RMS against the first-order budget; and re-clocking the last plate on the bench (adjust)", "Equal within sampling (±3 %); re-alignment lowers the RMS state error", "MC / budget", 1.0, rms / lin * if a < b { 1.0 } else { f64::NAN }, 0.03,
        &format!("MC {rms:.5}°, budget {lin:.5}°; state RMS {b:.3}° → {a:.3}° with the last plate re-clocked"));
    // SYN-14: the lens optimiser's state_error target and tilt variable: a bare aluminium-like fold mirror
    // (n = 1.4 + 7.6i) with 45° linear input; the target is the analytic Fresnel state at 50° incidence.
    {
        use pt_core::math::C as Cx;
        let nm = Cx::new(1.4, 7.6);
        let th = 50f64.to_radians();
        let ci = th.cos();
        let ct = (Cx::new(1.0, 0.0) - (Cx::new(th.sin(), 0.0) / nm).powu(2)).sqrt();
        let rs = (ci - nm * ct) / (ci + nm * ct);
        let rp = (nm * ci - ct) / (nm * ci + ct);
        let s0 = rs.norm_sqr() + rp.norm_sqr();
        let xy = rs.conj() * rp;
        let tg = [(rs.norm_sqr() - rp.norm_sqr()) / s0, 2.0 * xy.re / s0, -2.0 * xy.im / s0];
        let mat = |n: f64, k: f64| json!({"Constant": {"n": n, "k": k}});
        let p = json!({"name": "fold", "ambient": mat(1.0, 0.0), "rows": [
            {"name": "", "radius": null, "conic": 0, "asphere": [], "thickness": -20, "material": mat(1.4, 7.6), "semi_diameter": 10, "mirror": true, "tilt": [45, 0, 0], "follow": "Fold"},
            {"name": "", "radius": null, "conic": 0, "asphere": [], "thickness": 0, "material": mat(1.0, 0.0), "semi_diameter": null, "mirror": false}]});
        let h = std::f64::consts::FRAC_1_SQRT_2;
        let o = call(json!({"cmd": "optimize", "prescription": p, "wl": 0.633, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 1, "n": 3},
            "polarization": {"jones": [[h, 0], [h, 0]]}, "variables": [{"row": 0, "param": "tilt", "term": 0, "min": 30, "max": 60}],
            "operands": {"spot_weight": 0, "state_error": {"target": tg, "weight": 1}}, "max_iter": 40}));
        let ang = o["variables"][0]["value"].as_f64().unwrap_or(f64::NAN);
        rep.add("SYN-14", g, "Lens optimiser with the state_error operand: a bare metal fold mirror (n = 1.4 + 7.6i), 45° linear input, tilt variable from 45° toward the analytic Fresnel output state at 50° incidence", "Tilt converges to 50° (Fresnel rₛ, rₚ)", "mirror tilt (deg)", 50.0, ang, 1e-3,
            &format!("target S = ({:.4}, {:.4}, {:.4}); state error {:.3}° → {:.2e}°", tg[0], tg[1], tg[2], o["start"]["state_err_mean_deg"].as_f64().unwrap_or(f64::NAN), o["now"]["state_err_mean_deg"].as_f64().unwrap_or(f64::NAN)));
    }
}
