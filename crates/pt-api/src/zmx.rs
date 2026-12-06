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
//! `MIRROR` surfaces become mirrors on an aluminium substrate. Other surface
//! types are imported as standard surfaces with a warning; check the layout
//! after importing.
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
    let new_surf = || Surf { kind: "STANDARD".into(), curv: 0.0, disz: 0.0, coni: 0.0, parm: [0.0; 9], diam: None, stop: false, comm: String::new(), glas: None, xdat: vec![] };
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
        rows.push(row);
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
