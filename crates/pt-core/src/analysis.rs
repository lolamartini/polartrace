//! Analysis tools built on traced rays.
use crate::math::*;
use crate::polarization as pol;
use crate::prt;
use crate::ray::*;
use crate::system::*;
use serde::Serialize;

/// Collimated bundle on a square grid clipped to a circular pupil of the given
/// radius, starting at plane `z = z0`, travelling along direction `dir`.
pub fn collimated_grid(radius: f64, n: usize, z0: f64, dir: V3, wl_um: f64) -> Vec<Ray> {
    let dir = dir.normalize();
    let mut rays = vec![];
    for iy in 0..n {
        for ix in 0..n {
            let (x, y) = if n == 1 {
                (0.0, 0.0)
            } else {
                (
                    radius * (2.0 * ix as f64 / (n - 1) as f64 - 1.0),
                    radius * (2.0 * iy as f64 / (n - 1) as f64 - 1.0),
                )
            };
            if x * x + y * y <= radius * radius * (1.0 + 1e-12) {
                rays.push(Ray::new(V3::new(x, y, z0), dir, wl_um));
            }
        }
    }
    rays
}

/// Paraxial focal data from two near-axis real rays.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct FirstOrder {
    /// Effective focal length in image space, f' = n'/Φ (mm).
    pub efl: f64,
    /// Back focal distance from the last surface vertex (mm).
    pub bfl: f64,
    /// Refractive index of the image space n'.
    pub n_image: f64,
}

/// First-order properties from two real rays: the axis ray and a parallel ray
/// at a small height `h` along y. Works for folded and tilted systems: the exit
/// slope is measured against the axis ray, along the entrance y direction carried
/// through the system by the parallel-transport matrix `Q`. Positive EFL means a
/// converging exit beam; BFL is measured along the axis ray from its last intercept.
pub fn first_order(sys: &System, wl_um: f64) -> Option<FirstOrder> {
    let h = 1e-4;
    let prep = sys.prepare(wl_um);
    let a = prep.trace(&Ray::new(V3::new(0.0, 0.0, -1.0), V3::z(), wl_um));
    let b = prep.trace(&Ray::new(V3::new(0.0, h, -1.0), V3::z(), wl_um));
    if !a.ok() || !b.ok() {
        return None;
    }
    let y_exit = a.hits.last()?.q_cum * V3::y();
    let (ka, kb) = (a.end.k, b.end.k);
    let u = kb.dot(&y_exit) / kb.dot(&ka);
    if u.abs() < 1e-15 {
        return None;
    }
    let w = b.end.r - a.end.r;
    // transverse offset of ray b at the plane through a's end point ⟂ ka
    let w0 = w - kb * (w.dot(&ka) / kb.dot(&ka));
    let n_image = a.hits.last().map(|q| q.n_out.re.abs()).filter(|n| *n > 0.0).unwrap_or(1.0);
    Some(FirstOrder { efl: -h / u, bfl: -w0.dot(&y_exit) / u, n_image })
}

/// Paraxial image of an on-axis object point at `z = object_z` (global, in front
/// of the first vertex): distance from the axis ray's last intercept to where a
/// near-axis ray from the point crosses the axis ray (positive = real image
/// beyond the last surface). `None` if the exit beam is collimated.
pub fn image_distance(sys: &System, object_z: f64, wl_um: f64) -> Option<f64> {
    let u = 1e-5;
    let prep = sys.prepare(wl_um);
    let p = V3::new(0.0, 0.0, object_z);
    let a = prep.trace(&Ray::new(p, V3::z(), wl_um));
    let b = prep.trace(&Ray::new(p, V3::new(0.0, u, 1.0), wl_um));
    if !a.ok() || !b.ok() {
        return None;
    }
    let y_exit = a.hits.last()?.q_cum * V3::y();
    let (ka, kb) = (a.end.k, b.end.k);
    let slope = kb.dot(&y_exit) / kb.dot(&ka);
    if slope.abs() < 1e-14 {
        return None;
    }
    let w = b.end.r - a.end.r;
    let w0 = w - kb * (w.dot(&ka) / kb.dot(&ka));
    Some(-w0.dot(&y_exit) / slope)
}

/// Spot statistics on the final surface.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Spot {
    pub centroid: V3,
    pub rms_radius: f64,
    pub rays: usize,
}

