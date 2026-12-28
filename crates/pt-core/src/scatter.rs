//! Surface scatter for stray-light (ghost) analysis.
//!
//! At an interface with a `scatter` model, a fraction `tis` (total integrated
//! scatter) of the power that leaves it specularly on a scattering side is taken
//! from the specular branch and sent into scattered branches. Directions are
//! sampled on a polar grid in the plane of direction cosines (β) of the surface's
//! tangent frame — `rings` × `azimuths` cells at ring mid-radii and cell
//! mid-angles (rings of equal width; for `harvey` a core disc of radius l and
//! geometrically growing rings) — and each gets the weight BSDF·cos θ·dΩ =
//! BSDF·dA_β of its cell (BSDF at the mid-radius),
//! normalized over the propagating cells (|β| < 1) so the scattered power is
//! exactly `tis` times the specular power:
//! * `lambertian`: constant BSDF, grid centered on β = 0 out to |β| = 1;
//! * `gaussian`: BSDF ∝ exp(−|β − β₀|²/(2σ²)), σ = sin `sigma_deg`, centered on
//!   the specular direction β₀ out to 3σ;
//! * `harvey`: BSDF ∝ (1 + (|β − β₀|/l)²)^(s/2) (s < 0, `slope`; l = `rolloff`,
//!   default 0.01), centered on β₀ out to |β − β₀| = 1 + |β₀|.
//!
//! Scattered light keeps the specular Jones matrix (a polarization-preserving
//! model); `depolarization` (0…1) is carried along each path as the fraction of
//! its light that a scattering event has depolarized, and reported, but it does
//! not change powers.
use crate::math::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Scatter {
    pub model: String,
    /// Fraction of the specular power scattered (each scattering side).
    pub tis: f64,
    /// `reflect`, `transmit` or `both` (default: `reflect` on mirrors, else `both`).
    #[serde(default)]
    pub side: Option<String>,
    #[serde(default)]
    pub sigma_deg: Option<f64>,
    #[serde(default)]
    pub slope: Option<f64>,
    #[serde(default)]
    pub rolloff: Option<f64>,
    #[serde(default)]
    pub depolarization: f64,
    #[serde(default)]
    pub rings: Option<usize>,
    #[serde(default)]
    pub azimuths: Option<usize>,
}

impl Scatter {
    /// Does this model scatter on the reflected (`true`) or transmitted side?
    pub fn applies(&self, reflected: bool, mirror: bool) -> bool {
        match self.side.as_deref() {
            Some("reflect") => reflected,
            Some("transmit") => !reflected,
            Some("both") => true,
            _ => reflected || !mirror,
        }
    }
}

/// Scattered directions and weights (summing to 1) about the specular direction
/// `k_spec` leaving a surface with unit normal `eta` (either sign) and local x
/// axis `xref` (global).
pub fn directions(sc: &Scatter, k_spec: &V3, eta: &V3, xref: &V3) -> Vec<(V3, f64)> {
    let mut t1 = xref - eta * eta.dot(xref);
    if t1.norm() < 1e-9 {
        let y = eta.cross(&V3::x());
        t1 = if y.norm() > 1e-9 { y } else { eta.cross(&V3::y()) };
    }
    let t1 = t1.normalize();
    let t2 = eta.cross(&t1);
    let sgn = if k_spec.dot(eta) >= 0.0 { 1.0 } else { -1.0 };
    let b0 = (k_spec.dot(&t1), k_spec.dot(&t2));
    let rings = sc.rings.unwrap_or(4).clamp(1, 64);
    let az = sc.azimuths.unwrap_or(12).clamp(1, 128);
    let (cx, cy, rmax): (f64, f64, f64);
    let bsdf: Box<dyn Fn(f64) -> f64> = match sc.model.as_str() {
        "gaussian" => {
            let s = sc.sigma_deg.unwrap_or(2.0).to_radians().sin().max(1e-9);
            cx = b0.0;
            cy = b0.1;
            rmax = 3.0 * s;
            Box::new(move |r: f64| (-(r * r) / (2.0 * s * s)).exp())
        }
        "harvey" => {
            let sl = sc.slope.unwrap_or(-2.0);
            let l = sc.rolloff.unwrap_or(0.01).max(1e-9);
            cx = b0.0;
            cy = b0.1;
            rmax = 1.0 + b0.0.hypot(b0.1);
            Box::new(move |r: f64| (1.0 + (r / l) * (r / l)).powf(0.5 * sl))
        }
        _ => {
            cx = 0.0;
            cy = 0.0;
            rmax = 1.0;
            Box::new(|_r: f64| 1.0)
        }
    };
    // ring edges: uniform, or for the Harvey model a core disc of radius l and
    // geometric rings out to rmax (its power is concentrated near specular)
    let edges: Vec<f64> = if sc.model == "harvey" && rings > 1 {
        let l = sc.rolloff.unwrap_or(0.01).max(1e-9).min(rmax);
        std::iter::once(0.0).chain((0..rings).map(|k| l * (rmax / l).powf(k as f64 / (rings - 1) as f64))).collect()
    } else {
        (0..=rings).map(|k| rmax * k as f64 / rings as f64).collect()
    };
    let dphi = 2.0 * std::f64::consts::PI / az as f64;
    let mut out = vec![];
    let mut sum = 0.0;
    for i in 0..rings {
        let (lo, hi) = (edges[i], edges[i + 1]);
        let r = 0.5 * (lo + hi);
        let w = bsdf(r) * 0.5 * (hi * hi - lo * lo) * dphi;
        for j in 0..az {
            let ph = (j as f64 + 0.5) * dphi;
            let (bx, by) = (cx + r * ph.cos(), cy + r * ph.sin());
            let b2 = bx * bx + by * by;
            if b2 >= 1.0 {
                continue;
            }
            let k = t1 * bx + t2 * by + eta * (sgn * (1.0 - b2).sqrt());
            out.push((k, w));
            sum += w;
        }
    }
    if sum > 0.0 {
        for o in out.iter_mut() {
            o.1 /= sum;
        }
    }
    out
}
