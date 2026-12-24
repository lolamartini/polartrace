//! Validation group "Classical benchmarks from the literature" (0.27).
//!
//! Each case has an independent reference computed here from a textbook
//! formula or theorem — stigmatic surfaces, exact meridional ray tracing,
//! Stokes relations, reciprocity, surface plasmons (a separate three-layer
//! Airy formula), the Pancharatnam–Berry phase and Malus's law — so the engine
//! is checked against physics rather than against itself.
use super::*;
use pt_core::validation::Report;

fn run_cmd(req: &Value) -> Value {
    serde_json::from_str(&crate::call(&req.to_string())).unwrap()
}
fn cst(n: f64, k: f64) -> Value {
    json!({"Constant": {"n": n, "k": k}})
}
fn lay(n: f64, k: f64, nm: f64) -> Value {
    json!({"Layer": {"medium": {"Iso": cst(n, k)}, "thickness": {"Nm": nm}, "label": ""}})
}
fn row(radius: Option<f64>, t: f64, m: Value, sd: Option<f64>, extra: Value) -> Value {
    let mut r = json!({"name": "", "radius": radius, "conic": 0.0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "coating": {"name": "", "items": []}, "mirror": false});
    if let Value::Object(e) = extra {
        for (k, v) in e {
            r[k] = v;
        }
    }
    r
}
fn last_hit(r: &Value) -> Value {
    r["hits"].as_array().and_then(|a| a.last()).cloned().unwrap_or(Value::Null)
}
fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn extend(rep: &mut Report) {
    let g = "Classical benchmarks from the literature";
    let n = 1.5;
    let none = json!({"name": "", "items": []});
    // CLS-1 aplanatic points
    {
        let r = 20.0;
        let (za, zb) = (r + n * r, r + r / n);
        let p = json!({"name": "aplanatic", "ambient": cst(1.0, 0.0), "rows": [row(Some(r), zb, cst(n, 0.0), Some(r), json!({})), row(None, 0.0, cst(n, 0.0), Some(r), json!({}))]});
        let mut w = 0.0f64;
        for h in [0.5, 2.0, 5.0, 10.0, 14.0, 17.0] {
            let (x0, z0) = (h, -10.0);
            let k = [-x0, 0.0, za - z0];
            let kn = (k[0] * k[0] + k[2] * k[2]).sqrt();
            let res = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [x0, 0.0, z0], "k": [k[0] / kn, 0.0, k[2] / kn]}}));
            w = w.max(num(&last_hit(&res)["r"][0]).abs());
        }
        rep.add("CLS-1", g, "Aplanatic points of a sphere (R = 20 mm, n = 1.5): rays in air aimed at C + nR, at heights up to 17 mm (converging at up to 33°), traced to C + R/n", "Abbe/Young aplanatic points: stigmatic imaging at every aperture (Born & Wolf, Principles of Optics, §4.2.3)", "max |x| at the image point (mm)", 0.0, w, 1e-12, "");
    }
    // CLS-2 Descartes ellipsoid
    {
        let r = 20.0;
        let zf = n * r / (n - 1.0);
        let p = json!({"name": "ellipsoid", "ambient": cst(1.0, 0.0), "rows": [row(Some(r), zf, cst(n, 0.0), Some(19.8), json!({"conic": -1.0 / (n * n)})), row(None, 0.0, cst(n, 0.0), Some(r), json!({}))]});
        let mut w = 0.0f64;
        for h in [0.5, 5.0, 10.0, 15.0, 19.0] {
            let res = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [h, 0.0, -5.0], "k": [0.0, 0.0, 1.0]}}));
            w = w.max(num(&last_hit(&res)["r"][0]).abs());
        }
        rep.add("CLS-2", g, "Ellipsoidal refracting surface, conic k = −1/n² (n = 1.5, R = 20 mm): collimated rays at heights up to 19 mm, focus at nR/(n − 1) inside the glass", "Descartes' oval for an object at infinity: the ellipsoid of eccentricity 1/n is free of aberration on axis (Hecht, Optics, §5.2.1)", "max |x| at the focus (mm)", 0.0, w, 1e-12, "");
    }
    // CLS-3 hyperboloid
    {
        let r = 20.0;
        let f = r / (n - 1.0);
        let p = json!({"name": "hyperboloid", "ambient": cst(1.0, 0.0), "rows": [row(None, 10.0, cst(n, 0.0), Some(25.0), json!({})), row(Some(-r), f, cst(1.0, 0.0), Some(25.0), json!({"conic": -n * n})), row(None, 0.0, cst(1.0, 0.0), Some(30.0), json!({}))]});
        let mut w = 0.0f64;
        for h in [0.5, 5.0, 10.0, 15.0, 20.0, 24.0] {
            let res = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [h, 0.0, -5.0], "k": [0.0, 0.0, 1.0]}}));
            w = w.max(num(&last_hit(&res)["r"][0]).abs());
        }
        rep.add("CLS-3", g, "Plano-hyperbolic lens, conic k = −n² (n = 1.5, R = −20 mm): collimated light inside the glass, heights up to 24 mm, focus |R|/(n − 1) beyond the vertex", "The hyperboloid of eccentricity n focuses a collimated beam from the glass perfectly (Hecht, Optics, §5.2.1)", "max |x| at the focus (mm)", 0.0, w, 1e-12, "");
    }
    // CLS-4 exact meridional trace
    {
        let (r, h) = (50.0f64, 45.0f64);
        let i = (h / r).asin();
        let ip = (i.sin() / n).asin();
        let u = i - ip;
        let l = r * (1.0 + ip.sin() / u.sin());
        let p = json!({"name": "sphere", "ambient": cst(1.0, 0.0), "rows": [row(Some(r), l, cst(n, 0.0), Some(r), json!({})), row(None, 0.0, cst(n, 0.0), Some(r), json!({}))]});
        let res = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [h, 0.0, -5.0], "k": [0.0, 0.0, 1.0]}}));
        rep.add("CLS-4", g, "A ray parallel to the axis at h = 45 mm on a sphere of R = 50 mm (incidence 64.2°) into n = 1.5", "Exact meridional trace: sin I = h/R, sin I′ = sin I/n, U′ = I − I′, L′ = R(1 + sin I′/sin U′) (Welford, Aberrations of Optical Systems, §4.2)", "|x| at L′ (mm)", 0.0, num(&last_hit(&res)["r"][0]).abs(), 1e-11, &format!("L′ = {l:.9} mm."));
    }
    // CLS-5 Stokes relations
    {
        let (mut dr, mut dt, mut dph) = (0.0f64, 0.0f64, 0.0f64);
        for th in [0.0f64, 10.0, 25.0, 40.0, 41.0] {
            let t2 = (th.to_radians().sin() / n).asin().to_degrees();
            let a = run_cmd(&json!({"cmd": "coating_scan", "coating": none, "n_in": cst(1.0, 0.0), "n_out": cst(n, 0.0), "scan": "angle", "from": th, "to": th, "steps": 1, "wl": 0.55}));
            let b = run_cmd(&json!({"cmd": "coating_scan", "coating": none, "n_in": cst(n, 0.0), "n_out": cst(1.0, 0.0), "scan": "angle", "from": t2, "to": t2, "steps": 1, "wl": 0.55}));
            for q in ["rs", "rp"] {
                dr = dr.max((num(&a[q][0]) - num(&b[q][0])).abs());
                let pq = format!("phase_{q}");
                if num(&a[q][0]) > 1e-20 {
                    dph = dph.max(((num(&a[pq.as_str()][0]) - num(&b[pq.as_str()][0])).abs() - 180.0).abs());
                }
            }
            for q in ["ts", "tp"] {
                dt = dt.max((num(&a[q][0]) - num(&b[q][0])).abs());
            }
        }
        rep.add("CLS-5", g, "Air | n = 1.5 interface from both sides at matching angles (0–41°, below the critical angle from the glass)", "Stokes relations: r′ = −r and t t′ = 1 − r², hence equal reflectances and transmittances from both sides and reflection phases 180° apart, for s and p (Stokes 1849; Born & Wolf §1.5.3)", "max |ΔR| + |ΔT| + |Δφ − 180°|/100", 0.0, dr + dt + dph / 100.0, 1e-12, "");
    }
    // CLS-6 reciprocity of transmittance
    {
        let items = vec![lay(0.13, 3.3, 12.0), lay(2.1, 0.0, 95.0), lay(1.6, 0.8, 8.0), lay(1.38, 0.0, 60.0)];
        let rev: Vec<Value> = items.iter().rev().cloned().collect();
        let (mut dt, mut min_dr) = (0.0f64, f64::INFINITY);
        for th in [0.0f64, 20.0, 45.0, 70.0] {
            let t2 = (th.to_radians().sin() / 1.52).asin().to_degrees();
            for wl in [0.45, 0.55, 0.7] {
                let a = run_cmd(&json!({"cmd": "coating_scan", "coating": {"name": "f", "items": items}, "n_in": cst(1.0, 0.0), "n_out": cst(1.52, 0.0), "scan": "angle", "from": th, "to": th, "steps": 1, "wl": wl}));
                let b = run_cmd(&json!({"cmd": "coating_scan", "coating": {"name": "b", "items": rev}, "n_in": cst(1.52, 0.0), "n_out": cst(1.0, 0.0), "scan": "angle", "from": t2, "to": t2, "steps": 1, "wl": wl}));
                for q in ["ts", "tp"] {
                    dt = dt.max((num(&a[q][0]) - num(&b[q][0])).abs());
                }
                min_dr = min_dr.min((num(&a["rs"][0]) - num(&b["rs"][0])).abs());
            }
        }
        rep.add("CLS-6", g, "Absorbing four-layer stack (12 nm metal, 95 nm dielectric, 8 nm absorber, 60 nm MgF₂) between air and glass, lit from either side, 0–70°, 450–700 nm", "Reciprocity: the transmittance is the same in both directions even when the layers absorb; the reflectance is not (Macleod, Thin-Film Optical Filters, §2.6)", "max |T_front − T_back|", 0.0, dt, 1e-13, &format!("Smallest |R_front − R_back| over the samples {min_dr:.2e}: the absorption makes the reflectances differ, as it should."));
    }
    // CLS-7 Helmholtz reciprocity of a ray trace
    {
        let gl = |o: [f64; 3], t: [f64; 3]| json!({"global": {"origin": o, "tilt": t}});
        let mut a1 = gl([0.0, 0.0, 0.0], [0.0, 0.0, 0.0]);
        a1["conic"] = json!(-0.5);
        a1["asphere"] = json!([1e-5]);
        let fw = json!({"name": "fw", "ambient": cst(1.0, 0.0), "rows": [row(Some(30.0), 0.0, cst(1.6, 0.0), Some(12.0), a1.clone()), row(Some(-40.0), 0.0, cst(1.0, 0.0), Some(12.0), gl([0.3, 0.0, 6.0], [3.0, -2.0, 0.0])), row(None, 0.0, cst(1.0, 0.0), Some(40.0), gl([0.0, 0.0, 50.0], [0.0, 0.0, 0.0]))]});
        let bw = json!({"name": "bw", "ambient": cst(1.0, 0.0), "rows": [row(Some(-40.0), 0.0, cst(1.6, 0.0), Some(12.0), gl([0.3, 0.0, 6.0], [3.0, -2.0, 0.0])), row(Some(30.0), 0.0, cst(1.0, 0.0), Some(12.0), a1), row(None, 0.0, cst(1.0, 0.0), Some(40.0), gl([0.0, 0.0, -10.0], [0.0, 0.0, 0.0]))]});
        let r0 = [2.0, 1.0, -10.0];
        let kk = [0.03f64, -0.02, 1.0];
        let kn = (kk[0] * kk[0] + kk[1] * kk[1] + kk[2] * kk[2]).sqrt();
        let k0 = kk.map(|v| v / kn);
        let f = run_cmd(&json!({"cmd": "inspect", "prescription": fw, "wl": 0.55, "ray": {"r": r0, "k": k0}}));
        let hf = last_hit(&f);
        let kb: Vec<f64> = (0..3).map(|i| -num(&f["end_k"][i])).collect();
        let b = run_cmd(&json!({"cmd": "inspect", "prescription": bw, "wl": 0.55, "ray": {"r": hf["r"], "k": kb}}));
        let hb = last_hit(&b);
        let mut d = 0.0f64;
        for i in 0..3 {
            d = d.max((num(&hb["r"][i]) - r0[i]).abs()).max((num(&b["end_k"][i]) + k0[i]).abs());
        }
        d = d.max((num(&hb["opl_cum"]) - num(&hf["opl_cum"])).abs()).max((num(&hb["transmission_cum"]) - num(&hf["transmission_cum"])).abs());
        rep.add("CLS-7", g, "A ray through a tilted, decentered asphere/sphere singlet (bare surfaces, Fresnel losses), then reversed from its end point through the reversed system", "Helmholtz reciprocity: the reversed ray retraces the path to the start point and direction, with the same optical path and the same transmittance", "max deviation (mm, or absolute)", 0.0, d, 1e-12, "");
    }
    // CLS-8 Kretschmann surface plasmon resonance against the Airy formula
    {
        let (np, eps, d, wl) = (1.515f64, C::new(-18.3, 0.48), 50.0f64, 0.6328f64);
        let nm = eps.sqrt();
        let r = run_cmd(&json!({"cmd": "coating_scan", "coating": {"name": "Ag", "items": [lay(nm.re, nm.im, d)]}, "n_in": cst(np, 0.0), "n_out": cst(1.0, 0.0), "scan": "angle", "from": 40.0, "to": 48.0, "steps": 800, "wl": wl}));
        let k0 = 2.0 * std::f64::consts::PI / (wl * 1000.0);
        let mut w = 0.0f64;
        let mut best = (f64::INFINITY, 0.0);
        for (i, th) in r["x"].as_array().unwrap().iter().enumerate() {
            let th = num(th);
            let a = np * th.to_radians().sin();
            let kz = |e: C| { let s = (e - C::new(a * a, 0.0)).sqrt(); if s.im < 0.0 { -s } else { s } };
            let (e0, e1, e2) = (C::new(np * np, 0.0), eps, C::new(1.0, 0.0));
            let (q0, q1, q2) = (kz(e0), kz(e1), kz(e2));
            let rp = |ei: C, qi: C, ej: C, qj: C| (ej * qi - ei * qj) / (ej * qi + ei * qj);
            let (r01, r12) = (rp(e0, q0, e1, q1), rp(e1, q1, e2, q2));
            let ph = (C::new(0.0, 2.0 * k0 * d) * q1).exp();
            let rr = (r01 + r12 * ph) / (C::new(1.0, 0.0) + r01 * r12 * ph);
            let got = num(&r["rp"][i]);
            w = w.max((rr.norm_sqr() - got).abs());
            if got < best.0 {
                best = (got, th);
            }
        }
        let est = ((-eps.re / (-eps.re - 1.0)).sqrt() / np).asin().to_degrees();
        rep.add("CLS-8", g, "Kretschmann configuration: glass prism (n = 1.515) | 50 nm silver (ε = −18.3 + 0.48i, about 633 nm) | air, p-polarized, 40–48°", "Three-layer Airy formula r = (r₀₁ + r₁₂e^{2ik_z1 d})/(1 + r₀₁r₁₂e^{2ik_z1 d}) written out independently (Raether, Surface Plasmons, 1988, §2.2)", "max |ΔR_p|", 0.0, w, 1e-12,
            &format!("Resonance minimum R_p = {:.4} at {:.2}°; the bulk plasmon dispersion relation sin θ = √(ε/(ε+1))/n_p gives {:.2}° (a 50 nm film shifts it slightly).", best.0, best.1, est));
    }
    // CLS-9 Pancharatnam–Berry phase
    {
        let (dn, wl) = (0.1f64, 0.55f64);
        let d = wl * 1000.0 / (2.0 * dn);
        let mut dev = 0.0f64;
        let mut base: Option<f64> = None;
        for al in [0.0f64, 15.0, 30.0, 45.0, 60.0, 90.0, 135.0] {
            let film = json!({"name": "hwp", "items": [{"Layer": {"medium": {"Biaxial": {"n": [cst(1.5, 0.0), cst(1.5, 0.0), cst(1.6, 0.0)], "phi_deg": al, "theta_deg": 90.0, "psi_deg": 0.0}}, "thickness": {"Nm": d}, "label": ""}}]});
            let p = json!({"name": "pb", "ambient": cst(1.55, 0.0), "rows": [row(None, 1.0, cst(1.55, 0.0), Some(5.0), json!({"coating": film})), row(None, 0.0, cst(1.55, 0.0), Some(5.0), json!({}))]});
            let res = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": wl, "ray": {"r": [0.0, 0.0, -1.0], "k": [0.0, 0.0, 1.0]}}));
            let j = &res["hits"][0]["jones"];
            let z = |a: usize, b: usize| C::new(num(&j[a][b][0]), num(&j[a][b][1]));
            // ⟨L|J|R⟩ with R = (1, −i)/√2 and L = (1, i)/√2 (this engine's S₃ > 0 for (1, −i))
            let rv = [C::new(std::f64::consts::FRAC_1_SQRT_2, 0.0), C::new(0.0, -std::f64::consts::FRAC_1_SQRT_2)];
            let jr = [z(0, 0) * rv[0] + z(0, 1) * rv[1], z(1, 0) * rv[0] + z(1, 1) * rv[1]];
            let x = rv[0] * jr[0] + rv[1] * jr[1];
            let ph = x.arg().to_degrees();
            match base {
                None => base = Some(ph),
                Some(b0) => {
                    let mut dd = (ph - b0) - (-2.0 * al);
                    dd = (dd + 540.0).rem_euclid(360.0) - 180.0;
                    dev = dev.max(dd.abs());
                }
            }
            dev = dev.max((x.norm() - 1.0).abs());
        }
        rep.add("CLS-9", g, "A half-wave uniaxial film (Δn = 0.1, 2.75 µm, absentee for both waves) at normal incidence, turned through α = 0…135°; right-circular input", "Pancharatnam–Berry (geometric) phase: the left-circular output's phase changes by 2α as the plate turns, with unit conversion (Berry, J. Mod. Opt. 34, 1401 (1987); Bhandari, Phys. Rep. 281, 1 (1997))", "max |Δφ − 2α| (deg) + |1 − |t_LR||", 0.0, dev, 1e-9, "");
    }
    // CLS-10 Malus's law
    {
        let pol = |a: f64| json!({"grating": {"model": "ideal", "period_um": 1.0, "depth_um": 0.0, "fill": 0.5, "angle_deg": a, "order": 0, "ridge": cst(1.0, 0.0), "groove": null, "harmonics": 1, "t_pass": 1.0, "t_block": 0.0}});
        let mut w = 0.0f64;
        for th in [0.0f64, 15.0, 30.0, 45.0, 60.0, 89.0, 90.0] {
            let p = json!({"name": "malus", "ambient": cst(1.0, 0.0), "rows": [row(None, 5.0, cst(1.0, 0.0), Some(10.0), pol(0.0)), row(None, 5.0, cst(1.0, 0.0), Some(10.0), pol(th)), row(None, 0.0, cst(1.0, 0.0), Some(10.0), json!({}))]});
            let res = run_cmd(&json!({"cmd": "inspect", "prescription": p, "wl": 0.55, "ray": {"r": [0.0, 0.0, -1.0], "k": [0.0, 0.0, 1.0]}}));
            w = w.max((num(&last_hit(&res)["transmission_cum"]) - 0.5 * th.to_radians().cos().powi(2)).abs());
        }
        rep.add("CLS-10", g, "Two ideal linear polarizers with their axes θ = 0…90° apart, unpolarized light", "Malus's law: T = ½cos²θ (Malus 1809; Born & Wolf §1.4.2)", "max |ΔT|", 0.0, w, 1e-15, "");
    }
    // CLS-11 Fabry–Pérot slab: Airy function
    {
        let (ns, d_nm) = (1.5f64, 10_000.0f64);
        let mut w = 0.0f64;
        for th in [0.0f64, 30.0, 60.0] {
            let r = run_cmd(&json!({"cmd": "coating_scan", "coating": {"name": "slab", "items": [lay(ns, 0.0, d_nm)]}, "n_in": cst(1.0, 0.0), "n_out": cst(1.0, 0.0), "scan": "wavelength", "from": 0.5, "to": 0.6, "steps": 400, "aoi_deg": th}));
            let ci = th.to_radians().cos();
            let st = th.to_radians().sin() / ns;
            let ct = (1.0 - st * st).sqrt();
            let rs = (ci - ns * ct) / (ci + ns * ct);
            let rp = (ns * ci - ct) / (ns * ci + ct);
            for (i, wl) in r["x"].as_array().unwrap().iter().enumerate() {
                let delta = 4.0 * std::f64::consts::PI * ns * d_nm * ct / (num(wl) * 1000.0);
                for (rr, key) in [(rs * rs, "ts"), (rp * rp, "tp")] {
                    let t = (1.0 - rr).powi(2) / (1.0 + rr * rr - 2.0 * rr * delta.cos());
                    w = w.max((t - num(&r[key][i])).abs());
                }
            }
        }
        rep.add("CLS-11", g, "A 10 µm glass slab (n = 1.5) in air, 500–600 nm, at 0°, 30° and 60°, s and p", "Fabry–Pérot Airy function T = (1 − R)²/(1 + R² − 2R cos δ), δ = 4πnd cos θ_t/λ, R from the Fresnel equations (Born & Wolf §7.6.1)", "max |ΔT|", 0.0, w, 1e-12, "");
    }
}
