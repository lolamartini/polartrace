//! `form_birefringence`: sub-wavelength gratings as uniaxial media, and
//! geometric-phase (Pancharatnam–Berry) elements built from them.
//!
//! A lamellar grating (period Λ, fill factor f of index n₁ in n₂) with
//! Λ ≪ λ behaves as a negative uniaxial crystal with its axis across the
//! ridges. With ε = n²:
//!
//! * zeroth-order effective-medium theory: ε_TE = fε₁ + (1 − f)ε₂ (E along
//!   the ridges), 1/ε_TM = f/ε₁ + (1 − f)/ε₂;
//! * second order (Rytov 1956, expanded in Λ/λ): ε_TE⁽²⁾ = ε_TE + ⅓(πΛ/λ)²
//!   f²(1 − f)²(ε₁ − ε₂)², ε_TM⁽²⁾ = ε_TM + ⅓(πΛ/λ)² f²(1 − f)²(1/ε₁ −
//!   1/ε₂)² ε_TE ε_TM³;
//! * exact (Rytov): the fundamental Bloch mode of the infinite lamellar
//!   medium at normal incidence, k_j = 2π√(ε_j − n²)/λ,
//!   TE: k₁ tan(k₁fΛ/2) = −k₂ tan(k₂(1 − f)Λ/2),
//!   TM: (k₁/ε₁) tan(k₁fΛ/2) = −(k₂/ε₂) tan(k₂(1 − f)Λ/2),
//!   written as a continuous function (sine/cosine form) and bracketed
//!   between n₂ and n₁, solved by bisection.
//!
//! A layer of depth h retards by δ = 2π(n_TE − n_TM)h/λ (form birefringence,
//! slow axis along the ridges; interface reflections neglected). For a
//! geometric-phase element (local half-wave cells turned by θ(x, y)) the
//! circular-polarization conversion efficiency is sin²(δ/2) and the converted
//! light carries the phase ±2θ.
use super::*;

fn n_of(v: &Value, wl: f64, def: f64) -> Result<f64, String> {
    if v.is_null() {
        return Ok(def);
    }
    if let Some(x) = v.as_f64() {
        return Ok(x);
    }
    let m: Material = serde_json::from_value(v.clone()).map_err(|e| format!("bad material: {e}"))?;
    Ok(m.index(wl).re)
}

/// Exact effective index of the fundamental Bloch mode (Rytov), `te` or TM.
pub(crate) fn rytov(n1: f64, n2: f64, f: f64, lam_over: f64, te: bool) -> f64 {
    // lam_over = Λ/λ; phases in units of 2π
    let (e1, e2) = (n1 * n1, n2 * n2);
    let g = |n: f64| -> f64 {
        let q1 = (e1 - n * n).max(0.0).sqrt();
        let q2s = e2 - n * n;
        let a1 = std::f64::consts::PI * lam_over * f * q1;
        let (w1, w2) = if te { (1.0, 1.0) } else { (1.0 / e1, 1.0 / e2) };
        // q₁w₁ sin a₁ cos a₂ + q₂w₂ cos a₁ sin a₂ = 0 (q₂ imaginary below n₂ handled by sinh/cosh)
        let b = std::f64::consts::PI * lam_over * (1.0 - f);
        if q2s >= 0.0 {
            let q2 = q2s.sqrt();
            let a2 = b * q2;
            q1 * w1 * a1.sin() * a2.cos() + q2 * w2 * a1.cos() * a2.sin()
        } else {
            let q2 = (-q2s).sqrt();
            let a2 = b * q2;
            q1 * w1 * a1.sin() * a2.cosh() - q2 * w2 * a1.cos() * a2.sinh()
        }
    };
    // the fundamental mode's index lies between n₂ and n₁; scan down from n₁ for the first sign change
    let (lo0, hi0) = (n2.min(n1), n2.max(n1));
    let k = 4000;
    let mut hi = hi0 - 1e-15;
    let mut ghi = g(hi);
    let mut lo = hi;
    for i in 1..=k {
        let x = hi0 - (hi0 - lo0 + 1e-9) * i as f64 / k as f64;
        let gx = g(x);
        if gx == 0.0 {
            return x;
        }
        if gx.signum() != ghi.signum() {
            lo = x;
            break;
        }
        hi = x;
        ghi = gx;
        lo = x;
    }
    let (mut a, mut b) = (lo, hi);
    let ga = g(a);
    for _ in 0..200 {
        let m = 0.5 * (a + b);
        let gm = g(m);
        if gm.signum() == ga.signum() {
            a = m;
        } else {
            b = m;
        }
        if (b - a).abs() < 1e-15 {
            break;
        }
    }
    0.5 * (a + b)
}

