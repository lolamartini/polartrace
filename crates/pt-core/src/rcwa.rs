//! Rigorous coupled-wave analysis (RCWA, the Fourier modal method) of a
//! lamellar grating layer under conical incidence, and ruled-grating surfaces
//! for the ray tracer.
//!
//! Fields go as `e^{i(kx·x + ky·y + kz·z − ωt)}` with wavevectors normalized by
//! k₀. The layer fills `0 < z < d` (d = k₀·depth) between region I (`z < 0`,
//! permittivity ε₁) and region II (`z > d`, ε₂). It is periodic in x with period
//! Λ: a ridge of permittivity ε_r and width `fill·Λ`, centered on x = 0, in
//! grooves of ε_g. Orders m = −N…N have `kx_m = kx₀ + m·λ/Λ` and share ky.
//!
//! With the tangential fields E and H′ = iη₀H, `dE/dz = P H′` and `dH′/dz = Q E`,
//! `P = [[Kx Z Ky, I − Kx Z Kx], [Ky Z Ky − I, −Ky Z Kx]]`,
//! `Q = [[Kx Ky, ⟦ε⟧ − Kx²], [Ky² − εxx, −Ky Kx]]`, `Z = ⟦ε⟧⁻¹` (Laurent's rule for
//! the components tangential to the ridge walls) and `εxx = ⟦1/ε⟧⁻¹` (Li's
//! inverse rule for Ex, normal to them). The modes of the layer are the
//! eigenvectors W of `PQ` with eigenvalues `−q²` (`Im q > 0`, or `q > 0` when
//! real), `V = −iQWq⁻¹`. Boundary conditions are solved in the stable form with
//! the backward modes referred to z = d, so only `e^{iqd}` (|·| ≤ 1) appears.
//!
//! The arithmetic is written out on (re, im) pairs, with the same operation
//! order as the JavaScript port (web/engine.js), so the two engines agree to
//! rounding: Householder reduction to Hessenberg form, shifted QR (Wilkinson
//! shift) to Schur form, eigenvectors by back substitution; Gaussian elimination
//! with partial pivoting for the linear systems.
use crate::material::Material;
use serde::{Deserialize, Serialize};

pub type Z = (f64, f64);

/// A ruled grating on a surface. The ruling is the phase
/// `2π·m·(x cos a + y sin a)/Λ` in the surface's local x–y plane; its gradient
/// projected into the tangent plane is the grating vector. A mirror row is a
/// reflection grating, any other row a transmission grating.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Grating {
    /// Period Λ (µm).
    pub period_um: f64,
    /// Ridge height (µm); `rcwa` model.
    #[serde(default)]
    pub depth_um: f64,
    /// Ridge width as a fraction of the period.
    #[serde(default = "half")]
    pub fill: f64,
    /// Direction of the grating vector from the local x axis (degrees); the grooves run perpendicular to it.
    #[serde(default)]
    pub angle_deg: f64,
    /// Diffraction order traced.
    #[serde(default)]
    pub order: i32,
    /// Ridge material (default n = 1).
    #[serde(default)]
    pub ridge: Option<Material>,
    /// Groove material (default: the medium the light comes from).
    #[serde(default)]
    pub groove: Option<Material>,
    /// `rcwa` (rigorous, the default) or `ideal`.
    #[serde(default)]
    pub model: Option<String>,
    /// Fourier harmonics N (orders −N…N), default 10, at most 40.
    #[serde(default)]
    pub harmonics: Option<usize>,
    /// `ideal` model: amplitude for E across the grooves (default 1).
    #[serde(default)]
    pub t_pass: Option<f64>,
    /// `ideal` model: amplitude for E along the grooves (default 0).
    #[serde(default)]
    pub t_block: Option<f64>,
    /// Ridge medium, possibly birefringent; overrides `ridge`. Tensor axes in the grating frame
    /// (x along the grating vector, y along the grooves, z along the surface normal).
    #[serde(default)]
    pub ridge_medium: Option<crate::thinfilm::coating::Medium>,
    /// Groove medium, possibly birefringent; overrides `groove`.
    #[serde(default)]
    pub groove_medium: Option<crate::thinfilm::coating::Medium>,
    /// `lamellar` (default) or `polarization`: a liquid-crystal polarization grating, the ridge
    /// medium filling the layer with its tensor turned about z by π·x/Λ (one half turn per period).
    /// Groove shape, cut into `slices` lamellar slices for the rigorous solver:
    /// `lamellar` (default), `blazed` (sawtooth, vertical wall at x = −Λ/2),
    /// `sinusoidal`, `slanted` (lamellar ridges leaning by `slant_deg`), or
    /// `polarization`: a liquid-crystal polarization grating, the ridge
    /// medium filling the layer with its tensor turned about z by π·x/Λ (one half turn per period).
    #[serde(default)]
    pub profile: Option<String>,
    /// Slices of a `blazed`, `sinusoidal` or `slanted` profile (default 16, at most 200).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slices: Option<usize>,
    /// Lean of a `slanted` grating's ridges from the surface normal (degrees, towards +x).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slant_deg: Option<f64>,
    /// Diffractive phase surface (DOE, kinoform or metasurface): the grating
    /// period and direction become local, from the gradient of this phase.
    #[serde(default)]
    pub phase: Option<PhaseProfile>,
}
fn half() -> f64 {
    0.5
}

/// Phase φ(x, y) imparted by a diffractive surface (radians at any wavelength,
/// as Zemax's Binary 2). The traced order m bends rays by m·λ/(2π)·∇φ in the
/// tangential direction cosines and adds m·φ·λ/(2π) of optical path.
/// * `radial`: φ = Σ aᵢ ρ^{2i} (i = 1, 2, …), ρ = r / `norm_radius` (mm);
/// * `hyperbolic`: the aberration-free lens, φ = −(2π/λ₀)(√(r² + f²) − f), focal length `focal_mm`, λ₀ = `design_um`;
/// * `linear`: φ = 2π (x cos θ + y sin θ)/Λ with `period_um` and `angle_deg` (a uniform grating).
///
/// Efficiency with the `ideal` grating model: `ideal` (100 % into the traced
/// order) or `kinoform` (scalar blazed relief: η = sinc²(m_b·λ₀/λ − m), m_b =
/// `blaze_order`, default the traced order). The `rcwa` model solves the local
/// grating rigorously at every ray (locally periodic approximation).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PhaseProfile {
    pub kind: String,
    #[serde(default)]
    pub coeffs: Vec<f64>,
    #[serde(default)]
    pub norm_radius: Option<f64>,
    #[serde(default)]
    pub focal_mm: Option<f64>,
    #[serde(default)]
    pub design_um: Option<f64>,
    #[serde(default)]
    pub period_um: Option<f64>,
    #[serde(default)]
    pub angle_deg: Option<f64>,
    #[serde(default)]
    pub efficiency: Option<String>,
    #[serde(default)]
    pub blaze_order: Option<i32>,
}

