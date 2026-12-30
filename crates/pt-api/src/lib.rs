//! JSON-in / JSON-out API over `pt-core`, shared by the browser UI
//! (as WebAssembly) and the CLI (`pt api`). Every response uses plain arrays:
//! complex numbers are `[re, im]`, matrices are row-major nested arrays.

// House style, kept on purpose:
// * `!(x > 0.0)` and friends are how this code rejects NaN together with out-of-range values;
// * numerical kernels index several arrays with one loop variable;
// * the physics routines take the arguments the formulas take.
#![allow(clippy::neg_cmp_op_on_partial_ord, clippy::needless_range_loop, clippy::too_many_arguments, clippy::type_complexity)]
use pt_core::analysis::{self, Launch};

mod batch;
mod mem;
mod rayfile;
mod stream;
pub mod optimize;
pub mod coatdesign;
pub mod imagesim;
pub mod gauss;
pub mod pop;
pub mod nsc;
pub mod coatfield;
pub mod report;
pub mod colour;
pub mod eye;
pub mod luminaire;
pub mod illum;
pub mod cad;
pub mod global;
mod gsearch;
pub mod psf;
pub mod huygens;
pub mod zernike;
pub mod decompose;
pub mod nodal;
pub mod nulltest;
mod grating;
pub mod poincare;
pub mod birefringence;
pub mod split;
pub mod depolarize;
pub mod analyses;
pub mod zmx;
pub mod tolerance;
pub mod robustness;
pub mod classics;
pub mod pulse;
pub mod pcoh;
pub mod sensor;
pub mod stop;
pub mod tolcost;
pub mod stock;
pub mod riival;
pub mod parval;
pub mod assist;
pub mod polsynth;
pub mod measured;
pub mod lc;
pub mod polarimeter;
pub mod formbire;
pub mod thermal;
pub mod ghostfocus;
pub mod fields;
mod metrics;
pub mod physics;
pub mod opcheck;
pub mod validation;
use pt_core::material::Material;
use pt_core::math::*;
use pt_core::polarization as pol;
use pt_core::prt;
use pt_core::ray::*;
use pt_core::surface::{Aperture, Mode, Shape};
use pt_core::system::*;
use pt_core::thinfilm::coating::Coating;
use serde::Deserialize;
use serde_json::{json, Value};

fn v3(v: &V3) -> Value {
    json!([v.x, v.y, v.z])
}
fn cx(z: C) -> Value {
    json!([z.re, z.im])
}
fn cm2(m: &CM2) -> Value {
    json!([[cx(m[(0, 0)]), cx(m[(0, 1)])], [cx(m[(1, 0)]), cx(m[(1, 1)])]])
}
fn cm3(m: &CM3) -> Value {
    Value::Array((0..3).map(|i| Value::Array((0..3).map(|j| cx(m[(i, j)])).collect())).collect())
}
fn m3(m: &M3) -> Value {
    Value::Array((0..3).map(|i| json!([m[(i, 0)], m[(i, 1)], m[(i, 2)]])).collect())
}
fn m4(m: &pol::Mueller) -> Value {
    Value::Array((0..4).map(|i| json!([m[(i, 0)], m[(i, 1)], m[(i, 2)], m[(i, 3)]])).collect())
}

/// Pupil sample points `(x, y)` in the first-surface vertex plane.
pub fn pupil_points(pattern: &str, radius: f64, n: usize) -> Vec<(f64, f64)> {
    let n = n.max(1);
    let lin = |i: usize| if n == 1 { 0.0 } else { radius * (2.0 * i as f64 / (n - 1) as f64 - 1.0) };
    let mut pts = vec![];
    match pattern {
        "fan_x" => (0..n).for_each(|i| pts.push((lin(i), 0.0))),
        "cross" => {
            (0..n).for_each(|i| pts.push((0.0, lin(i))));
            (0..n).for_each(|i| pts.push((lin(i), 0.0)));
        }
        "grid" => {
            for iy in 0..n {
                for ix in 0..n {
                    let (x, y) = (lin(ix), lin(iy));
                    if x * x + y * y <= radius * radius * (1.0 + 1e-12) {
                        pts.push((x, y));
                    }
                }
            }
        }
        _ => (0..n).for_each(|i| pts.push((0.0, lin(i)))),
    }
    pts
}

/// Collimated bundle for field angles (degrees) through the pupil points.
pub fn bundle(pattern: &str, radius: f64, n: usize, field_deg: [f64; 2], wl: f64) -> Vec<(Ray, (f64, f64))> {
    let dir = V3::new(field_deg[0].to_radians().tan(), field_deg[1].to_radians().tan(), 1.0).normalize();
    let back = (3.0 * radius).max(20.0);
    pupil_points(pattern, radius, n).into_iter().map(|(x, y)| (Ray::new(V3::new(x, y, 0.0) - dir * back, dir, wl), (x, y))).collect()
}

use pt_core::prt::transverse_basis;

/// One ray for single-ray commands: `ray: {r, k}`, else the chief ray of the first
/// field through normalized pupil coordinates `pupil` (default [0, 0]), aimed at the stop if requested.
pub(crate) fn single_ray(t: &TraceReq, req: &Value, sys: &System) -> Result<Ray, String> {
    let wl = t.wl;
    let pupil: [f64; 2] = match req.get("pupil") {
        Some(v) => serde_json::from_value(v.clone()).map_err(|e| format!("pupil must be [px, py]: {e}"))?,
        None => [0.0, 0.0],
    };
    if let Some(rv) = req.get("ray") {
        let g = |k: &str| -> Result<V3, String> {
            let a: [f64; 3] = serde_json::from_value(rv[k].clone()).map_err(|e| format!("ray.{k}: {e}"))?;
            Ok(V3::new(a[0], a[1], a[2]))
        };
        return Ok(Ray::new(g("r")?, g("k")?, wl));
    }
    if t.kind() == "list" {
        return Err("give a ray ({r, k}) or use a collimated beam or a point source".into());
    }
    let launches = t.launches()?;
    let (launch, _) = launches.first().ok_or("no field to trace")?.clone();
    let radius = t.radius();
    Ok(match t.aim_stop()? {
        Some(s) => {
            let asys = analysis::aiming_system(sys, s);
            let ap = asys.prepare(wl);
            let ext = analysis::stop_extent(sys, s, radius);
            let ((x, y), _) = analysis::aim(&ap, &launch, (pupil[0] * ext.0, pupil[1] * ext.1), wl);
            launch.ray(x, y, wl)
        }
        None => launch.ray(pupil[0] * radius, pupil[1] * radius, wl),
    })
}

/// Optional input polarization: Jones vector `(a, b)` on the `(x′, y′)` basis.
fn input_state(req: &Value) -> Option<(C, C)> {
    let j = req.get("polarization")?.get("jones")?;
    let g = |i: usize, k: usize| j.get(i).and_then(|v| v.get(k)).and_then(|v| v.as_f64());
    let (a, b) = (c(g(0, 0)?, g(0, 1)?), c(g(1, 0)?, g(1, 1)?));
    if a.norm_sqr() + b.norm_sqr() == 0.0 {
        None
    } else {
        Some((a, b))
    }
}

/// Field after a hit for the given input state: `(E_out, throughput, e_x′, e_y′)`
/// with the output components on the exit transverse basis.
fn propagate_state(start_k: &V3, h: &RayHit, st: (C, C)) -> (CV3, f64, C, C) {
    let (x, y) = transverse_basis(start_k);
    let e_in = cv(&x) * st.0 + cv(&y) * st.1;
    let e = h.prt_cum * e_in;
    let p_in = st.0.norm_sqr() + st.1.norm_sqr();
    let p_out = e.iter().map(|z| z.norm_sqr()).sum::<f64>() * h.flux_factor_cum;
    let (xo, yo) = transverse_basis(&h.k_out);
    (e, p_out / p_in, cdot(&e, &cv(&xo)), cdot(&e, &cv(&yo)))
}

fn status(s: &RayStatus) -> Value {
    match s {
        RayStatus::Ok => json!({"status": "ok"}),
        RayStatus::Missed { surface } => json!({"status": "missed", "at": surface}),
        RayStatus::Vignetted { surface } => json!({"status": "vignetted", "at": surface}),
        RayStatus::Absorbed { surface } => json!({"status": "absorbed", "at": surface}),
        RayStatus::CoatingError { surface } => json!({"status": "coating_error", "at": surface}),
        RayStatus::Evanescent { surface } => json!({"status": "evanescent", "at": surface}),
        RayStatus::Unsupported { surface } => json!({"status": "unsupported", "at": surface}),
    }
}

#[derive(Deserialize, Clone)]
struct TraceReq {
    prescription: Prescription,
    /// Primary wavelength (µm).
    wl: f64,
    /// All wavelengths to trace (µm); defaults to `[wl]`.
    #[serde(default)]
    wavelengths: Vec<f64>,
    #[serde(default)]
    field: [f64; 2],
    #[serde(default)]
    beam_radius: f64,
    #[serde(default)]
    pattern: String,
    #[serde(default)]
    n: usize,
    #[serde(default)]
    source: Option<SourceSpec>,
    /// Aim at the stop on the GPU (df64), set by a request with `backend: "gpu"`.
    #[serde(skip)]
    aim_gpu: bool,
    /// Trace the pupil through the batch tracer (`backend`/`precision` of the pupil commands).
    #[serde(skip)]
    batch: Option<optimize::BatchMode>,
}

/// What aiming the rays of a request at the stop needs: the system up to the
/// stop, the launches, wavelengths and stop targets, and the cache key.
struct AimInputs {
    aim_sys: System,
    launches: Vec<Launch>,
    wls: Vec<f64>,
    targets: Vec<(f64, f64)>,
    /// What the targets are made from (pattern, count, stop half-extents): they follow from it exactly.
    targets_from: String,
}

