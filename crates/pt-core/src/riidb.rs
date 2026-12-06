//! The embedded refractiveindex.info database (catalog-nk.yml, CC0).
//!
//! `data/riidb-index.bin` and `data/riidb-num.bin` are written by
//! `tools/riidb_build.py` (see there for the format). Both are inflated on the
//! first use only; each page is decoded once and cached, and a material that
//! names a page ([`crate::material::Material::RiiDb`]) keeps its own copy, so
//! tracing never takes a lock.
use crate::material::RiiData;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

static INDEX_Z: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/riidb-index.bin"));
static NUM_Z: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/riidb-num.bin"));

#[derive(Deserialize, Debug)]
pub struct Index {
    pub source: String,
    pub url: String,
    pub commit: String,
    pub license: String,
    pub stats: Value,
    pub shelves: Vec<Shelf>,
    pub files: Vec<FileRec>,
}
#[derive(Deserialize, Debug)]
pub struct Shelf {
    pub id: String,
    pub name: String,
    pub books: Vec<Book>,
}
#[derive(Deserialize, Debug)]
pub struct Book {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub group: Option<String>,
    pub pages: Vec<Page>,
}
#[derive(Deserialize, Debug)]
pub struct Page {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub group: Option<String>,
    pub file: usize,
}
#[derive(Deserialize, Debug)]
pub struct FileRec {
    pub path: String,
    pub blocks: Vec<Block>,
    #[serde(default)]
    pub refs: Option<String>,
    #[serde(default)]
    pub comments: Option<String>,
    #[serde(default)]
    pub conditions: Option<Value>,
    #[serde(default)]
    pub properties: Option<Value>,
}
#[derive(Deserialize, Debug)]
pub struct Block {
    #[serde(rename = "type")]
    pub ty: String,
    #[serde(default)]
    pub coeffs: Option<String>,
    #[serde(default)]
    pub range: Option<Value>,
    #[serde(default)]
    pub rows: Option<usize>,
    #[serde(default)]
    pub off: Option<usize>,
}

fn inflate(z: &[u8]) -> Vec<u8> {
    miniz_oxide::inflate::decompress_to_vec(z).expect("embedded refractiveindex.info database is corrupt")
}

/// The database index (inflated and parsed on first use).
pub fn index() -> &'static Index {
    static I: OnceLock<Index> = OnceLock::new();
    I.get_or_init(|| serde_json::from_slice(&inflate(INDEX_Z)).expect("embedded refractiveindex.info index is corrupt"))
}
fn numbers() -> &'static [u8] {
    static N: OnceLock<Vec<u8>> = OnceLock::new();
    N.get_or_init(|| inflate(NUM_Z))
}
/// `shelf/book/page` → (shelf, book, page) indices.
fn keys() -> &'static HashMap<String, (usize, usize, usize)> {
    static K: OnceLock<HashMap<String, (usize, usize, usize)>> = OnceLock::new();
    K.get_or_init(|| {
        let mut m = HashMap::new();
        for (si, s) in index().shelves.iter().enumerate() {
            for (bi, b) in s.books.iter().enumerate() {
                for (pi, p) in b.pages.iter().enumerate() {
                    m.entry(format!("{}/{}/{}", s.id, b.id, p.id)).or_insert((si, bi, pi));
                }
            }
        }
        m
    })
}

/// Look a page up by its `shelf/book/page` id (case-sensitive, as in the catalogue).
pub fn find(page: &str) -> Option<(&'static Shelf, &'static Book, &'static Page)> {
    let &(si, bi, pi) = keys().get(page)?;
    let s = &index().shelves[si];
    let b = &s.books[bi];
    Some((s, b, &b.pages[pi]))
}

fn rd(buf: &[u8], pos: &mut usize) -> i64 {
    let (mut x, mut sh) = (0u64, 0u32);
    loop {
        let b = buf[*pos];
        *pos += 1;
        x |= ((b & 127) as u64) << sh;
        sh += 7;
        if b & 128 == 0 {
            break;
        }
    }
    if x & 1 == 0 { (x >> 1) as i64 } else { -(((x + 1) >> 1) as i64) }
}