impl PhaseProfile {
    fn lam0_mm(&self) -> f64 {
        self.design_um.unwrap_or(0.55) * 1e-3
    }
    /// φ (rad) at local (x, y) in mm.
    pub fn phase(&self, x: f64, y: f64) -> f64 {
        let two_pi = 2.0 * std::f64::consts::PI;
        match self.kind.as_str() {
            "radial" => {
                let rn = self.norm_radius.unwrap_or(1.0);
                let r2 = (x * x + y * y) / (rn * rn);
                let mut p = 0.0;
                let mut t = r2;
                for a in &self.coeffs {
                    p += a * t;
                    t *= r2;
                }
                p
            }
            "hyperbolic" => {
                let f = self.focal_mm.unwrap_or(100.0);
                -two_pi / self.lam0_mm() * ((x * x + y * y + f * f).sqrt() - f.abs())
            }
            "linear" => {
                let a = self.angle_deg.unwrap_or(0.0).to_radians();
                two_pi * (x * a.cos() + y * a.sin()) / (self.period_um.unwrap_or(1.0) * 1e-3)
            }
            _ => 0.0,
        }
    }
    /// ∇φ (rad/mm) at local (x, y).
    pub fn grad(&self, x: f64, y: f64) -> (f64, f64) {
        let two_pi = 2.0 * std::f64::consts::PI;
        match self.kind.as_str() {
            "radial" => {
                let rn = self.norm_radius.unwrap_or(1.0);
                let r2 = (x * x + y * y) / (rn * rn);
                // dφ/d(r²) in 1/mm², then ∇φ = 2 (x, y) dφ/d(r²)
                let mut d = 0.0;
                let mut t = 1.0;
                for (i, a) in self.coeffs.iter().enumerate() {
                    d += a * (i as f64 + 1.0) * t;
                    t *= r2;
                }
                let d = d / (rn * rn);
                (2.0 * x * d, 2.0 * y * d)
            }
            "hyperbolic" => {
                let f = self.focal_mm.unwrap_or(100.0);
                let q = -two_pi / self.lam0_mm() / (x * x + y * y + f * f).sqrt();
                (q * x, q * y)
            }
            "linear" => {
                let a = self.angle_deg.unwrap_or(0.0).to_radians();
                let k = two_pi / (self.period_um.unwrap_or(1.0) * 1e-3);
                (k * a.cos(), k * a.sin())
            }
            _ => (0.0, 0.0),
        }
    }
    /// Scalar efficiency of order m at wavelength wl (µm) for the `ideal` grating model.
    pub fn efficiency(&self, m: i32, wl: f64) -> f64 {
        match self.efficiency.as_deref() {
            Some("kinoform") => {
                let mb = self.blaze_order.unwrap_or(m) as f64;
                let x = mb * self.design_um.unwrap_or(0.55) / wl - m as f64;
                if x.abs() < 1e-12 { 1.0 } else { let px = std::f64::consts::PI * x; (px.sin() / px).powi(2) }
            }
            _ => 1.0,
        }
    }
}

impl Grating {
    pub fn harmonics(&self) -> usize {
        self.harmonics.unwrap_or(10).min(40)
    }
    pub fn is_ideal(&self) -> bool {
        self.model.as_deref() == Some("ideal")
    }
}

/// A grating resolved at one wavelength.
#[derive(Clone, Debug)]
pub struct Resolved {
    pub g: Grating,
    pub er: Z,
    pub eg: Option<Z>,
    pub er_t: Option<T3>,
    pub eg_t: Option<T3>,
    pub pg: bool,
}

/// A 3×3 complex tensor.
pub type T3 = [[Z; 3]; 3];

pub fn resolve(g: &Grating, wl: f64) -> Result<Resolved, String> {
    if !(g.period_um > 0.0) {
        return Err("grating period must be positive".into());
    }
    let n2 = |m: &Material| {
        let n = m.index(wl);
        cmul((n.re, n.im), (n.re, n.im))
    };
    use crate::thinfilm::coating::Medium;
    let mut out = Resolved { g: g.clone(), er: g.ridge.as_ref().map(n2).unwrap_or((1.0, 0.0)), eg: g.groove.as_ref().map(n2), er_t: None, eg_t: None, pg: g.profile.as_deref() == Some("polarization") };
    let tens = |m: &Medium| -> T3 {
        let t = m.tensor(wl);
        std::array::from_fn(|i| std::array::from_fn(|j| (t[(i, j)].re, t[(i, j)].im)))
    };
    match &g.ridge_medium {
        Some(Medium::Iso(m)) => out.er = n2(m),
        Some(m) => out.er_t = Some(tens(m)),
        None => {}
    }
    match &g.groove_medium {
        Some(Medium::Iso(m)) => out.eg = Some(n2(m)),
        Some(m) => out.eg_t = Some(tens(m)),
        None => {}
    }
    Ok(out)
}

#[inline]
pub fn cmul(a: Z, b: Z) -> Z {
    (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0)
}
#[inline]
pub fn cdv(ar: f64, ai: f64, br: f64, bi: f64) -> Z {
    let d = br * br + bi * bi;
    ((ar * br + ai * bi) / d, (ai * br - ar * bi) / d)
}
#[inline]
fn cinv(z: Z) -> Z {
    cdv(1.0, 0.0, z.0, z.1)
}

/// Principal square root from real square roots only (identical in both engines).
pub fn csq(re: f64, im: f64) -> Z {
    let r = (re * re + im * im).sqrt();
    if r == 0.0 {
        return (0.0, 0.0);
    }
    if re >= 0.0 {
        let t = ((r + re) / 2.0).sqrt();
        (t, im / (2.0 * t))
    } else {
        let t = ((r - re) / 2.0).sqrt();
        (im.abs() / (2.0 * t), if im >= 0.0 { t } else { -t })
    }
}

/// kz of a wave: Im > 0 (decaying forward), or Re > 0 when (numerically) real.
pub fn kz_branch(re: f64, im: f64) -> Z {
    let (mut a, mut b) = csq(re, im);
    let m = (a * a + b * b).sqrt();
    if b.abs() <= 1e-12 * m {
        if a < 0.0 {
            a = -a;
            b = -b;
        }
    } else if b < 0.0 {
        a = -a;
        b = -b;
    }
    if m < 1e-12 {
        a = 1e-12;
        b = 0.0;
    }
    (a, b)
}

/// Dense complex matrix, row-major.
#[derive(Clone, Debug)]
pub struct Mat {
    pub r: usize,
    pub c: usize,
    pub re: Vec<f64>,
    pub im: Vec<f64>,
}
impl Mat {
    pub fn zeros(r: usize, c: usize) -> Mat {
        Mat { r, c, re: vec![0.0; r * c], im: vec![0.0; r * c] }
    }
    pub fn eye(n: usize) -> Mat {
        let mut a = Mat::zeros(n, n);
        for i in 0..n {
            a.re[i * n + i] = 1.0;
        }
        a
    }
    pub fn mul(&self, b: &Mat) -> Mat {
        let (n, m) = (self.c, b.c);
        let mut c = Mat::zeros(self.r, m);
        for i in 0..self.r {
            for k in 0..n {
                let (ar, ai) = (self.re[i * n + k], self.im[i * n + k]);
                if ar == 0.0 && ai == 0.0 {
                    continue;
                }
                for j in 0..m {
                    let (br, bi) = (b.re[k * m + j], b.im[k * m + j]);
                    c.re[i * m + j] += ar * br - ai * bi;
                    c.im[i * m + j] += ar * bi + ai * br;
                }
            }
        }
        c
    }
    pub fn add(&self, b: &Mat, sgn: f64) -> Mat {
        let mut c = Mat::zeros(self.r, self.c);
        for i in 0..self.re.len() {
            c.re[i] = self.re[i] + sgn * b.re[i];
            c.im[i] = self.im[i] + sgn * b.im[i];
        }
        c
    }
}

/// Solve A X = B by Gaussian elimination with partial pivoting (largest |z|²).
pub fn solve(a0: &Mat, b0: &Mat) -> Result<Mat, String> {
    let (n, m) = (a0.r, b0.c);
    let mut a = a0.clone();
    let mut b = b0.clone();
    for col in 0..n {
        let mut piv = col;
        let mut best = a.re[col * n + col].powi(2) + a.im[col * n + col].powi(2);
        for row in (col + 1)..n {
            let v = a.re[row * n + col].powi(2) + a.im[row * n + col].powi(2);
            if v > best {
                best = v;
                piv = row;
            }
        }
        if !(best > 0.0) {
            return Err("singular matrix in RCWA".into());
        }
        if piv != col {
            for k in 0..n {
                a.re.swap(col * n + k, piv * n + k);
                a.im.swap(col * n + k, piv * n + k);
            }
            for k in 0..m {
                b.re.swap(col * m + k, piv * m + k);
                b.im.swap(col * m + k, piv * m + k);
            }
        }
        let (pr, pi) = (a.re[col * n + col], a.im[col * n + col]);
        for row in (col + 1)..n {
            let (fr, fi) = cdv(a.re[row * n + col], a.im[row * n + col], pr, pi);
            if fr == 0.0 && fi == 0.0 {
                continue;
            }
            for k in col..n {
                let (xr, xi) = (a.re[col * n + k], a.im[col * n + k]);
                a.re[row * n + k] -= fr * xr - fi * xi;
                a.im[row * n + k] -= fr * xi + fi * xr;
            }
            for k in 0..m {
                let (xr, xi) = (b.re[col * m + k], b.im[col * m + k]);
                b.re[row * m + k] -= fr * xr - fi * xi;
                b.im[row * m + k] -= fr * xi + fi * xr;
            }
        }
    }
    let mut x = Mat::zeros(n, m);
    for k in 0..m {
        for row in (0..n).rev() {
            let (mut sr, mut si) = (b.re[row * m + k], b.im[row * m + k]);
            for j in (row + 1)..n {
                let (ar, ai, xr, xi) = (a.re[row * n + j], a.im[row * n + j], x.re[j * m + k], x.im[j * m + k]);
                sr -= ar * xr - ai * xi;
                si -= ar * xi + ai * xr;
            }
            let (qr, qi) = cdv(sr, si, a.re[row * n + row], a.im[row * n + row]);
            x.re[row * m + k] = qr;
            x.im[row * m + k] = qi;
        }
    }
    Ok(x)
}

