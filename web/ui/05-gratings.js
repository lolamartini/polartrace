  // ═════════ GRATINGS TAB: rigorous efficiencies of a lamellar grating ═════════
  const grt = { pt: null, scan: null, busy: false, token: 0, err: '' };
  const GR_SCANS = [['theta', 'Angle of incidence θ (°)'], ['wl', 'Wavelength (nm)'], ['depth', 'Ridge height (µm)'], ['period', 'Period (µm)'], ['fill', 'Ridge width (fill)']];
  function grLab() {
    if (state.grLab && state.grLab.grProfile === undefined) Object.assign(state.grLab, { grProfile: 'lamellar', grBire: false, grNo: 'Liquid crystal (o) 1.52', grNe: 'Liquid crystal (e) 1.73', grAxTh: 90, grAxPh: 0, basis: 'lin' });
    if (!state.grLab) state.grLab = { grProfile: 'lamellar', grBire: false, grNo: 'Liquid crystal (o) 1.52', grNe: 'Liquid crystal (e) 1.73', grAxTh: 90, grAxPh: 0, basis: 'lin', src: 'free', period: 0.14, depth: 0.15, fill: 0.5, ridge: 'Aluminum-like 0.96+6.7i', groove: 'Air', inc: 'Air', sub: 'N-BK7', N: 15, wl: 550, th: 0, ph: 0, scan: 'theta', from: 0, to: 60, steps: 41, side: 't', log: false };
    return state.grLab;
  }
  /** The grating, media, and incidence the explorer uses: its own, or those of a grating surface. */
  function grSpec(over) {
    const L = Object.assign({}, grLab(), over || {});
    let g = Object.assign({ period_um: L.period, depth_um: L.depth, fill: L.fill, ridge: matWire(L.ridge), groove: L.groove ? matWire(L.groove) : null, harmonics: L.N }, gratingAniso(L.grProfile, L.grBire, L.grNo, L.grNe, L.grAxTh, L.grAxPh, L.grSlices, L.grSlant)), inc = matWire(L.inc), sub = matWire(L.sub);
    if (L.src !== 'free') {
      const i = +L.src.slice(4), r = state.rows[i];
      if (r && r.gr === 'rcwa') {
        g = Object.assign({ period_um: over && over.period !== undefined ? L.period : +r.grPeriod, depth_um: over && over.depth !== undefined ? L.depth : +r.grDepth, fill: over && over.fill !== undefined ? L.fill : +r.grFill, ridge: matWire(r.grRidge), groove: r.grGroove ? matWire(r.grGroove) : null, harmonics: +r.grN }, gratingAniso(r.grProfile, r.grBire, r.grNo, r.grNe, r.grAxTh, r.grAxPh, r.grSlices, r.grSlant));
        inc = i === 0 ? matWire(state.ambient) : matWire(state.rows[i - 1].material);
        sub = matWire(r.material);
      }
    }
    return { cmd: 'grating_efficiency', wl: L.wl / 1000, grating: g, incident: inc, substrate: sub, theta_deg: L.th, phi_deg: L.ph };
  }
  function buildGrat() {
    return h('section', { class: 'tab split', id: 'tab-grat' },
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Efficiency', h('span', { class: 'seg', id: 'grSide', style: 'text-transform:none;letter-spacing:0' }), h('span', { class: 'status', id: 'grStatus' })),
          h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:6px' }, h('div', { class: 'legend', id: 'grLegend' }), h('div', { class: 'chartbox', style: 'min-height:260px' }, h('canvas', { id: 'grChart', 'aria-label': 'Diffraction efficiency against the scanned quantity' })))),
        h('div', { class: 'tiles', id: 'grTiles' })),
      h('div', { class: 'col' },
        h('div', { class: 'panel' }, h('h2', null, 'Grating'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'grForm' }))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Orders at the working point'), h('div', { class: 'body', id: 'grTable' }))));
  }
  function renderGrat() {
    const L = grLab(), mats = Object.keys(state.materials), fromRow = L.src !== 'free';
    const set = (k, recompute) => (v) => { L[k] = v; save(); renderGrat(); if (recompute !== false) computeGrat(); };
    const numf = (label, k, lo, hi) => field(label, L[k], (v) => { if (!Number.isFinite(v) || (lo !== undefined && v < lo) || (hi !== undefined && v > hi)) { { const g = (x) => String(+x.toPrecision(6)), nm = label.replace(/ \(.*\)$/, ''); toast(nm + ' must be ' + (lo > 0 && lo < 1e-3 && hi === undefined ? 'positive' : lo !== undefined && hi !== undefined ? 'between ' + g(lo) + ' and ' + g(hi) : lo !== undefined ? 'at least ' + g(lo) : 'at most ' + g(hi))); } renderGrat(); return; } set(k)(v); }, { id: 'gr-' + k });
    const rows = state.rows.map((r, i) => [r, i]).filter(([r]) => r.gr === 'rcwa');
    $('#grForm').replaceChildren(...[
      select('Grating', L.src, [['free', 'Defined here']].concat(rows.map(([r, i]) => ['row:' + i, 'Surface ' + (i + 1) + (r.name ? ' · ' + r.name : '')])), set('src'), 'gr-src'),
      fromRow ? null : numf('Period (µm)', 'period', 1e-6), fromRow ? null : numf('Ridge height (µm)', 'depth', 0), fromRow ? null : numf('Ridge width (fill)', 'fill', 0, 1),
      ...(fromRow ? [] : anisoFields(L, mats, 'gr-', () => { save(); renderGrat(); computeGrat(); })),
      fromRow || L.grBire || L.grProfile === 'pg' ? null : select('Ridge material', L.ridge, mats, set('ridge'), 'gr-ridge'), fromRow || L.grProfile === 'pg' ? null : select('Between the ridges', L.groove || '', [['', 'Incident medium']].concat(mats.map((m) => [m, m])), set('groove'), 'gr-groove'),
      fromRow ? null : select('Incident medium', L.inc, mats, set('inc'), 'gr-inc'), fromRow ? null : select('Substrate', L.sub, mats, set('sub'), 'gr-sub'),
      fromRow ? null : select('Fourier harmonics', String(L.N), [['5', '5'], ['10', '10'], ['15', '15'], ['20', '20'], ['30', '30']], (v) => set('N')(+v), 'gr-N'),
      numf('Wavelength (nm)', 'wl', 1), numf('Incidence θ (°)', 'th', 0, 89.9), numf('Azimuth φ (° from the grating vector)', 'ph'),
      select('Scan', L.scan, GR_SCANS, (v) => { L.scan = v; const d = { theta: [0, 80], wl: [400, 800], depth: [0, 0.5], period: [0.1, 2], fill: [0.05, 0.95] }[v]; L.from = d[0]; L.to = d[1]; save(); renderGrat(); computeGrat(); }, 'gr-scan'),
      numf('From', 'from'), numf('To', 'to'), select('Points', String(L.steps), [['21', '21'], ['41', '41'], ['81', '81'], ['161', '161']], (v) => set('steps')(+v), 'gr-steps'),
      h('p', { class: 'hint', style: 'grid-column:1/-1' }, 'Rigorous coupled-wave analysis of binary (lamellar) gratings, isotropic or birefringent, and of liquid-crystal polarization gratings, with Li’s factorization rules (their tensor form for birefringent media), any incidence direction. TE: E perpendicular to the plane of incidence (along the grooves at φ = 0); TM: E in that plane. Efficiencies are power fractions; for a lossless grating each polarization sums to 1. ' + (fromRow ? 'Media and profile come from the surface; the scan can still vary height, period, or fill.' : ''))].filter(Boolean));
    $('#grSide').replaceChildren(...[['t', 'Transmitted'], ['r', 'Reflected']].map(([k, l]) => h('button', { type: 'button', class: L.side === k ? 'on' : '', onclick: () => { L.side = k; save(); renderGrat(); drawGrat(); } }, l)),
      h('button', { type: 'button', class: L.log ? 'on' : '', title: 'Plot log₁₀ of the efficiency (to see small leaks)', onclick: () => { L.log = !L.log; save(); renderGrat(); } }, 'log'),
      h('button', { type: 'button', class: L.basis === 'circ' ? 'on' : '', title: 'Circular instead of TE/TM input (S₃ = +1 solid, S₃ = −1 dashed)', onclick: () => { L.basis = L.basis === 'circ' ? 'lin' : 'circ'; save(); renderGrat(); } }, 'circular'));
    drawGrat(); grTableAndTiles();
  }
  async function computeGrat() {
    const L = grLab(), token = ++grt.token, n = L.steps, xs = [];
    for (let k = 0; k < n; k++) xs.push(L.from + (L.to - L.from) * k / (n - 1));
    const over = (x) => (L.scan === 'theta' ? { th: x } : L.scan === 'wl' ? { wl: x } : L.scan === 'depth' ? { depth: x } : L.scan === 'period' ? { period: x } : { fill: x });
    grt.busy = true; grt.err = ''; $('#grStatus').textContent = 'computing…';
    const t0 = performance.now();
    try {
      const pt = await callAsync(grSpec());
      if (token !== grt.token) return;
      if (pt.error) throw new Error(pt.error);
      grt.pt = pt; grTableAndTiles();
      const res = [];
      // all points at once: the worker pool runs them side by side; drawn in order as they arrive
      const jobs = xs.map((x) => callAsync(grSpec(over(x))));
      for (let k = 0; k < n; k++) {
        const r = await jobs[k];
        if (token !== grt.token) return;
        res.push(r.error ? null : r);
        if (k % 8 === 7 || k === n - 1) { grt.scan = { xs: xs.slice(0, res.length), res: res.slice(), full: xs, label: (GR_SCANS.find((s) => s[0] === L.scan) || [])[1] }; drawGrat(); }
      }
      $('#grStatus').textContent = n + ' points in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
    } catch (e) { grt.err = e.message; $('#grStatus').textContent = e.message; }
    grt.busy = false;
  }
  function drawGrat() {
    if (active !== 'grat') return;
    const cv = $('#grChart'), L = grLab(), sc = grt.scan;
    if (!sc || !sc.res.length) { const { g } = fitCanvas(cv); g.fillStyle = css('--mute'); g.font = '13px ' + css('--body'); g.fillText(grt.err || 'Computing…', 12, 24); return; }
    const orders = new Set();
    sc.res.forEach((r) => r && r.orders.forEach((o) => { const v = Math.max(o[L.side + '_te'] || 0, o[L.side + '_tm'] || 0, o[L.side + '_rcp'] || 0, o[L.side + '_lcp'] || 0); if (v > 0.005) orders.add(o.m); }));
    const list = [...orders].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b).slice(0, 6), series = [];
    list.forEach((m, j) => {
      const col = css(WL_TOKENS.concat(['--w6'])[j % 6]), pick = (key) => sc.res.map((r) => { const o = r && r.orders.find((q) => q.m === m); return o && o[key] !== null ? o[key] : NaN; });
      const [pa, pb, la, lb] = L.basis === 'circ' ? ['_rcp', '_lcp', ' S₃+', ' S₃−'] : ['_te', '_tm', ' TE', ' TM'];
      series.push({ name: (L.side === 't' ? 'T' : 'R') + (m > 0 ? '+' : '') + m + la, y: pick(L.side + pa), color: col });
      series.push({ name: (L.side === 't' ? 'T' : 'R') + (m > 0 ? '+' : '') + m + lb, y: pick(L.side + pb), color: col, dash: [6, 4] });
    });
    const padded = (ys) => ys.concat(new Array(sc.full.length - ys.length).fill(NaN));
    const tr = (y) => (L.log ? (y > 0 ? Math.log10(y) : NaN) : y);
    lineChart(cv, { x: sc.full, xlabel: sc.label + (L.log ? ' · log₁₀ efficiency' : ''), ymin: L.log ? -6 : 0, ymax: L.log ? 0 : 1, series: series.map((s) => Object.assign(s, { y: padded(s.y).map(tr) })) });
    $('#grLegend').replaceChildren(...list.map((m, j) => h('span', null, h('i', { style: 'border-color:' + css(WL_TOKENS.concat(['--w6'])[j % 6]) }), 'order ' + (m > 0 ? '+' : '') + m)), h('span', { class: 'hint' }, L.basis === 'circ' ? 'solid S₃ = +1 · dashed S₃ = −1 (circular input)' : 'solid TE · dashed TM'));
  }
  function grTableAndTiles() {
    const d = grt.pt, el = $('#grTable'); if (!el) return;
    if (!d) { el.replaceChildren(h('p', { class: 'hint' }, grt.err || 'Computing…')); $('#grTiles').replaceChildren(); return; }
    const f = (x) => (x === null || x === undefined ? '—' : num(x, 4)), ang = (x) => (x === null || x === undefined ? '—' : num(x, 2) + '°');
    const circ = grLab().basis === 'circ', [a1, a2, n1, n2] = circ ? ['rcp', 'lcp', 'S₃+', 'S₃−'] : ['te', 'tm', 'TE', 'TM'];
    const rows = d.orders.filter((o) => o.r_te !== null || o.t_te !== null).map((o) => h('tr', null, h('td', null, (o.m > 0 ? '+' : '') + o.m), h('td', null, f(o['r_' + a1])), h('td', null, f(o['r_' + a2])), h('td', null, ang(o.r_angle_deg)), h('td', null, f(o['t_' + a1])), h('td', null, f(o['t_' + a2])), h('td', null, ang(o.t_angle_deg))));
    el.replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Order', 'R ' + n1, 'R ' + n2, 'R angle', 'T ' + n1, 'T ' + n2, 'T angle'].map((x) => h('th', null, x)))), h('tbody', null, rows))),
      h('p', { class: 'hint', style: 'margin-top:6px' }, 'Propagating orders only. Angles from the normal, signed by the grating vector. ' + d.orders.length + ' Fourier orders kept (N = ' + d.harmonics + ').'));
    const z = d.orders.find((o) => o.m === 0) || {};
    $('#grTiles').replaceChildren(tile('TE total', num(d.te_total, 6), 'R + T, all orders (1 if lossless)'), tile('TM total', num(d.tm_total, 6), 'R + T, all orders'),
      tile('T₀ TM / TE', z.t_te > 0 ? num(z.t_tm / z.t_te, 4) : '—', 'zero-order extinction ratio'), tile('R₀ TE / TM', z.r_tm > 0 ? num(z.r_te / z.r_tm, 4) : '—', 'zero-order reflection ratio'));
  }
  refreshers.grat = () => { renderGrat(); if (!grt.scan && !grt.busy) computeGrat(); };

