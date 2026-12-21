//! Polarization aberrations in the image: Jones pupil, amplitude response
//! matrix (ARM), Mueller point spread matrix (MPSF) and optical transfer matrix
//! (OTM), after R. A. Chipman, W. S. T. Lam & G. Young, *Polarized Light and
//! Optical Systems* (CRC 2018), chs. 15–17, and J. P. McGuire & R. A. Chipman,
//! "Polarization aberrations. 1", Appl. Opt. 33, 5080 (1994).
//!
//! **Jones pupil.** A square grid of `n × n` pupil samples (normalised pupil
//! coordinates in [−1, 1]; on the stop when rays are aimed at it, otherwise on
//! the first vertex plane) is traced at the primary wavelength. For each ray the
//! cumulative PRT matrix `P` gives `J = [x̂′ₒ ŷ′ₒ]ᵀ · P · [x̂′ᵢ ŷ′ᵢ]`, where the
//! input and output bases are global x projected perpendicular to `k` (and `k × x̂′`).
//! `J` is multiplied by `√(flux factor)` so that `|J|²` is power, and by
//! `exp(i·2π·OPD/λ)`.
//!
//! **OPD.** Optical path from a common start (the plane through the origin
//! normal to a collimated beam, or the object point) to the reference sphere,
//! minus that of the chief ray. The sphere is centred on the chief ray's image
//! point and passes through the exit pupil, located where the chief ray crosses
//! the chief ray of a slightly displaced field (image-space rays). If those are
//! parallel (telecentric) the radius is taken as 10⁵ mm.
//!
//! **ARM / MPSF / OTM.** The pupil is zero-padded to `m × m` (power of two) and
//! Fourier transformed element by element: `ARM(x) = (1/N) Σ J(p) e^{+2πi x·p/m}`
//! with `N` the number of transmitted samples, so an aberration-free,
//! non-polarizing, lossless pupil has `ARM = I` at the centre. The MPSF is the
//! Mueller matrix of the ARM at every image point; the OTM is the Fourier
//! transform of the MPSF, normalised by `OTM₀₀(0)`. Image sampling
//! `dx = λ / (n_img · m · Δα)` with `Δα` the change in image-space direction
//! cosine per pupil sample (fitted from the traced rays).
use super::*;
use pt_core::polarization::{jones_to_mueller, Mueller};

/// One pupil sample.
#[derive(Clone)]
pub struct PupilPoint {
    pub i: usize,
    pub j: usize,
    pub px: f64,
    pub py: f64,
    /// `None` if the ray was outside the pupil or did not reach the image.
    pub jones: Option<CM2>,
    pub opd_waves: f64,
    /// Depolarization components (labels, Jones with the same √flux and OPD phase),
    /// when the ray meets depolarizing surfaces; `jones` then is the non-depolarizing path.
    pub comps: Option<Vec<(Vec<usize>, CM2)>>,
    /// The traced path, its depolarizing hits and the OPD phase factor (for the
    /// partially correlated mode expansion).
    pub dctx: Option<(pt_core::ray::RayPath, pt_core::depol::DepolHits, C)>,
    /// End point, direction and total optical path of the ray (for re-referencing).
    pub end: Option<(V3, V3, f64)>,
    pub alpha: f64,
    pub beta: f64,
}

#[derive(Clone)]
pub struct JonesPupil {
    pub n: usize,
    pub wl: f64,
    pub points: Vec<PupilPoint>,
    pub chief_local: (f64, f64),
    pub ref_radius: f64,
    pub n_img: f64,
    /// Fitted image-space direction-cosine change per unit normalised pupil coordinate.
    pub s_alpha: f64,
    pub s_beta: f64,
    pub strehl: f64,
    pub rms_waves: f64,
    pub pv_waves: f64,
    /// Largest OPD change between neighbouring pupil samples (waves); above 0.5 the grid aliases.
    pub max_step_waves: f64,
    /// Reflections (mirror or TIR) along the chief ray.
    pub chief_reflections: usize,
    /// Reference sphere: centre, chief direction in image space, signed distance to the exit pupil.
    pub p0: V3,
    pub kc: V3,
    pub s: f64,
    /// Chief ray end point, direction and total optical path.
    pub chief_end: (V3, V3, f64),
    /// Largest number of depolarization components at any sample (0: none).
    pub n_components: usize,
}

fn line_closest(p1: &V3, d1: &V3, p2: &V3, d2: &V3) -> Option<f64> {
    // parameter s on line 1 (p1 + s d1) closest to line 2: s = (d1×d2)·(d2×w) / |d1×d2|², w = p1 − p2. The
    // textbook (b e − c d)/(a c − b²) is the same by Lagrange's identity but loses ~8 digits to cancellation for the
    // nearly parallel chief rays used to find the exit pupil (and the two engines then round apart)
    let w = p1 - p2;
    let n = d1.cross(d2);
    let den = n.dot(&n);
    if den < 1e-18 {
        return None;
    }
    Some(n.dot(&d2.cross(&w)) / den)
}

/// Total optical path from the common start reference to the image point.
/// The same pupil on another reference sphere (centre `p0`, exit pupil at
/// `p0 + k_chief·s`): OPD and Jones phases recomputed from the stored ray ends,
/// without tracing again (used for through-focus scans).
pub(crate) fn reref(jp: &JonesPupil, p0: V3, s: f64) -> JonesPupil {
    let mut out = jp.clone();
    let (cr, ck, opl_c) = jp.chief_end;
    let tt_c = sphere_t(&cr, &ck, &p0, s);
    let lam = jp.wl / 1000.0;
    for pt in out.points.iter_mut() {
        if let Some((r, k, opl)) = pt.end {
            let tt = sphere_t(&r, &k, &p0, s);
            let opd = ((opl - jp.n_img * tt) - (opl_c - jp.n_img * tt_c)) / lam;
            let dph = C::from_polar(1.0, 2.0 * std::f64::consts::PI * (opd - pt.opd_waves));
            pt.jones = pt.jones.map(|j| j * dph);
            if let Some(cs) = pt.comps.as_mut() {
                for (_, j) in cs.iter_mut() {
                    *j *= dph;
                }
            }
            pt.opd_waves = opd;
        }
    }
    out.p0 = p0;
    out.s = s;
    out
}

