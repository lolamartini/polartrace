  // ═════════ COATINGS TAB ═════════
  const coat = { sel: null, scan: 'wavelength', show: 'r', from: 400, to: 750, aoi: 0, wl: 550, a0: 0, a1: 85, nin: 'Air', nout: 'Glass n=1.52' };
  function buildCoat() {
    return h('section', { class: 'tab', id: 'tab-coat', style: 'grid-template-columns:minmax(200px,0.6fr) minmax(300px,1.1fr) minmax(320px,1.4fr);grid-template-rows:minmax(0,1fr)' },
      h('div', { class: 'panel' }, h('h2', null, 'Library'), h('div', { class: 'body' }, h('div', { class: 'list', id: 'coatList' }), h('div', { class: 'acts', style: 'margin-top:8px', id: 'coatActs' }))),
      h('div', { class: 'panel' }, h('h2', null, 'Stack', h('span', { class: 'status', id: 'coatSum' })), h('div', { class: 'body', id: 'coatEdit' })),
      h('div', { class: 'panel' }, h('h2', null, 'Response', h('span', { class: 'seg', id: 'coatScan' }), h('span', { class: 'seg', id: 'coatShow' })),
        h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:8px' }, h('div', { class: 'form', id: 'coatForm' }), h('div', { class: 'legend', id: 'coatLegend' }), h('div', { class: 'chartbox' }, h('canvas', { id: 'coatChart', 'aria-label': 'Reflectance or transmittance of the selected coating' })))));
  }
  const newLayer = () => L('MgF2', 'qwot', 550);
  const countLayers = (items) => items.reduce((s, it) => s + (it.t === 'repeat' ? it.times * countLayers(it.items) : 1), 0);
  function layerEditor(it, arr, i, depth, idx) {
    const rm = h('button', { class: 'btn sm danger', type: 'button', 'aria-label': 'Delete', onclick: () => { arr.splice(i, 1); coatChanged(true); } }, 'Delete');
    const mv = (d) => h('button', { class: 'btn sm', type: 'button', 'aria-label': d < 0 ? 'Move up' : 'Move down', onclick: () => { const j = i + d; if (j >= 0 && j < arr.length) { arr.splice(j, 0, arr.splice(i, 1)[0]); coatChanged(true); } } }, d < 0 ? '↑' : '↓');
    if (it.t === 'repeat') {
      return h('div', { class: 'layer rep' },
        h('div', { class: 'top' }, h('span', { class: 'nm' }, 'Repeat group'), h('span', { style: 'flex:1' }), mv(-1), mv(1), rm),
        h('div', { class: 'form' }, field('Repeat count', it.times, (v) => { it.times = clamp(Math.round(v || 1), 1, 2000); coatChanged(true); }, { id: nid('c-times') })),
        it.items.map((x, j) => layerEditor(x, it.items, j, depth + 1, idx + '.' + (j + 1))),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { it.items.push(newLayer()); coatChanged(true); } }, 'Add layer to group')));
    }
    const kindSeg = h('span', { class: 'seg' }, [['iso', 'Isotropic'], ['biaxial', 'Birefringent']].map(([k, label]) => h('button', { type: 'button', class: it.kind === k ? 'on' : '', onclick: () => {
      if (it.kind === k) return; it.kind = k;
      if (k === 'biaxial') { it.na = it.na || 1.8; it.nb = it.nb || 1.57; it.nc = it.nc || 1.57; it.az = it.az || 0; } else it.material = it.material || 'MgF2';
      coatChanged(true);
    } }, label)));
    const thick = [select('Thickness as', it.mode, [['nm', 'Nanometers'], ['qwot', 'Quarter-wave at λ (nm)']], (v) => { it.mode = v; coatChanged(true); }, nid('c-mode')),
      field(it.mode === 'qwot' ? 'Design wavelength (nm)' : 'Thickness (nm)', it.v, (v) => { if (v > 0) it.v = v; coatChanged(); }, { id: nid('c-v') })];
    const fields = it.kind === 'biaxial'
      ? [field('n along a (in plane)', it.na, (v) => { it.na = v || 1; coatChanged(); }, { id: nid('c-na') }), field('n along b (in plane)', it.nb, (v) => { it.nb = v || 1; coatChanged(); }, { id: nid('c-nb') }),
        field('n along normal', it.nc, (v) => { it.nc = v || 1; coatChanged(); }, { id: nid('c-nc') }), field('Azimuth of a (deg)', it.az, (v) => { it.az = v || 0; coatChanged(); }, { id: nid('c-az') })]
      : [select('Material', it.material, Object.keys(state.materials), (v) => { it.material = v; coatChanged(); }, nid('c-mat'))];
    return h('div', { class: 'layer' }, h('div', { class: 'top' }, h('span', { class: 'nm' }, idx), kindSeg, h('span', { style: 'flex:1' }), mv(-1), mv(1), rm), h('div', { class: 'form' }, fields, thick));
  }
  function renderCoat() {
    const names = Object.keys(state.coatings);
    if (!coat.sel || !state.coatings[coat.sel]) coat.sel = names[0] || null;
    $('#coatList').replaceChildren(...names.map((n) => h('button', { type: 'button', class: n === coat.sel ? 'on' : '', onclick: () => { coat.sel = n; renderCoat(); } }, n, h('small', null, countLayers(state.coatings[n]) + ' layers'))));
    const uniq = (base) => { let n = base, i = 2; while (state.coatings[n]) n = base + ' ' + (i++); return n; };
    $('#coatActs').replaceChildren(
      h('button', { class: 'btn sm', type: 'button', onclick: () => { const n = uniq('New coating'); state.coatings[n] = [newLayer()]; coat.sel = n; save(); renderCoat(); } }, 'New'),
      h('button', { class: 'btn sm', type: 'button', onclick: () => { if (!coat.sel) return; const n = uniq(coat.sel + ' copy'); state.coatings[n] = clone(state.coatings[coat.sel]); coat.sel = n; save(); renderCoat(); } }, 'Duplicate'),
      h('button', { class: 'btn sm danger', type: 'button', onclick: () => { if (!coat.sel) return; const used = state.rows.some((r) => r.coating === coat.sel); if (used) return toast('This coating is used by a surface. Remove it there first.'); delete state.coatings[coat.sel]; coat.sel = null; save(); renderCoat(); } }, 'Delete'));
    const ed = $('#coatEdit');
    if (!coat.sel) { ed.replaceChildren(h('p', { class: 'hint' }, 'No coatings yet. Create one from the library panel.')); return; }
    const items = state.coatings[coat.sel];
    ed.replaceChildren(
      h('div', { class: 'form', style: 'margin-bottom:8px' }, field('Name', coat.sel, (v) => {
        v = (v || '').trim(); if (!v || v === coat.sel) return; if (state.coatings[v]) return toast('A coating with that name exists');
        state.coatings[v] = state.coatings[coat.sel]; delete state.coatings[coat.sel]; state.rows.forEach((r) => { if (r.coating === coat.sel) r.coating = v; }); coat.sel = v; save(); renderCoat();
      }, { text: true, id: 'coat-name' })),
      h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'First layer is the one light meets first. Birefringent layers use the Mansuripur 2×2 solver; all-isotropic stacks use the Macleod characteristic matrix.'),
      h('div', { class: 'rows' }, items.map((it, i) => layerEditor(it, items, i, 0, String(i + 1)))),
      h('div', { class: 'acts', style: 'margin-top:8px' },
        h('button', { class: 'btn sm', type: 'button', onclick: () => { items.push(newLayer()); coatChanged(true); } }, 'Add layer'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { items.push(B(1.8, 1.57, 1.57, 0, 'qwot', 550)); coatChanged(true); } }, 'Add birefringent layer'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { items.push(R(10, [L('n=2.35', 'qwot', 550), L('n=1.46', 'qwot', 550)])); coatChanged(true); } }, 'Add repeat group')),
      coatDesigner(items));
    const seg = (el, opts, cur, set) => el.replaceChildren(...opts.map(([k, label]) => h('button', { type: 'button', class: cur === k ? 'on' : '', onclick: () => { set(k); renderCoat(); } }, label)));
    seg($('#coatScan'), [['wavelength', 'vs wavelength'], ['angle', 'vs angle']], coat.scan, (k) => { coat.scan = k; });
    seg($('#coatShow'), [['r', 'R'], ['t', 'T'], ['a', 'Absorbed'], ['pr', 'Phase r'], ['pt', 'Phase t'], ['col', 'Color'], ['e', 'E-field']], coat.show, (k) => { coat.show = k; });
    $('#coatScan').style.display = coat.show === 'e' || coat.show === 'col' ? 'none' : '';
    const mats = Object.keys(state.materials), F = $('#coatForm');
    const common = [select('Incident medium', coat.nin, mats, (v) => { coat.nin = v; plotCoat(); }, 'coat-nin'), select('Exit medium', coat.nout, mats, (v) => { coat.nout = v; plotCoat(); }, 'coat-nout')];
    const envF = coatEnvForm();
    if (coat.show === 'col') {
      state.coatIll = state.coatIll || 'D65';
      F.replaceChildren(select('Illuminant', state.coatIll, [['D65', 'D65 daylight'], ['A', 'A incandescent'], ['E', 'E equal energy']], (v) => { state.coatIll = v; save(); plotCoat(); }, 'ccol-ill'), ...common, envF);
      plotCoat();
      return;
    }
    if (coat.show === 'e') {
      const L = coatLidt();
      F.replaceChildren(field('Wavelength (nm)', L.wl, (v) => { if (v > 0) L.wl = v; save(); plotCoat(); }, { id: 'cf-wl' }), field('Angle of incidence (deg)', L.aoi, (v) => { L.aoi = clamp(v || 0, 0, 89.9); save(); plotCoat(); }, { id: 'cf-aoi' }),
        select('Polarization', L.pol, [['s', 's'], ['p', 'p'], ['u', 'Unpolarized']], (v) => { L.pol = v; save(); plotCoat(); }, 'cf-pol'), ...common,
        field('Damage threshold, high-index (J/cm²)', L.high, (v) => { L.high = v > 0 ? v : null; save(); plotCoat(); }, { id: 'cf-hi', placeholder: 'none' }),
        field('Damage threshold, low-index (J/cm²)', L.low, (v) => { L.low = v > 0 ? v : null; save(); plotCoat(); }, { id: 'cf-lo', placeholder: 'none' }),
        field('Damage threshold, substrate (J/cm²)', L.sub, (v) => { L.sub = v > 0 ? v : null; save(); plotCoat(); }, { id: 'cf-sub', placeholder: 'none' }),
        field('Pulse length (ns)', L.pulse, (v) => { if (v > 0) L.pulse = v; save(); plotCoat(); }, { id: 'cf-pulse' }),
        field('Thresholds measured at (ns)', L.ref, (v) => { if (v > 0) L.ref = v; save(); plotCoat(); }, { id: 'cf-ref' }), envF);
      plotCoat();
      return;
    }
    if (coat.scan === 'wavelength') F.replaceChildren(field('From (nm)', coat.from, (v) => { if (v > 0) coat.from = v; plotCoat(); }, { id: 'coat-from' }), field('To (nm)', coat.to, (v) => { if (v > 0) coat.to = v; plotCoat(); }, { id: 'coat-to' }), field('Angle of incidence (deg)', coat.aoi, (v) => { coat.aoi = clamp(v || 0, 0, 89.9); plotCoat(); }, { id: 'coat-aoi' }), ...common, envF);
    else F.replaceChildren(field('From (deg)', coat.a0, (v) => { coat.a0 = clamp(v || 0, 0, 89.9); plotCoat(); }, { id: 'coat-a0' }), field('To (deg)', coat.a1, (v) => { coat.a1 = clamp(v || 0, 0, 89.9); plotCoat(); }, { id: 'coat-a1' }), field('Wavelength (nm)', coat.wl, (v) => { if (v > 0) coat.wl = v; plotCoat(); }, { id: 'coat-wl' }), ...common, envF);
    plotCoat();
  }
  // ── coating designer (0.21): layer thicknesses toward targets on R, T, retardance, diattenuation ──
  const CD_Q = [['R', 'R (unpolarized)'], ['T', 'T (unpolarized)'], ['A', 'Absorbed'], ['Rs', 'Rs'], ['Rp', 'Rp'], ['Ts', 'Ts'], ['Tp', 'Tp'],
    ['retardance_r', 'Retardance, reflected (°)'], ['retardance_t', 'Retardance, transmitted (°)'], ['diattenuation_r', 'Diattenuation, reflected'], ['diattenuation_t', 'Diattenuation, transmitted']];
  const cdUi = { running: false, msg: '', report: null };
  const CD_METHODS = [['local', 'Local (damped least squares)'], ['needle', 'Needle (adds layers)'], ['cma_es', 'CMA-ES, then local'], ['differential_evolution', 'Differential evolution, then local'], ['gorilla', 'Gorilla troops, then local'],
    ['particle_swarm', 'Particle swarm, then local'], ['simulated_annealing', 'Simulated annealing, then local'], ['basin_hopping', 'Basin hopping, then local']];
  function cdState(name) {
    state.coatDesign = state.coatDesign || {};
    let d = state.coatDesign[name];
    if (!d) d = state.coatDesign[name] = { targets: [{ q: 'R', w0: 450, w1: 650, a0: 0, a1: '', kind: 'eq', value: 0, weight: 1, points: 11 }], fixed: [], remove: 0, iters: 100 };
    return d;
  }
  function coatDesigner(items) {
    const d = cdState(coat.sel);
    const tin = (obj, key, w, lab, opt) => {
      const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', style: 'width:' + w + 'px;min-height:28px;padding:2px 5px;font-size:12px', value: obj[key] === '' || obj[key] === undefined || obj[key] === null ? '' : String(obj[key]), placeholder: opt ? '—' : '', 'aria-label': lab });
      inp.addEventListener('change', () => { const t = inp.value.trim(); if (t === '' && opt) obj[key] = ''; else { const v = Number(t); if (!Number.isFinite(v)) { toast('Enter a number'); inp.value = String(obj[key]); return; } obj[key] = v; } save(); });
      return inp;
    };
    const sel = (obj, key, opts, lab) => { const e = h('select', { class: 'in', style: 'min-height:28px;padding:2px 4px;font-size:12px', 'aria-label': lab }, opts.map(([k, l]) => h('option', { value: k }, l))); e.value = obj[key]; e.addEventListener('change', () => { obj[key] = e.value; save(); }); return e; };
    const rows = d.targets.map((t, i) => h('tr', null,
      h('td', { style: 'text-align:left' }, sel(t, 'q', CD_Q, 'Quantity of target ' + (i + 1))),
      h('td', null, tin(t, 'w0', 50, 'Wavelength from'), '–', tin(t, 'w1', 50, 'Wavelength to', true)),
      h('td', null, tin(t, 'a0', 38, 'Angle from'), '–', tin(t, 'a1', 38, 'Angle to', true)),
      h('td', null, sel(t, 'kind', [['eq', '='], ['max', '≤'], ['min', '≥']], 'Kind of target ' + (i + 1)), ' ', tin(t, 'value', 50, 'Target value')),
      h('td', null, tin(t, 'weight', 40, 'Weight')),
      h('td', null, tin(t, 'points', 34, 'Points across each range')),
      h('td', null, h('button', { class: 'btn sm danger', type: 'button', 'aria-label': 'Remove target ' + (i + 1), onclick: () => { d.targets.splice(i, 1); save(); renderCoat(); } }, '×'))));
    const layerIdx = items.map((it, k) => (it.t === 'repeat' ? -1 : k)).filter((k) => k >= 0);
    const vary = h('div', { class: 'layerboxes' }, layerIdx.map((k) => {
      const c = h('input', { type: 'checkbox', 'aria-label': 'Vary layer ' + (k + 1) }); c.checked = !d.fixed.includes(k);
      c.addEventListener('change', () => { d.fixed = d.fixed.filter((x) => x !== k); if (!c.checked) d.fixed.push(k); save(); });
      return h('label', { class: 'lbox' }, c, String(k + 1));
    }));
    const rep = cdUi.report && cdUi.report.name === coat.sel ? cdUi.report : null;
    return h('div', { style: 'margin-top:14px', id: 'coatDesigner' },
      h('div', { class: 'subh' }, 'Designer'),
      h('p', { class: 'hint', style: 'margin:4px 0 6px' }, 'Varies the physical thickness of the ticked layers (kept ≥ 0) by damped least squares toward the targets, evaluated between the incident and exit media chosen under Response. Wavelengths in nm, angles in degrees; give a second value for a band, sampled at the number of points. Retardance is the phase of p minus s (reflection: plus 180°, so a bare mirror at normal incidence is 0); diattenuation is (s − p)/(s + p). Repeat groups stay fixed.'),
      h('div', { class: 'rtable' }, h('table', { style: 'width:100%' }, h('thead', null, h('tr', null, ['Quantity', 'λ (nm)', 'Angle (°)', 'Target', 'Weight', 'Points', ''].map((c, j) => h('th', { style: j ? '' : 'text-align:left' }, c)))), h('tbody', null, rows))),
      h('div', { class: 'acts', style: 'margin-top:6px' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { d.targets.push({ q: 'R', w0: 550, w1: '', a0: 0, a1: '', kind: 'eq', value: 0, weight: 1, points: 11 }); save(); renderCoat(); } }, 'Add target')),
      h('div', { class: 'subh', style: 'margin-top:8px' }, 'Layers to vary'), layerIdx.length ? vary : h('p', { class: 'hint' }, 'This coating has no single layers to vary.'),
      h('div', { class: 'form', style: 'margin-top:6px' },
        select('Method', d.method || 'local', CD_METHODS, (v) => { d.method = v; save(); renderCoat(); }, 'cd-method'),
        d.method === 'needle' ? field('Most needles (layers added)', d.needles || 20, (v) => { d.needles = clamp(Math.round(v || 1), 1, 500); save(); }, { id: 'cd-needles' }) : null,
        d.method && d.method !== 'local' && d.method !== 'needle' ? field('Generations', d.gens || 30, (v) => { d.gens = clamp(Math.round(v || 1), 1, 500); save(); }, { id: 'cd-gens' }) : null,
        d.method && d.method !== 'local' && d.method !== 'needle' ? field('Seed', d.seed || 1, (v) => { d.seed = Math.max(0, Math.round(v || 0)); save(); }, { id: 'cd-seed' }) : null,
        field('Remove layers thinner than (nm, 0 = keep)', d.remove, (v) => { d.remove = Math.max(0, v || 0); save(); }, { id: 'cd-remove' }),
        field('Most iterations', d.iters, (v) => { d.iters = clamp(Math.round(v || 1), 1, 1000); save(); }, { id: 'cd-iters' })),
      d.method === 'needle' ? h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'Needle optimization adds layers: after each optimization it inserts a very thin layer of one of the ticked layers\' materials where it lowers the error fastest (or, when none helps, a thicker layer at an end) and optimizes again. Tick layers of at least two materials.') : null,
      h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'button', id: 'cd-run', disabled: cdUi.running || !d.targets.length, onclick: runCoatDesign }, cdUi.running ? 'Optimizing…' : 'Optimize layers'),
        h('span', { class: 'hint', id: 'cd-msg' }, cdUi.msg)),
      rep ? h('div', { class: 'rtable', style: 'margin-top:6px' }, h('table', { style: 'width:100%' },
        h('thead', null, h('tr', null, ['Target', 'Points', 'RMS error before', 'after', 'Worst after'].map((c, j) => h('th', { style: j ? '' : 'text-align:left' }, c)))),
        h('tbody', null, rep.targets.map((t) => {
          const e = (arr) => arr.map((q) => { const dd = t.quantity.startsWith('retardance') ? ((q - t.value + 540) % 360) - 180 : q - t.value; return t.kind === 'max' ? Math.max(dd, 0) : t.kind === 'min' ? Math.min(dd, 0) : dd; });
          const rms = (a) => Math.sqrt(a.reduce((s2, x) => s2 + x * x, 0) / Math.max(a.length, 1)), e1 = e(t.now), dig = t.quantity.startsWith('retardance') ? 3 : 5;
          return h('tr', null, h('td', { style: 'text-align:left' }, (CD_Q.find((x) => x[0] === t.quantity) || [0, t.quantity])[1] + ' ' + ({ eq: '=', max: '≤', min: '≥' }[t.kind]) + ' ' + t.value),
            h('td', null, String(t.now.length)), h('td', null, num(rms(e(t.start)), dig)), h('td', null, num(rms(e1), dig)), h('td', null, num(Math.max(...e1.map(Math.abs)), dig)));
        })))) : null);
  }
  async function runCoatDesign() {
    const name = coat.sel, d = cdState(name), items = state.coatings[name];
    if (!items || cdUi.running) return;
    const targets = [];
    for (const t of d.targets) {
      const rng = (a, b, sc) => (b === '' || b === undefined || b === null || +b === +a ? +a * sc : [+a * sc, +b * sc]);
      targets.push({ quantity: t.q, wl: rng(t.w0, t.w1, 1e-3), aoi_deg: rng(t.a0 || 0, t.a1, 1), value: +t.value, weight: +t.weight, kind: t.kind, points: Math.max(1, +t.points | 0) });
    }
    const variables = items.map((it, k) => (it.t === 'repeat' || d.fixed.includes(k) ? null : { layer: k })).filter(Boolean);
    if (!variables.length) { cdUi.msg = 'Tick at least one layer to vary.'; renderCoat(); return; }
    histRecord(true); hist.hold = 'start'; cdUi.running = true; cdUi.msg = 'optimizing…'; renderCoat();
    const t0 = performance.now();
    const req = { cmd: 'coating_optimize', coating: coatWire(name, false), n_in: matWire(coat.nin), n_out: matWire(coat.nout), targets, variables, max_iter: d.iters, remove_below_nm: d.remove };
    const method = d.method || 'local';
    if (method === 'needle') { req.strategy = 'needle'; req.needles = d.needles || 20; }
    else if (method !== 'local') { req.strategy = method; req.generations = d.gens || 30; req.seed = d.seed || 1; }
    const res = await callAsync(req);
    cdUi.running = false; hist.hold = null; hist.t = 0;
    if (res.error) { cdUi.msg = res.error; renderCoat(); return; }
    const orig = state.coatings[name];
    if (orig) {
      // a layer added by needle optimization takes the item of an original layer of its material
      const same = (k, w) => { const x = req.coating.items[k]; return x && x.Layer && w.Layer && JSON.stringify(x.Layer.medium) === JSON.stringify(w.Layer.medium); };
      state.coatings[name] = res.source.map((k0, j) => {
        const w = res.coating.items[j];
        let k = k0;
        if (w.Layer && !same(k, w)) { const m = req.coating.items.findIndex((_, i) => same(i, w)); if (m >= 0) k = m; }
        const it = clone(orig[k]);
        if (res.varied[j] && it.t !== 'repeat' && w.Layer) { it.mode = 'nm'; it.v = +w.Layer.thickness.Nm.toPrecision(6); }
        return it;
      });
    }
    cdUi.report = Object.assign({ name }, res);
    cdUi.msg = 'Merit ' + num(res.merit_start, 4) + ' → ' + num(res.merit, 4) + ' in ' + res.iterations + ' iterations' + (res.needle ? ', ' + res.needle.passes.filter((p) => p.kept).length + ' needle passes, now ' + res.layers + ' layers' : '') + (res.search ? ', ' + res.search.evaluations + ' search evaluations' : '') + (res.removed ? ', ' + res.removed + ' layer' + (res.removed > 1 ? 's' : '') + ' removed or merged' : '') + (res.converged ? '' : ' (not converged; run again to continue)') + ', ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s. Undo restores the stack.';
    changed(true); renderCoat();
  }
  // ── color of coatings: CIE 1931 diagram and swatches (0.26) ──
  let cieLocus = null;
  function locus() {
    if (cieLocus) return cieLocus;
    cieLocus = [];
    for (let l = 380; l <= 700; l += 5) { const w = l / 1000, r = call({ cmd: 'colour', kind: 'emission', spectrum: { wl: [w - 1e-4, w, w + 1e-4], values: [0, 1, 0] } }); if (!r.error) cieLocus.push([r.x, r.y, l]); }
    return cieLocus;
  }
  function cieDiagram(g, x0, y0, sz, pts) {
    const L = locus(), px = (x) => x0 + x / 0.8 * sz, py = (y) => y0 + sz - y / 0.9 * sz;
    g.save();
    g.beginPath(); L.forEach(([x, y], i) => (i ? g.lineTo(px(x), py(y)) : g.moveTo(px(x), py(y)))); g.closePath();
    const grd = g.createLinearGradient(px(0.1), 0, px(0.7), 0); grd.addColorStop(0, 'rgba(80,90,255,0.22)'); grd.addColorStop(0.4, 'rgba(60,220,120,0.22)'); grd.addColorStop(1, 'rgba(255,80,60,0.22)');
    g.fillStyle = grd; g.fill(); g.strokeStyle = css('--mute'); g.lineWidth = 1; g.stroke();
    g.fillStyle = css('--mute'); g.font = '10px ' + css('--body');
    for (const [x, y, l] of L) if ([460, 480, 500, 520, 540, 560, 580, 600, 620].includes(l)) g.fillText(String(l), px(x) + (x < 0.3 ? -22 : 4), py(y) + (y > 0.6 ? -2 : 4));
    g.strokeStyle = css('--line'); g.beginPath(); g.moveTo(px(0), py(0)); g.lineTo(px(0.8), py(0)); g.moveTo(px(0), py(0)); g.lineTo(px(0), py(0.9)); g.stroke();
    g.fillText('x', px(0.78), py(0) - 4); g.fillText('y', px(0) + 4, py(0.88));
    g.fillStyle = css('--ink'); g.beginPath(); g.arc(px(0.3127), py(0.3290), 2.5, 0, 7); g.fill(); g.fillText('D65', px(0.3127) + 5, py(0.3290) + 12);
    for (const set of pts) {
      g.strokeStyle = set.color; g.lineWidth = 1.5; g.beginPath(); set.p.forEach((q, i) => (i ? g.lineTo(px(q.x), py(q.y)) : g.moveTo(px(q.x), py(q.y)))); g.stroke();
      set.p.forEach((q, i) => { g.fillStyle = q.hex; g.strokeStyle = set.color; g.lineWidth = 1.5; g.beginPath(); if (set.square) g.rect(px(q.x) - 4, py(q.y) - 4, 8, 8); else g.arc(px(q.x), py(q.y), 4.5, 0, 7); g.fill(); g.stroke(); if (i === 0) { g.fillStyle = set.color; g.fillText('0°', px(q.x) + 7, py(q.y) - 5); } });
    }
    g.restore();
  }
  function plotCoatColour() {
    const t0 = performance.now(), E = coatEnv(), angles = [0, 10, 20, 30, 40, 50, 60, 70, 80];
    const req = { cmd: 'coating_colour', coating: coatWire(coat.sel, false), n_in: matWire(coat.nin), n_out: matWire(coat.nout), aoi_deg: angles, illuminant: state.coatIll || 'D65' };
    if (E.on) req.environment = envWire(E);
    const res = call(req);
    if (res.error) throw new Error(res.error);
    const cv = $('#coatChart'), { g, w, h: hh } = fitCanvas(cv), sz = Math.min(hh - 24, w * 0.46);
    const R = res.angles.map((a) => a.reflected), T = res.angles.map((a) => a.transmitted), cR = css('--accent'), cT = css('--third');
    cieDiagram(g, 34, 8, sz, [{ p: R, color: cR }, { p: T, color: cT, square: true }]);
    const x1 = 34 + sz + 30, cw = Math.max(18, Math.min(46, (w - x1 - 10) / angles.length - 4)), ch = Math.min(46, (hh - 90) / 2);
    g.font = '11px ' + css('--body');
    [['Reflected', R, 18], ['Transmitted', T, 18 + ch + 40]].forEach(([lab, arr, y]) => {
      g.fillStyle = css('--ink'); g.fillText(lab + ' (' + (state.coatIll || 'D65') + ')', x1, y - 4);
      arr.forEach((c, i) => {
        const x = x1 + i * (cw + 4);
        g.fillStyle = c.hex; g.fillRect(x, y, cw, ch); g.strokeStyle = css('--line'); g.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
        g.fillStyle = css('--mute'); g.fillText(angles[i] + '°', x + 2, y + ch + 12); g.fillText(c.Y.toFixed(c.Y < 10 ? 2 : 1), x + 2, y + ch + 24);
      });
    });
    g.fillStyle = css('--mute'); g.fillText('angle of incidence · luminous Y (%)', x1, 18 + 2 * ch + 40 + 40);
    $('#coatLegend').replaceChildren(h('span', null, h('i', { style: 'border-color:' + cR }), 'reflected, 0–80°'), h('span', null, h('i', { class: 'd', style: 'border-color:' + cT }), 'transmitted'), h('span', { class: 'hint' }, 'unpolarized; sRGB swatches (colors outside sRGB are clipped)'));
    const r0 = R[0];
    $('#coatSum').textContent = 'Reflected at 0°: x ' + num(r0.x, 4) + ', y ' + num(r0.y, 4) + ', Y ' + num(r0.Y, 3) + ' % · transmitted Y ' + num(T[0].Y, 2) + ' % · ' + (performance.now() - t0).toFixed(0) + ' ms';
  }
  // ── coating environment and E-field / laser damage (0.25) ──
  function coatEnv() { state.coatEnv = state.coatEnv || { on: false, t: 60, ref: 20, rh: 80, hiP: 0.9, loP: 0.95, hiDn: 20, loDn: 5, hiCte: 5, loCte: 1 }; return state.coatEnv; }
  function coatLidt() { state.coatLidt = state.coatLidt || { wl: 550, aoi: 0, pol: 's', high: 5, low: 15, sub: 20, pulse: 10, ref: 10 }; return state.coatLidt; }
  const envWire = (E) => ({ temperature_c: E.t, reference_c: E.ref, humidity: E.rh, high: { packing: E.hiP, dndt: E.hiDn * 1e-6, cte: E.hiCte * 1e-6 }, low: { packing: E.loP, dndt: E.loDn * 1e-6, cte: E.loCte * 1e-6 } });
  function coatEnvForm() {
    const E = coatEnv(), set = (k, lo, hi) => (v) => { if (Number.isFinite(v)) E[k] = lo === undefined ? v : clamp(v, lo, hi); save(); plotCoat(); };
    const ck = h('input', { type: 'checkbox', id: 'cenv-on' }); ck.checked = !!E.on;
    ck.addEventListener('change', () => { E.on = ck.checked; save(); renderCoat(); });
    const out = [h('label', { class: 'ck', style: 'grid-column:1/-1' }, ck, 'Environment: temperature and humidity')];
    if (E.on) out.push(
      field('Temperature (°C)', E.t, set('t'), { id: 'cenv-t' }), field('Reference (°C)', E.ref, set('ref'), { id: 'cenv-ref' }), field('Relative humidity (%)', E.rh, set('rh', 0, 100), { id: 'cenv-rh' }),
      field('Packing density, high-index', E.hiP, set('hiP', 0, 1), { id: 'cenv-hip' }), field('Packing density, low-index', E.loP, set('loP', 0, 1), { id: 'cenv-lop' }),
      field('dn/dT, high-index (10⁻⁶/K)', E.hiDn, set('hiDn'), { id: 'cenv-hidn' }), field('dn/dT, low-index (10⁻⁶/K)', E.loDn, set('loDn'), { id: 'cenv-lodn' }),
      field('Expansion, high-index (ppm/K)', E.hiCte, set('hiCte'), { id: 'cenv-hicte' }), field('Expansion, low-index (ppm/K)', E.loCte, set('loCte'), { id: 'cenv-locte' }),
      h('p', { class: 'hint', style: 'grid-column:1/-1;margin:0' }, 'Porous films take up water: the index rises as √(n² + (1 − P)·RH·(1.333² − 1)) for packing density P (1 = dense, no shift; evaporated oxides 0.8–0.95). dn/dT and the film’s expansion act on the change from the reference temperature. Layers above n = 1.8 use the high-index values.' + (coat.show === 'e' || coat.show === 'col' ? '' : ' The dashed gray curve is the stack at the reference, dry.')));
    return h('div', { style: 'grid-column:1/-1;display:grid;grid-template-columns:inherit;gap:inherit' }, ...out);
  }
  function plotCoatField() {
    const L = coatLidt(), E = coatEnv(), t0 = performance.now();
    const lidt = {};
    if (L.high > 0) lidt.high = L.high; if (L.low > 0) lidt.low = L.low; if (L.sub > 0) lidt.substrate = L.sub;
    lidt.pulse_ns = L.pulse; lidt.ref_pulse_ns = L.ref;
    const req = { cmd: 'coating_field', coating: coatWire(coat.sel, false), n_in: matWire(coat.nin), n_out: matWire(coat.nout), wl: L.wl / 1000, aoi_deg: L.aoi, pol: L.pol, points: 30, lidt };
    if (E.on) req.environment = envWire(E);
    const res = call(req);
    if (res.error) throw new Error(res.error);
    const bands = res.layers.map((l) => ({ x0: l.top_nm, x1: l.top_nm + l.d_nm, color: l.n[0] > 1.8 ? 'rgba(120,130,150,0.22)' : 'rgba(120,130,150,0.08)' }));
    bands.push({ x0: res.total_nm, x1: res.z_nm[res.z_nm.length - 1], color: 'rgba(120,130,150,0.14)' });
    const c1 = css('--accent');
    $('#coatLegend').replaceChildren(h('span', null, h('i', { style: 'border-color:' + c1 }), '|E|² / |E₀|², ' + (L.pol === 'u' ? 'unpolarized' : L.pol)), h('span', { class: 'hint' }, 'shaded: high-index layers darker, substrate at right; light enters from the left'));
    lineChart($('#coatChart'), { x: res.z_nm, xlabel: 'Depth from the front surface (nm)', ymin: 0, series: [{ name: '|E|²', y: res.e2, color: c1 }], bands });
    const lim = res.lidt ? (res.lidt.limited_by.substrate ? 'substrate' : 'layer ' + (res.lidt.limited_by.layer + 1)) : '';
    $('#coatSum').textContent = res.layers.length + ' layers · peak |E|² ' + num(res.peak, 3) + ' at ' + num(res.peak_z, 1) + ' nm · front ' + num(res.front, 3) + ' · R ' + num(res.R, 4) + (res.lidt ? ' · damage ≈ ' + num(res.lidt.threshold, 3) + ' J/cm² (' + lim + ')' : '') + ' · ' + (performance.now() - t0).toFixed(0) + ' ms';
  }
  let coatTimer = null;
  function coatChanged(structural) { save(); if (structural) renderCoat(); else { clearTimeout(coatTimer); coatTimer = setTimeout(plotCoat, 120); } if (!structural) return; }
  function plotCoat() {
    if (!coat.sel || active !== 'coat') return;
    const n = countLayers(state.coatings[coat.sel]), steps = n > 150 ? 90 : 160;
    if (coat.show === 'e') { try { plotCoatField(); } catch (e) { $('#coatSum').textContent = e.message; } return; }
    if (coat.show === 'col') { try { plotCoatColour(); } catch (e) { $('#coatSum').textContent = e.message; } return; }
    try {
      const t0 = performance.now();
      const req = { cmd: 'coating_scan', coating: coatWire(coat.sel, false), n_in: matWire(coat.nin), n_out: matWire(coat.nout), scan: coat.scan, steps };
      if (coat.scan === 'wavelength') Object.assign(req, { from: coat.from / 1000, to: coat.to / 1000, aoi_deg: coat.aoi }); else Object.assign(req, { from: coat.a0, to: coat.a1, wl: coat.wl / 1000 });
      const E = coatEnv();
      let dry = null;
      if (E.on) { dry = call(req); req.environment = envWire(E); }
      const res = call(req);
      const SHOW = { r: [res.rs, res.rp, 'Reflectance', 'R'], t: [res.ts, res.tp, 'Transmittance', 'T'], a: [res.abs_s, res.abs_p, 'Absorptance', 'A'], pr: [res.phase_rs, res.phase_rp, 'Reflection phase (deg)', 'arg r'], pt: [res.phase_ts, res.phase_tp, 'Transmission phase (deg)', 'arg t'] };
      const s = SHOW[coat.show] || SHOW.r, lab = s[2], short = s[3], isPhase = coat.show[0] === 'p';
      const c1 = css('--accent'), c2 = css('--pick');
      const series = [{ name: short + ' s', y: s[0], color: c1 }, { name: short + ' p', y: s[1], color: c2, dash: [7, 4] }];
      const leg = [h('span', null, h('i', { style: 'border-color:' + c1 }), lab + ', s'), h('span', null, h('i', { class: 'd', style: 'border-color:' + c2 }), lab + ', p')];
      if (dry) {
        const ds = { r: [dry.rs, dry.rp], t: [dry.ts, dry.tp], a: [dry.abs_s, dry.abs_p], pr: [dry.phase_rs, dry.phase_rp], pt: [dry.phase_ts, dry.phase_tp] }[coat.show] || [dry.rs, dry.rp];
        series.push({ name: short + ' s, reference', y: ds[0], color: css('--mute'), dash: [3, 3] });
        leg.push(h('span', null, h('i', { class: 'd', style: 'border-color:' + css('--mute') }), 's at ' + coatEnv().ref + ' °C, dry'));
      }
      $('#coatLegend').replaceChildren(...leg);
      lineChart($('#coatChart'), { x: coat.scan === 'wavelength' ? res.x.map((v) => v * 1000) : res.x, xlabel: coat.scan === 'wavelength' ? 'Wavelength (nm)' : 'Angle of incidence (deg)', wrap: isPhase ? 270 : 0, ymin: isPhase ? -180 : 0,
        ymax: isPhase ? 180 : Math.max(...s[0], ...s[1]) > 0.2 ? 1 : undefined, series });
      $('#coatSum').textContent = res.layers + ' layers · ' + (res.thickness_nm >= 1000 ? (res.thickness_nm / 1000).toFixed(2) + ' µm' : res.thickness_nm.toFixed(1) + ' nm') + ' · ' + (performance.now() - t0).toFixed(0) + ' ms';
    } catch (e) { $('#coatSum').textContent = e.message; }
  }
  refreshers.coat = renderCoat;

