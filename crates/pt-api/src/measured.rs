//! `mueller_data`: measured Mueller matrices — import, check, decompose, fit.
//!
//! **Import** (`mode: "parse"`, or any mode given `text`). Polarimeter
//! exports (Axometrics AxoScan / AxoStep text exports, other instruments,
//! spreadsheets) are read by column name, not by a fixed layout:
//!
//! * the delimiter of a line is a tab, else a comma, else a semicolon, else
//!   white space; tokens are trimmed and unquoted;
//! * lines before the header that read `key: value`, `key = value` or
//!   `key<delimiter>value` are kept as metadata;
//! * the header is the first line with at least nine Mueller-element names:
//!   `M11`…`M44` (or `m00`…`m33`, zero-based when any index 0 appears), with
//!   optional `MM`, separators, units in brackets and a `/M11` suffix;
//! * other columns are recognized by name (units in brackets dropped):
//!   wavelength (`wavelength`, `lambda`, `wl`; nm, or µm when the header says
//!   µm/um or every value is below 3), angle of incidence (`aoi`,
//!   `incidence`, `tilt`, `theta`, `polar`, `inclination`), the plane of
//!   incidence (`plane`, `phi`, `azimuth`; or `tilt axis`, the plane being
//!   90° from it), sample rotation (`rotation`, `sample rotation`, `rot`),
//!   position (`x`, `y`) and transmittance (`transmittance`, `transmission`,
//!   `T`, `intensity`); radians when the header says rad. Every other numeric
//!   column is returned under `reported` as written;
//! * without a header, blocks of four lines of four numbers are matrices, a
//!   line of sixteen numbers is one (row-major); `key: value` lines before a
//!   block set its variables (wavelength, tilt, …).
//!
//! A negative angle of incidence is taken as the opposite plane (+180°).
//! Options: `transpose` (column-major export), `circular_sign: -1` (an
//! instrument whose S₃ has the opposite sign: row and column 4 change sign),
//! `frame_rotation_deg` a (the instrument's x axis at a from this engine's:
//! M = P M_i Pᵀ, P rotating (S₁, S₂) by 2a), `wavelength_nm` (when the file
//! has none). Matrices are normalized by m₁₁; a transmittance column, or an
//! unnormalized m₁₁, is kept as `m00`.
//!
//! **Check and decompose** (every point): Lu–Chipman (diattenuation,
//! polarizance, retardance and its linear part with fast and slow axes,
//! circular part, depolarization index and power) and Cloude's coherency
//! eigenvalues λ (normalized to Σλ = 1). A measured matrix is `physical` when
//! λ_min ≥ −`physical_tol` (default 0.005); `negativity` = max(0, −λ_min);
//! `filtered` is the nearest physical matrix (negative λ set to zero,
//! renormalized). With a wavelength the linear retardance is also given in nm.
//!
//! **Models** (`fit`, `simulate`):
//!
//! * `sequence` — retarders and rotators in `pol_synth` element syntax (`free`
//!   parameters fitted), retardance scaled λ₀/λ (`dispersion: zero_order`,
//!   λ₀ = `wl_nm`) or constant (`none`); a sample rotation adds to every
//!   linear axis. Normal incidence.
//! * `film` — a biaxial retardation film, principal indices nₓ (slow, in the
//!   film plane at `slow_axis_deg`), n_y, n_z, thickness d (µm), mean index n̄:
//!   R₀ = (nₓ − n_y)d, R_th = ((nₓ + n_y)/2 − n_z)d, n̄ = (nₓ + n_y + n_z)/3.
//!   For incidence θ in the plane at azimuth φ (sample frame) the film tensor
//!   is written in the plane frame (ψ' = ψ + rotation − φ) and, with k =
//!   (sin θ, 0, q), det(ε − |k|²I + kkᵀ) = 0 is the quadratic
//!   ε_zz Q² − (Z(A + B) + α²B) Q + Z(AB − ε_xy²) = 0 in Q = q²
//!   (A = ε_xx, B = ε_yy − α², Z = ε_zz − α², α = sin θ). Each root ±q
//!   gives a mode (E the null vector, H = k × E). Extended Jones method
//!   (Lien 1990): at each face the tangential E and H of the air waves
//!   (incident, reflected / transmitted) and of the film's modes are
//!   matched, the backward modes inside taken as leaving (no multiple
//!   reflections: a thick film's echoes add incoherently and are small), so
//!   J = R(φ) T_out diag(e^{+iΔ/2}, e^{−iΔ/2}) T_in R(φ)ᵀ in the (p, s)
//!   basis, Δ = 2πd(q₁ − q₂)/λ. The interfaces' Fresnel diattenuation is
//!   included; normalized by m₁₁.
//!
//! **Fit**: Levenberg–Marquardt on the normalized elements (all 15, or the
//! lower-right 3 × 3 with `elements: "retarder"`), from several starts (film:
//! R₀ from the most normal point and λ − R₀, λ + R₀, times R_th ∈ {0, ±100,
//! ±300} nm; sequence: Halton starts); the lowest cost wins (ties broken by
//! the parameters). σ of each parameter: √(s² (JᵀJ)⁻¹), s² = Σr²/(N − P).
use super::*;
use crate::decompose::{lc_json, lu_chipman};
use crate::polsynth::{build, halton, params, parse_slot, seq_rot, solve_lin, sumsq, wrap, El, Slot, PK};
use pt_core::polarization::jones_to_mueller;

type M4 = [[f64; 4]; 4];
const D2R: f64 = std::f64::consts::PI / 180.0;

#[derive(Clone, Default)]
pub(crate) struct Point {
    pub(crate) m: M4, // normalized, m[0][0] = 1
    pub(crate) m00: Option<f64>,
    pub(crate) wl: Option<f64>, // nm
    pub(crate) aoi: f64,
    pub(crate) plane: f64,
    pub(crate) rot: f64,
    pub(crate) x: Option<f64>,
    pub(crate) y: Option<f64>,
    pub(crate) reported: Vec<(String, f64)>,
}

// ───────────────────────── parsing ─────────────────────────

fn split_line(line: &str) -> Vec<String> {
    let t = line.trim();
    let parts: Vec<&str> = if t.contains('\t') {
        t.split('\t').collect()
    } else if t.contains(',') {
        t.split(',').collect()
    } else if t.contains(';') {
        t.split(';').collect()
    } else {
        t.split_whitespace().collect()
    };
    parts.iter().map(|p| p.trim().trim_matches('"').trim_matches('\'').trim().to_string()).collect()
}

fn num(t: &str) -> Option<f64> {
    if t.is_empty() {
        return None;
    }
    let v: f64 = t.parse().ok()?;
    if v.is_finite() { Some(v) } else { None }
}

/// Header token without units in brackets, lower case, letters and digits only.
fn key(t: &str) -> String {
    let mut s = String::new();
    let mut depth = 0;
    for ch in t.chars() {
        match ch {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = (depth - 1).max(0),
            _ if depth == 0 => {
                for l in ch.to_lowercase() {
                    if l.is_ascii_alphanumeric() || l == 'λ' {
                        s.push(l);
                    }
                }
            }
            _ => {}
        }
    }
    s
}

fn unit_of(t: &str) -> String {
    let l = t.to_lowercase();
    if l.contains("µm") || l.contains("μm") || l.contains("um)") || l.contains("um]") || l.contains("micron") {
        "um".into()
    } else if l.contains("nm") {
        "nm".into()
    } else if l.contains("rad") && !l.contains("grad") {
        "rad".into()
    } else {
        String::new()
    }
}

/// Mueller element indices named by a header token (one-based digits as written).
fn mueller_name(t: &str) -> Option<(usize, usize)> {
    let mut k = key(t);
    for suf in ["m11", "m00"] {
        // "M12/M11" → key "m12m11"
        if k.len() > 3 && k.ends_with(suf) && k[..k.len() - 3].starts_with('m') && k.len() == 6 {
            k.truncate(3);
        }
    }
    let rest = k.strip_prefix("mm").or_else(|| k.strip_prefix('m'))?;
    let rest = rest.strip_suffix("norm").unwrap_or(rest);
    let b = rest.as_bytes();
    if b.len() != 2 {
        return None;
    }
    let (i, j) = ((b[0] as char).to_digit(10)? as usize, (b[1] as char).to_digit(10)? as usize);
    if i > 4 || j > 4 {
        return None;
    }
    Some((i, j))
}

#[derive(Clone, Copy, PartialEq)]
enum Var {
    Wl,
    Aoi,
    Plane,
    TiltAxis,
    Rot,
    X,
    Y,
    T,
}

fn var_name(t: &str) -> Option<Var> {
    let k = key(t);
    let k = k.as_str();
    let starts = |a: &[&str]| a.contains(&k);
    if k.starts_with("wavelength") || starts(&["lambda", "wl", "λ", "wave"]) {
        return Some(Var::Wl);
    }
    if starts(&["tiltaxis", "tiltaxisangle", "tiltazimuth"]) {
        return Some(Var::TiltAxis);
    }
    if starts(&["aoi", "incidence", "incidenceangle", "angleofincidence", "tilt", "tiltangle", "theta", "polar", "polarangle", "inclination", "inclinationangle"]) {
        return Some(Var::Aoi);
    }
    if starts(&["plane", "planeofincidence", "phi", "azimuth", "azimuthangle", "incidenceplane"]) {
        return Some(Var::Plane);
    }
    if starts(&["rotation", "samplerotation", "rot", "rotationangle", "samplerot", "stagerotation"]) {
        return Some(Var::Rot);
    }
    if starts(&["x", "xpos", "xposition", "posx", "xmm"]) {
        return Some(Var::X);
    }
    if starts(&["y", "ypos", "yposition", "posy", "ymm"]) {
        return Some(Var::Y);
    }
    if starts(&["t", "transmittance", "transmission", "intensity", "totaltransmittance", "m11raw", "m00raw"]) {
        return Some(Var::T);
    }
    None
}

/// `key: value`, `key = value` or two tokens.
fn meta_pair(line: &str) -> Option<(String, String)> {
    let t = line.trim();
    for sep in [':', '='] {
        if let Some(i) = t.find(sep) {
            let (a, b) = (t[..i].trim(), t[i + 1..].trim());
            if !a.is_empty() && !b.is_empty() && a.len() < 60 {
                return Some((a.trim_matches('"').to_string(), b.trim_matches('"').trim_end_matches(',').to_string()));
            }
        }
    }
    let p = split_line(t);
    if p.len() == 2 && !p[0].is_empty() && num(&p[0]).is_none() {
        return Some((p[0].clone(), p[1].clone()));
    }
    None
}

fn is_comment(t: &str) -> bool {
    t.starts_with('#') || t.starts_with("//") || t.starts_with(';') || t.starts_with('%') || t.starts_with('!')
}

/// Numbers at the start of a metadata value ("550 nm" → 550).
fn lead_num(s: &str) -> Option<f64> {
    let t: String = s.trim().chars().take_while(|c| c.is_ascii_digit() || *c == '.' || *c == '-' || *c == '+' || *c == 'e' || *c == 'E').collect();
    num(&t)
}

pub(crate) struct Parsed {
    pub(crate) points: Vec<Point>,
    meta: Vec<(String, String)>,
    columns: Vec<Value>,
    layout: &'static str,
    skipped: usize,
    warnings: Vec<String>,
}

fn set_var(p: &mut Point, v: Var, x: f64, unit: &str) {
    let ang = if unit == "rad" { x / D2R } else { x };
    match v {
        Var::Wl => p.wl = Some(if unit == "um" { x * 1000.0 } else { x }),
        Var::Aoi => p.aoi = ang,
        Var::Plane => p.plane = ang,
        Var::TiltAxis => p.plane = ang + 90.0,
        Var::Rot => p.rot = ang,
        Var::X => p.x = Some(x),
        Var::Y => p.y = Some(x),
        Var::T => p.m00 = Some(x),
    }
}

