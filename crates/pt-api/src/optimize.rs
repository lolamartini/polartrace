//! Damped least-squares (Levenberg–Marquardt) lens optimisation.
//!
//! **Merit function** `M = Σ rₖ²` with residuals
//! * spot: for every launched ray (all fields, wavelengths and pupil samples of
//!   the source, on a square grid), its x and y offset on the image surface from
//!   the centroid of its field, in µm, scaled by `spot_weight / √N`, so the spot
//!   part equals `spot_weight² · RMS²` (µm²). A ray that fails counts as a 1 mm
//!   offset in x and y;
//! * `efl`: `(EFL − target)·weight` (mm);
//! * `custom`: user-defined operands, each any analysis command run on the
//!   design with a number picked from its output by a path (aggregated over
//!   wildcards), as `(v − value)·weight` (`target`), `max(0, value − v)·weight`
//!   (`min`) or `max(0, v − value)·weight` (`max`); 1000·weight if the command
//!   fails or the path is empty;
//! * `track_max`: `max(0, track − limit)·weight`, track = sum of thicknesses
//!   from the first vertex to the image surface;
//! * polarization, one residual per launched ray, each scaled by `weight / √N`
//!   (so each part is `weight² · mean(…)²` over the rays; a ray that fails adds 0,
//!   the spot term already penalises it):
//!   `retardance` (deg, geometric rotation removed) minus `value`;
//!   `diattenuation` minus `value`;
//!   `leak`: √max(0, leak − value), leak = 1 − |ê_idealᴴ e|² / (|e|²|ê_ideal|²),
//!   the fraction of the output field orthogonal to the input carried by the
//!   non-polarizing transport Q (input: the request's polarization, else x);
//!   `transmission_min`: max(0, value − T), T the unpolarized transmission;
//!   `state_error` (0.32): max(0, angle − value), the angle on the Poincaré
//!   sphere (deg) between the ray's output state (on the transverse basis of
//!   its exit direction) and `target` (s₁, s₂, s₃).
//!
//! **Variables** per row: `curvature` (1/R; 0 = flat), `thickness`, `conic`,
//! `a4`, `a6`, `a8`, `tilt` and `decenter` (`term` = axis; tilts in degrees,
//! so an element can be clocked), `crystal_euler` (`term` 0–2, the crystal's
//! orientation angles: a waveplate's axis), and `layer_nm` (physical thickness of top-level layer
//! `layer` of the row's coating, ≥ 0; a quarter-wave layer is converted to nm;
//! `tied` lists other `[row, layer]` pairs given the same value),
//! each with optional bounds. The optimiser works in scaled
//! variables; the Jacobian is by forward differences (backward at an upper
//! bound); each iteration solves `(JᵀJ + λ·diag JᵀJ) δ = −Jᵀr` by Gaussian
//! elimination with partial pivoting, accepts the step if `M` falls (λ ÷ 3) or
//! retries with λ × 4, and stops when an iteration lowers `M` by less than one
//! part in 10⁷ (or no step helps). Bounds are enforced by clamping.
//!
//! **Several configurations** (`configs`: prescription, optional operands and
//! weight each): the merit is the sum of every configuration's merit times its
//! weight, all traced with the request's source. A variable with `config: k`
//! changes configuration k only; one without is shared and set in all of them
//! (its start value is read from the request's `prescription`).
//!
//! The JavaScript engine implements the same algorithm with the same order of
//! operations (web/engine.js) so that the two can be checked against each other.
use super::*;
use pt_core::surface::Aperture;

#[derive(Deserialize, Clone)]
pub struct VarSpec {
    pub row: usize,
    pub param: String,
    #[serde(default)]
    pub min: Option<f64>,
    #[serde(default)]
    pub max: Option<f64>,
    #[serde(default)]
    pub layer: Option<usize>,
    /// Freeform term index (0-based) for `zernike`, `qcon` and `poly` variables.
    #[serde(default)]
    pub term: Option<usize>,
    /// Other (row, layer) pairs set to the same value: one coating used on several surfaces.
    #[serde(default)]
    pub tied: Vec<[usize; 2]>,
    /// With several configurations: the one this variable belongs to; `None`
    /// shares it across all of them.
    #[serde(default)]
    pub config: Option<usize>,
}

/// One configuration of a multi-configuration optimisation.
#[derive(Deserialize, Clone)]
pub struct ConfigSpec {
    pub prescription: Prescription,
    /// Operands for this configuration (default: the request's).
    #[serde(default)]
    pub operands: Option<Operands>,
    /// Multiplies this configuration's part of the merit.
    #[serde(default = "one")]
    pub weight: f64,
}

