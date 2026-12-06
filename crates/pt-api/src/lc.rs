//! `lc_cell`: liquid-crystal cells — director profile against voltage, and
//! the cell's optics between polarizers (V–T curve, colour, viewing angle).
//!
//! **Director.** n = (cos θ cos φ, cos θ sin φ, sin θ), θ the tilt from the
//! substrates, φ the azimuth, both functions of the depth z ∈ [0, d] only,
//! anchored strongly at the substrates (pretilt and rubbing; the top azimuth
//! is the bottom's plus the twist). The Oseen–Frank free energy per area,
//! with a vertical field at constant voltage V (D_z uniform, ε_zz = ε⊥ +
//! Δε sin²θ),
//!
//! F = ∫ ½(K₁₁cos²θ + K₃₃sin²θ)θ′² + ½cos²θ(K₂₂cos²θ + K₃₃sin²θ)φ′²
//!       − K₂₂q₀cos²θ φ′ dz − ½ε₀V² / ∫dz/ε_zz,
//!
//! q₀ = 2π/p (chiral pitch, `d_over_p`), is discretised on `layers` equal
//! intervals (midpoint rule) and minimised by Newton steps with a banded
//! Hessian (finite differences of the analytic gradient; the electric term's
//! dense rank-one part is left to the line search), Levenberg damping and a
//! backtracking line search on F. Voltages are solved in increasing order,
//! each from the last profile; a small sin(πz/d) tilt seeds the first
//! non-zero voltage so a symmetric cell can leave the unstable branch. The
//! Fréedericksz thresholds π√(K/(ε₀|Δε|)) (K = K₁₁ splay, K₃₃ bend, K₁₁ +
//! (K₃₃ − 2K₂₂)(Φ/π)² twisted) are reported for reference.
//!
//! **Optics** (extended Jones method, Lien 1990): each interval is a uniform
//! uniaxial slice, optic axis along the director. For the direction
//! (α, β) = sin θ_air (cos φ, sin φ) the ordinary wave has q = √(n_o² − α² − β²)
//! and E ∝ k × c; the extraordinary wave the forward root of k·ε·k = n_e²n_o²,
//! (n_o² + Δc_z²)q² + 2Δc_z s q + n_o²(α² + β²) + Δs² − n_e²n_o² = 0 (Δ =
//! n_e² − n_o², s = c_xα + c_yβ), and E = ε⁻¹D, D ∝ k(k·c) − c|k|². With B
//! the tangential (E_x, E_y) of the two modes, a slice of thickness h is
//! B diag(e^{ik₀q_oh}, e^{ik₀q_eh}) B⁻¹ and the cell the product. The
//! polarizers are ideal O-type sheets in glass of index n_g (transmitted E
//! ⟂ to k and to the absorption axis); reflections are neglected.
//! T is relative to two parallel ideal polarizers; Y and chromaticity use
//! CIE 1931 and D65 over 380–780 nm.
use super::*;
use crate::colour::{grid, illuminant, xyz_object};

const D2R: f64 = std::f64::consts::PI / 180.0;
const EPS0_PN: f64 = 8.854187817; // ε₀ in pN / V²

#[derive(Clone)]
pub(crate) struct Cell {
    d_um: f64,
    twist: f64, // rad
    pre_b: f64,
    pre_t: f64,
    rub: f64,
    q0d: f64, // q₀·d (dimensionless)
    ne: Vec<f64>, // Cauchy A, B (µm²), C (µm⁴)
    no: Vec<f64>,
    k11: f64,
    k22: f64,
    k33: f64,
    e_par: f64,
    e_perp: f64,
    ng: f64,
}

fn cauchy(c: &[f64], wl: f64) -> f64 {
    let mut n = c[0];
    if c.len() > 1 {
        n += c[1] / (wl * wl);
    }
    if c.len() > 2 {
        n += c[2] / (wl * wl * wl * wl);
    }
    n
}

fn index_of(v: &Value, def: f64) -> Result<Vec<f64>, String> {
    if v.is_null() {
        return Ok(vec![def]);
    }
    if let Some(x) = v.as_f64() {
        return Ok(vec![x]);
    }
    let a = v.as_array().ok_or("an index is a number or Cauchy coefficients [A, B (µm²), C (µm⁴)]")?;
    let o: Vec<f64> = a.iter().map(|x| x.as_f64().ok_or("Cauchy coefficients are numbers")).collect::<Result<_, _>>()?;
    if o.is_empty() || o.len() > 3 {
        return Err("Cauchy coefficients are [A], [A, B] or [A, B, C]".into());
    }
    Ok(o)
}

