# polartrace.studio

The public website: a landing page (`index.html`) with screenshots (`img/`) and
short recordings (`media/`), and the workbench itself as `app.html`.

`app.html` is not stored here. It is the single-file build of `web/`, so the site
always ships the current workbench:

```bash
python3 site/build.py      # writes site/dist/, ready to serve
python3 -m http.server -d site/dist 8000
```

`.github/workflows/site.yml` builds `site/dist/` and deploys it to GitHub Pages on
every push to `main` that touches `site/`, `web/` or `docs/`. `CNAME` tells Pages
to serve it at polartrace.studio.

The screenshots `img/tolerance.webp`, `img/measured.webp`, `img/synth.webp` and `img/grating.webp` and the three recordings in
`media/` are made by `tools/site_media/capture.mjs` (Playwright, dark theme); see the
comment at its top to re-run it after the workbench changes.

The eight demos in the "Try the physics" carousel at the top of the page are drawn by
the script at the end of `index.html` from closed forms (Jones calculus, Fresnel,
thin-film matrices, exact meridional ray tracing, the Hankel transform of an annular
pupil, uniaxial plate retardance, Lyot stages, Frocht's disk stresses), with the
engine's conventions; they do not load the engine.

On a desktop the title and the carousel fill the first screen together; the corner
button puts the whole carousel in full screen, where the bar, arrows, swipes and the
arrow keys still switch demos. The rail on the left (wide screens) marks the section in
view and jumps to any other; scrolling snaps gently to section starts.
