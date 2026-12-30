  // ═════════ FILE: new, open, save, import Zemax, share link ═════════
  const APP_VERSION = PTEngineJS.call({ cmd: 'version' }).version; // from Cargo.toml, written into the engine by web/build.py
  function resetViews() {
    lens.sel = -1; lens.inspect = null; lens.open = 0; lens.side = 'surfaces';
    optUi.hist = []; optUi.now = null; optUi.start = null; optUi.undo = null;
    pol.stale = true; pol.data = null; pol.field = 0; gh.data = null; gh.sp = null; gh.stale = true; gh.sel = 0; gh.field = 0;
    spots.data = null; spots.stale = true; ana.data = null; ana.key = ''; ana.field = 0; tol.data = null;
    rt.data = null; rt.stale = true; rt.sel = -1; rt.order = null; grt.scan = null; grt.pt = null; grt.token++;
  }
  function adopt(st, msg, meta) {
    if (!st || !Array.isArray(st.rows) || !st.materials || !st.coatings) throw new Error('missing rows, materials, or coatings');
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
  // Named versions and automatic checkpoints (before an optimization, a global search, an assistant fix or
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
  // differences between two designs, row by row (radius, thickness, material, coating, aperture, conic, tilt/decenter)
  const VER_LAB = { radius: 'R', thickness: 't', semi_diameter: 'semi-diameter', radius_x: 'R in x', conic_x: 'conic in x', asphere: 'aspheric terms', poly: 'polynomial terms', zernike: 'Zernike terms', zernike_set: 'Zernike set', qcon: 'Q-con terms', norm_radius: 'normalization radius',
    kind: 'surface type', follow: 'axis after the surface', global: 'global position', reflect_mode: 'mode after reflection', surface_mode: 'surface mode', grin: 'index gradient', coating_taper: 'coating taper', thermal_gradient: 'thermal gradient', nonsequential: 'non-sequential', mesh: 'mesh', deformation: 'surface deformation' };
  /** Every difference between two designs, in words: the engine's view of both (so anything that changes a result shows), then the light and the specs. */
  function verDiff(a, b) {
    const out = [], js = (v) => JSON.stringify(v === undefined ? null : v);
    const wire = (d) => { const keep = state; try { state = normalize(clone(d)); return prescription(); } finally { state = keep; } };
    const near = (x, y) => js(x) === js(y) || (typeof x === 'number' && typeof y === 'number' && Math.abs(x - y) <= 1e-12 * Math.max(1, Math.abs(x)));
    const none = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
    const f = (v) => (typeof v === 'number' ? String(+v.toPrecision(9)) : none(v) ? '—' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));
    const diff = (pre, lab, x, y) => {
      if (near(x, y) || (none(x) && none(y))) return;
      const ox = x !== null && typeof x === 'object', oy = y !== null && typeof y === 'object';
      if (!ox && !oy) { out.push(pre + lab + ' ' + f(x) + ' → ' + f(y)); return; }
      if (none(x) || none(y) || !ox || !oy) { out.push(pre + lab + (none(x) ? ' added' : none(y) ? ' removed' : ' changed')); return; }
      if (Array.isArray(x) || Array.isArray(y)) {
        const flat = (v) => Array.isArray(v) && v.length <= 40 && v.every((q) => typeof q === 'number');
        if (!flat(x) || !flat(y)) { out.push(pre + lab + ' changed'); return; }
        for (let i = 0; i < Math.max(x.length, y.length); i++) if (!near(x[i] || 0, y[i] || 0)) out.push(pre + lab + (lab === VER_LAB.asphere ? ' a' + (4 + 2 * i) : lab === 'decenter' || lab === 'tilt' ? ' ' + 'xyz'[i] : ' [' + (i + 1) + ']') + ' ' + f(x[i]) + ' → ' + f(y[i]));
        return;
      }
      const kx = Object.keys(x), ky = Object.keys(y);
      // a tagged value (an aperture, a material) that became another kind
      if (kx.length === 1 && ky.length === 1 && kx[0] !== ky[0]) { out.push(pre + lab + ' ' + kx[0] + ' → ' + ky[0]); return; }
      for (const k of new Set(kx.concat(ky))) { const inner = /^[A-Z]/.test(k) ? '' : ' ' + k.replace(/_/g, ' '); diff(pre, lab + inner, x[k], y[k]); }
    };
    const wa = wire(a), wb = wire(b);
    // rows are matched by their id, so an inserted row is one line and not a change to every row after it
    const ids = new Set(a.rows.map((r) => r.uid).filter(Boolean)), byId = b.rows.some((r) => ids.has(r.uid)), pairs = [];
    if (byId) {
      const ib = new Map(b.rows.map((r, i) => [r.uid, i])), kept = new Set();
      a.rows.forEach((r, i) => { const j = ib.has(r.uid) ? ib.get(r.uid) : -1; pairs.push([i, j]); if (j >= 0) kept.add(j); });
      b.rows.forEach((r, j) => { if (!kept.has(j)) pairs.push([-1, j]); });
      const order = pairs.filter(([i, j]) => i >= 0 && j >= 0).map((q) => q[1]);
      if (order.some((j, k) => k && j < order[k - 1])) out.push('The order of the rows changed');
    } else for (let i = 0; i < Math.max(a.rows.length, b.rows.length); i++) pairs.push([i < a.rows.length ? i : -1, i < b.rows.length ? i : -1]);
    for (const [i, j] of pairs) {
      const ra = a.rows[i], rb = b.rows[j];
      if (!ra) { out.push('Row ' + (j + 1) + ' added: ' + (rb.name || '')); continue; }
      if (!rb) { out.push('Row ' + (i + 1) + ' removed: ' + (ra.name || '')); continue; }
      const pre = 'Row ' + (j + 1) + (rb.name ? ' (' + rb.name + ')' : '') + ': ', x = wa.rows[i], y = wb.rows[j];
      if (ra.name !== rb.name) out.push('Row ' + (j + 1) + ': name “' + ra.name + '” → “' + rb.name + '”');
      for (const k of new Set(Object.keys(x).concat(Object.keys(y)))) {
        if (k === 'name') continue;
        if (k === 'material') {
          if (js(x[k]) === js(y[k])) continue;
          out.push(pre + (ra.material !== rb.material ? 'material ' + ra.material + ' → ' + rb.material : 'the data of material ' + ra.material + ' changed'));
        } else if (k === 'coating') {
          if (js(x[k].items) === js(y[k].items)) continue;
          out.push(pre + (ra.coating !== rb.coating ? 'coating ' + (ra.coating || '—') + ' → ' + (rb.coating || '—') : !!ra.flip !== !!rb.flip ? 'coating ' + ra.coating + ' turned over' : 'the layers of coating ' + ra.coating + ' changed'));
        } else diff(pre, VER_LAB[k] || k.replace(/_/g, ' '), x[k], y[k]);
      }
    }
    const nameAt = (d, i) => (i === null || i === undefined ? 'none' : 'row ' + (i + 1) + (d.rows[i].name ? ' (' + d.rows[i].name + ')' : '')), uidAt = (d, i) => (i === null || i === undefined ? null : byId ? d.rows[i].uid : i);
    if (uidAt(a, wa.stop) !== uidAt(b, wb.stop)) out.push('Stop ' + nameAt(a, wa.stop) + ' → ' + nameAt(b, wb.stop));
    if (js(wa.ambient) !== js(wb.ambient)) out.push('Surrounding medium ' + (a.ambient !== b.ambient ? a.ambient + ' → ' + b.ambient : a.ambient + ': its data changed'));
    diff('', 'Temperature:', wa.thermal, wb.thermal);
    if (js(a.wls) !== js(b.wls)) out.push('Wavelengths ' + a.wls.join(', ') + ' → ' + b.wls.join(', ') + ' nm');
    const sa = a.src || {}, sb = b.src || {}, ka = sa.kind || 'collimated', kb = sb.kind || 'collimated', SRC = { collimated: 'collimated beam', point: 'object points', list: 'ray list' };
    if (ka !== kb) out.push('Light: ' + SRC[ka] + ' → ' + SRC[kb]);
    else if (ka === 'collimated') { if (js(a.fields) !== js(b.fields)) out.push('Fields ' + a.fields.map((q) => '(' + q.join(', ') + ')').join(' ') + ' → ' + b.fields.map((q) => '(' + q.join(', ') + ')').join(' ') + '°'); }
    else if (ka === 'point') { if (js(sa.points) !== js(sb.points)) out.push('Object points changed'); if (!near(sa.aim, sb.aim)) out.push('Pupil radius ' + f(sa.aim) + ' → ' + f(sb.aim) + ' mm'); }
    else if (sa.csv !== sb.csv) out.push('Ray list changed');
    if (ka === 'collimated' && kb === 'collimated' && a.beam !== b.beam) out.push('Beam radius ' + f(a.beam) + ' → ' + f(b.beam) + ' mm');
    if ((sa.fill || 'first') !== (sb.fill || 'first')) out.push('Rays fill the ' + ((sb.fill || 'first') === 'stop' ? 'aperture stop' : 'first vertex plane') + ' now');
    const P = (d) => { const p = d.pol || { kind: 'unpol' }; return POL_NAMES[p.kind] + (p.kind === 'lin' || p.kind === 'ell' ? ' ' + f(p.angle || 0) + '°' : '') + (p.kind === 'ell' ? ', ellipticity ' + f(p.chi || 0) + '°' : ''); };
    if (P(a) !== P(b)) out.push('Input polarization ' + P(a) + ' → ' + P(b));
    if (a.pattern !== b.pattern || a.nrays !== b.nrays) out.push('Ray pattern ' + a.pattern + ' × ' + a.nrays + ' → ' + b.pattern + ' × ' + b.nrays);
    if (js(a.requirements || []) !== js(b.requirements || [])) out.push('Requirements changed');
    if (js(a.mc || null) !== js(b.mc || null)) out.push('Configurations changed');
    const nsOn = (d) => (d.nsc && d.nsc.on ? d.nsc : null); // its form fills in defaults when it is only looked at
    if (js(nsOn(a)) !== js(nsOn(b))) out.push('Non-sequential setup changed');
    return out;
  }
  const verUi = { name: '', cmp: null };
  function showVersions() {
    const vs = state.versions || [];
    const nameIn = h('input', { type: 'text', class: 'in', id: 'ver-name', placeholder: 'Name of this version (e.g., “before aspheres”)', value: verUi.name });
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
        d.length ? h('ul', null, d.slice(0, 60).map((x) => h('li', null, x))) : h('p', null, 'No differences: the lens, the light, and the specs are the same.'));
    }
    const body = [
      h('p', { class: 'hint' }, 'Versions are kept in this design and saved with it. Automatic checkpoints are taken before an optimization, a global search, a design-assistant fix, or a stock-lens substitution; up to ' + VER_MAX + ' versions are kept (the oldest automatic ones go first).'),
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

