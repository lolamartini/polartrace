// The browser GPU path's packing (web/gpu.js) against the native GPU backend's (pt_gpu::pack, through
// `pt api` gpu_pack), on every trace_batch request of the conformance suite: every surface kind, apertures,
// coatings, gratings, gradient-index media, tapers, meshes. Also the read-back decoding. No GPU needed.
// Usage: node web/gpu_check.mjs   (needs target/release/pt)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { readFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
const require = createRequire(import.meta.url);
const engine = require('./engine.js');
const gpu = require('./gpu.js');
const PT = fileURLToPath(new URL('../target/release/pt' + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));

const dump = join(mkdtempSync(join(tmpdir(), 'pt-gpu-')), 'reqs.json');
execFileSync(process.execPath, [fileURLToPath(new URL('./conformance.mjs', import.meta.url))], { env: Object.assign({}, process.env, { DUMP_REQS: dump }) });
const reqs = JSON.parse(readFileSync(dump, 'utf8')).filter((r) => r.cmd === 'trace_batch').map((r) => {
  const q = Object.assign({}, r, { cmd: 'gpu_pack', precision: 'f32' });
  delete q.polarization; delete q.check; delete q.output; delete q.backend; delete q.gpu_aim;
  return q;
});
const rust = execFileSync(PT, ['api'], { input: reqs.map((r) => JSON.stringify(r)).join('\n') + '\n', maxBuffer: 1 << 28 }).toString().trim().split('\n').map((l) => JSON.parse(l));

// f32 values from f64 inputs the two engines compute to ~1e-16 apart: equal, or one f32 step apart where the f64
// value lies on a rounding boundary
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const asF = (b) => { u32[0] = b; return f32[0]; };
const ulps = (a, b) => (a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-38) * 2 ** 23);
let fail = 0, cases = 0, words = 0, offByOne = 0;
reqs.forEach((r, i) => {
  const R = rust[i], name = (r.prescription && r.prescription.name) || '?';
  if (R.error) { console.log('rust error #' + i, name, R.error); fail++; return; }
  let plan;
  try { plan = engine.batch.plan(Object.assign({}, r, { cmd: 'trace_batch' })); } catch (e) { console.log('js error #' + i, name, e.message); fail++; return; }
  const { sc, meta } = gpu.pack(plan.jobs.map((j) => j.bsys));
  const flat = [], sysOf = [];
  plan.jobs.forEach((job, j) => job.rays.forEach((ray) => { flat.push(ray); sysOf.push(j); }));
  const { rin, ids } = gpu.packRays(flat, (k) => sysOf[k]);
  const bad = [];
  const cmp = (what, a, b, isFloat) => {
    if (a.length !== b.length) { bad.push(what + ' length ' + a.length + ' (js) vs ' + b.length + ' (rust)'); return; }
    for (let k = 0; k < a.length; k++) {
      words++;
      const [x, y] = isFloat ? [a[k], b[k]] : [a[k], b[k]];
      if (x === y || (Number.isNaN(x) && Number.isNaN(y))) continue;
      const u = isFloat === 'bits' ? ulps(asF(x), asF(y)) : isFloat ? ulps(x, y) : Infinity;
      if (u <= 1.01) { offByOne++; continue; }
      if (bad.length < 6) bad.push(what + (a.length > 1 ? '[' + k + '] ' : ' ') + x + ' (js) vs ' + y + ' (rust)');
    }
  };
  cmp('scalars', Array.from(sc), R.scalars, true);
  // meta: exact, except the f32 bits of the mesh boxes (after each system's surfaces)
  const metaKind = new Array(meta.length).fill(false);
  plan.jobs.forEach((job, j) => {
    const mb = meta[4 * j + 1];
    job.bsys.surfaces.forEach((s, k) => {
      if (s.kind !== 'mesh') return;
      const at = meta[mb + 11 * k + 10];
      for (let nd = 0; nd < s.mesh.nodes.length; nd++) for (let w = 0; w < 6; w++) metaKind[at + 10 * nd + w] = true;
    });
  });
  if (meta.length !== R.meta.length) bad.push('meta length ' + meta.length + ' vs ' + R.meta.length);
  else for (let k = 0; k < meta.length; k++) cmp('meta[' + k + ']', [meta[k]], [R.meta[k]], metaKind[k] ? 'bits' : false);
  // the rays come from each engine's aiming, which agree to ~1e-16 of the system's scale: a near-zero direction
  // component may differ in its own leading digits, far below an f32 step of the scale
  cmp('rays', Array.from(rin).map((x, k) => (Math.abs(x - R.rays[k]) < 1e-15 ? R.rays[k] : x)), R.rays, true);
  cmp('ray systems', Array.from(ids).filter((_, k) => k % 2 === 0), R.ray_system, false);
  cases++;
  if (bad.length) { fail++; console.log('FAIL #' + i, name, bad.join('; ')); }
});

// the read-back: rays, stop codes and polarization as the kernel writes them, decoded into batchTrace's records
{
  const n = 3, PW = 41, rout = new Float32Array(7 * n), sout = new Uint32Array([0, 4, 1, 2, 4, 7]), pout = new Float32Array(PW * n);
  rout.forEach((_, k) => { rout[k] = k + 0.5; });
  pout.forEach((_, k) => { pout[k] = k % PW === 40 ? (k / PW < 2 ? 1 : 0) : k + 0.25; });
  const out = new Array(n);
  gpu.unpack(rout, sout, pout, n, out, 0);
  const want = (i) => ({ stop: ['ok', 'missed', 'evanescent'][i], at: [4, 2, 7][i], r: [0, 1, 2].map((j) => [7 * i + j + 0.5, 0]), k: [3, 4, 5].map((j) => [7 * i + j + 0.5, 0]), opl: [7 * i + 6.5, 0] });
  for (let i = 0; i < n; i++) {
    const g = out[i], w = want(i), pv = (j) => [PW * i + j + 0.25, 0];
    const wp = { prt: [...Array(9).keys()].map((j) => [pv(2 * j), pv(2 * j + 1)]), q: [...Array(9).keys()].map((j) => pv(18 + j)), flux: pv(27),
      s_in: [28, 29, 30].map(pv), p_in: [31, 32, 33].map(pv), s_out: [34, 35, 36].map(pv), p_out: [37, 38, 39].map(pv), hit: i < 2 };
    const got = JSON.stringify(Object.assign({}, g, { pol: undefined })), exp = JSON.stringify(w);
    if (got !== exp || JSON.stringify(g.pol) !== JSON.stringify(wp)) { fail++; console.log('FAIL decode ray', i, got, exp); }
  }
  const absorbed = new Array(1);
  gpu.unpack(new Float32Array(7), new Uint32Array([3, 1]), null, 1, absorbed, 0);
  if (absorbed[0].stop !== 'absorbed' || absorbed[0].pol) { fail++; console.log('FAIL decode absorbed', JSON.stringify(absorbed[0])); }
}
console.log(`${cases - Math.min(fail, cases)}/${reqs.length} trace_batch requests pack as pt-gpu packs them (${words} words; ${offByOne} one f32 step apart); decoding checked`);
process.exit(fail ? 1 : 0);
