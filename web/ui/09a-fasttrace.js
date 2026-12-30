  // ═════════ FAST TRACE TAB ═════════
  // trace_batch in plaid mode: rays by the million or the billion, summed as they are traced (the geometry, and on
  // request the polarization). On the
  // graphics card (web/gpu.js, WebGPU) the rays are made, aimed, traced, and counted there; only sums come back.
  const ft = { target: 1e6, on: null, field: 'all', map: 256, make: 'auto', scale: 'log', pol: false, res: null, err: null, running: false, worker: null, done: 0, total: 0, t0: 0, stale: false, used: null };
  const FT_COUNTS = [[1e5, '100 thousand'], [1e6, '1 million'], [1e7, '10 million'], [1e8, '100 million'], [1e9, '1 billion'], [1e10, '10 billion']];
  // the JavaScript engine lists every ray in memory: a few million at most
  const FT_CPU_MOST = 2e6;
  const ftCount = (x) => (x >= 1e9 ? num(x / 1e9, 2) + ' billion' : x >= 1e6 ? num(x / 1e6, x >= 1e8 ? 0 : 2) + ' million' : x >= 1e4 ? num(x / 1e3, 0) + ' thousand' : String(Math.round(x)));
    // a count as a figure and its word, for a tile: [“99.5”, “thousand”]
  const ftParts = (x) => (x >= 1e9 ? [num(x / 1e9, 2), 'billion'] : x >= 1e6 ? [num(x / 1e6, x >= 1e8 ? 0 : 2), 'million'] : x >= 1e3 ? [num(x / 1e3, x >= 1e5 ? 0 : 1), 'thousand'] : [String(Math.round(x)), '']);
  const ftExact = (x) => String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  const ftHasGpu = () => !ft.noGpu && typeof navigator !== 'undefined' && !!navigator.gpu && !!document.getElementById('pt-gpu');
  const FT_HOW = [
    ['Mode: plaid.', 'Every ray carries its position, direction and optical path, and only sums are kept, never a record of a ray. Spots and Polarization use the full tracer, which keeps each ray’s whole path and is far slower.'],
    ['Polarization, when traced:', 'every ray also carries a 3 × 3 complex polarization matrix through every coating (characteristic matrices). At the image it becomes three numbers, transmission, diattenuation and retardance, which are summed; the map then shows the light that arrives, not the rays.'],
    ['Precision:', 'f32 (about 7 digits) on the graphics card, f64 (about 16) on the processor. The native engine also runs df64 (14 digits) and qf128 (29) on the card. They need every operation rounded as written, which a browser’s WebGPU cannot promise.'],
    ['Surfaces:', 'planes and conics in closed form; aspheres and freeforms by Newton iteration; meshes by Möller–Trumbore over a bounding-volume hierarchy.'],
    ['Aiming at the stop:', 'on the card, a polynomial map fitted to a few hundred aimed rays, then corrected for each ray by tracing it to the stop and back-solving the miss.'],
    ['Sums:', 'on the card, blocks of 256 rays about a point inside the spot, in two-float (48-bit) arithmetic.'],
    ['Speed:', 'rays started per second, the ones an aperture stops included. The speed test leaves out aiming and the map; a Trace does what the settings above say.']];
  /** What a run did, in one line: mode, precision, polarization, beam. */
  const ftMode = (gpu, aimed, pol) => 'Plaid mode, ' + (gpu ? 'f32 on the graphics card' : 'f64 on the processor') + (pol ? ', with polarization' : ', no polarization') + ', rays ' + (aimed ? 'aimed at the stop' : 'not aimed at the stop') + '.';
  function buildFast() {
    const cv = h('canvas', { id: 'ftMap', 'aria-label': 'Map of where the rays land on the image surface' });
    ft.cv = cv;
    return h('section', { class: 'tab split', id: 'tab-fast' },
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1.3' }, h('h2', null, 'Where the rays land', h('span', { class: 'status', id: 'ftStatus' })), h('div', { class: 'view', style: 'min-height:260px' }, cv)),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Spots'), h('div', { class: 'body', id: 'ftSpots' }))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'ftTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Trace'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'ftForm' }),
          h('div', { id: 'ftBar', style: 'height:6px;border-radius:3px;background:var(--sunk);margin-top:10px;overflow:hidden' }, h('div', { id: 'ftBarFill', style: 'height:100%;width:0;background:var(--accent);transition:width .15s' })),
          h('p', { class: 'hint', style: 'margin-top:8px' }, 'Traces the design’s rays by the million or the billion and keeps only totals: how many rays reach the image, where each field’s spot sits and how wide it is, and a map of where the rays land. With polarization it also gives how much light gets through the coatings, and what they do to it. No list of rays: for that, use the Spots and Polarization tabs. On a graphics card the rays are made, aimed at the stop, traced, and counted on the card itself, in single precision (positions good to about a hundredth of a micrometer on a typical lens).'),
          h('details', { style: 'margin-top:8px' }, h('summary', { class: 'hint', style: 'cursor:pointer' }, 'How it traces, exactly'),
            h('ul', { class: 'hint', style: 'margin:6px 0 0;padding-left:18px' }, FT_HOW.map(([b, t]) => h('li', { style: 'margin-top:4px' }, h('b', null, b + ' '), t)))))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Details'), h('div', { class: 'body', id: 'ftDetails' }))));
  }
  /** The request: the design's source as a pupil grid dense enough for about `target` rays. */
  function ftRequest(target = ft.target, pol = ft.pol) {
    const fi = ft.field === 'all' ? null : +ft.field, gpu = ftOn() === 'gpu';
    const fields = fi === null ? fieldList().length : 1, groups = Math.max(1, fields * state.wls.length);
    if (state.src.kind === 'list') throw new Error('The source is a list of rays: a fast trace needs a beam or a point source (Rays tab), so it can fill the pupil with as many rays as asked.');
    // a grid of n × n over the pupil's circle keeps π/4 of its points
    const n = Math.max(3, Math.ceil(Math.sqrt((target / groups) * 4 / Math.PI)));
    const req = traceReq('trace_batch', { n, field: fi === null ? undefined : fi });
    if (pol) req.polarization = true; else delete req.polarization;
    req.source.pattern = 'grid';
    Object.assign(req, { mode: 'plaid', backend: gpu ? 'gpu' : 'cpu', precision: gpu ? 'f32' : 'f64' });
    if (ft.map) req.image = { nx: ft.map, ny: ft.map };
    if (gpu && ft.make === 'host') req.generate = 'host';
    return req;
  }
  const ftOn = () => (ft.on === null ? (ftHasGpu() ? 'gpu' : 'cpu') : ft.on);
  /** The run is over. The worker stays for the next one, its card open and its kernels compiled, unless `drop`. */
  function ftStop(msg, drop) {
    if (drop && ft.worker) { ft.worker.terminate(); ft.worker = null; }
    ft.running = false;
    if (msg) { ft.err = msg; }
    renderFast();
  }
  function runFast() {
    if (ft.running) return;
    let req;
    ft.err = null; ft.test = null;
    try { req = ftRequest(); } catch (e) { ft.err = e.message; ft.res = null; renderFast(); return; }
    ft.stale = false;
    ft.used = { on: req.backend, field: ft.field, aimed: req.source.aim === 'stop', pol: !!req.polarization };
    ftSend(req, runFast, (res) => { ft.res = res; ftStop(null); });
    renderFast();
  }
  // ── the speed test: small traces first, each one sized from the time the one before took, until one takes about a
  // second; that size then repeats while time is left. So it lasts as long on a phone as on a workstation.
  const FT_TEST = { first: 1e4, goal: 1.2, budget: 6, repeats: 3 };
  /** Rays for the next trace of the test after `steps` ([{want, s}], the last one just done), with `left` seconds to go; 0: it is done. */
  function ftNext(steps, left, most) {
    const { want, s } = steps[steps.length - 1];
    if (want < most && s < 0.6 * FT_TEST.goal) {
      const to = Math.min(most, want * Math.min(16, FT_TEST.goal / Math.max(s, 1e-4)));
      if (s * to / want <= left) return to;
    }
    return steps.filter((x) => x.want === want).length < FT_TEST.repeats && s <= left ? want : 0;
  }
  function runFastTest() {
    if (ft.running) return;
    const gpu = ftOn() === 'gpu', most = gpu ? 1e10 : FT_CPU_MOST;
    const test = { gpu, steps: [], lens: state.name || 'Untitled', rate: 0, done: false };
    ft.err = null; ft.res = null; ft.stale = false; ft.test = test;
    let t0 = 0;
    const step = (want, warm) => {
      let req;
      try { req = ftRequest(want, false); } catch (e) { ft.test = null; ftStop(e.message); return; }
      // the beam as it fills the first surface, and no map: how the website's figure is measured
      delete req.image; delete req.generate;
      req.source.aim = 'first';
      ftSend(req, () => { ft.test = null; runFastTest(); }, (res) => {
        // the first trace opens the card and compiles: it is not counted
        if (warm) { t0 = performance.now(); step(want, false); return; }
        test.steps.push({ want, n: res.n, s: res.trace_ms / 1e3, ok: res.counts.ok });
        test.device = res.device;
        const last = test.steps.filter((x) => x.want === want), v = last.map((x) => x.n / x.s).sort((a, b) => a - b);
        // (the median, of two the slower)
        test.rate = v[(v.length - 1) >> 1]; test.n = res.n; test.s = res.n / test.rate; test.through = res.counts.ok / Math.max(res.n, 1);
        const next = ftNext(test.steps, FT_TEST.budget - (performance.now() - t0) / 1e3, most);
        if (next) { step(next, false); return; }
        test.done = true;
        ftStop(null);
      });
      renderFast();
    };
    step(FT_TEST.first, true);
  }
  /** Have the worker (started if there is none) trace `req`, then hand the answer to `done`; `again` runs it all anew when there turns out to be no card. */
  function ftSend(req, again, done) {
    const gpu = req.backend === 'gpu';
    ft.running = true; ft.done = 0; ft.total = 0; ft.t0 = performance.now();
    const src = () => workerSource() + (gpu ? gpuWorkerSource() : '') + `
self.onmessage = async (e) => {
  const { req, gpu } = e.data;
  try {
    let res, last = 0;
    if (gpu) res = await self.PTGpu.traceBatch(req, { progress: (d, t) => { const now = Date.now(); if (now - last > 80) { last = now; self.postMessage({ progress: [d, t] }); } } });
    else res = self.PTEngineJS.call(req);
    self.postMessage(res.error ? { error: res.error } : { done: res });
  } catch (x) { self.postMessage({ error: x.message }); }
};`;
    if (ft.worker && ft.workerGpu !== gpu) { ft.worker.terminate(); ft.worker = null; }
    if (!ft.worker) {
      const url = URL.createObjectURL(new Blob([src()], { type: 'text/javascript' }));
      try { ft.worker = new Worker(url); } catch (e) { ftStop('This browser cannot start a background worker here: ' + e.message, true); return; }
      ft.workerGpu = gpu;
    }
    const w = ft.worker;
    w.onmessage = (e) => {
      const m = e.data;
      if (m.progress) { ft.done = m.progress[0]; ft.total = m.progress[1]; ftProgress(); return; }
      if (m.error && gpu && /WebGPU is/.test(m.error)) {
        // the browser has WebGPU but hands this page no graphics card: the processor takes the trace
        ft.noGpu = m.error; ft.on = null;
        if (ft.target > FT_CPU_MOST) ft.target = 1e6;
        ftStop(null, true); again(); return;
      }
      if (m.error) { ft.res = null; ft.test = null; ftStop(m.error, true); return; }
      const res = m.done; res.wall_ms = performance.now() - ft.t0;
      // the trace alone (rays made and aimed, traced, added up): without the worker's start, the card's opening and the compiling
      const T = res.gpu_timing || {}, all = res.phases.total.ms - (T.open || 0) - (T.compile || 0);
      res.trace_ms = all > 0 ? Math.min(all, res.wall_ms) : res.wall_ms;
      done(res);
    };
    w.onerror = (e) => { ft.test = null; ftStop('The trace stopped: ' + (e.message || 'worker error'), true); };
    w.postMessage({ req, gpu });
  }
  function ftProgress() {
    if (ft.test) {
      const k = ft.test.steps.length;
      $('#ftBarFill').style.width = Math.min(95, 12 * (k + 1)) + '%';
      $('#ftStatus').textContent = k ? 'speed test, trace ' + (k + 1) + '…' : 'speed test: getting ready…';
      return;
    }
    const f = ft.total ? ft.done / ft.total : 0, s = (performance.now() - ft.t0) / 1e3;
    $('#ftBarFill').style.width = (100 * f).toFixed(1) + '%';
    $('#ftStatus').textContent = ft.total ? ftCount(ft.done) + ' of ' + ftCount(ft.total) + ' rays, ' + num(s, 1) + ' s' : 'starting…';
  }
  const FT_FATES = [['ok', 'Reached the image'], ['vignetted', 'Stopped by an aperture'], ['missed', 'Missed a surface'], ['absorbed', 'Absorbed'], ['evanescent', 'Totally reflected inside']];
  function renderFast() {
    const gpuOk = ftHasGpu(), on = ftOn(), fl = fieldList();
    if (on === 'cpu' && ft.target > FT_CPU_MOST) ft.target = 1e6;
    if (ft.field !== 'all' && +ft.field >= fl.length) ft.field = 'all';
    const counts = FT_COUNTS.filter(([v]) => on === 'gpu' || v <= FT_CPU_MOST);
    const change = (f) => (v) => { f(v); ft.stale = !!ft.res; renderFast(); };
    $('#ftForm').replaceChildren(...[
      select('Rays', String(ft.target), counts.map(([v, t]) => [String(v), t]), change((v) => { ft.target = +v; }), 'ft-rays'),
      select('Trace on', on, [['gpu', gpuOk ? 'Graphics card (WebGPU)' : 'Graphics card (not available in this browser)'], ['cpu', 'This browser’s processor (up to 2 million rays)']], change((v) => { ft.on = v === 'gpu' && !gpuOk ? 'cpu' : v; if (v === 'gpu' && !gpuOk) toast('This browser offers no WebGPU: use a recent Chrome, Edge, or Safari.'); }), 'ft-on'),
      fl.length > 1 ? select('Fields', ft.field, [['all', 'All ' + fl.length + ' fields']].concat(fl.map((f, i) => [String(i), fieldLabel(i)])), change((v) => { ft.field = v; }), 'ft-field') : null,
      select('Polarization', ft.pol ? '1' : '0', [['0', 'Not traced (fastest)'], ['1', 'Traced, through every coating']], change((v) => { ft.pol = v === '1'; }), 'ft-pol'),
      select('Map of the image', String(ft.map), [['0', 'None (fastest)'], ['128', '128 × 128 cells'], ['256', '256 × 256 cells'], ['512', '512 × 512 cells'], ['1024', '1024 × 1024 cells']], change((v) => { ft.map = +v; }), 'ft-map'),
      on === 'gpu' ? select('Rays made by', ft.make, [['auto', 'The graphics card (fastest)'], ['host', 'This browser, then sent to the card']], change((v) => { ft.make = v; }), 'ft-make') : null,
      ft.map ? select('Map brightness', ft.scale, [['log', 'Logarithmic (shows faint light)'], ['lin', 'Linear']], (v) => { ft.scale = v; drawFast(); }, 'ft-scale') : null,
      h('label', { class: 'f' }, ft.running ? 'Running' : 'Run', ft.running ? h('button', { class: 'btn', type: 'button', id: 'ft-stop', onclick: () => { ft.res = null; ft.test = null; ftStop('Stopped.', true); } }, 'Stop')
        : h('button', { class: 'btn primary', type: 'button', id: 'ft-run', onclick: runFast }, 'Trace')),
      ft.running ? null : h('label', { class: 'f' }, 'How fast is this device?', h('button', { class: 'btn', type: 'button', id: 'ft-test', title: 'Traces more and more rays until one trace takes about a second: a few seconds in all, on any device', onclick: runFastTest }, 'Speed test'))].filter(Boolean));
    $('#ftBar').style.visibility = ft.running ? 'visible' : 'hidden';
    if (ft.running) ftProgress();
    const r = ft.res, tiles = $('#ftTiles'), spots = $('#ftSpots'), det = $('#ftDetails');
    if (ft.test) { renderFastTest(tiles, spots, det); drawFast(); return; }
    if (!r) {
      tiles.replaceChildren();
      $('#ftStatus').textContent = ft.running ? 'starting…' : '';
      spots.replaceChildren(h('p', { class: 'hint' }, ft.running ? 'Tracing…' : ft.err || 'Choose how many rays, then press Trace.'));
      det.replaceChildren(h('p', { class: 'hint' }, state.src.kind === 'list' ? 'A fast trace needs a beam or a point source (Rays tab).' : aimingAtStop() ? 'The rays will be aimed at the aperture stop, as the Rays tab says.' : 'The rays will fill the beam on the first surface, as the Rays tab says.'));
      drawFast();
      return;
    }
    const s = r.wall_ms / 1e3, through = r.n ? r.counts.ok / r.n : 0;
    if (!ft.running) $('#ftStatus').textContent = ft.err || (ft.stale ? 'settings changed: press Trace to update' : ftCount(r.n) + ' rays in ' + num(s, s < 10 ? 2 : 1) + ' s');
    const pn = ftParts(r.n), pr = ftParts(r.n / Math.max(r.trace_ms / 1e3, 1e-9)), setup = r.wall_ms - r.trace_ms;
    tiles.replaceChildren(tile('Rays traced', pn[0], (pn[1] + ' rays').trim()), tile('Time', num(s, s < 10 ? 2 : 1), 's, start to finish'), tile('Speed', pr[0], (pr[1] + ' rays a second, tracing').trim()),
      tile('Reached the image', num(100 * through, through > 0.9995 && through < 1 ? 3 : 1) + ' %', ftCount(r.counts.ok) + ' rays'),
      ...(r.polarization && r.polarization.rays ? [tile('Transmission', num(100 * r.polarization.transmission_mean, 2) + ' %', 'of those rays’ light, unpolarized'), tile('Diattenuation', num(100 * r.polarization.diattenuation_mean, 3) + ' %', 'mean'), tile('Retardance', num(r.polarization.retardance_rms_deg, 3) + '°', 'RMS')] : []));
    const pol = !!r.polarization;
    const mm5 = (v) => num(Math.abs(v) < 5e-6 ? 0 : v, 5);
    const wlNm = (w) => num(w * 1000, 1), usedAll = ft.used && ft.used.field === 'all';
    spots.replaceChildren(r.spots.length ? h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Field', 'Wavelength (nm)', 'Rays', 'Center x (mm)', 'Center y (mm)', 'RMS radius (µm)'].concat(pol ? ['Transmission (%)', 'Diattenuation (%)', 'Retardance RMS (°)'] : []).map((c) => h('th', null, c)))),
      h('tbody', null, r.spots.map((p) => h('tr', null, [fieldLabel(usedAll ? p.field_index : +ft.used.field), wlNm(p.wl), ftExact(p.rays), mm5(p.centroid[0]), mm5(p.centroid[1]), num(p.rms * 1000, 3)].concat(pol ? [num(100 * p.transmission_mean, 3), num(100 * p.diattenuation_mean, 4), num(p.retardance_rms_deg, 4)] : []).map((x) => h('td', null, x)))))))
      : h('p', { class: 'hint' }, 'No ray reached the image surface.'));
    const ph = r.phases || {}, names = { generate: 'making the rays', aim: 'fitting the aim', pack: 'packing', upload: 'sending to the card', kernel: 'tracing on the card', download: 'reading the sums back', reduce: 'adding up', trace: 'tracing and adding up' };
    const parts = Object.keys(names).filter((k) => ph[k] && ph[k].ms >= 0.5 && !(k === 'generate' && ph.aim && ph.aim.ms >= 0.9 * ph.generate.ms)).map((k) => names[k] + ' ' + num(ph[k].ms, 0) + ' ms');
    const dv = r.device, card = dv ? [dv.vendor, dv.architecture, dv.description].filter(Boolean).join(' ') || 'WebGPU adapter' : null;
    det.replaceChildren(...[
      h('div', { class: 'rtable' }, h('table', null, h('tbody', null, FT_FATES.filter(([k]) => r.counts[k] || k === 'ok').map(([k, label]) => h('tr', null, h('td', null, label), h('td', null, ftExact(r.counts[k])), h('td', null, num(100 * r.counts[k] / Math.max(r.n, 1), 3) + ' %')))))),
      h('p', { style: 'margin:8px 0 0;font-size:13px' }, h('b', null, ftMode(r.backend === 'gpu', ft.used.aimed, ft.used.pol))),
      h('p', { class: 'hint', style: 'margin-top:8px' }, r.backend === 'gpu'
        ? 'Traced on the graphics card' + (card ? ' (' + card + (dv.fallback ? ', a software fallback: slow' : '') + ')' : '') + ' in single precision, ' + r.stream.chunks + (r.stream.chunks === 1 ? ' launch' : ' launches') + '. '
          + (r.generated === 'device' ? 'The rays were made on the card' + (r.aim ? ' and aimed at the stop there (' + r.aim.steps + ' steps each)' : '') + ': none was listed in memory.' : 'The rays were made in the browser and sent to the card.')
        : 'Traced on this browser’s processor in double precision.' + (ft.noGpu ? ' The graphics card was not used: ' + ft.noGpu : '')),
      parts.length ? h('p', { class: 'hint' }, 'Where the time went: ' + parts.join(', ') + '.') : null,
      setup >= 20 && setup > 0.02 * r.wall_ms ? h('p', { class: 'hint' }, 'Getting ready took another ' + num(setup, 0) + ' ms' + (r.backend === 'gpu' ? ' (starting up, opening the card, compiling for it)' : ' (starting up)') + ': in the time above, not in the speed. The next trace skips most of it.') : null,
      r.image ? h('p', { class: 'hint' }, 'Map: ' + r.image.nx + ' × ' + r.image.ny + ' cells of ' + num(r.image.cell_mm[0] * 1000, 3) + ' µm; the fullest cell holds ' + ftCount(r.image.max) + ' rays' + (r.image.outside ? ', ' + ftCount(r.image.outside) + ' rays landed outside the map' : '') + '.' + (r.image.transmitted ? ' Its brightness is the light that arrives: each ray counts as much as the coatings and glasses let through.' : '')) : null,
      r.complete === false ? h('p', { class: 'hint' }, 'Stopped early: ' + ftCount(r.n) + ' of ' + ftCount(r.n_requested) + ' rays.') : null].filter(Boolean));
    drawFast();
  }
  const ftCard = (dv) => (dv ? [dv.vendor, dv.architecture, dv.description].filter(Boolean).join(' ') || 'WebGPU adapter' : '');
  function renderFastTest(tiles, spots, det) {
    const t = ft.test, k = t.steps.length, rate = ftParts(t.rate), big = 1e9 / t.rate, secs = (s) => num(s, s < 1 ? 3 : s < 10 ? 2 : s < 100 ? 1 : 0);
    if (t.done) { tiles.dataset.rays = t.n; tiles.dataset.seconds = t.s; } // (for tools/bench_page.html)
    if (!ft.running) $('#ftStatus').textContent = 'speed test done: ' + ftCount(t.rate) + ' rays a second';
    tiles.replaceChildren(...(k ? [tile(t.done ? 'Speed' : 'Speed so far', rate[0], (rate[1] + ' rays a second').trim()), tile('Largest trace', ftParts(t.n)[0], (ftParts(t.n)[1] + ' rays').trim()), tile('It took', secs(t.s), 's'),
      tile('A billion rays', big < 120 ? secs(big) : num(big / 60, 0), big < 120 ? 's at this speed' : 'minutes at this speed')] : []));
    spots.replaceChildren(h('p', { class: 'hint' }, 'The speed test keeps no spots. Press Trace for them.'));
    det.replaceChildren(...[
      k ? h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Rays', 'Seconds', 'Rays a second'].map((c) => h('th', null, c)))),
        h('tbody', null, t.steps.map((x) => h('tr', null, [ftCount(x.n), num(x.s, 3), ftCount(x.n / x.s)].map((v) => h('td', null, v))))))) : null,
      h('p', { style: 'margin:8px 0 0;font-size:13px' }, h('b', null, ftMode(t.gpu, false, false))),
      h('p', { class: 'hint', style: 'margin-top:8px' }, (t.gpu ? 'On the graphics card' + (t.device ? ' (' + ftCard(t.device) + (t.device.fallback ? ', a software fallback: slow' : '') + ')' : '') + ', in single precision.' : 'On this browser’s processor, in double precision.' + (ft.noGpu ? ' The graphics card was not used: ' + ft.noGpu : ''))
        + ' Each trace is sized from the time the one before took; the speed is the median at the largest size.'),
      k ? h('p', { class: 'hint' }, t.lens + ', the beam filling its first surface, no map; geometry only. ' + num(100 * t.through, 0) + ' % of the rays reach the image. Another lens, or rays aimed at the stop, gives another speed.') : null].filter(Boolean));
  }
  // dark to bright through violet and orange (reads on both themes)
  function ftRamp(t) {
    const stops = [[4, 3, 20], [60, 15, 110], [140, 40, 120], [215, 75, 80], [250, 150, 40], [252, 250, 190]], x = clamp(t, 0, 1) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
    return [0, 1, 2].map((k) => Math.round(stops[i][k] + (stops[i + 1][k] - stops[i][k]) * f));
  }
  function drawFast() {
    const cv = ft.cv;
    if (!cv || !cv.isConnected) return;
    const { g, w, h: hh } = fitCanvas(cv), im = ft.res && ft.res.image;
    g.fillStyle = css('--mute'); g.font = '12.5px ' + css('--body'); g.textAlign = 'center'; g.textBaseline = 'middle';
    if (ft.test && ft.test.rate) {
      // the speed in large, growing with every trace of the test
      const [v, word] = ftParts(ft.test.rate), z = Math.min(120, w / 5, hh / 3);
      g.fillStyle = css('--ink'); g.font = '600 ' + z + 'px ' + css('--body'); g.fillText(v, w / 2, hh / 2 - 0.45 * z);
      g.font = '600 ' + 0.3 * z + 'px ' + css('--body'); g.fillText((word + ' rays a second').trim(), w / 2, hh / 2 + 0.3 * z);
      g.fillStyle = css('--mute'); g.font = '12.5px ' + css('--body');
      g.fillText(ft.test.done ? 'on this device’s ' + (ft.test.gpu ? 'graphics card' : 'processor') : 'so far…', w / 2, hh / 2 + 0.65 * z);
      g.fillText('plaid mode, ' + (ft.test.gpu ? 'f32' : 'f64') + ', no polarization', w / 2, hh / 2 + 0.65 * z + 18);
      cv.setAttribute('role', 'img');
      cv.setAttribute('aria-label', 'Speed test: ' + ftCount(ft.test.rate) + ' rays a second');
      return;
    }
    if (!im) { g.fillText(ft.test ? 'Getting ready…' : ft.res ? 'No map was asked for (Map of the image: None).' : ft.running ? 'Tracing…' : 'The map of the image appears here.', w / 2, hh / 2); return; }
    const nx = im.nx, ny = im.ny, off = document.createElement('canvas');
    off.width = nx; off.height = ny;
    const og = off.getContext('2d'), px = og.createImageData(nx, ny), cells = im.transmitted || im.counts;
    // (rays, or with polarization their light, which may be a small part of a ray: at least a thousandth of the fullest cell shows)
    const top = cells.reduce((m, r) => r.reduce((a, b) => (b > a ? b : a), m), 0) || 1, unit = im.transmitted ? Math.min(1, top / 1e3) : 1, max = top / unit, lg = Math.log(1 + max);
    for (let iy = 0; iy < ny; iy++) {
      const row = cells[iy], o = 4 * (ny - 1 - iy) * nx;
      for (let ix = 0; ix < nx; ix++) {
        const c = row[ix] / unit, t = c ? (ft.scale === 'log' ? Math.log(1 + c) / lg : c / max) : 0, col = ftRamp(c ? 0.06 + 0.94 * t : 0);
        px.data[o + 4 * ix] = col[0]; px.data[o + 4 * ix + 1] = col[1]; px.data[o + 4 * ix + 2] = col[2]; px.data[o + 4 * ix + 3] = 255;
      }
    }
    og.putImageData(px, 0, 0);
    // the map keeps its shape: the same scale along x and y
    const wmm = im.x[1] - im.x[0], hmm = im.y[1] - im.y[0], padX = 16, padT = 10, padB = 30;
    const sc = Math.min((w - 2 * padX) / wmm, (hh - padT - padB) / hmm), dw = wmm * sc, dh = hmm * sc, x0 = (w - dw) / 2, y0 = padT + (hh - padT - padB - dh) / 2;
    g.imageSmoothingEnabled = false;
    g.drawImage(off, x0, y0, dw, dh);
    g.strokeStyle = css('--line'); g.lineWidth = 1; g.strokeRect(x0 + 0.5, y0 + 0.5, dw, dh);
    g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.textBaseline = 'top';
    g.textAlign = 'left'; g.fillText('x ' + num(im.x[0], 4) + ' mm', x0, y0 + dh + 5);
    g.textAlign = 'right'; g.fillText(num(im.x[1], 4) + ' mm', x0 + dw, y0 + dh + 5);
    g.textAlign = 'center'; g.fillText(num(wmm * (wmm < 1 ? 1000 : 1), 3) + (wmm < 1 ? ' µm' : ' mm') + ' wide, y from ' + num(im.y[0], 4) + ' to ' + num(im.y[1], 4) + ' mm', w / 2, y0 + dh + 17);
    cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', 'Map of where ' + ftCount(im.inside) + ' rays land on the image surface, ' + nx + ' by ' + ny + ' cells, ' + num(wmm, 4) + ' mm wide; the fullest cell holds ' + im.max + ' rays');
  }
  refreshers.fast = () => { renderFast(); };
