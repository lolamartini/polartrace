//! Stress birefringence: a spatially varying, weak linear birefringence in the
//! glass between a refracting surface and the next one (mounting forces,
//! residual annealing stress, thermal gradients).
//!
//! The medium stays isotropic for ray directions; along each ray segment the
//! polarization picks up a linear retarder per unit length. The birefringence is
//! given as an optical path difference per length in **nm/cm** (the unit of glass
//! stress-birefringence specifications), Δn = b·10⁻⁷, with its **slow axis** in
//! the plane of the row's local x–y axes:
//! * `uniform`: b everywhere, slow axis at `angle_deg` from local x;
//! * `radial`: b(r) = `nm_per_cm`·(r/R)^`power` with r the distance from the
//!   local z axis and R = `radius` (mm); slow axis radial for b > 0, tangential
//!   for b < 0 (the classic pattern of an annealed or edge-heated disc).
//!
//! A segment of length L is cut into [`STEPS`] equal parts; each part is the
//! 3×3 retarder `P = k kᵀ + e^{iδ/2} a aᵀ + e^{−iδ/2} b bᵀ` (the engine's
//! phase convention, as in its crystal and thin-film solvers) (a: slow axis
//! projected transverse to the ray, b = k × a, δ = 2π·Δn·ℓ/λ at the part's
//! midpoint), and the parts are multiplied in order. The mean phase is
//! unchanged, so the optical path length is too.
use crate::math::*;
use serde::{Deserialize, Serialize};

/// Sub-steps per ray segment (exact for `uniform`).
pub const STEPS: usize = 8;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Stress {
    /// `uniform` or `radial`.
    pub kind: String,
    /// Birefringence (nm/cm): the uniform value, or the value at `radius`.
    pub nm_per_cm: f64,
    /// `uniform`: slow-axis azimuth from local x (degrees).
    #[serde(default)]
    pub angle_deg: f64,
    /// `radial`: normalising radius R (mm); default 10.
    #[serde(default)]
    pub radius: Option<f64>,
    /// `radial`: exponent of r/R; default 2.
    #[serde(default)]
    pub power: Option<f64>,
}

impl Stress {
    pub fn check(&self) -> Result<(), String> {
        match self.kind.as_str() {
            "uniform" => Ok(()),
            "radial" => {
                if self.radius.map(|r| r > 0.0).unwrap_or(true) && self.power.map(|p| p >= 0.0).unwrap_or(true) {
                    Ok(())
                } else {
                    Err("stress: radius must be positive and power ≥ 0".into())
                }
            }
            k => Err(format!("unknown stress kind '{k}'")),
        }
    }
    /// Signed birefringence b (nm/cm) and the slow axis (local, unit, in x–y) at local point (x, y).
    pub fn local(&self, x: f64, y: f64) -> (f64, V3) {
        match self.kind.as_str() {
            "radial" => {
                let rr = x.hypot(y);
                if rr < 1e-12 {
                    return (0.0, V3::x());
                }
                let r0 = self.radius.unwrap_or(10.0);
                let p = self.power.unwrap_or(2.0);
                (self.nm_per_cm * (rr / r0).powf(p), V3::new(x / rr, y / rr, 0.0))
            }
            _ => {
                let a = self.angle_deg.to_radians();
                (self.nm_per_cm, V3::new(a.cos(), a.sin(), 0.0))
            }
        }
    }
}

/// PRT matrix of the stressed segment from `a` to `b` (global, mm) for a ray of
/// direction `k`, in the frame of the row (`rot`, `origin`), at `wl_um`.
pub fn segment_prt(s: &Stress, rot: &M3, origin: &V3, a: &V3, b: &V3, k: &V3, wl_um: f64) -> CM3 {
    let len = (b - a).norm();
    let n = if s.kind == "uniform" { 1 } else { STEPS };
    let rt = rot.transpose();
    let mut p = CM3::identity();
    for j in 0..n {
        let f = (j as f64 + 0.5) / n as f64;
        let m = rt * (a + (b - a) * f - origin);
        let (bb, ax_l) = s.local(m.x, m.y);
        let ax = rot * ax_l;
        let tr = ax - k * k.dot(&ax);
        let tn = tr.norm();
        if tn < 1e-12 || bb == 0.0 {
            continue;
        }
        let u = tr / tn;
        let v = k.cross(&u);
        let delta = 2.0 * std::f64::consts::PI * bb * 1e-7 * (len / n as f64) * 1000.0 / wl_um;
        // the engine's phase convention: a slower wave gets e^{+iδ/2} (as in the crystal and thin-film solvers)
        let (es, ef) = (c((0.5 * delta).cos(), (0.5 * delta).sin()), c((0.5 * delta).cos(), -(0.5 * delta).sin()));
        let mut q = CM3::zeros();
        for r in 0..3 {
            for cc in 0..3 {
                q[(r, cc)] = c(k[r] * k[cc], 0.0) + es * (u[r] * u[cc]) + ef * (v[r] * v[cc]);
            }
        }
        p = q * p;
    }
    p
}
