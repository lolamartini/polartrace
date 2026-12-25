//! `import_zmx`: read a Zemax OpticStudio sequential lens file (.zmx, text)
//! into a prescription, source and wavelengths.
//!
//! Supported: lens units (MM, CM, IN, METER), the entrance-pupil diameter
//! (`ENPD`; the source is aimed at the stop, whose semi-diameter is taken from
//! the file), wavelengths (`WAVM`, or `WAVL` with `PWAV`), fields (`FTYP` 0 =
//! angle or 1 = object height, `XFLN`/`YFLN`), and surfaces of type `STANDARD`,
//! `EVENASPH` (r⁴… terms; an r² term is reported and ignored) and `COORDBRK`
//! (decenter x/y, tilt x/y/z — a coordinate break, imported as a dummy surface
//! whose frame later surfaces follow). Per surface: `CURV`, `DISZ`, `CONI`,
//! `PARM`, `DIAM` (semi-diameter), `STOP`, `COMM` (name) and `GLAS`. Glasses
//! given in the request's `glasses` (`[{name, material}]`, e.g. a catalog read
//! with `parse_agf`) are used first, then the built-in catalog by name, then the supplier glasses of
//! the embedded refractiveindex.info database (closest n_d when several suppliers share a name); any other glass becomes a
//! two-term Cauchy model fitted to the n_d and V_d stored on the `GLAS` line
//! (`n = A + B/λ²` through n_d at 587.6 nm with n_F − n_C = (n_d − 1)/V_d).
//! `MIRROR` surfaces become mirrors on an aluminum substrate. `COAT` names
//! are looked up in the request's `coatings` (`[{name, coating}]`); `AR` is
//! Zemax's built-in quarter wave of MgF₂ at 550 nm; other names are reported
//! and left uncoated. A file with several configurations (`MNUM`) gives its
//! base configuration, with a warning. Other surface types are imported as
//! standard surfaces with a warning; check the layout after importing.
//!
//! `export_zmx` writes a prescription back as a .zmx file in the same subset
//! (see [`run_export`]).
use super::*;

const CATALOG: [&str; 12] = ["AIR", "N-BK7", "N-SF11", "N-SK16", "N-F2", "SIO2", "MGF2", "AL2O3", "CALCITE-O", "CALCITE-E", "QUARTZ-O", "QUARTZ-E"];

struct Surf {
    kind: String,
    curv: f64,
    disz: f64,
    coni: f64,
    parm: [f64; 9],
    diam: Option<f64>,
    stop: bool,
    comm: String,
    glas: Option<(String, f64, f64)>,
    xdat: Vec<f64>,
    coat: Option<String>,
    /// `SQAP` (rectangular) or `ELAP` (elliptical) half-widths, with `true` for elliptical
    ap: Option<(f64, f64, bool)>,
}

/// Zemax's built-in `AR`: a quarter wave of MgF₂ at 550 nm.
fn coat_ar() -> Value {
    json!({"name": "AR (λ/4 MgF₂ at 550 nm)", "items": [{"Layer": {"medium": {"Iso": {"Catalog": {"name": "MgF2"}}}, "thickness": {"Qwot": {"at_um": 0.55}}, "label": ""}}]})
}

fn num(s: &str) -> f64 {
    s.trim().parse::<f64>().unwrap_or(f64::NAN)
}

fn glass(name: &str, nd: f64, vd: f64, lib: &[(String, Material)], warn: &mut Vec<String>) -> Material {
    let up = name.to_uppercase();
    // glasses supplied with the request (a loaded Zemax catalog) come first
    if let Some((_, m)) = lib.iter().find(|(n, _)| n.to_uppercase() == up) {
        return m.clone();
    }
    let alias = match up.as_str() {
        "F_SILICA" | "SILICA" | "FUSED_SILICA" | "SILICA_SPECIAL" => "SIO2",
        "MGF2" => "MGF2",
        "SAPPHIRE" => "AL2O3",
        x => x,
    };
    if CATALOG.contains(&alias) {
        return Material::named(alias);
    }
    if let Some((page, book)) = pt_core::riidb::find_glass(name, nd) {
        warn.push(format!("glass {name}: from the refractiveindex.info database ({book}, {page})"));
        return Material::rii_db(&page);
    }
    if nd > 1.0 && vd > 0.0 {
        let (ld, lf, lc) = (0.5875618f64, 0.4861327f64, 0.6562725f64);
        let b = (nd - 1.0) / vd / (1.0 / (lf * lf) - 1.0 / (lc * lc));
        warn.push(format!("glass {name}: not in the built-in catalog, modeled from n_d = {nd} and V_d = {vd}"));
        return Material::Cauchy { a: nd - b / (ld * ld), b, c: 0.0 };
    }
    if nd > 1.0 && vd == 0.0 {
        warn.push(format!("glass {name}: not in the built-in catalog and V_d = 0: a constant index n = {nd}"));
        return Material::constant(nd);
    }
    warn.push(format!("glass {name}: no catalog entry and no n_d/V_d on the GLAS line; using n = 1.5"));
    Material::constant(1.5)
}

/// Coatings defined in a Zemax coating file (`COATING.DAT` format): `MATE` blocks of
/// `λ n k` lines become tabulated materials (|k|, either sign accepted), `COAT` blocks of
/// `material thickness [absolute [loop]]` lines become layer stacks (thickness in waves of
/// optical thickness at `ref_wl` when not absolute, else µm). A layer material not defined
/// in the file is taken from the built-in catalog (MGF2, SIO2, AL2O3, …) when it is
/// there; other blocks (ideal and tabulated coatings, tapers) are not read.
fn parse_coating_file(text: &str, ref_wl: f64, warn: &mut Vec<String>) -> Vec<(String, Value)> {
    struct Mate {
        name: String,
        rows: Vec<(f64, f64, f64)>,
    }
    struct Coat {
        name: String,
        layers: Vec<(String, f64, bool)>,
    }
    let (mut mates, mut coats): (Vec<Mate>, Vec<Coat>) = (vec![], vec![]);
    #[derive(PartialEq)]
    enum St {
        None,
        Mate,
        Coat,
        Skip,
    }
    let mut st = St::None;
    let mut skipped: Vec<String> = vec![];
    for line in text.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('!') || l.starts_with('#') {
            continue;
        }
        let tok: Vec<&str> = l.split_whitespace().collect();
        let kw = tok[0].to_ascii_uppercase();
        match kw.as_str() {
            "MATE" => {
                mates.push(Mate { name: tok.get(1).unwrap_or(&"").to_string(), rows: vec![] });
                st = St::Mate;
            }
            "COAT" => {
                coats.push(Coat { name: tok.get(1).unwrap_or(&"").to_string(), layers: vec![] });
                st = St::Coat;
            }
            "IDEA" | "IDEAL" | "IDE2" | "IDEAL2" | "TAPR" | "TABL" | "TABLE" | "ENCO" => {
                if !skipped.contains(&kw) {
                    skipped.push(kw.clone());
                }
                st = St::Skip;
            }
            _ => match st {
                St::Mate => {
                    let v: Vec<f64> = tok.iter().filter_map(|t| t.parse::<f64>().ok()).collect();
                    if v.len() >= 2 && tok.len() == v.len() {
                        mates.last_mut().unwrap().rows.push((v[0], v[1], v.get(2).cloned().unwrap_or(0.0).abs()));
                    }
                }
                St::Coat => {
                    let t = tok.get(1).and_then(|x| x.parse::<f64>().ok());
                    match t {
                        Some(t) => {
                            let abs = tok.get(2).and_then(|x| x.parse::<f64>().ok()).unwrap_or(0.0) != 0.0;
                            if tok.get(3).and_then(|x| x.parse::<f64>().ok()).unwrap_or(0.0) != 0.0 {
                                warn.push(format!("coating file: coating {}: a layer loop is not read", coats.last().unwrap().name));
                            }
                            coats.last_mut().unwrap().layers.push((tok[0].to_string(), t, abs));
                        }
                        None => warn.push(format!("coating file: line \"{l}\" is not a layer (material thickness)")),
                    }
                }
                _ => {}
            },
        }
    }
    for k in &skipped {
        warn.push(format!("coating file: {k} blocks are not read"));
    }
    let mut out = vec![];
    'coat: for c in &coats {
        let mut items = vec![];
        for (m, t, abs) in &c.layers {
            let mat = match mates.iter().find(|x| x.name.eq_ignore_ascii_case(m)) {
                Some(x) if !x.rows.is_empty() => {
                    let mut r = x.rows.clone();
                    r.sort_by(|a, b| a.0.total_cmp(&b.0));
                    json!({"Rii": {"name": x.name, "data": [{"Table": {"wl": r.iter().map(|q| q.0).collect::<Vec<_>>(), "n": r.iter().map(|q| q.1).collect::<Vec<_>>(), "k": r.iter().map(|q| q.2).collect::<Vec<_>>()}}]}})
                }
                _ if Material::builtin(m).is_some() => json!({"Catalog": {"name": m}}),
                _ => {
                    warn.push(format!("coating file: coating {}: material {m} is not defined; the coating was left out", c.name));
                    continue 'coat;
                }
            };
            let th = if *abs { json!({"Nm": t * 1000.0}) } else { json!({"Waves": {"waves": t, "at_um": ref_wl}}) };
            items.push(json!({"Layer": {"medium": {"Iso": mat}, "thickness": th, "label": m}}));
        }
        out.push((c.name.clone(), json!({"name": c.name, "items": items})));
    }
    out
}

