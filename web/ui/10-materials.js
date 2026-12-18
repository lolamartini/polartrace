  // ═════════ MATERIALS TAB ═════════
  const mat = { skipObsolete: true, sel: 'N-BK7', from: 400, to: 1000, preview: null, db: { q: '', shelf: '', book: '', page: '', hits: null, timer: 0 } };
  // ═════════ GLASS MAP: nd against Vd for every maker's catalogue, the design's glasses, and equivalents ═════════
  // ~1,660 optical glasses from the embedded refractiveindex.info database (SCHOTT, OHARA, HIKARI, CDGM, HOYA, SUMITA, LZOS).
  // nd, Vd = (nd − 1)/(nF − nC) and PgF = (ng − nF)/(nF − nC) are evaluated once and kept in IndexedDB.
  const GM_WL = [0.4358343, 0.4861327, 0.5875618, 0.6562725]; // g, F, d, C
  const GM_MAKERS = [['SCHOTT', '--accent'], ['OHARA', '--pick'], ['HIKARI', '--third'], ['CDGM', '--w4'], ['HOYA', '--w5'], ['SUMITA', '--w6'], ['LZOS', '--mute']];
  const gm = { data: null, busy: false, prog: 0, makers: new Set(GM_MAKERS.map((m) => m[0])), q: '', sel: null, ref: '', y: 'nd', geom: null, hover: null, mode: 'disp' };
  const gmCalc = (n) => { if (!n || n.length < 4 || !n.every(Number.isFinite)) return null; const [ng, nF, nd, nC] = n, dFC = nF - nC; if (!(dFC > 0)) return null; return { nd, vd: (nd - 1) / dFC, pgf: (ng - nF) / dFC }; };
  const gmNormal = (vd) => 0.6438 - 0.001682 * vd; // the normal line through K7 and F2
  async function gmLoad() {
    if (gm.data || gm.busy) return;
    const cached = await idb.get('glassmap-v1');
    if (Array.isArray(cached) && cached.length > 500) { gm.data = cached; gmDraw(); return; }
    gm.busy = true; gm.prog = 0; gmDraw();
    let pages = [];
    try { pages = call({ cmd: 'rii_catalog', query: '', shelf: 'specs', limit: 5000 }).pages.filter((p) => p.has_n && /-optical$/.test(p.page.split('/')[1] || '') && !/CRYSTRAN/.test(p.page)); } catch (e) { gm.busy = false; gm.err = e.message; gmDraw(); return; }
    const out = [];
    for (let i = 0; i < pages.length; i += 80) {
      for (const p of pages.slice(i, i + 80)) {
        try { const r = call({ cmd: 'material', material: { RiiDb: { page: p.page } }, wavelengths: GM_WL }); const v = gmCalc(r.n); if (v && v.nd > 1.3 && v.nd < 2.3 && v.vd > 10 && v.vd < 110) out.push({ page: p.page, maker: (p.page.split('/')[1] || '').replace(/-optical$/, ''), name: p.name, group: p.group || '', nd: +v.nd.toFixed(6), vd: +v.vd.toFixed(3), pgf: +v.pgf.toFixed(5) }); } catch (e) { /* page without the d line */ }
      }
      gm.prog = Math.min(1, (i + 80) / pages.length); gmDraw();
      await new Promise((r) => setTimeout(r, 0));
    }
    gm.data = out; gm.busy = false; idb.set('glassmap-v1', out); gmDraw(); gmRender();
  }
  /** the design's own glasses (every material used by a refracting row), with their nd and Vd */
  function gmDesign() {
    const used = [...new Set(state.rows.filter((r) => !r.mirror).map((r) => r.material).filter((m) => m && state.materials[m] && !/^air$/i.test(m)))];
    return used.map((name) => { try { const r = call({ cmd: 'material', material: state.materials[name], wavelengths: GM_WL }); const v = gmCalc(r.n); return v ? Object.assign({ name, design: true }, v) : null; } catch (e) { return null; } }).filter(Boolean);
  }
  function gmNear(ref, k) {
    if (!gm.data || !ref) return [];
    return gm.data.filter((g) => g.page !== ref.page && !(ref.design && g.name.toUpperCase() === String(ref.name).toUpperCase())).map((g) => ({ g, d: Math.hypot((g.nd - ref.nd) / 0.005, (g.vd - ref.vd) / 1.0, (g.pgf - ref.pgf) / 0.004) })).sort((a, b) => a.d - b.d).slice(0, k || 10);
  }
  const dlt = (x, d) => { const t = (Math.abs(x) < 0.5 * Math.pow(10, -d) ? 0 : x).toFixed(d); return locNum((x > 0 && +t !== 0 ? '+' : '') + t.replace('-', '−')); };
  function gmShown() { const q = gm.q.trim().toLowerCase(); return (gm.data || []).filter((g) => gm.makers.has(g.maker) && (!q || (g.name + ' ' + g.maker + ' ' + g.group).toLowerCase().includes(q))); }
  function gmDraw() {
    const cv = $('#gmCv'); if (!cv || gm.mode !== 'map' || active !== 'mat') return;
    const { g, w, h: hh } = fitCanvas(cv), ml = 56, mr = 16, mt = 14, mb = 40;
    g.font = '12px ' + css('--body'); g.fillStyle = css('--mute');
    if (!gm.data) { g.fillText(gm.busy ? 'Reading the glass catalogues… ' + Math.round(gm.prog * 100) + ' %' : gm.err || 'Loading…', ml, mt + 20); return; }
    const shown = gmShown(), des = gmDesign(), yk = gm.y, all = shown.concat(des);
    const ys = all.map((p) => p[yk]).filter(Number.isFinite);
    const y0 = yk === 'nd' ? Math.min(1.42, ...ys) - 0.02 : Math.min(...ys) - 0.01, y1 = yk === 'nd' ? Math.max(2.05, ...ys) + 0.02 : Math.max(...ys) + 0.01;
    const x0 = 100, x1 = 15; // Vd decreases to the right, as on every glass map
    const X = (vd) => ml + (x0 - vd) / (x0 - x1) * (w - ml - mr), Y = (v) => mt + (1 - (v - y0) / (y1 - y0)) * (hh - mt - mb);
    // grid
    g.strokeStyle = css('--line'); g.lineWidth = 1; g.fillStyle = css('--mute'); g.textAlign = 'center';
    for (let v = 90; v >= 20; v -= 10) { g.beginPath(); g.moveTo(X(v), mt); g.lineTo(X(v), hh - mb); g.stroke(); g.fillText(String(v), X(v), hh - mb + 16); }
    g.fillText('Abbe number Vd', (ml + w - mr) / 2, hh - 8);
    g.textAlign = 'right';
    const st = niceStep((y1 - y0) / 6, 1);
    for (let v = Math.ceil(y0 / st) * st; v <= y1; v += st) { g.beginPath(); g.moveTo(ml, Y(v)); g.lineTo(w - mr, Y(v)); g.stroke(); g.fillText(num(v, yk === 'nd' ? 2 : 3), ml - 6, Y(v) + 4); }
    g.save(); g.translate(14, (mt + hh - mb) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText(yk === 'nd' ? 'Refractive index nd' : 'Partial dispersion PgF', 0, 0); g.restore();
    if (yk === 'pgf') { g.strokeStyle = css('--ink2'); g.setLineDash([5, 4]); g.beginPath(); g.moveTo(X(100), Y(gmNormal(100))); g.lineTo(X(15), Y(gmNormal(15))); g.stroke(); g.setLineDash([]); g.fillStyle = css('--ink2'); g.textAlign = 'left'; g.fillText('normal line', X(28), Y(gmNormal(28)) - 6); }
    // glasses
    const col = Object.fromEntries(GM_MAKERS.map(([m, c]) => [m, css(c)]));
    g.globalAlpha = 0.78;
    for (const p of shown) { g.fillStyle = col[p.maker] || css('--mute'); g.fillRect(X(p.vd) - 1.6, Y(p[yk]) - 1.6, 3.2, 3.2); }
    g.globalAlpha = 1;
    const near = gm.sel ? gmNear(gm.sel, 10).map((x) => x.g) : [];
    g.strokeStyle = css('--ink'); g.lineWidth = 1.2; for (const p of near) { g.beginPath(); g.arc(X(p.vd), Y(p[yk]), 5, 0, 2 * Math.PI); g.stroke(); }
    // the design's glasses
    g.font = '600 12px ' + css('--body'); g.textAlign = 'left';
    for (const p of des) { const x = X(p.vd), y = Y(p[yk]); g.fillStyle = css('--surf'); g.strokeStyle = css('--ink'); g.lineWidth = 2; g.beginPath(); g.arc(x, y, 6, 0, 2 * Math.PI); g.fill(); g.stroke(); g.fillStyle = css('--ink'); g.fillText(p.name, x + 9, y - 7); }
    if (gm.sel) { const x = X(gm.sel.vd), y = Y(gm.sel[yk]); g.strokeStyle = css('--accent'); g.lineWidth = 2.5; g.beginPath(); g.arc(x, y, 8, 0, 2 * Math.PI); g.stroke(); }
    if (gm.hover) { const p = gm.hover, x = X(p.vd), y = Y(p[yk]), t = (p.design ? p.name : p.maker + ' ' + p.name) + '  nd ' + num(p.nd, 4) + '  Vd ' + num(p.vd, 2) + '  PgF ' + num(p.pgf, 4); g.font = '12px ' + css('--body'); const tw = g.measureText(t).width + 14, bx = Math.min(x + 10, w - tw - 4), by = Math.max(mt, y - 30); g.fillStyle = css('--ink'); g.fillRect(bx, by, tw, 22); g.fillStyle = css('--surf'); g.fillText(t, bx + 7, by + 15); }
    gm.geom = { X, Y, shown, des };
    cv.setAttribute('aria-label', 'Glass map: ' + shown.length + ' catalogue glasses plotted as ' + (yk === 'nd' ? 'nd' : 'PgF') + ' against Abbe number; the design uses ' + des.map((d) => d.name + ' (nd ' + num(d.nd, 4) + ', Vd ' + num(d.vd, 2) + ')').join(', ') + '.');
  }
  function gmPick(e, click) {
    const cv = $('#gmCv'); if (!gm.geom || !cv) return;
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, { X, Y, shown, des } = gm.geom;
    let best = null, bd = 9;
    for (const p of des.concat(shown)) { const d = Math.hypot(X(p.vd) - mx, Y(p[gm.y]) - my); if (d < bd) { bd = d; best = p; } }
    if (click) { if (best) { gm.sel = best; gmRender(); } return; }
    if (best !== gm.hover) { gm.hover = best; gmDraw(); }
  }
  function gmRender() {
    const box = $('#gmSide'); if (!box) return;
    const mk = h('div', { class: 'gmmk' }, ...GM_MAKERS.map(([m, c]) => { const id = 'gm-mk-' + m; const ck = h('input', { type: 'checkbox', id }); ck.checked = gm.makers.has(m); ck.addEventListener('change', () => { if (ck.checked) gm.makers.add(m); else gm.makers.delete(m); gmDraw(); }); return h('label', { class: 'ck' }, ck, h('i', { style: 'background:' + css(c) }), m); }));
    const q = h('input', { type: 'search', placeholder: 'Find a glass (name or family)…', value: gm.q, id: 'gm-q', 'aria-label': 'Find a glass' });
    q.addEventListener('input', () => { gm.q = q.value; gmDraw(); const hit = gmShown(); if (gm.q && hit.length === 1) { gm.sel = hit[0]; gmRender(); } });
    const des = gmDesign();
    const pick = select('Equivalents of', gm.sel && gm.sel.design ? gm.sel.name : '', [['', '(click a glass on the map)']].concat(des.map((d) => [d.name, d.name + ' (in this design)'])), (v) => { gm.sel = des.find((d) => d.name === v) || null; gmRender(); }, 'gm-ref');
    const s = gm.sel, near = s ? gmNear(s, 10) : [];
    const rows = state.rows.map((r, i) => [i, r]).filter(([i, r]) => !r.mirror && state.materials[r.material] && !/^air$/i.test(r.material));
    let det = h('p', { class: 'hint' }, 'Hover a point for its numbers; click one to see its nearest equivalents from every maker (matched on nd, Vd and PgF) and to use it in the design.');
    if (s) {
      const dP = s.pgf - gmNormal(s.vd);
      const libName = s.design ? s.name : (s.maker === 'SCHOTT' ? '' : s.maker + ' ') + s.name;
      det = h('div', { class: 'gmdet' },
        h('div', { class: 'gmhead' }, h('b', null, s.design ? s.name : s.maker + ' ' + s.name), h('span', { class: 'hint' }, s.design ? 'in this design' : s.group)),
        h('div', { class: 'tiles' }, tile('nd', num(s.nd, 5), 'at 587.6 nm'), tile('Vd', num(s.vd, 2), 'Abbe number'), tile('PgF', num(s.pgf, 4), 'ΔPgF ' + (dP >= 0 ? '+' : '') + num(dP, 4))),
        s.design ? null : h('div', { class: 'acts' },
          h('button', { class: 'btn', type: 'button', id: 'gm-add', onclick: () => { if (!state.materials[libName]) { state.materials[libName] = { RiiDb: { page: s.page } }; changed(false); } toast('“' + libName + '” is in the materials library'); renderMat(); } }, 'Add to the library'),
          rows.length ? select('Use on', '', [['', 'choose a surface…']].concat(rows.map(([i, r]) => [String(i), (i + 1) + ' · ' + (r.name || 'S' + (i + 1)) + ' (now ' + r.material + ')'])), (v) => { if (v === '') return; if (!state.materials[libName]) state.materials[libName] = { RiiDb: { page: s.page } }; const r = state.rows[+v]; const was = r.material; r.material = libName; changed(true); toast('Surface ' + (+v + 1) + ': ' + was + ' → ' + libName + '. Undo with ' + (hkKeyOf('undo') || 'Ctrl Z') + '.'); gmRender(); gmDraw(); }, 'gm-use') : null),
        near.length ? h('div', null, h('div', { class: 'subh' }, 'Nearest glasses'), stTable(['Glass', 'nd', 'Vd', 'PgF', 'Δnd', 'ΔVd'], near.map(({ g }) => [g.maker + ' ' + g.name, num(g.nd, 4), num(g.vd, 2), num(g.pgf, 4), dlt(g.nd - s.nd, 4), dlt(g.vd - s.vd, 2)]), (i) => { gm.sel = near[i].g; gmRender(); })) : null);
    }
    box.replaceChildren(h('div', { class: 'form' }, select('Vertical axis', gm.y, [['nd', 'Refractive index nd'], ['pgf', 'Partial dispersion PgF (apochromats)']], (v) => { gm.y = v; gmDraw(); }, 'gm-y'), pick),
      h('label', { class: 'f', style: 'margin-top:6px' }, 'Find', q), mk,
      h('p', { class: 'hint', style: 'margin:4px 0 8px' }, gm.data ? gmShown().length + ' of ' + gm.data.length + ' glasses shown, from the makers’ data sheets in the refractiveindex.info database.' : ''), det);
    gmDraw();
  }

  function matModeRender() {
    const seg = $('#matMode'); if (!seg) return;
    seg.replaceChildren(...[['disp', 'Dispersion'], ['map', 'Glass map']].map(([k, l]) => h('button', { type: 'button', id: 'mat-mode-' + k, class: gm.mode === k ? 'on' : '', 'aria-pressed': gm.mode === k ? 'true' : 'false', onclick: () => { gm.mode = k; matModeRender(); if (k === 'map') { gmLoad(); gmRender(); } else renderMat(); } }, l)));
    $('#matDispBody').style.display = gm.mode === 'disp' ? 'flex' : 'none'; $('#gmBody').hidden = gm.mode !== 'map';
  }
  function buildMat() {
    return h('section', { class: 'tab split', id: 'tab-mat' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', { class: 'seg', id: 'matMode' }), h('span', { class: 'status', id: 'matTitle' })),
        h('div', { class: 'body', id: 'matDispBody', style: 'display:flex;flex-direction:column;gap:8px' }, h('div', { class: 'form', id: 'matForm' }), h('div', { class: 'legend', id: 'matLegend' }), h('div', { class: 'chartbox' }, h('canvas', { id: 'matChart', 'aria-label': 'Refractive index against wavelength' }))),
        h('div', { class: 'body gmwrap', id: 'gmBody', hidden: true }, h('div', { class: 'chartbox gmbox' }, (() => { const cv = h('canvas', { id: 'gmCv', tabindex: '0' }); cv.addEventListener('pointermove', (e) => gmPick(e, false)); cv.addEventListener('pointerleave', () => { gm.hover = null; gmDraw(); }); cv.addEventListener('click', (e) => gmPick(e, true)); return cv; })()), h('div', { id: 'gmSide', class: 'gmside' })))),
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1;min-height:240px' }, h('h2', null, 'Materials'), h('div', { class: 'body' }, h('div', { class: 'list', id: 'matList' }))),
        h('div', { class: 'panel' }, h('h2', null, 'Material database', h('span', { class: 'status', id: 'dbStatus' })), h('div', { class: 'body', id: 'matDb' })),
        h('div', { class: 'panel' }, h('h2', null, 'Add a material'), h('div', { class: 'body', id: 'matAdd' }))));
  }
  function describe(m) {
    if (m.Constant) return 'constant ' + m.Constant.n + (m.Constant.k ? ' + ' + m.Constant.k + 'i' : '');
    if (m.Catalog) return 'built-in Sellmeier';
    if (m.Zemax) return 'glass catalogue, formula ' + m.Zemax.formula + (m.Zemax.k && m.Zemax.k.length ? ' + absorption' : '');
    if (m.Rii) return 'RefractiveIndex.info: ' + m.Rii.data.map((d) => (d.Formula ? 'formula ' + d.Formula.kind : 'table, ' + d.Table.wl.length + ' rows')).join(' + ');
    if (m.RiiDb) return 'refractiveindex.info database: ' + m.RiiDb.page;
    return 'dispersion formula';
  }
  function renderMat() {
    const names = Object.keys(state.materials);
    if (!state.materials[mat.sel]) mat.sel = names[0];
    $('#matList').replaceChildren(...names.map((n) => h('button', { type: 'button', class: n === mat.sel && !mat.preview ? 'on' : '', onclick: () => { mat.sel = n; mat.preview = null; renderMat(); } }, n, h('small', null, describe(state.materials[n])))));
    renderDb();
    $('#matForm').replaceChildren(field('From (nm)', mat.from, (v) => { if (v > 0) mat.from = v; renderMat(); }, { id: 'mat-from' }), field('To (nm)', mat.to, (v) => { if (v > 0) mat.to = v; renderMat(); }, { id: 'mat-to' }));
    const nm = h('input', { type: 'text', id: 'mat-name', class: 'in', placeholder: 'Name' }), nn = h('input', { type: 'text', inputmode: 'decimal', id: 'mat-n', class: 'in', placeholder: 'n' }), kk = h('input', { type: 'text', inputmode: 'decimal', id: 'mat-k', class: 'in', placeholder: 'κ (0 if transparent)' });
    const ya = h('textarea', { class: 'in', id: 'mat-yaml', placeholder: 'Paste the contents of a RefractiveIndex.info .yml file here' });
    const add = (name, m) => { name = (name || '').trim(); if (!name) return toast('Give the material a name'); state.materials[name] = m; mat.sel = name; save(); renderMat(); toast('Added ' + name); };
    $('#matAdd').replaceChildren(
      h('div', { class: 'form' }, h('label', { class: 'f' }, 'Name', nm), h('label', { class: 'f' }, 'Index n', nn), h('label', { class: 'f' }, 'Extinction κ', kk)),
      h('div', { class: 'acts', style: 'margin:8px 0' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { const n = Number(nn.value), k = Number(kk.value || 0); if (!(n > 0 && Number.isFinite(n)) || !Number.isFinite(k)) return toast('Enter a positive index n'); add(nm.value, K(n, k)); } }, 'Add constant index')),
      h('div', { class: 'subh', style: 'margin-top:4px' }, 'Glass catalogue'),
      h('p', { class: 'hint', style: 'margin:4px 0 6px' }, 'Adds every glass of a Zemax glass catalogue (.agf, as shipped by Schott, Ohara, Hoya, CDGM, …) to this library, with its exact dispersion formula and the absorption from its internal-transmittance data. Glasses already in the library under the same name are replaced. Zemax files imported afterwards use these glasses by name.'),
      h('div', { class: 'acts', style: 'margin-bottom:10px' }, h('button', { class: 'btn sm', type: 'button', id: 'mat-agf', onclick: importAgf }, 'Import glass catalogue (.agf)'),
        h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id: 'mat-agf-obs' }); c.checked = !!mat.skipObsolete; c.addEventListener('change', () => { mat.skipObsolete = c.checked; }); return c; })(), 'Skip obsolete glasses')),
      h('label', { class: 'f' }, 'RefractiveIndex.info entry (YAML)', ya),
      h('div', { class: 'acts', style: 'margin-top:8px' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { try { add(nm.value, call({ cmd: 'parse_rii', name: nm.value || 'rii', yaml: ya.value })); } catch (e) { toast('Could not read that entry: ' + e.message); } } }, 'Parse and add')));
    try {
      const shown = mat.preview ? { RiiDb: { page: mat.preview } } : state.materials[mat.sel];
      const res = call({ cmd: 'material', material: shown, from: mat.from / 1000, to: mat.to / 1000, steps: 160 });
      const hasK = res.k.some((v) => v > 1e-6), c1 = css('--accent'), c2 = css('--pick');
      const n0 = call({ cmd: 'material', material: shown, wavelengths: [state.wl / 1000] }).n[0];
      $('#matTitle').textContent = (mat.preview ? 'Database: ' + mat.preview + ' (not in the design yet)' : mat.sel) + ' · n(' + state.wl + ' nm) = ' + num(n0, 5);
      $('#matLegend').replaceChildren(h('span', null, h('i', { style: 'border-color:' + c1 }), 'n'), hasK ? h('span', null, h('i', { class: 'd', style: 'border-color:' + c2 }), 'κ') : null);
      const series = [{ name: 'n', y: res.n, color: c1 }];
      if (hasK) series.push({ name: 'κ', y: res.k, color: c2, dash: [7, 4] });
      lineChart($('#matChart'), { x: res.wl.map((v) => v * 1000), xlabel: 'Wavelength (nm)', series });
    } catch (e) { $('#matTitle').textContent = e.message; }
  }
  // ── refractiveindex.info database browser ──
  const plain = (s) => String(s || '').replace(/<[^>]+>/g, '');
  // the database's references and comments carry a little HTML: keep i, b, sub, sup, br and http(s) links, drop the rest
  function rich(s) {
    const root = h('span'), stack = [root];
    for (const tok of String(s || '').split(/(<[^>]*>)/)) {
      if (!tok) continue;
      const m = /^<\s*(\/)?\s*([a-zA-Z0-9]+)([^>]*)>$/.exec(tok);
      if (!m) { tok.split('\n').forEach((line, i) => { if (i) stack[stack.length - 1].appendChild(h('br')); if (line) stack[stack.length - 1].appendChild(document.createTextNode(line)); }); continue; }
      const close = !!m[1], tag = m[2].toLowerCase();
      if (tag === 'br') { stack[stack.length - 1].appendChild(h('br')); continue; }
      if (!['i', 'b', 'em', 'strong', 'sub', 'sup', 'a'].includes(tag)) continue;
      if (close) { if (stack.length > 1 && stack[stack.length - 1].tagName.toLowerCase() === tag) stack.pop(); continue; }
      let el;
      if (tag === 'a') { const hm = /href\s*=\s*"([^"]*)"/i.exec(m[3]); const url = hm && /^https?:\/\//i.test(hm[1]) ? hm[1] : null; el = url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }) : h('span'); }
      else el = h(tag);
      stack[stack.length - 1].appendChild(el); stack.push(el);
    }
    return root;
  }
  let dbListing = null;
  function dbCatalog() { if (!dbListing) dbListing = call({ cmd: 'rii_catalog' }); return dbListing; }
  function dbDefaultName(key) {
    const [sh, bk, pg] = key.split('/'), info = call({ cmd: 'rii_page', page: key });
    let name = sh === 'specs' ? plain(info.name) : bk + ' (' + pg + ')';
    if (state.materials[name] && !(state.materials[name].RiiDb && state.materials[name].RiiDb.page === key)) name = sh === 'specs' ? name + ' (' + bk.split('-')[0] + ')' : name + ' · db';
    let i = 2; const base = name; while (state.materials[name] && !(state.materials[name].RiiDb && state.materials[name].RiiDb.page === key)) name = base + ' ' + i++;
    return name;
  }
  function dbSelect(key) {
    const d = mat.db; d.page = key; mat.preview = key;
    try {
      const r = call({ cmd: 'rii_page', page: key });
      if (r.range_um) { let a = r.range_um[0] * 1000, b = r.range_um[1] * 1000; const lo = Math.max(a, 200), hi = Math.min(b, 20000); if (hi > lo) { a = lo; b = hi; } mat.from = +a.toPrecision(4); mat.to = +b.toPrecision(4); }
    } catch (e) { /* shown in the panel */ }
    renderMat();
  }
  function dbAdd(key) {
    const name = dbDefaultName(key);
    state.materials[name] = { RiiDb: { page: key } };
    mat.sel = name; mat.preview = null; changed(true); renderMat();
    toast('Added ' + name + ' to the design’s materials; pick it in a lens row');
  }
  function renderDb() {
    const box = $('#matDb'); if (!box) return;
    const d = mat.db;
    let cat;
    try { cat = dbCatalog(); } catch (e) { box.replaceChildren(h('p', { class: 'hint' }, 'The material database is not available in this build: ' + e.message)); return; }
    $('#dbStatus').textContent = cat.stats.pages + ' pages · refractiveindex.info';
    const q = h('input', { type: 'search', class: 'in', id: 'db-q', placeholder: 'Search: material, author, glass name or family (e.g. “Ag Johnson”, “N-SF11”, “water”, “lanthanum”)', value: d.q, 'aria-label': 'Search the material database' });
    q.addEventListener('input', () => { clearTimeout(d.timer); d.timer = setTimeout(() => { d.q = q.value; d.hits = null; renderDb(); const el = $('#db-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 250); });
    const shelfSel = select('Shelf', d.shelf, [['', 'All shelves']].concat(cat.shelves.map((x) => [x.id, plain(x.name)])), (v) => { d.shelf = v; d.book = ''; d.hits = null; renderDb(); }, 'db-shelf');
    const parts = [h('label', { class: 'f', style: 'grid-column:1/-1' }, 'Search', q), shelfSel];
    let list = null;
    if (d.q.trim()) {
      if (!d.hits) { try { d.hits = call({ cmd: 'rii_catalog', query: d.q, shelf: d.shelf || undefined, limit: 80 }); } catch (e) { d.hits = { pages: [], matches: 0, error: e.message }; } }
      list = h('div', null, h('p', { class: 'hint', style: 'margin:6px 0' }, d.hits.error ? d.hits.error : d.hits.matches + ' match' + (d.hits.matches === 1 ? '' : 'es') + (d.hits.matches > d.hits.pages.length ? ', first ' + d.hits.pages.length + ' shown' : '')),
        h('div', { class: 'list', id: 'dbHits', style: 'max-height:260px;overflow:auto' }, d.hits.pages.map((p) => h('button', { type: 'button', class: p.page === d.page ? 'on' : '', onclick: () => dbSelect(p.page) }, plain(p.book) + ' · ' + plain(p.name),
          h('small', null, p.page + (p.range_um ? ' · ' + num(p.range_um[0], 3) + '–' + num(p.range_um[1], 3) + ' µm' : '') + (p.has_n ? '' : ' · k only'))))));
    } else {
      const sh = cat.shelves.find((x) => x.id === d.shelf);
      if (sh) {
        parts.push(select('Book', d.book, [['', '—']].concat(sh.books.map((b) => [b.id, plain(b.name)])), (v) => { d.book = v; renderDb(); }, 'db-book'));
        const bk = sh.books.find((b) => b.id === d.book);
        if (bk) {
          const seen = new Set(), pages = bk.pages.filter((p) => !seen.has(p.id) && seen.add(p.id));
          parts.push(select('Page', d.page && d.page.startsWith(sh.id + '/' + bk.id + '/') ? d.page.split('/').slice(2).join('/') : '', [['', '—']].concat(pages.map((p) => [p.id, (p.group ? plain(p.group) + ' · ' : '') + plain(p.name)])), (v) => { if (v) dbSelect(sh.id + '/' + bk.id + '/' + v); }, 'db-page'));
        }
      } else list = h('p', { class: 'hint', style: 'margin:6px 0' }, 'Search, or pick a shelf to browse: ' + cat.shelves.map((x) => plain(x.name)).join('; ') + '. Data: ' + cat.stats.tables + ' tables and ' + cat.stats.formulas + ' dispersion formulas, embedded from the refractiveindex.info database (CC0, commit ' + String(cat.commit).slice(0, 8) + ').');
    }
    let info = null;
    if (d.page) {
      try {
        const r = call({ cmd: 'rii_page', page: d.page });
        const inLib = Object.keys(state.materials).find((k) => state.materials[k].RiiDb && state.materials[k].RiiDb.page === d.page);
        const cond = r.conditions ? Object.keys(r.conditions).map((k) => k + ': ' + r.conditions[k]).join(', ') : '';
        info = h('div', { class: 'dbinfo', style: 'margin-top:8px;border-top:1px solid var(--line);padding-top:8px' },
          h('div', { style: 'font-weight:600' }, plain(r.book), ' · ', rich(r.name)),
          h('div', { class: 'hint' }, d.page + (r.range_um ? ' · data ' + num(r.range_um[0], 4) + '–' + num(r.range_um[1], 4) + ' µm' : '') + ' · ' + r.blocks.map((b) => b.type + (b.rows ? ' (' + b.rows + ' rows)' : '')).join(' + ') + (cond ? ' · ' + cond : '')),
          r.has_n ? null : h('p', { class: 'hint', style: 'color:var(--warn)' }, 'This page gives only the extinction coefficient k; it cannot be used as a lens material on its own.'),
          r.comments ? h('p', { class: 'hint', style: 'margin:6px 0 0' }, rich(r.comments)) : null,
          r.references ? h('details', { style: 'margin-top:6px' }, h('summary', null, 'Reference'), h('div', { class: 'hint', style: 'margin-top:4px' }, rich(r.references))) : null,
          h('div', { class: 'acts', style: 'margin-top:8px' },
            h('button', { class: 'btn sm', type: 'button', id: 'db-plot', onclick: () => dbSelect(d.page) }, 'Plot'),
            r.has_n ? h('button', { class: 'btn sm pri', type: 'button', id: 'db-add', onclick: () => dbAdd(d.page) }, inLib ? 'In the design as “' + inLib + '”' : 'Add to the design’s materials') : null));
      } catch (e) { info = h('p', { class: 'hint' }, e.message); }
    }
    box.replaceChildren(...[h('div', { class: 'form' }, ...parts), list, info].filter(Boolean));
  }
  function importAgf() {
    readBinaryFile('.agf,.AGF,text/plain', (buf, name) => {
      let res;
      try { res = call({ cmd: 'parse_agf', text: decodeText(buf) }); } catch (e) { toast('Could not read ' + name + ': ' + e.message); return; }
      let added = 0, replaced = 0, skipped = 0;
      for (const g of res.glasses) {
        if (mat.skipObsolete && g.status === 2) { skipped++; continue; }
        if (state.materials[g.name]) replaced++; else added++;
        state.materials[g.name] = g.material;
      }
      const first = res.glasses.find((g) => state.materials[g.name] === g.material);
      if (first) mat.sel = first.name;
      changed(true); renderMat();
      showDialog('Glass catalogue ' + name, [h('p', null, res.count + ' glasses read: ' + added + ' added, ' + replaced + ' replaced' + (skipped ? ', ' + skipped + ' obsolete skipped' : '') + '.'),
        res.warnings.length ? h('ul', null, res.warnings.slice(0, 30).map((w) => h('li', null, w))) : null]);
    });
  }
  refreshers.mat = () => { matModeRender(); if (gm.mode === 'map') { gmLoad(); gmRender(); } else renderMat(); };

