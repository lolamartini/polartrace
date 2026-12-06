//! Optical materials: dispersion models, a small built-in catalog, and a loader
//! for the RefractiveIndex.info database (YAML files, CC0).
use crate::math::*;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// One dispersion block of a RefractiveIndex.info entry.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub enum RiiData {
    /// `formula N` with its coefficient list.
    Formula { kind: u8, coeffs: Vec<f64>, range: Option<(f64, f64)> },
    /// Tabulated `(λ µm, n, k)`; a column that the table does not have is empty.
    Table { wl: Vec<f64>, n: Vec<f64>, k: Vec<f64> },
}

/// A material: returns complex index `n + iκ` at a vacuum wavelength in µm.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub enum Material {
    /// Wavelength-independent complex index (`k` defaults to 0).
    Constant {
        n: f64,
        #[serde(default)]
        k: f64,
    },
    /// `n² − 1 = Σ B_i λ² / (λ² − C_i)` with `C_i` in µm².
    Sellmeier { b: Vec<f64>, c: Vec<f64> },
    /// `n = A + B/λ² + C/λ⁴`.
    Cauchy { a: f64, b: f64, c: f64 },
    /// Built-in catalog material referenced by name (e.g. `"N-BK7"`).
    Catalog { name: String },
    /// RefractiveIndex.info entry (one or more DATA blocks).
    Rii { name: String, data: Vec<RiiData> },
    /// A page of the embedded refractiveindex.info database, by its
    /// `shelf/book/page` id (e.g. `main/SiO2/Malitson`); see [`crate::riidb`].
    RiiDb {
        page: String,
        #[serde(skip)]
        cache: RiiCache,
    },
    /// Another material with its real index shifted by `dn` at every wavelength
    /// (melt deviations, tolerancing).
    Offset { base: Box<Material>, dn: f64 },
    /// A glass from a Zemax glass catalogue (`.agf`): dispersion formula
    /// `formula` (Zemax numbering 1–13, see [`zemax_formula`]) with its `CD`
    /// coefficients, and an extinction coefficient interpolated from the
    /// catalogue's internal transmittance (`IT` lines) at `k_wl` (µm).
    Zemax {
        name: String,
        formula: u8,
        coeffs: Vec<f64>,
        #[serde(default)]
        k_wl: Vec<f64>,
        #[serde(default)]
        k: Vec<f64>,
        /// Thermal data from the catalogue's `TD` and `ED` lines.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        thermal: Option<ThermalData>,
    },
    /// Another material at a temperature `dt` kelvin from its reference, with
    /// the Schott absolute dn/dT model (see [`ThermalData::dn`]).
    Thermal {
        base: Box<Material>,
        #[serde(default)]
        dt: f64,
        data: ThermalData,
    },
}

fn is_zero(x: &f64) -> bool {
    *x == 0.0
}

/// Thermal data of a glass: Schott dn/dT constants and expansion.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct ThermalData {
    #[serde(default)]
    pub d0: f64,
    #[serde(default)]
    pub d1: f64,
    #[serde(default)]
    pub d2: f64,
    #[serde(default)]
    pub e0: f64,
    #[serde(default)]
    pub e1: f64,
    /// λ_TK (µm).
    #[serde(default)]
    pub ltk: f64,
    /// A plain constant dn/dT (1/K), added to the Schott terms (polymers, liquids, datasheet values).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub dn_dt: f64,
    /// Reference temperature of the index data (°C).
    #[serde(default = "twenty")]
    pub t_ref: f64,
    /// Linear expansion coefficient (1/K).
    #[serde(default)]
    pub cte: f64,
}
fn twenty() -> f64 {
    20.0
}

impl ThermalData {
    /// Change of the absolute index at `dt` kelvin from the reference (Schott TIE-19):
    /// Δn = (n² − 1)/(2n)·(D₀ΔT + D₁ΔT² + D₂ΔT³ + (E₀ΔT + E₁ΔT²)/(λ² − λ_TK²)).
    pub fn dn(&self, n: f64, wl_um: f64, dt: f64) -> f64 {
        let schott = (n * n - 1.0) / (2.0 * n) * (self.d0 * dt + self.d1 * dt * dt + self.d2 * dt * dt * dt + (self.e0 * dt + self.e1 * dt * dt) / (wl_um * wl_um - self.ltk * self.ltk));
        schott + self.dn_dt * dt
    }
}