/// Eigenvalues and unit eigenvectors (columns) of a general complex matrix.
pub fn eig(a0: &Mat) -> Result<(Vec<Z>, Mat), String> {
    let n = a0.r;
    let eps = 2.220446049250313e-16;
    let mut h = a0.clone();
    let mut zm = Mat::eye(n);
    let mut vr = vec![0.0; n];
    let mut vi = vec![0.0; n];
    if n >= 3 {
        for k in 0..n - 2 {
            let mut x2 = 0.0;
            for i in (k + 1)..n {
                x2 += h.re[i * n + k] * h.re[i * n + k] + h.im[i * n + k] * h.im[i * n + k];
            }
            let xn = x2.sqrt();
            if xn == 0.0 {
                continue;
            }
            let (x0r, x0i) = (h.re[(k + 1) * n + k], h.im[(k + 1) * n + k]);
            let x0a = (x0r * x0r + x0i * x0i).sqrt();
            let (er, ei) = if x0a > 0.0 { (x0r / x0a, x0i / x0a) } else { (1.0, 0.0) };
            let len = n - k - 1;
            for i in 0..len {
                vr[i] = h.re[(k + 1 + i) * n + k];
                vi[i] = h.im[(k + 1 + i) * n + k];
            }
            vr[0] += er * xn;
            vi[0] += ei * xn;
            let mut v2 = 0.0;
            for i in 0..len {
                v2 += vr[i] * vr[i] + vi[i] * vi[i];
            }
            if v2 == 0.0 {
                continue;
            }
            let f = 2.0 / v2;
            for j in 0..n {
                let (mut sr, mut si) = (0.0, 0.0);
                for i in 0..len {
                    let (hr, hi) = (h.re[(k + 1 + i) * n + j], h.im[(k + 1 + i) * n + j]);
                    sr += vr[i] * hr + vi[i] * hi;
                    si += vr[i] * hi - vi[i] * hr;
                }
                sr *= f;
                si *= f;
                for i in 0..len {
                    h.re[(k + 1 + i) * n + j] -= vr[i] * sr - vi[i] * si;
                    h.im[(k + 1 + i) * n + j] -= vr[i] * si + vi[i] * sr;
                }
            }
            for mm in [&mut h, &mut zm] {
                for row in 0..n {
                    let (mut sr, mut si) = (0.0, 0.0);
                    for j in 0..len {
                        let (hr, hi) = (mm.re[row * n + k + 1 + j], mm.im[row * n + k + 1 + j]);
                        sr += hr * vr[j] - hi * vi[j];
                        si += hr * vi[j] + hi * vr[j];
                    }
                    sr *= f;
                    si *= f;
                    for j in 0..len {
                        mm.re[row * n + k + 1 + j] -= sr * vr[j] + si * vi[j];
                        mm.im[row * n + k + 1 + j] -= si * vr[j] - sr * vi[j];
                    }
                }
            }
            for i in (k + 2)..n {
                h.re[i * n + k] = 0.0;
                h.im[i * n + k] = 0.0;
            }
        }
    }
    let mut norm = 0.0;
    for i in 0..n * n {
        norm += h.re[i] * h.re[i] + h.im[i] * h.im[i];
    }
    let norm = norm.sqrt();
    let a1 = |h: &Mat, i: usize, j: usize| h.re[i * n + j].abs() + h.im[i * n + j].abs();
    let (mut hi, mut iter, mut total) = (n as isize - 1, 0usize, 0usize);
    while hi > 0 {
        let hu = hi as usize;
        let mut l = hu;
        while l > 0 {
            let s = a1(&h, l, l) + a1(&h, l - 1, l - 1);
            if a1(&h, l, l - 1) <= eps * (if s == 0.0 { norm } else { s }) {
                h.re[l * n + l - 1] = 0.0;
                h.im[l * n + l - 1] = 0.0;
                break;
            }
            l -= 1;
        }
        if l == hu {
            hi -= 1;
            iter = 0;
            continue;
        }
        iter += 1;
        total += 1;
        if total > 100 * n {
            return Err("RCWA eigenvalues did not converge".into());
        }
        let (mr, mi);
        if iter % 10 == 0 {
            mr = h.re[hu * n + hu] + h.re[hu * n + hu - 1].abs() + h.im[hu * n + hu - 1].abs();
            mi = h.im[hu * n + hu];
        } else {
            let (ar, ai) = (h.re[(hu - 1) * n + hu - 1], h.im[(hu - 1) * n + hu - 1]);
            let (br, bi) = (h.re[(hu - 1) * n + hu], h.im[(hu - 1) * n + hu]);
            let (cr, ci) = (h.re[hu * n + hu - 1], h.im[hu * n + hu - 1]);
            let (dr, di) = (h.re[hu * n + hu], h.im[hu * n + hu]);
            let (hr, hi2) = ((ar - dr) / 2.0, (ai - di) / 2.0);
            let (bcr, bci) = (br * cr - bi * ci, br * ci + bi * cr);
            let (sr0, si0) = csq(hr * hr - hi2 * hi2 + bcr, 2.0 * hr * hi2 + bci);
            let (p1r, p1i, p2r, p2i) = ((ar + dr) / 2.0 + sr0, (ai + di) / 2.0 + si0, (ar + dr) / 2.0 - sr0, (ai + di) / 2.0 - si0);
            let d1 = (p1r - dr) * (p1r - dr) + (p1i - di) * (p1i - di);
            let d2 = (p2r - dr) * (p2r - dr) + (p2i - di) * (p2i - di);
            if d1 <= d2 {
                mr = p1r;
                mi = p1i;
            } else {
                mr = p2r;
                mi = p2i;
            }
        }
        for k in l..=hu {
            h.re[k * n + k] -= mr;
            h.im[k * n + k] -= mi;
        }
        let mut gs: Vec<(f64, f64, f64)> = Vec::with_capacity(hu - l);
        for k in l..hu {
            let (ar, ai, br, bi) = (h.re[k * n + k], h.im[k * n + k], h.re[(k + 1) * n + k], h.im[(k + 1) * n + k]);
            let aa = (ar * ar + ai * ai).sqrt();
            let r = (ar * ar + ai * ai + br * br + bi * bi).sqrt();
            let (c, sr, si);
            if r == 0.0 {
                c = 1.0;
                sr = 0.0;
                si = 0.0;
            } else if aa == 0.0 {
                c = 0.0;
                sr = br / r;
                si = -bi / r;
            } else {
                c = aa / r;
                let (ur, ui) = (ar / aa, ai / aa);
                sr = (ur * br + ui * bi) / r;
                si = (ui * br - ur * bi) / r;
            }
            gs.push((c, sr, si));
            for j in k..n {
                let (xr, xi, yr, yi) = (h.re[k * n + j], h.im[k * n + j], h.re[(k + 1) * n + j], h.im[(k + 1) * n + j]);
                h.re[k * n + j] = c * xr + sr * yr - si * yi;
                h.im[k * n + j] = c * xi + sr * yi + si * yr;
                h.re[(k + 1) * n + j] = -(sr * xr + si * xi) + c * yr;
                h.im[(k + 1) * n + j] = -(sr * xi - si * xr) + c * yi;
            }
        }
        for k in l..hu {
            let (c, sr, si) = gs[k - l];
            for (mm, rows) in [(&mut h, k + 2), (&mut zm, n)] {
                for i in 0..rows {
                    let (xr, xi, yr, yi) = (mm.re[i * n + k], mm.im[i * n + k], mm.re[i * n + k + 1], mm.im[i * n + k + 1]);
                    mm.re[i * n + k] = c * xr + sr * yr + si * yi;
                    mm.im[i * n + k] = c * xi + sr * yi - si * yr;
                    mm.re[i * n + k + 1] = -(sr * xr - si * xi) + c * yr;
                    mm.im[i * n + k + 1] = -(sr * xi + si * xr) + c * yi;
                }
            }
        }
        for k in l..=hu {
            h.re[k * n + k] += mr;
            h.im[k * n + k] += mi;
        }
    }
    let val: Vec<Z> = (0..n).map(|i| (h.re[i * n + i], h.im[i * n + i])).collect();
    let small = eps * norm.max(1e-300);
    let mut x = Mat::zeros(n, n);
    let mut xr = vec![0.0; n];
    let mut xi = vec![0.0; n];
    for k in (0..n).rev() {
        xr.iter_mut().for_each(|v| *v = 0.0);
        xi.iter_mut().for_each(|v| *v = 0.0);
        xr[k] = 1.0;
        for i in (0..k).rev() {
            let (mut sr, mut si) = (0.0, 0.0);
            for j in (i + 1)..=k {
                let (tr, ti) = (h.re[i * n + j], h.im[i * n + j]);
                sr += tr * xr[j] - ti * xi[j];
                si += tr * xi[j] + ti * xr[j];
            }
            let (mut dr, mut di) = (h.re[i * n + i] - val[k].0, h.im[i * n + i] - val[k].1);
            if dr.abs() + di.abs() < small {
                dr = small;
                di = 0.0;
            }
            let (qr, qi) = cdv(-sr, -si, dr, di);
            xr[i] = qr;
            xi[i] = qi;
        }
        let mut nn2 = 0.0;
        for i in 0..n {
            let (mut sr, mut si) = (0.0, 0.0);
            for j in 0..=k {
                let (zr, zi) = (zm.re[i * n + j], zm.im[i * n + j]);
                sr += zr * xr[j] - zi * xi[j];
                si += zr * xi[j] + zi * xr[j];
            }
            x.re[i * n + k] = sr;
            x.im[i * n + k] = si;
            nn2 += sr * sr + si * si;
        }
        let s = 1.0 / nn2.sqrt();
        for i in 0..n {
            x.re[i * n + k] *= s;
            x.im[i * n + k] *= s;
        }
    }
    Ok((val, x))
}

