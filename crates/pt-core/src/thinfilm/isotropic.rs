//! Isotropic multilayers: the characteristic-matrix method of
//! H. A. Macleod, *Thin-Film Optical Filters* (ch. 2), written in the
//! `exp[i(k·r − ωt)]`, `N = n + iκ` convention.
//!
//! For each layer with `q = N cosθ = sqrt(N² − α²)` (`α = n₀ sinθ₀`):
//! tilted admittances `η_s = q`, `η_p = N²/q`, phase thickness `δ = 2π q d / λ`,
//!
//! ```text
//! [B]   ∏ [ cos δ        −i sin δ / η ] [ 1     ]
//! [C] =   [ −i η sin δ    cos δ       ] [ η_sub ]
//! ```
//!
//! `ρ = (η₀B − C)/(η₀B + C)`, `τ = 2η₀/(η₀B + C)` are ratios of *tangential*
//! electric fields. They are converted to the PRT field-amplitude convention:
//! `r_s = ρ_s`, `t_s = τ_s`, `r_p = −ρ_p`, `t_p = τ_p cosθ₀/cosθ_sub`.
use super::FilmJones;
use crate::math::*;

/// One isotropic layer: complex index and physical thickness.
#[derive(Clone, Copy, Debug)]
pub struct IsoLayer {
    pub n: C,
    pub d_nm: f64,
}

/// Solve an isotropic stack. `layers` are ordered from the incident side.
/// `alpha = n_in·sinθ_in` is the conserved tangential index.
pub fn solve(n_in: C, layers: &[IsoLayer], n_out: C, wl_um: f64, alpha: f64) -> FilmJones {
    let a2 = c(alpha * alpha, 0.0);
    let q_in = q_floor(n_in * n_in - a2);
    let q_out = q_floor(n_out * n_out - a2);
    let k0 = 2.0 * std::f64::consts::PI / (wl_um * 1000.0); // rad / nm
    let i = c(0.0, 1.0);
    let one = c(1.0, 0.0);

    let mut out = [[c(0.0, 0.0); 2]; 2]; // [pol][r,t]
    for pol in 0..2 {
        let eta = |n: C, q: C| if pol == 0 { q } else { n * n / q };
        let eta0 = eta(n_in, q_in);
        let etas = eta(n_out, q_out);
        // start with substrate vector and multiply layer matrices back to front
        let (mut b, mut cc) = (one, etas);
        let mut log_scale = 0.0f64;
        for l in layers.iter().rev() {
            let q = q_floor(l.n * l.n - a2);
            let e = eta(l.n, q);
            let delta = q * (k0 * l.d_nm);
            // cos δ and sin δ scaled by exp(−Im δ) to stay finite in thick absorbers
            let ea = (i * delta.re).exp();
            let damp = (-2.0 * delta.im).exp();
            let cs = (ea * damp + ea.conj()) * 0.5;
            let sn = (ea * damp - ea.conj()) / (2.0 * i);
            log_scale += delta.im;
            let nb = cs * b - i * sn / e * cc;
            let nc = -i * e * sn * b + cs * cc;
            b = nb;
            cc = nc;
        }
        let den = eta0 * b + cc;
        out[pol][0] = (eta0 * b - cc) / den;
        out[pol][1] = 2.0 * eta0 / den * (-log_scale).exp();
    }
    let z = c(0.0, 0.0);
    let cos_ratio = (q_in / n_in) / (q_out / n_out);
    FilmJones {
        r: CM2::new(out[0][0], z, z, -out[1][0]),
        t: CM2::new(out[0][1], z, z, out[1][1] * cos_ratio),
        q_in,
        q_out,
        n_in,
        n_out,
    }
}

