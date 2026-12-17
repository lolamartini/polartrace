//! `split`: non-sequential polarization ray splitting.
//!
//! Every ray of the source is split at every surface of the scene (the
//! prescription's physical surfaces plus rows marked `nonsequential`, such as
//! prism side faces) into its reflected and transmitted waves — one per crystal
//! mode in birefringent media — until a branch reaches the detector, leaves the
//! system, falls below `threshold` (fraction of the input power) or exceeds
//! `max_hits`. Each finished branch reports its path, power, end point and
//! direction, Jones matrix (input transverse basis → output local basis, √power)
//! and the output Stokes vector for the requested input polarization.
use super::*;
use pt_core::nonseq::{Options, Scene, SplitBranch};
use pt_core::polarization::jones_to_mueller;

fn local(p: &CM3, ki: &V3, ko: &V3) -> CM2 {
    let (xi, yi) = transverse_basis(ki);
    let (xo, yo) = transverse_basis(ko);
    let e = |a: &V3, b: &V3| cdot(&cv(a), &(p * cv(b)));
    CM2::new(e(&xo, &xi), e(&xo, &yi), e(&yo, &xi), e(&yo, &yi))
}

/// Descending power, compared on a relative grid of 10⁻⁹ (log scale) so that
/// near-equal powers (mirror-symmetric paths) are ordered by path in both
/// engines; a total order.
pub(crate) fn power_key(a: f64) -> i64 {
    if a > 0.0 && a.is_finite() { (a.ln() * 1e9).round() as i64 } else { i64::MIN }
}
pub(crate) fn by_power(a: f64, b: f64, sa: &str, sb: &str) -> std::cmp::Ordering {
    power_key(b).cmp(&power_key(a)).then_with(|| sa.cmp(sb))
}

