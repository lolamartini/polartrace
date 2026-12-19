//! Zernike fits of the wavefront and Pauli–Zernike fits of the Jones pupil.
//!
//! **Bases.** `fringe`: the 37-term Fringe (University of Arizona) set, not
//! normalised (each term is 1 at the pupil edge along its axis), in the usual
//! order Z1 piston … Z36 (10,0), Z37 (12,0). `standard`: Noll's ordering and
//! normalisation (each term has unit RMS over the unit disc; even j ↔ cos mθ,
//! odd j ↔ sin mθ), any number of terms. θ is measured from +x towards +y in
//! normalised pupil coordinates (the same grid as `jones_pupil`).
//!
//! **Wavefront fit.** OPD (waves) at every transmitted sample, least squares over
//! the samples (normal equations, Gaussian elimination with partial pivoting).
//!
//! **Pauli–Zernike fit** (Chipman, Lam & Young, *Polarized Light and Optical
//! Systems*, §15.6; McGuire & Chipman, Appl. Opt. 33, 5101 (1994)). Each Jones
//! pupil sample is expanded on the Pauli matrices,
//! `J = c₀σ₀ + c₁σ₁ + c₂σ₂ + c₃σ₃`, with σ₀ = I, σ₁ = diag(1, −1),
//! σ₂ = [[0, 1], [1, 0]], σ₃ = [[0, −i], [i, 0]], so `c_k = tr(J σ_k)/2`. With
//! `remove_wavefront` (default) J is first multiplied by exp(−i2π·OPD/λ), leaving
//! the polarization aberration. Each complex map `c_k(p)` is fitted with the same
//! Zernike basis (real and imaginary parts separately). For a diagonal Jones
//! matrix diag(a, b): c₀ = (a + b)/2, c₁ = (a − b)/2; c₂ and c₃ describe ±45°
//! and circular diattenuation/retardance.
use super::*;

/// One Zernike term: radial order n, azimuthal order m ≥ 0, `sin` for the sin mθ
/// member, and the normalisation factor.
#[derive(Clone, Copy)]
pub struct Term {
    pub n: usize,
    pub m: usize,
    pub sin: bool,
    pub norm: f64,
}

const FRINGE: [(usize, usize, bool); 37] = [
    (0, 0, false), (1, 1, false), (1, 1, true), (2, 0, false), (2, 2, false), (2, 2, true), (3, 1, false), (3, 1, true), (4, 0, false),
    (3, 3, false), (3, 3, true), (4, 2, false), (4, 2, true), (5, 1, false), (5, 1, true), (6, 0, false),
    (4, 4, false), (4, 4, true), (5, 3, false), (5, 3, true), (6, 2, false), (6, 2, true), (7, 1, false), (7, 1, true), (8, 0, false),
    (5, 5, false), (5, 5, true), (6, 4, false), (6, 4, true), (7, 3, false), (7, 3, true), (8, 2, false), (8, 2, true), (9, 1, false), (9, 1, true), (10, 0, false),
    (12, 0, false),
];

pub fn basis(kind: &str, terms: usize) -> Result<Vec<Term>, String> {
    match kind {
        "fringe" => {
            if terms == 0 || terms > 37 {
                return Err("the Fringe set has 1 to 37 terms".into());
            }
            Ok(FRINGE[..terms].iter().map(|&(n, m, sin)| Term { n, m, sin, norm: 1.0 }).collect())
        }
        "standard" => {
            if terms == 0 || terms > 231 {
                return Err("the standard (Noll) set is limited to 1 to 231 terms".into());
            }
            let mut out = Vec::new();
            let mut n = 0;
            while out.len() < terms {
                let mut m = n % 2;
                while m <= n {
                    let nf = (n + 1) as f64;
                    if m == 0 {
                        out.push(Term { n, m, sin: false, norm: nf.sqrt() });
                    } else {
                        // the pair takes j and j+1 (1-based); the even j is the cos member
                        let j = out.len() + 1;
                        let norm = (2.0 * nf).sqrt();
                        let first_cos = j % 2 == 0;
                        out.push(Term { n, m, sin: !first_cos, norm });
                        out.push(Term { n, m, sin: first_cos, norm });
                    }
                    m += 2;
                }
                n += 1;
            }
            out.truncate(terms);
            Ok(out)
        }
        _ => Err(format!("unknown Zernike basis '{kind}' (fringe or standard)")),
    }
}

