//! `nsc_trace`: Monte Carlo non-sequential ray tracing with sources, detectors
//! and stray-light accounting.
//!
//! Rays from extended `sources` walk the prescription's non-sequential scene
//! ([`PreparedScene::walk`]): at every interface one child (reflected or
//! transmitted wave, crystal mode, diffraction order, scattered direction) is
//! chosen with probability proportional to its power and carries the power of
//! all of them, so the expected power on every detector is exact and only the
//! losses (absorbing coatings, absorbing surfaces) lower a ray's weight.
//!
//! Sources (`sources`: list; each `kind`, `position`, `direction` [x, y, z],
//! `power`, `rays`, optional `wavelengths` [[µm, weight], …] and
//! `polarization`):
//! * `collimated`: a disk of `radius` (or a `half_x` × `half_y` rectangle);
//! * `point`: uniform in solid angle within `cone_deg` (default 180, all round);
//! * `lambertian`: an emitting disk of `radius` (an LED die, a diffuser),
//!   cosine-weighted within `cone_deg` (default 90);
//! * `sphere`: a lamp of `radius`, every point emitting Lambertian outward;
//! * `gaussian`: a laser diode or beam: Gaussian angles with full widths at half
//!   maximum `fwhm_deg` [x, y] and Gaussian positions with 1/e² radii `waist`.
//!
//! Detectors (`detectors`: `row`, `nx`, `ny`, `half_x`, `half_y`; default the
//! last row) absorb and bin the power they receive into irradiance maps (power
//! per mm², in the units of `power`) on their local x–y, also split into
//! direct light (the prescription's own path), ghosts (other specular paths)
//! and scattered light. `far_field` (`nx`, `ny`, `max_deg`) bins escaping rays
//! by direction cosines into an intensity map (power per steradian). The first
//! `paths` walks are returned as polylines for drawing. Random numbers come from
//! the same mulberry32 generator in both engines (`seed`).
//!
//! Photometry: taking ray power in watts, detectors also report luminous flux
//! (683 lm/W × ȳ(λ)), an illuminance map in lux and the colour of the detected
//! light; the far field adds luminous intensity in candela.
//!
//! Sources also include `luminaire` (an IES/EULUMDAT intensity table, see
//! `luminaire.rs`) and `rays` (a ray file: `rays_list` of x y z l m n power
//! wl, relative to `position`, launched once each with power ∝ its weight).
//! `far_field: {kind: "angular", v_step_deg, h_step_deg, axis}` bins escaping
//! light by polar angle from `axis` and azimuth (C-planes) instead, and writes
//! the candela table as an LM-63-2002 file (`ies`).
use super::*;
use crate::tolerance::Rng;
use pt_core::nonseq::{McKind, Options, Scene};
use pt_core::prt::transverse_basis;

pub(crate) struct Src {
    kind: String,
    pos: V3,
    axis: V3,
    ex: V3,
    ey: V3,
    radius: f64,
    half: Option<(f64, f64)>,
    cone: f64,
    fwhm: (f64, f64),
    waist: (f64, f64),
    power: f64,
    rays: usize,
    wls: Vec<(f64, f64)>,
    state: Option<(C, C)>,
    /// `luminaire`: intensity table; `rays`: x y z l m n power wl, with Σ power
    lum: Option<std::sync::Arc<luminaire::LumTable>>,
    radius_set: bool,
    list: Vec<[f64; 8]>,
    list_sum: f64,
}

fn v3of(v: &Value, d: V3) -> V3 {
    match v.as_array() {
        Some(a) if a.len() >= 3 => V3::new(a[0].as_f64().unwrap_or(d.x), a[1].as_f64().unwrap_or(d.y), a[2].as_f64().unwrap_or(d.z)),
        _ => d,
    }
}

fn kind_is_list(k: &Value) -> bool {
    k.as_str() == Some("rays")
}

