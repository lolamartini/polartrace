//! `trace_batch` (geometric rays at a chosen precision, on the CPU or the GPU)
//! and `gpu_info`.
use super::*;
use pt_core::batch::{BatchPol, BatchRay, BatchSystem, Stop};
use pt_core::hprec::Precision;

/// Most rays one request may trace.
const MAX_RAYS: usize = 20_000_000;
/// Above this many rays the default output is the summary only.
const MAX_LISTED: usize = 100_000;

/// The GPU backend, when this build has it.
#[cfg(feature = "gpu")]
mod dev {
    pub use pt_gpu::{info, packed, prepare, prepare_pol, reset_timing, timing, trace_many_map, PRECISIONS};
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

pub(crate) fn trace_batch(req: &Value) -> Result<Value, String> {
    let de = |e: serde_json::Error| format!("bad trace_batch request: {e}");
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
    let backend = req.get("backend").and_then(|v| v.as_str()).unwrap_or("cpu");
    if !matches!(backend, "cpu" | "gpu") {
        return Err(format!("unknown backend '{backend}' (cpu, gpu)"));
    }
    let precision = Precision::parse(req.get("precision").and_then(|v| v.as_str()).unwrap_or(if backend == "gpu" { "df64" } else { "f64" }))?;
    let check = req.get("check").and_then(|v| v.as_bool()).unwrap_or(false);
    // `polarization`: true or an input polarization (the figures are the system's, not the input's)
    let polar = !matches!(req["polarization"], Value::Null | Value::Bool(false));
    let sys = t.prescription.build();
    // on the GPU the rays are aimed at the stop there too (df64)
    t.aim_gpu = backend == "gpu" && gpu_aim(req)?;
    let t_rays = pt_core::clock::Instant::now();
    let srs = t.rays(&sys, None, false, None)?;
    let ms_rays = t_rays.elapsed().as_secs_f64() * 1e3;
    if srs.len() > MAX_RAYS {
        return Err(format!("{} rays: the most trace_batch takes is {MAX_RAYS}", srs.len()));
    }
    let output = req.get("output").and_then(|v| v.as_str()).unwrap_or(if srs.len() > MAX_LISTED { "summary" } else { "rays" });
    if !matches!(output, "rays" | "summary") {
        return Err(format!("unknown output '{output}' (rays, summary)"));
    }
    if backend == "gpu" {
        // open the device and compile the kernel outside the timing
        if polar {
            dev::prepare_pol(precision)?;
        } else {
            dev::prepare(precision)?;
        }
    }
    // one batch system per wavelength
    let mut wls: Vec<f64> = vec![];
    for s in &srs {
        if !wls.contains(&s.ray.wavelength_um) {
            wls.push(s.ray.wavelength_um);
        }
    }
    let listed = output == "rays";
    /// What the response needs of one traced ray, kept as it is traced or read back.
    struct Kept {
        stop: Stop,
        /// Where it landed (x, y; only when it got through).
        xy: (f64, f64),
        /// The whole record, when the rays are listed.
        full: Option<BatchRay>,
        /// Polarization figures (retardance deg, diattenuation, leak, transmission), and the Jones matrix when listed.
        fig: Option<([f64; 4], Option<Value>)>,
        /// Against the check's reference: fates differ, both through, |dr|, |dk|, |dopl|, |dPRT|, |dflux|.
        dev: Option<(bool, bool, [f64; 5])>,
    }
    let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
    let mut kept: Vec<Option<Kept>> = (0..srs.len()).map(|_| None).collect();
    let mut wl_of = vec![0usize; srs.len()];
    let mut ms = 0.0;
    let mut ms_ref = 0.0;
    dev::reset_timing();
    for (wi, wl) in wls.iter().enumerate() {
        let prep = sys.prepare(*wl);
        let b = BatchSystem::new(&prep)?;
        let idx: Vec<usize> = (0..srs.len()).filter(|i| srs[*i].ray.wavelength_um == *wl).collect();
        let rays: Vec<Ray> = idx.iter().map(|i| srs[*i].ray).collect();
        if polar {
            if let Some(why) = &b.pol_unsupported {
                return Err(why.clone());
            }
        }
        let job = [(&b, rays.as_slice())];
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
                (crate::optimize::ray_pol(&pe, &rays[i].k, (c(1.0, 0.0), c(0.0, 0.0))), listed.then(|| super::cm2(&pe.jones())))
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
                (r.stop != w.stop, both, m)
            });
            Kept { stop: r.stop, xy: if ok { (dd(r.r[0]), dd(r.r[1])) } else { (0.0, 0.0) }, full: listed.then_some(*r), fig, dev }
        };
        let t0 = pt_core::clock::Instant::now();
        let got = trace_jobs_map(backend == "gpu", precision, &job, polar, visit)?.pop().unwrap_or_default();
        ms += t0.elapsed().as_secs_f64() * 1e3;
        for (i, g) in idx.iter().zip(got) {
            kept[*i] = Some(g);
            wl_of[*i] = wi;
        }
    }
    let kept: Vec<Kept> = kept.into_iter().map(|r| r.expect("every ray traced")).collect();

    // summary: fates, and the RMS spot of each field at each wavelength (x, y about the centroid)
    let mut counts = [0usize; 5];
    for r in &kept {
        counts[r.stop as usize] += 1;
    }
    let n_fields = srs.iter().map(|s| s.field).max().map_or(0, |m| m + 1);
    let mut groups: Vec<Vec<(f64, f64)>> = vec![vec![]; n_fields * wls.len()];
    for ((s, r), wi) in srs.iter().zip(&kept).zip(&wl_of) {
        if r.stop == Stop::Ok {
            groups[s.field * wls.len() + wi].push(r.xy);
        }
    }
    let mut spots = vec![];
    for f in 0..n_fields {
        for (wi, wl) in wls.iter().enumerate() {
            let pts = &groups[f * wls.len() + wi];
            if pts.is_empty() {
                continue;
            }
            let n = pts.len() as f64;
            let (cx, cy) = pts.iter().fold((0.0, 0.0), |a, p| (a.0 + p.0 / n, a.1 + p.1 / n));
            let rms = (pts.iter().map(|p| (p.0 - cx).powi(2) + (p.1 - cy).powi(2)).sum::<f64>() / n).sqrt();
            spots.push(json!({"field_index": f, "wl": wl, "wl_index": wi, "rays": pts.len(), "centroid": [cx, cy], "rms": rms}));
        }
    }
    let mut res = json!({
        "backend": backend,
        "precision": precision.name(),
        "unit_roundoff": precision.eps(),
        "n": kept.len(),
        "counts": {"ok": counts[0], "missed": counts[1], "vignetted": counts[2], "absorbed": counts[3], "evanescent": counts[4]},
        "spots": spots,
        "ms": ms,
        "ms_rays": ms_rays,
        "rays_per_s": if ms > 0.0 { kept.len() as f64 / (ms / 1e3) } else { 0.0 },
    });
    if backend == "gpu" {
        res["device"] = gpu_info();
        // where the GPU path's time went (ms; the check's CPU reference is not in it)
        res["gpu_timing"] = gpu_timing();
    }
    // per ray: transmission (unpolarized), diattenuation, retardance (deg), Jones matrix (first hit's s,p → last hit's)
    // (the Jones matrices only when the rays are listed)
    if polar {
        let ok: Vec<&[f64; 4]> = kept.iter().filter_map(|k| k.fig.as_ref()).map(|f| &f.0).collect();
        let n = ok.len().max(1) as f64;
        let rets: Vec<f64> = ok.iter().map(|f| f[0]).filter(|x| x.is_finite()).collect();
        res["polarization"] = json!({
            "rays": ok.len(),
            "transmission_mean": ok.iter().map(|f| f[3]).sum::<f64>() / n,
            "diattenuation_mean": ok.iter().map(|f| f[1]).sum::<f64>() / n,
            "retardance_rms_deg": (rets.iter().map(|x| x * x).sum::<f64>() / rets.len().max(1) as f64).sqrt(),
        });
    }
    if listed {
        let more = matches!(precision, Precision::Qf128 | Precision::Dd);
        res["rays"] = Value::Array(
            srs.iter()
                .zip(&kept)
                .map(|(s, k)| {
                    let r = k.full.as_ref().expect("kept when listed");
                    let mut o = json!({
                        "status": r.stop.name(), "at": r.at,
                        "r": r.r.map(dd), "k": r.k.map(dd), "opl": dd(r.opl),
                        "field_index": s.field, "wl": s.ray.wavelength_um,
                    });
                    if more {
                        o["r_lo"] = json!(r.r.map(residual));
                        o["k_lo"] = json!(r.k.map(residual));
                        o["opl_lo"] = json!(residual(r.opl));
                    }
                    if let Some((f, j)) = &k.fig {
                        o["transmission"] = json!(f[3]);
                        o["diattenuation"] = json!(f[1]);
                        o["retardance_deg"] = json!(f[0]);
                        o["jones_cum"] = j.clone().unwrap_or(Value::Null);
                    }
                    o
                })
                .collect(),
        );
    }
    if check {
        let (mut m, mut differ, mut both) = ([0.0f64; 5], 0usize, 0usize);
        for (dif, bo, dm) in kept.iter().filter_map(|k| k.dev) {
            differ += dif as usize;
            both += bo as usize;
            for j in 0..5 {
                m[j] = m[j].max(dm[j]);
            }
        }
        res["check"] = json!({
            "reference": "cpu dd", "rays_compared": both, "fates_differ": differ,
            "max_dr_mm": m[0], "max_dk": m[1], "max_dopl_mm": m[2], "ms_reference": ms_ref,
        });
        if polar {
            res["check"]["max_dprt"] = json!(m[3]);
            res["check"]["max_dflux"] = json!(m[4]);
        }
    }
    Ok(res)
}