#[derive(Deserialize, Clone, Copy)]
pub struct Target {
    pub value: f64,
    #[serde(default = "one")]
    pub weight: f64,
}
fn one() -> f64 {
    1.0
}

/// A user-defined operand: any (non-optimising) command, evaluated on the
/// design being optimised, and a number picked from its output.
#[derive(Deserialize, Clone)]
pub struct CustomOp {
    /// The request; `prescription` is replaced by the design under test and
    /// `wl` defaults to the optimisation's.
    pub cmd: Value,
    /// Path into the output: keys and indices, e.g. `planes[-1].power`,
    /// `fields[*].rms_um` (`*` takes every element, negative indices count
    /// from the end; a final array contributes all its numbers).
    pub path: String,
    /// How several picked numbers become one: mean (default), max, min, sum, rms, maxabs.
    #[serde(default)]
    pub agg: Option<String>,
    /// `target` (default), `min` (penalise below value) or `max` (above value).
    #[serde(default)]
    pub op: Option<String>,
    pub value: f64,
    #[serde(default = "one")]
    pub weight: f64,
}

/// Numbers at `path` in `v`.
pub(crate) fn pick(v: &Value, path: &str) -> Result<Vec<f64>, String> {
    #[derive(Debug)]
    enum Tok { Key(String), Idx(i64), All }
    let mut toks = vec![];
    let mut cur = String::new();
    let mut chars = path.trim().chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '.' => {
                if !cur.is_empty() {
                    toks.push(Tok::Key(std::mem::take(&mut cur)));
                }
            }
            '[' => {
                if !cur.is_empty() {
                    toks.push(Tok::Key(std::mem::take(&mut cur)));
                }
                let mut inner = String::new();
                loop {
                    match chars.next() {
                        Some(']') => break,
                        Some(c2) => inner.push(c2),
                        None => return Err(format!("unclosed [ in path '{path}'")),
                    }
                }
                let inner = inner.trim();
                if inner == "*" {
                    toks.push(Tok::All);
                } else {
                    toks.push(Tok::Idx(inner.parse::<i64>().map_err(|_| format!("bad index [{inner}] in path '{path}'"))?));
                }
            }
            c2 => cur.push(c2),
        }
    }
    if !cur.is_empty() {
        toks.push(Tok::Key(cur));
    }
    let mut set: Vec<&Value> = vec![v];
    for t in &toks {
        let mut next = vec![];
        for x in set {
            match t {
                Tok::Key(k) => {
                    if let Some(y) = x.get(k.as_str()) {
                        next.push(y);
                    }
                }
                Tok::Idx(i) => {
                    if let Some(a) = x.as_array() {
                        let j = if *i < 0 { a.len() as i64 + i } else { *i };
                        if j >= 0 && (j as usize) < a.len() {
                            next.push(&a[j as usize]);
                        }
                    }
                }
                Tok::All => {
                    if let Some(a) = x.as_array() {
                        next.extend(a.iter());
                    }
                }
            }
        }
        set = next;
    }
    fn nums(x: &Value, out: &mut Vec<f64>) {
        match x {
            Value::Number(n) => out.push(n.as_f64().unwrap_or(f64::NAN)),
            Value::Bool(b) => out.push(if *b { 1.0 } else { 0.0 }),
            Value::Array(a) => a.iter().for_each(|y| nums(y, out)),
            _ => {}
        }
    }
    let mut out = vec![];
    for x in set {
        nums(x, &mut out);
    }
    Ok(out)
}

/// Reduce picked numbers (non-finite ones skipped); `None` if nothing is left.
pub(crate) fn aggregate(xs: &[f64], agg: &str) -> Result<Option<f64>, String> {
    let v: Vec<f64> = xs.iter().copied().filter(|x| x.is_finite()).collect();
    if v.is_empty() {
        return Ok(None);
    }
    let n = v.len() as f64;
    Ok(Some(match agg {
        "mean" => v.iter().sum::<f64>() / n,
        "sum" => v.iter().sum(),
        "max" => v.iter().copied().fold(f64::NEG_INFINITY, f64::max),
        "min" => v.iter().copied().fold(f64::INFINITY, f64::min),
        "rms" => (v.iter().map(|x| x * x).sum::<f64>() / n).sqrt(),
        "maxabs" => v.iter().map(|x| x.abs()).fold(0.0, f64::max),
        a => return Err(format!("unknown aggregate '{a}' (mean, max, min, sum, rms, maxabs)")),
    }))
}

const NO_NEST: [&str; 6] = ["optimize", "global_optimize", "tolerance", "coating_optimize", "validate", "report"];

