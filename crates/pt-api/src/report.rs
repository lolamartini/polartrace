//! `report`: a self-contained, printable HTML design report (layout,
//! prescription, first-order data, spot diagrams, MTF, aberrations, field
//! curvature and distortion, polarization, tolerancing and element drawings),
//! assembled from the other commands. Any section that cannot be computed
//! shows why instead of failing the report.
//!
//! Input: the usual trace fields (`prescription`, `wl`, `wavelengths`,
//! `source`, `polarization`), optional `title`, `author`, `date`, `notes`,
//! `sections` (subset and order of `summary`, `layout`, `prescription`,
//! `spots`, `mtf`, `aberrations`, `field`, `polarization`, `tolerance`,
//! `drawing`), `mtf` (`nu_max` cycles/mm) and `tolerance` (passed to the
//! tolerance command), `drawing` (merged into the drawing requests) and
//! `material_names` (labels per row, as the drawings take them). Output: `html`, the sections included and the
//! per-section errors. The JavaScript engine builds the same document.
use super::*;

pub const SECTIONS: [&str; 12] = ["summary", "requirements", "layout", "prescription", "spots", "mtf", "aberrations", "field", "polarization", "tolerance", "drawing", "comments"];
const PAL: [&str; 6] = ["#2563eb", "#d97706", "#059669", "#db2777", "#7c3aed", "#0891b2"];

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
/// Fixed decimals, "—" for missing or non-finite values.
fn fx(v: Option<f64>, d: usize) -> String {
    match v {
        Some(x) if x.is_finite() => {
            let s = format!("{x:.d$}");
            if s.starts_with('-') && s[1..].chars().all(|c| c == '0' || c == '.') { s[1..].to_string() } else { s }
        }
        _ => "—".into(),
    }
}
fn f(v: &Value) -> Option<f64> {
    v.as_f64()
}
/// A "nice" tick step for a range spanned by about `n` ticks.
fn step(span: f64, n: f64) -> f64 {
    if !(span > 0.0) {
        return 1.0;
    }
    let raw = span / n;
    let p = 10f64.powf(raw.log10().floor());
    let m = raw / p;
    (if m < 1.5 { 1.0 } else if m < 3.5 { 2.0 } else if m < 7.5 { 5.0 } else { 10.0 }) * p
}
fn tick(v: f64, st: f64) -> String {
    let d = if st >= 1.0 { 0 } else { (-st.log10().floor()) as usize };
    fx(Some(v), d)
}

struct Series<'a> {
    name: String,
    x: &'a [f64],
    y: Vec<f64>,
    color: &'static str,
    dash: bool,
}