pub(crate) fn parse_text(text: &str) -> Result<Parsed, String> {
    let lines: Vec<&str> = text.lines().collect();
    let mut meta = vec![];
    let mut warnings = vec![];
    // header search
    let mut header: Option<(usize, Vec<String>)> = None;
    for (li, l) in lines.iter().enumerate() {
        let t = l.trim();
        if t.is_empty() || is_comment(t) {
            continue;
        }
        let toks = split_line(t);
        let nm = toks.iter().filter(|x| mueller_name(x).is_some()).count();
        if nm >= 9 {
            header = Some((li, toks));
            break;
        }
    }
    let mut points = vec![];
    let mut columns = vec![];
    let mut skipped = 0usize;
    let layout;
    if let Some((hl, toks)) = header {
        layout = "columns";
        for l in &lines[..hl] {
            let t = l.trim();
            if t.is_empty() {
                continue;
            }
            let t = t.trim_start_matches(['#', '%', '!', ';', '/']).trim();
            if let Some(kv) = meta_pair(t) {
                meta.push(kv);
            }
        }
        let idx: Vec<Option<(usize, usize)>> = toks.iter().map(|t| mueller_name(t)).collect();
        let zero = idx.iter().flatten().any(|&(i, j)| i == 0 || j == 0);
        let mut el_col = [[usize::MAX; 4]; 4];
        for (c, ij) in idx.iter().enumerate() {
            if let Some((i, j)) = *ij {
                let (a, b) = if zero { (i, j) } else { (i.wrapping_sub(1), j.wrapping_sub(1)) };
                if a < 4 && b < 4 && el_col[a][b] == usize::MAX {
                    el_col[a][b] = c;
                }
            }
        }
        let missing: Vec<String> = (0..16).filter(|&e| el_col[e / 4][e % 4] == usize::MAX).map(|e| if zero { format!("m{}{}", e / 4, e % 4) } else { format!("M{}{}", e / 4 + 1, e % 4 + 1) }).collect();
        let m00_missing = el_col[0][0] == usize::MAX;
        if missing.len() > if m00_missing { 1 } else { 0 } {
            return Err(format!("the header names Mueller elements but not all 16 (missing {}).", missing.join(", ")));
        }
        let mut vars: Vec<(usize, Var, String)> = vec![];
        let mut reported: Vec<(usize, String)> = vec![];
        for (c, t) in toks.iter().enumerate() {
            if idx[c].is_some() {
                continue;
            }
            match var_name(t) {
                Some(v) if !vars.iter().any(|x| x.1 == v) => {
                    vars.push((c, v, unit_of(t)));
                    let what = match v {
                        Var::Wl => "wavelength_nm",
                        Var::Aoi => "aoi_deg",
                        Var::Plane => "plane_deg",
                        Var::TiltAxis => "plane_deg (tilt axis + 90°)",
                        Var::Rot => "rotation_deg",
                        Var::X => "x",
                        Var::Y => "y",
                        Var::T => "m00 (transmittance)",
                    };
                    columns.push(json!({"column": t, "as": what}));
                }
                _ => {
                    if !t.is_empty() {
                        reported.push((c, t.clone()));
                    }
                }
            }
        }
        for (i, row) in el_col.iter().enumerate() {
            for (j, &c) in row.iter().enumerate() {
                if c != usize::MAX {
                    columns.push(json!({"column": toks[c], "as": format!("M{}{}", i + 1, j + 1)}));
                }
            }
        }
        // a wavelength column without units in µm
        let wl_um_guess = {
            let wc = vars.iter().find(|v| v.1 == Var::Wl && v.2.is_empty()).map(|v| v.0);
            match wc {
                Some(c) => {
                    let vals: Vec<f64> = lines[hl + 1..].iter().filter_map(|l| split_line(l).get(c).and_then(|t| num(t))).collect();
                    !vals.is_empty() && vals.iter().all(|&v| v < 3.0)
                }
                None => false,
            }
        };
        for l in &lines[hl + 1..] {
            let t = l.trim();
            if t.is_empty() || is_comment(t) {
                continue;
            }
            let tk = split_line(t);
            let mut m = [[0.0; 4]; 4];
            let mut ok = true;
            for i in 0..4 {
                for j in 0..4 {
                    let c = el_col[i][j];
                    if c == usize::MAX {
                        m[i][j] = 1.0;
                        continue;
                    }
                    match tk.get(c).and_then(|x| num(x)) {
                        Some(v) => m[i][j] = v,
                        None => ok = false,
                    }
                }
            }
            if !ok {
                skipped += 1;
                continue;
            }
            let mut p = Point { m, ..Default::default() };
            for (c, v, u) in &vars {
                if let Some(x) = tk.get(*c).and_then(|x| num(x)) {
                    let u = if *v == Var::Wl && u.is_empty() && wl_um_guess { "um" } else { u.as_str() };
                    set_var(&mut p, *v, x, u);
                }
            }
            for (c, name) in &reported {
                if let Some(x) = tk.get(*c).and_then(|x| num(x)) {
                    p.reported.push((name.clone(), x));
                }
            }
            points.push(p);
        }
        if skipped > 0 {
            warnings.push(format!("{skipped} line(s) after the header were not rows of numbers and were skipped"));
        }
    } else {
        // blocks of 4 × 4, or lines of 16 numbers
        layout = "matrices";
        let mut pend: Vec<(Var, f64, String)> = vec![];
        let mut rows: Vec<[f64; 4]> = vec![];
        let flush_vars = |p: &mut Point, pend: &[(Var, f64, String)]| {
            for (v, x, u) in pend {
                set_var(p, *v, *x, u);
            }
        };
        for l in &lines {
            let t = l.trim();
            if t.is_empty() || is_comment(t) {
                if !rows.is_empty() && rows.len() != 4 {
                    skipped += 1;
                    rows.clear();
                }
                continue;
            }
            let tk: Vec<String> = split_line(t).into_iter().filter(|x| !x.is_empty()).collect();
            let nums: Vec<f64> = tk.iter().filter_map(|x| num(x)).collect();
            if nums.len() == tk.len() && nums.len() == 16 {
                let mut m = [[0.0; 4]; 4];
                for e in 0..16 {
                    m[e / 4][e % 4] = nums[e];
                }
                let mut p = Point { m, ..Default::default() };
                flush_vars(&mut p, &pend);
                points.push(p);
                continue;
            }
            if nums.len() == tk.len() && nums.len() == 4 {
                rows.push([nums[0], nums[1], nums[2], nums[3]]);
                if rows.len() == 4 {
                    let mut p = Point { m: [rows[0], rows[1], rows[2], rows[3]], ..Default::default() };
                    flush_vars(&mut p, &pend);
                    points.push(p);
                    rows.clear();
                }
                continue;
            }
            if let Some((k, v)) = meta_pair(t.trim_start_matches(['#', '%', '!', ';', '/']).trim()) {
                if let (Some(var), Some(x)) = (var_name(&k), lead_num(&v)) {
                    let u = unit_of(&format!("{k} {v}"));
                    pend.retain(|p| p.0 != var);
                    pend.push((var, x, u));
                } else if points.is_empty() {
                    meta.push((k, v));
                }
            } else {
                skipped += 1;
            }
        }
        if points.is_empty() {
            return Err("no Mueller matrices found: give a header with M11…M44 (or m00…m33) columns, 4 × 4 blocks of numbers, or lines of 16 numbers.".into());
        }
        columns.push(json!({"column": "4 × 4 blocks / 16-number lines", "as": "M11…M44 (row-major)"}));
        if skipped > 0 {
            warnings.push(format!("{skipped} line(s) were neither matrix rows nor key: value lines and were skipped"));
        }
    }
    if points.is_empty() {
        return Err("the header was found but no data rows follow it.".into());
    }
    // plane, tilt axis or rotation given once in the metadata (header layout)
    if layout == "columns" {
        for (k, v) in &meta {
            if let (Some(var), Some(x)) = (var_name(k), lead_num(v)) {
                if matches!(var, Var::Plane | Var::TiltAxis | Var::Rot) && !columns.iter().any(|c| {
                    let a = c["as"].as_str().unwrap_or("");
                    (var == Var::Rot && a == "rotation_deg") || (var != Var::Rot && a.starts_with("plane_deg"))
                }) {
                    let u = unit_of(&format!("{k} {v}"));
                    for p in points.iter_mut() {
                        set_var(p, var, x, &u);
                    }
                    columns.push(json!({"column": format!("{k}: {v} (metadata)"), "as": if var == Var::Rot { "rotation_deg" } else { "plane_deg" }}));
                }
            }
        }
    }
    // a wavelength in the metadata applies to every point without one
    let meta_wl = meta.iter().find(|(k, _)| var_name(k) == Some(Var::Wl)).and_then(|(k, v)| lead_num(v).map(|x| if unit_of(&format!("{k} {v}")) == "um" || x < 3.0 { x * 1000.0 } else { x }));
    if let Some(w) = meta_wl {
        for p in points.iter_mut() {
            if p.wl.is_none() {
                p.wl = Some(w);
            }
        }
    }
    Ok(Parsed { points, meta, columns, layout, skipped, warnings })
}

/// Normalization, options and the sign of the angle of incidence.
fn finish_points(points: &mut [Point], req: &Value, warnings: &mut Vec<String>) -> Result<(), String> {
    let transpose = req["transpose"].as_bool().unwrap_or(false);
    let csign = req["circular_sign"].as_f64().unwrap_or(1.0);
    if csign != 1.0 && csign != -1.0 {
        return Err("circular_sign is 1 or -1".into());
    }
    let fr = req["frame_rotation_deg"].as_f64().unwrap_or(0.0) * 2.0 * D2R;
    let (cf, sf) = (fr.cos(), fr.sin());
    let wl_def = req["wavelength_nm"].as_f64();
    let mut unnorm = 0usize;
    for p in points.iter_mut() {
        let mut m = p.m;
        if transpose {
            let mut t = [[0.0; 4]; 4];
            for i in 0..4 {
                for j in 0..4 {
                    t[i][j] = m[j][i];
                }
            }
            m = t;
        }
        let m00 = m[0][0];
        if !(m00.abs() > 1e-300) {
            return Err("a matrix has M11 = 0: it cannot be normalized".into());
        }
        if (m00 - 1.0).abs() > 1e-6 {
            unnorm += 1;
            if p.m00.is_none() {
                p.m00 = Some(m00);
            }
        }
        for row in m.iter_mut() {
            for x in row.iter_mut() {
                *x /= m00;
            }
        }
        if csign < 0.0 {
            for k in 0..4 {
                m[3][k] = -m[3][k];
                m[k][3] = -m[k][3];
            }
        }
        if fr != 0.0 {
            // M = P M Pᵀ, P = rotation of (S₁, S₂) by 2a
            let mut a = m;
            for k in 0..4 {
                let (u, v) = (m[1][k], m[2][k]);
                a[1][k] = cf * u - sf * v;
                a[2][k] = sf * u + cf * v;
            }
            let mut b = a;
            for k in 0..4 {
                let (u, v) = (a[k][1], a[k][2]);
                b[k][1] = cf * u - sf * v;
                b[k][2] = sf * u + cf * v;
            }
            m = b;
        }
        p.m = m;
        if p.aoi < 0.0 {
            p.aoi = -p.aoi;
            p.plane += 180.0;
        }
        if p.wl.is_none() {
            p.wl = wl_def;
        }
    }
    if unnorm > 0 && unnorm < points.len() {
        warnings.push(format!("{unnorm} of {} matrices were not normalized (M11 ≠ 1); all are shown normalized, M11 kept as m00", points.len()));
    }
    Ok(())
}

