//! Bulk birefringent media: uniaxial and biaxial crystals in sequential ray
//! tracing, after G. Yun, K. Crabtree & R. A. Chipman, "Three-dimensional
//! polarization ray-tracing calculus I/II", Appl. Opt. 50, 2855 / 2866 (2011),
//! and McClain, Hillman & Chipman, "Polarization ray tracing in anisotropic
//! optically active media", JOSA A 10, 2371 (1993).
//!
//! ## Model
//!
//! A row may declare the space after its surface to be a crystal with
//! dielectric tensor ε (relative, μ = 1). Uniaxial: `ε = n_o² I + (n_e² − n_o²) ĉĉᵀ`
//! with optic axis ĉ given in the surface's local frame. Biaxial: principal
//! indices (n_x, n_y, n_z) along crystal axes rotated from the surface frame by
//! Z-Y-Z Euler angles.
//!
//! In a crystal a ray carries a wave vector k (phase), a ray direction ŝ (the
//! Poynting vector, which differs from k̂ by the walk-off angle) and the field of
//! one eigenmode. Sequential tracing follows one mode per crystal space
//! (`o`/`e` for uniaxial, `slow`/`fast` for either kind); the `birefringence`
//! command enumerates all of them (ray doubling).
//!
//! ## Interface
//!
//! With η the surface normal (towards the exit side) and the tangential wave
//! vector conserved, the frame (u, v, η) has u along the tangential component.
//! The four modes of each medium come from the same quartic and null-vector
//! solver as the anisotropic thin films (`thinfilm::anisotropic`). Continuity of
//! tangential E and H gives a 4 × 4 system for the two reflected and two
//! transmitted amplitudes per incident field. For the traced output field
//! `E_out(E_in)` the polarization ray-tracing matrix is
//!
//! * isotropic incidence: `P = E_out(ŝ) ŝᵀ + E_out(p̂) p̂ᵀ + k̂_out k̂_inᵀ`;
//! * crystal incidence (field ê_in): `P = E_out(ê_in) ê_in† + k̂_out ŵ†`,
//!   ŵ ⟂ ê_in, so that P acts on the actual (non-transverse) mode field.
//!
//! The flux factor is the ratio of normal Poynting-vector components per unit
//! field, `Re(E×H*)·η`, so |P E|² × flux is the transmitted power fraction.
//! The optical path inside a crystal is `k · Δr` (phase index × path projected on k̂).
//!
//! ## Coatings, reflection and TIR at crystal faces
//!
//! A thin-film stack between the two media enters the same boundary problem
//! through Berreman-type layer matrices: with ψ = (E_x, E_y, H_x, H_y) and the
//! four modes of layer l as the columns of Ψ_l,
//! `ψ(top) = Ψ_l diag(e^{−i k₀ q d}) Ψ_l⁻¹ ψ(bottom)`, and
//! `ψ_inc + Σ r_j ψ_j^A = (Π_l L_l) Σ t_j ψ_j^B`. Layers are listed from the
//! side that light travelling along the surface's +z normal meets first, in the
//! surface's tangent frame (as for ordinary coatings).
//!
//! At a mirror, or when every transmitted mode is evanescent (TIR), the traced
//! wave is the reflected one: in a crystal the mode chosen by the row's
//! `reflect_mode` (default: the same label as the incident mode), in an
//! isotropic medium the full reflected field.
//!
//! ## Optical activity
//!
//! `rotation_deg_per_mm` adds gyration, `ε → ε + i g [k̂]×` with g ∝ the rotatory
//! power (isotropic gyration, exact along the optic axis of a uniaxial crystal;
//! Biot's law ρ ∝ λ⁻² from `rotation_wl_um`). k̂ is taken per mode family
//! (forward / backward) from the non-gyrotropic solution, so the rotation
//! reverses with the propagation direction and cancels on a round trip, as it
//! should for a reciprocal medium. Positive ρ is dextrorotatory: the
//! polarization turns clockwise for an observer looking towards the source.
use crate::material::Material;
use crate::math::*;
use crate::thinfilm::anisotropic::{modes, s_vector, Modes};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Crystal {
    /// `uniaxial` (indices `[n_o, n_e]`) or `biaxial` (indices `[n_x, n_y, n_z]`).
    #[serde(default = "default_kind")]
    pub kind: String,
    pub indices: Vec<Material>,
    /// Uniaxial optic axis in the surface's local frame.
    #[serde(default = "default_axis")]
    pub axis: [f64; 3],
    /// Biaxial crystal axes: Z-Y-Z Euler angles (degrees) from the surface's local frame.
    #[serde(default)]
    pub euler: [f64; 3],
    /// Traced mode: `o`, `e` (uniaxial), `slow`, `fast`.
    #[serde(default = "default_mode")]
    pub mode: String,
    /// `local` (axis / Euler angles in the surface frame) or `global`.
    #[serde(default = "default_frame")]
    pub frame: String,
    /// Optical rotatory power along the optic axis (deg/mm, positive = dextrorotatory).
    #[serde(default)]
    pub rotation_deg_per_mm: f64,
    /// Wavelength (µm) at which `rotation_deg_per_mm` is given (Biot's law λ⁻² elsewhere).
    #[serde(default = "default_rot_wl")]
    pub rotation_wl_um: f64,
}
fn default_frame() -> String {
    "local".into()
}
fn default_rot_wl() -> f64 {
    0.5893
}
impl Default for Crystal {
    fn default() -> Crystal {
        Crystal { kind: default_kind(), indices: vec![], axis: default_axis(), euler: [0.0; 3], mode: default_mode(), frame: default_frame(), rotation_deg_per_mm: 0.0, rotation_wl_um: default_rot_wl() }
    }
}