impl Material {
    pub const fn constant(n: f64) -> Material {
        Material::Constant { n, k: 0.0 }
    }
    pub const fn complex(n: f64, k: f64) -> Material {
        Material::Constant { n, k }
    }
    pub fn named(name: &str) -> Material {
        Material::Catalog { name: name.to_string() }
    }
    pub fn air() -> Material {
        Material::constant(1.0)
    }

    /// Complex refractive index at `wl_um`.
    pub fn index(&self, wl_um: f64) -> C {
        match self {
            Material::Constant { n, k } => c(*n, *k),
            Material::Sellmeier { b, c: cc } => {
                let l2 = wl_um * wl_um;
                let n2 = 1.0 + b.iter().zip(cc).map(|(b, c)| b * l2 / (l2 - c)).sum::<f64>();
                c(n2.sqrt(), 0.0)
            }
            Material::Cauchy { a, b, c: cc } => {
                let l2 = wl_um * wl_um;
                c(a + b / l2 + cc / (l2 * l2), 0.0)
            }
            Material::Catalog { name } => match Material::builtin(name) {
                Some(m) => m.index(wl_um),
                None => c(f64::NAN, 0.0),
            },
            Material::Offset { base, dn } => {
                let b = base.index(wl_um);
                c(b.re + dn, b.im)
            }
            Material::Thermal { base, dt, data } => {
                let b = base.index(wl_um);
                c(b.re + data.dn(b.re, wl_um, *dt), b.im)
            }
            Material::Zemax { formula, coeffs, k_wl, k, .. } => {
                let kk = if k_wl.is_empty() || k.len() != k_wl.len() { 0.0 } else { interp(k_wl, k, wl_um) };
                c(zemax_formula(*formula, coeffs, wl_um), kk)
            }
            Material::Rii { data, .. } => rii_eval(data, wl_um),
            Material::RiiDb { page, cache } => match cache.0.get_or_init(|| crate::riidb::page_data(page).ok()) {
                Some(d) => rii_eval(d, wl_um),
                None => c(f64::NAN, 0.0),
            },
        }
    }

    /// Thermal data of a material, if it has any: catalogue glasses with `TD`
    /// lines, built-in N-BK7 (Schott datasheet), and those wrapped by `Offset`.
    pub fn thermal(&self) -> Option<ThermalData> {
        match self {
            Material::Zemax { thermal, .. } => *thermal,
            Material::Offset { base, .. } => base.thermal(),
            // user thermal data: {"Thermal": {"base": M, "data": {"dn_dt": …, "cte": …}}} (dt 0 = at t_ref)
            Material::Thermal { data, .. } => Some(*data),
            Material::Catalog { name } => match name.to_ascii_uppercase().as_str() {
                "N-BK7" | "BK7" => Some(ThermalData { d0: 1.86e-6, d1: 1.31e-8, d2: -1.37e-11, e0: 4.34e-7, e1: 6.27e-10, ltk: 0.17, dn_dt: 0.0, t_ref: 20.0, cte: 7.1e-6 }),
                _ => None,
            },
            _ => None,
        }
    }

