//! Huygens point spread function: every pupil ray's plane wave, summed at every point of an image plane.
//!
//! The pupil is that of `jones_pupil`: `n × n` samples, each ray with its end point `r`, direction `k`,
//! optical path `W` and Jones matrix `J` (with the flux). Its wave at an image point `x` is
//!
//! `E(x) = [x̂′ₒ ŷ′ₒ]·J·e·exp(i·2π/λ·[W − W_chief + n′·k·(x − r)])`,
//!
//! a vector in space, so the waves of a steep cone add as vectors (the longitudinal part included). No
//! reference sphere, no fitted pupil scale and no Fourier transform: the image plane may be tilted (it is the
//! tangent plane of the image surface's vertex, shifted by `defocus`), and its points may be anywhere. Samples
//! weigh alike, as in `psf_matrix`. Unpolarized light is the mean of two orthogonal states.
//!
//! The intensity is relative to the peak the same amplitudes would give if all the waves arrived in phase and
//! parallel. The samples' grid repeats the pattern at a distance `λ/(n′·Δα)` (`replica_mm`), Δα being the change of
//! direction cosine from one sample to the next: points must stay well inside half of it.

use super::*;

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad huygens_psf request: {e}"))?;
    t.batch = crate::batch::mode(req)?;
    let int = |k: &str, d: u64| req.get(k).and_then(|v| v.as_u64()).unwrap_or(d) as usize;
    let num = |k: &str| req.get(k).and_then(|v| v.as_f64());
    let n = int("n", 65);
    let nx = int("nx", 65);
    let ny = int("ny", nx as u64);
    if nx < 1 || ny < 1 || nx > 1024 || ny > 1024 {
        return Err("the image grid needs 1 to 1024 points a side".into());
    }
    if (n * n) as f64 * (nx * ny) as f64 > 4e9 {
        return Err("too many pupil samples times image points (at most 4e9): lower n, nx or ny".into());
    }
    let jp = psf::jones_pupil(&t, n, req)?;
    if jp.n_components > 0 {
        return Err("a Huygens PSF adds coherent waves: for a depolarizing surface use psf_matrix".into());
    }
    let sys = t.prescription.build();
    let ls = sys.image().ok_or("empty system")?;
    let (ex, ey, ez) = (ls.rotation * V3::x(), ls.rotation * V3::y(), ls.rotation * V3::z());
    let lam = jp.wl / 1000.0;
    let kn = 2.0 * std::f64::consts::PI / lam;
    // the center: where the chief ray lands, or the asked point of the image surface's x, y
    let chief = jp.chief_local;
    let center = match req.get("center").and_then(|v| v.as_array()) {
        Some(a) if a.len() == 2 && a.iter().all(|v| v.is_number()) => (a[0].as_f64().unwrap(), a[1].as_f64().unwrap()),
        _ => chief,
    };
    let defocus = num("defocus").unwrap_or(0.0);
    let zc = (ls.rotation.transpose() * (jp.chief_end.0 - ls.origin)).z;
    let origin = ls.origin + ex * center.0 + ey * center.1 + ez * (zc + defocus);
    // the pattern's scale: λ/(2 NA) is 0.82 of the Airy radius
    let na = jp.n_img * jp.s_alpha.abs().max(jp.s_beta.abs());
    if na.is_nan() || na <= 0.0 {
        return Err("the rays arrive parallel: there is no image point".into());
    }
    let half = num("half_width").unwrap_or(4.0 * lam / na);
    if half.is_nan() || half <= 0.0 {
        return Err("half_width must be positive (mm)".into());
    }
    let dx = if nx > 1 { 2.0 * half / (nx - 1) as f64 } else { 0.0 };
    let at = |i: usize, n: usize| (i as f64 - (n - 1) as f64 / 2.0) * dx;
    let states: Vec<(C, C)> = match input_state(req) {
        Some((a, b)) => {
            let m = (a.norm_sqr() + b.norm_sqr()).sqrt();
            vec![(a / m, b / m)]
        }
        None => vec![(c(1.0, 0.0), c(0.0, 0.0)), (c(0.0, 0.0), c(1.0, 0.0))],
    };
    // each sample: its field vectors at the grid's center (one per input state), and its phase steps along x and y
    struct Wave {
        e: Vec<[C; 3]>,
        gx: f64,
        gy: f64,
    }
    let mut waves = Vec::new();
    let mut amp = vec![0.0f64; states.len()];
    for p in &jp.points {
        let (Some(j), Some((r, k, opl))) = (p.jones, p.end) else { continue };
        // (jones carries the phase to the reference sphere: out with it)
        let ph = kn * ((opl - jp.chief_end.2) + jp.n_img * k.dot(&(origin - r))) - 2.0 * std::f64::consts::PI * p.opd_waves;
        let ph = C::from_polar(1.0, ph);
        let (xo, yo) = transverse_basis(&k);
        let e = states
            .iter()
            .enumerate()
            .map(|(s, st)| {
                let a = (j[(0, 0)] * st.0 + j[(0, 1)] * st.1) * ph;
                let b = (j[(1, 0)] * st.0 + j[(1, 1)] * st.1) * ph;
                amp[s] += (a.norm_sqr() + b.norm_sqr()).sqrt();
                std::array::from_fn(|i| a * xo[i] + b * yo[i])
            })
            .collect();
        waves.push(Wave { e, gx: kn * jp.n_img * k.dot(&ex), gy: kn * jp.n_img * k.dot(&ey) });
    }
    let ideal: f64 = amp.iter().map(|a| a * a).sum();
    let rows: Vec<Vec<f64>> = pt_core::par::map_range(ny, |iy| {
        let y = at(iy, ny);
        let mut f = vec![[c(0.0, 0.0); 3]; nx * states.len()];
        for w in &waves {
            let qy = C::from_polar(1.0, w.gy * y);
            let e: Vec<[C; 3]> = w.e.iter().map(|v| v.map(|z| z * qy)).collect();
            for ix in 0..nx {
                let q = C::from_polar(1.0, w.gx * at(ix, nx));
                for (s, v) in e.iter().enumerate() {
                    let o = &mut f[ix * states.len() + s];
                    for i in 0..3 {
                        o[i] += v[i] * q;
                    }
                }
            }
        }
        f.chunks(states.len()).map(|p| p.iter().flatten().map(|z| z.norm_sqr()).sum::<f64>() / ideal).collect()
    });
    let (mut peak, mut peak_at) = (-1.0, (0, 0));
    let (mut sum, mut mx, mut my) = (0.0, 0.0, 0.0);
    for (iy, row) in rows.iter().enumerate() {
        for (ix, &v) in row.iter().enumerate() {
            if v > peak {
                (peak, peak_at) = (v, (ix, iy));
            }
            sum += v;
            mx += v * at(ix, nx);
            my += v * at(iy, ny);
        }
    }
    let step = |s: f64| lam / (jp.n_img * s.abs() * 2.0 / (n - 1) as f64);
    let replica = step(jp.s_alpha.abs().max(jp.s_beta.abs()));
    let mut warnings: Vec<String> = Vec::new();
    let reach = half.max(at(ny - 1, ny).abs());
    if reach > 0.5 * replica {
        warnings.push(format!("the image grid reaches {reach:.4} mm from its center, past half the distance ({replica:.4} mm) at which the pupil samples repeat the pattern: raise n or lower half_width"));
    }
    Ok(json!({
        "n": n, "nx": nx, "ny": ny, "wl": jp.wl, "rays": waves.len(), "center": [center.0, center.1], "defocus": defocus, "step": dx,
        "half_width": half, "psf": rows, "peak": peak, "peak_at": [center.0 + at(peak_at.0, nx), center.1 + at(peak_at.1, ny)],
        "centroid": [center.0 + mx / sum, center.1 + my / sum], "chief": [chief.0, chief.1], "replica_mm": replica, "warnings": warnings,
    }))
}

