//! Depolarizing surfaces traced by spectral decomposition of the Mueller matrix.
//!
//! L. Martinez, "Polarization ray tracing of depolarizing elements via spectral
//! decomposition" (2026), after S. R. Cloude, Optik 75, 26 (1986); J. J. Gil &
//! I. San José, Opt. Lett. 44, 5715 (2019); G. Yun, K. Crabtree & R. A. Chipman,
//! Appl. Opt. 50, 2855 (2011); H. Zhang et al., Opt. Express 25, 26973 (2017).
//!
//! 1. **Decompose.** The covariance (coherency) matrix `H = ⟨vec J vec J†⟩` of a
//!    Mueller matrix `M = A (J⊗J*) A⁻¹` is the index reshuffle of `N = A⁻¹ M A`:
//!    `H₍ac₎₍bd₎ = N₍ab₎₍cd₎`, equivalently `H = ½ Σ m_kl σ_k ⊗ σ_l*` with σ₀ = I,
//!    σ₁ = diag(1, −1), σ₂ = [[0, 1], [1, 0]] and — for this engine's Stokes
//!    convention, S₃ > 0 for (1, −i)/√2 — σ₃ = [[0, i], [−i, 0]]. `vec J =
//!    (j₁₁, j₁₂, j₂₁, j₂₂)`, so `tr H = 2 m₀₀`. `H` is Hermitian; `M` is physical iff
//!    `H ⪰ 0`. Diagonalising `H = Σ λᵢ cᵢcᵢ†` gives `Jᵢ = √λᵢ unvec(cᵢ)` (row by
//!    row) and `M = Σ M(Jᵢ)`. Negative eigenvalues (measurement noise) are
//!    clipped (Cloude filtering) and reported; components below 1e-12 λ_max are
//!    dropped.
//! 2. **Embed.** `combine: "after"` (default) applies the depolarizer in the
//!    surface's outgoing `(s′, p′)` frame after the interface (Fresnel, coating
//!    or crystal) response: `P_d,i = O_out Ĵᵢ O_outᵀ · P_d`. `combine: "replace"`
//!    makes `M` the whole in→out response of the surface, with `M` defined from
//!    the incident `(s, p)` to the outgoing `(s′, p′)` frame: `P_d,i = O_out Ĵᵢ O_inᵀ`
//!    (the surface's own amplitude and flux factor are not used: `M` is radiometric).
//!
//!    `frame: "global"` uses the transverse bases x′ = global x ⟂ k, y′ = k × x′
//!    of k_in and k_out instead of the interaction's (s, p) bases.
//! 3. **Trace.** Every component follows the same geometric ray:
//!    `P_tot,i = A P_d,i B`. With K depolarizing hits, one component per surface
//!    is chosen in every combination (≤ 4ᴷ, limited to [`MAX_COMPONENTS`]).
//! 4. **Recombine in 3-D.** `Φ_out = Σ P_tot,i Φ_in P_tot,i†`, `Z = Σ P_tot,i ⊗ P_tot,i*`.
//! 5. **Or as a Mueller matrix.** `M_tot = Σ M([x̂′ₒ ŷ′ₒ]ᵀ P_tot,i [x̂′ᵢ ŷ′ᵢ])`.
//!
//! A single ray path reproduces Mueller calculus exactly; the phase of each
//! component is irrelevant there. Coherent sums across rays (Jones pupil →
//! PSF) use the same decomposition at every ray, i.e. the *shared-mode* model
//! of a whole-element fluctuation: valid for temporal/spectral/angular
//! averaging of a spatially smooth element, not for spatially uncorrelated
//! scatter (see the paper, §5).
use crate::math::*;
use crate::polarization::{jones_to_mueller, Mueller};
use crate::prt::{transverse_basis, Basis};
use crate::ray::RayPath;
use nalgebra::{Matrix4, Vector4};
use serde::{Deserialize, Serialize};

pub type CM4 = Matrix4<C>;
pub const MAX_COMPONENTS: usize = 256;

