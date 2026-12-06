//! `ghost_focus`: where the double-reflection ghosts of a laser beam come to
//! focus, and how much they concentrate its fluence.
//!
//! The system is taken on axis (a centred, refracting sequential
//! prescription) and the beam as a Gaussian of 1/e² radius w and beam
//! quality M², with its waist `waist_z` mm before the first surface. The
//! complex beam parameter, in reduced form q̂ = q/n with 1/q = 1/R − iM²λ/(πnw²),
//! is carried by the paraxial reduced ABCD matrices:
//!
//! * transfer by d in index n: [[1, d/n], [0, 1]];
//! * refraction at curvature c from n₁ to n₂: [[1, 0], [−(n₂ − n₁)c, 1]];
//! * reflection at curvature c in index n, unfolded: [[1, 0], [2nc·s, 1]] with s = +1 when the
//!   beam meets the surface travelling +z and −1 travelling −z (a concave face
//!   seen by the beam focuses).
//!
//! A ghost (i, j), i < j, runs forward to surface j, reflects, travels back to
//! surface i, reflects and runs forward to the image plane. On every segment of
//! the unfolded path the waist sits where Re q = 0: z* = −n Re q̂ from the
//! segment start, w₀² = −M²λ/(π Im(1/q̂)) at z*. The smallest beam along the
//! path gives the concentration C = (w_in/w_min)², and the ghost's peak
//! fluence is F = R_i R_j C F_in, with F_in = 2E/(πw_in²) for a pulse of
//! energy E (or 2P/(πw²) irradiance for a CW power P). Reflectances are the
//! row's coating at normal incidence, else uncoated Fresnel ((n₁ − n₂)/(n₁ + n₂))²;
//! `reflectance` overrides them. The image surface reflects only when given a
//! reflectance (a sensor or a window behind the focus). Transmission losses on
//! the way are neglected (conservative).
use super::*;
use pt_core::material::Material;

#[derive(Clone, Copy)]
struct Q {
    re: f64,
    im: f64,
}
impl Q {
    fn inv(self) -> Q {
        let d = self.re * self.re + self.im * self.im;
        Q { re: self.re / d, im: -self.im / d }
    }
}
/// q̂' = (A q̂ + B)/(C q̂ + D)
fn abcd(q: Q, a: f64, b: f64, c: f64, d: f64) -> Q {
    let (nr, ni) = (a * q.re + b, a * q.im);
    let (dr, di) = (c * q.re + d, c * q.im);
    let den = dr * dr + di * di;
    Q { re: (nr * dr + ni * di) / den, im: (ni * dr - nr * di) / den }
}
fn radius2(q: Q, lam: f64) -> f64 {
    -lam / (std::f64::consts::PI * q.inv().im)
}

struct Sys {
    z: Vec<f64>,
    c: Vec<f64>,
    n: Vec<f64>, // n[k]: medium after surface k; n_before(k) = if k == 0 { ambient } else { n[k − 1] }
    amb: f64,
    names: Vec<String>,
    mat_names: Vec<String>,
}
impl Sys {
    fn nb(&self, k: usize) -> f64 {
        if k == 0 { self.amb } else { self.n[k - 1] }
    }
}

/// The surfaces visited by ghost (i, j) (None: nominal): (surface, reflect?) in order.
fn path(nsurf: usize, g: Option<(usize, usize)>) -> Vec<(usize, bool)> {
    let last = nsurf - 1;
    match g {
        None => (0..=last).map(|k| (k, false)).collect(),
        Some((i, j)) => {
            let mut v: Vec<(usize, bool)> = (0..j).map(|k| (k, false)).collect();
            v.push((j, true));
            for k in (i + 1..j).rev() {
                v.push((k, false));
            }
            v.push((i, true));
            for k in i + 1..=last {
                v.push((k, false));
            }
            v
        }
    }
}

struct Walk {
    w_min: f64,
    at: Value,
    w_image: f64,
    segs: Vec<Value>,
}

