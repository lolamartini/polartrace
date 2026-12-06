//! Coating environment (temperature, humidity) and the standing-wave electric
//! field inside a multilayer, with a laser-damage estimate.
//!
//! **Environment** (`environment` in `coating_scan` and `coating_field`): each
//! isotropic layer's resolved index n and thickness d become
//! `n_e = √(n² + (1 − P)·w·(n_w² − 1)) + (dn/dT)·ΔT`, `d_e = d·(1 + α·ΔT)`,
//! where P is the packing density (the given index is the dry film's; pores
//! fill with water, n_w = 1.333, in proportion w = RH/100), dn/dT the
//! thermo-optic coefficient and α the film's linear expansion; ΔT = T − T_ref.
//! Properties come from `high` or `low` by the layer's index at the wavelength
//! (above or below `split_n`, default 1.8), or from `layers[i]` (flattened
//! index) when given. Anisotropic coatings are left unchanged.
//!
//! **Field** (`coating_field`): the tangential E and H are carried through the
//! stack with the characteristic matrices of `pt_core::thinfilm::isotropic`
//! (same convention: exp[i(k·r − ωt)], N = n + iκ, η_s = q, η_p = N²/q), from
//! the substrate (forward wave only, E = 1) up to the incident medium. At every
//! depth the forward and backward tangential amplitudes a, b give
//! |E|² = |a + b|² (s) or |a + b|² + |α/q|²·|a − b|² (p, normal component
//! included), normalised to the incident wave's |E|² (`peak`: inside the
//! coating or substrate, not the incident medium). Per layer: the peak and
//! the absorbed fraction (drop in Re(E·H*) across it over the incident flux).
//! **Damage**: with intrinsic thresholds F (J/cm², `high`/`low`/`substrate`,
//! `layers[i]`) the coating fails first where F/|E|²_peak is smallest; the
//! fluence threshold scales as √(τ/τ_ref) with the pulse length.
use super::*;
use pt_core::thinfilm::coating::ResolvedCoating;

const NW: f64 = 1.333;

#[derive(Clone, Copy)]
struct Props {
    packing: f64,
    dndt: f64,
    cte: f64,
}

fn props(v: &Value) -> Props {
    Props { packing: v["packing"].as_f64().unwrap_or(1.0).clamp(0.0, 1.0), dndt: v["dndt"].as_f64().unwrap_or(0.0), cte: v["cte"].as_f64().unwrap_or(0.0) }
}

/// Apply the environment to a resolved coating (isotropic layers only).
pub(crate) fn apply_env(rc: &mut ResolvedCoating, env: &Value) {
    if env.is_null() || !rc.isotropic {
        return;
    }
    let dt = env["temperature_c"].as_f64().unwrap_or(20.0) - env["reference_c"].as_f64().unwrap_or(20.0);
    let w = (env["humidity"].as_f64().unwrap_or(0.0) / 100.0).clamp(0.0, 1.0);
    let split = env["split_n"].as_f64().unwrap_or(1.8);
    let (hi, lo) = (props(&env["high"]), props(&env["low"]));
    let over = env["layers"].as_array();
    for (i, l) in rc.iso.iter_mut().enumerate() {
        let p = match over.and_then(|a| a.get(i)).filter(|v| v.is_object()) {
            Some(v) => props(v),
            None => if l.n.re > split { hi } else { lo },
        };
        let n2 = l.n * l.n + c((1.0 - p.packing) * w * (NW * NW - 1.0), 0.0);
        l.n = sqrt_forward(n2) + c(p.dndt * dt, 0.0);
        l.d_nm *= 1.0 + p.cte * dt;
    }
}

/// cos and sin of a complex argument (written out so both engines agree).
fn ccs(z: C) -> (C, C) {
    let (ch, sh) = (z.im.cosh(), z.im.sinh());
    (c(z.re.cos() * ch, -z.re.sin() * sh), c(z.re.sin() * ch, z.re.cos() * sh))
}