impl AimInputs {
    /// Everything the aim depends on (exact: equal keys give equal aims), with the tracer's kind.
    fn key(&self, preps: &[pt_core::system::PreparedSystem], gpu: bool) -> String {
        format!("{}|{}|{:?}|{:?}|{:?}|{}", if gpu { "gpu df64" } else { "cpu" }, serde_json::to_string(&self.aim_sys).unwrap_or_default(),
            preps.iter().map(|p| (p.n_ambient, &p.n_after)).collect::<Vec<_>>(), self.launches, self.wls, self.targets_from)
    }
    fn problems<'p, 'a>(&'p self, preps: &'p [pt_core::system::PreparedSystem<'a>]) -> Vec<analysis::AimProblem<'p, 'a>> {
        let mut v = vec![];
        for launch in &self.launches {
            for (wi, wl) in self.wls.iter().enumerate() {
                v.push(analysis::AimProblem { prep: &preps[wi], launch: *launch, targets: &self.targets, wl: *wl });
            }
        }
        v
    }
}

/// Solve aiming problems: on the CPU (exactly `aim`'s steps, f64), or on the GPU in df64,
/// one launch per Newton round for every problem (falling back to the CPU).
fn solve_aims(problems: &[analysis::AimProblem], gpu: bool) -> Vec<Vec<((f64, f64), bool)>> {
    if gpu {
        if let Some(v) = batch::aim_problems_gpu(problems) {
            return v;
        }
    }
    analysis::aim_problems_cpu(problems)
}

/// Aim every request of `reqs` (each with its system) not yet in the aim cache, all together:
/// an optimizer's candidates share each GPU launch. Their `rays(sys, _, force_grid, n_override)` then find the aims in the cache.
fn prefetch_aims(reqs: &[(&TraceReq, &System)], force_grid: bool, n_override: Option<usize>) {
    let mut inputs = vec![];
    for (t, sys) in reqs {
        if let Ok(Some(inp)) = t.aim_inputs(sys, force_grid, n_override) {
            inputs.push((inp, t.aim_gpu));
        }
    }
    let preps: Vec<Vec<pt_core::system::PreparedSystem>> = inputs.iter().map(|(i, _)| i.wls.iter().map(|w| i.aim_sys.prepare(*w)).collect()).collect();
    let mut todo = vec![];
    let mut seen = std::collections::HashSet::new();
    for (k, (inp, gpu)) in inputs.iter().enumerate() {
        let key = inp.key(&preps[k], *gpu);
        if aim_cache_get(&key).is_none() && seen.insert(key.clone()) {
            todo.push((k, key, *gpu));
        }
    }
    for gpu in [true, false] {
        let mine: Vec<&(usize, String, bool)> = todo.iter().filter(|t| t.2 == gpu).collect();
        if mine.is_empty() {
            continue;
        }
        let probs: Vec<Vec<analysis::AimProblem>> = mine.iter().map(|(k, _, _)| inputs[*k].0.problems(&preps[*k])).collect();
        let flat: Vec<analysis::AimProblem> = probs.into_iter().flatten().collect();
        let mut solved = solve_aims(&flat, gpu).into_iter();
        for (k, key, _) in mine {
            let n = inputs[*k].0.launches.len() * inputs[*k].0.wls.len();
            aim_cache_put(key.clone(), std::sync::Arc::new(solved.by_ref().take(n).collect()));
        }
    }
}

/// Where rays come from.
///
/// * `collimated`: a beam at field angles `field` (deg) filling a pupil of
///   `radius` on the first vertex plane (`z = 0`), sampled by `pattern` × `n`.
/// * `point`: rays from `position` (global mm, `z < 0`) aimed at the same pupil
///   samples.
/// * `list`: explicit rays, each with `r`, `k`, optional `wl` (µm) and optional
///   `jones` (input state on the transverse basis of `k`).
#[derive(Deserialize, Default, Clone)]
struct SourceSpec {
    #[serde(default)]
    kind: String,
    #[serde(default)]
    field: Option<[f64; 2]>,
    #[serde(default)]
    position: Option<[f64; 3]>,
    #[serde(default)]
    radius: Option<f64>,
    #[serde(default)]
    pattern: Option<String>,
    #[serde(default)]
    n: Option<usize>,
    #[serde(default)]
    rays: Vec<RaySpec>,
    /// Several field angles (deg) for a collimated source; overrides `field`.
    #[serde(default)]
    fields: Vec<[f64; 2]>,
    /// Several object points for a point source; overrides `position`.
    #[serde(default)]
    points: Vec<[f64; 3]>,
    /// `first` (default): pupil samples fill a circle of `radius` on the plane
    /// z = 0. `stop`: rays are aimed so the samples fill the aperture stop.
    #[serde(default)]
    aim: String,
}

#[derive(Deserialize, Clone)]
struct RaySpec {
    r: [f64; 3],
    k: [f64; 3],
    #[serde(default)]
    wl: Option<f64>,
    #[serde(default)]
    jones: Option<[[f64; 2]; 2]>,
}

/// One ray to launch: the ray, its pupil coordinate (for maps), and its input
/// polarization state (`None` = unpolarized).
struct SrcRay {
    ray: Ray,
    pupil: (f64, f64),
    state: Option<(C, C)>,
    /// Index into the source's field list (0 for a ray list).
    field: usize,
    /// Whether aiming at the stop converged (`None` when not aiming).
    aimed: Option<bool>,
}

fn jones_state(j: &[[f64; 2]; 2]) -> Option<(C, C)> {
    let (a, b) = (c(j[0][0], j[0][1]), c(j[1][0], j[1][1]));
    if a.norm_sqr() + b.norm_sqr() == 0.0 { None } else { Some((a, b)) }
}

impl TraceReq {
    fn wavelengths(&self) -> Vec<f64> {
        let w: Vec<f64> = self.wavelengths.iter().cloned().filter(|w| w.is_finite() && *w > 0.0).collect();
        if w.is_empty() { vec![self.wl] } else { w }
    }
    fn kind(&self) -> &str {
        match self.source.as_ref().map(|s| s.kind.as_str()) {
            Some("") | None => "collimated",
            Some(k) => k,
        }
    }
    fn radius(&self) -> f64 {
        self.source.as_ref().and_then(|s| s.radius).unwrap_or(self.beam_radius)
    }
    /// The launches for each field (collimated angles or object points).
    fn launches(&self) -> Result<Vec<(Launch, Value)>, String> {
        let src = self.source.as_ref();
        match self.kind() {
            "point" => {
                let mut pts: Vec<[f64; 3]> = src.map(|s| s.points.clone()).unwrap_or_default();
                if pts.is_empty() {
                    pts.push(src.and_then(|s| s.position).ok_or("point source needs a position")?);
                }
                pts.iter()
                    .map(|p| {
                        if p[2] >= 0.0 {
                            Err("the point source must lie in front of the first vertex (z < 0)".to_string())
                        } else {
                            Ok((Launch::Point { p: V3::new(p[0], p[1], p[2]) }, json!(p)))
                        }
                    })
                    .collect()
            }
            "collimated" => {
                let mut fs: Vec<[f64; 2]> = src.map(|s| s.fields.clone()).unwrap_or_default();
                if fs.is_empty() {
                    fs.push(src.and_then(|s| s.field).unwrap_or(self.field));
                }
                let back = self.back_distance();
                Ok(fs.iter().map(|f| {
                    let dir = V3::new(f[0].to_radians().tan(), f[1].to_radians().tan(), 1.0).normalize();
                    (Launch::Collimated { dir, back }, json!(f))
                }).collect())
            }
            _ => Ok(vec![]),
        }
    }
    fn aim_stop(&self) -> Result<Option<usize>, String> {
        let wants = self.source.as_ref().map(|s| s.aim == "stop").unwrap_or(false);
        if !wants || self.kind() == "list" {
            return Ok(None);
        }
        match self.prescription.stop {
            Some(i) if i < self.prescription.rows.len() => Ok(Some(i)),
            _ => Err("rays are set to aim at the aperture stop, but no surface is marked as the stop".into()),
        }
    }
    fn back_distance(&self) -> f64 {
        match self.prescription.stop.filter(|_| self.source.as_ref().map(|s| s.aim == "stop").unwrap_or(false)) {
            Some(stop) => {
                let sys = self.prescription.build();
                let (ax, ay) = analysis::stop_extent(&sys, stop, self.radius());
                (3.0 * ax.max(ay)).max(20.0)
            }
            None => (3.0 * self.radius()).max(20.0),
        }
    }
    /// The rays to launch, field by field, then wavelength, then pupil sample.
    /// `force_grid` replaces the pupil pattern by a square grid (pupil maps,
    /// spots, ghost searches); `n_override` replaces the sample count.
    fn rays(&self, sys: &System, state: Option<(C, C)>, force_grid: bool, n_override: Option<usize>) -> Result<Vec<SrcRay>, String> {
        let src = self.source.as_ref();
        let radius = self.radius();
        let pattern = if force_grid { "grid".to_string() } else { src.and_then(|s| s.pattern.clone()).unwrap_or_else(|| self.pattern.clone()) };
        let n = n_override.or_else(|| src.and_then(|s| s.n)).unwrap_or(self.n);
        let mut out = vec![];
        if self.kind() == "list" {
            for r in &src.unwrap().rays {
                let k = V3::new(r.k[0], r.k[1], r.k[2]);
                if k.norm() == 0.0 {
                    return Err("a ray in the list has a zero direction vector".into());
                }
                let st = match &r.jones { Some(j) => jones_state(j), None => state };
                let wl = r.wl.filter(|w| *w > 0.0).unwrap_or(self.wl);
                out.push(SrcRay { ray: Ray::new(V3::new(r.r[0], r.r[1], r.r[2]), k, wl), pupil: (r.r[0], r.r[1]), state: st, field: 0, aimed: None });
            }
            return Ok(out);
        }
        if !matches!(self.kind(), "point" | "collimated") {
            return Err(format!("unknown source kind '{}'", self.kind()));
        }
        let launches = self.launches()?;
        match self.aim_stop()? {
            None => {
                for (fi, (launch, _)) in launches.iter().enumerate() {
                    for wl in self.wavelengths() {
                        for (x, y) in pupil_points(&pattern, radius, n) {
                            out.push(SrcRay { ray: launch.ray(x, y, wl), pupil: (x, y), state, field: fi, aimed: None });
                        }
                    }
                }
            }
            Some(_) => {
                let inp = self.aim_inputs(sys, force_grid, n_override)?.ok_or("no stop to aim at")?;
                let preps: Vec<_> = inp.wls.iter().map(|w| inp.aim_sys.prepare(*w)).collect();
                // the aim depends only on the system up to the stop, its indices, the launches and the targets
                // (an optimizer's candidates that change something after the stop share it)
                let key = inp.key(&preps, self.aim_gpu);
                let aimed = match aim_cache_get(&key) {
                    Some(a) => a,
                    None => {
                        // every target of every field and wavelength at once (the same steps as aiming one by one)
                        let all = std::sync::Arc::new(solve_aims(&inp.problems(&preps), self.aim_gpu));
                        aim_cache_put(key, all.clone());
                        all
                    }
                };
                let (wls, targets) = (&inp.wls, &inp.targets);
                // field, then wavelength, then target (across the CPU's threads: many rays)
                let groups: Vec<(usize, usize)> = (0..launches.len()).flat_map(|fi| (0..wls.len()).map(move |wi| (fi, wi))).take(aimed.len()).collect();
                let rays = pt_core::par::map(&groups, |&(fi, wi)| {
                    let (launch, wl) = (&launches[fi].0, wls[wi]);
                    targets.iter().zip(&aimed[fi * wls.len() + wi]).map(|(target, ((x, y), ok))| SrcRay { ray: launch.ray(*x, *y, wl), pupil: *target, state, field: fi, aimed: Some(*ok) }).collect::<Vec<_>>()
                });
                out = rays.into_iter().flatten().collect();
            }
        }
        Ok(out)
    }
    /// What aiming this request's rays at the stop needs (`None` without aiming).
    fn aim_inputs(&self, sys: &System, force_grid: bool, n_override: Option<usize>) -> Result<Option<AimInputs>, String> {
        if self.kind() == "list" || !matches!(self.kind(), "point" | "collimated") {
            return Ok(None);
        }
        let Some(stop) = self.aim_stop()? else { return Ok(None) };
        let src = self.source.as_ref();
        let pattern = if force_grid { "grid".to_string() } else { src.and_then(|s| s.pattern.clone()).unwrap_or_else(|| self.pattern.clone()) };
        let n = n_override.or_else(|| src.and_then(|s| s.n)).unwrap_or(self.n);
        let (ax, ay) = analysis::stop_extent(sys, stop, self.radius());
        Ok(Some(AimInputs {
            aim_sys: analysis::aiming_system(sys, stop),
            launches: self.launches()?.into_iter().map(|l| l.0).collect(),
            wls: self.wavelengths(),
            targets: pupil_points(&pattern, 1.0, n).into_iter().map(|(px, py)| (px * ax, py * ay)).collect(),
            targets_from: format!("{pattern:?} {n} {ax:?} {ay:?}"),
        }))
    }
    /// The chief ray of field `fi` at wavelength `wl`: aimed at the stop center,
    /// or through the center of the first vertex plane when not aiming.
    fn chief(&self, sys: &System, fi: usize, wl: f64) -> Result<Option<Ray>, String> {
        let launches = self.launches()?;
        let Some((launch, _)) = launches.get(fi) else { return Ok(None) };
        Ok(Some(match self.aim_stop()? {
            None => launch.ray(0.0, 0.0, wl),
            Some(stop) => {
                let aim_sys = analysis::aiming_system(sys, stop);
                let ((x, y), _) = analysis::aim(&aim_sys.prepare(wl), launch, (0.0, 0.0), wl);
                launch.ray(x, y, wl)
            }
        }))
    }
}

/// Aimed launch points per (launch, wavelength) group, as `TraceReq::rays` computes them.
type Aimed = std::sync::Arc<Vec<Vec<((f64, f64), bool)>>>;

/// The last few aims, by everything they depend on (exact: a hit returns what aiming again would).
fn aim_cache() -> &'static std::sync::Mutex<std::collections::VecDeque<(String, Aimed)>> {
    static C: std::sync::OnceLock<std::sync::Mutex<std::collections::VecDeque<(String, Aimed)>>> = std::sync::OnceLock::new();
    C.get_or_init(Default::default)
}

