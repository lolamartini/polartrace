//! Measured light sources: IES LM-63 and EULUMDAT photometric files, ray
//! files, and LM-63 export of a traced far field.
//!
//! A luminaire is a table of luminous intensity I(γ, C) in candela over
//! vertical angles γ from the nadir (0–180°) and horizontal angles C (C-planes,
//! 0–360°, the file's symmetry unfolded). As a Monte Carlo source (`kind:
//! "luminaire"`) the nadir is the source's `direction` and C = 0 its transverse
//! x axis; directions are drawn cell by cell with probability ∝ mean corner
//! intensity × solid angle (uniform in cos γ and C within a cell), from a point
//! or a disk of `radius`.
use super::*;

fn nums(text: &str) -> Vec<f64> {
    text.split(|c: char| c.is_whitespace() || c == ',').filter(|t| !t.is_empty()).filter_map(|t| t.parse::<f64>().ok()).collect()
}

/// Unfold a symmetric table to C = 0…360 (inclusive).
fn unfold(h: &[f64], cd: &[Vec<f64>]) -> Result<(Vec<f64>, Vec<Vec<f64>>), String> {
    let last = *h.last().ok_or("no horizontal angles")?;
    let (mut hh, mut cc) = (h.to_vec(), cd.to_vec());
    if h.len() == 1 {
        return Ok((vec![0.0, 360.0], vec![cd[0].clone(), cd[0].clone()]));
    }
    if (last - 90.0).abs() < 1e-9 {
        for k in (0..h.len() - 1).rev() {
            hh.push(180.0 - h[k]);
            cc.push(cd[k].clone());
        }
    }
    let l2 = *hh.last().unwrap();
    if (l2 - 180.0).abs() < 1e-9 {
        let n = hh.len();
        for k in (0..n - 1).rev() {
            hh.push(360.0 - hh[k]);
            cc.push(cc[k].clone());
        }
    }
    let l3 = *hh.last().unwrap();
    if (l3 - 360.0).abs() > 1e-9 {
        if l3 < 360.0 && hh[0].abs() < 1e-9 {
            hh.push(360.0);
            cc.push(cc[0].clone());
        } else {
            return Err(format!("horizontal angles must end at 0, 90, 180 or 360° (got {l3})"));
        }
    }
    Ok((hh, cc))
}

fn table_json(v: Vec<f64>, h: Vec<f64>, cd: Vec<Vec<f64>>, name: &str, extra: Value) -> Value {
    let lm = lumens(&v, &h, &cd);
    let peak = cd.iter().flatten().cloned().fold(0.0, f64::max);
    let mut o = json!({"v_deg": v, "h_deg": h, "candela": cd, "lumens": lm, "peak_cd": peak, "name": name});
    if let Some(m) = extra.as_object() {
        for (k, x) in m {
            o[k] = x.clone();
        }
    }
    o
}

/// Total luminous flux of a table: Σ cells (mean corner intensity × solid angle).
pub fn lumens(v: &[f64], h: &[f64], cd: &[Vec<f64>]) -> f64 {
    let mut t = 0.0;
    for i in 0..h.len().saturating_sub(1) {
        let dh = (h[i + 1] - h[i]).to_radians();
        for j in 0..v.len().saturating_sub(1) {
            let om = dh * (v[j].to_radians().cos() - v[j + 1].to_radians().cos());
            t += 0.25 * (cd[i][j] + cd[i][j + 1] + cd[i + 1][j] + cd[i + 1][j + 1]) * om;
        }
    }
    t
}