/// Defaults of a preset: (twist°, pretilt°, rubbing°, d/p, ne, no, K11, K22, K33, ε∥, ε⊥, d µm, polarizer°, analyzer°)
fn preset(name: &str) -> Result<[f64; 14], String> {
    Ok(match name {
        "TN" => [90.0, 2.0, 0.0, 0.0, 1.58, 1.48, 11.0, 6.5, 17.0, 13.4, 3.8, 5.0, 0.0, 90.0],
        "STN" => [240.0, 5.0, 0.0, 0.5, 1.63, 1.49, 11.0, 6.5, 17.0, 13.4, 3.8, 6.0, 45.0, 135.0],
        "ECB" => [0.0, 2.0, 45.0, 0.0, 1.58, 1.48, 11.0, 6.5, 17.0, 13.4, 3.8, 3.0, 0.0, 90.0],
        "VA" => [0.0, 88.0, 45.0, 0.0, 1.58, 1.48, 13.0, 7.0, 15.0, 3.6, 7.4, 3.5, 0.0, 90.0],
        o => return Err(format!("unknown preset '{o}' (TN, STN, ECB, VA)")),
    })
}

pub(crate) fn parse_cell(req: &Value) -> Result<(Cell, f64, f64), String> {
    let pr = preset(req["preset"].as_str().unwrap_or("TN"))?;
    let c = &req["cell"];
    let g = |k: &str, d: f64| c[k].as_f64().unwrap_or(d);
    let pre = g("pretilt_deg", pr[1]);
    let cell = Cell {
        d_um: g("thickness_um", pr[11]),
        twist: g("twist_deg", pr[0]) * D2R,
        pre_b: pre * D2R,
        pre_t: g("pretilt_top_deg", pre) * D2R,
        rub: g("rubbing_deg", pr[2]) * D2R,
        q0d: 2.0 * std::f64::consts::PI * g("d_over_p", pr[3]),
        ne: index_of(&c["ne"], pr[4])?,
        no: index_of(&c["no"], pr[5])?,
        k11: g("k11", pr[6]),
        k22: g("k22", pr[7]),
        k33: g("k33", pr[8]),
        e_par: g("eps_par", pr[9]),
        e_perp: g("eps_perp", pr[10]),
        ng: g("glass_index", 1.5),
    };
    if !(cell.d_um > 0.0) || !(cell.k11 > 0.0 && cell.k22 > 0.0 && cell.k33 > 0.0) || !(cell.e_perp > 0.0 && cell.e_par > 0.0) {
        return Err("cell thickness, elastic constants and permittivities must be positive".into());
    }
    if cell.pre_b.abs() > 90.0 * D2R + 1e-9 || cell.pre_t.abs() > 90.0 * D2R + 1e-9 {
        return Err("pretilt is between −90° and 90°".into());
    }
    let pol = req["polarizer_deg"].as_f64().unwrap_or(pr[12]);
    let ana = req["analyzer_deg"].as_f64().unwrap_or(pr[13]);
    Ok((cell, pol, ana))
}

// ───────── elastic problem ─────────

struct Energy<'a> {
    c: &'a Cell,
    n: usize,
    v2: f64, // ε₀V² (pN)
}

