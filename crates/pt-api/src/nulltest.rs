//! `null_test`: planning an interferometric test of a concave asphere.
//!
//! The surface is tested at its centre of curvature: an interferometer focus F
//! sends a spherical wave to it, and the light retraces its path only where it
//! meets the surface along the normal.
//!
//! 1. **Departure.** F sits at the centre of the best-fit sphere through the
//!    vertex and the edge. Without a null, the double-pass wavefront is
//!    OPD(r) = 2(|P(r) − F| − R_bfs), where P(r) is the surface point. The
//!    command reports its peak-to-valley and its steepest slope (fringes/mm).
//!    An interferometer resolves roughly a quarter of its camera's pixels per
//!    aperture, so fast fringes mean a null is needed.
//! 2. **Computer-generated hologram.** A phase plate at z_C, between F and the
//!    surface, turns the spherical wave into the surface's normals. The normal
//!    from P(r) meets the plate at height h(r). The ray from F reaches the same
//!    point with transverse direction cosine a_r, and must leave along the
//!    normal (b_r). So, in the +1 order, dφ/dh = 2π(b_r − a_r)/λ. φ is
//!    integrated in h and fitted as Σ cᵢ (h/h_max)^{2i}, the `radial` phase
//!    profile (Zemax Binary 2).
//! 3. **Check.** The engine traces the double-pass test (F → plate → surface →
//!    plate → F, +1 order both ways) and fits the returning wavefront. The RMS
//!    that remains is the null's design error.
//!
//! Geometry in the "as tested" frame: light from F travels +z, and the surface
//! is concave towards −z (R < 0). A surface given with R > 0 is mirrored
//! (R, aspheric terms → −R, −terms) so that it is met from its concave side.
use super::*;

const N_SAMPLES: usize = 801;

/// Phase-fit least squares (normal equations, partial pivoting).
fn lsq(a: &[Vec<f64>], b: &[f64], k: usize) -> Option<Vec<f64>> {
    let mut m = vec![vec![0.0; k + 1]; k];
    for (row, y) in a.iter().zip(b) {
        for i in 0..k {
            for j in 0..k {
                m[i][j] += row[i] * row[j];
            }
            m[i][k] += row[i] * y;
        }
    }
    for c in 0..k {
        let mut p = c;
        for r in c + 1..k {
            if m[r][c].abs() > m[p][c].abs() {
                p = r;
            }
        }
        if m[p][c].abs() < 1e-300 {
            return None;
        }
        m.swap(c, p);
        for r in c + 1..k {
            let f = m[r][c] / m[c][c];
            for j in c..=k {
                m[r][j] -= f * m[c][j];
            }
        }
    }
    let mut x = vec![0.0; k];
    for c in (0..k).rev() {
        let mut s = m[c][k];
        for j in c + 1..k {
            s -= m[c][j] * x[j];
        }
        x[c] = s / m[c][c];
    }
    Some(x)
}