/// Signed path from a ray's end point `p` along `k` to the reference sphere
/// (centre `p0`, radius |s|), taking the root nearer −s (the exit-pupil side).
pub(crate) fn sphere_t(p: &V3, k: &V3, p0: &V3, s: f64) -> f64 {
    let dvec = p - p0;
    let b = k.dot(&dvec);
    let cc = dvec.dot(&dvec) - s * s;
    let disc = (b * b - cc).max(0.0).sqrt();
    let (t1, t2) = (b + disc, b - disc);
    let tgt = -s;
    if (t1 - tgt).abs() <= (t2 - tgt).abs() { t1 } else { t2 }
}

pub(crate) fn total_opl(launch: &Launch, ray: &Ray, path: &pt_core::ray::RayPath, n_amb: f64) -> f64 {
    let start = match launch {
        Launch::Collimated { dir, .. } => n_amb * dir.dot(&ray.r),
        Launch::Point { .. } => 0.0,
    };
    start + path.hits.last().map(|h| h.opl_cum).unwrap_or(0.0)
}

/// Jones pupil of the request's `field_index` (default 0) at its `wl`.
pub(crate) fn jones_pupil(t: &TraceReq, n: usize, req: &Value) -> Result<JonesPupil, String> {
    jones_pupil_at(t, n, req["field_index"].as_u64().unwrap_or(0) as usize, t.wl, None)
}

/// Where a pupil ray ends: position, direction, total optical path (high and low parts),
/// cumulative PRT matrix and flux factor.
struct PupilEnd {
    r: V3,
    k: V3,
    opl: (f64, f64),
    prt: CM3,
    flux: f64,
}

/// The pupil's rays through the batch tracer.
struct BatchPupil {
    chief: Option<PupilEnd>,
    perturbed: Option<PupilEnd>,
    n_img: f64,
    /// Per sample inside the pupil: grid index, ray, end.
    samples: Vec<(usize, Ray, Option<PupilEnd>)>,
}

/// Aim and trace the chief ray, the perturbed chief ray and the `samples` (grid index, px, py) in one batch
/// trace (`backend`/`precision`); with the GPU, aimed there too.
#[allow(clippy::too_many_arguments)]
fn batch_pupil(sys: &System, prep: &pt_core::system::PreparedSystem, aim_prep: Option<&pt_core::system::PreparedSystem>, ext: (f64, f64), radius: f64, launch: &Launch, perturbed: &Launch, wl: f64, mode: crate::optimize::BatchMode, samples: &[(usize, f64, f64)]) -> Result<BatchPupil, String> {
    if let Some((i, s)) = sys.surfaces.iter().enumerate().find(|(_, s)| s.depolarizer.is_some()) {
        return Err(format!("surface {i} ('{}'): a depolarizer needs the full tracer (leave out backend and precision)", s.name));
    }
    let bs = pt_core::batch::BatchSystem::new(prep)?;
    if let Some(w) = &bs.pol_unsupported {
        return Err(w.clone());
    }
    let mut targets = vec![(0.0, 0.0)];
    targets.extend(samples.iter().map(|&(_, px, py)| (px, py)));
    let rays: Vec<Ray> = match aim_prep {
        Some(ap) => {
            let tg: Vec<(f64, f64)> = targets.iter().map(|&(px, py)| (px * ext.0, py * ext.1)).collect();
            let probs = [analysis::AimProblem { prep: ap, launch: *launch, targets: &tg, wl }, analysis::AimProblem { prep: ap, launch: *perturbed, targets: &[(0.0, 0.0)], wl }];
            let sol = crate::solve_aims(&probs, mode.aim);
            let mut rays: Vec<Ray> = sol[0].iter().map(|((x, y), _)| launch.ray(*x, *y, wl)).collect();
            let ((x, y), _) = sol[1][0];
            rays.insert(1, perturbed.ray(x, y, wl));
            rays
        }
        None => {
            let mut rays: Vec<Ray> = targets.iter().map(|&(px, py)| launch.ray(px * radius, py * radius, wl)).collect();
            rays.insert(1, perturbed.ray(0.0, 0.0, wl));
            rays
        }
    };
    let start = |ray: &Ray, l: &Launch| match l {
        Launch::Collimated { dir, .. } => bs.n_ambient * dir.dot(&ray.r),
        Launch::Point { .. } => 0.0,
    };
    // each ray straight to its end record as it is traced or read back
    let ends = crate::batch::trace_jobs_map(mode.gpu, mode.precision, &[(&bs, rays.as_slice())], true, |_, i, b, p| -> Option<PupilEnd> {
        let p = p?;
        if b.stop != pt_core::batch::Stop::Ok || !p.hit {
            return None;
        }
        let l = if i == 1 { perturbed } else { launch };
        let v = |a: &[(f64, f64); 3]| V3::new(a[0].0 + a[0].1, a[1].0 + a[1].1, a[2].0 + a[2].1);
        // the launch's starting path is exact in f64 against the traced path's high part
        let (hi, lo) = (start(&rays[i], l) + b.opl.0, b.opl.1);
        Some(PupilEnd {
            r: v(&b.r),
            k: v(&b.k),
            opl: (hi, lo),
            prt: CM3::from_fn(|r, c| C::new(p.prt[3 * r + c][0].0 + p.prt[3 * r + c][0].1, p.prt[3 * r + c][1].0 + p.prt[3 * r + c][1].1)),
            flux: p.flux.0 + p.flux.1,
        })
    })?
    .pop()
    .ok_or("nothing traced")?;
    let mut ends = ends.into_iter();
    let (chief, perturbed) = (ends.next().flatten(), ends.next().flatten());
    Ok(BatchPupil {
        chief,
        perturbed,
        n_img: bs.surfaces.last().map(|s| s.n_out).unwrap_or(bs.n_ambient),
        samples: samples.iter().zip(ends).enumerate().map(|(q, (&(k, _, _), e))| (k, rays[q + 2], e)).collect(),
    })
}