pub fn signature(b: &SplitBranch) -> String {
    let mut parts: Vec<String> = b
        .steps
        .iter()
        .map(|s| {
            let k = match s.interaction {
                Interaction::Refract => "T",
                Interaction::Reflect => "R",
                Interaction::Tir => "TIR",
            };
            match &s.mode {
                Some(m) => format!("{}{}:{}", s.surface + 1, k, m),
                None => format!("{}{}", s.surface + 1, k),
            }
        })
        .collect();
    parts.push(if b.detected { "detector".into() } else if b.absorbed { "absorbed".into() } else { "out".into() });
    parts.join(" ")
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad split request: {e}"))?;
    let f = |k: &str, d: f64| req.get(k).and_then(|v| v.as_f64()).unwrap_or(d);
    let sys = t.prescription.build();
    let scene = Scene::from_prescription(&t.prescription, t.wl);
    let state0 = input_state(req);
    // one explicit ray ({r, k}) or the request's source
    let rays = match req.get("ray").filter(|v| !v.is_null()) {
        Some(_) => {
            let ray = single_ray(&t, req, &sys)?;
            vec![SrcRay { pupil: (ray.r.x, ray.r.y), ray: Ray::new(ray.r, ray.k.normalize(), ray.wavelength_um), state: state0, field: 0, aimed: None }]
        }
        None => t.rays(&sys, state0, false, None)?,
    };
    if rays.len() > 64 {
        return Err(format!("{} rays: ray splitting is limited to 64 input rays", rays.len()));
    }
    // default escape length: a third of the scene's extent
    let escape = match req.get("escape").and_then(|v| v.as_f64()) {
        Some(e) => e,
        None => {
            let (mut lo, mut hi) = (V3::repeat(f64::INFINITY), V3::repeat(f64::NEG_INFINITY));
            for s in &scene.surfaces {
                lo = lo.inf(&s.surface.origin);
                hi = hi.sup(&s.surface.origin);
            }
            ((hi - lo).norm() / 3.0).max(10.0)
        }
    };
    let base = Options { threshold: f("threshold", 1e-4).max(1e-14), max_hits: f("max_hits", 40.0) as usize, state: None, max_nodes: f("max_nodes", 20000.0) as usize, max_scatter: f("max_scatter", 1.0) as usize };
    let mut preps: Vec<(f64, pt_core::nonseq::PreparedScene)> = vec![];
    let mut out_rays = Vec::new();
    struct Agg {
        path: String,
        detected: bool,
        exit: Option<usize>,
        power: f64,
        rays: usize,
    }
    let mut aggs: Vec<Agg> = vec![];
    let (mut tot_det, mut tot_out, mut tot_drop, mut tot_abs) = (0.0, 0.0, 0.0, 0.0);
    let mut truncated = false;
    for sr in &rays {
        let pi = match preps.iter().position(|(w, _)| *w == sr.ray.wavelength_um) {
            Some(i) => i,
            None => {
                preps.push((sr.ray.wavelength_um, scene.prepare(sr.ray.wavelength_um)));
                preps.len() - 1
            }
        };
        let opt = Options { state: sr.state, ..base };
        let res = preps[pi].1.split(&sr.ray, &opt, escape);
        truncated |= res.truncated;
        let k0 = sr.ray.k.normalize();
        let s_in = match sr.state {
            Some((a, b)) => {
                let n = a.norm_sqr() + b.norm_sqr();
                [1.0, (a.norm_sqr() - b.norm_sqr()) / n, 2.0 * (a * b.conj()).re / n, 2.0 * (a * b.conj()).im / n]
            }
            None => [1.0, 0.0, 0.0, 0.0],
        };
        let (mut det, mut esc, mut abs) = (0.0, 0.0, 0.0);
        let mut bl = Vec::new();
        let mut order: Vec<usize> = (0..res.branches.len()).collect();
        let sigs: Vec<String> = res.branches.iter().map(signature).collect();
        order.sort_by(|a, b| by_power(res.branches[*a].power, res.branches[*b].power, &sigs[*a], &sigs[*b]));
        for bi in order {
            let b = &res.branches[bi];
            if b.detected {
                det += b.power;
            } else if b.absorbed {
                abs += b.power;
            } else {
                esc += b.power;
            }
            let j = local(&b.prt, &k0, &b.k) * c(b.flux.max(0.0).sqrt(), 0.0);
            let m = jones_to_mueller(&j);
            let mut so = [0.0; 4];
            for (i, x) in so.iter_mut().enumerate() {
                for (k, y) in s_in.iter().enumerate() {
                    *x += m[(i, k)] * y;
                }
            }
            // scattering depolarizes a fraction D of the light: that part keeps its power and loses its polarization
            let keep = 1.0 - b.depolarized;
            for x in so.iter_mut().skip(1) {
                *x *= keep;
            }
            let pp = (so[1] * so[1] + so[2] * so[2] + so[3] * so[3]).sqrt();
            let dop = if so[0] > 0.0 { pp / so[0] } else { f64::NAN };
            let psi = if so[1].hypot(so[2]) > 1e-9 * so[0] { 0.5 * so[2].atan2(so[1]) } else { f64::NAN };
            // (−90°, 90°]: atan2 of ±0 gives ±180° for the same axis
            let psi = if psi <= -0.5 * std::f64::consts::PI + 1e-12 { psi + std::f64::consts::PI } else { psi };
            let chi = if pp > 1e-12 * so[0] { 0.5 * (so[3] / pp).clamp(-1.0, 1.0).asin() } else { f64::NAN };
            let path = signature(b);
            let exit = if b.detected { None } else { b.steps.last().map(|s| s.surface) };
            match aggs.iter().position(|a| a.path == path) {
                Some(i) => {
                    aggs[i].power += b.power;
                    aggs[i].rays += 1;
                }
                None => aggs.push(Agg { path: path.clone(), detected: b.detected, exit, power: b.power, rays: 1 }),
            }
            bl.push(json!({
                "path": path,
                "steps": b.steps.iter().map(|st| json!({"surface": st.surface, "interaction": match st.interaction { Interaction::Refract => "refract", Interaction::Reflect => "reflect", Interaction::Tir => "tir" }, "mode": st.mode})).collect::<Vec<_>>(),
                "power": b.power, "detected": b.detected, "absorbed": b.absorbed,
                "points": b.points.iter().map(v3).collect::<Vec<_>>(), "r": v3(&b.r), "k": v3(&b.k), "dir": v3(&b.dir), "opl": b.opl,
                "depolarized": b.depolarized, "jones": cm2(&j), "stokes": so, "dop": dop, "psi_deg": psi.to_degrees(), "chi_deg": chi.to_degrees(),
            }));
        }
        tot_det += det;
        tot_out += esc;
        tot_drop += res.dropped;
        tot_abs += abs;
        out_rays.push(json!({"pupil": [sr.pupil.0, sr.pupil.1], "field": sr.field, "wl": sr.ray.wavelength_um, "detected": det, "escaped": esc, "absorbed": abs, "dropped": res.dropped, "truncated": res.truncated, "branches": bl}));
    }
    let nr = rays.len().max(1) as f64;
    aggs.sort_by(|a, b| by_power(a.power, b.power, &a.path, &b.path));
    Ok(json!({
        "rays": out_rays,
        "paths": aggs.iter().map(|a| json!({"path": a.path, "detected": a.detected, "exit_surface": a.exit, "power": a.power / nr, "rays": a.rays})).collect::<Vec<_>>(),
        "totals": {"detected": tot_det / nr, "escaped": tot_out / nr, "absorbed": tot_abs / nr, "dropped": tot_drop / nr},
        "scene_surfaces": scene.surfaces.len(), "surfaces": scene.surfaces.iter().map(|q| json!({"name": q.surface.name, "rows": q.rows, "nonsequential": q.surface.nonseq})).collect::<Vec<_>>(), "detector": scene.detector, "escape": escape, "truncated": truncated,
    }))
}
