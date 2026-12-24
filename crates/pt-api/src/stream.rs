//! A request's source rays, generated a chunk at a time: a large trace never holds its whole
//! ray list. The rays of one field at one wavelength form a group, and a chunk is a run of
//! consecutive rays of one group, in the order `TraceReq::rays` lists them.
use super::*;

/// The pupil samples of `pupil_points(pattern, radius, n)` in the same order, without the
/// list: any range of them on request.
pub(crate) struct PupilSeq {
    pattern: Pat,
    n: usize,
    radius: f64,
    /// Grid: per row, the first column inside the circle and how many follow it.
    rows: Vec<(u32, u32)>,
    /// Grid: samples before each row (one more entry than rows).
    before: Vec<u64>,
}

#[derive(Clone, Copy, PartialEq)]
enum Pat {
    FanX,
    FanY,
    Cross,
    Grid,
}

impl PupilSeq {
    pub fn new(pattern: &str, radius: f64, n: usize) -> PupilSeq {
        let n = n.max(1);
        let pattern = match pattern {
            "fan_x" => Pat::FanX,
            "cross" => Pat::Cross,
            "grid" => Pat::Grid,
            _ => Pat::FanY,
        };
        let mut s = PupilSeq { pattern, n, radius, rows: vec![], before: vec![0] };
        if pattern == Pat::Grid {
            // a row's samples inside the circle are consecutive columns: x² is rounded
            // monotonically in |x|, so the test fails, holds, then fails along the row
            let lin = |i: usize| if n == 1 { 0.0 } else { radius * (2.0 * i as f64 / (n - 1) as f64 - 1.0) };
            let inside = |ix: usize, y: f64| {
                let x = lin(ix);
                x * x + y * y <= radius * radius * (1.0 + 1e-12)
            };
            let (m0, m1) = ((n - 1) / 2, n / 2);
            for iy in 0..n {
                let y = lin(iy);
                let row = if !inside(m0, y) && !inside(m1, y) {
                    (0, 0)
                } else {
                    // first column inside, in 0..=m0 (m1 if only it is inside)
                    let (mut lo, mut hi) = (0, if inside(m0, y) { m0 } else { m1 });
                    while lo < hi {
                        let mid = (lo + hi) / 2;
                        if inside(mid, y) { hi = mid } else { lo = mid + 1 }
                    }
                    let first = lo;
                    // last column inside, in m1..n (m0 if only it is inside)
                    let (mut lo, mut hi) = (if inside(m1, y) { m1 } else { m0 }, n - 1);
                    while lo < hi {
                        let mid = (lo + hi).div_ceil(2);
                        if inside(mid, y) { lo = mid } else { hi = mid - 1 }
                    }
                    (first as u32, (lo + 1 - first) as u32)
                };
                s.rows.push(row);
                s.before.push(s.before[iy] + row.1 as u64);
            }
        }
        s
    }
    #[inline]
    fn lin(&self, i: usize) -> f64 {
        if self.n == 1 { 0.0 } else { self.radius * (2.0 * i as f64 / (self.n - 1) as f64 - 1.0) }
    }
    /// Number of samples.
    pub fn len(&self) -> u64 {
        match self.pattern {
            Pat::Cross => 2 * self.n as u64,
            Pat::Grid => *self.before.last().expect("one entry at least"),
            _ => self.n as u64,
        }
    }
    /// Whether the samples are a grid's (a column and a row each).
    pub fn is_grid(&self) -> bool {
        self.pattern == Pat::Grid
    }
    /// The grid's coordinate of column or row `i`.
    pub fn coord(&self, i: usize) -> f64 {
        self.lin(i)
    }
    /// Grid: the rows that samples `from..to` lie in, in order, each as (row, index from `from`
    /// one past its last sample, the column its sample at index 0 would have, wrapping).
    pub fn rows_of(&self, from: u64, to: u64) -> Vec<(usize, u32, u32)> {
        let mut out = vec![];
        let mut iy = self.before.partition_point(|b| *b <= from) - 1;
        while iy < self.rows.len() && self.before[iy] < to {
            let (first, len) = self.rows[iy];
            if len > 0 && self.before[iy + 1] > from {
                let end = self.before[iy + 1].min(to) - from;
                out.push((iy, end as u32, (first as i64 + from as i64 - self.before[iy] as i64) as u32));
            }
            iy += 1;
        }
        out
    }
    /// Samples `from..to`.
    pub fn points(&self, from: u64, to: u64) -> Vec<(f64, f64)> {
        let mut out = Vec::with_capacity((to - from) as usize);
        self.each(from, to, |x, y| out.push((x, y)));
        out
    }
    /// Samples `from..to`, in order, to `f(x, y)`.
    pub fn each(&self, from: u64, to: u64, mut f: impl FnMut(f64, f64)) {
        match self.pattern {
            Pat::FanX => (from..to).for_each(|i| f(self.lin(i as usize), 0.0)),
            Pat::FanY => (from..to).for_each(|i| f(0.0, self.lin(i as usize))),
            Pat::Cross => (from..to).for_each(|i| if (i as usize) < self.n { f(0.0, self.lin(i as usize)) } else { f(self.lin(i as usize - self.n), 0.0) }),
            Pat::Grid => {
                let mut iy = self.before.partition_point(|b| *b <= from) - 1;
                let mut at = from;
                while at < to {
                    let (first, len) = self.rows[iy];
                    let skip = at - self.before[iy];
                    let take = (len as u64 - skip).min(to - at);
                    let y = self.lin(iy);
                    (0..take).for_each(|j| f(self.lin(first as usize + (skip + j) as usize), y));
                    at += take;
                    iy += 1;
                }
            }
        }
    }
}

