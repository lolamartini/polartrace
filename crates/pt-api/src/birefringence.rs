//! Ray doubling in birefringent crystals: one ray, every combination of crystal
//! modes (o/e for uniaxial, slow/fast for biaxial spaces), and the coherent sum
//! of the branches when they leave parallel.
//!
//! Each branch is an ordinary sequential trace with the crystal modes forced.
//! Its Jones matrix is taken from the cumulative PRT between the input basis and
//! the local output basis (x′ = global x ⟂ k, y′ = k × x′), scaled by √(flux) so
//! that |J E|² is power. When every branch ends travelling in the same direction
//! the branches are added coherently, each with the phase of its optical path to
//! a common plane ⟂ k̂ through the first branch's end point:
//!
//! `J = Σ_b J_b · exp(i 2π (OPL_b + n′ k̂·(r₀ − r_b) − OPL₀)/λ)`.
//!
//! This is the waveplate limit (Polaris-M style ray recombination); the lateral
//! separation of the branches is reported so the user can judge whether it is
//! small against the beam.
//!
//! Decisions are made where light enters a crystal (its mode) and wherever it
//! meets a surface from inside a crystal (the mode it reflects into, should it
//! reflect: mirror or TIR). Combinations that realize the same decisions are
//! traced once. Only branches that reach the last surface with power
//! (> 1e-12) are recombined; with mode conversion and TIR the others carry the
//! rest of the light elsewhere.
use super::*;
use pt_core::polarization::jones_to_mueller;

fn local(p: &CM3, ki: &V3, ko: &V3) -> CM2 {
    let (xi, yi) = transverse_basis(ki);
    let (xo, yo) = transverse_basis(ko);
    let e = |a: &V3, b: &V3| cdot(&cv(a), &(p * cv(b)));
    CM2::new(e(&xo, &xi), e(&xo, &yi), e(&yo, &xi), e(&yo, &yi))
}