impl Energy<'_> {
    fn a(&self, t: f64) -> f64 {
        let (s, c) = t.sin_cos();
        self.c.k11 * c * c + self.c.k33 * s * s
    }
    fn da(&self, t: f64) -> f64 {
        (self.c.k33 - self.c.k11) * (2.0 * t).sin()
    }
    fn b(&self, t: f64) -> f64 {
        let (s, c) = t.sin_cos();
        let (cc, ss) = (c * c, s * s);
        cc * (self.c.k22 * cc + self.c.k33 * ss)
    }
    fn db(&self, t: f64) -> f64 {
        let (s, c) = t.sin_cos();
        let (cc, ss) = (c * c, s * s);
        (2.0 * t).sin() * (-2.0 * self.c.k22 * cc + self.c.k33 * (cc - ss))
    }
    fn ezz(&self, t: f64) -> f64 {
        let s = t.sin();
        self.c.e_perp + (self.c.e_par - self.c.e_perp) * s * s
    }
    fn dezz(&self, t: f64) -> f64 {
        (self.c.e_par - self.c.e_perp) * (2.0 * t).sin()
    }
    /// Full angle arrays (boundaries included) from the interior unknowns [θ₁, φ₁, θ₂, φ₂, …].
    fn full(&self, x: &[f64]) -> (Vec<f64>, Vec<f64>) {
        let n = self.n;
        let mut th = vec![0.0; n + 1];
        let mut ph = vec![0.0; n + 1];
        th[0] = self.c.pre_b;
        th[n] = self.c.pre_t;
        ph[0] = self.c.rub;
        ph[n] = self.c.rub + self.c.twist;
        for j in 1..n {
            th[j] = x[2 * (j - 1)];
            ph[j] = x[2 * (j - 1) + 1];
        }
        (th, ph)
    }
    fn energy(&self, x: &[f64]) -> f64 {
        let (th, ph) = self.full(x);
        let h = 1.0 / self.n as f64;
        let (mut f, mut ii) = (0.0, 0.0);
        for k in 0..self.n {
            let m = 0.5 * (th[k] + th[k + 1]);
            let dt = (th[k + 1] - th[k]) / h;
            let dp = (ph[k + 1] - ph[k]) / h;
            let cm = m.cos();
            f += h * (0.5 * self.a(m) * dt * dt + 0.5 * self.b(m) * dp * dp - self.c.k22 * self.c.q0d * cm * cm * dp);
            ii += h / self.ezz(m);
        }
        f - 0.5 * self.v2 / ii
    }
    fn grad(&self, x: &[f64]) -> Vec<f64> {
        let (th, ph) = self.full(x);
        let n = self.n;
        let h = 1.0 / n as f64;
        let mut ii = 0.0;
        for k in 0..n {
            ii += h / self.ezz(0.5 * (th[k] + th[k + 1]));
        }
        let ef = 0.5 * self.v2 / (ii * ii);
        let mut g = vec![0.0; 2 * (n - 1)];
        for k in 0..n {
            let m = 0.5 * (th[k] + th[k + 1]);
            let dt = (th[k + 1] - th[k]) / h;
            let dp = (ph[k + 1] - ph[k]) / h;
            let (a, b) = (self.a(m), self.b(m));
            let q = self.c.k22 * self.c.q0d;
            // ∂/∂m of the interval's terms (each node carries half)
            let dm = h * (0.5 * self.da(m) * dt * dt + 0.5 * self.db(m) * dp * dp + q * (2.0 * m).sin() * dp) + ef * h * (-self.dezz(m) / (self.ezz(m) * self.ezz(m)));
            let cm = m.cos();
            let gt = a * dt; // ∂/∂(dθ) · h · (1/h)
            let gp = b * dp - q * cm * cm;
            for (node, sgn) in [(k, -1.0), (k + 1, 1.0)] {
                if node >= 1 && node < n {
                    let i = 2 * (node - 1);
                    g[i] += 0.5 * dm + sgn * gt;
                    g[i + 1] += sgn * gp;
                }
            }
        }
        g
    }
}

/// Solve a symmetric banded system (half-bandwidth w) by Cholesky; None if not positive definite.
fn band_solve(a: &[Vec<f64>], w: usize, b: &[f64]) -> Option<Vec<f64>> {
    let n = b.len();
    // a[i][j - i + w] holds A[i][j] for |i − j| ≤ w (full band stored)
    let mut l = vec![vec![0.0; w + 1]; n]; // l[i][j - i + w], j ≤ i
    for i in 0..n {
        for j in i.saturating_sub(w)..=i {
            let mut s = a[i][j + w - i];
            for k in i.saturating_sub(w).max(j.saturating_sub(w))..j {
                s -= l[i][k + w - i] * l[j][k + w - j];
            }
            if i == j {
                if !(s > 0.0) {
                    return None;
                }
                l[i][w] = s.sqrt();
            } else {
                l[i][j + w - i] = s / l[j][w];
            }
        }
    }
    let mut y = vec![0.0; n];
    for i in 0..n {
        let mut s = b[i];
        for k in i.saturating_sub(w)..i {
            s -= l[i][k + w - i] * y[k];
        }
        y[i] = s / l[i][w];
    }
    let mut x = vec![0.0; n];
    for i in (0..n).rev() {
        let mut s = y[i];
        for k in i + 1..(i + w + 1).min(n) {
            s -= l[k][i + w - k] * x[k];
        }
        x[i] = s / l[i][w];
    }
    Some(x)
}