fn default_kind() -> String {
    "uniaxial".into()
}
fn default_axis() -> [f64; 3] {
    [0.0, 0.0, 1.0]
}
fn default_mode() -> String {
    "o".into()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sel {
    Ordinary,
    Extraordinary,
    Slow,
    Fast,
}

impl Sel {
    pub fn parse(s: &str) -> Result<Sel, String> {
        match s.to_ascii_lowercase().as_str() {
            "o" | "ordinary" => Ok(Sel::Ordinary),
            "e" | "extraordinary" => Ok(Sel::Extraordinary),
            "slow" => Ok(Sel::Slow),
            "fast" => Ok(Sel::Fast),
            m => Err(format!("unknown crystal mode '{m}' (o, e, slow or fast)")),
        }
    }
}

/// A crystal at one wavelength, in global coordinates.
#[derive(Clone, Debug)]
pub struct Resolved {
    pub eps: CM3,
    /// Uniaxial optic axis (global), for o/e labelling.
    pub axis: Option<V3>,
    pub sel: Sel,
    /// Gyration magnitude (optical activity), 0 for none.
    pub g: f64,
}

impl Resolved {
    pub fn with_sel(&self, sel: Sel) -> Resolved {
        Resolved { sel, ..self.clone() }
    }
}

impl Crystal {
    pub fn resolve(&self, rot_local: &M3, wl_um: f64) -> Result<Resolved, String> {
        let sel = Sel::parse(&self.mode)?;
        let rot = &match self.frame.to_ascii_lowercase().as_str() {
            "local" => *rot_local,
            "global" => M3::identity(),
            f => return Err(format!("unknown crystal frame '{f}' (local or global)")),
        };
        let n: Vec<C> = self.indices.iter().map(|m| m.index(wl_um)).collect();
        if n.iter().any(|x| !x.re.is_finite()) {
            return Err("a crystal index is undefined at this wavelength".into());
        }
        match self.kind.to_ascii_lowercase().as_str() {
            "uniaxial" => {
                if n.len() != 2 {
                    return Err("a uniaxial crystal needs indices [n_o, n_e]".into());
                }
                let a = rot * V3::new(self.axis[0], self.axis[1], self.axis[2]);
                let an = a.norm();
                if !(an > 0.0) {
                    return Err("the optic axis must not be zero".into());
                }
                let a = a / an;
                let (eo, ee) = (n[0] * n[0], n[1] * n[1]);
                let mut eps = CM3::zeros();
                for i in 0..3 {
                    for j in 0..3 {
                        eps[(i, j)] = (ee - eo) * (a[i] * a[j]) + if i == j { eo } else { c(0.0, 0.0) };
                    }
                }
                let g = gyration(self, n[0].re, wl_um);
                Ok(Resolved { eps, axis: Some(a), sel, g })
            }
            "biaxial" => {
                if n.len() != 3 {
                    return Err("a biaxial crystal needs indices [n_x, n_y, n_z]".into());
                }
                if matches!(sel, Sel::Ordinary | Sel::Extraordinary) {
                    return Err("biaxial crystals have no ordinary ray: use mode slow or fast".into());
                }
                let d = |x: f64| x.to_radians();
                let r = rot * euler_zyz(d(self.euler[0]), d(self.euler[1]), d(self.euler[2]));
                let mut eps = CM3::zeros();
                for i in 0..3 {
                    for j in 0..3 {
                        let mut s = c(0.0, 0.0);
                        for k in 0..3 {
                            s += n[k] * n[k] * (r[(i, k)] * r[(j, k)]);
                        }
                        eps[(i, j)] = s;
                    }
                }
                let nm = ((n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).re / 3.0).sqrt();
                let g = gyration(self, nm, wl_um);
                Ok(Resolved { eps, axis: None, sel, g })
            }
            k => Err(format!("unknown crystal kind '{k}' (uniaxial or biaxial)")),
        }
    }
}

/// g such that the circular modes along k̂ differ by Δn = g/n, rotating the
/// plane of polarization by ρ = πΔn/λ per unit length (sign: dextro = clockwise
/// seen facing the source, i.e. ψ decreasing in the right-handed (x′, y′) basis).
fn gyration(c: &Crystal, n: f64, wl_um: f64) -> f64 {
    if c.rotation_deg_per_mm == 0.0 {
        return 0.0;
    }
    let rho = c.rotation_deg_per_mm.to_radians() * (c.rotation_wl_um / wl_um).powi(2); // rad/mm
    rho * n * (wl_um / 1000.0) / std::f64::consts::PI
}

/// One side of an interface.
#[derive(Clone, Copy)]
pub enum Side<'a> {
    Iso(C),
    Crystal(&'a Resolved),
}

/// All four outgoing amplitudes at an interface, per incident field.
pub struct Split {
    /// Columns u, v, η (frame → global).
    pub frame: M3,
    pub alpha: f64,
    pub a: Modes,
    pub b: Modes,
    /// Incident tangential fields (frame): (E, H) per column.
    pub inc: Vec<(CV3, CV3)>,
    /// `[r₀, r₁, t₀, t₁]` per incident column: reflected modes a.e[2], a.e[3]; transmitted b.e[0], b.e[1].
    pub amps: Vec<[C; 4]>,
}

fn to_frame(eps: &CM3, r: &M3) -> CM3 {
    let mut o = CM3::zeros();
    for i in 0..3 {
        for j in 0..3 {
            let mut s = c(0.0, 0.0);
            for k in 0..3 {
                for l in 0..3 {
                    s += eps[(k, l)] * (r[(k, i)] * r[(l, j)]);
                }
            }
            o[(i, j)] = s;
        }
    }
    o
}

fn side_modes(side: &Side, r: &M3, alpha: f64) -> Result<Modes, String> {
    let s = s_vector(alpha, 0.0, None);
    match side {
        Side::Iso(n) => {
            let mut e = CM3::zeros();
            for i in 0..3 {
                e[(i, i)] = n * n;
            }
            modes(&e, alpha, 0.0, &s)
        }
        Side::Crystal(res) => {
            let ef = to_frame(&res.eps, r);
            let m0 = modes(&ef, alpha, 0.0, &s)?;
            if res.g == 0.0 {
                return Ok(m0);
            }
            // gyration with k̂ of each family from the non-gyrotropic solution
            let khat = |q: C| {
                let v = V3::new(alpha, 0.0, q.re);
                v / v.norm()
            };
            let gy = |k: V3| -> CM3 {
                let g = res.g;
                let i = |x: f64| c(0.0, g * x);
                let mut m = ef;
                m[(0, 1)] += i(-k.z);
                m[(0, 2)] += i(k.y);
                m[(1, 0)] += i(k.z);
                m[(1, 2)] += i(-k.x);
                m[(2, 0)] += i(-k.y);
                m[(2, 1)] += i(k.x);
                m
            };
            let kf = khat((m0.q[0] + m0.q[1]) * 0.5);
            let kb = khat((m0.q[2] + m0.q[3]) * 0.5);
            let mf = modes(&gy(kf), alpha, 0.0, &s)?;
            let mb = modes(&gy(kb), alpha, 0.0, &s)?;
            Ok(Modes { q: [mf.q[0], mf.q[1], mb.q[2], mb.q[3]], e: [mf.e[0], mf.e[1], mb.e[2], mb.e[3]], h: [mf.h[0], mf.h[1], mb.h[2], mb.h[3]] })
        }
    }
}

/// A thin-film stack at a crystal face: layer tensors (global) and thicknesses
/// (nm), in the order the incident light meets them.
#[derive(Clone, Copy)]
pub struct Stack<'a> {
    pub layers: &'a [(CM3, f64)],
    pub wl_um: f64,
}