/// [`solve`] with the derivatives of the amplitudes with respect to each layer's thickness (per nm):
/// `[dr_s, dt_s, dr_p, dt_p]` for every layer, in the stack's order. The stack's coefficients are
/// computed by the same operations as [`solve`], so they are identical.
///
/// With the scaled layer matrices M̃ⱼ (cos δ and sin δ times exp(−Im δ), as in [`solve`]) and
/// g = dδ/dd = k₀q, dM̃ⱼ/dd = g·[[−sin δ, −i cos δ/η], [−iη cos δ, −sin δ]]·exp(−Im δ) − Im(g)·M̃ⱼ.
/// The vector (B, C) = M̃₁⋯M̃ₙ(1, η_sub) changes by M̃₁⋯M̃ⱼ₋₁ (dM̃ⱼ) M̃ⱼ₊₁⋯M̃ₙ(1, η_sub); only its
/// combinations η₀B ∓ C enter ρ and τ, so two row vectors are carried forward through the stack
/// while the column vectors are kept from the backward pass: all the derivatives cost about two
/// evaluations. Then dρ = (dA − ρ dD)/D and dτ = −τ(dD/D + Im g) with A = η₀B − C, D = η₀B + C
/// (the last term is the exp(−Σ Im δ) factor of τ).
pub fn solve_grad(n_in: C, layers: &[IsoLayer], n_out: C, wl_um: f64, alpha: f64) -> (FilmJones, Vec<[C; 4]>) {
    let a2 = c(alpha * alpha, 0.0);
    let q_in = q_floor(n_in * n_in - a2);
    let q_out = q_floor(n_out * n_out - a2);
    let k0 = 2.0 * std::f64::consts::PI / (wl_um * 1000.0);
    let i = c(0.0, 1.0);
    let one = c(1.0, 0.0);
    let n = layers.len();
    let mut out = [[c(0.0, 0.0); 2]; 2];
    let mut grads = vec![[c(0.0, 0.0); 4]; n];
    for pol in 0..2 {
        let eta = |m: C, q: C| if pol == 0 { q } else { m * m / q };
        let eta0 = eta(n_in, q_in);
        let etas = eta(n_out, q_out);
        // the backward pass of `solve`, keeping each layer's matrix and the vector behind it
        let mut mats: Vec<(C, C, C, C)> = vec![(one, one, one, one); n]; // (cs, sn, η, g)
        let mut behind = vec![(one, etas); n + 1];
        let (mut b, mut cc) = (one, etas);
        let mut log_scale = 0.0f64;
        for (j, l) in layers.iter().enumerate().rev() {
            let q = q_floor(l.n * l.n - a2);
            let e = eta(l.n, q);
            let delta = q * (k0 * l.d_nm);
            let ea = (i * delta.re).exp();
            let damp = (-2.0 * delta.im).exp();
            let cs = (ea * damp + ea.conj()) * 0.5;
            let sn = (ea * damp - ea.conj()) / (2.0 * i);
            log_scale += delta.im;
            let nb = cs * b - i * sn / e * cc;
            let nc = -i * e * sn * b + cs * cc;
            b = nb;
            cc = nc;
            mats[j] = (cs, sn, e, q * k0);
            behind[j] = (b, cc);
        }
        let den = eta0 * b + cc;
        let rho = (eta0 * b - cc) / den;
        let tau = 2.0 * eta0 / den * (-log_scale).exp();
        out[pol][0] = rho;
        out[pol][1] = tau;
        // forward: the row vectors (η₀, −1) and (η₀, 1) times M̃₁⋯M̃ⱼ₋₁
        let (mut ua, mut ud) = ((eta0, -one), (eta0, one));
        for j in 0..n {
            let (cs, sn, e, g) = mats[j];
            let (vb, vc) = behind[j + 1];
            // dM̃ⱼ · v
            let m = (cs, -i * sn / e, -i * e * sn, cs);
            let dm = (g * -sn, g * (-i * cs / e), g * (-i * e * cs), g * -sn);
            let mv = (m.0 * vb + m.1 * vc, m.2 * vb + m.3 * vc);
            let dv = (dm.0 * vb + dm.1 * vc - mv.0 * g.im, dm.2 * vb + dm.3 * vc - mv.1 * g.im);
            let da = ua.0 * dv.0 + ua.1 * dv.1;
            let dd = ud.0 * dv.0 + ud.1 * dv.1;
            let drho = (da - rho * dd) / den;
            let dtau = -tau * (dd / den + g.im);
            grads[j][2 * pol] = drho;
            grads[j][2 * pol + 1] = dtau;
            ua = (ua.0 * m.0 + ua.1 * m.2, ua.0 * m.1 + ua.1 * m.3);
            ud = (ud.0 * m.0 + ud.1 * m.2, ud.0 * m.1 + ud.1 * m.3);
        }
    }
    let z = c(0.0, 0.0);
    let cos_ratio = (q_in / n_in) / (q_out / n_out);
    for g in grads.iter_mut() {
        g[2] = -g[2];
        g[3] *= cos_ratio;
    }
    let f = FilmJones { r: CM2::new(out[0][0], z, z, -out[1][0]), t: CM2::new(out[0][1], z, z, out[1][1] * cos_ratio), q_in, q_out, n_in, n_out };
    (f, grads)
}

/// Bare-interface Fresnel coefficients (a stack with no layers).
pub fn fresnel(n_in: C, n_out: C, alpha: f64) -> FilmJones {
    solve(n_in, &[], n_out, 1.0, alpha)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The coefficients equal `solve`'s, and the derivatives agree with central differences, for a
    /// lossy stack at an angle (both polarizations, reflection and transmission).
    #[test]
    fn derivatives_match_differences() {
        let layers = vec![
            IsoLayer { n: c(2.3, 0.0), d_nm: 73.0 },
            IsoLayer { n: c(1.46, 0.0), d_nm: 121.0 },
            IsoLayer { n: c(0.13, 3.3), d_nm: 14.0 },
            IsoLayer { n: c(1.46, 0.001), d_nm: 40.0 },
            IsoLayer { n: c(2.1, 0.02), d_nm: 260.0 },
        ];
        let (n_in, n_out, wl, alpha) = (c(1.0, 0.0), c(1.52, 0.0), 0.55, 0.6);
        let (f, g) = solve_grad(n_in, &layers, n_out, wl, alpha);
        let f0 = solve(n_in, &layers, n_out, wl, alpha);
        assert_eq!((f.r, f.t), (f0.r, f0.t));
        for j in 0..layers.len() {
            let h = 1e-4;
            let at = |dd: f64| {
                let mut l = layers.clone();
                l[j].d_nm += dd;
                solve(n_in, &l, n_out, wl, alpha)
            };
            let (p, m) = (at(h), at(-h));
            let fd = [(p.r[(0, 0)] - m.r[(0, 0)]), (p.t[(0, 0)] - m.t[(0, 0)]), (p.r[(1, 1)] - m.r[(1, 1)]), (p.t[(1, 1)] - m.t[(1, 1)])].map(|d| d / (2.0 * h));
            for k in 0..4 {
                assert!((g[j][k] - fd[k]).norm() < 1e-8 * (1.0 + fd[k].norm()), "layer {j} entry {k}: {} vs {}", g[j][k], fd[k]);
            }
        }
    }
}