pub fn spot(paths: &[RayPath]) -> Spot {
    let pts: Vec<V3> = paths.iter().filter(|p| p.ok()).map(|p| p.end.r).collect();
    let n = pts.len().max(1) as f64;
    let cen = pts.iter().fold(V3::zeros(), |a, b| a + b) / n;
    let rms = (pts.iter().map(|p| (p - cen).norm_squared()).sum::<f64>() / n).sqrt();
    Spot { centroid: cen, rms_radius: rms, rays: pts.len() }
}

/// Polarization summary of one traced ray.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct PolSummary {
    /// Start position of the ray (pupil coordinate).
    pub x: f64,
    pub y: f64,
    pub diattenuation: f64,
    /// Retardance with geometric rotation removed (radians).
    pub retardance: f64,
    /// Unpolarized power transmission.
    pub transmission: f64,
}

/// Retardance of a ray path with the geometric transformation removed
/// (Chipman's `Q`-matrix method): the retardance of `Q_cum⁻¹·P_cum` expressed in
/// the entrance basis.
pub fn retardance(path: &RayPath) -> f64 {
    let (Some(first), Some(last)) = (path.hits.first(), path.hits.last()) else {
        return 0.0;
    };
    let m = cm(&last.q_cum.transpose()) * last.prt_cum;
    let j = prt::jones_from_prt(&m, &first.basis_in, &first.basis_in);
    pol::retardance(&j)
}

pub fn summarize(path: &RayPath) -> Option<PolSummary> {
    let last = path.hits.last()?;
    Some(PolSummary {
        x: path.start.r.x,
        y: path.start.r.y,
        diattenuation: pol::diattenuation(&last.jones_cum),
        retardance: retardance(path),
        transmission: path.transmission_unpolarized(),
    })
}

/// Polarization pupil map: diattenuation, retardance and transmission across a
/// collimated on-axis bundle.
pub fn polarization_pupil_map(sys: &System, radius: f64, n: usize, wl_um: f64) -> Vec<PolSummary> {
    let rays = collimated_grid(radius, n, -1.0, V3::z(), wl_um);
    let prep = sys.prepare(wl_um);
    prep.trace_all(&rays).iter().filter(|p| p.ok()).filter_map(summarize).collect()
}

// ───────────── ray aiming ─────────────

/// How a ray is launched. Both kinds are parameterised by the point `(x, y)`
/// where the straight, unrefracted ray crosses the plane `z = 0`.
#[derive(Clone, Copy, Debug)]
pub enum Launch {
    /// Plane wave along `dir`; the ray starts `back` mm before the z = 0 crossing.
    Collimated { dir: V3, back: f64 },
    /// Rays from the point `p` (global, `z < 0`).
    Point { p: V3 },
}

impl Launch {
    pub fn ray(&self, x: f64, y: f64, wl_um: f64) -> Ray {
        match self {
            Launch::Collimated { dir, back } => Ray::new(V3::new(x, y, 0.0) - dir * *back, *dir, wl_um),
            Launch::Point { p } => Ray::new(*p, V3::new(x, y, 0.0) - p, wl_um),
        }
    }
}

/// The system up to and including the stop with every aperture removed, used
/// to aim rays at the stop (vignetting is applied afterwards by the full trace).
pub fn aiming_system(sys: &System, stop: usize) -> System {
    let mut s = sys.clone();
    s.surfaces.truncate(stop + 1);
    for surf in &mut s.surfaces {
        surf.aperture = crate::surface::Aperture::None;
    }
    s
}

/// Where a launched ray meets the stop, in the stop's own frame.
/// The batch tracer's geometric f64 path when it covers the system (the same
/// path as the full tracer to rounding, without its polarization records), else the full tracer.
fn stop_hit(prep: &PreparedSystem, launch: &Launch, x: f64, y: f64, wl: f64) -> Option<(f64, f64)> {
    let ray = launch.ray(x, y, wl);
    let end = match prep.aimer.get_or_init(|| crate::batch::Aimer::new(prep)) {
        Some(a) => a.end(&ray)?,
        None => {
            let path = prep.trace_geometric(&ray);
            if !path.ok() || path.hits.len() != prep.system.surfaces.len() {
                return None;
            }
            path.hits.last()?.r
        }
    };
    let s = prep.system.image()?;
    let l = s.rotation.transpose() * (end - s.origin);
    Some((l.x, l.y))
}

