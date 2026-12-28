//! Analysis tools built on traced rays.
use crate::math::*;
use crate::polarization as pol;
use crate::prt;
use crate::ray::*;
use crate::system::*;
use serde::Serialize;

/// Collimated bundle on a square grid clipped to a circular pupil of the given
/// radius, starting at plane `z = z0`, traveling along direction `dir`.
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

/// How a ray is launched. Both kinds are parameterized by the point `(x, y)`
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

/// Where `ray` ends through `prep` (global frame), `None` unless it passes every surface:
/// the batch tracer's geometric f64 path when it covers the system, else the full tracer.
fn end_cpu(prep: &PreparedSystem, ray: &Ray) -> Option<V3> {
    match prep.aimer.get_or_init(|| crate::batch::Aimer::new(prep)) {
        Some(a) => a.end(ray),
        None => {
            let path = prep.trace_geometric(ray);
            if !path.ok() || path.hits.len() != prep.system.surfaces.len() {
                return None;
            }
            path.hits.last().map(|h| h.r)
        }
    }
}

/// The geometric ends of `rays` through `prep` on the CPU (the batch tracer
/// when it covers the system, else the full tracer), across the CPU's threads.
pub fn ends_cpu(prep: &PreparedSystem, rays: &[crate::ray::Ray]) -> Vec<Option<V3>> {
    prep.aimer.get_or_init(|| crate::batch::Aimer::new(prep));
    crate::par::map(rays, |r| end_cpu(prep, r))
}

/// [`aim`] for many targets at once: the same Newton iteration for every
/// target, run in lockstep so that each round's trial rays go to `trace` in one
/// call (across the CPU's threads, or to the GPU). Each target takes exactly the
/// steps [`aim`] takes, so with [`ends_cpu`] as the tracer the results are [`aim`]'s
/// (with fewer than [`AIM_WARM_MIN`] targets; with more, see [`aim_problems`]).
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

/// From this many targets on, a problem is aimed from a first guess: a few seed targets
/// spread over the others are aimed as [`aim`] does, a polynomial fitted to their launch
/// points gives every other target its start and the step towards it (see [`aim_problems`]).
pub const AIM_WARM_MIN: usize = 512;

/// The aim's tolerance on the stop (mm).
const AIM_TOL: f64 = 1e-10;
/// What a warm-started target's fixed-matrix steps aim for (mm): they converge so fast that the
/// root itself costs next to nothing more, and a step that no longer gains falls back to [`AIM_TOL`].
const WARM_TOL: f64 = 1e-12;
/// Fixed-matrix steps a warm-started target takes before Newton (each must shrink the miss fourfold).
const AIM_CHORDS: u32 = 3;
/// Most seeds per problem: one per cell of a `SEED_CELLS`² grid over the targets.
const SEED_CELLS: usize = 12;
/// Highest total degree of the fitted map.
const FIT_DEGREE: usize = 10;

#[derive(Clone, Copy)]
enum Phase {
    Start,
    Jacobian,
    Step { dx: f64, dy: f64, step: f64, tries: u32 },
    /// A warm-started target's trial point `(x + dx, y + dy)`, its `n`-th fixed-matrix step.
    Chord { dx: f64, dy: f64, n: u32 },
    Done(bool),
}

/// One target's state in the solve.
#[derive(Clone, Copy)]
struct AimState {
    t: (f64, f64),
    x: f64,
    y: f64,
    f: (f64, f64),
    it: u32,
    phase: Phase,
    /// A warm start's d(launch)/d(target) from the fit (row-major); `None` for a cold solve (as [`aim`]).
    g: Option<[f64; 4]>,
}