fn walk(sys: &Sys, steps: &[(usize, bool)], q_in: Q, lam: f64) -> Walk {
    let mut q = q_in;
    let mut dir = 1.0;
    let mut w_min = f64::INFINITY;
    let mut at = Value::Null;
    let mut segs_out = vec![];
    let mut w_image = f64::NAN;
    for (si, &(k, refl)) in steps.iter().enumerate() {
        let nin = if dir > 0.0 { sys.nb(k) } else { sys.n[k] };
        if refl {
            q = abcd(q, 1.0, 0.0, 2.0 * nin * sys.c[k] * dir, 1.0);
            dir = -dir;
        } else {
            let nout = if dir > 0.0 { sys.n[k] } else { sys.nb(k) };
            q = abcd(q, 1.0, 0.0, -(nout - nin) * sys.c[k] * dir, 1.0);
        }
        if si + 1 == steps.len() {
            w_image = radius2(q, lam).sqrt();
            if w_image < w_min {
                w_min = w_image;
                at = json!({"segment": segs_out.len().saturating_sub(1), "surface": k, "z": sys.z[k], "distance_mm": 0.0, "inside_glass": false, "medium": "image", "on_image": true});
            }
            break;
        }
        let nk = steps[si + 1].0;
        let len = (sys.z[nk] - sys.z[k]).abs();
        let n = if dir > 0.0 { sys.n[k] } else { sys.nb(k) };
        let medium = if dir > 0.0 { sys.mat_names[k + 1].clone() } else { sys.mat_names[k].clone() };
        // waist inside this segment
        let zs = -n * q.re;
        let (zw, ww) = if zs > 0.0 && zs < len {
            let qw = Q { re: 0.0, im: q.im };
            (zs, radius2(qw, lam).sqrt())
        } else {
            let a = radius2(q, lam).sqrt();
            let qe = Q { re: q.re + len / n, im: q.im };
            let b = radius2(qe, lam).sqrt();
            if a <= b { (0.0, a) } else { (len, b) }
        };
        let zg = sys.z[k] + dir * zw;
        let inside = n > 1.01;
        segs_out.push(json!({"from": sys.names[k], "to": sys.names[nk], "from_row": k, "to_row": nk, "direction": if dir > 0.0 { "+z" } else { "−z" },
            "n": n, "medium": medium, "length_mm": len, "min_radius_mm": ww, "min_at_z": zg, "waist_inside": zs > 0.0 && zs < len}));
        if ww < w_min {
            w_min = ww;
            let dnear = zw.min(len - zw);
            at = json!({"segment": segs_out.len() - 1, "surface": if zw <= len - zw { k } else { nk }, "z": zg, "distance_mm": dnear, "inside_glass": inside, "medium": medium, "on_image": false});
        }
        q = Q { re: q.re + len / n, im: q.im };
    }
    Walk { w_min, at, w_image, segs: segs_out }
}

fn mat_index(m: &Value, wl: f64) -> Result<f64, String> {
    let mm: Material = serde_json::from_value(m.clone()).map_err(|e| format!("material: {e}"))?;
    let n = mm.index(wl).re;
    if !n.is_finite() || n <= 0.0 {
        return Err("a material has no index at this wavelength".into());
    }
    Ok(n)
}
fn mat_name(m: &Value, n: f64) -> String {
    if n <= 1.01 {
        return "air".into();
    }
    if let Some(c) = m.get("Catalog").and_then(|c| c["name"].as_str()) {
        return c.to_string();
    }
    format!("n = {n:.4}")
}