pub(crate) fn run(req: &Value) -> Result<Value, String> {
    let text = req.get("text").and_then(|v| v.as_str()).ok_or("import_zmx needs the file contents in 'text'")?;
    // optional glasses: [{name, material}] (e.g. from parse_agf)
    let mut lib: Vec<(String, Material)> = vec![];
    if let Some(a) = req.get("glasses").and_then(|v| v.as_array()) {
        for g in a {
            if let (Some(n), Some(m)) = (g.get("name").and_then(|v| v.as_str()), g.get("material")) {
                let m: Material = serde_json::from_value(m.clone()).map_err(|e| format!("bad glass {n}: {e}"))?;
                lib.push((n.to_string(), m));
            }
        }
    }
    let mut warn: Vec<String> = vec![];
    let mut name = String::new();
    let mut unit = 1.0;
    let mut enpd: Option<f64> = None;
    let mut wavm: Vec<(usize, f64, f64)> = vec![];
    let mut wavl: Vec<f64> = vec![];
    let mut pwav = 1usize;
    let (mut ftyp, mut nfld) = (0i64, 0usize);
    let (mut xfln, mut yfln): (Vec<f64>, Vec<f64>) = (vec![], vec![]);
    let (mut fwgn, mut nwav): (Vec<f64>, usize) = (vec![], 0);
    let mut vig: Vec<&str> = vec![];
    let mut surfs: Vec<Surf> = vec![];
    let mut mnum = 1usize;
    let new_surf = || Surf { kind: "STANDARD".into(), curv: 0.0, disz: 0.0, coni: 0.0, parm: [0.0; 9], diam: None, stop: false, comm: String::new(), glas: None, xdat: vec![], coat: None, ap: None };
    for raw in text.lines() {
        let line = raw.trim();
        let mut it = line.split_whitespace();
        let Some(key) = it.next() else { continue };
        let rest: Vec<&str> = it.collect();
        let arg = |i: usize| rest.get(i).map(|s| num(s)).unwrap_or(f64::NAN);
        let in_surf = !surfs.is_empty();
        match key {
            "NAME" => name = rest.join(" "),
            "UNIT" => {
                unit = match rest.first().map(|s| s.to_uppercase()).as_deref() {
                    Some("CM") => 10.0,
                    Some("IN") => 25.4,
                    Some("METER") | Some("M") => 1000.0,
                    _ => 1.0,
                }
            }
            "ENPD" => enpd = Some(arg(0)),
            "WAVM" => {
                if rest.len() >= 2 {
                    wavm.push((arg(0) as usize, arg(1), arg(2)));
                }
            }
            "WAVL" => wavl = rest.iter().map(|s| num(s)).filter(|x| *x > 0.0).collect(),
            "PWAV" => pwav = arg(0).max(1.0) as usize,
            "FTYP" => {
                ftyp = arg(0) as i64;
                if rest.len() >= 3 {
                    nfld = arg(2).max(0.0) as usize;
                }
                if rest.len() >= 4 {
                    nwav = arg(3).max(0.0) as usize;
                }
            }
            "XFLN" => xfln = rest.iter().map(|s| num(s)).collect(),
            "YFLN" => yfln = rest.iter().map(|s| num(s)).collect(),
            "FWGN" | "FWGT" => fwgn = rest.iter().map(|s| num(s)).collect(),
            "VDXN" | "VDYN" | "VCXN" | "VCYN" | "VANN" => {
                let n = if nfld > 0 { nfld } else { rest.len() };
                if rest.iter().take(n).any(|s| num(s).abs() > 0.0) {
                    vig.push(key);
                }
            }
            "SURF" => surfs.push(new_surf()),
            "MNUM" => mnum = arg(0).max(1.0) as usize,
            _ if in_surf => {
                let s = surfs.last_mut().unwrap();
                match key {
                    "TYPE" => s.kind = rest.first().map(|x| x.to_uppercase()).unwrap_or_default(),
                    "CURV" => s.curv = arg(0),
                    "DISZ" => s.disz = if rest.first().map(|x| x.to_uppercase().starts_with("INF")).unwrap_or(false) { f64::INFINITY } else { arg(0) },
                    "CONI" => s.coni = arg(0),
                    "PARM" => {
                        let i = arg(0) as usize;
                        if (0..=8).contains(&i) && rest.first().map(|x| !x.is_empty()).unwrap_or(false) {
                            s.parm[i] = arg(1);
                        }
                    }
                    "XDAT" => {
                        let i = arg(0) as usize;
                        if (1..=400).contains(&i) {
                            if s.xdat.len() <= i {
                                s.xdat.resize(i + 1, 0.0);
                            }
                            s.xdat[i] = arg(1);
                        }
                    }
                    "DIAM" => s.diam = Some(arg(0)),
                    "SQAP" | "ELAP" if rest.len() >= 2 => s.ap = Some((arg(0), arg(1), key == "ELAP")),
                    "STOP" => s.stop = true,
                    "COMM" => s.comm = rest.join(" "),
                    "GLAS" => s.glas = rest.first().map(|g| (g.to_string(), arg(3), arg(4))),
                    "COAT" => s.coat = rest.first().map(|c| c.to_string()),
                    _ => {}
                }
            }
            _ => {}
        }
    }
    if surfs.len() < 2 {
        return Err("no surfaces found: is this a Zemax sequential .zmx file (text)?".into());
    }
    let obj = surfs.remove(0);
    // a glass on the object surface: the medium around the lens
    let ambient = match &obj.glas {
        Some((g, nd, vd)) if !g.eq_ignore_ascii_case("MIRROR") => Some(glass(g, *nd, *vd, &lib, &mut warn)),
        _ => None,
    };
    let mut rows: Vec<Value> = vec![];
    let mut coat_at: Vec<(usize, usize, String)> = vec![];
    let mut gnames: Vec<Value> = vec![];
    let mut cur_name: Option<String> = None;
    let mut stop: Option<usize> = None;
    let mut medium = ambient.clone().unwrap_or(Material::constant(1.0));
    let nsurf = surfs.len();
    for (i, s) in surfs.iter().enumerate() {
        let last = i + 1 == nsurf;
        let mut row = json!({"name": if s.comm.is_empty() { format!("S{}", i + 1) } else { s.comm.clone() },
            "radius": Value::Null, "thickness": if last || !s.disz.is_finite() { 0.0 } else { s.disz * unit }, "material": medium.clone(), "semi_diameter": s.diam.filter(|d| *d > 0.0).map(|d| d * unit)});
        if s.kind == "COORDBRK" {
            row["decenter"] = json!([s.parm[1] * unit, s.parm[2] * unit]);
            row["tilt"] = json!([s.parm[3], s.parm[4], s.parm[5]]);
            row["follow"] = json!("Tilt");
            row["semi_diameter"] = Value::Null;
            if s.parm[6] != 0.0 {
                warn.push(format!("surface {}: coordinate break with order flag {}; imported as decenter then tilt", i + 1, s.parm[6]));
            }
            rows.push(row);
            gnames.push(json!(cur_name));
            continue;
        }
        let ff = matches!(s.kind.as_str(), "FZERNSAG" | "SZERNSAG" | "XPOLYNOM");
        if !ff && !matches!(s.kind.as_str(), "STANDARD" | "EVENASPH" | "BINARY_2" | "DGRATING") {
            warn.push(format!("surface {}: type {} is not supported; imported as a standard surface", i + 1, s.kind));
        }
        if s.curv != 0.0 && s.curv.is_finite() {
            row["radius"] = json!(unit / s.curv);
        }
        row["conic"] = json!(s.coni);
        if s.kind == "EVENASPH" || s.kind == "BINARY_2" {
            if s.parm[1] != 0.0 {
                warn.push(format!("surface {}: the r² aspheric term ({}) is not supported and was ignored", i + 1, s.parm[1]));
            }
            // PARM 2.. are r⁴, r⁶, … in lens units: a_k [1/unit^(k−1)] → mm
            let mut a: Vec<f64> = (2..=8).map(|k| s.parm[k] / unit.powi(2 * k as i32 - 1)).collect();
            while a.last() == Some(&0.0) {
                a.pop();
            }
            row["asphere"] = json!(a);
        }
        if s.kind == "BINARY_2" {
            let x = |k: usize| s.xdat.get(k).copied().unwrap_or(0.0);
            let nterm = (x(1).max(0.0) as usize).min(s.xdat.len().saturating_sub(3));
            let rn = x(2) * unit;
            let order = if s.parm[0] != 0.0 { s.parm[0].round() as i32 } else { 1 };
            if rn > 0.0 && nterm > 0 {
                let coeffs: Vec<f64> = (0..nterm).map(|t| x(3 + t)).collect();
                row["grating"] = json!({"model": "ideal", "period_um": 1.0, "order": order, "phase": {"kind": "radial", "coeffs": coeffs, "norm_radius": rn, "efficiency": "ideal"}});
            } else {
                warn.push(format!("surface {}: BINARY_2 without phase terms; imported as an even asphere", i + 1));
            }
        }
        if s.kind == "DGRATING" {
            let lpu = s.parm[1]; // lines per µm, whatever the lens unit
            if lpu != 0.0 && lpu.is_finite() {
                let order = s.parm[2].round() as i32;
                row["grating"] = json!({"model": "ideal", "period_um": 1.0 / lpu.abs(), "order": if lpu < 0.0 { -order } else { order }, "angle_deg": 90.0});
            }
        }
        if let Some((hx, hy, ell)) = s.ap {
            if hx > 0.0 && hy > 0.0 {
                row["aperture"] = if ell { json!({"Elliptical": {"half_x": hx * unit, "half_y": hy * unit}}) } else { json!({"Rectangular": {"half_x": hx * unit, "half_y": hy * unit}}) };
            }
        }
        if ff {
            let x = |k: usize| s.xdat.get(k).copied().unwrap_or(0.0);
            let nterm = (x(1).max(0.0) as usize).min(s.xdat.len().saturating_sub(3));
            let rn = x(2) * unit;
            if (1..=8).any(|k| s.parm[k] != 0.0) {
                warn.push(format!("surface {}: the even-asphere terms of the {} surface are not supported and were ignored", i + 1, s.kind));
            }
            if !(rn > 0.0) {
                warn.push(format!("surface {}: {} has no normalization radius; imported as a standard surface", i + 1, s.kind));
            } else if s.kind == "XPOLYNOM" {
                let mut terms = vec![];
                let (mut d, mut j) = (1usize, 0usize);
                for t in 0..nterm {
                    let c = x(3 + t);
                    let ii = d - j;
                    if c != 0.0 {
                        terms.push(json!([ii as f64, j as f64, c * unit / rn.powi(d as i32)]));
                    }
                    j += 1;
                    if j > d {
                        d += 1;
                        j = 0;
                    }
                }
                row["kind"] = json!("polynomial");
                row["poly"] = json!(terms);
                warn.push(format!("surface {}: XY polynomial imported from extra data ({} terms, normalization radius {} mm); please verify the sag", i + 1, nterm, rn));
            } else {
                let mut z: Vec<f64> = (0..nterm).map(|t| x(3 + t) * unit).collect();
                while z.last() == Some(&0.0) {
                    z.pop();
                }
                if s.kind == "FZERNSAG" && z.len() > 37 {
                    warn.push(format!("surface {}: Fringe Zernike terms beyond 37 were ignored", i + 1));
                    z.truncate(37);
                }
                row["kind"] = json!("zernike");
                row["zernike"] = json!(z);
                row["zernike_set"] = json!(if s.kind == "SZERNSAG" { "standard" } else { "fringe" });
                row["norm_radius"] = json!(rn);
                warn.push(format!("surface {}: {} Zernike sag imported from extra data ({} terms, normalization radius {} mm); please verify the sag", i + 1, if s.kind == "SZERNSAG" { "Standard" } else { "Fringe" }, nterm, rn));
            }
        }
        if s.stop {
            stop = Some(i);
        }
        match &s.glas {
            Some((g, _, _)) if g.eq_ignore_ascii_case("MIRROR") && s.comm.ends_with("[TIR]") => {
                // written by export_zmx for a total internal reflection: a fold on the glass's face, air outside
                gnames.push(json!(cur_name));
                let nm = s.comm.trim_end_matches("[TIR]").trim();
                row["name"] = json!(if nm.is_empty() { format!("S{}", i + 1) } else { nm.to_string() });
                row["material"] = json!({"Constant": {"n": 1.0, "k": 0.0}});
            }
            Some((g, _, _)) if g.eq_ignore_ascii_case("MIRROR") => {
                gnames.push(json!("MIRROR"));
                row["mirror"] = json!(true);
                row["material"] = json!({"Constant": {"n": 0.958, "k": 6.69}});
            }
            Some((g, nd, vd)) => {
                cur_name = Some(g.clone());
                gnames.push(json!(g));
                medium = glass(g, *nd, *vd, &lib, &mut warn);
                row["material"] = serde_json::to_value(&medium).unwrap();
            }
            None if !last => {
                cur_name = None;
                gnames.push(Value::Null);
                medium = Material::constant(1.0);
                row["material"] = serde_json::to_value(&medium).unwrap();
            }
            None => gnames.push(json!(cur_name)),
        }
        if !row["material"].is_object() {
            row["material"] = serde_json::to_value(&medium).unwrap();
        }
        if let Some(c) = &s.coat {
            coat_at.push((rows.len(), i, c.clone()));
        }
        rows.push(row);
    }
    if mnum > 1 {
        warn.push(format!("the file has {mnum} configurations; the base configuration was imported (multi-configuration data is not read)"));
    }
    // wavelengths (µm)
    // (Zemax writes 24 WAVM lines whatever the count: FTYP's fourth number is how many are in use)
    let used: Vec<&(usize, f64, f64)> = wavm.iter().filter(|w| w.1 > 0.0 && w.2 != 0.0 && (nwav == 0 || w.0 <= nwav)).collect();
    let mut wls: Vec<f64> = used.iter().map(|w| w.1).collect();
    let mut wwts: Vec<f64> = used.iter().map(|w| if w.2 > 0.0 { w.2 } else { 1.0 }).collect();
    let mut primary = wavm.iter().find(|w| w.0 == pwav).map(|w| w.1);
    if wls.is_empty() {
        wls = wavl.clone();
        wwts = vec![1.0; wls.len()];
        primary = wavl.get(pwav - 1).cloned();
    }
    if wls.is_empty() {
        wls = vec![0.5876];
        wwts = vec![1.0];
        warn.push("no wavelengths found; using 587.6 nm".into());
    }
    let wl = primary.filter(|w| *w > 0.0).unwrap_or(wls[0]);
    // coatings: the request's, then the coating file's (relative thicknesses are waves at the primary wavelength), then AR
    let from_file = req["coating_file"].as_str().map(|t| parse_coating_file(t, wl, &mut warn)).unwrap_or_default();
    for (ri, i, c) in &coat_at {
        let given = req["coatings"].as_array().and_then(|a| a.iter().find(|g| g["name"].as_str().map(|n| n.eq_ignore_ascii_case(c)).unwrap_or(false)));
        match given {
            Some(g) if g["coating"].is_object() => rows[*ri]["coating"] = g["coating"].clone(),
            _ => match from_file.iter().find(|(n, _)| n.eq_ignore_ascii_case(c)) {
                Some((_, v)) => rows[*ri]["coating"] = v.clone(),
                None if c.eq_ignore_ascii_case("AR") => rows[*ri]["coating"] = coat_ar(),
                None => warn.push(format!("surface {}: coating {c} is not in the request's coatings or the coating file; left uncoated", i + 1)),
            },
        }
    }
    // fields
    let nf = if nfld > 0 { nfld } else { xfln.len().max(yfln.len()).min(1) };
    let nf = nf.max(1);
    let f = |v: &Vec<f64>, i: usize| v.get(i).cloned().filter(|x| x.is_finite()).unwrap_or(0.0);
    let fields: Vec<[f64; 2]> = (0..nf).map(|i| [f(&xfln, i), f(&yfln, i)]).collect();
    let fwts: Vec<f64> = (0..nf).map(|i| fwgn.get(i).cloned().filter(|x| x.is_finite() && *x >= 0.0).unwrap_or(1.0)).collect();
    if wwts.iter().any(|w| *w != wwts[0]) || fwts.iter().any(|w| *w != fwts[0]) {
        warn.push("field and wavelength weights are returned as field_weights and wavelength_weights: the optimizer uses both, mtf and metrics take the wavelengths' as weights; the design itself weighs everything equally".into());
    }
    if !vig.is_empty() {
        warn.push(format!("vignetting factors ({}) are not read: rays are clipped by the surfaces' semi-diameters instead, so check those apertures", vig.join(", ")));
    }
    if enpd.is_none() {
        warn.push("no entrance pupil diameter (ENPD): the beam radius was taken from surface 1's semi-diameter; check it".into());
    }
    let radius = enpd.map(|d| d * unit / 2.0).or_else(|| surfs.first().and_then(|s| s.diam).map(|d| d * unit)).unwrap_or(5.0);
    let mut source = json!({"kind": "collimated", "radius": radius, "pattern": "fan_y", "n": 7});
    if obj.disz.is_finite() {
        let d = obj.disz * unit;
        let pts: Vec<[f64; 3]> = fields.iter().map(|q| match ftyp {
            1 => [q[0] * unit, q[1] * unit, -d],
            _ => [d * q[0].to_radians().tan(), d * q[1].to_radians().tan(), -d],
        }).collect();
        source["kind"] = json!("point");
        source["points"] = json!(pts);
    } else {
        if ftyp != 0 {
            warn.push(format!("field type {ftyp} with an object at infinity: fields read as angles"));
        }
        source["fields"] = json!(fields);
    }
    if let (Some(_), Some(s)) = (enpd, stop) {
        if s > 0 || surfs[s].diam.is_some() {
            source["aim"] = json!("stop");
        }
    }
    let amb_json = ambient.as_ref().map(|a| serde_json::to_value(a).unwrap()).unwrap_or(json!({"Constant": {"n": 1.0, "k": 0.0}}));
    let mut p = json!({"name": if name.is_empty() { "Imported".to_string() } else { name }, "ambient": amb_json, "rows": rows});
    if let Some(s) = stop {
        p["stop"] = json!(s);
    }
    // check that it builds and traces
    let pres: Prescription = serde_json::from_value(p.clone()).map_err(|e| format!("imported prescription is invalid: {e}"))?;
    let _ = pres.build();
    Ok(json!({"prescription": p, "glass_names": gnames, "source": source, "wl": wl, "wavelengths": wls, "wavelength_weights": wwts, "field_weights": fwts, "warnings": warn, "units_mm_per": unit}))
}

