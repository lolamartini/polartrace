//! Gradient-index (GRIN) media: the glass after a surface whose index varies
//! with position,
//!
//! n(x, y, z) = n₀ + nr2·r² + nr4·r⁴ + nr6·r⁶ + nz1·z + nz2·z² + nz3·z³,
//!
//! in the local frame of the surface the medium follows (r² = x² + y², z from
//! its vertex), with n₀ the base material's index at the wavelength (so the
//! base glass sets the dispersion). This is the form of Zemax's Gradient 1 and
//! Gradient 5 media without their wavelength terms.
//!
//! Rays are integrated with the fourth-order Runge–Kutta scheme of Sharma,
//! Kumar & Ghatak (Appl. Opt. 21, 984, 1982) for the ray equation
//! d²R/dt² = n∇n, with T = n·dR/ds and dt = ds/n, at a fixed step
//! Δt = `step_mm`/n₀. The step that crosses the next surface is shortened by
//! bisection until the chord meets the surface. Path length and optical path
//! (∫n ds, Simpson's rule on each chord) are summed per step. The polarization
//! is parallel-transported: each step contributes the smallest rotation taking
//! the old ray direction to the new one, which is the discrete form of the
//! transport along the curved ray (no retardance, no diattenuation).
use crate::math::*;
use crate::surface::Surface;
use serde::{Deserialize, Serialize};

/// Default integration step (mm of path).
pub const STEP_MM: f64 = 0.05;
/// Upper bound on the number of steps in one medium.
pub const MAX_STEPS: usize = 400_000;
/// Bisection steps when the ray crosses the next surface.
pub const BISECT: usize = 60;
/// Record a drawing point every this many steps (at most [`VIA_MAX`]).
pub const VIA_EVERY: usize = 8;
pub const VIA_MAX: usize = 2000;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
pub struct Grin {
    #[serde(default)]
    pub nr2: f64,
    #[serde(default)]
    pub nr4: f64,
    #[serde(default)]
    pub nr6: f64,
    #[serde(default)]
    pub nz1: f64,
    #[serde(default)]
    pub nz2: f64,
    #[serde(default)]
    pub nz3: f64,
    /// Integration step along the ray (mm); default [`STEP_MM`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step_mm: Option<f64>,
}

impl Grin {
    /// Index at a local point, for base index `n0`.
    pub fn index(&self, n0: f64, p: &V3) -> f64 {
        let r2 = p.x * p.x + p.y * p.y;
        let z = p.z;
        n0 + r2 * (self.nr2 + r2 * (self.nr4 + r2 * self.nr6)) + z * (self.nz1 + z * (self.nz2 + z * self.nz3))
    }
    /// n∇n at a local point.
    fn d(&self, n0: f64, p: &V3) -> V3 {
        let r2 = p.x * p.x + p.y * p.y;
        let z = p.z;
        let n = self.index(n0, p);
        let gr = 2.0 * self.nr2 + r2 * (4.0 * self.nr4 + r2 * 6.0 * self.nr6);
        let gz = self.nz1 + z * (2.0 * self.nz2 + z * 3.0 * self.nz3);
        V3::new(n * gr * p.x, n * gr * p.y, n * gz)
    }
    /// One Sharma–Kumar–Ghatak step of size `dt`.
    fn step(&self, n0: f64, r: &V3, t: &V3, dt: f64) -> (V3, V3) {
        let a = self.d(n0, r) * dt;
        let b = self.d(n0, &(r + t * (dt / 2.0) + a * (dt / 8.0))) * dt;
        let c = self.d(n0, &(r + t * dt + b * (dt / 2.0))) * dt;
        let r1 = r + (t + (a + b * 2.0) / 6.0) * dt;
        let t1 = t + (a + b * 4.0 + c) / 6.0;
        (r1, t1)
    }
}

