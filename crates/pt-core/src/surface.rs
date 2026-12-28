//! Optical surfaces: shape, pose, aperture, interaction mode, exit medium, coating.
use crate::material::Material;
use crate::math::*;
use crate::mesh::Mesh;
use crate::thinfilm::coating::Coating;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// Surface shape in its local frame (vertex at the origin, axis along +z).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum Shape {
    Plane,
    /// Conic of revolution: curvature `c = 1/R`, conic constant `k`
    /// (0 sphere, −1 paraboloid, < −1 hyperboloid, > −1 ellipsoid).
    Conic { c: f64, k: f64 },
    /// Even asphere: conic base plus `Σ coeffs[i]·r^(2i+4)` (a4, a6, a8, …).
    EvenAsphere { c: f64, k: f64, coeffs: Vec<f64> },
    /// Biconic: separate curvature and conic constant in x and y
    /// (cylinders and toroid-like surfaces as special cases).
    Biconic { cx: f64, cy: f64, kx: f64, ky: f64 },
    /// XY polynomial freeform: conic base plus `Σ a·xⁱ·yʲ` with each term
    /// given as `[i, j, a]` (x, y in mm). Freeforms, off-axis segments and
    /// anamorphic surfaces.
    Polynomial { c: f64, k: f64, terms: Vec<[f64; 3]> },
    /// Zernike freeform: conic base plus Σ aⱼ Zⱼ(r/norm, θ) (see `freeform`);
    /// `standard`: Noll ordering and normalization, else Fringe.
    Zernike { c: f64, k: f64, norm: f64, coeffs: Vec<f64>, standard: bool },
    /// Forbes Q-con asphere: conic base plus u⁴ Σ aₘ Qₘᶜᵒⁿ(u²), u = r/norm.
    Qcon { c: f64, k: f64, norm: f64, coeffs: Vec<f64> },
    /// Triangle mesh imported from CAD (STL). `path` is kept for serialization.
    Mesh {
        path: String,
        #[serde(skip)]
        mesh: Option<Arc<Mesh>>,
    },
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub enum Aperture {
    None,
    Circular { radius: f64 },
    Annular { inner: f64, outer: f64 },
    Rectangular { half_x: f64, half_y: f64 },
    Elliptical { half_x: f64, half_y: f64 },
}