    /// Look up a built-in catalog material by name (case-insensitive).
    pub fn builtin(name: &str) -> Option<Material> {
        let m = match name.to_ascii_uppercase().as_str() {
            "AIR" | "VACUUM" => Material::air(),
            // SCHOTT N-BK7 Sellmeier (datasheet coefficients)
            "N-BK7" | "BK7" => Material::Sellmeier {
                b: vec![1.03961212, 0.231792344, 1.01046945],
                c: vec![0.00600069867, 0.0200179144, 103.560653],
            },
            // Fused silica, Malitson 1965
            "SIO2" | "FUSED_SILICA" | "F_SILICA" => Material::Sellmeier {
                b: vec![0.6961663, 0.4079426, 0.8974794],
                c: vec![0.0684043f64.powi(2), 0.1162414f64.powi(2), 9.896161f64.powi(2)],
            },
            // SCHOTT N-SF11
            "N-SF11" => Material::Sellmeier {
                b: vec![1.73759695, 0.313747346, 1.89878101],
                c: vec![0.013188707, 0.0623068142, 155.23629],
            },
            // SCHOTT N-SK16
            "N-SK16" => Material::Sellmeier {
                b: vec![1.34317774, 0.241144399, 0.994317969],
                c: vec![0.00704687339, 0.0229005, 92.7508526],
            },
            // SCHOTT N-F2
            "N-F2" => Material::Sellmeier {
                b: vec![1.39757037, 0.159201403, 1.2686543],
                c: vec![0.00995906143, 0.0546931752, 119.248346],
            },
            // MgF2 ordinary ray, Dodge 1984
            "MGF2" => Material::Sellmeier {
                b: vec![0.48755108, 0.39875031, 2.3120353],
                c: vec![0.04338408f64.powi(2), 0.09461442f64.powi(2), 23.793604f64.powi(2)],
            },
            // Sapphire ordinary ray, Malitson 1962
            "AL2O3" | "SAPPHIRE" => Material::Sellmeier {
                b: vec![1.4313493, 0.65054713, 5.3414021],
                c: vec![0.0726631f64.powi(2), 0.1193242f64.powi(2), 18.028251f64.powi(2)],
            },
            // Calcite and crystalline (α-)quartz, ordinary and extraordinary rays:
            // G. Ghosh, Opt. Commun. 163, 95 (1999), via RefractiveIndex.info
            // (n² − 1 = A + B₁λ²/(λ² − C₁) + B₂λ²/(λ² − C₂); A as a pole at C = 0).
            "CALCITE-O" => Material::Sellmeier { b: vec![0.73358749, 0.96464345, 1.82831454], c: vec![0.0, 1.94325203e-2, 120.0] },
            "CALCITE-E" => Material::Sellmeier { b: vec![0.35859695, 0.82427830, 0.14429128], c: vec![0.0, 1.06689543e-2, 120.0] },
            "QUARTZ-O" => Material::Sellmeier { b: vec![0.28604141, 1.07044083, 1.10202242], c: vec![0.0, 1.00585997e-2, 100.0] },
            "QUARTZ-E" => Material::Sellmeier { b: vec![0.28851804, 1.09509924, 1.15662475], c: vec![0.0, 1.02101864e-2, 100.0] },
            _ => return None,
        };
        Some(m)
    }

    /// Parse a RefractiveIndex.info YAML entry.
    pub fn from_rii_yaml(name: &str, text: &str) -> Result<Material, String> {
        let data = parse_rii(text)?;
        if data.is_empty() {
            return Err("no DATA blocks found".into());
        }
        Ok(Material::Rii { name: name.to_string(), data })
    }

    /// Load a RefractiveIndex.info YAML file from disk. `path` is any file under
    /// the database's `data/` tree, e.g. `database/data/main/SiO2/nk/Malitson.yml`.
    pub fn from_rii_file(path: impl AsRef<Path>) -> Result<Material, String> {
        let p = path.as_ref();
        let text = std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?;
        let name = p.file_stem().and_then(|s| s.to_str()).unwrap_or("rii");
        Self::from_rii_yaml(name, &text)
    }
}

/// Cached dispersion data of a [`Material::RiiDb`] page: filled on the first
/// evaluation, cloned with the material, ignored by comparison and serialisation.
#[derive(Clone, Default)]
pub struct RiiCache(pub std::sync::OnceLock<Option<std::sync::Arc<Vec<RiiData>>>>);
impl PartialEq for RiiCache {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}
impl std::fmt::Debug for RiiCache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RiiCache")
    }
}
impl Material {
    /// A page of the embedded refractiveindex.info database.
    pub fn rii_db(page: &str) -> Material {
        Material::RiiDb { page: page.to_string(), cache: RiiCache::default() }
    }
}

/// Complex index of RefractiveIndex.info blocks: the last block giving n
/// wins, k comes from a table (0 if none); tables are clamped at their ends.
pub fn rii_eval(data: &[RiiData], wl_um: f64) -> C {
    let mut n = f64::NAN;
    let mut k = 0.0;
    for d in data {
        match d {
            RiiData::Formula { kind, coeffs, .. } => n = rii_formula(*kind, coeffs, wl_um),
            RiiData::Table { wl, n: tn, k: tk } => {
                if tn.len() == wl.len() && !tn.is_empty() {
                    n = interp(wl, tn, wl_um);
                }
                if tk.len() == wl.len() && !tk.is_empty() {
                    k = interp(wl, tk, wl_um);
                }
            }
        }
    }
    c(n, k)
}

