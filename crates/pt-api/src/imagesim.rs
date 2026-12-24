//! `image_sim`: polarized image simulation. A test scene (or an image) is
//! imaged through the system's Mueller point spread matrix, assumed the same
//! over the scene (isoplanatic; the request's first field and primary
//! wavelength), with a chosen input polarization and analyzer.
//!
//! The scene is sampled on the MPSF grid (`m × m` points at the PSF pitch
//! `dx`, `dy` of `psf_matrix`, centered on the chief ray) and the image is the
//! circular convolution, by FFT,
//! `S_out,k = Σ_j MPSF_kj ⊗ (scene · S_in,j)`, `I = a · S_out` with `a` the first
//! row of the analyzer's Mueller matrix (none: [1, 0, 0, 0]; linear at θ:
//! ½[1, cos 2θ, sin 2θ, 0]; circular: ½[1, 0, 0, ±1]). Images are divided by
//! m²/N (N transmitted pupil samples), so a uniform unpolarized scene without
//! an analyzer images to the pupil-averaged transmission.
//!
//! The **reference** image uses the aberration-free, non-polarizing pupil of the
//! same shape (|FFT(mask)/N|²), so `contrast` vs `reference_contrast` is the
//! loss due to aberrations, apodization and polarization together.
//!
//! Scenes (values 0…1, coordinates in µm from the chief ray): `bars` (square
//! wave of `period_um`, or `period_airy` Airy radii, across `angle_deg`), `sine`, `checker`, `star` (Siemens
//! star of `spokes` spokes), `edge` (bright for u > 0), `point` (the PSF
//! itself), `image` (`data`: rows of values, `pixel_um` per pixel, centered,
//! nearest neighbor). Contrast is (max − min)/(max + min) within `contrast_um`
//! of the center (default ⌊crop/4⌋ pixels, or ¾ of the period of a periodic
//! target if more, at most crop − 1, plus ½ pixel so the circle passes between
//! pixel centers).
use super::*;
use crate::psf::{fft2, psf_core, psf_core_at};

pub(crate) fn scene_value(sc: &Value, x: f64, y: f64) -> f64 {
    let kind = sc.get("pattern").and_then(|v| v.as_str()).unwrap_or("bars");
    let per = sc.get("period_um").and_then(|v| v.as_f64()).unwrap_or(10.0);
    let a = sc.get("angle_deg").and_then(|v| v.as_f64()).unwrap_or(0.0).to_radians();
    let u = x * a.cos() + y * a.sin();
    let tau = 2.0 * std::f64::consts::PI;
    match kind {
        "sine" => 0.5 * (1.0 + (tau * u / per).cos()),
        "checker" => {
            let (cx, cy) = ((tau * x / per).cos(), (tau * y / per).cos());
            if cx * cy >= 0.0 { 1.0 } else { 0.0 }
        }
        "star" => {
            let sp = sc.get("spokes").and_then(|v| v.as_f64()).unwrap_or(16.0);
            if x == 0.0 && y == 0.0 {
                0.5
            } else if (sp * y.atan2(x)).cos() >= 0.0 {
                1.0
            } else {
                0.0
            }
        }
        "edge" => {
            if u > 0.0 { 1.0 } else if u == 0.0 { 0.5 } else { 0.0 }
        }
        "point" => {
            if x == 0.0 && y == 0.0 { 1.0 } else { 0.0 }
        }
        "image" => {
            let Some(rows) = sc.get("data").and_then(|v| v.as_array()) else { return 0.0 };
            let h = rows.len();
            let w = rows.first().and_then(|r| r.as_array()).map(|r| r.len()).unwrap_or(0);
            let px = sc.get("pixel_um").and_then(|v| v.as_f64()).unwrap_or(1.0);
            // pixel (0, 0) is the top-left: rows run downwards (−y)
            let fi = x / px + 0.5 * w as f64;
            let fj = -y / px + 0.5 * h as f64;
            if fi < 0.0 || fj < 0.0 {
                return 0.0;
            }
            let (i, j) = (fi.floor() as usize, fj.floor() as usize);
            if i >= w || j >= h {
                return 0.0;
            }
            rows[j].as_array().and_then(|r| r.get(i)).and_then(|v| v.as_f64()).unwrap_or(0.0)
        }
        _ => {
            if (tau * u / per).cos() >= 0.0 { 1.0 } else { 0.0 }
        }
    }
}

