//! Polarization state of one ray, surface by surface, on the Poincaré sphere.
//!
//! The ray is launched like a pupil sample of `jones_pupil` (field = first field
//! of the source, normalised pupil coordinates `pupil`, aimed at the stop when
//! the source says so), or given directly as `ray: {r, k}`.
//!
//! **Basis.** Before and after every surface the field is written in the local
//! transverse basis x′ = global x projected ⟂ k, y′ = k × x′. (x′, y′, k) is
//! right-handed after every surface, so S₃ keeps its physical meaning
//! (S₃ > 0 for (1, −i)/√2 = right circular, Born & Wolf's convention), and a
//! normal-incidence mirror reverses the helicity, as it physically does.
//!
//! **States.** Each input state is a Stokes vector (1, s₁, s₂, s₃) with
//! |s| ≤ 1 (|s| < 1: partially polarized; 0: unpolarized). After surface i,
//! `S_i = F_i · M(J_cum,i) · S_in`, where J_cum,i is the cumulative Jones matrix
//! from the input basis to the local basis after surface i (from the cumulative
//! PRT), M(·) its Mueller matrix and F_i the cumulative flux factor, so S₀ is the
//! power transmittance from the start.
//!
//! **Arcs.** For drawing, each surface is split by polar decomposition
//! J = U·H (H = √(J†J) Hermitian, U unitary): the state first follows
//! M(H^t)·S (the pull of diattenuation towards the transmission axis), then
//! M(U^t·H)·S (rotation by t × retardance about the fast axis), t ∈ (0, 1].
//!
//! **Axes.** Per surface and cumulatively: diattenuation, its transmission
//! axis and the retardance with its fast axis, as unit Stokes vectors, from the
//! Lu–Chipman decomposition of M(J).
use super::*;
use pt_core::polarization::{jones_to_mueller, Mueller};

fn mmul(m: &Mueller, s: &[f64; 4]) -> [f64; 4] {
    let mut o = [0.0; 4];
    for i in 0..4 {
        let mut a = 0.0;
        for k in 0..4 {
            a += m[(i, k)] * s[k];
        }
        o[i] = a;
    }
    o
}

fn norm_pt(s: &[f64; 4]) -> Value {
    if s[0] > 0.0 {
        json!([s[1] / s[0], s[2] / s[0], s[3] / s[0]])
    } else {
        Value::Null
    }
}

fn local(p: &CM3, ki: &V3, ko: &V3) -> CM2 {
    let (xi, yi) = transverse_basis(ki);
    let (xo, yo) = transverse_basis(ko);
    let e = |a: &V3, b: &V3| cdot(&cv(a), &(p * cv(b)));
    CM2::new(e(&xo, &xi), e(&xo, &yi), e(&yo, &xi), e(&yo, &yi))
}