/// Values of the custom operands for design `p` (NaN where the command failed
/// or the path gave nothing) and their residuals. Identical requests are run once.
pub(crate) fn custom_values(ops: &[CustomOp], p: &Prescription, wl: f64) -> Result<(Vec<f64>, Vec<f64>), String> {
    let pv = serde_json::to_value(p).map_err(|e| e.to_string())?;
    let mut cache: Vec<(String, Option<Value>)> = vec![];
    let (mut vals, mut res) = (vec![], vec![]);
    for (k, op) in ops.iter().enumerate() {
        let name = op.cmd.get("cmd").and_then(|c| c.as_str()).ok_or(format!("custom operand {}: the request has no cmd", k + 1))?;
        if NO_NEST.contains(&name) {
            return Err(format!("custom operand {}: '{name}' cannot be used inside an optimisation", k + 1));
        }
        let key = op.cmd.to_string();
        let out = match cache.iter().find(|(c, _)| *c == key) {
            Some((_, o)) => o.clone(),
            None => {
                let mut r = op.cmd.clone();
                r["prescription"] = pv.clone();
                if r.get("wl").is_none_or(|w| w.is_null()) {
                    r["wl"] = json!(wl);
                }
                let o = crate::run_value(&r).ok().filter(|o| o.get("error").is_none());
                cache.push((key, o.clone()));
                o
            }
        };
        let v = match &out {
            Some(o) => aggregate(&pick(o, &op.path)?, op.agg.as_deref().unwrap_or("mean"))?,
            None => None,
        };
        let w = op.weight;
        res.push(match v {
            None => 1e3 * w,
            Some(x) => match op.op.as_deref().unwrap_or("target") {
                "target" => (x - op.value) * w,
                "min" => (op.value - x).max(0.0) * w,
                "max" => (x - op.value).max(0.0) * w,
                o => return Err(format!("custom operand {}: unknown op '{o}' (target, min, max)", k + 1)),
            },
        });
        vals.push(v.unwrap_or(f64::NAN));
    }
    Ok((vals, res))
}

#[derive(Deserialize, Clone)]
pub struct Operands {
    #[serde(default = "one")]
    pub spot_weight: f64,
    #[serde(default)]
    pub efl: Option<Target>,
    #[serde(default)]
    pub track_max: Option<Target>,
    #[serde(default)]
    pub retardance: Option<Target>,
    #[serde(default)]
    pub diattenuation: Option<Target>,
    #[serde(default)]
    pub leak: Option<Target>,
    #[serde(default)]
    pub transmission_min: Option<Target>,
    /// Output polarization state of every ray against a target (0.32).
    #[serde(default)]
    pub state_error: Option<StateTarget>,
    /// User-defined operands (the merit function editor).
    #[serde(default)]
    pub custom: Vec<CustomOp>,
}

/// `state_error`: target Stokes direction (s₁, s₂, s₃), allowed angle on the sphere (deg) and weight.
#[derive(Deserialize, Clone, Copy)]
pub struct StateTarget {
    pub target: [f64; 3],
    #[serde(default)]
    pub value: f64,
    #[serde(default = "one")]
    pub weight: f64,
}
impl Default for Operands {
    fn default() -> Self {
        Operands { spot_weight: 1.0, efl: None, track_max: None, retardance: None, diattenuation: None, leak: None, transmission_min: None, state_error: None, custom: vec![] }
    }
}

pub(crate) fn scale_of(param: &str) -> Result<f64, String> {
    Ok(match param {
        "curvature" => 0.01,
        "thickness" => 1.0,
        "conic" => 1.0,
        "a4" => 1e-5,
        "a6" => 1e-8,
        "a8" => 1e-11,
        "layer_nm" => 10.0,
        "zernike" | "qcon" => 1e-3,
        "poly" => 1e-5,
        "tilt" => 0.1,
        "decenter" => 0.01,
        "crystal_euler" => 1.0,
        other => return Err(format!("unknown variable '{other}'")),
    })
}

fn asph_index(param: &str) -> Option<usize> {
    match param {
        "a4" => Some(0),
        "a6" => Some(1),
        "a8" => Some(2),
        _ => None,
    }
}

