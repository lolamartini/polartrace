#!/usr/bin/env python3
"""Assemble the single-file app: web/dist/index.html.

Inlines engine.js, the WebGPU driver (gpu.js, with its kernels), the UI (web/ui/*.js, joined by web/ui_source.py) and the stored conformance cases into app.html.
If web/pt_api.wasm exists (see README, "WebAssembly engine"), it is embedded
and the app uses the Rust engine instead of the JavaScript port.
"""
import base64, pathlib, subprocess, shutil, sys
here = pathlib.Path(__file__).parent
sys.path.insert(0, str(here))


def gpu_wgsl():
    """The browser's WebGPU kernels (web/gpu.js), f32 only: the native GPU backend's WGSL joined exactly as
    pt_gpu::shader_source(F32, pol) joins it, with and without the polarization lines (a Rust test compares
    them through --print-wgsl), plus the f32 prelude and eft.wgsl for the device probe."""
    w = here.parent / "crates" / "pt-gpu" / "src" / "wgsl"
    pre, eft, pol, trace = ((w / n).read_text() for n in ("f32.wgsl", "eft.wgsl", "pol.wgsl", "trace.wgsl"))

    def cut(src, *drop):
        # pt_gpu's cut: without the lines between `// TAG{` and `// }TAG`, for each tag in drop
        # (Rust's str::lines: split at \n, no empty last line, a trailing \r dropped)
        lines = src.split("\n")
        if lines and lines[-1] == "":
            lines.pop()
        out, end = [], None
        for line in (l[:-1] if l.endswith("\r") else l for l in lines):
            t = line.strip()
            if end:
                if t == end:
                    end = None
            elif t in ["// %s{" % d for d in drop]:
                end = "// }" + t[3:-1]
            else:
                out.append(line + "\n")
        return "".join(out)

    # plaid mode: the reduce, generate and aim passes, joined as pt_gpu's reduce_source(1, pol), gen_source(F32) and
    # aim_source(F32), and the trace kernel that keeps a ray's polarization figures only (figure_source)
    red, gen, aim, fig = ((w / n).read_text() for n in ("reduce.wgsl", "gen.wgsl", "aim.wgsl", "fig.wgsl"))
    return {"geo": "%s\n%s\n%s" % (pre, eft, cut(trace, "POL")), "pol": "%s\n%s\n%s\n%s" % (pre, eft, pol, cut(trace, "FIG")), "prelude": pre, "eft": eft,
            "figures": "%s\n%s\n%s\n%s\n%s" % (pre, eft, pol, fig, cut(trace, "FULL")),
            "reduce": "const W: u32 = 1u;\nconst RW: u32 = 24u;\n%s\n%s" % (eft, cut(red, "POL")),
            "reduce_pol": "const W: u32 = 1u;\nconst RW: u32 = 32u;\n%s\n%s" % (eft, cut(red)), "gen": "%s\n%s\n%s" % (pre, eft, gen), "aim": "%s\n%s\n%s" % (pre, eft, aim)}


# --print-wgsl geo|pol: the embedded kernel text, exactly (for the test against pt_gpu::shader_source)
if "--print-wgsl" in sys.argv:
    sys.stdout.write(gpu_wgsl()[sys.argv[sys.argv.index("--print-wgsl") + 1]])
    sys.exit(0)
from ui_source import ui_source
UI = ui_source()
if shutil.which("node"):
    subprocess.run(["node", "--check", str(here / "engine.js")], check=True)
    subprocess.run(["node", "--check", str(here / "gpu.js")], check=True)
    # the UI parts are one script only when joined: compile the joined text (a syntax error names its line there)
    subprocess.run(["node", "-e", "new (require('vm').Script)(require('fs').readFileSync(0, 'utf8'), { filename: 'web/ui (joined)' })"], input=UI.encode(), check=True)
# function declarations in one scope silently shadow each other: refuse them
import re, collections
for f, text in (("engine.js", (here / "engine.js").read_text()), ("web/ui", UI)):
    names = re.findall(r"^  (?:async )?function ([A-Za-z0-9_]+)", text, re.M)
    dup = [n for n, c in collections.Counter(names).items() if c > 1]
    assert not dup, f + ": function declared twice: " + ", ".join(dup)
html = (here / "app.html").read_text()


def riidb_json():
    """The embedded refractiveindex.info database (data/riidb-*.bin, see tools/riidb_build.py) as base64."""
    d = here.parent / "data"
    ix, nm = d / "riidb-index.bin", d / "riidb-num.bin"
    if not (ix.exists() and nm.exists()):
        print("warning: data/riidb-*.bin missing: the build has no material database")
        return "null"
    import json
    return json.dumps({"index": base64.b64encode(ix.read_bytes()).decode(), "num": base64.b64encode(nm.read_bytes()).decode()})