/// Polar decomposition pieces for the arcs: returns (h0, h⃗, Some((θ, q̂))) with
/// H = h0 I + h⃗·σ and the SU(2) part of U = exp(−iθ q̂·σ) (None for a polarizer).
fn polar(j: &CM2) -> Option<(f64, [f64; 3], Option<(f64, [f64; 3])>)> {
    let a = j.adjoint() * j;
    let det = (a[(0, 0)] * a[(1, 1)] - a[(0, 1)] * a[(1, 0)]).re.max(0.0);
    let s = det.sqrt();
    let t = (a[(0, 0)].re + a[(1, 1)].re + 2.0 * s).max(0.0).sqrt();
    if !(t > 1e-300) {
        return None;
    }
    let h = (a + CM2::identity() * c(s, 0.0)) / c(t, 0.0);
    let h0 = (h[(0, 0)].re + h[(1, 1)].re) / 2.0;
    let hv = [(h[(0, 0)].re - h[(1, 1)].re) / 2.0, h[(0, 1)].re, -h[(0, 1)].im];
    let deth = (h[(0, 0)] * h[(1, 1)] - h[(0, 1)] * h[(1, 0)]).re;
    let u = if deth.abs() > 1e-6 * h0 * h0 {
        let hi = CM2::new(h[(1, 1)], -h[(0, 1)], -h[(1, 0)], h[(0, 0)]) / c(deth, 0.0);
        let u = j * hi;
        let du = u[(0, 0)] * u[(1, 1)] - u[(0, 1)] * u[(1, 0)];
        let ph = C::from_polar(1.0, -du.arg() / 2.0);
        let v = u * ph;
        let mut q = [v[(0, 0)].re, -v[(0, 0)].im, -v[(0, 1)].im, -v[(0, 1)].re];
        if q[0] < 0.0 {
            for x in q.iter_mut() {
                *x = -*x;
            }
        }
        let qn = (q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
        let th = qn.atan2(q[0]);
        Some((th, if qn > 0.0 { [q[1] / qn, q[2] / qn, q[3] / qn] } else { [0.0, 0.0, 0.0] }))
    } else {
        None
    };
    Some((h0, hv, u))
}

fn pauli(a: C, v: [f64; 3], b: C) -> CM2 {
    // a·I + b·(v·σ), σ₁ = diag(1, −1), σ₂ = [[0, 1], [1, 0]], σ₃ = [[0, −i], [i, 0]]
    CM2::new(a + b * v[0], b * c(v[1], -v[2]), b * c(v[1], v[2]), a - b * v[0])
}

fn h_pow(h0: f64, hv: &[f64; 3], t: f64) -> CM2 {
    let hn = (hv[0] * hv[0] + hv[1] * hv[1] + hv[2] * hv[2]).sqrt();
    if hn < 1e-15 * h0.abs().max(1e-300) {
        return CM2::identity() * c(h0.max(0.0).powf(t), 0.0);
    }
    let (ap, am) = ((h0 + hn).max(0.0), (h0 - hn).max(0.0));
    // a near-zero eigenvalue is round-off (a polarizing surface): clamp it before the fractional power
    let am = if am < 1e-6 * ap { 0.0 } else { am };
    let lp = ap.powf(t);
    let lm = am.powf(t);
    pauli(c((lp + lm) / 2.0, 0.0), [hv[0] / hn, hv[1] / hn, hv[2] / hn], c((lp - lm) / 2.0, 0.0))
}

fn axes(j: &CM2) -> Value {
    let mu = jones_to_mueller(j);
    let mut m = [[0.0; 4]; 4];
    for (i, row) in m.iter_mut().enumerate() {
        for (k, x) in row.iter_mut().enumerate() {
            *x = mu[(i, k)];
        }
    }
    match decompose::lu_chipman(&m) {
        Some(l) => json!({
            "diattenuation": l.d,
            "d_axis": if l.d > 1e-12 { json!([l.dvec[0] / l.d, l.dvec[1] / l.d, l.dvec[2] / l.d]) } else { Value::Null },
            "retardance_deg": l.ret.to_degrees(),
            "fast_axis": if l.rvec[0].is_finite() && l.ret > 1e-9 { json!(l.rvec) } else { Value::Null },
            "linear_retardance_deg": l.lin_ret.to_degrees(), "rotation_deg": l.rotation.to_degrees(),
        }),
        None => Value::Null,
    }
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let t: TraceReq = serde_json::from_value(req.clone()).map_err(|e| format!("bad poincare request: {e}"))?;
    let steps = req.get("steps").and_then(|v| v.as_u64()).unwrap_or(12).clamp(1, 200) as usize;
    let states: Vec<[f64; 3]> = match req.get("states") {
        Some(v) => serde_json::from_value(v.clone()).map_err(|e| format!("states must be [[s1, s2, s3], …]: {e}"))?,
        None => vec![[1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, -1.0, 0.0], [0.0, 0.0, 1.0], [0.0, 0.0, -1.0]],
    };
    for s in &states {
        if (s[0] * s[0] + s[1] * s[1] + s[2] * s[2]).sqrt() > 1.0 + 1e-9 {
            return Err("each input state needs |(s1, s2, s3)| ≤ 1".into());
        }
    }
    let sys = t.prescription.build();
    let wl = t.wl;
    let prep = sys.prepare(wl);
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
    let path = prep.trace(&ray);
    if path.hits.is_empty() {
        return Err("the ray misses the first surface".into());
    }
    let mut surfaces = Vec::new();
    let mut js = Vec::new();
    for h in &path.hits {
        let j = local(&h.prt, &h.k_in, &h.k_out);
        let mut o = json!({
            "surface": h.surface, "name": sys.surfaces[h.surface].name,
            "interaction": match h.interaction { Interaction::Refract => "refract", Interaction::Reflect => "reflect", Interaction::Tir => "tir" },
            "aoi_deg": h.aoi.to_degrees(), "flux_factor": h.flux_factor,
        });
        o["axes"] = axes(&j);
        surfaces.push(o);
        js.push(j);
    }
    let last = path.hits.last().unwrap();
    let k0 = ray.k.normalize();
    let jc = local(&last.prt_cum, &k0, &last.k_out);
    let mut cum = axes(&jc);
    if let Value::Object(o) = &mut cum {
        o.insert("transmission".into(), json!(pol::mean_intensity(&jc) * last.flux_factor_cum));
    }
    let pol_parts: Vec<_> = js.iter().map(polar).collect();
    // depolarizing surfaces: the cumulative Mueller matrix after every hit from the spectral decomposition
    let dh = pt_core::depol::depol_hits(&path, &depolarize::lookup(&sys));
    let mut mcum: Vec<Option<pol::Mueller>> = vec![None; path.hits.len()];
    if !dh.is_empty() {
        for (i, h) in path.hits.iter().enumerate() {
            let mut sub = path.clone();
            sub.hits.truncate(i + 1);
            let dsub: pt_core::depol::DepolHits = dh.iter().filter(|(k, _, _)| *k <= i).cloned().collect();
            let cs = pt_core::depol::components(&sub, &dsub)?;
            mcum[i] = Some(pt_core::depol::mueller_total(&cs, &k0, &h.k_out));
        }
        if let (Value::Object(o), Some(m)) = (&mut cum, mcum.last().cloned().flatten()) {
            o.insert("transmission".into(), json!(m[(0, 0)]));
            o.insert("depolarization_index".into(), json!(psf::depol_index(&m)));
            o.insert("mueller".into(), m4(&m));
        }
    }
    let mut out_states = Vec::new();
    for s in &states {
        let s_in = [1.0, s[0], s[1], s[2]];
        let mut st = s_in;
        let mut stp = Vec::new();
        for (i, h) in path.hits.iter().enumerate() {
            let mut arc = Vec::new();
            let depol_here = dh.iter().any(|(k, _, _)| *k == i);
            if depol_here {
                // a depolarizer moves the state inside the sphere: drawn as a chord
                let a = norm_pt(&st);
                let mt = mcum[i].unwrap();
                let b = norm_pt(&mmul(&mt, &s_in));
                let (av, bv) = (a.as_array().unwrap(), b.as_array().unwrap());
                if av.len() == 3 && bv.len() == 3 {
                    for k in 1..=steps {
                        let tt = k as f64 / steps as f64;
                        arc.push(json!((0..3).map(|e| av[e].as_f64().unwrap_or(0.0) * (1.0 - tt) + bv[e].as_f64().unwrap_or(0.0) * tt).collect::<Vec<_>>()));
                    }
                }
            } else if let Some((h0, hv, u)) = &pol_parts[i] {
                for k in 1..=steps {
                    let tt = k as f64 / steps as f64;
                    arc.push(norm_pt(&mmul(&jones_to_mueller(&h_pow(*h0, hv, tt)), &st)));
                }
                if let Some((th, q)) = u {
                    let hm = h_pow(*h0, hv, 1.0);
                    for k in 1..=steps {
                        let tt = k as f64 / steps as f64;
                        let a = th * tt;
                        let v = pauli(c(a.cos(), 0.0), *q, c(0.0, -a.sin()));
                        arc.push(norm_pt(&mmul(&jones_to_mueller(&(v * hm)), &st)));
                    }
                }
            }
            // the state itself from the cumulative PRT (exact also where the field in a crystal is not transverse)
            st = match &mcum[i] {
                Some(mt) => mmul(mt, &s_in),
                None => {
                    let ns = mmul(&jones_to_mueller(&local(&h.prt_cum, &k0, &h.k_out)), &s_in);
                    let f = h.flux_factor_cum;
                    [ns[0] * f, ns[1] * f, ns[2] * f, ns[3] * f]
                }
            };
            let pp = (st[1] * st[1] + st[2] * st[2] + st[3] * st[3]).sqrt();
            let dop = if st[0] > 0.0 { pp / st[0] } else { f64::NAN };
            let psi = if st[1].hypot(st[2]) > 1e-9 * st[0] { 0.5 * st[2].atan2(st[1]) } else { f64::NAN };
            let chi = if pp > 1e-9 * st[0] { 0.5 * (st[3] / pp).clamp(-1.0, 1.0).asin() } else { f64::NAN };
            stp.push(json!({"surface": h.surface, "stokes": st, "point": norm_pt(&st), "dop": dop, "psi_deg": psi.to_degrees(), "chi_deg": chi.to_degrees(), "arc": arc}));
        }
        out_states.push(json!({"input": [1.0, s[0], s[1], s[2]], "steps": stp}));
    }
    let mut o = status(&path.status);
    o["pupil"] = json!(pupil);
    o["ray"] = json!({"r": v3(&ray.r), "k": v3(&k0)});
    o["wl"] = json!(wl);
    o["surfaces"] = Value::Array(surfaces);
    o["cumulative"] = cum;
    o["states"] = Value::Array(out_states);
    Ok(o)
}