/// Jones pupil of field `fi` at wavelength `wl`. `reference` overrides the
/// reference sphere: `(centre, s)` with the exit pupil at `centre + k_chief·s`
/// (used to put several wavelengths or focus positions on one sphere).
pub(crate) fn jones_pupil_at(t: &TraceReq, n: usize, fi: usize, wl: f64, reference: Option<(V3, f64)>) -> Result<JonesPupil, String> {
    if n < 3 || n.is_multiple_of(2) {
        return Err("the pupil grid needs an odd number of samples, at least 3".into());
    }
    if t.kind() == "list" {
        return Err("polarization PSFs need a collimated beam or a point source, not a ray list".into());
    }
    let sys = t.prescription.build();
    let launches = t.launches()?;
    let (launch, _) = launches.get(fi).ok_or("no field to trace")?.clone();
    let prep = sys.prepare(wl);
    let ls = sys.image().ok_or("empty system")?.clone();
    let (xi, yi) = (ls.rotation * V3::x(), ls.rotation * V3::y());
    let n_amb = sys.ambient.index(wl).re;
    let stop = t.aim_stop()?;
    let radius = t.radius();
    let aim_sys = stop.map(|s| analysis::aiming_system(&sys, s));
    let aim_prep = aim_sys.as_ref().map(|s| s.prepare(wl));
    let ext = stop.map(|s| analysis::stop_extent(&sys, s, radius)).unwrap_or((radius, radius));
    let launch_ray = |l: &Launch, px: f64, py: f64| -> Ray {
        match &aim_prep {
            Some(ap) => {
                let ((x, y), _) = analysis::aim(ap, l, (px * ext.0, py * ext.1), wl);
                l.ray(x, y, wl)
            }
            None => l.ray(px * radius, py * radius, wl),
        }
    };
    let perturbed = match launch {
        Launch::Collimated { dir, back } => Launch::Collimated { dir: (dir + V3::new(0.0, 1e-4, 0.0)).normalize(), back },
        Launch::Point { p } => Launch::Point { p: p + V3::new(0.0, 1e-3, 0.0) },
    };
    let c = (n - 1) as f64 / 2.0;
    let grid = |idx: usize| -> (usize, usize, f64, f64) {
        let (i, j) = (idx % n, idx / n);
        (i, j, (i as f64 - c) / c, (j as f64 - c) / c)
    };
    let in_pupil = |px: f64, py: f64| px * px + py * py <= 1.0 + 1e-12;
    // with `backend`/`precision`: every ray (chief, perturbed chief, the pupil samples) in one batch trace
    let batched = match t.batch {
        Some(mode) => Some(batch_pupil(&sys, &prep, aim_prep.as_ref(), ext, radius, &launch, &perturbed, wl, mode, &(0..n * n).filter(|&k| { let g = grid(k); in_pupil(g.2, g.3) }).map(|k| { let g = grid(k); (k, g.2, g.3) }).collect::<Vec<_>>())?),
        None => None,
    };
    // chief ray and exit pupil
    let chief = launch_ray(&launch, 0.0, 0.0);
    let cp = prep.trace(&chief);
    if !cp.ok() || cp.hits.is_empty() {
        return Err("the chief ray does not reach the image surface".into());
    }
    let chief_reflections = cp.hits.iter().filter(|h| h.interaction != pt_core::ray::Interaction::Refract).count();
    let (p0, kc, n_img, opl_c, cp2_end) = match &batched {
        Some(bp) => {
            let ce = bp.chief.as_ref().ok_or("the chief ray does not reach the image surface")?;
            (ce.r, ce.k, bp.n_img, ce.opl, bp.perturbed.as_ref().map(|e| (e.r, e.k)))
        }
        None => {
            let opl_c = total_opl(&launch, &chief, &cp, n_amb);
            let c2 = launch_ray(&perturbed, 0.0, 0.0);
            let cp2 = prep.trace(&c2);
            let e2 = (cp2.ok() && !cp2.hits.is_empty()).then_some((cp2.end.r, cp2.end.k));
            (cp.end.r, cp.end.k, cp.hits.last().unwrap().n_out.re, (opl_c, 0.0), e2)
        }
    };
    let chief_end = (p0, kc, opl_c.0 + opl_c.1);
    let mut s = -1e5;
    if let Some((r2, k2)) = cp2_end {
        if let Some(v) = line_closest(&p0, &kc, &r2, &k2) {
            if v.is_finite() && v.abs() < 1e5 && v.abs() > 1e-6 {
                s = v;
            }
        }
    }
    let (p0, s) = match reference {
        Some((c0, s0)) => (c0, s0),
        None => (p0, s),
    };
    let ref_radius = s.abs();
    let tt_c = sphere_t(&chief_end.0, &chief_end.1, &p0, s);
    // OPD, Jones matrix and image-space direction of a sample that reached the image (the optical
    // paths as high and low parts: the large common part cancels before the low parts are added)
    let set_end = |pt: &mut PupilPoint, ray: &Ray, e: &PupilEnd| -> f64 {
        let tt = sphere_t(&e.r, &e.k, &p0, s);
        let opd = ((e.opl.0 - opl_c.0) + (e.opl.1 - opl_c.1)) - n_img * (tt - tt_c);
        let opd_w = opd / (wl / 1000.0);
        let (xi_in, yi_in) = transverse_basis(&ray.k);
        let (xo, yo) = transverse_basis(&e.k);
        let ev = |a: &V3, m: &CM3, b: &V3| cdot(&cv(a), &(m * cv(b)));
        let ph = C::from_polar(e.flux.max(0.0).sqrt(), 2.0 * std::f64::consts::PI * opd_w);
        pt.jones = Some(CM2::new(ev(&xo, &e.prt, &xi_in), ev(&xo, &e.prt, &yi_in), ev(&yo, &e.prt, &xi_in), ev(&yo, &e.prt, &yi_in)) * ph);
        pt.end = Some((e.r, e.k, e.opl.0 + e.opl.1));
        pt.opd_waves = opd_w;
        pt.alpha = e.k.dot(&xi) - kc.dot(&xi);
        pt.beta = e.k.dot(&yi) - kc.dot(&yi);
        opd_w
    };
    let blank = |idx: usize| {
        let (i, j, px, py) = grid(idx);
        PupilPoint { i, j, px, py, jones: None, opd_waves: f64::NAN, comps: None, dctx: None, end: None, alpha: 0.0, beta: 0.0 }
    };
    let points: Vec<PupilPoint> = match batched {
        Some(bp) => {
            let mut points: Vec<PupilPoint> = (0..n * n).map(blank).collect();
            for (k, ray, e) in &bp.samples {
                if let Some(e) = e {
                    set_end(&mut points[*k], ray, e);
                }
            }
            points
        }
        None => {
            // the pupil samples are independent: traced in parallel when worth it (pt_core::par), in grid order
            let pts = pt_core::par::map_range(n * n, |idx| -> Result<PupilPoint, String> {
                let mut pt = blank(idx);
                if in_pupil(pt.px, pt.py) {
                    let ray = launch_ray(&launch, pt.px, pt.py);
                    let path = prep.trace(&ray);
                    if path.ok() && !path.hits.is_empty() {
                        let h = path.hits.last().unwrap();
                        let e = PupilEnd { r: path.end.r, k: path.end.k, opl: (total_opl(&launch, &ray, &path, n_amb), 0.0), prt: h.prt_cum, flux: h.flux_factor_cum };
                        let opd_w = set_end(&mut pt, &ray, &e);
                        if let Some((dh, cs)) = depolarize::chains(&sys, &path)? {
                            let phz = C::from_polar(1.0, 2.0 * std::f64::consts::PI * opd_w);
                            pt.comps = Some(cs.iter().map(|cpt| (cpt.labels.clone(), pt_core::depol::local(&cpt.prt, &ray.k, &e.k) * phz)).collect());
                            if dh.iter().any(|(_, d, _)| d.correlation.is_some()) {
                                pt.dctx = Some((path.clone(), dh, phz));
                            }
                        }
                    }
                }
                Ok(pt)
            });
            pts.into_iter().collect::<Result<Vec<_>, _>>()?
        }
    };
    // fit direction-cosine scale, Strehl, OPD statistics
    let (mut sa_n, mut sa_d, mut sb_n, mut sb_d) = (0.0, 0.0, 0.0, 0.0);
    let (mut amp_sum, mut fre, mut fim) = (0.0, 0.0, 0.0);
    let (mut sum, mut sum2, mut lo, mut hi, mut cnt) = (0.0, 0.0, f64::INFINITY, f64::NEG_INFINITY, 0usize);
    for p in &points {
        if let Some(jm) = p.jones {
            sa_n += p.alpha * p.px;
            sa_d += p.px * p.px;
            sb_n += p.beta * p.py;
            sb_d += p.py * p.py;
            let a = pt_core::polarization::mean_intensity(&jm).sqrt();
            amp_sum += a;
            let ph = 2.0 * std::f64::consts::PI * p.opd_waves;
            fre += a * ph.cos();
            fim += a * ph.sin();
            sum += p.opd_waves;
            sum2 += p.opd_waves * p.opd_waves;
            lo = lo.min(p.opd_waves);
            hi = hi.max(p.opd_waves);
            cnt += 1;
        }
    }
    if cnt == 0 {
        return Err("no pupil ray reached the image surface".into());
    }
    let mean = sum / cnt as f64;
    let mut max_step = 0.0f64;
    for j in 0..n {
        for i in 0..n {
            let a = &points[j * n + i];
            if a.jones.is_none() {
                continue;
            }
            for (di, dj) in [(1usize, 0usize), (0, 1)] {
                if i + di < n && j + dj < n {
                    let b = &points[(j + dj) * n + i + di];
                    if b.jones.is_some() {
                        max_step = max_step.max((b.opd_waves - a.opd_waves).abs());
                    }
                }
            }
        }
    }
    Ok(JonesPupil {
        chief_end,
        p0,
        kc,
        s,
        n_components: points.iter().map(|p| p.comps.as_ref().map(|c| c.len()).unwrap_or(0)).max().unwrap_or(0),
        max_step_waves: max_step,
        chief_reflections,
        n,
        wl,
        chief_local: {
            let l = ls.rotation.transpose() * (p0 - ls.origin);
            (l.x, l.y)
        },
        ref_radius,
        n_img,
        s_alpha: if sa_d > 0.0 { sa_n / sa_d } else { 0.0 },
        s_beta: if sb_d > 0.0 { sb_n / sb_d } else { 0.0 },
        strehl: if amp_sum > 0.0 { (fre * fre + fim * fim) / (amp_sum * amp_sum) } else { 0.0 },
        rms_waves: (sum2 / cnt as f64 - mean * mean).max(0.0).sqrt(),
        pv_waves: hi - lo,
        points,
    })
}

