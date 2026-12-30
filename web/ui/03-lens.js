  // ═════════ LENS TAB ═════════
  const lens = { nscJob: 0, nscRes: null, nscErr: null, layout: null, rays: [], sel: -1, inspect: null, side: 'surfaces', open: 0, view: { yaw: 0, pitch: 0, scale: 4, cx: 0, cy: 0, fit: true }, err: null };
  function buildLens() {
    const cv = h('canvas', { 'aria-label': 'Lens layout with traced rays. Drag to orbit, pinch to zoom, tap a ray to inspect it.' });
    const vb = (label, fn) => h('button', { class: 'btn sm', type: 'button', onclick: fn }, label);
    const setView = (yaw, pitch) => { lens.view.yaw = yaw; lens.view.pitch = pitch; lens.view.fit = true; drawLens(); };
    const tab = h('section', { class: 'tab split', id: 'tab-lens' },
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1' },
          h('h2', null, 'Layout', h('span', { class: 'status', id: 'lensStatus' }), h('span', { class: 'wlchips', id: 'wlLegend' }), h('span', { class: 'seg', id: 'lensMode' }), h('span', { class: 'viewbtns' }, vb('Side', () => setView(0, 0)), vb('Top', () => setView(0, Math.PI / 2)), vb('3D', () => setView(-0.7, 0.4)), vb('Fit', () => { lens.view.fit = true; drawLens(); }))),
          h('div', { class: 'view' }, cv)),
        h('div', { class: 'tiles', id: 'lensTiles' })),
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1' },
          h('h2', null, h('span', { class: 'seg', id: 'sideSeg' })),
          h('div', { class: 'body', id: 'sideBody' }))));
    lens.cv = cv; lens.tab = 'lens';
    bindView(cv, lens, pickRay);
    return tab;
  }
  function field(label, value, onchange, opts) {
    opts = opts || {};
    // a label with "(mm," or "(mm)" is a length: shown and typed in inches when that unit is chosen
    const isLen = !opts.text && typeof label === 'string' && /\(mm(?=[,)])/.test(label) && INCH();
    if (isLen) label = label.replace(/\(mm(?=[,)])/, '(in');
    const show = (v) => (v === null || v === undefined ? '' : typeof v === 'number' ? locNum(isLen ? String(+(v / 25.4).toFixed(6)) : String(v)) : String(v));
    const inp = h('input', Object.assign({ type: 'text', inputmode: opts.text ? 'text' : 'decimal', value: show(value), id: opts.id, placeholder: opts.placeholder || '' }));
    inp.addEventListener('change', () => {
      if (opts.text) return onchange(inp.value);
      const t = inp.value.trim().toLowerCase();
      if (t === '' || t === 'inf' || t === 'infinity' || t === '∞') return onchange(null);
      const v = parseLoc(t);
      if (!Number.isFinite(v)) { toast('"' + inp.value + '" is not a number'); inp.value = show(value); return; }
      onchange(isLen ? v * 25.4 : v);
    });
    return h('label', { class: 'f' }, label, inp);
  }
  function select(label, value, options, onchange, id) {
    const s = h('select', { id }, options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; const op = h('option', { value: v }, t); if (v === value) op.selected = true; return op; }));
    s.addEventListener('change', () => onchange(s.value));
    return h('label', { class: 'f' }, label, s);
  }
  let uid = 0;
  const nid = (p) => p + '-' + (++uid);
  function renderSource() { if (lens.side === 'rays') renderSide(); }
  function vecFields(label, arr, ids, onchange) {
    return arr.map((v, i) => field(label[i], v, (x) => { arr[i] = x || 0; onchange(); }, { id: ids[i] }));
  }
  function readTextFile(accept, cb) {
    const inp = h('input', { type: 'file', accept, style: 'display:none' });
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => cb(rd.result, f.name);
      rd.onerror = () => toast('Could not read ' + f.name);
      if (/\.stl$/i.test(f.name)) rd.readAsArrayBuffer(f); else rd.readAsText(f);
    });
    document.body.append(inp); inp.click(); setTimeout(() => inp.remove(), 60000);
  }
  function renderRays(body) {
    const sr = state.src, kindSeg = h('span', { class: 'seg' }, [['collimated', 'Collimated beam'], ['point', 'Point source'], ['list', 'Ray list']].map(([k, label]) =>
      h('button', { type: 'button', class: sr.kind === k ? 'on' : '', onclick: () => { if (sr.kind === k) return; if (k === 'point' && !(sr.aim > 0)) sr.aim = state.beam; sr.kind = k; lens.sel = -1; lens.inspect = null; changed(true); } }, label)));
    const wlText = state.wls.map((w) => String(w)).join(', ');
    const wlInput = field('Wavelengths (nm), primary first', wlText, (v) => {
      const list = String(v === null ? '' : v).split(/[,;\s]+/).map(Number).filter((x) => x > 0);
      if (!list.length) { toast('Enter at least one wavelength in nm'); renderSide(); return; }
      state.wls = list.slice(0, 5); state.wl = state.wls[0]; changed(true);
      if (list.length > 5) toast('Up to five wavelengths; extra ones were dropped');
    }, { text: true, id: 'src-wls' });
    const preset = (label, wls) => h('button', { class: 'btn sm', type: 'button', onclick: () => { state.wls = wls.slice(); state.wl = wls[0]; changed(true); } }, label);
    const common = [
      h('div', { class: 'subh' }, 'Wavelengths'),
      h('div', { class: 'form' }, wlInput),
      h('div', { class: 'acts' }, preset('d only', [587.6]), preset('F, d, C', [587.6, 486.1, 656.3]), preset('e, F′, C′', [546.1, 480.0, 643.8]), preset('RGB 450/550/650', [550, 450, 650])),
      h('div', { class: 'subh' }, 'Temperature'),
      h('div', { class: 'form' },
        field('System temperature (°C; empty = as designed)', Number.isFinite(state.tempC) ? state.tempC : '', (v) => { state.tempC = v === null || !Number.isFinite(v) ? null : v; changed(true); }, { id: 'src-temp', allowEmpty: true }),
        Number.isFinite(state.tempC) ? field('Design temperature (°C)', Number.isFinite(state.tempRef) ? state.tempRef : 20, (v) => { state.tempRef = Number.isFinite(v) ? v : 20; changed(true); }, { id: 'src-tref' }) : null,
        Number.isFinite(state.tempC) ? field('Mount expansion (10⁻⁶/K; air spaces)', Number.isFinite(state.mountCte) ? state.mountCte : 23.6, (v) => { state.mountCte = Number.isFinite(v) ? v : 23.6; changed(true); }, { id: 'src-mcte' }) : null),
      Number.isFinite(state.tempC) ? h('p', { class: 'hint' }, thermalNote()) : null,
      h('div', { class: 'subh' }, 'Polarization and medium'),
      h('div', { class: 'form' },
        select('Input polarization', state.pol.kind, [['unpol', 'Unpolarized'], ['lin', 'Linear at angle'], ['rcp', 'Right circular'], ['lcp', 'Left circular'], ['ell', 'Elliptical']], (v) => { state.pol.kind = v; if (v === 'ell' && !Number.isFinite(state.pol.chi)) state.pol.chi = 20; changed(true); }, 'src-pol'),
        state.pol.kind === 'lin' || state.pol.kind === 'ell' ? field(state.pol.kind === 'ell' ? 'Major axis from x (deg)' : 'Angle from x (deg)', state.pol.angle, (v) => { state.pol.angle = v || 0; changed(); }, { id: 'src-pola' }) : null,
        state.pol.kind === 'ell' ? field('Ellipticity (deg, −45 left … +45 right circular)', state.pol.chi || 0, (v) => { state.pol.chi = Math.max(-45, Math.min(45, v || 0)); changed(true); }, { id: 'src-polc' }) : null,
        select('Ambient medium', state.ambient, Object.keys(state.materials), (v) => { state.ambient = v; changed(); }, 'src-amb'),
        h('label', { class: 'f' }, 'Image plane', h('button', { class: 'btn', type: 'button', onclick: () => { focusImage(); changed(true); } }, 'Paraxial focus')),
        h('label', { class: 'f' }, '\u00a0', h('button', { class: 'btn', type: 'button', onclick: bestFocus }, 'Best focus (min RMS)')))];
    const sampling = [
      select('Ray pattern', state.pattern, [['fan_y', 'Fan in y'], ['fan_x', 'Fan in x'], ['cross', 'Cross'], ['grid', 'Grid']], (v) => { state.pattern = v; changed(); }, 'src-pattern'),
      field('Rays across', state.nrays, (v) => { state.nrays = clamp(Math.round(v || 1), 1, 41); changed(); }, { id: 'src-n' })];
    let specific;
    if (sr.kind === 'collimated') {
      const fieldsText = state.fields.map((f) => (f[0] ? f[0] + ', ' + f[1] : String(f[1]))).join('; ');
      let maxField = Math.max(...state.fields.map((f) => Math.hypot(f[0], f[1]))) || 10;
      specific = [h('p', { class: 'hint' }, 'Plane waves at each field angle. Enter angles in degrees separated by semicolons: a single number is an angle in y, a pair is x, y. Up to five fields.'),
        h('div', { class: 'form' },
          field('Field angles (deg)', fieldsText, (v) => {
            const list = String(v === null ? '' : v).split(/[;\n]+/).map((t) => t.trim()).filter(Boolean).map((t) => { const q = t.split(/[,\s]+/).map(Number); return q.length === 1 ? [0, q[0]] : [q[0], q[1]]; });
            if (!list.length || list.some((f) => f.some((x) => !Number.isFinite(x)))) { toast('Enter angles such as 0; 7; 10 or 0, 5; 2, 10'); renderSide(); return; }
            state.fields = list.slice(0, 5); state.field = state.fields[0]; changed(true);
            if (list.length > 5) toast('Up to five fields; extra ones were dropped');
          }, { text: true, id: 'src-fields' }),
          field('Largest field (deg)', maxField, (v) => { if (v > 0) maxField = v; }, { id: 'src-fmax' }),
          h('label', { class: 'f' }, 'Typical set', h('button', { class: 'btn', type: 'button', onclick: () => { state.fields = [[0, 0], [0, +(0.7 * maxField).toFixed(4)], [0, maxField]]; state.field = state.fields[0]; changed(true); } }, '0, 0.7, 1 of largest')),
          field(aimingAtStop() ? 'Beam radius if the stop is unlimited (mm)' : 'Beam radius (mm)', state.beam, (v) => { if (v > 0) state.beam = v; changed(); }, { id: 'src-beam' }), ...sampling)];
    } else if (sr.kind === 'point') {
      const ta = h('textarea', { class: 'in', id: 'src-points', spellcheck: 'false', style: 'min-height:70px', placeholder: 'x, y, z' });
      ta.value = sr.points.map((p) => p.join(', ')).join('\n');
      ta.addEventListener('change', () => {
        const list = ta.value.split(/\n+/).map((t) => t.trim()).filter((t) => t && !t.startsWith('#')).map((t) => t.split(/[,;\s]+/).map(Number));
        const bad = list.findIndex((p) => p.length < 3 || p.slice(0, 3).some((x) => !Number.isFinite(x)) || p[2] >= 0);
        if (!list.length || bad >= 0) { toast(list.length ? 'Point ' + (bad + 1) + ': needs x, y, z with z < 0' : 'Enter at least one point'); renderSide(); return; }
        sr.points = list.slice(0, 5).map((p) => p.slice(0, 3)); sr.pos = sr.points[0]; changed(true);
      });
      specific = [h('p', { class: 'hint' }, 'Rays leave each object point (z < 0, one per line, up to five) and fill the pupil set below.'),
        h('label', { class: 'f' }, 'Object points (mm): x, y, z', ta),
        h('div', { class: 'form' },
          field(aimingAtStop() ? 'Aim radius if the stop is unlimited (mm)' : 'Aim radius at first vertex (mm)', sr.aim, (v) => { if (v > 0) sr.aim = v; changed(); }, { id: 'src-aim' }), ...sampling)];
    } else {
      const parsed = parseRayCsv(sr.csv), ta = h('textarea', { class: 'in', id: 'src-csv', spellcheck: 'false', style: 'min-height:150px', placeholder: 'x, y, z, kx, ky, kz, wavelength nm, polarization' });
      ta.value = sr.csv;
      ta.addEventListener('change', () => { sr.csv = ta.value; lens.sel = -1; lens.inspect = null; changed(true); });
      const fromBeam = () => {
        const lines = ['# x, y, z (mm), kx, ky, kz, wavelength (nm), polarization'].concat(lens.rays.map((r) => r.start.map((x) => +x.toFixed(6)).concat(r.k.map((x) => +x.toFixed(9))).join(', ') + ', ' + +(r.wl * 1000).toFixed(3)));
        sr.csv = lines.join('\n'); changed(true); toast(lens.rays.length + ' rays copied into the list');
      };
      const preview = parsed.rays.slice(0, 12);
      specific = [
        h('p', { class: 'hint' }, 'One ray per line: x, y, z, kx, ky, kz, and optionally a wavelength in nm and a polarization (unpol, x, y, an angle such as 30, rcp, or lcp). A blank wavelength or polarization uses the settings below. The direction need not be normalized. Lines starting with # are ignored.'),
        h('label', { class: 'f' }, 'Rays', ta),
        h('div', { class: 'acts' },
          h('button', { class: 'btn sm', type: 'button', onclick: () => readTextFile('.csv,.txt,text/csv,text/plain', (txt) => { sr.csv = String(txt); changed(true); toast('Rays imported'); }) }, 'Import CSV file'),
          h('button', { class: 'btn sm', type: 'button', onclick: () => { const prev = sr.kind; sr.kind = 'collimated'; recomputeLensNow(); fromBeam(); sr.kind = prev; changed(true); } }, 'Fill from collimated beam'),
          h('button', { class: 'btn sm danger', type: 'button', onclick: () => { sr.csv = ''; changed(true); } }, 'Clear')),
        parsed.errors.length ? h('ul', { class: 'errs' }, parsed.errors.slice(0, 8).map((e) => h('li', null, e))) : null,
        h('p', { class: 'hint' }, parsed.rays.length + ' rays read' + (parsed.rays.length > 12 ? ', first 12 shown' : '') + '.'),
        preview.length ? h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['#', 'x', 'y', 'z', 'kx', 'ky', 'kz', 'λ nm', 'pol'].map((c) => h('th', null, c)))),
          h('tbody', null, preview.map((r, i) => h('tr', null, h('td', null, String(i + 1)), r.r.concat(r.k).map((x) => h('td', null, num(x, 3))), h('td', null, r.wl ? num(r.wl * 1000, 1) : '—'),
            h('td', null, r.jones ? (r.jones[0][0] === 0 && r.jones[1][0] === 0 && r.jones[0][1] === 0 && r.jones[1][1] === 0 ? 'unpol' : 'set') : '—')))))) : null];
    }
    const fill = sr.kind === 'list' ? [] : [
      h('div', { class: 'subh' }, 'Pupil'),
      h('div', { class: 'form' },
        select('Rays fill', sr.fill, [['first', 'A circle on the first surface'], ['stop', 'The aperture stop']], (v) => { sr.fill = v; changed(true); }, 'src-fill'),
        fieldList().length > 1 ? select('Color rays by', colorByField() ? 'field' : 'wavelength', [['field', 'Field'], ['wavelength', 'Wavelength']], (v) => { state.colorBy = v; changed(true); }, 'src-color') : null),
      sr.fill === 'stop' && stopIndex() === null ? h('p', { class: 'hint', style: 'color:var(--bad)' }, 'No surface is marked as the aperture stop. Open a surface and tick "Aperture stop", or rays will fill the first surface instead.') : null,
      sr.fill === 'stop' && stopIndex() !== null ? h('p', { class: 'hint' }, 'Each ray is aimed by iteration so the pupil samples land on a grid across the stop (surface ' + (stopIndex() + 1) + '), for every field and wavelength.') : null];
    body.replaceChildren(h('div', { style: 'display:flex;flex-direction:column;gap:10px' }, h('div', null, kindSeg), ...specific, ...fill, ...common));
  }
  function polyText(terms) { return (terms || []).map((t) => t[0] + ' ' + t[1] + ' ' + t[2]).join('\n'); }
  function parsePoly(text) {
    const out = [], bad = [];
    String(text || '').split(/\r?\n/).forEach((line, i) => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return;
      const v = t.split(/[\s,;]+/).map(Number);
      if (v.length < 3 || v.slice(0, 3).some((x) => !Number.isFinite(x)) || v[0] < 0 || v[1] < 0 || v[0] % 1 || v[1] % 1) bad.push(i + 1); else out.push([v[0], v[1], v[2]]);
    });
    return { terms: out, bad };
  }
  function parseStl(buf) {
    const dv = new DataView(buf), n = buf.byteLength >= 84 ? dv.getUint32(80, true) : -1, out = [];
    if (n >= 0 && buf.byteLength === 84 + 50 * n) {
      for (let i = 0; i < n; i++) { const b = 84 + 50 * i + 12, t = []; for (let k = 0; k < 9; k++) t.push(dv.getFloat32(b + 4 * k, true)); out.push(t); }
      return out;
    }
    const txt = new TextDecoder().decode(new Uint8Array(buf)), v = [];
    for (const m of txt.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) v.push([+m[1], +m[2], +m[3]]);
    if (!v.length || v.length % 3 || v.some((p) => p.some((x) => !Number.isFinite(x)))) throw new Error('no triangles found');
    for (let i = 0; i < v.length; i += 3) out.push(v[i].concat(v[i + 1], v[i + 2]));
    return out;
  }
  const KIND_NAMES = { standard: 'Sphere / conic / asphere', biconic: 'Biconic / cylinder', polynomial: 'XY polynomial freeform', zernike: 'Zernike freeform', qcon: 'Q-con asphere (Forbes)', mesh: 'CAD mesh (STL)' };
  const ZF_NAMES = ['piston', 'tilt x', 'tilt y', 'power', 'astig 0°', 'astig 45°', 'coma x', 'coma y', 'spherical', 'trefoil x', 'trefoil y'];
  const ZS_NAMES = ['piston', 'tilt x', 'tilt y', 'power', 'astig 45°', 'astig 0°', 'coma y', 'coma x', 'trefoil y', 'trefoil x', 'spherical'];
  function coefList(v) {
    const list = String(v === null || v === undefined ? '' : v).split(/[,;\s]+/).filter((x) => x !== '').map(Number);
    return list.some((x) => !Number.isFinite(x)) ? null : list;
  }
  function surfaceSummary(r) {
    const shape = r.kind === 'mesh' ? 'mesh ' + (r.mesh ? r.mesh.length + ' tri' : 'empty') : r.kind === 'polynomial' ? 'freeform' : r.kind === 'zernike' ? 'Zernike (' + (r.zern || []).filter((x) => x).length + ')' : r.kind === 'qcon' ? 'Q-con' : r.kind === 'biconic' ? 'Ry ' + (r.radius ? num(r.radius, 2) : 'flat') + ', Rx ' + (r.rx ? num(r.rx, 2) : 'flat') : (r.radius ? 'R ' + lenNum(r.radius, 2) : 'flat') + ((r.asph || []).length ? ' asph' : '');
    if (r.ns) return 'side face (non-sequential) · ' + shape + ' · ' + (r.nsFront || 'amb').replace('amb', 'ambient').replace(/^row:(\d+)/, (m, k) => 'after ' + (+k + 1)).replace('mat:', '') + ' | ' + (r.nsBack === 'self' || !r.nsBack ? (r.cry ? r.cry + ' crystal' : r.material) : 'after ' + (+r.nsBack.slice(4) + 1));
    return (r.dep ? 'depolarizer · ' : '') + (r.smode ? r.smode + ' · ' : '') + shape + ' · t ' + lenNum(r.thickness, 2) + ' · ' + (r.mirror ? 'mirror' : r.cry ? r.cry + ' crystal (' + r.cryMode + ')' : r.material) + (r.place === 'global' ? ' · global' : (r.tx || r.ty || r.tz ? ' · tilted' : '') + (r.dx || r.dy ? ' · decentered' : ''));
  }
  // the medium met before surface i is a crystal (static: mirrors keep the medium)
  function crystalBefore(i) {
    let c = false;
    for (let j = 0; j < i; j++) { const q = state.rows[j]; if (!q.mirror && !q.ns) c = !!q.cry; }
    return c;
  }
  function crystalFields(r, mats) {
    const bi = r.cry === 'biaxial';
    const eul = r.cryEuler || [0, 0, 0];
    return [h('div', { class: 'subh' }, bi ? 'Biaxial crystal' : 'Uniaxial crystal'),
      h('div', { class: 'form' },
        select(bi ? 'n_x' : 'n_o (ordinary)', r.cryNo, mats, (v) => { r.cryNo = v; changed(true); }, nid('s-cno')),
        select(bi ? 'n_y' : 'n_e (extraordinary)', r.cryNe, mats, (v) => { r.cryNe = v; changed(true); }, nid('s-cne')),
        bi ? select('n_z', r.cryN3, mats, (v) => { r.cryN3 = v; changed(true); }, nid('s-cn3')) : null,
        ...(bi ? [field('Euler φ (deg)', eul[0], (v) => { r.cryEuler = [v || 0, eul[1], eul[2]]; changed(true); }, { id: nid('s-ce0') }), field('Euler θ (deg)', eul[1], (v) => { r.cryEuler = [eul[0], v || 0, eul[2]]; changed(true); }, { id: nid('s-ce1') }), field('Euler ψ (deg)', eul[2], (v) => { r.cryEuler = [eul[0], eul[1], v || 0]; changed(true); }, { id: nid('s-ce2') })]
          : [field('Optic axis: angle from ' + ((r.cryFrame || 'local') === 'global' ? 'global z' : 'surface normal') + ' (deg)', r.cryTheta, (v) => { r.cryTheta = v || 0; changed(true); }, { id: nid('s-cth') }), field('Optic axis: azimuth from ' + ((r.cryFrame || 'local') === 'global' ? 'global x' : 'local x') + ' (deg)', r.cryPhi, (v) => { r.cryPhi = v || 0; changed(true); }, { id: nid('s-cph') })]),
        select('Axes given in', r.cryFrame || 'local', [['local', 'Surface frame'], ['global', 'Global frame']], (v) => { r.cryFrame = v; changed(true); }, nid('s-cfr')),
        select('Traced mode', r.cryMode, (bi ? [] : [['o', 'Ordinary (o)'], ['e', 'Extraordinary (e)']]).concat([['slow', 'Slow (higher index)'], ['fast', 'Fast (lower index)']]), (v) => { r.cryMode = v; changed(true); }, nid('s-cmode')),
        field('Optical rotation (deg/mm, + = dextro)', r.cryRot || 0, (v) => { r.cryRot = v || 0; changed(true); }, { id: nid('s-crot') }),
        field('…given at wavelength (nm)', r.cryRotWl || 589.3, (v) => { if (v > 0) r.cryRotWl = v; changed(true); }, { id: nid('s-crwl') })),
      h('p', { class: 'hint' }, (bi ? 'Principal indices along crystal axes turned from the chosen frame by Z-Y-Z Euler angles. ' : 'Axis angle 0° = along the normal (or global z); 90° = in the surface (x–y) plane. ') + 'Optical rotation adds gyration (exact along a uniaxial optic axis; Biot λ⁻² dispersion): right-handed quartz is +21.72°/mm at 589.3 nm. The tracer follows one mode; Polarization → "Birefringence: ray doubling" traces every mode combination, including reflections inside the crystal, and recombines them. Coatings on crystal faces are solved with the full anisotropic boundary conditions.')];
  }
  function depFields(r) {
    const out = [h('div', { class: 'subh' }, 'Depolarization'),
      h('div', { class: 'form' }, select('Depolarizer', r.dep || '', [['', 'None'], ['ideal', 'Ideal depolarizer'], ['partial', 'Partial: diag(1, a, a, b)'], ['custom', 'Measured / custom Mueller matrix']], (v) => { r.dep = v; changed(true); }, nid('s-dep')),
        r.dep ? select('Acts', r.depCombine || 'after', [['after', 'After the surface response (diffusing layer)'], ['replace', 'Replaces the surface response']], (v) => { r.depCombine = v; changed(true); }, nid('s-depc')) : null,
        r.dep ? select('Matrix frame', r.depFrame || 'global', [['global', 'Global transverse (x′, y′)'], ['sp', 'Local (s, p) of each ray']], (v) => { r.depFrame = v; changed(true); }, nid('s-depf')) : null,
        r.dep === 'partial' ? field('a: linear polarization kept', r.depA, (v) => { r.depA = v; changed(true); }, { id: nid('s-depa') }) : null,
        r.dep === 'partial' ? field('b: circular polarization kept', r.depB, (v) => { r.depB = v; changed(true); }, { id: nid('s-depb') }) : null,
        r.dep ? select('Correlation across the pupil', r.depCorr || '', [['', 'Full (shared modes)'], ['partial', 'Partial: Gaussian, length ℓ']], (v) => { r.depCorr = v; changed(true); }, nid('s-depcorr')) : null,
        r.dep && r.depCorr === 'partial' ? field('Correlation length ℓ on the surface (mm)', r.depL, (v) => { r.depL = Math.max(+v || 0, 0); changed(true); }, { id: nid('s-depl') }) : null,
        r.dep && r.depCorr === 'partial' ? field('Specular amplitude μ (mean ⟨J⟩ = μ·I)', r.depMu, (v) => { r.depMu = +v || 0; changed(true); }, { id: nid('s-depmu') }) : null)];
    if (!r.dep) return out;
    if (r.dep === 'custom') {
      const ta = h('textarea', { class: 'in', id: nid('s-depm'), rows: 4, spellcheck: 'false', style: 'font-family:var(--mono)' });
      ta.value = r.depM || '';
      ta.addEventListener('change', () => { r.depM = ta.value; if (!depMatrix(r)) toast('The Mueller matrix needs 16 numbers, row by row'); changed(true); });
      out.push(h('label', { class: 'f', style: 'grid-column:1/-1' }, 'Mueller matrix, 4 rows of 4 (normalized or not)', ta));
    }
    const m = depMatrix(r);
    let info = 'Enter 16 numbers.';
    if (m) {
      try {
        const d = call({ cmd: 'mueller_decompose', mueller: m });
        const ev = d.coherency_eigenvalues.map((x) => num(x / Math.max(1e-300, 2 * m[0][0]), 3)).join(', ');
        info = (d.physical ? 'Physically realizable' : 'Not physical: negative eigenvalues are clipped (Cloude filtering), so the traced matrix differs from this one') + ' · component weights (eigenvalues of the coherency matrix H / tr H): ' + ev + ' · ' + d.components + ' Jones component' + (d.components === 1 ? '' : 's') + ' · depolarization index ' + num(d.depolarization_index, 4) + '.';
      } catch (e) { info = e.message; }
    }
    if (r.depCorr === 'partial') {
      const mx = m ? Math.sqrt(Math.max((m[0][0] + m[1][1] + m[2][2] + m[3][3]) / 4, 0)) : NaN;
      out.push(h('p', { class: 'hint' }, 'Partial correlation: rays meeting the surface d apart share W = vec⟨J⟩vec⟨J⟩† + exp(−d²/2ℓ²)(H − vec⟨J⟩vec⟨J⟩†). The mean ⟨J⟩ = μI is the specular part that stays coherent at any distance; the rest decorrelates over ℓ. Single-ray results are unchanged; the Mueller PSF is computed from coherent modes (up to ' + 1536 + '; long lengths need few). ℓ → ∞ with μ = 0 equals full correlation; ℓ → 0 leaves only the specular part coherent. ' + (r.dep !== 'custom' && Number.isFinite(mx) ? 'For this matrix μ can be at most ' + num(mx, 4) + ' (when the matrix is diagonal).' : 'μ must leave H − vec⟨J⟩vec⟨J⟩† positive semidefinite.')));
    }
    out.push(h('p', { class: 'hint' }, info + ' The ray is split into the components Jᵢ = √λᵢ unvec(cᵢ) of the spectral decomposition of H, each traced as a PRT matrix and recombined incoherently (exactly Mueller calculus along one ray). "Local (s, p)" follows the paper\'s convention; "global transverse" shares the components across the pupil in a fixed frame, which makes the Mueller PSF well defined for a spatially uniform depolarizer. Both give the same single-ray result for a rotation-invariant matrix such as diag(1, a, a, b).'));
    return out;
  }
  function surfaceEditor(r, i) {
    const mats = Object.keys(state.materials), coats = [['', 'Uncoated']].concat(Object.keys(state.coatings).map((k) => [k, k]));
    const upd = (k) => (v) => { r[k] = v; changed(true); };
    const num0 = (k) => (v) => { r[k] = v || 0; changed(true); };
    const ck = (label, key) => h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id: nid('s-' + key) }); c.checked = !!r[key]; c.addEventListener('change', () => { r[key] = c.checked; changed(true); }); return c; })(), label);
    // shape
    let shape;
    if (r.kind === 'biconic') shape = [field('Radius in y (mm, blank = flat)', r.radius, upd('radius'), { id: nid('s-r'), placeholder: 'flat' }), field('Conic in y', r.conic, num0('conic'), { id: nid('s-k') }),
      field('Radius in x (mm, blank = flat)', r.rx, upd('rx'), { id: nid('s-rx'), placeholder: 'flat' }), field('Conic in x', r.kx, num0('kx'), { id: nid('s-kx') })];
    else if (r.kind === 'polynomial') {
      const ta = h('textarea', { class: 'in', id: nid('s-poly'), spellcheck: 'false', placeholder: 'i j coefficient' });
      ta.value = polyText(r.poly);
      ta.addEventListener('change', () => { const q = parsePoly(ta.value); r.poly = q.terms; if (q.bad.length) toast('Ignored line ' + q.bad.join(', ') + ': each line needs whole-number powers i, j, and a coefficient'); changed(true); });
      shape = [field('Base radius (mm, blank = flat)', r.radius, upd('radius'), { id: nid('s-r'), placeholder: 'flat' }), field('Base conic', r.conic, num0('conic'), { id: nid('s-k') }),
        h('label', { class: 'f', style: 'grid-column:1/-1' }, 'Terms a·xⁱ·yʲ, one per line: i  j  a', ta)];
    } else if (r.kind === 'zernike' || r.kind === 'qcon') {
      const zk = r.kind === 'zernike', key = zk ? 'zern' : 'qc';
      const ta = h('textarea', { class: 'in', id: nid('s-ffc'), rows: 3, spellcheck: 'false', placeholder: zk ? 'Z1, Z2, Z3, … (mm)' : 'a0, a1, a2, … (mm)', style: 'font-family:var(--mono)' });
      ta.value = (r[key] || []).join(', ');
      ta.addEventListener('change', () => { const l = coefList(ta.value); if (!l) { toast('Coefficients must be numbers'); ta.value = (r[key] || []).join(', '); return; } if (zk && r.zset !== 'standard' && l.length > 37) toast('Fringe Zernike has 37 terms; the rest are ignored'); r[key] = l; changed(true); });
      const names = zk ? (r.zset === 'standard' ? ZS_NAMES : ZF_NAMES).map((nm, j) => 'Z' + (j + 1) + ' ' + nm).join(' · ') : '';
      shape = [field('Base radius (mm, blank = flat)', r.radius, upd('radius'), { id: nid('s-r'), placeholder: 'flat' }), field('Base conic', r.conic, num0('conic'), { id: nid('s-k') }),
        zk ? select('Zernike set', r.zset || 'fringe', [['fringe', 'Fringe (37 terms, unnormalized)'], ['standard', 'Standard (Noll, normalized)']], upd('zset'), nid('s-zset')) : null,
        field('Normalization radius (mm, blank = semi-diameter)', r.normR, (v) => { r.normR = v > 0 ? v : null; changed(true); }, { id: nid('s-nr'), placeholder: 'semi-diameter' }),
        h('label', { class: 'f', style: 'grid-column:1/-1' }, zk ? 'Zernike sag coefficients Z1, Z2, … (mm), comma or space separated' : 'Q-con coefficients a₀, a₁, … (mm)', ta),
        h('p', { class: 'hint', style: 'grid-column:1/-1' }, zk ? 'Sag = conic base + Σ Zⱼ(r/R, θ) with R the normalization radius. ' + names + ' …' : 'Forbes Q-con: sag = conic base + u⁴ Σ aₘ Qₘ(u²), u = r/R. Q₀ = 1, so a₀ alone is the r⁴ term a₀/R⁴; the higher terms are orthogonal in slope and tolerate large departures well.')];
    } else if (r.kind === 'mesh') {
      shape = [h('div', { style: 'grid-column:1/-1;display:flex;flex-direction:column;gap:6px' },
        h('p', { class: 'hint' }, r.mesh && r.mesh.length ? (r.meshName || 'Mesh') + ': ' + r.mesh.length + ' triangles. Coordinates are in the surface frame; "Center on vertex" moves the center of the model onto the axis and its lowest point to z = 0. Faceted surfaces have no paraxial power, so first-order data is not shown.' : 'No mesh loaded. Import an STL file exported from your CAD program (binary or ASCII).'),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => readTextFile('.stl,model/stl,application/sla', (buf, name) => {
          try { r.mesh = parseStl(buf); r.meshName = name; changed(true); toast(name + ': ' + r.mesh.length + ' triangles'); if (r.mesh.length > 60000) toast('Large mesh: saving it in this browser may fail'); } catch (e) { toast('Could not read ' + name + ': ' + e.message); }
        }) }, r.mesh && r.mesh.length ? 'Replace STL' : 'Import STL'))),
        field('Scale (mm per file unit)', r.meshScale, (v) => { if (v > 0) r.meshScale = v; changed(true); }, { id: nid('s-ms') }),
        select('Model placement', r.meshCenter ? 'c' : 'f', [['c', 'Center on vertex'], ['f', 'File coordinates']], (v) => { r.meshCenter = v === 'c'; changed(true); }, nid('s-mc'))];
    } else {
      const as = field('Asphere a4, a6, a8, … (comma separated)', (r.asph || []).join(', '), (v) => {
        const list = String(v === null ? '' : v).split(/[,;\s]+/).filter((x) => x !== '').map(Number);
        if (list.some((x) => !Number.isFinite(x))) { toast('Asphere coefficients must be numbers'); renderSide(); return; }
        r.asph = list; changed(true);
      }, { text: true, id: nid('s-asph'), placeholder: 'none' });
      shape = [field('Radius (mm, blank = flat)', r.radius, upd('radius'), { id: nid('s-r'), placeholder: 'flat' }), field('Conic constant', r.conic, num0('conic'), { id: nid('s-k') }), as];
    }
    // aperture
    const apSel = select('Shape', r.ap, [['circular', 'Circular'], ['annular', 'Annular'], ['rect', 'Rectangular'], ['ellipse', 'Elliptical'], ['none', 'Unlimited']], (v) => {
      if ((v === 'rect' || v === 'ellipse') && !(r.hx > 0)) { r.hx = r.sd || 10; r.hy = r.sd || 10; }
      r.ap = v; changed(true);
    }, nid('s-ap'));
    const apFields = r.ap === 'circular' ? [field('Semi-diameter (mm)', r.sd, upd('sd'), { id: nid('s-sd'), placeholder: 'unlimited' })]
      : r.ap === 'annular' ? [field('Inner radius (mm)', r.inner, num0('inner'), { id: nid('s-in') }), field('Outer radius (mm)', r.sd, upd('sd'), { id: nid('s-sd') })]
      : r.ap === 'rect' || r.ap === 'ellipse' ? [field('Half-width in x (mm)', r.hx, num0('hx'), { id: nid('s-hx') }), field('Half-height in y (mm)', r.hy, num0('hy'), { id: nid('s-hy') })] : [];
    // placement
    const placeSel = select('Placement', r.place, [['axis', 'Along the axis'], ['global', 'Global coordinates']], (v) => {
      if (v === 'global' && r.place !== 'global' && lens.layout && lens.layout.surfaces[i]) { const o = lens.layout.surfaces[i].origin; r.g = [+o[0].toFixed(6), +o[1].toFixed(6), +o[2].toFixed(6), r.tx || 0, r.ty || 0, r.tz || 0]; }
      r.place = v; changed(true);
    }, nid('s-place'));
    const placeFields = r.place === 'global'
      ? vecFields(['Vertex x (mm)', 'Vertex y (mm)', 'Vertex z (mm)', 'Tilt about x (deg)', 'Tilt about y (deg)', 'Tilt about z (deg)'], r.g, ['x', 'y', 'z', 'tx', 'ty', 'tz'].map((k) => nid('s-g' + k)), () => changed(true))
      : [field('Decenter x (mm)', r.dx || 0, num0('dx'), { id: nid('s-dx') }), field('Decenter y (mm)', r.dy || 0, num0('dy'), { id: nid('s-dy') }),
        field('Tilt about x (deg)', r.tx || 0, num0('tx'), { id: nid('s-tx') }), field('Tilt about y (deg)', r.ty || 0, num0('ty'), { id: nid('s-ty') }), field('Tilt about z (deg)', r.tz || 0, num0('tz'), { id: nid('s-tz') })];
    return h('div', { class: 'edit' },
      h('div', { class: 'form' }, field('Name', r.name, (v) => { r.name = v; changed(true); }, { text: true, id: nid('s-name') }),
        select('Surface type', r.kind, Object.keys(KIND_NAMES).map((k) => [k, KIND_NAMES[k]]), upd('kind'), nid('s-kind'))),
      h('div', { class: 'subh' }, 'Shape'), h('div', { class: 'form' }, shape),
      h('div', { class: 'subh' }, 'Clear aperture'), h('div', { class: 'form' }, apSel, apFields),
      h('div', { class: 'acts' }, h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id: nid('s-stop') }); c.checked = !!r.stop; c.addEventListener('change', () => { state.rows.forEach((q) => { q.stop = false; }); r.stop = c.checked; if (c.checked && state.src.kind !== 'list') state.src.fill = 'stop'; changed(true); }); return c; })(), 'Aperture stop')),
      h('div', { class: 'subh' }, 'Position'), h('div', { class: 'form' }, placeSel, field('Thickness to next (mm)', r.thickness, num0('thickness'), { id: nid('s-t') }), ...placeFields,
        select('Axis after this surface', r.follow || 'None', [['None', 'Unchanged'], ['Tilt', 'Follows the tilt'], ['Fold', 'Folds (reflection)']], upd('follow'), nid('s-follow'))),
      r.place === 'global' && !r.ns ? h('p', { class: 'hint' }, 'Global tilts are R = Rx·Ry·Rz from the global axes. Thickness still moves the running axis on to the next surface.') : null,
      h('div', { class: 'acts' }, ck('Non-sequential only (a side face for ray splitting)', 'ns')),
      r.ns ? h('div', { class: 'form' },
        select('Medium on the −z side of the surface', r.nsFront || 'amb', [['amb', 'Ambient (' + state.ambient + ')']].concat(state.rows.map((q, k) => [k, q]).filter(([k, q]) => k !== i && !q.ns && !q.mirror).map(([k, q]) => ['row:' + k, 'Medium after ' + (k + 1) + ' (' + (q.cry ? q.cry + ' crystal' : q.material) + ')'])).concat(mats.map((m) => ['mat:' + m, m])), (v) => { r.nsFront = v; changed(true); }, nid('s-nsf')),
        select('Medium on the +z side', r.nsBack || 'self', [['self', 'This row\'s medium (below)']].concat(state.rows.map((q, k) => [k, q]).filter(([k, q]) => k !== i && !q.ns && !q.mirror).map(([k, q]) => ['row:' + k, 'Medium after ' + (k + 1) + ' (' + (q.cry ? q.cry + ' crystal' : q.material) + ')'])), (v) => { r.nsBack = v; changed(true); }, nid('s-nsb'))) : null,
      r.ns ? h('p', { class: 'hint' }, 'Sequential tracing skips this row and its thickness is ignored; it does not move the axis. Ghosts → "Polarization ray splitting" adds it to the scene, so light rejected by a prism (a totally reflected o-ray, say) can leave through it. Place it with global coordinates; +z is the surface normal. "Medium after k" copies that row\'s medium, crystal axes included.') : null,
      h('div', { class: 'subh' }, 'Material and coating'),
      h('div', { class: 'form' }, r.mirror ? null : select('Medium type', r.cry || '', [['', 'Isotropic'], ['uniaxial', 'Uniaxial crystal'], ['biaxial', 'Biaxial crystal']], (v) => { r.cry = v; if (v === 'biaxial' && (r.cryMode === 'o' || r.cryMode === 'e')) r.cryMode = 'slow'; if (v === 'uniaxial' && !r.cryMode) r.cryMode = 'o'; changed(true); }, nid('s-cry')),
        r.cry && !r.mirror ? null : select(r.mirror ? 'Substrate behind mirror' : 'Medium after surface', r.material, mats, upd('material'), nid('s-mat')), select('Coating', r.coating, coats, upd('coating'), nid('s-coat'))),
      r.cry && !r.mirror ? crystalFields(r, mats) : null,
      crystalBefore(i) ? h('div', { class: 'form' }, select('Mode after a reflection here (inside the crystal)', r.reflMode || '', [['', 'Same as the incident mode'], ['o', 'Ordinary (o)'], ['e', 'Extraordinary (e)'], ['slow', 'Slow'], ['fast', 'Fast']], (v) => { r.reflMode = v; changed(true); }, nid('s-rmode'))) : null,
      h('div', { class: 'acts' }, ck('Mirror', 'mirror'), ck('Reverse coating layer order', 'flip')),
      h('div', { class: 'form' }, select('Surface mode', r.smode || '', [['', 'Automatic (refract, or reflect if a mirror)'], ['refract', 'Refract only'], ['reflect', 'Reflect only'], ['split', 'Reflect and refract (non-sequential)'], ['absorb', 'Absorb (baffle, beam dump)'], ['pass', 'Pass through (dummy surface)']], (v) => { r.smode = v; changed(true); }, nid('s-smode'))),
      ...depFields(r), ...gratingFields(r, mats), ...stressFields(r), ...taperFields(r), ...grinFields(r), ...scatterFields(r),
      h('div', { class: 'acts' },
        h('button', { class: 'btn sm', type: 'button', onclick: () => { state.rows.splice(i, 0, row('', null, 1, r.material, r.sd)); lens.open = i; changed(true); } }, 'Insert before'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { state.rows.splice(i + 1, 0, row('', null, 1, r.material, r.sd)); lens.open = i + 1; changed(true); } }, 'Insert after'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { state.rows.splice(i + 1, 0, clone(r)); lens.open = i + 1; changed(true); } }, 'Duplicate'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { if (i > 0) { state.rows.splice(i - 1, 0, state.rows.splice(i, 1)[0]); lens.open = i - 1; changed(true); } } }, 'Move up'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { if (i < state.rows.length - 1) { state.rows.splice(i + 1, 0, state.rows.splice(i, 1)[0]); lens.open = i + 1; changed(true); } } }, 'Move down'),
        h('button', { class: 'btn sm danger', type: 'button', onclick: () => { if (state.rows.length > 1) { state.rows.splice(i, 1); lens.open = -1; changed(true); } else toast('A system needs at least one surface'); } }, 'Delete')));
  }
  /** Birefringent ridge (uniaxial: optic axis tilted θ from the normal toward azimuth φ from the grating vector) and profile. */
  const SLICED = ['blazed', 'sinusoidal', 'slanted'];
  function gratingAniso(profile, bire, no, ne, th, ph, slices, slant) {
    if (SLICED.includes(profile)) {
      const out = { profile, slices: Math.max(1, Math.min(200, Math.round(+slices || 16))) };
      if (profile === 'slanted') out.slant_deg = +slant || 0;
      return out;
    }
    const out = { profile: profile === 'pg' ? 'polarization' : 'lamellar' };
    if (bire || profile === 'pg') out.ridge_medium = { Biaxial: { n: [matWire(no), matWire(no), matWire(ne)], phi_deg: +ph || 0, theta_deg: +th || 0, psi_deg: 0 } };
    return out;
  }
  function anisoFields(o, mats, prefix, onSet) {
    const pg = o.grProfile === 'pg', sl = SLICED.includes(o.grProfile);
    return [select('Profile', o.grProfile || 'lamellar', [['lamellar', 'Binary ridges (lamellar)'], ['blazed', 'Sawtooth (blazed)'], ['sinusoidal', 'Sinusoidal'], ['slanted', 'Slanted ridges'], ['pg', 'Liquid-crystal polarization grating']], (v) => { o.grProfile = v; onSet(); }, prefix + 'prof'),
      sl ? field('Slices (staircase steps)', o.grSlices || 16, (v) => { o.grSlices = v; onSet(); }, { id: prefix + 'sl' }) : null,
      o.grProfile === 'slanted' ? field('Slant from the normal (°)', o.grSlant || 0, (v) => { o.grSlant = v; onSet(); }, { id: prefix + 'sa' }) : null,
      pg || sl ? null : select('Ridge medium', o.grBire ? 'bire' : 'iso', [['iso', 'Isotropic'], ['bire', 'Birefringent (uniaxial)']], (v) => { o.grBire = v === 'bire'; onSet(); }, prefix + 'bire'),
      pg || o.grBire ? select('Ordinary index', o.grNo, mats, (v) => { o.grNo = v; onSet(); }, prefix + 'no') : null,
      pg || o.grBire ? select('Extraordinary index', o.grNe, mats, (v) => { o.grNe = v; onSet(); }, prefix + 'ne') : null,
      pg || o.grBire ? field(pg ? 'Director tilt from the normal (°, 90 = in plane)' : 'Optic axis tilt from the normal (°)', o.grAxTh, (v) => { o.grAxTh = v; onSet(); }, { id: prefix + 'th' }) : null,
      pg || o.grBire ? field(pg ? 'Director azimuth at x = 0 (° from the grating vector)' : 'Optic axis azimuth (° from the grating vector)', o.grAxPh, (v) => { o.grAxPh = v; onSet(); }, { id: prefix + 'ph' }) : null];
  }
  function scatterFields(r) {
    const n0 = (k, lo, hi) => (v) => { if (v === null || !Number.isFinite(v) || (lo !== undefined && v < lo) || (hi !== undefined && v > hi)) { toast('Enter a number' + (lo !== undefined ? ' from ' + lo : '') + (hi !== undefined ? ' to ' + hi : '')); renderSide(); return; } r[k] = v; changed(true); };
    const out = [h('div', { class: 'subh' }, 'Scatter (stray light)'),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'Used by the Ghosts tab only: this fraction (TIS) of the light leaving the surface specularly is scattered instead, sampled on a grid of directions weighted by the BSDF. Scattered light keeps the specular polarization; the depolarized fraction is reported.'),
      h('div', { class: 'form' }, select('Scatter model', r.sc || '', [['', 'None'], ['lambertian', 'Lambertian (rough, paint)'], ['gaussian', 'Gaussian about the specular direction'], ['harvey', 'Harvey (polished optics)']], (v) => { r.sc = v; changed(true); }, nid('s-sc')))];
    if (!r.sc) return out;
    out.push(h('div', { class: 'form' },
      field('TIS (fraction scattered)', r.scTis, n0('scTis', 0, 1), { id: nid('s-sct') }),
      select('Scattering side', r.scSide || '', [['', r.mirror ? 'Reflection' : 'Both'], ['reflect', 'Reflection'], ['transmit', 'Transmission'], ['both', 'Both']], (v) => { r.scSide = v; changed(true); }, nid('s-scs')),
      r.sc === 'gaussian' ? field('Width σ (deg)', r.scSigma, n0('scSigma', 1e-3, 60), { id: nid('s-scg') }) : null,
      r.sc === 'harvey' ? field('Slope s (negative)', r.scSlope, n0('scSlope', -6, 0), { id: nid('s-sch') }) : null,
      r.sc === 'harvey' ? field('Roll-off l (direction cosine)', r.scRoll, n0('scRoll', 1e-6, 1), { id: nid('s-scl') }) : null,
      field('Depolarized fraction', r.scDepol, n0('scDepol', 0, 1), { id: nid('s-scd') }),
      select('Directions', r.scRings + '×' + r.scAz, [['3×8', '24 (3 rings × 8)'], ['4×12', '48 (4 × 12)'], ['6×16', '96 (6 × 16)'], ['8×24', '192 (8 × 24)']], (v) => { const [a, b] = v.split('×').map(Number); r.scRings = a; r.scAz = b; changed(true); }, nid('s-scn'))));
    return out;
  }
  function stressFields(r) {
    const n0 = (k, lo) => (v) => { if (v === null || !Number.isFinite(v) || (lo !== undefined && v <= lo)) { toast('Enter a number' + (lo !== undefined ? ' > ' + lo : '')); renderSide(); return; } r[k] = v; changed(true); };
    const out = [h('div', { class: 'subh' }, 'Stress birefringence'),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'Weak linear birefringence in the glass after this surface, from mounting or residual stress, in nm of path difference per cm (glass specifications quote 2–10 nm/cm for precision annealing). Each ray picks it up along its path; the slow axis lies in this surface’s x–y plane.'),
      h('div', { class: 'form' }, select('Pattern', r.st || '', [['', 'None'], ['uniform', 'Uniform'], ['radial', 'Radial (r/R)^p, edge-loaded disc'], ['thermal', 'From a radial temperature difference']], (v) => { r.st = v; if ((v === 'radial' || v === 'thermal') && !(r.stR > 0)) r.stR = r.sd || 10; changed(true); }, nid('s-st')))];
    if (!r.st) return out;
    if (r.st === 'thermal') {
      out.push(h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'The element is ΔT warmer at radius R than at its center, the temperature rising as r² (heating by absorbed light makes ΔT negative). A free disc then has σ_r − σ_θ = αEΔT·r²/(2R²) and birefringence K(σ_r − σ_θ); α comes from the glass’s thermal data (else 7.1e-6/K).'),
        h('div', { class: 'form' }, field('ΔT edge − center (K)', r.stDT, n0('stDT'), { id: nid('s-stdt') }), field('R (mm)', r.stR, n0('stR', 0), { id: nid('s-str2') }),
          field('Young’s modulus (GPa)', r.stE, n0('stE', 0), { id: nid('s-ste') }), field('Stress-optic K (10⁻¹²/Pa)', r.stK, n0('stK'), { id: nid('s-stk') })));
      return out;
    }
    out.push(h('div', { class: 'form' },
      field(r.st === 'radial' ? 'Birefringence at R (nm/cm; < 0: slow axis tangential)' : 'Birefringence (nm/cm)', r.stB, n0('stB'), { id: nid('s-stb') }),
      r.st === 'uniform' ? field('Slow axis (deg from local x)', r.stAng, n0('stAng'), { id: nid('s-sta') }) : null,
      r.st === 'radial' ? field('R (mm)', r.stR, n0('stR', 0), { id: nid('s-str') }) : null,
      r.st === 'radial' ? field('Power p', r.stP, (v) => { if (!(v >= 0)) { toast('Power must be ≥ 0'); renderSide(); return; } r.stP = v; changed(true); }, { id: nid('s-stp') }) : null));
    return out;
  }
  function taperFields(r) {
    if (!r.coating) return [];
    const up = (k) => (v) => { if (v === null || !Number.isFinite(v)) { toast('Enter a number'); renderSide(); return; } r[k] = v; changed(true); };
    return [h('div', { class: 'subh' }, 'Coating uniformity'),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'Films come out thinner where a curved surface slopes away from the source. Every layer is scaled by |cos θ|^p · (1 + a₂ sin²θ), θ being the local slope; p = 1 is typical of a fixed source, 0 is a uniform coating.'),
      h('div', { class: 'form' }, field('Exponent p', r.taper || 0, up('taper'), { id: nid('s-tap') }), field('a₂', r.taperA2 || 0, up('taperA2'), { id: nid('s-tap2') }))];
  }
  function grinFields(r) {
    const g = r.grin;
    const out = [h('div', { class: 'subh' }, 'Gradient index'),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'The glass after this surface becomes a gradient-index medium: n = n₀ + nr2·r² + nr4·r⁴ + nz1·z + nz2·z², with n₀ the glass’s own index (so it keeps its dispersion), r and z in this surface’s frame. Rays bend continuously inside it. A rod with nr2 = −n₀g²/2 has a pitch of 2π/g.'),
      h('div', { class: 'form' }, select('Medium', g ? 'grin' : '', [['', 'Homogeneous'], ['grin', 'Gradient index']], (v) => { r.grin = v ? (r.grin || { nr2: -0.05, nr4: 0, nz1: 0, nz2: 0 }) : null; changed(true); }, nid('s-grin')))];
    if (!g || r.mirror) return out;
    const up = (k) => (v) => { if (v === null || !Number.isFinite(v)) { toast('Enter a number'); renderSide(); return; } r.grin = Object.assign({}, r.grin, { [k]: v }); changed(true); };
    out.push(h('div', { class: 'form' },
      field('nr2 (1/mm²)', g.nr2 || 0, up('nr2'), { id: nid('s-gr2') }), field('nr4 (1/mm⁴)', g.nr4 || 0, up('nr4'), { id: nid('s-gr4') }),
      field('nz1 (1/mm)', g.nz1 || 0, up('nz1'), { id: nid('s-gz1') }), field('nz2 (1/mm²)', g.nz2 || 0, up('nz2'), { id: nid('s-gz2') }),
      field('Step (mm)', g.step_mm || 0.05, (v) => { if (!(v > 0)) { toast('Step must be > 0'); renderSide(); return; } r.grin = Object.assign({}, r.grin, { step_mm: v }); changed(true); }, { id: nid('s-gst') })));
    return out;
  }
  function gratingFields(r, mats) {
    const num0 = (k, lo) => (v) => { if (v === null || !Number.isFinite(v) || (lo !== undefined && v < lo)) { toast('Enter a number' + (lo !== undefined ? ' ≥ ' + lo : '')); renderSide(); return; } r[k] = v; changed(true); };
    const out = [h('div', { class: 'subh' }, 'Grating'), h('div', { class: 'form' }, select('Ruled grating', r.gr || '', [['', 'None'], ['rcwa', 'Lamellar, rigorous (RCWA)'], ['ideal', 'Ideal (wire-grid polarizer or perfect grating)']], (v) => { r.gr = v; changed(true); }, nid('s-gr')),
      r.gr ? field('Diffraction order traced', r.grOrder, (v) => { r.grOrder = Math.trunc(v || 0); changed(true); }, { id: nid('s-gro') }) : null,
      r.gr ? select('Phase profile (DOE / metasurface)', r.grPh || '', [['', 'None: uniform period'], ['radial', 'Radial polynomial (Binary 2)'], ['hyperbolic', 'Perfect lens (hyperbolic metalens)']], (v) => { r.grPh = v; changed(true); }, nid('s-grph')) : null)];
    if (!r.gr) return out;
    if (r.grPh) {
      out.push(h('div', { class: 'form' },
        r.grPh === 'radial' ? field('Coefficients a₁ a₂ … (rad; φ = Σ aᵢ ρ²ⁱ)', r.grPhC, (v) => { r.grPhC = String(v === null ? '' : v); changed(true); }, { text: true, id: nid('s-grphc'), placeholder: '-400 2.5' }) : null,
        r.grPh === 'radial' ? field('Normalization radius (mm)', r.grPhR, num0('grPhR', 1e-6), { id: nid('s-grphr') }) : null,
        r.grPh === 'hyperbolic' ? field('Focal length (mm)', r.grPhF, (v) => { if (!Number.isFinite(v) || v === 0) { toast('Enter a non-zero focal length'); renderSide(); return; } r.grPhF = v; changed(true); }, { id: nid('s-grphf') }) : null,
        field('Design wavelength (nm)', r.grPhW, num0('grPhW', 1), { id: nid('s-grphw') }),
        r.gr === 'ideal' ? select('Efficiency', r.grPhEff || 'ideal', [['ideal', '100 % in the traced order'], ['kinoform', 'Kinoform: sinc²(λ₀/λ − m)']], (v) => { r.grPhEff = v; changed(true); }, nid('s-grphe')) : null),
        h('p', { class: 'hint' }, 'The surface adds the phase φ(x, y): rays in order m bend by m·λ/2π·∇φ, so the local period is 2π/|∇φ|. With the ideal model the efficiency is 100 % or that of a blazed kinoform; with RCWA the local grating (ridges as set below, period and direction from ∇φ) is solved rigorously at each ray. A radial a₁ = −π R²/(λ₀ f) is a diffractive lens of focal length f at λ₀.'));
    }
    out.push(h('div', { class: 'form' },
      r.grPh ? null : field('Period (µm)', r.grPeriod, num0('grPeriod', 1e-6), { id: nid('s-grp') }), r.grPh ? null : field('Grooves at (deg from local y)', r.grAngle, num0('grAngle'), { id: nid('s-gra') }),
      r.gr === 'rcwa' ? field(r.grProfile === 'pg' ? 'Layer thickness (µm)' : 'Ridge height (µm)', r.grDepth, num0('grDepth', 0), { id: nid('s-grd') }) : null,
      ...(r.gr === 'rcwa' ? anisoFields(r, mats, nid('s-gx'), () => changed(true)) : []),
      r.gr === 'rcwa' && r.grProfile !== 'pg' && r.grProfile !== 'blazed' && r.grProfile !== 'sinusoidal' ? field('Ridge width (fraction of period)', r.grFill, (v) => { if (!(v >= 0 && v <= 1)) { toast('Fill must be between 0 and 1'); renderSide(); return; } r.grFill = v; changed(true); }, { id: nid('s-grf') }) : null,
      r.gr === 'rcwa' && r.grProfile !== 'pg' && !r.grBire ? select('Ridge material', r.grRidge, mats, (v) => { r.grRidge = v; changed(true); }, nid('s-grr')) : null,
      r.gr === 'rcwa' && r.grProfile !== 'pg' ? select('Between the ridges', r.grGroove || '', [['', 'The medium light comes from']].concat(mats.map((m) => [m, m])), (v) => { r.grGroove = v; changed(true); }, nid('s-grg')) : null,
      r.gr === 'rcwa' ? select('Fourier harmonics', String(r.grN), [['5', '5 (11 orders)'], ['10', '10 (21)'], ['15', '15 (31)'], ['20', '20 (41)'], ['30', '30 (61, metals)']], (v) => { r.grN = +v; changed(true); }, nid('s-grn')) : null,
      r.gr === 'ideal' ? field('Amplitude across the grooves', r.grTp, num0('grTp', 0), { id: nid('s-grtp') }) : null, r.gr === 'ideal' ? field('Amplitude along the grooves', r.grTb, num0('grTb', 0), { id: nid('s-grtb') }) : null),
      h('p', { class: 'hint' }, (r.mirror ? 'A reflection grating: ridges on the substrate behind the mirror. ' : 'A transmission grating: ridges on the surface, substrate = the medium after it. ') + 'Rays continue in the chosen order only (the order is lost if it is evanescent); the grating replaces any coating. Birefringent axes are in the grating frame (x along the grating vector, y along the grooves, z the normal); a polarization grating fills the layer with liquid crystal whose director turns half a turn per period, sending each circular polarization into one first order. The ridges run perpendicular to the grating vector, which is the local x axis turned by the angle above. Efficiencies against angle and wavelength: Gratings tab.'));
    return out;
  }
  function renderSide() {
    const seg = $('#sideSeg');
    const nscOn = nscState().on;
    if (!nscOn && lens.side === 'nsc') lens.side = 'surfaces';
    seg.replaceChildren(...(nscOn ? [['nsc', 'Sources & detectors'], ['surfaces', 'Surfaces']] : [['surfaces', 'Surfaces'], ['rays', 'Rays'], ['configs', 'Configs'], ['ray', 'Ray inspector']]).map(([id, label]) => h('button', { type: 'button', class: lens.side === id ? 'on' : '', onclick: () => { lens.side = id; renderSide(); } }, label)));
    const body = $('#sideBody');
    if (lens.side === 'surfaces') {
      const list = h('div', { class: 'rows' }, state.rows.map((r, i) => {
        const open = lens.open === i;
        const head = h('button', { class: 'head', type: 'button', 'aria-expanded': open ? 'true' : 'false', onclick: () => { lens.open = open ? -1 : i; renderSide(); } },
          h('span', { class: 'num' }, String(i + 1)),
          h('span', { style: 'min-width:0' }, h('div', { class: 'ttl' }, r.name || 'Surface ' + (i + 1)), h('div', { class: 'sub' }, surfaceSummary(r))),
          h('span', null, r.stop ? h('span', { class: 'tag' }, 'stop') : null, ' ', r.mirror ? h('span', { class: 'tag m' }, 'mirror') : null, ' ', r.coating ? h('span', { class: 'tag' }, 'coated') : null, ' ', r.cry && !r.mirror ? h('span', { class: 'tag' }, 'crystal') : null, ' ', r.dep ? h('span', { class: 'tag' }, 'depolarizer') : null, ' ', r.gr ? h('span', { class: 'tag' }, 'grating ' + (r.grOrder > 0 ? '+' : '') + r.grOrder) : null, ' ', r.st && !r.mirror ? h('span', { class: 'tag' }, 'stressed') : null, ' ', r.sc ? h('span', { class: 'tag' }, 'scatters') : null));
        return h('div', { class: 'srow' + (open ? ' open' : '') }, head, open ? surfaceEditor(r, i) : null);
      }));
      body.replaceChildren(h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Surfaces are visited in this order. Coating layers are listed from the side that light traveling toward +z meets first.'), list);
    } else if (lens.side === 'nsc') renderNsc(body);
    else if (lens.side === 'rays') renderRays(body);
    else if (lens.side === 'configs') renderConfigs(body);
    else renderInspector(body);
  }
  function renderNsc(body) {
    const n = nscState(), rows = state.rows.map((r, i) => [String(i), (i + 1) + ' ' + (r.name || 'Surface ' + (i + 1))]), last = state.rows.length - 1;
    const rerun = () => { save(); runNsc(); renderSide(); };
    const v3f = (label, arr, id, fn) => field(label, arr.map((x) => num(x, 4)).join(', '), (v) => { const a = String(v === null ? '' : v).split(/[,;\s]+/).filter((x) => x).map(Number); if (a.length !== 3 || a.some((x) => !Number.isFinite(x))) { toast('Give three numbers x, y, z'); return; } fn(a); rerun(); }, { text: true, id });
    const srcCards = n.sources.map((sr, k) => h('div', { class: 'layer' },
      h('div', { class: 'top' }, h('span', { class: 'nm' }, 'Source ' + (k + 1)), h('span', { style: 'flex:1' }), n.sources.length > 1 ? h('button', { class: 'btn sm danger', type: 'button', onclick: () => { n.sources.splice(k, 1); rerun(); } }, 'Delete') : null),
      h('div', { class: 'form' },
        select('Kind', sr.kind, NSC_SRC, (v) => { sr.kind = v; if (v === 'luminaire') { delete sr.radius; delete sr.cone; } if (v === 'point' && sr.cone === undefined) sr.cone = 10; if (v === 'lambertian') { sr.radius = sr.radius || 1; sr.cone = 90; } if (v === 'sphere') sr.radius = sr.radius || 1; if (v === 'gaussian') { sr.fwhm = sr.fwhm || [10, 30]; sr.waist = sr.waist || [0, 0]; } rerun(); }, 'nsc-k' + k),
        v3f('Position x, y, z (mm)', sr.pos, 'nsc-p' + k, (a) => { sr.pos = a; }), v3f('Direction x, y, z', sr.dir, 'nsc-d' + k, (a) => { sr.dir = a; }),
        sr.kind === 'luminaire' ? h('label', { class: 'f' }, sr.lum ? (sr.lum.name || 'Luminaire') + ' · ' + num(sr.lum.lumens, 4) + ' lm · peak ' + num(sr.lum.peak_cd, 4) + ' cd' : 'No file loaded', h('button', { class: 'btn sm', type: 'button', id: 'nsc-lum' + k, onclick: () => readBinaryFile('.ies,.IES,.ldt,.LDT,.txt', (buf, name) => {
          const r0 = call({ cmd: /\.ldt$/i.test(name) ? 'parse_ldt' : 'parse_ies', text: decodeText(buf) });
          if (r0.error) { toast(name + ': ' + r0.error); return; }
          if (!r0.name) r0.name = name.replace(/\.[^.]+$/, '');
          sr.lum = r0; rerun(); toast('Loaded ' + name + ': ' + num(r0.lumens, 4) + ' lm');
        }) }, 'Load .ies / .ldt…')) : null,
        sr.kind === 'rays' ? h('label', { class: 'f' }, sr.list ? sr.list.length + ' rays' + (sr.listName ? ' from ' + sr.listName : '') : 'No ray file loaded', h('button', { class: 'btn sm', type: 'button', id: 'nsc-rf' + k, onclick: () => readBinaryFile('.csv,.txt,.dat', (buf, name) => {
          const r0 = call({ cmd: 'parse_rays', text: decodeText(buf) });
          if (r0.error) { toast(name + ': ' + r0.error); return; }
          if (r0.rays.length > 200000) { toast('Using the first 200 000 of ' + r0.rays.length + ' rays'); r0.rays.length = 200000; }
          sr.list = r0.rays; sr.listName = name; rerun();
        }) }, 'Load ray file…')) : null,
        sr.kind !== 'point' && sr.kind !== 'gaussian' && sr.kind !== 'rays' ? field(sr.kind === 'luminaire' ? 'Emitter disk radius (mm, blank = point)' : 'Radius (mm)', sr.radius, (v) => { if (v > 0) sr.radius = v; else if (sr.kind === 'luminaire') delete sr.radius; rerun(); }, { id: 'nsc-r' + k, placeholder: 'point' }) : null,
        sr.kind === 'point' || sr.kind === 'lambertian' ? field('Cone half-angle (deg)', sr.cone, (v) => { if (v > 0) sr.cone = v; rerun(); }, { id: 'nsc-c' + k }) : null,
        sr.kind === 'gaussian' ? field('Divergence FWHM x, y (deg)', (sr.fwhm || [10, 30]).join(', '), (v) => { const a = String(v || '').split(/[,;\s]+/).map(Number); if (a.length === 2 && a.every((x) => x > 0)) sr.fwhm = a; rerun(); }, { text: true, id: 'nsc-f' + k }) : null,
        sr.kind === 'gaussian' ? field('Emitter size 1/e² x, y (mm)', (sr.waist || [0, 0]).join(', '), (v) => { const a = String(v || '').split(/[,;\s]+/).map(Number); if (a.length === 2 && a.every((x) => x >= 0)) sr.waist = a; rerun(); }, { text: true, id: 'nsc-w' + k }) : null,
        field('Power (W, lm, or any unit)', sr.power, (v) => { if (v > 0) sr.power = v; rerun(); }, { id: 'nsc-pw' + k }))));
    const detCards = n.detectors.map((d, k) => h('div', { class: 'form' },
      select('Detector ' + (k + 1) + ' (absorbs)', String(d.row < 0 || d.row > last ? last : d.row), rows, (v) => { d.row = +v; rerun(); }, 'nsc-dr' + k),
      select('Pixels', String(d.nx || 64), [['32', '32 × 32'], ['64', '64 × 64'], ['128', '128 × 128'], ['256', '256 × 256']], (v) => { d.nx = +v; rerun(); }, 'nsc-dn' + k),
      n.detectors.length > 1 ? h('label', { class: 'f' }, ' ', h('button', { class: 'btn sm danger', type: 'button', onclick: () => { n.detectors.splice(k, 1); rerun(); } }, 'Remove')) : null));
    const r = lens.nscRes, mapCv = h('canvas', { id: 'nscMap', style: 'width:100%;height:260px', 'aria-label': 'Irradiance on the detector' });
    const out = [h('p', { class: 'hint' }, 'Monte Carlo ray tracing: rays from the sources meet every surface in any order; at each one a ray reflects, refracts, diffracts, or scatters with probability equal to that wave’s share of the power, so detectors receive the right power on average. Set each surface’s mode (absorb for baffles and dumps, pass for dummies) in Surfaces. Colors: direct path, ghosts, scattered light.'),
      illumPanel(),
      h('div', { class: 'subh' }, 'Sources'), ...srcCards,
      h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { n.sources.push({ kind: 'point', pos: [0, 0, -50], dir: [0, 0, 1], cone: 10, power: 1 }); rerun(); } }, 'Add source')),
      h('div', { class: 'subh' }, 'Detectors'), ...detCards,
      h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { n.detectors.push({ row: last, nx: 64 }); rerun(); } }, 'Add detector')),
      h('div', { class: 'subh' }, 'Run'),
      h('div', { class: 'form' }, field('Rays', n.rays, (v) => { n.rays = clamp(Math.round(v || 1000), 100, 500000); rerun(); }, { id: 'nsc-rays' }), field('Seed', n.seed, (v) => { n.seed = Math.max(0, Math.round(v || 0)); rerun(); }, { id: 'nsc-seed' }),
        field('Paths drawn', n.paths, (v) => { n.paths = clamp(Math.round(v || 0), 0, 2000); rerun(); }, { id: 'nsc-paths' }), field('Most scatter events per ray', n.maxScatter, (v) => { n.maxScatter = clamp(Math.round(v || 0), 0, 10); rerun(); }, { id: 'nsc-ms' }),
        select('Map', n.show, [['total', 'All light'], ['stray', 'Stray light only (ghosts + scatter)'], ['lux', 'Illuminance (lux, per W launched)']], (v) => { n.show = v; save(); drawNscMap(); }, 'nsc-show'),
        select('Housing walls', n.housing || 'off', [['off', 'Not traced'], ['0.05', 'Traced: black paint (5 % diffuse)'], ['0.02', 'Traced: black anodized (2 %)'], ['0.1', 'Traced: bare metal, matte (10 %)'], ['0', 'Traced: perfect absorber']], (v) => { n.housing = v; rerun(); }, 'nsc-hs'),
        select('Map scale', n.log ? 'log' : 'lin', [['lin', 'Linear'], ['log', 'Logarithmic (5 decades)']], (v) => { n.log = v === 'log'; save(); drawNscMap(); }, 'nsc-log'),
        select('Far field (escaping light)', n.far === 'angular' ? 'angular' : n.far ? 'map' : 'off', [['off', 'Off'], ['map', 'Direction-cosine map'], ['angular', 'Candela table (for an IES file)']], (v) => { n.far = v === 'off' ? false : v === 'map' ? true : 'angular'; rerun(); }, 'nsc-far'),
        r && r.far_field && r.far_field.ies ? h('label', { class: 'f' }, 'Peak ' + num(Math.max(...r.far_field.candela.flat()), 4) + ' cd per W', h('button', { class: 'btn sm', type: 'button', id: 'nsc-ies', onclick: () => download(fileStem() + '_farfield.ies', 'text/plain', r.far_field.ies) }, 'Download .ies')) : null),
      h('div', { class: 'chartbox', style: 'height:270px' }, mapCv)];
    if (r) {
      const L = r.launched || 1, pc = (x) => num(100 * x / L, 4) + ' %';
      out.push(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Detector', 'Power', 'Direct', 'Ghost', 'Scattered', 'Peak (/mm²)', 'RMS radius'].map((x) => h('th', null, x)))),
        h('tbody', null, r.detectors.map((d) => h('tr', null, h('td', { style: 'text-align:left' }, (d.row + 1) + ' ' + d.name), h('td', null, pc(d.power)), h('td', null, pc(d.direct)), h('td', null, pc(d.ghost)), h('td', null, pc(d.scattered)), h('td', null, num(d.peak, 4)), h('td', null, num(d.rms_radius, 4) + ' mm')))))),
        r.absorbed_by.length ? h('p', { class: 'hint', style: 'margin-top:6px' }, 'Absorbed: ' + r.absorbed_by.map((a) => (/^Housing: /.test(a.name) ? '' : (a.rows[0] + 1) + ' ') + a.name + ' ' + pc(a.power)).join(', ') + '.') : null);
    } else if (lens.nscErr) out.push(h('p', { class: 'no' }, lens.nscErr));
    body.replaceChildren(...out.filter(Boolean));
    drawNscMap();
  }
  function drawNscMap() {
    const cv = $('#nscMap'); if (!cv) return;
    const { g, w, h: hh } = fitCanvas(cv), r = lens.nscRes, n = nscState();
    if (!r || !r.detectors.length) { g.fillStyle = css('--mute'); g.font = '13px ' + css('--body'); g.fillText(lens.nscErr || 'Tracing…', 12, 24); return; }
    const d = r.detectors[0], a = n.show === 'stray' ? d.stray : n.show === 'lux' && d.illuminance_lx ? d.illuminance_lx : d.irradiance, N = d.nx, M = d.ny;
    let mx = 0; for (const x of a) if (x > mx) mx = x;
    const off = document.createElement('canvas'); off.width = N; off.height = M;
    const og = off.getContext('2d'), img = og.createImageData(N, M);
    const ramp = (t) => { const s = Math.sqrt(Math.max(0, Math.min(1, t))); return [Math.round(255 * Math.min(1, 1.6 * s)), Math.round(255 * Math.max(0, Math.min(1, 1.8 * s - 0.6))), Math.round(255 * Math.max(0, Math.min(1, 3 * s - 2)))]; };
    for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) { const v0 = mx > 0 ? a[(M - 1 - j) * N + i] / mx : 0, v = n.log ? (v0 > 0 ? Math.max(0, 1 + Math.log10(v0) / 5) : 0) : v0, c = ramp(v), q = (j * N + i) * 4; img.data[q] = c[0]; img.data[q + 1] = c[1]; img.data[q + 2] = c[2]; img.data[q + 3] = 255; }
    og.putImageData(img, 0, 0);
    const side = Math.min(w - 120, hh - 30), x0 = 10, y0 = 10;
    g.imageSmoothingEnabled = false; g.drawImage(off, x0, y0, side, side * M / N);
    g.fillStyle = css('--ink2'); g.font = '11px ' + css('--mono'); g.textAlign = 'left';
    g.fillText((n.show === 'stray' ? 'stray ' : '') + 'peak ' + num(mx, 4) + (n.show === 'lux' ? ' lx' : ' /mm²'), x0 + side + 8, y0 + 12);
    g.fillText('± ' + num(d.half_x, 3) + ' × ' + num(d.half_y, 3) + ' mm', x0 + side + 8, y0 + 28);
    g.fillText((d.row + 1) + ' ' + d.name, x0 + side + 8, y0 + 44);
    g.fillText(d.rays + ' rays', x0 + side + 8, y0 + 60);
  }
  function mxTable(caption, m, isComplex) {
    return h('div', { class: 'mx' }, h('table', null, h('caption', null, caption), h('tbody', null, m.map((r) => h('tr', null, r.map((x) => h('td', null, isComplex ? cplx(x) : real(x))))))));
  }
  function renderInspector(body) {
    const ins = lens.inspect;
    if (!ins) { body.replaceChildren(h('p', { class: 'hint' }, 'Tap a ray in the layout to see everything tracked for it at each surface: position, wavevector direction, indices, the (s, p, k) bases, Jones, PRT, Mueller, and their cumulative products.')); return; }
    const head = h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Ray ' + (lens.sel + 1) + ' of ' + lens.rays.length + ', start ' + vec(ins.start) + ' mm, λ = ' + num(lens.inspectWl * 1000, 1) + ' nm, input ' + lens.inspectPol + '. ',
      ins.status === 'ok' ? h('span', { class: 'ok' }, 'Reached the last surface.') : h('span', { class: 'no' }, (ins.status === 'vignetted' ? 'Blocked by the aperture of' : ins.status === 'missed' ? 'Missed' : ins.status === 'evanescent' ? 'The traced wave cannot leave (TIR or an evanescent crystal mode) at' : ins.status === 'unsupported' ? 'An invalid crystal setting (mode or indices) at' : 'Coating could not be solved at') + ' surface ' + (ins.at + 1) + '.'));
    const cards = ins.hits.map((hh, i) => h('details', Object.assign({ class: 'hit' }, i === ins.hits.length - 1 ? { open: true } : {}),
      h('summary', null, h('b', null, (hh.surface + 1) + ' · ' + hh.name), h('span', null, hh.interaction === 'tir' ? 'total internal reflection' : hh.interaction), h('span', null, 'AOI ' + num(hh.aoi_deg, 3) + '°'), h('span', null, 'T ' + num(hh.throughput !== undefined ? hh.throughput : hh.transmission_cum, 4))),
      h('div', { class: 'inner' },
        h('dl', { class: 'kv' },
          h('dt', null, 'r (mm)'), h('dd', null, vec(hh.r)),
          h('dt', null, 'k̂ in'), h('dd', null, vec(hh.k_in)),
          h('dt', null, 'k̂ out'), h('dd', null, vec(hh.k_out)),
          h('dt', null, 'normal η'), h('dd', null, vec(hh.normal)),
          h('dt', null, 'n in → out'), h('dd', null, cplx(hh.n_in).trim() + '  →  ' + cplx(hh.n_out).trim()),
          h('dt', null, 'AOI, AOE'), h('dd', null, num(hh.aoi_deg, 4) + '°, ' + num(hh.aoe_deg, 4) + '°'),
          h('dt', null, 'ŝ'), h('dd', null, vec(hh.s_in)),
          h('dt', null, 'p̂ in, out'), h('dd', null, vec(hh.p_in) + '  ' + vec(hh.p_out)),
          h('dt', null, 'path, OPL'), h('dd', null, num(hh.path, 5) + ' mm, ' + num(hh.opl, 5) + ' mm (Σ ' + num(hh.opl_cum, 5) + ')'),
          hh.e_out ? [h('dt', null, 'E after'), h('dd', null, '(' + hh.e_out.map((z) => cplx(z).trim()).join(', ') + ')'), h('dt', null, 'state after'), h('dd', null, 'throughput ' + num(hh.throughput, 5) + ', orientation ' + num(hh.psi_deg, 2) + '°, ellipticity ' + num(hh.chi_deg, 2) + '°')] : null,
          h('dt', null, 'cumulative'), h('dd', null, 'diattenuation ' + num(hh.diattenuation_cum, 5) + ', retardance ' + (hh.retardance_cum_deg === null ? 'not defined (a pure polarizer)' : num(hh.retardance_cum_deg, 4) + '°'))),
        mxTable('Jones (s,p), this surface', hh.jones, true),
        mxTable('Jones cumulative (first s,p → this s,p′)', hh.jones_cum, true),
        mxTable('PRT, this surface', hh.prt, true),
        mxTable('PRT cumulative', hh.prt_cum, true),
        mxTable('Mueller, this surface', hh.mueller, false),
        mxTable('Mueller cumulative', hh.mueller_cum, false),
        mxTable('Parallel transport Q cumulative', hh.q_cum, false))));
    const dz = ins.depolarization;
    const dcard = dz ? h('div', { class: 'panel', style: 'margin-top:8px;padding:10px' }, h('b', null, 'Depolarization along this ray'),
      h('p', { class: 'hint', style: 'margin:4px 0' }, dz.surfaces.length + ' depolarizing surface' + (dz.surfaces.length === 1 ? '' : 's') + ' (' + dz.surfaces.map((x) => (x.surface + 1) + ': ' + x.rank + ' components' + (x.filtered ? ', filtered' : '')).join('; ') + '), ' + dz.n_components + ' component paths. Output DOP ' + num(dz.dop_out, 4) + ', depolarization index ' + num(dz.depolarization_index, 4) + '. The per-surface Jones, PRT, and Mueller cards above describe the non-depolarizing interaction only.'),
      mxTable('Mueller matrix of the path, Σ over components (x′, y′ in → out)', dz.mueller_total, false)) : null;
    body.replaceChildren(...[head, dcard, h('div', { class: 'rows' }, cards)].filter(Boolean));
  }
  // camera
  function camAxes(sc) {
    const v = sc.view, cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
    const r = [-sy, 0, cy], d = [cy, 0, sy];
    return { r, u: [-sp * d[0], cp, -sp * d[2]] };
  }
  function project(p, ax, sc) { const v = sc.view; return [v.cx + v.scale * (p[0] * ax.r[0] + p[1] * ax.r[1] + p[2] * ax.r[2]), v.cy - v.scale * (p[0] * ax.u[0] + p[1] * ax.u[1] + p[2] * ax.u[2])]; }
  function drawLens() { drawScene(lens); }
  function drawScene(sc) {
    const cv = sc.cv; if (!cv || active !== sc.tab) return;
    const { g, w, h: hh } = fitCanvas(cv), ax = camAxes(sc), v = sc.view;
    if (!sc.layout) { g.fillStyle = css('--bad'); g.font = '14px ' + css('--body'); g.fillText(sc.err || 'No layout', 16, 28); return; }
    const pts = [];
    sc.layout.surfaces.forEach((s) => { pts.push(...s.rim, ...s.profile_y); });
    sc.rays.forEach((r) => { if (!r.nofit) pts.push(...r.points); });
    const others = sc === lens && lens.others ? lens.others : [];
    for (const o of others) { o.layout.surfaces.forEach((s) => pts.push(...s.profile_y)); o.rays.forEach((r) => pts.push(...r.points)); }
    if (v.fit && pts.length) {
      v.scale = 1; v.cx = 0; v.cy = 0;
      let a = Infinity, b = -Infinity, cc = Infinity, d = -Infinity;
      for (const p of pts) { const q = project(p, ax, sc); a = Math.min(a, q[0]); b = Math.max(b, q[0]); cc = Math.min(cc, q[1]); d = Math.max(d, q[1]); }
      const pad = 34; v.scale = Math.min((w - 2 * pad) / Math.max(b - a, 1e-6), (hh - 2 * pad) / Math.max(d - cc, 1e-6));
      v.cx = w / 2 - v.scale * (a + b) / 2; v.cy = hh / 2 - v.scale * (cc + d) / 2; v.fit = false;
    }
    const P = (p) => project(p, ax, sc);
    const poly = (arr, close) => { g.beginPath(); arr.forEach((p, i) => { const q = P(p); if (i) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]); }); if (close) g.closePath(); };
    // optical axis
    const org = sc.layout.surfaces.map((s) => s.origin);
    g.strokeStyle = css('--line'); g.lineWidth = 1; g.setLineDash([6, 5]); poly([[0, 0, state.src.kind === 'point' ? Math.min(...state.src.points.map((p) => p[2]), -20) : -Math.max(20, 3 * state.beam)]].concat(org)); g.stroke(); g.setLineDash([]);
    // other configurations, faint, under the one in use
    for (const o of others) {
      const col = css(CFG_TOKENS[o.k % CFG_TOKENS.length]);
      g.strokeStyle = col; g.globalAlpha = 0.28; g.lineWidth = 0.9;
      o.rays.forEach((r) => { if (r.status === 'ok') { poly(r.points); g.stroke(); } });
      g.globalAlpha = 0.75; g.lineWidth = 1.3; g.setLineDash([5, 3]);
      o.layout.surfaces.forEach((s) => { poly(s.profile_y); g.stroke(); });
      g.setLineDash([]); g.globalAlpha = 1;
    }
    // glass slices and edges
    const S = sc.layout.surfaces, amb = sc.layout.n_ambient;
    let nCur = amb;
    const isNs = (j) => S.length === state.rows.length && state.rows[j] && (state.rows[j].ns || state.rows[j].smode === 'pass');
    S.forEach((s, i) => {
      if (isNs(i)) return;
      let j = i + 1; while (j < S.length && isNs(j)) j++;
      const nAfter = s.mirror ? nCur : s.n_after, nx = S[j];
      if (!s.mirror && nx && nAfter > 1.0001) {
        g.fillStyle = css('--glass');
        for (const key of ['profile_y', 'profile_x']) { poly(s[key].concat(nx[key].slice().reverse()), true); g.fill(); }
        g.strokeStyle = css('--mute'); g.lineWidth = 1;
        for (const key of ['profile_y', 'profile_x']) { const a = s[key], b = nx[key]; if (a.length && b.length) { poly([a[0], b[0]]); g.stroke(); poly([a[a.length - 1], b[b.length - 1]]); g.stroke(); } }
      }
      nCur = nAfter;
    });
    S.forEach((s, i) => {
      g.strokeStyle = s.mirror ? css('--ink') : css('--ink2'); g.lineWidth = s.mirror ? 2.2 : 1.3;
      poly(s.profile_y); g.stroke(); poly(s.profile_x); g.stroke();
      g.lineWidth = 1; g.globalAlpha = 0.55; poly(s.rim); g.stroke(); g.globalAlpha = 1;
      if (s.profile_y.length) { const q = P(s.profile_y[s.profile_y.length - 1]); g.fillStyle = css('--mute'); g.font = '11px ' + css('--mono'); g.textAlign = 'center'; const lab = sc.labelOf ? sc.labelOf(i) : String(i + 1) + (sc === lens && stopIndex() === i ? ' stop' : ''); if (lab) g.fillText(lab, q[0], q[1] - 6); }
    });
    // rays
    sc.rays.forEach((r, i) => {
      if (i === sc.sel) return;
      g.strokeStyle = r.color ? css(r.color) : r.status !== 'ok' ? css('--bad') : css(r.wl ? rayToken(r) : '--accent'); g.globalAlpha = r.alpha || (r.status === 'ok' ? 0.85 : 0.6); g.lineWidth = r.width || 1.1; poly(r.points); g.stroke();
    });
    g.globalAlpha = 1;
    if (sc.sel >= 0 && sc.rays[sc.sel]) {
      const r = sc.rays[sc.sel], selCol = sc === lens && (allWavelengths().length > 1 || fieldList().length > 1) ? css('--ink') : css('--pick'); g.strokeStyle = selCol; g.lineWidth = 2.6; poly(r.points); g.stroke();
      g.fillStyle = selCol; r.points.slice(1).forEach((p) => { const q = P(p); g.beginPath(); g.arc(q[0], q[1], 3.2, 0, 7); g.fill(); });
    }
    if (sc === lens && state.mc) {
      g.font = '11px ' + css('--body'); g.textAlign = 'left';
      const items = state.mc.configs.map((c, k) => k).filter((k) => k === state.mc.active || others.some((o) => o.k === k));
      items.forEach((k, j) => { const y = 18 + 16 * j; g.fillStyle = css(k === state.mc.active ? '--ink' : CFG_TOKENS[k % CFG_TOKENS.length]); g.fillRect(14, y - 8, 14, 3); g.fillText('Config ' + cfgName(k) + (k === state.mc.active ? ' (in use)' : ''), 34, y - 3); });
    }
    // scale bar
    const uL = INCH() ? 25.4 : 1, mm = niceStep(90 / v.scale / uL, 1), len = mm * uL * v.scale;
    g.strokeStyle = css('--ink2'); g.lineWidth = 1.5; g.beginPath(); g.moveTo(14, hh - 16); g.lineTo(14 + len, hh - 16); g.moveTo(14, hh - 20); g.lineTo(14, hh - 12); g.moveTo(14 + len, hh - 20); g.lineTo(14 + len, hh - 12); g.stroke();
    g.fillStyle = css('--ink2'); g.font = '11px ' + css('--mono'); g.textAlign = 'left'; g.fillText(locNum(mm) + ' ' + lenUnit(), 14, hh - 24);
  }
  function bindView(cv, sc, onPick) {
    const ptrs = new Map(); let moved = 0, last = null;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, pos(e)); moved = 0; last = null; });
    cv.addEventListener('pointermove', (e) => {
      if (!ptrs.has(e.pointerId)) return;
      const p = pos(e), prev = ptrs.get(e.pointerId), v = sc.view;
      if (ptrs.size === 1) {
        const dx = p[0] - prev[0], dy = p[1] - prev[1]; moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 8) { v.yaw += dx * 0.008; v.pitch = clamp(v.pitch + dy * 0.008, -Math.PI / 2, Math.PI / 2); }
        ptrs.set(e.pointerId, p);
      } else if (ptrs.size === 2) {
        ptrs.set(e.pointerId, p);
        const [a, b] = [...ptrs.values()], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (last) { const k = dist / Math.max(last.dist, 1); v.cx = mid[0] + (v.cx - last.mid[0]) * k; v.cy = mid[1] + (v.cy - last.mid[1]) * k; v.scale *= k; }
        last = { mid, dist }; moved = 99;
      }
      drawScene(sc);
    });
    const up = (e) => {
      if (!ptrs.has(e.pointerId)) return;
      const p = ptrs.get(e.pointerId); ptrs.delete(e.pointerId); last = null;
      if (moved <= 8 && ptrs.size === 0) onPick(p);
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', (e) => { ptrs.delete(e.pointerId); last = null; });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); const p = pos(e), k = Math.exp(-e.deltaY * 0.0015), v = sc.view; v.cx = p[0] + (v.cx - p[0]) * k; v.cy = p[1] + (v.cy - p[1]) * k; v.scale *= k; drawScene(sc); }, { passive: false });
  }
  function pickRay(p) {
    if (nscState().on) return;
    const ax = camAxes(lens); let best = -1, bd = 26;
    lens.rays.forEach((r, i) => {
      const q = r.points.map((x) => project(x, ax, lens));
      for (let j = 0; j + 1 < q.length; j++) {
        const [x1, y1] = q[j], [x2, y2] = q[j + 1], dx = x2 - x1, dy = y2 - y1, t = clamp(((p[0] - x1) * dx + (p[1] - y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        const d = Math.hypot(p[0] - x1 - t * dx, p[1] - y1 - t * dy);
        if (d < bd) { bd = d; best = i; }
      }
    });
    if (best < 0) return;
    lens.sel = best; runInspect(); lens.side = 'ray'; renderSide(); drawLens();
  }
  function runInspect() {
    const r = lens.rays[lens.sel];
    if (!r) { lens.inspect = null; return; }
    let pz = polWire();
    if (state.src.kind === 'list') { const spec = parseRayCsv(state.src.csv).rays[lens.sel]; if (spec && spec.jones) pz = { jones: spec.jones }; }
    const isUnpol = !pz || (pz.jones[0][0] === 0 && pz.jones[0][1] === 0 && pz.jones[1][0] === 0 && pz.jones[1][1] === 0);
    lens.inspectWl = r.wl || state.wl / 1000;
    lens.inspectPol = isUnpol ? 'unpolarized' : pz === polWire() ? POL_NAMES[state.pol.kind] : 'set per ray';
    try { lens.inspect = call({ cmd: 'inspect', prescription: prescription(), wl: lens.inspectWl, ray: { r: r.start, k: r.k }, polarization: isUnpol ? null : pz }); } catch (e) { lens.inspect = null; toast(e.message); }
  }
  function recomputeLensNow() { clearTimeout(timer); recomputeLens(); }
  function tile(l, v, u) {
    if (INCH() && typeof u === 'string' && /^mm\b/.test(u) && typeof v === 'string') {
      const x = parseLoc(v), dm = String(v).match(/[.,](\d+)/);
      if (Number.isFinite(x)) { v = num(x / 25.4, Math.min(6, (dm ? dm[1].length : 0) + 1)); u = u.replace(/^mm/, 'in'); }
    }
    return h('div', { class: 'tile' }, h('div', { class: 'l' }, l), h('div', { class: 'v' }, v), h('div', { class: 'u' }, u || ' '));
  }
  // ── non-sequential (Monte Carlo) mode of the Lens tab (0.25) ──
  function nscState() {
    if (!state.nsc) state.nsc = { on: false, rays: 5000, seed: 1, paths: 150, sources: null, detectors: [{ row: -1, nx: 64 }], far: false, show: 'total', maxHits: 60, maxScatter: 2 };
    const n = state.nsc;
    if (!n.sources) {
      const f = state.field || [0, 0], rd = Math.PI / 180, dir = [Math.tan((f[0] || 0) * rd), Math.tan((f[1] || 0) * rd), 1];
      n.sources = [state.src && state.src.kind === 'point' ? { kind: 'point', pos: (state.src.pos || [0, 0, -100]).slice(), dir: [0, 0, 1], cone: 10, power: 1 } : { kind: 'collimated', pos: [0, 0, -Math.max(5, 2 * (state.beam || 5))], dir, radius: state.beam || 5, power: 1 }];
    }
    return n;
  }
  const NSC_SRC = [['collimated', 'Collimated beam (disk)'], ['point', 'Point source (cone)'], ['lambertian', 'Lambertian emitter (LED die)'], ['sphere', 'Spherical lamp'], ['gaussian', 'Laser diode / Gaussian beam'], ['luminaire', 'Luminaire (IES / EULUMDAT file)'], ['rays', 'Ray file (CSV: x y z l m n power wl)']];
  // ── inverse illumination design (0.26) ──
  const ILL_GLASS = [['N-BK7', 'N-BK7'], ['Polymer n=1.57', 'Polymer n=1.57 (PC-like)'], ['Glass n=1.52', 'n = 1.52'], ['Fused silica', 'Fused silica'], ['N-SF11', 'N-SF11']];
  function illState() {
    const n = nscState();
    if (!n.ill) n.ill = { kind: 'lens', glass: 'N-BK7', src: 'lambertian', maxA: 40, dist: 500, R: 150, prof: 'uniform', sigma: 60, inner: 50, ri: 5, vtx: 10, open: false };
    return n.ill;
  }
  function illReq(verify) {
    const g = illState(), n = nscState(), lum = n.sources[0] && n.sources[0].kind === 'luminaire' && n.sources[0].lum;
    const tg = { distance_mm: g.dist, radius_mm: g.R, profile: g.prof };
    if (g.prof === 'gaussian') tg.sigma_mm = g.sigma;
    if (g.prof === 'ring') tg.inner_mm = g.inner;
    const r = { cmd: 'illum_design', kind: g.kind, max_angle_deg: g.maxA, vertex_mm: g.vtx, target: tg, wl: state.wl / 1000,
      source: g.src === 'luminaire' && lum ? { luminaire: lum } : { intensity: g.src === 'isotropic' ? 'isotropic' : 'lambertian' } };
    if (g.kind === 'lens') { r.material = matWire(g.glass); r.inner_radius_mm = g.ri; } else r.mirror_material = matWire('Aluminum-like 0.96+6.7i');
    if (verify) { r.verify_rays = verify; r.seed = 1; }
    return r;
  }
  function illumPanel() {
    const g = illState(), n = nscState(), res = lens.illRes, hasLum = !!(n.sources[0] && n.sources[0].kind === 'luminaire' && n.sources[0].lum);
    const upd = (k, lo, hi) => (v) => { if (Number.isFinite(v)) { g[k] = Math.min(Math.max(v, lo), hi); lens.illRes = null; save(); renderSide(); } };
    const pick = (k) => (v) => { g[k] = v; lens.illRes = null; save(); renderSide(); };
    const srcOpts = [['lambertian', 'Lambertian LED (cos θ)'], ['isotropic', 'Isotropic lamp (point)']].concat(hasLum ? [['luminaire', 'Source 1’s luminaire file']] : []);
    const body = [h('p', { class: 'hint' }, 'Inverse design: give the source and the light pattern you want on a target disk; Polartrace finds a rotationally symmetric freeform lens or reflector by mapping the source’s energy onto the target, integrating Snell’s law into a surface profile, and fitting it with an even asphere. “Use this design” replaces the current design with it and traces it here.'),
      h('div', { class: 'form' },
        select('Optic', g.kind, [['lens', 'Lens (inner sphere + freeform outer face)'], ['reflector', 'Reflector (aluminum)']], pick('kind'), 'ill-kind'),
        select('Source', g.src === 'luminaire' && !hasLum ? 'lambertian' : g.src, srcOpts, pick('src'), 'ill-src'),
        field(g.kind === 'lens' ? 'Largest source angle collected (deg)' : 'Largest source angle collected (deg, up to 150)', g.maxA, upd('maxA', 5, g.kind === 'lens' ? 75 : 150), { id: 'ill-max' }),
        g.kind === 'lens' ? select('Glass', g.glass, ILL_GLASS, pick('glass'), 'ill-glass') : null,
        g.kind === 'lens' ? field('Inner sphere radius (mm)', g.ri, upd('ri', 0.5, 200), { id: 'ill-ri' }) : null,
        field(g.kind === 'lens' ? 'Source to outer vertex (mm)' : 'Source to reflector vertex (mm)', g.vtx, upd('vtx', 0.5, 500), { id: 'ill-vtx' }),
        field('Target distance (mm)', g.dist, upd('dist', 10, 1e6), { id: 'ill-dist' }),
        field('Target radius (mm)', g.R, upd('R', 0.5, 1e6), { id: 'ill-R' }),
        select('Target pattern', g.prof, [['uniform', 'Uniform disk'], ['gaussian', 'Gaussian spot'], ['ring', 'Ring (dark center)']], pick('prof'), 'ill-prof'),
        g.prof === 'gaussian' ? field('Gaussian σ (mm)', g.sigma, upd('sigma', 0.1, 1e6), { id: 'ill-sig' }) : null,
        g.prof === 'ring' ? field('Ring inner radius (mm)', g.inner, upd('inner', 0, 1e6), { id: 'ill-in' }) : null),
      h('div', { class: 'acts' },
        h('button', { class: 'btn sm', type: 'button', id: 'ill-go', onclick: () => { try { lens.illRes = call(illReq(0)); if (lens.illRes.error) { toast(lens.illRes.error); lens.illRes = null; } } catch (e) { toast(e.message); lens.illRes = null; } renderSide(); } }, 'Design'),
        res ? h('button', { class: 'btn sm primary', type: 'button', id: 'ill-use', onclick: () => illApply(res) }, 'Use this design') : null)];
    if (res) {
      const sf = res.surface;
      body.push(h('div', { class: 'tiles' },
        tile('Collected', num(100 * res.collected_fraction, 3) + ' %', 'of the source flux'),
        tile('Profile fit', num(1000 * res.fit_rms_mm, 3), 'µm RMS (max ' + num(1000 * res.fit_max_mm, 3) + ')'),
        tile('Vertex radius', sf.radius === null ? '∞' : num(sf.radius, 5), 'mm, conic −1'),
        tile('Clear aperture', num(2 * sf.semi_diameter, 4), 'mm diameter')));
      body.push(h('p', { class: 'hint' }, 'Asphere a₄…a' + (2 * sf.asphere.length + 2) + ': ' + sf.asphere.map((a) => a.toExponential(4)).join(', ')));
    }
    return h('details', Object.assign({ class: 'layer', id: 'ill-box' }, g.open ? { open: '' } : {}), h('summary', { onclick: () => { g.open = !g.open; save(); } }, h('span', { class: 'nm' }, 'Design an illumination optic…')), ...body);
  }
  function illApply(res) {
    const g = illState(), rowsIn = res.prescription.rows, n = nscState();
    const lum = g.src === 'luminaire' && n.sources[0] && n.sources[0].lum;
    state.rows = rowsIn.map((r, i) => {
      const mat = g.kind === 'lens' && i === 0 ? g.glass : r.mirror ? 'Aluminum-like 0.96+6.7i' : 'Air';
      return row(r.name, r.radius, r.thickness, mat, r.semi_diameter, { conic: r.conic || 0, asph: (r.asphere || []).slice(), mirror: !!r.mirror });
    });
    state.ambient = 'Air';
    state.name = res.prescription.name;
    const s0 = res.source, src = { kind: s0.kind, pos: s0.position.slice(), dir: s0.direction.slice(), power: 1 };
    if (s0.radius) src.radius = s0.radius;
    if (s0.cone_deg) src.cone = s0.cone_deg;
    if (lum) src.lum = lum;
    Object.assign(n, { on: true, sources: [src], detectors: [{ row: res.detector_row, nx: 64 }], show: 'lux', far: false, maxScatter: 0 });
    normalize(state);
    resetViews(); lens.nscRes = null; lens.side = 'nsc'; lens.view.fit = true;
    save(); setDirty(true); histRecord(true); renderCfgBar(); showTab('lens');
    toast('Loaded the ' + (g.kind === 'lens' ? 'lens' : 'reflector') + ' design: tracing it now', 3500);
  }
  function nscReq() {
    const n = nscState(), last = state.rows.length - 1, tot = n.sources.length, per = Math.max(1, Math.round(n.rays / Math.max(tot, 1)));
    let hsBodies;
    if (n.housing && n.housing !== 'off') {
      const HS = housing();
      if (HS.err) throw new Error('Housing: ' + HS.err + ' (Elements tab → Housing)');
      hsBodies = HS.parts.map((p) => ({ name: p.name, profile: p.pts.map((q) => [q[0], q[1]]), origin: HS.frame.O, axis_z: HS.frame.Z, axis_x: HS.frame.X, reflectance: +n.housing }));
    }
    return { cmd: 'nsc_trace', prescription: prescription(), wl: state.wl / 1000, seed: n.seed, paths: n.paths, max_hits: n.maxHits, max_scatter: n.maxScatter, housing: hsBodies,
      sources: n.sources.map((sr) => {
        const o = { kind: sr.kind, position: sr.pos, direction: sr.dir, power: sr.power || 1, rays: per, wavelengths: state.wls.map((w) => [w / 1000, 1]) };
        if (sr.kind === 'luminaire') o.luminaire = sr.lum || { v_deg: [0, 90, 180], h_deg: [0, 360], candela: [[1, 0, 0], [1, 0, 0]] };
        if (sr.kind === 'rays') o.rays_list = sr.list || [[0, 0, 0, 0, 0, 1, 1, 0]];
        if (sr.radius !== undefined) o.radius = sr.radius;
        if (sr.cone !== undefined) o.cone_deg = sr.cone;
        if (sr.fwhm) o.fwhm_deg = sr.fwhm;
        if (sr.waist) o.waist = sr.waist;
        const pw = polWire(); if (pw) o.polarization = pw;
        return o;
      }),
      detectors: n.detectors.map((d) => ({ row: d.row < 0 || d.row > last ? last : d.row, nx: d.nx || 64 })), far_field: n.far === 'angular' ? { kind: 'angular', v_step_deg: 5, h_step_deg: 15, axis: n.sources[0] ? n.sources[0].dir : [0, 0, 1] } : n.far ? { nx: 48, max_deg: 60 } : undefined, label: state.name || '' };
  }
  const NSC_COL = { direct: '--accent', ghost: '--pick', scattered: '--third' };
  function runNsc() {
    const n = nscState(), t0 = performance.now(), my = ++lens.nscJob;
    $('#lensStatus').textContent = 'Monte Carlo: ' + n.rays + ' rays…';
    let req;
    try { req = nscReq(); } catch (e) { lens.nscRes = null; lens.nscErr = e.message; $('#lensStatus').textContent = e.message; return; }
    callAsync(req).then((r) => {
      if (my !== lens.nscJob) return;
      if (r.error) { lens.nscRes = null; lens.nscErr = r.error; $('#lensStatus').textContent = r.error; }
      else {
        lens.nscRes = r; lens.nscErr = null;
        lens.rays = r.paths.map((pth) => ({ points: pth.points, status: 'ok', color: NSC_COL[pth.category], alpha: pth.end === 'detected' ? 0.75 : 0.35, width: 0.9, nsc: true }));
        $('#lensStatus').textContent = r.rays + ' Monte Carlo rays in ' + (performance.now() - t0).toFixed(0) + ' ms';
        const t = r.totals, L = r.launched || 1, d0 = r.detectors[0] || { direct: 0, ghost: 0, scattered: 0 }, pc = (x) => num(100 * x / L, 3) + ' %';
        $('#lensTiles').replaceChildren(tile('On the detector', pc(t.detected), r.detectors.length > 1 ? r.detectors.length + ' detectors' : 'of the launched power'), tile('Direct', pc(d0.direct), 'the design path'),
          tile('Ghosts', pc(d0.ghost), 'other specular paths'), tile('Scattered', pc(d0.scattered), 'surface scatter'), tile('Absorbed', pc(t.absorbed + t.surface_loss), 'baffles, coatings, detectors elsewhere'), tile('Escaped', pc(t.escaped), 'left the system'),
          ...(d0.luminous_lm !== undefined ? [tile('Luminous flux', num(d0.luminous_lm, 4) + ' lm', 'on the detector, per W launched'), tile('Peak illuminance', num(d0.illuminance_peak_lx, 4) + ' lx', 'brightest pixel'),
            (() => { const tl = tile('Color', d0.colour ? 'x ' + num(d0.colour.x, 3) + ' y ' + num(d0.colour.y, 3) : '—', d0.colour ? Math.round(d0.colour.cct_k) + ' K correlated' : 'nothing detected'); if (d0.colour) tl.prepend(h('span', { style: 'float:right;width:14px;height:14px;border-radius:50%;background:' + d0.colour.hex + ';border:1px solid var(--line)' })); return tl; })()] : []));
        $('#wlLegend').replaceChildren(...[['direct', 'direct'], ['ghost', 'ghost'], ['scattered', 'scattered']].map(([k, lab]) => h('span', null, h('i', { style: 'border-color:' + css(NSC_COL[k]) }), lab)));
      }
      drawLens();
      if (lens.side === 'nsc') renderSide();
    });
  }
  function renderLensMode() {
    const n = nscState(), seg = $('#lensMode');
    if (!seg) return;
    seg.replaceChildren(...[[false, 'Sequential'], [true, 'Non-sequential']].map(([on, lab]) => h('button', { type: 'button', class: !!n.on === on ? 'on' : '', onclick: () => { if (!!n.on === on) return; n.on = on; lens.sel = -1; lens.inspect = null; lens.side = on ? 'nsc' : 'surfaces'; save(); renderSide(); lens.view.fit = true; recomputeLens(); } }, lab)));
  }
  function recomputeLens() {
    const t0 = performance.now();
    renderLensMode();
    if (nscState().on) {
      try { lens.layout = call({ cmd: 'layout', prescription: prescription(), wl: state.wl / 1000 }); lens.others = []; lens.err = null; } catch (e) { lens.layout = null; lens.err = e.message; $('#lensStatus').textContent = e.message; drawLens(); return; }
      if (!lens.nscRes) lens.rays = [];
      drawLens(); runNsc(); return;
    }
    try {
      const p = prescription(), wl = state.wl / 1000;
      lens.layout = call({ cmd: 'layout', prescription: p, wl });
      lens.rays = call(traceReq('trace', { track: { polarization: state.track.polarization } })).rays;
      lens.others = mcOthers();
      const last = state.rows[state.rows.length - 1], hasImage = state.rows.length > 1 && !last.radius && !last.mirror;
      const pointSrc = state.src.kind === 'point', faceted = state.rows.some((r) => r.kind === 'mesh');
      const fo = faceted ? null : call(Object.assign({ cmd: 'first_order', prescription: hasImage ? Object.assign({}, p, { rows: p.rows.slice(0, -1) }) : p, wl }, pointSrc ? { object_z: state.src.pos[2] } : {}));
      lens.stopInfo = stopIndex() === null ? null : call({ cmd: 'stop_info', prescription: p, wl, fallback_radius: state.beam });
      const epd = lens.stopInfo && Number.isFinite(lens.stopInfo.epd) ? lens.stopInfo.epd : null;
      const unaimed = lens.rays.filter((r) => r.aimed === false).length;
      if (lens.sel >= lens.rays.length) lens.sel = -1;
      if (lens.sel >= 0) runInspect();
      const ok = lens.rays.filter((r) => r.status === 'ok'), meanT = ok.length ? ok.reduce((s, r) => s + r.transmission, 0) / ok.length : NaN;
      $('#lensTiles').replaceChildren(...[
        tile('EFL', fo && Number.isFinite(fo.efl) ? num(fo.efl, 3) : '—', faceted ? 'not defined with a mesh surface' : 'mm, infinite object'), tile('BFL', fo && Number.isFinite(fo.bfl) ? num(fo.bfl, 3) : '—', 'mm from last optical vertex'),
        epd !== null ? tile('Entrance pupil', num(epd, 3), 'mm diameter, at z = ' + num(lens.stopInfo.ep_z, 2)) : null,
        state.src.kind === 'collimated' ? tile('f-number', fo && Number.isFinite(fo.efl) ? num(Math.abs(fo.efl) / (epd !== null ? epd : 2 * state.beam), 2) : '—', epd !== null ? 'EFL / entrance pupil diameter' : 'EFL / beam diameter')
          : state.src.kind === 'point' ? tile('Image distance', fo && Number.isFinite(fo.image_distance) ? num(fo.image_distance, 3) : '—', 'mm, on-axis point at z = ' + num(state.src.pos[2], 1))
          : tile('Wavelengths', String(allWavelengths().length), 'in the ray list'),
        tile('Rays through', ok.length + ' / ' + lens.rays.length, unaimed ? unaimed + ' could not be aimed at the stop' : ok.length < lens.rays.length ? 'some rays stopped' : 'none vignetted'),
        state.track.polarization ? tile(state.pol.kind === 'unpol' ? 'Transmission' : 'Throughput', num(meanT, 4), POL_NAMES[state.pol.kind] + ' input, ray mean')
          : tile('Transmission', 'off', 'polarization tracking is off (Rays tab)')].filter(Boolean));
      lens.err = null;
      $('#lensStatus').textContent = lens.rays.length + ' rays in ' + (performance.now() - t0).toFixed(0) + ' ms';
      const wls = allWavelengths();
      $('#wlLegend').replaceChildren(...(colorByField() ? fieldList().map((f, i) => h('span', null, h('i', { style: 'border-color:' + css(WL_TOKENS[i % WL_TOKENS.length]) }), fieldLabel(i)))
        : wls.length > 1 ? wls.map((w) => h('span', null, h('i', { style: 'border-color:' + css(wlToken(w)) }), num(w * 1000, 1) + ' nm')) : []));
    } catch (e) { lens.layout = null; lens.err = e.message; $('#lensStatus').textContent = e.message; }
    drawLens();
    if (active === 'elem' && typeof elDraw === 'function') { el.cache.clear(); elDraw(); }
    if (lens.side === 'ray') renderSide();
  }
  let timer = null;
  function changed(structural) {
    save(); markDirty(); histRecord();
    if (structural) { renderSide(); }
    pol.stale = true; gh.stale = true; spots.stale = true; if (ft.res) ft.stale = true; rt.stale = true; grt.scan = null; grt.pt = null;
    clearTimeout(timer); timer = setTimeout(recomputeLens, 60);
    nbLive();
  }
  refreshers.lens = () => { lens.view.fit = true; renderSource(); renderSide(); recomputeLens(); };


  // ═════════ MULTIPLE CONFIGURATIONS ═════════
  // state.mc = { params: [{ uid, key }], configs: [{ name, values: [] }], active, overlay }.
  // The active configuration's values live in state.rows, so every tab and the optimizer work on it unchanged;
  // switching stores the rows' values into the old configuration and loads the new one.
  const MC_KEYS = [['thickness', 'Thickness (mm)', 'num'], ['radius', 'Radius (mm, empty = flat)', 'num'], ['conic', 'Conic', 'num'], ['sd', 'Semi-diameter (mm)', 'num'],
    ['dx', 'Decenter x (mm)', 'num'], ['dy', 'Decenter y (mm)', 'num'], ['tx', 'Tilt x (°)', 'num'], ['ty', 'Tilt y (°)', 'num'], ['tz', 'Tilt z (°)', 'num'],
    ['material', 'Material', 'mat'], ['coating', 'Coating', 'coat'], ['mirror', 'Mirror', 'bool']];
  const MC_LABEL = Object.fromEntries(MC_KEYS.map(([k, l]) => [k, l]));
  const CFG_TOKENS = ['--third', '--w6', '--w4', '--w5', '--accent', '--pick'];
  const rowByUid = (uid, rows) => (rows || state.rows).find((r) => r.uid === uid);
  function mcStore() {
    const mc = state.mc; if (!mc) return;
    const cfg = mc.configs[mc.active];
    mc.params.forEach((p, i) => { const r = rowByUid(p.uid); if (r) cfg.values[i] = clone(r[p.key] === undefined ? null : r[p.key]); });
  }
  function mcApply(rows, k) {
    const mc = state.mc, cfg = mc.configs[k];
    mc.params.forEach((p, i) => { const r = rowByUid(p.uid, rows); if (r && cfg.values[i] !== undefined) r[p.key] = clone(cfg.values[i]); });
    return rows;
  }
  /** The rows of configuration k (a copy). */
  function rowsOf(k) { mcStore(); return k === state.mc.active ? clone(state.rows) : mcApply(clone(state.rows), k); }
  /** Run fn with state.rows temporarily replaced. */
  function withRows(rows, fn) { const keep = state.rows; state.rows = rows; try { return fn(); } finally { state.rows = keep; } }
  function mcSwitch(k) {
    const mc = state.mc; if (!mc || k === mc.active || k < 0 || k >= mc.configs.length) return;
    mcStore(); mc.active = k; mcApply(state.rows, k);
    lens.view.fit = false; changed(true); renderCfgBar();
    toast('Configuration ' + (k + 1) + (mc.configs[k].name ? ' · ' + mc.configs[k].name : ''), 1400);
  }
  function mcCreate() {
    state.mc = { params: [], configs: [{ name: 'Config 1', values: [] }, { name: 'Config 2', values: [] }], active: 0, overlay: true };
    changed(true); renderCfgBar();
  }
  function mcAddParam(uid, key) {
    const mc = state.mc; if (mc.params.some((p) => p.uid === uid && p.key === key)) { toast('That parameter is already in the table'); return; }
    mcStore();
    const r = rowByUid(uid), v = clone(r[key] === undefined ? null : r[key]);
    mc.params.push({ uid, key }); mc.configs.forEach((c) => c.values.push(clone(v)));
    changed(true);
  }
  function mcRemoveParam(i) { const mc = state.mc; mcStore(); mc.params.splice(i, 1); mc.configs.forEach((c) => c.values.splice(i, 1)); changed(true); }
  function mcAddConfig() { const mc = state.mc; mcStore(); const src = mc.configs[mc.active]; mc.configs.push({ name: 'Config ' + (mc.configs.length + 1), values: clone(src.values) }); changed(true); renderCfgBar(); }
  function mcRemoveConfig(k) {
    const mc = state.mc;
    if (mc.configs.length <= 1) { state.mc = null; changed(true); renderCfgBar(); return; }
    mcStore(); mc.configs.splice(k, 1);
    if (mc.active >= mc.configs.length) mc.active = mc.configs.length - 1;
    if (k <= mc.active) mcApply(state.rows, mc.active);
    changed(true); renderCfgBar();
  }
  function cfgName(k) { const c = state.mc.configs[k]; return (k + 1) + (c.name ? ' · ' + c.name : ''); }
  function renderCfgBar() {
    const sel = $('#cfgSel'), box = $('#cfgBox'); if (!sel) return;
    const mc = state && state.mc;
    box.hidden = !mc;
    if (!mc) return;
    sel.replaceChildren(...mc.configs.map((c, k) => { const o = h('option', { value: String(k) }, 'Config ' + cfgName(k)); if (k === mc.active) o.selected = true; return o; }));
  }
  function mcValueInput(p, k, i) {
    const mc = state.mc, v = mc.configs[k].values[i], kind = (MC_KEYS.find((x) => x[0] === p.key) || [])[2];
    const set = (x) => { mcStore(); mc.configs[k].values[i] = x; if (k === mc.active) { const r = rowByUid(p.uid); if (r) r[p.key] = clone(x); } changed(true); };
    if (kind === 'mat') { const s2 = h('select', { class: 'in', 'aria-label': 'Material' }, Object.keys(state.materials).map((m) => h('option', { value: m }, m))); s2.value = v; s2.addEventListener('change', () => set(s2.value)); return s2; }
    if (kind === 'coat') { const s2 = h('select', { class: 'in', 'aria-label': 'Coating' }, [h('option', { value: '' }, 'none')].concat(Object.keys(state.coatings).map((m) => h('option', { value: m }, m)))); s2.value = v || ''; s2.addEventListener('change', () => set(s2.value)); return s2; }
    if (kind === 'bool') { const c = h('input', { type: 'checkbox', 'aria-label': 'Mirror' }); c.checked = !!v; c.addEventListener('change', () => set(c.checked)); return c; }
    const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', value: v === null || v === undefined ? '' : String(v), 'aria-label': MC_LABEL[p.key] });
    inp.addEventListener('change', () => { const t = inp.value.trim(); if (t === '' && p.key === 'radius') return set(null); const x = Number(t); if (!t || !Number.isFinite(x)) { toast('"' + inp.value + '" is not a number'); inp.value = v === null ? '' : String(v); return; } set(x); });
    return inp;
  }
  function renderConfigs(body) {
    const mc = state.mc;
    if (!mc) {
      body.replaceChildren(h('p', { class: 'hint' }, 'Configurations let one design hold several versions of itself: zoom positions, a focus mechanism, swapped filters or coatings, a mirror flipped in or out. Choose which surface parameters change; everything else is shared. The Lens tab can draw all configurations at once, and every other tab works on the configuration in use.'),
        h('div', { class: 'acts', style: 'margin-top:10px' }, h('button', { class: 'btn pri', type: 'button', onclick: mcCreate }, 'Create configurations')));
      return;
    }
    mcStore();
    const seq = state.rows.map((r, i) => [r.uid, (i + 1) + ' · ' + (r.name || 'Surface ' + (i + 1))]);
    const rowSel = h('select', { class: 'in', id: 'mc-row', 'aria-label': 'Surface' }, seq.map(([u, l]) => h('option', { value: u }, l)));
    const keySel = h('select', { class: 'in', id: 'mc-key', 'aria-label': 'Parameter' }, MC_KEYS.map(([k, l]) => h('option', { value: k }, l)));
    if (state.rows[lens.open]) rowSel.value = state.rows[lens.open].uid;
    const head = h('tr', null, h('th', null, 'Surface · parameter'), mc.configs.map((c, k) => {
      const nm = h('input', { type: 'text', class: 'in cfgname', value: c.name || '', 'aria-label': 'Name of configuration ' + (k + 1) });
      nm.addEventListener('change', () => { c.name = nm.value.trim(); save(); markDirty(); histRecord(); renderCfgBar(); });
      return h('th', { class: k === mc.active ? 'on' : '' }, h('div', { class: 'cfgh' }, h('button', { type: 'button', class: 'cfgk', title: 'Use configuration ' + (k + 1), onclick: () => { mcSwitch(k); renderSide(); } }, String(k + 1)), nm,
        h('button', { type: 'button', class: 'xb', title: 'Delete configuration ' + (k + 1), 'aria-label': 'Delete configuration ' + (k + 1), onclick: () => { mcRemoveConfig(k); renderSide(); } }, '✕')));
    }), h('th', null));
    const body2 = mc.params.map((p, i) => {
      const r = rowByUid(p.uid), ri = state.rows.indexOf(r);
      return h('tr', null, h('td', { class: 'pl' }, r ? (ri + 1) + ' · ' + (r.name || 'Surface ' + (ri + 1)) : 'deleted surface', h('div', { class: 'hint' }, MC_LABEL[p.key] || p.key)),
        mc.configs.map((c, k) => h('td', { class: k === mc.active ? 'on' : '' }, r ? mcValueInput(p, k, i) : '—')),
        h('td', null, h('button', { type: 'button', class: 'xb', 'aria-label': 'Remove this parameter', title: 'Remove this parameter', onclick: () => { mcRemoveParam(i); renderSide(); } }, '✕')));
    });
    const ov = h('input', { type: 'checkbox', id: 'mc-ov' }); ov.checked = !!mc.overlay;
    ov.addEventListener('change', () => { mc.overlay = ov.checked; save(); recomputeLensNow(); });
    body.replaceChildren(
      h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Tap a configuration’s number to use it. Values in its column are the ones in the surface editor; editing either changes both.'),
      h('div', { class: 'mctable' }, h('table', { class: 'mc' }, h('thead', null, head), h('tbody', null, body2.length ? body2 : h('tr', null, h('td', { colspan: mc.configs.length + 2, class: 'hint' }, 'No parameters yet: add one below.'))))),
      h('div', { class: 'form', style: 'margin-top:10px' }, h('label', { class: 'f' }, 'Surface', rowSel), h('label', { class: 'f' }, 'Parameter', keySel),
        h('label', { class: 'f' }, ' ', h('button', { class: 'btn', type: 'button', onclick: () => { mcAddParam(rowSel.value, keySel.value); renderSide(); } }, 'Add parameter')),
        h('label', { class: 'f' }, ' ', h('button', { class: 'btn', type: 'button', onclick: () => { mcAddConfig(); renderSide(); } }, 'Add configuration'))),
      h('label', { class: 'ck', style: 'margin-top:10px' }, ov, ' Draw every configuration in the layout'),
      h('div', { class: 'subh', style: 'margin-top:12px' }, 'Compare'), h('div', { id: 'mcCmp' }, h('button', { class: 'btn', type: 'button', onclick: mcCompare }, 'Compare configurations')));
  }
  /** First-order data, spot sizes, and throughput of every configuration. */
  function mcCompare() {
    const mc = state.mc, out = $('#mcCmp'); if (!mc || !out) return;
    const rows = mc.configs.map((c, k) => withRows(rowsOf(k), () => {
      try {
        const p = prescription(), wl = state.wl / 1000, last = state.rows[state.rows.length - 1], hasImage = state.rows.length > 1 && !last.radius && !last.mirror;
        let efl = NaN; try { efl = call({ cmd: 'first_order', prescription: hasImage ? Object.assign({}, p, { rows: p.rows.slice(0, -1) }) : p, wl }).efl; } catch (e) { /* no first order */ }
        const sp = call(traceReq('spots', { n: 11, track: { polarization: false } })), fs = sp.fields || [];
        const tr = call(traceReq('trace')).rays, ok = tr.filter((r) => r.status === 'ok');
        return [cfgName(k), num(efl, 4), fs[0] ? num(fs[0].rms * 1000, 3) : '—', fs.length ? num(Math.max(...fs.map((f) => f.rms)) * 1000, 3) : '—', ok.length + ' / ' + tr.length, ok.length ? num(ok.reduce((a, r) => a + r.transmission, 0) / ok.length, 4) : '—'];
      } catch (e) { return [cfgName(k), '—', '—', '—', '—', e.message]; }
    }));
    out.replaceChildren(h('div', { class: 'mctable' }, h('table', { class: 'mc' }, h('thead', null, h('tr', null, ['Configuration', 'EFL (mm)', 'On-axis RMS (µm)', 'Worst RMS (µm)', 'Rays through', 'Transmission'].map((x) => h('th', null, x)))),
      h('tbody', null, rows.map((r, k) => h('tr', { class: k === mc.active ? 'on' : '' }, r.map((x) => h('td', null, x))))))),
      h('button', { class: 'btn sm', type: 'button', style: 'margin-top:8px', onclick: mcCompare }, 'Recalculate'));
  }
  /** Layouts and rays of the other configurations, for the overlay. */
  function mcOthers() {
    const mc = state.mc; if (!mc || !mc.overlay || mc.configs.length < 2) return null;
    const out = [];
    mc.configs.forEach((c, k) => {
      if (k === mc.active) return;
      try { withRows(rowsOf(k), () => { const p = prescription(); out.push({ k, layout: call({ cmd: 'layout', prescription: p, wl: state.wl / 1000 }), rays: call(traceReq('trace', { track: { polarization: false } })).rays }); }); } catch (e) { /* skip a configuration that does not trace */ }
    });
    return out;
  }

