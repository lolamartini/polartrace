//! `tolerance`: sensitivity analysis and Monte Carlo of manufacturing errors.
//!
//! Criterion: the RMS spot radius (µm), polychromatic, averaged over the
//! source's fields, each about its own centroid, on the image surface moved
//! along its normal to the best common focus (`compensator: "focus"`, default)
//! or left in place (`"none"`). The pupil rays are launched once from the
//! nominal system (an n × n grid over 99 % of the pupil, aimed at its stop when
//! requested) and reused, so the entrance pupil is fixed in object space as on a
//! real bench and no ray sits exactly on an aperture edge.
//!
//! Perturbations per row (the image row excluded; flats get no radius
//! tolerance; the last gap is the compensator when focusing): radius
//! `R → R(1 ± radius_frac)`, thickness `± thickness_mm`, decenter x and y
//! `± decenter_mm`, tilt about x and y `± tilt_deg` (that surface only), and for
//! refracting rows into glass the index `± index` (all wavelengths). Each is
//! applied with both signs; the table lists the criterion changes and the
//! worse of the two, and the RSS of those is the usual estimate of the
//! combined change. Monte Carlo draws every perturbation at once, uniform in
//! ±tolerance (or normal with σ = tolerance/2), with a 32-bit generator
//! (mulberry32) seeded per trial by `item_seed(seed, trial)` (pt_core::par) so both engines draw the same
//! numbers, and trials can run in parallel in any order. A
//! system that vignettes more than half of any field's rays is reported as lost.
//!
//! **Polarization** (0.22). Every evaluation also gives, over all rays that
//! reach the image, the RMS retardance (geometric rotation removed), mean
//! diattenuation, mean cross-polarized leak (input: the request's
//! polarization, else x) and mean unpolarized transmission. `criterion` picks
//! which ranks the table and drives the RSS and Monte Carlo summary:
//! `rms_spot_um` (default), `retardance_rms_deg`, `diattenuation_mean`,
//! `leak_mean` or `transmission_mean` (for which a fall counts as worse); the
//! others are reported alongside (`metrics_plus`/`metrics_minus` per
//! perturbation, `metrics` statistics for the Monte Carlo). Two more
//! perturbations: every coating's layer thicknesses scaled by `1 ± coating_frac`
//! (per surface; default 1 %), and, for glass rows without their own stress
//! model, uniform stress birefringence `± stress_nm_per_cm` (default 0 = off;
//! slow axis at 45° to local x for + and at −45° for −, the worst case for
//! x or y input; in the Monte Carlo the axis
//! azimuth is drawn uniformly in [0°, 180°) after the magnitude).
//!
//! **Whole elements.** `element_decenter_mm` and `element_tilt_deg` (default 0 =
//! off) move every glass element (a cemented group counts as one) as a rigid body:
//! decentered along x and y, and tilted about the x and y axes through its front
//! vertex. The rows keep their places on the axis: each surface gets the decenter
//! and tilt of the rigid motion, and the small axial shifts go into the
//! thicknesses before it (taken back after the last surface).
//!
//! **Image quality.** `rms_spot_worst_um` is the worst field's spot;
//! `wavefront_rms_worst_waves` (primary wavelength) and `mtf` (at `mtf_nu`, lowest
//! over fields and directions, polychromatic) are those of the `metrics` command
//! for each build, its image moved to the best common focus of the spots when
//! focusing. The last two trace a pupil per field and build, so they are computed
//! only as the criterion.
//!
//! A misspelled or impossible tolerance, compensator, distribution or `per_row`
//! entry is an error, never a silently different analysis.
use super::*;
use pt_core::analysis::FocusSums;

pub(crate) struct Rng(pub(crate) u32);
impl Rng {
    pub(crate) fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6D2B79F5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
}

#[derive(Clone)]
struct Pert {
    row: usize,
    kind: &'static str,
    tol: f64,
    /// The surfaces of a whole element (kinds `element_…`).
    rows: Vec<usize>,
}

/// The kinds of perturbation, as in the table and `per_row`.
const KINDS: [&str; 13] = ["radius", "thickness", "decenter_x", "decenter_y", "tilt_x", "tilt_y", "index", "coating", "stress", "element_decenter_x", "element_decenter_y", "element_tilt_x", "element_tilt_y"];
/// The keys of `tolerances` and their defaults.
const TOLS: [(&str, f64); 9] = [("radius_frac", 0.002), ("thickness_mm", 0.05), ("decenter_mm", 0.02), ("tilt_deg", 0.02), ("index", 0.0005), ("coating_frac", 0.01), ("stress_nm_per_cm", 0.0), ("element_decenter_mm", 0.0), ("element_tilt_deg", 0.0)];

/// The object `req[key]` (empty when absent), with only the keys `ok`.
fn strict<'a>(req: &'a Value, key: &str, ok: &[&str]) -> Result<Option<&'a serde_json::Map<String, Value>>, String> {
    let v = &req[key];
    if v.is_null() {
        return Ok(None);
    }
    let o = v.as_object().ok_or(format!("{key} must be an object"))?;
    match o.keys().find(|k| !ok.contains(&k.as_str())) {
        Some(k) => Err(format!("{key}: unknown field `{k}`, expected one of {}", ok.join(", "))),
        None => Ok(Some(o)),
    }
}

