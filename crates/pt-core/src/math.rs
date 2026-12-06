//! Small fixed-size linear-algebra aliases and helpers.
use nalgebra::{Matrix2, Matrix3, Vector3};
pub use num_complex::Complex64 as C;

pub type V3 = Vector3<f64>;
pub type M3 = Matrix3<f64>;
pub type CV3 = Vector3<C>;
pub type CM3 = Matrix3<C>;
pub type CM2 = Matrix2<C>;

#[inline]
pub fn c(re: f64, im: f64) -> C {
    C::new(re, im)
}

/// Promote a real vector to complex.
#[inline]
pub fn cv(v: &V3) -> CV3 {
    CV3::new(c(v.x, 0.0), c(v.y, 0.0), c(v.z, 0.0))
}

/// Promote a real 3×3 matrix to complex.
#[inline]
pub fn cm(m: &M3) -> CM3 {
    m.map(|x| c(x, 0.0))
}

/// Bilinear (non-conjugating) cross product of complex 3-vectors.
#[inline]
pub fn ccross(a: &CV3, b: &CV3) -> CV3 {
    CV3::new(
        a.y * b.z - a.z * b.y,
        a.z * b.x - a.x * b.z,
        a.x * b.y - a.y * b.x,
    )
}

/// Bilinear (non-conjugating) dot product.
#[inline]
pub fn cdot(a: &CV3, b: &CV3) -> C {
    a.x * b.x + a.y * b.y + a.z * b.z
}

/// Inverse of a complex 2×2 matrix (None if singular).
#[inline]
pub fn inv2(m: &CM2) -> Option<CM2> {
    let det = m[(0, 0)] * m[(1, 1)] - m[(0, 1)] * m[(1, 0)];
    if det.norm() < 1e-300 {
        return None;
    }
    Some(CM2::new(m[(1, 1)], -m[(0, 1)], -m[(1, 0)], m[(0, 0)]) / det)
}

/// A deterministic unit vector perpendicular to `v`.
pub fn any_perpendicular(v: &V3) -> V3 {
    let a = if v.x.abs() < 0.9 { V3::x() } else { V3::y() };
    v.cross(&a).normalize()
}

/// Principal square root with the branch chosen so a forward wave decays:
/// `Im ≥ 0`, and `Re ≥ 0` when the imaginary part is negligible.
#[inline]
/// `sqrt_forward` with its magnitude floored at 1e-12: the normal wavevector
/// component of a wave at exactly grazing incidence or at a critical angle is
/// 0, and the p admittance N²/q would divide by it. The floor keeps every
/// coefficient finite and continuous (R → 1, T → 0 at grazing incidence).
pub fn q_floor(z: C) -> C {
    let s = sqrt_forward(z);
    if s.norm() < 1e-12 { C::new(1e-12, 0.0) } else { s }
}

pub fn sqrt_forward(z: C) -> C {
    let mut s = z.sqrt();
    if s.im < 0.0 || (s.im.abs() <= 1e-14 * s.norm().max(1e-300) && s.re < 0.0) {
        s = -s;
    }
    s
}

/// Rotation matrix from intrinsic Z-Y-Z Euler angles (radians):
/// `R = Rz(phi)·Ry(theta)·Rz(psi)`. Columns are the rotated axes in the fixed frame.
pub fn euler_zyz(phi: f64, theta: f64, psi: f64) -> M3 {
    rot_z(phi) * rot_y(theta) * rot_z(psi)
}
pub fn rot_z(a: f64) -> M3 {
    let (s, c) = a.sin_cos();
    M3::new(c, -s, 0.0, s, c, 0.0, 0.0, 0.0, 1.0)
}
pub fn rot_y(a: f64) -> M3 {
    let (s, c) = a.sin_cos();
    M3::new(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c)
}
pub fn rot_x(a: f64) -> M3 {
    let (s, c) = a.sin_cos();
    M3::new(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c)
}