fn aim_cache_get(key: &str) -> Option<Aimed> {
    let c = aim_cache().lock().unwrap_or_else(|e| e.into_inner());
    c.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone())
}

fn aim_cache_put(key: String, v: Aimed) {
    let mut c = aim_cache().lock().unwrap_or_else(|e| e.into_inner());
    // an optimizer's Jacobian puts one entry per candidate
    if c.len() >= 256 {
        c.pop_front();
    }
    c.push_back((key, v));
}

/// Prepared systems per wavelength (linear lookup; few wavelengths).
struct PrepCache<'a> {
    sys: &'a System,
    items: Vec<(f64, pt_core::system::PreparedSystem<'a>)>,
}
impl<'a> PrepCache<'a> {
    fn new(sys: &'a System) -> Self {
        PrepCache { sys, items: vec![] }
    }
    fn get(&mut self, wl: f64) -> &pt_core::system::PreparedSystem<'a> {
        let i = match self.items.iter().position(|(w, _)| *w == wl) {
            Some(i) => i,
            None => {
                self.items.push((wl, self.sys.prepare(wl)));
                self.items.len() - 1
            }
        };
        &self.items[i].1
    }
    /// Prepare every wavelength of `rays` (so tracing can share the cache read-only).
    fn fill(&mut self, wls: impl IntoIterator<Item = f64>) {
        for w in wls {
            self.get(w);
        }
    }
    fn find(&self, wl: f64) -> &pt_core::system::PreparedSystem<'a> {
        &self.items.iter().find(|(w, _)| *w == wl).expect("wavelength not prepared").1
    }
    /// Trace rays (in parallel when worth it, see pt_core::par), results in order.
    fn trace_many(&mut self, rays: &[Ray], geo: bool) -> Vec<pt_core::ray::RayPath> {
        self.fill(rays.iter().map(|r| r.wavelength_um));
        let me = &*self;
        pt_core::par::map(rays, |r| me.find(r.wavelength_um).trace_opt(r, geo))
    }
}

fn state_json(st: Option<(C, C)>) -> Value {
    match st {
        Some((a, b)) => json!([cx(a), cx(b)]),
        None => Value::Null,
    }
}

/// Where rays land on the image surface `ls` through the batch tracer: local position
/// (taken relative to the vertex before rounding to f64), global direction and the index
/// after the image; None for a ray stopped on the way.
fn batch_ends(mode: optimize::BatchMode, sys: &System, rays: &[Ray], ls: &pt_core::surface::Surface) -> Result<Vec<Option<(V3, V3, f64)>>, String> {
    let mut wls: Vec<f64> = vec![];
    for r in rays {
        if !wls.contains(&r.wavelength_um) {
            wls.push(r.wavelength_um);
        }
    }
    let bs = wls.iter().map(|wl| pt_core::batch::BatchSystem::new(&sys.prepare(*wl))).collect::<Result<Vec<_>, _>>()?;
    let groups: Vec<(Vec<usize>, Vec<Ray>)> = wls.iter().map(|wl| {
        let idx: Vec<usize> = (0..rays.len()).filter(|i| rays[*i].wavelength_um == *wl).collect();
        let rs = idx.iter().map(|i| rays[*i]).collect();
        (idx, rs)
    }).collect();
    let jobs: Vec<(&pt_core::batch::BatchSystem, &[Ray])> = bs.iter().zip(&groups).map(|(b, g)| (b, g.1.as_slice())).collect();
    let rt = ls.rotation.transpose();
    let n_img: Vec<f64> = bs.iter().map(|b| b.surfaces.last().map(|s| s.n_out).unwrap_or(1.0)).collect();
    // each ray straight to where it lands (local frame), its direction and the index there
    let traced = batch::trace_jobs_map(mode.gpu, mode.precision, &jobs, false, |j, _, r, _| {
        (r.stop == pt_core::batch::Stop::Ok).then(|| {
            let d = V3::new((r.r[0].0 - ls.origin.x) + r.r[0].1, (r.r[1].0 - ls.origin.y) + r.r[1].1, (r.r[2].0 - ls.origin.z) + r.r[2].1);
            (rt * d, V3::new(r.k[0].0 + r.k[0].1, r.k[1].0 + r.k[1].1, r.k[2].0 + r.k[2].1), n_img[j])
        })
    })?;
    let mut out = vec![None; rays.len()];
    for ((idx, _), got) in groups.iter().zip(traced) {
        for (i, r) in idx.iter().zip(got) {
            out[*i] = r;
        }
    }
    Ok(out)
}

/// The optional `surface` of a request (a prescription row), or None for the image.
fn surface_arg(req: &Value, sys: &System) -> Result<Option<usize>, String> {
    match req.get("surface") {
        None | Some(Value::Null) => Ok(None),
        Some(v) => {
            let k = v.as_u64().filter(|k| (*k as usize) < sys.surfaces.len()).ok_or_else(|| format!("surface {v} out of range"))? as usize;
            if sys.surfaces[k].nonseq {
                return Err(format!("surface {k} is non-sequential"));
            }
            Ok(Some(k))
        }
    }
}

/// Index of the hit on surface `ks` (None: the last hit of a ray that got through).
fn hit_at(p: &RayPath, ks: Option<usize>) -> Option<usize> {
    match ks {
        None => if p.ok() && !p.hits.is_empty() { Some(p.hits.len() - 1) } else { None },
        Some(k) => p.hits.iter().position(|h| h.surface == k),
    }
}

/// The path up to and including hit `i`, as if it ended there.
fn cut_path(p: &RayPath, i: usize) -> RayPath {
    let h = &p.hits[i];
    RayPath { start: p.start, hits: p.hits[..=i].to_vec(), status: RayStatus::Ok, end: Ray { r: h.r, k: h.k_out, wavelength_um: p.start.wavelength_um } }
}

fn geometric(req: &Value) -> bool {
    req.get("track").and_then(|t| t.get("polarization")).and_then(|v| v.as_bool()) == Some(false)
}

fn cum_retardance(first: &RayHit, h: &RayHit) -> f64 {
    let m = cm(&h.q_cum.transpose()) * h.prt_cum;
    pol::retardance(&prt::jones_from_prt(&m, &first.basis_in, &first.basis_in))
}

fn layout(p: &Prescription, wl: f64) -> Value {
    let sys = p.build();
    let mut max_sd: f64 = 1.0;
    for s in &sys.surfaces {
        if let Some((ax, ay)) = s.aperture.extent() {
            max_sd = max_sd.max(ax).max(ay);
        }
    }
    let mut out = vec![];
    for s in &sys.surfaces {
        let (sx, sy) = match (&s.aperture, &s.shape) {
            (a, _) if a.extent().is_some() => a.extent().unwrap(),
            (_, Shape::Mesh { mesh: Some(m), .. }) => {
                let (lo, hi) = m.bounds();
                (lo.x.abs().max(hi.x.abs()), lo.y.abs().max(hi.y.abs()))
            }
            _ => (max_sd, max_sd),
        };
        let sag = |x: f64, y: f64| -> Option<V3> {
            let (_, pl, _) = s.intersect_local(&V3::new(x, y, -1.0e3), &V3::z())?;
            Some(s.origin + s.rotation * pl)
        };
        let m = 24;
        let prof = |along_x: bool| -> Vec<Value> {
            (0..=m)
                .filter_map(|i| {
                    let f = 2.0 * i as f64 / m as f64 - 1.0;
                    if along_x { sag(sx * f, 0.0) } else { sag(0.0, sy * f) }.map(|p| v3(&p))
                })
                .collect()
        };
        let outline = match s.aperture {
            Aperture::None => Aperture::Elliptical { half_x: sx, half_y: sy }.outline(max_sd),
            a => a.outline(max_sd),
        };
        let rim: Vec<Value> = outline.iter().filter_map(|(x, y)| sag(*x, *y).map(|p| v3(&p))).collect();
        out.push(json!({
            "name": s.name, "origin": v3(&s.origin), "semi_diameter": sx.max(sy), "sd_x": sx, "sd_y": sy,
            "mirror": s.mode == Mode::Reflect,
            "n_after": s.material_after.index(wl).re,
            "profile_y": prof(false), "profile_x": prof(true), "rim": rim,
        }));
    }
    json!({"surfaces": out, "n_ambient": sys.ambient.index(wl).re})
}

fn hit_json(sys: &System, first: &RayHit, h: &RayHit, start_k: &V3, st: Option<(C, C)>) -> Value {
    let mut o = json!({
        "surface": h.surface, "name": sys.surfaces[h.surface].name,
        "interaction": match h.interaction { Interaction::Refract => "refract", Interaction::Reflect => "reflect", Interaction::Tir => "tir" },
        "r": v3(&h.r), "normal": v3(&h.normal), "k_in": v3(&h.k_in), "k_out": v3(&h.k_out),
        "n_in": cx(h.n_in), "n_out": cx(h.n_out),
        "aoi_deg": h.aoi.to_degrees(), "aoe_deg": h.aoe.to_degrees(),
        "s_in": v3(&h.basis_in.s), "p_in": v3(&h.basis_in.p), "s_out": v3(&h.basis_out.s), "p_out": v3(&h.basis_out.p),
        "jones": cm2(&h.jones), "prt": cm3(&h.prt), "prt_cum": cm3(&h.prt_cum),
        "q": m3(&h.q), "q_cum": m3(&h.q_cum),
        "jones_cum": cm2(&h.jones_cum), "mueller": m4(&h.mueller()), "mueller_cum": m4(&h.mueller_cum()),
        "flux_factor": h.flux_factor, "flux_factor_cum": h.flux_factor_cum,
        "path": h.path, "opl": h.opl, "opl_cum": h.opl_cum,
        "diattenuation_cum": pol::diattenuation(&h.jones_cum),
        "retardance_cum_deg": cum_retardance(first, h).to_degrees(),
        "transmission_cum": pol::mean_intensity(&h.jones_cum) * h.flux_factor_cum,
    });
    if let Some(st) = st {
        let (e, t, ex, ey) = propagate_state(start_k, h, st);
        let (psi, chi) = pol::ellipse(ex, ey);
        o["e_out"] = json!([cx(e.x), cx(e.y), cx(e.z)]);
        o["throughput"] = json!(t);
        o["psi_deg"] = json!(psi.to_degrees());
        o["chi_deg"] = json!(chi.to_degrees());
    }
    o
}