/// Least squares: x minimizing |A x − b|, by Householder QR (`a`: rows of
/// equal length, at least as many rows as columns). engine.js `zLsq` takes the
/// same steps in the same order.
fn lsq(mut a: Vec<Vec<f64>>, mut b: Vec<f64>) -> Vec<f64> {
    let m = a.len();
    let n = if m > 0 { a[0].len() } else { 0 };
    for k in 0..n {
        let mut nn = 0.0;
        for row in a.iter().skip(k) {
            nn += row[k] * row[k];
        }
        let norm = nn.sqrt();
        if norm == 0.0 {
            continue;
        }
        let alpha = if a[k][k] > 0.0 { -norm } else { norm };
        let mut v: Vec<f64> = (k..m).map(|i| a[i][k]).collect();
        v[0] -= alpha;
        let mut vn = 0.0;
        for x in &v {
            vn += x * x;
        }
        if vn == 0.0 {
            continue;
        }
        for j in k..n {
            let mut sum = 0.0;
            for (q, x) in v.iter().enumerate() {
                sum += x * a[k + q][j];
            }
            let f = 2.0 * sum / vn;
            for (q, x) in v.iter().enumerate() {
                a[k + q][j] -= f * x;
            }
        }
        let mut sum = 0.0;
        for (q, x) in v.iter().enumerate() {
            sum += x * b[k + q];
        }
        let f = 2.0 * sum / vn;
        for (q, x) in v.iter().enumerate() {
            b[k + q] -= f * x;
        }
    }
    let mut x = vec![0.0; n];
    for k in (0..n).rev() {
        let mut sum = b[k];
        for j in k + 1..n {
            sum -= a[k][j] * x[j];
        }
        x[k] = if a[k][k].abs() > 1e-300 { sum / a[k][k] } else { 0.0 };
    }
    x
}

