//! Validation groups that check the physics point by point and at random:
//!
//! * **Continuity sweeps against closed forms** (SWP): an input is swept
//!   finely through its whole range, through the special points (Brewster,
//!   critical angle, zero curvature, the paraboloid), and every sample is
//!   compared with the closed-form answer. A jump, a branch error or a
//!   lost sign at any sample fails the case.
//! * **Independent re-implementation** (XIM): thin-film results compared with
//!   a characteristic-matrix (Abelès) code written here from the textbook,
//!   sharing no code with the engine, on seeded random stacks (absorbing
//!   layers, frustrated total internal reflection included); and the same
//!   stacks through the engine's anisotropic eigenmode solver, a different method.
//! * **Randomised physical invariants** (INV): energy conservation, passivity,
//!   reciprocity, the Lu–Chipman decomposition of random physical Mueller
//!   matrices, rotational symmetry and scale invariance of the ray trace.
//!
//! Every number comes from the public JSON API (`crate::call`), the same
//! path the workbench, the Python package and the agent tools use.
use pt_core::math::C;
use pt_core::validation::{Figure, Report, Series};
use serde_json::{json, Value};
use std::f64::consts::PI;

const G_SWP: &str = "Continuity sweeps against closed forms";
const G_XIM: &str = "Independent re-implementation: thin-film characteristic matrices";
const G_INV: &str = "Randomised physical invariants";

fn run(req: &Value) -> Value {
    let v: Value = serde_json::from_str(&crate::call(&req.to_string())).unwrap();
    assert!(v.get("error").is_none(), "{} → {}", req["cmd"], v["error"]);
    v
}
fn arr(v: &Value) -> Vec<f64> {
    v.as_array().unwrap().iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect()
}
fn cst(n: f64, k: f64) -> Value {
    json!({"Constant": {"n": n, "k": k}})
}
fn layer(n: C, nm: f64) -> Value {
    json!({"Layer": {"medium": {"Iso": cst(n.re, n.im)}, "thickness": {"Nm": nm}, "label": ""}})
}
/// The same isotropic layer entered as a biaxial medium with three equal indices
/// and a random orientation: the engine then solves the stack with its general
/// anisotropic (Mansuripur 4 × 4 eigenmode) solver instead of the isotropic one.
fn layer_as_biaxial(n: C, nm: f64, euler: [f64; 3]) -> Value {
    let m = cst(n.re, n.im);
    json!({"Layer": {"medium": {"Biaxial": {"n": [m, m, m], "phi_deg": euler[0], "theta_deg": euler[1], "psi_deg": euler[2]}}, "thickness": {"Nm": nm}, "label": ""}})
}
fn coating(layers: &[(C, f64)]) -> Value {
    json!({"name": "", "items": layers.iter().map(|(n, d)| layer(*n, *d)).collect::<Vec<_>>()})
}
fn row(radius: Option<f64>, t: f64, m: Value, sd: Option<f64>) -> Value {
    json!({"name": "", "radius": radius, "conic": 0.0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "coating": {"name": "", "items": []}, "mirror": false})
}
fn presc(rows: Vec<Value>) -> Value {
    json!({"name": "case", "ambient": cst(1.0, 0.0), "stop": 0, "rows": rows})
}
/// Difference of two angles in degrees, wrapped to (−180, 180].
fn dphase(a: f64, b: f64) -> f64 {
    let d = (a - b).rem_euclid(360.0);
    if d > 180.0 { d - 360.0 } else { d }
}
fn phase_deg(z: C) -> f64 {
    z.arg().to_degrees()
}
/// Thin a series to about `n` points for a figure.
fn thin(x: &[f64], y: &[f64], n: usize) -> (Vec<f64>, Vec<f64>) {
    let step = (x.len() / n).max(1);
    let idx: Vec<usize> = (0..x.len()).step_by(step).chain(std::iter::once(x.len() - 1)).collect();
    (idx.iter().map(|&i| x[i]).collect(), idx.iter().map(|&i| y[i]).collect())
}
fn series(name: &str, x: &[f64], y: &[f64]) -> Series {
    let (x, y) = thin(x, y, 240);
    Series { name: name.into(), x, y }
}
fn figure(id: &str, title: &str, caption: &str, xl: &str, yl: &str, s: Vec<Series>) -> Figure {
    Figure { id: id.into(), title: title.into(), caption: caption.into(), x_label: xl.into(), y_label: yl.into(), series: s }
}

/// Seeded generator (mulberry32), so the random cases are the same on every run.
struct Rng(u32);
impl Rng {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6D2B79F5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
    fn uni(&mut self, a: f64, b: f64) -> f64 {
        a + (b - a) * self.next()
    }
    fn pick(&mut self, v: &[f64]) -> f64 {
        v[((self.next() * v.len() as f64) as usize).min(v.len() - 1)]
    }
}

// ---------- closed forms ----------

/// N cos θ in a medium of index N for the invariant s = n₀ sin θ₀, on the branch
/// that decays (or propagates forward) for exp[i(kz − ωt)]: Im ≥ 0.
fn ncos(n: C, s: f64) -> C {
    let q = (n * n - C::new(s * s, 0.0)).sqrt();
    if q.im < 0.0 || (q.im.abs() < 1e-300 && q.re < 0.0) { -q } else { q }
}
/// Fresnel amplitude reflection coefficients (r_s, r_p) at one interface in the
/// engine's convention (r_s = −r_p at normal incidence; Born & Wolf §1.5).
fn fresnel(n1: C, n2: C, theta: f64) -> (C, C) {
    let s = (n1 * theta.sin()).re;
    let (q1, q2) = (ncos(n1, s), ncos(n2, s));
    let rs = (q1 - q2) / (q1 + q2);
    // p: (n₂² q₁ − n₁² q₂)/(n₂² q₁ + n₁² q₂) = (n₂ cos θ₁ − n₁ cos θ₂)/(n₂ cos θ₁ + n₁ cos θ₂)
    let rp = (n2 * n2 * q1 - n1 * n1 * q2) / (n2 * n2 * q1 + n1 * n1 * q2);
    (rs, rp)
}

