// Three short recordings for the website, in the dark theme: see capture.mjs.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');

// a visible pointer: recordings do not show the system cursor
const CURSOR = `addEventListener('DOMContentLoaded', () => {
  const c = document.createElement('div');
  c.style.cssText = 'position:fixed;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(230,236,243,.35);border:1.5px solid rgba(230,236,243,.9);box-shadow:0 1px 4px rgba(0,0,0,.5);pointer-events:none;z-index:2147483647;transition:transform .12s;transform:translate(-40px,-40px)';
  document.documentElement.appendChild(c);
  let x = -40, y = -40;
  addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; c.style.transform = 'translate(' + x + 'px,' + y + 'px)'; }, true);
  addEventListener('mousedown', () => { c.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(.7)'; }, true);
  addEventListener('mouseup', () => { c.style.transform = 'translate(' + x + 'px,' + y + 'px)'; }, true);
});`;

export async function videos(h) {
  const { app, button, sleep, ROOT } = h;
  const browser = await chromium.launch();
  const tmp = mkdtempSync(join(tmpdir(), 'ptvid-'));
  const only = process.argv.slice(3);
  async function record(name, script) {
    if (only.length && !only.includes(name)) return;
    const dir = join(tmp, name);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', recordVideo: { dir, size: { width: 1440, height: 900 } } });
    await ctx.addInitScript(CURSOR);
    const page = await ctx.newPage();
    const t0 = Date.now();
    let pos = { x: 720, y: 450 };
    const to = async (x, y, ms = 650) => { const steps = Math.max(8, Math.round(ms / 16)); await page.mouse.move(x, y, { steps }); pos = { x, y }; };
    const at = async (loc) => { await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox(); await to(b.x + b.width / 2, b.y + b.height / 2); return b; };
    const click = async (loc, pause = 350) => { await at(loc); await sleep(180); await page.mouse.down(); await sleep(70); await page.mouse.up(); await sleep(pause); };
    const choose = async (loc, label, pause = 900) => { await at(loc); await sleep(250); await loc.selectOption({ label }); await sleep(pause); };
    const type = async (text) => { await page.keyboard.type(text, { delay: 85 }); };
    await app(page, script.hash);
    await page.mouse.move(pos.x, pos.y);
    const start = (Date.now() - t0) / 1000;
    await sleep(900);
    await script.run({ page, click, choose, at, to, type, sleep, button });
    await sleep(1200);
    await ctx.close();
    const webm = join(dir, readdirSync(dir).find((f) => f.endsWith('.webm')));
    const mp4 = join(ROOT, 'site/media', name + '.mp4'), poster = join(ROOT, 'site/media', name + '_poster.jpg');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(start), '-i', webm, '-r', '30', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(script.poster ?? 0.5), '-i', mp4, '-frames:v', '1', '-q:v', '3', poster]);
    const dur = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4]).toString().trim();
    console.log('wrote', 'site/media/' + name + '.mp4', Math.round(dur) + ' s');
  }

  // 1. A lens, start to analysis: the example gallery, spots, MTF and the Mueller pupil of a Cooke triplet
  await record('workbench', {
    hash: 'tab=lens',
    run: async ({ page, click, choose, type, sleep, button }) => {
      await click(button(page, 'Examples'), 500);
      await type('cooke'); await sleep(700);
      await click(page.locator('.menu, [role=dialog], body').locator('text=Cooke triplet, three fields').first(), 2200);
      await click(page.locator('#tabbtn-spots'), 2600);
      await click(page.locator('#tabbtn-ana'), 2200);
      await choose(page.locator('#ana-view'), 'MTF (polychromatic)', 3200);
      await page.keyboard.press('Control+k'); await sleep(500);
      await type('mueller pupil'); await sleep(700);
      await page.keyboard.press('Enter'); await sleep(3500);
    },
  });

  // 2. Solve, then tolerance: waveplates for H to an ellipse, and a Monte Carlo with re-alignment
  await record('solver', {
    hash: 'view=synth',
    run: async ({ page, click, choose, type, sleep, button }) => {
      const toBox = page.getByLabel('To', { exact: true });
      await click(toBox, 200); await page.keyboard.press('Control+a'); await type('30/10'); await page.keyboard.press('Enter'); await sleep(500);
      await click(button(page, 'Solve'), 1700);
      const row = page.locator('td', { hasText: 'QWP @ 100.00° → HWP @ 20.00°' }).first();
      await click(row, 1500);
      await click(page.locator('.panel:has(#syTol) .xb.max'), 900);
      await click(button(page, 'Run'), 2700);
      const realign = page.locator('#syTol select').filter({ hasText: 'Turn the last element' });
      await choose(realign, 'Turn the last element', 500);
      await click(button(page, 'Run'), 3000);
      await click(page.locator('.panel:has(#syTol) .xb.max'), 2000);
    },
  });

  // 3. Measured Mueller data: a film's tilt scan fitted, a waveplate's spectrum, a matrix that is not physical
  await record('measured', {
    hash: 'view=meas',
    run: async ({ page, choose, sleep }) => {
      await sleep(600);
      await choose(page.locator('#md-show'), 'Linear retardance (nm)', 2200);
      await choose(page.locator('#md-show'), 'Slow axis (°)', 2200);
      await choose(page.locator('#md-show'), 'Mueller elements', 1500);
      await choose(page.locator('#md-sample'), 'Quarter-wave plate, spectral scan (CSV)', 3600);
      await choose(page.locator('#md-sample'), 'Three 4 × 4 matrices (half-wave plate, gain error, partial polarizer)', 2600);
    },
  });

  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
