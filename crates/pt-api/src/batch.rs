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
    pub use pt_gpu::{info, prepare, prepare_pol, reset_timing, timing, trace, trace_many, trace_many_pol_split, PRECISIONS};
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
    pub fn trace(_: &BatchSystem, _: &[Ray], _: Precision) -> Result<Vec<BatchRay>, String> {
        Err(NONE.into())
    }
    pub fn trace_many(_: &[(&BatchSystem, &[Ray])], _: Precision) -> Result<Vec<Vec<BatchRay>>, String> {
        Err(NONE.into())
    }
    pub fn trace_many_pol_split(_: &[(&BatchSystem, &[Ray])], _: Precision) -> Result<Vec<(Vec<BatchRay>, Vec<BatchPol>)>, String> {
        Err(NONE.into())
    }
    #[derive(Default)]
    pub struct Timing {
        pub pack: f64,
        pub upload: f64,
        pub kernel: f64,
        pub download: f64,
        pub unpack: f64,
        pub launches: u32,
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
            match dev::trace_many(&jobs, Precision::Df64) {
                Ok(traced) => {
                    for (i, rays) in on_gpu.iter().zip(traced) {
                        out[*i] = Some(rays.iter().map(|b| (b.stop == Stop::Ok).then(|| V3::new(dd(b.r[0]), dd(b.r[1]), dd(b.r[2])))).collect());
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
    json!({"pack": t.pack, "upload": t.upload, "kernel": t.kernel, "download": t.download, "unpack": t.unpack, "launches": t.launches})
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

/// Trace several batch systems with their rays on the mode's backend.
pub(crate) fn trace_jobs(mode: crate::optimize::BatchMode, jobs: &[(&BatchSystem, &[pt_core::ray::Ray])]) -> Result<Vec<Vec<BatchRay>>, String> {
    if mode.gpu {
        dev::trace_many(jobs, mode.precision)
    } else {
        Ok(pt_core::batch::trace_cpu_many(jobs, mode.precision))
    }
}

/// As [`trace_jobs`], with each ray's polarization: per system its rays and, in the same order, their polarization.
pub(crate) fn trace_jobs_pol(mode: crate::optimize::BatchMode, jobs: &[(&BatchSystem, &[pt_core::ray::Ray])]) -> Result<Vec<(Vec<BatchRay>, Vec<BatchPol>)>, String> {
    if mode.gpu {
        dev::trace_many_pol_split(jobs, mode.precision)
    } else {
        Ok(pt_core::batch::trace_cpu_many_pol(jobs, mode.precision)?.into_iter().map(|v| v.into_iter().unzip()).collect())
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
    // the polarization lists stay empty without it (a record is large)
    let np = if polar { srs.len() } else { 0 };
    let mut out: Vec<Option<BatchRay>> = vec![None; srs.len()];
    let mut pols: Vec<Option<BatchPol>> = vec![None; np];
    let mut reference: Vec<Option<BatchRay>> = vec![None; if check { srs.len() } else { 0 }];
    let mut ref_pols: Vec<Option<BatchPol>> = vec![None; if check { np } else { 0 }];
    let mut ms = 0.0;
    let mut ms_ref = 0.0;
    dev::reset_timing();
    for wl in &wls {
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
        let trace = |prec: Precision, gpu: bool| -> Result<(Vec<BatchRay>, Vec<BatchPol>), String> {
            Ok(match (polar, gpu) {
                (true, true) => dev::trace_many_pol_split(&job, prec)?.pop().unwrap_or_default(),
                (true, false) => pt_core::batch::trace_cpu_many_pol(&job, prec)?.pop().unwrap_or_default().into_iter().unzip(),
                (false, true) => (dev::trace(&b, &rays, prec)?, vec![]),
                (false, false) => (pt_core::batch::trace_cpu(&b, &rays, prec), vec![]),
            })
        };
        let t0 = pt_core::clock::Instant::now();
        let (got, got_pol) = trace(precision, backend == "gpu")?;
        ms += t0.elapsed().as_secs_f64() * 1e3;
        for (i, g) in idx.iter().zip(got) {
            out[*i] = Some(g);
        }
        for (i, p) in idx.iter().zip(got_pol) {
            pols[*i] = Some(p);
        }
        if check {
            let t1 = pt_core::clock::Instant::now();
            let (want, want_pol) = trace(Precision::Dd, false)?;
            ms_ref += t1.elapsed().as_secs_f64() * 1e3;
            for (i, w) in idx.iter().zip(want) {
                reference[*i] = Some(w);
            }
            for (i, p) in idx.iter().zip(want_pol) {
                ref_pols[*i] = Some(p);
            }
        }
    }
    let out: Vec<BatchRay> = out.into_iter().map(|r| r.expect("every ray traced")).collect();

    // summary: fates, and the RMS spot of each field at each wavelength (x, y about the centroid)
    let mut counts = [0usize; 5];
    for r in &out {
        counts[r.stop as usize] += 1;
    }
    let mut spots = vec![];
    let n_fields = srs.iter().map(|s| s.field).max().map_or(0, |m| m + 1);
    for f in 0..n_fields {
        for (wi, wl) in wls.iter().enumerate() {
            let pts: Vec<(f64, f64)> = srs.iter().zip(&out).filter(|(s, r)| s.field == f && s.ray.wavelength_um == *wl && r.stop == Stop::Ok).map(|(_, r)| (dd(r.r[0]), dd(r.r[1]))).collect();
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
        "n": out.len(),
        "counts": {"ok": counts[0], "missed": counts[1], "vignetted": counts[2], "absorbed": counts[3], "evanescent": counts[4]},
        "spots": spots,
        "ms": ms,
        "ms_rays": ms_rays,
        "rays_per_s": if ms > 0.0 { out.len() as f64 / (ms / 1e3) } else { 0.0 },
    });
    if backend == "gpu" {
        res["device"] = gpu_info();
        // where the GPU path's time went (ms; the check's CPU reference is not in it)
        res["gpu_timing"] = gpu_timing();
    }
    // per ray: transmission (unpolarized), diattenuation, retardance (deg), Jones matrix (first hit's s,p → last hit's)
    // (the Jones matrices only when the rays are listed; across the CPU's threads)
    let listed = output == "rays";
    let figures: Vec<Option<([f64; 4], Option<Value>)>> = pt_core::par::map_range(pols.len(), |i| {
        let (s, r) = (&srs[i], &out[i]);
        let p = pols[i].as_ref().filter(|p| p.hit && r.stop == Stop::Ok)?;
        let pe = crate::optimize::PolEnd::from_batch(r, p);
        Some((crate::optimize::ray_pol(&pe, &s.ray.k, (c(1.0, 0.0), c(0.0, 0.0))), listed.then(|| super::cm2(&pe.jones()))))
    });
    if polar {
        let ok: Vec<&[f64; 4]> = figures.iter().flatten().map(|f| &f.0).collect();
        let n = ok.len().max(1) as f64;
        let rets: Vec<f64> = ok.iter().map(|f| f[0]).filter(|x| x.is_finite()).collect();
        res["polarization"] = json!({
            "rays": ok.len(),
            "transmission_mean": ok.iter().map(|f| f[3]).sum::<f64>() / n,
            "diattenuation_mean": ok.iter().map(|f| f[1]).sum::<f64>() / n,
            "retardance_rms_deg": (rets.iter().map(|x| x * x).sum::<f64>() / rets.len().max(1) as f64).sqrt(),
        });
    }
    if output == "rays" {
        let more = matches!(precision, Precision::Qf128 | Precision::Dd);
        res["rays"] = Value::Array(
            srs.iter()
                .zip(&out)
                .enumerate()
                .map(|(i, (s, r))| {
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
                    if let Some((f, j)) = figures.get(i).and_then(|f| f.as_ref()) {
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
        let (mut dr, mut dk, mut dopl, mut differ, mut both) = (0.0f64, 0.0f64, 0.0f64, 0usize, 0usize);
        let (mut dprt, mut dflux) = (0.0f64, 0.0f64);
        let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
        for (i, (g, w)) in out.iter().zip(reference.iter().flatten()).enumerate() {
            if let (Some(Some(gp)), Some(Some(wp))) = (pols.get(i), ref_pols.get(i)) {
                if g.stop == Stop::Ok && w.stop == Stop::Ok {
                    for j in 0..9 {
                        dprt = dprt.max(d(gp.prt[j][0], wp.prt[j][0])).max(d(gp.prt[j][1], wp.prt[j][1]));
                    }
                    dflux = dflux.max(d(gp.flux, wp.flux));
                }
            }
            if g.stop != w.stop {
                differ += 1;
                continue;
            }
            if g.stop != Stop::Ok {
                continue;
            }
            both += 1;
            for i in 0..3 {
                dr = dr.max(d(g.r[i], w.r[i]));
                dk = dk.max(d(g.k[i], w.k[i]));
            }
            dopl = dopl.max(d(g.opl, w.opl));
        }
        res["check"] = json!({
            "reference": "cpu dd", "rays_compared": both, "fates_differ": differ,
            "max_dr_mm": dr, "max_dk": dk, "max_dopl_mm": dopl, "ms_reference": ms_ref,
        });
        if polar {
            res["check"]["max_dprt"] = json!(dprt);
            res["check"]["max_dflux"] = json!(dflux);
        }
    }
    Ok(res)
}