/// x^n by repeated multiplication (the same rounding in engine.js).
fn ipow(x: f64, n: usize) -> f64 {
    let mut p = 1.0;
    for _ in 0..n {
        p *= x;
    }
    p
}

/// Sag of the conic base, c r²/(1 + √(1 − (1+k) c² r²)).
fn conic_sag(c: f64, k: f64, r2: f64) -> f64 {
    let q = 1.0 - (1.0 + k) * c * c * r2;
    if q < 0.0 {
        return f64::NAN;
    }
    c * r2 / (1.0 + q.sqrt())
}

/// A rotationally symmetric surface (Q-con, or an even asphere with terms past
/// r¹⁶) as Zemax's even asphere: the base radius and conic kept, r⁴…r¹⁶ fitted
/// by least squares to the sag at 48 radii out to `rmax`. Returns the seven
/// coefficients (mm) and the largest deviation (mm) at 191 radii in between.
fn fit_evenasph(s: &pt_core::surface::Surface, c: f64, k: f64, rmax: f64) -> Result<(Vec<f64>, f64), String> {
    let (mut a, mut b) = (vec![], vec![]);
    for j in 0..48 {
        let r = rmax * j as f64 / 47.0;
        let t = (r / rmax) * (r / rmax);
        let mut row = vec![];
        let mut p = t;
        for _ in 0..7 {
            p *= t;
            row.push(p);
        }
        a.push(row);
        b.push(cad::sag(s, r, 0.0)? - conic_sag(c, k, r * r));
    }
    let x = lsq(a, b);
    let coef: Vec<f64> = x.iter().enumerate().map(|(m, v)| v / ipow(rmax, 2 * m + 4)).collect();
    let mut err: f64 = 0.0;
    for j in 0..191 {
        let r = rmax * (j as f64 + 0.5) / 191.0;
        let mut z = conic_sag(c, k, r * r);
        for (m, v) in coef.iter().enumerate() {
            z += v * ipow(r, 2 * m + 4);
        }
        err = err.max((z - cad::sag(s, r, 0.0)?).abs());
    }
    if !err.is_finite() {
        return Err("the fit failed".into());
    }
    Ok((coef, err))
}

