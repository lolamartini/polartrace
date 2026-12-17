//! `grating_efficiency`: efficiency of every order of a lamellar grating for TE
//! and TM incidence (mirrors gratingEfficiency in web/engine.js).
use super::*;
use pt_core::rcwa::{self, cdv, cmul, Grating};

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let wl = req.get("wl").and_then(|v| v.as_f64()).ok_or("grating_efficiency needs 'wl' (µm)")?;
    let mut gv = req.get("grating").cloned().unwrap_or(json!({}));
    if !gv.is_object() {
        return Err("grating_efficiency: 'grating' must be an object (period_um, layers, …)".into());
    }
    if gv.get("model").is_none() {
        gv["model"] = json!("rcwa");
    }
    let g: Grating = serde_json::from_value(gv).map_err(|e| format!("bad grating: {e}"))?;
    let rg = rcwa::resolve(&g, wl)?;
    let mat = |k: &str, d: f64| -> Result<Material, String> {
        match req.get(k) {
            Some(v) if !v.is_null() => serde_json::from_value(v.clone()).map_err(|e| format!("bad {k}: {e}")),
            _ => Ok(Material::constant(d)),
        }
    };
    let n1 = mat("incident", 1.0)?.index(wl);
    let n2 = mat("substrate", 1.5)?.index(wl);
    let th_deg = req.get("theta_deg").and_then(|v| v.as_f64()).unwrap_or(0.0);
    if !(th_deg.abs() < 90.0) {
        return Err("theta_deg must be between −90° and 90° (at grazing incidence no power reaches the grating)".into());
    }
    let th = th_deg.to_radians();
    let ph = req.get("phi_deg").and_then(|v| v.as_f64()).unwrap_or(0.0).to_radians();
    let nh = g.harmonics();
    let k = V3::new(th.sin() * ph.cos(), th.sin() * ph.sin(), th.cos());
    let sx = k.cross(&V3::new(0.0, 0.0, 1.0));
    let s_te = if sx.norm() < 1e-12 { V3::new(0.0, 1.0, 0.0) } else { sx.normalize() };
    let p_tm = k.cross(&s_te);
    let e1 = cmul((n1.re, n1.im), (n1.re, n1.im));
    let ratio = wl / g.period_um;
    let (kx0, ky0, kz0) = (n1.re * k.x, n1.re * k.y, n1.re * k.z);
    let layer = rcwa::Layer { n: nh, kx0, ky0, ratio, d: 2.0 * std::f64::consts::PI * g.depth_um / wl, fill: g.fill, shift: 0.0, er: rg.er, eg: rg.eg.unwrap_or(e1), eps1: e1, eps2: cmul((n2.re, n2.im), (n2.re, n2.im)), er_t: rg.er_t, eg_t: rg.eg_t, pg: rg.pg };
    let sol = rcwa::rcwa_profile(&g, &layer, &[[(s_te.x, 0.0), (s_te.y, 0.0)], [(p_tm.x, 0.0), (p_tm.y, 0.0)]])?;
    let mut sum = [0.0f64; 4]; // r_te, r_tm, t_te, t_tm
    let mut orders = vec![];
    for (idx, m) in (-(nh as i64)..=nh as i64).enumerate() {
        let mut o = json!({"m": m, "kx": sol.kx[idx]});
        for (si, (side, kz, sg)) in [("r", sol.k1[idx], 1.0), ("t", sol.k2[idx], -1.0)].into_iter().enumerate() {
            let prop = kz.0 > 1e-9 && kz.1.abs() <= 1e-9 * 1f64.max(kz.0.abs());
            if !prop {
                o[format!("{side}_te")] = Value::Null;
                o[format!("{side}_tm")] = Value::Null;
                o[format!("{side}_angle_deg")] = Value::Null;
                o[format!("{side}_rcp")] = Value::Null;
                o[format!("{side}_lcp")] = Value::Null;
                continue;
            }
            o[format!("{side}_angle_deg")] = json!((sol.kx[idx] * sol.kx[idx] + ky0 * ky0).sqrt().atan2(kz.0).to_degrees() * if sol.kx[idx] < 0.0 { -1.0 } else { 1.0 });
            for (c, pp) in ["te", "tm"].into_iter().enumerate() {
                let e = if side == "r" { sol.refl[c][idx] } else { sol.trans[c][idx] };
                let num = (e[0].0 * sol.kx[idx] + e[1].0 * ky0, e[0].1 * sol.kx[idx] + e[1].1 * ky0);
                let q = cdv(num.0, num.1, kz.0, kz.1);
                let ez = if sg > 0.0 { q } else { (-q.0, -q.1) };
                let a2 = |z: (f64, f64)| z.0 * z.0 + z.1 * z.1;
                let eff = kz.0 / kz0 * (a2(e[0]) + a2(e[1]) + a2(ez));
                o[format!("{side}_{pp}")] = json!(eff);
                sum[2 * si + c] += eff;
            }
            // circular input (TE ∓ i·TM)/√2: S₃ > 0 ('rcp', this engine's convention) and S₃ < 0 ('lcp')
            let arr = if side == "r" { &sol.refl } else { &sol.trans };
            for (nm, sg2) in [("rcp", -1.0f64), ("lcp", 1.0)] {
                let (e0, e1_) = (arr[0][idx], arr[1][idx]);
                let r2 = std::f64::consts::FRAC_1_SQRT_2;
                let comb = |u: (f64, f64), v: (f64, f64)| (r2 * (u.0 - sg2 * v.1), r2 * (u.1 + sg2 * v.0));
                let (ex, ey) = (comb(e0[0], e1_[0]), comb(e0[1], e1_[1]));
                let num = (ex.0 * sol.kx[idx] + ey.0 * ky0, ex.1 * sol.kx[idx] + ey.1 * ky0);
                let q = cdv(num.0, num.1, kz.0, kz.1);
                let ez = if sg > 0.0 { q } else { (-q.0, -q.1) };
                let a2 = |z: (f64, f64)| z.0 * z.0 + z.1 * z.1;
                o[format!("{side}_{nm}")] = json!(kz.0 / kz0 * (a2(ex) + a2(ey) + a2(ez)));
            }
        }
        orders.push(o);
    }
    Ok(json!({"wl": wl, "harmonics": nh, "orders": orders, "sum": {"r_te": sum[0], "r_tm": sum[1], "t_te": sum[2], "t_tm": sum[3]},
        "te_total": sum[0] + sum[2], "tm_total": sum[1] + sum[3]}))
}
