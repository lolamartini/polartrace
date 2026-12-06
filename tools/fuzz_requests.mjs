// Mutation fuzzer: every conformance request with one field broken, through both engines.
// Usage (from the repository root, after cargo build --release):
//   DUMP_REQS=/tmp/reqs.json node web/conformance.mjs      # write the conformance requests
//   REQS=/tmp/reqs.json SEED=1 PER=4 node tools/fuzz_requests.mjs
// It reports engine panics ("internal" errors), JavaScript failures that look like bugs (TypeErrors), requests
// one engine refuses and the other accepts, and slow JavaScript answers; details go to fuzz_report.json.
import { createRequire } from 'module';
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
const require = createRequire(import.meta.url);
const root = new URL('..', import.meta.url).pathname;
const engine = require(root + 'web/engine.js');
const reqs = JSON.parse(readFileSync(process.env.REQS || '/tmp/reqs.json', 'utf8'));
let seed = +(process.env.SEED || 1); const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const BAD = [0, -1, null, 'x', [], {}, 1e6, -1e6, true];
function paths(o, p = [], out = []) {
  if (o && typeof o === 'object') { for (const k of Object.keys(o)) { out.push(p.concat(k)); if (p.length < 6) paths(o[k], p.concat(k), out); } }
  return out;
}
const muts = [];
const per = +(process.env.PER || 4);
reqs.forEach((r, i) => {
  const ps = paths(r).filter((p) => !(p.length === 1 && p[0] === 'cmd'));
  for (let m = 0; m < per && ps.length; m++) {
    const p = ps[Math.floor(rnd() * ps.length)];
    const v = rnd() < 0.25 ? undefined : BAD[Math.floor(rnd() * BAD.length)];
    if (v === 1e6 || v === -1e6) { if (/ray|^n$|steps|trials|iter|starts|points|layers|nx|ny|grid|size|samples|orders|terms|max|count|res/i.test(p[p.length - 1])) continue; }
    const q = JSON.parse(JSON.stringify(r)); let o = q;
    for (const k of p.slice(0, -1)) o = o[k];
    if (v === undefined) { if (Array.isArray(o)) o.splice(+p[p.length - 1], 1); else delete o[p[p.length - 1]]; } else o[p[p.length - 1]] = v;
    muts.push({ i, path: p.join('.'), v: v === undefined ? '<deleted>' : JSON.stringify(v), q });
  }
});
console.log(muts.length, 'mutations');
const CH = 40, rustOut = [];
for (let a = 0; a < muts.length; a += CH) {
  const chunk = muts.slice(a, a + CH);
  const r = spawnSync(root + 'target/release/pt', ['api'], { input: chunk.map((m) => JSON.stringify(m.q)).join('\n') + '\n', maxBuffer: 1 << 28, timeout: 120000 });
  const lines = (r.stdout || '').toString().trim().split('\n');
  for (let k = 0; k < chunk.length; k++) {
    let o; try { o = JSON.parse(lines[k]); } catch (e) { o = { __bad: r.error ? 'TIMEOUT/ERR ' + r.error.code : 'no output (crash? status ' + r.status + ')' }; }
    rustOut.push(o);
  }
}
const BUG = /Cannot read|is not a function|is not iterable|Invalid array length|call stack|NaN is not|Cannot convert|is not valid JSON|reading '/;
const report = [];
muts.forEach((m, k) => {
  let js; const t0 = Date.now();
  try { js = engine.call(JSON.parse(JSON.stringify(m.q))); } catch (e) { js = { error: 'THROWN ' + e.message }; }
  const dt = Date.now() - t0;
  const ru = rustOut[k] === null ? { __bad: 'returned null' } : rustOut[k];
  const rErr = ru && ru.error, jErr = js && js.error;
  const issues = [];
  if (ru.__bad) issues.push('rust: ' + ru.__bad);
  if (ru.internal) issues.push('rust panic: ' + rErr);
  if (jErr && BUG.test(jErr)) issues.push('js bug-like error: ' + jErr);
  if ((js === null || js === undefined) && m.q.cmd !== 'first_order') issues.push('js returned ' + js);
  if (!!rErr !== !!(js && jErr) && !ru.__bad) issues.push('disagree: rust ' + (rErr ? 'error "' + rErr.slice(0, 120) + '"' : 'ok') + ', js ' + (jErr ? 'error "' + jErr.slice(0, 120) + '"' : 'ok'));
  if (dt > 20000) issues.push('js slow ' + dt + ' ms');
  if (issues.length) report.push({ req: m.i, cmd: m.q.cmd, path: m.path, v: m.v, issues });
});
writeFileSync(process.env.OUT || 'fuzz_report.json', JSON.stringify(report, null, 1));
const byKind = {};
for (const r of report) for (const x of r.issues) { const k = x.split(':')[0]; byKind[k] = (byKind[k] || 0) + 1; }
console.log(report.length, 'requests with issues', byKind);
