//! `trace_batch` (geometric rays at a chosen precision, on the CPU or the GPU)
//! and `gpu_info`.
use super::*;
use pt_core::batch::{BatchPol, BatchRay, BatchSystem, Stop};
use pt_core::hprec::Precision;
use crate::mem::Budget;
use crate::stream::{DeviceNext, Chunk, Idx, RayStream};

/// Most rays one request may trace. Every path is streamed, so the bound is not memory: it
/// stops a mistyped sample count from starting a trace of days.
const MAX_RAYS: u64 = 100_000_000_000;
/// Above this many rays the default output is the summary only.
const MAX_LISTED: u64 = 100_000;
/// Most rays generated and traced at a time on the CPU (the GPU: what one launch holds).
const CHUNK_CPU: usize = 1 << 20;
/// Rays per block of a plaid trace on the CPU: a block is traced and summed on one thread.
const FOLD_BLOCK: usize = 4096;
/// Most cells of a plaid image grid (they come back in the response).
const MAX_IMAGE_CELLS: u64 = 1 << 22;

/// The GPU backend, when this build has it.
#[cfg(feature = "gpu")]
mod dev {
    pub use pt_gpu::{info, packed, prepare, prepare_figures, prepare_pol, reduce_chunk_rays, reset_timing, timing, trace_many_map, DeviceAim, DeviceRays, Reducer, PRECISIONS};
    #[allow(unused_imports)]
    pub use pt_gpu::Visited;
}
#[cfg(not(feature = "gpu"))]
mod dev {
    use pt_core::batch::{BatchPol, BatchRay, BatchSystem};
    use pt_core::hprec::Precision;
    use pt_core::ray::Ray;
    pub const PRECISIONS: [Precision; 0] = [];
    const NONE: &str = "this build of the engine has no GPU backend (build pt-api with the `gpu` feature; the browser engine has none)";
    pub struct Info {
        pub name: String,
        pub backend: String,
        pub device_type: String,
        pub driver: String,
        pub max_buffer: u64,
        pub exact: bool,
    }
    pub fn info() -> Result<Info, String> {
        Err(NONE.into())
    }
    pub fn prepare(_: Precision) -> Result<(), String> {
        Err(NONE.into())
    }
    pub fn prepare_pol(_: Precision) -> Result<(), String> {
        Err(NONE.into())
    }
    pub fn prepare_figures(_: Precision) -> Result<(), String> {
        Err(NONE.into())
    }
    pub fn trace_many_map<T>(_: &[(&BatchSystem, &[Ray])], _: Precision, _: bool, _: impl Fn(usize, usize, &BatchRay, Option<&BatchPol>) -> T + Sync) -> Result<Vec<Vec<T>>, String> {
        Err(NONE.into())
    }
    #[derive(Default)]
    pub struct Timing {
        pub pack: f64,
        pub upload: f64,
        pub kernel: f64,
        pub download: f64,
        pub unpack: f64,
        pub visit: f64,
        pub launches: u32,
    }
    #[allow(clippy::type_complexity)]
    pub fn packed(_: &[(&BatchSystem, &[Ray])], _: Precision) -> (Vec<[f32; 4]>, Vec<u32>, Vec<f32>, Vec<u32>) {
        (vec![], vec![], vec![], vec![])
    }
    pub fn reset_timing() {}
    pub fn reduce_chunk_rays(_: Precision) -> Result<usize, String> {
        Err(NONE.into())
    }
    pub struct Reducer;
    impl Reducer {
        pub fn new(_: Precision, _: bool, _: Option<pt_core::reduce::Grid>) -> Result<Reducer, String> {
            Err(NONE.into())
        }
        pub fn trace(&mut self, _: usize, _: usize, _: &BatchSystem, _: &[Ray], _: &mut Visited) -> Result<(), String> {
            Err(NONE.into())
        }
        pub fn trace_device(&mut self, _: usize, _: usize, _: &BatchSystem, _: &DeviceRays, _: &mut Visited) -> Result<(), String> {
            Err(NONE.into())
        }
        pub fn finish(&mut self, _: &mut Visited) -> Result<(), String> {
            Err(NONE.into())
        }
        pub fn image(&mut self) -> Result<&[u64], String> {
            Err(NONE.into())
        }
    }
    #[allow(dead_code)]
    pub struct DeviceRays<'a> {
        pub point: bool,
        pub fixed: [f64; 4],
        pub cols: &'a [f64],
        pub rows: &'a [(f64, u32, u32)],
        pub aim: Option<DeviceAim<'a>>,
    }
    #[allow(dead_code)]
    pub struct DeviceAim<'a> {
        pub key: usize,
        pub sys: &'a BatchSystem,
        pub map: &'a pt_core::analysis::AimMap,
        pub launch: [f64; 6],
        pub steps: u32,
    }
    pub type Visited<'a> = dyn FnMut(usize, &pt_core::reduce::Reduced) + 'a;
    pub fn timing() -> Timing {
        Timing::default()
    }
}

/// Rounds of GPU aiming with fewer rays than this are traced on the CPU.
pub(crate) const AIM_GPU_MIN_RAYS: usize = 4096;

