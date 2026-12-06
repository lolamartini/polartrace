//! General anisotropic multilayers after
//! M. Mansuripur, "Analysis of multilayer thin-film structures containing
//! magneto-optic and anisotropic media at oblique incidence using 2×2 matrices",
//! J. Appl. Phys. 67, 6466 (1990).
//!
//! ## Method (paper equation numbers in brackets)
//!
//! In every layer the tangential wavevector `(k_x, k_y) = k₀(α, β)` is conserved
//! [18]. The normalized normal component `q = k_z/k₀` satisfies the quartic
//! characteristic equation `det[(k̃/k₀)² + ε] = 0` [15, 20]; two roots propagate
//! forward and two backward. For each root the field direction is the null
//! vector of `(k̃/k₀)² + ε` [14a] and `H = (k/k₀) × E` [14b].
//!
//! The tangential fields of the two forward beams are collected in 2×2 matrices
//! `A_f` (E) and `B_f` (H), the backward beams in `A_b`, `B_b` (the paper's
//! `A₁₂, B₁₂, A₃₄, B₃₄` [23–25]). A 2×2 reflection matrix `R_n` relates
//! backward to forward amplitudes at the far interface of layer `n` [22], and
//! continuity of tangential E and H gives the downward recursion [32–34]
//!
//! ```text
//! F     = H_{n+1} E_{n+1}⁻¹
//! R_n   = (F A_b − B_b)⁻¹ (B_f − F A_f)
//! ```
//!
//! starting from `R = 0` in the substrate, and the transmission matrices [39, 40].
//!
//! ## Differences from the printed algorithm (same physics)
//!
//! * Geometry is mirrored: light travels toward **+z**, layer 1 is hit first.
//! * Beams are parameterized by normalized mode vectors and amplitudes instead of
//!   the paper's "E_x adjustable / E_y adjustable" (Table I), which removes the
//!   singular cases where a mode has `E_x = 0` or `E_y = 0`.
//! * Each layer's amplitudes are referenced to the interface where that beam is
//!   largest, so every exponential is decaying — thick absorbing layers are stable.
//! * In isotropic media the two degenerate modes are chosen as `s` and `p`, so the
//!   ambient reflection matrix `R₀` is directly the `(s,p)` Jones matrix [35–37].
use super::FilmJones;
use crate::math::*;

/// One layer: relative dielectric tensor (solver frame, z = stack normal along
/// the direction of travel) and thickness.
#[derive(Clone, Copy, Debug)]
pub struct AnisoLayer {
    pub eps: CM3,
    pub d_nm: f64,
}

/// The four plane-wave modes of a layer: indices 0,1 forward (+z), 2,3 backward.
#[derive(Clone, Copy, Debug)]
pub struct Modes {
    pub q: [C; 4],
    pub e: [CV3; 4],
    pub h: [CV3; 4],
}

impl Modes {
    fn a(&self, i: usize, j: usize) -> CM2 {
        CM2::new(self.e[i].x, self.e[j].x, self.e[i].y, self.e[j].y)
    }
    fn b(&self, i: usize, j: usize) -> CM2 {
        CM2::new(self.h[i].x, self.h[j].x, self.h[i].y, self.h[j].y)
    }
}

/// Is the tensor a scalar multiple of the identity?
pub fn isotropic_index(eps: &CM3) -> Option<C> {
    let e = eps[(0, 0)];
    let tol = 1e-13 * e.norm().max(1.0);
    for i in 0..3 {
        for j in 0..3 {
            let target = if i == j { e } else { c(0.0, 0.0) };
            if (eps[(i, j)] - target).norm() > tol {
                return None;
            }
        }
    }
    Some(sqrt_forward(e))
}

/// In-plane unit `ŝ` for tangential index `(α, β)`: `k × ẑ` normalized.
pub fn s_vector(alpha: f64, beta: f64, s_hint: Option<[f64; 2]>) -> CV3 {
    if let Some(s) = s_hint {
        return CV3::new(c(s[0], 0.0), c(s[1], 0.0), c(0.0, 0.0));
    }
    let rho = alpha.hypot(beta);
    if rho < 1e-12 {
        CV3::new(c(0.0, 0.0), c(-1.0, 0.0), c(0.0, 0.0))
    } else {
        CV3::new(c(beta / rho, 0.0), c(-alpha / rho, 0.0), c(0.0, 0.0))
    }
}

