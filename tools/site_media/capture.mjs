// Screenshots and recordings of the workbench for the website (site/img, site/media).
//
//   python3 site/build.py                        # builds site/dist/app.html
//   python3 -m http.server -d site/dist 8765 &
//   node tools/site_media/capture.mjs shots      # site/img/tolerance.webp, measured.webp, synth.webp, grating.webp, ghosts.webp, elements.webp, nodal.webp, nulltest.webp, conoscope.webp
//   node tools/site_media/capture.mjs depth      # only nodal.webp and nulltest.webp
//   node tools/site_media/capture.mjs conoscope  # only conoscope.webp
//   node tools/site_media/capture.mjs fast       # only fasttrace.webp (the Fast trace tab)
//   node tools/site_media/capture.mjs videos [workbench|solver|measured]   # site/media/*.mp4 and *_poster.jpg
//
// Needs Playwright with Chromium, ffmpeg and Python Pillow (for WebP). Dark theme,
// 1440 x 880 CSS pixels; screenshots at 1.5x (2160 x 1320), videos at 1440 x 900.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');   // global or local install
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.SITE_URL || 'http://localhost:8765/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: opts.h || 880 }, deviceScaleFactor: opts.scale || 1, colorScheme: 'dark', ...opts.ctx });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  return { ctx, page };
}
async function app(page, hash) {
  await page.goto(BASE + 'app.html?preview' + (hash ? '#' + hash : ''));   // ?preview: the badge reads “Preview”, so pictures do not date with each release
  await page.waitForSelector('#tabbtn-lens');
  await sleep(2500);
  await page.keyboard.press('Escape');            // the welcome card
  await sleep(300);
}
const button = (page, text, scope) => (scope || page).locator('button', { hasText: new RegExp('^\\s*' + text + '\\s*$') }).first();
async function selectByLabel(page, optionText) {
  const sels = page.locator('select');
  for (let i = 0, n = await sels.count(); i < n; i++) {
    const s = sels.nth(i);
    if (!(await s.isVisible())) continue;
    if ((await s.textContent()).includes(optionText)) { await s.selectOption({ label: optionText }); return; }
  }
  throw new Error('no select offers ' + optionText);
}
function webp(png, out) {
  execFileSync('python3', ['-c', 'import sys;from PIL import Image;Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2],"WEBP",quality=82,method=6)', png, out]);
}

// ── the retarder solver: QWP then HWP from H to the 30/10 ellipse, then a Monte Carlo ──
async function solverToTolerance(page, { slow = 0 } = {}) {
  const to = page.getByLabel('To', { exact: true });
  await to.click(); await sleep(slow);
  await to.fill(''); await to.pressSequentially('30/10', { delay: slow ? 90 : 0 }); await to.press('Enter');
  await sleep(slow);
  await button(page, 'Solve').click();
  await sleep(1500 + slow);
  await page.locator('td', { hasText: 'QWP @ 100.00° → HWP @ 20.00°' }).first().click();
  await sleep(1200 + slow);
}