/// A value for every ray of a chunk: the same for all, or one each.
pub(crate) enum Idx {
    One(u32),
    Each(Vec<u32>),
}

impl Idx {
    #[inline]
    pub fn get(&self, i: usize) -> u32 {
        match self {
            Idx::One(v) => *v,
            Idx::Each(v) => v[i],
        }
    }
}

/// Rays to trace next, with each ray's field index and wavelength index (into [`RayStream::wls`]).
pub(crate) struct Chunk {
    pub rays: Vec<Ray>,
    pub field: Idx,
    pub wl: Idx,
}

/// Rays for the device to generate: consecutive rays of one group of a pupil grid
/// (see `pt_gpu::DeviceRays`).
pub(crate) struct DeviceChunk {
    pub field: u32,
    pub wl: u32,
    pub n: usize,
    pub point: bool,
    pub fixed: [f64; 4],
    pub cols: Vec<f64>,
    pub rows: Vec<(f64, u32, u32)>,
    /// Aimed at the stop on the device: `cols` and `rows` are then stop targets.
    pub aim: Option<std::sync::Arc<DeviceAim>>,
}

/// What the device aims one group's rays with (see `pt_gpu::DeviceAim`).
pub(crate) struct DeviceAim {
    /// The system up to the stop, without apertures.
    pub sys: pt_core::batch::BatchSystem,
    pub map: analysis::AimMap,
    pub launch: [f64; 6],
    pub steps: u32,
}

/// What [`RayStream::next_device`] found.
pub(crate) enum DeviceNext {
    Chunk(DeviceChunk),
    /// The device cannot aim the group the stream is in: take its next rays from [`RayStream::next`].
    Host,
    End,
}

/// Steps the device takes from an aim map to the stop target (each one a trace to the stop), or
/// `None` when the map is too rough to step from. The map's derivative is taken to be off by a
/// hundred times the map's own relative error (a polynomial's derivative is that much worse at
/// the rim), which is the factor a step shrinks the miss by; the start is off by the map's
/// error, or by f32's when that is larger (the device evaluates the map in f32). `wide`: aim to
/// 10⁻¹² mm, as the host does; else to what an f32 trace resolves.
fn device_aim_steps(map: &analysis::AimMap, wide: bool) -> Option<u32> {
    let s = map.scale.0.max(map.scale.1);
    let rho = (100.0 * map.residual / s).max(1e-6);
    if !(rho <= 0.05) {
        return None;
    }
    let mut e = map.residual.max(1e-7 * s);
    let tol = if wide { 1e-12 } else { 6e-8 * s };
    let mut k = 0;
    while e > tol {
        e *= rho;
        k += 1;
    }
    // one more than the estimate asks for
    (k <= 5).then_some((k + 1).max(if wide { 3 } else { 2 }))
}