/// Decode one tabulated block into its columns (exact: each value is the
/// decimal `m·10^e` written in the source, parsed with correct rounding).
pub fn table_columns(b: &Block) -> Vec<Vec<f64>> {
    let nc = match b.ty.as_str() {
        "tabulated nk" => 3,
        _ => 2,
    };
    let rows = b.rows.unwrap_or(0);
    let buf = numbers();
    let mut pos = b.off.unwrap_or(0);
    let mut cols = Vec::with_capacity(nc);
    let mut des = vec![0i64; rows];
    for _ in 0..nc {
        for d in des.iter_mut() {
            *d = rd(buf, &mut pos);
        }
        let (mut pe, mut pm) = (0i64, 0i64);
        let mut col = Vec::with_capacity(rows);
        for d in &des {
            let dm = rd(buf, &mut pos);
            let e = pe + d;
            let m = if e == pe { pm + dm } else { dm };
            col.push(format!("{m}e{e}").parse::<f64>().unwrap_or(f64::NAN));
            pe = e;
            pm = m;
        }
        cols.push(col);
    }
    cols
}

fn nums(s: &str) -> Vec<f64> {
    s.split_whitespace().filter_map(|x| x.parse().ok()).collect()
}

/// The dispersion data of a file, as [`RiiData`] blocks (the same as reading
/// the source YAML with [`crate::material::Material::from_rii_yaml`]).
pub fn file_data(f: &FileRec) -> Result<Vec<RiiData>, String> {
    let mut out = vec![];
    for b in &f.blocks {
        if let Some(k) = b.ty.strip_prefix("formula ") {
            let kind: u8 = k.trim().parse().map_err(|_| format!("bad formula '{}'", b.ty))?;
            let range = b.range.as_ref().and_then(|r| r.as_str()).map(nums).and_then(|v| if v.len() == 2 { Some((v[0], v[1])) } else { None });
            out.push(RiiData::Formula { kind, coeffs: nums(b.coeffs.as_deref().unwrap_or("")), range });
        } else {
            let c = table_columns(b);
            let wl = c[0].clone();
            let (n, k) = match b.ty.as_str() {
                "tabulated nk" => (c[1].clone(), c[2].clone()),
                "tabulated n" => (c[1].clone(), vec![]),
                "tabulated k" => (vec![], c[1].clone()),
                t => return Err(format!("unsupported table '{t}'")),
            };
            out.push(RiiData::Table { wl, n, k });
        }
    }
    Ok(out)
}

/// The dispersion data of a page, decoded once and cached.
pub fn page_data(page: &str) -> Result<Arc<Vec<RiiData>>, String> {
    static C: OnceLock<Mutex<HashMap<usize, Arc<Vec<RiiData>>>>> = OnceLock::new();
    let (_, _, p) = find(page).ok_or_else(|| format!("refractiveindex.info page '{page}' is not in the embedded database (ids are shelf/book/page, e.g. main/SiO2/Malitson)"))?;
    let c = C.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(d) = c.lock().unwrap().get(&p.file) {
        return Ok(d.clone());
    }
    let d = Arc::new(file_data(&index().files[p.file])?);
    c.lock().unwrap().insert(p.file, d.clone());
    Ok(d)
}

/// Does a file give the real index (a formula, or an `nk` / `n` table)? A few
/// pages give only the extinction coefficient.
pub fn file_has_n(f: &FileRec) -> bool {
    f.blocks.iter().any(|b| b.ty != "tabulated k")
}

/// Wavelength range (µm) over which every block of a page has data or a
/// stated formula range; `None` for a formula without one.
pub fn page_range(page: &str) -> Option<(f64, f64)> {
    let (_, _, p) = find(page)?;
    let mut r: Option<(f64, f64)> = None;
    for b in &index().files[p.file].blocks {
        let br = match &b.range {
            Some(Value::String(s)) => {
                let v = nums(s);
                if v.len() == 2 { Some((v[0], v[1])) } else { None }
            }
            Some(Value::Array(a)) if a.len() == 2 => Some((a[0].as_f64()?, a[1].as_f64()?)),
            _ => None,
        };
        if let Some((a, b)) = br {
            r = Some(match r {
                None => (a, b),
                Some((x, y)) => (x.max(a), y.min(b)),
            });
        }
    }
    r
}