// ───────────── partially correlated depolarizers: coherent-mode expansion ─────────────

/// One depolarizing site (the k-th depolarizing hit of every ray).
pub(crate) struct Site {
    pub surface: usize,
    pub correlated: bool,
    pub length: f64,
    /// Per option, the Jones matrix at each mode point (in `CorrModes::points` order).
    pub options: Vec<Vec<CM2>>,
    pub rank: usize,
    pub unresolved: f64,
}

pub(crate) struct CorrModes {
    /// Pupil-point indices taking part (rays that reach the image).
    pub points: Vec<usize>,
    pub sites: Vec<Site>,
    pub n_modes: usize,
}

pub(crate) const MAX_MODES: usize = 1536;

/// Options of each depolarizing site for a set of rays: shared components for an
/// uncorrelated-model-free depolarizer, or for a correlated one the mean plus
/// (pivoted-Cholesky columns of ρ) × (components of H − vec⟨J⟩vec⟨J⟩†).
/// `paths[q]` are the rays' (path, depolarizing hits). Errors if the rays meet
/// different depolarizing surfaces or a correlated one more than once.
pub(crate) fn sites_for(paths: &[(&pt_core::ray::RayPath, &pt_core::depol::DepolHits)], max_modes: usize) -> Result<Vec<Site>, String> {
    use pt_core::depol;
    let (p0, d0) = paths[0];
    let seq: Vec<usize> = d0.iter().map(|(hi, _, _)| p0.hits[*hi].surface).collect();
    for (p, d) in paths {
        let sq: Vec<usize> = d.iter().map(|(hi, _, _)| p.hits[*hi].surface).collect();
        if sq != seq {
            return Err("rays meet different depolarizing surfaces: a partially correlated depolarizer needs every ray to cross the same ones".into());
        }
    }
    let n = paths.len();
    let ncorr = d0.iter().filter(|(_, d, _)| d.correlation.is_some()).count().max(1);
    let shared_prod: usize = d0.iter().filter(|(_, d, _)| d.correlation.is_none()).map(|(_, _, dec)| dec.components.len().max(1)).product();
    let budget = ((max_modes / shared_prod.max(1)) as f64).powf(1.0 / ncorr as f64).floor().max(1.0) as usize;
    let mut sites = vec![];
    for (k, (_, d, dec)) in d0.iter().enumerate() {
        let surface = seq[k];
        match &d.correlation {
            None => sites.push(Site { surface, correlated: false, length: f64::INFINITY, options: dec.components.iter().map(|j| vec![*j; n]).collect(), rank: 0, unresolved: 0.0 }),
            Some(cr) => {
                if seq.iter().filter(|s| **s == surface).count() > 1 {
                    return Err(format!("surface {} carries a partially correlated depolarizer and is met twice by a ray; use shared modes there", surface + 1));
                }
                let mean = cr.mean();
                let fl = depol::fluctuation(&d.matrix(), &mean)?;
                let has_mean = mean.iter().any(|z| z.norm_sqr() > 0.0);
                let per_col = fl.len().max(1);
                let max_rank = ((budget.saturating_sub(has_mean as usize)) / per_col).max(1);
                let pos: Vec<V3> = paths.iter().map(|(p, dd)| p.hits[dd[k].0].r).collect();
                let kern = |a: usize, b: usize| cr.rho((pos[a] - pos[b]).norm());
                let (cols, res) = depol::pivoted_cholesky(n, &kern, 1e-8 * n as f64, max_rank);
                let mut options = vec![];
                if has_mean {
                    options.push(vec![mean; n]);
                }
                for col in &cols {
                    for f in &fl {
                        options.push(col.iter().map(|x| f * c(*x, 0.0)).collect());
                    }
                }
                sites.push(Site { surface, correlated: true, length: cr.length_mm, options, rank: cols.len(), unresolved: res / n as f64 });
            }
        }
    }
    Ok(sites)
}