/// IES LM-63 (1995/2002/2019) text → luminaire table (type C photometry).
pub fn parse_ies(text: &str) -> Result<Value, String> {
    let up = text.to_uppercase();
    let ti = up.find("TILT=").ok_or("not an IES file: no TILT= line")?;
    let line_end = text[ti..].find('\n').map(|e| ti + e).unwrap_or(text.len());
    let tilt = up[ti + 5..line_end].trim().to_string();
    let mut tok = nums(&text[line_end..]);
    if tilt.starts_with("INCLUDE") {
        if tok.len() < 2 {
            return Err("truncated TILT data".into());
        }
        let n = tok[1] as usize;
        let skip = 2 + 2 * n;
        if tok.len() < skip {
            return Err("truncated TILT data".into());
        }
        tok.drain(..skip);
    }
    if tok.len() < 13 {
        return Err("truncated IES header".into());
    }
    let (lamps, lm_lamp, mult) = (tok[0], tok[1], tok[2]);
    let (nv, nh, ptype) = (tok[3] as usize, tok[4] as usize, tok[5] as i64);
    if ptype != 1 {
        return Err(format!("photometric type {ptype}: only type C (1) is supported"));
    }
    let base = 13;
    let need = base + nv + nh + nv * nh;
    if nv < 2 || nh < 1 || tok.len() < need {
        return Err(format!("IES data: expected {} numbers after the header, found {}", nv + nh + nv * nh, tok.len().saturating_sub(base)));
    }
    let v: Vec<f64> = tok[base..base + nv].to_vec();
    let h: Vec<f64> = tok[base + nv..base + nv + nh].to_vec();
    let mut cd = vec![];
    for i in 0..nh {
        let s = base + nv + nh + i * nv;
        cd.push(tok[s..s + nv].iter().map(|x| x * mult).collect::<Vec<f64>>());
    }
    // vertical range 0–90 or 90–180: pad with zeros to 0–180
    let (mut v, mut cd) = (v, cd);
    if v[0] > 1e-9 {
        v.insert(0, 0.0);
        for r in cd.iter_mut() {
            r.insert(0, 0.0);
        }
    }
    if (*v.last().unwrap() - 180.0).abs() > 1e-9 {
        v.push(180.0);
        for r in cd.iter_mut() {
            r.push(0.0);
        }
    }
    let (h, cd) = unfold(&h, &cd)?;
    let name = text.lines().find(|l| l.to_uppercase().starts_with("[LUMINAIRE]")).map(|l| l[11..].trim().to_string()).unwrap_or_default();
    Ok(table_json(v, h, cd, &name, json!({"format": "ies", "lamp_lumens": if lm_lamp > 0.0 { lamps * lm_lamp } else { -1.0 }})))
}

