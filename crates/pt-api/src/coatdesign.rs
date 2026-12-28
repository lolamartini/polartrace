//! Thin-film coating designer: damped least squares on layer thicknesses.
//!
//! **Targets** (each at one wavelength and angle of incidence, or spread over a
//! band: `wl` and `aoi_deg` may be a number or `[from, to]`, sampled at
//! `points` values each, default 11 for a range):
//! `R`, `T`, `A` (unpolarized: mean of s and p; A = 1 − R − T), `Rs`, `Rp`,
//! `Ts`, `Tp`; `retardance_r` = arg r_p − arg r_s + 180° and `retardance_t` =
//! arg t_p − arg t_s (degrees, wrapped to (−180°, 180°]; the 180° makes a bare
//! mirror at normal incidence 0); `diattenuation_r` = (R_s − R_p)/(R_s + R_p) and
//! `diattenuation_t` likewise. `kind`: `eq` (default) pulls the quantity to
//! `value`, `max` penalizes only values above it, `min` only values below.
//!
//! **Merit** `M = Σ rₖ²` with `rₖ = weight·(q − value)/√N` over the N sample
//! points of each target (so a target's part is weight²·mean square error);
//! retardance residuals are in units of 100° (a 1° error weighs like an error
//! of 0.01 in reflectance).
//!
//! **Variables**: physical thicknesses (nm, ≥ 0) of top-level single layers
//! (`variables: [{layer, min?, max?}]`; default every top-level layer). Quarter-
//! wave layers become nanometer thicknesses. The algorithm is the optimizer's
//! (see [`crate::optimize`]): scaled variables (10 nm), forward-difference
//! Jacobian, Levenberg–Marquardt steps with clamping to the bounds; it stops
//! when an iteration lowers M by less than one part in 10⁹ or M < 10⁻²⁴.
//!
//! **Removing thin layers** (`remove_below_nm` > 0): after convergence, varied
//! layers thinner than the limit are deleted, neighbors of the same medium are
//! merged into one layer, and the optimization restarts; at most 10 rounds.
//! `source` gives, for each output item, the input item it came from.
//!
//! **Global search** (`strategy`: `differential_evolution` or `gorilla`, default `local`): before
//! the local optimization, a population search over the varied thicknesses in the box
//! [min, max] per layer (without `max`: up to twice the start or 100 nm more), member 0 the
//! starting stack; `population`, `generations`, `seed` and each strategy's options as in
//! `global_optimize` (see `gsearch.rs`). The best member is then polished as above; `search`
//! reports the run.
//!
//! web/engine.js implements the same algorithm with the same order of operations.
use super::*;
use pt_core::thinfilm::coating::{Layer, Medium, StackItem, Thickness};

#[derive(Deserialize, Clone)]
struct VarIn {
    layer: usize,
    #[serde(default)]
    min: Option<f64>,
    #[serde(default)]
    max: Option<f64>,
}

#[derive(Deserialize, Clone)]
#[serde(untagged)]
enum Span {
    One(f64),
    Range([f64; 2]),
}

#[derive(Deserialize, Clone)]
struct TargetIn {
    quantity: String,
    wl: Span,
    #[serde(default)]
    aoi_deg: Option<Span>,
    value: f64,
    #[serde(default = "one")]
    weight: f64,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    points: Option<usize>,
}
fn one() -> f64 {
    1.0
}

/// One sample point of a target.
struct Pt {
    t: usize,
    wl: f64,
    aoi: f64,
}

fn samples(s: &Span, n: usize) -> Vec<f64> {
    match s {
        Span::One(v) => vec![*v],
        Span::Range([a, b]) => {
            if n <= 1 {
                return vec![0.5 * (a + b)];
            }
            (0..n).map(|i| a + (b - a) * i as f64 / (n - 1) as f64).collect()
        }
    }
}

const QUANTITIES: [&str; 11] = ["R", "T", "A", "Rs", "Rp", "Ts", "Tp", "retardance_r", "retardance_t", "diattenuation_r", "diattenuation_t"];

fn wrap180(d: f64) -> f64 {
    let mut x = d % 360.0;
    if x > 180.0 {
        x -= 360.0;
    } else if x <= -180.0 {
        x += 360.0;
    }
    x
}

