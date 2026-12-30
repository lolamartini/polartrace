//! Batch geometric tracer at a chosen floating-point precision.
//!
//! The same ray paths as [`crate::system::PreparedSystem::trace_geometric`] for
//! the common subset of systems (planes, conics, even aspheres, biconics, XY
//! polynomial and Zernike freeforms and Q-con aspheres in any pose,
//! apertures, mirrors, total internal reflection, absorbing and pass-through
//! surfaces, real isotropic media), with every operation done in a [`Real`]
//! type: `f32`, `df64`, `f64`, `qf128` or `dd` (see [`crate::hprec`]). Rays
//! carry only position, direction and optical path, which is what spot
//! diagrams, ray fans and optical path differences need.
//!
//! This is the CPU side of the GPU backend (`pt-gpu`): its WGSL kernel is a
//! line-by-line port of [`trace_one`], so a CPU run in `f32`, `df64` or
//! `qf128` is the reference a GPU run is checked against.
use crate::hprec::{Dd, Df, Precision, Qf, Real};
use crate::ray::Ray;
use crate::surface::{Aperture, Behaviour, Mode, Shape};
use crate::system::PreparedSystem;

mod lanes;

/// Most even-asphere coefficients (a4 … a26) the batch tracer takes.
pub const MAX_COEFFS: usize = 12;
/// Highest power of x or y in a polynomial (and expanded Zernike) surface.
pub const MAX_DEGREE: usize = crate::freeform::MAX_MONOMIAL_DEGREE as usize;
/// Most Q-con coefficients the batch tracer takes.
pub const MAX_QCON: usize = 30;
/// Most triangles in one mesh surface.
pub const MAX_MESH_TRIANGLES: usize = 4_000_000;

/// Surface shapes the batch tracer handles.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Plane = 0,
    Conic = 1,
    EvenAsphere = 2,
    /// Conic base plus Σ a·xⁱyʲ: XY polynomials, and Zernike freeforms expanded into monomials.
    Poly = 3,
    Biconic = 4,
    Qcon = 5,
    /// A triangle mesh, with its bounding-volume hierarchy.
    Mesh = 6,
}

/// A triangle mesh for the batch tracer: the triangles in BVH order (nine coordinates and the
/// original index each) and the BVH nodes.
#[derive(Clone, Debug)]
pub struct BatchMesh {
    pub tris: Vec<[f64; 9]>,
    pub ids: Vec<u32>,
    pub nodes: Vec<BatchNode>,
}

/// A BVH node: its box, then a leaf's triangles (`start`, `len`) or an inner node's children
/// (`left`, `right`; `left` is [`NO_CHILD`] for a leaf).
#[derive(Clone, Copy, Debug)]
pub struct BatchNode {
    pub lo: [f64; 3],
    pub hi: [f64; 3],
    pub start: u32,
    pub len: u32,
    pub left: u32,
    pub right: u32,
}

/// `BatchNode::left` of a leaf.
pub const NO_CHILD: u32 = u32::MAX;

/// Möller–Trumbore's tolerance on the barycentric coordinates and on equal distances: the full
/// tracer's 1e-12, or 256 roundoffs where the precision cannot do that well (f32: 1.5e-5).
pub fn mesh_tolerance(eps: f64) -> f64 {
    (256.0 * eps).max(1e-12)
}

/// Slack of the BVH boxes, relative to their size: boxes only cull, so they are widened beyond any
/// hit the triangle test can accept (and beyond f32 rounding on the GPU).
pub const BOX_SLACK: f64 = 1e-4;

/// One surface, flattened to numbers.
#[derive(Clone, Debug)]
pub struct BatchSurface {
    /// Index in the system's surface list (reported as `at`).
    pub index: usize,
    pub origin: [f64; 3],
    /// Rotation, row-major (its columns are the local axes in global coordinates).
    pub rot: [f64; 9],
    pub kind: Kind,
    /// Curvature and conic constant (in x for a biconic).
    pub c: f64,
    pub k: f64,
    /// A biconic's curvature and conic constant in y.
    pub c2: f64,
    pub k2: f64,
    /// Even-asphere coefficients (a4, a6, …) or Q-con coefficients (a0, a1, …).
    pub coeffs: Vec<f64>,
    /// A Q-con surface's normalization radius.
    pub norm: f64,
    /// Polynomial terms `(i, j, a)` for a·xⁱyʲ, `a` a double-double (hi, lo).
    pub terms: Vec<(u32, u32, (f64, f64))>,
    /// Highest power of x or y in `terms`.
    pub max_deg: u32,
    pub aperture: Aperture,
    pub reflect: bool,
    pub absorb: bool,
    /// Index after the surface (real part; `n_out_im` the extinction coefficient).
    pub n_out: f64,
    pub n_out_im: f64,
    /// Isotropic coating layers at the wavelength, from the incident (front) side: (n, κ, thickness nm).
    pub layers: Vec<(f64, f64, f64)>,
    /// A ruled grating: the ray continues in one diffraction order (the polarization with the ideal model).
    pub grating: Option<BatchGrating>,
    /// The gradient-index medium after this surface: nr2, nr4, nr6, nz1, nz2, nz3 (see [`crate::grin`])
    /// and the integration step Δt = step/n₀; n₀ is `n_out`.
    pub grin: Option<([f64; 6], f64)>,
    /// A coating thickness taper: power, a2, a4 (see [`crate::surface::CoatingTaper`]).
    pub taper: Option<[f64; 3]>,
    /// A triangle mesh (`kind` [`Kind::Mesh`]).
    pub mesh: Option<std::sync::Arc<BatchMesh>>,
}

/// A ruled grating's numbers (as `system::grating_order_m` uses them).
#[derive(Clone, Debug)]
pub struct BatchGrating {
    /// Diffraction order.
    pub order: i32,
    /// λ / period.
    pub ratio: f64,
    /// The grating vector's direction (local x rotated by `angle_deg`) in global coordinates.
    pub tv: [f64; 3],
    /// cos and sin of `angle_deg` (the order's optical path m·λ/Λ·(x cos a + y sin a)).
    pub cos_a: f64,
    pub sin_a: f64,
    /// Ideal model: amplitudes for E across and along the grooves (the RCWA model has no polarization here).
    pub t_pass: f64,
    pub t_block: f64,
}

/// A system the batch tracer can run, at one wavelength.
#[derive(Clone, Debug)]
pub struct BatchSystem {
    pub n_ambient: f64,
    pub n_ambient_im: f64,
    pub wavelength_um: f64,
    pub surfaces: Vec<BatchSurface>,
    /// Why the polarization of the rays needs the full tracer, if it does
    /// (anisotropic coatings, tapered coatings, stress birefringence).
    pub pol_unsupported: Option<String>,
}

impl BatchSystem {
    /// Flatten a prepared system, or say why it needs the full tracer.
    pub fn new(p: &PreparedSystem) -> Result<BatchSystem, String> {
        let mut out = vec![];
        let mut pol_unsupported = None;
        // the extinction coefficient of the medium a ray arrives in
        let mut kappa_in = p.n_ambient.im;
        for (i, s) in p.system.surfaces.iter().enumerate() {
            if s.nonseq || s.behaviour == Behaviour::Pass {
                continue;
            }
            let why = |what: &str| format!("surface {} ('{}'): {what} needs the full tracer (backend \"cpu\", precision \"f64\" in the other commands)", i, s.name);
            let grating = match &p.gratings[i] {
                None => None,
                Some(Err(e)) => return Err(why(&format!("a grating it cannot resolve ({e})"))),
                Some(Ok(rg)) => {
                    let g = &rg.g;
                    if g.phase.is_some() {
                        return Err(why("a diffractive phase surface"));
                    }
                    if !g.is_ideal() && g.order.unsigned_abs() as usize > g.harmonics() {
                        return Err(why("a grating order beyond its harmonics"));
                    }
                    if kappa_in != 0.0 || (s.mode != Mode::Reflect && p.n_after[i].im != 0.0) {
                        return Err(why("a grating next to an absorbing medium"));
                    }
                    let a = g.angle_deg.to_radians();
                    let tv = s.rotation * crate::V3::new(a.cos(), a.sin(), 0.0);
                    Some(BatchGrating { order: g.order, ratio: p.wavelength_um / g.period_um, tv: [tv.x, tv.y, tv.z], cos_a: a.cos(), sin_a: a.sin(), t_pass: g.t_pass.unwrap_or(1.0), t_block: g.t_block.unwrap_or(0.0) })
                }
            };
            if s.crystal.is_some() {
                return Err(why("a crystal"));
            }
            let mut shape = Flat { kind: Kind::Plane, c: 0.0, k: 0.0, c2: 0.0, k2: 0.0, coeffs: vec![], norm: 1.0, terms: vec![] };
            let mut mesh_data = None;
            match &s.shape {
                Shape::Plane => {}
                Shape::Conic { c, k } => shape = Flat { kind: Kind::Conic, c: *c, k: *k, ..shape },
                Shape::EvenAsphere { c, k, coeffs } => {
                    if coeffs.len() > MAX_COEFFS {
                        return Err(why(&format!("more than {MAX_COEFFS} asphere coefficients")));
                    }
                    shape = Flat { kind: Kind::EvenAsphere, c: *c, k: *k, coeffs: coeffs.clone(), ..shape }
                }
                Shape::Biconic { cx, cy, kx, ky } => shape = Flat { kind: Kind::Biconic, c: *cx, k: *kx, c2: *cy, k2: *ky, ..shape },
                Shape::Polynomial { c, k, terms } => {
                    let mut tv = vec![];
                    for t in terms {
                        let (i, j) = (t[0] as i32, t[1] as i32);
                        if !(0..=MAX_DEGREE as i32).contains(&i) || !(0..=MAX_DEGREE as i32).contains(&j) {
                            return Err(why(&format!("a polynomial power outside 0…{MAX_DEGREE}")));
                        }
                        tv.push((i as u32, j as u32, (t[2], 0.0)));
                    }
                    shape = Flat { kind: Kind::Poly, c: *c, k: *k, terms: tv, ..shape }
                }
                Shape::Zernike { c, k, norm, coeffs, standard } => {
                    let tv = crate::freeform::zernike_monomials(coeffs, *norm, *standard).ok_or_else(|| why(&format!("a Zernike term above order {MAX_DEGREE}")))?;
                    shape = Flat { kind: Kind::Poly, c: *c, k: *k, terms: tv, ..shape }
                }
                Shape::Qcon { c, k, norm, coeffs } => {
                    if coeffs.len() > MAX_QCON {
                        return Err(why(&format!("more than {MAX_QCON} Q-con coefficients")));
                    }
                    shape = Flat { kind: Kind::Qcon, c: *c, k: *k, coeffs: coeffs.clone(), norm: *norm, ..shape }
                }
                Shape::Mesh { mesh, .. } => {
                    let Some(m) = mesh.as_ref() else { return Err(why("an empty mesh")) };
                    if m.tris.is_empty() {
                        return Err(why("an empty mesh"));
                    }
                    if m.tris.len() > MAX_MESH_TRIANGLES {
                        return Err(why(&format!("more than {MAX_MESH_TRIANGLES} mesh triangles")));
                    }
                    shape = Flat { kind: Kind::Mesh, ..shape };
                    mesh_data = Some(std::sync::Arc::new(BatchMesh {
                        tris: m.tris.iter().map(|t| [t.v[0].x, t.v[0].y, t.v[0].z, t.v[1].x, t.v[1].y, t.v[1].z, t.v[2].x, t.v[2].y, t.v[2].z]).collect(),
                        ids: m.tris.iter().map(|t| t.id as u32).collect(),
                        nodes: m
                            .flat_nodes()
                            .into_iter()
                            .map(|(lo, hi, start, len, ch)| {
                                let (left, right) = ch.map_or((NO_CHILD, NO_CHILD), |(l, r)| (l as u32, r as u32));
                                BatchNode { lo, hi, start: start as u32, len: len as u32, left, right }
                            })
                            .collect(),
                    }));
                }
            }
            // a Zernike deformation: its monomials added to the shape's (a conic base plus Σ a·xⁱyʲ)
            if let Some(df) = &s.deform {
                let dv = crate::freeform::zernike_monomials(&df.coeffs, df.norm, df.standard).ok_or_else(|| why(&format!("a deformation term above order {MAX_DEGREE}")))?;
                if !dv.is_empty() {
                    let base = match shape.kind {
                        Kind::Plane | Kind::Conic | Kind::Poly => std::mem::take(&mut shape.terms),
                        Kind::EvenAsphere => asphere_monomials(&shape.coeffs).ok_or_else(|| why(&format!("a deformed asphere with a power above {MAX_DEGREE}")))?,
                        Kind::Biconic | Kind::Qcon => return Err(why("a deformation on a biconic or Q-con surface")),
                        Kind::Mesh => return Err(why("a deformation on a mesh")),
                    };
                    shape = Flat { kind: Kind::Poly, coeffs: vec![], terms: add_monomials(&base, &dv), ..shape };
                }
            }
            let Flat { kind, c, k, c2, k2, coeffs, norm, terms } = shape;
            let max_deg = terms.iter().map(|t| t.0.max(t.1)).max().unwrap_or(0);
            let co = &p.coatings[i];
            let pol_why = if grating.is_some() && !p.gratings[i].as_ref().is_some_and(|g| g.as_ref().is_ok_and(|rg| rg.g.is_ideal())) {
                Some("an RCWA grating")
            } else if !co.isotropic {
                Some("an anisotropic coating")
            } else if s.stress.is_some() {
                Some("stress birefringence")
            } else {
                None
            };
            if let (Some(w), None) = (pol_why, &pol_unsupported) {
                pol_unsupported = Some(format!("surface {} ('{}'): {w} needs the full tracer for polarization", i, s.name));
            }
            let m = &s.rotation;
            out.push(BatchSurface {
                index: i,
                origin: [s.origin.x, s.origin.y, s.origin.z],
                rot: [m[(0, 0)], m[(0, 1)], m[(0, 2)], m[(1, 0)], m[(1, 1)], m[(1, 2)], m[(2, 0)], m[(2, 1)], m[(2, 2)]],
                kind,
                c,
                k,
                c2,
                k2,
                coeffs,
                norm,
                terms,
                max_deg,
                aperture: s.aperture,
                reflect: s.mode == Mode::Reflect,
                absorb: s.behaviour == Behaviour::Absorb,
                n_out: p.n_after[i].re,
                n_out_im: p.n_after[i].im,
                layers: if co.isotropic { co.iso.iter().map(|l| (l.n.re, l.n.im, l.d_nm)).collect() } else { vec![] },
                grating,
                grin: s.grin.as_ref().map(|g| ([g.nr2, g.nr4, g.nr6, g.nz1, g.nz2, g.nz3], g.step_mm.filter(|x| *x > 0.0).unwrap_or(crate::grin::STEP_MM) / p.n_after[i].re)),
                taper: s.coating_taper.as_ref().map(|t| [t.power, t.a2, t.a4]),
                mesh: mesh_data,
            });
            if s.mode != Mode::Reflect {
                kappa_in = p.n_after[i].im;
            }
        }
        Ok(BatchSystem { n_ambient: p.n_ambient.re, n_ambient_im: p.n_ambient.im, wavelength_um: p.wavelength_um, surfaces: out, pol_unsupported })
    }
}