/// A depolarizing surface property.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Depolarizer {
    /// Mueller matrix, rows of four.
    pub mueller: [[f64; 4]; 4],
    /// `"after"` (default): applied after the interface response, in the outgoing
    /// frame. `"replace"`: the whole in→out response of the surface.
    #[serde(default)]
    pub combine: String,
    /// Frame the matrix is given in: `"sp"` (default) the local `(s, p)` / `(s′, p′)`
    /// bases of the interaction; `"global"` the transverse bases x′ = global x ⟂ k,
    /// y′ = k × x′ (as the Jones pupil). Single rays give the same answer for a
    /// rotation-invariant M; coherent sums across the pupil (PSF) assume the
    /// components are shared in this frame.
    #[serde(default)]
    pub frame: String,
    /// Correlation of the element across the pupil (None: shared modes, fully correlated).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub correlation: Option<Correlation>,
}

/// Partially correlated depolarizer (Martinez §5): the two-point covariance
/// between rays m and n meeting the surface at r_m and r_n is
/// `W⁽ᵐⁿ⁾ = vec⟨J⟩ vec⟨J⟩† + ρ(|r_m − r_n|) (H − vec⟨J⟩ vec⟨J⟩†)`,
/// `ρ(d) = exp(−d²/2ℓ²)` (a Gaussian Schell-model element), in the
/// depolarizer's frame at each ray. `W⁽ᵐᵐ⁾ = H`, so every single-ray result is
/// unchanged; ℓ → ∞ with ⟨J⟩ = 0 is the shared-mode model, ℓ → 0 leaves only
/// the mean coherent (spatially uncorrelated scatter). `H − vec⟨J⟩vec⟨J⟩† ⪰ 0`
/// is required (the mean cannot carry more than the ensemble).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Correlation {
    /// Correlation length ℓ on the surface (mm).
    pub length_mm: f64,
    /// Mean (coherent, specular) Jones matrix ⟨J⟩, `[[re, im], [re, im]]` rows; default zero.
    #[serde(default)]
    pub mean_jones: Option<[[[f64; 2]; 2]; 2]>,
}

impl Correlation {
    pub fn mean(&self) -> CM2 {
        match &self.mean_jones {
            Some(m) => CM2::new(c(m[0][0][0], m[0][0][1]), c(m[0][1][0], m[0][1][1]), c(m[1][0][0], m[1][0][1]), c(m[1][1][0], m[1][1][1])),
            None => CM2::zeros(),
        }
    }
    pub fn rho(&self, d: f64) -> f64 {
        if !(self.length_mm > 0.0) {
            return if d == 0.0 { 1.0 } else { 0.0 };
        }
        (-d * d / (2.0 * self.length_mm * self.length_mm)).exp()
    }
}

/// Components of the fluctuating part `H_δ = H − vec m vec m†` (√λ unvec c of its
/// eigenpairs). Errors if the mean is too large for the Mueller matrix.
pub fn fluctuation(m: &Mueller, mean: &CM2) -> Result<Vec<CM2>, String> {
    let h = coherency(m);
    let v = [mean[(0, 0)], mean[(0, 1)], mean[(1, 0)], mean[(1, 1)]];
    let mut hd = h;
    for a in 0..4 {
        for b in 0..4 {
            hd[(a, b)] -= v[a] * v[b].conj();
        }
    }
    let (w, vecs) = hermitian_eig(&hd);
    let tr = h.trace().re.abs().max(1e-300);
    if w[3] < -1e-9 * tr {
        return Err(format!("the mean Jones matrix carries more than this Mueller matrix allows (H − vec⟨J⟩vec⟨J⟩† has eigenvalue {:.3e}); reduce it", w[3]));
    }
    let tol = 1e-12 * w[0].max(1e-300);
    Ok(w.iter().zip(vecs.iter()).filter(|(l, _)| **l > tol).map(|(l, cv)| {
        let s = l.sqrt();
        CM2::new(cv[0] * s, cv[1] * s, cv[2] * s, cv[3] * s)
    }).collect())
}

/// Pivoted (incomplete) Cholesky factorisation `K ≈ L Lᵀ` of a positive
/// semidefinite n × n kernel given element-wise; stops when the residual trace
/// is ≤ `tol` or after `max_rank` columns. Pivots on the largest residual
/// diagonal (first index on ties). Returns the columns and the residual trace.
pub fn pivoted_cholesky(n: usize, kern: &dyn Fn(usize, usize) -> f64, tol: f64, max_rank: usize) -> (Vec<Vec<f64>>, f64) {
    let mut d: Vec<f64> = (0..n).map(|i| kern(i, i)).collect();
    let mut cols: Vec<Vec<f64>> = vec![];
    loop {
        let tr: f64 = d.iter().sum();
        if tr <= tol || cols.len() >= max_rank {
            return (cols, tr.max(0.0));
        }
        let mut p = 0;
        for i in 1..n {
            if d[i] > d[p] {
                p = i;
            }
        }
        if !(d[p] > 0.0) {
            return (cols, tr.max(0.0));
        }
        let piv = d[p].sqrt();
        let mut col = vec![0.0; n];
        for i in 0..n {
            let mut v = kern(i, p);
            for c0 in &cols {
                v -= c0[i] * c0[p];
            }
            col[i] = v / piv;
        }
        for i in 0..n {
            d[i] -= col[i] * col[i];
            if d[i] < 0.0 {
                d[i] = 0.0;
            }
        }
        d[p] = 0.0;
        cols.push(col);
    }
}

