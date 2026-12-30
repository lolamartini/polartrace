"""The documentation pages of polartrace.studio: docs/*.md rendered to site/dist/docs/.

Called by site/build.py. Each Markdown file becomes its own page at a clean address
(docs/tutorials/01-achromatic-doublet.md -> /docs/tutorials/01-achromatic-doublet/), so the
tutorials, the technical reference, and the validation account can be read, linked and
found by search engines on the site itself. Needs the `markdown` package
(pip install markdown). Formulas (```latex blocks) are typeset at build time by KaTeX
(site/vendor/katex) when node is available, and shown as source otherwise.
"""
import html, json, pathlib, re, shutil, subprocess

import markdown

here = pathlib.Path(__file__).resolve().parent
root = here.parent
SITE = "https://polartrace.studio"
REPO = "https://github.com/lolamartini/polartrace"

# source file (under docs/) -> address on the site, in reading order
PAGES = [("tutorials/README.md", "/docs/")]
PAGES += [("tutorials/" + p.name, "/docs/tutorials/" + p.stem + "/") for p in sorted((root / "docs" / "tutorials").glob("[0-9]*.md"))]
PAGES += [("tutorials/release-checklist.md", "/docs/tutorials/release-checklist/"),
          ("technical-reference.md", "/docs/technical-reference/"),
          ("validation.md", "/docs/validation/"),
          ("large-traces.md", "/docs/large-traces/")]
URL = dict(PAGES)

LOGO = ('<svg viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f2cd43"/>'
        '<stop offset=".3" stop-color="#e7843a"/><stop offset=".5" stop-color="#c8395f"/><stop offset=".68" stop-color="#7144b8"/>'
        '<stop offset=".84" stop-color="#2e6fd8"/><stop offset="1" stop-color="#22ad9c"/></linearGradient></defs>'
        '<circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="1.5"/>'
        '<ellipse cx="16" cy="16" rx="12.5" ry="5.6" transform="rotate(-32 16 16)" fill="none" stroke="url(#g)" stroke-width="2.6"/>'
        '<circle cx="16" cy="16" r="1.9" fill="currentColor"/></svg>')

CSS = (here / "docs.css").read_text()


def slug(text, sep="-"):
    """Heading ids as GitHub makes them, so links written for GitHub keep working."""
    return re.sub(r"\s", sep, re.sub(r"[^\w\- ]", "", text.strip().lower()))


def katex(blocks):
    """Typeset LaTeX display formulas with the vendored KaTeX; None for each when node is missing."""
    if not blocks or not shutil.which("node"):
        return [None] * len(blocks)
    js = ("const k=require(process.argv[1]);const a=JSON.parse(require('fs').readFileSync(0,'utf8'));"
          "process.stdout.write(JSON.stringify(a.map(t=>{try{return k.renderToString(t,{displayMode:true,throwOnError:true})}catch(e){return null}})))")
    r = subprocess.run(["node", "-e", js, str(here / "vendor" / "katex" / "katex.min.js")], input=json.dumps(blocks).encode(), capture_output=True)
    return json.loads(r.stdout) if r.returncode == 0 else [None] * len(blocks)


def link(href, src):
    """A link written relative to its Markdown file, as an address on the site (or on GitHub for files that are not pages)."""
    if re.match(r"[a-z]+:|#", href):
        return href
    path, _, frag = href.partition("#")
    target = (root / "docs" / src).parent.joinpath(path).resolve()
    try:
        rel = target.relative_to(root / "docs").as_posix()
    except ValueError:
        rel = None
    if rel in URL:
        return URL[rel] + ("#" + frag if frag else "")
    try:
        return REPO + "/blob/main/" + target.relative_to(root).as_posix() + ("#" + frag if frag else "")
    except ValueError:
        return href


def page(title, desc, url, body, *, toc="", math=False, nav="", kind="TechArticle", robots=""):
    ld = {"@context": "https://schema.org", "@type": kind, "headline": title, "description": desc, "url": SITE + url, "inLanguage": "en",
          "author": {"@type": "Person", "name": "Lola Rosa Martinez", "url": "https://lola.art/"},
          "isPartOf": {"@type": "WebSite", "name": "Polartrace", "url": SITE + "/"},
          "about": {"@type": "SoftwareApplication", "name": "Polartrace", "url": SITE + "/"}}
    e = html.escape
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#090d13">
<title>{e(title)} · Polartrace</title>
<meta name="description" content="{e(desc)}">
<meta name="author" content="Lola Rosa Martinez">
{robots}<link rel="canonical" href="{SITE}{url}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Polartrace">
<meta property="og:url" content="{SITE}{url}">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:image" content="{SITE}/img/og.jpg">
<meta name="twitter:card" content="summary_large_image">
{'<link rel="stylesheet" href="/vendor/katex/katex.min.css">' if math else ''}
<style>{CSS}</style>
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
</head>
<body>
<header class="nav"><div class="wrap">
  <a class="logo" href="/" aria-label="Polartrace home">{LOGO}Polartrace</a>
  <nav aria-label="Documentation"><a href="/docs/">Tutorials</a><a href="/docs/technical-reference/">Technical reference</a><a href="/docs/validation/">Validation</a><a href="{REPO}">GitHub</a></nav>
  <span class="sp"></span>
  <a class="btn" href="/app.html">Open the workbench</a>