impl AimState {
    fn cold(t: (f64, f64)) -> AimState {
        AimState { t, x: t.0, y: t.1, f: (0.0, 0.0), it: 0, phase: Phase::Start, g: None }
    }
    fn done(&self) -> bool {
        matches!(self.phase, Phase::Done(_))
    }
    fn result(&self) -> ((f64, f64), bool) {
        ((self.x, self.y), matches!(self.phase, Phase::Done(true)))
    }
    fn h(&self) -> f64 {
        1e-6 * (1.0 + self.x.abs().max(self.y.abs()))
    }
    fn miss(&self, f: (f64, f64)) -> f64 {
        (f.0 - self.t.0).hypot(f.1 - self.t.1)
    }
    /// The launch points to trace for the current phase (none once done).
    fn trial(&self) -> [Option<(f64, f64)>; 2] {
        match self.phase {
            Phase::Start => [Some((self.x, self.y)), None],
            Phase::Jacobian => {
                let h = self.h();
                [Some((self.x + h, self.y)), Some((self.x, self.y + h))]
            }
            Phase::Step { dx, dy, step, .. } => [Some((self.x + step * dx, self.y + step * dy)), None],
            Phase::Chord { dx, dy, .. } => [Some((self.x + dx, self.y + dy)), None],
            Phase::Done(_) => [None, None],
        }
    }
    /// A failure: final for a cold solve; a warm start begins again cold, as [`aim`] would.
    fn fail(&mut self) {
        if self.g.is_some() {
            *self = AimState::cold(self.t);
        } else {
            self.phase = Phase::Done(false);
        }
    }
    /// The convergence test at the top of an iteration of `aim`'s loop (40 at most).
    fn next(&mut self) {
        if self.miss(self.f) < AIM_TOL {
            self.phase = Phase::Done(true);
        } else if self.it == 40 {
            self.fail();
        } else {
            self.it += 1;
            self.phase = Phase::Jacobian;
        }
    }
    /// After the `n`-th accepted point of a warm start: done, another fixed-matrix step, or Newton.
    fn next_warm(&mut self, n: u32) {
        let g = self.g.unwrap_or_default();
        if self.miss(self.f) < WARM_TOL {
            self.phase = Phase::Done(true);
        } else if n < AIM_CHORDS {
            let (ex, ey) = (self.t.0 - self.f.0, self.t.1 - self.f.1);
            self.phase = Phase::Chord { dx: g[0] * ex + g[1] * ey, dy: g[2] * ex + g[3] * ey, n: n + 1 };
        } else {
            self.it = 0;
            self.next();
        }
    }
    /// Take the stop-frame hits of the trial points [`trial`](Self::trial) gave.
    fn advance(&mut self, got: [Option<(f64, f64)>; 2]) {
        match self.phase {
            Phase::Start => match got[0] {
                Some(f) => {
                    self.f = f;
                    if self.g.is_some() { self.next_warm(0) } else { self.next() }
                }
                None => self.fail(),
            },
            Phase::Jacobian => {
                let (Some(fx), Some(fy)) = (got[0], got[1]) else { return self.fail() };
                let h = self.h();
                let (ex, ey) = (self.f.0 - self.t.0, self.f.1 - self.t.1);
                let (pa, pb, pc, pd) = ((fx.0 - self.f.0) / h, (fy.0 - self.f.0) / h, (fx.1 - self.f.1) / h, (fy.1 - self.f.1) / h);
                let det = pa * pd - pb * pc;
                if det.abs() < 1e-300 {
                    return self.fail();
                }
                let dx = -(pd * ex - pb * ey) / det;
                let dy = -(-pc * ex + pa * ey) / det;
                self.phase = Phase::Step { dx, dy, step: 1.0, tries: 0 };
            }
            Phase::Step { dx, dy, step, tries } => match got[0] {
                Some(nf) => {
                    self.x += step * dx;
                    self.y += step * dy;
                    self.f = nf;
                    self.next();
                }
                None if tries + 1 == 12 => self.fail(),
                None => self.phase = Phase::Step { dx, dy, step: step * 0.5, tries: tries + 1 },
            },
            Phase::Chord { dx, dy, n } => match got[0] {
                Some(nf) if self.miss(nf) * 4.0 < self.miss(self.f) => {
                    self.x += dx;
                    self.y += dy;
                    self.f = nf;
                    self.next_warm(n);
                }
                // no longer gaining fast: done within the aim's tolerance, else Newton from the last accepted point
                _ => {
                    self.it = 0;
                    self.next();
                }
            },
            Phase::Done(_) => {}
        }
    }
}