impl Stack<'_> {
    pub const NONE: Stack<'static> = Stack { layers: &[], wl_um: 0.55 };
}

fn inv4c(a: &[[C; 4]; 4]) -> Result<[[C; 4]; 4], String> {
    let mut m = *a;
    let mut o = [[c(0.0, 0.0); 4]; 4];
    for (i, row) in o.iter_mut().enumerate() {
        row[i] = c(1.0, 0.0);
    }
    for col in 0..4 {
        let mut p = col;
        for r in col + 1..4 {
            if m[r][col].norm() > m[p][col].norm() {
                p = r;
            }
        }
        if !(m[p][col].norm() > 1e-300) {
            return Err("singular layer matrix".into());
        }
        m.swap(col, p);
        o.swap(col, p);
        let piv = m[col][col];
        for k in 0..4 {
            m[col][k] /= piv;
            o[col][k] /= piv;
        }
        for r in 0..4 {
            if r != col {
                let f = m[r][col];
                if f != c(0.0, 0.0) {
                    for k in 0..4 {
                        let (a1, b1) = (m[col][k], o[col][k]);
                        m[r][k] -= f * a1;
                        o[r][k] -= f * b1;
                    }
                }
            }
        }
    }
    Ok(o)
}

fn mul4c(a: &[[C; 4]; 4], b: &[[C; 4]; 4]) -> [[C; 4]; 4] {
    let mut o = [[c(0.0, 0.0); 4]; 4];
    for i in 0..4 {
        for j in 0..4 {
            let mut s = c(0.0, 0.0);
            for k in 0..4 {
                s += a[i][k] * b[k][j];
            }
            o[i][j] = s;
        }
    }
    o
}