pub(crate) fn emt(n1: f64, n2: f64, f: f64, lam_over: f64) -> [f64; 4] {
    let (e1, e2) = (n1 * n1, n2 * n2);
    let te0 = f * e1 + (1.0 - f) * e2;
    let tm0 = 1.0 / (f / e1 + (1.0 - f) / e2);
    let k = std::f64::consts::PI * std::f64::consts::PI / 3.0 * lam_over * lam_over * f * f * (1.0 - f) * (1.0 - f);
    let te2 = te0 + k * (e1 - e2) * (e1 - e2);
    let tm2 = tm0 + k * (1.0 / e1 - 1.0 / e2).powi(2) * te0 * tm0.powi(3);
    [te0.sqrt(), tm0.sqrt(), te2.sqrt(), tm2.sqrt()]
}

pub fn run(req: &Value) -> Result<Value, String> {
    let f = req["fill"].as_f64().unwrap_or(0.5);
    if !(f > 0.0 && f < 1.0) {
        return Err("fill is the ridge fraction, between 0 and 1".into());
    }
    let period = req["period_um"].as_f64().unwrap_or(0.2);
    let depth = req["depth_um"].as_f64().unwrap_or(1.0);
    if !(period > 0.0) || !(depth >= 0.0) {
        return Err("period_um must be positive and depth_um zero or positive".into());
    }
    let wls: Vec<f64> = match req["wavelengths"].as_array() {
        Some(a) => a.iter().map(|v| v.as_f64().ok_or("wavelengths are numbers (µm)")).collect::<Result<_, _>>()?,
        None => (0..=30).map(|k| 0.4 + 0.01 * k as f64).collect(),
    };
    if wls.is_empty() {
        return Err("wavelengths: give at least one wavelength (µm), or leave it out for 0.40-0.70 µm".into());
    }
    let model = req["model"].as_str().unwrap_or("rytov");
    if !["emt0", "emt2", "rytov"].contains(&model) {
        return Err(format!("unknown model '{model}' (emt0, emt2, rytov)"));
    }
    let mut rows = vec![];
    let mut warn = vec![];
    for &wl in &wls {
        let n1 = n_of(&req["ridge"], wl, 1.5)?;
        let n2 = n_of(&req["groove"], wl, 1.0)?;
        let lo = period / wl;
        let e = emt(n1, n2, f, lo);
        let (rte, rtm) = (rytov(n1, n2, f, lo, true), rytov(n1, n2, f, lo, false));
        let (nte, ntm) = match model {
            "emt0" => (e[0], e[1]),
            "emt2" => (e[2], e[3]),
            _ => (rte, rtm),
        };
        let dn = nte - ntm;
        let ret = 360.0 * dn * depth / wl;
        // higher diffraction orders propagate in the higher-index medium when Λ > λ/n (substrate n₁ at worst)
        let zero_order = lo < 1.0 / n1.max(n2);
        rows.push(json!({"wl": wl, "n_te": nte, "n_tm": ntm, "delta_n": dn, "retardance_deg": ret, "pb_efficiency": (0.5 * ret.to_radians()).sin().powi(2),
            "emt0": [e[0], e[1]], "emt2": [e[2], e[3]], "rytov": [rte, rtm], "period_over_wavelength": lo, "zero_order": zero_order}));
        if !zero_order && warn.is_empty() {
            warn.push(format!("at {wl} µm the period is above λ/n: diffraction orders propagate and the grating is not an effective medium"));
        }
    }
    // depths for quarter- and half-wave retardance at the design wavelength
    let wl0 = req["wl"].as_f64().unwrap_or(wls[wls.len() / 2]);
    let n1 = n_of(&req["ridge"], wl0, 1.5)?;
    let n2 = n_of(&req["groove"], wl0, 1.0)?;
    let lo = period / wl0;
    let e = emt(n1, n2, f, lo);
    let dn0 = match model {
        "emt0" => e[0] - e[1],
        "emt2" => e[2] - e[3],
        _ => rytov(n1, n2, f, lo, true) - rytov(n1, n2, f, lo, false),
    };
    Ok(json!({"model": model, "fill": f, "period_um": period, "depth_um": depth, "wl": wl0, "delta_n_at_wl": dn0,
        "quarter_wave_depth_um": wl0 / (4.0 * dn0), "half_wave_depth_um": wl0 / (2.0 * dn0), "rows": rows, "warnings": warn}))
}