/// Value of one quantity of a coated interface.
fn quantity(q: &str, f: &pt_core::thinfilm::FilmJones) -> Result<f64, String> {
    let arg = |z: C| if z.norm() < 1e-14 { 0.0 } else { z.arg().to_degrees() };
    let dia = |a: f64, b: f64| if a + b > 0.0 { (a - b) / (a + b) } else { 0.0 };
    Ok(match q {
        "R" => 0.5 * (f.rs() + f.rp()),
        "T" => 0.5 * (f.ts() + f.tp()),
        "A" => 1.0 - 0.5 * (f.rs() + f.rp()) - 0.5 * (f.ts() + f.tp()),
        "Rs" => f.rs(),
        "Rp" => f.rp(),
        "Ts" => f.ts(),
        "Tp" => f.tp(),
        "retardance_r" => wrap180(arg(f.r[(1, 1)]) - arg(f.r[(0, 0)]) + 180.0),
        "retardance_t" => wrap180(arg(f.t[(1, 1)]) - arg(f.t[(0, 0)])),
        "diattenuation_r" => dia(f.rs(), f.rp()),
        "diattenuation_t" => dia(f.ts(), f.tp()),
        other => return Err(format!("unknown coating target '{other}'")),
    })
}

/// Derivative of one quantity with respect to a layer's thickness, from the amplitudes `f` and their
/// derivatives `g` = [dr_s, dt_s, dr_p, dt_p] of an isotropic stack (diagonal r and t).
fn quantity_grad(q: &str, f: &pt_core::thinfilm::FilmJones, g: &[C; 4]) -> f64 {
    let (rs, rp, ts, tp) = (f.r[(0, 0)], f.r[(1, 1)], f.t[(0, 0)], f.t[(1, 1)]);
    let fs = f.q_out.re / f.q_in.re;
    let fp = (f.n_out.conj() * f.q_out / f.n_out).re / (f.n_in.conj() * f.q_in / f.n_in).re;
    let d2 = |z: C, dz: C| 2.0 * (z.conj() * dz).re;
    let (drs, drp, dts, dtp) = (d2(rs, g[0]), d2(rp, g[2]), d2(ts, g[1]) * fs, d2(tp, g[3]) * fp);
    let darg = |z: C, dz: C| if z.norm() < 1e-14 { 0.0 } else { (dz / z).im.to_degrees() };
    let ddia = |a: f64, b: f64, da: f64, db: f64| if a + b > 0.0 { 2.0 * (b * da - a * db) / ((a + b) * (a + b)) } else { 0.0 };
    match q {
        "R" => 0.5 * (drs + drp),
        "T" => 0.5 * (dts + dtp),
        "A" => -0.5 * (drs + drp) - 0.5 * (dts + dtp),
        "Rs" => drs,
        "Rp" => drp,
        "Ts" => dts,
        "Tp" => dtp,
        "retardance_r" => darg(rp, g[2]) - darg(rs, g[0]),
        "retardance_t" => darg(tp, g[3]) - darg(ts, g[1]),
        "diattenuation_r" => ddia(f.rs(), f.rp(), drs, drp),
        "diattenuation_t" => ddia(f.ts(), f.tp(), dts, dtp),
        _ => 0.0,
    }
}

/// The largest relative difference between the analytic thickness derivatives of every quantity and
/// central differences (±0.001 nm), over the layers of `layers` (n_in → n_out at `aoi_deg`).
pub(crate) fn derivative_check(layers: &[pt_core::thinfilm::isotropic::IsoLayer], n_in: f64, n_out: f64, wl: f64, aoi_deg: f64) -> f64 {
    use pt_core::thinfilm::isotropic::{solve, solve_grad};
    let (ni, no) = (c(n_in, 0.0), c(n_out, 0.0));
    let alpha = n_in * aoi_deg.to_radians().sin();
    let (f, g) = solve_grad(ni, layers, no, wl, alpha);
    let mut worst = 0.0f64;
    for q in QUANTITIES {
        let v = quantity(q, &f).unwrap_or(0.0);
        for j in 0..layers.len() {
            let h = 0.001;
            let at = |d: f64| {
                let mut l = layers.to_vec();
                l[j].d_nm += d;
                quantity(q, &solve(ni, &l, no, wl, alpha)).unwrap_or(0.0)
            };
            let (p, m) = (at(h), at(-h));
            let fd = if q.starts_with("retardance") { wrap180(p - m) } else { p - m } / (2.0 * h);
            let an = quantity_grad(q, &f, &g[j]);
            let scale = fd.abs().max(if q.starts_with("retardance") { 1e-2 } else { 1e-6 }).max(1e-3 * v.abs());
            worst = worst.max((an - fd).abs() / scale);
        }
    }
    worst
}