/// The sum of two monomial lists (coefficients as double-doubles), sorted by (i, j), zeros left out.
fn add_monomials(a: &[(u32, u32, (f64, f64))], b: &[(u32, u32, (f64, f64))]) -> Vec<(u32, u32, (f64, f64))> {
    use crate::hprec::{Dd, Real};
    let mut acc: std::collections::BTreeMap<(u32, u32), Dd> = std::collections::BTreeMap::new();
    for &(i, j, (hi, lo)) in a.iter().chain(b) {
        let e = acc.entry((i, j)).or_insert(Dd::zero());
        *e = *e + Dd::from_dd(hi, lo);
    }
    acc.into_iter().map(|((i, j), v)| (i, j, v.to_dd())).filter(|t| t.2 .0 != 0.0).collect()
}

/// An even asphere's terms aₘ r^(2m+4) as monomials: r^(2n) = Σₖ C(n, k) x^(2k) y^(2n−2k), each
/// coefficient a·C exact as a double-double. None above [`MAX_DEGREE`].
fn asphere_monomials(coeffs: &[f64]) -> Option<Vec<(u32, u32, (f64, f64))>> {
    let mut out = vec![];
    for (m, a) in coeffs.iter().enumerate() {
        if *a == 0.0 {
            continue;
        }
        let n = m as u32 + 2;
        if 2 * n as usize > MAX_DEGREE {
            return None;
        }
        let mut c = 1.0f64;
        for k in 0..=n {
            out.push((2 * k, 2 * (n - k), crate::hprec::ef64::two_prod(*a, c)));
            c = c * (n - k) as f64 / (k + 1) as f64;
        }
    }
    Some(add_monomials(&out, &[]))
}

/// A surface shape as the batch tracer's numbers.
struct Flat {
    kind: Kind,
    c: f64,
    k: f64,
    c2: f64,
    k2: f64,
    coeffs: Vec<f64>,
    norm: f64,
    terms: Vec<(u32, u32, (f64, f64))>,
}

/// Where a ray stopped.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stop {
    Ok = 0,
    Missed = 1,
    Vignetted = 2,
    Absorbed = 3,
    /// The traced diffraction order of a grating does not propagate.
    Evanescent = 4,
}

impl Stop {
    pub fn from_code(c: u32) -> Stop {
        match c {
            0 => Stop::Ok,
            1 => Stop::Missed,
            2 => Stop::Vignetted,
            4 => Stop::Evanescent,
            _ => Stop::Absorbed,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Stop::Ok => "ok",
            Stop::Missed => "missed",
            Stop::Vignetted => "vignetted",
            Stop::Absorbed => "absorbed",
            Stop::Evanescent => "evanescent",
        }
    }
}

/// A traced ray: values as double-doubles `(hi, lo)` so no precision is lost
/// on the way out (`lo` is 0 for f32 and f64).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BatchRay {
    pub stop: Stop,
    /// Surface (system index) where the ray stopped; the last one reached when `Ok`.
    pub at: usize,
    /// Position at the last surface reached (mm).
    pub r: [(f64, f64); 3],
    /// Unit direction after it.
    pub k: [(f64, f64); 3],
    /// Optical path from the start (mm).
    pub opl: (f64, f64),
}

/// The polarization of a traced ray (`trace_*_pol`), values as double-doubles:
/// what the full tracer's last hit carries, for the figures computed from it
/// (Jones matrix, retardance, diattenuation, transmission, output state).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BatchPol {
    /// Cumulative polarization ray tracing matrix, row-major, each entry (re, im).
    pub prt: [[(f64, f64); 2]; 9],
    /// Cumulative parallel-transport matrix Q, row-major.
    pub q: [(f64, f64); 9],
    /// Cumulative flux factor (refraction cosines and bulk absorption).
    pub flux: (f64, f64),
    /// ŝ and p̂ of the first hit's incident basis, and of the last hit's exit basis.
    pub s_in: [(f64, f64); 3],
    pub p_in: [(f64, f64); 3],
    pub s_out: [(f64, f64); 3],
    pub p_out: [(f64, f64); 3],
    /// Whether the ray met any surface (else the matrices are the identity).
    pub hit: bool,
}

/// A complex number in `R`.
#[derive(Clone, Copy)]
struct Cx<R: Real> {
    re: R,
    im: R,
}

impl<R: Real> Cx<R> {
    fn new(re: R, im: R) -> Self {
        Cx { re, im }
    }
    fn real(re: R) -> Self {
        Cx { re, im: R::zero() }
    }
    fn add(self, b: Self) -> Self {
        Cx::new(self.re + b.re, self.im + b.im)
    }
    fn sub(self, b: Self) -> Self {
        Cx::new(self.re - b.re, self.im - b.im)
    }
    fn mul(self, b: Self) -> Self {
        Cx::new(self.re * b.re - self.im * b.im, self.re * b.im + self.im * b.re)
    }
    fn scale(self, s: R) -> Self {
        Cx::new(self.re * s, self.im * s)
    }
    fn div(self, b: Self) -> Self {
        let d = b.re * b.re + b.im * b.im;
        Cx::new((self.re * b.re + self.im * b.im) / d, (self.im * b.re - self.re * b.im) / d)
    }
    fn neg(self) -> Self {
        Cx::new(-self.re, -self.im)
    }
    fn conj(self) -> Self {
        Cx::new(self.re, -self.im)
    }
    /// × i
    fn i(self) -> Self {
        Cx::new(-self.im, self.re)
    }
    /// Principal square root, then the branch of a forward (decaying) wave, then
    /// the floor at 1e-12 (as `math::q_floor`).
    fn q_floor(self) -> Self {
        let f = R::from_f64;
        let (a, b) = (self.re, self.im);
        let m = (a * a + b * b).sqrt();
        let mut s = if m.approx() == 0.0 {
            Cx::real(R::zero())
        } else if a.approx() >= 0.0 {
            let re = ((m + a) * f(0.5)).sqrt();
            Cx::new(re, b / (re * f(2.0)))
        } else {
            let im = ((m - a) * f(0.5)).sqrt();
            let im = if b.approx() < 0.0 { -im } else { im };
            Cx::new(b / (im * f(2.0)), im)
        };
        let (sr, si) = (s.re.approx(), s.im.approx());
        let n = sr.hypot(si);
        if si < 0.0 || (si.abs() <= 1e-14 * n.max(1e-300) && sr < 0.0) {
            s = s.neg();
        }
        if n < 1e-12 {
            Cx::real(f(1e-12))
        } else {
            s
        }
    }
}

/// Amplitude coefficients of an isotropic stack (as `thinfilm::isotropic::solve`):
/// `[r_s, r_p, t_s, t_p]` in the PRT convention (`r_p = −ρ_p`, `t_p = τ_p cosθ₀/cosθ_sub`).
fn iso_film<R: Real>(n_in: Cx<R>, layers: &[(Cx<R>, R)], reversed: bool, n_out: Cx<R>, k0: R, a2: R, scale: R) -> [Cx<R>; 4] {
    let f = R::from_f64;
    let a2c = Cx::real(a2);
    let q_in = n_in.mul(n_in).sub(a2c).q_floor();
    let q_out = n_out.mul(n_out).sub(a2c).q_floor();
    let one = Cx::real(f(1.0));
    // s and p together (index 0, 1): the layer phases are the same for both
    let eta = |pol: usize, n: Cx<R>, q: Cx<R>| if pol == 0 { q } else { n.mul(n).div(q) };
    let eta0 = [eta(0, n_in, q_in), eta(1, n_in, q_in)];
    let mut b = [one; 2];
    let mut cc = [eta(0, n_out, q_out), eta(1, n_out, q_out)];
    let mut log_scale = R::zero();
    // substrate vector times the layer matrices, back to front
    let n = layers.len();
    for j in 0..n {
        let (ln, d) = if reversed { layers[j] } else { layers[n - 1 - j] };
        let q = ln.mul(ln).sub(a2c).q_floor();
        let delta = q.scale(k0 * (d * scale));
        // cos δ and sin δ scaled by exp(−Im δ) to stay finite in thick absorbers
        let (sn_r, cs_r) = delta.re.sin_cos();
        let ea = Cx::new(cs_r, sn_r);
        let damp = (f(-2.0) * delta.im).exp();
        let cs = ea.scale(damp).add(ea.conj()).scale(f(0.5));
        // (ea·damp − conj ea) / 2i = −i (ea·damp − conj ea) / 2
        let sn = ea.scale(damp).sub(ea.conj()).i().neg().scale(f(0.5));
        log_scale = log_scale + delta.im;
        for pol in 0..2 {
            let e = eta(pol, ln, q);
            let nb = cs.mul(b[pol]).sub(sn.div(e).mul(cc[pol]).i());
            let nc = e.mul(sn).mul(b[pol]).i().neg().add(cs.mul(cc[pol]));
            b[pol] = nb;
            cc[pol] = nc;
        }
    }
    let scale = (-log_scale).exp();
    let mut rt = [one; 4];
    for pol in 0..2 {
        let den = eta0[pol].mul(b[pol]).add(cc[pol]);
        rt[pol] = eta0[pol].mul(b[pol]).sub(cc[pol]).div(den);
        rt[2 + pol] = eta0[pol].scale(f(2.0)).div(den).scale(scale);
    }
    let cos_ratio = q_in.div(n_in).div(q_out.div(n_out));
    [rt[0], rt[1].neg(), rt[2], rt[3].mul(cos_ratio)]
}

#[derive(Clone, Copy)]
struct V<R: Real> {
    x: R,
    y: R,
    z: R,
}