/// EULUMDAT (.ldt) text → luminaire table.
pub fn parse_ldt(text: &str) -> Result<Value, String> {
    let lines: Vec<&str> = text.lines().map(|l| l.trim_end_matches('\r')).collect();
    let num = |i: usize| -> Result<f64, String> { lines.get(i).ok_or("truncated EULUMDAT file")?.trim().replace(',', ".").parse::<f64>().map_err(|_| format!("EULUMDAT line {}: not a number", i + 1)) };
    let isym = num(2)? as i64;
    let mc = num(3)? as usize;
    let ng = num(5)? as usize;
    let conv = num(23)?;
    let nsets = num(25)? as usize;
    let mut flux = 0.0;
    for k in 0..nsets {
        flux += num(26 + 6 * k + 2)?;
    }
    let mut i = 26 + 6 * nsets + 10;
    let mut call = vec![];
    for _ in 0..mc {
        call.push(num(i)?);
        i += 1;
    }
    let mut g = vec![];
    for _ in 0..ng {
        g.push(num(i)?);
        i += 1;
    }
    let nplanes = match isym {
        0 => mc,
        1 => 1,
        2 | 3 => mc / 2 + 1,
        4 => mc / 4 + 1,
        o => return Err(format!("EULUMDAT symmetry {o} unknown")),
    };
    let scale = flux / 1000.0 * conv;
    let mut planes = vec![];
    for _ in 0..nplanes {
        let mut r = vec![];
        for _ in 0..ng {
            r.push(num(i)? * scale);
            i += 1;
        }
        planes.push(r);
    }
    let (h, cd): (Vec<f64>, Vec<Vec<f64>>) = match isym {
        1 => (vec![0.0], planes),
        0 => {
            let mut hh = call.clone();
            let mut cc = planes;
            if (hh.last().copied().unwrap_or(0.0) - 360.0).abs() > 1e-9 {
                hh.push(360.0);
                cc.push(cc[0].clone());
            }
            (hh, cc)
        }
        2 => (call[..nplanes].to_vec(), planes),
        3 => {
            // C90–C270 symmetry: planes 90…270; reorder to 0…360 via 270→360≡0
            let hh: Vec<f64> = call.iter().copied().filter(|c| *c >= 90.0 - 1e-9 && *c <= 270.0 + 1e-9).collect();
            let mut full_h = vec![];
            let mut full_c = vec![];
            for (k, c) in hh.iter().enumerate() {
                full_h.push(*c);
                full_c.push(planes[k].clone());
            }
            // mirror about the C90–C270 plane: I(C) = I(180° − C)
            let n = full_h.len();
            for k in 0..n {
                full_h.push((180.0 - full_h[k]).rem_euclid(360.0));
                full_c.push(full_c[k].clone());
            }
            let mut pairs: Vec<(f64, Vec<f64>)> = full_h.into_iter().zip(full_c).collect();
            pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
            pairs.dedup_by(|a, b| (a.0 - b.0).abs() < 1e-9);
            let mut hh2: Vec<f64> = pairs.iter().map(|p| p.0).collect();
            let mut cc2: Vec<Vec<f64>> = pairs.into_iter().map(|p| p.1).collect();
            hh2.push(360.0);
            cc2.push(cc2[0].clone());
            (hh2, cc2)
        }
        _ => (call[..nplanes].to_vec(), planes),
    };
    let (mut v, mut cd) = (g, cd);
    if v[0] > 1e-9 {
        v.insert(0, 0.0);
        for r in cd.iter_mut() {
            r.insert(0, 0.0);
        }
    }
    if (*v.last().unwrap() - 180.0).abs() > 1e-9 {
        v.push(180.0);
        for r in cd.iter_mut() {
            r.push(0.0);
        }
    }
    let (h, cd) = if isym == 0 || isym == 3 { (h, cd) } else { unfold(&h, &cd)? };
    let name = lines.get(8).map(|s| s.trim().to_string()).unwrap_or_default();
    Ok(table_json(v, h, cd, &name, json!({"format": "eulumdat", "lamp_lumens": flux})))
}

/// Ray file text (CSV or whitespace: x y z l m n [power] [wavelength µm]) → rays.
pub fn parse_rays(text: &str) -> Result<Value, String> {
    let mut rays = vec![];
    for (ln, line) in text.lines().enumerate() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') || t.chars().next().is_some_and(|c| c.is_alphabetic()) {
            continue;
        }
        let v = nums(t);
        if v.len() < 6 {
            return Err(format!("ray file line {}: need at least x y z l m n", ln + 1));
        }
        let n = (v[3] * v[3] + v[4] * v[4] + v[5] * v[5]).sqrt();
        if !(n > 0.0) {
            return Err(format!("ray file line {}: zero direction", ln + 1));
        }
        rays.push(json!([v[0], v[1], v[2], v[3] / n, v[4] / n, v[5] / n, v.get(6).copied().unwrap_or(1.0), v.get(7).copied().unwrap_or(0.0)]));
    }
    if rays.is_empty() {
        return Err("no rays in the file".into());
    }
    let n = rays.len();
    Ok(json!({"rays": rays, "count": n}))
}

pub fn run_parse(req: &Value) -> Result<Value, String> {
    let text = req["text"].as_str().ok_or("give the file contents as text")?;
    match req["cmd"].as_str().unwrap_or("") {
        "parse_ies" => parse_ies(text),
        "parse_ldt" => parse_ldt(text),
        _ => parse_rays(text),
    }
}

/// Sampling table of a luminaire.
pub(crate) struct LumTable {
    v: Vec<f64>,
    h: Vec<f64>,
    cdf: Vec<f64>,
    nv: usize,
}

