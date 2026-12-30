  // ═════════ TOLERANCE TAB ═════════
  // settings (saved with the design in state.tol) and the last results
  const TOL_DEFAULTS = { budget: 5, shim: null, radiusPct: 0.2, thick: 0.05, dec: 0.02, tilt: 0.02, eDec: 0, eTilt: 0, index: 0.0005, coatPct: 1, stress: 0, crit: 'rms_spot_um', mtfNu: 50, comp: 'focus', citer: 5, trials: 50, dist: 'uniform', seed: 1, n: 7, rows: [] };
  const tol = Object.assign(clone(TOL_DEFAULTS), { cost: null, costErr: null, data: null, running: false, err: null, of: null });
  /** The settings of the design in front of the user: read once per design (opened, undone, new). */
  function tolLoad() {
    if (tol.of === state) return;
    tol.of = state; Object.assign(tol, clone(TOL_DEFAULTS), clone(state.tol || {}));
  }
  function tolSave() {
    const s = {}; for (const k of Object.keys(TOL_DEFAULTS)) s[k] = clone(tol[k]);
    state.tol = s; save(); if (typeof markDirty === 'function') markDirty();
  }
  function buildTol() {
    return h('section', { class: 'tab split', id: 'tab-tol' },
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Sensitivities', h('span', { class: 'status', id: 'tolStatus' })), h('div', { class: 'body', id: 'tolTable' })),
        h('div', { class: 'panel' }, h('h2', null, 'Monte Carlo'), h('div', { class: 'chartbox', style: 'height:220px' }, h('canvas', { id: 'tolHist', 'aria-label': 'Histogram of Monte Carlo RMS spot radii' }))),
        h('div', { class: 'panel' }, h('h2', null, 'Cost-aware allocation'), h('div', { class: 'body', id: 'tolCost' }))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'tolTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Tolerances'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'tolForm' }),
          h('p', { class: 'hint', style: 'margin-top:8px' }, 'Criterion RMS spot radius: averaged over the fields, polychromatic, each field about its own centroid; the worst-field criteria take the field that is worst in each trial. With the focus compensator the image plane moves to the best common focus for every trial. Surface tolerances move one surface on its own (tilting one face of a lens makes a wedge); element tolerances move a whole lens, cemented parts together, tilting about its front vertex. The pupil rays (a grid over 99 % of the pupil) are fixed in object space from the nominal design. A trial that vignettes more than half of a field\'s rays is counted as lost. Polarization criteria use the same rays: RMS retardance (geometric rotation removed), mean diattenuation, mean leak into the crossed polarization (input: the Lens tab polarization, else x) and mean transmission; every run reports all of them. Coating thickness scales every layer of a surface’s coating; stress birefringence adds a uniform pattern to each glass element (at ±45° in the table, a random azimuth in the Monte Carlo).')))));
  }
  // per-surface tolerance kinds: engine kind, unit shown, shown value of an engine value
  const TOL_UNIT = (k) => (k === 'radius' || k === 'coating' ? '%' : /tilt/.test(k) ? '°' : k === 'index' ? '' : k === 'stress' ? 'nm/cm' : 'mm');
  function tolRowTable() {
    const set = (q, k, v) => { q[k] = v; tolSave(); renderTolForm(); };
    const body = tol.rows.map((q, i) => {
      const at = state.rows.findIndex((r) => r.uid === q.uid);
      return h('tr', null, h('td', null, select('', q.uid, (at < 0 ? [[q.uid, '(deleted surface)']] : []).concat(state.rows.slice(0, -1).map((r, j) => [r.uid, (j + 1) + ' ' + (r.name || '')])), (v) => set(q, 'uid', v), 'tol-pr-s' + i)),
        h('td', null, select('', q.kind, Object.entries(TOL_KIND), (v) => set(q, 'kind', v), 'tol-pr-k' + i)),
        h('td', { style: 'white-space:nowrap' }, '± ', (() => { const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', id: 'tol-pr-v' + i, style: 'width:76px;min-height:30px;padding:3px 6px', value: String(q.tol), 'aria-label': 'Tolerance' }); inp.addEventListener('change', () => { const v = Number(inp.value); if (inp.value.trim() === '' || !(v >= 0)) { toast('A tolerance is a number from 0'); inp.value = String(q.tol); return; } set(q, 'tol', v); }); return inp; })(), ' ' + TOL_UNIT(q.kind)),
        h('td', null, h('button', { class: 'btn sm danger', type: 'button', 'aria-label': 'Remove this tolerance', onclick: () => { tol.rows.splice(i, 1); tolSave(); renderTolForm(); } }, '×')));
    });
    return h('div', { style: 'grid-column:1/-1' }, h('div', { class: 'subh' }, 'Tolerances of single surfaces'),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'Replace the general tolerance above for one surface: 0 leaves it out, and a value works even where the general one is 0. An element is named by its first surface.'),
      body.length ? h('div', { class: 'rtable' }, h('table', { style: 'width:100%' }, h('thead', null, h('tr', null, ['Surface', 'Tolerance', '±', ''].map((x) => h('th', null, x)))), h('tbody', null, body))) : null,
      h('div', { class: 'acts', style: 'margin-top:6px' }, h('button', { class: 'btn sm', type: 'button', id: 'tol-pr-add', onclick: () => { tol.rows.push({ uid: state.rows[0].uid, kind: 'radius', tol: 0.1 }); tolSave(); renderTolForm(); } }, 'Add a surface tolerance')));
  }
  function renderTolForm() {
    tolLoad();
    const T = (k) => (v) => { tol[k] = Math.max(v || 0, 0); tolSave(); };
    $('#tolForm').replaceChildren(...[
      field('Radius ± (% of R)', tol.radiusPct, T('radiusPct'), { id: 'tol-r' }),
      field('Thickness ± (mm)', tol.thick, T('thick'), { id: 'tol-t' }),
      field('Surface decenter ± (mm)', tol.dec, T('dec'), { id: 'tol-d' }),
      field('Surface tilt ± (deg)', tol.tilt, T('tilt'), { id: 'tol-a' }),
      field('Element decenter ± (mm)', tol.eDec, T('eDec'), { id: 'tol-ed' }),
      field('Element tilt ± (deg)', tol.eTilt, T('eTilt'), { id: 'tol-ea' }),
      field('Index ±', tol.index, T('index'), { id: 'tol-n' }),
      field('Coating thickness ± (%)', tol.coatPct, T('coatPct'), { id: 'tol-c' }),
      field('Stress birefringence ± (nm/cm)', tol.stress, T('stress'), { id: 'tol-s' }),
      select('Criterion', tol.crit, TOL_CRIT.map(([k, l]) => [k, l]), (v) => { if (tol.budget === (TOL_BUDGET[tol.crit] || 5)) tol.budget = TOL_BUDGET[v] || 5; tol.crit = v; tolSave(); renderTolForm(); }, 'tol-crit'),
      tol.crit === 'mtf' ? field('Spatial frequency (cycles/mm)', tol.mtfNu, (v) => { if (!(v > 0)) { toast('Enter a frequency above 0'); renderTolForm(); return; } tol.mtfNu = v; tolSave(); }, { id: 'tol-nu' }) : null,
      select('Compensator', tol.comp, [['focus', 'Refocus (image plane)'], ['opt', 'Re-optimize the Optimize tab’s variables'], ['focusopt', 'Refocus + Optimize-tab variables'], ['none', 'None']], (v) => { tol.comp = v; tolSave(); renderTolForm(); }, 'tol-comp'),
      tol.comp === 'opt' || tol.comp === 'focusopt' ? field('Compensator iterations per trial', tol.citer || 5, (v) => { tol.citer = Math.max(1, Math.min(50, Math.round(v || 5))); tolSave(); }, { id: 'tol-citer' }) : null,
      select('Rays per field', String(tol.n), [['5', '5 × 5 grid'], ['7', '7 × 7'], ['9', '9 × 9'], ['13', '13 × 13']], (v) => { tol.n = +v; tolSave(); }, 'tol-rays'),
      field('Monte Carlo trials', tol.trials, (v) => { tol.trials = Math.max(0, Math.min(2000, Math.round(v || 0))); tolSave(); }, { id: 'tol-mc' }),
      select('Distribution', tol.dist, [['uniform', 'Uniform in ±tolerance'], ['normal', 'Normal, σ = tolerance/2']], (v) => { tol.dist = v; tolSave(); }, 'tol-dist'),
      field('Random seed', tol.seed, (v) => { tol.seed = Math.max(0, Math.round(v || 0)); tolSave(); }, { id: 'tol-seed' }),
      tol.comp === 'opt' || tol.comp === 'focusopt' ? field('Spacer kit step for thickness compensators (mm, blank = continuous)', tol.shim, (v) => { tol.shim = v > 0 ? v : null; tolSave(); }, { id: 'tol-shim', placeholder: 'continuous' }) : null,
      tolRowTable(),
      h('label', { class: 'f' }, 'Run', h('button', { class: 'btn pri', type: 'button', id: 'tol-run', onclick: runTol }, tol.running ? 'Running…' : 'Run analysis')),
      field((tol.crit === 'mtf' || tol.crit === 'transmission_mean' ? 'Allowed fall of the criterion' : 'Allowed rise of the criterion') + ' (budget)', tol.budget, (v) => { tol.budget = v > 0 ? v : 1; tolSave(); }, { id: 'tol-budget' }),
      h('label', { class: 'f' }, 'Cost-aware', h('button', { class: 'btn', type: 'button', id: 'tol-alloc', onclick: runTolCost }, tol.running ? 'Running…' : 'Allocate tolerances'))].filter(Boolean));
  }
  /** The tolerances, criterion, and trials as the engine takes them (also used by the report). */
  function tolWire() {
    tolLoad();
    const o = { tolerances: { radius_frac: tol.radiusPct / 100, thickness_mm: tol.thick, decenter_mm: tol.dec, tilt_deg: tol.tilt, element_decenter_mm: tol.eDec, element_tilt_deg: tol.eTilt, index: tol.index, coating_frac: tol.coatPct / 100, stress_nm_per_cm: tol.stress }, criterion: tol.crit, monte_carlo: { trials: tol.trials, distribution: tol.dist, seed: tol.seed } };
    if (tol.crit === 'mtf') o.mtf_nu = tol.mtfNu;
    const pr = tol.rows.map((q) => ({ row: state.rows.findIndex((r) => r.uid === q.uid), kind: q.kind, tol: TOL_UNIT(q.kind) === '%' ? q.tol / 100 : q.tol })).filter((q) => q.row >= 0);
    if (pr.length) o.per_row = pr;
    return o;
  }
  function tolRequest(cmd) {
    tolLoad();
    const r = traceReq(cmd, {}); r.n = tol.n; r.compensator = tol.comp === 'focus' || tol.comp === 'focusopt' ? 'focus' : 'none';
    if (tol.comp === 'opt' || tol.comp === 'focusopt') {
      const cv = optVariables().filter((v) => v.param !== 'layer_nm' && !Number.isInteger(v.config));
      if (!cv.length) { toast('Tick the compensators as variables in the Optimize tab first'); return null; }
      r.compensators = cv.map((v) => { const o = { row: v.row, param: v.param }; for (const k of ['term', 'min', 'max']) if (v[k] !== undefined) o[k] = v[k]; if (v.param === 'thickness' && tol.shim > 0) o.step = tol.shim; return o; });
      r.compensator_iter = tol.citer || 5; r.compensator_rays = Math.max(5, Math.min(tol.n, 9));
    }
    return Object.assign(r, tolWire());
  }
  function runTolCost() {
    if (tol.running) return;
    const r = tolRequest('tolerance_cost'); if (!r) return;
    r.budget = tol.budget > 0 ? tol.budget : 1;
    tol.running = true; tol.costErr = null; renderTolForm(); $('#tolStatus').textContent = 'allocating…';
    const t0 = performance.now();
    runAsync(r).then((d) => {
      tol.running = false;
      if (d.error) { tol.costErr = d.error; tol.cost = null; } else tol.cost = d;
      $('#tolStatus').textContent = tol.costErr ? '' : 'allocation in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
      renderTolForm(); drawTolCost();
    });
  }
  const tolWarn = (d, id) => ((d.warnings || []).length ? h('ul', { class: 'hint', id, style: 'margin:0 0 6px 18px' }, d.warnings.map((w) => h('li', null, w[0].toUpperCase() + w.slice(1) + '.'))) : '');
  function drawTolCost() {
    const box = $('#tolCost'); if (!box) return;
    const d = tol.cost;
    if (!d) { box.replaceChildren(h('p', { class: 'hint' }, tol.costErr || 'Give the allowed worsening of the criterion and press Allocate: tolerances are loosened where the design is insensitive and tightened where it is not, at the least total cost (cost ∝ 1/tolerance, 1 unit per perturbation at commercial tolerances: radius 0.5 %, thickness 0.1 mm, decenter 0.05 mm, tilt 0.05°, index 0.001), then checked by Monte Carlo.')); return; }
    const fmt = (k, t) => (k === 'radius' || k === 'coating' ? num(t * 100, 3) + ' %' : /tilt/.test(k) ? num(t, 4) + '°' : k === 'index' ? num(t, 5) : k === 'stress' ? num(t, 3) + ' nm/cm' : num(t, 4) + ' mm');
    box.replaceChildren(tolWarn(d, 'tol-cost-warn'), h('div', { class: 'tiles' }, tile('Cost', num(d.cost, 4), 'units (at your tolerances ' + num(d.cost_nominal, 4) + ')'), tile('RSS', num(d.rss, 4), 'budget ' + num(d.budget, 4)), tile('Yield', num(100 * d.yield, 3) + ' %', 'builds within nominal + budget'), tile('Monte Carlo 90 %', num(d.monte_carlo.p90, 4), 'nominal ' + num(d.nominal, 4))),
      h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Surface', 'Parameter', 'Sensitivity', 'Yours', 'Allocated', 'Cost'].map((x) => h('th', null, x)))),
        h('tbody', null, d.allocation.slice().sort((a, b) => (b.sensitivity || 0) * b.tolerance - (a.sensitivity || 0) * a.tolerance).map((a) => h('tr', null, h('td', null, String(a.row + 1)), h('td', { style: 'text-align:left' }, (TOL_KIND[a.kind] || a.kind) + (a.at_limit ? ' (' + a.at_limit + ')' : '')), h('td', null, num(a.sensitivity, 4)), h('td', null, fmt(a.kind, a.tolerance_nominal)), h('td', null, fmt(a.kind, a.tolerance)), h('td', null, num(a.cost, 3))))))));
  }
  function runTol() {
    if (tol.running) return;
    const r = tolRequest('tolerance'); if (!r) return;
    tol.running = true; tol.err = null; renderTolForm(); $('#tolStatus').textContent = 'running…';
    const t0 = performance.now();
    runAsync(r).then((d) => {
      tol.running = false;
      if (d.error) { tol.err = d.error; tol.data = null; } else tol.data = d;
      $('#tolStatus').textContent = tol.err ? '' : (d.perturbations.length * 2 + d.monte_carlo.trials) + ' systems in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
      renderTolForm(); drawTol();
    });
  }
  const TOL_KIND = { radius: 'Radius', thickness: 'Thickness', decenter_x: 'Decenter x', decenter_y: 'Decenter y', tilt_x: 'Tilt x', tilt_y: 'Tilt y', element_decenter_x: 'Element decenter x', element_decenter_y: 'Element decenter y', element_tilt_x: 'Element tilt x', element_tilt_y: 'Element tilt y', index: 'Index', coating: 'Coating thickness', stress: 'Stress birefringence' };
  // starting budget (allowed worsening) of each criterion, in its unit
  const TOL_BUDGET = { rms_spot_um: 5, rms_spot_worst_um: 5, wavefront_rms_worst_waves: 0.05, mtf: 0.1, retardance_rms_deg: 1, diattenuation_mean: 0.01, leak_mean: 0.001, transmission_mean: 0.01 };
  // criterion key, label, unit, digits
  const TOL_CRIT = [['rms_spot_um', 'RMS spot radius', 'µm', 3], ['rms_spot_worst_um', 'RMS spot radius, worst field', 'µm', 3], ['wavefront_rms_worst_waves', 'RMS wavefront, worst field', 'waves', 4], ['mtf', 'MTF at a frequency, worst field', '', 4], ['retardance_rms_deg', 'RMS retardance', '°', 4], ['diattenuation_mean', 'Mean diattenuation', '', 5], ['leak_mean', 'Mean cross-polarized leak', '', 6], ['transmission_mean', 'Mean transmission', '', 5]];
  function drawTol() {
    if (active !== 'tol') return;
    const d = tol.data;
    if (!d) { $('#tolTable').replaceChildren(h('p', { class: 'hint' }, tol.err || 'Set the tolerances and press Run analysis. A Cooke triplet with three fields takes a few seconds.')); $('#tolTiles').replaceChildren(); clearChart('tolHist', tol.err ? '' : 'The spread of the Monte Carlo trials appears here after a run.'); return; }
    const mc = d.monte_carlo, C = TOL_CRIT.find((c) => c[0] === d.criterion) || TOL_CRIT[0], U = C[2], dg = C[3], us = U ? ' ' + U : '', fall = d.criterion === 'transmission_mean' || d.criterion === 'mtf', lab = d.criterion === 'mtf' ? 'MTF at ' + +d.mtf_nu.toPrecision(6) + ' cycles/mm, worst field' : C[1], low = /^(RMS|MTF)/.test(lab) ? lab : lab.toLowerCase();
    const nm = d.nominal_metrics || {}, ms = mc.metrics || {}, p90 = (k) => (ms[k] && ms[k].p90 !== null && ms[k].p90 !== undefined ? ms[k].p90 : null);
    $('#tolTiles').replaceChildren(tile('Nominal', num(d.nominal, dg), low + us), tile('RSS estimate', num(d.estimated, dg), U + ' (' + (fall ? '−' : '+') + num(d.rss, dg) + ')'),
      tile('Monte Carlo ' + (fall ? '10 %' : '90 %'), mc.trials ? num(fall ? (ms[d.criterion] || {}).p10 : mc.p90, dg) : '—', mc.trials ? U + (U ? '; ' : '') + 'median ' + num(mc.p50, dg) : 'no trials'), tile('Lost trials', String(mc.lost), 'of ' + mc.trials + (mc.lost ? ' (vignetted)' : '')),
      ...TOL_CRIT.filter((c) => c[0] !== d.criterion && c[0] !== 'diattenuation_mean' && Number.isFinite(nm[c[0]])).map((c) => tile(c[1].replace('Mean ', '').replace('RMS ', 'RMS '), num(nm[c[0]], c[3]), (c[2] ? c[2] + ', ' : '') + 'nominal' + (mc.trials && p90(c[0]) !== null ? '; MC 90 % ' + num(p90(c[0]), c[3]) : ''))));
    const fmtTol = (p) => (p.kind === 'radius' || p.kind === 'coating' ? num(p.tolerance * 100, 3) + ' %' : /tilt/.test(p.kind) ? num(p.tolerance, 4) + '°' : p.kind === 'index' ? num(p.tolerance, 5) : p.kind === 'stress' ? num(p.tolerance, 3) + ' nm/cm' : num(p.tolerance, 4) + ' mm');
    const dm = (p, k) => { const a = p.metrics_plus && p.metrics_plus[k], b = p.metrics_minus && p.metrics_minus[k], n0 = nm[k]; if (![a, b, n0].every(Number.isFinite)) return '—'; return num(Math.abs(a - n0) > Math.abs(b - n0) ? a - n0 : b - n0, 4); };
    const extra = d.criterion === 'retardance_rms_deg' ? [['leak_mean', 'Δ leak']] : d.criterion === 'leak_mean' ? [['retardance_rms_deg', 'Δ ret. (°)']] : [['retardance_rms_deg', 'Δ ret. (°)'], ['leak_mean', 'Δ leak']];
    $('#tolTable').replaceChildren(tolWarn(d, 'tol-warn'), h('p', { class: 'hint', style: 'margin-bottom:6px' }, 'Change of the criterion (' + low + us + ') for each tolerance applied alone, both signs; sorted by the worse sign' + (fall ? ' (a fall counts as worse)' : '') + '. The last columns give the larger change of the other polarization figures. Compensator: ' + (d.compensator === 'focus' ? 'refocus' : 'none') + ((d.compensators || []).length ? ' + re-optimized ' + d.compensators.map((c) => c.param + ' of surface ' + (c.row + 1) + ' (Monte Carlo moves ' + num(c.mean_move, 3) + ' ± ' + num(c.std_move, 3) + ', at most ' + num(c.max_move, 3) + ')').join(', ') : '') + '.'),
      h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Sensitivities' + (U ? ' (' + U + ')' : '')), h('thead', null, h('tr', null, ['Surface', 'Tolerance', '±', 'Δ +', 'Δ −', 'Worse', ...extra.map((x) => x[1])].map((x) => h('th', null, x)))),
        h('tbody', null, d.perturbations.slice(0, 60).map((p) => h('tr', null, h('td', { style: 'text-align:left' }, (p.rows && p.rows.length > 1 ? (p.rows[0] + 1) + '–' + (p.rows[p.rows.length - 1] + 1) : p.row + 1) + (p.name ? ' ' + p.name : '')), h('td', null, TOL_KIND[p.kind] || p.kind), h('td', null, fmtTol(p)), h('td', null, num(p.delta_plus, 4)), h('td', null, num(p.delta_minus, 4)), h('td', null, h('b', null, num(p.worst, 4))), ...extra.map((x) => h('td', null, dm(p, x[0])))))))));
    const cv = $('#tolHist');
    if (!mc.values.length) { clearChart('tolHist', 'No Monte Carlo trials'); return; }
    const { g, w, h: hh } = fitCanvas(cv), vals = mc.values, lo = Math.min(...vals, d.nominal), hi = Math.max(...vals), nb = Math.max(8, Math.min(30, Math.round(Math.sqrt(vals.length) * 2))), bw = (hi - lo) / nb || 1;
    const bins = new Array(nb).fill(0); for (const v of vals) bins[Math.min(nb - 1, Math.floor((v - lo) / bw))]++;
    const ml = 40, mb = 34, mt = 14, mxb = Math.max(...bins), X = (v) => ml + (v - lo) / (hi - lo || 1) * (w - ml - 14), Y = (c) => hh - mb - c / mxb * (hh - mb - mt);
    g.fillStyle = css('--accent'); bins.forEach((c, i) => { const x0 = X(lo + i * bw), x1 = X(lo + (i + 1) * bw); g.fillRect(x0 + 1, Y(c), Math.max(1, x1 - x0 - 2), hh - mb - Y(c)); });
    const vline = (v, col, lab) => { g.strokeStyle = col; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(X(v), mt); g.lineTo(X(v), hh - mb); g.stroke(); g.setLineDash([]); g.fillStyle = col; g.font = '11px ' + css('--body'); g.textAlign = 'center'; g.fillText(lab, X(v), mt - 3); };
    vline(d.nominal, css('--ink2'), 'nominal'); if (fall) vline((ms[d.criterion] || {}).p10, css('--pick'), '10 %'); else vline(mc.p90, css('--pick'), '90 %');
    g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.textAlign = 'left'; g.fillText(num(lo, 3), ml, hh - mb + 14); g.textAlign = 'right'; g.fillText(num(hi, 3) + (U ? ' ' + U : ''), w - 14, hh - mb + 14);
    g.textAlign = 'center'; g.fillText(lab + (U ? ' (' + U + ')' : '') + ', ' + vals.length + ' trials, ' + mc.distribution, (ml + w) / 2, hh - 6);
  }
  refreshers.tol = () => { renderTolForm(); drawTol(); drawTolCost(); };