/// The glass elements: runs of surfaces from air into glass and back to air (cemented surfaces included), each
/// with whether it can be moved as a unit (no coordinate break or absolute placing inside).
fn elements(p: &Prescription, wl: f64) -> Vec<(Vec<usize>, bool)> {
    let mut out = vec![];
    let mut cur: Vec<usize> = vec![];
    let mut glass = p.ambient.index(wl).re > 1.01;
    for (i, r) in p.rows.iter().enumerate() {
        if r.nonsequential {
            continue;
        }
        let after = if r.mirror || r.follow == Follow::Fold || r.surface_mode == Some(pt_core::surface::Behaviour::Reflect) { glass } else { r.material.index(wl).re > 1.01 };
        if after && !glass {
            cur = vec![i];
        } else if !cur.is_empty() {
            cur.push(i);
            if !after {
                let ok = cur.iter().all(|j| p.rows[*j].follow == Follow::None && p.rows[*j].global.is_none());
                out.push((std::mem::take(&mut cur), ok));
            }
        }
        glass = after;
    }
    out
}

/// Rx(a)·Ry(b)·Rz(c), degrees: the order of a row's tilt.
fn rot_xyz(a: f64, b: f64, c: f64) -> M3 {
    use pt_core::math::{rot_x, rot_y, rot_z};
    rot_x(a.to_radians()) * rot_y(b.to_radians()) * rot_z(c.to_radians())
}

/// Tilt a whole element by `deg` about the x (`axis` 0) or y axis through its front vertex.
fn tilt_element(p: &mut Prescription, rows: &[usize], axis: usize, deg: f64) {
    let rm = if axis == 0 { rot_xyz(deg, 0.0, 0.0) } else { rot_xyz(0.0, deg, 0.0) };
    let front = p.rows[rows[0]].decenter;
    let (mut z, mut shift) = (0.0, 0.0);
    for (j, &i) in rows.iter().enumerate() {
        let r = &mut p.rows[i];
        let v = rm * V3::new(r.decenter[0] - front[0], r.decenter[1] - front[1], z);
        let dz = v.z - z;
        z += r.thickness;
        r.decenter = [front[0] + v.x, front[1] + v.y];
        r.tilt = crate::zmx::tilt_angles(&(rm * rot_xyz(r.tilt[0], r.tilt[1], r.tilt[2])));
        if j > 0 {
            p.rows[rows[j - 1]].thickness += dz - shift;
        }
        shift = dz;
    }
    p.rows[rows[rows.len() - 1]].thickness -= shift;
}

/// The prescription with its image surface moved by `dz` along its own normal.
fn refocused(p: &Prescription, dz: f64) -> Prescription {
    let mut q = p.clone();
    let seq: Vec<usize> = (0..q.rows.len()).filter(|i| !q.rows[*i].nonsequential).collect();
    if dz == 0.0 || seq.len() < 2 {
        return q;
    }
    let (a, b) = (seq[seq.len() - 2], seq[seq.len() - 1]);
    let normal = |t: [f64; 3]| rot_xyz(t[0], t[1], t[2]) * V3::z();
    if let Some(g) = q.rows[b].global.as_mut() {
        let n = normal(g.tilt);
        for (o, d) in g.origin.iter_mut().zip([n.x, n.y, n.z]) {
            *o += dz * d;
        }
        return q;
    }
    let n = normal(q.rows[b].tilt);
    q.rows[a].thickness += dz * n.z;
    q.rows[b].decenter[0] += dz * n.x;
    q.rows[b].decenter[1] += dz * n.y;
    q
}

fn scale_items(items: &mut [pt_core::thinfilm::coating::StackItem], f: f64) {
    use pt_core::thinfilm::coating::{StackItem, Thickness};
    for it in items.iter_mut() {
        match it {
            StackItem::Layer(l) => l.thickness = Thickness::Nm(l.thickness_nm() * f),
            StackItem::Repeat { items, .. } => scale_items(items, f),
        }
    }
}

/// The figures of one evaluation: RMS spot (µm), RMS retardance (deg), mean
/// diattenuation, mean leak, mean transmission, the worst field's RMS spot (µm); and, only as the criterion, the
/// worst field's RMS wavefront (waves) and the lowest MTF.
const METRICS: [&str; 8] = ["rms_spot_um", "retardance_rms_deg", "diattenuation_mean", "leak_mean", "transmission_mean", "rms_spot_worst_um", "wavefront_rms_worst_waves", "mtf"];
type Figures = [f64; 8];

fn apply(p: &mut Prescription, q: &Pert, x: f64, ang: f64) {
    match q.kind {
        "element_decenter_x" | "element_decenter_y" => {
            for i in &q.rows {
                p.rows[*i].decenter[(q.kind == "element_decenter_y") as usize] += x;
            }
            return;
        }
        "element_tilt_x" | "element_tilt_y" => return tilt_element(p, &q.rows, (q.kind == "element_tilt_y") as usize, x),
        _ => {}
    }
    let r = &mut p.rows[q.row];
    match q.kind {
        "coating" => scale_items(&mut r.coating.items, 1.0 + x),
        "stress" => r.stress = Some(pt_core::stress::Stress { kind: "uniform".into(), nm_per_cm: x, angle_deg: ang, radius: None, power: None }),
        "radius" => {
            if let Some(rad) = r.radius {
                r.radius = Some(rad * (1.0 + x));
            }
        }
        "thickness" => r.thickness += x,
        "decenter_x" => r.decenter[0] += x,
        "decenter_y" => r.decenter[1] += x,
        "tilt_x" => r.tilt[0] += x,
        "tilt_y" => r.tilt[1] += x,
        "index" => r.material = Material::Offset { base: Box::new(r.material.clone()), dn: x },
        _ => {}
    }
}