pub(crate) fn lum_table(l: &Value) -> Result<LumTable, String> {
    let g = |k: &str| -> Option<Vec<f64>> { l[k].as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect()) };
    let (v, h) = (g("v_deg").ok_or("luminaire: missing v_deg")?, g("h_deg").ok_or("luminaire: missing h_deg")?);
    let cd: Vec<Vec<f64>> = l["candela"].as_array().ok_or("luminaire: missing candela")?.iter().map(|r| r.as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(0.0)).collect()).unwrap_or_default()).collect();
    if v.len() < 2 || h.len() < 2 || cd.len() != h.len() || cd.iter().any(|r| r.len() != v.len()) {
        return Err("luminaire: candela must have one row of v_deg values per h_deg".into());
    }
    let nv = v.len() - 1;
    let mut cdf = vec![];
    let mut acc = 0.0;
    for i in 0..h.len() - 1 {
        let dh = (h[i + 1] - h[i]).to_radians();
        for j in 0..nv {
            let om = dh * (v[j].to_radians().cos() - v[j + 1].to_radians().cos());
            acc += (0.25 * (cd[i][j] + cd[i][j + 1] + cd[i + 1][j] + cd[i + 1][j + 1]) * om).max(0.0);
            cdf.push(acc);
        }
    }
    if !(acc > 0.0) {
        return Err("luminaire: the intensity table is all zero".into());
    }
    Ok(LumTable { v, h, cdf, nv })
}

/// A direction (polar from the axis, azimuth from ex) drawn from the table.
pub(crate) fn lum_sample(t: &LumTable, rnd: &mut dyn FnMut() -> f64) -> (f64, f64) {
    let tot = *t.cdf.last().unwrap();
    let u = rnd() * tot;
    let (mut lo, mut hi) = (0usize, t.cdf.len() - 1);
    while lo < hi {
        let mid = (lo + hi) / 2;
        if t.cdf[mid] > u {
            hi = mid;
        } else {
            lo = mid + 1;
        }
    }
    let (i, j) = (lo / t.nv, lo % t.nv);
    let (u2, u3) = (rnd(), rnd());
    let (c0, c1) = (t.v[j].to_radians().cos(), t.v[j + 1].to_radians().cos());
    let ct = c0 + (c1 - c0) * u2;
    let ph = (t.h[i] + (t.h[i + 1] - t.h[i]) * u3).to_radians();
    (ct, ph)
}

/// Fixed-decimal formatting identical in both engines (round half away from zero).
pub(crate) fn fixed(x: f64, d: u32) -> String {
    let s = 10f64.powi(d as i32);
    let r = (x.abs() * s).round();
    let neg = x < 0.0 && r > 0.0;
    let ip = (r / s).floor();
    let fp = r - ip * s;
    let mut out = format!("{}{}", if neg { "-" } else { "" }, ip as u64);
    if d > 0 {
        out += &format!(".{:0w$}", fp as u64, w = d as usize);
    }
    out
}

/// LM-63-2002 text of a candela table (absolute photometry).
pub(crate) fn ies_text(v: &[f64], h: &[f64], cd: &[Vec<f64>], label: &str) -> String {
    let mut s = String::from("IESNA:LM-63-2002\n[TEST] Polartrace Monte Carlo far field\n");
    s += &format!("[LUMINAIRE] {label}\n[MANUFAC] Polartrace\nTILT=NONE\n");
    s += &format!("1 -1 1 {} {} 1 2 0 0 0\n1 1 0\n", v.len(), h.len());
    let row = |xs: Vec<String>| -> String {
        let mut out = String::new();
        for (k, x) in xs.iter().enumerate() {
            out += x;
            out += if (k + 1) % 10 == 0 || k + 1 == xs.len() { "\n" } else { " " };
        }
        out
    };
    s += &row(v.iter().map(|x| fixed(*x, 2)).collect());
    s += &row(h.iter().map(|x| fixed(*x, 2)).collect());
    for r in cd {
        s += &row(r.iter().map(|x| fixed(*x, 3)).collect());
    }
    s
}