pub fn get_var(p: &Prescription, v: &VarSpec) -> Result<f64, String> {
    let r = p.rows.get(v.row).ok_or_else(|| format!("variable refers to row {} which does not exist", v.row + 1))?;
    Ok(match v.param.as_str() {
        "curvature" => r.radius.filter(|x| x.is_finite() && *x != 0.0).map(|x| 1.0 / x).unwrap_or(0.0),
        "thickness" => r.thickness,
        "conic" => r.conic,
        "layer_nm" => match v.layer.and_then(|k| r.coating.items.get(k)) {
            Some(pt_core::thinfilm::coating::StackItem::Layer(l)) => l.thickness_nm(),
            _ => return Err(format!("layer {} of the coating on row {} is not a single layer", v.layer.map_or(0, |k| k + 1), v.row + 1)),
        },
        "zernike" => r.zernike.get(v.term.unwrap_or(0)).copied().unwrap_or(0.0),
        "qcon" => r.qcon.get(v.term.unwrap_or(0)).copied().unwrap_or(0.0),
        "poly" => r.poly.get(v.term.unwrap_or(0)).map(|t| t[2]).ok_or_else(|| format!("row {} has no polynomial term {}", v.row + 1, v.term.unwrap_or(0) + 1))?,
        "tilt" => *r.tilt.get(v.term.unwrap_or(0)).ok_or("tilt terms are 0 (about x), 1 (y), 2 (z)")?,
        "decenter" => *r.decenter.get(v.term.unwrap_or(0)).ok_or("decenter terms are 0 (x), 1 (y)")?,
        "crystal_euler" => {
            let c = r.crystal.as_ref().ok_or_else(|| format!("row {} has no crystal", v.row + 1))?;
            *c.euler.get(v.term.unwrap_or(0)).ok_or("crystal_euler terms are 0, 1, 2")?
        }
        p => r.asphere.get(asph_index(p).ok_or(format!("unknown variable '{p}'"))?).copied().unwrap_or(0.0),
    })
}

pub fn set_var(p: &mut Prescription, v: &VarSpec, value: f64) {
    let r = &mut p.rows[v.row];
    match v.param.as_str() {
        "curvature" => r.radius = if value.abs() < 1e-15 { None } else { Some(1.0 / value) },
        "thickness" => r.thickness = value,
        "conic" => r.conic = value,
        "layer_nm" => {
            if let Some(pt_core::thinfilm::coating::StackItem::Layer(l)) = v.layer.and_then(|k| r.coating.items.get_mut(k)) {
                l.thickness = pt_core::thinfilm::coating::Thickness::Nm(value);
            }
            for &[row, k] in &v.tied {
                if let Some(pt_core::thinfilm::coating::StackItem::Layer(l)) = p.rows.get_mut(row).and_then(|r| r.coating.items.get_mut(k)) {
                    l.thickness = pt_core::thinfilm::coating::Thickness::Nm(value);
                }
            }
        }
        "zernike" | "qcon" => {
            let i = v.term.unwrap_or(0);
            let c = if v.param == "zernike" { &mut r.zernike } else { &mut r.qcon };
            if c.len() <= i {
                c.resize(i + 1, 0.0);
            }
            c[i] = value;
        }
        "poly" => {
            if let Some(t) = r.poly.get_mut(v.term.unwrap_or(0)) {
                t[2] = value;
            }
        }
        "tilt" => {
            if let Some(t) = r.tilt.get_mut(v.term.unwrap_or(0)) {
                *t = value;
            }
        }
        "decenter" => {
            if let Some(t) = r.decenter.get_mut(v.term.unwrap_or(0)) {
                *t = value;
            }
        }
        "crystal_euler" => {
            if let Some(t) = r.crystal.as_mut().and_then(|c| c.euler.get_mut(v.term.unwrap_or(0))) {
                *t = value;
            }
        }
        p => {
            if let Some(i) = asph_index(p) {
                if r.asphere.len() <= i {
                    r.asphere.resize(i + 1, 0.0);
                }
                r.asphere[i] = value;
            }
        }
    }
}

/// Merit diagnostics for one design.
#[derive(Clone, Default)]
pub struct Diag {
    pub rms_um: f64,
    pub efl: Option<f64>,
    pub track: f64,
    pub failed: usize,
    pub rays: usize,
    pub ret_rms_deg: f64,
    pub dia_mean: f64,
    pub leak_mean: f64,
    pub t_mean: f64,
    /// Values of the custom operands (NaN where unavailable).
    pub state_err_mean_deg: f64,
    pub custom: Vec<f64>,
}

