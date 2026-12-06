//! Validation of the embedded refractiveindex.info database (RII-1 … RII-6).
use pt_core::material::Material;
use pt_core::riidb;
use serde_json::{json, Value};

fn call(r: &Value) -> Result<Value, String> {
    crate::run_value(r)
}

pub fn validation(rep: &mut pt_core::validation::Report) {
    let g = "Material database (refractiveindex.info)";
    let ix = riidb::index();

    // RII-1: integrity of the whole embedded database
    {
        let (mut pages, mut tables, mut values, mut unsorted, mut bad_n) = (0usize, 0usize, 0usize, 0usize, 0usize);
        let mut first_bad = String::new();
        let (mut nonpos, mut negk): (Vec<String>, Vec<String>) = (vec![], vec![]);
        for s in &ix.shelves {
            for b in &s.books {
                for p in &b.pages {
                    pages += 1;
                    let key = format!("{}/{}/{}", s.id, b.id, p.id);
                    let f = &ix.files[p.file];
                    for bl in &f.blocks {
                        if bl.ty.starts_with("tabulated") {
                            let c = riidb::table_columns(bl);
                            if !c.iter().all(|col| col.len() == bl.rows.unwrap_or(0) && col.iter().all(|v| v.is_finite())) {
                                bad_n += 1;
                            }
                            if c[0].windows(2).any(|w| w[1] < w[0]) {
                                unsorted += 1;
                            }
                        }
                    }
                    if !riidb::file_has_n(f) {
                        continue;
                    }
                    let (a, z) = riidb::page_range(&key).unwrap_or((0.4, 0.8));
                    let m = Material::rii_db(&key);
                    let (mut neg_n, mut neg_k) = (false, false);
                    for t in [0.0, 0.137, 0.5, 0.731, 1.0] {
                        let n = m.index(a + (z - a) * t);
                        if !(n.re.is_finite() && n.im.is_finite()) {
                            bad_n += 1;
                            if first_bad.is_empty() {
                                first_bad = key.clone();
                            }
                        }
                        neg_n |= n.re <= 0.0;
                        neg_k |= n.im < 0.0;
                    }
                    if neg_n {
                        nonpos.push(key.clone());
                    }
                    if neg_k {
                        negk.push(key.clone());
                    }
                }
            }
        }
        for f in &ix.files {
            for bl in &f.blocks {
                if bl.ty.starts_with("tabulated") {
                    tables += 1;
                    values += bl.rows.unwrap_or(0) * if bl.ty == "tabulated nk" { 3 } else { 2 };
                }
            }
        }
        let want_values = ix.stats["values"].as_u64().unwrap_or(0) as usize;
        let want_pages = ix.stats["pages"].as_u64().unwrap_or(0) as usize;
        let fails = bad_n + unsorted + (values != want_values) as usize + (pages != want_pages) as usize;
        rep.add("RII-1", g, &format!("Every page of the embedded database ({} pages, {} tables, {} tabulated values, commit {}): decoded, wavelength-ordered, and the complex index evaluated at both ends of its stated range and three points inside", pages, tables, values, &ix.commit[..ix.commit.len().min(8)]),
            "Lossless decoding (checked value by value against the source YAML when the database is built; the engines agree with their YAML importer on all pages); a finite complex index wherever the page gives n", "failures", 0.0, fails as f64, 0.5,
            &format!("{} pages give only k (no n) and are excluded from tracing with a clear error. As published, {} pages reach n ≤ 0 in their range (negative-index metamaterials, formulas extrapolated to the end of an absorption table: {}), refused for refraction; {} contain slightly negative k (measurement noise near zero absorption: {}), used as published with a warning.{}",
                ix.files.iter().filter(|f| !riidb::file_has_n(f)).count(), nonpos.len(), nonpos.iter().take(3).cloned().collect::<Vec<_>>().join(", "), negk.len(), negk.iter().take(3).cloned().collect::<Vec<_>>().join(", "),
                if first_bad.is_empty() { String::new() } else { format!(" First failure: {first_bad}") }));
    }

    // RII-2: literature indices
    {
        // (page, λ µm, published value, decimals published, label): compared to half a unit of the last published digit
        let cases: [(&str, f64, f64, i32, &str); 7] = [
            ("main/SiO2/Malitson", 0.5893, 1.4584, 4, "fused silica n_D"),
            ("main/SiO2/Malitson", 0.546074, 1.46008, 5, "fused silica n_e (Hg)"),
            ("main/CaF2/Malitson", 0.5893, 1.4338, 4, "CaF₂ n_D"),
            ("main/Al2O3/Malitson-o", 0.5893, 1.768, 3, "sapphire n_o"),
            ("main/Al2O3/Malitson-e", 0.5893, 1.760, 3, "sapphire n_e"),
            ("main/H2O/Hale", 0.6, 1.332, 3, "water, 25 °C"),
            ("specs/SCHOTT-optical/N-BK7", 0.5875618, 1.51680, 5, "N-BK7 n_d"),
        ];
        let mut worst = 0.0f64;
        let mut note = vec![];
        for (p, wl, want, dec, what) in cases {
            let n = Material::rii_db(p).index(wl).re;
            worst = worst.max((n - want).abs() / (0.5 * 10f64.powi(-dec)));
            note.push(format!("{what} {n:.5}"));
        }
        rep.add("RII-2", g, "Database refractive indices of standard materials at standard lines: fused silica (Malitson 1965) at 589.3 and 546.1 nm, CaF₂ (Malitson 1963), sapphire ordinary and extraordinary (Malitson & Dodge 1972), water (Hale & Querry 1973) at 0.6 µm, SCHOTT N-BK7",
            "Published values, to the digits published: silica n_D = 1.4584, n_e = 1.46008; CaF₂ n_D = 1.4338; sapphire n_o = 1.768, n_e = 1.760; water 1.332; N-BK7 n_d = 1.51680 (Malitson, J. Opt. Soc. Am. 55, 1205 (1965); Appl. Opt. 2, 1103 (1963); Malitson & Dodge, JOSA 62, 1405 (1972); Hale & Querry, Appl. Opt. 12, 555 (1973); SCHOTT datasheet)",
            "max |Δn| / (½ unit of the last published digit)", 0.0, worst, 1.0, &note.join(", "));
    }

    // RII-3: the database's SCHOTT glasses equal the built-in catalogue
    {
        let mut worst = 0.0f64;
        for name in ["N-BK7", "N-SF11", "N-SK16", "N-F2"] {
            let db = Material::rii_db(&format!("specs/SCHOTT-optical/{name}"));
            let bi = Material::named(name);
            for i in 0..=60 {
                let wl = 0.4 + 0.6 * i as f64 / 60.0;
                worst = worst.max((db.index(wl).re - bi.index(wl).re).abs());
            }
        }
        rep.add("RII-3", g, "SCHOTT N-BK7, N-SF11, N-SK16 and N-F2 from the database against the built-in catalogue, 0.4–1.0 µm", "The same Sellmeier coefficients (SCHOTT datasheets): identical index to rounding", "max |Δn|", 0.0, worst, 1e-12, "The database glasses add k from the datasheet's internal transmittance.");
    }

    // RII-4: a database metal in the thin-film solver
    {
        let ag = json!({"RiiDb": {"page": "main/Ag/Johnson"}});
        let r = call(&json!({"cmd": "coating_scan", "coating": {"name": "bare", "items": []}, "n_in": {"Constant": {"n": 1.0, "k": 0.0}}, "n_out": ag, "scan": "wavelength", "from": 0.4, "to": 0.8, "steps": 8, "aoi_deg": 0.0}));
        let (mut worst, mut note) = (f64::NAN, String::new());
        if let Ok(r) = r {
            worst = 0.0;
            let m = Material::rii_db("main/Ag/Johnson");
            for (i, rs) in r["rs"].as_array().cloned().unwrap_or_default().iter().enumerate() {
                let wl = 0.4 + 0.4 * i as f64 / 8.0;
                let z = m.index(wl);
                let want = ((z.re - 1.0).powi(2) + z.im * z.im) / ((z.re + 1.0).powi(2) + z.im * z.im);
                worst = worst.max((rs.as_f64().unwrap_or(f64::NAN) - want).abs());
                if i == 4 {
                    note = format!("R(600 nm) = {:.4}", want);
                }
            }
        }
        rep.add("RII-4", g, "Bare silver (Johnson & Christy 1972, from the database) at normal incidence, 0.4–0.8 µm, through the thin-film solver", "R = ((n − 1)² + k²)/((n + 1)² + k²) with the tabulated n, k (Born & Wolf §14.2)", "max |ΔR|", 0.0, worst, 1e-12, &note);
    }

    // RII-5: a table that is not in wavelength order in the source
    {
        let n = Material::rii_db("main/CaMg_CO3_2/Querry-o").index(2.5);
        rep.add("RII-5", g, "Dolomite, ordinary ray (Querry 1987) at 2.5 µm: its source table lists 3.1546 µm first, ahead of the 2.5 µm row", "The tabulated row (n, k) = (1.578, 0.000); the table must be put in wavelength order before interpolating (the YAML importer read 1.558 before 0.28)", "|Δn| + |Δk|", 0.0, (n.re - 1.578).abs() + n.im.abs(), 1e-12,
            &format!("n = {}, k = {}", n.re, n.im));
    }

    // RII-7: Zemax import resolves supplier glasses from the database
    {
        let zmx = "VERS 140000\nUNIT MM X W X CM MR CPMM\nWAVM 1 0.5876 1\nSURF 0\n  TYPE STANDARD\n  CURV 0\n  DISZ INFINITY\nSURF 1\n  STOP\n  TYPE STANDARD\n  CURV 0.016\n  DISZ 4\n  GLAS S-LAH79 0 0 2.0033 28.27\n  DIAM 10\nSURF 2\n  TYPE STANDARD\n  CURV -0.004\n  DISZ 3\n  GLAS N-SF57 0 0 1.84666 23.78\n  DIAM 10\nSURF 3\n  TYPE STANDARD\n  CURV 0\n  DISZ 50\n  GLAS H-ZF7LA 0 0 1.80518 25.46\n  DIAM 10\nSURF 4\n  TYPE STANDARD\n  CURV 0\n  DISZ 0\n";
        let (mut worst, mut miss, mut note) = (0.0f64, 0, vec![]);
        match call(&json!({"cmd": "import_zmx", "text": zmx})) {
            Ok(r) => {
                for (i, nd) in [(0usize, 2.0033), (1, 1.84666), (2, 1.80518)] {
                    let mv = &r["prescription"]["rows"][i]["material"];
                    match mv["RiiDb"]["page"].as_str() {
                        Some(pg) => {
                            let n = Material::rii_db(pg).index(0.5875618).re;
                            worst = worst.max((n - nd).abs());
                            note.push(format!("{pg}: n_d = {n:.5}"));
                        }
                        None => miss += 1,
                    }
                }
            }
            Err(e) => {
                miss = 3;
                note.push(e);
            }
        }
        rep.add("RII-7", g, "Zemax import of a lens in OHARA S-LAH79, SCHOTT N-SF57 and CDGM H-ZF7LA with no glass catalogue loaded", "Each glass is found among the supplier data of the database, and its n_d equals the supplier datasheet value on the GLAS line (2.0033, 1.84666, 1.80518) to the datasheet's rounding", "max |Δn_d| (+1 per glass not found)", 0.0, worst + miss as f64, 5e-5, &note.join("; "));
    }

    // RII-6: warnings and errors
    {
        let mut fails = 0;
        let pr = |m: Value| json!({"name": "w", "ambient": {"Catalog": {"name": "AIR"}}, "rows": [
            {"name": "", "radius": 50.0, "thickness": 3.0, "material": m, "semi_diameter": 5.0},
            {"name": "", "radius": null, "thickness": 50.0, "material": {"Catalog": {"name": "AIR"}}, "semi_diameter": 5.0},
            {"name": "", "radius": null, "thickness": 0.0, "material": {"Catalog": {"name": "AIR"}}, "semi_diameter": null}]});
        let w = call(&json!({"cmd": "first_order", "prescription": pr(json!({"RiiDb": {"page": "main/SiO2/Malitson"}})), "wl": 7.0}));
        if !w.as_ref().map(|v| v["warnings"].as_array().map(|a| a.iter().any(|x| x.as_str().unwrap_or("").contains("outside its data range"))).unwrap_or(false)).unwrap_or(false) {
            fails += 1;
        }
        let ok = call(&json!({"cmd": "first_order", "prescription": pr(json!({"RiiDb": {"page": "main/SiO2/Malitson"}})), "wl": 0.55}));
        if ok.as_ref().map(|v| v.get("warnings").is_some()).unwrap_or(true) {
            fails += 1;
        }
        let e = call(&json!({"cmd": "first_order", "prescription": pr(json!({"RiiDb": {"page": "other/Kapton/Philipp"}})), "wl": 0.25}));
        if !e.as_ref().err().map(|s| s.contains("only the extinction coefficient")).unwrap_or(false) {
            fails += 1;
        }
        let u = call(&json!({"cmd": "first_order", "prescription": pr(json!({"RiiDb": {"page": "main/SiO2/NoSuchPage"}})), "wl": 0.55}));
        if !u.as_ref().err().map(|s| s.contains("not in the embedded database")).unwrap_or(false) {
            fails += 1;
        }
        rep.add("RII-6", g, "Fused silica (fitted 0.21–6.7 µm) used at 7 µm and at 0.55 µm; a page that gives only k (Kapton, Philipp); a page id that does not exist", "A warning outside the data range and none inside it; a clear error for the k-only page and for the unknown id", "failures", 0.0, fails as f64, 0.5, "");
    }
}