/// Aim on the GPU: every Newton round of every problem in one df64 launch (df64 places a ray
/// to about 10⁻¹³ mm, well inside the 10⁻¹⁰ mm the aim asks for; f32 cannot). Problems the
/// batch tracer cannot take are traced on the CPU; `None` without a GPU.
pub(crate) fn aim_problems_gpu(problems: &[pt_core::analysis::AimProblem]) -> Option<Vec<Vec<((f64, f64), bool)>>> {
    use pt_core::analysis::{aim_problems, ends_cpu};
    if dev::prepare(Precision::Df64).is_err() {
        return None;
    }
    let aimers: Vec<Option<&pt_core::batch::Aimer>> = problems.iter().map(|p| p.prep.aimer.get_or_init(|| pt_core::batch::Aimer::new(p.prep)).as_ref()).collect();
    let failed = std::sync::atomic::AtomicBool::new(false);
    let tracer = |req: &[Vec<Ray>]| -> Vec<Vec<Option<V3>>> {
        let on_gpu: Vec<usize> = (0..req.len()).filter(|i| aimers[*i].is_some() && !req[*i].is_empty()).collect();
        let mut out: Vec<Option<Vec<Option<V3>>>> = vec![None; req.len()];
        // a round of few rays (the slow tail of a Newton solve: rays that converge late or not
        // at all) costs the CPU less than a GPU launch does
        let n: usize = on_gpu.iter().map(|i| req[*i].len()).sum();
        if !failed.load(std::sync::atomic::Ordering::Relaxed) && n >= AIM_GPU_MIN_RAYS {
            let jobs: Vec<(&BatchSystem, &[Ray])> = on_gpu.iter().map(|i| (aimers[*i].map(|a| a.system()).expect("filtered"), req[*i].as_slice())).collect();
            // only where each ray ends
            match dev::trace_many_map(&jobs, Precision::Df64, false, |_, _, b, _| (b.stop == Stop::Ok).then(|| V3::new(dd(b.r[0]), dd(b.r[1]), dd(b.r[2])))) {
                Ok(traced) => {
                    for (i, ends) in on_gpu.iter().zip(traced) {
                        out[*i] = Some(ends);
                    }
                }
                Err(_) => failed.store(true, std::sync::atomic::Ordering::Relaxed),
            }
        }
        out.into_iter().enumerate().map(|(i, o)| o.unwrap_or_else(|| ends_cpu(problems[i].prep, &req[i]))).collect()
    };
    Some(aim_problems(problems, &tracer))
}

pub(crate) fn reset_gpu_timing() {
    dev::reset_timing();
}

/// The GPU's phase timings (ms) since [`dev::reset_timing`].
pub(crate) fn gpu_timing() -> Value {
    let t = dev::timing();
    json!({"pack": t.pack, "upload": t.upload, "kernel": t.kernel, "download": t.download, "unpack": t.unpack, "visit": t.visit, "launches": t.launches})
}

/// `backend` and `precision` of a request (`optimize`, …) that may trace with the batch
/// tracer: `None` when it names neither (the full tracer). The GPU's default is df64, the CPU's f64.
pub(crate) fn mode(req: &Value) -> Result<Option<crate::optimize::BatchMode>, String> {
    let backend = req.get("backend").filter(|v| !v.is_null());
    let precision = req.get("precision").filter(|v| !v.is_null());
    if backend.is_none() && precision.is_none() {
        return Ok(None);
    }
    let backend = match backend {
        None => "cpu",
        Some(v) => v.as_str().ok_or("backend must be \"cpu\" or \"gpu\"")?,
    };
    if !matches!(backend, "cpu" | "gpu") {
        return Err(format!("unknown backend '{backend}' (cpu, gpu)"));
    }
    let gpu = backend == "gpu";
    let precision = match precision {
        None => if gpu { Precision::Df64 } else { Precision::F64 },
        Some(v) => Precision::parse(v.as_str().ok_or("precision must be a string")?)?,
    };
    if gpu {
        dev::prepare(precision)?;
    }
    let aim = gpu && gpu_aim(req)?;
    Ok(Some(crate::optimize::BatchMode { gpu, precision, aim }))
}

/// `gpu_aim` (default false): with the GPU, aim the rays at the stop there too. Off by default:
/// each Newton round is a GPU round trip, and the CPU's f64 aim of a typical lens is faster.
fn gpu_aim(req: &Value) -> Result<bool, String> {
    match req.get("gpu_aim") {
        None | Some(Value::Null) => Ok(false),
        Some(v) => v.as_bool().ok_or_else(|| "gpu_aim must be true or false".to_string()),
    }
}

/// Trace several batch systems with their rays on the backend and at the precision given (with
/// each ray's polarization if `pol`), handing each traced ray to `f(system, ray index, ray,
/// polarization)` as it is traced or read back: per system, what `f` keeps of each ray, in order.
pub(crate) fn trace_jobs_map<T: Send>(gpu: bool, precision: Precision, jobs: &[(&BatchSystem, &[pt_core::ray::Ray])], pol: bool, f: impl Fn(usize, usize, &BatchRay, Option<&BatchPol>) -> T + Sync) -> Result<Vec<Vec<T>>, String> {
    if gpu {
        dev::trace_many_map(jobs, precision, pol, f)
    } else {
        pt_core::batch::trace_cpu_many_map(jobs, precision, pol, f)
    }
}

pub(crate) fn gpu_info() -> Value {
    match dev::info() {
        Ok(i) => json!({
            "available": true, "name": i.name, "backend": i.backend, "device_type": i.device_type, "driver": i.driver,
            "max_buffer_mb": i.max_buffer as f64 / 1048576.0, "exact": i.exact,
            "precisions": dev::PRECISIONS.iter().map(|p| p.name()).collect::<Vec<_>>(),
        }),
        Err(e) => json!({"available": false, "reason": e}),
    }
}

