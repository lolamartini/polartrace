// Load the WebAssembly build of pt-api and check it answers like the JavaScript engine on a few requests.
//   cargo build --release -p pt-api --target wasm32-unknown-unknown && node tools/wasm_check.mjs
import { readFileSync } from 'node:fs';
const wasmPath = process.argv[2] || 'target/wasm32-unknown-unknown/release/pt_api.wasm';
const ex = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(wasmPath)), {}).exports;
const enc = new TextEncoder(), dec = new TextDecoder();
function call(req) {
  const b = enc.encode(JSON.stringify(req)), p = ex.alloc(b.length);
  new Uint8Array(ex.memory.buffer, p, b.length).set(b);
  const q = ex.call_json(p, b.length), len = new DataView(ex.memory.buffer).getUint32(q, true);
  const s = dec.decode(new Uint8Array(ex.memory.buffer, q + 4, len));
  ex.free_result(q);
  return JSON.parse(s);
}
const v = call({ cmd: 'version' });
if (v.engine !== 'rust') { console.error('unexpected version answer', v); process.exit(1); }
// the on-device cases the Verify tab uses, compared by the same rule as the Verify tab (web/ui/11-verify-script.js, relDiff)
const cases = JSON.parse(readFileSync(new URL('../web/conformance_cases.json', import.meta.url)));
function relDiff(a, b, st, path) {
  if (typeof a === 'number' && typeof b === 'number') { let d = Math.abs(a - b) / (1 + Math.abs(a)); if (/\.(d|fast)_(orient|ellip)_deg$|\.linear_axis_deg$/.test(path)) d *= 1e-2; if (!(d <= st.max)) st.max = d; return; }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { if (a !== b) st.bad = path; return; }
  for (const k of Object.keys(a)) { if (!(k in b)) { st.bad = path + '.' + k; continue; } relDiff(a[k], b[k], st, path + '.' + k); }
}
let worst = 0, fail = 0;
for (const c of cases) {
  const st = { max: 0, bad: null }, tol = c.tol || 1e-8;
  relDiff(c.expect, call(c.req), st, '');
  if (st.bad || !(st.max < tol)) { fail++; if (fail < 6) console.log('FAIL', c.req.cmd, st.bad || st.max.toExponential(2)); }
  else if (tol <= 1e-8) worst = Math.max(worst, st.max);
}
console.log(`WebAssembly engine ${v.version}: ${cases.length - fail}/${cases.length} cases agree; worst ${worst.toExponential(2)}`);
process.exit(fail ? 1 : 0);
