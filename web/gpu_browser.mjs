// The browser GPU path end to end, in Chromium with WebGPU: every trace_batch request of the conformance suite
// traced by web/gpu.js (f32) in a worker built as the Script panel builds its own, each compared with the CPU in
// dd (check) and with the JavaScript engine's CPU f32 trace. Then the Script panel's GPU example, run in the app.
// Usage: python3 web/build.py && node web/gpu_browser.mjs   (needs Playwright; target/release/pt is not needed)
// Without a WebGPU adapter (on Linux Chromium brings up SwiftShader with the flags below) it says so and exits 0.
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { readFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const dump = join(mkdtempSync(join(tmpdir(), 'pt-gpu-')), 'reqs.json');
execFileSync(process.execPath, [fileURLToPath(new URL('./conformance.mjs', import.meta.url))], { env: Object.assign({}, process.env, { DUMP_REQS: dump }) });
// PT_GPU_SCRIPT_ONLY=1: only the Script example. (Plaid requests keep no ray to check: they are compared below)
const reqs = JSON.parse(readFileSync(dump, 'utf8')).filter((r) => r.cmd === 'trace_batch' && r.mode !== 'plaid' && !process.env.PT_GPU_SCRIPT_ONLY).map((r) => {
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
  // plaid mode: traced and summed on the device, the rays made (and aimed) there or by the host
  const plaid = [];
  try {
    const E = self.PTEngineJS, d = E.call({ cmd: 'design_start', kind: 'triplet', efl: 50, fno: 4, field_deg: 20 });
    const base = { cmd: 'trace_batch', prescription: d.prescription, wl: d.wl, wavelengths: d.wavelengths, mode: 'plaid', image: { nx: 24, ny: 16 } };
    const grid = (extra) => Object.assign({}, d.source, { pattern: 'grid', n: 61 }, extra);
    const point = (aim) => ({ kind: 'point', pattern: 'grid', n: 61, aim, radius: 5, points: [[0, 0, -500], [0, -60, -500], [20, -100, -400]] });
    const list = { kind: 'list', rays: Array.from({ length: 300 }, (_, i) => ({ r: [((i % 20) - 9.5) * 0.4, (Math.floor(i / 20) - 7) * 0.4, -20], k: [0, 0.05, 1], wl: i % 2 ? 0.55 : 0.6 })) };
    const cases = [['collimated grid', grid({ aim: 'first', radius: 9 }), 'device', 0], ['collimated grid, aimed at the stop', grid({}), 'device', 3], ['point source grid', point('first'), 'device', 0],
      ['point source grid, aimed at the stop', point('stop'), 'device', 3], ['fan (host rays)', Object.assign({}, d.source, { pattern: 'fan_y', n: 2001 }), 'host', 0], ['ray list (host rays)', list, 'host', 0]];
    // the greatest differences of two summaries: fate counts and rays per spot, centroids (mm), RMS (relative), image cells
    const diff = (a, b) => {
      let counts = 0, mm = 0, rms = 0, cells = 0;
      for (const k of Object.keys(a.counts)) counts = Math.max(counts, Math.abs(a.counts[k] - b.counts[k]));
      if (a.spots.length !== b.spots.length) return { counts: Infinity, mm: Infinity, rms: Infinity, cells: Infinity };
      a.spots.forEach((s, i) => { const q = b.spots[i]; counts = Math.max(counts, Math.abs(s.rays - q.rays)); mm = Math.max(mm, Math.abs(s.centroid[0] - q.centroid[0]), Math.abs(s.centroid[1] - q.centroid[1])); rms = Math.max(rms, Math.abs(s.rms - q.rms) / q.rms); });
      if (a.image && b.image) a.image.counts.forEach((row, y) => row.forEach((c, x) => { cells += Math.abs(c - b.image.counts[y][x]); }));
      return { counts, mm, rms, cells };
    };
    for (const [name, source, want, slack] of cases) {
      try {
        const r = Object.assign({}, base, { source }), g = await G.traceBatch(r), cpu = E.call(Object.assign({}, r, { precision: 'f64' }));
        const row = { name, n: g.n, generated: g.generated, want, slack, aim: g.aim || null, cpu: cpu.error ? { error: cpu.error } : diff(g, cpu), launches: g.gpu_timing.launches, rays_per_s: g.phases.total.rays_per_s };
        if (g.generated === 'device') row.host = diff(g, await G.traceBatch(Object.assign({}, r, { generate: 'host' })));
        // in launches of 777 rays: the same sums
        const h = await G.traceBatch(Object.assign({}, r, { chunk_rays: 777 }));
        row.chunked = Object.assign(diff(g, h), { launches: h.gpu_timing.launches });
        plaid.push(row);
      } catch (x) { plaid.push({ name, error: x.message }); }
    }
    // with the polarization, through coatings: the figures against the CPU's, device rays against host rays
    const film = (n, k, nm) => ({ Layer: { medium: { Iso: { Constant: { n, k } } }, thickness: { Nm: nm } } });
    const coated = Object.assign({}, d.prescription, { rows: d.prescription.rows.map((r, i) => (i === 0 || i === 3 ? Object.assign({}, r, { coating: { name: 'stack', items: [film(2.3, 0, 60), film(1.46, 0, 94), film(2.3, 0.01, 60)] } }) : r)) });
    const figs = (a, b) => ({ rays: Math.abs(a.polarization.rays - b.polarization.rays), t: Math.abs(a.polarization.transmission_mean - b.polarization.transmission_mean), d: Math.abs(a.polarization.diattenuation_mean - b.polarization.diattenuation_mean), ret: Math.abs(a.polarization.retardance_rms_deg - b.polarization.retardance_rms_deg) });
    const lit = (r) => r.image.transmitted.reduce((s, row) => row.reduce((q, v) => q + v, s), 0) / Math.max(r.image.inside, 1);
    for (const [name, source, slack] of [['first surface', grid({ aim: 'first', radius: 9 }), 0], ['aimed at the stop', grid({}), 3]]) {
      try {
        const r = Object.assign({}, base, { prescription: coated, source, polarization: true }), g = await G.traceBatch(r), cpu = E.call(Object.assign({}, r, { precision: 'f64' })), h = await G.traceBatch(Object.assign({}, r, { generate: 'host' }));
        plaid.push(cpu.error ? { name, error: cpu.error } : { name: 'polarized, ' + name, polarized: g.polarization, slack, cpu: figs(g, cpu), host: figs(g, h), map: Math.abs(lit(g) - lit(cpu)) });
      } catch (x) { plaid.push({ name: 'polarized, ' + name, error: x.message }); }
    }
    // many rays, none of them on the host
    try {
      const big = await G.traceBatch(Object.assign({}, base, { image: undefined, source: grid({ aim: 'first', radius: 5, n: e.data.bigN || 700 }) }));
      plaid.push({ name: 'speed', n: big.n, generated: big.generated, phases: big.phases, launches: big.gpu_timing.launches });
    } catch (x) { plaid.push({ name: 'speed', error: x.message }); }
    // refusals, as the engine words them
    for (const [what, extra] of [['per-ray output', { output: 'rays' }], ['df64', { precision: 'df64' }], ['generate device, fan', { generate: 'device', source: Object.assign({}, d.source, { pattern: 'fan_y' }) }]]) {
      let msg = null;
      try { await G.traceBatch(Object.assign({}, base, { source: grid({}) }, extra)); } catch (x) { msg = x.message; }
      plaid.push({ name: 'refuses ' + what, refused: msg });
    }
  } catch (x) { plaid.push({ name: 'plaid', error: x.message }); }
  self.postMessage({ info, out, probe, plaid });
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

// plaid mode on the device: against the CPU (f64) within what f32 resolves, device rays against host rays, chunks
console.log('\nplaid mode'.padEnd(40), 'rays'.padStart(9), 'rays from', ' vs cpu f64: fates', 'centroid mm', 'rms rel', 'cells', ' vs host rays: mm', ' chunked: mm');
for (const o of res.plaid) {
  if (o.error) { fail++; console.log(o.name.padEnd(39), 'ERROR:', o.error.split('\n')[0]); continue; }
  if ('refused' in o) { if (!o.refused) fail++; console.log(o.name.padEnd(39), o.refused ? 'refused: ' + o.refused.slice(0, 90) : 'NOT REFUSED'); continue; }
  if (o.polarized) {
    const P = o.polarized, far = (q) => !(q.rays <= o.slack + 2 && q.t < 2e-5 && q.d < 2e-5 && q.ret < 5e-3);
    const bad = far(o.cpu) || far(o.host) || !(o.map < 2e-5) || !(P.rays > 0 && P.diattenuation_mean > 1e-4 && P.retardance_rms_deg > 1e-3);
    if (bad) fail++;
    console.log(o.name.padEnd(39), `T ${P.transmission_mean.toFixed(6)}, D ${P.diattenuation_mean.toExponential(3)}, retardance ${P.retardance_rms_deg.toFixed(4)}°; off the CPU by ${e(o.cpu.t)}, ${e(o.cpu.d)}, ${e(o.cpu.ret)}°; map ${e(o.map)}`, bad ? '  <-- ' + JSON.stringify(o) : '');
    continue;
  }
  if (o.name === 'speed') {
    const ph = o.phases, mps = (x) => (x.rays_per_s / 1e6).toFixed(1) + ' M rays/s';
    console.log(`speed: ${o.n} rays (${o.generated}) in ${o.launches} launches, ${(ph.total.ms / 1e3).toFixed(2)} s end to end = ${mps(ph.total)}; phases ms: ` + ['pack', 'upload', 'kernel', 'download', 'reduce'].map((k) => k + ' ' + ph[k].ms.toFixed(0)).join(' '));
    if (o.generated !== 'device') fail++;
    continue;
  }
  const c = o.cpu, h = o.host, k = o.chunked;
  // f32 against f64: 10⁻³ mm; a ray on the stop's rim or a cell's edge may fall either side
  const bad = o.generated !== o.want || c.error || !(c.counts <= o.slack + 2 && c.mm < 1e-3 && c.rms < 1e-3) || (h && !(h.counts <= o.slack && h.mm < 1e-3 && h.rms < 1e-3)) || !(k.counts === 0 && k.mm < 1e-9 && k.cells === 0 && k.launches >= o.launches);
  if (bad) fail++;
  console.log(o.name.padEnd(39), String(o.n).padStart(9), o.generated.padEnd(9), String(c.counts).padStart(18), e(c.mm).padStart(11), e(c.rms).padStart(7), String(c.cells).padStart(5), (h ? e(h.mm) : '-').padStart(17), e(k.mm).padStart(13),
    o.aim ? ' aimed on the device in ' + o.aim.steps + ' steps' : '', bad ? '  <-- ' + JSON.stringify(o) : '');
}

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
