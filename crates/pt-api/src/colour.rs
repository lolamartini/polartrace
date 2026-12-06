//! Colour and photometry: CIE 1931 2° tristimulus values of reflectance,
//! transmittance and emission spectra; chromaticity (x, y and u′, v′), sRGB
//! (IEC 61966-2-1, D65 white), correlated colour temperature (McCamy 1992),
//! luminous efficacy (683 lm/W at the peak of V(λ) = ȳ(λ)).
//!
//! Spectra are sampled on the CIE grid, 380–780 nm in 5 nm steps, by linear
//! interpolation (held at the end values outside the given range).
//! Reflectance and transmittance use an illuminant (D65, A or E) with
//! k = 100/Σ S ȳ, so a perfect white has Y = 100.
//!
//! Commands: `colour` (one spectrum) and `coating_colour` (reflected and
//! transmitted colour of a coating at several angles, unpolarized).
use super::*;

include!("cie_tables.rs");

/// The CIE grid wavelength k in µm.
pub fn grid(k: usize) -> f64 {
    (380.0 + 5.0 * k as f64) * 1e-3
}
/// x̄, ȳ, z̄ at a wavelength in µm (linear interpolation, zero outside 380–780 nm).
pub fn cmf(wl: f64) -> [f64; 3] {
    let f = (wl * 1e3 - 380.0) / 5.0;
    if !(0.0..=80.0).contains(&f) {
        return [0.0; 3];
    }
    let i = (f.floor() as usize).min(79);
    let t = f - i as f64;
    let l = |a: &[f64; 81]| a[i] + (a[i + 1] - a[i]) * t;
    [l(&CIE_X), l(&CIE_Y), l(&CIE_Z)]
}
pub fn illuminant(name: &str) -> Result<[f64; 81], String> {
    match name {
        "D65" | "d65" => Ok(ILL_D65),
        "A" | "a" => Ok(ILL_A),
        "E" | "e" => Ok([100.0; 81]),
        o => Err(format!("unknown illuminant '{o}' (D65, A or E)")),
    }
}
/// Linear interpolation of (x, y) samples at u, held at the ends.
pub fn interp(xs: &[f64], ys: &[f64], u: f64) -> f64 {
    if xs.is_empty() {
        return 0.0;
    }
    if u <= xs[0] {
        return ys[0];
    }
    if u >= xs[xs.len() - 1] {
        return ys[xs.len() - 1];
    }
    let mut j = 0;
    while j + 1 < xs.len() && xs[j + 1] < u {
        j += 1;
    }
    let (x0, x1) = (xs[j], xs[j + 1]);
    if x1 <= x0 {
        return ys[j];
    }
    ys[j] + (ys[j + 1] - ys[j]) * (u - x0) / (x1 - x0)
}
/// XYZ of a reflectance or transmittance (values on the CIE grid) under an illuminant, Y = 100 for white.
pub fn xyz_object(r: &[f64; 81], ill: &[f64; 81]) -> [f64; 3] {
    let (mut x, mut y, mut z, mut n) = (0.0, 0.0, 0.0, 0.0);
    for k in 0..81 {
        let s = ill[k];
        x += s * r[k] * CIE_X[k];
        y += s * r[k] * CIE_Y[k];
        z += s * r[k] * CIE_Z[k];
        n += s * CIE_Y[k];
    }
    let kk = 100.0 / n;
    [x * kk, y * kk, z * kk]
}
/// Chromaticity, sRGB, colour temperature of XYZ (Y on the 0–100 scale).
pub fn describe(xyz: [f64; 3]) -> Value {
    let s = xyz[0] + xyz[1] + xyz[2];
    let (x, y) = if s > 0.0 { (xyz[0] / s, xyz[1] / s) } else { (0.3127, 0.3290) };
    let d = xyz[0] + 15.0 * xyz[1] + 3.0 * xyz[2];
    let (u, v) = if d > 0.0 { (4.0 * xyz[0] / d, 9.0 * xyz[1] / d) } else { (0.1978, 0.4683) };
    let (xx, yy, zz) = (xyz[0] / 100.0, xyz[1] / 100.0, xyz[2] / 100.0);
    let lin = [3.2404542 * xx - 1.5371385 * yy - 0.4985314 * zz, -0.9692660 * xx + 1.8760108 * yy + 0.0415560 * zz, 0.0556434 * xx - 0.2040259 * yy + 1.0572252 * zz];
    let in_gamut = lin.iter().all(|c| *c >= -1e-4 && *c <= 1.0 + 1e-4);
    let enc = |c: f64| {
        let c = c.clamp(0.0, 1.0);
        if c <= 0.0031308 { 12.92 * c } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 }
    };
    let rgb = [enc(lin[0]), enc(lin[1]), enc(lin[2])];
    let hex = format!("#{:02x}{:02x}{:02x}", (rgb[0] * 255.0).round() as u8, (rgb[1] * 255.0).round() as u8, (rgb[2] * 255.0).round() as u8);
    let n = (x - 0.3320) / (0.1858 - y);
    let cct = 449.0 * n.powi(3) + 3525.0 * n * n + 6823.3 * n + 5520.33;
    json!({"X": xyz[0], "Y": xyz[1], "Z": xyz[2], "x": x, "y": y, "u_prime": u, "v_prime": v, "srgb": rgb, "hex": hex, "in_gamut": in_gamut, "cct_k": cct})
}