/// One polarization's result from the Abelès characteristic-matrix method:
/// amplitude r, amplitude t (field ratio), R, T.
#[derive(Clone, Copy)]
struct Tmm {
    r: C,
    t: C,
    big_r: f64,
    big_t: f64,
}
/// Characteristic-matrix (Abelès) solution for a stack of isotropic layers
/// (index, thickness nm) between ambient n0 and substrate ns, at angle θ in the
/// ambient and vacuum wavelength wl (µm). Written from Macleod, *Thin-Film
/// Optical Filters*, ch. 2, with exp[i(kz − ωt)] and N = n + iκ (so the layer
/// matrix carries −i), and tilted admittances η_s = N cos θ, η_p = N / cos θ.
/// The p amplitude is converted from the tangential to the full field and to
/// the engine's sign (r_s = −r_p at normal incidence).
fn abeles(n0: f64, layers: &[(C, f64)], ns: f64, theta: f64, wl: f64) -> [Tmm; 2] {
    let s = n0 * theta.sin();
    let mut out = [Tmm { r: C::new(0.0, 0.0), t: C::new(0.0, 0.0), big_r: 0.0, big_t: 0.0 }; 2];
    let (n0c, nsc) = (C::new(n0, 0.0), C::new(ns, 0.0));
    for (p, o) in out.iter_mut().enumerate() {
        let eta = |n: C| if p == 0 { ncos(n, s) } else { n * n / ncos(n, s) };
        let mut m = [[C::new(1.0, 0.0), C::new(0.0, 0.0)], [C::new(0.0, 0.0), C::new(1.0, 0.0)]];
        for &(n, d) in layers {
            let delta = ncos(n, s) * (2.0 * PI / wl * d * 1e-3);
            let e = eta(n);
            let i = C::new(0.0, 1.0);
            let l = [[delta.cos(), -i * delta.sin() / e], [-i * e * delta.sin(), delta.cos()]];
            m = [
                [m[0][0] * l[0][0] + m[0][1] * l[1][0], m[0][0] * l[0][1] + m[0][1] * l[1][1]],
                [m[1][0] * l[0][0] + m[1][1] * l[1][0], m[1][0] * l[0][1] + m[1][1] * l[1][1]],
            ];
        }
        let (e0, es) = (eta(n0c), eta(nsc));
        let b = m[0][0] + m[0][1] * es;
        let c = m[1][0] + m[1][1] * es;
        let mut r = (e0 * b - c) / (e0 * b + c);
        let mut t = e0 * 2.0 / (e0 * b + c);
        let big_t = es.re / e0.re * t.norm_sqr();
        if p == 1 {
            r = -r;
            t = t * (ncos(n0c, s) / n0c) / (ncos(nsc, s) / nsc);
        }
        *o = Tmm { r, t, big_r: r.norm_sqr(), big_t };
    }
    out
}

fn scan_angle(layers: &[(C, f64)], n0: f64, ns: C, wl: f64, from: f64, to: f64, steps: usize) -> Value {
    run(&json!({"cmd": "coating_scan", "coating": coating(layers), "n_in": cst(n0, 0.0), "n_out": cst(ns.re, ns.im), "scan": "angle", "from": from, "to": to, "steps": steps, "wl": wl}))
}
fn scan_wl(layers: &[(C, f64)], n0: f64, ns: f64, aoi: f64, from: f64, to: f64, steps: usize) -> Value {
    run(&json!({"cmd": "coating_scan", "coating": coating(layers), "n_in": cst(n0, 0.0), "n_out": cst(ns, 0.0), "scan": "wavelength", "from": from, "to": to, "steps": steps, "aoi_deg": aoi}))
}

/// Largest deviation of the engine's R and phase from Fresnel over an angle scan.
fn fresnel_sweep(r: &Value, n1: C, n2: C) -> (f64, f64, usize) {
    let x = arr(&r["x"]);
    let (rs, rp, ps, pp) = (arr(&r["rs"]), arr(&r["rp"]), arr(&r["phase_rs"]), arr(&r["phase_rp"]));
    let (mut dr, mut dp, mut n) = (0.0f64, 0.0f64, 0);
    for i in 0..x.len() {
        let (a, b) = fresnel(n1, n2, x[i].to_radians());
        dr = dr.max((a.norm_sqr() - rs[i]).abs()).max((b.norm_sqr() - rp[i]).abs());
        // the phase of a vanishing amplitude is undefined (r_p at Brewster's angle)
        for (z, ph) in [(a, ps[i]), (b, pp[i])] {
            if z.norm() > 1e-6 {
                dp = dp.max(dphase(phase_deg(z), ph).abs());
            }
        }
        n += 1;
    }
    (dr, dp, n)
}

pub fn validation(rep: &mut Report) {
    sweeps(rep);
    independent(rep);
    invariants(rep);
}