/// Total transfer matrix ψ(top) = T ψ(bottom) of a stack in the interface frame.
fn stack_matrix(stack: &Stack, r: &M3, alpha: f64) -> Result<[[C; 4]; 4], String> {
    let mut t = [[c(0.0, 0.0); 4]; 4];
    for (i, row) in t.iter_mut().enumerate() {
        row[i] = c(1.0, 0.0);
    }
    let k0d = |d_nm: f64| 2.0 * std::f64::consts::PI * d_nm / (stack.wl_um * 1000.0);
    let s = s_vector(alpha, 0.0, None);
    for (eps, d) in stack.layers {
        let m = modes(&to_frame(eps, r), alpha, 0.0, &s)?;
        let mut psi = [[c(0.0, 0.0); 4]; 4];
        for j in 0..4 {
            psi[0][j] = m.e[j].x;
            psi[1][j] = m.e[j].y;
            psi[2][j] = m.h[j].x;
            psi[3][j] = m.h[j].y;
        }
        let pinv = inv4c(&psi)?;
        let mut pd = psi;
        for j in 0..4 {
            let ph = (c(0.0, -1.0) * m.q[j] * k0d(*d)).exp();
            for row in pd.iter_mut() {
                row[j] *= ph;
            }
        }
        t = mul4c(&t, &mul4c(&pd, &pinv));
    }
    Ok(t)
}

