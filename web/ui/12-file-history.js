  // ═════════ FILE: new, open, save, import Zemax, share link ═════════
  const APP_VERSION = '0.36';
  function resetViews() {
    lens.sel = -1; lens.inspect = null; lens.open = 0; lens.side = 'surfaces';
    optUi.hist = []; optUi.now = null; optUi.start = null; optUi.undo = null;
    pol.stale = true; pol.data = null; pol.field = 0; gh.data = null; gh.sp = null; gh.stale = true; gh.sel = 0; gh.field = 0;
    spots.data = null; spots.stale = true; ana.data = null; ana.key = ''; ana.field = 0; tol.data = null;
    rt.data = null; rt.stale = true; rt.sel = -1; rt.order = null; grt.scan = null; grt.pt = null; grt.token++;
  }
  function adopt(st, msg, meta) {
    if (!st || !Array.isArray(st.rows) || !st.materials || !st.coatings) throw new Error('missing rows, materials or coatings');
    if (typeof recentKeep === 'function') recentKeep();
    state = normalize(st);
    if (meta && meta.file) state._file = meta.file;
    if (meta && typeof recentAdd === 'function') recentAdd(state, meta); resetViews(); save(); setClean(); histRecord(true); renderCfgBar(); showTab(active); if (msg) toast(msg);
  }
  function newDesign() {
    recentKeep();
    state = normalize({ name: 'Untitled', materials: clone(DEF_MATS), coatings: clone(DEF_COATS), wl: 587.6, wls: [587.6], field: [0, 0], beam: 10, pattern: 'fan_y', nrays: 9, ambient: 'Air',
      rows: [row('Front', 51.68, 5, 'N-BK7', 12.5), row('Back', null, 95, 'Air', 12.5), row('Image', null, 0, 'Air', 5)] });
    focusImage(true); resetViews(); save(); setClean(); histRecord(true); renderCfgBar(); showTab(active); toast('New design: a plano-convex N-BK7 singlet, f ≈ 100 mm');
  }
  function download(name, mime, data) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime }), url = URL.createObjectURL(blob), a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 4000);
  }
  const fileStem = () => (String(state.name || 'design').replace(/[^\w\-. ]+/g, '').trim().replace(/\s+/g, '_') || 'design');
  function saveDesign() {
    // the engine request rides along so Python (pt.load_request) and `pt report` can read the same file
    let request = null;
    try { request = traceReq('trace'); delete request.cmd; } catch (e) { request = null; }
    download(fileStem() + '.ptdesign.json', 'application/json', JSON.stringify({ format: 'polartrace-design', version: APP_VERSION, saved: new Date().toISOString(), design: state, request }, null, 1));
    setClean(); toast('Saved ' + fileStem() + '.ptdesign.json');
  }
  function openDesign() {
    readTextFile('.json,.jsonl,.ndjson,.ptdesign,application/json,text/plain', (txt, name) => {
      openText(txt, name, 'file');
    });
  }
  function decodeText(buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
    let zo = 0; for (let i = 1; i < Math.min(b.length, 400); i += 2) if (b[i] === 0) zo++;
    if (zo > 50) return new TextDecoder('utf-16le').decode(b);
    return new TextDecoder('utf-8').decode(b);
  }
  function readBinaryFile(accept, cb) {
    const inp = h('input', { type: 'file', accept, style: 'display:none' });
    inp.addEventListener('change', () => { const f = inp.files && inp.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => cb(rd.result, f.name); rd.onerror = () => toast('Could not read ' + f.name); rd.readAsArrayBuffer(f); });
    document.body.append(inp); inp.click(); setTimeout(() => inp.remove(), 60000);
  }
  /** Turn an engine prescription + source (from import_zmx) into a workbench design. */
  // ═════════ VERSION HISTORY (0.28) ═════════
  // Named versions and automatic checkpoints (before an optimisation, a global search, an assistant fix or
  // a stock-lens substitution) are kept in the design itself (state.versions, saved with it), newest first,
  // at most 40 (the oldest automatic ones go first).
  const VER_MAX = 40;
  function snapshot(name, auto) {
    if (!state) return;
    if (!Array.isArray(state.versions)) state.versions = [];
    const d = clone(state); delete d.versions;
    const last = state.versions[0];
    if (auto && last && JSON.stringify(last.design) === JSON.stringify(d)) return; // nothing changed since
    state.versions.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, time: new Date().toISOString(), auto: !!auto, design: d });
    while (state.versions.length > VER_MAX) {
      let k = -1; for (let i = state.versions.length - 1; i >= 0; i--) if (state.versions[i].auto) { k = i; break; }
      state.versions.splice(k >= 0 ? k : state.versions.length - 1, 1);
    }
    save();
  }
  function verMetrics(d) {
    try {
      const saved = state; state = Object.assign({}, d, { versions: [] });
      let fo = null, rms = null;
      try { fo = call({ cmd: 'first_order', prescription: prescription(), wl: state.wl / 1000 }); } catch (e) { fo = null; }
      try { const sp = call(traceReq('spots', { n: 7 })); rms = sp.fields.map((f) => (typeof f.rms === 'number' ? f.rms * 1000 : null)); } catch (e) { rms = null; }
      state = saved;
      return { efl: fo && typeof fo.efl === 'number' ? fo.efl : null, rms };
    } catch (e) { return { efl: null, rms: null }; }
  }
  // differences between two designs, row by row (radius, thickness, material, coating, aperture, conic, tilt/decentre)
  function verDiff(a, b) {
    const out = [], keys = [['radius', 'R'], ['thickness', 't'], ['material', 'material'], ['coating', 'coating'], ['sd', 'semi-diameter'], ['conic', 'conic'], ['dx', 'decentre x'], ['dy', 'decentre y'], ['tx', 'tilt x'], ['ty', 'tilt y'], ['mirror', 'mirror'], ['stop', 'stop']];
    const n = Math.max(a.rows.length, b.rows.length);
    for (let i = 0; i < n; i++) {
      const ra = a.rows[i], rb = b.rows[i];
      if (!ra) { out.push('Row ' + (i + 1) + ' added: ' + (rb.name || '')); continue; }
      if (!rb) { out.push('Row ' + (i + 1) + ' removed: ' + (ra.name || '')); continue; }
      for (const [k, lab] of keys) {
        const x = ra[k], y = rb[k];
        if (JSON.stringify(x) === JSON.stringify(y)) continue;
        if (typeof x === 'number' && typeof y === 'number' && Math.abs(x - y) <= 1e-12 * Math.max(1, Math.abs(x))) continue;
        const f = (v) => (typeof v === 'number' ? num(v, 6) : v === null || v === undefined ? '—' : String(v));
        out.push('Row ' + (i + 1) + (ra.name ? ' (' + ra.name + ')' : '') + ': ' + lab + ' ' + f(x) + ' → ' + f(y));
      }
      if (JSON.stringify(ra.asph || []) !== JSON.stringify(rb.asph || [])) out.push('Row ' + (i + 1) + ': aspheric terms changed');
    }
    if (JSON.stringify(a.wls) !== JSON.stringify(b.wls)) out.push('Wavelengths ' + a.wls.join(', ') + ' → ' + b.wls.join(', ') + ' nm');
    if (JSON.stringify(a.fields) !== JSON.stringify(b.fields)) out.push('Fields changed');
    if (a.beam !== b.beam) out.push('Beam radius ' + a.beam + ' → ' + b.beam + ' mm');
    return out;
  }
  const verUi = { name: '', cmp: null };
  function showVersions() {
    const vs = state.versions || [];
    const nameIn = h('input', { type: 'text', class: 'in', id: 'ver-name', placeholder: 'Name of this version (e.g. “before aspheres”)', value: verUi.name });
    nameIn.addEventListener('input', () => { verUi.name = nameIn.value; });
    const when = (t) => { try { return new Date(t).toLocaleString(); } catch (e) { return t; } };
    const cmp = verUi.cmp && vs.find((v) => v.id === verUi.cmp);
    let cmpBox = null;
    if (cmp) {
      const cur = clone(state); delete cur.versions;
      const d = verDiff(cmp.design, cur), m0 = verMetrics(cmp.design), m1 = verMetrics(cur);
      const fmt = (m) => 'f = ' + (m.efl !== null ? num(m.efl, 6) + ' mm' : '—') + '; RMS spot ' + (m.rms ? m.rms.map((x) => (x === null ? '—' : num(x, 4))).join(' / ') + ' µm' : '—');
      cmpBox = h('div', { id: 'ver-cmp', style: 'border:1px solid var(--line);border-radius:8px;padding:8px;margin:8px 0' }, h('b', null, '“' + cmp.name + '” → now'),
        h('p', { class: 'hint', style: 'margin:4px 0' }, 'Then: ' + fmt(m0)), h('p', { class: 'hint', style: 'margin:4px 0' }, 'Now: ' + fmt(m1)),
        d.length ? h('ul', null, d.slice(0, 60).map((x) => h('li', null, x))) : h('p', null, 'No differences in the lens data.'));
    }
    const body = [
      h('p', { class: 'hint' }, 'Versions are kept in this design and saved with it. Automatic checkpoints are taken before an optimisation, a global search, a design-assistant fix or a stock-lens substitution; up to ' + VER_MAX + ' versions are kept (the oldest automatic ones go first).'),
      h('div', { class: 'acts', style: 'margin:6px 0 10px;gap:6px;display:flex' }, nameIn, h('button', { class: 'btn pri', type: 'button', id: 'ver-save', onclick: () => { snapshot((verUi.name || '').trim() || 'Version ' + (vs.filter((v) => !v.auto).length + 1), false); verUi.name = ''; showVersions(); toast('Version saved'); } }, 'Save version')),
      cmpBox,
      vs.length ? h('div', { id: 'ver-list' }, vs.map((v, i) => h('div', { style: 'border-top:1px solid var(--line);padding:6px 0;display:flex;gap:8px;align-items:center;flex-wrap:wrap' },
        h('div', { style: 'flex:1;min-width:180px' }, h('b', null, v.name), h('div', { class: 'hint' }, when(v.time) + (v.auto ? ' · automatic' : '') + ' · ' + v.design.rows.length + ' rows')),
        h('button', { class: 'btn sm', type: 'button', id: 'ver-cmp-' + i, onclick: () => { verUi.cmp = verUi.cmp === v.id ? null : v.id; showVersions(); } }, verUi.cmp === v.id ? 'Hide comparison' : 'Compare with now'),
        h('button', { class: 'btn sm', type: 'button', id: 'ver-restore-' + i, onclick: () => {
          snapshot('Before restoring “' + v.name + '”', true);
          const keep = state.versions, d = clone(v.design); d.versions = keep;
          state = normalize(d); changed(true); setDirty(true); histRecord(true); showVersions(); toast('Restored “' + v.name + '”');
        } }, 'Restore'),
        h('button', { class: 'btn sm', type: 'button', id: 'ver-del-' + i, onclick: () => { state.versions.splice(state.versions.indexOf(v), 1); if (verUi.cmp === v.id) verUi.cmp = null; save(); showVersions(); } }, 'Delete')))) : h('p', null, 'No versions yet.'),
    ];
    showDialog('Version history', body.filter(Boolean), 'verDlg');
  }