enum Kind {
    /// Explicit rays (field 0), with each ray's wavelength index.
    List { rays: Vec<Ray>, wl: Vec<u32> },
    Pupil {
        launches: Vec<Launch>,
        /// The request's wavelengths in order, as indices into `wls` (a wavelength given twice is traced twice).
        wl_order: Vec<u32>,
        /// Launch points (not aiming), or stop targets on the unit pupil (aiming).
        seq: PupilSeq,
        aim: Option<Box<Aim>>,
    },
}

struct Aim {
    sys: System,
    /// Stop half-extents: the targets are the unit samples scaled by these.
    ax: f64,
    ay: f64,
    gpu: bool,
}

pub(crate) struct RayStream {
    /// Distinct wavelengths (µm), in order of first use.
    pub wls: Vec<f64>,
    pub n_fields: usize,
    kind: Kind,
    /// Where the next chunk starts: group, and ray within it.
    group: usize,
    at: u64,
    /// Milliseconds spent aiming at the stop so far.
    pub ms_aim: f64,
    /// Device aiming to 10⁻¹² mm (a kernel wider than f32), and each group's aim once it is known
    /// (`None`: the device cannot aim it).
    pub device_wide: bool,
    device_aims: Vec<Option<Option<std::sync::Arc<DeviceAim>>>>,
}

impl RayStream {
    pub fn new(t: &TraceReq, sys: &System) -> Result<RayStream, String> {
        let mut wls: Vec<f64> = vec![];
        let mut index = |w: f64| match wls.iter().position(|x| *x == w) {
            Some(i) => i as u32,
            None => {
                wls.push(w);
                wls.len() as u32 - 1
            }
        };
        let src = t.source.as_ref();
        let kind = if t.kind() == "list" {
            let mut rays = vec![];
            let mut wl = vec![];
            for r in src.map(|s| s.rays.as_slice()).unwrap_or(&[]) {
                let k = V3::new(r.k[0], r.k[1], r.k[2]);
                if k.norm() == 0.0 {
                    return Err("a ray in the list has a zero direction vector".into());
                }
                let w = r.wl.filter(|w| *w > 0.0).unwrap_or(t.wl);
                wl.push(index(w));
                rays.push(Ray::new(V3::new(r.r[0], r.r[1], r.r[2]), k, w));
            }
            Kind::List { rays, wl }
        } else {
            if !matches!(t.kind(), "point" | "collimated") {
                return Err(format!("unknown source kind '{}'", t.kind()));
            }
            let launches: Vec<Launch> = t.launches()?.into_iter().map(|l| l.0).collect();
            let wl_order: Vec<u32> = t.wavelengths().into_iter().map(&mut index).collect();
            let pattern = src.and_then(|s| s.pattern.clone()).unwrap_or_else(|| t.pattern.clone());
            let n = src.and_then(|s| s.n).unwrap_or(t.n);
            match t.aim_stop()? {
                None => Kind::Pupil { launches, wl_order, seq: PupilSeq::new(&pattern, t.radius(), n), aim: None },
                Some(stop) => {
                    let (ax, ay) = analysis::stop_extent(sys, stop, t.radius());
                    Kind::Pupil { launches, wl_order, seq: PupilSeq::new(&pattern, 1.0, n), aim: Some(Box::new(Aim { sys: analysis::aiming_system(sys, stop), ax, ay, gpu: t.aim_gpu })) }
                }
            }
        };
        let n_fields = match &kind {
            Kind::List { rays, .. } => (!rays.is_empty()) as usize,
            Kind::Pupil { launches, .. } => launches.len(),
        };
        Ok(RayStream { wls, n_fields, kind, group: 0, at: 0, ms_aim: 0.0, device_wide: false, device_aims: vec![] })
    }

    /// Rays in all.
    pub fn total(&self) -> u64 {
        match &self.kind {
            Kind::List { rays, .. } => rays.len() as u64,
            Kind::Pupil { launches, wl_order, seq, .. } => (launches.len() * wl_order.len()) as u64 * seq.len(),
        }
    }

    /// Whether the rays are aimed at the stop (chunk by chunk when streamed).
    pub fn aimed(&self) -> bool {
        matches!(&self.kind, Kind::Pupil { aim: Some(_), .. })
    }