/// The stop's frame of each problem (`None`: no image surface, nothing can be aimed).
fn stop_frames(problems: &[AimProblem]) -> Vec<Option<(M3, V3)>> {
    problems.iter().map(|p| p.prep.system.image().map(|s| (s.rotation.transpose(), s.origin))).collect()
}

/// Targets per block of the parallel loops.
const AIM_BLOCK: usize = 1024;

/// A target's launch point and whether it met the target.
type Aimed = ((f64, f64), bool);

/// Solve `counts[k]` targets of each problem `k`, target `i` from the state `start(k, i)`, to the end.
/// With `trace`, in lockstep rounds, each round's trial rays of every problem in one call;
/// without, on the CPU, each target to its end on its own (the same steps, so the same results).
fn solve(problems: &[AimProblem], frames: &[Option<(M3, V3)>], counts: &[usize], start: &(dyn Fn(usize, usize) -> AimState + Sync), trace: Option<&ManyEndTracer>) -> Vec<Vec<Aimed>> {
    let local = |fr: &(M3, V3), e: V3| {
        let l = fr.0 * (e - fr.1);
        (l.x, l.y)
    };
    // blocks of targets: (problem, first, end)
    let blocks: Vec<(usize, usize, usize)> = counts.iter().enumerate().flat_map(|(k, n)| (0..*n).step_by(AIM_BLOCK).map(move |lo| (k, lo, (lo + AIM_BLOCK).min(*n)))).collect();
    let gather = |parts: Vec<Vec<Aimed>>| {
        let mut out: Vec<Vec<Aimed>> = counts.iter().map(|n| Vec::with_capacity(*n)).collect();
        for ((k, _, _), v) in blocks.iter().zip(parts) {
            out[*k].extend(v);
        }
        out
    };
    // a problem without an image (stop) surface cannot be aimed
    let first = |k: usize, i: usize| {
        let a = start(k, i);
        if frames[k].is_some() { a } else { AimState { phase: Phase::Done(false), ..AimState::cold(a.t) } }
    };
    let Some(trace) = trace else {
        return gather(crate::par::map(&blocks, |&(k, lo, hi)| {
            let p = &problems[k];
            (lo..hi)
                .map(|i| {
                    let mut a = first(k, i);
                    while !a.done() {
                        let fr = frames[k].as_ref().expect("framed");
                        let got = a.trial().map(|t| t.and_then(|(x, y)| end_cpu(p.prep, &p.launch.ray(x, y, p.wl))).map(|e| local(fr, e)));
                        a.advance(got);
                    }
                    a.result()
                })
                .collect()
        }));
    };
    let mut st: Vec<Vec<AimState>> = crate::par::map(&blocks, |&(k, lo, hi)| (lo..hi).map(|i| first(k, i)).collect());
    let mut live: Vec<usize> = (0..blocks.len()).collect();
    while !live.is_empty() {
        // the trial rays of each block, then of each problem in order
        let rays = crate::par::map(&live, |&b| {
            let p = &problems[blocks[b].0];
            st[b].iter().flat_map(|a| a.trial().into_iter().flatten()).map(|(x, y)| p.launch.ray(x, y, p.wl)).collect::<Vec<_>>()
        });
        let mut req: Vec<Vec<Ray>> = vec![vec![]; problems.len()];
        let mut at = vec![0usize; live.len()];
        for (i, (b, r)) in live.iter().zip(&rays).enumerate() {
            let k = blocks[*b].0;
            at[i] = req[k].len();
            req[k].extend_from_slice(r);
        }
        drop(rays);
        let ends = trace(&req);
        let work: Vec<(usize, usize)> = live.iter().copied().enumerate().collect();
        let stepped = crate::par::map(&work, |&(i, b)| {
            let k = blocks[b].0;
            let fr = frames[k].as_ref().expect("framed");
            let mut got = ends[k][at[i]..].iter().map(|e| e.map(|e| local(fr, e)));
            let mut v = st[b].clone();
            for a in v.iter_mut() {
                let want = a.trial();
                if want[0].is_some() {
                    let g = want.map(|w| w.and_then(|_| got.next().flatten()));
                    a.advance(g);
                }
            }
            v
        });
        let mut left = vec![];
        for (b, v) in live.iter().zip(stepped) {
            if v.iter().any(|a| !a.done()) {
                left.push(*b);
            }
            st[*b] = v;
        }
        live = left;
    }
    gather(st.into_iter().map(|v| v.iter().map(AimState::result).collect()).collect())
}