pub fn run(req: &Value) -> Result<Value, String> {
    let p = &req["prescription"];
    let rows = p["rows"].as_array().ok_or("prescription with rows is required")?;
    if rows.len() < 2 {
        return Err("the prescription needs at least one surface and an image".into());
    }
    let wl = req["wl"].as_f64().unwrap_or(1.064);
    for (k, r) in rows.iter().enumerate() {
        if r["mirror"].as_bool() == Some(true) {
            return Err(format!("row {k} is a mirror: ghost_focus handles centred refracting systems"));
        }
        let t = r["tilt"].as_array().is_some_and(|a| a.iter().any(|x| x.as_f64().unwrap_or(0.0) != 0.0));
        let d = r["decenter"].as_array().is_some_and(|a| a.iter().any(|x| x.as_f64().unwrap_or(0.0) != 0.0));
        if t || d || !r["global"].is_null() {
            return Err(format!("row {k} is tilted or decentred: ghost_focus works on axis"));
        }
    }
    let amb = mat_index(&p["ambient"], wl)?;
    let mut sys = Sys { z: vec![], c: vec![], n: vec![], amb, names: vec![], mat_names: vec![mat_name(&p["ambient"], amb)] };
    let mut z = 0.0;
    for (k, r) in rows.iter().enumerate() {
        sys.z.push(z);
        sys.c.push(match r["radius"].as_f64() { Some(rr) if rr != 0.0 && rr.is_finite() => 1.0 / rr, _ => 0.0 });
        let n = mat_index(&r["material"], wl)?;
        sys.n.push(n);
        sys.mat_names.push(mat_name(&r["material"], n));
        sys.names.push(match r["name"].as_str() { Some(s) if !s.is_empty() => s.to_string(), _ => if k + 1 == rows.len() { "image".into() } else { format!("S{}", k + 1) } });
        z += r["thickness"].as_f64().unwrap_or(0.0);
    }
    let nsurf = rows.len();
    // reflectances
    let ov = &req["reflectance"];
    let mut refl = vec![f64::NAN; nsurf];
    for k in 0..nsurf {
        let given = if let Some(a) = ov.as_array() { a.get(k).and_then(|v| v.as_f64()) } else { None }.or(if k + 1 < nsurf { ov.get("default").and_then(|v| v.as_f64()) } else { None });
        refl[k] = match given {
            Some(r) => r,
            None if k + 1 == nsurf => 0.0,
            None => {
                let coat = &rows[k]["coating"];
                let has = coat.get("items").and_then(|i| i.as_array()).is_some_and(|a| !a.is_empty());
                let (n1, n2) = (sys.nb(k), sys.n[k]);
                if has {
                    let nin = if k == 0 { p["ambient"].clone() } else { rows[k - 1]["material"].clone() };
                    let cs = super::handle_req(&json!({"cmd": "coating_scan", "coating": coat, "n_in": nin, "n_out": rows[k]["material"], "scan": "angle", "wl": wl, "from": 0, "to": 0, "steps": 1}))?;
                    0.5 * (cs["rs"][0].as_f64().unwrap_or(f64::NAN) + cs["rp"][0].as_f64().unwrap_or(f64::NAN))
                } else {
                    ((n1 - n2) / (n1 + n2)).powi(2)
                }
            }
        };
        if !(refl[k] >= 0.0 && refl[k] <= 1.0) {
            return Err(format!("reflectance of row {k} must be in [0, 1]"));
        }
    }
    let beam = &req["beam"];
    let w_in = beam["radius_mm"].as_f64().unwrap_or(1.0);
    if !(w_in > 0.0) {
        return Err("beam.radius_mm must be positive".into());
    }
    let m2 = beam["m2"].as_f64().unwrap_or(1.0).max(1.0);
    let wz = beam["waist_z"].as_f64().unwrap_or(0.0);
    let lam = m2 * wl * 1e-3; // mm
    // reduced q̂ at the first surface (ambient n): q = wz + i zR, zR = π n w² / λ
    let zr = std::f64::consts::PI * amb * w_in * w_in / lam;
    let q_in = Q { re: wz / amb, im: zr / amb };
    let w_surf = radius2(q_in, lam).sqrt();
    let laser = &req["laser"];
    let (f_in, unit) = if let Some(e) = laser["energy_j"].as_f64() {
        (2.0 * e / (std::f64::consts::PI * (w_surf * 0.1).powi(2)), "J/cm²")
    } else if let Some(pw) = laser["power_w"].as_f64() {
        (2.0 * pw / (std::f64::consts::PI * (w_surf * 0.1).powi(2)), "W/cm²")
    } else {
        (f64::NAN, "")
    };
    let lidt = laser["lidt"].as_f64();
    let nominal = walk(&sys, &path(nsurf, None), q_in, lam);
    let mut ghosts = vec![];
    for j in 0..nsurf {
        for i in 0..j {
            let rr = refl[i] * refl[j];
            if rr <= 0.0 {
                continue;
            }
            let w = walk(&sys, &path(nsurf, Some((i, j))), q_in, lam);
            let conc = (w_surf / w.w_min).powi(2);
            let rel = rr * conc;
            let mut o = json!({"surfaces": [i, j], "label": format!("{} ↔ {}", sys.names[j], sys.names[i]), "reflectances": [refl[i], refl[j]], "power_fraction": rr,
                "min_radius_mm": w.w_min, "concentration": conc, "relative_peak_fluence": rel, "focus": w.at, "image_radius_mm": w.w_image,
                "image_relative_fluence": rr * (w_surf / w.w_image).powi(2), "segments": w.segs});
            if f_in.is_finite() {
                let fg = rel * f_in;
                o["peak_fluence"] = json!(fg);
                if let Some(l) = lidt {
                    o["damage_margin"] = json!(l / fg);
                }
            }
            ghosts.push(o);
        }
    }
    ghosts.sort_by(|a, b| b["relative_peak_fluence"].as_f64().unwrap_or(0.0).partial_cmp(&a["relative_peak_fluence"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    let mut warnings: Vec<String> = vec![];
    for g in &ghosts {
        let inside = g["focus"]["inside_glass"].as_bool() == Some(true);
        let near = g["focus"]["distance_mm"].as_f64().unwrap_or(f64::INFINITY);
        let lab = g["label"].as_str().unwrap_or("");
        if let Some(m) = g["damage_margin"].as_f64() {
            if m < 1.0 {
                warnings.push(format!("ghost {lab}: peak fluence exceeds the damage threshold ({m:.2}×)"));
            } else if m < 2.0 {
                warnings.push(format!("ghost {lab}: damage margin only {m:.2}×"));
            }
        }
        if inside && g["concentration"].as_f64().unwrap_or(0.0) > 1.0 {
            warnings.push(format!("ghost {lab} focuses inside {} ({:.2} mm from the nearest surface)", g["focus"]["medium"].as_str().unwrap_or("glass"), near));
        }
    }
    let mut out = json!({"wl": wl, "beam": {"radius_mm": w_in, "radius_at_first_surface_mm": w_surf, "m2": m2, "waist_z": wz}, "reflectances": refl,
        "nominal": {"min_radius_mm": nominal.w_min, "concentration": (w_surf / nominal.w_min).powi(2), "focus": nominal.at, "image_radius_mm": nominal.w_image, "segments": nominal.segs},
        "ghosts": ghosts, "warnings": warnings});
    if f_in.is_finite() {
        out["input_peak"] = json!(f_in);
        out["unit"] = json!(unit);
        out["nominal"]["peak"] = json!(f_in * (w_surf / nominal.w_min).powi(2));
        if let Some(l) = lidt {
            out["lidt"] = json!(l);
            let worst = out["ghosts"].as_array().unwrap().iter().filter_map(|g| g["damage_margin"].as_f64()).fold(f64::INFINITY, f64::min);
            out["worst_margin"] = if worst.is_finite() { json!(worst) } else { Value::Null };
        }
    }
    Ok(out)
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Laser ghosts";
    // GF-1: plano-convex N-BK7 (flat front, R = −10 mm rear, 8 mm thick), collimated 1064 nm beam w = 0.5 mm:
    // the rear-face reflection acts as a concave mirror f = R/2 inside the glass; the flat front sends it back
    let wl = 1.064;
    let n = Material::builtin("N-BK7").unwrap().index(wl).re;
    let bk7 = json!({"Catalog": {"name": "N-BK7"}});
    let air = json!({"Constant": {"n": 1.0, "k": 0}});
    let row = |r: Value, t: f64, m: &Value| json!({"name": "", "radius": r, "conic": 0, "asphere": [], "thickness": t, "material": m, "semi_diameter": 8, "mirror": false});
    let (rad, t, w) = (10.0, 8.0, 0.5);
    let p = json!({"name": "pcx", "ambient": air, "rows": [row(Value::Null, t, &bk7), row(json!(-rad), 20.0, &air), row(Value::Null, 0.0, &air)]});
    let o = run(&json!({"prescription": p, "wl": wl, "beam": {"radius_mm": w}, "laser": {"energy_j": 0.01, "lidt": 10.0}})).unwrap_or(json!({}));
    let gh = o["ghosts"].as_array().cloned().unwrap_or_default();
    let g01 = gh.iter().find(|x| x["surfaces"] == json!([0, 1])).cloned().unwrap_or(json!({}));
    // independent: physical q in glass, q = t + i π n w²/λ at the rear face, 1/q' = 1/q − 1/f (f = R/2)
    let lam = wl * 1e-3;
    let zr = std::f64::consts::PI * n * w * w / lam;
    let (qr, qi) = (t, zr);
    let f = rad / 2.0;
    let d = qr * qr + qi * qi;
    let (ir, ii) = (qr / d - 1.0 / f, -qi / d);
    let d2 = ir * ir + ii * ii;
    let (pr, pi) = (ir / d2, -ii / d2);
    let zw = -pr; // waist distance from the rear face, travelling back toward the front
    let w0 = (lam * pi / (std::f64::consts::PI * n)).sqrt();
    let z_got = g01["focus"]["z"].as_f64().unwrap_or(f64::NAN);
    let w_got = g01["min_radius_mm"].as_f64().unwrap_or(f64::NAN);
    rep.add("GF-1", g, "Plano-convex N-BK7 (flat front, rear R = 10 mm, 8 mm thick), collimated 1064 nm Gaussian w = 0.5 mm: the rear ↔ front ghost's waist", "Physical q in the glass: 1/q′ = 1/q − 2/R at the rear face; waist at −Re q′ from it, w₀² = λ Im q′/(πn)", "max relative error (z, w₀)",
        0.0, ((z_got - (t - zw)) / (t - zw)).abs().max(((w_got - w0) / w0).abs()), 1e-9,
        &format!("waist {:.4} mm from the rear face (z = {z_got:.4} mm), w₀ = {:.3} µm; inside glass: {}", zw, w0 * 1e3, g01["focus"]["inside_glass"]));
    // GF-2: peak fluence = R₀R₁(w/w₀)² × 2E/(πw²) with uncoated Fresnel reflectances
    let r = ((n - 1.0) / (n + 1.0)).powi(2);
    let fin = 2.0 * 0.01 / (std::f64::consts::PI * (w * 0.1).powi(2));
    let exp = r * r * (w / w0).powi(2) * fin;
    rep.add("GF-2", g, "Same ghost, 10 mJ pulse: peak fluence at the ghost waist and the damage margin for a 10 J/cm² threshold", "F = R₀R₁(w/w₀)²·2E/(πw²), R = ((n − 1)/(n + 1))²", "J/cm²", exp, g01["peak_fluence"].as_f64().unwrap_or(f64::NAN), 1e-9 * exp,
        &format!("R = {:.4}%; concentration {:.0}×; margin {:.3}×", r * 100.0, (w / w0).powi(2), g01["damage_margin"].as_f64().unwrap_or(f64::NAN)));
}