/// Cumulative PRT of a path with an arbitrary Jones matrix inserted at each
/// depolarizing hit (in hit order), scaled by √(flux factor).
pub fn chain(path: &RayPath, dh: &DepolHits, js: &[CM2]) -> CM3 {
    let mut p = CM3::identity();
    let mut flux = 1.0;
    let mut k = 0;
    for (hi, h) in path.hits.iter().enumerate() {
        match dh.iter().find(|(i, _, _)| *i == hi) {
            None => {
                flux *= h.flux_factor;
                p = h.prt * p;
            }
            Some((_, d, _)) => {
                let (bi, bo) = d.bases(h);
                let j = &js[k];
                k += 1;
                let q = if d.replaces() {
                    embed(&bi, &bo, j)
                } else {
                    flux *= h.flux_factor;
                    embed(&bo, &bo, j) * h.prt
                };
                p = q * p;
            }
        }
    }
    p * c(flux.max(0.0).sqrt(), 0.0)
}

impl Depolarizer {
    pub fn replaces(&self) -> bool {
        self.combine.eq_ignore_ascii_case("replace")
    }
    pub fn global_frame(&self) -> bool {
        self.frame.eq_ignore_ascii_case("global")
    }
    /// The (in, out) bases the matrix is defined in at a hit.
    pub fn bases(&self, h: &crate::ray::RayHit) -> (Basis, Basis) {
        if self.global_frame() {
            let tb = |k: &V3| {
                let (x, y) = transverse_basis(k);
                Basis { s: x, p: y, k: *k }
            };
            (tb(&h.k_in), tb(&h.k_out))
        } else {
            (h.basis_in, h.basis_out)
        }
    }
    pub fn matrix(&self) -> Mueller {
        Mueller::from_fn(|i, j| self.mueller[i][j])
    }
}

/// The engine's Stokes map: rows act on (EsEs*, EsEp*, EpEs*, EpEp*).
fn a_mat() -> CM4 {
    let (o, z, i) = (c(1.0, 0.0), c(0.0, 0.0), c(0.0, 1.0));
    CM4::new(o, z, z, o, o, z, z, -o, z, o, o, z, z, -i, i, z)
}

/// Coherency (covariance) matrix by the index reshuffle `H₍ac₎₍bd₎ = (A⁻¹MA)₍ab₎₍cd₎`.
pub fn coherency(m: &Mueller) -> CM4 {
    let a = a_mat();
    let ainv = a.adjoint() * c(0.5, 0.0);
    // explicit loops (fixed summation order, mirrored in the JS port)
    let n = mul4(&mul4(&ainv, &m.map(|x| c(x, 0.0))), &a);
    let mut h = CM4::zeros();
    for p in 0..2 {
        for q in 0..2 {
            for r in 0..2 {
                for s in 0..2 {
                    h[(2 * p + r, 2 * q + s)] = n[(2 * p + q, 2 * r + s)];
                }
            }
        }
    }
    h
}

/// Pauli set in this engine's convention (σ₃ = [[0, i], [−i, 0]]).
pub fn pauli() -> [CM2; 4] {
    let (o, z, i) = (c(1.0, 0.0), c(0.0, 0.0), c(0.0, 1.0));
    [CM2::new(o, z, z, o), CM2::new(o, z, z, -o), CM2::new(z, o, o, z), CM2::new(z, i, -i, z)]
}

/// `H = ½ Σ m_kl σ_k ⊗ σ_l*` (independent route to [`coherency`]).
pub fn coherency_pauli(m: &Mueller) -> CM4 {
    let s = pauli();
    let mut h = CM4::zeros();
    for k in 0..4 {
        for l in 0..4 {
            h += s[k].kronecker(&s[l].map(|x| x.conj())) * c(0.5 * m[(k, l)], 0.0);
        }
    }
    h
}