/// Modes of an isotropic medium: forward (s, p), backward (s, p′) with
/// `p = k̂ × s` — the PRT basis.
pub fn modes_isotropic(n: C, alpha: f64, beta: f64, s: &CV3) -> Modes {
    // floored: at grazing incidence the forward and backward modes would coincide
    let q = q_floor(n * n - c(alpha * alpha + beta * beta, 0.0));
    let kf = CV3::new(c(alpha, 0.0), c(beta, 0.0), q);
    let kb = CV3::new(c(alpha, 0.0), c(beta, 0.0), -q);
    let pf = ccross(&kf, s) / n;
    let pb = ccross(&kb, s) / n;
    Modes {
        q: [q, q, -q, -q],
        e: [*s, pf, *s, pb],
        h: [ccross(&kf, s), ccross(&kf, &pf), ccross(&kb, s), ccross(&kb, &pb)],
    }
}

type Poly = [C; 7];
fn p_mul(a: &Poly, b: &Poly) -> Poly {
    let mut o = [c(0.0, 0.0); 7];
    for i in 0..7 {
        if a[i] == c(0.0, 0.0) {
            continue;
        }
        for j in 0..(7 - i) {
            o[i + j] += a[i] * b[j];
        }
    }
    o
}
fn p_lin(a: &Poly, b: &Poly, sb: f64) -> Poly {
    let mut o = *a;
    for i in 0..7 {
        o[i] += b[i] * sb;
    }
    o
}

/// The wave-equation matrix `M(q) = κκᵀ − (κ·κ)I + ε`, `κ = (α, β, q)` [14a].
pub fn wave_matrix(eps: &CM3, alpha: f64, beta: f64, q: C) -> CM3 {
    let (a, b) = (c(alpha, 0.0), c(beta, 0.0));
    let mut m = *eps;
    m[(0, 0)] += -b * b - q * q;
    m[(0, 1)] += a * b;
    m[(0, 2)] += a * q;
    m[(1, 0)] += a * b;
    m[(1, 1)] += -a * a - q * q;
    m[(1, 2)] += b * q;
    m[(2, 0)] += a * q;
    m[(2, 1)] += b * q;
    m[(2, 2)] += -a * a - b * b;
    m
}

/// Coefficients (ascending powers of `q`) of the quartic `det M(q) = 0` [20].
pub fn characteristic_quartic(eps: &CM3, alpha: f64, beta: f64) -> [C; 5] {
    let z = c(0.0, 0.0);
    let p = |c0: C, c1: f64, c2: f64| -> Poly { [c0, c(c1, 0.0), c(c2, 0.0), z, z, z, z] };
    let (a, b) = (alpha, beta);
    let m = [
        [p(eps[(0, 0)] - b * b, 0.0, -1.0), p(eps[(0, 1)] + a * b, 0.0, 0.0), p(eps[(0, 2)], a, 0.0)],
        [p(eps[(1, 0)] + a * b, 0.0, 0.0), p(eps[(1, 1)] - a * a, 0.0, -1.0), p(eps[(1, 2)], b, 0.0)],
        [p(eps[(2, 0)], a, 0.0), p(eps[(2, 1)], b, 0.0), p(eps[(2, 2)] - a * a - b * b, 0.0, 0.0)],
    ];
    let minor = |r0: usize, r1: usize, c0: usize, c1: usize| {
        p_lin(&p_mul(&m[r0][c0], &m[r1][c1]), &p_mul(&m[r0][c1], &m[r1][c0]), -1.0)
    };
    let mut det = p_mul(&m[0][0], &minor(1, 2, 1, 2));
    det = p_lin(&det, &p_mul(&m[0][1], &minor(1, 2, 0, 2)), -1.0);
    det = p_lin(&det, &p_mul(&m[0][2], &minor(1, 2, 0, 1)), 1.0);
    [det[0], det[1], det[2], det[3], det[4]]
}

