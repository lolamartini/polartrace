  // ═════════ VERIFY TAB ═════════
  // ═════════ SCRIPT TAB (0.28) ═════════
  // A script runs in its own Web Worker with the engine: pt.call(request), pt.req(cmd, extra) (a request on
  // the current design), pt.design, pt.setDesign(prescription), pt.progress(f); print(…), table(rows, cols),
  // plot({ x, series: [{ name, y }], xlabel, ylabel }). Stop ends the worker. The script is saved with the design.
  const SCRIPT_EXAMPLES = [
    ['bend', 'Bend the first lens and plot the RMS spot', `// Add the same curvature to both faces of the first element (its power stays nearly the same)
// and plot the RMS spot of every field against the bending.
const base = pt.design.prescription, xs = [], rms = [];
for (let k = -10; k <= 10; k++) {
  const p = JSON.parse(JSON.stringify(base)), dc = k * 0.002;
  for (const i of [0, 1]) if (typeof p.rows[i].radius === 'number') p.rows[i].radius = 1 / (1 / p.rows[i].radius + dc);
  const s = pt.call(pt.req('spots', { prescription: p }));
  xs.push(dc); rms.push(s.fields.map((f) => f.rms * 1000));
  pt.progress((k + 10) / 20);
}
plot({ x: xs, xlabel: 'Added curvature (1/mm)', ylabel: 'RMS spot (µm)', series: rms[0].map((_, i) => ({ name: 'field ' + (i + 1), y: rms.map((v) => v[i]) })) });
const best = xs[rms.map((v) => v[0]).indexOf(Math.min(...rms.map((v) => v[0])))];
print('Smallest on-axis spot at an added curvature of', best, '1/mm');`],
    ['chroma', 'Chromatic focal shift, 400–700 nm', `// Paraxial focal length against wavelength, relative to 550 nm.
const xs = [], f = [];
for (let wl = 0.40; wl <= 0.7001; wl += 0.01) {
  xs.push(+(wl * 1000).toFixed(1));
  f.push(pt.call({ cmd: 'first_order', prescription: pt.design.prescription, wl }).efl);
}
const f550 = f[xs.indexOf(550)];
plot({ x: xs, xlabel: 'Wavelength (nm)', ylabel: 'Focal shift (µm)', series: [{ name: 'f − f(550 nm)', y: f.map((v) => (v - f550) * 1000) }] });
print('f(550 nm) =', f550.toFixed(4), 'mm; range over the band', ((Math.max(...f) - Math.min(...f)) * 1000).toFixed(2), 'µm');`],
    ['mc', 'A Monte Carlo of my own: random decenters', `// Decenter every surface at random (uniform ±0.03 mm in x and y) and collect the on-axis RMS spot.
const N = 200, tol = 0.03, out = [];
let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
for (let k = 0; k < N; k++) {
  const p = JSON.parse(JSON.stringify(pt.design.prescription));
  p.rows.slice(0, -1).forEach((r) => { r.decenter = [tol * (2 * rnd() - 1), tol * (2 * rnd() - 1)]; });
  out.push(pt.call(pt.req('spots', { prescription: p })).fields[0].rms * 1000);
  if (k % 20 === 0) pt.progress(k / N);
}
out.sort((a, b) => a - b);
const q = (f) => out[Math.min(N - 1, Math.round(f * (N - 1)))];
table([{ quantity: 'median', 'RMS spot (µm)': q(0.5) }, { quantity: '90 %', 'RMS spot (µm)': q(0.9) }, { quantity: 'worst', 'RMS spot (µm)': q(1) }]);
const bins = 12, lo = out[0], hi = out[N - 1], h = new Array(bins).fill(0);
for (const v of out) h[Math.min(bins - 1, Math.floor((v - lo) / (hi - lo || 1) * bins))]++;
plot({ x: h.map((_, i) => +(lo + (i + 0.5) * (hi - lo) / bins).toFixed(3)), xlabel: 'RMS spot (µm)', ylabel: 'builds', series: [{ name: 'histogram', y: h }] });`],
    ['glass', 'Find glasses in the material database', `// Search the embedded refractiveindex.info database and tabulate n_d and V_d.
const hits = pt.call({ cmd: 'rii_catalog', query: 'ohara lanthanum', limit: 60 }).pages.filter((p) => p.has_n);
const rows = hits.map((p) => {
  const m = pt.call({ cmd: 'material', material: { RiiDb: { page: p.page } }, wavelengths: [0.4861327, 0.5875618, 0.6562725] }).n;
  return { glass: p.name, n_d: +m[1].toFixed(5), V_d: +((m[1] - 1) / (m[0] - m[2])).toFixed(2), page: p.page };
});
rows.sort((a, b) => b.n_d - a.n_d);
table(rows);
print(rows.length, 'glasses; add one in Materials → Material database.');`],
    ['csv', 'Ray table as CSV', `// Every ray at the image as CSV (Download output saves it).
const t = pt.call(pt.req('ray_table', { surface: 'last' }));
print(t.columns.join(','));
for (const r of t.rows) print(r.map((v) => (v === null ? '' : v)).join(','));`],
    ['opt', 'Re-optimize the curvatures and offer the result', `// Optimize every curvature for RMS spot with the focal length held, then offer the design.
const p = pt.design.prescription, n = p.rows.length;
const f0 = pt.call({ cmd: 'first_order', prescription: p, wl: pt.design.wl }).efl;
const vars = [];
p.rows.forEach((r, i) => { if (i < n - 1 && typeof r.radius === 'number') vars.push({ row: i, param: 'curvature' }); });
vars.push({ row: n - 2, param: 'thickness' });
const o = pt.call(pt.req('optimize', { variables: vars, max_iter: 20, operands: { spot_weight: 1, efl: { value: f0, weight: 5 } } }));
print('merit', o.merit_start.toExponential(3), '→', o.merit.toExponential(3), 'in', o.iterations, 'iterations');
const q = JSON.parse(JSON.stringify(p));
vars.forEach((v, j) => { const x = o.variables[j].value; if (v.param === 'curvature') q.rows[v.row].radius = Math.abs(x) < 1e-15 ? null : 1 / x; else q.rows[v.row].thickness = x; });
pt.setDesign(q);`],
    ['qhq', 'Q-H-Q settings for every polarization state', `// For target states round the equator and up to the poles, solve the quarter → half-wave pair that
// takes horizontal light there, and plot the plate azimuths (pol_synth, mode connect).
const xs = [], q = [], hw = [];
for (let k = 0; k <= 36; k++) {
  const chi = -45 + 2.5 * k;
  const r = pt.call({ cmd: 'pol_synth', mode: 'connect', from: 'H', to: { azimuth_deg: 30, ellipticity_deg: chi }, templates: [['QWP', 'HWP']], max_solutions: 1 });
  const s = r.templates[0].solutions[0];
  if (s) { xs.push(chi); q.push(s.elements[0].axis_deg); hw.push(s.elements[1].axis_deg); }
  pt.progress(k / 36);
}
plot({ x: xs, xlabel: 'Target ellipticity χ (°), azimuth 30°', ylabel: 'Fast-axis azimuth (°)', series: [{ name: 'QWP', y: q }, { name: 'HWP', y: hw }] });`],
    ['achro', 'Achromatic half-wave plate: error against the number of plates', `// Fit stacks of 1, 3, 5, and 7 zero-order half-wave plates for an achromatic half-wave plate, 450–650 nm
// (an even number of half-wave plates is a rotator at the design wavelength, never a half-wave plate).
const ns = [], worst = [], all = [1, 3, 5, 7];
for (const n of all) {
  const r = pt.call({ cmd: 'pol_synth', mode: 'achromat', target: { retarder: { retardance_deg: 180, azimuth_deg: 0 } }, band: [0.45, 0.65], plates: n, retardance_deg: 180, max_solutions: 1 });
  const s = r.solutions[0];
  ns.push(n); worst.push(s.band.max_deg);
  print(n, 'plates:', s.elements.map((e) => e.axis_deg.toFixed(2) + '°').join(', '), '→ worst', s.band.max_deg.toFixed(3) + '°');
  pt.progress(n / 7);
}
plot({ x: ns, xlabel: 'Plates', ylabel: 'Worst error across the band (°)', series: [{ name: 'stack', y: worst }] });`],
    ['gpu', 'GPU speed test: trace on the graphics card (WebGPU, f32)', `// How much faster is the graphics card than this browser's CPU at tracing rays, and is it as accurate?
// The script traces a grid of rays through the current design twice: with the polarization, then geometry only
// (positions and directions). Each runs on the GPU (WebGPU, f32) and on the CPU (the JavaScript engine, f32), and
// both are checked against a high-precision reference. Needs Chrome or Edge with WebGPU; nothing else in the app
// uses the GPU. Results can be saved with "Download output", tables as CSV.
const N = 256;  // rays across the pupil, per field and wavelength (512 or 1024 for a heavier test)
const dev = await pt.gpu.info();
print('Graphics card:', [dev.vendor, dev.architecture, dev.description].filter(Boolean).join(' / ') || '(the browser does not name it)', dev.fallback ? '(software fallback: slow, not a real GPU)' : '');
const req = (n, pol, extra) => pt.req('trace_batch', Object.assign({ source: Object.assign({}, pt.design.source, { n, pattern: 'grid' }), polarization: pol, output: 'summary' }, extra));
// small traces first: they open the device and compile both kernels, which happens once and is not timed below
for (const pol of [true, false]) await pt.gpu.traceBatch(req(8, pol));
const speed = [], phases = [];
for (const pol of [true, false]) {
  const g = await pt.gpu.traceBatch(req(N, pol), { cpu: true }), T = g.gpu_timing;
  speed.push({ trace: pol ? 'with polarization' : 'geometry only', rays: g.n, 'GPU ms': g.ms, 'CPU ms': g.cpu.ms, 'GPU speedup': g.cpu.speedup,
    'GPU rays/s': g.rays_per_s, 'kernel alone rays/s': g.rays_per_s_kernel });
  phases.push(Object.assign({ trace: pol ? 'with polarization' : 'geometry only' }, ...['pack', 'upload', 'kernel', 'kernel_gpu', 'download', 'unpack', 'figures'].map((k) => ({ [k + ' ms']: T[k] }))));
  pt.progress(pol ? 0.35 : 0.6);
}
print('Speed (' + N + ' × ' + N + ' grid; ms = time to trace and read the results back):');
table(speed);
print('Where the GPU time goes (pack and upload: preparing the rays; kernel: the tracing; download and unpack: reading the results; figures: transmission, diattenuation, and retardance per ray, on the CPU and not counted in ms, as on the CPU path):');
table(phases);
// accuracy against double-double (about 32 digits), on a smaller grid because the reference is slow in JavaScript
const n2 = Math.min(N, 64), gc = await pt.gpu.traceBatch(req(n2, true, { check: true })), cc = pt.call(req(n2, true, { check: true, precision: 'f32' }));
const row = (name, k) => ({ trace: name, 'max position error (mm)': k.max_dr_mm, 'max path error (mm)': k.max_dopl_mm, 'max polarization matrix error': k.max_dprt, 'rays with another fate': k.fates_differ });
print('Accuracy against the high-precision reference (' + gc.n + ' rays):');
table([row('GPU f32', gc.check), row('CPU f32', cc.check)]);
for (const f of gc.check.fates) print('ray', f.ray, ': GPU', f.gpu, 'at row', f.gpu_at, ', reference', f.ref, 'at row', f.ref_at, f.grazing ? '(it grazes an aperture edge: expected in f32)' : '(not at an aperture edge: worth reporting)');
pt.progress(0.9);
const pr = await pt.gpu.probe();
const s0 = speed[0], s1 = speed[1];
print('In short: the GPU traced ' + s0['GPU speedup'].toFixed(1) + '× faster than this browser’s CPU with the polarization and ' + s1['GPU speedup'].toFixed(1) + '× faster geometry only. ' +
  'f32 places rays to about ' + gc.check.max_dr_mm.toExponential(0) + ' mm, ' + (gc.check.max_dr_mm <= 3 * cc.check.max_dr_mm + 1e-6 ? 'as well as the CPU in f32 does.' : 'less well than the CPU in f32 (' + cc.check.max_dr_mm.toExponential(0) + ' mm).') +
  ' Extended-precision check of this GPU’s arithmetic: ' + (pr.exact ? 'exact on every test pair.' : 'not exact (' + (pr.two_sum_inexact + pr.two_prod_inexact) + ' failures).'));`],
  ];
  const scr = { running: false, worker: null, out: [], t0: 0, progress: 0 };
  function buildScript() {
    return h('section', { class: 'tab split', id: 'tab-script' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', { class: 'seg', id: 'scrSeg' }), h('span', { class: 'status', id: 'scrStatus' })),
        h('div', { class: 'body', id: 'nbBox', style: 'display:none;overflow:auto' }),
        h('div', { class: 'body', id: 'scrBody', style: 'display:flex;flex-direction:column;gap:8px' }, h('div', { class: 'form', id: 'scrForm' }),
          h('textarea', { class: 'in', id: 'scrCode', spellcheck: 'false', 'aria-label': 'Script', style: 'flex:1;min-height:340px;font-family:var(--mono);font-size:12.5px;line-height:1.45;white-space:pre;tab-size:2' }),
          h('div', { class: 'acts', id: 'scrActs' }),
          h('details', null, h('summary', null, 'What a script can use'), h('div', { class: 'hint prose', style: 'margin-top:6px' },
            h('p', null, h('code', null, 'pt.call(request)'), ' runs any engine command and returns its result (it throws on an error); ', h('code', null, 'pt.req(cmd, extra)'), ' is a request on the current design (prescription, wavelengths, source, polarization) with your changes; ', h('code', null, 'pt.design'), ' is that design as the engine sees it.'),
            h('p', null, h('code', null, 'print(…)'), ', ', h('code', null, 'table(rows, columns?)'), ' (rows: objects or arrays), ', h('code', null, 'plot({ x, series: [{ name, y }], xlabel, ylabel })'), ', ', h('code', null, 'pt.progress(0…1)'), '. ', h('code', null, 'pt.setDesign(prescription)'), ' offers a design to adopt with one click.'),
            h('p', null, 'Scripts run in a separate worker with no access to the page or the network; Stop ends one at once. The commands are those of the engine API (README, “JSON API”); the Python package runs the same requests.'),
            h('p', null, 'GPU experiment: ', h('code', null, 'await pt.gpu.traceBatch(request, { cpu: true })'), ' runs a trace_batch request on the GPU with WebGPU, in f32 only, and returns trace_batch’s answer with the adapter (', h('code', null, 'device'), '), the time of each phase (', h('code', null, 'gpu_timing'), ': pack, upload, kernel, download, unpack) and, with ', h('code', null, 'cpu: true'), ', the same rays on the CPU in f32 for comparison. ', h('code', null, 'await pt.gpu.info()'), ' names the adapter and its limits; ', h('code', null, 'await pt.gpu.probe()'), ' tests whether the device keeps the error-free sums and products exact. df64 and qf128 are not offered: WebGPU cannot stop a driver from fusing their operations. Scripts may use await. The rest of the app does not use the GPU.')))))),
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', { id: 'scrOutT' }, 'Output')), h('div', { class: 'body', id: 'scrOut', style: 'overflow:auto' }))));
  }
  function scrCode() { if (typeof state.script !== 'string') state.script = SCRIPT_EXAMPLES[0][2]; return state.script; }
  function renderScript() {
    const mode = scrMode(), seg = $('#scrSeg');
    if (seg) seg.replaceChildren(...[['script', 'Script'], ['nb', 'Notebook']].map(([k, l]) => h('button', { type: 'button', class: mode === k ? 'on' : '', 'aria-pressed': mode === k ? 'true' : 'false', id: 'scr-mode-' + k, onclick: () => { state.scriptMode = k; save(); renderScript(); } }, l)));
    $('#nbBox').style.display = mode === 'nb' ? '' : 'none'; $('#scrBody').style.display = mode === 'nb' ? 'none' : 'flex';
    if (mode === 'nb') {
      const N = nbState();
      $('#scrOutT').textContent = 'Notebook';
      $('#scrOut').replaceChildren(h('div', { class: 'acts' },
        h('button', { class: 'btn pri', type: 'button', id: 'nb-run', onclick: nbRun }, nb.running ? 'Running…' : 'Run all (Shift+Enter)'),
        h('button', { class: 'btn', type: 'button', id: 'nb-stop', disabled: nb.running ? null : 'disabled', onclick: () => { if (nb.worker) nb.worker.terminate(); nb.worker = null; nb.running = false; $('#scrStatus').textContent = 'stopped'; renderNotebook(); } }, 'Stop'),
        h('button', { class: 'btn', type: 'button', id: 'nb-export', onclick: nbExport }, 'Export HTML'),
        h('button', { class: 'btn', type: 'button', id: 'nb-reset', onclick: () => { if (!confirm('Replace the notebook with the starter notebook?')) return; state.notebook = { cells: clone(NB_START), live: N.live }; nb.out = {}; save(); renderNotebook(); } }, 'Start over')),
        chk('Live: re-run after every design edit', N.live, (v) => { N.live = v; save(); if (v) nbRun(); }, 'nb-live'),
        h('p', { class: 'hint', style: 'margin-top:8px' }, 'Code cells run in order in one worker, so a later cell sees the variables of earlier ones; each cell shows its own output under it. Double-click a text cell to edit it (simple Markdown: # headings, **bold**, `code`). The notebook is saved with the design.'));
      renderNotebook();
      if (!Object.keys(nb.out).length && !nb.running) nbRun();
      return;
    }
    $('#scrOutT').textContent = 'Output';
    const ta = $('#scrCode');
    if (ta && document.activeElement !== ta) ta.value = scrCode();
    if (ta && !ta.dataset.bound) {
      ta.dataset.bound = '1';
      ta.addEventListener('input', () => { state.script = ta.value; save(); markDirty(); });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') { e.preventDefault(); const s0 = ta.selectionStart, s1 = ta.selectionEnd; ta.value = ta.value.slice(0, s0) + '  ' + ta.value.slice(s1); ta.selectionStart = ta.selectionEnd = s0 + 2; state.script = ta.value; save(); }
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runScript(); }
      });
    }
    $('#scrForm').replaceChildren(select('Example', '', [['', 'Load an example…']].concat(SCRIPT_EXAMPLES.map((x) => [x[0], x[1]])), (v) => {
      const ex = SCRIPT_EXAMPLES.find((x) => x[0] === v); if (!ex) return;
      state.script = ex[2]; $('#scrCode').value = ex[2]; save(); renderScript();
    }, 'scr-example'));
    $('#scrActs').replaceChildren(
      h('button', { class: 'btn pri', type: 'button', id: 'scr-run', disabled: scr.running ? 'disabled' : null, onclick: runScript }, scr.running ? 'Running…' : 'Run (Ctrl+Enter)'),
      h('button', { class: 'btn', type: 'button', id: 'scr-stop', disabled: scr.running ? null : 'disabled', onclick: stopScript }, 'Stop'),
      h('button', { class: 'btn', type: 'button', id: 'scr-clear', onclick: () => { scr.out = []; drawScriptOut(); } }, 'Clear output'),
      h('button', { class: 'btn', type: 'button', id: 'scr-dl', onclick: () => download((state.name || 'script') + ' output.txt', 'text/plain', scr.out.map(scrText).join('\n')) }, 'Download output'));
    drawScriptOut();
  }
  function scrText(m) {
    if (m.kind === 'print' || m.kind === 'error') return m.text;
    if (m.kind === 'table') { const cols = m.cols || (m.rows.length && !Array.isArray(m.rows[0]) ? Object.keys(m.rows[0]) : []); return [cols.join('\t')].concat(m.rows.map((r) => (Array.isArray(r) ? r : cols.map((c) => r[c])).join('\t'))).join('\n'); }
    if (m.kind === 'plot') return '[plot] ' + (m.spec.ylabel || '') + ' vs ' + (m.spec.xlabel || '');
    if (m.kind === 'design') return '[design offered]';
    if (m.kind === 'done') return '— finished in ' + (m.ms / 1000).toFixed(2) + ' s';
    return '';
  }
  function drawScriptOut() {
    const box = $('#scrOut'); if (!box) return;
    const pal = [css('--accent'), css('--pick'), '#2e8b57', '#8e44ad', '#c0392b', '#d68910'];
    const nodes = [];
    let lines = [];
    const flush = () => { if (lines.length) { nodes.push(h('pre', { style: 'margin:0 0 8px;white-space:pre-wrap;font-family:var(--mono);font-size:12px' }, lines.join('\n'))); lines = []; } };
    scr.out.forEach((m, k) => {
      if (m.kind === 'print') { lines.push(m.text); return; }
      flush();
      if (m.kind === 'error') nodes.push(h('pre', { style: 'margin:0 0 8px;white-space:pre-wrap;color:var(--bad,#c0392b);font-size:12px' }, m.text));
      else if (m.kind === 'done') nodes.push(h('p', { class: 'hint', style: 'margin:0 0 8px' }, scrText(m)));
      else if (m.kind === 'table') {
        const cols = m.cols || (m.rows.length && !Array.isArray(m.rows[0]) ? Object.keys(m.rows[0]) : (m.rows[0] || []).map((_, i) => String(i + 1)));
        const cell = (v) => h('td', null, typeof v === 'number' ? num(v, 6) : v === null || v === undefined ? '' : String(v));
        nodes.push(h('div', { class: 'rtable', style: 'margin-bottom:8px' }, h('table', null, h('thead', null, h('tr', null, cols.map((c) => h('th', null, c)))),
          h('tbody', null, m.rows.slice(0, 2000).map((r) => h('tr', null, (Array.isArray(r) ? r : cols.map((c) => r[c])).map(cell)))))));
      } else if (m.kind === 'plot') {
        const cv = h('canvas', { id: 'scrPlot' + k, 'aria-label': (m.spec.ylabel || 'plot') });
        nodes.push(h('div', { class: 'chartbox', style: 'height:260px;margin-bottom:8px' }, cv));
        requestAnimationFrame(() => { try { lineChart(cv, { x: m.spec.x, xlabel: m.spec.xlabel || '', ylabel: m.spec.ylabel || '', series: (m.spec.series || []).map((s, i) => ({ name: s.name || '', y: s.y, color: s.color || pal[i % pal.length] })) }); } catch (e) { /* bad plot spec */ } });
      } else if (m.kind === 'design') {
        nodes.push(h('div', { style: 'margin:0 0 8px' }, h('button', { class: 'btn sm pri', type: 'button', id: 'scr-use-' + k, onclick: () => scriptUseDesign(m.prescription) }, 'Use this design'), ' ', h('span', { class: 'hint' }, m.prescription.rows.length + ' rows offered by the script')));
      }
    });
    flush();
    box.replaceChildren(...nodes);
    box.scrollTop = box.scrollHeight;
  }
  function scriptUseDesign(p) {
    snapshot('Before a script’s design', true);
    if (p.rows.length === state.rows.length) {
      p.rows.forEach((r, i) => {
        const s0 = state.rows[i];
        s0.radius = typeof r.radius === 'number' ? r.radius : null; s0.thickness = r.thickness;
        if (typeof r.conic === 'number') s0.conic = r.conic;
        if (Array.isArray(r.asphere)) s0.asph = r.asphere.slice();
        if (r.semi_diameter !== undefined) s0.sd = r.semi_diameter;
        if (Array.isArray(r.decenter)) { s0.dx = r.decenter[0]; s0.dy = r.decenter[1]; }
      });
      changed(true); setDirty(true); histRecord(true); toast('Design updated from the script');
    } else {
      const keep = state.versions, st = stateFromImport({ prescription: p, wl: state.wl / 1000, wavelengths: state.wls.map((w) => w / 1000), source: sourceWire() });
      st.versions = keep; adopt(st, 'Design replaced by the script');
    }
  }
  function stopScript() {
    if (scr.worker) { scr.worker.terminate(); scr.worker = null; }
    if (scr.running) { scr.out.push({ kind: 'error', text: 'Stopped after ' + ((performance.now() - scr.t0) / 1000).toFixed(1) + ' s.' }); scr.running = false; }
    $('#scrStatus').textContent = ''; renderScript();
  }
  function runScript() {
    if (scr.running) return;
    const code = scrCode(), d = traceReq('x', {}); delete d.cmd;
    const glue = [
      'self.onmessage = function (e) {',
      '  var d = e.data, out = function (m) { self.postMessage(m); }, cp = function (x) { return JSON.parse(JSON.stringify(x)); };',
      '  var pt = { design: d.design,',
      '    call: function (r) { var o = self.PTEngineJS.call(cp(r)); if (o && typeof o.error === "string") throw new Error(o.error); return o; },',
      '    req: function (cmd, extra) { var b = cp(d.design); b.cmd = cmd; if (extra) for (var k in extra) b[k] = extra[k]; return b; },',
      '    setDesign: function (p) { out({ kind: "design", prescription: cp(p) }); },',
      '    progress: function (f) { out({ kind: "progress", value: +f }); },',
      '    gpu: self.PTGpu ? { traceBatch: self.PTGpu.traceBatch, info: self.PTGpu.info, probe: self.PTGpu.probe, available: self.PTGpu.available } : null };',
      '  var fmt = function (x) { return typeof x === "string" ? x : typeof x === "number" ? String(x) : JSON.stringify(x, null, 1); };',
      '  var print = function () { out({ kind: "print", text: Array.prototype.map.call(arguments, fmt).join(" ") }); };',
      '  var table = function (rows, cols) { out({ kind: "table", rows: cp(rows), cols: cols || null }); };',
      '  var plot = function (spec) { out({ kind: "plot", spec: cp(spec) }); };',
      '  var t0 = performance.now();',
      '  var fail = function (x) { out({ kind: "error", text: String(x && x.message ? x.message : x) + (x && x.stack ? "\\n" + String(x.stack).split("\\n").filter(function (l) { return /anonymous/.test(l); }).slice(0, 3).join("\\n") : "") }); };',
      '  // an async function, so that a script can await (pt.gpu); a script without await runs as before',
      '  var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;',
      '  try { new AsyncFunction("pt", "print", "table", "plot", "\\"use strict\\";\\n" + d.code)(pt, print, table, plot).then(function () { out({ kind: "done", ms: performance.now() - t0 }); }, fail); }',
      '  catch (x) { fail(x); }',
      '};'].join('\n');
    let w;
    try { w = new Worker(URL.createObjectURL(new Blob([workerSource() + gpuWorkerSource() + '\n' + glue], { type: 'text/javascript' }))); } catch (e) { toast('Scripts need Web Workers: ' + e.message); return; }
    scr.worker = w; scr.running = true; scr.t0 = performance.now(); scr.progress = 0;
    scr.out.push({ kind: 'print', text: '▶ ' + new Date().toLocaleTimeString() });
    $('#scrStatus').textContent = 'running…'; renderScript();
    w.onmessage = (e) => {
      const m = e.data;
      if (m.kind === 'progress') { $('#scrStatus').textContent = 'running… ' + Math.round(100 * Math.max(0, Math.min(1, m.value))) + ' %'; return; }
      scr.out.push(m);
      if (m.kind === 'done' || m.kind === 'error') { scr.running = false; w.terminate(); scr.worker = null; $('#scrStatus').textContent = m.kind === 'done' ? 'finished in ' + (m.ms / 1000).toFixed(2) + ' s' : 'error'; renderScript(); return; }
      drawScriptOut();
    };
    w.onerror = (e) => { e.preventDefault(); scr.out.push({ kind: 'error', text: e.message || 'script error' }); scr.running = false; scr.worker = null; $('#scrStatus').textContent = 'error'; renderScript(); };
    w.postMessage({ code, design: d });
  }
  refreshers.script = renderScript;

  function buildVerify() {
    return h('section', { class: 'tab split', id: 'tab-verify' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'On-device check against the Rust engine', h('span', { class: 'status', id: 'verStatus' })),
        h('div', { class: 'body' }, h('div', { class: 'tiles', id: 'verTiles', style: 'margin-bottom:10px' }), h('div', { class: 'acts', style: 'margin-bottom:10px' }, h('button', { class: 'btn pri', type: 'button', onclick: runVerify }, 'Run the check on this device')), h('div', { class: 'checks', id: 'verList' })))),
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'What this build is'), h('div', { class: 'body prose', id: 'verProse' })),
        h('div', { class: 'panel' }, h('h2', null, 'Design as text'), h('div', { class: 'body' },
          h('textarea', { class: 'in', id: 'designText', 'aria-label': 'Design JSON' }),
          h('div', { class: 'acts', style: 'margin-top:8px' },
            h('button', { class: 'btn sm', type: 'button', onclick: () => { $('#designText').value = JSON.stringify(state); } }, 'Show current design'),
            h('button', { class: 'btn sm', type: 'button', onclick: () => { const t = JSON.stringify(state); $('#designText').value = t; if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast('Design copied'), () => toast('Copy was blocked. Select the text and copy it by hand.')); } }, 'Copy'),
            h('button', { class: 'btn sm', type: 'button', onclick: () => { try { const s = JSON.parse($('#designText').value); if (!s.rows || !s.materials || !s.coatings) throw new Error('missing rows, materials, or coatings'); state = normalize(s); save(); toast('Design loaded'); showTab('lens'); } catch (e) { toast('That text is not a Polartrace design: ' + e.message); } } }, 'Load from text'))))));
  }
  function relDiff(a, b, st, path) {
    if (typeof a === 'number' && typeof b === 'number') { let d = Math.abs(a - b) / (1 + Math.abs(a)); if (/\.(d|fast)_(orient|ellip)_deg$|\.linear_axis_deg$/.test(path)) d *= 1e-2; if (!(d <= st.max)) st.max = d; return; }
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { if (a !== b) st.bad = path; return; }
    for (const k of Object.keys(a)) { if (!(k in b)) { st.bad = path + '.' + k; continue; } relDiff(a[k], b[k], st, path + '.' + k); }
  }
  async function runVerify() {
    $('#verStatus').textContent = 'running…';
    if (!(self.PT_CASES && self.PT_CASES.length) && self.PT_CASES_URL) { // the website build loads the stored cases only when asked
      $('#verStatus').textContent = 'loading the stored cases…';
      try { self.PT_CASES = await (await fetch(self.PT_CASES_URL)).json(); } catch (e) { $('#verStatus').textContent = 'could not load the stored cases: ' + e.message; return; }
      $('#verStatus').textContent = 'running…';
    }
    setTimeout(() => {
      const t0 = performance.now(), cases = self.PT_CASES || []; let pass = 0, worst = 0;
      const items = cases.map((cse) => {
        const st = { max: 0, bad: null };
        relDiff(cse.expect, JSON.parse(JSON.stringify(engine.call(cse.req))), st, '');
        const tol = cse.tol || 1e-8, loose = tol > 1e-8, ok = !st.bad && st.max < tol; if (ok) pass++; if (!loose) worst = Math.max(worst, st.max);
        const pn = cse.req.prescription ? cse.req.prescription.name : '', extraLab = { report: 'Design report (the whole HTML document), ' + pn, coating_field: 'Coating standing-wave field and damage, ' + (cse.req.coating ? cse.req.coating.name : ''), nsc_trace: 'Non-sequential Monte Carlo, ' + pn, drawing: 'Element drawing, ' + pn, gaussian_beam: 'Gaussian beam, ' + pn, colour: 'CIE color of a ' + (cse.req.kind || 'reflectance') + ' spectrum', coating_colour: 'Coating color vs angle, ' + (cse.req.coating ? cse.req.coating.name || 'bare interface' : ''), eye_rows: 'Navarro schematic eye, accommodation ' + (cse.req.accommodation || 0) + ' D', eyebox: 'Eye-box analysis, ' + pn, parse_ies: 'IES LM-63 photometric file', parse_ldt: 'EULUMDAT photometric file', parse_rays: 'Ray file', pulse: 'Ultrafast pulse (GD, GDD, TOD, pulse front; compared at 1e-4), ' + pn, fit_deformation: 'Zernike fit of FEA nodal displacements', rii_catalog: 'Material database search “' + (cse.req.query || '') + '”', rii_page: 'Material database page ' + cse.req.page, material: 'Dispersion of ' + (cse.req.material && cse.req.material.RiiDb ? cse.req.material.RiiDb.page : 'a material'), design_start: 'Design assistant: ' + (cse.req.kind || '') + ' starting point' + (cse.req.optimize === false ? '' : ' (compared at 1e-4)'), design_review: 'Design assistant: review, ' + pn, stock_catalog: 'Generic stock-lens catalog', stock_match: 'Stock-lens matching (compared at 1e-4), ' + pn, tolerance_cost: 'Cost-aware tolerance allocation, ' + pn, stop_analysis: 'STOP analysis (deformations, rigid-body motion, temperature), ' + pn, sensor: 'Image sensor' + (cse.req.sensor && cse.req.sensor.polarizer ? ' (polarization camera)' : '') + ': sampling, noise, quantization', partial_coherence: 'Partially coherent imaging (' + ((cse.req.illumination || {}).kind || 'disk') + ' source, ' + ((cse.req.object || {}).kind || 'bars') + '), ' + pn, illum_design: 'Inverse illumination design, ' + (cse.req.kind || 'lens') + ', ' + ((cse.req.target && cse.req.target.profile) || 'uniform') + ' target' }[cse.req.cmd];
        const what = extraLab ? extraLab : cse.req.cmd === 'mueller_data' ? 'Measured Mueller data, ' + (cse.req.mode || 'parse') + (cse.req.mode === 'fit' ? ' (compared at 1e-4)' : '') : cse.req.cmd === 'pol_synth' ? 'Polarization synthesis, ' + cse.req.mode + (cse.req.prescription ? ' (' + cse.req.prescription.name + ')' : '') + ' (compared at 1e-4)' : cse.req.cmd === 'fans' ? 'Ray and OPD fans, ' + cse.req.prescription.name : cse.req.cmd === 'field_curves' ? 'Field curvature and distortion, ' + cse.req.prescription.name : cse.req.cmd === 'seidel' ? 'Seidel sums, ' + cse.req.prescription.name : cse.req.cmd === 'mtf' ? 'MTF and encircled energy, ' + cse.req.prescription.name : cse.req.cmd === 'tolerance' ? 'Tolerancing, ' + cse.req.prescription.name + (cse.req.compensators && cse.req.compensators.length ? ' with compensators (compared at 1e-4)' : '') : cse.req.cmd === 'import_zmx' ? 'Zemax import' : cse.req.cmd === 'coherence' ? 'Two-ray coherence, ' + cse.req.prescription.name : cse.req.cmd === 'depolarize' ? 'Depolarizing surfaces, one ray, ' + cse.req.prescription.name : cse.req.cmd === 'split' ? 'Polarization ray splitting, ' + cse.req.prescription.name : cse.req.cmd === 'birefringence' ? 'Ray doubling in crystals, ' + cse.req.prescription.name : cse.req.cmd === 'inspect' && cse.req.prescription.name.indexOf('plate') >= 0 ? 'Crystal ray record, ' + cse.req.prescription.name : cse.req.cmd === 'poincare' ? 'Poincaré trajectory of one ray, ' + cse.req.prescription.name : cse.req.cmd === 'mueller_decompose' ? 'Lu–Chipman decomposition of a Mueller matrix' : cse.req.cmd === 'pupil_decompose' ? 'Pupil decomposition, ' + cse.req.prescription.name : cse.req.cmd === 'jones_pupil' ? 'Jones pupil and OPD, ' + cse.req.prescription.name : cse.req.cmd === 'psf_matrix' ? 'ARM, Mueller PSF, and OTM, ' + cse.req.prescription.name : cse.req.cmd === 'pupil_fit' ? 'Zernike and Pauli–Zernike fit, ' + cse.req.prescription.name : cse.req.cmd === 'coating_scan' ? 'Coating ' + (cse.req.coating.name || 'bare interface') + ', ' + cse.req.scan : cse.req.cmd === 'coating_optimize' ? 'Coating designer, ' + cse.req.coating.name + ' (compared at 1e-4)' : cse.req.cmd === 'image_sim' ? 'Polarized image simulation, ' + cse.req.prescription.name + ', ' + (cse.req.scene ? cse.req.scene.pattern : 'bars') : cse.req.cmd === 'parse_agf' ? 'Glass catalog (.agf)' : cse.req.cmd === 'optimize' ? 'Optimizer, ' + cse.req.prescription.name + ' (compared at 1e-4)' : cse.req.cmd === 'spots' ? 'Spot diagrams, ' + cse.req.prescription.name + (cse.req.source && cse.req.source.aim === 'stop' ? ', aimed at the stop' : '') : cse.req.cmd === 'stop_info' ? 'Entrance pupil, ' + cse.req.prescription.name : cse.req.cmd === 'ghosts' ? 'Ghost paths, ' + cse.req.prescription.name + (cse.req.source ? ', ' + cse.req.source.kind + ' source' : '') : cse.req.cmd === 'trace' ? 'Rays from a ' + cse.req.source.kind + ' source' + (cse.req.source.aim === 'stop' ? ' aimed at the stop' : '') + ', ' + cse.req.prescription.name : (cse.req.cmd === 'inspect' ? (cse.req.polarization ? 'Polarized ray record, ' : 'Full ray record, ') : cse.req.cmd === 'first_order' ? 'First-order, ' : (cse.req.cmd || 'Request').replace(/_/g, ' ') + ', ') + pn;
        return h('div', { class: 'check' }, h('span', null, what), h('span', { class: ok ? 'ok' : 'no' }, st.bad ? 'mismatch' : st.max.toExponential(1)));
      });
      $('#verList').replaceChildren(...items);
      $('#verTiles').replaceChildren(tile('Engine in use', engine.name === 'wasm' ? 'Rust' : 'JS port', engine.name === 'wasm' ? 'WebAssembly build of pt-core' : 'line-for-line port of pt-core'), tile('Cases agreeing', pass + ' / ' + cases.length, 'below 1e-8 relative (optimizer 1e-4)'), tile('Worst deviation', worst.toExponential(1), 'relative, any number in any record'));
      $('#verStatus').textContent = 'finished in ' + (performance.now() - t0).toFixed(0) + ' ms';
    }, 20);
  }
  function renderVerify() {
    $('#verProse').replaceChildren(
      h('p', null, engine.name === 'wasm' ? 'This page is running the Rust engine compiled to WebAssembly.' : 'This page is running a JavaScript port of the Rust engine so that it works in a tablet browser with nothing to install. The Rust engine remains the reference: the check on the left replays stored requests and compares every number in the answers with what the Rust build produced.'),
      h('h3', null, 'What the stored cases cover'),
      h('ul', null, h('li', null, 'Full per-surface ray records (position, k̂, bases, Jones, PRT, Mueller, cumulative products) for twelve systems, including mirrors, an asphere, tilted and decentered surfaces, a fold mirror, a total-internal-reflection prism, a folded pancake path, a cylindrical lens, a globally placed freeform mirror, and a lens with a tessellated (mesh) face, with and without a chosen input polarization.'), h('li', null, 'Traces from point sources and from explicit ray lists with per-ray wavelength and polarization; rays aimed at the aperture stop of a Cooke triplet over several fields; spot diagrams; entrance pupils.'), h('li', null, 'First-order focal data.'), h('li', null, 'Ghost-path searches (ray splitting at every interface) for four systems.'), h('li', null, 'Reflectance and transmittance of isotropic, absorbing, and birefringent stacks against wavelength and angle.')),
      h('h3', null, 'What validates the Rust engine itself'),
      h('p', null, 'The separate physics validation report: about 180 comparisons against Born and Wolf, Macleod, Mansuripur (1990), Welford, Goodman, Lu and Chipman, an independent Berreman 4×4 code, and closed-form results, covering thin films, crystals, polarization aberrations, depolarization, ray splitting, and the lens-design analyses.'),
      h('h3', null, 'Not in this app yet'),
      h('ul', null, h('li', null, 'Importing STEP or IGES geometry (an STL mesh can be read as a lens surface; STEP, 3MF, and OBJ are export only).'), h('li', null, 'Zemax files: sequential surfaces only. Merit functions and multi-configuration data are not read; coatings come in and out through a Zemax coating file.'), h('li', null, 'Stray light from the mechanics: the housing is drawn and exported but not traced (ghosts, ray splitting, and surface scatter are).')));
    if (!$('#verList').children.length) runVerify();
  }
  refreshers.verify = renderVerify;