    /// Whether a GPU can generate the rays itself: a pupil grid (aimed at the stop or not; an
    /// aimed group the device cannot aim still comes from the host, see [`DeviceNext::Host`]).
    pub fn device_ok(&self) -> bool {
        matches!(&self.kind, Kind::Pupil { seq, .. } if seq.is_grid())
    }

    /// As [`RayStream::next`], for the device to generate (at most 2³² − 1 rays).
    pub fn next_device(&mut self, max: usize) -> DeviceNext {
        let Kind::Pupil { launches, wl_order, seq, aim } = &self.kind else { return DeviceNext::End };
        let per = seq.len();
        if per == 0 || self.group >= launches.len() * wl_order.len() {
            return DeviceNext::End;
        }
        let (fi, wi) = (self.group / wl_order.len(), wl_order[self.group % wl_order.len()]);
        let (launch, wl) = (launches[fi], self.wls[wi as usize]);
        let (from, to) = (self.at, (self.at + (max.clamp(1, u32::MAX as usize) as u64)).min(per));
        if let Some(a) = aim {
            // the group's aim map, fitted once
            if self.device_aims.len() <= self.group {
                self.device_aims.resize(self.group + 1, None);
            }
            if self.device_aims[self.group].is_none() {
                let t0 = pt_core::clock::Instant::now();
                let prep = a.sys.prepare(wl);
                let found = (|| {
                    let sys = prep.aimer.get_or_init(|| pt_core::batch::Aimer::new(&prep)).as_ref()?.system().clone();
                    let map = analysis::aim_map(&prep, &launch, wl, (a.ax, a.ay))?;
                    let steps = device_aim_steps(&map, self.device_wide)?;
                    let r = launch.ray(0.0, 0.0, wl);
                    let launch = match launch {
                        Launch::Collimated { .. } => [r.r.x, r.r.y, r.r.z, r.k.x, r.k.y, r.k.z],
                        Launch::Point { p } => [p.x, p.y, p.z, 0.0, 0.0, 0.0],
                    };
                    Some(std::sync::Arc::new(DeviceAim { sys, map, launch, steps }))
                })();
                self.ms_aim += t0.elapsed().as_secs_f64() * 1e3;
                self.device_aims[self.group] = Some(found);
            }
            let Some(Some(da)) = self.device_aims[self.group].clone() else { return DeviceNext::Host };
            let cols = (0..seq.n).map(|i| seq.coord(i) * a.ax).collect();
            let rows = seq.rows_of(from, to).into_iter().map(|(iy, end, c0)| (seq.coord(iy) * a.ay, end, c0)).collect();
            self.at = to;
            if to == per {
                self.group += 1;
                self.at = 0;
            }
            return DeviceNext::Chunk(DeviceChunk { field: fi as u32, wl: wi, n: (to - from) as usize, point: matches!(launch, Launch::Point { .. }), fixed: [0.0; 4], cols, rows, aim: Some(da) });
        }
        // each coordinate as the launch itself gives it
        let (point, fixed, col, row): (bool, [f64; 4], Box<dyn Fn(f64) -> f64>, Box<dyn Fn(f64) -> f64>) = match launch {
            Launch::Collimated { .. } => {
                let r = launch.ray(0.0, 0.0, wl);
                (false, [r.r.z, r.k.x, r.k.y, r.k.z], Box::new(move |x| launch.ray(x, 0.0, wl).r.x), Box::new(move |y| launch.ray(0.0, y, wl).r.y))
            }
            Launch::Point { p } => (true, [p.x, p.y, p.z, 0.0 - p.z], Box::new(move |x| x - p.x), Box::new(move |y| y - p.y)),
        };
        let cols = (0..seq.n).map(|i| col(seq.coord(i))).collect();
        let rows = seq.rows_of(from, to).into_iter().map(|(iy, end, c0)| (row(seq.coord(iy)), end, c0)).collect();
        self.at = to;
        if to == per {
            self.group += 1;
            self.at = 0;
        }
        DeviceNext::Chunk(DeviceChunk { field: fi as u32, wl: wi, n: (to - from) as usize, point, fixed, cols, rows, aim: None })
    }