/// All four roots of a quartic (ascending coefficients), Durand–Kerner + Newton polish.
pub fn quartic_roots(co: &[C; 5]) -> [C; 4] {
    let a4 = co[4];
    let m = [co[0] / a4, co[1] / a4, co[2] / a4, co[3] / a4];
    let eval = |x: C| (((x + m[3]) * x + m[2]) * x + m[1]) * x + m[0];
    let deriv = |x: C| ((x * 4.0 + m[3] * 3.0) * x + m[2] * 2.0) * x + m[1];
    let bound = 1.0 + m.iter().map(|v| v.norm()).fold(0.0, f64::max);
    let scale = bound.min(m[0].norm().powf(0.25).max(1e-3) * 1.5);
    let seed = c(0.4, 0.9);
    let mut r = [c(scale, 0.0), seed * scale, seed * seed * scale, seed * seed * seed * scale];
    for _ in 0..500 {
        let mut change = 0.0f64;
        for i in 0..4 {
            let mut den = c(1.0, 0.0);
            for j in 0..4 {
                if j != i {
                    den *= r[i] - r[j];
                }
            }
            if den.norm() < 1e-300 {
                r[i] += c(1e-8, 1e-8);
                change = 1.0;
                continue;
            }
            let d = eval(r[i]) / den;
            r[i] -= d;
            change = change.max(d.norm() / (1.0 + r[i].norm()));
        }
        if change < 1e-15 {
            break;
        }
    }
    for x in r.iter_mut() {
        for _ in 0..3 {
            let d = deriv(*x);
            if d.norm() > 1e-6 {
                *x -= eval(*x) / d;
            }
        }
    }
    r
}

fn hnorm(v: &CV3) -> f64 {
    (v.x.norm_sqr() + v.y.norm_sqr() + v.z.norm_sqr()).sqrt()
}

/// Null vector(s) of `M`. Returns `(v1, Some(v2))` when `M` has rank ≤ 1.
fn null_vectors(m: &CM3) -> (CV3, Option<CV3>) {
    let rows = [
        CV3::new(m[(0, 0)], m[(0, 1)], m[(0, 2)]),
        CV3::new(m[(1, 0)], m[(1, 1)], m[(1, 2)]),
        CV3::new(m[(2, 0)], m[(2, 1)], m[(2, 2)]),
    ];
    let cr = [ccross(&rows[0], &rows[1]), ccross(&rows[0], &rows[2]), ccross(&rows[1], &rows[2])];
    let norms = [hnorm(&cr[0]), hnorm(&cr[1]), hnorm(&cr[2])];
    let rn = [hnorm(&rows[0]), hnorm(&rows[1]), hnorm(&rows[2])];
    let rmax = rn.iter().cloned().fold(0.0, f64::max);
    let (ib, nb) = norms.iter().cloned().enumerate().fold((0, -1.0), |a, b| if b.1 > a.1 { b } else { a });
    if nb > 1e-7 * rmax * rmax {
        return (cr[ib] / c(nb, 0.0), None);
    }
    // rank ≤ 1: two vectors with row·v = 0
    let ir = rn.iter().cloned().enumerate().fold((0, -1.0), |a, b| if b.1 > a.1 { b } else { a }).0;
    let w = rows[ir].map(|x| x.conj()) / c(rn[ir].max(1e-300), 0.0);
    // u1: Hermitian-orthogonal to w
    let mut best = CV3::zeros();
    let mut bn = -1.0;
    for ax in 0..3 {
        let mut e = CV3::zeros();
        e[ax] = c(1.0, 0.0);
        let proj = w.x.conj() * e.x + w.y.conj() * e.y + w.z.conj() * e.z;
        let u = e - w * proj;
        let n = hnorm(&u);
        if n > bn {
            bn = n;
            best = u / c(n, 0.0);
        }
    }
    let u2 = ccross(&w, &best).map(|x| x.conj());
    let n2 = hnorm(&u2);
    (best, Some(u2 / c(n2, 0.0)))
}

/// `dM/dq` of the wave matrix.
fn wave_matrix_dq(alpha: f64, beta: f64, q: C) -> CM3 {
    let z = c(0.0, 0.0);
    let (a, b) = (c(alpha, 0.0), c(beta, 0.0));
    CM3::new(-q * 2.0, z, a, z, -q * 2.0, b, a, b, z)
}