fn m4_of_json(v: &Value) -> Result<M4, String> {
    let mut m = [[0.0; 4]; 4];
    let rows = v.as_array().filter(|r| r.len() == 4).ok_or("mueller must be a 4 × 4 array")?;
    for (i, r) in rows.iter().enumerate() {
        let r = r.as_array().filter(|r| r.len() == 4).ok_or("mueller must be a 4 × 4 array")?;
        for (j, x) in r.iter().enumerate() {
            m[i][j] = x.as_f64().ok_or("mueller entries must be numbers")?;
        }
    }
    Ok(m)
}

fn points_of_json(v: &Value) -> Result<Vec<Point>, String> {
    let a = v.as_array().ok_or("points is a list of {mueller, wavelength_nm, aoi_deg, plane_deg, rotation_deg}")?;
    let mut o = vec![];
    for q in a {
        let mut p = Point { m: m4_of_json(&q["mueller"])?, ..Default::default() };
        p.wl = q["wavelength_nm"].as_f64();
        p.aoi = q["aoi_deg"].as_f64().unwrap_or(0.0);
        p.plane = q["plane_deg"].as_f64().unwrap_or(0.0);
        p.rot = q["rotation_deg"].as_f64().unwrap_or(0.0);
        p.x = q["x"].as_f64();
        p.y = q["y"].as_f64();
        p.m00 = q["m00"].as_f64();
        o.push(p);
    }
    if o.is_empty() {
        return Err("points is empty".into());
    }
    Ok(o)
}

/// Points from `text` (parsed) or `points`, with the options applied.
fn load(req: &Value) -> Result<(Vec<Point>, Value), String> {
    let mut warnings = vec![];
    let (mut pts, info) = if let Some(t) = req["text"].as_str() {
        let p = parse_text(t)?;
        warnings.extend(p.warnings.clone());
        let info = json!({"layout": p.layout, "columns": p.columns, "metadata": p.meta.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>(), "skipped_lines": p.skipped});
        (p.points, info)
    } else if req["points"].is_array() {
        (points_of_json(&req["points"])?, json!({"layout": "points"}))
    } else {
        return Err("give the measurement as text (a file's contents) or points".into());
    };
    finish_points(&mut pts, req, &mut warnings)?;
    let mut info = info;
    info["warnings"] = json!(warnings);
    Ok((pts, info))
}

// ───────────────────────── analysis ─────────────────────────

fn mueller_of(m: &M4) -> pt_core::polarization::Mueller {
    pt_core::polarization::Mueller::from_fn(|i, k| m[i][k])
}

fn m4v(m: &M4) -> Value {
    json!(m.iter().map(|r| r.to_vec()).collect::<Vec<_>>())
}

fn axis180(a: f64) -> f64 {
    wrap(a, 180.0)
}

/// Lu–Chipman summary of a normalized matrix (and the retardance in nm).
fn summary(m: &M4, wl: Option<f64>) -> Value {
    match lu_chipman(m) {
        Some(lc) => {
            let v = lc_json(&lc);
            let lin = v["linear_retardance_deg"].as_f64();
            let fast = v["linear_axis_deg"].as_f64();
            let mut o = json!({
                "diattenuation": v["diattenuation"], "polarizance": v["polarizance"],
                "retardance_deg": v["retardance_deg"], "linear_retardance_deg": v["linear_retardance_deg"],
                "fast_axis_deg": fast.map(axis180), "slow_axis_deg": fast.map(|f| axis180(f + 90.0)),
                "circular_retardance_deg": lc.rotation.is_finite().then_some(2.0 * lc.rotation / D2R),
                "depolarization_index": v["depolarization_index"], "depolarization_power": v["depolarization_power"],
            });
            if let (Some(l), Some(w)) = (lin, wl) {
                o["linear_retardance_nm"] = json!(l / 360.0 * w);
            }
            o
        }
        None => Value::Null,
    }
}

fn analyse(p: &Point, tol: f64) -> Value {
    let dec = pt_core::depol::decompose(&mueller_of(&p.m));
    let s: f64 = dec.eigenvalues.iter().sum();
    let lam: Vec<f64> = dec.eigenvalues.iter().map(|x| if s.abs() > 0.0 { x / s } else { *x }).collect();
    let lmin = lam.iter().cloned().fold(f64::INFINITY, f64::min);
    let mut o = summary(&p.m, p.wl);
    if o.is_null() {
        o = json!({});
    }
    o["coherency_eigenvalues"] = json!(lam);
    o["physical"] = json!(lmin >= -tol);
    o["negativity"] = json!((-lmin).max(0.0));
    if dec.filtered {
        let r = dec.reconstructed;
        let r00 = r[(0, 0)];
        if r00 > 0.0 {
            let f: M4 = std::array::from_fn(|i| std::array::from_fn(|k| r[(i, k)] / r00));
            o["filtered"] = m4v(&f);
        }
    }
    o
}

fn point_json(p: &Point, tol: f64) -> Value {
    let mut o = json!({"mueller": m4v(&p.m), "aoi_deg": p.aoi, "plane_deg": p.plane, "rotation_deg": p.rot, "analysis": analyse(p, tol)});
    if let Some(w) = p.wl {
        o["wavelength_nm"] = json!(w);
    }
    if let Some(v) = p.m00 {
        o["m00"] = json!(v);
    }
    if let Some(v) = p.x {
        o["x"] = json!(v);
    }
    if let Some(v) = p.y {
        o["y"] = json!(v);
    }
    if !p.reported.is_empty() {
        let mut r = serde_json::Map::new();
        for (k, v) in &p.reported {
            r.insert(k.clone(), json!(v));
        }
        o["reported"] = Value::Object(r);
    }
    o
}

/// Angle of incidence with a sign: negative in the plane opposite the first point's.
fn signed_aoi(p: &Point, base: f64) -> f64 {
    if (wrap(p.plane - base, 360.0) - 180.0).abs() < 1e-6 { -p.aoi } else { p.aoi }
}

fn plane_base(pts: &[Point]) -> f64 {
    wrap(pts[0].plane, 180.0)
}

/// The variables that change across the points (for plotting).
fn varying(pts: &[Point]) -> Vec<&'static str> {
    let base = plane_base(pts);
    let mut o = vec![];
    let ch = |f: &dyn Fn(&Point) -> Option<f64>| {
        let v: Vec<f64> = pts.iter().filter_map(f).collect();
        v.len() == pts.len() && v.iter().any(|x| (x - v[0]).abs() > 1e-9)
    };
    if ch(&|p| p.wl) {
        o.push("wavelength_nm");
    }
    if ch(&|p| Some(signed_aoi(p, base))) {
        o.push("aoi_deg");
    }
    if ch(&|p| Some(if p.aoi > 1e-12 { wrap(p.plane, 180.0) } else { base })) {
        o.push("plane_deg");
    }
    if ch(&|p| Some(p.rot)) {
        o.push("rotation_deg");
    }
    if ch(&|p| p.x) {
        o.push("x");
    }
    if ch(&|p| p.y) {
        o.push("y");
    }
    o
}

// ───────────────────────── models ─────────────────────────

enum Kind {
    Seq { slots: Vec<Slot>, ps: Vec<crate::polsynth::Par>, zero_order: bool, wl0: f64 },
    Film { free: [bool; 5] },
}

struct Model {
    kind: Kind,
    names: Vec<&'static str>,
    units: Vec<&'static str>,
    fixed: Vec<f64>, // film: [R0, Rth, slow, n̄, d]
}

const FILM_NAMES: [&str; 5] = ["R0_nm", "Rth_nm", "slow_axis_deg", "mean_index", "thickness_um"];
const FILM_UNITS: [&str; 5] = ["nm", "nm", "deg", "", "µm"];

fn parse_model(req: &Value) -> Result<Model, String> {
    let m = &req["model"];
    let t = m["type"].as_str().unwrap_or(if m["sequence"].is_array() { "sequence" } else { "film" });
    match t {
        "sequence" => {
            let a = m["sequence"].as_array().ok_or("a sequence model needs sequence (elements in pol_synth syntax, with free parameters)")?;
            let slots: Vec<Slot> = a.iter().map(parse_slot).collect::<Result<_, _>>()?;
            let ps = params(&slots);
            let disp = m["dispersion"].as_str().unwrap_or("zero_order");
            if disp != "zero_order" && disp != "none" {
                return Err(format!("unknown dispersion \"{disp}\" (zero_order or none)"));
            }
            let wl0 = m["wl_nm"].as_f64().unwrap_or(550.0);
            let mut names = vec![];
            let mut units = vec![];
            for p in &ps {
                names.push(match p.kind {
                    PK::Ret => "retardance_deg",
                    PK::Axis => "axis_deg",
                    PK::Rot => "rotation_deg",
                });
                units.push("deg");
            }
            Ok(Model { kind: Kind::Seq { slots, ps, zero_order: disp == "zero_order", wl0 }, names, units, fixed: vec![] })
        }
        "film" => {
            let mut fixed = [0.0, 0.0, 0.0, 1.5, 50.0];
            for (i, n) in FILM_NAMES.iter().enumerate() {
                if let Some(v) = m[*n].as_f64() {
                    fixed[i] = v;
                }
            }
            if !(fixed[4] > 0.0) || !(fixed[3] > 1.0) {
                return Err("film thickness_um must be positive and mean_index above 1".into());
            }
            let mut free = [true, true, true, false, false];
            if let Some(f) = m["free"].as_array() {
                free = [false; 5];
                for v in f {
                    let n = v.as_str().ok_or("free is a list of parameter names")?;
                    let i = FILM_NAMES.iter().position(|x| *x == n).ok_or_else(|| format!("unknown film parameter \"{n}\" ({})", FILM_NAMES.join(", ")))?;
                    free[i] = true;
                }
            }
            let names: Vec<&'static str> = (0..5).filter(|&i| free[i]).map(|i| FILM_NAMES[i]).collect();
            let units: Vec<&'static str> = (0..5).filter(|&i| free[i]).map(|i| FILM_UNITS[i]).collect();
            Ok(Model { kind: Kind::Film { free }, names, units, fixed: fixed.to_vec() })
        }
        _ => Err(format!("unknown model type \"{t}\" (sequence or film)")),
    }
}

fn r3_to_m4(r: &[[f64; 3]; 3]) -> M4 {
    let mut m = [[0.0; 4]; 4];
    m[0][0] = 1.0;
    for i in 0..3 {
        for k in 0..3 {
            m[i + 1][k + 1] = r[i][k];
        }
    }
    m
}