fn interp(x: &[f64], y: &[f64], xq: f64) -> f64 {
    if x.is_empty() {
        return f64::NAN;
    }
    if xq <= x[0] {
        return y[0];
    }
    if xq >= x[x.len() - 1] {
        return y[y.len() - 1];
    }
    let i = x.partition_point(|v| *v <= xq);
    let (x0, x1) = (x[i - 1], x[i]);
    let t = (xq - x0) / (x1 - x0);
    y[i - 1] * (1.0 - t) + y[i] * t
}

/// RefractiveIndex.info dispersion formulas 1–9.
pub fn rii_formula(kind: u8, cf: &[f64], l: f64) -> f64 {
    let g = |i: usize| cf.get(i).copied().unwrap_or(0.0);
    let l2 = l * l;
    match kind {
        1 | 2 => {
            let mut n2 = 1.0 + g(0);
            let mut i = 1;
            while i + 1 < cf.len() {
                let d = if kind == 1 { cf[i + 1] * cf[i + 1] } else { cf[i + 1] };
                n2 += cf[i] * l2 / (l2 - d);
                i += 2;
            }
            n2.sqrt()
        }
        3 => {
            let mut n2 = g(0);
            let mut i = 1;
            while i + 1 < cf.len() {
                n2 += cf[i] * l.powf(cf[i + 1]);
                i += 2;
            }
            n2.sqrt()
        }
        4 => {
            let mut n2 = g(0);
            if cf.len() > 4 {
                n2 += g(1) * l.powf(g(2)) / (l2 - g(3).powf(g(4)));
            }
            if cf.len() > 8 {
                n2 += g(5) * l.powf(g(6)) / (l2 - g(7).powf(g(8)));
            }
            let mut i = 9;
            while i + 1 < cf.len() {
                n2 += cf[i] * l.powf(cf[i + 1]);
                i += 2;
            }
            n2.sqrt()
        }
        5 => {
            let mut n = g(0);
            let mut i = 1;
            while i + 1 < cf.len() {
                n += cf[i] * l.powf(cf[i + 1]);
                i += 2;
            }
            n
        }
        6 => {
            let mut n = 1.0 + g(0);
            let mut i = 1;
            while i + 1 < cf.len() {
                n += cf[i] / (cf[i + 1] - 1.0 / l2);
                i += 2;
            }
            n
        }
        7 => {
            let d = l2 - 0.028;
            g(0) + g(1) / d + g(2) / (d * d) + g(3) * l2 + g(4) * l2 * l2 + g(5) * l2 * l2 * l2
        }
        8 => {
            let r = g(0) + g(1) * l2 / (l2 - g(2)) + g(3) * l2;
            ((1.0 + 2.0 * r) / (1.0 - r)).sqrt()
        }
        9 => {
            let n2 = g(0) + g(1) / (l2 - g(2)) + g(3) * (l - g(4)) / ((l - g(4)).powi(2) + g(5));
            n2.sqrt()
        }
        _ => f64::NAN,
    }
}