/// Fourier coefficients c_m (m = −2N…2N) of a centered ridge (value vr, width fill·Λ) in grooves (vg).
fn lamellar(vr: Z, vg: Z, fill: f64, n: usize) -> Vec<Z> {
    let ni = n as i64;
    (-2 * ni..=2 * ni)
        .map(|m| {
            if m == 0 {
                (vg.0 + fill * (vr.0 - vg.0), vg.1 + fill * (vr.1 - vg.1))
            } else {
                let mf = m as f64;
                let s = (std::f64::consts::PI * mf * fill).sin() / (std::f64::consts::PI * mf);
                ((vr.0 - vg.0) * s, (vr.1 - vg.1) * s)
            }
        })
        .collect()
}

/// Move a ridge from x = 0 to x = shift·Λ: c_m → c_m·e^{−2πi·m·shift}.
fn shift_coeffs(c: &mut [Z], shift: f64, n: usize) {
    let ni = n as i64;
    for (idx, z) in c.iter_mut().enumerate() {
        let m = idx as i64 - 2 * ni;
        if m == 0 {
            continue;
        }
        let a = -2.0 * std::f64::consts::PI * m as f64 * shift;
        let (co, si) = (a.cos(), a.sin());
        *z = (z.0 * co - z.1 * si, z.0 * si + z.1 * co);
    }
}

/// The slices of a grating's profile, from the incidence side: (fill, center shift as a
/// fraction of Λ, thickness as a fraction of the depth). One slice for a lamellar grating.
pub fn profile_slices(g: &Grating) -> Result<Vec<(f64, f64, f64)>, String> {
    let kind = g.profile.as_deref().unwrap_or("lamellar");
    let ns = g.slices.unwrap_or(16);
    if !(1..=200).contains(&ns) {
        return Err("grating slices must be between 1 and 200".into());
    }
    let nf = ns as f64;
    let u = |j: usize| (j as f64 + 0.5) / nf;
    Ok(match kind {
        "lamellar" | "polarization" => vec![(g.fill, 0.0, 1.0)],
        // sawtooth: the ridge grows from nothing at the tip to the full period at the base, against the wall at x = −Λ/2
        "blazed" => (0..ns).map(|j| (u(j), -0.5 + 0.5 * u(j), 1.0 / nf)).collect(),
        // surface h(x) = depth·(1 + cos Kx)/2: material where h > depth·(1 − u)
        "sinusoidal" => (0..ns).map(|j| ((1.0 - 2.0 * u(j)).clamp(-1.0, 1.0).acos() / std::f64::consts::PI, 0.0, 1.0 / nf)).collect(),
        "slanted" => {
            let t = g.slant_deg.unwrap_or(0.0).to_radians().tan() * g.depth_um / g.period_um;
            (0..ns).map(|j| (g.fill, (0.5 - u(j)) * t, 1.0 / nf)).collect()
        }
        other => return Err(format!("unknown grating profile '{other}' (lamellar, blazed, sinusoidal, slanted or polarization)")),
    })
}

/// Solve a grating of any profile: one lamellar layer goes to [`rcwa`], a sliced profile to [`rcwa_stack`].
pub fn rcwa_profile(g: &Grating, base: &Layer, inc: &[[Z; 2]]) -> Result<Solution, String> {
    let sl = profile_slices(g)?;
    if sl.len() == 1 && sl[0].1 == 0.0 {
        return rcwa(base, inc);
    }
    if base.pg || base.er_t.is_some() || base.eg_t.is_some() {
        return Err("blazed, sinusoidal and slanted profiles need isotropic ridge and groove media".into());
    }
    let ls: Vec<Layer> = sl.iter().map(|&(fill, shift, frac)| Layer { fill, shift, d: base.d * frac, ..*base }).collect();
    rcwa_stack(&ls, inc)
}