/// Normalized Mueller matrix of a biaxial film (see the module notes).
pub(crate) fn film_mueller(r0: f64, rth: f64, slow: f64, nbar: f64, d_um: f64, wl_nm: f64, aoi: f64, plane: f64, rot: f64) -> M4 {
    let dd = d_um * 1000.0; // nm
    let s = 2.0 * nbar + (2.0 / 3.0) * rth / dd;
    let nz = nbar - (2.0 / 3.0) * rth / dd;
    let nx = 0.5 * s + 0.5 * r0 / dd;
    let ny = 0.5 * s - 0.5 * r0 / dd;
    let psi = (slow + rot - plane) * D2R;
    let (c, sn) = (psi.cos(), psi.sin());
    let (ex, ey, ez) = (nx * nx, ny * ny, nz * nz);
    let exx = ex * c * c + ey * sn * sn;
    let eyy = ex * sn * sn + ey * c * c;
    let exy = (ex - ey) * c * sn;
    let th = aoi * D2R;
    let al = th.sin();
    let a2 = al * al;
    let (a, b, z) = (exx, eyy - a2, ez - a2);
    let c2 = ez;
    let c1 = -(z * (a + b) + a2 * b);
    let c0 = z * (a * b - exy * exy);
    let disc = (c1 * c1 - 4.0 * c2 * c0).max(0.0).sqrt();
    // numerically stable pair of roots
    let qq = -0.5 * (c1 + if c1 >= 0.0 { disc } else { -disc });
    let (mut q1, mut q2) = (qq / c2, if qq != 0.0 { c0 / qq } else { 0.0 });
    if q2 > q1 {
        std::mem::swap(&mut q1, &mut q2);
    }
    // (nearly) equal roots: the null vectors are ill-conditioned; take the double root, p and s
    let deg = disc <= 1e-7 * c1.abs();
    if deg {
        q1 = -c1 / (2.0 * c2);
        q2 = q1;
    }
    let (k1, k2) = (q1.max(0.0).sqrt(), q2.max(0.0).sqrt());
    let ct = th.cos();
    // tangential (Ex, Ey, Hx, Hy) of a mode with Q = q² and normal component q (sign = direction)
    let mode = |q2v: f64, q: f64, other: usize| -> [f64; 4] {
        let r1 = [a - q2v, exy, al * q];
        let r2 = [exy, b - q2v, 0.0];
        let r3 = [al * q, 0.0, z];
        let cr = |u: &[f64; 3], v: &[f64; 3]| [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let cands = [cr(&r1, &r2), cr(&r2, &r3), cr(&r1, &r3)];
        let mut e = cands[0];
        let mut bn = -1.0;
        for cv in cands {
            let n = cv[0] * cv[0] + cv[1] * cv[1] + cv[2] * cv[2];
            if n > bn {
                bn = n;
                e = cv;
            }
        }
        // degenerate (nearly isotropic for this direction): p and s
        if other < 2 || !(bn > 1e-24 * (a * a + b * b + z * z)) {
            let kk = (a2 + q2v).sqrt();
            e = if other == 1 { [0.0, 1.0, 0.0] } else { [q / kk, 0.0, -al / kk] };
        }
        let nn = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt();
        let e = [e[0] / nn, e[1] / nn, e[2] / nn];
        [e[0], e[1], -q * e[1], q * e[0] - al * e[2]]
    };
    let (f1, f2) = if deg { (mode(q1, k1, 0), mode(q2, k2, 1)) } else { (mode(q1, k1, 2), mode(q2, k2, 2)) };
    let (b1, b2) = if deg { (mode(q1, -k1, 0), mode(q2, -k2, 1)) } else { (mode(q1, -k1, 2), mode(q2, -k2, 2)) };
    // external waves in air: forward p, s and backward p, s (tangential E, H)
    let fp = [ct, 0.0, 0.0, 1.0];
    let fs = [0.0, 1.0, -ct, 0.0];
    let rp = [-ct, 0.0, 0.0, 1.0];
    let rs = [0.0, 1.0, ct, 0.0];
    let solve4 = |cols: [[f64; 4]; 4], rhs: [f64; 4]| -> [f64; 4] {
        let a: Vec<Vec<f64>> = (0..4).map(|i| (0..4).map(|j| cols[j][i]).collect()).collect();
        let x = solve_lin(a, rhs.to_vec()).unwrap_or_else(|| vec![f64::NAN; 4]);
        [x[0], x[1], x[2], x[3]]
    };
    let neg = |v: [f64; 4]| [-v[0], -v[1], -v[2], -v[3]];
    // entrance: f1 F1 + f2 F2 − r_p R_p − r_s R_s = incident
    let tin_p = solve4([f1, f2, neg(rp), neg(rs)], fp);
    let tin_s = solve4([f1, f2, neg(rp), neg(rs)], fs);
    // exit: b1 B1 + b2 B2 − t_p F_p − t_s F_s = −mode
    let tout_1 = solve4([b1, b2, neg(fp), neg(fs)], neg(f1));
    let tout_2 = solve4([b1, b2, neg(fp), neg(fs)], neg(f2));
    let delta = if deg { 0.0 } else { 2.0 * std::f64::consts::PI * dd / wl_nm * (k1 - k2) };
    let (e1, e2) = (C::new((0.5 * delta).cos(), (0.5 * delta).sin()), C::new((0.5 * delta).cos(), -(0.5 * delta).sin()));
    // J (p, s basis) = T_out diag(e1, e2) T_in;  T_in columns: incident p, s → (f1, f2); T_out columns: mode 1, 2 → (t_p, t_s)
    let (ti00, ti01, ti10, ti11) = (tin_p[0], tin_s[0], tin_p[1], tin_s[1]);
    let (to00, to01, to10, to11) = (tout_1[2], tout_2[2], tout_1[3], tout_2[3]);
    let j00 = e1 * (to00 * ti00) + e2 * (to01 * ti10);
    let j01 = e1 * (to00 * ti01) + e2 * (to01 * ti11);
    let j10 = e1 * (to10 * ti00) + e2 * (to11 * ti10);
    let j11 = e1 * (to10 * ti01) + e2 * (to11 * ti11);
    // lab: R(φ) J Rᵀ(φ)
    let ph = plane * D2R;
    let (cp, sp) = (ph.cos(), ph.sin());
    let rj00 = j00 * cp - j10 * sp;
    let rj01 = j01 * cp - j11 * sp;
    let rj10 = j00 * sp + j10 * cp;
    let rj11 = j01 * sp + j11 * cp;
    let l00 = rj00 * cp - rj01 * sp;
    let l01 = rj00 * sp + rj01 * cp;
    let l10 = rj10 * cp - rj11 * sp;
    let l11 = rj10 * sp + rj11 * cp;
    let mu = jones_to_mueller(&CM2::new(l00, l01, l10, l11));
    let m00 = mu[(0, 0)];
    std::array::from_fn(|i| std::array::from_fn(|k| mu[(i, k)] / m00))
}

impl Model {
    fn full_film(&self, x: &[f64]) -> [f64; 5] {
        let mut f = [0.0; 5];
        f.copy_from_slice(&self.fixed);
        if let Kind::Film { free } = &self.kind {
            let mut j = 0;
            for i in 0..5 {
                if free[i] {
                    f[i] = x[j];
                    j += 1;
                }
            }
        }
        f
    }
    fn mueller(&self, x: &[f64], p: &Point) -> M4 {
        match &self.kind {
            Kind::Seq { slots, ps, zero_order, wl0 } => {
                let mut els: Vec<El> = build(slots, ps, x);
                for e in els.iter_mut() {
                    if e.kind == 0 {
                        e.axis += p.rot;
                    }
                }
                let sc = match (zero_order, p.wl) {
                    (true, Some(w)) => wl0 / w,
                    _ => 1.0,
                };
                r3_to_m4(&seq_rot(&els, sc, 0.0))
            }
            Kind::Film { .. } => {
                let f = self.full_film(x);
                film_mueller(f[0], f[1], f[2], f[3], f[4], p.wl.unwrap_or(550.0), p.aoi, p.plane, p.rot)
            }
        }
    }
}

const RET_ELEMS: [(usize, usize); 9] = [(1, 1), (1, 2), (1, 3), (2, 1), (2, 2), (2, 3), (3, 1), (3, 2), (3, 3)];

fn elem_list(req: &Value) -> Result<Vec<(usize, usize)>, String> {
    match req["elements"].as_str().unwrap_or("all") {
        "all" => Ok((1..16).map(|e| (e / 4, e % 4)).collect()),
        "retarder" => Ok(RET_ELEMS.to_vec()),
        e => Err(format!("unknown elements \"{e}\" (all or retarder)")),
    }
}

fn cmp_fit(a: &(Vec<f64>, f64), b: &(Vec<f64>, f64)) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    if (a.1 - b.1).abs() > 1e-9 * a.1.abs().max(b.1.abs()).max(1e-30) {
        return if a.1 < b.1 { Less } else { Greater };
    }
    for i in 0..a.0.len().min(b.0.len()) {
        if (a.0[i] - b.0[i]).abs() > 1e-6 {
            return if a.0[i].abs() < b.0[i].abs() { Less } else { Greater };
        }
    }
    Equal
}

fn canon_x(model: &Model, x: &mut [f64]) {
    match &model.kind {
        Kind::Seq { ps, .. } => {
            for (p, v) in ps.iter().zip(x.iter_mut()) {
                match p.kind {
                    PK::Axis | PK::Rot => *v = wrap(*v, 180.0),
                    PK::Ret => {
                        let w = wrap(*v, 360.0);
                        *v = if w + 1e-9 >= p.lo && w <= p.hi + 1e-9 { w } else { *v };
                    }
                }
            }
        }
        Kind::Film { .. } => {
            for (n, v) in model.names.iter().zip(x.iter_mut()) {
                if *n == "slow_axis_deg" {
                    *v = wrap(*v, 180.0);
                }
            }
        }
    }
}

fn starts(model: &Model, pts: &[Point], req: &Value) -> Vec<Vec<f64>> {
    let st = &req["start"];
    match &model.kind {
        Kind::Seq { ps, .. } => {
            let n = ps.len();
            let mut o = vec![];
            if let Some(a) = st.as_array() {
                o.push(a.iter().map(|v| v.as_f64().unwrap_or(0.0)).collect());
            }
            let k = 12 + 4 * n;
            const PR: [usize; 8] = [2, 3, 5, 7, 11, 13, 17, 19];
            for i in 0..k {
                o.push((0..n).map(|j| {
                    let p = &ps[j];
                    let u = halton(i + 1, PR[j % 8]);
                    if p.kind == PK::Ret { p.lo + u * (p.hi - p.lo).min(360.0) } else { u * 180.0 }
                }).collect());
            }
            o
        }
        Kind::Film { free } => {
            // R₀ and the slow axis from the most normal point
            let mut best = 0;
            for (i, p) in pts.iter().enumerate() {
                if p.aoi < pts[best].aoi {
                    best = i;
                }
            }
            let p = &pts[best];
            let w = p.wl.unwrap_or(550.0);
            let (mut r0, mut slow) = (model.fixed[0], model.fixed[2]);
            if let Some(lc) = lu_chipman(&p.m) {
                if lc.lin_ret.is_finite() {
                    r0 = lc.lin_ret / D2R / 360.0 * w;
                }
                if lc.lin_axis.is_finite() {
                    slow = axis180(lc.lin_axis / D2R + 90.0 - p.rot);
                }
            }
            let r0s: Vec<f64> = match st["R0_nm"].as_f64() {
                Some(v) => vec![v],
                None => vec![r0, w - r0, w + r0],
            };
            let rths: Vec<f64> = match st["Rth_nm"].as_f64() {
                Some(v) => vec![v],
                None => vec![0.0, 100.0, -100.0, 300.0, -300.0],
            };
            let slow = st["slow_axis_deg"].as_f64().unwrap_or(slow);
            let mut o = vec![];
            for &a in &r0s {
                for &b in &rths {
                    let full = [a, b, slow, st["mean_index"].as_f64().unwrap_or(model.fixed[3]), st["thickness_um"].as_f64().unwrap_or(model.fixed[4])];
                    o.push((0..5).filter(|&i| free[i]).map(|i| full[i]).collect());
                }
            }
            o
        }
    }
}

