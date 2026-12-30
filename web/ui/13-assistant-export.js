  // ═════════ DESIGN ASSISTANT (0.28): engine design_start / design_review ═════════
  const asst = { kind: 'achromat', efl: 100, fno: 5, field: 1.5, band: 'vis', crown: '', flint: '', busy: false, out: null, review: null, err: '' };
  const ASST_KINDS = [['achromat', 'Cemented achromat'], ['singlet', 'Best-form singlet'], ['triplet', 'Cooke triplet'], ['paraboloid', 'Paraboloidal mirror']];
  const ASST_GLASS = [['', 'default'], ['N-BK7', 'N-BK7'], ['N-SK16', 'N-SK16'], ['N-F2', 'N-F2'], ['N-SF11', 'N-SF11']];
  const sevChip = (s) => h('span', { class: 'chip', style: 'margin-right:6px;' + ({ issue: 'background:var(--bad,#c0392b);color:#fff', warn: 'background:var(--warn,#d68910);color:#fff', ok: 'background:var(--ok,#1e8449);color:#fff' }[s] || '') }, s);
  async function assistCreate() {
    asst.busy = true; asst.err = ''; showAssistant();
    const r = { cmd: 'design_start', kind: asst.kind, efl: asst.efl, fno: asst.fno, field_deg: asst.field };
    if (asst.band === 'mono') { r.wavelengths = [state.wl / 1000]; r.wl = state.wl / 1000; }
    if (asst.crown) r.crown = asst.crown;
    if (asst.flint) r.flint = asst.flint;
    const res = await callAsync(r);
    asst.busy = false;
    if (res.error) { asst.err = res.error; showAssistant(); return; }
    try {
      snapshot('Before the design assistant replaced “' + state.name + '”', true);
      const vs = state.versions, st = stateFromImport(res);
      st.versions = vs;
      adopt(st, 'Created a ' + (ASST_KINDS.find((k) => k[0] === asst.kind) || [0, 'design'])[1].replace(/^(?!Cooke)\w/, (c) => c.toLowerCase()));
    } catch (e) { asst.err = e.message; showAssistant(); return; }
    asst.out = res; asst.review = null;
    showAssistant();
  }
  async function assistReview() {
    asst.busy = true; asst.err = ''; showAssistant();
    const res = await callAsync(traceReq('design_review', {}));
    asst.busy = false;
    if (res.error) asst.err = res.error; else asst.review = res;
    showAssistant();
  }
  function assistFix(fix) {
    snapshot('Before an assistant fix', true);
    if (fix.kind === 'set' && state.rows[fix.row]) state.rows[fix.row][fix.param] = +fix.value.toFixed(6);
    else if (fix.kind === 'ar_coat') {
      const name = state.coatings['AR quarter-wave MgF2'] ? 'AR quarter-wave MgF2' : Object.keys(state.coatings).find((k) => /^AR/i.test(k));
      if (!name) { toast('No anti-reflection coating in the library'); return; }
      const amb = state.ambient || 'Air';
      for (const i of fix.rows) {
        const r = state.rows[i]; if (!r) continue;
        r.coating = name;
        // a coating faces the incoming light; on a surface where the ray leaves glass into air it is flipped
        r.flip = r.material === amb && i > 0 && state.rows[i - 1].material !== amb;
      }
    }
    changed(true); setDirty(true); histRecord(true);
    toast('Applied; reviewing again');
    assistReview();
  }
  function showAssistant() {
    const form = h('div', { class: 'form' },
      select('Kind', asst.kind, ASST_KINDS, (v) => { asst.kind = v; }, 'as-kind'),
      field('Focal length (mm)', asst.efl, (v) => { if (v > 0) asst.efl = v; }, { id: 'as-efl' }),
      field('f-number', asst.fno, (v) => { if (v >= 0.5) asst.fno = v; }, { id: 'as-fno' }),
      field('Half field (deg)', asst.field, (v) => { if (v >= 0) asst.field = v; }, { id: 'as-field' }),
      select('Wavelengths', asst.band, [['vis', 'Visible: F, d, C'], ['mono', 'One: ' + state.wl + ' nm']], (v) => { asst.band = v; }, 'as-band'),
      select('Crown', asst.crown, ASST_GLASS, (v) => { asst.crown = v; }, 'as-crown'),
      select('Flint (achromat)', asst.flint, ASST_GLASS, (v) => { asst.flint = v; }, 'as-flint'));
    const body = [
      h('div', { class: 'subh' }, 'Start a design'),
      h('p', { class: 'hint', style: 'margin:4px 0 8px' }, 'A starting point from first principles: a best-form singlet (Coddington shape factor), a cemented achromat (thin-lens achromat condition), the classic Cooke triplet scaled to your focal length, or a paraboloid. Thicknesses follow an edge rule, then the curvatures and the image distance are optimized for RMS spot over the field with the focal length held, and the clear apertures are set from the ray heights. It replaces the current design (Undo brings it back).'),
      form,
      h('div', { class: 'acts', style: 'margin:8px 0 14px' }, h('button', { class: 'btn pri', type: 'button', id: 'as-create', disabled: asst.busy ? 'disabled' : null, onclick: assistCreate }, asst.busy ? 'Working…' : 'Create design')),
      asst.out ? h('div', { class: 'hint', style: 'margin-bottom:12px' }, h('ul', null, asst.out.notes.map((n) => h('li', null, n))),
        'RMS spot: ' + asst.out.spots.map((s, i) => 'field ' + (i + 1) + ' ' + num(s.rms_um, 3) + ' µm (Airy ' + num(s.airy_um, 3) + ')').join(', ') + '.') : null,
      h('div', { class: 'subh' }, 'Review this design'),
      h('p', { class: 'hint', style: 'margin:4px 0 8px' }, 'Checks focus, f-number, the diffraction limit, vignetting, the dominant aberrations (with what usually cures them), field curvature, edge and center thicknesses, intersecting surfaces, apertures larger than a surface, and uncoated surfaces. Some findings have a one-click fix.'),
      h('div', { class: 'acts', style: 'margin-bottom:8px' }, h('button', { class: 'btn', type: 'button', id: 'as-review', disabled: asst.busy ? 'disabled' : null, onclick: assistReview }, asst.busy ? 'Working…' : 'Review')),
      asst.err ? h('p', { style: 'color:var(--bad,#c0392b)' }, asst.err) : null,
      asst.review ? h('div', { id: 'as-findings' }, h('p', null, h('b', null, 'Summary: '), asst.review.summary),
        asst.review.findings.map((f, i) => h('div', { style: 'border-top:1px solid var(--line);padding:6px 0' },
          h('div', null, sevChip(f.severity), h('b', null, f.title)),
          h('div', { class: 'hint', style: 'margin-top:2px' }, f.detail),
          f.fix ? h('button', { class: 'btn sm', type: 'button', id: 'as-fix-' + i, style: 'margin-top:4px', onclick: () => assistFix(f.fix) }, f.fix.kind === 'ar_coat' ? 'Coat those surfaces' : 'Apply') : null))) : null,
    ];
    showDialog('Design assistant', body.filter(Boolean), 'assistDlg');
  }
  function stateFromImport(res) {
    const p = res.prescription, src = res.source, mats = Object.assign(clone(DEF_MATS), state ? clone(state.materials) : {});
    const keyOf = (wire, hint) => {
      const js = JSON.stringify(wire);
      for (const k of Object.keys(mats)) if (JSON.stringify(mats[k]) === js) return k;
      let name = hint || 'Imported material', i = 2;
      while (mats[name] && JSON.stringify(mats[name]) !== js) name = (hint || 'Imported material') + ' (' + i++ + ')';
      mats[name] = wire; return name;
    };
    const rows = p.rows.map((r, i) => {
      const g = (res.glass_names || [])[i];
      const mk = r.mirror ? keyOf(r.material, 'Aluminum (mirror substrate)') : keyOf(r.material, g && g !== 'MIRROR' ? g : null);
      return row(r.name || 'S' + (i + 1), r.radius || null, r.thickness || 0, mk, r.semi_diameter || null, {
        conic: r.conic || 0, asph: r.asphere || [], kind: r.kind || 'standard', poly: r.poly || [], zern: r.zernike || [], zset: r.zernike_set || 'fringe', qc: r.qcon || [], normR: r.norm_radius || null, mirror: !!r.mirror, stop: p.stop === i, dx: (r.decenter || [0, 0])[0], dy: (r.decenter || [0, 0])[1],
        tx: (r.tilt || [0, 0, 0])[0], ty: (r.tilt || [0, 0, 0])[1], tz: (r.tilt || [0, 0, 0])[2], follow: r.follow || 'None' });
    });
    const wls = [res.wl].concat(res.wavelengths.filter((w) => w !== res.wl)).map((w) => +(w * 1000).toFixed(4));
    const st = { name: p.name || 'Imported', materials: mats, coatings: state ? state.coatings : clone(DEF_COATS), wl: wls[0], wls, ambient: 'Air', pattern: 'fan_y', nrays: 7, pol: { kind: 'unpol', angle: 0 }, rows };
    if (src.kind === 'point') { st.field = [0, 0]; st.fields = [[0, 0]]; st.beam = src.radius; st.src = { kind: 'point', points: src.points, pos: src.points[0], aim: src.radius, csv: '', fill: src.aim === 'stop' ? 'stop' : 'first' }; }
    else if (src.kind === 'list') {
      // back to the Rays panel's lines: x, y, z, kx, ky, kz[, nm[, polarization]]
      const tok = (j) => { const q = polFromJones(j); return q.kind === 'lin' ? 'lin:' + q.angle : q.kind === 'ell' ? 'ell:' + q.angle + ':' + q.chi : q.kind; };
      const csv = (src.rays || []).map((q) => q.r.concat(q.k).join(', ') + (q.wl || q.jones ? ', ' + (q.wl ? +(q.wl * 1000).toFixed(6) : '-') : '') + (q.jones ? ', ' + tok(q.jones) : '')).join('\n');
      const rad = Math.max(1e-3, ...(src.rays || []).map((q) => Math.hypot(q.r[0], q.r[1])));
      st.fields = [[0, 0]]; st.field = [0, 0]; st.beam = rad; st.src = { kind: 'list', pos: [0, 0, -100], aim: rad, csv, fill: 'first' };
    }
    else { st.fields = src.fields; st.field = src.fields[0]; st.beam = src.radius; st.src = { kind: 'collimated', pos: [0, 0, -100], aim: src.radius, csv: '', fill: src.aim === 'stop' ? 'stop' : 'first' }; }
    if (res.keepExtras) importExtras(res, st, keyOf);
    return st;
  }
  // Engine requests (File → Export, or written by scripts/agents) carry coatings, apertures, and polarization in wire form.
  function importExtras(res, st, keyOf) {
    const warn = res.warnings, coats = st.coatings = clone(st.coatings);
    const nOf = (m) => (m && m.Constant ? m.Constant.n : null);
    const items = (list) => (list || []).map((it) => {
      if (it.Repeat) return { t: 'repeat', times: it.Repeat.times | 0, items: items(it.Repeat.items) };
      const L = it.Layer || {}, md = L.medium || {}, th = L.thickness || {};
      if (md.Biaxial) { const n = md.Biaxial.n.map(nOf); if (n.every((x) => x !== null) && !th.Waves && !md.Biaxial.theta_deg && !md.Biaxial.psi_deg) return Object.assign({ t: 'layer', kind: 'biaxial', na: n[0], nb: n[1], nc: n[2], az: md.Biaxial.phi_deg || 0 }, th.Qwot ? { mode: 'qwot', v: th.Qwot.at_um * 1000 } : { mode: 'nm', v: th.Nm || 0 }); }
      if (!md.Iso) { warn.push('A coating layer with a tensor, a tilted axis, or a dispersive biaxial medium was replaced by an air gap.'); return { t: 'layer', kind: 'iso', material: keyOf({ Catalog: { name: 'AIR' } }, 'Air'), mode: 'nm', v: 0 }; }
      const material = keyOf(md.Iso, null);
      if (th.Qwot) return { t: 'layer', kind: 'iso', material, mode: 'qwot', v: th.Qwot.at_um * 1000 };
      if (th.Waves) {
        if (Math.abs(th.Waves.waves - 0.25) < 1e-9) return { t: 'layer', kind: 'iso', material, mode: 'qwot', v: th.Waves.at_um * 1000 };
        let n = nOf(md.Iso); if (n === null) { try { n = call({ cmd: 'material', material: md.Iso, wavelengths: [th.Waves.at_um] }).n[0]; } catch (e) { n = 1.5; warn.push('Layer thickness in waves converted with n ≈ 1.5.'); } }
        return { t: 'layer', kind: 'iso', material, mode: 'nm', v: +(th.Waves.waves * th.Waves.at_um * 1000 / n).toFixed(3) };
      }
      return { t: 'layer', kind: 'iso', material, mode: 'nm', v: th.Nm || 0 };
    });
    res.prescription.rows.forEach((r, i) => {
      const R = st.rows[i], c = r.coating;
      if (c && c.items && c.items.length) {
        const ui = items(c.items), js = JSON.stringify(ui);
        // the same coating with its layers listed the other way round is that coating, turned over
        const base = c.name || 'Imported coating', turned = coats[base] && JSON.stringify(coats[base]) !== js && JSON.stringify(reverseItems(coats[base])) === js;
        let name = base, k = 2;
        while (!turned && coats[name] && JSON.stringify(coats[name]) !== js) name = base + ' (' + k++ + ')';
        if (!turned) coats[name] = ui;
        R.coating = name; R.flip = !!turned;
      }
      const a = r.aperture;
      if (a === 'None') R.ap = 'none';
      else if (a && a.Annular) { R.ap = 'annular'; R.inner = a.Annular.inner; R.sd = a.Annular.outer; }
      else if (a && a.Rectangular) { R.ap = 'rect'; R.hx = a.Rectangular.half_x; R.hy = a.Rectangular.half_y; }
      else if (a && a.Elliptical) { R.ap = 'ellipse'; R.hx = a.Elliptical.half_x; R.hy = a.Elliptical.half_y; }
      else if (a && a.Circular) { R.ap = 'circular'; R.sd = a.Circular.radius; }
      if (r.grin) R.grin = r.grin;
      if (r.coating_taper) { R.taper = r.coating_taper.power || 0; R.taperA2 = r.coating_taper.a2 || 0; }
      importRowExtras(r, R, keyOf);
    });
    if (res.ambient) st.ambient = keyOf(res.ambient, 'Air');
    const pz = res.polarization;
    if (pz && pz.jones) st.pol = polFromJones(pz.jones);
    else if (pz && pz.stokes) {
      const [s0, s1, s2, s3] = pz.stokes, dop = Math.hypot(s1, s2, s3) / (s0 || 1);
      if (dop > 1 - 1e-6) st.pol = polFromStokes(s1, s2, s3);
      else if (dop > 1e-6) warn.push('Partially polarized input (degree of polarization ' + num(dop, 3) + ') was set to unpolarized.');
    }
    const th = res.prescription.thermal;
    if (th && Number.isFinite(th.temperature_c)) { st.tempC = th.temperature_c; st.tempRef = Number.isFinite(th.reference_c) ? th.reference_c : 20; st.mountCte = Number.isFinite(th.mount_cte) ? +(th.mount_cte * 1e6).toFixed(9) : 23.6; }
    if (Array.isArray(res.requirements) && res.requirements.length) {
      st.requirements = [];
      for (const q of res.requirements) {
        const lo = Number.isFinite(q.min), hi = Number.isFinite(q.max), o = { metric: q.metric, label: q.label || '' };
        if (!MET_CAT.some((m) => m[0] === q.metric)) { warn.push('Requirement “' + (q.label || q.metric) + '”: ' + q.metric + ' is not a metric the app knows; left out.'); continue; }
        if (lo && hi) Object.assign(o, { op: 'range', min: q.min, max: q.max });
        else if (lo || hi) Object.assign(o, { op: lo ? '>=' : '<=', value: lo ? q.min : q.max });
        else Object.assign(o, { op: { '<': '<=', '>': '>=', '==': '=' }[q.op] || q.op || '<=', value: q.value, tol: q.tol || 0 });
        if (q.metric === 'mtf') o.nu = Number.isFinite(q.nu) ? q.nu : Number.isFinite(res.mtf_nu) ? res.mtf_nu : 50;
        st.requirements.push(o);
      }
    }
  }
  /** The rest of an engine row (medium, surface physics, placement) in the app's row fields: the inverse of prescription(). */
  function importRowExtras(r, R, keyOf) {
    const nz = (v, d) => (Number.isFinite(v) ? v : d), deg = 180 / Math.PI;
    if (R.normR === null && r.semi_diameter && (r.kind === 'zernike' || r.kind === 'qcon')) R.normR = r.semi_diameter;
    if (r.radius_x) R.rx = r.radius_x;
    if (r.conic_x) R.kx = r.conic_x;
    if (r.mesh && r.mesh.length) Object.assign(R, { mesh: r.mesh, meshName: 'from the file', meshScale: 1, meshCenter: false });
    if (r.global) { R.place = 'global'; R.g = r.global.origin.concat(r.global.tilt || [0, 0, 0]); }
    if (r.surface_mode) R.smode = r.surface_mode;
    if (r.reflect_mode) R.reflMode = r.reflect_mode;
    const c = r.crystal;
    if (c) {
      const a = Array.isArray(c.axis) ? c.axis : [0, 0, 1], l = Math.hypot(...a) || 1, ix = c.indices || [];
      Object.assign(R, { cry: c.kind || 'uniaxial', cryNo: keyOf(ix[0], 'Crystal n_o'), cryNe: keyOf(ix[1] || ix[0], 'Crystal n_e'), cryTheta: Math.acos(Math.max(-1, Math.min(1, a[2] / l))) * deg, cryPhi: Math.atan2(a[1], a[0]) * deg,
        cryEuler: (c.euler || [0, 0, 0]).slice(), cryMode: c.mode || 'o', cryFrame: c.frame || 'local', cryRot: c.rotation_deg_per_mm || 0, cryRotWl: +(nz(c.rotation_wl_um, 0.5893) * 1000).toFixed(6) });
      if (ix[2]) R.cryN3 = keyOf(ix[2], 'Crystal n_z');
    }
    const d = r.deformation;
    if (d && Array.isArray(d.zernike)) R.deform = Object.assign({}, d, { norm_radius: d.norm_radius || r.semi_diameter || (r.aperture && r.aperture.Circular && r.aperture.Circular.radius) || 1 });
    const sc = r.scatter;
    if (sc) Object.assign(R, { sc: sc.model, scTis: sc.tis || 0, scSide: sc.side || '', scSigma: nz(sc.sigma_deg, 2), scSlope: nz(sc.slope, -2), scRoll: nz(sc.rolloff, 0.01), scDepol: sc.depolarization || 0, scRings: sc.rings || 4, scAz: sc.azimuths || 12 });
    const s = r.stress, tg = r.thermal_gradient;
    if (s) Object.assign(R, { st: s.kind === 'radial' ? 'radial' : 'uniform', stB: s.nm_per_cm || 0, stAng: s.angle_deg || 0, stR: nz(s.radius, 10), stP: nz(s.power, 2) });
    else if (tg) Object.assign(R, { st: 'thermal', stDT: tg.delta_k || 0, stR: tg.radius || r.semi_diameter || 10, stE: nz(tg.youngs_gpa, 82), stK: nz(tg.stress_optic, 2.77), stCte: nz(tg.cte, null) });
    const g = r.grating;
    if (g) {
      const rm = g.ridge_medium && g.ridge_medium.Biaxial, pg = g.profile === 'polarization';
      Object.assign(R, { gr: g.model === 'ideal' ? 'ideal' : 'rcwa', grPeriod: g.period_um, grDepth: g.depth_um || 0, grFill: nz(g.fill, 0.5), grAngle: g.angle_deg || 0, grOrder: g.order || 0, grRidge: g.ridge ? keyOf(g.ridge, 'Grating ridge') : R.grRidge, grGroove: g.groove ? keyOf(g.groove, 'Grating groove') : '',
        grN: nz(g.harmonics, 10), grTp: nz(g.t_pass, 1), grTb: nz(g.t_block, g.phase ? 1 : 0), grProfile: pg ? 'pg' : g.profile || 'lamellar', grBire: !!rm && !pg, grSlices: g.slices || 16, grSlant: g.slant_deg || 0 });
      if (rm) Object.assign(R, { grNo: keyOf(rm.n[0], 'Ridge n_o'), grNe: keyOf(rm.n[2], 'Ridge n_e'), grAxTh: rm.theta_deg || 0, grAxPh: rm.phi_deg || 0 });
      const ph = g.phase;
      if (ph && (ph.kind === 'radial' || ph.kind === 'hyperbolic')) Object.assign(R, { grPh: ph.kind, grPhC: (ph.coeffs || []).join(' '), grPhR: ph.norm_radius || 1, grPhF: nz(ph.focal_mm, 100), grPhW: +(nz(ph.design_um, 0.55) * 1000).toFixed(6), grPhEff: ph.efficiency || 'ideal' });
    }
    const dp = r.depolarizer;
    if (dp && Array.isArray(dp.mueller)) {
      Object.assign(R, { dep: 'custom', depM: dp.mueller.map((x) => x.join(' ')).join('\n'), depCombine: dp.combine || 'after', depFrame: dp.frame || 'sp' });
      if (dp.correlation) { R.depCorr = 'partial'; R.depL = dp.correlation.length_mm; const m = dp.correlation.mean_jones; R.depMu = m ? m[0][0][0] : 0; }
    }
    if (r.nonsequential) {
      R.ns = true;
      R.nsFront = Number.isInteger(r.front_medium_of) ? 'row:' + r.front_medium_of : r.front_material ? 'mat:' + keyOf(r.front_material, 'Front medium') : 'amb';
      R.nsBack = Number.isInteger(r.back_medium_of) ? 'row:' + r.back_medium_of : 'self';
    }
  }
  /** What the opened design would send back to the engine that differs from the file: a list of "row n: field" (empty: nothing lost). */
  function importLosses(st, p) {
    const keep = state, out = []; let q;
    try { state = normalize(clone(st)); q = prescription(); } catch (e) { return []; } finally { state = keep; }
    const empty = (v) => v === null || v === undefined || v === false || v === 0 || v === '' || v === 'None' || (Array.isArray(v) && v.every(empty)) || (typeof v === 'object' && !Object.keys(v).length);
    const same = (a, b) => {
      if (empty(a)) return true; // left at its default in the file
      if (typeof a === 'number') return typeof b === 'number' && Math.abs(a - b) <= 1e-7 * Math.max(1e-6, Math.abs(a));
      if (Array.isArray(a)) return Array.isArray(b) ? a.every((x, i) => same(x, b[i]) && (!empty(x) || empty(b[i]))) : false;
      if (typeof a === 'object') return !!b && typeof b === 'object' && Object.keys(a).every((k) => same(a[k], b[k]));
      return a === b;
    };
    p.rows.forEach((r, i) => {
      const w = q.rows[i] || {};
      for (const k of Object.keys(r)) {
        // names, coatings (reported on their own), apertures given in another form, media a mirror or crystal does not use
        if (k === 'name' || k === 'coating' || k === 'kind' || (k === 'material' && (r.crystal || r.mirror)) || (k === 'semi_diameter' && r.aperture)) continue;
        if (k === 'aperture' && r.aperture && r.aperture.Circular) continue;
        let a = r[k];
        if (k === 'crystal' && a && Array.isArray(a.axis)) { const l = Math.hypot(...a.axis) || 1; a = Object.assign({}, a, { axis: a.axis.map((x) => x / l) }); if (!same(a.axis, w.crystal && w.crystal.axis.map((x) => (Math.abs(x) < 1e-12 ? 0 : x)))) { out.push('row ' + (i + 1) + ': crystal axis'); continue; } delete a.axis; }
        if (same(a, w[k])) continue;
        const inner = a && typeof a === 'object' && !Array.isArray(a) ? Object.keys(a).filter((x) => !same(a[x], (w[k] || {})[x])) : [];
        out.push('row ' + (i + 1) + ': ' + k.replace(/_/g, ' ') + (inner.length ? ' (' + inner.join(', ').replace(/_/g, ' ') + ')' : ''));
      }
    });
    return out;
  }
  // Turns any file text the app understands into a design: a saved design, an engine request (.json),
  // or a JSON-lines request file (one request per line; the first line with a prescription is used).
  function designFromText(txt, name) {
    let objs, lines = 1;
    try { objs = [JSON.parse(txt)]; }
    catch (e) {
      const ls = txt.split(/\r?\n/).filter((l) => l.trim());
      lines = ls.length;
      try { objs = ls.map((l) => JSON.parse(l)); } catch (e2) { throw new Error('it is not JSON text (' + e.message + ')'); }
    }
    // a bare prescription (P) has rows but no materials table: wrap it as a request with default light
    objs = objs.map((j) => (j && Array.isArray(j.rows) && !j.materials && !j.prescription ? { prescription: j, bare: true } : j));
    const idx = objs.findIndex((j) => j && (j.format === 'polartrace-design' || (Array.isArray(j.rows) && j.materials) || j.prescription));
    if (idx < 0) throw new Error(objs.length > 1 ? 'none of its ' + objs.length + ' lines contains a prescription' : 'it has no rows or prescription');
    const j = objs[idx];
    if (j.format === 'polartrace-design') return { st: j.design, msg: 'Opened ' + name };
    if (Array.isArray(j.rows) && j.materials) return { st: j, msg: 'Opened ' + name };
    const p = j.prescription;
    if (!p || !Array.isArray(p.rows) || !p.rows.length) throw new Error('its prescription has no rows');
    p.rows.forEach((r, i) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error('row ' + (i + 1) + ' of its prescription is not an object');
      if (typeof r.thickness !== 'number' || !isFinite(r.thickness)) throw new Error('row ' + (i + 1) + ' has no numeric thickness');
      if (!r.material || typeof r.material !== 'object') throw new Error('row ' + (i + 1) + ' has no material object');
    });
    const wl = +j.wl || (j.wavelengths && j.wavelengths[0]) || 0.5876;
    const r0 = p.rows[0] || {}, a0 = r0.aperture || {};
    const src = j.source || { kind: 'collimated', radius: (a0.Circular && a0.Circular.radius) || r0.semi_diameter || 1, fields: [[0, 0]], aim: p.stop !== null && p.stop !== undefined ? 'stop' : 'first' };
    if (src.kind === 'point' && !(src.points && src.points.length)) src.points = [src.position || [0, 0, -100]];
    if (!src.fields || !src.fields.length) src.fields = [src.field || [0, 0]];
    if (!Number.isFinite(src.radius)) src.radius = r0.semi_diameter || 1;
    const res = { prescription: p, source: src, wl, wavelengths: (j.wavelengths && j.wavelengths.length ? j.wavelengths : [wl]), glass_names: [], ambient: p.ambient, polarization: j.polarization, requirements: j.requirements, mtf_nu: j.mtf_nu, keepExtras: true, warnings: [] };
    if (!j.source) res.warnings.push('The file has no source or wavelengths, so the beam is on axis with radius ' + src.radius + ' mm' + (j.wl || j.wavelengths ? '' : ' at 587.6 nm') + '. Set them in the Rays panel.');
    const st = stateFromImport(res);
    if (src.pattern) st.pattern = src.pattern;
    if (src.n) st.nrays = src.n;
    const lost = importLosses(st, p);
    if (lost.length) res.warnings.push('The app cannot hold these exactly, so they differ from the file: ' + lost.slice(0, 20).join('; ') + (lost.length > 20 ? '; and ' + (lost.length - 20) + ' more' : '') + '.');
    return { st, warnings: res.warnings, msg: 'Opened ' + (p.name || name) + (j.bare ? ' (a bare prescription)' : lines > 1 ? ' from line ' + (idx + 1) + ' of ' + lines + ' (a request file)' : ' from an engine request') };
  }
  function openText(txt, name, srcKind) {
    let d;
    try { d = designFromText(txt, name); adopt(d.st, d.msg, { src: srcKind, file: name }); }
    catch (e) { toast(name + ' could not be opened: ' + e.message); return; }
    if (d.warnings && d.warnings.length) showDialog('Opened ' + name, [h('p', null, 'Check these before you analyze the design:'), h('ul', null, d.warnings.map((w) => h('li', null, w)))]);
  }
  /** a .zmx, optionally with its coating file (.dat, Zemax's COATING.DAT format), chosen together */
  function importZemax() {
    const inp = h('input', { type: 'file', accept: '.zmx,.ZMX,.dat,.DAT,text/plain', multiple: true, style: 'display:none' });
    inp.addEventListener('change', async () => {
      const fs = [...(inp.files || [])]; inp.remove(); if (!fs.length) return;
      const zf = fs.find((f) => /\.zmx$/i.test(f.name)) || fs[0], cf = fs.find((f) => f !== zf && /\.dat$/i.test(f.name));
      try { importZmxBuf(await zf.arrayBuffer(), zf.name, cf ? decodeText(await cf.arrayBuffer()) : undefined); } catch (e) { toast('Could not read ' + zf.name); }
    });
    document.body.append(inp); inp.click();
  }
  /** A Zemax file's field and wavelength weights, for the Optimize tab (in the app's order: primary wavelength first). */
  function importWeights(res, st) {
    const fw = res.field_weights || [], w0 = res.wavelength_weights || [], uneq = (a) => a.some((x) => x !== a[0]);
    const nm = res.wavelengths.map((w) => +(w * 1000).toFixed(4)), ww = st.wls.map((w) => { const i = nm.indexOf(w); return i < 0 ? 1 : w0[i]; });
    if (uneq(fw) || uneq(ww)) st.optWeights = { fields: fw, wls: ww };
  }
  function importZmxBuf(buf, name, coatingFile) {
    {
      let res;
      const glasses = Object.keys(state.materials).filter((k) => state.materials[k].Zemax).map((k) => ({ name: k, material: state.materials[k] }));
      try { res = call(Object.assign({ cmd: 'import_zmx', text: decodeText(buf), glasses }, coatingFile !== undefined ? { coating_file: coatingFile } : {})); } catch (e) { toast('Could not import ' + name + ': ' + e.message); return; }
      try { const st = stateFromImport(res); importWeights(res, st); adopt(st, 'Imported ' + name, { src: 'zmx', file: name }); } catch (e) { toast('Could not import ' + name + ': ' + e.message); return; }
      showDialog('Imported ' + name, [h('p', null, res.prescription.rows.length + ' surfaces, ' + res.wavelengths.length + ' wavelength' + (res.wavelengths.length > 1 ? 's' : '') + ', ' + (res.source.fields || res.source.points).length + ' field' + ((res.source.fields || res.source.points).length > 1 ? 's' : '') + '.' + (res.source.aim === 'stop' ? ' Rays are aimed at the stop.' : '')),
        res.warnings.length ? h('ul', null, res.warnings.map((w) => h('li', null, w))) : h('p', null, 'No warnings.'),
        h('p', { class: 'hint' }, 'Check the layout and the first-order data against the original. Coatings are read from a coating file (.dat) chosen together with the .zmx' + (coatingFile !== undefined ? ' (one was read)' : '') + '; tolerance, merit-function, and multi-configuration data are not read.')]);
    }
  }
  const b64u = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
  // ── sharing (0.31): the design travels inside a link or a short code; deflate-compressed where the browser can ──
  const bytesB64u = (b) => { let t = ''; for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const b64uBytes = (s) => { const t = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; };
  async function packDesign() {
    const json = JSON.stringify(state, (k, v) => (k === 'versions' ? undefined : v));
    if (typeof CompressionStream === 'function') {
      try { const st = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw')); return 'z' + bytesB64u(new Uint8Array(await new Response(st).arrayBuffer())); } catch (e) { /* fall back */ }
    }
    return 'j' + b64u(json);
  }
  async function unpackDesign(code) {
    const c = code.trim();
    if (c[0] === 'j') return JSON.parse(unb64u(c.slice(1)));
    if (c[0] === 'z') {
      if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot read compressed links; ask for a plain one');
      const st = new Blob([b64uBytes(c.slice(1))]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return JSON.parse(await new Response(st).text());
    }
    return JSON.parse(unb64u(c)); // a bare #design= payload
  }
  // what a pasted string carries: a link with #s= / #design=, or a PT1: code
  function sharedPayload(text) {
    const t = String(text || '').trim();
    let m = /(?:^|\s)PT1:([A-Za-z0-9_-]+)/.exec(t); if (m) return m[1];
    m = /#s=([A-Za-z0-9_-]+)/.exec(t); if (m) return m[1];
    m = /#design=([A-Za-z0-9_-]+)/.exec(t); if (m) return 'j' + m[1];
    return null;
  }
  async function adoptShared(payload, what) {
    try { adopt(await unpackDesign(payload), what || 'Shared design opened', { src: 'link' }); return true; }
    catch (e) { console.warn('share code:', e); toast('That link or code does not contain a readable design. Check that it was copied whole.'); return false; }
  }
  async function shareLink() {
    const code = await packDesign(), base = location.href.split('#')[0], view = active === 'pol' ? '&view=' + pol.view : active === 'ana' ? '&view=' + ana.view : '&tab=' + active;
    const url = base + '#s=' + code + view, pt = 'PT1:' + code;
    const box = (v, id) => { const ta = h('textarea', { class: 'in', id, rows: 3, readonly: 'readonly', style: 'width:100%;font-family:var(--mono);font-size:12px' }); ta.value = v; ta.addEventListener('focus', () => ta.select()); return ta; };
    const copyBtn = (v, label) => h('button', { class: 'btn sm', type: 'button', onclick: () => { if (navigator.clipboard) navigator.clipboard.writeText(v).then(() => toast(label + ' copied'), () => toast('Select the text and copy it')); else toast('Select the text and copy it'); } }, 'Copy');
    const framed = window.top !== window;
    showDialog('Share this design', [
      h('p', null, 'Nothing is uploaded: the whole design travels inside the link or the code (' + Math.round(code.length / 100) / 10 + ' k characters' + (code[0] === 'z' ? ', compressed' : '') + '), and opens on the view you are looking at.'),
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-top:10px' }, h('b', null, 'Link'), copyBtn(url, 'Link')), box(url, 'share-url'),
      framed ? h('p', { class: 'hint', style: 'margin:4px 0 0' }, 'The workbench is running inside another page here, so this link points at the embedded copy. If it does not open for someone, send the code instead.') : null,
      h('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-top:12px' }, h('b', null, 'Code'), copyBtn(pt, 'Code')), box(pt, 'share-code'),
      h('p', { class: 'hint', style: 'margin-top:4px' }, 'Paste the code anywhere in any copy of the workbench (or use File → Open a shared design) to load it. ' + (url.length > 60000 ? 'This design is large; some chat apps cut long links, so the code or File → Save is safer.' : ''))].filter(Boolean), 'share-dlg');
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('Link copied'), () => {});
  }
  function openShared() {
    const ta = h('textarea', { class: 'in', id: 'share-in', rows: 4, placeholder: 'Paste a Polartrace link (…#s=…) or code (PT1:…)', style: 'width:100%;font-family:var(--mono);font-size:12px' });
    const go = async () => { const p = sharedPayload(ta.value); if (!p) { toast('No Polartrace link or code found in that text'); return; } if (await adoptShared(p)) { const d = document.getElementById('share-open-dlg'); if (d) d.remove(); } };
    showDialog('Open a shared design', [ta, h('div', { style: 'display:flex;justify-content:flex-end;margin-top:10px' }, h('button', { class: 'btn', type: 'button', id: 'share-go', onclick: go }, 'Open'))], 'share-open-dlg');
    setTimeout(() => ta.focus(), 30);
  }
  // pasting a link or code anywhere outside a text field offers to open it
  document.addEventListener('paste', (e) => {
    const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const txt = e.clipboardData ? e.clipboardData.getData('text') : ''; const p = sharedPayload(txt); if (!p) return;
    e.preventDefault();
    showDialog('Open the pasted design?', [h('p', null, 'The clipboard holds a shared Polartrace design. Open it in place of the current one? (Undo brings the current one back.)'),
      h('div', { style: 'display:flex;justify-content:flex-end;gap:8px;margin-top:10px' }, h('button', { class: 'btn', type: 'button', id: 'paste-open', onclick: async () => { const d = document.getElementById('paste-dlg'); if (d) d.remove(); await adoptShared(p, 'Pasted design opened'); } }, 'Open it'))], 'paste-dlg');
  });
  // deep links for the website's playground: #example=<name>&tab=<id>&view=<pol or analysis view>
  function loadFromParams() {
    const hs = location.hash || '';
    if (!/^#(example|tab|view)=/.test(hs)) return false;
    const q = new URLSearchParams(hs.slice(1)), tab = q.get('tab'), view = q.get('view');
    // links made before four examples were renamed still open them
    const OLD = { 'Fibre coupling: asphere into SMF-28 at 1550 nm': 'Fiber coupling: asphere into SMF-28 at 1550 nm', 'Stock lens: replace a custom achromat by a catalogue lens': 'Stock lens: replace a custom achromat by a catalog lens',
      'Cylindrical lens, three colours': 'Cylindrical lens, three colors', 'Cassegrain telescope (aluminium mirrors)': 'Cassegrain telescope (aluminum mirrors)' };
    const ex = OLD[q.get('example')] || q.get('example');
    if (ex && EXAMPLES[ex]) { loadExampleUI(ex); const sh = EXAMPLES[ex].show || {}; if (!tab && !view) showTab(sh.tab || (sh.pol ? 'pol' : sh.ana ? 'ana' : 'lens')); }
    else if (ex) toast('No example called “' + ex + '”');
    if (view && VIEWS.some(([v]) => v === view)) { pol.view = view; showTab('pol'); if (refreshers.pol) refreshers.pol(); }
    else if (view && ANA_VIEWS.some(([v]) => v === view)) { ana.view = view; showTab('ana'); computeAna(false); }
    else if (view === 'glassmap') { gm.mode = 'map'; showTab('mat'); }
    if (tab && TABS.some(([t]) => t === tab)) showTab(tab);
    if (!ex && !tab && !view) return false;
    if (!(ex && EXAMPLES[ex]) && !tab && !view) showTab('lens');
    try { history.replaceState(null, '', '#' + active); } catch (e) { /* sandboxed */ }
    return true;
  }
  function loadFromHash() {
    const hs = location.hash || '';
    const ms = /^#s=([A-Za-z0-9_-]+)(.*)$/.exec(hs);
    if (ms) {
      const rest = new URLSearchParams(ms[2].replace(/^&/, ''));
      adoptShared(ms[1], 'Design loaded from the link').then((ok) => {
        if (!ok) return;
        const view = rest.get('view'), tab = rest.get('tab');
        if (view && VIEWS.some(([v]) => v === view)) { pol.view = view; showTab('pol'); if (refreshers.pol) refreshers.pol(); }
        else if (view && ANA_VIEWS.some(([v]) => v === view)) { ana.view = view; showTab('ana'); computeAna(false); }
        else if (tab && TABS.some(([t]) => t === tab)) showTab(tab);
        try { history.replaceState(null, '', '#' + active); } catch (e) { /* sandboxed */ }
      });
      return true;
    }
    const m = /^#design=(.+)$/.exec(hs);
    if (!m) return false;
    try { adopt(JSON.parse(unb64u(m[1])), 'Design loaded from the link'); try { history.replaceState(null, '', '#' + active); } catch (e) { /* sandboxed */ } return true; }
    catch (e) { console.warn('share link:', e); toast('The link does not contain a readable design. Check that it was copied whole.'); return false; }
  }
  function showDialog(title, body, id) {
    // with an id, a dialog that is already open is redrawn in place (keeping its scroll position)
    const old = id ? document.getElementById(id) : null;
    if (old) { const c = old.querySelector('.content'), y = c.scrollTop; c.replaceChildren(...body); c.scrollTop = y; return; }
    const close = () => ov.remove();
    const ov = h('div', { class: 'modal', id: id || null, role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: (e) => { if (e.target === ov) close(); } },
      h('div', { class: 'card' }, h('div', { class: 'head' }, h('b', null, title), h('button', { class: 'btn sm', type: 'button', onclick: close, 'aria-label': 'Close' }, 'Close')), h('div', { class: 'content' }, ...body)));
    document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
    // keep keyboard focus inside the dialog while it is open, and give it back where it came from
    const back = document.activeElement;
    const focusables = () => [...ov.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
    ov.addEventListener('keydown', (e) => { if (e.key !== 'Tab') return; const f = focusables(); if (!f.length) return; const a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } });
    new MutationObserver((m, obs) => { if (!ov.isConnected) { obs.disconnect(); if (back && back.isConnected && back.focus) back.focus(); } }).observe(document.body, { childList: true });
    document.body.append(ov);
    setTimeout(() => { if (ov.contains(document.activeElement)) return; const f = focusables(); const first = f.find((x) => !/^(Close)$/.test(x.textContent.trim())) || f[0]; if (first) first.focus(); }, 0);
  }
  const DOC_TUTORIALS = 'https://github.com/lolamartini/polartrace/blob/main/docs/tutorials/README.md', DOC_REFERENCE = 'https://github.com/lolamartini/polartrace/blob/main/docs/technical-reference.md';
  function showHelp() {
    const li = (b, t) => h('li', null, h('b', null, b), ' ', t);
    showDialog('Getting started with Polartrace', [
      h('p', null, 'A polarization ray tracer for lenses, coatings, crystals, and depolarizing surfaces, with the classical lens-design analyses. Everything runs in this page; nothing is uploaded.'),
      h('p', { class: 'doclinks' }, h('a', { href: DOC_TUTORIALS, target: '_blank', rel: 'noopener', class: 'btn pri' }, 'Workflow tutorials'), ' ', h('a', { href: DOC_REFERENCE, target: '_blank', rel: 'noopener', class: 'btn' }, 'Technical reference'), h('span', { class: 'hint' }, ' Ten step-by-step tutorials; every formula and assumption.')),
      h('h3', null, 'Keyboard'),
      h('div', { class: 'welcome' }, h('div', { class: 'keys' },
        ...[['palette', 'command palette: any tab, view, example, file action, or setting'], ['keys', 'see and change every shortcut'], ['undo', 'undo'], ['redo', 'redo'], ['file.save', 'save the design as a file'], ['tab.lens', 'go to a tab: G, then the tab’s letter (G E Elements, G S Spots, G P Polarization…)'], ['nexttab', 'next tab ([ for the previous one)'], ['view.fit', 'fit the layout or the 3D view'], ['panel.max', 'expand the panel under the pointer'], ['panel.pin', 'pin the panel under the pointer to the Board']]
          .filter(([id]) => hkKeyOf(id)).flatMap(([id, t]) => [h('kbd', null, hkKeyOf(id)), h('span', null, t)]),
        h('kbd', null, '↑ ↓'), h('span', null, 'in a number field, nudge the last digit typed; Shift ×10, Alt ÷10'),
        h('kbd', null, 'Esc'), h('span', null, 'close a menu, the palette, or a dialog'))),
      h('p', null, h('button', { class: 'btn', type: 'button', id: 'help-keys', onclick: () => showKeys() }, 'All shortcuts and how to change them')),
      h('p', { class: 'hint' }, 'Drag the bar between a picture and its editor to resize them (double-click resets). The theme button in the header switches between system, light, and dark.'),
      h('h3', null, 'First steps'),
      h('ol', null, h('li', null, 'Pick a system from Examples (top right), or use File → New, Open, or Import Zemax (.zmx). The design’s name shows at the top left; tap it to rename. Loading an example keeps you on the tab you are on and tells you where it looks best.'),
        h('li', null, 'On the Lens tab tap a surface on the right to edit it. Under Rays set the source (collimated beam or point), fields, wavelengths, and input polarization.'),
        h('li', null, 'Tap any ray in the layout to see everything tracked for it (Ray inspector). Configs (beside Surfaces) holds several versions of one design: zoom positions, swapped parts.'),
        h('li', null, 'Undo and redo any edit with ↶ ↷ in the header, or Ctrl+Z and Ctrl+Shift+Z.'),
        h('li', null, 'Use the tabs for analyses; every panel can export its picture (PNG) or table (CSV) from the buttons in its header.')),
      h('h3', null, 'What each tab does'),
      h('ul', null, li('Spots', 'spot diagrams per field with the Airy disk, on the image or any other surface.'), li('Rays', 'every ray at every surface (or one surface) as a sortable table, exported as CSV. Choose here which ray data is tracked: switching off polarization or Jones matrices saves time and memory, and the choice is saved with the design.'), li('Lens', 'the layout and the surface editor; Sequential or Non-sequential at the top of the layout. Non-sequential mode launches sources (collimated, point, Lambertian, sphere, Gaussian) by Monte Carlo through every surface in any order, splitting at interfaces and gratings, with irradiance and stray-light maps on detector surfaces. Each surface can be set to refract, reflect, both, absorb, or pass.'), li('Analysis', 'ray and OPD fans, field curvature and distortion, Seidel sums, polychromatic and through-focus MTF, encircled energy, Gaussian beams, fiber coupling, physical optics propagation (diffraction of the sampled field through the system) and element drawings.'),
        li('Optimize', 'damped least squares on curvatures, thicknesses, conics, aspheres, and coating layers, toward a small spot and focal-length, track, and polarization targets (retardance, diattenuation, cross-polarized leak, transmission), plus any operands you add in the merit function editor (distortion, field curvature, Seidel terms, MTF, or any number from any analysis).'), li('Tolerance', 'sensitivity table and Monte Carlo of manufacturing errors with a refocus compensator.'),
        li('Coatings', 'thin-film stacks, isotropic and anisotropic; the shift with temperature and humidity; the standing-wave E-field inside the stack and a laser-damage estimate.'), li('File → Design report', 'a printable report of the design: layout, prescription, spots, MTF, aberrations, polarization, tolerancing, and element drawings.'), li('Gratings', 'rigorous (RCWA) efficiencies of lamellar gratings and wire grids against angle, wavelength, height, period, or fill; a surface can carry a grating and trace one order.'), li('Polarization', 'pupil maps (at any surface), maps across the field, Jones and Mueller pupils, polarization PSF and MTF, Zernike fits, Lu–Chipman decomposition, Poincaré sphere, ray doubling in crystals, depolarization, and the retarder solver: waveplate and LCVR settings between any two states, Euler (Q-H-Q, LCVR 0°/45°/0°) decompositions, achromatic stacks, and compensators.'),
        li('Ghosts', 'ghost paths and full polarization ray splitting.'), li('Materials', 'dispersion data.'), li('Verify', 'replays stored results of the reference Rust engine on this device.')),
      h('h3', null, 'Saving your work'),
      h('p', null, 'Designs are kept in this browser automatically. File → Save writes a .ptdesign.json file you can send; File → Open reads it back; File → Share link puts the whole design inside a link.'),
      h('h3', null, 'Units'),
      h('p', null, 'Lengths in mm, wavelengths in nm on screen, angles in degrees. Optical path differences are in waves of the wavelength shown.'),
      h('h3', null, 'About this demo'),
      h('p', null, 'The engine is checked against published results (Born & Wolf, Macleod, Mansuripur, Welford, Goodman, and others) in the physics validation report, and this JavaScript engine is checked number by number against the Rust engine. It is demonstration software: verify results that matter before relying on them.')]);
  }
  /** The design as an engine request (prescription, wavelengths, source, polarization) for `pt api` and the Python package. */
  // ── design report (0.25) ──
  const REPORT_SECTIONS = [['summary', 'Summary (first order, spot, NA)'], ['requirements', 'Requirements and margins'], ['layout', 'Layout'], ['prescription', 'Prescription'], ['spots', 'Spot diagrams'], ['mtf', 'MTF'], ['aberrations', 'Seidel aberrations'], ['field', 'Field curvature and distortion'], ['polarization', 'Polarization across the pupil'], ['tolerance', 'Tolerancing (slowest)'], ['drawing', 'Element drawings'], ['comments', 'Comments']];
  function reportReq() {
    const R = state.report = state.report || { title: '', author: '', notes: '', sections: REPORT_SECTIONS.map((x) => x[0]) };
    const req = traceReq('report', { n: 9 });
    const d = new Date();
    Object.assign(req, { title: R.title || state.name || 'Optical design', author: R.author, notes: R.notes, date: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), sections: REPORT_SECTIONS.map((x) => x[0]).filter((k) => R.sections.includes(k)),
      material_names: state.rows.map((r) => (r.mirror ? null : r.material)), requirements: metricsReq().requirements, comments: cmList().map((c) => ({ target: c.target, text: c.text, author: c.author, time: c.time ? c.time.slice(0, 10) : '', resolved: !!c.resolved })) });
    if (R.sections.includes('drawing')) req.drawing = { edge_margin: ana.cad.margin || 0 };
    if (R.sections.includes('tolerance')) req.tolerance = Object.assign(tolWire(), { n: tol.n, compensator: tol.comp === 'focus' || tol.comp === 'focusopt' ? 'focus' : 'none' });
    return req;
  }
  function reportDialog() {
    const R = state.report = state.report || { title: '', author: '', notes: '', sections: REPORT_SECTIONS.map((x) => x[0]) };
    const msg = h('p', { class: 'hint', id: 'rep-msg' }, 'Builds a printable HTML report from the current design, ray source, and wavelengths. Open it to print or save as PDF, or download the file.');
    const boxes = REPORT_SECTIONS.map(([k, label]) => { const c = h('input', { type: 'checkbox', id: 'rep-' + k }); c.checked = R.sections.includes(k); c.addEventListener('change', () => { R.sections = R.sections.filter((x) => x !== k); if (c.checked) R.sections.push(k); save(); }); return h('label', { class: 'ck' }, c, label); });
    let last = null;
    const make = async (how) => {
      if (!R.sections.length) { msg.textContent = 'Tick at least one section.'; return; }
      msg.textContent = 'Building the report…';
      const t0 = performance.now();
      const res = await callAsync(reportReq());
      if (res.error) { msg.textContent = res.error; return; }
      last = res.html;
      const errs = Object.keys(res.errors || {});
      msg.textContent = 'Report ready in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s' + (errs.length ? '; not available: ' + errs.join(', ') : '') + '.';
      if (how === 'open') { const url = URL.createObjectURL(new Blob([last], { type: 'text/html' })); const w = window.open(url, '_blank'); if (!w) { msg.textContent += ' The browser blocked the new tab; use Download instead.'; } setTimeout(() => URL.revokeObjectURL(url), 60000); }
      else download(fileStem() + '_report.html', 'text/html', last);
    };
    showDialog('Design report', [
      h('div', { class: 'form' },
        field('Title', R.title || state.name || '', (v) => { R.title = String(v === null ? '' : v); save(); }, { text: true, id: 'rep-title' }),
        field('Author', R.author, (v) => { R.author = String(v === null ? '' : v); save(); }, { text: true, id: 'rep-author' })),
      h('label', { class: 'f', style: 'margin-top:6px' }, 'Notes', (() => { const t = h('textarea', { id: 'rep-notes', rows: 2, style: 'width:100%;box-sizing:border-box;font:inherit;padding:6px;border:1px solid var(--line);border-radius:6px;background:transparent;color:inherit' }, R.notes || ''); t.addEventListener('change', () => { R.notes = t.value; save(); }); return t; })()),
      h('div', { class: 'subh', style: 'margin-top:8px' }, 'Sections'),
      h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:2px 12px' }, ...boxes),
      h('div', { class: 'acts', style: 'margin-top:10px' }, h('button', { class: 'btn pri', type: 'button', id: 'rep-open', onclick: () => make('open') }, 'Open report'), h('button', { class: 'btn', type: 'button', id: 'rep-dl', onclick: () => make('download') }, 'Download .html')),
      msg, h('p', { class: 'hint' }, 'From Python: polartrace.report(engine, request, "report.html"), or send {"cmd": "report", …} to pt api.')]);
  }
  function exportRequest() {
    let req;
    try { req = traceReq('trace'); } catch (e) { toast('Could not export: ' + e.message); return; }
    delete req.cmd;
    const out = Object.assign({ format: 'polartrace-request', version: APP_VERSION, design: state.name || '' }, req);
    download(fileStem() + '.request.json', 'application/json', JSON.stringify(out, null, 1));
    toast('Saved ' + fileStem() + '.request.json: load it with polartrace.load_request() in Python, or add a "cmd" and send it to pt api.');
  }
  function cadReq(cmd, extra) {
    const p = prescription();
    // the Elements tab's chamfers for parts the engine builds (round lenses take theirs in the app's own profile)
    const chamfers = [];
    try { for (const e of elList()) { if (elRevolvable(e)) continue; const m = elMech(e), c = Math.max(m.chamF || 0, m.chamB || 0); if (c > 0) chamfers.push({ row: e.front, size: c }); } } catch (err) { /* no elements */ }
    return Object.assign({ cmd, prescription: p, wl: state.wl / 1000, material_names: state.rows.map((r) => (r.mirror ? null : r.material)), edge_margin: ana.cad.margin || 0 }, ana.cad.mirrorT > 0 ? { mirror_thickness: ana.cad.mirrorT } : {}, chamfers.length ? { chamfers } : {}, extra || {});
  }
  // ── CAD export: one engine exporter for every mesh format (STL, 3MF, OBJ); STEP from the element models ──
  const cadUi = { fmt: 'stl_binary', parts: 'bodies', quality: 'normal', units: '', frame: 'global', housing: false, rays: false, stop: false, detector: false };
  try { Object.assign(cadUi, JSON.parse(localStorage.getItem('polartrace.cad') || '{}')); } catch (e) { /* storage unavailable */ }
  const CAD_FORMATS = [['stl_binary', 'STL (binary)'], ['stl', 'STL (text)'], ['3mf', '3MF'], ['obj', 'OBJ'], ['step', 'STEP (exact)']];
  const b64bytes = (t) => { const bin = atob(t), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
  /** whether an element is a round lens on one axis, which the Elements tab's edge model (chamfers, bores) describes */
  function elCoaxial(e) {
    const rf = state.rows[e.front], f = frameOf(e.front); if (!f || rf.ap === 'rect') return false;
    if (e.mirror) return true;
    const b = frameOf(e.back); if (!b || state.rows[e.back].ap === 'rect') return false;
    const dz = f.Z[0] * b.Z[0] + f.Z[1] * b.Z[1] + f.Z[2] * b.Z[2], d = [b.O[0] - f.O[0], b.O[1] - f.O[1], b.O[2] - f.O[2]], u = d[0] * f.Z[0] + d[1] * f.Z[1] + d[2] * f.Z[2];
    return Math.abs(dz - 1) < 1e-9 && Math.hypot(d[0] - u * f.Z[0], d[1] - u * f.Z[1], d[2] - u * f.Z[2]) < 1e-6;
  }
  /** the engine request for a mesh export of the chosen elements (default all) plus the options asked for */
  function cadMeshReq(o, which) {
    const L = elList(), sel = which || L, bodies = [], rowsKept = [];
    for (const e of sel) {
      const P = elCoaxial(e) ? elProfile(e) : null;
      if (P && !(P.err && P.err.length)) {
        const fr = frameOf(e.front); const sg = P.sgn || 1;
        bodies.push({ name: e.name, profile: P.pts.map((q) => [q[0], q[1]]), origin: fr.O, axis_z: [fr.Z[0] * sg, fr.Z[1] * sg, fr.Z[2] * sg], axis_x: fr.X });
      } else rowsKept.push(e.front); // prisms, tilted parts: built by the engine from the surfaces
    }
    if (o.housing) { const HS = housing(); if (HS.err) toast('Housing: ' + HS.err); else for (const p of HS.parts) bodies.push({ name: p.name, profile: p.pts.map((q) => [q[0], q[1]]), origin: HS.frame.O, axis_z: HS.frame.Z, axis_x: HS.frame.X }); }
    let rays;
    if (o.rays) { try { rays = (call(traceReq('trace', { track: { polarization: false } })).rays || []).filter((r) => r.status === 'ok' && Array.isArray(r.points)).map((r) => r.points); } catch (e) { toast('Rays: ' + e.message); } }
    const q = { draft: [32, 6], normal: [96, 24], fine: [256, 64] }[o.quality] || [96, 24];
    return cadReq('cad_export', { format: o.fmt, rows: rowsKept, bodies, rays, stop_plate: !!o.stop, detector: !!o.detector, segments: q[0], rings: q[1],
      units: o.units === 'in' ? 'in' : 'mm', frame: o.frame === 'local' ? 'local' : 'global', parts: o.parts === 'separate' ? 'separate' : 'bodies', ray_diameter: 0.2 });
  }
  function exportCad(arg, which, stem) {
    const o = Object.assign({}, cadUi, typeof arg === 'string' ? { fmt: arg === 'stl' ? 'stl_binary' : arg } : arg || {});
    if (!o.units) o.units = UNITS.len === 'in' ? 'in' : 'mm';
    if (o.fmt === 'step') { elExportStep(!!o.housing); return; }
    let r; try { r = call(cadMeshReq(o, which)); } catch (e) { toast(e.message); return; }
    if (r.error) { toast(r.error); return; }
    const ext = r.file_name.split('.').pop(), name = (stem || fileStem()) + '.' + ext;
    download(name, r.mime, r.data ? b64bytes(r.data) : r.text);
    const nb = r.bodies.length;
    toast(nb + ' part' + (nb === 1 ? '' : 's') + ' written to ' + name + ' (' + (r.units === 'in' ? 'inches' : 'mm') + ', ' + (o.frame === 'local' ? 'each part in its own frame' : 'global coordinates') + ')' + (r.warnings.length ? '. ' + r.warnings.join('; ') : ''));
  }
  /** the drawing view's own element model (edge margin, mirror substrate), as drawn */
  function drawingCad(fmt) {
    let r; try { r = call(cadReq('cad_export', { format: fmt, segments: 96, rings: 24, units: (cadUi.units || UNITS.len) === 'in' ? 'in' : 'mm' })); } catch (e) { toast(e.message); return; }
    if (r.error) { toast(r.error); return; }
    const name = fileStem() + '.' + r.file_name.split('.').pop();
    download(name, r.mime, r.data ? b64bytes(r.data) : r.text);
    toast(r.elements.length + ' element' + (r.elements.length === 1 ? '' : 's') + ' written to ' + name + (r.warnings.length ? '. ' + r.warnings.join('; ') : ''));
  }
  function cadDialog() {
    if (!cadUi.units) cadUi.units = UNITS.len === 'in' ? 'in' : 'mm';
    const keep = () => { try { localStorage.setItem('polartrace.cad', JSON.stringify(cadUi)); } catch (e) { /* storage unavailable */ } };
    const re = () => { keep(); cadDialog(); };
    const mesh = cadUi.fmt !== 'step';
    const ck = (label, key, id, dis) => h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id }); c.checked = !!cadUi[key]; c.disabled = !!dis; c.addEventListener('change', () => { cadUi[key] = c.checked; keep(); }); return c; })(), ' ' + label);
    const L = elList(), np = L.length, prisms = L.filter((e) => !elCoaxial(e)).length;
    showDialog('Export CAD', [
      h('div', { class: 'form' },
        select('Format', cadUi.fmt, CAD_FORMATS, (v) => { cadUi.fmt = v; re(); }, 'cad-fmt'),
        mesh ? select('Parts', cadUi.fmt === '3mf' ? 'bodies' : cadUi.parts, cadUi.fmt === '3mf' ? [['bodies', 'One file']] : [['bodies', 'One file'], ['separate', 'A file per part (zip)']], (v) => { cadUi.parts = v; keep(); }, 'cad-parts') : null,
        mesh ? select('Mesh quality', cadUi.quality, [['draft', 'Draft (fast, small)'], ['normal', 'Normal'], ['fine', 'Fine (smooth, large)']], (v) => { cadUi.quality = v; keep(); }, 'cad-q') : null,
        mesh ? select('Units', cadUi.units, [['mm', 'Millimeters'], ['in', 'Inches']], (v) => { cadUi.units = v; keep(); }, 'cad-units') : null,
        mesh ? select('Coordinates', cadUi.frame, [['global', 'Global (assembled)'], ['local', 'Per part (local)']], (v) => { cadUi.frame = v; keep(); }, 'cad-frame') : null),
      h('div', { class: 'acts', style: 'flex-wrap:wrap;gap:6px 18px' },
        ck('Housing (barrel, spacers, retainers)', 'housing', 'cad-hs'),
        ck('Ray bundle (0.2 mm tubes)', 'rays', 'cad-rays', !mesh), ck('Aperture-stop plate', 'stop', 'cad-stop', !mesh), ck('Detector plate', 'detector', 'cad-det', !mesh)),
      h('p', { class: 'hint' }, np + ' optical part' + (np === 1 ? '' : 's') + '. ' + (mesh ? 'Round lenses and mirrors carry the edges set in the Elements tab (chamfers, bores, flats); prisms, cubes, and tilted parts are built from their surfaces, with a square outline where the aperture is rectangular. Every part is a closed solid named after its surfaces, so CAD programs and slicers see separate bodies. Binary STL is the smallest; 3MF also carries the part names and units; Per part (local) puts each part\u2019s first vertex at the origin.' : 'STEP writes exact solids: spheres, planes, and cylinders exactly, aspheres as B-spline profiles, and prisms, cubes, tilted, and freeform faces as plane or B-spline faces' + (prisms ? ' (' + prisms + ' part' + (prisms === 1 ? '' : 's') + ' here)' : '') + '. Rays and plates are mesh only.')),
      h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'button', id: 'cad-go', onclick: () => { keep(); const d = document.getElementById('cad-dlg'); if (d) d.remove(); exportCad(cadUi); } }, 'Export')),
      h('p', { class: 'hint' }, 'Opened an export in your CAD program or in Zemax? ', h('a', { href: EXPORT_REPORT, target: '_blank', rel: 'noopener' }, 'Tell us how it went'), ': these files are checked here and with Open CASCADE, not yet in commercial software.')], 'cad-dlg');
  }
  // ── Zemax export and the release package ──
  const EXPORT_REPORT = 'https://github.com/lolamartini/polartrace/issues/new?template=export-report.yml';
  function zmxReq() {
    const r = traceReq('export_zmx'); r.material_names = state.rows.map((x) => (x.mirror ? null : x.material)); return r;
  }
  function exportZemax() {
    let r; try { r = call(zmxReq()); } catch (e) { toast('Could not export: ' + e.message); return; }
    if (r.error) { toast(r.error); return; }
    let name = fileStem() + '.zmx';
    if (r.coating_file) { name = fileStem() + '_zemax.zip'; download(name, 'application/zip', zipFiles([[r.file_name, r.text], [r.coating_file_name, r.coating_file]])); }
    else download(name, 'text/plain', r.text);
    toast(r.surfaces + ' surfaces written to ' + name + (r.warnings.length ? '. ' + r.warnings.length + ' note' + (r.warnings.length === 1 ? '' : 's') + ': ' + r.warnings.join('; ') : '') + '. If you open it in OpticStudio, a short report of how it went helps: ' + MOD + ' K, then “Report how an export opened”.', 12000);
  }
  const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  /** a zip archive with stored (uncompressed) entries: [[name, string | Uint8Array], …] */
  function zipFiles(files) {
    const enc = new TextEncoder(), chunks = [], central = []; let off = 0;
    const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
    for (const [name, data] of files) {
      const nb = enc.encode(name), b = typeof data === 'string' ? enc.encode(data) : data;
      let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xff] ^ (c >>> 8); c = (c ^ 0xffffffff) >>> 0;
      const hd = (sig, extra) => { const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let i = 0; const u32 = (x) => { v.setUint32(i, x, true); i += 4; }, u16 = (x) => { v.setUint16(i, x, true); i += 2; };
        u32(sig); if (extra) u16(20); u16(20); u16(0x0800); u16(0); u16(dt); u16(dd); u32(c); u32(b.length); u32(b.length); u16(nb.length); u16(0);
        if (extra) { u16(0); u16(0); u16(0); u32(0); u32(off); } return new Uint8Array(v.buffer); };
      const lh = hd(0x04034b50, false); central.push(hd(0x02014b50, true), nb);
      chunks.push(lh, nb, b); off += lh.length + nb.length + b.length;
    }
    const cs = central.reduce((a, x) => a + x.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
    return new Blob([...chunks, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
  }
  function prescriptionCsv() {
    const p = prescription(), q = (x) => '"' + String(x === null || x === undefined ? '' : x).replace(/"/g, '""') + '"';
    const out = ['#,Name,Radius (mm),Thickness (mm),Material,Semi-diameter (mm),Conic,Mirror,Stop,Coating'];
    p.rows.forEach((r, i) => out.push([i + 1, q(r.name), r.radius === null || r.radius === undefined ? 'Infinity' : r.radius, r.thickness, q(r.mirror ? 'MIRROR' : state.rows[i] ? state.rows[i].material : ''), r.semi_diameter === null || r.semi_diameter === undefined ? '' : r.semi_diameter, r.conic || 0, r.mirror ? 'yes' : '', p.stop === i ? 'yes' : '', q(r.coating && r.coating.name)].join(',')));
    return '﻿' + out.join('\n');
  }
  const relUi = { design: true, zmx: true, step: true, mesh: true, drawings: true, report: true, tol: false, csv: true };
  try { Object.assign(relUi, JSON.parse(localStorage.getItem('polartrace.release') || '{}')); } catch (e) { /* storage unavailable */ }
  async function buildRelease(msg) {
    const st = fileStem(), files = [], notes = [], keep = (k, f) => { try { f(); } catch (e) { notes.push(k + ': ' + e.message); } };
    const say = (t) => { if (msg) msg.textContent = t; };
    if (relUi.design) keep('design', () => { let request = null; try { request = traceReq('trace'); delete request.cmd; } catch (e) { request = null; }
      files.push([st + '.ptdesign.json', JSON.stringify({ format: 'polartrace-design', version: APP_VERSION, saved: new Date().toISOString(), design: state, request }, null, 1)]);
      if (request) files.push([st + '.request.json', JSON.stringify(Object.assign({ format: 'polartrace-request', version: APP_VERSION, design: state.name || '' }, request), null, 1)]); });
    if (relUi.csv) keep('prescription', () => files.push([st + '_prescription.csv', prescriptionCsv()]));
    if (relUi.zmx) keep('Zemax', () => { const r = call(zmxReq()); if (r.error) throw new Error(r.error); files.push(['cad/' + r.file_name, r.text]); if (r.coating_file) files.push(['cad/' + r.coating_file_name, r.coating_file]); if (r.warnings.length) notes.push('Zemax file: ' + r.warnings.join('; ')); });
    if (relUi.step) keep('STEP', () => { const hs = hsCfg().on, b = stepBodies(hs); if (!b.length) throw new Error(stepSkipped.concat(stepErr ? [stepErr] : []).join('; ') || 'no elements'); stepSkipped.concat(stepErr ? [stepErr] : []).forEach((m) => notes.push('STEP, not written: ' + m)); files.push(['cad/' + st + (hs ? '_assembly' : '_elements') + '.step', stepFile(b, state.name || 'Optical design')]); });
    if (relUi.mesh) keep('3MF', () => { const r = call(cadMeshReq(Object.assign({}, cadUi, { fmt: '3mf', parts: 'bodies', housing: hsCfg().on, units: 'mm', frame: 'global' }))); if (r.error) throw new Error(r.error); files.push(['cad/' + st + '.3mf', b64bytes(r.data)]); if (r.warnings.length) notes.push('3MF: ' + r.warnings.join('; ')); });
    if (relUi.drawings) {
      say('Drawing the elements…');
      const c = ana.cad, tol = { thickness_mm: c.tct, diameter_mm: c.tdia, radius_frac: c.trad / 100, centring_arcmin: c.cen, form_power: c.pow, form_irregularity: c.irr, stress_nm_per_cm: c.stress, imperfections: c.imp };
      for (let k = 0; k < 200; k++) {
        let r; try { r = await callAsync(cadReq('drawing', { element: k, tolerances: tol })); } catch (e) { notes.push('drawing ' + (k + 1) + ': ' + e.message); break; }
        if (r.error) { if (k === 0) notes.push('drawings: ' + r.error); break; }
        files.push(['drawings/' + st + '_element' + String(k + 1).padStart(2, '0') + '.svg', r.svg]);
      }
      if (hsCfg().on) keep('assembly drawing', () => { const HS = housing(); if (HS.err) throw new Error(HS.err); files.push(['drawings/' + st + '_assembly_section.svg', hsDrawingSvg(HS, true, 900, 520).replace('style="width:100%;height:100%;display:block"', 'width="900" height="520"')]); });
    }
    if (relUi.report) {
      say('Building the report…');
      const R = state.report = state.report || { title: '', author: '', notes: '', sections: REPORT_SECTIONS.map((x) => x[0]) };
      const was = R.sections; R.sections = REPORT_SECTIONS.map((x) => x[0]).filter((k) => k !== 'tolerance' || relUi.tol);
      let req; try { req = reportReq(); } finally { R.sections = was; }
      const r = await callAsync(req);
      if (r.error) notes.push('report: ' + r.error); else { files.push([st + '_report.html', r.html]); const errs = Object.keys(r.errors || {}); if (errs.length) notes.push('report sections not available: ' + errs.join(', ')); }
    }
    const list = files.map(([n, d]) => '  ' + n + '  (' + fmtInt(typeof d === 'string' ? new TextEncoder().encode(d).length : d.length) + ' bytes)');
    files.unshift(['README.txt', [(state.name || 'Optical design') + ': release package', 'Made with Polartrace ' + APP_VERSION + ' on ' + new Date().toISOString().slice(0, 10) + '.', '',
      'Files:', ...list, '', 'Units: mm and degrees; wavelengths in µm. CAD parts are in global coordinates, assembled in place.',
      'The .ptdesign.json opens in the Polartrace app; the .request.json loads in Python with polartrace.load_request().', 'The .zmx is a sequential Zemax lens file; its coatings are defined in the _coatings.dat beside it, which the .zmx names as its coating file (copy both to Zemax\u2019s folders, or add its lines to COATING.DAT).', ...(notes.length ? ['', 'Notes:', ...notes.map((n) => '  ' + n)] : [])].join('\r\n')]);
    return { blob: zipFiles(files), count: files.length, notes };
  }
  function releaseDialog() {
    const keepUi = () => { try { localStorage.setItem('polartrace.release', JSON.stringify(relUi)); } catch (e) { /* storage unavailable */ } };
    const msg = h('p', { class: 'hint', id: 'rel-msg' }, 'Collects what a shop or a mechanical designer needs into one zip file.');
    const ck = (label, key) => h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id: 'rel-' + key }); c.checked = !!relUi[key]; c.addEventListener('change', () => { relUi[key] = c.checked; keepUi(); }); return c; })(), ' ' + label);
    let busy = false;
    const go = async () => {
      if (busy) return; busy = true; msg.textContent = 'Collecting…';
      try {
        const r = await buildRelease(msg), name = fileStem() + '_release.zip';
        download(name, 'application/zip', r.blob);
        msg.textContent = r.count + ' files written to ' + name + (r.notes.length ? '. Notes (also in README.txt): ' + r.notes.join('; ') : '.');
      } catch (e) { msg.textContent = 'Could not build the package: ' + e.message; } finally { busy = false; }
    };
    showDialog('Release package', [
      h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:2px 12px' },
        ck('Design file and Python request (.json)', 'design'), ck('Prescription table (.csv)', 'csv'), ck('Zemax lens file (.zmx)', 'zmx'),
        ck('STEP solids' + (hsCfg().on ? ' with the housing' : ''), 'step'), ck('3MF mesh (named parts)', 'mesh'), ck('Element drawings, ISO 10110 (.svg)', 'drawings'),
        ck('Design report (.html)', 'report'), ck('Tolerance analysis in the report (slower)', 'tol')),
      h('div', { class: 'acts', style: 'margin-top:10px' }, h('button', { class: 'btn pri', type: 'button', id: 'rel-go', onclick: go }, 'Download .zip')),
      msg, h('p', { class: 'hint' }, 'Drawings use the tolerances set in the Analysis tab’s drawing view; the housing is included when it is switched on in the Elements tab.')], 'rel-dlg');
  }
  function fileAction(v) {
    if (v === 'new') newDesign(); else if (v === 'open') openDesign(); else if (v === 'save') saveDesign(); else if (v === 'zmx') importZemax(); else if (v === 'export') exportRequest(); else if (v === 'step') elExportStep(); else if (v === 'stl') exportCad(v); else if (v === 'cad') cadDialog(); else if (v === 'zmxout') exportZemax(); else if (v === 'release') releaseDialog(); else if (v === 'draw') { ana.view = 'draw'; showTab('ana'); computeAna(false); } else if (v === 'report') reportDialog(); else if (v === 'versions') showVersions(); else if (v === 'share') shareLink(); else if (v === 'openshared') openShared(); else if (v === 'recent') showRecent(); else if (v === 'units') showUnits(); else if (v === 'a11y') showA11y(); else if (v === 'help') showHelp(); else if (v === 'keys') showKeys(); else if (v === 'tutorials' || v === 'reference') { try { window.open(v === 'tutorials' ? DOC_TUTORIALS : DOC_REFERENCE, '_blank', 'noopener'); } catch (e) { toast('Open ' + (v === 'tutorials' ? DOC_TUTORIALS : DOC_REFERENCE)); } }
  }

  // ═════════ EXPORT: PNG of a panel's picture, CSV of its tables ═════════
  function panelTitle(p) { const h2 = p.querySelector('h2'); return h2 ? (h2.firstChild && h2.firstChild.nodeType === 3 ? h2.firstChild.textContent : h2.textContent).trim().split('\n')[0] : 'panel'; }
  function exportPng(p) {
    const cvs = [...p.querySelectorAll('canvas')].filter((c) => c.width > 20 && c.offsetParent !== null);
    if (!cvs.length) { toast('Nothing to export here yet'); return; }
    const W = Math.max(...cvs.map((c) => c.width)), H = cvs.reduce((t, c) => t + c.height, 0), out = document.createElement('canvas');
    out.width = W; out.height = H;
    const g = out.getContext('2d'); g.fillStyle = css('--surf') || '#fff'; g.fillRect(0, 0, W, H);
    let y = 0; for (const c of cvs) { g.drawImage(c, 0, y); y += c.height; }
    out.toBlob((b) => b && download(fileStem() + '-' + panelTitle(p).replace(/[^\w]+/g, '_').toLowerCase() + '.png', 'image/png', b), 'image/png');
  }
  function exportCsv(p) {
    const q = (s) => { const t = String(s).replace(/\s+/g, ' ').trim(); return /[",;\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const parts = [];
    for (const tb of p.querySelectorAll('table')) {
      const cap = tb.querySelector('caption'); if (cap) parts.push(q(cap.textContent));
      for (const tr of tb.querySelectorAll('tr')) parts.push([...tr.children].map((c) => q(c.textContent)).join(DEC === ',' ? ';' : ','));
      parts.push('');
    }
    if (!parts.length) { toast('No table to export here'); return; }
    download(fileStem() + '-' + panelTitle(p).replace(/[^\w]+/g, '_').toLowerCase() + '.csv', 'text/csv', parts.join('\n'));
  }
  // focus mode: one panel fills the window; Esc or the button returns it
  function togglePanelMax(p) {
    const on = !p.classList.contains('max');
    for (const q of document.querySelectorAll('.panel.max')) { q.classList.remove('max'); const b = q.querySelector('.xb.max'); if (b) b.textContent = 'Expand'; }
    if (on) { p.classList.add('max'); const b = p.querySelector('.xb.max'); if (b) b.textContent = 'Restore'; }
    document.body.classList.toggle('maxed', on);
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.querySelector('.panel.max') && !document.querySelector('.modal, .cmdp, .menu, .gal')) { const p = document.querySelector('.panel.max'); togglePanelMax(p); } });
  function wireExports() {
    for (const p of document.querySelectorAll('.panel')) {
      const h2 = p.querySelector('h2');
      if (!h2 || h2.querySelector('.xbtns')) continue;
      const box = h('span', { class: 'xbtns' },
        p.querySelector('canvas') ? h('button', { class: 'xb max', type: 'button', title: 'Expand this panel (Esc returns)', 'aria-label': 'Expand panel', onclick: () => togglePanelMax(p) }, 'Expand') : null,
        !p.closest('#tab-board') ? h('button', { class: 'xb pin', type: 'button', title: 'Pin this picture, its numbers, and the design to the Board, to compare with others', 'aria-label': 'Pin to the Board', onclick: () => pinPanel(p) }, 'Pin') : null,
        h('button', { class: 'xb png', type: 'button', title: 'Download the picture as PNG', onclick: () => exportPng(p) }, 'PNG'),
        h('button', { class: 'xb csv', type: 'button', title: 'Download the tables as CSV', onclick: () => exportCsv(p) }, 'CSV'));
      h2.append(box);
    }
    const upd = () => { for (const p of document.querySelectorAll('.panel')) { const b = p.querySelector('.xbtns'); if (!b) continue; const pn = b.querySelector('.png'), cs = b.querySelector('.csv'), pi = b.querySelector('.pin'); if (pn) pn.hidden = !p.querySelector('canvas'); if (pi) pi.hidden = !p.querySelector('canvas'); if (cs) cs.hidden = !p.querySelector('table'); } };
    let pend = false;
    new MutationObserver(() => { if (!pend) { pend = true; requestAnimationFrame(() => { pend = false; upd(); }); } }).observe($('#main'), { childList: true, subtree: true });
    upd();
  }

