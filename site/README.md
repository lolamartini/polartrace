# polartrace.studio

The public website: a landing page (`index.html`) with screenshots (`img/`) and
short recordings (`media/`), and the workbench itself as `app.html`.

The landing page is kept in parts in `src/`, joined in file-name order into
`dist/index.html` by `build.py` (one page, one script scope; the parts are only for
readable file sizes):

| Part | Holds |
|---|---|
| `00-head.html`, `01-style.css` | the head and all of the page's CSS |
| `02-nav-hero-demos.html` | the header, the section rail, the title and the demo carousel's markup |
| `03-sections.html` | the sections from the workbench to the tutorials |
| `04-contact-footer.html` | contact, footer, and the opening of the script |
| `05-bench.js` | the polarizer-and-waveplate demo |
| `06-demos-optics.js`, `07-demos-more.js` | the other demos |
| `08-physics.js` | the "The physics" explainers |
| `09-carousel-background-playground.js` | the carousel, full screen, the section rail, the background, the playground overlay |

`app.html` is not stored here. It is the build of `web/`, so the site always ships the
current workbench. The website's copy leaves the material database and the stored test
cases in `dist/data/`, fetched only when needed, so the app opens quickly; the
standalone `web/dist/index.html` keeps everything in one file for offline use.

```bash
python3 site/build.py      # writes site/dist/, ready to serve
python3 -m http.server -d site/dist 8000
node site/check.mjs        # browser checks of site/dist (needs Playwright)
```

`.github/workflows/site.yml` builds `site/dist/` and deploys it to GitHub Pages on
every push to `main` that touches `site/`, `web/` or `docs/`, after `check.mjs` passes
(page errors, the first screen, every demo drawing, links, the playground opening). `CNAME` tells Pages
to serve it at polartrace.studio.

The screenshots `img/tolerance.webp`, `img/measured.webp`, `img/synth.webp` and `img/grating.webp` and the three recordings in
`media/` are made by `tools/site_media/capture.mjs` (Playwright, dark theme); see the
comment at its top to re-run it after the workbench changes.

The twelve demos in the "Try the physics" carousel at the top of the page are drawn by
the page's own script from closed forms (Jones calculus, Fresnel, thin-film matrices,
exact meridional ray tracing, the Hankel transform of an annular pupil, uniaxial plate
retardance, Lyot stages, Frocht's disk stresses, GRIN sinusoids, scalar grating
efficiency, nodal aberration theory) and one small Monte Carlo (stray light), with the
engine's conventions; they do not load the engine.

On a desktop the title and the carousel fill the first screen together; the corner
button puts the whole carousel in full screen, where the bar, arrows, swipes and the
arrow keys still switch demos. The rail on the left (wide screens) marks the section in
view and jumps to any other; scrolling snaps gently to section starts.