fn sweeps(rep: &mut Report) {
    let g = G_SWP;
    let bw = "Fresnel equations (Born & Wolf, Principles of Optics, §1.5.2), evaluated at every sample";
    let (one, glass) = (C::new(1.0, 0.0), C::new(1.5, 0.0));
    // External reflection, 0–89.9° in 0.05° steps (Brewster's angle 56.31° falls between samples; see SWP-3)
    let ext = scan_angle(&[], 1.0, glass, 0.55, 0.0, 89.9, 1798);
    let (dr, dp, n) = fresnel_sweep(&ext, one, glass);
    rep.add("SWP-1", g, &format!("Air → glass (n = 1.5): R_s and R_p at {n} angles from 0° to 89.9°"), bw, "max |ΔR|", 0.0, dr, 1e-12, "Uncoated interface through the coating solver. Brewster's angle is crossed.");
    rep.add("SWP-2", g, "Same sweep: phases of r_s and r_p", bw, "max |Δφ| (deg)", 0.0, dp, 1e-8, "The phase of r_p flips by 180° at Brewster's angle; the sweep must flip exactly where the closed form does. Points with |r| < 1e-6 are skipped (phase undefined).");
    // Through Brewster's angle in 1e-7° steps either side
    let tb = 1.5f64.atan().to_degrees();
    let bre = scan_angle(&[], 1.0, glass, 0.55, tb - 1e-5, tb + 1e-5, 200);
    let rp = arr(&bre["rp"]);
    let x = arr(&bre["x"]);
    let dev = x.iter().zip(&rp).map(|(a, r)| (fresnel(one, glass, a.to_radians()).1.norm_sqr() - r).abs()).fold(0.0, f64::max);
    rep.add("SWP-3", g, "Air → glass: R_p across Brewster's angle in 1e-7° steps (±1e-5°)", "R_p = |r_p|² from the Fresnel equations; R_p(θ_B) = 0 at tan θ_B = n", "max |ΔR_p|", 0.0, dev, 1e-15, &format!("Smallest R_p in the sweep: {:.1e}. The minimum is a double zero of R_p (r_p changes sign), so no sample may stay above the closed form.", rp.iter().cloned().fold(f64::INFINITY, f64::min)));

    // Internal reflection, glass → air: critical angle 41.81°, total internal reflection beyond
    let int = scan_angle(&[], 1.5, one, 0.55, 0.0, 89.9, 1798);
    let (dr, dp, n) = fresnel_sweep(&int, glass, one);
    rep.add("SWP-4", g, &format!("Glass (n = 1.5) → air: R_s and R_p at {n} angles, through the critical angle"), bw, "max |ΔR|", 0.0, dr, 1e-12, "Beyond θ_c = asin(1/1.5) = 41.81° the transmitted wave is evanescent and R = 1.");
    rep.add("SWP-5", g, "Same sweep: phases of r_s and r_p, including the total-internal-reflection phase shifts", "tan(δ_s/2) = √(sin²θ − n²)/cos θ, tan(δ_p/2) = √(sin²θ − n²)/(n² cos θ) with n = 1/1.5 (Born & Wolf §1.5.4): the same as the complex Fresnel coefficients with Im(N cos θ) ≥ 0", "max |Δφ| (deg)", 0.0, dp, 1e-8, "Checks the branch of the square root at every angle: the wrong branch would give growing evanescent waves and the opposite phase.");
    let tc = (1.0f64 / 1.5).asin().to_degrees();
    let crit = scan_angle(&[], 1.5, one, 0.55, tc - 1e-6, tc + 1e-6, 200);
    let (dr, _, _) = fresnel_sweep(&crit, glass, one);
    rep.add("SWP-6", g, "Glass → air: R_s and R_p across the critical angle in 1e-8° steps (±1e-6°)", "Fresnel equations; R rises to 1 with infinite slope at θ_c", "max |ΔR|", 0.0, dr, 1e-6, "Near θ_c, R depends on √(θ − θ_c): a 1e-16 rounding in sin θ moves R by ~1e-8, so the tolerance is set by the square root, not by the method.");
    // Fresnel phase difference figure for TIR
    let xi = arr(&int["x"]);
    let dsp: Vec<f64> = arr(&int["phase_rp"]).iter().zip(arr(&int["phase_rs"])).map(|(a, b)| dphase(*a, b)).collect();
    let cf: Vec<f64> = xi.iter().map(|a| { let (s, p) = fresnel(glass, one, a.to_radians()); dphase(phase_deg(p), phase_deg(s)) }).collect();
    rep.figures.push(figure("swp-tir", "Internal reflection at glass → air: phase difference φ_p − φ_s", "Engine (line) against the closed form (second series) at every 0.05°. Below the critical angle (41.81°) the difference is 180° up to Brewster's angle (33.69°) and 0° above it, then the total-internal-reflection retardance rises to its largest value, 45.2° at 51.7°, and falls back to 0 at grazing incidence (Born & Wolf §1.5.4; this is the Fresnel-rhomb retardance).", "Angle of incidence (deg)", "φ_p − φ_s (deg)", vec![series("engine", &xi, &dsp), series("closed form", &xi, &cf)]));
    let xr: Vec<f64> = arr(&ext["x"]);
    rep.figures.push(figure("swp-fresnel", "Fresnel reflectance: air → glass and glass → air (n = 1.5)", "Engine values at every 0.05°; the closed form overlays them within 1e-12 (SWP-1, SWP-4). R_p falls to zero at Brewster's angle from either side (56.3° and 33.7°); from inside the glass it rises to 1 at the critical angle, 41.8°.", "Angle of incidence (deg)", "Reflectance", vec![series("R_s air→glass", &xr, &arr(&ext["rs"])), series("R_p air→glass", &xr, &arr(&ext["rp"])), series("R_p glass→air", &xi, &arr(&int["rp"]))]));

    // Metal: N = 0.2 + 3.4i (a silver-like index), absorbing substrate
    let metal = C::new(0.2, 3.4);
    let met = scan_angle(&[], 1.0, metal, 0.55, 0.0, 89.9, 1798);
    let (dr, dp, n) = fresnel_sweep(&met, one, metal);
    rep.add("SWP-7", g, &format!("Air → metal (N = 0.2 + 3.4i): R_s and R_p at {n} angles"), "Fresnel equations with a complex index (Born & Wolf §14.2)", "max |ΔR|", 0.0, dr, 1e-12, "R_p has its minimum, 0.88, at 72.5° and does not reach zero.");
    rep.add("SWP-8", g, "Same sweep: phases of r_s and r_p", "Fresnel equations with a complex index; φ_p − φ_s passes ±90° at the principal angle, 74.8°", "max |Δφ| (deg)", 0.0, dp, 1e-8, "");

    // Single layer, wavelength sweep: the Airy formula
    let (nf, ns, d) = (2.1, 1.52, 250.0);
    for (id, aoi) in [("SWP-9", 0.0f64), ("SWP-10", 50.0)] {
        let r = scan_wl(&[(C::new(nf, 0.0), d)], 1.0, ns, aoi, 0.3, 2.0, 1700);
        let x = arr(&r["x"]);
        let (rs, rp) = (arr(&r["rs"]), arr(&r["rp"]));
        let th = aoi.to_radians();
        let mut dev = 0.0f64;
        let mut curve = vec![];
        for i in 0..x.len() {
            let (s, cf) = (th.sin(), (1.0 - (th.sin() / nf).powi(2)).sqrt());
            let beta = 2.0 * PI / x[i] * nf * d * 1e-3 * cf;
            for (pol, got) in [(0, rs[i]), (1, rp[i])] {
                let (r1, r2) = {
                    let a = fresnel(C::new(1.0, 0.0), C::new(nf, 0.0), th);
                    let tf = (s / nf).asin();
                    let b = fresnel(C::new(nf, 0.0), C::new(ns, 0.0), tf);
                    if pol == 0 { (a.0.re, b.0.re) } else { (a.1.re, b.1.re) }
                };
                // r = (r₁ + r₂ e^{2iβ})/(1 + r₁ r₂ e^{2iβ}); R from its modulus (Born & Wolf §1.6.4, eq. 57)
                let c2 = (2.0 * beta).cos();
                let big_r = (r1 * r1 + r2 * r2 + 2.0 * r1 * r2 * c2) / (1.0 + r1 * r1 * r2 * r2 + 2.0 * r1 * r2 * c2);
                dev = dev.max((big_r - got).abs());
                if pol == 0 { curve.push(big_r); }
            }
        }
        rep.add(id, g, &format!("Single layer (n = 2.1, 250 nm) on glass (1.52) at {aoi}°: R_s and R_p at {} wavelengths, 0.3–2.0 µm", x.len()), "Airy formula for one film, R = (r₁² + r₂² + 2r₁r₂ cos 2β)/(1 + r₁²r₂² + 2r₁r₂ cos 2β), β = 2π n d cos θ_f / λ (Born & Wolf §1.6.4)", "max |ΔR|", 0.0, dev, 1e-12, "Fringe extrema at 2nd cos θ_f = mλ/2 are crossed many times; the sweep must follow every one.");
        if aoi == 0.0 {
            rep.figures.push(figure("swp-airy", "One film (n = 2.1, 250 nm) on glass at normal incidence", "Engine reflectance (line) and the Airy formula (second series) at 1701 wavelengths (SWP-9). Maxima where the optical thickness is an odd number of quarter waves; at even numbers of quarter waves the film is absent and R equals bare glass, 4.3 %.", "Wavelength (µm)", "Reflectance", vec![series("engine", &x, &rs), series("Airy formula", &x, &curve)]));
        }
    }

    // Dispersion: catalog Sellmeier glasses evaluated over their whole range
    let sell = |b: [f64; 3], c: [f64; 3], l: f64| -> f64 { let l2 = l * l; (1.0 + (0..3).map(|i| b[i] * l2 / (l2 - c[i])).sum::<f64>()).sqrt() };
    let glasses: [(&str, [f64; 3], [f64; 3], f64, f64, &str); 3] = [
        ("N-BK7", [1.03961212, 0.231792344, 1.01046945], [0.00600069867, 0.0200179144, 103.560653], 0.3, 2.5, "SCHOTT N-BK7 data sheet"),
        ("SIO2", [0.6961663, 0.4079426, 0.8974794], [0.0684043f64.powi(2), 0.1162414f64.powi(2), 9.896161f64.powi(2)], 0.21, 3.7, "Malitson, J. Opt. Soc. Am. 55, 1205 (1965)"),
        ("N-SF11", [1.73759695, 0.313747346, 1.89878101], [0.013188707, 0.0623068142, 155.23629], 0.37, 2.5, "SCHOTT N-SF11 data sheet"),
    ];
    let mut fig_s = vec![];
    for (k, (name, b, c, lo, hi, src)) in glasses.iter().enumerate() {
        let r = run(&json!({"cmd": "material", "material": {"Catalog": {"name": name}}, "from": lo, "to": hi, "steps": 4000}));
        let (wl, n) = (arr(&r["wl"]), arr(&r["n"]));
        let dev = wl.iter().zip(&n).map(|(l, v)| (sell(*b, *c, *l) - v).abs()).fold(0.0, f64::max);
        let rises = n.windows(2).filter(|w| w[1] >= w[0]).count();
        rep.add(&format!("SWP-{}", 11 + 2 * k), g, &format!("{name}: n(λ) at 4001 wavelengths, {lo}–{hi} µm, against the published Sellmeier formula"), &format!("Sellmeier coefficients from {src}"), "max |Δn|", 0.0, dev, 1e-12, "Checks the catalog entry and its evaluation everywhere in the stated range, not only at the line wavelengths.");
        rep.add(&format!("SWP-{}", 12 + 2 * k), g, &format!("{name}: normal dispersion, dn/dλ < 0 at every step of the same sweep"), "A transparent glass between its UV and IR absorption bands has normal dispersion (Born & Wolf §2.3.4)", "steps where n does not fall", 0.0, rises as f64, 0.0, "");
        let fw = run(&json!({"cmd": "material", "material": {"Catalog": {"name": name}}, "from": 0.4, "to": 2.5, "steps": 420}));
        fig_s.push(series(name, &arr(&fw["wl"]), &arr(&fw["n"])));
    }
    rep.figures.push(figure("swp-dispersion", "Catalog dispersion over the full stated range", "Shown over 0.4–2.5 µm; the cases use 4001 samples over each glass's full range, and every sample matches the published Sellmeier formula within 1e-12 (SWP-11, -13, -15).", "Wavelength (µm)", "Refractive index n", fig_s));

    // Quarter-wave stack: centre reflectance
    let (nh, nl, nsub, l0) = (2.35, 1.38, 1.52, 0.55);
    for (id, pairs) in [("SWP-17", 4usize), ("SWP-18", 10)] {
        let mut st = vec![];
        for _ in 0..pairs {
            st.push((C::new(nh, 0.0), l0 * 1e3 / (4.0 * nh)));
            st.push((C::new(nl, 0.0), l0 * 1e3 / (4.0 * nl)));
        }
        st.push((C::new(nh, 0.0), l0 * 1e3 / (4.0 * nh)));
        let r = scan_wl(&st, 1.0, nsub, 0.0, l0, l0, 1);
        let y = (nh / nl).powi(2 * pairs as i32) * nh * nh / nsub;
        let rth = ((1.0 - y) / (1.0 + y)).powi(2);
        rep.add(id, g, &format!("Quarter-wave mirror (HL)^{pairs}H, n_H = 2.35, n_L = 1.38, on 1.52: R at the design wavelength"), "R = ((1 − Y)/(1 + Y))², Y = (n_H/n_L)^{2N} n_H²/n_s (Macleod, Thin-Film Optical Filters, §6.1)", "", rth, arr(&r["rs"])[0], 1e-13, "");
    }

    // Conic mirror: exact reflection of axial rays, conic swept through the paraboloid
    let ks: Vec<f64> = (0..=50).map(|i| -2.0 + 2.5 * i as f64 / 50.0).collect();
    let hs = [0.5, 2.0, 5.0, 10.0, 15.0, 20.0, 25.0, 30.0, 35.0];
    let (rad, mut dev, mut cnt) = (-200.0f64, 0.0f64, 0);
    let (mut fx, mut fy, mut fz) = (vec![], vec![], vec![]);
    for &k in &ks {
        let mut m = row(Some(rad), -150.0, cst(1.5, 0.0), Some(40.0));
        m["conic"] = json!(k);
        m["mirror"] = json!(true);
        let p = presc(vec![m, row(None, 0.0, cst(1.0, 0.0), None)]);
        let rays: Vec<Value> = hs.iter().map(|h| json!({"r": [0.0, h, -10.0], "k": [0.0, 0.0, 1.0], "jones": [[1, 0], [0, 0]]})).collect();
        let t = run(&json!({"cmd": "trace", "prescription": p, "wl": 0.55, "source": {"kind": "list", "rays": rays}}));
        for (ray, &h) in t["rays"].as_array().unwrap().iter().zip(&hs) {
            let pts = ray["points"].as_array().unwrap();
            let (a, b) = (arr(&pts[pts.len() - 2]), arr(&pts[pts.len() - 1]));
            let zc = a[2] + a[1] / (a[1] - b[1]) * (b[2] - a[2]);
            // closed form: sag z(h), slope dz/dh, reflect d = (0, 1), intersect y = 0
            let c = 1.0 / rad;
            let q = (1.0 - (1.0 + k) * c * c * h * h).sqrt();
            let (z, dz) = (c * h * h / (1.0 + q), c * h / q);
            let (ny, nz) = (-dz / (1.0 + dz * dz).sqrt(), 1.0 / (1.0 + dz * dz).sqrt());
            let (ry, rz) = (-2.0 * nz * ny, 1.0 - 2.0 * nz * nz);
            let zx = z + (-h / ry) * rz;
            dev = dev.max((zc - zx).abs());
            cnt += 1;
            if h == 30.0 { fx.push(k); fy.push(zc); fz.push(zx); }
        }
    }
    rep.add("SWP-19", g, &format!("Concave conic mirror (R = −200 mm), conic swept from −2 to 0.5 in 51 steps: axis crossing of {cnt} axial rays at heights 0.5–35 mm"), "Exact reflection at z = ch²/(1 + √(1 − (1+K)c²h²)), d′ = d − 2(d·n̂)n̂, intersected with the axis", "max |Δz| (mm)", 0.0, dev, 1e-9, "At K = −1 (paraboloid) every ray crosses at the focus, −100 mm; the sweep passes through it and through the hyperboloids and oblate ellipsoids either side.");
    rep.figures.push(figure("swp-conic", "Conic mirror: where a ray at 30 mm height crosses the axis", "Engine trace against exact reflection, 51 conic constants. Spherical aberration changes sign at K = −1 (paraboloid), where the crossing is exactly the paraxial focus, −100 mm.", "Conic constant K", "Axis crossing z (mm)", vec![Series { name: "engine".into(), x: fx.clone(), y: fy }, Series { name: "closed form".into(), x: fx, y: fz }]));

    // Lens bending through a flat surface: thick-lens power
    let (n, t, c2) = (1.6f64, 6.0f64, -0.01f64);
    let mut dev = 0.0f64;
    let (mut bx, mut by) = (vec![], vec![]);
    for i in -60..=60 {
        let c1 = 0.0005 * i as f64;
        let radius = if i == 0 { None } else { Some(1.0 / c1) };
        let p = presc(vec![row(radius, t, cst(n, 0.0), None), row(Some(1.0 / c2), 50.0, cst(1.0, 0.0), None), row(None, 0.0, cst(1.0, 0.0), None)]);
        let fo = run(&json!({"cmd": "first_order", "prescription": p, "wl": 0.55}));
        let phi = 1.0 / fo["efl"].as_f64().unwrap();
        let th = (n - 1.0) * (c1 - c2 + (n - 1.0) * t * c1 * c2 / n);
        dev = dev.max((phi - th).abs());
        bx.push(c1);
        by.push(phi);
    }
    rep.add("SWP-20", g, "Thick lens (n = 1.6, 6 mm, c₂ = −0.01/mm): power at 121 front curvatures from −0.03 to +0.03/mm, through a flat front surface", "Thick-lens power Φ = (n − 1)[c₁ − c₂ + (n − 1) t c₁c₂ / n] (Hecht, Optics, §6.2)", "max |ΔΦ| (1/mm)", 0.0, dev, 1e-12, "The flat case (radius null) must join its neighbours; Φ crosses zero (an afocal meniscus) inside the sweep, where the focal length is infinite.");
    let th: Vec<f64> = bx.iter().map(|c1| (n - 1.0) * (c1 - c2 + (n - 1.0) * t * c1 * c2 / n)).collect();
    rep.figures.push(figure("swp-bending", "Bending a thick lens through a flat front surface", "Power from the engine's paraxial trace and the thick-lens formula at 121 curvatures (SWP-20).", "Front curvature c₁ (1/mm)", "Power Φ (1/mm)", vec![series("engine", &bx, &by), series("thick-lens formula", &bx, &th)]));

    // Paraxial limit: real rays approach the paraxial focus as h², and third-order theory
    let p = presc(vec![row(Some(50.0), 5.0, cst(1.5, 0.0), Some(12.0)), row(Some(-50.0), 45.0, cst(1.0, 0.0), Some(12.0)), row(None, 0.0, cst(1.0, 0.0), None)]);
    let fo = run(&json!({"cmd": "first_order", "prescription": p, "wl": 0.55}));
    let z_par = 50.0 + fo["bfl"].as_f64().unwrap();
    let sd = run(&json!({"cmd": "seidel", "prescription": p, "wl": 0.55, "source": {"kind": "collimated", "radius": 5.0, "fields": [[0, 0]]}}));
    let (tsa, u) = (sd["transverse_mm"]["spherical"].as_f64().unwrap(), sd["final_nu"].as_f64().unwrap());
    // third-order longitudinal aberration at h = 5: LA = −TSA/u′ (transverse = longitudinal × slope)
    let la5 = -tsa / u;
    let hh: Vec<f64> = (0..12).map(|i| 4.0 * 0.5f64.powi(i)).collect();
    let rays: Vec<Value> = hh.iter().map(|h| json!({"r": [0.0, h, -5.0], "k": [0.0, 0.0, 1.0], "jones": [[1, 0], [0, 0]]})).collect();
    let tr = run(&json!({"cmd": "trace", "prescription": p, "wl": 0.55, "source": {"kind": "list", "rays": rays}}));
    let mut ratio = vec![];
    for ray in tr["rays"].as_array().unwrap() {
        let pts = ray["points"].as_array().unwrap();
        let (a, b) = (arr(&pts[pts.len() - 2]), arr(&pts[pts.len() - 1]));
        let zc = a[2] + a[1] / (a[1] - b[1]) * (b[2] - a[2]);
        ratio.push(zc - z_par);
    }
    let rel: Vec<f64> = ratio.iter().zip(&hh).map(|(la, h)| la / (la5 * (h / 5.0).powi(2)) - 1.0).collect();
    let i_small = 6; // h = 0.0625 mm
    rep.add("SWP-21", g, "Biconvex singlet (R = ±50, 5 mm, n = 1.5): real-ray longitudinal aberration at h = 0.0625 mm against third order", "Seidel S_I: LA(h) = LA_3(h/h_m)² + O(h⁴), LA_3 = −TSA/u′ from the engine's Seidel sums (Welford, Aberrations of Optical Systems, §8)", "LA/LA₃ − 1", 0.0, rel[i_small], 2e-4, "Exact ray trace against the paraxial and third-order theory computed by separate code (first_order, seidel).");
    let order = (rel[2] / rel[3]).log2();
    rep.add("SWP-22", g, "Same: order of convergence of the real-ray aberration onto third order as h halves", "The fifth-order residual scales as h²: log₂(ε(h)/ε(h/2)) → 2", "order", 2.0, order, 0.02, &format!("ε(h) = LA/LA₃ − 1 at h = {} and {} mm.", hh[2], hh[3]));
    let hl = *hh.last().unwrap();
    let smallest = ratio.last().unwrap() - la5 * (hl / 5.0).powi(2);
    rep.add("SWP-23", g, "Same: axis crossing of a ray at h ≈ 2 µm against the paraxial focus plus third order", "Paraxial limit: z = z′_paraxial (first_order bfl) + LA₃(h/h_m)², the rest O(h⁴)", "|Δz| (mm)", 0.0, smallest, 1e-9, &format!("The third-order shift itself is {:.2e} mm here. The crossing of a ray this close to the axis amplifies position rounding (~1e-14 mm) by f/h ≈ 2.5e4, which sets the tolerance.", la5 * (hl / 5.0).powi(2)));
    rep.figures.push(figure("swp-paraxial", "Real rays converge onto third-order theory as the height falls", "ε = LA/LA₃ − 1 for a biconvex singlet, at heights halving from 4 mm. Right of the minimum, the fifth-order residual falls as h² (slope 2). Left of it, rounding takes over: LA itself shrinks as h², so a fixed ~1e-14 mm rounding in the axis crossing becomes a relative error growing as 1/h². SWP-21 is taken at the minimum, h = 0.0625 mm.", "log₂ h (mm)", "log₂ |ε|", vec![Series { name: "engine".into(), x: hh.iter().map(|h| h.log2()).collect(), y: rel.iter().map(|e| e.abs().max(1e-300).log2()).collect() }]));
}