fn spectrum(v: &Value) -> Result<(Vec<f64>, Vec<f64>), String> {
    let g = |k: &str| -> Option<Vec<f64>> { v[k].as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect()) };
    let (w, y) = (g("wl").ok_or("the spectrum needs wl (µm) and values")?, g("values").ok_or("the spectrum needs wl (µm) and values")?);
    if w.len() != y.len() || w.is_empty() {
        return Err("the spectrum's wl and values must have the same, non-zero length".into());
    }
    if w.iter().chain(&y).any(|x| !x.is_finite()) || w.windows(2).any(|p| p[1] <= p[0]) {
        return Err("the spectrum's wavelengths must increase and all values be finite".into());
    }
    Ok((w, y))
}

/// `colour`: XYZ, chromaticity, sRGB and CCT of a spectrum.
pub fn run(req: &Value) -> Result<Value, String> {
    let (w, y) = spectrum(&req["spectrum"])?;
    let kind = req["kind"].as_str().unwrap_or("reflectance");
    let mut s = [0.0; 81];
    for (k, v) in s.iter_mut().enumerate() {
        *v = interp(&w, &y, grid(k));
    }
    match kind {
        "reflectance" | "transmittance" => {
            let ill = illuminant(req["illuminant"].as_str().unwrap_or("D65"))?;
            let mut o = describe(xyz_object(&s, &ill));
            o["kind"] = json!(kind);
            Ok(o)
        }
        "emission" => {
            let (mut x, mut yy, mut z, mut tot) = (0.0, 0.0, 0.0, 0.0);
            for k in 0..81 {
                x += s[k] * CIE_X[k];
                yy += s[k] * CIE_Y[k];
                z += s[k] * CIE_Z[k];
                tot += s[k];
            }
            let sc = if yy > 0.0 { 100.0 / yy } else { 0.0 };
            let mut o = describe([x * sc, yy * sc, z * sc]);
            o["kind"] = json!("emission");
            o["luminous_efficacy_lm_per_w"] = json!(if tot > 0.0 { 683.0 * yy / tot } else { 0.0 });
            Ok(o)
        }
        o => Err(format!("unknown spectrum kind '{o}' (reflectance, transmittance, emission)")),
    }
}

/// `coating_colour`: reflected and transmitted colour (unpolarized) at each angle.
pub fn run_coating(req: &Value) -> Result<Value, String> {
    let de = |e: serde_json::Error| format!("bad coating_colour request: {e}");
    let coat: Coating = serde_json::from_value(req["coating"].clone()).map_err(de)?;
    let n_in: Material = serde_json::from_value(req["n_in"].clone()).map_err(de)?;
    let n_out: Material = serde_json::from_value(req["n_out"].clone()).map_err(de)?;
    let ill = illuminant(req["illuminant"].as_str().unwrap_or("D65"))?;
    let angles: Vec<f64> = match &req["aoi_deg"] {
        Value::Array(a) => a.iter().filter_map(|v| v.as_f64()).collect(),
        Value::Number(n) => vec![n.as_f64().unwrap_or(0.0)],
        _ => vec![0.0],
    };
    if angles.is_empty() || angles.len() > 90 || angles.iter().any(|a| !(*a >= 0.0 && *a < 90.0)) {
        return Err("aoi_deg: one to 90 angles from 0 to 90°".into());
    }
    let mut out = vec![];
    for &a in &angles {
        let (mut r, mut t) = ([0.0; 81], [0.0; 81]);
        let th = a.to_radians();
        for k in 0..81 {
            let wl = grid(k);
            let mut rc = coat.resolve(wl);
            coatfield::apply_env(&mut rc, &req["environment"]);
            let res = rc.eval(n_in.index(wl), n_out.index(wl), &V3::new(th.sin(), 0.0, th.cos()), None)?;
            r[k] = 0.5 * (res.rs() + res.rp());
            t[k] = 0.5 * (res.ts() + res.tp());
        }
        let mut rd = describe(xyz_object(&r, &ill));
        let mut td = describe(xyz_object(&t, &ill));
        rd["mean"] = json!(r.iter().sum::<f64>() / 81.0);
        td["mean"] = json!(t.iter().sum::<f64>() / 81.0);
        out.push(json!({"aoi_deg": a, "reflected": rd, "transmitted": td}));
    }
    Ok(json!({"angles": out, "illuminant": req["illuminant"].as_str().unwrap_or("D65")}))
}