fn call(r: Value) -> Value {
    serde_json::from_str(&crate::call(&r.to_string())).unwrap_or(Value::Null)
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Form birefringence";
    // FB-1: Rytov's exact indices tend to EMT0 as Λ/λ → 0, and to EMT2 with an error of order (Λ/λ)⁴
    let (n1, n2, f) = (2.0, 1.0, 0.4);
    let mut e2err: Vec<f64> = vec![];
    for &lo in &[0.02, 0.04, 0.08] {
        let e = emt(n1, n2, f, lo);
        e2err.push((rytov(n1, n2, f, lo, true) - e[2]).abs().max((rytov(n1, n2, f, lo, false) - e[3]).abs()));
    }
    let e0 = { let e = emt(n1, n2, f, 0.001); (rytov(n1, n2, f, 0.001, true) - e[0]).abs().max((rytov(n1, n2, f, 0.001, false) - e[1]).abs()) };
    let order = (e2err[2] / e2err[1]).log2();
    rep.add("FB-1", g, "Lamellar grating n₁ = 2 in air, fill 0.4: Rytov's exact effective indices against effective-medium theory", "→ zeroth-order EMT as Λ/λ → 0 (Λ/λ = 0.001); second-order EMT error falls as (Λ/λ)⁴", "order of the EMT2 error", 4.0, order, 0.3,
        &format!("|exact − EMT0| at Λ/λ = 0.001: {e0:.1e}; |exact − EMT2| at 0.02, 0.04, 0.08: {:.1e}, {:.1e}, {:.1e}", e2err[0], e2err[1], e2err[2]));
    // FB-2: the exact roots satisfy Rytov's equations in tangent form
    let lo = 0.3;
    let mut res = 0.0f64;
    for te in [true, false] {
        let n = rytov(1.5, 1.0, 0.5, lo, te);
        let (e1, e2) = (2.25f64, 1.0f64);
        let (q1, q2) = ((e1 - n * n).sqrt(), (e2 - n * n).abs().sqrt());
        let (w1, w2) = if te { (1.0, 1.0) } else { (1.0 / e1, 1.0 / e2) };
        let a1 = std::f64::consts::PI * lo * 0.5 * q1;
        let a2 = std::f64::consts::PI * lo * 0.5 * q2;
        let r = if e2 > n * n { q1 * w1 * a1.tan() + q2 * w2 * a2.tan() } else { q1 * w1 * a1.tan() - q2 * w2 * a2.tanh() };
        res = res.max(r.abs());
    }
    rep.add("FB-2", g, "Exact TE and TM indices of a fused-silica-like grating (n = 1.5, fill 0.5, Λ/λ = 0.3) put back into Rytov's equations", "k₁w₁ tan(k₁fΛ/2) + k₂w₂ tan(k₂(1 − f)Λ/2) = 0", "residual", 0.0, res, 1e-12, "");
    // FB-3: a geometric-phase element of half-wave depth converts circular light completely at its design wavelength
    let o = call(json!({"cmd": "form_birefringence", "ridge": 2.0, "fill": 0.5, "period_um": 0.15, "wavelengths": [0.55], "wl": 0.55}));
    let h = o["half_wave_depth_um"].as_f64().unwrap_or(f64::NAN);
    let o2 = call(json!({"cmd": "form_birefringence", "ridge": 2.0, "fill": 0.5, "period_um": 0.15, "wavelengths": [0.55], "depth_um": h}));
    let eff = o2["rows"][0]["pb_efficiency"].as_f64().unwrap_or(f64::NAN);
    rep.add("FB-3", g, "Grating of index 2, fill 0.5, period 150 nm at 550 nm, etched to the half-wave depth: geometric-phase conversion efficiency", "sin²(δ/2) = 1 at δ = 180°", "efficiency", 1.0, eff, 1e-12, &format!("half-wave depth {h:.4} µm"));
}
