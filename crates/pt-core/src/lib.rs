//! # pt-core
//!
//! Core of a 3-D polarization ray tracer.
//!
//! ## Conventions (used everywhere in this crate)
//!
//! * **Time dependence** `exp[i(k·r − ωt)]` ("decreasing phase" convention, as in
//!   Chipman/Lam/Young *Polarized Light and Optical Systems* and Mansuripur 1990).
//!   Complex index is `N = n + iκ` with `κ ≥ 0` for absorption.
//!   Macleod's textbook uses the opposite sign (`N = n − ik`); every Macleod
//!   formula here is the complex conjugate of the printed one.
//! * **Local bases** (Chipman PRT calculus). With surface normal `η` oriented so
//!   `k̂·η > 0`:  `ŝ = k̂×η / |k̂×η|`, `p̂ = k̂×ŝ`, exiting `ŝ' = ŝ`, `p̂' = k̂'×ŝ`.
//!   `(ŝ, p̂, k̂)` is right handed. In this basis the Fresnel coefficients at
//!   normal incidence obey `r_s = −r_p`.
//! * **Jones vectors** are ordered `(E_s, E_p)`; Jones matrices map
//!   `(E_s,E_p)_in → (E_s,E_p)_out`. Stokes `S1 = |E_s|² − |E_p|²`,
//!   `S3 > 0` for right-circular light (`(1, −i)/√2`).
//! * Lengths: wavelengths in **micrometres**, film thicknesses in **nanometres**,
//!   system geometry in **millimetres**.

// House style, kept on purpose:
// * `!(x > 0.0)` and friends are how this code rejects NaN together with out-of-range values;
// * numerical kernels index several arrays with one loop variable;
// * the physics routines take the arguments the formulas take.
#![allow(clippy::neg_cmp_op_on_partial_ord, clippy::needless_range_loop, clippy::too_many_arguments, clippy::type_complexity)]

pub mod analysis;
pub mod batch;
pub mod clock;
pub mod crystal;
pub mod depol;
pub mod freeform;
pub mod grin;
pub mod hprec;
pub mod material;
pub mod par;
pub mod math;
pub mod mesh;
pub mod nonseq;
pub mod polarization;
pub mod prt;
pub mod rcwa;
pub mod riidb;
pub mod stress;
pub mod scatter;
pub mod ray;
pub mod reduce;
pub mod surface;
pub mod system;
pub mod thinfilm;
pub mod validation;

pub use math::{c, C, CM2, CM3, CV3, M3, V3};