/// Smallest rotation taking unit vector `a` to unit vector `b`.
pub fn rotation_between(a: &V3, b: &V3) -> M3 {
    let v = a.cross(b);
    let c = a.dot(b);
    if 1.0 + c < 1e-15 {
        return M3::identity();
    }
    let k = M3::new(0.0, -v.z, v.y, v.z, 0.0, -v.x, -v.y, v.x, 0.0);
    M3::identity() + k + (k * k) / (1.0 + c)
}

/// A ray carried through a GRIN medium to the next surface.
pub struct Segment {
    /// Path length along the curved ray (mm).
    pub arc: f64,
    /// Optical path ∫n ds (mm).
    pub opl: f64,
    /// Intercept and normal in the target surface's local frame.
    pub p_l: V3,
    pub n_l: V3,
    /// Direction at the intercept (global).
    pub k_end: V3,
    /// Index at the intercept.
    pub n_end: f64,
    /// Parallel transport of the transverse field (global).
    pub transport: M3,
    /// Points along the path (global), every [`VIA_EVERY`] steps, for drawing.
    pub via: Vec<V3>,
}

/// Does the chord from `a` to `b` (GRIN frame) meet `target`? Returns the
/// distance along it with the target-local intercept and normal.
fn chord_hit(rot: &M3, org: &V3, target: &Surface, a: &V3, b: &V3) -> Option<(f64, V3, V3, V3)> {
    let d = b - a;
    let len = d.norm();
    if len <= 0.0 {
        return None;
    }
    let u = d / len;
    let tt = target.rotation.transpose();
    let o = tt * (org + rot * a - target.origin);
    let du = tt * (rot * u);
    let (t, p, n) = target.intersect_local(&o, &du)?;
    if t >= 0.0 && t <= len { Some((t, p, n, u)) } else { None }
}

/// Carry a ray from global point `r`, direction `k`, through the GRIN medium
/// `g` of the surface at (`rot`, `org`), base index `n0`, to `target`.
pub fn propagate(g: &Grin, rot: &M3, org: &V3, n0: f64, r: &V3, k: &V3, target: &Surface) -> Option<Segment> {
    let rt = rot.transpose();
    let mut p = rt * (r - org);
    let mut kd = rt * k;
    let mut t = kd * g.index(n0, &p);
    let dt = g.step_mm.filter(|s| *s > 0.0).unwrap_or(STEP_MM) / n0;
    let (mut arc, mut opl) = (0.0, 0.0);
    let mut tr = M3::identity();
    let mut via = vec![];
    for it in 0..MAX_STEPS {
        let (p1, t1) = g.step(n0, &p, &t, dt);
        if chord_hit(rot, org, target, &p, &p1).is_some() {
            let (mut lo, mut hi) = (0.0, 1.0);
            for _ in 0..BISECT {
                let mid = 0.5 * (lo + hi);
                let (pm, _) = g.step(n0, &p, &t, dt * mid);
                if chord_hit(rot, org, target, &p, &pm).is_some() {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            let (ph, th) = g.step(n0, &p, &t, dt * hi);
            let (s, p_l, n_l, u) = chord_hit(rot, org, target, &p, &ph)?;
            let pe = p + u * s;
            let ne = g.index(n0, &pe);
            opl += s * (g.index(n0, &p) + 4.0 * g.index(n0, &(p + u * (s / 2.0))) + ne) / 6.0;
            arc += s;
            let ke = th / th.norm();
            tr = rotation_between(&kd, &ke) * tr;
            return Some(Segment { arc, opl, p_l, n_l, k_end: rot * ke, n_end: ne, transport: rot * tr * rt, via });
        }
        let d = p1 - p;
        let len = d.norm();
        opl += len * (g.index(n0, &p) + 4.0 * g.index(n0, &((p + p1) / 2.0)) + g.index(n0, &p1)) / 6.0;
        arc += len;
        let k1 = t1 / t1.norm();
        tr = rotation_between(&kd, &k1) * tr;
        p = p1;
        t = t1;
        kd = k1;
        if (it + 1) % VIA_EVERY == 0 && via.len() < VIA_MAX {
            via.push(org + rot * p);
        }
    }
    None
}