    /// The next rays, at most `max` of them; `None` after the last.
    pub fn next(&mut self, max: usize) -> Result<Option<Chunk>, String> {
        let max = max.max(1) as u64;
        match &self.kind {
            Kind::List { rays, wl } => {
                let (from, to) = (self.at as usize, (self.at + max).min(rays.len() as u64) as usize);
                if from >= to {
                    return Ok(None);
                }
                self.at = to as u64;
                Ok(Some(Chunk { rays: rays[from..to].to_vec(), field: Idx::One(0), wl: Idx::Each(wl[from..to].to_vec()) }))
            }
            Kind::Pupil { launches, wl_order, seq, aim } => {
                let per = seq.len();
                if per == 0 || self.group >= launches.len() * wl_order.len() {
                    return Ok(None);
                }
                let (fi, wi) = (self.group / wl_order.len(), wl_order[self.group % wl_order.len()]);
                let (launch, wl) = (launches[fi], self.wls[wi as usize]);
                let (from, to) = (self.at, (self.at + max).min(per));
                let rays = match aim {
                    None => {
                        // across the threads, each block its own run of samples
                        let mut rays = vec![launch.ray(0.0, 0.0, wl); (to - from) as usize];
                        pt_core::par::fill(&mut rays, 16384, |lo, block| {
                            let end = from + (lo + block.len()) as u64;
                            let mut slots = block.iter_mut();
                            seq.each(from + lo as u64, end, |x, y| {
                                if let Some(s) = slots.next() {
                                    *s = launch.ray(x, y, wl);
                                }
                            });
                        });
                        rays
                    }
                    Some(a) => {
                        let t0 = pt_core::clock::Instant::now();
                        let targets: Vec<(f64, f64)> = seq.points(from, to).iter().map(|(px, py)| (px * a.ax, py * a.ay)).collect();
                        let prep = a.sys.prepare(wl);
                        let solved = solve_aims(&[analysis::AimProblem { prep: &prep, launch, targets: &targets, wl }], a.gpu).pop().unwrap_or_default();
                        self.ms_aim += t0.elapsed().as_secs_f64() * 1e3;
                        pt_core::par::map(&solved, |((x, y), _)| launch.ray(*x, *y, wl))
                    }
                };
                self.at = to;
                if to == per {
                    self.group += 1;
                    self.at = 0;
                }
                Ok(Some(Chunk { rays, field: Idx::One(fi as u32), wl: Idx::One(wi) }))
            }
        }
    }