/// A stack of isotropic lamellar layers sharing the period, harmonics, incidence and outer media
/// (`ls[0]` faces region I). Enhanced transmittance-matrix recursion (Moharam et al., JOSA A 12,
/// 1077, 1995): from the substrate up, each layer's modes and the admittance Y below it give the
/// backward-mode ratio r = (V + YW)⁻¹(V − YW)X and the fields at its top F = W(I + Xr),
/// G = V(I − Xr); then Y = GF⁻¹. The incident side is solved as for one layer and the forward
/// amplitudes carried down: c_{l+1} = F_{l+1}⁻¹ W_l (X_l + r_l) c_l. One layer reduces to [`rcwa`].
pub fn rcwa_stack(ls: &[Layer], inc: &[[Z; 2]]) -> Result<Solution, String> {
    if ls.len() == 1 {
        return rcwa(&ls[0], inc);
    }
    let g = &ls[0];
    let nh = g.n;
    let m = 2 * nh + 1;
    let m2 = 2 * m;
    let ky = g.ky0;
    let kx: Vec<f64> = (-(nh as i64)..=nh as i64).map(|o| g.kx0 + o as f64 * g.ratio).collect();
    let kz_of = |e: Z| -> Vec<Z> { kx.iter().map(|x| kz_branch(e.0 - x * x - ky * ky, e.1)).collect() };
    let q_homo = |e: Z| -> Mat {
        let mut q = Mat::zeros(m2, m2);
        for i in 0..m {
            q.re[i * m2 + i] = ky * kx[i];
            q.re[i * m2 + m + i] = e.0 - kx[i] * kx[i];
            q.im[i * m2 + m + i] = e.1;
            q.re[(m + i) * m2 + i] = ky * ky - e.0;
            q.im[(m + i) * m2 + i] = -e.1;
            q.re[(m + i) * m2 + m + i] = -ky * kx[i];
        }
        q
    };
    let v_of = |q: &Mat, w: &Mat, qz: &[Z]| -> Mat {
        let qw = q.mul(w);
        let mut v = Mat::zeros(m2, m2);
        for j in 0..m2 {
            let (ir, ii) = cinv(qz[j]);
            let (fr, fi) = (ii, -ir);
            for i in 0..m2 {
                let (a, b) = (qw.re[i * m2 + j], qw.im[i * m2 + j]);
                v.re[i * m2 + j] = a * fr - b * fi;
                v.im[i * m2 + j] = a * fi + b * fr;
            }
        }
        v
    };
    let k1 = kz_of(g.eps1);
    let k2 = kz_of(g.eps2);
    let q1: Vec<Z> = k1.iter().chain(k1.iter()).copied().collect();
    let q2: Vec<Z> = k2.iter().chain(k2.iter()).copied().collect();
    let i2 = Mat::eye(m2);
    let v1 = v_of(&q_homo(g.eps1), &i2, &q1);
    let v2 = v_of(&q_homo(g.eps2), &i2, &q2);
    // modes of one layer: W, V and q
    let modes = |l: &Layer| -> Result<(Mat, Mat, Vec<Z>), String> {
        let same = l.er.0 == l.eg.0 && l.er.1 == l.eg.1;
        if !(l.fill > 0.0 && l.fill < 1.0) || same {
            let e = if l.fill >= 1.0 || same { l.er } else { l.eg };
            let kq = kz_of(e);
            let qq: Vec<Z> = kq.iter().chain(kq.iter()).copied().collect();
            return Ok((i2.clone(), v_of(&q_homo(e), &i2, &qq), qq));
        }
        let mut ce = lamellar(l.er, l.eg, l.fill, nh);
        let mut ci = lamellar(cinv(l.er), cinv(l.eg), l.fill, nh);
        if l.shift != 0.0 {
            shift_coeffs(&mut ce, l.shift, nh);
            shift_coeffs(&mut ci, l.shift, nh);
        }
        let mut em = Mat::zeros(m, m);
        let mut am = Mat::zeros(m, m);
        for i in 0..m {
            for j in 0..m {
                let idx = i + 2 * nh - j;
                em.re[i * m + j] = ce[idx].0;
                em.im[i * m + j] = ce[idx].1;
                am.re[i * m + j] = ci[idx].0;
                am.im[i * m + j] = ci[idx].1;
            }
        }
        let zmat = solve(&em, &Mat::eye(m))?;
        let exx = solve(&am, &Mat::eye(m))?;
        let mut p = Mat::zeros(m2, m2);
        let mut qm = Mat::zeros(m2, m2);
        for i in 0..m {
            for j in 0..m {
                let (zr, zi) = (zmat.re[i * m + j], zmat.im[i * m + j]);
                let d = if i == j { 1.0 } else { 0.0 };
                p.re[i * m2 + j] = ky * kx[i] * zr;
                p.im[i * m2 + j] = ky * kx[i] * zi;
                p.re[i * m2 + m + j] = d - kx[i] * zr * kx[j];
                p.im[i * m2 + m + j] = -kx[i] * zi * kx[j];
                p.re[(m + i) * m2 + j] = ky * ky * zr - d;
                p.im[(m + i) * m2 + j] = ky * ky * zi;
                p.re[(m + i) * m2 + m + j] = -ky * zr * kx[j];
                p.im[(m + i) * m2 + m + j] = -ky * zi * kx[j];
                qm.re[i * m2 + j] = d * ky * kx[i];
                qm.re[i * m2 + m + j] = em.re[i * m + j] - d * kx[i] * kx[i];
                qm.im[i * m2 + m + j] = em.im[i * m + j];
                qm.re[(m + i) * m2 + j] = d * ky * ky - exx.re[i * m + j];
                qm.im[(m + i) * m2 + j] = -exx.im[i * m + j];
                qm.re[(m + i) * m2 + m + j] = -d * ky * kx[i];
            }
        }
        let (val, vec) = eig(&p.mul(&qm))?;
        let qq: Vec<Z> = val.iter().map(|z| kz_branch(-z.0, -z.1)).collect();
        let v = v_of(&qm, &vec, &qq);
        Ok((vec, v, qq))
    };
    // from the substrate up
    let mut y = v2.clone();
    let mut st: Vec<(Mat, Vec<Z>, Mat, Mat, Mat)> = Vec::with_capacity(ls.len()); // W, X, r, F, G
    for l in ls.iter().rev() {
        let (w, v, q) = modes(l)?;
        let x: Vec<Z> = q
            .iter()
            .map(|z| {
                let a = (-z.1 * l.d).exp();
                (a * (z.0 * l.d).cos(), a * (z.0 * l.d).sin())
            })
            .collect();
        let yw = y.mul(&w);
        let rl = v.add(&yw, 1.0);
        let mut rr = v.add(&yw, -1.0);
        for i in 0..m2 {
            for j in 0..m2 {
                let (a, b) = (rr.re[i * m2 + j], rr.im[i * m2 + j]);
                let xx = x[j];
                rr.re[i * m2 + j] = a * xx.0 - b * xx.1;
                rr.im[i * m2 + j] = a * xx.1 + b * xx.0;
            }
        }
        let r = solve(&rl, &rr)?;
        let mut xr = Mat::zeros(m2, m2);
        for i in 0..m2 {
            for j in 0..m2 {
                let (a, b) = (r.re[i * m2 + j], r.im[i * m2 + j]);
                let xx = x[i];
                xr.re[i * m2 + j] = a * xx.0 - b * xx.1;
                xr.im[i * m2 + j] = a * xx.1 + b * xx.0;
            }
        }
        let f = w.mul(&i2.add(&xr, 1.0));
        let gm = v.mul(&i2.add(&xr, -1.0));
        y = gm.mul(&solve(&f, &i2)?);
        st.push((w, x, r, f, gm));
    }
    st.reverse();
    let (_, _, _, f1, g1) = &st[0];
    let s = g1.add(&v1.mul(f1), 1.0);
    let ni = inc.len();
    let mut a = Mat::zeros(m2, ni);
    for (c, e) in inc.iter().enumerate() {
        a.re[nh * ni + c] = e[0].0;
        a.im[nh * ni + c] = e[0].1;
        a.re[(m + nh) * ni + c] = e[1].0;
        a.im[(m + nh) * ni + c] = e[1].1;
    }
    let mut rhs = v1.mul(&a);
    for i in 0..rhs.re.len() {
        rhs.re[i] *= 2.0;
        rhs.im[i] *= 2.0;
    }
    let mut cp = solve(&s, &rhs)?;
    let refl_m = f1.mul(&cp).add(&a, -1.0);
    let mut t = Mat::zeros(m2, ni);
    for (li, (w, x, r, _, _)) in st.iter().enumerate() {
        let cm = r.mul(&cp);
        let mut xc = Mat::zeros(m2, ni);
        for i in 0..m2 {
            for c in 0..ni {
                let (u, vv) = (cp.re[i * ni + c], cp.im[i * ni + c]);
                let xx = x[i];
                xc.re[i * ni + c] = u * xx.0 - vv * xx.1 + cm.re[i * ni + c];
                xc.im[i * ni + c] = u * xx.1 + vv * xx.0 + cm.im[i * ni + c];
            }
        }
        let e_bottom = w.mul(&xc);
        if li + 1 < st.len() {
            cp = solve(&st[li + 1].3, &e_bottom)?;
        } else {
            t = e_bottom;
        }
    }
    let pick = |mx: &Mat, c: usize| -> Vec<[Z; 2]> { (0..m).map(|i| [(mx.re[i * ni + c], mx.im[i * ni + c]), (mx.re[(m + i) * ni + c], mx.im[(m + i) * ni + c])]).collect() };
    Ok(Solution {
        n: nh,
        kx: kx.clone(),
        ky,
        k1,
        k2,
        refl: (0..ni).map(|c| pick(&refl_m, c)).collect(),
        trans: (0..ni).map(|c| pick(&t, c)).collect(),
    })
}