fn solve4(m: &mut [[C; 4]; 4], b: &mut [C; 4]) -> Result<[C; 4], String> {
    for col in 0..4 {
        let mut p = col;
        for r in col + 1..4 {
            if m[r][col].norm() > m[p][col].norm() {
                p = r;
            }
        }
        if !(m[p][col].norm() > 1e-300) {
            return Err("singular crystal interface".into());
        }
        m.swap(col, p);
        b.swap(col, p);
        for r in col + 1..4 {
            let f = m[r][col] / m[col][col];
            for k in col..4 {
                let v = m[col][k];
                m[r][k] -= f * v;
            }
            let v = b[col];
            b[r] -= f * v;
        }
    }
    let mut x = [c(0.0, 0.0); 4];
    for col in (0..4).rev() {
        let mut s = b[col];
        for k in col + 1..4 {
            s -= m[col][k] * x[k];
        }
        x[col] = s / m[col][col];
    }
    Ok(x)
}

fn frame_for(kvec: &V3, eta: &V3) -> (M3, f64) {
    let kt = kvec - eta * kvec.dot(eta);
    let ktn = kt.norm();
    let u = if ktn > 1e-12 {
        kt / ktn
    } else {
        let mut t = V3::x() - eta * eta.x;
        if t.norm() < 1e-6 {
            t = V3::y() - eta * eta.y;
        }
        t.normalize()
    };
    let v = eta.cross(&u);
    (M3::from_columns(&[u, v, *eta]), if ktn > 1e-12 { ktn } else { 0.0 })
}

fn rt_c(r: &M3, v: &CV3) -> CV3 {
    let mut o = CV3::zeros();
    for i in 0..3 {
        o[i] = v[0] * r[(0, i)] + v[1] * r[(1, i)] + v[2] * r[(2, i)];
    }
    o
}
fn r_c(r: &M3, v: &CV3) -> CV3 {
    let mut o = CV3::zeros();
    for i in 0..3 {
        o[i] = v[0] * r[(i, 0)] + v[1] * r[(i, 1)] + v[2] * r[(i, 2)];
    }
    o
}
fn poynting_z(e: &CV3, h: &CV3) -> f64 {
    (e.x * h.y.conj() - e.y * h.x.conj()).re
}

/// Solve the interface for the incident wave vector `kvec` (= phase index × k̂)
/// and, in a crystal, the incident mode field `e_in` (global).
pub fn split(inc: Side, kvec: &V3, e_in: Option<&CV3>, eta: &V3, out: Side) -> Result<Split, String> {
    split_stack(inc, kvec, e_in, eta, out, &Stack::NONE)
}

pub fn split_stack(inc: Side, kvec: &V3, e_in: Option<&CV3>, eta: &V3, out: Side, stack: &Stack) -> Result<Split, String> {
    let (frame, alpha) = frame_for(kvec, eta);
    let a = side_modes(&inc, &frame, alpha)?;
    let b = side_modes(&out, &frame, alpha)?;
    let tm = if stack.layers.is_empty() { None } else { Some(stack_matrix(stack, &frame, alpha)?) };
    let incf: Vec<(CV3, CV3)> = match (&inc, e_in) {
        (Side::Crystal(_), Some(e)) => {
            let ef = rt_c(&frame, e);
            let kf = CV3::new(c(alpha, 0.0), c(0.0, 0.0), c(kvec.dot(eta), 0.0));
            vec![(ef, ccross(&kf, &ef))]
        }
        _ => vec![(a.e[0], a.h[0]), (a.e[1], a.h[1])],
    };
    let mut amps = Vec::new();
    for (e, h) in &incf {
        let mut m = [[c(0.0, 0.0); 4]; 4];
        let cols = [(a.e[2], a.h[2], 1.0, false), (a.e[3], a.h[3], 1.0, false), (b.e[0], b.h[0], -1.0, true), (b.e[1], b.h[1], -1.0, true)];
        for (j, (ee, hh, sg, through)) in cols.iter().enumerate() {
            let mut v = [ee.x, ee.y, hh.x, hh.y];
            if let (true, Some(t)) = (*through, &tm) {
                let mut w = [c(0.0, 0.0); 4];
                for i in 0..4 {
                    for k in 0..4 {
                        w[i] += t[i][k] * v[k];
                    }
                }
                v = w;
            }
            for i in 0..4 {
                m[i][j] = v[i] * *sg;
            }
        }
        let mut rhs = [-e.x, -e.y, -h.x, -h.y];
        amps.push(solve4(&mut m, &mut rhs)?);
    }
    Ok(Split { frame, alpha, a, b, inc: incf, amps })
}

