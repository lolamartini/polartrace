//! Polarization ray tracing (PRT) matrices — the 3×3 generalization of the Jones
//! matrix in global coordinates (Yun, Crabtree & Chipman, Appl. Opt. 50, 2855 (2011);
//! Chipman, Lam & Young, *Polarized Light and Optical Systems*, ch. 9).
use crate::math::*;
use serde::Serialize;

/// Right-handed orthonormal `(ŝ, p̂, k̂)` triad in global coordinates.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Basis {
    pub s: V3,
    pub p: V3,
    pub k: V3,
}

impl Basis {
    /// Incident basis for propagation `k` and normal `eta` (any orientation).
    pub fn incident(k: &V3, eta: &V3) -> Basis {
        let eta = if k.dot(eta) < 0.0 { -*eta } else { *eta };
        let sx = k.cross(&eta);
        let s = if sx.norm() < 1e-12 {
            any_perpendicular(k)
        } else {
            sx.normalize()
        };
        Basis { s, p: k.cross(&s), k: *k }
    }
    /// Exiting basis sharing `ŝ` with the incident basis.
    pub fn exiting(&self, k_out: &V3) -> Basis {
        Basis { s: self.s, p: k_out.cross(&self.s), k: *k_out }
    }
    /// Orthogonal matrix with columns `(ŝ, p̂, k̂)`.
    pub fn matrix(&self) -> M3 {
        M3::from_columns(&[self.s, self.p, self.k])
    }
}

/// `P = O_out · diag(J, 1) · O_in⁻¹`.
pub fn prt_matrix(b_in: &Basis, b_out: &Basis, j: &CM2) -> CM3 {
    let o = c(1.0, 0.0);
    let z = c(0.0, 0.0);
    let j3 = CM3::new(j[(0, 0)], j[(0, 1)], z, j[(1, 0)], j[(1, 1)], z, z, z, o);
    cm(&b_out.matrix()) * j3 * cm(&b_in.matrix().transpose())
}

/// Parallel-transport matrix `Q`: the PRT of the same interaction with an ideal
/// non-polarizing element (`J = I` in transmission, `diag(1, −1)` in reflection).
/// `Q` describes the purely geometric rotation of the polarization frame.
pub fn q_matrix(b_in: &Basis, b_out: &Basis, reflect: bool) -> M3 {
    let j = if reflect {
        M3::new(1.0, 0.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 1.0)
    } else {
        M3::identity()
    };
    b_out.matrix() * j * b_in.matrix().transpose()
}

/// Extract the 2×2 Jones matrix from a (cumulative) PRT matrix given the entrance
/// and exit local bases: `J = (O_out⁻¹ P O_in)` upper-left block.
pub fn jones_from_prt(p: &CM3, b_in: &Basis, b_out: &Basis) -> CM2 {
    let m = cm(&b_out.matrix().transpose()) * p * cm(&b_in.matrix());
    CM2::new(m[(0, 0)], m[(0, 1)], m[(1, 0)], m[(1, 1)])
}

/// Snell refraction of unit direction `k` at a surface with unit normal `eta`
/// from real index `n1` into `n2`. Returns `None` on total internal reflection.
pub fn refract(k: &V3, eta: &V3, n1: f64, n2: f64) -> Option<V3> {
    let eta = if k.dot(eta) < 0.0 { -*eta } else { *eta };
    let mu = n1 / n2;
    let ci = k.dot(&eta);
    let disc = 1.0 - mu * mu * (1.0 - ci * ci);
    if disc < 0.0 {
        return None;
    }
    Some((k * mu + eta * (disc.sqrt() - mu * ci)).normalize())
}

/// Specular reflection of unit direction `k`.
pub fn reflect(k: &V3, eta: &V3) -> V3 {
    (k - eta * (2.0 * k.dot(eta))).normalize()
}

/// Transverse reference basis for a propagation direction: `x′` is the global
/// x axis projected perpendicular to `k` (global y if degenerate), `y′ = k × x′`.
pub fn transverse_basis(k: &V3) -> (V3, V3) {
    let mut x = V3::x() - k * k.x;
    if x.norm() < 1e-9 {
        x = V3::y() - k * k.y;
    }
    let x = x.normalize();
    (x, k.cross(&x))
}