/// One lamellar layer.
#[derive(Clone, Copy, Debug)]
pub struct Layer {
    pub n: usize,
    pub kx0: f64,
    pub ky0: f64,
    /// λ/Λ.
    pub ratio: f64,
    /// k₀·depth.
    pub d: f64,
    pub fill: f64,
    /// Center of the ridge as a fraction of the period (0: centered on x = 0).
    pub shift: f64,
    pub er: Z,
    pub eg: Z,
    pub eps1: Z,
    pub eps2: Z,
    pub er_t: Option<T3>,
    pub eg_t: Option<T3>,
    pub pg: bool,
}

/// Reflected and transmitted tangential amplitudes `[Ex, Ey]` of every order,
/// per incident field, and the kz of every order in regions I and II.
#[derive(Clone, Debug)]
pub struct Solution {
    pub n: usize,
    pub kx: Vec<f64>,
    pub ky: f64,
    pub k1: Vec<Z>,
    pub k2: Vec<Z>,
    pub refl: Vec<Vec<[Z; 2]>>,
    pub trans: Vec<Vec<[Z; 2]>>,
}

pub fn rcwa(g: &Layer, inc: &[[Z; 2]]) -> Result<Solution, String> {
    if g.pg || g.er_t.is_some() || g.eg_t.is_some() {
        return rcwa_aniso(g, inc);
    }
    let nh = g.n;
    let m = 2 * nh + 1;
    let m2 = 2 * m;
    let ky = g.ky0;
    let kx: Vec<f64> = (-(nh as i64)..=nh as i64).map(|o| g.kx0 + o as f64 * g.ratio).collect();
    let same = g.er.0 == g.eg.0 && g.er.1 == g.eg.1;
    let homo = !(g.fill > 0.0 && g.fill < 1.0) || same;
    let kz_of = |e: Z| -> Vec<Z> { kx.iter().map(|x| kz_branch(e.0 - x * x - ky * ky, e.1)).collect() };
    let q_homo = |e: Z| -> Mat {
        let mut q = Mat::zeros(m2, m2);
        for i in 0..m {
            q.re[i * m2 + i] = ky * kx[i];
            q.re[i * m2 + m + i] = e.0 - kx[i] * kx[i];
            q.im[i * m2 + m + i] = e.1;
            q.re[(m + i) * m2 + i] = ky * ky - e.0;
            q.im[(m + i) * m2 + i] = -e.1;
            q.re[(m + i) * m2 + m + i] = -ky * kx[i];
        }
        q
    };
    let v_of = |q: &Mat, w: &Mat, qz: &[Z]| -> Mat {
        let qw = q.mul(w);
        let mut v = Mat::zeros(m2, m2);
        for j in 0..m2 {
            let (ir, ii) = cinv(qz[j]);
            let (fr, fi) = (ii, -ir);
            for i in 0..m2 {
                let (a, b) = (qw.re[i * m2 + j], qw.im[i * m2 + j]);
                v.re[i * m2 + j] = a * fr - b * fi;
                v.im[i * m2 + j] = a * fi + b * fr;
            }
        }
        v
    };
    let k1 = kz_of(g.eps1);
    let k2 = kz_of(g.eps2);
    let q1: Vec<Z> = k1.iter().chain(k1.iter()).copied().collect();
    let q2: Vec<Z> = k2.iter().chain(k2.iter()).copied().collect();
    let i2 = Mat::eye(m2);
    let v1 = v_of(&q_homo(g.eps1), &i2, &q1);
    let v2 = v_of(&q_homo(g.eps2), &i2, &q2);
    let (w, v, q): (Mat, Mat, Vec<Z>);
    if homo {
        let e = if g.fill >= 1.0 || same { g.er } else { g.eg };
        let kq = kz_of(e);
        let qq: Vec<Z> = kq.iter().chain(kq.iter()).copied().collect();
        v = v_of(&q_homo(e), &i2, &qq);
        w = i2.clone();
        q = qq;
    } else {
        let mut ce = lamellar(g.er, g.eg, g.fill, nh);
        let mut ci = lamellar(cinv(g.er), cinv(g.eg), g.fill, nh);
        if g.shift != 0.0 {
            shift_coeffs(&mut ce, g.shift, nh);
            shift_coeffs(&mut ci, g.shift, nh);
        }
        let mut em = Mat::zeros(m, m);
        let mut am = Mat::zeros(m, m);
        for i in 0..m {
            for j in 0..m {
                let idx = i + 2 * nh - j;
                em.re[i * m + j] = ce[idx].0;
                em.im[i * m + j] = ce[idx].1;
                am.re[i * m + j] = ci[idx].0;
                am.im[i * m + j] = ci[idx].1;
            }
        }
        let zmat = solve(&em, &Mat::eye(m))?;
        let exx = solve(&am, &Mat::eye(m))?;
        let mut p = Mat::zeros(m2, m2);
        let mut qm = Mat::zeros(m2, m2);
        for i in 0..m {
            for j in 0..m {
                let (zr, zi) = (zmat.re[i * m + j], zmat.im[i * m + j]);
                let d = if i == j { 1.0 } else { 0.0 };
                p.re[i * m2 + j] = ky * kx[i] * zr;
                p.im[i * m2 + j] = ky * kx[i] * zi;
                p.re[i * m2 + m + j] = d - kx[i] * zr * kx[j];
                p.im[i * m2 + m + j] = -kx[i] * zi * kx[j];
                p.re[(m + i) * m2 + j] = ky * ky * zr - d;
                p.im[(m + i) * m2 + j] = ky * ky * zi;
                p.re[(m + i) * m2 + m + j] = -ky * zr * kx[j];
                p.im[(m + i) * m2 + m + j] = -ky * zi * kx[j];
                qm.re[i * m2 + j] = d * ky * kx[i];
                qm.re[i * m2 + m + j] = em.re[i * m + j] - d * kx[i] * kx[i];
                qm.im[i * m2 + m + j] = em.im[i * m + j];
                qm.re[(m + i) * m2 + j] = d * ky * ky - exx.re[i * m + j];
                qm.im[(m + i) * m2 + j] = -exx.im[i * m + j];
                qm.re[(m + i) * m2 + m + j] = -d * ky * kx[i];
            }
        }
        let (val, vec) = eig(&p.mul(&qm))?;
        let qq: Vec<Z> = val.iter().map(|z| kz_branch(-z.0, -z.1)).collect();
        v = v_of(&qm, &vec, &qq);
        w = vec;
        q = qq;
    }
    let x: Vec<Z> = q
        .iter()
        .map(|z| {
            let a = (-z.1 * g.d).exp();
            (a * (z.0 * g.d).cos(), a * (z.0 * g.d).sin())
        })
        .collect();
    let v2w = v2.mul(&w);
    let rl = v.add(&v2w, 1.0);
    let mut rr = v.add(&v2w, -1.0);
    for i in 0..m2 {
        for j in 0..m2 {
            let (a, b) = (rr.re[i * m2 + j], rr.im[i * m2 + j]);
            let xx = x[j];
            rr.re[i * m2 + j] = a * xx.0 - b * xx.1;
            rr.im[i * m2 + j] = a * xx.1 + b * xx.0;
        }
    }
    let r = solve(&rl, &rr)?;
    let mut xr = Mat::zeros(m2, m2);
    for i in 0..m2 {
        for j in 0..m2 {
            let (a, b) = (r.re[i * m2 + j], r.im[i * m2 + j]);
            let xx = x[i];
            xr.re[i * m2 + j] = a * xx.0 - b * xx.1;
            xr.im[i * m2 + j] = a * xx.1 + b * xx.0;
        }
    }
    let f = w.mul(&i2.add(&xr, 1.0));
    let gm = v.mul(&i2.add(&xr, -1.0));
    let s = gm.add(&v1.mul(&f), 1.0);
    let ni = inc.len();
    let mut a = Mat::zeros(m2, ni);
    for (c, e) in inc.iter().enumerate() {
        a.re[nh * ni + c] = e[0].0;
        a.im[nh * ni + c] = e[0].1;
        a.re[(m + nh) * ni + c] = e[1].0;
        a.im[(m + nh) * ni + c] = e[1].1;
    }
    let mut rhs = v1.mul(&a);
    for i in 0..rhs.re.len() {
        rhs.re[i] *= 2.0;
        rhs.im[i] *= 2.0;
    }
    let cp = solve(&s, &rhs)?;
    let refl_m = f.mul(&cp).add(&a, -1.0);
    let cm = r.mul(&cp);
    let mut xc = Mat::zeros(m2, ni);
    for i in 0..m2 {
        for c in 0..ni {
            let (u, vv) = (cp.re[i * ni + c], cp.im[i * ni + c]);
            let xx = x[i];
            xc.re[i * ni + c] = u * xx.0 - vv * xx.1 + cm.re[i * ni + c];
            xc.im[i * ni + c] = u * xx.1 + vv * xx.0 + cm.im[i * ni + c];
        }
    }
    let t = w.mul(&xc);
    let pick = |mx: &Mat, c: usize| -> Vec<[Z; 2]> { (0..m).map(|i| [(mx.re[i * ni + c], mx.im[i * ni + c]), (mx.re[(m + i) * ni + c], mx.im[(m + i) * ni + c])]).collect() };
    Ok(Solution {
        n: nh,
        kx: kx.clone(),
        ky,
        k1,
        k2,
        refl: (0..ni).map(|c| pick(&refl_m, c)).collect(),
        trans: (0..ni).map(|c| pick(&t, c)).collect(),
    })
}