/// Result of refracting into the traced mode.
#[derive(Clone, Debug)]
pub struct Refraction {
    /// Unit wave direction and phase index after the surface.
    pub k_out: V3,
    pub n_out: f64,
    /// Ray (energy) direction after the surface.
    pub dir_out: V3,
    /// Field of the traced crystal mode (unit, global); `None` in an isotropic medium.
    pub e_out: Option<CV3>,
    pub prt: CM3,
    pub flux: f64,
    pub interaction: crate::ray::Interaction,
    /// After a reflection inside a crystal: the label of the traced reflected mode.
    pub sel_out: Option<Sel>,
}

/// Index (0 or 1) of the forward mode of `b` selected by `sel`.
pub fn select_mode(b: &Modes, alpha: f64, res: &Resolved, frame: &M3) -> usize {
    select_in(b, [0, 1], alpha, res, res.sel, frame)
}

/// Which of the two modes `idx` of `b` carries the label `sel`.
pub fn select_in(b: &Modes, idx: [usize; 2], alpha: f64, res: &Resolved, sel: Sel, frame: &M3) -> usize {
    let (i0, i1) = (idx[0], idx[1]);
    match sel {
        Sel::Ordinary | Sel::Extraordinary => {
            let ax = res.axis.unwrap_or(V3::z());
            let af = frame.transpose() * ax;
            let ov = |j: usize| (b.e[j].x * af.x + b.e[j].y * af.y + b.e[j].z * af.z).norm();
            let o = if ov(i0) <= ov(i1) { i0 } else { i1 };
            if sel == Sel::Ordinary { o } else if o == i0 { i1 } else { i0 }
        }
        Sel::Slow | Sel::Fast => {
            let n = |j: usize| (alpha * alpha + b.q[j].re * b.q[j].re).sqrt();
            let slow = if n(i0) >= n(i1) { i0 } else { i1 };
            if sel == Sel::Slow { slow } else if slow == i0 { i1 } else { i0 }
        }
    }
}

pub fn refract(inc: Side, k_unit: &V3, n_in: f64, e_in: Option<&CV3>, eta: &V3, out: Side) -> Result<Refraction, String> {
    interact(inc, k_unit, n_in, e_in, eta, out, &Stack::NONE, false, None)
}

/// Which outgoing wave to build: the full isotropic reflected / transmitted
/// field, or one crystal mode (index into the medium's four modes).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Which {
    ReflIso,
    Refl(usize),
    TransIso,
    Trans(usize),
}

fn evanescent(q: C) -> bool {
    q.im.abs() > 1e-9 * (1.0 + q.norm())
}