/// Polarization figures of one traced ray (which must have hits): retardance
/// with the geometric rotation removed (deg, NaN where undefined),
/// diattenuation, cross-polarized leak for input state `st` on the transverse
/// basis of `k0`, and unpolarized transmission.
pub(crate) fn ray_pol(path: &pt_core::ray::RayPath, k0: &V3, st: (C, C)) -> [f64; 4] {
    let h = path.hits.last().unwrap();
    let ret = cum_retardance(&path.hits[0], h).to_degrees();
    let (x, y) = transverse_basis(k0);
    let e_in = cv(&x) * st.0 + cv(&y) * st.1;
    let e = h.prt_cum * e_in;
    let mut ov = c(0.0, 0.0);
    let (mut ne, mut ni) = (0.0, 0.0);
    for i in 0..3 {
        let mut zi = c(0.0, 0.0);
        for j in 0..3 {
            zi += e_in[j] * h.q_cum[(i, j)];
        }
        ov += zi.conj() * e[i];
        ne += e[i].norm_sqr();
        ni += zi.norm_sqr();
    }
    let leak = if ne > 0.0 && ni > 0.0 { (1.0 - ov.norm_sqr() / (ne * ni)).max(0.0) } else { 0.0 };
    [if ret.is_finite() { ret } else { f64::NAN }, pol::diattenuation(&h.jones_cum), leak, path.transmission_unpolarized()]
}

/// Residual vector and diagnostics for prescription `p` traced with the source
/// of `t`.
/// Does a merit function need the polarization of the rays (otherwise a geometric trace gives the same residuals)?
pub(crate) fn needs_polarization(ops: &Operands) -> bool {
    ops.retardance.is_some() || ops.diattenuation.is_some() || ops.leak.is_some() || ops.transmission_min.is_some() || ops.state_error.is_some()
}

/// Angle (deg) on the Poincaré sphere between a ray's output state (input `st`
/// on the transverse basis of `k0`, output on that of the exit direction) and `t`.
pub(crate) fn ray_state_err(path: &pt_core::ray::RayPath, k0: &V3, st: (C, C), t: &[f64; 3]) -> f64 {
    let h = path.hits.last().unwrap();
    let (x, y) = transverse_basis(k0);
    let e_in = cv(&x) * st.0 + cv(&y) * st.1;
    let e = h.prt_cum * e_in;
    let (xo, yo) = transverse_basis(&path.end.k);
    let (mut ex, mut ey) = (c(0.0, 0.0), c(0.0, 0.0));
    for i in 0..3 {
        ex += e[i] * xo[i];
        ey += e[i] * yo[i];
    }
    let s0 = ex.norm_sqr() + ey.norm_sqr();
    if !(s0 > 0.0) {
        return f64::NAN;
    }
    let xy = ex.conj() * ey;
    let s = [(ex.norm_sqr() - ey.norm_sqr()) / s0, 2.0 * xy.re / s0, -2.0 * xy.im / s0];
    let tn = (t[0] * t[0] + t[1] * t[1] + t[2] * t[2]).sqrt().max(1e-300);
    let d = (s[0] * t[0] + s[1] * t[1] + s[2] * t[2]) / tn;
    d.clamp(-1.0, 1.0).acos().to_degrees()
}