fn mul4(a: &CM4, b: &CM4) -> CM4 {
    let mut r = CM4::zeros();
    for i in 0..4 {
        for j in 0..4 {
            let mut s = c(0.0, 0.0);
            for k in 0..4 {
                s += a[(i, k)] * b[(k, j)];
            }
            r[(i, j)] = s;
        }
    }
    r
}

/// Eigen-decomposition of a Hermitian 4 × 4 matrix by cyclic complex Jacobi
/// rotations (identical operation order in the JavaScript port, so both engines
/// return the same eigenvectors, also for degenerate eigenvalues). Eigenvalues
/// descending; each eigenvector's largest component (first within 1e-9) is made
/// real and positive.
pub fn hermitian_eig(h: &CM4) -> ([f64; 4], [Vector4<C>; 4]) {
    let mut a = *h;
    let mut v = CM4::identity();
    for _ in 0..60 {
        let (mut off, mut dia) = (0.0, 0.0);
        for p in 0..4 {
            for q in 0..4 {
                if p == q {
                    dia += a[(p, q)].norm_sqr();
                } else {
                    off += a[(p, q)].norm_sqr();
                }
            }
        }
        if off <= 1e-30 * dia.max(1e-300) {
            break;
        }
        for p in 0..3 {
            for q in p + 1..4 {
                let apq = a[(p, q)];
                let m = apq.norm_sqr().sqrt();
                if m < 1e-300 {
                    continue;
                }
                let e = apq / m;
                let tau = (a[(q, q)].re - a[(p, p)].re) / (2.0 * m);
                let t = (if tau >= 0.0 { 1.0 } else { -1.0 }) / (tau.abs() + (1.0 + tau * tau).sqrt());
                let cs = 1.0 / (1.0 + t * t).sqrt();
                let sn = t * cs;
                let mut g = CM4::identity();
                g[(p, p)] = c(cs, 0.0);
                g[(q, q)] = c(cs, 0.0);
                g[(p, q)] = e * sn;
                g[(q, p)] = -e.conj() * sn;
                a = mul4(&mul4(&g.adjoint(), &a), &g);
                v = mul4(&v, &g);
            }
        }
    }
    let mut idx = [0usize, 1, 2, 3];
    idx.sort_by(|x, y| a[(*y, *y)].re.partial_cmp(&a[(*x, *x)].re).unwrap_or(std::cmp::Ordering::Equal));
    let mut w = [0.0; 4];
    let mut vecs = [Vector4::<C>::zeros(); 4];
    for (o, &k) in idx.iter().enumerate() {
        w[o] = a[(k, k)].re;
        let col: Vector4<C> = v.column(k).into();
        let nrm = |z: &C| z.norm_sqr().sqrt();
        let mx = col.iter().fold(0.0f64, |m, z| m.max(nrm(z)));
        let piv = col.iter().position(|z| nrm(z) >= mx * (1.0 - 1e-9)).unwrap_or(0);
        let ph = if nrm(&col[piv]) > 0.0 { col[piv].conj() / nrm(&col[piv]) } else { c(1.0, 0.0) };
        vecs[o] = col * ph;
    }
    (w, vecs)
}

/// Spectral decomposition of one depolarizer.
#[derive(Clone, Debug)]
pub struct Decomposition {
    pub h: CM4,
    /// Raw eigenvalues of H, descending (negative ones signal a non-physical M).
    pub eigenvalues: [f64; 4],
    /// Eigenvectors matching `eigenvalues`.
    pub eigenvectors: [Vector4<C>; 4],
    /// Component Jones matrices `√λᵢ unvec(cᵢ)` of the kept components.
    pub components: Vec<CM2>,
    /// True if negative eigenvalues were clipped (Cloude filtering).
    pub filtered: bool,
    /// The Mueller matrix the components sum to (the filtered M when filtered).
    pub reconstructed: Mueller,
}

