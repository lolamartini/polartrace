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