/// `gpu_pack`: the GPU kernel's input buffers for a trace_batch request (one system per wavelength,
/// all in one launch), so that another driver's packing (the browser's, `web/gpu.js`) can be checked against it.
pub(crate) fn gpu_pack(req: &Value) -> Result<Value, String> {
    if !cfg!(feature = "gpu") {
        return Err("this build of the engine has no GPU backend (build pt-api with the `gpu` feature)".into());
    }
    let de = |e: serde_json::Error| format!("bad gpu_pack request: {e}");
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
    let precision = Precision::parse(req.get("precision").and_then(|v| v.as_str()).unwrap_or("f32"))?;
    if !matches!(precision, Precision::F32 | Precision::Df64 | Precision::Qf128) {
        return Err(format!("the GPU kernels have no '{}' (f32, df64, qf128)", precision.name()));
    }
    let sys = t.prescription.build();
    let srs = t.rays(&sys, None, false, None)?;
    let mut wls: Vec<f64> = vec![];
    for s in &srs {
        if !wls.contains(&s.ray.wavelength_um) {
            wls.push(s.ray.wavelength_um);
        }
    }
    let mut systems = vec![];
    let mut rays: Vec<Vec<Ray>> = vec![];
    for wl in &wls {
        systems.push(BatchSystem::new(&sys.prepare(*wl))?);
        rays.push(srs.iter().filter(|s| s.ray.wavelength_um == *wl).map(|s| s.ray).collect());
    }
    let jobs: Vec<(&BatchSystem, &[Ray])> = systems.iter().zip(&rays).map(|(b, r)| (b, r.as_slice())).collect();
    let (sc, meta, rw, ids) = dev::packed(&jobs, precision);
    Ok(json!({
        "precision": precision.name(),
        "systems": jobs.len(),
        "scalars": sc.iter().flatten().map(|x| *x as f64).collect::<Vec<f64>>(),
        "meta": meta,
        "rays": rw.iter().map(|x| *x as f64).collect::<Vec<f64>>(),
        "ray_system": ids,
    }))
}

fn dd(v: (f64, f64)) -> f64 {
    v.0 + v.1
}

/// `v.1` adjusted for the rounding of `v.0 + v.1` to f64: what a reader adds to
/// the f64 value to get the full one.
fn residual(v: (f64, f64)) -> f64 {
    let s = v.0 + v.1;
    (v.0 - s) + v.1
}

