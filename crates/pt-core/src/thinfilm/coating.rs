//! Coating descriptions: layers, nested repeats and quarter-wave thicknesses, so
//! that stacks with hundreds of layers (dielectric mirrors, multilayer reflective
//! polarizers for pancake lenses) are written in a few lines.
//!
//! ```
//! use pt_core::thinfilm::coating::*;
//! use pt_core::material::Material;
//! let hr = Coating::new("HR 550")
//!     .repeat(12, |c| {
//!         c.layer(Medium::iso(Material::constant(2.35)), Thickness::Qwot { at_um: 0.55 })
//!          .layer(Medium::iso(Material::constant(1.46)), Thickness::Qwot { at_um: 0.55 })
//!     })
//!     .layer(Medium::iso(Material::constant(2.35)), Thickness::Qwot { at_um: 0.55 });
//! assert_eq!(hr.layer_count(), 25);
//! ```
use super::anisotropic::{self, AnisoLayer};
use super::isotropic::{self, IsoLayer};
use super::FilmJones;
use crate::material::Material;
use crate::math::*;
use serde::{Deserialize, Serialize};

#[allow(clippy::large_enum_variant)] // materials are stored inline; layers are few
/// Optical medium of a film layer.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum Medium {
    /// Isotropic material.
    Iso(Material),
    /// Biaxial (or uniaxial) medium with principal indices `n = [n_a, n_b, n_c]`
    /// along principal axes obtained by rotating the surface frame `(x, y, normal)`
    /// with intrinsic Z-Y-Z Euler angles in degrees: `R = Rz(phi)·Ry(theta)·Rz(psi)`.
    /// With `theta = psi = 0`, `phi` is the in-plane azimuth of the `a` axis.
    Biaxial { n: [Material; 3], phi_deg: f64, theta_deg: f64, psi_deg: f64 },
    /// Explicit relative dielectric tensor in the surface frame, entries `[re, im]`
    /// (e.g. gyrotropic magneto-optic media).
    Tensor { eps: [[[f64; 2]; 3]; 3] },
}

impl Medium {
    pub fn iso(m: Material) -> Medium {
        Medium::Iso(m)
    }
    pub fn index(n: f64) -> Medium {
        Medium::Iso(Material::constant(n))
    }
    /// Uniaxial/biaxial layer with the `a` axis in the film plane at `azimuth_deg`
    /// from the surface x axis, `c` axis along the normal.
    pub fn biaxial_in_plane(na: f64, nb: f64, nc: f64, azimuth_deg: f64) -> Medium {
        Medium::Biaxial {
            n: [Material::constant(na), Material::constant(nb), Material::constant(nc)],
            phi_deg: azimuth_deg,
            theta_deg: 0.0,
            psi_deg: 0.0,
        }
    }
    /// Dielectric tensor in the surface frame at `wl_um`.
    pub fn tensor(&self, wl_um: f64) -> CM3 {
        match self {
            Medium::Iso(m) => {
                let n = m.index(wl_um);
                CM3::identity() * (n * n)
            }
            Medium::Biaxial { n, phi_deg, theta_deg, psi_deg } => {
                let r = cm(&euler_zyz(phi_deg.to_radians(), theta_deg.to_radians(), psi_deg.to_radians()));
                let d = CM3::from_diagonal(&CV3::new(
                    n[0].index(wl_um).powi(2),
                    n[1].index(wl_um).powi(2),
                    n[2].index(wl_um).powi(2),
                ));
                r * d * r.transpose()
            }
            Medium::Tensor { eps } => CM3::from_fn(|i, j| c(eps[i][j][0], eps[i][j][1])),
        }
    }
    /// Index used to convert optical to physical thickness (normal incidence,
    /// field along the first principal axis).
    pub fn reference_index(&self, wl_um: f64) -> f64 {
        match self {
            Medium::Iso(m) => m.index(wl_um).re,
            Medium::Biaxial { n, .. } => n[0].index(wl_um).re,
            Medium::Tensor { eps } => c(eps[0][0][0], eps[0][0][1]).sqrt().re,
        }
    }
    pub fn is_isotropic(&self) -> bool {
        matches!(self, Medium::Iso(_))
    }
}

/// Layer thickness specification.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub enum Thickness {
    /// Physical thickness in nanometres.
    Nm(f64),
    /// One quarter-wave optical thickness at the design wavelength (µm).
    Qwot { at_um: f64 },
    /// Optical thickness `n·d = waves · λ` at the design wavelength (µm).
    Waves { waves: f64, at_um: f64 },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Layer {
    pub medium: Medium,
    pub thickness: Thickness,
    #[serde(default)]
    pub label: String,
}

impl Layer {
    pub fn thickness_nm(&self) -> f64 {
        match self.thickness {
            Thickness::Nm(d) => d,
            Thickness::Qwot { at_um } => at_um * 1000.0 / (4.0 * self.medium.reference_index(at_um)),
            Thickness::Waves { waves, at_um } => waves * at_um * 1000.0 / self.medium.reference_index(at_um),
        }
    }
}

#[allow(clippy::large_enum_variant)] // materials are stored inline; layers are few
/// A stack element: a single layer or a repeated group (which may nest).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum StackItem {
    Layer(Layer),
    Repeat { times: usize, items: Vec<StackItem> },
}

/// A coating. Layers are listed starting from the **front** of the surface — the
/// side a ray travelling along the surface's local +z meets first.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Coating {
    pub name: String,
    pub items: Vec<StackItem>,
}

/// A coating evaluated at one wavelength (tensors and thicknesses resolved).
#[derive(Clone, Debug)]
pub struct ResolvedCoating {
    pub wl_um: f64,
    pub isotropic: bool,
    pub iso: Vec<IsoLayer>,
    pub aniso: Vec<AnisoLayer>,
}

