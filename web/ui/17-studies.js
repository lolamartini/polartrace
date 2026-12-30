  // ═════════ 0.32 STUDIES: one request, one picture, one table ═════════
  // A study is { formT, form(s, re), req(s), draw(cv, s), tiles(s), table(s), subT(s), legend?(s), seg?(s, redraw), hint }.
  // The Polarization tab shows the polarization studies in its own panels; the Thermal & laser and Specs tabs host the rest.
  const stC = () => [css('--accent'), css('--pick'), css('--third'), css('--w4'), css('--w5'), css('--w6')];
  const fmtv = (x, d) => (typeof x === 'number' && Number.isFinite(x) ? num(Math.abs(x) < 1e-10 ? 0 : x, d) : '—');
  const linspace = (a, b, n) => Array.from({ length: n }, (_, i) => (n === 1 ? a : a + (b - a) * i / (n - 1)));
  function stTable(head, rows, onRow, sel) {
    return h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, head.map((c, j) => h('th', { style: j ? '' : 'text-align:left' }, c)))),
      h('tbody', null, rows.map((r, i) => h('tr', { class: i === sel ? 'sel' : null, style: onRow ? 'cursor:pointer' : null, onclick: onRow ? () => onRow(i) : null }, r.map((c, j) => h('td', { style: j ? '' : 'text-align:left' }, c)))))));
  }
  const stLegend = (items) => items.map(([lab, col, dash]) => h('span', null, h('i', { class: dash ? 'd' : null, style: 'border-color:' + col }), lab));
  function stMessage(cv, text, bad) {
    cv._spec = null; cv._draw = null;
    const { g } = fitCanvas(cv); g.textAlign = 'left'; g.font = '14px ' + css('--body'); g.fillStyle = bad ? css('--bad') : css('--mute');
    (String(text).match(/.{1,86}(\s|$)/g) || [String(text)]).forEach((l, i) => g.fillText(l.trim(), 16, 28 + 19 * i));
  }
  /** color for t in [0, 1] on the sequential ramp, or the diverging ramp for t in [−1, 1] */
  function divRamp(t) {
    const hx = (s, i) => parseInt(s.slice(1 + 2 * i, 3 + 2 * i), 16), m = css('--div-mid'), e = t < 0 ? css('--div-neg') : css('--div-pos'), a = Math.min(1, Math.abs(t));
    return 'rgb(' + [0, 1, 2].map((i) => Math.round(hx(m, i) + (hx(e, i) - hx(m, i)) * a)).join(',') + ')';
  }
  /** Heat map on a regular x/y grid: grid[iy][ix] (null = no data). opts: { xs, ys, label, unit, dec, diverging, glyph(ix, iy) → angle° | null } */
  function heatMap(cv, grid, opts) {
    cv._spec = null; cv._draw = null;
    const { g, w, h: hh } = fitCanvas(cv), xs = opts.xs, ys = opts.ys, nx = xs.length, ny = ys.length;
    const vals = grid.flat().filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (!vals.length) { stMessage(cv, 'No data to map.'); return; }
    cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Map of ' + (opts.label || 'values') + ' over ' + nx + ' by ' + ny + ' points, from ' + num(Math.min(...vals), opts.dec || 3) + ' to ' + num(Math.max(...vals), opts.dec || 3) + (opts.unit ? ' ' + opts.unit : '') + '.');
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (opts.diverging) { const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1; lo = -m; hi = m; } else if (hi - lo < 1e-12) { hi = lo + 1e-12; }
    const cb = 58, side = Math.min(w - cb - 30, hh - 34), x0 = 14, y0 = 10, cw = side / nx, ch = side / ny;
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
      const v = grid[iy] ? grid[iy][ix] : null, X = x0 + ix * cw, Y = y0 + (ny - 1 - iy) * ch;
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      g.fillStyle = opts.diverging ? divRamp(v / hi) : ramp((v - lo) / (hi - lo)); g.fillRect(X, Y, cw + 0.6, ch + 0.6);
    }
    if (opts.glyph) {
      g.strokeStyle = css('--ink'); g.lineWidth = 1.2;
      for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
        const a = opts.glyph(ix, iy); if (typeof a !== 'number' || !Number.isFinite(a)) continue;
        const cx = x0 + (ix + 0.5) * cw, cy = y0 + (ny - 0.5 - iy) * ch, L = Math.min(cw, ch) * 0.42, r = a * Math.PI / 180;
        g.beginPath(); g.moveTo(cx - L * Math.cos(r), cy + L * Math.sin(r)); g.lineTo(cx + L * Math.cos(r), cy - L * Math.sin(r)); g.stroke();
      }
    }
    g.strokeStyle = css('--line'); g.lineWidth = 1; g.strokeRect(x0 + 0.5, y0 + 0.5, side, side);
    g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText(num(xs[0], 2), x0 + cw / 2, y0 + side + 4); g.fillText(num(xs[nx - 1], 2), x0 + side - cw / 2, y0 + side + 4); g.fillText(opts.xlabel || 'x', x0 + side / 2, y0 + side + 4);
    // color bar
    const bx = x0 + side + 18, bh = side;
    for (let k = 0; k < bh; k++) { const t = 1 - k / bh; g.fillStyle = opts.diverging ? divRamp(2 * t - 1) : ramp(t); g.fillRect(bx, y0 + k, 12, 1.2); }
    g.strokeStyle = css('--line'); g.strokeRect(bx + 0.5, y0 + 0.5, 12, bh);
    g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = css('--ink2');
    g.fillText(num(hi, opts.dec || 3), bx + 16, y0 + 6); g.fillText(num(lo, opts.dec || 3), bx + 16, y0 + bh - 6); g.fillText(num((hi + lo) / 2, opts.dec || 3), bx + 16, y0 + bh / 2);
    g.save(); g.translate(w - 6, y0 + bh / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillStyle = css('--mute'); g.fillText((opts.label || '') + (opts.unit ? ' (' + opts.unit + ')' : ''), 0, 0); g.restore();
  }
  /** Polar map (angle of incidence outward, azimuth around): grid[ia][iz] */
  function polarMap(cv, grid, aoi, az, opts) {
    cv._spec = null; cv._draw = null;
    const { g, w, h: hh } = fitCanvas(cv), vals = grid.flat().filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (!vals.length) { stMessage(cv, 'No data to map.'); return; }
    const lo = Math.min(...vals), hi = Math.max(...vals) > lo ? Math.max(...vals) : lo + 1e-9;
    const R = Math.min(w - 110, hh - 30) / 2, cx = 16 + R, cy = hh / 2, amax = aoi[aoi.length - 1] || 1, da = aoi.length > 1 ? aoi[1] - aoi[0] : amax, dz = az.length > 1 ? az[1] - az[0] : 360;
    for (let ia = 0; ia < aoi.length; ia++) for (let iz = 0; iz < az.length; iz++) {
      const v = grid[ia] && grid[ia][iz]; if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      const r0 = Math.max(0, aoi[ia] - da / 2) / (amax + da / 2) * R, r1 = Math.min(amax + da / 2, aoi[ia] + da / 2) / (amax + da / 2) * R;
      const t0 = (az[iz] - dz / 2) * Math.PI / 180, t1 = (az[iz] + dz / 2) * Math.PI / 180;
      g.fillStyle = ramp((v - lo) / (hi - lo)); g.beginPath(); g.arc(cx, cy, r1, -t1, -t0); g.arc(cx, cy, r0, -t0, -t1, true); g.closePath(); g.fill();
    }
    g.strokeStyle = css('--line'); g.lineWidth = 1;
    for (const a of [20, 40, 60, 80]) if (a <= amax + da / 2) { g.beginPath(); g.arc(cx, cy, a / (amax + da / 2) * R, 0, 7); g.stroke(); }
    g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.textAlign = 'left'; g.textBaseline = 'middle';
    for (const a of [20, 40, 60, 80]) if (a <= amax + da / 2) g.fillText(a + '°', cx + a / (amax + da / 2) * R + 3, cy - 6);
    g.textAlign = 'center'; g.fillText('0°', cx + R + 10, cy + 10); g.fillText('90°', cx, cy - R - 8);
    const bx = cx + R + 30, bh = 2 * R * 0.8, by = cy - bh / 2;
    for (let k = 0; k < bh; k++) { g.fillStyle = ramp(1 - k / bh); g.fillRect(bx, by + k, 12, 1.2); }
    g.textAlign = 'left'; g.fillStyle = css('--ink2'); g.fillText(num(hi, 2), bx + 16, by + 6); g.fillText(num(lo, 2), bx + 16, by + bh - 6);
    g.save(); g.translate(w - 6, cy); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillStyle = css('--mute'); g.fillText(opts.label || '', 0, 0); g.restore();
  }
  /** run a study's request; s keeps res, err, key */
  function studyRun(S, s, force, redraw, statusEl) {
    let req;
    try { req = S.req(s); } catch (e) { s.err = e.message; s.res = null; s.key = ''; redraw(); return; }
    if (!req) { s.res = null; s.err = null; s.key = ''; s.note = S.empty || 'Nothing to compute yet.'; redraw(); return; }
    s.note = null;
    const key = JSON.stringify(req);
    if (!force && s.key === key && (s.res || s.err)) return;
    s.key = key; s.res = null; s.err = null;
    const token = s.token = (s.token || 0) + 1, t0 = performance.now();
    if (statusEl) statusEl.textContent = 'computing…';
    redraw();
    runAsync(req).then((r) => {
      if (token !== s.token) return;
      if (!r || r.error) { s.err = r ? r.error : 'no result'; if (statusEl) statusEl.textContent = 'could not compute'; }
      else { s.res = S.post ? S.post(r, s) : r; if (statusEl) statusEl.textContent = 'done in ' + Math.round(performance.now() - t0) + ' ms'; }
      redraw();
    });
  }
  /** draw a study into a set of panels: els = { cv, tiles, form, formT, sub, legend, table, hint } */
  function studyRender(S, s, els, re) {
    els.formT.textContent = S.formT;
    els.form.replaceChildren(...S.form(s, re).filter(Boolean));
    if (els.hint) els.hint.textContent = S.hint || '';
    if (s.res) { try { S.draw(els.cv, s); } catch (e) { stMessage(els.cv, 'Could not draw: ' + e.message, true); } }
    else stMessage(els.cv, s.err ? s.err : s.note || 'Computing…', !!s.err);
    els.tiles.replaceChildren(...(s.res ? S.tiles(s) : []));
    els.sub.textContent = S.subT ? S.subT(s) : 'Results';
    els.legend.replaceChildren(...(s.res && S.legend ? S.legend(s) : []));
    els.table.replaceChildren(s.res ? S.table(s) : h('p', { class: 'hint' }, s.err ? 'Could not compute: ' + s.err : s.note || 'Computing…'));
  }
  const chk = (label, val, on, id) => h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id }); c.checked = !!val; c.addEventListener('change', () => on(c.checked)); return c; })(), label);
  const btnF = (label, fn, id, pri) => h('label', { class: 'f' }, ' ', h('button', { class: 'btn' + (pri ? ' pri' : ''), type: 'button', id, onclick: fn }, label));
  const numOr = (x, d) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const parseList = (t) => String(t).split(/[\s,;]+/).filter(Boolean).map(Number).filter(Number.isFinite);
  const matArg = (t) => { const s = String(t === null || t === undefined ? '' : t).trim(); const v = Number(s); return s && Number.isFinite(v) ? v : { Catalog: { name: s || 'N-BK7' } }; };

  // ── liquid-crystal cell (lc_cell) ──
  const LC_PRE = [['TN', 'Twisted nematic (90°)'], ['STN', 'Super-twisted (240°)'], ['ECB', 'Electrically controlled birefringence'], ['VA', 'Vertically aligned']];
  const ST_LC = {
    formT: 'Cell and drive',
    hint: 'Oseen–Frank continuum with the field at constant voltage, solved slice by slice; optics by extended Jones matrices with ideal polarizers in glass. Transmittance is relative to parallel polarizers. The viewing cone uses the two voltages shown (bright, dark).',
    defaults: () => ({ preset: 'TN', d: null, twist: null, pretilt: null, ne: null, no: null, pol: null, an: null, vmax: 5, steps: 26, show: 'vt', vi: -1, cone: false }),
    seg: (s, rd, re) => select('', s.show, [['vt', 'Transmittance against voltage'], ['tilt', 'Director tilt against voltage'], ['profile', 'Director through the cell'], ['cone', 'Viewing cone (contrast)']], (x) => { s.show = x; if (x === 'cone' && !s.cone) { s.cone = true; re(); } else rd(true); }, 'lc-show'),
    form: (s, re) => [
      select('Cell type', s.preset, LC_PRE, (x) => { s.preset = x; s.vi = -1; re(); }, 'lc-preset'),
      field('Thickness (µm; empty = preset)', s.d, (x) => { s.d = x; re(); }, { id: 'lc-d' }),
      field('Twist (°)', s.twist, (x) => { s.twist = x; re(); }, { id: 'lc-tw' }),
      field('Pretilt (°)', s.pretilt, (x) => { s.pretilt = x; re(); }, { id: 'lc-pt' }),
      field('nₑ', s.ne, (x) => { s.ne = x; re(); }, { id: 'lc-ne' }), field('nₒ', s.no, (x) => { s.no = x; re(); }, { id: 'lc-no' }),
      field('Polarizer (°)', s.pol, (x) => { s.pol = x; re(); }, { id: 'lc-pol' }), field('Analyzer (°)', s.an, (x) => { s.an = x; re(); }, { id: 'lc-an' }),
      field('Highest voltage (V)', s.vmax, (x) => { s.vmax = Math.max(0.1, numOr(x, 5)); re(); }, { id: 'lc-vmax' }),
      select('Voltage steps', String(s.steps), [['11', '11'], ['26', '26'], ['51', '51']], (x) => { s.steps = +x; re(); }, 'lc-steps'),
      s.res ? select('Profile at', String(s.vi < 0 ? s.res.vt.length - 1 : s.vi), s.res.vt.map((p, i) => [String(i), num(p.voltage, 2) + ' V']), (x) => { s.vi = +x; s.show = 'profile'; re(true); }, 'lc-vi') : null,
      chk('Viewing cone (slower)', s.cone, (v) => { s.cone = v; if (!v && s.show === 'cone') s.show = 'vt'; re(); }, 'lc-cone')],
    req: (s) => {
      const cell = {};
      if (s.d !== null) cell.thickness_um = s.d; if (s.twist !== null) cell.twist_deg = s.twist; if (s.pretilt !== null) { cell.pretilt_deg = s.pretilt; cell.pretilt_top_deg = s.pretilt; }
      if (s.ne !== null) cell.ne = s.ne; if (s.no !== null) cell.no = s.no;
      const r = { cmd: 'lc_cell', preset: s.preset, cell, voltages: linspace(0, s.vmax, s.steps).map((v) => +v.toFixed(4)), wl: state.wl / 1000 };
      if (s.pol !== null) r.polarizer_deg = s.pol; if (s.an !== null) r.analyzer_deg = s.an;
      if (s.cone) r.view = { voltages: s.preset === 'VA' ? [s.vmax, 0] : [0, s.vmax], max_aoi_deg: 60, aoi_step_deg: 10, azimuth_step_deg: 15 };
      return r;
    },
    draw: (cv, s) => {
      const r = s.res, V = r.vt.map((p) => p.voltage), [c1, c2] = stC();
      if (s.show === 'cone') { if (!r.view) { stMessage(cv, 'Tick “Viewing cone” to compute it.'); return; } polarMap(cv, r.view.contrast.map((row) => row.map((c) => (c > 0 ? Math.log10(c) : null))), r.view.aoi_deg, r.view.azimuth_deg, { label: 'log₁₀ contrast' }); return; }
      if (s.show === 'profile') {
        const p = r.vt[s.vi < 0 ? r.vt.length - 1 : s.vi].profile, n = p.tilt_deg.length;
        lineChart(cv, { x: linspace(0, 1, n), xlabel: 'Depth through the cell (bottom 0, top 1)', series: [{ name: 'tilt (°)', y: p.tilt_deg, color: c1 }, { name: 'twist (°)', y: p.twist_deg, color: c2 }] });
        return;
      }
      if (s.show === 'tilt') { lineChart(cv, { x: V, xlabel: 'Voltage (V)', ymin: 0, ymax: 90, series: [{ name: 'mid-plane tilt (°)', y: r.vt.map((p) => p.mid_tilt_deg), color: c1 }, { name: 'largest tilt (°)', y: r.vt.map((p) => p.max_tilt_deg), color: c2, dash: [4, 3] }] }); return; }
      lineChart(cv, { x: V, xlabel: 'Voltage (V)', ymin: 0, series: [{ name: 'T', y: r.vt.map((p) => p.transmittance), color: c1 }], bands: Number.isFinite(r.thresholds_v && r.thresholds_v.splay) ? [{ x0: 0, x1: r.thresholds_v.splay, color: css('--glass') }] : [] });
    },
    legend: (s) => (s.show === 'profile' ? stLegend([['tilt', stC()[0]], ['twist', stC()[1]]]) : s.show === 'tilt' ? stLegend([['mid-plane', stC()[0]], ['largest', stC()[1], true]]) : s.show === 'vt' ? stLegend([['transmittance', stC()[0]], ['below the splay threshold', css('--glass')]]) : []),
    tiles: (s) => {
      const r = s.res, t = r.thresholds_v || {}, a = r.vt[0], b = r.vt[r.vt.length - 1];
      return [tile('Threshold', fmtv(t.splay, 3), 'V, splay (Fréedericksz)'), tile('Δn·d', fmtv(r.cell.delta_n_d_nm, 1), 'nm'),
        tile('T at ' + num(a.voltage, 1) + ' V', fmtv(a.transmittance, 4), 'of parallel polarizers'), tile('T at ' + num(b.voltage, 1) + ' V', fmtv(b.transmittance, 4), 'of parallel polarizers'),
        r.view ? tile('Contrast on axis', fmtv(r.view.contrast_normal, 0), ': 1') : tile('Contrast', fmtv(Math.max(a.transmittance, b.transmittance) / Math.max(1e-12, Math.min(a.transmittance, b.transmittance)), 0), ': 1, between the end voltages')];
    },
    subT: () => 'Voltage response',
    table: (s) => stTable(['V', 'T', 'Mid tilt (°)', 'Largest tilt (°)', 'CIE x', 'CIE y'], s.res.vt.map((p) => [num(p.voltage, 3), fmtv(p.transmittance, 5), fmtv(p.mid_tilt_deg, 2), fmtv(p.max_tilt_deg, 2), fmtv(p.x, 4), fmtv(p.y, 4)]),
      (i) => { s.vi = i; s.show = 'profile'; s.redraw && s.redraw(); }, s.vi),
  };

  // ── polarimeter design and calibration ──
  const PM_TYPES = [['rotating_retarder', 'Rotating retarder + fixed analyzer'], ['drr', 'Dual rotating retarder (Mueller)'], ['lcvr', 'Two liquid-crystal retarders']];
  const ST_PM = {
    formT: 'Instrument',
    hint: 'Figures of merit from WᵀW: condition number κ (√3 is the best a Stokes polarimeter can reach) and equally weighted variance. Optimizing moves the angles (or retardances) from Halton starts by Nelder–Mead. The calibration demo simulates a dual-rotating-retarder instrument with small errors and recovers them from four reference samples.',
    defaults: () => ({ type: 'rotating_retarder', n: 4, ret: 132, ret2: 132, opt: true, show: 'scan', cal: null, calErr: null, scan: null }),
    seg: (s, rd) => select('', s.show, [['scan', 'Condition number against retardance'], ['states', 'Analyzer states on the sphere (S₁S₂ view)']], (x) => { s.show = x; rd(true); }, 'pm-show'),
    form: (s, re) => [
      select('Instrument', s.type, PM_TYPES, (x) => { s.type = x; s.n = x === 'drr' ? 36 : x === 'lcvr' ? 4 : 4; s.cal = null; re(); }, 'pm-type'),
      field('Measurements', s.n, (x) => { s.n = Math.max(s.type === 'drr' ? 16 : 4, Math.round(numOr(x, 4))); re(); }, { id: 'pm-n' }),
      s.type !== 'lcvr' ? field(s.type === 'drr' ? 'Retardance, first plate (°)' : 'Retardance (°)', s.ret, (x) => { s.ret = numOr(x, 132); re(); }, { id: 'pm-ret' }) : null,
      s.type === 'drr' ? field('Retardance, second plate (°)', s.ret2, (x) => { s.ret2 = numOr(x, 132); re(); }, { id: 'pm-ret2' }) : null,
      s.type !== 'drr' ? chk('Optimize the settings', s.opt, (v) => { s.opt = v; re(); }, 'pm-opt') : null,
      s.type === 'drr' ? btnF(s.cal ? 'Run the calibration demo again' : 'Calibration demo', () => pmCalibrate(s), 'pm-cal') : null],
    req: (s) => {
      const r = { cmd: 'polarimeter', type: s.type, n: s.n };
      if (s.type === 'rotating_retarder') r.retardance_deg = s.ret;
      if (s.type === 'drr') { r.retardance1_deg = s.ret; r.retardance2_deg = s.ret2; }
      if (s.type !== 'drr' && s.opt) { r.optimize = true; r.starts = 4; }
      return r;
    },
    post: (r, s) => { s.scan = null; return r; },
    draw: (cv, s) => {
      const d = s.res.design;
      if (s.show === 'states') {
        cv._spec = null; cv._draw = null;
        const { g, w, h: hh } = fitCanvas(cv), R = Math.min(w, hh) / 2 - 24, cx = w / 2, cy = hh / 2, st = d.analyzer_states || [];
        g.strokeStyle = css('--line'); g.lineWidth = 1; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke(); g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
        g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.textAlign = 'center'; g.fillText('S₁', cx + R + 10, cy + 4); g.fillText('S₂', cx, cy - R - 8);
        st.forEach((q, i) => { const sv = Array.isArray(q) ? q : [q.s1, q.s2, q.s3]; const up = sv[2] >= 0; g.fillStyle = up ? stC()[0] : 'transparent'; g.strokeStyle = stC()[0]; g.lineWidth = 2; g.beginPath(); g.arc(cx + R * sv[0], cy - R * sv[1], 5, 0, 7); g.fill(); g.stroke(); if (st.length <= 12) { g.fillStyle = css('--ink2'); g.fillText(String(i + 1), cx + R * sv[0], cy - R * sv[1] - 9); } });
        return;
      }
      if (!s.scan) {
        const rr = linspace(60, 180, 41), base = ST_PM.req(s); delete base.optimize; delete base.starts;
        if (s.type === 'rotating_retarder' && d.angles_deg) base.angles_deg = d.angles_deg;
        if (s.type === 'lcvr') { stMessage(cv, 'The two retardances are the settings of this instrument; see the table.'); return; }
        const k = rr.map((x) => { const q = Object.assign({}, base); if (s.type === 'drr') { q.retardance1_deg = x; q.retardance2_deg = x * s.ret2 / s.ret; } else q.retardance_deg = x; try { const o = call(q); return o.design && typeof o.design.condition_number === 'number' && o.design.condition_number < 1e6 ? o.design.condition_number : NaN; } catch (e) { return NaN; } });
        s.scan = { x: rr, k };
      }
      lineChart(cv, { x: s.scan.x, xlabel: s.type === 'drr' ? 'Retardance of the first plate (°), second scaled with it' : 'Retardance (°)' + (s.type === 'rotating_retarder' ? ', angles as shown' : ''), ymin: 1, series: [{ name: 'κ', y: s.scan.k, color: stC()[0] }], bands: [{ x0: s.ret - 0.8, x1: s.ret + 0.8, color: css('--glass') }] });
    },
    tiles: (s) => {
      const d = s.res.design;
      return [tile('Condition number', fmtv(d.condition_number, 3), 'κ of W (√3 = 1.732 ideal)'), tile('EWV', fmtv(d.ewv, 2), 'Σ variances, unit noise'), tile('Measurements', String(d.measurements), d.type === 'drr' ? 'ratio ' + fmtv(d.ratio, 1) : ''),
        s.cal ? tile('Calibration residual', fmtv(s.cal.res.rms_residual, 5), 'RMS of ' + s.cal.res.n_intensities + ' intensities') : null].filter(Boolean);
    },
    subT: (s) => (s.cal ? 'Settings and calibration' : 'Settings'),
    table: (s) => {
      const d = s.res.design, parts = [];
      if (d.angles_deg) parts.push(stTable(['#', 'Retarder angle (°)'], d.angles_deg.map((a, i) => [String(i + 1), num(a, 3)])));
      else if (d.axes_deg) parts.push(stTable(['#', 'Retardance 1 (°)', 'Retardance 2 (°)'], (d.retardances_deg || []).map((q, i) => [String(i + 1), num(q[0], 2), num(q[1], 2)])), h('p', { class: 'hint' }, 'Fast axes ' + d.axes_deg.map((a) => num(a, 2) + '°').join(', ') + '.'));
      else parts.push(h('p', { class: 'hint' }, d.measurements + ' measurements, the second retarder turning ' + fmtv(d.ratio, 0) + '× as fast as the first.'));
      parts.push(h('p', { class: 'hint', style: 'margin-top:8px' }, 'Variance of each recovered ' + (d.variance.length === 16 ? 'Mueller element' : 'Stokes parameter') + ' for unit intensity noise: ' + d.variance.map((v) => fmtv(v, 2)).join(', ') + '.'));
      if (s.calErr) parts.push(h('p', { class: 'hint', style: 'color:var(--bad)' }, s.calErr));
      if (s.cal) parts.push(h('div', { class: 'subh', style: 'margin-top:8px' }, 'Calibration demo'), stTable(['Parameter', 'True', 'Fitted', '± 1σ'], s.cal.res.parameters.map((p) => [p.name.replace(/_deg$/, ' (°)').replace(/_/g, ' '), fmtv(s.cal.truth[p.name], 4), fmtv(p.value, 4), fmtv(p.sigma, 4)])));
      return h('div', null, ...parts);
    },
  };
  async function pmCalibrate(s) {
    const truth = { retardance1_deg: s.ret - 3.6, retardance2_deg: s.ret2 + 2.1, offset1_deg: 1.3, offset2_deg: -0.7, analyzer_deg: 0.4, source_intensity: 1 };
    const sys = Object.assign({}, truth); delete sys.source_intensity;
    const samples = [{ sample: 'air' }, { sample: { polarizer_deg: 0 } }, { sample: { polarizer_deg: 45 } }, { sample: { retarder: { retardance_deg: 90, axis_deg: 30 } } }];
    const sim = await runAsync({ cmd: 'polarimeter', mode: 'simulate', type: 'drr', n: s.n, system: sys, samples, noise: 0.001, seed: 8 });
    if (sim.error) { s.calErr = sim.error; s.redraw && s.redraw(); return; }
    const cal = await runAsync({ cmd: 'polarimeter', mode: 'calibrate', type: 'drr', n: s.n, data: sim.data, system: { retardance1_deg: s.ret, retardance2_deg: s.ret2 } });
    if (cal.error) { s.calErr = cal.error; s.cal = null; } else { s.calErr = null; s.cal = { truth, res: cal }; }
    s.redraw && s.redraw();
  }

  // ── form birefringence and geometric-phase elements ──
  const ST_FB = {
    formT: 'Grating',
    hint: 'A lamellar grating far below the wavelength acts as a uniaxial crystal (axis across the ridges): zeroth- and second-order effective-medium theory, and Rytov’s exact fundamental Bloch mode. Retardance of a layer of the given depth; a geometric-phase (Pancharatnam–Berry) element made of it converts circular light with efficiency sin²(δ/2).',
    defaults: () => ({ ridge: 'N-BK7', groove: '1', fill: 0.5, period: 0.2, depth: 1, wmin: 400, wmax: 1000, model: 'rytov', show: 'n' }),
    seg: (s, rd) => select('', s.show, [['n', 'Effective indices'], ['ret', 'Retardance of the layer'], ['pb', 'Geometric-phase efficiency']], (x) => { s.show = x; rd(true); }, 'fb-show'),
    form: (s, re) => [
      field('Ridge (index or catalog name)', s.ridge, (x) => { s.ridge = String(x || 'N-BK7'); re(); }, { id: 'fb-ridge', text: true }),
      field('Groove (index or name)', s.groove, (x) => { s.groove = String(x || '1'); re(); }, { id: 'fb-groove', text: true }),
      field('Fill factor', s.fill, (x) => { s.fill = numOr(x, 0.5); re(); }, { id: 'fb-fill' }),
      field('Period (µm)', s.period, (x) => { s.period = numOr(x, 0.2); re(); }, { id: 'fb-per' }),
      field('Depth (µm)', s.depth, (x) => { s.depth = numOr(x, 1); re(); }, { id: 'fb-depth' }),
      field('From (nm)', s.wmin, (x) => { s.wmin = numOr(x, 400); re(); }, { id: 'fb-wmin' }), field('To (nm)', s.wmax, (x) => { s.wmax = numOr(x, 1000); re(); }, { id: 'fb-wmax' }),
      select('Model', s.model, [['rytov', 'Rytov (exact, lamellar)'], ['emt2', 'Second-order EMT'], ['emt0', 'Zeroth-order EMT']], (x) => { s.model = x; re(); }, 'fb-model')],
    req: (s) => {
      const lo = Math.min(s.wmin, s.wmax), hi = Math.max(s.wmin, s.wmax);
      return { cmd: 'form_birefringence', ridge: matArg(s.ridge), groove: matArg(s.groove), fill: s.fill, period_um: s.period, depth_um: s.depth, model: s.model, wavelengths: linspace(lo / 1000, hi / 1000, 61), wl: state.wl / 1000 };
    },
    draw: (cv, s) => {
      const r = s.res.rows, x = r.map((q) => q.wl * 1000), [c1, c2, c3] = stC();
      if (s.show === 'ret') { lineChart(cv, { x, xlabel: 'Wavelength (nm)', ymin: 0, series: [{ name: 'retardance (°)', y: r.map((q) => q.retardance_deg), color: c1 }] }); return; }
      if (s.show === 'pb') { lineChart(cv, { x, xlabel: 'Wavelength (nm)', ymin: 0, ymax: 1, series: [{ name: 'conversion efficiency', y: r.map((q) => q.pb_efficiency), color: c1 }] }); return; }
      lineChart(cv, { x, xlabel: 'Wavelength (nm)', series: [{ name: 'n_TE', y: r.map((q) => q.n_te), color: c1 }, { name: 'n_TM', y: r.map((q) => q.n_tm), color: c2 }, { name: 'n_TE, EMT0', y: r.map((q) => q.emt0[0]), color: c3, dash: [4, 3] }, { name: 'n_TM, EMT0', y: r.map((q) => q.emt0[1]), color: c3, dash: [1, 3] }] });
    },
    legend: (s) => (s.show === 'n' ? stLegend([['n_TE (E along ridges)', stC()[0]], ['n_TM', stC()[1]], ['zeroth-order EMT', stC()[2], true]]) : []),
    tiles: (s) => {
      const r = s.res;
      return [tile('Δn at ' + num(r.wl * 1000, 0) + ' nm', fmtv(r.delta_n_at_wl, 5), r.model), tile('Quarter-wave depth', fmtv(r.quarter_wave_depth_um, 3), 'µm'), tile('Half-wave depth', fmtv(r.half_wave_depth_um, 3), 'µm, for a geometric-phase element'),
        tile('Zeroth order only', r.rows.every((q) => q.zero_order) ? 'yes' : 'not everywhere', 'Λ below λ/n everywhere in the band')];
    },
    subT: (s) => (s.res && s.res.warnings && s.res.warnings.length ? 'Results · ' + s.res.warnings[0] : 'Results'),
    table: (s) => stTable(['λ (nm)', 'n_TE', 'n_TM', 'Δn', 'δ (°)', 'PB eff.', 'Λ/λ'], s.res.rows.filter((_, i) => i % 3 === 0).map((q) => [num(q.wl * 1000, 1), fmtv(q.n_te, 5), fmtv(q.n_tm, 5), fmtv(q.delta_n, 5), fmtv(q.retardance_deg, 2), fmtv(q.pb_efficiency, 4), fmtv(q.period_over_wavelength, 3)])),
  };

  // ── Mueller imaging maps ──
  const MM_Q = [['retardance', 'Retardance', 'deg'], ['fast_axis_deg', 'Fast axis', 'deg'], ['diattenuation', 'Diattenuation', ''], ['depolarization_index', 'Depolarization index', ''], ['negativity', 'Coherency check (negativity)', '']];
  function mmDemoPoints() {
    // a stressed window: radial stress birefringence (∝ r²) plus a little wedge, on a 21 × 21 grid inside 10 mm
    const pts = [];
    for (let i = 0; i < 21; i++) for (let j = 0; j < 21; j++) {
      const x = -10 + i, y = -10 + j, r2 = (x * x + y * y) / 100; if (r2 > 1) continue;
      const g = (28 * r2 + 4 * x / 10 + 1.5) * Math.PI / 180, th = Math.atan2(y, x), c2 = Math.cos(2 * th), s2 = Math.sin(2 * th), cg = Math.cos(g), sg = Math.sin(g);
      pts.push({ x, y, wavelength_nm: 633, mueller: [[1, 0, 0, 0], [0, c2 * c2 + s2 * s2 * cg, c2 * s2 * (1 - cg), -s2 * sg], [0, c2 * s2 * (1 - cg), s2 * s2 + c2 * c2 * cg, c2 * sg], [0, s2 * sg, -c2 * sg, cg]] });
    }
    return pts;
  }
  const ST_MM = {
    formT: 'Map data',
    hint: 'Each point is decomposed (Lu–Chipman); the retardance vector is fitted with Fringe Zernike terms, so a stress pattern reads as defocus and astigmatism. Load an imaging-polarimeter export with x and y columns (mm) and M11 … M44, or use the stressed-window example.',
    defaults: () => ({ src: 'demo', text: '', name: '', q: 'retardance', terms: 15, glyph: true }),
    seg: (s, rd) => select('', s.q, MM_Q.map((q) => [q[0], q[1]]), (x) => { s.q = x; rd(true); }, 'mm-q'),
    form: (s, re) => [
      select('Data', s.src, [['demo', 'Stressed window (example)']].concat(s.text ? [['file', 'Your data: ' + s.name]] : []), (x) => { s.src = x; re(); }, 'mm-src'),
      h('label', { class: 'f' }, 'Your file', h('button', { class: 'btn', type: 'button', id: 'mm-open', onclick: () => readBinaryFile('.csv,.txt,.tsv,.dat,text/plain', (buf, name) => { s.text = decodeText(buf); s.name = name; s.src = 'file'; re(true); }) }, 'Open…')),
      select('Zernike terms', String(s.terms), [['4', '4'], ['9', '9'], ['15', '15'], ['25', '25'], ['37', '37']], (x) => { s.terms = +x; re(); }, 'mm-terms'),
      chk('Fast-axis lines', s.glyph, (v) => { s.glyph = v; re(true); }, 'mm-glyph')],
    req: (s) => (s.src === 'file' && s.text ? { cmd: 'mueller_data', mode: 'map', text: s.text, terms: s.terms } : { cmd: 'mueller_data', mode: 'map', points: mmDemoPoints(), terms: s.terms }),
    draw: (cv, s) => {
      const r = s.res, q = MM_Q.find((x) => x[0] === s.q) || MM_Q[0], grid = r.maps[q[0]];
      if (!grid) { stMessage(cv, 'This map is not available for the data.'); return; }
      heatMap(cv, grid, { xs: r.x, ys: r.y, label: q[1], unit: q[2] === 'deg' ? '°' : '', dec: q[2] === 'deg' ? 2 : 4, xlabel: 'x (mm)', glyph: s.glyph && (s.q === 'retardance' || s.q === 'fast_axis_deg') && r.maps.fast_axis_deg ? (ix, iy) => (r.maps.fast_axis_deg[iy] ? r.maps.fast_axis_deg[iy][ix] : null) : null });
    },
    tiles: (s) => {
      const r = s.res, st = r.retardance_stats || {};
      return [tile('Points', String(r.n_points), r.physical + ' physical'), tile('Mean retardance', fmtv(st.mean, 3), '°, PV ' + fmtv(st.pv, 3) + '°'), tile('Largest', fmtv(st.max, 3), '°'),
        tile('Mean fast axis', st.mean_fast_axis_deg === null || st.mean_fast_axis_deg === undefined ? '—' : fmtv(st.mean_fast_axis_deg, 2), st.mean_fast_axis_deg === null ? 'no common direction' : '°')];
    },
    subT: () => 'Zernike fit of the retardance vector (degrees)',
    table: (s) => {
      const f = s.res.fit;
      if (!f || !Array.isArray(f.terms)) return h('p', { class: 'hint' }, 'No fit.');
      return h('div', null, stTable(['Term', 'cos 2θ part', 'sin 2θ part', 'Magnitude'], f.terms.map((t) => ['Z' + t.j + ' ' + t.name, fmtv(t.c_cos, 4), fmtv(t.c_sin, 4), fmtv(t.magnitude, 4)])),
        h('p', { class: 'hint', style: 'margin-top:6px' }, 'Center (' + num(f.centre[0], 2) + ', ' + num(f.centre[1], 2) + ') mm, radius ' + num(f.radius, 2) + ' mm. Residual RMS ' + f.residual_rms.map((v) => fmtv(v, 4)).join(', ') + '°.'));
    },
  };

  // ── fit the whole design to measured Mueller matrices ──
  function designPaths() {
    let p; try { p = prescription(); } catch (e) { return []; }
    const out = [];
    p.rows.forEach((r, i) => {
      const nm = (i + 1) + ' ' + (state.rows[i] && state.rows[i].name ? state.rows[i].name : '');
      if (i < p.rows.length - 1) out.push(['rows/' + i + '/thickness', 'S' + nm + ': thickness (mm)']);
      if (typeof r.radius === 'number') out.push(['rows/' + i + '/radius', 'S' + nm + ': radius (mm)']);
      out.push(['rows/' + i + '/tilt/0', 'S' + nm + ': tilt about x (°)'], ['rows/' + i + '/tilt/1', 'S' + nm + ': tilt about y (°)']);
      const items = r.coating && Array.isArray(r.coating.items) ? r.coating.items : [];
      items.forEach((it, k) => { const L = it && it.Layer; if (L && L.thickness && typeof L.thickness.Nm === 'number') out.push(['rows/' + i + '/coating/items/' + k + '/Layer/thickness/Nm', 'S' + nm + ': ' + (r.coating.name || 'coating') + ' layer ' + (k + 1) + ' (nm)']); });
      if (r.crystal && Array.isArray(r.crystal.euler)) out.push(['rows/' + i + '/crystal/euler/0', 'S' + nm + ': crystal angle φ (°)']);
    });
    return out;
  }
  const pathGetUi = (o, path) => path.split('/').reduce((a, k) => (a === null || a === undefined ? undefined : a[/^\d+$/.test(k) ? +k : k]), o);
  function pathSetUi(o, path, v) { const ks = path.split('/'); let a = o; for (let i = 0; i < ks.length - 1; i++) a = a[/^\d+$/.test(ks[i]) ? +ks[i] : ks[i]]; a[ks[ks.length - 1]] = v; }
  const ST_MF = {
    formT: 'Variables and measurements',
    hint: 'Every point is the chief ray of the current design traced at that angle of incidence (polarization ray tracing through coatings and crystals), normalized to m₀₀, and the ticked prescription values are fitted by Levenberg–Marquardt with 1σ uncertainties. The demo simulates noisy measurements of the design with each variable offset by the amount given, then fits them back. The normalized Mueller matrix of a lens near normal incidence carries little information; mirrors, crystals, and oblique coatings are well determined.',
    defaults: () => {
      let m = 0; try { m = Math.max(...(state.fields || []).map((f) => Math.hypot(f[0] || 0, f[1] || 0))); } catch (e) { m = 0; }
      if (!(m > 0) || state.src.kind !== 'collimated') m = 2;
      const a = [-m, -m / 2, 0, m / 2, m].map((x) => +x.toPrecision(3));
      return { vars: [], src: 'sim', offset: 5, noise: 0.0005, aoi: a.join(', '), plane: 90, el: '1,1', truth: null };
    },
    seg: (s, rd) => select('', s.el, [['1,1', 'm₁₁'], ['1,2', 'm₁₂'], ['2,2', 'm₂₂'], ['2,3', 'm₂₃'], ['3,3', 'm₃₃'], ['0,1', 'm₀₁']], (x) => { s.el = x; rd(true); }, 'mf-el'),
    form: (s, re) => {
      const all = designPaths();
      s.vars = s.vars.filter((v) => all.some((p) => p[0] === v));
      if (!s.vars.length) { const c = all.find((p) => /coating/.test(p[0])) || all.find((p) => /thickness$/.test(p[0])); if (c) s.vars = [c[0]]; }
      const sorted = all.filter((p) => s.vars.includes(p[0])).concat(all.filter((p) => !s.vars.includes(p[0])));
      const box = h('div', { class: 'rtable', style: 'grid-column:1/-1;max-height:150px;overflow:auto' }, h('table', null, h('tbody', null, sorted.map(([p, lab]) => h('tr', null, h('td', { style: 'text-align:left' }, chk(lab, s.vars.includes(p), (v) => { s.vars = s.vars.filter((x) => x !== p); if (v) s.vars.push(p); re(); }, 'mf-' + p.replace(/\W/g, '_'))))))));
      return [h('div', { class: 'subh', style: 'grid-column:1/-1' }, 'Fit these values'), box,
        select('Measurements', s.src, [['sim', 'Simulated from this design (demo)']].concat(pol.md.text ? [['meas', 'The data in “Measured Mueller data”']] : []), (x) => { s.src = x; re(); }, 'mf-src'),
        s.src === 'sim' ? field('Offset of the truth (%)', s.offset, (x) => { s.offset = numOr(x, 5); re(); }, { id: 'mf-off' }) : null,
        s.src === 'sim' ? field('Noise (Mueller units)', s.noise, (x) => { s.noise = Math.max(0, numOr(x, 0.0005)); re(); }, { id: 'mf-noise' }) : null,
        s.src === 'sim' ? field('Angles of incidence (°)', s.aoi, (x) => { s.aoi = String(x || '0'); re(); }, { id: 'mf-aoi', text: true }) : null,
        s.src === 'sim' ? field('Plane of incidence (°)', s.plane, (x) => { s.plane = numOr(x, 90); re(); }, { id: 'mf-plane' }) : null,
        s.res && s.res.prescription ? btnF('Apply the fitted values', () => mfApply(s), 'mf-apply') : null];
    },
    req: (s) => {
      if (!s.vars.length) throw new Error('Tick at least one value to fit.');
      const base = traceReq('mueller_data', {}); base.mode = 'fit_design'; base.source = Object.assign({}, base.source, { fields: [[0, 0]] }); delete base.wavelengths;
      base.variables = s.vars.map((p) => ({ path: p }));
      if (s.src === 'meas' && pol.md.text) { base.text = pol.md.text; return base; }
      // simulate the measurements synchronously (cheap: one chief ray per point)
      const p = clone(base.prescription), truth = {};
      for (const v of s.vars) { const x = pathGetUi(p, v); if (typeof x !== 'number') throw new Error(v + ' is not a number in this design'); const t = x === 0 ? s.offset / 100 : x * (1 + s.offset / 100); pathSetUi(p, v, t); truth[v] = t; }
      const pts = parseList(s.aoi).map((a) => ({ aoi_deg: a, plane_deg: s.plane, wavelength_nm: state.wl }));
      if (!pts.length) throw new Error('Give at least one angle of incidence.');
      const sim = call(Object.assign({}, base, { mode: 'simulate_design', prescription: p, points: pts, noise: s.noise, seed: 7 }));
      if (sim.error) throw new Error(sim.error);
      s.truth = truth;
      base.points = sim.points.map((q) => ({ mueller: q.mueller, aoi_deg: q.aoi_deg, plane_deg: q.plane_deg, wavelength_nm: q.wavelength_nm }));
      return base;
    },
    draw: (cv, s) => {
      const r = s.res, [i, j] = s.el.split(',').map(Number), X = r.points.map((p, k) => (typeof p.aoi_deg === 'number' ? (Math.abs(((p.plane_deg || 0) - s.plane) % 360) > 90 && Math.abs(((p.plane_deg || 0) - s.plane) % 360) < 270 ? -p.aoi_deg : p.aoi_deg) : k));
      const ord = X.map((x, k) => k).sort((a, b) => X[a] - X[b]);
      lineChart(cv, { x: ord.map((k) => X[k]), xlabel: 'Angle of incidence (°)', series: [{ name: 'measured', y: ord.map((k) => r.points[k].mueller[i][j] / r.points[k].mueller[0][0]), color: stC()[1], dash: [2, 3] }, { name: 'fitted model', y: ord.map((k) => { const md = r.points[k].model, M = md && (md.mueller || md); return M && M[i] ? M[i][j] / (M[0][0] || 1) : NaN; }), color: stC()[0] }] });
    },
    legend: () => stLegend([['measured', stC()[1], true], ['fitted design', stC()[0]]]),
    tiles: (s) => [tile('Residual', fmtv(s.res.rms_residual, 5), 'RMS, was ' + fmtv(s.res.rms_residual_start, 5)), tile('Points', String(s.res.n_points), s.res.n_residuals + ' residuals'),
      ...s.res.parameters.slice(0, 2).map((p) => tile((designPaths().find((q) => q[0] === p.path) || [0, p.path])[1].replace(/^S\d+ ?[^:]*: /, ''), fmtv(p.value, 4), typeof p.sigma === 'number' && Math.abs(p.sigma) > 0.3 * Math.abs(p.value) ? '± ' + fmtv(p.sigma, 3) + ': poorly determined by these data' : '± ' + fmtv(p.sigma, 4)))],
    subT: () => 'Fitted values',
    table: (s) => stTable(['Value', 'Start', 'Fitted', '± 1σ'].concat(s.src === 'sim' && s.truth ? ['True'] : []), s.res.parameters.map((p) => [(designPaths().find((q) => q[0] === p.path) || [0, p.path])[1], fmtv(p.start, 5), fmtv(p.value, 5), fmtv(p.sigma, 5)].concat(s.src === 'sim' && s.truth ? [fmtv(s.truth[p.path], 5)] : []))),
  };
  function mfApply(s) {
    if (!s.res || !s.res.prescription) return;
    snapshot('Before fitting to measurements', true);
    const keep = state.versions, st = stateFromImport({ prescription: s.res.prescription, wl: state.wl / 1000, wavelengths: state.wls.map((w) => w / 1000), source: sourceWire() });
    st.versions = keep; st.requirements = state.requirements; st.comments = state.comments; st.notebook = state.notebook;
    adopt(st, 'Fitted values applied (the previous design is in the version history)');
  }

  // ── thermal sweep ──
  const ST_TH = {
    formT: 'Temperatures and mount',
    hint: 'Every glass with thermal data takes the Schott dn/dT model and expands with its own α; air spaces follow the mount. Focus change is how far the least-squares best focus (all fields) moves from where it is at the reference temperature. Mount stress is a radial r² birefringence (nm/cm at the rim) growing with |ΔT|, from a mount model or a measurement.',
    defaults: () => ({ from: -20, to: 60, steps: 8, ref: 20, mount: '23.6', msRow: -1, ms: 0.2, show: 'focus' }),
    seg: (s, rd) => select('', s.show, [['focus', 'Focus change and depth of focus'], ['efl', 'Focal length'], ['spot', 'RMS spot'], ['ret', 'Peak retardance (with mount stress)']], (x) => { s.show = x; rd(true); }, 'th-show'),
    form: (s, re) => [
      field('From (°C)', s.from, (x) => { s.from = numOr(x, -20); re(); }, { id: 'th-from' }), field('To (°C)', s.to, (x) => { s.to = numOr(x, 60); re(); }, { id: 'th-to' }),
      select('Steps', String(s.steps), [['4', '4'], ['8', '8'], ['16', '16']], (x) => { s.steps = +x; re(); }, 'th-steps'),
      field('Reference (°C)', s.ref, (x) => { s.ref = numOr(x, 20); re(); }, { id: 'th-ref' }),
      select('Mount', s.mount, [['23.6', 'Aluminum (23.6 ppm/K)'], ['17.3', 'Stainless steel (17.3)'], ['8.6', 'Titanium (8.6)'], ['1.2', 'Invar (1.2)'], ['0', 'No expansion']], (x) => { s.mount = x; re(); }, 'th-mount'),
      select('Mount stress on', String(s.msRow), [['-1', 'None']].concat(state.rows.slice(0, -1).map((r, i) => [String(i), 'Surface ' + (i + 1) + (r.name ? ' ' + r.name : '')])), (x) => { s.msRow = +x; re(); }, 'th-msrow'),
      s.msRow >= 0 ? field('Stress (nm/cm per K)', s.ms, (x) => { s.ms = numOr(x, 0.2); re(); }, { id: 'th-ms' }) : null],
    req: (s) => {
      const r = traceReq('thermal_sweep', { n: 7 }); delete r.wavelengths;
      Object.assign(r, { from_c: s.from, to_c: s.to, steps: s.steps, reference_c: s.ref, mount_cte: +s.mount * 1e-6, pupil_n: 9 });
      if (s.msRow >= 0) r.mount_stress = [{ row: s.msRow, nm_per_cm_per_k: s.ms }];
      return r;
    },
    draw: (cv, s) => {
      const r = s.res, T = r.rows.map((q) => q.temperature_c), [c1, c2] = stC(), dof = r.summary.depth_of_focus_mm;
      if (s.show === 'efl') { lineChart(cv, { x: T, xlabel: 'Temperature (°C)', series: [{ name: 'EFL (mm)', y: r.rows.map((q) => numOr(q.efl, NaN)), color: c1 }] }); return; }
      if (s.show === 'spot') { lineChart(cv, { x: T, xlabel: 'Temperature (°C)', ymin: 0, series: [{ name: 'at the image plane (µm)', y: r.rows.map((q) => numOr(q.rms_spot, NaN) * 1000), color: c1 }, { name: 'refocused (µm)', y: r.rows.map((q) => numOr(q.rms_spot_refocused, NaN) * 1000), color: c2, dash: [4, 3] }] }); return; }
      if (s.show === 'ret') { if (!r.rows.some((q) => typeof q.retardance_max_deg === 'number')) { stMessage(cv, 'Choose a surface for mount stress to see the retardance it causes.'); return; } lineChart(cv, { x: T, xlabel: 'Temperature (°C)', ymin: 0, series: [{ name: 'peak retardance (°)', y: r.rows.map((q) => numOr(q.retardance_max_deg, NaN)), color: c1 }, { name: 'RMS (°)', y: r.rows.map((q) => numOr(q.retardance_rms_deg, NaN)), color: c2, dash: [4, 3] }] }); return; }
      const y = r.rows.map((q) => numOr(q.focus_change, NaN) * 1000), m = Math.max(...y.filter(Number.isFinite).map(Math.abs), Number.isFinite(dof) ? dof * 1000 * 1.2 : 1);
      lineChart(cv, { x: T, xlabel: 'Temperature (°C)', ymin: -m * 1.1, ymax: m * 1.1, series: [{ name: 'focus change (µm)', y, color: c1 }, ...(Number.isFinite(dof) ? [{ name: '+ depth of focus', y: T.map(() => dof * 1000), color: css('--mute'), dash: [3, 3] }, { name: '− depth of focus', y: T.map(() => -dof * 1000), color: css('--mute'), dash: [3, 3] }] : [])] });
    },
    legend: (s) => (s.show === 'focus' ? stLegend([['best focus, from its place at the reference', stC()[0]], ['±λ/(2NA²)', css('--mute'), true]]) : s.show === 'spot' ? stLegend([['fixed image plane', stC()[0]], ['refocused', stC()[1], true]]) : []),
    tiles: (s) => {
      const m = s.res.summary;
      return [tile('Focus drift', fmtv(m.focus_um_per_k, 3), 'µm/K'), tile('EFL drift', fmtv(m.efl_ppm_per_k, 2), 'ppm/K'), tile('Largest focus change', fmtv(m.max_focus_shift_mm * 1000, 1), 'µm, depth of focus ±' + fmtv(m.depth_of_focus_mm * 1000, 1)),
        tile('Passively athermal', m.athermal ? 'yes' : 'no', m.athermal ? 'focus stays within the depth of focus' : 'refocus or change the mount'), m.retardance_max_deg !== undefined ? tile('Peak retardance', fmtv(m.retardance_max_deg, 3), '°, over the range') : null].filter(Boolean);
    },
    subT: (s) => (s.res && s.res.warnings.length ? s.res.warnings[0] : 'At each temperature'),
    table: (s) => stTable(['T (°C)', 'EFL (mm)', 'BFL (mm)', 'Focus change (µm)', 'RMS (µm)', 'Refocused (µm)'].concat(s.res.rows.some((q) => 'retardance_max_deg' in q) ? ['Peak ret. (°)'] : []),
      s.res.rows.map((q) => [num(q.temperature_c, 1), fmtv(q.efl, 4), fmtv(q.bfl, 4), fmtv(numOr(q.focus_change, NaN) * 1000, 2), fmtv(numOr(q.rms_spot, NaN) * 1000, 2), fmtv(numOr(q.rms_spot_refocused, NaN) * 1000, 2)].concat('retardance_max_deg' in q ? [fmtv(q.retardance_max_deg, 4)] : []))),
  };

  // ── laser ghost focus ──
  const ST_GF = {
    formT: 'Laser',
    hint: 'Gaussian beam (1/e² radius, M²) carried through every two-surface ghost by paraxial ABCD matrices. Peak fluence of a ghost = R₁R₂ × (w_in/w_waist)² × the input peak; reflectances from each surface’s coating at normal incidence, else uncoated Fresnel. A ghost focusing inside glass risks bulk damage.',
    defaults: () => ({ wl: 1064, w: 1, m2: 1, wz: 0, kind: 'pulse', e: 10, p: 5, lidt: 10, sel: 0 }),
    form: (s, re) => [
      field('Wavelength (nm)', s.wl, (x) => { s.wl = numOr(x, 1064); re(); }, { id: 'gf-wl' }),
      field('Beam radius 1/e² (mm)', s.w, (x) => { s.w = Math.max(1e-3, numOr(x, 1)); re(); }, { id: 'gf-w' }),
      field('M²', s.m2, (x) => { s.m2 = Math.max(1, numOr(x, 1)); re(); }, { id: 'gf-m2' }),
      field('Waist before the first surface (mm)', s.wz, (x) => { s.wz = numOr(x, 0); re(); }, { id: 'gf-wz' }),
      select('Laser', s.kind, [['pulse', 'Pulsed (fluence, J/cm²)'], ['cw', 'Continuous (irradiance, W/cm²)']], (x) => { s.kind = x; s.lidt = x === 'pulse' ? 10 : 1e6; re(); }, 'gf-kind'),
      s.kind === 'pulse' ? field('Pulse energy (mJ)', s.e, (x) => { s.e = Math.max(0, numOr(x, 10)); re(); }, { id: 'gf-e' }) : field('Power (W)', s.p, (x) => { s.p = Math.max(0, numOr(x, 5)); re(); }, { id: 'gf-p' }),
      field(s.kind === 'pulse' ? 'Damage threshold (J/cm²)' : 'Damage threshold (W/cm²)', s.lidt, (x) => { s.lidt = Math.max(0, numOr(x, 10)); re(); }, { id: 'gf-lidt' })],
    req: (s) => {
      const r = { cmd: 'ghost_focus', prescription: prescription(), wl: s.wl / 1000, beam: { radius_mm: s.w, m2: s.m2, waist_z: -s.wz }, laser: s.kind === 'pulse' ? { energy_j: s.e / 1000, lidt: s.lidt } : { power_w: s.p, lidt: s.lidt } };
      return r;
    },
    draw: (cv, s) => {
      const r = s.res, g0 = r.ghosts[Math.min(s.sel, r.ghosts.length - 1)];
      if (!g0) { stMessage(cv, 'No two-reflection ghosts: every surface has zero reflectance.'); return; }
      const bars = r.ghosts.slice(0, 12);
      cv._spec = null; cv._draw = null;
      const { g, w, h: hh } = fitCanvas(cv), ml = 150, mr = 60, mt = 14, rowH = Math.min(28, (hh - mt - 30) / Math.max(1, bars.length));
      const vals = bars.map((q) => Math.log10(Math.max(1e-30, q.damage_margin !== undefined ? q.damage_margin : 1 / q.relative_peak_fluence)));
      const lo = Math.min(-1, Math.floor(Math.min(...vals) - 0.25)), hi = Math.max(2, ...vals), px = (v) => ml + (v - lo) / (hi - lo) * (w - ml - mr);
      g.font = '12px ' + css('--body'); g.textBaseline = 'middle';
      g.strokeStyle = css('--line'); g.lineWidth = 1;
      for (let v = Math.ceil(lo); v <= hi; v++) { g.beginPath(); g.moveTo(px(v), mt); g.lineTo(px(v), mt + rowH * bars.length); g.stroke(); g.fillStyle = css('--mute'); g.textAlign = 'center'; g.fillText(v === 0 ? '1×' : '10' + (v < 0 ? '⁻' : '') + '¹²³⁴⁵⁶⁷⁸⁹'.charAt(Math.min(9, Math.abs(v)) - 1), px(v), mt + rowH * bars.length + 12); }
      g.strokeStyle = css('--bad'); g.lineWidth = 1.5; g.beginPath(); g.moveTo(px(0), mt - 4); g.lineTo(px(0), mt + rowH * bars.length + 2); g.stroke();
      bars.forEach((q, i) => {
        const y = mt + i * rowH + rowH / 2, v = vals[i], bad = v < 0, sel = i === s.sel;
        g.fillStyle = sel ? css('--ink') : css('--ink2'); g.textAlign = 'right'; g.fillText(q.label + (q.focus && q.focus.inside_glass ? ' ●' : ''), ml - 8, y);
        g.fillStyle = bad ? css('--bad') : stC()[0]; g.globalAlpha = sel ? 1 : 0.75; g.fillRect(px(lo), y - rowH * 0.32, px(v) - px(lo), rowH * 0.64); g.globalAlpha = 1;
        g.fillStyle = css('--ink2'); g.textAlign = 'left'; g.fillText(q.damage_margin !== undefined ? num(q.damage_margin, q.damage_margin < 10 ? 2 : 0) + '×' : '', px(v) + 5, y);
      });
      g.fillStyle = css('--mute'); g.textAlign = 'center'; g.fillText('Damage margin (threshold ÷ ghost peak), log scale; ● focuses inside glass', (ml + w - mr) / 2, hh - 8);
    },
    tiles: (s) => {
      const r = s.res, worst = r.ghosts[0];
      return [tile('Ghosts', String(r.ghosts.length), 'two-reflection paths'), tile('Worst margin', fmtv(r.worst_margin, 2), r.worst_margin !== null && r.worst_margin < 1 ? '× — exceeds the threshold' : '× threshold ÷ peak'),
        tile('Input peak', fmtv(r.input_peak, 3), r.unit || ''), worst ? tile('Brightest ghost', fmtv(worst.concentration, 0) + '×', 'concentration of ' + worst.label + ', ' + (worst.focus && worst.focus.inside_glass ? 'inside ' + worst.focus.medium : 'in ' + (worst.focus ? worst.focus.medium : '—'))) : null].filter(Boolean);
    },
    subT: (s) => (s.res && s.res.warnings.length ? s.res.warnings.length + ' warning' + (s.res.warnings.length > 1 ? 's' : '') + ': ' + s.res.warnings[0] : 'Ghosts, brightest first'),
    table: (s) => stTable(['Ghost', 'R₁R₂', 'Waist (µm)', 'Where', 'Peak', 'Margin'], s.res.ghosts.map((q) => [q.label, fmtv(q.power_fraction, 7), fmtv(q.min_radius_mm * 1000, 2),
      q.focus ? (q.focus.on_image ? 'at the image' : (q.focus.inside_glass ? 'inside ' : 'in ') + q.focus.medium + ', ' + num(q.focus.distance_mm, 2) + ' mm from S' + (q.focus.surface + 1)) : '—', fmtv(q.peak_fluence, 4), fmtv(q.damage_margin, 2)]), (i) => { s.sel = i; s.redraw && s.redraw(); }, s.sel),
  };

  // ── requirements and metrics ──
  const MET_CAT = [['efl_mm', 'Effective focal length', 'mm'], ['bfl_mm', 'Back focal length', 'mm'], ['f_number', 'Working f-number', ''], ['total_track_mm', 'Total track', 'mm'], ['rms_spot_um', 'RMS spot (mean over fields)', 'µm'], ['max_rms_spot_um', 'RMS spot (worst field)', 'µm'],
    ['rms_spot_refocused_um', 'RMS spot at best focus', 'µm'], ['best_focus_shift_mm', 'Best-focus shift', 'mm'], ['airy_radius_um', 'Airy radius', 'µm'], ['spot_to_airy', 'Worst RMS spot / Airy radius', ''], ['transmission', 'Rays through / launched', ''],
    ['distortion_pct', 'Distortion (worst field)', '%'], ['wavefront_rms_waves', 'RMS wavefront (first field)', 'waves'], ['strehl', 'Strehl (first field)', ''], ['wavefront_rms_worst_waves', 'RMS wavefront (worst field)', 'waves'], ['strehl_worst', 'Strehl (worst field)', ''], ['mtf', 'MTF at a frequency (worst field)', ''],
    ['retardance_max_deg', 'Peak retardance (all fields)', '°'], ['diattenuation_max', 'Peak diattenuation (all fields)', '']];
  const reqList = () => (Array.isArray(state.requirements) ? state.requirements : (state.requirements = []));
  const reqNeedsPol = () => reqList().some((r) => r.metric === 'retardance_max_deg' || r.metric === 'diattenuation_max');
  const reqNeedsWave = () => reqList().some((r) => /^(wavefront_rms|strehl)/.test(r.metric));
  function metricsReq(extra) {
    const r = traceReq('metrics', { n: 7 }); r.polarization = reqNeedsPol(); r.wavefront = reqNeedsWave() || !!(extra && extra.wavefront);
    r.requirements = reqList().map((q) => { const o = { metric: q.metric, label: q.label || undefined }; if (q.op === 'range') { o.min = q.min; o.max = q.max; } else { o.op = q.op; o.value = q.value; if (q.op === '=') o.tol = q.tol || 0; } if (q.metric === 'mtf') o.nu = q.nu || 50; return o; });
    return Object.assign(r, extra || {});
  }
  function reqEditor(re) {
    const L = reqList(), rows = L.map((q, i) => {
      const upd = () => { save(); markDirty(); sbSpec(); re(); };
      const opSel = h('select', { id: 'rq-op-' + i, 'aria-label': 'Comparison' }, [['<=', '≤'], ['>=', '≥'], ['=', '= ±'], ['range', 'between']].map(([v, t]) => { const o = h('option', { value: v }, t); if (q.op === v) o.selected = true; return o; }));
      opSel.addEventListener('change', () => { q.op = opSel.value; if (q.op === 'range' && typeof q.min !== 'number') { q.min = q.value; q.max = q.value; } upd(); });
      const mSel = h('select', { id: 'rq-m-' + i, 'aria-label': 'Metric' }, MET_CAT.map(([v, t]) => { const o = h('option', { value: v }, t); if (q.metric === v) o.selected = true; return o; }));
      mSel.addEventListener('change', () => { q.metric = mSel.value; if (q.metric === 'mtf') { q.nu = q.nu || 50; if (q.op === '<=') Object.assign(q, { op: '>=', value: 0.3 }); } upd(); });
      const nIn = (k, ph) => { const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', style: 'width:72px;min-height:30px;padding:3px 6px', value: typeof q[k] === 'number' ? String(q[k]) : '', placeholder: ph, 'aria-label': ph });
        inp.addEventListener('change', () => { const v = Number(inp.value); if (!Number.isFinite(v) || (k === 'nu' && !(v > 0))) { toast(k === 'nu' ? 'Enter a spatial frequency above 0' : 'Enter a number'); return; } q[k] = v; upd(); }); return inp; };
      return h('tr', null, h('td', { style: 'text-align:left' }, mSel, q.metric === 'mtf' ? h('div', { style: 'margin-top:4px' }, 'at ', nIn('nu', 'cycles/mm'), ' cycles/mm') : null), h('td', null, opSel), h('td', null, q.op === 'range' ? [nIn('min', 'min'), ' … ', nIn('max', 'max')] : [nIn('value', 'value'), q.op === '=' ? [' ± ', nIn('tol', 'tol')] : null]),
        h('td', null, h('button', { class: 'btn sm danger', type: 'button', 'aria-label': 'Remove requirement', onclick: () => { L.splice(i, 1); upd(); } }, '×')));
    });
    return h('div', { style: 'grid-column:1/-1' }, rows.length ? h('div', { class: 'rtable' }, h('table', { style: 'width:100%' }, h('thead', null, h('tr', null, ['Metric', '', 'Target', ''].map((c) => h('th', null, c)))), h('tbody', null, rows))) : h('p', { class: 'hint' }, 'No requirements yet. Add one, or start from the current values.'),
      h('div', { class: 'acts', style: 'margin-top:6px' },
        h('button', { class: 'btn sm', type: 'button', id: 'rq-add', onclick: () => { L.push({ metric: 'rms_spot_um', op: '<=', value: 10 }); save(); markDirty(); sbSpec(); re(); } }, 'Add a requirement'),
        h('button', { class: 'btn sm', type: 'button', id: 'rq-seed', onclick: () => reqSeed(re) }, 'Start from the current design')));
  }
  async function reqSeed(re) {
    const r = await runAsync(metricsReq({ requirements: [], wavefront: true }));
    if (r.error) { toast(r.error); return; }
    const m = r.metrics, L = reqList(), rnd = (x) => +x.toPrecision(3);
    if (typeof m.efl_mm === 'number') L.push({ metric: 'efl_mm', op: 'range', min: rnd(m.efl_mm * 0.99), max: rnd(m.efl_mm * 1.01) });
    if (typeof m.max_rms_spot_um === 'number') L.push({ metric: 'max_rms_spot_um', op: '<=', value: rnd(m.max_rms_spot_um * 1.1) });
    if (typeof m.total_track_mm === 'number') L.push({ metric: 'total_track_mm', op: '<=', value: rnd(m.total_track_mm * 1.05) });
    if (typeof m.distortion_pct === 'number') L.push({ metric: 'distortion_pct', op: '=', value: 0, tol: rnd(Math.max(0.1, Math.abs(m.distortion_pct) * 1.2)) });
    save(); markDirty(); sbSpec(); re();
  }
  const ST_RQ = {
    formT: 'Requirements',
    hint: 'Requirements are kept in the design: they travel in shared links and saved files, appear in the design report, and are checked after every edit (status bar).',
    defaults: () => ({}),
    form: (s, re) => [reqEditor(re)],
    req: () => metricsReq({ wavefront: true }),
    draw: (cv, s) => {
      const rq = s.res.requirements;
      cv._spec = null; cv._draw = null;
      const { g, w, h: hh } = fitCanvas(cv);
      if (!rq.length) { stMessage(cv, 'Add requirements in the Requirements form to see their margins here.'); return; }
      const ml = 210, mr = 70, mt = 14, rowH = Math.min(34, (hh - mt - 26) / rq.length);
      const rel = rq.map((q) => { const ref = Math.abs(typeof q.value === 'number' ? q.value : 1) || 1; return typeof q.margin === 'number' ? Math.max(-1, Math.min(1, q.margin / Math.max(1e-12, Math.abs(q.margin) + ref * 0.25))) : null; });
      const px = (v) => ml + (v + 1) / 2 * (w - ml - mr);
      g.strokeStyle = css('--line'); g.lineWidth = 1; g.beginPath(); g.moveTo(px(0), mt - 4); g.lineTo(px(0), mt + rowH * rq.length); g.stroke();
      g.font = '12px ' + css('--body'); g.textBaseline = 'middle';
      rq.forEach((q, i) => {
        const y = mt + i * rowH + rowH / 2, v = rel[i];
        g.fillStyle = css('--ink2'); g.textAlign = 'right'; g.fillText(q.label.length > 30 ? q.label.slice(0, 29) + '…' : q.label, ml - 8, y);
        if (v === null) { g.fillStyle = css('--mute'); g.textAlign = 'left'; g.fillText('not available', px(0) + 6, y); return; }
        g.fillStyle = q.pass ? css('--good') : css('--bad'); g.fillRect(Math.min(px(0), px(v)), y - rowH * 0.3, Math.abs(px(v) - px(0)), rowH * 0.6);
        g.fillStyle = css('--ink2'); g.textAlign = 'left'; g.fillText((q.pass ? '✓ ' : '✗ ') + num(q.value, 4) + (q.unit ? ' ' + q.unit : ''), Math.max(px(0), px(v)) + 6, y);
      });
      g.fillStyle = css('--mute'); g.textAlign = 'center'; g.fillText('Margin: failing ←  0  → passing (scaled to the target)', (ml + w - mr) / 2, hh - 8);
    },
    tiles: (s) => [s.res.requirements.length ? tile('Met', s.res.passed + ' / ' + s.res.requirements.length, s.res.failed ? s.res.failed + ' failing' : 'all requirements met') : tile('Met', '—', 'no requirements set'), tile('EFL', fmtv(s.res.metrics.efl_mm, 3), 'mm'), tile('Worst RMS spot', fmtv(s.res.metrics.max_rms_spot_um, 2), 'µm'), tile('Strehl', fmtv(s.res.metrics.strehl_worst, 3), 'worst field, at ' + num(state.wl, 1) + ' nm')],
    subT: () => 'All metrics of the current design',
    table: (s) => stTable(['Metric', 'Value'], MET_CAT.filter(([k]) => k in s.res.metrics).map(([k, lab, u]) => [lab, fmtv(s.res.metrics[k], 5) + (u && typeof s.res.metrics[k] === 'number' ? ' ' + u : '')])),
  };

  // ── compare two designs ──
  function cmpSources() {
    const vs = Array.isArray(state.versions) ? state.versions : [];
    return vs.map((v, i) => [String(i), v.name + ' · ' + new Date(v.time).toLocaleString()]);
  }
  function designPrescription(d) { const saved = state; try { state = Object.assign({}, d, { versions: [] }); return prescription(); } finally { state = saved; } }
  const ST_CMP = {
    formT: 'Compare with',
    empty: 'Save the current design as a version, or open a design file, to compare with it.',
    hint: 'The current design (B) against a saved version or a design file (A): every metric with its change, the requirements for both, and what differs row by row in the prescriptions.',
    defaults: () => ({ src: '0', file: null, fileName: '' }),
    form: (s, re) => {
      const opts = cmpSources().concat(s.file ? [['file', 'File: ' + s.fileName]] : []);
      if (!opts.some((o) => o[0] === s.src)) s.src = opts.length ? opts[0][0] : '';
      return [opts.length ? select('Design A', s.src, opts, (x) => { s.src = x; re(); }, 'cmp-src') : h('p', { class: 'hint', style: 'grid-column:1/-1' }, 'No saved versions yet: save one (File → Version history), or open a design file to compare with.'),
        h('label', { class: 'f' }, 'Or a file', h('button', { class: 'btn', type: 'button', id: 'cmp-open', onclick: () => readBinaryFile('.json,.ptd,application/json', (buf, name) => { try { const d = JSON.parse(decodeText(buf)); s.file = d.rows && d.materials ? d : stateFromImport(d); s.fileName = name; s.src = 'file'; re(); } catch (e) { toast('Not a Polartrace design: ' + e.message); } }) }, 'Open…')),
        h('label', { class: 'f' }, ' ', h('button', { class: 'btn', type: 'button', id: 'cmp-snap', onclick: () => { snapshot('Compared ' + new Date().toLocaleTimeString()); s.src = '0'; re(); } }, 'Save the current design as a version'))];
    },
    req: (s) => {
      const vs = Array.isArray(state.versions) ? state.versions : [];
      const d = s.src === 'file' ? s.file : vs[+s.src] ? vs[+s.src].design : null;
      if (!d) return null;
      const m = metricsReq({ wavefront: true }), a = designPrescription(d);
      a.name = s.src === 'file' ? s.fileName : vs[+s.src].name;
      const b = prescription(); b.name = 'Current design';
      return { cmd: 'compare', a, b, wl: m.wl, source: m.source, requirements: m.requirements, polarization: m.polarization, wavefront: true };
    },
    draw: (cv, s) => {
      const rows = s.res.rows.filter((r) => typeof r.delta_pct === 'number' && Number.isFinite(r.delta_pct));
      cv._spec = null; cv._draw = null;
      const { g, w, h: hh } = fitCanvas(cv), ml = 210, mr = 70, mt = 14, rowH = Math.min(28, (hh - mt - 26) / Math.max(1, rows.length));
      if (!rows.length) { stMessage(cv, 'The two designs give the same metrics.'); return; }
      const m = Math.max(1, ...rows.map((r) => Math.abs(r.delta_pct))), px = (v) => ml + (v / m + 1) / 2 * (w - ml - mr);
      g.strokeStyle = css('--line'); g.beginPath(); g.moveTo(px(0), mt - 4); g.lineTo(px(0), mt + rowH * rows.length); g.stroke();
      g.font = '12px ' + css('--body'); g.textBaseline = 'middle';
      rows.forEach((r, i) => {
        const y = mt + i * rowH + rowH / 2;
        g.fillStyle = css('--ink2'); g.textAlign = 'right'; g.fillText(r.label, ml - 8, y);
        g.fillStyle = r.delta_pct >= 0 ? stC()[1] : stC()[0]; g.fillRect(Math.min(px(0), px(r.delta_pct)), y - rowH * 0.3, Math.abs(px(r.delta_pct) - px(0)), rowH * 0.6);
        g.fillStyle = css('--ink2'); g.textAlign = r.delta_pct >= 0 ? 'left' : 'right'; g.fillText((r.delta_pct > 0 ? '+' : '') + num(r.delta_pct, 2) + ' %', px(r.delta_pct) + (r.delta_pct >= 0 ? 5 : -5), y);
      });
      g.fillStyle = css('--mute'); g.textAlign = 'center'; g.fillText('Change from A to the current design (%)', (ml + w - mr) / 2, hh - 8);
    },
    tiles: (s) => {
      const a = s.res.a.requirements, b = s.res.b.requirements, met = (L) => L.filter((q) => q.pass === true).length;
      return [tile('Requirements met', met(a) + ' → ' + met(b), 'of ' + a.length + ', A → current'), tile('Prescription changes', String(s.res.changes.length), 'values that differ'),
        tile('Worst RMS spot', fmtv(s.res.a.metrics.max_rms_spot_um, 2) + ' → ' + fmtv(s.res.b.metrics.max_rms_spot_um, 2), 'µm'), tile('EFL', fmtv(s.res.a.metrics.efl_mm, 3) + ' → ' + fmtv(s.res.b.metrics.efl_mm, 3), 'mm')];
    },
    subT: (s) => (s.res ? 'A: ' + s.res.a.name + ' · B: current design' : 'Comparison'),
    table: (s) => {
      const f = (v) => (typeof v === 'number' ? num(v, 5) : v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v));
      return h('div', null, stTable(['Metric', 'A', 'Current', 'Δ', 'Δ %'], s.res.rows.map((r) => [r.label + (r.unit ? ' (' + r.unit + ')' : ''), fmtv(r.a, 5), fmtv(r.b, 5), fmtv(r.delta, 5), fmtv(r.delta_pct, 2)])),
        h('div', { class: 'subh', style: 'margin-top:10px' }, 'Prescription differences'),
        s.res.changes.length ? stTable(['Row', 'Field', 'A', 'Current'], s.res.changes.slice(0, 200).map((c) => [c.row === null ? 'System' : 'S' + (c.row + 1), c.field, f(c.a), f(c.b)])) : h('p', { class: 'hint' }, 'The prescriptions are identical.'));
    },
  };

  // ── polarization-tab studies ──
  const POLST = { lc: ST_LC, pmeter: ST_PM, fbire: ST_FB, mmap: ST_MM, mfit: ST_MF };
  function polSt(v) { pol.st = pol.st || {}; if (!pol.st[v]) pol.st[v] = POLST[v].defaults(); return pol.st[v]; }
  function polStudyCompute(force) { const v = pol.view, s = polSt(v); studyRun(POLST[v], s, force, () => drawPol(), $('#polStatus')); }
  function polStudyRender(v) {
    const S = POLST[v], s = polSt(v);
    s.redraw = () => drawPol();
    ['#polSpot', '#polCut'].forEach((k) => { $(k).style.display = 'none'; }); $('#polTable').style.display = ''; $('#polTable').style.padding = '10px 14px'; $('#polMap').style.touchAction = '';
    studyRender(S, s, { cv: $('#polMap'), tiles: $('#polTiles'), form: $('#polForm'), formT: $('#polFormT'), sub: $('#polSubT'), legend: $('#polLegend'), table: $('#polTable') }, (redrawOnly) => { if (redrawOnly === true) drawPol(); else polStudyCompute(false); });
  }

  // ── study tabs: Thermal & laser, Specs ──
  const STUDY_TABS = { env: { views: [['thermal', 'Thermal sweep', ST_TH], ['laser', 'Laser ghost focus', ST_GF]], view: 'thermal', st: {} }, spec: { views: [['req', 'Requirements', ST_RQ], ['cmp', 'Compare designs', ST_CMP]], view: 'req', st: {} } };
  function buildStudyTab(id) {
    const cv = h('canvas', { id: id + 'Cv', 'aria-label': 'Study chart' });
    return h('section', { class: 'tab split', id: 'tab-' + id },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', { id: id + 'View', style: 'min-width:200px;text-transform:none;letter-spacing:0' }), h('span', { id: id + 'Seg', style: 'min-width:170px;text-transform:none;letter-spacing:0' }), h('span', { class: 'status', id: id + 'Status' })), h('div', { class: 'view' }, cv)),
        h('div', { class: 'panel', style: 'flex:0.9' }, h('h2', null, h('span', { id: id + 'SubT' }, 'Results'), h('span', { class: 'legend', id: id + 'Legend', style: 'text-transform:none;letter-spacing:0;font-weight:400' })), h('div', { class: 'body', id: id + 'Table', style: 'overflow:auto' }))),
      h('div', { class: 'col' }, h('div', { class: 'tiles', id: id + 'Tiles' }),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', { id: id + 'FormT' }, ''), h('div', { class: 'body' }, h('div', { class: 'form', id: id + 'Form' }), h('p', { class: 'hint', id: id + 'Hint', style: 'margin-top:8px' })))));
  }
  function studyTabDraw(id, recompute, force) {
    if (active !== id) return;
    const T = STUDY_TABS[id], vdef = T.views.find((x) => x[0] === T.view) || T.views[0], S = vdef[2];
    if (!T.st[vdef[0]]) T.st[vdef[0]] = S.defaults();
    const s = T.st[vdef[0]], rd = () => studyTabDraw(id, false);
    s.redraw = rd;
    $('#' + id + 'View').replaceChildren(select('', T.view, T.views.map((x) => [x[0], x[1]]), (x) => { T.view = x; studyTabDraw(id, true); }, id + '-view'));
    $('#' + id + 'Seg').replaceChildren(S.seg ? S.seg(s, rd, () => studyRun(S, s, false, rd, $('#' + id + 'Status'))) : '');
    studyRender(S, s, { cv: $('#' + id + 'Cv'), tiles: $('#' + id + 'Tiles'), form: $('#' + id + 'Form'), formT: $('#' + id + 'FormT'), sub: $('#' + id + 'SubT'), legend: $('#' + id + 'Legend'), table: $('#' + id + 'Table'), hint: $('#' + id + 'Hint') },
      (redrawOnly) => (redrawOnly === true ? rd() : studyRun(S, s, false, rd, $('#' + id + 'Status'))));
    if (recompute) studyRun(S, s, !!force, rd, $('#' + id + 'Status'));
  }
  refreshers.env = () => studyTabDraw('env', true);
  refreshers.spec = () => studyTabDraw('spec', true);

  // ── requirements in the status bar: checked after every edit ──
  function sbSpec() {
    clearTimeout(sbSpec.t);
    sbSpec.t = setTimeout(async () => {
      const el = $('#sbSpec'); if (!el) return;
      const L = reqList();
      if (!L.length) { el.replaceChildren(); el.style.display = 'none'; return; }
      el.style.display = '';
      let r;
      try { r = await runAsync(metricsReq()); } catch (e) { r = { error: e.message }; }
      if (r.error) { el.replaceChildren(h('i', null, 'Specs'), '—'); el.title = r.error; return; }
      const ok = r.failed === 0;
      el.replaceChildren(h('span', { class: 'dot' + (ok ? '' : ' dirty'), style: ok ? 'background:var(--good)' : 'background:var(--bad)' }), 'Specs ' + r.passed + '/' + r.requirements.length);
      el.title = r.requirements.map((q) => (q.pass ? '✓ ' : '✗ ') + q.label + ': ' + fmtv(q.value, 4) + (q.unit ? ' ' + q.unit : '') + ' (' + q.target + ')').join('\n');
    }, 400);
  }