impl Aperture {
    /// Whether `(x, y)` is inside the clear aperture. Edges are inclusive with a
    /// relative tolerance of 1e-9, so a ray aimed exactly at the rim of the
    /// stop is not lost to rounding.
    pub fn contains(&self, x: f64, y: f64) -> bool {
        self.contains_within(x, y, 1e-9)
    }
    /// As [`Aperture::contains`], with relative edge tolerance `t`.
    pub fn contains_within(&self, x: f64, y: f64, t: f64) -> bool {
        #[allow(non_snake_case)]
        let T = t;
        match *self {
            Aperture::None => true,
            Aperture::Circular { radius } => x * x + y * y <= radius * radius * (1.0 + T),
            Aperture::Annular { inner, outer } => {
                let r2 = x * x + y * y;
                r2 <= outer * outer * (1.0 + T) && r2 >= inner * inner * (1.0 - T)
            }
            Aperture::Rectangular { half_x, half_y } => x.abs() <= half_x * (1.0 + T) && y.abs() <= half_y * (1.0 + T),
            Aperture::Elliptical { half_x, half_y } => (x / half_x).powi(2) + (y / half_y).powi(2) <= 1.0 + T,
        }
    }
    /// Half-extents `(x, y)` of the clear aperture, if bounded.
    pub fn extent(&self) -> Option<(f64, f64)> {
        match *self {
            Aperture::None => None,
            Aperture::Circular { radius } => Some((radius, radius)),
            Aperture::Annular { outer, .. } => Some((outer, outer)),
            Aperture::Rectangular { half_x, half_y } | Aperture::Elliptical { half_x, half_y } => Some((half_x, half_y)),
        }
    }
    /// Outline of the clear aperture as `(x, y)` points (closed loop).
    pub fn outline(&self, fallback: f64) -> Vec<(f64, f64)> {
        let ring = |ax: f64, ay: f64| -> Vec<(f64, f64)> {
            (0..=48).map(|i| {
                let a = 2.0 * std::f64::consts::PI * i as f64 / 48.0;
                (ax * a.cos(), ay * a.sin())
            }).collect()
        };
        match *self {
            Aperture::Rectangular { half_x, half_y } => {
                let mut v = vec![];
                for (x0, y0, x1, y1) in [(-1.0, -1.0, 1.0, -1.0), (1.0, -1.0, 1.0, 1.0), (1.0, 1.0, -1.0, 1.0), (-1.0, 1.0, -1.0, -1.0)] {
                    for i in 0..12 {
                        let t = i as f64 / 12.0;
                        v.push((half_x * (x0 + (x1 - x0) * t), half_y * (y0 + (y1 - y0) * t)));
                    }
                }
                v.push((-half_x, -half_y));
                v
            }
            _ => {
                let (ax, ay) = self.extent().unwrap_or((fallback, fallback));
                ring(ax, ay)
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Mode {
    Refract,
    Reflect,
}

/// What a surface does to light (row field `surface_mode`). `Auto`: refract,
/// or reflect for a mirror, and both in the non-sequential analyses (ghosts,
/// splitting, Monte Carlo). `Refract` / `Reflect`: that one only (TIR still
/// reflects). `Split`: both everywhere non-sequential (the sequential path
/// follows refraction, or reflection for a mirror). `Absorb`: rays stop here
/// (a baffle, a beam dump, a detector). `Pass`: the surface is ignored
/// (a dummy plane), except as a detector.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Behaviour {
    #[default]
    Auto,
    Refract,
    Reflect,
    Split,
    Absorb,
    Pass,
}

fn default_rot() -> M3 {
    M3::identity()
}

/// One surface of an optical system.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Surface {
    #[serde(default)]
    pub name: String,
    /// Vertex position in global coordinates (mm).
    pub origin: V3,
    /// Columns are the local x, y, z axes in global coordinates.
    #[serde(default = "default_rot")]
    pub rotation: M3,
    pub shape: Shape,
    pub aperture: Aperture,
    pub mode: Mode,
    /// Medium the ray enters after refraction (ignored for mirrors).
    pub material_after: Material,
    pub coating: Coating,
    /// Birefringent medium after the surface (overrides `material_after` in the tracer).
    #[serde(default)]
    pub crystal: Option<crate::crystal::Crystal>,
    /// Mode traced after a reflection (mirror or TIR) inside a crystal at this surface.
    #[serde(default)]
    pub reflect_mode: Option<String>,
    /// Only for non-sequential ray splitting (e.g. a prism's side face): the
    /// sequential tracer skips it.
    #[serde(default)]
    pub nonseq: bool,
    /// Depolarizing Mueller matrix carried by the surface (traced by spectral decomposition).
    #[serde(default)]
    pub depolarizer: Option<crate::depol::Depolarizer>,
    /// Ruled grating (traced in one diffraction order).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grating: Option<crate::rcwa::Grating>,
    /// Stress birefringence in the medium after this surface.
    pub stress: Option<crate::stress::Stress>,
    /// Scatter model for ghost analysis.
    pub scatter: Option<crate::scatter::Scatter>,
    /// Coating thickness across the surface (see [`CoatingTaper`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coating_taper: Option<CoatingTaper>,
    /// Gradient index of the medium after this surface (see [`crate::grin`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grin: Option<crate::grin::Grin>,
    /// Refract / reflect / split / absorb / pass (see [`Behaviour`]).
    #[serde(default)]
    pub behaviour: Behaviour,
    /// Surface deformation (e.g. from a structural/thermal FEA, STOP analysis)
    /// added to the sag: Σ aⱼ Zⱼ(r/norm, θ), Fringe or Standard Zernike terms.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deform: Option<Deform>,
}

/// Coating thickness varying across a curved surface: in a deposition chamber
/// the film is thinner where the surface slopes away from the source. The
/// factor multiplies every layer of the surface's coating at each intercept.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
pub struct CoatingTaper {
    /// Exponent p of |cos θ|.
    #[serde(default)]
    pub power: f64,
    #[serde(default)]
    pub a2: f64,
    #[serde(default)]
    pub a4: f64,
}

impl CoatingTaper {
    /// Thickness factor where the local surface normal makes angle θ with the
    /// surface's z axis (the deposition direction): |cos θ|^p · (1 + a2 sin²θ + a4 sin⁴θ).
    pub fn factor(&self, cos_t: f64) -> f64 {
        let c = cos_t.abs().min(1.0);
        let s2 = 1.0 - c * c;
        c.powf(self.power) * (1.0 + s2 * (self.a2 + s2 * self.a4))
    }
}

/// Zernike surface deformation (mm) added to any surface shape.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Deform {
    pub coeffs: Vec<f64>,
    pub norm: f64,
    #[serde(default)]
    pub standard: bool,
}

impl Surface {
    pub fn new(name: &str, origin: V3, shape: Shape) -> Surface {
        Surface {
            name: name.to_string(),
            origin,
            rotation: M3::identity(),
            shape,
            aperture: Aperture::None,
            mode: Mode::Refract,
            material_after: Material::air(),
            coating: Coating::none(),
            crystal: None,
            reflect_mode: None,
            depolarizer: None,
            grating: None,
            stress: None,
            scatter: None,
            grin: None,
            coating_taper: None,
            nonseq: false,
            behaviour: Behaviour::Auto,
            deform: None,
        }
    }
    pub fn with_rotation(mut self, r: M3) -> Self {
        self.rotation = r;
        self
    }
    pub fn with_aperture(mut self, a: Aperture) -> Self {
        self.aperture = a;
        self
    }
    pub fn with_material(mut self, m: Material) -> Self {
        self.material_after = m;
        self
    }
    pub fn with_coating(mut self, c: Coating) -> Self {
        self.coating = c;
        self
    }
    pub fn mirror(mut self) -> Self {
        self.mode = Mode::Reflect;
        self
    }

