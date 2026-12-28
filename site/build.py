"""Assemble the website for polartrace.studio into site/dist/.

    python3 site/build.py

Builds the workbench (web/build.py) and copies it in as app.html, next to the
landing page (index.html, joined from the parts in site/src/ in file-name order), its screenshots (img/), recordings (media/) and the
IBM Plex fonts shared with the workbench (web/fonts/), and the documentation (docs/*.md)
rendered as pages under docs/ by site/docs.py, with robots.txt, sitemap.xml and 404.html. site/dist/ is what gets
deployed; it is not committed.
"""
import pathlib, shutil, subprocess, sys

here = pathlib.Path(__file__).resolve().parent
root = here.parent
dist = here / "dist"

subprocess.run([sys.executable, str(root / "web" / "build.py")], check=True)

if dist.exists():
    shutil.rmtree(dist)
dist.mkdir()
# the landing page is kept in parts (markup, style, and the script by topic); joined, they are index.html
(dist / "index.html").write_bytes(b"".join(p.read_bytes() for p in sorted((here / "src").iterdir()) if p.is_file()))
shutil.copy2(here / "CNAME", dist / "CNAME")
shutil.copy2(here / "favicon.svg", dist / "favicon.svg")
shutil.copytree(here / "img", dist / "img")
shutil.copytree(here / "media", dist / "media")
shutil.copytree(root / "web" / "fonts", dist / "fonts")
# the website's app: the same build, with the material database and test cases as separate files (data/)
subprocess.run([sys.executable, str(root / "web" / "build.py"), "--split", str(dist / "data")], check=True)
(dist / ".nojekyll").write_text("")
# the documentation (docs/*.md) as pages of the site, then what search engines look for
sys.path.insert(0, str(here))
import docs
pages = ["/"] + docs.build(dist)
(dist / "robots.txt").write_text("User-agent: *\nAllow: /\n\nSitemap: https://polartrace.studio/sitemap.xml\n")
(dist / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + "".join(f"  <url><loc>https://polartrace.studio{u}</loc></url>\n" for u in pages) + "</urlset>\n")
print("wrote", dist)
