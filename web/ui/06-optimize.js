  // ═════════ OPTIMIZE TAB ═════════
  // Iterations run in a Web Worker made from the same engine source, so the page stays responsive.
  // ── worker pool and parallel runs (0.28) ──
  // Requests run in a pool of Web Workers made from the engine source. Separate requests (scan points,
  // several panels) spread over the pool; a heavy request that splits (tolerancing, non-sequential Monte
  // Carlo, stock matching, eye box, field maps: engine planParts) is cut into parts for several workers
  // and combined — the result is identical to running it in one piece. Mode auto predicts the run time from
  // the request's size and this device's measured speed and splits only when that saves time.
  const PAR_KEY = 'polartrace.parallel';
  const hwThreads = Math.max(1, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2);
  const par = (() => { let o = {}; try { o = JSON.parse(localStorage.getItem(PAR_KEY) || '{}') || {}; } catch (e) { /* storage unavailable */ } return { mode: ['auto', 'on', 'off'].includes(o.mode) ? o.mode : 'auto', workers: Number.isInteger(o.workers) && o.workers >= 1 ? Math.min(o.workers, 32) : Math.max(1, Math.min(8, hwThreads - 1)), msPerUnit: o.msPerUnit && typeof o.msPerUnit === 'object' ? o.msPerUnit : {}, last: null }; })();
  function parSave() { try { localStorage.setItem(PAR_KEY, JSON.stringify({ mode: par.mode, workers: par.workers, msPerUnit: par.msPerUnit })); } catch (e) { /* storage unavailable */ } }
  const pool = [];
  let jobId = 0, poolBroken = false;
  const pending = new Map();
  // a worker answers { id, r, ms }; jobs are matched by id
  function spawnWorker() {
    const glue = '\nself.onmessage = function (e) { var t0 = performance.now(), r; try { r = self.PTEngineJS.call(e.data.req); } catch (x) { r = { error: String(x && x.message || x) }; } self.postMessage({ id: e.data.id, r: r, ms: performance.now() - t0 }); };';
    const w = new Worker(URL.createObjectURL(new Blob([workerSource() + glue], { type: 'text/javascript' })));
    const slot = { w, busy: 0, cold: true, jobs: new Set() };
    w.onmessage = (e) => { slot.busy--; slot.cold = false; slot.jobs.delete(e.data.id); const f = pending.get(e.data.id); pending.delete(e.data.id); if (f) f(e.data.r, e.data.ms); };
    w.onerror = (e) => { e.preventDefault(); poolBroken = true; const left = [...pending.values()]; pending.clear(); left.forEach((f) => f({ error: 'worker failed; please retry' }, 0)); };
    pool.push(slot);
    return slot;
  }
  // the least busy worker (spawning up to the pool size)
  function pickWorker() {
    if (poolBroken) return null;
    try {
      let best = null;
      for (const s of pool) if (!best || s.busy < best.busy) best = s;
      if ((!best || best.busy > 0) && pool.length < par.workers) best = spawnWorker();
      return best;
    } catch (e) { poolBroken = true; return null; }
  }
  function dispatch(req) {
    const slot = engine.name === 'wasm' ? null : pickWorker();
    if (!slot) return new Promise((res) => setTimeout(() => { const t0 = performance.now(); res([engine.call(req), performance.now() - t0]); }, 0));
    return new Promise((res) => { const id = ++jobId; slot.busy++; slot.jobs.add(id); pending.set(id, (r, ms) => res([r, ms])); slot.w.postMessage({ id, req }); });
  }
  /** stop every background run now: busy workers are terminated (fresh ones start on the next request) */
  function cancelWork() {
    let n = 0;
    for (const slot of pool.slice()) {
      if (slot.busy <= 0) continue;
      try { slot.w.terminate(); } catch (e) { /* already gone */ }
      for (const id of slot.jobs) { const f = pending.get(id); pending.delete(id); if (f) { f({ error: 'Canceled', cancelled: true }, 0); n++; } }
      pool.splice(pool.indexOf(slot), 1);
    }
    if (optUi.running) optUi.stop = true;
    if (typeof tol !== 'undefined' && tol.running) tol.running = false;
    toast(n ? 'Stopped ' + n + ' background run' + (n === 1 ? '' : 's') + '.' : 'Nothing was running.');
    if (refreshers[active]) setTimeout(() => { busy.n = 0; busyInc(0); }, 0);
  }
  // the auto rule: predicted serial time from the request's size (engine costUnits) and this device's
  // measured ms per unit (learned from earlier runs of the same command); a worker costs ~15 ms of messaging,
  // a cold one ~250 ms to start; split over k workers when that saves at least 20 % and 150 ms
  // ms per cost unit on a typical laptop (measured with the conformance requests); refined per device by parLearn
  const PAR_DEFAULT_MS = { tolerance: 8e-3, nsc_trace: 5e-3, stock_match: 3e-3, eyebox: 1.2e-3, field_map: 2e-3 };
  function parPlan(req) {
    const units = engine.costUnits ? engine.costUnits(req) : (PTEngineJS.costUnits ? PTEngineJS.costUnits(req) : 0);
    const mpu = par.msPerUnit[req.cmd] || PAR_DEFAULT_MS[req.cmd] || 4e-3, serial = units * mpu;
    const info = { cmd: req.cmd, mode: par.mode, units, predicted_serial_ms: serial, workers: 1, predicted_ms: serial, split: false };
    if (!units || par.mode === 'off' || par.workers < 2 || engine.name === 'wasm' || poolBroken) return info;
    let best = 1, bestT = serial;
    for (let k = 2; k <= par.workers; k++) {
      const cold = Math.max(0, k - pool.filter((s) => !s.cold).length);
      const t = serial / k + 15 * k + 250 * Math.min(cold, k) / k;
      if (t < bestT) { best = k; bestT = t; }
    }
    if (par.mode === 'on') { best = par.workers; bestT = serial / best; }
    if (par.mode === 'on' || (best > 1 && bestT < 0.8 * serial && serial - bestT > 150)) Object.assign(info, { workers: best, predicted_ms: bestT, split: true });
    return info;
  }
  function showEngineChip() {
    const el = $('#engineChip'); if (!el) return;
    const p = engine.name === 'wasm' ? '' : ' · ' + (par.mode === 'off' ? 'serial' : par.mode + ' ×' + par.workers);
    el.replaceChildren('Engine: ', h('b', null, engine.name === 'wasm' ? 'Rust (WebAssembly)' : 'JavaScript port'), p);
  }
  function showParallelDialog() {
    const L = par.last;
    const body = [
      h('p', null, 'Heavy runs use a pool of background workers. Separate requests (grating scan points, several panels) are spread over the pool. A large tolerancing run, non-sequential Monte Carlo, stock-lens match, eye box, or field map is split into parts that run side by side and are combined; the result is exactly the same as running it in one piece.'),
      h('div', { class: 'form' },
        select('Parallel runs', par.mode, [['auto', 'Auto: split when it is predicted to save time'], ['on', 'Always split'], ['off', 'Never split (one worker)']], (v) => { par.mode = v; parSave(); showEngineChip(); }, 'par-mode'),
        field('Workers', par.workers, (v) => { if (Number.isInteger(v) && v >= 1 && v <= 32) { par.workers = v; parSave(); showEngineChip(); } }, { id: 'par-workers' })),
      h('p', { class: 'hint' }, 'This device reports ' + hwThreads + ' hardware thread' + (hwThreads === 1 ? '' : 's') + '; the default pool is one less, at most 8. Auto predicts a run’s time from its size and this device’s measured speed (learned from earlier runs), adds about 15 ms per worker for messaging and 250 ms to start a cold worker, and splits only when that saves at least 20 % and 150 ms.'),
      L ? h('p', { class: 'hint' }, 'Last ' + L.cmd + ': ' + (L.split ? 'split over ' + L.workers + ' workers (' + L.parts + ' parts)' : 'one worker') + ', predicted ' + num(L.predicted_serial_ms / 1000, 3) + ' s in one piece' + (L.split ? ', ' + num(L.predicted_ms / 1000, 3) + ' s split' : '') + '; took ' + num(L.elapsed_ms / 1000, 3) + ' s' + (L.work_ms ? ' (' + num(L.work_ms / 1000, 3) + ' s of work)' : '') + '.') : null,
      h('p', { class: 'hint' }, 'Build ' + APP_VERSION + ' (internal; for bug reports).'),
      h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', id: 'par-reset', onclick: () => { par.msPerUnit = {}; parSave(); toast('Speed estimates cleared'); } }, 'Forget measured speeds')),
    ];
    showDialog('Engine and parallel runs', body.filter(Boolean), 'parDlg');
  }
  function parLearn(cmd, units, ms) {
    if (!(units > 0 && ms > 0)) return;
    const v = ms / units, old = par.msPerUnit[cmd];
    par.msPerUnit[cmd] = old ? 0.6 * old + 0.4 * v : v;
    parSave();
  }
  // engine source for a worker: the material database (base64, decoded lazily inside the worker) + the engine
  function workerSource() {
    const db = document.getElementById('pt-riidb'), t = db ? db.textContent.trim() : 'null';
    return (t && t !== 'null' ? 'self.PT_RIIDB = ' + t + ';\n' : '') + (self.PT_RIIDB_URL ? 'self.PT_RIIDB_URL = ' + JSON.stringify(self.PT_RIIDB_URL) + ';\n' : '') + document.getElementById('pt-engine').textContent;
  }
  // the WebGPU driver (web/gpu.js) and its kernels, for the Script and Notebook workers only (pt.gpu)
  function gpuWorkerSource() { const g = document.getElementById('pt-gpu'); return g ? '\n' + g.textContent : ''; }
  // the website build keeps the material database out of the page so the app opens quickly: fetch it once the app is idle
  if (self.PT_RIIDB_URL) setTimeout(() => {
    for (const w of ['index', 'num']) if (!(self.PT_RIIDB && self.PT_RIIDB[w])) fetch(self.PT_RIIDB_URL + 'riidb-' + w + '.bin').then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => {
      if (b && !(self.PT_RIIDB && self.PT_RIIDB[w])) self.PT_RIIDB = Object.assign(self.PT_RIIDB || {}, { [w]: new Uint8Array(b) });
    }).catch(() => {});
  }, 4000);

  // the header's interference line runs while background work is pending (after a short grace, so quick runs do not flicker)
  const busy = { n: 0, t: 0 };
  function busyInc(d) {
    busy.n = Math.max(0, busy.n + d);
    clearTimeout(busy.t); clearInterval(busy.iv);
    if (busy.n > 0) {
      if (!busy.t0 || d > 0 && busy.n === 1) busy.t0 = performance.now();
      busy.t = setTimeout(() => {
        document.body.classList.add('busy');
        const tick = () => { const sec = (performance.now() - busy.t0) / 1000, L = par.last && par.last.predicted_ms > 1500 && !par.last.elapsed_ms ? par.last : null; if (typeof sbWorking === 'function') sbWorking(sec, busy.n); };
        tick(); busy.iv = setInterval(tick, 500);
      }, 250);
    } else { busy.t0 = 0; document.body.classList.remove('busy'); if (typeof sbStatus === 'function') sbStatus(''); }
  }
  // a cost allocation is two tolerancing runs, each split over the workers
  async function toleranceCostAsync(req) {
    const run = async (r) => { const o = await callAsyncRun(r); if (o.error) throw new Error(o.error); return o; };
    try {
      const st = PTEngineJS.toleranceCostStages(req), alloc = st.allocate(await run(st.sensitivities));
      return alloc.finish(await run(alloc.verify));
    } catch (e) { return { error: e.message }; }
  }
  async function callAsync(req) { busyInc(1); try { return await callAsyncRun(req); } finally { busyInc(-1); } }
  async function callAsyncRun(req) {
    if (req.cmd === 'tolerance_cost' && engine.name !== 'wasm') return toleranceCostAsync(req);
    const info = parPlan(req), t0 = performance.now(), plan = info.split ? PTEngineJS.planParts(req, info.workers) : null;
    if (!plan) {
      const [r, ms] = await dispatch(req);
      if (info.units) { parLearn(req.cmd, info.units, ms); par.last = Object.assign(info, { elapsed_ms: performance.now() - t0 }); showEngineChip(); }
      return r;
    }
    try {
      const outs = await Promise.all(plan.parts.map((p) => dispatch(p)));
      const work = outs.reduce((t, o) => t + o[1], 0);
      const [r, ms] = await dispatch(plan.finish(outs.map((o) => o[0])));
      parLearn(req.cmd, info.units, work + ms);
      par.last = Object.assign(info, { elapsed_ms: performance.now() - t0, work_ms: work + ms, parts: plan.parts.length });
      showEngineChip();
      return r;
    } catch (e) { return { error: e.message }; }
  }
  const optUi = { running: false, stop: false, hist: [], now: null, start: null, undo: null, msg: '' };
  const VAR_COLS = [['curvature', 'R'], ['thickness', 't'], ['conic', 'k'], ['a4', 'a4'], ['a6', 'a6'], ['a8', 'a8']].concat([10, 12, 14, 16, 18, 20].map((p) => ['a' + p, 'a' + p]), [['curvature_x', 'R in x'], ['conic_x', 'k in x']]);
  const HIGH_ASPH = [10, 12, 14, 16, 18, 20];
  /** Thickness limits: state key, engine operand, label, starting limit (mm), weight. */
  const GAP_OPS = [['mcg', 'min_center_glass', 'Glass: center thickness at least', 1, 100], ['meg', 'min_edge_glass', 'Glass: edge thickness at least', 0.5, 100], ['mca', 'min_center_air', 'Air: center gap at least', 0.05, 100], ['mea', 'min_edge_air', 'Air: edge gap at least', 0.05, 100]];
  const OPT_GEO = { tilt: 1, decenter: 1, crystal_euler: 1 };
  const OPT_STATES = [['H', 'Horizontal', [1, 0, 0]], ['V', 'Vertical', [-1, 0, 0]], ['P', '+45°', [0, 1, 0]], ['M', '−45°', [0, -1, 0]], ['R', 'Right circular', [0, 0, 1]], ['L', 'Left circular', [0, 0, -1]], ['custom', 'Custom Stokes s₁ s₂ s₃', null]];
  function optStateVec(st) { const p = OPT_STATES.find((x) => x[0] === st.target); if (p && p[2]) return p[2]; const v = parseList(st.custom || ''); if (v.length !== 3 || !(Math.hypot(...v) > 0)) throw new Error('The custom output state needs three Stokes numbers, not all zero.'); return v; }
  const POL_OPS = [['ret', 'retardance', 'Retardance', 'deg', 0, 2, 'RMS over the rays of the retardance (geometric rotation removed), toward the target'],
    ['dia', 'diattenuation', 'Diattenuation', '', 0, 20, 'mean square diattenuation of the rays, toward the target'],
    ['leak', 'leak', 'Cross-polarized leak', '', 0, 100, 'fraction of each ray’s output field orthogonal to the input polarization (Lens tab; linear x if unpolarized), carried without polarization aberrations'],
    ['tmin', 'transmission_min', 'Transmission at least', '', 1, 10, 'penalizes rays whose unpolarized transmission is below the target']];
  function optDefaults() {
    if (state.opt && state.opt.vars) {
      const o = state.opt; o.cvars = o.cvars || {};
      for (const [k, , , , v, w] of POL_OPS) if (!o[k]) o[k] = { on: false, value: v, weight: w };
      if (!o.state) o.state = { on: false, target: 'R', custom: '0, 0, 1', weight: 1 };
      if (!o.alg) o.alg = 'dls';
      if (!o.jac) o.jac = 'forward';
      optGapWeights(o);
      return o;
    }
    const vars = {}, n = state.rows.length;
    state.rows.forEach((r, i) => { if (i < n - 1 && r.kind !== 'mesh' && r.radius) vars[i + ':curvature'] = {}; });
    if (n >= 2) vars[(n - 2) + ':thickness'] = {};
    let efl = null;
    try { const p = prescription(), fo = call({ cmd: 'first_order', prescription: p, wl: state.wl / 1000 }); efl = fo && Number.isFinite(fo.efl) ? +fo.efl.toFixed(3) : null; } catch (e) { efl = null; }
    state.opt = { vars, cvars: {}, spot: 1, efl: { on: efl !== null, value: efl === null ? 50 : efl, weight: 10 }, track: { on: false, value: 100, weight: 5 }, n: 5, iters: 40, ignoreAp: true };
    for (const [k, , , , v, w] of POL_OPS) state.opt[k] = { on: false, value: v, weight: w };
    state.opt.state = { on: false, target: 'R', custom: '0, 0, 1', weight: 1 };
    optGapWeights(state.opt);
    return state.opt;
  }
  /** Thickness limits and weights: added to designs saved before they existed, and filled from an imported file's weights. */
  function optGapWeights(o) {
    for (const [k, , , v, w] of GAP_OPS) if (!o[k]) o[k] = { on: false, value: v, weight: w };
    if (state.optWeights) { o.fw = state.optWeights.fields.slice(); o.ww = state.optWeights.wls.slice(); delete state.optWeights; }
    if (!Array.isArray(o.fw)) o.fw = [];
    if (!Array.isArray(o.ww)) o.ww = [];
  }
  const weightOf = (list, i) => (Number.isFinite(list[i]) && list[i] >= 0 ? list[i] : 1);
  /** The operands every run shares: spot, EFL, track, thickness limits, weights, polarization, user-defined. Throws on a bad entry. */
  function optOperands(o) {
    const operands = { spot_weight: o.spot };
    if (o.efl.on) operands.efl = { value: o.efl.value, weight: o.efl.weight };
    if (o.track.on) operands.track_max = { value: o.track.value, weight: o.track.weight };
    for (const [k, wire] of GAP_OPS) if (o[k].on) operands[wire] = { value: o[k].value, weight: o[k].weight };
    const fw = fieldList().map((_, i) => weightOf(o.fw, i)), ww = allWavelengths().map((_, i) => weightOf(o.ww, i));
    if (fw.some((w) => w !== fw[0])) operands.field_weights = fw;
    if (state.src.kind !== 'list' && ww.some((w) => w !== ww[0])) operands.wavelength_weights = ww;
    for (const [k, wire] of POL_OPS) if (o[k].on) operands[wire] = { value: o[k].value, weight: o[k].weight };
    if (o.state && o.state.on) operands.state_error = { target: optStateVec(o.state), weight: o.state.weight };
    const cu = mfWire(o);
    if (cu.length) operands.custom = cu;
    return operands;
  }
  function optVariables() {
    const o = optDefaults(), out = [];
    for (const key of Object.keys(o.vars)) {
      const [row, param, term] = key.split(':'), i = +row;
      if (!(i < state.rows.length)) { delete o.vars[key]; continue; }
      if (term !== undefined && !OPT_GEO[param] && !({ zernike: 'zernike', qcon: 'qcon', poly: 'polynomial' }[param] === state.rows[i].kind)) { delete o.vars[key]; continue; }
      if (param === 'crystal_euler' && !state.rows[i].cry) { delete o.vars[key]; continue; }
      if ((/^a\d+$/.test(param) && state.rows[i].kind !== 'standard') || (/_x$/.test(param) && state.rows[i].kind !== 'biconic')) { delete o.vars[key]; continue; }
      const b = o.vars[key], v = { row: i, param };
      if (term !== undefined) v.term = +term;
      if (Number.isFinite(b.min)) v.min = b.min;
      if (Number.isFinite(b.max)) v.max = b.max;
      out.push(v);
    }
    const colOf = (p) => { const j = VAR_COLS.findIndex((c) => c[0] === p); return j < 0 ? VAR_COLS.length : j; };
    out.sort((a, b) => a.row - b.row || colOf(a.param) - colOf(b.param) || (a.term || 0) - (b.term || 0));
    // coating layers: one variable per (coating, layer), tied across every surface that uses the coating
    for (const key of Object.keys(o.cvars)) {
      const sep = key.lastIndexOf('|'), name = key.slice(0, sep), k = +key.slice(sep + 1), items = state.coatings[name];
      const uses = state.rows.map((r, i) => [r, i]).filter(([r]) => r.coating === name);
      if (!items || !items[k] || items[k].t === 'repeat' || !uses.length) { delete o.cvars[key]; continue; }
      const wireK = (r) => (r.flip ? items.length - 1 - k : k), [r0, i0] = uses[0], b = o.cvars[key];
      const v = { row: i0, param: 'layer_nm', layer: wireK(r0), tied: uses.slice(1).map(([r, i]) => [i, wireK(r)]), _coat: name, _k: k };
      if (Number.isFinite(b.min)) v.min = b.min;
      if (Number.isFinite(b.max)) v.max = b.max;
      out.push(v);
    }
    return out;
  }
  function applyVariables(vs, asked) {
    for (const [j, v] of vs.entries()) {
      const r = state.rows[v.row];
      if (v.param === 'layer_nm') { const a = asked && asked[j], it = a ? state.coatings[a._coat] && state.coatings[a._coat][a._k] : null; if (it) { it.mode = 'nm'; it.v = +v.value.toPrecision(7); } continue; }
      if (v.param === 'curvature') r.radius = Math.abs(v.value) < 1e-15 ? null : +(1 / v.value).toPrecision(12);
      else if (v.param === 'thickness') r.thickness = +v.value.toPrecision(12);
      else if (v.param === 'curvature_x') r.rx = Math.abs(v.value) < 1e-15 ? null : +(1 / v.value).toPrecision(12);
      else if (v.param === 'conic_x') r.kx = +v.value.toPrecision(12);
      else if (v.param === 'conic') r.conic = +v.value.toPrecision(12);
      else if (v.param === 'zernike' || v.param === 'qcon') { const key = v.param === 'zernike' ? 'zern' : 'qc', t = v.term || 0; r[key] = (r[key] || []).slice(); while (r[key].length <= t) r[key].push(0); r[key][t] = +v.value.toPrecision(12); }
      else if (v.param === 'tilt') r[['tx', 'ty', 'tz'][v.term || 0]] = +v.value.toPrecision(10);
      else if (v.param === 'decenter') r[['dx', 'dy'][v.term || 0]] = +v.value.toPrecision(10);
      else if (v.param === 'crystal_euler') { r.cryEuler = (r.cryEuler || [0, 0, 0]).slice(); r.cryEuler[v.term || 0] = +v.value.toPrecision(10); }
      else if (v.param === 'poly') { const t = v.term || 0; if (r.poly && r.poly[t]) { r.poly = r.poly.map((q) => q.slice()); r.poly[t][2] = +v.value.toPrecision(12); } }
      else { const k = +v.param.slice(1) / 2 - 2; r.asph = (r.asph || []).slice(); while (r.asph.length <= k) r.asph.push(0); r.asph[k] = +v.value.toPrecision(12); }
    }
  }
  // ── several configurations in one merit (0.21) ──
  const MC_OF_PARAM = { curvature: 'radius', thickness: 'thickness', conic: 'conic' };
  const mcMulti = () => !!(state.mc && state.mc.configs.length > 1);
  const optAllCfg = (o) => mcMulti() && o.mcMode === 'all';
  /** Index of the multi-configuration parameter that a variable changes, or -1 (shared by every configuration). */
  function mcParamOf(v) {
    const key = MC_OF_PARAM[v.param], r = state.rows[v.row];
    return key && r && state.mc ? state.mc.params.findIndex((p) => p.uid === r.uid && p.key === key) : -1;
  }
  /** Per-configuration settings (weight, EFL target), one entry per configuration. */
  function optCfgSet(o) {
    const n = state.mc.configs.length;
    o.mcCfg = (o.mcCfg || []).slice(0, n);
    while (o.mcCfg.length < n) o.mcCfg.push({ weight: 1, efl: o.efl.value });
    return o.mcCfg;
  }
  /** Variables expanded for all configurations: a variable on a configuration parameter becomes one per configuration. */
  function optVariablesAll(vars) {
    const out = [];
    for (const v of vars) {
      if (v.param !== 'layer_nm' && mcParamOf(v) >= 0) state.mc.configs.forEach((_, k) => out.push(Object.assign({}, v, { config: k })));
      else out.push(v);
    }
    return out;
  }
  /** Write optimizer results: shared and active-configuration values into the rows, others into the configuration table. */
  function applyVariablesAll(res, asked) {
    const mc = state.mc, here = [], hereAsked = [];
    res.forEach((v, j) => {
      if (!Number.isInteger(v.config) || v.config === mc.active) { here.push(v); hereAsked.push(asked[j]); return; }
      const pi = mcParamOf(v); if (pi < 0) return;
      const val = v.param === 'curvature' ? (Math.abs(v.value) < 1e-15 ? null : +(1 / v.value).toPrecision(12)) : +v.value.toPrecision(12);
      mc.configs[v.config].values[pi] = val;
    });
    applyVariables(here, hereAsked);
  }
  // ── merit function editor: user-defined operands from any analysis (0.25) ──
  const MF_Q = [
    ['efl', 'EFL', 'mm', () => ({ cmd: 'first_order' }), 'efl'],
    ['bfl', 'Paraxial focus beyond the image surface', 'mm', () => ({ cmd: 'first_order' }), 'bfl'],
    ['dist', 'Distortion, worst field', '%', () => ({ cmd: 'field_curves' }), 'curves[*].distortion_percent', 'maxabs'],
    ['fct', 'Tangential field curvature, worst', 'mm', () => ({ cmd: 'field_curves' }), 'curves[*].tangential', 'maxabs'],
    ['fcs', 'Sagittal field curvature, worst', 'mm', () => ({ cmd: 'field_curves' }), 'curves[*].sagittal', 'maxabs'],
    ['w040', 'Seidel spherical W040', 'waves', () => ({ cmd: 'seidel' }), 'wavefront_waves.W040'],
    ['w131', 'Seidel coma W131', 'waves', () => ({ cmd: 'seidel' }), 'wavefront_waves.W131'],
    ['w222', 'Seidel astigmatism W222', 'waves', () => ({ cmd: 'seidel' }), 'wavefront_waves.W222'],
    ['axc', 'Axial color (paraxial)', 'mm', () => ({ cmd: 'seidel' }), 'longitudinal_mm.axial_color'],
    ['latc', 'Lateral color (paraxial)', 'mm', () => ({ cmd: 'seidel' }), 'transverse_mm.lateral_color'],
    ['mtft', 'MTF, tangential, at a frequency', '', (q) => ({ cmd: 'mtf', field_index: q.field || 0, nu_max: q.nu, nu_steps: 2, n: 17, m: 64, encircled: false }), 'tangential[-1]'],
    ['mtfs', 'MTF, sagittal, at a frequency', '', (q) => ({ cmd: 'mtf', field_index: q.field || 0, nu_max: q.nu, nu_steps: 2, n: 17, m: 64, encircled: false }), 'sagittal[-1]'],
    ['custom', 'Custom request…', '', null, '']];
  const mfQ = (id) => MF_Q.find((x) => x[0] === id) || MF_Q[MF_Q.length - 1];
  /** Wire form of the custom operands: the request is built from the current design and source. */
  function mfWire(o) {
    const out = [];
    for (const q of o.custom || []) {
      const d = mfQ(q.q);
      let cmd, path, agg;
      if (d[0] === 'custom') {
        try { cmd = JSON.parse(q.json || '{}'); } catch (e) { throw new Error('Custom operand: the request is not valid JSON'); }
        if (!cmd || typeof cmd.cmd !== 'string') throw new Error('Custom operand: the request needs a "cmd"');
        const base = traceReq(cmd.cmd, {}); delete base.prescription;
        cmd = Object.assign(base, cmd); path = q.path || ''; agg = q.agg || 'mean';
      } else {
        const extra = d[3](q), base = traceReq(extra.cmd, {}); delete base.prescription;
        cmd = Object.assign(base, extra); path = d[4]; agg = d[5] || 'mean';
      }
      out.push({ cmd, path, agg, op: q.op || 'target', value: q.value, weight: q.weight });
    }
    return out;
  }
  function mfForm(o) {
    o.custom = o.custom || [];
    const now = optUi.now && optUi.now.custom, was = optUi.start && optUi.start.custom;
    const numIn = (obj, key, lab, w) => { const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', style: 'width:' + (w || 70) + 'px;min-height:30px;padding:3px 5px;font-size:12px', value: obj[key] === undefined || obj[key] === null ? '' : String(obj[key]), 'aria-label': lab });
      inp.disabled = optUi.running; inp.addEventListener('change', () => { const v = Number(inp.value); if (!Number.isFinite(v)) { toast('Enter a number'); inp.value = String(obj[key]); return; } obj[key] = v; save(); }); return inp; };
    const rows = o.custom.map((q, k) => {
      const d = mfQ(q.q);
      const sel = h('select', { 'aria-label': 'Quantity of operand ' + (k + 1), style: 'flex:1;min-width:0' }, MF_Q.map(([id, lab, unit]) => { const op = h('option', { value: id }, lab + (unit ? ' (' + unit + ')' : '')); if (id === d[0]) op.selected = true; return op; }));
      sel.disabled = optUi.running;
      sel.addEventListener('change', () => { q.q = sel.value; if (sel.value.startsWith('mtf') && !(q.nu > 0)) { q.nu = 50; q.field = 0; } save(); renderOpt(); });
      const opSel = h('select', { 'aria-label': 'Kind of operand ' + (k + 1) }, [['target', '='], ['min', '≥'], ['max', '≤']].map(([v, t]) => { const op = h('option', { value: v }, t); if ((q.op || 'target') === v) op.selected = true; return op; }));
      opSel.disabled = optUi.running;
      opSel.addEventListener('change', () => { q.op = opSel.value; save(); });
      const fmt = (a) => (a && a[k] !== null && a[k] !== undefined && Number.isFinite(a[k]) ? num(a[k], 5) : '—');
      const extra = [];
      if (d[0].startsWith('mtf')) extra.push(h('div', { class: 'hint', style: 'margin-top:4px;display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, 'at', numIn(q, 'nu', 'Frequency of operand ' + (k + 1), 60), 'cycles/mm, field', numIn(q, 'field', 'Field number of operand ' + (k + 1) + ' (0 = first)', 40), '(0 = first)'));
      if (d[0] === 'custom') {
        const ta = h('textarea', { rows: 2, style: 'width:100%;box-sizing:border-box;font:12px var(--mono);margin-top:6px;padding:5px;border:1px solid var(--line);border-radius:6px;background:var(--field, transparent);color:inherit', placeholder: '{"cmd": "pop", "fiber": {"mfd_um": 10.4}}', 'aria-label': 'Request of operand ' + (k + 1) }, q.json || '');
        ta.disabled = optUi.running; ta.addEventListener('change', () => { q.json = ta.value; save(); });
        const pin = h('input', { type: 'text', class: 'in', style: 'width:180px;min-height:30px;padding:3px 5px;font:12px var(--mono)', placeholder: 'e.g., planes[-1].power', value: q.path || '', 'aria-label': 'Output path of operand ' + (k + 1) });
        pin.disabled = optUi.running; pin.addEventListener('change', () => { q.path = pin.value.trim(); save(); });
        const ag = h('select', { 'aria-label': 'Aggregate of operand ' + (k + 1) }, ['mean', 'max', 'min', 'maxabs', 'rms', 'sum'].map((v) => { const op = h('option', { value: v }, v); if ((q.agg || 'mean') === v) op.selected = true; return op; }));
        ag.disabled = optUi.running; ag.addEventListener('change', () => { q.agg = ag.value; save(); });
        extra.push(ta, h('div', { class: 'hint', style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px' }, 'output', pin, 'over several values:', ag));
      }
      return h('div', { class: 'mfop', style: 'border:1px solid var(--line);border-radius:8px;padding:8px;margin-bottom:6px' },
        h('div', { style: 'display:flex;gap:6px;align-items:center' }, h('span', { class: 'hint', style: 'min-width:16px' }, String(k + 1)), sel,
          h('button', { class: 'btn sm danger', type: 'button', style: 'margin-left:auto', disabled: optUi.running, 'aria-label': 'Remove operand ' + (k + 1), onclick: () => { o.custom.splice(k, 1); save(); renderOpt(); } }, '×')),
        h('div', { class: 'hint', style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px' }, opSel, numIn(q, 'value', 'Target of operand ' + (k + 1)), 'weight', numIn(q, 'weight', 'Weight of operand ' + (k + 1), 54),
          h('span', { style: 'margin-left:auto;font-family:var(--mono);color:var(--ink)' }, 'now ' + fmt(now)), was ? h('span', { style: 'font-family:var(--mono)' }, 'was ' + fmt(was)) : null),
        ...extra);
    });
    const add = () => {
      let v = 0;
      try { const fo = call({ cmd: 'first_order', prescription: prescription(), wl: state.wl / 1000 }); if (fo && Number.isFinite(fo.efl)) v = +fo.efl.toFixed(3); } catch (e) { v = 0; }
      o.custom.push({ q: 'efl', op: 'target', value: v, weight: 1 }); save(); renderOpt();
    };
    return h('div', null, h('div', { class: 'subh', style: 'margin-top:6px' }, 'Operands'),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'Any quantity the analyses compute, held to a target (=) or a limit (≥, ≤) with a weight; each adds (value − target)² × weight² to the merit (limits only when broken). "Custom request" runs any command (its JSON, without the prescription, which is the design being optimized) and picks a number from its output by a path such as planes[-1].power or curves[*].tangential (* takes every element). Values update after each iteration.'),
      ...rows,
      h('div', { class: 'acts', style: 'margin-top:6px' }, h('button', { class: 'btn sm', type: 'button', id: 'mf-add', disabled: optUi.running, onclick: add }, 'Add operand')));
  }
  function buildOpt() {
    return h('section', { class: 'tab split', id: 'tab-opt' },
      h('div', { class: 'col' },
        h('div', { class: 'panel' }, h('h2', null, 'Variables', h('span', { class: 'status', id: 'optVarCount' })), h('div', { class: 'body', id: 'optVars' })),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Progress', h('span', { class: 'status', id: 'optStatus' })), h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:6px' }, h('div', { class: 'chartbox', style: 'min-height:190px' }, h('canvas', { id: 'optChart', 'aria-label': 'Merit function against iteration' }))))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'optTiles' }),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Merit function'), h('div', { class: 'body', id: 'optForm' }))));
  }
  function renderOpt() {
    const o = optDefaults(), n = state.rows.length;
    const box = (i, param) => {
      const key = i + ':' + param, c = h('input', { type: 'checkbox', id: 'ov-' + i + '-' + param, 'aria-label': param + ' of surface ' + (i + 1) });
      c.checked = !!o.vars[key];
      c.disabled = optUi.running;
      c.addEventListener('change', () => { if (c.checked) o.vars[key] = {}; else delete o.vars[key]; save(); renderOpt(); });
      return c;
    };
    // freeform coefficients varied: 1-based term numbers, e.g., "4, 9-11"
    const ffTerms = (i, r) => {
      const param = { zernike: 'zernike', qcon: 'qcon', polynomial: 'poly' }[r.kind];
      if (!param) return '—';
      const cur = Object.keys(o.vars).filter((k) => k.startsWith(i + ':' + param + ':')).map((k) => +k.split(':')[2] + 1).sort((a, b) => a - b);
      const inp = h('input', { type: 'text', class: 'in', id: 'ov-' + i + '-ff', style: 'width:96px;min-height:30px;padding:3px 5px;font-size:12px', placeholder: param === 'qcon' ? 'e.g., 1-3' : 'e.g., 4, 9', value: cur.join(', '), 'aria-label': 'freeform terms of surface ' + (i + 1) + ' to vary' });
      inp.disabled = optUi.running;
      inp.addEventListener('change', () => {
        const want = new Set();
        for (const part of inp.value.split(/[,;\s]+/).filter((x) => x)) {
          const m = part.match(/^(\d+)(?:-(\d+))?$/);
          if (!m) { toast('Terms are numbers or ranges such as 4, 9-11'); return; }
          for (let t = +m[1]; t <= +(m[2] || m[1]) && t <= 400; t++) if (t >= 1) want.add(t - 1);
        }
        const nmax = param === 'poly' ? (r.poly || []).length : 400;
        for (const k of Object.keys(o.vars)) if (k.startsWith(i + ':' + param + ':')) delete o.vars[k];
        for (const t of want) if (t < nmax) o.vars[i + ':' + param + ':' + t] = {};
        save(); renderOpt();
      });
      return inp;
    };
    // even-asphere terms above a8, by power: "10, 12" or "10-16"
    const highTerms = (i) => {
      const on = HIGH_ASPH.filter((p) => o.vars[i + ':a' + p]);
      const inp = h('input', { type: 'text', class: 'in', id: 'ov-' + i + '-high', style: 'width:84px;min-height:30px;padding:3px 5px;font-size:12px', placeholder: 'e.g., 10, 12', value: on.join(', '), 'aria-label': 'asphere powers above 8 of surface ' + (i + 1) + ' to vary' });
      inp.disabled = optUi.running;
      inp.addEventListener('change', () => {
        const want = new Set();
        for (const part of inp.value.split(/[,;\s]+/).filter((x) => x)) {
          const m = part.match(/^a?(\d+)(?:-a?(\d+))?$/), lo = m ? +m[1] : 0, hi = m ? +(m[2] || m[1]) : 0, hit = HIGH_ASPH.filter((p) => p >= lo && p <= hi);
          if (!hit.length) { toast('Give even powers from 10 to 20, such as 10, 12, or 10-16'); inp.value = on.join(', '); return; }
          hit.forEach((p) => want.add(p));
        }
        for (const p of HIGH_ASPH) if (want.has(p)) o.vars[i + ':a' + p] = o.vars[i + ':a' + p] || {}; else delete o.vars[i + ':a' + p];
        save(); renderOpt();
      });
      return inp;
    };
    const geoBox = (i, param, term, lab) => {
      const key = i + ':' + param + ':' + term, c = h('input', { type: 'checkbox', id: 'ov-' + i + '-' + param + term, 'aria-label': lab + ' of surface ' + (i + 1), title: lab });
      c.checked = !!o.vars[key]; c.disabled = optUi.running;
      c.addEventListener('change', () => { if (c.checked) o.vars[key] = {}; else delete o.vars[key]; save(); renderOpt(); });
      return c;
    };
    const bound = (i, which) => {
      const b = o.vars[i + ':thickness'];
      const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', style: 'width:64px;min-height:30px;padding:3px 5px;font-size:12px', placeholder: which, value: b && Number.isFinite(b[which]) ? String(b[which]) : '', 'aria-label': which + ' thickness of surface ' + (i + 1) });
      inp.addEventListener('change', () => { const v = inp.value.trim() === '' ? null : Number(inp.value); if (v !== null && !Number.isFinite(v)) { toast('Bounds must be numbers'); return; } b[which] = v; save(); });
      return inp;
    };
    const rows = state.rows.map((r, i) => {
      const std = r.kind === 'standard', bic = r.kind === 'biconic', xy = (a, b) => h('span', { style: 'white-space:nowrap' }, 'y ', box(i, a), ' x ', box(i, b)), canR = r.kind !== 'mesh' && i < n, canT = i < n - 1;
      return h('tr', null, h('td', { style: 'text-align:left' }, (i + 1) + ' ' + (r.name || '')),
        h('td', null, bic ? xy('curvature', 'curvature_x') : canR ? box(i, 'curvature') : '—'),
        h('td', null, canT ? box(i, 'thickness') : '—', ' ', canT && o.vars[i + ':thickness'] ? [bound(i, 'min'), ' ', bound(i, 'max')] : null),
        h('td', null, bic ? xy('conic', 'conic_x') : std || r.kind === 'polynomial' || r.kind === 'zernike' || r.kind === 'qcon' ? box(i, 'conic') : '—'), h('td', null, std ? box(i, 'a4') : '—'), h('td', null, std ? box(i, 'a6') : '—'), h('td', null, std ? box(i, 'a8') : '—'), h('td', null, std ? highTerms(i) : '—'),
        h('td', null, ffTerms(i, r)),
        h('td', { style: 'white-space:nowrap' }, geoBox(i, 'tilt', 0, 'tilt x'), ' ', geoBox(i, 'tilt', 1, 'tilt y')),
        h('td', { style: 'white-space:nowrap' }, geoBox(i, 'decenter', 0, 'decenter x'), ' ', geoBox(i, 'decenter', 1, 'decenter y')),
        h('td', null, r.cry ? geoBox(i, 'crystal_euler', 0, 'crystal angle φ') : '—'));
    });
    const count = optVariables().length;
    $('#optVarCount').textContent = count + ' selected';
    $('#optVars').replaceChildren(
      h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Tick what the optimizer may change. R varies the curvature (so a surface may pass through flat), t the distance to the next surface (give bounds to keep glass and air gaps sensible), k the conic constant (a biconic surface has a y and an x section of both), a4 to a8 the first asphere terms, a10+ the higher ones by power; Freeform terms lists the Zernike (Z1 = 1), Q-con (a₀ = 1) or polynomial (line number) coefficients to vary; tilt and decenter move a surface (degrees, mm), crystal φ turns a crystal’s axes about z. The thickness before the image surface is the image distance.'),
      h('div', { class: 'rtable' }, h('table', { style: 'width:100%' }, h('thead', null, h('tr', null, ['Surface', 'R', 't (min, max)', 'k', 'a4', 'a6', 'a8', 'a10+', 'Freeform terms', 'Tilt x, y', 'Decenter x, y', 'Crystal φ'].map((c, j) => h('th', { style: j ? '' : 'text-align:left' }, c)))), h('tbody', null, rows))),
      h('div', { class: 'acts', style: 'margin-top:8px' },
        h('button', { class: 'btn sm', type: 'button', disabled: optUi.running, onclick: () => { state.rows.forEach((r, i) => { if (i < n - 1 && r.kind !== 'mesh') o.vars[i + ':curvature'] = o.vars[i + ':curvature'] || {}; }); save(); renderOpt(); } }, 'All curvatures'),
        h('button', { class: 'btn sm', type: 'button', disabled: optUi.running, onclick: () => { if (n >= 2) o.vars[(n - 2) + ':thickness'] = o.vars[(n - 2) + ':thickness'] || {}; save(); renderOpt(); } }, 'Image distance'),
        h('button', { class: 'btn sm danger', type: 'button', disabled: optUi.running, onclick: () => { o.vars = {}; o.cvars = {}; save(); renderOpt(); } }, 'Clear')),
      coatVarTable(o));
    const num0 = (obj, key) => (v) => { obj[key] = v; save(); };
    const ck = (label, obj, id) => h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id }); c.checked = !!obj.on; c.addEventListener('change', () => { obj.on = c.checked; save(); renderOpt(); }); return c; })(), label);
    $('#optForm').replaceChildren(...[
      h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Minimizes the RMS spot radius over every field and wavelength of the current ray source (a grid across the pupil, aimed at the stop if rays fill the stop), plus the targets ticked below and the operands you add. A spot weight of 0 leaves only the targets. Method: damped least squares is the robust default; the trust region usually needs fewer traces and moves better along a bound that stops other variables; Nelder–Mead needs no derivatives, for a few variables when the merit is noisy or kinked (it runs as one search, without the live plot).'),
      h('div', { class: 'form' },
        field('Spot weight', o.spot, (v) => { if (v >= 0) o.spot = v; save(); }, { id: 'opt-spot' }),
        select('Rays across the pupil', String(o.n), [['3', '3 × 3'], ['5', '5 × 5'], ['7', '7 × 7'], ['9', '9 × 9']], (v) => { o.n = +v; save(); }, 'opt-n'),
        field('Most iterations', o.iters, (v) => { o.iters = clamp(Math.round(v || 1), 1, 500); save(); }, { id: 'opt-iters' }),
        select('Method', o.alg || 'dls', [['dls', 'Damped least squares'], ['trust_region', 'Trust region (dogleg)'], ['nelder_mead', 'Nelder–Mead simplex']], (v) => { o.alg = v; save(); renderOpt(); }, 'opt-alg'),
        o.alg === 'nelder_mead' ? null : select('Derivatives', o.jac || 'forward', [['forward', 'Forward differences'], ['central', 'Central differences (2× cost)']], (v) => { o.jac = v; save(); }, 'opt-jac')),
      h('div', { class: 'acts' }, ck('Hold the focal length (target starts at the current EFL)', o.efl, 'opt-efl-on')),
      o.efl.on ? h('div', { class: 'form' }, field('EFL target (mm)', o.efl.value, num0(o.efl, 'value'), { id: 'opt-efl' }), field('Weight', o.efl.weight, num0(o.efl, 'weight'), { id: 'opt-eflw' })) : null,
      h('div', { class: 'acts' }, ck('Limit the total track', o.track, 'opt-track-on')),
      o.track.on ? h('div', { class: 'form' }, field('Longest track (mm)', o.track.value, num0(o.track, 'value'), { id: 'opt-track' }), field('Weight', o.track.weight, num0(o.track, 'weight'), { id: 'opt-trackw' })) : null,
      h('div', { class: 'subh', style: 'margin-top:6px' }, 'Thickness limits'),
      h('p', { class: 'hint', style: 'margin:2px 0 4px' }, 'Keep every gap buildable while the thicknesses and curvatures change. Edges are taken at the clear apertures, so give the surfaces semi-diameters.'),
      ...GAP_OPS.flatMap(([k, , label]) => [h('div', { class: 'acts' }, ck(label, o[k], 'opt-' + k + '-on')), o[k].on ? h('div', { class: 'form' }, field('Limit (mm)', o[k].value, num0(o[k], 'value'), { id: 'opt-' + k + 'v' }), field('Weight', o[k].weight, num0(o[k], 'weight'), { id: 'opt-' + k + 'w' })) : null]),
      weightForm(o),
      (optUi.warnings || []).length ? h('div', { id: 'opt-warn', role: 'status', style: 'border-left:3px solid var(--bad);padding:2px 10px;margin:8px 0' }, h('b', null, 'From the last run'), h('ul', { style: 'margin:4px 0 4px 18px' }, optUi.warnings.map((w) => h('li', null, w)))) : null,
      mcMulti() ? optCfgForm(o) : null,
      h('div', { class: 'subh', style: 'margin-top:6px' }, 'Polarization targets'),
      ...POL_OPS.flatMap(([k, , label, unit, , , hint]) => [h('div', { class: 'acts' }, ck(label, o[k], 'opt-' + k + '-on')),
        o[k].on ? h('div', { class: 'form' }, field('Target' + (unit ? ' (°)' : ''), o[k].value, num0(o[k], 'value'), { id: 'opt-' + k + 'v' }), field('Weight', o[k].weight, num0(o[k], 'weight'), { id: 'opt-' + k + 'w' }), h('p', { class: 'hint', style: 'grid-column:1/-1;margin:0' }, hint)) : null]),
      h('div', { class: 'acts' }, ck('Output polarization state', o.state, 'opt-state-on')),
      o.state.on ? h('div', { class: 'form' }, select('Target state', o.state.target, OPT_STATES.map((x) => [x[0], x[1]]), (v) => { o.state.target = v; save(); renderOpt(); }, 'opt-state-t'),
        o.state.target === 'custom' ? field('s₁ s₂ s₃', o.state.custom, (v) => { o.state.custom = String(v || ''); save(); }, { text: true, id: 'opt-state-c' }) : null,
        field('Weight', o.state.weight, num0(o.state, 'weight'), { id: 'opt-state-w' }),
        h('p', { class: 'hint', style: 'grid-column:1/-1;margin:0' }, 'drives every ray’s output state (Lens-tab input polarization, linear x if unpolarized) toward this point on the Poincaré sphere; the residual is the angle on the sphere. Pair it with tilt, decenter, crystal-angle, or coating-layer variables.')) : null,
      mfForm(o),
      h('div', { class: 'acts' }, h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id: 'opt-ign' }); c.checked = !!o.ignoreAp; c.addEventListener('change', () => { o.ignoreAp = c.checked; save(); }); return c; })(), 'Ignore clear apertures except the stop')),
      h('div', { class: 'acts', style: 'margin-top:4px' },
        h('button', { class: 'btn pri', type: 'button', disabled: optUi.running || !count, onclick: runOpt }, optUi.running ? 'Optimizing…' : 'Optimize'),
        h('button', { class: 'btn', type: 'button', disabled: !optUi.running, onclick: () => { optUi.stop = true; } }, 'Stop'),
        h('button', { class: 'btn', type: 'button', disabled: optUi.running || !optUi.undo, onclick: () => { state.rows = optUi.undo; if (optUi.undoMc !== undefined) state.mc = optUi.undoMc; optUi.undo = null; optUi.msg = 'Restored the design from before the last run.'; changed(true); renderOpt(); } }, 'Undo')),
      globalForm(o, count)].filter(Boolean));
    const n0 = optUi.now, s0 = optUi.start, f = (d, k, dig) => (d && d[k] !== null && d[k] !== undefined && Number.isFinite(d[k]) ? num(d[k], dig) : '—');
    $('#optTiles').replaceChildren(
      tile('Merit', optUi.hist.length ? num(optUi.hist[optUi.hist.length - 1], 4) : '—', optUi.hist.length ? 'from ' + num(optUi.hist[0], 4) : 'run to see'),
      tile('RMS spot', f(n0, 'rms_um', 2), s0 ? 'µm, was ' + f(s0, 'rms_um', 2) : 'µm, all fields'),
      tile('EFL', f(n0, 'efl', 3), s0 ? 'mm, was ' + f(s0, 'efl', 3) : 'mm'),
      tile('Track', f(n0, 'track', 2), s0 ? 'mm, was ' + f(s0, 'track', 2) : 'mm'),
      tile('Iterations', String(Math.max(optUi.hist.length - 1, 0)), n0 && n0.failed ? n0.failed + ' rays fail' : optUi.msg ? '' : ' '),
      ...(o.state && o.state.on ? [tile('State error', f(n0, 'state_err_mean_deg', 3), s0 ? '° on the sphere, was ' + f(s0, 'state_err_mean_deg', 3) : '° mean, on the sphere')] : []),
      ...(POL_OPS.some(([k]) => o[k].on) ? [tile('Retardance RMS', f(n0, 'ret_rms_deg', 4), s0 ? '°, was ' + f(s0, 'ret_rms_deg', 4) : '°, ray RMS'), tile('Diattenuation', f(n0, 'dia_mean', 5), s0 ? 'mean, was ' + f(s0, 'dia_mean', 5) : 'ray mean'),
        tile('Leak', f(n0, 'leak_mean', 6), s0 ? 'mean, was ' + f(s0, 'leak_mean', 6) : 'ray mean'), tile('Transmission', f(n0, 't_mean', 4), s0 ? 'mean, was ' + f(s0, 't_mean', 4) : 'ray mean, unpolarized')] : []),
      ...(optAllCfg(o) && optUi.cfgNow && optUi.cfgNow.length === state.mc.configs.length ? state.mc.configs.map((c, k) => tile(c.name || 'Config ' + (k + 1), f(optUi.cfgNow[k], 'rms_um', 2) + ' µm', 'EFL ' + f(optUi.cfgNow[k], 'efl', 3) + ' mm' + (optUi.cfgStart ? ' · was ' + f(optUi.cfgStart[k], 'rms_um', 2) + ' µm' : ''))) : []));
    $('#optStatus').textContent = optUi.msg;
    drawOptChart();
  }
  /** Relative weights of the fields and wavelengths in the spot part of the merit. */
  function weightForm(o) {
    const F = fieldList(), W = state.src.kind === 'list' ? [] : allWavelengths();
    if (F.length < 2 && W.length < 2) return null;
    const cell = (list, i, id, lab) => {
      const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', id: id + i, style: 'width:64px;min-height:30px;padding:3px 6px', value: String(weightOf(list, i)), 'aria-label': 'Weight of ' + lab });
      inp.disabled = optUi.running;
      inp.addEventListener('change', () => { const v = Number(inp.value); if (inp.value.trim() === '' || !Number.isFinite(v) || v < 0) { toast('A weight is a number from 0'); inp.value = String(weightOf(list, i)); return; } for (let j = 0; j < i; j++) list[j] = weightOf(list, j); list[i] = v; save(); });
      return h('label', { style: 'display:inline-flex;gap:6px;align-items:center;margin:0 12px 6px 0' }, lab, inp);
    };
    return h('div', null, h('div', { class: 'subh', style: 'margin-top:6px' }, 'Field and wavelength weights'),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'Relative weights in the spot part of the merit: 1 everywhere counts all equally, 0 leaves one out.'),
      F.length > 1 ? h('div', null, F.map((_, i) => cell(o.fw, i, 'opt-fw-', fieldLabel(i)))) : null,
      W.length > 1 ? h('div', null, W.map((w, i) => cell(o.ww, i, 'opt-ww-', num(w * 1000, 1) + ' nm'))) : null);
  }
  function optCfgForm(o) {
    const mc = state.mc, all = optAllCfg(o);
    const sel = select('Configurations', all ? 'all' : 'active', [['active', 'Active configuration only (' + (mc.configs[mc.active].name || 'Config ' + (mc.active + 1)) + ')'], ['all', 'All ' + mc.configs.length + ' configurations together']], (v) => { o.mcMode = v; save(); renderOpt(); }, 'opt-mc');
    if (!all) return h('div', { class: 'form' }, sel);
    const cs = optCfgSet(o), nIn = (obj, key, id, lab) => { const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', style: 'width:84px;min-height:30px;padding:3px 6px', value: String(obj[key]), id, 'aria-label': lab });
      inp.addEventListener('change', () => { const v = Number(inp.value); if (!Number.isFinite(v) || (key === 'weight' && v < 0)) { toast('Enter a number'); inp.value = String(obj[key]); return; } obj[key] = v; save(); }); return inp; };
    const nPer = optVariables().filter((v) => v.param !== 'layer_nm' && mcParamOf(v) >= 0).length;
    const useEfl = () => { cs.forEach((c, k) => { try { const fo = call({ cmd: 'first_order', prescription: withRows(rowsOf(k), () => prescription()), wl: state.wl / 1000 }); if (fo && Number.isFinite(fo.efl)) c.efl = +fo.efl.toFixed(3); } catch (e) { /* keep */ } }); save(); renderOpt(); };
    return h('div', null, h('div', { class: 'form' }, sel),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'One merit summed over every configuration, each traced with the current ray source and multiplied by its weight. Ticked variables that are configuration parameters (Configs panel: thickness, radius, conic) are varied separately in each configuration' + (nPer ? ' (' + nPer + ' here)' : '') + '; all others are shared.' + (o.efl.on ? ' The EFL targets in the table replace the single target above (same weight).' : '')),
      h('div', { class: 'rtable' }, h('table', { style: 'width:100%' },
        h('thead', null, h('tr', null, h('th', { style: 'text-align:left' }, 'Configuration'), h('th', null, 'Weight'), o.efl.on ? h('th', null, 'EFL target (mm)') : null)),
        h('tbody', null, mc.configs.map((c, k) => h('tr', null, h('td', { style: 'text-align:left' }, (k + 1) + ' ' + (c.name || ''), k === mc.active ? h('span', { class: 'hint' }, ' · active') : null),
          h('td', null, nIn(cs[k], 'weight', 'opt-mcw-' + k, 'Weight of configuration ' + (k + 1))), o.efl.on ? h('td', null, nIn(cs[k], 'efl', 'opt-mce-' + k, 'EFL target of configuration ' + (k + 1))) : null))))),
      o.efl.on ? h('div', { class: 'acts', style: 'margin-top:6px' }, h('button', { class: 'btn sm', type: 'button', onclick: useEfl }, 'Targets from current EFLs')) : null);
  }
  /** Coating layers the optimizer may thicken or thin, one row per coating in use. */
  function coatVarTable(o) {
    const used = [...new Set(state.rows.map((r) => r.coating).filter((c) => c && state.coatings[c]))];
    if (!used.length) return h('p', { class: 'hint', style: 'margin-top:10px' }, 'No surface has a coating, so there are no layer thicknesses to vary.');
    const rows = used.map((name) => {
      const items = state.coatings[name], on = state.rows.map((r, i) => (r.coating === name ? i + 1 : 0)).filter(Boolean);
      return h('tr', null, h('td', { style: 'text-align:left' }, name, h('div', { class: 'hint' }, 'surface' + (on.length > 1 ? 's ' : ' ') + on.join(', '))),
        h('td', { style: 'text-align:left' }, h('div', { class: 'layerboxes' }, items.map((it, k) => {
          if (it.t === 'repeat') return h('span', { class: 'hint', title: 'Repeated groups cannot be varied' }, '×' + it.times);
          const key = name + '|' + k, c = h('input', { type: 'checkbox', id: 'oc-' + nid('l'), 'aria-label': 'Layer ' + (k + 1) + ' of ' + name });
          c.checked = !!o.cvars[key]; c.disabled = optUi.running;
          c.addEventListener('change', () => { if (c.checked) o.cvars[key] = { min: 0 }; else delete o.cvars[key]; save(); renderOpt(); });
          const mn = it.kind === 'biaxial' ? 'birefringent' : String(it.material || ''); return h('label', { class: 'lbox', title: mn + ', ' + (it.mode === 'qwot' ? 'quarter-wave at ' + it.v + ' nm' : it.v + ' nm') }, c, String(k + 1), h('small', null, mn.replace(/^n=/, ''))); }))));
    });
    return h('div', { style: 'margin-top:12px' }, h('div', { class: 'subh' }, 'Coating layers'),
      h('p', { class: 'hint', style: 'margin:4px 0 6px' }, 'Tick layers whose physical thickness may change (kept ≥ 0). A coating used on several surfaces changes on all of them; quarter-wave layers become nanometer thicknesses.'),
      h('div', { class: 'rtable' }, h('table', { style: 'width:100%' }, h('thead', null, h('tr', null, h('th', { style: 'text-align:left' }, 'Coating'), h('th', { style: 'text-align:left' }, 'Layers (front first)'))), h('tbody', null, rows))));
  }
  function drawOptChart() {
    if (active !== 'opt') return;
    const cv = $('#optChart');
    if (optUi.hist.length < 2) { const { g, w, h: hh } = fitCanvas(cv); g.fillStyle = css('--mute'); g.font = '13px ' + css('--body'); g.fillText('The merit function will be plotted here, on a log scale.', 12, 24); return; }
    const y = optUi.hist.map((m) => Math.log10(Math.max(m, 1e-30)));
    lineChart(cv, { x: y.map((_, i) => i), xlabel: 'Iteration', series: [{ name: 'log₁₀ merit', y, color: css('--accent') }] });
  }
  async function runOpt() {
    const o = optDefaults(), vars = optVariables();
    if (!vars.length || optUi.running) return;
    const all = optAllCfg(o), wire = all ? optVariablesAll(vars) : vars;
    snapshot('Before optimization', true);
    histRecord(true); hist.hold = 'start'; optUi.undo = clone(state.rows); optUi.undoMc = state.mc ? clone(state.mc) : null; optUi.running = true; optUi.stop = false; optUi.hist = []; optUi.msg = 'starting…';
    renderOpt();
    let lambda = 1e-3, radius = 1;
    const alg = o.alg || 'dls', once = alg === 'nelder_mead';
    let operands;
    optUi.warnings = [];
    try { operands = optOperands(o); } catch (e) { optUi.running = false; hist.hold = null; optUi.msg = e.message; renderOpt(); return; }
    const t0 = performance.now();
    let it = 0;
    for (; it < o.iters && !optUi.stop; it++) {
      // DLS and the trust region run one iteration per call (live plot, Stop), carrying λ or the radius;
      // Nelder–Mead runs as one call, since a fresh simplex every iteration would undo its progress
      const extra = { n: o.n, variables: wire, operands, ignore_apertures: o.ignoreAp, max_iter: once ? o.iters : 1, algorithm: alg };
      if (alg === 'dls') extra.lambda = lambda; else if (alg === 'trust_region') extra.radius = radius;
      if (!once && o.jac === 'central') extra.jacobian = 'central';
      if (all) {
        const cs = optCfgSet(o);
        extra.configs = state.mc.configs.map((_, k) => Object.assign({ prescription: withRows(rowsOf(k), () => prescription()), weight: cs[k].weight }, o.efl.on ? { operands: Object.assign({}, operands, { efl: { value: cs[k].efl, weight: o.efl.weight } }) } : {}));
        extra.active = state.mc.active;
      }
      const res = await callAsync(traceReq('optimize', extra));
      if (res.error) { optUi.msg = res.error; break; }
      if (it === 0) { optUi.hist.push(res.merit_start); optUi.start = res.start; optUi.cfgStart = res.configs ? res.configs.map((c) => c.start) : null; }
      if (once && Array.isArray(res.history)) optUi.hist = res.history.slice(); else optUi.hist.push(res.merit);
      optUi.now = res.now; optUi.cfgNow = res.configs ? res.configs.map((c) => c.now) : null;
      if (res.lambda !== undefined) lambda = res.lambda;
      if (res.radius !== undefined) radius = res.radius;
      optUi.warnings = res.warnings || []; // those of the last step: they describe the design as it is now
      if (all) applyVariablesAll(res.variables, wire); else applyVariables(res.variables, vars);
      save();
      optUi.msg = 'iteration ' + (it + 1) + ', ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
      if (active === 'opt') renderOpt();
      if (once) { optUi.msg = 'Nelder–Mead: ' + res.evaluations + ' merit evaluations' + (res.converged ? ', converged' : '') + ' (' + ((performance.now() - t0) / 1000).toFixed(1) + ' s).'; break; }
      if (res.converged) { optUi.msg = 'Converged after ' + (it + 1) + ' iterations (' + ((performance.now() - t0) / 1000).toFixed(1) + ' s).'; break; }
    }
    if (optUi.stop) optUi.msg = 'Stopped after ' + it + ' iterations.';
    else if (it >= o.iters && !once) optUi.msg = 'Reached ' + o.iters + ' iterations; press Optimize again to continue.';
    optUi.running = false; hist.hold = null; hist.t = 0;
    changed(true);
    renderOpt();
  }
  refreshers.opt = renderOpt;
  // ── global search: glass substitution and multi-start (0.24) ──
  function glassCandidates() {
    const wl = state.wl / 1000, out = [];
    for (const name of Object.keys(state.materials)) {
      const w = matWire(name);
      if (!w || w.Constant || w.Thermal) continue;
      let n; try { const r = call({ cmd: 'material', material: w, from: wl, to: wl, steps: 1 }); n = r.n ? r.n[0] : NaN; } catch (e) { continue; }
      if (n > 1.35 && n < 2.3) out.push(name);
    }
    return out;
  }
  const GLOBAL_STRATEGIES = [['multistart', 'Random starts'], ['differential_evolution', 'Differential evolution'], ['gorilla', 'Gorilla troops'], ['cma_es', 'CMA-ES'], ['particle_swarm', 'Particle swarm'],
    ['simulated_annealing', 'Simulated annealing'], ['basin_hopping', 'Basin hopping']];
  function globalForm(o, count) {
    const g = o.global = o.global || { starts: 8, spread: 1, seed: 1, rows: '', cands: '', passes: 1 };
    if (!g.strategy) g.strategy = 'multistart';
    if (!g.gens) g.gens = 30;
    const de = g.strategy !== 'multistart';
    const res = optUi.global;
    const box = h('div', { class: 'form' },
      select('Strategy', g.strategy, GLOBAL_STRATEGIES, (v) => { g.strategy = v; save(); renderOpt(); }, 'og-strategy'),
      de ? field('Population (0 = 5 per variable)', g.pop || 0, (v) => { g.pop = clamp(Math.round(v || 0), 0, 60); save(); }, { id: 'og-pop' }) : field('Random starts', g.starts, (v) => { g.starts = clamp(Math.round(v || 0), 0, 200); save(); }, { id: 'og-starts' }),
      de ? field('Generations', g.gens, (v) => { g.gens = clamp(Math.round(v || 1), 1, 500); save(); }, { id: 'og-gens' }) : null,
      field('Spread (× 30 % of each value)', g.spread, (v) => { if (v > 0) g.spread = v; save(); }, { id: 'og-spread' }),
      field('Seed', g.seed, (v) => { g.seed = Math.max(0, Math.round(v || 0)); save(); }, { id: 'og-seed' }),
      field('Substitute the glass of surfaces (e.g., 1, 3)', g.rows, (v) => { g.rows = String(v === null ? '' : v); save(); }, { text: true, id: 'og-rows', placeholder: 'none' }),
      field('Candidate glasses (blank = every glass in Materials)', g.cands, (v) => { g.cands = String(v === null ? '' : v); save(); }, { text: true, id: 'og-cands', placeholder: 'all glasses' }),
      field('Passes over the surfaces', g.passes, (v) => { g.passes = clamp(Math.round(v || 1), 1, 5); save(); }, { id: 'og-passes' }));
    const out = [h('div', { class: 'subh', style: 'margin-top:10px' }, 'Global search'),
      h('p', { class: 'hint' }, 'Runs the optimizer (up to "Most iterations" each time) from the current design, then tries every candidate glass on the listed surfaces (re-optimizing each), then from random starts around the best design so far (or, with a population search (differential evolution, gorilla troops, CMA-ES, particle swarm, simulated annealing, basin hopping), searches the variables’ bounds, or ± the spread where a variable has none, and polishes the best point found); keeps the best. Uses the variables, targets, and method above. Several minutes for big searches; the result can be undone.'),
      box, h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', id: 'og-run', disabled: optUi.running || !count, onclick: runGlobal }, optUi.running && optUi.globalRunning ? 'Searching…' : 'Global search'))];
    if (res) {
      const st = res.starts || [], gl = res.glass || [];
      out.push(h('p', { class: 'hint' }, 'Merit ' + num(res.merit_initial, 5) + ' → ' + num(res.merit, 5) + ' in ' + res.local_runs + ' local runs. ' +
        (gl.length ? gl.map((x) => 'Surface ' + (x.row + 1) + ': ' + (x.kept ? 'now ' + x.name : 'kept its glass') + (x.ranked.length ? ' (best: ' + x.ranked.slice(0, 3).map((r) => r.name + ' ' + num(r.merit, 4)).join(', ') + ')' : '')).join('; ') + '. ' : '') +
        (res.evolution ? (GLOBAL_STRATEGIES.find((x) => x[0] === res.evolution.strategy) || [0, res.evolution.strategy])[1] + ': ' + res.evolution.population + ' members, ' + res.evolution.generations + ' generations, ' + res.evolution.evaluations + ' merit evaluations; best member ' + num(res.evolution.best_member_merit, 4) + ', polished ' + num(res.evolution.polished_merit, 4) + '. ' : '') +
        (st.length > 1 ? 'Starts: ' + st.map((x) => (x.error ? '✕' : num(x.merit, 4)) + (x.kept && x.start ? ' ✓' : '')).join(' · ') + '.' : '')));
    }
    return h('div', null, ...out);
  }
  async function runGlobal() {
    const o = optDefaults(), vars = optVariables();
    if (!vars.length || optUi.running) return;
    if (optAllCfg(o)) { toast('Global search works on the active configuration'); }
    const g = o.global;
    const rows = String(g.rows || '').split(/[,;\s]+/).filter((x) => x).map((x) => +x - 1).filter((x) => Number.isInteger(x) && x >= 0 && x < state.rows.length);
    const names = String(g.cands || '').trim() ? String(g.cands).split(/[,;\n]+/).map((x) => x.trim()).filter((x) => state.materials[x]) : glassCandidates();
    let operands;
    try { operands = optOperands(o); } catch (e) { toast(e.message); return; }
    const wire = vars.filter((v) => !Number.isInteger(v.config));
    const req = traceReq('global_optimize', { n: o.n, variables: wire, operands, ignore_apertures: o.ignoreAp, max_iter: o.iters, starts: g.starts, spread: g.spread, seed: g.seed, algorithm: o.alg || 'dls' });
    if (o.jac === 'central' && o.alg !== 'nelder_mead') req.jacobian = 'central';
    if (g.strategy && g.strategy !== 'multistart') { req.strategy = g.strategy; req.generations = g.gens || 30; if (g.pop) req.population = g.pop; }
    if (rows.length && names.length) req.glass = { rows, passes: g.passes || 1, candidates: names.map((nm) => ({ name: nm, material: matWire(nm) })) };
    snapshot('Before global search', true);
    histRecord(true); optUi.undo = clone(state.rows); optUi.undoMc = state.mc ? clone(state.mc) : null; optUi.running = true; optUi.globalRunning = true; optUi.msg = 'global search…'; renderOpt();
    const t0 = performance.now();
    const res = await callAsync(req);
    optUi.running = false; optUi.globalRunning = false;
    if (res.error) { optUi.msg = res.error; renderOpt(); return; }
    applyVariables(res.variables, wire);
    for (const x of res.glass || []) if (x.kept && state.materials[x.name]) state.rows[x.row].material = x.name;
    optUi.warnings = res.warnings || [];
    optUi.global = res; optUi.hist = [res.merit_initial, res.merit]; optUi.start = res.start; optUi.now = res.now;
    optUi.msg = 'Global search: ' + res.local_runs + ' local runs in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s.';
    changed(true); renderOpt();
  }