/// `uᵀ M v` (bilinear, no conjugation: M is complex symmetric, so its left and
/// right null vectors coincide).
fn bil(u: &CV3, m: &CM3, v: &CV3) -> C {
    let mv = m * v;
    u.x * mv.x + u.y * mv.y + u.z * mv.z
}

/// Adjugate of a 3×3 matrix times a vector. For `M` of rank 2, `adj(M)` is the
/// rank-one projector onto the null vector, so this is one exact step of
/// inverse iteration with no division by the (near-)zero determinant.
fn adj_times(m: &CM3, v: &CV3) -> CV3 {
    let cof = |r0: usize, r1: usize, c0: usize, c1: usize| m[(r0, c0)] * m[(r1, c1)] - m[(r0, c1)] * m[(r1, c0)];
    let adj = CM3::new(
        cof(1, 2, 1, 2), -cof(0, 2, 1, 2), cof(0, 1, 1, 2),
        -cof(1, 2, 0, 2), cof(0, 2, 0, 2), -cof(0, 1, 0, 2),
        cof(1, 2, 0, 1), -cof(0, 2, 0, 1), cof(0, 1, 0, 1),
    );
    adj * v
}

/// The two right singular vectors of `M` with the smallest singular values
/// (Jacobi on the Hermitian `MᴴM`, same rotations as the depolarizer solver).
fn smallest_two(m: &CM3) -> (CV3, CV3) {
    let mut a = m.adjoint() * m;
    let mut v = CM3::identity();
    for _ in 0..40 {
        let (mut off, mut dia) = (0.0, 0.0);
        for p in 0..3 {
            for q in 0..3 {
                if p == q { dia += a[(p, q)].norm_sqr(); } else { off += a[(p, q)].norm_sqr(); }
            }
        }
        if off <= 1e-32 * dia.max(1e-300) {
            break;
        }
        for (p, q) in [(0usize, 1usize), (0, 2), (1, 2)] {
            let apq = a[(p, q)];
            let mm = apq.norm_sqr().sqrt();
            if mm < 1e-300 {
                continue;
            }
            let e = apq / mm;
            let tau = (a[(q, q)].re - a[(p, p)].re) / (2.0 * mm);
            let t = (if tau >= 0.0 { 1.0 } else { -1.0 }) / (tau.abs() + (1.0 + tau * tau).sqrt());
            let cs = 1.0 / (1.0 + t * t).sqrt();
            let sn = t * cs;
            let mut g = CM3::identity();
            g[(p, p)] = c(cs, 0.0);
            g[(q, q)] = c(cs, 0.0);
            g[(p, q)] = e * sn;
            g[(q, p)] = -e.conj() * sn;
            a = g.adjoint() * a * g;
            v *= g;
        }
    }
    let mut idx = [0usize, 1, 2];
    idx.sort_by(|x, y| a[(*x, *x)].re.partial_cmp(&a[(*y, *y)].re).unwrap_or(std::cmp::Ordering::Equal));
    (v.column(idx[0]).into(), v.column(idx[1]).into())
}

/// Polish an eigenpair of `M(q)e = 0`: one adjugate step on `e`, then Newton
/// on the Rayleigh functional `q ← q − eᵀM(q)e / eᵀM′(q)e` (second-order
/// accurate in the error of `e`), twice.
fn polish_mode(eps: &CM3, alpha: f64, beta: f64, q0: C, e0: CV3) -> (C, CV3) {
    let (mut q, mut e) = (q0, e0);
    for _ in 0..2 {
        let m = wave_matrix(eps, alpha, beta, q);
        let scale = m.iter().fold(0.0f64, |s, z| s.max(z.norm())).max(1e-300);
        let x = adj_times(&m, &e);
        let nx = hnorm(&x);
        if nx > 1e-10 * scale * scale * hnorm(&e) {
            e = x / c(nx, 0.0);
        }
        let den = bil(&e, &wave_matrix_dq(alpha, beta, q), &e);
        if den.norm() > 1e-12 * (1.0 + q.norm()) {
            let dq = bil(&e, &m, &e) / den;
            if dq.norm() < 1e-3 * (1.0 + q.norm()) {
                q -= dq;
            }
        }
    }
    (q, e)
}