/// Minimise the free energy from `x0`; returns the unknowns and the Newton steps taken.
fn relax(e: &Energy, x0: Vec<f64>) -> (Vec<f64>, usize) {
    let m = x0.len();
    if m == 0 {
        return (x0, 0);
    }
    let w = 3usize; // interleaved θ, φ: neighbours up to 3 apart
    let mut x = x0;
    let mut f = e.energy(&x);
    let mut lam = 1e-6;
    let mut steps = 0;
    for _ in 0..200 {
        let g = e.grad(&x);
        let gn = g.iter().fold(0.0f64, |a, v| a.max(v.abs()));
        if gn < 1e-11 {
            break;
        }
        // banded Hessian by coloured finite differences of the gradient
        let hstep = 1e-6;
        let mut hb = vec![vec![0.0; 2 * w + 1]; m];
        for col in 0..(2 * w + 1) {
            let mut xp = x.clone();
            let mut j = col;
            while j < m {
                xp[j] += hstep;
                j += 2 * w + 1;
            }
            let gp = e.grad(&xp);
            let mut j = col;
            while j < m {
                for i in j.saturating_sub(w)..(j + w + 1).min(m) {
                    // column j perturbed alone within its band window
                    hb[i][j + w - i] = (gp[i] - g[i]) / hstep;
                }
                j += 2 * w + 1;
            }
        }
        // symmetrise
        for i in 0..m {
            for j in i + 1..(i + w + 1).min(m) {
                let v = 0.5 * (hb[i][j + w - i] + hb[j][i + w - j]);
                hb[i][j + w - i] = v;
                hb[j][i + w - j] = v;
            }
        }
        let scale = (0..m).map(|i| hb[i][w].abs()).fold(1e-12, f64::max);
        let mut moved = false;
        for _ in 0..40 {
            let mut a = hb.clone();
            for i in 0..m {
                a[i][w] += lam * scale;
            }
            let rhs: Vec<f64> = g.iter().map(|v| -v).collect();
            if let Some(d) = band_solve(&a, w, &rhs) {
                // backtracking line search
                let mut t = 1.0;
                for _ in 0..30 {
                    let xn: Vec<f64> = x.iter().zip(&d).map(|(a, b)| a + t * b).collect();
                    let fnew = e.energy(&xn);
                    if fnew <= f - 1e-4 * t * g.iter().zip(&d).map(|(a, b)| -a * b).sum::<f64>().max(0.0) || (fnew - f).abs() <= 1e-15 * f.abs().max(1.0) {
                        let dmax = d.iter().fold(0.0f64, |a, v| a.max(v.abs())) * t;
                        x = xn;
                        f = fnew;
                        moved = dmax > 1e-13;
                        break;
                    }
                    t *= 0.5;
                }
                break;
            }
            lam = (lam * 10.0).max(1e-6);
        }
        steps += 1;
        lam = (lam / 10.0).max(1e-12);
        if !moved {
            break;
        }
    }
    (x, steps)
}

pub(crate) struct Profile {
    pub(crate) th: Vec<f64>,
    pub(crate) ph: Vec<f64>,
}

/// Director profiles for increasing voltages (continuation).
pub(crate) fn profiles(c: &Cell, n: usize, volts: &[f64]) -> Vec<Profile> {
    let m = 2 * (n - 1);
    let mut x = vec![0.0; m];
    for j in 1..n {
        let t = j as f64 / n as f64;
        x[2 * (j - 1)] = c.pre_b + (c.pre_t - c.pre_b) * t;
        x[2 * (j - 1) + 1] = c.rub + c.twist * t;
    }
    let mut seeded = false;
    let mut out = vec![];
    for &v in volts {
        if v.abs() > 0.0 && !seeded {
            let dir = if c.e_par >= c.e_perp { 1.0 } else { -1.0 };
            for j in 1..n {
                let t = j as f64 / n as f64;
                x[2 * (j - 1)] += dir * 0.02 * (std::f64::consts::PI * t).sin();
            }
            seeded = true;
        }
        let e = Energy { c, n, v2: EPS0_PN * v * v };
        let (xs, _) = relax(&e, x.clone());
        x = xs;
        let (th, ph) = e.full(&x);
        out.push(Profile { th, ph });
    }
    out
}

// ───────── optics ─────────

type Cx = C;
fn cm2mul(a: &[[Cx; 2]; 2], b: &[[Cx; 2]; 2]) -> [[Cx; 2]; 2] {
    [[a[0][0] * b[0][0] + a[0][1] * b[1][0], a[0][0] * b[0][1] + a[0][1] * b[1][1]], [a[1][0] * b[0][0] + a[1][1] * b[1][0], a[1][0] * b[0][1] + a[1][1] * b[1][1]]]
}