pub(crate) fn sources(req: &Value, wl: f64) -> Result<Vec<Src>, String> {
    let list = req["sources"].as_array().cloned().unwrap_or_default();
    if list.is_empty() {
        return Err("give at least one source".into());
    }
    let mut out = vec![];
    for s in &list {
        let kind = s["kind"].as_str().unwrap_or("point").to_string();
        if !["collimated", "point", "lambertian", "sphere", "gaussian", "luminaire", "rays"].contains(&kind.as_str()) {
            return Err(format!("unknown source kind '{kind}' (collimated, point, lambertian, sphere, gaussian, luminaire, rays)"));
        }
        let lum = if kind == "luminaire" { Some(std::sync::Arc::new(luminaire::lum_table(&s["luminaire"])?)) } else { None };
        let list: Vec<[f64; 8]> = if kind == "rays" {
            let a = s["rays_list"].as_array().filter(|a| !a.is_empty()).ok_or("a ray-file source needs rays_list (from parse_rays)")?;
            a.iter().map(|r| std::array::from_fn(|k| r.get(k).and_then(|x| x.as_f64()).unwrap_or(if k == 6 { 1.0 } else { 0.0 }))).collect()
        } else { vec![] };
        let list_sum: f64 = list.iter().map(|r| r[6]).sum();
        if kind == "rays" && !(list_sum > 0.0) {
            return Err("the ray file's powers sum to zero".into());
        }
        let axis = v3of(&s["direction"], V3::z());
        if axis.norm() == 0.0 {
            return Err("a source direction must not be zero".into());
        }
        let axis = axis.normalize();
        let (ex, ey) = transverse_basis(&axis);
        let f2 = |k: &str, d: f64| -> (f64, f64) {
            match &s[k] {
                Value::Array(a) if a.len() >= 2 => (a[0].as_f64().unwrap_or(d), a[1].as_f64().unwrap_or(d)),
                Value::Number(n) => (n.as_f64().unwrap_or(d), n.as_f64().unwrap_or(d)),
                _ => (d, d),
            }
        };
        let half = match (s["half_x"].as_f64(), s["half_y"].as_f64()) {
            (Some(a), Some(b)) => Some((a, b)),
            _ => None,
        };
        let mut wls: Vec<(f64, f64)> = s["wavelengths"].as_array().map(|a| a.iter().filter_map(|p| Some((p[0].as_f64()?, p[1].as_f64().unwrap_or(1.0)))).filter(|p| p.0 > 0.0 && p.1 > 0.0).collect()).unwrap_or_default();
        if wls.is_empty() {
            wls.push((s["wl"].as_f64().unwrap_or(wl), 1.0));
        }
        let state = match s["polarization"]["jones"].as_array() {
            Some(j) if j.len() == 2 => {
                let a = c(j[0][0].as_f64().unwrap_or(0.0), j[0][1].as_f64().unwrap_or(0.0));
                let b = c(j[1][0].as_f64().unwrap_or(0.0), j[1][1].as_f64().unwrap_or(0.0));
                if a.norm_sqr() + b.norm_sqr() > 0.0 { Some((a, b)) } else { None }
            }
            _ => None,
        };
        out.push(Src {
            cone: s["cone_deg"].as_f64().unwrap_or(if kind == "point" { 180.0 } else { 90.0 }).clamp(0.0, 180.0).to_radians(),
            kind, pos: v3of(&s["position"], V3::new(0.0, 0.0, -10.0)), axis, ex, ey,
            radius: s["radius"].as_f64().unwrap_or(1.0).max(0.0), half,
            fwhm: f2("fwhm_deg", 1.0), waist: f2("waist", 0.0),
            power: s["power"].as_f64().unwrap_or(1.0), rays: if kind_is_list(&s["kind"]) { list.len().min(1_000_000) } else { (s["rays"].as_u64().unwrap_or(1000) as usize).clamp(1, 1_000_000) }, wls, state,
            radius_set: s["radius"].as_f64().is_some(), lum, list, list_sum,
        });
    }
    Ok(out)
}