/// Central-difference Jacobian with steps 10⁻⁵·max(1, |x|): the film model
/// carries a difference of nearly equal wave numbers, so absolute 10⁻⁶ steps
/// would be dominated by round-off.
fn jac_rel(res: &dyn Fn(&[f64]) -> Vec<f64>, x: &[f64], m: usize) -> Vec<Vec<f64>> {
    let n = x.len();
    let mut jac = vec![vec![0.0; n]; m];
    for k in 0..n {
        let h = 1e-5 * x[k].abs().max(1.0);
        let mut xp = x.to_vec();
        xp[k] += h;
        let mut xm = x.to_vec();
        xm[k] -= h;
        let (rp, rm) = (res(&xp), res(&xm));
        for i in 0..m {
            jac[i][k] = (rp[i] - rm[i]) / (2.0 * h);
        }
    }
    jac
}

/// Levenberg–Marquardt (the `pol_synth` scheme) with [`jac_rel`]; stops when
/// a step no longer lowers Σr² by more than 10⁻¹⁴ of it.
fn lm_fit(res: &dyn Fn(&[f64]) -> Vec<f64>, x0: Vec<f64>, iters: usize) -> (Vec<f64>, f64) {
    let n = x0.len();
    let mut x = x0;
    let mut r = res(&x);
    let mut cost = sumsq(&r);
    let mut lam = 1e-3;
    for _ in 0..iters {
        if cost < 1e-30 {
            break;
        }
        let m = r.len();
        let jac = jac_rel(res, &x, m);
        let mut a = vec![vec![0.0; n]; n];
        let mut g = vec![0.0; n];
        for i in 0..n {
            for j in 0..n {
                let mut s = 0.0;
                for q in 0..m {
                    s += jac[q][i] * jac[q][j];
                }
                a[i][j] = s;
            }
            let mut s = 0.0;
            for q in 0..m {
                s += jac[q][i] * r[q];
            }
            g[i] = s;
        }
        let mut improved = false;
        let mut small = false;
        while lam < 1e12 {
            let mut b = a.clone();
            for i in 0..n {
                b[i][i] += lam * a[i][i] + 1e-15;
            }
            let rhs: Vec<f64> = g.iter().map(|v| -v).collect();
            if let Some(d) = solve_lin(b, rhs) {
                let xn: Vec<f64> = (0..n).map(|i| x[i] + d[i]).collect();
                let rn = res(&xn);
                let cn = sumsq(&rn);
                if cn < cost {
                    small = cost - cn <= 1e-14 * cost;
                    x = xn;
                    r = rn;
                    cost = cn;
                    lam = (lam / 3.0).max(1e-12);
                    improved = true;
                    break;
                }
            }
            lam *= 4.0;
        }
        if !improved || small {
            break;
        }
    }
    (x, cost)
}

fn inv_sym(a: &[Vec<f64>]) -> Option<Vec<Vec<f64>>> {
    let n = a.len();
    let mut cols = vec![];
    for k in 0..n {
        let mut e = vec![0.0; n];
        e[k] = 1.0;
        cols.push(solve_lin(a.to_vec(), e)?);
    }
    Some((0..n).map(|i| (0..n).map(|j| cols[j][i]).collect()).collect())
}

fn run_fit(req: &Value) -> Result<Value, String> {
    let (pts, info) = load(req)?;
    let tol = req["physical_tol"].as_f64().unwrap_or(0.005);
    let model = parse_model(req)?;
    let els = elem_list(req)?;
    let np = model.names.len();
    let res = |x: &[f64]| -> Vec<f64> {
        let mut r = Vec::with_capacity(pts.len() * els.len());
        for p in &pts {
            let m = model.mueller(x, p);
            for &(i, j) in &els {
                r.push(m[i][j] - p.m[i][j]);
            }
        }
        r
    };
    let nres = pts.len() * els.len();
    let mut best: Option<(Vec<f64>, f64)> = None;
    let st = starts(&model, &pts, req);
    let n_starts = st.len();
    if np == 0 {
        best = Some((vec![], sumsq(&res(&[]))));
    } else {
        for x0 in st {
            let (mut x, c) = lm_fit(&res, x0, 200);
            canon_x(&model, &mut x);
            let cand = (x, c);
            best = match best {
                None => Some(cand),
                Some(b) => Some(if cmp_fit(&cand, &b) == std::cmp::Ordering::Less { cand } else { b }),
            };
        }
    }
    let (x, cost) = best.unwrap();
    // uncertainties
    let mut sig = vec![f64::NAN; np];
    if np > 0 && nres > np {
        let jac = jac_rel(&res, &x, nres);
        let mut a = vec![vec![0.0; np]; np];
        for i in 0..np {
            for j in 0..np {
                let mut s = 0.0;
                for q in 0..nres {
                    s += jac[q][i] * jac[q][j];
                }
                a[i][j] = s;
            }
        }
        if let Some(inv) = inv_sym(&a) {
            let s2 = cost / (nres - np) as f64;
            for i in 0..np {
                sig[i] = (s2 * inv[i][i]).max(0.0).sqrt();
            }
        }
    }
    let r = res(&x);
    let rms = (cost / nres as f64).sqrt();
    let mx = r.iter().fold(0.0f64, |a, b| a.max(b.abs()));
    let mut out_pts = vec![];
    for (k, p) in pts.iter().enumerate() {
        let mm = model.mueller(&x, p);
        let mut o = point_json(p, tol);
        let mut s = 0.0;
        for q in 0..els.len() {
            s += r[k * els.len() + q].powi(2);
        }
        o["model"] = json!({"mueller": m4v(&mm), "analysis": summary(&mm, p.wl)});
        o["residual_rms"] = json!((s / els.len() as f64).sqrt());
        out_pts.push(o);
    }
    let mut prm: Vec<Value> = model.names.iter().enumerate().map(|(i, n)| json!({"name": n, "value": x[i], "sigma": if sig[i].is_finite() { json!(sig[i]) } else { Value::Null }, "unit": model.units[i], "fitted": true})).collect();
    let mut derived = json!({});
    if let Kind::Film { free } = &model.kind {
        for i in 0..5 {
            if !free[i] {
                prm.push(json!({"name": FILM_NAMES[i], "value": model.fixed[i], "sigma": Value::Null, "unit": FILM_UNITS[i], "fitted": false}));
            }
        }
        let f = model.full_film(&x);
        let dd = f[4] * 1000.0;
        let s = 2.0 * f[3] + (2.0 / 3.0) * f[1] / dd;
        let nz = f[3] - (2.0 / 3.0) * f[1] / dd;
        derived = json!({"nx": 0.5 * s + 0.5 * f[0] / dd, "ny": 0.5 * s - 0.5 * f[0] / dd, "nz": nz,
            "nz_factor": if f[0].abs() > 1e-12 { json!(f[1] / f[0] + 0.5) } else { Value::Null }});
    }
    // a smooth model curve along the one variable that changes
    let vars = varying(&pts);
    let mut curve = Value::Null;
    if vars.len() == 1 {
        let v = vars[0];
        let base_pl = plane_base(&pts);
        let get = |p: &Point| -> f64 {
            match v {
                "wavelength_nm" => p.wl.unwrap_or(550.0),
                "aoi_deg" => signed_aoi(p, base_pl),
                "plane_deg" => p.plane,
                "rotation_deg" => p.rot,
                _ => f64::NAN,
            }
        };
        let xs: Vec<f64> = pts.iter().map(get).collect();
        if xs.iter().all(|x| x.is_finite()) {
            let (lo, hi) = (xs.iter().cloned().fold(f64::INFINITY, f64::min), xs.iter().cloned().fold(f64::NEG_INFINITY, f64::max));
            let base = pts[0].clone();
            let n = 121;
            let mut cx = vec![];
            let mut cm = vec![];
            let mut ca = vec![];
            for i in 0..n {
                let t = lo + (hi - lo) * i as f64 / (n - 1) as f64;
                let mut q = base.clone();
                match v {
                    "wavelength_nm" => q.wl = Some(t),
                    "aoi_deg" => {
                        q.aoi = t.abs();
                        q.plane = base_pl + if t < 0.0 { 180.0 } else { 0.0 };
                    }
                    "plane_deg" => q.plane = t,
                    "rotation_deg" => q.rot = t,
                    _ => {}
                }
                let mm = model.mueller(&x, &q);
                cx.push(t);
                ca.push(summary(&mm, q.wl));
                cm.push(m4v(&mm));
            }
            curve = json!({"variable": v, "x": cx, "mueller": cm, "analysis": ca});
        }
    }
    let mut o = json!({
        "mode": "fit", "model": req["model"]["type"].as_str().unwrap_or(if matches!(model.kind, Kind::Seq { .. }) { "sequence" } else { "film" }),
        "elements_fitted": if els.len() == 9 { "retarder" } else { "all" },
        "parameters": prm, "derived": derived,
        "rms_residual": rms, "max_residual": mx, "n_points": pts.len(), "n_residuals": nres, "starts": n_starts,
        "varying": vars, "points": out_pts, "curve": curve, "import": info,
    });
    if matches!(model.kind, Kind::Seq { .. }) && pts.iter().any(|p| p.aoi > 1e-9) {
        o["import"]["warnings"].as_array_mut().unwrap().push(json!("a sequence model is evaluated at normal incidence: the angle of incidence of the data is ignored (use the film model for tilt scans)"));
    }
    Ok(o)
}

fn run_parse(req: &Value) -> Result<Value, String> {
    let (pts, info) = load(req)?;
    let tol = req["physical_tol"].as_f64().unwrap_or(0.005);
    let ps: Vec<Value> = pts.iter().map(|p| point_json(p, tol)).collect();
    let nphys = ps.iter().filter(|p| p["analysis"]["physical"].as_bool() == Some(true)).count();
    let worst = ps.iter().map(|p| p["analysis"]["negativity"].as_f64().unwrap_or(0.0)).fold(0.0f64, f64::max);
    Ok(json!({"mode": "parse", "n_points": pts.len(), "physical": nphys, "worst_negativity": worst, "physical_tol": tol, "varying": varying(&pts), "points": ps, "import": info}))
}

