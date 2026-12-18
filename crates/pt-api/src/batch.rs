//! `trace_batch` (geometric rays at a chosen precision, on the CPU or the GPU)
//! and `gpu_info`.
use super::*;
use pt_core::batch::{BatchRay, BatchSystem, Stop};
use pt_core::hprec::Precision;

/// Most rays one request may trace.
const MAX_RAYS: usize = 20_000_000;
/// Above this many rays the default output is the summary only.
const MAX_LISTED: usize = 100_000;

/// The GPU backend, when this build has it.
#[cfg(feature = "gpu")]
mod dev {
    pub use pt_gpu::{info, prepare, trace, trace_many, PRECISIONS};
}
#[cfg(not(feature = "gpu"))]
mod dev {
    use pt_core::batch::{BatchRay, BatchSystem};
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
    pub fn trace(_: &BatchSystem, _: &[Ray], _: Precision) -> Result<Vec<BatchRay>, String> {
        Err(NONE.into())
    }
    pub fn trace_many(_: &[(&BatchSystem, &[Ray])], _: Precision) -> Result<Vec<Vec<BatchRay>>, String> {
        Err(NONE.into())
    }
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
    Ok(Some(crate::optimize::BatchMode { gpu, precision }))
}

/// Trace several batch systems with their rays on the mode's backend.
pub(crate) fn trace_jobs(mode: crate::optimize::BatchMode, jobs: &[(&BatchSystem, &[pt_core::ray::Ray])]) -> Result<Vec<Vec<BatchRay>>, String> {
    if mode.gpu {
        dev::trace_many(jobs, mode.precision)
    } else {
        Ok(pt_core::batch::trace_cpu_many(jobs, mode.precision))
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
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
    let backend = req.get("backend").and_then(|v| v.as_str()).unwrap_or("cpu");
    if !matches!(backend, "cpu" | "gpu") {
        return Err(format!("unknown backend '{backend}' (cpu, gpu)"));
    }
    let precision = Precision::parse(req.get("precision").and_then(|v| v.as_str()).unwrap_or(if backend == "gpu" { "df64" } else { "f64" }))?;
    let check = req.get("check").and_then(|v| v.as_bool()).unwrap_or(false);
    let sys = t.prescription.build();
    let srs = t.rays(&sys, None, false, None)?;
    if srs.len() > MAX_RAYS {
        return Err(format!("{} rays: the most trace_batch takes is {MAX_RAYS}", srs.len()));
    }
    let output = req.get("output").and_then(|v| v.as_str()).unwrap_or(if srs.len() > MAX_LISTED { "summary" } else { "rays" });
    if !matches!(output, "rays" | "summary") {
        return Err(format!("unknown output '{output}' (rays, summary)"));
    }
    if backend == "gpu" {
        dev::prepare(precision)?; // open the device and compile the kernel outside the timing
    }
    // one batch system per wavelength
    let mut wls: Vec<f64> = vec![];
    for s in &srs {
        if !wls.contains(&s.ray.wavelength_um) {
            wls.push(s.ray.wavelength_um);
        }
    }
    let mut out: Vec<Option<BatchRay>> = vec![None; srs.len()];
    let mut reference: Vec<Option<BatchRay>> = vec![None; if check { srs.len() } else { 0 }];
    let mut ms = 0.0;
    let mut ms_ref = 0.0;
    for wl in &wls {
        let prep = sys.prepare(*wl);
        let b = BatchSystem::new(&prep)?;
        let idx: Vec<usize> = (0..srs.len()).filter(|i| srs[*i].ray.wavelength_um == *wl).collect();
        let rays: Vec<Ray> = idx.iter().map(|i| srs[*i].ray).collect();
        let t0 = pt_core::clock::Instant::now();
        let got = match backend {
            "gpu" => dev::trace(&b, &rays, precision)?,
            _ => pt_core::batch::trace_cpu(&b, &rays, precision),
        };
        ms += t0.elapsed().as_secs_f64() * 1e3;
        for (i, g) in idx.iter().zip(got) {
            out[*i] = Some(g);
        }
        if check {
            let t1 = pt_core::clock::Instant::now();
            let want = pt_core::batch::trace_cpu(&b, &rays, Precision::Dd);
            ms_ref += t1.elapsed().as_secs_f64() * 1e3;
            for (i, w) in idx.iter().zip(want) {
                reference[*i] = Some(w);
            }
        }
    }
    let out: Vec<BatchRay> = out.into_iter().map(|r| r.expect("every ray traced")).collect();

    // summary: fates, and the RMS spot of each field at each wavelength (x, y about the centroid)
    let mut counts = [0usize; 4];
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
        "counts": {"ok": counts[0], "missed": counts[1], "vignetted": counts[2], "absorbed": counts[3]},
        "spots": spots,
        "ms": ms,
        "rays_per_s": if ms > 0.0 { out.len() as f64 / (ms / 1e3) } else { 0.0 },
    });
    if backend == "gpu" {
        res["device"] = gpu_info();
    }
    if output == "rays" {
        let more = matches!(precision, Precision::Qf128 | Precision::Dd);
        res["rays"] = Value::Array(
            srs.iter()
                .zip(&out)
                .map(|(s, r)| {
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
                    o
                })
                .collect(),
        );
    }
    if check {
        let (mut dr, mut dk, mut dopl, mut differ, mut both) = (0.0f64, 0.0f64, 0.0f64, 0usize, 0usize);
        let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
        for (g, w) in out.iter().zip(reference.iter().flatten()) {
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
    }
    Ok(res)
}