/// An SVG line chart.
fn chart(series: &[Series], xlabel: &str, ylabel: &str, ylim: Option<(f64, f64)>) -> String {
    let (w, h, ml, mr, mt, mb) = (520.0, 240.0, 52.0, 12.0, 10.0, 38.0);
    let xs: Vec<f64> = series.iter().flat_map(|s| s.x.iter().copied()).filter(|v| v.is_finite()).collect();
    let ys: Vec<f64> = series.iter().flat_map(|s| s.y.iter().copied()).filter(|v| v.is_finite()).collect();
    if xs.is_empty() || ys.is_empty() {
        return "<p class=\"note\">No data.</p>".into();
    }
    let (x0, x1) = (xs.iter().copied().fold(f64::INFINITY, f64::min), xs.iter().copied().fold(f64::NEG_INFINITY, f64::max));
    let (mut y0, mut y1) = match ylim {
        Some(l) => l,
        None => (ys.iter().copied().fold(f64::INFINITY, f64::min), ys.iter().copied().fold(f64::NEG_INFINITY, f64::max)),
    };
    if ylim.is_none() {
        let pad = if y1 > y0 { (y1 - y0) * 0.08 } else { y0.abs().max(1e-3) * 0.1 };
        y0 -= pad;
        y1 += pad;
    }
    let px = |x: f64| ml + (x - x0) / (if x1 > x0 { x1 - x0 } else { 1.0 }) * (w - ml - mr);
    let py = |y: f64| mt + (1.0 - (y - y0) / (if y1 > y0 { y1 - y0 } else { 1.0 })) * (h - mt - mb);
    let mut s = format!("<svg class=\"chart\" viewBox=\"0 0 {w} {h}\" xmlns=\"http://www.w3.org/2000/svg\" font-family=\"Helvetica, Arial, sans-serif\" font-size=\"10\">");
    let ys_ = step(y1 - y0, 5.0);
    let mut v = (y0 / ys_ - 1e-9).ceil() * ys_;
    while v <= y1 + 1e-9 * ys_.abs() {
        s += &format!("<line x1=\"{ml}\" x2=\"{:.1}\" y1=\"{:.1}\" y2=\"{:.1}\" stroke=\"#e5e7eb\"/><text x=\"{:.1}\" y=\"{:.1}\" text-anchor=\"end\" fill=\"#6b7280\">{}</text>", w - mr, py(v), py(v), ml - 5.0, py(v) + 3.0, tick(v, ys_));
        v += ys_;
    }
    let xs_ = step(x1 - x0, 6.0);
    let mut v = (x0 / xs_ - 1e-9).ceil() * xs_;
    while v <= x1 + 1e-9 * xs_.abs() {
        s += &format!("<text x=\"{:.1}\" y=\"{:.1}\" text-anchor=\"middle\" fill=\"#6b7280\">{}</text>", px(v), h - mb + 13.0, tick(v, xs_));
        v += xs_;
    }
    s += &format!("<line x1=\"{ml}\" x2=\"{:.1}\" y1=\"{:.1}\" y2=\"{:.1}\" stroke=\"#9ca3af\"/>", w - mr, h - mb, h - mb);
    s += &format!("<text x=\"{:.1}\" y=\"{:.1}\" text-anchor=\"middle\" fill=\"#374151\">{}</text>", (ml + w - mr) / 2.0, h - 6.0, esc(xlabel));
    s += &format!("<text transform=\"translate(11 {:.1}) rotate(-90)\" text-anchor=\"middle\" fill=\"#374151\">{}</text>", (mt + h - mb) / 2.0, esc(ylabel));
    for se in series {
        let mut d = String::new();
        let mut pen = false;
        for (x, y) in se.x.iter().zip(&se.y) {
            if !(x.is_finite() && y.is_finite()) {
                pen = false;
                continue;
            }
            d += &format!("{}{:.1} {:.1}", if pen { " L" } else { " M" }, px(*x), py(y.clamp(y0, y1)));
            pen = true;
        }
        s += &format!("<path d=\"{}\" fill=\"none\" stroke=\"{}\" stroke-width=\"1.6\"{}/>", d.trim(), se.color, if se.dash { " stroke-dasharray=\"5 3\"" } else { "" });
    }
    s += "</svg>";
    let leg: Vec<String> = series.iter().map(|se| format!("<span><i style=\"border-color:{}{}\"></i>{}</span>", se.color, if se.dash { ";border-top-style:dashed" } else { "" }, esc(&se.name))).collect();
    format!("{s}<div class=\"legend\">{}</div>", leg.join(""))
}

fn mat_label(m: &Value) -> String {
    if let Some(o) = m.as_object() {
        if let Some(c) = o.get("Catalog") {
            return c["name"].as_str().unwrap_or("?").to_string();
        }
        if let Some(c) = o.get("Constant") {
            let (n, k) = (c["n"].as_f64().unwrap_or(1.0), c["k"].as_f64().unwrap_or(0.0));
            return if n == 1.0 && k == 0.0 { "air".into() } else if k != 0.0 { format!("n={} k={}", fx(Some(n), 4), fx(Some(k), 4)) } else { format!("n={}", fx(Some(n), 4)) };
        }
        if let Some(c) = o.get("Thermal") {
            return mat_label(&c["base"]);
        }
        if let Some((k, v)) = o.iter().next() {
            return v["name"].as_str().map(|s| s.to_string()).unwrap_or_else(|| k.clone());
        }
    }
    m.as_str().unwrap_or("?").to_string()
}