/// Tangential Jones matrix of the cell for direction (α, β) at wavelength wl (µm).
pub(crate) fn cell_jones(c: &Cell, p: &Profile, wl: f64, al: f64, be: f64) -> [[Cx; 2]; 2] {
    let (ne, no) = (cauchy(&c.ne, wl), cauchy(&c.no, wl));
    let (ne2, no2) = (ne * ne, no * no);
    let dl = ne2 - no2;
    let n = p.th.len() - 1;
    let k0h = 2.0 * std::f64::consts::PI / wl * c.d_um / n as f64;
    let qo = (no2 - al * al - be * be).max(0.0).sqrt();
    let mut j = [[c_(1.0), c_(0.0)], [c_(0.0), c_(1.0)]];
    for k in 0..n {
        let t = 0.5 * (p.th[k] + p.th[k + 1]);
        let f = 0.5 * (p.ph[k] + p.ph[k + 1]);
        let cv = [t.cos() * f.cos(), t.cos() * f.sin(), t.sin()];
        let s = cv[0] * al + cv[1] * be;
        let qa = no2 + dl * cv[2] * cv[2];
        let qb = 2.0 * dl * cv[2] * s;
        let qc = no2 * (al * al + be * be) + dl * s * s - ne2 * no2;
        let qe = (-qb + (qb * qb - 4.0 * qa * qc).max(0.0).sqrt()) / (2.0 * qa);
        // ordinary: E ∝ k × c
        let ko = [al, be, qo];
        let mut eo = [ko[1] * cv[2] - ko[2] * cv[1], ko[2] * cv[0] - ko[0] * cv[2], ko[0] * cv[1] - ko[1] * cv[0]];
        // extraordinary: E = ε⁻¹ D, D ∝ k(k·c) − c|k|²
        let ke = [al, be, qe];
        let kc = ke[0] * cv[0] + ke[1] * cv[1] + ke[2] * cv[2];
        let kk = ke[0] * ke[0] + ke[1] * ke[1] + ke[2] * ke[2];
        let d = [ke[0] * kc - cv[0] * kk, ke[1] * kc - cv[1] * kk, ke[2] * kc - cv[2] * kk];
        let dc = d[0] * cv[0] + d[1] * cv[1] + d[2] * cv[2];
        let mut ee = [(d[0] - dl / ne2 * dc * cv[0]) / no2, (d[1] - dl / ne2 * dc * cv[1]) / no2, (d[2] - dl / ne2 * dc * cv[2]) / no2];
        let no_ = (eo[0] * eo[0] + eo[1] * eo[1]).sqrt();
        let ne_ = (ee[0] * ee[0] + ee[1] * ee[1]).sqrt();
        if no_ < 1e-9 || ne_ < 1e-9 || (eo[0] * ee[1] - eo[1] * ee[0]).abs() < 1e-9 * no_ * ne_ {
            // optic axis along k: isotropic for this direction
            eo = [1.0, 0.0, 0.0];
            ee = [0.0, 1.0, 0.0];
        }
        let (bx0, by0, bx1, by1) = (eo[0], eo[1], ee[0], ee[1]);
        let det = bx0 * by1 - bx1 * by0;
        let (po, pe) = (k0h * qo, k0h * qe);
        let (e0, e1) = (C::new(po.cos(), po.sin()), C::new(pe.cos(), pe.sin()));
        // S = B diag(e0, e1) B⁻¹, B⁻¹ = [[by1, −bx1], [−by0, bx0]] / det
        let s00 = (e0 * (bx0 * by1) - e1 * (bx1 * by0)) / det;
        let s01 = (e0 * (-bx0 * bx1) + e1 * (bx1 * bx0)) / det;
        let s10 = (e0 * (by0 * by1) - e1 * (by1 * by0)) / det;
        let s11 = (e0 * (-by0 * bx1) + e1 * (by1 * bx0)) / det;
        j = cm2mul(&[[s00, s01], [s10, s11]], &j);
    }
    j
}

fn c_(x: f64) -> Cx {
    C::new(x, 0.0)
}

/// Transmission field of an ideal O-type polarizer (absorption axis ⟂ to `psi`) for k in glass.
fn pol_field(psi: f64, al: f64, be: f64, ng: f64) -> [f64; 3] {
    let kz = (ng * ng - al * al - be * be).max(0.0).sqrt();
    let k = [al / ng, be / ng, kz / ng];
    let a = [-(psi.sin()), psi.cos(), 0.0];
    let e = [k[1] * a[2] - k[2] * a[1], k[2] * a[0] - k[0] * a[2], k[0] * a[1] - k[1] * a[0]];
    let n = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt();
    // orient along the transmission azimuth
    let sg = if e[0] * psi.cos() + e[1] * psi.sin() < 0.0 { -1.0 } else { 1.0 };
    [sg * e[0] / n, sg * e[1] / n, sg * e[2] / n]
}