/// A surface without rotational symmetry but even in x and y (biconic,
/// cylinder) as Zemax's extended polynomial on a flat base: x^{2a} y^{2b}
/// (1 ≤ a + b ≤ 7, normalized by `rn`) fitted to the sag on a 25 × 25 grid over
/// the outline. Returns the XPOLYNOM term list (index (d−1)(d+2)/2 + j for
/// x^{d−j} y^j) and the largest deviation (mm) on a 49 × 49 grid.
fn fit_xpoly(s: &pt_core::surface::Surface, hx: f64, hy: f64, round: bool, rn: f64) -> Result<(Vec<f64>, f64), String> {
    let mut pw: Vec<(usize, usize)> = vec![];
    for d in 1..=7usize {
        for bb in 0..=d {
            pw.push((2 * (d - bb), 2 * bb));
        }
    }
    let inside = |x: f64, y: f64| !round || (x / hx) * (x / hx) + (y / hy) * (y / hy) <= 1.0 + 1e-12;
    let (mut a, mut b) = (vec![], vec![]);
    for iy in 0..25 {
        for ix in 0..25 {
            let (x, y) = (hx * (ix as f64 / 12.0 - 1.0), hy * (iy as f64 / 12.0 - 1.0));
            if !inside(x, y) {
                continue;
            }
            a.push(pw.iter().map(|(p, q)| ipow(x / rn, *p) * ipow(y / rn, *q)).collect::<Vec<f64>>());
            b.push(cad::sag(s, x, y)?);
        }
    }
    let c = lsq(a, b);
    let mut err: f64 = 0.0;
    for iy in 0..49 {
        for ix in 0..49 {
            let (x, y) = (hx * (ix as f64 / 24.0 - 1.0), hy * (iy as f64 / 24.0 - 1.0));
            if !inside(x, y) {
                continue;
            }
            let mut z = 0.0;
            for (v, (p, q)) in c.iter().zip(&pw) {
                z += v * ipow(x / rn, *p) * ipow(y / rn, *q);
            }
            err = err.max((z - cad::sag(s, x, y)?).abs());
        }
    }
    let mut terms: Vec<f64> = vec![];
    for (v, (p, q)) in c.iter().zip(&pw) {
        let d = p + q;
        let tix = (d - 1) * (d + 2) / 2 + q;
        if terms.len() <= tix {
            terms.resize(tix + 1, 0.0);
        }
        terms[tix] = *v;
    }
    if !err.is_finite() {
        return Err("the fit failed".into());
    }
    Ok((terms, err))
}

/// The hyperbolic (metalens) phase as Binary 2 terms Σ Aᵢ ρ^{2i}, i = 1…8,
/// ρ = r / `rn`, fitted at 48 radii; returns the terms and the largest phase
/// deviation (rad) at 191 radii.
fn fit_binary2(ph: &pt_core::rcwa::PhaseProfile, rn: f64) -> (Vec<f64>, f64) {
    let (mut a, mut b) = (vec![], vec![]);
    for j in 0..48 {
        let r = rn * j as f64 / 47.0;
        let t = (r / rn) * (r / rn);
        let mut row = vec![];
        let mut p = 1.0;
        for _ in 0..8 {
            p *= t;
            row.push(p);
        }
        a.push(row);
        b.push(ph.phase(r, 0.0));
    }
    let c = lsq(a, b);
    let mut err: f64 = 0.0;
    for j in 0..191 {
        let r = rn * (j as f64 + 0.5) / 191.0;
        let t = (r / rn) * (r / rn);
        let (mut z, mut p) = (0.0, 1.0);
        for v in &c {
            p *= t;
            z += v * p;
        }
        err = err.max((z - ph.phase(r, 0.0)).abs());
    }
    (c, err)
}

/// `GLAS` line of a medium: its name (given, else the catalog's) with n_d
/// and V_d, or a model glass.
fn glas_line(m: &Material, given: Option<&str>, nd: f64, nf: f64, nc: f64) -> String {
    let vd = if (nf - nc).abs() > 1e-12 { (nd - 1.0) / (nf - nc) } else { 0.0 };
    let cat = match m {
        Material::Catalog { name } | Material::Zemax { name, .. } => Some(name.clone()),
        Material::RiiDb { page, .. } if glass_catalog(m).is_some() => page.split('/').nth(2).map(|s| s.to_string()),
        _ => None,
    };
    let gname = given.map(|s| s.to_string()).or(cat).map(|g| g.split(" (").next().unwrap_or("").trim().replace(' ', "_").to_uppercase()).filter(|g| !g.is_empty());
    match gname {
        Some(g) => format!("  GLAS {g} 0 0 {} {} 0 0 0 0 0 0\n", zn(nd), zn(vd)),
        None => format!("  GLAS ___BLANK 1 0 {} {} 0 0 0 0 0 0\n", zn(nd), zn(vd)),
    }
}

/// Angles (degrees) of R = Rx(a)·Ry(b)·Rz(c), the order of a row's tilt and of
/// a Zemax coordinate break with order flag 0.
pub(crate) fn tilt_angles(r: &M3) -> [f64; 3] {
    let b = r[(0, 2)].clamp(-1.0, 1.0).asin();
    let a = (-r[(1, 2)]).atan2(r[(2, 2)]);
    let c = (-r[(0, 1)]).atan2(r[(0, 0)]);
    [a.to_degrees(), b.to_degrees(), c.to_degrees()]
}

/// Zemax catalog that holds a glass, when it can be told from the material.
fn glass_catalog(m: &Material) -> Option<String> {
    match m {
        Material::Catalog { name } if name.starts_with("N-") => Some("SCHOTT".into()),
        Material::RiiDb { page, .. } => {
            let shelf = page.split('/').nth(1)?;
            let v = shelf.split('-').next()?.to_uppercase();
            if ["SCHOTT", "OHARA", "HOYA", "CDGM", "HIKARI", "SUMITA", "NHG"].contains(&v.as_str()) {
                Some(v)
            } else {
                None
            }
        }
        _ => None,
    }
}

/// Number for a .zmx line: shortest exact form for zero, else 12 significant
/// digits in exponent form (identical text from both engines).
fn zn(x: f64) -> String {
    if x == 0.0 || !x.is_finite() {
        return "0".into();
    }
    format!("{:.11e}", x)
}