/// Model matrices at given points, with optional Gaussian noise on every
/// normalized element (σ = `noise`, mulberry32 from `seed`) and the result
/// as AxoScan-style CSV text (`format: "csv"`).
fn run_simulate(req: &Value) -> Result<Value, String> {
    let model = parse_model(req)?;
    let x: Vec<f64> = match req["parameters"].as_array() {
        Some(a) => a.iter().map(|v| v.as_f64().ok_or("parameters are numbers")).collect::<Result<_, _>>()?,
        None => vec![],
    };
    if x.len() != model.names.len() {
        return Err(format!("the model has {} free parameter(s) ({}); give that many parameters", model.names.len(), model.names.join(", ")));
    }
    let mut pts = points_of_json(&req["points"].as_array().map(|a| json!(a.iter().map(|q| { let mut q = q.clone(); if q.is_object() && q["mueller"].is_null() { q["mueller"] = json!([[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]); } q }).collect::<Vec<_>>())).unwrap_or(Value::Null))?;
    let noise = req["noise"].as_f64().unwrap_or(0.0);
    let mut rng = crate::tolerance::Rng(req["seed"].as_u64().unwrap_or(1) as u32);
    for p in pts.iter_mut() {
        if p.aoi < 0.0 {
            p.aoi = -p.aoi;
            p.plane += 180.0;
        }
        let mut m = model.mueller(&x, p);
        if noise > 0.0 {
            for i in 0..4 {
                for j in 0..4 {
                    if i + j > 0 {
                        let u1 = 1.0 - rng.next();
                        let u2 = rng.next();
                        m[i][j] += noise * (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos();
                    }
                }
            }
        }
        p.m = m;
    }
    let mut o = json!({"mode": "simulate", "points": pts.iter().map(|p| point_json(p, 0.005)).collect::<Vec<_>>()});
    if req["format"].as_str() == Some("csv") {
        let vars = varying(&pts);
        let mut head: Vec<String> = vec![];
        let has_wl = pts.iter().all(|p| p.wl.is_some());
        if has_wl {
            head.push("Wavelength (nm)".into());
        }
        let tilt = vars.contains(&"aoi_deg") || pts.iter().any(|p| p.aoi != 0.0);
        if tilt {
            head.push("Tilt (deg)".into());
        }
        if vars.contains(&"rotation_deg") {
            head.push("Sample rotation (deg)".into());
        }
        for i in 1..=4 {
            for j in 1..=4 {
                head.push(format!("M{i}{j}"));
            }
        }
        let mut s = String::new();
        if let Some(t) = req["title"].as_str() {
            s.push_str(&format!("Title: {t}\n"));
        }
        if tilt {
            s.push_str(&format!("Tilt axis (deg): {}\n", fmt_num(wrap(plane_base(&pts) - 90.0, 180.0))));
        }
        s.push_str(&head.join(","));
        s.push('\n');
        for p in &pts {
            let mut row: Vec<String> = vec![];
            if has_wl {
                row.push(fmt_num(p.wl.unwrap()));
            }
            if tilt {
                row.push(fmt_num(signed_aoi(p, plane_base(&pts))));
            }
            if vars.contains(&"rotation_deg") {
                row.push(fmt_num(p.rot));
            }
            for i in 0..4 {
                for j in 0..4 {
                    row.push(format!("{:.6}", p.m[i][j] + 0.0));
                }
            }
            s.push_str(&row.join(","));
            s.push('\n');
        }
        o["text"] = json!(s);
    }
    Ok(o)
}

fn fmt_num(v: f64) -> String {
    let r = (v * 1e6).round() / 1e6;
    let s = format!("{r}");
    if s == "-0" { "0".into() } else { s }
}

/// `map`: a Mueller image (points with x, y) as retardance, axis,
/// diattenuation, depolarization and realizability maps, with a Zernike fit
/// of the linear-retardance vector (Γ cos 2ψ, Γ sin 2ψ), ψ the fast axis,
/// over the circle through the outermost point (stress patterns: piston and
/// tilts are uniform strain, defocus-like terms radial stress, …).
fn run_map(req: &Value) -> Result<Value, String> {
    let (pts, info) = load(req)?;
    let tol = req["physical_tol"].as_f64().unwrap_or(0.005);
    if pts.iter().any(|p| p.x.is_none() || p.y.is_none()) {
        return Err("a map needs x and y for every point".into());
    }
    let uniq = |v: Vec<f64>| -> Vec<f64> {
        let mut v = v;
        v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let mut o: Vec<f64> = vec![];
        for x in v {
            if o.last().is_none_or(|&l| (x - l).abs() > 1e-9 * x.abs().max(l.abs()).max(1.0)) {
                o.push(x);
            }
        }
        o
    };
    let xs = uniq(pts.iter().map(|p| p.x.unwrap()).collect());
    let ys = uniq(pts.iter().map(|p| p.y.unwrap()).collect());
    let find = |v: &[f64], x: f64| -> usize {
        let mut b = 0;
        for (i, &u) in v.iter().enumerate() {
            if (u - x).abs() < (v[b] - x).abs() {
                b = i;
            }
        }
        b
    };
    let nm = pts.iter().all(|p| p.wl.is_some());
    let (nx, ny) = (xs.len(), ys.len());
    let mut maps: Vec<Vec<Vec<Value>>> = vec![vec![vec![Value::Null; nx]; ny]; 6];
    let names = ["retardance", "fast_axis_deg", "slow_axis_deg", "diattenuation", "depolarization_index", "negativity"];
    let (mut r1, mut r2, mut gs, mut wx, mut wy) = (vec![], vec![], vec![], vec![], vec![]);
    let mut nphys = 0;
    let (cx, cy) = (0.5 * (xs[0] + xs[nx - 1]), 0.5 * (ys[0] + ys[ny - 1]));
    let rad = pts.iter().map(|p| ((p.x.unwrap() - cx).powi(2) + (p.y.unwrap() - cy).powi(2)).sqrt()).fold(0.0f64, f64::max).max(1e-300);
    for p in &pts {
        let a = analyse(p, tol);
        let (i, j) = (find(&ys, p.y.unwrap()), find(&xs, p.x.unwrap()));
        let g = if nm { a["linear_retardance_nm"].as_f64() } else { a["linear_retardance_deg"].as_f64() };
        maps[0][i][j] = json!(g);
        maps[1][i][j] = a["fast_axis_deg"].clone();
        maps[2][i][j] = a["slow_axis_deg"].clone();
        maps[3][i][j] = a["diattenuation"].clone();
        maps[4][i][j] = a["depolarization_index"].clone();
        maps[5][i][j] = a["negativity"].clone();
        if a["physical"].as_bool() == Some(true) {
            nphys += 1;
        }
        if let Some(g) = g {
            let psi = a["fast_axis_deg"].as_f64().unwrap_or(0.0) * D2R;
            r1.push(g * (2.0 * psi).cos());
            r2.push(g * (2.0 * psi).sin());
            gs.push(g);
            wx.push((p.x.unwrap() - cx) / rad);
            wy.push((p.y.unwrap() - cy) / rad);
        }
    }
    let n = gs.len() as f64;
    let mean = gs.iter().sum::<f64>() / n.max(1.0);
    let rms = (gs.iter().map(|g| g * g).sum::<f64>() / n.max(1.0)).sqrt();
    let (mn, mx) = (gs.iter().cloned().fold(f64::INFINITY, f64::min), gs.iter().cloned().fold(f64::NEG_INFINITY, f64::max));
    let (s1, s2) = (r1.iter().sum::<f64>(), r2.iter().sum::<f64>());
    let mean_fast = 0.5 * s2.atan2(s1) / D2R;
    let terms = (req["terms"].as_u64().unwrap_or(15) as usize).clamp(1, 37);
    let mut fit = Value::Null;
    if gs.len() >= terms {
        let basis = crate::zernike::basis("fringe", terms)?;
        let a: Vec<Vec<f64>> = (0..gs.len()).map(|k| basis.iter().map(|t| crate::zernike::eval(t, wx[k], wy[k])).collect()).collect();
        let c = crate::zernike::lsq(&a, &[r1.clone(), r2.clone()])?;
        let resid = |y: &[f64], cc: &[f64]| -> f64 {
            let mut s = 0.0;
            for k in 0..y.len() {
                let v: f64 = (0..cc.len()).map(|i| a[k][i] * cc[i]).sum();
                s += (y[k] - v).powi(2);
            }
            (s / y.len() as f64).sqrt()
        };
        fit = json!({"basis": "fringe", "centre": [cx, cy], "radius": rad,
            "terms": basis.iter().enumerate().map(|(i, t)| json!({"j": i + 1, "name": crate::zernike::term_name(t), "c_cos": c[0][i], "c_sin": c[1][i], "magnitude": c[0][i].hypot(c[1][i])})).collect::<Vec<_>>(),
            "residual_rms": [resid(&r1, &c[0]), resid(&r2, &c[1])]});
    }
    let mut out = json!({"mode": "map", "x": xs, "y": ys, "unit": if nm { "nm" } else { "deg" }, "n_points": pts.len(), "physical": nphys,
        "retardance_stats": {"mean": mean, "rms": rms, "min": mn, "max": mx, "pv": mx - mn, "mean_fast_axis_deg": if s1.hypot(s2) > 1e-9 * gs.iter().map(|g| g.abs()).sum::<f64>() { json!(crate::polsynth::wrap(mean_fast, 180.0)) } else { Value::Null }},
        "fit": fit, "import": info});
    for (k, nme) in names.iter().enumerate() {
        out["maps"][*nme] = json!(maps[k]);
    }
    if req["points"].is_array() && req["include_points"].as_bool() == Some(true) || req["include_points"].as_bool() == Some(true) {
        out["points"] = json!(pts.iter().map(|p| point_json(p, tol)).collect::<Vec<_>>());
    }
    Ok(out)
}

// ───────── fitting a whole design (fit_design, simulate_design) ─────────

fn path_get<'a>(v: &'a Value, path: &str) -> Result<&'a Value, String> {
    let mut cur = v;
    for k in path.split('/').filter(|k| !k.is_empty()) {
        cur = match cur {
            Value::Object(m) => m.get(k).ok_or_else(|| format!("the design has no \"{k}\" in {path}"))?,
            Value::Array(a) => a.get(k.parse::<usize>().map_err(|_| format!("\"{k}\" in {path} is not an index"))?).ok_or_else(|| format!("index {k} in {path} is out of range"))?,
            _ => return Err(format!("{path} goes past a number")),
        };
    }
    Ok(cur)
}
fn path_set(v: &mut Value, path: &str, x: f64) -> Result<(), String> {
    let keys: Vec<&str> = path.split('/').filter(|k| !k.is_empty()).collect();
    let mut cur = v;
    for (i, k) in keys.iter().enumerate() {
        let last = i + 1 == keys.len();
        cur = match cur {
            Value::Object(m) => {
                if last {
                    m.insert(k.to_string(), json!(x));
                    return Ok(());
                }
                m.get_mut(*k).ok_or_else(|| format!("the design has no \"{k}\" in {path}"))?
            }
            Value::Array(a) => {
                let j = k.parse::<usize>().map_err(|_| format!("\"{k}\" in {path} is not an index"))?;
                if last {
                    *a.get_mut(j).ok_or_else(|| format!("index {k} in {path} is out of range"))? = json!(x);
                    return Ok(());
                }
                a.get_mut(j).ok_or_else(|| format!("index {k} in {path} is out of range"))?
            }
            _ => return Err(format!("{path} goes past a number")),
        };
    }
    Err("an empty path".into())
}

/// Normalized chief-ray Mueller matrix of the design at a field (deg) and wavelength (µm).
fn design_mueller(base: &Value, fx: f64, fy: f64, wl: f64) -> Result<M4, String> {
    let mut jr = base.clone();
    jr["cmd"] = json!("jones_pupil");
    jr["n"] = json!(3);
    jr["wl"] = json!(wl);
    jr["wavelengths"] = json!([wl]);
    jr["source"]["fields"] = json!([[fx, fy]]);
    if let Some(o) = jr.as_object_mut() {
        o.remove("parallel");
    }
    let jp = super::handle_req(&jr)?;
    let pts = jp["points"].as_array().ok_or("jones_pupil returned no points")?;
    let p = pts.iter().find(|p| p["px"].as_f64().is_some_and(|v| v.abs() < 1e-12) && p["py"].as_f64().is_some_and(|v| v.abs() < 1e-12)).ok_or("no chief ray")?;
    let j = &p["jones"];
    if j.is_null() {
        return Err(format!("the chief ray at field ({fx}°, {fy}°) does not reach the image"));
    }
    let g = |i: usize, k: usize| C::new(j[i][k][0].as_f64().unwrap_or(0.0), j[i][k][1].as_f64().unwrap_or(0.0));
    let mu = jones_to_mueller(&CM2::new(g(0, 0), g(0, 1), g(1, 0), g(1, 1)));
    let m00 = mu[(0, 0)];
    if !(m00 > 0.0) {
        return Err("no light reaches the image along the chief ray".into());
    }
    Ok(std::array::from_fn(|i| std::array::from_fn(|k| mu[(i, k)] / m00)))
}

struct DVar {
    path: String,
    label: String,
    start: f64,
}