impl<R: Real> V<R> {
    fn new(x: R, y: R, z: R) -> Self {
        V { x, y, z }
    }
    fn add(self, b: Self) -> Self {
        V::new(self.x + b.x, self.y + b.y, self.z + b.z)
    }
    fn sub(self, b: Self) -> Self {
        V::new(self.x - b.x, self.y - b.y, self.z - b.z)
    }
    fn scale(self, s: R) -> Self {
        V::new(self.x * s, self.y * s, self.z * s)
    }
    fn dot(self, b: Self) -> R {
        self.x * b.x + self.y * b.y + self.z * b.z
    }
    fn neg(self) -> Self {
        V::new(-self.x, -self.y, -self.z)
    }
    fn cross(self, b: Self) -> Self {
        V::new(self.y * b.z - self.z * b.y, self.z * b.x - self.x * b.z, self.x * b.y - self.y * b.x)
    }
    fn arr(self) -> [R; 3] {
        [self.x, self.y, self.z]
    }
    fn normalize(self) -> Self {
        let n = self.dot(self).sqrt();
        V::new(self.x / n, self.y / n, self.z / n)
    }
    fn dd(self) -> [(f64, f64); 3] {
        [self.x.to_dd(), self.y.to_dd(), self.z.to_dd()]
    }
}

/// A surface's numbers converted to `R` once per batch.
struct SurfR<R: Real> {
    origin: V<R>,
    rot: [R; 9],
    c: R,
    k: R,
    c2: R,
    k2: R,
    coeffs: Vec<R>,
    /// Q-con: norm², and the weights of S′ = Σ aₘ₊₁ (m + 6) Pₘ^(1,5).
    norm2: R,
    dcoeffs: Vec<R>,
    terms: Vec<(usize, usize, R)>,
    max_deg: usize,
    n_out: R,
    n_out_c: Cx<R>,
    layers: Vec<(Cx<R>, R)>,
    /// The gradient-index medium after the surface: coefficients and step.
    grin: Option<([R; 6], R)>,
    /// A mesh's triangles, in BVH order.
    tris: Vec<[V<R>; 3]>,
}

impl<R: Real> SurfR<R> {
    fn new(s: &BatchSurface) -> Self {
        let f = R::from_f64;
        SurfR {
            origin: V::new(f(s.origin[0]), f(s.origin[1]), f(s.origin[2])),
            rot: s.rot.map(f),
            c: f(s.c),
            k: f(s.k),
            c2: f(s.c2),
            k2: f(s.k2),
            coeffs: s.coeffs.iter().map(|a| f(*a)).collect(),
            norm2: f(s.norm) * f(s.norm),
            dcoeffs: s.coeffs.iter().enumerate().skip(1).map(|(m, a)| f(*a) * f(m as f64 + 5.0)).collect(),
            terms: s.terms.iter().map(|&(i, j, (hi, lo))| (i as usize, j as usize, R::from_dd(hi, lo))).collect(),
            max_deg: s.max_deg as usize,
            n_out: f(s.n_out),
            n_out_c: Cx::new(f(s.n_out), f(s.n_out_im)),
            layers: s.layers.iter().map(|l| (Cx::new(f(l.0), f(l.1)), f(l.2))).collect(),
            grin: s.grin.map(|(c, dt)| (c.map(f), f(dt))),
            tris: s.mesh.as_ref().map_or(vec![], |m| m.tris.iter().map(|t| [V::new(f(t[0]), f(t[1]), f(t[2])), V::new(f(t[3]), f(t[4]), f(t[5])), V::new(f(t[6]), f(t[7]), f(t[8]))]).collect()),
        }
    }
    /// Local → global: `M v`.
    fn to_global(&self, v: V<R>) -> V<R> {
        let m = &self.rot;
        V::new(m[0] * v.x + m[1] * v.y + m[2] * v.z, m[3] * v.x + m[4] * v.y + m[5] * v.z, m[6] * v.x + m[7] * v.y + m[8] * v.z)
    }
    /// Global → local: `Mᵀ v`.
    fn to_local(&self, v: V<R>) -> V<R> {
        let m = &self.rot;
        V::new(m[0] * v.x + m[3] * v.y + m[6] * v.z, m[1] * v.x + m[4] * v.y + m[7] * v.z, m[2] * v.x + m[5] * v.y + m[8] * v.z)
    }
}

/// Relative tolerance of the aperture edges at unit roundoff `eps`: the full
/// tracer's 1e-9, or 256 roundoffs where the precision cannot place a ray that
/// finely (f32: 1.5e-5), so a ray aimed at an edge is not decided by rounding.
pub fn edge_tolerance(eps: f64) -> f64 {
    (256.0 * eps).max(1e-9)
}

/// Floor for divisors that must not reach zero (stays inside the f32 range).
const TINY: f64 = 1e-30;

/// Crossings with a conic's vertex sheet (as `surface::conic_roots`).
fn conic_roots<R: Real>(c: R, k: R, o: V<R>, d: V<R>) -> [Option<R>; 2] {
    let one = R::from_f64(1.0);
    let two = R::from_f64(2.0);
    let g = one + k;
    let a = c * (d.x * d.x + d.y * d.y + g * d.z * d.z);
    let b = two * (c * (o.x * d.x + o.y * d.y + g * o.z * d.z) - d.z);
    let cc = c * (o.x * o.x + o.y * o.y + g * o.z * o.z) - two * o.z;
    let disc = b * b - R::from_f64(4.0) * a * cc;
    let mut out = [None, None];
    if disc.approx() < 0.0 {
        return out;
    }
    let sq = disc.sqrt();
    let half = R::from_f64(0.5);
    let b_pos = b.approx() >= 0.0;
    let q = if b_pos { -(half * (b + sq)) } else { -(half * (b - sq)) };
    let (near, far) = if b_pos { (1, 0) } else { (0, 1) };
    let cand = [(near, if q.approx().abs() < TINY { None } else { Some(cc / q) }), (far, if a.approx().abs() < TINY { None } else { Some(q / a) })];
    for (i, t) in cand {
        if let Some(t) = t {
            if t.approx().is_finite() && (one - c * g * (o.z + t * d.z)).approx() >= -1e-12 {
                out[i] = Some(t);
            }
        }
    }
    out
}

/// The sequential choice among the conic crossings (as `surface::conic_t`).
fn conic_t<R: Real>(c: R, k: R, o: V<R>, d: V<R>) -> Option<R> {
    match conic_roots(c, k, o, d) {
        [Some(t), None] | [None, Some(t)] => Some(t),
        [Some(t), Some(u)] => {
            let (lo, hi) = if t.approx() < u.approx() { (t, u) } else { (u, t) };
            Some(if lo.approx() >= -1e-9 { lo } else { hi })
        }
        [None, None] => None,
    }
}

/// Conic sag and d(sag)/d(r²).
fn conic_sag<R: Real>(c: R, k: R, r2: R) -> Option<(R, R)> {
    let one = R::from_f64(1.0);
    let s = one - (one + k) * c * c * r2;
    if s.approx() < 0.0 {
        return None;
    }
    let sq = s.sqrt();
    let sqm = if sq.approx() > TINY { sq } else { R::from_f64(TINY) };
    Some((c * r2 / (one + sq), c / (R::from_f64(2.0) * sqm)))
}

/// Even-asphere sag and slopes.
fn asphere_sag<R: Real>(s: &SurfR<R>, x: R, y: R) -> Option<(R, R, R)> {
    let r2 = x * x + y * y;
    let (z0, dz0) = conic_sag(s.c, s.k, r2)?;
    let (mut z, mut dd, mut pw) = (z0, dz0, r2);
    for (i, a) in s.coeffs.iter().enumerate() {
        let m = R::from_f64((i + 2) as f64);
        dd = dd + *a * m * pw;
        pw = pw * r2;
        z = z + *a * pw;
    }
    let two = R::from_f64(2.0);
    Some((z, two * x * dd, two * y * dd))
}

/// Polynomial sag Σ a·xⁱyʲ on a conic base, and its slopes; the powers by
/// repeated products, the terms in their order (the GPU kernel does the same).
fn poly_sag<R: Real>(s: &SurfR<R>, x: R, y: R) -> Option<(R, R, R)> {
    let two = R::from_f64(2.0);
    let one = R::from_f64(1.0);
    let (z0, dz0) = conic_sag(s.c, s.k, x * x + y * y)?;
    let (mut z, mut zx, mut zy) = (z0, two * x * dz0, two * y * dz0);
    let mut px = [one; MAX_DEGREE + 1];
    let mut py = [one; MAX_DEGREE + 1];
    for n in 1..=s.max_deg {
        px[n] = px[n - 1] * x;
        py[n] = py[n - 1] * y;
    }
    for &(i, j, a) in &s.terms {
        z = z + a * px[i] * py[j];
        if i > 0 {
            zx = zx + a * R::from_f64(i as f64) * px[i - 1] * py[j];
        }
        if j > 0 {
            zy = zy + a * R::from_f64(j as f64) * px[i] * py[j - 1];
        }
    }
    Some((z, zx, zy))
}

/// Biconic sag and slopes (as the full tracer's).
fn biconic_sag<R: Real>(s: &SurfR<R>, x: R, y: R) -> Option<(R, R, R)> {
    let one = R::from_f64(1.0);
    let two = R::from_f64(2.0);
    let (cx, kx, cy, ky) = (s.c, s.k, s.c2, s.k2);
    let gx = (one + kx) * cx * cx;
    let gy = (one + ky) * cy * cy;
    let q = one - (gx * x * x + gy * y * y);
    if q.approx() < 0.0 {
        return None;
    }
    let sq = q.sqrt();
    let sqm = if sq.approx() > TINY { sq } else { R::from_f64(TINY) };
    let num = cx * x * x + cy * y * y;
    let den = one + sq;
    let den2 = den * den;
    // d(den)/dx = −(1+kx) cx² x / √q
    let zx = (two * cx * x * den + num * (gx * x / sqm)) / den2;
    let zy = (two * cy * y * den + num * (gy * y / sqm)) / den2;
    Some((num / den, zx, zy))
}

/// Σ wₘ Pₘ^(a,b)(t) by the three-term recurrence (as `freeform::jacobi`).
fn jacobi_sum<R: Real>(w: &[R], a: f64, b: f64, t: R) -> R {
    let f = R::from_f64;
    let one = f(1.0);
    if w.is_empty() {
        return R::zero();
    }
    let mut p0 = one;
    let mut p1 = f(a + 1.0) + f((a + b + 2.0) / 2.0) * (t - one);
    let mut sum = w[0];
    if w.len() > 1 {
        sum = sum + w[1] * p1;
    }
    for (k, wk) in w.iter().enumerate().skip(2) {
        let k = k as f64;
        let c = 2.0 * k + a + b;
        let a1 = 2.0 * k * (k + a + b) * (c - 2.0);
        let a3 = 2.0 * (k + a - 1.0) * (k + b - 1.0) * c;
        let p2 = (f(c - 1.0) * (f(c * (c - 2.0)) * t + f(a * a - b * b)) * p1 - f(a3) * p0) / f(a1);
        p0 = p1;
        p1 = p2;
        sum = sum + *wk * p2;
    }
    sum
}

/// Q-con sag u⁴ Σ aₘ Qₘ(u²) on a conic base, and its slopes, through
/// dz/d(r²) = (2u² S + u⁴ S′)/norm² (no division by r at the center).
fn qcon_sag<R: Real>(s: &SurfR<R>, x: R, y: R) -> Option<(R, R, R)> {
    let one = R::from_f64(1.0);
    let two = R::from_f64(2.0);
    let r2 = x * x + y * y;
    let (z0, dz0) = conic_sag(s.c, s.k, r2)?;
    let uu = r2 / s.norm2;
    let t = two * uu - one;
    let sm = jacobi_sum(&s.coeffs, 0.0, 4.0, t);
    let ds = jacobi_sum(&s.dcoeffs, 1.0, 5.0, t);
    let u4 = uu * uu;
    let dd = dz0 + (two * uu * sm + u4 * ds) / s.norm2;
    Some((z0 + u4 * sm, two * x * dd, two * y * dd))
}

/// The sag of a Newton-solved shape.
fn shape_sag<R: Real>(kind: Kind, s: &SurfR<R>, x: R, y: R) -> Option<(R, R, R)> {
    match kind {
        Kind::Poly => poly_sag(s, x, y),
        Kind::Biconic => biconic_sag(s, x, y),
        Kind::Qcon => qcon_sag(s, x, y),
        _ => asphere_sag(s, x, y),
    }
}