/// Zemax glass-catalogue dispersion formulas (λ in µm; coefficients in `CD` order):
/// 1 Schott n² = a₀ + a₁λ² + a₂λ⁻² + a₃λ⁻⁴ + a₄λ⁻⁶ + a₅λ⁻⁸;
/// 2 Sellmeier 1 n² − 1 = Σ₃ Kλ²/(λ² − L) (K₁ L₁ K₂ L₂ K₃ L₃);
/// 3 Herzberger n = A + B·L + C·L² + Dλ² + Eλ⁴ + Fλ⁶, L = 1/(λ² − 0.028);
/// 4 Sellmeier 2 n² − 1 = A + B₁λ²/(λ² − λ₁²) + B₂/(λ² − λ₂²);
/// 5 Conrady n = n₀ + A/λ + B/λ^3.5;
/// 6 Sellmeier 3 (four K, L pairs); 7 Handbook of Optics 1 n² = A + B/(λ² − C) − Dλ²;
/// 8 Handbook of Optics 2 n² = A + Bλ²/(λ² − C) − Dλ²;
/// 9 Sellmeier 4 n² = A + Bλ²/(λ² − C) + Dλ²/(λ² − E);
/// 10 Extended n² = a₀ + a₁λ² + a₂λ⁻² + … + a₇λ⁻¹²;
/// 11 Sellmeier 5 (five K, L pairs);
/// 12 Extended 2 n² = a₀ + a₁λ² + a₂λ⁻² + a₃λ⁻⁴ + a₄λ⁻⁶ + a₅λ⁻⁸ + a₆λ⁴ + a₇λ⁶;
/// 13 Extended 3 n² = a₀ + a₁λ² + a₂λ⁴ + a₃λ⁻² + a₄λ⁻⁴ + a₅λ⁻⁶ + a₆λ⁻⁸ + a₇λ⁻¹⁰ + a₈λ⁻¹².
pub fn zemax_formula(kind: u8, cf: &[f64], l: f64) -> f64 {
    let g = |i: usize| cf.get(i).copied().unwrap_or(0.0);
    let l2 = l * l;
    let sell = |pairs: usize| -> f64 {
        let mut n2 = 1.0;
        for j in 0..pairs {
            n2 += g(2 * j) * l2 / (l2 - g(2 * j + 1));
        }
        n2.sqrt()
    };
    // Σ aᵢ λ^pᵢ for the polynomial forms
    let poly = |pw: &[i32]| -> f64 {
        let mut n2 = 0.0;
        for (i, p) in pw.iter().enumerate() {
            n2 += g(i) * l.powi(*p);
        }
        n2.sqrt()
    };
    match kind {
        1 => poly(&[0, 2, -2, -4, -6, -8]),
        2 => sell(3),
        3 => {
            let ll = 1.0 / (l2 - 0.028);
            g(0) + g(1) * ll + g(2) * ll * ll + g(3) * l2 + g(4) * l2 * l2 + g(5) * l2 * l2 * l2
        }
        4 => (1.0 + g(0) + g(1) * l2 / (l2 - g(2) * g(2)) + g(3) / (l2 - g(4) * g(4))).sqrt(),
        5 => g(0) + g(1) / l + g(2) / l.powf(3.5),
        6 => sell(4),
        7 => (g(0) + g(1) / (l2 - g(2)) - g(3) * l2).sqrt(),
        8 => (g(0) + g(1) * l2 / (l2 - g(2)) - g(3) * l2).sqrt(),
        9 => (g(0) + g(1) * l2 / (l2 - g(2)) + g(3) * l2 / (l2 - g(4))).sqrt(),
        10 => poly(&[0, 2, -2, -4, -6, -8, -10, -12]),
        11 => sell(5),
        12 => poly(&[0, 2, -2, -4, -6, -8, 4, 6]),
        13 => poly(&[0, 2, 4, -2, -4, -6, -8, -10, -12]),
        _ => f64::NAN,
    }
}

/// One glass read from a Zemax `.agf` catalogue.
#[derive(Clone, Debug, Serialize)]
pub struct AgfGlass {
    pub name: String,
    pub material: Material,
    pub nd: f64,
    pub vd: f64,
    /// Wavelength range of validity (µm), from the `LD` line.
    pub range: Option<[f64; 2]>,
    /// Catalogue status: 0 standard, 1 preferred, 2 obsolete, 3 special, 4 melt.
    pub status: i64,
}