pub(crate) fn correlated_modes(jp: &JonesPupil) -> Result<Option<CorrModes>, String> {
    let points: Vec<usize> = jp.points.iter().enumerate().filter(|(_, p)| p.dctx.is_some()).map(|(i, _)| i).collect();
    if points.is_empty() {
        return Ok(None);
    }
    if points.len() != jp.points.iter().filter(|p| p.jones.is_some()).count() {
        return Err("some pupil rays miss the partially correlated depolarizer: every ray must cross it".into());
    }
    let paths: Vec<(&pt_core::ray::RayPath, &pt_core::depol::DepolHits)> = points.iter().map(|&i| {
        let (p, d, _) = jp.points[i].dctx.as_ref().unwrap();
        (p, d)
    }).collect();
    let sites = sites_for(&paths, MAX_MODES)?;
    let n_modes = sites.iter().map(|s| s.options.len().max(1)).product();
    if n_modes > 4 * MAX_MODES {
        return Err(format!("{n_modes} coherent modes: too many, use a longer correlation length or fewer depolarizing surfaces"));
    }
    Ok(Some(CorrModes { points, sites, n_modes }))
}

/// Visit every mode's local Jones field over the mode points (√flux and OPD
/// phase included). The field is linear in the Jones matrix inserted at the
/// last site, so for each choice at the other sites four basis fields (E₁₁, E₁₂,
/// E₂₁, E₂₂ inserted there) are traced once and every option of the last site is
/// a combination of them.
pub(crate) fn for_each_mode(jp: &JonesPupil, cm: &CorrModes, f: &mut dyn FnMut(&[CM2])) {
    let ns = cm.sites.len();
    if ns == 0 || cm.sites.iter().any(|s| s.options.is_empty()) {
        return;
    }
    let last = ns - 1;
    let radix: Vec<usize> = cm.sites[..last].iter().map(|s| s.options.len()).collect();
    let mut idx = vec![0usize; radix.len()];
    let (o, z) = (c(1.0, 0.0), c(0.0, 0.0));
    let basis = [CM2::new(o, z, z, z), CM2::new(z, o, z, z), CM2::new(z, z, o, z), CM2::new(z, z, z, o)];
    let mut field = vec![CM2::zeros(); cm.points.len()];
    loop {
        // basis fields at every point for this choice at the other sites
        let maps: Vec<[CM2; 4]> = cm.points.iter().enumerate().map(|(q, &pi)| {
            let (path, dh, phz) = jp.points[pi].dctx.as_ref().unwrap();
            let k0 = path.start.k.normalize();
            let ko = path.hits.last().unwrap().k_out;
            std::array::from_fn(|b| {
                let mut js: Vec<CM2> = cm.sites[..last].iter().zip(idx.iter()).map(|(s, &oi)| s.options[oi][q]).collect();
                js.push(basis[b]);
                pt_core::depol::local(&pt_core::depol::chain(path, dh, &js), &k0, &ko) * *phz
            })
        }).collect();
        for opt in &cm.sites[last].options {
            for (q, fq) in field.iter_mut().enumerate() {
                let x = &opt[q];
                let t = &maps[q];
                *fq = t[0] * x[(0, 0)] + t[1] * x[(0, 1)] + t[2] * x[(1, 0)] + t[3] * x[(1, 1)];
            }
            f(&field);
        }
        let mut k = 0;
        loop {
            if k == idx.len() {
                return;
            }
            idx[k] += 1;
            if idx[k] < radix[k] {
                break;
            }
            idx[k] = 0;
            k += 1;
        }
    }
}

