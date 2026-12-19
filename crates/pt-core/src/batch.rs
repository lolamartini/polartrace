//! Batch geometric tracer at a chosen floating-point precision.
//!
//! The same ray paths as [`crate::system::PreparedSystem::trace_geometric`] for
//! the common subset of systems (planes, conics and even aspheres in any pose,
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

/// Most even-asphere coefficients (a4 … a26) the batch tracer takes.
pub const MAX_COEFFS: usize = 12;

/// Surface shapes the batch tracer handles.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Plane = 0,
    Conic = 1,
    EvenAsphere = 2,
}

/// One surface, flattened to numbers.
#[derive(Clone, Debug)]
pub struct BatchSurface {
    /// Index in the system's surface list (reported as `at`).
    pub index: usize,
    pub origin: [f64; 3],
    /// Rotation, row-major (its columns are the local axes in global coordinates).
    pub rot: [f64; 9],
    pub kind: Kind,
    pub c: f64,
    pub k: f64,
    pub coeffs: Vec<f64>,
    pub aperture: Aperture,
    pub reflect: bool,
    pub absorb: bool,
    /// Index after the surface (real part; `n_out_im` the extinction coefficient).
    pub n_out: f64,
    pub n_out_im: f64,
    /// Isotropic coating layers at the wavelength, from the incident (front) side: (n, κ, thickness nm).
    pub layers: Vec<(f64, f64, f64)>,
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
        for (i, s) in p.system.surfaces.iter().enumerate() {
            if s.nonseq || s.behaviour == Behaviour::Pass {
                continue;
            }
            let why = |what: &str| format!("surface {} ('{}'): {what} needs the full tracer (backend \"cpu\", precision \"f64\" in the other commands)", i, s.name);
            if s.grating.is_some() {
                return Err(why("a grating"));
            }
            if s.crystal.is_some() {
                return Err(why("a crystal"));
            }
            if s.grin.is_some() {
                return Err(why("a gradient-index medium"));
            }
            if s.deform.is_some() {
                return Err(why("a deformation"));
            }
            let (kind, c, k, coeffs) = match &s.shape {
                Shape::Plane => (Kind::Plane, 0.0, 0.0, vec![]),
                Shape::Conic { c, k } => (Kind::Conic, *c, *k, vec![]),
                Shape::EvenAsphere { c, k, coeffs } => {
                    if coeffs.len() > MAX_COEFFS {
                        return Err(why(&format!("more than {MAX_COEFFS} asphere coefficients")));
                    }
                    (Kind::EvenAsphere, *c, *k, coeffs.clone())
                }
                Shape::Biconic { .. } => return Err(why("a biconic")),
                Shape::Polynomial { .. } => return Err(why("a polynomial freeform")),
                Shape::Zernike { .. } => return Err(why("a Zernike freeform")),
                Shape::Qcon { .. } => return Err(why("a Q-con asphere")),
                Shape::Mesh { .. } => return Err(why("a mesh")),
            };
            let co = &p.coatings[i];
            let pol_why = if !co.isotropic {
                Some("an anisotropic coating")
            } else if s.coating_taper.is_some() {
                Some("a tapered coating")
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
                coeffs,
                aperture: s.aperture,
                reflect: s.mode == Mode::Reflect,
                absorb: s.behaviour == Behaviour::Absorb,
                n_out: p.n_after[i].re,
                n_out_im: p.n_after[i].im,
                layers: if co.isotropic { co.iso.iter().map(|l| (l.n.re, l.n.im, l.d_nm)).collect() } else { vec![] },
            });
        }
        Ok(BatchSystem { n_ambient: p.n_ambient.re, n_ambient_im: p.n_ambient.im, wavelength_um: p.wavelength_um, surfaces: out, pol_unsupported })
    }
}

/// Where a ray stopped.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stop {
    Ok = 0,
    Missed = 1,
    Vignetted = 2,
    Absorbed = 3,
}