/// Find the launch point `(x, y)` whose ray meets the stop at `target` (stop
/// frame, mm). Newton iteration with a finite-difference Jacobian and step
/// halving when a trial ray fails; starts from `target`. `prep` must be
/// prepared from [`aiming_system`]. Returns the launch point and whether the
/// residual fell below 1e-10 mm.
pub fn aim(prep: &PreparedSystem, launch: &Launch, target: (f64, f64), wl: f64) -> ((f64, f64), bool) {
    let (tx, ty) = target;
    let (mut x, mut y) = target;
    let Some(mut f) = stop_hit(prep, launch, x, y, wl) else { return ((x, y), false) };
    for _ in 0..40 {
        let (ex, ey) = (f.0 - tx, f.1 - ty);
        if ex.hypot(ey) < 1e-10 {
            return ((x, y), true);
        }
        let h = 1e-6 * (1.0 + x.abs().max(y.abs()));
        let (Some(fx), Some(fy)) = (stop_hit(prep, launch, x + h, y, wl), stop_hit(prep, launch, x, y + h, wl)) else { return ((x, y), false) };
        let (a, b, c, d) = ((fx.0 - f.0) / h, (fy.0 - f.0) / h, (fx.1 - f.1) / h, (fy.1 - f.1) / h);
        let det = a * d - b * c;
        if det.abs() < 1e-300 {
            return ((x, y), false);
        }
        let dx = -(d * ex - b * ey) / det;
        let dy = -(-c * ex + a * ey) / det;
        let mut step = 1.0;
        let mut moved = false;
        for _ in 0..12 {
            let (nx, ny) = (x + step * dx, y + step * dy);
            if let Some(nf) = stop_hit(prep, launch, nx, ny, wl) {
                x = nx;
                y = ny;
                f = nf;
                moved = true;
                break;
            }
            step *= 0.5;
        }
        if !moved {
            return ((x, y), false);
        }
    }
    let ok = (f.0 - tx).hypot(f.1 - ty) < 1e-10;
    ((x, y), ok)
}

/// Where each ray ends (global frame), `None` for a ray that did not pass
/// every surface of the aiming system: the tracer [`aim_many`] calls once per round.
pub type EndTracer<'t> = dyn Fn(&[crate::ray::Ray]) -> Vec<Option<V3>> + 't;

/// The geometric ends of `rays` through `prep` on the CPU (the batch tracer
/// when it covers the system, else the full tracer), across the CPU's threads.
pub fn ends_cpu(prep: &PreparedSystem, rays: &[crate::ray::Ray]) -> Vec<Option<V3>> {
    match prep.aimer.get_or_init(|| crate::batch::Aimer::new(prep)) {
        Some(a) => crate::par::map(rays, |r| a.end(r)),
        None => crate::par::map(rays, |r| {
            let path = prep.trace_geometric(r);
            if !path.ok() || path.hits.len() != prep.system.surfaces.len() {
                return None;
            }
            path.hits.last().map(|h| h.r)
        }),
    }
}

/// [`aim`] for many targets at once: the same Newton iteration for every
/// target, run in lockstep so that each round's trial rays go to `trace` in one
/// call (across the CPU's threads, or to the GPU). Each target takes exactly the
/// steps [`aim`] takes, so with [`ends_cpu`] as the tracer the results are [`aim`]'s.
pub fn aim_many(prep: &PreparedSystem, launch: &Launch, targets: &[(f64, f64)], wl: f64, trace: &EndTracer) -> Vec<((f64, f64), bool)> {
    let p = AimProblem { prep, launch: *launch, targets, wl };
    aim_problems(&[p], &|req: &[Vec<crate::ray::Ray>]| vec![trace(&req[0])]).pop().unwrap_or_default()
}

/// One aiming problem: targets on the stop of `prep` (an [`aiming_system`]) for rays of one launch and wavelength.
pub struct AimProblem<'p, 'a> {
    pub prep: &'p PreparedSystem<'a>,
    pub launch: Launch,
    pub targets: &'p [(f64, f64)],
    pub wl: f64,
}

/// Where each problem's rays end: per problem, the ends of its rays in order (see [`EndTracer`]).
pub type ManyEndTracer<'t> = dyn Fn(&[Vec<crate::ray::Ray>]) -> Vec<Vec<Option<V3>>> + 't;