pub fn run_field(req: &Value) -> Result<Value, String> {
    let de = |e: serde_json::Error| format!("bad coating_field request: {e}");
    let coat: Coating = serde_json::from_value(req["coating"].clone()).map_err(de)?;
    let n_in: Material = serde_json::from_value(req["n_in"].clone()).map_err(de)?;
    let n_out: Material = serde_json::from_value(req["n_out"].clone()).map_err(de)?;
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let aoi = req["aoi_deg"].as_f64().unwrap_or(0.0);
    let pol = req["pol"].as_str().unwrap_or("s");
    if !["s", "p", "u"].contains(&pol) {
        return Err(format!("unknown polarization '{pol}' (s, p or u for unpolarized)"));
    }
    let pts = (req["points"].as_u64().unwrap_or(40) as usize).clamp(2, 1000);
    let amb_nm = req["ambient_nm"].as_f64().unwrap_or(150.0).max(0.0);
    let sub_nm = req["substrate_nm"].as_f64().unwrap_or(150.0).max(0.0);
    let mut rc = coat.resolve(wl);
    if !rc.isotropic {
        return Err("the field profile needs an isotropic coating".into());
    }
    apply_env(&mut rc, &req["environment"]);
    let (n0, ns) = (n_in.index(wl), n_out.index(wl));
    let alpha = n0.re * aoi.to_radians().sin();
    let a2 = c(alpha * alpha, 0.0);
    let k0 = 2.0 * std::f64::consts::PI / (wl * 1000.0);
    let i = c(0.0, 1.0);
    let nl = rc.iso.len();
    let mut tops = vec![0.0; nl + 1];
    for (j, l) in rc.iso.iter().enumerate() {
        tops[j + 1] = tops[j] + l.d_nm;
    }
    let total = tops[nl];
    let pols: Vec<usize> = match pol { "s" => vec![0], "p" => vec![1], _ => vec![0, 1] };
    // depths sampled (shared by the polarizations)
    let mut z: Vec<f64> = vec![];
    let na = if amb_nm > 0.0 { pts } else { 0 };
    for k in 0..na {
        z.push(-amb_nm + amb_nm * k as f64 / na as f64);
    }
    for (j, l) in rc.iso.iter().enumerate() {
        for k in 0..=pts {
            z.push(tops[j] + l.d_nm * k as f64 / pts as f64);
        }
    }
    let nsub = if sub_nm > 0.0 { pts } else { 0 };
    for k in 1..=nsub {
        z.push(total + sub_nm * k as f64 / nsub as f64);
    }
    let mut e2 = vec![0.0; z.len()];
    let (mut rr, mut tt) = (0.0, 0.0);
    let mut lay_abs = vec![0.0; nl];
    let wsum = pols.len() as f64;
    for &pp in &pols {
        let eta = |n: C, q: C| if pp == 0 { q } else { n * n / q };
        let q0 = pt_core::math::q_floor(n0 * n0 - a2);
        let qs = pt_core::math::q_floor(ns * ns - a2);
        let (eta0, etas) = (eta(n0, q0), eta(ns, qs));
        // (E, H) at the bottom of every layer, from the substrate up
        let mut bot = vec![(c(0.0, 0.0), c(0.0, 0.0)); nl];
        let (mut e, mut h) = (c(1.0, 0.0), etas);
        let mut ql = vec![c(0.0, 0.0); nl];
        let mut el = vec![c(0.0, 0.0); nl];
        for j in (0..nl).rev() {
            let l = &rc.iso[j];
            let q = pt_core::math::q_floor(l.n * l.n - a2);
            let et = eta(l.n, q);
            ql[j] = q;
            el[j] = et;
            bot[j] = (e, h);
            let (cs, sn) = ccs(q * (k0 * l.d_nm));
            let ne = cs * e - i * sn / et * h;
            let nh = -i * et * sn * e + cs * h;
            e = ne;
            h = nh;
        }
        let (et_, ht_) = (e, h);
        let a0 = (eta0 * et_ + ht_) / (2.0 * eta0);
        let b0 = (eta0 * et_ - ht_) / (2.0 * eta0);
        let inc = if pp == 0 { a0.norm_sqr() } else { a0.norm_sqr() * (n0 / q0).norm_sqr() };
        let flux0 = eta0.re * a0.norm_sqr();
        rr += (b0 / a0).norm_sqr() / wsum;
        tt += etas.re / flux0 / wsum;
        // |E|² from tangential (E, H) in a medium of index n, tilted admittance et, q
        let tot = |e: C, h: C, et: C, q: C| -> f64 {
            if pp == 0 {
                e.norm_sqr()
            } else {
                let (a, b) = ((e + h / et) * 0.5, (e - h / et) * 0.5);
                (a + b).norm_sqr() + (alpha * alpha / q.norm_sqr()) * (a - b).norm_sqr()
            }
        };
        // fields at a height u above a reference point holding (E, H)
        let up = |e: C, h: C, et: C, q: C, u: f64| -> (C, C) {
            let (cs, sn) = ccs(q * (k0 * u));
            (cs * e - i * sn / et * h, -i * et * sn * e + cs * h)
        };
        let mut idx = 0;
        for k in 0..na {
            let hgt = -z[k];
            let (e, h) = up(et_, ht_, eta0, q0, hgt);
            e2[idx] += tot(e, h, eta0, q0) / inc / wsum;
            idx += 1;
        }
        for j in 0..nl {
            let d = rc.iso[j].d_nm;
            let (eb, hb) = bot[j];
            for k in 0..=pts {
                let depth = d * k as f64 / pts as f64;
                let (e, h) = up(eb, hb, el[j], ql[j], d - depth);
                e2[idx] += tot(e, h, el[j], ql[j]) / inc / wsum;
                idx += 1;
            }
            let (etop, htop) = up(eb, hb, el[j], ql[j], d);
            lay_abs[j] += ((etop * htop.conj()).re - (eb * hb.conj()).re) / flux0 / wsum;
        }
        for k in 1..=nsub {
            let s = sub_nm * k as f64 / nsub as f64;
            let ph = i * qs * (k0 * s);
            let e = ph.exp();
            e2[idx] += tot(e, etas * e, etas, qs) / inc / wsum;
            idx += 1;
        }
    }
    // per-layer peaks
    let off = na;
    let mut layers = vec![];
    let mut peak = (0.0f64, 0.0f64);
    for (k, v) in e2.iter().enumerate().skip(na) {
        if *v > peak.0 {
            peak = (*v, z[k]);
        }
    }
    let lid = &req["lidt"];
    let use_lidt = lid.is_object();
    let split = lid["split_n"].as_f64().unwrap_or(1.8);
    let scale = match (lid["pulse_ns"].as_f64(), lid["ref_pulse_ns"].as_f64()) {
        (Some(t), Some(r)) if t > 0.0 && r > 0.0 => (t / r).sqrt(),
        _ => 1.0,
    };
    let over = lid["layers"].as_array();
    let mut worst: Option<(f64, Value)> = None;
    for j in 0..nl {
        let s0 = off + j * (pts + 1);
        let (mut pk, mut pz) = (0.0f64, 0.0);
        for k in s0..=s0 + pts {
            if e2[k] > pk {
                pk = e2[k];
                pz = z[k];
            }
        }
        let n = rc.iso[j].n;
        let mut o = json!({"index": j, "n": [n.re, n.im], "d_nm": rc.iso[j].d_nm, "top_nm": tops[j], "peak": pk, "peak_z": pz, "absorbed": lay_abs[j]});
        if use_lidt {
            let f = over.and_then(|a| a.get(j)).and_then(|v| v.as_f64()).or_else(|| if n.re > split { lid["high"].as_f64() } else { lid["low"].as_f64() });
            if let Some(f) = f {
                let th = if pk > 0.0 { f * scale / pk } else { f64::INFINITY };
                o["threshold"] = json!(th);
                if worst.as_ref().is_none_or(|w| th < w.0) {
                    worst = Some((th, json!({"layer": j})));
                }
            }
        }
        layers.push(o);
    }
    let front = e2[off.min(e2.len() - 1)];
    let sub_e2 = if nl > 0 { e2[off + (nl - 1) * (pts + 1) + pts] } else { front };
    let mut out = json!({"z_nm": z, "e2": e2, "boundaries_nm": tops, "layers": layers, "peak": peak.0, "peak_z": peak.1, "front": front, "substrate_interface": sub_e2,
        "R": rr, "T": tt, "A": 1.0 - rr - tt, "total_nm": total, "wl": wl, "aoi_deg": aoi, "pol": pol});
    if use_lidt {
        if let Some(f) = lid["substrate"].as_f64() {
            let th = if sub_e2 > 0.0 { f * scale / sub_e2 } else { f64::INFINITY };
            out["substrate_threshold"] = json!(th);
            if worst.as_ref().is_none_or(|w| th < w.0) {
                worst = Some((th, json!({"substrate": true})));
            }
        }
        if let Some((th, at)) = worst {
            out["lidt"] = json!({"threshold": th, "limited_by": at, "pulse_scale": scale});
        }
    }
    Ok(out)
}