/// Coefficients in u of the shifted Legendre polynomials P₀ … P_{n−1}(2u − 1).
fn shifted_legendre(n: usize) -> Vec<Vec<f64>> {
    let mut p: Vec<Vec<f64>> = vec![vec![1.0]];
    if n > 1 {
        p.push(vec![-1.0, 2.0]);
    }
    for k in 1..n.saturating_sub(1) {
        // (k + 1) P_{k+1} = (2k + 1)(2u − 1) P_k − k P_{k−1}
        let mut q = vec![0.0; k + 2];
        for (j, v) in p[k].iter().enumerate() {
            q[j + 1] += (2 * k + 1) as f64 * 2.0 * v;
            q[j] -= (2 * k + 1) as f64 * v;
        }
        for (j, v) in p[k - 1].iter().enumerate() {
            q[j] -= k as f64 * v;
        }
        p.push(q.iter().map(|v| v / (k + 1) as f64).collect());
    }
    p.truncate(n);
    p
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let rows = req["prescription"]["rows"].as_array().ok_or("bad request: missing prescription rows")?;
    let ri = req["row"].as_u64().ok_or("null_test needs `row`: the surface to test")? as usize;
    let row = rows.get(ri).ok_or_else(|| format!("row {} is not in the prescription", ri + 1))?.clone();
    let kind = row["kind"].as_str().unwrap_or("standard");
    if kind != "standard" {
        return Err("null_test plans tests of rotationally symmetric surfaces (conic and even asphere)".into());
    }
    let r0 = row["radius"].as_f64().filter(|r| r.is_finite() && *r != 0.0).ok_or("null_test needs a curved surface (a radius)")?;
    let lam_um = req["wl"].as_f64().unwrap_or(0.6328);
    let lam = lam_um * 1e-3;
    let terms = req["terms"].as_u64().unwrap_or(8).clamp(1, 16) as usize;
    let rmax = req["semi_diameter"].as_f64().or(row["semi_diameter"].as_f64()).filter(|v| *v > 0.0).ok_or("null_test needs the surface's semi_diameter")?;
    // the surface as tested: concave towards −z
    let flip = r0 > 0.0;
    let mut tr = json!({"name": row["name"].as_str().unwrap_or("Surface under test"), "radius": if flip { -r0 } else { r0 }, "conic": row["conic"].as_f64().unwrap_or(0.0),
        "asphere": row["asphere"].as_array().map(|a| a.iter().map(|v| v.as_f64().unwrap_or(0.0) * if flip { -1.0 } else { 1.0 }).collect::<Vec<f64>>()).unwrap_or_default(),
        "thickness": 0.0, "material": {"Constant": {"n": 1.0, "k": 0.0}}, "semi_diameter": rmax, "mirror": true});
    let p1: Prescription = serde_json::from_value(json!({"name": "s", "ambient": {"Constant": {"n": 1.0, "k": 0.0}}, "rows": [tr.clone()]})).map_err(|e| format!("bad surface: {e}"))?;
    let sys = p1.build();
    let surf = &sys.surfaces[0];
    let sag = |r: f64| cad::sag(surf, r, 0.0);
    // sag and slope dz/dr from the surface normal at the hit
    let sag_slope = |r: f64| -> Result<(f64, f64), String> {
        let (_, p, n) = surf.intersect_local(&V3::new(r, 0.0, -1.0e3), &V3::z()).ok_or_else(|| format!("the surface has no sag at r = {r:.3} mm"))?;
        Ok((p.z, if n.z.abs() > 1e-300 { -n.x / n.z } else { 0.0 }))
    };
    let ze = sag(rmax)?;
    if !(ze < 0.0) {
        return Err("null_test needs a concave surface: a convex one is tested through the back or with a Hindle sphere".into());
    }
    let r_bfs = (rmax * rmax + ze * ze) / (2.0 * ze);
    let z_f = req["focus_z"].as_f64().unwrap_or(r_bfs);
    let frac = req["cgh_position"].as_f64().unwrap_or(0.5);
    if !(frac > 0.0 && frac < 1.0) {
        return Err("cgh_position is the plate's place between the focus (0) and the vertex (1), strictly inside".into());
    }
    let z_c = z_f * (1.0 - frac);
    // samples along the radius
    let (mut hs, mut gs, mut opd, mut rs) = (vec![], vec![], vec![], vec![]);
    for k in 0..N_SAMPLES {
        let r = rmax * k as f64 / (N_SAMPLES - 1) as f64;
        let (z, zp) = sag_slope(r)?;
        let nn = (1.0 + zp * zp).sqrt();
        let (nr, nz) = (zp / nn, -1.0 / nn);
        let t = (z_c - z) / nz;
        let h = r + t * nr;
        let (ax, az) = (h, z_c - z_f);
        let ar = ax / (ax * ax + az * az).sqrt();
        let br = -nr;
        hs.push(h);
        gs.push(2.0 * std::f64::consts::PI * (br - ar) / lam);
        opd.push(2.0 * ((r * r + (z - z_f) * (z - z_f)).sqrt() - z_f.abs()) / lam);
        rs.push(r);
    }
    for k in 1..N_SAMPLES {
        if hs[k] <= hs[k - 1] {
            return Err(format!("the surface normals cross before the plate (at r = {:.3} mm): move the plate closer to the surface (cgh_position nearer 1)", rs[k]));
        }
    }
    let hmax = hs[N_SAMPLES - 1];
    // φ(h) by the trapezoid rule, then the fit
    let mut phi = vec![0.0; N_SAMPLES];
    for k in 1..N_SAMPLES {
        phi[k] = phi[k - 1] + 0.5 * (gs[k] + gs[k - 1]) * (hs[k] - hs[k - 1]);
    }
    // fit in the well-conditioned basis u·P_{i−1}(2u − 1) (u = (h/h_max)², shifted Legendre), then expand in u^i
    let leg = shifted_legendre(terms);
    let basis = |u: f64| -> Vec<f64> { leg.iter().map(|c| u * c.iter().rev().fold(0.0, |acc, v| acc * u + v)).collect() };
    let a: Vec<Vec<f64>> = hs.iter().map(|h| basis((h / hmax) * (h / hmax))).collect();
    let d = lsq(&a, &phi, terms).ok_or("the phase fit failed")?;
    let mut coeffs = vec![0.0; terms];
    for (i, c) in leg.iter().enumerate() {
        for (j, v) in c.iter().enumerate() {
            coeffs[j] += d[i] * v;
        }
    }
    let fit_err = a.iter().zip(&phi).map(|(row, y)| (row.iter().zip(&d).map(|(u, v)| u * v).sum::<f64>() - y).abs()).fold(0.0, f64::max) / (2.0 * std::f64::consts::PI);
    let dens = gs.iter().map(|g| g.abs() / (2.0 * std::f64::consts::PI)).fold(0.0, f64::max);
    let mut slope = 0.0f64;
    for k in 1..N_SAMPLES {
        slope = slope.max(((opd[k] - opd[k - 1]) / (rs[k] - rs[k - 1])).abs());
    }
    let (omin, omax) = opd.iter().fold((f64::MAX, f64::MIN), |(lo, hi), v| (lo.min(*v), hi.max(*v)));
    // the double-pass test as a prescription, checked by the engine
    let c1 = json!({"Constant": {"n": 1.0, "k": 0.0}});
    let grating = json!({"model": "ideal", "order": 1, "period_um": 1.0, "phase": {"kind": "radial", "coeffs": coeffs, "norm_radius": hmax, "design_um": lam_um}});
    tr["thickness"] = json!(z_c);
    let test = json!({"name": "Null test (CGH)", "ambient": c1, "stop": 1, "rows": [
        {"name": "CGH (going)", "radius": null, "thickness": -z_c, "material": c1, "semi_diameter": hmax * 1.02, "grating": grating},
        tr,
        {"name": "CGH (returning)", "radius": null, "thickness": z_f - z_c, "material": c1, "semi_diameter": hmax * 1.02, "grating": grating},
        {"name": "Interferometer focus", "radius": null, "thickness": 0.0, "material": c1, "semi_diameter": hmax}]});
    let source = json!({"kind": "point", "position": [0.0, 0.0, z_f - z_c], "radius": hmax});
    let n = req["n"].as_u64().unwrap_or(31).clamp(7, 101) as usize | 1;
    let tq: TraceReq = serde_json::from_value(json!({"prescription": test, "wl": lam_um, "source": source})).map_err(|e| format!("internal: {e}"))?;
    let (rms, pv) = match psf::jones_pupil_at(&tq, n, 0, lam_um, None) {
        Ok(jp) => {
            let v: Vec<f64> = jp.points.iter().filter(|p| p.jones.is_some() && p.opd_waves.is_finite()).map(|p| p.opd_waves).collect();
            if v.len() < 8 {
                return Err("the check trace lost the beam: the plate does not return the light to the focus".into());
            }
            let m = v.iter().sum::<f64>() / v.len() as f64;
            let rms = (v.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / v.len() as f64).sqrt();
            let (lo, hi) = v.iter().fold((f64::MAX, f64::MIN), |(lo, hi), x| (lo.min(*x), hi.max(*x)));
            (rms, hi - lo)
        }
        Err(e) => return Err(format!("the check trace failed: {e}")),
    };
    Ok(json!({
        "wl": lam_um, "row": ri, "mirrored": flip,
        "best_fit_sphere": {"radius": if flip { -r_bfs } else { r_bfs }, "focus_z": z_f},
        "departure": {"pv_waves": omax - omin, "max_slope_waves_per_mm": slope, "pv_um_surface": (omax - omin) * lam_um / 2.0,
            "profile": rs.iter().zip(&opd).step_by(20).map(|(r, o)| json!([r, o])).collect::<Vec<_>>()},
        "cgh": {"z": z_c, "distance_to_vertex": -z_c, "distance_to_focus": z_c - z_f, "semi_diameter": hmax, "coeffs": coeffs, "norm_radius": hmax, "order": 1,
            "max_line_density_per_mm": dens, "min_period_um": if dens > 0.0 { 1000.0 / dens } else { f64::INFINITY }, "fit_error_waves": fit_err},
        "residual": {"rms_waves": rms, "pv_waves": pv, "pupil_samples": n},
        "test_prescription": test, "source": source,
    }))
}
