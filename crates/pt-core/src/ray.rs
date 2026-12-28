//! Rays and the per-surface record kept while tracing.
use crate::math::*;
use crate::polarization::Mueller;
use crate::prt::Basis;
use serde::Serialize;

/// A geometric ray in global coordinates.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Ray {
    /// Position (mm).
    pub r: V3,
    /// Unit propagation direction. The wavevector is `k = (2π n / λ)·k̂`.
    pub k: V3,
    /// Vacuum wavelength (µm).
    pub wavelength_um: f64,
}

impl Ray {
    pub fn new(r: V3, k: V3, wavelength_um: f64) -> Ray {
        Ray { r, k: k.normalize(), wavelength_um }
    }
    /// Wavevector magnitude in a medium of real index `n` (rad/µm).
    pub fn wavenumber(&self, n: f64) -> f64 {
        2.0 * std::f64::consts::PI * n / self.wavelength_um
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Interaction {
    Refract,
    Reflect,
    /// Total internal reflection at a nominally refracting surface.
    Tir,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum RayStatus {
    Ok,
    Missed { surface: usize },
    Vignetted { surface: usize },
    CoatingError { surface: usize },
    /// The traced wave cannot leave the surface: TIR at a crystal face or an evanescent crystal mode.
    Evanescent { surface: usize },
    /// A combination the tracer does not model (e.g. a mirror or coating touching a crystal).
    Unsupported { surface: usize },
    /// Stopped by a surface whose mode is `absorb`.
    Absorbed { surface: usize },
}

/// Everything recorded at one ray–surface interaction.
#[derive(Clone, Debug, Serialize)]
pub struct RayHit {
    pub surface: usize,
    pub interaction: Interaction,
    /// Intercept position, global (mm).
    pub r: V3,
    /// Unit surface normal at the intercept, oriented along the incident ray.
    pub normal: V3,
    /// Unit propagation direction before / after the interaction.
    pub k_in: V3,
    pub k_out: V3,
    /// Complex refractive indices on the incident and exit sides.
    pub n_in: C,
    pub n_out: C,
    /// Angles of incidence and exitance (radians).
    pub aoi: f64,
    pub aoe: f64,
    /// Local `(ŝ, p̂, k̂)` bases before and after.
    pub basis_in: Basis,
    pub basis_out: Basis,
    /// Jones matrix of this interaction in the local `(s,p)` bases.
    pub jones: CM2,
    /// Polarization ray tracing matrix of this interaction.
    pub prt: CM3,
    /// Cumulative PRT from the first surface through this one.
    pub prt_cum: CM3,
    /// Geometric (parallel transport) matrix for this interaction and cumulative.
    pub q: M3,
    pub q_cum: M3,
    /// Cumulative Jones matrix: first-surface `(s,p)` → this surface's exit `(s,p′)`.
    pub jones_cum: CM2,
    /// Ratio of Poynting flux to squared field amplitude across this interface
    /// (`n_out cosθ_out / n_in cosθ_in`); cumulative product in `flux_factor_cum`.
    pub flux_factor: f64,
    pub flux_factor_cum: f64,
    /// Geometric path from the previous point (mm) and optical path (mm).
    pub path: f64,
    pub opl: f64,
    pub opl_cum: f64,
    /// Points along a curved path (gradient-index media) before this intercept.
    #[serde(skip)]
    pub via: Vec<V3>,
}

impl RayHit {
    /// The Mueller matrix of this interaction, from `jones` (computed when asked: most traces never
    /// need it; zero in a geometric trace, as `jones` is).
    pub fn mueller(&self) -> Mueller {
        crate::polarization::jones_to_mueller(&self.jones)
    }

    /// The cumulative Mueller matrix, from `jones_cum`.
    pub fn mueller_cum(&self) -> Mueller {
        crate::polarization::jones_to_mueller(&self.jones_cum)
    }
}

/// A traced ray: starting ray, the list of interactions, and the final state.
#[derive(Clone, Debug, Serialize)]
pub struct RayPath {
    pub start: Ray,
    pub hits: Vec<RayHit>,
    pub status: RayStatus,
    /// Ray leaving the last surface.
    pub end: Ray,
}

impl RayPath {
    pub fn ok(&self) -> bool {
        self.status == RayStatus::Ok
    }
    pub fn last(&self) -> Option<&RayHit> {
        self.hits.last()
    }
    /// Polyline of the ray path (start point + every intercept).
    pub fn points(&self) -> Vec<V3> {
        std::iter::once(self.start.r).chain(self.hits.iter().flat_map(|h| h.via.iter().copied().chain(std::iter::once(h.r)))).collect()
    }
    /// Unpolarized-input power transmission through the whole path.
    pub fn transmission_unpolarized(&self) -> f64 {
        match self.last() {
            Some(h) => crate::polarization::mean_intensity(&h.jones_cum) * h.flux_factor_cum,
            None => 1.0,
        }
    }
}