fn design_setup(req: &Value) -> Result<(Value, Vec<DVar>), String> {
    let p = &req["prescription"];
    if !p.is_object() {
        return Err("fit_design needs the design (prescription) and its source".into());
    }
    if req["source"]["kind"].as_str().unwrap_or("collimated") != "collimated" {
        return Err("the points map to field angles: use a collimated source".into());
    }
    let mut vars = vec![];
    if let Some(a) = req["variables"].as_array() {
        for v in a {
            let path = v["path"].as_str().ok_or("each variable has a path into the prescription, e.g. rows/2/coating/items/0/Layer/thickness/Nm")?.to_string();
            let cur = path_get(p, &path)?.as_f64().ok_or_else(|| format!("{path} is not a number in the design"))?;
            vars.push(DVar { label: v["label"].as_str().unwrap_or(&path).to_string(), start: v["start"].as_f64().unwrap_or(cur), path });
        }
    }
    let mut base = req.clone();
    if let Some(o) = base.as_object_mut() {
        for k in ["text", "points", "variables", "mode", "model", "start", "elements"] {
            o.remove(k);
        }
    }
    Ok((base, vars))
}

fn field_of(p: &Point) -> (f64, f64) {
    let a = p.plane * D2R;
    (p.aoi * a.cos(), p.aoi * a.sin())
}

fn design_model(base: &Value, vars: &[DVar], x: &[f64], p: &Point, wl0: f64) -> Result<M4, String> {
    let mut b = base.clone();
    for (v, &val) in vars.iter().zip(x) {
        path_set(&mut b["prescription"], &v.path, val)?;
    }
    let (fx, fy) = field_of(p);
    design_mueller(&b, fx, fy, p.wl.map_or(wl0, |w| w / 1000.0))
}