/// Draw ray `idx` of a source: start point, direction, wavelength and power weight (1 except for ray files).
pub(crate) fn sample(s: &Src, idx: usize, rnd: &mut dyn FnMut() -> f64) -> (V3, V3, f64, f64) {
    let two_pi = 2.0 * std::f64::consts::PI;
    if s.kind == "rays" {
        let r = &s.list[idx % s.list.len()];
        let wl = if r[7] > 0.0 { r[7] } else { s.wls[0].0 };
        let d = V3::new(r[3], r[4], r[5]).normalize();
        return (s.pos + V3::new(r[0], r[1], r[2]), d, wl, r[6] * s.list.len() as f64 / s.list_sum);
    }
    let wl = if s.wls.len() == 1 {
        s.wls[0].0
    } else {
        let tot: f64 = s.wls.iter().map(|w| w.1).sum();
        let u = rnd() * tot;
        let mut acc = 0.0;
        let mut pick = s.wls.len() - 1;
        for (j, w) in s.wls.iter().enumerate() {
            acc += w.1;
            if u < acc {
                pick = j;
                break;
            }
        }
        s.wls[pick].0
    };
    let disk = |rnd: &mut dyn FnMut() -> f64, r: f64| -> (f64, f64) {
        let (u1, u2) = (rnd(), rnd());
        let rr = r * u1.sqrt();
        (rr * (two_pi * u2).cos(), rr * (two_pi * u2).sin())
    };
    // direction about an axis: polar angle from cos θ, azimuth
    let about = |n: &V3, cos_t: f64, ph: f64| -> V3 {
        let (a, b) = transverse_basis(n);
        let st = (1.0 - cos_t * cos_t).max(0.0).sqrt();
        (n * cos_t + a * (st * ph.cos()) + b * (st * ph.sin())).normalize()
    };
    match s.kind.as_str() {
        "collimated" => {
            let (x, y) = match s.half {
                Some((hx, hy)) => {
                    let (u1, u2) = (rnd(), rnd());
                    (hx * (2.0 * u1 - 1.0), hy * (2.0 * u2 - 1.0))
                }
                None => disk(rnd, s.radius),
            };
            (s.pos + s.ex * x + s.ey * y, s.axis, wl, 1.0)
        }
        "point" => {
            let (u1, u2) = (rnd(), rnd());
            let ct = 1.0 - u1 * (1.0 - s.cone.cos());
            (s.pos, about(&s.axis, ct, two_pi * u2), wl, 1.0)
        }
        "luminaire" => {
            let (ct, ph) = luminaire::lum_sample(s.lum.as_ref().unwrap(), rnd);
            let st = (1.0 - ct * ct).max(0.0).sqrt();
            let dir = (s.axis * ct + s.ex * (st * ph.cos()) + s.ey * (st * ph.sin())).normalize();
            let p0 = if s.radius_set && s.radius > 0.0 { let (x, y) = disk(rnd, s.radius); s.pos + s.ex * x + s.ey * y } else { s.pos };
            (p0, dir, wl, 1.0)
        }
        "lambertian" => {
            let (x, y) = disk(rnd, s.radius);
            let (u3, u4) = (rnd(), rnd());
            let st = s.cone.min(std::f64::consts::FRAC_PI_2).sin() * u3.sqrt();
            (s.pos + s.ex * x + s.ey * y, about(&s.axis, (1.0 - st * st).max(0.0).sqrt(), two_pi * u4), wl, 1.0)
        }
        "sphere" => {
            let (u1, u2) = (rnd(), rnd());
            let z = 1.0 - 2.0 * u1;
            let rr = (1.0 - z * z).max(0.0).sqrt();
            let n = s.ex * (rr * (two_pi * u2).cos()) + s.ey * (rr * (two_pi * u2).sin()) + s.axis * z;
            let (u3, u4) = (rnd(), rnd());
            let st = u3.sqrt();
            (s.pos + n * s.radius, about(&n, (1.0 - st * st).max(0.0).sqrt(), two_pi * u4), wl, 1.0)
        }
        _ => {
            // gaussian: angles and positions by Box–Muller
            let (u1, u2, u3, u4) = (rnd().max(1e-300), rnd(), rnd().max(1e-300), rnd());
            let g = (-2.0 * u1.ln()).sqrt();
            let (g1, g2) = (g * (two_pi * u2).cos(), g * (two_pi * u2).sin());
            let h = (-2.0 * u3.ln()).sqrt();
            let (g3, g4) = (h * (two_pi * u4).cos(), h * (two_pi * u4).sin());
            let k = 1.0 / (8.0 * 2f64.ln()).sqrt();
            let (sx, sy) = (s.fwhm.0.to_radians() * k, s.fwhm.1.to_radians() * k);
            let dir = (s.axis + s.ex * (sx * g1).tan() + s.ey * (sy * g2).tan()).normalize();
            (s.pos + s.ex * (0.5 * s.waist.0 * g3) + s.ey * (0.5 * s.waist.1 * g4), dir, wl, 1.0)
        }
    }
}