/// Description of a page: names, references, comments, conditions, ranges and blocks.
pub fn page_info(page: &str, with_data: bool) -> Result<Value, String> {
    let (s, b, p) = find(page).ok_or_else(|| format!("refractiveindex.info page '{page}' is not in the embedded database"))?;
    let f = &index().files[p.file];
    let mut blocks = vec![];
    for bl in &f.blocks {
        let mut o = json!({ "type": bl.ty });
        if let Some(cf) = &bl.coeffs {
            o["coefficients"] = json!(nums(cf));
        }
        if let Some(r) = &bl.range {
            o["range"] = match r {
                Value::String(s) => json!(nums(s)),
                v => v.clone(),
            };
        }
        if let Some(n) = bl.rows {
            o["rows"] = json!(n);
        }
        if with_data && bl.ty.starts_with("tabulated") {
            o["data"] = json!(table_columns(bl));
        }
        blocks.push(o);
    }
    let range = page_range(page);
    Ok(json!({
        "page": page, "shelf": s.name, "book": b.name, "book_group": b.group, "name": p.name, "group": p.group,
        "file": f.path, "references": f.refs, "comments": f.comments, "conditions": f.conditions, "properties": f.properties,
        "range_um": range.map(|(a, b)| vec![a, b]), "blocks": blocks,
        "has_k": f.blocks.iter().any(|b| b.ty == "tabulated nk" || b.ty == "tabulated k"),
        "has_n": file_has_n(f),
    }))
}

/// Catalogue listing. With `query`, the pages whose shelf, book or page name
/// or id contain every word of it (case-insensitive), at most `limit`.
pub fn catalog(query: Option<&str>, shelf: Option<&str>, limit: usize) -> Value {
    let ix = index();
    let words: Vec<String> = query.unwrap_or("").to_lowercase().split_whitespace().map(|s| s.to_string()).collect();
    if words.is_empty() && shelf.is_none() {
        let shelves: Vec<Value> = ix
            .shelves
            .iter()
            .map(|s| {
                json!({ "id": s.id, "name": s.name, "books": s.books.iter().map(|b| json!({ "id": b.id, "name": b.name, "group": b.group,
                    "pages": b.pages.iter().map(|p| json!({ "id": p.id, "name": p.name, "group": p.group })).collect::<Vec<_>>() })).collect::<Vec<_>>() })
            })
            .collect();
        return json!({ "source": ix.source, "url": ix.url, "commit": ix.commit, "license": ix.license, "stats": ix.stats, "shelves": shelves });
    }
    let mut hits = vec![];
    let mut seen = std::collections::HashSet::new();
    let mut total = 0usize;
    for s in &ix.shelves {
        if let Some(sf) = shelf {
            if s.id != sf {
                continue;
            }
        }
        for b in &s.books {
            for p in &b.pages {
                let hay = format!("{} {} {} {} {} {} {} {}", s.id, s.name, b.id, b.name, b.group.as_deref().unwrap_or(""), p.id, p.name, p.group.as_deref().unwrap_or("")).to_lowercase();
                let key = format!("{}/{}/{}", s.id, b.id, p.id);
                if words.iter().all(|w| hay.contains(w.as_str())) && seen.insert(key.clone()) {
                    total += 1;
                    if hits.len() < limit {
                        let r = page_range(&key);
                        hits.push(json!({ "page": key, "shelf": s.name, "book": b.name, "name": p.name, "group": p.group, "range_um": r.map(|(a, b)| vec![a, b]), "has_n": file_has_n(&ix.files[p.file]) }));
                    }
                }
            }
        }
    }
    json!({ "source": ix.source, "commit": ix.commit, "query": query, "matches": total, "pages": hits })
}

/// A glass of a supplier catalogue (the `specs` shelf) by name, for importers:
/// a page whose id or name equals `name` (case-insensitive) and that gives n.
/// With several suppliers, the one closest to `nd` at 587.5618 nm (if `nd` > 1),
/// else the first in catalogue order. Returns (page id, book name).
pub fn find_glass(name: &str, nd: f64) -> Option<(String, String)> {
    let up = name.to_uppercase();
    let ix = index();
    let mut best: Option<(f64, String, String)> = None;
    for s in ix.shelves.iter().filter(|s| s.id == "specs") {
        for b in &s.books {
            for p in &b.pages {
                if p.id.to_uppercase() != up && p.name.to_uppercase() != up {
                    continue;
                }
                if !file_has_n(&ix.files[p.file]) {
                    continue;
                }
                let key = format!("{}/{}/{}", s.id, b.id, p.id);
                let score = if nd > 1.0 { (crate::material::Material::rii_db(&key).index(0.5875618).re - nd).abs() } else { 0.0 };
                if !score.is_finite() {
                    continue;
                }
                if best.as_ref().map(|(bs, _, _)| score < *bs - 1e-12).unwrap_or(true) {
                    best = Some((score, key, b.name.clone()));
                }
            }
        }
    }
    best.map(|(_, k, b)| (k, b))
}