/// Newton on `z = sag(x, y)` along the ray. Stops when the step is below a few
/// hundred roundoffs of the type.
fn newton<R: Real>(kind: Kind, s: &SurfR<R>, o: V<R>, d: V<R>, t0: R) -> Option<(R, V<R>, V<R>)> {
    let mut t = t0;
    for _ in 0..60 {
        let p = o.add(d.scale(t));
        let (z, zx, zy) = shape_sag(kind, s, p.x, p.y)?;
        let f = p.z - z;
        let fp = d.z - zx * d.x - zy * d.y;
        if fp.approx().abs() < 1e-14 {
            return None;
        }
        let dt = f / fp;
        t = t - dt;
        if dt.approx().abs() <= 256.0 * R::EPS * (1.0 + t.approx().abs()) {
            let p = o.add(d.scale(t));
            let (_, zx, zy) = shape_sag(kind, s, p.x, p.y)?;
            return Some((t, p, V::new(-zx, -zy, R::from_f64(1.0)).normalize()));
        }
    }
    None
}

fn intersect<R: Real>(bs: &BatchSurface, s: &SurfR<R>, o: V<R>, d: V<R>) -> Option<(R, V<R>, V<R>)> {
    let one = R::from_f64(1.0);
    let zero = R::zero();
    match bs.kind {
        Kind::Plane => {
            if d.z.approx().abs() < 1e-14 {
                return None;
            }
            let t = -(o.z / d.z);
            Some((t, o.add(d.scale(t)), V::new(zero, zero, one)))
        }
        Kind::Conic => {
            let t = conic_t(s.c, s.k, o, d)?;
            let p = o.add(d.scale(t));
            let n = V::new(-(s.c * p.x), -(s.c * p.y), one - s.c * (one + s.k) * p.z).normalize();
            Some((t, p, n))
        }
        Kind::EvenAsphere => {
            let t0 = conic_t(s.c, s.k, o, d).unwrap_or_else(|| -(o.z / d.z));
            newton(bs.kind, s, o, d, t0)
        }
        // from the conic crossing, else the vertex plane (as the full tracer)
        Kind::Poly | Kind::Qcon => {
            let t0 = match conic_t(s.c, s.k, o, d) {
                Some(t) => t,
                None if d.z.approx().abs() > 1e-14 => -(o.z / d.z),
                None => return None,
            };
            newton(bs.kind, s, o, d, t0)
        }
        Kind::Biconic => {
            if d.z.approx().abs() < 1e-14 {
                return None;
            }
            newton(bs.kind, s, o, d, -(o.z / d.z))
        }
        Kind::Mesh => mesh_hit(bs.mesh.as_deref()?, &s.tris, o, d),
    }
}

/// Does the ray (f64 origin, inverse direction) pass through a BVH box before `t_max`? The box is
/// widened by [`BOX_SLACK`] of its size, so the test only ever culls boxes no hit can be in.
pub fn box_hit(nd: &BatchNode, o: [f64; 3], inv_d: [f64; 3], t_max: f64) -> bool {
    let (mut t0, mut t1) = (f64::NEG_INFINITY, t_max);
    let size = (0..3).map(|a| (nd.hi[a] - nd.lo[a]).abs().max(nd.lo[a].abs()).max(nd.hi[a].abs())).fold(0.0, f64::max);
    let m = BOX_SLACK * (1.0 + size);
    for a in 0..3 {
        let (mut ta, mut tb) = ((nd.lo[a] - m - o[a]) * inv_d[a], (nd.hi[a] + m - o[a]) * inv_d[a]);
        if ta > tb {
            std::mem::swap(&mut ta, &mut tb);
        }
        t0 = t0.max(ta);
        t1 = t1.min(tb);
        if t0 > t1 + BOX_SLACK * (1.0 + t1.abs()) {
            return false;
        }
    }
    true
}

/// The nearest triangle ahead of the ray (t > 1e-9), by Möller–Trumbore in `R` over the BVH, as
/// `Mesh::intersect`: on a shared edge or vertex the triangle first in the original list wins.
fn mesh_hit<R: Real>(m: &BatchMesh, tris: &[[V<R>; 3]], o: V<R>, d: V<R>) -> Option<(R, V<R>, V<R>)> {
    let one = R::from_f64(1.0);
    let tol = mesh_tolerance(R::EPS);
    let oa = [o.x.approx(), o.y.approx(), o.z.approx()];
    let inv_d = [1.0 / d.x.approx(), 1.0 / d.y.approx(), 1.0 / d.z.approx()];
    let mut best: Option<(R, V<R>, u32)> = None;
    let mut stack = vec![0usize];
    while let Some(i) = stack.pop() {
        let nd = &m.nodes[i];
        let t_max = best.as_ref().map_or(f64::INFINITY, |b| {
            let bt = b.0.approx();
            bt + tol * (1.0 + bt.abs())
        });
        if !box_hit(nd, oa, inv_d, t_max) {
            continue;
        }
        if nd.left != NO_CHILD {
            stack.push(nd.left as usize);
            stack.push(nd.right as usize);
            continue;
        }
        for ti in nd.start as usize..(nd.start + nd.len) as usize {
            let [a, b, c] = tris[ti];
            let e1 = b.sub(a);
            let e2 = c.sub(a);
            let p = d.cross(e2);
            let det = e1.dot(p);
            if det.approx().abs() < 1e-14 {
                continue;
            }
            let inv = one / det;
            let s = o.sub(a);
            let u = s.dot(p) * inv;
            // the bounds near 1 and the comparison of distances on differences in R (the GPU's quick
            // comparisons see only its leading f32 word)
            if !(u.approx() >= -tol && (u - one).approx() <= tol) {
                continue;
            }
            let q = s.cross(e1);
            let v = d.dot(q) * inv;
            if v.approx() < -tol || ((u + v) - one).approx() > tol {
                continue;
            }
            let t = e2.dot(q) * inv;
            let (ta, id) = (t.approx(), m.ids[ti]);
            let better = match &best {
                None => true,
                Some((bt, _, bid)) => {
                    let tl = tol * (1.0 + bt.approx().abs());
                    let dt = (t - *bt).approx();
                    dt < -tl || (dt.abs() <= tl && id < *bid)
                }
            };
            if ta > 1e-9 && better {
                best = Some((t, e1.cross(e2).normalize(), id));
            }
        }
    }
    best.map(|(t, n, _)| (t, o.add(d.scale(t)), n))
}

/// The polarization carried along a ray in `R`.
struct PolState<R: Real> {
    prt: [Cx<R>; 9],
    q: [R; 9],
    flux: R,
    first: Option<(V<R>, V<R>)>,
    last: Option<(V<R>, V<R>)>,
}

/// `a · b` for 3×3 row-major matrices.
fn mat3<T: Copy>(a: &[T; 9], b: &[T; 9], mul: impl Fn(T, T) -> T, add: impl Fn(T, T) -> T) -> [T; 9] {
    std::array::from_fn(|ij| {
        let (i, j) = (ij / 3, ij % 3);
        add(add(mul(a[3 * i], b[j]), mul(a[3 * i + 1], b[3 + j])), mul(a[3 * i + 2], b[6 + j]))
    })
}

/// `v / s`, component by component.
fn vdiv<R: Real>(v: V<R>, s: R) -> V<R> {
    V::new(v.x / s, v.y / s, v.z / s)
}

/// A gradient-index medium's index at a local point (as `grin::Grin::index`), base index `n0`.
fn grin_index<R: Real>(c: &[R; 6], n0: R, p: V<R>) -> R {
    let r2 = p.x * p.x + p.y * p.y;
    let z = p.z;
    n0 + r2 * (c[0] + r2 * (c[1] + r2 * c[2])) + z * (c[3] + z * (c[4] + z * c[5]))
}

/// n∇n at a local point (as `grin::Grin::d`).
fn grin_d<R: Real>(c: &[R; 6], n0: R, p: V<R>) -> V<R> {
    let f = R::from_f64;
    let r2 = p.x * p.x + p.y * p.y;
    let z = p.z;
    let n = grin_index(c, n0, p);
    let gr = f(2.0) * c[0] + r2 * (f(4.0) * c[1] + r2 * f(6.0) * c[2]);
    let gz = c[3] + z * (f(2.0) * c[4] + z * f(3.0) * c[5]);
    V::new(n * gr * p.x, n * gr * p.y, n * gz)
}

/// One Sharma–Kumar–Ghatak step of size `dt` (as `grin::Grin::step`).
fn grin_step<R: Real>(c: &[R; 6], n0: R, r: V<R>, t: V<R>, dt: R) -> (V<R>, V<R>) {
    let f = R::from_f64;
    let a = grin_d(c, n0, r).scale(dt);
    let b = grin_d(c, n0, r.add(t.scale(dt / f(2.0))).add(a.scale(dt / f(8.0)))).scale(dt);
    let cc = grin_d(c, n0, r.add(t.scale(dt)).add(b.scale(dt / f(2.0)))).scale(dt);
    let r1 = r.add(t.add(vdiv(a.add(b.scale(f(2.0))), f(6.0))).scale(dt));
    let t1 = t.add(vdiv(a.add(b.scale(f(4.0))).add(cc), f(6.0)));
    (r1, t1)
}

/// The smallest rotation taking unit vector `a` to `b`, row-major (as `grin::rotation_between`).
fn rot_between<R: Real>(a: V<R>, b: V<R>) -> [R; 9] {
    let (one, zero) = (R::from_f64(1.0), R::zero());
    let id: [R; 9] = std::array::from_fn(|i| if i % 4 == 0 { one } else { zero });
    let v = a.cross(b);
    let c = a.dot(b);
    if (one + c).approx() < 1e-15 {
        return id;
    }
    let k = [zero, -v.z, v.y, v.z, zero, -v.x, -v.y, v.x, zero];
    let kk = mat3(&k, &k, |x, y| x * y, |x, y| x + y);
    let d = one + c;
    std::array::from_fn(|i| id[i] + k[i] + kk[i] / d)
}

/// Does the chord from `a` to `b` (in the frame of the medium's surface `src`) meet the target surface?
/// The distance along it, the target-local intercept and normal, and the chord's direction (as `grin::chord_hit`).
fn chord_hit<R: Real>(src: &SurfR<R>, tb: &BatchSurface, ts: &SurfR<R>, a: V<R>, b: V<R>) -> Option<(R, V<R>, V<R>, V<R>)> {
    let d = b.sub(a);
    let len = d.dot(d).sqrt();
    if !(len.approx() > 0.0) {
        return None;
    }
    let u = vdiv(d, len);
    let o = ts.to_local(src.origin.add(src.to_global(a)).sub(ts.origin));
    let du = ts.to_local(src.to_global(u));
    let (t, p, n) = intersect(tb, ts, o, du)?;
    (t.approx() >= 0.0 && (len - t).approx() >= 0.0).then_some((t, p, n, u))
}

/// A coating taper's thickness factor |cos θ|^p (1 + a2 sin²θ + a4 sin⁴θ), cos θ the local normal's z
/// (as `CoatingTaper::factor`), the power as exp(p ln|cos θ|).
fn taper_factor<R: Real>(tp: &[f64; 3], cz: R) -> R {
    let f = R::from_f64;
    let one = f(1.0);
    let c = cz.abs();
    let c = if c.approx() > 1.0 { one } else { c };
    let pw = if tp[0] == 0.0 {
        one
    } else if c.approx() <= 0.0 {
        f(if tp[0] > 0.0 { 0.0 } else { f64::INFINITY })
    } else {
        (f(tp[0]) * c.ln()).exp()
    };
    let s2 = one - c * c;
    pw * (one + s2 * (f(tp[1]) + s2 * f(tp[2])))
}

/// A ray carried through a gradient-index medium to the next surface (as `grin::Segment`).
struct GrinSeg<R: Real> {
    arc: R,
    opl: R,
    p_l: V<R>,
    n_l: V<R>,
    k_end: V<R>,
    n_end: R,
    /// The parallel transport of the field (global, row-major), with the polarization.
    transport: Option<[R; 9]>,
}

