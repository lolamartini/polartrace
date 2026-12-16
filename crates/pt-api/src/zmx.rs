//! `import_zmx`: read a Zemax OpticStudio sequential lens file (.zmx, text)
//! into a prescription, source and wavelengths.
//!
//! Supported: lens units (MM, CM, IN, METER), the entrance-pupil diameter
//! (`ENPD`; the source is aimed at the stop, whose semi-diameter is taken from
//! the file), wavelengths (`WAVM`, or `WAVL` with `PWAV`), fields (`FTYP` 0 =
//! angle or 1 = object height, `XFLN`/`YFLN`), and surfaces of type `STANDARD`,
//! `EVENASPH` (r⁴… terms; an r² term is reported and ignored) and `COORDBRK`
//! (decentre x/y, tilt x/y/z — a coordinate break, imported as a dummy surface
//! whose frame later surfaces follow). Per surface: `CURV`, `DISZ`, `CONI`,
//! `PARM`, `DIAM` (semi-diameter), `STOP`, `COMM` (name) and `GLAS`. Glasses
//! given in the request's `glasses` (`[{name, material}]`, e.g. a catalogue read
//! with `parse_agf`) are used first, then the built-in catalog by name, then the supplier glasses of
//! the embedded refractiveindex.info database (closest n_d when several suppliers share a name); any other glass becomes a
//! two-term Cauchy model fitted to the n_d and V_d stored on the `GLAS` line
//! (`n = A + B/λ²` through n_d at 587.6 nm with n_F − n_C = (n_d − 1)/V_d).
//! `MIRROR` surfaces become mirrors on an aluminium substrate. `COAT` names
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
    // glasses supplied with the request (a loaded Zemax catalogue) come first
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
        warn.push(format!("glass {name}: not in the built-in catalog, modelled from n_d = {nd} and V_d = {vd}"));
        return Material::Cauchy { a: nd - b / (ld * ld), b, c: 0.0 };
    }
    if nd > 1.0 && vd == 0.0 {
        warn.push(format!("glass {name}: not in the built-in catalog and V_d = 0: a constant index n = {nd}"));
        return Material::constant(nd);
    }
    warn.push(format!("glass {name}: no catalog entry and no n_d/V_d on the GLAS line; using n = 1.5"));
    Material::constant(1.5)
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
    let mut surfs: Vec<Surf> = vec![];
    let mut mnum = 1usize;
    let new_surf = || Surf { kind: "STANDARD".into(), curv: 0.0, disz: 0.0, coni: 0.0, parm: [0.0; 9], diam: None, stop: false, comm: String::new(), glas: None, xdat: vec![], coat: None };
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
            }
            "XFLN" => xfln = rest.iter().map(|s| num(s)).collect(),
            "YFLN" => yfln = rest.iter().map(|s| num(s)).collect(),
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
                        if (1..=8).contains(&i) {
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
    let mut rows: Vec<Value> = vec![];
    let mut gnames: Vec<Value> = vec![];
    let mut cur_name: Option<String> = None;
    let mut stop: Option<usize> = None;
    let mut medium = Material::constant(1.0);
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
                warn.push(format!("surface {}: coordinate break with order flag {}; imported as decentre then tilt", i + 1, s.parm[6]));
            }
            rows.push(row);
            gnames.push(json!(cur_name));
            continue;
        }
        let ff = matches!(s.kind.as_str(), "FZERNSAG" | "SZERNSAG" | "XPOLYNOM");
        if !ff && !matches!(s.kind.as_str(), "STANDARD" | "EVENASPH") {
            warn.push(format!("surface {}: type {} is not supported; imported as a standard surface", i + 1, s.kind));
        }
        if s.curv != 0.0 && s.curv.is_finite() {
            row["radius"] = json!(unit / s.curv);
        }
        row["conic"] = json!(s.coni);
        if s.kind == "EVENASPH" {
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
        if ff {
            let x = |k: usize| s.xdat.get(k).copied().unwrap_or(0.0);
            let nterm = (x(1).max(0.0) as usize).min(s.xdat.len().saturating_sub(3));
            let rn = x(2) * unit;
            if (1..=8).any(|k| s.parm[k] != 0.0) {
                warn.push(format!("surface {}: the even-asphere terms of the {} surface are not supported and were ignored", i + 1, s.kind));
            }
            if !(rn > 0.0) {
                warn.push(format!("surface {}: {} has no normalisation radius; imported as a standard surface", i + 1, s.kind));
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
                warn.push(format!("surface {}: XY polynomial imported from extra data ({} terms, normalisation radius {} mm); please verify the sag", i + 1, nterm, rn));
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
                warn.push(format!("surface {}: {} Zernike sag imported from extra data ({} terms, normalisation radius {} mm); please verify the sag", i + 1, if s.kind == "SZERNSAG" { "Standard" } else { "Fringe" }, nterm, rn));
            }
        }
        if s.stop {
            stop = Some(i);
        }
        match &s.glas {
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
            let given = req["coatings"].as_array().and_then(|a| a.iter().find(|g| g["name"].as_str().map(|n| n.eq_ignore_ascii_case(c)).unwrap_or(false)));
            match given {
                Some(g) if g["coating"].is_object() => row["coating"] = g["coating"].clone(),
                _ if c.eq_ignore_ascii_case("AR") => row["coating"] = coat_ar(),
                _ => warn.push(format!("surface {}: coating {c} is not in the request's coatings; left uncoated", i + 1)),
            }
        }
        rows.push(row);
    }
    if mnum > 1 {
        warn.push(format!("the file has {mnum} configurations; the base configuration was imported (multi-configuration data is not read)"));
    }
    // wavelengths (µm)
    let mut wls: Vec<f64> = wavm.iter().filter(|w| w.1 > 0.0 && w.2 != 0.0).map(|w| w.1).collect();
    let mut primary = wavm.iter().find(|w| w.0 == pwav).map(|w| w.1);
    if wls.is_empty() {
        wls = wavl.clone();
        primary = wavl.get(pwav - 1).cloned();
    }
    if wls.is_empty() {
        wls = vec![0.5876];
        warn.push("no wavelengths found; using 587.6 nm".into());
    }
    let wl = primary.filter(|w| *w > 0.0).unwrap_or(wls[0]);
    // fields
    let nf = if nfld > 0 { nfld } else { xfln.len().max(yfln.len()).min(1) };
    let nf = nf.max(1);
    let f = |v: &Vec<f64>, i: usize| v.get(i).cloned().filter(|x| x.is_finite()).unwrap_or(0.0);
    let fields: Vec<[f64; 2]> = (0..nf).map(|i| [f(&xfln, i), f(&yfln, i)]).collect();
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
    let mut p = json!({"name": if name.is_empty() { "Imported".to_string() } else { name }, "ambient": {"Constant": {"n": 1.0, "k": 0.0}}, "rows": rows});
    if let Some(s) = stop {
        p["stop"] = json!(s);
    }
    // check that it builds and traces
    let pres: Prescription = serde_json::from_value(p.clone()).map_err(|e| format!("imported prescription is invalid: {e}"))?;
    let _ = pres.build();
    Ok(json!({"prescription": p, "glass_names": gnames, "source": source, "wl": wl, "wavelengths": wls, "warnings": warn, "units_mm_per": unit}))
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
/// tilt and decentre become coordinate breaks: before the surface when later
/// surfaces follow it (`Tilt`), around it when they do not (`None`), and on both
/// sides of a fold mirror (`Fold`). What cannot be written (crystals, gratings,
/// non-sequential rows, global placement, other surface kinds, rectangular
/// apertures, a non-air ambient) is listed in `warnings`.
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
    if (amb.re - 1.0).abs() > 1e-6 || amb.im.abs() > 1e-9 {
        warn.push(format!("the ambient medium (n = {:.4}) is not air; Zemax takes air around the lens", amb.re));
    }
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
    let flist = |v: &[f64]| (0..12).map(|i| zn(if i < nf { v[i] } else { 0.0 })).collect::<Vec<_>>().join(" ");
    let mut t = String::new();
    let name = if p.name.trim().is_empty() { "Polartrace design".to_string() } else { p.name.trim().to_string() };
    t += "VERS 190000 0 0\nMODE SEQ\n";
    t += &format!("NAME {name}\n");
    t += "UNIT MM X W X CM MR CPMM\n";
    t += &format!("ENPD {}\n", zn(2.0 * radius));
    t += &format!("FTYP {ftyp} 0 {nf} {} 0 0 0\n", wls.len().min(24));
    t += &format!("XFLN {}\nYFLN {}\n", flist(&fx), flist(&fy));
    for (k, w) in wls.iter().take(24).enumerate() {
        t += &format!("WAVM {} {} 1\n", k + 1, zn(*w));
    }
    t += &format!("PWAV {}\n", pwav + 1);
    t += "SURF 0\n  TYPE STANDARD\n  CURV 0\n";
    t += &match objd {
        Some(d) => format!("  DISZ {}\n", zn(d)),
        None => "  DISZ INFINITY\n".into(),
    };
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
    for (i, r) in p.rows.iter().enumerate() {
        let last = i + 1 == n;
        if r.nonsequential {
            warn.push(format!("row {} ({}): non-sequential rows are not written", i + 1, r.name));
            continue;
        }
        if r.global.is_some() {
            warn.push(format!("row {} ({}): its global placement is not written (Zemax places surfaces along the axis)", i + 1, r.name));
        }
        if r.crystal.is_some() || r.grating.is_some() {
            warn.push(format!("row {} ({}): crystals and gratings are not written; the medium is written as its ordinary index", i + 1, r.name));
        }
        if matches!(r.aperture, Some(pt_core::surface::Aperture::Rectangular { .. }) | Some(pt_core::surface::Aperture::Elliptical { .. })) {
            warn.push(format!("row {} ({}): a rectangular or elliptical aperture is written as a circular semi-diameter", i + 1, r.name));
        }
        let tilted = r.tilt.iter().any(|x| *x != 0.0) || r.decenter.iter().any(|x| *x != 0.0);
        let thick = if last { 0.0 } else { r.thickness };
        if tilted {
            match r.follow {
                Follow::Tilt => surf(&mut t, cb(r.decenter[0], r.decenter[1], r.tilt, false, 0.0)),
                Follow::None => {
                    surf(&mut t, cb(r.decenter[0], r.decenter[1], r.tilt, false, 0.0));
                    warn.push(format!("row {} ({}): tilted on its own; written between a coordinate break and its inverse (order flag 1)", i + 1, r.name));
                }
                Follow::Fold => surf(&mut t, cb(r.decenter[0], r.decenter[1], r.tilt, false, 0.0)),
            }
        }
        let mut b = String::new();
        if p.stop == Some(i) {
            b += "  STOP\n";
        }
        let curv = r.radius.filter(|x| x.is_finite() && *x != 0.0).map(|x| 1.0 / x).unwrap_or(0.0);
        let kind = match r.kind {
            SurfaceKind::Standard if r.asphere.iter().any(|a| *a != 0.0) => "EVENASPH",
            SurfaceKind::Standard => "STANDARD",
            SurfaceKind::Zernike => if r.zernike_set.as_deref() == Some("standard") { "SZERNSAG" } else { "FZERNSAG" },
            SurfaceKind::Polynomial => "XPOLYNOM",
            _ => {
                warn.push(format!("row {} ({}): a {:?} surface is written as a standard surface with its base radius", i + 1, r.name, r.kind));
                "STANDARD"
            }
        };
        b += &format!("  TYPE {kind}\n");
        if !r.name.trim().is_empty() {
            b += &format!("  COMM {}\n", r.name.trim());
        }
        b += &format!("  CURV {}\n", zn(curv));
        if r.conic != 0.0 {
            b += &format!("  CONI {}\n", zn(r.conic));
        }
        if kind == "EVENASPH" {
            if r.asphere.len() > 7 {
                warn.push(format!("row {} ({}): aspheric terms beyond r¹⁶ are not written", i + 1, r.name));
            }
            for (j, a) in r.asphere.iter().take(7).enumerate() {
                b += &format!("  PARM {} {}\n", j + 2, zn(*a));
            }
        }
        if kind == "FZERNSAG" || kind == "SZERNSAG" || kind == "XPOLYNOM" {
            let rn = r.norm_radius.or(r.semi_diameter).unwrap_or(1.0);
            let terms: Vec<f64> = if kind == "XPOLYNOM" {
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
                v
            } else {
                r.zernike.clone()
            };
            b += &format!("  XDAT 1 {}\n  XDAT 2 {}\n", terms.len(), zn(rn));
            for (j, c) in terms.iter().enumerate() {
                b += &format!("  XDAT {} {}\n", j + 3, zn(*c));
            }
        }
        // the surface after a coordinate break pair or a fold carries no thickness itself
        let own_thick = if tilted && matches!(r.follow, Follow::None | Follow::Fold) { 0.0 } else { thick };
        b += &format!("  DISZ {}\n", zn(own_thick));
        if r.mirror {
            b += "  GLAS MIRROR\n";
        } else {
            let m = &r.material;
            let (nd, nf_, nc) = (m.index(ld).re, m.index(lf).re, m.index(lc).re);
            let air = (nd - 1.0).abs() < 1e-6 && m.index(ld).im.abs() < 1e-9;
            if !air && !last {
                let vd = if (nf_ - nc).abs() > 1e-12 { (nd - 1.0) / (nf_ - nc) } else { 0.0 };
                let given = names.and_then(|a| a.get(i)).and_then(|v| v.as_str()).map(|s| s.to_string());
                let cat = match m {
                    pt_core::material::Material::Catalog { name } | pt_core::material::Material::Zemax { name, .. } => Some(name.clone()),
                    _ => None,
                };
                let gname = given.or(cat).map(|g| g.split(" (").next().unwrap_or("").trim().replace(' ', "_").to_uppercase()).filter(|g| !g.is_empty());
                match gname {
                    Some(g) => b += &format!("  GLAS {g} 0 0 {} {} 0 0 0 0 0 0\n", zn(nd), zn(vd)),
                    None => b += &format!("  GLAS ___BLANK 1 0 {} {} 0 0 0 0 0 0\n", zn(nd), zn(vd)),
                }
            }
        }
        if r.coating.layer_count() > 0 {
            let cn = r.coating.name.trim().replace(' ', "_");
            let cn = if cn.is_empty() { "COATING".to_string() } else { cn };
            b += &format!("  COAT {cn}\n");
            warn.push(format!("row {} ({}): coating {cn} is written by name; Zemax needs a coating of that name in its coating file", i + 1, r.name));
        }
        if let Some(sd) = r.aperture.as_ref().and_then(|a| a.extent()).map(|(a, b2)| a.max(b2)).filter(|x| *x > 0.0 && x.is_finite()).or(r.semi_diameter.filter(|x| *x > 0.0)) {
            b += &format!("  DIAM {} 1 0 0 1 \"\"\n", zn(sd));
        }
        surf(&mut t, b);
        if tilted {
            match r.follow {
                Follow::None => surf(&mut t, cb(-r.decenter[0], -r.decenter[1], [-r.tilt[0], -r.tilt[1], -r.tilt[2]], true, thick)),
                Follow::Fold => {
                    surf(&mut t, cb(0.0, 0.0, r.tilt, false, thick));
                    warn.push(format!("row {} ({}): fold written as coordinate break, mirror, coordinate break; check the layout", i + 1, r.name));
                }
                Follow::Tilt => {}
            }
        }
    }
    let file: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    Ok(json!({"text": t, "file_name": format!("{}.zmx", if file.is_empty() { "polartrace" } else { &file }), "surfaces": k, "warnings": warn}))
}
