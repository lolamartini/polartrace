//! Freeform and high-order surface terms: Zernike sag (Fringe or Standard/Noll
//! ordering) and Forbes Q-con aspheres, each added to a conic base.
//!
//! * **Zernike**: z = conic(r) + Σⱼ aⱼ Zⱼ(ρ, θ), ρ = r / `norm`. Fringe terms are
//!   unnormalised (Z₁ = 1, Z₂ = ρ cos θ, Z₃ = ρ sin θ, Z₄ = 2ρ² − 1, …, 37
//!   terms); Standard terms follow Noll's ordering and normalisation
//!   (N = √(2(n+1)) for m ≠ 0, √(n+1) for m = 0; even j cos mθ, odd j sin mθ).
//! * **Q-con** (G. W. Forbes, Opt. Express 15, 5218 (2007)):
//!   z = conic(r) + u⁴ Σₘ aₘ Qₘᶜᵒⁿ(u²), u = r / `norm`, Qₘᶜᵒⁿ(x) = Pₘ^(0,4)(2x − 1)
//!   (Jacobi polynomials).
//!
//! Both return the sag and its x and y derivatives, as the other shapes do.

/// Fringe Zernike (n, m, sin?) for j = 1…37.
pub const FRINGE: [(u32, u32, bool); 37] = [
    (0, 0, false), (1, 1, false), (1, 1, true), (2, 0, false), (2, 2, false), (2, 2, true), (3, 1, false), (3, 1, true), (4, 0, false),
    (3, 3, false), (3, 3, true), (4, 2, false), (4, 2, true), (5, 1, false), (5, 1, true), (6, 0, false),
    (4, 4, false), (4, 4, true), (5, 3, false), (5, 3, true), (6, 2, false), (6, 2, true), (7, 1, false), (7, 1, true), (8, 0, false),
    (5, 5, false), (5, 5, true), (6, 4, false), (6, 4, true), (7, 3, false), (7, 3, true), (8, 2, false), (8, 2, true), (9, 1, false), (9, 1, true), (10, 0, false), (12, 0, false),
];

/// Noll index j (≥ 1) → (n, m, sin?).
pub fn noll(j: usize) -> (u32, u32, bool) {
    let mut n = 0u32;
    let mut j1 = (j.max(1) - 1) as u32;
    while j1 > n {
        n += 1;
        j1 -= n;
    }
    let m = n % 2 + 2 * ((j1 + (n + 1) % 2) / 2);
    (n, m, m != 0 && j % 2 == 1)
}

fn fact(k: u32) -> f64 {
    (1..=k).fold(1.0, |a, b| a * b as f64)
}

/// Radial polynomial R_n^m(ρ) and its derivative.
pub fn radial(n: u32, m: u32, rho: f64) -> (f64, f64) {
    let (mut r, mut dr) = (0.0, 0.0);
    for s in 0..=((n - m) / 2) {
        let c = (if s % 2 == 0 { 1.0 } else { -1.0 }) * fact(n - s) / (fact(s) * fact((n + m) / 2 - s) * fact((n - m) / 2 - s));
        let p = (n - 2 * s) as i32;
        r += c * rho.powi(p);
        if p > 0 {
            dr += c * p as f64 * rho.powi(p - 1);
        }
    }
    (r, dr)
}

/// Σ aⱼ Zⱼ(x/norm, y/norm) and its x, y derivatives (sag units per mm).
pub fn zernike_sag(coeffs: &[f64], norm: f64, standard: bool, x: f64, y: f64) -> (f64, f64, f64) {
    let (u, v) = (x / norm, y / norm);
    let rho = u.hypot(v);
    let th = v.atan2(u);
    // evaluate R/ρ safely at the centre
    let rs = rho.max(1e-12);
    let (mut z, mut zx, mut zy) = (0.0, 0.0, 0.0);
    for (k, a) in coeffs.iter().enumerate() {
        if *a == 0.0 {
            continue;
        }
        let (n, m, sn) = if standard { noll(k + 1) } else if k < 37 { FRINGE[k] } else { continue };
        let nrm = if standard { if m == 0 { ((n + 1) as f64).sqrt() } else { (2.0 * (n + 1) as f64).sqrt() } } else { 1.0 };
        let (r, dr) = radial(n, m, rho);
        let mf = m as f64;
        let (ang, dang) = if m == 0 { (1.0, 0.0) } else if sn { ((mf * th).sin(), mf * (mf * th).cos()) } else { ((mf * th).cos(), -mf * (mf * th).sin()) };
        let r_over = if m == 0 { 0.0 } else { radial(n, m, rs).0 / rs };
        let (c, s) = (th.cos(), th.sin());
        z += a * nrm * r * ang;
        zx += a * nrm * (dr * ang * c - r_over * dang * s) / norm;
        zy += a * nrm * (dr * ang * s + r_over * dang * c) / norm;
    }
    (z, zx, zy)
}