fn fact(k: usize) -> f64 {
    let mut f = 1.0;
    for i in 2..=k {
        f *= i as f64;
    }
    f
}

fn ipow(x: f64, e: usize) -> f64 {
    let mut r = 1.0;
    for _ in 0..e {
        r *= x;
    }
    r
}

pub fn radial(n: usize, m: usize, rho: f64) -> f64 {
    let mut s = 0.0;
    for k in 0..=(n - m) / 2 {
        let c = fact(n - k) / (fact(k) * fact((n + m) / 2 - k) * fact((n - m) / 2 - k));
        let v = c * ipow(rho, n - 2 * k);
        s += if k % 2 == 1 { -v } else { v };
    }
    s
}

pub fn eval(t: &Term, x: f64, y: f64) -> f64 {
    let rho = (x * x + y * y).sqrt();
    let th = y.atan2(x);
    let ang = if t.m == 0 { 1.0 } else if t.sin { (t.m as f64 * th).sin() } else { (t.m as f64 * th).cos() };
    t.norm * radial(t.n, t.m, rho) * ang
}

pub fn term_name(t: &Term) -> String {
    let k = (t.n - t.m) / 2;
    let ord = |i: usize| ["", "secondary ", "tertiary ", "quaternary ", "quinary ", "senary "].get(i).copied().unwrap_or("high-order ");
    let base = match t.m {
        0 => match k {
            0 => return "Piston".into(),
            1 => return "Defocus".into(),
            _ => format!("{}spherical", ord(k - 2)),
        },
        1 => match k {
            0 => return if t.sin { "Tilt y".into() } else { "Tilt x".into() },
            _ => format!("{}coma", ord(k - 1)),
        },
        2 => format!("{}astigmatism", ord(k)),
        3 => format!("{}trefoil", ord(k)),
        4 => format!("{}tetrafoil", ord(k)),
        5 => format!("{}pentafoil", ord(k)),
        6 => format!("{}hexafoil", ord(k)),
        _ => format!("{}{}-foil", ord(k), t.m),
    };
    let mut s = base;
    if let Some(f) = s.get_mut(0..1) {
        f.make_ascii_uppercase();
    }
    let suffix = if t.m == 0 {
        String::new()
    } else if t.m % 2 == 1 {
        if t.sin { " y".into() } else { " x".into() }
    } else if t.sin {
        format!(" {}°", 45.0 / (t.m as f64 / 2.0))
    } else {
        " 0°".into()
    };
    format!("{s}{suffix}")
}

/// Least squares: rows `a` (each of length nz), several right-hand sides.
pub fn lsq(a: &[Vec<f64>], ys: &[Vec<f64>]) -> Result<Vec<Vec<f64>>, String> {
    let nz = a.first().map(|r| r.len()).unwrap_or(0);
    if a.len() < nz {
        return Err(format!("{} pupil samples cannot determine {} Zernike terms; use a finer grid or fewer terms", a.len(), nz));
    }
    let mut g = vec![vec![0.0; nz]; nz];
    for r in a {
        for i in 0..nz {
            for j in 0..nz {
                g[i][j] += r[i] * r[j];
            }
        }
    }
    let mut out = Vec::new();
    for y in ys {
        let mut m = g.clone();
        let mut b = vec![0.0; nz];
        for (r, &v) in a.iter().zip(y) {
            for i in 0..nz {
                b[i] += r[i] * v;
            }
        }
        for c in 0..nz {
            let mut p = c;
            for r in c + 1..nz {
                if m[r][c].abs() > m[p][c].abs() {
                    p = r;
                }
            }
            if m[p][c].abs() < 1e-12 * m[0][0].abs().max(1e-300) {
                return Err("the Zernike fit is singular on this pupil grid; use a finer grid or fewer terms".into());
            }
            m.swap(c, p);
            b.swap(c, p);
            for r in c + 1..nz {
                let f = m[r][c] / m[c][c];
                if f != 0.0 {
                    for k in c..nz {
                        m[r][k] -= f * m[c][k];
                    }
                    b[r] -= f * b[c];
                }
            }
        }
        let mut x = vec![0.0; nz];
        for c in (0..nz).rev() {
            let mut s = b[c];
            for k in c + 1..nz {
                s -= m[c][k] * x[k];
            }
            x[c] = s / m[c][c];
        }
        out.push(x);
    }
    Ok(out)
}