/// Up to `SEED_CELLS`² targets spread over the others: the targets fall into cells of equal
/// counts along x and along y (so a far stray target does not crowd the rest into one cell),
/// and each cell gives the one nearest its center (the first of equals).
fn seed_targets(targets: &[(f64, f64)]) -> Vec<usize> {
    let n = targets.len();
    if n == 0 || targets.iter().any(|t| !(t.0.is_finite() && t.1.is_finite())) {
        return vec![];
    }
    let m = SEED_CELLS;
    // per axis: each target's cell, and the cells' centers (between their least and greatest values)
    let axis = |c: fn(&(f64, f64)) -> f64| {
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|a, b| c(&targets[*a]).total_cmp(&c(&targets[*b])).then(a.cmp(b)));
        let mut cell = vec![0usize; n];
        let mut span = vec![(f64::INFINITY, f64::NEG_INFINITY); m];
        for (rank, i) in order.iter().enumerate() {
            let k = rank * m / n;
            cell[*i] = k;
            let v = c(&targets[*i]);
            span[k] = (span[k].0.min(v), span[k].1.max(v));
        }
        (cell, span.iter().map(|(lo, hi)| 0.5 * (lo + hi)).collect::<Vec<f64>>())
    };
    let (cx, mx) = axis(|t| t.0);
    let (cy, my) = axis(|t| t.1);
    let mut best: Vec<Option<(f64, usize)>> = vec![None; m * m];
    for (i, t) in targets.iter().enumerate() {
        let d = (t.0 - mx[cx[i]]).hypot(t.1 - my[cy[i]]);
        let b = &mut best[cy[i] * m + cx[i]];
        if b.is_none_or(|(bd, _)| d < bd) {
            *b = Some((d, i));
        }
    }
    best.into_iter().flatten().map(|(_, i)| i).collect()
}

/// Coefficients of a polynomial of total degree up to [`FIT_DEGREE`]: `c[i][j]` multiplies `u^i v^j`.
type Poly = [[f64; FIT_DEGREE + 1]; FIT_DEGREE + 1];

/// A polynomial map from stop targets to launch points, fitted to aimed seeds (in coordinates
/// scaled to their bounding box).
struct AimFit {
    center: (f64, f64),
    scale: (f64, f64),
    degree: usize,
    /// `x` and `y`, and their derivatives along `v` (`j·c[i][j]` at `[i][j − 1]`).
    cx: Poly,
    cy: Poly,
    dx: Poly,
    dy: Poly,
}