/// Carry a ray from global `r`, direction `k`, through the medium after `src` to the target surface
/// (as `grin::propagate`): fixed steps, the crossing step shortened by bisection, Simpson's rule on each chord.
fn grin_propagate<R: Real>(src: &SurfR<R>, tb: &BatchSurface, ts: &SurfR<R>, r: V<R>, k: V<R>, pol: bool) -> Option<GrinSeg<R>> {
    let f = R::from_f64;
    let (one, zero) = (f(1.0), R::zero());
    let (c, dt) = src.grin.as_ref()?;
    let (c, dt, n0) = (c, *dt, src.n_out);
    let mut p = src.to_local(r.sub(src.origin));
    let mut kd = src.to_local(k);
    let mut t = kd.scale(grin_index(c, n0, p));
    let (mut arc, mut opl) = (zero, zero);
    let mut tr: [R; 9] = std::array::from_fn(|i| if i % 4 == 0 { one } else { zero });
    let rmul = |a: &[R; 9], b: &[R; 9]| mat3(a, b, |x, y| x * y, |x, y| x + y);
    for _ in 0..crate::grin::MAX_STEPS {
        let (p1, t1) = grin_step(c, n0, p, t, dt);
        if chord_hit(src, tb, ts, p, p1).is_some() {
            let (mut lo, mut hi) = (zero, one);
            for _ in 0..crate::grin::BISECT {
                let mid = f(0.5) * (lo + hi);
                let (pm, _) = grin_step(c, n0, p, t, dt * mid);
                if chord_hit(src, tb, ts, p, pm).is_some() {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            let (ph, th) = grin_step(c, n0, p, t, dt * hi);
            let (s, p_l, n_l, u) = chord_hit(src, tb, ts, p, ph)?;
            let ne = grin_index(c, n0, p.add(u.scale(s)));
            opl = opl + s * (grin_index(c, n0, p) + f(4.0) * grin_index(c, n0, p.add(u.scale(s / f(2.0)))) + ne) / f(6.0);
            arc = arc + s;
            let ke = vdiv(th, th.dot(th).sqrt());
            let transport = pol.then(|| {
                let tr = rmul(&rot_between(kd, ke), &tr);
                let m = &src.rot;
                let mt = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
                rmul(&rmul(m, &tr), &mt)
            });
            return Some(GrinSeg { arc, opl, p_l, n_l, k_end: src.to_global(ke), n_end: ne, transport });
        }
        let d = p1.sub(p);
        let len = d.dot(d).sqrt();
        opl = opl + len * (grin_index(c, n0, p) + f(4.0) * grin_index(c, n0, vdiv(p.add(p1), f(2.0))) + grin_index(c, n0, p1)) / f(6.0);
        arc = arc + len;
        let k1 = vdiv(t1, t1.dot(t1).sqrt());
        if pol {
            tr = rmul(&rot_between(kd, k1), &tr);
        }
        p = p1;
        t = t1;
        kd = k1;
    }
    None
}

/// Trace one ray through the batch system (with its polarization when `pol`).
fn trace_one<R: Real>(sys: &BatchSystem, conv: &[SurfR<R>], ray: &Ray, pol: bool) -> (BatchRay, Option<BatchPol>) {
    let f = R::from_f64;
    let mut r = V::new(f(ray.r.x), f(ray.r.y), f(ray.r.z));
    let mut k = V::new(f(ray.k.x), f(ray.k.y), f(ray.k.z));
    let mut n_cur = f(sys.n_ambient);
    let mut n_cur_c = Cx::new(f(sys.n_ambient), f(sys.n_ambient_im));
    let mut opl = R::zero();
    let mut stop = Stop::Ok;
    let mut at = 0;
    // wavenumber in rad/nm (the film phase) and the Beer–Lambert factor 4π·1000/λ (per mm of path, per unit κ)
    let k0 = R::from_dd(crate::hprec::TWO_PI.0, crate::hprec::TWO_PI.1) / (f(sys.wavelength_um) * f(1000.0));
    let (one, zero) = (f(1.0), R::zero());
    let mut ps = PolState { prt: std::array::from_fn(|i| Cx::real(if i % 4 == 0 { one } else { zero })), q: std::array::from_fn(|i| if i % 4 == 0 { one } else { zero }), flux: one, first: None, last: None };
    // the surface whose gradient-index medium the ray is in
    let mut grin_cur: Option<usize> = None;
    for (si, (bs, s)) in sys.surfaces.iter().zip(conv).enumerate() {
        at = bs.index;
        // through a gradient-index medium: a curved path to this surface
        let (t, p_l, n_l, grin_opl) = if let Some(j) = grin_cur {
            let Some(seg) = grin_propagate(&conv[j], bs, s, r, k, pol) else {
                stop = Stop::Missed;
                break;
            };
            if let Some(tm) = seg.transport {
                ps.prt = mat3(&tm.map(Cx::real), &ps.prt, |a, b| a.mul(b), |a, b| a.add(b));
                ps.q = mat3(&tm, &ps.q, |a, b| a * b, |a, b| a + b);
            }
            k = seg.k_end;
            n_cur = seg.n_end;
            n_cur_c = Cx::new(seg.n_end, n_cur_c.im);
            (seg.arc, seg.p_l, seg.n_l, Some(seg.opl))
        } else {
            let o_l = s.to_local(r.sub(s.origin));
            let d_l = s.to_local(k);
            let Some((t, p_l, n_l)) = intersect(bs, s, o_l, d_l) else {
                stop = Stop::Missed;
                break;
            };
            (t, p_l, n_l, None)
        };
        // entering a gradient-index medium: the index where the ray enters
        let (n_out, n_out_c) = match &s.grin {
            Some((c, _)) => {
                let n = grin_index(c, s.n_out, p_l);
                (n, Cx::new(n, s.n_out_c.im))
            }
            None => (s.n_out, s.n_out_c),
        };
        if !bs.aperture.contains_within(p_l.x.approx(), p_l.y.approx(), edge_tolerance(R::EPS)) {
            stop = Stop::Vignetted;
            break;
        }
        if bs.absorb {
            stop = Stop::Absorbed;
            break;
        }
        let hit = s.origin.add(s.to_global(p_l));
        let n_g = s.to_global(n_l);
        let mut eta = n_g;
        if eta.dot(k).approx() < 0.0 {
            eta = eta.neg();
        }
        let ci = k.dot(eta);
        let reflect = |k: V<R>| k.sub(eta.scale(f(2.0) * ci)).normalize();
        // a grating's order: its direction, and what the polarization needs (gy, flux factor)
        let mut grating_pol = None;
        if let Some(g) = &bs.grating {
            // the vector grating equation (system::grating_order_m)
            let tv = V::new(f(g.tv[0]), f(g.tv[1]), f(g.tv[2]));
            let tp = tv.sub(eta.scale(tv.dot(eta)));
            let tn = tp.dot(tp).sqrt();
            if tn.approx() < 1e-9 {
                stop = Stop::Evanescent;
                break;
            }
            let gx = tp.scale(one / tn);
            let gy = eta.cross(gx);
            let ratio = f(g.ratio) * tn;
            let kx0 = n_cur * k.dot(gx);
            let ky0 = n_cur * k.dot(gy);
            let kxm = kx0 + f(g.order as f64) * ratio;
            let n2 = if bs.reflect { n_cur } else { n_out };
            let arg = n2 * n2 - kxm * kxm - ky0 * ky0;
            if !(arg.approx() > 0.0) {
                stop = Stop::Evanescent;
                break;
            }
            let kzm = arg.sqrt();
            if !(kzm.approx() > 1e-9) {
                stop = Stop::Evanescent;
                break;
            }
            let k_out = gx.scale(kxm).add(gy.scale(ky0)).add(eta.scale(if bs.reflect { -kzm } else { kzm })).normalize();
            opl = opl + f(g.order as f64) * f(g.ratio) * (p_l.x * f(g.cos_a) + p_l.y * f(g.sin_a));
            grating_pol = Some((k_out, gy, kzm, g));
        }
        let (k_out, reflecting) = if let Some((kg, ..)) = grating_pol {
            (kg, bs.reflect)
        } else if bs.reflect {
            (reflect(k), true)
        } else {
            let mu = n_cur / n_out;
            let disc = f(1.0) - mu * mu * (f(1.0) - ci * ci);
            if disc.approx() < 0.0 {
                (reflect(k), true)
            } else {
                (k.scale(mu).add(eta.scale(disc.sqrt() - mu * ci)).normalize(), false)
            }
        };
        if pol {
            // bases (prt::Basis::incident / exiting)
            let sx = k.cross(eta);
            // (the square, not the length: near 1e-20 its square is below what an f32-based root can take)
            let s_v = if sx.dot(sx).approx() < 1e-24 {
                let a = if k.x.approx().abs() < 0.9 { V::new(one, zero, zero) } else { V::new(zero, one, zero) };
                k.cross(a).normalize()
            } else {
                sx.normalize()
            };
            let (p_in, p_out) = (k.cross(s_v), k_out.cross(s_v));
            if let Some((_, gy, kzm, g)) = grating_pol {
                // an ideal grating (system::grating_order_m): E across the grooves (along p̂ ⟂ ŵ) passes with
                // t_pass, along them (ŵ, the groove direction across the ray) with t_block, both over √flux;
                // P = t_pass·p̂′p̂ᵀ + t_block·ŵ′ŵᵀ + k̂′k̂ᵀ, the same matrix as built from the bases.
                let fl = kzm / (n_cur * ci);
                let amp = one / fl.sqrt();
                let (tpa, tba) = (f(g.t_pass) * amp, f(g.t_block) * amp);
                let w = |kk: V<R>| gy.sub(kk.scale(gy.dot(kk))).normalize();
                let (wi, wo) = (w(k), w(k_out));
                let (pgi, pgo) = (k.cross(wi), k_out.cross(wo));
                // the exit basis: ŝ′ = k̂′×η̂ (or ŝ made perpendicular to k̂′)
                let sx = k_out.cross(eta);
                let so_v = if sx.dot(sx).approx() < 1e-24 { s_v.sub(k_out.scale(s_v.dot(k_out))).normalize() } else { sx.normalize() };
                let po_v = k_out.cross(so_v);
                ps.flux = ps.flux * fl;
                let (a1, b1, a2, b2, ko, ki) = (pgo.arr(), pgi.arr(), wo.arr(), wi.arr(), k_out.arr(), k.arr());
                let (so, po, si, pi) = (so_v.arr(), po_v.arr(), s_v.arr(), p_in.arr());
                let sg = if reflecting { -one } else { one };
                let pm: [Cx<R>; 9] = std::array::from_fn(|ij| {
                    let (i, j) = (ij / 3, ij % 3);
                    Cx::real(tpa * a1[i] * b1[j] + tba * a2[i] * b2[j] + ko[i] * ki[j])
                });
                let qm: [R; 9] = std::array::from_fn(|ij| {
                    let (i, j) = (ij / 3, ij % 3);
                    so[i] * si[j] + sg * po[i] * pi[j] + ko[i] * ki[j]
                });
                ps.prt = mat3(&pm, &ps.prt, |a, b| a.mul(b), |a, b| a.add(b));
                ps.q = mat3(&qm, &ps.q, |a, b| a * b, |a, b| a + b);
                ps.first.get_or_insert((s_v, p_in));
                ps.last = Some((so_v, po_v));
            } else {
                // the coating in the tangent frame of the surface's own normal: reversed from the back
                let cg = k.dot(n_g);
                let a2 = n_cur_c.re * n_cur_c.re * (one - cg * cg);
                // a tapered coating: every layer's thickness times the factor at the local normal
                let scale = bs.taper.as_ref().map_or(one, |tp| taper_factor(tp, n_l.z));
                let film = iso_film(n_cur_c, &s.layers, cg.approx() < 0.0, n_out_c, k0, a2, scale);
                let (j0, j1) = if reflecting { (film[0], film[1]) } else { (film[2], film[3]) };
                // flux factor: cosines on refraction, bulk absorption over the segment
                let mut flux = if reflecting {
                    one
                } else if (n_cur * ci).approx() > 0.0 {
                    let co = k_out.dot(eta);
                    let co = if co.approx() < 0.0 { -co } else { co };
                    (n_out * co) / (n_cur * ci)
                } else {
                    zero
                };
                if n_cur_c.im.approx() > 0.0 && t.approx() > 0.0 {
                    flux = flux * (-(f(2.0e6) * k0 * n_cur_c.im * t)).exp();
                }
                ps.flux = ps.flux * flux;
                // P = s_out s_inᵀ j0 + p_out p_inᵀ j1 + k_out kᵀ;  Q the same with j = (1, ±1)
                let (so, po, ko, si, pi, ki) = (s_v.arr(), p_out.arr(), k_out.arr(), s_v.arr(), p_in.arr(), k.arr());
                let sg = if reflecting { -one } else { one };
                let pm: [Cx<R>; 9] = std::array::from_fn(|ij| {
                    let (i, j) = (ij / 3, ij % 3);
                    j0.scale(so[i] * si[j]).add(j1.scale(po[i] * pi[j])).add(Cx::real(ko[i] * ki[j]))
                });
                let qm: [R; 9] = std::array::from_fn(|ij| {
                    let (i, j) = (ij / 3, ij % 3);
                    so[i] * si[j] + sg * po[i] * pi[j] + ko[i] * ki[j]
                });
                ps.prt = mat3(&pm, &ps.prt, |a, b| a.mul(b), |a, b| a.add(b));
                ps.q = mat3(&qm, &ps.q, |a, b| a * b, |a, b| a + b);
                ps.first.get_or_insert((s_v, p_in));
                ps.last = Some((s_v, p_out));
            }
        }
        opl = opl + grin_opl.unwrap_or(n_cur * t);
        if !reflecting {
            n_cur = n_out;
            n_cur_c = n_out_c;
            grin_cur = bs.grin.map(|_| si);
        }
        r = hit;
        k = k_out;
    }
    let ray_out = BatchRay { stop, at, r: r.dd(), k: k.dd(), opl: opl.to_dd() };
    let pol_out = pol.then(|| {
        let z3 = [(0.0, 0.0); 3];
        let (si, pi) = ps.first.map_or((z3, z3), |(a, b)| (a.dd(), b.dd()));
        let (so, po) = ps.last.map_or((z3, z3), |(a, b)| (a.dd(), b.dd()));
        BatchPol { prt: ps.prt.map(|c| [c.re.to_dd(), c.im.to_dd()]), q: ps.q.map(|x| x.to_dd()), flux: ps.flux.to_dd(), s_in: si, p_in: pi, s_out: so, p_out: po, hit: ps.first.is_some() }
    });
    (ray_out, pol_out)
}

/// Trace `rays` on the CPU in `R` (in parallel through [`crate::par`]).
/// The geometric f64 trace of single rays through one system, built once: what
/// ray aiming needs (where a ray meets the stop), without the full tracer's
/// polarization bases and per-surface records.
pub struct Aimer {
    sys: BatchSystem,
    conv: Vec<SurfR<f64>>,
}

impl Aimer {
    /// `None` when the system needs the full tracer (also with pass-through or
    /// non-sequential surfaces, which the full tracer counts as hits).
    pub fn new(p: &PreparedSystem) -> Option<Aimer> {
        if p.system.surfaces.iter().any(|s| s.nonseq || s.behaviour == Behaviour::Pass) {
            return None;
        }
        let sys = BatchSystem::new(p).ok()?;
        let conv = sys.surfaces.iter().map(SurfR::new).collect();
        Some(Aimer { sys, conv })
    }

    /// The batch system (for tracing many rays at once, on the CPU or the GPU).
    pub fn system(&self) -> &BatchSystem {
        &self.sys
    }

    /// Where `ray` leaves the last surface (global frame), if it passes every surface.
    pub fn end(&self, ray: &Ray) -> Option<crate::V3> {
        let (b, _) = trace_one(&self.sys, &self.conv, ray, false);
        (b.stop == Stop::Ok).then(|| crate::V3::new(b.r[0].0, b.r[1].0, b.r[2].0))
    }
}

pub fn trace_in<R: Real>(sys: &BatchSystem, rays: &[Ray]) -> Vec<BatchRay> {
    let conv: Vec<SurfR<R>> = sys.surfaces.iter().map(SurfR::new).collect();
    let fast = lanes_ok(sys);
    let blocks: Vec<(usize, usize, usize)> = runs(&[rays.len()]);
    crate::par::map(&blocks, |&(_, lo, hi)| {
        let mut v = Vec::with_capacity(hi - lo);
        trace_run(sys, &conv, fast, &rays[lo..hi], |_, b| v.push(*b));
        v
    })
    .concat()
}

/// Rays per task of the parallel geometric loops (a whole number of lane groups).
const RUN: usize = 256;

/// The geometric trace of several rays at once applies: surfaces it handles (in every precision:
/// the same operations in the same order, so the same results as one ray at a time).
fn lanes_ok(sys: &BatchSystem) -> bool {
    lanes::eligible(sys)
}

/// `(job, lo, hi)`: each job's rays cut into runs of [`RUN`], in order.
fn runs(lens: &[usize]) -> Vec<(usize, usize, usize)> {
    lens.iter().enumerate().flat_map(|(j, &n)| (0..n.div_ceil(RUN)).map(move |b| (j, b * RUN, ((b + 1) * RUN).min(n)))).collect()
}

/// Trace `rays` geometrically in order, handing each record to `f(index in rays, record)`:
/// [`lanes::L`] at a time where `fast` (from [`lanes_ok`]), else one by one. The records are the
/// same either way.
fn trace_run<R: Real>(sys: &BatchSystem, conv: &[SurfR<R>], fast: bool, rays: &[Ray], mut f: impl FnMut(usize, &BatchRay)) {
    if fast {
        let mut buf = [lanes::BLANK; lanes::L];
        for (g, group) in rays.chunks(lanes::L).enumerate() {
            lanes::trace(sys, conv, group, &mut buf);
            for (i, b) in buf[..group.len()].iter().enumerate() {
                f(g * lanes::L + i, b);
            }
        }
    } else {
        for (i, r) in rays.iter().enumerate() {
            f(i, &trace_one(sys, conv, r, false).0);
        }
    }
}

/// Trace several systems, each with its own rays, on the CPU at `precision`:
/// one parallel loop over every ray of every system.
pub fn trace_cpu_many(jobs: &[(&BatchSystem, &[Ray])], precision: Precision) -> Vec<Vec<BatchRay>> {
    fn go<R: Real>(jobs: &[(&BatchSystem, &[Ray])]) -> Vec<Vec<BatchRay>> {
        let conv: Vec<Vec<SurfR<R>>> = jobs.iter().map(|(s, _)| s.surfaces.iter().map(SurfR::new).collect()).collect();
        let fast: Vec<bool> = jobs.iter().map(|(s, _)| lanes_ok(s)).collect();
        let blocks = runs(&jobs.iter().map(|(_, r)| r.len()).collect::<Vec<_>>());
        let parts = crate::par::map(&blocks, |&(j, lo, hi)| {
            let mut v = Vec::with_capacity(hi - lo);
            trace_run(jobs[j].0, &conv[j], fast[j], &jobs[j].1[lo..hi], |_, b| v.push(*b));
            v
        });
        let mut out: Vec<Vec<BatchRay>> = jobs.iter().map(|(_, r)| Vec::with_capacity(r.len())).collect();
        for (&(j, ..), part) in blocks.iter().zip(parts) {
            out[j].extend(part);
        }
        out
    }
    match precision {
        Precision::F32 => go::<f32>(jobs),
        Precision::Df64 => go::<Df>(jobs),
        Precision::F64 => go::<f64>(jobs),
        Precision::Qf128 => go::<Qf>(jobs),
        Precision::Dd => go::<Dd>(jobs),
    }
}

/// As [`trace_cpu_many`], with each ray's polarization. Fails if a system's
/// polarization needs the full tracer ([`BatchSystem::pol_unsupported`]).
pub fn trace_cpu_many_pol(jobs: &[(&BatchSystem, &[Ray])], precision: Precision) -> Result<Vec<Vec<(BatchRay, BatchPol)>>, String> {
    if let Some(why) = jobs.iter().find_map(|j| j.0.pol_unsupported.clone()) {
        return Err(why);
    }
    fn go<R: Real>(jobs: &[(&BatchSystem, &[Ray])]) -> Vec<Vec<(BatchRay, BatchPol)>> {
        let conv: Vec<Vec<SurfR<R>>> = jobs.iter().map(|(s, _)| s.surfaces.iter().map(SurfR::new).collect()).collect();
        let flat: Vec<(usize, &Ray)> = jobs.iter().enumerate().flat_map(|(j, (_, rays))| rays.iter().map(move |r| (j, r))).collect();
        let all = crate::par::map(&flat, |(j, r)| {
            let (a, b) = trace_one(jobs[*j].0, &conv[*j], r, true);
            (a, b.expect("traced with polarization"))
        });
        let mut it = all.into_iter();
        jobs.iter().map(|(_, rays)| it.by_ref().take(rays.len()).collect()).collect()
    }
    Ok(match precision {
        Precision::F32 => go::<f32>(jobs),
        Precision::Df64 => go::<Df>(jobs),
        Precision::F64 => go::<f64>(jobs),
        Precision::Qf128 => go::<Qf>(jobs),
        Precision::Dd => go::<Dd>(jobs),
    })
}

/// Trace several systems, each with its own rays, on the CPU at `precision` (with each ray's
/// polarization if `pol`), handing each traced ray to `f(system, ray index, ray, polarization)`
/// as it is traced: a caller keeps only what it needs of the records. Per system, the results
/// in ray order. The GPU backend has the same call (`pt_gpu::trace_many_map`).
pub fn trace_cpu_many_map<T: Send>(jobs: &[(&BatchSystem, &[Ray])], precision: Precision, pol: bool, f: impl Fn(usize, usize, &BatchRay, Option<&BatchPol>) -> T + Sync) -> Result<Vec<Vec<T>>, String> {
    if pol {
        if let Some(why) = jobs.iter().find_map(|j| j.0.pol_unsupported.clone()) {
            return Err(why);
        }
    }
    type Visit<'f, T> = dyn Fn(usize, usize, &BatchRay, Option<&BatchPol>) -> T + Sync + 'f;
    fn go<R: Real, T: Send>(jobs: &[(&BatchSystem, &[Ray])], pol: bool, f: &Visit<T>) -> Vec<Vec<T>> {
        let conv: Vec<Vec<SurfR<R>>> = jobs.iter().map(|(s, _)| s.surfaces.iter().map(SurfR::new).collect()).collect();
        if !pol {
            // geometry only: runs of rays, several at once where the lanes apply
            let fast: Vec<bool> = jobs.iter().map(|(s, _)| lanes_ok(s)).collect();
            let blocks = runs(&jobs.iter().map(|(_, r)| r.len()).collect::<Vec<_>>());
            let parts = crate::par::map(&blocks, |&(j, lo, hi)| {
                let mut v = Vec::with_capacity(hi - lo);
                trace_run(jobs[j].0, &conv[j], fast[j], &jobs[j].1[lo..hi], |i, b| v.push(f(j, lo + i, b, None)));
                v
            });
            let mut out: Vec<Vec<T>> = jobs.iter().map(|(_, r)| Vec::with_capacity(r.len())).collect();
            for (&(j, ..), part) in blocks.iter().zip(parts) {
                out[j].extend(part);
            }
            return out;
        }
        let flat: Vec<(usize, usize)> = jobs.iter().enumerate().flat_map(|(j, (_, rays))| (0..rays.len()).map(move |i| (j, i))).collect();
        let all = crate::par::map(&flat, |&(j, i)| {
            let (a, b) = trace_one(jobs[j].0, &conv[j], &jobs[j].1[i], pol);
            f(j, i, &a, b.as_ref())
        });
        if jobs.len() == 1 {
            return vec![all];
        }
        let mut it = all.into_iter();
        jobs.iter().map(|(_, rays)| it.by_ref().take(rays.len()).collect()).collect()
    }
    Ok(match precision {
        Precision::F32 => go::<f32, T>(jobs, pol, &f),
        Precision::Df64 => go::<Df, T>(jobs, pol, &f),
        Precision::F64 => go::<f64, T>(jobs, pol, &f),
        Precision::Qf128 => go::<Qf, T>(jobs, pol, &f),
        Precision::Dd => go::<Dd, T>(jobs, pol, &f),
    })
}

/// Trace `rays` on the CPU at `precision` (with each ray's polarization if `pol`) and fold them, `block` rays at a time
/// across the threads: each block starts from `new()` and takes its rays in order through
/// `f(acc, ray index, ray, polarization)`. The blocks' results in order, so the outcome does not depend on the
/// number of threads. No record outlives its call to `f`.
pub fn trace_cpu_fold<A: Send>(sys: &BatchSystem, rays: &[Ray], precision: Precision, pol: bool, block: usize, new: impl Fn() -> A + Sync, f: impl Fn(&mut A, usize, &BatchRay, Option<&BatchPol>) + Sync) -> Vec<A> {
    trace_cpu_fold_many(&[(sys, rays)], precision, pol, block, new, |a, _, i, r, p| f(a, i, r, p)).pop().unwrap_or_default()
}

/// [`trace_cpu_fold`] for several systems, each with its own rays, in one parallel loop:
/// `f(acc, job, ray index, ray, polarization)`. Per job, its blocks' results in order; each job's rays are cut
/// into blocks from its first ray, as [`trace_cpu_fold`] cuts them, so the results are the same.
pub fn trace_cpu_fold_many<A: Send>(jobs: &[(&BatchSystem, &[Ray])], precision: Precision, pol: bool, block: usize, new: impl Fn() -> A + Sync, f: impl Fn(&mut A, usize, usize, &BatchRay, Option<&BatchPol>) + Sync) -> Vec<Vec<A>> {
    type Fold<'f, A> = dyn Fn(&mut A, usize, usize, &BatchRay, Option<&BatchPol>) + Sync + 'f;
    fn go<R: Real, A: Send>(jobs: &[(&BatchSystem, &[Ray])], pol: bool, block: usize, new: &(dyn Fn() -> A + Sync), f: &Fold<A>) -> Vec<Vec<A>> {
        let conv: Vec<Vec<SurfR<R>>> = jobs.iter().map(|(s, _)| s.surfaces.iter().map(SurfR::new).collect()).collect();
        let fast: Vec<bool> = jobs.iter().map(|(s, _)| lanes_ok(s)).collect();
        let block = block.max(1);
        let blocks: Vec<(usize, usize)> = jobs.iter().enumerate().flat_map(|(j, (_, rays))| (0..rays.len().div_ceil(block)).map(move |b| (j, b * block))).collect();
        if !pol && blocks.len() < 4 * crate::par::threads() {
            // too few blocks to keep the threads busy: trace the rays in short runs across the
            // threads, then fold each block in order (the same results; the records of a few
            // blocks are small)
            let lens: Vec<usize> = jobs.iter().map(|(_, r)| r.len()).collect();
            let rs = runs(&lens);
            let parts = crate::par::map(&rs, |&(j, lo, hi)| {
                let mut v = Vec::with_capacity(hi - lo);
                trace_run(jobs[j].0, &conv[j], fast[j], &jobs[j].1[lo..hi], |_, b| v.push(*b));
                v
            });
            let mut recs: Vec<Vec<BatchRay>> = lens.iter().map(|n| Vec::with_capacity(*n)).collect();
            for (&(j, ..), part) in rs.iter().zip(parts) {
                recs[j].extend(part);
            }
            let mut out: Vec<Vec<A>> = jobs.iter().map(|_| vec![]).collect();
            for &(j, lo) in &blocks {
                let mut acc = new();
                for (i, r) in recs[j][lo..(lo + block).min(lens[j])].iter().enumerate() {
                    f(&mut acc, j, lo + i, r, None);
                }
                out[j].push(acc);
            }
            return out;
        }
        let accs = crate::par::map(&blocks, |&(j, lo)| {
            let (sys, rays) = jobs[j];
            let mut acc = new();
            let rays = &rays[lo..(lo + block).min(rays.len())];
            if pol {
                // with the polarization: one ray at a time (the eight-ray path is geometric)
                for (i, ray) in rays.iter().enumerate() {
                    let (r, p) = trace_one(sys, &conv[j], ray, true);
                    f(&mut acc, j, lo + i, &r, p.as_ref());
                }
            } else {
                trace_run(sys, &conv[j], fast[j], rays, |i, r| f(&mut acc, j, lo + i, r, None));
            }
            acc
        });
        let mut out: Vec<Vec<A>> = jobs.iter().map(|_| vec![]).collect();
        for (&(j, _), a) in blocks.iter().zip(accs) {
            out[j].push(a);
        }
        out
    }
    match precision {
        Precision::F32 => go::<f32, A>(jobs, pol, block, &new, &f),
        Precision::Df64 => go::<Df, A>(jobs, pol, block, &new, &f),
        Precision::F64 => go::<f64, A>(jobs, pol, block, &new, &f),
        Precision::Qf128 => go::<Qf, A>(jobs, pol, block, &new, &f),
        Precision::Dd => go::<Dd, A>(jobs, pol, block, &new, &f),
    }
}

/// Trace `rays` on the CPU at `precision`.
pub fn trace_cpu(sys: &BatchSystem, rays: &[Ray], precision: Precision) -> Vec<BatchRay> {
    match precision {
        Precision::F32 => trace_in::<f32>(sys, rays),
        Precision::Df64 => trace_in::<Df>(sys, rays),
        Precision::F64 => trace_in::<f64>(sys, rays),
        Precision::Qf128 => trace_in::<Qf>(sys, rays),
        Precision::Dd => trace_in::<Dd>(sys, rays),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::material::Material;
    use crate::system::{from_prescription, Row};
    use crate::V3;

    /// A cemented doublet, an aspheric singlet and an image plane.
    fn system() -> crate::system::System {
        let glass = Material::Constant { n: 1.5168, k: 0.0 };
        let flint = Material::Constant { n: 1.6727, k: 0.0 };
        let mut rows = vec![
            Row::new(61.0, 6.0, glass.clone(), 12.5),
            Row::new(-44.0, 2.5, flint, 12.5),
            Row::new(-128.0, 5.0, Material::air(), 12.5),
            Row::new(80.0, 4.0, glass, 12.0),
            Row::new(f64::INFINITY, 80.0, Material::air(), 12.0),
            Row::new(f64::INFINITY, 0.0, Material::air(), 40.0),
        ];
        rows[3] = rows[3].clone().conic(-0.6);
        let mut sys = from_prescription("t", Material::air(), &rows);
        if let Shape::Conic { c, k } = sys.surfaces[3].shape.clone() {
            sys.surfaces[3].shape = Shape::EvenAsphere { c, k, coeffs: vec![-2.0e-6, 3.0e-9, -1.0e-12] };
        }
        sys
    }

    fn rays() -> Vec<Ray> {
        let mut v = vec![];
        for i in -6..=6 {
            for j in -6..=6 {
                let (x, y) = (i as f64 * 1.9, j as f64 * 1.9);
                let a = 0.05f64;
                v.push(Ray { r: V3::new(x, y, -10.0), k: V3::new(0.0, a.sin(), a.cos()), wavelength_um: 0.5876 });
            }
        }
        v
    }

    /// Planes, conics and aspheres, with what can stop a ray: steep curves that rays miss, apertures,
    /// total internal reflection in dense glass, a tilted and decentered mirror, a plane met edge-on.
    fn lane_systems() -> Vec<crate::system::System> {
        let dense = Material::Constant { n: 1.9, k: 0.0 };
        let glass = Material::Constant { n: 1.5168, k: 0.0 };
        let rows = vec![
            Row::new(18.0, 6.0, dense.clone(), 11.0),
            Row::new(-30.0, 2.5, glass.clone(), 12.5).conic(-0.7),
            Row::new(f64::INFINITY, 3.0, dense, 12.0),
            Row::new(-12.0, 5.0, Material::air(), 9.0).conic(2.0),
            Row::new(f64::INFINITY, 30.0, Material::air(), 20.0),
            Row::new(f64::INFINITY, 0.0, Material::air(), 15.0),
        ];
        let plain = from_prescription("lanes", Material::air(), &rows);
        // a tilted, decentered concave mirror after the lens, then an absorbing stop
        let mut folded = from_prescription("lanes", Material::air(), &rows);
        folded.surfaces[4].shape = Shape::Conic { c: -1.0 / 60.0, k: -0.5 };
        folded.surfaces[4].mode = Mode::Reflect;
        folded.surfaces[4].rotation = crate::math::rot_x(0.2);
        folded.surfaces[4].origin += V3::new(0.4, -0.3, 0.0);
        folded.surfaces[5].origin = V3::new(0.0, -8.0, folded.surfaces[3].origin.z + 10.0);
        let mut stopped = from_prescription("lanes", Material::air(), &rows);
        stopped.surfaces[2].behaviour = Behaviour::Absorb;
        stopped.surfaces[2].aperture = Aperture::Annular { inner: 4.0, outer: 12.0 };
        // aspheres: iterated crossings, some rays missing the steep edge
        let mut aspheric = from_prescription("lanes", Material::air(), &rows);
        aspheric.surfaces[0].shape = Shape::EvenAsphere { c: 1.0 / 18.0, k: -0.4, coeffs: vec![-3.0e-5, 2.0e-7] };
        aspheric.surfaces[3].shape = Shape::EvenAsphere { c: -1.0 / 12.0, k: 2.0, coeffs: vec![4.0e-5, -1.0e-7, 3.0e-10] };
        vec![plain, folded, stopped, aspheric]
    }

    /// Rays from near the axis to grazing, some starting off to the side.
    fn lane_rays() -> Vec<Ray> {
        let mut v = vec![];
        for i in -7..=7 {
            for j in -7..=7 {
                let (x, y) = (i as f64 * 1.7, j as f64 * 1.7);
                let a = 0.11 * j as f64 - 0.03 * i as f64;
                v.push(Ray { r: V3::new(x, y, -5.0), k: V3::new(0.02 * i as f64, a.sin(), a.cos()).normalize(), wavelength_um: 0.55 });
            }
        }
        v.push(Ray { r: V3::new(0.0, 0.0, -5.0), k: V3::new(1.0, 0.0, 0.0), wavelength_um: 0.55 });
        v
    }

    #[test]
    fn lanes_match_one_ray_at_a_time_bit_for_bit() {
        fn check<R: Real>(b: &BatchSystem, rays: &[Ray]) -> [usize; 5] {
            assert!(lanes::eligible(b));
            let conv: Vec<SurfR<R>> = b.surfaces.iter().map(SurfR::new).collect();
            let mut fates = [0; 5];
            // groups of every size from 1 to L, so padded lanes are covered too
            let mut at = 0;
            let mut size = 1;
            while at < rays.len() {
                let group = &rays[at..(at + size).min(rays.len())];
                let mut out = [lanes::BLANK; lanes::L];
                lanes::trace(b, &conv, group, &mut out);
                for (ray, got) in group.iter().zip(&out) {
                    let want = trace_one(b, &conv, ray, false).0;
                    assert_eq!(*got, want, "{} {ray:?}", R::NAME);
                    fates[want.stop as usize] += 1;
                }
                at += group.len();
                size = size % lanes::L + 1;
            }
            fates
        }
        let rays = lane_rays();
        let mut seen = [0; 5];
        for sys in lane_systems() {
            let p = sys.prepare(0.55);
            let b = BatchSystem::new(&p).unwrap();
            for (s, f) in seen.iter_mut().zip(check::<f64>(&b, &rays)) {
                *s += f;
            }
            check::<f32>(&b, &rays);
            check::<Df>(&b, &rays);
            check::<Dd>(&b, &rays);
            // and through the parallel entry points, which cut the rays into runs
            for prec in [Precision::F32, Precision::F64] {
                let one: Vec<BatchRay> = match prec {
                    Precision::F32 => { let c: Vec<SurfR<f32>> = b.surfaces.iter().map(SurfR::new).collect(); rays.iter().map(|r| trace_one(&b, &c, r, false).0).collect() }
                    _ => { let c: Vec<SurfR<f64>> = b.surfaces.iter().map(SurfR::new).collect(); rays.iter().map(|r| trace_one(&b, &c, r, false).0).collect() }
                };
                assert_eq!(trace_cpu(&b, &rays, prec), one);
                assert_eq!(trace_cpu_many(&[(&b, &rays[..])], prec).pop().unwrap(), one);
            }
        }
        // every way of stopping occurs (ok, missed, vignetted, absorbed); TIR keeps rays going
        assert!(seen[Stop::Ok as usize] > 20 && seen[Stop::Missed as usize] > 0 && seen[Stop::Vignetted as usize] > 0 && seen[Stop::Absorbed as usize] > 0, "{seen:?}");
    }

    #[test]
    fn f64_matches_the_full_tracer() {
        let sys = system();
        let p = sys.prepare(0.5876);
        let b = BatchSystem::new(&p).unwrap();
        let rays = rays();
        let got = trace_cpu(&b, &rays, Precision::F64);
        let mut n_ok = 0;
        for (ray, g) in rays.iter().zip(&got) {
            let path = p.trace_geometric(ray);
            let want = match path.status {
                crate::ray::RayStatus::Ok => Stop::Ok,
                crate::ray::RayStatus::Missed { .. } => Stop::Missed,
                crate::ray::RayStatus::Vignetted { .. } => Stop::Vignetted,
                _ => Stop::Absorbed,
            };
            assert_eq!(g.stop, want);
            if want == Stop::Ok {
                n_ok += 1;
                let h = path.hits.last().unwrap();
                for a in 0..3 {
                    assert!((g.r[a].0 - h.r[a]).abs() < 1e-11, "{:?} vs {:?}", g.r, h.r);
                    assert!((g.k[a].0 - h.k_out[a]).abs() < 1e-13);
                }
                assert!((g.opl.0 - h.opl_cum).abs() < 1e-11);
            }
        }
        assert!(n_ok > 50 && n_ok < rays.len(), "{n_ok} rays through");
    }

    #[test]
    fn every_precision_agrees_with_double_double() {
        let sys = system();
        let p = sys.prepare(0.5876);
        let b = BatchSystem::new(&p).unwrap();
        let rays = rays();
        let reference = trace_cpu(&b, &rays, Precision::Dd);
        // (precision, bound on |Δr| in mm and |Δopl| in mm)
        for (prec, tol) in [(Precision::F32, 1e-4), (Precision::Df64, 1e-11), (Precision::F64, 1e-12), (Precision::Qf128, 1e-25)] {
            let got = trace_cpu(&b, &rays, prec);
            let mut worst = 0.0f64;
            for (g, w) in got.iter().zip(&reference) {
                assert_eq!(g.stop, w.stop, "{}", prec.name());
                if g.stop != Stop::Ok {
                    continue;
                }
                let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
                for i in 0..3 {
                    worst = worst.max(d(g.r[i], w.r[i]));
                }
                worst = worst.max(d(g.opl, w.opl));
            }
            assert!(worst < tol, "{}: worst deviation {worst:e} mm ≥ {tol:e}", prec.name());
        }
    }

    /// The doublet with its last lens made each freeform shape in turn.
    pub(crate) fn freeform_systems() -> Vec<(&'static str, crate::system::System)> {
        let (c, k) = (1.0 / 80.0, -0.6);
        let fringe: Vec<f64> = (0..37).map(|j| if j == 0 { 0.0 } else { 0.004 * (-1f64).powi(j) / (1.0 + j as f64) }).collect();
        let standard: Vec<f64> = (0..28).map(|j| if j < 3 { 0.0 } else { 0.003 * (j as f64 * 0.7).sin() }).collect();
        let shapes = [
            ("biconic", Shape::Biconic { cx: c, cy: 1.0 / 95.0, kx: k, ky: 0.3 }),
            (
                "polynomial",
                Shape::Polynomial {
                    c,
                    k,
                    terms: vec![[2.0, 0.0, 1e-4], [0.0, 2.0, -8e-5], [1.0, 1.0, 5e-5], [3.0, 0.0, 2e-6], [1.0, 2.0, -1e-6], [4.0, 0.0, 3e-8], [2.0, 2.0, -2e-8], [0.0, 4.0, 1e-8]],
                },
            ),
            ("zernike fringe", Shape::Zernike { c, k, norm: 12.0, coeffs: fringe, standard: false }),
            ("zernike standard", Shape::Zernike { c, k, norm: 12.5, coeffs: standard, standard: true }),
            ("qcon", Shape::Qcon { c, k, norm: 12.0, coeffs: vec![0.01, -0.005, 0.002, 0.001, -0.0005, 0.0002] }),
        ];
        shapes
            .into_iter()
            .map(|(name, shape)| {
                let mut sys = system();
                sys.surfaces[3].shape = shape;
                (name, sys)
            })
            .collect()
    }

    #[test]
    fn freeforms_match_the_full_tracer_and_double_double() {
        let rays = rays();
        for (name, sys) in freeform_systems() {
            let p = sys.prepare(0.5876);
            let b = BatchSystem::new(&p).unwrap();
            let got = trace_cpu(&b, &rays, Precision::F64);
            let mut n_ok = 0;
            for (ray, g) in rays.iter().zip(&got) {
                let path = p.trace_geometric(ray);
                let want = match path.status {
                    crate::ray::RayStatus::Ok => Stop::Ok,
                    crate::ray::RayStatus::Missed { .. } => Stop::Missed,
                    crate::ray::RayStatus::Vignetted { .. } => Stop::Vignetted,
                    _ => Stop::Absorbed,
                };
                assert_eq!(g.stop, want, "{name}");
                if want == Stop::Ok {
                    n_ok += 1;
                    let h = path.hits.last().unwrap();
                    for a in 0..3 {
                        assert!((g.r[a].0 - h.r[a]).abs() < 1e-10, "{name}: {:?} vs {:?}", g.r, h.r);
                        assert!((g.k[a].0 - h.k_out[a]).abs() < 1e-12, "{name}");
                    }
                    assert!((g.opl.0 - h.opl_cum).abs() < 1e-10, "{name}");
                }
            }
            assert!(n_ok > 50, "{name}: {n_ok} rays through");
            let reference = trace_cpu(&b, &rays, Precision::Dd);
            for (prec, tol) in [(Precision::F32, 3e-4), (Precision::Df64, 1e-10), (Precision::F64, 1e-12), (Precision::Qf128, 1e-24)] {
                let got = trace_cpu(&b, &rays, prec);
                let mut worst = 0.0f64;
                for (g, w) in got.iter().zip(&reference) {
                    assert_eq!(g.stop, w.stop, "{name} {}", prec.name());
                    if g.stop != Stop::Ok {
                        continue;
                    }
                    let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
                    for i in 0..3 {
                        worst = worst.max(d(g.r[i], w.r[i]));
                    }
                    worst = worst.max(d(g.opl, w.opl));
                }
                eprintln!("{name} {}: {worst:e}", prec.name());
                assert!(worst < tol, "{name} {}: worst deviation {worst:e} mm ≥ {tol:e}", prec.name());
            }
        }
    }

    #[test]
    fn zernike_monomials_reproduce_the_zernike_sag() {
        for standard in [false, true] {
            let coeffs: Vec<f64> = (0..if standard { 66 } else { 37 }).map(|j| 0.01 * ((j as f64) * 1.3).cos()).collect();
            let terms = crate::freeform::zernike_monomials(&coeffs, 7.0, standard).unwrap();
            for &(x, y) in &[(0.0, 0.0), (1.5, -2.0), (-4.9, 3.3), (6.9, 0.4), (-0.2, -6.95)] {
                let want = crate::freeform::zernike_sag(&coeffs, 7.0, standard, x, y);
                let (mut z, mut zx, mut zy) = (0.0, 0.0, 0.0);
                for &(i, j, (a, lo)) in &terms {
                    let a = a + lo;
                    z += a * x.powi(i as i32) * y.powi(j as i32);
                    if i > 0 {
                        zx += a * i as f64 * x.powi(i as i32 - 1) * y.powi(j as i32);
                    }
                    if j > 0 {
                        zy += a * j as f64 * x.powi(i as i32) * y.powi(j as i32 - 1);
                    }
                }
                assert!((z - want.0).abs() < 1e-11 && (zx - want.1).abs() < 1e-11 && (zy - want.2).abs() < 1e-11, "{standard} at ({x}, {y}): {:?} vs {:?}", (z, zx, zy), want);
            }
        }
        // above order 20 the expansion is refused
        let mut c = vec![0.0; 300];
        c[299] = 1.0;
        assert!(crate::freeform::zernike_monomials(&c, 1.0, true).is_none());
    }

    /// The doublet and singlet with coatings and absorbing glass, and a metal mirror.
    fn coated_systems() -> Vec<crate::system::System> {
        use crate::thinfilm::coating::{Coating, Medium, Thickness};
        let q = |n: f64| (Medium::index(n), Thickness::Qwot { at_um: 0.55 });
        let ar = Coating::new("ar").layer(q(1.38).0, q(1.38).1);
        let hr = Coating::new("hr").repeat(5, |c| c.layer(q(2.1).0, q(2.1).1).layer(q(1.46).0, q(1.46).1));
        let metal = Coating::new("m").layer(Medium::iso(Material::Constant { n: 0.96, k: 6.69 }), Thickness::Nm(30.0));
        let glass = Material::Constant { n: 1.5168, k: 2.0e-6 };
        let flint = Material::Constant { n: 1.6727, k: 0.0 };
        let rows = vec![
            Row::new(61.0, 6.0, glass.clone(), 12.5).coating(ar.clone()),
            Row::new(-44.0, 2.5, flint, 12.5),
            Row::new(-128.0, 5.0, Material::air(), 12.5).coating(hr),
            Row::new(80.0, 4.0, glass, 12.0).conic(-0.6).coating(metal),
            Row::new(f64::INFINITY, 80.0, Material::air(), 12.0).coating(ar),
            Row::new(f64::INFINITY, 0.0, Material::air(), 40.0),
        ];
        let lens = from_prescription("lens", Material::air(), &rows);
        let mut m = Row::new(-300.0, -120.0, Material::Constant { n: 0.96, k: 6.69 }, 20.0);
        m.mirror = true;
        let mirror = from_prescription("mirror", Material::air(), &[m, Row::new(f64::INFINITY, 0.0, Material::air(), 40.0)]);
        vec![lens, mirror]
    }

    #[test]
    fn polarization_matches_the_full_tracer() {
        for sys in coated_systems() {
            let p = sys.prepare(0.5876);
            let b = BatchSystem::new(&p).unwrap();
            assert!(b.pol_unsupported.is_none());
            let rays = rays();
            let got = trace_cpu_many_pol(&[(&b, &rays)], Precision::F64).unwrap().remove(0);
            let reference = trace_cpu_many_pol(&[(&b, &rays)], Precision::Dd).unwrap().remove(0);
            let mut n_ok = 0;
            let (mut worst, mut worst_dd) = (0.0f64, 0.0f64);
            for ((ray, (g, gp)), (_, dp)) in rays.iter().zip(&got).zip(&reference) {
                let path = p.trace(ray);
                if g.stop != Stop::Ok || !matches!(path.status, crate::ray::RayStatus::Ok) {
                    continue;
                }
                n_ok += 1;
                let h = path.hits.last().unwrap();
                for i in 0..3 {
                    for j in 0..3 {
                        let w = h.prt_cum[(i, j)];
                        let (re, im) = (gp.prt[3 * i + j][0].0, gp.prt[3 * i + j][1].0);
                        worst = worst.max((re - w.re).abs()).max((im - w.im).abs());
                        worst = worst.max((gp.q[3 * i + j].0 - h.q_cum[(i, j)]).abs());
                        let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
                        worst_dd = worst_dd.max(d(gp.prt[3 * i + j][0], dp.prt[3 * i + j][0])).max(d(gp.prt[3 * i + j][1], dp.prt[3 * i + j][1]));
                    }
                }
                worst = worst.max((gp.flux.0 - h.flux_factor_cum).abs() / h.flux_factor_cum.max(1e-300));
                let b0 = &path.hits[0].basis_in;
                for a in 0..3 {
                    worst = worst.max((gp.s_in[a].0 - b0.s[a]).abs()).max((gp.p_in[a].0 - b0.p[a]).abs());
                    worst = worst.max((gp.s_out[a].0 - h.basis_out.s[a]).abs()).max((gp.p_out[a].0 - h.basis_out.p[a]).abs());
                }
            }
            assert!(n_ok > 50, "{}: {n_ok} rays through", sys.name);
            assert!(worst < 1e-11, "{}: worst deviation from the full tracer {worst:e}", sys.name);
            assert!(worst_dd < 1e-12, "{}: f64 against double-double {worst_dd:e}", sys.name);
        }
    }

    #[test]
    fn polarization_reaches_each_precision() {
        for sys in coated_systems() {
            let p = sys.prepare(0.5876);
            let b = BatchSystem::new(&p).unwrap();
            let rays = rays();
            let reference = trace_cpu_many_pol(&[(&b, &rays)], Precision::Dd).unwrap().remove(0);
            for (prec, tol) in [(Precision::F32, 1e-5), (Precision::Df64, 1e-12), (Precision::F64, 1e-14), (Precision::Qf128, 1e-26)] {
                let got = trace_cpu_many_pol(&[(&b, &rays)], prec).unwrap().remove(0);
                let mut worst = 0.0f64;
                for ((g, gp), (w, wp)) in got.iter().zip(&reference) {
                    assert_eq!(g.stop, w.stop);
                    if g.stop != Stop::Ok {
                        continue;
                    }
                    let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
                    for i in 0..9 {
                        worst = worst.max(d(gp.prt[i][0], wp.prt[i][0])).max(d(gp.prt[i][1], wp.prt[i][1])).max(d(gp.q[i], wp.q[i]));
                    }
                    worst = worst.max(d(gp.flux, wp.flux));
                }
                assert!(worst < tol, "{} {}: worst {worst:e} ≥ {tol:e}", sys.name, prec.name());
            }
        }
    }

    #[test]
    fn refuses_what_it_cannot_trace() {
        let mut sys = system();
        sys.surfaces[1].shape = Shape::Polynomial { c: 0.01, k: 0.0, terms: vec![[21.0, 0.0, 1e-30]] };
        let p = sys.prepare(0.55);
        assert!(BatchSystem::new(&p).unwrap_err().contains("polynomial power"));
        sys.surfaces[1].shape = Shape::Qcon { c: 0.01, k: 0.0, norm: 10.0, coeffs: vec![0.0; MAX_QCON + 1] };
        let p = sys.prepare(0.55);
        assert!(BatchSystem::new(&p).unwrap_err().contains("Q-con"));
    }
}
