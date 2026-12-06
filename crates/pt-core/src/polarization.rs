//! Jones / Mueller algebra and polarization metrics.
use crate::math::*;
use nalgebra::{Matrix4, Vector4};

pub type Mueller = Matrix4<f64>;
pub type Stokes = Vector4<f64>;

/// Convert a Jones matrix (acting on `(E_s, E_p)`) to its Mueller matrix.
///
/// `M = A (J ⊗ J*) A⁻¹` with Stokes definition
/// `S = (|Es|²+|Ep|², |Es|²−|Ep|², 2Re(Es Ep*), 2Im(Es Ep*))` such that
/// right-circular `(1,−i)/√2` gives `S3 = +1` in the `exp[i(kz−ωt)]` convention.
pub fn jones_to_mueller(j: &CM2) -> Mueller {
    let i = c(0.0, 1.0);
    let o = c(1.0, 0.0);
    let z = c(0.0, 0.0);
    // rows act on (EsEs*, EsEp*, EpEs*, EpEp*)
    let a = Matrix4::<C>::new(
        o, z, z, o, //
        o, z, z, -o, //
        z, o, o, z, //
        z, -i, i, z,
    );
    let ainv = a.adjoint() * c(0.5, 0.0);
    let jc = j.map(|x| x.conj());
    let k = j.kronecker(&jc);
    (a * k * ainv).map(|x| x.re)
}

/// Stokes vector of a Jones vector `(E_s, E_p)`.
pub fn stokes(es: C, ep: C) -> Stokes {
    let s3 = 2.0 * (es * ep.conj()).im;
    Stokes::new(
        es.norm_sqr() + ep.norm_sqr(),
        es.norm_sqr() - ep.norm_sqr(),
        2.0 * (es * ep.conj()).re,
        s3,
    )
}

/// Singular values (σ1 ≥ σ2) of a 2×2 complex matrix, in closed form.
pub fn singular_values2(j: &CM2) -> (f64, f64) {
    let f: f64 = j.iter().map(|x| x.norm_sqr()).sum();
    let det = (j[(0, 0)] * j[(1, 1)] - j[(0, 1)] * j[(1, 0)]).norm();
    let disc = (f * f - 4.0 * det * det).max(0.0).sqrt();
    (((f + disc) / 2.0).sqrt(), ((f - disc).max(0.0) / 2.0).sqrt())
}

/// Diattenuation `D = (Tmax − Tmin)/(Tmax + Tmin)` of a Jones matrix, from the
/// Hermitian matrix `H = J†J` (well conditioned near `D = 0`).
pub fn diattenuation(j: &CM2) -> f64 {
    let h00 = j[(0, 0)].norm_sqr() + j[(1, 0)].norm_sqr();
    let h11 = j[(0, 1)].norm_sqr() + j[(1, 1)].norm_sqr();
    let h01 = j[(0, 0)].conj() * j[(0, 1)] + j[(1, 0)].conj() * j[(1, 1)];
    if h00 + h11 == 0.0 {
        0.0
    } else {
        ((h00 - h11).powi(2) + 4.0 * h01.norm_sqr()).sqrt() / (h00 + h11)
    }
}

/// Unpolarized-light power throughput `(Tmax + Tmin)/2` of a Jones matrix
/// (amplitude part only — multiply by the n·cosθ factor separately).
pub fn mean_intensity(j: &CM2) -> f64 {
    j.iter().map(|x| x.norm_sqr()).sum::<f64>() / 2.0
}

/// Unitary factor `U` of the polar decomposition `J = U·H` (H Hermitian ≥ 0).
pub fn polar_unitary(j: &CM2) -> CM2 {
    // H = sqrt(J†J); closed form sqrt of 2x2 Hermitian PSD: (A + sqrt(det)I)/sqrt(tr + 2 sqrt(det))
    let a = j.adjoint() * j;
    let det = (a[(0, 0)] * a[(1, 1)] - a[(0, 1)] * a[(1, 0)]).re.max(0.0);
    let s = det.sqrt();
    let tr = (a[(0, 0)] + a[(1, 1)]).re;
    let t = (tr + 2.0 * s).max(1e-300).sqrt();
    let h = (a + CM2::identity() * c(s, 0.0)) / c(t, 0.0);
    match inv2(&h) {
        Some(hi) => j * hi,
        None => *j,
    }
}

/// Retardance (radians, 0..π) of a Jones matrix: the phase difference between
/// the eigenvalues of the unitary part of its polar decomposition.
/// Returns NaN when the matrix is singular (a perfect polarizer has no defined
/// retardance).
pub fn retardance(j: &CM2) -> f64 {
    if 1.0 - diattenuation(j) < 1e-9 {
        return f64::NAN;
    }
    let u = polar_unitary(j);
    let det = u[(0, 0)] * u[(1, 1)] - u[(0, 1)] * u[(1, 0)];
    // V = U/√det ∈ SU(2) = [[a, b], [−b*, a*]]: cos(δ/2) = |Re a|, sin(δ/2) = √(Im a² + |b|²)
    let rt = det.sqrt();
    let a = (u[(0, 0)] / rt + (u[(1, 1)] / rt).conj()) * 0.5;
    let b = (u[(0, 1)] / rt - (u[(1, 0)] / rt).conj()) * 0.5;
    2.0 * (a.im * a.im + b.norm_sqr()).sqrt().atan2(a.re.abs())
}

/// Orientation ψ and ellipticity angle χ (radians) of the polarization ellipse of
/// a Jones vector `(E_a, E_b)`; ψ measured from the `a` axis toward `b`.
pub fn ellipse(ea: C, eb: C) -> (f64, f64) {
    let s0 = ea.norm_sqr() + eb.norm_sqr();
    let s1 = ea.norm_sqr() - eb.norm_sqr();
    let s2 = 2.0 * (ea.conj() * eb).re;
    let s3 = 2.0 * (ea * eb.conj()).im;
    let psi = 0.5 * s2.atan2(s1);
    let chi = 0.5 * (s3 / s0.max(1e-300)).clamp(-1.0, 1.0).asin();
    (psi, chi)
}

/// Depolarization index of a Mueller matrix (1 for non-depolarizing).
pub fn depolarization_index(m: &Mueller) -> f64 {
    let sum: f64 = m.iter().map(|x| x * x).sum();
    let m00 = m[(0, 0)];
    ((sum - m00 * m00) / (3.0 * m00 * m00)).sqrt()
}
