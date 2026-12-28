//! Local lens optimization: damped least squares (Levenberg–Marquardt), a
//! dogleg trust region, and the Nelder–Mead simplex.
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
//! * `min_center_glass`, `min_edge_glass`, `min_center_air`, `min_edge_air`:
//!   `max(0, limit − thickness)·weight` (mm) for every space filled with glass
//!   (index above 1.01 at `wl`) or air, measured along the light (so a space
//!   after a mirror counts positive); edges between the two surfaces at their
//!   own semi-diameters (spaces with none, and the one before the image, have no
//!   edge);
//! * `field_weights`, `wavelength_weights`: relative weights w ≥ 0 of the
//!   source's fields and the request's wavelengths, one each: every per-ray
//!   residual's square is multiplied by the ray's w (field × wavelength) over
//!   the mean w, the centroids are weighted by it too, and the reported
//!   `rms_um` is the weighted RMS;
//! * polarization, one residual per launched ray, each scaled by `weight / √N`
//!   (so each part is `weight² · mean(…)²` over the rays; a ray that fails adds 0,
//!   the spot term already penalizes it):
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
//! `a4`, `a6`, … `a20` (even-asphere terms of a standard surface), `curvature_x`
//! and `conic_x` (the x section of a biconic one), `tilt` and `decenter` (`term` = axis; tilts in degrees,
//! so an element can be clocked), `crystal_euler` (`term` 0–2, the crystal's
//! orientation angles: a waveplate's axis), and `layer_nm` (physical thickness of top-level layer
//! `layer` of the row's coating, ≥ 0; a quarter-wave layer is converted to nm;
//! `tied` lists other `[row, layer]` pairs given the same value),
//! each with optional bounds.
//!
//! **Algorithms** (`algorithm`), all in scaled variables (`u = x / scale`):
//! * `dls` (default): the Jacobian by forward differences (backward at an
//!   upper bound; `jacobian: "central"` for central differences where both
//!   sides are inside the bounds); each iteration solves
//!   `(JᵀJ + λ·diag JᵀJ) δ = −Jᵀr` on the free variables by Gaussian elimination
//!   with partial pivoting, accepts the step if `M` falls (λ ÷ 3) or retries
//!   with λ × 4, and stops when an iteration lowers `M` by less than one part
//!   in 10⁷ (or no step helps).
//! * `trust_region`: Powell's dogleg between the Cauchy point and the
//!   Gauss–Newton step inside a radius (`radius`, default 1), grown or shrunk
//!   by the ratio of actual to predicted reduction.
//! * `nelder_mead`: the derivative-free simplex (initial size `simplex`,
//!   coefficients 1, 2, ½, ½), with a budget of `max_iter·(n+1)` evaluations.
//!
//! Bounds: points are clamped into the box. In `dls` and `trust_region` a
//! variable at a bound whose gradient pushes outward (by more than 10⁻⁶ of the
//! largest gradient component) is held for that step (an active set), so the
//! others still move.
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
#[serde(deny_unknown_fields)]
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
    /// Tolerancing compensators only: the adjustment step (a shim kit); the optimizer ignores it.
    #[serde(default)]
    pub step: Option<f64>,
}

/// One configuration of a multi-configuration optimization.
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
#[serde(deny_unknown_fields)]
pub struct Target {
    pub value: f64,
    #[serde(default = "one")]
    pub weight: f64,
}
fn one() -> f64 {
    1.0
}

/// A user-defined operand: any (non-optimizing) command, evaluated on the
/// design being optimized, and a number picked from its output.
#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct CustomOp {
    /// The request; `prescription` is replaced by the design under test and
    /// `wl` defaults to the optimization's.
    pub cmd: Value,
    /// Path into the output: keys and indices, e.g. `planes[-1].power`,
    /// `fields[*].rms_um` (`*` takes every element, negative indices count
    /// from the end; a final array contributes all its numbers).
    pub path: String,
    /// How several picked numbers become one: mean (default), max, min, sum, rms, maxabs.
    #[serde(default)]
    pub agg: Option<String>,
    /// `target` (default), `min` (penalize below value) or `max` (above value).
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

/// Request fields a custom operand's command inherits from the optimization
/// when it does not set them itself: the beam, the wavelengths and the input
/// polarization. Without them a command such as `spots` would trace its
/// default single ray and the operand would read a constant.
pub(crate) const CUSTOM_INHERIT: [&str; 3] = ["source", "wavelengths", "polarization"];

/// The inherited fields present in an optimization request.
pub(crate) fn custom_context(req: &Value) -> Value {
    let mut o = json!({});
    for k in CUSTOM_INHERIT {
        if let Some(v) = req.get(k).filter(|v| !v.is_null()) {
            o[k] = v.clone();
        }
    }
    o
}

/// Values of the custom operands for design `p` (NaN where the command failed
/// or the path gave nothing), their residuals, and a note for each operand
/// that gave no value. Identical requests are run once.
pub(crate) fn custom_values(ops: &[CustomOp], p: &Prescription, wl: f64, ctx: &Value) -> Result<(Vec<f64>, Vec<f64>, Vec<String>), String> {
    let pv = serde_json::to_value(p).map_err(|e| e.to_string())?;
    let mut cache: Vec<(String, Result<Value, String>)> = vec![];
    let (mut vals, mut res, mut notes) = (vec![], vec![], vec![]);
    for (k, op) in ops.iter().enumerate() {
        let name = op.cmd.get("cmd").and_then(|c| c.as_str()).ok_or(format!("custom operand {}: the request has no cmd", k + 1))?;
        if NO_NEST.contains(&name) {
            return Err(format!("custom operand {}: '{name}' cannot be used inside an optimization", k + 1));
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
                for f in CUSTOM_INHERIT {
                    if r.get(f).is_none_or(|w| w.is_null()) {
                        if let Some(x) = ctx.get(f) {
                            r[f] = x.clone();
                        }
                    }
                }
                let o = match crate::run_value(&r) {
                    Ok(o) => match o.get("error") {
                        Some(e) => Err(e.as_str().unwrap_or("error").to_string()),
                        None => Ok(o),
                    },
                    Err(e) => Err(e),
                };
                cache.push((key, o.clone()));
                o
            }
        };
        let v = match &out {
            Ok(o) => {
                let v = aggregate(&pick(o, &op.path)?, op.agg.as_deref().unwrap_or("mean"))?;
                if v.is_none() {
                    notes.push(format!("custom operand {} ({} → {}): the path matched no number, so it adds a constant 1000 × weight", k + 1, name, op.path));
                }
                v
            }
            Err(e) => {
                notes.push(format!("custom operand {} ({} → {}): the command failed ({e}), so it adds a constant 1000 × weight", k + 1, name, op.path));
                None
            }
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
    Ok((vals, res, notes))
}

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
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
    /// Least center and edge thickness of glass and of air spaces (mm).
    #[serde(default)]
    pub min_center_glass: Option<Target>,
    #[serde(default)]
    pub min_edge_glass: Option<Target>,
    #[serde(default)]
    pub min_center_air: Option<Target>,
    #[serde(default)]
    pub min_edge_air: Option<Target>,
    /// Relative weight of each field of the source, and of each wavelength.
    #[serde(default)]
    pub field_weights: Option<Vec<f64>>,
    #[serde(default)]
    pub wavelength_weights: Option<Vec<f64>>,
}

