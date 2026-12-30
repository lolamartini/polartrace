# polartrace.studio

The public website: a landing page (`index.html`) with screenshots (`img/`) and
short recordings (`media/`), and the workbench itself as `app.html`.

The landing page is kept in parts in `src/`, joined in file-name order into
`dist/index.html` by `build.py` (one page, one script scope; the parts are only for
readable file sizes):

| Part | Holds |
|---|---|
| `00-head.html`, `01-style.css` | the head and all of the page's CSS |
| `02-nav-hero-demos.html` | the header, the section rail, the title, and the demo carousel's markup |
| `03-sections.html` | the sections from the workbench to the tutorials: plain words (`#why`), validation, the feature sections, Python (`#script`), gallery, playground, tutorials |
| `04-contact-footer.html` | who made it (`#about`), contact, footer, and the opening of the script |
| `05-bench.js` | the polarizer-and-waveplate demo |
| `06-demos-optics.js`, `07-demos-more.js` | the other demos |
| `08-physics.js` | the "The physics" explainers |
| `09-carousel-background-playground.js` | the carousel, full screen, the section rail, the background, the playground overlay |

`app.html` is not stored here. It is the build of `web/`, so the site always ships the
current workbench. The website's copy leaves the material database and the stored test
cases in `dist/data/`, fetched only when needed, so the app opens quickly; the
standalone `web/dist/index.html` keeps everything in one file for offline use.

## Documentation pages and search engines

`docs.py` (called by `build.py`) renders `docs/tutorials/*.md`, `docs/technical-reference.md` and
`docs/validation.md` and `docs/large-traces.md` to pages under `dist/docs/`, one clean address each
(`/docs/tutorials/01-achromatic-doublet/`), styled by `docs.css`. Links between the Markdown files become
links between the pages, links to other files in the repository go to GitHub, and ```` ```latex ````
blocks are typeset at build time with the KaTeX in `vendor/katex/` (needs node; without it they stay as
source). It needs `pip install markdown`. A new tutorial `docs/tutorials/NN-name.md` is picked up by itself;
add it to the list on the landing page (`03-sections.html`) and to `docs/tutorials/README.md`.

`build.py` also writes `robots.txt`, `sitemap.xml` (the landing page and every documentation page) and
`404.html`. The landing page's head (`00-head.html`) carries the description, the link-preview tags and the
structured data (JSON-LD: the software, its author, the source). `img/og.jpg` is the link-preview picture
(1200 x 630: the logo, the title, and the workbench).

Numbers quoted on the page (490 validation cases, 817 conformance requests, 1,660 glasses, 3,576 database
pages) are written by hand in `02-nav-hero-demos.html` and `03-sections.html`: search for
the old number when one changes. The speeds come from `python3 tools/bench.py`, run on a quiet laptop: its
report gives the figures with their conditions, and lists every line that quotes one.

```bash
pip install markdown       # once
python3 site/build.py      # writes site/dist/, ready to serve
python3 -m http.server -d site/dist 8000
node site/check.mjs        # browser checks of site/dist (needs Playwright)
```

`.github/workflows/site.yml` builds `site/dist/` and deploys it to GitHub Pages on
every push to `main` that touches `site/`, `web/`, or `docs/`, after `check.mjs` passes
(page errors, the first screen, every demo drawing, links, the playground opening). `CNAME` tells Pages
to serve it at polartrace.studio.

The screenshots `img/tolerance.webp`, `img/measured.webp`, `img/synth.webp`, `img/grating.webp` and `img/fasttrace.webp` and the three recordings in
`media/` are made by `tools/site_media/capture.mjs` (Playwright, dark theme); see the
comment at its top to re-run it after the workbench changes. `fasttrace.webp` shows the speed of the machine
that takes it: `CAPTURE_CHANNEL=chrome CAPTURE_HEADED=1 node tools/site_media/capture.mjs fast` uses the installed
Chrome and its graphics card, where headless Chromium falls back to a software one and the picture leaves the speed out.

The twelve demos in the "Try the physics" carousel at the top of the page are drawn by
the page's own script from closed forms (Jones calculus, Fresnel, thin-film matrices,
exact meridional ray tracing, the Hankel transform of an annular pupil, uniaxial plate
retardance, Lyot stages, Frocht's disk stresses, GRIN sinusoids, scalar grating
efficiency, nodal aberration theory) and one small Monte Carlo (stray light), with the
engine's conventions; they do not load the engine.

On a desktop the title and the carousel fill the first screen together; the corner
button puts the whole carousel in full screen, where the bar, arrows, swipes and the
arrow keys still switch demos. The rail on the left (wide screens) marks the section in
view and jumps to any other. The page itself has no scroll snapping: with it, one click of a mouse wheel
was pulled back to where it started.

## The version badge and preview mode

The badge beside the name in the workbench shows the release version and links to the commit the copy was built
from. The version is written in one place, `version` in the workspace's `Cargo.toml`: change it there and the badge,
the engines, saved files, reports, and the Python package all follow (`web/build.py` puts it into the built page and
takes the commit from git).

Add `?preview` to the address and the badge reads "Preview" instead, with no link:
`app.html?preview`, or `https://polartrace.studio/?preview` for the playground on the landing page. Use it for any
screenshot, video, or demo that should not date when the version changes. `tools/site_media/capture.mjs` always
uses it, so the pictures and videos in `img/` and `media/` never show a version number.