/// Depolarization summary of a traced path for `inspect` (None without depolarizers).
fn depol_summary(sys: &System, path: &RayPath, req: &Value) -> Result<Option<Value>, String> {
    let Some((dh, cs)) = depolarize::chains(sys, path)? else { return Ok(None) };
    let k0 = path.start.k.normalize();
    let ko = path.hits.last().map(|h| h.k_out).unwrap_or(k0);
    let mt = pt_core::depol::mueller_total(&cs, &k0, &ko);
    let si = depolarize::input_stokes(req)?;
    let so: [f64; 4] = std::array::from_fn(|i| (0..4).map(|k| mt[(i, k)] * si[k]).sum());
    let p = (so[1] * so[1] + so[2] * so[2] + so[3] * so[3]).sqrt();
    Ok(Some(json!({
        "surfaces": dh.iter().map(|(hi, _, d)| json!({"hit": hi, "surface": path.hits[*hi].surface, "rank": d.components.len(), "eigenvalues": d.eigenvalues, "filtered": d.filtered})).collect::<Vec<_>>(),
        "n_components": cs.len(), "mueller_total": m4(&mt), "depolarization_index": psf::depol_index(&mt),
        "stokes_in": si, "stokes_out": so, "dop_out": if so[0] > 0.0 { p / so[0] } else { f64::NAN },
    })))
}

/// Handle one request. Errors are returned as `{"error": "..."}`.
///
/// A panic inside the engine (a bug) is caught and reported the same way, so one bad request cannot take down a
/// long-running `pt api` process, the Python module or the WebAssembly instance.
pub fn call(request: &str) -> String {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handle(request))) {
        Ok(Ok(v)) => v.to_string(),
        Ok(Err(e)) => json!({ "error": e }).to_string(),
        Err(p) => {
            let msg = p.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| p.downcast_ref::<String>().cloned()).unwrap_or_else(|| "unknown panic".into());
            let cmd = serde_json::from_str::<Value>(request).ok().and_then(|v| v["cmd"].as_str().map(String::from)).unwrap_or_default();
            json!({ "error": format!("internal error in '{cmd}': {msg} (this is a bug in the engine; please report the request)"), "internal": true }).to_string()
        }
    }
}

/// Handle one request given as JSON (used by custom optimization operands).
pub(crate) fn run_value(req: &Value) -> Result<Value, String> {
    handle(&req.to_string())
}

/// Wavelengths (µm) a request will trace at: `wl`, `wls`, `wavelengths` and the
/// `wavelengths` of its source(s) (numbers or `[µm, weight]` pairs).
fn request_wavelengths(req: &Value) -> Vec<f64> {
    let mut out = vec![];
    let mut take = |v: &Value| {
        if let Some(x) = v.as_f64() {
            out.push(x);
        } else if let Some(a) = v.as_array() {
            for e in a {
                if let Some(x) = e.as_f64() { out.push(x); } else if let Some(x) = e.get(0).and_then(|x| x.as_f64()) { out.push(x); }
            }
        }
    };
    take(&req["wl"]);
    take(&req["wls"]);
    take(&req["wavelengths"]);
    take(&req["source"]["wavelengths"]);
    if let Some(a) = req["sources"].as_array() {
        for s in a { take(&s["wavelengths"]); }
    }
    out
}

/// Refuse a request whose prescription (or, for `compare`, either prescription) does not have the shape of a
/// [`Prescription`]. Many commands edit the prescription as JSON before they deserialize it; checking it first
/// turns a malformed row into a clear error instead of a panic in that editing code.
/// Most layers a coating may expand to (a `Repeat` of a `Repeat` can ask for billions).
pub(crate) const MAX_COATING_LAYERS: u64 = 100_000;

/// Layers a coating's items expand to, saturating instead of overflowing.
fn coating_layers(items: &[pt_core::thinfilm::coating::StackItem]) -> u64 {
    use pt_core::thinfilm::coating::StackItem;
    items.iter().fold(0u64, |n, it| {
        n.saturating_add(match it {
            StackItem::Layer(_) => 1,
            StackItem::Repeat { times, items } => (*times as u64).saturating_mul(coating_layers(items)),
        })
    })
}

fn check_coating_size(where_: &str, c: &Coating) -> Result<(), String> {
    let n = coating_layers(&c.items);
    if n > MAX_COATING_LAYERS {
        return Err(format!("{where_}: the coating expands to {n} layers; the most is {MAX_COATING_LAYERS}"));
    }
    Ok(())
}

fn check_shape(cmd: &str, req: &Value) -> Result<(), String> {
    if matches!(cmd, "coating_scan" | "coating_field" | "coating_optimize" | "coating_colour") {
        if let Ok(c) = serde_json::from_value::<Coating>(req["coating"].clone()) {
            check_coating_size("coating", &c)?;
        }
    }
    let keys: &[&str] = if cmd == "compare" { &["prescription", "a", "b"] } else { &["prescription"] };
    for k in keys {
        if let Some(p) = req.get(*k).filter(|p| !p.is_null()) {
            let pr = serde_json::from_value::<Prescription>(p.clone()).map_err(|e| format!("bad {cmd} request: {k}: {e}"))?;
            // the tracers turn a grating that cannot be resolved into dropped rays; refuse it up front instead
            // (the JavaScript engine stops with the same message)
            if pr.rows.iter().any(|r| r.grating.as_ref().is_some_and(|g| !(g.period_um > 0.0))) {
                return Err("grating period must be positive".into());
            }
            for (i, r) in pr.rows.iter().enumerate() {
                check_coating_size(&format!("row {}", i + 1), &r.coating)?;
            }
        }
    }
    Ok(())
}

/// A dispersion formula evaluated outside the range it was fitted for can give
/// n² < 0 (no real index): refuse such a request with a clear message instead
/// of tracing NaN through every ray.
fn check_indices(req: &Value) -> Result<(), String> {
    let p = &req["prescription"];
    if !p.is_object() {
        return Ok(());
    }
    let wls = request_wavelengths(req);
    if wls.is_empty() {
        return Ok(());
    }
    let mut mats: Vec<(String, &Value)> = vec![("the ambient medium".into(), &p["ambient"])];
    if let Some(rows) = p["rows"].as_array() {
        for (i, r) in rows.iter().enumerate() {
            mats.push((format!("row {}", i + 1), &r["material"]));
            if let Some(ix) = r["crystal"]["indices"].as_array() {
                for m in ix { mats.push((format!("row {} (crystal)", i + 1), m)); }
            }
        }
    }
    for (place, mv) in mats {
        if mv.is_null() {
            continue;
        }
        let m: Material = match serde_json::from_value(mv.clone()) { Ok(m) => m, Err(_) => continue };
        if let Material::RiiDb { page, .. } = &m {
            pt_core::riidb::page_data(page).map_err(|e| format!("{place}: {e}"))?;
            if let Some((_, _, pg)) = pt_core::riidb::find(page) {
                if !pt_core::riidb::file_has_n(&pt_core::riidb::index().files[pg.file]) {
                    return Err(format!("{place}: refractiveindex.info page {page} gives only the extinction coefficient k, not the refractive index n; pick another page of the same material for n"));
                }
            }
        }
        for &wl in &wls {
            if !(wl > 0.0) {
                continue;
            }
            let n = m.index(wl);
            if n.re.is_finite() && n.im.is_finite() && n.re <= 0.0 {
                let name = mv["Catalog"]["name"].as_str().or(mv["RiiDb"]["page"].as_str()).unwrap_or("its material");
                return Err(format!("{place}: {name} has n = {:.4} ≤ 0 at {wl} µm (negative-index data, or a formula used beyond its fit); refraction needs n > 0", n.re));
            }
            if !(n.re.is_finite() && n.im.is_finite() && n.re > 0.0) {
                let name = mv["Catalog"]["name"].as_str().or(mv["RiiDb"]["page"].as_str()).map(|s| s.to_string()).unwrap_or_else(|| "its material".into());
                return Err(format!("{place}: {name} has no real refractive index at {wl} µm (its dispersion formula is outside the range it was fitted for)"));
            }
        }
    }
    Ok(())
}

/// Warnings for database materials used outside the wavelength range of their data.
fn range_warnings(req: &Value) -> Vec<String> {
    let p = &req["prescription"];
    let mut out = vec![];
    if !p.is_object() {
        return out;
    }
    let wls = request_wavelengths(req);
    let mut seen = std::collections::HashSet::new();
    let mut mats: Vec<&Value> = vec![&p["ambient"]];
    if let Some(rows) = p["rows"].as_array() {
        for r in rows {
            mats.push(&r["material"]);
        }
    }
    for mv in mats {
        let Some(page) = mv["RiiDb"]["page"].as_str() else { continue };
        let (a, b) = pt_core::riidb::page_range(page).unwrap_or((0.0, f64::INFINITY));
        let m = Material::rii_db(page);
        for &wl in &wls {
            if !(wl > 0.0) || !seen.insert((page.to_string(), wl.to_bits())) {
                continue;
            }
            if wl < a * (1.0 - 1e-12) || wl > b * (1.0 + 1e-12) {
                out.push(format!("{page}: {wl} µm is outside its data range {a}–{b} µm (tables are held at their end values, formulas extrapolated)"));
            }
            let k = m.index(wl).im;
            if k < 0.0 {
                out.push(format!("{page}: the published k is {k:.3e} < 0 at {wl} µm (measurement noise near zero absorption); used as published, which is a small gain"));
            }
        }
    }
    out
}

