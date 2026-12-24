  // ═════════ TOLERANCE TAB ═════════
  const tol = { budget: 5, shim: null, cost: null, costErr: null, radiusPct: 0.2, thick: 0.05, dec: 0.02, tilt: 0.02, index: 0.0005, coatPct: 1, stress: 0, crit: 'rms_spot_um', comp: 'focus', trials: 50, dist: 'uniform', seed: 1, n: 7, data: null, running: false, err: null };
  function buildTol() {
    return h('section', { class: 'tab split', id: 'tab-tol' },
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Sensitivities', h('span', { class: 'status', id: 'tolStatus' })), h('div', { class: 'body', id: 'tolTable' })),
        h('div', { class: 'panel' }, h('h2', null, 'Monte Carlo'), h('div', { class: 'chartbox', style: 'height:220px' }, h('canvas', { id: 'tolHist', 'aria-label': 'Histogram of Monte Carlo RMS spot radii' }))),
        h('div', { class: 'panel' }, h('h2', null, 'Cost-aware allocation'), h('div', { class: 'body', id: 'tolCost' }))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'tolTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Tolerances'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'tolForm' }),
          h('p', { class: 'hint', style: 'margin-top:8px' }, 'Criterion: RMS spot radius averaged over the fields, polychromatic, each field about its own centroid. With the focus compensator the image plane moves to the best common focus for every trial. Each surface is perturbed on its own (tilting one face of a lens makes a wedge). The pupil rays (a grid over 99 % of the pupil) are fixed in object space from the nominal design. A trial that vignettes more than half of a field\'s rays is counted as lost. Polarization criteria use the same rays: RMS retardance (geometric rotation removed), mean diattenuation, mean leak into the crossed polarization (input: the Lens tab polarization, else x) and mean transmission; every run reports all of them. Coating thickness scales every layer of a surface’s coating; stress birefringence adds a uniform pattern to each glass element (at ±45° in the table, a random azimuth in the Monte Carlo).')))));
  }
  function renderTolForm() {
    $('#tolForm').replaceChildren(
      field('Radius ± (% of R)', tol.radiusPct, (v) => { tol.radiusPct = Math.max(v || 0, 0); }, { id: 'tol-r' }),
      field('Thickness ± (mm)', tol.thick, (v) => { tol.thick = Math.max(v || 0, 0); }, { id: 'tol-t' }),
      field('Decenter ± (mm)', tol.dec, (v) => { tol.dec = Math.max(v || 0, 0); }, { id: 'tol-d' }),
      field('Surface tilt ± (deg)', tol.tilt, (v) => { tol.tilt = Math.max(v || 0, 0); }, { id: 'tol-a' }),
      field('Index ±', tol.index, (v) => { tol.index = Math.max(v || 0, 0); }, { id: 'tol-n' }),
      field('Coating thickness ± (%)', tol.coatPct, (v) => { tol.coatPct = Math.max(v || 0, 0); }, { id: 'tol-c' }),
      field('Stress birefringence ± (nm/cm)', tol.stress, (v) => { tol.stress = Math.max(v || 0, 0); }, { id: 'tol-s' }),
      select('Criterion', tol.crit, TOL_CRIT.map(([k, l]) => [k, l]), (v) => { tol.crit = v; }, 'tol-crit'),
      select('Compensator', tol.comp, [['focus', 'Refocus (image plane)'], ['opt', 'Re-optimize the Optimize tab’s variables'], ['focusopt', 'Refocus + Optimize-tab variables'], ['none', 'None']], (v) => { tol.comp = v; renderTolForm(); }, 'tol-comp'),
      tol.comp === 'opt' || tol.comp === 'focusopt' ? field('Compensator iterations per trial', tol.citer || 5, (v) => { tol.citer = Math.max(1, Math.min(50, Math.round(v || 5))); }, { id: 'tol-citer' }) : null,
      select('Rays per field', String(tol.n), [['5', '5 × 5 grid'], ['7', '7 × 7'], ['9', '9 × 9'], ['13', '13 × 13']], (v) => { tol.n = +v; }, 'tol-rays'),
      field('Monte Carlo trials', tol.trials, (v) => { tol.trials = Math.max(0, Math.min(2000, Math.round(v || 0))); }, { id: 'tol-mc' }),
      select('Distribution', tol.dist, [['uniform', 'Uniform in ±tolerance'], ['normal', 'Normal, σ = tolerance/2']], (v) => { tol.dist = v; }, 'tol-dist'),
      field('Random seed', tol.seed, (v) => { tol.seed = Math.max(0, Math.round(v || 0)); }, { id: 'tol-seed' }),
      tol.comp === 'opt' || tol.comp === 'focusopt' ? field('Spacer kit step for thickness compensators (mm, blank = continuous)', tol.shim, (v) => { tol.shim = v > 0 ? v : null; }, { id: 'tol-shim', placeholder: 'continuous' }) : null,
      h('label', { class: 'f' }, 'Run', h('button', { class: 'btn pri', type: 'button', id: 'tol-run', onclick: runTol }, tol.running ? 'Running…' : 'Run analysis')),
      field('Allowed rise of the criterion (budget)', tol.budget, (v) => { tol.budget = v > 0 ? v : 1; }, { id: 'tol-budget' }),
      h('label', { class: 'f' }, 'Cost-aware', h('button', { class: 'btn', type: 'button', id: 'tol-alloc', onclick: runTolCost }, tol.running ? 'Running…' : 'Allocate tolerances')));
  }
  function tolRequest(cmd) {
    const r = traceReq(cmd, {}); r.n = tol.n; r.compensator = tol.comp === 'focus' || tol.comp === 'focusopt' ? 'focus' : 'none';
    if (tol.comp === 'opt' || tol.comp === 'focusopt') {
      const cv = optVariables().filter((v) => v.param !== 'layer_nm' && !Number.isInteger(v.config));
      if (!cv.length) { toast('Tick the compensators as variables in the Optimize tab first'); return null; }
      r.compensators = cv.map((v) => { const o = { row: v.row, param: v.param }; for (const k of ['term', 'min', 'max']) if (v[k] !== undefined) o[k] = v[k]; if (v.param === 'thickness' && tol.shim > 0) o.step = tol.shim; return o; });
      r.compensator_iter = tol.citer || 5; r.compensator_rays = Math.max(5, Math.min(tol.n, 9));
    }
    r.tolerances = { radius_frac: tol.radiusPct / 100, thickness_mm: tol.thick, decenter_mm: tol.dec, tilt_deg: tol.tilt, index: tol.index, coating_frac: tol.coatPct / 100, stress_nm_per_cm: tol.stress };
    r.criterion = tol.crit;
    r.monte_carlo = { trials: tol.trials, distribution: tol.dist, seed: tol.seed };
    return r;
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
  function drawTolCost() {
    const box = $('#tolCost'); if (!box) return;
    const d = tol.cost;
    if (!d) { box.replaceChildren(h('p', { class: 'hint' }, tol.costErr || 'Give the allowed rise of the criterion and press Allocate: tolerances are loosened where the design is insensitive and tightened where it is not, at the least total cost (cost ∝ 1/tolerance, 1 unit per perturbation at commercial tolerances: radius 0.5 %, thickness 0.1 mm, decenter 0.05 mm, tilt 0.05°, index 0.001), then checked by Monte Carlo.')); return; }
    const fmt = (k, t) => (k === 'radius' || k === 'coating' ? num(t * 100, 3) + ' %' : k.startsWith('tilt') ? num(t, 4) + '°' : k === 'index' ? num(t, 5) : k === 'stress' ? num(t, 3) + ' nm/cm' : num(t, 4) + ' mm');
    box.replaceChildren(h('div', { class: 'tiles' }, tile('Cost', num(d.cost, 4), 'units (at your tolerances ' + num(d.cost_nominal, 4) + ')'), tile('RSS', num(d.rss, 4), 'budget ' + num(d.budget, 4)), tile('Yield', num(100 * d.yield, 3) + ' %', 'builds within nominal + budget'), tile('Monte Carlo 90 %', num(d.monte_carlo.p90, 4), 'nominal ' + num(d.nominal, 4))),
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
  const TOL_KIND = { radius: 'Radius', thickness: 'Thickness', decenter_x: 'Decenter x', decenter_y: 'Decenter y', tilt_x: 'Tilt x', tilt_y: 'Tilt y', index: 'Index', coating: 'Coating thickness', stress: 'Stress birefringence' };
  // criterion key, label, unit, digits
  const TOL_CRIT = [['rms_spot_um', 'RMS spot radius', 'µm', 3], ['retardance_rms_deg', 'RMS retardance', '°', 4], ['diattenuation_mean', 'Mean diattenuation', '', 5], ['leak_mean', 'Mean cross-polarized leak', '', 6], ['transmission_mean', 'Mean transmission', '', 5]];
  function drawTol() {
    if (active !== 'tol') return;
    const d = tol.data;
    if (!d) { $('#tolTable').replaceChildren(h('p', { class: 'hint' }, tol.err || 'Set the tolerances and press Run analysis. A Cooke triplet with three fields takes a few seconds.')); $('#tolTiles').replaceChildren(); clearChart('tolHist', tol.err ? '' : 'The spread of the Monte Carlo trials appears here after a run.'); return; }
    const mc = d.monte_carlo, C = TOL_CRIT.find((c) => c[0] === d.criterion) || TOL_CRIT[0], U = C[2], dg = C[3], us = U ? ' ' + U : '', fall = d.criterion === 'transmission_mean';
    const nm = d.nominal_metrics || {}, ms = mc.metrics || {}, p90 = (k) => (ms[k] && ms[k].p90 !== null && ms[k].p90 !== undefined ? ms[k].p90 : null);
    $('#tolTiles').replaceChildren(tile('Nominal', num(d.nominal, dg), C[1].toLowerCase() + us), tile('RSS estimate', num(d.estimated, dg), U + ' (' + (fall ? '−' : '+') + num(d.rss, dg) + ')'),
      tile('Monte Carlo ' + (fall ? '10 %' : '90 %'), mc.trials ? num(fall ? (ms.transmission_mean || {}).p10 : mc.p90, dg) : '—', mc.trials ? U + (U ? '; ' : '') + 'median ' + num(mc.p50, dg) : 'no trials'), tile('Lost trials', String(mc.lost), 'of ' + mc.trials + (mc.lost ? ' (vignetted)' : '')),
      ...TOL_CRIT.filter((c) => c[0] !== d.criterion && c[0] !== 'diattenuation_mean').map((c) => tile(c[1].replace('Mean ', '').replace('RMS ', 'RMS '), num(nm[c[0]], c[3]), (c[2] ? c[2] + ', ' : '') + 'nominal' + (mc.trials && p90(c[0]) !== null ? '; MC 90 % ' + num(p90(c[0]), c[3]) : ''))));
    const fmtTol = (p) => (p.kind === 'radius' || p.kind === 'coating' ? num(p.tolerance * 100, 3) + ' %' : p.kind.startsWith('tilt') ? num(p.tolerance, 4) + '°' : p.kind === 'index' ? num(p.tolerance, 5) : p.kind === 'stress' ? num(p.tolerance, 3) + ' nm/cm' : num(p.tolerance, 4) + ' mm');
    const dm = (p, k) => { const a = p.metrics_plus && p.metrics_plus[k], b = p.metrics_minus && p.metrics_minus[k], n0 = nm[k]; if (![a, b, n0].every(Number.isFinite)) return '—'; return num(Math.abs(a - n0) > Math.abs(b - n0) ? a - n0 : b - n0, 4); };
    const extra = d.criterion === 'retardance_rms_deg' ? [['leak_mean', 'Δ leak']] : d.criterion === 'leak_mean' ? [['retardance_rms_deg', 'Δ ret. (°)']] : [['retardance_rms_deg', 'Δ ret. (°)'], ['leak_mean', 'Δ leak']];
    $('#tolTable').replaceChildren(h('p', { class: 'hint', style: 'margin-bottom:6px' }, 'Change of the criterion (' + C[1].toLowerCase() + us + ') for each tolerance applied alone, both signs; sorted by the worse sign' + (fall ? ' (a fall in transmission counts as worse)' : '') + '. The last columns give the larger change of the other polarization figures. Compensator: ' + (d.compensator === 'focus' ? 'refocus' : 'none') + ((d.compensators || []).length ? ' + re-optimized ' + d.compensators.map((c) => c.param + ' of surface ' + (c.row + 1) + ' (Monte Carlo moves ' + num(c.mean_move, 3) + ' ± ' + num(c.std_move, 3) + ', at most ' + num(c.max_move, 3) + ')').join(', ') : '') + '.'),
      h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Sensitivities' + (U ? ' (' + U + ')' : '')), h('thead', null, h('tr', null, ['Surface', 'Tolerance', '±', 'Δ +', 'Δ −', 'Worse', ...extra.map((x) => x[1])].map((x) => h('th', null, x)))),
        h('tbody', null, d.perturbations.slice(0, 60).map((p) => h('tr', null, h('td', { style: 'text-align:left' }, (p.row + 1) + (p.name ? ' ' + p.name : '')), h('td', null, TOL_KIND[p.kind] || p.kind), h('td', null, fmtTol(p)), h('td', null, num(p.delta_plus, 4)), h('td', null, num(p.delta_minus, 4)), h('td', null, h('b', null, num(p.worst, 4))), ...extra.map((x) => h('td', null, dm(p, x[0])))))))));
    const cv = $('#tolHist');
    if (!mc.values.length) { clearChart('tolHist', 'No Monte Carlo trials'); return; }
    const { g, w, h: hh } = fitCanvas(cv), vals = mc.values, lo = Math.min(...vals, d.nominal), hi = Math.max(...vals), nb = Math.max(8, Math.min(30, Math.round(Math.sqrt(vals.length) * 2))), bw = (hi - lo) / nb || 1;
    const bins = new Array(nb).fill(0); for (const v of vals) bins[Math.min(nb - 1, Math.floor((v - lo) / bw))]++;
    const ml = 40, mb = 34, mt = 14, mxb = Math.max(...bins), X = (v) => ml + (v - lo) / (hi - lo || 1) * (w - ml - 14), Y = (c) => hh - mb - c / mxb * (hh - mb - mt);
    g.fillStyle = css('--accent'); bins.forEach((c, i) => { const x0 = X(lo + i * bw), x1 = X(lo + (i + 1) * bw); g.fillRect(x0 + 1, Y(c), Math.max(1, x1 - x0 - 2), hh - mb - Y(c)); });
    const vline = (v, col, lab) => { g.strokeStyle = col; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(X(v), mt); g.lineTo(X(v), hh - mb); g.stroke(); g.setLineDash([]); g.fillStyle = col; g.font = '11px ' + css('--body'); g.textAlign = 'center'; g.fillText(lab, X(v), mt - 3); };
    vline(d.nominal, css('--ink2'), 'nominal'); if (fall) vline((ms.transmission_mean || {}).p10, css('--pick'), '10 %'); else vline(mc.p90, css('--pick'), '90 %');
    g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.textAlign = 'left'; g.fillText(num(lo, 3), ml, hh - mb + 14); g.textAlign = 'right'; g.fillText(num(hi, 3) + (U ? ' ' + U : ''), w - 14, hh - mb + 14);
    g.textAlign = 'center'; g.fillText(C[1] + (U ? ' (' + U + ')' : '') + ', ' + vals.length + ' trials, ' + mc.distribution, (ml + w) / 2, hh - 6);
  }
  refreshers.tol = () => { renderTolForm(); drawTol(); drawTolCost(); };