fn random_stack(rng: &mut Rng, absorbing: bool) -> Vec<(C, f64)> {
    let n = 1 + (rng.next() * 12.0) as usize;
    (0..n).map(|_| {
        let k = if absorbing && rng.next() < 0.4 { rng.uni(0.0, 0.6) } else { 0.0 };
        (C::new(rng.uni(1.3, 2.5), k), rng.uni(5.0, 400.0))
    }).collect()
}

fn independent(rep: &mut Report) {
    let g = G_XIM;
    let mut rng = Rng(20261206);
    let (mut dr, mut dt, mut pr, mut pt, mut count) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0);
    let mut fr = 0usize;
    let (mut ar, mut ap) = (0.0f64, 0.0f64);
    for case in 0..300 {
        let absorbing = case % 3 != 0;
        let st = random_stack(&mut rng, absorbing);
        let n0 = rng.pick(&[1.0, 1.33, 1.5]);
        let ns = rng.pick(&[1.0, 1.45, 1.52, 1.9]);
        let aoi = rng.uni(0.0, 85.0);
        let wl = rng.uni(0.4, 1.0);
        if n0 * aoi.to_radians().sin() > ns { fr += 1; }
        let r = scan_angle(&st, n0, C::new(ns, 0.0), wl, aoi, aoi, 1);
        let a = abeles(n0, &st, ns, aoi.to_radians(), wl);
        for (p, k) in ["s", "p"].iter().enumerate() {
            dr = dr.max((a[p].big_r - arr(&r[format!("r{k}")])[0]).abs());
            dt = dt.max((a[p].big_t - arr(&r[format!("t{k}")])[0]).abs());
            if a[p].r.norm() > 1e-6 { pr = pr.max(dphase(phase_deg(a[p].r), arr(&r[format!("phase_r{k}")])[0]).abs()); }
            if a[p].t.norm() > 1e-6 { pt = pt.max(dphase(phase_deg(a[p].t), arr(&r[format!("phase_t{k}")])[0]).abs()); }
        }
        // the same stack through the anisotropic solver
        let items: Vec<Value> = st.iter().map(|(n, d)| layer_as_biaxial(*n, *d, [rng.uni(0.0, 360.0), rng.uni(0.0, 180.0), rng.uni(0.0, 360.0)])).collect();
        let b = run(&json!({"cmd": "coating_scan", "coating": {"name": "", "items": items}, "n_in": cst(n0, 0.0), "n_out": cst(ns, 0.0), "scan": "angle", "from": aoi, "to": aoi, "steps": 1, "wl": wl}));
        for (p, k) in ["s", "p"].iter().enumerate() {
            ar = ar.max((a[p].big_r - arr(&b[format!("r{k}")])[0]).abs()).max((a[p].big_t - arr(&b[format!("t{k}")])[0]).abs());
            if a[p].r.norm() > 1e-6 { ap = ap.max(dphase(phase_deg(a[p].r), arr(&b[format!("phase_r{k}")])[0]).abs()); }
            if a[p].t.norm() > 1e-6 { ap = ap.max(dphase(phase_deg(a[p].t), arr(&b[format!("phase_t{k}")])[0]).abs()); }
        }
        count += 1;
    }
    let note = format!("{count} seeded random stacks (1–12 layers, n 1.3–2.5, κ up to 0.6 in two of three stacks, 5–400 nm, ambient 1–1.5, substrate 1–1.9, 0–85°, 0.4–1 µm; {fr} of them in frustrated total internal reflection), s and p. The reference is a 2 × 2 characteristic-matrix code written in this file. The engine's isotropic solver uses the same method, so XIM-1 to XIM-4 catch implementation errors (branches, signs, conversions); XIM-7 and XIM-8 compare a different method.");
    let src = "Abelès characteristic matrices (Macleod, Thin-Film Optical Filters, ch. 2; Born & Wolf §1.6.2), implemented independently in the validation code";
    rep.add("XIM-1", g, "Random stacks: reflectance R_s, R_p", src, "max |ΔR|", 0.0, dr, 1e-12, &note);
    rep.add("XIM-2", g, "Random stacks: transmittance T_s, T_p", src, "max |ΔT|", 0.0, dt, 1e-12, "");
    rep.add("XIM-3", g, "Random stacks: phase of r_s and r_p", src, "max |Δφ| (deg)", 0.0, pr, 1e-8, "Points with |r| < 1e-6 skipped.");
    rep.add("XIM-4", g, "Random stacks: phase of t_s and t_p", src, "max |Δφ| (deg)", 0.0, pt, 1e-8, "t_p as the ratio of full (not tangential) field amplitudes.");
    let src2 = "The characteristic-matrix code above against the engine's general anisotropic solver (Mansuripur, J. Appl. Phys. 67, 6466 (1990): 4 × 4 eigenmodes of each layer, 2 × 2 recursion), a different method";
    rep.add("XIM-7", g, "Same random stacks, every layer entered as a biaxial medium with three equal indices at a random orientation: R and T", src2, "max |ΔR|, |ΔT|", 0.0, ar, 1e-12, "A biaxial medium is always solved by the anisotropic solver, even with equal indices. Its eigenmodes are then doubly degenerate, a hard case for an eigenmode method.");
    rep.add("XIM-8", g, "Same: phases of r and t, s and p", src2, "max |Δφ| (deg)", 0.0, ap, 1e-8, "");

    // A designed filter swept in wavelength, every sample
    let (nh, nl, l0) = (2.35, 1.38, 0.55);
    let mut st = vec![];
    for _ in 0..8 {
        st.push((C::new(nh, 0.0), l0 * 1e3 / (4.0 * nh)));
        st.push((C::new(nl, 0.0), l0 * 1e3 / (4.0 * nl)));
    }
    st.push((C::new(nh, 0.0), l0 * 1e3 / (4.0 * nh)));
    for (id, aoi) in [("XIM-5", 0.0f64), ("XIM-6", 45.0)] {
        let r = scan_wl(&st, 1.0, 1.52, aoi, 0.35, 1.2, 1700);
        let x = arr(&r["x"]);
        let (rs, rp) = (arr(&r["rs"]), arr(&r["rp"]));
        let mut dev = 0.0f64;
        let mut ys = vec![];
        for i in 0..x.len() {
            let a = abeles(1.0, &st, 1.52, aoi.to_radians(), x[i]);
            dev = dev.max((a[0].big_r - rs[i]).abs()).max((a[1].big_r - rp[i]).abs());
            ys.push(a[0].big_r);
        }
        rep.add(id, g, &format!("Quarter-wave mirror (HL)⁸H at {aoi}°: R_s and R_p at 1701 wavelengths, 0.35–1.2 µm"), src, "max |ΔR|", 0.0, dev, 1e-12, "Through the stop band, its edges and the side lobes.");
        if aoi == 45.0 {
            rep.figures.push(figure("xim-mirror", "Quarter-wave mirror (HL)⁸H at 45°", "Engine R_s and R_p against the independent characteristic-matrix code (dashed series), at 1701 wavelengths (XIM-6). The p stop band is narrower, as expected at oblique incidence.", "Wavelength (µm)", "Reflectance", vec![series("R_s engine", &x, &rs), series("R_p engine", &x, &rp), series("R_s independent", &x, &ys)]));
        }
    }
}