pub fn decompose(m: &Mueller) -> Decomposition {
    let h = coherency(m);
    let (w, vecs) = hermitian_eig(&h);
    let lmax = w[0].max(0.0);
    let tol = 1e-12 * lmax.max(1e-300);
    let mut comps = vec![];
    let mut filtered = false;
    for (i, &l) in w.iter().enumerate() {
        if l < -tol {
            filtered = true;
        }
        if l > tol {
            let s = l.sqrt();
            let cvec = vecs[i];
            comps.push(CM2::new(cvec[0] * s, cvec[1] * s, cvec[2] * s, cvec[3] * s));
        }
    }
    let mut rec = Mueller::zeros();
    for j in &comps {
        rec += jones_to_mueller(j);
    }
    Decomposition { h, eigenvalues: w, eigenvectors: vecs, components: comps, filtered, reconstructed: rec }
}

/// Embed a local 2×2 Jones matrix between the bases (`Ĵ` with 1 in the corner
/// mapping k_in → k_out): `O_out Ĵ O_inᵀ`.
pub fn embed(b_in: &Basis, b_out: &Basis, j: &CM2) -> CM3 {
    let oi = [cv(&b_in.s), cv(&b_in.p), cv(&b_in.k)];
    let oo = [cv(&b_out.s), cv(&b_out.p), cv(&b_out.k)];
    let jh = [[j[(0, 0)], j[(0, 1)], c(0.0, 0.0)], [j[(1, 0)], j[(1, 1)], c(0.0, 0.0)], [c(0.0, 0.0), c(0.0, 0.0), c(1.0, 0.0)]];
    let mut p = CM3::zeros();
    for (a, oa) in oo.iter().enumerate() {
        for (b, ob) in oi.iter().enumerate() {
            let w = jh[a][b];
            if w.norm_sqr() == 0.0 {
                continue;
            }
            p += oa * ob.transpose() * w;
        }
    }
    p
}

/// Local Jones matrix of a global PRT matrix between transverse bases.
pub fn local(p: &CM3, ki: &V3, ko: &V3) -> CM2 {
    let (xi, yi) = transverse_basis(ki);
    let (xo, yo) = transverse_basis(ko);
    let e = |a: &V3, b: &V3| cdot(&cv(a), &(p * cv(b)));
    CM2::new(e(&xo, &xi), e(&xo, &yi), e(&yo, &xi), e(&yo, &yi))
}

/// One component path through the system.
#[derive(Clone, Debug)]
pub struct Component {
    /// Index of the component chosen at each depolarizing hit (in hit order).
    pub labels: Vec<usize>,
    /// Cumulative PRT matrix, scaled by √(flux factor) so that |P E|² is power.
    pub prt: CM3,
}

/// Depolarizing hits along a path: (hit index, depolarizer, decomposition).
pub type DepolHits = Vec<(usize, Depolarizer, Decomposition)>;

/// Find depolarizing hits of a path; `lookup(surface)` returns the surface's depolarizer.
pub fn depol_hits(path: &RayPath, lookup: &dyn Fn(usize) -> Option<Depolarizer>) -> DepolHits {
    let mut out: DepolHits = vec![];
    for (i, h) in path.hits.iter().enumerate() {
        if let Some(d) = lookup(h.surface) {
            let dec = match out.iter().find(|(_, dd, _)| *dd == d) {
                Some((_, _, x)) => x.clone(),
                None => decompose(&d.matrix()),
            };
            out.push((i, d, dec));
        }
    }
    out
}

/// Every component path (step 3). Errors if more than [`MAX_COMPONENTS`].
pub fn components(path: &RayPath, dh: &DepolHits) -> Result<Vec<Component>, String> {
    let mut count = 1usize;
    for (_, _, d) in dh {
        count = count.saturating_mul(d.components.len().max(1));
    }
    if count > MAX_COMPONENTS {
        return Err(format!("{count} depolarization components on one ray (limit {MAX_COMPONENTS}): use fewer depolarizing surfaces"));
    }
    let mut out = vec![Component { labels: vec![], prt: CM3::identity() }];
    let mut flux = 1.0;
    for (hi, h) in path.hits.iter().enumerate() {
        match dh.iter().find(|(i, _, _)| *i == hi) {
            None => {
                flux *= h.flux_factor;
                for cpt in out.iter_mut() {
                    cpt.prt = h.prt * cpt.prt;
                }
            }
            Some((_, d, dec)) => {
                let rep = d.replaces();
                if !rep {
                    flux *= h.flux_factor;
                }
                let mut next = Vec::with_capacity(out.len() * dec.components.len());
                for cpt in &out {
                    for (k, j) in dec.components.iter().enumerate() {
                        let (bi, bo) = d.bases(h);
                        let p = if rep { embed(&bi, &bo, j) } else { embed(&bo, &bo, j) * h.prt };
                        let mut labels = cpt.labels.clone();
                        labels.push(k);
                        next.push(Component { labels, prt: p * cpt.prt });
                    }
                }
                out = next;
            }
        }
    }
    let s = c(flux.max(0.0).sqrt(), 0.0);
    for cpt in out.iter_mut() {
        cpt.prt *= s;
    }
    Ok(out)
}

