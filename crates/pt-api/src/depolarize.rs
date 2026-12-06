//! `depolarize`: trace one ray through depolarizing surfaces with the spectral
//! decomposition algorithm (`pt_core::depol`) and report every step — the
//! coherency matrix and its eigen-decomposition at each depolarizer, the
//! component PRT chains, the 3-D coherency output Φ and the 9 × 9 Z matrix, the
//! summed Mueller matrix and, as the reference, Mueller calculus along the same
//! path.
use super::*;
use pt_core::depol::{self, Component, DepolHits};
use pt_core::polarization::jones_to_mueller;

pub(crate) fn lookup(sys: &System) -> impl Fn(usize) -> Option<depol::Depolarizer> + '_ {
    move |i| sys.surfaces.get(i).and_then(|s| s.depolarizer.clone())
}

/// Depolarizing hits and component chains of a traced path (None if it meets no depolarizer).
pub(crate) fn chains(sys: &System, path: &RayPath) -> Result<Option<(DepolHits, Vec<Component>)>, String> {
    let dh = depol::depol_hits(path, &lookup(sys));
    if dh.is_empty() {
        return Ok(None);
    }
    let comps = depol::components(path, &dh)?;
    Ok(Some((dh, comps)))
}

fn c4(m: &depol::CM4) -> Value {
    Value::Array((0..4).map(|i| Value::Array((0..4).map(|j| cx(m[(i, j)])).collect())).collect())
}

pub(crate) fn lcm(m: &pol::Mueller) -> Value {
    let a: [[f64; 4]; 4] = std::array::from_fn(|i| std::array::from_fn(|k| m[(i, k)]));
    decompose::lu_chipman(&a).map(|l| decompose::lc_json(&l)).unwrap_or(Value::Null)
}

fn mx(m: &pol::Mueller) -> f64 {
    m.iter().fold(0.0f64, |a, x| a.max(x.abs()))
}

/// Input Stokes vector on the (x′, y′) basis: `polarization.stokes`, else from `polarization.jones`, else unpolarized.
pub(crate) fn input_stokes(req: &Value) -> Result<[f64; 4], String> {
    if let Some(s) = req.get("polarization").and_then(|p| p.get("stokes")) {
        let s: [f64; 4] = serde_json::from_value(s.clone()).map_err(|e| format!("polarization.stokes must be [S0, S1, S2, S3]: {e}"))?;
        if !(s[0] > 0.0) || s[1] * s[1] + s[2] * s[2] + s[3] * s[3] > s[0] * s[0] * (1.0 + 1e-9) {
            return Err("polarization.stokes needs S0 > 0 and S1² + S2² + S3² ≤ S0²".into());
        }
        return Ok(s);
    }
    Ok(match input_state(req) {
        Some((a, b)) => {
            let s = pol::stokes(a, b);
            [s[0], s[1], s[2], s[3]]
        }
        None => [1.0, 0.0, 0.0, 0.0],
    })
}

