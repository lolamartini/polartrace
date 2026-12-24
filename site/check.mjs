#!/usr/bin/env node
// Browser checks of the built website (site/dist), run in CI before every deploy.
//
//     python3 site/build.py && node site/check.mjs
//
// Serves site/dist on a local port, opens it in headless Chromium (Playwright) at desktop and phone
// sizes, and fails if the page throws, a demo draws nothing, the first demo does not fit on the first
// screen, the page scrolls sideways on a phone, a link or button points at something that is not
// there, or the playground does not open and trace. Each failure is printed with what was expected.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const root = path.dirname(here);
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch (e) { pw = createRequire('/opt/')('playwright'); } // CI installs it; some machines have it preinstalled
const { chromium, devices } = pw;

const fails = [];
const check = (ok, what) => { if (!ok) fails.push(what); console.log((ok ? '  ok   ' : '  FAIL ') + what); };

// ── static checks: everything the page points at exists ──
const page = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const uiDir = path.join(root, 'web', 'ui'); // the workbench UI, in parts (web/ui_source.py)
const ui = fs.readdirSync(uiDir).filter((f) => f.endsWith('.js')).sort().map((f) => fs.readFileSync(path.join(uiDir, f), 'utf8')).join('');
console.log('links and references');
const ids = new Set([...page.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const anchors = new Set([...page.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]).filter((a) => a !== 'playground-open'));
for (const a of anchors) check(ids.has(a), 'link #' + a + ' has a target on the page');
const files = new Set([...page.matchAll(/(?:src|href|poster)="((?:img|media|fonts)\/[^"#?]+)"/g)].map((m) => m[1]));
for (const f of files) check(fs.existsSync(path.join(dist, f)), 'file ' + f + ' exists');
const exStart = ui.indexOf('const EXAMPLES = {');
const exNames = new Set([...ui.slice(exStart, exStart + 2e6).matchAll(/^    '([^']+)': /gm)].map((m) => m[1]));
for (const n of new Set([...page.matchAll(/data-open="([^"]*)"/g)].map((m) => m[1]).filter((n) => n && !/['+]/.test(n))))
  check(exNames.has(n.replace(/&amp;/g, '&')), 'example "' + n + '" exists in the playground');

// the documentation pages (site/docs.py): every page linked from the landing page or the sitemap exists, and so does
// every page and heading the documentation links to within the site
const docLinks = new Set([...page.matchAll(/href="(docs\/[^"#?]*)"/g)].map((m) => '/' + m[1]));
const sitemap = fs.readFileSync(path.join(dist, 'sitemap.xml'), 'utf8');
for (const m of sitemap.matchAll(/<loc>https:\/\/polartrace\.studio(\/docs\/[^<]*)<\/loc>/g)) docLinks.add(m[1]);
check(docLinks.size >= 13, 'the sitemap and the page list the documentation (' + docLinks.size + ' pages)');
const docFile = (u) => path.join(dist, u, 'index.html');
let docBad = 0, docSeen = 0;
for (const u of docLinks) {
  if (!fs.existsSync(docFile(u))) { check(false, 'documentation page ' + u + ' exists'); continue; }
  const html = fs.readFileSync(docFile(u), 'utf8');
  for (const m of html.matchAll(/href="(\/docs\/[^"#]*|)(?:#([^"]*))?"/g)) {
    if (!m[1] && !m[2]) continue;
    docSeen++;
    const target = m[1] ? docFile(m[1]) : docFile(u);
    const ok = fs.existsSync(target) && (!m[2] || fs.readFileSync(target, 'utf8').includes('id="' + decodeURIComponent(m[2]) + '"'));
    if (!ok) { docBad++; check(false, u + ' links to ' + m[1] + (m[2] ? '#' + m[2] : '') + ', which exists'); }
  }
}
check(docBad === 0 && docSeen > 0, 'links between the documentation pages resolve (' + docSeen + ')');
for (const f of ['robots.txt', '404.html']) check(fs.existsSync(path.join(dist, f)), 'file ' + f + ' exists');
check(/"@type": ?"SoftwareApplication"/.test(page), 'the page describes the software for search engines (JSON-LD)');

// ── a static server for site/dist ──
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.json': 'application/json', '.bin': 'application/octet-stream' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = path.join(dist, u.endsWith('/') ? u + 'index.html' : u);
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port + '/';

const browser = await chromium.launch();
async function open(opts) {
  const p = await browser.newPage(opts);
  p.errs = [];
  p.on('pageerror', (e) => p.errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon|net::ERR_ABORTED/.test(m.text())) p.errs.push(m.text()); });
  return p;
}

try {
  // ── desktop: the first screen, every demo, every explainer ──
  for (const [w, h] of [[1280, 720], [1440, 900], [1985, 925]]) {
    console.log('desktop ' + w + '×' + h);
    const p = await open({ viewport: { width: w, height: h } });
    await p.goto(base); await p.waitForTimeout(1200);
    // measure with the page's own fonts, not a fallback that is still standing in for them
    const fonts = await p.evaluate(async () => { await document.fonts.ready; return document.fonts.check('500 13.5px Plex') && document.fonts.check('500 13px "Plex Mono"'); });
    check(fonts, 'the page fonts (IBM Plex) load');
    await p.waitForTimeout(300);
    const first = await p.evaluate(() => {
      const s = document.querySelector('.slide').getBoundingClientRect(), dots = [...document.querySelectorAll('.dots button')];
      // lines of the bar: buttons of different heights share a line when their centres are within a few pixels
      const cs = dots.map((d) => { const r = d.getBoundingClientRect(); return r.top + r.height / 2; }).sort((a, b) => a - b);
      const rows = 1 + cs.slice(1).filter((c, k) => c - cs[k] > 8).length;
      return { bottom: s.bottom, rows, n: dots.length, slides: document.querySelectorAll('.slide').length };
    });
    check(first.bottom <= h + 1, 'the first demo fits on the first screen (bottom ' + Math.round(first.bottom) + ' px of ' + h + ')');
    check(first.rows === 1, 'the demo bar is one line (' + first.rows + ' lines)');
    check(first.n === first.slides, 'one dot per demo (' + first.n + ' dots, ' + first.slides + ' demos)');
    if (w === 1440) {
      for (let i = 0; i < first.slides; i++) {
        await p.click('.dots button[data-i="' + i + '"]'); await p.waitForTimeout(700);
        const r = await p.evaluate((i) => {
          const s = document.querySelectorAll('.slide')[i], cv = s.querySelector('canvas'), g = cv.getContext('2d');
          const d = g.getImageData(0, 0, cv.width, cv.height).data; let lit = 0;
          for (let k = 3; k < d.length; k += 4 * 7) if (d[k] > 0) lit++;
          const ro = [...s.querySelectorAll('.ro b')].map((b) => b.textContent.trim());
          return { id: s.id, lit, total: d.length / 28, ro, filled: ro.filter((t) => /[1-9]|[A-Za-z]{3}/.test(t)).length };
        }, i);
        check(r.lit > r.total * 0.005, 'demo ' + r.id + ' draws (' + (100 * r.lit / r.total).toFixed(1) + '% of its canvas)');
        if (r.ro.length) check(r.filled > 0, 'demo ' + r.id + ' fills in its readouts (' + r.ro.join(' | ') + ')');
      }
      // the Monte Carlo demo really traces (its picture alone would look fine without rays)
      if (await p.$('#sc-n')) {
        await p.click('.dots button[data-i="' + (first.slides - 1) + '"]'); await p.waitForTimeout(2500);
        const n = await p.evaluate(() => parseFloat(document.querySelector('#sc-n').textContent) || 0);
        check(n >= 20, 'the stray-light demo traces rays (' + n + 'k after 2.5 s)');
      }
      // the waveplate sweep keeps the slide still
      await p.click('.dots button[data-i="0"]'); await p.waitForTimeout(500);
      const sweep = await p.$('#sw');
      if (sweep) {
        await sweep.click(); const hs = new Set();
        for (let k = 0; k < 30; k++) { hs.add(await p.evaluate(() => Math.round(document.querySelector('.slide').getBoundingClientRect().height))); await p.waitForTimeout(100); }
        await sweep.click();
        check(hs.size === 1, 'the waveplate sweep keeps the slide height steady (' + [...hs].join(', ') + ' px)');
      }
      // every physics explainer opens with a title
      const keys = await p.evaluate(() => [...new Set([...document.querySelectorAll('[data-phys]')].map((b) => b.dataset.phys))]);
      for (const k of keys) {
        const t = await p.evaluate((k) => { const b = document.querySelector('[data-phys="' + k + '"]'); b.click(); const px = document.querySelector('.px'); const t = px && px.querySelector('h2, h3') ? px.querySelector('h2, h3').textContent.trim() : ''; document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return t; }, k);
        check(t.length > 3, 'explainer "' + k + '" opens' + (t ? ' (' + t + ')' : ''));
        await p.waitForTimeout(80);
      }
    }
    check(p.errs.length === 0, 'no errors in the page' + (p.errs.length ? ': ' + p.errs.slice(0, 3).join(' | ') : ''));
    await p.close();
  }

  // ── phone ──
  console.log('phone');
  const m = await open({ ...devices['iPhone 13'] });
  await m.goto(base); await m.waitForTimeout(1200);
  const ov = await m.evaluate(async () => { let worst = 0; for (let y = 0; y < document.body.scrollHeight; y += 700) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 20)); worst = Math.max(worst, document.documentElement.scrollWidth - innerWidth); } return worst; });
  check(ov <= 0, 'nothing overflows sideways on a phone (' + ov + ' px)');
  check(m.errs.length === 0, 'no errors on the phone' + (m.errs.length ? ': ' + m.errs.slice(0, 3).join(' | ') : ''));
  await m.close();

  // ── the playground opens, traces an example and runs from a demo's button ──
  console.log('playground');
  const a = await open({ viewport: { width: 1440, height: 900 } });
  await a.goto(base + 'app.html#example=' + encodeURIComponent('Cooke triplet, three fields'));
  const ready = await a.waitForFunction(() => self.PTEngineJS && document.querySelector('svg, canvas'), null, { timeout: 30000 }).then(() => true, () => false);
  check(ready, 'the playground opens');
  const tr = await a.evaluate(() => { try { const r = PTEngineJS.call({ cmd: 'version' }); return r.version || r.error || ''; } catch (e) { return 'error: ' + e.message; } });
  check(!/error/.test(tr) && tr.length > 0, 'the engine answers (' + tr + ')');
  const mat = await a.evaluate(() => { try { const r = PTEngineJS.call({ cmd: 'rii_catalog', query: 'bk7', limit: 2 }); return r.error || r.pages.length; } catch (e) { return e.message; } });
  check(mat === 2, 'the material database loads on demand (' + mat + ')');
  // every palette, light and dark, sets its colours and the layout still draws
  for (const pal of ['studio', 'kawaii', 'paper', 'ocean']) for (const mode of ['light', 'dark']) {
    const got = await a.evaluate(async ([pal, mode]) => {
      localStorage.setItem('polartrace.palette', pal); localStorage.setItem('polartrace.theme', mode);
      document.querySelector('#themeBtn').click(); // the appearance menu: pick by clicking, as a person would
      const b = [...document.querySelectorAll('.apm .pal')].find((x) => x.textContent.trim().toLowerCase() === pal); if (b) b.click();
      const m = [...document.querySelectorAll('.apm .modes button')].find((x) => x.textContent.trim().toLowerCase() === mode); if (m) m.click();
      const menu = document.querySelector('.apm'); if (menu) menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
      if (document.querySelector('.apm')) return { pal: 'menu still open' };
      const r = document.documentElement, bg = getComputedStyle(r).getPropertyValue('--bg').trim();
      return { pal: r.getAttribute('data-palette') || 'studio', scheme: r.getAttribute('data-scheme'), bg };
    }, [pal, mode]);
    check(got.pal === pal && got.scheme === mode && /^#/.test(got.bg), 'palette ' + pal + ', ' + mode + ' applies (' + got.pal + ', ' + got.scheme + ', ' + got.bg + ')');
  }
  await a.waitForTimeout(1500);
  check(a.errs.length === 0, 'no errors in the playground' + (a.errs.length ? ': ' + a.errs.slice(0, 3).join(' | ') : ''));
  await a.close();

  const d = await open({ viewport: { width: 1440, height: 900 } });
  await d.goto(base); await d.waitForTimeout(800);
  await d.click('.slide .fs'); await d.waitForTimeout(500);
  await d.click('.slide .live'); await d.waitForTimeout(1500);
  const st = await d.evaluate(() => ({ fs: !!document.fullscreenElement || !!document.querySelector('.car.full'), pg: document.body.classList.contains('pg-open') }));
  check(st.pg && !st.fs, 'a demo\'s example button opens the playground, leaving full screen');
  await d.close();
} finally {
  await browser.close();
  server.close();
}

console.log(fails.length ? '\n' + fails.length + ' check(s) failed' : '\nall checks passed');
process.exit(fails.length ? 1 : 0);