/// Build the outgoing wave `which` of a solved interface.
fn build(sp: &Split, inc: &Side, e_in: Option<&CV3>, k_unit: &V3, which: Which, mirror: bool, tir: bool, sel_out: Option<Sel>) -> Refraction {
    use crate::ray::Interaction;
    let (r, a, b) = (&sp.frame, &sp.a, &sp.b);
    let (reflect, md, mi, fields): (bool, &Modes, usize, Vec<CV3>) = match which {
        Which::ReflIso => (true, a, 2, sp.amps.iter().map(|t| a.e[2] * t[0] + a.e[3] * t[1]).collect()),
        Which::Refl(m) => (true, a, m, sp.amps.iter().map(|t| a.e[m] * t[m - 2]).collect()),
        Which::TransIso => (false, b, 0, sp.amps.iter().map(|t| b.e[0] * t[2] + b.e[1] * t[3]).collect()),
        Which::Trans(m) => (false, b, m, sp.amps.iter().map(|t| b.e[m] * t[2 + m]).collect()),
    };
    let kf = V3::new(sp.alpha, 0.0, md.q[mi].re);
    let kg = r * kf;
    let n_out = kg.norm();
    let k_out = kg / n_out;
    let sv = {
        let (e, h) = (md.e[mi], md.h[mi]);
        let s = V3::new((e.y * h.z.conj() - e.z * h.y.conj()).re, (e.z * h.x.conj() - e.x * h.z.conj()).re, (e.x * h.y.conj() - e.y * h.x.conj()).re);
        r * s
    };
    let dir_out = if sv.norm() > 0.0 { sv / sv.norm() } else { k_out };
    let s_out = poynting_z(&md.e[mi], &md.h[mi]);
    let s_in = poynting_z(&sp.inc[0].0, &sp.inc[0].1);
    let flux = if s_in.abs() > 0.0 { (s_out / s_in).abs() } else { 0.0 };
    let cv_ = |v: &V3| CV3::new(c(v.x, 0.0), c(v.y, 0.0), c(v.z, 0.0));
    let outer = |a: &CV3, bconj: &CV3| -> CM3 {
        let mut m = CM3::zeros();
        for i in 0..3 {
            for j in 0..3 {
                m[(i, j)] = a[i] * bconj[j];
            }
        }
        m
    };
    let conj = |v: &CV3| v.map(|x| x.conj());
    let prt = match (inc, e_in) {
        (Side::Crystal(_), Some(e)) => {
            let ein = *e;
            let kin = cv_(k_unit);
            let proj = ein.x.conj() * kin.x + ein.y.conj() * kin.y + ein.z.conj() * kin.z;
            let w = kin - ein * proj;
            let wn = (w.x.norm_sqr() + w.y.norm_sqr() + w.z.norm_sqr()).sqrt();
            let mut p = outer(&r_c(r, &fields[0]), &conj(&ein));
            if wn > 1e-12 {
                p += outer(&cv_(&k_out), &conj(&(w / c(wn, 0.0))));
            }
            p
        }
        _ => {
            let sg = r_c(r, &sp.a.e[0]).map(|x| c(x.re, 0.0));
            let pg = r_c(r, &sp.a.e[1]).map(|x| c(x.re, 0.0));
            let pn = (pg.x.norm_sqr() + pg.y.norm_sqr() + pg.z.norm_sqr()).sqrt();
            let pg = pg / c(pn, 0.0);
            outer(&r_c(r, &fields[0]), &sg) + outer(&r_c(r, &fields[1]), &pg) + outer(&cv_(&k_out), &cv_(k_unit))
        }
    };
    let e_out = match which {
        Which::Refl(m) => Some(r_c(r, &a.e[m])),
        Which::Trans(m) => Some(r_c(r, &b.e[m])),
        _ => None,
    };
    let interaction = if !reflect { Interaction::Refract } else if mirror { Interaction::Reflect } else if tir { Interaction::Tir } else { Interaction::Reflect };
    Refraction { k_out, n_out, dir_out, e_out, prt, flux, interaction, sel_out }
}

/// Refraction into the traced mode of `out`, or — at a mirror (`mirror`) or
/// when every transmitted mode is evanescent — reflection into the incident
/// medium (mode `refl_sel`, default the incident label, in a crystal).
#[allow(clippy::too_many_arguments)]
pub fn interact(inc: Side, k_unit: &V3, n_in: f64, e_in: Option<&CV3>, eta: &V3, out: Side, stack: &Stack, mirror: bool, refl_sel: Option<Sel>) -> Result<Refraction, String> {
    let kvec = k_unit * n_in;
    let sp = split_stack(inc, &kvec, e_in, eta, out, stack)?;
    let (r, a, b) = (&sp.frame, &sp.a, &sp.b);
    let tir = !mirror && evanescent(b.q[0]) && evanescent(b.q[1]);
    let (which, sel_out) = if mirror || tir {
        match &inc {
            Side::Iso(_) => (Which::ReflIso, None),
            Side::Crystal(res) => {
                let sel = refl_sel.unwrap_or(res.sel);
                let m = select_in(a, [2, 3], sp.alpha, res, sel, r);
                if evanescent(a.q[m]) {
                    return Err("the reflected crystal mode is evanescent here".into());
                }
                (Which::Refl(m), Some(sel))
            }
        }
    } else {
        match &out {
            Side::Iso(_) => (Which::TransIso, None),
            Side::Crystal(res) => {
                let m = select_mode(b, sp.alpha, res, r);
                if evanescent(b.q[m]) {
                    return Err("the traced crystal mode is evanescent here".into());
                }
                (Which::Trans(m), None)
            }
        }
    };
    Ok(build(&sp, &inc, e_in, k_unit, which, mirror, tir, sel_out))
}