    /// A few hundred rays spread over the source (every field and wavelength), to see where the
    /// rays land before tracing them all.
    pub fn pilot(&self, t: &TraceReq, sys: &System) -> Result<Vec<Ray>, String> {
        match &self.kind {
            Kind::List { rays, .. } => Ok(rays.iter().step_by(rays.len().div_ceil(4096).max(1)).copied().collect()),
            Kind::Pupil { seq, .. } => {
                let n = if seq.pattern == Pat::Grid { seq.n.min(33) } else { seq.n.min(1025) };
                Ok(t.rays(sys, None, false, Some(n))?.into_iter().map(|s| s.ray).collect())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pupil_sequence_is_the_pupil_list() {
        for pattern in ["grid", "fan_x", "fan_y", "cross"] {
            for n in [1, 2, 3, 4, 5, 8, 31, 32, 101, 256] {
                for radius in [1.0, 0.3, 12.5, 1e-3] {
                    let want = pupil_points(pattern, radius, n);
                    let seq = PupilSeq::new(pattern, radius, n);
                    assert_eq!(seq.len(), want.len() as u64, "{pattern} {n} {radius}");
                    assert_eq!(seq.points(0, seq.len()), want, "{pattern} {n} {radius}");
                    // in pieces of awkward sizes
                    let mut got = vec![];
                    let mut at = 0;
                    for step in [1u64, 7, 64, 3, 1000].iter().cycle() {
                        if at >= seq.len() {
                            break;
                        }
                        let to = (at + step).min(seq.len());
                        got.extend(seq.points(at, to));
                        at = to;
                    }
                    assert_eq!(got, want, "{pattern} {n} {radius} in pieces");
                }
            }
        }
    }

    /// What the device is asked to generate is the stream's own rays, bit for bit: collimated
    /// beams from the tables alone, point sources once the direction is normalized.
    #[test]
    fn device_chunks_are_the_streams_rays() {
        let d: Value = serde_json::from_str(&crate::call(&json!({"cmd": "design_start", "kind": "triplet", "efl": 50, "fno": 4, "field_deg": 20}).to_string())).unwrap();
        let mut collimated = d["source"].clone();
        collimated["aim"] = json!("first");
        collimated["radius"] = json!(9.0);
        let point = json!({"kind": "point", "aim": "first", "radius": 7.5, "points": [[0, 0, -500], [3, -80, -500], [30, -120, -400]]});
        for mut src in [collimated, point] {
            src["pattern"] = json!("grid");
            for n in [1, 2, 9, 40] {
                src["n"] = json!(n);
                let t: TraceReq = serde_json::from_value(json!({"prescription": d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"], "source": src})).unwrap();
                let sys = t.prescription.build();
                for max in [1usize, 7, 50, 100_000] {
                    let (mut host, mut dev) = (RayStream::new(&t, &sys).unwrap(), RayStream::new(&t, &sys).unwrap());
                    assert!(dev.device_ok());
                    let mut chunks = 0;
                    while let Some(h) = host.next(max).unwrap() {
                        let DeviceNext::Chunk(c) = dev.next_device(max) else { panic!("n {n} max {max}: fewer device chunks than host chunks") };
                        assert_eq!((c.n, c.field, c.wl), (h.rays.len(), h.field.get(0), h.wl.get(0)));
                        assert_eq!(c.rows.last().unwrap().1 as usize, c.n);
                        assert_eq!(c.cols.len(), n);
                        for (i, want) in h.rays.iter().enumerate() {
                            let j = c.rows.partition_point(|r| r.1 as usize <= i);
                            let (x, y) = (c.cols[c.rows[j].2.wrapping_add(i as u32) as usize], c.rows[j].0);
                            let f = c.fixed;
                            let (r, k) = if c.point { (V3::new(f[0], f[1], f[2]), V3::new(x, y, f[3]).normalize()) } else { (V3::new(x, y, f[0]), V3::new(f[1], f[2], f[3])) };
                            assert!(r == want.r && k == want.k, "n {n} max {max} ray {i}: {r:?} {k:?} vs {want:?}");
                        }
                        chunks += 1;
                    }
                    assert!(matches!(dev.next_device(max), DeviceNext::End) && (chunks > 0 || host.total() == 0), "n {n} max {max}: {chunks} chunks, then more");
                }
            }
        }
        // a grid aimed at the stop carries its aim map; fans are the host's
        let mut aimed = d["source"].clone();
        aimed["pattern"] = json!("grid");
        let t: TraceReq = serde_json::from_value(json!({"prescription": d["prescription"], "wl": d["wl"], "source": aimed})).unwrap();
        let sys = t.prescription.build();
        if t.aim_stop().unwrap().is_some() {
            let mut st = RayStream::new(&t, &sys).unwrap();
            assert!(st.device_ok());
            match st.next_device(1000) {
                DeviceNext::Chunk(c) => assert!(c.aim.as_ref().is_some_and(|a| a.steps >= 2 && a.map.residual < 1e-6), "an aimed chunk without a usable map"),
                _ => panic!("the triplet's aim should fit a map"),
            }
        }
        let t: TraceReq = serde_json::from_value(json!({"prescription": d["prescription"], "wl": d["wl"], "source": {"pattern": "fan_y", "aim": "first", "n": 9}})).unwrap();
        assert!(!RayStream::new(&t, &sys).unwrap().device_ok());
    }

    #[test]
    fn a_huge_grid_is_counted_without_being_listed() {
        // 10¹⁰ samples on the square: π/4 of them inside the circle
        let seq = PupilSeq::new("grid", 5.0, 100_000);
        let frac = seq.len() as f64 / 1e10;
        assert!((frac - std::f64::consts::FRAC_PI_4).abs() < 1e-4, "{frac}");
        let last = seq.points(seq.len() - 3, seq.len());
        assert_eq!(last.len(), 3);
        assert!(last.iter().all(|p| p.1 > 4.99));
    }
}