/// [`aim_many`] for several problems at once (systems, launches, wavelengths):
/// each round, the trial rays of every problem go to `trace` in one call, so a
/// GPU traces all of them in one launch. Each problem gets what [`aim_many`] gives it with the same tracer.
pub fn aim_problems(problems: &[AimProblem], trace: &ManyEndTracer) -> Vec<Vec<((f64, f64), bool)>> {
    #[derive(Clone, Copy)]
    enum Phase {
        Start,
        Jacobian,
        Step { dx: f64, dy: f64, step: f64, tries: u32 },
        Done(bool),
    }
    struct A {
        t: (f64, f64),
        x: f64,
        y: f64,
        f: (f64, f64),
        it: u32,
        phase: Phase,
    }
    // the convergence test at the top of an iteration of `aim`'s loop (40 at most)
    let next = |a: &mut A| {
        if (a.f.0 - a.t.0).hypot(a.f.1 - a.t.1) < 1e-10 {
            a.phase = Phase::Done(true);
        } else if a.it == 40 {
            a.phase = Phase::Done(false);
        } else {
            a.it += 1;
            a.phase = Phase::Jacobian;
        }
    };
    let h_of = |a: &A| 1e-6 * (1.0 + a.x.abs().max(a.y.abs()));
    // a problem without an image (stop) surface cannot be aimed
    let frames: Vec<Option<(crate::math::M3, V3)>> = problems.iter().map(|p| p.prep.system.image().map(|s| (s.rotation.transpose(), s.origin))).collect();
    let mut st: Vec<Vec<A>> = problems
        .iter()
        .zip(&frames)
        .map(|(p, fr)| p.targets.iter().map(|t| A { t: *t, x: t.0, y: t.1, f: (0.0, 0.0), it: 0, phase: if fr.is_some() { Phase::Start } else { Phase::Done(false) } }).collect())
        .collect();
    loop {
        let mut any = false;
        let req: Vec<Vec<crate::ray::Ray>> = problems
            .iter()
            .zip(&st)
            .map(|(p, sts)| {
                let mut v = vec![];
                for a in sts {
                    match a.phase {
                        Phase::Start => v.push(p.launch.ray(a.x, a.y, p.wl)),
                        Phase::Jacobian => {
                            let h = h_of(a);
                            v.push(p.launch.ray(a.x + h, a.y, p.wl));
                            v.push(p.launch.ray(a.x, a.y + h, p.wl));
                        }
                        Phase::Step { dx, dy, step, .. } => v.push(p.launch.ray(a.x + step * dx, a.y + step * dy, p.wl)),
                        Phase::Done(_) => {}
                    }
                }
                any |= !v.is_empty();
                v
            })
            .collect();
        if !any {
            break;
        }
        let ends = trace(&req);
        for ((sts, ends), fr) in st.iter_mut().zip(ends).zip(&frames) {
            let Some((rot_t, origin)) = fr else { continue };
            let mut got = ends.into_iter().map(|e| e.map(|e| {
                let l = rot_t * (e - origin);
                (l.x, l.y)
            }));
            for a in sts.iter_mut() {
                match a.phase {
                    Phase::Start => match got.next().flatten() {
                        Some(f) => {
                            a.f = f;
                            next(a);
                        }
                        None => a.phase = Phase::Done(false),
                    },
                    Phase::Jacobian => {
                        let (fx, fy) = (got.next().flatten(), got.next().flatten());
                        let (Some(fx), Some(fy)) = (fx, fy) else {
                            a.phase = Phase::Done(false);
                            continue;
                        };
                        let h = h_of(a);
                        let (ex, ey) = (a.f.0 - a.t.0, a.f.1 - a.t.1);
                        let (pa, pb, pc, pd) = ((fx.0 - a.f.0) / h, (fy.0 - a.f.0) / h, (fx.1 - a.f.1) / h, (fy.1 - a.f.1) / h);
                        let det = pa * pd - pb * pc;
                        if det.abs() < 1e-300 {
                            a.phase = Phase::Done(false);
                            continue;
                        }
                        let dx = -(pd * ex - pb * ey) / det;
                        let dy = -(-pc * ex + pa * ey) / det;
                        a.phase = Phase::Step { dx, dy, step: 1.0, tries: 0 };
                    }
                    Phase::Step { dx, dy, step, tries } => match got.next().flatten() {
                        Some(nf) => {
                            a.x += step * dx;
                            a.y += step * dy;
                            a.f = nf;
                            next(a);
                        }
                        None if tries + 1 == 12 => a.phase = Phase::Done(false),
                        None => a.phase = Phase::Step { dx, dy, step: step * 0.5, tries: tries + 1 },
                    },
                    Phase::Done(_) => {}
                }
            }
        }
    }
    st.iter().map(|sts| sts.iter().map(|a| ((a.x, a.y), matches!(a.phase, Phase::Done(true)))).collect()).collect()
}