/// Modes of a general anisotropic medium.
///
/// The four roots of the characteristic quartic are accurate to rounding only
/// when they are simple; at a (near-)double root — the ordinary and
/// extraordinary waves of a uniaxial layer near its optic axis — polynomial
/// roots carry errors of order √ε ≈ 1e-8 (spurious absorption, even a wrong
/// forward/backward label). A pair of roots closer than 1e-4 is therefore
/// split from the matrix itself: the two-dimensional near-null space `U` of
/// `M(q̄)` at their mean, the reduced problem `Uᵀ(M(q̄) + δ M′(q̄))U v = 0`
/// (a 2×2 eigenproblem, solved without cancellation), and every root is then
/// polished on the matrix ([`polish_mode`]).
pub fn modes_general(eps: &CM3, alpha: f64, beta: f64) -> Result<Modes, String> {
    let co = characteristic_quartic(eps, alpha, beta);
    let roots = quartic_roots(&co);
    let mut qe: Vec<(C, CV3)> = Vec::with_capacity(4);
    let mut used = [false; 4];
    for i in 0..4 {
        if used[i] {
            continue;
        }
        used[i] = true;
        let partner = ((i + 1)..4).find(|&j| !used[j] && (roots[i] - roots[j]).norm() < 1e-4 * (1.0 + roots[i].norm()));
        let mut done = false;
        if let Some(j) = partner {
            used[j] = true;
            let mean = (roots[i] + roots[j]) * 0.5;
            let m0 = wave_matrix(eps, alpha, beta, mean);
            let m1 = wave_matrix_dq(alpha, beta, mean);
            let (u1, u2) = smallest_two(&m0);
            let us = [u1, u2];
            let ra = |p: usize, q: usize| bil(&us[p], &m0, &us[q]);
            let rb = |p: usize, q: usize| bil(&us[p], &m1, &us[q]);
            let (b00, b01, b10, b11) = (rb(0, 0), rb(0, 1), rb(1, 0), rb(1, 1));
            let detb = b00 * b11 - b01 * b10;
            if detb.norm() > 1e-12 * (b00.norm() + b11.norm() + b01.norm() + b10.norm()).powi(2) {
                let (a00, a01, a10, a11) = (ra(0, 0), ra(0, 1), ra(1, 0), ra(1, 1));
                // N = −B⁻¹A
                let ib = [[b11 / detb, -b01 / detb], [-b10 / detb, b00 / detb]];
                let n00 = -(ib[0][0] * a00 + ib[0][1] * a10);
                let n01 = -(ib[0][0] * a01 + ib[0][1] * a11);
                let n10 = -(ib[1][0] * a00 + ib[1][1] * a10);
                let n11 = -(ib[1][0] * a01 + ib[1][1] * a11);
                let half = (n00 - n11) * 0.5;
                let disc = (half * half + n01 * n10).sqrt();
                let mid = (n00 + n11) * 0.5;
                let nscale = n00.norm() + n01.norm() + n10.norm() + n11.norm();
                let mut vecs: Vec<(C, [C; 2])> = vec![];
                for (k, lam) in [mid + disc, mid - disc].into_iter().enumerate() {
                    let c1 = [n01, lam - n00];
                    let c2 = [lam - n11, n10];
                    let (n1, n2) = (c1[0].norm() + c1[1].norm(), c2[0].norm() + c2[1].norm());
                    let v = if n1.max(n2) <= 1e-12 * nscale.max(1e-300) {
                        if k == 0 { [c(1.0, 0.0), c(0.0, 0.0)] } else { [c(0.0, 0.0), c(1.0, 0.0)] }
                    } else if n1 >= n2 { c1 } else { c2 };
                    vecs.push((lam, v));
                }
                for (lam, v) in vecs {
                    let e = u1 * v[0] + u2 * v[1];
                    let ne = hnorm(&e);
                    let (q, e) = polish_mode(eps, alpha, beta, mean + lam, e / c(ne.max(1e-300), 0.0));
                    qe.push((q, e));
                }
                // two equal vectors would make the interface matrices singular:
                // re-orthogonalise within the pair when they coincide
                let n = qe.len();
                let (ea, eb) = (qe[n - 2].1, qe[n - 1].1);
                let ov = ea.x.conj() * eb.x + ea.y.conj() * eb.y + ea.z.conj() * eb.z;
                if ov.norm() > 1.0 - 1e-6 {
                    let w = eb - ea * ov;
                    let nw = hnorm(&w);
                    let alt = if nw > 1e-8 { w / c(nw, 0.0) } else if hnorm(&(ea - u1)) > 0.5 { u1 } else { u2 };
                    qe[n - 1].1 = alt;
                }
                done = true;
            }
            if !done {
                for r in [roots[i], roots[j]] {
                    let (v1, _) = null_vectors(&wave_matrix(eps, alpha, beta, r));
                    qe.push(polish_mode(eps, alpha, beta, r, v1));
                }
            }
        } else {
            let (v1, _) = null_vectors(&wave_matrix(eps, alpha, beta, roots[i]));
            qe.push(polish_mode(eps, alpha, beta, roots[i], v1));
        }
    }
    let (ca, cb) = (c(alpha, 0.0), c(beta, 0.0));
    let mut fwd = Vec::with_capacity(2);
    let mut bwd = Vec::with_capacity(2);
    for (q, e) in qe {
        let k = CV3::new(ca, cb, q);
        let h = ccross(&k, &e);
        let forward = if q.im.abs() > 1e-10 * (1.0 + q.norm()) {
            q.im > 0.0
        } else {
            (e.x * h.y.conj() - e.y * h.x.conj()).re > 0.0
        };
        if forward {
            fwd.push((q, e, h));
        } else {
            bwd.push((q, e, h));
        }
    }
    if fwd.len() != 2 || bwd.len() != 2 {
        return Err(format!(
            "mode classification failed ({} forward, {} backward)",
            fwd.len(),
            bwd.len()
        ));
    }
    Ok(Modes {
        q: [fwd[0].0, fwd[1].0, bwd[0].0, bwd[1].0],
        e: [fwd[0].1, fwd[1].1, bwd[0].1, bwd[1].1],
        h: [fwd[0].2, fwd[1].2, bwd[0].2, bwd[1].2],
    })
}