/// Convolve (circularly, FFT order) a real array with each of several kernels.
fn convolve(scene_f: &(Vec<f64>, Vec<f64>), kernel: &[f64], m: usize) -> Vec<f64> {
    let mm = m * m;
    let (mut kr, mut ki) = (kernel.to_vec(), vec![0.0; mm]);
    fft2(&mut kr, &mut ki, m, -1.0);
    let (mut pr, mut pi) = (vec![0.0; mm], vec![0.0; mm]);
    for k in 0..mm {
        let (a, b, c2, d) = (scene_f.0[k], scene_f.1[k], kr[k], ki[k]);
        pr[k] = a * c2 - b * d;
        pi[k] = a * d + b * c2;
    }
    fft2(&mut pr, &mut pi, m, 1.0);
    pr.iter().map(|x| x / mm as f64).collect()
}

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

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let batch_mode = crate::batch::mode(req)?;
    if req.get("mode").and_then(|v| v.as_str()) == Some("field") {
        return run_field(req);
    }
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad image_sim request: {e}"))?;
    t.batch = batch_mode;
    let n = req.get("n").and_then(|v| v.as_u64()).unwrap_or(31) as usize;
    let m = req.get("m").and_then(|v| v.as_u64()).unwrap_or(128) as usize;
    if !m.is_power_of_two() || m < 2 * n {
        return Err(format!("the FFT size must be a power of two and at least twice the pupil grid ({})", 2 * n));
    }
    let k = req.get("crop").and_then(|v| v.as_u64()).unwrap_or(48).min(m as u64 / 2 - 1) as usize;
    let core = psf_core(&t, n, m)?;
    let jp = &core.jp;
    let dp = 2.0 / (n - 1) as f64;
    let lam = jp.wl / 1000.0;
    let dx = lam / (jp.n_img * m as f64 * jp.s_alpha.abs() * dp);
    let dy = lam / (jp.n_img * m as f64 * jp.s_beta.abs() * dp);
    if !(dx.is_finite() && dy.is_finite() && dx > 0.0 && dy > 0.0) {
        return Err("the image sampling is undefined (no aperture in image space?)".into());
    }
    let mm = m * m;
    // input Stokes vector: the request's polarization, else unpolarized
    let s_in: [f64; 4] = match input_state(req) {
        Some((a, b)) => {
            let nn = a.norm_sqr() + b.norm_sqr();
            let ab = a * b.conj();
            [1.0, (a.norm_sqr() - b.norm_sqr()) / nn, 2.0 * ab.re / nn, 2.0 * ab.im / nn]
        }
        None => [1.0, 0.0, 0.0, 0.0],
    };
    let an = req.get("analyzer").cloned().unwrap_or(json!({}));
    let akind = an.get("kind").and_then(|v| v.as_str()).unwrap_or("none");
    let a: [f64; 4] = match akind {
        "linear" => {
            let th = an.get("angle_deg").and_then(|v| v.as_f64()).unwrap_or(0.0).to_radians();
            [0.5, 0.5 * (2.0 * th).cos(), 0.5 * (2.0 * th).sin(), 0.0]
        }
        "circular" => {
            let hand = if an.get("handedness").and_then(|v| v.as_str()) == Some("left") { -1.0 } else { 1.0 };
            [0.5, 0.0, 0.0, 0.5 * hand]
        }
        "none" => [1.0, 0.0, 0.0, 0.0],
        other => return Err(format!("unknown analyzer '{other}'")),
    };
    let airy = 0.61 * jp.wl / (jp.n_img * jp.s_alpha.abs().max(jp.s_beta.abs()));
    let mut sc = req.get("scene").cloned().unwrap_or(json!({"pattern": "bars"}));
    // a period given in Airy radii
    if let (None, Some(pa)) = (sc.get("period_um").and_then(|v| v.as_f64()), sc.get("period_airy").and_then(|v| v.as_f64())) {
        sc["period_um"] = json!(pa * airy);
    }
    // scene in FFT order: index (iv, iu) ↔ (x, y) = (signed iu · dx, signed iv · dy), µm
    let sg = |i: usize| if i < m / 2 { i as f64 } else { i as f64 - m as f64 };
    let mut scene = vec![0.0; mm];
    for iv in 0..m {
        for iu in 0..m {
            scene[iv * m + iu] = scene_value(&sc, sg(iu) * dx * 1000.0, sg(iv) * dy * 1000.0);
        }
    }
    let (mut sr, mut si) = (scene.clone(), vec![0.0; mm]);
    fft2(&mut sr, &mut si, m, -1.0);
    let sf = (sr, si);
    let norm = mm as f64 / core.valid;
    // the four output Stokes images
    let mut stokes: Vec<Vec<f64>> = vec![];
    for kk in 0..4 {
        let mut ker = vec![0.0; mm];
        for j in 0..4 {
            if s_in[j] != 0.0 {
                for q in 0..mm {
                    ker[q] += core.mpsf[kk * 4 + j][q] * s_in[j];
                }
            }
        }
        stokes.push(convolve(&sf, &ker, m).iter().map(|x| x / norm).collect());
    }
    let image: Vec<f64> = (0..mm).map(|q| a[0] * stokes[0][q] + a[1] * stokes[1][q] + a[2] * stokes[2][q] + a[3] * stokes[3][q]).collect();
    // reference: aberration-free, non-polarizing pupil of the same shape
    let half = (n - 1) / 2;
    let (mut pr, mut pi) = (vec![0.0; mm], vec![0.0; mm]);
    for p in &jp.points {
        if p.jones.is_some() {
            let iu = (p.i as isize - half as isize).rem_euclid(m as isize) as usize;
            let iv = (p.j as isize - half as isize).rem_euclid(m as isize) as usize;
            pr[iv * m + iu] = 1.0 / core.valid;
        }
    }
    fft2(&mut pr, &mut pi, m, 1.0);
    let psf0: Vec<f64> = (0..mm).map(|q| pr[q] * pr[q] + pi[q] * pi[q]).collect();
    let r0: Vec<f64> = convolve(&sf, &psf0, m).iter().map(|x| x / norm).collect();
    let a_s = a[0] * s_in[0] + a[1] * s_in[1] + a[2] * s_in[2] + a[3] * s_in[3];
    let reference: Vec<f64> = r0.iter().map(|x| x * a_s).collect();
    // contrast in the central region
    let rc = req.get("contrast_um").and_then(|v| v.as_f64()).unwrap_or_else(|| {
        // at least ¾ of a period of a periodic target, inside the window; half a pixel off the grid
        let pix = dx.min(dy) * 1000.0;
        let per = match sc.get("pattern").and_then(|v| v.as_str()).unwrap_or("bars") {
            "bars" | "sine" | "checker" => sc.get("period_um").and_then(|v| v.as_f64()).unwrap_or(10.0),
            _ => 0.0,
        };
        let px = ((k / 4) as f64).max((0.75 * per / pix).ceil()).min(k as f64 - 1.0).max(0.0);
        (px + 0.5) * pix
    });
    let contrast = |img: &[f64]| -> Value {
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        for iv in 0..m {
            for iu in 0..m {
                let (x, y) = (sg(iu) * dx * 1000.0, sg(iv) * dy * 1000.0);
                if x * x + y * y <= rc * rc {
                    lo = lo.min(img[iv * m + iu]);
                    hi = hi.max(img[iv * m + iu]);
                }
            }
        }
        if hi + lo > 0.0 { json!((hi - lo) / (hi + lo)) } else { Value::Null }
    };
    let mean = |img: &[f64]| img.iter().sum::<f64>() / mm as f64;
    let (ci, cr) = (contrast(&image), contrast(&reference));
    let ratio = match (ci.as_f64(), cr.as_f64()) {
        (Some(x), Some(y)) if y > 1e-6 => json!(x / y),
        _ => Value::Null,
    };
    Ok(json!({
        "m": m, "n": n, "wl": jp.wl, "dx_um": dx * 1000.0, "dy_um": dy * 1000.0, "size": 2 * k + 1,
        "stokes_in": s_in, "analyzer": a,
        "scene": crop(&scene, m, k), "image": crop(&image, m, k), "reference": crop(&reference, m, k),
        "stokes": stokes.iter().map(|s| crop(s, m, k)).collect::<Vec<_>>(),
        "contrast": ci, "reference_contrast": cr, "contrast_ratio": ratio, "contrast_radius_um": rc,
        "mean": mean(&image), "reference_mean": mean(&reference), "strehl": jp.strehl,
        "airy_radius_um": airy, "period_um": sc.get("period_um").cloned().unwrap_or(Value::Null),
    }))
}