/// Label of mode `m` of a crystal medium among its family `idx` (o/e for
/// uniaxial, slow/fast otherwise).
fn label(md: &Modes, idx: [usize; 2], alpha: f64, res: &Resolved, frame: &M3, m: usize) -> Sel {
    if res.axis.is_some() {
        let o = select_in(md, idx, alpha, res, Sel::Ordinary, frame);
        if m == o { Sel::Ordinary } else { Sel::Extraordinary }
    } else {
        let sl = select_in(md, idx, alpha, res, Sel::Slow, frame);
        if m == sl { Sel::Slow } else { Sel::Fast }
    }
}

/// Every propagating outgoing wave at an interface (non-sequential splitting):
/// the reflected field (or each reflected crystal mode) and the transmitted
/// field (or each transmitted crystal mode), with the crystal mode label.
#[allow(clippy::too_many_arguments)]
pub fn children(inc: Side, k_unit: &V3, n_in: f64, e_in: Option<&CV3>, eta: &V3, out: Side, stack: &Stack, mirror: bool) -> Result<Vec<(Refraction, Option<Sel>)>, String> {
    let kvec = k_unit * n_in;
    let sp = split_stack(inc, &kvec, e_in, eta, out, stack)?;
    let (r, a, b) = (&sp.frame, &sp.a, &sp.b);
    let tir = !mirror && evanescent(b.q[0]) && evanescent(b.q[1]);
    let mut v = Vec::new();
    match &inc {
        Side::Iso(_) => {
            if !evanescent(a.q[2]) {
                v.push((build(&sp, &inc, e_in, k_unit, Which::ReflIso, mirror, tir, None), None));
            }
        }
        Side::Crystal(res) => {
            for m in [2usize, 3] {
                if !evanescent(a.q[m]) {
                    let l = label(a, [2, 3], sp.alpha, res, r, m);
                    v.push((build(&sp, &inc, e_in, k_unit, Which::Refl(m), mirror, tir, Some(l)), Some(l)));
                }
            }
        }
    }
    match &out {
        Side::Iso(_) => {
            if !evanescent(b.q[0]) {
                v.push((build(&sp, &inc, e_in, k_unit, Which::TransIso, mirror, tir, None), None));
            }
        }
        Side::Crystal(res) => {
            for m in [0usize, 1] {
                if !evanescent(b.q[m]) {
                    let l = label(b, [0, 1], sp.alpha, res, r, m);
                    v.push((build(&sp, &inc, e_in, k_unit, Which::Trans(m), mirror, tir, None), Some(l)));
                }
            }
        }
    }
    Ok(v)
}

/// Power reflectance and transmittance of every outgoing mode for each incident
/// column of a split (`[R₀, R₁, T₀, T₁]`), from normal Poynting components.
pub fn powers(sp: &Split) -> Vec<[f64; 4]> {
    sp.inc
        .iter()
        .zip(&sp.amps)
        .map(|((e, h), t)| {
            let s_in = poynting_z(e, h);
            let mut o = [0.0; 4];
            if s_in == 0.0 {
                return o; // grazing incidence: no power crosses the interface
            }
            for (j, idx) in [(0usize, 2usize), (1, 3)] {
                o[j] = -t[j].norm_sqr() * poynting_z(&sp.a.e[idx], &sp.a.h[idx]) / s_in;
            }
            for j in 0..2 {
                o[2 + j] = t[2 + j].norm_sqr() * poynting_z(&sp.b.e[j], &sp.b.h[j]) / s_in;
            }
            o
        })
        .collect()
}