/// Transmittance between the polarizers (relative to parallel ideal polarizers).
pub(crate) fn transmittance(c: &Cell, p: &Profile, wl: f64, aoi: f64, az: f64, pol: f64, ana: f64) -> f64 {
    let s = (aoi * D2R).sin();
    let (al, be) = (s * (az * D2R).cos(), s * (az * D2R).sin());
    let j = cell_jones(c, p, wl, al, be);
    let e1 = pol_field(pol * D2R, al, be, c.ng);
    let e2 = pol_field(ana * D2R, al, be, c.ng);
    let ex = j[0][0] * e1[0] + j[0][1] * e1[1];
    let ey = j[1][0] * e1[0] + j[1][1] * e1[1];
    let kz = (c.ng * c.ng - al * al - be * be).max(1e-12).sqrt();
    let ez = -(ex * al + ey * be) / kz;
    let t = ex * e2[0] + ey * e2[1] + ez * e2[2];
    // normalise by the input field's tangential projection (|e1| = 1 in full)
    t.norm_sqr()
}

fn photopic(c: &Cell, p: &Profile, aoi: f64, az: f64, pol: f64, ana: f64, ill: &[f64; 81]) -> [f64; 3] {
    let mut r = [0.0; 81];
    for (k, v) in r.iter_mut().enumerate() {
        *v = transmittance(c, p, grid(k), aoi, az, pol, ana);
    }
    xyz_object(&r, ill)
}

fn xy(x: [f64; 3]) -> (f64, f64) {
    let s = x[0] + x[1] + x[2];
    if s > 0.0 { (x[0] / s, x[1] / s) } else { (f64::NAN, f64::NAN) }
}