// ───────────── whole-field mode ─────────────

/// Input Stokes vector and analyzer row of a request (shared by both modes).
fn pol_setup(req: &Value) -> Result<([f64; 4], [f64; 4]), String> {
    let s_in: [f64; 4] = match input_state(req) {
        Some((a, b)) => {
            let nn = a.norm_sqr() + b.norm_sqr();
            let ab = a * b.conj();
            [1.0, (a.norm_sqr() - b.norm_sqr()) / nn, 2.0 * ab.re / nn, 2.0 * ab.im / nn]
        }
        None => [1.0, 0.0, 0.0, 0.0],
    };
    let an = req.get("analyzer").cloned().unwrap_or(json!({}));
    let a: [f64; 4] = match an.get("kind").and_then(|v| v.as_str()).unwrap_or("none") {
        "linear" => {
            let th = an.get("angle_deg").and_then(|v| v.as_f64()).unwrap_or(0.0).to_radians();
            [0.5, 0.5 * (2.0 * th).cos(), 0.5 * (2.0 * th).sin(), 0.0]
        }
        "circular" => {
            let hand = if an.get("handedness").and_then(|v| v.as_str()) == Some("left") { -1.0 } else { 1.0 };
            [0.5, 0.0, 0.0, 0.5 * hand]
        }
        "none" => [1.0, 0.0, 0.0, 0.0],
        other => return Err(format!("unknown analyzer '{other}'")),
    };
    Ok((s_in, a))
}