/// Modes for any tensor (dispatches on isotropy).
pub fn modes(eps: &CM3, alpha: f64, beta: f64, s: &CV3) -> Result<Modes, String> {
    match isotropic_index(eps) {
        Some(n) => Ok(modes_isotropic(n, alpha, beta, s)),
        None => modes_general(eps, alpha, beta),
    }
}

/// Detailed solution: Jones matrices plus what is needed to evaluate the
/// Poynting flux at every interface [45–47].
#[derive(Clone, Debug)]
pub struct Solution {
    pub jones: FilmJones,
    /// For interface `m` (0 = ambient|layer 1 … N = layer N|substrate):
    /// `(E, H, G)` with tangential fields `E·a`, `H·a` just below the interface,
    /// where `a = G·(incident Jones vector)`.
    interfaces: Vec<(CM2, CM2, CM2)>,
    inc: (CM2, CM2),
}

impl Solution {
    /// Net power flux along +z just below each interface, normalized to the
    /// incident flux, for incident Jones vector `(es, ep)`.
    /// `flux[0] = 1 − R`, `flux[N] = T`; `flux[m−1] − flux[m]` is the
    /// absorptance of layer `m`.
    pub fn flux(&self, es: C, ep: C) -> Vec<f64> {
        let a0 = nalgebra::Vector2::new(es, ep);
        let sz = |e: nalgebra::Vector2<C>, h: nalgebra::Vector2<C>| (e[0] * h[1].conj() - e[1] * h[0].conj()).re;
        let s_inc = sz(self.inc.0 * a0, self.inc.1 * a0);
        self.interfaces
            .iter()
            .map(|(e, h, g)| {
                let a = g * a0;
                sz(e * a, h * a) / s_inc
            })
            .collect()
    }
}

