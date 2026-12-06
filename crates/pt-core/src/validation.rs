//! Physics validation suite. Every case compares a computed number with a value
//! from the literature, a closed-form textbook result, or an independent
//! implementation. `cargo test` asserts that all cases pass; `pt validate`
//! renders them as a report.
use crate::analysis;
use crate::material::Material;
use crate::math::*;
use crate::polarization as pol;
use crate::prt::{self, Basis};
use crate::ray::Ray;
use crate::surface::*;
use crate::system::*;
use crate::thinfilm::anisotropic::{self as aniso, AnisoLayer};
use crate::thinfilm::coating::*;
use crate::thinfilm::isotropic::{self as iso, IsoLayer};
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
pub struct Case {
    pub id: String,
    pub group: String,
    pub title: String,
    /// Where the expected value comes from.
    pub reference: String,
    pub unit: String,
    pub expected: f64,
    pub computed: f64,
    /// Absolute tolerance on `computed − expected`.
    pub tolerance: f64,
    pub pass: bool,
    pub note: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Series {
    pub name: String,
    pub x: Vec<f64>,
    pub y: Vec<f64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Figure {
    pub id: String,
    pub title: String,
    pub caption: String,
    pub x_label: String,
    pub y_label: String,
    pub series: Vec<Series>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub cases: Vec<Case>,
    pub figures: Vec<Figure>,
}

impl Report {
    #[allow(clippy::too_many_arguments)]
    pub fn add(&mut self, id: &str, group: &str, title: &str, reference: &str, unit: &str, expected: f64, computed: f64, tol: f64, note: &str) {
        self.cases.push(Case {
            id: id.into(),
            group: group.into(),
            title: title.into(),
            reference: reference.into(),
            unit: unit.into(),
            expected,
            computed,
            tolerance: tol,
            pass: (computed - expected).abs() <= tol && computed.is_finite(),
            note: note.into(),
        });
    }
    pub fn all_pass(&self) -> bool {
        self.cases.iter().all(|c| c.pass)
    }
}

const G_MAT: &str = "Materials";
const G_FRES: &str = "Fresnel & PRT calculus";
const G_ISO: &str = "Isotropic thin films (Macleod)";
const G_ANISO: &str = "Anisotropic thin films (Mansuripur)";
const G_TRACE: &str = "Ray tracing";
const G_POL: &str = "Jones / Mueller algebra";

const RII_BK7: &str = include_str!("../../../data/rii/N-BK7.yml");
const RII_SIO2: &str = include_str!("../../../data/rii/SiO2-Malitson.yml");
const RII_AL: &str = include_str!("../../../data/rii/Al-Rakic.yml");

fn cdiff2(a: &CM2, b: &CM2) -> f64 {
    (a - b).iter().map(|x| x.norm()).fold(0.0, f64::max)
}

/// Mansuripur's quadrilayer (Sec. VIII): air | SiOx 143.2 nm | MO 20 nm |
/// SiOx 143.2 nm | Al 500 nm | glass, λ = 830 nm. `m` is the magnetization
/// direction in the paper's frame (z out of the stack toward the source).
pub fn quadrilayer(m: &V3) -> Vec<AnisoLayer> {
    quadrilayer_scaled(m, 1.0)
}

/// As [`quadrilayer`] with the gyration (off-diagonal) term multiplied by `g_scale`.
pub fn quadrilayer_scaled(m: &V3, g_scale: f64) -> Vec<AnisoLayer> {
    // paper frame → solver frame (z along travel): rotate π about x
    let d = CM3::from_diagonal(&CV3::new(c(1.0, 0.0), c(-1.0, 0.0), c(-1.0, 0.0)));
    let mo = d * magneto_optic_tensor(c(-4.8984, 19.415), c(0.4322, 0.0058) * g_scale, m) * d;
    let sio = CM3::identity() * c(1.449 * 1.449, 0.0);
    let al = CM3::identity() * (c(2.75, 8.31) * c(2.75, 8.31));
    vec![
        AnisoLayer { eps: sio, d_nm: 143.2 },
        AnisoLayer { eps: mo, d_nm: 20.0 },
        AnisoLayer { eps: sio, d_nm: 143.2 },
        AnisoLayer { eps: al, d_nm: 500.0 },
    ]
}

fn quad_r(m: &V3, theta_deg: f64) -> CM2 {
    aniso::solve(c(1.0, 0.0), &quadrilayer(m), c(1.5, 0.0), 0.83, theta_deg.to_radians().sin(), 0.0, None)
        .expect("quadrilayer")
        .r
}

/// Kerr rotation and ellipticity (degrees) of the reflected beam for incident
/// polarization `inc` (0 = s, 1 = p).
fn kerr(r: &CM2, inc: usize) -> (f64, f64) {
    let other = 1 - inc;
    let chi = r[(other, inc)] / r[(inc, inc)];
    let (psi, el) = pol::ellipse(c(1.0, 0.0), chi);
    (psi.to_degrees(), el.to_degrees())
}

/// The paper's printed quartic coefficients (Eq. 20), ascending powers of k_z/k₀.
fn paper_quartic(e: &CM3, kx: f64, ky: f64) -> [C; 5] {
    let (xx, xy, xz) = (e[(0, 0)], e[(0, 1)], e[(0, 2)]);
    let (yx, yy, yz) = (e[(1, 0)], e[(1, 1)], e[(1, 2)]);
    let (zx, zy, zz) = (e[(2, 0)], e[(2, 1)], e[(2, 2)]);
    let s = kx * kx + ky * ky;
    let a = (xz + zx) / zz * kx + (yz + zy) / zz * ky;
    let b = (c(1.0, 0.0) + xx / zz) * (kx * kx)
        + (c(1.0, 0.0) + yy / zz) * (ky * ky)
        + (xy + yx) / zz * (kx * ky)
        + ((xz * zx + yz * zy) / zz - xx - yy);
    let cc = ((xz + zx) / zz * kx + (yz + zy) / zz * ky) * s
        + ((xy * yz + yx * zy) / zz - yy / zz * (xz + zx)) * kx
        + ((xy * zx + yx * xz) / zz - xx / zz * (yz + zy)) * ky;
    let d = (xx / zz * (kx * kx) + yy / zz * (ky * ky) + (xy + yx) / zz * (kx * ky) - xx * yy / zz) * s
        + ((xy * yx + xz * zx) / zz - xx) * (kx * kx)
        + ((xy * yx + yz * zy) / zz - yy) * (ky * ky)
        + ((xz * zy + zx * yz) / zz - xy - yx) * (kx * ky)
        + (xx * yy + (xy * yz * zx + yx * zy * xz) / zz - xy * yx - xx / zz * yz * zy - yy / zz * xz * zx);
    [d, cc, b, a, c(1.0, 0.0)]
}

/// Multilayer reflective polarizer used as the pancake-lens demonstration:
/// three quarter-wave packets of birefringent/isotropic pairs.
pub fn reflective_polarizer() -> Coating {
    let mut coat = Coating::new("Multilayer reflective polarizer (demo)");
    for center in [0.45, 0.50, 0.55, 0.60, 0.66] {
        coat = coat.repeat(40, |g| {
            g.labeled("birefringent", Medium::biaxial_in_plane(1.80, 1.57, 1.57, 0.0), Thickness::Qwot { at_um: center })
                .labeled("isotropic", Medium::index(1.57), Thickness::Qwot { at_um: center })
        });
    }
    coat
}

/// Run every validation case.
pub fn run() -> Report {
    let mut rep = Report::default();
    let one = c(1.0, 0.0);
    let zero = c(0.0, 0.0);

    // ───────────── Materials ─────────────
    let bk7 = Material::builtin("N-BK7").unwrap();
    rep.add("MAT-1", G_MAT, "N-BK7 index at the d line (587.5618 nm)", "SCHOTT N-BK7 data sheet: n_d = 1.51680", "", 1.51680, bk7.index(0.5875618).re, 5e-6, "Built-in Sellmeier catalog entry.");
    let nf = bk7.index(0.4861327).re;
    let nc = bk7.index(0.6562725).re;
    rep.add("MAT-2", G_MAT, "N-BK7 Abbe number ν_d", "SCHOTT N-BK7 data sheet: ν_d = 64.17", "", 64.17, (bk7.index(0.5875618).re - 1.0) / (nf - nc), 0.01, "");
    let sio2 = Material::from_rii_yaml("SiO2", RII_SIO2).unwrap();
    rep.add("MAT-3", G_MAT, "Fused silica index at 587.5618 nm", "Malitson, JOSA 55, 1205 (1965): n_d = 1.45846", "", 1.45846, sio2.index(0.5875618).re, 5e-6, "Parsed from a RefractiveIndex.info YAML file (formula 1).");
    let bk7_rii = Material::from_rii_yaml("N-BK7", RII_BK7).unwrap();
    rep.add("MAT-4", G_MAT, "RefractiveIndex.info loader vs built-in catalog (N-BK7, 400–1600 nm)", "Self-consistency of two code paths (formula 2 parser vs Sellmeier)", "max |Δn|", 0.0,
        (0..=24).map(|i| 0.4 + 0.05 * i as f64).map(|l| (bk7_rii.index(l).re - bk7.index(l).re).abs()).fold(0.0, f64::max), 1e-12, "");
    let al = Material::from_rii_yaml("Al", RII_AL).unwrap().index(0.65225);
    rep.add("MAT-5", G_MAT, "Tabulated n,k loader: aluminium at a tabulated wavelength (652.25 nm)", "Rakić, Appl. Opt. 34, 4755 (1995), table row as distributed by RefractiveIndex.info: n = 1.5724, κ = 7.7354", "|ΔN|", 0.0, (al - c(1.5724, 7.7354)).norm(), 1e-12, "Checks the YAML table parser and interpolation at a node.");

    // n_d and ν_d as listed in the SCHOTT catalogue entries distributed by RefractiveIndex.info (data/rii/)
    for (name, nd, vd) in [("N-SK16", 1.62041, 60.32), ("N-F2", 1.62005, 36.43)] {
        let m = Material::builtin(name).unwrap();
        let (d, f, c_) = (m.index(0.5875618).re, m.index(0.4861327).re, m.index(0.6562725).re);
        let id = if name == "N-SK16" { ("MAT-6", "MAT-7") } else { ("MAT-8", "MAT-9") };
        rep.add(id.0, G_MAT, &format!("{name} index at the d line"), &format!("SCHOTT catalogue {name}: n_d = {nd:.5}"), "", nd, d, 5e-6, "Built-in Sellmeier catalog entry (used by the Cooke triplet example).");
        rep.add(id.1, G_MAT, &format!("{name} Abbe number ν_d"), &format!("SCHOTT catalogue {name}: ν_d = {vd:.2}"), "", vd, (d - 1.0) / (f - c_), 0.01, "");
    }

    // ───────────── Fresnel & PRT ─────────────
    let f0 = iso::fresnel(one, c(1.5, 0.0), 0.0);
    rep.add("FRE-1", G_FRES, "Normal-incidence reflectance, air → n = 1.5", "Born & Wolf §1.5.3: R = ((n−1)/(n+1))² = 0.04", "", 0.04, f0.rs(), 1e-14, "");
    rep.add("FRE-2", G_FRES, "r_s = −r_p at normal incidence (PRT basis sign convention)", "Chipman, Lam & Young, Polarized Light and Optical Systems, ch. 8–9", "|r_s + r_p|", 0.0, (f0.r[(0, 0)] + f0.r[(1, 1)]).norm(), 1e-15, "");
    let brew = 1.5f64.atan();
    let fb = iso::fresnel(one, c(1.5, 0.0), brew.sin());
    rep.add("FRE-3", G_FRES, "R_p at Brewster's angle θ_B = arctan 1.5 = 56.31°", "Born & Wolf §1.5.3: R_p(θ_B) = 0", "", 0.0, fb.rp(), 1e-20, "");
    rep.add("FRE-4", G_FRES, "R_s at Brewster's angle, n = 1.5", "Closed form: R_s = ((n²−1)/(n²+1))² = 0.147929", "", (1.25f64 / 3.25).powi(2), fb.rs(), 1e-14, "");
    let f45 = iso::fresnel(one, c(1.5, 0.0), 45f64.to_radians().sin());
    rep.add("FRE-5", G_FRES, "Energy conservation at 45°, lossless interface", "R + T = 1 (Poynting theorem)", "max |R+T−1|", 0.0, (f45.rs() + f45.ts() - 1.0).abs().max((f45.rp() + f45.tp() - 1.0).abs()), 1e-14, "");
    rep.add("FRE-6", G_FRES, "R_s at 45°, air → 1.5", "Fresnel equations evaluated by hand: 0.092010", "", {
        let ct = (1.0 - 0.5 / 2.25f64).sqrt();
        let ci = 45f64.to_radians().cos();
        ((ci - 1.5 * ct) / (ci + 1.5 * ct)).powi(2)
    }, f45.rs(), 1e-14, "");
    let ftir = iso::fresnel(c(1.5, 0.0), one, 1.5 * 50f64.to_radians().sin());
    rep.add("FRE-7", G_FRES, "Total internal reflection at 50° in n = 1.5 (critical angle 41.81°)", "|r_s| = |r_p| = 1 beyond the critical angle", "max ||r|−1|", 0.0, (ftir.r[(0, 0)].norm() - 1.0).abs().max((ftir.r[(1, 1)].norm() - 1.0).abs()), 1e-14, "");

    // Maxwell boundary conditions checked directly on the 3-D PRT matrices for a skew ray.
    {
        let k = V3::new(0.31, -0.42, 0.85).normalize();
        let eta = V3::new(0.12, 0.2, 0.97).normalize();
        let (n1, n2) = (1.0, 1.7);
        let kt = prt::refract(&k, &eta, n1, n2).unwrap();
        let kr = prt::reflect(&k, &eta);
        let bi = Basis::incident(&k, &eta);
        let alpha = n1 * k.cross(&eta).norm();
        let f = iso::fresnel(c(n1, 0.0), c(n2, 0.0), alpha);
        let pt = prt::prt_matrix(&bi, &bi.exiting(&kt), &f.t);
        let pr = prt::prt_matrix(&bi, &bi.exiting(&kr), &f.r);
        // arbitrary transverse complex field
        let e_in = cv(&bi.s) * c(0.6, 0.3) + cv(&bi.p) * c(-0.2, 0.7);
        let (e_t, e_r) = (pt * e_in, pr * e_in);
        let h = |kk: &V3, e: &CV3, n: f64| ccross(&cv(kk), e) * c(n, 0.0);
        let ce = cv(&eta);
        let tang = |v: CV3| ccross(&ce, &v);
        let res_e = (tang(e_in + e_r - e_t)).iter().map(|x| x.norm()).fold(0.0, f64::max);
        let res_h = (tang(h(&k, &e_in, n1) + h(&kr, &e_r, n1) - h(&kt, &e_t, n2))).iter().map(|x| x.norm()).fold(0.0, f64::max);
        rep.add("PRT-1", G_FRES, "Tangential E continuity across a skew refraction, from the 3×3 PRT matrices", "Maxwell boundary condition η×(E_i + E_r − E_t) = 0", "residual", 0.0, res_e, 1e-14, "Skew ray, n = 1.0 → 1.7; tests P_refl and P_trans in global coordinates.");
        rep.add("PRT-2", G_FRES, "Tangential H continuity across the same refraction", "Maxwell boundary condition η×(H_i + H_r − H_t) = 0", "residual", 0.0, res_h, 1e-14, "");
        let kmap = (pt * cv(&k) - cv(&kt)).iter().map(|x| x.norm()).fold(0.0, f64::max);
        rep.add("PRT-3", G_FRES, "PRT matrix maps k̂_in to k̂_out", "Yun, Crabtree & Chipman, Appl. Opt. 50, 2855 (2011), Eq. 9", "residual", 0.0, kmap, 1e-14, "");
    }

    // Fresnel rhomb traced as two TIRs
    {
        let n = 1.51;
        let th = (54.0 + 37.0 / 60.0f64).to_radians();
        let mut sys = System::new("Fresnel rhomb");
        sys.ambient = Material::constant(n);
        let rot = rot_x(th);
        let k1 = prt::reflect(&V3::z(), &(rot * V3::z()));
        sys.push(Surface::new("TIR 1", V3::zeros(), Shape::Plane).with_rotation(rot).with_material(Material::air()));
        sys.push(Surface::new("TIR 2", k1 * 10.0, Shape::Plane).with_rotation(rot).with_material(Material::air()));
        let path = sys.trace(&Ray::new(V3::new(0.0, 0.0, -5.0), V3::z(), 0.5893));
        let ret = analysis::retardance(&path).to_degrees();
        rep.add("PRT-4", G_FRES, "Fresnel rhomb: retardance after two total internal reflections (n = 1.51, θ = 54°37′)", "Born & Wolf §1.5.4: 45° per reflection, quarter-wave (90°) total", "deg", 90.0, ret, 0.1, "Traced through the sequential tracer; retardance from the cumulative PRT with the geometric Q matrix removed.");
        let (s, cth) = (th.sin(), th.cos());
        let analytic = 2.0 * (cth * (s * s - 1.0 / (n * n)).sqrt() / (s * s)).atan().to_degrees() * 2.0;
        rep.add("PRT-5", G_FRES, "Same rhomb vs the closed-form TIR phase", "Born & Wolf Eq. 1.5(60): tan(δ/2) = cosθ·√(sin²θ − n⁻²)/sin²θ", "deg", analytic, ret, 1e-9, "");
        let dir = (path.end.k - V3::z()).norm();
        rep.add("PRT-6", G_FRES, "Rhomb exit ray parallel to the entrance ray", "Geometry of two parallel reflecting faces", "|Δk̂|", 0.0, dir, 1e-14, "");
    }

    // ───────────── Macleod isotropic ─────────────
    let glass = c(1.52, 0.0);
    {
        let wl = 0.55;
        let qw = |n: f64| IsoLayer { n: c(n, 0.0), d_nm: wl * 1000.0 / (4.0 * n) };
        let ar = iso::solve(one, &[qw(1.38)], glass, wl, 0.0);
        rep.add("ISO-1", G_ISO, "Single quarter-wave MgF₂ (n = 1.38) on glass (n = 1.52), design wavelength", "Macleod, Thin-Film Optical Filters, §4.1: R = ((n₀n_s − n₁²)/(n₀n_s + n₁²))² = 1.26 %", "%", 100.0 * ((1.52 - 1.38f64.powi(2)) / (1.52 + 1.38f64.powi(2))).powi(2), 100.0 * ar.rs(), 1e-10, "");
        let hw = iso::solve(one, &[IsoLayer { n: c(2.0, 0.0), d_nm: wl * 1000.0 / 4.0 }], glass, wl, 0.0);
        rep.add("ISO-2", G_ISO, "Half-wave (absentee) layer leaves the bare-substrate reflectance", "Macleod §2.4: a half-wave layer is absent at its design wavelength; R = 4.26 %", "%", 100.0 * (0.52f64 / 2.52).powi(2), 100.0 * hw.rs(), 1e-10, "");
        let (nh, nl, pairs) = (2.35, 1.38, 4);
        let mut st = vec![];
        for _ in 0..pairs {
            st.push(qw(nh));
            st.push(qw(nl));
        }
        st.push(qw(nh));
        let y = (nh / nl).powi(2 * pairs) * nh * nh / 1.52;
        let hr = iso::solve(one, &st, glass, wl, 0.0);
        rep.add("ISO-3", G_ISO, "Quarter-wave stack air | (HL)⁴H | glass, n_H = 2.35, n_L = 1.38", "Macleod §6.1: Y = (n_H/n_L)^{2p} n_H²/n_s, R = ((1−Y)/(1+Y))²", "%", 100.0 * ((1.0 - y) / (1.0 + y)).powi(2), 100.0 * hr.rs(), 1e-9, "");
        let lossless = iso::solve(one, &st, glass, 0.61, 60f64.to_radians().sin());
        rep.add("ISO-4", G_ISO, "Energy conservation, 9-layer lossless stack at 60°", "R + T = 1", "max |R+T−1|", 0.0, (lossless.rs() + lossless.ts() - 1.0).abs().max((lossless.rp() + lossless.tp() - 1.0).abs()), 1e-12, "");
        let nal = c(2.75, 8.31);
        let thick = iso::solve(one, &[IsoLayer { n: nal, d_nm: 5000.0 }], glass, 0.83, 0.0);
        let r_bulk = ((nal - one) / (nal + one)).norm_sqr();
        rep.add("ISO-5", G_ISO, "Opaque metal film (5 µm, n = 2.75 + 8.31i) equals the bulk-metal reflectance", "Born & Wolf §14.2: R = ((n−1)² + κ²)/((n+1)² + κ²)", "", r_bulk, thick.rs(), 1e-12, "Also exercises numerical stability for strongly absorbing thick layers.");
        rep.add("ISO-6", G_ISO, "Transmittance of the same opaque film is zero and finite", "exp(−4πκd/λ) ≈ 10⁻²⁷³", "", 0.0, thick.ts(), 1e-200, "");
    }
    // Macleod vs Mansuripur
    {
        let st = [
            IsoLayer { n: c(2.3, 0.0), d_nm: 80.0 },
            IsoLayer { n: c(0.2, 3.4), d_nm: 25.0 },
            IsoLayer { n: c(1.46, 0.0), d_nm: 140.0 },
        ];
        let an: Vec<AnisoLayer> = st.iter().map(|l| AnisoLayer { eps: CM3::identity() * (l.n * l.n), d_nm: l.d_nm }).collect();
        let mut worst = 0.0f64;
        for deg in [0.0, 20.0, 55.0, 80.0, 89.0f64] {
            let a = deg.to_radians().sin();
            let m = iso::solve(one, &st, glass, 0.55, a);
            let g = aniso::solve(one, &an, glass, 0.55, a, 0.0, None).unwrap();
            worst = worst.max(cdiff2(&m.r, &g.r)).max(cdiff2(&m.t, &g.t));
        }
        rep.add("ISO-7", G_ISO, "Macleod characteristic matrix vs Mansuripur 2×2 algorithm on an absorbing isotropic stack, 0–89°", "Two independent solvers in this code base must agree on complex r and t", "max |Δ|", 0.0, worst, 1e-11, "Dielectric / thin metal / dielectric on glass, complex amplitudes compared.");
    }

    // ───────────── Mansuripur anisotropic ─────────────
    {
        // Printed quartic coefficients vs determinant expansion
        let e = CM3::new(
            c(2.1, 0.3), c(0.2, -0.1), c(-0.15, 0.05),
            c(0.25, 0.12), c(2.6, 0.1), c(0.3, 0.2),
            c(-0.1, -0.07), c(0.18, 0.02), c(3.0, 0.4),
        );
        let (kx, ky) = (0.37, -0.52);
        let ours = aniso::characteristic_quartic(&e, kx, ky);
        let paper = paper_quartic(&e, kx, ky);
        let diff = (0..5).map(|i| (ours[i] / ours[4] - paper[i]).norm()).fold(0.0, f64::max);
        rep.add("ANI-1", G_ANISO, "Characteristic quartic: determinant expansion vs the paper's printed coefficients A, B, C, D", "Mansuripur, J. Appl. Phys. 67, 6466 (1990), Eq. (20)", "max |Δ|", 0.0, diff, 1e-13, "Random non-symmetric complex tensor, k_x/k₀ = 0.37, k_y/k₀ = −0.52.");
    }
    {
        // Independent Berreman 4×4 reference (reference/berreman_4x4.py)
        let wl = 0.6328;
        let bi = |n: [(f64, f64); 3], e: [f64; 3]| Medium::Biaxial {
            n: [Material::complex(n[0].0, n[0].1), Material::complex(n[1].0, n[1].1), Material::complex(n[2].0, n[2].1)],
            phi_deg: e[0],
            theta_deg: e[1],
            psi_deg: e[2],
        };
        let layers = vec![
            AnisoLayer { eps: bi([(1.5, 0.0), (1.6, 0.0), (1.7, 0.0)], [30.0, 40.0, 50.0]).tensor(wl), d_nm: 350.0 },
            AnisoLayer { eps: bi([(1.8, 0.02), (2.0, 0.05), (2.2, 0.01)], [-20.0, 65.0, 10.0]).tensor(wl), d_nm: 120.0 },
            AnisoLayer { eps: Medium::index(1.38).tensor(wl), d_nm: 90.0 },
        ];
        let (th, ph) = (40f64.to_radians(), 25f64.to_radians());
        let f = aniso::solve(one, &layers, glass, wl, th.sin() * ph.cos(), th.sin() * ph.sin(), None).unwrap();
        let r_ref = CM2::new(
            c(-0.1749429045639658, 0.2724093696383165), c(-0.11119419292424228, 0.012286430339626321),
            c(0.08726380466776353, -0.005306762362999642), c(0.19647969336412188, -0.19916274054808306),
        );
        let t_ref = CM2::new(
            c(-0.2979952315423277, 0.585310127503073), c(-0.11299367893718844, -0.07528860249234354),
            c(-0.13356689659466467, -0.04958633123238194), c(-0.2721382063922878, 0.6140910818303189),
        );
        rep.add("ANI-2", G_ANISO, "Biaxial + absorbing biaxial + isotropic stack at θ = 40°, φ = 25°: reflection Jones matrix", "Independent Berreman 4×4 matrix-exponential code (Berreman, JOSA 62, 502 (1972)); reference/berreman_4x4.py", "max |Δr|", 0.0, cdiff2(&f.r, &r_ref), 1e-11, "All four complex elements r_ss, r_sp, r_ps, r_pp.");
        rep.add("ANI-3", G_ANISO, "Same stack: transmission Jones matrix", "Independent Berreman 4×4 code", "max |Δt|", 0.0, cdiff2(&f.t, &t_ref), 1e-11, "");

        // lossless version: energy conservation for arbitrary input
        let lossless = vec![
            layers[0],
            AnisoLayer { eps: bi([(1.8, 0.0), (2.0, 0.0), (2.2, 0.0)], [-20.0, 65.0, 10.0]).tensor(wl), d_nm: 120.0 },
            layers[2],
        ];
        let g = aniso::solve(one, &lossless, glass, wl, th.sin() * ph.cos(), th.sin() * ph.sin(), None).unwrap();
        let (es, ep) = (c(0.3, 0.5), c(-0.7, 0.2));
        rep.add("ANI-4", G_ANISO, "Energy conservation, lossless biaxial stack, elliptical input at oblique incidence", "R + T = 1 (Poynting theorem)", "|R+T−1|", 0.0, (g.reflectance(es, ep) + g.transmittance(es, ep) - 1.0).abs(), 1e-12, "");
    }
    {
        // Uniaxial plate at normal incidence decouples into two isotropic Airy problems
        let (no, ne, d, wl) = (1.5, 1.6, 1375.0, 0.55);
        let plate = [AnisoLayer { eps: Medium::biaxial_in_plane(ne, no, no, 0.0).tensor(wl), d_nm: d }];
        // s_hint = y: s along the ordinary axis, p along x (extraordinary)
        let f = aniso::solve(one, &plate, one, wl, 0.0, 0.0, Some([0.0, 1.0])).unwrap();
        let ao = iso::solve(one, &[IsoLayer { n: c(no, 0.0), d_nm: d }], one, wl, 0.0);
        let ae = iso::solve(one, &[IsoLayer { n: c(ne, 0.0), d_nm: d }], one, wl, 0.0);
        let diff = (f.t[(0, 0)] - ao.t[(0, 0)]).norm().max((f.t[(1, 1)] - ae.t[(1, 1)]).norm()).max(f.t[(0, 1)].norm()).max(f.t[(1, 0)].norm());
        rep.add("ANI-5", G_ANISO, "Uniaxial wave plate at normal incidence vs Airy formula for n_o and n_e separately", "Yeh, Optical Waves in Layered Media, §9: principal polarizations decouple", "max |Δt|", 0.0, diff, 1e-11, "n_o = 1.5, n_e = 1.6, d = 1375 nm (quarter-wave of retardation at 550 nm).");
        // index-matched QWP retardance
        let nm = c(1.55, 0.0);
        let g = aniso::solve(nm, &plate, nm, wl, 0.0, 0.0, Some([0.0, 1.0])).unwrap();
        rep.add("ANI-6", G_ANISO, "Retardance of that plate between index-matched media", "δ = 2π·Δn·d/λ = 90°", "deg", 90.0, pol::retardance(&g.t).to_degrees(), 1e-9, "For this thickness both eigen-polarizations sit at etalon extrema, so the Fabry–Perot phase correction vanishes and 90° is exact.");
    }
    {
        // Mansuripur Sec. VIII: quadrilayer magneto-optic device
        let r0 = quad_r(&V3::z(), 0.0);
        rep.add("ANI-7", G_ANISO, "MO quadrilayer, polar Kerr, normal incidence: |r_ps| = |r_sp|", "Mansuripur 1990, Fig. 2(a): curve (r_ps = r_sp)×100 reads 1.00 at θ = 0", "×100", 1.00, 100.0 * r0[(0, 1)].norm(), 0.03, "Tolerance is the precision of reading the printed graph.");
        rep.add("ANI-8", G_ANISO, "Same: |r_pp| = |r_ss| at normal incidence", "Mansuripur 1990, Fig. 2(a): ≈ 0.24–0.25", "", 0.245, r0[(1, 1)].norm(), 0.015, "Graph reading.");
        let mut asym = 0.0f64;
        for deg in 0..90 {
            let r = quad_r(&V3::z(), deg as f64);
            asym = asym.max((r[(0, 1)].norm() - r[(1, 0)].norm()).abs());
        }
        rep.add("ANI-9", G_ANISO, "Polar Kerr: |r_ps| = |r_sp| at every angle of incidence 0–89°", "Mansuripur 1990, Sec. VIII: \"r_ps and r_sp are identical\"", "max Δ", 0.0, asym, 1e-12, "");
        let (rot, ell) = kerr(&r0, 1);
        rep.add("ANI-10", G_ANISO, "Polar Kerr rotation at normal incidence", "Mansuripur 1990, Fig. 2(b): ≈ 1.75°", "deg", 1.75, rot.abs(), 0.05, "Graph reading. Sign depends on handedness convention; magnitude compared.");
        rep.add("ANI-11", G_ANISO, "Polar Kerr ellipticity at normal incidence", "Mansuripur 1990, Fig. 2(b): ≈ 1.7°", "deg", 1.70, ell.abs(), 0.06, "Graph reading.");
        let sol = aniso::solve_detailed(one, &quadrilayer(&V3::z()), c(1.5, 0.0), 0.83, 0.0, 0.0, None).unwrap();
        let fl = sol.flux(zero, one);
        rep.add("ANI-12", G_ANISO, "Poynting budget at normal incidence: reflected power", "Mansuripur 1990, Fig. 3 caption: \"remaining 6 %\" reflected", "%", 6.0, 100.0 * (1.0 - fl[0]), 1.0, "Caption values are rounded (\"about\"); ±1 point tolerance.");
        rep.add("ANI-13", G_ANISO, "Poynting budget: absorbed in the 20 nm magneto-optic layer", "Mansuripur 1990, Fig. 3 caption: \"about 91 %\"", "%", 91.0, 100.0 * (fl[1] - fl[2]), 1.5, "Computed 92.1 %; with reflector and reflected parts the three sum to 100 % exactly, whereas the caption's rounded figures are 91 + 3 + 6.");
        rep.add("ANI-14", G_ANISO, "Poynting budget: absorbed in the aluminium reflector", "Mansuripur 1990, Fig. 3 caption: \"only 3 %\"", "%", 3.0, 100.0 * (fl[3] - fl[4]), 1.0, "");
        rep.add("ANI-15", G_ANISO, "No absorption in the transparent SiOx layers", "Mansuripur 1990, Fig. 3: power density constant in transparent layers", "max |ΔS_z|", 0.0, (fl[0] - fl[1]).abs().max((fl[2] - fl[3]).abs()), 1e-12, "");
        // Fig. 4: rotation ∝ cos Θ_M
        let tilt_dev = |g_scale: f64| {
            let rot_of = |m: &V3| {
                let r = aniso::solve(one, &quadrilayer_scaled(m, g_scale), c(1.5, 0.0), 0.83, 0.0, 0.0, None).unwrap().r;
                kerr(&r, 1).0
            };
            let r_polar = rot_of(&V3::z());
            let mut dev = 0.0f64;
            for deg in [15.0, 30.0, 45.0, 60.0, 75.0f64] {
                let t = deg.to_radians();
                for az in [0.0, 0.5, 1.0, 1.5f64] {
                    let m = V3::new(t.sin() * az.cos(), t.sin() * az.sin(), t.cos());
                    dev = dev.max((rot_of(&m) / r_polar - t.cos()).abs());
                }
            }
            dev
        };
        rep.add("ANI-16", G_ANISO, "Kerr rotation vs magnetization tilt Θ_M at normal incidence", "Mansuripur 1990, Fig. 4: rotation ∝ cos Θ_M, independent of the in-plane orientation of M", "max |ratio − cos Θ_M|", 0.0, tilt_dev(1.0), 1e-2, "The 0.7 % residual is the quadratic (Voigt-type) magneto-optic effect of the in-plane component of M, invisible at the scale of the printed graph; see ANI-16b.");
        rep.add("ANI-16b", G_ANISO, "Same with the gyration reduced 100×: residual shrinks 100×", "A second-order effect in the gyration g must scale as g relative to the first-order rotation", "max |ratio − cos Θ_M|", 0.0, tilt_dev(0.01), 1e-4, "Confirms the ANI-16 residual is physical, not numerical.");
        // Fig. 5(a): longitudinal
        let (mut best, mut best_deg) = (0.0, 0.0);
        for i in 0..=178 {
            let deg = i as f64 * 0.5;
            let v = quad_r(&V3::x(), deg)[(0, 1)].norm();
            if v > best {
                best = v;
                best_deg = deg;
            }
        }
        rep.add("ANI-17", G_ANISO, "Longitudinal Kerr (in-plane M): angle of the largest |r_ps|", "Mansuripur 1990, Sec. VIII: \"largest magneto-optic signal … occurs at θ = 65°\"", "deg", 65.0, best_deg, 2.0, "");
        rep.add("ANI-18", G_ANISO, "Longitudinal Kerr: peak |r_ps|", "Mansuripur 1990, Fig. 5(a): peak of (r_ps = r_sp)×1000 ≈ 0.70", "×1000", 0.70, 1000.0 * best, 0.05, "Graph reading.");
        rep.add("ANI-19", G_ANISO, "Longitudinal Kerr vanishes at normal incidence", "Mansuripur 1990, Fig. 5(a)", "×1000", 0.0, 1000.0 * quad_r(&V3::x(), 0.0)[(0, 1)].norm(), 1e-9, "");

        // Figures reproducing the paper
        let th: Vec<f64> = (0..=178).map(|i| i as f64 * 0.5).collect();
        let rs: Vec<CM2> = th.iter().map(|t| quad_r(&V3::z(), *t)).collect();
        rep.figures.push(Figure {
            id: "fig2a".into(),
            title: "Polar Kerr quadrilayer — amplitude reflectivities".into(),
            caption: "Reproduction of Mansuripur (1990) Fig. 2(a). Compare with the printed figure: |r_pp| and |r_ss| start near 0.24, |r_ss| dips near 60°, and the ×100 magneto-optic curve starts at 1.0 and falls to zero at grazing incidence.".into(),
            x_label: "Angle of incidence (deg)".into(),
            y_label: "Amplitude reflectivity".into(),
            series: vec![
                Series { name: "|r_pp|".into(), x: th.clone(), y: rs.iter().map(|r| r[(1, 1)].norm()).collect() },
                Series { name: "|r_ss|".into(), x: th.clone(), y: rs.iter().map(|r| r[(0, 0)].norm()).collect() },
                Series { name: "|r_ps| × 100".into(), x: th.clone(), y: rs.iter().map(|r| 100.0 * r[(0, 1)].norm()).collect() },
            ],
        });
        let kp: Vec<(f64, f64)> = rs.iter().map(|r| kerr(r, 1)).collect();
        rep.figures.push(Figure {
            id: "fig2b".into(),
            title: "Polar Kerr quadrilayer — rotation and ellipticity, p-polarized input".into(),
            caption: "Reproduction of Mansuripur (1990) Fig. 2(b), magnitudes. Both start near 1.75° and fall to zero at 90°, ellipticity falling faster.".into(),
            x_label: "Angle of incidence (deg)".into(),
            y_label: "Degrees".into(),
            series: vec![
                Series { name: "Rotation".into(), x: th.clone(), y: kp.iter().map(|k| -k.0).collect() },
                Series { name: "Ellipticity".into(), x: th.clone(), y: kp.iter().map(|k| k.1).collect() },
            ],
        });
        rep.figures.push(Figure {
            id: "fig5a".into(),
            title: "Longitudinal Kerr quadrilayer — magneto-optic reflectivity".into(),
            caption: "Reproduction of Mansuripur (1990) Fig. 5(a): (r_ps = r_sp) × 1000 for in-plane magnetization, peaking near 65°.".into(),
            x_label: "Angle of incidence (deg)".into(),
            y_label: "|r_ps| × 1000".into(),
            series: vec![Series { name: "|r_ps| × 1000".into(), x: th.clone(), y: th.iter().map(|t| 1000.0 * quad_r(&V3::x(), *t)[(0, 1)].norm()).collect() }],
        });
    }

    // ───────────── Ray tracing ─────────────
    {
        let nglass = Material::constant(1.5);
        let lens = from_prescription("biconvex", Material::air(), &[
            Row::new(100.0, 10.0, nglass.clone(), 20.0),
            Row::new(-100.0, 0.0, Material::air(), 20.0),
        ]);
        let fo = analysis::first_order(&lens, 0.55).unwrap();
        let inv_f: f64 = 0.5 * (0.02 - -((0.5 * 10.0) / (1.5 * 100.0 * -100.0)));
        rep.add("TRC-1", G_TRACE, "Thick biconvex lens effective focal length (R = ±100 mm, t = 10 mm, n = 1.5)", "Lensmaker's equation for a thick lens (Hecht, Optics §6.1): f = 101.695 mm", "mm", 1.0 / inv_f, fo.efl, 1e-5, "From a real ray at 0.1 µm height.");
        // BFL = f (1 − (n−1) t / (n R1))
        rep.add("TRC-2", G_TRACE, "Same lens: back focal length", "Hecht §6.1: BFL = f·(1 − (n−1)t/(nR₁)) = 98.305 mm", "mm", (1.0 / inv_f) * (1.0 - 0.5 * 10.0 / 150.0), fo.bfl, 1e-5, "");
    }
    {
        // Paraboloid: stigmatic for an on-axis collimated beam
        let r = -200.0;
        let mut sys = System::new("parabola");
        sys.push(Surface::new("M1", V3::zeros(), Shape::Conic { c: 1.0 / r, k: -1.0 }).mirror());
        sys.push(Surface::new("focus", V3::new(0.0, 0.0, r / 2.0), Shape::Plane));
        let rays = analysis::collimated_grid(40.0, 21, -10.0, V3::z(), 0.55);
        let paths = sys.prepare(0.55).trace_all(&rays);
        rep.add("TRC-3", G_TRACE, "Parabolic mirror (R = −200 mm, f/2.5 beam): RMS spot at focus", "A paraboloid images an axial point at infinity without aberration", "mm", 0.0, analysis::spot(&paths).rms_radius, 1e-11, "317 rays, conic intersection + reflection.");
        let opl: Vec<f64> = paths.iter().filter(|p| p.ok()).map(|p| p.hits.last().unwrap().opl_cum).collect();
        let spread = opl.iter().cloned().fold(f64::MIN, f64::max) - opl.iter().cloned().fold(f64::MAX, f64::min);
        rep.add("TRC-4", G_TRACE, "Same: optical path length equal for all rays (Fermat)", "Equal OPL from a plane wavefront to the focus of a paraboloid", "mm", 0.0, spread, 1e-10, "");
        // Spherical mirror longitudinal aberration, exact
        let mut sph = System::new("sphere");
        sph.push(Surface::new("M1", V3::zeros(), Shape::Conic { c: 1.0 / r, k: 0.0 }).mirror());
        let h = 30.0;
        let p = sph.trace(&Ray::new(V3::new(0.0, h, -10.0), V3::z(), 0.55));
        let e = p.end;
        let z_cross = e.r.z - e.r.y * e.k.z / e.k.y;
        let rr = r.abs();
        let exact = -(rr - rr / (2.0 * (1.0 - (h / rr).powi(2)).sqrt()));
        rep.add("TRC-5", G_TRACE, "Spherical mirror: axial crossing of a marginal ray at h = 30 mm, R = 200 mm", "Exact geometry: z = R − R/(2cosθ), sinθ = h/R", "mm", exact, z_cross, 1e-10, "");
    }
    {
        // Coated singlet on axis: transmission bookkeeping
        let wl = 0.55;
        let ar = Coating::new("QW MgF2").layer(Medium::index(1.38), Thickness::Qwot { at_um: wl });
        // back surface: listed from the front (glass side), same single layer
        let lens = from_prescription("AR singlet", Material::air(), &[
            Row::new(80.0, 6.0, Material::constant(1.52), 15.0).coating(ar.clone()),
            Row::new(-80.0, 0.0, Material::air(), 15.0).coating(ar),
        ]);
        let p = lens.trace(&Ray::new(V3::new(0.0, 0.0, -5.0), V3::z(), wl));
        let r1 = ((1.52 - 1.38f64.powi(2)) / (1.52 + 1.38f64.powi(2))).powi(2);
        rep.add("TRC-6", G_TRACE, "On-axis transmission of a singlet with quarter-wave MgF₂ on both faces", "(1 − R)² with Macleod's single-layer R = 1.26 %", "", (1.0 - r1).powi(2), p.transmission_unpolarized(), 1e-12, "Checks flux bookkeeping n·cosθ and cumulative Jones through the tracer.");
        // off-axis skew ray: cumulative PRT vs explicit product; diattenuation sanity
        let p2 = lens.trace(&Ray::new(V3::new(4.0, 9.0, -5.0), V3::new(0.05, -0.02, 1.0), wl));
        let prod = p2.hits[1].prt * p2.hits[0].prt;
        rep.add("TRC-7", G_TRACE, "Cumulative PRT equals the ordered product of surface PRTs (skew ray)", "P_total = P_N ··· P_2 P_1 (Yun, Crabtree & Chipman 2011, Eq. 12)", "max |Δ|", 0.0, (prod - p2.hits[1].prt_cum).iter().map(|x| x.norm()).fold(0.0, f64::max), 1e-15, "");
        let h = &p2.hits[1];
        let e0 = cv(&p2.hits[0].basis_in.s) * c(0.8, 0.0) + cv(&p2.hits[0].basis_in.p) * c(0.0, 0.6);
        let e_out = h.prt_cum * e0;
        let j_out = h.jones_cum * nalgebra::Vector2::new(c(0.8, 0.0), c(0.0, 0.6));
        let e_from_j = cv(&h.basis_out.s) * j_out[0] + cv(&h.basis_out.p) * j_out[1];
        rep.add("TRC-8", G_TRACE, "Cumulative Jones matrix reproduces the field from the cumulative PRT", "Consistency of the 3-D and local-basis descriptions", "max |ΔE|", 0.0, (e_out - e_from_j).iter().map(|x| x.norm()).fold(0.0, f64::max), 1e-14, "");
        rep.add("TRC-9", G_TRACE, "Output field stays transverse: E_out · k̂_out = 0", "Transversality of plane waves in isotropic media", "|E·k̂|", 0.0, cdot(&e_out, &cv(&h.k_out)).norm(), 1e-14, "");
    }

    {
        // Coating on a curved surface must be evaluated at the local angle of incidence.
        let wl = 0.55;
        let ar = Coating::new("QW MgF2").layer(Medium::index(1.38), Thickness::Qwot { at_um: wl });
        let mut sys = System::new("coated sphere");
        sys.push(Surface::new("S1", V3::zeros(), Shape::Conic { c: 1.0 / 30.0, k: 0.0 }).with_material(Material::constant(1.52)).with_coating(ar.clone()));
        let p = sys.trace(&Ray::new(V3::new(6.0, 14.0, -20.0), V3::z(), wl));
        let hit = &p.hits[0];
        let direct = ar.eval(c(1.0, 0.0), c(1.52, 0.0), wl, &V3::new(hit.aoi.sin(), 0.0, hit.aoi.cos()), None).unwrap();
        rep.add("TRC-10", G_TRACE, "Coating on a curved surface uses the local angle of incidence (AOI 30.5° at the intercept)", "Jones matrix from the tracer vs the stack solved directly at that angle", "max |Δt|", 0.0, cdiff2(&hit.jones, &direct.t), 1e-13, "Skew intercept on an R = 30 mm sphere with a quarter-wave MgF₂ layer.");
        let mut msys = sys.clone();
        msys.surfaces[0].mode = Mode::Reflect;
        let pr = msys.trace(&Ray::new(V3::new(6.0, 14.0, -20.0), V3::z(), wl));
        rep.add("TRC-11", G_TRACE, "Energy conservation at that curved coated surface", "Reflected + transmitted flux = 1 for a lossless coating", "|R+T−1|", 0.0, (p.transmission_unpolarized() + pr.transmission_unpolarized() - 1.0).abs(), 1e-13, "");
    }

    {
        // Plano-cylindrical lens, curved face first: power only in y, EFL = R/(n−1)
        let (r, n) = (50.0, 1.5);
        let mut rows = vec![
            RowSpec { kind: SurfaceKind::Biconic, radius_x: None, ..RowSpec::simple(Some(r), 6.0, Material::constant(n), Some(15.0)) },
            RowSpec::simple(None, 0.0, Material::air(), Some(15.0)),
        ];
        rows[0].aperture = Some(Aperture::Rectangular { half_x: 15.0, half_y: 15.0 });
        let p = Prescription { stop: None, name: "cylinder".into(), ambient: Material::air(), rows, thermal: None  };
        let sys = p.build();
        let fo = analysis::first_order(&sys, 0.55).unwrap();
        rep.add("TRC-12", G_TRACE, "Plano-cylindrical lens (biconic, R_y = 50 mm, flat in x, n = 1.5): EFL in y", "Thick plano-convex lens with the curved face first: EFL = R/(n−1) = 100 mm, independent of thickness (Hecht §6.1)", "mm", r / (n - 1.0), fo.efl, 1e-5, "From a real ray at 0.1 µm height.");
        let px = sys.trace(&Ray::new(V3::new(10.0, 0.0, -5.0), V3::z(), 0.55));
        rep.add("TRC-13", G_TRACE, "Same lens: a ray displaced only in x leaves parallel to the axis", "A cylinder has no power across its flat direction", "|k_x|", 0.0, px.end.k.x.abs() + px.end.k.y.abs(), 1e-15, "");
    }
    {
        // XY polynomial with only x² and y² terms is a paraboloid z = (x²+y²)/(2R)
        let rr = -200.0;
        let a = 1.0 / (2.0 * rr);
        let mut sys = System::new("poly mirror");
        sys.push(Surface::new("M1", V3::zeros(), Shape::Polynomial { c: 0.0, k: 0.0, terms: vec![[2.0, 0.0, a], [0.0, 2.0, a]] }).mirror());
        sys.push(Surface::new("focus", V3::new(0.0, 0.0, rr / 2.0), Shape::Plane));
        let rays = analysis::collimated_grid(40.0, 21, -10.0, V3::z(), 0.55);
        let paths = sys.prepare(0.55).trace_all(&rays);
        rep.add("TRC-14", G_TRACE, "XY-polynomial mirror with terms x²/(2R) + y²/(2R), R = −200 mm: RMS spot at f = R/2", "Those terms describe a paraboloid exactly, which images an axial point at infinity without aberration", "mm", 0.0, analysis::spot(&paths).rms_radius, 1e-11, "317 rays; Newton intersection on the polynomial sag.");
    }
    {
        // Point source at the centre of curvature of a spherical mirror
        let rr = -150.0;
        let mut sys = System::new("sphere at C");
        sys.push(Surface::new("M1", V3::zeros(), Shape::Conic { c: 1.0 / rr, k: 0.0 }).mirror());
        sys.push(Surface::new("C plane", V3::new(0.0, 0.0, rr), Shape::Plane));
        let src = V3::new(0.0, 0.0, rr);
        let mut worst = 0.0f64;
        for (x, y) in [(0.0, 30.0), (25.0, -10.0), (-18.0, 18.0), (5.0, 0.5)] {
            let p = sys.trace(&Ray::new(src, V3::new(x, y, 0.0) - src, 0.55));
            worst = worst.max((p.end.r - src).norm());
        }
        rep.add("TRC-15", G_TRACE, "Point source at the centre of curvature of a spherical mirror (R = 150 mm): rays return to the source", "Every ray from C meets the sphere along its normal and retraces its path", "mm", 0.0, worst, 1e-11, "Finite-distance point source, four skew rays.");
        let mut mirror_only = sys.clone();
        mirror_only.surfaces.truncate(1);
        let d = analysis::image_distance(&mirror_only, rr, 0.55);
        rep.add("TRC-16", G_TRACE, "Same: paraxial image of the on-axis point", "Mirror equation 1/s + 1/s′ = 2/R with s = R: image at C, 150 mm from the vertex", "mm", 150.0, d.unwrap_or(f64::NAN), 1e-6, "Measured from the last intercept of the axis ray (the mirror vertex) along the reflected axis ray.");
    }

    {
        // Entrance pupil of a stop 20 mm inside glass behind a single refracting surface
        let rows = vec![
            RowSpec::simple(Some(50.0), 20.0, Material::constant(1.5), None),
            RowSpec { aperture: Some(Aperture::Circular { radius: 5.0 }), ..RowSpec::simple(None, 10.0, Material::constant(1.5), None) },
            RowSpec::simple(None, 0.0, Material::constant(1.5), None),
        ];
        let p = Prescription { stop: Some(1), name: "stop in glass".into(), ambient: Material::air(), rows, thermal: None  };
        let ep = analysis::entrance_pupil(&p.build(), 1, 0.55, 1.0).unwrap();
        rep.add("TRC-17", G_TRACE, "Entrance pupil position: stop of radius 5 mm, 20 mm inside glass (n = 1.5) behind a surface of R = 50 mm", "Paraxial imaging of the stop into object space, n′/l′ − n/l = (n′−n)/R: virtual pupil at z = 1/0.065 = 15.385 mm", "mm", 1.0 / 0.065, ep.z, 1e-5, "From real rays aimed at the stop centre by Newton iteration, at 1e-4 rad.");
        rep.add("TRC-18", G_TRACE, "Same: entrance pupil diameter", "Marginal ray: stop height = h·(1 − 20/150), so EPD = 2·5/(13/15) = 11.538 mm", "mm", 10.0 / (13.0 / 15.0), ep.diameter, 1e-5, "From a real ray aimed at 0.1 % of the stop height.");
    }

    {
        // Best focus of a paraboloid whose image plane is displaced by +2 mm
        let rr = -200.0;
        let mut sys = System::new("parabola, defocused");
        sys.push(Surface::new("M1", V3::zeros(), Shape::Conic { c: 1.0 / rr, k: -1.0 }).mirror());
        let plane = Surface::new("image", V3::new(0.0, 0.0, rr / 2.0 - 2.0), Shape::Plane).with_rotation(rot_x(std::f64::consts::PI));
        sys.push(plane.clone());
        let rays = analysis::collimated_grid(30.0, 15, -10.0, V3::z(), 0.55);
        let pts: Vec<(f64, f64, V3)> = sys.prepare(0.55).trace_all(&rays).iter().filter(|p| p.ok()).map(|p| {
            let l = plane.rotation.transpose() * (p.end.r - plane.origin);
            (l.x, l.y, plane.rotation.transpose() * p.end.k)
        }).collect();
        let fs = analysis::FocusSums::from_rays(&pts);
        rep.add("TRC-19", G_TRACE, "Minimum-RMS focus of a paraboloid (R = −200 mm) with the image plane placed 2 mm too far", "A paraboloid focuses an axial beam to a point, so the best plane is 2 mm back toward the mirror", "mm", -2.0, fs.best_shift(), 1e-9, "Closed form: RMS² is quadratic in the shift because each ray lands at a + b·dz. The plane faces the mirror, so its normal points away from it and the correction is −2 mm along that normal.");
        rep.add("TRC-20", G_TRACE, "Same: RMS radius at that shift", "Zero for a stigmatic focus", "mm", 0.0, fs.rms_at(fs.best_shift()), 1e-12, "Evaluated directly from each ray at the optimum.");
    }

    // ───────────── Jones / Mueller ─────────────
    {
        let pol_h = CM2::new(one, zero, zero, zero);
        let m = pol::jones_to_mueller(&pol_h);
        let expect = [[0.5, 0.5, 0.0, 0.0], [0.5, 0.5, 0.0, 0.0], [0.0; 4], [0.0; 4]];
        let mut d = 0.0f64;
        for i in 0..4 {
            for j in 0..4 {
                d = d.max((m[(i, j)] - expect[i][j]).abs());
            }
        }
        rep.add("POL-1", G_POL, "Mueller matrix of an ideal linear polarizer from its Jones matrix", "Chipman, Lam & Young, Table 6.1 / Collett, Polarized Light", "max |Δm|", 0.0, d, 1e-15, "");
        // QWP at 45° on horizontal light → circular
        let i = c(0.0, 1.0);
        let qwp45 = CM2::new(one + i, one - i, one - i, one + i) * c(0.5, 0.0);
        let s = pol::jones_to_mueller(&qwp45) * nalgebra::Vector4::new(1.0, 1.0, 0.0, 0.0);
        rep.add("POL-2", G_POL, "Quarter-wave retarder at 45° turns linear light circular: |S₃|/S₀", "Standard result", "", 1.0, s[3].abs() / s[0], 1e-15, "");
        rep.add("POL-3", G_POL, "Retardance metric of that quarter-wave retarder", "90°", "deg", 90.0, pol::retardance(&qwp45).to_degrees(), 1e-10, "");
        // Fresnel transmission Mueller at 60°
        let f = iso::fresnel(one, c(1.5, 0.0), 60f64.to_radians().sin());
        let mm = pol::jones_to_mueller(&f.t);
        let (ts, tp) = (f.t[(0, 0)].re, f.t[(1, 1)].re);
        let d = (mm[(0, 0)] - 0.5 * (ts * ts + tp * tp)).abs().max((mm[(0, 1)] - 0.5 * (ts * ts - tp * tp)).abs()).max((mm[(2, 2)] - ts * tp).abs()).max((mm[(3, 3)] - ts * tp).abs());
        rep.add("POL-4", G_POL, "Mueller matrix of Fresnel refraction at 60°: m₀₀, m₀₁, m₂₂, m₃₃", "Collett, Polarized Light, ch. 8: ½(t_s²+t_p²), ½(t_s²−t_p²), t_s t_p", "max |Δm|", 0.0, d, 1e-15, "");
        rep.add("POL-5", G_POL, "Diattenuation of that refraction", "D = (T_s − T_p)/(T_s + T_p) with opposite sign convention handled by magnitude", "", ((ts * ts - tp * tp) / (ts * ts + tp * tp)).abs(), pol::diattenuation(&f.t), 1e-14, "");
        rep.add("POL-6", G_POL, "Depolarization index of a Jones-derived Mueller matrix", "Non-depolarizing ⇒ index = 1 (Gil & Bernabeu)", "", 1.0, pol::depolarization_index(&mm), 1e-13, "");
    }

    // ───────────── Demonstration figure: reflective polarizer ─────────────
    {
        let coat = reflective_polarizer();
        let wls: Vec<f64> = (0..=140).map(|i| 0.40 + 0.0025 * i as f64).collect();
        let n = c(1.57, 0.0);
        let mut pass = vec![];
        let mut block = vec![];
        for wl in &wls {
            let f = coat.eval(n, n, *wl, &V3::z(), Some(&V3::y())).unwrap();
            // s = y (ordinary, pass), p = x (birefringent axis, block)
            pass.push(f.ts());
            block.push(f.tp());
        }
        rep.figures.push(Figure {
            id: "rp".into(),
            title: "Demonstration: 400-layer birefringent reflective polarizer".into(),
            caption: format!(
                "Not a literature comparison. A {}-layer stack ({:.1} µm) of alternating birefringent (n = 1.80 / 1.57 / 1.57) and isotropic (n = 1.57) quarter-wave layers in five packets, built from five repeat groups and solved with the Mansuripur algorithm at normal incidence. This is the kind of film used as the reflective polarizer in pancake lenses.",
                coat.layer_count(),
                coat.total_thickness_nm() / 1000.0
            ),
            x_label: "Wavelength (µm)".into(),
            y_label: "Transmittance".into(),
            series: vec![
                Series { name: "Pass axis".into(), x: wls.clone(), y: pass },
                Series { name: "Block axis".into(), x: wls, y: block },
            ],
        });
    }
    rep
}