/// Whole-field simulation (`mode: "field"`). The scene covers the ideal image of
/// ±`field_grid.x_max` × ±`y_max` (field units of the source: degrees, or mm of
/// object height for a point source) on `pixels` × `pixels` pixels. Mueller
/// PSFs are computed at the `nx × ny` grid nodes for every wavelength of the
/// request (weights `wl_weights`, default equal), each placed at its chief ray
/// (so distortion and lateral color shift the image), binned onto the scene
/// pixels (bilinear splatting, energy-conserving) and convolved with the scene
/// (zero-padded, linear convolution); the images are blended pixel by pixel
/// with bilinear weights in the field. The ideal mapping is f·tan θ for field
/// angles (m·h for object heights), its scale from the chief rays of fields
/// 10⁻³ of the maximum at the primary wavelength; distortion is reported
/// against it. The reference
/// image uses aberration-free non-polarizing PSFs at the ideal positions.
/// `extent_um` sets the scene width and `center` (field units) its center, to
/// look at part of the field in detail; cross terms of the ideal mapping
/// (x field → y image) are neglected.
pub(crate) fn run_field(req: &Value) -> Result<Value, String> {
    let batch_mode = crate::batch::mode(req)?;
    let n = req.get("n").and_then(|v| v.as_u64()).unwrap_or(21) as usize;
    let m = req.get("m").and_then(|v| v.as_u64()).unwrap_or(64) as usize;
    if !m.is_power_of_two() || m < 2 * n {
        return Err(format!("the FFT size must be a power of two and at least twice the pupil grid ({})", 2 * n));
    }
    let npx = req.get("pixels").and_then(|v| v.as_u64()).unwrap_or(256) as usize;
    if !npx.is_power_of_two() || !(32..=1024).contains(&npx) {
        return Err("pixels must be a power of two from 32 to 1024".into());
    }
    let t0: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad image_sim request: {e}"))?;
    let kind = t0.kind().to_string();
    if kind == "list" {
        return Err("image simulation needs a collimated beam or a point source".into());
    }
    let g = req.get("field_grid").cloned().unwrap_or(json!({}));
    let gi = |k: &str| g.get(k).and_then(|v| v.as_f64()).unwrap_or(3.0).trunc().max(1.0) as usize;
    let gf = |k: &str| g.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0).abs();
    let (nx, ny, xm, ym) = (gi("nx"), gi("ny"), gf("x_max"), gf("y_max"));
    if nx * ny > 121 {
        return Err("at most 121 field nodes (11 × 11)".into());
    }
    if !(xm > 0.0 || ym > 0.0) {
        return Err("give the field extent (field_grid.x_max / y_max)".into());
    }
    let ax = |k: usize, cnt: usize, mx: f64| if cnt == 1 { 0.0 } else { -mx + 2.0 * mx * k as f64 / (cnt - 1) as f64 };
    let mut pts: Vec<[f64; 2]> = (0..ny).flat_map(|j| (0..nx).map(move |i| [ax(i, nx, xm), ax(j, ny, ym)])).collect();
    let nn = pts.len();
    let e = 1e-3 * xm.max(ym);
    pts.push([e, 0.0]);
    pts.push([0.0, e]);
    pts.push([0.0, 0.0]);
    let mut r2 = req.clone();
    if r2.get("source").is_none_or(|s| s.is_null()) {
        r2["source"] = json!({});
    }
    if kind == "point" {
        let s = t0.source.as_ref();
        let p0 = s.and_then(|s| s.points.first().copied()).or(s.and_then(|s| s.position)).ok_or("point source needs a position")?;
        r2["source"]["points"] = json!(pts.iter().map(|p| [p[0], p[1], p0[2]]).collect::<Vec<_>>());
    } else {
        r2["source"]["fields"] = json!(pts);
    }
    let mut t: TraceReq = serde_json::from_value(r2).map_err(|e| format!("bad image_sim request: {e}"))?;
    t.batch = batch_mode;
    let sys = t.prescription.build();
    let ls = sys.image().ok_or("empty system")?.clone();
    let chief = |fi: usize, wl: f64| -> Result<(f64, f64), String> {
        let la = analyses::Launcher::new(&t, &sys, fi)?;
        let path = sys.prepare(wl).trace(&la.ray(0.0, 0.0, wl));
        if !path.ok() {
            return Err("a chief ray does not reach the image".into());
        }
        let l = ls.rotation.transpose() * (path.end.r - ls.origin);
        Ok((l.x, l.y))
    };
    let c0 = chief(nn + 2, t.wl)?;
    let (cx, cy) = (chief(nn, t.wl)?, chief(nn + 1, t.wl)?);
    // ideal mapping: image = scale · φ(field), φ = tan for field angles, identity for object heights
    let tanmap = kind != "point";
    let phi = move |v: f64| if tanmap { v.to_radians().tan() } else { v };
    let iphi = move |v: f64| if tanmap { v.atan().to_degrees() } else { v };
    let dmx = (cx.0 - c0.0) / phi(e) * 1000.0; // µm per unit of φ
    let dmy = (cy.1 - c0.1) / phi(e) * 1000.0;
    let (wx, wy) = ((dmx * phi(xm)).abs(), (dmy * phi(ym)).abs());
    let half_w = req.get("extent_um").and_then(|v| v.as_f64()).map(|x| 0.5 * x).unwrap_or(wx.max(wy));
    if !(half_w > 0.0) || !half_w.is_finite() {
        return Err("the image of the field has no extent".into());
    }
    let p = 2.0 * half_w / npx as f64;
    // the scene may be centered elsewhere in the field (field units)
    let cen = req.get("center").and_then(|v| v.as_array()).map(|a| [a.first().and_then(|x| x.as_f64()).unwrap_or(0.0), a.get(1).and_then(|x| x.as_f64()).unwrap_or(0.0)]).unwrap_or([0.0, 0.0]);
    let (ox, oy) = (dmx * phi(cen[0]), dmy * phi(cen[1]));
    let (s_in, a) = pol_setup(req)?;
    let a_s = a[0] * s_in[0] + a[1] * s_in[1] + a[2] * s_in[2] + a[3] * s_in[3];
    let wls = t.wavelengths();
    let wts: Vec<f64> = match req.get("wl_weights").and_then(|v| v.as_array()) {
        Some(w) if w.len() == wls.len() => w.iter().map(|x| x.as_f64().unwrap_or(0.0).max(0.0)).collect(),
        _ => vec![1.0; wls.len()],
    };
    let wsum: f64 = wts.iter().sum();
    if !(wsum > 0.0) {
        return Err("the wavelength weights add up to zero".into());
    }
    // scene
    let mut sc = req.get("scene").cloned().unwrap_or(json!({"pattern": "checker"}));
    let core0 = psf_core_at(&t, n, m, nn + 2, t.wl).ok();
    if sc.get("period_um").and_then(|v| v.as_f64()).is_none() {
        if let Some(cy) = sc.get("cycles").and_then(|v| v.as_f64()) {
            sc["period_um"] = json!(2.0 * half_w / cy);
        } else if let (Some(pa), Some(c)) = (sc.get("period_airy").and_then(|v| v.as_f64()), core0.as_ref()) {
            sc["period_um"] = json!(pa * 0.61 * c.jp.wl / (c.jp.n_img * c.jp.s_alpha.abs().max(c.jp.s_beta.abs())));
        }
    }
    if sc.get("pattern").and_then(|v| v.as_str()) == Some("image") && sc.get("pixel_um").and_then(|v| v.as_f64()).is_none() {
        let rows = sc.get("data").and_then(|v| v.as_array()).map(|r| r.len()).unwrap_or(1);
        let cols = sc.get("data").and_then(|v| v.as_array()).and_then(|r| r.first()).and_then(|r| r.as_array()).map(|r| r.len()).unwrap_or(1);
        sc["pixel_um"] = json!(2.0 * half_w / rows.max(cols).max(1) as f64);
    }
    let n2 = 2 * npx;
    let mm2 = n2 * n2;
    let pos = |i: usize| (i as f64 + 0.5 - 0.5 * npx as f64) * p;
    // scene coordinates are relative to the scene center; the field mapping uses absolute ones
    let mut scene = vec![0.0; mm2];
    for j in 0..npx {
        for i in 0..npx {
            scene[j * n2 + i] = scene_value(&sc, pos(i), pos(j));
        }
    }
    let (mut sr, mut si) = (scene.clone(), vec![0.0; mm2]);
    fft2(&mut sr, &mut si, n2, -1.0);
    let sf = (sr, si);
    // blending weights of every pixel for every node
    let gcoord = |v: f64, mx: f64, cnt: usize| if cnt == 1 || mx == 0.0 { 0.0 } else { ((v + mx) / (2.0 * mx) * (cnt - 1) as f64).clamp(0.0, (cnt - 1) as f64) };
    let lerp = |gv: f64, cnt: usize| -> (usize, usize, f64) {
        if cnt == 1 {
            return (0, 0, 0.0);
        }
        let i0 = (gv.floor() as usize).min(cnt - 2);
        (i0, i0 + 1, gv - i0 as f64)
    };
    let mut image = vec![0.0; npx * npx];
    let mut reference = vec![0.0; npx * npx];
    let mut nodes = vec![json!(null); nn];
    let mut pitch_max = 0.0f64;
    let sg = |i: usize| if i < m / 2 { i as f64 } else { i as f64 - m as f64 };
    let splat = |ker: &mut Vec<f64>, u: f64, w: f64, v: f64| {
        let (i0, j0) = (u.floor(), w.floor());
        let (fu, fw) = (u - i0, w - j0);
        let wrap = |k: f64| (k as i64).rem_euclid(n2 as i64) as usize;
        let (a0, a1, b0, b1) = (wrap(i0), wrap(i0 + 1.0), wrap(j0), wrap(j0 + 1.0));
        ker[b0 * n2 + a0] += v * (1.0 - fu) * (1.0 - fw);
        ker[b0 * n2 + a1] += v * fu * (1.0 - fw);
        ker[b1 * n2 + a0] += v * (1.0 - fu) * fw;
        ker[b1 * n2 + a1] += v * fu * fw;
    };
    // the PSF cores (one per wavelength and field node) are independent: computed in parallel when worth it
    let pairs: Vec<(usize, usize)> = (0..wls.len()).filter(|&wi| wts[wi] / wsum != 0.0).flat_map(|wi| (0..nn).map(move |k| (wi, k))).collect();
    let mut cores = pt_core::par::map(&pairs, |&(wi, k)| psf_core_at(&t, n, m, k, wls[wi])).into_iter();
    for (wi, &wl) in wls.iter().enumerate() {
        let wl_w = wts[wi] / wsum;
        if wl_w == 0.0 {
            continue;
        }
        let _ = wl;
        for k in 0..nn {
            let core = cores.next().expect("one core per node")?;
            let jp = &core.jp;
            let dp = 2.0 / (n - 1) as f64;
            let lam = jp.wl / 1000.0;
            let dx = lam / (jp.n_img * m as f64 * jp.s_alpha.abs() * dp) * 1000.0;
            let dy = lam / (jp.n_img * m as f64 * jp.s_beta.abs() * dp) * 1000.0;
            if !(dx.is_finite() && dy.is_finite() && dx > 0.0 && dy > 0.0) {
                return Err("the image sampling is undefined (no aperture in image space?)".into());
            }
            pitch_max = pitch_max.max(dx).max(dy);
            let mmk = m * m;
            let norm = mmk as f64 / core.valid;
            let ideal = (dmx * phi(pts[k][0]), dmy * phi(pts[k][1]));
            let shift = ((jp.chief_local.0 - c0.0) * 1000.0 - ideal.0, (jp.chief_local.1 - c0.1) * 1000.0 - ideal.1);
            // nodes whose blending weight is zero everywhere in the scene are skipped below
            let mut ker = vec![0.0; mm2];
            for iv in 0..m {
                for iu in 0..m {
                    let q = iv * m + iu;
                    let mut v = 0.0;
                    for kk in 0..4 {
                        if a[kk] == 0.0 {
                            continue;
                        }
                        for j in 0..4 {
                            if s_in[j] != 0.0 {
                                v += a[kk] * core.mpsf[kk * 4 + j][q] * s_in[j];
                            }
                        }
                    }
                    if v != 0.0 {
                        splat(&mut ker, (shift.0 + sg(iu) * dx) / p, (shift.1 + sg(iv) * dy) / p, v / norm);
                    }
                }
            }
            // reference: ideal pupil of the same shape, at the ideal position
            let half = (n - 1) / 2;
            let (mut pr, mut pi) = (vec![0.0; mmk], vec![0.0; mmk]);
            for pp in &jp.points {
                if pp.jones.is_some() {
                    let iu = (pp.i as isize - half as isize).rem_euclid(m as isize) as usize;
                    let iv = (pp.j as isize - half as isize).rem_euclid(m as isize) as usize;
                    pr[iv * m + iu] = 1.0 / core.valid;
                }
            }
            fft2(&mut pr, &mut pi, m, 1.0);
            let mut rker = vec![0.0; mm2];
            for iv in 0..m {
                for iu in 0..m {
                    let q = iv * m + iu;
                    let v = (pr[q] * pr[q] + pi[q] * pi[q]) / norm * a_s;
                    if v != 0.0 {
                        splat(&mut rker, sg(iu) * dx / p, sg(iv) * dy / p, v);
                    }
                }
            }
            let ci = convolve(&sf, &ker, n2);
            let cr = convolve(&sf, &rker, n2);
            let (ki, kj) = (k % nx, k / nx);
            for j in 0..npx {
                let (j0, j1, tj) = lerp(gcoord(iphi((oy + pos(j)) / dmy), ym, ny), ny);
                let wj = if kj == j0 { 1.0 - tj } else if kj == j1 { tj } else { 0.0 };
                if wj == 0.0 {
                    continue;
                }
                for i in 0..npx {
                    let (i0, i1, ti) = lerp(gcoord(iphi((ox + pos(i)) / dmx), xm, nx), nx);
                    let wi = if ki == i0 { 1.0 - ti } else if ki == i1 { ti } else { 0.0 };
                    let w = wl_w * wi * wj;
                    if w != 0.0 {
                        image[j * npx + i] += w * ci[j * n2 + i];
                        reference[j * npx + i] += w * cr[j * n2 + i];
                    }
                }
            }
            if wi == 0 {
                let chief_um = ((jp.chief_local.0 - c0.0) * 1000.0, (jp.chief_local.1 - c0.1) * 1000.0);
                let (rc, ri) = (chief_um.0.hypot(chief_um.1), ideal.0.hypot(ideal.1));
                let m00: f64 = core.mpsf[0].iter().sum::<f64>() / norm;
                nodes[k] = json!({"field": pts[k], "chief_um": [chief_um.0, chief_um.1], "ideal_um": [ideal.0, ideal.1],
                    "distortion_pct": if ri > 0.0 { json!(100.0 * (rc - ri) / ri) } else { Value::Null }, "strehl": jp.strehl, "transmission": m00});
            }
        }
    }
    let mean = |img: &[f64]| img.iter().sum::<f64>() / (npx * npx) as f64;
    let scene_out: Vec<f64> = (0..npx * npx).map(|q| scene[(q / npx) * n2 + q % npx]).collect();
    Ok(json!({
        "mode": "field", "pixels": npx, "pixel_um": p, "extent_um": 2.0 * half_w, "n": n, "m": m,
        "field_grid": {"nx": nx, "ny": ny, "x_max": xm, "y_max": ym}, "mapping": if tanmap { "f·tan θ" } else { "m·h" }, "scale_um": [dmx, dmy], "center": cen,
        "wavelengths": wls, "wl_weights": wts, "stokes_in": s_in, "analyzer": a, "nodes": nodes,
        "scene": scene_out, "image": image, "reference": reference, "mean": mean(&image), "reference_mean": mean(&reference),
        "psf_pitch_um": pitch_max, "period_um": sc.get("period_um").cloned().unwrap_or(Value::Null),
        "undersampled": pitch_max > p,
    }))
}