    /// Non-sequential intersection: the first crossing with `t > t_min`, in local
    /// coordinates. Returns `(t, local point, local unit normal)`.
    pub fn intersect_after(&self, o: &V3, d: &V3, t_min: f64) -> Option<(f64, V3, V3)> {
        if self.deform.is_some() {
            let base = self.intersect_after_base(o, d, t_min)?;
            return self.refine_deform(o, d, base.0).filter(|h| h.0 > t_min);
        }
        self.intersect_after_base(o, d, t_min)
    }

    fn intersect_after_base(&self, o: &V3, d: &V3, t_min: f64) -> Option<(f64, V3, V3)> {
        match &self.shape {
            Shape::Conic { c, k } => {
                let t = conic_roots(*c, *k, o, d).into_iter().flatten().filter(|t| *t > t_min).fold(f64::INFINITY, f64::min);
                if !t.is_finite() {
                    return None;
                }
                let p = o + d * t;
                Some((t, p, V3::new(-c * p.x, -c * p.y, 1.0 - c * (1.0 + k) * p.z).normalize()))
            }
            Shape::EvenAsphere { c, k, .. } => {
                // Newton from every conic crossing ahead of the ray; keep the nearest
                let mut best: Option<(f64, V3, V3)> = None;
                for t0 in conic_roots(*c, *k, o, d).into_iter().flatten() {
                    let shifted = o + d * t0;
                    if let Some((dt, p, n)) = self.intersect_base(&shifted, d) {
                        let t = t0 + dt;
                        if t > t_min && best.as_ref().map(|b| t < b.0).unwrap_or(true) {
                            best = Some((t, p, n));
                        }
                    }
                }
                best
            }
            Shape::Mesh { mesh, .. } => {
                let (t, n) = mesh.as_ref()?.intersect(o, d, t_min)?;
                Some((t, o + d * t, n))
            }
            _ => self.intersect_base(o, d).filter(|h| h.0 > t_min),
        }
    }

    /// Intersect a ray given in **local** coordinates. Returns `(t, local point,
    /// local unit normal)`. A deformation, if any, is added to the shape.
    pub fn intersect_local(&self, o: &V3, d: &V3) -> Option<(f64, V3, V3)> {
        let base = self.intersect_base(o, d)?;
        match &self.deform {
            None => Some(base),
            Some(_) => self.refine_deform(o, d, base.0),
        }
    }

    /// Sag and slopes of the undeformed shape at (x, y), from a ray along the
    /// local z axis (works for every shape, meshes included).
    fn base_sag(&self, x: f64, y: f64) -> Option<(f64, f64, f64)> {
        let (_, p, n) = self.intersect_base(&V3::new(x, y, 0.0), &V3::z())?;
        if n.z.abs() < 1e-12 {
            return None;
        }
        Some((p.z, -n.x / n.z, -n.y / n.z))
    }

    /// Newton iteration on z = base(x, y) + Δ(x, y) from the base intersection.
    fn refine_deform(&self, o: &V3, d: &V3, t0: f64) -> Option<(f64, V3, V3)> {
        let df = self.deform.as_ref()?;
        let mut t = t0;
        for _ in 0..30 {
            let p = o + d * t;
            let (zb, bx, by) = self.base_sag(p.x, p.y)?;
            let (zd, dx, dy) = crate::freeform::zernike_sag(&df.coeffs, df.norm, df.standard, p.x, p.y);
            let (gx, gy) = (bx + dx, by + dy);
            let f = p.z - zb - zd;
            let fp = d.z - gx * d.x - gy * d.y;
            if fp.abs() < 1e-14 {
                return None;
            }
            let dt = f / fp;
            t -= dt;
            if dt.abs() < 1e-13 {
                let p = o + d * t;
                let (_, bx, by) = self.base_sag(p.x, p.y)?;
                let (_, dx, dy) = crate::freeform::zernike_sag(&df.coeffs, df.norm, df.standard, p.x, p.y);
                return Some((t, p, V3::new(-(bx + dx), -(by + dy), 1.0).normalize()));
            }
        }
        None
    }