/// Step 5: Mueller matrix of the path in the transverse bases of k_in and k_out.
pub fn mueller_total(comps: &[Component], ki: &V3, ko: &V3) -> Mueller {
    let mut m = Mueller::zeros();
    for cpt in comps {
        m += jones_to_mueller(&local(&cpt.prt, ki, ko));
    }
    m
}

/// Step 4: Φ_out = Σ P Φ_in P†.
pub fn phi_out(comps: &[Component], phi: &CM3) -> CM3 {
    let mut o = CM3::zeros();
    for cpt in comps {
        o += cpt.prt * phi * cpt.prt.adjoint();
    }
    o
}

/// 3-D coherency matrix of a transverse field with Stokes vector `s` in the
/// transverse basis of `k` (x′ = global x ⟂ k, y′ = k × x′).
pub fn phi_from_stokes(s: &[f64; 4], k: &V3) -> CM3 {
    let (x, y) = transverse_basis(k);
    let (xx, yy) = (c((s[0] + s[1]) / 2.0, 0.0), c((s[0] - s[1]) / 2.0, 0.0));
    let xy = c(s[2] / 2.0, s[3] / 2.0); // ⟨E_x E_y*⟩: S₂ = 2Re, S₃ = 2Im
    let (xc, yc) = (cv(&x), cv(&y));
    xc * xc.transpose() * xx + yc * yc.transpose() * yy + xc * yc.transpose() * xy + yc * xc.transpose() * xy.conj()
}

/// Stokes vector of a 3-D coherency matrix projected on the transverse basis of `k`.
pub fn stokes_from_phi(phi: &CM3, k: &V3) -> [f64; 4] {
    let (x, y) = transverse_basis(k);
    let q = |a: &V3, b: &V3| cdot(&cv(a), &(phi * cv(b)));
    let (xx, yy, xy) = (q(&x, &x).re, q(&y, &y).re, q(&x, &y));
    [xx + yy, xx - yy, 2.0 * xy.re, 2.0 * xy.im]
}

/// Mueller calculus along the same path (the reference the algorithm must
/// reproduce): pure segments as Mueller matrices of their local Jones
/// matrices, depolarizers as given, frames matched at every depolarizer.
pub fn mueller_calculus(path: &RayPath, dh: &DepolHits, k0: &V3) -> Mueller {
    let (x0, y0) = transverse_basis(k0);
    let mut frame = Basis { s: x0, p: y0, k: *k0 };
    let mut seg = CM3::identity();
    let mut flux = 1.0;
    let mut acc = Mueller::identity();
    let proj = |b_out: &Basis, p: &CM3, b_in: &Basis| -> CM2 {
        let e = |a: &V3, m: &CM3, b: &V3| cdot(&cv(a), &(m * cv(b)));
        CM2::new(e(&b_out.s, p, &b_in.s), e(&b_out.s, p, &b_in.p), e(&b_out.p, p, &b_in.s), e(&b_out.p, p, &b_in.p))
    };
    for (hi, h) in path.hits.iter().enumerate() {
        match dh.iter().find(|(i, _, _)| *i == hi) {
            None => {
                seg = h.prt * seg;
                flux *= h.flux_factor;
            }
            Some((_, d, _)) => {
                let (bi, bo) = d.bases(h);
                let j = if d.replaces() {
                    proj(&bi, &seg, &frame)
                } else {
                    flux *= h.flux_factor;
                    proj(&bo, &(h.prt * seg), &frame)
                };
                acc = d.matrix() * jones_to_mueller(&(j * c(flux.max(0.0).sqrt(), 0.0))) * acc;
                seg = CM3::identity();
                flux = 1.0;
                frame = bo;
            }
        }
    }
    let ko = path.hits.last().map(|h| h.k_out).unwrap_or(*k0);
    let (xo, yo) = transverse_basis(&ko);
    let j = proj(&Basis { s: xo, p: yo, k: ko }, &seg, &frame);
    jones_to_mueller(&(j * c(flux.max(0.0).sqrt(), 0.0))) * acc
}
