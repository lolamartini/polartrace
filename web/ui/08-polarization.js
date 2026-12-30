  // ═════════ POLARIZATION TAB ═════════
  const pol = { metric: 'diattenuation', n: 15, data: null, stale: true, tip: '', field: 0 };
  const METRICS = { diattenuation: ['Diattenuation', '', 4], retardance_deg: ['Retardance', '°', 3], transmission: ['Transmission, unpolarized', '', 4],
    ellipses: ['Output polarization ellipses', '', 0], throughput: ['Throughput for the input state', '', 4], chi_deg: ['Output ellipticity angle', '°', 2], psi_deg: ['Output orientation', '°', 2],
    dop: ['Output degree of polarization', '', 4], depolarization_index: ['Depolarization index (1 = none)', '', 4] };
  const NEEDS_STATE = { ellipses: 1, throughput: 1, chi_deg: 1, psi_deg: 1, dop: 1 };
  function buildPol() {
    const cv = h('canvas', { id: 'polMap', 'aria-label': 'Pupil map' });
    cv.addEventListener('pointerdown', (e) => polPick(e)); cv.addEventListener('pointermove', (e) => { if (pol.drag) sphereMove(e); }); cv.addEventListener('pointerup', (e) => sphereUp(e)); cv.addEventListener('pointercancel', () => { pol.drag = null; }); cv.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') polPick(e); });
    return h('section', { class: 'tab split', id: 'tab-pol' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', { id: 'polView', style: 'min-width:230px;text-transform:none;letter-spacing:0' }), h('span', { id: 'polSeg', style: 'min-width:170px;text-transform:none;letter-spacing:0' }), h('span', { class: 'status', id: 'polStatus' })), h('div', { class: 'view' }, cv))),
      h('div', { class: 'col' }, h('div', { class: 'tiles', id: 'polTiles' }),
        h('div', { class: 'panel' }, h('h2', { id: 'polFormT' }, 'Sampling'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'polForm' }), h('p', { class: 'hint', id: 'polHint', style: 'margin-top:8px' }))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', { id: 'polSubT' }, 'Spot diagram at the last surface'), h('span', { class: 'legend', id: 'polLegend', style: 'text-transform:none;letter-spacing:0;font-weight:400' })),
          h('div', { class: 'view', style: 'min-height:180px' }, h('canvas', { id: 'polSpot', 'aria-label': 'Spot diagram' }), h('canvas', { id: 'polCut', 'aria-label': 'Cuts through the center', style: 'display:none' }), h('div', { id: 'polTable', class: 'body', style: 'display:none;overflow:auto;position:absolute;inset:0' })))));
  }
  function ramp(t) {
    const a = css('--seq-lo'), b = css('--seq-hi'), hx = (s, i) => parseInt(s.slice(1 + 2 * i, 3 + 2 * i), 16);
    return 'rgb(' + [0, 1, 2].map((i) => Math.round(hx(a, i) + (hx(b, i) - hx(a, i)) * t)).join(',') + ')';
  }
  function computePol() {
    $('#polStatus').textContent = 'computing…';
    setTimeout(() => {
      const t0 = performance.now();
      try { if (pol.field >= fieldList().length) pol.field = 0; pol.data = call(traceReq('pupil', { n: pol.n, field: pol.field, surface: viewSurface('pol') })); pol.stale = false;
        for (const p of pol.data.points) if (p.ok) { if (p.depolarization_index == null) p.depolarization_index = 1; if (p.dop == null && p.throughput > 0) p.dop = 1; } $('#polStatus').textContent = pol.data.points.length + ' rays in ' + (performance.now() - t0).toFixed(0) + ' ms'; }
      catch (e) { pol.data = null; $('#polStatus').textContent = e.message; }
      drawPol();
    }, 20);
  }
  function drawScalar() {
    const { g, w, h: hh } = fitCanvas($('#polMap'));
    const [label, unit, dec] = METRICS[pol.metric];
    if (!pol.data) { g.fillStyle = css('--mute'); g.font = '14px ' + css('--body'); g.fillText('No map yet', 16, 28); return; }
    const listMode = state.src.kind === 'list', all = pol.data.points, pts = listMode ? all : all.filter((p) => p.wl_index === 0 || p.wl_index === null);
    const isEll = pol.metric === 'ellipses', key = isEll ? 'throughput' : pol.metric;
    const vals = pts.filter((p) => p.ok && p[key] != null).map((p) => p[key]);
    // round-off (|x| < 1e-12, e.g., a diattenuation of 1e-16) reads as zero
    const zr = (x) => (Math.abs(x) < 1e-12 ? 0 : x);
    const lo = zr(vals.length ? Math.min(...vals) : 0), hi = zr(vals.length ? Math.max(...vals) : 1), mean = zr(vals.reduce((a, b) => a + b, 0) / Math.max(vals.length, 1));
    g.font = '11px ' + css('--mono');
    const barW = Math.max(64, 20 + Math.ceil(Math.max(g.measureText(num(hi, dec) + unit).width, g.measureText(num(lo, dec) + unit).width)));
    const R = pupilRadius() * (listMode ? 1.15 : 1), size = Math.min(w - barW - 36, hh - 44), cell = listMode ? Math.min(28, size / 8) : size / pol.n, ox = (w - barW - size) / 2, oy = (hh - size) / 2;
    const X = (x) => ox + (x / R + 1) / 2 * (size - cell), Y = (y) => oy + (1 - (y / R + 1) / 2) * (size - cell);
    pts.forEach((p) => {
      const v = p[key];
      if (isEll && p.ok && p.chi_deg != null) {
        const cxp = X(p.x) + cell / 2, cyp = Y(p.y) + cell / 2, a = cell * 0.44, b = Math.max(a * Math.abs(Math.tan(p.chi_deg * Math.PI / 180)), 0.6);
        g.strokeStyle = Math.abs(p.chi_deg) < 0.5 ? css('--ink') : p.chi_deg > 0 ? css('--accent') : css('--pick');
        g.globalAlpha = 0.35 + 0.65 * (hi > 0 ? v / hi : 1); g.lineWidth = 1.6;
        g.beginPath(); g.ellipse(cxp, cyp, a, b, -p.psi_deg * Math.PI / 180, 0, 2 * Math.PI); g.stroke(); g.globalAlpha = 1;
        return;
      }
      if (!p.ok) { g.strokeStyle = css('--line'); g.strokeRect(X(p.x) + 1.5, Y(p.y) + 1.5, cell - 3, cell - 3); return; }
      if (v == null) { g.fillStyle = css('--sunk'); g.fillRect(X(p.x) + 1, Y(p.y) + 1, cell - 2, cell - 2); g.strokeStyle = css('--mute'); g.beginPath(); g.moveTo(X(p.x) + 3, Y(p.y) + cell - 3); g.lineTo(X(p.x) + cell - 3, Y(p.y) + 3); g.stroke(); return; }
      g.fillStyle = ramp(hi > lo ? (v - lo) / (hi - lo) : 0.5); g.beginPath();
      if (listMode) g.arc(X(p.x) + cell / 2, Y(p.y) + cell / 2, cell / 2 - 1, 0, 7); else g.roundRect(X(p.x) + 1, Y(p.y) + 1, cell - 2, cell - 2, Math.min(3, cell / 5));
      g.fill();
    });
    // legend bar
    const bx = w - barW - 4, by = oy + 8, bh = size - 16;
    g.font = '11px ' + css('--mono'); g.textAlign = 'left'; g.textBaseline = 'middle';
    if (isEll) {
      [['right', css('--accent')], ['left', css('--pick')], ['linear', css('--ink')]].forEach(([t, col], i) => { g.strokeStyle = col; g.lineWidth = 1.6; g.beginPath(); g.ellipse(bx + 8, by + 10 + i * 22, 7, t === 'linear' ? 0.6 : 4, -0.5, 0, 7); g.stroke(); g.fillStyle = css('--ink2'); g.fillText(t, bx + 20, by + 10 + i * 22); });
    } else {
      for (let i = 0; i < bh; i++) { g.fillStyle = ramp(1 - i / bh); g.fillRect(bx, by + i, 12, 1.2); }
      g.fillStyle = css('--ink2'); g.fillText(num(hi, dec) + unit, bx + 16, by + 4); g.fillText(num(lo, dec) + unit, bx + 16, by + bh - 4);
    }
    g.textBaseline = 'alphabetic'; g.font = '12px ' + css('--body'); g.fillStyle = css('--ink');
    g.fillText(pol.tip || (isEll ? 'Ellipses on the exit basis (x′ = global x projected ⟂ k). Fainter = lower throughput.' : 'Tap a cell to read its value'), 12, hh - 10);
    pol.geom = { X, Y, cell, pts };
    const tl = isEll ? 'Throughput' : label, td = isEll ? 4 : dec;
    $('#polTiles').replaceChildren(tile(tl + ' min', num(lo, td), unit || ' '), tile('mean', num(mean, td), unit || ' '), tile('max', num(hi, td), unit || ' '), tile('RMS spot', num(pol.data.spot.rms_radius * 1000, 2), 'µm radius, ' + pol.data.spot.rays + ' rays' + ((pol.data.spots || []).length > 1 ? ', all wavelengths' : '')));
    // spot diagram
    const sp = fitCanvas($('#polSpot')), g2 = sp.g, imp = all.filter((p) => p.ok && p.image), im = imp.map((p) => p.image);
    if (im.length) {
      const cx = pol.data.spot.centroid[0], cy = pol.data.spot.centroid[1], ext = Math.max(1e-9, ...im.map((q) => Math.max(Math.abs(q[0] - cx), Math.abs(q[1] - cy)))) * 1.15;
      const s = Math.min(sp.w, sp.h) / 2 - 22, mx = sp.w / 2, my = sp.h / 2;
      g2.strokeStyle = css('--line'); g2.lineWidth = 1; g2.beginPath(); g2.moveTo(mx - s, my); g2.lineTo(mx + s, my); g2.moveTo(mx, my - s); g2.lineTo(mx, my + s); g2.stroke(); g2.strokeRect(mx - s, my - s, 2 * s, 2 * s);
      imp.forEach((p) => { const q = p.image; g2.fillStyle = css(wlToken(p.wl)); g2.beginPath(); g2.arc(mx + (q[0] - cx) / ext * s, my - (q[1] - cy) / ext * s, 2.2, 0, 7); g2.fill(); });
      g2.strokeStyle = css('--ink2'); g2.setLineDash([5, 4]); g2.beginPath(); g2.arc(mx, my, pol.data.spot.rms_radius / ext * s, 0, 7); g2.stroke(); g2.setLineDash([]);
      g2.fillStyle = css('--ink2'); g2.font = '11px ' + css('--mono'); g2.textAlign = 'left'; g2.fillText('box ±' + num(ext * 1000, 2) + ' µm · dashed circle = RMS radius', mx - s, my + s + 15);
    }
  }
  function scalarPick(e) {
    if (!pol.data || !pol.geom) return;
    const r = e.target.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, { X, Y, cell } = pol.geom;
    const p = pol.geom.pts.find((q) => x >= X(q.x) && x < X(q.x) + cell && y >= Y(q.y) && y < Y(q.y) + cell);
    if (!p) return;
    const [label, unit, dec] = METRICS[pol.metric];
    const body = !p.ok ? 'ray did not get through' : pol.metric === 'ellipses' ? 'orientation ' + num(p.psi_deg, 2) + '°, ellipticity ' + num(p.chi_deg, 2) + '°, throughput ' + num(p.throughput, 4)
      : p[pol.metric] == null ? label.toLowerCase() + ' not defined' : label.toLowerCase() + ' ' + num(p[pol.metric], dec + 1) + unit;
    const tip = 'Pupil (' + num(p.x, 2) + ', ' + num(p.y, 2) + ') mm: ' + body;
    if (tip !== pol.tip) { pol.tip = tip; drawPol(); }
  }

  // ───── polarization across the field ─────
  // [key, label, unit, needsState, decimals, glyph]
  const FMQ = [['retardance_deg', 'Retardance (pupil-summed)', '°', false, 3, 'fast'], ['ret_mean_deg', 'Retardance, pupil mean', '°', false, 3, ''], ['ret_max_deg', 'Retardance, pupil maximum', '°', false, 3, ''],
    ['diattenuation', 'Diattenuation (pupil-summed)', '', false, 5, 'dia'], ['dia_mean', 'Diattenuation, pupil mean', '', false, 5, ''], ['dia_max', 'Diattenuation, pupil maximum', '', false, 5, ''],
    ['leak', 'Cross-polarized leak', '', false, 6, ''], ['depolarization_index', 'Depolarization index of the sum', '', false, 6, ''], ['transmission', 'Transmission (ray mean)', '', false, 4, ''],
    ['vignetted', 'Vignetted fraction', '', false, 3, ''], ['strehl', 'Strehl ratio (wavefront only)', '', false, 4, ''], ['rms_waves', 'RMS wavefront', ' waves', false, 4, '']];
  Object.assign(pol, { fm: null, fmKey: '', fmq: 'retardance_deg', fmn: 7, fmpn: 11, fmGlyph: true, fmTip: '', fmGeom: null, fmSel: null });
  function fieldExtent() {
    if (state.src.kind === 'point') return Math.max(0, ...state.src.points.map((p) => Math.hypot(p[0], p[1])));
    return Math.max(0, ...fieldList().map((f) => Math.hypot(f[0], f[1])));
  }
  function fmReq() {
    if (state.src.kind === 'list') throw new Error('Field maps need a collimated beam or a point source (Lens tab → Rays).');
    const r = fieldExtent();
    if (!(r > 0)) throw new Error('Add an off-axis field (or object point) on the Lens tab: the map spans ± the largest one.');
    const req = traceReq('field_map');
    req.grid = { nx: pol.fmn, ny: pol.fmn, x_max: r, y_max: r }; req.n = pol.fmpn; req.undo_flip = pol.undoFlip;
    if (state.pol.kind === 'unpol') delete req.polarization;
    return req;
  }
  // ── image simulation (0.23) ──
  const IS_AN = [['none', 'No analyzer'], ['lin0', 'Linear, 0° (x)'], ['lin90', 'Linear, 90° (y)'], ['lin45', 'Linear, 45°'], ['lin135', 'Linear, 135°'], ['rcp', 'Circular, right (S₃ > 0)'], ['lcp', 'Circular, left']];
  const IS_SCENES = [['bars', 'Bar target'], ['sine', 'Sine target'], ['star', 'Siemens star'], ['checker', 'Checkerboard'], ['edge', 'Edge'], ['point', 'Point (the PSF)'], ['image', 'Picture (load below)']];
  function isReq() {
    if (state.src.kind === 'list') throw new Error('Image simulation needs a collimated beam or a point source (Lens tab → Rays).');
    const whole = pol.isArea === 'field', r = traceReq('image_sim', whole ? {} : { field: pol.field }), an = pol.isAn || 'none';
    r.n = pol.pn; r.m = Math.max(pol.m, 2 * pol.pn); r.crop = pol.isCrop || 48;
    if (whole) {
      const F = fieldExtent();
      if (!(F > 0)) throw new Error('Add an off-axis field (or object point) on the Lens tab: the whole-field image spans the largest one.');
      const xm = pol.isCover === 'edges' ? F : F / Math.SQRT2;
      r.mode = 'field'; r.n = Math.min(pol.pn, 21); r.m = 2 * r.n <= 32 ? 32 : 64; r.pixels = pol.isPix || 256;
      r.field_grid = { nx: pol.isNodes || 3, ny: pol.isNodes || 3, x_max: xm, y_max: xm };
      if (pol.isExtent > 0) { r.extent_um = pol.isExtent; r.center = [pol.isCx || 0, pol.isCy || 0]; }
      if (!pol.isAllWl) r.wavelengths = [state.wl / 1000];
      delete r.crop;
    }
    const sc = { pattern: pol.isScene || 'bars', angle_deg: pol.isAngle || 0, spokes: pol.isSpokes || 16 };
    if (pol.isPeriod > 0) sc.period_um = pol.isPeriod; else sc.period_airy = pol.isPerAiry || 4;
    if (whole && (sc.pattern === 'bars' || sc.pattern === 'sine' || sc.pattern === 'checker') && !(pol.isPeriod > 0)) { delete sc.period_airy; sc.cycles = pol.isCycles || 8; }
    if (sc.pattern === 'image') { if (!pol.isImg) throw new Error('Load a picture first.'); sc.data = pol.isImg.data; if (!whole || pol.isExtent > 0) sc.pixel_um = pol.isPx || 1; }
    r.scene = sc;
    r.analyzer = an === 'none' ? { kind: 'none' } : an === 'rcp' || an === 'lcp' ? { kind: 'circular', handedness: an === 'lcp' ? 'left' : 'right' } : { kind: 'linear', angle_deg: +an.slice(3) };
    if (state.pol.kind === 'unpol') delete r.polarization;
    return r;
  }
  function computeImageSim(force) {
    let req;
    try { req = isReq(); } catch (e) { pol.is = null; pol.err = e.message; $('#polStatus').textContent = e.message; drawPol(); return; }
    const key = JSON.stringify(req);
    if (!force && pol.isKey === key && pol.is) return;
    pol.isKey = key; pol.is = null; pol.err = null;
    const token = ++pol.token, t0 = performance.now();
    $('#polStatus').textContent = 'simulating…'; drawPol();
    runAsync(req).then((r) => {
      if (token !== pol.token) return;
      if (!r || r.error) { pol.err = r ? r.error : 'no result'; pol.isKey = ''; $('#polStatus').textContent = pol.err; }
      else { pol.is = r; const N = r.size || r.pixels; $('#polStatus').textContent = N + ' × ' + N + ' pixels of ' + num(r.dx_um || r.pixel_um, 3) + ' µm in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s' + (r.undersampled ? ' · PSF coarser than the pixels: use fewer pixels or a smaller extent' : ''); }
      drawPol();
    });
  }
  function drawImageSim() {
    const { g, w, h: hh } = fitCanvas($('#polMap')), d = pol.is;
    $('#polLegend').replaceChildren(); $('#polSubT').textContent = 'Image simulation';
    if (!d) { g.fillStyle = pol.err ? css('--bad') : css('--mute'); g.font = '14px ' + css('--body'); g.fillText(pol.err || 'Computing…', 16, 28); $('#polTiles').replaceChildren(); $('#polTable').replaceChildren(); return; }
    const whole = d.mode === 'field', show = whole && pol.isShow === 'stokes' ? 'pair' : pol.isShow || 'pair', panels = show === 'stokes' ? [['S₀', d.stokes[0]], ['S₁', d.stokes[1]], ['S₂', d.stokes[2]], ['S₃', d.stokes[3]]] : show === 'scene' ? [['Scene', d.scene], ['Image', d.image]] : [['Image', d.image], ['Aberration-free, non-polarizing', d.reference]];
    const N = d.size || d.pixels, pitch = d.dx_um || d.pixel_um, cols = 2, rows = Math.ceil(panels.length / cols), gap = 14, top = 20;
    const side = Math.max(40, Math.min((w - gap * (cols + 1)) / cols, (hh - top - 30 - rows * (top + gap)) / rows));
    const shared = (pol.isScale || 'each') === 'shared', signed = show === 'stokes';
    const amax = (a) => { let x = 0; for (const v of a) { const y = Math.abs(v); if (y > x) x = y; } return x; }, vmax = (a) => { let x = -Infinity; for (const v of a) if (v > x) x = v; return x; };
    const gmax = Math.max(1e-300, ...panels.map(([, a]) => amax(a)));
    const img = g.createImageData(N, N), off = document.createElement('canvas'); off.width = N; off.height = N;
    const ox0 = (w - cols * side - (cols - 1) * gap) / 2;
    panels.forEach(([lab, a], i) => {
      const mx = shared ? gmax : Math.max(1e-300, amax(a));
      for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) {
        const val = a[(N - 1 - v) * N + u] / mx, q = (v * N + u) * 4;
        let r, gg, b;
        if (signed) { const t = Math.max(-1, Math.min(1, val)); r = t > 0 ? 255 : Math.round(255 * (1 + t)); b = t < 0 ? 255 : Math.round(255 * (1 - t)); gg = Math.round(255 * (1 - Math.abs(t))); }
        else { const t = Math.round(255 * Math.max(0, Math.min(1, val))); r = gg = b = t; }
        img.data[q] = r; img.data[q + 1] = gg; img.data[q + 2] = b; img.data[q + 3] = 255;
      }
      off.getContext('2d').putImageData(img, 0, 0);
      const x = ox0 + (i % cols) * (side + gap), y = top + Math.floor(i / cols) * (side + top + gap);
      g.imageSmoothingEnabled = false; g.drawImage(off, x, y, side, side);
      g.strokeStyle = css('--line'); g.strokeRect(x + 0.5, y + 0.5, side - 1, side - 1);
      g.fillStyle = css('--ink2'); g.font = '12px ' + css('--body'); g.textAlign = 'left'; g.fillText(lab + (signed ? '' : ' · max ' + num(vmax(a), 4)), x, y - 6);
    });
    // contrast circle and scale bar
    const x0 = ox0, y0 = top, half = side / 2, rpx = whole ? 0 : d.contrast_radius_um / (d.dx_um * N) * side;
    if (show === 'pair' && !whole) { g.strokeStyle = css('--pick'); g.setLineDash([4, 3]); for (let i = 0; i < 2; i++) { g.beginPath(); g.arc(x0 + i * (side + gap) + half, y0 + half, rpx, 0, 7); g.stroke(); } g.setLineDash([]); }
    const bar = Math.pow(10, Math.floor(Math.log10(pitch * N / 3))), bpx = bar / (pitch * N) * side, by = top + rows * (side + top + gap) - top + 4;
    g.strokeStyle = css('--ink'); g.lineWidth = 2; g.beginPath(); g.moveTo(x0, by); g.lineTo(x0 + bpx, by); g.stroke(); g.lineWidth = 1;
    g.fillStyle = css('--ink2'); g.font = '11px ' + css('--mono'); g.fillText(num(bar, 3) + ' µm', x0 + bpx + 6, by + 4);
    const an = (IS_AN.find((x) => x[0] === (pol.isAn || 'none')) || IS_AN[0])[1];
    if (whole) {
      const nd = d.nodes.filter(Boolean), dist = nd.map((x) => x.distortion_pct).filter((x) => x !== null), worst = nd.reduce((a, b) => (b.strehl < a.strehl ? b : a), nd[0]);
      $('#polTiles').replaceChildren(tile('Mean level', num(d.mean, 5), 'vs ' + num(d.reference_mean, 5) + ' ideal'), tile('Distortion', dist.length ? num(Math.max(...dist.map(Math.abs)) * Math.sign(dist[dist.map(Math.abs).indexOf(Math.max(...dist.map(Math.abs)))]), 3) + ' %' : '—', 'largest at a node'),
        tile('Lowest Strehl', worst ? num(worst.strehl, 3) : '—', worst ? 'at ' + worst.field.map((v) => num(v, 2)).join(', ') : ''), tile('Field nodes', String(nd.length), d.wavelengths.length + ' wavelength' + (d.wavelengths.length > 1 ? 's' : '')));
      $('#polTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Field', 'Chief ray (µm)', 'Distortion', 'Strehl', 'Transmission'].map((c) => h('th', null, c)))),
        h('tbody', null, nd.map((x) => h('tr', null, h('td', { style: 'text-align:left' }, x.field.map((v) => num(v, 2)).join(', ')), h('td', null, x.chief_um.map((v) => num(v, 1)).join(', ')), h('td', null, x.distortion_pct === null ? '—' : num(x.distortion_pct, 3) + ' %'), h('td', null, num(x.strehl, 3)), h('td', null, num(x.transmission, 4))))))),
        h('p', { class: 'hint', style: 'margin-top:6px' }, 'Pixel ' + num(d.pixel_um, 3) + ' µm over ' + num(d.extent_um / 1000, 3) + ' mm; ideal mapping ' + d.mapping + '; analyzer: ' + an + '.'));
      return;
    }
    $('#polTiles').replaceChildren(tile('Contrast', d.contrast === null ? '—' : num(d.contrast, 4), 'center circle'), tile('Aberration-free', d.reference_contrast === null ? '—' : num(d.reference_contrast, 4), 'non-polarizing pupil'),
      tile('Ratio', d.contrast_ratio === null ? '—' : num(d.contrast_ratio, 4), 'contrast kept'), tile('Mean level', num(d.mean, 5), 'vs ' + num(d.reference_mean, 5) + ' ideal'));
    const row = (a, b) => h('tr', null, h('td', { style: 'text-align:left' }, a), h('td', null, b));
    $('#polTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('tbody', null,
      row('Input Stokes', d.stokes_in.map((x) => num(x, 3)).join(', ')), row('Analyzer', an), ['bars', 'sine', 'checker'].includes(pol.isScene || 'bars') ? row('Scene period', d.period_um === null ? '—' : num(d.period_um, 4) + ' µm') : null,
      row('Airy radius', num(d.airy_radius_um, 4) + ' µm'), row('Pixel', num(d.dx_um, 4) + ' × ' + num(d.dy_um, 4) + ' µm'), row('Strehl (wavefront)', num(d.strehl, 4)), row('Contrast circle radius', num(d.contrast_radius_um, 3) + ' µm')))));
  }
  function loadSceneImage() {
    readBinaryFile('image/*', (buf, name) => {
      const url = URL.createObjectURL(new Blob([buf])), im = new Image();
      im.onload = () => {
        const S = 96, sc = Math.min(1, S / Math.max(im.width, im.height)), W = Math.max(1, Math.round(im.width * sc)), H = Math.max(1, Math.round(im.height * sc));
        const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.drawImage(im, 0, 0, W, H);
        const px = g.getImageData(0, 0, W, H).data, data = [];
        for (let j = 0; j < H; j++) { const r = []; for (let i = 0; i < W; i++) { const q = (j * W + i) * 4; r.push(+((0.2126 * px[q] + 0.7152 * px[q + 1] + 0.0722 * px[q + 2]) / 255).toFixed(4)); } data.push(r); }
        URL.revokeObjectURL(url); pol.isImg = { name, data }; pol.isScene = 'image'; drawPol(); computeImageSim(true);
      };
      im.onerror = () => toast('Could not read ' + name + ' as an image');
      im.src = url;
    });
  }
  function computeFieldMap(force) {
    let req;
    try { req = fmReq(); } catch (e) { pol.fm = null; pol.err = e.message; $('#polStatus').textContent = e.message; drawPol(); return; }
    const key = JSON.stringify(req);
    if (!force && pol.fmKey === key && pol.fm) return;
    pol.fmKey = key; pol.fm = null; pol.err = null; pol.fmSel = null;
    const token = ++pol.token, t0 = performance.now();
    $('#polStatus').textContent = 'computing ' + pol.fmn * pol.fmn + ' field points…'; drawPol();
    runAsync(req).then((r) => {
      if (token !== pol.token) return;
      if (!r || r.error) { pol.err = r ? r.error : 'no result'; pol.fmKey = ''; $('#polStatus').textContent = pol.err; }
      else { pol.fm = r; const bad = r.fields.filter((f) => f.error).length; $('#polStatus').textContent = r.fields.length + ' field points × ' + r.n + '² rays in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s' + (bad ? ' · ' + bad + ' could not be traced' : ''); }
      drawPol();
    });
  }
  function drawFieldMap() {
    const { g, w, h: hh } = fitCanvas($('#polMap'));
    const q = FMQ.find((x) => x[0] === pol.fmq) || FMQ[0], [key, label, unit, , dec, glyph] = q, d = pol.fm;
    $('#polSubT').textContent = 'Field point ' + (pol.fmSel !== null && d && d.fields[pol.fmSel] ? fmLabel(d.fields[pol.fmSel].field) : '(tap a cell)');
    $('#polLegend').replaceChildren();
    if (!d) { g.fillStyle = pol.err ? css('--bad') : css('--mute'); g.font = '14px ' + css('--body'); g.fillText(pol.err || 'Computing…', 16, 28); $('#polTiles').replaceChildren(); $('#polTable').replaceChildren(); return; }
    const nx = d.grid.nx, ny = d.grid.ny, xm = d.grid.x_max, ym = d.grid.y_max, barW = 70, pad = 40;
    const size = Math.min(w - barW - pad - 20, hh - pad - 30), cell = size / Math.max(nx, ny), ox = pad + (w - barW - pad - size) / 2, oy = 14 + (hh - 44 - size) / 2;
    const vals = d.fields.map((f) => (f.error ? null : f[key])).filter((v) => v !== null && v !== undefined && Number.isFinite(v));
    const lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 1, span = hi - lo, unitless = hi > lo ? 0 : 1;
    const cellXY = (k) => [ox + (k % nx) * cell, oy + (ny - 1 - Math.floor(k / nx)) * cell];
    d.fields.forEach((f, k) => {
      const [x, y] = cellXY(k), v = f.error ? null : f[key];
      if (v === null || v === undefined || !Number.isFinite(v)) { g.fillStyle = css('--sunk'); g.fillRect(x + 1, y + 1, cell - 2, cell - 2); g.strokeStyle = css('--mute'); g.beginPath(); g.moveTo(x + 4, y + cell - 4); g.lineTo(x + cell - 4, y + 4); g.stroke(); return; }
      g.fillStyle = ramp(span > 0 ? (v - lo) / span : 0.5 + 0 * unitless); g.beginPath(); g.roundRect(x + 1, y + 1, cell - 2, cell - 2, Math.min(4, cell / 6)); g.fill();
      if (k === pol.fmSel) { g.strokeStyle = css('--ink'); g.lineWidth = 2; g.strokeRect(x + 1.5, y + 1.5, cell - 3, cell - 3); g.lineWidth = 1; }
    });
    // axis lines: fast axis of the linear retardance, or the transmission axis of the diattenuation
    if (pol.fmGlyph && glyph) {
      const mags = d.fields.map((f) => (f.error ? 0 : glyph === 'fast' ? f.linear_retardance_deg || 0 : f.diattenuation || 0)), mmax = Math.max(1e-30, ...mags);
      d.fields.forEach((f, k) => {
        const ang = f.error ? null : glyph === 'fast' ? f.linear_axis_deg : f.d_orient_deg;
        if (ang === null || ang === undefined || !(mags[k] > 1e-9 * mmax)) return;
        const [x, y] = cellXY(k), L = cell * 0.42 * Math.sqrt(mags[k] / mmax), a = ang * Math.PI / 180, cx = x + cell / 2, cy = y + cell / 2;
        g.strokeStyle = css('--ink'); g.lineWidth = 2; g.lineCap = 'round'; g.beginPath(); g.moveTo(cx - L * Math.cos(a), cy + L * Math.sin(a)); g.lineTo(cx + L * Math.cos(a), cy - L * Math.sin(a)); g.stroke(); g.lineCap = 'butt';
      });
    }
    // field circle and axes
    const fr = fieldExtent(), cx0 = ox + size / 2 * nx / Math.max(nx, ny), cy0 = oy + size / 2 * ny / Math.max(nx, ny), sx = (nx > 1 ? (nx - 1) * cell : cell) / (2 * Math.max(xm, 1e-12));
    g.strokeStyle = css('--ink2'); g.setLineDash([4, 4]); g.beginPath(); g.arc(cx0, cy0, fr * sx, 0, 7); g.stroke(); g.setLineDash([]);
    g.fillStyle = css('--ink2'); g.font = '11px ' + css('--mono'); g.textAlign = 'center';
    const u = state.src.kind === 'point' ? ' mm' : '°';
    g.fillText('−' + num(xm, 2) + u, ox + cell / 2, oy + ny * cell + 14); g.fillText('0', cx0, oy + ny * cell + 14); g.fillText(num(xm, 2) + u, ox + (nx - 0.5) * cell, oy + ny * cell + 14);
    g.textAlign = 'right'; g.fillText(num(ym, 2) + u, ox - 6, oy + cell / 2 + 4); g.fillText('−' + num(ym, 2) + u, ox - 6, oy + (ny - 0.5) * cell + 4);
    g.textAlign = 'center'; g.fillText(state.src.kind === 'point' ? 'object x' : 'field x', cx0, oy + ny * cell + 28);
    // color bar
    const bx = w - barW + 6, by = oy + 4, bh = size - 8;
    for (let i = 0; i < bh; i++) { g.fillStyle = ramp(1 - i / bh); g.fillRect(bx, by + i, 12, 1.2); }
    g.fillStyle = css('--ink2'); g.textAlign = 'left'; g.fillText(num(hi, dec) + unit, bx + 16, by + 8); g.fillText(num(lo, dec) + unit, bx + 16, by + bh);
    g.font = '12px ' + css('--body'); g.fillStyle = css('--ink'); g.textAlign = 'left';
    g.fillText(pol.fmTip || 'Tap a cell for its values. Dashed circle: the largest field on the Lens tab.', 12, hh - 8);
    pol.fmGeom = { cellXY, cell, n: d.fields.length };
    const ok = d.fields.filter((f) => !f.error && Number.isFinite(f[key]));
    const at0 = d.fields[Math.floor(d.fields.length / 2)];
    $('#polTiles').replaceChildren(tile(label.split(' (')[0] + ' min', num(lo, dec), unit.trim() || ' '), tile('max', num(hi, dec), unit.trim() || ' '),
      tile('On axis', at0 && !at0.error && Number.isFinite(at0[key]) ? num(at0[key], dec) : '—', 'field center'), tile('Field points', ok.length + ' / ' + d.fields.length, d.n + ' × ' + d.n + ' pupil rays each'));
    fmTable();
  }
  const fmLabel = (f) => (state.src.kind === 'point' ? '(' + num(f[0], 2) + ', ' + num(f[1], 2) + ') mm' : '(' + num(f[0], 2) + '°, ' + num(f[1], 2) + '°)');
  function fmTable() {
    const el = $('#polTable'), d = pol.fm;
    if (!d) { el.replaceChildren(); return; }
    const k = pol.fmSel !== null && d.fields[pol.fmSel] ? pol.fmSel : Math.floor(d.fields.length / 2), f = d.fields[k];
    if (f.error) { el.replaceChildren(h('p', { class: 'hint' }, 'Field ' + fmLabel(f.field) + ': ' + f.error)); return; }
    const row = (a, b) => h('tr', null, h('td', { style: 'text-align:left' }, a), h('td', null, b));
    const dg = (x, n) => (x === null || x === undefined ? '—' : num(Math.abs(x) < 5e-7 ? 0 : x, n) + '°');
    el.replaceChildren(h('div', { class: 'hint', style: 'margin-bottom:6px' }, 'Field ' + fmLabel(f.field) + (f.flip_removed ? ' · handedness flip removed' : '')), h('div', { class: 'rtable' }, h('table', null, h('tbody', null,
      row('Rays through', f.rays + ' / ' + f.launched), row('Transmission (ray mean)', num(f.transmission, 5)),
      row('Pupil-summed diattenuation', num(f.diattenuation, 6)), row('  transmission axis', dg(f.d_orient_deg, 2)),
      row('Pupil-summed retardance', dg(f.retardance_deg, 4)), row('  linear part, fast axis', dg(f.linear_retardance_deg, 4) + ' at ' + dg(f.linear_axis_deg, 2)),
      row('Retardance over the pupil', 'mean ' + dg(f.ret_mean_deg, 4) + ', max ' + dg(f.ret_max_deg, 4)), row('Diattenuation over the pupil', 'mean ' + num(f.dia_mean, 5) + ', max ' + num(f.dia_max, 5)),
      row('Cross-polarized leak', f.leak === null || f.leak === undefined ? '—' : num(f.leak, 7)), row('Depolarization index of the sum', num(f.depolarization_index, 6)),
      row('Chief ray', f.chief ? 'D ' + num(f.chief.diattenuation, 5) + ', retardance ' + dg(f.chief.retardance_deg, 4) : '—'),
      row('Strehl (wavefront only)', num(f.strehl, 4)), row('RMS wavefront', num(f.rms_waves, 4) + ' waves')))));
  }
  function fmPick(e) {
    if (e.type !== 'pointerdown' && e.type !== 'click') return;
    const G = pol.fmGeom, d = pol.fm; if (!G || !d) return;
    const r = e.target.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    for (let k = 0; k < G.n; k++) { const [cx, cy] = G.cellXY(k); if (x >= cx && x < cx + G.cell && y >= cy && y < cy + G.cell) { pol.fmSel = k; const f = d.fields[k], q = FMQ.find((z) => z[0] === pol.fmq); pol.fmTip = fmLabel(f.field) + ': ' + (f.error ? f.error : q[1].toLowerCase() + ' ' + (Number.isFinite(f[q[0]]) ? num(f[q[0]], q[4] + 1) + q[2] : 'undefined')); drawPol(); return; } }
  }
  // ───── polarization aberrations in the image: Jones / Mueller pupils, ARM, Mueller PSF, OTM ─────
  const VIEWS = [['scalar', 'Pupil maps (per ray)'], ['wave', 'Wavefront (OPD)'], ['jones', 'Jones pupil'], ['mueller', 'Mueller pupil'], ['arm', 'Amplitude response matrix'], ['mpsf', 'Mueller PSF'], ['otm', 'Optical transfer matrix'], ['zwave', 'Zernike fit of the wavefront'], ['zpauli', 'Pauli–Zernike fit of the Jones pupil'], ['bire', 'Birefringence: ray doubling'], ['depol', 'Depolarization: one ray (spectral decomposition)'], ['sphere', 'Poincaré sphere: one ray'], ['synth', 'Polarization synthesis: retarder solver'], ['meas', 'Measured Mueller data: import and fit'], ['pcloud', 'Poincaré sphere: states across the pupil'], ['dpupil', 'Decomposition across the pupil'], ['dpsf', 'Lu–Chipman decomposition of the Mueller PSF'], ['fmap', 'Across the field (field map)'], ['isim', 'Image simulation (test scene)'], ['mmap', 'Mueller imaging map (measured)'], ['mfit', 'Fit the design to measurements'], ['lc', 'Liquid-crystal cell'], ['pmeter', 'Polarimeter design and calibration'], ['fbire', 'Form birefringence and metasurfaces']];
  const PARTS = [['amp', 'Amplitude'], ['phase', 'Phase'], ['re', 'Real part'], ['im', 'Imaginary part']];
  Object.assign(pol, { pbx: 0.5, pby: 0, dq: 'diattenuation', undoFlip: true, dec: null, decKey: '', dsel: null, dgeom: null, dtip: '', basis: 'fringe', terms: 37, removeW: true, fit: null, fitKey: '', ftip: '', fgeom: null, view: 'scalar', part: 'amp', scale: 'shared', pn: 31, m: 128, crop: 24, jp: null, psf: null, jpKey: '', psfKey: '', err: null, token: 0, mtip: '', mgeom: null });
  const COMPLEX_VIEWS = { jones: 1, arm: 1, otm: 1 };
  const SUBS = ['ₓₓ', 'ₓᵧ', 'ᵧₓ', 'ᵧᵧ'], DIG = '₀₁₂₃';
  const hexRgb = (s) => [0, 1, 2].map((i) => parseInt(s.slice(1 + 2 * i, 3 + 2 * i), 16));
  const isPupilView = (v) => v === 'wave' || v === 'jones' || v === 'mueller' || v === 'pcloud';
  const isFitView = (v) => v === 'zwave' || v === 'zpauli';
  function matReq() {
    if (isFitView(pol.view)) {
      const r = traceReq('pupil_fit', { field: pol.field });
      r.n = pol.pn; r.basis = pol.basis; r.terms = pol.basis === 'fringe' ? Math.min(pol.terms, 37) : pol.terms; r.remove_wavefront = pol.removeW;
      return r;
    }
    if (pol.view === 'bire') { const r = traceReq('birefringence', { field: pol.field }); r.pupil = [pol.ppx, pol.ppy]; return r; }
    if (pol.view === 'depol') { const r = traceReq('depolarize', { field: pol.field }); r.pupil = [pol.ppx, pol.ppy]; if (!r.polarization) r.polarization = { stokes: [1, 0, 0, 0] }; return r; }
    if (pol.view === 'sphere') { const r = traceReq('poincare', { field: pol.field }); r.pupil = [pol.ppx, pol.ppy]; r.states = sphereStates().map((x) => x[1]); r.steps = 16; return r; }
    if (pol.view === 'dpupil') { const r = traceReq('pupil_decompose', { field: pol.field }); r.n = pol.pn; r.undo_flip = pol.undoFlip; return r; }
    const pv = isPupilView(pol.view), r = traceReq(pv ? 'jones_pupil' : 'psf_matrix', { field: pol.field });
    r.n = pol.pn; if (!pv) { r.m = pol.m; r.crop = pol.crop; r.decompose = true; }
    return r;
  }
  function runAsync(req) {
    if (optUi.running) return new Promise((res) => setTimeout(() => { try { res(call(req)); } catch (e) { res({ error: e.message }); } }, 10));
    return callAsync(req);
  }
  function computeMat(force) {
    if (pol.field >= fieldList().length) pol.field = 0;
    let req;
    try { req = matReq(); } catch (e) { pol.err = e.message; $('#polStatus').textContent = e.message; drawPol(); return; }
    const slot = req.cmd === 'jones_pupil' ? 'jp' : req.cmd === 'pupil_fit' ? 'fit' : req.cmd === 'pupil_decompose' ? 'dec' : req.cmd === 'poincare' ? 'pc' : req.cmd === 'birefringence' ? 'bf' : req.cmd === 'depolarize' ? 'dp' : 'psf', key = JSON.stringify(req);
    if (!force && pol[slot + 'Key'] === key && pol[slot]) return;
    pol[slot + 'Key'] = key; pol[slot] = null; pol.err = null;
    const token = ++pol.token, t0 = performance.now();
    $('#polStatus').textContent = 'computing…'; drawPol();
    runAsync(req).then((r) => {
      if (token !== pol.token) return;
      if (!r || r.error) { pol.err = r ? r.error : 'no result'; pol[slot + 'Key'] = ''; $('#polStatus').textContent = pol.err; }
      else { pol[slot] = r; $('#polStatus').textContent = (slot === 'jp' ? r.points.filter((p) => p.jones).length + ' rays' : slot === 'fit' ? r.samples + ' rays, ' + r.terms + ' terms' : slot === 'bf' ? r.branches.length + ' branches' : slot === 'dp' ? r.n_components + ' component path' + (r.n_components === 1 ? '' : 's') : slot === 'pc' ? r.surfaces.length + ' surfaces' + (r.status !== 'ok' ? ', ray ' + r.status + ' at surface ' + r.at : '') : slot === 'dec' ? r.points.filter((p) => p && p.mueller).length + ' rays' + (r.reflections ? ', ' + r.reflections + ' reflection' + (r.reflections > 1 ? 's' : '') : '') : r.valid + ' rays, ' + r.m + '² FFT') + ' in ' + (performance.now() - t0).toFixed(0) + ' ms' + (r.max_step_waves > 0.5 ? ' · undersampled: ' + num(r.max_step_waves, 2) + ' waves between samples, raise the pupil samples' : ''); }
      drawPol();
    });
  }
  // Each view → { r, c, w, cells: [{ label, v: values (row-major, row 0 = −y) }], div, fixed, unit, dec, pos(u,v) → label }
  function matLayout() {
    const v = pol.view, part = COMPLEX_VIEWS[v] ? pol.part : 're';
    const cplxVal = (re, im) => (part === 'amp' ? Math.hypot(re, im) : part === 'phase' ? (re === 0 && im === 0 ? NaN : Math.atan2(im, re) * 180 / Math.PI) : part === 're' ? re : im);
    if (isPupilView(v)) {
      const d = pol.jp; if (!d) return null;
      const n = d.n, idx = (p) => p.j * n + p.i, mk = () => new Array(n * n).fill(NaN);
      const pos = (u, w) => 'pupil (' + num(-1 + 2 * u / (n - 1), 2) + ', ' + num(-1 + 2 * w / (n - 1), 2) + ')';
      if (v === 'wave') { const a = mk(); d.points.forEach((p) => { if (p.jones) a[idx(p)] = p.opd_waves; }); return { r: 1, c: 1, w: n, cells: [{ label: 'OPD', v: a }], div: true, unit: ' waves', dec: 4, pos }; }
      if (v === 'jones') {
        const cells = SUBS.map((sub, e) => { const a = mk(); d.points.forEach((p) => { if (p.jones) { const z = p.jones[e >> 1][e & 1]; a[idx(p)] = cplxVal(z[0], z[1]); } }); return { label: 'J' + sub, v: a }; });
        return { r: 2, c: 2, w: n, cells, div: part !== 'amp', fixed: part === 'phase' ? 180 : null, unit: part === 'phase' ? '°' : '', dec: part === 'phase' ? 2 : 5, pos };
      }
      let m0 = 0; d.points.forEach((p) => { if (p.jones) m0 = Math.max(m0, p.mueller[0][0]); });
      const cells = [];
      for (let e = 0; e < 16; e++) { const a = mk(); d.points.forEach((p) => { if (p.jones) { const m = p.mueller; a[idx(p)] = e === 0 ? m[0][0] / m0 : m[e >> 2][e & 3] / m[0][0]; } }); cells.push({ label: e ? 'm' + DIG[e >> 2] + DIG[e & 3] + '/m₀₀' : 'm₀₀/max', v: a }); }
      return { r: 4, c: 4, w: n, cells, div: true, fixed: pol.scale === 'shared' ? 1 : null, unit: '', dec: 5, pos };
    }
    const d = pol.psf; if (!d) return null;
    if (v === 'otm') {
      const w = d.otm_size, k = (w - 1) / 2, pos = (u, vv) => 'ν = (' + num((u - k) * d.dnu_x, 1) + ', ' + num((vv - k) * d.dnu_y, 1) + ') cycles/mm';
      const cells = d.otm.map((o, e) => ({ label: 'OTM' + DIG[e >> 2] + DIG[e & 3], v: o.re.map((re, i) => cplxVal(re, o.im[i])) }));
      return { r: 4, c: 4, w, cells, div: part !== 'amp', fixed: part === 'phase' ? 180 : pol.scale === 'shared' && part === 'amp' ? 1 : null, unit: part === 'phase' ? '°' : '', dec: part === 'phase' ? 2 : 5, pos };
    }
    const w = d.psf_size, k = (w - 1) / 2, pos = (u, vv) => '(' + num((u - k) * d.dx * 1000, 2) + ', ' + num((vv - k) * d.dy * 1000, 2) + ') µm';
    if (v === 'arm') {
      const cells = d.arm.map((a, e) => ({ label: 'ARM' + SUBS[e], v: a.re.map((re, i) => cplxVal(re, a.im[i])) }));
      return { r: 2, c: 2, w, cells, div: part !== 'amp', fixed: part === 'phase' ? 180 : null, unit: part === 'phase' ? '°' : '', dec: part === 'phase' ? 2 : 5, pos };
    }
    if (v === 'dpsf') {
      const lc = d.lu_chipman || {}, nv = (a) => (a || []).map((x) => (x === null ? NaN : x)), m0 = Math.max(...d.mpsf[0]);
      return { r: 2, c: 2, w, each: true, div: false, dec: 5, pos, cells: [{ label: 'm₀₀ / peak', v: d.mpsf[0].map((x) => x / m0), unit: '' }, { label: 'Diattenuation D', v: nv(lc.diattenuation), unit: '' },
        { label: 'Retardance', v: nv(lc.retardance_deg), unit: '°' }, { label: '|Rotation|', v: nv(lc.rotation_deg).map(Math.abs), unit: '°' }] };
    }
    const m0 = Math.max(...d.mpsf[0]);
    const cells = d.mpsf.map((a, e) => ({ label: 'm' + DIG[e >> 2] + DIG[e & 3], v: a.map((x) => x / m0) }));
    return { r: 4, c: 4, w, cells, div: true, fixed: pol.scale === 'shared' ? 1 : null, unit: ' of peak m₀₀', dec: 5, pos };
  }
  function drawMatrix() {
    const { g, w, h: hh } = fitCanvas($('#polMap'));
    const L = matLayout();
    g.font = '14px ' + css('--body'); g.fillStyle = css('--mute');
    if (!L) { g.fillText(pol.err || 'Computing…', 16, 28); pol.mgeom = null; return; }
    const barW = 70, gap = L.c > 2 ? 8 : 14, labH = 16, availW = w - barW - 24, availH = hh - 36;
    const cs = Math.max(20, Math.floor(Math.min((availW - gap * (L.c - 1)) / L.c, (availH - L.r * labH - gap * (L.r - 1)) / L.r)));
    const gw = L.c * cs + gap * (L.c - 1), gh_ = L.r * (cs + labH) + gap * (L.r - 1), ox = Math.max(8, (availW - gw) / 2), oy = Math.max(6, (availH - gh_) / 2);
    const neg = hexRgb(css('--div-neg')), mid = hexRgb(css('--div-mid')), posC = hexRgb(css('--div-pos')), lo = hexRgb(css('--seq-lo')), hi = hexRgb(css('--seq-hi'));
    const lerp = (a, b, t) => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t);
    const color = (t) => (L.div ? (t < 0 ? lerp(mid, neg, Math.min(1, -t)) : lerp(mid, posC, Math.min(1, t))) : lerp(lo, hi, clamp(t, 0, 1)));
    const finite = (a) => a.filter(Number.isFinite);
    const shared = L.fixed || Math.max(1e-300, ...L.cells.map((c) => Math.max(0, ...finite(c.v).map(Math.abs))));
    const off = document.createElement('canvas'); off.width = L.w; off.height = L.w;
    const og = off.getContext('2d'), rects = [];
    L.cells.forEach((cell, ci) => {
      const r = Math.floor(ci / L.c), c = ci % L.c, x = ox + c * (cs + gap), y = oy + r * (cs + labH + gap) + labH;
      const scale = L.fixed ? L.fixed : (pol.scale === 'each' || L.each) ? Math.max(1e-300, ...finite(cell.v).map(Math.abs)) : shared;
      const img = og.createImageData(L.w, L.w);
      for (let vv = 0; vv < L.w; vv++) for (let u = 0; u < L.w; u++) {
        const val = cell.v[vv * L.w + u], o = ((L.w - 1 - vv) * L.w + u) * 4;
        if (!Number.isFinite(val)) { img.data[o + 3] = 0; continue; }
        const col = color(val / scale); img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
      }
      og.putImageData(img, 0, 0);
      g.fillStyle = css('--sunk'); g.fillRect(x, y, cs, cs);
      g.imageSmoothingEnabled = false; g.drawImage(off, x, y, cs, cs); g.imageSmoothingEnabled = true;
      g.strokeStyle = css('--line'); g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, cs - 1, cs - 1);
      g.fillStyle = css('--ink2'); g.font = '11px ' + css('--mono'); g.textAlign = 'left'; g.textBaseline = 'bottom';
      g.fillText(cell.label + (L.each ? ' · max ' + num(scale, 4) + (cell.unit || '') : pol.scale === 'each' && !L.fixed && (L.r > 1) ? '  ×' + num(1 / scale, 0) : ''), x + 1, y - 3);
      rects.push({ x, y, s: cs, ci, scale });
    });
    // legend
    const bx = w - barW - 6, by = oy + labH, bh = Math.min(gh_ - labH, 260), top = L.fixed || ((pol.scale === 'each' || L.each) ? 1 : shared);
    for (let i = 0; i < bh; i++) { const t = L.div ? 1 - 2 * i / bh : 1 - i / bh, col = color(t); g.fillStyle = 'rgb(' + col.map(Math.round).join(',') + ')'; g.fillRect(bx, by + i, 12, 1.2); }
    g.font = '11px ' + css('--mono'); g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = css('--ink2');
    const lab = (pol.scale === 'each' || L.each) && !L.fixed ? (x) => (x > 0 ? '+max' : x < 0 ? '−max' : '0') : (x) => num(x, Math.abs(top) >= 10 ? 0 : 3);
    g.fillText(lab(top), bx + 16, by + 4); if (L.div) { g.fillText(lab(0), bx + 16, by + bh / 2); g.fillText(lab(-top), bx + 16, by + bh - 4); } else g.fillText(lab(0), bx + 16, by + bh - 4);
    g.textBaseline = 'alphabetic'; g.font = '12px ' + css('--body'); g.fillStyle = css('--ink');
    const d = pol.psf, ext = pol.view === 'otm' && d ? 'each panel ±' + num((d.otm_size - 1) / 2 * d.dnu_x, 0) + ' cycles/mm' : (pol.view === 'arm' || pol.view === 'mpsf' || pol.view === 'dpsf') && d ? 'each panel ±' + num((d.psf_size - 1) / 2 * d.dx * 1000, 1) + ' µm' : 'normalized pupil, +y up';
    g.fillText(pol.mtip || ext + ' · tap a pixel to read it', 12, hh - 10);
    pol.mgeom = { rects, L };
  }
  function matPick(e) {
    const gm = pol.mgeom; if (!gm) return;
    const r = e.target.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const q = gm.rects.find((t) => x >= t.x && x < t.x + t.s && y >= t.y && y < t.y + t.s);
    if (!q) return;
    const L = gm.L, u = Math.min(L.w - 1, Math.floor((x - q.x) / q.s * L.w)), vv = L.w - 1 - Math.min(L.w - 1, Math.floor((y - q.y) / q.s * L.w));
    const val = L.cells[q.ci].v[vv * L.w + u];
    const tip = L.cells[q.ci].label + ' at ' + L.pos(u, vv) + ': ' + (Number.isFinite(val) ? num(val, L.dec) + (L.cells[q.ci].unit !== undefined ? L.cells[q.ci].unit : L.unit) : pol.view === 'dpsf' ? 'below 1e−3 of the peak' : 'no ray');
    if (pol.view === 'dpsf') { pol.dsel = vv * L.w + u; decTable(); }
    if (tip !== pol.mtip) { pol.mtip = tip; drawMatrix(); }
  }
  const naOf = (d) => d.cutoff_x * d.wl / 2000, sq = (x) => x * x;
  function polPick(e) { if (pol.view === 'isim' || POLST[pol.view]) return; if (pol.view === 'meas') { if (e.type === 'pointerdown') measPick(e); return; } if (pol.view === 'fmap') { fmPick(e); return; } if (pol.view === 'sphere' || pol.view === 'pcloud' || pol.view === 'synth') { if (e.type === 'pointerdown') sphereDown(e); return; } if (pol.view === 'scalar') scalarPick(e); else if (isFitView(pol.view)) fitPick(e); else if (pol.view === 'dpupil') decPick(e); else matPick(e); }
  // Bessel J1 (Abramowitz & Stegun 9.4.4 / 9.4.6), for the diffraction-limited Airy reference
  function besselJ1(x) {
    const ax = Math.abs(x);
    if (ax < 8) {
      const y = x * x;
      return x * (72362614232 + y * (-7895059235 + y * (242396853.1 + y * (-2972611.439 + y * (15704.4826 + y * -30.16036606))))) / (144725228442 + y * (2300535178 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y)))));
    }
    const z = 8 / ax, y = z * z, xx = ax - 2.356194491;
    const p = 1 + y * (0.183105e-2 + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * -0.240337019e-6)));
    const q = 0.04687499995 + y * (-0.2002690873e-3 + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)));
    return Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * p - z * Math.sin(xx) * q) * (x < 0 ? -1 : 1);
  }
  function drawCuts() {
    const cv = $('#polCut'), c1 = css('--accent'), c2 = css('--pick'), c3 = css('--mute');
    const leg = (items) => $('#polLegend').replaceChildren(...items.map(([t, col, dash]) => h('span', null, h('i', { class: dash ? 'd' : '', style: 'border-color:' + col }), t)));
    const none = (msg) => { const { g } = fitCanvas(cv); g.fillStyle = css('--mute'); g.font = '13px ' + css('--body'); g.fillText(msg, 14, 24); leg([]); };
    if (isPupilView(pol.view)) {
      const d = pol.jp; $('#polSubT').textContent = 'Wavefront cuts through the pupil center';
      if (!d) return none(pol.err || 'Computing…');
      const n = d.n, k = (n - 1) / 2, at = (i, j) => { const p = d.points[j * n + i]; return p && p.jones ? p.opd_waves : NaN; };
      const xs = Array.from({ length: n }, (_, i) => -1 + 2 * i / (n - 1));
      leg([['x cut', c1], ['y cut', c2, 1]]);
      return lineChart(cv, { x: xs, xlabel: 'Normalized pupil coordinate', series: [{ name: 'OPD x (waves)', y: xs.map((_, i) => at(i, k)), color: c1 }, { name: 'OPD y (waves)', y: xs.map((_, j) => at(k, j)), color: c2, dash: [6, 4] }] });
    }
    const d = pol.psf;
    if (pol.view === 'otm') {
      $('#polSubT').textContent = 'MTF: |OTM₀₀| cuts';
      if (!d) return none(pol.err || 'Computing…');
      const w = d.otm_size, k = (w - 1) / 2, o = d.otm[0], mag = (u, v) => Math.hypot(o.re[v * w + u], o.im[v * w + u]);
      const xs = Array.from({ length: k + 1 }, (_, i) => i * d.dnu_x), dl = (nu, cut) => { const s = nu / cut; return s >= 1 ? 0 : 2 / Math.PI * (Math.acos(s) - s * Math.sqrt(1 - s * s)); };
      leg([['x', c1], ['y', c2, 1], ['diffraction limit', c3, 1]]);
      return lineChart(cv, { x: xs, xlabel: 'Spatial frequency (cycles/mm)', ymin: 0, ymax: 1.02, series: [{ name: 'MTF x', y: xs.map((_, i) => mag(k + i, k)), color: c1 }, { name: 'MTF y', y: xs.map((_, i) => mag(k, k + i)), color: c2, dash: [6, 4] }, { name: 'diffraction limit', y: xs.map((nu) => dl(nu, d.cutoff_x)), color: c3, dash: [2, 3] }] });
    }
    $('#polSubT').textContent = 'm₀₀ cuts, relative to the aberration-free peak';
    if (!d) return none(pol.err || 'Computing…');
    const w = d.psf_size, k = (w - 1) / 2, a = d.mpsf[0], peak = a[k * w + k] || Math.max(...a);
    const xs = Array.from({ length: w }, (_, i) => (i - k) * d.dx * 1000), na = naOf(d), ref = d.m00_peak_ideal || peak;
    const airy = xs.map((x) => { const v = 2 * Math.PI * na * Math.abs(x) / (d.wl); return v < 1e-9 ? 1 : sq(2 * besselJ1(v) / v); });
    leg([['x', c1], ['y', c2, 1], ['Airy, same NA', c3, 1]]);
    return lineChart(cv, { x: xs, xlabel: 'Image position (µm)', ymin: 0, series: [{ name: 'm₀₀ x', y: xs.map((_, i) => a[k * w + i] / ref), color: c1 }, { name: 'm₀₀ y', y: xs.map((_, i) => a[i * w + k] / ref), color: c2, dash: [6, 4] }, { name: 'Airy', y: airy, color: c3, dash: [2, 3] }] });
  }
  function matTiles() {
    const d = isPupilView(pol.view) ? pol.jp : pol.psf;
    if (!d) { $('#polTiles').replaceChildren(); return; }
    const t = [tile('Strehl', num(d.strehl, 4), 'scalar, from the OPD'), tile('RMS OPD', num(d.rms_waves, 4), 'waves'), tile('PV OPD', num(d.pv_waves, 4), 'waves')];
    if (isPupilView(pol.view)) t.push(tile('Ref. sphere', num(d.ref_radius, 2), 'mm radius'));
    else {
      const w = d.psf_size, k = (w - 1) / 2, a = d.arm, i0 = k * w + k, p00 = sq(a[0].re[i0]) + sq(a[0].im[i0]) + sq(a[3].re[i0]) + sq(a[3].im[i0]);
      let x = 0; for (let i = 0; i < w * w; i++) x = Math.max(x, sq(a[1].re[i]) + sq(a[1].im[i]) + sq(a[2].re[i]) + sq(a[2].im[i]));
      t.push(tile('Airy radius', num(0.61 * d.wl / naOf(d), 2), 'µm, image NA ' + num(naOf(d), 4)));
      if (d.components > 0) {
        const mc = [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((q) => d.mpsf[r * 4 + q][i0])), ss = mc.reduce((tt, r) => tt + r.reduce((u, v) => u + v * v, 0), 0);
        t.push(tile('Depolarization at center', num(mc[0][0] > 0 ? Math.sqrt(Math.max(ss - mc[0][0] * mc[0][0], 0)) / (Math.sqrt(3) * mc[0][0]) : NaN, 4), 'index of MPSF(0); ' + d.components + (d.correlation ? ' coherent modes' : ' components') + ' summed (ARM: non-depolarizing part)'));
        if (d.correlation) { const un = Math.max(0, ...d.correlation.sites.map((x) => x.unresolved_fraction || 0)); t[2] = tile('Coherent modes', String(d.correlation.modes), un > 1e-6 ? 'unresolved fluctuation ' + num(100 * un, 2) + ' % (raise ℓ or lower samples)' : 'partial correlation, fully resolved'); }
      } else t.push(tile('Cross-pol peak', p00 > 0 ? (x / p00 > 0 ? num(10 * Math.log10(x / p00), 1) : '−∞') : '—', 'dB, |ARMₓᵧ|²+|ARMᵧₓ|² vs center'));
    }
    if (isPupilView(pol.view) && d.n_components > 0) t[3] = tile('Depolarizing', String(d.n_components), 'components per ray; Mueller pupil sums them');
    $('#polTiles').replaceChildren(...t);
  }
  const VIEW_HINT = {
    lc: 'Liquid-crystal cell: director profile from the Oseen–Frank energy, transmittance against voltage, and the viewing cone.', pmeter: 'Polarimeter: condition number and noise of a measurement design, optimized settings, and a calibration demo.', fbire: 'Sub-wavelength gratings as uniaxial media: effective indices, retardance, and geometric-phase efficiency.', mmap: 'An imaging polarimeter map: retardance, axes, diattenuation, and depolarization at every point, with a Zernike fit.', mfit: 'Fit prescription values (coating layers, thicknesses, tilts) so the design reproduces measured Mueller matrices.',
    meas: 'Read Mueller matrices measured by a polarimeter (AxoScan / AxoStep exports, other instruments, spreadsheets): columns are found by name (M11…M44, wavelength, tilt, rotation, x, y), or 4 × 4 blocks. Every matrix is checked for physical realizability (Cloude) and decomposed (Lu–Chipman); a retardation-film model (R₀, R_th, slow axis, from tilt scans) or a sequence of retarders and rotators can be fitted, with uncertainties. Nothing leaves your computer.',
    synth: 'Solve for waveplate, variable-retarder (LCVR) and rotator settings on the Poincaré sphere: take one polarization state to another, write any retarder as an Euler sequence (Q-H-Q, LCVR 0°/45°/0°, linear retarder + rotator, …), fit an achromatic stack of plates over a band, or compensate this design’s chief-ray retardance. Every solution lists its settings, Jones and Mueller matrices, path on the sphere, alignment and retardance sensitivity, chromatic error, and geometric phase. Independent of the design except for Compensate.',
    isim: 'A test scene imaged through the Mueller PSF of the selected field (primary wavelength, assumed the same across the scene), with the Lens-tab input polarization and the analyzer chosen here. Left: the simulated image; right: the same scene through an aberration-free, non-polarizing pupil of the same shape. Contrast is (max − min)/(max + min) near the center. Whole field: Mueller PSFs at a grid of field nodes (and every Lens-tab wavelength if chosen), each placed at its chief ray so distortion and lateral color show, blended across a scene that spans the field; set a scene width and center to look at one region in detail.',
    fmap: 'One Jones pupil per field point on a square grid out to the largest field on the Lens tab. Each cell summarizes the whole pupil: the Lu–Chipman decomposition of the pupil-summed Mueller matrix (what an extended detector sees), pupil means and maxima, or the cross-polarized leak for the Lens-tab input (linear x when unpolarized). Lines show the fast axis (retardance) or the transmission axis (diattenuation), longer for larger values. Odd reflections have their handedness flip removed.',
    scalar: 'Per-ray values from the ray source and input polarization on the Lens tab; the map shows the primary wavelength, the spot diagram all of them. Values are cumulative from the first surface to the chosen one (the last unless you pick another). Retardance has the geometric rotation removed and is not defined where the system acts as a pure polarizer.',
    wave: 'Optical path difference to a reference sphere centered on the chief-ray image point, through the exit pupil. Primary wavelength, the selected field.',
    jones: 'Jones pupil J(p) = [x̂′ₒ ŷ′ₒ]ᵀ · P · [x̂′ᵢ ŷ′ᵢ] · √(flux) · e^{i2π·OPD/λ}, in bases of global x projected ⟂ k. Phase is wrapped to ±180°.',
    mueller: 'Mueller matrix of the Jones pupil at each sample, each element divided by m₀₀ there; m₀₀ itself is shown relative to its maximum.',
    arm: 'Amplitude response matrix: the Fourier transform of the Jones pupil (zero-padded). An aberration-free, lossless, non-polarizing system gives ARM = I·Airy amplitude, so the off-diagonal panels show polarization crosstalk.',
    mpsf: 'Mueller point spread matrix: the Mueller matrix of the ARM at every image point, divided by the peak of m₀₀. Off-diagonal structure is image-plane depolarization, diattenuation, and retardance.',
    depol: 'One ray through the depolarizing surfaces (Lens → surface → Depolarization). At each, the Mueller matrix is turned into its coherency matrix H, whose eigen-decomposition gives up to four Jones components; every combination is traced as a PRT matrix along the same ray and the results are added incoherently, in 3-D (coherency matrix Φ, 9 × 9 Z) and as a Mueller matrix. The table compares that sum with plain Mueller calculus along the path, which it must equal. Mueller pupil, Mueller PSF, and the decomposition views use the same components.',
    bire: 'One ray through every combination of crystal modes (o/e in uniaxial, slow/fast in biaxial spaces), including the mode it reflects into wherever it meets a surface from inside a crystal. Branches that leave parallel are recombined coherently (retardance and fast axis of a waveplate, for instance); the side view shows walk-off and displacement. Needs at least one crystal (Lens → surface → Medium type).',
    sphere: 'One ray traced with several input states (Stokes vectors; |s| < 1 for partial polarization). Each surface is drawn as two arcs: the pull of its diattenuation toward its transmission axis, then a rotation by its retardance about its fast axis. States are in the local right-handed basis x′ = global x ⟂ k, y′ = k × x′; S₃ > 0 is right circular (Born & Wolf). Drag to rotate; tap a state to select it.',
    pcloud: 'Output polarization state of every pupil sample for one input state (from the Jones pupil, primary wavelength, selected field). Drag to rotate.',
    dpupil: 'Lu–Chipman (polar) decomposition of each Jones-pupil sample into a diattenuator followed by a retarder, the retarder split into a linear retarder followed by a rotator (M_R = M_rot · M_LR). Axes are in the exit basis (x′ = global x ⟂ k). With an odd number of reflections the basis changes handedness; removing the flip makes a normal-incidence mirror retardance-free, so TIR and reflection beyond Brewster read 180° − δ(Born & Wolf); the raw basis reads δ.',
    dpsf: 'Lu–Chipman decomposition M = M_Δ·M_R·M_D of the Mueller PSF at every image point brighter than 1e−3 of the peak. Each pixel is the Mueller matrix of one coherent ARM, so it does not depolarize; the PSF integrated over the window (the table until you tap a pixel, and the tiles) does, because different parts of the pupil add incoherently. Odd reflections: handedness flip removed, as in the pupil view.',
    zwave: 'Least-squares Zernike fit of the OPD over the transmitted pupil samples (normalized pupil coordinates, θ from +x). Fringe: 37 un-normalized terms, 1 at the edge. Standard: Noll ordering, each term unit RMS. OPD is negative where a ray’s path to the reference sphere is shorter than the chief ray’s.',
    zpauli: 'Each Jones-pupil sample is expanded as J = c₀σ₀ + c₁σ₁ + c₂σ₂ + c₃σ₃ (c_k = tr(Jσ_k)/2), and each complex map c_k is fitted with the Zernike basis. σ₁, σ₂, σ₃ terms are diattenuation and retardance aligned at 0°/90°, ±45°, and circular. Removing the wavefront divides out exp(i2π·OPD/λ) first. After an odd number of reflections J ≈ r·diag(1, −1) in these bases (handedness flips), so σ₁ carries the reflection itself and σ₀ the s/p difference.',
    otm: 'Optical transfer matrix: the Fourier transform of the Mueller PSF, normalized so OTM₀₀(0) = 1. |OTM₀₀| is the MTF for unpolarized light.',
  };

  // ───── Zernike / Pauli–Zernike fit views ─────
  const PAULI = ['σ₀ (I)', 'σ₁ (0°/90°)', 'σ₂ (±45°)', 'σ₃ (circular)'];
  const zlab = (j) => (pol.fit && pol.fit.basis === 'standard' ? 'Z' + j : 'Z' + j);
  const cfmt = (re, im) => { const f = (x) => (Math.abs(x) < 1e-9 ? '0' : (Math.abs(x) < 1e-3 ? x.toExponential(2) : x.toPrecision(3)).replace(/-/g, '−')); return f(re) + (im < 0 ? ' − ' : ' + ') + f(Math.abs(im)).replace('−', '') + 'i'; };
  function drawFit() {
    const { g, w, h: hh } = fitCanvas($('#polMap'));
    const d = pol.fit;
    g.font = '14px ' + css('--body'); g.fillStyle = css('--mute');
    if (!d) { g.fillText(pol.err || 'Computing…', 16, 28); pol.fgeom = null; return; }
    const isW = pol.view === 'zwave', nz = d.terms;
    const panels = isW ? [{ title: 'Wavefront (waves)', v: d.wavefront.coef, signed: true }]
      : d.pauli.map((p, k) => ({ title: PAULI[k] + ' |c|', v: p.re.map((x, i) => Math.hypot(x, p.im[i])), signed: false, k }));
    g.font = '11px ' + css('--mono');
    const labW = 12 + Math.max(...d.names.map((nm, j) => g.measureText(isW ? 'Z' + (j + 1) + ' ' + nm : 'Z' + (j + 1)).width)), top = 30, bottom = 30, rowH = Math.max(6, (hh - top - bottom) / nz), gap = 12;
    const pw = (w - labW - 16 - gap * (panels.length - 1)) / panels.length;
    const neg = css('--div-neg'), posc = css('--div-pos'), acc = css('--accent');
    g.font = '11px ' + css('--mono'); g.textBaseline = 'middle';
    for (let j = 0; j < nz; j++) {
      const y = top + j * rowH + rowH / 2;
      g.fillStyle = css('--ink2'); g.textAlign = 'right';
      if (rowH >= 9 || j % 2 === 0) g.fillText(isW ? zlab(j + 1) + ' ' + d.names[j] : zlab(j + 1), labW - 6, y);
    }
    const geo = [];
    panels.forEach((P, pi) => {
      const rest = P.v.slice(1).map(Math.abs), mx = Math.max(1e-300, ...(rest.length && Math.max(...rest) > 0 ? rest : P.v.map(Math.abs))), x0 = labW + pi * (pw + gap), x1 = x0 + pw;
      const base = P.signed ? x0 + pw / 2 : x0, span = P.signed ? pw / 2 - 4 : pw - 6;
      g.fillStyle = css('--ink'); g.font = '600 12px ' + css('--body'); g.textAlign = P.signed ? 'center' : 'left'; g.textBaseline = 'alphabetic';
      g.fillText(P.title, P.signed ? base : x0, top - 10);
      g.strokeStyle = css('--line'); g.lineWidth = 1; g.beginPath(); g.moveTo(base + 0.5, top - 4); g.lineTo(base + 0.5, top + nz * rowH + 2); g.stroke();
      P.v.forEach((v, j) => {
        const full = Math.abs(v) / mx * span, len = Math.min(full, span), y = top + j * rowH + Math.max(0.5, rowH * 0.15), bh = Math.max(2, rowH * 0.7);
        g.fillStyle = P.signed ? (v < 0 ? neg : posc) : acc;
        const bx = v < 0 && P.signed ? base - len : base;
        if (len >= 0.5) { g.beginPath(); g.roundRect(bx, y, len, bh, Math.min(3, bh / 2)); g.fill(); }
        if (full > span * 1.001) { const cx = v < 0 && P.signed ? bx + 10 : bx + len - 10; g.strokeStyle = css('--surf'); g.lineWidth = 2; g.beginPath(); g.moveTo(cx - 2, y - 1); g.lineTo(cx + 2, y + bh + 1); g.moveTo(cx + 3, y - 1); g.lineTo(cx + 7, y + bh + 1); g.stroke(); }
      });
      g.font = '11px ' + css('--mono'); g.fillStyle = css('--mute'); g.textBaseline = 'top';
      if (P.signed) { g.textAlign = 'left'; g.fillText(num(-mx, 3), x0, top + nz * rowH + 6); g.textAlign = 'right'; g.fillText(num(mx, 3), x1, top + nz * rowH + 6); }
      else { g.textAlign = 'left'; g.fillText('0', x0, top + nz * rowH + 6); g.textAlign = 'right'; g.fillText(num(mx, 3), x1, top + nz * rowH + 6); }
      geo.push({ x0, x1, P });
    });
    g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = '12px ' + css('--body'); g.fillStyle = css('--ink');
    g.fillText(pol.ftip || 'Scaled to the largest term after Z1; a broken bar runs off scale · tap a row to read it', 12, hh - 8);
    pol.fgeom = { geo, top, rowH, nz };
  }
  function fitPick(e) {
    const gm = pol.fgeom, d = pol.fit; if (!gm || !d) return;
    const r = e.target.getBoundingClientRect(), y = e.clientY - r.top, j = Math.floor((y - gm.top) / gm.rowH);
    if (j < 0 || j >= gm.nz) return;
    const nm = d.nm[j], head = zlab(j + 1) + ' ' + d.names[j] + ' (n ' + nm[0] + ', m ' + nm[1] + '): ';
    const tip = pol.view === 'zwave' ? head + num(d.wavefront.coef[j], 5) + ' waves' : head + d.pauli.map((p, k) => 'c' + k + ' = ' + cfmt(p.re[j], p.im[j])).join(', ');
    if (tip !== pol.ftip) { pol.ftip = tip; drawFit(); }
  }
  function fitTiles() {
    const d = pol.fit;
    if (!d) { $('#polTiles').replaceChildren(); return; }
    if (pol.view === 'zwave') {
      $('#polTiles').replaceChildren(tile('RMS OPD', num(d.wavefront.rms, 4), 'waves, piston removed'), tile('Fit residual', num(d.wavefront.residual_rms, 4), 'waves RMS'), tile('Strehl', num(d.wavefront.strehl, 4), 'scalar'), tile('Samples', String(d.samples), d.terms + ' ' + (d.basis === 'fringe' ? 'Fringe' : 'standard') + ' terms'));
    } else {
      const r0 = d.pauli[0].rms || 1;
      $('#polTiles').replaceChildren(...d.pauli.map((p, k) => tile(h('span', { style: 'text-transform:none' }, PAULI[k] + (k ? ' / σ₀' : '')), num(k ? p.rms / r0 : p.rms, 4), k ? 'RMS ratio, fit residual ' + num(p.residual_rms / r0, 2) : 'RMS amplitude')));
    }
  }
  function fitTable() {
    const d = pol.fit, el = $('#polTable');
    $('#polLegend').replaceChildren();
    $('#polSubT').textContent = pol.view === 'zwave' ? 'Coefficients (waves)' : 'Pauli–Zernike coefficients' + (d && d.remove_wavefront ? ', wavefront removed' : '');
    if (!d) { el.replaceChildren(h('p', { class: 'hint' }, pol.err || 'Computing…')); return; }
    const head = pol.view === 'zwave' ? ['j', 'n', 'm', 'Term', 'waves'] : ['j', 'n', 'm', 'Term', 'c₀', 'c₁', 'c₂', 'c₃'];
    const rows = d.names.map((name, j) => h('tr', null, [String(j + 1), String(d.nm[j][0]), String(d.nm[j][1]).replace('-', '−')].map((t) => h('td', null, t)), h('td', { style: 'text-align:left' }, name),
      pol.view === 'zwave' ? h('td', null, Math.abs(d.wavefront.coef[j]) < 1e-9 ? '0' : num(d.wavefront.coef[j], 5)) : d.pauli.map((p) => h('td', null, cfmt(p.re[j], p.im[j])))));
    el.replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, head.map((c, i) => h('th', { style: i === 3 ? 'text-align:left' : '' }, c)))), h('tbody', null, rows))));
  }

  // ───── Poincaré sphere views ─────
  const SER = ['--accent', '--pick', '--third', '--w4', '--w5', '--w6'];
  const RAY_PRESETS = [['chief', 'Chief ray (0, 0)', 0, 0], ['top', 'Marginal +y (0, 1)', 0, 1], ['bottom', 'Marginal −y (0, −1)', 0, -1], ['right', 'Marginal +x (1, 0)', 1, 0], ['left', 'Marginal −x (−1, 0)', -1, 0], ['diag', 'Skew (0.7, 0.7)', 0.7071, 0.7071]];
  Object.assign(pol, { cx: 1, ppx: 0, ppy: 0, pset: 'six', pcustom: '0.6 0.8 0\n0 0 0', psel: 0, yaw: -0.62, pitch: 0.38, pc: null, pcKey: '', cin: 'p45', sgeom: null, drag: null });
  const lensStokes = () => { const p = state.pol; if (p.kind === 'lin') { const a = (p.angle || 0) * Math.PI / 90; return [Math.cos(a), Math.sin(a), 0]; } if (p.kind === 'ell') { const a = (p.angle || 0) * Math.PI / 90, x = (p.chi || 0) * Math.PI / 90; return [Math.cos(x) * Math.cos(a), Math.cos(x) * Math.sin(a), Math.sin(x)]; } return p.kind === 'rcp' ? [0, 0, 1] : p.kind === 'lcp' ? [0, 0, -1] : [0, 0, 0]; };
  const SIX = [['H', [1, 0, 0]], ['V', [-1, 0, 0]], ['+45°', [0, 1, 0]], ['−45°', [0, -1, 0]], ['R', [0, 0, 1]], ['L', [0, 0, -1]]];
  function sphereStates() {
    if (pol.pset === 'six') return SIX;
    if (pol.pset === 'six_unpol') return SIX.concat([['Unpol.', [0, 0, 0]]]);
    if (pol.pset === 'lens') return [[POL_NAMES[state.pol.kind] || 'Input', lensStokes()]];
    const out = [];
    for (const line of pol.pcustom.split(/[\n;]+/)) {
      const v = line.trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (v.length === 3 && v.every(Number.isFinite) && Math.hypot(...v) <= 1 + 1e-9) out.push(['S' + (out.length + 1), v]);
    }
    return out.slice(0, 6);
  }
  const stateColor = (i, v) => css(Math.hypot(...v) < 1e-9 ? '--ink2' : SER[i % 6]);
  function rotP(v) {
    const cy = Math.cos(pol.yaw), sy = Math.sin(pol.yaw), cp = Math.cos(pol.pitch), sp = Math.sin(pol.pitch);
    const x1 = cy * v[0] - sy * v[1], y1 = sy * v[0] + cy * v[1], z1 = v[2];
    return [x1, -(sp * y1 + cp * z1), -(cp * y1 - sp * z1)];
  }
  // Draws the sphere frame; returns a projector v → [x, y, depth]
  function sphereFrame(g, cx, cy, R) {
    const P = (v) => { const q = rotP(v); return [cx + R * q[0], cy + R * q[1], q[2]]; };
    g.fillStyle = css('--sunk'); g.globalAlpha = 0.45; g.beginPath(); g.arc(cx, cy, R, 0, 2 * Math.PI); g.fill(); g.globalAlpha = 1;
    g.strokeStyle = css('--line'); g.lineWidth = 1.2; g.beginPath(); g.arc(cx, cy, R, 0, 2 * Math.PI); g.stroke();
    const circ = (f, strong) => {
      let prev = null;
      for (let i = 0; i <= 120; i++) {
        const q = P(f(2 * Math.PI * i / 120));
        if (prev) {
          const front = prev[2] + q[2] >= 0;
          g.strokeStyle = css(strong && front ? '--mute' : '--line'); g.lineWidth = strong && front ? 1.1 : 1; g.setLineDash(front ? [] : [3, 4]);
          g.beginPath(); g.moveTo(prev[0], prev[1]); g.lineTo(q[0], q[1]); g.stroke();
        }
        prev = q;
      }
      g.setLineDash([]);
    };
    const c45 = Math.SQRT1_2;
    circ((t) => [c45 * Math.cos(t), c45 * Math.sin(t), c45], false); circ((t) => [c45 * Math.cos(t), c45 * Math.sin(t), -c45], false);
    circ((t) => [Math.cos(t), Math.sin(t), 0], true); circ((t) => [Math.cos(t), 0, Math.sin(t)], true); circ((t) => [0, Math.cos(t), Math.sin(t)], true);
    const ax = [[[1, 0, 0], '+S₁'], [[-1, 0, 0], '−S₁'], [[0, 1, 0], '+S₂'], [[0, -1, 0], '−S₂'], [[0, 0, 1], '+S₃'], [[0, 0, -1], '−S₃']];
    g.font = '12px ' + css('--body'); g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const [v, lab] of ax) {
      const a = P(v.map((x) => x * 1.0)), b = P(v.map((x) => x * 1.1)), t = P(v.map((x) => x * 1.2));
      g.strokeStyle = css('--mute'); g.lineWidth = 1; g.setLineDash(a[2] >= 0 ? [] : [2, 3]);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); g.setLineDash([]);
      g.fillStyle = css(a[2] >= -0.05 ? '--mute' : '--line'); g.font = '11px ' + css('--mono'); g.fillText(lab, t[0], t[1]);
    }
    return P;
  }
  function seg(g, a, b, color, w) {
    const front = a[2] + b[2] >= 0;
    g.strokeStyle = color; g.globalAlpha = front ? 1 : 0.3; g.lineWidth = w; g.setLineDash(front ? [] : [4, 4]);
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
  }
  function marker(g, q, kind, color, size) {
    g.globalAlpha = q[2] >= -0.02 ? 1 : 0.35;
    g.lineWidth = 2; g.strokeStyle = color; g.fillStyle = color;
    g.beginPath();
    if (kind === 'diamond' || kind === 'diamondo') { g.moveTo(q[0], q[1] - size); g.lineTo(q[0] + size, q[1]); g.lineTo(q[0], q[1] + size); g.lineTo(q[0] - size, q[1]); g.closePath(); }
    else if (kind === 'square' || kind === 'squareo') g.rect(q[0] - size * 0.8, q[1] - size * 0.8, size * 1.6, size * 1.6);
    else g.arc(q[0], q[1], size, 0, 2 * Math.PI);
    if (kind.endsWith('o') || kind === 'ring') { g.fillStyle = css('--surf'); g.fill(); g.stroke(); } else { g.fill(); g.strokeStyle = css('--surf'); g.lineWidth = 1.5; g.stroke(); }
    g.globalAlpha = 1;
  }
  function drawEllipse(g, x, y, r, psi, chi, dop, color, s3) {
    g.strokeStyle = css('--line'); g.setLineDash([2, 3]); g.lineWidth = 1; g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.stroke(); g.setLineDash([]);
    if (!(dop > 1e-6) || psi === null && chi === null) { g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.textAlign = 'center'; g.fillText('unpol.', x, y); return; }
    const a = r * dop, c = Math.abs(Math.tan(((chi || 0) * Math.PI) / 180)), b = a * c, ang = -((psi || 0) * Math.PI) / 180;
    g.save(); g.translate(x, y); g.rotate(ang);
    g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.ellipse(0, 0, a, Math.max(b, 0.6), 0, 0, 2 * Math.PI); g.stroke();
    if (c > 0.02) {
      // S₃ > 0 (right circular): clockwise as seen facing the source
      const dir = s3 > 0 ? 1 : -1, px = 0, py = -b, tx = dir, hx = px + tx * 6;
      g.fillStyle = color; g.beginPath(); g.moveTo(hx, py); g.lineTo(px - tx * 2, py - 4); g.lineTo(px - tx * 2, py + 4); g.closePath(); g.fill();
    }
    g.restore();
  }
  function drawSphere() {
    const { g, w, h: hh } = fitCanvas($('#polMap'));
    const isCloud = pol.view === 'pcloud', d = isCloud ? pol.jp : pcView();
    const stripH = isCloud ? 0 : Math.min(130, hh * 0.22), top = 6;
    const R = Math.max(40, Math.min(w * 0.36, (hh - stripH - top) / 2 - 34)), cx = w / 2, cy = top + (hh - stripH - top) / 2;
    g.font = '14px ' + css('--body'); g.fillStyle = css('--mute');
    const P = sphereFrame(g, cx, cy, R);
    const geom = { pts: [], cx, cy, R };
    if (!d) { g.textAlign = 'left'; g.fillText(pol.err || 'Computing…', 16, 22); pol.sgeom = geom; return; }
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    if (isCloud) {
      const sin = cloudInput(), pts = d.points.filter((p) => p.jones);
      let sum = [0, 0, 0, 0];
      const draw = pts.map((p) => { const so = mmulS(p.mueller, sin); sum = sum.map((x, i) => x + so[i]); return { p, s: so[0] > 0 ? [so[1] / so[0], so[2] / so[0], so[3] / so[0]] : null, rho: Math.hypot(p.px, p.py) }; }).filter((q) => q.s);
      const mn = Math.hypot(sum[1], sum[2], sum[3]), mh = mn > 0 ? [sum[1] / mn, sum[2] / mn, sum[3] / mn] : null;
      if (pol.cx > 1 && mh) for (const q of draw) {
        const r = Math.hypot(...q.s), u = q.s.map((x) => x / r), c = Math.max(-1, Math.min(1, u[0] * mh[0] + u[1] * mh[1] + u[2] * mh[2])), th = Math.acos(c);
        const t = u.map((x, i) => x - c * mh[i]), tn = Math.hypot(...t);
        if (tn > 1e-15) { const a = Math.min(Math.PI, th * pol.cx); q.s = mh.map((m, i) => r * (Math.cos(a) * m + Math.sin(a) * t[i] / tn)); }
      }
      draw.sort((a, b) => rotP(a.s)[2] - rotP(b.s)[2]);
      for (const q of draw) { const z = P(q.s); g.globalAlpha = z[2] >= 0 ? 1 : 0.3; g.fillStyle = ramp(Math.min(1, q.rho)); g.beginPath(); g.arc(z[0], z[1], 3, 0, 2 * Math.PI); g.fill(); }
      g.globalAlpha = 1;
      marker(g, P(sin.slice(1)), 'ring', css('--ink'), 6);
      const mean = [sum[1] / sum[0], sum[2] / sum[0], sum[3] / sum[0]], mq = P(mean);
      marker(g, mq, 'dot', css('--ink'), 4.5);
      g.fillStyle = css('--ink'); g.font = '12px ' + css('--body'); g.fillText('incoherent sum', mq[0] + 8, mq[1] - 6);
      // color bar
      const bx = w - 26, by = cy - R * 0.6, bh = R * 1.2;
      for (let i = 0; i < bh; i++) { g.fillStyle = ramp(1 - i / bh); g.fillRect(bx, by + i, 10, 1.2); }
      g.fillStyle = css('--ink2'); g.font = '11px ' + css('--mono'); g.textAlign = 'right'; g.fillText('edge', bx - 4, by + 8); g.fillText('center', bx - 4, by + bh - 2); g.textAlign = 'left';
      g.fillStyle = css('--ink'); g.font = '12px ' + css('--body');
      g.fillText('○ input  ● incoherent sum  · dots: one per pupil sample' + (pol.cx > 1 ? ' · spread ×' + pol.cx + ' about the sum' : '') + ' · drag to rotate', 12, hh - 10);
      pol.sgeom = geom; return;
    }
    const sts = sphereStates(), axes = d.cut ? null : d.cumulative;
    if (axes && axes.d_axis) { marker(g, P(axes.d_axis), 'diamond', css('--ink'), 6); marker(g, P(axes.d_axis.map((x) => -x)), 'diamondo', css('--ink'), 5); }
    if (axes && axes.fast_axis) { marker(g, P(axes.fast_axis), 'square', css('--ink'), 5.5); marker(g, P(axes.fast_axis.map((x) => -x)), 'squareo', css('--ink'), 4.5); }
    d.states.forEach((st, i) => {
      const col = stateColor(i, st.input.slice(1)), sel = i === pol.psel;
      let prev = P(st.input.slice(1));
      for (const sp of st.steps) {
        for (const a of sp.arc) { if (!a) continue; const q = P(a); seg(g, prev, q, col, sel ? 3 : 2); prev = q; }
        if (sp.point) { const q = P(sp.point); seg(g, prev, q, col, sel ? 3 : 2); prev = q; }
      }
    });
    d.states.forEach((st, i) => {
      const col = stateColor(i, st.input.slice(1)), sel = i === pol.psel, name = (sts[i] || ['S' + (i + 1)])[0];
      const q0 = P(st.input.slice(1));
      marker(g, q0, 'ring', col, sel ? 5.5 : 4.5); geom.pts.push({ x: q0[0], y: q0[1], i });
      let lastLab = q0;
      st.steps.forEach((sp, k) => {
        if (!sp.point) return;
        const q = P(sp.point), last = k === st.steps.length - 1;
        if (last) { marker(g, q, 'dot', col, sel ? 6 : 5); geom.pts.push({ x: q[0], y: q[1], i }); g.fillStyle = css('--ink'); g.font = (sel ? '600 ' : '') + '12px ' + css('--body'); g.globalAlpha = q[2] >= 0 ? 1 : 0.5; g.fillText(name, q[0] + 8, q[1] - 7); g.globalAlpha = 1; }
        else if (sel) { marker(g, q, 'dot', col, 3); if (Math.hypot(q[0] - lastLab[0], q[1] - lastLab[1]) > 14) { g.fillStyle = css('--ink2'); g.font = '10px ' + css('--mono'); g.fillText(String(sp.surface + 1), q[0] + 5, q[1] + 11); lastLab = q; } }
      });
    });
    // legend
    g.font = '12px ' + css('--body'); g.fillStyle = css('--ink2'); g.textAlign = 'left';
    let ly = 20;
    const lx = 12;
    d.states.forEach((st, i) => { const col = stateColor(i, st.input.slice(1)); g.strokeStyle = col; g.lineWidth = i === pol.psel ? 3 : 2; g.beginPath(); g.moveTo(lx, ly - 4); g.lineTo(lx + 18, ly - 4); g.stroke(); g.fillStyle = css(i === pol.psel ? '--ink' : '--ink2'); g.fillText((sts[i] || ['S' + (i + 1)])[0] + (i === pol.psel ? '  (selected)' : ''), lx + 24, ly); ly += 17; });
    ly += 4;
    marker(g, [lx + 9, ly - 4, 1], 'ring', css('--ink2'), 4); g.fillStyle = css('--ink2'); g.fillText('input', lx + 24, ly); ly += 17;
    marker(g, [lx + 9, ly - 4, 1], 'dot', css('--ink2'), 4.5); g.fillStyle = css('--ink2'); g.fillText(d.cut ? 'after surface ' + surfaceName(d.cut) : 'after the last surface', lx + 24, ly); ly += 17;
    if (axes && axes.d_axis) { marker(g, [lx + 9, ly - 4, 1], 'diamond', css('--ink'), 5); g.fillStyle = css('--ink2'); g.fillText('transmission axis (system)', lx + 24, ly); ly += 17; }
    if (axes && axes.fast_axis) { marker(g, [lx + 9, ly - 4, 1], 'square', css('--ink'), 4.5); g.fillStyle = css('--ink2'); g.fillText('fast axis (system)', lx + 24, ly); ly += 17; }
    g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.fillText('+S₁ H · +S₂ +45° · +S₃ R', lx, ly + 2);
    // ellipse strip for the selected state
    const st = d.states[pol.psel];
    if (st && stripH > 60) {
      const items = [{ lab: 'In', s: st.input, psi: null, chi: null }].concat(st.steps.map((sp) => ({ lab: 'S' + (sp.surface + 1), s: sp.stokes, psi: sp.psi_deg, chi: sp.chi_deg, dop: sp.dop })));
      const s0 = st.input; const p0 = Math.hypot(s0[1], s0[2], s0[3]);
      items[0].psi = Math.hypot(s0[1], s0[2]) > 1e-12 ? 0.5 * Math.atan2(s0[2], s0[1]) * 180 / Math.PI : null;
      items[0].chi = p0 > 1e-12 ? 0.5 * Math.asin(Math.max(-1, Math.min(1, s0[3] / p0))) * 180 / Math.PI : null; items[0].dop = p0;
      const y0 = hh - stripH, cw = Math.min(96, (w - 24) / items.length), r = Math.min(cw / 2 - 6, (stripH - 44) / 2), col = stateColor(pol.psel, st.input.slice(1));
      g.strokeStyle = css('--line'); g.beginPath(); g.moveTo(12, y0 - 2); g.lineTo(w - 12, y0 - 2); g.stroke();
      items.forEach((it, k) => {
        const x = 12 + cw * k + cw / 2, y = y0 + 8 + r;
        drawEllipse(g, x, y, r, it.psi, it.chi, it.dop, col, it.s[3]);
        g.fillStyle = css('--ink2'); g.font = '11px ' + css('--mono'); g.textAlign = 'center';
        g.fillText(it.lab, x, y + r + 13);
        if (it.dop !== undefined && it.dop < 0.9995) g.fillText('DOP ' + num(it.dop, 2), x, y + r + 26);
        else if (it.psi !== null) g.fillText(num(it.psi, 0) + '°/' + num(it.chi, 0) + '°', x, y + r + 26);
      });
      g.textAlign = 'left';
    }
    pol.sgeom = geom;
  }
  const mmulS = (m, s) => [0, 1, 2, 3].map((i) => m[i][0] * s[0] + m[i][1] * s[1] + m[i][2] * s[2] + m[i][3] * s[3]);
  const CLOUD_IN = [['h', 'H (0°)', [1, 0, 0]], ['v', 'V (90°)', [-1, 0, 0]], ['p45', '+45°', [0, 1, 0]], ['m45', '−45°', [0, -1, 0]], ['r', 'Right circular', [0, 0, 1]], ['l', 'Left circular', [0, 0, -1]], ['lens', 'Lens-tab input', null]];
  function cloudInput() { const c = CLOUD_IN.find((x) => x[0] === pol.cin) || CLOUD_IN[2]; const v = c[2] || lensStokes(); return [1, v[0], v[1], v[2]]; }
  function sphereDown(e) {
    pol.drag = { x: e.clientX, y: e.clientY, yaw: pol.yaw, pitch: pol.pitch, moved: false, id: e.pointerId };
    try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }
  function sphereMove(e) {
    const d = pol.drag; if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    if (!d.moved) return;
    pol.yaw = d.yaw + dx * 0.01; pol.pitch = Math.max(-1.55, Math.min(1.55, d.pitch + dy * 0.01));
    if (pol.view === 'synth') drawSynth(); else drawSphere();
  }
  function sphereUp(e) {
    const d = pol.drag; pol.drag = null;
    if (!d || d.moved || pol.view !== 'sphere' || !pol.sgeom) return;
    const r = e.target.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 18;
    for (const q of pol.sgeom.pts) { const dd = Math.hypot(q.x - x, q.y - y); if (dd < bd) { bd = dd; best = q; } }
    if (best && best.i !== pol.psel) { pol.psel = best.i; drawPol(); }
  }
  function sphereTiles() {
    if (pol.view === 'pcloud') {
      const d = pol.jp; if (!d) { $('#polTiles').replaceChildren(); return; }
      const sin = cloudInput(), pts = d.points.filter((p) => p.jones);
      let sum = [0, 0, 0, 0], maxAng = 0;
      const c = d.points[((d.n - 1) / 2) * d.n + (d.n - 1) / 2], cs = c && c.jones ? mmulS(c.mueller, sin) : null, cn = cs ? [cs[1] / cs[0], cs[2] / cs[0], cs[3] / cs[0]] : null;
      for (const p of pts) {
        const so = mmulS(p.mueller, sin); sum = sum.map((x, i) => x + so[i]);
        if (cn && so[0] > 0) { const dt = (so[1] * cn[0] + so[2] * cn[1] + so[3] * cn[2]) / so[0]; maxAng = Math.max(maxAng, Math.acos(Math.max(-1, Math.min(1, dt)))); }
      }
      const dop = Math.hypot(sum[1], sum[2], sum[3]) / sum[0];
      $('#polTiles').replaceChildren(tile('Sum DOP', num(dop, 6), 'incoherent sum over the pupil'), tile('Depolarization', num(1 - dop, 6), '1 − DOP of the sum'),
        tile('Largest spread', num(maxAng * 180 / Math.PI, 3), '° on the sphere from the chief ray'), tile('Samples', String(pts.length), d.n + ' × ' + d.n + ' grid'));
      return;
    }
    const d = pcView(); if (!d) { $('#polTiles').replaceChildren(); return; }
    const c = d.cumulative || {}, st = d.states[pol.psel], last = st && st.steps[st.steps.length - 1];
    if (d.cut !== null && d.cut !== undefined) {
      $('#polTiles').replaceChildren(tile('Up to', String(d.cut + 1), surfaceName(d.cut)), last ? tile('S₀ there', num(last.stokes[0], 4), 'power left, selected state') : null,
        last ? tile('Output there', last.dop < 0.9995 ? 'DOP ' + num(last.dop, 3) : num(last.psi_deg, 1) + '° / ' + num(last.chi_deg, 1) + '°', 'ψ / χ of the selected state') : null, tile('Whole path', num(c.retardance_deg, 2) + '°', 'retardance, for comparison'));
      return;
    }
    $('#polTiles').replaceChildren(tile('Diattenuation', num(c.diattenuation, 5), 'whole path, this ray'), tile('Retardance', num(c.retardance_deg, 3), '° · rotation ' + num(c.rotation_deg, 2) + '°'),
      tile('Transmission', num(c.transmission, 4), 'unpolarized'), last ? tile('Output', last.dop < 0.9995 ? 'DOP ' + num(last.dop, 3) : num(last.psi_deg, 1) + '° / ' + num(last.chi_deg, 1) + '°', last.dop < 0.9995 ? 'partially polarized' : 'ψ / χ of the selected state') : null);
  }
  function sphereTable() {
    const el = $('#polTable');
    $('#polLegend').replaceChildren();
    if (pol.view === 'pcloud') {
      $('#polSubT').textContent = 'About this view';
      el.replaceChildren(h('p', { class: 'hint' }, 'Each dot is the output polarization state of one pupil sample for the chosen input, in its local basis (x′ = global x ⟂ k). The spread of the cloud is the polarization aberration seen as states; the incoherent sum of all samples sits inside the sphere, and its distance from the surface is the depolarization a large detector would measure (compare the integrated Lu–Chipman view).'));
      return;
    }
    const d = pcView();
    if (!d) { $('#polSubT').textContent = 'Surface by surface'; el.replaceChildren(h('p', { class: 'hint' }, pol.err || 'Computing…')); return; }
    const sts = sphereStates(), st = d.states[pol.psel], name = (sts[pol.psel] || ['S' + (pol.psel + 1)])[0];
    $('#polSubT').textContent = 'Surface by surface: ' + name + ' input, pupil (' + num(d.pupil[0], 2) + ', ' + num(d.pupil[1], 2) + ')';
    const head = ['#', '', 'AOI', 'D', 'Ret.', 'S₀', 's₁', 's₂', 's₃', 'DOP', 'ψ', 'χ'];
    const f = (x, k) => (x === null || x === undefined ? '—' : num(x, k));
    const rows = [h('tr', null, h('td', null, 'in'), h('td', null, ''), h('td', null, ''), h('td', null, ''), h('td', null, ''), ...st.input.map((x) => h('td', null, f(x, 4))), h('td', null, f(Math.hypot(st.input[1], st.input[2], st.input[3]), 4)), h('td', null, ''), h('td', null, ''))];
    d.surfaces.forEach((s, k) => {
      const sp = st.steps[k], ax = s.axes || {}, pt = sp.point || [null, null, null];
      rows.push(h('tr', { title: s.name || '' }, h('td', null, String(s.surface + 1)), h('td', null, s.interaction === 'refract' ? '' : s.interaction === 'tir' ? 'TIR' : 'R'), h('td', null, f(s.aoi_deg, 2) + '°'),
        h('td', null, f(ax.diattenuation, 4)), h('td', null, f(ax.retardance_deg, 3) + '°'), h('td', null, f(sp.stokes[0], 4)), ...pt.map((x) => h('td', null, f(x, 4))), h('td', null, f(sp.dop, 4)), h('td', null, f(sp.psi_deg, 2) + '°'), h('td', null, f(sp.chi_deg, 2) + '°')));
    });
    el.replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, head.map((c) => h('th', null, c)))), h('tbody', null, rows))),
      h('p', { class: 'hint', style: 'margin-top:8px' }, 's = (S₁, S₂, S₃)/S₀ in the local basis after each surface; S₀ is the power transmittance from the start. D and Ret. are the surface’s own diattenuation and retardance between right-handed local bases: external reflection below Brewster’s angle reads near 180° (it reverses the helicity), TIR reads the Born & Wolf phase difference δ. R = reflection.'));
  }

  // ───── polarization synthesis: retarder solver on the Poincaré sphere ─────
  Object.assign(pol, { syMode: 'connect', syFrom: 'H', syTo: 'R', syRet: 120, syAz: 10, syEl: 15, syInv: false, syProbe: 'D', syTpl: '', syBand: '', syWl0: '', syPlates: 3, syPRet: '180', syOrder: 0,
    syARet: 180, syAAz: 0, syPres: '', syStates: 'H\nD\nR', syMax: 6, sy: null, syKey: '', sySel: [0, 0], syErr: null,
    syTc: { ax: 0.5, rt: 1, dist: 'normal', trials: 2000, spec: 1, adjust: 'none' }, syTol: null, syTolKey: '', syTolBusy: false });
  const SY_MODES = [['connect', 'Connect two states (from → to)'], ['decompose', 'Decompose a retarder (Euler sequences)'], ['achromat', 'Design an achromatic retarder'], ['compensate', 'Compensate this design (chief ray)'], ['geometric_phase', 'Geometric (Pancharatnam) phase of a loop']];
  const SY_DEFAULT = { connect: 'retarder · QWP · HWP · LCVR0 · LCVR45 · rotator · QWP HWP · HWP QWP · QWP QWP · LCVR0 LCVR45 · LCVR45 LCVR0', decompose: 'QWP HWP QWP · QWP QWP HWP · LCVR0 LCVR45 LCVR0 · LCVR45 LCVR0 LCVR45 · retarder rotator · retarder · HWP HWP' };
  function syState(t) {
    const s = String(t || '').trim();
    const m = s.match(/^(-?[\d.]+)\s*°?\s*\/\s*(-?[\d.]+)\s*°?$/);
    if (m) return { azimuth_deg: +m[1], ellipticity_deg: +m[2] };
    const v = s.split(/[\s,]+/).filter(Boolean).map(Number);
    if ((v.length === 3 || v.length === 4) && v.every(Number.isFinite)) return v;
    return s;
  }
  function syTemplates() {
    const lines = pol.syTpl.split(/\n|;/).map((l) => l.trim()).filter(Boolean);
    return lines.length ? lines.map((l) => l.split(/[\s,→>]+/).filter(Boolean)) : null;
  }
  function syBand() {
    const v = pol.syBand.split(/[\s,–-]+/).filter(Boolean).map(Number);
    return v.length === 2 && v.every((x) => x > 0) ? [Math.min(v[0], v[1]) / 1000, Math.max(v[0], v[1]) / 1000] : null;
  }
  function synthReq() {
    const m = pol.syMode, band = syBand(), wl0 = +pol.syWl0 > 0 ? +pol.syWl0 / 1000 : null, tpl = syTemplates();
    const target = { retarder: { retardance_deg: +pol.syRet || 0, azimuth_deg: +pol.syAz || 0, ellipticity_deg: +pol.syEl || 0 }, invert: !!pol.syInv };
    let r;
    if (m === 'connect') r = { cmd: 'pol_synth', mode: m, from: syState(pol.syFrom), to: syState(pol.syTo) };
    else if (m === 'decompose') r = Object.assign({ cmd: 'pol_synth', mode: m, probe: syState(pol.syProbe) }, target);
    else if (m === 'achromat') {
      const rets = pol.syPRet.split(/[\s,]+/).filter(Boolean).map(Number).filter(Number.isFinite);
      r = { cmd: 'pol_synth', mode: m, target: { retarder: { retardance_deg: +pol.syARet || 0, azimuth_deg: +pol.syAAz || 0 } }, band: band || [0.45, 0.65], plates: rets.length > 1 ? rets.length : Math.max(1, Math.min(8, Math.round(+pol.syPlates) || 3)), retardance_deg: rets.length > 1 ? rets : rets[0] || 180, order: +pol.syOrder || 0 };
      if (!band) r.band = [0.45, 0.65];
    } else if (m === 'compensate') { r = traceReq('pol_synth', { mode: m, n: 11 }); if (pol.syPres.trim()) r.preserve = syState(pol.syPres); }
    else r = { cmd: 'pol_synth', mode: m, states: pol.syStates.split(/\n|;/).map((x) => x.trim()).filter(Boolean).map(syState) };
    if (band && m !== 'geometric_phase') r.band = band;
    if (wl0 && m !== 'geometric_phase') r.wl = wl0;
    if (tpl && m !== 'achromat' && m !== 'geometric_phase') r.templates = tpl;
    if (m !== 'geometric_phase') r.max_solutions = Math.max(1, Math.min(32, Math.round(+pol.syMax) || 6));
    return r;
  }
  function computeSynth(force) {
    let req;
    try { req = synthReq(); } catch (e) { pol.syErr = e.message; drawPol(); return; }
    const key = JSON.stringify(req);
    if (!force && pol.syKey === key && pol.sy) return;
    pol.syKey = key; pol.sy = null; pol.syErr = null; pol.sySel = [0, 0];
    const token = ++pol.token, t0 = performance.now();
    $('#polStatus').textContent = 'solving…'; drawPol();
    runAsync(req).then((r) => {
      if (token !== pol.token) return;
      if (!r || r.error) { pol.syErr = r ? r.error : 'no result'; pol.syKey = ''; $('#polStatus').textContent = pol.syErr; }
      else {
        pol.sy = r;
        if (r.best && r.best.length) pol.sySel = [r.best[0].template, r.best[0].solution];
        else if (r.templates) { const ti = r.templates.findIndex((t) => t.solutions.length); pol.sySel = [Math.max(ti, 0), 0]; }
        $('#polStatus').textContent = 'solved in ' + Math.round(performance.now() - t0) + ' ms';
      }
      drawPol();
    });
  }
  function synthForm() {
    const re = () => computeSynth(false), m = pol.syMode, txt = (label, key, ph, id) => field(label, pol[key], (x) => { pol[key] = x === null ? '' : String(x); re(); }, { id, text: true, placeholder: ph });
    const area = (label, key, ph, id) => { const t = h('textarea', { id, rows: 3, placeholder: ph, style: 'width:100%;box-sizing:border-box;resize:vertical;font-family:var(--mono);font-size:12px' }, pol[key]); t.addEventListener('change', () => { pol[key] = t.value; re(); }); return h('label', { class: 'f', style: 'grid-column:1 / -1' }, label, t); };
    const num_ = (label, key, id) => field(label, pol[key], (x) => { pol[key] = x === null ? 0 : x; re(); }, { id });
    const items = [select('Task', m, SY_MODES, (x) => { pol.syMode = x; pol.sy = null; pol.syKey = ''; drawPol(); re(); }, 'sy-mode')];
    if (m === 'connect') items.push(txt('From', 'syFrom', 'H, V, D, A, R, L · s₁ s₂ s₃ · ψ°/χ°', 'sy-from'), txt('To', 'syTo', 'e.g., R or 30/10', 'sy-to'));
    if (m === 'decompose') items.push(num_('Retardance δ (°)', 'syRet', 'sy-ret'), num_('Fast axis azimuth ψ (°)', 'syAz', 'sy-az'), num_('Fast axis ellipticity χ (°)', 'syEl', 'sy-el'));
    if (m === 'achromat') items.push(num_('Target retardance δ (°)', 'syARet', 'sy-aret'), num_('Target fast axis ψ (°)', 'syAAz', 'sy-aaz'));
    if (m === 'decompose') items.push(select('Solve for', pol.syInv ? 'inv' : 'op', [['op', 'The retarder itself'], ['inv', 'Its inverse (a compensator)']], (x) => { pol.syInv = x === 'inv'; re(); }, 'sy-inv'), txt('Probe state (path)', 'syProbe', 'H', 'sy-probe'));
    if (m === 'achromat') items.push(txt('Plate retardances at λ₀ (°)', 'syPRet', '180 · or 90, 180, 90', 'sy-pret'), num_('Plates (if one retardance)', 'syPlates', 'sy-plates'), num_('Order (multi-order plates)', 'syOrder', 'sy-order'));
    if (m === 'compensate') items.push(txt('Keep this state (blank: cancel all retardance)', 'syPres', 'e.g., H or 30/0', 'sy-pres'));
    if (m === 'geometric_phase') items.push(area('States around the loop (one per line)', 'syStates', 'H\nD\nR', 'sy-states'));
    if (m !== 'geometric_phase') items.push(txt(m === 'achromat' ? 'Band (nm)' : 'Band for the chromatic check (nm)', 'syBand', m === 'achromat' ? '450–650' : 'blank: none', 'sy-band'), txt('λ₀ (nm)', 'syWl0', 'band center', 'sy-wl0'));
    if (m === 'connect' || m === 'decompose' || m === 'compensate') items.push(area('Element sequences (one per line; blank: defaults)', 'syTpl', (SY_DEFAULT[m === 'compensate' && !pol.syPres.trim() ? 'decompose' : m === 'compensate' ? 'connect' : m] || '').split(' · ').join('\n'), 'sy-tpl'));
    if (m !== 'geometric_phase') items.push(num_('Solutions per sequence', 'syMax', 'sy-max'));
    items.push(h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', id: 'sy-run', onclick: () => computeSynth(true) }, 'Solve')));
    $('#polForm').replaceChildren(...items.filter(Boolean));
  }
  function sySolution() {
    const d = pol.sy; if (!d) return null;
    if (d.mode === 'achromat') return d.solutions[pol.sySel[1]] || d.solutions[0] || null;
    if (!d.templates) return null;
    const t = d.templates[pol.sySel[0]]; if (!t) return null;
    return t.solutions[pol.sySel[1]] || t.closest || null;
  }
  const syEl = (e) => (e.type === 'rotator' ? e.label + ' ' + num(e.rotation_deg, 2) + '°' : e.label + (e.free[0] ? ' δ ' + num(e.retardance_deg, 2) + '°' : '') + (e.free[1] ? ' @ ' + num(e.axis_deg, 2) + '°' : e.free[0] ? '' : ' @ ' + num(e.axis_deg, 2) + '°'));
  function drawSynth() {
    const { g, w, h: hh } = fitCanvas($('#polMap')), d = pol.sy, s = sySolution();
    const ach = d && d.mode === 'achromat', stripH = ach ? Math.min(170, hh * 0.34) : 0, top = 6;
    const R = Math.max(40, Math.min(w * 0.36, (hh - stripH - top) / 2 - 34)), cx = w / 2, cy = top + (hh - stripH - top) / 2;
    const P = sphereFrame(g, cx, cy, R);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = '14px ' + css('--body');
    if (!d) { g.fillStyle = pol.syErr ? css('--bad') : css('--mute'); g.fillText(pol.syErr || 'Solving…', 16, 22); pol.sgeom = { pts: [], cx, cy, R }; return; }
    const legend = [];
    if (d.mode === 'geometric_phase') {
      let prev = P(d.path[0]);
      for (let i = 1; i < d.path.length; i++) { const q = P(d.path[i]); seg(g, prev, q, css('--accent'), 2.5); prev = q; }
      d.states.forEach((v, i) => { const q = P(v); marker(g, q, i ? 'dot' : 'ring', css('--accent'), 5); g.fillStyle = css('--ink'); g.font = '12px ' + css('--body'); g.fillText(String(i + 1), q[0] + 8, q[1] - 6); });
      legend.push(['--accent', 'closed geodesic loop through the states']);
    } else if (s && s.path) {
      const els = s.elements, n = Math.round((s.path.length - 1) / Math.max(els.length, 1));
      els.forEach((e, k) => {
        const col = css(SER[k % 6]);
        let prev = P(s.path[k * n]);
        for (let i = k * n + 1; i <= (k + 1) * n && i < s.path.length; i++) { const q = P(s.path[i]); seg(g, prev, q, col, 3); prev = q; }
        const ax = e.type === 'rotator' ? [0, 0, 1] : [Math.cos(2 * e.axis_deg * Math.PI / 180), Math.sin(2 * e.axis_deg * Math.PI / 180), 0];
        marker(g, P(ax), 'square', col, 4.5);
        legend.push([SER[k % 6], (k + 1) + '. ' + syEl(e)]);
      });
      marker(g, P(s.path[0]), 'ring', css('--ink'), 5.5);
      marker(g, P(s.path[s.path.length - 1]), 'dot', css('--ink'), 5);
      if (d.mode === 'connect' || (d.mode === 'compensate' && d.preserve)) {
        const tg = d.mode === 'connect' ? d.to : d.preserve;
        marker(g, P(tg), 'diamondo', css('--ink'), 6);
      }
    }
    const tl = syTolLive();
    if (tl && tl.cloud && d.mode !== 'geometric_phase') {
      g.fillStyle = css('--bad'); g.globalAlpha = 0.55;
      for (const v of tl.cloud) { const q = P(v); g.globalAlpha = q[2] >= 0 ? 0.55 : 0.18; g.beginPath(); g.arc(q[0], q[1], 1.7, 0, 7); g.fill(); }
      g.globalAlpha = 1; legend.push(['--bad', 'Monte Carlo outputs (' + tl.cloud.length + ' trials)']);
    }
    g.font = '12px ' + css('--body'); let ly = 20;
    for (const [c, t] of legend) { g.strokeStyle = css(c); g.lineWidth = 3; g.beginPath(); g.moveTo(12, ly - 4); g.lineTo(30, ly - 4); g.stroke(); g.fillStyle = css('--ink2'); g.fillText(t, 36, ly); ly += 17; }
    if (d.mode !== 'geometric_phase') {
      marker(g, [21, ly - 4, 1], 'ring', css('--ink2'), 4); g.fillStyle = css('--ink2'); g.fillText(d.mode === 'connect' ? 'from' : d.mode === 'compensate' ? (d.preserve ? 'the state after the system' : 'probe H, after the system') : 'probe state', 36, ly); ly += 17;
      marker(g, [21, ly - 4, 1], 'dot', css('--ink2'), 4.5); g.fillStyle = css('--ink2'); g.fillText('after the sequence', 36, ly); ly += 17;
      if (d.mode === 'connect' || (d.mode === 'compensate' && d.preserve)) { marker(g, [21, ly - 4, 1], 'diamondo', css('--ink2'), 5); g.fillStyle = css('--ink2'); g.fillText('target', 36, ly); ly += 17; }
      marker(g, [21, ly - 4, 1], 'square', css('--ink2'), 4); g.fillStyle = css('--ink2'); g.fillText('each element’s fast axis (rotators: S₃)', 36, ly); ly += 17;
    }
    g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.fillText('+S₁ H · +S₂ +45° · +S₃ R · drag to rotate', 12, ly + 2);
    if (ach && s && s.band) {
      // band error: the stack against a single plate
      const y0 = hh - stripH + 14, x0 = 52, x1 = w - 16, y1 = hh - 26, wl = s.band.wl, sp = d.single_plate;
      let ymax = Math.max(...s.band.error_deg, sp ? Math.max(...sp.error_deg) : 0, 1e-3) * 1.1;
      const X = (l) => x0 + (x1 - x0) * (l - wl[0]) / (wl[wl.length - 1] - wl[0]), Y = (v) => y1 - (y1 - y0) * v / ymax;
      g.strokeStyle = css('--line'); g.lineWidth = 1; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
      g.fillStyle = css('--mute'); g.font = '11px ' + css('--mono'); g.textAlign = 'right'; g.fillText(num(ymax, 1) + '°', x0 - 4, y0 + 8); g.fillText('0', x0 - 4, y1);
      g.textAlign = 'center'; g.fillText(num(wl[0] * 1000, 0) + ' nm', x0, y1 + 14); g.fillText(num(wl[wl.length - 1] * 1000, 0) + ' nm', x1, y1 + 14);
      const line = (ys, col, dash) => { g.strokeStyle = css(col); g.lineWidth = 2; g.setLineDash(dash); g.beginPath(); ys.forEach((v, i) => { const x = X(wl[i]), y = Y(v); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.setLineDash([]); };
      if (sp) line(sp.error_deg, '--mute', [5, 4]);
      line(s.band.error_deg, '--accent', []);
      g.textAlign = 'left'; g.font = '11px ' + css('--body'); g.fillStyle = css('--ink2');
      g.fillText('Operator error across the band — solid: this stack · dashed: one plate', x0 + 6, y0 + 2);
    }
    pol.sgeom = { pts: [], cx, cy, R };
  }
  function synthTiles() {
    const d = pol.sy, s = sySolution();
    if (!d) { $('#polTiles').replaceChildren(); return; }
    if (d.mode === 'geometric_phase') { $('#polTiles').replaceChildren(tile('Solid angle', num(d.solid_angle_sr, 5), 'sr, enclosed by the loop'), tile('Geometric phase', num(d.geometric_phase_deg, 3) + '°', '−Ω/2 (Pancharatnam)'), tile('States', String(d.states.length), 'closed by geodesics')); return; }
    const t = d.target || d.system, out = [];
    if (t && t.retardance_deg !== undefined) out.push(tile(d.mode === 'compensate' ? 'System retardance' : 'Target retardance', num(t.retardance_deg, 3) + '°', 'fast axis ψ ' + num(t.fast_azimuth_deg, 2) + '°, χ ' + num(t.fast_ellipticity_deg, 2) + '°'));
    if (d.mode === 'connect') out.push(tile('Separation', num(d.separation_deg, 3) + '°', 'on the sphere'));
    if (s) {
      out.push(d.mode === 'achromat' ? tile('Error at λ₀', num(s.error_deg, 4) + '°', 'traded for the band') : tile('Error', num(s.error_deg, 6) + '°', s.error_deg > 1e-6 ? 'closest setting' : 'exact'));
      if (s.geometric_phase_deg !== undefined) out.push(tile('Geometric phase', num(s.geometric_phase_deg, 2) + '°', 'loop closed back to the start'));
      out.push(tile('Axis sensitivity', num(s.axis_sensitivity_deg_per_deg, 3), '° on the sphere per ° of axis error'));
      if (s.chromatic && !s.band) out.push(tile('Across the band', num(s.chromatic.max_deg, 3) + '°', 'worst error, zero-order plates'));
      if (s.band) out.push(tile('Across the band', num(s.band.max_deg, 3) + '°', 'worst; one plate ' + (d.single_plate ? num(d.single_plate.max_deg, 2) + '°' : '—')));
      if (s.pupil_after) out.push(tile('Pupil after', num(s.pupil_after.retardance_rms_deg, 4) + '°', 'RMS retardance (before ' + num(d.pupil_before.retardance_rms_deg, 3) + '°)'));
    }
    $('#polTiles').replaceChildren(...out);
  }
  // ── tolerance of the selected solution (pol_synth mode tolerance) ──
  function syTolReq() {
    const d = pol.sy, s = sySolution();
    if (!d || !s || !s.elements || d.mode === 'geometric_phase') return null;
    const seq = s.elements.map((e) => (e.type === 'rotator' ? { type: 'rotator', rotation_deg: e.rotation_deg } : { type: 'linear', retardance_deg: e.retardance_deg, axis_deg: e.axis_deg }));
    const c = pol.syTc, r = { cmd: 'pol_synth', mode: 'tolerance', sequence: seq, axis_tol_deg: +c.ax || 0, retardance_tol_pct: +c.rt || 0, distribution: c.dist, trials: Math.max(10, Math.min(20000, Math.round(+c.trials) || 2000)), spec_deg: +c.spec || 1, seed: 1 };
    if (d.mode === 'connect') { r.from = d.from; r.to = d.to; }
    else if (d.mode === 'compensate' && d.preserve) { r.from = s.path ? s.path[0] : d.preserve; r.to = d.preserve; }
    else if (d.mode === 'decompose') { const req = synthReq(); r.target = { retarder: req.retarder, invert: req.invert }; }
    else if (d.mode === 'achromat') { r.target = { retarder: { retardance_deg: +pol.syARet || 0, azimuth_deg: +pol.syAAz || 0 } }; r.band = [d.wavelengths[0], d.wavelengths[d.wavelengths.length - 1]]; r.band_points = 7; if (d.wl) r.wl = d.wl; }
    if (c.adjust === 'last') r.adjust = [seq.length - 1];
    else if (c.adjust === 'first') r.adjust = [0];
    return r;
  }
  function runSyTol() {
    const req = syTolReq(); if (!req) return;
    pol.syTolKey = JSON.stringify(req); pol.syTol = null; pol.syTolBusy = true; synthTable();
    runAsync(req).then((r) => {
      pol.syTolBusy = false;
      if (pol.syTolKey !== JSON.stringify(req)) return;
      if (!r || r.error) { toast(r ? r.error : 'The tolerance run failed'); pol.syTolKey = ''; } else pol.syTol = r;
      if (pol.view === 'synth') { drawSynth(); synthTable(); }
    });
  }
  const syTolLive = () => { const q = syTolReq(); return pol.syTol && q && JSON.stringify(q) === pol.syTolKey ? pol.syTol : null; };
  function syTolSection() {
    const d = pol.sy, s = sySolution();
    if (!d || !s || !s.elements || d.mode === 'geometric_phase') return null;
    const c = pol.syTc, t = syTolLive(), f = (x, k) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : num(x, k));
    const inp = (label, key, id) => field(label, c[key], (x) => { c[key] = x === null ? 0 : x; synthTable(); }, { id });
    const form = h('div', { class: 'form', style: 'margin-top:4px' },
      inp('Axis error (°)', 'ax', 'syt-ax'), inp('Retardance error (%)', 'rt', 'syt-rt'),
      select('Errors are', c.dist, [['normal', 'Normal, σ = the value'], ['uniform', 'Uniform within ± the value']], (x) => { c.dist = x; synthTable(); }, 'syt-dist'),
      inp('Trials', 'trials', 'syt-n'), inp('Pass if error ≤ (°)', 'spec', 'syt-spec'),
      select('Re-align on the bench', c.adjust, [['none', 'No: as assembled'], ['last', 'Turn the last element'], ['first', 'Turn the first element']], (x) => { c.adjust = x; synthTable(); }, 'syt-adj'),
      h('label', { class: 'f' }, 'Monte Carlo', h('button', { class: 'btn', type: 'button', id: 'syt-run', onclick: runSyTol, disabled: pol.syTolBusy ? 'disabled' : null }, pol.syTolBusy ? 'Running…' : 'Run')));
    const out = [h('h3', { style: 'margin:2px 0 2px;font-size:14px' }, 'Tolerance the selected solution'),
      h('p', { class: 'hint', style: 'margin:0 0 6px' }, 'Every trial turns each element by a random axis error and scales its retardance by a random factor, then measures how far the output lands from the target on the sphere' + (d.mode === 'achromat' ? ' (worst across the band)' : d.mode === 'connect' || (d.mode === 'compensate' && d.preserve) ? '' : ' (operator error: the retardance of the residual)') + '.'), form];
    if (t) {
      const e = t.error_deg;
      out.push(h('div', { class: 'tiles', style: 'margin-top:10px' }, tile('Yield', num(100 * t.yield, 1) + ' %', 'trials within ' + num(t.spec_deg, 2) + '°'), tile('RMS error', f(e.rms, 3) + '°', (t.adjust ? 'first-order, before re-alignment ' : 'first-order estimate ') + f(t.linear_rms_deg, 3) + '°'), tile('95 % of trials', '≤ ' + f(e.p95, 3) + '°', 'median ' + f(e.p50, 3) + '°, worst ' + f(e.max, 3) + '°')));
      const cv = h('canvas', { 'aria-label': 'Histogram of the output error over the trials' });
      out.push(h('div', { style: 'position:relative;height:120px;margin-top:8px' }, cv));
      requestAnimationFrame(() => {
        const { g, w, h: hh } = fitCanvas(cv), cnt = t.histogram.counts, bw = t.histogram.bin_width_deg, mx = Math.max(...cnt, 1), x0 = 34, x1 = w - 8, y0 = 20, y1 = hh - 20;
        const X = (v) => x0 + (x1 - x0) * v / (bw * cnt.length);
        g.fillStyle = css('--accent'); cnt.forEach((n, i) => { const hgt = (y1 - y0) * n / mx; g.fillRect(X(i * bw) + 1, y1 - hgt, Math.max(1, X(bw) - X(0) - 2), hgt); });
        g.strokeStyle = css('--line'); g.beginPath(); g.moveTo(x0, y1); g.lineTo(x1, y1); g.stroke();
        if (t.spec_deg <= bw * cnt.length) { g.strokeStyle = css('--bad'); g.setLineDash([4, 3]); g.beginPath(); g.moveTo(X(t.spec_deg), y0); g.lineTo(X(t.spec_deg), y1); g.stroke(); g.setLineDash([]); }
        g.fillStyle = css('--mute'); g.font = '11px ' + css('--mono'); g.textAlign = 'center';
        for (let k = 0; k <= 4; k++) { g.textAlign = k === 4 ? 'right' : k === 0 ? 'left' : 'center'; g.fillText(num(k * bw * cnt.length / 4, 2) + '°', X(k * bw * cnt.length / 4), hh - 6); }
        g.textAlign = 'left'; g.font = '11px ' + css('--body'); g.fillStyle = css('--ink2'); g.fillText('Error on the sphere over ' + t.trials + ' trials' + (t.spec_deg <= bw * cnt.length ? ' · dashed: pass limit' : ''), x0, 11);
      });
      const nm = (b) => { const el = s.elements[b.element]; return (b.element + 1) + '. ' + (el ? el.label : '') + ' ' + (b.parameter === 'retardance' ? 'retardance' : b.parameter === 'rotation' ? 'rotation' : 'axis'); };
      out.push(h('div', { class: 'rtable', style: 'margin-top:8px' }, h('table', null, h('thead', null, h('tr', null, ['Error source', 'Tolerance', 'Sensitivity', 'RMS share'].map((x) => h('th', null, x)))),
        h('tbody', null, t.budget.map((b) => h('tr', null, h('td', { style: 'text-align:left' }, nm(b)), h('td', null, (b.unit === '%' ? '±' : '±') + num(b.tolerance, 2) + (b.unit === '%' ? ' %' : '°')),
          h('td', null, num(b.sensitivity, 3) + (b.unit === '%' ? ' °/%' : ' °/°')), h('td', null, h('span', { style: 'display:inline-block;height:8px;width:' + Math.round(60 * b.share) + 'px;background:var(--accent);border-radius:2px;margin-right:6px;vertical-align:middle' }), num(100 * b.share, 1) + ' %')))))));
      out.push(h('p', { class: 'hint', style: 'margin-top:6px' }, 'Sensitivity: degrees on the sphere per degree of axis error or per 1 % of retardance error, to first order. The shares add up the variance of the first-order estimate; the tightest tolerance pays off where the share is largest.' + (t.adjust ? ' After the errors, ' + (t.adjust[0].element + 1 === s.elements.length ? 'the last' : 'the first') + ' element is turned to the best setting (moves up to ' + num(t.adjust[0].max_move_deg, 2) + '°); the shares are before that.' : '') + ' The cloud on the sphere shows the outputs of the first ' + t.cloud.length + ' trials.'));
    }
    return h('div', { id: 'syTol', style: 'border-bottom:1px solid var(--line);padding-bottom:12px;margin-bottom:6px' }, out);
  }
  function synthTable() {
    const el = $('#polTable'), d = pol.sy;
    $('#polLegend').replaceChildren();
    if (!d) { $('#polSubT').textContent = 'Solutions'; el.replaceChildren(h('p', { class: 'hint' }, pol.syErr || 'Solving…')); return; }
    if (d.mode === 'geometric_phase') { $('#polSubT').textContent = 'Loop'; el.replaceChildren(h('p', { class: 'hint' }, 'The Pancharatnam–Berry phase of light carried around a closed loop on the Poincaré sphere is −Ω/2, Ω the solid angle the loop encloses (positive when it runs anticlockwise seen from outside). It is independent of the elements that carry the light around: only the path matters.')); return; }
    const f = (x, k) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : num(x, k));
    const pick = (ti, si) => { pol.sySel = [ti, si]; drawPol(); };
    const rows = [];
    if (d.mode === 'achromat') {
      $('#polSubT').textContent = 'Achromatic stacks (best first)';
      d.solutions.forEach((s, si) => rows.push(h('tr', { style: 'cursor:pointer' + (si === pol.sySel[1] ? ';background:var(--sunk);font-weight:600' : ''), onclick: () => pick(0, si) }, h('td', null, String(si + 1)), h('td', { style: 'text-align:left;white-space:normal' }, s.elements.map(syEl).join(' → ')), h('td', null, f(s.band.max_deg, 3) + '°'), h('td', null, f(s.band.rms_deg, 3) + '°'), h('td', null, f(s.axis_sensitivity_deg_per_deg, 3)))));
      el.replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['#', 'Plates (fast-axis azimuths)', 'Worst', 'RMS', 'Axis sens.'].map((c) => h('th', null, c)))), h('tbody', null, rows))),
        h('p', { class: 'hint', style: 'margin-top:8px' }, 'Each stack is fitted by least squares over ' + d.wavelengths.length + ' wavelengths so that the stack equals the target retarder across the band. Plates are zero-order (δ ∝ 1/λ)' + (d.order ? ', order ' + d.order : '') + '. Worst / RMS: the rotation angle between the stack and the target on the Poincaré sphere. One plate of the target’s retardance: worst ' + (d.single_plate ? f(d.single_plate.max_deg, 2) + '°' : '—') + '.'));
      { const ts = syTolSection(); if (ts) el.prepend(ts); }
      return;
    }
    $('#polSubT').textContent = d.mode === 'connect' ? 'Element settings that take the state there' : d.mode === 'compensate' ? 'Compensators after the system' : 'Sequences equal to the retarder';
    d.templates.forEach((t, ti) => {
      rows.push(h('tr', null, h('td', { colspan: 8, style: 'font-weight:600;padding-top:10px;text-align:left;white-space:normal;font-family:var(--body)' }, t.template + (t.reachable ? ' — ' + t.found + ' setting' + (t.found === 1 ? '' : 's') + (t.family_dim ? ' (a ' + t.family_dim + '-parameter family, sampled)' : '') : ' — not reachable'))));
      const list = t.reachable ? t.solutions : [t.closest];
      list.forEach((s, si) => rows.push(h('tr', { style: 'cursor:pointer' + (ti === pol.sySel[0] && si === pol.sySel[1] ? ';background:var(--sunk);font-weight:600' : ''), onclick: () => pick(ti, si) },
        h('td', null, t.reachable ? String(si + 1) : 'closest'), h('td', { style: 'text-align:left;white-space:normal' }, s.elements.map(syEl).join(' → ')), h('td', null, f(s.error_deg, t.reachable ? 8 : 3) + '°'),
        h('td', null, f(s.axis_sensitivity_deg_per_deg, 3)), h('td', null, f(s.retardance_sensitivity_deg_per_pct, 3)), h('td', null, s.chromatic ? f(s.chromatic.max_deg, 3) + '°' : '—'),
        h('td', null, s.geometric_phase_deg !== undefined ? f(s.geometric_phase_deg, 2) + '°' : s.pupil_after ? f(s.pupil_after.retardance_rms_deg, 4) + '°' : '—'), h('td', null, f(s.path_length_deg, 1) + '°'))));
    });
    const last = d.mode === 'connect' ? 'Geo. phase' : d.mode === 'compensate' ? 'Pupil RMS ret.' : '—';
    el.replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['#', 'Settings (light order)', 'Error', 'Axis sens. °/°', 'Ret. sens. °/%', 'Band worst', last, 'Path'].map((c) => h('th', null, c)))), h('tbody', null, rows))),
      h('p', { class: 'hint', style: 'margin-top:8px' }, 'Fast-axis azimuths from x (counter-clockwise looking into the beam), retardances at λ₀. Sensitivities: how far the output moves on the sphere for 1° of axis error or 1 % of retardance error (root-sum-square over the elements). Band worst: zero-order plates (δ ∝ 1/λ), rotators achromatic. A family of settings is sampled at round values of the angles that carry it. Click a row to draw its path.'));
    { const ts = syTolSection(); if (ts) el.prepend(ts); }
  }

  // ───── measured Mueller data: import (AxoScan and other exports), check, fit (mueller_data) ─────
  Object.assign(pol, { md: { text: '', name: '', sample: 'film', csign: 1, frame: 0, wl: '', model: 'film', n: 1.52, d: 80, freeR0: true, freeRth: true, freeSlow: true, seq: 'retarder', disp: 'zero_order', wl0: 550, elems: 'all', show: 'mueller', res: null, key: '', err: null, sel: -1 } });
  const MD_SHOW = [['mueller', 'Mueller elements'], ['ret', 'Linear retardance (nm)'], ['retd', 'Linear retardance (°)'], ['axis', 'Slow axis (°)'], ['dia', 'Diattenuation'], ['dep', 'Depolarization index'], ['neg', 'Coherency check (negativity)']];
  const MD_VAR = { wavelength_nm: 'Wavelength (nm)', aoi_deg: 'Tilt (°)', plane_deg: 'Plane of incidence (°)', rotation_deg: 'Sample rotation (°)', x: 'x', y: 'y' };
  let mdSamples = null;
  function mdSampleTexts() {
    if (mdSamples) return mdSamples;
    const film = { type: 'film', mean_index: 1.52, thickness_um: 80 }, tilts = [], spec = [];
    for (let k = 0; k <= 24; k++) tilts.push({ wavelength_nm: 550, aoi_deg: -60 + 5 * k, plane_deg: 90 });
    for (let k = 0; k <= 40; k++) spec.push({ wavelength_nm: 400 + 10 * k });
    const a = call({ cmd: 'mueller_data', mode: 'simulate', model: film, parameters: [137.5, 95, 12], points: tilts, noise: 0.0015, seed: 21, format: 'csv', title: 'Retardation film, tilt scan about x (simulated AxoScan export)' }).text;
    const b = call({ cmd: 'mueller_data', mode: 'simulate', model: { type: 'sequence', sequence: [{ type: 'linear', retardance_deg: 'free', axis_deg: 'free' }], wl_nm: 633 }, parameters: [88.6, 2.5], points: spec, noise: 0.001, seed: 5, format: 'csv', title: 'Zero-order quarter-wave plate for 633 nm, spectral scan (simulated)' }).text;
    const c = '# Raw Mueller matrices, one block per measurement\n# (the second has a calibration gain error and is not physical)\nWavelength: 633 nm\n1.0000 0.0021 -0.0013 0.0008\n0.0019 0.5012 0.8649 -0.0102\n-0.0011 0.8653 -0.5009 0.0117\n0.0006 0.0098 -0.0121 -0.9995\n\nWavelength: 633 nm\n1.0000 0.0010 0.0004 -0.0006\n0.0012 1.0370 0.0021 0.0009\n0.0003 -0.0018 1.0352 0.0026\n-0.0004 0.0011 -0.0024 1.0361\n\nWavelength: 633 nm\n1.0000 0.6530 0.0012 0.0004\n0.6528 0.9991 0.0008 -0.0011\n0.0010 0.0007 0.7562 0.0021\n-0.0002 0.0013 -0.0019 0.7570\n';
    mdSamples = { film: ['Retardation film, tilt scan (AxoScan-style CSV)', a], qwp: ['Quarter-wave plate, spectral scan (CSV)', b], raw: ['Three 4 × 4 matrices (half-wave plate, gain error, partial polarizer)', c] };
    return mdSamples;
  }
  function mdModel() {
    const m = pol.md;
    if (m.model === 'film') { const free = []; if (m.freeR0) free.push('R0_nm'); if (m.freeRth) free.push('Rth_nm'); if (m.freeSlow) free.push('slow_axis_deg'); return { type: 'film', mean_index: +m.n || 1.5, thickness_um: +m.d || 50, free }; }
    if (m.model === 'sequence') {
      const seq = m.seq.split(/[\s,→>]+/).filter(Boolean).map((t) => (/^(retarder|ret)$/i.test(t) ? { type: 'linear', retardance_deg: 'free', axis_deg: 'free' } : /^(rotator|rot)$/i.test(t) ? { type: 'rotator', rotation_deg: 'free' } : t));
      return { type: 'sequence', sequence: seq, dispersion: m.disp, wl_nm: +m.wl0 || 550 };
    }
    return null;
  }
  function mdReq() {
    const m = pol.md;
    if (!m.text) { const sm = mdSampleTexts()[m.sample] || mdSampleTexts().film; m.text = sm[1]; m.name = sm[0]; }
    const r = { cmd: 'mueller_data', text: m.text, circular_sign: m.csign, frame_rotation_deg: +m.frame || 0 };
    if (+m.wl > 0) r.wavelength_nm = +m.wl;
    const mod = mdModel();
    if (mod) { r.mode = 'fit'; r.model = mod; r.elements = m.elems; } else r.mode = 'parse';
    return r;
  }
  function computeMeas(force) {
    let req; try { req = mdReq(); } catch (e) { pol.md.err = e.message; drawPol(); return; }
    const key = JSON.stringify(req), m = pol.md;
    if (!force && m.key === key && (m.res || m.err)) return;
    m.key = key; m.res = null; m.err = null; m.sel = -1;
    const token = ++pol.token, t0 = performance.now();
    $('#polStatus').textContent = req.mode === 'fit' ? 'fitting…' : 'reading…'; drawPol();
    runAsync(req).then((r) => {
      if (token !== pol.token) return;
      if (!r || r.error) { m.err = r ? r.error : 'no result'; $('#polStatus').textContent = 'could not read the data'; }
      else { m.res = r; $('#polStatus').textContent = r.n_points + ' point' + (r.n_points === 1 ? '' : 's') + (r.mode === 'fit' ? ' · fitted in ' : ' · read in ') + Math.round(performance.now() - t0) + ' ms'; }
      drawPol();
    });
  }
  function mdLoadFile() {
    readBinaryFile('.csv,.txt,.dat,.tsv,.tab,.mmx,text/plain', (buf, name) => {
      const m = pol.md; m.text = decodeText(buf); m.name = name; m.sample = 'file'; m.key = ''; drawPol(); computeMeas(true);
    });
  }
  function mdPaste() {
    const ta = h('textarea', { class: 'in', rows: 12, placeholder: 'Paste the export here: a header row with M11 … M44 (and wavelength, tilt, … columns), 4 × 4 blocks of numbers, or lines of 16 numbers.', style: 'width:100%;font-family:var(--mono);font-size:12px' });
    showDialog('Paste measured Mueller data', [ta, h('div', { style: 'display:flex;gap:8px;justify-content:flex-end;margin-top:10px' }, h('button', { class: 'btn', type: 'button', onclick: () => { if (!ta.value.trim()) return; const m = pol.md; m.text = ta.value; m.name = 'pasted data'; m.sample = 'file'; m.key = ''; const dl = document.getElementById('md-paste-dlg'); if (dl) dl.remove(); drawPol(); computeMeas(true); } }, 'Use this data'))], 'md-paste-dlg');
    setTimeout(() => ta.focus(), 30);
  }
  function measForm() {
    const m = pol.md, re = () => computeMeas(false), smp = mdSampleTexts();
    const opts = Object.keys(smp).map((k) => [k, smp[k][0]]).concat(m.sample === 'file' ? [['file', 'Your data: ' + m.name]] : []);
    const items = [
      select('Data', m.sample, opts, (x) => { if (x === 'file') return; m.sample = x; m.text = smp[x][1]; m.name = smp[x][0]; m.key = ''; m.model = x === 'qwp' ? 'sequence' : x === 'raw' ? 'none' : 'film'; drawPol(); re(); }, 'md-sample'),
      h('label', { class: 'f' }, 'Your file', h('div', { style: 'display:flex;gap:6px' }, h('button', { class: 'btn', type: 'button', id: 'md-open', onclick: mdLoadFile }, 'Open…'), h('button', { class: 'btn', type: 'button', id: 'md-paste', onclick: mdPaste }, 'Paste…'))),
      select('Circular sign (S₃)', String(m.csign), [['1', 'As in the file'], ['-1', 'Flip (instrument uses the other handedness)']], (x) => { m.csign = +x; re(); }, 'md-csign'),
      field('Instrument x axis from ours (°)', m.frame, (x) => { m.frame = x || 0; re(); }, { id: 'md-frame' }),
      field('Wavelength if the file has none (nm)', m.wl, (x) => { m.wl = x === null ? '' : x; re(); }, { id: 'md-wl', placeholder: '550' }),
      select('Model to fit', m.model, [['none', 'None: check and decompose only'], ['film', 'Retardation film (R₀, R_th, slow axis)'], ['sequence', 'Retarders and rotators (free angles)']], (x) => { m.model = x; drawPol(); re(); }, 'md-model')];
    if (m.model === 'film') items.push(field('Mean index n̄', m.n, (x) => { m.n = x || 1.5; re(); }, { id: 'md-n' }), field('Thickness (µm)', m.d, (x) => { m.d = x || 50; re(); }, { id: 'md-d' }),
      h('label', { class: 'f', style: 'grid-column:1 / -1' }, 'Fit', h('div', { style: 'display:flex;gap:14px;flex-wrap:wrap;align-items:center;font-size:13px' }, ...[['freeR0', 'R₀'], ['freeRth', 'R_th'], ['freeSlow', 'slow axis']].map(([k, l]) => { const c = h('input', { type: 'checkbox', id: 'md-' + k, style: 'width:16px;height:16px;flex:none;margin:0' }); c.checked = !!m[k]; c.addEventListener('change', () => { m[k] = c.checked; re(); }); return h('label', { style: 'display:flex;gap:6px;align-items:center;white-space:nowrap' }, c, l); }))));
    if (m.model === 'sequence') items.push(field('Elements (light order)', m.seq, (x) => { m.seq = String(x || 'retarder'); re(); }, { id: 'md-seq', text: true, placeholder: 'retarder · QWP HWP · LCVR0 rotator' }),
      select('Retardance vs wavelength', m.disp, [['zero_order', 'Zero-order plate (δ ∝ 1/λ)'], ['none', 'Constant']], (x) => { m.disp = x; re(); }, 'md-disp'), field('λ₀ for retardances (nm)', m.wl0, (x) => { m.wl0 = x || 550; re(); }, { id: 'md-wl0' }));
    if (m.model !== 'none') items.push(select('Fit to', m.elems, [['all', 'All 15 normalized elements'], ['retarder', 'The retarder block (rows and columns 2–4)']], (x) => { m.elems = x; re(); }, 'md-elems'));
    items.push(h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', id: 'md-run', onclick: () => computeMeas(true) }, m.model === 'none' ? 'Read' : 'Fit')));
    $('#polForm').replaceChildren(...items);
  }
  const mdVal = (a, q) => {
    if (!a) return null;
    const v = q === 'ret' ? a.linear_retardance_nm : q === 'retd' ? a.linear_retardance_deg : q === 'axis' ? a.slow_axis_deg : q === 'dia' ? a.diattenuation : q === 'dep' ? a.depolarization_index : q === 'neg' ? a.negativity : null;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  function mdX(r) {
    const v = r.varying && r.varying[0];
    if (!v) return { name: 'Point', xs: r.points.map((p, i) => i + 1), v: null };
    const base = r.points[0].plane_deg % 180;
    const xs = r.points.map((p) => v === 'aoi_deg' ? (Math.abs((((p.plane_deg - base) % 360) + 360) % 360 - 180) < 1e-6 ? -p.aoi_deg : p.aoi_deg) : v === 'wavelength_nm' ? p.wavelength_nm : v === 'plane_deg' ? p.plane_deg : v === 'rotation_deg' ? p.rotation_deg : p[v]);
    return { name: MD_VAR[v] || v, xs, v };
  }
  function drawMeas() {
    const { g, w, h: hh } = fitCanvas($('#polMap')), m = pol.md, r = m.res;
    g.textAlign = 'left'; g.font = '14px ' + css('--body');
    if (!r) { g.fillStyle = m.err ? css('--bad') : css('--mute'); const lines = String(m.err || 'Reading…').match(/.{1,90}(\s|$)/g) || []; lines.forEach((l, i) => g.fillText(l.trim(), 16, 26 + 18 * i)); pol.mdgeom = null; return; }
    const X = mdX(r), fit = r.mode === 'fit', curve = fit && r.curve && X.v && r.curve.variable === X.v ? r.curve : null;
    let xmin = Math.min(...X.xs), xmax = Math.max(...X.xs); if (xmax - xmin < 1e-12) { xmin -= 1; xmax += 1; }
    const pad = (xmax - xmin) * 0.04; xmin -= pad; xmax += pad;
    const accent = css('--accent'), ink = css('--ink'), mute = css('--mute'), line = css('--line'), bad = css('--bad');
    const geom = { cells: [], X, xmin, xmax };
    const plot = (x0, y0, pw, ph, getM, getC, ylo, yhi, label, small) => {
      const sx = (v) => x0 + pw * (v - xmin) / (xmax - xmin), sy = (v) => y0 + ph - ph * (v - ylo) / (yhi - ylo);
      g.strokeStyle = line; g.lineWidth = 1; g.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
      if (ylo < 0 && yhi > 0) { g.setLineDash([2, 3]); g.beginPath(); g.moveTo(x0, sy(0)); g.lineTo(x0 + pw, sy(0)); g.stroke(); g.setLineDash([]); }
      if (getC) { g.strokeStyle = ink; g.lineWidth = small ? 1.3 : 1.8; g.beginPath(); let on = false; curve.x.forEach((xv, i) => { const yv = getC(i); if (yv === null) { on = false; return; } const px = sx(xv), py = sy(yv); if (on) g.lineTo(px, py); else g.moveTo(px, py); on = true; }); g.stroke(); }
      else if (fit) { g.fillStyle = ink; r.points.forEach((p, i) => { const yv = getM(i, true); if (yv !== null) { g.fillRect(sx(X.xs[i]) - 2, sy(yv) - 0.75, 4, 1.5); } }); }
      r.points.forEach((p, i) => { const yv = getM(i, false); if (yv === null) return; const ok = p.analysis && p.analysis.physical !== false; g.fillStyle = ok ? accent : bad; g.beginPath(); g.arc(sx(X.xs[i]), sy(yv), i === m.sel ? 4 : small ? 2 : 2.8, 0, 7); g.fill(); });
      g.fillStyle = css('--ink2'); g.font = (small ? '11px ' : '12px ') + css('--body'); g.textAlign = 'left'; g.fillText(label, x0 + 5, y0 + (small ? 12 : 15));
      geom.cells.push({ x0, y0, pw, ph, sx, sy });
    };
    if (m.show === 'mueller') {
      const L = 40, T = 8, B = 30, gap = 6, cw = (w - L - 10 - 3 * gap) / 4, ch = (hh - T - B - 3 * gap) / 4;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        const x0 = L + j * (cw + gap), y0 = T + i * (ch + gap);
        const getM = (k, model) => (model ? r.points[k].model.mueller[i][j] : r.points[k].mueller[i][j]);
        let lo = -1, hi = 1;
        if (i + j === 0) { lo = 0.9; hi = 1.1; }
        plot(x0, y0, cw, ch, getM, curve ? (k) => curve.mueller[k][i][j] : null, lo, hi, 'M' + (i + 1) + (j + 1), true);
        if (j === 0) { g.fillStyle = mute; g.font = '10px ' + css('--mono'); g.textAlign = 'right'; g.fillText('1', x0 - 4, y0 + 9); g.fillText('−1', x0 - 4, y0 + ch); }
      }
      g.fillStyle = mute; g.font = '11px ' + css('--mono'); g.textAlign = 'center';
      g.fillText(num(xmin + pad, 1), L + 6, hh - 14); g.fillText(num(xmax - pad, 1), w - 16, hh - 14);
      g.font = '12px ' + css('--body'); g.fillText(X.name + (fit ? ' · dots: measured · line: model' : ' · normalized by M11'), w / 2, hh - 8);
    } else {
      const q = m.show, L = 56, T = 12, B = 40, pw = w - L - 16, ph = hh - T - B;
      const vals = r.points.map((p) => mdVal(p.analysis, q)).concat(fit ? r.points.map((p) => mdVal(p.model.analysis, q)) : []).concat(curve ? curve.analysis.map((a) => mdVal(a, q)) : []).filter((v) => v !== null);
      let lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 1;
      if (q === 'dia' || q === 'dep' || q === 'neg') lo = Math.min(lo, 0);
      if (hi - lo < 1e-9) { lo -= 0.5; hi += 0.5; }
      const pp = (hi - lo) * 0.08; lo -= pp; hi += pp;
      plot(L, T, pw, ph, (k, model) => mdVal(model ? r.points[k].model.analysis : r.points[k].analysis, q), curve ? (k) => mdVal(curve.analysis[k], q) : null, lo, hi, MD_SHOW.find((x) => x[0] === q)[1], false);
      g.fillStyle = mute; g.font = '11px ' + css('--mono'); g.textAlign = 'right';
      for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4; g.fillText(num(v, Math.abs(hi - lo) < 0.1 ? 4 : 2), L - 5, T + ph - ph * k / 4 + 4); }
      g.textAlign = 'center';
      for (let k = 0; k <= 4; k++) { const v = xmin + pad + (xmax - xmin - 2 * pad) * k / 4; g.fillText(num(v, 1), L + pw * (v - xmin) / (xmax - xmin), T + ph + 15); }
      g.font = '12px ' + css('--body'); g.fillText(X.name + (fit ? ' · dots: measured · line: model' : ''), L + pw / 2, hh - 6);
      if (q === 'neg') { const tol = r.points[0] && r.physical_tol !== undefined ? r.physical_tol : 0.005; const sy = geom.cells[0].sy; g.strokeStyle = bad; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(L, sy(tol)); g.lineTo(L + pw, sy(tol)); g.stroke(); g.setLineDash([]); }
    }
    pol.mdgeom = geom;
  }
  function measPick(e) {
    const gm = pol.mdgeom, r = pol.md.res; if (!gm || !r) return;
    const rc = $('#polMap').getBoundingClientRect(), x = e.clientX - rc.left, y = e.clientY - rc.top;
    const cell = gm.cells.find((c) => x >= c.x0 && x <= c.x0 + c.pw && y >= c.y0 && y <= c.y0 + c.ph); if (!cell) return;
    let best = -1, bd = 1e9; gm.X.xs.forEach((xv, i) => { const d = Math.abs(cell.sx(xv) - x); if (d < bd) { bd = d; best = i; } });
    if (best >= 0 && bd < 24) { pol.md.sel = best; drawMeas(); measTable(); }
  }
  function measTiles() {
    const r = pol.md.res, out = [];
    if (!r) { $('#polTiles').replaceChildren(); return; }
    const nphys = r.mode === 'fit' ? r.points.filter((p) => p.analysis.physical).length : r.physical;
    out.push(tile('Points', String(r.n_points), (r.varying.length ? 'varying ' + r.varying.map((v) => (MD_VAR[v] || v).replace(/ \(.*\)/, '').toLowerCase()).join(', ') : 'single setting')));
    out.push(tile('Physical', nphys + ' / ' + r.n_points, 'coherency eigenvalues ≥ −' + num(r.physical_tol || 0.005, 3)));
    if (r.mode === 'fit') {
      out.push(tile('Fit residual', num(r.rms_residual, 5), 'RMS of ' + r.n_residuals + ' normalized elements'));
      for (const p of r.parameters.filter((q) => q.fitted).slice(0, 3)) out.push(tile(p.name.replace('_nm', '').replace('_deg', '').replace('_um', '').replace('slow_axis', 'Slow axis').replace('R0', 'R₀').replace('Rth', 'R_th').replace('retardance', 'Retardance').replace('axis', 'Axis').replace('rotation', 'Rotation'), num(p.value, 3) + (p.unit === 'deg' ? '°' : ' ' + p.unit), p.sigma !== null ? '± ' + num(p.sigma, 3) + (p.unit === 'deg' ? '°' : ' ' + p.unit) + ' (1σ)' : 'fixed'));
    } else out.push(tile('Worst negativity', num(r.worst_negativity, 4), 'most negative coherency eigenvalue'));
    $('#polTiles').replaceChildren(...out);
  }
  function measTable() {
    const el = $('#polTable'), m = pol.md, r = m.res; $('#polLegend').replaceChildren();
    if (!r) { $('#polSubT').textContent = 'Data'; el.replaceChildren(h('p', { class: 'hint' }, m.err ? 'The data could not be read: ' + m.err : 'Reading…')); return; }
    $('#polSubT').textContent = r.mode === 'fit' ? 'Fit and points' : 'Points';
    const f = (x, k) => (x === null || x === undefined || !Number.isFinite(x) ? '—' : num(x, k));
    const parts = [];
    if (r.mode === 'fit') {
      parts.push(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Parameter', 'Value', '± 1σ', ''].map((c) => h('th', null, c)))),
        h('tbody', null, r.parameters.map((p) => h('tr', null, h('td', { style: 'text-align:left' }, p.name), h('td', null, f(p.value, 4) + (p.unit ? ' ' + p.unit : '')), h('td', null, p.sigma === null ? '—' : f(p.sigma, 4)), h('td', null, p.fitted ? 'fitted' : 'fixed')))))));
      if (r.derived && r.derived.nx !== undefined) parts.push(h('p', { class: 'hint', style: 'margin-top:6px' }, 'Principal indices nₓ ' + f(r.derived.nx, 6) + ', n_y ' + f(r.derived.ny, 6) + ', n_z ' + f(r.derived.nz, 6) + (r.derived.nz_factor !== null ? '; N_z = (nₓ − n_z)/(nₓ − n_y) = ' + f(r.derived.nz_factor, 3) : '') + '. Film model: extended Jones matrix, the faces’ Fresnel losses included, no multiple reflections.'));
    }
    const sel = m.sel >= 0 ? r.points[m.sel] : null;
    if (sel) {
      const mat = (M, label) => h('div', null, h('div', { class: 'hint', style: 'margin:6px 0 2px' }, label), h('table', { class: 'mat' }, h('tbody', null, M.map((row) => h('tr', null, row.map((x) => h('td', { style: 'font-family:var(--mono);padding:1px 6px;text-align:right' }, f(x, 4))))))));
      parts.push(h('div', { style: 'display:flex;gap:18px;flex-wrap:wrap;margin-top:8px' }, mat(sel.mueller, 'Point ' + (m.sel + 1) + ', measured (normalized)'), sel.model ? mat(sel.model.mueller, 'Model') : null, sel.analysis.filtered ? mat(sel.analysis.filtered, 'Nearest physical matrix') : null));
    }
    const X = mdX(r), cols = [X.name, 'Ret. (nm)', 'Ret. (°)', 'Slow axis', 'Diatt.', 'Depol. idx', 'Physical'].concat(r.mode === 'fit' ? ['Residual'] : []);
    const body = r.points.slice(0, 400).map((p, i) => {
      const cells = [f(X.xs[i], X.v ? 2 : 0), f(p.analysis.linear_retardance_nm, 2), f(p.analysis.linear_retardance_deg, 2), f(p.analysis.slow_axis_deg, 2) + '°', f(p.analysis.diattenuation, 4), f(p.analysis.depolarization_index, 4)];
      const tr = h('tr', { style: 'cursor:pointer' + (i === m.sel ? ';background:var(--sunk);font-weight:600' : ''), onclick: () => { m.sel = i; drawMeas(); measTable(); } }, cells.map((c) => h('td', null, c)),
        h('td', { style: p.analysis.physical ? '' : 'color:var(--bad)' }, p.analysis.physical ? 'yes' : 'no (' + f(p.analysis.negativity, 4) + ')'), r.mode === 'fit' ? h('td', null, f(p.residual_rms, 5)) : null);
      return tr;
    });
    parts.push(h('div', { class: 'rtable', style: 'margin-top:10px' }, h('table', null, h('thead', null, h('tr', null, cols.map((c) => h('th', null, c)))), h('tbody', null, body))));
    const imp = r.import || {};
    const colTxt = (imp.columns || []).filter((c) => !/^M\d\d$/.test(c.as)).map((c) => '“' + c.column + '” → ' + c.as).join('; ');
    parts.push(h('p', { class: 'hint', style: 'margin-top:8px' }, 'Read from ' + (m.name || 'the data') + ': ' + (imp.layout === 'columns' ? 'columns by name' : imp.layout === 'matrices' ? '4 × 4 blocks' : 'points') + (colTxt ? '; ' + colTxt : '') + (imp.metadata && imp.metadata.length ? '; metadata ' + imp.metadata.slice(0, 4).map((kv) => kv[0] + ' = ' + kv[1]).join(', ') : '') + '. Retardance, axes, and diattenuation from the Lu–Chipman decomposition (fast axis + 90° = slow axis); “physical” from Cloude’s coherency eigenvalues. Click a point or a row to see its matrices.'),
      ...(imp.warnings || []).map((w) => h('p', { class: 'hint', style: 'color:var(--warn, var(--bad))' }, w)));
    el.replaceChildren(...parts);
  }

  // ───── birefringence: ray doubling ─────
  Object.assign(pol, { bf: null, bfKey: '', bx: 1 });
  function drawBire() {
    const { g, w, h: hh } = fitCanvas($('#polMap')), d = pol.bf;
    g.font = '14px ' + css('--body'); g.fillStyle = css('--mute'); g.textAlign = 'left';
    if (!d) { g.fillText(pol.err || 'Computing…', 16, 28); return; }
    const br = d.branches, b0 = br.find((b) => b.status === 'ok') || br[0], p0 = b0.points, a0 = p0[0], a1e = p0[p0.length - 1];
    const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], nrm = (a) => { const n = Math.hypot(...a) || 1; return a.map((x) => x / n); };
    const ax1 = nrm(sub3(a1e, a0));
    let ax2 = null, best = 1e-9;
    for (const b of br) { const e = b.points[b.points.length - 1], dv = sub3(e, a1e), lat = sub3(dv, ax1.map((x) => x * dot3(dv, ax1))), n = Math.hypot(...lat); if (n > best) { best = n; ax2 = lat.map((x) => x / n); } }
    // vertical = global y (as the Lens side view) unless the branches separate mainly along x
    const yl = sub3([0, 1, 0], ax1.map((x) => x * ax1[1])), xl = sub3([1, 0, 0], ax1.map((x) => x * ax1[0]));
    const useX = ax2 && Math.abs(dot3(ax2, nrm(xl))) > Math.abs(dot3(ax2, Math.hypot(...yl) > 1e-6 ? nrm(yl) : [0, 0, 0]));
    ax2 = !useX && Math.hypot(...yl) > 1e-6 ? nrm(yl) : nrm(xl);
    const U = (p) => dot3(sub3(p, a0), ax1), V = (p) => dot3(sub3(p, a0), ax2) * pol.bx;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const b of br) for (const p of b.points) { const u = U(p), v = V(p); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const padL = 24, padR = 120, padT = 30, padB = 46, uw = Math.max(u1 - u0, 1e-9), vw = Math.max(v1 - v0, 1e-9);
    const sx = (w - padL - padR) / uw, sy = Math.min((hh - padT - padB) / vw, sx * 1.0 * Math.max(1, pol.bx));
    const vm = (v0 + v1) / 2, X = (u) => padL + (u - u0) * sx, Y = (v) => (hh - padB + padT) / 2 - (v - vm) * Math.min(sy, sx * pol.bx) / (pol.bx > 1 ? 1 : 1);
    // surfaces as faint verticals at the first branch's hits
    g.strokeStyle = css('--line'); g.lineWidth = 1; g.font = '11px ' + css('--mono'); g.fillStyle = css('--mute'); g.textAlign = 'center';
    p0.slice(1).forEach((p, k) => { const x = X(U(p)); g.beginPath(); g.moveTo(x, padT - 6); g.lineTo(x, hh - padB + 6); g.stroke(); g.fillText(String(k), x, hh - padB + 20); });
    const col = (i) => (i < 6 ? css(SER[i]) : css('--mute'));
    const placed = [];
    br.forEach((b, i) => {
      g.strokeStyle = col(i); g.lineWidth = i === 0 ? 2.5 : 2; g.setLineDash(b.status === 'ok' ? [] : [4, 4]);
      g.beginPath(); b.points.forEach((p, k) => { const x = X(U(p)), y = Y(V(p)); if (k) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.setLineDash([]);
      const e = b.points[b.points.length - 1];
      g.fillStyle = css('--ink'); g.font = '12px ' + css('--body'); g.textAlign = 'left';
      let lx = X(U(e)) + 8, ly = Y(V(e)) + 4;
      while (placed.some((q) => Math.abs(q[0] - lx) < 80 && Math.abs(q[1] - ly) < 13)) ly += 14;
      placed.push([lx, ly]);
      g.fillText(b.modes.join('·') + (b.status === 'ok' ? '' : ' (' + b.status + ')'), lx, ly);
    });
    g.fillStyle = css('--ink'); g.font = '12px ' + css('--body'); g.textAlign = 'left';
    const c = d.coherent;
    g.fillText('Side view (' + (useX ? 'x' : 'y') + ' up)' + (pol.bx > 1 ? ' · lateral scale ×' + pol.bx : '') + ' · surface numbers below · ' + (c.possible ? 'branches leave parallel' + (c.separation_mm > 1e-9 ? ', ' + num(c.separation_mm, 4) + ' mm apart' : ', coincident') : (c.reason || '')), 12, hh - 10);
  }
  function drawDepol() {
    const { g, w, h: hh } = fitCanvas($('#polMap')), d = pol.dp;
    g.font = '14px ' + css('--body'); g.fillStyle = css('--mute'); g.textAlign = 'left';
    if (!d) { g.fillText(pol.err || 'Computing…', 16, 28); return; }
    if (!d.depolarizers.length) { g.fillText('This ray meets no depolarizing surface. Add one under Lens → surface → Depolarization.', 16, 28); return; }
    // left: eigenvalues of H at each depolarizer (normalized by tr H / 2 = m₀₀)
    const nd = d.depolarizers.length, lw = Math.min(w * 0.55, 140 * nd + 60), top = 44, bot = hh - 52, bh = bot - top;
    g.fillStyle = css('--ink'); g.font = '600 12.5px ' + css('--body'); g.fillText('Eigenvalues of H / tr H (component weights, sum 1)', 14, 22);
    g.strokeStyle = css('--line'); g.lineWidth = 1; g.beginPath(); g.moveTo(30, bot); g.lineTo(lw, bot); g.stroke();
    g.font = '11px ' + css('--mono'); g.fillStyle = css('--mute');
    for (const t of [0, 0.5, 1]) { const y = bot - t * bh; g.fillText(num(t, 1), 6, y + 4); g.globalAlpha = 0.4; g.beginPath(); g.moveTo(30, y); g.lineTo(lw, y); g.stroke(); g.globalAlpha = 1; }
    const gw = (lw - 40) / nd;
    d.depolarizers.forEach((dp, k) => {
      const m00 = Math.max(dp.mueller[0][0], 1e-300), x0 = 40 + k * gw, bw = Math.min(22, (gw - 20) / 4);
      dp.eigenvalues.forEach((l, i) => {
        const v = l / (2 * m00), x = x0 + i * (bw + 4), y = bot - Math.max(0, Math.min(1, v)) * bh;
        g.fillStyle = v < 0 ? css('--bad') : css(SER[i]); g.beginPath(); g.roundRect ? g.roundRect(x, Math.min(y, bot - 1), bw, Math.max(bot - y, 1), [3, 3, 0, 0]) : g.fillRect(x, y, bw, bot - y); g.fill();
        g.fillStyle = css('--ink2'); g.font = '10.5px ' + css('--mono'); g.textAlign = 'center'; g.fillText(num(v, 2), x + bw / 2, Math.min(y, bot) - 4);
      });
      g.textAlign = 'left'; g.fillStyle = css('--ink'); g.font = '12px ' + css('--body');
      g.fillText('Surface ' + (dp.surface + 1) + (dp.filtered ? ' (filtered)' : ''), x0, bot + 18);
      g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.fillText(dp.rank + ' component' + (dp.rank === 1 ? '' : 's') + ' · ' + dp.combine + ' · ' + dp.frame, x0, bot + 34);
    });
    // right: input and output polarization
    const rx = lw + (w - lw) / 2, r = Math.min((w - lw) / 4.6, (hh - 90) / 2), sIn = d.stokes_in, sOut = d.stokes_out;
    const ell = (s, x, label) => {
      const p = Math.sqrt(s[1] * s[1] + s[2] * s[2] + s[3] * s[3]), dop = s[0] > 0 ? p / s[0] : 0;
      const psi = Math.hypot(s[1], s[2]) > 1e-9 * s[0] ? 0.5 * Math.atan2(s[2], s[1]) * 180 / Math.PI : 0, chi = p > 1e-9 * s[0] ? 0.5 * Math.asin(Math.max(-1, Math.min(1, s[3] / p))) * 180 / Math.PI : 0;
      drawEllipse(g, x, hh / 2, r, psi, chi, dop, css('--pick'), s[3]);
      g.fillStyle = css('--ink'); g.font = '12px ' + css('--body'); g.textAlign = 'center'; g.fillText(label, x, hh / 2 - r - 12);
      g.fillStyle = css('--mute'); g.font = '11px ' + css('--mono'); g.fillText('DOP ' + num(dop, 3), x, hh / 2 + r + 18);
    };
    ell(sIn, rx - r * 1.25, 'Input'); ell(sOut, rx + r * 1.25, 'Output');
    g.textAlign = 'left'; g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.fillText('Ellipse size ∝ degree of polarization', lw + 10, hh - 12);
  }
  function depolTiles() {
    const d = pol.dp; if (!d) { $('#polTiles').replaceChildren(); return; }
    const di = d.decomposition ? d.decomposition.depolarization_index : null;
    $('#polTiles').replaceChildren(tile('Degree of polarization', num(d.dop_out, 4), 'input ' + num(d.dop_in, 3)), tile('Depolarization index', num(di, 4), '1 = none, 0 = ideal depolarizer'),
      tile('Component paths', String(d.n_components), d.depolarizers.length + ' depolarizing surface' + (d.depolarizers.length === 1 ? '' : 's')), tile('vs Mueller calculus', d.max_difference.toExponential(1).replace('-', '−'), 'max |ΔM| / max |M|'));
  }
  function depolTable() {
    const el = $('#polTable'), d = pol.dp;
    $('#polLegend').replaceChildren();
    $('#polSubT').textContent = 'Spectral decomposition and recombination';
    if (!d) { el.replaceChildren(h('p', { class: 'hint' }, pol.err || 'Computing…')); return; }
    const parts = [];
    d.depolarizers.forEach((dp) => {
      parts.push(h('p', { class: 'hint', style: 'margin:6px 0' }, 'Surface ' + (dp.surface + 1) + ' (' + dp.name + '): ' + (dp.physical ? 'physical' : 'not physical, negative eigenvalues clipped') + '; eigenvalues ' + dp.eigenvalues.map((x) => num(x, 4)).join(', ') + '; Σ M(Jᵢ) − M = ' + dp.reconstruction_error.toExponential(1) + '.'));
      parts.push(mxTable('Depolarizer M_d (' + (dp.frame === 'global' ? 'global x′, y′' : 'local s, p') + ', ' + dp.combine + ')', dp.mueller, false));
      dp.components.forEach((j, i) => parts.push(mxTable('Component J' + (i + 1) + ' = √λ' + (i + 1) + ' unvec(c' + (i + 1) + ')', j, true)));
    });
    try {
      const cq = traceReq('coherence', { field: pol.field }); cq.pupil = [pol.ppx, pol.ppy]; cq.pupil_b = [pol.pbx, pol.pby]; if (!cq.polarization) cq.polarization = { stokes: [1, 0, 0, 0] };
      const co = call(cq);
      parts.push(h('p', { class: 'hint', style: 'margin:8px 0 4px;color:var(--ink)' }, 'Two-ray coherence with the ray at pupil (' + num(pol.pbx, 2) + ', ' + num(pol.pby, 2) + '): fringe visibility V = ' + num(co.visibility, 4) + ' (' + co.n_modes + ' modes; ' + co.sites.map((x) => 'surface ' + (x.surface + 1) + ': ' + num(x.distance_mm, 3) + ' mm apart, ρ = ' + num(x.rho, 4) + (x.correlated ? '' : ' (shared modes)')).join('; ') + '). Fringe I(φ)/Ī from ' + num(Math.min(...co.intensity) / ((co.intensity_a + co.intensity_b) || 1), 3) + ' to ' + num(Math.max(...co.intensity) / ((co.intensity_a + co.intensity_b) || 1), 3) + '.'));
    } catch (e) { parts.push(h('p', { class: 'hint' }, 'Two-ray coherence: ' + e.message)); }
    parts.push(mxTable('Σ over component paths: M_tot', d.mueller_total, false), mxTable('Mueller calculus along the path', d.mueller_calculus, false), mxTable('Output coherency Φ_out (global x, y, z)', d.phi_out, true));
    parts.push(h('p', { class: 'hint', style: 'margin-top:6px' }, 'Stokes in ' + d.stokes_in.map((x) => num(x, 4)).join(', ') + ' → out ' + d.stokes_out.map((x) => num(x, 4)).join(', ') + ' (from Φ: ' + d.stokes_from_phi.map((x) => num(x, 4)).join(', ') + '). |Φk̂′|/tr Φ = ' + d.transversality.toExponential(1) + ', Z check ' + d.z_error.toExponential(1) + '. Across rays (Mueller PSF), the same components are assumed at every pupil sample: right for a spatially uniform element that fluctuates in time, wavelength, or angle; not for rough-surface or volume scatter, whose fields are uncorrelated from ray to ray.'));
    el.replaceChildren(...parts);
  }
  function bireTiles() {
    const d = pol.bf; if (!d) { $('#polTiles').replaceChildren(); return; }
    const c = d.coherent, dc = c.decomposition || {};
    if (!c.possible) { $('#polTiles').replaceChildren(tile('Branches', String(d.branches.length), d.crystals.length + ' crystal space' + (d.crystals.length > 1 ? 's' : '')), tile('Recombination', '—', c.reason || '')); return; }
    const rotTxt = dc.rotation_deg !== null && dc.rotation_deg !== undefined && Math.abs(dc.rotation_deg) > 1e-4 ? ' · rotation ' + num(dc.rotation_deg, 3) + '°' : '';
    $('#polTiles').replaceChildren(tile('Retardance', num(dc.retardance_deg, 4), dc.linear_retardance_deg === null || dc.linear_retardance_deg === undefined ? '° (polarizer: undefined)' : '° · linear ' + num(dc.linear_retardance_deg, 3) + '° at ' + num(dc.linear_axis_deg, 1) + '°' + rotTxt), tile('Diattenuation', num(dc.diattenuation, 5), 'recombined'),
      tile('Separation', num(c.separation_mm, 5), 'mm between exit points'), tile('Transmission', num(c.transmission, 4), 'unpolarized, recombined'));
  }
  function bireTable() {
    const el = $('#polTable'), d = pol.bf;
    $('#polLegend').replaceChildren();
    $('#polSubT').textContent = 'Branches and recombined Jones matrix';
    if (!d) { el.replaceChildren(h('p', { class: 'hint' }, pol.err || 'Computing…')); return; }
    const c = d.coherent, f = (x, k) => (x === undefined || x === null ? '—' : num(x, k));
    const rows = d.branches.map((b, i) => {
      const e = b.end, e0 = d.branches[0].end;
      const off = e && e0 ? Math.hypot(e[0] - e0[0], e[1] - e0[1], e[2] - e0[2]) : null;
      return h('tr', null, h('td', null, String(i + 1)), h('td', null, b.modes.join(' · ')), h('td', null, b.status), h('td', null, f(b.transmission, 4)), h('td', null, c.opl_difference_waves ? f(c.opl_difference_waves[i], 4) : '—'), h('td', null, f(off, 5)));
    });
    el.replaceChildren(...[h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['#', 'Modes', 'Status', 'T', 'ΔOPL (waves)', 'Exit offset (mm)'].map((x) => h('th', null, x)))), h('tbody', null, rows))),
      c.possible ? mxTable('Recombined Jones matrix (x′, y′ in → out, √power)', c.jones, true) : h('p', { class: 'hint' }, 'No recombination: ' + (c.reason || '')),
      c.possible && c.decomposition ? h('p', { class: 'hint', style: 'margin-top:6px' }, 'Lu–Chipman: retardance ' + num(c.decomposition.retardance_deg, 4) + '° (linear ' + num(c.decomposition.linear_retardance_deg, 4) + '° at ' + num(c.decomposition.linear_axis_deg, 2) + '°, rotation ' + num(c.decomposition.rotation_deg, 3) + '°), diattenuation ' + num(c.decomposition.diattenuation, 5) + '.') : null,
      h('p', { class: 'hint', style: 'margin-top:6px' }, 'Each branch follows one mode per crystal space and, where it reflects inside a crystal, one reflected mode. Branches that reach the detector with power and leave parallel are added coherently with their optical paths to a common plane (the waveplate limit); compare the exit offset with your beam size before trusting the sum. A sequential branch that is totally internally reflected ends at the next surface it cannot reach.')].filter(Boolean));
  }

  // ───── decomposition views ─────
  const DQ = { diattenuation: ['Diattenuation', '', 'diattenuation', 'd_orient_deg'], retardance_deg: ['Retardance', '°', 'retardance_deg', 'fast_orient_deg'],
    linear_retardance_deg: ['Linear retardance', '°', 'linear_retardance_deg', 'linear_axis_deg'], rotation_deg: ['Rotation (circular retardance ÷ 2)', '°', 'rotation_deg', null], m00: ['Transmission m₀₀', '', 'm00', null], depolarization_index: ['Depolarization index (1 = none)', '', 'depolarization_index', null], depolarization_power: ['Depolarization power Δ', '', 'depolarization_power', null] };
  const DQ_DEPOL = { depolarization_index: 1, depolarization_power: 1 };
  function drawDecomp() {
    const { g, w, h: hh } = fitCanvas($('#polMap')), d = pol.dec;
    g.font = '14px ' + css('--body'); g.fillStyle = css('--mute');
    if (!d) { g.fillText(pol.err || 'Computing…', 16, 28); pol.dgeom = null; return; }
    if (DQ_DEPOL[pol.dq] && !(d.n_components > 0)) pol.dq = 'diattenuation';
    const [label, unit, key, axisKey] = DQ[pol.dq], n = d.n, signed = pol.dq === 'rotation_deg';
    const vals = d.points.filter((p) => p && p.mueller && p[key] != null).map((p) => p[key]);
    const mx = Math.max(1e-300, ...vals.map(Math.abs)), lo = signed ? -mx : 0, hi = mx;
    const barW = 64, size = Math.min(w - barW - 36, hh - 44), cell = size / n, ox = (w - barW - size) / 2, oy = (hh - size) / 2;
    const X = (i) => ox + i * cell, Y = (j) => oy + (n - 1 - j) * cell;
    const neg = hexRgb(css('--div-neg')), mid = hexRgb(css('--div-mid')), posC = hexRgb(css('--div-pos'));
    const col = (v) => { if (!signed) return ramp(hi > lo ? (v - lo) / (hi - lo) : 0.5); const t = v / mx, a = t < 0 ? neg : posC, f = Math.min(1, Math.abs(t)); return 'rgb(' + [0, 1, 2].map((i) => Math.round(mid[i] + (a[i] - mid[i]) * f)).join(',') + ')'; };
    for (const p of d.points) {
      if (!p || !p.mueller) continue;
      const v = p[key];
      if (v == null) { g.fillStyle = css('--sunk'); g.fillRect(X(p.i) + 1, Y(p.j) + 1, cell - 2, cell - 2); continue; }
      g.fillStyle = col(v); g.fillRect(X(p.i), Y(p.j), cell + 0.5, cell + 0.5);
    }
    if (axisKey) {
      const step = Math.max(1, Math.round(n / 15));
      g.strokeStyle = css('--ink'); g.lineWidth = 1.5; g.lineCap = 'round';
      for (const p of d.points) {
        if (!p || !p.mueller || p.i % step || p.j % step || p[axisKey] === null || p[key] === null) continue;
        const L = 0.5 * cell * step * 0.9 * Math.sqrt(Math.abs(p[key]) / mx), a = p[axisKey] * Math.PI / 180, cx = X(p.i) + cell / 2, cy = Y(p.j) + cell / 2;
        if (L < 0.6) continue;
        g.beginPath(); g.moveTo(cx - L * Math.cos(a), cy + L * Math.sin(a)); g.lineTo(cx + L * Math.cos(a), cy - L * Math.sin(a)); g.stroke();
      }
    }
    const bx = w - barW - 4, by = oy + 8, bh = size - 16;
    for (let i = 0; i < bh; i++) { g.fillStyle = col(hi - (hi - lo) * i / bh); g.fillRect(bx, by + i, 12, 1.2); }
    g.font = '11px ' + css('--mono'); g.fillStyle = css('--ink2'); g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(num(hi, 4) + unit, bx + 16, by + 4); g.fillText(num(lo, 4) + unit, bx + 16, by + bh - 4); if (signed) g.fillText('0', bx + 16, by + bh / 2);
    g.textBaseline = 'alphabetic'; g.font = '12px ' + css('--body'); g.fillStyle = css('--ink');
    g.fillText(pol.dtip || (axisKey ? 'Lines: ' + (pol.dq === 'diattenuation' ? 'transmission' : 'fast') + ' axis, length ∝ √magnitude' : label) + ' · tap a sample for its full decomposition', 12, hh - 10);
    pol.dgeom = { X, Y, cell, n };
  }
  function decPick(e) {
    const gm = pol.dgeom, d = pol.dec; if (!gm || !d) return;
    const r = e.target.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const i = Math.floor((x - gm.X(0)) / gm.cell), j = gm.n - 1 - Math.floor((y - gm.Y(gm.n - 1)) / gm.cell);
    if (i < 0 || j < 0 || i >= gm.n || j >= gm.n) return;
    const p = d.points[j * gm.n + i];
    if (!p) return;
    const [label, unit, key] = DQ[pol.dq];
    const tip = 'Pupil (' + num(p.px, 2) + ', ' + num(p.py, 2) + '): ' + (p.mueller ? label.toLowerCase() + ' ' + (p[key] === null ? 'not defined' : num(p[key], 5) + unit) : 'no ray');
    pol.dsel = j * gm.n + i;
    if (tip !== pol.dtip) { pol.dtip = tip; drawDecomp(); }
    decTable();
  }
  function decTiles() {
    if (pol.view === 'dpsf') {
      const d = pol.psf; if (!d || !d.lu_chipman) { $('#polTiles').replaceChildren(); return; }
      const lc = d.lu_chipman, w = d.psf_size, k = (w - 1) / 2, c0 = k * w + k, it = lc.integrated || {};
      $('#polTiles').replaceChildren(tile('Integrated Δ', num(it.depolarization_power, 5), 'depolarization power, whole window'), tile('Integrated D', num(it.diattenuation, 5), 'diattenuation, whole window'),
        tile('Integrated R', num(it.retardance_deg, 3), '° retardance, whole window'), tile('D at image point', num(lc.diattenuation[c0], 5), 'retardance ' + num(lc.retardance_deg[c0], 3) + '°'));
      return;
    }
    const d = pol.dec; if (!d) { $('#polTiles').replaceChildren(); return; }
    const pts = d.points.filter((p) => p && p.mueller), st = (k) => { const v = pts.map((p) => p[k]).filter((x) => x !== null); return { mean: v.reduce((a, b) => a + b, 0) / Math.max(v.length, 1), max: Math.max(0, ...v.map(Math.abs)) }; };
    const D = st('diattenuation'), R = st('retardance_deg'), Ro = st('rotation_deg');
    $('#polTiles').replaceChildren(tile('Diattenuation', num(D.mean, 4), 'mean, max ' + num(D.max, 4)), tile('Retardance', num(R.mean, 3), '° mean, max ' + num(R.max, 3) + '°'),
      tile('Rotation', num(Ro.max, 3), '° largest |ψ|'), d.n_components > 0 ? (() => { const Di = st('depolarization_index'); return tile('Depolarization index', num(Di.mean, 4), 'mean (1 = none); ' + d.n_components + ' components per ray'); })()
        : tile('Reflections', String(d.reflections), d.flip_removed ? 'odd: handedness flip removed' : d.reflections % 2 ? 'odd: flip kept (raw basis)' : 'even: no flip'));
  }
  function decTable() {
    const el = $('#polTable');
    $('#polLegend').replaceChildren();
    let m = null, where = '';
    if (pol.view === 'dpsf') {
      const d = pol.psf; if (!d) { el.replaceChildren(h('p', { class: 'hint' }, pol.err || 'Computing…')); return; }
      const w = d.psf_size, k = (w - 1) / 2, i = pol.dsel !== null && pol.dsel < w * w ? pol.dsel : null, fl = d.lu_chipman && d.lu_chipman.flip_removed ? -1 : 1;
      if (i === null) { m = d.lu_chipman.sum; where = 'the whole PSF window (integrated)'; }
      else { m = [0, 1, 2, 3].map((a) => [0, 1, 2, 3].map((b) => (a >= 2 ? fl : 1) * d.mpsf[a * 4 + b][i])); where = 'image point (' + num((i % w - k) * d.dx * 1000, 2) + ', ' + num((Math.floor(i / w) - k) * d.dy * 1000, 2) + ') µm'; }
    } else {
      const d = pol.dec; if (!d) { el.replaceChildren(h('p', { class: 'hint' }, pol.err || 'Computing…')); return; }
      const c0 = ((d.n - 1) / 2) * d.n + (d.n - 1) / 2, p = d.points[pol.dsel !== null && pol.dsel < d.points.length && d.points[pol.dsel] && d.points[pol.dsel].mueller ? pol.dsel : c0];
      if (!p || !p.mueller) { el.replaceChildren(h('p', { class: 'hint' }, 'No ray at this sample')); return; }
      m = p.mueller; where = 'pupil (' + num(p.px, 2) + ', ' + num(p.py, 2) + ')';
    }
    $('#polSubT').textContent = 'Lu–Chipman decomposition at ' + where;
    let r;
    try { r = call({ cmd: 'mueller_decompose', mueller: m }); } catch (e) { el.replaceChildren(h('p', { class: 'hint' }, e.message)); return; }
    const row = (k, v) => h('tr', null, h('td', { style: 'text-align:left' }, k), h('td', null, v));
    const z = (x) => (Math.abs(x) < 5e-7 ? 0 : x), ang = (o, e, mag) => (o === null || !(mag > 1e-9) ? '—' : num(z(o), 2) + '°') + (e === null || !(mag > 1e-9) || Math.abs(e) < 5e-7 ? '' : ', ellipticity ' + num(e, 2) + '°');
    const mat = (title, M) => h('div', { style: 'margin-top:8px' }, h('div', { class: 'hint' }, title), M ? h('div', { class: 'rtable' }, h('table', null, h('tbody', null, M.map((rr) => h('tr', null, rr.map((x) => h('td', null, real(x)))))))) : h('div', { class: 'hint' }, 'not defined: the matrix is a pure polarizer'));
    el.replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('tbody', null,
      row('Transmission m₀₀', num(r.m00, 6)), row('Diattenuation D', num(r.diattenuation, 6)), row('  axis (max transmission)', ang(r.d_orient_deg, r.d_ellip_deg, r.diattenuation)),
      row('Polarizance P', num(r.polarizance, 6)), row('Retardance', r.retardance_deg === null ? 'not defined (a pure polarizer)' : num(r.retardance_deg, 4) + '°'), row('  fast axis', ang(r.fast_orient_deg, r.fast_ellip_deg, (r.retardance_deg || 0) / 1e3)),
      row('Linear retardance', r.linear_retardance_deg === null ? '—' : num(r.linear_retardance_deg, 4) + '°'), row('  fast axis', r.linear_axis_deg === null || !(r.linear_retardance_deg > 1e-6) ? '—' : num(z(r.linear_axis_deg), 2) + '°'),
      row('Rotation ψ', r.rotation_deg === null ? '—' : num(z(r.rotation_deg), 4) + '°'), row('Depolarization power Δ', num(r.depolarization_power, 6)), row('Depolarization index', num(r.depolarization_index, 6))))),
      mat('Mueller matrix M (unnormalized)', m), mat('Diattenuator M_D', r.m_d), mat('Retarder M_R', r.m_r), mat('Depolarizer M_Δ', r.m_delta));
  }
  function drawPol() {
    if (active !== 'pol') return;
    const polar = state.pol.kind !== 'unpol', v = pol.view;
    if (!polar && NEEDS_STATE[pol.metric]) pol.metric = 'diattenuation';
    $('#polView').replaceChildren(select('', v, VIEWS, (x) => { pol.view = x; pol.tip = ''; pol.mtip = ''; pol.ftip = ''; pol.dtip = ''; pol.dsel = null; drawPol(); refreshers.pol(); }, 'pol-view'));
    $('#polSeg').replaceChildren(v === 'scalar' ? select('', pol.metric, Object.keys(METRICS).filter((k) => polar || !NEEDS_STATE[k]).map((k) => [k, METRICS[k][0]]), (x) => { pol.metric = x; pol.tip = ''; drawPol(); }, 'pol-metric')
      : COMPLEX_VIEWS[v] ? select('', pol.part, PARTS, (x) => { pol.part = x; pol.mtip = ''; drawPol(); }, 'pol-part')
      : v === 'fmap' ? select('', pol.fmq, FMQ.filter((q) => !q[3] || polar || q[0] === 'leak').map((q) => [q[0], q[1]]), (x) => { pol.fmq = x; pol.fmTip = ''; drawPol(); }, 'pol-fmq')
      : v === 'meas' ? select('', pol.md.show, MD_SHOW, (x) => { pol.md.show = x; drawPol(); }, 'md-show')
      : POLST[v] && POLST[v].seg ? POLST[v].seg(polSt(v), () => drawPol(), () => polStudyCompute(false))
      : v === 'dpupil' ? select('', pol.dq, Object.keys(DQ).filter((k) => !DQ_DEPOL[k] || (pol.dec && pol.dec.n_components > 0)).map((k) => [k, DQ[k][0]]), (x) => { pol.dq = x; pol.dtip = ''; drawPol(); }, 'pol-dq') : '');
    $('#polHint').textContent = VIEW_HINT[v];
    $('#polFormT').textContent = v === 'synth' ? 'Problem' : v === 'meas' ? 'Data and model' : 'Sampling';
    if (POLST[v]) { polStudyRender(v); return; }
    { const m = $('#polMap'); m._spec = null; m._draw = null; $('#polTable').style.padding = ''; }
    const fieldSel = fieldList().length > 1 ? select('Field', String(pol.field || 0), fieldList().map((f, i) => [String(i), fieldLabel(i)]), (x) => { pol.field = +x; refreshers.pol(); }, 'pol-field') : null;
    const scaleSel = v === 'dpsf' ? null : (v === 'mueller' || v === 'mpsf' || v === 'arm' || v === 'jones' || (v === 'otm' && pol.part !== 'phase')) ? select('Color scale', pol.scale, [['shared', 'Shared across elements'], ['each', 'Each element to its own maximum']], (x) => { pol.scale = x; drawPol(); }, 'pol-scale') : null;
    if (v === 'bire' || v === 'depol') {
      const preset = (RAY_PRESETS.find((r) => Math.abs(r[2] - pol.ppx) < 1e-6 && Math.abs(r[3] - pol.ppy) < 1e-6) || ['custom'])[0];
      const setP = (x, y) => { pol.ppx = Math.max(-1, Math.min(1, x)); pol.ppy = Math.max(-1, Math.min(1, y)); refreshers.pol(); };
      $('#polForm').replaceChildren(...[fieldSel, select('Ray', preset, RAY_PRESETS.map((r) => [r[0], r[1]]).concat([['custom', 'Custom pupil point']]), (x) => { const r = RAY_PRESETS.find((q) => q[0] === x); if (r) setP(r[2], r[3]); }, 'pol-ray'),
        field('Pupil x', pol.ppx, (x) => setP(+x || 0, pol.ppy), { id: 'pol-ppx' }), field('Pupil y', pol.ppy, (x) => setP(pol.ppx, +x || 0), { id: 'pol-ppy' }),
        v === 'depol' ? field('Second ray x (two-ray coherence)', pol.pbx, (x) => { pol.pbx = Math.max(-1, Math.min(1, +x || 0)); drawPol(); }, { id: 'pol-pbx' }) : null,
        v === 'depol' ? field('Second ray y', pol.pby, (x) => { pol.pby = Math.max(-1, Math.min(1, +x || 0)); drawPol(); }, { id: 'pol-pby' }) : null,
        v === 'bire' ? select('Lateral scale', String(pol.bx), [['1', 'True scale'], ['5', '× 5'], ['20', '× 20'], ['100', '× 100']], (x) => { pol.bx = +x; drawPol(); }, 'pol-bx') : null].filter(Boolean));
    } else if (v === 'synth') {
      synthForm();
    } else if (v === 'meas') {
      measForm();
    } else if (v === 'sphere') {
      const preset = (RAY_PRESETS.find((r) => Math.abs(r[2] - pol.ppx) < 1e-6 && Math.abs(r[3] - pol.ppy) < 1e-6) || ['custom'])[0];
      const setP = (x, y) => { pol.ppx = Math.max(-1, Math.min(1, x)); pol.ppy = Math.max(-1, Math.min(1, y)); refreshers.pol(); };
      $('#polForm').replaceChildren(...[fieldSel, select('Ray', preset, RAY_PRESETS.map((r) => [r[0], r[1]]).concat([['custom', 'Custom pupil point']]), (x) => { const r = RAY_PRESETS.find((q) => q[0] === x); if (r) setP(r[2], r[3]); }, 'pol-ray'),
        field('Pupil x', pol.ppx, (x) => setP(+x || 0, pol.ppy), { id: 'pol-ppx' }), field('Pupil y', pol.ppy, (x) => setP(pol.ppx, +x || 0), { id: 'pol-ppy' }),
        select('Input states', pol.pset, [['six', 'H, V, ±45°, R, L'], ['six_unpol', 'Those six + unpolarized'], ['lens', 'Lens-tab input only'], ['custom', 'Custom Stokes vectors']], (x) => { pol.pset = x; pol.psel = 0; refreshers.pol(); }, 'pol-pset'),
        select('Selected state', String(pol.psel), sphereStates().map((x, i) => [String(i), x[0]]), (x) => { pol.psel = +x; drawPol(); }, 'pol-psel'),
        surfaceSelect('Up to surface', 'sphere', () => drawPol(), 'pol-upto', 'Every surface'),
        pol.pset === 'custom' ? h('label', { class: 'f', style: 'grid-column:1/-1' }, 'Stokes s₁ s₂ s₃ per line (|s| ≤ 1; |s| < 1 is partially polarized; up to 6)', h('textarea', { id: 'pol-pcustom', rows: 3, style: 'font-family:var(--mono)', onchange: (e) => { pol.pcustom = e.target.value; pol.psel = 0; refreshers.pol(); } }, pol.pcustom)) : null,
        h('label', { class: 'f' }, 'View', h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, ...[['3D', -0.62, 0.38], ['S₁S₂', 0, 1.5707], ['S₁S₃', 0, 0], ['S₂S₃', -1.5708, 0]].map(([t, yw, pt]) => h('button', { class: 'btn sm', type: 'button', onclick: () => { pol.yaw = yw; pol.pitch = pt; drawSphere(); } }, t))))].filter(Boolean));
    } else if (v === 'pcloud') {
      $('#polForm').replaceChildren(...[fieldSel, select('Pupil samples', String(pol.pn), [['15', '15 × 15'], ['21', '21 × 21'], ['31', '31 × 31'], ['41', '41 × 41']], (x) => { pol.pn = +x; refreshers.pol(); }, 'pol-pn'),
        select('Input state', pol.cin, CLOUD_IN.map((c) => [c[0], c[1]]), (x) => { pol.cin = x; drawPol(); }, 'pol-cin'),
        select('Exaggerate spread', String(pol.cx), [['1', 'True scale'], ['5', '× 5'], ['10', '× 10'], ['30', '× 30'], ['100', '× 100']], (x) => { pol.cx = +x; drawPol(); }, 'pol-cx'),
        h('label', { class: 'f' }, 'View', h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, ...[['3D', -0.62, 0.38], ['S₁S₂', 0, 1.5707], ['S₁S₃', 0, 0], ['S₂S₃', -1.5708, 0]].map(([t, yw, pt]) => h('button', { class: 'btn sm', type: 'button', onclick: () => { pol.yaw = yw; pol.pitch = pt; drawSphere(); } }, t))))].filter(Boolean));
    } else if (v === 'dpupil') {
      $('#polForm').replaceChildren(...[fieldSel, select('Pupil samples', String(pol.pn), [['15', '15 × 15'], ['21', '21 × 21'], ['31', '31 × 31'], ['41', '41 × 41']], (x) => { pol.pn = +x; pol.dsel = null; refreshers.pol(); }, 'pol-pn'),
        select('Odd number of reflections', pol.undoFlip ? 'undo' : 'keep', [['undo', 'Remove handedness flip'], ['keep', 'Raw x′, y′ basis']], (x) => { pol.undoFlip = x === 'undo'; refreshers.pol(); }, 'pol-flip'),
        h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: () => computeMat(true) }, 'Compute'))].filter(Boolean));
    } else if (isFitView(v)) {
      $('#polForm').replaceChildren(...[fieldSel, select('Pupil samples', String(pol.pn), [['15', '15 × 15'], ['21', '21 × 21'], ['31', '31 × 31'], ['41', '41 × 41'], ['61', '61 × 61']], (x) => { pol.pn = +x; refreshers.pol(); }, 'pol-pn'),
        select('Zernike set', pol.basis, [['fringe', 'Fringe (37 terms)'], ['standard', 'Standard (Noll)']], (x) => { pol.basis = x; if (x === 'fringe') pol.terms = 37; refreshers.pol(); }, 'pol-basis'),
        pol.basis === 'standard' ? select('Terms', String(pol.terms), [['15', '15 (to n = 4)'], ['28', '28 (n = 6)'], ['45', '45 (n = 8)'], ['66', '66 (n = 10)']], (x) => { pol.terms = +x; refreshers.pol(); }, 'pol-terms') : null,
        v === 'zpauli' ? select('Scalar wavefront', pol.removeW ? 'remove' : 'keep', [['remove', 'Removed first'], ['keep', 'Kept in J']], (x) => { pol.removeW = x === 'remove'; refreshers.pol(); }, 'pol-removew') : null,
        h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: () => computeMat(true) }, 'Compute'))].filter(Boolean));
    } else if (v === 'isim') {
      const re = () => computeImageSim(true), sel = pol.isScene || 'bars', per = sel === 'bars' || sel === 'sine' || sel === 'checker';
      const whole = pol.isArea === 'field';
      $('#polForm').replaceChildren(...[select('Area', whole ? 'field' : 'local', [['local', 'Around one field point (PSF detail)'], ['field', 'Whole field (PSFs blended across it)']], (x) => { pol.isArea = x; drawPol(); re(); }, 'pol-isarea'),
        whole ? null : fieldSel, select('Scene', sel, IS_SCENES.filter((x) => !whole || x[0] !== 'point'), (x) => { pol.isScene = x; drawPol(); re(); }, 'pol-isscene'),
        per ? field(whole ? 'Period (µm; 0 = cycles across)' : 'Period (µm; 0 = in Airy radii)', pol.isPeriod || 0, (x) => { pol.isPeriod = Math.max(0, +x || 0); drawPol(); re(); }, { id: 'pol-isper' }) : null,
        per && !(pol.isPeriod > 0) && !whole ? field('Period (Airy radii)', pol.isPerAiry || 4, (x) => { pol.isPerAiry = Math.max(0.1, +x || 4); re(); }, { id: 'pol-ispa' }) : null,
        per && !(pol.isPeriod > 0) && whole ? field('Cycles across the scene', pol.isCycles || 8, (x) => { pol.isCycles = Math.max(0.5, +x || 8); re(); }, { id: 'pol-iscyc' }) : null,
        whole ? select('Field nodes', String(pol.isNodes || 3), [['1', '1 (on axis)'], ['2', '2 × 2'], ['3', '3 × 3'], ['5', '5 × 5'], ['7', '7 × 7']], (x) => { pol.isNodes = +x; re(); }, 'pol-isnodes') : null,
        whole ? select('Coverage', pol.isCover || 'corners', [['corners', 'Corners at the largest field'], ['edges', 'Edges at the largest field']], (x) => { pol.isCover = x; re(); }, 'pol-iscover') : null,
        whole ? select('Pixels', String(pol.isPix || 256), [['64', '64 × 64'], ['128', '128 × 128'], ['256', '256 × 256'], ['512', '512 × 512']], (x) => { pol.isPix = +x; re(); }, 'pol-ispix') : null,
        whole ? field('Scene width (µm; 0 = whole field)', pol.isExtent || 0, (x) => { pol.isExtent = Math.max(0, +x || 0); drawPol(); re(); }, { id: 'pol-isext' }) : null,
        whole && pol.isExtent > 0 ? field('Center x (field units)', pol.isCx || 0, (x) => { pol.isCx = +x || 0; re(); }, { id: 'pol-iscx' }) : null,
        whole && pol.isExtent > 0 ? field('Center y (field units)', pol.isCy || 0, (x) => { pol.isCy = +x || 0; re(); }, { id: 'pol-iscy' }) : null,
        whole ? select('Wavelengths', pol.isAllWl ? 'all' : 'primary', [['primary', 'Primary only'], ['all', 'All Lens-tab wavelengths']], (x) => { pol.isAllWl = x === 'all'; re(); }, 'pol-iswl') : null,
        sel === 'bars' || sel === 'sine' || sel === 'edge' ? field('Orientation (deg)', pol.isAngle || 0, (x) => { pol.isAngle = +x || 0; re(); }, { id: 'pol-isang' }) : null,
        sel === 'star' ? field('Spokes', pol.isSpokes || 16, (x) => { pol.isSpokes = Math.max(2, Math.round(+x || 16)); re(); }, { id: 'pol-isspk' }) : null,
        sel === 'image' ? h('label', { class: 'f' }, pol.isImg ? 'Picture: ' + pol.isImg.name : 'Picture', h('button', { class: 'btn', type: 'button', id: 'pol-isload', onclick: loadSceneImage }, 'Load picture…')) : null,
        sel === 'image' ? field('Picture pixel (µm)', pol.isPx || 1, (x) => { pol.isPx = Math.max(1e-3, +x || 1); re(); }, { id: 'pol-ispx' }) : null,
        select('Analyzer', pol.isAn || 'none', IS_AN, (x) => { pol.isAn = x; re(); }, 'pol-isan'),
        select('Show', pol.isShow || 'pair', [['pair', 'Image and aberration-free image'], ['scene', 'Scene and image']].concat(whole ? [] : [['stokes', 'Output Stokes images']]), (x) => { pol.isShow = x; drawPol(); }, 'pol-isshow'),
        select('Brightness', pol.isScale || 'each', [['each', 'Each panel to its own maximum'], ['shared', 'Shared (shows light loss)']], (x) => { pol.isScale = x; drawPol(); }, 'pol-isscale'),
        select('Pupil samples', String(pol.pn), [['15', '15 × 15'], ['21', '21 × 21'], ['31', '31 × 31'], ['41', '41 × 41'], ['61', '61 × 61']], (x) => { pol.pn = +x; if (pol.m < 2 * pol.pn) pol.m = pol.pn > 63 ? 256 : 128; re(); }, 'pol-pn'),
        whole ? null : select('Image grid', String(Math.max(pol.m, 2 * pol.pn)), [64, 128, 256, 512].filter((m) => m >= 2 * pol.pn).map((m) => [String(m), m + ' × ' + m]), (x) => { pol.m = +x; re(); }, 'pol-ism'),
        whole ? null : select('Window', String(pol.isCrop || 48), [['24', '±24 pixels'], ['32', '±32'], ['48', '±48'], ['63', '±63'], ['96', '±96']], (x) => { pol.isCrop = +x; re(); }, 'pol-iscrop'),
        h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: re }, 'Simulate'))].filter(Boolean));
    } else if (v === 'fmap') {
      $('#polForm').replaceChildren(
        select('Field grid', String(pol.fmn), [['3', '3 × 3'], ['5', '5 × 5'], ['7', '7 × 7'], ['9', '9 × 9'], ['11', '11 × 11'], ['15', '15 × 15']], (x) => { pol.fmn = +x; refreshers.pol(); }, 'pol-fmn'),
        select('Pupil samples per field', String(pol.fmpn), [['7', '7 × 7'], ['11', '11 × 11'], ['15', '15 × 15'], ['21', '21 × 21']], (x) => { pol.fmpn = +x; refreshers.pol(); }, 'pol-fmpn'),
        select('Axis lines', pol.fmGlyph ? 'on' : 'off', [['on', 'Show'], ['off', 'Hide']], (x) => { pol.fmGlyph = x === 'on'; drawPol(); }, 'pol-fmg'),
        select('Odd number of reflections', pol.undoFlip ? 'undo' : 'keep', [['undo', 'Remove handedness flip'], ['keep', 'Raw x′, y′ basis']], (x) => { pol.undoFlip = x === 'undo'; refreshers.pol(); }, 'pol-flip2'),
        h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: () => computeFieldMap(true) }, 'Compute')));
    } else if (v === 'scalar') {
      $('#polForm').replaceChildren(...[fieldSel, surfaceSelect('Surface', 'pol', () => { pol.stale = true; computePol(); }, 'pol-surf'), select('Grid across the pupil', String(pol.n), [['9', '9 × 9'], ['15', '15 × 15'], ['21', '21 × 21'], ['31', '31 × 31']], (x) => { pol.n = +x; computePol(); }, 'pol-n'),
        h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: computePol }, 'Compute map'))].filter(Boolean));
    } else {
      const pv = isPupilView(v);
      $('#polForm').replaceChildren(...[fieldSel, select('Pupil samples', String(pol.pn), [['15', '15 × 15'], ['21', '21 × 21'], ['31', '31 × 31'], ['41', '41 × 41'], ['61', '61 × 61'], ['91', '91 × 91'], ['121', '121 × 121']], (x) => { pol.pn = +x; if (pol.m < 2 * pol.pn) pol.m = pol.pn > 127 ? 512 : pol.pn > 63 ? 256 : 128; refreshers.pol(); }, 'pol-pn'),
        pv ? null : select('FFT size (padding)', String(pol.m), [64, 128, 256, 512].filter((m) => m >= 2 * pol.pn).map((m) => [String(m), m + ' × ' + m]), (x) => { pol.m = +x; refreshers.pol(); }, 'pol-m'),
        pv || v === 'otm' ? null : select('Image window', String(pol.crop), [['12', '±12 pixels'], ['16', '±16'], ['24', '±24'], ['32', '±32'], ['48', '±48']], (x) => { pol.crop = +x; refreshers.pol(); }, 'pol-crop'),
        scaleSel, h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: () => computeMat(true) }, 'Compute'))].filter(Boolean));
    }
    $('#polSpot').style.display = v === 'scalar' ? '' : 'none'; $('#polCut').style.display = v === 'scalar' || isFitView(v) ? 'none' : ''; $('#polTable').style.display = isFitView(v) ? '' : 'none';
    if (isFitView(v)) { drawFit(); fitTiles(); fitTable(); return; }
    $('#polMap').style.touchAction = v === 'sphere' || v === 'pcloud' || v === 'synth' ? 'none' : '';
    if (v === 'bire') { $('#polCut').style.display = 'none'; $('#polTable').style.display = ''; drawBire(); bireTiles(); bireTable(); return; }
    if (v === 'depol') { $('#polCut').style.display = 'none'; $('#polTable').style.display = ''; drawDepol(); depolTiles(); depolTable(); return; }
    if (v === 'synth') { $('#polCut').style.display = 'none'; $('#polTable').style.display = ''; drawSynth(); synthTiles(); synthTable(); return; }
    if (v === 'meas') { $('#polCut').style.display = 'none'; $('#polTable').style.display = ''; drawMeas(); measTiles(); measTable(); return; }
    if (v === 'sphere' || v === 'pcloud') { $('#polCut').style.display = 'none'; $('#polTable').style.display = ''; drawSphere(); sphereTiles(); sphereTable(); return; }
    if (v === 'dpupil' || v === 'dpsf') { $('#polCut').style.display = 'none'; $('#polTable').style.display = ''; if (v === 'dpupil') drawDecomp(); else drawMatrix(); decTiles(); decTable(); return; }
    if (v === 'fmap') { $('#polCut').style.display = 'none'; $('#polTable').style.display = ''; drawFieldMap(); return; }
    if (v === 'isim') { $('#polCut').style.display = 'none'; $('#polTable').style.display = ''; drawImageSim(); return; }
    if (v === 'scalar') { $('#polSubT').textContent = 'Spot diagram at ' + (viewSurface('pol') === null ? 'the last surface' : 'surface ' + surfaceName(viewSurface('pol'))); $('#polLegend').replaceChildren(); drawScalar(); return; }
    drawMatrix(); matTiles(); drawCuts();
  }
  refreshers.pol = () => { drawPol(); if (POLST[pol.view]) polStudyCompute(false); else if (pol.view === 'scalar') { if (pol.stale || !pol.data) computePol(); } else if (pol.view === 'fmap') computeFieldMap(false); else if (pol.view === 'isim') computeImageSim(false); else if (pol.view === 'synth') computeSynth(false); else if (pol.view === 'meas') computeMeas(false); else computeMat(false); };