pub fn run(req: &Value) -> Result<Value, String> {
    let (c, pol, ana) = parse_cell(req)?;
    let n = (req["layers"].as_u64().unwrap_or(40) as usize).clamp(4, 400);
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let volts: Vec<f64> = match req["voltages"].as_array() {
        Some(a) => a.iter().map(|v| v.as_f64().ok_or("voltages are numbers")).collect::<Result<_, _>>()?,
        None => (0..=24).map(|k| 0.25 * k as f64).collect(),
    };
    let mut order: Vec<usize> = (0..volts.len()).collect();
    order.sort_by(|&a, &b| volts[a].abs().partial_cmp(&volts[b].abs()).unwrap_or(std::cmp::Ordering::Equal).then(a.cmp(&b)));
    let sorted: Vec<f64> = order.iter().map(|&i| volts[i]).collect();
    let profs = profiles(&c, n, &sorted);
    let ill = illuminant("D65")?;
    let colour = req["colour"].as_bool().unwrap_or(true);
    let mut vt = vec![Value::Null; volts.len()];
    for (k, &i) in order.iter().enumerate() {
        let p = &profs[k];
        let tmid = p.th[n / 2];
        let mut o = json!({
            "voltage": volts[i], "transmittance": transmittance(&c, p, wl, 0.0, 0.0, pol, ana),
            "mid_tilt_deg": tmid / D2R, "max_tilt_deg": p.th.iter().fold(f64::NEG_INFINITY, |a, &b| a.max(b)) / D2R,
            "profile": {"tilt_deg": p.th.iter().map(|t| t / D2R).collect::<Vec<_>>(), "twist_deg": p.ph.iter().map(|t| t / D2R).collect::<Vec<_>>()},
        });
        if colour {
            let x = photopic(&c, p, 0.0, 0.0, pol, ana, &ill);
            let (cx, cy) = xy(x);
            o["Y"] = json!(x[1]);
            o["x"] = json!(cx);
            o["y"] = json!(cy);
        }
        vt[i] = o;
    }
    let de = c.e_par - c.e_perp;
    let th = |k: f64| if de.abs() > 0.0 { std::f64::consts::PI * (k / (EPS0_PN * de.abs())).sqrt() } else { f64::INFINITY };
    let tw = c.twist / std::f64::consts::PI;
    let mut out = json!({
        "cell": {"thickness_um": c.d_um, "twist_deg": c.twist / D2R, "pretilt_deg": c.pre_b / D2R, "pretilt_top_deg": c.pre_t / D2R, "rubbing_deg": c.rub / D2R,
            "d_over_p": c.q0d / (2.0 * std::f64::consts::PI), "ne": cauchy(&c.ne, wl), "no": cauchy(&c.no, wl), "k11": c.k11, "k22": c.k22, "k33": c.k33,
            "eps_par": c.e_par, "eps_perp": c.e_perp, "glass_index": c.ng, "delta_n_d_nm": (cauchy(&c.ne, wl) - cauchy(&c.no, wl)) * c.d_um * 1000.0},
        "polarizer_deg": pol, "analyzer_deg": ana, "wl": wl, "layers": n,
        "thresholds_v": {"splay": th(c.k11), "bend": th(c.k33), "twist_cell": th(c.k11 + (c.k33 - 2.0 * c.k22) * tw * tw)},
        "vt": vt,
    });
    if !req["view"].is_null() {
        let v = &req["view"];
        let vv: Vec<f64> = match v["voltages"].as_array() {
            Some(a) => a.iter().map(|x| x.as_f64().ok_or("view voltages are numbers")).collect::<Result<_, _>>()?,
            None => vec![volts.first().copied().unwrap_or(0.0), volts.last().copied().unwrap_or(5.0)],
        };
        if vv.len() != 2 {
            return Err("view.voltages is [bright, dark]".into());
        }
        let max = v["max_aoi_deg"].as_f64().unwrap_or(60.0).clamp(0.0, 85.0);
        let st = v["aoi_step_deg"].as_f64().unwrap_or(5.0).max(0.5);
        let azs = v["azimuth_step_deg"].as_f64().unwrap_or(15.0).max(1.0);
        let photo = v["photopic"].as_bool().unwrap_or(false);
        let mut o2: Vec<usize> = vec![0, 1];
        if vv[1].abs() < vv[0].abs() {
            o2 = vec![1, 0];
        }
        let pp = profiles(&c, n, &[vv[o2[0]], vv[o2[1]]]);
        let pb = &pp[o2.iter().position(|&i| i == 0).unwrap()];
        let pd = &pp[o2.iter().position(|&i| i == 1).unwrap()];
        let na = (max / st).round() as usize + 1;
        let nz = (360.0 / azs).round() as usize;
        let aoi: Vec<f64> = (0..na).map(|i| (i as f64 * st).min(max)).collect();
        let az: Vec<f64> = (0..nz).map(|i| i as f64 * 360.0 / nz as f64).collect();
        let (mut tb, mut td, mut cr) = (vec![], vec![], vec![]);
        for &a in &aoi {
            let (mut rb, mut rd, mut rc) = (vec![], vec![], vec![]);
            for &z in &az {
                let (b, d) = if photo { (photopic(&c, pb, a, z, pol, ana, &ill)[1] / 100.0, photopic(&c, pd, a, z, pol, ana, &ill)[1] / 100.0) } else { (transmittance(&c, pb, wl, a, z, pol, ana), transmittance(&c, pd, wl, a, z, pol, ana)) };
                rb.push(b);
                rd.push(d);
                rc.push(b / d.max(1e-9));
            }
            tb.push(rb);
            td.push(rd);
            cr.push(rc);
        }
        out["view"] = json!({"voltages": vv, "aoi_deg": aoi, "azimuth_deg": az, "photopic": photo, "bright": tb, "dark": td, "contrast": cr,
            "contrast_normal": cr[0][0]});
    }
    Ok(out)
}