/// Half-extents of the stop's clear aperture (`fallback` if it is unlimited).
pub fn stop_extent(sys: &System, stop: usize, fallback: f64) -> (f64, f64) {
    sys.surfaces.get(stop).and_then(|s| s.aperture.extent()).unwrap_or((fallback, fallback))
}

/// Entrance pupil for an object at infinity, from real rays aimed at the stop:
/// diameter (from a ray aimed at 0.1 % of the stop height) and axial position
/// (where a chief ray at 1e-4 rad crosses the axis in object space).
#[derive(Clone, Copy, Debug, Serialize)]
pub struct EntrancePupil {
    pub diameter: f64,
    pub z: f64,
}

pub fn entrance_pupil(sys: &System, stop: usize, wl_um: f64, fallback: f64) -> Option<EntrancePupil> {
    let (_, ay) = stop_extent(sys, stop, fallback);
    let aim_sys = aiming_system(sys, stop);
    let prep = aim_sys.prepare(wl_um);
    let back = (3.0 * ay).max(20.0);
    let frac = 1e-3;
    let ((_, y1), ok1) = aim(&prep, &Launch::Collimated { dir: V3::z(), back }, (0.0, frac * ay), wl_um);
    let u = 1e-4f64;
    let dir = V3::new(0.0, u.sin(), u.cos());
    let ((_, y0), ok0) = aim(&prep, &Launch::Collimated { dir, back }, (0.0, 0.0), wl_um);
    if !(ok1 && ok0) {
        return None;
    }
    Some(EntrancePupil { diameter: 2.0 * y1 / frac, z: -y0 * dir.z / dir.y })
}

// ───────────── best focus ─────────────

/// Sums for the RMS spot radius as a function of a shift `dz` of a flat image
/// surface along its own normal. On that surface a ray lands at `a + b·dz`
/// (relative to the centroid), so `RMS²(dz) = (A + 2B·dz + C·dz²)/n` exactly.
#[derive(Clone, Debug, Default, Serialize)]
pub struct FocusSums {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub n: usize,
    /// Per-ray `(aₓ, a_y, bₓ, b_y)`, kept so the RMS at the optimum can be
    /// evaluated directly instead of from the expanded quadratic (which loses
    /// precision to cancellation near a perfect focus).
    #[serde(skip)]
    terms: Vec<[f64; 4]>,
}

impl FocusSums {
    /// From landing points `(x, y)` and unit directions `k`, both in the image
    /// surface's frame.
    pub fn from_rays(pts: &[(f64, f64, V3)]) -> FocusSums {
        let n = pts.len();
        if n == 0 {
            return FocusSums::default();
        }
        let (mut px, mut py, mut sx, mut sy) = (0.0, 0.0, 0.0, 0.0);
        for (x, y, k) in pts {
            px += x;
            py += y;
            sx += k.x / k.z;
            sy += k.y / k.z;
        }
        let nf = n as f64;
        let (px, py, sx, sy) = (px / nf, py / nf, sx / nf, sy / nf);
        let mut out = FocusSums { n, ..Default::default() };
        for (x, y, k) in pts {
            let (ax, ay) = (x - px, y - py);
            let (bx, by) = (k.x / k.z - sx, k.y / k.z - sy);
            out.a += ax * ax + ay * ay;
            out.b += ax * bx + ay * by;
            out.c += bx * bx + by * by;
            out.terms.push([ax, ay, bx, by]);
        }
        out
    }
    pub fn add(&mut self, o: &FocusSums) {
        self.a += o.a;
        self.b += o.b;
        self.c += o.c;
        self.n += o.n;
        self.terms.extend_from_slice(&o.terms);
    }
    /// Shift that minimises the RMS radius (0 if the beam is collimated).
    pub fn best_shift(&self) -> f64 {
        if self.c > 0.0 { -self.b / self.c } else { 0.0 }
    }
    pub fn rms_at(&self, dz: f64) -> f64 {
        if self.n == 0 {
            return f64::NAN;
        }
        let s: f64 = self.terms.iter().map(|t| (t[0] + t[2] * dz).powi(2) + (t[1] + t[3] * dz).powi(2)).sum();
        (s / self.n as f64).sqrt()
    }
}