fn dop(s: &[f64; 4]) -> f64 {
    if s[0] > 0.0 {
        (s[1] * s[1] + s[2] * s[2] + s[3] * s[3]).sqrt() / s[0]
    } else {
        f64::NAN
    }
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad depolarize request: {e}"))?;
    let sys = t.prescription.build();
    let wl = t.wl;
    let ray = single_ray(&t, req, &sys)?;
    let path = sys.prepare(wl).trace(&ray);
    if !path.ok() || path.hits.is_empty() {
        return Err(format!("the ray does not reach the image surface ({:?})", path.status));
    }
    let k0 = ray.k.normalize();
    let ko = path.hits.last().unwrap().k_out;
    let dh = depol::depol_hits(&path, &lookup(&sys));
    let comps = depol::components(&path, &dh)?;
    let s_in = input_stokes(req)?;
    let mtot = depol::mueller_total(&comps, &k0, &ko);
    let mcal = depol::mueller_calculus(&path, &dh, &k0);
    let s_out: [f64; 4] = std::array::from_fn(|i| (0..4).map(|k| mtot[(i, k)] * s_in[k]).sum());
    let phi_in = depol::phi_from_stokes(&s_in, &k0);
    let phi_o = depol::phi_out(&comps, &phi_in);
    let s_phi = depol::stokes_from_phi(&phi_o, &ko);
    let tr = phi_o.trace().re.abs().max(1e-300);
    let transv = (phi_o * cv(&ko)).iter().map(|z| z.norm_sqr()).sum::<f64>().sqrt() / tr;
    // Z = Σ P ⊗ P*, acting on row-major vec(Φ)
    let mut z = vec![vec![c(0.0, 0.0); 9]; 9];
    for cpt in &comps {
        let p = &cpt.prt;
        for (r, zr) in z.iter_mut().enumerate() {
            for (q, zq) in zr.iter_mut().enumerate() {
                *zq += p[(r / 3, q / 3)] * p[(r % 3, q % 3)].conj();
            }
        }
    }
    let zerr = (0..9).fold(0.0f64, |a, r| {
        let v: C = (0..9).map(|q| z[r][q] * phi_in[(q / 3, q % 3)]).sum();
        a.max((v - phi_o[(r / 3, r % 3)]).norm())
    });
    let scale = mx(&mcal).max(1e-300);
    let depols: Vec<Value> = dh.iter().map(|(hi, d, dec)| {
        let h = &path.hits[*hi];
        let md = d.matrix();
        let pauli = depol::coherency_pauli(&md);
        let pdiff = (0..16).fold(0.0f64, |a, e| a.max((pauli[(e / 4, e % 4)] - dec.h[(e / 4, e % 4)]).norm()));
        json!({
            "hit": hi, "surface": h.surface, "name": sys.surfaces[h.surface].name, "combine": if d.replaces() { "replace" } else { "after" }, "frame": if d.global_frame() { "global" } else { "sp" },
            "mueller": m4(&md), "coherency": c4(&dec.h), "pauli_difference": pdiff, "trace_h": dec.h.trace().re,
            "eigenvalues": dec.eigenvalues, "physical": !dec.filtered, "filtered": dec.filtered, "rank": dec.components.len(),
            "components": dec.components.iter().map(cm2).collect::<Vec<_>>(),
            "component_mueller": dec.components.iter().map(|j| m4(&jones_to_mueller(j))).collect::<Vec<_>>(),
            "reconstructed": m4(&dec.reconstructed), "reconstruction_error": mx(&(dec.reconstructed - md)),
            "decomposition": lcm(&dec.reconstructed),
        })
    }).collect();
    let shown = comps.len().min(64);
    let comp_json: Vec<Value> = comps[..shown].iter().map(|cpt| {
        let j = depol::local(&cpt.prt, &k0, &ko);
        let m = jones_to_mueller(&j);
        json!({"labels": cpt.labels, "prt": cm3(&cpt.prt), "jones": cm2(&j), "mueller": m4(&m), "power": m[(0, 0)]})
    }).collect();
    let r6 = |m: &CM3| cm3(m);
    Ok(json!({
        "ray": {"r": v3(&ray.r), "k": v3(&k0)}, "wl": wl, "k_out": v3(&ko),
        "depolarizers": depols, "n_components": comps.len(), "components": comp_json,
        "mueller_total": m4(&mtot), "mueller_calculus": m4(&mcal), "max_difference": mx(&(mtot - mcal)) / scale,
        "stokes_in": s_in, "stokes_out": s_out, "stokes_from_phi": s_phi, "dop_in": dop(&s_in), "dop_out": dop(&s_out),
        "phi_in": r6(&phi_in), "phi_out": r6(&phi_o), "transversality": transv,
        "z": Value::Array(z.iter().map(|r| Value::Array(r.iter().map(|x| cx(*x)).collect())).collect()), "z_error": zerr,
        "decomposition": lcm(&mtot),
    }))
}