// ---------- Mueller algebra for INV ----------
type M4 = [[f64; 4]; 4];
fn m4mul(a: &M4, b: &M4) -> M4 {
    let mut o = [[0.0; 4]; 4];
    for i in 0..4 { for j in 0..4 { for k in 0..4 { o[i][j] += a[i][k] * b[k][j]; } } }
    o
}
fn unit3(rng: &mut Rng) -> [f64; 3] {
    let z = rng.uni(-1.0, 1.0);
    let ph = rng.uni(0.0, 2.0 * PI);
    let s = (1.0 - z * z).sqrt();
    [s * ph.cos(), s * ph.sin(), z]
}
/// Rotation by angle a about unit axis u (Rodrigues).
fn rot3(u: [f64; 3], a: f64) -> [[f64; 3]; 3] {
    let (c, s) = (a.cos(), a.sin());
    let mut r = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            r[i][j] = c * f64::from(u8::from(i == j)) + (1.0 - c) * u[i] * u[j];
        }
    }
    r[0][1] -= s * u[2]; r[1][0] += s * u[2];
    r[0][2] += s * u[1]; r[2][0] -= s * u[1];
    r[1][2] -= s * u[0]; r[2][1] += s * u[0];
    r
}
fn embed(m: [[f64; 3]; 3]) -> M4 {
    let mut o = [[0.0; 4]; 4];
    o[0][0] = 1.0;
    for i in 0..3 { for j in 0..3 { o[i + 1][j + 1] = m[i][j]; } }
    o
}
/// Diattenuator with diattenuation vector d (|d| < 1), Lu & Chipman (1996) eq. 3.
fn diattenuator(d: [f64; 3]) -> M4 {
    let dd = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
    let s = (1.0 - dd * dd).sqrt();
    let mut o = [[0.0; 4]; 4];
    o[0][0] = 1.0;
    for i in 0..3 {
        o[0][i + 1] = d[i];
        o[i + 1][0] = d[i];
        for j in 0..3 {
            o[i + 1][j + 1] = s * f64::from(u8::from(i == j)) + (1.0 - s) * d[i] * d[j] / (dd * dd);
        }
    }
    o
}