/// Parse a Zemax glass catalogue (`.agf`, text; a UTF-16 file must be decoded
/// first). Every `NM` line starts a glass; `CD` gives the coefficients, `LD`
/// the wavelength range and `IT λ τ d` lines (µm, internal transmittance,
/// thickness in mm) the absorption: k = −λ·ln τ / (4π d) at each wavelength,
/// averaged over the thicknesses given for it (τ ≤ 0 is skipped).
pub fn parse_agf(text: &str) -> (Vec<AgfGlass>, Vec<String>) {
    struct G {
        name: String,
        formula: u8,
        nd: f64,
        vd: f64,
        status: i64,
        cd: Vec<f64>,
        ld: Option<[f64; 2]>,
        it: Vec<(f64, f64)>,
        td: Option<[f64; 7]>,
        cte: f64,
    }
    let mut out: Vec<AgfGlass> = vec![];
    let mut warn: Vec<String> = vec![];
    let mut cur: Option<G> = None;
    let finish = |g: G, out: &mut Vec<AgfGlass>, warn: &mut Vec<String>| {
        if !(1..=13).contains(&g.formula) {
            warn.push(format!("{}: dispersion formula {} is not supported; skipped", g.name, g.formula));
            return;
        }
        let mut it = g.it;
        it.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let (mut k_wl, mut k): (Vec<f64>, Vec<f64>) = (vec![], vec![]);
        let mut i = 0;
        while i < it.len() {
            let mut j = i;
            let mut sum = 0.0;
            while j < it.len() && it[j].0 == it[i].0 {
                sum += it[j].1;
                j += 1;
            }
            k_wl.push(it[i].0);
            k.push(sum / (j - i) as f64);
            i = j;
        }
        if k.iter().all(|x| *x == 0.0) {
            k_wl.clear();
            k.clear();
        }
        let thermal = g.td.map(|t| ThermalData { d0: t[0], d1: t[1], d2: t[2], e0: t[3], e1: t[4], ltk: t[5], dn_dt: 0.0, t_ref: t[6], cte: g.cte });
        let material = Material::Zemax { name: g.name.clone(), formula: g.formula, coeffs: g.cd, k_wl, k, thermal };
        out.push(AgfGlass { name: g.name, material, nd: g.nd, vd: g.vd, range: g.ld, status: g.status });
    };
    for line in text.lines() {
        let t = line.trim().trim_start_matches('\u{feff}');
        let mut it = t.split_whitespace();
        let Some(tag) = it.next() else { continue };
        let rest: Vec<&str> = it.collect();
        let num = |k: usize| rest.get(k).and_then(|x| x.parse::<f64>().ok()).unwrap_or(f64::NAN);
        match tag {
            "NM" => {
                if let Some(g) = cur.take() {
                    finish(g, &mut out, &mut warn);
                }
                let name = rest.first().map(|s| s.to_string()).unwrap_or_default();
                let formula = num(1);
                cur = Some(G { name, formula: if formula.is_finite() && formula >= 0.0 { formula as u8 } else { 0 }, nd: num(3), vd: num(4), status: if num(6).is_finite() { num(6) as i64 } else { 0 }, cd: vec![], ld: None, it: vec![], td: None, cte: 0.0 });
            }
            "CD" => {
                if let Some(g) = cur.as_mut() {
                    g.cd = rest.iter().map(|x| x.parse::<f64>().unwrap_or(0.0)).collect();
                }
            }
            "TD" => {
                if let Some(g) = cur.as_mut() {
                    let v: Vec<f64> = (0..7).map(num).collect();
                    if v.iter().all(|x| x.is_finite()) {
                        g.td = Some([v[0], v[1], v[2], v[3], v[4], v[5], v[6]]);
                    }
                }
            }
            "ED" => {
                // ED TCE(−30…70 °C, 10⁻⁶/K) TCE(100…300 °C) density dPgF ignore
                if let Some(g) = cur.as_mut() {
                    if num(0).is_finite() {
                        g.cte = num(0) * 1e-6;
                    }
                }
            }
            "LD" => {
                if let Some(g) = cur.as_mut() {
                    if num(0).is_finite() && num(1).is_finite() {
                        g.ld = Some([num(0), num(1)]);
                    }
                }
            }
            "IT" => {
                if let Some(g) = cur.as_mut() {
                    let (l, tau, d) = (num(0), num(1), num(2));
                    if l > 0.0 && tau > 0.0 && d > 0.0 {
                        g.it.push((l, -l * tau.min(1.0).ln() / (4.0 * std::f64::consts::PI * d * 1000.0)));
                    }
                }
            }
            _ => {}
        }
    }
    if let Some(g) = cur.take() {
        finish(g, &mut out, &mut warn);
    }
    (out, warn)
}