/// Jacobi polynomial P_n^(a,b)(t).
pub fn jacobi(n: usize, a: f64, b: f64, t: f64) -> f64 {
    if n == 0 {
        return 1.0;
    }
    let mut p0 = 1.0;
    let mut p1 = (a + 1.0) + (a + b + 2.0) * (t - 1.0) / 2.0;
    for k in 2..=n {
        let k = k as f64;
        let c = 2.0 * k + a + b;
        let a1 = 2.0 * k * (k + a + b) * (c - 2.0);
        let a2 = (c - 1.0) * (c * (c - 2.0) * t + a * a - b * b);
        let a3 = 2.0 * (k + a - 1.0) * (k + b - 1.0) * c;
        let p2 = (a2 * p1 - a3 * p0) / a1;
        p0 = p1;
        p1 = p2;
    }
    p1
}

/// u⁴ Σ aₘ Qₘᶜᵒⁿ(u²) and its x, y derivatives.
pub fn qcon_sag(coeffs: &[f64], norm: f64, x: f64, y: f64) -> (f64, f64, f64) {
    let r = x.hypot(y);
    let u = r / norm;
    let xx = u * u;
    let t = 2.0 * xx - 1.0;
    let (mut s, mut ds) = (0.0, 0.0); // S(x), dS/dx
    for (m, a) in coeffs.iter().enumerate() {
        if *a == 0.0 {
            continue;
        }
        s += a * jacobi(m, 0.0, 4.0, t);
        if m > 0 {
            ds += a * (m as f64 + 5.0) * jacobi(m - 1, 1.0, 5.0, t);
        }
    }
    let z = u.powi(4) * s;
    // dz/dr = (4u³ S + 2u⁵ S′)/norm
    let dzdr = (4.0 * u.powi(3) * s + 2.0 * u.powi(5) * ds) / norm;
    if r < 1e-300 {
        return (z, 0.0, 0.0);
    }
    (z, dzdr * x / r, dzdr * y / r)
}

/// Highest total degree [`zernike_monomials`] expands.
pub const MAX_MONOMIAL_DEGREE: u32 = 20;

fn fact_i(k: u32) -> i128 {
    (1..=k as i128).product()
}

fn binom_i(n: u32, k: u32) -> i128 {
    fact_i(n) / (fact_i(k) * fact_i(n - k))
}

/// The Zernike sum Σ aⱼ Zⱼ(x/norm, y/norm) as a polynomial in x and y:
/// `(i, j, coefficient of xⁱ yʲ)`, the coefficients as double-doubles (hi, lo).
/// Exact up to the double-double rounding: ρ^m cos mθ and ρ^m sin mθ are the real
/// and imaginary parts of (u + iv)^m, and R_n^m(ρ)/ρ^m is a polynomial in u² + v²,
/// both with integer coefficients. `None` above degree [`MAX_MONOMIAL_DEGREE`].
pub fn zernike_monomials(coeffs: &[f64], norm: f64, standard: bool) -> Option<Vec<(u32, u32, (f64, f64))>> {
    use crate::hprec::{Dd, Real};
    use std::collections::BTreeMap;
    let mut acc: BTreeMap<(u32, u32), Dd> = BTreeMap::new();
    let dd_int = |v: i128| {
        let hi = v as f64;
        Dd::from_dd(hi, (v - hi as i128) as f64)
    };
    for (k, a) in coeffs.iter().enumerate() {
        if *a == 0.0 {
            continue;
        }
        let (n, m, sn) = if standard { noll(k + 1) } else if k < 37 { FRINGE[k] } else { continue };
        if n > MAX_MONOMIAL_DEGREE {
            return None;
        }
        // integer polynomial in (u, v) of Zⱼ without its normalisation
        let mut poly: BTreeMap<(u32, u32), i128> = BTreeMap::new();
        for s in 0..=((n - m) / 2) {
            let c = (if s % 2 == 0 { 1 } else { -1 }) * fact_i(n - s) / (fact_i(s) * fact_i((n + m) / 2 - s) * fact_i((n - m) / 2 - s));
            let q = (n - m) / 2 - s;
            // (u² + v²)^q · [Re or Im of (u + iv)^m]
            for t in 0..=q {
                let rq = binom_i(q, t);
                for l in 0..=m {
                    let real = l % 2 == 0;
                    if m > 0 && real == sn {
                        continue;
                    }
                    let sign = if (l / 2) % 2 == 0 { 1 } else { -1 };
                    let e = (2 * t + m - l, 2 * (q - t) + l);
                    *poly.entry(e).or_insert(0) += c * rq * binom_i(m, l) * sign;
                }
            }
        }
        let nrm = if standard { Dd::from_f64(if m == 0 { (n + 1) as f64 } else { 2.0 * (n + 1) as f64 }).sqrt() } else { Dd::from_f64(1.0) };
        let scale = Dd::from_f64(*a) * nrm;
        for ((i, j), v) in poly {
            if v == 0 {
                continue;
            }
            let mut term = scale * dd_int(v);
            for _ in 0..(i + j) {
                term = term / Dd::from_f64(norm);
            }
            let e = acc.entry((i, j)).or_insert(Dd::zero());
            *e = *e + term;
        }
    }
    Some(acc.into_iter().map(|((i, j), v)| (i, j, v.to_dd())).filter(|t| t.2 .0 != 0.0).collect())
}