/// Residuals and diagnostics. With `geo` (only when the operands do not need polarization) the rays are
/// traced geometrically: the same residuals, faster, but no polarization diagnostics (NaN).
pub(crate) fn residuals(t: &TraceReq, p: &Prescription, ops: &Operands, ignore_apertures: bool, state: Option<(C, C)>, geo: bool) -> Result<(Vec<f64>, Diag), String> {
    let geo = geo && !needs_polarization(ops);
    let mut q = p.clone();
    if ignore_apertures {
        for (i, row) in q.rows.iter_mut().enumerate() {
            if Some(i) != q.stop {
                row.aperture = Some(Aperture::None);
                row.semi_diameter = None;
            }
        }
    }
    let mut t2 = t.clone();
    t2.prescription = q;
    let sys = t2.prescription.build();
    let rays = t2.rays(&sys, None, true, None)?;
    let ls = sys.image().ok_or("empty system")?.clone();
    let mut cache = PrepCache::new(&sys);
    let n = rays.len();
    let mut land: Vec<Option<(f64, f64)>> = Vec::with_capacity(n);
    // per ray: retardance (deg), diattenuation, leak, unpolarized transmission
    let mut pq: Vec<Option<[f64; 4]>> = Vec::with_capacity(n);
    let mut sq: Vec<Option<f64>> = vec![];
    let st = state.unwrap_or((c(1.0, 0.0), c(0.0, 0.0)));
    let traced = cache.trace_many(&rays.iter().map(|s| s.ray).collect::<Vec<_>>(), geo);
    for (sr, path) in rays.iter().zip(&traced) {
        let ok = path.ok() && !path.hits.is_empty();
        land.push(if ok {
            let l = ls.rotation.transpose() * (path.end.r - ls.origin);
            Some((l.x, l.y))
        } else {
            None
        });
        pq.push(if ok && !geo { Some(ray_pol(path, &sr.ray.k, st)) } else { None });
        if let Some(se) = &ops.state_error {
            sq.push(if ok && !geo { Some(ray_state_err(path, &sr.ray.k, st, &se.target)) } else { None });
        }
    }
    let nf = rays.iter().map(|r| r.field + 1).max().unwrap_or(0);
    let mut cen = vec![(0.0f64, 0.0f64, 0usize); nf];
    for (sr, l) in rays.iter().zip(&land) {
        if let Some((x, y)) = l {
            let c = &mut cen[sr.field];
            c.0 += x;
            c.1 += y;
            c.2 += 1;
        }
    }
    for c in cen.iter_mut() {
        if c.2 > 0 {
            c.0 /= c.2 as f64;
            c.1 /= c.2 as f64;
        }
    }
    let scale = ops.spot_weight * 1000.0 / (n.max(1) as f64).sqrt();
    let mut r = Vec::with_capacity(2 * n + 2);
    let (mut ss, mut ok, mut failed) = (0.0, 0usize, 0usize);
    for (sr, l) in rays.iter().zip(&land) {
        match l {
            Some((x, y)) => {
                let (dx, dy) = (x - cen[sr.field].0, y - cen[sr.field].1);
                r.push(dx * scale);
                r.push(dy * scale);
                ss += dx * dx + dy * dy;
                ok += 1;
            }
            None => {
                r.push(scale);
                r.push(scale);
                failed += 1;
            }
        }
    }
    let efl = analysis::first_order(&sys, t.wl).map(|f| f.efl).filter(|e| e.is_finite());
    if let Some(tg) = ops.efl {
        r.push(match efl {
            Some(e) => (e - tg.value) * tg.weight,
            None => 1e3 * tg.weight,
        });
    }
    let nrows = t2.prescription.rows.len();
    let track: f64 = t2.prescription.rows.iter().take(nrows.saturating_sub(1)).map(|r| r.thickness).sum();
    if let Some(tg) = ops.track_max {
        r.push((track - tg.value).max(0.0) * tg.weight);
    }
    let sn = 1.0 / (n.max(1) as f64).sqrt();
    let pol_ops: [(Option<Target>, usize); 4] = [(ops.retardance, 0), (ops.diattenuation, 1), (ops.leak, 2), (ops.transmission_min, 3)];
    for (tg, k) in pol_ops {
        let Some(tg) = tg else { continue };
        for q in &pq {
            r.push(match q {
                Some(q) => {
                    let x = q[k];
                    let v = match k {
                        2 => (x - tg.value).max(0.0).sqrt(),
                        3 => (tg.value - x).max(0.0),
                        _ => if x.is_finite() { x - tg.value } else { 0.0 },
                    };
                    v * tg.weight * sn
                }
                None => 0.0,
            });
        }
    }
    let (mut s_se, mut n_se) = (0.0, 0usize);
    if let Some(se) = &ops.state_error {
        for q in &sq {
            r.push(match q {
                Some(a) if a.is_finite() => {
                    s_se += a;
                    n_se += 1;
                    (a - se.value).max(0.0) * se.weight * sn
                }
                _ => 0.0,
            });
        }
    }
    let mut custom = vec![];
    if !ops.custom.is_empty() {
        let (vals, res) = custom_values(&ops.custom, p, t.wl)?;
        r.extend(res);
        custom = vals;
    }
    let (mut s_r, mut n_r, mut s_d, mut s_l, mut s_t, mut n_ok) = (0.0, 0usize, 0.0, 0.0, 0.0, 0usize);
    for q in pq.iter().flatten() {
        if q[0].is_finite() {
            s_r += q[0] * q[0];
            n_r += 1;
        }
        s_d += q[1];
        s_l += q[2];
        s_t += q[3];
        n_ok += 1;
    }
    let mean = |s: f64, k: usize| if k > 0 { s / k as f64 } else { f64::NAN };
    let rms_um = if ok > 0 { (ss / ok as f64).sqrt() * 1000.0 } else { f64::NAN };
    Ok((r, Diag { rms_um, efl, track, failed, rays: n, ret_rms_deg: mean(s_r, n_r).sqrt(), dia_mean: mean(s_d, n_ok), leak_mean: mean(s_l, n_ok), t_mean: mean(s_t, n_ok), state_err_mean_deg: mean(s_se, n_se), custom }))
}

