//! Self-contained HTML rendering of the validation report.
use pt_core::validation::{Case, Figure, Report};

pub struct Bench {
    pub label: String,
    pub value: String,
    pub detail: String,
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

pub fn num(v: f64) -> String {
    if v == 0.0 {
        return "0".into();
    }
    let a = v.abs();
    if !(1e-4..1e6).contains(&a) {
        return format!("{v:.3e}");
    }
    let s = format!("{v:.6}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    s.to_string()
}

fn nice_max(v: f64) -> f64 {
    let p = 10f64.powf(v.log10().floor());
    for m in [1.0, 1.2, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 8.0, 10.0] {
        if m * p >= v * 1.02 {
            return m * p;
        }
    }
    10.0 * p
}

fn chart(f: &Figure) -> String {
    let (w, h) = (640.0, 340.0);
    let (ml, mr, mt, mb) = (52.0, 16.0, 12.0, 44.0);
    let x0 = f.series.iter().flat_map(|s| s.x.iter()).cloned().fold(f64::MAX, f64::min);
    let x1 = f.series.iter().flat_map(|s| s.x.iter()).cloned().fold(f64::MIN, f64::max);
    let ys = || f.series.iter().flat_map(|s| s.y.iter()).cloned().filter(|y| y.is_finite());
    let (dmin, dmax) = (ys().fold(f64::MAX, f64::min), ys().fold(f64::MIN, f64::max));
    // y range: from 0 when the data are non-negative and reach near 0; otherwise the
    // data range rounded out to whole tick steps (negative values, or values far from 0)
    let (y0, y1, ticks) = if dmin >= 0.0 && dmin < 0.3 * dmax {
        (0.0, nice_max(dmax.max(1e-12)), 4)
    } else {
        let span = (dmax - dmin).max(1e-12 * dmax.abs().max(1.0));
        let raw = span / 4.0;
        let p10 = 10f64.powf(raw.log10().floor());
        let step = [1.0, 2.0, 2.5, 5.0, 10.0].iter().map(|m| m * p10).find(|s| *s >= raw).unwrap_or(raw);
        let (lo, hi) = ((dmin / step).floor() * step, (dmax / step).ceil() * step);
        (lo, hi, ((hi - lo) / step).round().max(1.0) as usize)
    };
    let px = |x: f64| ml + (x - x0) / (x1 - x0) * (w - ml - mr);
    let py = |y: f64| mt + (1.0 - (y - y0) / (y1 - y0)) * (h - mt - mb);
    let dashes = ["", "7 4", "2 3"];
    let mut svg = format!(r#"<svg viewBox="0 0 {w} {h}" role="img" aria-label="{}" class="chart" data-fig="{}">"#, esc(&f.title), f.id);
    for i in 0..=ticks {
        let y = y0 + (y1 - y0) * i as f64 / ticks as f64;
        svg += &format!(r#"<line x1="{ml}" x2="{}" y1="{:.1}" y2="{:.1}" class="{}"/>"#, w - mr, py(y), py(y), if i == 0 { "axis" } else { "grid" });
        svg += &format!(r#"<text x="{}" y="{:.1}" class="tick" text-anchor="end">{}</text>"#, ml - 6.0, py(y) + 4.0, num(if y.abs() < (y1 - y0) * 1e-9 { 0.0 } else { y }));
    }
    let raw = (x1 - x0) / 6.0;
    let p10 = 10f64.powf(raw.log10().floor());
    let step = [1.0, 2.0, 2.5, 5.0, 10.0].iter().map(|m| m * p10).find(|s| *s >= raw).unwrap_or(raw);
    let mut x = (x0 / step).ceil() * step;
    while x <= x1 + 1e-9 {
        svg += &format!(r#"<text x="{:.1}" y="{}" class="tick" text-anchor="middle">{}</text>"#, px(x), h - mb + 17.0, num((x * 1e6).round() / 1e6));
        x += step;
    }
    svg += &format!(r#"<text x="{}" y="{}" class="tick" text-anchor="middle">{}</text>"#, (ml + w - mr) / 2.0, h - 6.0, esc(&f.x_label));
    for (i, s) in f.series.iter().enumerate() {
        let pts: Vec<String> = s.x.iter().zip(&s.y).map(|(x, y)| format!("{:.1},{:.1}", px(*x), py(*y))).collect();
        svg += &format!(r#"<polyline points="{}" class="line s{}" stroke-dasharray="{}"/>"#, pts.join(" "), i + 1, dashes[i % 3]);
    }
    svg += r#"<line class="cross" x1="0" x2="0" y1="12" y2="296" visibility="hidden"/></svg>"#;
    let legend: String = f
        .series
        .iter()
        .enumerate()
        .map(|(i, s)| format!(r#"<span class="key"><svg width="26" height="8" aria-hidden="true"><line x1="0" x2="26" y1="4" y2="4" class="line s{}" stroke-dasharray="{}"/></svg>{}</span>"#, i + 1, dashes[i % 3], esc(&s.name)))
        .collect();
    let data = serde_json::json!({
        "x": f.series[0].x, "x0": x0, "x1": x1, "ml": ml, "mr": mr, "w": w,
        "xl": f.x_label, "s": f.series.iter().map(|s| serde_json::json!({"n": s.name, "y": s.y})).collect::<Vec<_>>()
    });
    format!(
        r#"<figure id="{id}"><h3>{title}</h3><div class="legend">{legend}<span class="ylab">{yl}</span></div><div class="plot" data-series='{data}'>{svg}<div class="tip" hidden></div></div><figcaption>{cap}</figcaption></figure>"#,
        id = f.id,
        title = esc(&f.title),
        yl = esc(&f.y_label),
        data = data.to_string().replace('\'', "&#39;"),
        cap = esc(&f.caption)
    )
}

fn case_html(c: &Case) -> String {
    let unit = if c.unit.is_empty() { String::new() } else { format!(r#" <span class="unit">{}</span>"#, esc(&c.unit)) };
    format!(
        r#"<article class="case {cls}"><header><span class="id">{id}</span><span class="badge">{badge}</span></header><h4>{title}</h4><p class="ref">{rf}</p><dl><div><dt>Expected</dt><dd>{e}{unit}</dd></div><div><dt>Computed</dt><dd>{cmp}{unit}</dd></div><div><dt>|Δ|</dt><dd>{d}</dd></div><div><dt>Tolerance</dt><dd>{t}</dd></div></dl>{note}</article>"#,
        cls = if c.pass { "ok" } else { "bad" },
        id = c.id,
        badge = if c.pass { "✓ pass" } else { "✗ fail" },
        title = esc(&c.title),
        rf = esc(&c.reference),
        e = num(c.expected),
        cmp = num(c.computed),
        d = num((c.computed - c.expected).abs()),
        t = num(c.tolerance),
        note = if c.note.is_empty() { String::new() } else { format!(r#"<p class="note">{}</p>"#, esc(&c.note)) }
    )
}

/// Lower-case case-id prefixes of a group ("SWP-3" → "swp").
fn cs_ids(rep: &Report, g: &str) -> Vec<String> {
    let mut v: Vec<String> = vec![];
    for c in rep.cases.iter().filter(|c| c.group == g) {
        let p = c.id.rsplit_once('-').map(|(a, _)| a).unwrap_or(&c.id).to_lowercase();
        if !v.contains(&p) {
            v.push(p);
        }
    }
    v
}

pub fn render(rep: &Report, bench: &[Bench], extra_sections: &str) -> String {
    let total = rep.cases.len();
    let passed = rep.cases.iter().filter(|c| c.pass).count();
    let mut groups: Vec<String> = vec![];
    for c in &rep.cases {
        if !groups.contains(&c.group) {
            groups.push(c.group.clone());
        }
    }
    let fig = |id: &str| rep.figures.iter().find(|f| f.id == id).map(chart).unwrap_or_default();
    let mut body = String::new();
    for g in &groups {
        let cs: Vec<&Case> = rep.cases.iter().filter(|c| &c.group == g).collect();
        let ok = cs.iter().filter(|c| c.pass).count();
        body += &format!(r#"<section><h2>{} <span class="count">{}/{}</span></h2><div class="cases">"#, esc(g), ok, cs.len());
        for c in cs {
            body += &case_html(c);
        }
        body += "</div>";
        // figures named after a case prefix ("swp-…" for SWP-n) follow their group
        let prefixes: Vec<String> = cs_ids(rep, g);
        for f in rep.figures.iter().filter(|f| prefixes.iter().any(|p| f.id.starts_with(&format!("{p}-")))) {
            body += &chart(f);
        }
        if g.contains("Mansuripur") {
            body += &fig("fig2a");
            body += &fig("fig2b");
            body += &fig("fig5a");
        }
        body += "</section>";
    }
    let bench_html: String = bench.iter().map(|b| format!(r#"<div class="tile"><div class="tl">{}</div><div class="tv">{}</div><div class="td">{}</div></div>"#, esc(&b.label), esc(&b.value), esc(&b.detail))).collect();
    format!(
        r##"<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Polartrace physics validation report</title>
<style>
:root{{--bg:#f9f9f7;--surf:#fcfcfb;--ink:#0b0b0b;--ink2:#52514e;--mute:#898781;--grid:#e1e0d9;--axis:#c3c2b7;--s1:#2a78d6;--s2:#eb6834;--s3:#1baf7a;--ok:#0a7d0a;--bad:#d03b3b;--okbg:#e9f5e9}}
@media (prefers-color-scheme:dark){{:root{{--bg:#0d0d0d;--surf:#1a1a19;--ink:#f0efec;--ink2:#c3c2b7;--grid:#2c2c2a;--axis:#383835;--s1:#3987e5;--s2:#d95926;--s3:#199e70;--ok:#0ca30c;--bad:#e66767;--okbg:#12240f}}}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}}
main{{max-width:1040px;margin:0 auto;padding:20px 16px 60px}}
h1{{font-size:26px;line-height:1.2;margin:8px 0 6px}}h2{{font-size:19px;margin:36px 0 12px;padding-top:12px;border-top:1px solid var(--grid)}}h3{{font-size:15px;margin:0 0 6px}}h4{{font-size:14px;margin:6px 0 4px;font-weight:600}}
p{{margin:8px 0}}.lede{{color:var(--ink2);max-width:70ch}}.count{{font-weight:400;color:var(--mute);font-size:14px}}
.tiles{{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:16px 0}}
.tile{{background:var(--surf);border:1px solid var(--grid);border-radius:10px;padding:12px}}.tl{{color:var(--ink2);font-size:12px}}.tv{{font-size:24px;font-weight:650;margin:2px 0}}.td{{color:var(--mute);font-size:12px}}
.cases{{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}}
.case{{background:var(--surf);border:1px solid var(--grid);border-radius:10px;padding:12px}}
.case header{{display:flex;justify-content:space-between;font-size:12px;color:var(--mute)}}.case .id{{font-family:ui-monospace,Menlo,monospace}}
.badge{{font-weight:600;color:var(--ok)}}.bad .badge{{color:var(--bad)}}.bad{{border-color:var(--bad)}}
.ref{{color:var(--ink2);font-size:13px;margin:0 0 8px}}.note{{color:var(--mute);font-size:12px;margin:8px 0 0}}
dl{{display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;margin:0}}dl div{{min-width:0}}dt{{font-size:11px;color:var(--mute)}}dd{{margin:0;font-family:ui-monospace,Menlo,monospace;font-size:13px;overflow-wrap:anywhere}}.unit{{color:var(--mute);font-size:11px}}
figure{{margin:16px 0;background:var(--surf);border:1px solid var(--grid);border-radius:10px;padding:14px}}figcaption{{color:var(--ink2);font-size:13px;margin-top:6px}}
.legend{{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px;color:var(--ink2);align-items:center}}.key{{display:inline-flex;gap:6px;align-items:center}}.ylab{{margin-left:auto;color:var(--mute);font-size:12px}}
.plot{{position:relative}}.chart{{width:100%;height:auto;display:block;touch-action:pan-y}}
.grid{{stroke:var(--grid);stroke-width:1}}.axis{{stroke:var(--axis);stroke-width:1}}.tick{{fill:var(--mute);font-size:13px}}
.line{{fill:none;stroke-width:2;stroke-linejoin:round}}.s1{{stroke:var(--s1)}}.s2{{stroke:var(--s2)}}.s3{{stroke:var(--s3)}}.cross{{stroke:var(--axis);stroke-width:1}}
.tip{{position:absolute;top:6px;pointer-events:none;background:var(--surf);border:1px solid var(--axis);border-radius:8px;padding:6px 8px;font-size:12px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.12)}}
.tip b{{font-weight:600}}.two{{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px 28px}}
ul{{padding-left:20px;margin:6px 0}}li{{margin:3px 0}}code{{font-family:ui-monospace,Menlo,monospace;font-size:13px;background:var(--surf);border:1px solid var(--grid);border-radius:4px;padding:0 4px}}
table{{border-collapse:collapse;width:100%;font-size:13px}}td,th{{text-align:left;padding:6px 8px;border-bottom:1px solid var(--grid);vertical-align:top}}th{{color:var(--ink2);font-weight:600}}.scroll{{overflow-x:auto}}
</style></head><body><main>
<h1>Polartrace physics validation report</h1>
<p class="lede">Every number below is produced by the Rust engine (<code>pt validate</code>) and compared with a published value, a closed-form textbook result, or an independent implementation. Tolerances for values read off printed graphs are the reading precision and are stated per case.</p>
<div class="tiles"><div class="tile"><div class="tl">Validation cases</div><div class="tv">{passed} / {total}</div><div class="td">passing</div></div>{bench_html}</div>
<section><h2>Conventions you need to check results against</h2><div class="two"><ul>
<li>Time dependence <code>exp[i(k·r − ωt)]</code>; complex index <code>N = n + iκ</code>. Macleod's printed formulas use the conjugate.</li>
<li>Local bases (Chipman): <code>ŝ = k̂×η/|k̂×η|</code>, <code>p̂ = k̂×ŝ</code>, <code>p̂′ = k̂′×ŝ</code>, normal η oriented along the ray. Hence <code>r_s = −r_p</code> at normal incidence.</li>
<li>PRT: <code>P = O_out · diag(J, 1) · O_in⁻¹</code>; cumulative <code>P = P_N···P_1</code>.</li></ul><ul>
<li>Jones vectors are <code>(E_s, E_p)</code>; the cumulative Jones matrix maps the first surface's incident basis to the current exit basis.</li>
<li>Stokes: <code>S₁ = |E_s|² − |E_p|²</code>, <code>S₃ &gt; 0</code> for <code>(1, −i)/√2</code>.</li>
<li>Retardance is reported with the geometric rotation removed via the parallel-transport matrix <code>Q</code> (ideal reflection = <code>diag(1, −1)</code>).</li></ul></div></section>
{body}
<section><h2>Demonstration: large anisotropic stack</h2>{rp}</section>
{extra}
</main>
<script>
document.querySelectorAll('.plot').forEach(function(p){{
  var d=JSON.parse(p.dataset.series),svg=p.querySelector('svg'),tip=p.querySelector('.tip'),cr=p.querySelector('.cross');
  function move(e){{
    var r=svg.getBoundingClientRect(),sx=(e.clientX-r.left)/r.width*d.w;
    var f=(sx-d.ml)/(d.w-d.ml-d.mr);f=Math.max(0,Math.min(1,f));
    var xv=d.x0+f*(d.x1-d.x0),i=0,best=1e99;
    for(var k=0;k<d.x.length;k++){{var q=Math.abs(d.x[k]-xv);if(q<best){{best=q;i=k;}}}}
    var cx=d.ml+(d.x[i]-d.x0)/(d.x1-d.x0)*(d.w-d.ml-d.mr);
    cr.setAttribute('x1',cx);cr.setAttribute('x2',cx);cr.setAttribute('visibility','visible');
    var h='<b>'+d.xl+': '+(+d.x[i].toFixed(4))+'</b>';
    d.s.forEach(function(s){{h+='<br>'+s.n+': '+(+s.y[i].toPrecision(4));}});
    tip.innerHTML=h;tip.hidden=false;
    var left=cx/d.w*r.width+10;if(left+tip.offsetWidth>r.width)left=cx/d.w*r.width-tip.offsetWidth-10;
    tip.style.left=Math.max(0,left)+'px';
  }}
  svg.addEventListener('pointermove',move);svg.addEventListener('pointerdown',move);
  svg.addEventListener('pointerleave',function(){{tip.hidden=true;cr.setAttribute('visibility','hidden');}});
}});
</script></body></html>"##,
        passed = passed,
        total = total,
        bench_html = bench_html,
        body = body,
        rp = fig("rp"),
        extra = extra_sections
    )
}
