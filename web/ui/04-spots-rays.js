  // ═════════ SPOTS TAB ═════════
  const spots = { data: null, stale: true, n: 11, same: true, airy: true };
  function buildSpots() {
    return h('section', { class: 'tab split', id: 'tab-spots' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' },
        h('h2', null, 'Spot diagrams', h('span', { class: 'status', id: 'spStatus' }), h('span', { class: 'wlchips', id: 'spLegend' })),
        h('div', { class: 'body' }, h('div', { id: 'spGrid', class: 'spgrid' })))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'spTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Settings'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'spForm' }),
          h('p', { class: 'hint', style: 'margin-top:8px' }, 'One diagram per field, on the chosen surface (the image unless you pick another), in that surface’s own frame. Points are relative to the centroid of all wavelengths and colored by wavelength. The dashed circle is the Airy disk radius 0.61 λ / NA at the primary wavelength, with NA from the real cone of rays about the chief ray.'))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'By field'), h('div', { class: 'body', id: 'spTable' }))));
  }
  function computeSpots() {
    $('#spStatus').textContent = 'computing…';
    const t0 = performance.now(), my = (spots.job = (spots.job || 0) + 1);
    let req; try { req = traceReq('spots', { n: spots.n, surface: viewSurface('spot'), track: { polarization: false } }); } catch (e) { spots.data = null; spots.err = e.message; $('#spStatus').textContent = e.message; renderSpots(); return; }
    callAsync(req).then((r) => {
      if (my !== spots.job) return;
      if (r.error) { spots.data = null; spots.err = r.error; $('#spStatus').textContent = r.error; }
      else { spots.data = r; spots.stale = false; spots.err = null; $('#spStatus').textContent = surfaceName(viewSurface('spot')) + ' · in ' + (performance.now() - t0).toFixed(0) + ' ms'; }
      renderSpots();
    });
  }
  const um = (mm) => (mm === null || mm === undefined || !Number.isFinite(mm) ? '—' : num(mm * 1000, mm * 1000 >= 100 ? 1 : 2));
  function renderSpots() {
    const ck = (label, key, id) => h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id }); c.checked = !!spots[key]; c.addEventListener('change', () => { spots[key] = c.checked; drawSpots(); }); return c; })(), label);
    $('#spForm').replaceChildren(
      surfaceSelect('Surface', 'spot', () => { spots.stale = true; computeSpots(); }, 'sp-surf'),
      select('Rays across the pupil', String(spots.n), [['7', '7 × 7'], ['11', '11 × 11'], ['15', '15 × 15'], ['21', '21 × 21']], (v) => { spots.n = +v; computeSpots(); }, 'sp-n'),
      h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: computeSpots }, 'Trace spots')),
      h('label', { class: 'f' }, 'Image plane', h('button', { class: 'btn', type: 'button', disabled: viewSurface('spot') !== null, title: viewSurface('spot') !== null ? 'Choose the image surface to use this' : '', onclick: () => { bestFocus(); spots.stale = true; computeSpots(); } }, 'Move to best focus')),
      ck('Same scale for every field', 'same', 'sp-same'), ck('Show Airy disk', 'airy', 'sp-airy'));
    const d = spots.data, grid = $('#spGrid');
    if (!d) { grid.replaceChildren(h('p', { class: 'hint' }, spots.err || 'No result yet.')); $('#spTiles').replaceChildren(); $('#spTable').replaceChildren(); return; }
    // one large diagram for one field, a 2 × 2 or 3-wide grid for more; capped so a diagram fits the panel height
    const nf = d.fields.length, cols = nf <= 1 ? 1 : nf <= 4 ? 2 : 3, ph = grid.parentElement ? grid.parentElement.clientHeight : 600, rows = Math.ceil(nf / cols);
    grid.style.setProperty('--cols', cols); grid.style.maxWidth = Math.max(260, Math.round(cols * Math.max(220, (ph - 24) / rows - 70))) + 'px';
    grid.replaceChildren(...d.fields.map((f, i) => h('div', { class: 'tile', style: 'padding:8px;display:flex;flex-direction:column;gap:4px' },
      h('div', { style: 'display:flex;justify-content:space-between;gap:8px;font-size:13px' }, h('b', null, 'Field ' + (i + 1) + ' · ' + fieldLabel(i)), h('span', { style: 'color:var(--mute)' }, f.through + ' / ' + f.launched + ' rays')),
      h('div', { style: 'position:relative;aspect-ratio:1' }, h('canvas', { id: 'spc-' + i, style: 'position:absolute;inset:0;width:100%;height:100%', 'aria-label': 'Spot diagram for field ' + (i + 1) })),
      h('div', { style: 'font:12px var(--mono);color:var(--ink2);display:flex;gap:12px;flex-wrap:wrap' }, h('span', null, 'RMS ' + um(f.rms) + ' µm'), h('span', null, 'GEO ' + um(f.geo) + ' µm'), viewSurface('spot') === null ? h('span', null, 'Airy ' + um(f.airy) + ' µm') : null))));
    const ws = d.wavelengths;
    $('#spLegend').replaceChildren(...(ws.length > 1 ? ws.map((w) => h('span', null, h('i', { style: 'border-color:' + css(wlToken(w)) }), num(w * 1000, 1) + ' nm')) : []));
    const ok = d.fields.filter((f) => Number.isFinite(f.rms)), worst = ok.reduce((a, f) => (!a || f.rms > a.rms ? f : a), null);
    const ax = d.fields[0] && Number.isFinite(d.fields[0].rms) ? d.fields[0] : null;
    const mid = viewSurface('spot') !== null;
    if (mid) $('#spTiles').replaceChildren(
      tile('On-axis RMS', ax ? um(ax.rms) : '—', 'µm radius, field 1'),
      tile('Worst RMS', worst ? um(worst.rms) : '—', worst ? 'µm, field ' + (worst.index + 1) : ''),
      tile('Surface', String(viewSurface('spot') + 1), surfaceName(viewSurface('spot')) + ', not the image'),
      tile('Footprint', ax ? num(2 * ax.geo, 3) : '—', 'mm across, field 1'));
    else $('#spTiles').replaceChildren(
      tile('On-axis RMS', ax ? um(ax.rms) : '—', 'µm radius, field 1'),
      tile('Worst RMS', worst ? um(worst.rms) : '—', worst ? 'µm, field ' + (worst.index + 1) : ''),
      tile('Airy radius', ax ? um(ax.airy) : '—', ax && ax.na ? 'µm, NA ' + num(ax.na, 4) : 'µm'),
      tile('Working f/#', ax && ax.na ? num(1 / (2 * ax.na), 2) : '—', '1 / (2 NA), field 1'),
      tile('Best focus', Number.isFinite(d.focus_shift) ? num(d.focus_shift, 4) : '—', 'mm shift; RMS ' + um(d.rms_at_best) + ' µm there, all fields'));
    const head = ['Field', 'Image height (mm)', 'RMS (µm)', 'GEO (µm)', 'Airy (µm)', 'Best focus (mm)', 'RMS there (µm)', 'Rays through'].concat(ws.length > 1 ? ws.map((w) => 'RMS ' + num(w * 1000, 1) + ' nm') : []);
    $('#spTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, head.map((c) => h('th', null, c)))),
      h('tbody', null, d.fields.map((f, i) => h('tr', null, h('td', null, fieldLabel(i)), h('td', null, f.chief ? num(Math.hypot(f.chief[0], f.chief[1]), 4) : '—'),
        h('td', null, um(f.rms)), h('td', null, um(f.geo)), h('td', null, um(f.airy)), h('td', null, Number.isFinite(f.focus_shift) ? num(f.focus_shift, 4) : '—'), h('td', null, um(f.rms_at_best)), h('td', null, f.launched ? (100 * f.through / f.launched).toFixed(0) + ' %' : '—'),
        ...(ws.length > 1 ? (f.per_wl || ws.map(() => ({}))).map((q) => h('td', null, q.rays ? um(q.rms) : '—')) : [])))))));
    drawSpots();
  }
  function drawSpots() {
    if (active !== 'spots' || !spots.data) return;
    const d = spots.data, showAiry = spots.airy && viewSurface('spot') === null, ext = (f) => Math.max(f.geo || 0, showAiry && f.airy ? f.airy : 0, 1e-6) * 1.12;
    const common = Math.max(...d.fields.map(ext));
    d.fields.forEach((f, i) => {
      const cv = $('#spc-' + i);
      if (!cv) return;
      const { g, w, h: hh } = fitCanvas(cv), s = Math.min(w, hh) / 2 - 14, mx = w / 2, my = hh / 2 - 4, e = spots.same ? common : ext(f);
      g.strokeStyle = css('--line'); g.lineWidth = 1; g.strokeRect(mx - s, my - s, 2 * s, 2 * s); g.beginPath(); g.moveTo(mx - s, my); g.lineTo(mx + s, my); g.moveTo(mx, my - s); g.lineTo(mx, my + s); g.stroke();
      if (!f.points) { g.fillStyle = css('--mute'); g.font = '12px ' + css('--body'); g.textAlign = 'center'; g.fillText(viewSurface('spot') === null ? 'No rays reached the image' : 'No rays reached this surface', mx, my); return; }
      if (showAiry && f.airy) { g.strokeStyle = css('--ink2'); g.setLineDash([4, 3]); g.beginPath(); g.arc(mx, my, f.airy / e * s, 0, 7); g.stroke(); g.setLineDash([]); }
      for (const q of f.points) { g.fillStyle = css(wlToken(d.wavelengths[q[2]])); g.beginPath(); g.arc(mx + q[0] / e * s, my - q[1] / e * s, 1.9, 0, 7); g.fill(); }
      g.fillStyle = css('--mute'); g.font = '11px ' + css('--mono'); g.textAlign = 'left'; g.fillText('±' + um(e) + ' µm', mx - s, my + s + 12);
    });
  }
  refreshers.spots = () => { renderSpots(); if (spots.stale || !spots.data) computeSpots(); };


  // ───────── design name in the header ─────────
  let dirty = false;
  function showName() {
    const chip = $('#designChip'); if (!chip || !state) return;
    chip.replaceChildren(h('b', null, state.name || 'Untitled'), dirty ? h('span', { class: 'ed' }, 'edited') : '');
    chip.title = (EXAMPLES[state.name] ? 'Example: ' : '') + (state.name || 'Untitled') + (dirty ? ' (changed since it was loaded or saved)' : '') + ' (click to rename)';
    document.title = (state.name || 'Untitled') + (dirty ? ' (edited)' : '') + ' · Polartrace';
    sbSave();
  }
  function setDirty(v) { dirty = v; try { localStorage.setItem('polartrace.dirty', v ? '1' : '0'); } catch (e) { /* storage unavailable */ } showName(); }
  function markDirty() { if (!dirty) setDirty(true); }
  function setClean() { setDirty(false); }

  // ───────── undo / redo: snapshots of the whole design ─────────
  const hist = { undo: [], redo: [], last: null, t: 0 };
  // the design without its stored versions (they are not part of undo: an undo keeps the version list)
  const histJson = () => JSON.stringify(state, (k, v) => (k === 'versions' || k === 'script' ? undefined : v));
  function histInit() { hist.last = histJson(); hist.undo = []; hist.redo = []; hist.t = 0; histButtons(); }
  /** Record the design after a change. Edits less than 0.8 s apart (typing, dragging) merge into one step. */
  function histRecord(force) {
    if (hist.last === null) { histInit(); return; }
    const now = histJson();
    if (now === hist.last) return;
    const t = Date.now();
    const merge = hist.hold === 'pushed' || (!force && !hist.hold && t - hist.t <= 800 && hist.undo.length);
    if (hist.hold === 'start') hist.hold = 'pushed';
    if (!merge) { hist.undo.push(hist.last); if (hist.undo.length > 200) hist.undo.shift(); }
    hist.last = now; hist.redo = []; hist.t = force ? 0 : t; histButtons();
  }
  function histGo(dir) {
    const from = dir < 0 ? hist.undo : hist.redo, to = dir < 0 ? hist.redo : hist.undo;
    if (!from.length) { toast(dir < 0 ? 'Nothing to undo' : 'Nothing to redo', 1400); return; }
    histRecord(true);
    to.push(hist.last);
    const keepVersions = state.versions, keepScript = state.script;
    state = normalize(JSON.parse(from.pop()));
    state.versions = keepVersions || [];
    if (typeof keepScript === 'string') state.script = keepScript;
    hist.last = histJson(); hist.t = 0;
    resetViews(); save(); markDirty(); histButtons(); showName(); renderCfgBar(); showTab(active);
    toast(dir < 0 ? 'Undone · ' + hist.undo.length + ' more' : 'Redone · ' + hist.redo.length + ' more', 1400);
  }
  function histButtons() {
    const u = $('#undoBtn'), r = $('#redoBtn');
    if (u) { u.disabled = !hist.undo.length; u.title = 'Undo (Ctrl+Z)' + (hist.undo.length ? ' · ' + hist.undo.length + ' steps' : ''); }
    if (r) { r.disabled = !hist.redo.length; r.title = 'Redo (Ctrl+Shift+Z or Ctrl+Y)' + (hist.redo.length ? ' · ' + hist.redo.length + ' steps' : ''); }
  }
  function renameDesign() {
    const inp = h('input', { type: 'text', class: 'in', value: state.name || '', id: 'rename-in', 'aria-label': 'Design name' });
    const ok = () => { const v = inp.value.trim(); if (v && v !== state.name) { state.name = v; save(); markDirty(); } showName(); document.querySelector('.modal') && document.querySelector('.modal').remove(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    showDialog('Rename the design', [h('p', { class: 'hint' }, 'The name is saved with the design and used for file names.'), inp, h('div', { class: 'acts', style: 'margin-top:10px' }, h('button', { class: 'btn pri', type: 'button', onclick: ok }, 'Rename'))]);
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  }

  // ───────── surface pickers ─────────
  /** Sequential rows, as [index, label]. */
  function seqRows() { return state.rows.map((r, i) => [i, (i + 1) + ' · ' + (r.name || surfaceSummary(r).split(' · ')[0])]).filter(([i]) => !state.rows[i].ns); }
  function surfaceName(k) { if (k === null || k === undefined) return 'image'; const r = state.rows[k]; return r ? (k + 1) + (r.name ? ' · ' + r.name : '') : String(k + 1); }
  /** A saved surface choice, or null (the image) if it no longer exists. */
  function viewSurface(key) { const k = state.views[key]; return Number.isInteger(k) && k >= 0 && k < state.rows.length && !state.rows[k].ns ? k : null; }
  function surfaceSelect(label, key, after, id, firstLabel) {
    const cur = viewSurface(key);
    return select(label, cur === null ? '' : String(cur), [['', firstLabel || 'Image (last surface)']].concat(seqRows().map(([i, l]) => [String(i), l])), (v) => { state.views[key] = v === '' ? null : +v; save(); after(); }, id);
  }
  /** The Poincaré result cut at the chosen surface (cut = its index), or as computed. */
  function pcView() {
    const d = pol.pc, k = viewSurface('sphere');
    if (!d || k === null) return d;
    const keep = (sp) => sp.surface <= k, idx = d.surfaces.map((s, i) => (keep(s) ? i : -1)).filter((i) => i >= 0);
    if (idx.length === d.surfaces.length) return d;
    return Object.assign({}, d, { cut: k, surfaces: idx.map((i) => d.surfaces[i]), states: d.states.map((st) => Object.assign({}, st, { steps: idx.map((i) => st.steps[i]) })) });
  }

  // ═════════ RAYS TAB: every ray at every surface, as a table ═════════
  const TRACK_GROUPS = [
    ['position', 'Positions', 'Global x, y, z and local x, y on the surface.'],
    ['direction', 'Directions and angles', 'Direction after the surface, angles of incidence and exitance, refractive index on each side.'],
    ['path', 'Path lengths', 'Geometric path from the previous point and the cumulative optical path.'],
    ['polarization', 'Polarization', 'Transmission, diattenuation, and retardance; throughput and ellipse for a polarized input. Off: coatings and Jones matrices are skipped when rays are only drawn (the Lens tab and this table), which makes those traces faster.'],
    ['jones', 'Jones matrices', 'Cumulative Jones matrix, eight numbers per row (needs Polarization).']];
  const COLS = { ray: ['Ray', ''], field: ['Field', ''], wl_nm: ['λ', 'nm'], pupil_x: ['Pupil x', 'mm'], pupil_y: ['Pupil y', 'mm'], status: ['Status', ''], stopped_at: ['Stopped at', ''], surface: ['Surface', ''], interaction: ['Event', ''],
    x: ['x', 'mm'], y: ['y', 'mm'], z: ['z', 'mm'], local_x: ['Local x', 'mm'], local_y: ['Local y', 'mm'], kx: ['kx', ''], ky: ['ky', ''], kz: ['kz', ''], aoi_deg: ['AOI', '°'], aoe_deg: ['AOE', '°'], n_in: ['n in', ''], n_out: ['n out', ''],
    path_mm: ['Path', 'mm'], opl_mm: ['OPL', 'mm'], transmission: ['Transmission', ''], diattenuation: ['Diattenuation', ''], retardance_deg: ['Retardance', '°'], throughput: ['Throughput', ''], psi_deg: ['ψ', '°'], chi_deg: ['χ', '°'],
    jxx_re: ['Jxx re', ''], jxx_im: ['Jxx im', ''], jxy_re: ['Jxy re', ''], jxy_im: ['Jxy im', ''], jyx_re: ['Jyx re', ''], jyx_im: ['Jyx im', ''], jyy_re: ['Jyy re', ''], jyy_im: ['Jyy im', ''] };
  const COL_TIP = { ray: 'Counted from 1 in launch order', pupil_x: 'Launch point on the first vertex plane (or the stop when aiming)', stopped_at: 'Surface where the ray was stopped', local_x: 'In the surface’s own frame', kx: 'Unit direction after the surface', transmission: 'Unpolarized power transmittance from the start', retardance_deg: 'Geometric rotation removed', throughput: 'For the Lens-tab input polarization', jxx_re: 'First-surface (s, p) to this surface’s exit (s′, p′)' };
  const INT_COLS = new Set(['ray', 'field', 'surface', 'stopped_at']);
  const STATUS_TXT = { ok: 'through', vignetted: 'vignetted', missed: 'missed', evanescent: 'evanescent', coating_error: 'coating error', unsupported: 'unsupported' };
  const colLabel = (c) => { const [l, u] = COLS[c] || [c, '']; return u ? l + ' (' + u + ')' : l; };
  const rt = { data: null, stale: true, order: null, sort: null, dir: 1, filter: 'all', sel: -1, rh: 26, busy: false, ms: 0, body: null, win: null };
  const fmtInt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const fmtBytes = (b) => (b < 1024 * 1024 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(b < 1e8 ? 1 : 0) + ' MB');
  function fmtNum(v, dg) {
    if (v === 0) return '0';
    const a = Math.abs(v);
    const s = a >= 1e-4 && a < Math.pow(10, dg) ? String(Number(v.toPrecision(dg))) : v.toExponential(dg - 1).replace(/\.?0+e/, 'e');
    return s.replace('-', '−');
  }
  function fmtCell(c, v, dg) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') return c === 'status' ? STATUS_TXT[v] || v : c === 'interaction' ? (v === 'tir' ? 'TIR' : v) : v;
    if (INT_COLS.has(c)) return String(v + 1);
    return fmtNum(v, dg);
  }
  const colWidth = (c, dg) => (c === 'status' ? 96 : c === 'interaction' ? 72 : c === 'wl_nm' ? 76 : INT_COLS.has(c) ? (c === 'stopped_at' ? 84 : 62) : dg <= 4 ? 82 : dg <= 6 ? 98 : 134);
  function buildRays() {
    const vt = h('div', { class: 'vt', id: 'rtView', tabindex: '0', role: 'region', 'aria-label': 'Ray data table' }, h('table', { class: 'rt', id: 'rtTable' }));
    vt.addEventListener('scroll', () => { if (!rt.raf) rt.raf = requestAnimationFrame(() => { rt.raf = 0; renderRtRows(false); }); });
    vt.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-i]'); if (!tr) return; const i = +tr.dataset.i; rt.sel = rt.sel === i ? -1 : i; renderRtRows(true); renderRtSel(); });
    return h('section', { class: 'tab split rays', id: 'tab-rays' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' },
        h('h2', null, 'Ray data', h('span', { class: 'seg', id: 'rtFilter', style: 'text-transform:none;letter-spacing:0' }), h('span', { class: 'status', id: 'rtStatus' }),
          h('span', { class: 'xbtns' }, h('button', { class: 'xb', type: 'button', id: 'rtCsv', title: 'Download every row (in the current order and filter) as CSV, at full precision', onclick: exportRaysCsv }, 'CSV'))),
        h('div', { class: 'vtbody' }, vt),
        h('div', { class: 'rtfoot', id: 'rtSel' }))),
      h('div', { class: 'col' }, h('div', { class: 'tiles', id: 'rtTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Table'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'rtForm' }))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Tracked ray data'), h('div', { class: 'body', id: 'rtTrack' }))));
  }
  function renderRtForm() {
    const t = state.track, rows = seqRows();
    const at = t.at === 'all' || t.at === 'last' || rows.some(([i]) => i === t.at) ? String(t.at) : 'all';
    $('#rtForm').replaceChildren(
      select('Rows', at, [['all', 'Every surface (a row per hit)'], ['last', 'Last surface each ray reached']].concat(rows.map(([i, l]) => [String(i), 'Surface ' + l])), (v) => { t.at = v === 'all' || v === 'last' ? v : +v; save(); computeRays(); }, 'rt-at'),
      select('Rays', state.src.kind === 'list' ? 'lens' : String(t.src), state.src.kind === 'list' ? [['lens', 'The ray list (Lens tab)']] : [['lens', 'As on the Lens tab'], ['11', '11 × 11 pupil grid'], ['21', '21 × 21 pupil grid'], ['41', '41 × 41 pupil grid'], ['81', '81 × 81 pupil grid']], (v) => { t.src = v; save(); computeRays(); }, 'rt-src'),
      select('Row limit', String(t.maxRows), [['10000', '10 000'], ['100000', '100 000'], ['500000', '500 000']], (v) => { t.maxRows = +v; save(); computeRays(); }, 'rt-max'),
      select('Digits shown', String(t.digits), [['4', '4'], ['6', '6'], ['10', '10']], (v) => { t.digits = +v; save(); renderRaysHead(); }, 'rt-dig'),
      h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: computeRays }, 'Trace rays')));
  }
  function renderRtTrack() {
    const t = state.track;
    const items = TRACK_GROUPS.map(([k, label, hint]) => {
      const dis = k === 'jones' && !t.polarization, c = h('input', { type: 'checkbox', id: 'rt-tk-' + k });
      c.checked = !!t[k] && !dis; c.disabled = dis;
      c.addEventListener('change', () => { t[k] = c.checked; if (k === 'polarization') changed(false); else { save(); markDirty(); } renderRtTrack(); computeRays(); });
      return h('div', { class: 'tk' + (dis ? ' dis' : '') }, h('label', { class: 'ck' }, c, h('b', null, label)), h('p', { class: 'hint' }, hint));
    });
    $('#rtTrack').replaceChildren(...items, h('p', { class: 'hint', style: 'margin-top:8px' }, 'Saved with the design. Ray, field, wavelength, pupil point, status, surface, and event are always kept. Rays, fields, and surfaces are counted from 1.'));
  }
  function rtReq() {
    const t = state.track, rows = seqRows(), grid = t.src !== 'lens' && state.src.kind !== 'list';
    const src = sourceWire(grid ? +t.src : undefined);
    if (grid) src.pattern = 'grid';
    const at = t.at === 'all' || t.at === 'last' || rows.some(([i]) => i === t.at) ? t.at : 'all';
    return Object.assign(traceReq('ray_table'), { source: src, surface: at, track: { position: t.position, direction: t.direction, path: t.path, polarization: t.polarization, jones: t.jones && t.polarization }, max_rows: t.maxRows });
  }
  function computeRays() {
    if (rt.busy) { rt.again = true; return; }
    let req;
    try { req = rtReq(); } catch (e) { rt.data = null; rt.err = e.message; renderRayTable(); return; }
    rt.busy = true; rt.stale = false; $('#rtStatus').textContent = 'tracing…';
    const t0 = performance.now();
    runAsync(req).then((d) => {
      if (!d || d.error) { rt.data = null; rt.err = d ? d.error : 'no result'; }
      else { const vt = $('#rtView'); if (vt && (!rt.data || rt.data.columns.join() !== d.columns.join() || rt.data.rows.length !== d.rows.length)) { vt.scrollTop = 0; } rt.data = d; rt.err = null; rt.ms = performance.now() - t0; if (rt.sel >= d.rows.length) rt.sel = -1; if (rt.sort && d.columns.indexOf(rt.sort) < 0) rt.sort = null; applyRtOrder(); }
    }).finally(() => { rt.busy = false; if (active === 'rays') renderRayTable(); if (rt.again) { rt.again = false; computeRays(); } });
  }
  function applyRtOrder() {
    const d = rt.data;
    if (!d) { rt.order = null; return; }
    const si = d.columns.indexOf('status'), idx = [];
    for (let i = 0; i < d.rows.length; i++) { const ok = d.rows[i][si] === 'ok'; if (rt.filter === 'all' || (rt.filter === 'ok') === ok) idx.push(i); }
    const c = rt.sort === null ? -1 : d.columns.indexOf(rt.sort), dir = rt.dir;
    if (c >= 0) idx.sort((a, b) => { const x = d.rows[a][c], y = d.rows[b][c]; if (x === y) return a - b; if (x === null) return 1; if (y === null) return -1; return (x < y ? -1 : 1) * dir; });
    rt.order = idx;
  }
  function renderRayTable() {
    if (!$('#rtForm')) return;
    renderRtForm(); renderRtTrack();
    $('#rtFilter').replaceChildren(...[['all', 'All rows'], ['ok', 'Rays through'], ['stopped', 'Stopped rays']].map(([k, l]) => h('button', { type: 'button', class: rt.filter === k ? 'on' : '', onclick: () => { rt.filter = k; applyRtOrder(); renderRayTable(); } }, l)));
    const d = rt.data;
    if (!d) {
      $('#rtTiles').replaceChildren(); rt.body = null;
      $('#rtStatus').textContent = rt.busy ? 'tracing…' : rt.err || '';
      $('#rtTable').replaceChildren(h('caption', null, rt.busy ? 'Tracing…' : rt.err ? 'No table: ' + rt.err : 'No table yet.'));
      renderRtSel(); return;
    }
    const si = d.columns.indexOf('status'), through = new Set(), stopped = new Set();
    for (const r of d.rows) (r[si] === 'ok' ? through : stopped).add(r[0]);
    $('#rtTiles').replaceChildren(
      tile('Rows', fmtInt(d.rows.length), d.truncated ? 'row limit reached' : rt.order.length === d.rows.length ? 'all shown' : fmtInt(rt.order.length) + ' shown'),
      tile('Rays', fmtInt(d.rays), fmtInt(through.size) + ' through, ' + fmtInt(stopped.size) + ' stopped'),
      tile('Columns', String(d.columns.length), d.geometric ? 'polarization off' : 'with polarization'),
      tile('Memory', fmtBytes(d.rows.length * d.columns.length * 8), 'about, at 8 bytes a value'));
    $('#rtStatus').textContent = 'in ' + rt.ms.toFixed(0) + ' ms';
    renderRaysHead();
  }
  function renderRaysHead() {
    const d = rt.data, tb = $('#rtTable');
    if (!d || !tb) return;
    const dg = state.track.digits, ws = d.columns.map((c) => colWidth(c, dg));
    const cg = h('colgroup', null, ws.map((w) => h('col', { style: 'width:' + w + 'px' })));
    const th = h('thead', null, h('tr', null, d.columns.map((c) => h('th', { class: c === 'status' || c === 'interaction' ? 'l' : '', title: (COL_TIP[c] ? COL_TIP[c] + '. ' : '') + 'Tap to sort', 'aria-sort': rt.sort === c ? (rt.dir > 0 ? 'ascending' : 'descending') : 'none',
      onclick: () => { if (rt.sort === c) { if (rt.dir > 0) rt.dir = -1; else rt.sort = null; } else { rt.sort = c; rt.dir = 1; } applyRtOrder(); renderRaysHead(); } }, colLabel(c), rt.sort === c ? h('span', { class: 'arr' }, rt.dir > 0 ? ' ▲' : ' ▼') : ''))));
    rt.body = h('tbody');
    tb.style.width = ws.reduce((a, b) => a + b, 0) + 'px';
    tb.replaceChildren(cg, th, rt.body);
    rt.win = null; renderRtRows(true); renderRtSel();
  }
  function renderRtRows(force) {
    const d = rt.data, vt = $('#rtView');
    if (!d || !rt.body || !vt || !rt.order) return;
    const n = rt.order.length, rh = rt.rh, head = 30, cols = d.columns, nc = cols.length, dg = state.track.digits;
    const first = Math.max(0, Math.floor((vt.scrollTop - head) / rh) - 10), last = Math.min(n, Math.ceil((vt.scrollTop + vt.clientHeight) / rh) + 10);
    if (!force && rt.win && rt.win[0] === first && rt.win[1] === last) return;
    rt.win = [first, last];
    if (!n) {
      const tr = document.createElement('tr'), td = document.createElement('td'); tr.className = 'sp'; td.colSpan = nc; td.className = 'empty';
      td.textContent = rt.filter === 'stopped' ? 'No stopped rays: every ray got through.' : rt.filter === 'ok' ? 'No ray got through.' : 'No rows.';
      tr.appendChild(td); rt.body.replaceChildren(tr); return;
    }
    const spacer = (px) => { const tr = document.createElement('tr'), td = document.createElement('td'); tr.className = 'sp'; td.colSpan = nc; td.style.height = px + 'px'; tr.appendChild(td); return tr; };
    const frag = document.createDocumentFragment();
    frag.appendChild(spacer(first * rh));
    const stringCol = cols.map((c) => c === 'status' || c === 'interaction'), si = cols.indexOf('status');
    for (let q = first; q < last; q++) {
      const i = rt.order[q], r = d.rows[i], tr = document.createElement('tr');
      tr.dataset.i = i;
      if (i === rt.sel) tr.className = 'on'; else if (r[si] !== 'ok') tr.className = 'stop';
      for (let k = 0; k < nc; k++) { const td = document.createElement('td'); td.textContent = fmtCell(cols[k], r[k], dg); if (stringCol[k]) td.className = 'l'; tr.appendChild(td); }
      frag.appendChild(tr);
    }
    frag.appendChild(spacer((n - last) * rh));
    rt.body.replaceChildren(frag);
  }
  function renderRtSel() {
    const el = $('#rtSel'), d = rt.data;
    if (!el) return;
    if (!d || rt.sel < 0 || !d.rows[rt.sel]) { el.replaceChildren(h('span', { class: 'hint' }, d ? 'Tap a column heading to sort, a row to select it.' : '')); return; }
    const r = d.rows[rt.sel], ray = r[0], fromLens = state.track.src === 'lens' || state.src.kind === 'list';
    el.replaceChildren(h('span', null, 'Ray ' + (ray + 1) + (r[d.columns.indexOf('surface')] !== null ? ' at surface ' + (r[d.columns.indexOf('surface')] + 1) : '') + ' · ' + (STATUS_TXT[r[d.columns.indexOf('status')]] || '')),
      fromLens ? h('button', { class: 'btn sm', type: 'button', onclick: () => { lens.sel = ray; lens.side = 'ray'; showTab('lens'); } }, 'Open in the ray inspector') : h('span', { class: 'hint' }, 'Set Rays to “As on the Lens tab” to open it in the ray inspector.'));
  }
  function exportRaysCsv() {
    const d = rt.data;
    if (!d) { toast('No ray data yet'); return; }
    const q = (s) => (/[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
    const out = [d.columns.map((c) => q(colLabel(c))).join(',')];
    for (const i of rt.order) { const r = d.rows[i]; out.push(d.columns.map((c, k) => { const v = r[k]; return v === null || v === undefined ? '' : typeof v === 'string' ? q(fmtCell(c, v)) : INT_COLS.has(c) ? String(v + 1) : String(v); }).join(',')); }
    download(fileStem() + '-rays.csv', 'text/csv', '﻿' + out.join('\n'));
    toast('Saved ' + fmtInt(out.length - 1) + ' rows as ' + fileStem() + '-rays.csv');
  }
  refreshers.rays = () => { renderRayTable(); if (rt.stale || !rt.data) computeRays(); };