fn rms_resid(a: &[Vec<f64>], y: &[f64], c: &[f64]) -> f64 {
    let mut s = 0.0;
    for (r, &v) in a.iter().zip(y) {
        let f: f64 = r.iter().zip(c).map(|(p, q)| p * q).sum();
        s += (v - f) * (v - f);
    }
    (s / y.len().max(1) as f64).sqrt()
}

pub(crate) fn run_fit(req: &Value) -> Result<Value, String> {
    let mut t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad pupil_fit request: {e}"))?;
    t.batch = crate::batch::mode(req)?;
    let n = req.get("n").and_then(|v| v.as_u64()).unwrap_or(31) as usize;
    let kind = req.get("basis").and_then(|v| v.as_str()).unwrap_or("fringe").to_string();
    let terms = req.get("terms").and_then(|v| v.as_u64()).unwrap_or(37) as usize;
    let remove = req.get("remove_wavefront").and_then(|v| v.as_bool()).unwrap_or(true);
    let zs = basis(&kind, terms)?;
    let jp = psf::jones_pupil(&t, n, req)?;
    let mut a = Vec::new();
    let mut w = Vec::new();
    let mut pa: Vec<Vec<f64>> = vec![Vec::new(); 8];
    for p in &jp.points {
        if let Some(j) = p.jones {
            a.push(zs.iter().map(|z| eval(z, p.px, p.py)).collect::<Vec<f64>>());
            w.push(p.opd_waves);
            let j = if remove { j * C::from_polar(1.0, -2.0 * std::f64::consts::PI * p.opd_waves) } else { j };
            let half = c(0.5, 0.0);
            let i = c(0.0, 1.0);
            let cs = [(j[(0, 0)] + j[(1, 1)]) * half, (j[(0, 0)] - j[(1, 1)]) * half, (j[(0, 1)] + j[(1, 0)]) * half, (j[(0, 1)] - j[(1, 0)]) * half * i];
            for (k, z) in cs.iter().enumerate() {
                pa[2 * k].push(z.re);
                pa[2 * k + 1].push(z.im);
            }
        }
    }
    let mut ys = vec![w.clone()];
    ys.extend(pa.iter().cloned());
    let sol = lsq(&a, &ys)?;
    let wres = rms_resid(&a, &w, &sol[0]);
    let pauli: Vec<Value> = (0..4).map(|k| {
        let (re, im) = (&sol[1 + 2 * k], &sol[2 + 2 * k]);
        let res = (rms_resid(&a, &pa[2 * k], re).powi(2) + rms_resid(&a, &pa[2 * k + 1], im).powi(2)).sqrt();
        let rms = (pa[2 * k].iter().zip(&pa[2 * k + 1]).map(|(x, y)| x * x + y * y).sum::<f64>() / w.len() as f64).sqrt();
        json!({"re": re, "im": im, "rms": rms, "residual_rms": res})
    }).collect();
    Ok(json!({
        "basis": kind, "terms": zs.len(), "n": n, "wl": jp.wl, "samples": w.len(), "remove_wavefront": remove,
        "nm": zs.iter().map(|z| json!([z.n, if z.sin { -(z.m as i64) } else { z.m as i64 }])).collect::<Vec<_>>(),
        "names": zs.iter().map(term_name).collect::<Vec<_>>(),
        "wavefront": {"coef": sol[0], "residual_rms": wres, "rms": jp.rms_waves, "pv": jp.pv_waves, "strehl": jp.strehl},
        "pauli": pauli,
    }))
}