const CATS: [&str; 3] = ["direct", "ghost", "scattered"];
/// Most ray paths returned for drawing in one call.
pub(crate) const MAX_PATHS: usize = 50_000;

struct Det {
    surf: usize,
    /// records rays and lets them go on (a pass-through screen)
    pass: bool,
    row: usize,
    nx: usize,
    ny: usize,
    hx: f64,
    hy: f64,
    total: Vec<f64>,
    stray: Vec<f64>,
    power: [f64; 3],
    rays: usize,
    sx: f64,
    sy: f64,
    sxx: f64,
    syy: f64,
    /// luminous flux per pixel (lm, taking the ray power in W) and tristimulus sums
    lum: Vec<f64>,
    xyz: [f64; 3],
}

/// The prescription with the `housing` bodies appended as non-sequential absorbing meshes
/// (revolved profiles, 64 segments), and the number of rows it had before.
/// Each body's finish: `reflectance` (default 0.05) scattered back as a Lambertian lobe,
/// the rest absorbed; or a full `scatter` model; `reflectance: 0` is a perfect absorber.
pub(crate) fn with_housing(req: &Value) -> Result<(Value, usize), String> {
    let mut pv = req["prescription"].clone();
    let n_rows = pv["rows"].as_array().map(|a| a.len()).unwrap_or(0);
    if let Some(list) = req["housing"].as_array() {
        for (k, bv) in list.iter().enumerate() {
            let tris = crate::cad::body_triangles(bv, k, 64)?;
            let mesh: Vec<Value> = tris.iter().map(|t| json!([t[0].x, t[0].y, t[0].z, t[1].x, t[1].y, t[1].z, t[2].x, t[2].y, t[2].z])).collect();
            let nm = bv["name"].as_str().map(|s| s.to_string()).unwrap_or_else(|| format!("Body {}", k + 1));
            let refl = bv["reflectance"].as_f64().unwrap_or(0.05);
            if !(0.0..=1.0).contains(&refl) {
                return Err(format!("housing body {}: reflectance must be within 0–1", k + 1));
            }
            let sc = match &bv["scatter"] {
                Value::Object(_) => bv["scatter"].clone(),
                _ if refl > 0.0 => json!({"model": "lambertian", "tis": refl}),
                _ => Value::Null,
            };
            let rows = pv["rows"].as_array_mut().ok_or("bad request: missing prescription rows")?;
            rows.push(json!({"name": format!("Housing: {nm}"), "kind": "mesh", "mesh": mesh, "radius": null, "conic": 0.0, "asphere": [], "thickness": 0.0,
                "material": {"Constant": {"n": 1.0, "k": 0.0}}, "semi_diameter": null, "mirror": false, "global": {"origin": [0.0, 0.0, 0.0]},
                "nonsequential": true, "surface_mode": "absorb", "scatter": sc}));
        }
    }
    Ok((pv, n_rows))
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let (pv, n_rows) = with_housing(req)?;
    let p: Prescription = serde_json::from_value(pv).map_err(|e| format!("bad request: {e}"))?;
    let wl0 = req["wl"].as_f64().unwrap_or(0.55);
    let srcs = sources(req, wl0)?;
    let total_rays: usize = srcs.iter().map(|s| s.rays).sum();
    if total_rays > 2_000_000 {
        return Err("at most 2 000 000 rays per run".into());
    }
    let scene = Scene::from_prescription(&p, wl0);
    let g = |k: &str, d: f64| req.get(k).and_then(|v| v.as_f64()).unwrap_or(d);
    let opt = Options { threshold: g("threshold", 1e-3).max(1e-12), max_hits: g("max_hits", 60.0) as usize, state: None, max_nodes: 0, max_scatter: g("max_scatter", 2.0) as usize };
    // detectors: scene surfaces of the given rows
    let surf_of = |row: usize| scene.surfaces.iter().position(|q| q.rows.contains(&row));
    let last_row = n_rows.saturating_sub(1);
    let dlist = req["detectors"].as_array().cloned().filter(|a| !a.is_empty()).unwrap_or_else(|| vec![json!({"row": last_row})]);
    let mut dets: Vec<Det> = vec![];
    for d in &dlist {
        let row = d["row"].as_u64().map(|r| r as usize).unwrap_or(last_row);
        let surf = surf_of(row).ok_or_else(|| format!("detector row {} is not a surface of the scene", row + 1))?;
        let ext = scene.surfaces[surf].surface.aperture.extent();
        let hx = d["half_x"].as_f64().or(ext.map(|e| e.0)).unwrap_or(10.0);
        let hy = d["half_y"].as_f64().or(ext.map(|e| e.1)).unwrap_or(hx);
        let nx = (d["nx"].as_u64().unwrap_or(64) as usize).clamp(1, 1024);
        let ny = (d["ny"].as_u64().unwrap_or(nx as u64) as usize).clamp(1, 1024);
        let pass = d["pass"].as_bool().unwrap_or(false);
        if dets.iter().any(|q| q.surf == surf) {
            return Err(format!("two detectors on row {}", row + 1));
        }
        dets.push(Det { surf, pass, row, nx, ny, hx, hy, total: vec![0.0; nx * ny], stray: vec![0.0; nx * ny], power: [0.0; 3], rays: 0, sx: 0.0, sy: 0.0, sxx: 0.0, syy: 0.0, lum: vec![0.0; nx * ny], xyz: [0.0; 3] });
    }
    let det_surfs: Vec<usize> = dets.iter().filter(|d| !d.pass).map(|d| d.surf).collect();
    let pass_surfs: Vec<usize> = dets.iter().filter(|d| d.pass).map(|d| d.surf).collect();
    let ff = req.get("far_field").filter(|v| !v.is_null());
    let angular = ff.is_some_and(|f| f["kind"].as_str() == Some("angular"));
    let (av, ah) = match ff {
        Some(f) if angular => (f["v_step_deg"].as_f64().unwrap_or(5.0).clamp(0.5, 45.0), f["h_step_deg"].as_f64().unwrap_or(15.0).clamp(0.5, 90.0)),
        _ => (5.0, 15.0),
    };
    let (anv, anh) = ((180.0 / av).round() as usize + 1, (360.0 / ah).round() as usize);
    let (av, ah) = (180.0 / (anv - 1) as f64, 360.0 / anh as f64);
    let a_axis = ff.map(|f| v3of(&f["axis"], V3::z())).unwrap_or(V3::z());
    let a_axis = if a_axis.norm() > 0.0 { a_axis.normalize() } else { V3::z() };
    let (a_ex, a_ey) = transverse_basis(&a_axis);
    // Cartesian far field: x, y, z unless an `axis` is given
    let (f_axis, f_ex, f_ey) = match ff.map(|f| &f["axis"]).filter(|a| a.is_array()) {
        Some(_) if !angular => (a_axis, a_ex, a_ey),
        _ => (V3::z(), V3::x(), V3::y()),
    };
    let mut ang = vec![0.0; if angular { anv * anh } else { 0 }];
    let mut ang_lum = vec![0.0; ang.len()];
    let (fnx, fny, fmax) = match ff {
        Some(_) if angular => (0, 0, 60.0),
        Some(f) => ((f["nx"].as_u64().unwrap_or(64) as usize).clamp(1, 1024), (f["ny"].as_u64().unwrap_or(64) as usize).clamp(1, 1024), f["max_deg"].as_f64().unwrap_or(60.0).clamp(1.0, 89.0)),
        None => (0, 0, 60.0),
    };
    let mut far = vec![0.0; fnx * fny];
    let mut far_lum = vec![0.0; fnx * fny];
    let keep = (g("paths", 60.0) as usize).min(MAX_PATHS);
    let mut paths = vec![];
    let escape = g("escape", 20.0);
    // every ray draws from its own stream (0.28: item_seed(seed, ray index)), so rays are independent:
    // sampled, then walked in parallel when worth it (pt_core::par), and tallied in ray order
    let seed = req["seed"].as_u64().unwrap_or(1) as u32;
    let mut preps: Vec<(f64, pt_core::nonseq::PreparedScene)> = vec![];
    let nominal: Vec<(usize, bool, Option<i32>)> = scene.nominal.iter().zip(&scene.nominal_orders).map(|(a, o)| (a.0, a.1, *o)).collect();
    let (mut launched, mut absorbed, mut escaped, mut lost, mut loss) = (0.0, 0.0, 0.0, 0.0, 0.0);
    let mut absorbed_by: Vec<(usize, f64)> = vec![];
    let mut count = 0usize;
    let mut gidx = 0u32;
    for s in &srcs {
        let w = s.power / s.rays as f64;
        const CHUNK: usize = 16384;
        let mut start = 0usize;
        while start < s.rays {
            let stop = (start + CHUNK).min(s.rays);
            let sampled: Vec<(V3, V3, f64, f64, Rng)> = (start..stop).map(|ri| {
                let mut rng = Rng(pt_core::par::item_seed(seed, gidx + (ri - start) as u32));
                let (r0, k0, wl, wmul) = sample(s, ri, &mut || rng.next());
                (r0, k0, wl, wmul, rng)
            }).collect();
            gidx += (stop - start) as u32;
            for x in &sampled {
                if !preps.iter().any(|(w, _)| *w == x.2) {
                    preps.push((x.2, scene.prepare(x.2)));
                }
            }
            let o = Options { state: s.state, ..opt };
            let pr = &preps;
            let ends = pt_core::par::map(&sampled, |x| {
                let mut rng = Rng(x.4 .0);
                let pi = pr.iter().position(|(w, _)| *w == x.2).unwrap();
                pr[pi].1.walk(&Ray::new(x.0, x.1, x.2), &o, &det_surfs, &pass_surfs, &mut || rng.next(), escape)
            });
            start = stop;
            for (x, end) in sampled.iter().zip(ends) {
                let (wl, wmul) = (x.2, x.3);
                let w = w * wmul;
                launched += w;
                loss += end.loss * w;
                let pw = end.power * w;
                let scattered = end.steps.iter().any(|st| st.mode.as_deref() == Some("scatter"));
                let direct = !scattered && end.steps.len() == nominal.len() && end.steps.iter().zip(&nominal).all(|(st, nm)| {
                    st.surface == nm.0 && (st.interaction != pt_core::ray::Interaction::Refract) == nm.1 && match nm.2 { Some(m) => st.mode.as_deref() == Some(pt_core::nonseq::order_label(m).as_str()), None => true }
                });
                let cat = if scattered { 2 } else if direct { 0 } else { 1 };
                let tally = |d: &mut Det, cat: usize, pw: f64, x: f64, y: f64| {
                    d.power[cat] += pw;
                    d.rays += 1;
                    d.sx += pw * x;
                    d.sy += pw * y;
                    d.sxx += pw * x * x;
                    d.syy += pw * y * y;
                    let c3 = colour::cmf(wl);
                    for q in 0..3 {
                        d.xyz[q] += pw * c3[q];
                    }
                    let ix = ((x + d.hx) / (2.0 * d.hx) * d.nx as f64).floor();
                    let iy = ((y + d.hy) / (2.0 * d.hy) * d.ny as f64).floor();
                    if ix >= 0.0 && iy >= 0.0 && (ix as usize) < d.nx && (iy as usize) < d.ny {
                        let k = iy as usize * d.nx + ix as usize;
                        d.total[k] += pw;
                        d.lum[k] += 683.0 * pw * c3[1];
                        if cat != 0 {
                            d.stray[k] += pw;
                        }
                    }
                };
                // pass-through screens: direct while the steps so far follow the prescription's own path
                for cr in &end.crossings {
                    let sc = cr.steps.iter().any(|st| st.mode.as_deref() == Some("scatter"));
                    let on_path = cr.steps.len() <= nominal.len() && cr.steps.iter().zip(&nominal).all(|(st, nm)| {
                        st.surface == nm.0 && (st.interaction != pt_core::ray::Interaction::Refract) == nm.1 && match nm.2 { Some(m) => st.mode.as_deref() == Some(pt_core::nonseq::order_label(m).as_str()), None => true }
                    });
                    let c = if sc { 2 } else if on_path { 0 } else { 1 };
                    let di = dets.iter().position(|d| d.pass && d.surf == cr.surface).unwrap();
                    tally(&mut dets[di], c, cr.power * w, cr.local.x, cr.local.y);
                }
                for &(sf, pa) in &end.absorbed_along {
                    let pa = pa * w;
                    absorbed += pa;
                    match absorbed_by.iter().position(|a| a.0 == sf) {
                        Some(j) => absorbed_by[j].1 += pa,
                        None => absorbed_by.push((sf, pa)),
                    }
                }
                match end.end {
                    McKind::Detected => {
                        let di = dets.iter().position(|d| !d.pass && Some(d.surf) == end.surface).unwrap();
                        tally(&mut dets[di], cat, pw, end.local.x, end.local.y);
                    }
                    McKind::Absorbed => {
                        absorbed += pw;
                        if let Some(sf) = end.surface {
                            match absorbed_by.iter().position(|a| a.0 == sf) {
                                Some(j) => absorbed_by[j].1 += pw,
                                None => absorbed_by.push((sf, pw)),
                            }
                        }
                    }
                    McKind::Escaped => {
                        escaped += pw;
                        if angular {
                            let ct = end.k.dot(&a_axis).clamp(-1.0, 1.0);
                            let v = ct.acos().to_degrees();
                            let mut hdeg = end.k.dot(&a_ey).atan2(end.k.dot(&a_ex)).to_degrees();
                            if hdeg < 0.0 {
                                hdeg += 360.0;
                            }
                            let iv = ((v / av).round() as usize).min(anv - 1);
                            let ih = ((hdeg / ah).round() as usize) % anh;
                            ang[ih * anv + iv] += pw;
                            ang_lum[ih * anv + iv] += 683.0 * pw * colour::cmf(wl)[1];
                        }
                        // Cartesian far field: direction cosines on the axis's transverse basis (x, y for +z), light
                        // travelling along `axis`
                        let (kx, ky, kz) = (end.k.dot(&f_ex), end.k.dot(&f_ey), end.k.dot(&f_axis));
                        if fnx > 0 && kz > 0.0 {
                            let sm = fmax.to_radians().sin();
                            let ix = ((kx + sm) / (2.0 * sm) * fnx as f64).floor();
                            let iy = ((ky + sm) / (2.0 * sm) * fny as f64).floor();
                            if ix >= 0.0 && iy >= 0.0 && (ix as usize) < fnx && (iy as usize) < fny {
                                far[iy as usize * fnx + ix as usize] += pw;
                                far_lum[iy as usize * fnx + ix as usize] += 683.0 * pw * colour::cmf(wl)[1];
                            }
                        }
                    }
                    McKind::Lost => lost += pw,
                }
                if count < keep {
                    paths.push(json!({"points": end.points.iter().map(v3).collect::<Vec<_>>(), "end": match end.end { McKind::Detected => "detected", McKind::Absorbed => "absorbed", McKind::Escaped => "escaped", McKind::Lost => "lost" },
                        "category": CATS[cat], "power": pw, "wl": wl}));
                }
                count += 1;
            }
        }
    }
    let det_json: Vec<Value> = dets.iter().map(|d| {
        let px = (2.0 * d.hx / d.nx as f64) * (2.0 * d.hy / d.ny as f64);
        let tot = d.power[0] + d.power[1] + d.power[2];
        let (cx, cy) = if tot > 0.0 { (d.sx / tot, d.sy / tot) } else { (0.0, 0.0) };
        let rms = if tot > 0.0 { ((d.sxx / tot - cx * cx) + (d.syy / tot - cy * cy)).max(0.0).sqrt() } else { 0.0 };
        let irr: Vec<f64> = d.total.iter().map(|x| x / px).collect();
        let peak = irr.iter().cloned().fold(0.0, f64::max);
        let lux: Vec<f64> = d.lum.iter().map(|x| x / (px * 1e-6)).collect();
        let lm: f64 = d.lum.iter().sum();
        let col = if d.xyz[1] > 0.0 { colour::describe([d.xyz[0] / d.xyz[1] * 100.0, 100.0, d.xyz[2] / d.xyz[1] * 100.0]) } else { Value::Null };
        json!({"pass": d.pass, "luminous_lm": lm, "illuminance_lx": lux, "illuminance_peak_lx": lux.iter().cloned().fold(0.0, f64::max), "colour": col,"row": d.row, "name": scene.surfaces[d.surf].surface.name, "nx": d.nx, "ny": d.ny, "half_x": d.hx, "half_y": d.hy, "pixel_mm2": px,
            "irradiance": irr, "stray": d.stray.iter().map(|x| x / px).collect::<Vec<_>>(), "power": tot, "direct": d.power[0], "ghost": d.power[1], "scattered": d.power[2],
            "rays": d.rays, "peak": peak, "centroid": [cx, cy], "rms_radius": rms})
    }).collect();
    let mut out = json!({"rays": count, "launched": launched,
        "totals": {"detected": dets.iter().filter(|d| !d.pass).map(|d| d.power[0] + d.power[1] + d.power[2]).sum::<f64>(), "absorbed": absorbed, "escaped": escaped, "lost": lost, "surface_loss": loss},
        "detectors": det_json,
        "absorbed_by": absorbed_by.iter().map(|(sf, pw)| json!({"surface": sf, "rows": scene.surfaces[*sf].rows, "name": scene.surfaces[*sf].surface.name, "power": pw})).collect::<Vec<_>>(),
        "paths": paths, "scene_surfaces": scene.surfaces.iter().map(|q| json!({"name": q.surface.name, "rows": q.rows})).collect::<Vec<_>>()});
    if angular {
        let vdeg: Vec<f64> = (0..anv).map(|k| k as f64 * av).collect();
        let mut hdeg: Vec<f64> = (0..anh).map(|m| m as f64 * ah).collect();
        let (mut inten, mut cd) = (vec![], vec![]);
        for m in 0..anh {
            let (mut ri, mut rc) = (vec![], vec![]);
            for k in 0..anv {
                let lo = (vdeg[k] - 0.5 * av).max(0.0).to_radians();
                let hi = (vdeg[k] + 0.5 * av).min(180.0).to_radians();
                let om = ah.to_radians() * (lo.cos() - hi.cos());
                ri.push(ang[m * anv + k] / om);
                rc.push(ang_lum[m * anv + k] / om);
            }
            inten.push(ri);
            cd.push(rc);
        }
        hdeg.push(360.0);
        inten.push(inten[0].clone());
        cd.push(cd[0].clone());
        let ies = luminaire::ies_text(&vdeg, &hdeg, &cd, req["label"].as_str().unwrap_or(&p.name));
        out["far_field"] = json!({"kind": "angular", "v_deg": vdeg, "h_deg": hdeg, "intensity": inten, "candela": cd, "luminous_lm": ang_lum.iter().sum::<f64>(), "power": ang.iter().sum::<f64>(), "ies": ies});
    }
    if fnx > 0 {
        let sm = fmax.to_radians().sin();
        let (dl, dm) = (2.0 * sm / fnx as f64, 2.0 * sm / fny as f64);
        let mut inten = vec![0.0; fnx * fny];
        let mut cd = vec![0.0; fnx * fny];
        for j in 0..fny {
            for i in 0..fnx {
                let l = -sm + (i as f64 + 0.5) * dl;
                let m = -sm + (j as f64 + 0.5) * dm;
                let kz2 = 1.0 - l * l - m * m;
                inten[j * fnx + i] = if kz2 > 0.0 { far[j * fnx + i] * kz2.sqrt() / (dl * dm) } else { 0.0 };
                cd[j * fnx + i] = if kz2 > 0.0 { far_lum[j * fnx + i] * kz2.sqrt() / (dl * dm) } else { 0.0 };
            }
        }
        let cdmax = cd.iter().cloned().fold(0.0, f64::max);
        out["far_field"] = json!({"nx": fnx, "ny": fny, "max_deg": fmax, "axis": [f_axis.x, f_axis.y, f_axis.z], "intensity": inten, "power": far.iter().sum::<f64>(), "candela": cd, "candela_peak": cdmax, "luminous_lm": far_lum.iter().sum::<f64>()});
    }
    Ok(out)
}
