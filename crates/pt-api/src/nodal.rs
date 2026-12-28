//! `nodal_aberrations`: full-field aberration display and nodal aberration
//! theory (Shack & Thompson; K. P. Thompson, JOSA A 22, 1389 (2005)).
//!
//! At each point of a field grid the real-ray wavefront (the Jones pupil's OPD,
//! waves) is fitted with Fringe Zernike terms Z1–Z9 by least squares over the
//! unit pupil. With H = (Hx + iHy)/h_max the normalized complex field, the
//! third-order field dependence of a system with tilted or decentered parts is
//!
//! * coma `C = Z7 + iZ8 = d₀ + d₁H`: zero at one node H = −d₀/d₁;
//! * astigmatism `A = Z5 + iZ6 = c₀ + c₁H + c₂H²`: zero at two nodes, the roots;
//! * focus `Z4 = e₀ + e_x Hx + e_y Hy + e₂|H|²`: a curved image surface whose
//!   center sits at −(e_x + ie_y)/(2e₂) (a tilted, displaced Petzval surface).
//!
//! A rotationally symmetric system has c₀ = c₁ = d₀ = 0 (all nodes on axis),
//! c₂ = −W222/2 and d₁ = −W131/3 (OPD here is ray path minus reference, the opposite sign
//! to W), to third order. Fit at best focus: a reference sphere far from focus adds
//! a coma-like term. The fits are linear least squares, solved by
//! Gaussian elimination with partial pivoting in the same order as
//! web/engine.js, so the engines agree to rounding.
use super::*;

/// Fringe Zernike Z1–Z9 at (x, y) on the unit pupil.
fn fringe9(x: f64, y: f64) -> [f64; 9] {
    let r2 = x * x + y * y;
    [1.0, x, y, 2.0 * r2 - 1.0, x * x - y * y, 2.0 * x * y, (3.0 * r2 - 2.0) * x, (3.0 * r2 - 2.0) * y, 6.0 * r2 * r2 - 6.0 * r2 + 1.0]
}

/// Least squares: rows `a` (each of length k) and right-hand side `b`, normal
/// equations solved by Gaussian elimination with partial pivoting.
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

/// Direction of (x, y) in degrees. A component below 1e-8 of the length, or below 1e-9
/// waves, counts as +0, so rounding noise cannot flip the angle between +180° and −180°
/// (and a vanishing term reads 0°).
fn angle(x: f64, y: f64) -> f64 {
    let m = x.hypot(y);
    let snap = |v: f64| if v.abs() <= (1e-8 * m).max(1e-9) { 0.0 } else { v };
    snap(y).atan2(snap(x)).to_degrees()
}

