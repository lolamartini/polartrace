//! Thin-film interference coatings.
//!
//! * [`isotropic`] — Macleod characteristic-matrix method for isotropic stacks.
//! * [`anisotropic`] — Mansuripur's 2×2-matrix algorithm (J. Appl. Phys. 67, 6466
//!   (1990)) for stacks with arbitrary dielectric tensors (biaxial, uniaxial,
//!   absorbing, magneto-optic).
//! * [`coating`] — user-facing stack description (layers, repeats, QWOT) and
//!   dispatch to the appropriate solver.
pub mod anisotropic;
pub mod coating;
pub mod isotropic;

use crate::math::*;
use serde::Serialize;

/// Amplitude response of a coated interface in the PRT `(s,p)` bases.
///
/// `r[(i,j)]` maps incident component `j` to reflected component `i`
/// (`0 = s`, `1 = p`); likewise `t` for transmission. Amplitudes are electric
/// field amplitudes (not tangential components).
#[derive(Clone, Copy, Debug, Serialize)]
pub struct FilmJones {
    pub r: CM2,
    pub t: CM2,
    /// `n·cosθ` (normal component of the normalized wavevector) in the incident medium.
    pub q_in: C,
    /// `n·cosθ` in the exit medium (complex ⇒ evanescent / absorbing).
    pub q_out: C,
    pub n_in: C,
    pub n_out: C,
}

impl FilmJones {
    /// Power reflectance for incident Jones vector `(es, ep)`.
    pub fn reflectance(&self, es: C, ep: C) -> f64 {
        let o = self.r * nalgebra::Vector2::new(es, ep);
        (o[0].norm_sqr() + o[1].norm_sqr()) / (es.norm_sqr() + ep.norm_sqr())
    }
    /// Power transmittance (normal component of the Poynting vector) for incident
    /// Jones vector `(es, ep)`. Zero when the exit wave is evanescent.
    pub fn transmittance(&self, es: C, ep: C) -> f64 {
        let o = self.t * nalgebra::Vector2::new(es, ep);
        let fs = self.q_out.re / self.q_in.re;
        // p: Re(n* cosθ) = Re(conj(n)·q/n)
        let fp = (self.n_out.conj() * self.q_out / self.n_out).re
            / (self.n_in.conj() * self.q_in / self.n_in).re;
        (o[0].norm_sqr() * fs + o[1].norm_sqr() * fp) / (es.norm_sqr() + ep.norm_sqr())
    }
    pub fn rs(&self) -> f64 {
        self.reflectance(c(1.0, 0.0), c(0.0, 0.0))
    }
    pub fn rp(&self) -> f64 {
        self.reflectance(c(0.0, 0.0), c(1.0, 0.0))
    }
    pub fn ts(&self) -> f64 {
        self.transmittance(c(1.0, 0.0), c(0.0, 0.0))
    }
    pub fn tp(&self) -> f64 {
        self.transmittance(c(0.0, 0.0), c(1.0, 0.0))
    }
}