fn lc(j: &CM2) -> Value {
    let mu = jones_to_mueller(j);
    let mut m = [[0.0; 4]; 4];
    for (i, row) in m.iter_mut().enumerate() {
        for (k, x) in row.iter_mut().enumerate() {
            *x = mu[(i, k)];
        }
    }
    match decompose::lu_chipman(&m) {
        Some(l) => decompose::lc_json(&l),
        None => Value::Null,
    }
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad birefringence request: {e}"))?;
    let sys = t.prescription.build();
    let wl = t.wl;
    let pupil: [f64; 2] = match req.get("pupil") {
        Some(v) => serde_json::from_value(v.clone()).map_err(|e| format!("pupil must be [px, py]: {e}"))?,
        None => [0.0, 0.0],
    };
    let ray = match req.get("ray") {
        Some(rv) => {
            let g = |k: &str| -> Result<V3, String> {
                let a: [f64; 3] = serde_json::from_value(rv[k].clone()).map_err(|e| format!("ray.{k}: {e}"))?;
                Ok(V3::new(a[0], a[1], a[2]))
            };
            Ray::new(g("r")?, g("k")?, wl)
        }
        None => {
            if t.kind() == "list" {
                return Err("give a ray ({r, k}) or use a collimated beam or a point source".into());
            }
            let launches = t.launches()?;
            let (launch, _) = launches.first().ok_or("no field to trace")?.clone();
            let radius = t.radius();
            match t.aim_stop()? {
                Some(s) => {
                    let asys = analysis::aiming_system(&sys, s);
                    let ap = asys.prepare(wl);
                    let ext = analysis::stop_extent(&sys, s, radius);
                    let ((x, y), _) = analysis::aim(&ap, &launch, (pupil[0] * ext.0, pupil[1] * ext.1), wl);
                    launch.ray(x, y, wl)
                }
                None => launch.ray(pupil[0] * radius, pupil[1] * radius, wl),
            }
        }
    };
    // decision points: entering a crystal (its mode) and any surface met from
    // inside a crystal (the mode traced if the light reflects there)
    #[derive(Clone, Copy, PartialEq)]
    enum Kind {
        Enter,
        Reflect,
    }
    let pair_of = |c: &pt_core::crystal::Crystal| if c.kind.eq_ignore_ascii_case("biaxial") { ["slow", "fast"] } else { ["o", "e"] };
    let mut dec: Vec<(usize, Kind, [&str; 2])> = Vec::new();
    let mut med: Option<[&str; 2]> = None;
    for (i, row) in t.prescription.rows.iter().enumerate() {
        if let Some(p) = med {
            dec.push((i, Kind::Reflect, p));
        }
        if !row.mirror {
            match &row.crystal {
                Some(c) => {
                    let p = pair_of(c);
                    dec.push((i, Kind::Enter, p));
                    med = Some(p);
                }
                None => med = None,
            }
        }
    }
    if !dec.iter().any(|d| d.1 == Kind::Enter) {
        return Err("the system has no crystal".into());
    }
    if dec.len() > 8 {
        return Err("ray doubling is limited to 8 mode decisions (256 branches)".into());
    }
    let k0 = ray.k.normalize();
    let mut branches = Vec::new();
    let mut ends: Vec<Option<(V3, V3, f64, CM2, f64)>> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for combo in 0..(1usize << dec.len()) {
        let mut p = t.prescription.clone();
        for (bit, (row, kind, pair)) in dec.iter().enumerate() {
            let m = pair[(combo >> bit) & 1].to_string();
            match kind {
                Kind::Enter => {
                    if let Some(c) = p.rows[*row].crystal.as_mut() {
                        c.mode = m;
                    }
                }
                Kind::Reflect => p.rows[*row].reflect_mode = Some(m),
            }
        }
        let bsys = p.build();
        let path = bsys.trace(&ray);
        // decisions this branch actually used
        let mut used = Vec::new();
        let mut labels = Vec::new();
        for (bit, (row, kind, pair)) in dec.iter().enumerate() {
            let m = pair[(combo >> bit) & 1];
            if let Some(h) = path.hits.iter().find(|h| h.surface == *row) {
                let reflected = h.interaction != Interaction::Refract;
                match kind {
                    Kind::Enter if !reflected => {
                        used.push(json!({"row": row, "kind": "enter", "mode": m}));
                        labels.push(m.to_string());
                    }
                    Kind::Reflect if reflected => {
                        used.push(json!({"row": row, "kind": "reflect", "mode": m}));
                        labels.push(format!("{m} (refl. {})", row + 1));
                    }
                    _ => {}
                }
            }
        }
        let key = format!("{}|{}", labels.join(","), path.hits.len());
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        let mut o = status(&path.status);
        o["modes"] = json!(labels);
        o["decisions"] = json!(used);
        o["points"] = Value::Array(path.points().iter().map(v3).collect());
        match (path.ok(), path.hits.last()) {
            (true, Some(h)) => {
                let j = local(&h.prt_cum, &k0, &h.k_out) * c(h.flux_factor_cum.max(0.0).sqrt(), 0.0);
                o["k_out"] = v3(&h.k_out);
                o["end"] = v3(&h.r);
                o["opl"] = json!(h.opl_cum);
                o["transmission"] = json!(pol::mean_intensity(&j));
                o["jones"] = cm2(&j);
                ends.push(Some((h.r, h.k_out, h.opl_cum, j, h.n_out.re)));
            }
            _ => ends.push(None),
        }
        branches.push(o);
    }
    // coherent recombination of the branches that deliver light
    let bright: Vec<(usize, &(V3, V3, f64, CM2, f64))> = ends.iter().enumerate().filter_map(|(i, e)| e.as_ref().map(|x| (i, x))).filter(|(_, e)| pol::mean_intensity(&e.3) > 1e-12).collect();
    let coherent = if bright.is_empty() {
        json!({"possible": false, "reason": "no branch carries light to the last surface"})
    } else {
        let (r0, kref, _, _, n_img) = *bright[0].1;
        let parallel = bright.iter().all(|(_, e)| e.1.dot(&kref) > 1.0 - 1e-12);
        let lam = wl / 1000.0;
        let mut sep = 0.0f64;
        let mut opls = Vec::new();
        for (_, e) in &bright {
            let d = r0 - e.0;
            let lat = d - kref * d.dot(&kref);
            sep = sep.max(lat.norm());
            opls.push(e.2 + n_img * kref.dot(&d));
        }
        if parallel {
            let mut js = CM2::zeros();
            for ((_, e), opl) in bright.iter().zip(&opls) {
                js += e.3 * C::from_polar(1.0, 2.0 * std::f64::consts::PI * (opl - opls[0]) / lam);
            }
            json!({
                "possible": true, "separation_mm": sep, "jones": cm2(&js), "mueller": m4(&jones_to_mueller(&js)),
                "transmission": pol::mean_intensity(&js), "decomposition": lc(&js),
                "branches_used": bright.iter().map(|(i, _)| i).collect::<Vec<_>>(),
                "opl_difference_waves": opls.iter().map(|o| (o - opls[0]) / lam).collect::<Vec<_>>(),
            })
        } else {
            json!({"possible": false, "reason": "the bright branches leave in different directions", "separation_mm": sep,
                "branches_used": bright.iter().map(|(i, _)| i).collect::<Vec<_>>()})
        }
    };
    let crystals: Vec<Value> = dec.iter().filter(|d| d.1 == Kind::Enter).map(|(i, _, p)| json!({"row": i, "modes": p})).collect();
    let decisions: Vec<Value> = dec.iter().map(|(i, k, p)| json!({"row": i, "kind": if *k == Kind::Enter { "enter" } else { "reflect" }, "modes": p})).collect();
    Ok(json!({
        "pupil": pupil, "ray": {"r": v3(&ray.r), "k": v3(&k0)}, "wl": wl,
        "crystals": crystals, "decisions": decisions,
        "branches": branches, "coherent": coherent,
    }))
}