fn layout_svg(lay: &Value, rays: &Value) -> String {
    let mut pts: Vec<(f64, f64)> = vec![];
    let surf = lay["surfaces"].as_array().cloned().unwrap_or_default();
    let prof = |s: &Value| -> Vec<(f64, f64)> { s["profile_y"].as_array().map(|a| a.iter().map(|p| (p[2].as_f64().unwrap_or(0.0), p[1].as_f64().unwrap_or(0.0))).collect()).unwrap_or_default() };
    for s in &surf {
        pts.extend(prof(s));
    }
    let rl = rays["rays"].as_array().cloned().unwrap_or_default();
    for r in &rl {
        if let Some(a) = r["points"].as_array() {
            for p in a.iter().skip(1) {
                pts.push((p[2].as_f64().unwrap_or(0.0), p[1].as_f64().unwrap_or(0.0)));
            }
        }
    }
    if pts.is_empty() {
        return "<p class=\"note\">Nothing to draw.</p>".into();
    }
    let (mut z0, mut z1, mut y0, mut y1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for (z, y) in &pts {
        z0 = z0.min(*z);
        z1 = z1.max(*z);
        y0 = y0.min(*y);
        y1 = y1.max(*y);
    }
    let (w, h, pad) = (680.0, 300.0, 16.0);
    let sc = ((w - 2.0 * pad) / (z1 - z0).max(1e-9)).min((h - 2.0 * pad) / (y1 - y0).max(1e-9));
    let (cz, cy) = ((z0 + z1) / 2.0, (y0 + y1) / 2.0);
    let tx = |z: f64| w / 2.0 + (z - cz) * sc;
    let ty = |y: f64| h / 2.0 - (y - cy) * sc;
    let mut s = format!("<svg class=\"layout\" viewBox=\"0 0 {w} {h}\" xmlns=\"http://www.w3.org/2000/svg\">");
    // glass between consecutive surfaces
    for i in 0..surf.len().saturating_sub(1) {
        let n = surf[i]["n_after"].as_f64().unwrap_or(1.0);
        if (n - lay["n_ambient"].as_f64().unwrap_or(1.0)).abs() < 1e-6 || surf[i]["mirror"].as_bool() == Some(true) {
            continue;
        }
        let (a, b) = (prof(&surf[i]), prof(&surf[i + 1]));
        if a.is_empty() || b.is_empty() {
            continue;
        }
        let mut d = String::new();
        for (k, (z, y)) in a.iter().chain(b.iter().rev()).enumerate() {
            d += &format!("{}{:.1} {:.1}", if k == 0 { "M" } else { " L" }, tx(*z), ty(*y));
        }
        s += &format!("<path d=\"{d} Z\" fill=\"#dbeafe\" stroke=\"none\"/>");
    }
    let fc: Vec<i64> = rl.iter().map(|r| r["field_index"].as_i64().unwrap_or(0)).collect();
    for (r, fi) in rl.iter().zip(&fc) {
        if let Some(a) = r["points"].as_array() {
            let mut d = String::new();
            for (k, p) in a.iter().enumerate() {
                d += &format!("{}{:.1} {:.1}", if k == 0 { "M" } else { " L" }, tx(p[2].as_f64().unwrap_or(0.0)), ty(p[1].as_f64().unwrap_or(0.0)));
            }
            s += &format!("<path d=\"{d}\" fill=\"none\" stroke=\"{}\" stroke-width=\"0.7\" opacity=\"0.8\"/>", PAL[(*fi as usize) % PAL.len()]);
        }
    }
    for sf in &surf {
        let p = prof(sf);
        let mut d = String::new();
        for (k, (z, y)) in p.iter().enumerate() {
            d += &format!("{}{:.1} {:.1}", if k == 0 { "M" } else { " L" }, tx(*z), ty(*y));
        }
        s += &format!("<path d=\"{d}\" fill=\"none\" stroke=\"{}\" stroke-width=\"1.2\"/>", if sf["mirror"].as_bool() == Some(true) { "#111827" } else { "#374151" });
    }
    let bar = step((z1 - z0) / 4.0, 1.0);
    s += &format!("<line x1=\"{pad}\" x2=\"{:.1}\" y1=\"{:.1}\" y2=\"{:.1}\" stroke=\"#111827\" stroke-width=\"2\"/><text x=\"{pad}\" y=\"{:.1}\" font-size=\"10\" font-family=\"Helvetica, Arial, sans-serif\" fill=\"#374151\">{} mm</text>", pad + bar * sc, h - 8.0, h - 8.0, h - 12.0, tick(bar, bar));
    s + "</svg>"
}

fn spots_svg(sp: &Value) -> String {
    let fields = sp["fields"].as_array().cloned().unwrap_or_default();
    let mut out = String::from("<div class=\"spots\">");
    for (fi, fd) in fields.iter().enumerate() {
        let pts: Vec<(f64, f64)> = fd["points"].as_array().map(|a| a.iter().filter_map(|p| Some((p[0].as_f64()?, p[1].as_f64()?))).collect()).unwrap_or_default();
        let cen = (0.0, 0.0); // the points are already relative to the field's centroid
        let mut r = fd["airy"].as_f64().unwrap_or(0.0);
        for (x, y) in &pts {
            r = r.max((x - cen.0).hypot(y - cen.1));
        }
        let r = if r > 0.0 { r * 1.1 } else { 1e-3 };
        let (w, c) = (150.0, 75.0);
        let k = 65.0 / r;
        let mut s = format!("<figure><svg viewBox=\"0 0 {w} {w}\" xmlns=\"http://www.w3.org/2000/svg\"><rect x=\"0.5\" y=\"0.5\" width=\"149\" height=\"149\" fill=\"none\" stroke=\"#e5e7eb\"/>");
        if let Some(a) = fd["airy"].as_f64().filter(|a| *a > 0.0) {
            s += &format!("<circle cx=\"{c}\" cy=\"{c}\" r=\"{:.2}\" fill=\"none\" stroke=\"#9ca3af\" stroke-dasharray=\"3 2\"/>", a * k);
        }
        for (x, y) in &pts {
            s += &format!("<circle cx=\"{:.2}\" cy=\"{:.2}\" r=\"1.2\" fill=\"{}\"/>", c + (x - cen.0) * k, c - (y - cen.1) * k, PAL[fi % PAL.len()]);
        }
        let fl = fd["field"].as_array().map(|a| a.iter().map(|v| fx(v.as_f64(), 2)).collect::<Vec<_>>().join(", ")).unwrap_or_default();
        s += &format!("</svg><figcaption>Field {} ({fl})<br>RMS {} µm · GEO {} µm<br>box {} µm</figcaption></figure>", fi + 1, fx(f(&fd["rms"]).map(|v| v * 1e3), 2), fx(f(&fd["geo"]).map(|v| v * 1e3), 2), fx(Some(2.0 * r * 1e3), 1));
        out += &s;
    }
    out + "</div><p class=\"note\">Spots about each field's centroid; the dashed circle is the Airy radius.</p>"
}

fn table(head: &[&str], rows: &[Vec<String>]) -> String {
    let mut s = String::from("<table><thead><tr>");
    for h in head {
        s += &format!("<th>{}</th>", esc(h));
    }
    s += "</tr></thead><tbody>";
    for r in rows {
        s += "<tr>";
        for c in r {
            s += &format!("<td>{c}</td>");
        }
        s += "</tr>";
    }
    s + "</tbody></table>"
}

const CSS: &str = "body{font:13px/1.45 Helvetica,Arial,sans-serif;color:#111827;max-width:900px;margin:24px auto;padding:0 24px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:26px 0 8px;padding-bottom:4px;border-bottom:1px solid #d1d5db;break-after:avoid}.meta{color:#6b7280;margin-bottom:10px}table{border-collapse:collapse;width:100%;font-size:12px;margin:6px 0}th,td{border-bottom:1px solid #e5e7eb;padding:3px 6px;text-align:right}th:first-child,td:first-child{text-align:left}th{color:#374151;font-weight:600;background:#f9fafb}svg.layout{width:100%;height:auto;border:1px solid #e5e7eb}svg.chart{width:100%;max-width:620px;height:auto}.legend{font-size:11px;color:#374151;display:flex;gap:14px;flex-wrap:wrap}.legend i{display:inline-block;width:18px;border-top:2px solid;margin-right:5px;vertical-align:middle}.spots{display:flex;flex-wrap:wrap;gap:10px}.spots figure{margin:0;width:150px;font-size:11px;text-align:center}.note{color:#6b7280;font-size:11.5px}.err{color:#b91c1c}.ok{color:#047857}.bad{color:#b91c1c}.tiles{display:flex;flex-wrap:wrap;gap:8px}.tile{border:1px solid #e5e7eb;border-radius:6px;padding:6px 10px;min-width:120px}.tile b{display:block;font-size:16px}.tile span{color:#6b7280;font-size:11px}section{break-inside:auto}.drawing svg{width:100%;height:auto;border:1px solid #e5e7eb}.pb{break-before:page}button.print{float:right;font:12px Helvetica,Arial,sans-serif;padding:5px 10px}@media print{button.print{display:none}body{margin:0;max-width:none}}";

pub fn run(req: &Value) -> Result<Value, String> {
    let p = req.get("prescription").filter(|v| v.is_object()).ok_or("bad report request: missing prescription")?.clone();
    let rows = p["rows"].as_array().cloned().ok_or("bad report request: the prescription has no rows")?;
    let wl = req["wl"].as_f64().unwrap_or(0.55);
    let sections: Vec<String> = match req["sections"].as_array() {
        Some(a) => a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect(),
        None => SECTIONS.iter().map(|s| s.to_string()).collect(),
    };
    for s in &sections {
        if !SECTIONS.contains(&s.as_str()) {
            return Err(format!("unknown report section '{s}' ({})", SECTIONS.join(", ")));
        }
    }
    let base = |cmd: &str| -> Value {
        let mut r = json!({"cmd": cmd, "prescription": p.clone(), "wl": wl});
        for k in ["wavelengths", "source", "polarization"] {
            if let Some(v) = req.get(k).filter(|v| !v.is_null()) {
                r[k] = v.clone();
            }
        }
        r
    };
    let run = |r: Value| -> Result<Value, String> {
        let o = crate::run_value(&r)?;
        match o.get("error").and_then(|e| e.as_str()) {
            Some(e) => Err(e.to_string()),
            None => Ok(o),
        }
    };
    let title = req["title"].as_str().map(|s| s.to_string()).unwrap_or_else(|| p["name"].as_str().filter(|s| !s.is_empty()).unwrap_or("Optical design").to_string());
    let wls: Vec<f64> = req["wavelengths"].as_array().map(|a| a.iter().filter_map(|v| v.as_f64()).collect()).filter(|v: &Vec<f64>| !v.is_empty()).unwrap_or(vec![wl]);
    let mut body = String::new();
    let mut errors = serde_json::Map::new();
    let mut done = vec![];
    for sec in &sections {
        let res: Result<String, String> = (|| -> Result<String, String> {
            Ok(match sec.as_str() {
                "summary" => {
                    let fo = run(base("first_order")).ok();
                    let track: f64 = rows.iter().take(rows.len().saturating_sub(1)).map(|r| r["thickness"].as_f64().unwrap_or(0.0)).sum();
                    let sp = run(base("spots")).ok();
                    let src = &req["source"];
                    let fields = src["fields"].as_array().map(|a| a.len()).unwrap_or(1);
                    let mut t = String::from("<div class=\"tiles\">");
                    let tile = |label: &str, v: String, unit: &str| format!("<div class=\"tile\"><span>{}</span><b>{v}</b><span>{}</span></div>", esc(label), esc(unit));
                    t += &tile("Effective focal length", fx(fo.as_ref().and_then(|o| f(&o["efl"])), 3), "mm");
                    t += &tile("Back focus beyond the image surface", fx(fo.as_ref().and_then(|o| f(&o["bfl"])), 3), "mm (paraxial)");
                    t += &tile("Track", fx(Some(track), 2), "mm, first vertex to image");
                    if let Some(sp) = &sp {
                        let fs = sp["fields"].as_array().cloned().unwrap_or_default();
                        let worst = fs.iter().filter_map(|x| f(&x["rms"])).fold(f64::NAN, f64::max);
                        t += &tile("RMS spot, worst field", fx(Some(worst * 1e3), 2), "µm");
                        if let Some(na) = fs.first().and_then(|x| f(&x["na"])) {
                            t += &tile("Image-space NA", fx(Some(na), 4), &format!("f/{} working", fx(Some(1.0 / (2.0 * na)), 2)));
                        }
                    }
                    t += &tile("Surfaces", rows.len().to_string(), &format!("{fields} field(s), {} wavelength(s)", wls.len()));
                    t += "</div>";
                    let wtxt = wls.iter().map(|w| format!("{} nm", fx(Some(w * 1e3), 1))).collect::<Vec<_>>().join(", ");
                    let src_txt = match src["kind"].as_str() {
                        Some("collimated") => format!("collimated beam, radius {} mm, fields {}", fx(f(&src["radius"]), 3), src["fields"].as_array().map(|a| a.iter().map(|q| format!("({}°, {}°)", fx(q[0].as_f64(), 2), fx(q[1].as_f64(), 2))).collect::<Vec<_>>().join(" ")).unwrap_or_default()),
                        Some(k) => k.to_string(),
                        None => "default".into(),
                    };
                    format!("{t}<p>Wavelengths: {wtxt}. Source: {}.</p>", esc(&src_txt))
                }
                "layout" => {
                    let lay = run(base("layout"))?;
                    let mut tr = base("trace");
                    if tr["source"].is_object() {
                        tr["source"]["pattern"] = json!("fan_y");
                        tr["source"]["n"] = json!(7);
                    } else {
                        tr["pattern"] = json!("fan_y");
                        tr["n"] = json!(7);
                    }
                    let rays = run(tr).unwrap_or(json!({}));
                    format!("{}<p class=\"note\">Meridional section (y–z), rays of each field in its own color, shaded glass.</p>", layout_svg(&lay, &rays))
                }
                "prescription" => {
                    let mut rr = vec![];
                    for (i, r) in rows.iter().enumerate() {
                        let rad = match r["radius"].as_f64() { Some(v) if v.is_finite() && v != 0.0 => fx(Some(v), 4), _ => "∞".into() };
                        let mut extra = vec![];
                        if let Some(k) = r["conic"].as_f64().filter(|k| *k != 0.0) {
                            extra.push(format!("k {}", fx(Some(k), 5)));
                        }
                        if let Some(a) = r["asphere"].as_array().filter(|a| !a.is_empty()) {
                            extra.push(format!("asphere ({} terms)", a.len()));
                        }
                        if r["mirror"].as_bool() == Some(true) {
                            extra.push("mirror".into());
                        }
                        if let Some(m) = r["surface_mode"].as_str().filter(|m| *m != "auto") {
                            extra.push(m.to_string());
                        }
                        if r["nonsequential"].as_bool() == Some(true) {
                            extra.push("non-sequential".into());
                        }
                        let coat = r["coating"]["name"].as_str().filter(|s| !s.is_empty()).map(esc).unwrap_or_else(|| if r["coating"]["items"].as_array().is_some_and(|a| !a.is_empty()) { "yes".into() } else { "—".into() });
                        let ml = req["material_names"].get(i).and_then(|v| v.as_str()).map(|s| s.to_string()).unwrap_or_else(|| mat_label(&r["material"]));
                        rr.push(vec![format!("{} {}", i + 1, esc(r["name"].as_str().unwrap_or(""))), rad, fx(f(&r["thickness"]), 4), esc(&ml), fx(f(&r["semi_diameter"]), 3), coat, esc(&extra.join(", "))]);
                    }
                    table(&["Surface", "Radius (mm)", "Thickness (mm)", "Material after", "Semi-diameter (mm)", "Coating", "Notes"], &rr)
                }
                "spots" => spots_svg(&run(base("spots"))?),
                "mtf" => {
                    let nf = req["source"]["fields"].as_array().map(|a| a.len()).unwrap_or(1).max(1);
                    let mut series = vec![];
                    let mut store: Vec<(Vec<f64>, Vec<f64>, Vec<f64>)> = vec![];
                    let mut cutoff = None;
                    for fi in 0..nf.min(PAL.len()) {
                        let mut r = base("mtf");
                        r["field_index"] = json!(fi);
                        r["n"] = json!(25);
                        r["m"] = json!(128);
                        if let Some(v) = req["mtf"]["nu_max"].as_f64() {
                            r["nu_max"] = json!(v);
                        }
                        let o = run(r)?;
                        cutoff = f(&o["cutoff"]);
                        let g = |k: &str| -> Vec<f64> { o[k].as_array().map(|a| a.iter().map(|v| v.as_f64().unwrap_or(f64::NAN)).collect()).unwrap_or_default() };
                        store.push((g("nu"), g("tangential"), g("sagittal")));
                    }
                    for (fi, (nu, t, s)) in store.iter().enumerate() {
                        series.push(Series { name: format!("field {} T", fi + 1), x: nu, y: t.clone(), color: PAL[fi], dash: false });
                        series.push(Series { name: format!("field {} S", fi + 1), x: nu, y: s.clone(), color: PAL[fi], dash: true });
                    }
                    format!("{}<p class=\"note\">Polychromatic diffraction MTF (tangential solid, sagittal dashed); incoherent cutoff {} cycles/mm.</p>", chart(&series, "Spatial frequency (cycles/mm)", "MTF", Some((0.0, 1.0))), fx(cutoff, 1))
                }
                "aberrations" => {
                    let s = run(base("seidel"))?;
                    let w = &s["wavefront_waves"];
                    let t = &s["transverse_mm"];
                    let names = [("W040", "Spherical", "spherical"), ("W131", "Coma", "coma_tangential"), ("W222", "Astigmatism", "astigmatism"), ("W220", "Field curvature (Petzval)", "petzval"), ("W311", "Distortion", "distortion")];
                    let mut rr: Vec<Vec<String>> = names.iter().map(|(k, n, tk)| vec![n.to_string(), k.to_string(), fx(f(&w[*k]), 4), fx(f(&t[*tk]).map(|v| v * 1e3), 3)]).collect();
                    rr.push(vec!["Axial color".into(), "W020 (Δλ)".into(), fx(f(&w["W020"]), 4), fx(f(&t["axial_color"]).map(|v| v * 1e3), 3)]);
                    rr.push(vec!["Lateral color".into(), "W111 (Δλ)".into(), fx(f(&w["W111"]), 4), fx(f(&t["lateral_color"]).map(|v| v * 1e3), 3)]);
                    format!("{}<p class=\"note\">Third-order (Seidel) sums at the edge of the field and pupil: wavefront coefficients in waves and transverse aberrations in µm. Distortion {} %.</p>", table(&["Aberration", "Coefficient", "Waves", "Transverse (µm)"], &rr), fx(f(&s["distortion_percent"]), 4))
                }
                "field" => {
                    let o = run(base("field_curves"))?;
                    let x: Vec<f64> = o["fields"].as_array().map(|a| a.iter().map(|v| v.as_f64().unwrap_or(f64::NAN)).collect()).unwrap_or_default();
                    let cv = o["curves"].as_array().cloned().unwrap_or_default();
                    let g = |c: &Value, k: &str| -> Vec<f64> { c[k].as_array().map(|a| a.iter().map(|v| v.as_f64().unwrap_or(f64::NAN)).collect()).unwrap_or_default() };
                    let mut s1 = vec![];
                    let mut s2 = vec![];
                    for (k, c) in cv.iter().enumerate().take(PAL.len()) {
                        let lab = format!("{} nm", fx(f(&c["wl"]).map(|v| v * 1e3), 0));
                        s1.push(Series { name: format!("{lab} T"), x: &x, y: g(c, "tangential"), color: PAL[k], dash: false });
                        s1.push(Series { name: format!("{lab} S"), x: &x, y: g(c, "sagittal"), color: PAL[k], dash: true });
                        s2.push(Series { name: lab, x: &x, y: g(c, "distortion_percent"), color: PAL[k], dash: false });
                    }
                    format!("{}{}<p class=\"note\">Focus position of tangential and sagittal fans (mm along the axis from the image surface) and real-ray distortion against field angle.</p>", chart(&s1, "Field (deg)", "Focus shift (mm)", None), chart(&s2, "Field (deg)", "Distortion (%)", None))
                }
                "polarization" => {
                    let mut r = base("pupil");
                    r["n"] = json!(11);
                    let o = run(r)?;
                    let pts = o["points"].as_array().cloned().unwrap_or_default();
                    let stat = |k: &str| -> (f64, f64, f64) {
                        let v: Vec<f64> = pts.iter().filter(|p| p["ok"].as_bool() == Some(true)).filter_map(|p| p[k].as_f64()).filter(|x| x.is_finite()).collect();
                        if v.is_empty() {
                            return (f64::NAN, f64::NAN, f64::NAN);
                        }
                        (v.iter().copied().fold(f64::INFINITY, f64::min), v.iter().sum::<f64>() / v.len() as f64, v.iter().copied().fold(f64::NEG_INFINITY, f64::max))
                    };
                    let mut rr = vec![];
                    for (k, n, d, scale) in [("transmission", "Transmission, unpolarized", 4usize, 1.0), ("diattenuation", "Diattenuation", 5, 1.0), ("retardance_deg", "Retardance (°)", 4, 1.0)] {
                        let (a, b, c2) = stat(k);
                        rr.push(vec![n.to_string(), fx(Some(a * scale), d), fx(Some(b * scale), d), fx(Some(c2 * scale), d)]);
                    }
                    format!("{}<p class=\"note\">Over an 11 × 11 grid across the pupil of the first field (polarization ray tracing through every coating and interface).</p>", table(&["Quantity", "min", "mean", "max"], &rr))
                }
                "tolerance" => {
                    let mut r = base("tolerance");
                    if let Some(o) = req["tolerance"].as_object() {
                        for (k, v) in o {
                            r[k] = v.clone();
                        }
                    }
                    if r.get("monte_carlo").is_none() {
                        r["monte_carlo"] = json!({"trials": 30});
                    }
                    let o = run(r)?;
                    let mut ps: Vec<Value> = o["perturbations"].as_array().cloned().unwrap_or_default();
                    ps.sort_by(|a, b| f(&b["worst"]).unwrap_or(0.0).abs().total_cmp(&f(&a["worst"]).unwrap_or(0.0).abs()));
                    let rr: Vec<Vec<String>> = ps.iter().take(12).map(|q| vec![format!("{} on surface {}", esc(q["kind"].as_str().unwrap_or("")), q["row"].as_i64().map(|v| v + 1).unwrap_or(0)), fx(f(&q["tolerance"]), 4), fx(f(&q["delta_minus"]), 3), fx(f(&q["delta_plus"]), 3)]).collect();
                    let mc = &o["monte_carlo"];
                    let key = o["criterion"].as_str().unwrap_or("rms_spot_um");
                    // transmission and MTF get worse downwards: quote the value 90 % of builds stay above
                    let falls = matches!(key, "transmission_mean" | "mtf");
                    let crit = match key {
                        "rms_spot_um" => "RMS spot, µm",
                        "rms_spot_worst_um" => "RMS spot, worst field, µm",
                        "wavefront_rms_worst_waves" => "RMS wavefront, worst field, waves",
                        "mtf" => "MTF, worst field",
                        "retardance_rms_deg" => "RMS retardance, °",
                        "diattenuation_mean" => "mean diattenuation",
                        "leak_mean" => "mean cross-polarized leak",
                        "transmission_mean" => "mean transmission",
                        c => c,
                    };
                    format!("<div class=\"tiles\"><div class=\"tile\"><span>Nominal</span><b>{}</b><span>{}</span></div><div class=\"tile\"><span>RSS estimate</span><b>{}</b><span>{}</span></div><div class=\"tile\"><span>Monte Carlo {} %</span><b>{}</b><span>{} trials, compensator {}</span></div></div>{}<p class=\"note\">Largest sensitivities: change in the criterion for − and + tolerance.</p>",
                        fx(f(&o["nominal"]), 3), esc(crit), fx(f(&o["estimated"]), 3), esc(crit), if falls { 10 } else { 90 }, fx(f(if falls { &mc["metrics"][key]["p10"] } else { &mc["p90"] }), 3), mc["trials"].as_i64().unwrap_or(0), esc(o["compensator"].as_str().unwrap_or("none")),
                        table(&["Perturbation", "Tolerance", "Δ for −", "Δ for +"], &rr))
                }
                "drawing" => {
                    let dbase = || -> Value {
                        let mut r = base("drawing");
                        if let Some(o) = req["drawing"].as_object() {
                            for (k, v) in o {
                                r[k] = v.clone();
                            }
                        }
                        if let Some(m) = req.get("material_names").filter(|v| v.is_array()) {
                            r["material_names"] = m.clone();
                        }
                        r
                    };
                    let o = run(dbase())?;
                    let n = o["elements"].as_array().map(|a| a.len()).unwrap_or(0);
                    let mut s = String::new();
                    for e in 0..n.min(8) {
                        let mut r = dbase();
                        r["element"] = json!(e);
                        if let Ok(d) = run(r) {
                            if let Some(svg) = d["svg"].as_str() {
                                s += &format!("<div class=\"drawing\">{svg}</div>");
                            }
                        }
                    }
                    if s.is_empty() { "<p class=\"note\">No lens elements to draw.</p>".into() } else { s }
                }
                "requirements" => {
                    let mut r = base("metrics");
                    r["requirements"] = req["requirements"].clone();
                    let o = run(r)?;
                    let rq = o["requirements"].as_array().cloned().unwrap_or_default();
                    let sig = |v: Option<f64>| match v { Some(x) if x.abs() >= 100.0 => fx(Some(x), 2), Some(x) if x.abs() >= 1.0 => fx(Some(x), 4), v => fx(v, 6) };
                    if rq.is_empty() {
                        "<p class=\"note\">No requirements are set for this design.</p>".into()
                    } else {
                        let rr: Vec<Vec<String>> = rq.iter().map(|q| {
                            let u = q["unit"].as_str().unwrap_or("");
                            vec![esc(q["label"].as_str().unwrap_or("")), esc(&format!("{}{}", q["target"].as_str().unwrap_or(""), if u.is_empty() { String::new() } else { format!(" {u}") })), sig(f(&q["value"])), sig(f(&q["margin"])),
                                match q["pass"].as_bool() { Some(true) => "<b class=\"ok\">pass</b>".into(), Some(false) => "<b class=\"bad\">fail</b>".into(), None => "—".into() }]
                        }).collect();
                        format!("<p class=\"note\">{} of {} requirements met.</p>{}", o["passed"].as_u64().unwrap_or(0), rq.len(), table(&["Requirement", "Target", "Value", "Margin", ""], &rr))
                    }
                }
                "comments" => {
                    let cs = req["comments"].as_array().cloned().unwrap_or_default();
                    if cs.is_empty() {
                        "<p class=\"note\">No comments.</p>".into()
                    } else {
                        let rr: Vec<Vec<String>> = cs.iter().map(|c| vec![esc(c["target"].as_str().unwrap_or("Design")), esc(c["text"].as_str().unwrap_or("")), esc(&[c["author"].as_str().unwrap_or(""), c["time"].as_str().unwrap_or("")].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(", ")), if c["resolved"].as_bool() == Some(true) { "resolved".into() } else { "open".into() }]).collect();
                        table(&["On", "Comment", "By", ""], &rr)
                    }
                }
                _ => String::new(),
            })
        })();
        let head = match sec.as_str() {
            "summary" => "Summary",
            "layout" => "Layout",
            "prescription" => "Prescription",
            "spots" => "Spot diagrams",
            "mtf" => "Modulation transfer function",
            "aberrations" => "Third-order aberrations",
            "field" => "Field curvature and distortion",
            "polarization" => "Polarization across the pupil",
            "tolerance" => "Tolerancing",
            "requirements" => "Requirements",
            "comments" => "Comments",
            _ => "Element drawings",
        };
        let cls = if sec == "drawing" { " class=\"pb\"" } else { "" };
        match res {
            Ok(h) => body += &format!("<section><h2{cls}>{head}</h2>{h}</section>"),
            Err(e) => {
                body += &format!("<section><h2{cls}>{head}</h2><p class=\"err\">Not available: {}</p></section>", esc(&e));
                errors.insert(sec.clone(), json!(e));
            }
        }
        done.push(sec.clone());
    }
    let date = req["date"].as_str().unwrap_or("");
    let author = req["author"].as_str().unwrap_or("");
    let meta: Vec<String> = [if date.is_empty() { String::new() } else { esc(date) }, if author.is_empty() { String::new() } else { esc(author) }, format!("Polartrace {}", env!("CARGO_PKG_VERSION"))].into_iter().filter(|s| !s.is_empty()).collect();
    let notes = req["notes"].as_str().filter(|s| !s.is_empty()).map(|s| format!("<p>{}</p>", esc(s))).unwrap_or_default();
    let html = format!("<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>{t}</title><style>{CSS}</style></head><body><button class=\"print\" onclick=\"window.print()\">Print / save as PDF</button><h1>{t}</h1><div class=\"meta\">{}</div>{notes}{body}</body></html>", meta.join(" · "), t = esc(&title));
    Ok(json!({"html": html, "sections": done, "errors": errors}))
}