/// `export_zmx`: a prescription as a Zemax sequential .zmx file (lens units mm).
///
/// Written: wavelengths (`WAVM`, primary = the request's `wl`), fields and the
/// entrance pupil from `source` (collimated: angles and `ENPD`; point: object
/// distance and heights), and per row `STANDARD` (CURV, CONI), `EVENASPH`
/// (r⁴… terms), Zernike sag (`FZERNSAG`/`SZERNSAG`) and `XPOLYNOM` with their
/// extra data, `DIAM`, `STOP`, `COMM`, `COAT` (by name only) and `GLAS`: a named glass
/// (`material_names`, else the catalog name) with its n_d and V_d, a model glass
/// (`___BLANK`) otherwise, `MIRROR` for mirrors, nothing for air. A row's own
/// tilt and decenter become coordinate breaks: before the surface when later
/// surfaces follow it (`Tilt`), around it when they do not (`None`), and on both
/// sides of a fold mirror (`Fold`). What cannot be written (crystals, gratings,
/// non-sequential rows, global placement, other surface kinds, rectangular
/// apertures, deformations, stress, scatter, depolarizers, coating tapers,
/// temperature) is listed in `warnings`. `wavelength_weights` and
/// `field_weights` go into the `WAVM` lines and `FWGN`.
pub(crate) fn run_export(req: &Value) -> Result<Value, String> {
    if !req["prescription"].is_object() {
        return Err("bad request: missing prescription".into());
    }
    let p: Prescription = serde_json::from_value(req["prescription"].clone()).map_err(|e| format!("bad request: {e}"))?;
    let wl = req["wl"].as_f64().unwrap_or(0.5876);
    let mut wls: Vec<f64> = req["wavelengths"].as_array().map(|a| a.iter().filter_map(|v| v.as_f64()).filter(|w| *w > 0.0).collect()).unwrap_or_default();
    if wls.is_empty() {
        wls = vec![wl];
    }
    let mut pwav = 0;
    for (k, w) in wls.iter().enumerate() {
        if (w - wl).abs() < (wls[pwav] - wl).abs() {
            pwav = k;
        }
    }
    let mut warn: Vec<String> = vec![];
    let (ld, lf, lc) = (0.5875618, 0.4861327, 0.6562725);
    let amb = p.ambient.index(ld);
    let amb_air = (amb.re - 1.0).abs() < 1e-6 && amb.im.abs() < 1e-9;
    let src = &req["source"];
    let point = src["kind"].as_str() == Some("point") && src["points"].as_array().map(|a| !a.is_empty()).unwrap_or(false);
    let first_sd = p.rows.first().and_then(|r| r.semi_diameter).unwrap_or(5.0);
    let radius = src["radius"].as_f64().filter(|r| *r > 0.0).unwrap_or(first_sd);
    let (ftyp, fx, fy, objd): (i32, Vec<f64>, Vec<f64>, Option<f64>) = if point {
        let pts: Vec<[f64; 3]> = src["points"].as_array().unwrap().iter().filter_map(|q| Some([q[0].as_f64()?, q[1].as_f64()?, q[2].as_f64()?])).collect();
        let d = -pts.first().map(|q| q[2]).unwrap_or(-100.0);
        if pts.iter().any(|q| (q[2] - pts[0][2]).abs() > 1e-9) {
            warn.push("the source points are not in one plane; the object distance is the first point's".into());
        }
        (1, pts.iter().map(|q| q[0]).collect(), pts.iter().map(|q| q[1]).collect(), Some(d))
    } else {
        let f: Vec<[f64; 2]> = src["fields"].as_array().map(|a| a.iter().filter_map(|q| Some([q[0].as_f64()?, q[1].as_f64()?])).collect()).unwrap_or_default();
        let f = if f.is_empty() { vec![[0.0, 0.0]] } else { f };
        (0, f.iter().map(|q| q[0]).collect(), f.iter().map(|q| q[1]).collect(), None)
    };
    if fx.len() > 12 {
        warn.push(format!("{} fields: Zemax files hold 12; the first 12 were written", fx.len()));
    }
    let nf = fx.len().min(12);
    if wls.len() > 24 {
        warn.push(format!("{} wavelengths: Zemax files hold 24; the first 24 were written", wls.len()));
    }
    let weights = |key: &str, n: usize, what: &str| -> Result<Vec<f64>, String> {
        let Some(a) = req[key].as_array() else { return Ok(vec![]) };
        let v: Vec<f64> = a.iter().filter_map(|x| x.as_f64()).filter(|x| *x >= 0.0).collect();
        if v.len() != n || a.len() != n { Err(format!("{key}: give one weight ≥ 0 for each of the {n} {what}s")) } else { Ok(v) }
    };
    let wwts = weights("wavelength_weights", wls.len(), "wavelength")?;
    let fwts = weights("field_weights", fx.len(), "field")?;
    if p.thermal.is_some() {
        warn.push("the design's temperature is not written: radii, thicknesses and indices are those at the reference temperature".into());
    }
    let flist = |v: &[f64]| (0..12).map(|i| zn(if i < nf { v[i] } else { 0.0 })).collect::<Vec<_>>().join(" ");
    let mut t = String::new();
    let name = if p.name.trim().is_empty() { "Polartrace design".to_string() } else { p.name.trim().to_string() };
    t += "VERS 190000 0 0\nMODE SEQ\n";
    t += &format!("NAME {name}\n");
    t += "UNIT MM X W X CM MR CPMM\n";
    t += "\u{1}HEAD\u{1}";
    t += &format!("ENPD {}\n", zn(2.0 * radius));
    t += &format!("FTYP {ftyp} 0 {nf} {} 0 0 0\n", wls.len().min(24));
    t += &format!("XFLN {}\nYFLN {}\n", flist(&fx), flist(&fy));
    if !fwts.is_empty() {
        t += &format!("FWGN {}\n", (0..12).map(|i| if i < nf { zn(fwts[i]) } else { "1".into() }).collect::<Vec<_>>().join(" "));
    }
    for (k, w) in wls.iter().take(24).enumerate() {
        t += &format!("WAVM {} {} {}\n", k + 1, zn(*w), wwts.get(k).map(|x| zn(*x)).unwrap_or("1".into()));
    }
    t += &format!("PWAV {}\n", pwav + 1);
    t += "SURF 0\n  TYPE STANDARD\n  CURV 0\n";
    t += &match objd {
        Some(d) => format!("  DISZ {}\n", zn(d)),
        None => "  DISZ INFINITY\n".into(),
    };
    // a medium other than air around the lens: the object space's glass
    if !amb_air {
        let a = &p.ambient;
        t += &glas_line(a, None, amb.re, a.index(lf).re, a.index(lc).re);
    }
    let names = req["material_names"].as_array();
    let mut k = 0usize;
    let mut surf = |t: &mut String, body: String| {
        k += 1;
        *t += &format!("SURF {k}\n{body}");
    };
    let cb = |dx: f64, dy: f64, tl: [f64; 3], order: bool, disz: f64| -> String {
        let mut b = "  TYPE COORDBRK\n  CURV 0\n".to_string();
        for (i, v) in [dx, dy, tl[0], tl[1], tl[2]].iter().enumerate() {
            b += &format!("  PARM {} {}\n", i + 1, zn(*v));
        }
        if order {
            b += "  PARM 6 1\n";
        }
        b += &format!("  DISZ {}\n", zn(disz));
        b
    };
    let n = p.rows.len();
    let sys = p.build();
    let mut coats: Vec<(String, &pt_core::thinfilm::coating::Coating)> = vec![];
    let mut cats: Vec<String> = vec![];
    // the running frame, as Prescription::build places rows (for rows given globally)
    let mut origin = V3::zeros();
    let mut frame = M3::identity();
    for (i, r) in p.rows.iter().enumerate() {
        let last = i + 1 == n;
        if r.nonsequential {
            warn.push(format!("row {} ({}): non-sequential rows are not written", i + 1, r.name));
            continue;
        }
        let (vertex, pose) = match &r.global {
            Some(g) => (V3::new(g.origin[0], g.origin[1], g.origin[2]), rot_x(g.tilt[0].to_radians()) * rot_y(g.tilt[1].to_radians()) * rot_z(g.tilt[2].to_radians())),
            None => (origin + frame * V3::new(r.decenter[0], r.decenter[1], 0.0), frame * rot_x(r.tilt[0].to_radians()) * rot_y(r.tilt[1].to_radians()) * rot_z(r.tilt[2].to_radians())),
        };
        // a global placement becomes a move along the running axis (a dummy surface), a decenter and a tilt
        let (gdz, dec, tl) = if r.global.is_some() {
            let d = frame.transpose() * (vertex - origin);
            let rel = frame.transpose() * pose;
            let mut tl = tilt_angles(&rel);
            for v in tl.iter_mut() {
                if v.abs() < 1e-12 {
                    *v = 0.0;
                }
            }
            let small = |v: f64| if v.abs() < 1e-12 { 0.0 } else { v };
            (small(d.z), [small(d.x), small(d.y)], tl)
        } else {
            (0.0, r.decenter, r.tilt)
        };
        let rel = frame.transpose() * pose;
        match r.follow {
            Follow::None => {}
            Follow::Tilt => {
                frame = pose;
                origin = vertex;
            }
            Follow::Fold => {
                frame = pose * rel;
                origin = vertex;
            }
        }
        origin += frame * V3::new(0.0, 0.0, r.thickness);
        if r.global.is_some() {
            warn.push(format!("row {} ({}): its global placement is written as coordinate breaks from the running axis", i + 1, r.name));
        }
        if r.crystal.is_some() {
            warn.push(format!("row {} ({}): crystals are not written; the medium is written as its ordinary index", i + 1, r.name));
        }
        if r.grin.is_some() {
            warn.push(format!("row {} ({}): gradient-index media are not written; the medium is written as its base index", i + 1, r.name));
        }
        for (has, what) in [(r.deformation.is_some(), "the surface deformation"), (r.stress.is_some(), "stress birefringence"), (r.thermal_gradient.is_some(), "the thermal gradient"),
            (r.scatter.is_some(), "surface scatter"), (r.depolarizer.is_some(), "the depolarizer"), (r.coating_taper.is_some(), "the coating's thickness taper")] {
            if has {
                warn.push(format!("row {} ({}): {what} is not written", i + 1, r.name));
            }
        }
        if let Some(Aperture::Annular { .. }) = r.aperture {
            warn.push(format!("row {} ({}): the annular aperture is written as its outer edge; the central obscuration is not", i + 1, r.name));
        }
        let tilted = tl.iter().any(|x| *x != 0.0) || dec.iter().any(|x| *x != 0.0);
        let thick = if last { 0.0 } else { r.thickness };
        if gdz != 0.0 {
            surf(&mut t, format!("  TYPE STANDARD\n  COMM placement of {}\n  CURV 0\n  DISZ {}\n", r.name.trim(), zn(gdz)));
        }
        if tilted {
            surf(&mut t, cb(dec[0], dec[1], tl, false, 0.0));
            if r.follow == Follow::None && r.global.is_none() {
                warn.push(format!("row {} ({}): tilted on its own; written between a coordinate break and its inverse (order flag 1)", i + 1, r.name));
            }
        }
        // a grating's direction: Zemax's DGRATING has its lines along local x
        let gr = r.grating.as_ref();
        let phase = gr.and_then(|g| g.phase.as_ref()).filter(|ph| ph.kind == "radial" || ph.kind == "hyperbolic");
        let lin = gr.filter(|_| phase.is_none()).map(|g| match g.phase.as_ref().filter(|ph| ph.kind == "linear") {
            Some(ph) => (ph.period_um.unwrap_or(g.period_um), ph.angle_deg.unwrap_or(0.0)),
            None => (g.period_um, g.angle_deg),
        });
        let grot = lin.map(|(_, ang)| {
            let mut d = ang - 90.0;
            while d > 180.0 {
                d -= 360.0;
            }
            while d <= -180.0 {
                d += 360.0;
            }
            if d.abs() < 1e-9 { 0.0 } else { d }
        }).unwrap_or(0.0);
        if grot != 0.0 {
            surf(&mut t, cb(0.0, 0.0, [0.0, 0.0, grot], false, 0.0));
        }
        let mut b = String::new();
        if p.stop == Some(i) {
            b += "  STOP\n";
        }
        let mut curv = r.radius.filter(|x| x.is_finite() && *x != 0.0).map(|x| 1.0 / x).unwrap_or(0.0);
        let mut conic = r.conic;
        let sf = &sys.surfaces[i];
        let (ext_x, ext_y, round) = match r.aperture {
            Some(Aperture::Rectangular { half_x, half_y }) => (half_x, half_y, false),
            Some(Aperture::Elliptical { half_x, half_y }) => (half_x, half_y, true),
            Some(ref ap) => ap.extent().map(|(x, y)| (x, y, true)).unwrap_or((0.0, 0.0, true)),
            None => (r.semi_diameter.unwrap_or(0.0), r.semi_diameter.unwrap_or(0.0), true),
        };
        let rmax = ext_x.max(ext_y);
        // the surface kind, with a fit where Zemax has no exact equivalent
        let mut kind = match r.kind {
            SurfaceKind::Standard if r.asphere.len() > 7 => "FIT_EVEN",
            SurfaceKind::Standard if r.asphere.iter().any(|a| *a != 0.0) => "EVENASPH",
            SurfaceKind::Standard => "STANDARD",
            SurfaceKind::Zernike => if r.zernike_set.as_deref() == Some("standard") { "SZERNSAG" } else { "FZERNSAG" },
            SurfaceKind::Polynomial => "XPOLYNOM",
            SurfaceKind::Qcon => "FIT_EVEN",
            SurfaceKind::Biconic => "FIT_XPOLY",
            _ => "OTHER",
        };
        let mut even: Vec<f64> = r.asphere.iter().take(7).cloned().collect();
        let mut xterms: Option<(Vec<f64>, f64)> = None;
        if kind == "FIT_EVEN" {
            match (rmax > 0.0).then(|| fit_evenasph(sf, curv, r.conic, rmax)) {
                Some(Ok((c, e))) => {
                    even = c;
                    warn.push(format!("row {} ({}): written as an even asphere (r⁴…r¹⁶) fitted to its sag; largest deviation {:.3} nm", i + 1, r.name, e * 1e6));
                    kind = "EVENASPH";
                }
                _ => {
                    warn.push(format!("row {} ({}): could not be fitted as an even asphere; written as a standard surface with its base radius", i + 1, r.name));
                    kind = "STANDARD";
                }
            }
        } else if kind == "FIT_XPOLY" {
            match (rmax > 0.0).then(|| fit_xpoly(sf, ext_x, ext_y, round, rmax)) {
                Some(Ok((c, e))) => {
                    warn.push(format!("row {} ({}): written as an extended polynomial (to x¹⁴, y¹⁴) on a flat base, fitted to its sag; largest deviation {:.3} nm", i + 1, r.name, e * 1e6));
                    xterms = Some((c, rmax));
                    kind = "XPOLYNOM";
                    curv = 0.0;
                    conic = 0.0;
                }
                _ => {
                    warn.push(format!("row {} ({}): could not be fitted as a polynomial; written as a standard surface with its base radius", i + 1, r.name));
                    kind = "STANDARD";
                }
            }
        } else if kind == "OTHER" {
            warn.push(format!("row {} ({}): a {:?} surface is written as a standard surface with its base radius", i + 1, r.name, r.kind));
            kind = "STANDARD";
        }
        // a diffractive phase or a grating replaces the type (Binary 2 keeps the even-asphere base)
        let mut bin: Option<(Vec<f64>, f64, i32)> = None;
        if let (Some(g), Some(ph)) = (gr, phase) {
            if kind == "STANDARD" || kind == "EVENASPH" {
                let rn = if ph.kind == "radial" { ph.norm_radius.filter(|x| *x > 0.0).unwrap_or(1.0) } else { rmax.max(1e-9) };
                let terms = if ph.kind == "radial" {
                    ph.coeffs.clone()
                } else {
                    let (c, e) = fit_binary2(ph, rn);
                    warn.push(format!("row {} ({}): the hyperbolic phase is written as Binary 2 terms to ρ¹⁶ fitted over the aperture; largest deviation {:.2e} waves", i + 1, r.name, e / (2.0 * std::f64::consts::PI)));
                    c
                };
                bin = Some((terms, rn, g.order));
                kind = "BINARY_2";
                if g.model.as_deref() != Some("ideal") || ph.efficiency.as_deref() == Some("kinoform") {
                    warn.push(format!("row {} ({}): the diffraction efficiency model is not written (Zemax takes the order at 100 %)", i + 1, r.name));
                }
            } else {
                warn.push(format!("row {} ({}): a diffractive phase on a {kind} surface is not written", i + 1, r.name));
            }
        } else if let (Some(g), Some((period, _))) = (gr, lin) {
            if kind == "STANDARD" && period > 0.0 {
                kind = "DGRATING";
                if g.profile.as_deref() == Some("polarization") {
                    warn.push(format!("row {} ({}): a polarization grating is written as a plain grating in order {} (Zemax does not split by handedness)", i + 1, r.name, g.order));
                } else if g.model.as_deref() != Some("ideal") {
                    warn.push(format!("row {} ({}): the grating is written as its period and order; Zemax does not compute its RCWA efficiencies", i + 1, r.name));
                }
            } else {
                warn.push(format!("row {} ({}): a grating on a {kind} surface is not written", i + 1, r.name));
            }
        }
        // a fold on a refracting surface reflects by total internal reflection: a mirror in Zemax's sequential model
        let tir = !r.mirror && r.follow == Follow::Fold;
        b += &format!("  TYPE {kind}\n");
        if tir {
            b += &format!("  COMM {} [TIR]\n", r.name.trim());
            warn.push(format!("row {} ({}): total internal reflection written as a mirror; Zemax applies its coating to it as to a mirror", i + 1, r.name));
        } else if !r.name.trim().is_empty() {
            b += &format!("  COMM {}\n", r.name.trim());
        }
        b += &format!("  CURV {}\n", zn(curv));
        if conic != 0.0 {
            b += &format!("  CONI {}\n", zn(conic));
        }
        if kind == "EVENASPH" || kind == "BINARY_2" {
            for (j, a) in even.iter().enumerate() {
                if *a != 0.0 || kind == "EVENASPH" {
                    b += &format!("  PARM {} {}\n", j + 2, zn(*a));
                }
            }
        }
        if kind == "DGRATING" {
            let (period, _) = lin.unwrap();
            b += &format!("  PARM 1 {}\n  PARM 2 {}\n", zn(1.0 / period), gr.map(|g| g.order).unwrap_or(1));
        }
        if let Some((terms, rn, order)) = &bin {
            b += &format!("  PARM 0 {order}\n");
            b += &format!("  XDAT 1 {}\n  XDAT 2 {}\n", terms.len(), zn(*rn));
            for (j, c) in terms.iter().enumerate() {
                b += &format!("  XDAT {} {}\n", j + 3, zn(*c));
            }
        }
        if kind == "FZERNSAG" || kind == "SZERNSAG" || kind == "XPOLYNOM" {
            let (terms, rn): (Vec<f64>, f64) = if let Some((c, rn)) = xterms.take() {
                (c, rn)
            } else if kind == "XPOLYNOM" {
                let rn = r.norm_radius.or(r.semi_diameter).unwrap_or(1.0);
                let mut v: Vec<f64> = vec![];
                for q in &r.poly {
                    let (ii, j) = (q[0].max(0.0) as usize, q[1].max(0.0) as usize);
                    let d = ii + j;
                    if d == 0 {
                        warn.push(format!("row {} ({}): a constant polynomial term is not written", i + 1, r.name));
                        continue;
                    }
                    let tix = (d - 1) * (d + 2) / 2 + j;
                    if v.len() <= tix {
                        v.resize(tix + 1, 0.0);
                    }
                    v[tix] += q[2] * rn.powi(d as i32);
                }
                (v, rn)
            } else {
                (r.zernike.clone(), r.norm_radius.or(r.semi_diameter).unwrap_or(1.0))
            };
            b += &format!("  XDAT 1 {}\n  XDAT 2 {}\n", terms.len(), zn(rn));
            for (j, c) in terms.iter().enumerate() {
                b += &format!("  XDAT {} {}\n", j + 3, zn(*c));
            }
        }
        // the surface after a coordinate break pair or a fold carries no thickness itself
        let own_thick = if tilted && matches!(r.follow, Follow::None | Follow::Fold) { 0.0 } else { thick };
        b += &format!("  DISZ {}\n", zn(own_thick));
        if r.mirror || tir {
            b += "  GLAS MIRROR\n";
        } else {
            let m = &r.material;
            let (nd, nf_, nc) = (m.index(ld).re, m.index(lf).re, m.index(lc).re);
            let air = (nd - 1.0).abs() < 1e-6 && m.index(ld).im.abs() < 1e-9;
            if !air && !last {
                b += &glas_line(m, names.and_then(|a| a.get(i)).and_then(|v| v.as_str()), nd, nf_, nc);
                if let Some(c) = glass_catalog(m) {
                    if !cats.contains(&c) {
                        cats.push(c);
                    }
                }
            }
        }
        if r.coating.layer_count() > 0 {
            let cn = r.coating.name.trim().replace(' ', "_");
            let cn = if cn.is_empty() { "COATING".to_string() } else { cn };
            b += &format!("  COAT {cn}\n");
            if !coats.iter().any(|(n, _)| *n == cn) {
                coats.push((cn, &r.coating));
            }
        }
        if let Some(sd) = r.aperture.as_ref().and_then(|a| a.extent()).map(|(a, b2)| a.max(b2)).filter(|x| *x > 0.0 && x.is_finite()).or(r.semi_diameter.filter(|x| *x > 0.0)) {
            b += &format!("  DIAM {} 1 0 0 1 \"\"\n", zn(sd));
        }
        match r.aperture {
            Some(Aperture::Rectangular { half_x, half_y }) => b += &format!("  SQAP {} {}\n", zn(half_x), zn(half_y)),
            Some(Aperture::Elliptical { half_x, half_y }) => b += &format!("  ELAP {} {}\n", zn(half_x), zn(half_y)),
            _ => {}
        }
        surf(&mut t, b);
        if grot != 0.0 {
            surf(&mut t, cb(0.0, 0.0, [0.0, 0.0, -grot], true, 0.0));
        }
        if tilted {
            match r.follow {
                Follow::None => surf(&mut t, cb(-dec[0], -dec[1], [-tl[0], -tl[1], -tl[2]], true, thick - gdz)),
                Follow::Fold => {
                    surf(&mut t, cb(0.0, 0.0, tl, false, thick));
                    warn.push(format!("row {} ({}): fold written as coordinate break, mirror, coordinate break; check the layout", i + 1, r.name));
                }
                Follow::Tilt => {}
            }
        } else if gdz != 0.0 && r.follow == Follow::None {
            surf(&mut t, format!("  TYPE STANDARD\n  COMM back from {}\n  CURV 0\n  DISZ {}\n", r.name.trim(), zn(-gdz)));
        }
    }
    let file: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    let file = if file.is_empty() { "polartrace".to_string() } else { file };
    // the coatings' definitions, in Zemax's coating-file format
    let (cfile, cname) = if coats.is_empty() {
        (Value::Null, Value::Null)
    } else {
        let wmin = wls.iter().cloned().fold(f64::INFINITY, f64::min);
        let wmax = wls.iter().cloned().fold(0.0, f64::max);
        let (lo, hi) = ((0.35f64).min(0.9 * wmin), (1.8f64).max(1.1 * wmax));
        let mut mats: Vec<(String, String, &pt_core::thinfilm::coating::Medium)> = vec![];
        let mut body = String::new();
        let mut cl = String::new();
        for (cn, c) in &coats {
            cl += &format!("COAT {cn}\n");
            for l in c.flatten() {
                let key = serde_json::to_string(&l.medium).unwrap_or_default();
                let mname = match mats.iter().find(|m| m.1 == key) {
                    Some(m) => m.0.clone(),
                    None => {
                        let base = match &l.medium {
                            pt_core::thinfilm::coating::Medium::Iso(m) => match m {
                                Material::Catalog { name } | Material::Rii { name, .. } | Material::Zemax { name, .. } => name.clone(),
                                Material::RiiDb { page, .. } => page.split('/').nth(1).unwrap_or(page).to_string(),
                                Material::Constant { n, .. } => format!("N{n:.4}"),
                                _ => l.label.clone(),
                            },
                            _ => {
                                warn.push(format!("coating {cn}: an anisotropic layer is written with its first principal index"));
                                l.label.clone()
                            }
                        };
                        let mut nm: String = format!("PT_{}", base.to_uppercase()).chars().map(|ch| if ch.is_ascii_alphanumeric() || ch == '_' { ch } else { '_' }).take(20).collect();
                        if nm == "PT_" {
                            nm = "PT_MAT".into();
                        }
                        if mats.iter().any(|m| m.0 == nm) {
                            let tail = format!("_{}", mats.len() + 1);
                            nm = nm.chars().take(20 - tail.len()).collect::<String>() + &tail;
                        }
                        mats.push((nm.clone(), key, &l.medium));
                        nm
                    }
                };
                cl += &format!("{mname} {} 1\n", zn(l.thickness_nm() / 1000.0));
            }
        }
        for (nm, _, med) in &mats {
            body += &format!("MATE {nm}\n");
            for q in 0..=60 {
                let w = lo + (hi - lo) * q as f64 / 60.0;
                let (nr, ki) = match med {
                    pt_core::thinfilm::coating::Medium::Iso(m) => { let x = m.index(w); (x.re, x.im) }
                    other => (other.reference_index(w), 0.0),
                };
                body += &format!("{} {} {}\n", zn(w), zn(nr), zn(-ki.abs()));
            }
        }
        let head = format!("! Coatings of {name}, written by Polartrace.\n! Add these lines to Zemax's COATING.DAT, or copy this file to the Coatings folder and choose it as the coating file.\n! MATE: wavelength (um), n, k (negative k absorbs). COAT: material, physical thickness (um), 1 = absolute.\n");
        warn.push(format!("coatings {} are defined in {file}_coatings.dat, which the .zmx names as its coating file: keep the two together (copy it to Zemax's Coatings folder), or add its lines to COATING.DAT", coats.iter().map(|c| c.0.clone()).collect::<Vec<_>>().join(", ")));
        (json!(head + &body + &cl), json!(format!("{file}_coatings.dat")))
    };
    let mut head = String::new();
    if !cats.is_empty() {
        head += &format!("GCAT {}\n", cats.join(" "));
    }
    if !coats.is_empty() {
        head += &format!("COFN QF \"{file}_coatings.dat\" \"SCATTER_PROFILE.DAT\" \"ABG_DATA.DAT\" \"PROFILE.GRD\"\n");
    }
    let t = t.replace("\u{1}HEAD\u{1}", &head);
    Ok(json!({"text": t, "file_name": format!("{file}.zmx"), "surfaces": k, "warnings": warn, "coating_file": cfile, "coating_file_name": cname}))
}