async function shots() {
  const browser = await chromium.launch();
  const tmp = mkdtempSync(join(tmpdir(), 'ptshots-'));
  try {
    // tolerance.webp: yield, histogram and error budget of the QWP + HWP pair, re-aligned
    {
      const { ctx, page } = await open(browser, { scale: 1.5 });
      await app(page, 'view=synth');
      await solverToTolerance(page);
      await selectByLabel(page, 'Turn the last element');
      await button(page, 'Run').click();
      await page.waitForFunction(() => /Yield/.test(document.querySelector('#syTol')?.textContent || ''), null, { timeout: 60000 });
      await sleep(800);
      await page.locator('.panel:has(#syTol) .xb.max').click();
      await sleep(900);
      await page.evaluate(() => { const t = document.querySelector('#syTol'); t.scrollIntoView({ block: 'start' }); });
      await sleep(500);
      await page.screenshot({ path: join(tmp, 'tolerance.png') });
      webp(join(tmp, 'tolerance.png'), join(ROOT, 'site/img/tolerance.webp'));
      await ctx.close();
    }
    // measured.webp: the tilt scan of a retardation film, all sixteen Mueller elements with the fit
    {
      const { ctx, page } = await open(browser, { scale: 1.5 });
      await app(page, 'view=meas');
      await page.waitForFunction(() => /fitted in/.test(document.querySelector('#tab-pol')?.textContent || ''), null, { timeout: 60000 });
      await sleep(800);
      await page.screenshot({ path: join(tmp, 'measured.png') });
      webp(join(tmp, 'measured.png'), join(ROOT, 'site/img/measured.webp'));
      await ctx.close();
    }
    // synth.webp: a 120° elliptical retarder decomposed as QWP-HWP-QWP from H, with the Monte Carlo cloud of its outputs
    {
      const { ctx, page } = await open(browser, { scale: 1.5 });
      await app(page, 'view=synth');
      await page.locator('#sy-mode').selectOption('decompose');
      await sleep(800);
      await page.locator('#sy-probe').fill('H'); await page.locator('#sy-probe').press('Enter');
      const ta = page.locator('textarea').first(); await ta.fill('QWP HWP QWP'); await ta.dispatchEvent('change');
      await sleep(2000);
      await button(page, 'Run').click();
      await page.waitForFunction(() => /Yield/.test(document.querySelector('#syTol')?.textContent || ''), null, { timeout: 60000 });
      await sleep(800);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.mouse.move(5, 875);
      await page.screenshot({ path: join(tmp, 'synth.png') });
      webp(join(tmp, 'synth.png'), join(ROOT, 'site/img/synth.webp'));
      await ctx.close();
    }
    // grating.webp: RCWA orders of the wire grid against its period, each order switching on at its Rayleigh anomaly
    {
      const { ctx, page } = await open(browser, { scale: 1.5 });
      await app(page, 'example=' + encodeURIComponent('Grating spectrometer (600 lines/mm, RCWA)') + '&tab=grat');
      await sleep(1000);
      await page.locator('#gr-scan').selectOption('period');
      await page.waitForFunction(() => /points in/.test(document.querySelector('#tab-grat')?.textContent || ''), null, { timeout: 60000 });
      await sleep(4000);
      await page.evaluate(() => document.querySelector('#toast')?.classList.remove('on'));   // the example's "Loaded" note
      await page.mouse.move(5, 875);
      await sleep(500);
      await page.screenshot({ path: join(tmp, 'grating.png') });
      webp(join(tmp, 'grating.png'), join(ROOT, 'site/img/grating.webp'));
      await ctx.close();
    }
    // ghosts.webp: the pancake fold's ghost paths, with the strongest extra-bounce ghost selected against the folded nominal path
    {
      const { ctx, page } = await open(browser, { scale: 1.5 });
      await app(page, 'example=' + encodeURIComponent('Pancake fold (demo)') + '&tab=ghost');
      await page.waitForFunction(() => /arrivals in/.test(document.querySelector('#tab-ghost')?.textContent || ''), null, { timeout: 60000 });
      await sleep(1000);
      await page.locator('#tab-ghost', { hasText: '6-reflection ghost' }).getByText('6-reflection ghost').first().click();
      await sleep(1200);
      await page.evaluate(() => document.querySelector('#toast')?.classList.remove('on'));
      await page.mouse.move(5, 875);
      await sleep(400);
      await page.screenshot({ path: join(tmp, 'ghosts.png') });
      webp(join(tmp, 'ghosts.png'), join(ROOT, 'site/img/ghosts.webp'));
      await ctx.close();
    }
    // elements.webp: the Cooke triplet as glass in its places, exploded along the axis, with the traced rays following the parts
    {
      const { ctx, page } = await open(browser, { scale: 1.5 });
      await app(page, 'example=' + encodeURIComponent('Cooke triplet, three fields') + '&tab=elem');
      await sleep(800);
      const asm = page.getByRole('button', { name: 'Assembly', exact: true }).first();
      if ((await asm.getAttribute('aria-pressed')) !== 'true') await asm.click();
      await sleep(800);
      await page.locator('#el-explode').fill('8'); await page.locator('#el-explode').dispatchEvent('input');
      await page.getByRole('button', { name: 'Iso', exact: true }).first().click(); await sleep(300);
      await page.getByRole('button', { name: 'Fit', exact: true }).first().click(); await sleep(1200);
      await page.evaluate(() => document.querySelector('#toast')?.classList.remove('on'));
      await page.mouse.move(5, 875);
      await sleep(400);
      await page.screenshot({ path: join(tmp, 'elements.png') });
      webp(join(tmp, 'elements.png'), join(ROOT, 'site/img/elements.webp'));
      await ctx.close();
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); await browser.close(); }
  console.log('wrote site/img/tolerance.webp, site/img/measured.webp, site/img/synth.webp, site/img/grating.webp, site/img/ghosts.webp, site/img/elements.webp');
}

// nodal.webp and nulltest.webp: the full-field aberration maps of the tilted singlet, and the CGH null test of the f/4 paraboloid
async function depth() {
  const browser = await chromium.launch();
  const tmp = mkdtempSync(join(tmpdir(), 'pt-shots-'));
  try {
    for (const [ex, out, ready] of [['Tilted lens: nodal aberrations move off axis', 'nodal', /node/i], ['Null test: f/4 paraboloid with a CGH', 'nulltest', /residual/i]]) {
      const { ctx, page } = await open(browser, { scale: 1.5 });
      await app(page, 'example=' + encodeURIComponent(ex));
      await page.waitForFunction((re) => new RegExp(re, 'i').test(document.querySelector('#tab-ana')?.textContent || ''), ready.source, { timeout: 60000 });
      await sleep(2500);
      await page.evaluate(() => document.querySelector('#toast')?.classList.remove('on'));
      await page.mouse.move(5, 875);
      await sleep(400);
      await page.screenshot({ path: join(tmp, out + '.png') });
      webp(join(tmp, out + '.png'), join(ROOT, 'site/img/' + out + '.webp'));
      await ctx.close();
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); await browser.close(); }
  console.log('wrote site/img/nodal.webp, site/img/nulltest.webp');
}