thread_local! {
    static DEPTH: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// The request's `parallel` (`"auto"` default, `"on"`/`true`, `"off"`/`false`) and `threads`.
fn parallel_setting(req: &Value) -> (pt_core::par::Mode, usize) {
    use pt_core::par::Mode;
    let m = match &req["parallel"] {
        Value::Bool(true) => Mode::On,
        Value::Bool(false) => Mode::Off,
        Value::String(s) if s == "on" => Mode::On,
        Value::String(s) if s == "off" => Mode::Off,
        _ => Mode::Auto,
    };
    (m, req["threads"].as_u64().unwrap_or(0) as usize)
}

fn handle(request: &str) -> Result<Value, String> {
    let req: Value = serde_json::from_str(request).map_err(|e| format!("bad request: {e}"))?;
    // the top-level request (not one issued internally, nor one on a worker thread) sets the parallel mode
    let top = rayon::current_thread_index().is_none() && DEPTH.with(|d| d.get()) == 0;
    let t0 = pt_core::clock::Instant::now();
    if top {
        let (m, th) = parallel_setting(&req);
        pt_core::par::set_mode(m, th);
        pt_core::par::reset_stats();
    }
    // restore the nesting depth even if the request panics (call() catches the panic and the thread lives on)
    struct Depth;
    impl Drop for Depth {
        fn drop(&mut self) {
            DEPTH.with(|d| d.set(d.get().saturating_sub(1)));
        }
    }
    DEPTH.with(|d| d.set(d.get() + 1));
    let guard = Depth;
    let res = handle_req(&req);
    drop(guard);
    let mut out = res?;
    if top && req.get("parallel").is_some() {
        let st = pt_core::par::stats();
        let (m, _) = parallel_setting(&req);
        if let Some(o) = out.as_object_mut() {
            o.insert("parallel".into(), json!({
                "engine": "rust", "mode": match m { pt_core::par::Mode::On => "on", pt_core::par::Mode::Off => "off", _ => "auto" },
                "threads": pt_core::par::threads(), "available": pt_core::par::available(),
                "loops_parallel": st.loops_parallel, "loops_serial": st.loops_serial, "items_parallel": st.items_parallel, "items_serial": st.items_serial,
                "predicted_serial_ms": st.predicted_serial_ns / 1e6, "predicted_parallel_ms": st.predicted_parallel_ns / 1e6,
                "startup_us": if pt_core::par::available() > 1 { json!(pt_core::par::startup_ns() / 1e3) } else { Value::Null },
                "elapsed_ms": t0.elapsed().as_secs_f64() * 1e3,
            }));
        }
    }
    let mut w = range_warnings(&req);
    if top {
        w.extend(fields::warnings(&req));
    }
    if !w.is_empty() {
        if let Some(o) = out.as_object_mut() {
            let mut all: Vec<Value> = match o.get("warnings") {
                Some(Value::Array(a)) => a.clone(),
                Some(Value::String(s)) => vec![json!(s)],
                _ => vec![],
            };
            for x in w {
                if !all.iter().any(|v| v.as_str() == Some(x.as_str())) {
                    all.push(json!(x));
                }
            }
            o.insert("warnings".into(), json!(all));
        }
    }
    Ok(out)
}

/// Row arrays: a row with `array` {nx, ny, pitch: [px, py], rows} stands for `rows` consecutive rows (default 1,
/// itself first) repeated on an nx × ny grid centered on their own position: each copy is offset by
/// ((i − (nx−1)/2)·px, (j − (ny−1)/2)·py) along global x, y (added to `global.origin`, or else to `decenter`).
/// Copies follow i fastest, then j; names get " [i,j]". Row references (`front_medium_of`, `back_medium_of`,
/// `stop`) are renumbered, a reference inside a group to the same copy. Applied to a request's `prescription`
/// before anything else; `expand_arrays` returns the result.
pub(crate) fn expand_arrays(p: &Value) -> Result<Option<(Value, Vec<usize>)>, String> {
    let Some(rows) = p["rows"].as_array() else { return Ok(None) };
    if !rows.iter().any(|r| r.get("array").is_some_and(|a| !a.is_null())) {
        return Ok(None);
    }
    let n = rows.len();
    // groups: (start, len, nx, ny, px, py)
    let mut groups: Vec<(usize, usize, usize, usize, f64, f64)> = vec![];
    let mut i = 0;
    while i < n {
        let a = &rows[i]["array"];
        if a.is_null() {
            i += 1;
            continue;
        }
        if !a.is_object() {
            return Err(format!("row {}: array must be an object {{nx, ny, pitch, rows}}", i + 1));
        }
        let cnt = |k: &str| -> Result<usize, String> {
            match &a[k] {
                Value::Null => Ok(1),
                v => v.as_u64().filter(|x| *x >= 1).map(|x| x as usize).ok_or(format!("row {}: array.{k} must be a whole number ≥ 1", i + 1)),
            }
        };
        let (nx, ny, k) = (cnt("nx")?, cnt("ny")?, cnt("rows")?);
        let pitch = |j: usize| a["pitch"].get(j).and_then(|v| v.as_f64());
        let (px, py) = (pitch(0).unwrap_or(0.0), pitch(1).unwrap_or(0.0));
        if (nx > 1 && pitch(0).is_none()) || (ny > 1 && pitch(1).is_none()) {
            return Err(format!("row {}: array.pitch [px, py] (mm) is required", i + 1));
        }
        if i + k > n {
            return Err(format!("row {}: array.rows {k} runs past the last row", i + 1));
        }
        if let Some(j) = (i + 1..i + k).find(|&j| !rows[j]["array"].is_null()) {
            return Err(format!("row {}: an array inside the array of row {}", j + 1, i + 1));
        }
        groups.push((i, k, nx, ny, px, py));
        i += k;
    }
    let total: usize = n + groups.iter().map(|g| g.1 * (g.2 * g.3 - 1)).sum::<usize>();
    if total > 200_000 {
        return Err(format!("the arrays expand to {total} rows; at most 200 000"));
    }
    let mut first = vec![0usize; n];
    let mut cur = 0;
    let mut gi = 0;
    let mut i = 0;
    while i < n {
        if gi < groups.len() && groups[gi].0 == i {
            let (s0, k, nx, ny, ..) = groups[gi];
            for j in 0..k {
                first[s0 + j] = cur + j;
            }
            cur += k * nx * ny;
            i += k;
            gi += 1;
        } else {
            first[i] = cur;
            cur += 1;
            i += 1;
        }
    }
    let remap = |r: &mut Value, group: Option<(usize, usize, usize)>| {
        for key in ["front_medium_of", "back_medium_of"] {
            if let Some(j) = r[key].as_u64().map(|x| x as usize).filter(|j| *j < n) {
                let nj = match group {
                    Some((s0, k, base)) if j >= s0 && j < s0 + k => base + (j - s0),
                    _ => first[j],
                };
                r[key] = json!(nj);
            }
        }
    };
    let mut out: Vec<Value> = Vec::with_capacity(total);
    let mut gi = 0;
    let mut i = 0;
    while i < n {
        if gi < groups.len() && groups[gi].0 == i {
            let (s0, k, nx, ny, px, py) = groups[gi];
            for cj in 0..ny {
                for ci in 0..nx {
                    let c = cj * nx + ci;
                    let base = first[s0] + c * k;
                    let (dx, dy) = ((ci as f64 - (nx as f64 - 1.0) / 2.0) * px, (cj as f64 - (ny as f64 - 1.0) / 2.0) * py);
                    for j in 0..k {
                        let mut r = rows[s0 + j].clone();
                        if let Some(o) = r.as_object_mut() {
                            o.remove("array");
                        }
                        if r["global"].is_object() {
                            let g = &mut r["global"]["origin"];
                            let (x, y, z) = (g[0].as_f64().unwrap_or(0.0), g[1].as_f64().unwrap_or(0.0), g[2].as_f64().unwrap_or(0.0));
                            *g = json!([x + dx, y + dy, z]);
                        } else {
                            let d = &r["decenter"];
                            let (x, y) = (d[0].as_f64().unwrap_or(0.0), d[1].as_f64().unwrap_or(0.0));
                            r["decenter"] = json!([x + dx, y + dy]);
                        }
                        let nm = r["name"].as_str().unwrap_or("").to_string();
                        r["name"] = json!(format!("{nm} [{ci},{cj}]"));
                        remap(&mut r, Some((s0, k, base)));
                        out.push(r);
                    }
                }
            }
            i += k;
            gi += 1;
        } else {
            let mut r = rows[i].clone();
            remap(&mut r, None);
            out.push(r);
            i += 1;
        }
    }
    let mut q = p.clone();
    q["rows"] = Value::Array(out);
    if let Some(st) = p["stop"].as_u64().map(|x| x as usize).filter(|x| *x < n) {
        q["stop"] = json!(first[st]);
    }
    Ok(Some((q, first)))
}

/// `field: [fx, fy]` picks one field for single-field commands (jones_pupil, mtf, psf_matrix, …): the source is
/// narrowed to that field and `field_index` set to 0. A `field_index` past the source's fields is an error.
fn select_field(mut req: Value) -> Result<Value, String> {
    let kind = req["source"]["kind"].as_str().unwrap_or("collimated").to_string();
    let pick = req.get("field").and_then(|v| v.as_array()).filter(|a| a.len() == 2 && a.iter().all(|x| x.is_number())).cloned();
    if let Some(f) = pick {
        if req["source"].is_object() && kind == "collimated" {
            req["source"]["fields"] = json!([f]);
            req["field_index"] = json!(0);
        }
    } else if let (Some(i), Some(fs)) = (req.get("field_index").and_then(|v| v.as_u64()), req["source"]["fields"].as_array()) {
        if kind == "collimated" && !fs.is_empty() && i as usize >= fs.len() {
            return Err(format!("field_index {i} is past the source's {} field(s) (indices start at 0)", fs.len()));
        }
    }
    Ok(req)
}

fn handle_req(req: &Value) -> Result<Value, String> {
    let mut req = req.clone();
    let cmd = req.get("cmd").and_then(|c| c.as_str()).ok_or("missing cmd")?.to_string();
    if req["prescription"].is_object() {
        if let Some((q, first)) = expand_arrays(&req["prescription"])? {
            if cmd == "expand_arrays" {
                return Ok(json!({"prescription": q, "rows": q["rows"].as_array().map(|a| a.len()).unwrap_or(0), "first_row": first}));
            }
            req["prescription"] = q;
        }
    }
    if cmd == "expand_arrays" {
        let p = req["prescription"].clone();
        let n = p["rows"].as_array().map(|a| a.len()).ok_or("expand_arrays needs a prescription")?;
        return Ok(json!({"prescription": p, "rows": n, "first_row": (0..n).collect::<Vec<_>>()}));
    }
    check_shape(&cmd, &req)?;
    check_indices(&req)?;
    let req = select_field(req)?;
    let de = |e: serde_json::Error| format!("bad {cmd} request: {e}");
    let f = |k: &str, d: f64| req.get(k).and_then(|v| v.as_f64()).unwrap_or(d);
    match cmd.as_str() {
        "version" => Ok(json!({"engine": "rust", "version": env!("CARGO_PKG_VERSION")})),
        "trace_batch" => batch::trace_batch(&req),
        "gpu_info" => Ok(batch::gpu_info()),
        "gpu_pack" => batch::gpu_pack(&req),
        "catalog" => Ok(json!(["AIR", "N-BK7", "N-SF11", "N-SK16", "N-F2", "SIO2", "MGF2", "AL2O3", "CALCITE-O", "CALCITE-E", "QUARTZ-O", "QUARTZ-E"])),
        "layout" => {
            let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(de)?;
            Ok(layout(&p, f("wl", 0.55)))
        }
        "trace" => {
            let t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
            let sys = t.prescription.build();
            let mut cache = PrepCache::new(&sys);
            let wls = t.wavelengths();
            let geo = geometric(&req);
            let mut rays = vec![];
            let srs = t.rays(&sys, input_state(&req), false, None)?;
            let paths = cache.trace_many(&srs.iter().map(|s| s.ray).collect::<Vec<_>>(), geo);
            for (sr, path) in srs.into_iter().zip(paths) {
                let mut o = status(&path.status);
                o["start"] = v3(&sr.ray.r);
                o["k"] = v3(&sr.ray.k);
                o["wl"] = json!(sr.ray.wavelength_um);
                o["wl_index"] = json!(wls.iter().position(|w| *w == sr.ray.wavelength_um));
                o["jones"] = state_json(sr.state);
                o["field_index"] = json!(sr.field);
                if let Some(a) = sr.aimed {
                    o["aimed"] = json!(a);
                }
                o["pupil"] = json!([sr.pupil.0, sr.pupil.1]);
                o["points"] = Value::Array(path.points().iter().map(v3).collect());
                o["transmission"] = if geo {
                    Value::Null
                } else {
                    json!(match (sr.state, path.hits.last()) {
                        (Some(st), Some(h)) => propagate_state(&sr.ray.k, h, st).1,
                        _ => path.transmission_unpolarized(),
                    })
                };
                rays.push(o);
            }
            Ok(json!({ "rays": rays }))
        }
        "ray_table" => {
            let t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
            let sys = t.prescription.build();
            let mut cache = PrepCache::new(&sys);
            let st = input_state(&req);
            let on = |k: &str, d: bool| req.get("track").and_then(|t| t.get(k)).and_then(|v| v.as_bool()).unwrap_or(d);
            let (pos, dirn, pathc, polar) = (on("position", true), on("direction", true), on("path", true), on("polarization", true));
            let jm = polar && on("jones", false);
            enum Sel { All, Last, One(usize) }
            let sel = match req.get("surface") {
                None | Some(Value::Null) => Sel::All,
                Some(Value::String(x)) if x == "all" => Sel::All,
                Some(Value::String(x)) if x == "last" => Sel::Last,
                _ => Sel::One(surface_arg(&req, &sys)?.unwrap()),
            };
            let max_rows = (f("max_rows", 100000.0).floor() as usize).max(1);
            let mut cols: Vec<&str> = vec!["ray", "field", "wl_nm", "pupil_x", "pupil_y", "status", "stopped_at", "surface", "interaction"];
            if pos { cols.extend(["x", "y", "z", "local_x", "local_y"]); }
            if dirn { cols.extend(["kx", "ky", "kz", "aoi_deg", "aoe_deg", "n_in", "n_out"]); }
            if pathc { cols.extend(["path_mm", "opl_mm"]); }
            if polar {
                cols.extend(["transmission", "diattenuation", "retardance_deg"]);
                if st.is_some() { cols.extend(["throughput", "psi_deg", "chi_deg"]); }
            }
            if jm { cols.extend(["jxx_re", "jxx_im", "jxy_re", "jxy_im", "jyx_re", "jyx_im", "jyy_re", "jyy_im"]); }
            let mut rows: Vec<Value> = vec![];
            let (mut truncated, mut nr) = (false, 0usize);
            let srs = t.rays(&sys, st, false, None)?;
            let paths = cache.trace_many(&srs.iter().map(|s| s.ray).collect::<Vec<_>>(), !polar);
            for (sr, p) in srs.into_iter().zip(paths) {
                if rows.len() >= max_rows { truncated = true; break; }
                let so = status(&p.status);
                let base = vec![json!(nr), json!(sr.field), json!(sr.ray.wavelength_um * 1000.0), json!(sr.pupil.0), json!(sr.pupil.1), so["status"].clone(), so.get("at").cloned().unwrap_or(Value::Null)];
                nr += 1;
                let hs: Vec<&RayHit> = match sel {
                    Sel::All => p.hits.iter().collect(),
                    Sel::Last => p.hits.last().into_iter().collect(),
                    Sel::One(k) => p.hits.iter().filter(|h| h.surface == k).collect(),
                };
                if hs.is_empty() {
                    let mut row = base.clone();
                    row.resize(cols.len(), Value::Null);
                    rows.push(Value::Array(row));
                    continue;
                }
                for h in hs {
                    if rows.len() >= max_rows { truncated = true; break; }
                    let mut row = base.clone();
                    row.push(json!(h.surface));
                    row.push(json!(match h.interaction { Interaction::Refract => "refract", Interaction::Reflect => "reflect", Interaction::Tir => "tir" }));
                    let s_ = &sys.surfaces[h.surface];
                    if pos {
                        let l = s_.rotation.transpose() * (h.r - s_.origin);
                        row.extend([json!(h.r.x), json!(h.r.y), json!(h.r.z), json!(l.x), json!(l.y)]);
                    }
                    if dirn { row.extend([json!(h.k_out.x), json!(h.k_out.y), json!(h.k_out.z), json!(h.aoi.to_degrees()), json!(h.aoe.to_degrees()), json!(h.n_in.re), json!(h.n_out.re)]); }
                    if pathc { row.extend([json!(h.path), json!(h.opl_cum)]); }
                    if polar {
                        row.extend([json!(pol::mean_intensity(&h.jones_cum) * h.flux_factor_cum), json!(pol::diattenuation(&h.jones_cum)), json!(cum_retardance(&p.hits[0], h).to_degrees())]);
                        if let Some(st) = st {
                            let (_, tp, ex, ey) = propagate_state(&sr.ray.k, h, st);
                            let (psi, chi) = pol::ellipse(ex, ey);
                            row.extend([json!(tp), json!(psi.to_degrees()), json!(chi.to_degrees())]);
                        }
                    }
                    if jm {
                        for z in [h.jones_cum[(0, 0)], h.jones_cum[(0, 1)], h.jones_cum[(1, 0)], h.jones_cum[(1, 1)]] {
                            row.extend([json!(z.re), json!(z.im)]);
                        }
                    }
                    rows.push(Value::Array(row));
                }
            }
            Ok(json!({"columns": cols, "rows": rows, "rays": nr, "truncated": truncated, "geometric": !polar}))
        }
        "inspect" => {
            let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(de)?;
            let arr = |k: &str| -> Result<V3, String> {
                let a: [f64; 3] = serde_json::from_value(req["ray"][k].clone()).map_err(|e| format!("ray.{k}: {e}"))?;
                Ok(V3::new(a[0], a[1], a[2]))
            };
            let sys = p.build();
            let path = sys.trace(&Ray::new(arr("r")?, arr("k")?, f("wl", 0.55)));
            let st = input_state(&req);
            let mut o = status(&path.status);
            o["hits"] = match path.hits.first() {
                Some(first) => Value::Array(path.hits.iter().map(|h| hit_json(&sys, first, h, &path.start.k, st)).collect()),
                None => json!([]),
            };
            o["start"] = v3(&path.start.r);
            o["end_k"] = v3(&path.end.k);
            if path.ok() {
                if let Some(v) = depol_summary(&sys, &path, &req)? {
                    o["depolarization"] = v;
                }
            }
            Ok(o)
        }
        "pupil" => {
            let t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
            let sys = t.prescription.build();
            let mut cache = PrepCache::new(&sys);
            let wls = t.wavelengths();
            let mut pts = vec![];
            let mut paths: Vec<(f64, pt_core::ray::RayPath)> = vec![];
            let ks = surface_arg(&req, &sys)?;
            let srs = t.rays(&sys, input_state(&req), true, None)?;
            let fulls = cache.trace_many(&srs.iter().map(|s| s.ray).collect::<Vec<_>>(), false);
            for (sr, full) in srs.into_iter().zip(fulls) {
                let ray = sr.ray;
                let (path, ok) = match ks {
                    None => { let ok = full.ok(); (full, ok) }
                    Some(_) => match hit_at(&full, ks) { Some(i) => (cut_path(&full, i), true), None => (full, false) },
                };
                let mut o = json!({"x": sr.pupil.0, "y": sr.pupil.1, "ok": ok, "wl": ray.wavelength_um, "wl_index": wls.iter().position(|w| *w == ray.wavelength_um), "field_index": sr.field});
                if ok {
                    if let (Some(first), Some(last)) = (path.hits.first(), path.hits.last()) {
                        o["diattenuation"] = json!(pol::diattenuation(&last.jones_cum));
                        o["retardance_deg"] = json!(cum_retardance(first, last).to_degrees());
                        o["transmission"] = json!(path.transmission_unpolarized());
                        // image point in the last surface's own frame
                        let ls = &sys.surfaces[last.surface];
                        let loc = ls.rotation.transpose() * (path.end.r - ls.origin);
                        o["image"] = json!([loc.x, loc.y]);
                        if let Some(st) = sr.state {
                            let (_, tp, ex, ey) = propagate_state(&ray.k, last, st);
                            let (psi, chi) = pol::ellipse(ex, ey);
                            o["throughput"] = json!(tp);
                            o["psi_deg"] = json!(psi.to_degrees());
                            o["chi_deg"] = json!(chi.to_degrees());
                        }
                        if let Some((_, cs)) = depolarize::chains(&sys, &path)? {
                            let mt = pt_core::depol::mueller_total(&cs, &ray.k.normalize(), &last.k_out);
                            o["transmission"] = json!(mt[(0, 0)]);
                            o["depolarization_index"] = json!(psf::depol_index(&mt));
                            if let Some(st) = sr.state {
                                let si = pol::stokes(st.0, st.1);
                                let so = mt * si;
                                let p = (so[1] * so[1] + so[2] * so[2] + so[3] * so[3]).sqrt();
                                o["throughput"] = json!(so[0] / si[0]);
                                o["dop"] = json!(if so[0] > 0.0 { p / so[0] } else { f64::NAN });
                                o["psi_deg"] = json!(if so[1].hypot(so[2]) > 1e-9 * so[0] { 0.5 * so[2].atan2(so[1]).to_degrees() } else { f64::NAN });
                                o["chi_deg"] = json!(if p > 1e-9 * so[0] { 0.5 * (so[3] / p).clamp(-1.0, 1.0).asin().to_degrees() } else { f64::NAN });
                            }
                        }
                    }
                    paths.push((ray.wavelength_um, path));
                }
                pts.push(o);
            }
            let to_local = |p: V3| match ks.map(|k| &sys.surfaces[k]).or(sys.image()) {
                Some(ls) => ls.rotation.transpose() * (p - ls.origin),
                None => p,
            };
            let spot_json = |sel: Vec<pt_core::ray::RayPath>| {
                let sp = analysis::spot(&sel);
                json!({"centroid": v3(&to_local(sp.centroid)), "rms_radius": sp.rms_radius, "rays": sp.rays})
            };
            let spots: Vec<Value> = wls
                .iter()
                .map(|w| {
                    let mut o = spot_json(paths.iter().filter(|(pw, _)| pw == w).map(|(_, p)| p.clone()).collect());
                    o["wl"] = json!(w);
                    o
                })
                .collect();
            Ok(json!({"points": pts, "spot": spot_json(paths.into_iter().map(|(_, p)| p).collect()), "spots": spots}))
        }
        "ghosts" => {
            let t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
            let scene = pt_core::nonseq::Scene::from_prescription(&t.prescription, t.wl);
            let mut preps: Vec<(f64, pt_core::nonseq::PreparedScene)> = vec![];
            let base = pt_core::nonseq::Options {
                threshold: f("threshold", 1e-6).max(1e-12),
                max_hits: f("max_hits", 24.0) as usize,
                state: input_state(&req),
                max_nodes: f("max_nodes", 4000.0) as usize,
                max_scatter: f("max_scatter", 1.0) as usize,
            };
            let sig = |steps: &[(usize, bool)], orders: &[Option<i32>], sc: &[bool]| steps.iter().zip(orders).zip(sc).map(|(((i, r), m), x)| format!("{}{}{}{}", i, if *r { "R" } else { "T" }, if *x { "~" } else { "" }, m.map(|m| format!("({})", pt_core::nonseq::order_label(m))).unwrap_or_default())).collect::<Vec<_>>().join(" ");
            let det = &scene.surfaces[scene.detector].surface;
            struct Agg { steps: Vec<(usize, bool)>, orders: Vec<Option<i32>>, scat: Vec<bool>, depol: f64, power: f64, rays: usize, sx: f64, sy: f64, sxx: f64, best_r2: f64, points: Vec<V3> }
            let mut paths: Vec<(String, Agg)> = vec![];
            let mut arrivals: Vec<(f64, f64, f64, String)> = vec![];
            let sys_g = t.prescription.build();
            let rays = t.rays(&sys_g, input_state(&req), true, None)?;
            let launched = rays.len().max(1);
            let mut truncated = false;
            for sr in &rays {
                let (ray, pp) = (&sr.ray, &sr.pupil);
                let opt = pt_core::nonseq::Options { state: sr.state, ..base };
                let pi = match preps.iter().position(|(w, _)| *w == ray.wavelength_um) {
                    Some(i) => i,
                    None => {
                        preps.push((ray.wavelength_um, scene.prepare(ray.wavelength_um)));
                        preps.len() - 1
                    }
                };
                let (arr, tr) = preps[pi].1.trace(ray, &opt);
                truncated |= tr;
                for a in arr {
                    let key = sig(&a.steps, &a.orders, &a.scattered);
                    let loc = det.rotation.transpose() * (a.r - det.origin);
                    let r2 = pp.0 * pp.0 + pp.1 * pp.1;
                    let idx = match paths.iter().position(|(k, _)| *k == key) {
                        Some(i) => i,
                        None => {
                            paths.push((key.clone(), Agg { steps: a.steps.clone(), orders: a.orders.clone(), scat: a.scattered.clone(), depol: 0.0, power: 0.0, rays: 0, sx: 0.0, sy: 0.0, sxx: 0.0, best_r2: f64::INFINITY, points: vec![] }));
                            paths.len() - 1
                        }
                    };
                    let g = &mut paths[idx].1;
                    g.power += a.power;
                    g.depol += a.power * a.depolarized;
                    g.rays += 1;
                    g.sx += loc.x;
                    g.sy += loc.y;
                    g.sxx += loc.x * loc.x + loc.y * loc.y;
                    if r2 < g.best_r2 {
                        g.best_r2 = r2;
                        g.points = a.points.clone();
                    }
                    arrivals.push((loc.x, loc.y, a.power, key));
                }
            }
            paths.sort_by(|a, b| split::by_power(a.1.power, b.1.power, &a.0, &b.0));
            let nominal_sig = sig(&scene.nominal, &scene.nominal_orders, &vec![false; scene.nominal.len()]);
            let nominal_power = paths.iter().find(|(k, _)| *k == nominal_sig).map(|(_, g)| g.power / launched as f64).unwrap_or(0.0);
            let total: f64 = paths.iter().map(|(_, g)| g.power).sum::<f64>() / launched as f64;
            let out_paths: Vec<Value> = paths.iter().map(|(k, g)| {
                let n = g.rays.max(1) as f64;
                let (cx_, cy_) = (g.sx / n, g.sy / n);
                let p = g.power / launched as f64;
                // plain-language reading of the path: where it reflects (rows are 1-based, as in the workbench)
                // scene surface → its first prescription row (dummy rows are not scene surfaces)
                let rowof = |i: usize| scene.surfaces.get(i).and_then(|q| q.rows.first().copied()).unwrap_or(i);
                let rname = |j: usize| t.prescription.rows.get(j).map(|r| r.name.clone()).filter(|n| !n.is_empty());
                let hits: Vec<String> = g.steps.iter().zip(&g.scat).filter(|((_, r), x)| *r || **x).map(|((i, r), x)| {
                    let what = if *r && *x { "scatters back at" } else if *r { "reflects at" } else { "scatters through" };
                    let j = rowof(*i);
                    match rname(j) { Some(n) => format!("{what} row {} ({n})", j + 1), None => format!("{what} row {}", j + 1) }
                }).collect();
                let description = if hits.is_empty() { "direct: transmitted through every surface".to_string() } else { hits.join(", then ") };
                json!({
                    "description": description,
                    "sig": k, "steps": g.steps.iter().zip(&g.orders).zip(&g.scat).map(|(((i, r), m), x)| { let rt = if *r { "R" } else { "T" }; match (m, x) { (Some(m), _) => json!([i, rt, m]), (None, true) => json!([i, rt, "scatter"]), _ => json!([i, rt]) } }).collect::<Vec<_>>(),
                    "depolarized": if g.power > 0.0 { g.depol / g.power } else { 0.0 }, "scattered": g.scat.iter().any(|x| *x),
                    "reflections": g.steps.iter().filter(|s| s.1).count(), "power": p,
                    "rel": if nominal_power > 0.0 { json!(p / nominal_power) } else { Value::Null },
                    "rays": g.rays, "centroid": [cx_, cy_], "rms": (arrivals.iter().filter(|a| a.3 == *k).map(|a| (a.0 - cx_).powi(2) + (a.1 - cy_).powi(2)).sum::<f64>() / n).sqrt(),
                    "nominal": *k == nominal_sig, "points": g.points.iter().map(v3).collect::<Vec<_>>(),
                })
            }).collect();
            let arr: Vec<Value> = arrivals.iter().map(|(x, y, p, k)| json!({"x": x, "y": y, "power": p, "path": paths.iter().position(|(q, _)| q == k)})).collect();
            Ok(json!({
                "surfaces": scene.surfaces.iter().map(|s| json!({"name": s.surface.name, "rows": s.rows, "n_front": s.front.index(t.wl).re, "n_back": s.back.index(t.wl).re})).collect::<Vec<_>>(),
                "detector": scene.detector, "nominal": nominal_sig, "launched": rays.len(), "paths": out_paths, "arrivals": arr,
                "total_power": total, "nominal_power": nominal_power, "ghost_power": total - nominal_power, "truncated": truncated,
            }))
        }
        "stop_info" => {
            let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(de)?;
            let Some(stop) = p.stop.filter(|i| *i < p.rows.len()) else { return Ok(Value::Null) };
            let sys = p.build();
            let fallback = f("fallback_radius", 1.0);
            let (ax, ay) = analysis::stop_extent(&sys, stop, fallback);
            let ep = analysis::entrance_pupil(&sys, stop, f("wl", 0.55), fallback);
            Ok(json!({"stop": stop, "stop_extent": [ax, ay],
                "epd": ep.map(|e| json!(e.diameter)).unwrap_or(Value::Null), "ep_z": ep.map(|e| json!(e.z)).unwrap_or(Value::Null)}))
        }
        "spots" => {
            let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
            let mode = batch::mode(&req)?;
            if let Some(m) = mode {
                t.aim_gpu = m.aim;
            }
            let sys = t.prescription.build();
            let wls = t.wavelengths();
            let rays = t.rays(&sys, input_state(&req), true, None)?;
            let mut cache = PrepCache::new(&sys);
            let ks = surface_arg(&req, &sys)?;
            if mode.is_some() && ks.is_some() {
                return Err("spots with backend/precision: on the image only (leave out `surface`)".into());
            }
            let geo = geometric(&req);
            let ls = match ks { Some(k) => sys.surfaces[k].clone(), None => sys.image().ok_or("empty system")?.clone() };
            let to_local = |p: V3| ls.rotation.transpose() * (p - ls.origin);
            let launches = t.launches()?;
            let nf = launches.len().max(1);
            let mut fields_out = vec![];
            let mut all_focus = analysis::FocusSums::default();
            // each ray's landing (local position, direction, index after the surface), by the full tracer or
            // (backend/precision) the batch tracer, the position taken relative to the image before rounding
            let ends: Vec<Option<(V3, V3, f64)>> = match mode {
                None => cache.trace_many(&rays.iter().map(|s| s.ray).collect::<Vec<_>>(), geo).iter().map(|path| hit_at(path, ks).map(|i| (to_local(path.hits[i].r), path.hits[i].k_out, path.hits[i].n_out.re))).collect(),
                Some(m) => batch_ends(m, &sys, &rays.iter().map(|s| s.ray).collect::<Vec<_>>(), &ls)?,
            };
            for fi in 0..nf {
                let mut pts: Vec<(f64, f64, usize, V3)> = vec![];
                let mut focus_pts: Vec<(f64, f64, V3)> = vec![];
                let mut launched = 0usize;
                let mut n_img = 1.0;
                for (sr, end) in rays.iter().zip(&ends).filter(|(r, _)| r.field == fi) {
                    launched += 1;
                    if let Some((l, k_out, n_out)) = end {
                        n_img = *n_out;
                        pts.push((l.x, l.y, wls.iter().position(|w| *w == sr.ray.wavelength_um).unwrap_or(0), *k_out));
                        focus_pts.push((l.x, l.y, ls.rotation.transpose() * k_out));
                    }
                }
                let chief = match t.chief(&sys, fi, wls[0])? {
                    Some(r) => {
                        let path = cache.get(wls[0]).trace_opt(&r, geo);
                        hit_at(&path, ks).map(|i| (to_local(path.hits[i].r), path.hits[i].k_out))
                    }
                    None => None,
                };
                let n = pts.len();
                let mut o = json!({"index": fi, "field": launches.get(fi).map(|l| l.1.clone()).unwrap_or(Value::Null), "launched": launched, "through": n,
                    "chief": chief.map(|c| json!([c.0.x, c.0.y])).unwrap_or(Value::Null)});
                if n > 0 {
                    let (mut cx_, mut cy_) = (0.0, 0.0);
                    for p in &pts {
                        cx_ += p.0;
                        cy_ += p.1;
                    }
                    cx_ /= n as f64;
                    cy_ /= n as f64;
                    let mut ss = 0.0;
                    let mut geo = 0.0f64;
                    for p in &pts {
                        let d2 = (p.0 - cx_).powi(2) + (p.1 - cy_).powi(2);
                        ss += d2;
                        geo = geo.max(d2.sqrt());
                    }
                    let kref = match chief {
                        Some(c) => c.1,
                        None => {
                            let mut m = V3::zeros();
                            for p in &pts {
                                m += p.3;
                            }
                            m.normalize()
                        }
                    };
                    let mut na = 0.0f64;
                    for p in &pts {
                        na = na.max(p.3.cross(&kref).norm());
                    }
                    na *= n_img;
                    let per_wl: Vec<Value> = wls.iter().enumerate().map(|(wi, w)| {
                        let sel: Vec<&(f64, f64, usize, V3)> = pts.iter().filter(|p| p.2 == wi).collect();
                        let m = sel.len();
                        if m == 0 {
                            return json!({"wl": w, "rays": 0});
                        }
                        let (mut a, mut b) = (0.0, 0.0);
                        for p in &sel {
                            a += p.0;
                            b += p.1;
                        }
                        a /= m as f64;
                        b /= m as f64;
                        let mut q = 0.0;
                        for p in &sel {
                            q += (p.0 - a).powi(2) + (p.1 - b).powi(2);
                        }
                        json!({"wl": w, "rays": m, "centroid": [a, b], "rms": (q / m as f64).sqrt()})
                    }).collect();
                    o["centroid"] = json!([cx_, cy_]);
                    o["rms"] = json!((ss / n as f64).sqrt());
                    o["geo"] = json!(geo);
                    o["na"] = json!(na);
                    o["airy"] = if na > 0.0 { json!(0.61 * wls[0] / 1000.0 / na) } else { Value::Null };
                    o["per_wl"] = json!(per_wl);
                    o["points"] = Value::Array(pts.iter().map(|p| json!([p.0 - cx_, p.1 - cy_, p.2])).collect());
                    let fsum = analysis::FocusSums::from_rays(&focus_pts);
                    o["focus_shift"] = json!(fsum.best_shift());
                    o["rms_at_best"] = json!(fsum.rms_at(fsum.best_shift()));
                    all_focus.add(&fsum);
                }
                fields_out.push(o);
            }
            Ok(json!({"fields": fields_out, "wavelengths": wls, "focus_shift": all_focus.best_shift(), "rms_at_best": all_focus.rms_at(all_focus.best_shift())}))
        }
        "optimize" => optimize::run(&req),
        "coating_optimize" => coatdesign::run(&req),
        "jones_pupil" => psf::run_pupil(&req),
        "psf_matrix" => psf::run_psf(&req),
        "huygens_psf" => huygens::run(&req),
        "image_sim" => imagesim::run(&req),
        "gaussian_beam" => gauss::run_beam(&req),
        "pop" => pop::run(&req),
        "coating_field" => coatfield::run_field(&req),
        "report" => report::run(&req),
        "colour" | "color" => colour::run(&req),
        "eye_rows" => eye::run_rows(&req),
        "illum_design" => illum::run(&req),
        "parse_rays" if req.get("path").is_some_and(|v| !v.is_null()) => rayfile::parse_path(&req),
        "parse_ies" | "parse_ldt" | "parse_rays" => luminaire::run_parse(&req),
        "eyebox" => eye::run(&req),
        "coating_colour" | "coating_color" => colour::run_coating(&req),
        "nsc_trace" => nsc::run(&req),
        "drawing" => cad::run_drawing(&req),
        "cad_export" => cad::run_cad(&req),
        "global_optimize" => global::run(&req),
        "fiber_coupling" => gauss::run_fiber(&req),
        "pupil_fit" => zernike::run_fit(&req),
        "pupil_decompose" => decompose::run_pupil(&req),
        "field_map" => decompose::run_field_map(&req),
        "nodal_aberrations" => nodal::run(&req),
        "null_test" => nulltest::run(&req),
        "grating_efficiency" => grating::run(&req),
        "pulse" => pulse::run(&req),
        "partial_coherence" => pcoh::run(&req),
        "sensor" => sensor::run(&req),
        "fit_deformation" => stop::run_fit(&req),
        "stop_analysis" => stop::run(&req),
        "tolerance_cost" => tolcost::run(&req),
        "stock_catalog" => stock::run_catalog(&req),
        "stock_match" => stock::run(&req),
        "design_start" => assist::run_start(&req),
        "design_review" => assist::run_review(&req),
        "rii_catalog" => Ok(pt_core::riidb::catalog(req["query"].as_str(), req["shelf"].as_str(), req["limit"].as_u64().unwrap_or(200) as usize)),
        "rii_page" => {
            let page = req["page"].as_str().ok_or("rii_page needs page (shelf/book/page)")?;
            let mut info = pt_core::riidb::page_info(page, req["data"].as_bool().unwrap_or(false))?;
            if let Some(w) = req["wavelengths"].as_array() {
                let m = Material::rii_db(page);
                let wl: Vec<f64> = w.iter().filter_map(|x| x.as_f64()).collect();
                let ix: Vec<_> = wl.iter().map(|&l| m.index(l)).collect();
                info["n"] = json!(ix.iter().map(|z| z.re).collect::<Vec<_>>());
                info["k"] = json!(ix.iter().map(|z| z.im).collect::<Vec<_>>());
                info["wavelengths"] = json!(wl);
            }
            Ok(info)
        }
        "mueller_decompose" => decompose::run_mueller(&req),
        "poincare" => poincare::run(&req),
        "pol_synth" => polsynth::run(&req),
        "mueller_data" => measured::run(&req),
        "lc_cell" => lc::run(&req),
        "polarimeter" => polarimeter::run(&req),
        "form_birefringence" => formbire::run(&req),
        "thermal_sweep" => thermal::run(&req),
        "ghost_focus" => ghostfocus::run(&req),
        "metrics" => metrics::run(&req),
        "compare" => metrics::run_compare(&req),
        "birefringence" => birefringence::run(&req),
        "split" => split::run(&req),
        "depolarize" => depolarize::run(&req),
        "coherence" => depolarize::run_coherence(&req),
        "fans" => analyses::run_fans(&req),
        "field_curves" => analyses::run_field_curves(&req),
        "seidel" => analyses::run_seidel(&req),
        "mtf" => analyses::run_mtf(&req),
        "import_zmx" => zmx::run(&req),
        "export_zmx" => zmx::run_export(&req),
        "tolerance" => tolerance::run(&req),
        "first_order" => {
            let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(de)?;
            let sys = p.build();
            let wl = f("wl", 0.55);
            let mut o = match analysis::first_order(&sys, wl) {
                // efl is image-space f' = n'/Φ; efl_air = 1/Φ is the focal length reduced to air (equal when n' = 1)
                Some(fo) => json!({"efl": fo.efl, "bfl": fo.bfl, "n_image": fo.n_image, "efl_air": fo.efl / fo.n_image}),
                None => Value::Null,
            };
            if let Some(z) = req.get("object_z").and_then(|v| v.as_f64()) {
                let d = analysis::image_distance(&sys, z, wl);
                if o.is_null() {
                    o = json!({});
                }
                o["image_distance"] = match d { Some(d) => json!(d), None => Value::Null };
            }
            Ok(o)
        }
        "coating_scan" => {
            let coat: Coating = serde_json::from_value(req["coating"].clone()).map_err(de)?;
            let n_in: Material = serde_json::from_value(req["n_in"].clone()).map_err(de)?;
            let n_out: Material = serde_json::from_value(req["n_out"].clone()).map_err(de)?;
            let by_angle = req["scan"].as_str() == Some("angle");
            let (from, to) = (f("from", 0.4), f("to", 0.7));
            let steps = (f("steps", 100.0) as usize).max(1);
            let (mut x, mut rs, mut rp, mut ts, mut tp) = (vec![], vec![], vec![], vec![], vec![]);
            let mut ph: [Vec<f64>; 4] = Default::default();
            // scan points are independent: evaluated in parallel when worth it, in scan order
            let evals = pt_core::par::map_range(steps + 1, |i| {
                let v = from + (to - from) * i as f64 / steps as f64;
                let (wl, aoi) = if by_angle { (f("wl", 0.55), v) } else { (v, f("aoi_deg", 0.0)) };
                let a = aoi.to_radians();
                let mut rc = coat.resolve(wl);
                coatfield::apply_env(&mut rc, &req["environment"]);
                rc.eval(n_in.index(wl), n_out.index(wl), &V3::new(a.sin(), 0.0, a.cos()), None).map(|r| (v, r))
            });
            for e in evals {
                let (v, res) = e?;
                x.push(v);
                rs.push(res.rs());
                rp.push(res.rp());
                ts.push(res.ts());
                tp.push(res.tp());
                for (k, z) in [res.r[(0, 0)], res.r[(1, 1)], res.t[(0, 0)], res.t[(1, 1)]].iter().enumerate() {
                    // the phase of a vanishing amplitude (|t| < 1e-10, T < 1e-20: grazing incidence) is rounding noise: report 0
                    ph[k].push(if z.norm() < 1e-10 { 0.0 } else { let a = z.arg().to_degrees(); if a <= -180.0 { a + 360.0 } else { a } });
                }
            }
            // rounding can leave −1e-16 for a lossless stack: report 0 (larger negatives are kept, they would flag a bug)
            let absorb = |r: &[f64], t: &[f64]| -> Vec<f64> { r.iter().zip(t).map(|(a, b)| { let x = 1.0 - a - b; if x < 0.0 && x > -1e-12 { 0.0 } else { x } }).collect() };
            Ok(json!({"abs_s": absorb(&rs, &ts), "abs_p": absorb(&rp, &tp), "phase_rs": ph[0], "phase_rp": ph[1], "phase_ts": ph[2], "phase_tp": ph[3],
                "x": x, "rs": rs, "rp": rp, "ts": ts, "tp": tp, "layers": coat.layer_count(), "thickness_nm": coat.total_thickness_nm()}))
        }
        "material" => {
            let m: Material = serde_json::from_value(req["material"].clone()).map_err(de)?;
            let (from, to) = (f("from", 0.4), f("to", 0.8));
            let steps = (f("steps", 80.0) as usize).max(1);
            let wl: Vec<f64> = match req["wavelengths"].as_array() {
                Some(a) => a.iter().filter_map(|x| x.as_f64()).collect(),
                None => (0..=steps).map(|i| from + (to - from) * i as f64 / steps as f64).collect(),
            };
            let idx: Vec<C> = wl.iter().map(|w| m.index(*w)).collect();
            Ok(json!({"wl": wl, "n": idx.iter().map(|z| z.re).collect::<Vec<_>>(), "k": idx.iter().map(|z| z.im).collect::<Vec<_>>()}))
        }
        "parse_agf" => {
            let text = req.get("text").and_then(|v| v.as_str()).ok_or("parse_agf needs the catalog contents in 'text'")?;
            let (gs, warn) = pt_core::material::parse_agf(text);
            if gs.is_empty() {
                return Err("no glasses found: is this a Zemax glass catalog (.agf)?".into());
            }
            Ok(json!({"glasses": gs, "warnings": warn, "count": gs.len()}))
        }
        "parse_rii" => {
            let m = Material::from_rii_yaml(req["name"].as_str().unwrap_or("rii"), req["yaml"].as_str().ok_or("missing yaml")?)?;
            serde_json::to_value(m).map_err(|e| e.to_string())
        }
        "validate" => serde_json::to_value(pt_core::validation::run()).map_err(|e| e.to_string()),
        other => Err(format!("unknown cmd '{other}'")),
    }
}

// ───────── WebAssembly exports (no wasm-bindgen needed) ─────────
// JS: p = alloc(len); write the UTF-8 request at p; q = call_json(p, len);
// read a u32 length at q, then that many UTF-8 bytes at q+4; free_result(q).

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr`/`len` must come from [`alloc`] and hold `len` initialized bytes.
#[no_mangle]
pub unsafe extern "C" fn call_json(ptr: *mut u8, len: usize) -> *mut u8 {
    let bytes = Vec::from_raw_parts(ptr, len, len.max(1));
    let out = call(std::str::from_utf8(&bytes).unwrap_or("{}"));
    let mut buf = Vec::with_capacity(out.len() + 4);
    buf.extend_from_slice(&(out.len() as u32).to_le_bytes());
    buf.extend_from_slice(out.as_bytes());
    let mut boxed = buf.into_boxed_slice();
    let p = boxed.as_mut_ptr();
    std::mem::forget(boxed);
    p
}

/// # Safety
/// `ptr` must come from [`call_json`].
#[no_mangle]
pub unsafe extern "C" fn free_result(ptr: *mut u8) {
    let len = u32::from_le_bytes([*ptr, *ptr.add(1), *ptr.add(2), *ptr.add(3)]) as usize + 4;
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

#[cfg(test)]
mod robustness_tests {
    //! Malformed requests are refused with a message, never a panic (each of these once panicked or traced junk).
    use super::call;
    use serde_json::{json, Value};

    fn err(req: Value) -> String {
        let out: Value = serde_json::from_str(&call(&req.to_string())).unwrap();
        assert!(out.get("internal").is_none(), "engine panicked: {out}");
        out["error"].as_str().unwrap_or_else(|| panic!("expected an error, got {out}")).to_string()
    }
    fn air() -> Value {
        json!({"Constant": {"n": 1.0, "k": 0.0}})
    }
    fn lens(rows: Value) -> Value {
        json!({"name": "t", "ambient": air(), "rows": rows})
    }

    #[test]
    fn malformed_prescriptions() {
        let src = json!({"kind": "collimated", "radius": 2.0, "fields": [[0, 0]], "pattern": "fan_y", "n": 3});
        // a row that is a number: eyebox once indexed into it
        assert!(err(json!({"cmd": "eyebox", "prescription": lens(json!([0])), "wl": 0.55, "source": src})).contains("prescription"));
        assert!(err(json!({"cmd": "trace", "prescription": lens(json!([{"radius": null, "thickness": "x", "material": air()}])), "wl": 0.55, "source": src})).contains("prescription"));
        let g = lens(json!([{"radius": null, "thickness": 10.0, "material": air(), "semi_diameter": 5.0, "grating": {"period_um": 0.0, "model": "ideal", "order": 1}}, {"radius": null, "thickness": 0.0, "material": air()}]));
        assert_eq!(err(json!({"cmd": "trace", "prescription": g, "wl": 0.55, "source": src})), "grating period must be positive");
    }

    #[test]
    fn malformed_fields() {
        assert!(err(json!({"cmd": "grating_efficiency", "wl": 0.55, "grating": -1})).contains("must be an object"));
        assert!(err(json!({"cmd": "form_birefringence", "ridge": 1.5, "fill": 0.5, "period_um": 0.2, "wavelengths": []})).contains("at least one wavelength"));
        assert!(!err(json!({"cmd": "mueller_data", "mode": "simulate", "model": {"type": "film"}, "parameters": [137.5, 95, 12], "points": ["x"]})).is_empty());
        let layer = json!({"Layer": {"medium": {"Iso": {"Constant": {"n": 2.0, "k": 0.0}}}, "thickness": {"Nm": 50.0}}});
        let huge = json!({"name": "x", "items": [{"Repeat": {"times": 1000, "items": [{"Repeat": {"times": 1000, "items": [layer]}}]}}]});
        assert!(err(json!({"cmd": "coating_scan", "coating": huge, "n_in": air(), "n_out": air()})).contains("the most is"));
    }

    #[test]
    fn illumination_target_with_a_short_pair() {
        // a [r, value] pair missing its value once made the two columns different lengths (index out of bounds)
        let out: Value = serde_json::from_str(&call(&json!({"cmd": "illum_design", "kind": "lens", "material": {"Catalog": {"name": "N-BK7"}},
            "max_angle_deg": 30, "inner_radius_mm": 4, "vertex_mm": 8, "steps": 100, "terms": 4, "verify_rays": 0,
            "target": {"distance_mm": 300, "radius_mm": 80, "profile": "radial", "radial": [[0, 1], [40, true], [80, 1]]}}).to_string())).unwrap();
        assert!(out.get("internal").is_none(), "{out}");
    }
}