/// Add Σ vec(A) vec(A)† of a 2 × 2 ARM field to a 16-element coherency accumulator.
fn accumulate(acc_re: &mut [Vec<f64>], acc_im: &mut [Vec<f64>], re: &[Vec<f64>], im: &[Vec<f64>], mm: usize) {
    for e in 0..4 {
        for g in 0..4 {
            let (ar, ai, br, bi) = (&re[e], &im[e], &re[g], &im[g]);
            let (sr, si) = (&mut acc_re[e * 4 + g], &mut acc_im[e * 4 + g]);
            for k in 0..mm {
                sr[k] += ar[k] * br[k] + ai[k] * bi[k];
                si[k] += ai[k] * br[k] - ar[k] * bi[k];
            }
        }
    }
}

/// Mueller matrix from an accumulated Σ vec(J) vec(J)† (index e = 2a + c for J_ac):
/// `M = A K A⁻¹` with `K₍ab₎₍cd₎ = Σ J_ac J*_bd`.
fn coh_to_mueller(s: &[[C; 4]; 4]) -> Mueller {
    let (o, z, i) = (c(1.0, 0.0), c(0.0, 0.0), c(0.0, 1.0));
    let a = [[o, z, z, o], [o, z, z, -o], [z, o, o, z], [z, -i, i, z]];
    let mut k = [[z; 4]; 4];
    for aa in 0..2 {
        for b in 0..2 {
            for cc in 0..2 {
                for d in 0..2 {
                    k[2 * aa + b][2 * cc + d] = s[2 * aa + cc][2 * b + d];
                }
            }
        }
    }
    let mut ak = [[z; 4]; 4];
    for r in 0..4 {
        for q in 0..4 {
            let mut t = z;
            for x in 0..4 {
                t += a[r][x] * k[x][q];
            }
            ak[r][q] = t;
        }
    }
    Mueller::from_fn(|r, q| {
        let mut t = z;
        for x in 0..4 {
            t += ak[r][x] * a[q][x].conj() * 0.5;
        }
        t.re
    })
}

// ───────────── FFT ─────────────

/// In-place radix-2 FFT of `re`/`im` (length a power of two). `sign = +1`
/// computes Σ x e^{+2πi kn/N}, `sign = −1` Σ x e^{−2πi kn/N}; no scaling.
pub fn fft1(re: &mut [f64], im: &mut [f64], sign: f64) {
    let n = re.len();
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = sign * 2.0 * std::f64::consts::PI / len as f64;
        for k in 0..len / 2 {
            let (wr, wi) = ((ang * k as f64).cos(), (ang * k as f64).sin());
            let mut st = 0;
            while st < n {
                let (a, b) = (st + k, st + k + len / 2);
                let (xr, xi) = (re[b] * wr - im[b] * wi, re[b] * wi + im[b] * wr);
                re[b] = re[a] - xr;
                im[b] = im[a] - xi;
                re[a] += xr;
                im[a] += xi;
                st += len;
            }
        }
        len <<= 1;
    }
}

/// 2-D FFT of an `m × m` row-major array (rows, then columns).
pub fn fft2(re: &mut [f64], im: &mut [f64], m: usize, sign: f64) {
    let (mut tr, mut ti) = (vec![0.0; m], vec![0.0; m]);
    for r in 0..m {
        // rows that are exactly zero transform to zero (padded pupils are mostly empty)
        if re[r * m..(r + 1) * m].iter().chain(im[r * m..(r + 1) * m].iter()).all(|x| *x == 0.0) {
            continue;
        }
        fft1(&mut re[r * m..(r + 1) * m], &mut im[r * m..(r + 1) * m], sign);
    }
    for c in 0..m {
        for r in 0..m {
            tr[r] = re[r * m + c];
            ti[r] = im[r * m + c];
        }
        fft1(&mut tr, &mut ti, sign);
        for r in 0..m {
            re[r * m + c] = tr[r];
            im[r * m + c] = ti[r];
        }
    }
}

/// Crop `[-k, k]²` around index 0 of an FFT-ordered `m × m` array (fftshift + crop).
fn crop(a: &[f64], m: usize, k: usize) -> Vec<f64> {
    let w = 2 * k + 1;
    let mut out = Vec::with_capacity(w * w);
    for v in 0..w {
        let iv = (v as isize - k as isize).rem_euclid(m as isize) as usize;
        for u in 0..w {
            let iu = (u as isize - k as isize).rem_euclid(m as isize) as usize;
            out.push(a[iv * m + iu]);
        }
    }
    out
}

fn r6(v: &[f64]) -> Vec<f64> {
    v.to_vec()
}

pub(crate) fn run_pupil(req: &Value) -> Result<Value, String> {
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad jones_pupil request: {e}"))?;
    t.batch = crate::batch::mode(req)?;
    let n = req.get("n").and_then(|v| v.as_u64()).unwrap_or(21) as usize;
    let jp = jones_pupil(&t, n, req)?;
    Ok(pupil_json(&jp))
}

/// Σ M(Jᵢ) over the components of a sample (`flip`: diag(1, −1) first).
pub(crate) fn comp_mueller(cs: &[(Vec<usize>, CM2)], flip: bool) -> Mueller {
    let fl = CM2::new(c(1.0, 0.0), c(0.0, 0.0), c(0.0, 0.0), c(-1.0, 0.0));
    let mut m = Mueller::zeros();
    for (_, j) in cs {
        m += jones_to_mueller(&if flip { fl * j } else { *j });
    }
    m
}

/// Gil–Bernabeu depolarization index √(Σm²ᵢⱼ − m₀₀²)/(√3 m₀₀): 1 non-depolarizing, 0 ideal depolarizer.
pub(crate) fn depol_index(m: &Mueller) -> f64 {
    let s: f64 = m.iter().map(|x| x * x).sum();
    if m[(0, 0)] > 0.0 { ((s - m[(0, 0)] * m[(0, 0)]).max(0.0)).sqrt() / (3f64.sqrt() * m[(0, 0)]) } else { f64::NAN }
}