impl AimFit {
    /// Least squares on the seeds' launch points (modified Gram–Schmidt, applied twice; a
    /// monomial the seeds cannot tell apart from the others, as on a line, is left out).
    fn new(seeds: &[((f64, f64), (f64, f64))]) -> Option<AimFit> {
        let (mut x0, mut x1, mut y0, mut y1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for (t, _) in seeds {
            x0 = x0.min(t.0);
            x1 = x1.max(t.0);
            y0 = y0.min(t.1);
            y1 = y1.max(t.1);
        }
        // at least twice as many seeds as coefficients
        let mut degree = FIT_DEGREE;
        while degree > 0 && (degree + 1) * (degree + 2) > seeds.len() {
            degree -= 1;
        }
        if degree == 0 {
            return None;
        }
        let half = |lo: f64, hi: f64| if hi > lo { 0.5 * (hi - lo) } else { 1.0 };
        let zero = [[0.0; FIT_DEGREE + 1]; FIT_DEGREE + 1];
        let mut fit = AimFit { center: (0.5 * (x0 + x1), 0.5 * (y0 + y1)), scale: (half(x0, x1), half(y0, y1)), degree, cx: zero, cy: zero, dx: zero, dy: zero };
        // the monomials u^i v^j by total degree
        let mono: Vec<(usize, usize)> = (0..=degree).flat_map(|d| (0..=d).rev().map(move |i| (i, d - i))).collect();
        let uv: Vec<(f64, f64)> = seeds.iter().map(|(t, _)| fit.uv(*t)).collect();
        let cols: Vec<Vec<f64>> = mono.iter().map(|&(i, j)| uv.iter().map(|(u, v)| u.powi(i as i32) * v.powi(j as i32)).collect()).collect();
        let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
        // kept columns: orthonormal q, and r (column k = Σ r[k][j] q_j over kept j)
        let mut q: Vec<Vec<f64>> = vec![];
        let mut kept: Vec<(usize, Vec<f64>)> = vec![];
        for (c, col) in cols.iter().enumerate() {
            let norm0 = dot(col, col).sqrt();
            let mut w = col.clone();
            let mut r = vec![0.0; q.len() + 1];
            for _ in 0..2 {
                for (j, qj) in q.iter().enumerate() {
                    let s = dot(qj, &w);
                    r[j] += s;
                    w.iter_mut().zip(qj).for_each(|(a, b)| *a -= s * b);
                }
            }
            let norm = dot(&w, &w).sqrt();
            if !(norm > 1e-9 * norm0) {
                continue;
            }
            r[q.len()] = norm;
            w.iter_mut().for_each(|a| *a /= norm);
            q.push(w);
            kept.push((c, r));
        }
        let solve = |b: &[f64]| -> Option<Poly> {
            let qb: Vec<f64> = q.iter().map(|qj| dot(qj, b)).collect();
            let mut z = vec![0.0; kept.len()];
            for k in (0..kept.len()).rev() {
                let s: f64 = (k + 1..kept.len()).map(|m| kept[m].1[k] * z[m]).sum();
                z[k] = (qb[k] - s) / kept[k].1[k];
            }
            let mut c = zero;
            for (k, (col, _)) in kept.iter().enumerate() {
                let (i, j) = mono[*col];
                c[i][j] = z[k];
            }
            z.iter().all(|x| x.is_finite()).then_some(c)
        };
        fit.cx = solve(&seeds.iter().map(|s| s.1 .0).collect::<Vec<_>>())?;
        fit.cy = solve(&seeds.iter().map(|s| s.1 .1).collect::<Vec<_>>())?;
        for i in 0..=degree {
            for j in 1..=degree - i {
                fit.dx[i][j - 1] = j as f64 * fit.cx[i][j];
                fit.dy[i][j - 1] = j as f64 * fit.cy[i][j];
            }
        }
        Some(fit)
    }
    fn uv(&self, t: (f64, f64)) -> (f64, f64) {
        ((t.0 - self.center.0) / self.scale.0, (t.1 - self.center.1) / self.scale.1)
    }
    /// The launch point for target `t`, and its derivative d(x, y)/d(t) (row-major).
    fn guess(&self, t: (f64, f64)) -> ((f64, f64), [f64; 4]) {
        let (u, v) = self.uv(t);
        let n = self.degree;
        let mut pv = [1.0; FIT_DEGREE + 1];
        for j in 1..=n {
            pv[j] = pv[j - 1] * v;
        }
        // by powers of u: the rows' sums over v, then Horner in u
        let (mut x, mut y, mut xu, mut yu, mut xv, mut yv) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
        for i in (0..=n).rev() {
            let (mut rx, mut ry, mut rdx, mut rdy) = (0.0, 0.0, 0.0, 0.0);
            for j in 0..=n - i {
                rx += self.cx[i][j] * pv[j];
                ry += self.cy[i][j] * pv[j];
                rdx += self.dx[i][j] * pv[j];
                rdy += self.dy[i][j] * pv[j];
            }
            xu = xu * u + x;
            yu = yu * u + y;
            x = x * u + rx;
            y = y * u + ry;
            xv = xv * u + rdx;
            yv = yv * u + rdy;
        }
        let (su, sv) = (1.0 / self.scale.0, 1.0 / self.scale.1);
        ((x, y), [xu * su, xv * sv, yu * su, yv * sv])
    }
}

/// A polynomial map from stop targets to launch points, for one launch and wavelength: what a
/// GPU aims the rays of a pupil grid from (it starts each ray at the map's point and steps with
/// the map's derivative, tracing to the stop itself).
#[derive(Clone, Debug)]
pub struct AimMap {
    /// The targets' bounding box: `u = (tx − center.0) / scale.0`, and `v` alike.
    pub center: (f64, f64),
    pub scale: (f64, f64),
    pub degree: usize,
    /// Coefficients of the launch point's `x` and `y`: entry `11·i + j` multiplies `uⁱ vʲ`.
    pub cx: Vec<f64>,
    pub cy: Vec<f64>,
    /// The greatest distance (mm) between the map and the aimed launch point, over check
    /// targets the fit did not see.
    pub residual: f64,
    /// The stop's frame: the first two rows of its inverse rotation, then its origin
    /// (a global point `e` meets the stop at `(row0·(e − o), row1·(e − o))`).
    pub frame: [f64; 9],
}

/// Fit an [`AimMap`] over the stop targets `(±half.0, ±half.1)` × the unit disc: about 450 seed
/// targets (a 23 × 23 grid in the disc and 32 on its rim) are aimed as [`aim`] aims them, and
/// 64 more, spread between them, measure the fit. `prep` must be prepared from
/// [`aiming_system`]. `None` when a seed cannot be aimed or the fit fails.
pub fn aim_map(prep: &PreparedSystem, launch: &Launch, wl: f64, half: (f64, f64)) -> Option<AimMap> {
    let stop = prep.system.image()?;
    let mut targets: Vec<(f64, f64)> = vec![];
    const N: i32 = 23;
    for iy in 0..N {
        for ix in 0..N {
            let (x, y) = (2.0 * ix as f64 / (N - 1) as f64 - 1.0, 2.0 * iy as f64 / (N - 1) as f64 - 1.0);
            if x * x + y * y <= 1.0 {
                targets.push((x, y));
            }
        }
    }
    for k in 0..32 {
        let a = std::f64::consts::TAU * (k as f64 + 0.5) / 32.0;
        targets.push((a.cos(), a.sin()));
    }
    let n_seeds = targets.len();
    // the check targets: a sunflower spiral over the disc
    for k in 0..64 {
        let (r, a) = (((k as f64 + 0.5) / 64.0).sqrt(), 2.399963229728653 * k as f64);
        targets.push((r * a.cos(), r * a.sin()));
    }
    let scaled: Vec<(f64, f64)> = targets.iter().map(|t| (t.0 * half.0, t.1 * half.1)).collect();
    prep.aimer.get_or_init(|| crate::batch::Aimer::new(prep));
    let aimed = crate::par::map(&scaled, |t| aim(prep, launch, *t, wl));
    if aimed.iter().any(|a| !a.1) {
        return None;
    }
    let seeds: Vec<((f64, f64), (f64, f64))> = scaled[..n_seeds].iter().zip(&aimed).map(|(t, a)| (*t, a.0)).collect();
    let fit = AimFit::new(&seeds)?;
    let residual = scaled[n_seeds..].iter().zip(&aimed[n_seeds..]).map(|(t, a)| {
        let (g, _) = fit.guess(*t);
        (g.0 - a.0 .0).hypot(g.1 - a.0 .1)
    }).fold(0.0, f64::max);
    if !residual.is_finite() {
        return None;
    }
    let rt = stop.rotation.transpose();
    let row = |i: usize| rt * V3::new((i == 0) as u8 as f64, (i == 1) as u8 as f64, (i == 2) as u8 as f64);
    // rows of the inverse rotation: column j of the result of (Rᵀ eⱼ) holds its entries
    let (c0, c1, c2) = (row(0), row(1), row(2));
    let o = stop.origin;
    Some(AimMap {
        center: fit.center,
        scale: fit.scale,
        degree: fit.degree,
        cx: fit.cx.iter().flatten().copied().collect(),
        cy: fit.cy.iter().flatten().copied().collect(),
        residual,
        frame: [c0.x, c1.x, c2.x, c0.y, c1.y, c2.y, o.x, o.y, o.z],
    })
}

/// [`aim_many`] for several problems at once (systems, launches, wavelengths):
/// each round, the trial rays of every problem go to `trace` in one call, so a
/// GPU traces all of them in one launch. Each problem gets what [`aim_many`] gives it with the same tracer.
///
/// A problem of fewer than [`AIM_WARM_MIN`] targets is aimed as [`aim`] aims each target.
/// A larger one first aims up to 144 seed targets spread over the others that way, fits a
/// polynomial map (total degree up to 10) from target to launch point to them, and starts every
/// other target at the fitted point, stepping with the fit's derivative (each step must shrink
/// the miss fourfold; up to three, aiming for 10⁻¹² mm) and then, unless within 10⁻¹⁰ mm, by Newton
/// as [`aim`] does; a target that fails on this path is aimed again as [`aim`] aims it. Every target
/// that converges meets its stop target within the same 10⁻¹⁰ mm, and the result does not depend on the threads.
pub fn aim_problems(problems: &[AimProblem], trace: &ManyEndTracer) -> Vec<Vec<((f64, f64), bool)>> {
    aim_all(problems, Some(trace))
}

/// [`aim_problems`] traced on the CPU with [`ends_cpu`]'s tracer, each target
/// solved to its end within a parallel loop (no lockstep rounds): the same results.
pub fn aim_problems_cpu(problems: &[AimProblem]) -> Vec<Vec<((f64, f64), bool)>> {
    for p in problems {
        p.prep.aimer.get_or_init(|| crate::batch::Aimer::new(p.prep));
    }
    aim_all(problems, None)
}

fn aim_all(problems: &[AimProblem], trace: Option<&ManyEndTracer>) -> Vec<Vec<Aimed>> {
    let frames = stop_frames(problems);
    // the seeds of the large problems, aimed cold (problems often share their targets: picked once for each list)
    let mut picked: Vec<(*const (f64, f64), usize, std::sync::Arc<Vec<usize>>)> = vec![];
    let seeds: Vec<std::sync::Arc<Vec<usize>>> = problems
        .iter()
        .map(|p| {
            if p.targets.len() < AIM_WARM_MIN {
                return Default::default();
            }
            let key = (p.targets.as_ptr(), p.targets.len());
            if let Some((_, _, s)) = picked.iter().find(|(a, n, _)| (*a, *n) == key) {
                return s.clone();
            }
            let s = std::sync::Arc::new(seed_targets(p.targets));
            picked.push((key.0, key.1, s.clone()));
            s
        })
        .collect();
    let counts: Vec<usize> = seeds.iter().map(|s| s.len()).collect();
    let seed_res = if counts.iter().any(|n| *n > 0) { solve(problems, &frames, &counts, &|k, i| AimState::cold(problems[k].targets[seeds[k][i]]), trace) } else { vec![vec![]; problems.len()] };
    let fits: Vec<Option<AimFit>> = problems
        .iter()
        .enumerate()
        .map(|(k, p)| {
            let solved: Vec<((f64, f64), (f64, f64))> = seeds[k].iter().zip(&seed_res[k]).filter(|(_, a)| a.1).map(|(i, a)| (p.targets[*i], a.0)).collect();
            if seeds[k].is_empty() { None } else { AimFit::new(&solved) }
        })
        .collect();
    // every target from the fit's guess, or as `aim` starts
    let start = |k: usize, i: usize| {
        let t = problems[k].targets[i];
        let Some(fit) = &fits[k] else { return AimState::cold(t) };
        let ((x, y), g) = fit.guess(t);
        if x.is_finite() && y.is_finite() && g.iter().all(|c| c.is_finite()) {
            AimState { t, x, y, f: (0.0, 0.0), it: 0, phase: Phase::Start, g: Some(g) }
        } else {
            AimState::cold(t)
        }
    };
    let counts: Vec<usize> = problems.iter().map(|p| p.targets.len()).collect();
    let mut out = solve(problems, &frames, &counts, &start, trace);
    // the seeds keep their own (cold) solve
    for (k, s) in seeds.iter().enumerate() {
        for (i, a) in s.iter().zip(&seed_res[k]) {
            out[k][*i] = *a;
        }
    }
    out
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
    /// Shift that minimizes the RMS radius (0 if the beam is collimated).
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
