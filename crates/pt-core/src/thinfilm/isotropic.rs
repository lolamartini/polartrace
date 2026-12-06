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

/// Bare-interface Fresnel coefficients (a stack with no layers).
pub fn fresnel(n_in: C, n_out: C, alpha: f64) -> FilmJones {
    solve(n_in, &[], n_out, 1.0, alpha)
}