fn call(r: Value) -> Value {
    serde_json::from_str(&crate::call(&r.to_string())).unwrap_or(Value::Null)
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Liquid-crystal cells";
    // LC-1: Gooch–Tarry, TN 90° at 0 V between crossed polarizers, e-mode (polarizer along the rubbing)
    let mut worst = 0.0f64;
    for &d in &[2.0, 4.0, 5.0, 7.5] {
        let o = call(json!({"cmd": "lc_cell", "preset": "TN", "cell": {"thickness_um": d, "pretilt_deg": 0, "ne": 1.58, "no": 1.48}, "voltages": [0], "layers": 200, "colour": false, "polarizer_deg": 0, "analyzer_deg": 90}));
        let u: f64 = 2.0 * d * 0.10 / 0.55;
        let x = (std::f64::consts::FRAC_PI_2 * (1.0 + u * u).sqrt()).sin();
        let want = 1.0 - x * x / (1.0 + u * u);
        worst = worst.max((o["vt"][0]["transmittance"].as_f64().unwrap_or(f64::NAN) - want).abs());
    }
    rep.add("LC-1", g, "90° twisted nematic at 0 V, Δn = 0.10, d = 2, 4, 5, 7.5 µm, 550 nm, crossed polarizers along the rubbing", "Gooch–Tarry: T = 1 − sin²(½π√(1 + u²))/(1 + u²), u = 2dΔn/λ", "max |ΔT|", 0.0, worst, 5e-5, "200 slices; the slicing error falls as 1/N²");
    // LC-2: Fréedericksz threshold of a planar splay cell
    let base = json!({"cmd": "lc_cell", "preset": "ECB", "cell": {"pretilt_deg": 0, "k11": 10.0, "eps_par": 15.0, "eps_perp": 5.0}, "layers": 40, "colour": false});
    let vth = std::f64::consts::PI * (10.0f64 / (EPS0_PN * 10.0)).sqrt();
    let tilt = |v: f64| {
        let mut r = base.clone();
        r["voltages"] = json!([v]);
        call(r)["vt"][0]["mid_tilt_deg"].as_f64().unwrap_or(f64::NAN)
    };
    let (below, above) = (tilt(0.97 * vth), tilt(1.05 * vth));
    // small-amplitude theory: θ_m² ≈ 4(V/V_th − 1)/(1 + κ), κ = (K33 − K11)/K11 + γ (γ = Δε/ε⊥) — the cell stays planar below V_th
    rep.add("LC-2", g, "Planar cell, K₁₁ = 10 pN, Δε = 10 (ε⊥ = 5), no pretilt: mid-plane tilt just below and above the Fréedericksz threshold V_th = π√(K₁₁/(ε₀Δε))", "Planar (θ = 0) below V_th, tilted above", "tilt at 0.97 V_th (deg)", 0.0, if above > 1.0 { below.abs() } else { f64::NAN }, 1e-6,
        &format!("V_th = {vth:.4} V; mid-plane tilt {above:.2}° at 1.05 V_th"));
    // LC-3: a fully switched VA cell is dark at normal incidence; a homeotropic layer is isotropic for normal light
    let o = call(json!({"cmd": "lc_cell", "preset": "VA", "cell": {"pretilt_deg": 90}, "voltages": [0], "colour": false}));
    let t = o["vt"][0]["transmittance"].as_f64().unwrap_or(f64::NAN);
    rep.add("LC-3", g, "Vertically aligned cell with exactly homeotropic anchoring at 0 V, crossed polarizers, normal incidence", "Dark: the optic axis is along the light", "T", 0.0, t, 1e-12, "");
    // LC-4: ECB retardance: director in plane, 45° to crossed polarizers: T = sin²(πΔn d/λ)
    let o = call(json!({"cmd": "lc_cell", "preset": "ECB", "cell": {"pretilt_deg": 0, "thickness_um": 2.0}, "voltages": [0], "colour": false, "layers": 10}));
    let want = (std::f64::consts::PI * 0.10 * 2.0 / 0.55).sin().powi(2);
    rep.add("LC-4", g, "Planar cell at 45° between crossed polarizers, Δn d = 200 nm, 550 nm, 0 V", "A linear retarder: T = sin²(πΔn d/λ)", "T", want, o["vt"][0]["transmittance"].as_f64().unwrap_or(f64::NAN), 1e-9, "");
    // LC-5: the extended-Jones slice against the film model's exact o/e waves for a tilted uniaxial slab
    let o = call(json!({"cmd": "lc_cell", "preset": "ECB", "cell": {"pretilt_deg": 0, "rubbing_deg": 0, "thickness_um": 3.0}, "voltages": [0], "colour": false, "layers": 4, "polarizer_deg": 45, "analyzer_deg": 135, "view": {"voltages": [0, 0], "max_aoi_deg": 40, "aoi_step_deg": 40, "azimuth_step_deg": 90}}));
    // in the plane of the director (azimuth 0) the e-wave index is n(θ) with the axis in the plane of incidence
    let s = (40.0 * D2R).sin();
    let (ne, no) = (1.58, 1.48);
    let qo = (no * no - s * s).sqrt();
    let qe = ne / no * (no * no - s * s).sqrt(); // axis along x, k = (s, 0, q): ne²s² + no²q² = ne²no²
    let ret = 2.0 * std::f64::consts::PI * 3.0 / 0.55 * (qe - qo);
    let tb = o["view"]["bright"][1][0].as_f64().unwrap_or(f64::NAN);
    // crossed polarizers at ±45° to the plane of incidence are not exactly at 45° to the projected axes at oblique incidence: compare the retardance through T at 45° only to 1e-3
    let want = (0.5 * ret).sin().powi(2);
    rep.add("LC-5", g, "Planar cell in the plane of its director at 40° incidence (4 slices): transmittance between polarizers at ±45°", "≈ sin²(Γ/2) with the exact o/e phase difference Γ = 2πd(q_e − q_o)/λ (projected polarizer axes change it slightly)", "T", want, tb, 5e-3, &format!("Γ = {:.3}°", ret / D2R));
}