fn cdiv(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    let d = b.0 * b.0 + b.1 * b.1;
    ((a.0 * b.0 + a.1 * b.1) / d, (a.1 * b.0 - a.0 * b.1) / d)
}
fn cmul2(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0)
}
/// Principal square root.
fn csqrt(z: (f64, f64)) -> (f64, f64) {
    let r = z.0.hypot(z.1);
    let re = ((r + z.0) / 2.0).max(0.0).sqrt();
    let im = ((r - z.0) / 2.0).max(0.0).sqrt();
    (re, if z.1 < 0.0 { -im } else { im })
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let batch_mode = crate::batch::mode(req)?;
    let n = req.get("n").and_then(|v| v.as_u64()).unwrap_or(15).clamp(5, 41) as usize;
    let mut r2 = req.clone();
    let t0: TraceReq = serde_json::from_value(r2.clone()).map_err(|e| format!("bad nodal_aberrations request: {e}"))?;
    if t0.kind() != "collimated" {
        return Err("nodal_aberrations needs a collimated beam (fields in degrees)".into());
    }
    let fmax = t0.launches()?.iter().map(|(_, l)| l[0].as_f64().unwrap_or(0.0).abs().max(l[1].as_f64().unwrap_or(0.0).abs())).fold(0.0, f64::max);
    let g = req.get("grid").cloned().unwrap_or(json!({}));
    let gi = |k: &str| g.get(k).and_then(|v| v.as_f64()).unwrap_or(5.0).trunc().clamp(3.0, 21.0) as usize;
    let (nx, ny) = (gi("nx"), gi("ny"));
    let xm = g.get("x_max").and_then(|v| v.as_f64()).unwrap_or(if fmax > 0.0 { fmax } else { 1.0 });
    let ym = g.get("y_max").and_then(|v| v.as_f64()).unwrap_or(xm);
    let hmax = xm.abs().max(ym.abs());
    if !(hmax > 0.0) {
        return Err("nodal_aberrations needs a field grid with x_max or y_max > 0".into());
    }
    let ax = |k: usize, m: usize, mx: f64| -mx + 2.0 * mx * k as f64 / (m - 1) as f64;
    let pts: Vec<[f64; 2]> = (0..ny).flat_map(|j| (0..nx).map(move |i| [ax(i, nx, xm), ax(j, ny, ym)])).collect();
    if r2.get("source").is_none_or(|s| s.is_null()) {
        r2["source"] = json!({});
    }
    r2["source"]["fields"] = json!(pts);
    let mut t: TraceReq = serde_json::from_value(r2).map_err(|e| format!("bad nodal_aberrations request: {e}"))?;
    t.batch = batch_mode;
    let fits: Vec<Option<([f64; 9], f64)>> = pt_core::par::map_range(pts.len(), |fi| {
        let jp = psf::jones_pupil_at(&t, n, fi, t.wl, None).ok()?;
        let (mut a, mut b) = (vec![], vec![]);
        for p in &jp.points {
            if p.jones.is_some() && p.opd_waves.is_finite() && p.px * p.px + p.py * p.py <= 1.0 + 1e-12 {
                a.push(fringe9(p.px, p.py).to_vec());
                b.push(p.opd_waves);
            }
        }
        if a.len() < 12 {
            return None;
        }
        let z = lsq(&a, &b, 9)?;
        let mut rr = 0.0;
        for (row, y) in a.iter().zip(&b) {
            let f: f64 = row.iter().zip(&z).map(|(u, v)| u * v).sum();
            rr += (y - f) * (y - f);
        }
        Some((std::array::from_fn(|i| z[i]), (rr / a.len() as f64).sqrt()))
    });
    // field-dependence fits
    let (mut ra, mut ba, mut rc, mut bc, mut rf, mut bf) = (vec![], vec![], vec![], vec![], vec![], vec![]);
    let mut fields = vec![];
    for (p, f) in pts.iter().zip(&fits) {
        let (hx, hy) = (p[0] / hmax, p[1] / hmax);
        match f {
            Some((z, res)) => {
                let h2 = (hx * hx - hy * hy, 2.0 * hx * hy);
                // A = c0 + c1 H + c2 H², unknowns (c0r, c0i, c1r, c1i, c2r, c2i)
                ra.push(vec![1.0, 0.0, hx, -hy, h2.0, -h2.1]);
                ba.push(z[4]);
                ra.push(vec![0.0, 1.0, hy, hx, h2.1, h2.0]);
                ba.push(z[5]);
                rc.push(vec![1.0, 0.0, hx, -hy]);
                bc.push(z[6]);
                rc.push(vec![0.0, 1.0, hy, hx]);
                bc.push(z[7]);
                rf.push(vec![1.0, hx, hy, hx * hx + hy * hy]);
                bf.push(z[3]);
                fields.push(json!({"field": p, "zernike_waves": z.to_vec(), "residual_rms_waves": res,
                    "astigmatism_waves": z[4].hypot(z[5]), "astigmatism_angle_deg": 0.5 * angle(z[4], z[5]),
                    "coma_waves": z[6].hypot(z[7]), "coma_angle_deg": angle(z[6], z[7])}));
            }
            None => fields.push(json!({"field": p, "error": "no wavefront at this field"})),
        }
    }
    let ca = lsq(&ra, &ba, 6).ok_or("astigmatism fit failed (too few fields)")?;
    let cc = lsq(&rc, &bc, 4).ok_or("coma fit failed (too few fields)")?;
    let cf = lsq(&rf, &bf, 4).ok_or("focus fit failed (too few fields)")?;
    let rms = |rows: &[Vec<f64>], b: &[f64], c: &[f64]| -> f64 {
        let s: f64 = rows.iter().zip(b).map(|(r, y)| { let f: f64 = r.iter().zip(c).map(|(u, v)| u * v).sum(); (y - f) * (y - f) }).sum();
        (s / rows.len().max(1) as f64).sqrt()
    };
    let (c0, c1, c2) = ((ca[0], ca[1]), (ca[2], ca[3]), (ca[4], ca[5]));
    let (d0, d1) = ((cc[0], cc[1]), (cc[2], cc[3]));
    let deg = |z: (f64, f64)| json!([z.0 * hmax, z.1 * hmax]);
    let coma_node = if d1.0.hypot(d1.1) > 1e-12 { let h = cdiv((-d0.0, -d0.1), d1); deg(h) } else { Value::Null };
    let astig_nodes = if c2.0.hypot(c2.1) > 1e-12 {
        let disc = csqrt((cmul2(c1, c1).0 - 4.0 * cmul2(c2, c0).0, cmul2(c1, c1).1 - 4.0 * cmul2(c2, c0).1));
        let two = (2.0 * c2.0, 2.0 * c2.1);
        json!([deg(cdiv((-c1.0 + disc.0, -c1.1 + disc.1), two)), deg(cdiv((-c1.0 - disc.0, -c1.1 - disc.1), two))])
    } else {
        Value::Null
    };
    let focus_centre = if cf[3].abs() > 1e-12 { json!([-cf[1] / (2.0 * cf[3]) * hmax, -cf[2] / (2.0 * cf[3]) * hmax]) } else { Value::Null };
    Ok(json!({
        "wl": t.wl, "n": n, "h_max_deg": hmax, "grid": {"nx": nx, "ny": ny, "x_max": xm, "y_max": ym},
        "fields": fields,
        "astigmatism": {"c0": [c0.0, c0.1], "c1": [c1.0, c1.1], "c2": [c2.0, c2.1], "nodes_deg": astig_nodes, "fit_rms_waves": rms(&ra, &ba, &ca)},
        "coma": {"d0": [d0.0, d0.1], "d1": [d1.0, d1.1], "node_deg": coma_node, "fit_rms_waves": rms(&rc, &bc, &cc)},
        "focus": {"e0": cf[0], "tilt": [cf[1], cf[2]], "curvature": cf[3], "centre_deg": focus_centre, "fit_rms_waves": rms(&rf, &bf, &cf)},
    }))
}