/// The plaid image grid of a request: `image` {nx (256), ny (nx), half_width, half_height (mm;
/// default half_width), center [x, y]}. Without `half_width`, a few hundred pilot rays are traced
/// first (CPU, f64) and the grid is a square 10 % larger than the box of where they land.
fn image_grid(spec: &Value, t: &TraceReq, sys: &System, stream: &RayStream, bsys: &[BatchSystem]) -> Result<pt_core::reduce::Grid, String> {
    if !spec.is_object() {
        return Err("image must be an object: {nx, ny, half_width, half_height, center}".into());
    }
    let int = |k: &str, d: u64| match spec.get(k).filter(|v| !v.is_null()) {
        None => Ok(d),
        Some(v) => v.as_u64().filter(|x| *x >= 1).ok_or(format!("image.{k} must be a positive whole number")),
    };
    let len = |k: &str| match spec.get(k).filter(|v| !v.is_null()) {
        None => Ok(None),
        Some(v) => v.as_f64().filter(|x| x.is_finite() && *x > 0.0).map(Some).ok_or(format!("image.{k} must be a positive length (mm)")),
    };
    let nx = int("nx", 256)?;
    let ny = int("ny", nx)?;
    if nx.saturating_mul(ny) > MAX_IMAGE_CELLS {
        return Err(format!("an image of {nx} × {ny} cells: the most is {MAX_IMAGE_CELLS} cells (2048 × 2048)"));
    }
    let center: Option<[f64; 2]> = match spec.get("center").filter(|v| !v.is_null()) {
        None => None,
        Some(v) => Some(serde_json::from_value(v.clone()).map_err(|_| "image.center must be [x, y] (mm)".to_string())?),
    };
    let (hw, hh) = (len("half_width")?, len("half_height")?);
    let (c, hw, hh) = match (center, hw) {
        (Some(c), Some(hw)) => (c, hw, hh.unwrap_or(hw)),
        _ => {
            // where a sample of the rays lands
            let pilot = stream.pilot(t, sys)?;
            let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
            for (wi, wl) in stream.wls.iter().enumerate() {
                let rays: Vec<Ray> = pilot.iter().filter(|r| r.wavelength_um == *wl).copied().collect();
                for r in pt_core::batch::trace_cpu(&bsys[wi], &rays, Precision::F64) {
                    if r.stop == Stop::Ok {
                        for j in 0..2 {
                            lo[j] = lo[j].min(r.r[j].0);
                            hi[j] = hi[j].max(r.r[j].0);
                        }
                    }
                }
            }
            if lo[0] > hi[0] {
                return Err("no pilot ray reached the image surface, so the image grid cannot be placed: give image.center and image.half_width".into());
            }
            let c = center.unwrap_or([(lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0]);
            let reach = (0..2).map(|j| (hi[j] - c[j]).max(c[j] - lo[j])).fold(0.0, f64::max);
            // a point image still gets a grid: a micrometer, or its position's rounding if that is larger
            let auto = (1.1 * reach).max(1e-3).max(1e-9 * c[0].abs().max(c[1].abs()));
            let hw = hw.unwrap_or(auto);
            (c, hw, hh.unwrap_or(hw))
        }
    };
    Ok(pt_core::reduce::Grid { nx: nx as u32, ny: ny as u32, x0: c[0] - hw, y0: c[1] - hh, inv_dx: nx as f64 / (2.0 * hw), inv_dy: ny as f64 / (2.0 * hh) })
}

pub(crate) fn trace_batch(req: &Value) -> Result<Value, String> {
    use pt_core::reduce::{Moments, Reduced};
    use std::sync::atomic::AtomicU64;
    let de = |e: serde_json::Error| format!("bad trace_batch request: {e}");
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
    let backend = req.get("backend").and_then(|v| v.as_str()).unwrap_or("cpu");
    if !matches!(backend, "cpu" | "gpu") {
        return Err(format!("unknown backend '{backend}' (cpu, gpu)"));
    }
    let gpu = backend == "gpu";
    let precision = Precision::parse(req.get("precision").and_then(|v| v.as_str()).unwrap_or(if gpu { "df64" } else { "f64" }))?;
    let check = req.get("check").and_then(|v| v.as_bool()).unwrap_or(false);
    // `polarization`: true or an input polarization (the figures are the system's, not the input's)
    let polar = !matches!(req["polarization"], Value::Null | Value::Bool(false));
    // `mode` "plaid": summed as it is traced, no per-ray output
    let plaid = match req.get("mode").filter(|v| !v.is_null()) {
        None => false,
        Some(v) => match v.as_str() {
            Some("standard") => false,
            Some("plaid") => true,
            _ => return Err(format!("unknown mode {v} (\"standard\", \"plaid\")")),
        },
    };
    // `generate`: who makes a plaid trace's rays, the host or the GPU itself (when it can: `auto`)
    let generate = match req.get("generate").filter(|v| !v.is_null()) {
        None => None,
        Some(v) => match v.as_str() {
            Some("auto") => None,
            Some("host") => Some(false),
            Some("device") => Some(true),
            _ => return Err(format!("unknown generate {v} (\"auto\", \"host\", \"device\")")),
        },
    };
    if plaid && check {
        return Err("mode \"plaid\" keeps no ray to compare: run check in the standard mode, on fewer rays".into());
    }
    let image_spec = req.get("image").filter(|v| !v.is_null());
    if image_spec.is_some() && !plaid {
        return Err("image (a grid of ray counts on the image surface) needs mode \"plaid\"".into());
    }
    let sys = t.prescription.build();
    // on the GPU the rays are aimed at the stop there too (df64)
    t.aim_gpu = gpu && gpu_aim(req)?;
    let mut stream = RayStream::new(&t, &sys)?;
    let n = stream.total();
    if n > MAX_RAYS {
        return Err(format!("{n} rays: the most trace_batch takes is {MAX_RAYS}"));
    }
    let mut output = match (req.get("output").and_then(|v| v.as_str()), plaid) {
        (None | Some("summary"), true) => "summary",
        (Some(o), true) => return Err(format!("mode \"plaid\" has no per-ray output (output \"{o}\"): it returns the summary, and an image grid on request")),
        (None, false) => if n > MAX_LISTED { "summary" } else { "rays" },
        (Some(o @ ("rays" | "summary" | "file")), false) => o,
        (Some(o), false) => return Err(format!("unknown output '{o}' (rays, summary, file)")),
    };
    // a GPU makes the rays of a pupil grid itself, and aims them at the stop: nothing per ray on the host
    let on_device = plaid && gpu && stream.device_ok() && generate != Some(false);
    if generate == Some(true) && !on_device {
        return Err("generate \"device\" needs mode \"plaid\", backend \"gpu\" and a pupil grid (pattern \"grid\"); leave generate out to let the engine choose".into());
    }
    stream.device_wide = !matches!(precision, Precision::F32);
    let budget = Budget::of(req)?;
    let more = matches!(precision, Precision::Qf128 | Precision::Dd);
    // a listed ray as JSON in memory (its object, then its text): roughly this many bytes
    let listed_bytes: u64 = 1200 + if more { 400 } else { 0 } + if polar { 900 } else { 0 };
    let mut file_reason = "output \"file\" was asked for".to_string();
    if output == "rays" && n.saturating_mul(listed_bytes) > budget.bytes {
        let need = Budget::mb(n.saturating_mul(listed_bytes));
        if cfg!(target_arch = "wasm32") {
            return Err(format!("{n} rays as a list need about {need} MB ({}): ask for output \"summary\", or trace fewer rays", budget.describe()));
        }
        output = "file";
        file_reason = format!("{n} rays as a list need about {need} MB, and {}", budget.describe());
    }
    if output == "file" && cfg!(target_arch = "wasm32") {
        return Err("this build of the engine cannot write files: output \"file\" needs the native engine".into());
    }
    if gpu {
        // open the device and compile the kernel outside the timing
        match (polar, plaid) {
            (false, _) => dev::prepare(precision)?,
            (true, false) => dev::prepare_pol(precision)?,
            (true, true) => dev::prepare_figures(precision)?,
        }
    }
    // one batch system per wavelength
    let bsys: Vec<BatchSystem> = stream.wls.iter().map(|wl| BatchSystem::new(&sys.prepare(*wl))).collect::<Result<_, _>>()?;
    if polar {
        if let Some(why) = bsys.iter().find_map(|b| b.pol_unsupported.clone()) {
            return Err(why);
        }
    }
    let grid = match image_spec {
        Some(spec) => Some(image_grid(spec, &t, &sys, &stream, &bsys)?),
        None => None,
    };

    // rays generated and traced at a time: what the memory budget holds, up to what one GPU
    // launch takes (or a million on the CPU: more gains nothing)
    let w: u64 = match precision {
        Precision::Df64 => 2,
        Precision::Qf128 => 4,
        _ => 1,
    };
    // (with polarization, four figures a ray on the device)
    let figs = if polar { 16 * w } else { 0 };
    let host_plaid: u64 = 72 + if stream.aimed() { 200 } else { 0 } + if gpu { 130 * w + figs } else { 0 };
    let per_ray: u64 = if plaid {
        // the ray and its pupil point; aiming's working arrays; the packed rays and the driver's copies of
        // them on their way to the device (measured: about 200 bytes a ray in f32)
        // (rays made on the device: only the driver's share, which a software device takes from the same memory)
        if on_device { 8 + 56 * w + figs + if stream.aimed() { 32 + 8 * w } else { 0 } } else { host_plaid }
    } else {
        // the source ray and what is kept of the traced one (measured: about 850 bytes a ray with the
        // allocator's overhead), the GPU's packed rays and read-back, the check's reference
        850 + if gpu { 16 + 76 * w + 8 + if polar { 164 * w } else { 0 } } else { 0 } + if check { 136 + if polar { 730 } else { 0 } } else { 0 } + if stream.aimed() { 200 } else { 0 }
    };
    let work = if output == "rays" { budget.bytes - n * listed_bytes } else { budget.bytes }.saturating_sub(grid.map_or(0, |g| g.cells() as u64 * if polar { 64 } else { 24 }));
    let fit = work / per_ray;
    if fit < n.min(256) {
        return Err(format!("not enough memory to trace {} rays at a time (about {per_ray} bytes a ray): {}. Free some memory, or raise memory_limit_mb", n.min(256), budget.describe()));
    }
    let cap = match req.get("chunk_rays").filter(|v| !v.is_null()) {
        Some(v) => v.as_u64().filter(|x| *x >= 1).ok_or("chunk_rays must be a positive whole number")?.min(1 << 22) as usize,
        None if gpu && plaid => dev::reduce_chunk_rays(precision)?,
        None if gpu => 1 << 22,
        None => CHUNK_CPU,
    };
    let chunk_rays = (cap as u64).min(fit).max(1) as usize;
    // rays of a group the device cannot aim come from the host, in chunks that fit its share
    let chunk_host = (chunk_rays as u64).min(work / host_plaid).max(1) as usize;
    // everything in one chunk: the rays exactly as `rays` makes them (aimed all together, from the aim cache)
    let single = n <= chunk_rays as u64;
    // (a plaid trace that does not aim takes its rays from the stream even then: the same rays, made faster)
    let legacy = single && (!plaid || stream.aimed());
    let time_limit = match req.get("time_limit_s").filter(|v| !v.is_null()) {
        None => None,
        Some(v) => Some(v.as_f64().filter(|x| x.is_finite() && *x > 0.0).ok_or("time_limit_s must be a positive number of seconds")?),
    };

    let listed = output == "rays";
    let filed = output == "file";
    /// What the response needs of one traced ray, kept as it is traced or read back.
    struct Kept {
        stop: Stop,
        /// Where it landed (x, y; only when it got through).
        xy: (f64, f64),
        /// The whole record, when the rays are listed or written to a file.
        full: Option<Box<BatchRay>>,
        /// Polarization figures (retardance deg, diattenuation, leak, transmission), and the Jones matrix when listed.
        fig: Option<Box<([f64; 4], Option<Value>)>>,
        /// Against the check's reference: fates differ, both through, |dr|, |dk|, |dopl|, |dPRT|, |dflux|.
        dev: Option<Box<(bool, bool, [f64; 5])>>,
    }
    let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
    let nw = stream.wls.len();
    let groups = stream.n_fields * nw;
    // plaid: each group's sums, the image's cells (CPU), the device's reducer (GPU)
    let mut reduced: Vec<Reduced> = vec![Reduced::default(); groups];
    let cells: Vec<AtomicU64> = if plaid && !gpu { (0..grid.map_or(0, |g| g.cells() * if polar { 2 } else { 1 })).map(|_| AtomicU64::new(0)).collect() } else { vec![] };
    let (mut on_device_rays, mut aim_steps) = (0u64, 0u32);
    let mut reducer = if plaid && gpu { Some(dev::Reducer::new(precision, polar, grid)?) } else { None };
    // standard: fates, landing points per group (all of them in one chunk, their sums when streamed)
    let mut counts = [0u64; 5];
    let mut points: Vec<Vec<(f64, f64)>> = vec![vec![]; groups];
    let mut moments: Vec<Moments> = vec![Moments::default(); groups];
    // polarization: rays with figures, Σ transmission, Σ diattenuation, Σ retardance², finite retardances
    let mut pol_sum = (0u64, 0.0f64, 0.0f64, 0.0f64, 0u64);
    let (mut chk_max, mut chk_differ, mut chk_both) = ([0.0f64; 5], 0u64, 0u64);
    let mut rays_json: Vec<Value> = vec![];
    #[cfg(not(target_arch = "wasm32"))]
    let mut writer = if filed {
        let path = crate::rayfile::spill_path(req.get("path").and_then(|v| v.as_str()))?;
        let flags = if polar { crate::rayfile::FLAG_POL } else { 0 } | if more { crate::rayfile::FLAG_LO } else { 0 };
        Some(crate::rayfile::Writer::create(&path, flags, precision as u32)?)
    } else {
        None
    };
    let (mut ms, mut ms_rays, mut ms_ref) = (0.0, 0.0, 0.0);
    let (mut traced, mut chunks) = (0u64, 0u64);
    let mut complete = true;
    let wall = pt_core::clock::Instant::now();
    dev::reset_timing();
    loop {
        if let Some(limit) = time_limit {
            if chunks > 0 && traced < n && wall.elapsed().as_secs_f64() > limit {
                complete = false;
                break;
            }
        }
        let t_rays = pt_core::clock::Instant::now();
        let mut from_host = !on_device;
        if on_device {
            match stream.next_device(chunk_rays) {
                DeviceNext::End => break,
                DeviceNext::Host if generate == Some(true) => {
                    return Err("generate \"device\": the GPU cannot aim these rays at the stop (a seed ray could not be aimed, or the aim is too irregular for a fitted map); leave generate out, and the host aims them".into());
                }
                DeviceNext::Host => from_host = true,
                DeviceNext::Chunk(dc) => {
                    ms_rays += t_rays.elapsed().as_secs_f64() * 1e3;
                    chunks += 1;
                    traced += dc.n as u64;
                    on_device_rays += dc.n as u64;
                    let wi = dc.wl as usize;
                    let t0 = pt_core::clock::Instant::now();
                    let aim = dc.aim.as_ref().map(|a| dev::DeviceAim { key: nw + wi, sys: &a.sys, map: &a.map, launch: a.launch, steps: a.steps });
                    aim_steps = aim_steps.max(aim.as_ref().map_or(0, |a| a.steps));
                    let rays = dev::DeviceRays { point: dc.point, fixed: dc.fixed, cols: &dc.cols, rows: &dc.rows, aim };
                    reducer.as_mut().expect("a GPU plaid trace").trace_device(wi, dc.field as usize * nw + wi, &bsys[wi], &rays, &mut |group, sums| reduced[group].merge(sums))?;
                    ms += t0.elapsed().as_secs_f64() * 1e3;
                    continue;
                }
            }
        }
        debug_assert!(from_host);
        let chunk = if on_device {
            stream.next(chunk_host)?
        } else if legacy {
            if chunks > 0 {
                None
            } else {
                let srs = t.rays(&sys, None, false, None)?;
                let wl_of = |w: f64| stream.wls.iter().position(|x| *x == w).expect("a wavelength of the request") as u32;
                Some(Chunk { field: Idx::Each(srs.iter().map(|s| s.field as u32).collect()), wl: Idx::Each(srs.iter().map(|s| wl_of(s.ray.wavelength_um)).collect()), rays: srs.into_iter().map(|s| s.ray).collect() })
            }
        } else {
            stream.next(chunk_rays)?
        };
        ms_rays += t_rays.elapsed().as_secs_f64() * 1e3;
        let Some(ch) = chunk else { break };
        chunks += 1;
        let m = ch.rays.len();
        traced += m as u64;
        if plaid {
            // the chunk's rays by group
            let parts: Vec<(usize, usize, std::borrow::Cow<[Ray]>)> = match (&ch.field, &ch.wl) {
                (Idx::One(f), Idx::One(wi)) => vec![(*f as usize, *wi as usize, std::borrow::Cow::Borrowed(&ch.rays[..]))],
                _ => {
                    let mut by: std::collections::BTreeMap<(u32, u32), Vec<Ray>> = Default::default();
                    for (i, r) in ch.rays.iter().enumerate() {
                        by.entry((ch.field.get(i), ch.wl.get(i))).or_default().push(*r);
                    }
                    by.into_iter().map(|((f, wi), v)| (f as usize, wi as usize, std::borrow::Cow::Owned(v))).collect()
                }
            };
            let t0 = pt_core::clock::Instant::now();
            match reducer.as_mut() {
                Some(rd) => {
                    for (f, wi, rays) in parts {
                        rd.trace(wi, f * nw + wi, &bsys[wi], &rays, &mut |group, sums| reduced[group].merge(sums))?;
                    }
                }
                None => {
                    // every group of the chunk in one parallel loop (group by group, a group of a few
                    // blocks left most of the threads idle)
                    let g = grid.as_ref().map(|g| (g, cells.as_slice()));
                    let jobs: Vec<(&BatchSystem, &[Ray])> = parts.iter().map(|(_, wi, rays)| (&bsys[*wi], &rays[..])).collect();
                    let folded = pt_core::batch::trace_cpu_fold_many(&jobs, precision, polar, FOLD_BLOCK, Reduced::default, |a, j, i, r, p| {
                        let fig = p.filter(|p| p.hit && r.stop == Stop::Ok).map(|p| {
                            let f = crate::optimize::ray_pol(&crate::optimize::PolEnd::from_batch(r, p), &jobs[j].1[i].k, (c(1.0, 0.0), c(0.0, 0.0)));
                            [f[3], f[1], f[0]]
                        });
                        a.add(r, fig, g)
                    });
                    for ((f, wi, _), blocks) in parts.iter().zip(folded) {
                        let acc = &mut reduced[f * nw + wi];
                        for b in blocks {
                            acc.merge(&b);
                        }
                    }
                }
            }
            ms += t0.elapsed().as_secs_f64() * 1e3;
            continue;
        }
        let mut kept: Vec<Option<Kept>> = (0..m).map(|_| None).collect();
        for (wi, b) in bsys.iter().enumerate() {
            let idx: Vec<usize> = (0..m).filter(|i| ch.wl.get(*i) as usize == wi).collect();
            if idx.is_empty() {
                continue;
            }
            let rays: std::borrow::Cow<[Ray]> = if idx.len() == m { std::borrow::Cow::Borrowed(&ch.rays[..]) } else { std::borrow::Cow::Owned(idx.iter().map(|i| ch.rays[*i]).collect()) };
            let job = [(b, &rays[..])];
            // the check's reference first (CPU dd, not timed): each ray, and its PRT and flux
            type Ref = (BatchRay, Option<([[(f64, f64); 2]; 9], (f64, f64))>);
            let reference: Vec<Ref> = if check {
                let t1 = pt_core::clock::Instant::now();
                let r = trace_jobs_map(false, Precision::Dd, &job, polar, |_, _, r, p| (*r, p.map(|p| (p.prt, p.flux))))?.pop().unwrap_or_default();
                ms_ref += t1.elapsed().as_secs_f64() * 1e3;
                r
            } else {
                vec![]
            };
            let visit = |_: usize, i: usize, r: &BatchRay, p: Option<&BatchPol>| -> Kept {
                let ok = r.stop == Stop::Ok;
                let fig = p.filter(|p| p.hit && ok).map(|p| {
                    let pe = crate::optimize::PolEnd::from_batch(r, p);
                    Box::new((crate::optimize::ray_pol(&pe, &rays[i].k, (c(1.0, 0.0), c(0.0, 0.0))), listed.then(|| super::cm2(&pe.jones()))))
                });
                let dev = reference.get(i).map(|(w, wp)| {
                    let mut m = [0.0f64; 5];
                    let both = ok && w.stop == Stop::Ok;
                    if both {
                        for j in 0..3 {
                            m[0] = m[0].max(d(r.r[j], w.r[j]));
                            m[1] = m[1].max(d(r.k[j], w.k[j]));
                        }
                        m[2] = d(r.opl, w.opl);
                        if let (Some(gp), Some((prt, flux))) = (p, wp) {
                            for j in 0..9 {
                                m[3] = m[3].max(d(gp.prt[j][0], prt[j][0])).max(d(gp.prt[j][1], prt[j][1]));
                            }
                            m[4] = d(gp.flux, *flux);
                        }
                    }
                    Box::new((r.stop != w.stop, both, m))
                });
                Kept { stop: r.stop, xy: if ok { (dd(r.r[0]), dd(r.r[1])) } else { (0.0, 0.0) }, full: (listed || filed).then(|| Box::new(*r)), fig, dev }
            };
            let t0 = pt_core::clock::Instant::now();
            let got = trace_jobs_map(gpu, precision, &job, polar, visit)?.pop().unwrap_or_default();
            ms += t0.elapsed().as_secs_f64() * 1e3;
            for (i, g) in idx.iter().zip(got) {
                kept[*i] = Some(g);
            }
        }
        // the chunk's rays into the summary, in ray order, and into the list or the file
        for (i, k) in kept.into_iter().enumerate() {
            let k = k.expect("every ray traced");
            let (f, wi) = (ch.field.get(i) as usize, ch.wl.get(i) as usize);
            counts[k.stop as usize] += 1;
            if k.stop == Stop::Ok {
                if single {
                    points[f * nw + wi].push(k.xy);
                } else {
                    moments[f * nw + wi].add((k.xy.0, 0.0), (k.xy.1, 0.0));
                }
            }
            if let Some(b) = &k.fig {
                let fig = &b.0;
                pol_sum.0 += 1;
                pol_sum.1 += fig[3];
                pol_sum.2 += fig[1];
                if fig[0].is_finite() {
                    pol_sum.3 += fig[0] * fig[0];
                    pol_sum.4 += 1;
                }
            }
            if let Some(&(dif, bo, dm)) = k.dev.as_deref() {
                chk_differ += dif as u64;
                chk_both += bo as u64;
                for j in 0..5 {
                    chk_max[j] = chk_max[j].max(dm[j]);
                }
            }
            let wl = ch.rays[i].wavelength_um;
            if listed {
                let r = k.full.as_ref().expect("kept when listed");
                let mut o = json!({
                    "status": r.stop.name(), "at": r.at,
                    "r": r.r.map(dd), "k": r.k.map(dd), "opl": dd(r.opl),
                    "field_index": f, "wl": wl,
                });
                if more {
                    o["r_lo"] = json!(r.r.map(residual));
                    o["k_lo"] = json!(r.k.map(residual));
                    o["opl_lo"] = json!(residual(r.opl));
                }
                if let Some(b) = &k.fig {
                    let (fig, j) = &**b;
                    o["transmission"] = json!(fig[3]);
                    o["diattenuation"] = json!(fig[1]);
                    o["retardance_deg"] = json!(fig[0]);
                    o["jones_cum"] = j.clone().unwrap_or(Value::Null);
                }
                rays_json.push(o);
            }
            #[cfg(not(target_arch = "wasm32"))]
            if let Some(wr) = writer.as_mut() {
                let r = k.full.as_ref().expect("kept when written");
                let fig = k.fig.as_deref().map_or([f64::NAN; 3], |(g, _)| [g[3], g[1], g[0]]);
                wr.write(&crate::rayfile::Record {
                    v: [dd(r.r[0]), dd(r.r[1]), dd(r.r[2]), dd(r.k[0]), dd(r.k[1]), dd(r.k[2]), dd(r.opl), wl],
                    status: r.stop as u32, at: r.at as u32, field: f as u32, wl_index: wi as u32,
                    pol: fig,
                    lo: [residual(r.r[0]), residual(r.r[1]), residual(r.r[2]), residual(r.k[0]), residual(r.k[1]), residual(r.k[2]), residual(r.opl)],
                })?;
            }
        }
    }
    if let Some(rd) = reducer.as_mut() {
        // the last launch's sums
        let t0 = pt_core::clock::Instant::now();
        rd.finish(&mut |group, sums| reduced[group].merge(sums))?;
        ms += t0.elapsed().as_secs_f64() * 1e3;
    }
    let ms_wall = wall.elapsed().as_secs_f64() * 1e3;

    // summary: fates, and the RMS spot of each field at each wavelength (x, y about the centroid)
    if plaid {
        for r in &reduced {
            for j in 0..5 {
                counts[j] += r.counts[j];
            }
        }
    }
    let mut spots = vec![];
    for f in 0..stream.n_fields {
        for (wi, wl) in stream.wls.iter().enumerate() {
            let g = f * nw + wi;
            let (rays, centroid, rms) = if plaid || !single {
                let mo = if plaid { &reduced[g].moments } else { &moments[g] };
                let (Some(c), Some(rms)) = (mo.centroid(), mo.rms()) else { continue };
                (mo.n, c, rms)
            } else {
                let pts = &points[g];
                if pts.is_empty() {
                    continue;
                }
                let n = pts.len() as f64;
                let (cx, cy) = pts.iter().fold((0.0, 0.0), |a, p| (a.0 + p.0 / n, a.1 + p.1 / n));
                (pts.len() as u64, (cx, cy), (pts.iter().map(|p| (p.0 - cx).powi(2) + (p.1 - cy).powi(2)).sum::<f64>() / n).sqrt())
            };
            let mut spot = json!({"field_index": f, "wl": wl, "wl_index": wi, "rays": rays, "centroid": [centroid.0, centroid.1], "rms": rms});
            if plaid && polar {
                let [t, d, ret] = reduced[g].pol.means();
                spot["transmission_mean"] = json!(t);
                spot["diattenuation_mean"] = json!(d);
                spot["retardance_rms_deg"] = json!(ret);
            }
            spots.push(spot);
        }
    }
    let per_s = |rays: u64, ms: f64| if ms > 0.0 { rays as f64 / (ms / 1e3) } else { 0.0 };
    let mut res = json!({
        "backend": backend,
        "precision": precision.name(),
        "unit_roundoff": precision.eps(),
        "n": traced,
        "counts": {"ok": counts[0], "missed": counts[1], "vignetted": counts[2], "absorbed": counts[3], "evanescent": counts[4]},
        "spots": spots,
        "ms": ms,
        "ms_rays": ms_rays,
        "rays_per_s": per_s(traced, ms),
    });
    if !complete {
        res["complete"] = json!(false);
        res["n_requested"] = json!(n);
    }
    if plaid || !single {
        // how the trace was cut to fit the memory
        res["stream"] = json!({
            "chunks": chunks, "chunk_rays": chunk_rays,
            "memory_budget_mb": Budget::mb(budget.bytes), "memory_available_mb": budget.available.map(Budget::mb),
            "aimed_by_chunk": !legacy && stream.aimed(),
        });
    }
    let gt = dev::timing();
    if plaid {
        res["mode"] = json!("plaid");
        // (a group the device could not aim comes from the host: "mixed")
        res["generated"] = json!(if on_device_rays == 0 { "host" } else if on_device_rays == traced { "device" } else { "mixed" });
        if aim_steps > 0 {
            res["aim"] = json!({"on": "device", "steps": aim_steps});
        }
        // rays per second of each phase, and of the whole run (generating the rays included)
        let phase = |ms: f64| json!({"ms": ms, "rays_per_s": per_s(traced, ms)});
        let mut ph = json!({"generate": phase(ms_rays), "total": phase(ms_wall)});
        if stream.ms_aim > 0.0 {
            ph["aim"] = phase(stream.ms_aim);
        }
        if gpu {
            for (k, v) in [("pack", gt.pack), ("upload", gt.upload), ("kernel", gt.kernel), ("download", gt.download), ("reduce", gt.unpack)] {
                ph[k] = phase(v);
            }
        } else {
            ph["trace"] = phase(ms);
        }
        res["phases"] = ph;
        if let Some(g) = &grid {
            let (image, outside): (Vec<u64>, u64) = match reducer.as_mut() {
                Some(rd) => (rd.image()?.to_vec(), reduced.iter().map(|r| r.outside).sum()),
                None => (cells.iter().map(|c| c.load(std::sync::atomic::Ordering::Relaxed)).collect(), reduced.iter().map(|r| r.outside).sum()),
            };
            // with polarization: the counts, then each cell's transmission
            let (image, light) = image.split_at(g.cells());
            let (dx, dy) = (1.0 / g.inv_dx, 1.0 / g.inv_dy);
            res["image"] = json!({
                "nx": g.nx, "ny": g.ny,
                "x": [g.x0, g.x0 + g.nx as f64 * dx], "y": [g.y0, g.y0 + g.ny as f64 * dy], "cell_mm": [dx, dy],
                "inside": image.iter().sum::<u64>(), "outside": outside, "max": image.iter().max().copied().unwrap_or(0),
                "counts": image.chunks(g.nx as usize).collect::<Vec<_>>(),
            });
            if polar {
                let light: Vec<f64> = light.iter().map(|v| *v as f64 * pt_core::reduce::WEIGHT_UNIT).collect();
                res["image"]["transmitted"] = json!(light.chunks(g.nx as usize).collect::<Vec<_>>());
            }
        }
    }
    if gpu {
        res["device"] = gpu_info();
        // where the GPU path's time went (ms; the check's CPU reference is not in it)
        res["gpu_timing"] = gpu_timing();
    }
    // per ray: transmission (unpolarized), diattenuation, retardance (deg), Jones matrix (first hit's s,p → last hit's)
    // (the Jones matrices only when the rays are listed)
    if polar && plaid {
        let mut all = pt_core::reduce::PolSums::default();
        reduced.iter().for_each(|r| all.merge(&r.pol));
        let [t, d, ret] = all.means();
        res["polarization"] = json!({"rays": all.n, "transmission_mean": t, "diattenuation_mean": d, "retardance_rms_deg": ret});
    } else if polar {
        let n = pol_sum.0.max(1) as f64;
        res["polarization"] = json!({
            "rays": pol_sum.0,
            "transmission_mean": pol_sum.1 / n,
            "diattenuation_mean": pol_sum.2 / n,
            "retardance_rms_deg": (pol_sum.3 / pol_sum.4.max(1) as f64).sqrt(),
        });
    }
    if listed {
        res["rays"] = Value::Array(rays_json);
    }
    #[cfg(not(target_arch = "wasm32"))]
    if let Some(wr) = writer {
        let (path, rays) = (wr.path.display().to_string(), wr.count);
        let flags = if polar { crate::rayfile::FLAG_POL } else { 0 } | if more { crate::rayfile::FLAG_LO } else { 0 };
        let bytes = wr.finish()?;
        res["output"] = json!("file");
        res["file"] = json!({"path": path, "format": "ptrays", "rays": rays, "bytes": bytes, "record_bytes": crate::rayfile::record_len(flags), "reason": file_reason});
    }
    if check {
        res["check"] = json!({
            "reference": "cpu dd", "rays_compared": chk_both, "fates_differ": chk_differ,
            "max_dr_mm": chk_max[0], "max_dk": chk_max[1], "max_dopl_mm": chk_max[2], "ms_reference": ms_ref,
        });
        if polar {
            res["check"]["max_dprt"] = json!(chk_max[3]);
            res["check"]["max_dflux"] = json!(chk_max[4]);
        }
    }
    let _ = file_reason;
    Ok(res)
}