impl Stop {
    pub fn from_code(c: u32) -> Stop {
        match c {
            0 => Stop::Ok,
            1 => Stop::Missed,
            2 => Stop::Vignetted,
            _ => Stop::Absorbed,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Stop::Ok => "ok",
            Stop::Missed => "missed",
            Stop::Vignetted => "vignetted",
            Stop::Absorbed => "absorbed",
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
fn iso_film<R: Real>(n_in: Cx<R>, layers: &[(Cx<R>, R)], reversed: bool, n_out: Cx<R>, k0: R, a2: R) -> [Cx<R>; 4] {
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
        let delta = q.scale(k0 * d);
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
    coeffs: Vec<R>,
    n_out: R,
    n_out_c: Cx<R>,
    layers: Vec<(Cx<R>, R)>,
}

impl<R: Real> SurfR<R> {
    fn new(s: &BatchSurface) -> Self {
        let f = R::from_f64;
        SurfR {
            origin: V::new(f(s.origin[0]), f(s.origin[1]), f(s.origin[2])),
            rot: s.rot.map(f),
            c: f(s.c),
            k: f(s.k),
            coeffs: s.coeffs.iter().map(|a| f(*a)).collect(),
            n_out: f(s.n_out),
            n_out_c: Cx::new(f(s.n_out), f(s.n_out_im)),
            layers: s.layers.iter().map(|l| (Cx::new(f(l.0), f(l.1)), f(l.2))).collect(),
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

/// Newton on `z = sag(x, y)` along the ray. Stops when the step is below a few
/// hundred roundoffs of the type.
fn newton_asphere<R: Real>(s: &SurfR<R>, o: V<R>, d: V<R>, t0: R) -> Option<(R, V<R>, V<R>)> {
    let mut t = t0;
    for _ in 0..60 {
        let p = o.add(d.scale(t));
        let (z, zx, zy) = asphere_sag(s, p.x, p.y)?;
        let f = p.z - z;
        let fp = d.z - zx * d.x - zy * d.y;
        if fp.approx().abs() < 1e-14 {
            return None;
        }
        let dt = f / fp;
        t = t - dt;
        if dt.approx().abs() <= 256.0 * R::EPS * (1.0 + t.approx().abs()) {
            let p = o.add(d.scale(t));
            let (_, zx, zy) = asphere_sag(s, p.x, p.y)?;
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
            newton_asphere(s, o, d, t0)
        }
    }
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
    for (bs, s) in sys.surfaces.iter().zip(conv) {
        at = bs.index;
        let o_l = s.to_local(r.sub(s.origin));
        let d_l = s.to_local(k);
        let Some((t, p_l, n_l)) = intersect(bs, s, o_l, d_l) else {
            stop = Stop::Missed;
            break;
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
        let (k_out, reflecting) = if bs.reflect {
            (reflect(k), true)
        } else {
            let mu = n_cur / s.n_out;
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
            let s_v = if sx.dot(sx).sqrt().approx() < 1e-12 {
                let a = if k.x.approx().abs() < 0.9 { V::new(one, zero, zero) } else { V::new(zero, one, zero) };
                k.cross(a).normalize()
            } else {
                sx.normalize()
            };
            let (p_in, p_out) = (k.cross(s_v), k_out.cross(s_v));
            // the coating in the tangent frame of the surface's own normal: reversed from the back
            let cg = k.dot(n_g);
            let a2 = n_cur_c.re * n_cur_c.re * (one - cg * cg);
            let film = iso_film(n_cur_c, &s.layers, cg.approx() < 0.0, s.n_out_c, k0, a2);
            let (j0, j1) = if reflecting { (film[0], film[1]) } else { (film[2], film[3]) };
            // flux factor: cosines on refraction, bulk absorption over the segment
            let mut flux = if reflecting {
                one
            } else if (n_cur * ci).approx() > 0.0 {
                let co = k_out.dot(eta);
                let co = if co.approx() < 0.0 { -co } else { co };
                (s.n_out * co) / (n_cur * ci)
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
        opl = opl + n_cur * t;
        if !reflecting {
            n_cur = s.n_out;
            n_cur_c = s.n_out_c;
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
    crate::par::map(rays, |r| trace_one(sys, &conv, r, false).0)
}

/// Trace several systems, each with its own rays, on the CPU at `precision`:
/// one parallel loop over every ray of every system.
pub fn trace_cpu_many(jobs: &[(&BatchSystem, &[Ray])], precision: Precision) -> Vec<Vec<BatchRay>> {
    fn go<R: Real>(jobs: &[(&BatchSystem, &[Ray])]) -> Vec<Vec<BatchRay>> {
        let conv: Vec<Vec<SurfR<R>>> = jobs.iter().map(|(s, _)| s.surfaces.iter().map(SurfR::new).collect()).collect();
        let flat: Vec<(usize, &Ray)> = jobs.iter().enumerate().flat_map(|(j, (_, rays))| rays.iter().map(move |r| (j, r))).collect();
        let all = crate::par::map(&flat, |(j, r)| trace_one(jobs[*j].0, &conv[*j], r, false).0);
        let mut it = all.into_iter();
        jobs.iter().map(|(_, rays)| it.by_ref().take(rays.len()).collect()).collect()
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
        sys.surfaces[1].shape = Shape::Biconic { cx: 0.01, cy: 0.02, kx: 0.0, ky: 0.0 };
        let p = sys.prepare(0.55);
        assert!(BatchSystem::new(&p).unwrap_err().contains("biconic"));
    }
}