fn invariants(rep: &mut Report) {
    let g = G_INV;
    let mut rng = Rng(7_041_965);
    // Energy, passivity, reciprocity
    let (mut econs, mut neg, mut recip, mut rsym, mut asym) = (0.0f64, 0usize, 0.0f64, 0.0f64, 0.0f64);
    let mut n_lossless = 0;
    for case in 0..300 {
        let absorbing = case % 2 == 1;
        let st = random_stack(&mut rng, absorbing);
        let (n1, n2) = (rng.pick(&[1.0, 1.33, 1.5]), rng.pick(&[1.0, 1.45, 1.52, 1.9]));
        let a1 = rng.uni(0.0, 85.0);
        let s = n1 * a1.to_radians().sin();
        let wl = rng.uni(0.4, 1.0);
        let f = scan_angle(&st, n1, C::new(n2, 0.0), wl, a1, a1, 1);
        for k in ["s", "p"] {
            let (r, t) = (arr(&f[format!("r{k}")])[0], arr(&f[format!("t{k}")])[0]);
            let ab = arr(&f[format!("abs_{k}")])[0];
            let ok = |x: f64| (-1e-14..=1.0 + 1e-14).contains(&x);
            if !ok(r) || !ok(t) || ab < -1e-13 { neg += 1; }
            if !absorbing { econs = econs.max((r + t - 1.0).abs()); }
        }
        if !absorbing { n_lossless += 1; }
        if s < n2 {
            // reverse: from the substrate side, layers in reverse order, at the refracted angle
            let a2 = (s / n2).asin().to_degrees();
            let rev: Vec<(C, f64)> = st.iter().rev().cloned().collect();
            let b = scan_angle(&rev, n2, C::new(n1, 0.0), wl, a2, a2, 1);
            for k in ["s", "p"] {
                recip = recip.max((arr(&f[format!("t{k}")])[0] - arr(&b[format!("t{k}")])[0]).abs());
                let d = (arr(&f[format!("r{k}")])[0] - arr(&b[format!("r{k}")])[0]).abs();
                if absorbing { asym = asym.max(d); } else { rsym = rsym.max(d); }
            }
        }
    }
    rep.add("INV-1", g, &format!("Energy conservation, R + T = 1, on {n_lossless} random lossless stacks (s and p, total internal reflection included)"), "Poynting theorem for lossless media", "max |R + T − 1|", 0.0, econs, 1e-12, "Seeded random stacks as in XIM-1, without absorption.");
    rep.add("INV-2", g, "Passivity on 300 random stacks, half absorbing: 0 ≤ R, T ≤ 1 and absorption A = 1 − R − T ≥ 0", "A passive medium cannot create energy", "violations", 0.0, neg as f64, 0.0, "Rounding allowance 1e-14 (R = 1 + 2e-16 occurs under total internal reflection).");
    rep.add("INV-3", g, "Reciprocity of transmission: T from either side (layers reversed, refracted angle), absorbing stacks included", "Lorentz reciprocity: T₁₂(θ₁) = T₂₁(θ₂) for any linear, non-magnetic stack, lossy or not (Born & Wolf §1.6; Potton, Rep. Prog. Phys. 67, 717 (2004))", "max |ΔT|", 0.0, recip, 1e-12, "");
    rep.add("INV-4", g, "Lossless stacks: R the same from either side", "Stokes relations: |r′| = |r| when no energy is absorbed", "max |ΔR|", 0.0, rsym, 1e-12, "");
    rep.add("INV-5", g, "Absorbing stacks: R differs from the two sides (the test can tell the cases apart)", "With absorption, only T is reciprocal; R from the two sides differs in general (Potton 2004)", "max |ΔR| > 0.01", 1.0, f64::from(u8::from(asym > 0.01)), 0.0, &format!("Largest difference seen: {asym:.3}. This guards INV-3 and INV-4 against a solver that ignored direction."));

    // Lu–Chipman decomposition of random physical Mueller matrices
    let (mut dd, mut dr, mut dp, mut rec, mut unphys) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0usize);
    let trials = 200;
    for _ in 0..trials {
        let dmag = rng.uni(0.0, 0.95);
        let du = unit3(&mut rng);
        let d = [dmag * du[0], dmag * du[1], dmag * du[2]];
        let delta = rng.uni(0.02, 3.1);
        let mr = embed(rot3(unit3(&mut rng), delta));
        // principal factors inside the physical tetrahedron: 1 − a − b + c ≥ 0 and its permutations
        let (a, b, c) = loop {
            let (a, b, c) = (rng.uni(0.3, 1.0), rng.uni(0.3, 1.0), rng.uni(0.3, 1.0));
            if 1.0 - a - b + c >= 0.0 && 1.0 - a + b - c >= 0.0 && 1.0 + a - b - c >= 0.0 { break (a, b, c); }
        };
        let q = rot3(unit3(&mut rng), rng.uni(0.0, PI));
        let mut md = [[0.0; 3]; 3];
        for i in 0..3 { for j in 0..3 { md[i][j] = q[i][0] * a * q[j][0] + q[i][1] * b * q[j][1] + q[i][2] * c * q[j][2]; } }
        let tu = rng.uni(0.2, 1.0);
        let mut m = m4mul(&m4mul(&embed(md), &mr), &diattenuator(d));
        for r in m.iter_mut() { for v in r.iter_mut() { *v *= tu; } }
        let o = run(&json!({"cmd": "mueller_decompose", "mueller": m}));
        dd = dd.max((o["diattenuation"].as_f64().unwrap() - dmag).abs());
        dr = dr.max((o["retardance_deg"].as_f64().unwrap() - delta.to_degrees()).abs());
        dp = dp.max((o["depolarization_power"].as_f64().unwrap() - (1.0 - (a + b + c) / 3.0)).abs());
        if o["physical"] != json!(true) { unphys += 1; }
        let g4 = |k: &str| -> M4 { let v = &o[k]; let mut x = [[0.0; 4]; 4]; for i in 0..4 { for j in 0..4 { x[i][j] = v[i][j].as_f64().unwrap(); } } x };
        let back = m4mul(&m4mul(&g4("m_delta"), &g4("m_r")), &g4("m_d"));
        for i in 0..4 { for j in 0..4 { rec = rec.max((back[i][j] - m[i][j]).abs()); } }
    }
    let lc = "Lu & Chipman, J. Opt. Soc. Am. A 13, 1106 (1996): M = M_Δ M_R M_D is unique for a non-singular M";
    let note = format!("{trials} seeded matrices built as M = t·M_Δ M_R M_D: diattenuation 0–0.95 along a random axis, retardance 1°–178° about a random axis, a depolarizer with principal factors 0.3–1 (inside the physical tetrahedron) along random axes, t 0.2–1.");
    rep.add("INV-6", g, "Random physical Mueller matrices: recovered diattenuation", lc, "max |ΔD|", 0.0, dd, 1e-9, &note);
    rep.add("INV-7", g, "Same: recovered retardance", lc, "max |ΔR| (deg)", 0.0, dr, 1e-7, "");
    rep.add("INV-8", g, "Same: recovered depolarization power Δ = 1 − |tr m_Δ|/3", lc, "max |ΔΔ|", 0.0, dp, 1e-9, "");
    rep.add("INV-9", g, "Same: M_Δ M_R M_D multiplies back to M", lc, "max |Δm_ij|", 0.0, rec, 1e-9, "Product of the returned factors (m_d carries m₀₀).");
    rep.add("INV-10", g, "Same: every matrix judged physical", "Products of physical Mueller matrices are physical (Cloude coherency eigenvalues ≥ 0)", "matrices judged unphysical", 0.0, unphys as f64, 0.0, "");

    // Ray trace: rotational symmetry and scale invariance on random systems
    let (mut rot, mut scl, mut nrays) = (0.0f64, 0.0f64, 0);
    for _ in 0..40 {
        let mut rows = vec![];
        let elements = 1 + (rng.next() * 3.0) as usize;
        for _ in 0..elements {
            let mut a = row(Some(rng.pick(&[1.0, -1.0]) * rng.uni(25.0, 120.0)), rng.uni(2.0, 8.0), cst(rng.uni(1.45, 1.9), 0.0), Some(14.0));
            a["conic"] = json!(rng.uni(-1.5, 0.5));
            rows.push(a);
            rows.push(row(Some(rng.pick(&[1.0, -1.0]) * rng.uni(25.0, 120.0)), rng.uni(2.0, 15.0), cst(1.0, 0.0), Some(14.0)));
        }
        rows.push(row(None, 0.0, cst(1.0, 0.0), None));
        let p = presc(rows.clone());
        let mut rays = vec![];
        let mut rays_rot = vec![];
        let mut angles = vec![];
        for _ in 0..8 {
            let (x, y) = (rng.uni(-4.0, 4.0), rng.uni(-4.0, 4.0));
            let (kx, ky) = (rng.uni(-0.05, 0.05), rng.uni(-0.05, 0.05));
            let kz = (1.0 - kx * kx - ky * ky).sqrt();
            let ph = rng.uni(0.0, 2.0 * PI);
            let (c, s) = (ph.cos(), ph.sin());
            rays.push(json!({"r": [x, y, -3.0], "k": [kx, ky, kz], "jones": [[1, 0], [0, 0]]}));
            rays_rot.push(json!({"r": [c * x - s * y, s * x + c * y, -3.0], "k": [c * kx - s * ky, s * kx + c * ky, kz], "jones": [[1, 0], [0, 0]]}));
            angles.push(ph);
        }
        let src = |r: &Vec<Value>| json!({"kind": "list", "rays": r});
        let a = run(&json!({"cmd": "trace", "prescription": p, "wl": 0.55, "source": src(&rays)}));
        let b = run(&json!({"cmd": "trace", "prescription": p, "wl": 0.55, "source": src(&rays_rot)}));
        // scaled system: every length × sc
        let sc = rng.uni(0.2, 5.0);
        let mut rows_s = rows.clone();
        for r in rows_s.iter_mut() {
            if let Some(rad) = r["radius"].as_f64() { r["radius"] = json!(rad * sc); }
            r["thickness"] = json!(r["thickness"].as_f64().unwrap() * sc);
            if let Some(sd) = r["semi_diameter"].as_f64() { r["semi_diameter"] = json!(sd * sc); }
        }
        let rays_s: Vec<Value> = rays.iter().map(|r| { let mut q = r.clone(); for i in 0..3 { q["r"][i] = json!(r["r"][i].as_f64().unwrap() * sc); } q }).collect();
        let c = run(&json!({"cmd": "trace", "prescription": presc(rows_s), "wl": 0.55, "source": src(&rays_s)}));
        for i in 0..rays.len() {
            let (ra, rb, rc) = (&a["rays"][i], &b["rays"][i], &c["rays"][i]);
            if ra["status"] != json!("ok") || rb["status"] != ra["status"] || rc["status"] != ra["status"] {
                if rb["status"] != ra["status"] || rc["status"] != ra["status"] { rot = f64::INFINITY; }
                continue;
            }
            let last = |v: &Value| { let p = v["points"].as_array().unwrap(); arr(&p[p.len() - 1]) };
            let (pa, pb, pc) = (last(ra), last(rb), last(rc));
            let (cph, sph) = (angles[i].cos(), angles[i].sin());
            let (xr, yr) = (cph * pa[0] - sph * pa[1], sph * pa[0] + cph * pa[1]);
            rot = rot.max((xr - pb[0]).abs()).max((yr - pb[1]).abs()).max((pa[2] - pb[2]).abs());
            for j in 0..3 { scl = scl.max((pc[j] / sc - pa[j]).abs()); }
            let (ka, kb) = (arr(&ra["k"]), arr(&rb["k"]));
            rot = rot.max((cph * ka[0] - sph * ka[1] - kb[0]).abs()).max((sph * ka[0] + cph * ka[1] - kb[1]).abs());
            nrays += 1;
        }
    }
    let note = "40 seeded random rotationally symmetric systems (1–3 elements, radii ±25–120 mm, conics −1.5 to 0.5, indices 1.45–1.9) with 8 random skew rays each.";
    rep.add("INV-11", g, &format!("Rotational symmetry: {nrays} random skew rays and the same rays rotated about the axis by random angles"), "A rotationally symmetric system commutes with rotations about its axis", "max |Δ| (mm, direction cosines)", 0.0, rot, 1e-10, note);
    rep.add("INV-12", g, "Scale invariance: the same systems and rays with every length scaled by a random factor 0.2–5", "Geometrical optics has no length scale: positions scale with the system", "max |Δ| (mm, after rescaling)", 0.0, scl, 1e-10, "");
}