/// Two media are the same material (compared as written).
fn same_medium(a: &Medium, b: &Medium) -> bool {
    serde_json::to_string(a).ok() == serde_json::to_string(b).ok()
}

/// A top-level item with the optimizer's view of it.
#[derive(Clone)]
struct Slot {
    item: StackItem,
    var: Option<(f64, f64)>, // bounds (nm) when varied
    /// Index of the input item it came from.
    src: usize,
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    let mut s = 0.0;
    for i in 0..a.len() {
        s += a[i] * b[i];
    }
    s
}

pub fn run(req: &Value) -> Result<Value, String> {
    let de = |e: serde_json::Error| format!("bad coating_optimize request: {e}");
    let coat: Coating = serde_json::from_value(req["coating"].clone()).map_err(de)?;
    let n_in: Material = serde_json::from_value(req["n_in"].clone()).map_err(de)?;
    let n_out: Material = serde_json::from_value(req["n_out"].clone()).map_err(de)?;
    let targets: Vec<TargetIn> = serde_json::from_value(req.get("targets").cloned().unwrap_or(json!([]))).map_err(de)?;
    let max_iter = req.get("max_iter").and_then(|v| v.as_u64()).unwrap_or(50) as usize;
    let lambda0 = req.get("lambda").and_then(|v| v.as_f64()).unwrap_or(1e-3);
    let remove_below = req.get("remove_below_nm").and_then(|v| v.as_f64()).unwrap_or(0.0);
    if targets.is_empty() {
        return Err("add at least one target".into());
    }
    let mut slots: Vec<Slot> = coat.items.iter().enumerate().map(|(i, it)| Slot { item: it.clone(), var: None, src: i }).collect();
    match req.get("variables") {
        Some(v) if !v.is_null() => {
            let vs: Vec<VarIn> = serde_json::from_value(v.clone()).map_err(de)?;
            for v in vs {
                match slots.get_mut(v.layer) {
                    Some(s) if matches!(s.item, StackItem::Layer(_)) => s.var = Some((v.min.unwrap_or(0.0).max(0.0), v.max.unwrap_or(f64::INFINITY))),
                    _ => return Err(format!("layer {} is not a single top-level layer", v.layer + 1)),
                }
            }
        }
        _ => {
            for s in slots.iter_mut() {
                if matches!(s.item, StackItem::Layer(_)) {
                    s.var = Some((0.0, f64::INFINITY));
                }
            }
        }
    }
    if !slots.iter().any(|s| s.var.is_some()) {
        return Err("choose at least one layer to vary".into());
    }
    // varied layers start from their physical thickness
    for s in slots.iter_mut() {
        if s.var.is_some() {
            if let StackItem::Layer(l) = &mut s.item {
                l.thickness = Thickness::Nm(l.thickness_nm());
            }
        }
    }
    let mut pts: Vec<Pt> = vec![];
    let mut counts = vec![0usize; targets.len()];
    for (ti, t) in targets.iter().enumerate() {
        let np = |s: &Span| match s { Span::One(_) => 1, Span::Range(_) => t.points.unwrap_or(11).clamp(1, 401) };
        let aoi = t.aoi_deg.clone().unwrap_or(Span::One(0.0));
        for wl in samples(&t.wl, np(&t.wl)) {
            for a in samples(&aoi, np(&aoi)) {
                if !(wl > 0.0) {
                    return Err("target wavelengths must be positive".into());
                }
                pts.push(Pt { t: ti, wl, aoi: a });
                counts[ti] += 1;
            }
        }
        if !QUANTITIES.contains(&t.quantity.as_str()) {
            return Err(format!("unknown coating target '{}'", t.quantity));
        }
    }
    // evaluate every sample point for a set of slots
    let values = |sl: &[Slot]| -> Result<Vec<f64>, String> {
        let cc = Coating { name: String::new(), items: sl.iter().map(|s| s.item.clone()).collect() };
        let mut out = Vec::with_capacity(pts.len());
        let mut rc: Option<(f64, pt_core::thinfilm::coating::ResolvedCoating)> = None;
        for p in &pts {
            if rc.as_ref().map(|r| r.0 != p.wl).unwrap_or(true) {
                rc = Some((p.wl, cc.resolve(p.wl)));
            }
            let a = p.aoi.to_radians();
            let f = rc.as_ref().unwrap().1.eval(n_in.index(p.wl), n_out.index(p.wl), &V3::new(a.sin(), 0.0, a.cos()), None)?;
            out.push(quantity(&targets[p.t].quantity, &f)?);
        }
        Ok(out)
    };
    let resid = |vals: &[f64]| -> Vec<f64> {
        pts.iter().zip(vals).map(|(p, q)| {
            let t = &targets[p.t];
            let scale = t.weight / (counts[p.t] as f64).sqrt() * if t.quantity.starts_with("retardance") { 0.01 } else { 1.0 };
            let d = if t.quantity.starts_with("retardance") { wrap180(q - t.value) } else { q - t.value };
            let d = match t.kind.as_deref() {
                Some("max") => d.max(0.0),
                Some("min") => d.min(0.0),
                _ => d,
            };
            d * scale
        }).collect()
    };
    // the residuals' derivatives with respect to the thicknesses (per nm) of the slots `vary`, from the
    // characteristic matrices' derivatives; None where they do not apply (an anisotropic stack, or a
    // ray from behind), and the optimizer then differences
    let jacobian = req.get("jacobian").and_then(|v| v.as_str()).unwrap_or("analytic");
    if !matches!(jacobian, "analytic" | "difference") {
        return Err(format!("unknown jacobian '{jacobian}' (analytic, difference)"));
    }
    let analytic = |sl: &[Slot], vary: &[usize]| -> Option<Vec<Vec<f64>>> {
        if jacobian != "analytic" {
            return None;
        }
        // where each varied layer is in the flattened stack
        let mut at = 0usize;
        let mut flat = vec![0usize; sl.len()];
        for (i, s) in sl.iter().enumerate() {
            flat[i] = at;
            at += match &s.item {
                StackItem::Layer(_) => 1,
                other => Coating { name: String::new(), items: vec![other.clone()] }.layer_count(),
            };
        }
        let cc = Coating { name: String::new(), items: sl.iter().map(|s| s.item.clone()).collect() };
        let mut cols = vec![Vec::with_capacity(pts.len()); vary.len()];
        let mut rc: Option<(f64, pt_core::thinfilm::coating::ResolvedCoating)> = None;
        for p in &pts {
            if rc.as_ref().map(|r| r.0 != p.wl).unwrap_or(true) {
                rc = Some((p.wl, cc.resolve(p.wl)));
            }
            let res = &rc.as_ref().unwrap().1;
            let a = p.aoi.to_radians();
            if !res.isotropic || a.cos() < 0.0 {
                return None;
            }
            let ni = n_in.index(p.wl);
            let (f, g) = pt_core::thinfilm::isotropic::solve_grad(ni, &res.iso, n_out.index(p.wl), res.wl_um, ni.re * a.sin().abs());
            let t = &targets[p.t];
            let q = quantity(&t.quantity, &f).ok()?;
            let ret = t.quantity.starts_with("retardance");
            let d = if ret { wrap180(q - t.value) } else { q - t.value };
            let live = match t.kind.as_deref() {
                Some("max") => d > 0.0,
                Some("min") => d < 0.0,
                _ => true,
            };
            let scale = t.weight / (counts[p.t] as f64).sqrt() * if ret { 0.01 } else { 1.0 };
            for (col, &i) in cols.iter_mut().zip(vary) {
                col.push(if live { quantity_grad(&t.quantity, &f, &g[flat[i]]) * scale } else { 0.0 });
            }
        }
        Some(cols)
    };
    let start_vals = values(&slots)?;
    let merit_start = {
        let r = resid(&start_vals);
        dot(&r, &r)
    };
    let mut history = vec![merit_start];
    // a population search over the varied thicknesses first (`strategy`), then the local polish below
    let strategy = req.get("strategy").and_then(|v| v.as_str()).unwrap_or("local");
    let mut search = Value::Null;
    let needle = strategy == "needle";
    if !needle && strategy != "local" && !crate::gsearch::STRATEGIES.contains(&strategy) {
        return Err(format!("unknown strategy '{strategy}' (local, needle, {})", crate::gsearch::STRATEGIES.join(", ")));
    }
    // needle optimization: the materials a needle may be made of (default: those of the varied layers)
    let needle_media: Vec<Medium> = if !needle {
        vec![]
    } else if let Some(v) = req.get("needle_materials").filter(|v| !v.is_null()) {
        serde_json::from_value(v.clone()).map_err(de)?
    } else {
        let mut ms: Vec<Medium> = vec![];
        for s in slots.iter().filter(|s| s.var.is_some()) {
            if let StackItem::Layer(l) = &s.item {
                if !ms.iter().any(|m| same_medium(m, &l.medium)) {
                    ms.push(l.medium.clone());
                }
            }
        }
        ms
    };
    if needle && needle_media.len() < 2 {
        return Err("needle optimization needs at least two materials: vary layers of two media, or list them in needle_materials".into());
    }
    if strategy != "local" && !needle {
        let idx: Vec<usize> = (0..slots.len()).filter(|&i| slots[i].var.is_some()).collect();
        let x0: Vec<f64> = idx.iter().map(|&i| match &slots[i].item { StackItem::Layer(l) => l.thickness_nm(), _ => 0.0 }).collect();
        let lo: Vec<f64> = idx.iter().map(|&i| slots[i].var.unwrap().0).collect();
        // a layer without an upper bound may grow to twice its start, or by 100 nm
        let hi: Vec<f64> = idx.iter().zip(&x0).zip(&lo).map(|((&i, &x), &l)| {
            let h = slots[i].var.unwrap().1;
            if h.is_finite() { h } else { (2.0 * x).max(x + 100.0) }.max(l)
        }).collect();
        let at = |x: &[f64]| -> Vec<Slot> {
            let mut sl = slots.clone();
            for (j, &i) in idx.iter().enumerate() {
                if let StackItem::Layer(l) = &mut sl[i].item {
                    l.thickness = Thickness::Nm(x[j]);
                }
            }
            sl
        };
        let merit = |x: &Vec<f64>| -> f64 {
            match values(&at(x)) {
                Ok(v) => {
                    let r = resid(&v);
                    let m = dot(&r, &r);
                    if m.is_nan() { f64::INFINITY } else { m }
                }
                Err(_) => f64::INFINITY,
            }
        };
        let mut rng = crate::tolerance::Rng(req.get("seed").and_then(|v| v.as_u64()).unwrap_or(1) as u32);
        // the members are independent: across the threads, each merit as it would be alone
        let found = crate::gsearch::search(strategy, req, &x0, &lo, &hi, &mut rng, |xs| pt_core::par::map(xs, merit));
        slots = at(&found.x);
        history.push(found.merit);
        search = found.report(strategy);
    }
    let mut iterations = 0usize;
    let (mut used_analytic, mut used_difference) = (false, false);
    let mut converged = false;
    let mut removed = 0usize;
    let mut lambda = lambda0;
    let mut m: f64;
    // needle passes: after each local optimization, the thinnest possible layer of another material
    // that lowers the merit fastest is inserted, and the stack is optimized again
    let max_passes = if needle { req.get("needles").and_then(|v| v.as_u64()).unwrap_or(20).min(500) as usize } else { 0 };
    let positions = req.get("needle_positions").and_then(|v| v.as_u64()).unwrap_or(8).clamp(1, 64) as usize;
    let max_layers = req.get("max_layers").and_then(|v| v.as_u64()).unwrap_or(400) as usize;
    let grow = req.get("grow").and_then(|v| v.as_bool()).unwrap_or(true);
    // a needle thinner than this after its optimization is taken out again
    let remove_below = if needle && !(remove_below > 0.0) { 0.5 } else { remove_below };
    let merit_of = |sl: &[Slot]| -> f64 {
        match values(sl) {
            Ok(v) => {
                let r = resid(&v);
                let m = dot(&r, &r);
                if m.is_nan() { f64::INFINITY } else { m }
            }
            Err(_) => f64::INFINITY,
        }
    };
    let mut passes: Vec<Value> = vec![];
    let mut before_pass: Option<(Vec<Slot>, f64)> = None;
    loop {
    for round in 0..10 {
        let idx: Vec<usize> = (0..slots.len()).filter(|&i| slots[i].var.is_some()).collect();
        let nv = idx.len();
        let sc = 10.0;
        let lo: Vec<f64> = idx.iter().map(|&i| slots[i].var.unwrap().0 / sc).collect();
        let hi: Vec<f64> = idx.iter().map(|&i| slots[i].var.unwrap().1 / sc).collect();
        let get = |sl: &[Slot]| -> Vec<f64> { idx.iter().map(|&i| match &sl[i].item { StackItem::Layer(l) => l.thickness_nm() / sc, _ => 0.0 }).collect() };
        let apply = |u: &[f64]| -> Vec<Slot> {
            let mut sl = slots.clone();
            for (j, &i) in idx.iter().enumerate() {
                if let StackItem::Layer(l) = &mut sl[i].item {
                    l.thickness = Thickness::Nm(u[j] * sc);
                }
            }
            sl
        };
        let mut u = get(&slots);
        for j in 0..nv {
            u[j] = u[j].max(lo[j]).min(hi[j]);
        }
        let eval = |u: &[f64]| -> Result<Vec<f64>, String> { Ok(resid(&values(&apply(u))?)) };
        let mut r = eval(&u)?;
        m = dot(&r, &r);
        if round > 0 {
            history.push(m);
        }
        converged = false;
        let mut it = 0;
        while it < max_iter {
            it += 1;
            iterations += 1;
            let h = 1e-6;
            let jac: Vec<Vec<f64>> = match analytic(&apply(&u), &idx) {
                // per nm, and the variables are in units of 10 nm
                Some(cols) => {
                    used_analytic = true;
                    cols.into_iter().map(|c| c.into_iter().map(|x| x * sc).collect()).collect()
                }
                None => {
                    used_difference = true;
                    // the columns are independent: across the threads, each as it would be alone
                    let cols = pt_core::par::map_range(nv, |j| -> Result<Vec<f64>, String> {
                        let mut u2 = u.clone();
                        u2[j] = if u[j] + h > hi[j] { u[j] - h } else { u[j] + h };
                        let r2 = eval(&u2)?;
                        let du = u2[j] - u[j];
                        Ok(r2.iter().zip(&r).map(|(a, b)| (a - b) / du).collect())
                    });
                    cols.into_iter().collect::<Result<_, _>>()?
                }
            };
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
                let Some(delta) = crate::optimize::solve(aa, neg_g) else {
                    lambda *= 4.0;
                    continue;
                };
                let mut un: Vec<f64> = u.iter().zip(&delta).map(|(a, d)| a + d).collect();
                for j in 0..nv {
                    un[j] = un[j].max(lo[j]).min(hi[j]);
                }
                if let Ok(rn) = eval(&un) {
                    let mn = dot(&rn, &rn);
                    if mn < m {
                        gain = m - mn;
                        u = un;
                        r = rn;
                        m = mn;
                        lambda = (lambda / 3.0).max(1e-12);
                        accepted = true;
                        break;
                    }
                }
                lambda *= 4.0;
            }
            history.push(m);
            if !accepted || gain <= 1e-9 * (m + gain) || m < 1e-24 {
                converged = true;
                break;
            }
        }
        slots = apply(&u);
        if !(remove_below > 0.0) {
            break;
        }
        // delete thin varied layers, then merge neighbors of the same medium
        let before = slots.len();
        slots.retain(|s| !(s.var.is_some() && matches!(&s.item, StackItem::Layer(l) if l.thickness_nm() < remove_below)));
        let gone = before - slots.len();
        if gone == 0 {
            break;
        }
        removed += gone;
        let mut merged: Vec<Slot> = vec![];
        for s in slots.drain(..) {
            if let (Some(prev), StackItem::Layer(l)) = (merged.last_mut(), &s.item) {
                if let StackItem::Layer(pl) = &prev.item {
                    if serde_json::to_string(&pl.medium).ok() == serde_json::to_string(&l.medium).ok() && (prev.var.is_some() || s.var.is_some()) {
                        let d = pl.thickness_nm() + l.thickness_nm();
                        let var = match (prev.var, s.var) {
                            (Some(a), Some(b)) => Some((a.0.min(b.0), a.1.max(b.1))),
                            (a, b) => a.or(b).map(|(lo, hi)| (lo, hi.max(d))),
                        };
                        prev.item = StackItem::Layer(Layer { medium: pl.medium.clone(), thickness: Thickness::Nm(d), label: pl.label.clone() });
                        prev.var = var;
                        removed += 1;
                        continue;
                    }
                }
            }
            merged.push(s);
        }
        slots = merged;
        if !slots.iter().any(|s| s.var.is_some()) {
            break;
        }
    }
    if !needle {
        break;
    }
    let m_now = merit_of(&slots);
    if let Some((prev, m_prev)) = before_pass.take() {
        // the last needle did not pay off once optimized: keep the stack from before it
        if !(m_now < m_prev * (1.0 - 1e-9)) {
            slots = prev;
            if let Some(last) = passes.last_mut() {
                last["kept"] = json!(false);
            }
            break;
        }
        if let Some(last) = passes.last_mut() {
            last["merit"] = json!(m_now);
            last["layers"] = json!(slots.len());
        }
    }
    if passes.len() >= max_passes || slots.len() + 2 > max_layers {
        break;
    }
    // every candidate: a needle of each material at `positions` depths inside each varied layer of
    // another material, and at the two ends of the stack (where it can grow); its merit with the
    // needle EPS thick, all evaluated across the threads
    const EPS: f64 = 0.01;
    let mut cands: Vec<(usize, f64, usize)> = vec![]; // (slot, depth nm, medium); slot = len: after the last
    for (i, s) in slots.iter().enumerate() {
        if let (Some(_), StackItem::Layer(l)) = (s.var, &s.item) {
            for (k, med) in needle_media.iter().enumerate() {
                if !same_medium(med, &l.medium) {
                    for j in 0..positions {
                        cands.push((i, l.thickness_nm() * (j as f64 + 0.5) / positions as f64, k));
                    }
                }
            }
        }
    }
    for k in 0..needle_media.len() {
        cands.push((0, 0.0, k));
        cands.push((slots.len(), 0.0, k));
    }
    let insert = |sl: &[Slot], (i, z, k): (usize, f64, usize), d: f64| -> Vec<Slot> {
        let nl = |med: &Medium, t: f64, label: String| StackItem::Layer(Layer { medium: med.clone(), thickness: Thickness::Nm(t), label });
        let src = sl.get(i).or(sl.last()).map_or(0, |s| s.src);
        let new = Slot { item: nl(&needle_media[k], d, "needle".into()), var: Some((0.0, f64::INFINITY)), src };
        let mut out: Vec<Slot> = sl.to_vec();
        if i >= sl.len() {
            out.push(new);
        } else if z <= 0.0 {
            out.insert(i, new);
        } else if let StackItem::Layer(l) = &sl[i].item {
            // split the layer around the needle; the parts keep its upper bound
            let hi = sl[i].var.map_or(f64::INFINITY, |v| v.1);
            let part = |t: f64| Slot { item: nl(&l.medium, t, l.label.clone()), var: Some((0.0, hi)), src: sl[i].src };
            out.splice(i..i + 1, [part(z), new, part(l.thickness_nm() - z)]);
        }
        out
    };
    let m0 = merit_of(&slots);
    let slopes = pt_core::par::map(&cands, |&c| (merit_of(&insert(&slots, c, EPS)) - m0) / EPS);
    let lowest = |v: &[f64]| v.iter().enumerate().filter(|(_, d)| d.is_finite()).fold(None, |b: Option<(usize, f64)>, (i, &d)| if b.is_none_or(|b| d < b.1) { Some((i, d)) } else { b });
    let end_of = |i: usize, z: f64| if i >= slots.len() { "back" } else if z <= 0.0 && i == 0 { "front" } else { "inside" };
    match lowest(&slopes) {
        // a needle lowers the merit (per nm, relative to the merit itself): insert it
        Some((best, slope)) if slope < -1e-6 * m0.max(1e-300) => {
            let (i, z, k) = cands[best];
            passes.push(json!({"pass": passes.len() + 1, "kind": "needle", "merit_before": m0, "slope_per_nm": slope, "material": k,
                "at_layer": i.min(slots.len()), "depth_nm": z, "end": end_of(i, z), "kept": true}));
            before_pass = Some((slots.clone(), m0));
            slots = insert(&slots, cands[best], EPS);
        }
        // none does: gradual evolution, a layer of finite thickness at either end (each material, up to
        // a half wave at the band's center in eighths), the one that leaves the lowest merit
        _ if grow => {
            let (wmin, wmax) = pts.iter().fold((f64::INFINITY, 0.0f64), |a, p| (a.0.min(p.wl), a.1.max(p.wl)));
            let wc = 0.5 * (wmin + wmax);
            let mut grows: Vec<(usize, f64, usize, f64)> = vec![];
            for (k, med) in needle_media.iter().enumerate() {
                let half = 1000.0 * wc / (2.0 * med.reference_index(wc).max(1e-3));
                for j in 1..=8 {
                    for at in [0, slots.len()] {
                        grows.push((at, 0.0, k, half * j as f64 / 8.0));
                    }
                }
            }
            let ms = pt_core::par::map(&grows, |&(i, z, k, d)| merit_of(&insert(&slots, (i, z, k), d)));
            let Some((best, mg)) = lowest(&ms) else {
                break;
            };
            let (i, z, k, d) = grows[best];
            passes.push(json!({"pass": passes.len() + 1, "kind": "grow", "merit_before": m0, "merit_inserted": mg, "material": k,
                "at_layer": i, "thickness_nm": d, "end": end_of(i, z), "kept": true}));
            before_pass = Some((slots.clone(), m0));
            slots = insert(&slots, (i, z, k), d);
        }
        _ => break,
    }
    history.push(merit_of(&slots));
    }
    let final_vals = values(&slots)?;
    m = {
        let r = resid(&final_vals);
        dot(&r, &r)
    };
    let mut tv: Vec<Value> = vec![];
    for (ti, t) in targets.iter().enumerate() {
        let ix: Vec<usize> = (0..pts.len()).filter(|&k| pts[k].t == ti).collect();
        tv.push(json!({"quantity": t.quantity, "value": t.value, "kind": t.kind.clone().unwrap_or_else(|| "eq".into()),
            "wl": ix.iter().map(|&k| pts[k].wl).collect::<Vec<_>>(), "aoi_deg": ix.iter().map(|&k| pts[k].aoi).collect::<Vec<_>>(),
            "start": ix.iter().map(|&k| start_vals[k]).collect::<Vec<_>>(), "now": ix.iter().map(|&k| final_vals[k]).collect::<Vec<_>>()}));
    }
    let out_coat = Coating { name: coat.name.clone(), items: slots.iter().map(|s| s.item.clone()).collect() };
    Ok(json!({"coating": out_coat, "varied": slots.iter().map(|s| s.var.is_some()).collect::<Vec<_>>(), "source": slots.iter().map(|s| s.src).collect::<Vec<_>>(), "merit_start": merit_start, "merit": m, "history": history,
        "iterations": iterations, "converged": converged, "removed": removed, "lambda": lambda, "targets": tv, "search": search,
        "needle": if needle { json!({"passes": passes, "materials": needle_media.len(), "layers": slots.len()}) } else { Value::Null },
        "jacobian": match (used_analytic, used_difference) { (true, false) => "analytic", (false, true) => "difference", (true, true) => "mixed", _ => "none" },
        "layers": out_coat.layer_count(), "thickness_nm": out_coat.total_thickness_nm()}))
}