/// `state_error`: target Stokes direction (s₁, s₂, s₃), allowed angle on the sphere (deg) and weight.
#[derive(Deserialize, Clone, Copy)]
#[serde(deny_unknown_fields)]
pub struct StateTarget {
    pub target: [f64; 3],
    #[serde(default)]
    pub value: f64,
    #[serde(default = "one")]
    pub weight: f64,
}
impl Default for Operands {
    fn default() -> Self {
        Operands { spot_weight: 1.0, efl: None, track_max: None, retardance: None, diattenuation: None, leak: None, transmission_min: None, state_error: None, custom: vec![],
            min_center_glass: None, min_edge_glass: None, min_center_air: None, min_edge_air: None, field_weights: None, wavelength_weights: None }
    }
}

/// Even-asphere variables: a4 … a20 and their scales.
const ASPHERE: [(&str, f64); 9] = [("a4", 1e-5), ("a6", 1e-8), ("a8", 1e-11), ("a10", 1e-14), ("a12", 1e-17), ("a14", 1e-20), ("a16", 1e-23), ("a18", 1e-26), ("a20", 1e-29)];

pub(crate) fn scale_of(param: &str) -> Result<f64, String> {
    Ok(match param {
        "curvature" | "curvature_x" => 0.01,
        "thickness" => 1.0,
        "conic" | "conic_x" => 1.0,
        "layer_nm" => 10.0,
        "zernike" | "qcon" => 1e-3,
        "poly" => 1e-5,
        "tilt" => 0.1,
        "decenter" => 0.01,
        "crystal_euler" => 1.0,
        other => return ASPHERE.iter().find(|a| a.0 == other).map(|a| a.1).ok_or(format!("unknown variable '{other}'")),
    })
}

fn asph_index(param: &str) -> Option<usize> {
    ASPHERE.iter().position(|a| a.0 == param)
}

/// Sag of a row's surface at (x, y) in its own frame, from its prescription (a triangle mesh counts as flat, and a
/// sphere or conic is held at its edge beyond it, so a merit made of it stays continuous).
fn row_sag(r: &RowSpec, x: f64, y: f64) -> f64 {
    let cv = |r: Option<f64>| r.filter(|x| x.is_finite() && *x != 0.0).map(|x| 1.0 / x).unwrap_or(0.0);
    if r.kind == SurfaceKind::Mesh {
        return 0.0;
    }
    let cy = cv(r.radius);
    let (cx, kx) = if r.kind == SurfaceKind::Biconic { (cv(r.radius_x), r.conic_x) } else { (cy, r.conic) };
    let (x2, y2) = (x * x, y * y);
    let rad = 1.0 - (1.0 + kx) * cx * cx * x2 - (1.0 + r.conic) * cy * cy * y2;
    let mut z = (cx * x2 + cy * y2) / (1.0 + rad.max(0.0).sqrt());
    let norm = r.norm_radius.filter(|r| *r > 0.0).or(r.semi_diameter).unwrap_or(1.0);
    match r.kind {
        SurfaceKind::Standard => {
            let r2 = x2 + y2;
            let mut q = r2 * r2;
            for a in &r.asphere {
                z += a * q;
                q *= r2;
            }
        }
        SurfaceKind::Polynomial => {
            for t in &r.poly {
                z += t[2] * x.powi(t[0] as i32) * y.powi(t[1] as i32);
            }
        }
        SurfaceKind::Zernike => z += pt_core::freeform::zernike_sag(&r.zernike, norm, r.zernike_set.as_deref() == Some("standard"), x, y).0,
        SurfaceKind::Qcon => z += pt_core::freeform::qcon_sag(&r.qcon, norm, x, y).0,
        _ => {}
    }
    z
}

/// The space after a row: glass or air, and its thickness along the light at the center and (least of four points)
/// at the edge, each surface taken at its own semi-diameter as the design review does.
pub(crate) struct Gap {
    pub row: usize,
    pub glass: bool,
    pub center: f64,
    pub edge: Option<f64>,
}

pub(crate) fn gaps(p: &Prescription, wl: f64) -> Vec<Gap> {
    let seq: Vec<usize> = (0..p.rows.len()).filter(|i| !p.rows[*i].nonsequential).collect();
    let sd = |r: &RowSpec| r.clear_aperture().extent().map(|(a, b)| a.max(b)).filter(|h| *h > 0.0 && h.is_finite());
    let mut dir = 1.0;
    let mut glass = p.ambient.index(wl).re > 1.01;
    let mut out = vec![];
    for (j, w) in seq.windows(2).enumerate() {
        let (a, b) = (&p.rows[w[0]], &p.rows[w[1]]);
        if a.mirror || a.follow == Follow::Fold || a.surface_mode == Some(pt_core::surface::Behaviour::Reflect) {
            dir = -dir; // the medium stays the one before the mirror
        } else {
            glass = a.material.index(wl).re > 1.01;
        }
        if b.global.is_some() {
            continue; // placed absolutely: the thickness does not set the space
        }
        let edge = match (sd(a), sd(b)) {
            _ if j + 2 == seq.len() => None,
            (None, None) => None,
            (ha, hb) => {
                let (ha, hb) = (ha.or(hb).unwrap(), hb.or(ha).unwrap());
                Some([(0.0, 1.0), (1.0, 0.0), (0.0, -1.0), (-1.0, 0.0)].iter().map(|(x, y)| dir * (a.thickness + row_sag(b, x * hb, y * hb) - row_sag(a, x * ha, y * ha))).fold(f64::INFINITY, f64::min))
            }
        };
        out.push(Gap { row: w[0], glass, center: dir * a.thickness, edge });
    }
    out
}

/// What a finished design's spaces need said about them: limits it does not meet, and surfaces that have crossed.
fn gap_notes(start: &Prescription, p: &Prescription, ops: &Operands, wl: f64) -> Vec<String> {
    let before = gaps(start, wl);
    let mut out = vec![];
    for (g, g0) in gaps(p, wl).iter().zip(&before) {
        let what = if g.glass { "glass" } else { "air" };
        let limits = if g.glass { [ops.min_center_glass, ops.min_edge_glass] } else { [ops.min_center_air, ops.min_edge_air] };
        for (k, (now, was, lim)) in [(Some(g.center), Some(g0.center), limits[0]), (g.edge, g0.edge, limits[1])].into_iter().enumerate() {
            let Some(now) = now else { continue };
            let place = if k == 0 { "center" } else { "edge" };
            if let Some(l) = lim.filter(|l| now < l.value - 0.01) {
                out.push(format!("the {what} after row {} is {now:.3} mm at the {place}, below the {} mm limit: raise the limit's weight", g.row + 1, l.value));
            } else if now < -1e-6 && was.is_none_or(|w| (w - now).abs() > 1e-9) {
                out.push(format!("the {what} after row {} is {now:.3} mm at the {place}: its surfaces cross, so it cannot be built. Set a minimum on the thickness or a min_{place}_{what} limit", g.row + 1));
            }
        }
    }
    out
}