impl ResolvedCoating {
    /// The same stack with every layer thickness multiplied by `f`.
    pub fn scaled(&self, f: f64) -> ResolvedCoating {
        let mut out = self.clone();
        for l in &mut out.iso {
            l.d_nm *= f;
        }
        for l in &mut out.aniso {
            l.d_nm *= f;
        }
        out
    }
}

impl Coating {
    pub fn new(name: &str) -> Coating {
        Coating { name: name.to_string(), items: vec![] }
    }
    /// Uncoated interface (pure Fresnel).
    pub fn none() -> Coating {
        Coating::new("uncoated")
    }
    pub fn layer(mut self, medium: Medium, thickness: Thickness) -> Coating {
        self.items.push(StackItem::Layer(Layer { medium, thickness, label: String::new() }));
        self
    }
    pub fn labeled(mut self, label: &str, medium: Medium, thickness: Thickness) -> Coating {
        self.items.push(StackItem::Layer(Layer { medium, thickness, label: label.to_string() }));
        self
    }
    /// Append `times` copies of the group built by `f`.
    pub fn repeat(mut self, times: usize, f: impl FnOnce(Coating) -> Coating) -> Coating {
        let group = f(Coating::new(""));
        self.items.push(StackItem::Repeat { times, items: group.items });
        self
    }
    /// Flattened list of layers, front first.
    pub fn flatten(&self) -> Vec<&Layer> {
        fn walk<'a>(items: &'a [StackItem], out: &mut Vec<&'a Layer>) {
            for it in items {
                match it {
                    StackItem::Layer(l) => out.push(l),
                    StackItem::Repeat { times, items } => {
                        for _ in 0..*times {
                            walk(items, out);
                        }
                    }
                }
            }
        }
        let mut out = vec![];
        walk(&self.items, &mut out);
        out
    }
    pub fn layer_count(&self) -> usize {
        self.flatten().len()
    }
    pub fn total_thickness_nm(&self) -> f64 {
        self.flatten().iter().map(|l| l.thickness_nm()).sum()
    }

    /// Resolve materials at a wavelength (do once per wavelength, reuse per ray).
    pub fn resolve(&self, wl_um: f64) -> ResolvedCoating {
        let layers = self.flatten();
        let isotropic = layers.iter().all(|l| l.medium.is_isotropic());
        let mut iso = vec![];
        let mut aniso = vec![];
        for l in layers {
            let d_nm = l.thickness_nm();
            if isotropic {
                if let Medium::Iso(m) = &l.medium {
                    iso.push(IsoLayer { n: m.index(wl_um), d_nm });
                }
            } else {
                aniso.push(AnisoLayer { eps: l.medium.tensor(wl_um), d_nm });
            }
        }
        ResolvedCoating { wl_um, isotropic, iso, aniso }
    }

    /// Convenience: resolve and evaluate for a ray direction in the surface frame.
    pub fn eval(&self, n_in: C, n_out: C, wl_um: f64, k_local: &V3, s_local: Option<&V3>) -> Result<FilmJones, String> {
        self.resolve(wl_um).eval(n_in, n_out, k_local, s_local)
    }
}

impl ResolvedCoating {
    /// Evaluate the coated interface for a ray with unit direction `k_local`
    /// expressed in the surface frame `(x, y, normal)`. A ray with
    /// `k_local.z < 0` hits the back of the surface and sees the stack reversed.
    /// `s_local` is the tracer's `ŝ` vector in the same frame (used to fix the
    /// basis at normal incidence).
    pub fn eval(&self, n_in: C, n_out: C, k_local: &V3, s_local: Option<&V3>) -> Result<FilmJones, String> {
        let reversed = k_local.z < 0.0;
        let nr = n_in.re;
        if self.isotropic {
            let alpha = nr * k_local.x.hypot(k_local.y);
            if reversed {
                let rev: Vec<IsoLayer> = self.iso.iter().rev().cloned().collect();
                Ok(isotropic::solve(n_in, &rev, n_out, self.wl_um, alpha))
            } else {
                Ok(isotropic::solve(n_in, &self.iso, n_out, self.wl_um, alpha))
            }
        } else {
            // Solver frame: z along travel. For back-side hits rotate by π about x.
            let sgn = if reversed { -1.0 } else { 1.0 };
            let (alpha, beta) = (nr * k_local.x, nr * k_local.y * sgn);
            let s_hint = s_local.map(|s| [s.x, s.y * sgn]);
            if reversed {
                let d = CM3::from_diagonal(&CV3::new(c(1.0, 0.0), c(-1.0, 0.0), c(-1.0, 0.0)));
                let rev: Vec<AnisoLayer> =
                    self.aniso.iter().rev().map(|l| AnisoLayer { eps: d * l.eps * d, d_nm: l.d_nm }).collect();
                anisotropic::solve(n_in, &rev, n_out, self.wl_um, alpha, beta, s_hint)
            } else {
                anisotropic::solve(n_in, &self.aniso, n_out, self.wl_um, alpha, beta, s_hint)
            }
        }
    }
}

/// Dielectric tensor of an isotropic gyrotropic (magneto-optic) medium:
/// `ε_ij = ε δ_ij + g·ε_ijk m_k`, i.e. for magnetization `m = ẑ`,
/// `ε_xy = −ε_yx = g` (Mansuripur's notation).
pub fn magneto_optic_tensor(eps: C, g: C, m: &V3) -> CM3 {
    let m = m.normalize();
    let z = c(0.0, 0.0);
    CM3::new(
        eps, g * m.z, -g * m.y, //
        -g * m.z, eps, g * m.x, //
        g * m.y, -g * m.x, eps,
    ) + CM3::from_element(z)
}