/// Minimal parser for the fixed structure of RefractiveIndex.info YAML files.
fn parse_rii(text: &str) -> Result<Vec<RiiData>, String> {
    let mut out = Vec::new();
    let mut in_data = false;
    let mut cur_type: Option<String> = None;
    let mut coeffs: Vec<f64> = vec![];
    let mut range: Option<(f64, f64)> = None;
    let mut rows: Vec<Vec<f64>> = vec![];
    let mut in_table = false;

    fn flush(
        out: &mut Vec<RiiData>,
        ty: &mut Option<String>,
        coeffs: &mut Vec<f64>,
        range: &mut Option<(f64, f64)>,
        rows: &mut Vec<Vec<f64>>,
    ) -> Result<(), String> {
        if let Some(t) = ty.take() {
            if let Some(k) = t.strip_prefix("formula ") {
                let kind: u8 = k.trim().parse().map_err(|_| format!("bad formula '{t}'"))?;
                out.push(RiiData::Formula { kind, coeffs: std::mem::take(coeffs), range: range.take() });
            } else if t.starts_with("tabulated") {
                let which = t.trim_start_matches("tabulated").trim();
                let (mut wl, mut n, mut k) = (vec![], vec![], vec![]);
                // a few database tables are not in wavelength order (interpolation needs it); stable sort
                rows.retain(|r| r.len() >= 2);
                rows.sort_by(|a, b| a[0].partial_cmp(&b[0]).unwrap_or(std::cmp::Ordering::Equal));
                for r in rows.drain(..) {
                    if r.len() < 2 {
                        continue;
                    }
                    wl.push(r[0]);
                    match which {
                        "nk" => {
                            n.push(r[1]);
                            k.push(*r.get(2).unwrap_or(&0.0));
                        }
                        "n" => n.push(r[1]),
                        "k" => k.push(r[1]),
                        _ => return Err(format!("unsupported table '{t}'")),
                    }
                }
                out.push(RiiData::Table { wl, n, k });
            }
        }
        coeffs.clear();
        rows.clear();
        Ok(())
    }

    for line in text.lines() {
        let indent = line.len() - line.trim_start().len();
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        if indent == 0 {
            if in_data {
                flush(&mut out, &mut cur_type, &mut coeffs, &mut range, &mut rows)?;
            }
            in_data = t.starts_with("DATA:");
            in_table = false;
            continue;
        }
        if !in_data {
            continue;
        }
        if let Some(rest) = t.strip_prefix("- type:") {
            flush(&mut out, &mut cur_type, &mut coeffs, &mut range, &mut rows)?;
            cur_type = Some(rest.trim().to_string());
            in_table = false;
        } else if let Some(rest) = t.strip_prefix("coefficients:") {
            coeffs = rest.split_whitespace().filter_map(|x| x.parse().ok()).collect();
            in_table = false;
        } else if let Some(rest) = t.strip_prefix("wavelength_range:") {
            let v: Vec<f64> = rest.split_whitespace().filter_map(|x| x.parse().ok()).collect();
            if v.len() == 2 {
                range = Some((v[0], v[1]));
            }
            in_table = false;
        } else if t.starts_with("data:") {
            in_table = true;
        } else if in_table {
            let v: Vec<f64> = t.split_whitespace().filter_map(|x| x.parse().ok()).collect();
            if !v.is_empty() {
                rows.push(v);
            }
        }
    }
    flush(&mut out, &mut cur_type, &mut coeffs, &mut range, &mut rows)?;
    Ok(out)
}

/// A named collection of materials (user defined + loaded database entries).
#[derive(Default, Clone, Debug)]
pub struct Catalog {
    pub items: std::collections::BTreeMap<String, Material>,
}

impl Catalog {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn insert(&mut self, name: &str, m: Material) {
        self.items.insert(name.to_string(), m);
    }
    /// Resolve by name: user entries first, then the built-in catalog.
    pub fn get(&self, name: &str) -> Option<Material> {
        self.items.get(name).cloned().or_else(|| Material::builtin(name))
    }
    /// Recursively load every `.yml` under a RefractiveIndex.info `data/` directory.
    /// Keys are the relative paths without extension, e.g. `main/SiO2/nk/Malitson`.
    pub fn load_rii_dir(&mut self, root: impl AsRef<Path>) -> Result<usize, String> {
        fn walk(cat: &mut Catalog, root: &Path, dir: &Path, n: &mut usize) -> Result<(), String> {
            for e in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
                let p = e.map_err(|e| e.to_string())?.path();
                if p.is_dir() {
                    walk(cat, root, &p, n)?;
                } else if p.extension().map(|x| x == "yml").unwrap_or(false) {
                    if let Ok(m) = Material::from_rii_file(&p) {
                        let key = p.strip_prefix(root).unwrap_or(&p).with_extension("");
                        cat.items.insert(key.to_string_lossy().replace('\\', "/"), m);
                        *n += 1;
                    }
                }
            }
            Ok(())
        }
        let mut n = 0;
        let root = root.as_ref();
        walk(self, root, root, &mut n)?;
        Ok(n)
    }
}