fn run_simulate_design(req: &Value) -> Result<Value, String> {
    let (base, vars) = design_setup(req)?;
    let x: Vec<f64> = vars.iter().map(|v| v.start).collect();
    let wl0 = req["wl"].as_f64().unwrap_or(0.55);
    let mut pts = points_of_json(&req["points"].as_array().map(|a| json!(a.iter().map(|q| { let mut q = q.clone(); if q.is_object() && q["mueller"].is_null() { q["mueller"] = json!([[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]); } q }).collect::<Vec<_>>())).unwrap_or(Value::Null))?;
    let noise = req["noise"].as_f64().unwrap_or(0.0);
    let mut rng = crate::tolerance::Rng(req["seed"].as_u64().unwrap_or(1) as u32);
    for p in pts.iter_mut() {
        let mut m = design_model(&base, &vars, &x, p, wl0)?;
        if noise > 0.0 {
            for i in 0..4 {
                for j in 0..4 {
                    if i + j > 0 {
                        let u1 = 1.0 - rng.next();
                        let u2 = rng.next();
                        m[i][j] += noise * (-2.0 * u1.ln()).sqrt() * (2.0 * std::f64::consts::PI * u2).cos();
                    }
                }
            }
        }
        p.m = m;
    }
    Ok(json!({"mode": "simulate_design", "points": pts.iter().map(|p| point_json(p, 0.005)).collect::<Vec<_>>()}))
}

fn run_fit_design(req: &Value) -> Result<Value, String> {
    let (pts, info) = load(req)?;
    let tol = req["physical_tol"].as_f64().unwrap_or(0.005);
    let (base, vars) = design_setup(req)?;
    if vars.is_empty() {
        return Err("give at least one variable to fit (a path into the prescription)".into());
    }
    let els = elem_list(req)?;
    let wl0 = req["wl"].as_f64().unwrap_or(0.55);
    let nres = pts.len() * els.len();
    let err = std::cell::RefCell::new(None::<String>);
    let res = |x: &[f64]| -> Vec<f64> {
        let mut r = Vec::with_capacity(nres);
        for p in &pts {
            match design_model(&base, &vars, x, p, wl0) {
                Ok(m) => {
                    for &(i, j) in &els {
                        r.push(m[i][j] - p.m[i][j]);
                    }
                }
                Err(e) => {
                    *err.borrow_mut() = Some(e);
                    r.extend(std::iter::repeat_n(1e3, els.len()));
                }
            }
        }
        r
    };
    let x0: Vec<f64> = vars.iter().map(|v| v.start).collect();
    let r0 = res(&x0);
    if let Some(e) = err.borrow().clone() {
        return Err(e);
    }
    let cost0 = sumsq(&r0);
    let (x, cost) = lm_fit(&res, x0.clone(), 100);
    let np = vars.len();
    let mut sig = vec![f64::NAN; np];
    if nres > np {
        let jac = jac_rel(&res, &x, nres);
        let mut a = vec![vec![0.0; np]; np];
        for i in 0..np {
            for j in 0..np {
                a[i][j] = (0..nres).map(|q| jac[q][i] * jac[q][j]).sum();
            }
        }
        if let Some(inv) = inv_sym(&a) {
            let s2 = cost / (nres - np) as f64;
            for i in 0..np {
                sig[i] = (s2 * inv[i][i]).max(0.0).sqrt();
            }
        }
    }
    let r = res(&x);
    let mut out_pts = vec![];
    for (k, p) in pts.iter().enumerate() {
        let mm = design_model(&base, &vars, &x, p, wl0)?;
        let mut o = point_json(p, tol);
        let s: f64 = (0..els.len()).map(|q| r[k * els.len() + q].powi(2)).sum();
        o["model"] = json!({"mueller": m4v(&mm), "analysis": summary(&mm, p.wl)});
        o["residual_rms"] = json!((s / els.len() as f64).sqrt());
        out_pts.push(o);
    }
    let mut fitted = req["prescription"].clone();
    for (v, &val) in vars.iter().zip(&x) {
        path_set(&mut fitted, &v.path, val)?;
    }
    Ok(json!({"mode": "fit_design", "parameters": vars.iter().enumerate().map(|(i, v)| json!({"path": v.path, "label": v.label, "start": v.start, "value": x[i], "sigma": if sig[i].is_finite() { json!(sig[i]) } else { Value::Null }})).collect::<Vec<_>>(),
        "rms_residual": (cost / nres as f64).sqrt(), "rms_residual_start": (cost0 / nres as f64).sqrt(), "n_points": pts.len(), "n_residuals": nres,
        "elements_fitted": if els.len() == 9 { "retarder" } else { "all" }, "varying": varying(&pts), "points": out_pts, "prescription": fitted, "import": info}))
}

pub fn run(req: &Value) -> Result<Value, String> {
    match req["mode"].as_str().unwrap_or(if !req["model"].is_null() { "fit" } else { "parse" }) {
        "parse" | "analyze" | "analyse" => run_parse(req),
        "fit" => run_fit(req),
        "simulate" => run_simulate(req),
        "map" => run_map(req),
        "fit_design" => run_fit_design(req),
        "simulate_design" => run_simulate_design(req),
        m => Err(format!("unknown mueller_data mode \"{m}\" (parse, fit, simulate, map, fit_design, simulate_design)")),
    }
}

fn call(r: Value) -> Value {
    serde_json::from_str(&crate::call(&r.to_string())).unwrap_or(Value::Null)
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Measured Mueller data";
    // MEA-1: the film model at normal incidence is a linear retarder R0/λ with the slow axis where given
    let mut worst = 0.0f64;
    let mut dia = 0.0f64;
    for &(r0, slow, wl) in &[(137.5, 20.0, 550.0), (60.0, 100.0, 633.0), (275.0, 135.0, 450.0)] {
        let m = film_mueller(r0, 120.0, slow, 1.55, 40.0, wl, 0.0, 0.0, 0.0);
        let lc = lu_chipman(&m).unwrap();
        let want = wrap(r0 / wl * 360.0, 360.0);
        let want = if want > 180.0 { 360.0 - want } else { want };
        let fast = if r0 / wl * 360.0 % 360.0 > 180.0 { slow } else { slow + 90.0 };
        worst = worst.max((lc.lin_ret / D2R - want).abs()).max((wrap(lc.lin_axis / D2R - fast + 90.0, 180.0) - 90.0).abs());
        dia = dia.max(lc.d);
    }
    let _ = El { kind: 0, ret: 0.0, axis: 0.0 };
    rep.add("MEA-1", g, "Film model at normal incidence (R₀ = 137.5, 60, 275 nm; slow axis 20°, 100°, 135°; any R_th)", "A linear retarder of retardance 360°·R₀/λ, fast axis 90° from the slow axis (the faces' Fresnel transmission differs slightly between the axes: small diattenuation)", "max deviation (deg)", 0.0, worst, 1e-7, &format!("diattenuation {dia:.1e}"));
    // MEA-7: an isotropic film at 60°: the diattenuation of two uncoated faces, single pass
    let n = 1.52;
    let th = 60.0 * D2R;
    let (ci, ct2) = (th.cos(), (1.0 - (th.sin() / n).powi(2)).sqrt());
    let (ts1, tp1) = (2.0 * ci / (ci + n * ct2), 2.0 * ci / (n * ci + ct2));
    let (ts2, tp2) = (2.0 * n * ct2 / (n * ct2 + ci), 2.0 * n * ct2 / (ct2 + n * ci));
    let (ts, tp) = (ts1 * ts2, tp1 * tp2);
    let want = (tp * tp - ts * ts) / (tp * tp + ts * ts);
    let m = film_mueller(0.0, 0.0, 0.0, n, 50.0, 550.0, 60.0, 0.0, 0.0);
    let lc = lu_chipman(&m).unwrap();
    rep.add("MEA-7", g, "Isotropic film (n = 1.52, R₀ = R_th = 0) at 60° incidence in the plane at 0°", "Diattenuation of the two faces, single pass, from Fresnel's amplitude coefficients: (T_p² − T_s²)/(T_p² + T_s²), T = t_in·t_out; no retardance", "diattenuation", want, lc.d + lc.ret.abs() / D2R, 1e-9, &format!("retardance {:.1e}°", lc.ret / D2R));
    // MEA-2: a uniaxial C-plate (R0 = 0) tilted by θ: retardance from the exact extraordinary index
    let (no, ne, d) = (1.5, 1.49, 20.0); // negative C-plate, optic axis along the normal
    let nbar = (2.0 * no + ne) / 3.0;
    let rth = (no - ne) * d * 1000.0;
    let mut worst = 0.0f64;
    for &th in &[10.0f64, 25.0, 40.0, 55.0] {
        let s = (th * D2R).sin();
        let qo = (no * no - s * s).sqrt();
        let qe = no / ne * (ne * ne - s * s).sqrt(); // o and e waves, optic axis ∥ z
        let exact = (qo - qe) * d * 1000.0 / 550.0 * 360.0; // degrees, o is slow here
        let m = film_mueller(0.0, rth, 0.0, nbar, d, 550.0, th, 30.0, 0.0);
        let lc = lu_chipman(&m).unwrap();
        worst = worst.max((lc.lin_ret / D2R - exact.abs()).abs());
    }
    rep.add("MEA-2", g, "Negative C-plate (n_o = 1.50, n_e = 1.49 along the normal, 20 µm, R₀ = 0, R_th = 200 nm) tilted 10°–55° in the plane at 30°: linear retardance of the film model", "Exact o/e phase difference 2πd(√(n_o² − sin²θ) − (n_o/n_e)√(n_e² − sin²θ))/λ", "max deviation (deg)", 0.0, worst, 1e-7, "");
    // MEA-3: import of an AxoScan-style CSV with metadata, a negative tilt and a tilt axis
    let txt = "Title: film\r\nTilt axis (deg): 0\r\nWavelength (nm),Tilt (deg),M11,M12,M13,M14,M21,M22,M23,M24,M31,M32,M33,M34,M41,M42,M43,M44,Retardance (nm)\r\n550,-20,1,0,0,0,0,1,0,0,0,0,0.5,0.866025,0,0,-0.866025,0.5,10\r\n550,20,2,0,0,0,0,2,0,0,0,0,1,1.73205,0,0,-1.73205,1,11\r\n";
    let o = call(json!({"cmd": "mueller_data", "mode": "parse", "text": txt}));
    let p = &o["points"];
    let ok = o["n_points"].as_u64() == Some(2)
        && p[0]["aoi_deg"].as_f64() == Some(20.0) && p[0]["plane_deg"].as_f64() == Some(270.0)
        && p[1]["plane_deg"].as_f64() == Some(90.0) && p[1]["m00"].as_f64() == Some(2.0)
        && (p[1]["mueller"][2][3].as_f64().unwrap_or(0.0) - 0.866025).abs() < 1e-12
        && p[0]["reported"]["Retardance (nm)"].as_f64() == Some(10.0);
    let lin = p[0]["analysis"]["linear_retardance_deg"].as_f64().unwrap_or(f64::NAN);
    rep.add("MEA-3", g, "Import a CSV in the AxoScan layout (title and tilt-axis metadata, CRLF, a negative tilt, an unnormalized row, an extra reported column)", "Two points: tilt −20° becomes 20° in the opposite plane; M normalized by M11 (kept as m00); the extra column kept; Lu–Chipman retardance 60°", "retardance (deg)", 60.0, if ok { lin } else { f64::NAN }, 1e-4, &format!("{} points, layout {}", o["n_points"], o["import"]["layout"]));
    // MEA-4: fit R0, Rth and the slow axis to a simulated noisy tilt scan
    let mut pts = vec![];
    for k in 0..13 {
        let t = -60.0 + 10.0 * k as f64;
        for plane in [0.0, 90.0] {
            pts.push(json!({"wavelength_nm": 550, "aoi_deg": t, "plane_deg": plane}));
        }
    }
    let truth = [140.0, 70.0, 15.0];
    let sim = call(json!({"cmd": "mueller_data", "mode": "simulate", "model": {"type": "film", "mean_index": 1.52, "thickness_um": 60}, "parameters": truth, "points": pts, "noise": 0.002, "seed": 9}));
    let meas: Vec<Value> = sim["points"].as_array().map(|a| a.iter().map(|p| json!({"mueller": p["mueller"], "wavelength_nm": p["wavelength_nm"], "aoi_deg": p["aoi_deg"], "plane_deg": p["plane_deg"]})).collect()).unwrap_or_default();
    let fit = call(json!({"cmd": "mueller_data", "mode": "fit", "model": {"type": "film", "mean_index": 1.52, "thickness_um": 60}, "points": meas}));
    let gv = |i: usize, k: &str| fit["parameters"][i][k].as_f64().unwrap_or(f64::NAN);
    let z = (0..3).map(|i| ((gv(i, "value") - truth[i]) / gv(i, "sigma")).abs()).fold(0.0f64, f64::max);
    rep.add("MEA-4", g, "Fit a biaxial film (R₀ = 140 nm, R_th = 70 nm, slow axis 15°) to a simulated tilt scan (−60°…60° in two planes, 550 nm, noise σ = 0.002 on every element)", "Every parameter recovered within 4σ of its reported uncertainty; residual RMS ≈ the noise", "max |fit − truth| / σ", 0.0, z, 4.0,
        &format!("R₀ {:.2} ± {:.2} nm, R_th {:.2} ± {:.2} nm, slow {:.3} ± {:.3}°, RMS residual {:.5}", gv(0, "value"), gv(0, "sigma"), gv(1, "value"), gv(1, "sigma"), gv(2, "value"), gv(2, "sigma"), fit["rms_residual"].as_f64().unwrap_or(f64::NAN)));
    // MEA-5: Cloude check flags a non-physical matrix and returns a physical neighbor
    let bad = json!([[1, 0, 0, 0], [0, 1.04, 0, 0], [0, 0, 1.04, 0], [0, 0, 0, 1.04]]);
    let o = call(json!({"cmd": "mueller_data", "points": [{"mueller": bad}, {"mueller": [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1], [0, 0, -1, 0]]}]}));
    let a = &o["points"][0]["analysis"];
    let neg = a["negativity"].as_f64().unwrap_or(f64::NAN);
    let ok = a["physical"].as_bool() == Some(false) && o["points"][1]["analysis"]["physical"].as_bool() == Some(true) && a["filtered"].is_array();
    rep.add("MEA-5", g, "Coherency check of a measured identity with gain error (diag(1, 1.04, 1.04, 1.04)) and of an exact quarter-wave plate", "The first is not physical: coherency eigenvalues (1 + 3·1.04)/4 and three of (1 − 1.04)/4 = −0.01; the second is", "negativity", 0.01, if ok { neg } else { f64::NAN }, 1e-9, "");
    // MEA-6: sequence model: a zero-order quarter-wave plate's fast axis and design wavelength from a spectral scan
    let pts: Vec<Value> = (0..11).map(|k| json!({"wavelength_nm": 450.0 + 25.0 * k as f64})).collect();
    let model = json!({"type": "sequence", "sequence": [{"type": "linear", "retardance_deg": "free", "axis_deg": "free"}], "wl_nm": 550});
    let sim = call(json!({"cmd": "mueller_data", "mode": "simulate", "model": model, "parameters": [97.0, 33.0], "points": pts, "noise": 0.001, "seed": 4}));
    let meas: Vec<Value> = sim["points"].as_array().map(|a| a.iter().map(|p| json!({"mueller": p["mueller"], "wavelength_nm": p["wavelength_nm"]})).collect()).unwrap_or_default();
    let fit = call(json!({"cmd": "mueller_data", "mode": "fit", "model": model, "points": meas}));
    let (r, ax) = (fit["parameters"][0]["value"].as_f64().unwrap_or(f64::NAN), fit["parameters"][1]["value"].as_f64().unwrap_or(f64::NAN));
    rep.add("MEA-6", g, "Zero-order plate, retardance 97° at 550 nm, fast axis 33°, measured 450–700 nm with noise 0.001: sequence model with free retardance and axis", "Retardance and axis recovered (zero-order dispersion λ₀/λ)", "max error (deg)", 0.0, (r - 97.0).abs().max((ax - 33.0).abs()), 0.2, &format!("{r:.3}° at 550 nm, axis {ax:.3}°"));
    // MEA-8: a stress map with retardance Γ = a r² and radial fast axis: only the Zernike terms of (a r² cos 2θ, a r² sin 2θ) appear
    let mut pts = vec![];
    for i in 0..15 {
        for j in 0..15 {
            let (x, y) = (-7.0 + i as f64, -7.0 + j as f64);
            let r2 = (x * x + y * y) / 49.0;
            if r2 > 1.0 {
                continue;
            }
            let gamma = 40.0 * r2; // degrees
            let th = y.atan2(x) / D2R;
            let els = [El { kind: 0, ret: gamma, axis: th }];
            let m = r3_to_m4(&seq_rot(&els, 1.0, 0.0));
            pts.push(json!({"mueller": m4v(&m), "x": x, "y": y}));
        }
    }
    let o = call(json!({"cmd": "mueller_data", "mode": "map", "points": pts, "terms": 15}));
    // Γ cos2θ · r² ... = a(x² − y²)/R² → Fringe Z5 (astig 0°, ρ² cos 2θ) with c = a; Γ sin2θ = 2axy/R² → Z6 with c = a
    let t = &o["fit"]["terms"];
    let c5 = t[4]["c_cos"].as_f64().unwrap_or(f64::NAN);
    let c6 = t[5]["c_sin"].as_f64().unwrap_or(f64::NAN);
    let others: f64 = (0..15).filter(|&k| k != 4 && k != 5).map(|k| t[k]["magnitude"].as_f64().unwrap_or(1.0)).fold(0.0, f64::max).max(t[4]["c_sin"].as_f64().unwrap_or(1.0).abs()).max(t[5]["c_cos"].as_f64().unwrap_or(1.0).abs());
    let rr = o["fit"]["radius"].as_f64().unwrap_or(f64::NAN);
    let a = 40.0 * rr * rr / 49.0;
    rep.add("MEA-8", g, "Simulated Mueller image of a disc under radial stress: linear retardance 40°·r²/R², fast axis radial, 15 × 15 pixels", "The retardance vector field is a pure astigmatism pair: Fringe Z5 (cos part) = Z6 (sin part) = Γ at the fit radius, every other term zero", "max |c − expected| + other terms (deg)", 0.0, (c5 - a).abs() + (c6 - a).abs() + others, 1e-9, &format!("Z5 {c5:.4}°, Z6 {c6:.4}° (expected {a:.4}° at radius {rr:.3})"));
    // MEA-9: fit an overcoat thickness on a silver fold mirror to simulated measurements across the field
    let row = |r: Value, t: f64, mat: Value, sd: Value| json!({"name": "", "radius": r, "conic": 0, "asphere": [], "thickness": t, "material": mat, "semi_diameter": sd, "mirror": false});
    let mut mirror = row(Value::Null, -25.0, json!({"Constant": {"n": 1.5, "k": 0}}), json!(18));
    mirror["mirror"] = json!(true);
    mirror["tilt"] = json!([45, 0, 0]);
    mirror["follow"] = json!("Fold");
    mirror["coating"] = json!({"name": "protected silver", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 1.46, "k": 0}}}, "thickness": {"Nm": 93.0}, "label": "overcoat"}}, {"Layer": {"medium": {"Iso": {"Constant": {"n": 0.13, "k": 3.3}}}, "thickness": {"Nm": 200}, "label": ""}}]});
    let p = json!({"name": "fold", "ambient": {"Constant": {"n": 1, "k": 0}}, "rows": [row(Value::Null, 30.0, json!({"Constant": {"n": 1, "k": 0}}), json!(12)), mirror, row(Value::Null, 0.0, json!({"Constant": {"n": 1, "k": 0}}), Value::Null)]});
    let fields: Vec<Value> = (0..9).map(|k| json!({"aoi_deg": -8.0 + 2.0 * k as f64, "plane_deg": 90, "wavelength_nm": 633})).collect();
    let path = "rows/1/coating/items/0/Layer/thickness/Nm";
    let sim = call(json!({"cmd": "mueller_data", "mode": "simulate_design", "prescription": p, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 3}, "wl": 0.633, "points": fields, "variables": [{"path": path}], "noise": 0.0005, "seed": 6}));
    let meas: Vec<Value> = sim["points"].as_array().cloned().unwrap_or_default().iter().map(|q| json!({"mueller": q["mueller"], "aoi_deg": q["aoi_deg"], "plane_deg": q["plane_deg"], "wavelength_nm": q["wavelength_nm"]})).collect();
    let fit = call(json!({"cmd": "mueller_data", "mode": "fit_design", "prescription": p, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 3}, "wl": 0.633, "points": meas, "variables": [{"path": path, "start": 120.0, "label": "overcoat (nm)"}]}));
    let (v, sg) = (fit["parameters"][0]["value"].as_f64().unwrap_or(f64::NAN), fit["parameters"][0]["sigma"].as_f64().unwrap_or(f64::NAN));
    rep.add("MEA-9", g, "A 45° fold mirror, protected silver with a 93 nm SiO₂-like overcoat, measured at nine field angles (−8°…8°, 633 nm, noise 0.0005): fit the overcoat thickness of the whole design from 120 nm", "Recovered within 4σ (the design's chief-ray Mueller matrices through jones_pupil)", "|fit − truth|/σ", 0.0, ((v - 93.0) / sg).abs(), 4.0,
        &format!("{v:.3} ± {sg:.3} nm, residual RMS {:.5} (from {:.4})", fit["rms_residual"].as_f64().unwrap_or(f64::NAN), fit["rms_residual_start"].as_f64().unwrap_or(f64::NAN)));
}