fn iso_t(e: Z) -> T3 {
    let z = (0.0, 0.0);
    [[e, z, z], [z, e, z], [z, z, e]]
}

/// Li's rule functions for a tensor (see `anisotropic layers` below): 1/εxx, εxy/εxx, εxz/εxx,
/// εyx/εxx, εzx/εxx, εyy − εyx·εxy/εxx, εyz − εyx·εxz/εxx, εzy − εzx·εxy/εxx, εzz − εzx·εxz/εxx.
fn li_funcs(t: &T3) -> [Z; 9] {
    let ix = cinv(t[0][0]);
    let d = |a: Z| cmul(a, ix);
    let (fxy, fxz, fyx, fzx) = (d(t[0][1]), d(t[0][2]), d(t[1][0]), d(t[2][0]));
    let sb = |a: Z, b: Z, c2: Z| {
        let p = cmul(b, c2);
        (a.0 - p.0, a.1 - p.1)
    };
    [ix, fxy, fxz, fyx, fzx, sb(t[1][1], fyx, t[0][1]), sb(t[1][2], fyx, t[0][2]), sb(t[2][1], fzx, t[0][1]), sb(t[2][2], fzx, t[0][2])]
}

/// Fourier coefficients (m = −2N…2N) of the nine functions.
fn aniso_fourier(g: &Layer, n: usize) -> Vec<Vec<Z>> {
    let ni = n as i64;
    if g.pg {
        let s_n = 512usize;
        let t0 = g.er_t.unwrap_or_else(|| iso_t(g.er));
        let mut acc = vec![vec![(0.0f64, 0.0f64); 4 * n + 1]; 9];
        for s in 0..s_n {
            let th = std::f64::consts::PI * s as f64 / s_n as f64;
            let (c, sn) = (th.cos(), th.sin());
            let r = [[c, -sn, 0.0], [sn, c, 0.0], [0.0, 0.0, 1.0]];
            let mut t = [[(0.0, 0.0); 3]; 3];
            for i in 0..3 {
                for j in 0..3 {
                    let (mut re, mut im) = (0.0, 0.0);
                    for k in 0..3 {
                        for l in 0..3 {
                            let w = r[i][k] * r[j][l];
                            re += w * t0[k][l].0;
                            im += w * t0[k][l].1;
                        }
                    }
                    t[i][j] = (re, im);
                }
            }
            let f = li_funcs(&t);
            for m in -2 * ni..=2 * ni {
                let a = -2.0 * std::f64::consts::PI * m as f64 * s as f64 / s_n as f64;
                let (cr, ci) = (a.cos(), a.sin());
                let q = (m + 2 * ni) as usize;
                for (ff, fv) in f.iter().enumerate() {
                    acc[ff][q].0 += (fv.0 * cr - fv.1 * ci) / s_n as f64;
                    acc[ff][q].1 += (fv.0 * ci + fv.1 * cr) / s_n as f64;
                }
            }
        }
        return acc;
    }
    let fr = li_funcs(&g.er_t.unwrap_or_else(|| iso_t(g.er)));
    let fg = li_funcs(&g.eg_t.unwrap_or_else(|| iso_t(g.eg)));
    (0..9).map(|f| lamellar(fr[f], fg[f], g.fill, n)).collect()
}

