  // ───────── state ─────────
  let state = null;
  /** Ray data kept by the Rays tab (and the Lens trace): saved with the design. */
  const TRACK_DEFAULTS = { position: true, direction: true, path: true, polarization: true, jones: false, at: 'all', src: 'lens', maxRows: 100000, digits: 6 };
  /** Bring a saved or example design up to the current shape (older saves lack newer fields). */
  function normalize(st) {
    if (!Array.isArray(st.versions)) st.versions = [];
    if (!st.pol) st.pol = { kind: 'unpol', angle: 0 };
    if (!Array.isArray(st.wls) || !st.wls.length) st.wls = [st.wl];
    st.wl = st.wls[0];
    st.src = Object.assign({ kind: 'collimated', pos: [0, 0, -100], aim: st.beam, csv: '', fill: 'first' }, st.src || {});
    if (!Array.isArray(st.src.points) || !st.src.points.length) st.src.points = [st.src.pos.slice()];
    if (!Array.isArray(st.fields) || !st.fields.length) st.fields = [st.field.slice()];
    st.field = st.fields[0]; st.src.pos = st.src.points[0];
    if (!st.colorBy) st.colorBy = 'auto';
    st.track = Object.assign({}, TRACK_DEFAULTS, st.track || {});
    st.views = Object.assign({ spot: null, pol: null, sphere: null }, st.views || {});
    for (const k of Object.keys(DEF_MATS)) if (!st.materials[k]) st.materials[k] = clone(DEF_MATS[k]);
    st.rows = st.rows.map((r) => {
      const o = Object.assign(clone(ROW_DEFAULTS), r);
      if ((!r.asph || !r.asph.length) && (r.a4 || r.a6)) o.asph = r.a6 ? [r.a4 || 0, r.a6] : [r.a4];
      delete o.a4; delete o.a6;
      return o;
    });
    ensureUids(st);
    if (st.mc && (!Array.isArray(st.mc.configs) || st.mc.configs.length < 1)) st.mc = null;
    if (st.mc) { st.mc.params = st.mc.params || []; st.mc.active = Math.min(Math.max(st.mc.active | 0, 0), st.mc.configs.length - 1); if (st.mc.overlay === undefined) st.mc.overlay = true; }
    return st;
  }
  /** Every row gets a stable id so configurations survive inserting, moving, and deleting rows. */
  function ensureUids(st) {
    const seen = new Set();
    for (const r of st.rows) { if (!r.uid || seen.has(r.uid)) r.uid = 'r' + Math.random().toString(36).slice(2, 9); seen.add(r.uid); }
  }
  /** Open the tab and view an example is meant to be seen in, with its tip. */
  /** Set up the views an example is meant to be seen in, stay on the current tab, and say where to look. */
  function showExample(sh, name) {
    sh = sh || {};
    if (sh.pol) { pol.view = sh.pol; if (sh.metric) pol.metric = sh.metric; if (sh.part) pol.part = sh.part; if (sh.pn) pol.pn = sh.pn; if (sh.n) pol.n = sh.n; if (sh.scale) pol.scale = sh.scale; if (sh.isim) Object.assign(pol, sh.isim, { is: null, isKey: '' }); pol.stale = true; }
    if (sh.ana) ana.view = sh.ana;
    if (sh.stop) Object.assign(ana.st, sh.stop);
    if (sh.sk) Object.assign(ana.sk, sh.sk);
    if (sh.view) { lens.view.yaw = sh.view[0]; lens.view.pitch = sh.view[1]; lens.view.fit = true; }
    lens.nscRes = null;
    if (state.nsc && state.nsc.on) lens.side = 'nsc';
    if (sh.ghost) gh.mode = sh.ghost;
    if (sh.grat) { Object.assign(grLab(), sh.grat); grt.scan = null; grt.pt = null; save(); }
    if (sh.coat) { Object.assign(coat, sh.coat); cdUi.report = null; cdUi.msg = ''; }
    showTab(active);
    const lead = 'Loaded “' + name + '”.', tab = sh.tab || 'lens';
    if (!sh.tip) toast(lead, 3000);
    else if (tab === active) toast(lead + ' ' + sh.tip, 9000);
    else toast(lead + ' Best seen in ' + sh.tip, 10000, ['Show me', () => showTab(tab)]);
  }
  function loadExample(name, keepLib) {
    const ex = clone(EXAMPLES[name]);
    state = Object.assign({ name, materials: keepLib && state ? state.materials : clone(DEF_MATS), coatings: keepLib && state ? Object.assign(clone(DEF_COATS), state.coatings) : clone(DEF_COATS) }, ex);
    if (ex.extraMats) { Object.assign(state.materials, ex.extraMats); delete state.extraMats; }
    normalize(state);
    if (ex.focus) focusImage(true);
    if (ex.best) bestFocus(true);
  }
  function save() { if (typeof sbUpdate === 'function' && state) sbUpdate(); if (state) { ensureUids(state); mcStore(); } try { localStorage.setItem('polartrace.v1', JSON.stringify(state)); } catch (e) { /* storage unavailable */ } }
  function restore() {
    try { const s = JSON.parse(localStorage.getItem('polartrace.v1')); if (s && s.rows && s.materials && s.coatings) { state = normalize(s); return true; } } catch (e) { /* ignore */ }
    return false;
  }
  const matWire = (key) => state.materials[key] || CAT('AIR');
  function itemWire(it) {
    if (it.t === 'repeat') return { Repeat: { times: Math.max(0, it.times | 0), items: it.items.map(itemWire) } };
    const medium = it.kind === 'biaxial' ? { Biaxial: { n: [K(it.na), K(it.nb), K(it.nc)], phi_deg: it.az || 0, theta_deg: 0, psi_deg: 0 } } : { Iso: matWire(it.material) };
    return { Layer: { medium, thickness: it.mode === 'qwot' ? { Qwot: { at_um: it.v / 1000 } } : { Nm: it.v }, label: '' } };
  }
  const reverseItems = (items) => items.slice().reverse().map((it) => (it.t === 'repeat' ? Object.assign({}, it, { items: reverseItems(it.items) }) : it));
  function coatWire(key, flip) {
    const items = state.coatings[key];
    if (!items) return { name: '', items: [] };
    return { name: key, items: (flip ? reverseItems(items) : items).map(itemWire) };
  }
  function meshWire(r) {
    if (!r.mesh || !r.mesh.length) return [];
    const k = r.meshScale || 1;
    let ox = 0, oy = 0, oz = 0;
    if (r.meshCenter) {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const t of r.mesh) for (let i = 0; i < 9; i++) { lo[i % 3] = Math.min(lo[i % 3], t[i]); hi[i % 3] = Math.max(hi[i % 3], t[i]); }
      ox = (lo[0] + hi[0]) / 2; oy = (lo[1] + hi[1]) / 2; oz = lo[2];
    }
    return r.mesh.map((t) => t.map((v, i) => (v - (i % 3 === 0 ? ox : i % 3 === 1 ? oy : oz)) * k));
  }
  function apertureWire(r) {
    if (r.ap === 'none') return 'None';
    if (r.ap === 'annular') return { Annular: { inner: r.inner || 0, outer: r.sd || 0 } };
    if (r.ap === 'rect') return { Rectangular: { half_x: r.hx || 0, half_y: r.hy || 0 } };
    if (r.ap === 'ellipse') return { Elliptical: { half_x: r.hx || 0, half_y: r.hy || 0 } };
    return null; // circular: semi_diameter
  }
  function stopIndex() { const i = state.rows.findIndex((r) => r.stop); return i < 0 ? null : i; }
  // depolarizing Mueller matrix of a row (null: none)
  function depMatrix(r) {
    if (!r.dep) return null;
    if (r.dep === 'ideal') return [[1, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    if (r.dep === 'partial') { const a = +r.depA || 0, b = +r.depB || 0; return [[1, 0, 0, 0], [0, a, 0, 0], [0, 0, a, 0], [0, 0, 0, b]]; }
    const v = String(r.depM || '').split(/[\s,;]+/).filter((x) => x !== '').map(Number);
    if (v.length !== 16 || v.some((x) => !Number.isFinite(x))) return null;
    return [0, 1, 2, 3].map((i) => v.slice(4 * i, 4 * i + 4));
  }
  /** Which glasses in the design have thermal data (catalog TD lines, built-in N-BK7). */
  function thermalNote() {
    const has = (k) => { const m = state.materials[k]; return !!(m && ((m.Zemax && m.Zemax.thermal) || (m.Catalog && /^N?-?BK7$/i.test(m.Catalog.name)))); };
    const glassy = [...new Set(state.rows.filter((r) => !r.mirror && r.material && !/^air$/i.test(r.material) && !(state.materials[r.material] && state.materials[r.material].Constant && state.materials[r.material].Constant.n <= 1.01)).map((r) => r.material))];
    const miss = glassy.filter((k) => !has(k));
    return 'Glass expands and its index changes (Schott dn/dT) from its thermal data; air spaces follow the mount. ' + (miss.length ? 'No thermal data for ' + miss.join(', ') + ': they keep their index and thickness (load a Zemax .agf catalog in Materials for exact data).' : 'Every glass here has thermal data.');
  }
  function prescription() {
    const thermal = Number.isFinite(state.tempC) ? { temperature_c: state.tempC, reference_c: Number.isFinite(state.tempRef) ? state.tempRef : 20, mount_cte: (Number.isFinite(state.mountCte) ? state.mountCte : 23.6) * 1e-6 } : undefined;
    return { name: state.name, ambient: matWire(state.ambient), stop: stopIndex(), thermal, rows: state.rows.map((r) => {
      const o = { name: r.name, radius: r.radius ? r.radius : null, conic: r.conic || 0, asphere: r.kind === 'standard' ? (r.asph || []).filter((x) => Number.isFinite(x)) : [],
        thickness: r.thickness || 0, material: matWire(r.material), semi_diameter: r.ap === 'circular' && r.sd ? r.sd : null, coating: coatWire(r.coating, r.flip), mirror: !!r.mirror,
        decenter: [r.dx || 0, r.dy || 0], tilt: [r.tx || 0, r.ty || 0, r.tz || 0], follow: r.follow || 'None', kind: r.kind || 'standard' };
      if (r.kind === 'biconic') { o.radius_x = r.rx ? r.rx : null; o.conic_x = r.kx || 0; }
      if (r.kind === 'polynomial') o.poly = r.poly || [];
      if (r.kind === 'zernike') { o.zernike = (r.zern || []).filter((x) => Number.isFinite(x)); o.zernike_set = r.zset === 'standard' ? 'standard' : 'fringe'; }
      if (r.kind === 'qcon') o.qcon = (r.qc || []).filter((x) => Number.isFinite(x));
      if ((r.kind === 'zernike' || r.kind === 'qcon') && r.normR > 0) o.norm_radius = r.normR;
      if (r.kind === 'mesh') o.mesh = meshWire(r);
      const ap = apertureWire(r);
      if (ap !== null) o.aperture = ap;
      if (r.place === 'global') o.global = { origin: r.g.slice(0, 3), tilt: r.g.slice(3, 6) };
      if (r.cry && !r.mirror) {
        const th = (r.cryTheta || 0) * Math.PI / 180, ph = (r.cryPhi || 0) * Math.PI / 180, bi = r.cry === 'biaxial';
        o.crystal = { kind: r.cry, indices: (bi ? [r.cryNo, r.cryNe, r.cryN3] : [r.cryNo, r.cryNe]).map(matWire), axis: [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)], euler: (r.cryEuler || [0, 0, 0]).map((x) => x || 0), mode: bi && (r.cryMode === 'o' || r.cryMode === 'e') ? 'slow' : r.cryMode || 'o',
          frame: r.cryFrame || 'local', rotation_deg_per_mm: r.cryRot || 0, rotation_wl_um: (r.cryRotWl || 589.3) / 1000 };
        o.material = matWire(r.cryNo);
      }
      if (r.deform && Array.isArray(r.deform.zernike) && r.deform.zernike.some((a) => a !== 0)) o.deformation = r.deform;
      if (r.reflMode) o.reflect_mode = r.reflMode;
      if (r.smode) o.surface_mode = r.smode;
      if (r.sc) o.scatter = { model: r.sc, tis: +r.scTis || 0, side: r.scSide || null, sigma_deg: +r.scSigma || 2, slope: Number.isFinite(+r.scSlope) ? +r.scSlope : -2, rolloff: +r.scRoll || 0.01, depolarization: +r.scDepol || 0, rings: r.scRings || 4, azimuths: r.scAz || 12 };
      if (r.st === 'thermal' && !r.mirror) o.thermal_gradient = { delta_k: +r.stDT || 0, radius: +r.stR || 10, youngs_gpa: +r.stE || 82, stress_optic: +r.stK || 2.77, cte: Number.isFinite(r.stCte) ? r.stCte : undefined };
      else if (r.st && !r.mirror) o.stress = r.st === 'radial' ? { kind: 'radial', nm_per_cm: +r.stB || 0, radius: +r.stR || 10, power: Number.isFinite(+r.stP) ? +r.stP : 2 } : { kind: 'uniform', nm_per_cm: +r.stB || 0, angle_deg: +r.stAng || 0 };
      if (r.grin && !r.mirror) o.grin = r.grin;
      if (r.coating && (r.taper || r.taperA2)) o.coating_taper = { power: +r.taper || 0, a2: +r.taperA2 || 0 };
      if (r.gr) {
        o.grating = { model: r.gr, period_um: +r.grPeriod || 1, depth_um: +r.grDepth || 0, fill: +r.grFill, angle_deg: +r.grAngle || 0, order: Math.trunc(+r.grOrder || 0), ridge: matWire(r.grRidge), groove: r.grGroove ? matWire(r.grGroove) : null, harmonics: Math.trunc(+r.grN || 10), t_pass: +r.grTp, t_block: +r.grTb };
        if (r.gr === 'rcwa') Object.assign(o.grating, gratingAniso(r.grProfile, r.grBire, r.grNo, r.grNe, r.grAxTh, r.grAxPh, r.grSlices, r.grSlant));
        if (r.grPh) {
          const ph = { kind: r.grPh, design_um: (+r.grPhW || 550) / 1000, efficiency: r.grPhEff || 'ideal' };
          if (r.grPh === 'radial') { ph.coeffs = String(r.grPhC || '').split(/[\s,;]+/).filter(Boolean).map(Number).filter(Number.isFinite); ph.norm_radius = +r.grPhR || 1; }
          else if (r.grPh === 'hyperbolic') ph.focal_mm = +r.grPhF || 100;
          o.grating.phase = ph;
          if (r.gr === 'ideal') { delete o.grating.t_pass; delete o.grating.t_block; }
        }
      }
      const dm = depMatrix(r);
      if (dm) {
        o.depolarizer = { mueller: dm, combine: r.depCombine || 'after', frame: r.depFrame || 'global' };
        if (r.depCorr === 'partial') { o.depolarizer.correlation = { length_mm: Math.max(+r.depL || 0, 0) }; const m = +r.depMu || 0; if (m) o.depolarizer.correlation.mean_jones = [[[m, 0], [0, 0]], [[0, 0], [m, 0]]]; }
      }
      if (r.ns) {
        o.nonsequential = true;
        const f = r.nsFront || 'amb', b = r.nsBack || 'self';
        if (f.startsWith('row:')) o.front_medium_of = +f.slice(4); else if (f.startsWith('mat:')) o.front_material = matWire(f.slice(4));
        if (b.startsWith('row:')) o.back_medium_of = +b.slice(4);
      }
      return o;
    }) };
  }
  // ───────── user-defined rays ─────────
  const R2 = Math.SQRT1_2;
  /** Jones vector of an ellipse: orientation ψ and ellipticity χ in degrees, χ = +45 right circular. */
  function ellJones(psi, chi) {
    const p = psi * Math.PI / 180, x = chi * Math.PI / 180;
    return [[Math.cos(p) * Math.cos(x), Math.sin(p) * Math.sin(x)], [Math.sin(p) * Math.cos(x), -Math.cos(p) * Math.sin(x)]];
  }
  /** What an app polarization is for a Jones vector (overall phase and size dropped): unpol, lin, rcp, lcp, or ell. */
  function polFromJones(j) {
    const [[a, b], [c, d]] = j, s0 = a * a + b * b + c * c + d * d;
    if (!(s0 > 0)) return { kind: 'unpol', angle: 0 };
    return polFromStokes(a * a + b * b - c * c - d * d, 2 * (a * c + b * d), 2 * (b * c - a * d));
  }
  function polFromStokes(s1, s2, s3) {
    const r9 = (x) => +x.toFixed(9), chi = 0.5 * Math.atan2(s3, Math.hypot(s1, s2)) * 180 / Math.PI, psi = 0.5 * Math.atan2(s2, s1) * 180 / Math.PI;
    if (Math.abs(chi) < 1e-7) return { kind: 'lin', angle: r9(psi) };
    if (Math.abs(chi) > 45 - 1e-6) return { kind: chi > 0 ? 'rcp' : 'lcp', angle: 0 };
    return { kind: 'ell', angle: r9(psi), chi: r9(chi) };
  }
  function polToken(tok) {
    const t = tok.trim().toLowerCase();
    if (t === '' || t === 'default' || t === '-') return undefined;
    if (t === 'unpol' || t === 'unpolarized' || t === 'u') return [[0, 0], [0, 0]];
    if (t === 'x' || t === 'h') return [[1, 0], [0, 0]];
    if (t === 'y' || t === 'v') return [[0, 0], [1, 0]];
    if (t === 'rcp' || t === 'r') return [[R2, 0], [0, -R2]];
    if (t === 'lcp' || t === 'l') return [[R2, 0], [0, R2]];
    // elliptical: ell:<orientation °>:<ellipticity °> (+45 = right circular)
    const el = /^ell:([^:]+):([^:]+)$/.exec(t);
    if (el) { const psi = Number(el[1]), chi = Number(el[2]); return Number.isFinite(psi) && Number.isFinite(chi) ? ellJones(psi, chi) : null; }
    const a = Number(t.replace(/^lin:?/, ''));
    if (Number.isFinite(a)) { const r = a * Math.PI / 180; return [[Math.cos(r), 0], [Math.sin(r), 0]]; }
    return null;
  }
  /** Parse "x, y, z, kx, ky, kz[, wavelength nm[, polarization]]" lines. */
  function parseRayCsv(text) {
    const rays = [], errors = [];
    (text || '').split(/\r?\n/).forEach((line, i) => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return;
      const f = (/[,;\t]/.test(t) ? t.split(/[,;\t]/) : t.split(/\s+/)).map((x) => x.trim());
      const v = f.slice(0, 6).map(Number);
      if (f.length < 6 || v.some((x) => !Number.isFinite(x))) { if (!/^[a-z]/i.test(t)) errors.push('Line ' + (i + 1) + ': needs six numbers (x, y, z, kx, ky, kz)'); return; }
      if (v[3] === 0 && v[4] === 0 && v[5] === 0) { errors.push('Line ' + (i + 1) + ': the direction is zero'); return; }
      const ray = { r: v.slice(0, 3), k: v.slice(3, 6) };
      if (f[6] !== undefined && f[6] !== '' && f[6] !== '-') {
        const wl = Number(f[6]);
        if (!(wl > 0)) { errors.push('Line ' + (i + 1) + ': wavelength "' + f[6] + '" is not a positive number of nm'); return; }
        ray.wl = wl / 1000;
      }
      if (f[7] !== undefined) {
        const j = polToken(f[7]);
        if (j === null) { errors.push('Line ' + (i + 1) + ': polarization "' + f[7] + '" not recognized'); return; }
        if (j !== undefined) ray.jones = j;
      }
      rays.push(ray);
    });
    return { rays, errors };
  }
  /** Field points of the current source: angles [x, y] (deg), object points [x, y, z] (mm), or one entry for a ray list. */
  function fieldList() { return state.src.kind === 'collimated' ? state.fields : state.src.kind === 'point' ? state.src.points : [null]; }
  function fieldLabel(i) {
    const f = fieldList()[i];
    if (!f) return 'Ray list';
    if (f.length === 2) return f[0] ? '(' + num(f[0], 2) + '°, ' + num(f[1], 2) + '°)' : num(f[1], 2) + '°';
    return '(' + f.map((x) => num(x, 1)).join(', ') + ') mm';
  }
  const aimingAtStop = () => state.src.fill === 'stop' && stopIndex() !== null && state.src.kind !== 'list';
  function sourceWire(nOverride, fieldIndex) {
    const sr = state.src, n = nOverride || state.nrays, pick = (arr) => (fieldIndex === undefined || fieldIndex === null ? arr : [arr[Math.min(fieldIndex, arr.length - 1)]]).map((v) => v.slice());
    const aim = aimingAtStop() ? 'stop' : 'first';
    if (sr.kind === 'point') return { kind: 'point', points: pick(sr.points), radius: sr.aim, pattern: state.pattern, n, aim };
    if (sr.kind === 'list') return { kind: 'list', rays: parseRayCsv(sr.csv).rays };
    return { kind: 'collimated', fields: pick(state.fields), radius: state.beam, pattern: state.pattern, n, aim };
  }
  const colorByField = () => fieldList().length > 1 && (state.colorBy === 'field' || (state.colorBy === 'auto' && fieldList().length > 1));
  function rayToken(r) { return colorByField() ? WL_TOKENS[(r.field_index || 0) % WL_TOKENS.length] : wlToken(r.wl); }
  /** Radius of the sampled pupil on the first vertex plane. */
  function pupilRadius() {
    if (aimingAtStop() && lens.stopInfo) return Math.max(lens.stopInfo.stop_extent[0], lens.stopInfo.stop_extent[1]);
    if (state.src.kind === 'point') return state.src.aim;
    if (state.src.kind === 'list') { const rs = parseRayCsv(state.src.csv).rays; return Math.max(1e-6, ...rs.map((r) => Math.max(Math.abs(r.r[0]), Math.abs(r.r[1])))); }
    return state.beam;
  }
  /** Every wavelength in play, primary first; list rays may add their own. */
  function allWavelengths() {
    const w = state.wls.map((x) => x / 1000);
    if (state.src.kind === 'list') for (const r of parseRayCsv(state.src.csv).rays) if (r.wl && !w.includes(r.wl)) w.push(r.wl);
    return w;
  }
  const WL_TOKENS = ['--accent', '--pick', '--third', '--w4', '--w5'];
  function wlToken(wl) { const i = allWavelengths().indexOf(wl); return i < 0 ? '--mute' : WL_TOKENS[i % WL_TOKENS.length]; }
  const POL_NAMES = { unpol: 'unpolarized', lin: 'linear', rcp: 'right circular', lcp: 'left circular', ell: 'elliptical' };
  function polWire() {
    const p = state.pol || { kind: 'unpol' }, a = (p.angle || 0) * Math.PI / 180, r = Math.SQRT1_2;
    if (p.kind === 'lin') return { jones: [[Math.cos(a), 0], [Math.sin(a), 0]] };
    if (p.kind === 'rcp') return { jones: [[r, 0], [0, -r]] };
    if (p.kind === 'lcp') return { jones: [[r, 0], [0, r]] };
    if (p.kind === 'ell') return { jones: ellJones(p.angle || 0, p.chi || 0) };
    return null;
  }
  const traceReq = (cmd, extra) => { const x = Object.assign({}, extra || {}), n = x.n, fi = x.field; delete x.n; delete x.field; return Object.assign({ cmd, prescription: prescription(), wl: state.wl / 1000, wavelengths: state.wls.map((w) => w / 1000), source: sourceWire(n, fi), polarization: polWire() }, x); };
  /** Shift the image surface to the polychromatic minimum-RMS focus over all fields. */
  function bestFocus(silent) {
    try {
      const n = state.rows.length;
      if (n < 2) return;
      const r = call(traceReq('spots', { n: 11 }));
      if (!Number.isFinite(r.focus_shift)) { if (!silent) toast('No rays reached the image'); return; }
      state.rows[n - 2].thickness = +(state.rows[n - 2].thickness + r.focus_shift).toFixed(5);
      if (silent) return;
      if (Math.abs(r.focus_shift) < 1e-5) { toast('Already at best focus; RMS over all fields ' + um(r.rms_at_best) + ' µm'); return; }
      toast('Image moved ' + lenFmt(r.focus_shift, 4) + '; RMS over all fields ' + um(r.rms_at_best) + ' µm');
      changed(true);
    } catch (e) { if (!silent) toast(e.message); }
  }
  function focusImage(silent) {
    try {
      const n = state.rows.length;
      if (n < 2) return;
      if (state.rows.some((r) => r.kind === 'mesh')) { if (!silent) toast('No paraxial focus with a faceted mesh surface: set the image distance by hand'); return; }
      const p = prescription();
      p.rows = p.rows.slice(0, n - 1);
      const pointSrc = state.src && state.src.kind === 'point';
      const fo = call(Object.assign({ cmd: 'first_order', prescription: p, wl: state.wl / 1000 }, pointSrc ? { object_z: state.src.pos[2] } : {}));
      const d = fo ? (pointSrc ? fo.image_distance : fo.bfl) : null;
      if (d !== null && d !== undefined && Number.isFinite(d)) { state.rows[n - 2].thickness = +d.toFixed(4); if (!silent) toast(pointSrc ? 'Image plane moved to the paraxial image of the point source' : 'Image plane moved to the paraxial focus'); }
      else if (!silent) toast('No paraxial focus found for this system');
    } catch (e) { if (!silent) toast(e.message); }
  }

  // ───────── canvas helpers ─────────
  function fitCanvas(cv) {
    const r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(10, Math.round(r.width)), hh = Math.max(10, Math.round(r.height));
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hh * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hh);
    return { g, w, h: hh };
  }
  function niceStep(span, target) {
    const raw = span / target, p = Math.pow(10, Math.floor(Math.log10(raw)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
    return 10 * p;
  }
  const tickLabel = (v, step) => { const d = Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9))); return v.toFixed(step < 1 ? d + (String(step / Math.pow(10, -d)).includes('.') ? 1 : 0) : 0); };

  /** Line chart with crosshair tooltip. spec: {x, series:[{name,y,color,dash}], xlabel, ylabel, ymin, ymax} */
  /** a short text description of a chart for screen readers: axes, ranges, and each series' span */
  function chartLabel(spec) {
    try {
      const xs = spec.x || [], fin = (a) => a.filter(Number.isFinite), parts = [];
      parts.push('Chart' + (spec.ylabel ? ' of ' + spec.ylabel : '') + (spec.xlabel ? ' against ' + spec.xlabel : '') + (xs.length ? ', from ' + num(xs[0], 3) + ' to ' + num(xs[xs.length - 1], 3) : '') + '.');
      for (const sr of (spec.series || []).slice(0, 8)) { const y = fin(sr.y || []); if (!y.length) continue; const i0 = (sr.y || []).indexOf(Math.min(...y)), i1 = (sr.y || []).indexOf(Math.max(...y)); parts.push((sr.name || 'Series') + ': ' + num(Math.min(...y), 4) + (xs[i0] !== undefined ? ' at ' + num(xs[i0], 3) : '') + ' to ' + num(Math.max(...y), 4) + (xs[i1] !== undefined ? ' at ' + num(xs[i1], 3) : '') + '.'); }
      return parts.join(' ');
    } catch (e) { return 'Chart'; }
  }
  function lineChart(cv, spec) {
    cv._spec = spec;
    cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', chartLabel(spec));
    const draw = (hoverI) => {
      const { g, w, h: hh } = fitCanvas(cv), ml = 54, mr = 14, mt = 12, mb = 40;
      const xs = spec.x, x0 = xs[0], x1 = xs[xs.length - 1];
      let lo = spec.ymin, hi = spec.ymax;
      if (lo === undefined || hi === undefined) {
        const all = spec.series.flatMap((s) => s.y).filter(Number.isFinite);
        const mn = Math.min(...all), mx = Math.max(...all), pad = (mx - mn) * 0.08 || Math.abs(mx) * 0.01 || 0.01;
        if (lo === undefined) lo = mn - pad; if (hi === undefined) hi = mx + pad;
      }
      const px = (x) => ml + (x - x0) / (x1 - x0 || 1) * (w - ml - mr), py = (y) => mt + (1 - (y - lo) / (hi - lo || 1)) * (hh - mt - mb);
      g.font = '12px ' + css('--body'); g.lineWidth = 1;
      const ys = niceStep(hi - lo, 5), xsStep = niceStep(x1 - x0, Math.max(3, Math.floor(w / 110)));
      g.textAlign = 'right'; g.textBaseline = 'middle';
      for (let v = Math.ceil(lo / ys - 1e-9) * ys; v <= hi + 1e-9; v += ys) {
        g.strokeStyle = css('--line'); g.beginPath(); g.moveTo(ml, py(v)); g.lineTo(w - mr, py(v)); g.stroke();
        g.fillStyle = css('--mute'); g.fillText(tickLabel(v, ys), ml - 7, py(v));
      }
      g.textAlign = 'center'; g.textBaseline = 'top';
      for (let v = Math.ceil(x0 / xsStep - 1e-9) * xsStep; v <= x1 + 1e-9; v += xsStep) g.fillText(tickLabel(v, xsStep), px(v), hh - mb + 7);
      g.fillStyle = css('--ink2'); g.fillText(spec.xlabel || '', (ml + w - mr) / 2, hh - 17);
      g.save(); g.beginPath(); g.rect(ml, mt - 2, w - ml - mr, hh - mt - mb + 4); g.clip();
      for (const b of spec.bands || []) { g.fillStyle = b.color; g.fillRect(px(b.x0), mt - 2, px(b.x1) - px(b.x0), hh - mt - mb + 4); }
      for (const s of spec.series) {
        g.strokeStyle = s.color; g.lineWidth = 2; g.lineJoin = 'round'; g.setLineDash(s.dash || []); g.beginPath();
        let pen = false;
        s.y.forEach((y, i) => { if (!Number.isFinite(y)) { pen = false; return; } if (pen && spec.wrap && Math.abs(y - s.y[i - 1]) > spec.wrap) pen = false; if (pen) g.lineTo(px(xs[i]), py(y)); else { g.moveTo(px(xs[i]), py(y)); pen = true; } });
        g.stroke();
      }
      g.restore(); g.setLineDash([]);
      if (hoverI != null) {
        const X = px(xs[hoverI]);
        g.strokeStyle = css('--mute'); g.lineWidth = 1; g.beginPath(); g.moveTo(X, mt); g.lineTo(X, hh - mb); g.stroke();
        const lines = [(spec.xlabel || 'x') + ': ' + num(xs[hoverI], 3)].concat(spec.series.map((s) => s.name + ': ' + num(s.y[hoverI], 5)));
        g.font = '12px ' + css('--mono');
        const tw = Math.max(...lines.map((l) => g.measureText(l).width)) + 16, th = lines.length * 17 + 10;
        const bx = X + 10 + tw > w - mr ? X - 10 - tw : X + 10, by = mt + 4;
        g.fillStyle = css('--surf'); g.strokeStyle = css('--mute'); g.beginPath(); g.roundRect(bx, by, tw, th, 6); g.fill(); g.stroke();
        g.textAlign = 'left'; g.textBaseline = 'top';
        lines.forEach((l, i) => { g.fillStyle = i ? (spec.series[i - 1].color) : css('--ink'); if (i) { g.fillRect(bx + 8, by + 8 + i * 17 + 5, 8, 3); g.fillStyle = css('--ink'); g.fillText(l, bx + 20, by + 6 + i * 17); } else g.fillText(l, bx + 8, by + 6); });
        for (const s of spec.series) if (Number.isFinite(s.y[hoverI])) { g.fillStyle = s.color; g.strokeStyle = css('--surf'); g.lineWidth = 2; g.beginPath(); g.arc(X, py(s.y[hoverI]), 4.5, 0, 7); g.fill(); g.stroke(); }
      }
      cv._geom = { ml, mr, w, x0, x1 };
    };
    draw(null);
    if (!cv._bound) {
      cv._bound = true;
      const move = (e) => {
        const sp = cv._spec, gm = cv._geom; if (!sp || !gm) return;
        const r = cv.getBoundingClientRect(), f = clamp((e.clientX - r.left - gm.ml) / (gm.w - gm.ml - gm.mr), 0, 1), xv = gm.x0 + f * (gm.x1 - gm.x0);
        let bi = 0; sp.x.forEach((x, i) => { if (Math.abs(x - xv) < Math.abs(sp.x[bi] - xv)) bi = i; });
        lineChart._draw(cv, bi);
      };
      cv.addEventListener('pointermove', move); cv.addEventListener('pointerdown', move);
      cv.addEventListener('pointerleave', () => lineChart._draw(cv, null));
    }
    cv._draw = draw;
  }
  lineChart._draw = (cv, i) => cv._draw && cv._draw(i);

  // ───────── tabs ─────────
  const TABS = [['lens', 'Lens'], ['spots', 'Spots'], ['fast', 'Fast trace'], ['rays', 'Rays'], ['ana', 'Analysis'], ['opt', 'Optimize'], ['tol', 'Tolerance'], ['coat', 'Coatings'], ['grat', 'Gratings'], ['pol', 'Polarization'], ['ghost', 'Ghosts'], ['env', 'Thermal & laser'], ['spec', 'Specs'], ['mat', 'Materials'], ['script', 'Script'], ['board', 'Board'], ['elem', 'Elements'], ['verify', 'Verify']];
  // the tab bar groups the tabs by what they are for
  const TAB_GROUPS = [['Build', ['lens', 'elem', 'rays', 'mat', 'coat', 'grat']], ['Analyze', ['spots', 'fast', 'ana', 'pol', 'ghost', 'env']], ['Improve', ['spec', 'opt', 'tol']], ['Tools', ['script', 'board', 'verify']]];
  let active = 'lens';
  const refreshers = {};
  function showTab(id) {
    active = id;
    for (const [t] of TABS) { $('#tab-' + t).classList.toggle('on', t === id); $('#tabbtn-' + t).setAttribute('aria-selected', t === id ? 'true' : 'false'); }
    if (location.hash !== '#' + id) { try { history.replaceState(null, '', '#' + id); } catch (e) { /* sandboxed */ } }
    const b = $('#tabbtn-' + id); if (b && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (typeof mnavUpdate === 'function') mnavUpdate();
    requestAnimationFrame(() => refreshers[id] && refreshers[id]());
  }

