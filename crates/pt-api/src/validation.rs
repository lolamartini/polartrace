//! Validation cases for features that live in this crate (optimization).
//! `pt validate` appends them to the pt-core report.
use super::*;
use pt_core::system::{GlobalPose, RowSpec, SurfaceKind};
use pt_core::validation::Report;

fn presc(rows: Vec<RowSpec>, stop: Option<usize>) -> Value {
    serde_json::to_value(Prescription { name: "case".into(), ambient: Material::constant(1.0), rows, stop, thermal: None  }).unwrap()
}

/// Run the optimizer to convergence and return its result.
pub fn optimise(p: Value, wl: f64, source: Value, variables: Value, operands: Value) -> Value {
    let req = json!({"cmd": "optimize", "prescription": p, "wl": wl, "source": source, "variables": variables, "operands": operands, "max_iter": 200});
    optimize::run(&req).expect("optimize")
}

fn paraboloid_psf(dz: f64) -> Value {
    let mirror = RowSpec { conic: -1.0, mirror: true, ..RowSpec::simple(Some(-200.0), -100.0 - dz, Material::constant(1.5), Some(30.0)) };
    let p = presc(vec![mirror, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
    let req = json!({"cmd": "psf_matrix", "prescription": p, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0, "n": 5}, "n": 61, "m": 256, "crop": 4});
    psf::run_psf(&req).expect("psf")
}

pub fn extend(rep: &mut Report) {
    crate::robustness::extend(rep);
    crate::classics::extend(rep);
    crate::pulse::validation(rep);
    crate::pcoh::validation(rep);
    crate::sensor::validation(rep);
    crate::stop::validation(rep);
    crate::tolerance::validation(rep);
    crate::tolcost::validation(rep);
    crate::stock::validation(rep); crate::riival::validation(rep); crate::parval::validation(rep); crate::assist::validation(rep); crate::polsynth::validation(rep); crate::measured::validation(rep); crate::lc::validation(rep); crate::polarimeter::validation(rep); crate::formbire::validation(rep);
    crate::thermal::validation(rep);
    crate::ghostfocus::validation(rep);
    crate::metrics::validation(rep);
    crate::physics::validation(rep);
    crate::opcheck::validation(rep);
    crate::huygens::validation(rep);
    {
        let g = "Polarization PSF (Jones pupil, ARM, Mueller PSF, OTM)";
        let r = paraboloid_psf(0.0);
        let f = |k: &str| r[k].as_f64().unwrap();
        rep.add("PSF-1", g, "Paraboloid (R = −200 mm, f/5) at focus: wavefront error across the pupil", "A paraboloid is stigmatic for an axial point at infinity: zero OPD", "waves PV", 0.0, f("pv_waves"), 1e-8, "61 × 61 pupil grid; OPD to a reference sphere about the chief-ray image point.");
        rep.add("PSF-2", g, "Same: Strehl ratio", "Zero OPD ⇒ Strehl = 1", "", 1.0, f("strehl"), 1e-9, "");
        let (w, k) = (r["otm_size"].as_u64().unwrap() as usize, (r["otm_size"].as_u64().unwrap() as usize - 1) / 2);
        let o = &r["otm"][0];
        let mtf = |u: usize| (o["re"][k * w + k + u].as_f64().unwrap()).hypot(o["im"][k * w + k + u].as_f64().unwrap());
        for (id, u) in [("PSF-3", 15usize), ("PSF-4", 30), ("PSF-5", 45)] {
            let s_ = u as f64 * f("dnu_x") / f("cutoff_x");
            let th = 2.0 / std::f64::consts::PI * (s_.acos() - s_ * (1.0 - s_ * s_).sqrt());
            rep.add(id, g, &format!("Same: MTF (|OTM₀₀|) at ν/ν_c = {s_:.2}"), "Diffraction-limited MTF of a circular pupil, (2/π)(acos s − s√(1−s²)) (Goodman, Introduction to Fourier Optics, §6.3)", "", th, mtf(u), 3e-3, "OTM from the FFT of the Mueller PSF; ν_c = 2·NA/λ with NA from the traced rays. The tolerance covers the 61-sample pupil grid.");
        }
        let ps = r["psf_size"].as_u64().unwrap() as usize;
        let cc = (ps - 1) / 2;
        let mp = |e: usize| r["mpsf"][e][cc * ps + cc].as_f64().unwrap();
        let m00 = mp(0);
        let ideal = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, -1.0];
        let dev = (0..16).map(|e| (mp(e) / m00 - ideal[e]).abs()).fold(0.0, f64::max);
        rep.add("PSF-6", g, "Same: Mueller PSF at the image point, normalized by m₀₀", "Ideal mirror: diag(1, 1, −1, −1) (handedness reversal; Chipman, Lam & Young, Table 6.1)", "max |Δ|", 0.0, dev, 1e-3, "Residual is the small s/p difference of Fresnel reflection at up to 5.7° incidence.");
        rep.add("PSF-7", g, "Same: m₀₀ at the image point", "Fresnel reflectance of an n = 1.5 surface near normal incidence: ((n−1)/(n+1))² = 0.04", "", 0.04, m00, 2e-4, "ARM normalized so an ideal lossless pupil gives m₀₀ = 1.");
        let dz = 0.0275;
        let d = paraboloid_psf(dz);
        // edge ray of a paraboloid of focal length 100 mm at height 10 mm: distance to focus f + h²/(4f)
        let sin_t: f64 = 10.0 / (100.0 + 100.0 / 400.0);
        let pv_th = dz * (1.0 - (1.0 - sin_t * sin_t).sqrt()) / 0.00055;
        let pv = d["pv_waves"].as_f64().unwrap();
        rep.add("PSF-8", g, "Paraboloid defocused by 27.5 µm: peak-to-valley OPD", "Reference sphere displaced by dz along the axis: OPD(θ) = dz·(1 − cos θ), θ_edge from the paraboloid geometry", "waves", pv_th, pv, 2e-4, "Exact to first order in dz; second-order terms are below 1e-7 waves here.");
        let x = std::f64::consts::PI * pv;
        rep.add("PSF-9", g, "Same: Strehl ratio", "Pure defocus W = w·ρ² over a uniform circular pupil: S = [sin(πw)/(πw)]²", "", (x.sin() / x).powi(2), d["strehl"].as_f64().unwrap(), 3e-3, "w = computed PV. Tolerance covers the grid sampling and the ρ⁴ part of 1 − cos θ.");
    }
    {
        let g = "Zernike and Pauli–Zernike pupil fits";
        // the fitter: recover known coefficients from a synthetic pupil
        for (id, kind, nt) in [("ZRN-1", "fringe", 37usize), ("ZRN-2", "standard", 45)] {
            let zs = zernike::basis(kind, nt).unwrap();
            let truth: Vec<f64> = (0..nt).map(|j| (j as f64 * 1.37).sin() * 0.3).collect();
            let (mut a, mut y) = (Vec::new(), Vec::new());
            for jj in 0..41 {
                for ii in 0..41 {
                    let (px, py) = ((ii as f64 - 20.0) / 20.0, (jj as f64 - 20.0) / 20.0);
                    if px * px + py * py <= 1.0 + 1e-12 {
                        let row: Vec<f64> = zs.iter().map(|z| zernike::eval(z, px, py)).collect();
                        y.push(row.iter().zip(&truth).map(|(p, q)| p * q).sum::<f64>());
                        a.push(row);
                    }
                }
            }
            let sol = zernike::lsq(&a, &[y]).unwrap();
            let err = sol[0].iter().zip(&truth).map(|(p, q)| (p - q).abs()).fold(0.0, f64::max);
            rep.add(id, g, &format!("Least-squares fit recovers {nt} known {kind} coefficients (41 × 41 grid)"), "Exact: the synthetic wavefront lies in the span of the basis", "max |Δc|", 0.0, err, 1e-10, "Checks the basis evaluation, ordering and solver, not the optics.");
        }
        let zs = zernike::basis("standard", 11).unwrap();
        rep.add("ZRN-3", g, "Standard (Noll) Z11 at ρ = 0.5", "Noll (1976), Table I: Z11 = √5 (6ρ⁴ − 6ρ² + 1)", "", 5f64.sqrt() * (6.0 / 16.0 - 1.5 + 1.0), zernike::eval(&zs[10], 0.5, 0.0), 1e-14, "");
        rep.add("ZRN-4", g, "Standard (Noll) Z7 at (x, y) = (0.3, 0.4)", "Noll (1976): Z7 = √8 (3ρ³ − 2ρ) sin θ", "", 8f64.sqrt() * (3.0 * 0.125 - 1.0) * 0.8, zernike::eval(&zs[6], 0.3, 0.4), 1e-14, "ρ = 0.5, sin θ = 0.8.");
        // spherical mirror, collimated, image at the paraxial focus
        let mirror = RowSpec { mirror: true, ..RowSpec::simple(Some(-200.0), -100.0, Material::constant(1.5), Some(30.0)) };
        let p = presc(vec![mirror, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
        let f = zernike::run_fit(&json!({"cmd": "pupil_fit", "prescription": p, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": 41})).unwrap();
        let w040 = 10f64.powi(4) / (4.0 * 200f64.powi(3)) / 0.00055;
        rep.add("ZRN-5", g, "Spherical mirror R = −200 mm, 20 mm beam, at paraxial focus: Fringe Z9 (spherical)", "Third-order W₀₄₀ = h⁴/(4|R|³) (Welford, Aberrations of Optical Systems, §8.3); ρ⁴ → Z9/6. OPD < 0 where the ray's path to the reference sphere is shorter than the chief ray's", "waves", -w040 / 6.0, f["wavefront"]["coef"][8].as_f64().unwrap(), 3e-4, "The difference is fifth-order spherical, ~(h/R)² relative.");
        // defocused paraboloid
        let dz = 0.0275;
        let mirror = RowSpec { conic: -1.0, mirror: true, ..RowSpec::simple(Some(-200.0), -100.0 - dz, Material::constant(1.5), Some(30.0)) };
        let p = presc(vec![mirror, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
        let f = zernike::run_fit(&json!({"cmd": "pupil_fit", "prescription": p, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": 41})).unwrap();
        let (u, lam) = (0.1f64, 0.00055);
        let k = 100.0 / (100.0 + dz);
        let (w020, w040) = (-k * dz * u * u / 2.0 / lam, k * dz * u.powi(4) / 8.0 / lam);
        rep.add("ZRN-6", g, "Paraboloid f = 100 mm defocused by 27.5 µm: Fringe Z4 (defocus)", "Wavefront of radius f about the focus vs a reference sphere of radius f + dz about the image point: OPD = |Q − I| − (f + dz) ≈ −dz·f/(f + dz)·(1 − cos θ); sin θ = u/(1 + u²/4), u = h/f; Z4 = (W₀₂₀ + W₀₄₀)/2", "waves", (w020 + w040) / 2.0, f["wavefront"]["coef"][3].as_f64().unwrap(), 1e-5, "Terms in u⁶ and dz²/f are ~1e-7 waves here.");
        // 45° fold on an uncoated n = 1.5 surface: Pauli terms
        let fold = RowSpec { mirror: true, tilt: [45.0, 0.0, 0.0], follow: pt_core::system::Follow::Fold, ..RowSpec::simple(None, -20.0, Material::constant(1.5), Some(30.0)) };
        let p = presc(vec![fold, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
        let f = zernike::run_fit(&json!({"cmd": "pupil_fit", "prescription": p, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 5.0}, "n": 11, "terms": 4})).unwrap();
        let pz = |k: usize| c(f["pauli"][k]["re"][0].as_f64().unwrap(), f["pauli"][k]["im"][0].as_f64().unwrap());
        let (a, b) = ((pz(0) + pz(1)).norm_sqr(), (pz(0) - pz(1)).norm_sqr());
        let (ci, st) = (0.5f64.sqrt(), 0.5f64.sqrt() / 1.5);
        let ct = (1.0 - st * st).sqrt();
        let rs = ((ci - 1.5 * ct) / (ci + 1.5 * ct)).powi(2);
        let rp = ((1.5 * ci - ct) / (1.5 * ci + ct)).powi(2);
        rep.add("PAU-1", g, "45° reflection from n = 1.5: |c₀ + c₁|² from the Pauli–Zernike piston terms", "Fresnel R_s at 45° (x is s-polarized for a tilt about x)", "", rs, a, 1e-12, "J = diag(a, b) ⇒ c₀ = (a + b)/2, c₁ = (a − b)/2.");
        rep.add("PAU-2", g, "Same: |c₀ − c₁|²", "Fresnel R_p at 45°", "", rp, b, 1e-12, "");
        rep.add("PAU-3", g, "Same: |c₂| + |c₃| (±45° and circular terms)", "Zero for a diagonal Jones matrix", "", 0.0, pz(2).norm() + pz(3).norm(), 1e-12, "");
        // 45° fold on a bare metal, by the batch tracer's plaid mode: its three polarization figures
        let metal = Material::Constant { n: 0.13, k: 3.3 };
        let fold = RowSpec { mirror: true, tilt: [45.0, 0.0, 0.0], follow: pt_core::system::Follow::Fold, ..RowSpec::simple(None, -20.0, metal, Some(30.0)) };
        let p = presc(vec![fold, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
        let r = run_cmd(&json!({"cmd": "trace_batch", "prescription": p, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 5.0, "pattern": "grid", "n": 21}, "mode": "plaid", "polarization": true}));
        let (n, ci) = (c(0.13, 3.3), c(0.5f64.sqrt(), 0.0));
        let ct = (c(1.0, 0.0) - c(0.5, 0.0) / (n * n)).sqrt();
        let (rs, rp) = ((ci - n * ct) / (ci + n * ct), (n * ci - ct) / (n * ci + ct));
        let (a, b) = (rs.norm_sqr(), rp.norm_sqr());
        let got = |k: &str| r["polarization"][k].as_f64().unwrap_or(f64::NAN);
        rep.add("PLD-1", g, "45° reflection from bare silver (n = 0.13 + 3.3i), plaid mode with polarization: mean transmission", "Fresnel (R_s + R_p)/2", "", (a + b) / 2.0, got("transmission_mean"), 1e-12, "Totals over every ray of the beam; no ray is kept.");
        rep.add("PLD-2", g, "Same: mean diattenuation", "Fresnel (R_s − R_p)/(R_s + R_p)", "", (a - b) / (a + b), got("diattenuation_mean"), 1e-12, "");
        rep.add("PLD-3", g, "Same: RMS retardance", "180° − |arg(r_p/r_s)| from the Fresnel coefficients (an ideal mirror has r_p/r_s = −1 and no retardance)", "°", 180.0 - (rp / rs).arg().to_degrees().abs(), got("retardance_rms_deg"), 1e-9, "The geometric reversal of the reflection is taken out.");
    }
    {
        let g = "Polarization decomposition (Lu–Chipman, diattenuator–retarder–rotator)";
        use pt_core::polarization::jones_to_mueller;
        let rot = |a: f64| CM2::new(c(a.cos(), 0.0), c(-a.sin(), 0.0), c(a.sin(), 0.0), c(a.cos(), 0.0));
        let diag = |x: C, y: C| CM2::new(x, c(0.0, 0.0), c(0.0, 0.0), y);
        let r = |d: f64| d.to_radians();
        let tt = ((1.0 - 0.3f64) / 1.3).sqrt();
        let jd = rot(r(60.0)) * diag(c(1.0, 0.0), c(tt, 0.0)) * rot(-r(60.0));
        let jlr = rot(r(25.0)) * diag(C::from_polar(1.0, -r(20.0)), C::from_polar(1.0, r(20.0))) * rot(-r(25.0));
        let mj = jones_to_mueller(&(rot(r(15.0)) * jlr * jd));
        let mut m = [[0.0; 4]; 4];
        let dep = [1.0, 0.8, 0.7, 0.6];
        for i in 0..4 {
            for k in 0..4 {
                m[i][k] = 0.7 * dep[i] * mj[(i, k)];
            }
        }
        let v = decompose::run_mueller(&json!({"mueller": m.iter().map(|x| x.to_vec()).collect::<Vec<_>>()})).unwrap();
        let f = |k: &str| v[k].as_f64().unwrap();
        let note = "M = 0.7 · diag(1, 0.8, 0.7, 0.6) · M(rotator 15°) · M(linear retarder 40° at 25°) · M(diattenuator D = 0.3 at 60°), built from Jones matrices.";
        rep.add("DEC-1", g, "Lu–Chipman on a constructed Mueller matrix: diattenuation", "Lu & Chipman, JOSA A 13, 1106 (1996): D = |(m01, m02, m03)|/m00", "", 0.3, f("diattenuation"), 1e-12, note);
        rep.add("DEC-2", g, "Same: diattenuation axis", "Transmission axis of the constructed diattenuator", "deg", 60.0, f("d_orient_deg"), 1e-9, "");
        rep.add("DEC-3", g, "Same: depolarization power", "Δ = 1 − |tr m_Δ|/3 = 1 − (0.8 + 0.7 + 0.6)/3", "", 0.3, f("depolarization_power"), 1e-12, "");
        rep.add("DEC-4", g, "Same: linear retardance of M_R = M_rot · M_LR", "Constructed linear retarder", "deg", 40.0, f("linear_retardance_deg"), 1e-9, "");
        rep.add("DEC-5", g, "Same: fast axis of the linear retarder", "Constructed fast axis (the eigenstate with phase e^{−iδ/2})", "deg", 25.0, f("linear_axis_deg"), 1e-9, "");
        rep.add("DEC-6", g, "Same: rotation (circular retardance / 2)", "Constructed rotator", "deg", 15.0, f("rotation_deg"), 1e-9, "");
        let md: Vec<Vec<f64>> = serde_json::from_value(v["m_d"].clone()).unwrap();
        let mr: Vec<Vec<f64>> = serde_json::from_value(v["m_r"].clone()).unwrap();
        let ml: Vec<Vec<f64>> = serde_json::from_value(v["m_delta"].clone()).unwrap();
        let mut err = 0.0f64;
        for i in 0..4 {
            for k in 0..4 {
                let mut s = 0.0;
                for a in 0..4 {
                    for b in 0..4 {
                        s += ml[i][a] * mr[a][b] * md[b][k];
                    }
                }
                err = err.max((s - m[i][k]).abs());
            }
        }
        rep.add("DEC-7", g, "Same: M_Δ · M_R · M_D reproduces M", "Exact by construction of the decomposition", "max |Δm|", 0.0, err, 1e-12, "");
        // physical cases through the ray tracer
        let src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 5.0});
        let fold = RowSpec { mirror: true, tilt: [45.0, 0.0, 0.0], follow: pt_core::system::Follow::Fold, ..RowSpec::simple(None, -20.0, Material::constant(1.5), Some(30.0)) };
        let p = presc(vec![fold, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
        let d = decompose::run_pupil(&json!({"prescription": p, "wl": 0.55, "source": src, "n": 3})).unwrap();
        let c0 = &d["points"][4];
        let (ci, st) = (0.5f64.sqrt(), 0.5f64.sqrt() / 1.5);
        let ct = (1.0 - st * st).sqrt();
        let rs = ((ci - 1.5 * ct) / (ci + 1.5 * ct)).powi(2);
        let rp = ((1.5 * ci - ct) / (1.5 * ci + ct)).powi(2);
        rep.add("DEC-8", g, "45° reflection from n = 1.5, pupil decomposition: diattenuation", "(R_s − R_p)/(R_s + R_p) from the Fresnel equations", "", (rs - rp) / (rs + rp), c0["diattenuation"].as_f64().unwrap(), 1e-12, "Axis along s (x for a tilt about x).");
        rep.add("DEC-9", g, "Same: diattenuation axis", "s direction = x", "deg", 0.0, c0["d_orient_deg"].as_f64().unwrap(), 1e-9, "");
        rep.add("DEC-10", g, "Same: retardance (handedness flip removed)", "Below Brewster's angle r_s and r_p have equal phase once a normal-incidence mirror is taken as retardance-free (Chipman, Lam & Young, ch. 8)", "deg", 0.0, c0["retardance_deg"].as_f64().unwrap(), 1e-9, "");
        let tir = RowSpec { tilt: [45.0, 0.0, 0.0], follow: pt_core::system::Follow::Fold, ..RowSpec::simple(None, -20.0, Material::constant(1.0), Some(30.0)) };
        let p = serde_json::to_value(Prescription { name: "tir".into(), ambient: Material::constant(1.5), rows: vec![tir, RowSpec::simple(None, 0.0, Material::constant(1.5), None)], stop: None, thermal: None  }).unwrap();
        let s2 = 0.5f64;
        let delta = 2.0 * ((0.5f64.sqrt() * (s2 - 1.0 / 2.25).sqrt()) / s2).atan();
        let raw = decompose::run_pupil(&json!({"prescription": p, "wl": 0.55, "source": src, "n": 3, "undo_flip": false})).unwrap();
        let def = decompose::run_pupil(&json!({"prescription": p, "wl": 0.55, "source": src, "n": 3})).unwrap();
        rep.add("DEC-11", g, "TIR at 45° inside n = 1.5, raw (x′, y′) Jones pupil: retardance", "Born & Wolf §1.5.4: tan(δ/2) = cos θ √(sin²θ − n²)/sin²θ, n = 1/1.5 ⇒ δ = 36.87°", "deg", delta.to_degrees(), raw["points"][4]["retardance_deg"].as_f64().unwrap(), 1e-9, "undo_flip: false.");
        rep.add("DEC-12", g, "Same, handedness flip removed (default)", "180° − δ in the convention where a normal-incidence mirror is retardance-free", "deg", 180.0 - delta.to_degrees(), def["points"][4]["retardance_deg"].as_f64().unwrap(), 1e-9, "");
        rep.add("DEC-13", g, "Same: diattenuation", "TIR is lossless: |r_s| = |r_p| = 1", "", 0.0, def["points"][4]["diattenuation"].as_f64().unwrap(), 1e-12, "");
        // f/1 uncoated paraboloid: depolarization of the integrated Mueller PSF
        let mirror = RowSpec { conic: -1.0, mirror: true, ..RowSpec::simple(Some(-40.0), -20.0, Material::constant(1.5), Some(30.0)) };
        let p = presc(vec![mirror, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
        let src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 10.0});
        let ps = psf::run_psf(&json!({"prescription": p, "wl": 0.55, "source": src, "n": 15, "m": 64, "crop": 31, "decompose": true})).unwrap();
        let pd = decompose::run_pupil(&json!({"prescription": p, "wl": 0.55, "source": src, "n": 15})).unwrap();
        let mut sum = vec![vec![0.0; 4]; 4];
        for q in pd["points"].as_array().unwrap() {
            if let Some(mu) = q.get("mueller") {
                for i in 0..4 {
                    for k in 0..4 {
                        sum[i][k] += mu[i][k].as_f64().unwrap();
                    }
                }
            }
        }
        let refd = decompose::run_mueller(&json!({"mueller": sum})).unwrap();
        rep.add("DEC-14", g, "f/1 uncoated paraboloid: depolarization power of the Mueller PSF integrated over the image", "Parseval: Σ_x MPSF(x) ∝ Σ_p M(p), so it must equal Δ of the summed pupil Mueller matrices (McGuire & Chipman, Appl. Opt. 33, 5080 (1994): depolarization from polarization aberrations)", "",
            refd["depolarization_power"].as_f64().unwrap(), ps["lu_chipman"]["integrated"]["depolarization_power"].as_f64().unwrap(), 1e-5,
            "Each MPSF pixel is non-depolarizing; Δ ≈ 0.0015 appears only on integration. The ±31-pixel window of a 64² FFT misses ~0.3 % of the energy, hence the tolerance.");
    }
    {
        let g = "Poincaré sphere: polarization state of one ray";
        use pt_core::system::Follow;
        let src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 5.0});
        let n = 1.51f64;
        let th = 54.6f64.to_radians();
        let tir = || RowSpec { tilt: [54.6, 0.0, 0.0], follow: Follow::Fold, ..RowSpec::simple(None, -20.0, Material::constant(1.0), Some(30.0)) };
        let p = serde_json::to_value(Prescription { name: "rhomb".into(), ambient: Material::constant(n), rows: vec![tir(), tir(), RowSpec::simple(None, 0.0, Material::constant(n), None)], stop: None, thermal: None  }).unwrap();
        let r = poincare::run(&json!({"prescription": p, "wl": 0.55, "source": src, "states": [[0, 1, 0]], "steps": 8})).unwrap();
        let delta = 2.0 * ((th.cos() * (th.sin().powi(2) - 1.0 / (n * n)).sqrt()) / th.sin().powi(2)).atan();
        rep.add("POI-1", g, "Fresnel rhomb (n = 1.51, two TIRs at 54.6°): retardance per reflection", "Born & Wolf §1.5.4: tan(δ/2) = cos θ √(sin²θ − 1/n²)/sin²θ ⇒ δ ≈ 45°", "deg", delta.to_degrees(), r["surfaces"][0]["axes"]["retardance_deg"].as_f64().unwrap(), 1e-9, "");
        let fin = &r["states"][0]["steps"][2]["stokes"];
        rep.add("POI-2", g, "Same: 45° linear input leaves circular, S₃/S₀", "Two δ retardations with s/p axes: S₃ = sin 2δ (right circular in Born & Wolf's convention)", "", (2.0 * delta).sin(), fin[3].as_f64().unwrap() / fin[0].as_f64().unwrap(), 1e-12, "Stokes in the local right-handed basis x′ = x ⟂ k, y′ = k × x′.");
        let arc_err = r["states"][0]["steps"].as_array().unwrap().iter().filter(|st| !st["arc"].as_array().unwrap().is_empty()).map(|st| {
            let a = st["arc"].as_array().unwrap().last().unwrap();
            (0..3).map(|i| (a[i].as_f64().unwrap() - st["point"][i].as_f64().unwrap()).abs()).fold(0.0, f64::max)
        }).fold(0.0, f64::max);
        rep.add("POI-3", g, "Same: drawn arcs end on the computed states", "J = U·H; U^t·H^t at t = 1 equals J up to a phase", "max |Δs|", 0.0, arc_err, 1e-12, "Internal consistency of the arc construction.");
        let fold = RowSpec { mirror: true, tilt: [45.0, 0.0, 0.0], follow: Follow::Fold, ..RowSpec::simple(None, -20.0, Material::constant(1.5), Some(30.0)) };
        let p = presc(vec![fold, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
        let r = poincare::run(&json!({"prescription": p, "wl": 0.55, "source": src, "states": [[0, 0, 0]]})).unwrap();
        let (ci, st) = (0.5f64.sqrt(), 0.5f64.sqrt() / 1.5);
        let ct = (1.0 - st * st).sqrt();
        let rs = ((ci - 1.5 * ct) / (ci + 1.5 * ct)).powi(2);
        let rp = ((1.5 * ci - ct) / (1.5 * ci + ct)).powi(2);
        let s0 = &r["states"][0]["steps"][0]["stokes"];
        rep.add("POI-4", g, "Unpolarized light reflected at 45° from n = 1.5: S₁/S₀ after the reflection", "Degree of polarization of reflected natural light, (R_s − R_p)/(R_s + R_p), s-polarized (Hecht, Optics §8.6)", "", (rs - rp) / (rs + rp), s0[1].as_f64().unwrap() / s0[0].as_f64().unwrap(), 1e-12, "x′ is the s direction for a tilt about x; S₀ = (R_s + R_p)/2.");
        rep.add("POI-5", g, "Same: S₀ (power reflectance for natural light)", "(R_s + R_p)/2", "", (rs + rp) / 2.0, s0[0].as_f64().unwrap(), 1e-12, "");
        let mirror = RowSpec { mirror: true, ..RowSpec::simple(None, -20.0, Material::constant(1.5), Some(30.0)) };
        let p = presc(vec![mirror, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
        let r = poincare::run(&json!({"prescription": p, "wl": 0.55, "source": src, "states": [[0, 0, 1]]})).unwrap();
        let s0 = &r["states"][0]["steps"][0]["stokes"];
        rep.add("POI-6", g, "Right circular light reflected at normal incidence: S₃/S₀", "Reflection reverses the helicity relative to the propagation direction: right → left circular", "", -1.0, s0[3].as_f64().unwrap() / s0[0].as_f64().unwrap(), 1e-12, "");
    }
    {
        let g = "Birefringent crystals (uniaxial and biaxial media, ray doubling)";
        use pt_core::crystal::{self, Crystal, Side};
        let (no, ne) = (1.6584f64, 1.4864f64);
        let uni = |axis: [f64; 3], mode: &str, n1: f64, n2: f64| Crystal { kind: "uniaxial".into(), indices: vec![Material::constant(n1), Material::constant(n2)], axis, mode: mode.into(), euler: [0.0; 3], ..Default::default() };
        let plate = |cr: Crystal, t: f64| Prescription {
            name: "plate".into(), ambient: Material::constant(1.0), stop: None,
            rows: vec![RowSpec { crystal: Some(cr), ..RowSpec::simple(None, t, Material::constant(no), Some(20.0)) }, RowSpec::simple(None, 10.0, Material::constant(1.0), Some(20.0)), RowSpec::simple(None, 0.0, Material::constant(1.0), None)], thermal: None 
        };
        let s2 = 0.5f64.sqrt();
        let normal = Ray::new(V3::new(0.0, 0.0, -1.0), V3::new(0.0, 0.0, 1.0), 0.5893);
        let pe = plate(uni([0.0, s2, s2], "e", no, ne), 10.0).build().trace(&normal);
        let po = plate(uni([0.0, s2, s2], "o", no, ne), 10.0).build().trace(&normal);
        let th = std::f64::consts::FRAC_PI_4;
        let n_th = 1.0 / (th.cos().powi(2) / (no * no) + th.sin().powi(2) / (ne * ne)).sqrt();
        let rho = (0.5 * n_th * n_th * (1.0 / (ne * ne) - 1.0 / (no * no)) * (2.0 * th).sin()).atan();
        let off = pe.hits[1].r.y;
        let note = "Calcite n_o = 1.6584, n_e = 1.4864 (589.3 nm), optic axis at 45° to the normal in the y–z plane, 10 mm plate, normal incidence.";
        rep.add("BIR-1", g, "Calcite plate, e-ray: walk-off angle from the lateral offset", "tan ρ = ½ n(θ)² (1/n_e² − 1/n_o²) sin 2θ (Born & Wolf §15.3; Yariv & Yeh, Optical Waves in Crystals §4.3)", "deg", rho.to_degrees().abs(), (off.abs() / 10.0).atan().to_degrees(), 1e-9, note);
        rep.add("BIR-2", g, "Same: e-wave phase index from the optical path in the plate", "1/n(θ)² = cos²θ/n_o² + sin²θ/n_e² (index ellipsoid)", "", n_th, pe.hits[1].opl / 10.0, 1e-12, "OPL in a crystal = k·Δr: the phase index times the path projected on k̂.");
        rep.add("BIR-3", g, "Same, o-ray: optical path / thickness", "n_o, no walk-off", "", no, po.hits[1].opl / 10.0, 1e-12, &format!("Lateral offset of the o-ray: {:.1e} mm.", po.hits[1].r.y.abs()));
        rep.add("BIR-4", g, "Same, e-ray: exit direction after the parallel plate", "Tangential k is conserved at both faces ⇒ the e-ray leaves parallel to the input, displaced", "|Δk̂|", 0.0, (pe.hits[1].k_out - normal.k).norm(), 1e-12, "");
        // c-cut calcite, oblique incidence: extraordinary refraction
        let ti = 40f64.to_radians();
        let ob = Ray::new(V3::new(0.0, 0.0, -1.0), V3::new(0.0, ti.sin(), ti.cos()), 0.5893);
        let pc = plate(uni([0.0, 0.0, 1.0], "e", no, ne), 5.0).build().trace(&ob);
        let kx = ti.sin();
        let kz = no * (1.0 - kx * kx / (ne * ne)).sqrt();
        let h0 = &pc.hits[0];
        rep.add("BIR-5", g, "c-cut calcite (axis ∥ normal), 40° incidence: normal component of the e-wave vector", "Index ellipsoid with axis z: (k_x² + k_y²)/n_e² + k_z²/n_o² = 1, k_x = sin θᵢ", "", kz, h0.n_out.re * h0.k_out.z, 1e-12, "");
        let d = pc.hits[1].r - h0.r;
        let ts = (kx * no * no / (kz * ne * ne)).atan();
        rep.add("BIR-6", g, "Same: ray (Poynting) angle inside the crystal", "S ∥ ∇ₖ of the index surface: tan θ_S = (n_o²/n_e²)(k_x/k_z)", "deg", ts.to_degrees(), d.y.atan2(d.z).to_degrees(), 1e-9, "Differs from the wave-vector angle by the walk-off.");
        // energy conservation at general interfaces
        let res = Crystal { kind: "biaxial".into(), indices: vec![Material::constant(1.52), Material::constant(1.61), Material::constant(1.74)], axis: [0.0, 0.0, 1.0], euler: [25.0, 40.0, -15.0], mode: "slow".into(), ..Default::default() }.resolve(&M3::identity(), 0.55).unwrap();
        let eta = V3::new(0.1, -0.2, 1.0).normalize();
        let kin = V3::new(0.45, 0.3, 1.0).normalize();
        let sp = crystal::split(Side::Iso(c(1.0, 0.0)), &kin, None, &eta, Side::Crystal(&res)).unwrap();
        let err_in = crystal::powers(&sp).iter().map(|p| (p.iter().sum::<f64>() - 1.0).abs()).fold(0.0, f64::max);
        let rf = crystal::refract(Side::Iso(c(1.0, 0.0)), &kin, 1.0, None, &eta, Side::Crystal(&res)).unwrap();
        let k2 = rf.k_out * rf.n_out;
        let sp2 = crystal::split(Side::Crystal(&res), &k2, rf.e_out.as_ref(), &eta, Side::Iso(c(1.0, 0.0))).unwrap();
        let err_out = crystal::powers(&sp2).iter().map(|p| (p.iter().sum::<f64>() - 1.0).abs()).fold(0.0, f64::max);
        rep.add("BIR-7", g, "Energy conservation at a tilted interface, air → biaxial (1.52, 1.61, 1.74), oblique, s and p incident", "Σ reflected + transmitted power (normal Poynting components) = 1", "max |ΣR+ΣT−1|", 0.0, err_in, 1e-12, "Crystal axes at Euler angles (25°, 40°, −15°); normal (0.1, −0.2, 1); k̂ ∝ (0.45, 0.3, 1).");
        rep.add("BIR-8", g, "Same, slow mode leaving the crystal back into air", "Σ reflected (two crystal modes) + transmitted = 1", "max |ΣR+ΣT−1|", 0.0, err_out, 1e-12, "");
        // isotropic limit equals the isotropic tracer
        let ti = 30f64.to_radians();
        let ray30 = Ray::new(V3::new(0.0, 0.0, -1.0), V3::new(0.0, ti.sin(), ti.cos()), 0.55);
        let pi = plate(uni([0.3, 0.2, 0.9], "o", 1.5, 1.5), 3.0);
        let mut pg = pi.clone();
        pg.rows[0].crystal = None;
        pg.rows[0].material = Material::constant(1.5);
        let rb = birefringence::run(&json!({"prescription": pi, "wl": 0.55, "ray": {"r": [0.0, 0.0, -1.0], "k": [0.0, ti.sin(), ti.cos()]}})).unwrap();
        let jc = &rb["coherent"]["jones"];
        let b = pg.build().trace(&ray30);
        let hb = b.hits.last().unwrap();
        let (xi, yi) = transverse_basis(&ray30.k);
        let (xo, yo) = transverse_basis(&hb.k_out);
        let e = |a: &V3, v: &V3| cdot(&cv(a), &(hb.prt_cum * cv(v))) * hb.flux_factor_cum.sqrt();
        let jb = [e(&xo, &xi), e(&xo, &yi), e(&yo, &xi), e(&yo, &yi)];
        let mut dj = 0.0f64;
        for (k, z) in jb.iter().enumerate() {
            let zc = c(jc[k / 2][k % 2][0].as_f64().unwrap(), jc[k / 2][k % 2][1].as_f64().unwrap());
            dj = dj.max((zc - z).norm());
        }
        rep.add("BIR-9", g, "Isotropic limit (n_o = n_e = 1.5), 30° through a plate: recombined o + e Jones matrix vs the isotropic tracer", "Must reduce to the Fresnel equations (the two degenerate modes together carry every polarization)", "max |ΔJ|", 0.0, dj, 1e-12, "A single degenerate mode alone transmits only its own polarization, as a sequential mode choice should.");
        // quartz zero-order quarter-wave plate by ray doubling
        let wl = 0.6328;
        let qo = Material::named("QUARTZ-O").index(wl).re;
        let qe = Material::named("QUARTZ-E").index(wl).re;
        let tq = wl / 1000.0 / (4.0 * (qe - qo));
        let qp = Prescription {
            name: "qwp".into(), ambient: Material::constant(1.0), stop: None,
            rows: vec![
                RowSpec { crystal: Some(Crystal { kind: "uniaxial".into(), indices: vec![Material::named("QUARTZ-O"), Material::named("QUARTZ-E")], axis: [s2, s2, 0.0], euler: [0.0; 3], mode: "o".into(), ..Default::default() }), ..RowSpec::simple(None, tq, Material::named("QUARTZ-O"), Some(10.0)) },
                RowSpec::simple(None, 5.0, Material::constant(1.0), Some(10.0)),
                RowSpec::simple(None, 0.0, Material::constant(1.0), None),
            ], thermal: None 
        };
        let r = birefringence::run(&json!({"prescription": qp, "wl": wl, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 2.0}})).unwrap();
        let dcm = &r["coherent"]["decomposition"];
        rep.add("BIR-10", g, "Zero-order quartz quarter-wave plate (t = λ/4Δn, 632.8 nm, axis at 45°): retardance of the recombined o + e branches", "2π(n_e − n_o)t/λ = 90° (quartz indices: Ghosh 1999)", "deg", 90.0, dcm["retardance_deg"].as_f64().unwrap(), 1e-6, &format!("t = {:.2} µm. The o and e Fresnel transmissions differ slightly: D = {:.2e}.", tq * 1000.0, dcm["diattenuation"].as_f64().unwrap()));
        rep.add("BIR-11", g, "Same: fast axis", "Quartz is positive (n_e > n_o): the optic axis (45°) is slow, the fast axis is at −45°", "deg", -45.0, dcm["fast_orient_deg"].as_f64().unwrap(), 1e-6, "");
        // biaxial principal indices at normal incidence
        let bx = |mode: &str| Prescription {
            name: "bx".into(), ambient: Material::constant(1.0), stop: None,
            rows: vec![RowSpec { crystal: Some(Crystal { kind: "biaxial".into(), indices: vec![Material::constant(1.5), Material::constant(1.6), Material::constant(1.7)], axis: [0.0, 0.0, 1.0], euler: [0.0; 3], mode: mode.into(), ..Default::default() }), ..RowSpec::simple(None, 2.0, Material::constant(1.5), Some(10.0)) }, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], thermal: None 
        };
        let n_slow = bx("slow").build().trace(&normal).hits[1].opl / 2.0;
        let n_fast = bx("fast").build().trace(&normal).hits[1].opl / 2.0;
        rep.add("BIR-12", g, "Biaxial (n_x, n_y, n_z) = (1.5, 1.6, 1.7), light along z: slow and fast indices", "The eigenmodes are polarized along x and y with indices n_y (slow) and n_x (fast)", "max |Δn|", 0.0, (n_slow - 1.6).abs().max((n_fast - 1.5).abs()), 1e-12, "");
        // calcite displacer by ray doubling
        let cal = Prescription {
            name: "displacer".into(), ambient: Material::constant(1.0), stop: None,
            rows: vec![RowSpec { crystal: Some(Crystal { kind: "uniaxial".into(), indices: vec![Material::named("CALCITE-O"), Material::named("CALCITE-E")], axis: [0.0, s2, s2], euler: [0.0; 3], mode: "o".into(), ..Default::default() }), ..RowSpec::simple(None, 10.0, Material::named("CALCITE-O"), Some(10.0)) },
                RowSpec::simple(None, 5.0, Material::constant(1.0), Some(10.0)), RowSpec::simple(None, 0.0, Material::constant(1.0), None)], thermal: None 
        };
        let r = birefringence::run(&json!({"prescription": cal, "wl": wl, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 2.0}})).unwrap();
        let (co, ce) = (Material::named("CALCITE-O").index(wl).re, Material::named("CALCITE-E").index(wl).re);
        let nt = 1.0 / (0.5 / (co * co) + 0.5 / (ce * ce)).sqrt();
        let rh = (0.5 * nt * nt * (1.0 / (ce * ce) - 1.0 / (co * co))).atan();
        rep.add("BIR-13", g, "Calcite beam displacer (10 mm, axis at 45°, 632.8 nm): o/e separation from ray doubling", "t·tan ρ with ρ from Born & Wolf, Ghosh indices", "mm", 10.0 * rh.abs().tan(), r["coherent"]["separation_mm"].as_f64().unwrap(), 1e-9, "The branches leave parallel but displaced (≈ 1.1 mm): the recombined Jones matrix is reported with this separation.");
    }
    {
        let g = "Crystal faces: TIR, reflection, coatings; optical activity";
        use pt_core::crystal::{self, Crystal, Side, Stack};
        let wl = 0.6328;
        let calc = |axis: [f64; 3], mode: &str| Crystal { indices: vec![Material::named("CALCITE-O"), Material::named("CALCITE-E")], axis, mode: mode.into(), frame: "global".into(), ..Default::default() };
        let row = |t: f64, m: Material, sd: f64| RowSpec::simple(None, t, m, Some(sd));
        let cm = || Material::named("CALCITE-O");
        let pres = |rows: Vec<RowSpec>, amb: f64| serde_json::to_value(Prescription { name: "p".into(), ambient: Material::constant(amb), rows, stop: None, thermal: None  }).unwrap();
        let src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 1.0});
        // Glan-Taylor polarizer
        let tilt = |r: RowSpec, a: f64| RowSpec { tilt: [a, 0.0, 0.0], ..r };
        let gt = pres(vec![
            RowSpec { crystal: Some(calc([0.0, 1.0, 0.0], "e")), ..row(8.0, cm(), 6.0) },
            tilt(row(0.02, Material::constant(1.0), 9.0), 38.5),
            RowSpec { crystal: Some(calc([0.0, 1.0, 0.0], "e")), ..tilt(row(8.0, cm(), 9.0), 38.5) },
            row(10.0, Material::constant(1.0), 6.0), RowSpec::simple(None, 0.0, Material::constant(1.0), None)], 1.0);
        let r = birefringence::run(&json!({"prescription": gt, "wl": wl, "source": src})).unwrap();
        let dc = &r["coherent"]["decomposition"];
        let note = "Calcite (Ghosh), optic axis ∥ y (in the entrance face and the plane of incidence), hypotenuse at 38.5°, 20 µm air gap, 632.8 nm. Critical angles: o 37.1°, e 42.3°.";
        rep.add("CRF-1", g, "Glan-Taylor prism: diattenuation of everything that reaches the detector", "Only the e-ray crosses the gap; the o-ray is totally internally reflected ⇒ a perfect polarizer, D = 1", "", 1.0, dc["diattenuation"].as_f64().unwrap(), 1e-9, note);
        rep.add("CRF-2", g, "Same: transmission axis", "Along the optic axis (y): the e-ray is p-polarized at the gap (Glan-Taylor)", "deg", 90.0, dc["d_orient_deg"].as_f64().unwrap().abs(), 1e-6, "");
        let res_o = calc([0.0, 1.0, 0.0], "o").resolve(&M3::identity(), wl).unwrap();
        let res_e = calc([0.0, 1.0, 0.0], "e").resolve(&M3::identity(), wl).unwrap();
        let z = V3::z();
        let a = 38.5f64.to_radians();
        let eta = V3::new(0.0, -a.sin(), a.cos());
        let eta = if eta.dot(&z) < 0.0 { -eta } else { eta };
        let tot = |res: &pt_core::crystal::Resolved| {
            let rf = crystal::refract(Side::Iso(c(1.0, 0.0)), &z, 1.0, None, &z, Side::Crystal(res)).unwrap();
            let sp = crystal::split(Side::Crystal(res), &(rf.k_out * rf.n_out), rf.e_out.as_ref(), &eta, Side::Iso(c(1.0, 0.0))).unwrap();
            crystal::powers(&sp)[0]
        };
        let po = tot(&res_o);
        rep.add("CRF-3", g, "Same: o-ray at the gap, reflected power (both reflected modes)", "Total internal reflection is lossless: ΣR = 1, ΣT = 0", "", 1.0, po[0] + po[1], 1e-12, &format!("Transmitted: {:.1e}.", po[2] + po[3]));
        let pe = tot(&res_e);
        rep.add("CRF-4", g, "Same: e-ray at the gap, energy balance", "ΣR + ΣT = 1 (the reflected e-wave has a different index: not a simple Fresnel case)", "|ΣR+ΣT−1|", 0.0, (pe.iter().sum::<f64>() - 1.0).abs(), 1e-12, &format!("e-ray transmittance at the gap: {:.4}.", pe[2] + pe[3]));
        // Wollaston prism
        let wol = pres(vec![
            RowSpec { crystal: Some(calc([0.0, 1.0, 0.0], "o")), ..row(5.0, cm(), 8.0) },
            RowSpec { crystal: Some(calc([1.0, 0.0, 0.0], "e")), ..tilt(row(5.0, cm(), 12.0), 20.0) },
            row(30.0, Material::constant(1.0), 12.0), RowSpec::simple(None, 0.0, Material::constant(1.0), None)], 1.0);
        let r = birefringence::run(&json!({"prescription": wol, "wl": wl, "source": src})).unwrap();
        let ks: Vec<V3> = r["branches"].as_array().unwrap().iter().filter(|b| b["transmission"].as_f64().unwrap_or(0.0) > 1e-6).map(|b| {
            let v: [f64; 3] = serde_json::from_value(b["k_out"].clone()).unwrap();
            V3::new(v[0], v[1], v[2])
        }).collect();
        let got = ks[0].dot(&ks[1]).clamp(-1.0, 1.0).acos().to_degrees();
        let (no, ne) = (Material::named("CALCITE-O").index(wl).re, Material::named("CALCITE-E").index(wl).re);
        let th = 20f64.to_radians();
        let out = |n1: f64, n2: f64| { let t2 = (n1 * th.sin() / n2).asin(); (n2 * (th - t2).sin()).asin().abs() };
        let want = (out(no, ne) + out(ne, no)).to_degrees();
        rep.add("CRF-5", g, "Wollaston prism (calcite, 20° wedges, crossed axes): angle between the two output beams", "Exact Snell law with the principal indices (k ⟂ both optic axes ⇒ no walk-off): x: n_o → n_e, y: n_e → n_o, then into air", "deg", want, got, 1e-9, "Two 5 mm calcite wedges, axes y then x, cemented at 20° about x, 632.8 nm. The common estimate 2 arcsin((n_o − n_e) tan θ) gives 7.128°; the exact value differs at the 0.05 % level.");
        // mirror inside a degenerate crystal vs the isotropic tracer
        let iso_c = |mode: &str| Crystal { indices: vec![Material::constant(1.5), Material::constant(1.5)], axis: [0.3, 0.2, 0.9], mode: mode.into(), ..Default::default() };
        let al = Material::Constant { n: 0.96, k: 6.7 };
        let mir = |cry: bool| -> Prescription {
            let first = if cry { RowSpec { crystal: Some(iso_c("o")), ..row(5.0, Material::constant(1.5), 10.0) } } else { row(5.0, Material::constant(1.5), 10.0) };
            Prescription { name: "m".into(), ambient: Material::constant(1.0), stop: None, rows: vec![first, RowSpec { mirror: true, ..row(-5.0, al.clone(), 10.0) }, row(-10.0, Material::constant(1.0), 10.0), RowSpec::simple(None, 0.0, Material::constant(1.0), None)], thermal: None }
        };
        let compare = |pc: Prescription, pi: Prescription, ray: (V3, V3)| -> f64 {
            let rb = birefringence::run(&json!({"prescription": pc, "wl": 0.55, "ray": {"r": [ray.0.x, ray.0.y, ray.0.z], "k": [ray.1.x, ray.1.y, ray.1.z]}})).unwrap();
            let jc = &rb["coherent"]["jones"];
            let b = pi.build().trace(&Ray::new(ray.0, ray.1, 0.55));
            let hb = b.hits.last().unwrap();
            let (xi, yi) = transverse_basis(&ray.1.normalize());
            let (xo, yo) = transverse_basis(&hb.k_out);
            let e = |a: &V3, v: &V3| cdot(&cv(a), &(hb.prt_cum * cv(v))) * hb.flux_factor_cum.sqrt();
            let jb = [e(&xo, &xi), e(&xo, &yi), e(&yo, &xi), e(&yo, &yi)];
            let mut dj = 0.0f64;
            for (k, zz) in jb.iter().enumerate() {
                let zc = c(jc[k / 2][k % 2][0].as_f64().unwrap(), jc[k / 2][k % 2][1].as_f64().unwrap());
                dj = dj.max((zc - zz).norm());
            }
            dj
        };
        let t30 = 30f64.to_radians();
        let ray = (V3::new(0.0, -1.0, -1.0), V3::new(0.0, t30.sin(), t30.cos()));
        rep.add("CRF-6", g, "Aluminum-backed mirror inside a degenerate crystal (n_o = n_e = 1.5), 30° in air: recombined Jones matrix vs the isotropic tracer", "Must reduce to the Macleod/Fresnel reflection of the isotropic path", "max |ΔJ|", 0.0, compare(mir(true), mir(false), ray), 1e-12, "Entrance face → mirror (n = 0.96 + 6.7i behind) → back out; four o/e branches recombined.");
        let ar = Coating::new("AR").layer(pt_core::thinfilm::coating::Medium::Iso(Material::named("MGF2")), pt_core::thinfilm::coating::Thickness::Qwot { at_um: 0.55 });
        let coated = |cry: bool| -> Prescription {
            let mut first = if cry { RowSpec { crystal: Some(iso_c("e")), ..row(5.0, Material::constant(1.5), 10.0) } } else { row(5.0, Material::constant(1.5), 10.0) };
            first.coating = ar.clone();
            Prescription { name: "c".into(), ambient: Material::constant(1.0), stop: None, rows: vec![first, RowSpec { coating: ar.clone(), ..row(10.0, Material::constant(1.0), 10.0) }, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], thermal: None }
        };
        rep.add("CRF-7", g, "Quarter-wave MgF₂ AR coating on both faces of a degenerate crystal plate, 30°: recombined Jones vs the isotropic coated tracer", "The 4 × 4 stack transfer matrix must reproduce the characteristic-matrix (Macleod) result", "max |ΔJ|", 0.0, compare(coated(true), coated(false), (V3::new(0.0, 0.0, -1.0), V3::new(0.0, t30.sin(), t30.cos()))), 1e-12, "");
        let res = Crystal { kind: "biaxial".into(), indices: vec![Material::constant(1.52), Material::constant(1.61), Material::constant(1.74)], euler: [25.0, 40.0, -15.0], mode: "slow".into(), ..Default::default() }.resolve(&M3::identity(), 0.55).unwrap();
        let layers = vec![(CM3::identity() * c(1.38f64.powi(2), 0.0), 99.6), (CM3::identity() * c(2.1f64.powi(2), 0.0), 131.0)];
        let sp = crystal::split_stack(Side::Iso(c(1.0, 0.0)), &V3::new(0.45, 0.3, 1.0).normalize(), None, &V3::new(0.1, -0.2, 1.0).normalize(), Side::Crystal(&res), &Stack { layers: &layers, wl_um: 0.55 }).unwrap();
        let err = crystal::powers(&sp).iter().map(|p| (p.iter().sum::<f64>() - 1.0).abs()).fold(0.0, f64::max);
        rep.add("CRF-8", g, "Two-layer lossless coating on a tilted biaxial crystal face, oblique, s and p: energy balance", "ΣR + ΣT = 1 through the stack", "max |ΣR+ΣT−1|", 0.0, err, 1e-12, "");
        // optical activity
        let quartz = |rot: f64| Crystal { indices: vec![Material::named("QUARTZ-O"), Material::named("QUARTZ-E")], axis: [0.0, 0.0, 1.0], mode: "slow".into(), rotation_deg_per_mm: rot, rotation_wl_um: 0.5893, ..Default::default() };
        let plate = pres(vec![RowSpec { crystal: Some(quartz(21.72)), ..row(1.0, Material::named("QUARTZ-O"), 8.0) }, row(10.0, Material::constant(1.0), 8.0), RowSpec::simple(None, 0.0, Material::constant(1.0), None)], 1.0);
        let r = birefringence::run(&json!({"prescription": plate, "wl": 0.5893, "source": src})).unwrap();
        let dc = &r["coherent"]["decomposition"];
        rep.add("ACT-1", g, "1 mm right-handed quartz along the optic axis, 589.3 nm: rotation of the plane of polarization", "ρ = 21.72°/mm (dextrorotatory: clockwise seen facing the source, ψ decreasing)", "deg", -21.72, dc["rotation_deg"].as_f64().unwrap(), 1e-6, "Gyration ε + i g [k̂]×, g = ρ n λ/π.");
        rep.add("ACT-2", g, "Same: linear retardance", "Along the optic axis the eigenmodes are circular: no linear retardance", "deg", 0.0, dc["linear_retardance_deg"].as_f64().unwrap(), 1e-5, "");
        let rt = |rot: f64| pres(vec![RowSpec { crystal: Some(quartz(rot)), ..row(1.0, Material::named("QUARTZ-O"), 8.0) }, RowSpec { mirror: true, ..row(-1.0, Material::constant(1.0), 8.0) }, row(-10.0, Material::constant(1.0), 8.0), RowSpec::simple(None, 0.0, Material::constant(1.0), None)], 1.0);
        let rot_of = |rot: f64| -> f64 {
            let r = birefringence::run(&json!({"prescription": rt(rot), "wl": 0.5893, "source": src})).unwrap();
            let jv = &r["coherent"]["jones"];
            let f = |k: usize| c(jv[k / 2][k % 2][0].as_f64().unwrap(), jv[k / 2][k % 2][1].as_f64().unwrap());
            // remove the reflection's handedness flip, then decompose
            let j = CM2::new(f(0), f(1), -f(2), -f(3));
            let mu = pt_core::polarization::jones_to_mueller(&j);
            let mut m = [[0.0; 4]; 4];
            for (a, rw) in m.iter_mut().enumerate() {
                for (b, x) in rw.iter_mut().enumerate() {
                    *x = mu[(a, b)];
                }
            }
            decompose::lu_chipman(&m).unwrap().rotation.to_degrees()
        };
        let net = rot_of(21.72);
        rep.add("ACT-3", g, "Same plate, back-surface reflection and return: net rotation (reflection flip removed)", "Optical activity is reciprocal: the rotation reverses on the way back and cancels (Faraday rotation would give 2ρt = 43.44°)", "deg", 0.0, net, 1e-6, &format!("Without activity: {:.1e}°. The circular modes' slightly different Fresnel coefficients (Δn ≈ ρλ/π ≈ 7e-5) leave a ~5e-5 relative change in the Jones matrix, not a rotation.", rot_of(0.0)));
        // non-sequential polarization ray splitting
        let g = "Non-sequential polarization ray splitting";
        let ray0 = json!({"r": [0.0, 0.0, -1.0], "k": [0.0, 0.0, 1.0]});
        let plate = pres(vec![row(5.0, Material::constant(1.5), 10.0), row(10.0, Material::constant(1.0), 10.0), RowSpec::simple(None, 0.0, Material::constant(1.0), None)], 1.0);
        let sp = split::run(&json!({"prescription": plate, "wl": 0.55, "ray": ray0, "threshold": 1e-14, "max_hits": 200})).unwrap();
        let rr: f64 = 0.04;
        rep.add("SPL-1", g, "Uncoated n = 1.5 plate at normal incidence, every reflection followed: power reaching the detector", "Incoherent sum of the multiple-beam series: (1−R)/(1+R), R = 0.04", "", (1.0 - rr) / (1.0 + rr), sp["totals"]["detected"].as_f64().unwrap(), 1e-10, &format!("{} branches.", sp["rays"][0]["branches"].as_array().unwrap().len()));
        rep.add("SPL-2", g, "Same: power leaving back towards the source", "2R/(1+R)", "", 2.0 * rr / (1.0 + rr), sp["totals"]["escaped"].as_f64().unwrap(), 1e-10, "");
        let side = RowSpec { nonsequential: true, global: Some(GlobalPose { origin: [0.0, 6.0, 4.0], tilt: [-90.0, 0.0, 0.0] }), aperture: Some(Aperture::Rectangular { half_x: 6.0, half_y: 5.0 }), front_medium_of: Some(0), ..RowSpec::simple(None, 0.0, Material::constant(1.0), None) };
        let mut gts: Prescription = serde_json::from_value(gt.clone()).unwrap();
        gts.rows.insert(4, side);
        let sp = split::run(&json!({"prescription": gts, "wl": wl, "ray": ray0, "threshold": 1e-9})).unwrap();
        let t = &sp["totals"];
        let sum = t["detected"].as_f64().unwrap() + t["escaped"].as_f64().unwrap() + t["dropped"].as_f64().unwrap();
        let note = "Glan-Taylor above with a non-sequential side face (calcite inside, air outside) at y = 6 mm; unpolarized input, branches below 1e-9 counted as dropped.";
        rep.add("SPL-3", g, "Glan-Taylor with side face: energy balance detected + escaped + dropped", "Lossless dielectrics: Σ = 1", "|Σ−1|", 0.0, (sum - 1.0).abs(), 1e-9, note);
        let br = sp["rays"][0]["branches"].as_array().unwrap();
        let find = |p: &str| br.iter().find(|b| b["path"] == p).unwrap_or_else(|| panic!("no branch {p}"));
        let rb = birefringence::run(&json!({"prescription": gt, "wl": wl, "ray": ray0})).unwrap();
        let seq = rb["coherent"]["transmission"].as_f64().unwrap();
        rep.add("SPL-4", g, "Same: power of the direct e-ray path entrance → gap → exit → detector", "Equals the sequential ray-doubling transmission of the prism", "", seq, find("1T:e 2T 3T:e 4T detector")["power"].as_f64().unwrap(), 1e-10, "");
        let ob = find("1T:o 2TIR:o 5T out");
        rep.add("SPL-5", g, "Same: the rejected o-ray, totally reflected at the gap and leaving through the side face — polarization azimuth", "o-ray is polarized ⟂ to the optic axis (y): ψ = 0", "deg", 0.0, ob["psi_deg"].as_f64().unwrap(), 1e-6, &format!("Power {:.4}, DOP {:.6}.", ob["power"].as_f64().unwrap(), ob["dop"].as_f64().unwrap()));
        let sp = split::run(&json!({"prescription": wol, "wl": wl, "ray": ray0, "threshold": 1e-6})).unwrap();
        let det: Vec<&Value> = sp["rays"][0]["branches"].as_array().unwrap().iter().filter(|b| b["detected"].as_bool().unwrap()).collect();
        let nst = |b: &Value| { let s: Vec<f64> = (0..4).map(|i| b["stokes"][i].as_f64().unwrap()).collect(); [s[1] / s[0], s[2] / s[0], s[3] / s[0]] };
        let (a, b) = (nst(det[0]), nst(det[1]));
        rep.add("SPL-6", g, "Wollaston prism, unpolarized input: normalized Stokes vectors of the two strongest detected beams", "Orthogonal polarizations: ŝ₁·ŝ₂ = −1", "", -1.0, a[0] * b[0] + a[1] * b[1] + a[2] * b[2], 1e-9, &format!("Powers {:.4} and {:.4}; {} detected branches in all.", det[0]["power"].as_f64().unwrap(), det[1]["power"].as_f64().unwrap(), det.len()));
    }

    {
        let g = "Depolarizing surfaces (spectral decomposition)";
        use pt_core::depol;
        use pt_core::polarization::jones_to_mueller;
        // a physical, depolarizing Mueller matrix: Σ of six pure Mueller matrices of fixed "random" Jones matrices
        let mut seed: u64 = 7;
        let mut rnd = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((seed >> 11) as f64 / (1u64 << 53) as f64) - 0.5
        };
        let mut md = pol::Mueller::zeros();
        for _ in 0..6 {
            let j = CM2::new(c(rnd(), rnd()), c(rnd(), rnd()), c(rnd(), rnd()), c(rnd(), rnd()));
            md += jones_to_mueller(&j);
        }
        md /= md[(0, 0)];
        let mda: [[f64; 4]; 4] = std::array::from_fn(|i| std::array::from_fn(|k| md[(i, k)]));
        let h = depol::coherency(&md);
        let hp = depol::coherency_pauli(&md);
        let dmax = |a: &depol::CM4, b: &depol::CM4| (0..16).fold(0.0f64, |m, e| m.max((a[(e / 4, e % 4)] - b[(e / 4, e % 4)]).norm()));
        let note = "M = Σ of six pure Mueller matrices of fixed pseudo-random Jones matrices, normalized to m₀₀ = 1.";
        rep.add("DEP-1", g, "Coherency matrix: Pauli formula H = ½ Σ m_kl σ_k ⊗ σ_l* vs the index reshuffle of A⁻¹MA", "Martinez (2026) Eq. 4; Cloude, Optik 75, 26 (1986). σ₃ = [[0, i], [−i, 0]] in this engine's Stokes convention (S₃ > 0 for (1, −i)/√2)", "max |ΔH|", 0.0, dmax(&h, &hp), 1e-14, note);
        let herm = dmax(&h, &h.adjoint());
        rep.add("DEP-2", g, "H Hermitian with tr H = 2 m₀₀", "Martinez Eq. 4 normalization", "max(|H − H†|, |tr H − 2m₀₀|)", 0.0, herm.max((h.trace().re - 2.0).abs()), 1e-14, "");
        let dec = depol::decompose(&md);
        let mut resid = 0.0f64;
        for (l, v) in dec.eigenvalues.iter().zip(dec.eigenvectors.iter()) {
            let r = h * v - v * c(*l, 0.0);
            resid = resid.max(r.iter().map(|z| z.norm()).fold(0.0, f64::max));
        }
        rep.add("DEP-3", g, "Jacobi eigen-decomposition of H: residual max |H c − λ c|", "Exact eigenpairs (cyclic complex Jacobi, identical in the JavaScript port)", "", 0.0, resid, 1e-13, &format!("Eigenvalues {:.4}, {:.4}, {:.4}, {:.4}: all ≥ 0, so M is physical (Cloude's criterion).", dec.eigenvalues[0], dec.eigenvalues[1], dec.eigenvalues[2], dec.eigenvalues[3]));
        let rec = (dec.reconstructed - md).iter().fold(0.0f64, |m, x| m.max(x.abs()));
        rep.add("DEP-4", g, "Σᵢ M(Jᵢ), Jᵢ = √λᵢ unvec(cᵢ), reconstructs M", "Martinez Eq. 5", "max |ΔM|", 0.0, rec, 1e-13, &format!("{} components.", dec.components.len()));
        // single ray: two tilted pure surfaces, the depolarizer, then more surfaces
        let pres = |rows: Vec<RowSpec>| serde_json::to_value(Prescription { name: "d".into(), ambient: Material::constant(1.0), rows, stop: None, thermal: None  }).unwrap();
        let row = |r: Option<f64>, t: f64, n: f64, sd: f64| RowSpec::simple(r, t, Material::constant(n), Some(sd));
        let dz = |m: [[f64; 4]; 4], combine: &str, frame: &str| Some(depol::Depolarizer { mueller: m, combine: combine.into(), frame: frame.into(), correlation: None });
        let iso = |a: f64, b: f64| [[1.0, 0.0, 0.0, 0.0], [0.0, a, 0.0, 0.0], [0.0, 0.0, a, 0.0], [0.0, 0.0, 0.0, b]];
        let sys1 = pres(vec![
            RowSpec { tilt: [4.0, -3.0, 0.0], ..row(Some(45.0), 4.0, 1.62, 12.0) },
            RowSpec { tilt: [-2.0, 5.0, 1.0], ..row(Some(-70.0), 6.0, 1.0, 12.0) },
            RowSpec { tilt: [6.0, 2.0, 0.0], depolarizer: dz(mda, "after", "sp"), ..row(Some(-90.0), 3.0, 1.75, 12.0) },
            RowSpec { tilt: [-3.0, 0.0, 4.0], ..row(Some(55.0), 5.0, 1.0, 12.0) },
            RowSpec { tilt: [0.0, -4.0, 0.0], ..row(None, 20.0, 1.0, 12.0) },
            RowSpec::simple(None, 0.0, Material::constant(1.0), None)]);
        let ray = json!({"r": [1.0, -1.5, -5.0], "k": [0.04, 0.06, 1.0]});
        let d1 = depolarize::run(&json!({"prescription": sys1, "wl": 0.55, "ray": ray, "polarization": {"stokes": [1.0, 0.3, -0.5, 0.6]}})).unwrap();
        let f = |v: &Value| v.as_f64().unwrap();
        let note = "Five tilted, decentered-by-tilt refracting surfaces (n = 1.62, 1.75), skew ray; the depolarizer above sits on the third surface after its Fresnel response, in the local (s′, p′) frame.";
        rep.add("DEP-5", g, "One ray through a depolarizing surface: Σ M(J_tot,i) vs Mueller calculus M_A M_d M_B", "Martinez §4 (exact for a single ray path)", "max |ΔM| / max |M|", 0.0, f(&d1["max_difference"]), 1e-12, note);
        rep.add("DEP-6", g, "Same: 9 × 9 Z = Σ P ⊗ P* applied to vec Φ_in vs Σ P Φ_in P†", "Martinez Eq. 8; Zhang et al., Opt. Express 25, 26973 (2017)", "max |Δ|", 0.0, f(&d1["z_error"]), 1e-13, "");
        rep.add("DEP-7", g, "Same: the output coherency matrix is transverse", "Φ_out k̂′ = 0", "|Φk̂′| / tr Φ", 0.0, f(&d1["transversality"]), 1e-13, "");
        let so: Vec<f64> = (0..4).map(|i| f(&d1["stokes_out"][i])).collect();
        let sp: Vec<f64> = (0..4).map(|i| f(&d1["stokes_from_phi"][i])).collect();
        let ds = (0..4).fold(0.0f64, |m, i| m.max((so[i] - sp[i]).abs()));
        rep.add("DEP-8", g, "Same: Stokes vector projected from Φ_out vs M_tot S_in", "Steps 4 and 5 must agree", "max |ΔS|", 0.0, ds, 1e-13, &format!("Input S = (1, 0.3, −0.5, 0.6), DOP {:.4} → {:.4}.", f(&d1["dop_in"]), f(&d1["dop_out"])));
        // two depolarizers
        let sys2 = pres(vec![
            RowSpec { tilt: [4.0, -3.0, 0.0], depolarizer: dz(mda, "after", "sp"), ..row(Some(45.0), 4.0, 1.62, 12.0) },
            RowSpec { tilt: [-2.0, 5.0, 1.0], ..row(Some(-70.0), 6.0, 1.0, 12.0) },
            RowSpec { depolarizer: dz(iso(0.6, 0.3), "replace", "sp"), ..row(None, 3.0, 1.5, 12.0) },
            row(None, 20.0, 1.0, 12.0),
            RowSpec::simple(None, 0.0, Material::constant(1.0), None)]);
        let d2 = depolarize::run(&json!({"prescription": sys2, "wl": 0.55, "ray": ray})).unwrap();
        rep.add("DEP-9", g, "Two depolarizing surfaces: all component products vs M_A M_d₂ M_AB M_d₁ M_B", "Martinez §3 (up to 4ᴷ component paths)", "max |ΔM| / max |M|", 0.0, f(&d2["max_difference"]), 1e-12, &format!("{} component paths; the second depolarizer replaces its surface's response.", d2["n_components"]));
        // physical sanity: ideal and partial depolarizers at normal incidence
        let win = |m: [[f64; 4]; 4]| pres(vec![RowSpec { depolarizer: dz(m, "after", "sp"), ..row(None, 3.0, 1.5, 10.0) }, row(None, 10.0, 1.0, 10.0), RowSpec::simple(None, 0.0, Material::constant(1.0), None)]);
        let axial = json!({"r": [0.0, 0.0, -1.0], "k": [0.0, 0.0, 1.0]});
        let lin = json!({"jones": [[0.6, 0.0], [0.0, 0.8]]});
        let di = depolarize::run(&json!({"prescription": win(iso(0.0, 0.0)), "wl": 0.55, "ray": axial, "polarization": lin})).unwrap();
        rep.add("DEP-10", g, "Ideal depolarizer diag(1, 0, 0, 0) on an uncoated window, normal incidence, elliptical input: DOP of the output", "Fully depolarized: DOP = 0", "", 0.0, f(&di["dop_out"]), 1e-12, &format!("H = ½ I: four equal eigenvalues ({:.3}), the fully degenerate case of §7; the components are then not unique, the single-ray result is.", di["depolarizers"][0]["eigenvalues"][0].as_f64().unwrap()));
        let dp = depolarize::run(&json!({"prescription": win(iso(0.6, 0.6)), "wl": 0.55, "ray": axial, "polarization": lin})).unwrap();
        rep.add("DEP-11", g, "Partial depolarizer diag(1, 0.6, 0.6, 0.6), same window: DOP of the output", "Fresnel at normal incidence is polarization-independent, so DOP = 0.6", "", 0.6, f(&dp["dop_out"]), 1e-12, &format!("Transmission {:.6} = (1 − R)² with R = 0.04.", f(&dp["stokes_out"][0])));
        let fr = |frame: &str| -> pol::Mueller {
            let s = pres(vec![
                RowSpec { tilt: [4.0, -3.0, 0.0], ..row(Some(45.0), 4.0, 1.62, 12.0) },
                RowSpec { tilt: [6.0, 2.0, 0.0], depolarizer: dz(iso(0.7, 0.4), "after", frame), ..row(Some(-90.0), 3.0, 1.0, 12.0) },
                row(None, 20.0, 1.0, 12.0), RowSpec::simple(None, 0.0, Material::constant(1.0), None)]);
            let d = depolarize::run(&json!({"prescription": s, "wl": 0.55, "ray": ray})).unwrap();
            pol::Mueller::from_fn(|i, k| d["mueller_total"][i][k].as_f64().unwrap())
        };
        let dfr = (fr("sp") - fr("global")).iter().fold(0.0f64, |m, x| m.max(x.abs()));
        rep.add("DEP-12", g, "Rotation-invariant depolarizer diag(1, 0.7, 0.7, 0.4): local (s′, p′) frame vs global transverse frame", "M commutes with rotations about k, so the single-ray result cannot depend on the frame", "max |ΔM|", 0.0, dfr, 1e-13, "");
        let badm = [[1.0, 0.2, 0.0, 0.0], [0.2, 1.0, 0.0, 0.0], [0.0, 0.0, -1.0, 0.1], [0.0, 0.0, 0.1, 0.9]];
        let bd = depol::decompose(&pol::Mueller::from_fn(|i, k| badm[i][k]));
        let hr = depol::coherency(&bd.reconstructed);
        let (wr, _) = depol::hermitian_eig(&hr);
        rep.add("DEP-13", g, "Non-physical matrix (H has a negative eigenvalue): Cloude filtering", "Negative eigenvalues clipped; the components sum to a physical matrix (min eigenvalue of its H ≥ 0)", "max(0, −λ_min)", 0.0, (-wr[3]).max(0.0), 1e-13,
            &format!("Raw eigenvalues {:.3}, {:.3}, {:.3}, {:.3}; filtered = {}; the filtered matrix differs from the input by {:.3} (max entry).", bd.eigenvalues[0], bd.eigenvalues[1], bd.eigenvalues[2], bd.eigenvalues[3], bd.filtered, (bd.reconstructed - pol::Mueller::from_fn(|i, k| badm[i][k])).iter().fold(0.0f64, |m, x| m.max(x.abs()))));
        // Mueller PSF: diffraction-limited paraboloid whose reflection is replaced by a depolarizer in the global frame
        let par = |frame: &str| pres(vec![RowSpec { conic: -1.0, mirror: true, depolarizer: dz(iso(0.7, 0.5), "replace", frame), ..RowSpec::simple(Some(-160.0), -80.0, Material::constant(1.52), Some(40.0)) }, RowSpec::simple(None, 0.0, Material::constant(1.0), Some(5.0))]);
        let psf_c = |frame: &str| -> pol::Mueller {
            let r = psf::run_psf(&json!({"prescription": par(frame), "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 30}, "n": 15, "m": 64, "crop": 4})).unwrap();
            let w = r["psf_size"].as_u64().unwrap() as usize;
            let k = (w / 2) * w + w / 2;
            let m00 = r["mpsf"][0][k].as_f64().unwrap();
            pol::Mueller::from_fn(|i, j| r["mpsf"][i * 4 + j][k].as_f64().unwrap() / m00)
        };
        let target = pol::Mueller::from_fn(|i, k| iso(0.7, 0.5)[i][k]);
        let pg = psf_c("global");
        let psp = psf_c("sp");
        rep.add("DEP-14", g, "Mueller PSF of an f/1.33 paraboloid whose reflection is the depolarizer diag(1, 0.7, 0.7, 0.5) (global frame): normalized MPSF at the image center", "Components shared across the pupil in the global frame and an aberration-free pupil ⇒ MPSF(0)/m₀₀(0) = M_d", "max |ΔM|", 0.0, (pg - target).iter().fold(0.0f64, |m, x| m.max(x.abs())), 1e-9,
            &format!("The same matrix given in each ray's (s, p) frame gives m₁₁ = {:.3} at the center instead of 0.7: the cross-ray (PSF) result depends on the frame in which the ensemble's modes are shared, which the Mueller matrix does not fix (Martinez §5).", psp[(1, 1)]));
    }

    {
        let g = "Partially correlated depolarizers (coherent modes)";
        use pt_core::depol::{Correlation, Depolarizer};
        let iso = |a: f64, b: f64| [[1.0, 0.0, 0.0, 0.0], [0.0, a, 0.0, 0.0], [0.0, 0.0, a, 0.0], [0.0, 0.0, 0.0, b]];
        let mu = 0.6;
        let mean = Some([[[mu, 0.0], [0.0, 0.0]], [[0.0, 0.0], [mu, 0.0]]]);
        let dz = |corr: Option<Correlation>, combine: &str| Some(Depolarizer { mueller: iso(0.7, 0.5), combine: combine.into(), frame: "global".into(), correlation: corr });
        let pres = |rows: Vec<RowSpec>| serde_json::to_value(Prescription { name: "c".into(), ambient: Material::constant(1.0), rows, stop: None, thermal: None  }).unwrap();
        let par = |corr: Option<Correlation>| pres(vec![RowSpec { conic: -1.0, mirror: true, depolarizer: dz(corr, "replace"), ..RowSpec::simple(Some(-160.0), -80.0, Material::constant(1.52), Some(40.0)) }, RowSpec::simple(None, 0.0, Material::constant(1.0), Some(5.0))]);
        let psf_of = |p: Value| psf::run_psf(&json!({"prescription": p, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 30}, "n": 15, "m": 64, "crop": 4})).unwrap();
        let cr = |l: f64, m: Option<[[[f64; 2]; 2]; 2]>| Some(Correlation { length_mm: l, mean_jones: m });
        let shared = psf_of(par(None));
        let far = psf_of(par(cr(1e9, None)));
        let near = psf_of(par(cr(1e-9, None)));
        let mid = psf_of(par(cr(5.0, None)));
        let mnear = psf_of(par(cr(1e-9, mean)));
        let arr = |r: &Value, e: usize| -> Vec<f64> { r["mpsf"][e].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect() };
        let mut d1 = 0.0f64;
        let peak = arr(&shared, 0).iter().cloned().fold(0.0, f64::max);
        for e in 0..16 {
            for (a, b) in arr(&shared, e).iter().zip(arr(&far, e).iter()) {
                d1 = d1.max((a - b).abs() / peak);
            }
        }
        let note = "f/1.33 paraboloid (R = −160 mm, 30 mm beam), the reflection replaced by diag(1, 0.7, 0.7, 0.5) in the global frame; 15 × 15 pupil, 64² FFT. W⁽ᵐⁿ⁾ = vec⟨J⟩vec⟨J⟩† + exp(−d²/2ℓ²)(H − vec⟨J⟩vec⟨J⟩†), expanded in coherent modes (pivoted Cholesky of ρ × eigen-components of H − vec⟨J⟩vec⟨J⟩†).";
        rep.add("COR-1", g, "Correlation length ℓ → ∞, zero mean: Mueller PSF vs the shared-mode model", "W⁽ᵐⁿ⁾ = H for all ray pairs is the shared-mode (fully correlated) case", "max |ΔMPSF| / peak", 0.0, d1, 1e-12, note);
        let n0 = arr(&near, 0);
        let (lo, hi) = (n0.iter().cloned().fold(f64::INFINITY, f64::min), n0.iter().cloned().fold(0.0, f64::max));
        let nv = shared["valid"].as_f64().unwrap();
        rep.add("COR-2", g, "ℓ → 0, zero mean (spatially uncorrelated, zero-mean scatter): m₀₀ of the Mueller PSF across the window", "No ray pair interferes: every pupil sample radiates a flat halo, m₀₀ = m₀₀(M)/N everywhere (N samples)", "", 1.0 / nv, hi, 1e-12, &format!("Flatness (max − min)/max = {:.1e}; {} modes.", (hi - lo) / hi, near["components"]));
        let tot = |r: &Value| r["m00_total"].as_f64().unwrap();
        let de = [&far, &near, &mid, &mnear].iter().fold(0.0f64, |m, r| m.max((tot(r) - tot(&shared)).abs() / tot(&shared)));
        rep.add("COR-3", g, "Energy: m₀₀ of the Mueller PSF summed over the whole FFT field for ℓ = ∞, 5 mm, 0 and with a mean", "Correlation only redistributes light in the image (Parseval); the total is ℓ-independent", "max relative Δ", 0.0, de, 1e-11, &format!("ℓ = 5 mm: center m₀₀ = {:.4} of the shared-mode peak.", arr(&mid, 0).iter().cloned().fold(0.0, f64::max) / peak));
        let w = mnear["psf_size"].as_u64().unwrap() as usize;
        let k = (w / 2) * w + w / 2;
        let mc = pol::Mueller::from_fn(|i, j| mnear["mpsf"][i * 4 + j][k].as_f64().unwrap());
        let md = pol::Mueller::from_fn(|i, j| iso(0.7, 0.5)[i][j]);
        let want = pol::Mueller::identity() * (mu * mu) + (md - pol::Mueller::identity() * (mu * mu)) / nv;
        rep.add("COR-4", g, "ℓ → 0 with a mean ⟨J⟩ = 0.6 I: Mueller PSF at the image center", "Coherent (specular) part focuses: M(⟨J⟩) = 0.36 I₄; the fluctuation adds its flat halo (M_d − 0.36 I₄)/N", "max |ΔM|", 0.0, (mc - want).iter().fold(0.0f64, |m, x| m.max(x.abs())), 1e-12, "Paper §5, table row 2: only the mean Jones matrix propagates coherently.");
        // two rays
        let win = |corr: Option<Correlation>| pres(vec![RowSpec { depolarizer: dz(corr, "after"), ..RowSpec::simple(None, 3.0, Material::constant(1.5), Some(20.0)) }, RowSpec::simple(None, 10.0, Material::constant(1.0), Some(20.0)), RowSpec::simple(None, 0.0, Material::constant(1.0), None)]);
        let d = 5.0f64;
        let l = d / (2.0 * 2f64.ln()).sqrt();
        let vis = |corr: Option<Correlation>| -> f64 {
            depolarize::run_coherence(&json!({"prescription": win(corr), "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "pupil": [0.0, 0.0], "pupil_b": [0.5, 0.0]})).unwrap()["visibility"].as_f64().unwrap()
        };
        let v = vis(cr(l, mean));
        rep.add("COR-5", g, "Two parallel rays 5 mm apart through a depolarizing window, ρ(d) = 0.5, ⟨J⟩ = 0.6 I, unpolarized: fringe visibility", "V = |μ|² + ρ(1 − |μ|²) = 0.68 (mean part fully coherent, fluctuation coherent in proportion ρ)", "", mu * mu + 0.5 * (1.0 - mu * mu), v, 1e-12, &format!("Shared modes (ρ = 1): V = {:.6}.", vis(None)));
        rep.add("COR-6", g, "Same rays, ℓ → 0 and zero mean", "Uncorrelated zero-mean ensemble: no fringes, V = 0 (paper §6 two-ray test)", "", 0.0, vis(cr(1e-9, None)), 1e-14, "");
    }

    {
        let g = "Lens-design analyses (fans, field curves, Seidel, MTF, encircled energy)";
        let pres = |rows: Vec<RowSpec>, stop: Option<usize>| serde_json::to_value(Prescription { name: "a".into(), ambient: Material::constant(1.0), rows, stop, thermal: None  }).unwrap();
        let row = |r: Option<f64>, t: f64, n: f64, sd: Option<f64>| RowSpec::simple(r, t, Material::constant(n), sd);
        // paraboloid: zero spherical aberration
        let par = pres(vec![RowSpec { conic: -1.0, mirror: true, ..row(Some(-200.0), -100.0, 1.5, Some(30.0)) }, row(None, 0.0, 1.0, None)], None);
        let sp = analyses::run_seidel(&json!({"prescription": par, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0.5]], "radius": 20.0}})).unwrap();
        rep.add("ANA-1", g, "Seidel S_I of a paraboloidal mirror, object at infinity", "A paraboloid is stigmatic on axis: S_I = 0 (the conic term cancels the sphere's)", "mm", 0.0, sp["total"]["S1"].as_f64().unwrap(), 1e-15, "Welford, Aberrations of Optical Systems, §8.2.");
        // singlet with the stop 10 mm in front, image at the paraxial focus
        let sing = |t: f64| pres(vec![row(None, 10.0, 1.0, Some(1.0)), row(Some(100.0), 5.0, 1.5, Some(30.0)), row(Some(-300.0), t, 1.0, Some(30.0)), row(None, 0.0, 1.0, None)], Some(0));
        let s0: Prescription = serde_json::from_value(sing(100.0)).unwrap();
        let fo = pt_core::analysis::first_order(&s0.build(), 0.55).unwrap();
        let p = sing(100.0 + fo.bfl);
        let note = "n = 1.5 singlet R₁ = 100, R₂ = −300 mm, 5 mm thick, stop (r = 1 mm) 10 mm in front, image at the paraxial focus; field 0.2°.";
        let src = json!({"kind": "collimated", "fields": [[0, 0.2]], "radius": 1.0, "aim": "stop"});
        let sd = analyses::run_seidel(&json!({"prescription": p, "wl": 0.55, "source": src})).unwrap();
        let ins = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [0.0, 1.0, -5.0], "k": [0.0, 0.0, 1.0]}}));
        let ta = ins["hits"].as_array().unwrap().last().unwrap()["r"][1].as_f64().unwrap();
        rep.add("ANA-2", g, "Marginal transverse spherical aberration at the paraxial image: real ray vs S_I/(2n′u′)", "Third-order theory; the 5th-order remainder ∝ y² is ~1e-4 at f/75", "mm", sd["transverse_mm"]["spherical"].as_f64().unwrap(), ta, 1e-3 * ta.abs(), note);
        let fc = analyses::run_field_curves(&json!({"prescription": p, "wl": 0.55, "source": src, "steps": 2, "max_field": 0.2})).unwrap();
        let c0 = &fc["curves"][0];
        let last = |k: &str| c0[k].as_array().unwrap().last().unwrap().as_f64().unwrap();
        let (zs, zt) = (last("sagittal"), last("tangential"));
        rep.add("ANA-3", g, "Sagittal focus at 0.2°: real Coddington rays vs −(S_III + S_IV)/(2n′u′²)", "Third-order field curvature", "mm", sd["longitudinal_mm"]["sagittal_focus"].as_f64().unwrap(), zs, 2e-4 * zs.abs(), "");
        rep.add("ANA-4", g, "Tangential focus at 0.2°: real rays vs −(3S_III + S_IV)/(2n′u′²)", "Third-order field curvature", "mm", sd["longitudinal_mm"]["tangential_focus"].as_f64().unwrap(), zt, 2e-4 * zt.abs(), "");
        let dist = last("distortion_percent");
        rep.add("ANA-5", g, "Distortion at 0.2°: real chief ray vs −S_V/(2H)", "Third-order distortion (fractional)", "%", sd["distortion_percent"].as_f64().unwrap(), dist, 1e-5 * dist.abs(), "Real: chief-ray height against the paraxial height scaled from a field 10⁻⁴ of the maximum.");
        // axial color (N-BK7 singlet): longitudinal C_I vs paraxial focus difference F − C
        let bk = |t: f64| serde_json::to_value(Prescription { name: "b".into(), ambient: Material::constant(1.0), stop: Some(0), rows: vec![row(None, 10.0, 1.0, Some(1.0)), RowSpec::simple(Some(100.0), 5.0, Material::named("N-BK7"), Some(30.0)), row(Some(-300.0), t, 1.0, Some(30.0)), row(None, 0.0, 1.0, None)], thermal: None  }).unwrap();
        let b0: Prescription = serde_json::from_value(bk(100.0)).unwrap();
        let bs = b0.build();
        let (ff, fc_, fd) = (pt_core::analysis::first_order(&bs, 0.4861).unwrap(), pt_core::analysis::first_order(&bs, 0.6563).unwrap(), pt_core::analysis::first_order(&bs, 0.5876).unwrap());
        let sc = analyses::run_seidel(&json!({"prescription": bk(100.0 + fd.bfl), "wl": 0.5876, "wavelengths": [0.4861, 0.5876, 0.6563], "source": {"kind": "collimated", "fields": [[0, 1]], "radius": 1.0, "aim": "stop"}})).unwrap();
        let real = ff.bfl - fc_.bfl;
        rep.add("ANA-6", g, "Axial color of an N-BK7 singlet: paraxial focus F − C vs the first-order chromatic sum C_I", "Longitudinal color −C_I/(n′u′²); first order in δn", "mm", sc["longitudinal_mm"]["axial_color"].as_f64().unwrap(), real, 0.01 * real.abs(), "The ~0.6 % difference is the second-order dispersion term the linear theory drops.");
        // OPD fan of a defocused paraboloid
        let dz = 0.01;
        let pd = pres(vec![RowSpec { conic: -1.0, mirror: true, ..row(Some(-200.0), -100.0 - dz, 1.5, Some(30.0)) }, row(None, 0.0, 1.0, None)], None);
        let fan = analyses::run_fans(&json!({"prescription": pd, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 20.0}, "n": 5})).unwrap();
        let opd_edge = fan["fields"][0]["wavelengths"][0]["tangential"]["opd"][4].as_f64().unwrap();
        // marginal ray: height 20 on a paraboloid f = 100 converges at sin u = 20 / distance to focus
        let zsag = 20.0f64.powi(2) / 400.0; // sag of the paraboloid (R = 200) at the 20 mm marginal height
        let cosu = (100.0 - zsag) / (20.0f64.hypot(100.0 - zsag));
        let want = -dz * (1.0 - cosu) / 0.55e-3;
        rep.add("ANA-7", g, "OPD fan of a paraboloid (f = 100 mm, f/2.5) with the image plane 10 µm beyond focus: OPD at the pupil edge", "Defocus against the reference sphere: W = −Δz (1 − cos u)/λ", "waves", want, opd_edge, 2e-3 * want.abs(), "Sign: OPD is the traced optical path minus that to the reference sphere (positive = longer).");
        // diffraction MTF and encircled energy of a perfect system
        let pm = pres(vec![RowSpec { conic: -1.0, mirror: true, ..row(Some(-200.0), -100.0, 1.5, Some(30.0)) }, row(None, 0.0, 1.0, None)], None);
        let mt = analyses::run_mtf(&json!({"prescription": pm, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": 63, "m": 256, "through_focus": {"range_mm": 0.02, "steps": 5}})).unwrap();
        let cut = mt["cutoff"].as_f64().unwrap();
        let mut e1 = 0.0f64;
        for (k, nu) in mt["nu"].as_array().unwrap().iter().enumerate() {
            let x = (nu.as_f64().unwrap() / cut).min(1.0);
            let th = 2.0 / std::f64::consts::PI * (x.acos() - x * (1.0 - x * x).max(0.0).sqrt());
            e1 = e1.max((mt["tangential"][k].as_f64().unwrap() - th).abs()).max((mt["sagittal"][k].as_f64().unwrap() - th).abs());
        }
        let note = "Paraboloid f = 100 mm, 10 mm beam radius (NA 0.1), 550 nm; 63 × 63 pupil samples, 256² FFT.";
        rep.add("ANA-8", g, "Diffraction MTF of an aberration-free circular pupil (T and S)", "(2/π)[acos x − x√(1 − x²)], x = ν/ν_c, ν_c = 2NA/λ (Goodman, Fourier Optics §6.3)", "max |ΔMTF|", 0.0, e1, 4e-3, note);
        let na = mt["na"].as_f64().unwrap();
        let mut e2 = 0.0f64;
        for (k, r) in mt["encircled"]["r_mm"].as_array().unwrap().iter().enumerate() {
            let v = 2.0 * std::f64::consts::PI * na * r.as_f64().unwrap() / 0.55e-3;
            let th = 1.0 - bessel_j0(v).powi(2) - analyses::bessel_j1(v).powi(2);
            e2 = e2.max((mt["encircled"]["diffraction"][k].as_f64().unwrap() - th).abs());
        }
        rep.add("ANA-9", g, "Encircled energy of the same Airy pattern, out to 5 Airy radii", "1 − J₀²(v) − J₁²(v), v = 2πNA r/λ (Born & Wolf §8.5.2)", "max |ΔEE|", 0.0, e2, 4e-3, "Computed from the OTM as r Σ OTM(ν) J₁(2πr|ν|)/|ν| Δν², exact for the sampled band-limited PSF.");
        let tf: Vec<f64> = mt["through_focus"]["tangential"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        rep.add("ANA-10", g, "Through-focus MTF of the same system (±20 µm): asymmetry about best focus", "An aberration-free pupil defocuses symmetrically (to order Δz/R ≈ 2e-4 from the moving reference sphere) and peaks at the paraxial focus", "max |T(−dz) − T(dz)|", 0.0, if tf[2] >= tf.iter().cloned().fold(0.0, f64::max) { (tf[0] - tf[4]).abs().max((tf[1] - tf[3]).abs()) } else { 1.0 }, 1e-4, &format!("MTF at ν_c/4: {:.4} at focus, {:.4} at ±20 µm.", tf[2], tf[0]));
    }

    {
        let g = "Stress birefringence";
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let win = |st: Value, coat: Value| json!({"name": "w", "ambient": cst(1.0), "rows": [
            {"radius": null, "thickness": 6.0, "material": cst(1.52), "semi_diameter": null, "stress": st, "coating": coat},
            {"radius": null, "thickness": 10.0, "material": cst(1.0), "semi_diameter": null}, {"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": null}]});
        let none = json!({"name": "", "items": []});
        let dec = |p: Value, wl: f64| run_cmd(&json!({"cmd": "pupil_decompose", "prescription": p, "wl": wl, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 6.0}, "n": 5}));
        let at = |d: &Value, px: f64, py: f64| d["points"].as_array().unwrap().iter().find(|q| (q["px"].as_f64().unwrap() - px).abs() < 1e-9 && (q["py"].as_f64().unwrap() - py).abs() < 1e-9).unwrap().clone();
        let wrap90 = |a: f64| { let mut x = a % 180.0; if x > 90.0 { x -= 180.0 } else if x <= -90.0 { x += 180.0 } x };
        // uniform
        let d = dec(win(json!({"kind": "uniform", "nm_per_cm": 400.0, "angle_deg": 25.0}), none.clone()), 0.55);
        let c0 = at(&d, 0.0, 0.0);
        let want = 360.0 * 400.0 * 0.6 / 550.0;
        let e1 = (c0["linear_retardance_deg"].as_f64().unwrap() - want).abs().max(wrap90(c0["fast_orient_deg"].as_f64().unwrap() - (-65.0)).abs());
        rep.add("STR-1", g, "Window 6 mm thick, uniform stress birefringence 400 nm/cm with the slow axis at 25°, normal incidence, 550 nm: retardance and fast axis", "δ = 360°·b·L/λ = 157.09°, fast axis ⟂ slow axis (−65°)", "max |Δ| (deg)", 0.0, e1, 1e-9, &format!("retardance {:.6}°, fast axis {:.6}°.", c0["linear_retardance_deg"].as_f64().unwrap(), c0["fast_orient_deg"].as_f64().unwrap()));
        // sign convention against a birefringent thin film whose high index is along 30°
        let dn = 2e-5_f64;
        let lay = json!({"name": "wp", "items": [{"Layer": {"medium": {"Biaxial": {"n": [cst(1.52 + dn * 1000.0), cst(1.52), cst(1.52)], "phi_deg": 30.0, "theta_deg": 0.0, "psi_deg": 0.0}}, "thickness": {"Nm": 10000.0}, "label": ""}}]});
        let (a1, a2) = (at(&dec(win(json!({"kind": "uniform", "nm_per_cm": 2000.0 / 6.0, "angle_deg": 30.0}), none.clone()), 0.55), 0.0, 0.0), at(&dec(win(Value::Null, lay), 0.55), 0.0, 0.0));
        let e2 = wrap90(a1["fast_orient_deg"].as_f64().unwrap() - a2["fast_orient_deg"].as_f64().unwrap()).abs();
        rep.add("STR-2", g, "Sign convention: slow axis of the stress model vs a birefringent thin film (index higher by 0.02 along 30°, 10 µm, index-matched) with the same retardation (200 nm)", "The same fast axis (−60°) and retardance 130.9° (the film adds weak etalon effects)", "deg", 0.0, e2, 1e-6, &format!("fast axes {:.6}° and {:.6}°; retardances {:.4}° and {:.4}°.", a1["fast_orient_deg"].as_f64().unwrap(), a2["fast_orient_deg"].as_f64().unwrap(), a1["linear_retardance_deg"].as_f64().unwrap(), a2["linear_retardance_deg"].as_f64().unwrap()));
        // radial pattern, both signs
        let mut e3 = 0.0f64;
        for (b, p) in [(400.0, 2.0), (-300.0, 3.0)] {
            let d = dec(win(json!({"kind": "radial", "nm_per_cm": b, "radius": 6.0, "power": p}), none.clone()), 0.6);
            for (px, py) in [(0.5, 0.0), (0.5, 0.5), (0.0, -1.0), (-0.5, 0.5)] {
                let q = at(&d, px, py);
                let (x, y) = (px * 6.0, py * 6.0);
                let rr = f64::hypot(x, y);
                let bb = b * (rr / 6.0f64).powf(p);
                let want = 360.0 * bb.abs() * 0.6 / 600.0;
                let phi = y.atan2(x).to_degrees();
                let fast = if bb > 0.0 { phi + 90.0 } else { phi };
                e3 = e3.max((q["linear_retardance_deg"].as_f64().unwrap() - want).abs()).max(wrap90(q["fast_orient_deg"].as_f64().unwrap() - fast).abs());
            }
        }
        rep.add("STR-3", g, "Radial stress patterns b(r) = b₀(r/R)^p in the same window: b₀ = 400 nm/cm, p = 2 (slow axis radial) and b₀ = −300 nm/cm, p = 3 (slow axis tangential), at four pupil points, 600 nm", "δ = 360°·|b(r)|·L/λ with the fast axis tangential (b > 0) or radial (b < 0)", "max |Δ| (deg)", 0.0, e3, 1e-9, "Rays parallel to the axis keep r constant, so the 8-step integration is exact here.");
        let tr = |st: Value| run_cmd(&json!({"cmd": "inspect", "prescription": win(st, none.clone()), "wl": 0.55, "ray": {"r": [1.0, 2.0, -5.0], "k": [0.1, -0.05, 1.0]}}));
        let (o1, o2) = (tr(Value::Null), tr(json!({"kind": "radial", "nm_per_cm": 900.0, "radius": 6.0})));
        let last = |o: &Value| { let h = o["hits"].as_array().unwrap(); h[h.len() - 1]["opl_cum"].as_f64().unwrap() };
        rep.add("STR-4", g, "Optical path length of a skew ray through the window with and without the radial stress", "Unchanged: the model adds ±δ/2 about the mean phase", "mm", 0.0, (last(&o1) - last(&o2)).abs(), 0.0, "");
    }

    {
        let g = "Polarization in tolerancing";
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let nl = 1.52f64.sqrt();
        let ar = json!({"name": "AR", "items": [{"Layer": {"medium": {"Iso": cst(nl)}, "thickness": {"Nm": 550.0 / (4.0 * nl)}, "label": ""}}]});
        let win = |coat: Value| json!({"name": "w", "ambient": cst(1.0), "rows": [
            {"radius": null, "thickness": 6.0, "material": cst(1.52), "semi_diameter": null, "coating": coat},
            {"radius": null, "thickness": 10.0, "material": cst(1.0), "semi_diameter": null}, {"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": null}]});
        let zero = json!({"radius_frac": 0.0, "thickness_mm": 0.0, "decenter_mm": 0.0, "tilt_deg": 0.0, "index": 0.0, "coating_frac": 0.0});
        let mut tl = zero.clone();
        tl["stress_nm_per_cm"] = json!(10.0);
        let r = run_cmd(&json!({"cmd": "tolerance", "prescription": win(json!({"name": "", "items": []})), "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 4.0}, "n": 5,
            "criterion": "retardance_rms_deg", "compensator": "none", "tolerances": tl, "monte_carlo": {"trials": 3}}));
        let p0 = &r["perturbations"][0];
        let want = 360.0 * 10.0 * 0.6 / 550.0;
        let e1 = (p0["plus"].as_f64().unwrap() - want).abs().max((p0["minus"].as_f64().unwrap() - want).abs());
        rep.add("TOL-P1", g, "Tolerance on stress birefringence: a 6 mm window given ±10 nm/cm, collimated beam at normal incidence, criterion RMS retardance", "δ = 360°·b·L/λ = 3.927° for both signs", "deg", 0.0, e1, 1e-9, &format!("{} perturbation(s); retardance {:.6}° / {:.6}°.", r["perturbations"].as_array().unwrap().len(), p0["plus"].as_f64().unwrap(), p0["minus"].as_f64().unwrap()));
        let mut tl = zero.clone();
        tl["coating_frac"] = json!(0.05);
        let r = run_cmd(&json!({"cmd": "tolerance", "prescription": win(ar), "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 4.0}, "n": 5,
            "criterion": "transmission_mean", "compensator": "none", "tolerances": tl, "monte_carlo": {"trials": 3}}));
        let p0 = &r["perturbations"][0];
        let rr = |x: f64| {
            let (r1, r2) = ((1.0 - nl) / (1.0 + nl), (nl - 1.52) / (nl + 1.52));
            let d = std::f64::consts::PI * (1.0 + x); // 2δ, δ = π/2·(1 + x)
            let e = c(d.cos(), -d.sin());
            let z = (c(r1, 0.0) + e * r2) / (c(1.0, 0.0) + e * (r1 * r2));
            z.norm_sqr()
        };
        let rb = ((1.52f64 - 1.0) / 2.52).powi(2);
        let tw = |x: f64| (1.0 - rr(x)) * (1.0 - rb);
        let e2 = (p0["plus"].as_f64().unwrap() - tw(0.05)).abs().max((p0["minus"].as_f64().unwrap() - tw(-0.05)).abs()).max((r["nominal"].as_f64().unwrap() - tw(0.0)).abs())
            .max(p0["metrics_plus"]["rms_spot_um"].as_f64().unwrap() - r["nominal_metrics"]["rms_spot_um"].as_f64().unwrap());
        rep.add("TOL-P2", g, "Tolerance on coating thickness: the same window with a quarter-wave √n_s layer on its front, thickness ±5 %, criterion transmission", "T = (1 − R₁)(1 − R₂), R₁ of a single layer of optical thickness (λ/4)(1 ± 0.05) (Macleod §3.2), R₂ bare glass; the spot does not change", "max |ΔT|", 0.0, e2, 1e-12, &format!("T nominal {:.9}, +5 % {:.9}, −5 % {:.9}; worst fall {:.3e}.", r["nominal"].as_f64().unwrap(), p0["plus"].as_f64().unwrap(), p0["minus"].as_f64().unwrap(), p0["worst"].as_f64().unwrap()));
    }

    {
        let g = "Polarized image simulation";
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let row = |r: Value, t: f64, m: Value, extra: Value| { let mut o = json!({"radius": r, "thickness": t, "material": m, "semi_diameter": 30.0}); for (k, v) in extra.as_object().unwrap() { o[k] = v.clone(); } o };
        let mirror = row(json!(-200.0), -100.0, cst(1.5), json!({"conic": -1.0, "mirror": true}));
        let para = json!({"name": "p", "ambient": cst(1.0), "rows": [mirror.clone(), row(Value::Null, 0.0, cst(1.0), json!({"semi_diameter": null}))]});
        let base = |p: &Value, n: usize, m: usize, k: usize, sc: Value| json!({"cmd": "image_sim", "prescription": p, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": n, "m": m, "crop": k, "scene": sc});
        let dx = run_cmd(&base(&para, 63, 256, 64, json!({"pattern": "point"})))["dx_um"].as_f64().unwrap();
        let (mut e1, mut note) = (0.0f64, String::new());
        for pp in [8.0, 16.0, 32.0] {
            let r = run_cmd(&base(&para, 63, 256, 64, json!({"pattern": "sine", "period_um": pp * dx})));
            let nu = 1.0 / (pp * dx * 1e-3);
            let ph = (nu * 0.55e-3 * 5.0).acos();
            let mtf = 2.0 / std::f64::consts::PI * (ph - ph.cos() * ph.sin());
            let cc = r["contrast"].as_f64().unwrap();
            e1 = e1.max((cc - mtf).abs());
            note += &format!("{:.0} lp/mm: {:.5} (MTF {:.5}); ", nu, cc, mtf);
        }
        rep.add("IMG-1", g, "f/5 paraboloid (aberration-free), sine targets at 3 frequencies (8, 16 and 32 pixels per period, 550 nm): contrast of the simulated image", "The diffraction MTF of a circular pupil (2/π)(φ − cos φ sin φ), cos φ = ν/ν_c, ν_c = 1/(λN) (Goodman §6.3)", "max |Δ|", 0.0, e1, 5e-3, &format!("{note}63 × 63 pupil samples, the main error."));
        let win = json!({"name": "w", "ambient": cst(1.0), "rows": [row(Value::Null, 6.0, cst(1.52), json!({"stress": {"kind": "uniform", "nm_per_cm": 200.0, "angle_deg": 45.0}})), row(Value::Null, 20.0, cst(1.0), json!({})), mirror, row(Value::Null, 0.0, cst(1.0), json!({"semi_diameter": null}))]});
        let q = |an: Value| { let mut r = base(&win, 31, 128, 32, json!({"pattern": "bars", "period_um": 20.0})); r["polarization"] = json!({"jones": [[1.0, 0.0], [0.0, 0.0]]}); r["analyzer"] = an; run_cmd(&r)["mean"].as_f64().unwrap() };
        let (i0, iy, ix) = (q(json!({})), q(json!({"kind": "linear", "angle_deg": 90.0})), q(json!({"kind": "linear", "angle_deg": 0.0})));
        let d = (360.0 * 200.0 * 0.6 / 550.0f64).to_radians();
        let want = (d / 2.0).sin().powi(2);
        rep.add("IMG-2", g, "Bar target imaged through a window with uniform stress birefringence (200 nm/cm, 6 mm, slow axis at 45°) and the paraboloid; x-polarized light, analyzer along y: fraction of the light that passes", "sin²(δ/2) of a linear retarder between crossed polarizers, δ = 360°·b·L/λ = 78.5° (0.400705)", "", want, iy / i0, 1e-5, &format!("crossed {:.7}, parallel {:.7}; the bare mirror at f/5 adds a little retardance of its own.", iy / i0, ix / i0));
        rep.add("IMG-3", g, "Same: light through the crossed plus the parallel analyzer", "All of the light (the analyzers split the image's power)", "", 1.0, (iy + ix) / i0, 1e-12, "");
        // whole-field mode (0.24)
        {
            let ck = |n: f64, r: Value, t: f64, m: Value, sd: f64| json!({"radius": r, "thickness": t, "material": m, "semi_diameter": sd, "name": "", "conic": n});
            let cat = |nm: &str| json!({"Catalog": {"name": nm}});
            let cooke = json!({"name": "Cooke", "ambient": cat("AIR"), "stop": 4, "rows": [
                ck(0.0, json!(22.01359), 3.25896, cat("N-SK16"), 10.0), ck(0.0, json!(-435.76044), 6.00755, cat("AIR"), 10.0),
                ck(0.0, json!(-22.21328), 0.99997, cat("N-F2"), 6.5), ck(0.0, json!(20.29192), 4.75041, cat("AIR"), 6.5),
                ck(0.0, Value::Null, 2.0, cat("AIR"), 4.6), ck(0.0, json!(79.6836), 2.95208, cat("N-SK16"), 8.5), ck(0.0, json!(-18.39533), 42.20778, cat("AIR"), 8.5),
                ck(0.0, Value::Null, 0.0, cat("AIR"), 20.0)]});
            let src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 5.0, "aim": "stop"});
            let r = run_cmd(&json!({"cmd": "image_sim", "mode": "field", "prescription": cooke, "wl": 0.5876, "source": src, "n": 15, "m": 32, "pixels": 64, "field_grid": {"nx": 1, "ny": 3, "x_max": 0.0, "y_max": 14.0}, "scene": {"pattern": "checker", "cycles": 4}}));
            let fc = run_cmd(&json!({"cmd": "field_curves", "prescription": cooke, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 14]], "radius": 5.0, "aim": "stop"}, "steps": 3}));
            let dfc = fc["curves"][0]["distortion_percent"].as_array().unwrap().last().unwrap().as_f64().unwrap();
            let dn = r["nodes"][2]["distortion_pct"].as_f64().unwrap();
            rep.add("IMG-4", g, "Whole-field image simulation of the Cooke triplet: distortion of the 14° node against the ideal f·tan θ mapping", "The field-curves analysis's distortion at 14° (chief-ray height vs paraxial f·tan θ)", "%", dfc, dn, 1e-4, &format!("nodes at 0°, ±14°; {:.6} % vs {:.6} %.", dn, dfc));
            let u = run_cmd(&json!({"cmd": "image_sim", "mode": "field", "prescription": cooke, "wl": 0.5876, "source": src, "n": 15, "m": 32, "pixels": 64, "field_grid": {"nx": 1, "ny": 1, "x_max": 0.0, "y_max": 3.0}, "scene": {"pattern": "sine", "period_um": 1e12}}));
            let tr = u["nodes"][0]["transmission"].as_f64().unwrap();
            let img = u["image"].as_array().unwrap();
            let mut e5 = 0.0f64;
            for j in 4..60 {
                for i in 4..60 {
                    e5 = e5.max((img[j * 64 + i].as_f64().unwrap() - tr).abs());
                }
            }
            rep.add("IMG-5", g, "Same, a uniform scene with one field node: image level away from the edges of the scene", "The pupil-averaged transmission of the node (the PSF binned onto the scene pixels keeps its energy)", "max |Δ|", 0.0, e5, 1e-12, &format!("transmission {tr:.9}; pixel {:.2} µm, PSF pitch {:.3} µm.", u["pixel_um"].as_f64().unwrap(), u["psf_pitch_um"].as_f64().unwrap()));
        }
    }

    {
        let g = "Thermal effects";
        let bk7 = json!({"Catalog": {"name": "N-BK7"}});
        let air = json!({"Constant": {"n": 1.0, "k": 0.0}});
        let rw = |r: Value, t: f64, m: &Value, extra: Value| { let mut o = json!({"radius": r, "thickness": t, "material": m, "semi_diameter": 12.0}); for (k, v) in extra.as_object().unwrap() { o[k] = v.clone(); } o };
        let singlet = |th: Value| json!({"name": "s", "ambient": air, "thermal": th, "rows": [rw(json!(100.0), 2.0, &bk7, json!({})), rw(json!(-100.0), 95.0, &air, json!({})), rw(Value::Null, 0.0, &air, json!({}))]});
        let efl = |p: Value| run_cmd(&json!({"cmd": "first_order", "prescription": p, "wl": 0.5876}))["efl"].as_f64().unwrap();
        let (f0, f1) = (efl(singlet(Value::Null)), efl(singlet(json!({"temperature_c": 70.0}))));
        let m = Material::named("N-BK7");
        let td = m.thermal().unwrap();
        let n0 = m.index(0.5876).re;
        let dndt = td.dn(n0, 0.5876, 50.0) / 50.0;
        let want = -f0 * (dndt / (n0 - 1.0) - td.cte) * 50.0;
        rep.add("THM-1", g, "N-BK7 biconvex singlet (R = ±100 mm, 2 mm), 20 → 70 °C: change of focal length", "Thin lens: Δf = −f·((dn/dT)/(n − 1) − α)·ΔT with the Schott dn/dT and α = 7.1e-6/K; within 2 % of the change (thickness and the T² terms)", "mm", want, f1 - f0, 0.02 * want.abs(), &format!("f = {f0:.6} mm; dn/dT = {dndt:.3e}/K; Δf = {:.6} mm.", f1 - f0));
        let win = |th: Value| json!({"name": "w", "ambient": air, "thermal": th, "rows": [rw(Value::Null, 10.0, &bk7, json!({})), rw(Value::Null, 20.0, &air, json!({})), rw(Value::Null, 0.0, &air, json!({}))]});
        let opl = |p: Value| { let r = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [0.0, 0.0, -5.0], "k": [0.0, 0.0, 1.0]}})); let h = r["hits"].as_array().unwrap(); h[h.len() - 1]["opl_cum"].as_f64().unwrap() };
        let (t, mc, dt) = (-15.0, 12e-6, -35.0);
        let o = opl(win(json!({"temperature_c": t, "mount_cte": mc})));
        let n1 = m.index(0.55).re;
        let n_t = n1 + td.dn(n1, 0.55, t - td.t_ref);
        let want2 = 5.0 + n_t * 10.0 * (1.0 + td.cte * dt) + 20.0 * (1.0 + mc * dt);
        rep.add("THM-2", g, "N-BK7 window 10 mm + 20 mm air gap at −15 °C (mount α = 12e-6/K): axial optical path", "n(T)·t(1 + α_glass ΔT) + d(1 + α_mount ΔT) (+ 5 mm before the window)", "mm", want2, o, 1e-12, "");
        let gw = json!({"name": "g", "ambient": air, "rows": [rw(Value::Null, 10.0, &bk7, json!({"semi_diameter": 10.0, "thermal_gradient": {"delta_k": 5.0}})), rw(Value::Null, 10.0, &air, json!({"semi_diameter": 10.0})), rw(Value::Null, 0.0, &air, json!({"semi_diameter": null}))]});
        let d = run_cmd(&json!({"cmd": "pupil_decompose", "prescription": gw, "wl": 0.6, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": 5}));
        let q = d["points"].as_array().unwrap().iter().find(|q| (q["px"].as_f64().unwrap() - 1.0).abs() < 1e-9 && q["py"].as_f64().unwrap().abs() < 1e-9).unwrap().clone();
        let bnm = 2.77e-12 * 7.1e-6 * 82e9 * 5.0 / 2.0 * 1e7;
        let want3 = 360.0 * bnm * 1.0 / 600.0;
        let fo = q["fast_orient_deg"].as_f64().unwrap();
        let e3 = (q["linear_retardance_deg"].as_f64().unwrap() - want3).abs().max(((fo + 90.0).rem_euclid(180.0) - 90.0).abs());
        rep.add("THM-3", g, "N-BK7 window 10 mm, 5 K hotter at its edge (r = 10 mm) than at its center, temperature ∝ r²: retardance and fast axis at the edge, 600 nm", "Free disc: σ_r − σ_θ = αEΔT/2 = 1.46 MPa; Δn = K(σ_r − σ_θ) with K = 2.77e-12/Pa, E = 82 GPa, α = 7.1e-6/K: Δn = 4.0e-6 (40 nm/cm), δ = 24.2°, fast axis radial (0° at this point)", "max |Δ| (deg)", 0.0, e3, 1e-9, &format!("{:.6}° (expected {want3:.6}°), fast axis {fo:.4}°.", q["linear_retardance_deg"].as_f64().unwrap()));
    }

    {
        let g = "Freeform surfaces";
        use pt_core::freeform::{noll, qcon_sag, zernike_sag};
        // analytic gradients against central differences
        let zc = [0.01, -0.02, 0.015, 0.03, -0.01, 0.02, 0.005, -0.004, 0.003, 0.002, -0.001, 0.0015, 0.001, -0.0007, 0.0004, 0.0003];
        let qc = [0.02, -0.01, 0.004, -0.002, 0.001];
        let mut e1: f64 = 0.0;
        for &(x, y) in &[(1.3, -2.1), (-3.7, 0.4), (0.2, 0.1), (2.5, 3.1)] {
            let h = 1e-5;
            let fs: [Box<dyn Fn(f64, f64) -> (f64, f64, f64)>; 3] = [Box::new(|x, y| zernike_sag(&zc, 5.0, false, x, y)), Box::new(|x, y| zernike_sag(&zc, 5.0, true, x, y)), Box::new(|x, y| qcon_sag(&qc, 5.0, x, y))];
            for f in &fs {
                let (_, zx, zy) = f(x, y);
                let dx = (f(x + h, y).0 - f(x - h, y).0) / (2.0 * h);
                let dy = (f(x, y + h).0 - f(x, y - h).0) / (2.0 * h);
                e1 = e1.max((zx - dx).abs()).max((zy - dy).abs());
            }
        }
        rep.add("FF-1", g, "Fringe and Standard Zernike sag (16 terms) and Q-con (5 terms), normalization radius 5 mm, four points: analytic slopes against central differences", "Slopes agree with the numerical derivative of the sag", "max |Δ| (mm/mm)", 0.0, e1, 1e-8, "");
        let nl: Vec<(u32, u32, bool)> = [1, 2, 3, 4, 5, 6, 7, 8, 11, 22].iter().map(|&j| noll(j)).collect();
        let want_nl = vec![(0, 0, false), (1, 1, false), (1, 1, true), (2, 0, false), (2, 2, true), (2, 2, false), (3, 1, true), (3, 1, false), (4, 0, false), (6, 0, false)];
        let bad = nl.iter().zip(&want_nl).filter(|(a, b)| a != b).count();
        rep.add("FF-2", g, "Noll ordering of the Standard Zernike set: j = 1–8, 11, 22", "Noll (1976): Z₂ x-tilt (cos), Z₃ y-tilt (sin), Z₄ defocus, Z₅ sin 2θ, Z₆ cos 2θ, Z₇ sin θ coma, Z₈ cos θ coma, Z₁₁ spherical, Z₂₂ secondary spherical", "mismatches", 0.0, bad as f64, 0.0, &format!("{nl:?}"));
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let lens = |front: Value| json!({"name": "ff", "ambient": cst(1.0), "rows": [front, {"radius": null, "thickness": 40.0, "material": cst(1.0), "semi_diameter": 10.0}, {"radius": null, "thickness": 0.0, "material": cst(1.0)}]});
        let land = |p: Value| -> Vec<f64> {
            let mut v = vec![];
            for &(x, y) in &[(0.0, 3.0), (2.0, -4.0), (-6.0, 1.5)] {
                let r = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [x, y, -5.0], "k": [0.0, 0.0, 1.0]}}));
                let h = r["hits"].as_array().unwrap();
                let q = &h[h.len() - 1]["r"];
                v.push(q[0].as_f64().unwrap());
                v.push(q[1].as_f64().unwrap());
            }
            v
        };
        let dmax = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(x, y)| (x - y).abs()).fold(0.0, f64::max);
        let (a, rn) = (0.05, 8.0);
        let para = land(lens(json!({"radius": rn * rn / (4.0 * a), "conic": -1.0, "thickness": 5.0, "material": cst(1.5), "semi_diameter": 10.0})));
        let zf = land(lens(json!({"radius": null, "kind": "zernike", "zernike": [a, 0.0, 0.0, a], "norm_radius": rn, "thickness": 5.0, "material": cst(1.5), "semi_diameter": 10.0})));
        let zs = land(lens(json!({"radius": null, "kind": "zernike", "zernike_set": "standard", "zernike": [a * 3f64.sqrt(), 0.0, 0.0, a], "norm_radius": rn, "thickness": 5.0, "material": cst(1.5), "semi_diameter": 10.0})));
        let ps = land(lens(json!({"radius": rn * rn / (4.0 * a * 3f64.sqrt()), "conic": -1.0, "thickness": 5.0, "material": cst(1.5), "semi_diameter": 10.0})));
        let e3 = dmax(&para, &zf).max(dmax(&ps, &zs));
        let e3s = format!("fringe {:.3e}, standard {:.3e}", dmax(&para, &zf), dmax(&ps, &zs));
        rep.add("FF-3", g, "Plano-convex lens whose front is a Zernike surface Z₁ + Z₄ (Fringe a and a; Standard √3·a and a), a = 0.05 mm, R_norm = 8 mm: ray landings 40 mm behind", "Z₁ + Z₄ = 2a(r/R)² is a paraboloid: radius R²/(4a) (Standard: R²/(4√3·a)), conic −1", "max |Δ| (mm)", 0.0, e3, 1e-9, &e3s);
        let a0 = 0.02;
        let asp = land(lens(json!({"radius": 60.0, "asphere": [a0 / rn.powi(4)], "thickness": 5.0, "material": cst(1.5), "semi_diameter": 10.0})));
        let qq = land(lens(json!({"radius": 60.0, "kind": "qcon", "qcon": [a0], "norm_radius": rn, "thickness": 5.0, "material": cst(1.5), "semi_diameter": 10.0})));
        rep.add("FF-4", g, "Lens front R = 60 mm with Q-con a₀ = 0.02 mm (R_norm = 8 mm): ray landings", "Q₀ᶜᵒⁿ = 1, so u⁴a₀ is the even-asphere term A₄ = a₀/R⁴", "max |Δ| (mm)", 0.0, dmax(&asp, &qq), 1e-9, "");
        let zmx = "VERS 1\nUNIT MM\nSURF 0\n  TYPE STANDARD\n  DISZ INFINITY\nSURF 1\n  STOP\n  TYPE FZERNSAG\n  CURV 0.01\n  DISZ 5\n  GLAS N-BK7 0 0 1.5168 64.17\n  XDAT 1 4 0 0\n  XDAT 2 8 0 0\n  XDAT 3 0.05\n  XDAT 6 0.05\nSURF 2\n  TYPE XPOLYNOM\n  DISZ 40\n  XDAT 1 5 0 0\n  XDAT 2 10 0 0\n  XDAT 5 0.02\n  XDAT 6 -0.01\nSURF 3\n  TYPE STANDARD\n";
        let im = run_cmd(&json!({"cmd": "import_zmx", "text": zmx}));
        let r0 = &im["prescription"]["rows"][0];
        let r1 = &im["prescription"]["rows"][1];
        let ok = r0["kind"] == json!("zernike") && r0["zernike"] == json!([0.05, 0.0, 0.0, 0.05]) && r0["norm_radius"] == json!(8.0)
            && r1["kind"] == json!("polynomial") && r1["poly"] == json!([[2.0, 0.0, 0.02 / 100.0], [1.0, 1.0, -0.01 / 100.0]]);
        rep.add("FF-5", g, "Zemax import: FZERNSAG (Z₁, Z₄ in XDAT 3, 6; R_norm in XDAT 2) and XPOLYNOM (x² and xy in XDAT 5 and 6, R_norm 10)", "Rows of kind zernike [0.05, 0, 0, 0.05], R_norm 8 mm, and polynomial terms x² 2e-4, xy −1e-4 mm⁻¹", "mismatches", 0.0, if ok { 0.0 } else { 1.0 }, 0.0, &format!("{} / {}", r0, r1));
    }

    {
        let g = "Gaussian beams and fiber coupling";
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let lens = json!({"name": "l", "ambient": cst(1.0), "rows": [{"radius": 50.0, "thickness": 5.0, "material": cst(1.5), "semi_diameter": 10.0}, {"radius": -50.0, "thickness": 45.0, "material": cst(1.0), "semi_diameter": 10.0}, {"radius": null, "thickness": 0.0, "material": cst(1.0)}]});
        let (wl, lam) = (1.064, 1.064e-3);
        // analytic reduced ABCD from the waist: 100 mm of air, R1, 5 mm of n = 1.5, R2, 45 mm of air
        let mm = |a: [f64; 4], b: [f64; 4]| [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3]];
        let tr = |d: f64| [1.0, d, 0.0, 1.0];
        let rf = |n1: f64, n2: f64, r: f64| [1.0, 0.0, -(n2 - n1) / r, 1.0];
        let m = mm(tr(45.0), mm(rf(1.5, 1.0, -50.0), mm(tr(5.0 / 1.5), mm(rf(1.0, 1.5, 50.0), tr(100.0)))));
        let pi = std::f64::consts::PI;
        let analytic = |w0: f64, m2: f64| -> (f64, f64, f64, f64) {
            let q = c(0.0, pi * w0 * w0 / (m2 * lam));
            let qo = (q * m[0] + m[1]) / (q * m[2] + m[3]);
            let inv = c(1.0, 0.0) / qo;
            ((-lam * m2 / (pi * inv.im)).sqrt(), 1.0 / inv.re, -qo.re, (qo.im * lam * m2 / pi).sqrt())
        };
        let gb = |beam: Value| run_cmd(&json!({"cmd": "gaussian_beam", "prescription": lens, "wl": wl, "beam": beam}));
        let r = gb(json!({"waist": 0.5, "waist_z": -100.0, "start_z": -1.0}));
        let im = &r["image"];
        let (w, rr, d, w0) = analytic(0.5, 1.0);
        let rel = |a: f64, b: f64| ((a - b) / b).abs();
        let e1 = rel(im["w"][0].as_f64().unwrap(), w).max(rel(im["radius"][0].as_f64().unwrap(), rr)).max(rel(im["waist_distance"][0].as_f64().unwrap(), d)).max(rel(im["waist"][1].as_f64().unwrap(), w0));
        rep.add("GB-1", g, "Gaussian beam, w₀ = 0.5 mm, 100 mm before an n = 1.5 biconvex lens (R = ±50 mm, 5 mm), λ = 1.064 µm, 45 mm to the image plane: beam radius, wavefront radius, waist distance and waist radius there", "q-parameter through the thick-lens ABCD matrix: q′ = (Aq + B)/(Cq + D)", "max relative Δ", 0.0, e1, 1e-7, &format!("w = {w:.6} mm, R = {rr:.4} mm, waist {d:.4} mm beyond, w₀′ = {w0:.6} mm."));
        let r2 = gb(json!({"waist": [0.3, 0.8], "waist_z": -60.0, "start_z": -1.0, "m2": 1.6}));
        let m2b = mm(tr(45.0), mm(rf(1.5, 1.0, -50.0), mm(tr(5.0 / 1.5), mm(rf(1.0, 1.5, 50.0), tr(60.0)))));
        let an2 = |w0: f64| -> (f64, f64) {
            let q = c(0.0, pi * w0 * w0 / (1.6 * lam));
            let qo = (q * m2b[0] + m2b[1]) / (q * m2b[2] + m2b[3]);
            let inv = c(1.0, 0.0) / qo;
            ((-lam * 1.6 / (pi * inv.im)).sqrt(), -qo.re)
        };
        let (wx, dx) = an2(0.3);
        let (wy, dy) = an2(0.8);
        let im2 = &r2["image"];
        let e2 = rel(im2["w"][0].as_f64().unwrap(), wx).max(rel(im2["w"][1].as_f64().unwrap(), wy)).max(rel(im2["waist_distance"][0].as_f64().unwrap(), dx)).max(rel(im2["waist_distance"][1].as_f64().unwrap(), dy));
        rep.add("GB-2", g, "Same lens, elliptical beam (w₀ = 0.3 × 0.8 mm, M² = 1.6) with its waist 60 mm before: beam radii and waist distances in x and y", "Embedded-Gaussian q with z_R = π w₀²/(M² λ), each axis through the ABCD matrix", "max relative Δ", 0.0, e2, 1e-7, &format!("w = {wx:.6} × {wy:.6} mm."));
        let beam = json!({"waist": 0.5, "waist_z": -100.0, "start_z": -1.0});
        let fc = |fiber: Value, pol: Value| run_cmd(&json!({"cmd": "fiber_coupling", "prescription": lens, "wl": wl, "beam": beam, "fiber": fiber, "polarization": pol, "n": 64}));
        let xpol = json!({"jones": [[1.0, 0.0], [0.0, 0.0]]});
        let f1 = fc(json!({"mode_radius": w0, "defocus": d}), xpol.clone());
        let f2 = fc(json!({"mode_radius": 1.5 * w0, "defocus": d}), xpol.clone());
        let f3 = fc(json!({"mode_radius": w0 / 2.0, "defocus": d}), xpol.clone());
        let eta = |f: &Value| f["efficiency"].as_f64().unwrap() / f["transmitted"].as_f64().unwrap();
        let mis = |r: f64| 4.0 / (r + 1.0 / r).powi(2);
        let e3 = (eta(&f1) - 1.0).abs().max((eta(&f2) - mis(1.5)).abs()).max((eta(&f3) - mis(0.5)).abs());
        rep.add("FC-1", g, "Same beam focused onto a single-mode fiber at the beam waist, mode radius 1×, 1.5× and 0.5× the waist: coupling efficiency over the Fresnel transmission", "Mode mismatch: η = 4/(w₁/w₂ + w₂/w₁)² = 1, 0.852, 0.640 (lens aberrations and the overlap sampling: within 1e-3)", "max |Δ|", 0.0, e3, 1e-3, &format!("{:.5}, {:.5}, {:.5}.", eta(&f1), eta(&f2), eta(&f3)));
        let f4 = fc(json!({"mode_radius": w0, "defocus": d, "offset": [0.5 * w0, 0.0]}), xpol.clone());
        let th = 0.4 * lam / (pi * w0);
        let f5 = fc(json!({"mode_radius": w0, "defocus": d, "tilt_deg": [0.0, th.to_degrees()]}), xpol.clone());
        let e4 = (eta(&f4) - (-0.25f64).exp()).abs().max((eta(&f5) - (-0.16f64).exp()).abs());
        rep.add("FC-2", g, "Same, matched fiber moved sideways by half the mode radius, and tilted by 0.4 of the mode's divergence angle", "Offset: η = exp(−d²/w²) = 0.7788; tilt: η = exp(−θ²/θ₀²) = 0.8521, θ₀ = λ/(π w)", "max |Δ|", 0.0, e4, 1e-3, &format!("{:.5}, {:.5}.", eta(&f4), eta(&f5)));
        let a30 = 30f64.to_radians();
        let f6 = fc(json!({"mode_radius": w0, "defocus": d, "kind": "pm", "slow_axis_deg": 0.0}), json!({"jones": [[a30.cos(), 0.0], [a30.sin(), 0.0]]}));
        let per = f6["per_db"].as_f64().unwrap();
        let par = json!({"name": "p", "ambient": cst(1.0), "rows": [{"radius": -21.0, "conic": -1.0, "mirror": true, "thickness": -10.5, "material": cst(1.5), "semi_diameter": 30.0}, {"radius": null, "thickness": 0.0, "material": cst(1.0)}]});
        let pb = json!({"waist": 1.0, "start_z": -10.0});
        let gp = run_cmd(&json!({"cmd": "gaussian_beam", "prescription": par, "wl": 1.55, "beam": pb}));
        let fp = run_cmd(&json!({"cmd": "fiber_coupling", "prescription": par, "wl": 1.55, "beam": pb, "fiber": {"mode_radius": gp["image"]["waist"][0], "defocus": gp["image"]["waist_distance"][0]}, "n": 64}));
        rep.add("FC-4", g, "Paraboloidal mirror f = 10.5 mm, collimated beam w = 1 mm at 1.55 µm (focused NA ≈ 0.1), fiber mode matched to the Gaussian waist (w = 5.18 µm, SMF-28-like): coupling over the reflectance", "No aberration on axis: η = 1 (the paraxial waist and the sampling: within 0.5 %)", "", 1.0, eta(&fp), 5e-3, &format!("{:.5}.", eta(&fp)));
        rep.add("FC-3", g, "Same, polarization-maintaining fiber, light linearly polarized at 30° to the slow axis: polarization extinction ratio", "P_slow/P_fast = cot² 30° = 3: PER = 4.771 dB", "dB", 10.0 * 3f64.log10(), per, 1e-3, &format!("slow {:.5}, fast {:.5}.", f6["slow"].as_f64().unwrap(), f6["fast"].as_f64().unwrap()));
    }

    {
        let g = "Global optimization and compensators";
        let cat = |n: &str| json!({"Catalog": {"name": n}});
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let dbl = |g2: &str| json!({"name": "d", "ambient": cst(1.0), "rows": [{"radius": 61.47, "thickness": 6.0, "material": cat("N-BK7"), "semi_diameter": 12.7}, {"radius": -44.64, "thickness": 2.5, "material": cat(g2), "semi_diameter": 12.7}, {"radius": -129.94, "thickness": 95.0, "material": cst(1.0), "semi_diameter": 12.7}, {"radius": null, "thickness": 0.0, "material": cst(1.0)}]});
        let base = |p: Value| json!({"prescription": p, "wl": 0.5876, "wavelengths": [0.4861, 0.5876, 0.6563], "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0, "n": 7},
            "variables": [{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}, {"row": 2, "param": "curvature"}, {"row": 2, "param": "thickness"}], "operands": {"efl": {"value": 100.0, "weight": 10.0}}, "max_iter": 30});
        let mut q = base(dbl("N-SK16"));
        q["cmd"] = json!("global_optimize");
        q["starts"] = json!(0);
        let cands: Vec<Value> = ["N-BK7", "N-SK16", "N-F2", "N-SF11"].iter().map(|n| json!({"name": n, "material": cat(n)})).collect();
        q["glass"] = json!({"rows": [1], "candidates": cands});
        let r = run_cmd(&q);
        let mut lq = base(dbl("N-SK16"));
        lq["cmd"] = json!("optimize");
        let l = run_cmd(&lq);
        let picked = r["glass"][0]["name"].as_str().unwrap_or("").to_string();
        let (rg, rl) = (r["now"]["rms_um"].as_f64().unwrap_or(f64::NAN), l["now"]["rms_um"].as_f64().unwrap_or(f64::NAN));
        let ok = (picked == "N-F2" || picked == "N-SF11") && rg < rl / 10.0;
        rep.add("GO-1", g, "Cemented doublet started as two crowns (N-BK7 + N-SK16), EFL 100 mm, F, d, C light: glass substitution of the second element from N-BK7, N-SK16, N-F2, N-SF11 with re-optimization", "A flint is chosen and the polychromatic RMS spot falls at least tenfold (no crown pair can be achromatic)", "failures", 0.0, if ok { 0.0 } else { 1.0 }, 0.0, &format!("picked {picked}: RMS {rg:.3} µm against {rl:.3} µm with the crowns."));
        let mut mq = base(dbl("N-F2"));
        mq["cmd"] = json!("global_optimize");
        mq["starts"] = json!(6);
        mq["seed"] = json!(9);
        mq["spread"] = json!(1.5);
        let m = run_cmd(&mq);
        let mut lq2 = base(dbl("N-F2"));
        lq2["cmd"] = json!("optimize");
        let l2 = run_cmd(&lq2);
        // re-evaluate the reported variables with no iterations
        let mut p2 = dbl("N-F2");
        for v in m["variables"].as_array().unwrap() {
            let (row, x) = (v["row"].as_u64().unwrap() as usize, v["value"].as_f64().unwrap());
            if v["param"] == json!("curvature") { p2["rows"][row]["radius"] = json!(1.0 / x); } else { p2["rows"][row]["thickness"] = json!(x); }
        }
        let mut eq = base(p2);
        eq["cmd"] = json!("optimize");
        eq["max_iter"] = json!(0);
        let e = run_cmd(&eq);
        let (mg, ml, me) = (m["merit"].as_f64().unwrap(), l2["merit"].as_f64().unwrap(), e["merit_start"].as_f64().unwrap());
        let err = ((me - mg) / mg).abs() + if mg <= ml * (1.0 + 1e-9) { 0.0 } else { 1.0 };
        rep.add("GO-2", g, "Same doublet with N-F2, six random starts (spread 1.5): merit of the result against the local optimizer's, and the merit recomputed from the reported variables", "Never worse than the local optimum; the reported variables reproduce the reported merit", "relative Δ", 0.0, err, 1e-9, &format!("global {mg:.6}, local {ml:.6}, recomputed {me:.6}."));
        let s1 = json!({"name": "s", "ambient": cst(1.0), "rows": [{"radius": 51.68, "thickness": 5.0, "material": cat("N-BK7"), "semi_diameter": 12.0}, {"radius": null, "thickness": 96.6, "material": cst(1.0), "semi_diameter": 12.0}, {"radius": null, "thickness": 0.0, "material": cst(1.0)}]});
        let tq = json!({"cmd": "tolerance", "prescription": s1, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 6.0}, "n": 9,
            "tolerances": {"radius_frac": 0.01, "thickness_mm": 0.1, "decenter_mm": 0.0, "tilt_deg": 0.0, "index": 0.002, "coating_frac": 0.0}, "monte_carlo": {"trials": 0}});
        let mut a = tq.clone();
        a["compensator"] = json!("focus");
        let mut b = tq.clone();
        b["compensator"] = json!("none");
        b["compensators"] = json!([{"row": 1, "param": "thickness"}]);
        b["compensator_iter"] = json!(8);
        b["compensator_rays"] = json!(15);
        let (ra, rb) = (run_cmd(&a), run_cmd(&b));
        let find = |r: &Value, kind: &str, row: u64| r["perturbations"].as_array().unwrap().iter().find(|x| x["kind"] == json!(kind) && x["row"] == json!(row)).map(|x| x["worst"].as_f64().unwrap()).unwrap_or(f64::NAN);
        let mut e3: f64 = ((ra["nominal"].as_f64().unwrap() - rb["nominal"].as_f64().unwrap()) / ra["nominal"].as_f64().unwrap()).abs();
        for (k, row) in [("radius", 0u64), ("index", 0), ("thickness", 0)] {
            let (x, y) = (find(&ra, k, row), find(&rb, k, row));
            e3 = e3.max(((x - y) / x).abs());
        }
        rep.add("GO-3", g, "Tolerancing an f/8 N-BK7 singlet on axis (radius 1 %, thickness 0.1 mm, index 0.002) with the image distance as a re-optimized compensator, against the built-in best-focus compensator", "Both find the same focus: nominal and per-perturbation RMS changes agree (15 × 15 rays for the compensator against 9 × 9 over 99 % of the pupil: within 1e-3)", "max relative Δ", 0.0, e3, 1e-3, &format!("nominal {:.5} / {:.5} µm.", ra["nominal"].as_f64().unwrap(), rb["nominal"].as_f64().unwrap()));
    }

    {
        let g = "Element drawings and CAD export";
        let cat = |n: &str| json!({"Catalog": {"name": n}});
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let (r1, r2, t, sd) = (61.47f64, -44.64f64, 6.0f64, 12.7f64);
        let lens = json!({"name": "biconvex", "ambient": cst(1.0), "rows": [{"radius": r1, "thickness": t, "material": cat("N-BK7"), "semi_diameter": sd}, {"radius": r2, "thickness": 95.0, "material": cst(1.0), "semi_diameter": sd}, {"radius": null, "thickness": 0.0, "material": cst(1.0)}]});
        let s1 = r1 - (r1 * r1 - sd * sd).sqrt();
        let s2 = -(r2.abs() - (r2 * r2 - sd * sd).sqrt());
        let et = t + s2 - s1;
        let d = run_cmd(&json!({"cmd": "drawing", "prescription": lens, "wl": 0.5876}));
        let e0 = &d["elements"][0];
        let e1 = (e0["edge_thickness"].as_f64().unwrap() - et).abs().max((e0["sag_front"].as_f64().unwrap() - s1).abs()).max((e0["sag_back"].as_f64().unwrap() - s2).abs()).max((e0["center_thickness"].as_f64().unwrap() - t).abs());
        rep.add("CAD-1", g, "N-BK7 biconvex lens R₁ = 61.47, R₂ = −44.64 mm, 6 mm thick, ⌀ 25.4 mm: center and edge thickness and both sags on the drawing", "Sphere sags s = R − √(R² − r²): s₁ = 1.3262, s₂ = −1.8447, edge 2.8291 mm", "max |Δ| (mm)", 0.0, e1, 1e-9, &format!("edge {:.6} mm.", e0["edge_thickness"].as_f64().unwrap()));
        let cap = |r: f64, h: f64| std::f64::consts::PI * h * h * (3.0 * r.abs() - h) / 3.0;
        let v_exact = std::f64::consts::PI * sd * sd * et + cap(r1, s1) + cap(r2, s2.abs());
        let st = run_cmd(&json!({"cmd": "cad_export", "prescription": lens, "wl": 0.5876, "format": "stl", "segments": 720, "rings": 120}));
        let v = st["elements"][0]["volume_mm3"].as_f64().unwrap();
        rep.add("CAD-2", g, "Same lens exported as a closed STL mesh (720 × 120): enclosed volume", "Cylinder between the rims plus the two spherical caps, πr²·t_e + πh²(3R − h)/3 each", "relative Δ", 0.0, ((v - v_exact) / v_exact).abs(), 1e-4, &format!("{v:.3} mm³ against {v_exact:.3} mm³."));
        // STEP: every edge used twice with opposite orientations (a closed, orientable shell)
        let lens2 = json!({"name": "pair", "ambient": cst(1.0), "rows": [{"radius": r1, "thickness": t, "material": cat("N-BK7"), "semi_diameter": sd}, {"radius": r2, "thickness": 2.5, "material": cat("N-SF11"), "semi_diameter": 11.0}, {"radius": null, "thickness": 90.0, "material": cst(1.0), "semi_diameter": sd}, {"radius": null, "thickness": 0.0, "material": cst(1.0)}]});
        let sp = run_cmd(&json!({"cmd": "cad_export", "prescription": lens2, "wl": 0.5876, "format": "step", "edge_margin": 0.4}));
        let text = sp["text"].as_str().unwrap_or("");
        let mut uses: std::collections::BTreeMap<String, (i32, i32)> = Default::default();
        let mut faces = 0;
        for l in text.lines() {
            if l.contains("ADVANCED_FACE(") {
                faces += 1;
            }
            if let Some(i) = l.find("ORIENTED_EDGE('',*,*,#") {
                let rest = &l[i + 22..];
                let (id, tail) = rest.split_at(rest.find(',').unwrap_or(0));
                let e = uses.entry(id.to_string()).or_default();
                if tail.starts_with(",.T.") { e.0 += 1 } else { e.1 += 1 }
            }
        }
        let bad = uses.values().filter(|(a, b)| *a != 1 || *b != 1).count();
        let solids = text.matches("MANIFOLD_SOLID_BREP(").count();
        rep.add("CAD-3", g, "Cemented pair (N-BK7 biconvex ⌀ 25.4 + flat-backed N-SF11 ⌀ 22 mm, 0.4 mm edge margin) exported as STEP: topology", "Two solids; every edge used once in each direction (closed, orientable shells); faces: cap, annulus and cylinder per side", "edges used wrongly", 0.0, bad as f64, 0.0, &format!("{solids} solids, {faces} faces, {} edges.", uses.len()));
        // a beamsplitter cube: two prisms meeting on the 45° hypotenuse, each half the cube
        let sq = |h: f64| json!({"Rectangular": {"half_x": 12.0, "half_y": h}});
        let cube = json!({"name": "cube", "ambient": cst(1.0), "rows": [
            {"name": "Entrance", "radius": null, "thickness": 12.0, "material": cst(1.6), "aperture": sq(12.0)},
            {"name": "Hypotenuse", "radius": null, "thickness": 12.0, "material": cst(1.6), "tilt": [45.0, 0.0, 0.0], "aperture": sq(17.0)},
            {"name": "Exit", "radius": null, "thickness": 20.0, "material": cst(1.0), "aperture": sq(12.0)},
            {"radius": null, "thickness": 0.0, "material": cst(1.0), "aperture": {"Rectangular": {"half_x": 8.0, "half_y": 6.0}}}]});
        let cx = run_cmd(&json!({"cmd": "cad_export", "prescription": cube, "wl": 0.55, "format": "stl_binary"}));
        let vols: Vec<f64> = cx["bodies"].as_array().map(|a| a.iter().filter_map(|b| b["volume_mm3"].as_f64()).collect()).unwrap_or_default();
        let half = 24.0f64.powi(3) / 2.0;
        let dv = if vols.len() == 2 { vols.iter().map(|v| ((v - half) / half).abs()).fold(0.0, f64::max) } else { f64::INFINITY };
        rep.add("CAD-4", g, "24 mm beamsplitter cube (two n = 1.6 prisms, 45° hypotenuse, square apertures) exported as a binary STL mesh: volume of each prism", "Each prism is half the cube: 24³/2 = 6912 mm³", "relative Δ", 0.0, dv, 1e-9, &format!("{} bodies: {}.", vols.len(), vols.iter().map(|v| format!("{v:.6} mm³")).collect::<Vec<_>>().join(", ")));
        // Zemax: export then import must trace the same
        let ar = json!({"name": "AR", "items": [{"Layer": {"medium": {"Iso": cat("MgF2")}, "thickness": {"Qwot": {"at_um": 0.55}}, "label": ""}}]});
        let zp = json!({"name": "Asph doublet", "ambient": cst(1.0), "stop": 0, "rows": [
            {"name": "Crown front", "radius": 61.47, "conic": -0.5, "asphere": [1e-6, -2e-9], "thickness": 6.0, "material": cat("N-BK7"), "semi_diameter": 12.7, "coating": ar},
            {"name": "Cemented", "radius": -44.64, "thickness": 2.5, "material": cat("N-SF11"), "semi_diameter": 12.7},
            {"name": "Flint back", "radius": -129.9, "thickness": 20.0, "material": cst(1.0), "semi_diameter": 12.7},
            {"name": "Fold", "radius": null, "thickness": -40.0, "material": cst(1.5), "semi_diameter": 20.0, "mirror": true, "tilt": [45.0, 0.0, 0.0], "follow": "Fold"},
            {"name": "Plate", "radius": null, "thickness": -3.0, "material": cst(1.52), "semi_diameter": 10.0, "tilt": [0.0, 5.0, 0.0], "follow": "Tilt"},
            {"name": "Plate back", "radius": null, "thickness": -30.0, "material": cst(1.0), "semi_diameter": 10.0},
            {"name": "Image", "radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 5.0}]});
        let zsrc = json!({"kind": "collimated", "radius": 10.0, "fields": [[0.0, 0.0], [0.0, 2.0], [0.0, 3.0]]});
        let ex = run_cmd(&json!({"cmd": "export_zmx", "prescription": zp, "wl": 0.5876, "source": zsrc}));
        let im = run_cmd(&json!({"cmd": "import_zmx", "text": ex["text"], "coatings": [{"name": "AR", "coating": ar}]}));
        let spot = |p: &Value| run_cmd(&json!({"cmd": "spots", "prescription": p, "wl": 0.5876, "source": zsrc, "n": 7}));
        let (s0, s1) = (spot(&zp), spot(&im["prescription"]));
        let mut dz = 0.0f64;
        let f0 = s0["fields"].as_array().cloned().unwrap_or_default();
        let f1 = s1["fields"].as_array().cloned().unwrap_or_default();
        if f0.len() != 3 || f1.len() != 3 {
            dz = f64::INFINITY;
        }
        for (a, b) in f0.iter().zip(f1.iter()) {
            for k in 0..2 {
                dz = dz.max((a["centroid"][k].as_f64().unwrap_or(f64::NAN) - b["centroid"][k].as_f64().unwrap_or(0.0)).abs());
            }
            dz = dz.max((a["rms"].as_f64().unwrap_or(f64::NAN) - b["rms"].as_f64().unwrap_or(0.0)).abs());
        }
        rep.add("CAD-5", g, "Aspheric doublet with an AR coat, a 45° fold mirror and a tilted plate, three fields: written as a Zemax .zmx and read back", "Coordinate breaks reproduce the folds and tilts and the glasses keep n_d and V_d: the same spots (centroids and RMS radii)", "max |Δ| (mm)", 0.0, dz, 1e-9, &format!("{} surfaces written; RMS {:.6} / {:.6} / {:.6} mm.", ex["surfaces"], f0.first().and_then(|f| f["rms"].as_f64()).unwrap_or(f64::NAN), f0.get(1).and_then(|f| f["rms"].as_f64()).unwrap_or(f64::NAN), f0.get(2).and_then(|f| f["rms"].as_f64()).unwrap_or(f64::NAN)));
        // STEP of parts that are not coaxial lenses of revolution: topology of every shell
        let topo = |text: &str| -> (usize, usize, usize) {
            let mut uses: std::collections::BTreeMap<String, (i32, i32)> = Default::default();
            for l in text.lines() {
                if let Some(i) = l.find("ORIENTED_EDGE('',*,*,#") {
                    let rest = &l[i + 22..];
                    let (id, tail) = rest.split_at(rest.find(',').unwrap_or(0));
                    let e = uses.entry(id.to_string()).or_default();
                    if tail.starts_with(",.T.") { e.0 += 1 } else { e.1 += 1 }
                }
            }
            (uses.values().filter(|(a, b)| *a != 1 || *b != 1).count(), text.matches("MANIFOLD_SOLID_BREP(").count(), uses.len())
        };
        let cylp = json!({"name": "cyl", "ambient": cst(1.0), "rows": [
            {"radius": 40.0, "kind": "biconic", "radius_x": 1e18, "thickness": 5.0, "material": cat("N-BK7"), "aperture": {"Rectangular": {"half_x": 10.0, "half_y": 8.0}}},
            {"radius": null, "thickness": 40.0, "material": cst(1.0), "aperture": {"Rectangular": {"half_x": 10.0, "half_y": 8.0}}},
            {"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 5.0}]});
        let wedged = json!({"name": "wedged", "ambient": cst(1.0), "rows": [
            {"radius": 60.0, "thickness": 5.0, "material": cat("N-BK7"), "semi_diameter": 10.0},
            {"radius": null, "thickness": 40.0, "material": cst(1.0), "semi_diameter": 10.0, "tilt": [3.0, 0.0, 0.0]},
            {"radius": null, "thickness": 0.0, "material": cst(1.0)}]});
        let mut bad6 = 0usize;
        let mut note6 = vec![];
        for (nm, pp, margin) in [("cube", &cube, 0.0), ("cylindrical lens", &cylp, 0.0), ("wedged lens", &wedged, 0.7)] {
            let sx = run_cmd(&json!({"cmd": "cad_export", "prescription": pp, "wl": 0.55, "format": "step", "edge_margin": margin}));
            let (b, so, ne) = topo(sx["text"].as_str().unwrap_or(""));
            bad6 += b + if so == 0 { 1 } else { 0 };
            note6.push(format!("{nm}: {so} solid(s), {ne} edges"));
        }
        rep.add("CAD-6", g, "STEP of a beamsplitter cube (two prisms), a rectangular cylindrical lens (R = 40 mm) and a round lens with a 3° wedged back: topology", "Closed, orientable shells: every edge used once in each direction (plane faces exact, curved faces as interpolating B-splines); checked separately with Open CASCADE: valid solids, volumes 6912 + 6912 mm³ and 1514.147184 mm³ = 20·∫(5 − 40 + √(1600 − y²)) dy", "edges used wrongly", 0.0, bad6 as f64, 0.0, &format!("{}.", note6.join("; ")));
        // flat-faced prisms built from their optical planes, and the exact (profile-integrated) volume of a lens
        let th = 54.6f64.to_radians();
        let (l1, dd) = (10.0 * th.tan(), 20.0 * th.tan());
        let rw = |t: f64, m: Value, sd: f64, tilt: f64, fold: bool| json!({"radius": null, "thickness": t, "material": m, "semi_diameter": sd, "tilt": [tilt, 0.0, 0.0], "follow": if fold { "Fold" } else { "None" }});
        let rap = json!({"name": "prism", "ambient": cst(1.0), "rows": [rw(10.0, cat("N-BK7"), 10.0, 0.0, false), rw(-10.0, cst(1.0), 14.0, 45.0, true), rw(-15.0, cst(1.0), 10.0, 0.0, false), rw(0.0, cst(1.0), 8.0, 0.0, false)]});
        let rhomb = json!({"name": "rhomb", "ambient": cst(1.0), "rows": [rw(l1, cst(1.51), 10.0, 0.0, false), rw(-dd, cst(1.0), 30.0, 54.6, true), rw(l1, cst(1.0), 30.0, -54.6, true), rw(15.0, cst(1.0), 10.0, 0.0, false), rw(0.0, cst(1.0), 10.0, 0.0, false)]});
        let vol = |pr: &Value| run_cmd(&json!({"cmd": "cad_export", "prescription": pr, "wl": 0.55, "format": "step"}))["elements"][0]["volume_mm3"].as_f64().unwrap_or(f64::NAN);
        let (va, vr) = (vol(&rap), vol(&rhomb));
        let vr_exact = 400.0 * (2.0 * l1 + dd * (std::f64::consts::PI - 2.0 * th).cos());
        let d7 = ((va - 4000.0) / 4000.0).abs().max(((vr - vr_exact) / vr_exact).abs());
        rep.add("CAD-7", g, "Right-angle prism (20 mm legs, TIR hypotenuse) and Fresnel rhomb (n = 1.51, 20 × 20 mm ends, faces at 54.6°) written as STEP solids from their optical planes: volume", "Triangular prism 20³/2 = 4000 mm³; rhomb 20·20·(2L₁ + D·cos(180° − 2θ)) with L₁ = 10·tan θ, D = 20·tan θ", "relative Δ", 0.0, d7, 1e-9, &format!("{va:.6} and {vr:.6} mm³ (rhomb exact {vr_exact:.6})."));
        let ve = run_cmd(&json!({"cmd": "cad_export", "prescription": lens, "wl": 0.5876, "format": "step"}))["elements"][0]["volume_mm3"].as_f64().unwrap_or(f64::NAN);
        rep.add("CAD-8", g, "The CAD-2 lens written as STEP: volume reported from its profile (Pappus, Simpson's rule)", "πr²·t_e + πh²(3R − h)/3 for each cap", "relative Δ", 0.0, ((ve - v_exact) / v_exact).abs(), 1e-9, &format!("{ve:.6} mm³ against {v_exact:.6} mm³."));
    }

    {
        let g = "Surface modes and Monte Carlo stray light";
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let row = |r: Value, t: f64, m: Value, sd: f64, extra: Value| { let mut o = json!({"radius": r, "thickness": t, "material": m, "semi_diameter": sd}); for (k, v) in extra.as_object().unwrap() { o[k] = v.clone(); } o };
        // pass-through dummy and absorbing stop in the sequential tracer
        let lens = |extra: Vec<Value>| { let mut rows = vec![row(json!(50.0), 5.0, cst(1.5), 10.0, json!({}))]; rows.extend(extra); rows.push(row(Value::Null, 40.0, cst(1.0), 10.0, json!({}))); rows.push(row(Value::Null, 0.0, cst(1.0), 10.0, json!({}))); json!({"name": "m", "ambient": cst(1.0), "rows": rows}) };
        let land = |p: Value| { let r = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [0.0, 4.0, -5.0], "k": [0.0, 0.0, 1.0]}})); let h = r["hits"].as_array().unwrap(); (h[h.len() - 1]["r"][1].as_f64().unwrap(), r["status"].clone(), h.len()) };
        let (y0, _, n0) = land(lens(vec![]));
        let (y1, _, n1) = land(lens(vec![row(json!(-7.0), 0.0, cst(2.3), 10.0, json!({"surface_mode": "pass"}))]));
        let (_, st2, _) = land(lens(vec![row(Value::Null, 0.0, cst(1.5), 10.0, json!({"surface_mode": "absorb"}))]));
        let ok = (y1 - y0).abs() < 1e-12 && n1 == n0 && st2 == json!("absorbed");
        rep.add("MODE-1", g, "Sequential tracer: a dummy row (R = −7 mm, n = 2.3) set to pass, and a flat set to absorb, inside a singlet's glass", "The dummy changes nothing (same landing point and hit count); the absorbing surface stops the ray", "failures", 0.0, if ok { 0.0 } else { 1.0 }, 0.0, &format!("Δy = {:.2e} mm, status {}.", (y1 - y0).abs(), st2));
        let win = |m1: &str, m2: &str| json!({"name": "w", "ambient": cst(1.0), "rows": [row(Value::Null, 5.0, cst(1.5), 10.0, json!({"surface_mode": m1})), row(Value::Null, 20.0, cst(1.0), 10.0, json!({"surface_mode": m2})), row(Value::Null, 0.0, cst(1.0), 10.0, json!({}))]});
        let sp = run_cmd(&json!({"cmd": "split", "prescription": win("refract", "refract"), "wl": 0.55, "ray": {"r": [0.0, 1.0, -5.0], "k": [0.0, 0.0, 1.0]}, "threshold": 1e-12}));
        let nb = sp["rays"][0]["branches"].as_array().unwrap().len();
        let det = sp["totals"]["detected"].as_f64().unwrap();
        let tt = 1.0 - 0.04;
        rep.add("MODE-2", g, "Uncoated window (n = 1.5) with both faces set to refract only, normal incidence: polarization ray splitting", "One branch, T² = 0.9216 detected (the reflected light is discarded)", "", tt * tt, det, 1e-12, &format!("{nb} branch(es)."));
        // Monte Carlo: conservation in a lossless window, ghost and direct fractions
        let mc = run_cmd(&json!({"cmd": "nsc_trace", "prescription": win("split", "split"), "wl": 0.55, "sources": [{"kind": "collimated", "radius": 3.0, "position": [0.0, 0.0, -5.0], "rays": 200000}], "seed": 7, "paths": 0}));
        let tot = &mc["totals"];
        let sum = tot["detected"].as_f64().unwrap() + tot["absorbed"].as_f64().unwrap() + tot["escaped"].as_f64().unwrap() + tot["lost"].as_f64().unwrap() + tot["surface_loss"].as_f64().unwrap();
        rep.add("NSC-1", g, "Monte Carlo, 200 000 rays through a lossless uncoated window: detected + escaped + absorbed + lost + losses", "Each ray keeps the power of all the waves at every interface: equals the launched power", "", 1.0, sum, 1e-9, "");
        let d0 = &mc["detectors"][0];
        let r = 0.04f64;
        let ghost_x = tt * tt * r * r / (1.0 - r * r);
        let (dir, gh) = (d0["direct"].as_f64().unwrap(), d0["ghost"].as_f64().unwrap());
        let sig = (ghost_x * (1.0 - ghost_x) / 200000.0).sqrt();
        let e4 = ((gh - ghost_x) / sig).abs();
        rep.add("NSC-2", g, "Same: power on the detector by path — direct (T T) and ghosts (T R R T and higher)", "Ghosts: T²R²/(1 − R²) = 1.477e-3; within 4 standard deviations of the sampling", "σ", 0.0, e4, 4.0, &format!("direct {dir:.5}, ghost {gh:.3e} (expected {:.5} and {ghost_x:.3e}).", tt * tt));
        // Lambertian emitter onto a circular detector
        let (a, d) = (5.0f64, 12.0f64);
        let lp = json!({"name": "l", "ambient": cst(1.0), "rows": [row(Value::Null, 0.0, cst(1.0), a, json!({}))]});
        let lm = run_cmd(&json!({"cmd": "nsc_trace", "prescription": lp, "wl": 0.55, "sources": [{"kind": "lambertian", "radius": 0.01, "position": [0.0, 0.0, -d], "rays": 200000}], "seed": 3, "paths": 0}));
        let f = lm["totals"]["detected"].as_f64().unwrap();
        let fx = a * a / (a * a + d * d);
        let s5 = ((f - fx) / (fx * (1.0 - fx) / 200000.0).sqrt()).abs();
        rep.add("NSC-3", g, "Small Lambertian emitter 12 mm in front of a detector of radius 5 mm: fraction of the power received", "Lambertian into a cone: sin²θ = a²/(a² + d²) = 0.1479; within 4 σ", "σ", 0.0, s5, 4.0, &format!("{f:.5} (expected {fx:.5})."));
        // absorbing baffle disk in a point-source cone
        let bp = json!({"name": "b", "ambient": cst(1.0), "rows": [row(Value::Null, 10.0, cst(1.0), 2.0, json!({"surface_mode": "absorb"})), row(Value::Null, 0.0, cst(1.0), 50.0, json!({}))]});
        let bm = run_cmd(&json!({"cmd": "nsc_trace", "prescription": bp, "wl": 0.55, "sources": [{"kind": "point", "cone_deg": 30.0, "position": [0.0, 0.0, -10.0], "rays": 200000}], "seed": 11, "paths": 0}));
        let fa = bm["totals"]["absorbed"].as_f64().unwrap();
        let th = (2.0f64 / 10.0).atan();
        let fax = (1.0 - th.cos()) / (1.0 - 30f64.to_radians().cos());
        let s6 = ((fa - fax) / (fax * (1.0 - fax) / 200000.0).sqrt()).abs();
        rep.add("NSC-4", g, "Point source filling a 30° cone, absorbing disk of radius 2 mm at 10 mm: power absorbed", "Solid-angle fraction (1 − cos θ_disk)/(1 − cos 30°) = 0.1460; within 4 σ", "σ", 0.0, s6, 4.0, &format!("{fa:.5} (expected {fax:.5})."));
    }

    {
        let g = "Inverse illumination design";
        let bk = json!({"Catalog": {"name": "N-BK7"}});
        let l = run_cmd(&json!({"cmd": "illum_design", "kind": "lens", "material": bk, "max_angle_deg": 40.0, "inner_radius_mm": 5.0, "vertex_mm": 10.0, "target": {"distance_mm": 500.0, "radius_mm": 150.0, "profile": "uniform"}, "verify_rays": 200000}));
        let cv = l["verify"]["uniformity_cv"].as_f64().unwrap();
        rep.add("ILL-1", g, "Freeform N-BK7 lens for a Lambertian LED (±40°) onto a uniform 300 mm disk 500 mm away; designed by energy mapping, fitted with an asphere, then traced by Monte Carlo (200 000 rays, Fresnel losses included)", "Uniform irradiance: coefficient of variation over the inner 80 % of the disk at the Monte Carlo noise (≈ 1–2 %)", "CV", 0.0, cv, 0.04, &format!("CV {:.2} %; profile fit RMS {:.2e} mm; {:.1} % of the light on the target.", 100.0 * cv, l["fit_rms_mm"].as_f64().unwrap(), 100.0 * l["verify"]["inside_target"].as_f64().unwrap()));
        let r = run_cmd(&json!({"cmd": "illum_design", "kind": "reflector", "source": {"intensity": "isotropic"}, "max_angle_deg": 100.0, "vertex_mm": 15.0, "target": {"distance_mm": 1000.0, "radius_mm": 200.0, "profile": "uniform"}, "verify_rays": 200000}));
        let cv2 = r["verify"]["uniformity_cv"].as_f64().unwrap();
        rep.add("ILL-2", g, "Freeform aluminum reflector for an isotropic lamp (0–100° from the axis) onto a uniform 400 mm disk 1 m away", "Uniform irradiance to the Monte Carlo noise", "CV", 0.0, cv2, 0.04, &format!("CV {:.2} %; {:.1} % on the target (aluminum reflectance about 92 %).", 100.0 * cv2, 100.0 * r["verify"]["inside_target"].as_f64().unwrap()));
        let ga = run_cmd(&json!({"cmd": "illum_design", "kind": "lens", "material": bk, "max_angle_deg": 35.0, "inner_radius_mm": 4.0, "vertex_mm": 8.0, "target": {"distance_mm": 400.0, "radius_mm": 120.0, "profile": "gaussian", "sigma_mm": 50.0}, "verify_rays": 200000}));
        let rad = ga["verify"]["radial"].as_array().unwrap();
        let e0 = rad[0][1].as_f64().unwrap().max(rad[1][1].as_f64().unwrap() * (rad[1][0].as_f64().unwrap().powi(2) / 5000.0).exp());
        let mut worst = 0.0f64;
        for b in rad.iter() {
            let (rr, ev) = (b[0].as_f64().unwrap(), b[1].as_f64().unwrap());
            if rr > 15.0 && rr < 100.0 {
                let want = (-(rr * rr) / 5000.0).exp();
                let got = ev / e0;
                worst = worst.max((got - want).abs());
            }
        }
        rep.add("ILL-3", g, "Lens for a Gaussian spot (σ = 50 mm at 400 mm) from a Lambertian LED: traced irradiance between 15 and 100 mm from the center, normalized at the center", "E(ρ)/E(0) = exp(−ρ²/2σ²), to the Monte Carlo noise", "max |Δ|", 0.0, worst, 0.08, "");
    }

    {
        let g = "Measured sources: IES, EULUMDAT, ray files";
        let cos = |a: f64| a.to_radians().cos();
        let v: Vec<f64> = (0..19).map(|k| 5.0 * k as f64).collect();
        let mut ies = format!("IESNA:LM-63-2002\n[LUMINAIRE] Lambertian test\nTILT=NONE\n1 -1 1 {} 1 1 2 0 0 0\n1 1 0\n", v.len());
        ies += &v.iter().map(|a| format!("{a}")).collect::<Vec<_>>().join(" ");
        ies += "\n0\n";
        ies += &v.iter().map(|a| format!("{:.6}", 1000.0 * cos(*a))).collect::<Vec<_>>().join(" ");
        let li = run_cmd(&json!({"cmd": "parse_ies", "text": ies}));
        let lm = li["lumens"].as_f64().unwrap();
        rep.add("LUM-1", g, "IES LM-63 file of a Lambertian emitter, I = 1000 cd · cos γ in 5° steps: total flux from the table", "π · 1000 lm = 3141.59 lm (cell integration converges as the step²)", "relative Δ", std::f64::consts::PI * 1000.0, lm, 1e-6, "");
        let mut ldt: Vec<String> = ["Polartrace", "1", "1", "1", "0", "19", "5", "report", "Lambertian LDT", "1", "x.ldt", "date", "100", "100", "10", "100", "100", "0", "0", "0", "0", "100", "100", "1.0", "0", "1", "1", "LED", "1000", "4000", "80", "10"].iter().map(|s| s.to_string()).collect();
        ldt.extend((0..10).map(|_| "1".to_string()));
        ldt.push("0".into());
        ldt.extend(v.iter().map(|a| format!("{a}")));
        ldt.extend(v.iter().map(|a| format!("{:.6}", 1000.0 * cos(*a))));
        let ld = run_cmd(&json!({"cmd": "parse_ldt", "text": ldt.join("\n")}));
        let dmax = (0..19).map(|k| (ld["candela"][0][k].as_f64().unwrap() - li["candela"][0][k].as_f64().unwrap()).abs()).fold(0.0, f64::max);
        rep.add("LUM-2", g, "The same distribution as a EULUMDAT file (rotational symmetry, 1000 lm lamp, values in cd/klm)", "Identical intensity table to the IES file", "max |ΔI| (cd)", 0.0, dmax, 1e-9, "");
        // asymmetric luminaire, Monte Carlo: flux per C-sector against the analytic I = cos γ (1 + ½ cos C)
        let hs: Vec<f64> = (0..37).map(|k| 5.0 * k as f64).collect();
        let mut t2 = format!("IESNA:LM-63-2002\nTILT=NONE\n1 -1 1 19 37 1 2 0 0 0\n1 1 0\n{}\n{}\n", v.iter().map(|a| format!("{a}")).collect::<Vec<_>>().join(" "), hs.iter().map(|a| format!("{a}")).collect::<Vec<_>>().join(" "));
        for c in &hs {
            t2 += &v.iter().map(|a| format!("{:.6}", 1000.0 * cos(*a) * (1.0 + 0.5 * cos(*c)))).collect::<Vec<_>>().join(" ");
            t2 += "\n";
        }
        let asym = run_cmd(&json!({"cmd": "parse_ies", "text": t2}));
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let empty = json!({"name": "empty space", "ambient": cst(1.0), "rows": [{"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 1.0}]});
        let o = run_cmd(&json!({"cmd": "nsc_trace", "prescription": empty, "wl": 0.555, "seed": 2, "paths": 0, "sources": [{"kind": "luminaire", "luminaire": asym, "position": [0, 0, -50], "direction": [0, 0, 1], "rays": 240000, "power": 1.0}], "far_field": {"kind": "angular", "v_step_deg": 10.0, "h_step_deg": 30.0}}));
        let ff = &o["far_field"];
        let (vd, inten) = (ff["v_deg"].as_array().unwrap(), ff["intensity"].as_array().unwrap());
        let mut worst = 0.0f64;
        for m in 0..12 {
            let mut fl = 0.0;
            for k in 0..vd.len() {
                let vk = vd[k].as_f64().unwrap();
                let (lo, hi) = ((vk - 5.0).max(0.0).to_radians(), (vk + 5.0).min(180.0).to_radians());
                fl += inten[m][k].as_f64().unwrap() * 30f64.to_radians() * (lo.cos() - hi.cos());
            }
            let (c0, c1) = ((30.0 * m as f64 - 15.0).to_radians(), (30.0 * m as f64 + 15.0).to_radians());
            let want = 0.5 * ((c1 - c0) + 0.5 * (c1.sin() - c0.sin())) / std::f64::consts::PI;
            worst = worst.max((fl - want).abs() / want);
        }
        rep.add("LUM-3", g, "Asymmetric luminaire I = 1000 cd · cos γ (1 + ½ cos C), bilateral IES file in 5° steps, sampled by Monte Carlo (240 000 rays): fraction of the flux in each 30° C-sector", "Analytic: [ΔC + ½(sin C₁ − sin C₀)] / 2π per sector; within Monte Carlo noise (σ ≈ 0.7 %)", "max relative Δ", 0.0, worst, 0.03, "");
        let rt = run_cmd(&json!({"cmd": "parse_ies", "text": ff["ies"].as_str().unwrap()}));
        let (a, b) = (ff["candela"].as_array().unwrap(), rt["candela"].as_array().unwrap());
        let mut dd = 0.0f64;
        for m in 0..a.len() {
            for k in 0..vd.len() {
                dd = dd.max((a[m][k].as_f64().unwrap() - b[m][k].as_f64().unwrap()).abs());
            }
        }
        rep.add("LUM-4", g, "The traced far field written as an LM-63-2002 file and read back", "The same candela table, to the file's 3 decimals", "max |ΔI| (cd)", 0.0, dd, 5e-4 + 1e-9, "");
        let box2 = json!({"name": "detector", "ambient": cst(1.0), "rows": [{"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 10.0}]});
        let r = run_cmd(&json!({"cmd": "nsc_trace", "prescription": box2, "wl": 0.55, "seed": 1, "paths": 0, "sources": [{"kind": "rays", "rays_list": [[0, 0, 0, 0, 0, 1, 1.0, 0.55], [3, 0, 0, 0, 0, 1, 2.0, 0.55]], "position": [0, 0, -5], "power": 3.0}], "detectors": [{"row": 0, "nx": 10, "half_x": 5.0, "half_y": 5.0}]}));
        let d0 = &r["detectors"][0];
        rep.add("LUM-5", g, "Ray file of two rays (powers 1 and 2, at x = 0 and 3 mm) onto a detector, 3 W in all", "All 3 W detected, centroid at x = (0·1 + 3·2)/3 = 2 mm", "max |Δ|", 0.0, (d0["power"].as_f64().unwrap() - 3.0).abs().max((d0["centroid"][0].as_f64().unwrap() - 2.0).abs()), 1e-12, "");
    }

    {
        let g = "Diffractive surfaces and metasurfaces";
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let pi = std::f64::consts::PI;
        let doe = |ph: Value| json!({"name": "doe", "ambient": cst(1.0), "rows": [{"name": "DOE", "radius": null, "thickness": 100.0, "material": cst(1.0), "semi_diameter": 10.0,
            "grating": {"period_um": 1.0, "order": 1, "model": "ideal", "phase": ph}}, {"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 10.0}]});
        let a1 = -pi * 100.0 / (0.00055 * 100.0);
        let p = doe(json!({"kind": "radial", "coeffs": [a1], "norm_radius": 10.0, "design_um": 0.55}));
        let mut worst = 0.0f64;
        for wl in [0.45, 0.55, 0.65] {
            let f = run_cmd(&json!({"cmd": "first_order", "prescription": p, "wl": wl}))["efl"].as_f64().unwrap();
            worst = worst.max((f - 100.0 * 0.55 / wl).abs() / (100.0 * 0.55 / wl));
        }
        rep.add("DOE-1", g, "Diffractive lens (Binary-2 phase a₁ρ², f = 100 mm at 550 nm), first order, at 450, 550 and 650 nm", "f(λ) = f₀·λ₀/λ", "max relative Δ", 0.0, worst, 1e-9, "");
        let h = doe(json!({"kind": "hyperbolic", "focal_mm": 100.0, "design_um": 0.55}));
        let sp = run_cmd(&json!({"cmd": "spots", "prescription": h, "wl": 0.55, "source": {"kind": "collimated", "radius": 9.0, "n": 11, "fields": [[0, 0]]}}));
        rep.add("DOE-2", g, "Hyperbolic-phase metalens, f = 100 mm, NA 0.09, at its design wavelength: RMS spot at the focus (real rays)", "Aberration-free on axis: 0", "RMS (mm)", 0.0, sp["fields"][0]["rms"].as_f64().unwrap(), 1e-12, "");
        let kin = doe(json!({"kind": "hyperbolic", "focal_mm": 100.0, "design_um": 0.55, "efficiency": "kinoform"}));
        let mut we = 0.0f64;
        for wl in [0.45, 0.5, 0.65, 0.8] {
            let t = run_cmd(&json!({"cmd": "trace", "prescription": kin, "wl": wl, "source": {"kind": "collimated", "radius": 1.0, "n": 1, "fields": [[0, 0]], "pattern": "grid"}}))["rays"][0]["transmission"].as_f64().unwrap();
            let x = 0.55 / wl - 1.0;
            we = we.max((t - ((pi * x).sin() / (pi * x)).powi(2)).abs());
        }
        rep.add("DOE-3", g, "Kinoform blazed for the first order at 550 nm: power in the first order at 450, 500, 650 and 800 nm", "Scalar theory: η = sinc²(λ₀/λ − 1) (Swanson 1989)", "max |Δη|", 0.0, we, 1e-12, "");
        // bulk absorption (Beer–Lambert) along a tilted path in a slab
        {
            let slab = |k: f64| json!({"name": "slab", "ambient": cst(1.0), "rows": [{"name": "front", "radius": null, "thickness": 10.0, "material": {"Constant": {"n": 1.5, "k": k}}, "semi_diameter": 20.0},
                {"name": "back", "radius": null, "thickness": 5.0, "material": cst(1.0), "semi_diameter": 20.0}]});
            let (kap, wl) = (2e-6, 0.5);
            let th: f64 = 30.0;
            let src = json!({"kind": "collimated", "radius": 0.1, "n": 1, "fields": [[0, th]], "pattern": "grid"});
            let t = |k: f64| run_cmd(&json!({"cmd": "trace", "prescription": slab(k), "wl": wl, "source": src}))["rays"][0]["transmission"].as_f64().unwrap();
            let ratio = t(kap) / t(0.0);
            let ct = (1.0 - (th.to_radians().sin() / 1.5).powi(2)).sqrt();
            let want = (-4.0 * pi * kap * 10.0e3 / (wl * ct)).exp();
            rep.add("ABS-1", g, "10 mm slab, n = 1.5 + 2·10⁻⁶ i, 500 nm, ray at 30°: transmission with κ over transmission with κ = 0", "Beer–Lambert internal transmittance exp(−4πκL/λ) over the refracted path L = d/cos θ′ = 10.607 mm: 0.58676", "ratio", want, ratio, 1e-4, "The small residual is the change of the Fresnel coefficients with κ.");
        }
        // scattered light loses the depolarized fraction of its polarization
        {
            let g = "Scatter in ghost analysis";
            let win = |d: f64| json!({"name": "w", "ambient": cst(1.0), "rows": [{"name": "front", "radius": null, "thickness": 5.0, "material": cst(1.5), "semi_diameter": 12.0, "scatter": {"model": "lambertian", "tis": 0.01, "side": "reflect", "rings": 2, "azimuths": 4, "depolarization": d}},
                {"name": "back", "radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 12.0}]});
            let run = |d: f64| run_cmd(&json!({"cmd": "split", "prescription": win(d), "wl": 0.55, "ray": {"r": [0.0, 0.0, -5.0], "k": [0.0, 0.1, 1.0]}, "threshold": 1e-9, "polarization": {"jones": [[0.6, 0.0], [0.0, 0.8]]}}));
            let (a, b) = (run(0.0), run(0.3));
            let br = |v: &Value| v["rays"][0]["branches"].as_array().cloned().unwrap_or_default();
            let (ba, bb) = (br(&a), br(&b));
            let mut worst = 0.0f64;
            let mut n = 0;
            for (x, y) in ba.iter().zip(bb.iter()) {
                let d = y["depolarized"].as_f64().unwrap_or(0.0);
                if d > 0.0 {
                    n += 1;
                    worst = worst.max((y["dop"].as_f64().unwrap() - (1.0 - d) * x["dop"].as_f64().unwrap()).abs());
                }
            }
            if n == 0 {
                worst = f64::NAN;
            }
            rep.add("SCT-4", g, "Lambertian scatter with depolarization D = 0.3 on a window, elliptical input: degree of polarization of every scattered branch", "A fraction D becomes unpolarized: DOP = (1 − D)·DOP without depolarization", "max |ΔDOP|", 0.0, worst, 1e-12, &format!("{n} scattered branches."));
        }
        // coating thickness falling off across a curved surface
        {
            let g = "Thin-film coating designer";
            let film = |d: f64| json!({"name": "MgF2", "items": [{"Layer": {"medium": {"Iso": cst(1.38)}, "thickness": {"Nm": d}, "label": ""}}]});
            let p = json!({"name": "dome", "ambient": cst(1.0), "rows": [{"name": "front", "radius": 20.0, "thickness": 5.0, "material": cst(1.52), "semi_diameter": 15.0, "coating": film(100.0), "coating_taper": {"power": 1.0}},
                {"name": "back", "radius": null, "thickness": 0.0, "material": cst(1.52), "semi_diameter": 15.0}]});
            let rt = run_cmd(&json!({"cmd": "ray_table", "prescription": p, "wl": 0.55, "source": {"kind": "list", "rays": [{"r": [0.0, 10.0, -5.0], "k": [0.0, 0.0, 1.0]}]}}));
            let cols = rt["columns"].as_array().unwrap();
            let ci = cols.iter().position(|c| c == "transmission").unwrap();
            let t_ray = rt["rows"][0][ci].as_f64().unwrap();
            let d = 100.0 * (30f64).to_radians().cos();
            let sc = run_cmd(&json!({"cmd": "coating_scan", "coating": film(d), "n_in": cst(1.0), "n_out": cst(1.52), "scan": "angle", "from": 30.0, "to": 30.0, "steps": 1, "wl": 0.55}));
            let want = 0.5 * (sc["ts"][0].as_f64().unwrap() + sc["tp"][0].as_f64().unwrap());
            rep.add("CDS-4", g, "100 nm MgF₂ layer (n = 1.38) on a 20 mm radius n = 1.52 surface whose film thins as cos θ; ray at 10 mm height (local slope and incidence 30°), 550 nm: transmittance at the surface", "Flat-film calculation of an 86.603 nm layer at 30° (coating scan), unpolarized", "|ΔT|", want, t_ray, 1e-12, "");
        }
        // gradient-index media
        {
            let g = "Gradient-index media";
            let (n0, gg) = (1.6, 0.3);
            let l = pi / (2.0 * gg);
            let rod = json!({"name": "rod", "ambient": cst(1.0), "rows": [{"name": "front", "radius": null, "thickness": l, "material": cst(n0), "semi_diameter": 1.0, "grin": {"nr2": -n0 * gg * gg / 2.0}},
                {"name": "back", "radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 1.0}]});
            let fo = run_cmd(&json!({"cmd": "first_order", "prescription": rod, "wl": 0.55}));
            let efl = fo["efl"].as_f64().unwrap();
            let want = 1.0 / (n0 * gg);
            rep.add("GRIN-1", g, "Quarter-pitch GRIN rod, n(r) = 1.6·(1 − g²r²/2), g = 0.3 /mm, length π/(2g) = 5.236 mm, flat faces: EFL from real rays", "Paraxial GRIN matrix: EFL = 1/(n₀g) = 2.0833 mm, focus on the back face", "relative Δ EFL", 0.0, (efl - want).abs() / want, 1e-7, &format!("BFL {:.2e} mm.", fo["bfl"].as_f64().unwrap()));
            let ax = json!({"name": "axial", "ambient": cst(1.0), "rows": [{"name": "front", "radius": null, "thickness": 10.0, "material": cst(1.5), "semi_diameter": 5.0, "grin": {"nz1": 0.01, "nz2": -2e-4}},
                {"name": "back", "radius": null, "thickness": 1.0, "material": cst(1.0), "semi_diameter": 5.0}]});
            let rt = run_cmd(&json!({"cmd": "ray_table", "prescription": ax, "wl": 0.55, "source": {"kind": "collimated", "radius": 1.0, "n": 1, "fields": [[0, 0]], "pattern": "grid"}}));
            let cols = rt["columns"].as_array().unwrap();
            let ci = cols.iter().position(|c| c == "opl_mm").unwrap();
            let opl = rt["rows"][1][ci].as_f64().unwrap() - rt["rows"][0][ci].as_f64().unwrap();
            let want = 1.5 * 10.0 + 0.01 * 100.0 / 2.0 - 2e-4 * 1000.0 / 3.0;
            rep.add("GRIN-2", g, "10 mm of an axial gradient n(z) = 1.5 + 0.01z − 2·10⁻⁴z², ray along the axis: optical path between the faces", "∫n dz = 15.4333 mm", "|Δ| (mm)", want, opl, 1e-9, "");
        }
        let bk = json!({"Catalog": {"name": "N-BK7"}});
        let n = |wl: f64| run_cmd(&json!({"cmd": "material", "material": bk, "from": wl, "to": wl, "steps": 1}))["n"][0].as_f64().unwrap();
        let (nd, nf, nc) = (n(0.5876), n(0.4861), n(0.6563));
        let (vr, vd) = ((nd - 1.0) / (nf - nc), 0.5876 / (0.4861 - 0.6563));
        let (pr, pd) = (0.01 * vr / (vr - vd), -0.01 * vd / (vr - vd));
        let a1h = -pi * 12.5 * 12.5 / (0.5876e-3 / pd);
        let hyb = |with: bool| {
            let mut r = vec![json!({"radius": (nd - 1.0) / pr, "thickness": 4.0, "material": bk, "semi_diameter": 12.5}), json!({"radius": null, "thickness": 95.0, "material": cst(1.0), "semi_diameter": 12.5}), json!({"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 5.0})];
            if with {
                r[1]["grating"] = json!({"period_um": 1.0, "order": 1, "model": "ideal", "phase": {"kind": "radial", "coeffs": [a1h], "norm_radius": 12.5, "design_um": 0.5876}});
            }
            json!({"name": "hybrid", "ambient": cst(1.0), "rows": r})
        };
        let lca = |p: &Value| {
            let f = |wl: f64| run_cmd(&json!({"cmd": "first_order", "prescription": p, "wl": wl}))["efl"].as_f64().unwrap();
            (f(0.4861) - f(0.6563)) / f(0.5876)
        };
        let (l0, l1) = (lca(&hyb(false)), lca(&hyb(true)));
        rep.add("DOE-4", g, "Hybrid achromat: N-BK7 plano-convex singlet with a diffractive surface on its flat side, powers split by the Abbe numbers (V_BK7 = 64.1, V_diffractive = −3.45)", "Thin-lens achromat: f_F = f_C (thickness leaves a small residue); the singlet alone has f_F − f_C ≈ −f/V", "|f_F − f_C| / f", 0.0, l1.abs(), 1e-3, &format!("Hybrid {l1:.2e}, singlet {l0:.2e}."));
    }

    {
        let g = "Schematic eye and eye box";
        let e0 = run_cmd(&json!({"cmd": "eye_rows", "accommodation_d": 0.0, "wl": 0.5893}));
        rep.add("EYE-1", g, "Navarro / Escudero-Sanz schematic eye, unaccommodated, at 589 nm", "Equivalent power 60.42 D (Escudero-Sanz & Navarro 1999), to ±0.05 D", "|Δ| (D)", 60.42, e0["power_d"].as_f64().unwrap(), 0.05, &format!("{:.3} D, f = {:.3} mm.", e0["power_d"].as_f64().unwrap(), e0["efl_mm"].as_f64().unwrap()));
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let mut r = vec![json!({"radius": null, "thickness": 5.0, "material": cst(1.0), "semi_diameter": 8.0})];
        r.extend(eye::rows(0.0, 4.0));
        let fo = run_cmd(&json!({"cmd": "first_order", "prescription": {"name": "eye", "ambient": cst(1.0), "rows": r}, "wl": 0.5876}));
        rep.add("EYE-2", g, "The same eye: paraxial focus of a distant object relative to the retina", "Emmetropic: on the retina", "|Δ| (mm)", 0.0, fo["bfl"].as_f64().unwrap(), 1e-3, "");
        let none = json!({"name": "none", "ambient": cst(1.0), "rows": [{"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 20.0}]});
        let b = run_cmd(&json!({"cmd": "eyebox", "prescription": none, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 0], [0, 5]], "radius": 8.0, "n": 15}, "eye": {"pupil_mm": 3.0}, "nx": 3, "half": 2.0}));
        let swim = b["summary"]["worst_swim_deg"].as_f64().unwrap();
        let d5 = -b["fields"][1]["direction_deg"][4][1].as_f64().unwrap();
        rep.add("EYE-3", g, "Eye box with no instrument (collimated light straight into the eye, 3 × 3 positions over ±2 mm): pupil swim, and the perceived direction of a 5° field", "Translation does not change the direction of a plane wave: swim 0 (to the 0.02° the ray grid resolves); perceived 5° less the real eye's own distortion (under 1 %)", "max(swim/0.02°, |Δθ|/0.05°)", 0.0, (swim / 0.02).max((d5 - 5.0).abs() / 0.05), 1.0, &format!("swim {swim:.1e}°, perceived {d5:.4}°."));
    }

    {
        let g = "Color and photometry";
        let w: Vec<f64> = (0..81).map(|k| (380.0 + 5.0 * k as f64) * 1e-3).collect();
        let flat = run_cmd(&json!({"cmd": "colour", "spectrum": {"wl": w, "values": vec![1.0; 81]}, "illuminant": "D65"}));
        let (x, y) = (flat["x"].as_f64().unwrap(), flat["y"].as_f64().unwrap());
        rep.add("COL-1", g, "Perfect white (R = 1) under illuminant D65, CIE 1931 2° observer, 5 nm tables", "CIE 15:2018: x = 0.31271, y = 0.32902", "max |Δxy|", 0.0, (x - 0.31271).abs().max((y - 0.32902).abs()), 2e-5, &format!("x = {x:.5}, y = {y:.5}."));
        let rgb = flat["srgb"].as_array().unwrap().iter().map(|v| (v.as_f64().unwrap() - 1.0).abs()).fold(0.0, f64::max);
        rep.add("COL-2", g, "The same white in sRGB (IEC 61966-2-1, D65 white point)", "R = G = B = 1", "max |Δ|", 0.0, rgb, 1e-3, flat["hex"].as_str().unwrap_or(""));
        let (hc, kb) = (6.62607015e-34 * 2.99792458e8, 1.380649e-23);
        let bb: Vec<f64> = w.iter().map(|l| { let lm = l * 1e-6; 1.0 / lm.powi(5) / ((hc / (lm * kb * 2856.0)).exp() - 1.0) }).collect();
        let e = run_cmd(&json!({"cmd": "colour", "spectrum": {"wl": w, "values": bb}, "kind": "emission"}));
        let (ex, ey) = (e["x"].as_f64().unwrap(), e["y"].as_f64().unwrap());
        rep.add("COL-3", g, "Planckian radiator at 2856 K (emission spectrum)", "Chromaticity of CIE illuminant A: x = 0.44757, y = 0.40745", "max |Δxy|", 0.0, (ex - 0.44757).abs().max((ey - 0.40745).abs()), 3e-4, &format!("x = {ex:.5}, y = {ey:.5}; McCamy CCT {:.1} K.", e["cct_k"].as_f64().unwrap()));
        let a = run_cmd(&json!({"cmd": "colour", "spectrum": {"wl": w, "values": vec![1.0; 81]}, "illuminant": "A"}));
        rep.add("COL-4", g, "Correlated color temperature of illuminant A (McCamy's formula)", "2856 K (McCamy 1992 is good to about ±2 K here)", "|Δ| (K)", 2856.0, a["cct_k"].as_f64().unwrap(), 2.0, "");
        let mono = run_cmd(&json!({"cmd": "colour", "spectrum": {"wl": [0.5549, 0.555, 0.5551], "values": [0.0, 1.0, 0.0]}, "kind": "emission"}));
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let pr = json!({"name": "box", "ambient": cst(1.0), "rows": [{"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 50.0}]});
        let ns = run_cmd(&json!({"cmd": "nsc_trace", "prescription": pr, "wl": 0.555, "seed": 3, "paths": 0, "sources": [{"kind": "collimated", "position": [0, 0, -5], "direction": [0, 0, 1], "radius": 5.0, "rays": 4000, "power": 1.0}], "detectors": [{"row": 0, "nx": 20, "half_x": 10.0, "half_y": 10.0}]}));
        let lm = ns["detectors"][0]["luminous_lm"].as_f64().unwrap();
        let lux_mean = ns["detectors"][0]["illuminance_lx"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).sum::<f64>() / 400.0;
        rep.add("COL-5", g, "1 W at 555 nm: luminous efficacy, and the luminous flux and mean illuminance on a 20 × 20 mm detector (Monte Carlo)", "683 lm/W; 683 lm; 683 lm / 400 mm² = 1.7075 × 10⁶ lx", "max relative Δ", 0.0,
            ((mono["luminous_efficacy_lm_per_w"].as_f64().unwrap() - 683.0) / 683.0).abs().max(((lm - 683.0) / 683.0).abs()).max(((lux_mean - 1.7075e6) / 1.7075e6).abs()), 1e-9, &format!("{lm:.6} lm, mean {lux_mean:.6e} lx."));
    }

    {
        let g = "Coating environment and laser damage";
        let cst = |n: f64, k: f64| json!({"Constant": {"n": n, "k": k}});
        let lay = |n: f64, th: Value| json!({"Layer": {"medium": {"Iso": cst(n, 0.0)}, "thickness": th, "label": ""}});
        let bare = run_cmd(&json!({"cmd": "coating_field", "coating": {"name": "", "items": []}, "n_in": cst(1.0, 0.0), "n_out": cst(1.5, 0.0), "wl": 0.5, "pol": "s", "ambient_nm": 250.0, "points": 40}));
        rep.add("CF-1", g, "Bare glass (n = 1.5), normal incidence: |E|² at the surface and the extremes of the standing wave in air, relative to the incident wave", "Fresnel: |t|² = (2/(1+n))² = 0.64; (1 ± |r|)² = 0.64 and 1.44", "max |Δ|", 0.0,
            (bare["front"].as_f64().unwrap() - 0.64).abs().max((bare["e2"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).fold(0.0, f64::max) - 1.44).abs()), 1e-12, "Air sampled 250 nm deep in 6.25 nm steps, so the antinode λ/4 = 125 nm from the surface is a sample.");
        let (nh, nl, ns, np) = (2.35f64, 1.46f64, 1.52f64, 8i32);
        let q = json!({"Qwot": {"at_um": 1.064}});
        let mut items = vec![];
        for _ in 0..np {
            items.push(lay(nh, q.clone()));
            items.push(lay(nl, q.clone()));
        }
        items.push(lay(nh, q.clone()));
        let hr = json!({"name": "HR", "items": items});
        let f = run_cmd(&json!({"cmd": "coating_field", "coating": hr, "n_in": cst(1.0, 0.0), "n_out": cst(ns, 0.0), "wl": 1.064, "pol": "s", "lidt": {"high": 5.0, "low": 20.0, "pulse_ns": 4.0, "ref_pulse_ns": 1.0}}));
        let y = (nh / nl).powi(2 * np) * nh * nh / ns;
        let want = (2.0 / (1.0 + y)).powi(2);
        rep.add("CF-2", g, "Quarter-wave mirror (HL)⁸H, n_H = 2.35, n_L = 1.46 on 1.52, at its design wavelength: |E|² at the front surface", "Admittance Y = (n_H/n_L)¹⁶ n_H²/n_s, r = (1 − Y)/(1 + Y): |1 + r|² = (2/(1 + Y))²", "relative Δ", 0.0, (f["front"].as_f64().unwrap() - want).abs() / want, 1e-9,
            &format!("{:.4e} (expected {want:.4e}); peak {:.3} in layer {}, damage threshold {:.2} J/cm² (5 J/cm² × √4 / peak).", f["front"].as_f64().unwrap(), f["peak"].as_f64().unwrap(), f["lidt"]["limited_by"]["layer"], f["lidt"]["threshold"].as_f64().unwrap()));
        let met = json!({"name": "m", "items": [{"Layer": {"medium": {"Iso": cst(0.2, 3.1)}, "thickness": {"Nm": 18.0}, "label": ""}}, lay(1.46, json!({"Nm": 90.0})), {"Layer": {"medium": {"Iso": cst(1.8, 0.05)}, "thickness": {"Nm": 60.0}, "label": ""}}]});
        let mut worst = 0.0f64;
        for pol in ["s", "p"] {
            let m = run_cmd(&json!({"cmd": "coating_field", "coating": met, "n_in": cst(1.0, 0.0), "n_out": cst(1.5, 0.0), "wl": 0.55, "aoi_deg": 50.0, "pol": pol}));
            let sa: f64 = m["layers"].as_array().unwrap().iter().map(|l| l["absorbed"].as_f64().unwrap()).sum();
            let sc = run_cmd(&json!({"cmd": "coating_scan", "coating": met, "n_in": cst(1.0, 0.0), "n_out": cst(1.5, 0.0), "scan": "angle", "wl": 0.55, "from": 50.0, "to": 50.0, "steps": 1}));
            let rr = sc[if pol == "s" { "rs" } else { "rp" }][0].as_f64().unwrap();
            worst = worst.max((m["A"].as_f64().unwrap() - sa).abs()).max((m["R"].as_f64().unwrap() - rr).abs());
        }
        rep.add("CF-3", g, "Absorbing stack (metal, silica, lossy oxide) at 50°, s and p: absorption summed layer by layer, and R", "Energy balance: Σ A_layer = 1 − R − T; R equal to the thin-film solver's", "max |Δ|", 0.0, worst, 1e-12, "");
        let (n1, p_, w, dt, dndt, cte) = (1.38f64, 0.9f64, 0.8f64, 40.0f64, 1e-5f64, 5e-6f64);
        let one = json!({"name": "q", "items": [lay(n1, json!({"Qwot": {"at_um": 0.55}}))]});
        let env = json!({"temperature_c": 20.0 + dt, "humidity": w * 100.0, "high": {"packing": p_, "dndt": dndt, "cte": cte}, "low": {"packing": p_, "dndt": dndt, "cte": cte}});
        let lmin = |e: &Value| -> f64 {
            let r = run_cmd(&json!({"cmd": "coating_scan", "coating": one, "n_in": cst(1.0, 0.0), "n_out": cst(1.52, 0.0), "from": 0.5, "to": 0.62, "steps": 1200, "environment": e}));
            let (x, y) = (r["x"].as_array().unwrap(), r["rs"].as_array().unwrap());
            let k = (1..x.len() - 1).min_by(|a, b| y[*a].as_f64().unwrap().total_cmp(&y[*b].as_f64().unwrap())).unwrap();
            let (y0, y1, y2) = (y[k - 1].as_f64().unwrap(), y[k].as_f64().unwrap(), y[k + 1].as_f64().unwrap());
            let h = x[1].as_f64().unwrap() - x[0].as_f64().unwrap();
            x[k].as_f64().unwrap() + 0.5 * h * (y0 - y2) / (y0 - 2.0 * y1 + y2)
        };
        let (l0, l1) = (lmin(&Value::Null), lmin(&env));
        let nw = (n1 * n1 + (1.0 - p_) * w * (1.333f64 * 1.333 - 1.0)).sqrt() + dndt * dt;
        let want = nw / n1 * (1.0 + cte * dt);
        rep.add("CF-4", g, "Quarter-wave MgF₂-like layer (n = 1.38, packing density 0.9) at 60 °C and 80 % RH (dn/dT 10⁻⁵/K, expansion 5 ppm/K): shift of the reflectance minimum", "Water-filled pores and expansion: λ_min ∝ n_e·d_e, n_e = √(n² + (1−P)·w·(n_w²−1)) + (dn/dT)ΔT", "", want, l1 / l0, 1e-5, &format!("{:.3} nm → {:.3} nm.", l0 * 1e3, l1 * 1e3));
    }

    {
        let g = "Physical optics propagation";
        let cst = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
        let lens = json!({"name": "l", "ambient": cst(1.0), "rows": [{"radius": 50.0, "thickness": 5.0, "material": cst(1.5), "semi_diameter": 10.0}, {"radius": -50.0, "thickness": 45.0, "material": cst(1.0), "semi_diameter": 10.0}, {"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 10.0}]});
        let beam = json!({"kind": "gaussian", "waist": 0.25, "waist_z": -100.0, "start_z": -1.0});
        let gb = run_cmd(&json!({"cmd": "gaussian_beam", "prescription": lens, "wl": 1.064, "beam": beam}));
        let r = run_cmd(&json!({"cmd": "pop", "prescription": lens, "wl": 1.064, "beam": beam, "n": 256}));
        let pl = r["planes"].as_array().unwrap();
        let w_pop = pl[pl.len() - 1]["radius"][0].as_f64().unwrap();
        let w_abcd = gb["image"]["w"][0].as_f64().unwrap();
        rep.add("POP-1", g, "Gaussian beam w₀ = 0.25 mm, 100 mm before an n = 1.5 biconvex lens, λ = 1.064 µm, propagated as a 256² field: second-moment radius 45 mm behind the lens", "Gaussian beam optics (q-parameter, thick-lens ABCD); within 0.1 % (the beam is kept small so the lens's spherical aberration, which POP includes, stays below that)", "relative Δ", 0.0, ((w_pop - w_abcd) / w_abcd).abs(), 1e-3, &format!("{:.6} mm against {w_abcd:.6} mm; transmitted {:.5} (Fresnel 0.9216).", w_pop, pl[pl.len() - 1]["power"].as_f64().unwrap()));
        let (f, a, lam) = (100.0f64, 5.0f64, 5e-4f64);
        let mir = json!({"name": "m", "ambient": cst(1.0), "rows": [{"radius": -2.0 * f, "conic": -1.0, "thickness": -f, "material": {"Constant": {"n": 0.958, "k": 6.69}}, "semi_diameter": a, "mirror": true}, {"radius": null, "thickness": 0.0, "material": cst(1.0), "semi_diameter": 5.0}]});
        let r2 = run_cmd(&json!({"cmd": "pop", "prescription": mir, "wl": 0.5, "beam": {"kind": "tophat", "radius": 6.0, "start_z": -1.0}, "n": 512, "width": 60.0}));
        let last = r2["planes"].as_array().unwrap().last().unwrap().clone();
        let peak = last["axis"].as_f64().unwrap() / last["power"].as_f64().unwrap();
        let airy = std::f64::consts::PI * a * a / (lam * lam * f * f);
        rep.add("POP-2", g, "Uniform beam filling an f = 100 mm paraboloidal mirror of radius 5 mm, λ = 0.5 µm (512² field): irradiance at the center of the focus over the focused power", "Airy pattern: I₀ = P·πa²/(λ²f²); within 0.5 %", "relative Δ", 0.0, ((peak - airy) / airy).abs(), 5e-3, &format!("{peak:.1} /mm² against {airy:.1} /mm²."));
        let (ap, nf) = (1.0f64, 1.5f64);
        let z = ap * ap / (nf * lam);
        let apr = json!({"name": "a", "ambient": cst(1.0), "rows": [{"radius": null, "thickness": z, "material": cst(1.0), "semi_diameter": ap}, {"radius": null, "thickness": 0.0, "material": cst(1.0)}]});
        let r3 = run_cmd(&json!({"cmd": "pop", "prescription": apr, "wl": 0.5, "beam": {"kind": "tophat", "radius": 4.0, "start_z": -1e-9, "width": 20.0}, "n": 1024}));
        let l3 = r3["planes"].as_array().unwrap().last().unwrap().clone();
        let i_axis = l3["axis"].as_f64().unwrap() * r3["launched"].as_f64().unwrap();
        let want = 4.0 * (std::f64::consts::PI * nf / 2.0).sin().powi(2);
        rep.add("POP-3", g, "Plane wave through a circular aperture of radius 1 mm, λ = 0.5 µm, observed on axis at Fresnel number 1.5 (1333 mm)", "Fresnel diffraction on axis: I/I₀ = 4 sin²(πa²/(2λz)) = 2; within 1.5 % (aperture sampled on a 1024² grid)", "", want, i_axis, 0.03, "");
        let w0 = gb["image"]["waist"][0].as_f64().unwrap();
        let mut lens2 = lens.clone();
        lens2["rows"][1]["thickness"] = json!(45.0 + gb["image"]["waist_distance"][0].as_f64().unwrap());
        let cp = |ratio: f64| run_cmd(&json!({"cmd": "pop", "prescription": lens2, "wl": 1.064, "beam": beam, "n": 256, "fiber": {"mode_radius": w0 * ratio}}))["coupling"].as_f64().unwrap() / 0.9216;
        let mis = |r: f64| 4.0 / (r + 1.0 / r).powi(2);
        let e4 = (cp(1.0) - 1.0).abs().max((cp(1.5) - mis(1.5)).abs()).max((cp(0.6) - mis(0.6)).abs());
        rep.add("POP-4", g, "Same Gaussian beam focused on a fiber at its waist (mode radius 1, 1.5 and 0.6 × the waist): coupling from the propagated field over the Fresnel transmission", "Mode overlap: 4/(w₁/w₂ + w₂/w₁)²; within 1e-4", "max |Δ|", 0.0, e4, 1e-4, "");
    }

    {
        let g = "Scatter in ghost analysis";
        let cst = |n: f64, k: f64| json!({"Constant": {"n": n, "k": k}});
        let row = |r: Value, t: f64, m: Value, extra: Value| { let mut o = json!({"radius": r, "thickness": t, "material": m, "semi_diameter": 15.0}); for (k, v) in extra.as_object().unwrap() { o[k] = v.clone(); } o };
        let lam = json!({"model": "lambertian", "tis": 0.01, "rings": 3, "azimuths": 8});
        let gau = json!({"model": "gaussian", "tis": 0.05, "sigma_deg": 3.0, "side": "transmit"});
        let win = json!({"name": "w", "ambient": cst(1.0, 0.0), "rows": [row(Value::Null, 5.0, cst(1.5, 0.0), json!({"scatter": lam})), row(Value::Null, 20.0, cst(1.0, 0.0), json!({"scatter": gau})), row(Value::Null, 0.0, cst(1.0, 0.0), json!({"semi_diameter": 30.0}))]});
        let sp = run_cmd(&json!({"cmd": "split", "prescription": win, "wl": 0.55, "ray": {"r": [0.0, 1.0, -5.0], "k": [0.0, 0.03, 1.0]}, "threshold": 1e-14, "max_scatter": 2, "max_nodes": 1000000}));
        let tt = &sp["totals"];
        let tot = tt["detected"].as_f64().unwrap() + tt["escaped"].as_f64().unwrap() + tt["dropped"].as_f64().unwrap();
        rep.add("SCT-1", g, "Window (n = 1.5, lossless) with Lambertian scatter (TIS 1 %) on its front and Gaussian transmitted scatter (TIS 5 %, σ = 3°) on its back, up to two scattering events, one ray: power over all branches", "Energy conservation: 1", "", 1.0, tot, 1e-12, &format!("{} branches.", sp["rays"][0]["branches"].as_array().unwrap().len()));
        let lw = json!({"name": "w", "ambient": cst(1.0, 0.0), "rows": [row(Value::Null, 5.0, cst(1.5, 0.0), json!({"scatter": {"model": "lambertian", "tis": 0.03, "side": "reflect", "rings": 16, "azimuths": 8}})), row(Value::Null, 20.0, cst(1.0, 0.0), json!({})), row(Value::Null, 0.0, cst(1.0, 0.0), json!({"semi_diameter": 30.0}))]});
        let s2 = run_cmd(&json!({"cmd": "split", "prescription": lw, "wl": 0.55, "ray": {"r": [0.0, 0.0, -5.0], "k": [0.0, 0.0, 1.0]}, "threshold": 1e-14}));
        let br = s2["rays"][0]["branches"].as_array().unwrap();
        let (mut ps, mut pall, mut mc) = (0.0, 0.0, 0.0);
        for b in br {
            if b["steps"].as_array().unwrap().len() != 1 || b["steps"][0]["interaction"] != json!("reflect") {
                continue;
            }
            let p = b["power"].as_f64().unwrap();
            pall += p;
            if b["steps"][0]["mode"] == json!("scatter") {
                ps += p;
                mc += p * b["dir"][2].as_f64().unwrap().abs();
            }
        }
        rep.add("SCT-2", g, "Uncoated window (n = 1.5) whose front scatters 3 % of its reflection (Lambertian), normal incidence: share of the light reflected by the front that is scattered", "TIS = 0.03", "", 0.03, ps / pall, 1e-12, &format!("front reflectance {pall:.6} (Fresnel 0.04)."));
        let quad = { let (mut a, mut b) = (0.0, 0.0); for i in 0..16 { let r = (i as f64 + 0.5) / 16.0; a += (1.0 - r * r).sqrt() * r; b += r; } a / b };
        rep.add("SCT-3", g, "Same: power-weighted mean cos θ of the scattered directions (16 rings × 8 azimuths)", "Lambertian: power ∝ cos θ dΩ = dA in direction-cosine space, so ⟨cos θ⟩ = 2/3; on the 16-ring midpoint grid Σ√(1 − ρᵢ²)ρᵢ / Σρᵢ", "", quad, mc / ps, 1e-12, &format!("grid value {quad:.6}; continuous 0.666667."));
    }

    {
        let g = "Zemax glass catalogs (.agf)";
        let txt = include_str!("../../../data/agf/sample_catalog.agf");
        let (gs, _) = pt_core::material::parse_agf(txt);
        let get = |n: &str| gs.iter().find(|x| x.name == n).unwrap().material.clone();
        let wls: Vec<f64> = (0..12).map(|i| 0.35 + 0.15 * i as f64).collect();
        let d1 = wls.iter().map(|w| (get("N-BK7").index(*w).re - Material::named("N-BK7").index(*w).re).abs().max((get("N-SF11").index(*w).re - Material::named("N-SF11").index(*w).re).abs())).fold(0.0, f64::max);
        rep.add("AGF-1", g, "N-BK7 and N-SF11 read from a catalog (formula 2, Sellmeier 1), 0.35–2 µm: index vs the built-in Schott Sellmeier models", "Identical (same coefficients)", "max |Δn|", 0.0, d1, 1e-15, "data/agf/sample_catalog.agf");
        let nd = get("BK7-SCHOTT-FORMULA").index(0.5875618).re;
        let d2 = wls.iter().filter(|w| **w >= 0.365 && **w <= 1.014).map(|w| (get("BK7-SCHOTT-FORMULA").index(*w).re - Material::named("N-BK7").index(*w).re).abs()).fold(0.0, f64::max);
        rep.add("AGF-2", g, "Classic BK7 in the Schott power series (formula 1): n_d", "Catalog n_d = 1.5168 (and within 5e-5 of the N-BK7 Sellmeier over 0.365–1.014 µm)", "", 1.5168, nd, 5e-6, &format!("max |Δn| vs N-BK7 Sellmeier over the range: {d2:.1e}"));
        let mut d3 = 0.0f64;
        for line in txt.lines().skip_while(|l| !l.starts_with("NM N-BK7")).skip(1).take_while(|l| !l.starts_with("NM ")) {
            if let Some(r) = line.strip_prefix("IT ") {
                let v: Vec<f64> = r.split_whitespace().map(|x| x.parse().unwrap()).collect();
                let k = get("N-BK7").index(v[0]).im;
                d3 = d3.max(((-4.0 * std::f64::consts::PI * k * v[2] * 1000.0 / v[0]).exp() - v[1]).abs());
            }
        }
        rep.add("AGF-3", g, "N-BK7 internal transmittance (16 IT lines, 25 mm): exp(−4πκd/λ) from the extinction coefficient the catalog gives", "The catalog's transmittance at each listed wavelength", "max |Δτ|", 0.0, d3, 1e-12, "κ = −λ ln τ / (4π d), interpolated linearly between the listed wavelengths.");
        let zt = include_str!("../../../data/zmx/achromat_example.zmx");
        let lib: Vec<Value> = gs.iter().map(|x| json!({"name": x.name, "material": x.material})).collect();
        let (a, b) = (zmx::run(&json!({"text": zt})).unwrap(), zmx::run(&json!({"text": zt, "glasses": lib})).unwrap());
        let pa: Prescription = serde_json::from_value(a["prescription"].clone()).unwrap();
        let pb: Prescription = serde_json::from_value(b["prescription"].clone()).unwrap();
        let d4 = [0.4861327, 0.5875618, 0.6562725].iter().map(|w| (pt_core::analysis::first_order(&pa.build(), *w).unwrap().efl - pt_core::analysis::first_order(&pb.build(), *w).unwrap().efl).abs()).fold(0.0, f64::max);
        let used = b["prescription"]["rows"][0]["material"].get("Zemax").is_some() && b["prescription"]["rows"][1]["material"].get("Zemax").is_some();
        rep.add("AGF-4", g, "Example .zmx imported with the catalog loaded: EFL at F, d and C", "The catalog glasses are used (row materials of kind Zemax) and give the built-in glasses' EFL", "mm", 0.0, if used { d4 } else { f64::NAN }, 1e-9, "");
    }

    {
        let g = "Zemax import and tolerancing";
        let txt = include_str!("../../../data/zmx/achromat_example.zmx");
        let im = zmx::run(&json!({"text": txt})).unwrap();
        let p: Prescription = serde_json::from_value(im["prescription"].clone()).unwrap();
        let native = Prescription { name: "n".into(), ambient: Material::constant(1.0), stop: Some(0), rows: vec![
            RowSpec::simple(Some(61.47), 6.0, Material::named("N-BK7"), Some(12.7)), RowSpec::simple(Some(-44.64), 2.5, Material::named("N-SF11"), Some(12.7)),
            RowSpec::simple(Some(-129.94), 95.0, Material::constant(1.0), Some(12.7)), RowSpec::simple(None, 0.0, Material::constant(1.0), Some(5.0))], thermal: None  };
        let (e1, e2) = (pt_core::analysis::first_order(&p.build(), 0.5875618).unwrap().efl, pt_core::analysis::first_order(&native.build(), 0.5875618).unwrap().efl);
        rep.add("ZMX-1", g, "Example .zmx (cemented N-BK7/N-SF11 achromat): EFL after import vs the same lens entered directly", "Same surfaces, glasses and spacings (curvatures stored to 10 digits)", "mm", e2, e1, 1e-7 * e2.abs(), "data/zmx/achromat_example.zmx: ENPD, three fields, three wavelengths, STANDARD and EVENASPH surfaces.");
        // the same file in inches
        let inch = txt.lines().map(|l| {
            let t = l.trim_start();
            let scale = |k: &str, f: f64| -> Option<String> {
                t.strip_prefix(k).and_then(|r| {
                    let mut it = r.split_whitespace();
                    let v: f64 = it.next()?.parse().ok()?;
                    Some(format!("  {}{} {}", k, v * f, it.collect::<Vec<_>>().join(" ")))
                })
            };
            if t.starts_with("UNIT MM") { t.replacen("UNIT MM", "UNIT IN", 1) }
            else if t.starts_with("ENPD") { scale("ENPD ", 1.0 / 25.4).unwrap_or(l.into()) }
            else if t.starts_with("DISZ") && !t.contains("INF") { scale("DISZ ", 1.0 / 25.4).unwrap_or(l.into()) }
            else if t.starts_with("DIAM") { scale("DIAM ", 1.0 / 25.4).unwrap_or(l.into()) }
            else if t.starts_with("CURV") { scale("CURV ", 25.4).unwrap_or(l.into()) }
            else { l.to_string() }
        }).collect::<Vec<_>>().join("\n");
        let im2 = zmx::run(&json!({"text": inch})).unwrap();
        let p2: Prescription = serde_json::from_value(im2["prescription"].clone()).unwrap();
        let e3 = pt_core::analysis::first_order(&p2.build(), 0.5875618).unwrap().efl;
        rep.add("ZMX-2", g, "Same lens written in inches (UNIT IN): EFL after import", "Lens units converted to mm", "mm", e1, e3, 1e-9 * e1.abs(), &format!("Entrance-pupil radius {} mm.", im2["source"]["radius"]));
        let gl = zmx::run(&json!({"text": "UNIT MM\nSURF 0\n DISZ INFINITY\nSURF 1\n DISZ 5\n GLAS MYGLASS 0 0 1.6 40\nSURF 2\n"})).unwrap();
        let m: Material = serde_json::from_value(gl["prescription"]["rows"][0]["material"].clone()).unwrap();
        let (nd, nf, nc) = (m.index(0.5875618).re, m.index(0.4861327).re, m.index(0.6562725).re);
        rep.add("ZMX-3", g, "Glass not in the catalog (n_d = 1.6, V_d = 40): Cauchy model from the GLAS line", "Reproduces n_d and n_F − n_C = (n_d − 1)/V_d exactly", "max |Δ|", 0.0, (nd - 1.6).abs().max((nf - nc - 0.6 / 40.0).abs()), 1e-12, "");
        // coatings through a Zemax coating file: written with the .zmx, read back with it
        {
            let lay = |n: f64, k: f64, t: Value| json!({"Layer": {"medium": {"Iso": {"Constant": {"n": n, "k": k}}}, "thickness": t, "label": ""}});
            let ar = json!({"name": "AR 2", "items": [lay(1.38, 0.0, json!({"Qwot": {"at_um": 0.55}})), lay(2.1, 0.0, json!({"Nm": 32.0})), lay(1.38, 0.0, json!({"Waves": {"waves": 0.25, "at_um": 0.6}}))]});
            let ag = json!({"name": "Silver", "items": [lay(0.05, 3.5, json!({"Nm": 400.0}))]}); // opaque: the imported mirror sits on aluminum
            let cst2 = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
            let cp = json!({"name": "coated", "ambient": cst2(1.0), "stop": 0, "rows": [
                {"name": "F", "radius": 61.47, "thickness": 6.0, "material": cst2(1.5168), "semi_diameter": 12.7, "coating": ar},
                {"name": "B", "radius": -44.64, "thickness": 50.0, "material": cst2(1.0), "semi_diameter": 12.7, "coating": ar},
                {"name": "M", "radius": null, "thickness": -40.0, "material": cst2(1.0), "semi_diameter": 20.0, "mirror": true, "tilt": [45.0, 0.0, 0.0], "follow": "Fold", "coating": ag},
                {"name": "Image", "radius": null, "thickness": 0.0, "material": cst2(1.0), "semi_diameter": 15.0}]});
            let src = json!({"kind": "collimated", "radius": 10.0, "fields": [[0.0, 0.0], [0.0, 3.0]], "n": 3});
            let ex = run_cmd(&json!({"cmd": "export_zmx", "prescription": cp, "wl": 0.55, "source": src}));
            let im = run_cmd(&json!({"cmd": "import_zmx", "text": ex["text"], "coating_file": ex["coating_file"]}));
            let tr = |p: &Value| -> Vec<f64> { run_cmd(&json!({"cmd": "trace", "prescription": p, "wl": 0.55, "source": src}))["rays"].as_array().map(|a| a.iter().map(|r| r["transmission"].as_f64().unwrap_or(f64::NAN)).collect()).unwrap_or_default() };
            let (t0, t1) = (tr(&cp), tr(&im["prescription"]));
            let d = if t0.len() == t1.len() && !t0.is_empty() { t0.iter().zip(&t1).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max) } else { f64::INFINITY };
            let d = if d.is_nan() { f64::INFINITY } else { d };
            rep.add("ZMX-4", g, "Doublet with a three-layer AR coat on both faces and a silver-coated fold mirror: written as .zmx plus a Zemax coating file (MATE, COAT) and read back", "Layer indices tabulated, thicknesses physical: the same transmission for every ray (polarization ray trace, 2 fields)", "max |ΔT|", 0.0, d, 1e-9, &format!("{} rays; T = {:.6} on axis.", t0.len(), t0.first().cloned().unwrap_or(f64::NAN)));
        }
        // surfaces, phases and placements a .zmx holds only by refitting or re-expressing: written and read back
        {
            let c = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
            let bk7 = json!({"Catalog": {"name": "N-BK7"}});
            let rw = |r: Value, t: f64, m: Value, sd: Value, extra: Value| {
                let mut o = json!({"name": "", "radius": r, "thickness": t, "material": m, "semi_diameter": sd});
                if let Some(e) = extra.as_object() {
                    for (k, v) in e {
                        o[k] = v.clone();
                    }
                }
                o
            };
            let n0 = json!({});
            let cases = [
                ("Q-con singlet (3 terms)", json!([rw(json!(51.5), 8.0, bk7.clone(), json!(14.0), json!({"kind": "qcon", "qcon": [-0.021295838, -0.00020411772, -2.3806957e-06], "norm_radius": 14.0})), rw(Value::Null, 94.3777, c(1.0), json!(14.0), n0.clone()), rw(Value::Null, 0.0, c(1.0), json!(4.0), n0.clone())]), 1.0),
                ("cylindrical lens (biconic, R 60 mm, 24 × 20 mm)", json!([rw(json!(60.0), 6.0, bk7.clone(), Value::Null, json!({"kind": "biconic", "aperture": {"Rectangular": {"half_x": 12.0, "half_y": 10.0}}})), rw(Value::Null, 110.918, c(1.0), Value::Null, json!({"aperture": {"Rectangular": {"half_x": 12.0, "half_y": 10.0}}})), rw(Value::Null, 0.0, c(1.0), json!(20.0), n0.clone())]), 1.0),
                ("hybrid achromat (Binary 2 phase)", json!([rw(json!(54.4615), 4.0, bk7.clone(), json!(12.5), n0.clone()), rw(Value::Null, 97.6223, c(1.0), json!(12.5), json!({"grating": {"model": "ideal", "period_um": 1.0, "order": 1, "phase": {"kind": "radial", "coeffs": [-426.6807], "norm_radius": 12.5}}})), rw(Value::Null, 0.0, c(1.0), json!(5.0), n0.clone())]), 1.0),
                ("metalens (hyperbolic phase, f = 20 mm)", json!([rw(Value::Null, 0.5, bk7.clone(), json!(5.0), n0.clone()), rw(Value::Null, 20.0, c(1.0), json!(5.0), json!({"grating": {"model": "ideal", "period_um": 1.0, "order": 1, "phase": {"kind": "hyperbolic", "design_um": 0.55, "focal_mm": 20.0}}})), rw(Value::Null, 0.0, c(1.0), json!(2.0), n0.clone())]), 1.0),
                ("off-axis freeform mirror placed globally", json!([rw(Value::Null, -98.0, c(1.52), Value::Null, json!({"mirror": true, "follow": "Fold", "kind": "polynomial", "poly": [[2, 0, -0.0025], [0, 2, -0.0025], [0, 3, 2e-6]], "aperture": {"Elliptical": {"half_x": 16.0, "half_y": 20.0}}, "global": {"origin": [0.0, 0.0, 20.0], "tilt": [8.0, 0.0, 0.0]}})), rw(Value::Null, 0.0, c(1.0), json!(8.0), n0.clone())]), 1.0),
                ("singlet in water (ambient n = 1.33)", json!([rw(json!(40.0), 5.0, bk7.clone(), json!(10.0), n0.clone()), rw(json!(-80.0), 60.0, c(1.33), json!(10.0), n0.clone()), rw(Value::Null, 0.0, c(1.33), json!(10.0), n0.clone())]), 1.33),
                ("Fresnel rhomb (two TIR folds)", json!([rw(Value::Null, 15.0, c(1.51), json!(10.0), n0.clone()), rw(Value::Null, -20.0, c(1.0), json!(30.0), json!({"tilt": [54.6, 0.0, 0.0], "follow": "Fold"})), rw(Value::Null, -15.0, c(1.0), json!(30.0), json!({"tilt": [54.6, 0.0, 0.0], "follow": "Fold"})), rw(Value::Null, -15.0, c(1.0), json!(10.0), n0.clone()), rw(Value::Null, 0.0, c(1.0), json!(10.0), n0.clone())]), 1.0),
            ];
            let src = json!({"kind": "collimated", "radius": 4.0, "fields": [[0.0, 0.0], [0.0, 1.0]], "pattern": "grid", "n": 7});
            let mut worst: f64 = 0.0;
            let mut note = vec![];
            for (nm, rows, amb) in cases.iter() {
                let p = json!({"name": nm, "ambient": c(*amb), "stop": 0, "rows": rows});
                let ex = run_cmd(&json!({"cmd": "export_zmx", "prescription": p, "wl": 0.5876, "source": src}));
                let im = run_cmd(&json!({"cmd": "import_zmx", "text": ex["text"]}));
                let ends = |q: &Value| -> Vec<[f64; 3]> {
                    run_cmd(&json!({"cmd": "trace", "prescription": q, "wl": 0.5876, "source": src}))["rays"].as_array().map(|a| a.iter().filter_map(|r| {
                        let pts = r["points"].as_array()?;
                        let e = pts.last()?;
                        Some([e[0].as_f64()?, e[1].as_f64()?, e[2].as_f64()?])
                    }).collect()).unwrap_or_default()
                };
                let (a, b) = (ends(&p), ends(&im["prescription"]));
                let d = if a.len() == b.len() && !a.is_empty() { a.iter().zip(&b).map(|(u, v)| (0..3).map(|k| (u[k] - v[k]).abs()).fold(0.0, f64::max)).fold(0.0, f64::max) } else { f64::INFINITY };
                let d = if d.is_nan() { f64::INFINITY } else { d };
                worst = worst.max(d);
                note.push(format!("{nm}: {:.1e} mm over {} rays", d, a.len()));
            }
            rep.add("ZMX-5", g, "Seven designs written as .zmx and read back: a Q-con refitted as an even asphere, a cylinder as an extended polynomial, a radial and a hyperbolic phase as Binary 2, a globally placed off-axis mirror as coordinate breaks, a lens in water (object-space glass), a rhomb's total internal reflections", "Every ray (7 × 7 grid, 2 fields) ends at the same point on the last surface", "max |Δ| (mm)", 0.0, worst, 1e-8, &note.join("; "));
        }
        // tolerancing: a window in the collimated beam before a perfect paraboloid
        let sys_rows = vec![
            RowSpec::simple(None, 5.0, Material::constant(1.5), Some(15.0)), RowSpec::simple(None, 20.0, Material::constant(1.0), Some(15.0)),
            RowSpec { conic: -1.0, mirror: true, ..RowSpec::simple(Some(-200.0), -100.0, Material::constant(1.5), Some(30.0)) },
            RowSpec::simple(None, 0.0, Material::constant(1.0), None)];
        let tp = serde_json::to_value(Prescription { name: "t".into(), ambient: Material::constant(1.0), stop: None, rows: sys_rows, thermal: None  }).unwrap();
        let tr = tolerance::run(&json!({"prescription": tp, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 10.0}, "n": 7, "monte_carlo": {"trials": 0}})).unwrap();
        let pert = tr["perturbations"].as_array().unwrap();
        let win = pert.iter().filter(|x| x["row"].as_u64().unwrap() < 2 && !x["kind"].as_str().unwrap().starts_with("tilt")).map(|x| x["worst"].as_f64().unwrap().abs()).fold(0.0, f64::max);
        rep.add("TOL-1", g, "Window (n = 1.5, 5 mm) in a collimated beam before a perfect paraboloid: largest change of the RMS spot over its thickness, decenter and index tolerances", "A plane-parallel plate in a collimated beam only shifts the beam: no change", "µm", 0.0, win, 1e-9, &format!("{} perturbations in all; nominal RMS {:.2e} µm. Tilting one face of the window does change the spot ({:.3} µm): it makes a wedge that deviates the beam.", pert.len(), tr["nominal"].as_f64().unwrap(), pert.iter().filter(|x| x["row"].as_u64().unwrap() == 0 && x["kind"] == "tilt_x").map(|x| x["worst"].as_f64().unwrap()).next().unwrap_or(f64::NAN)));
        let rad = pert.iter().find(|x| x["kind"] == "radius").map(|x| x["worst"].as_f64().unwrap().abs()).unwrap_or(f64::NAN);
        rep.add("TOL-2", g, "Same: paraboloid radius ±0.2 % with the focus compensator", "A scaled paraboloid still focuses perfectly; refocusing removes the change", "µm", 0.0, rad, 1e-6, "Without the compensator the same tolerance blurs the spot by tens of µm.");
    }

    {
        let g = "Ray table and per-surface analyses";
        // a bare n = 1.5 interface hit at Brewster's angle
        let tb = 1.5f64.atan();
        let iface = serde_json::to_value(Prescription { name: "iface".into(), ambient: Material::constant(1.0), stop: None, rows: vec![
            RowSpec::simple(None, 10.0, Material::constant(1.5), Some(20.0)), RowSpec::simple(None, 0.0, Material::constant(1.5), None)], thermal: None  }).unwrap();
        let one = |jones: Value| run_cmd(&json!({"cmd": "ray_table", "prescription": iface, "wl": 0.55, "field": [0.0, tb.to_degrees()], "beam_radius": 0.0, "pattern": "fan_y", "n": 1, "polarization": {"jones": jones}, "surface": 0}));
        let tp = one(json!([[0, 0], [1, 0]]));
        let ts = one(json!([[1, 0], [0, 0]]));
        let col = |t: &Value, name: &str| { let i = t["columns"].as_array().unwrap().iter().position(|c| c == name).unwrap(); t["rows"][0][i].as_f64().unwrap() };
        let (ci, ct) = (tb.cos(), (tb.sin() / 1.5).asin().cos());
        let rs = ((ci - 1.5 * ct) / (ci + 1.5 * ct)).powi(2);
        rep.add("RAY-1", g, "Ray table at a bare n = 1.5 interface, ray at Brewster's angle 56.31°: throughput for p and for s input", "Fresnel: T_p = 1, T_s = 1 − r_s² = 0.85207", "max |Δ|", 0.0, (col(&tp, "throughput") - 1.0).abs().max((col(&ts, "throughput") - (1.0 - rs)).abs()), 1e-12, &format!("T_p = {:.12}, T_s = {:.12}; aoi = {:.6}°.", col(&tp, "throughput"), col(&ts, "throughput"), col(&tp, "aoi_deg")));
        // geometry-only tracing must not move any ray
        let dbl = serde_json::to_value(Prescription { name: "d".into(), ambient: Material::constant(1.0), stop: None, rows: vec![
            RowSpec::simple(Some(61.47), 6.0, Material::named("N-BK7"), Some(12.7)), RowSpec::simple(Some(-44.64), 2.5, Material::named("N-SF11"), Some(12.7)),
            RowSpec::simple(Some(-129.94), 95.0, Material::constant(1.0), Some(12.7)), RowSpec::simple(None, 0.0, Material::constant(1.0), None)], thermal: None  }).unwrap();
        let tab = |pol: bool| run_cmd(&json!({"cmd": "ray_table", "prescription": dbl, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 0], [0, 4]], "radius": 11.0, "pattern": "grid", "n": 9}, "track": {"polarization": pol}}));
        let (a, b) = (tab(true), tab(false));
        let ca = a["columns"].as_array().unwrap();
        let mut dmax = 0.0f64;
        let (ra, rb) = (a["rows"].as_array().unwrap(), b["rows"].as_array().unwrap());
        for (x, y) in ra.iter().zip(rb) {
            for name in ["x", "y", "z", "kx", "ky", "kz", "opl_mm"] {
                let i = ca.iter().position(|c| c == name).unwrap();
                if let (Some(u), Some(v)) = (x[i].as_f64(), y[i].as_f64()) { dmax = dmax.max((u - v).abs()); }
            }
        }
        rep.add("RAY-2", g, "Achromat, two fields, 9 × 9 grid: ray positions, directions and optical paths with polarization tracking switched off vs on", "Coatings and Jones matrices do not bend rays: identical", "max |Δ|", 0.0, dmax, 0.0, &format!("{} rows each; {} vs {} columns.", ra.len(), ca.len(), b["columns"].as_array().unwrap().len()));
        let sp = |surface: Value| run_cmd(&json!({"cmd": "spots", "prescription": dbl, "wl": 0.5876, "source": {"kind": "collimated", "fields": [[0, 3]], "radius": 11.0, "n": 9}, "surface": surface}));
        let (s0, s3) = (sp(Value::Null), sp(json!(3)));
        rep.add("RAY-3", g, "Spot diagram with the image surface chosen explicitly (surface 4 of 4) vs the default", "The same surface: identical RMS radius", "µm", s0["fields"][0]["rms"].as_f64().unwrap() * 1e3, s3["fields"][0]["rms"].as_f64().unwrap() * 1e3, 0.0, "");
        let s1 = sp(json!(0));
        let r1 = s1["fields"][0]["rms"].as_f64().unwrap();
        rep.add("RAY-4", g, "Same lens, spot on its first surface (a 9 × 9 grid, radius 11 mm, filled circle)", "RMS radius of a uniformly filled disc of radius a: a/√2 = 7.778 mm (grid sampling and the sag of the curved surface shift it slightly)", "mm", 11.0 / 2f64.sqrt(), r1, 0.35, "The surface is curved, so the points lie on its sag but are reported in its local x–y plane.");
    }

    {
        let g = "Gratings (RCWA)";
        let cst = |n: f64, k: f64| json!({"Constant": {"n": n, "k": k}});
        let eff = |grat: Value, inc: Value, sub: Value, th: f64, ph: f64, wl: f64| run_cmd(&json!({"cmd": "grating_efficiency", "wl": wl, "grating": grat, "incident": inc, "substrate": sub, "theta_deg": th, "phi_deg": ph}));
        // energy conservation, lossless dielectric grating, conical mount
        let dg = json!({"period_um": 1.0, "depth_um": 0.4, "fill": 0.4, "ridge": cst(1.5, 0.0), "groove": cst(1.0, 0.0), "harmonics": 12});
        let e1 = eff(dg.clone(), cst(1.0, 0.0), cst(1.5, 0.0), 30.0, 40.0, 0.6328);
        let (te, tm) = (e1["te_total"].as_f64().unwrap(), e1["tm_total"].as_f64().unwrap());
        rep.add("GRT-1", g, "Lossless binary dielectric grating (Λ = 1 µm, h = 0.4 µm, fill 0.4, n = 1.5 on n = 1.5), conical incidence θ = 30°, φ = 40°, λ = 632.8 nm, 25 orders: sum of all reflected and transmitted efficiencies", "Energy conservation: 1 for TE and for TM", "max |Σ − 1|", 0.0, (te - 1.0).abs().max((tm - 1.0).abs()), 1e-10, &format!("TE {te:.15}, TM {tm:.15}."));
        // a uniform layer as a grating equals the thin-film result
        let row = |extra: Value| { let mut r = json!({"radius": null, "thickness": 10.0, "material": cst(1.5, 0.0), "semi_diameter": null, "tilt": [5.0, -3.0, 0.0]}); for (k, v) in extra.as_object().unwrap() { r[k] = v.clone(); } r };
        let img = json!({"radius": null, "thickness": 0.0, "material": cst(1.0, 0.0), "semi_diameter": null});
        let layer = json!({"name": "L", "items": [{"Layer": {"medium": {"Iso": cst(2.0, 0.05)}, "thickness": {"Nm": 120.0}, "label": ""}}]});
        let mut dmax = 0.0f64;
        for mirror in [false, true] {
            let pa = json!({"name": "a", "ambient": cst(1.0, 0.0), "rows": [row(json!({"coating": layer, "mirror": mirror})), img]});
            let pb = json!({"name": "b", "ambient": cst(1.0, 0.0), "rows": [row(json!({"mirror": mirror, "grating": {"period_um": 0.8, "depth_um": 0.12, "fill": 1.0, "ridge": cst(2.0, 0.05), "angle_deg": 30.0, "harmonics": 5}})), img]});
            let q = |p: &Value| run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.6, "ray": {"r": [1.0, 2.0, -5.0], "k": [0.2, 0.35, 1.0]}}));
            let (a, b) = (q(&pa), q(&pb));
            for i in 0..2 { for j in 0..2 { for c in 0..2 {
                dmax = dmax.max((a["hits"][0]["jones"][i][j][c].as_f64().unwrap() - b["hits"][0]["jones"][i][j][c].as_f64().unwrap()).abs());
            } } }
        }
        rep.add("GRT-2", g, "A grating of fill 1 (a uniform 120 nm layer of n = 2.0 + 0.05i) on a tilted surface, skew ray, transmitted and reflected zero order: Jones matrix from RCWA vs the thin-film solver", "Identical (independent methods: Fourier modes vs characteristic matrices)", "max |ΔJ|", 0.0, dmax, 1e-12, "Transmission and reflection, conical incidence.");
        // zero depth: a bare interface
        let mut dz = 0.0f64;
        {
            let pa = json!({"name": "a", "ambient": cst(1.0, 0.0), "rows": [row(json!({})), img]});
            let pb = json!({"name": "b", "ambient": cst(1.0, 0.0), "rows": [row(json!({"grating": {"period_um": 0.7, "depth_um": 0.0, "fill": 0.3, "ridge": cst(2.0, 0.0), "harmonics": 6}})), img]});
            let q = |p: &Value| run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.6, "ray": {"r": [1.0, 2.0, -5.0], "k": [0.2, 0.35, 1.0]}}));
            let (a, b) = (q(&pa), q(&pb));
            for i in 0..2 { for j in 0..2 { for c in 0..2 {
                dz = dz.max((a["hits"][0]["jones"][i][j][c].as_f64().unwrap() - b["hits"][0]["jones"][i][j][c].as_f64().unwrap()).abs());
            } } }
        }
        rep.add("GRT-3", g, "A grating of zero depth on the same tilted surface, zero order", "Fresnel coefficients of the bare interface", "max |ΔJ|", 0.0, dz, 1e-12, "");
        // grating equation
        let pg = json!({"name": "g", "ambient": cst(1.0, 0.0), "rows": [{"radius": null, "thickness": 10.0, "material": cst(1.0, 0.0), "semi_diameter": null,
            "grating": {"period_um": 1.6, "depth_um": 0.3, "fill": 0.5, "ridge": cst(1.5, 0.0), "order": 1, "harmonics": 6}}, img]});
        let tr = run_cmd(&json!({"cmd": "ray_table", "prescription": pg, "wl": 0.55, "field": [0.0, 0.0], "beam_radius": 0.0, "pattern": "fan_y", "n": 1, "surface": 0}));
        let cols = tr["columns"].as_array().unwrap();
        let kx = tr["rows"][0][cols.iter().position(|c| c == "kx").unwrap()].as_f64().unwrap();
        rep.add("GRT-4", g, "Air-spaced transmission grating, Λ = 1.6 µm, normal incidence, λ = 550 nm, order +1: direction sine of the traced ray", "Grating equation sin θ = λ/Λ = 0.34375", "", 0.34375, kx, 1e-12, "");
        // reciprocity of a lossy reflection grating
        let mg = json!({"period_um": 1.2, "depth_um": 0.2, "fill": 0.5, "ridge": cst(0.2, 5.0), "groove": cst(1.0, 0.0), "harmonics": 40});
        let (ta, mm) = (10f64, -1i64);
        let sb = ta.to_radians().sin() + mm as f64 * 0.8 / 1.2;
        let tb = -sb.asin().to_degrees();
        let ea = eff(mg.clone(), cst(1.0, 0.0), cst(0.2, 5.0), ta, 0.0, 0.8);
        let eb = eff(mg, cst(1.0, 0.0), cst(0.2, 5.0), tb, 0.0, 0.8);
        let pick = |e: &Value, k: &str| e["orders"].as_array().unwrap().iter().find(|o| o["m"] == json!(mm)).unwrap()[k].as_f64().unwrap();
        let d_rec = (pick(&ea, "r_te") - pick(&eb, "r_te")).abs().max((pick(&ea, "r_tm") - pick(&eb, "r_tm")).abs());
        rep.add("GRT-5", g, &format!("Lossy metal lamellar grating (n = 0.2 + 5i, Λ = 1.2 µm, h = 0.2 µm, λ = 800 nm): order −1 efficiency at θ = 10° vs at the reversed diffracted direction θ = {tb:.4}°, 81 Fourier orders"), "Reciprocity: equal for TE and for TM (exact solution); the residual is Fourier truncation, slowest for TM on a metal", "max |Δη|", 0.0, d_rec, 3e-4,
            &format!("TE {:.10} / {:.10}, TM {:.10} / {:.10}.", pick(&ea, "r_te"), pick(&eb, "r_te"), pick(&ea, "r_tm"), pick(&eb, "r_tm")));
        // wire grid: convergence and extinction
        let wg = |n: usize| eff(json!({"period_um": 0.14, "depth_um": 0.15, "fill": 0.5, "ridge": cst(0.96, 6.7), "harmonics": n}), cst(1.0, 0.0), cst(1.52, 0.0), 0.0, 0.0, 0.55);
        let (w20, w30) = (wg(20), wg(30));
        let z = |e: &Value, k: &str| e["orders"].as_array().unwrap().iter().find(|o| o["m"] == json!(0)).unwrap()[k].as_f64().unwrap();
        rep.add("GRT-6", g, "Aluminum wire grid (Λ = 140 nm, h = 150 nm, fill 0.5) on glass, λ = 550 nm: TM zero-order transmission with 41 vs 61 Fourier orders (Li's inverse rule)", "Converged to within 0.5 %", "|ΔT_TM|", 0.0, (z(&w30, "t_tm") - z(&w20, "t_tm")).abs(), 5e-3,
            &format!("T_TM = {:.4} → {:.4}; T_TE = {:.2e}: extinction ratio {:.0}:1.", z(&w20, "t_tm"), z(&w30, "t_tm"), z(&w30, "t_te"), z(&w30, "t_tm") / z(&w30, "t_te")));
        // anisotropic: a uniform birefringent layer as a grating equals the anisotropic thin-film solver
        let bx = |a: f64, b: f64, cc: f64, ph: f64, th: f64, ps: f64| json!({"Biaxial": {"n": [cst(a, 0.0), cst(b, 0.0), cst(cc, 0.0)], "phi_deg": ph, "theta_deg": th, "psi_deg": ps}});
        let med = bx(1.52, 1.6, 1.75, 30.0, 55.0, 20.0);
        let mut da = 0.0f64;
        for mirror in [false, true] {
            let flat = |extra: Value| { let mut r = json!({"radius": null, "thickness": 10.0, "material": cst(1.5, 0.0), "semi_diameter": null, "mirror": mirror}); for (k, v) in extra.as_object().unwrap() { r[k] = v.clone(); } r };
            let pa = json!({"name": "a", "ambient": cst(1.0, 0.0), "rows": [flat(json!({"coating": {"name": "B", "items": [{"Layer": {"medium": med, "thickness": {"Nm": 300.0}, "label": ""}}]}})), img]});
            let pb = json!({"name": "b", "ambient": cst(1.0, 0.0), "rows": [flat(json!({"grating": {"period_um": 0.9, "depth_um": 0.3, "fill": 1.0, "ridge_medium": med, "harmonics": 4}})), img]});
            let q = |p: &Value| run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.6, "ray": {"r": [1.0, 2.0, -5.0], "k": [0.25, 0.3, 1.0]}}));
            let (a, b) = (q(&pa), q(&pb));
            for i in 0..2 { for j in 0..2 { for c in 0..2 {
                da = da.max((a["hits"][0]["jones"][i][j][c].as_f64().unwrap() - b["hits"][0]["jones"][i][j][c].as_f64().unwrap()).abs());
            } } }
        }
        rep.add("GRT-7", g, "A grating of fill 1 made of a tilted biaxial medium (n = 1.52, 1.6, 1.75; Euler 30°, 55°, 20°; 300 nm), skew ray, transmitted and reflected zero order: anisotropic RCWA (first-order 4M×4M system) vs the anisotropic thin-film solver", "Identical", "max |ΔJ|", 0.0, da, 1e-10, "Two independent anisotropic methods (Fourier modes with Li's tensor rule vs Berreman 4×4).");
        let ag = json!({"period_um": 1.0, "depth_um": 0.4, "fill": 0.4, "ridge_medium": bx(1.5, 1.55, 1.7, 30.0, 60.0, 10.0), "groove_medium": bx(1.6, 1.6, 1.45, 0.0, 90.0, 0.0), "harmonics": 10});
        let ea = eff(ag, cst(1.0, 0.0), cst(1.5, 0.0), 25.0, 15.0, 0.6328);
        let pgl = |d: f64, n: usize, l: f64| json!({"period_um": l, "depth_um": d, "profile": "polarization", "ridge_medium": bx(1.7, 1.5, 1.5, 0.0, 0.0, 0.0), "harmonics": n});
        let ep = eff(pgl(1.375, 10, 5.0), cst(1.0, 0.0), cst(1.5, 0.0), 12.0, 30.0, 0.55);
        let dev = ["te_total", "tm_total"].iter().map(|k| (ea[*k].as_f64().unwrap() - 1.0).abs().max((ep[*k].as_f64().unwrap() - 1.0).abs())).fold(0.0, f64::max);
        rep.add("GRT-8", g, "Lossless anisotropic gratings, conical incidence: birefringent ridges in birefringent grooves (θ = 25°, φ = 15°), and a liquid-crystal polarization grating (θ = 12°, φ = 30°): sum of all efficiencies", "Energy conservation: 1 for TE and TM", "max |Σ − 1|", 0.0, dev, 1e-10, "");
        // polarization grating against the thin-grating (Raman–Nath) result η₀ = cos²(πΔn d/λ), η∓1 = sin²(…) for circular light
        let mut worst = 0.0f64;
        let mut note = String::new();
        for frac in [0.15, 0.25, 0.5] {
            let d = frac * 0.55 / 0.2;
            let e = eff(pgl(d, 15, 20.0), cst(1.5, 0.0), cst(1.5, 0.0), 0.0, 0.0, 0.55);
            let os = e["orders"].as_array().unwrap();
            let tot = |k: &str| os.iter().map(|o| o[k].as_f64().unwrap_or(0.0)).sum::<f64>();
            let o = |m: i64, k: &str| os.iter().find(|o| o["m"] == json!(m)).unwrap()[k].as_f64().unwrap();
            let th = (std::f64::consts::PI * 0.2 * d / 0.55).cos().powi(2);
            let (e0, e1) = (o(0, "t_te") / tot("t_te"), o(-1, "t_rcp") / tot("t_rcp"));
            worst = worst.max((e0 - th).abs()).max((e1 - (1.0 - th)).abs());
            note += &format!("Δn·d/λ = {frac}: η₀ {e0:.5} (theory {th:.5}), η₋₁ for S₃ = +1 {e1:.5}; ");
        }
        rep.add("GRT-9", g, "Liquid-crystal polarization grating (n_e = 1.7, n_o = 1.5, Λ = 20 µm, director turning π per period) between n = 1.5 media, normal incidence, three thicknesses: zero-order share of the transmitted light, and the share of circular light in one first order", "Thin-grating theory: η₀ = cos²(πΔn·d/λ), the rest of circular light in a single first order; within 0.5 % (the layer's own Fresnel reflections remain)", "max |Δη|", 0.0, worst, 5e-3, &note);
        // gratings in the non-sequential splitter (0.21): every propagating order of a grating in air is a branch
        {
            let gr = json!({"period_um": 1.6, "depth_um": 0.5, "fill": 0.45, "ridge": cst(1.5, 0.0), "order": 1, "angle_deg": 90.0, "harmonics": 6});
            let p = json!({"name": "grating in air", "ambient": cst(1.0, 0.0), "rows": [
                {"radius": null, "thickness": 10.0, "material": cst(1.0, 0.0), "semi_diameter": null, "grating": gr},
                {"radius": null, "thickness": 0.0, "material": cst(1.0, 0.0), "semi_diameter": null}]});
            let sp = run_cmd(&json!({"cmd": "split", "prescription": p, "wl": 0.6328, "ray": {"r": [0.0, 0.0, -1.0], "k": [0.0, 0.0, 1.0]}, "polarization": {"jones": [[1.0, 0.0], [0.0, 0.0]]}, "threshold": 1e-14}));
            let e = eff(gr.clone(), cst(1.0, 0.0), cst(1.0, 0.0), 0.0, 0.0, 0.6328);
            let os = e["orders"].as_array().unwrap();
            let br = sp["rays"][0]["branches"].as_array().unwrap();
            let (mut dev, mut tot, mut nb) = (0.0f64, 0.0, 0);
            for o in os {
                let m = o["m"].as_i64().unwrap() as i32;
                for (key, inter) in [("t_te", "refract"), ("r_te", "reflect")] {
                    let want = o[key].as_f64().unwrap_or(0.0);
                    let got: f64 = br.iter().filter(|b| b["steps"][0]["interaction"] == json!(inter) && b["steps"][0]["mode"] == json!(pt_core::nonseq::order_label(m))).map(|b| b["power"].as_f64().unwrap()).sum();
                    dev = dev.max((got - want).abs());
                }
            }
            for b in br { tot += b["power"].as_f64().unwrap(); nb += 1; }
            dev = dev.max((tot - 1.0).abs());
            rep.add("GRT-10", g, "Ghost/split tracing through a lossless lamellar grating in air (Λ = 1.6 µm, n = 1.5 ridges, 0.5 µm deep), normal incidence, TE: power of every reflected and transmitted order branch", "Equal to the RCWA efficiency of that order; the branches' powers sum to 1", "max |Δη|", 0.0, dev, 1e-12, &format!("{nb} branches, sum of powers {tot:.15}."));
        }
        // sliced profiles: blazed, slanted
        {
            let cs = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
            let ge = |gr: Value, wl: f64, th: f64, inc: f64, sub: f64| run_cmd(&json!({"cmd": "grating_efficiency", "wl": wl, "grating": gr, "incident": cs(inc), "substrate": cs(sub), "theta_deg": th}));
            let base = json!({"period_um": 1.0, "depth_um": 0.3, "fill": 0.4, "ridge": cs(1.5), "harmonics": 12});
            let mut sl = base.clone();
            sl["profile"] = json!("slanted");
            sl["slices"] = json!(16);
            sl["slant_deg"] = json!(0.0);
            let (a, b) = (ge(base, 0.6328, 10.0, 1.0, 1.5), ge(sl, 0.6328, 10.0, 1.0, 1.5));
            let mut worst = 0.0f64;
            for (x, y) in a["orders"].as_array().unwrap().iter().zip(b["orders"].as_array().unwrap()) {
                for k in ["r_te", "r_tm", "t_te", "t_tm"] {
                    if let (Some(u), Some(v)) = (x[k].as_f64(), y[k].as_f64()) {
                        worst = worst.max((u - v).abs());
                    }
                }
            }
            rep.add("GRT-11", g, "Lamellar grating (Λ = 1 µm, 0.3 µm deep, fill 0.4, n = 1.5 on 1.5) cut into 16 equal slices (slanted profile at 0°), 10° incidence, 632.8 nm", "The multilayer recursion reproduces the single-layer solution", "max |Δη|", 0.0, worst, 1e-12, "");
            let sinc2 = |x: f64| if x == 0.0 { 1.0 } else { ((std::f64::consts::PI * x).sin() / (std::f64::consts::PI * x)).powi(2) };
            let mut dev = 0.0f64;
            let mut cons = 0.0f64;
            let mut note = String::new();
            for wl in [0.5, 0.6] {
                let r = ge(json!({"period_um": 20.0, "depth_um": 1.0, "ridge": cs(1.5), "harmonics": 40, "profile": "blazed", "slices": 64}), wl, 0.0, 1.0, 1.5);
                let os = r["orders"].as_array().unwrap();
                let t: f64 = os.iter().filter_map(|o| o["t_te"].as_f64()).sum();
                let rr: f64 = os.iter().filter_map(|o| o["r_te"].as_f64()).sum();
                cons = cons.max((t + rr - 1.0).abs());
                let t1 = os.iter().find(|o| o["m"] == -1).and_then(|o| o["t_te"].as_f64()).unwrap() / t;
                let want = sinc2(1.0 - 0.5 / wl);
                dev = dev.max((t1 - want).abs());
                note += &format!("{:.0} nm: {:.4} (scalar {:.4}); ", wl * 1000.0, t1, want);
            }
            rep.add("GRT-12", g, "Sawtooth (blazed) grating, Λ = 20 µm, 1 µm deep, n = 1.5, 64 slices, TE at normal incidence from air, 500 and 600 nm: share of the transmitted power in the blazed order", "Scalar theory (Swanson 1989): η = sinc²(1 − (n − 1)h/λ); valid to O(λ/Λ) = 3 %", "max |Δη|", 0.0, dev, 0.03, &note);
            rep.add("GRT-13", g, "The same blazed grating: power conservation (lossless media)", "R + T = 1", "|R + T − 1|", 0.0, cons, 1e-10, "");
        }
    }

    let g = "Interferometric null test";
    {
        // f/4 paraboloid, 100 mm across, tested at its center of curvature through a CGH halfway to the focus
        let (rr, a): (f64, f64) = (-400.0, 50.0);
        let pres = |k: f64| json!({"name": "mirror", "ambient": {"Constant": {"n": 1.0, "k": 0.0}}, "rows": [{"name": "Primary", "radius": rr, "conic": k, "asphere": [], "thickness": 0.0, "material": {"Constant": {"n": 1.0, "k": 0.0}}, "semi_diameter": a, "mirror": true}]});
        let r = run_cmd(&json!({"cmd": "null_test", "prescription": pres(-1.0), "row": 0, "wl": 0.6328}));
        let dep = r["departure"]["pv_um_surface"].as_f64().unwrap();
        let want = a.powi(4) / (32.0 * rr.abs().powi(3)) * 1000.0;
        rep.add("NUL-1", g, "f/4 paraboloid (R = 400 mm, Ø 100 mm): peak-to-valley normal departure from the sphere through its vertex and edge", "Third order: the parabola leaves the vertex sphere as −r⁴/(8R³); against the vertex–edge sphere the extreme is a⁴/(32R³) at r = a/√2 (the standard third-order result; see Malacara, Optical Shop Testing, on testing aspheres)", "µm", want, dep, 0.01 * want, "Fifth-order terms account for the rest.");
        let res = r["residual"]["rms_waves"].as_f64().unwrap();
        rep.add("NUL-2", g, "Same: the designed CGH (8-term radial phase) traced in double pass, focus → CGH → mirror → CGH → focus, +1 order both ways", "A perfect null returns a spherical wave to the focus", "waves RMS", 0.0, res, 1e-3, &format!("{:.1} lines/mm at most; departure {:.2} waves PV without the null.", r["cgh"]["max_line_density_per_mm"].as_f64().unwrap(), r["departure"]["pv_waves"].as_f64().unwrap()));
        let s = run_cmd(&json!({"cmd": "null_test", "prescription": pres(0.0), "row": 0, "wl": 0.6328}));
        let worst = s["departure"]["pv_waves"].as_f64().unwrap().abs().max(s["cgh"]["max_line_density_per_mm"].as_f64().unwrap().abs());
        rep.add("NUL-3", g, "A sphere (R = 400 mm) in the same setup", "Tested at its center it needs no null: zero departure and a blank CGH", "waves, lines/mm", 0.0, worst, 1e-6, "");
    }

    let g = "Stray light from the housing";
    {
        // a point source at the mouth of a black tube (radius R, length L) facing a detector disc of radius R
        let (rr, ll): (f64, f64) = (10.0, 10.0);
        let c1 = json!({"Constant": {"n": 1.0, "k": 0.0}});
        let pres = json!({"name": "tube", "ambient": c1, "rows": [
            {"name": "entrance", "radius": null, "thickness": ll, "material": c1, "semi_diameter": rr},
            {"name": "detector", "radius": null, "thickness": 0.0, "material": c1, "semi_diameter": rr}]});
        let n = 200_000;
        let r = run_cmd(&json!({"cmd": "nsc_trace", "prescription": pres, "wl": 0.55, "paths": 0,
            "sources": [{"kind": "point", "position": [0.0, 0.0, -1e-6], "cone_deg": 90.0, "rays": n}], "detectors": [{"row": 1, "nx": 4}],
            "housing": [{"name": "Tube", "profile": [[rr, -0.5], [rr + 1.0, -0.5], [rr + 1.0, ll], [rr, ll]], "reflectance": 0.0}]}));
        let want = 1.0 - ll / ll.hypot(rr);
        let got = r["totals"]["detected"].as_f64().unwrap();
        let sigma = (want * (1.0 - want) / n as f64).sqrt();
        rep.add("HSG-1", g, "Isotropic point source (hemisphere, 200 000 rays) at the mouth of a perfectly black tube, R = L = 10 mm, the tube traced as a revolved housing mesh (64 sides); power on a detector disc of radius R at the far end", "Only rays inside the cone tanθ < R/L arrive: 1 − cosθ_max = 1 − L/√(L² + R²)", "fraction", want, got, 4.0 * sigma + 1e-3, &format!("σ = {sigma:.5} (Monte Carlo); the 64-sided bore is 0.12 % narrower than the circle."));
        let ab = r["absorbed_by"].as_array().and_then(|a| a.iter().find(|x| x["name"] == "Housing: Tube")).and_then(|x| x["power"].as_f64()).unwrap_or(0.0);
        rep.add("HSG-2", g, "Same: power absorbed by the tube wall", "Energy balance: everything else lands on the wall", "fraction", 1.0 - got, ab, 1e-9, "");
    }

    let g = "Nodal aberration theory";
    {
        // stop 20 mm before an N-BK7 singlet (R 60 / −300, 5 mm), image plane at the paraxial focus;
        // the whole system after the stop can be turned rigidly about the stop by `b` degrees
        let lens = |b: f64| {
            let (sb, z) = (b.to_radians().sin(), [20.0, 25.0, 119.4491656526083]);
            let c = |n: f64| json!({"Constant": {"n": n, "k": 0.0}});
            json!({"name": "singlet", "stop": 0, "ambient": c(1.0), "rows": [
                {"name": "stop", "radius": null, "thickness": 20.0, "material": c(1.0), "semi_diameter": 5.0},
                {"name": "f", "radius": 60.0, "thickness": 5.0, "material": {"Catalog": {"name": "N-BK7"}}, "semi_diameter": 8.0, "tilt": [b, 0.0, 0.0], "decenter": [0.0, -z[0] * sb]},
                {"name": "b", "radius": -300.0, "thickness": 94.4491656526083, "material": c(1.0), "semi_diameter": 8.0, "tilt": [b, 0.0, 0.0], "decenter": [0.0, -z[1] * sb]},
                {"name": "img", "radius": null, "thickness": 0.0, "material": c(1.0), "semi_diameter": 30.0, "tilt": [b, 0.0, 0.0], "decenter": [0.0, -z[2] * sb]}]})
        };
        let src = json!({"kind": "collimated", "radius": 1.25, "fields": [[0.0, 0.0], [0.0, 0.5]]});
        let sd = run_cmd(&json!({"cmd": "seidel", "prescription": lens(0.0), "wl": 0.5876, "source": src}));
        let na = run_cmd(&json!({"cmd": "nodal_aberrations", "prescription": lens(0.0), "wl": 0.5876, "source": src, "n": 21}));
        let w = &sd["wavefront_waves"];
        let ra = na["astigmatism"]["c2"][0].as_f64().unwrap() / (w["W222"].as_f64().unwrap() / 2.0);
        let rc = na["coma"]["d1"][0].as_f64().unwrap() / (w["W131"].as_f64().unwrap() / 3.0);
        rep.add("NAT-1", g, "Centered singlet at f/38, 0.5° field: field-quadratic astigmatism coefficient c₂ of the real-ray Zernike fits against Seidel", "Third order: c₂ = −W222/2 (the wavefront fit uses OPD = ray path − reference, the opposite sign to W)", "c₂ / (W222/2)", -1.0, ra, 1e-3, "");
        rep.add("NAT-2", g, "Same: field-linear coma coefficient d₁", "Third order: d₁ = −W131/3", "d₁ / (W131/3)", -1.0, rc, 0.01, "Fifth-order coma makes up the rest; at f/9.5 and 3° the ratio is −1.12.");
        let mut off = 0.0f64;
        for v in [&na["coma"]["node_deg"], &na["astigmatism"]["nodes_deg"][0], &na["astigmatism"]["nodes_deg"][1], &na["focus"]["centre_deg"]] {
            off = off.max(v[0].as_f64().unwrap().hypot(v[1].as_f64().unwrap()));
        }
        rep.add("NAT-3", g, "Same: coma node, both astigmatism nodes and the image-surface center", "Rotational symmetry puts every node on axis (Thompson 2005)", "deg", 0.0, off, 1e-4, "The astigmatism nodes are the roots of c₀ + c₂H², so rounding noise in c₀ (~1e-12 waves) shows as its square root.");
        let src = json!({"kind": "collimated", "radius": 5.0, "fields": [[0.0, 0.0], [0.0, 3.0]]});
        let nt = run_cmd(&json!({"cmd": "nodal_aberrations", "prescription": lens(1.0), "wl": 0.5876, "source": src, "n": 21}));
        let pt = |v: &Value| (v[0].as_f64().unwrap(), v[1].as_f64().unwrap());
        let d = |p: (f64, f64)| p.0.hypot(p.1 + 1.0);
        let (a0, a1) = (pt(&nt["astigmatism"]["nodes_deg"][0]), pt(&nt["astigmatism"]["nodes_deg"][1]));
        let dev = d(pt(&nt["coma"]["node_deg"])).max(d(pt(&nt["focus"]["centre_deg"]))).max(d(((a0.0 + a1.0) / 2.0, (a0.1 + a1.1) / 2.0)));
        rep.add("NAT-4", g, "The singlet, its image plane included, turned rigidly by 1° about the stop (f/9.5, ±3° field grid)", "The aberration field is the centered one shifted to the new axis: coma node, astigmatism node pair and image-surface center at 1° the other way", "deg", 0.0, dev, 0.05, &format!("astigmatism nodes {:.3}° apart (higher-order binodal split).", (a0.0 - a1.0).hypot(a0.1 - a1.1)));
    }

    let g = "Optimization (damped least squares)";
    {
        // A paraboloid with its image plane 2 mm out of focus; only the image distance varies.
        let mirror = RowSpec { conic: -1.0, mirror: true, ..RowSpec::simple(Some(-200.0), -102.0, Material::constant(1.5), Some(30.0)) };
        let p = presc(vec![mirror, RowSpec::simple(None, 0.0, Material::constant(1.0), None)], None);
        let res = optimise(p, 0.55, json!({"kind": "collimated", "fields": [[0, 0]], "radius": 25, "n": 9}),
            json!([{"row": 0, "param": "thickness"}]), json!({"spot_weight": 1}));
        let t = res["variables"][0]["value"].as_f64().unwrap();
        rep.add("OPT-1", g, "Focus a defocused paraboloid (R = −200 mm, image plane at −102 mm) by varying only the image distance", "Paraxial and real focus of a paraboloid coincide at R/2 = −100 mm", "mm", -100.0, t, 1e-7, "Merit: RMS spot of a 9 × 9 grid, f/4 beam.");
        rep.add("OPT-2", g, "Same: RMS spot after optimization", "Zero for a stigmatic focus", "µm", 0.0, res["now"]["rms_um"].as_f64().unwrap(), 1e-6, "");
    }
    {
        // Best-form singlet: bend a thin n = 1.5 lens at f/25 for minimum spherical aberration with EFL held at 100 mm.
        let p = presc(vec![
            RowSpec::simple(Some(100.0), 1.0, Material::constant(1.5), None),
            RowSpec::simple(Some(-100.0), 99.0, Material::constant(1.0), None),
            RowSpec::simple(None, 0.0, Material::constant(1.0), None),
        ], None);
        let res = optimise(p.clone(), 0.55, json!({"kind": "collimated", "fields": [[0, 0]], "radius": 2.0, "n": 9}),
            json!([{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}, {"row": 1, "param": "thickness"}]),
            json!({"spot_weight": 1, "efl": {"value": 100.0, "weight": 100.0}}));
        let c1 = res["variables"][0]["value"].as_f64().unwrap();
        let c2 = res["variables"][1]["value"].as_f64().unwrap();
        let q = (c1 + c2) / (c1 - c2);
        let n: f64 = 1.5;
        let q_theory = 2.0 * (n * n - 1.0) / (n + 2.0);
        rep.add("OPT-3", g, "Best-form singlet (n = 1.5, f = 100 mm, f/25, 1 mm thick): shape factor q = (c₁+c₂)/(c₁−c₂) that minimizes the spot", "Third-order thin-lens theory, object at infinity: q = 2(n²−1)/(n+2) = 0.714 (Born & Wolf §5.5; Smith, Modern Optical Engineering §10)", "", q_theory, q, 0.02, "Variables: both curvatures and the image distance; EFL held at 100 mm by a weighted target. Tolerance covers the 1 mm thickness and the finite aperture, which third-order thin-lens theory ignores.");
        rep.add("OPT-4", g, "Same: EFL after optimization", "Target 100 mm", "mm", 100.0, res["now"]["efl"].as_f64().unwrap(), 1e-3, "");
        // several configurations (0.21): one configuration reproduces the plain run; conflicting EFL targets on a shared variable meet at the weighted mean
        let src = json!({"kind": "collimated", "fields": [[0, 0]], "radius": 2.0, "n": 9});
        let vars = json!([{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}, {"row": 1, "param": "thickness"}]);
        let ops = json!({"spot_weight": 1, "efl": {"value": 100.0, "weight": 100.0}});
        let plain = optimize::run(&json!({"cmd": "optimize", "prescription": p, "wl": 0.55, "source": src, "variables": vars, "operands": ops, "max_iter": 200})).unwrap();
        let one = optimize::run(&json!({"cmd": "optimize", "prescription": p, "wl": 0.55, "source": src, "variables": vars, "operands": ops, "max_iter": 200, "configs": [{"prescription": p}]})).unwrap();
        let same = (0..3).map(|j| (plain["variables"][j]["value"].as_f64().unwrap() - one["variables"][j]["value"].as_f64().unwrap()).abs()).fold(0.0, f64::max).max((plain["merit"].as_f64().unwrap() - one["merit"].as_f64().unwrap()).abs());
        rep.add("OPT-5", g, "Multi-configuration optimizer given a single configuration (the singlet above)", "Identical to the single-configuration run", "max |Δ|", 0.0, same, 0.0, "");
        let mut worst = 0.0f64;
        let mut note = String::new();
        for (w1, w2) in [(1.0, 1.0), (1.0, 3.0)] {
            let e = |v: f64| json!({"spot_weight": 0, "efl": {"value": v, "weight": 1.0}});
            let r = optimize::run(&json!({"cmd": "optimize", "prescription": p, "wl": 0.55, "source": src, "variables": [{"row": 0, "param": "curvature"}], "operands": e(100.0), "max_iter": 200,
                "configs": [{"prescription": p, "operands": e(90.0), "weight": w1}, {"prescription": p, "operands": e(110.0), "weight": w2}]})).unwrap();
            let efl = r["configs"][0]["now"]["efl"].as_f64().unwrap();
            let want = (90.0 * w1 + 110.0 * w2) / (w1 + w2);
            worst = worst.max((efl - want).abs());
            note += &format!("weights {w1}:{w2}: EFL {efl:.6} mm (expected {want}); ");
        }
        rep.add("OPT-6", g, "Two identical configurations of the singlet with EFL targets 90 and 110 mm, one shared variable (front curvature), configuration weights 1:1 and 1:3", "Least squares meets at the weighted mean target: 100 and 105 mm", "mm", 0.0, worst, 1e-6, &note);
        // merit function editor (0.25): a custom operand reading the EFL from first_order reproduces the built-in EFL operand;
        // a ≤ limit inactive at the optimum changes nothing
        {
            let cu = json!({"spot_weight": 1, "custom": [{"cmd": {"cmd": "first_order"}, "path": "efl", "value": 100.0, "weight": 100.0}, {"cmd": {"cmd": "seidel", "source": src}, "path": "wavefront_waves.W040", "agg": "maxabs", "op": "max", "value": 1e3}]});
            let r = optimize::run(&json!({"cmd": "optimize", "prescription": p, "wl": 0.55, "source": src, "variables": vars, "operands": cu, "max_iter": 200})).unwrap();
            let d = (0..3).map(|j| (plain["variables"][j]["value"].as_f64().unwrap() - r["variables"][j]["value"].as_f64().unwrap()).abs()).fold(0.0, f64::max).max((plain["merit"].as_f64().unwrap() - r["merit"].as_f64().unwrap()).abs());
            rep.add("OPT-7", g, "Merit function editor: the best-form singlet with its EFL held by a custom operand (first_order → efl, target 100 mm, weight 100) plus an inactive limit (|W040| ≤ 1000 waves from seidel)", "The same optimum as the built-in EFL operand (to the optimizer’s convergence, 1e-5)", "max |Δ|", 0.0, d, 1e-5, &format!("Custom values at the end: EFL {:.6} mm, W040 {:.4} waves.", r["now"]["custom"][0].as_f64().unwrap_or(f64::NAN), r["now"]["custom"][1].as_f64().unwrap_or(f64::NAN)));
        }
        // coating designer (0.21)
        {
            let g = "Thin-film coating designer";
            let cst = |n: f64, k: f64| json!({"Constant": {"n": n, "k": k}});
            let ns: f64 = 1.52;
            let nl = ns.sqrt();
            let lay = |n: f64, d: f64| json!({"Layer": {"medium": {"Iso": cst(n, 0.0)}, "thickness": {"Nm": d}, "label": ""}});
            let q = |items: Value, extra: Value| { let mut r = json!({"cmd": "coating_optimize", "coating": {"name": "t", "items": items}, "n_in": cst(1.0, 0.0), "n_out": cst(ns, 0.0), "targets": [{"quantity": "R", "wl": 0.55, "value": 0.0}], "max_iter": 200}); for (k, v) in extra.as_object().unwrap() { r[k] = v.clone(); } coatdesign::run(&r).unwrap() };
            let qw = 550.0 / (4.0 * nl);
            let a = q(json!([lay(nl, 80.0)]), json!({}));
            let d = a["coating"]["items"][0]["Layer"]["thickness"]["Nm"].as_f64().unwrap();
            rep.add("CDS-1", g, "Coating designer: one layer of index √n_s on n_s = 1.52, started at 80 nm, target R = 0 at 550 nm", "Quarter-wave thickness λ/(4n) = 111.527 nm, R = 0 (R is quadratic in the thickness error, so R ≈ 10⁻¹³ leaves ~10⁻⁴ nm)", "nm", qw, d, 1e-3, &format!("R after: {:.2e}; {} iterations.", a["targets"][0]["now"][0].as_f64().unwrap(), a["iterations"]));
            let b = q(json!([lay(nl, 40.0), lay(2.1, 3.0), lay(nl, 40.0)]), json!({"remove_below_nm": 2.0}));
            let nb = b["coating"]["items"].as_array().unwrap().len();
            let db = b["coating"]["items"][0]["Layer"]["thickness"]["Nm"].as_f64().unwrap();
            rep.add("CDS-2", g, "Same target from a split low-index layer with a 3 nm high-index layer between (40 / 3 / 40 nm), removing layers that fall below 2 nm", "The high-index layer is removed, its neighbors merge into one quarter-wave layer: 1 layer of 111.527 nm", "nm", qw, if nb == 1 { db } else { f64::NAN }, 1e-3, &format!("{} layer(s) left, {} removed or merged.", nb, b["removed"]));
            let ret = q(json!([lay(1.46, 100.0), lay(2.3, 50.0), json!({"Layer": {"medium": {"Iso": cst(0.13, 3.3)}, "thickness": {"Nm": 200.0}, "label": ""}})]), json!({"variables": [{"layer": 0}, {"layer": 1}], "n_out": cst(1.5, 0.0), "targets": [{"quantity": "retardance_r", "wl": 0.633, "aoi_deg": 45.0, "value": 0.0}]}));
            let st = ret["coating"].clone();
            let chk = run_cmd(&json!({"cmd": "coating_scan", "coating": st, "n_in": cst(1.0, 0.0), "n_out": cst(1.5, 0.0), "scan": "angle", "from": 45.0, "to": 45.0, "steps": 1, "wl": 0.633}));
            let r_scan = (chk["phase_rp"][0].as_f64().unwrap() - chk["phase_rs"][0].as_f64().unwrap() + 1080.0) % 360.0 - 180.0;
            rep.add("CDS-3", g, "Overcoated silver fold mirror (SiO₂-like 1.46 / 2.3 / silver 0.13+3.3i): tune both dielectric layers for zero reflection retardance at 45°, 633 nm; checked with the Coatings scan", "Retardance 0° at 45° (phase of r_p − r_s + 180°)", "deg", 0.0, r_scan, 1e-6, &format!("layers {:.2} nm and {:.2} nm.", st["items"][0]["Layer"]["thickness"]["Nm"].as_f64().unwrap(), st["items"][1]["Layer"]["thickness"]["Nm"].as_f64().unwrap()));
        }
        let _ = SurfaceKind::Standard;
    }
}

fn run_cmd(req: &Value) -> Value {
    serde_json::from_str(&crate::call(&req.to_string())).unwrap()
}

/// Bessel J₀ (Numerical Recipes §6.5) for the encircled-energy reference.
fn bessel_j0(x: f64) -> f64 {
    let ax = x.abs();
    if ax < 8.0 {
        let y = x * x;
        let a1 = 57568490574.0 + y * (-13362590354.0 + y * (651619640.7 + y * (-11214424.18 + y * (77392.33017 + y * (-184.9052456)))));
        let a2 = 57568490411.0 + y * (1029532985.0 + y * (9494680.718 + y * (59272.64853 + y * (267.8532712 + y))));
        a1 / a2
    } else {
        let z = 8.0 / ax;
        let y = z * z;
        let xx = ax - 0.785398164;
        let a1 = 1.0 + y * (-0.1098628627e-2 + y * (0.2734510407e-4 + y * (-0.2073370639e-5 + y * 0.2093887211e-6)));
        let a2 = -0.1562499995e-1 + y * (0.1430488765e-3 + y * (-0.6911147651e-5 + y * (0.7621095161e-6 - y * 0.934935152e-7)));
        (std::f64::consts::FRAC_2_PI / ax).sqrt() * (xx.cos() * a1 - z * xx.sin() * a2)
    }
}