// conoscope.webp: the conoscopic figure of the liquid-crystal C-plate, as the example opens (Jones pupil at 121 x 121)
async function conoscope() {
  const browser = await chromium.launch();
  const tmp = mkdtempSync(join(tmpdir(), 'pt-shots-'));
  try {
    const { ctx, page } = await open(browser, { scale: 1.5 });
    await app(page, 'example=' + encodeURIComponent('Conoscopic figure: liquid-crystal C-plate'));
    await page.waitForFunction(() => /11289 rays in/.test(document.querySelector('#tab-pol')?.textContent || ''), null, { timeout: 180000 });
    await sleep(2500);
    await page.evaluate(() => document.querySelector('#toast')?.classList.remove('on'));
    await page.mouse.move(5, 875);
    await sleep(400);
    await page.screenshot({ path: join(tmp, 'conoscope.png') });
    webp(join(tmp, 'conoscope.png'), join(ROOT, 'site/img/conoscope.webp'));
    await ctx.close();
  } finally { rmSync(tmp, { recursive: true, force: true }); await browser.close(); }
  console.log('wrote site/img/conoscope.webp');
}

// fasttrace.webp: the Fast trace tab after a million rays of the triplet's outermost field (the comet-shaped flare).
// The picture shows the speed of the machine that takes it: CAPTURE_CHANNEL=chrome CAPTURE_HEADED=1 uses the
// installed Chrome with its window, and so the real graphics card; headless Chromium falls back to software,
// and then only the map and the spots are pictured (set the picture's width and height in site/src/03-sections.html).
async function fast() {
  const browser = await chromium.launch({ channel: process.env.CAPTURE_CHANNEL || undefined, headless: !process.env.CAPTURE_HEADED, args: process.env.CAPTURE_HEADED ? [] : ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--enable-features=Vulkan'] });
  const tmp = mkdtempSync(join(tmpdir(), 'pt-shots-'));
  try {
    const { ctx, page } = await open(browser, { scale: 1.5 });
    await app(page, 'example=' + encodeURIComponent('Cooke triplet, three fields') + '&tab=fast');
    await page.waitForSelector('#ft-run');
    for (const [id, v] of [['ft-rays', '1000000'], ['ft-field', '2'], ['ft-map', '256']]) { await page.selectOption('#' + id, v); await sleep(200); }
    await page.click('#ft-run');
    await page.waitForFunction(() => /rays in \d/.test(document.querySelector('#tab-fast')?.textContent || ''), null, { timeout: 600000 });
    await sleep(800);
    await page.evaluate(() => document.querySelector('#toast')?.classList.remove('on'));
    await page.mouse.move(5, 875);
    await sleep(400);
    // a software renderer's speed says nothing about a graphics card: picture the map and the spots alone, without the time
    const soft = await page.evaluate(() => /software fallback/.test(document.querySelector('#tab-fast').textContent));
    const clip = !soft ? undefined : await page.evaluate(() => {
      document.querySelector('#ftStatus').textContent = '';
      const map = document.querySelector('#ftStatus').closest('.panel').getBoundingClientRect(), t = document.querySelector('#tab-fast .rtable').getBoundingClientRect();
      return { x: map.x - 8, y: map.y - 8, width: map.width + 16, height: t.bottom - map.y + 24 };
    });
    if (soft) console.log('software renderer: no speed in the picture (see CAPTURE_CHANNEL above for a real card)');
    await page.screenshot({ path: join(tmp, 'fasttrace.png'), clip });
    webp(join(tmp, 'fasttrace.png'), join(ROOT, 'site/img/fasttrace.webp'));
    await ctx.close();
  } finally { rmSync(tmp, { recursive: true, force: true }); await browser.close(); }
  console.log('wrote site/img/fasttrace.webp');
}

const what = process.argv[2];
if (what === 'shots') { await shots(); await depth(); await conoscope(); await fast(); }
else if (what === 'fast') await fast();
else if (what === 'depth') await depth();
else if (what === 'conoscope') await conoscope();
else if (what === 'videos') { const { videos } = await import('./videos.mjs'); await videos({ open, app, button, selectByLabel, solverToTolerance, sleep, ROOT }); }
else { console.error('usage: node tools/site_media/capture.mjs shots|depth|conoscope|fast|videos'); process.exit(1); }