pub fn get_var(p: &Prescription, v: &VarSpec) -> Result<f64, String> {
    let r = p.rows.get(v.row).ok_or_else(|| format!("variable refers to row {} which does not exist", v.row + 1))?;
    Ok(match v.param.as_str() {
        "curvature" => r.radius.filter(|x| x.is_finite() && *x != 0.0).map(|x| 1.0 / x).unwrap_or(0.0),
        "thickness" => r.thickness,
        "conic" => r.conic,
        "curvature_x" | "conic_x" if r.kind != SurfaceKind::Biconic => return Err(format!("{} varies the x section of a biconic surface; row {} is not one", v.param, v.row + 1)),
        "curvature_x" => r.radius_x.filter(|x| x.is_finite() && *x != 0.0).map(|x| 1.0 / x).unwrap_or(0.0),
        "conic_x" => r.conic_x,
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
        p => {
            let i = asph_index(p).ok_or(format!("unknown variable '{p}'"))?;
            if r.kind != SurfaceKind::Standard {
                return Err(format!("{p} is a term of a standard (even-asphere) surface; row {} is not one", v.row + 1));
            }
            r.asphere.get(i).copied().unwrap_or(0.0)
        }
    })
}

pub fn set_var(p: &mut Prescription, v: &VarSpec, value: f64) {
    let r = &mut p.rows[v.row];
    match v.param.as_str() {
        "curvature" => r.radius = if value.abs() < 1e-15 { None } else { Some(1.0 / value) },
        "thickness" => r.thickness = value,
        "conic" => r.conic = value,
        "curvature_x" => r.radius_x = if value.abs() < 1e-15 { None } else { Some(1.0 / value) },
        "conic_x" => r.conic_x = value,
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
    /// Custom operands that gave no value (why).
    pub notes: Vec<String>,
}

/// The end of a ray's polarization trace: cumulative PRT and Q matrices, the
/// incident basis of its first hit and the exit basis of its last, flux factor
/// and exit direction. From the full tracer or the batch tracer.
pub(crate) struct PolEnd {
    pub prt: CM3,
    pub q: M3,
    pub first: prt::Basis,
    pub last: prt::Basis,
    pub flux: f64,
    pub k_end: V3,
}

impl PolEnd {
    /// From a ray of the full tracer (which must have hits).
    pub fn from_path(path: &pt_core::ray::RayPath) -> PolEnd {
        let h = path.hits.last().unwrap();
        PolEnd { prt: h.prt_cum, q: h.q_cum, first: path.hits[0].basis_in, last: h.basis_out, flux: h.flux_factor_cum, k_end: path.end.k }
    }
    /// From a ray of the batch tracer (which must have hits).
    pub fn from_batch(r: &pt_core::batch::BatchRay, b: &pt_core::batch::BatchPol) -> PolEnd {
        let v = |a: &[(f64, f64); 3]| V3::new(a[0].0 + a[0].1, a[1].0 + a[1].1, a[2].0 + a[2].1);
        let basis = |s: &[(f64, f64); 3], p: &[(f64, f64); 3]| {
            let (s, p) = (v(s), v(p));
            prt::Basis { s, p, k: s.cross(&p) }
        };
        PolEnd {
            prt: CM3::from_fn(|i, j| c(b.prt[3 * i + j][0].0 + b.prt[3 * i + j][0].1, b.prt[3 * i + j][1].0 + b.prt[3 * i + j][1].1)),
            q: M3::from_fn(|i, j| b.q[3 * i + j].0 + b.q[3 * i + j].1),
            first: basis(&b.s_in, &b.p_in),
            last: basis(&b.s_out, &b.p_out),
            flux: b.flux.0 + b.flux.1,
            k_end: v(&r.k),
        }
    }
    pub fn jones(&self) -> CM2 {
        prt::jones_from_prt(&self.prt, &self.first, &self.last)
    }
}

/// Polarization figures of one traced ray: retardance
/// with the geometric rotation removed (deg, NaN where undefined),
/// diattenuation, cross-polarized leak for input state `st` on the transverse
/// basis of `k0`, and unpolarized transmission.
pub(crate) fn ray_pol(pe: &PolEnd, k0: &V3, st: (C, C)) -> [f64; 4] {
    let m = cm(&pe.q.transpose()) * pe.prt;
    let ret = pol::retardance(&prt::jones_from_prt(&m, &pe.first, &pe.first)).to_degrees();
    let (x, y) = transverse_basis(k0);
    let e_in = cv(&x) * st.0 + cv(&y) * st.1;
    let e = pe.prt * e_in;
    let mut ov = c(0.0, 0.0);
    let (mut ne, mut ni) = (0.0, 0.0);
    for i in 0..3 {
        let mut zi = c(0.0, 0.0);
        for j in 0..3 {
            zi += e_in[j] * pe.q[(i, j)];
        }
        ov += zi.conj() * e[i];
        ne += e[i].norm_sqr();
        ni += zi.norm_sqr();
    }
    let leak = if ne > 0.0 && ni > 0.0 { (1.0 - ov.norm_sqr() / (ne * ni)).max(0.0) } else { 0.0 };
    let j = pe.jones();
    [if ret.is_finite() { ret } else { f64::NAN }, pol::diattenuation(&j), leak, pol::mean_intensity(&j) * pe.flux]
}

/// Residual vector and diagnostics for prescription `p` traced with the source
/// of `t`.
/// Does a merit function need the polarization of the rays (otherwise a geometric trace gives the same residuals)?
pub(crate) fn needs_polarization(ops: &Operands) -> bool {
    ops.retardance.is_some() || ops.diattenuation.is_some() || ops.leak.is_some() || ops.transmission_min.is_some() || ops.state_error.is_some()
}

/// Angle (deg) on the Poincaré sphere between a ray's output state (input `st`
/// on the transverse basis of `k0`, output on that of the exit direction) and `t`.
pub(crate) fn ray_state_err(pe: &PolEnd, k0: &V3, st: (C, C), t: &[f64; 3]) -> f64 {
    let (x, y) = transverse_basis(k0);
    let e_in = cv(&x) * st.0 + cv(&y) * st.1;
    let e = pe.prt * e_in;
    let (xo, yo) = transverse_basis(&pe.k_end);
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
/// A system and its rays, ready to trace for the merit.
pub(crate) struct Setup {
    t2: TraceReq,
    sys: System,
    rays: Vec<SrcRay>,
    /// The image surface.
    ls: pt_core::surface::Surface,
}

/// Build the system the merit is traced through (apertures dropped except the
/// stop when `ignore_apertures`) and launch its rays.
pub(crate) fn setup(t: &TraceReq, p: &Prescription, ignore_apertures: bool) -> Result<Setup, String> {
    let (t2, sys) = setup_system(t, p, ignore_apertures);
    setup_rays(t2, sys)
}

/// The request and system `setup` traces (apertures removed but the stop's, as asked).
fn setup_system(t: &TraceReq, p: &Prescription, ignore_apertures: bool) -> (TraceReq, pt_core::system::System) {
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
    (t2, sys)
}

fn setup_rays(t2: TraceReq, sys: pt_core::system::System) -> Result<Setup, String> {
    let rays = t2.rays(&sys, None, true, None)?;
    let ls = sys.image().ok_or("empty system")?.clone();
    Ok(Setup { t2, sys, rays, ls })
}

/// Residuals and diagnostics (see the module documentation), traced with the full tracer.
pub(crate) fn residuals(t: &TraceReq, p: &Prescription, ops: &Operands, ignore_apertures: bool, state: Option<(C, C)>, geo: bool, ctx: &Value) -> Result<(Vec<f64>, Diag), String> {
    let geo = geo && !needs_polarization(ops);
    let su = setup(t, p, ignore_apertures)?;
    let (sys, rays, ls) = (&su.sys, &su.rays, &su.ls);
    let mut cache = PrepCache::new(sys);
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
        let pe = (ok && !geo).then(|| PolEnd::from_path(path));
        pq.push(pe.as_ref().map(|pe| ray_pol(pe, &sr.ray.k, st)));
        if let Some(se) = &ops.state_error {
            sq.push(pe.as_ref().map(|pe| ray_state_err(pe, &sr.ray.k, st, &se.target)));
        }
    }
    finish(t, p, &su, ops, &land, &pq, &sq, ctx)
}

/// Two evaluations (residuals and diagnostics) agree to 1e-8, relative (NaN matches NaN).
fn same_residuals(a: &(Vec<f64>, Diag), b: &(Vec<f64>, Diag)) -> bool {
    let near = |x: f64, y: f64| (x.is_nan() && y.is_nan()) || (x - y).abs() <= 1e-8 * (1.0 + x.abs().max(y.abs()));
    let (da, db) = (&a.1, &b.1);
    a.0.len() == b.0.len()
        && a.0.iter().zip(&b.0).all(|(x, y)| near(*x, *y))
        && da.failed == db.failed
        && da.rays == db.rays
        && da.efl.is_some() == db.efl.is_some()
        && near(da.efl.unwrap_or(0.0), db.efl.unwrap_or(0.0))
        && [(da.rms_um, db.rms_um), (da.track, db.track), (da.ret_rms_deg, db.ret_rms_deg), (da.dia_mean, db.dia_mean), (da.leak_mean, db.leak_mean), (da.t_mean, db.t_mean), (da.state_err_mean_deg, db.state_err_mean_deg)].iter().all(|(x, y)| near(*x, *y))
        && da.custom.len() == db.custom.len()
        && da.custom.iter().zip(&db.custom).all(|(x, y)| near(*x, *y))
        && da.notes == db.notes
}

/// The batch tracer the merit is traced with (`backend`, `precision`), if the request names one.
#[derive(Clone, Copy)]
pub(crate) struct BatchMode {
    pub gpu: bool,
    pub precision: pt_core::hprec::Precision,
    /// Aim the rays at the stop on the GPU too (`gpu_aim`, default false).
    pub aim: bool,
}

/// Residuals of many systems (each a prescription and its operands), traced
/// together: with the full tracer one after another (in parallel), with a batch
/// tracer in one call, so a GPU gets every system of a Jacobian in one launch.
#[allow(clippy::too_many_arguments)]
pub(crate) fn residuals_many(t: &TraceReq, items: &[(Prescription, &Operands)], ignore_apertures: bool, state: Option<(C, C)>, geo: bool, ctx: &Value, mode: Option<BatchMode>) -> Vec<Result<(Vec<f64>, Diag), String>> {
    let Some(mode) = mode else {
        return pt_core::par::map(items, |(p, ops)| residuals(t, p, ops, ignore_apertures, state, geo, ctx));
    };
    // build every system and its batch form (one per wavelength), then trace them all at once
    struct Job {
        su: Setup,
        /// Per wavelength: the batch system and the indices of its rays.
        parts: Vec<(pt_core::batch::BatchSystem, Vec<usize>, Vec<pt_core::ray::Ray>)>,
        /// Traced with polarization.
        pol: bool,
    }
    // polarization where the full tracer would trace it: always for polarization operands, else
    // unless `geo` (the diagnostics), as far as the batch tracer can (else those stay NaN)
    // on the GPU, every candidate's rays are aimed at the stop together first (one launch per Newton round)
    let mut t_gpu;
    let t = if mode.gpu && mode.aim {
        t_gpu = t.clone();
        t_gpu.aim_gpu = true;
        &t_gpu
    } else {
        t
    };
    let systems: Vec<(TraceReq, pt_core::system::System)> = pt_core::par::map(items, |(p, _)| setup_system(t, p, ignore_apertures));
    if mode.gpu && mode.aim {
        crate::prefetch_aims(&systems.iter().map(|(t2, sys)| (t2, sys)).collect::<Vec<_>>(), true, None);
    }
    let built: Vec<Result<Job, String>> = pt_core::par::map_range(items.len(), |k| {
        let ops = items[k].1;
        let su = setup_rays(systems[k].0.clone(), systems[k].1.clone())?;
        let mut wls: Vec<f64> = vec![];
        for r in &su.rays {
            if !wls.contains(&r.ray.wavelength_um) {
                wls.push(r.ray.wavelength_um);
            }
        }
        let mut parts = vec![];
        for wl in wls {
            let b = pt_core::batch::BatchSystem::new(&su.sys.prepare(wl))?;
            let idx: Vec<usize> = (0..su.rays.len()).filter(|i| su.rays[*i].ray.wavelength_um == wl).collect();
            let rays = idx.iter().map(|i| su.rays[*i].ray).collect();
            parts.push((b, idx, rays));
        }
        let need = needs_polarization(ops);
        if need {
            if let Some(why) = parts.iter().find_map(|(b, _, _)| b.pol_unsupported.clone()) {
                return Err(why);
            }
        }
        let pol = need || (!geo && parts.iter().all(|(b, _, _)| b.pol_unsupported.is_none()));
        Ok(Job { su, parts, pol })
    });
    // what each traced ray becomes as it is traced or read back: where it lands (image frame)
    // and, traced with its polarization, its figures
    #[derive(Clone, Copy)]
    struct Got {
        land: Option<(f64, f64)>,
        pq: Option<[f64; 4]>,
        sq: Option<f64>,
    }
    let st = state.unwrap_or((c(1.0, 0.0), c(0.0, 0.0)));
    // two calls at most: the systems traced with polarization, and those without
    let mut traced_pol = vec![];
    let mut traced_geo = vec![];
    for want in [true, false] {
        // each job's system (item) and the indices of its rays there
        let ctxs: Vec<(usize, &[usize])> = built
            .iter()
            .enumerate()
            .filter_map(|(k, j)| j.as_ref().ok().filter(|j| j.pol == want).map(|j| (k, j)))
            .flat_map(|(k, j)| j.parts.iter().map(move |(_, idx, _)| (k, idx.as_slice())))
            .collect();
        let jobs: Vec<(&pt_core::batch::BatchSystem, &[pt_core::ray::Ray])> = built.iter().flatten().filter(|j| j.pol == want).flat_map(|j| j.parts.iter().map(|(b, _, r)| (b, r.as_slice()))).collect();
        if jobs.is_empty() {
            continue;
        }
        let r = crate::batch::trace_jobs_map(mode.gpu, mode.precision, &jobs, want, |jn, i, r, bp| {
            let (k, idx) = ctxs[jn];
            let Ok(job) = &built[k] else { unreachable!("only built systems are traced") };
            let mut g = Got { land: None, pq: None, sq: None };
            if let Some(bp) = bp.filter(|b| b.hit && r.stop == pt_core::batch::Stop::Ok) {
                let pe = PolEnd::from_batch(r, bp);
                let k0 = &job.su.rays[idx[i]].ray.k;
                g.pq = Some(ray_pol(&pe, k0, st));
                if let Some(se) = &items[k].1.state_error {
                    g.sq = Some(ray_state_err(&pe, k0, st, &se.target));
                }
            }
            if r.stop == pt_core::batch::Stop::Ok {
                // relative to the image vertex before rounding to f64 (keeps the low words of a dd/qf128 position)
                let ls = &job.su.ls;
                let d = V3::new((r.r[0].0 - ls.origin.x) + r.r[0].1, (r.r[1].0 - ls.origin.y) + r.r[1].1, (r.r[2].0 - ls.origin.z) + r.r[2].1);
                let l = ls.rotation.transpose() * d;
                g.land = Some((l.x, l.y));
            }
            g
        });
        match r {
            Ok(v) => *(if want { &mut traced_pol } else { &mut traced_geo }) = v,
            Err(e) => return items.iter().map(|_| Err(e.clone())).collect(),
        }
    }
    // hand each system its traced parts (in call order), then finish the systems in parallel
    let (mut it_pol, mut it_geo) = (traced_pol.into_iter(), traced_geo.into_iter());
    let jobs: Vec<Result<(Job, Vec<Vec<Got>>), String>> = built
        .into_iter()
        .map(|job| {
            job.map(|j| {
                let parts: Vec<Vec<Got>> = j.parts.iter().map(|_| if j.pol { it_pol.next() } else { it_geo.next() }.unwrap_or_default()).collect();
                (j, parts)
            })
        })
        .collect();
    pt_core::par::map_range(items.len(), |k| {
        let (p, ops) = (&items[k].0, items[k].1);
        let (job, parts) = match &jobs[k] {
            Ok(j) => j,
            Err(e) => return Err(e.clone()),
        };
        let n = job.su.rays.len();
        let mut land: Vec<Option<(f64, f64)>> = vec![None; n];
        let mut pq: Vec<Option<[f64; 4]>> = vec![None; n];
        let mut sq: Vec<Option<f64>> = if ops.state_error.is_some() { vec![None; n] } else { vec![] };
        for ((_, idx, _), got) in job.parts.iter().zip(parts) {
            for (i, g) in idx.iter().zip(got) {
                land[*i] = g.land;
                pq[*i] = g.pq;
                if let Some(s) = sq.get_mut(*i) {
                    *s = g.sq;
                }
            }
        }
        finish(t, p, &job.su, ops, &land, &pq, &sq, ctx)
    })
}

/// Each ray's weight (field × wavelength) over the mean weight, or `None` when the operands give no weights.
fn ray_weights(ops: &Operands, rays: &[SrcRay], nf: usize, wls: &[f64]) -> Result<Option<Vec<f64>>, String> {
    if ops.field_weights.is_none() && ops.wavelength_weights.is_none() {
        return Ok(None);
    }
    for (name, w, n, what) in [("field_weights", &ops.field_weights, nf, "field"), ("wavelength_weights", &ops.wavelength_weights, wls.len(), "wavelength")] {
        let Some(w) = w else { continue };
        if w.len() != n {
            return Err(format!("{name}: {} weights for {n} {what}s; give one for each", w.len()));
        }
        if w.iter().any(|x| !(x.is_finite() && *x >= 0.0)) {
            return Err(format!("{name}: weights must be numbers ≥ 0"));
        }
    }
    let w: Vec<f64> = rays.iter().map(|r| {
        let f = ops.field_weights.as_ref().map_or(1.0, |w| w[r.field]);
        let l = ops.wavelength_weights.as_ref().map_or(1.0, |w| wls.iter().position(|x| *x == r.ray.wavelength_um).map_or(1.0, |i| w[i]));
        f * l
    }).collect();
    let mean = w.iter().sum::<f64>() / w.len().max(1) as f64;
    if !(mean > 0.0) {
        return Err("the field and wavelength weights leave no ray with a weight above 0".into());
    }
    Ok(Some(w.into_iter().map(|x| x / mean).collect()))
}

/// The residuals from where the rays landed (and their polarization figures, when traced).
#[allow(clippy::too_many_arguments)]
fn finish(t: &TraceReq, p: &Prescription, su: &Setup, ops: &Operands, land: &[Option<(f64, f64)>], pq: &[Option<[f64; 4]>], sq: &[Option<f64>], ctx: &Value) -> Result<(Vec<f64>, Diag), String> {
    let (sys, rays, t2) = (&su.sys, &su.rays, &su.t2);
    let n = rays.len();
    let nf = rays.iter().map(|r| r.field + 1).max().unwrap_or(0);
    let weights = ray_weights(ops, rays, nf, &t.wavelengths())?;
    // weight of ray i, and what its residuals are multiplied by
    let wt = |i: usize| weights.as_ref().map_or(1.0, |w| w[i]);
    let rt = |i: usize| weights.as_ref().map_or(1.0, |w| w[i].sqrt());
    let mut cen = vec![(0.0f64, 0.0f64, 0.0f64); nf];
    for (i, (sr, l)) in rays.iter().zip(land).enumerate() {
        if let Some((x, y)) = l {
            let (c, w) = (&mut cen[sr.field], wt(i));
            c.0 += w * x;
            c.1 += w * y;
            c.2 += w;
        }
    }
    for c in cen.iter_mut() {
        if c.2 > 0.0 {
            c.0 /= c.2;
            c.1 /= c.2;
        }
    }
    let scale = ops.spot_weight * 1000.0 / (n.max(1) as f64).sqrt();
    let mut r = Vec::with_capacity(2 * n + 2);
    let (mut ss, mut ok, mut failed) = (0.0, 0.0f64, 0usize);
    for (i, (sr, l)) in rays.iter().zip(land).enumerate() {
        let scale = scale * rt(i);
        match l {
            Some((x, y)) => {
                let (dx, dy) = (x - cen[sr.field].0, y - cen[sr.field].1);
                r.push(dx * scale);
                r.push(dy * scale);
                ss += wt(i) * (dx * dx + dy * dy);
                ok += wt(i);
            }
            None => {
                r.push(scale);
                r.push(scale);
                failed += 1;
            }
        }
    }
    let efl = analysis::first_order(sys, t.wl).map(|f| f.efl).filter(|e| e.is_finite());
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
    if [ops.min_center_glass, ops.min_edge_glass, ops.min_center_air, ops.min_edge_air].iter().any(|o| o.is_some()) {
        // from `p`: the traced copy has its apertures (so its edges) removed
        for g in gaps(p, t.wl) {
            let (c, e) = if g.glass { (ops.min_center_glass, ops.min_edge_glass) } else { (ops.min_center_air, ops.min_edge_air) };
            if let Some(tg) = c {
                r.push((tg.value - g.center).max(0.0) * tg.weight);
            }
            if let (Some(tg), Some(edge)) = (e, g.edge) {
                r.push((tg.value - edge).max(0.0) * tg.weight);
            }
        }
    }
    let sn = 1.0 / (n.max(1) as f64).sqrt();
    let pol_ops: [(Option<Target>, usize); 4] = [(ops.retardance, 0), (ops.diattenuation, 1), (ops.leak, 2), (ops.transmission_min, 3)];
    for (tg, k) in pol_ops {
        let Some(tg) = tg else { continue };
        for (i, q) in pq.iter().enumerate() {
            let sn = sn * rt(i);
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
        for (i, q) in sq.iter().enumerate() {
            let sn = sn * rt(i);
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
    let (mut custom, mut notes) = (vec![], vec![]);
    if !ops.custom.is_empty() {
        let (vals, res, nt) = custom_values(&ops.custom, p, t.wl, ctx)?;
        r.extend(res);
        custom = vals;
        notes = nt;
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
    let rms_um = if ok > 0.0 { (ss / ok).sqrt() * 1000.0 } else { f64::NAN };
    Ok((r, Diag { rms_um, efl, track, failed, rays: n, ret_rms_deg: mean(s_r, n_r).sqrt(), dia_mean: mean(s_d, n_ok), leak_mean: mean(s_l, n_ok), t_mean: mean(s_t, n_ok), state_err_mean_deg: mean(s_se, n_se), custom, notes }))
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

/// Variables free to move this step: all but those at a bound whose gradient pushes
/// them outward by more than 1e-6 of the largest gradient component (a margin, so
/// rounding noise in a vanishing gradient does not decide it).
fn free_set(u: &[f64], g: &[f64], lo: &[f64], hi: &[f64]) -> Vec<usize> {
    let gmax = g.iter().fold(0.0f64, |a, x| a.max(x.abs()));
    let eps = 1e-6 * gmax;
    (0..u.len()).filter(|&j| !((u[j] <= lo[j] && g[j] > eps) || (u[j] >= hi[j] && g[j] < -eps))).collect()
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
    let ctx = custom_context(req);
    let algorithm = match req.get("algorithm").and_then(|v| v.as_str()).unwrap_or("dls") {
        "dls" | "damped_least_squares" | "lm" => "dls",
        "trust_region" | "dogleg" => "trust_region",
        "nelder_mead" | "simplex" => "nelder_mead",
        a => return Err(format!("unknown algorithm '{a}' (dls, trust_region, nelder_mead)")),
    };
    let central = match req.get("jacobian").and_then(|v| v.as_str()).unwrap_or("forward") {
        "forward" => false,
        "central" => true,
        j => return Err(format!("unknown jacobian '{j}' (forward, central)")),
    };
    let evals = std::sync::atomic::AtomicUsize::new(0);
    // `backend`/`precision`: the merit traced by the batch tracer (CPU or GPU) instead of the full tracer;
    // `backend: "full"` the full tracer. Without either, the batch tracer on the CPU in f64 when it can
    // trace this design: its residuals and diagnostics at the start must equal the full tracer's to
    // 1e-8 (relative), else the full tracer is used
    let backend_req = req.get("backend").filter(|v| !v.is_null());
    let auto = backend_req.is_none() && req.get("precision").is_none_or(|v| v.is_null());
    let mut mode = if backend_req.and_then(|v| v.as_str()) == Some("full") { None } else { crate::batch::mode(req)? };
    if auto {
        let items: Vec<(Prescription, &Operands)> = (0..nc).map(|k| (apply(&u, k), configs[k].operands.as_ref().unwrap_or(&ops))).collect();
        let cpu = BatchMode { gpu: false, precision: pt_core::hprec::Precision::F64, aim: false };
        let full = residuals_many(&t, &items, ignore, state, false, &ctx, None);
        let fast = residuals_many(&t, &items, ignore, state, false, &ctx, Some(cpu));
        if full.iter().zip(&fast).all(|(a, b)| matches!((a, b), (Ok(a), Ok(b)) if same_residuals(a, b))) {
            mode = Some(cpu);
        }
    }
    let t_run = pt_core::clock::Instant::now();
    crate::batch::reset_gpu_timing();
    // finite-difference step in the scaled variables: above the noise of the working precision
    let h_step = mode.map_or(1e-6, |m| m.precision.eps().sqrt().max(1e-6));
    // residuals of every configuration, concatenated, at many points at once; diagnostics per configuration
    // `geo`: Jacobian columns need only the residuals; traced geometrically when no operand needs polarization
    let eval_points = |us: &[Vec<f64>], geo: bool| -> Vec<Result<(Vec<f64>, Vec<Diag>), String>> {
        evals.fetch_add(us.len(), std::sync::atomic::Ordering::Relaxed);
        let mut items: Vec<(Prescription, &Operands)> = Vec::with_capacity(us.len() * nc);
        for u in us {
            for (k, c) in configs.iter().enumerate() {
                items.push((apply(u, k), c.operands.as_ref().unwrap_or(&ops)));
            }
        }
        let mut it = residuals_many(&t, &items, ignore, state, geo, &ctx, mode).into_iter();
        us.iter()
            .map(|_| {
                let (mut r, mut ds, mut err) = (vec![], vec![], None);
                for (k, c) in configs.iter().enumerate() {
                    match it.next().expect("one result per configuration") {
                        Ok((rk, dk)) => {
                            if c.weight == 1.0 {
                                r.extend(rk);
                            } else {
                                let w = c.weight.max(0.0).sqrt();
                                r.extend(rk.into_iter().map(|x| x * w));
                            }
                            ds.push(dk);
                        }
                        Err(e) => {
                            if err.is_none() {
                                err = Some(if nc > 1 { format!("configuration {}: {e}", k + 1) } else { e });
                            }
                        }
                    }
                }
                match err {
                    Some(e) => Err(e),
                    None => Ok((r, ds)),
                }
            })
            .collect()
    };
    // internal (global_optimize): the merits at many sets of variable values, all traced together
    // (one GPU launch with a batch tracer); each set is applied as a `max_iter: 0` run would see it
    if let Some(sets) = req.get("_merits_at").and_then(|v| v.as_array()) {
        let mut us = Vec::with_capacity(sets.len());
        for set in sets {
            let x: Vec<f64> = serde_json::from_value(set.clone()).map_err(de)?;
            let (mut b, mut cs) = (base.clone(), configs.iter().map(|c| c.prescription.clone()).collect::<Vec<_>>());
            for (v, xv) in vars.iter().zip(&x) {
                match v.config {
                    Some(k) => set_var(&mut cs[k], v, *xv),
                    None => {
                        set_var(&mut b, v, *xv);
                        for p in cs.iter_mut() {
                            set_var(p, v, *xv);
                        }
                    }
                }
            }
            let mut u2 = Vec::with_capacity(vars.len());
            for (v, s) in vars.iter().zip(&scales) {
                u2.push(get_var(v.config.map_or(&b, |k| &cs[k]), v)? / s);
            }
            clamp(&mut u2);
            us.push(u2);
        }
        let merits: Vec<Value> = eval_points(&us, true).into_iter().map(|r| r.ok().map(|(r, _)| dot(&r, &r)).filter(|m| m.is_finite()).map_or(Value::Null, |m| json!(m))).collect();
        return Ok(json!({"merits": merits}));
    }
    let eval_all_g = |u: &[f64], geo: bool| -> Result<(Vec<f64>, Vec<Diag>), String> { eval_points(&[u.to_vec()], geo).pop().expect("one point") };
    let eval_all = |u: &[f64]| eval_all_g(u, false);
    let eval = |u: &[f64]| eval_all(u).map(|(r, ds)| (r, ds[active].clone(), ds));
    let eval_geo = |u: &[f64]| eval_all_g(u, true).map(|(r, _)| r);
    let (mut r, mut diag, mut diags) = eval(&u)?;
    let diags_start = diags.clone();
    let mut warnings: Vec<String> = vec![];
    for (k, d) in diags_start.iter().enumerate() {
        for n in &d.notes {
            warnings.push(if nc > 1 { format!("configuration {}: {n}", k + 1) } else { n.clone() });
        }
    }
    let mut m = dot(&r, &r);
    let m_start = m;
    let diag_start = diag.clone();
    let mut history = vec![m];
    let mut converged = false;
    let mut iterations = 0;
    let mut moved = false;
    let nv = u.len();
    let mut radius = req.get("radius").and_then(|v| v.as_f64()).filter(|x| *x > 0.0).unwrap_or(1.0);
    // Jacobian by finite differences in the scaled variables, one column per variable
    // (independent: parallel when worth it). Forward differences (backward at an upper
    // bound), or central differences (one-sided at either bound).
    let jacobian = |u: &[f64], r: &[f64]| -> Result<Vec<Vec<f64>>, String> {
        let h = h_step;
        // every point of every column, evaluated together (one GPU launch with a batch tracer)
        let mut pts: Vec<Vec<f64>> = Vec::with_capacity(2 * nv);
        let mut plan: Vec<(bool, usize)> = Vec::with_capacity(nv);
        for j in 0..nv {
            if central && u[j] - h >= lo[j] && u[j] + h <= hi[j] {
                let (mut up, mut um) = (u.to_vec(), u.to_vec());
                up[j] = u[j] + h;
                um[j] = u[j] - h;
                plan.push((true, pts.len()));
                pts.push(up);
                pts.push(um);
            } else {
                let mut u2 = u.to_vec();
                u2[j] = if u[j] + h > hi[j] { u[j] - h } else { u[j] + h };
                plan.push((false, pts.len()));
                pts.push(u2);
            }
        }
        let rs: Vec<Vec<f64>> = eval_points(&pts, true).into_iter().map(|x| x.map(|(r, _)| r)).collect::<Result<_, _>>()?;
        Ok(plan
            .iter()
            .enumerate()
            .map(|(j, &(cen, i))| {
                if cen {
                    let du = pts[i][j] - pts[i + 1][j];
                    rs[i].iter().zip(&rs[i + 1]).map(|(a, b)| (a - b) / du).collect()
                } else {
                    let du = pts[i][j] - u[j];
                    rs[i].iter().zip(r).map(|(a, b)| (a - b) / du).collect()
                }
            })
            .collect())
    };
    let normal = |jac: &[Vec<f64>], r: &[f64]| -> (Vec<Vec<f64>>, Vec<f64>) {
        let mut a = vec![vec![0.0; nv]; nv];
        let mut g = vec![0.0; nv];
        for i in 0..nv {
            for j in 0..nv {
                a[i][j] = dot(&jac[i], &jac[j]);
            }
            g[i] = dot(&jac[i], r);
        }
        (a, g)
    };
    match algorithm {
        "dls" => {
            while iterations < max_iter {
                iterations += 1;
                let jac = jacobian(&u, &r)?;
                let (a, g) = normal(&jac, &r);
                // active set: a variable at a bound whose gradient pushes it outward is held
                // there for this step (solving for it as if free and then clipping it would
                // bend every other variable's step)
                let free = free_set(&u, &g, &lo, &hi);
                let mut accepted = false;
                let mut gain = 0.0;
                for _ in 0..12 {
                    if free.is_empty() {
                        break;
                    }
                    let mut aa: Vec<Vec<f64>> = free.iter().map(|&i| free.iter().map(|&j| a[i][j]).collect()).collect();
                    for (k, &j) in free.iter().enumerate() {
                        aa[k][k] += lambda * a[j][j].max(1e-12);
                    }
                    let neg_g: Vec<f64> = free.iter().map(|&j| -g[j]).collect();
                    let Some(df) = solve(aa, neg_g) else {
                        lambda *= 4.0;
                        continue;
                    };
                    let mut delta = vec![0.0; nv];
                    for (k, &j) in free.iter().enumerate() {
                        delta[j] = df[k];
                    }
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
        }
        "trust_region" => {
            while iterations < max_iter {
                iterations += 1;
                let jac = jacobian(&u, &r)?;
                let (a, g) = normal(&jac, &r);
                // active set: a variable at a bound whose gradient pushes it outward stays fixed
                let free = free_set(&u, &g, &lo, &hi);
                let nf = free.len();
                let mut accepted = false;
                let mut gain = 0.0;
                if nf > 0 {
                    let af: Vec<Vec<f64>> = free.iter().map(|&i| free.iter().map(|&j| a[i][j]).collect()).collect();
                    let gf: Vec<f64> = free.iter().map(|&i| g[i]).collect();
                    // Gauss–Newton step (a vanishing damping keeps a rank-deficient JᵀJ solvable)
                    let mut aa = af.clone();
                    for j in 0..nf {
                        aa[j][j] += 1e-10 * af[j][j].max(1e-12);
                    }
                    let gn = solve(aa, gf.iter().map(|x| -x).collect());
                    let gg = dot(&gf, &gf);
                    let ag: Vec<f64> = (0..nf).map(|i| dot(&af[i], &gf)).collect();
                    let gbg = dot(&gf, &ag);
                    for _ in 0..12 {
                        let step: Vec<f64> = match &gn {
                            Some(p) if dot(p, p).sqrt() <= radius => p.clone(),
                            _ if gg == 0.0 => vec![0.0; nf],
                            _ => {
                                let tc = if gbg > 0.0 { gg / gbg } else { f64::INFINITY };
                                let pc: Vec<f64> = gf.iter().map(|x| -tc * x).collect();
                                let npc = dot(&pc, &pc).sqrt();
                                match &gn {
                                    Some(p) if npc.is_finite() && npc < radius => {
                                        // dogleg: from the Cauchy point toward the Gauss–Newton point, to the boundary
                                        let d: Vec<f64> = p.iter().zip(&pc).map(|(x, y)| x - y).collect();
                                        let (qa, qb, qc) = (dot(&d, &d), 2.0 * dot(&pc, &d), npc * npc - radius * radius);
                                        let tau = if qa > 0.0 { (-qb + (qb * qb - 4.0 * qa * qc).max(0.0).sqrt()) / (2.0 * qa) } else { 0.0 };
                                        pc.iter().zip(&d).map(|(x, y)| x + tau * y).collect()
                                    }
                                    _ => {
                                        let ng = gg.sqrt();
                                        gf.iter().map(|x| -radius * x / ng).collect()
                                    }
                                }
                            }
                        };
                        let mut un = u.clone();
                        for (k, &j) in free.iter().enumerate() {
                            un[j] += step[k];
                        }
                        clamp(&mut un);
                        let pp: Vec<f64> = un.iter().zip(&u).map(|(x, y)| x - y).collect();
                        let np = dot(&pp, &pp).sqrt();
                        let app: Vec<f64> = (0..nv).map(|i| dot(&a[i], &pp)).collect();
                        let pred = -(2.0 * dot(&g, &pp) + dot(&pp, &app));
                        if np > 0.0 && pred > 0.0 {
                            if let Ok(rn) = eval_geo(&un) {
                                let mn = dot(&rn, &rn);
                                if mn < m {
                                    let rho = (m - mn) / pred;
                                    if rho > 0.75 && np > 0.99 * radius {
                                        radius = (2.0 * radius).min(1e6);
                                    } else if rho < 0.25 {
                                        radius = 0.25 * np;
                                    }
                                    gain = m - mn;
                                    u = un;
                                    r = rn;
                                    moved = true;
                                    m = mn;
                                    accepted = true;
                                    break;
                                }
                            }
                        }
                        radius = 0.25 * if np > 0.0 { radius.min(np) } else { radius };
                        if radius < 1e-12 {
                            break;
                        }
                    }
                }
                history.push(m);
                if !accepted || gain <= 1e-7 * (m + gain) {
                    converged = true;
                    break;
                }
            }
        }
        _ => {
            // Nelder–Mead downhill simplex on the merit (no derivatives), in the scaled
            // variables; every trial point is clamped to the bounds. Budget: max_iter × (n + 1)
            // merit evaluations, the cost of max_iter forward-difference Jacobians.
            let budget = (max_iter * (nv + 1)).max(nv + 2);
            let size = req.get("simplex").and_then(|v| v.as_f64()).filter(|x| *x > 0.0).unwrap_or(1.0);
            let f = |x: &[f64]| -> f64 { eval_geo(x).map(|r| dot(&r, &r)).unwrap_or(f64::INFINITY) };
            let mut xs: Vec<Vec<f64>> = vec![u.clone()];
            let mut fs: Vec<f64> = vec![m];
            for j in 0..nv {
                let mut x = u.clone();
                x[j] = if u[j] + size > hi[j] { u[j] - size } else { u[j] + size };
                clamp(&mut x);
                fs.push(f(&x));
                xs.push(x);
            }
            let mut used = nv;
            let sorted = |xs: &mut Vec<Vec<f64>>, fs: &mut Vec<f64>| {
                let mut idx: Vec<usize> = (0..xs.len()).collect();
                idx.sort_by(|&a, &b| fs[a].partial_cmp(&fs[b]).unwrap_or(std::cmp::Ordering::Equal).then(a.cmp(&b)));
                *xs = idx.iter().map(|&i| xs[i].clone()).collect();
                *fs = idx.iter().map(|&i| fs[i]).collect();
            };
            sorted(&mut xs, &mut fs);
            while used < budget {
                iterations += 1;
                let (best, worst) = (fs[0], fs[nv]);
                let spread = (1..=nv).map(|i| (0..nv).map(|j| (xs[i][j] - xs[0][j]).abs()).fold(0.0, f64::max)).fold(0.0, f64::max);
                if (worst - best).abs() <= 1e-12 * best.abs() || spread < 1e-10 {
                    converged = true;
                    history.push(best);
                    break;
                }
                let mut cen = vec![0.0; nv];
                for x in xs.iter().take(nv) {
                    for j in 0..nv {
                        cen[j] += x[j] / nv as f64;
                    }
                }
                let towards = |a: &[f64], b: &[f64], t: f64| -> Vec<f64> {
                    let mut x: Vec<f64> = (0..nv).map(|j| a[j] + t * (b[j] - a[j])).collect();
                    clamp(&mut x);
                    x
                };
                let xr = towards(&cen, &xs[nv], -1.0);
                let fr = f(&xr);
                used += 1;
                if fr < fs[0] {
                    let xe = towards(&cen, &xr, 2.0);
                    let fe = f(&xe);
                    used += 1;
                    if fe < fr {
                        xs[nv] = xe;
                        fs[nv] = fe;
                    } else {
                        xs[nv] = xr;
                        fs[nv] = fr;
                    }
                } else if fr < fs[nv - 1] {
                    xs[nv] = xr;
                    fs[nv] = fr;
                } else {
                    let outside = fr < fs[nv];
                    let xc = if outside { towards(&cen, &xr, 0.5) } else { towards(&cen, &xs[nv], 0.5) };
                    let fc = f(&xc);
                    used += 1;
                    if (outside && fc <= fr) || (!outside && fc < fs[nv]) {
                        xs[nv] = xc;
                        fs[nv] = fc;
                    } else {
                        for i in 1..=nv {
                            xs[i] = towards(&xs[0].clone(), &xs[i], 0.5);
                            fs[i] = f(&xs[i]);
                        }
                        used += nv;
                    }
                }
                sorted(&mut xs, &mut fs);
                history.push(fs[0]);
            }
            if fs[0] < m {
                u = xs[0].clone();
                r = eval_geo(&u)?;
                m = dot(&r, &r);
                moved = true;
            }
        }
    }
    // steps were traced geometrically when no operand needs polarization: diagnostics from one full trace at the end
    if moved {
        let (_, d, ds) = eval(&u)?;
        diag = d;
        diags = ds;
    }
    for (k, c) in configs.iter().enumerate() {
        for n in gap_notes(&c.prescription, &apply(&u, k), c.operands.as_ref().unwrap_or(&ops), t.wl) {
            warnings.push(if nc > 1 { format!("configuration {}: {n}", k + 1) } else { n });
        }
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
    let mut out = json!({"variables": values, "merit_start": m_start, "merit": m, "history": history,
        "iterations": iterations, "converged": converged, "start": dj(&diag_start), "now": dj(&diag), "algorithm": algorithm,
        "evaluations": evals.load(std::sync::atomic::Ordering::Relaxed)});
    out["backend"] = json!("full");
    if auto {
        out["backend_auto"] = json!(true);
    }
    if let Some(m) = mode {
        out["backend"] = json!(if m.gpu { "gpu" } else { "cpu" });
        out["precision"] = json!(m.precision.name());
        if m.gpu {
            // the GPU path's share of the run (ms)
            out["gpu_timing"] = crate::batch::gpu_timing();
            out["gpu_timing"]["run"] = json!(t_run.elapsed().as_secs_f64() * 1e3);
        }
    }
    match algorithm {
        "dls" => out["lambda"] = json!(lambda),
        "trust_region" => out["radius"] = json!(radius),
        _ => {}
    }
    if !warnings.is_empty() {
        out["warnings"] = json!(warnings);
    }
    if req.get("configs").and_then(|v| v.as_array()).is_some_and(|a| !a.is_empty()) {
        out["configs"] = json!(diags_start.iter().zip(&diags).map(|(a, b)| json!({"start": dj(a), "now": dj(b)})).collect::<Vec<_>>());
        out["active"] = json!(active);
    }
    Ok(out)
}