def fonts_css():
    """IBM Plex Sans (variable: weight and width; Latin and Greek) and IBM Plex Mono, inlined as @font-face (OFL, fonts/)."""
    f = here / "fonts"
    lat = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"
    grk = "U+0370-0377,U+037A-037F,U+0384-038A,U+038C,U+038E-03A1,U+03A3-03FF"
    faces = [
        ("PT Plex Sans", "ibm-plex-sans-latin-standard-normal.woff2", "100 700", "85% 100%", lat),
        ("PT Plex Sans", "ibm-plex-sans-greek-standard-normal.woff2", "100 700", "85% 100%", grk),
        ("PT Plex Mono", "ibm-plex-mono-latin-400-normal.woff2", "400", None, lat),
        ("PT Plex Mono", "ibm-plex-mono-latin-500-normal.woff2", "500 700", None, lat),
    ]
    out = []
    for fam, fn, w, st, ur in faces:
        p = f / fn
        if not p.exists():
            print("warning: font missing:", fn)
            continue
        b = base64.b64encode(p.read_bytes()).decode()
        out.append("@font-face{font-family:'%s';src:url(data:font/woff2;base64,%s) format('woff2');font-weight:%s;%sfont-style:normal;font-display:swap;unicode-range:%s}" % (fam, b, w, ("font-stretch:%s;" % st) if st else "", ur))
    return "\n".join(out)


# the release version: Cargo.toml is the only place it is written
VERSION = re.search(r'^version = "([^"]+)"', (here.parent / "Cargo.toml").read_text(), re.M).group(1)


def engine_js():
    """engine.js with the release version in place of its placeholder."""
    text = (here / "engine.js").read_text()
    assert text.count("'@VERSION@'") == 1, "web/engine.js: the version placeholder is missing"
    return text.replace("'@VERSION@'", "'" + VERSION + "'")


def version_badge():
    """The badge beside the name: the release version (Cargo.toml), linked to the commit this build was made from."""
    ver = VERSION
    repo, sha = "https://github.com/lolamartini/polartrace", ""
    try:
        sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=here, capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        pass
    url = repo + "/commit/" + sha if sha else repo
    tip = "Polartrace %s%s. Opens the source of this build on GitHub." % (ver, ", build " + sha[:7] if sha else "")
    return '<a href="%s" target="_blank" rel="noopener" title="%s">v%s</a>' % (url, tip, ver)


import sys
# --split DIR: the website build. The material database and the stored conformance cases go to DIR as
# separate files, fetched by the page only when needed, so the app itself downloads quickly.
split = pathlib.Path(sys.argv[sys.argv.index("--split") + 1]) if "--split" in sys.argv else None
wasm = here / "pt_api.wasm"
parts = {
    "<!--__VERSION_BADGE__-->": version_badge(),
    "/*__FONTS__*/": fonts_css(),
    "/*__ENGINE__*/": engine_js(),
    "/*__UI__*/": UI,
    # the WebGPU driver and its kernels, as text: only the Script and Notebook workers load it
    "/*__GPU__*/": "self.PT_GPU_WGSL = " + __import__("json").dumps(gpu_wgsl()) + ";\n" + (here / "gpu.js").read_text(),
    "/*__CASES__*/[]": (here / "conformance_cases.json").read_text(),
    "/*__RIIDB__*/null": riidb_json(),
    "/*__WASM__*/null": '"' + base64.b64encode(wasm.read_bytes()).decode() + '"' if wasm.exists() else "null",
    "/*__RIIDB_URL__*/null": "null",
    "/*__CASES_URL__*/null": "null",
}
if split:
    split.mkdir(parents=True, exist_ok=True)
    for w in ("index", "num"):
        shutil.copy2(here.parent / "data" / ("riidb-" + w + ".bin"), split / ("riidb-" + w + ".bin"))
    shutil.copy2(here / "conformance_cases.json", split / "conformance_cases.json")
    parts.update({"/*__CASES__*/[]": "[]", "/*__RIIDB__*/null": "null",
                  "/*__RIIDB_URL__*/null": '"' + split.name + '/"', "/*__CASES_URL__*/null": '"' + split.name + '/conformance_cases.json"'})
for k, v in parts.items():
    assert k in html, k
    html = html.replace(k, v.replace("</script", "<\\/script"))
out = (split.parent / "app.html") if split else (here / "dist" / "index.html")
out.parent.mkdir(exist_ok=True)
out.write_text(html)
print("wrote", out, len(html) // 1024, "KiB", "(wasm embedded)" if wasm.exists() else "(JavaScript engine)")