/// Figures ([`METRICS`]) for a system and pre-launched rays grouped by field;
/// all NaN when the system is lost.
fn criterion(p: &Prescription, rays: &[Vec<Ray>], focus: bool, st: (C, C)) -> (Figures, f64) {
    let lost = ([f64::NAN; 8], 0.0);
    let sys = p.build();
    let Some(ls) = sys.image() else { return lost };
    let (mut s_r, mut n_r, mut s_d, mut s_l, mut s_t, mut n_ok) = (0.0, 0usize, 0.0, 0.0, 0.0, 0usize);
    let rt = ls.rotation.transpose();
    let mut cache = PrepCache::new(&sys);
    let mut sums: Vec<FocusSums> = vec![];
    for fr in rays {
        let mut pts = vec![];
        let traced = cache.trace_many(fr, false);
        for (r, path) in fr.iter().zip(&traced) {
            if path.ok() {
                let l = rt * (path.end.r - ls.origin);
                pts.push((l.x, l.y, rt * path.end.k));
                if !path.hits.is_empty() {
                    let q = crate::optimize::ray_pol(&crate::optimize::PolEnd::from_path(path), &r.k, st);
                    if q[0].is_finite() {
                        s_r += q[0] * q[0];
                        n_r += 1;
                    }
                    s_d += q[1];
                    s_l += q[2];
                    s_t += q[3];
                    n_ok += 1;
                }
            }
        }
        // a trial that vignettes more than half of a field's rays is counted as lost
        if pts.is_empty() || 2 * pts.len() < fr.len() {
            return lost;
        }
        sums.push(FocusSums::from_rays(&pts));
    }
    summary(&sums, focus, [s_r, s_d, s_l, s_t], n_r, n_ok)
}

/// The figures from each field's focus sums and the polarization sums
/// (Σ retardance², Σ diattenuation, Σ leak, Σ transmission), and the image shift to the best focus.
fn summary(sums: &[FocusSums], focus: bool, [s_r, s_d, s_l, s_t]: [f64; 4], n_r: usize, n_ok: usize) -> (Figures, f64) {
    let dz = if focus {
        let mut all = FocusSums::default();
        for s in sums {
            all.add(s);
        }
        all.best_shift()
    } else {
        0.0
    };
    let mean = |s: f64, k: usize| if k > 0 { s / k as f64 } else { f64::NAN };
    let worst = 1000.0 * sums.iter().map(|s| s.rms_at(dz)).fold(0.0, f64::max);
    ([1000.0 * sums.iter().map(|s| s.rms_at(dz)).sum::<f64>() / sums.len() as f64, mean(s_r, n_r).sqrt(), mean(s_d, n_ok), mean(s_l, n_ok), mean(s_t, n_ok), worst, f64::NAN, f64::NAN], dz)
}

/// [`criterion`] for many systems at once through the batch tracer (`backend`,
/// `precision`): every system, field and wavelength in one call, so a GPU traces a
/// whole sensitivity table or Monte Carlo run in one launch. Polarization figures
/// where the batch tracer can trace them (else NaN; an error when `need_pol`).
fn criteria_batch(ps: &[Prescription], rays: &[Vec<Ray>], focus: bool, st: (C, C), mode: crate::optimize::BatchMode, need_pol: bool) -> Result<Vec<(Figures, f64)>, String> {
    use pt_core::batch::{BatchSystem, Stop};
    // the rays grouped by field and wavelength (the same for every system)
    let mut wls: Vec<f64> = vec![];
    for r in rays.iter().flatten() {
        if !wls.contains(&r.wavelength_um) {
            wls.push(r.wavelength_um);
        }
    }
    let groups: Vec<(usize, usize, Vec<Ray>)> = rays.iter().enumerate().flat_map(|(fi, fr)| wls.iter().enumerate().map(move |(wi, wl)| (fi, wi, fr.iter().filter(|r| r.wavelength_um == *wl).copied().collect::<Vec<Ray>>()))).filter(|g| !g.2.is_empty()).collect();
    struct Built {
        ls: Option<pt_core::surface::Surface>,
        per_wl: Vec<BatchSystem>,
        pol: bool,
    }
    let built: Vec<Result<Built, String>> = pt_core::par::map(ps, |p| {
        let sys = p.build();
        let Some(ls) = sys.image().cloned() else { return Ok(Built { ls: None, per_wl: vec![], pol: false }) };
        let per_wl = wls.iter().map(|wl| BatchSystem::new(&sys.prepare(*wl))).collect::<Result<Vec<_>, _>>()?;
        let unsupported = per_wl.iter().find_map(|b| b.pol_unsupported.clone());
        if let (true, Some(why)) = (need_pol, &unsupported) {
            return Err(why.clone());
        }
        Ok(Built { ls: Some(ls), per_wl, pol: unsupported.is_none() })
    });
    let built = built.into_iter().collect::<Result<Vec<_>, _>>()?;
    // what each traced ray becomes as it is traced or read back: where it lands and its direction
    // (image frame), and its polarization figures (`None`: traced without polarization)
    type Got = Option<((f64, f64, V3), Option<Option<[f64; 4]>>)>;
    // two calls at most: the systems traced with polarization, and those without
    let mut traced: Vec<Option<Vec<Got>>> = vec![];
    traced.resize_with(built.len() * groups.len(), || None);
    for want in [true, false] {
        let which: Vec<usize> = (0..built.len()).filter(|k| built[*k].ls.is_some() && built[*k].pol == want).collect();
        let built = &built;
        let groups = &groups;
        let jobs: Vec<(&BatchSystem, &[Ray])> = which.iter().flat_map(|k| groups.iter().map(move |g| (&built[*k].per_wl[g.1], g.2.as_slice()))).collect();
        if jobs.is_empty() {
            continue;
        }
        let out = crate::batch::trace_jobs_map(mode.gpu, mode.precision, &jobs, want, |j, i, br, bp| -> Got {
            if br.stop != Stop::Ok {
                return None;
            }
            let ls = built[which[j / groups.len()]].ls.as_ref().expect("traced systems have an image");
            let rt = ls.rotation.transpose();
            // relative to the image vertex before rounding to f64 (keeps the low words of a dd/qf128 position)
            let d = V3::new((br.r[0].0 - ls.origin.x) + br.r[0].1, (br.r[1].0 - ls.origin.y) + br.r[1].1, (br.r[2].0 - ls.origin.z) + br.r[2].1);
            let l = rt * d;
            let kk = V3::new(br.k[0].0 + br.k[0].1, br.k[1].0 + br.k[1].1, br.k[2].0 + br.k[2].1);
            let r0 = &groups[j % groups.len()].2[i];
            let q = bp.map(|bp| bp.hit.then(|| crate::optimize::ray_pol(&crate::optimize::PolEnd::from_batch(br, bp), &r0.k, st)));
            Some(((l.x, l.y, rt * kk), q))
        })?;
        for (j, o) in out.into_iter().enumerate() {
            traced[which[j / groups.len()] * groups.len() + j % groups.len()] = Some(o);
        }
    }
    let nf = rays.len();
    Ok(pt_core::par::map_range(built.len(), |k| {
        let lost = ([f64::NAN; 8], 0.0);
        if built[k].ls.is_none() {
            return lost;
        }
        let mut pts: Vec<Vec<(f64, f64, V3)>> = vec![vec![]; nf];
        let (mut acc, mut n_r, mut n_ok) = ([0.0; 4], 0usize, 0usize);
        for (g, (fi, _, _)) in groups.iter().enumerate() {
            let Some(got) = &traced[k * groups.len() + g] else { return lost };
            for (p, q) in got.iter().flatten() {
                pts[*fi].push(*p);
                match q {
                    Some(Some(q)) => {
                        if q[0].is_finite() {
                            acc[0] += q[0] * q[0];
                            n_r += 1;
                        }
                        acc[1] += q[1];
                        acc[2] += q[2];
                        acc[3] += q[3];
                        n_ok += 1;
                    }
                    Some(None) => {}
                    None => {
                        // no polarization traced: the figures are undefined
                        acc = [f64::NAN; 4];
                        n_r = 1;
                        n_ok = 1;
                    }
                }
            }
        }
        let mut sums = vec![];
        for (fi, fp) in pts.iter().enumerate() {
            if fp.is_empty() || 2 * fp.len() < rays[fi].len() {
                return lost;
            }
            sums.push(FocusSums::from_rays(fp));
        }
        summary(&sums, focus, acc, n_r, n_ok)
    }))
}

