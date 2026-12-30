  // ═════════ GHOSTS TAB ═════════
  const gh = { field: 0, data: null, stale: true, sel: 0, n: 5, threshold: 1e-6, maxHits: 24, layout: null, rays: [], view: { yaw: 0, pitch: 0, scale: 4, cx: 0, cy: 0, fit: true }, tab: 'ghost', err: null, mode: 'ghost', sp: null, spSel: 0 };
  function buildGhost() {
    const cv = h('canvas', { 'aria-label': 'Layout showing the nominal path and the selected ghost path' });
    const vb = (label, yaw, pitch) => h('button', { class: 'btn sm', type: 'button', onclick: () => { gh.view.yaw = yaw; gh.view.pitch = pitch; gh.view.fit = true; drawGhost(); } }, label);
    gh.cv = cv; bindView(cv, gh, () => {});
    const det = h('canvas', { id: 'ghDet', 'aria-label': 'Where each path lands on the detector' });
    return h('section', { class: 'tab split', id: 'tab-ghost' },
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1.25' }, h('h2', null, 'Paths in the layout', h('span', { class: 'status', id: 'ghStatus' }), h('span', { class: 'viewbtns' }, vb('Side', 0, 0), vb('Top', 0, Math.PI / 2), vb('3D', -0.7, 0.4))), h('div', { class: 'view' }, cv)),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', { id: 'ghDetT' }, 'Detector'), ' ', h('span', { class: 'legend', id: 'ghLegend', style: 'text-transform:none;letter-spacing:0;font-weight:400' })), h('div', { class: 'view', style: 'min-height:170px' }, det))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'ghTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Search'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'ghForm' }),
          h('p', { class: 'hint', style: 'margin-top:8px' }, 'Every interface splits each ray into a reflected and a transmitted branch; a grating splits it into every propagating diffraction order. Rows of the prescription that describe the same surface are merged into one physical surface, and the last row is the detector. Only light landing inside the semi-diameter of the detector is counted, so give the last surface the size of your sensor or eye box. Uses the source, field, and input polarization from the Lens tab. Polarization ray splitting instead follows every reflected and transmitted wave with its full polarization (both o and e modes in a crystal), adds the rows marked non-sequential (prism side faces) to the scene, and also reports the light that leaves the system.'))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', { id: 'ghPanelT' }, 'Paths reaching the detector'), h('div', { class: 'body', id: 'ghList' }))));
  }
  function computeGhost() {
    $('#ghStatus').textContent = 'computing…';
    const t0 = performance.now(), my = (gh.job = (gh.job || 0) + 1);
    if (gh.field >= fieldList().length) gh.field = 0;
    let req;
    try {
      req = gh.mode === 'split' ? traceReq('split', { n: Math.min(gh.n, 7), field: gh.field, threshold: Math.max(gh.threshold, 1e-8), max_hits: gh.maxHits, max_scatter: gh.maxScatter === undefined ? 1 : gh.maxScatter })
        : traceReq('ghosts', { n: gh.n, field: gh.field, threshold: gh.threshold, max_hits: gh.maxHits, max_scatter: gh.maxScatter === undefined ? 1 : gh.maxScatter });
    } catch (e) { gh.data = null; gh.sp = null; gh.layout = null; gh.err = e.message; $('#ghStatus').textContent = e.message; renderGhost(); return; }
    // the search runs in a background worker; the layout is quick and stays here
    callAsync(req).then((r) => {
      if (my !== gh.job) return;
      try {
        if (r.error) throw new Error(r.error);
        gh.layout = call({ cmd: 'layout', prescription: prescription(), wl: state.wl / 1000 });
        gh.stale = false; gh.err = null; gh.view.fit = true;
        if (gh.mode === 'split') {
          gh.sp = r; if (gh.spSel >= gh.sp.paths.length) gh.spSel = 0;
          const nb = gh.sp.rays.reduce((t, x) => t + x.branches.length, 0);
          $('#ghStatus').textContent = gh.sp.rays.length + ' rays, ' + nb + ' branches in ' + (performance.now() - t0).toFixed(0) + ' ms' + (gh.sp.truncated ? ' (branch limit reached, results incomplete)' : '');
        } else {
          gh.data = r; if (gh.sel >= gh.data.paths.length) gh.sel = 0;
          $('#ghStatus').textContent = gh.data.launched + ' rays, ' + gh.data.arrivals.length + ' arrivals in ' + (performance.now() - t0).toFixed(0) + ' ms' + (gh.data.truncated ? ' (branch limit reached, results incomplete)' : '');
        }
      } catch (e) { gh.data = null; gh.sp = null; gh.layout = null; gh.err = e.message; $('#ghStatus').textContent = e.message; }
      renderGhost();
    });
  }
  const pw = (x) => (x === null || x === undefined ? '—' : x >= 0.001 ? (100 * x).toFixed(x >= 0.1 ? 1 : 3) + ' %' : x.toExponential(2).replace('-', '−'));
  function renderGhost() {
    $('#ghForm').replaceChildren(...[
      select('Search', gh.mode, [['ghost', 'Ghost paths (scalar Fresnel splitting)'], ['split', 'Polarization ray splitting (crystals, side faces, grating orders)']], (v) => { gh.mode = v; if (v === 'split' && gh.n > 7) gh.n = 5; computeGhost(); }, 'gh-mode'),
      fieldList().length > 1 ? select('Field', String(gh.field || 0), fieldList().map((f, i) => [String(i), fieldLabel(i)]), (v) => { gh.field = +v; computeGhost(); }, 'gh-field') : null,
      select('Drop branches below', String(gh.threshold), [['0.0001', '1e−4 of input'], ['0.00001', '1e−5'], ['0.000001', '1e−6'], ['1e-7', '1e−7'], ['1e-8', '1e−8']], (v) => { gh.threshold = +v; computeGhost(); }, 'gh-thr'),
      select('Rays across the pupil', String(gh.n), [['1', '1 (axis ray)'], ['3', '3 × 3'], ['5', '5 × 5'], ['7', '7 × 7']].concat(gh.mode === 'split' ? [] : [['11', '11 × 11']]), (v) => { gh.n = +v; computeGhost(); }, 'gh-n'),
      field('Most interactions per branch', gh.maxHits, (v) => { gh.maxHits = clamp(Math.round(v || 24), 2, 80); computeGhost(); }, { id: 'gh-max' }),
      state.rows.some((r) => r.sc) ? select('Scattering events per branch', String(gh.maxScatter === undefined ? 1 : gh.maxScatter), [['0', 'None (specular only)'], ['1', 'One'], ['2', 'Two']], (v) => { gh.maxScatter = +v; computeGhost(); }, 'gh-msc') : null,
      h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: computeGhost }, gh.mode === 'split' ? 'Split rays' : 'Find ghosts'))].filter(Boolean));
    if (gh.mode === 'split') { renderSplit(); return; }
    $('#ghPanelT').textContent = 'Paths reaching the detector';
    const d = gh.data, list = $('#ghList');
    if (!d) { list.replaceChildren(h('p', { class: 'hint' }, gh.err || 'No result yet.')); $('#ghTiles').replaceChildren(); drawGhost(); return; }
    const ghosts = d.paths.filter((p) => !p.nominal), worst = ghosts[0];
    $('#ghTiles').replaceChildren(
      tile('Nominal path', pw(d.nominal_power), d.nominal_power > 0 ? POL_NAMES[state.pol.kind] + ' input' : 'did not reach the detector'),
      tile('All ghosts', pw(d.ghost_power), ghosts.length + ' paths above threshold'),
      tile('Ghost / nominal', d.nominal_power > 0 ? pw(d.ghost_power / d.nominal_power) : '—', 'total stray light ratio'),
      tile('Strongest ghost', worst ? pw(worst.power) : '—', worst ? worst.reflections + ' reflections' : 'none found'));
    const names = d.surfaces.map((sf, i) => (i + 1) + ' = ' + sf.name + (sf.rows.length > 1 ? ' (rows ' + sf.rows.map((r) => r + 1).join(', ') + ')' : '')).join('  ·  ');
    list.replaceChildren(h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Physical surfaces: ' + names + '. In a path, T is transmitted and R is reflected; ~ marks a scattering event (surfaces with a scatter model).'),
      h('div', { class: 'rows' }, d.paths.slice(0, 60).map((p, i) => h('div', { class: 'srow' + (i === gh.sel ? ' open' : '') },
        h('button', { class: 'head', type: 'button', onclick: () => { gh.sel = i; renderGhost(); } },
          h('span', { class: 'num' }, String(i + 1)),
          h('span', { style: 'min-width:0' }, h('div', { class: 'ttl' }, p.nominal ? 'Nominal path' : p.scattered ? 'Scattered light' + (p.reflections ? ', ' + p.reflections + ' reflection' + (p.reflections > 1 ? 's' : '') : '') : p.reflections === 0 ? 'Direct leak, no reflections' : p.reflections + '-reflection ghost'),
            h('div', { class: 'sub', style: 'white-space:normal' }, p.steps.map((st) => (st[0] + 1) + st[1] + (st[2] === 'scatter' ? '~' : st.length > 2 ? '(' + (st[2] > 0 ? '+' : '') + st[2] + ')' : '')).join(' ') + (p.scattered ? ' · scattered' + (p.depolarized > 0 ? ', ' + num(100 * p.depolarized, 0) + ' % depolarized' : '') : ''))),
          h('span', { style: 'text-align:right;font:12.5px var(--mono)' }, pw(p.power), h('div', { style: 'color:var(--mute)' }, p.nominal ? 'spot ' + num(p.rms * 1000, 0) + ' µm' : p.rel === null ? '' : '×' + p.rel.toExponential(1).replace('-', '−') + ' · spot ' + (p.rms >= 1 ? num(p.rms, 1) + ' mm' : num(p.rms * 1000, 0) + ' µm'))))))),
      d.paths.length > 60 ? h('p', { class: 'hint' }, (d.paths.length - 60) + ' weaker paths not listed.') : null);
    drawGhost();
  }
  const exitName = (d, k) => (k === null || k === undefined ? 'detector' : (k + 1) + ' ' + d.surfaces[k].name);
  // the first branch (over all rays) on an aggregated path: its polarization stands for the path
  const spBranch = (d, path) => { for (const r of d.rays) { const b = r.branches.find((x) => x.path === path); if (b) return b; } return null; };
  function renderSplit() {
    const d = gh.sp, list = $('#ghList');
    $('#ghPanelT').textContent = 'Paths, strongest first';
    if (!d) { list.replaceChildren(h('p', { class: 'hint' }, gh.err || 'No result yet.')); $('#ghTiles').replaceChildren(); drawGhost(); return; }
    const t = d.totals, nesc = d.paths.filter((p) => !p.detected).length;
    $('#ghTiles').replaceChildren(
      tile('Detected', pw(t.detected), d.paths.filter((p) => p.detected).length + ' paths · ' + POL_NAMES[state.pol.kind] + ' input'),
      tile('Escaped', pw(t.escaped), nesc + ' paths leave the system'),
      tile('Below threshold', pw(t.dropped), 'not followed further'),
      tile('Balance', pw(t.detected + t.escaped + t.dropped), 'absorbed or lost: ' + pw(Math.max(0, 1 - t.detected - t.escaped - t.dropped))));
    const names = d.surfaces.map((sf, i) => (i + 1) + ' = ' + sf.name + (sf.nonsequential ? (/side face/i.test(sf.name) ? '' : ' (side face)') : sf.rows.length > 1 ? ' (rows ' + sf.rows.map((r) => r + 1).join(', ') + ')' : '')).join('  ·  ');
    list.replaceChildren(h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Physical surfaces: ' + names + '. T transmitted, R reflected, TIR totally reflected; :o/:e (or :slow/:fast) is the crystal mode the branch continues in, and :m=+1 the diffraction order leaving a grating. Powers are averaged over the launched rays; the polarization shown is that of the first ray on the path.'),
      h('div', { class: 'rows' }, d.paths.slice(0, 60).map((p, i) => {
        const b = spBranch(d, p.path), z0 = (x) => (Math.abs(x) < 1e-9 ? 0 : x), pz = b ? (b.dop > 1e-6 ? 'ψ ' + num(z0(b.psi_deg), 1) + '° χ ' + num(z0(b.chi_deg), 1) + '° · DOP ' + num(b.dop, 3) : 'unpolarized') : '';
        return h('div', { class: 'srow' + (i === gh.spSel ? ' open' : '') },
          h('button', { class: 'head', type: 'button', onclick: () => { gh.spSel = i; renderGhost(); } },
            h('span', { class: 'num' }, String(i + 1)),
            h('span', { style: 'min-width:0' }, h('div', { class: 'ttl' }, p.detected ? 'Reaches the detector' : 'Leaves through ' + exitName(d, p.exit_surface)),
              h('div', { class: 'sub', style: 'white-space:normal' }, p.path.replace(/ (detector|out)$/, ''))),
            h('span', { style: 'text-align:right;font:12.5px var(--mono)' }, pw(p.power), h('div', { style: 'color:var(--mute)' }, pz))));
      })),
      d.paths.length > 60 ? h('p', { class: 'hint' }, (d.paths.length - 60) + ' weaker paths not listed.') : null);
    drawGhost();
  }
  function drawSplitDet() {
    const d = gh.sp, { g, w, h: hh } = fitCanvas($('#ghDet'));
    $('#ghLegend').replaceChildren(h('span', null, h('i', { style: 'border-color:' + css('--accent') }), 'detected'), h('span', null, h('i', { style: 'border-color:' + css('--pick') }), 'selected'), h('span', null, h('i', { style: 'border-color:' + css('--mute') }), 'escaping'), h('span', null, 'line weight ∝ log power'));
    $('#ghDetT').textContent = 'Polarization of the selected path';
    const p = d && d.paths[gh.spSel], b = p && spBranch(d, p.path);
    g.fillStyle = css('--mute'); g.font = '13px ' + css('--body'); g.textAlign = 'left';
    if (!b) { g.fillText(d ? 'No paths above the threshold.' : '', 14, 24); return; }
    const r = Math.min(hh / 2 - 26, w / 4), x = 20 + r, y = hh / 2;
    drawEllipse(g, x, y, r, b.psi_deg, b.chi_deg, b.dop, css('--pick'), b.stokes[3]);
    const tx = x + r + 24, line = (k, v, i) => { g.fillStyle = css('--mute'); g.font = '12px ' + css('--body'); g.fillText(k, tx, y - 46 + i * 19); g.fillStyle = css('--ink'); g.font = '12.5px ' + css('--mono'); g.fillText(v, tx + 108, y - 46 + i * 19); };
    g.fillStyle = css('--ink'); g.font = '600 12.5px ' + css('--body'); g.fillText('Path ' + (gh.spSel + 1) + ' · ' + (p.detected ? 'at the detector' : 'leaving ' + exitName(d, p.exit_surface)), tx, y - 68);
    const s0 = b.stokes[0] || 1;
    [['Power (this ray)', pw(b.power)], ['Azimuth ψ', b.psi_deg === null ? '—' : num(Math.abs(b.psi_deg) < 1e-9 ? 0 : b.psi_deg, 2) + '°'], ['Ellipticity χ', b.chi_deg === null ? '—' : num(Math.abs(b.chi_deg) < 1e-9 ? 0 : b.chi_deg, 2) + '°'], ['Degree of pol.', num(b.dop, 4)], ['S₁ S₂ S₃ / S₀', [1, 2, 3].map((i) => num(Math.abs(b.stokes[i] / s0) < 1e-9 ? 0 : b.stokes[i] / s0, 3)).join('  ')], ['Optical path', num(b.opl, 4) + ' mm']].forEach(([k, v], i) => line(k, v, i));
  }
  function drawGhost() {
    if (active !== 'ghost') return;
    if (gh.mode === 'split') {
      const d = gh.sp; gh.rays = [];
      gh.labelOf = (row) => { if (!d) return ''; const k = d.surfaces.findIndex((sf) => sf.rows[0] === row); return k >= 0 ? String(k + 1) : ''; };
      if (d) {
        const sel = d.paths[gh.spSel], lt = Math.log10(Math.max(gh.threshold, 1e-8)), wt = (x) => 0.6 + 1.6 * clamp((Math.log10(Math.max(x, 1e-30)) - lt) / -lt, 0, 1);
        const later = [];
        for (const r of d.rays) for (const b of r.branches) {
          const ray = { points: b.points, status: 'ok', color: b.detected ? '--accent' : '--mute', alpha: b.detected ? 0.75 : 0.5, width: wt(b.power), nofit: !b.detected && b.power < 0.01 };
          if (sel && b.path === sel.path) later.push(Object.assign(ray, { color: '--pick', alpha: 1, width: 1 + wt(b.power) })); else gh.rays.push(ray);
        }
        gh.rays.push(...later);
      }
      const keep = gh.sel; gh.sel = -1; drawScene(gh); gh.sel = keep;
      drawSplitDet(); return;
    }
    const d = gh.data;
    gh.rays = [];
    gh.labelOf = (row) => { if (!d) return ''; const k = d.surfaces.findIndex((sf) => sf.rows[0] === row); return k >= 0 ? String(k + 1) : ''; };
    if (d) {
      const nomI = d.paths.findIndex((p) => p.nominal);
      d.paths.slice(0, 12).forEach((p, i) => { if (i !== gh.sel && i !== nomI) gh.rays.push({ points: p.points, status: 'ok', color: '--mute', alpha: 0.35, width: 1, nofit: true }); });
      if (nomI >= 0 && nomI !== gh.sel) gh.rays.push({ points: d.paths[nomI].points, status: 'ok', color: '--accent', alpha: 0.9, width: 1.6 });
      if (d.paths[gh.sel]) gh.rays.push({ points: d.paths[gh.sel].points, status: 'ok', color: '--pick', alpha: 1, width: 2.6 });
    }
    gh.sel = gh.sel || 0; const keep = gh.sel; gh.sel = -1; drawScene(gh); gh.sel = keep;
    // detector map
    $('#ghDetT').textContent = 'Detector';
    const { g, w, h: hh } = fitCanvas($('#ghDet'));
    $('#ghLegend').replaceChildren(h('span', null, h('i', { style: 'border-color:' + css('--accent') }), 'nominal'), h('span', null, h('i', { style: 'border-color:' + css('--pick') }), 'selected'), h('span', null, h('i', { style: 'border-color:' + css('--mute') }), 'other ghosts'), h('span', null, 'dot area ∝ log power'));
    if (!d || !d.arrivals.length) { g.fillStyle = css('--mute'); g.font = '13px ' + css('--body'); g.fillText(d ? 'Nothing reached the detector.' : '', 14, 24); return; }
    const ext = Math.max(1e-6, ...d.arrivals.map((a) => Math.max(Math.abs(a.x), Math.abs(a.y)))) * 1.1, sc = Math.min(w, hh) / 2 - 20, mx = w / 2, my = hh / 2;
    g.strokeStyle = css('--line'); g.lineWidth = 1; g.strokeRect(mx - sc, my - sc, 2 * sc, 2 * sc); g.beginPath(); g.moveTo(mx - sc, my); g.lineTo(mx + sc, my); g.moveTo(mx, my - sc); g.lineTo(mx, my + sc); g.stroke();
    const nomI = d.paths.findIndex((p) => p.nominal), lt = Math.log10(gh.threshold);
    const dot = (a, col, alpha) => { const rr = 1.5 + 4.5 * clamp((Math.log10(Math.max(a.power, 1e-30)) - lt) / (0 - lt), 0, 1); g.globalAlpha = alpha; g.fillStyle = col; g.beginPath(); g.arc(mx + a.x / ext * sc, my - a.y / ext * sc, rr, 0, 7); g.fill(); };
    d.arrivals.forEach((a) => { if (a.path !== nomI && a.path !== gh.sel) dot(a, css('--mute'), 0.45); });
    d.arrivals.forEach((a) => { if (a.path === nomI && a.path !== gh.sel) dot(a, css('--accent'), 0.9); });
    d.arrivals.forEach((a) => { if (a.path === gh.sel) dot(a, css('--pick'), 0.95); });
    g.globalAlpha = 1; g.fillStyle = css('--ink2'); g.font = '11px ' + css('--mono'); g.textAlign = 'left'; g.fillText('box ±' + (ext >= 1 ? num(ext, 2) + ' mm' : num(ext * 1000, 1) + ' µm'), mx - sc, my + sc + 14);
  }
  refreshers.ghost = () => { renderGhost(); if (gh.stale || !gh.data) computeGhost(); };