/// `coherence`: two rays (`ray`/`ray_b`, or `pupil`/`pupil_b` of the source)
/// from one spatially coherent source in the same input state, through the
/// depolarizing surfaces, summed at a common point: intensities, the cross term
/// `X = Σ_modes tr(P_A Φ_AB P_B†)`, fringe visibility `2|X|/(I_A + I_B)` and the
/// fringe `I(φ) = I_A + I_B + 2 Re(e^{iφ} X*)` (Martinez §5–6). The modes are
/// those of the two-ray covariance W⁽ᴬᴮ⁾ of each depolarizer: shared components,
/// or for a partially correlated one the mean plus ρ-weighted fluctuations.
pub(crate) fn run_coherence(req: &Value) -> Result<Value, String> {
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad coherence request: {e}"))?;
    let sys = t.prescription.build();
    let wl = t.wl;
    let ra = single_ray(&t, req, &sys)?;
    let mut rb_req = req.clone();
    if let Some(o) = rb_req.as_object_mut() {
        o.remove("ray");
        o.remove("pupil");
        if let Some(v) = req.get("ray_b") {
            o.insert("ray".into(), v.clone());
        }
        if let Some(v) = req.get("pupil_b") {
            o.insert("pupil".into(), v.clone());
        }
    }
    if req.get("ray_b").is_none() && req.get("pupil_b").is_none() {
        return Err("coherence needs a second ray: ray_b ({r, k}) or pupil_b ([px, py])".into());
    }
    let rb = single_ray(&t, &rb_req, &sys)?;
    let prep = sys.prepare(wl);
    let (pa, pb) = (prep.trace(&ra), prep.trace(&rb));
    for (p, n) in [(&pa, "first"), (&pb, "second")] {
        if !p.ok() || p.hits.is_empty() {
            return Err(format!("the {n} ray does not reach the image surface ({:?})", p.status));
        }
    }
    let (dha, dhb) = (depol::depol_hits(&pa, &lookup(&sys)), depol::depol_hits(&pb, &lookup(&sys)));
    let sites = if dha.is_empty() && dhb.is_empty() { vec![] } else { psf::sites_for(&[(&pa, &dha), (&pb, &dhb)], 4096)? };
    let s = input_stokes(req)?;
    let c2 = [[c((s[0] + s[1]) / 2.0, 0.0), c(s[2] / 2.0, s[3] / 2.0)], [c(s[2] / 2.0, -s[3] / 2.0), c((s[0] - s[1]) / 2.0, 0.0)]];
    let (ka, kb) = (ra.k.normalize(), rb.k.normalize());
    let (xa, ya) = transverse_basis(&ka);
    let (xb, yb) = transverse_basis(&kb);
    let (ea, eb) = ([cv(&xa), cv(&ya)], [cv(&xb), cv(&yb)]);
    let phi = |e1: &[CV3; 2], e2: &[CV3; 2]| {
        let mut m = CM3::zeros();
        for p in 0..2 {
            for q in 0..2 {
                m += e1[p] * e2[q].transpose() * c2[p][q];
            }
        }
        m
    };
    let (faa, fab, fbb) = (phi(&ea, &ea), phi(&ea, &eb), phi(&eb, &eb));
    let radix: Vec<usize> = sites.iter().map(|s| s.options.len()).collect();
    let mut idx = vec![0usize; radix.len()];
    let (mut ia, mut ib, mut x) = (0.0, 0.0, c(0.0, 0.0));
    let mut n_modes = 0usize;
    loop {
        let jsa: Vec<CM2> = sites.iter().zip(idx.iter()).map(|(s, &o)| s.options[o][0]).collect();
        let jsb: Vec<CM2> = sites.iter().zip(idx.iter()).map(|(s, &o)| s.options[o][1]).collect();
        let (qa, qb) = (depol::chain(&pa, &dha, &jsa), depol::chain(&pb, &dhb, &jsb));
        ia += (qa * faa * qa.adjoint()).trace().re;
        ib += (qb * fbb * qb.adjoint()).trace().re;
        x += (qa * fab * qb.adjoint()).trace();
        n_modes += 1;
        let mut k = 0;
        let mut done = radix.is_empty();
        while !done {
            if k == idx.len() {
                done = true;
                break;
            }
            idx[k] += 1;
            if idx[k] < radix[k] {
                break;
            }
            idx[k] = 0;
            k += 1;
        }
        if done {
            break;
        }
    }
    let vis = if ia + ib > 0.0 { 2.0 * x.norm() / (ia + ib) } else { f64::NAN };
    let phases: Vec<f64> = (0..=24).map(|i| i as f64 * 15.0).collect();
    let curve: Vec<f64> = phases.iter().map(|ph| ia + ib + 2.0 * (C::from_polar(1.0, ph.to_radians()) * x.conj()).re).collect();
    let opl = |p: &RayPath| p.hits.last().map(|h| h.opl_cum).unwrap_or(0.0);
    let site_json: Vec<Value> = dha.iter().enumerate().map(|(k, (hi, d, _))| {
        let dist = (pa.hits[*hi].r - pb.hits[dhb[k].0].r).norm();
        json!({"surface": pa.hits[*hi].surface, "correlated": d.correlation.is_some(), "distance_mm": dist,
            "rho": d.correlation.as_ref().map(|cr| cr.rho(dist)).unwrap_or(1.0), "modes": sites.get(k).map(|s| s.options.len()).unwrap_or(0)})
    }).collect();
    Ok(json!({
        "ray_a": {"r": v3(&ra.r), "k": v3(&ka)}, "ray_b": {"r": v3(&rb.r), "k": v3(&kb)}, "wl": wl, "stokes_in": s,
        "intensity_a": ia, "intensity_b": ib, "cross": cx(x), "visibility": vis, "n_modes": n_modes,
        "phases_deg": phases, "intensity": curve, "sites": site_json,
        "opl_difference_waves": (opl(&pa) - opl(&pb)) / (wl / 1000.0),
    }))
}