/// A paraboloid mirror's image of a star, against the Airy pattern and its defocus.
pub(crate) fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Huygens PSF (plane waves summed on the image plane)";
    let mirror = RowSpec { conic: -1.0, mirror: true, ..RowSpec::simple(Some(-400.0), -200.0, Material::constant(1.5), Some(30.0)) };
    let p = Prescription { name: "f/10 paraboloid".into(), ambient: Material::constant(1.0), rows: vec![mirror, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], stop: None, thermal: None };
    // f/10: N = 200/20; v = π r/(λN)
    let (lam, f) = (0.00055, 200.0);
    let ask = |extra: Value| {
        let mut r = json!({"cmd": "huygens_psf", "prescription": p, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": 151});
        r.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        run(&r).expect("huygens_psf")
    };
    let mid = |r: Value| r["psf"][0][0].as_f64().unwrap();
    let at = |v: f64| mid(ask(json!({"nx": 1, "center": [v * lam * f / 20.0 / std::f64::consts::PI, 0.0]})));
    rep.add("HUY-1", g, "f/10 paraboloid, star on axis: intensity at v = πr/(λN) = 2.0, relative to the peak", "Airy pattern [2J₁(v)/v]² (Born & Wolf, Principles of Optics, §8.5.2)", "", (2.0 * analyses::bessel_j1(2.0) / 2.0).powi(2), at(2.0) / at(0.0), 3e-3, "Square grid of 151 × 151 pupil samples: its edge sets the residual.");
    rep.add("HUY-2", g, "Same: intensity at the first dark ring, v = 3.8317", "0 (Born & Wolf §8.5.2)", "", 0.0, at(3.831706) / at(0.0), 1e-4, "");
    // half a wave of defocus: dz·(a/f)²/2 = λ/2
    let dz = lam * (f / 10.0f64).powi(2);
    rep.add("HUY-3", g, "Same mirror, image plane moved by half a wave of defocus (220 µm): intensity on axis", "[sin(πW/λ)/(πW/λ)]² = 4/π² at W = λ/2 (Born & Wolf §8.8.2)", "", 4.0 / std::f64::consts::PI.powi(2), mid(ask(json!({"nx": 1, "defocus": dz}))) / at(0.0), 3e-3, "The next order in the f/10 cone's angle is below 1e-3.");
}