/// RCWA of an anisotropic layer: `d[ex, ey, hx, hy]/dz = M [ex, ey, hx, hy]` with the permittivity
/// blocks of Li's rule for general tensors (L. Li, J. Opt. A 5, 345 (2003)); the 4·(2N+1) modes are
/// split into forward (Im q > 0, or q > 0 when real) and backward ones (mirrors rcwaAniso in engine.js).
fn rcwa_aniso(g: &Layer, inc: &[[Z; 2]]) -> Result<Solution, String> {
    let nh = g.n;
    let m = 2 * nh + 1;
    let m2 = 2 * m;
    let m4 = 4 * m;
    let ky = g.ky0;
    let kx: Vec<f64> = (-(nh as i64)..=nh as i64).map(|o| g.kx0 + o as f64 * g.ratio).collect();
    let fc = aniso_fourier(g, nh);
    let toe = |c: &Vec<Z>| -> Mat {
        let mut t = Mat::zeros(m, m);
        for i in 0..m {
            for j in 0..m {
                let z = c[i + 2 * nh - j];
                t.re[i * m + j] = z.0;
                t.im[i * m + j] = z.1;
            }
        }
        t
    };
    let tm: Vec<Mat> = fc.iter().map(toe).collect();
    let (tix, txy, txz, tyx, tzx, tyy, tyz, tzy, tzz) = (&tm[0], &tm[1], &tm[2], &tm[3], &tm[4], &tm[5], &tm[6], &tm[7], &tm[8]);
    let exx = solve(tix, &Mat::eye(m))?;
    let exy = exx.mul(txy);
    let exz = exx.mul(txz);
    let eyx = tyx.mul(&exx);
    let ezx = tzx.mul(&exx);
    let eyy = tyy.add(&eyx.mul(txy), 1.0);
    let eyz = tyz.add(&eyx.mul(txz), 1.0);
    let ezy = tzy.add(&ezx.mul(txy), 1.0);
    let ezz = tzz.add(&ezx.mul(txz), 1.0);
    let zi = solve(&ezz, &Mat::eye(m))?;
    let neg = |a: &Mat| {
        let mut b = Mat::zeros(a.r, a.c);
        for i in 0..a.re.len() {
            b.re[i] = -a.re[i];
            b.im[i] = -a.im[i];
        }
        b
    };
    let aex = neg(&zi.mul(&ezx));
    let aey = neg(&zi.mul(&ezy));
    let mut ahx = Mat::zeros(m, m);
    let mut ahy = Mat::zeros(m, m);
    for i in 0..m {
        for j in 0..m {
            let (zr, zim) = (zi.re[i * m + j], zi.im[i * m + j]);
            ahx.re[i * m + j] = ky * zim;
            ahx.im[i * m + j] = -ky * zr;
            ahy.re[i * m + j] = -zim * kx[j];
            ahy.im[i * m + j] = zr * kx[j];
        }
    }
    let a_s = [&aex, &aey, &ahx, &ahy];
    let mut mx = Mat::zeros(m4, m4);
    let mut put = |bi: usize, bj: usize, f: &dyn Fn(usize, usize) -> Z| {
        for i in 0..m {
            for j in 0..m {
                let (re, im) = f(i, j);
                mx.re[(bi * m + i) * m4 + bj * m + j] = re;
                mx.im[(bi * m + i) * m4 + bj * m + j] = im;
            }
        }
    };
    for b in 0..4 {
        let a = a_s[b];
        put(0, b, &|i, j| {
            let (ar, ai) = (a.re[i * m + j], a.im[i * m + j]);
            (-kx[i] * ai + if b == 3 && i == j { 1.0 } else { 0.0 }, kx[i] * ar)
        });
        put(1, b, &|i, j| {
            let (ar, ai) = (a.re[i * m + j], a.im[i * m + j]);
            (-ky * ai - if b == 2 && i == j { 1.0 } else { 0.0 }, ky * ar)
        });
    }
    let eyz_a: Vec<Mat> = a_s.iter().map(|a| eyz.mul(a)).collect();
    let exz_a: Vec<Mat> = a_s.iter().map(|a| exz.mul(a)).collect();
    let dg = |i: usize, j: usize, v: f64| if i == j { v } else { 0.0 };
    put(2, 0, &|i, j| (eyx.re[i * m + j] + dg(i, j, ky * kx[i]) + eyz_a[0].re[i * m + j], eyx.im[i * m + j] + eyz_a[0].im[i * m + j]));
    put(2, 1, &|i, j| (eyy.re[i * m + j] - dg(i, j, kx[i] * kx[i]) + eyz_a[1].re[i * m + j], eyy.im[i * m + j] + eyz_a[1].im[i * m + j]));
    put(2, 2, &|i, j| (eyz_a[2].re[i * m + j], eyz_a[2].im[i * m + j]));
    put(2, 3, &|i, j| (eyz_a[3].re[i * m + j], eyz_a[3].im[i * m + j]));
    put(3, 0, &|i, j| (dg(i, j, ky * ky) - exx.re[i * m + j] - exz_a[0].re[i * m + j], -exx.im[i * m + j] - exz_a[0].im[i * m + j]));
    put(3, 1, &|i, j| (-dg(i, j, ky * kx[i]) - exy.re[i * m + j] - exz_a[1].re[i * m + j], -exy.im[i * m + j] - exz_a[1].im[i * m + j]));
    put(3, 2, &|i, j| (-exz_a[2].re[i * m + j], -exz_a[2].im[i * m + j]));
    put(3, 3, &|i, j| (-exz_a[3].re[i * m + j], -exz_a[3].im[i * m + j]));
    let (val, vec) = eig(&mx)?;
    let mut fw = vec![];
    let mut bw = vec![];
    let mut q = vec![];
    for (j, l) in val.iter().enumerate() {
        let (qr, qi) = (l.1, -l.0);
        let mm = (qr * qr + qi * qi).sqrt();
        q.push((qr, qi));
        let forward = if qi.abs() <= 1e-9 * mm { qr > 0.0 } else { qi > 0.0 };
        if forward {
            fw.push(j);
        } else {
            bw.push(j);
        }
    }
    if fw.len() != m2 {
        return Err("could not separate forward and backward modes in the anisotropic layer".into());
    }
    let sub = |cols: &[usize], top: usize| -> Mat {
        let mut a = Mat::zeros(m2, m2);
        for (jj, &cc) in cols.iter().enumerate() {
            for i in 0..m2 {
                a.re[i * m2 + jj] = vec.re[(i + top) * m4 + cc];
                a.im[i * m2 + jj] = vec.im[(i + top) * m4 + cc];
            }
        }
        a
    };
    let (wp, vp, wm, vm) = (sub(&fw, 0), sub(&fw, m2), sub(&bw, 0), sub(&bw, m2));
    let ex = |z: Z, sg: f64| {
        let a = (-sg * z.1 * g.d).exp();
        (a * (sg * z.0 * g.d).cos(), a * (sg * z.0 * g.d).sin())
    };
    let xp: Vec<Z> = fw.iter().map(|&j| ex(q[j], 1.0)).collect();
    let xm: Vec<Z> = bw.iter().map(|&j| ex(q[j], -1.0)).collect();
    let kz_of = |e: Z| -> Vec<Z> { kx.iter().map(|x| kz_branch(e.0 - x * x - ky * ky, e.1)).collect() };
    let v_homo = |e: Z, kz: &[Z]| -> Mat {
        let mut qh = Mat::zeros(m2, m2);
        for i in 0..m {
            qh.re[i * m2 + i] = ky * kx[i];
            qh.re[i * m2 + m + i] = e.0 - kx[i] * kx[i];
            qh.im[i * m2 + m + i] = e.1;
            qh.re[(m + i) * m2 + i] = ky * ky - e.0;
            qh.im[(m + i) * m2 + i] = -e.1;
            qh.re[(m + i) * m2 + m + i] = -ky * kx[i];
        }
        let mut v = Mat::zeros(m2, m2);
        for j in 0..m2 {
            let (ir, ii) = cinv(kz[j % m]);
            let (fr, fi) = (ii, -ir);
            for i in 0..m2 {
                let (a, b) = (qh.re[i * m2 + j], qh.im[i * m2 + j]);
                v.re[i * m2 + j] = a * fr - b * fi;
                v.im[i * m2 + j] = a * fi + b * fr;
            }
        }
        v
    };
    let k1 = kz_of(g.eps1);
    let k2 = kz_of(g.eps2);
    let v1 = v_homo(g.eps1, &k1);
    let v2 = v_homo(g.eps2, &k2);
    let scale_cols = |a: &Mat, x: &[Z]| {
        let mut b = Mat::zeros(a.r, a.c);
        for i in 0..a.r {
            for j in 0..a.c {
                let (p, qq) = (a.re[i * a.c + j], a.im[i * a.c + j]);
                b.re[i * a.c + j] = p * x[j].0 - qq * x[j].1;
                b.im[i * a.c + j] = p * x[j].1 + qq * x[j].0;
            }
        }
        b
    };
    let scale_rows = |a: &Mat, x: &[Z]| {
        let mut b = Mat::zeros(a.r, a.c);
        for i in 0..a.r {
            for j in 0..a.c {
                let (p, qq) = (a.re[i * a.c + j], a.im[i * a.c + j]);
                b.re[i * a.c + j] = p * x[i].0 - qq * x[i].1;
                b.im[i * a.c + j] = p * x[i].1 + qq * x[i].0;
            }
        }
        b
    };
    let r = solve(&vm.add(&v2.mul(&wm), -1.0), &scale_cols(&v2.mul(&wp).add(&vp, -1.0), &xp))?;
    let xr = scale_rows(&r, &xm);
    let f = wp.add(&wm.mul(&xr), 1.0);
    let gm = vp.add(&vm.mul(&xr), 1.0);
    let s = gm.add(&v1.mul(&f), 1.0);
    let ni = inc.len();
    let mut a = Mat::zeros(m2, ni);
    for (c, e) in inc.iter().enumerate() {
        a.re[nh * ni + c] = e[0].0;
        a.im[nh * ni + c] = e[0].1;
        a.re[(m + nh) * ni + c] = e[1].0;
        a.im[(m + nh) * ni + c] = e[1].1;
    }
    let mut rhs = v1.mul(&a);
    for i in 0..rhs.re.len() {
        rhs.re[i] *= 2.0;
        rhs.im[i] *= 2.0;
    }
    let cp = solve(&s, &rhs)?;
    let refl_m = f.mul(&cp).add(&a, -1.0);
    let cm = r.mul(&cp);
    let t = wp.mul(&scale_rows(&cp, &xp)).add(&wm.mul(&cm), 1.0);
    let pick = |mx: &Mat, c: usize| -> Vec<[Z; 2]> { (0..m).map(|i| [(mx.re[i * ni + c], mx.im[i * ni + c]), (mx.re[(m + i) * ni + c], mx.im[(m + i) * ni + c])]).collect() };
    Ok(Solution { n: nh, kx: kx.clone(), ky, k1, k2, refl: (0..ni).map(|c| pick(&refl_m, c)).collect(), trans: (0..ni).map(|c| pick(&t, c)).collect() })
}