    fn intersect_base(&self, o: &V3, d: &V3) -> Option<(f64, V3, V3)> {
        match &self.shape {
            Shape::Plane => {
                if d.z.abs() < 1e-14 {
                    return None;
                }
                let t = -o.z / d.z;
                Some((t, o + d * t, V3::z()))
            }
            Shape::Conic { c, k } => {
                let t = conic_t(*c, *k, o, d)?;
                let p = o + d * t;
                let n = V3::new(-c * p.x, -c * p.y, 1.0 - c * (1.0 + k) * p.z).normalize();
                Some((t, p, n))
            }
            Shape::EvenAsphere { c, k, coeffs } => {
                let sag = |x: f64, y: f64| {
                    let r2 = x * x + y * y;
                    let (z, dz) = conic_sag(*c, *k, r2)?;
                    let mut zz = z;
                    let mut dd = dz; // dz/d(r²)
                    let mut pw = r2; // r^(2i+2)
                    for (i, a) in coeffs.iter().enumerate() {
                        let m = (i + 2) as f64;
                        dd += a * m * pw;
                        pw *= r2;
                        zz += a * pw;
                    }
                    Some((zz, 2.0 * x * dd, 2.0 * y * dd))
                };
                newton_sag(o, d, conic_t(*c, *k, o, d).or_else(|| Some(-o.z / d.z))?, sag)
            }
            Shape::Biconic { cx, cy, kx, ky } => {
                let (cx, cy, kx, ky) = (*cx, *cy, *kx, *ky);
                let sag = |x: f64, y: f64| {
                    let a = (1.0 + kx) * cx * cx * x * x + (1.0 + ky) * cy * cy * y * y;
                    if a > 1.0 {
                        return None;
                    }
                    let sq = (1.0 - a).sqrt();
                    let num = cx * x * x + cy * y * y;
                    let den = 1.0 + sq;
                    let z = num / den;
                    // dz/dx = [2 cx x · den − num · d(den)/dx] / den², d(den)/dx = −(1+kx) cx² x / sq
                    let ds = |kk: f64, cc: f64, u: f64| -((1.0 + kk) * cc * cc * u) / sq.max(1e-300);
                    let zx = (2.0 * cx * x * den - num * ds(kx, cx, x)) / (den * den);
                    let zy = (2.0 * cy * y * den - num * ds(ky, cy, y)) / (den * den);
                    Some((z, zx, zy))
                };
                if d.z.abs() < 1e-14 {
                    return None;
                }
                newton_sag(o, d, -o.z / d.z, sag)
            }
            Shape::Polynomial { c, k, terms } => {
                let sag = |x: f64, y: f64| {
                    let (z0, dz) = conic_sag(*c, *k, x * x + y * y)?;
                    let (mut z, mut zx, mut zy) = (z0, 2.0 * x * dz, 2.0 * y * dz);
                    for t in terms {
                        let (i, j, a) = (t[0] as i32, t[1] as i32, t[2]);
                        z += a * x.powi(i) * y.powi(j);
                        if i > 0 {
                            zx += a * i as f64 * x.powi(i - 1) * y.powi(j);
                        }
                        if j > 0 {
                            zy += a * j as f64 * x.powi(i) * y.powi(j - 1);
                        }
                    }
                    Some((z, zx, zy))
                };
                newton_sag(o, d, conic_t(*c, *k, o, d).or_else(|| if d.z.abs() > 1e-14 { Some(-o.z / d.z) } else { None })?, sag)
            }
            Shape::Zernike { c, k, norm, coeffs, standard } => {
                let sag = |x: f64, y: f64| {
                    let (z0, dz) = conic_sag(*c, *k, x * x + y * y)?;
                    let (z, zx, zy) = crate::freeform::zernike_sag(coeffs, *norm, *standard, x, y);
                    Some((z0 + z, 2.0 * x * dz + zx, 2.0 * y * dz + zy))
                };
                newton_sag(o, d, conic_t(*c, *k, o, d).or_else(|| if d.z.abs() > 1e-14 { Some(-o.z / d.z) } else { None })?, sag)
            }
            Shape::Qcon { c, k, norm, coeffs } => {
                let sag = |x: f64, y: f64| {
                    let (z0, dz) = conic_sag(*c, *k, x * x + y * y)?;
                    let (z, zx, zy) = crate::freeform::qcon_sag(coeffs, *norm, x, y);
                    Some((z0 + z, 2.0 * x * dz + zx, 2.0 * y * dz + zy))
                };
                newton_sag(o, d, conic_t(*c, *k, o, d).or_else(|| if d.z.abs() > 1e-14 { Some(-o.z / d.z) } else { None })?, sag)
            }
            Shape::Mesh { mesh, .. } => {
                let (t, n) = mesh.as_ref()?.intersect(o, d, 1e-9)?;
                Some((t, o + d * t, n))
            }
        }
    }
}

/// Sag and d(sag)/d(r²) of a conic.
fn conic_sag(c: f64, k: f64, r2: f64) -> Option<(f64, f64)> {
    let s = 1.0 - (1.0 + k) * c * c * r2;
    if s < 0.0 {
        return None;
    }
    let sq = s.sqrt();
    Some((c * r2 / (1.0 + sq), c / (2.0 * sq.max(1e-300))))
}

/// Ray parameters of the crossings with the vertex sheet of a conic — the sheet
/// described by the sag formula, on which `1 − c(1+k)z ≥ 0`.
fn conic_roots(c: f64, k: f64, o: &V3, d: &V3) -> [Option<f64>; 2] {
    let g = 1.0 + k;
    let a = c * (d.x * d.x + d.y * d.y + g * d.z * d.z);
    let b = 2.0 * (c * (o.x * d.x + o.y * d.y + g * o.z * d.z) - d.z);
    let cc = c * (o.x * o.x + o.y * o.y + g * o.z * o.z) - 2.0 * o.z;
    let disc = b * b - 4.0 * a * cc;
    let mut out = [None, None];
    if disc < 0.0 {
        return out;
    }
    // Numerically stable roots: q = −(b + sign(b)√disc)/2, t = cc/q and q/a. The
    // naive 2cc/(−b ± √disc) loses the far root to cancellation when the ray
    // starts on the surface (cc ≈ 0), which can fabricate a hit.
    let sq = disc.sqrt();
    let q = if b >= 0.0 { -0.5 * (b + sq) } else { -0.5 * (b - sq) };
    // slot 0 is the root 2cc/(−b + √disc), slot 1 the root 2cc/(−b − √disc)
    let (near, far) = if b >= 0.0 { (1, 0) } else { (0, 1) };
    let cand = [(near, if q.abs() < 1e-300 { None } else { Some(cc / q) }), (far, if a.abs() < 1e-300 { None } else { Some(q / a) })];
    for (i, t) in cand {
        if let Some(t) = t {
            if t.is_finite() && 1.0 - c * g * (o.z + t * d.z) >= -1e-12 {
                out[i] = Some(t);
            }
        }
    }
    out
}

/// Sequential choice: the first vertex-sheet crossing ahead of the ray, or the
/// nearest one behind it if there is none ahead.
fn conic_t(c: f64, k: f64, o: &V3, d: &V3) -> Option<f64> {
    match conic_roots(c, k, o, d) {
        [Some(t), None] | [None, Some(t)] => Some(t),
        [Some(t), Some(u)] => {
            let (lo, hi) = if t < u { (t, u) } else { (u, t) };
            Some(if lo >= -1e-9 { lo } else { hi })
        }
        [None, None] => None,
    }
}

/// Newton iteration for a ray against an explicit sag surface `z = f(x, y)`.
fn newton_sag(
    o: &V3,
    d: &V3,
    t0: f64,
    sag: impl Fn(f64, f64) -> Option<(f64, f64, f64)>,
) -> Option<(f64, V3, V3)> {
    let mut t = t0;
    for _ in 0..50 {
        let p = o + d * t;
        let (z, zx, zy) = sag(p.x, p.y)?;
        let f = p.z - z;
        let fp = d.z - zx * d.x - zy * d.y;
        if fp.abs() < 1e-14 {
            return None;
        }
        let dt = f / fp;
        t -= dt;
        if dt.abs() < 1e-13 {
            let p = o + d * t;
            let (_, zx, zy) = sag(p.x, p.y)?;
            return Some((t, p, V3::new(-zx, -zy, 1.0).normalize()));
        }
    }
    None
}