fn pupil_json(jp: &JonesPupil) -> Value {
    let pts: Vec<Value> = jp.points.iter().map(|p| match p.jones {
        Some(j) => {
            let m: Mueller = jones_to_mueller(&j);
            let r = pt_core::polarization::retardance(&j).to_degrees();
            let ret = if r.is_finite() { json!(r) } else { Value::Null };
            let mut o = json!({"i": p.i, "j": p.j, "px": p.px, "py": p.py, "jones": cm2(&j), "opd_waves": p.opd_waves, "mueller": m4(&m),
                "diattenuation": pt_core::polarization::diattenuation(&j), "retardance_deg": ret});
            if let Some(cs) = &p.comps {
                let md = comp_mueller(cs, false);
                o["mueller"] = m4(&md);
                o["components"] = json!(cs.len());
                o["depolarization_index"] = json!(depol_index(&md));
            }
            o
        }
        None => json!({"i": p.i, "j": p.j, "px": p.px, "py": p.py, "jones": Value::Null}),
    }).collect();
    json!({"n": jp.n, "wl": jp.wl, "points": pts, "chief": [jp.chief_local.0, jp.chief_local.1], "ref_radius": jp.ref_radius, "n_image": jp.n_img,
        "s_alpha": jp.s_alpha, "s_beta": jp.s_beta, "strehl": jp.strehl, "rms_waves": jp.rms_waves, "pv_waves": jp.pv_waves, "max_step_waves": jp.max_step_waves, "n_components": jp.n_components})
}


/// Jones pupil, ARM and Mueller PSF (FFT order, `m × m`) of the request's first field.
pub(crate) struct PsfCore {
    pub jp: JonesPupil,
    pub valid: f64,
    pub arm_re: Vec<Vec<f64>>,
    pub arm_im: Vec<Vec<f64>>,
    pub mpsf: Vec<Vec<f64>>,
    pub labels: Vec<Vec<usize>>,
    pub corr: Option<CorrModes>,
}

pub(crate) fn psf_core(t: &TraceReq, n: usize, m: usize) -> Result<PsfCore, String> {
    psf_core_at(t, n, m, 0, t.wl)
}

/// [`psf_core`] for field `fi` at wavelength `wl`.
pub(crate) fn psf_core_at(t: &TraceReq, n: usize, m: usize, fi: usize, wl: f64) -> Result<PsfCore, String> {
    let jp = jones_pupil_at(t, n, fi, wl, None)?;
    let half = (n - 1) / 2;
    let mm = m * m;
    let valid = jp.points.iter().filter(|p| p.jones.is_some()).count() as f64;
    // ARM: four complex arrays
    let mut arm_re = vec![vec![0.0; mm]; 4];
    let mut arm_im = vec![vec![0.0; mm]; 4];
    for p in &jp.points {
        if let Some(j) = p.jones {
            let iu = (p.i as isize - half as isize).rem_euclid(m as isize) as usize;
            let iv = (p.j as isize - half as isize).rem_euclid(m as isize) as usize;
            for (e, z) in [j[(0, 0)], j[(0, 1)], j[(1, 0)], j[(1, 1)]].iter().enumerate() {
                arm_re[e][iv * m + iu] = z.re;
                arm_im[e][iv * m + iu] = z.im;
            }
        }
    }
    for e in 0..4 {
        fft2(&mut arm_re[e], &mut arm_im[e], m, 1.0);
        for k in 0..mm {
            arm_re[e][k] /= valid;
            arm_im[e][k] /= valid;
        }
    }
    // MPSF: 16 real arrays — from the ARM, or with depolarizing surfaces the sum
    // over components of the Mueller matrices of their ARMs (shared-mode model:
    // one decomposition per surface, the same component label at every sample)
    let mut mpsf = vec![vec![0.0; mm]; 16];
    let add_mpsf = |mpsf: &mut Vec<Vec<f64>>, re: &[Vec<f64>], im: &[Vec<f64>]| {
        for k in 0..mm {
            let j = CM2::new(c(re[0][k], im[0][k]), c(re[1][k], im[1][k]), c(re[2][k], im[2][k]), c(re[3][k], im[3][k]));
            let mu = jones_to_mueller(&j);
            for a in 0..4 {
                for b in 0..4 {
                    mpsf[a * 4 + b][k] += mu[(a, b)];
                }
            }
        }
    };
    let mut labels: Vec<Vec<usize>> = vec![];
    for p in &jp.points {
        if let Some(cs) = &p.comps {
            for (l, _) in cs {
                if !labels.contains(l) {
                    labels.push(l.clone());
                }
            }
        }
    }
    let corr = correlated_modes(&jp)?;
    if let Some(cm) = &corr {
        let mut acc_re = vec![vec![0.0; mm]; 16];
        let mut acc_im = vec![vec![0.0; mm]; 16];
        let mut re = vec![vec![0.0; mm]; 4];
        let mut im = vec![vec![0.0; mm]; 4];
        let cells: Vec<usize> = cm.points.iter().map(|&pi| {
            let p = &jp.points[pi];
            let iu = (p.i as isize - half as isize).rem_euclid(m as isize) as usize;
            let iv = (p.j as isize - half as isize).rem_euclid(m as isize) as usize;
            iv * m + iu
        }).collect();
        for_each_mode(&jp, cm, &mut |field: &[CM2]| {
            for e in 0..4 {
                re[e].iter_mut().for_each(|x| *x = 0.0);
                im[e].iter_mut().for_each(|x| *x = 0.0);
            }
            for (q, j) in field.iter().enumerate() {
                for (e, z) in [j[(0, 0)], j[(0, 1)], j[(1, 0)], j[(1, 1)]].iter().enumerate() {
                    re[e][cells[q]] = z.re;
                    im[e][cells[q]] = z.im;
                }
            }
            for e in 0..4 {
                fft2(&mut re[e], &mut im[e], m, 1.0);
                for k in 0..mm {
                    re[e][k] /= valid;
                    im[e][k] /= valid;
                }
            }
            accumulate(&mut acc_re, &mut acc_im, &re, &im, mm);
        });
        for k in 0..mm {
            let sk: [[C; 4]; 4] = std::array::from_fn(|e| std::array::from_fn(|g| c(acc_re[e * 4 + g][k], acc_im[e * 4 + g][k])));
            let mu = coh_to_mueller(&sk);
            for a in 0..4 {
                for b in 0..4 {
                    mpsf[a * 4 + b][k] = mu[(a, b)];
                }
            }
        }
    } else if labels.is_empty() {
        add_mpsf(&mut mpsf, &arm_re, &arm_im);
    } else {
        for l in &labels {
            let mut re = vec![vec![0.0; mm]; 4];
            let mut im = vec![vec![0.0; mm]; 4];
            for p in &jp.points {
                if let Some((_, j)) = p.comps.as_ref().and_then(|cs| cs.iter().find(|(x, _)| x == l)) {
                    let iu = (p.i as isize - half as isize).rem_euclid(m as isize) as usize;
                    let iv = (p.j as isize - half as isize).rem_euclid(m as isize) as usize;
                    for (e, z) in [j[(0, 0)], j[(0, 1)], j[(1, 0)], j[(1, 1)]].iter().enumerate() {
                        re[e][iv * m + iu] = z.re;
                        im[e][iv * m + iu] = z.im;
                    }
                }
            }
            for e in 0..4 {
                fft2(&mut re[e], &mut im[e], m, 1.0);
                for k in 0..mm {
                    re[e][k] /= valid;
                    im[e][k] /= valid;
                }
            }
            add_mpsf(&mut mpsf, &re, &im);
        }
    }
    Ok(PsfCore { jp, valid, arm_re, arm_im, mpsf, labels, corr })
}

