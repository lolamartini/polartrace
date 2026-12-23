// The browser GPU path end to end, in Chromium with WebGPU: every trace_batch request of the conformance suite
// traced by web/gpu.js (f32) in a worker built as the Script panel builds its own, each compared with the CPU in
// dd (check) and with the JavaScript engine's CPU f32 trace. Then the Script panel's GPU example, run in the app.
// Usage: python3 web/build.py && node web/gpu_browser.mjs   (needs Playwright; target/release/pt is not needed)
// Without a WebGPU adapter (on Linux Chromium brings up SwiftShader with the flags below) it says so and exits 0.
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { readFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const dump = join(mkdtempSync(join(tmpdir(), 'pt-gpu-')), 'reqs.json');
execFileSync('node', [new URL('./conformance.mjs', import.meta.url).pathname], { env: Object.assign({}, process.env, { DUMP_REQS: dump }) });
// PT_GPU_SCRIPT_ONLY=1: only the Script example
const reqs = JSON.parse(readFileSync(dump, 'utf8')).filter((r) => r.cmd === 'trace_batch' && !process.env.PT_GPU_SCRIPT_ONLY).map((r) => {
  const q = Object.assign({}, r, { check: true, output: 'summary' });
  delete q.precision; delete q.backend; delete q.gpu_aim;
  return q;
});

const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--enable-features=Vulkan'] });
const page = await browser.newPage();
await page.goto('file://' + new URL('./dist/index.html', import.meta.url).pathname);
const res = await page.evaluate(async (reqs) => {
  const src = document.getElementById('pt-engine').textContent + '\n' + document.getElementById('pt-gpu').textContent + `
self.onmessage = async (e) => {
  const G = self.PTGpu, out = [];
  if (!G.available()) { self.postMessage({ none: 'no navigator.gpu in the worker' }); return; }
  let info;
  try { info = await G.info(); } catch (x) { self.postMessage({ none: x.message }); return; }
  for (const r of e.data) {
    try {
      const g = await G.traceBatch(r, { cpu: true });
      // split into launches of 300 rays: the same answer
      let chunked = null;
      if (g.n > 1000) { const h = await G.traceBatch(r, { chunk: 300 }); chunked = { launches: h.gpu_timing.launches, same: JSON.stringify([h.counts, h.spots, h.check.max_dr_mm]) === JSON.stringify([g.counts, g.spots, g.check.max_dr_mm]) }; }
      // the summary straight from the read-back arrays (no records) against the one built from records: identical
      const sq = Object.assign({}, r, { check: false }), fast = await G.traceBatch(sq, { chunk: 500 }), slow = await G.traceBatch(sq, { records: true });
      const pick = (x) => JSON.stringify([x.n, x.counts, x.spots, x.polarization || null]);
      const lean = { used: fast.records === false, same: pick(fast) === pick(slow) };
      out.push({ name: r.prescription.name, n: g.n, pol: !!g.polarization, check: g.check, cpu: Object.assign({}, g.cpu, { fates: undefined }), fates: g.check.fates, cpuFates: g.cpu.fates, t: g.gpu_timing, chunked, lean });
    } catch (x) {
      let cpuErr = null;
      try { self.PTEngineJS.batch.plan(Object.assign({}, r, { backend: 'gpu' })); } catch (y) { cpuErr = y.message; }
      out.push({ name: r.prescription.name, error: x.message, cpuErr });
    }
  }
  let probe = null;
  try { probe = await G.probe(); } catch (x) { probe = { error: x.message }; }
  self.postMessage({ info, out, probe });
};`;
  const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  return new Promise((resolve) => { w.onmessage = (e) => resolve(e.data); w.onerror = (e) => resolve({ none: 'worker error: ' + e.message }); w.postMessage(reqs); });
}, reqs);
if (res.none) { console.log('no WebGPU here:', res.none, '(skipped)'); await browser.close(); process.exit(0); }
const I = res.info;
console.log('adapter:', [I.vendor, I.architecture, I.description].filter(Boolean).join(' / '), I.fallback ? '(fallback)' : '', 'timestamp queries:', I.timestamp_query, 'max buffer', I.max_buffer_mb.toFixed(0), 'MB');
let fail = 0;
const e = (x) => (x === undefined || x === null ? '-' : x.toExponential(1));
console.log('request'.padEnd(26), 'rays'.padStart(6), 'pol', ' |dr| dd', '|dopl| dd', '|dPRT| dd', 'gpu−cpu |dr|', 'fates≠dd', 'fates≠cpu', ' compile ms');
for (const o of res.out) {
  if (o.error) {
    // an error the CPU path gives as well (a surface the batch tracer refuses) is the same answer
    const same = o.cpuErr && o.cpuErr === o.error;
    if (!same) fail++;
    console.log(o.name.padEnd(26), same ? 'refused, as on the CPU: ' : 'ERROR: ', o.error.split('\n')[0]);
    continue;
  }
  const c = o.check, nonGrazing = o.fates.filter((f) => !f.grazing).concat(o.cpuFates.filter((f) => !f.grazing));
  // f32 lands within 10⁻³ mm of dd on every system here (the native backend's bound); fates agree but at an edge
  const bad = !(c.max_dr_mm < 1e-3) || nonGrazing.length;
  if (bad) fail++;
  console.log(o.name.padEnd(26), String(o.n).padStart(6), o.pol ? 'yes' : ' no', e(c.max_dr_mm).padStart(8), e(c.max_dopl_mm).padStart(9), e(c.max_dprt).padStart(9), e(o.cpu.max_dr_mm).padStart(12),
    String(c.fates_differ).padStart(8), String(o.cpu.fates_differ).padStart(9), o.t.compile.toFixed(0).padStart(11), bad ? '  <-- ' + JSON.stringify(nonGrazing.slice(0, 3)) : '');
  if (!o.lean.used || !o.lean.same) { fail++; console.log('   summary without records:', o.lean.used ? 'A DIFFERENT ANSWER' : 'NOT USED'); }
  if (o.chunked) { console.log('   in launches of 300 rays (' + o.chunked.launches + '):', o.chunked.same ? 'the same answer' : 'A DIFFERENT ANSWER'); if (!o.chunked.same) fail++; }
  for (const f of o.fates.concat(o.cpuFates)) if (f.grazing) console.log('   ray', f.ray, 'GPU', f.gpu, '@', f.gpu_at, 'vs', f.ref, '@', f.ref_at, ': grazes an aperture edge');
}
const p = res.probe;
console.log('probe:', p.error ? p.error : `${p.pairs} pairs, two_sum inexact ${p.two_sum_inexact}, two_prod inexact ${p.two_prod_inexact}: ${p.verdict}`);

// the Script panel's GPU example in the app (a smaller grid: a software adapter is slow)
const N = process.env.PT_GPU_N || '32';
const app = await browser.newPage();
await app.goto('file://' + new URL('./dist/index.html', import.meta.url).pathname + '#script');
await app.waitForSelector('#scr-example', { timeout: 30000 });
await app.waitForTimeout(1500);
await app.evaluate(() => document.querySelectorAll('.modal').forEach((m) => m.remove())); // the first-visit welcome
await app.selectOption('#scr-example', 'gpu');
await app.evaluate((n) => { const ta = document.getElementById('scrCode'); ta.value = ta.value.replace(/const N = \d+;/, 'const N = ' + n + ';'); ta.dispatchEvent(new Event('input')); }, N);
await app.click('#scr-run');
await app.waitForFunction(() => /finished|error|stopped/.test(document.getElementById('scrStatus').textContent), null, { timeout: 1200000 });
const status = await app.textContent('#scrStatus'), text = await app.evaluate(() => document.getElementById('scrOut').innerText);
console.log('\nScript example (N = ' + N + '): ' + status + '\n' + text);
if (!/finished/.test(status)) fail++;
await browser.close();
console.log(fail ? fail + ' request(s) failed' : 'all requests agree');
process.exit(fail ? 1 : 0);
