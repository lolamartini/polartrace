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
    /// Real index after the surface.
    pub n_out: f64,
}

/// A system the batch tracer can run, at one wavelength.
#[derive(Clone, Debug)]
pub struct BatchSystem {
    pub n_ambient: f64,
    pub surfaces: Vec<BatchSurface>,
}

impl BatchSystem {
    /// Flatten a prepared system, or say why it needs the full tracer.
    pub fn new(p: &PreparedSystem) -> Result<BatchSystem, String> {
        let mut out = vec![];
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
            });
        }
        Ok(BatchSystem { n_ambient: p.n_ambient.re, surfaces: out })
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

/// Trace one ray through the batch system.
fn trace_one<R: Real>(sys: &BatchSystem, conv: &[SurfR<R>], ray: &Ray) -> BatchRay {
    let f = R::from_f64;
    let mut r = V::new(f(ray.r.x), f(ray.r.y), f(ray.r.z));
    let mut k = V::new(f(ray.k.x), f(ray.k.y), f(ray.k.z));
    let mut n_cur = f(sys.n_ambient);
    let mut opl = R::zero();
    let mut stop = Stop::Ok;
    let mut at = 0;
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
        let mut eta = s.to_global(n_l);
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
        opl = opl + n_cur * t;
        if !reflecting {
            n_cur = s.n_out;
        }
        r = hit;
        k = k_out;
    }
    BatchRay { stop, at, r: r.dd(), k: k.dd(), opl: opl.to_dd() }
}

/// Trace `rays` on the CPU in `R` (in parallel through [`crate::par`]).
pub fn trace_in<R: Real>(sys: &BatchSystem, rays: &[Ray]) -> Vec<BatchRay> {
    let conv: Vec<SurfR<R>> = sys.surfaces.iter().map(SurfR::new).collect();
    crate::par::map(rays, |r| trace_one(sys, &conv, r))
}

/// Trace several systems, each with its own rays, on the CPU at `precision`:
/// one parallel loop over every ray of every system.
pub fn trace_cpu_many(jobs: &[(&BatchSystem, &[Ray])], precision: Precision) -> Vec<Vec<BatchRay>> {
    fn go<R: Real>(jobs: &[(&BatchSystem, &[Ray])]) -> Vec<Vec<BatchRay>> {
        let conv: Vec<Vec<SurfR<R>>> = jobs.iter().map(|(s, _)| s.surfaces.iter().map(SurfR::new).collect()).collect();
        let flat: Vec<(usize, &Ray)> = jobs.iter().enumerate().flat_map(|(j, (_, rays))| rays.iter().map(move |r| (j, r))).collect();
        let all = crate::par::map(&flat, |(j, r)| trace_one(jobs[*j].0, &conv[*j], r));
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

    #[test]
    fn refuses_what_it_cannot_trace() {
        let mut sys = system();
        sys.surfaces[1].shape = Shape::Biconic { cx: 0.01, cy: 0.02, kx: 0.0, ky: 0.0 };
        let p = sys.prepare(0.55);
        assert!(BatchSystem::new(&p).unwrap_err().contains("biconic"));
    }
}