pub(crate) fn run_psf(req: &Value) -> Result<Value, String> {
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad psf_matrix request: {e}"))?;
    t.batch = crate::batch::mode(req)?;
    let n = req.get("n").and_then(|v| v.as_u64()).unwrap_or(31) as usize;
    let m = req.get("m").and_then(|v| v.as_u64()).unwrap_or(128) as usize;
    if !m.is_power_of_two() || m < 2 * n {
        return Err(format!("the FFT size must be a power of two and at least twice the pupil grid ({})", 2 * n));
    }
    let k_psf = req.get("crop").and_then(|v| v.as_u64()).unwrap_or(32).min(m as u64 / 2 - 1) as usize;
    let PsfCore { jp, valid, arm_re, arm_im, mpsf, labels, corr } = psf_core(&t, n, m)?;
    let mm = m * m;
    // OTM: 16 complex arrays, normalised by OTM00(0)
    let mut otm_re = mpsf.clone();
    let mut otm_im = vec![vec![0.0; mm]; 16];
    for e in 0..16 {
        fft2(&mut otm_re[e], &mut otm_im[e], m, -1.0);
    }
    let norm = otm_re[0][0];
    for e in 0..16 {
        for k in 0..mm {
            otm_re[e][k] /= norm;
            otm_im[e][k] /= norm;
        }
    }
    let k_otm = (n - 1).min(m / 2 - 1);
    let dp = 2.0 / (n - 1) as f64;
    let lam = jp.wl / 1000.0;
    let dx = if jp.s_alpha.abs() > 0.0 { lam / (jp.n_img * m as f64 * jp.s_alpha.abs() * dp) } else { f64::NAN };
    let dy = if jp.s_beta.abs() > 0.0 { lam / (jp.n_img * m as f64 * jp.s_beta.abs() * dp) } else { f64::NAN };
    let ideal_peak = {
        // Jones elements summed in magnitude: the best any pupil with these amplitudes could do
        let mut s = [0.0f64; 4];
        for p in &jp.points {
            if let Some(j) = p.jones {
                s[0] += j[(0, 0)].norm();
                s[1] += j[(0, 1)].norm();
                s[2] += j[(1, 0)].norm();
                s[3] += j[(1, 1)].norm();
            }
        }
        s.iter().map(|x| (x / valid).powi(2)).sum::<f64>() / 2.0
    };
    let w_psf = 2 * k_psf + 1;
    let w_otm = 2 * k_otm + 1;
    let cr = |a: &[f64], k: usize| r6(&crop(a, m, k));
    let mpsf_c: Vec<Vec<f64>> = (0..16).map(|e| cr(&mpsf[e], k_psf)).collect();
    let flip = req.get("undo_flip").and_then(|v| v.as_bool()).unwrap_or(true) && jp.chief_reflections % 2 == 1;
    let decomp = if req.get("decompose").and_then(|v| v.as_bool()).unwrap_or(false) { Some(decompose::psf_maps(&mpsf_c, 1e-3, flip, !labels.is_empty())) } else { None };
    let mut out = json!({
        "n": n, "m": m, "wl": jp.wl, "valid": valid,
        "dx": dx, "dy": dy, "dnu_x": 1.0 / (m as f64 * dx), "dnu_y": 1.0 / (m as f64 * dy),
        "cutoff_x": 2.0 * jp.n_img * jp.s_alpha.abs() / lam, "cutoff_y": 2.0 * jp.n_img * jp.s_beta.abs() / lam,
        "strehl": jp.strehl, "rms_waves": jp.rms_waves, "pv_waves": jp.pv_waves, "max_step_waves": jp.max_step_waves, "m00_peak": mpsf[0][0], "m00_peak_ideal": ideal_peak, "m00_total": mpsf[0].iter().sum::<f64>(),
        "chief": [jp.chief_local.0, jp.chief_local.1], "ref_radius": jp.ref_radius, "reflections": jp.chief_reflections,
        "psf_size": w_psf, "otm_size": w_otm, "components": corr.as_ref().map(|c| c.n_modes).unwrap_or(labels.len()),
        "arm": (0..4).map(|e| json!({"re": cr(&arm_re[e], k_psf), "im": cr(&arm_im[e], k_psf)})).collect::<Vec<_>>(),
        "mpsf": mpsf_c,
        "otm": (0..16).map(|e| json!({"re": cr(&otm_re[e], k_otm), "im": cr(&otm_im[e], k_otm)})).collect::<Vec<_>>(),
    });
    if let Some(d) = decomp {
        out["lu_chipman"] = d;
    }
    if let Some(cm) = &corr {
        out["correlation"] = json!({"model": "partially correlated (Gaussian Schell): W = vec⟨J⟩vec⟨J⟩† + ρ(d)(H − vec⟨J⟩vec⟨J⟩†)", "modes": cm.n_modes,
            "sites": cm.sites.iter().map(|s| json!({"surface": s.surface, "correlated": s.correlated, "length_mm": s.length, "options": s.options.len(), "rank": s.rank, "unresolved_fraction": s.unresolved})).collect::<Vec<_>>()});
    }
    Ok(out)
}