/// Solve a general stack between isotropic ambient `n_in` and isotropic exit
/// medium `n_out`. `(alpha, beta) = n_in·sinθ·(cos φ, sin φ)` is the conserved
/// tangential index. `s_hint` fixes the in-plane `ŝ` direction (needed only at
/// exactly normal incidence, where it is otherwise taken as −ŷ).
pub fn solve(
    n_in: C,
    layers: &[AnisoLayer],
    n_out: C,
    wl_um: f64,
    alpha: f64,
    beta: f64,
    s_hint: Option<[f64; 2]>,
) -> Result<FilmJones, String> {
    solve_impl(n_in, layers, n_out, wl_um, alpha, beta, s_hint, false).map(|s| s.jones)
}

/// As [`solve`], also returning interface fields for absorption profiles.
pub fn solve_detailed(
    n_in: C,
    layers: &[AnisoLayer],
    n_out: C,
    wl_um: f64,
    alpha: f64,
    beta: f64,
    s_hint: Option<[f64; 2]>,
) -> Result<Solution, String> {
    solve_impl(n_in, layers, n_out, wl_um, alpha, beta, s_hint, true)
}

#[allow(clippy::too_many_arguments)]
fn solve_impl(
    n_in: C,
    layers: &[AnisoLayer],
    n_out: C,
    wl_um: f64,
    alpha: f64,
    beta: f64,
    s_hint: Option<[f64; 2]>,
    detail: bool,
) -> Result<Solution, String> {
    let s = s_vector(alpha, beta, s_hint);
    let k0 = 2.0 * std::f64::consts::PI / (wl_um * 1000.0);
    let i = c(0.0, 1.0);
    let z = c(0.0, 0.0);

    let sub = modes_isotropic(n_out, alpha, beta, &s);
    // Fields at the entry plane of the medium below, per unit forward amplitude there.
    let mut e_next = sub.a(0, 1);
    let mut h_next = sub.b(0, 1);
    // t_acc maps forward amplitudes at the entry plane of the medium below to the substrate.
    let mut t_acc = CM2::identity();
    // (E, H) at the entry plane of each medium, substrate first; and per-layer
    // steps mapping a layer's entry amplitudes to the next medium's entry amplitudes.
    let mut snaps: Vec<(CM2, CM2)> = Vec::new();
    let mut steps: Vec<CM2> = Vec::new();
    if detail {
        snaps.push((e_next, h_next));
    }

    for l in layers.iter().rev() {
        let m = modes(&l.eps, alpha, beta, &s)?;
        let (af, ab, bf, bb) = (m.a(0, 1), m.a(2, 3), m.b(0, 1), m.b(2, 3));
        let e_inv = inv2(&e_next).ok_or("singular interface matrix")?;
        let f = h_next * e_inv;
        let r_exit = inv2(&(f * ab - bb)).ok_or("singular reflection matrix")? * (bf - f * af);
        let tfer = e_inv * (af + ab * r_exit);
        let d = k0 * l.d_nm;
        let pf = CM2::new((i * m.q[0] * d).exp(), z, z, (i * m.q[1] * d).exp());
        let pb = CM2::new((-i * m.q[2] * d).exp(), z, z, (-i * m.q[3] * d).exp());
        let r_entry = pb * r_exit * pf;
        let step = tfer * pf;
        t_acc *= step;
        e_next = af + ab * r_entry;
        h_next = bf + bb * r_entry;
        if detail {
            steps.push(step);
            snaps.push((e_next, h_next));
        }
    }

    let amb = modes_isotropic(n_in, alpha, beta, &s);
    let (af, ab, bf, bb) = (amb.a(0, 1), amb.a(2, 3), amb.b(0, 1), amb.b(2, 3));
    let e_inv = inv2(&e_next).ok_or("singular interface matrix")?;
    let f = h_next * e_inv;
    let r = inv2(&(f * ab - bb)).ok_or("singular reflection matrix")? * (bf - f * af);
    let tfer0 = e_inv * (af + ab * r);
    let t = t_acc * tfer0;

    let mut interfaces = Vec::new();
    if detail {
        let n = layers.len();
        let mut g = tfer0;
        for m in 0..=n {
            if m > 0 {
                g = steps[n - m] * g;
            }
            let (e, h) = snaps[n - m];
            interfaces.push((e, h, g));
        }
    }
    Ok(Solution {
        jones: FilmJones { r, t, q_in: amb.q[0], q_out: sub.q[0], n_in, n_out },
        interfaces,
        inc: (af, bf),
    })
}