</div></header>
<main class="wrap{' has-toc' if toc else ''}">
{toc}<article class="doc">
{body}
{nav}</article>
</main>
<footer><div class="wrap">
  <p>Polartrace is a polarization ray tracer and lens-design workbench, made by <a href="https://lola.art">Lola Rosa Martinez</a> with Claude. Free and open source under the MIT or Apache-2.0 license.</p>
  <p><a href="/">polartrace.studio</a> · <a href="/docs/">Tutorials</a> · <a href="/docs/technical-reference/">Technical reference</a> · <a href="/docs/validation/">Validation</a> · <a href="{REPO}">Source</a></p>
</div></footer>
</body>
</html>
"""


def build(dist):
    """Write every documentation page under dist/docs/ and return their addresses."""
    shutil.copytree(here / "vendor", dist / "vendor")
    tutorials = [(s, u) for s, u in PAGES if re.match(r"tutorials/\d", s)]
    for src, url in PAGES:
        text = (root / "docs" / src).read_text()
        formulas = []
        def hold(m):
            formulas.append(m.group(1).strip())
            return f"\n\nPTFORMULA{len(formulas) - 1}END\n\n"
        text = re.sub(r"^```latex\n(.*?)\n```$", hold, text, flags=re.S | re.M)
        text = re.sub(r"^(\s*)- \[ \] ", r"\1- ☐ ", text, flags=re.M)
        md = markdown.Markdown(extensions=["tables", "fenced_code", "sane_lists", "toc"], extension_configs={"toc": {"slugify": slug}})
        body = md.convert(text)
        for i, (tex, out) in enumerate(zip(formulas, katex(formulas))):
            shown = f'<div class="eq">{out}</div>' if out else f'<pre class="eq-src"><code>{html.escape(tex)}</code></pre>'
            body = body.replace(f"<p>PTFORMULA{i}END</p>", shown)
        body = re.sub(r'href="([^"]+)"', lambda m: 'href="' + html.escape(link(html.unescape(m.group(1)), src), quote=True) + '"', body)
        body = body.replace("<table>", '<div class="tbl"><table>').replace("</table>", "</table></div>")
        m = re.search(r"<h1[^>]*>(.*?)</h1>", body, re.S)
        title = html.unescape(re.sub(r"<[^>]+>", "", m.group(1))) if m else "Polartrace documentation"
        first = re.search(r"<p>(.*?)</p>", body, re.S)
        desc = html.unescape(re.sub(r"<[^>]+>", "", first.group(1))) if first else title
        desc = re.sub(r"\s+", " ", desc).strip()
        if len(desc) > 158:
            desc = desc[:157].rsplit(" ", 1)[0].rstrip(",;:") + "…"
        heads = [t for t in md.toc_tokens[0]["children"]] if md.toc_tokens and md.toc_tokens[0].get("children") else []
        toc = ""
        if len(heads) > 5:
            toc = '<nav class="toc" aria-label="On this page"><b>On this page</b><ol>' + "".join(
                f'<li><a href="#{h["id"]}">{h["name"]}</a></li>' for h in heads) + "</ol></nav>\n"
        nav = ""
        if (src, url) in tutorials:
            i = tutorials.index((src, url))
            prev = f'<a href="{tutorials[i - 1][1]}">← Tutorial {i}</a>' if i else '<a href="/docs/">← All tutorials</a>'
            nxt = f'<a href="{tutorials[i + 1][1]}">Tutorial {i + 2} →</a>' if i + 1 < len(tutorials) else '<a href="/docs/technical-reference/">Technical reference →</a>'
            nav = f'<nav class="pn" aria-label="More tutorials">{prev}{nxt}</nav>\n'
        nav += f'<p class="src">This page is <a href="{REPO}/blob/main/docs/{src}">docs/{src}</a> in the repository. Found a mistake? <a href="{REPO}/issues">Tell me</a>.</p>\n'
        out = dist / url.strip("/") / "index.html"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(page(title, desc, url, body, toc=toc, math=bool(formulas), nav=nav))
    missing = page("Page not found", "This address is not part of polartrace.studio.", "/404.html",
                   '<h1>Nothing at this address</h1>\n<p>The ray left the system without reaching a surface. Try the <a href="/">front page</a>, the <a href="/docs/">tutorials</a>, or open the <a href="/app.html">workbench</a>.</p>',
                   kind="WebPage", robots='<meta name="robots" content="noindex">\n')
    (dist / "404.html").write_text(missing)
    return [u for _, u in PAGES]