/// Solve `A x = b` (n × n) by Gaussian elimination with partial pivoting.
pub fn solve(mut a: Vec<Vec<f64>>, mut b: Vec<f64>) -> Option<Vec<f64>> {
    let n = b.len();
    for col in 0..n {
        let mut piv = col;
        for row in (col + 1)..n {
            if a[row][col].abs() > a[piv][col].abs() {
                piv = row;
            }
        }
        if a[piv][col].abs() < 1e-300 {
            return None;
        }
        a.swap(col, piv);
        b.swap(col, piv);
        for row in (col + 1)..n {
            let f = a[row][col] / a[col][col];
            for k in col..n {
                a[row][k] -= f * a[col][k];
            }
            b[row] -= f * b[col];
        }
    }
    let mut x = vec![0.0; n];
    for row in (0..n).rev() {
        let mut s = b[row];
        for k in (row + 1)..n {
            s -= a[row][k] * x[k];
        }
        x[row] = s / a[row][row];
    }
    Some(x)
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    let mut s = 0.0;
    for i in 0..a.len() {
        s += a[i] * b[i];
    }
    s
}

pub fn run(req: &Value) -> Result<Value, String> {
    let de = |e: serde_json::Error| format!("bad optimize request: {e}");
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(de)?;
    let vars: Vec<VarSpec> = serde_json::from_value(req.get("variables").cloned().unwrap_or(json!([]))).map_err(de)?;
    let ops: Operands = match req.get("operands") {
        Some(v) if !v.is_null() => serde_json::from_value(v.clone()).map_err(de)?,
        _ => Operands::default(),
    };
    let ignore = req.get("ignore_apertures").and_then(|v| v.as_bool()).unwrap_or(true);
    let max_iter = req.get("max_iter").and_then(|v| v.as_u64()).unwrap_or(10) as usize;
    let mut lambda = req.get("lambda").and_then(|v| v.as_f64()).unwrap_or(1e-3);
    if vars.is_empty() {
        return Err("choose at least one variable".into());
    }
    let base = t.prescription.clone();
    let configs: Vec<ConfigSpec> = match req.get("configs") {
        Some(v) if v.as_array().is_some_and(|a| !a.is_empty()) => serde_json::from_value(v.clone()).map_err(de)?,
        _ => vec![ConfigSpec { prescription: base.clone(), operands: None, weight: 1.0 }],
    };
    let nc = configs.len();
    for v in &vars {
        if let Some(k) = v.config {
            if k >= nc {
                return Err(format!("variable refers to configuration {} which does not exist", k + 1));
            }
        }
    }
    let active = req.get("active").and_then(|v| v.as_u64()).map(|k| k as usize).filter(|k| *k < nc).unwrap_or(0);
    let scales: Vec<f64> = vars.iter().map(|v| scale_of(&v.param)).collect::<Result<_, _>>()?;
    let lo: Vec<f64> = vars.iter().zip(&scales).map(|(v, s)| {
        let m = v.min.map(|m| m / s).unwrap_or(f64::NEG_INFINITY);
        if v.param == "layer_nm" { m.max(0.0) } else { m }
    }).collect();
    let hi: Vec<f64> = vars.iter().zip(&scales).map(|(v, s)| v.max.map(|m| m / s).unwrap_or(f64::INFINITY)).collect();
    let clamp = |u: &mut Vec<f64>| {
        for j in 0..u.len() {
            u[j] = u[j].max(lo[j]).min(hi[j]);
        }
    };
    let mut u: Vec<f64> = Vec::with_capacity(vars.len());
    for (v, s) in vars.iter().zip(&scales) {
        u.push(get_var(v.config.map_or(&base, |k| &configs[k].prescription), v)? / s);
    }
    clamp(&mut u);
    let apply = |u: &[f64], k: usize| -> Prescription {
        let mut p = configs[k].prescription.clone();
        for j in 0..u.len() {
            if vars[j].config.is_none_or(|c| c == k) {
                set_var(&mut p, &vars[j], u[j] * scales[j]);
            }
        }
        p
    };
    let state = input_state(req);
    // residuals of every configuration, concatenated; diagnostics per configuration
    // `geo`: Jacobian columns need only the residuals; traced geometrically when no operand needs polarization
    let eval_all_g = |u: &[f64], geo: bool| -> Result<(Vec<f64>, Vec<Diag>), String> {
        let mut r = vec![];
        let mut ds = vec![];
        for (k, c) in configs.iter().enumerate() {
            let (rk, dk) = residuals(&t, &apply(u, k), c.operands.as_ref().unwrap_or(&ops), ignore, state, geo).map_err(|e| if nc > 1 { format!("configuration {}: {e}", k + 1) } else { e })?;
            if c.weight == 1.0 {
                r.extend(rk);
            } else {
                let w = c.weight.max(0.0).sqrt();
                r.extend(rk.into_iter().map(|x| x * w));
            }
            ds.push(dk);
        }
        Ok((r, ds))
    };
    let eval_all = |u: &[f64]| eval_all_g(u, false);
    let eval = |u: &[f64]| eval_all(u).map(|(r, ds)| (r, ds[active].clone(), ds));
    let eval_geo = |u: &[f64]| eval_all_g(u, true).map(|(r, _)| r);
    let (mut r, mut diag, mut diags) = eval(&u)?;
    let diags_start = diags.clone();
    let mut m = dot(&r, &r);
    let m_start = m;
    let diag_start = diag.clone();
    let mut history = vec![m];
    let mut converged = false;
    let mut iterations = 0;
    let mut moved = false;
    let nv = u.len();
    while iterations < max_iter {
        iterations += 1;
        let h = 1e-6;
        // Jacobian columns: one residual evaluation per variable, independent (parallel when worth it)
        let cols = pt_core::par::map_range(nv, |j| -> Result<Vec<f64>, String> {
            let mut u2 = u.clone();
            u2[j] = if u[j] + h > hi[j] { u[j] - h } else { u[j] + h };
            let r2 = eval_geo(&u2)?;
            let du = u2[j] - u[j];
            Ok(r2.iter().zip(&r).map(|(a, b)| (a - b) / du).collect())
        });
        let jac: Vec<Vec<f64>> = cols.into_iter().collect::<Result<Vec<_>, _>>()?; // columns
        let mut a = vec![vec![0.0; nv]; nv];
        let mut g = vec![0.0; nv];
        for i in 0..nv {
            for j in 0..nv {
                a[i][j] = dot(&jac[i], &jac[j]);
            }
            g[i] = dot(&jac[i], &r);
        }
        let mut accepted = false;
        let mut gain = 0.0;
        for _ in 0..12 {
            let mut aa = a.clone();
            for j in 0..nv {
                aa[j][j] += lambda * a[j][j].max(1e-12);
            }
            let neg_g: Vec<f64> = g.iter().map(|x| -x).collect();
            let Some(delta) = solve(aa, neg_g) else {
                lambda *= 4.0;
                continue;
            };
            let mut un: Vec<f64> = u.iter().zip(&delta).map(|(a, d)| a + d).collect();
            clamp(&mut un);
            if let Ok(rn) = eval_geo(&un) {
                let mn = dot(&rn, &rn);
                if mn < m {
                    gain = m - mn;
                    u = un;
                    r = rn;
                    moved = true;
                    m = mn;
                    lambda = (lambda / 3.0).max(1e-12);
                    accepted = true;
                    break;
                }
            }
            lambda *= 4.0;
        }
        history.push(m);
        if !accepted || gain <= 1e-7 * (m + gain) {
            converged = true;
            break;
        }
    }
    // steps were traced geometrically when no operand needs polarization: diagnostics from one full trace at the end
    if moved {
        let (_, d, ds) = eval(&u)?;
        diag = d;
        diags = ds;
    }
    let values: Vec<Value> = vars.iter().zip(&u).zip(&scales).map(|((v, x), s)| {
        let mut o = json!({"row": v.row, "param": v.param, "value": x * s});
        if let Some(k) = v.layer {
            o["layer"] = json!(k);
        }
        if let Some(k) = v.term {
            o["term"] = json!(k);
        }
        if let Some(k) = v.config {
            o["config"] = json!(k);
        }
        o
    }).collect();
    let dj = |d: &Diag| json!({"rms_um": d.rms_um, "efl": d.efl, "track": d.track, "failed": d.failed, "rays": d.rays,
        "ret_rms_deg": d.ret_rms_deg, "dia_mean": d.dia_mean, "leak_mean": d.leak_mean, "t_mean": d.t_mean, "state_err_mean_deg": d.state_err_mean_deg, "custom": d.custom.iter().map(|x| if x.is_finite() { json!(x) } else { Value::Null }).collect::<Vec<_>>()});
    let mut out = json!({"variables": values, "merit_start": m_start, "merit": m, "history": history, "lambda": lambda,
        "iterations": iterations, "converged": converged, "start": dj(&diag_start), "now": dj(&diag)});
    if req.get("configs").and_then(|v| v.as_array()).is_some_and(|a| !a.is_empty()) {
        out["configs"] = json!(diags_start.iter().zip(&diags).map(|(a, b)| json!({"start": dj(a), "now": dj(b)})).collect::<Vec<_>>());
        out["active"] = json!(active);
    }
    Ok(out)
}