/// The figures as JSON; the last two only when one is the criterion (`ci`).
fn metrics_json(m: &Figures, ci: usize) -> Value {
    let mut o = serde_json::Map::new();
    for (_, (k, v)) in METRICS.iter().zip(m).enumerate().filter(|(i, _)| *i < 6 || *i == ci) {
        o.insert(k.to_string(), if v.is_finite() { json!(v) } else { Value::Null });
    }
    Value::Object(o)
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad tolerance request: {e}"))?;
    let sys = t.prescription.build();
    let n = (req.get("n").and_then(|v| v.as_u64()).unwrap_or(7) as usize).clamp(3, 31);
    let focus = match &req["compensator"] {
        Value::Null => true,
        Value::String(c) if c == "focus" => true,
        Value::String(c) if c == "none" => false,
        o => return Err(format!("unknown compensator {o}: \"focus\" or \"none\" (other compensators go in `compensators`)")),
    };
    let tkeys: Vec<&str> = TOLS.iter().map(|t| t.0).collect();
    let tl = strict(req, "tolerances", &tkeys)?;
    let mut tols = [0.0; 9];
    for (x, (k, d)) in tols.iter_mut().zip(TOLS) {
        *x = match tl.and_then(|o| o.get(k)) {
            None | Some(Value::Null) => d,
            Some(v) => v.as_f64().filter(|v| *v >= 0.0).ok_or(format!("tolerances: {k} must be a number ≥ 0"))?,
        };
    }
    let [tr, tt, td, ta, tn, tc, ts, ed, et] = tols;
    let cname = req.get("criterion").and_then(|v| v.as_str()).unwrap_or("rms_spot_um");
    let ci = METRICS.iter().position(|m| *m == cname).ok_or_else(|| format!("unknown tolerance criterion '{cname}': one of {}", METRICS.join(", ")))?;
    let nu = req["mtf_nu"].as_f64().filter(|v| *v > 0.0);
    if ci == 7 && nu.is_none() {
        return Err("the mtf criterion needs mtf_nu, the spatial frequency (cycles/mm)".into());
    }
    let pn = req["pupil_n"].as_u64().map(|n| (n as usize).max(3) | 1);
    // a fall in transmission or MTF is the degradation
    let sg = if ci == 4 || ci == 7 { -1.0 } else { 1.0 };
    let mc = strict(req, "monte_carlo", &["trials", "distribution", "seed"])?.cloned().map(Value::Object).unwrap_or(json!({}));
    let count = |k: &str, d: u64| match &mc[k] { Value::Null => Ok(d), v => v.as_u64().ok_or(format!("monte_carlo: {k} must be a whole number ≥ 0")) };
    let (trials, seed) = ((count("trials", 50)?.min(2000)) as usize, count("seed", 1)? as u32);
    let normal = match mc["distribution"].as_str() {
        _ if mc["distribution"].is_null() => false,
        Some("uniform") => false,
        Some("normal") => true,
        _ => return Err(format!("monte_carlo: unknown distribution {}: \"uniform\" or \"normal\"", mc["distribution"])),
    };
    let st = input_state(req).unwrap_or((c(1.0, 0.0), c(0.0, 0.0)));
    // rays from the nominal system, grouped by field: an n × n grid over 99 % of the
    // pupil (on the stop when aiming), so a ray exactly on an aperture edge is not
    // clipped or let through by round-off when a surface moves
    if t.kind() == "list" {
        return Err("tolerancing needs a collimated beam or a point source, not a ray list".into());
    }
    let nf = t.launches()?.len();
    if nf == 0 {
        return Err("no rays to trace".into());
    }
    let mut rays: Vec<Vec<Ray>> = vec![vec![]; nf];
    for (fi, fr) in rays.iter_mut().enumerate() {
        let la = analyses::Launcher::new(&t, &sys, fi)?;
        for wl in t.wavelengths() {
            for j in 0..n {
                for i in 0..n {
                    let (px, py) = (-1.0 + 2.0 * i as f64 / (n - 1) as f64, -1.0 + 2.0 * j as f64 / (n - 1) as f64);
                    if px * px + py * py <= 1.0 + 1e-12 {
                        fr.push(la.ray(0.99 * px, 0.99 * py, wl));
                    }
                }
            }
        }
    }
    // compensators: variables re-optimized (RMS spot, `compensator_iter` DLS iterations) after every perturbation
    let comps: Vec<crate::optimize::VarSpec> = serde_json::from_value(req.get("compensators").cloned().filter(|v| !v.is_null()).unwrap_or(json!([]))).map_err(|e| format!("bad compensators: {e}"))?;
    let citer = req.get("compensator_iter").and_then(|v| v.as_u64()).unwrap_or(5);
    // assembly shims (0.27): a compensator with `step` is snapped to the nearest multiple of the step
    // from its design value after optimization (a spacer chosen from a kit), then the build is evaluated
    let steps: Vec<f64> = (0..comps.len()).map(|j| req["compensators"][j]["step"].as_f64().filter(|s| *s > 0.0).unwrap_or(0.0)).collect();
    let base_vals: Vec<f64> = comps.iter().map(|v| crate::optimize::get_var(&t.prescription, v)).collect::<Result<Vec<_>, _>>()?;
    let snap = |j: usize, x: f64| if steps[j] > 0.0 { base_vals[j] + ((x - base_vals[j]) / steps[j]).round() * steps[j] } else { x };
    // with `backend`/`precision` the nominal compensation must succeed: otherwise a request the batch
    // tracer cannot run would quietly leave every build uncompensated
    let batch = ["backend", "precision"].iter().any(|k| req.get(*k).is_some_and(|v| !v.is_null()));
    let mode = crate::batch::mode(req)?;
    // the figures of many systems: the full tracer system by system (in parallel), or the
    // batch tracer all at once
    let eval = |ps: &[Prescription]| -> Result<Vec<Figures>, String> {
        let base = match mode {
            Some(m) => criteria_batch(ps, &rays, focus, st, m, (1..5).contains(&ci))?,
            None => pt_core::par::map(ps, |p| criterion(p, &rays, focus, st)),
        };
        if ci < 6 {
            return Ok(base.into_iter().map(|b| b.0).collect());
        }
        // the wavefront or MTF of each build that is not lost, at its focus
        pt_core::par::map_range(ps.len(), |k| -> Result<Figures, String> {
            let (mut m, dz) = base[k];
            if !m[0].is_finite() {
                return Ok(m);
            }
            let q = refocused(&ps[k], dz);
            if ci == 7 {
                let mut r = json!({"wavelengths": req["wavelengths"], "weights": req["weights"], "n": pn.unwrap_or(21), "m": 64});
                r["monochromatic"] = json!(false);
                m[7] = crate::metrics::worst_mtf(&r, &serde_json::to_value(&q).map_err(|e| e.to_string())?, &req["source"], t.wl, nu.unwrap_or(f64::NAN))?;
                return Ok(m);
            }
            let mut tq = t.clone();
            tq.prescription = q;
            tq.batch = None;
            m[6] = 0.0;
            for fi in 0..nf {
                m[6] = match crate::psf::jones_pupil_at(&tq, pn.unwrap_or(11), fi, t.wl, None) { Ok(jp) => m[6].max(jp.rms_waves), Err(_) => f64::NAN };
                if !m[6].is_finite() {
                    break;
                }
            }
            Ok(m)
        }).into_iter().collect()
    };
    let compensate = |p: &Prescription, strict: bool| -> Result<(Prescription, Vec<f64>), String> {
        if comps.is_empty() {
            return Ok((p.clone(), vec![]));
        }
        let mut r = json!({"cmd": "optimize", "prescription": serde_json::to_value(p).map_err(|e| e.to_string())?, "variables": req["compensators"], "max_iter": citer, "operands": {"spot_weight": 1.0}});
        // backend/precision: the compensator's merit traced by the batch tracer (CPU or GPU)
        for k in ["wl", "wavelengths", "source", "polarization", "backend", "precision"] {
            if let Some(v) = req.get(k) {
                r[k] = v.clone();
            }
        }
        // the optimizer's pupil grid (the tolerancing source usually has none)
        r["source"]["n"] = json!(req.get("compensator_rays").and_then(|v| v.as_u64()).unwrap_or(7));
        r["source"]["pattern"] = json!("grid");
        let mut q = p.clone();
        match crate::optimize::run(&r) {
            Ok(out) => {
                let vals: Vec<f64> = out["variables"].as_array().map(|a| a.iter().enumerate().map(|(j, v)| snap(j, v["value"].as_f64().unwrap_or(0.0))).collect()).unwrap_or_default();
                for (v, x) in comps.iter().zip(&vals) {
                    crate::optimize::set_var(&mut q, v, *x);
                }
                Ok((q, vals))
            }
            Err(e) if strict => Err(format!("compensator: {e}")),
            Err(_) => {
                let vals = comps.iter().map(|v| crate::optimize::get_var(p, v)).collect::<Result<Vec<_>, _>>()?;
                Ok((q, vals))
            }
        }
    };
    let (pnom, cnom) = compensate(&t.prescription, batch)?;
    let nom = eval(std::slice::from_ref(&pnom))?[0];
    if !nom[0].is_finite() {
        return Err("the nominal system loses every ray of a field".into());
    }
    let nominal = nom[ci];
    if !nominal.is_finite() {
        return Err(format!("{cname} is undefined for the nominal system"));
    }
    // the perturbation list
    let rows = &t.prescription.rows;
    let last = rows.len().saturating_sub(1);
    // every perturbation a row can have, with the general tolerance; those left at 0 are dropped after `per_row`
    let mut perts: Vec<Pert> = vec![];
    let mut warnings: Vec<String> = vec![];
    for (i, r) in rows.iter().enumerate() {
        if i == last || r.nonsequential {
            continue;
        }
        let mut add = |kind: &'static str, tol: f64| perts.push(Pert { row: i, kind, tol, rows: vec![] });
        if r.radius.is_some() {
            add("radius", tr);
        }
        if !(focus && i + 1 == last) {
            add("thickness", tt);
        }
        add("decenter_x", td);
        add("decenter_y", td);
        add("tilt_x", ta);
        add("tilt_y", ta);
        let glassy = !r.mirror && r.material.index(t.wl).re > 1.01;
        if glassy {
            add("index", tn);
        }
        if r.coating.layer_count() > 0 {
            add("coating", tc);
        }
        if glassy && r.stress.is_none() && r.crystal.is_none() {
            add("stress", ts);
        }
    }
    // after the surfaces, so a Monte Carlo without them draws the same numbers
    for (el, ok) in elements(&t.prescription, t.wl) {
        if !ok {
            if ed > 0.0 || et > 0.0 {
                warnings.push(format!("the element on rows {} to {} is not moved as a whole: a coordinate break or an absolute position is part of it", el[0] + 1, el[el.len() - 1] + 1));
            }
            continue;
        }
        for (kind, tol) in [("element_decenter_x", ed), ("element_decenter_y", ed), ("element_tilt_x", et), ("element_tilt_y", et)] {
            perts.push(Pert { row: el[0], kind, tol, rows: el.clone() });
        }
    }
    // per-row overrides (0.27, cost-aware tolerancing): [{row, kind, tol}], tol 0 drops the perturbation
    if !req["per_row"].is_null() {
        for (k, o) in req["per_row"].as_array().ok_or("per_row must be a list of {row, kind, tol}")?.iter().enumerate() {
            let (Some(row), Some(kind), Some(tol)) = (o["row"].as_u64(), o["kind"].as_str(), o["tol"].as_f64().filter(|t| *t >= 0.0)) else {
                return Err(format!("per_row {k}: give row (from 0), kind and tol (≥ 0)"));
            };
            if !KINDS.contains(&kind) {
                return Err(format!("per_row {k}: unknown kind '{kind}': one of {}", KINDS.join(", ")));
            }
            let has: Vec<&str> = perts.iter().filter(|q| q.row == row as usize).map(|q| q.kind).collect();
            match perts.iter_mut().find(|q| q.row == row as usize && q.kind == kind) {
                Some(q) => q.tol = tol,
                None if row as usize >= last => return Err(format!("per_row {k}: row {} has no tolerances (the image, or past the end)", row + 1)),
                None => return Err(format!("per_row {k}: row {} has no {kind} tolerance; it has {}", row + 1, has.join(", "))),
            }
        }
    }
    perts.retain(|q| q.tol > 0.0);
    let mut table = vec![];
    let mut rss = 0.0;
    // the sensitivity runs are independent: parallel when worth it (pt_core::par), results in list order
    // (`_mc_only`, set by tolerance_cost's verification: the trials alone, no table)
    let listed: &[_] = if req["_mc_only"] == true { &[] } else { &perts };
    let builds = pt_core::par::map(listed, |q| -> Result<[Prescription; 2], String> {
        let mut pp = pnom.clone();
        apply(&mut pp, q, q.tol, if q.kind == "stress" { 45.0 } else { 0.0 });
        let mut pm = pnom.clone();
        apply(&mut pm, q, -q.tol, if q.kind == "stress" { 45.0 } else { 0.0 });
        Ok([compensate(&pp, false)?.0, compensate(&pm, false)?.0])
    });
    let builds: Vec<Prescription> = builds.into_iter().collect::<Result<Vec<_>, _>>()?.into_iter().flatten().collect();
    let figs = eval(&builds)?;
    for (k, q) in listed.iter().enumerate() {
        let (mp, mm) = (figs[2 * k], figs[2 * k + 1]);
        let (plus, minus) = (mp[ci], mm[ci]);
        let (dp, dm) = (plus - nominal, minus - nominal);
        let worst = if dp.is_finite() && dm.is_finite() { (sg * dp).max(sg * dm) } else { f64::INFINITY };
        if worst.is_finite() {
            rss += worst.max(0.0) * worst.max(0.0);
        }
        let mut line = json!({"row": q.row, "name": rows[q.row].name, "kind": q.kind, "tolerance": q.tol,
            "plus": if plus.is_finite() { json!(plus) } else { Value::Null }, "minus": if minus.is_finite() { json!(minus) } else { Value::Null },
            "delta_plus": if dp.is_finite() { json!(dp) } else { Value::Null }, "delta_minus": if dm.is_finite() { json!(dm) } else { Value::Null },
            "worst": if worst.is_finite() { json!(worst) } else { Value::Null },
            "metrics_plus": metrics_json(&mp, ci), "metrics_minus": metrics_json(&mm, ci)});
        if !q.rows.is_empty() {
            line["rows"] = json!(q.rows);
        }
        table.push((worst, line));
    }
    // descending by the worse sign, compared at 1e-9 µm so twins (x/y) keep the list order in both engines
    let key = |a: f64| if a.is_finite() { (a * 1e9).round() } else { f64::INFINITY };
    let mut idx: Vec<usize> = (0..table.len()).collect();
    idx.sort_by(|&i, &j| key(table[j].0).partial_cmp(&key(table[i].0)).unwrap_or(std::cmp::Ordering::Equal).then(i.cmp(&j)));
    let table: Vec<(f64, Value)> = idx.into_iter().map(|i| table[i].clone()).collect();
    let rss = rss.sqrt();
    // Monte Carlo
    let mut vals = vec![];
    let mut all: Vec<Figures> = vec![];
    let mut lost = 0usize;
    let mut moves: Vec<Vec<f64>> = vec![vec![]; comps.len()];
    // each trial draws from its own stream (0.28), so the trials are independent and run in parallel
    // when worth it, with the same numbers in any order and in both engines
    let trial = |k: usize| -> Result<(Prescription, Vec<f64>), String> {
        let mut rng = Rng(pt_core::par::item_seed(seed, k as u32));
        let mut pp = pnom.clone();
        for q in &perts {
            let x = if normal {
                let (u1, u2) = (rng.next().max(1e-300), rng.next());
                0.5 * q.tol * (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos()
            } else {
                q.tol * (2.0 * rng.next() - 1.0)
            };
            let ang = if q.kind == "stress" { 180.0 * rng.next() } else { 0.0 };
            apply(&mut pp, q, x, ang);
        }
        compensate(&pp, false)
    };
    let (builds, cvs): (Vec<Prescription>, Vec<Vec<f64>>) = pt_core::par::map_range(trials, trial).into_iter().collect::<Result<Vec<_>, _>>()?.into_iter().unzip();
    let figs = eval(&builds)?;
    for (m, cv) in figs.into_iter().zip(cvs) {
        let v = m[ci];
        if m[0].is_finite() && v.is_finite() {
            vals.push(v);
            all.push(m);
            for (j, x) in cv.iter().enumerate() {
                moves[j].push(x - cnom[j]);
            }
        } else {
            lost += 1;
        }
    }
    let mut sorted = vals.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let nv = sorted.len();
    let pct = |p: f64| if nv == 0 { f64::NAN } else { sorted[((p * (nv - 1) as f64).round() as usize).min(nv - 1)] };
    let mean = if nv > 0 { sorted.iter().sum::<f64>() / nv as f64 } else { f64::NAN };
    let sd = if nv > 1 { (sorted.iter().map(|x| (x - mean) * (x - mean)).sum::<f64>() / (nv - 1) as f64).sqrt() } else { 0.0 };
    let nz = |x: f64| if x.is_finite() { json!(x) } else { Value::Null };
    // statistics of every figure over the trials that were not lost
    let mut mstats = serde_json::Map::new();
    for (k, name) in METRICS.iter().enumerate().filter(|(k, _)| *k < 6 || *k == ci) {
        let mut xs: Vec<f64> = all.iter().map(|m| m[k]).filter(|x| x.is_finite()).collect();
        xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let n = xs.len();
        let mu = if n > 0 { xs.iter().sum::<f64>() / n as f64 } else { f64::NAN };
        let sdv = if n > 1 { (xs.iter().map(|x| (x - mu) * (x - mu)).sum::<f64>() / (n - 1) as f64).sqrt() } else { 0.0 };
        let q = |p: f64| if n == 0 { f64::NAN } else { xs[((p * (n - 1) as f64).round() as usize).min(n - 1)] };
        mstats.insert(name.to_string(), json!({"mean": nz(mu), "std": nz(sdv), "min": nz(q(0.0)), "p10": nz(q(0.1)), "p50": nz(q(0.5)), "p90": nz(q(0.9)), "max": nz(q(1.0))}));
    }
    let comp_json: Vec<Value> = comps.iter().enumerate().map(|(j, v)| {
        let xs = &moves[j];
        let n = xs.len().max(1) as f64;
        let mu = xs.iter().sum::<f64>() / n;
        let sdv = if xs.len() > 1 { (xs.iter().map(|x| (x - mu) * (x - mu)).sum::<f64>() / (xs.len() - 1) as f64).sqrt() } else { 0.0 };
        let mx = xs.iter().fold(0.0f64, |a, x| a.max(x.abs()));
        json!({"row": v.row, "param": v.param, "nominal": cnom[j], "mean_move": mu, "std_move": sdv, "max_move": mx})
    }).collect();
    let mut out = json!({
        "compensators": comp_json,
        "criterion": cname, "compensator": if focus { "focus" } else { "none" }, "nominal": nominal, "nominal_metrics": metrics_json(&nom, ci),
        "tolerances": {"radius_frac": tr, "thickness_mm": tt, "decenter_mm": td, "tilt_deg": ta, "index": tn, "coating_frac": tc, "stress_nm_per_cm": ts, "element_decenter_mm": ed, "element_tilt_deg": et},
        "perturbations": table.into_iter().map(|x| x.1).collect::<Vec<_>>(), "rss": rss, "estimated": nominal + sg * rss,
        "monte_carlo": {"trials": trials, "distribution": if normal { "normal" } else { "uniform" }, "values": vals, "lost": lost,
            "mean": nz(mean), "std": nz(sd), "min": nz(pct(0.0)), "p50": nz(pct(0.5)), "p90": nz(pct(0.9)), "p98": nz(pct(0.98)), "max": nz(pct(1.0)), "metrics": Value::Object(mstats)},
        "rays_per_field": rays.iter().map(|r| r.len()).collect::<Vec<_>>(),
    });
    if let (7, Some(nu)) = (ci, nu) {
        out["mtf_nu"] = json!(nu);
    }
    if cname == "mtf" && nominal < 0.1 {
        warnings.push(format!("the nominal MTF at {} cycles/mm is already {nominal:.3}: a fall from there says little, so choose a lower frequency", nu.unwrap_or(f64::NAN)));
    }
    if !warnings.is_empty() {
        out["warnings"] = json!(warnings);
    }
    Ok(out)
}

/// Validation cases for whole elements and the image-quality criteria.
pub(crate) fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Tolerancing of whole elements";
    let cst = |n: &str| json!({"Catalog": {"name": n}});
    let row = |r: Option<f64>, t: f64, m: &str, sd: f64, dc: Value, tl: Value| json!({"name": "", "radius": r, "thickness": t, "material": cst(m), "semi_diameter": sd, "decenter": dc, "tilt": tl});
    // a cemented doublet with a decentered, tilted middle surface behind a window: elements on rows 1–2 and 3–5
    let design = json!({"name": "doublet", "ambient": cst("AIR"), "rows": [row(None, 3.0, "N-BK7", 14.0, json!([0, 0]), json!([0, 0, 0])), row(None, 8.0, "AIR", 14.0, json!([0, 0]), json!([0, 0, 0])),
        row(Some(61.47), 6.0, "N-BK7", 12.7, json!([0.3, -0.2]), json!([0, 0, 0])), row(Some(-44.64), 2.5, "N-SF11", 12.7, json!([0.1, 0.4]), json!([0.5, -0.3, 2.0])), row(Some(-129.94), 95.0, "AIR", 12.7, json!([0, 0]), json!([0, 0, 0])), row(None, 0.0, "AIR", 8.0, json!([0, 0]), json!([0, 0, 0]))]});
    let p: Prescription = serde_json::from_value(design.clone()).unwrap();
    let els = elements(&p, 0.5876);
    let before = p.build();
    let mut dev = if els.len() == 2 && els.iter().all(|e| e.1) && els[0].0 == [0, 1] && els[1].0 == [2, 3, 4] { 0.0f64 } else { f64::NAN };
    for (kind, x) in [("element_tilt_x", 1.7), ("element_tilt_y", -2.3), ("element_decenter_x", 0.4), ("element_decenter_y", -0.7)] {
        let mut q = p.clone();
        apply(&mut q, &Pert { row: 2, kind, tol: 0.0, rows: vec![2, 3, 4] }, x, 0.0);
        let after = q.build();
        let (rm, sh) = match kind {
            "element_tilt_x" => (pt_core::math::rot_x(f64::to_radians(x)), V3::zeros()),
            "element_tilt_y" => (pt_core::math::rot_y(f64::to_radians(x)), V3::zeros()),
            "element_decenter_x" => (M3::identity(), V3::new(x, 0.0, 0.0)),
            _ => (M3::identity(), V3::new(0.0, x, 0.0)),
        };
        let pivot = before.surfaces[2].origin;
        for (i, (a, b)) in before.surfaces.iter().zip(&after.surfaces).enumerate() {
            let (o, r) = if (2..5).contains(&i) { (pivot + sh + rm * (a.origin - pivot), rm * a.rotation) } else { (a.origin, a.rotation) };
            dev = dev.max((b.origin - o).norm()).max((b.rotation - r).norm());
        }
    }
    rep.add("TOL-3", g, "A cemented doublet (its cemented surface decentered and tilted) behind a window, tilted by 1.7° and −2.3° and decentered by 0.4 and −0.7 mm as a whole", "Rigid motion x′ = v + R(x − v) about its front vertex v: every surface's position and orientation; the window and the image stay where they were; the elements are found as rows 1–2 and 3–5", "max |Δ| (mm, rad)", 0.0, dev, 1e-12, "");
    // the criteria of the undisturbed design are the metrics command's
    let base = json!({"prescription": design, "wl": 0.5876, "wavelengths": [0.5876, 0.4861, 0.6563], "source": {"kind": "collimated", "fields": [[0, 0], [0, 1.5]], "radius": 9.0}, "compensator": "none", "monte_carlo": {"trials": 0}, "tolerances": {"radius_frac": 0, "thickness_mm": 0, "decenter_mm": 0, "tilt_deg": 0, "index": 0}, "pupil_n": 21, "mtf_nu": 5, "n": 21, "m": 64});
    let nominal = |c: &str| { let mut r = base.clone(); r["criterion"] = json!(c); run(&r).ok().and_then(|o| o["nominal"].as_f64()).unwrap_or(f64::NAN) };
    let m = crate::metrics::run(&base).unwrap_or(json!({}));
    let rel = |a: f64, b: &Value| ((a - b.as_f64().unwrap_or(f64::NAN)) / a).abs();
    let d = rel(nominal("wavefront_rms_worst_waves"), &m["metrics"]["wavefront_rms_worst_waves"]).max(rel(nominal("mtf"), &m["metrics"]["mtf"]));
    // focusing by the image row's own thickness gives the figures at the reported focus
    let q = refocused(&p, 0.37).build();
    let (a, b) = (before.image().unwrap(), q.image().unwrap());
    let moved = (b.origin - a.origin - a.rotation * V3::z() * 0.37).norm();
    rep.add("TOL-4", g, "Worst-field wavefront and MTF as tolerance criteria: the undisturbed design's values, and the image moved 0.37 mm along its normal", "The `metrics` command's wavefront_rms_worst_waves and mtf on the same pupil samples; image position + 0.37 mm × normal", "max relative Δ", 0.0, d.max(moved), 1e-12, "");
}
