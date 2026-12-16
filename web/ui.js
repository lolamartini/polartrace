/* Polartrace Workbench UI. Talks to the engine only through engine.call(request). */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  // replaceChildren / append would turn a null (an optional child left out) into the text "null"
  for (const P of [Element.prototype, DocumentFragment.prototype]) for (const m of ['replaceChildren', 'append', 'prepend']) { const f = P[m]; if (f && !f._pt) { const g = function (...k) { return f.apply(this, k.filter((x) => x != null && x !== false)); }; g._pt = true; P[m] = g; } }
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const kid of kids.flat(3)) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return e;
  }
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  function toast(msg, ms, action) {
    const t = $('#toast'); t.replaceChildren(msg);
    if (action) t.append(h('button', { type: 'button', class: 'tact', onclick: () => { t.classList.remove('on'); action[1](); } }, action[0]));
    t.classList.toggle('act', !!action); t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms || 2600);
  }
  // ── units and number format: lengths in mm or inches, decimal point or comma (kept in this browser) ──
  const UNITS = (() => { try { return Object.assign({ len: 'mm', dec: 'auto' }, JSON.parse(localStorage.getItem('polartrace.units') || '{}')); } catch (e) { return { len: 'mm', dec: 'auto' }; } })();
  let DEC = '.';
  function unitsApply() { DEC = UNITS.dec === 'auto' ? ((1.5).toLocaleString(navigator.language || undefined).includes(',') ? ',' : '.') : UNITS.dec; document.documentElement.dataset.len = UNITS.len; }
  unitsApply();
  const INCH = () => UNITS.len === 'in';
  const locNum = (s) => (DEC === ',' ? String(s).replace(/\./g, ',') : String(s));
  /** a typed number: accepts a decimal comma when there is no point, and a Unicode minus */
  const parseLoc = (t) => { let x = String(t).trim().replace(/−/g, '-').replace(/\s/g, ''); if (x.includes(',') && !x.includes('.')) x = x.replace(',', '.'); return Number(x); };
  function num(x, d) {
    if (x === null || x === undefined || Number.isNaN(x)) return '—';
    if (!Number.isFinite(x)) return x > 0 ? '∞' : '−∞';
    if (x !== 0 && (Math.abs(x) < 1e-4 || Math.abs(x) >= 1e6)) return locNum(x.toExponential(3).replace('-', '−'));
    return locNum(x.toFixed(d === undefined ? 4 : d).replace('-', '−'));
  }
  /** a length in the display unit, with its unit: lenFmt(25.4, 2) → "1.000 in" or "25.40 mm" */
  const lenFmt = (mm, d) => (mm === null || mm === undefined || !Number.isFinite(mm) ? '—' : INCH() ? num(mm / 25.4, (d === undefined ? 4 : d) + 1) + ' in' : num(mm, d) + ' mm');
  const lenNum = (mm, d) => (INCH() ? num(mm / 25.4, (d === undefined ? 4 : d) + 1) : num(mm, d));
  const lenUnit = () => (INCH() ? 'in' : 'mm');
  const cplx = (z) => { const tiny = (v) => (Math.abs(v) < 5e-7 ? 0 : v); const re = tiny(z[0]), im = tiny(z[1]); return (re < 0 ? '−' : ' ') + Math.abs(re).toFixed(5) + (im < 0 ? ' − ' : ' + ') + Math.abs(im).toFixed(5) + 'i'; };
  const real = (v) => { const x = Math.abs(v) < 5e-7 ? 0 : v; return (x < 0 ? '−' : ' ') + Math.abs(x).toFixed(5); };
  const vec = (v) => '(' + v.map((x) => real(x).trim()).join(', ') + ')';

  // ───────── engine ─────────
  let engine = self.PTEngineJS;
  async function initWasm() {
    if (!self.PT_WASM_B64) return;
    try {
      const bytes = Uint8Array.from(atob(self.PT_WASM_B64), (ch) => ch.charCodeAt(0));
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex = instance.exports, enc = new TextEncoder(), dec = new TextDecoder();
      const wasm = { name: 'wasm', call(req) {
        const b = enc.encode(JSON.stringify(req)), p = ex.alloc(b.length);
        new Uint8Array(ex.memory.buffer, p, b.length).set(b);
        const q = ex.call_json(p, b.length), len = new DataView(ex.memory.buffer).getUint32(q, true);
        const s = dec.decode(new Uint8Array(ex.memory.buffer, q + 4, len));
        ex.free_result(q);
        return JSON.parse(s);
      } };
      if (wasm.call({ cmd: 'version' }).engine === 'rust') engine = wasm;
    } catch (e) { console.warn('WebAssembly engine unavailable, using the JavaScript engine', e); }
  }
  function call(req) { const r = engine.call(req); if (r && r.error) throw new Error(r.error); return r; }

  // ───────── library defaults ─────────
  const K = (n, k) => ({ Constant: { n, k: k || 0 } }), CAT = (name) => ({ Catalog: { name } });
  const DEF_MATS = {
    'Air': CAT('AIR'), 'N-BK7': CAT('N-BK7'), 'N-SF11': CAT('N-SF11'), 'N-SK16': CAT('N-SK16'), 'N-F2': CAT('N-F2'), 'Fused silica': CAT('SIO2'), 'MgF2': CAT('MGF2'), 'Sapphire': CAT('AL2O3'),
    'Glass n=1.52': K(1.52), 'Polymer n=1.57': K(1.57), 'n=1.46': K(1.46), 'n=1.63': K(1.63), 'n=2.10': K(2.10), 'n=2.35': K(2.35),
    'Silver-like 0.13+3.3i': K(0.13, 3.3), 'Aluminium-like 0.96+6.7i': K(0.96, 6.7), 'Glass n=1.51': K(1.51), 'Cube glass n=1.683': K(1.683), 'Liquid crystal (o) 1.52': K(1.52), 'Liquid crystal (e) 1.73': K(1.73), 'High-Δn LC (o) 1.55': K(1.55), 'High-Δn LC (e) 1.95': K(1.95),
    'Calcite (o)': CAT('CALCITE-O'), 'Calcite (e)': CAT('CALCITE-E'), 'Quartz (o)': CAT('QUARTZ-O'), 'Quartz (e)': CAT('QUARTZ-E'),
  };
  const L = (material, mode, v) => ({ t: 'layer', kind: 'iso', material, mode, v });
  const B = (na, nb, nc, az, mode, v) => ({ t: 'layer', kind: 'biaxial', na, nb, nc, az, mode, v });
  const R = (times, items) => ({ t: 'repeat', times, items });
  const DEF_COATS = {
    'AR quarter-wave MgF2': [L('MgF2', 'qwot', 550)],
    'AR quarter-half-quarter': [L('MgF2', 'qwot', 550), L('n=2.10', 'nm', 131), L('n=1.63', 'qwot', 550)],
    'HR quarter-wave stack': [R(8, [L('n=2.35', 'qwot', 550), L('n=1.46', 'qwot', 550)]), L('n=2.35', 'qwot', 550)],
    'Half mirror (thin metal)': [L('Silver-like 0.13+3.3i', 'nm', 24)],
    'Protected aluminium': [L('n=1.46', 'nm', 188), L('Aluminium-like 0.96+6.7i', 'nm', 120)],
    'Protected silver (tunable)': [L('n=2.35', 'nm', 120), L('n=1.46', 'nm', 60), L('Silver-like 0.13+3.3i', 'nm', 150)],
    'Quarter-wave film at 45°': [B(1.67, 1.57, 1.57, 45, 'nm', 1375)],
    'MacNeille polarizer (HL)⁷H at 45°': [R(7, [L('n=2.35', 'nm', 67.86), L('MgF2', 'nm', 196.8)]), L('n=2.35', 'nm', 67.86)],
    'Liquid-crystal C-plate, 90 µm': [B(1.52, 1.52, 1.70, 0, 'nm', 90000)],
    'Reflective polarizer (240 layers)': [460, 500, 545, 595, 650].map((w) => R(24, [B(1.80, 1.57, 1.57, 0, 'qwot', w), L('Polymer n=1.57', 'qwot', w)])),
  };
  const ROW_DEFAULTS = { kind: 'standard', conic: 0, asph: [], rx: null, kx: 0, poly: [], zern: [], zset: 'fringe', qc: [], normR: null, mesh: null, meshName: '', meshScale: 1, meshCenter: true, ap: 'circular', inner: 0, hx: 0, hy: 0, place: 'axis', g: [0, 0, 0, 0, 0, 0], coating: '', flip: false, mirror: false, stop: false, tx: 0, ty: 0, tz: 0, dx: 0, dy: 0, follow: 'None', cry: '', cryNo: 'Calcite (o)', cryNe: 'Calcite (e)', cryN3: 'n=1.63', cryTheta: 90, cryPhi: 45, cryEuler: [0, 0, 0], cryMode: 'o', cryFrame: 'local', cryRot: 0, cryRotWl: 589.3, reflMode: '', ns: false, nsFront: 'amb', nsBack: 'self', dep: '', depA: 0.5, depB: 0.3, depM: '1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1', depCombine: 'after', depFrame: 'global', depCorr: '', depL: 5, depMu: 0, gr: '', grPeriod: 1, grDepth: 0.3, grFill: 0.5, grAngle: 0, grOrder: 1, grRidge: 'N-BK7', grGroove: '', grN: 10, grTp: 1, grTb: 0, grPh: '', grPhC: '', grPhR: 10, grPhF: 100, grPhW: 550, grPhEff: 'ideal', grProfile: 'lamellar', grBire: false, grNo: 'Liquid crystal (o) 1.52', grNe: 'Liquid crystal (e) 1.73', grAxTh: 90, grAxPh: 0, sc: '', scTis: 0.001, scSide: '', scSigma: 2, scSlope: -2, scRoll: 0.01, scDepol: 0, scRings: 4, scAz: 12, smode: '', st: '', stB: 10, stAng: 0, stR: 10, stP: 2, stDT: 5, stE: 82, stK: 2.77 };
  const row = (name, radius, thickness, material, sd, x) => Object.assign(clone(ROW_DEFAULTS), { name, radius, thickness, material, sd }, x || {});
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const EXAMPLES = {
    'Coated doublet': { wl: 587.6, field: [0, 0], beam: 11, pattern: 'fan_y', nrays: 11, ambient: 'Air', focus: true, rows: [
      row('Crown front', 61.47, 6, 'N-BK7', 12.7, { coating: 'AR quarter-half-quarter' }),
      row('Cemented', -44.64, 2.5, 'N-SF11', 12.7),
      row('Flint back', -129.94, 95, 'Air', 12.7, { coating: 'AR quarter-half-quarter', flip: true }),
      row('Image', null, 0, 'Air', 5)] },
    'Stray light: scatter from a dusty doublet': { wl: 587.6, field: [0, 0], beam: 11, pattern: 'fan_y', nrays: 11, ambient: 'Air', focus: true,
      show: { tab: 'ghost', tip: 'Ghosts: the doublet’s polished front scatters 0.1 % of its light (Harvey model) and its dusty back surface 0.5 % (Lambertian, half of it depolarized). Paths marked ~ carry scattered light: compare their power with the two-reflection ghosts, and see where it lands on the detector.' }, rows: [
      row('Crown front (polished)', 61.47, 6, 'N-BK7', 12.7, { coating: 'AR quarter-half-quarter', sc: 'harvey', scTis: 0.001, scSlope: -2, scRoll: 0.01, scRings: 4, scAz: 12 }),
      row('Cemented', -44.64, 2.5, 'N-SF11', 12.7),
      row('Flint back (dusty)', -129.94, 95, 'Air', 12.7, { coating: 'AR quarter-half-quarter', flip: true, sc: 'lambertian', scTis: 0.005, scSide: 'transmit', scDepol: 0.5, scRings: 4, scAz: 12 }),
      row('Image', null, 0, 'Air', 12)] },
    'Freeform: Q-con singlet at f/2': { wl: 587.6, field: [0, 0], beam: 12.5, pattern: 'fan_y', nrays: 11, ambient: 'Air', focus: true,
      show: { tab: 'opt', tip: 'Optimize: the front of this f/2 singlet is a Forbes Q-con asphere (a₀…a₂ found by the optimiser; Lens → surface 1 shows them). Clear the coefficients and re-run with Freeform terms 1-3 ticked to watch the spherical aberration vanish, or switch the surface to a Zernike freeform.' }, rows: [
      row('Q-con front', 51.5, 8, 'N-BK7', 14, { kind: 'qcon', qc: [-0.021295838, -0.00020411772, -0.0000023806957], normR: 14 }),
      row('Flat back', null, 94.377759, 'Air', 14),
      row('Image', null, 0, 'Air', 4)] },
    'Fibre coupling: asphere into SMF-28 at 1550 nm': { wl: 1550, field: [0, 0], beam: 2, pattern: 'fan_y', nrays: 11, ambient: 'Air',
      show: { tab: 'ana', ana: 'fiber', tip: 'Analysis → Fibre coupling: a 2 mm (1/e² diameter) collimated beam focused by an uncoated N-BK7 asphere into a 10.4 µm mode-field fibre. About 92 % couples; nearly all of the loss is the two Fresnel reflections. Try an offset of 2 µm, a PM fibre, or Gaussian beam for the beam waist.' }, rows: [
      row('Asphere', 5.2568465, 3, 'N-BK7', 3, { conic: -0.66139197, asph: [8.9888599e-5, 6.5182399e-7] }),
      row('Flat back', null, 8.5008755, 'Air', 3),
      row('Fibre face', null, 0, 'Air', 0.5)] },
    'Eye box: 4× Kepler telescope seen by an eye': { wl: 587.6, wls: [587.6, 486.1, 656.3], field: [0, 0], fields: [[0, 0], [0, 1], [0, 2]], beam: 10, pattern: 'fan_y', nrays: 9, ambient: 'Air',
      src: { kind: 'collimated', pos: [0, 0, -50], aim: 5, csv: '', fill: 'stop' }, show: { tab: 'ana', ana: 'eyebox', tip: 'Analysis → Eye box: a Navarro eye looks through the telescope from 49 positions. The eyepiece\'s spherical aberration makes the image wander as the eye moves (pupil swim) and blurs the edge of the field; the eye\'s 4 mm pupil sees only part of the 5 mm exit beam.' }, rows: [
      row('Objective front', 61.47, 6, 'N-BK7', 12.7, { stop: true }),
      row('Objective cement', -44.64, 2.5, 'N-SF11', 12.7),
      row('Objective back', -129.94, 140.6, 'Air', 12.7),
      row('Eyepiece flint', 32.49, 0.8, 'N-SF11', 7),
      row('Eyepiece cement', 11.16, 5, 'N-BK7', 7),
      row('Eyepiece back', -15.37, 35.21, 'Air', 7),
      row('Eye position (exit pupil)', null, 0, 'Air', 10)] },
    'Hybrid achromat: refractive + diffractive': { wl: 587.6, wls: [587.6, 486.1, 656.3], field: [0, 0], fields: [[0, 0], [0, 2]], beam: 12, pattern: 'fan_y', nrays: 11, ambient: 'Air', focus: true,
      show: { tab: 'ana', ana: 'field', tip: 'Analysis → Field curvature: one N-BK7 element with a diffractive surface on its flat side. The diffractive part has an Abbe number of −3.45, so a weak one cancels the glass\'s colour (blue and red now focus together). Set the phase profile to None to see the singlet\'s colour come back.' }, rows: [
      row('Refractive front', 54.4615, 4, 'N-BK7', 12.5, { stop: true }),
      row('Diffractive back (Binary 2)', null, 95, 'Air', 12.5, { gr: 'ideal', grOrder: 1, grPh: 'radial', grPhC: '-426.6807', grPhR: 12.5, grPhW: 587.6, grPhEff: 'kinoform' }),
      row('Image', null, 0, 'Air', 5)] },
    'Metalens: hyperbolic phase, f = 20 mm': { wl: 550, wls: [550, 500, 600], field: [0, 0], fields: [[0, 0], [0, 5]], beam: 4, pattern: 'fan_y', nrays: 11, ambient: 'Air',
      show: { tab: 'spots', tip: 'Spots: a flat metasurface with the perfect-lens phase focuses 550 nm to a point on axis, but its strong dispersion (focal length ∝ 1/λ) smears 500 and 600 nm, and coma grows off axis.' }, rows: [
      row('Glass substrate', null, 0.5, 'N-BK7', 5),
      row('Metasurface (hyperbolic phase)', null, 20, 'Air', 5, { gr: 'ideal', grOrder: 1, grPh: 'hyperbolic', grPhF: 20, grPhW: 550, stop: true }),
      row('Focal plane', null, 0, 'Air', 2)] },
    'Partial coherence: bars near the resolution limit (achromat, f/7.5)': { wl: 550, wls: [550], field: [0, 0], beam: 8, pattern: 'fan_y', nrays: 11, ambient: 'Air', focus: true,
      show: { tab: 'ana', ana: 'pcoh', tip: 'Analysis → Partially coherent imaging: a bar target at twice the coherent resolution limit, imaged by an f/7.5 achromat under Köhler illumination with σ = 0.5. Try σ = 0 (coherent: sharp, with ringing, nothing beyond NA/λ) and σ = 1 (bars resolved out to 2NA/λ, lower contrast), an annular or dipole source, or the edge object. The right-hand chart is the contrast of the bars against their frequency.' }, rows: [
      row('Crown', 61.47, 6, 'N-BK7', 12.7, { stop: true, coating: 'AR quarter-wave MgF2' }),
      row('Cement', -44.64, 2.5, 'N-SF11', 12.7),
      row('Flint back', -129.94, 95, 'Air', 12.7, { coating: 'AR quarter-wave MgF2' }),
      row('Image', null, 0, 'Air', 2)] },
    'Ultrafast: 25 fs pulse focused by a singlet (pulse front and chirp)': { wl: 800, wls: [800], field: [0, 0], beam: 6.5, pattern: 'fan_y', nrays: 11, ambient: 'Air',
      show: { tab: 'ana', ana: 'pulse', tip: 'Analysis → Ultrafast pulse: a 25 fs, 800 nm pulse focused by a plano-convex N-BK7 lens (f = 101 mm, f/7.8, image surface at best focus). The 4 mm of glass adds about 180 fs² of GDD, and the lens delays the centre of the pulse front by about 22 fs relative to the rim (Bor\'s pulse-front delay), so the focused pulse is longer than the input. Press “Pre-chirp by −GDD”: the chirp is compensated, but the pulse-front delay is not — that needs an achromatic (or reflective) focusing optic.' }, rows: [
      row('Plano-convex lens', 51.68, 4, 'N-BK7', 12.7, { stop: true }),
      row('Flat side', null, 98.30, 'Air', 12.7),
      row('Focus', null, 0, 'Air', 2)] },
    'LED spotlight: freeform lens for a uniform disk (inverse design)': { wl: 550, wls: [550], field: [0, 0], beam: 2, pattern: 'fan_y', nrays: 9, ambient: 'Air',
      nsc: { on: true, rays: 20000, seed: 1, paths: 120, sources: [{ kind: 'lambertian', pos: [0, 0, -5], dir: [0, 0, 1], radius: 0.0001, cone: 40, power: 1 }], detectors: [{ row: 2, nx: 64 }], show: 'lux', log: false, maxHits: 60, maxScatter: 0,
        ill: { kind: 'lens', glass: 'N-BK7', src: 'lambertian', maxA: 40, dist: 500, R: 150, prof: 'uniform', sigma: 60, inner: 50, ri: 5, vtx: 10, open: true } },
      show: { tab: 'lens', view: [0, Math.PI / 2], tip: 'Lens → Non-sequential: an N-BK7 lens designed by Polartrace’s inverse illumination solver. The LED sits at the centre of the inner spherical face, so only the freeform outer face bends the light; it maps the Lambertian ±40° cone onto a uniform 300 mm disk 500 mm away (illuminance map: flat to the Monte Carlo noise, sharp edge). Open “Design an illumination optic…” above the sources to try a Gaussian spot, a ring or an aluminium reflector, then “Use this design”.' }, rows: [
      row('Inner face (sphere about the source)', -5, 5, 'N-BK7', 3.278217),
      row('Freeform outer face', -4.865563551759136, 490, 'Air', 5.132355, { conic: -1, asph: [-5.130619209173128e-4, -2.3012969727506522e-4, 5.124517503113543e-5, -6.913385161551359e-6, 5.377759273141201e-7, -2.4362480298550342e-8, 5.946923109346949e-10, -6.096522943940294e-12] }),
      row('Target', null, 0, 'Air', 195)] },
    'Uncoated asphere': { wl: 550, field: [0, 0], beam: 10, pattern: 'fan_y', nrays: 11, ambient: 'Air', focus: true, rows: [
      row('Asphere', 14.2, 9, 'Glass n=1.52', 11.5, { conic: -0.62, a4: 4e-6 }),
      row('Flat back', null, 20, 'Air', 11.5),
      row('Image', null, 0, 'Air', 4)] },
    'Parabolic mirror': { wl: 550, field: [0, 0], beam: 38, pattern: 'fan_y', nrays: 11, ambient: 'Air', rows: [
      row('Paraboloid', -160, -80, 'Glass n=1.52', 40, { conic: -1, mirror: true, coating: 'Protected aluminium' }),
      row('Focus', null, 0, 'Air', 5)] },
    'Doublet with fold mirror': { wl: 550, field: [0, 0], beam: 10, pattern: 'cross', nrays: 7, ambient: 'Air', pol: { kind: 'lin', angle: 45 }, rows: [
      row('Crown front', 61.47, 6, 'N-BK7', 12.7, { coating: 'AR quarter-half-quarter' }),
      row('Cemented', -44.64, 2.5, 'N-SF11', 12.7),
      row('Flint back', -129.94, 60, 'Air', 12.7, { coating: 'AR quarter-half-quarter', flip: true }),
      row('Fold mirror', null, -55.79, 'Glass n=1.52', 14, { mirror: true, tx: 45, follow: 'Fold', coating: 'Protected aluminium' }),
      row('Image', null, 0, 'Air', 5)] },
    'Right-angle prism (TIR)': { wl: 632.8, field: [0, 0], beam: 4, pattern: 'cross', nrays: 5, ambient: 'Air', pol: { kind: 'lin', angle: 45 }, rows: [
      row('Entrance face', null, 10, 'N-BK7', 10),
      row('Hypotenuse (TIR)', null, -10, 'Air', 14, { tx: 45, follow: 'Fold' }),
      row('Exit face', null, -15, 'Air', 10),
      row('Detector', null, 0, 'Air', 8)] },
    'Calcite beam displacer': { wl: 632.8, field: [0, 0], beam: 1, pattern: 'fan_y', nrays: 3, ambient: 'Air', pol: { kind: 'lin', angle: 45 }, rows: [
      row('Calcite (axis 45° in y–z)', null, 10, 'Calcite (o)', 6, { cry: 'uniaxial', cryNo: 'Calcite (o)', cryNe: 'Calcite (e)', cryTheta: 45, cryPhi: 90, cryMode: 'e' }),
      row('Calcite exit', null, 10, 'Air', 6),
      row('Detector', null, 0, 'Air', 8)] },
    'Quartz quarter-wave plate': { wl: 632.8, field: [0, 0], beam: 2, pattern: 'fan_y', nrays: 3, ambient: 'Air', pol: { kind: 'lin', angle: 0 }, rows: [
      row('Quartz plate (axis at 45°)', null, 0.01749, 'Quartz (o)', 6, { cry: 'uniaxial', cryNo: 'Quartz (o)', cryNe: 'Quartz (e)', cryTheta: 90, cryPhi: 45, cryMode: 'o' }),
      row('Back face', null, 10, 'Air', 6),
      row('Detector', null, 0, 'Air', 8)] },
    'Glan-Taylor polarizer': { wl: 632.8, field: [0, 0], beam: 2, pattern: 'fan_y', nrays: 3, ambient: 'Air', pol: { kind: 'lin', angle: 45 }, show: { tab: 'ghost', ghost: 'split', tip: 'Ghosts → polarization ray splitting: the e-ray crosses the gap, the o-ray totally reflects and leaves through the side face.' }, rows: [
      row('Calcite prism 1 (axis ∥ y)', null, 8, 'Calcite (o)', 6, { cry: 'uniaxial', cryNo: 'Calcite (o)', cryNe: 'Calcite (e)', cryTheta: 90, cryPhi: 90, cryFrame: 'global', cryMode: 'e' }),
      row('Hypotenuse → air gap', null, 0.02, 'Air', 9, { tx: 38.5 }),
      row('Air gap → prism 2', null, 8, 'Calcite (o)', 9, { tx: 38.5, cry: 'uniaxial', cryNo: 'Calcite (o)', cryNe: 'Calcite (e)', cryTheta: 90, cryPhi: 90, cryFrame: 'global', cryMode: 'e' }),
      row('Exit face', null, 10, 'Air', 6),
      row('Side face (rejected o-ray exits)', null, 0, 'Air', null, { ns: true, nsFront: 'row:0', nsBack: 'self', place: 'global', g: [0, 6, 4, -90, 0, 0], ap: 'rect', hx: 6, hy: 5 }),
      row('Detector', null, 0, 'Air', 8)] },
    'Wollaston prism': { wl: 632.8, field: [0, 0], beam: 1.5, pattern: 'fan_y', nrays: 3, ambient: 'Air', pol: { kind: 'lin', angle: 45 }, show: { tab: 'pol', pol: 'bire', tip: 'Polarization → ray doubling: the two orthogonally polarized beams separate by 7.1°.' }, rows: [
      row('Calcite wedge 1 (axis ∥ y)', null, 5, 'Calcite (o)', 8, { cry: 'uniaxial', cryNo: 'Calcite (o)', cryNe: 'Calcite (e)', cryTheta: 90, cryPhi: 90, cryFrame: 'global', cryMode: 'o' }),
      row('Cemented 20° (axis ∥ x)', null, 5, 'Calcite (o)', 12, { tx: 20, cry: 'uniaxial', cryNo: 'Calcite (o)', cryNe: 'Calcite (e)', cryTheta: 90, cryPhi: 0, cryFrame: 'global', cryMode: 'e' }),
      row('Exit face', null, 40, 'Air', 12),
      row('Detector', null, 0, 'Air', 12)] },
    'Quartz 90° rotator (optical activity)': { wl: 589.3, field: [0, 0], beam: 2, pattern: 'fan_y', nrays: 3, ambient: 'Air', pol: { kind: 'lin', angle: 0 }, show: { tab: 'pol', pol: 'sphere', tip: 'Polarization → Poincaré sphere: optical activity swings linear states a quarter of the way around the equator (90°).' }, rows: [
      row('Z-cut right-handed quartz', null, 4.1436, 'Quartz (o)', 6, { cry: 'uniaxial', cryNo: 'Quartz (o)', cryNe: 'Quartz (e)', cryTheta: 0, cryPhi: 0, cryMode: 'slow', cryRot: 21.72, cryRotWl: 589.3 }),
      row('Back face', null, 10, 'Air', 6),
      row('Detector', null, 0, 'Air', 8)] },
    'Depolarizing mirror (Mueller PSF)': { wl: 550, field: [0, 0], beam: 30, pattern: 'cross', nrays: 7, ambient: 'Air', pol: { kind: 'lin', angle: 45 }, show: { tab: 'pol', pol: 'depol', tip: 'Polarization → depolarization of one ray: the Mueller matrix split into Jones components and traced exactly.' }, rows: [
      row('Paraboloid, partly depolarizing', -160, -80, 'Glass n=1.52', 40, { conic: -1, mirror: true, coating: 'Protected aluminium', dep: 'partial', depA: 0.7, depB: 0.5, depCombine: 'after', depFrame: 'global' }),
      row('Focus', null, 0, 'Air', 5)] },
    'Partially correlated diffuser (Mueller PSF)': { wl: 550, field: [0, 0], beam: 30, pattern: 'cross', nrays: 7, ambient: 'Air', pol: { kind: 'lin', angle: 45 }, show: { tab: 'pol', pol: 'mpsf', pn: 21, tip: 'Polarization → Mueller PSF: a specular core with a depolarized halo from the partially correlated diffuse reflection.' }, rows: [
      row('Paraboloid, partly coherent diffuse reflection', -160, -80, 'Glass n=1.52', 40, { conic: -1, mirror: true, coating: 'Protected aluminium', dep: 'partial', depA: 0.7, depB: 0.5, depCombine: 'after', depFrame: 'global', depCorr: 'partial', depL: 6, depMu: 0.6 }),
      row('Focus', null, 0, 'Air', 5)] },
    'Cooke triplet, three fields': { wl: 587.6, wls: [587.6, 486.1, 656.3], field: [0, 0], fields: [[0, 0], [0, 14], [0, 20]], beam: 5, pattern: 'fan_y', nrays: 7, ambient: 'Air', focus: true, best: true,
      src: { kind: 'collimated', pos: [0, 0, -100], aim: 5, csv: '', fill: 'stop' }, show: { tab: 'ana', ana: 'fan', tip: 'Analysis → ray fans: the classic Cooke triplet balance of spherical aberration, coma and colour. Try MTF and Field curvature too.' }, rows: [
      row('L1 front', 21.32991, 4.09412, 'N-SK16', 10.5, { coating: 'AR quarter-wave MgF2' }),
      row('L1 back', -240.29373, 6.04769, 'Air', 10.5, { coating: 'AR quarter-wave MgF2', flip: true }),
      row('L2 front', -20.10155, 0.99997, 'N-F2', 7.5, { coating: 'AR quarter-wave MgF2' }),
      row('L2 back (stop)', 20.08471, 4.61391, 'Air', 3.8, { stop: true, coating: 'AR quarter-wave MgF2', flip: true }),
      row('L3 front', 90.76568, 3.96190, 'N-SK16', 9, { coating: 'AR quarter-wave MgF2' }),
      row('L3 back', -17.82695, 40.65291, 'Air', 9, { coating: 'AR quarter-wave MgF2', flip: true }),
      row('Image', null, 0, 'Air', 25)] },
    'Camera: Cooke triplet on a 3.45 µm sensor (polarization camera)': { wl: 587.6, wls: [587.6], field: [0, 0], fields: [[0, 0], [0, 14]], beam: 5, pattern: 'fan_y', nrays: 7, ambient: 'Air', focus: true, best: true, pol: { kind: 'lin', angle: 30 },
      src: { kind: 'collimated', pos: [0, 0, -100], aim: 5, csv: '', fill: 'stop' }, show: { tab: 'ana', ana: 'sensor', tip: 'Analysis → Camera sensor: a Siemens star imaged by the Cooke triplet onto 3.45 µm pixels (12 bits, 10 000 e⁻ full well, 2.5 e⁻ read noise). The optics resolve finer detail than the pixels sample (compare the two cut-off tiles), so the star\'s centre aliases. Turn on the polarization camera: the light is linearly polarized at 30° (Rays → Input), and the 2 × 2 micro-polarizer super-pixels recover it except where the image is dark and noisy. Try a lower irradiance or exposure to see shot noise take over.' }, rows: [
      row('L1 front', 21.32991, 4.09412, 'N-SK16', 10.5, { coating: 'AR quarter-wave MgF2' }),
      row('L1 back', -240.29373, 6.04769, 'Air', 10.5, { coating: 'AR quarter-wave MgF2', flip: true }),
      row('L2 front', -20.10155, 0.99997, 'N-F2', 7.5, { coating: 'AR quarter-wave MgF2' }),
      row('L2 back (stop)', 20.08471, 4.61391, 'Air', 3.8, { stop: true, coating: 'AR quarter-wave MgF2', flip: true }),
      row('L3 front', 90.76568, 3.96190, 'N-SK16', 9, { coating: 'AR quarter-wave MgF2' }),
      row('L3 back', -17.82695, 40.65291, 'Air', 9, { coating: 'AR quarter-wave MgF2', flip: true }),
      row('Image', null, 0, 'Air', 25)] },
    'STOP: f/4 primary mirror on a three-point mount (trefoil sag)': { wl: 632.8, wls: [632.8], field: [0, 0], fields: [[0, 0], [0, 0.1], [0, 0.2]], beam: 50, pattern: 'fan_y', nrays: 9, ambient: 'Air',
      show: { tab: 'ana', ana: 'stop', stop: { row: 0, z: '0, 0, 0, 0.02, 0, 0, 0, 0, 0, 0.04', dx: 0, dy: 0, dz: 0, tx: 0, ty: 0, temp: null, fit: null }, tip: 'Analysis → STOP: a 100 mm f/4 paraboloidal primary. The load case is the typical gravity sag of a three-point mount from a structural FEA: 40 nm of trefoil (Fringe Z10) and 20 nm of power (Z4) on the surface. A mirror doubles it in the wavefront: about λ/12 rms and a visible drop in Strehl, and the power shifts the best focus. Load your own FEA nodes (x, y, dz) to fit them, add a decentre or tilt of the mirror, or soak the design hot or cold; “Apply to the design” keeps the deformation for every other analysis.' }, rows: [
      row('Primary mirror (paraboloid)', -800, -400, 'Aluminium-like 0.96+6.7i', 50, { conic: -1, mirror: true, stop: true }),
      row('Focus', null, 0, 'Air', 5)] },
    'Stock lens: replace a custom achromat by a catalogue lens': { wl: 587.6, wls: [486.1, 587.6, 656.3], field: [0, 0], fields: [[0, 0], [0, 1], [0, 2]], beam: 8, pattern: 'fan_y', nrays: 9, ambient: 'Air',
      show: { tab: 'ana', ana: 'stock', sk: { el: 0, tol: 0.25, maxc: 5, iters: 10, dmax: 1.5, etol: 0.05 }, tip: 'Analysis → Stock-lens matching: a custom f ≈ 104 mm cemented achromat (25.4 mm) at f/6.5, three colours and three fields. The matcher tries the catalogue lenses of nearby focal length in both orientations, re-optimises the air spaces for RMS spot with the focal length held, and ranks them. The stock f = 100 mm achromat the right way round matches the custom design (its focal length is about 4 % shorter, see the EFL column, which also shrinks the spot a little); the reversed one and the singlets are far worse because of colour. “Use” puts the chosen lens into the design.' }, rows: [
      row('Entrance (stop)', null, 5, 'Air', 4.2, { stop: true }),
      row('Crown', 63.86, 4.63, 'N-BK7', 12.7, { coating: 'AR quarter-wave MgF2' }),
      row('Cemented', -60.76, 1.5, 'N-SF11', 12.7),
      row('Flint back', -131.1, 96, 'Air', 12.7, { coating: 'AR quarter-wave MgF2', flip: true }),
      row('Image', null, 0, 'Air', 6)] },
    'Material database: achromat in OHARA S-BSL7 / S-TIM2': { wl: 587.6, wls: [587.6, 486.1, 656.3], field: [0, 0], fields: [[0, 0], [0, 1.05], [0, 1.5]], beam: 10, pattern: 'fan_y', nrays: 9, ambient: 'Air',
      extraMats: { 'S-BSL7 (OHARA)': { RiiDb: { page: 'specs/OHARA-optical/S-BSL7' } }, 'S-TIM2 (OHARA)': { RiiDb: { page: 'specs/OHARA-optical/S-TIM2' } } },
      show: { tab: 'mat', tip: 'Materials: both glasses come from the embedded refractiveindex.info database (3 576 pages: glasses of every supplier, crystals, metals, liquids, polymers), with the supplier’s dispersion formula and absorption. Search it under Material database and add any page to a design. The lens itself is a 120 mm f/6 achromat found by Assistant → Start a design, with the glasses swapped and the curvatures re-optimised.' }, rows: [
      row('Crown front (stop)', 71.803, 3.323, 'S-BSL7 (OHARA)', 10.12, { stop: true, coating: 'AR quarter-wave MgF2' }),
      row('Cemented', -46.379, 1.0, 'S-TIM2 (OHARA)', 10.79),
      row('Flint back', -181.978, 117.788, 'Air', 10.78, { coating: 'AR quarter-wave MgF2', flip: true }),
      row('Image', null, 0, 'Air', 4)] },
    'Cylindrical lens, three colours': { wl: 587.6, wls: [486.1, 587.6, 656.3], field: [0, 0], beam: 9, pattern: 'cross', nrays: 9, ambient: 'Air', focus: true, rows: [
      row('Cylinder (power in y)', 60, 6, 'N-BK7', 12, { kind: 'biconic', ap: 'rect', hx: 12, hy: 10, coating: 'AR quarter-wave MgF2' }),
      row('Flat back', null, 100, 'Air', 12, { ap: 'rect', hx: 12, hy: 10 }),
      row('Image', null, 0, 'Air', null, { ap: 'rect', hx: 12, hy: 6 })] },
    'Point source and singlet': { wl: 587.6, field: [0, 0], beam: 8, pattern: 'fan_y', nrays: 11, ambient: 'Air', focus: true, src: { kind: 'point', pos: [0, 2, -120], aim: 8, csv: '' }, rows: [
      row('Front', 40, 6, 'N-BK7', 11, { coating: 'AR quarter-wave MgF2' }),
      row('Back', -40, 50, 'Air', 11, { coating: 'AR quarter-wave MgF2', flip: true }),
      row('Image', null, 0, 'Air', 8)] },
    'Off-axis freeform mirror': { wl: 550, field: [0, 0], beam: 12, pattern: 'cross', nrays: 9, ambient: 'Air', rows: [
      row('Freeform mirror', null, -98, 'Glass n=1.52', null, { kind: 'polynomial', poly: [[2, 0, -0.0025], [0, 2, -0.0025], [0, 3, 2e-6]], mirror: true, coating: 'Protected aluminium', ap: 'ellipse', hx: 16, hy: 20, place: 'global', g: [0, 0, 20, 8, 0, 0], follow: 'Fold' }),
      row('Detector', null, 0, 'Air', null, { ap: 'rect', hx: 4, hy: 4 })] },
    'Pancake fold (demo)': { wl: 550, field: [0, 8], beam: 7, pattern: 'fan_y', nrays: 7, ambient: 'Polymer n=1.57', pol: { kind: 'rcp', angle: 0 }, show: { tab: 'pol', pol: 'sphere', tip: 'Polarization → Poincaré sphere: the state winds around the sphere through three passes of the folded VR path.' }, rows: [
      row('Half mirror, pass', 60, 6, 'Polymer n=1.57', 14, { coating: 'Half mirror (thin metal)' }),
      row('QWP, pass 1', null, 1, 'Polymer n=1.57', 14, { coating: 'Quarter-wave film at 45°' }),
      row('Reflective polarizer, reflect', null, -1, 'Air', 14, { coating: 'Reflective polarizer (240 layers)', mirror: true }),
      row('QWP, pass 2', null, -6, 'Polymer n=1.57', 14, { coating: 'Quarter-wave film at 45°' }),
      row('Half mirror, reflect', 60, 6, 'Polymer n=1.57', 14, { coating: 'Half mirror (thin metal)', mirror: true }),
      row('QWP, pass 3', null, 1, 'Polymer n=1.57', 14, { coating: 'Quarter-wave film at 45°' }),
      row('Reflective polarizer, pass', null, 18, 'Air', 14, { coating: 'Reflective polarizer (240 layers)' }),
      row('Eye plane', null, 0, 'Air', 12)] },
    'Stress birefringence: edge-clamped window': { wl: 633, field: [0, 0], beam: 24, pattern: 'cross', nrays: 9, ambient: 'Air', pol: { kind: 'lin', angle: 0 },
      show: { tab: 'pol', pol: 'scalar', metric: 'retardance_deg', n: 31, tip: 'Polarization → pupil map of retardance: a 20 mm N-BK7 window whose mount squeezes its edge (radial stress birefringence, 20 nm/cm at the 25 mm edge, growing as r²) retards the edge of the beam by about 21° (37 nm), with the fast axis tangential. Switch to the Jones pupil to see the cross-polarized cloverleaf a polariscope shows.' }, rows: [
      row('Window front (stressed)', null, 20, 'N-BK7', 25, { st: 'radial', stB: 20, stR: 25, stP: 2 }),
      row('Window back', null, 30, 'Air', 25),
      row('Detector', null, 0, 'Air', 26)] },
    'Image simulation: Cassegrain between crossed polarizers': { wl: 550, field: [0, 0], beam: 28, pattern: 'cross', nrays: 9, ambient: 'Air', focus: true, pol: { kind: 'lin', angle: 0 },
      show: { tab: 'pol', pol: 'isim', pn: 31, isim: { isScene: 'bars', isPeriod: 0, isPerAiry: 6, isAngle: 0, isAn: 'lin90', isShow: 'pair', isScale: 'each', isCrop: 48, m: 128 }, tip: 'Polarization → Image simulation: a bar target imaged by the aluminium Cassegrain between crossed polarizers (x in, y analyzer). The faint light that leaks through (left) is the target blurred by the four-lobed cross-polarized PSF instead of the normal one, so it is smoother and shaped differently from the bars. The ideal non-polarizing system (right) passes nothing. Set the analyzer to "No analyzer" to compare the normal image with the aberration-free one, or show the Stokes images.' }, rows: [
      row('Primary (paraboloid)', -200, -60, 'Aluminium-like 0.96+6.7i', 30, { conic: -1, mirror: true, coating: 'Protected aluminium' }),
      row('Secondary (hyperboloid)', -106.667, 160, 'Aluminium-like 0.96+6.7i', 12, { conic: -2.7778, mirror: true, coating: 'Protected aluminium' }),
      row('Focus', null, 0, 'Air', 4)] },
    'Maltese cross: fast uncoated condenser': { wl: 550, field: [0, 0], beam: 18, pattern: 'cross', nrays: 9, ambient: 'Air', focus: true, pol: { kind: 'lin', angle: 0 },
      show: { tab: 'pol', pol: 'jones', part: 'amp', pn: 61, scale: 'each', tip: 'Polarization → Jones pupil (each element scaled to itself): the cross-polarized elements Jₓᵧ and Jᵧₓ form the four-leaf "Maltese cross" an uncoated f/0.9 condenser shows between crossed polarizers.' }, rows: [
      row('Plano side', null, 12, 'N-SF11', 22),
      row('Aspheric convex', -45, 0.5, 'Air', 22, { conic: -3.15 }),
      row('Aspheric convex', 45, 12, 'N-SF11', 22, { conic: -3.15 }),
      row('Plano side', null, 12, 'Air', 22),
      row('Focus', null, 0, 'Air', 3)] },
    'Telephoto zoom: three configurations': { wl: 587.6, wls: [587.6], field: [0, 0], fields: [[0, 0], [0, 1]], beam: 4, pattern: 'fan_y', nrays: 7, ambient: 'Air', pol: { kind: 'unpol', angle: 0 },
      show: { tab: 'lens', tip: 'Lens → Configs: three zoom positions of a two-group telephoto (EFL 285, 159 and 104 mm). The faint dashed lines are the other positions; pick one in the header, or press Compare configurations.' },
      mc: { params: [{ uid: 'zg1', key: 'thickness' }, { uid: 'zg2', key: 'thickness' }], active: 1, overlay: true, configs: [
        { name: 'Tele', values: [33, 111.324] }, { name: 'Mid', values: [38, 47.337] }, { name: 'Wide', values: [44, 19.878] }] },
      rows: [
      row('G1 front', 31, 5, 'N-BK7', 9, { coating: 'AR quarter-wave MgF2' }),
      row('G1 rear', null, 38, 'Air', 9, { uid: 'zg1', coating: 'AR quarter-wave MgF2' }),
      row('G2 front', -15.5, 2.5, 'N-BK7', 6, { coating: 'AR quarter-wave MgF2' }),
      row('G2 rear', null, 47.337, 'Air', 6, { uid: 'zg2', coating: 'AR quarter-wave MgF2' }),
      row('Image', null, 0, 'Air', 6)] },
    'Cassegrain telescope (aluminium mirrors)': { wl: 550, field: [0, 0], beam: 28, pattern: 'cross', nrays: 9, ambient: 'Air', focus: true, pol: { kind: 'lin', angle: 0 },
      show: { tab: 'pol', pol: 'arm', part: 'amp', pn: 41, scale: 'each', tip: 'Polarization → amplitude response matrix: the metal mirrors leak light into the crossed polarization in a four-lobed clover pattern around the focus.' }, rows: [
      row('Primary (paraboloid)', -200, -60, 'Aluminium-like 0.96+6.7i', 30, { conic: -1, mirror: true, coating: 'Protected aluminium' }),
      row('Secondary (hyperboloid)', -106.667, 160, 'Aluminium-like 0.96+6.7i', 12, { conic: -2.7778, mirror: true, coating: 'Protected aluminium' }),
      row('Focus', null, 0, 'Air', 4)] },
    'Fold mirror: tune the overcoat to cancel retardance': { wl: 633, field: [0, 0], fields: [[0, 0], [0, 3], [3, 0], [0, -3], [-3, 0]], beam: 10, pattern: 'cross', nrays: 7, ambient: 'Air', pol: { kind: 'lin', angle: 45 },
      opt: { vars: {}, cvars: { 'Protected silver (tunable)|0': { min: 0 }, 'Protected silver (tunable)|1': { min: 0 } }, spot: 0, efl: { on: false, value: 100, weight: 10 }, track: { on: false, value: 100, weight: 5 }, n: 5, iters: 30, ignoreAp: true,
        ret: { on: true, value: 0, weight: 1 }, dia: { on: false, value: 0, weight: 20 }, leak: { on: false, value: 0, weight: 100 }, tmin: { on: false, value: 1, weight: 10 } },
      show: { tab: 'opt', tip: 'Optimize → press Optimize: the two dielectric layers over the silver are tuned until the 45° fold has almost no retardance (about 30° → 0.3° RMS over the beam). Compare Polarization → Across the field before and after.' }, rows: [
      row('Silver fold, two-layer overcoat', null, -50, 'Silver-like 0.13+3.3i', null, { mirror: true, tx: 45, follow: 'Fold', ap: 'rect', hx: 20, hy: 30, coating: 'Protected silver (tunable)' }),
      row('Detector', null, 0, 'Air', 20)] },
    'Grating spectrometer (600 lines/mm, RCWA)': { wl: 550, wls: [550, 500, 600], field: [0, 0], beam: 5, pattern: 'fan_y', nrays: 7, ambient: 'Air', focus: true, pol: { kind: 'unpol', angle: 0 },
      show: { tab: 'lens', tip: 'Lens: the grating sends 500, 550 and 600 nm along different first-order angles and the camera lens spreads them across the detector (Spots: the spectrum). Gratings tab → Grating: Surface 1, scan the wavelength to see the TE and TM efficiencies.' }, rows: [
      row('Grating (600 l/mm, order +1)', null, 3, 'N-BK7', 12, { gr: 'rcwa', grPeriod: 1.6667, grDepth: 0.6, grFill: 0.5, grAngle: 90, grOrder: 1, grRidge: 'N-BK7', grN: 10 }),
      row('Back of the grating plate', null, 25, 'Air', 12),
      row('Camera lens front', 51.7, 5, 'N-BK7', 12, { dy: 9.4, tx: -19.27, follow: 'Tilt', coating: 'AR quarter-wave MgF2' }),
      row('Camera lens back', -51.7, 48, 'Air', 12, { coating: 'AR quarter-wave MgF2' }),
      row('Detector', null, 0, 'Air', 12)] },
    'Wire-grid polarizer in a fast cone': { wl: 550, field: [0, 0], beam: 16, pattern: 'cross', nrays: 9, ambient: 'Air', focus: true, pol: { kind: 'lin', angle: 0 },
      show: { tab: 'pol', pol: 'jones', part: 'amp', pn: 31, scale: 'each', tip: 'Polarization → Jones pupil, each element to its own scale: an aluminium wire grid (140 nm period, solved by RCWA) in an f/1 cone passes x and blocks y on axis, but toward the edge of the pupil the leak Jᵧᵧ and the cross terms grow in a four-fold pattern. The Gratings tab shows the same grid against angle.' }, rows: [
      row('Plano side', null, 12, 'N-SF11', 22, { coating: 'AR quarter-wave MgF2' }),
      row('Aspheric convex', -45, 0.5, 'Air', 22, { conic: -3.15, coating: 'AR quarter-wave MgF2' }),
      row('Aspheric convex', 45, 12, 'N-SF11', 22, { conic: -3.15, coating: 'AR quarter-wave MgF2' }),
      row('Plano side', null, 6, 'Air', 22, { coating: 'AR quarter-wave MgF2' }),
      row('Wire grid (Al on glass)', null, 1.1, 'N-BK7', 15, { gr: 'rcwa', grPeriod: 0.14, grDepth: 0.15, grFill: 0.5, grAngle: 0, grOrder: 0, grRidge: 'Aluminium-like 0.96+6.7i', grN: 10 }),
      row('Back of the plate', null, 10, 'Air', 15, { coating: 'AR quarter-wave MgF2' }),
      row('Focus', null, 0, 'Air', 3)] },
    'Liquid-crystal polarization grating: circular beam splitter': { wl: 550, wls: [550], field: [0, 0], beam: 4, pattern: 'cross', nrays: 7, ambient: 'Air', pol: { kind: 'rcp', angle: 0 },
      show: { tab: 'grat', grat: { src: 'row:0', basis: 'circ', scan: 'wl', from: 400, to: 800, steps: 41, side: 't', log: false }, tip: 'Gratings tab (grating: Surface 1, circular): a half-wave liquid-crystal polarization grating (Δn = 0.21, 1.31 µm thick, 2.5 µm period) sends nearly all of one circular polarization into order −1 and the other into +1 at 550 nm, with almost no zero order. The Lens tab traces order −1 for right-circular input; switch Rays → input to left circular and the ray dies (it went to +1).' }, rows: [
      row('Polarization grating (LC on glass)', null, 1, 'N-BK7', 10, { gr: 'rcwa', grProfile: 'pg', grPeriod: 2.5, grDepth: 1.31, grOrder: -1, grN: 12, grNo: 'Liquid crystal (o) 1.52', grNe: 'Liquid crystal (e) 1.73', grAxTh: 90, grAxPh: 0 }),
      row('Back of the substrate', null, 40, 'Air', 10, { coating: 'AR quarter-wave MgF2' }),
      row('Screen', null, 0, 'Air', 12)] },
    'AR waveguide: polarization-grating couplers (non-sequential)': { wl: 532, wls: [532], field: [0, 0], beam: 1, pattern: 'cross', nrays: 5, ambient: 'Air', pol: { kind: 'rcp', angle: 0 },
      nsc: { on: true, rays: 3000, seed: 1, paths: 160, sources: [{ kind: 'collimated', pos: [10, 0, -5], dir: [0, 0, 1], radius: 1, power: 1 }], detectors: [{ row: 6, nx: 64 }], show: 'total', log: false, maxHits: 80, maxScatter: 0 },
      show: { tab: 'lens', view: [0, Math.PI / 2], tip: 'Lens → Non-sequential: a right-circular 532 nm beam meets a liquid-crystal polarization grating (high-Δn LC, period 0.44 µm, solved by anisotropic RCWA) on a 1 mm N-SF11 plate. About a third of it is diffracted to 42° inside the glass and trapped by total internal reflection; at each bounce on the out-coupling grating a share leaves toward the eye box, which expands the pupil into a row of beamlets. Switch Rays → input to left circular: the in-coupler then diffracts the other way, toward the absorbing edge. Gratings tab: efficiencies of the in-coupler by order and polarization.' }, rows: [
      row('In-coupler: LC polarization grating', null, 0, 'N-SF11', null, { ns: true, nsFront: 'amb', nsBack: 'row:2', place: 'global', g: [10, 0, 0, 0, 0, 0], ap: 'rect', hx: 1.2, hy: 2, gr: 'rcwa', grProfile: 'pg', grPeriod: 0.44, grDepth: 0.4, grOrder: -1, grN: 8, grNo: 'High-Δn LC (o) 1.55', grNe: 'High-Δn LC (e) 1.95', grAxTh: 90, grAxPh: 0 }),
      row('Out-coupler: LC polarization grating', null, 0, 'N-SF11', null, { ns: true, nsFront: 'amb', nsBack: 'row:2', place: 'global', g: [-8, 0, 0, 0, 0, 0], ap: 'rect', hx: 6, hy: 4, gr: 'rcwa', grProfile: 'pg', grPeriod: 0.44, grDepth: 0.4, grOrder: 1, grN: 8, grNo: 'High-Δn LC (o) 1.55', grNe: 'High-Δn LC (e) 1.95', grAxTh: 90, grAxPh: 0 }),
      row('Waveguide front', null, 1, 'N-SF11', null, { ap: 'rect', hx: 20, hy: 10 }),
      row('Waveguide back', null, 10, 'Air', null, { ap: 'rect', hx: 20, hy: 10 }),
      row('Blackened edge (+x)', null, 0, 'N-SF11', null, { ns: true, smode: 'absorb', place: 'global', g: [20, 0, 0.5, 0, 90, 0], ap: 'rect', hx: 0.5, hy: 10 }),
      row('Blackened edge (−x)', null, 0, 'N-SF11', null, { ns: true, smode: 'absorb', place: 'global', g: [-20, 0, 0.5, 0, 90, 0], ap: 'rect', hx: 0.5, hy: 10 }),
      row('Eye box (detector)', null, 0, 'Air', null, { ns: true, smode: 'absorb', place: 'global', g: [-8, 0, -8, 0, 0, 0], ap: 'rect', hx: 8, hy: 5 }),
      row('Screen behind the plate', null, 0, 'Air', 25)] },
    'Coating designer: broadband AR at 0–30°': { wl: 550, wls: [450, 550, 650], field: [0, 0], beam: 8, pattern: 'cross', nrays: 7, ambient: 'Air', pol: { kind: 'unpol', angle: 0 },
      coatDesign: { 'AR quarter-half-quarter': { targets: [{ q: 'R', w0: 420, w1: 680, a0: 0, a1: 30, kind: 'max', value: 0.003, weight: 1, points: 9 }, { q: 'diattenuation_t', w0: 550, w1: '', a0: 30, a1: '', kind: 'eq', value: 0, weight: 0.2, points: 1 }], fixed: [], remove: 2, iters: 150 } },
      show: { tab: 'coat', coat: { sel: 'AR quarter-half-quarter', scan: 'wavelength', show: 'r', from: 400, to: 750, aoi: 15, nin: 'Air', nout: 'N-BK7' }, tip: 'Coatings → Designer: press Optimize layers. The three layer thicknesses are tuned to push reflectance under 0.3 % from 420 to 680 nm at every angle up to 30° (the table shows how far it still exceeds that), with little s/p difference in transmission at 30°. Try adding a fourth layer and running again. Undo restores the stack; the window\u2019s two surfaces use the same coating, so the Lens tab throughput changes too.' }, rows: [
      row('Window front (AR)', null, 5, 'N-BK7', 12, { coating: 'AR quarter-half-quarter' }),
      row('Window back (AR)', null, 30, 'Air', 12, { coating: 'AR quarter-half-quarter' }),
      row('Detector', null, 0, 'Air', 14)] },
    'Binary phase grating: every order as a ghost branch': { wl: 633, wls: [633], field: [0, 0], beam: 3, pattern: 'fan_y', nrays: 3, ambient: 'Air', pol: { kind: 'lin', angle: 0 },
      show: { tab: 'ghost', ghost: 'split', tip: 'Ghosts → polarization ray splitting: at a grating every propagating reflected and transmitted order becomes a branch (labelled m=+1, m=0, …). This half-wave binary grating (4 µm period, 0.61 µm deep in N-BK7) nearly cancels the zero order and sends about 37 % into each first order; the uncoated back face adds weak ghosts that diffract again on the way back.' }, rows: [
      row('Binary phase grating (π step)', null, 3, 'N-BK7', 12, { gr: 'rcwa', grPeriod: 4, grDepth: 0.615, grFill: 0.5, grAngle: 90, grOrder: 1, grRidge: 'N-BK7', grN: 8 }),
      row('Back of the plate (uncoated)', null, 60, 'Air', 12),
      row('Screen', null, 0, 'Air', 30)] },
    'Silver fold mirror in a diverging beam': { wl: 633, field: [0, 0], beam: 12, pattern: 'cross', nrays: 9, ambient: 'Air', pol: { kind: 'lin', angle: 45 },
      src: { kind: 'point', pos: [0, 0, -40], aim: 12, csv: '' }, show: { tab: 'pol', pol: 'scalar', metric: 'ellipses', n: 21, tip: 'Polarization → pupil map of output ellipses: bare silver at 45° ± 17° turns 45° linear light into ellipses that tilt and fatten across the cone, as the s–p phase changes with the angle of incidence. Try the Poincaré sphere view too.' }, rows: [
      row('Silver fold (bare metal)', null, -50, 'Silver-like 0.13+3.3i', null, { mirror: true, tx: 45, follow: 'Fold', ap: 'rect', hx: 25, hy: 35 }),
      row('Detector', null, 0, 'Air', 30)] },
    'Fresnel rhomb: circular from two TIRs': { wl: 589.3, field: [0, 0], beam: 3, pattern: 'cross', nrays: 7, ambient: 'Air', pol: { kind: 'lin', angle: 45 },
      show: { tab: 'pol', pol: 'sphere', tip: 'Polarization → Poincaré sphere: each total internal reflection at 54.6° in n = 1.51 glass adds 45° of retardance, carrying 45° linear light to the pole (circular).' }, rows: [
      row('Entrance face', null, 14.071367, 'Glass n=1.51', 10),
      row('TIR 1 at 54.6°', null, -28.142734, 'Air', 30, { tx: 54.6, follow: 'Fold' }),
      row('TIR 2 at 54.6°', null, 14.071367, 'Air', 30, { tx: -54.6, follow: 'Fold' }),
      row('Exit face', null, 15, 'Air', 10),
      row('Detector', null, 0, 'Air', 10)] },
    'MacNeille polarizing beamsplitter cube': { wl: 550, field: [0, 0], beam: 6, pattern: 'cross', nrays: 9, ambient: 'Air', pol: { kind: 'lin', angle: 0 },
      src: { kind: 'point', pos: [0, 0, -30], aim: 6, csv: '' }, show: { tab: 'pol', pol: 'scalar', metric: 'throughput', n: 31, tip: 'Polarization → throughput of s-polarized light through the cube: the thin-film polarizer works only near 45°, so the leak grows as an hourglass across this ±11° cone.' }, rows: [
      row('Entrance face', null, 12, 'Cube glass n=1.683', 12, { ap: 'rect', hx: 12, hy: 12 }),
      row('Hypotenuse (HL stack)', null, 12, 'Cube glass n=1.683', null, { tx: 45, coating: 'MacNeille polarizer (HL)⁷H at 45°', ap: 'rect', hx: 12, hy: 16.9706 }),
      row('Exit face', null, 15, 'Air', 12, { tz: 0, ap: 'rect', hx: 12, hy: 12, dy: 0 }),
      row('Detector', null, 0, 'Air', 20)] },
    'Conoscopic figure: liquid-crystal C-plate': { wl: 550, field: [0, 0], beam: 14, pattern: 'cross', nrays: 9, ambient: 'Air', pol: { kind: 'lin', angle: 45 },
      src: { kind: 'point', pos: [0, 0, -10], aim: 7, csv: '' }, show: { tab: 'pol', pol: 'jones', part: 'amp', pn: 61, scale: 'each', tip: 'Polarization → Jones pupil, cross-polarized elements: a 90 µm liquid-crystal film with its axis along the beam, in a cone of NA 0.57, draws the conoscopic interference figure — isochromatic rings crossed by the dark isogyres.' }, rows: [
      row('Cover glass', null, 1, 'Glass n=1.52', 14),
      row('LC film (cemented)', null, 1, 'Glass n=1.52', 14, { coating: 'Liquid-crystal C-plate, 90 µm' }),
      row('Back of cell', null, 8, 'Air', 14),
      row('Detector', null, 0, 'Air', 40)] },
  };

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
  /** Every row gets a stable id so configurations survive inserting, moving and deleting rows. */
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
  /** Which glasses in the design have thermal data (catalogue TD lines, built-in N-BK7). */
  function thermalNote() {
    const has = (k) => { const m = state.materials[k]; return !!(m && ((m.Zemax && m.Zemax.thermal) || (m.Catalog && /^N?-?BK7$/i.test(m.Catalog.name)))); };
    const glassy = [...new Set(state.rows.filter((r) => !r.mirror && r.material && !/^air$/i.test(r.material) && !(state.materials[r.material] && state.materials[r.material].Constant && state.materials[r.material].Constant.n <= 1.01)).map((r) => r.material))];
    const miss = glassy.filter((k) => !has(k));
    return 'Glass expands and its index changes (Schott dn/dT) from its thermal data; air spaces follow the mount. ' + (miss.length ? 'No thermal data for ' + miss.join(', ') + ': they keep their index and thickness (load a Zemax .agf catalogue in Materials for exact data).' : 'Every glass here has thermal data.');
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
      if (r.st === 'thermal' && !r.mirror) o.thermal_gradient = { delta_k: +r.stDT || 0, radius: +r.stR || 10, youngs_gpa: +r.stE || 82, stress_optic: +r.stK || 2.77 };
      else if (r.st && !r.mirror) o.stress = r.st === 'radial' ? { kind: 'radial', nm_per_cm: +r.stB || 0, radius: +r.stR || 10, power: Number.isFinite(+r.stP) ? +r.stP : 2 } : { kind: 'uniform', nm_per_cm: +r.stB || 0, angle_deg: +r.stAng || 0 };
      if (r.gr) {
        o.grating = { model: r.gr, period_um: +r.grPeriod || 1, depth_um: +r.grDepth || 0, fill: +r.grFill, angle_deg: +r.grAngle || 0, order: Math.trunc(+r.grOrder || 0), ridge: matWire(r.grRidge), groove: r.grGroove ? matWire(r.grGroove) : null, harmonics: Math.trunc(+r.grN || 10), t_pass: +r.grTp, t_block: +r.grTb };
        if (r.gr === 'rcwa') Object.assign(o.grating, gratingAniso(r.grProfile, r.grBire, r.grNo, r.grNe, r.grAxTh, r.grAxPh));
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
  function polToken(tok) {
    const t = tok.trim().toLowerCase();
    if (t === '' || t === 'default' || t === '-') return undefined;
    if (t === 'unpol' || t === 'unpolarized' || t === 'u') return [[0, 0], [0, 0]];
    if (t === 'x' || t === 'h') return [[1, 0], [0, 0]];
    if (t === 'y' || t === 'v') return [[0, 0], [1, 0]];
    if (t === 'rcp' || t === 'r') return [[R2, 0], [0, -R2]];
    if (t === 'lcp' || t === 'l') return [[R2, 0], [0, R2]];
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
        if (j === null) { errors.push('Line ' + (i + 1) + ': polarization "' + f[7] + '" not recognised'); return; }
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
  const POL_NAMES = { unpol: 'unpolarized', lin: 'linear', rcp: 'right circular', lcp: 'left circular' };
  function polWire() {
    const p = state.pol || { kind: 'unpol' }, a = (p.angle || 0) * Math.PI / 180, r = Math.SQRT1_2;
    if (p.kind === 'lin') return { jones: [[Math.cos(a), 0], [Math.sin(a), 0]] };
    if (p.kind === 'rcp') return { jones: [[r, 0], [0, -r]] };
    if (p.kind === 'lcp') return { jones: [[r, 0], [0, r]] };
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
  const TABS = [['lens', 'Lens'], ['spots', 'Spots'], ['rays', 'Rays'], ['ana', 'Analysis'], ['opt', 'Optimize'], ['tol', 'Tolerance'], ['coat', 'Coatings'], ['grat', 'Gratings'], ['pol', 'Polarization'], ['ghost', 'Ghosts'], ['env', 'Thermal & laser'], ['spec', 'Specs'], ['mat', 'Materials'], ['script', 'Script'], ['board', 'Board'], ['elem', 'Elements'], ['verify', 'Verify']];
  // the tab bar groups the tabs by what they are for
  const TAB_GROUPS = [['Build', ['lens', 'elem', 'rays', 'mat', 'coat', 'grat']], ['Analyse', ['spots', 'ana', 'pol', 'ghost', 'env']], ['Improve', ['spec', 'opt', 'tol']], ['Tools', ['script', 'board', 'verify']]];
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
        select('Input polarization', state.pol.kind, [['unpol', 'Unpolarized'], ['lin', 'Linear at angle'], ['rcp', 'Right circular'], ['lcp', 'Left circular']], (v) => { state.pol.kind = v; changed(true); }, 'src-pol'),
        state.pol.kind === 'lin' ? field('Angle from x (deg)', state.pol.angle, (v) => { state.pol.angle = v || 0; changed(); }, { id: 'src-pola' }) : null,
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
        h('p', { class: 'hint' }, 'One ray per line: x, y, z, kx, ky, kz, and optionally a wavelength in nm and a polarization (unpol, x, y, an angle such as 30, rcp or lcp). A blank wavelength or polarization uses the settings below. The direction need not be normalised. Lines starting with # are ignored.'),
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
        fieldList().length > 1 ? select('Colour rays by', colorByField() ? 'field' : 'wavelength', [['field', 'Field'], ['wavelength', 'Wavelength']], (v) => { state.colorBy = v; changed(true); }, 'src-colour') : null),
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
    return (r.dep ? 'depolarizer · ' : '') + (r.smode ? r.smode + ' · ' : '') + shape + ' · t ' + lenNum(r.thickness, 2) + ' · ' + (r.mirror ? 'mirror' : r.cry ? r.cry + ' crystal (' + r.cryMode + ')' : r.material) + (r.place === 'global' ? ' · global' : (r.tx || r.ty || r.tz ? ' · tilted' : '') + (r.dx || r.dy ? ' · decentred' : ''));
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
      out.push(h('label', { class: 'f', style: 'grid-column:1/-1' }, 'Mueller matrix, 4 rows of 4 (normalised or not)', ta));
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
      ta.addEventListener('change', () => { const q = parsePoly(ta.value); r.poly = q.terms; if (q.bad.length) toast('Ignored line ' + q.bad.join(', ') + ': each line needs whole-number powers i, j and a coefficient'); changed(true); });
      shape = [field('Base radius (mm, blank = flat)', r.radius, upd('radius'), { id: nid('s-r'), placeholder: 'flat' }), field('Base conic', r.conic, num0('conic'), { id: nid('s-k') }),
        h('label', { class: 'f', style: 'grid-column:1/-1' }, 'Terms a·xⁱ·yʲ, one per line: i  j  a', ta)];
    } else if (r.kind === 'zernike' || r.kind === 'qcon') {
      const zk = r.kind === 'zernike', key = zk ? 'zern' : 'qc';
      const ta = h('textarea', { class: 'in', id: nid('s-ffc'), rows: 3, spellcheck: 'false', placeholder: zk ? 'Z1, Z2, Z3, … (mm)' : 'a0, a1, a2, … (mm)', style: 'font-family:var(--mono)' });
      ta.value = (r[key] || []).join(', ');
      ta.addEventListener('change', () => { const l = coefList(ta.value); if (!l) { toast('Coefficients must be numbers'); ta.value = (r[key] || []).join(', '); return; } if (zk && r.zset !== 'standard' && l.length > 37) toast('Fringe Zernike has 37 terms; the rest are ignored'); r[key] = l; changed(true); });
      const names = zk ? (r.zset === 'standard' ? ZS_NAMES : ZF_NAMES).map((nm, j) => 'Z' + (j + 1) + ' ' + nm).join(' · ') : '';
      shape = [field('Base radius (mm, blank = flat)', r.radius, upd('radius'), { id: nid('s-r'), placeholder: 'flat' }), field('Base conic', r.conic, num0('conic'), { id: nid('s-k') }),
        zk ? select('Zernike set', r.zset || 'fringe', [['fringe', 'Fringe (37 terms, unnormalised)'], ['standard', 'Standard (Noll, normalised)']], upd('zset'), nid('s-zset')) : null,
        field('Normalisation radius (mm, blank = semi-diameter)', r.normR, (v) => { r.normR = v > 0 ? v : null; changed(true); }, { id: nid('s-nr'), placeholder: 'semi-diameter' }),
        h('label', { class: 'f', style: 'grid-column:1/-1' }, zk ? 'Zernike sag coefficients Z1, Z2, … (mm), comma or space separated' : 'Q-con coefficients a₀, a₁, … (mm)', ta),
        h('p', { class: 'hint', style: 'grid-column:1/-1' }, zk ? 'Sag = conic base + Σ Zⱼ(r/R, θ) with R the normalisation radius. ' + names + ' …' : 'Forbes Q-con: sag = conic base + u⁴ Σ aₘ Qₘ(u²), u = r/R. Q₀ = 1, so a₀ alone is the r⁴ term a₀/R⁴; the higher terms are orthogonal in slope and tolerate large departures well.')];
    } else if (r.kind === 'mesh') {
      shape = [h('div', { style: 'grid-column:1/-1;display:flex;flex-direction:column;gap:6px' },
        h('p', { class: 'hint' }, r.mesh && r.mesh.length ? (r.meshName || 'Mesh') + ': ' + r.mesh.length + ' triangles. Coordinates are in the surface frame; "Centre on vertex" moves the centre of the model onto the axis and its lowest point to z = 0. Faceted surfaces have no paraxial power, so first-order data is not shown.' : 'No mesh loaded. Import an STL file exported from your CAD program (binary or ASCII).'),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => readTextFile('.stl,model/stl,application/sla', (buf, name) => {
          try { r.mesh = parseStl(buf); r.meshName = name; changed(true); toast(name + ': ' + r.mesh.length + ' triangles'); if (r.mesh.length > 60000) toast('Large mesh: saving it in this browser may fail'); } catch (e) { toast('Could not read ' + name + ': ' + e.message); }
        }) }, r.mesh && r.mesh.length ? 'Replace STL' : 'Import STL'))),
        field('Scale (mm per file unit)', r.meshScale, (v) => { if (v > 0) r.meshScale = v; changed(true); }, { id: nid('s-ms') }),
        select('Model placement', r.meshCenter ? 'c' : 'f', [['c', 'Centre on vertex'], ['f', 'File coordinates']], (v) => { r.meshCenter = v === 'c'; changed(true); }, nid('s-mc'))];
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
      : [field('Decentre x (mm)', r.dx || 0, num0('dx'), { id: nid('s-dx') }), field('Decentre y (mm)', r.dy || 0, num0('dy'), { id: nid('s-dy') }),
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
      ...depFields(r), ...gratingFields(r, mats), ...stressFields(r), ...scatterFields(r),
      h('div', { class: 'acts' },
        h('button', { class: 'btn sm', type: 'button', onclick: () => { state.rows.splice(i, 0, row('', null, 1, r.material, r.sd)); lens.open = i; changed(true); } }, 'Insert before'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { state.rows.splice(i + 1, 0, row('', null, 1, r.material, r.sd)); lens.open = i + 1; changed(true); } }, 'Insert after'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { state.rows.splice(i + 1, 0, clone(r)); lens.open = i + 1; changed(true); } }, 'Duplicate'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { if (i > 0) { state.rows.splice(i - 1, 0, state.rows.splice(i, 1)[0]); lens.open = i - 1; changed(true); } } }, 'Move up'),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { if (i < state.rows.length - 1) { state.rows.splice(i + 1, 0, state.rows.splice(i, 1)[0]); lens.open = i + 1; changed(true); } } }, 'Move down'),
        h('button', { class: 'btn sm danger', type: 'button', onclick: () => { if (state.rows.length > 1) { state.rows.splice(i, 1); lens.open = -1; changed(true); } else toast('A system needs at least one surface'); } }, 'Delete')));
  }
  /** Birefringent ridge (uniaxial: optic axis tilted θ from the normal toward azimuth φ from the grating vector) and profile. */
  function gratingAniso(profile, bire, no, ne, th, ph) {
    const out = { profile: profile === 'pg' ? 'polarization' : 'lamellar' };
    if (bire || profile === 'pg') out.ridge_medium = { Biaxial: { n: [matWire(no), matWire(no), matWire(ne)], phi_deg: +ph || 0, theta_deg: +th || 0, psi_deg: 0 } };
    return out;
  }
  function anisoFields(o, mats, prefix, onSet) {
    const pg = o.grProfile === 'pg';
    return [select('Profile', o.grProfile || 'lamellar', [['lamellar', 'Binary ridges (lamellar)'], ['pg', 'Liquid-crystal polarization grating']], (v) => { o.grProfile = v; onSet(); }, prefix + 'prof'),
      pg ? null : select('Ridge medium', o.grBire ? 'bire' : 'iso', [['iso', 'Isotropic'], ['bire', 'Birefringent (uniaxial)']], (v) => { o.grBire = v === 'bire'; onSet(); }, prefix + 'bire'),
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
      out.push(h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'The element is ΔT warmer at radius R than at its centre, the temperature rising as r² (heating by absorbed light makes ΔT negative). A free disc then has σ_r − σ_θ = αEΔT·r²/(2R²) and birefringence K(σ_r − σ_θ); α comes from the glass’s thermal data (else 7.1e-6/K).'),
        h('div', { class: 'form' }, field('ΔT edge − centre (K)', r.stDT, n0('stDT'), { id: nid('s-stdt') }), field('R (mm)', r.stR, n0('stR', 0), { id: nid('s-str2') }),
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
      r.gr === 'rcwa' && r.grProfile !== 'pg' ? field('Ridge width (fraction of period)', r.grFill, (v) => { if (!(v >= 0 && v <= 1)) { toast('Fill must be between 0 and 1'); renderSide(); return; } r.grFill = v; changed(true); }, { id: nid('s-grf') }) : null,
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
      body.replaceChildren(h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Surfaces are visited in this order. Coating layers are listed from the side that light travelling toward +z meets first.'), list);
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
        field('Power (W, lm or any unit)', sr.power, (v) => { if (v > 0) sr.power = v; rerun(); }, { id: 'nsc-pw' + k }))));
    const detCards = n.detectors.map((d, k) => h('div', { class: 'form' },
      select('Detector ' + (k + 1) + ' (absorbs)', String(d.row < 0 || d.row > last ? last : d.row), rows, (v) => { d.row = +v; rerun(); }, 'nsc-dr' + k),
      select('Pixels', String(d.nx || 64), [['32', '32 × 32'], ['64', '64 × 64'], ['128', '128 × 128'], ['256', '256 × 256']], (v) => { d.nx = +v; rerun(); }, 'nsc-dn' + k),
      n.detectors.length > 1 ? h('label', { class: 'f' }, ' ', h('button', { class: 'btn sm danger', type: 'button', onclick: () => { n.detectors.splice(k, 1); rerun(); } }, 'Remove')) : null));
    const r = lens.nscRes, mapCv = h('canvas', { id: 'nscMap', style: 'width:100%;height:260px', 'aria-label': 'Irradiance on the detector' });
    const out = [h('p', { class: 'hint' }, 'Monte Carlo ray tracing: rays from the sources meet every surface in any order; at each one a ray reflects, refracts, diffracts or scatters with probability equal to that wave’s share of the power, so detectors receive the right power on average. Set each surface’s mode (absorb for baffles and dumps, pass for dummies) in Surfaces. Colours: direct path, ghosts, scattered light.'),
      illumPanel(),
      h('div', { class: 'subh' }, 'Sources'), ...srcCards,
      h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { n.sources.push({ kind: 'point', pos: [0, 0, -50], dir: [0, 0, 1], cone: 10, power: 1 }); rerun(); } }, 'Add source')),
      h('div', { class: 'subh' }, 'Detectors'), ...detCards,
      h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', onclick: () => { n.detectors.push({ row: last, nx: 64 }); rerun(); } }, 'Add detector')),
      h('div', { class: 'subh' }, 'Run'),
      h('div', { class: 'form' }, field('Rays', n.rays, (v) => { n.rays = clamp(Math.round(v || 1000), 100, 500000); rerun(); }, { id: 'nsc-rays' }), field('Seed', n.seed, (v) => { n.seed = Math.max(0, Math.round(v || 0)); rerun(); }, { id: 'nsc-seed' }),
        field('Paths drawn', n.paths, (v) => { n.paths = clamp(Math.round(v || 0), 0, 2000); rerun(); }, { id: 'nsc-paths' }), field('Most scatter events per ray', n.maxScatter, (v) => { n.maxScatter = clamp(Math.round(v || 0), 0, 10); rerun(); }, { id: 'nsc-ms' }),
        select('Map', n.show, [['total', 'All light'], ['stray', 'Stray light only (ghosts + scatter)'], ['lux', 'Illuminance (lux, per W launched)']], (v) => { n.show = v; save(); drawNscMap(); }, 'nsc-show'),
        select('Map scale', n.log ? 'log' : 'lin', [['lin', 'Linear'], ['log', 'Logarithmic (5 decades)']], (v) => { n.log = v === 'log'; save(); drawNscMap(); }, 'nsc-log'),
        select('Far field (escaping light)', n.far === 'angular' ? 'angular' : n.far ? 'map' : 'off', [['off', 'Off'], ['map', 'Direction-cosine map'], ['angular', 'Candela table (for an IES file)']], (v) => { n.far = v === 'off' ? false : v === 'map' ? true : 'angular'; rerun(); }, 'nsc-far'),
        r && r.far_field && r.far_field.ies ? h('label', { class: 'f' }, 'Peak ' + num(Math.max(...r.far_field.candela.flat()), 4) + ' cd per W', h('button', { class: 'btn sm', type: 'button', id: 'nsc-ies', onclick: () => download(fileStem() + '_farfield.ies', 'text/plain', r.far_field.ies) }, 'Download .ies')) : null),
      h('div', { class: 'chartbox', style: 'height:270px' }, mapCv)];
    if (r) {
      const L = r.launched || 1, pc = (x) => num(100 * x / L, 4) + ' %';
      out.push(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Detector', 'Power', 'Direct', 'Ghost', 'Scattered', 'Peak (/mm²)', 'RMS radius'].map((x) => h('th', null, x)))),
        h('tbody', null, r.detectors.map((d) => h('tr', null, h('td', { style: 'text-align:left' }, (d.row + 1) + ' ' + d.name), h('td', null, pc(d.power)), h('td', null, pc(d.direct)), h('td', null, pc(d.ghost)), h('td', null, pc(d.scattered)), h('td', null, num(d.peak, 4)), h('td', null, num(d.rms_radius, 4) + ' mm')))))),
        r.absorbed_by.length ? h('p', { class: 'hint', style: 'margin-top:6px' }, 'Absorbed: ' + r.absorbed_by.map((a) => (a.rows[0] + 1) + ' ' + a.name + ' ' + pc(a.power)).join(', ') + '.') : null);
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
    if (!ins) { body.replaceChildren(h('p', { class: 'hint' }, 'Tap a ray in the layout to see everything tracked for it at each surface: position, wavevector direction, indices, the (s, p, k) bases, Jones, PRT, Mueller and their cumulative products.')); return; }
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
      h('p', { class: 'hint', style: 'margin:4px 0' }, dz.surfaces.length + ' depolarizing surface' + (dz.surfaces.length === 1 ? '' : 's') + ' (' + dz.surfaces.map((x) => (x.surface + 1) + ': ' + x.rank + ' components' + (x.filtered ? ', filtered' : '')).join('; ') + '), ' + dz.n_components + ' component paths. Output DOP ' + num(dz.dop_out, 4) + ', depolarization index ' + num(dz.depolarization_index, 4) + '. The per-surface Jones, PRT and Mueller cards above describe the non-depolarizing interaction only.'),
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
    if (g.kind === 'lens') { r.material = matWire(g.glass); r.inner_radius_mm = g.ri; } else r.mirror_material = matWire('Aluminium-like 0.96+6.7i');
    if (verify) { r.verify_rays = verify; r.seed = 1; }
    return r;
  }
  function illumPanel() {
    const g = illState(), n = nscState(), res = lens.illRes, hasLum = !!(n.sources[0] && n.sources[0].kind === 'luminaire' && n.sources[0].lum);
    const upd = (k, lo, hi) => (v) => { if (Number.isFinite(v)) { g[k] = Math.min(Math.max(v, lo), hi); lens.illRes = null; save(); renderSide(); } };
    const pick = (k) => (v) => { g[k] = v; lens.illRes = null; save(); renderSide(); };
    const srcOpts = [['lambertian', 'Lambertian LED (cos θ)'], ['isotropic', 'Isotropic lamp (point)']].concat(hasLum ? [['luminaire', 'Source 1’s luminaire file']] : []);
    const body = [h('p', { class: 'hint' }, 'Inverse design: give the source and the light pattern you want on a target disk; Polartrace finds a rotationally symmetric freeform lens or reflector by mapping the source’s energy onto the target, integrating Snell’s law into a surface profile and fitting it with an even asphere. “Use this design” replaces the current design with it and traces it here.'),
      h('div', { class: 'form' },
        select('Optic', g.kind, [['lens', 'Lens (inner sphere + freeform outer face)'], ['reflector', 'Reflector (aluminium)']], pick('kind'), 'ill-kind'),
        select('Source', g.src === 'luminaire' && !hasLum ? 'lambertian' : g.src, srcOpts, pick('src'), 'ill-src'),
        field(g.kind === 'lens' ? 'Largest source angle collected (deg)' : 'Largest source angle collected (deg, up to 150)', g.maxA, upd('maxA', 5, g.kind === 'lens' ? 75 : 150), { id: 'ill-max' }),
        g.kind === 'lens' ? select('Glass', g.glass, ILL_GLASS, pick('glass'), 'ill-glass') : null,
        g.kind === 'lens' ? field('Inner sphere radius (mm)', g.ri, upd('ri', 0.5, 200), { id: 'ill-ri' }) : null,
        field(g.kind === 'lens' ? 'Source to outer vertex (mm)' : 'Source to reflector vertex (mm)', g.vtx, upd('vtx', 0.5, 500), { id: 'ill-vtx' }),
        field('Target distance (mm)', g.dist, upd('dist', 10, 1e6), { id: 'ill-dist' }),
        field('Target radius (mm)', g.R, upd('R', 0.5, 1e6), { id: 'ill-R' }),
        select('Target pattern', g.prof, [['uniform', 'Uniform disk'], ['gaussian', 'Gaussian spot'], ['ring', 'Ring (dark centre)']], pick('prof'), 'ill-prof'),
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
      const mat = g.kind === 'lens' && i === 0 ? g.glass : r.mirror ? 'Aluminium-like 0.96+6.7i' : 'Air';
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
    return { cmd: 'nsc_trace', prescription: prescription(), wl: state.wl / 1000, seed: n.seed, paths: n.paths, max_hits: n.maxHits, max_scatter: n.maxScatter,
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
    callAsync(nscReq()).then((r) => {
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
            (() => { const tl = tile('Colour', d0.colour ? 'x ' + num(d0.colour.x, 3) + ' y ' + num(d0.colour.y, 3) : '—', d0.colour ? Math.round(d0.colour.cct_k) + ' K correlated' : 'nothing detected'); if (d0.colour) tl.prepend(h('span', { style: 'float:right;width:14px;height:14px;border-radius:50%;background:' + d0.colour.hex + ';border:1px solid var(--line)' })); return tl; })()] : []));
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
    pol.stale = true; gh.stale = true; spots.stale = true; rt.stale = true; grt.scan = null; grt.pt = null;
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
  /** First-order data, spot sizes and throughput of every configuration. */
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

  // ═════════ SPOTS TAB ═════════
  const spots = { data: null, stale: true, n: 11, same: true, airy: true };
  function buildSpots() {
    return h('section', { class: 'tab split', id: 'tab-spots' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' },
        h('h2', null, 'Spot diagrams', h('span', { class: 'status', id: 'spStatus' }), h('span', { class: 'wlchips', id: 'spLegend' })),
        h('div', { class: 'body' }, h('div', { id: 'spGrid', class: 'spgrid' })))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'spTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Settings'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'spForm' }),
          h('p', { class: 'hint', style: 'margin-top:8px' }, 'One diagram per field, on the chosen surface (the image unless you pick another), in that surface’s own frame. Points are relative to the centroid of all wavelengths and coloured by wavelength. The dashed circle is the Airy disk radius 0.61 λ / NA at the primary wavelength, with NA from the real cone of rays about the chief ray.'))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'By field'), h('div', { class: 'body', id: 'spTable' }))));
  }
  function computeSpots() {
    $('#spStatus').textContent = 'computing…';
    const t0 = performance.now(), my = (spots.job = (spots.job || 0) + 1);
    let req; try { req = traceReq('spots', { n: spots.n, surface: viewSurface('spot'), track: { polarization: false } }); } catch (e) { spots.data = null; spots.err = e.message; $('#spStatus').textContent = e.message; renderSpots(); return; }
    callAsync(req).then((r) => {
      if (my !== spots.job) return;
      if (r.error) { spots.data = null; spots.err = r.error; $('#spStatus').textContent = r.error; }
      else { spots.data = r; spots.stale = false; spots.err = null; $('#spStatus').textContent = surfaceName(viewSurface('spot')) + ' · in ' + (performance.now() - t0).toFixed(0) + ' ms'; }
      renderSpots();
    });
  }
  const um = (mm) => (mm === null || mm === undefined || !Number.isFinite(mm) ? '—' : num(mm * 1000, mm * 1000 >= 100 ? 1 : 2));
  function renderSpots() {
    const ck = (label, key, id) => h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id }); c.checked = !!spots[key]; c.addEventListener('change', () => { spots[key] = c.checked; drawSpots(); }); return c; })(), label);
    $('#spForm').replaceChildren(
      surfaceSelect('Surface', 'spot', () => { spots.stale = true; computeSpots(); }, 'sp-surf'),
      select('Rays across the pupil', String(spots.n), [['7', '7 × 7'], ['11', '11 × 11'], ['15', '15 × 15'], ['21', '21 × 21']], (v) => { spots.n = +v; computeSpots(); }, 'sp-n'),
      h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: computeSpots }, 'Trace spots')),
      h('label', { class: 'f' }, 'Image plane', h('button', { class: 'btn', type: 'button', disabled: viewSurface('spot') !== null, title: viewSurface('spot') !== null ? 'Choose the image surface to use this' : '', onclick: () => { bestFocus(); spots.stale = true; computeSpots(); } }, 'Move to best focus')),
      ck('Same scale for every field', 'same', 'sp-same'), ck('Show Airy disk', 'airy', 'sp-airy'));
    const d = spots.data, grid = $('#spGrid');
    if (!d) { grid.replaceChildren(h('p', { class: 'hint' }, spots.err || 'No result yet.')); $('#spTiles').replaceChildren(); $('#spTable').replaceChildren(); return; }
    // one large diagram for one field, a 2 × 2 or 3-wide grid for more; capped so a diagram fits the panel height
    const nf = d.fields.length, cols = nf <= 1 ? 1 : nf <= 4 ? 2 : 3, ph = grid.parentElement ? grid.parentElement.clientHeight : 600, rows = Math.ceil(nf / cols);
    grid.style.setProperty('--cols', cols); grid.style.maxWidth = Math.max(260, Math.round(cols * Math.max(220, (ph - 24) / rows - 70))) + 'px';
    grid.replaceChildren(...d.fields.map((f, i) => h('div', { class: 'tile', style: 'padding:8px;display:flex;flex-direction:column;gap:4px' },
      h('div', { style: 'display:flex;justify-content:space-between;gap:8px;font-size:13px' }, h('b', null, 'Field ' + (i + 1) + ' · ' + fieldLabel(i)), h('span', { style: 'color:var(--mute)' }, f.through + ' / ' + f.launched + ' rays')),
      h('div', { style: 'position:relative;aspect-ratio:1' }, h('canvas', { id: 'spc-' + i, style: 'position:absolute;inset:0;width:100%;height:100%', 'aria-label': 'Spot diagram for field ' + (i + 1) })),
      h('div', { style: 'font:12px var(--mono);color:var(--ink2);display:flex;gap:12px;flex-wrap:wrap' }, h('span', null, 'RMS ' + um(f.rms) + ' µm'), h('span', null, 'GEO ' + um(f.geo) + ' µm'), viewSurface('spot') === null ? h('span', null, 'Airy ' + um(f.airy) + ' µm') : null))));
    const ws = d.wavelengths;
    $('#spLegend').replaceChildren(...(ws.length > 1 ? ws.map((w) => h('span', null, h('i', { style: 'border-color:' + css(wlToken(w)) }), num(w * 1000, 1) + ' nm')) : []));
    const ok = d.fields.filter((f) => Number.isFinite(f.rms)), worst = ok.reduce((a, f) => (!a || f.rms > a.rms ? f : a), null);
    const ax = d.fields[0] && Number.isFinite(d.fields[0].rms) ? d.fields[0] : null;
    const mid = viewSurface('spot') !== null;
    if (mid) $('#spTiles').replaceChildren(
      tile('On-axis RMS', ax ? um(ax.rms) : '—', 'µm radius, field 1'),
      tile('Worst RMS', worst ? um(worst.rms) : '—', worst ? 'µm, field ' + (worst.index + 1) : ''),
      tile('Surface', String(viewSurface('spot') + 1), surfaceName(viewSurface('spot')) + ', not the image'),
      tile('Footprint', ax ? num(2 * ax.geo, 3) : '—', 'mm across, field 1'));
    else $('#spTiles').replaceChildren(
      tile('On-axis RMS', ax ? um(ax.rms) : '—', 'µm radius, field 1'),
      tile('Worst RMS', worst ? um(worst.rms) : '—', worst ? 'µm, field ' + (worst.index + 1) : ''),
      tile('Airy radius', ax ? um(ax.airy) : '—', ax && ax.na ? 'µm, NA ' + num(ax.na, 4) : 'µm'),
      tile('Working f/#', ax && ax.na ? num(1 / (2 * ax.na), 2) : '—', '1 / (2 NA), field 1'),
      tile('Best focus', Number.isFinite(d.focus_shift) ? num(d.focus_shift, 4) : '—', 'mm shift; RMS ' + um(d.rms_at_best) + ' µm there, all fields'));
    const head = ['Field', 'Image height (mm)', 'RMS (µm)', 'GEO (µm)', 'Airy (µm)', 'Best focus (mm)', 'RMS there (µm)', 'Rays through'].concat(ws.length > 1 ? ws.map((w) => 'RMS ' + num(w * 1000, 1) + ' nm') : []);
    $('#spTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, head.map((c) => h('th', null, c)))),
      h('tbody', null, d.fields.map((f, i) => h('tr', null, h('td', null, fieldLabel(i)), h('td', null, f.chief ? num(Math.hypot(f.chief[0], f.chief[1]), 4) : '—'),
        h('td', null, um(f.rms)), h('td', null, um(f.geo)), h('td', null, um(f.airy)), h('td', null, Number.isFinite(f.focus_shift) ? num(f.focus_shift, 4) : '—'), h('td', null, um(f.rms_at_best)), h('td', null, f.launched ? (100 * f.through / f.launched).toFixed(0) + ' %' : '—'),
        ...(ws.length > 1 ? (f.per_wl || ws.map(() => ({}))).map((q) => h('td', null, q.rays ? um(q.rms) : '—')) : [])))))));
    drawSpots();
  }
  function drawSpots() {
    if (active !== 'spots' || !spots.data) return;
    const d = spots.data, showAiry = spots.airy && viewSurface('spot') === null, ext = (f) => Math.max(f.geo || 0, showAiry && f.airy ? f.airy : 0, 1e-6) * 1.12;
    const common = Math.max(...d.fields.map(ext));
    d.fields.forEach((f, i) => {
      const cv = $('#spc-' + i);
      if (!cv) return;
      const { g, w, h: hh } = fitCanvas(cv), s = Math.min(w, hh) / 2 - 14, mx = w / 2, my = hh / 2 - 4, e = spots.same ? common : ext(f);
      g.strokeStyle = css('--line'); g.lineWidth = 1; g.strokeRect(mx - s, my - s, 2 * s, 2 * s); g.beginPath(); g.moveTo(mx - s, my); g.lineTo(mx + s, my); g.moveTo(mx, my - s); g.lineTo(mx, my + s); g.stroke();
      if (!f.points) { g.fillStyle = css('--mute'); g.font = '12px ' + css('--body'); g.textAlign = 'center'; g.fillText(viewSurface('spot') === null ? 'No rays reached the image' : 'No rays reached this surface', mx, my); return; }
      if (showAiry && f.airy) { g.strokeStyle = css('--ink2'); g.setLineDash([4, 3]); g.beginPath(); g.arc(mx, my, f.airy / e * s, 0, 7); g.stroke(); g.setLineDash([]); }
      for (const q of f.points) { g.fillStyle = css(wlToken(d.wavelengths[q[2]])); g.beginPath(); g.arc(mx + q[0] / e * s, my - q[1] / e * s, 1.9, 0, 7); g.fill(); }
      g.fillStyle = css('--mute'); g.font = '11px ' + css('--mono'); g.textAlign = 'left'; g.fillText('±' + um(e) + ' µm', mx - s, my + s + 12);
    });
  }
  refreshers.spots = () => { renderSpots(); if (spots.stale || !spots.data) computeSpots(); };


  // ───────── design name in the header ─────────
  let dirty = false;
  function showName() {
    const chip = $('#designChip'); if (!chip || !state) return;
    chip.replaceChildren(h('b', null, state.name || 'Untitled'), dirty ? h('span', { class: 'ed' }, 'edited') : '');
    chip.title = (EXAMPLES[state.name] ? 'Example: ' : '') + (state.name || 'Untitled') + (dirty ? ' (changed since it was loaded or saved)' : '') + ' (click to rename)';
    document.title = (state.name || 'Untitled') + (dirty ? ' (edited)' : '') + ' · Polartrace';
    sbSave();
  }
  function setDirty(v) { dirty = v; try { localStorage.setItem('polartrace.dirty', v ? '1' : '0'); } catch (e) { /* storage unavailable */ } showName(); }
  function markDirty() { if (!dirty) setDirty(true); }
  function setClean() { setDirty(false); }

  // ───────── undo / redo: snapshots of the whole design ─────────
  const hist = { undo: [], redo: [], last: null, t: 0 };
  // the design without its stored versions (they are not part of undo: an undo keeps the version list)
  const histJson = () => JSON.stringify(state, (k, v) => (k === 'versions' || k === 'script' ? undefined : v));
  function histInit() { hist.last = histJson(); hist.undo = []; hist.redo = []; hist.t = 0; histButtons(); }
  /** Record the design after a change. Edits less than 0.8 s apart (typing, dragging) merge into one step. */
  function histRecord(force) {
    if (hist.last === null) { histInit(); return; }
    const now = histJson();
    if (now === hist.last) return;
    const t = Date.now();
    const merge = hist.hold === 'pushed' || (!force && !hist.hold && t - hist.t <= 800 && hist.undo.length);
    if (hist.hold === 'start') hist.hold = 'pushed';
    if (!merge) { hist.undo.push(hist.last); if (hist.undo.length > 200) hist.undo.shift(); }
    hist.last = now; hist.redo = []; hist.t = force ? 0 : t; histButtons();
  }
  function histGo(dir) {
    const from = dir < 0 ? hist.undo : hist.redo, to = dir < 0 ? hist.redo : hist.undo;
    if (!from.length) { toast(dir < 0 ? 'Nothing to undo' : 'Nothing to redo', 1400); return; }
    histRecord(true);
    to.push(hist.last);
    const keepVersions = state.versions, keepScript = state.script;
    state = normalize(JSON.parse(from.pop()));
    state.versions = keepVersions || [];
    if (typeof keepScript === 'string') state.script = keepScript;
    hist.last = histJson(); hist.t = 0;
    resetViews(); save(); markDirty(); histButtons(); showName(); renderCfgBar(); showTab(active);
    toast(dir < 0 ? 'Undone · ' + hist.undo.length + ' more' : 'Redone · ' + hist.redo.length + ' more', 1400);
  }
  function histButtons() {
    const u = $('#undoBtn'), r = $('#redoBtn');
    if (u) { u.disabled = !hist.undo.length; u.title = 'Undo (Ctrl+Z)' + (hist.undo.length ? ' · ' + hist.undo.length + ' steps' : ''); }
    if (r) { r.disabled = !hist.redo.length; r.title = 'Redo (Ctrl+Shift+Z or Ctrl+Y)' + (hist.redo.length ? ' · ' + hist.redo.length + ' steps' : ''); }
  }
  function renameDesign() {
    const inp = h('input', { type: 'text', class: 'in', value: state.name || '', id: 'rename-in', 'aria-label': 'Design name' });
    const ok = () => { const v = inp.value.trim(); if (v && v !== state.name) { state.name = v; save(); markDirty(); } showName(); document.querySelector('.modal') && document.querySelector('.modal').remove(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    showDialog('Rename the design', [h('p', { class: 'hint' }, 'The name is saved with the design and used for file names.'), inp, h('div', { class: 'acts', style: 'margin-top:10px' }, h('button', { class: 'btn pri', type: 'button', onclick: ok }, 'Rename'))]);
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  }

  // ───────── surface pickers ─────────
  /** Sequential rows, as [index, label]. */
  function seqRows() { return state.rows.map((r, i) => [i, (i + 1) + ' · ' + (r.name || surfaceSummary(r).split(' · ')[0])]).filter(([i]) => !state.rows[i].ns); }
  function surfaceName(k) { if (k === null || k === undefined) return 'image'; const r = state.rows[k]; return r ? (k + 1) + (r.name ? ' · ' + r.name : '') : String(k + 1); }
  /** A saved surface choice, or null (the image) if it no longer exists. */
  function viewSurface(key) { const k = state.views[key]; return Number.isInteger(k) && k >= 0 && k < state.rows.length && !state.rows[k].ns ? k : null; }
  function surfaceSelect(label, key, after, id, firstLabel) {
    const cur = viewSurface(key);
    return select(label, cur === null ? '' : String(cur), [['', firstLabel || 'Image (last surface)']].concat(seqRows().map(([i, l]) => [String(i), l])), (v) => { state.views[key] = v === '' ? null : +v; save(); after(); }, id);
  }
  /** The Poincaré result cut at the chosen surface (cut = its index), or as computed. */
  function pcView() {
    const d = pol.pc, k = viewSurface('sphere');
    if (!d || k === null) return d;
    const keep = (sp) => sp.surface <= k, idx = d.surfaces.map((s, i) => (keep(s) ? i : -1)).filter((i) => i >= 0);
    if (idx.length === d.surfaces.length) return d;
    return Object.assign({}, d, { cut: k, surfaces: idx.map((i) => d.surfaces[i]), states: d.states.map((st) => Object.assign({}, st, { steps: idx.map((i) => st.steps[i]) })) });
  }

  // ═════════ RAYS TAB: every ray at every surface, as a table ═════════
  const TRACK_GROUPS = [
    ['position', 'Positions', 'Global x, y, z and local x, y on the surface.'],
    ['direction', 'Directions and angles', 'Direction after the surface, angles of incidence and exitance, refractive index on each side.'],
    ['path', 'Path lengths', 'Geometric path from the previous point and the cumulative optical path.'],
    ['polarization', 'Polarization', 'Transmission, diattenuation and retardance; throughput and ellipse for a polarized input. Off: coatings and Jones matrices are skipped when rays are only drawn (the Lens tab and this table), which makes those traces faster.'],
    ['jones', 'Jones matrices', 'Cumulative Jones matrix, eight numbers per row (needs Polarization).']];
  const COLS = { ray: ['Ray', ''], field: ['Field', ''], wl_nm: ['λ', 'nm'], pupil_x: ['Pupil x', 'mm'], pupil_y: ['Pupil y', 'mm'], status: ['Status', ''], stopped_at: ['Stopped at', ''], surface: ['Surface', ''], interaction: ['Event', ''],
    x: ['x', 'mm'], y: ['y', 'mm'], z: ['z', 'mm'], local_x: ['Local x', 'mm'], local_y: ['Local y', 'mm'], kx: ['kx', ''], ky: ['ky', ''], kz: ['kz', ''], aoi_deg: ['AOI', '°'], aoe_deg: ['AOE', '°'], n_in: ['n in', ''], n_out: ['n out', ''],
    path_mm: ['Path', 'mm'], opl_mm: ['OPL', 'mm'], transmission: ['Transmission', ''], diattenuation: ['Diattenuation', ''], retardance_deg: ['Retardance', '°'], throughput: ['Throughput', ''], psi_deg: ['ψ', '°'], chi_deg: ['χ', '°'],
    jxx_re: ['Jxx re', ''], jxx_im: ['Jxx im', ''], jxy_re: ['Jxy re', ''], jxy_im: ['Jxy im', ''], jyx_re: ['Jyx re', ''], jyx_im: ['Jyx im', ''], jyy_re: ['Jyy re', ''], jyy_im: ['Jyy im', ''] };
  const COL_TIP = { ray: 'Counted from 1 in launch order', pupil_x: 'Launch point on the first vertex plane (or the stop when aiming)', stopped_at: 'Surface where the ray was stopped', local_x: 'In the surface’s own frame', kx: 'Unit direction after the surface', transmission: 'Unpolarized power transmittance from the start', retardance_deg: 'Geometric rotation removed', throughput: 'For the Lens-tab input polarization', jxx_re: 'First-surface (s, p) to this surface’s exit (s′, p′)' };
  const INT_COLS = new Set(['ray', 'field', 'surface', 'stopped_at']);
  const STATUS_TXT = { ok: 'through', vignetted: 'vignetted', missed: 'missed', evanescent: 'evanescent', coating_error: 'coating error', unsupported: 'unsupported' };
  const colLabel = (c) => { const [l, u] = COLS[c] || [c, '']; return u ? l + ' (' + u + ')' : l; };
  const rt = { data: null, stale: true, order: null, sort: null, dir: 1, filter: 'all', sel: -1, rh: 26, busy: false, ms: 0, body: null, win: null };
  const fmtInt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const fmtBytes = (b) => (b < 1024 * 1024 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(b < 1e8 ? 1 : 0) + ' MB');
  function fmtNum(v, dg) {
    if (v === 0) return '0';
    const a = Math.abs(v);
    const s = a >= 1e-4 && a < Math.pow(10, dg) ? String(Number(v.toPrecision(dg))) : v.toExponential(dg - 1).replace(/\.?0+e/, 'e');
    return s.replace('-', '−');
  }
  function fmtCell(c, v, dg) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') return c === 'status' ? STATUS_TXT[v] || v : c === 'interaction' ? (v === 'tir' ? 'TIR' : v) : v;
    if (INT_COLS.has(c)) return String(v + 1);
    return fmtNum(v, dg);
  }
  const colWidth = (c, dg) => (c === 'status' ? 96 : c === 'interaction' ? 72 : c === 'wl_nm' ? 76 : INT_COLS.has(c) ? (c === 'stopped_at' ? 84 : 62) : dg <= 4 ? 82 : dg <= 6 ? 98 : 134);
  function buildRays() {
    const vt = h('div', { class: 'vt', id: 'rtView', tabindex: '0', role: 'region', 'aria-label': 'Ray data table' }, h('table', { class: 'rt', id: 'rtTable' }));
    vt.addEventListener('scroll', () => { if (!rt.raf) rt.raf = requestAnimationFrame(() => { rt.raf = 0; renderRtRows(false); }); });
    vt.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-i]'); if (!tr) return; const i = +tr.dataset.i; rt.sel = rt.sel === i ? -1 : i; renderRtRows(true); renderRtSel(); });
    return h('section', { class: 'tab split rays', id: 'tab-rays' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' },
        h('h2', null, 'Ray data', h('span', { class: 'seg', id: 'rtFilter', style: 'text-transform:none;letter-spacing:0' }), h('span', { class: 'status', id: 'rtStatus' }),
          h('span', { class: 'xbtns' }, h('button', { class: 'xb', type: 'button', id: 'rtCsv', title: 'Download every row (in the current order and filter) as CSV, at full precision', onclick: exportRaysCsv }, 'CSV'))),
        h('div', { class: 'vtbody' }, vt),
        h('div', { class: 'rtfoot', id: 'rtSel' }))),
      h('div', { class: 'col' }, h('div', { class: 'tiles', id: 'rtTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Table'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'rtForm' }))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Tracked ray data'), h('div', { class: 'body', id: 'rtTrack' }))));
  }
  function renderRtForm() {
    const t = state.track, rows = seqRows();
    const at = t.at === 'all' || t.at === 'last' || rows.some(([i]) => i === t.at) ? String(t.at) : 'all';
    $('#rtForm').replaceChildren(
      select('Rows', at, [['all', 'Every surface (a row per hit)'], ['last', 'Last surface each ray reached']].concat(rows.map(([i, l]) => [String(i), 'Surface ' + l])), (v) => { t.at = v === 'all' || v === 'last' ? v : +v; save(); computeRays(); }, 'rt-at'),
      select('Rays', state.src.kind === 'list' ? 'lens' : String(t.src), state.src.kind === 'list' ? [['lens', 'The ray list (Lens tab)']] : [['lens', 'As on the Lens tab'], ['11', '11 × 11 pupil grid'], ['21', '21 × 21 pupil grid'], ['41', '41 × 41 pupil grid'], ['81', '81 × 81 pupil grid']], (v) => { t.src = v; save(); computeRays(); }, 'rt-src'),
      select('Row limit', String(t.maxRows), [['10000', '10 000'], ['100000', '100 000'], ['500000', '500 000']], (v) => { t.maxRows = +v; save(); computeRays(); }, 'rt-max'),
      select('Digits shown', String(t.digits), [['4', '4'], ['6', '6'], ['10', '10']], (v) => { t.digits = +v; save(); renderRaysHead(); }, 'rt-dig'),
      h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: computeRays }, 'Trace rays')));
  }
  function renderRtTrack() {
    const t = state.track;
    const items = TRACK_GROUPS.map(([k, label, hint]) => {
      const dis = k === 'jones' && !t.polarization, c = h('input', { type: 'checkbox', id: 'rt-tk-' + k });
      c.checked = !!t[k] && !dis; c.disabled = dis;
      c.addEventListener('change', () => { t[k] = c.checked; if (k === 'polarization') changed(false); else { save(); markDirty(); } renderRtTrack(); computeRays(); });
      return h('div', { class: 'tk' + (dis ? ' dis' : '') }, h('label', { class: 'ck' }, c, h('b', null, label)), h('p', { class: 'hint' }, hint));
    });
    $('#rtTrack').replaceChildren(...items, h('p', { class: 'hint', style: 'margin-top:8px' }, 'Saved with the design. Ray, field, wavelength, pupil point, status, surface and event are always kept. Rays, fields and surfaces are counted from 1.'));
  }
  function rtReq() {
    const t = state.track, rows = seqRows(), grid = t.src !== 'lens' && state.src.kind !== 'list';
    const src = sourceWire(grid ? +t.src : undefined);
    if (grid) src.pattern = 'grid';
    const at = t.at === 'all' || t.at === 'last' || rows.some(([i]) => i === t.at) ? t.at : 'all';
    return Object.assign(traceReq('ray_table'), { source: src, surface: at, track: { position: t.position, direction: t.direction, path: t.path, polarization: t.polarization, jones: t.jones && t.polarization }, max_rows: t.maxRows });
  }
  function computeRays() {
    if (rt.busy) { rt.again = true; return; }
    let req;
    try { req = rtReq(); } catch (e) { rt.data = null; rt.err = e.message; renderRayTable(); return; }
    rt.busy = true; rt.stale = false; $('#rtStatus').textContent = 'tracing…';
    const t0 = performance.now();
    runAsync(req).then((d) => {
      if (!d || d.error) { rt.data = null; rt.err = d ? d.error : 'no result'; }
      else { const vt = $('#rtView'); if (vt && (!rt.data || rt.data.columns.join() !== d.columns.join() || rt.data.rows.length !== d.rows.length)) { vt.scrollTop = 0; } rt.data = d; rt.err = null; rt.ms = performance.now() - t0; if (rt.sel >= d.rows.length) rt.sel = -1; if (rt.sort && d.columns.indexOf(rt.sort) < 0) rt.sort = null; applyRtOrder(); }
    }).finally(() => { rt.busy = false; if (active === 'rays') renderRayTable(); if (rt.again) { rt.again = false; computeRays(); } });
  }
  function applyRtOrder() {
    const d = rt.data;
    if (!d) { rt.order = null; return; }
    const si = d.columns.indexOf('status'), idx = [];
    for (let i = 0; i < d.rows.length; i++) { const ok = d.rows[i][si] === 'ok'; if (rt.filter === 'all' || (rt.filter === 'ok') === ok) idx.push(i); }
    const c = rt.sort === null ? -1 : d.columns.indexOf(rt.sort), dir = rt.dir;
    if (c >= 0) idx.sort((a, b) => { const x = d.rows[a][c], y = d.rows[b][c]; if (x === y) return a - b; if (x === null) return 1; if (y === null) return -1; return (x < y ? -1 : 1) * dir; });
    rt.order = idx;
  }
  function renderRayTable() {
    if (!$('#rtForm')) return;
    renderRtForm(); renderRtTrack();
    $('#rtFilter').replaceChildren(...[['all', 'All rows'], ['ok', 'Rays through'], ['stopped', 'Stopped rays']].map(([k, l]) => h('button', { type: 'button', class: rt.filter === k ? 'on' : '', onclick: () => { rt.filter = k; applyRtOrder(); renderRayTable(); } }, l)));
    const d = rt.data;
    if (!d) {
      $('#rtTiles').replaceChildren(); rt.body = null;
      $('#rtStatus').textContent = rt.busy ? 'tracing…' : rt.err || '';
      $('#rtTable').replaceChildren(h('caption', null, rt.busy ? 'Tracing…' : rt.err ? 'No table: ' + rt.err : 'No table yet.'));
      renderRtSel(); return;
    }
    const si = d.columns.indexOf('status'), through = new Set(), stopped = new Set();
    for (const r of d.rows) (r[si] === 'ok' ? through : stopped).add(r[0]);
    $('#rtTiles').replaceChildren(
      tile('Rows', fmtInt(d.rows.length), d.truncated ? 'row limit reached' : rt.order.length === d.rows.length ? 'all shown' : fmtInt(rt.order.length) + ' shown'),
      tile('Rays', fmtInt(d.rays), fmtInt(through.size) + ' through, ' + fmtInt(stopped.size) + ' stopped'),
      tile('Columns', String(d.columns.length), d.geometric ? 'polarization off' : 'with polarization'),
      tile('Memory', fmtBytes(d.rows.length * d.columns.length * 8), 'about, at 8 bytes a value'));
    $('#rtStatus').textContent = 'in ' + rt.ms.toFixed(0) + ' ms';
    renderRaysHead();
  }
  function renderRaysHead() {
    const d = rt.data, tb = $('#rtTable');
    if (!d || !tb) return;
    const dg = state.track.digits, ws = d.columns.map((c) => colWidth(c, dg));
    const cg = h('colgroup', null, ws.map((w) => h('col', { style: 'width:' + w + 'px' })));
    const th = h('thead', null, h('tr', null, d.columns.map((c) => h('th', { class: c === 'status' || c === 'interaction' ? 'l' : '', title: (COL_TIP[c] ? COL_TIP[c] + '. ' : '') + 'Tap to sort', 'aria-sort': rt.sort === c ? (rt.dir > 0 ? 'ascending' : 'descending') : 'none',
      onclick: () => { if (rt.sort === c) { if (rt.dir > 0) rt.dir = -1; else rt.sort = null; } else { rt.sort = c; rt.dir = 1; } applyRtOrder(); renderRaysHead(); } }, colLabel(c), rt.sort === c ? h('span', { class: 'arr' }, rt.dir > 0 ? ' ▲' : ' ▼') : ''))));
    rt.body = h('tbody');
    tb.style.width = ws.reduce((a, b) => a + b, 0) + 'px';
    tb.replaceChildren(cg, th, rt.body);
    rt.win = null; renderRtRows(true); renderRtSel();
  }
  function renderRtRows(force) {
    const d = rt.data, vt = $('#rtView');
    if (!d || !rt.body || !vt || !rt.order) return;
    const n = rt.order.length, rh = rt.rh, head = 30, cols = d.columns, nc = cols.length, dg = state.track.digits;
    const first = Math.max(0, Math.floor((vt.scrollTop - head) / rh) - 10), last = Math.min(n, Math.ceil((vt.scrollTop + vt.clientHeight) / rh) + 10);
    if (!force && rt.win && rt.win[0] === first && rt.win[1] === last) return;
    rt.win = [first, last];
    if (!n) {
      const tr = document.createElement('tr'), td = document.createElement('td'); tr.className = 'sp'; td.colSpan = nc; td.className = 'empty';
      td.textContent = rt.filter === 'stopped' ? 'No stopped rays: every ray got through.' : rt.filter === 'ok' ? 'No ray got through.' : 'No rows.';
      tr.appendChild(td); rt.body.replaceChildren(tr); return;
    }
    const spacer = (px) => { const tr = document.createElement('tr'), td = document.createElement('td'); tr.className = 'sp'; td.colSpan = nc; td.style.height = px + 'px'; tr.appendChild(td); return tr; };
    const frag = document.createDocumentFragment();
    frag.appendChild(spacer(first * rh));
    const stringCol = cols.map((c) => c === 'status' || c === 'interaction'), si = cols.indexOf('status');
    for (let q = first; q < last; q++) {
      const i = rt.order[q], r = d.rows[i], tr = document.createElement('tr');
      tr.dataset.i = i;
      if (i === rt.sel) tr.className = 'on'; else if (r[si] !== 'ok') tr.className = 'stop';
      for (let k = 0; k < nc; k++) { const td = document.createElement('td'); td.textContent = fmtCell(cols[k], r[k], dg); if (stringCol[k]) td.className = 'l'; tr.appendChild(td); }
      frag.appendChild(tr);
    }
    frag.appendChild(spacer((n - last) * rh));
    rt.body.replaceChildren(frag);
  }
  function renderRtSel() {
    const el = $('#rtSel'), d = rt.data;
    if (!el) return;
    if (!d || rt.sel < 0 || !d.rows[rt.sel]) { el.replaceChildren(h('span', { class: 'hint' }, d ? 'Tap a column heading to sort, a row to select it.' : '')); return; }
    const r = d.rows[rt.sel], ray = r[0], fromLens = state.track.src === 'lens' || state.src.kind === 'list';
    el.replaceChildren(h('span', null, 'Ray ' + (ray + 1) + (r[d.columns.indexOf('surface')] !== null ? ' at surface ' + (r[d.columns.indexOf('surface')] + 1) : '') + ' · ' + (STATUS_TXT[r[d.columns.indexOf('status')]] || '')),
      fromLens ? h('button', { class: 'btn sm', type: 'button', onclick: () => { lens.sel = ray; lens.side = 'ray'; showTab('lens'); } }, 'Open in the ray inspector') : h('span', { class: 'hint' }, 'Set Rays to “As on the Lens tab” to open it in the ray inspector.'));
  }
  function exportRaysCsv() {
    const d = rt.data;
    if (!d) { toast('No ray data yet'); return; }
    const q = (s) => (/[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
    const out = [d.columns.map((c) => q(colLabel(c))).join(',')];
    for (const i of rt.order) { const r = d.rows[i]; out.push(d.columns.map((c, k) => { const v = r[k]; return v === null || v === undefined ? '' : typeof v === 'string' ? q(fmtCell(c, v)) : INT_COLS.has(c) ? String(v + 1) : String(v); }).join(',')); }
    download(fileStem() + '-rays.csv', 'text/csv', '﻿' + out.join('\n'));
    toast('Saved ' + fmtInt(out.length - 1) + ' rows as ' + fileStem() + '-rays.csv');
  }
  refreshers.rays = () => { renderRayTable(); if (rt.stale || !rt.data) computeRays(); };


  // ═════════ GRATINGS TAB: rigorous efficiencies of a lamellar grating ═════════
  const grt = { pt: null, scan: null, busy: false, token: 0, err: '' };
  const GR_SCANS = [['theta', 'Angle of incidence θ (°)'], ['wl', 'Wavelength (nm)'], ['depth', 'Ridge height (µm)'], ['period', 'Period (µm)'], ['fill', 'Ridge width (fill)']];
  function grLab() {
    if (state.grLab && state.grLab.grProfile === undefined) Object.assign(state.grLab, { grProfile: 'lamellar', grBire: false, grNo: 'Liquid crystal (o) 1.52', grNe: 'Liquid crystal (e) 1.73', grAxTh: 90, grAxPh: 0, basis: 'lin' });
    if (!state.grLab) state.grLab = { grProfile: 'lamellar', grBire: false, grNo: 'Liquid crystal (o) 1.52', grNe: 'Liquid crystal (e) 1.73', grAxTh: 90, grAxPh: 0, basis: 'lin', src: 'free', period: 0.14, depth: 0.15, fill: 0.5, ridge: 'Aluminium-like 0.96+6.7i', groove: 'Air', inc: 'Air', sub: 'N-BK7', N: 15, wl: 550, th: 0, ph: 0, scan: 'theta', from: 0, to: 60, steps: 41, side: 't', log: false };
    return state.grLab;
  }
  /** The grating, media and incidence the explorer uses: its own, or those of a grating surface. */
  function grSpec(over) {
    const L = Object.assign({}, grLab(), over || {});
    let g = Object.assign({ period_um: L.period, depth_um: L.depth, fill: L.fill, ridge: matWire(L.ridge), groove: L.groove ? matWire(L.groove) : null, harmonics: L.N }, gratingAniso(L.grProfile, L.grBire, L.grNo, L.grNe, L.grAxTh, L.grAxPh)), inc = matWire(L.inc), sub = matWire(L.sub);
    if (L.src !== 'free') {
      const i = +L.src.slice(4), r = state.rows[i];
      if (r && r.gr === 'rcwa') {
        g = Object.assign({ period_um: over && over.period !== undefined ? L.period : +r.grPeriod, depth_um: over && over.depth !== undefined ? L.depth : +r.grDepth, fill: over && over.fill !== undefined ? L.fill : +r.grFill, ridge: matWire(r.grRidge), groove: r.grGroove ? matWire(r.grGroove) : null, harmonics: +r.grN }, gratingAniso(r.grProfile, r.grBire, r.grNo, r.grNe, r.grAxTh, r.grAxPh));
        inc = i === 0 ? matWire(state.ambient) : matWire(state.rows[i - 1].material);
        sub = matWire(r.material);
      }
    }
    return { cmd: 'grating_efficiency', wl: L.wl / 1000, grating: g, incident: inc, substrate: sub, theta_deg: L.th, phi_deg: L.ph };
  }
  function buildGrat() {
    return h('section', { class: 'tab split', id: 'tab-grat' },
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Efficiency', h('span', { class: 'seg', id: 'grSide', style: 'text-transform:none;letter-spacing:0' }), h('span', { class: 'status', id: 'grStatus' })),
          h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:6px' }, h('div', { class: 'legend', id: 'grLegend' }), h('div', { class: 'chartbox', style: 'min-height:260px' }, h('canvas', { id: 'grChart', 'aria-label': 'Diffraction efficiency against the scanned quantity' })))),
        h('div', { class: 'tiles', id: 'grTiles' })),
      h('div', { class: 'col' },
        h('div', { class: 'panel' }, h('h2', null, 'Grating'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'grForm' }))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Orders at the working point'), h('div', { class: 'body', id: 'grTable' }))));
  }
  function renderGrat() {
    const L = grLab(), mats = Object.keys(state.materials), fromRow = L.src !== 'free';
    const set = (k, recompute) => (v) => { L[k] = v; save(); renderGrat(); if (recompute !== false) computeGrat(); };
    const numf = (label, k, lo, hi) => field(label, L[k], (v) => { if (!Number.isFinite(v) || (lo !== undefined && v < lo) || (hi !== undefined && v > hi)) { { const g = (x) => String(+x.toPrecision(6)), nm = label.replace(/ \(.*\)$/, ''); toast(nm + ' must be ' + (lo > 0 && lo < 1e-3 && hi === undefined ? 'positive' : lo !== undefined && hi !== undefined ? 'between ' + g(lo) + ' and ' + g(hi) : lo !== undefined ? 'at least ' + g(lo) : 'at most ' + g(hi))); } renderGrat(); return; } set(k)(v); }, { id: 'gr-' + k });
    const rows = state.rows.map((r, i) => [r, i]).filter(([r]) => r.gr === 'rcwa');
    $('#grForm').replaceChildren(...[
      select('Grating', L.src, [['free', 'Defined here']].concat(rows.map(([r, i]) => ['row:' + i, 'Surface ' + (i + 1) + (r.name ? ' · ' + r.name : '')])), set('src'), 'gr-src'),
      fromRow ? null : numf('Period (µm)', 'period', 1e-6), fromRow ? null : numf('Ridge height (µm)', 'depth', 0), fromRow ? null : numf('Ridge width (fill)', 'fill', 0, 1),
      ...(fromRow ? [] : anisoFields(L, mats, 'gr-', () => { save(); renderGrat(); computeGrat(); })),
      fromRow || L.grBire || L.grProfile === 'pg' ? null : select('Ridge material', L.ridge, mats, set('ridge'), 'gr-ridge'), fromRow || L.grProfile === 'pg' ? null : select('Between the ridges', L.groove || '', [['', 'Incident medium']].concat(mats.map((m) => [m, m])), set('groove'), 'gr-groove'),
      fromRow ? null : select('Incident medium', L.inc, mats, set('inc'), 'gr-inc'), fromRow ? null : select('Substrate', L.sub, mats, set('sub'), 'gr-sub'),
      fromRow ? null : select('Fourier harmonics', String(L.N), [['5', '5'], ['10', '10'], ['15', '15'], ['20', '20'], ['30', '30']], (v) => set('N')(+v), 'gr-N'),
      numf('Wavelength (nm)', 'wl', 1), numf('Incidence θ (°)', 'th', 0, 89.9), numf('Azimuth φ (° from the grating vector)', 'ph'),
      select('Scan', L.scan, GR_SCANS, (v) => { L.scan = v; const d = { theta: [0, 80], wl: [400, 800], depth: [0, 0.5], period: [0.1, 2], fill: [0.05, 0.95] }[v]; L.from = d[0]; L.to = d[1]; save(); renderGrat(); computeGrat(); }, 'gr-scan'),
      numf('From', 'from'), numf('To', 'to'), select('Points', String(L.steps), [['21', '21'], ['41', '41'], ['81', '81'], ['161', '161']], (v) => set('steps')(+v), 'gr-steps'),
      h('p', { class: 'hint', style: 'grid-column:1/-1' }, 'Rigorous coupled-wave analysis of binary (lamellar) gratings, isotropic or birefringent, and of liquid-crystal polarization gratings, with Li’s factorization rules (their tensor form for birefringent media), any incidence direction. TE: E perpendicular to the plane of incidence (along the grooves at φ = 0); TM: E in that plane. Efficiencies are power fractions; for a lossless grating each polarization sums to 1. ' + (fromRow ? 'Media and profile come from the surface; the scan can still vary height, period or fill.' : ''))].filter(Boolean));
    $('#grSide').replaceChildren(...[['t', 'Transmitted'], ['r', 'Reflected']].map(([k, l]) => h('button', { type: 'button', class: L.side === k ? 'on' : '', onclick: () => { L.side = k; save(); renderGrat(); drawGrat(); } }, l)),
      h('button', { type: 'button', class: L.log ? 'on' : '', title: 'Plot log₁₀ of the efficiency (to see small leaks)', onclick: () => { L.log = !L.log; save(); renderGrat(); } }, 'log'),
      h('button', { type: 'button', class: L.basis === 'circ' ? 'on' : '', title: 'Circular instead of TE/TM input (S₃ = +1 solid, S₃ = −1 dashed)', onclick: () => { L.basis = L.basis === 'circ' ? 'lin' : 'circ'; save(); renderGrat(); } }, 'circular'));
    drawGrat(); grTableAndTiles();
  }
  async function computeGrat() {
    const L = grLab(), token = ++grt.token, n = L.steps, xs = [];
    for (let k = 0; k < n; k++) xs.push(L.from + (L.to - L.from) * k / (n - 1));
    const over = (x) => (L.scan === 'theta' ? { th: x } : L.scan === 'wl' ? { wl: x } : L.scan === 'depth' ? { depth: x } : L.scan === 'period' ? { period: x } : { fill: x });
    grt.busy = true; grt.err = ''; $('#grStatus').textContent = 'computing…';
    const t0 = performance.now();
    try {
      const pt = await callAsync(grSpec());
      if (token !== grt.token) return;
      if (pt.error) throw new Error(pt.error);
      grt.pt = pt; grTableAndTiles();
      const res = [];
      // all points at once: the worker pool runs them side by side; drawn in order as they arrive
      const jobs = xs.map((x) => callAsync(grSpec(over(x))));
      for (let k = 0; k < n; k++) {
        const r = await jobs[k];
        if (token !== grt.token) return;
        res.push(r.error ? null : r);
        if (k % 8 === 7 || k === n - 1) { grt.scan = { xs: xs.slice(0, res.length), res: res.slice(), full: xs, label: (GR_SCANS.find((s) => s[0] === L.scan) || [])[1] }; drawGrat(); }
      }
      $('#grStatus').textContent = n + ' points in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
    } catch (e) { grt.err = e.message; $('#grStatus').textContent = e.message; }
    grt.busy = false;
  }
  function drawGrat() {
    if (active !== 'grat') return;
    const cv = $('#grChart'), L = grLab(), sc = grt.scan;
    if (!sc || !sc.res.length) { const { g } = fitCanvas(cv); g.fillStyle = css('--mute'); g.font = '13px ' + css('--body'); g.fillText(grt.err || 'Computing…', 12, 24); return; }
    const orders = new Set();
    sc.res.forEach((r) => r && r.orders.forEach((o) => { const v = Math.max(o[L.side + '_te'] || 0, o[L.side + '_tm'] || 0, o[L.side + '_rcp'] || 0, o[L.side + '_lcp'] || 0); if (v > 0.005) orders.add(o.m); }));
    const list = [...orders].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b).slice(0, 6), series = [];
    list.forEach((m, j) => {
      const col = css(WL_TOKENS.concat(['--w6'])[j % 6]), pick = (key) => sc.res.map((r) => { const o = r && r.orders.find((q) => q.m === m); return o && o[key] !== null ? o[key] : NaN; });
      const [pa, pb, la, lb] = L.basis === 'circ' ? ['_rcp', '_lcp', ' S₃+', ' S₃−'] : ['_te', '_tm', ' TE', ' TM'];
      series.push({ name: (L.side === 't' ? 'T' : 'R') + (m > 0 ? '+' : '') + m + la, y: pick(L.side + pa), color: col });
      series.push({ name: (L.side === 't' ? 'T' : 'R') + (m > 0 ? '+' : '') + m + lb, y: pick(L.side + pb), color: col, dash: [6, 4] });
    });
    const padded = (ys) => ys.concat(new Array(sc.full.length - ys.length).fill(NaN));
    const tr = (y) => (L.log ? (y > 0 ? Math.log10(y) : NaN) : y);
    lineChart(cv, { x: sc.full, xlabel: sc.label + (L.log ? ' · log₁₀ efficiency' : ''), ymin: L.log ? -6 : 0, ymax: L.log ? 0 : 1, series: series.map((s) => Object.assign(s, { y: padded(s.y).map(tr) })) });
    $('#grLegend').replaceChildren(...list.map((m, j) => h('span', null, h('i', { style: 'border-color:' + css(WL_TOKENS.concat(['--w6'])[j % 6]) }), 'order ' + (m > 0 ? '+' : '') + m)), h('span', { class: 'hint' }, L.basis === 'circ' ? 'solid S₃ = +1 · dashed S₃ = −1 (circular input)' : 'solid TE · dashed TM'));
  }
  function grTableAndTiles() {
    const d = grt.pt, el = $('#grTable'); if (!el) return;
    if (!d) { el.replaceChildren(h('p', { class: 'hint' }, grt.err || 'Computing…')); $('#grTiles').replaceChildren(); return; }
    const f = (x) => (x === null || x === undefined ? '—' : num(x, 4)), ang = (x) => (x === null || x === undefined ? '—' : num(x, 2) + '°');
    const circ = grLab().basis === 'circ', [a1, a2, n1, n2] = circ ? ['rcp', 'lcp', 'S₃+', 'S₃−'] : ['te', 'tm', 'TE', 'TM'];
    const rows = d.orders.filter((o) => o.r_te !== null || o.t_te !== null).map((o) => h('tr', null, h('td', null, (o.m > 0 ? '+' : '') + o.m), h('td', null, f(o['r_' + a1])), h('td', null, f(o['r_' + a2])), h('td', null, ang(o.r_angle_deg)), h('td', null, f(o['t_' + a1])), h('td', null, f(o['t_' + a2])), h('td', null, ang(o.t_angle_deg))));
    el.replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Order', 'R ' + n1, 'R ' + n2, 'R angle', 'T ' + n1, 'T ' + n2, 'T angle'].map((x) => h('th', null, x)))), h('tbody', null, rows))),
      h('p', { class: 'hint', style: 'margin-top:6px' }, 'Propagating orders only. Angles from the normal, signed by the grating vector. ' + d.orders.length + ' Fourier orders kept (N = ' + d.harmonics + ').'));
    const z = d.orders.find((o) => o.m === 0) || {};
    $('#grTiles').replaceChildren(tile('TE total', num(d.te_total, 6), 'R + T, all orders (1 if lossless)'), tile('TM total', num(d.tm_total, 6), 'R + T, all orders'),
      tile('T₀ TM / TE', z.t_te > 0 ? num(z.t_tm / z.t_te, 4) : '—', 'zero-order extinction ratio'), tile('R₀ TE / TM', z.r_tm > 0 ? num(z.r_te / z.r_tm, 4) : '—', 'zero-order reflection ratio'));
  }
  refreshers.grat = () => { renderGrat(); if (!grt.scan && !grt.busy) computeGrat(); };

  // ═════════ OPTIMIZE TAB ═════════
  // Iterations run in a Web Worker made from the same engine source, so the page stays responsive.
  // ── worker pool and parallel runs (0.28) ──
  // Requests run in a pool of Web Workers made from the engine source. Separate requests (scan points,
  // several panels) spread over the pool; a heavy request that splits (tolerancing, non-sequential Monte
  // Carlo, stock matching, eye box, field maps: engine planParts) is cut into parts for several workers
  // and combined — the result is identical to running it in one piece. Mode auto predicts the run time from
  // the request's size and this device's measured speed and splits only when that saves time.
  const PAR_KEY = 'polartrace.parallel';
  const hwThreads = Math.max(1, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2);
  const par = (() => { let o = {}; try { o = JSON.parse(localStorage.getItem(PAR_KEY) || '{}') || {}; } catch (e) { /* storage unavailable */ } return { mode: ['auto', 'on', 'off'].includes(o.mode) ? o.mode : 'auto', workers: Number.isInteger(o.workers) && o.workers >= 1 ? Math.min(o.workers, 32) : Math.max(1, Math.min(8, hwThreads - 1)), msPerUnit: o.msPerUnit && typeof o.msPerUnit === 'object' ? o.msPerUnit : {}, last: null }; })();
  function parSave() { try { localStorage.setItem(PAR_KEY, JSON.stringify({ mode: par.mode, workers: par.workers, msPerUnit: par.msPerUnit })); } catch (e) { /* storage unavailable */ } }
  const pool = [];
  let jobId = 0, poolBroken = false;
  const pending = new Map();
  // a worker answers { id, r, ms }; jobs are matched by id
  function spawnWorker() {
    const glue = '\nself.onmessage = function (e) { var t0 = performance.now(), r; try { r = self.PTEngineJS.call(e.data.req); } catch (x) { r = { error: String(x && x.message || x) }; } self.postMessage({ id: e.data.id, r: r, ms: performance.now() - t0 }); };';
    const w = new Worker(URL.createObjectURL(new Blob([workerSource() + glue], { type: 'text/javascript' })));
    const slot = { w, busy: 0, cold: true, jobs: new Set() };
    w.onmessage = (e) => { slot.busy--; slot.cold = false; slot.jobs.delete(e.data.id); const f = pending.get(e.data.id); pending.delete(e.data.id); if (f) f(e.data.r, e.data.ms); };
    w.onerror = (e) => { e.preventDefault(); poolBroken = true; const left = [...pending.values()]; pending.clear(); left.forEach((f) => f({ error: 'worker failed; please retry' }, 0)); };
    pool.push(slot);
    return slot;
  }
  // the least busy worker (spawning up to the pool size)
  function pickWorker() {
    if (poolBroken) return null;
    try {
      let best = null;
      for (const s of pool) if (!best || s.busy < best.busy) best = s;
      if ((!best || best.busy > 0) && pool.length < par.workers) best = spawnWorker();
      return best;
    } catch (e) { poolBroken = true; return null; }
  }
  function dispatch(req) {
    const slot = engine.name === 'wasm' ? null : pickWorker();
    if (!slot) return new Promise((res) => setTimeout(() => { const t0 = performance.now(); res([engine.call(req), performance.now() - t0]); }, 0));
    return new Promise((res) => { const id = ++jobId; slot.busy++; slot.jobs.add(id); pending.set(id, (r, ms) => res([r, ms])); slot.w.postMessage({ id, req }); });
  }
  /** stop every background run now: busy workers are terminated (fresh ones start on the next request) */
  function cancelWork() {
    let n = 0;
    for (const slot of pool.slice()) {
      if (slot.busy <= 0) continue;
      try { slot.w.terminate(); } catch (e) { /* already gone */ }
      for (const id of slot.jobs) { const f = pending.get(id); pending.delete(id); if (f) { f({ error: 'Cancelled', cancelled: true }, 0); n++; } }
      pool.splice(pool.indexOf(slot), 1);
    }
    if (optUi.running) optUi.stop = true;
    if (typeof tol !== 'undefined' && tol.running) tol.running = false;
    toast(n ? 'Stopped ' + n + ' background run' + (n === 1 ? '' : 's') + '.' : 'Nothing was running.');
    if (refreshers[active]) setTimeout(() => { busy.n = 0; busyInc(0); }, 0);
  }
  // the auto rule: predicted serial time from the request's size (engine costUnits) and this device's
  // measured ms per unit (learnt from earlier runs of the same command); a worker costs ~15 ms of messaging,
  // a cold one ~250 ms to start; split over k workers when that saves at least 20 % and 150 ms
  // ms per cost unit on a typical laptop (measured with the conformance requests); refined per device by parLearn
  const PAR_DEFAULT_MS = { tolerance: 8e-3, nsc_trace: 5e-3, stock_match: 3e-3, eyebox: 1.2e-3, field_map: 2e-3 };
  function parPlan(req) {
    const units = engine.costUnits ? engine.costUnits(req) : (PTEngineJS.costUnits ? PTEngineJS.costUnits(req) : 0);
    const mpu = par.msPerUnit[req.cmd] || PAR_DEFAULT_MS[req.cmd] || 4e-3, serial = units * mpu;
    const info = { cmd: req.cmd, mode: par.mode, units, predicted_serial_ms: serial, workers: 1, predicted_ms: serial, split: false };
    if (!units || par.mode === 'off' || par.workers < 2 || engine.name === 'wasm' || poolBroken) return info;
    let best = 1, bestT = serial;
    for (let k = 2; k <= par.workers; k++) {
      const cold = Math.max(0, k - pool.filter((s) => !s.cold).length);
      const t = serial / k + 15 * k + 250 * Math.min(cold, k) / k;
      if (t < bestT) { best = k; bestT = t; }
    }
    if (par.mode === 'on') { best = par.workers; bestT = serial / best; }
    if (par.mode === 'on' || (best > 1 && bestT < 0.8 * serial && serial - bestT > 150)) Object.assign(info, { workers: best, predicted_ms: bestT, split: true });
    return info;
  }
  function showEngineChip() {
    const el = $('#engineChip'); if (!el) return;
    const p = engine.name === 'wasm' ? '' : ' · ' + (par.mode === 'off' ? 'serial' : par.mode + ' ×' + par.workers);
    el.replaceChildren('Engine: ', h('b', null, engine.name === 'wasm' ? 'Rust (WebAssembly)' : 'JavaScript port'), p);
  }
  function showParallelDialog() {
    const L = par.last;
    const body = [
      h('p', null, 'Heavy runs use a pool of background workers. Separate requests (grating scan points, several panels) are spread over the pool. A large tolerancing run, non-sequential Monte Carlo, stock-lens match, eye box or field map is split into parts that run side by side and are combined; the result is exactly the same as running it in one piece.'),
      h('div', { class: 'form' },
        select('Parallel runs', par.mode, [['auto', 'Auto: split when it is predicted to save time'], ['on', 'Always split'], ['off', 'Never split (one worker)']], (v) => { par.mode = v; parSave(); showEngineChip(); }, 'par-mode'),
        field('Workers', par.workers, (v) => { if (Number.isInteger(v) && v >= 1 && v <= 32) { par.workers = v; parSave(); showEngineChip(); } }, { id: 'par-workers' })),
      h('p', { class: 'hint' }, 'This device reports ' + hwThreads + ' hardware thread' + (hwThreads === 1 ? '' : 's') + '; the default pool is one less, at most 8. Auto predicts a run’s time from its size and this device’s measured speed (learnt from earlier runs), adds about 15 ms per worker for messaging and 250 ms to start a cold worker, and splits only when that saves at least 20 % and 150 ms.'),
      L ? h('p', { class: 'hint' }, 'Last ' + L.cmd + ': ' + (L.split ? 'split over ' + L.workers + ' workers (' + L.parts + ' parts)' : 'one worker') + ', predicted ' + num(L.predicted_serial_ms / 1000, 3) + ' s in one piece' + (L.split ? ', ' + num(L.predicted_ms / 1000, 3) + ' s split' : '') + '; took ' + num(L.elapsed_ms / 1000, 3) + ' s' + (L.work_ms ? ' (' + num(L.work_ms / 1000, 3) + ' s of work)' : '') + '.') : null,
      h('p', { class: 'hint' }, 'Build ' + (PTEngineJS.call({ cmd: 'version' }).version || APP_VERSION) + ' (internal; for bug reports).'),
      h('div', { class: 'acts' }, h('button', { class: 'btn sm', type: 'button', id: 'par-reset', onclick: () => { par.msPerUnit = {}; parSave(); toast('Speed estimates cleared'); } }, 'Forget measured speeds')),
    ];
    showDialog('Engine and parallel runs', body.filter(Boolean), 'parDlg');
  }
  function parLearn(cmd, units, ms) {
    if (!(units > 0 && ms > 0)) return;
    const v = ms / units, old = par.msPerUnit[cmd];
    par.msPerUnit[cmd] = old ? 0.6 * old + 0.4 * v : v;
    parSave();
  }
  // engine source for a worker: the material database (base64, decoded lazily inside the worker) + the engine
  function workerSource() {
    const db = document.getElementById('pt-riidb'), t = db ? db.textContent.trim() : 'null';
    return (t && t !== 'null' ? 'self.PT_RIIDB = ' + t + ';\n' : '') + document.getElementById('pt-engine').textContent;
  }

  // the header's interference line runs while background work is pending (after a short grace, so quick runs do not flicker)
  const busy = { n: 0, t: 0 };
  function busyInc(d) {
    busy.n = Math.max(0, busy.n + d);
    clearTimeout(busy.t); clearInterval(busy.iv);
    if (busy.n > 0) {
      if (!busy.t0 || d > 0 && busy.n === 1) busy.t0 = performance.now();
      busy.t = setTimeout(() => {
        document.body.classList.add('busy');
        const tick = () => { const sec = (performance.now() - busy.t0) / 1000, L = par.last && par.last.predicted_ms > 1500 && !par.last.elapsed_ms ? par.last : null; if (typeof sbWorking === 'function') sbWorking(sec, busy.n); };
        tick(); busy.iv = setInterval(tick, 500);
      }, 250);
    } else { busy.t0 = 0; document.body.classList.remove('busy'); if (typeof sbStatus === 'function') sbStatus(''); }
  }
  async function callAsync(req) { busyInc(1); try { return await callAsyncRun(req); } finally { busyInc(-1); } }
  async function callAsyncRun(req) {
    const info = parPlan(req), t0 = performance.now(), plan = info.split ? PTEngineJS.planParts(req, info.workers) : null;
    if (!plan) {
      const [r, ms] = await dispatch(req);
      if (info.units) { parLearn(req.cmd, info.units, ms); par.last = Object.assign(info, { elapsed_ms: performance.now() - t0 }); showEngineChip(); }
      return r;
    }
    try {
      const outs = await Promise.all(plan.parts.map((p) => dispatch(p)));
      const work = outs.reduce((t, o) => t + o[1], 0);
      const [r, ms] = await dispatch(plan.finish(outs.map((o) => o[0])));
      parLearn(req.cmd, info.units, work + ms);
      par.last = Object.assign(info, { elapsed_ms: performance.now() - t0, work_ms: work + ms, parts: plan.parts.length });
      showEngineChip();
      return r;
    } catch (e) { return { error: e.message }; }
  }
  const optUi = { running: false, stop: false, hist: [], now: null, start: null, undo: null, msg: '' };
  const VAR_COLS = [['curvature', 'R'], ['thickness', 't'], ['conic', 'k'], ['a4', 'a4'], ['a6', 'a6']];
  const OPT_GEO = { tilt: 1, decenter: 1, crystal_euler: 1 };
  const OPT_STATES = [['H', 'Horizontal', [1, 0, 0]], ['V', 'Vertical', [-1, 0, 0]], ['P', '+45°', [0, 1, 0]], ['M', '−45°', [0, -1, 0]], ['R', 'Right circular', [0, 0, 1]], ['L', 'Left circular', [0, 0, -1]], ['custom', 'Custom Stokes s₁ s₂ s₃', null]];
  function optStateVec(st) { const p = OPT_STATES.find((x) => x[0] === st.target); if (p && p[2]) return p[2]; const v = parseList(st.custom || ''); if (v.length !== 3 || !(Math.hypot(...v) > 0)) throw new Error('The custom output state needs three Stokes numbers, not all zero.'); return v; }
  const POL_OPS = [['ret', 'retardance', 'Retardance', 'deg', 0, 2, 'RMS over the rays of the retardance (geometric rotation removed), toward the target'],
    ['dia', 'diattenuation', 'Diattenuation', '', 0, 20, 'mean square diattenuation of the rays, toward the target'],
    ['leak', 'leak', 'Cross-polarized leak', '', 0, 100, 'fraction of each ray’s output field orthogonal to the input polarization (Lens tab; linear x if unpolarized), carried without polarization aberrations'],
    ['tmin', 'transmission_min', 'Transmission at least', '', 1, 10, 'penalises rays whose unpolarized transmission is below the target']];
  function optDefaults() {
    if (state.opt && state.opt.vars) {
      const o = state.opt; o.cvars = o.cvars || {};
      for (const [k, , , , v, w] of POL_OPS) if (!o[k]) o[k] = { on: false, value: v, weight: w };
      if (!o.state) o.state = { on: false, target: 'R', custom: '0, 0, 1', weight: 1 };
      if (!o.alg) o.alg = 'dls';
      if (!o.jac) o.jac = 'forward';
      return o;
    }
    const vars = {}, n = state.rows.length;
    state.rows.forEach((r, i) => { if (i < n - 1 && r.kind !== 'mesh' && r.radius) vars[i + ':curvature'] = {}; });
    if (n >= 2) vars[(n - 2) + ':thickness'] = {};
    let efl = null;
    try { const p = prescription(), fo = call({ cmd: 'first_order', prescription: p, wl: state.wl / 1000 }); efl = fo && Number.isFinite(fo.efl) ? +fo.efl.toFixed(3) : null; } catch (e) { efl = null; }
    state.opt = { vars, cvars: {}, spot: 1, efl: { on: efl !== null, value: efl === null ? 50 : efl, weight: 10 }, track: { on: false, value: 100, weight: 5 }, n: 5, iters: 40, ignoreAp: true };
    for (const [k, , , , v, w] of POL_OPS) state.opt[k] = { on: false, value: v, weight: w };
    state.opt.state = { on: false, target: 'R', custom: '0, 0, 1', weight: 1 };
    return state.opt;
  }
  function optVariables() {
    const o = optDefaults(), out = [];
    for (const key of Object.keys(o.vars)) {
      const [row, param, term] = key.split(':'), i = +row;
      if (!(i < state.rows.length)) { delete o.vars[key]; continue; }
      if (term !== undefined && !OPT_GEO[param] && !({ zernike: 'zernike', qcon: 'qcon', poly: 'polynomial' }[param] === state.rows[i].kind)) { delete o.vars[key]; continue; }
      if (param === 'crystal_euler' && !state.rows[i].cry) { delete o.vars[key]; continue; }
      const b = o.vars[key], v = { row: i, param };
      if (term !== undefined) v.term = +term;
      if (Number.isFinite(b.min)) v.min = b.min;
      if (Number.isFinite(b.max)) v.max = b.max;
      out.push(v);
    }
    const colOf = (p) => { const j = VAR_COLS.findIndex((c) => c[0] === p); return j < 0 ? VAR_COLS.length : j; };
    out.sort((a, b) => a.row - b.row || colOf(a.param) - colOf(b.param) || (a.term || 0) - (b.term || 0));
    // coating layers: one variable per (coating, layer), tied across every surface that uses the coating
    for (const key of Object.keys(o.cvars)) {
      const sep = key.lastIndexOf('|'), name = key.slice(0, sep), k = +key.slice(sep + 1), items = state.coatings[name];
      const uses = state.rows.map((r, i) => [r, i]).filter(([r]) => r.coating === name);
      if (!items || !items[k] || items[k].t === 'repeat' || !uses.length) { delete o.cvars[key]; continue; }
      const wireK = (r) => (r.flip ? items.length - 1 - k : k), [r0, i0] = uses[0], b = o.cvars[key];
      const v = { row: i0, param: 'layer_nm', layer: wireK(r0), tied: uses.slice(1).map(([r, i]) => [i, wireK(r)]), _coat: name, _k: k };
      if (Number.isFinite(b.min)) v.min = b.min;
      if (Number.isFinite(b.max)) v.max = b.max;
      out.push(v);
    }
    return out;
  }
  function applyVariables(vs, asked) {
    for (const [j, v] of vs.entries()) {
      const r = state.rows[v.row];
      if (v.param === 'layer_nm') { const a = asked && asked[j], it = a ? state.coatings[a._coat] && state.coatings[a._coat][a._k] : null; if (it) { it.mode = 'nm'; it.v = +v.value.toPrecision(7); } continue; }
      if (v.param === 'curvature') r.radius = Math.abs(v.value) < 1e-15 ? null : +(1 / v.value).toPrecision(12);
      else if (v.param === 'thickness') r.thickness = +v.value.toPrecision(12);
      else if (v.param === 'conic') r.conic = +v.value.toPrecision(12);
      else if (v.param === 'zernike' || v.param === 'qcon') { const key = v.param === 'zernike' ? 'zern' : 'qc', t = v.term || 0; r[key] = (r[key] || []).slice(); while (r[key].length <= t) r[key].push(0); r[key][t] = +v.value.toPrecision(12); }
      else if (v.param === 'tilt') r[['tx', 'ty', 'tz'][v.term || 0]] = +v.value.toPrecision(10);
      else if (v.param === 'decenter') r[['dx', 'dy'][v.term || 0]] = +v.value.toPrecision(10);
      else if (v.param === 'crystal_euler') { r.cryEuler = (r.cryEuler || [0, 0, 0]).slice(); r.cryEuler[v.term || 0] = +v.value.toPrecision(10); }
      else if (v.param === 'poly') { const t = v.term || 0; if (r.poly && r.poly[t]) { r.poly = r.poly.map((q) => q.slice()); r.poly[t][2] = +v.value.toPrecision(12); } }
      else { const k = { a4: 0, a6: 1 }[v.param]; r.asph = (r.asph || []).slice(); while (r.asph.length <= k) r.asph.push(0); r.asph[k] = +v.value.toPrecision(12); }
    }
  }
  // ── several configurations in one merit (0.21) ──
  const MC_OF_PARAM = { curvature: 'radius', thickness: 'thickness', conic: 'conic' };
  const mcMulti = () => !!(state.mc && state.mc.configs.length > 1);
  const optAllCfg = (o) => mcMulti() && o.mcMode === 'all';
  /** Index of the multi-configuration parameter that a variable changes, or -1 (shared by every configuration). */
  function mcParamOf(v) {
    const key = MC_OF_PARAM[v.param], r = state.rows[v.row];
    return key && r && state.mc ? state.mc.params.findIndex((p) => p.uid === r.uid && p.key === key) : -1;
  }
  /** Per-configuration settings (weight, EFL target), one entry per configuration. */
  function optCfgSet(o) {
    const n = state.mc.configs.length;
    o.mcCfg = (o.mcCfg || []).slice(0, n);
    while (o.mcCfg.length < n) o.mcCfg.push({ weight: 1, efl: o.efl.value });
    return o.mcCfg;
  }
  /** Variables expanded for all configurations: a variable on a configuration parameter becomes one per configuration. */
  function optVariablesAll(vars) {
    const out = [];
    for (const v of vars) {
      if (v.param !== 'layer_nm' && mcParamOf(v) >= 0) state.mc.configs.forEach((_, k) => out.push(Object.assign({}, v, { config: k })));
      else out.push(v);
    }
    return out;
  }
  /** Write optimiser results: shared and active-configuration values into the rows, others into the configuration table. */
  function applyVariablesAll(res, asked) {
    const mc = state.mc, here = [], hereAsked = [];
    res.forEach((v, j) => {
      if (!Number.isInteger(v.config) || v.config === mc.active) { here.push(v); hereAsked.push(asked[j]); return; }
      const pi = mcParamOf(v); if (pi < 0) return;
      const val = v.param === 'curvature' ? (Math.abs(v.value) < 1e-15 ? null : +(1 / v.value).toPrecision(12)) : +v.value.toPrecision(12);
      mc.configs[v.config].values[pi] = val;
    });
    applyVariables(here, hereAsked);
  }
  // ── merit function editor: user-defined operands from any analysis (0.25) ──
  const MF_Q = [
    ['efl', 'EFL', 'mm', () => ({ cmd: 'first_order' }), 'efl'],
    ['bfl', 'Paraxial focus beyond the image surface', 'mm', () => ({ cmd: 'first_order' }), 'bfl'],
    ['dist', 'Distortion, worst field', '%', () => ({ cmd: 'field_curves' }), 'curves[*].distortion_percent', 'maxabs'],
    ['fct', 'Tangential field curvature, worst', 'mm', () => ({ cmd: 'field_curves' }), 'curves[*].tangential', 'maxabs'],
    ['fcs', 'Sagittal field curvature, worst', 'mm', () => ({ cmd: 'field_curves' }), 'curves[*].sagittal', 'maxabs'],
    ['w040', 'Seidel spherical W040', 'waves', () => ({ cmd: 'seidel' }), 'wavefront_waves.W040'],
    ['w131', 'Seidel coma W131', 'waves', () => ({ cmd: 'seidel' }), 'wavefront_waves.W131'],
    ['w222', 'Seidel astigmatism W222', 'waves', () => ({ cmd: 'seidel' }), 'wavefront_waves.W222'],
    ['axc', 'Axial colour (paraxial)', 'mm', () => ({ cmd: 'seidel' }), 'longitudinal_mm.axial_color'],
    ['latc', 'Lateral colour (paraxial)', 'mm', () => ({ cmd: 'seidel' }), 'transverse_mm.lateral_color'],
    ['mtft', 'MTF, tangential, at a frequency', '', (q) => ({ cmd: 'mtf', field_index: q.field || 0, nu_max: q.nu, nu_steps: 2, n: 17, m: 64 }), 'tangential[-1]'],
    ['mtfs', 'MTF, sagittal, at a frequency', '', (q) => ({ cmd: 'mtf', field_index: q.field || 0, nu_max: q.nu, nu_steps: 2, n: 17, m: 64 }), 'sagittal[-1]'],
    ['custom', 'Custom request…', '', null, '']];
  const mfQ = (id) => MF_Q.find((x) => x[0] === id) || MF_Q[MF_Q.length - 1];
  /** Wire form of the custom operands: the request is built from the current design and source. */
  function mfWire(o) {
    const out = [];
    for (const q of o.custom || []) {
      const d = mfQ(q.q);
      let cmd, path, agg;
      if (d[0] === 'custom') {
        try { cmd = JSON.parse(q.json || '{}'); } catch (e) { throw new Error('Custom operand: the request is not valid JSON'); }
        if (!cmd || typeof cmd.cmd !== 'string') throw new Error('Custom operand: the request needs a "cmd"');
        const base = traceReq(cmd.cmd, {}); delete base.prescription;
        cmd = Object.assign(base, cmd); path = q.path || ''; agg = q.agg || 'mean';
      } else {
        const extra = d[3](q), base = traceReq(extra.cmd, {}); delete base.prescription;
        cmd = Object.assign(base, extra); path = d[4]; agg = d[5] || 'mean';
      }
      out.push({ cmd, path, agg, op: q.op || 'target', value: q.value, weight: q.weight });
    }
    return out;
  }
  function mfForm(o) {
    o.custom = o.custom || [];
    const now = optUi.now && optUi.now.custom, was = optUi.start && optUi.start.custom;
    const numIn = (obj, key, lab, w) => { const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', style: 'width:' + (w || 70) + 'px;min-height:30px;padding:3px 5px;font-size:12px', value: obj[key] === undefined || obj[key] === null ? '' : String(obj[key]), 'aria-label': lab });
      inp.disabled = optUi.running; inp.addEventListener('change', () => { const v = Number(inp.value); if (!Number.isFinite(v)) { toast('Enter a number'); inp.value = String(obj[key]); return; } obj[key] = v; save(); }); return inp; };
    const rows = o.custom.map((q, k) => {
      const d = mfQ(q.q);
      const sel = h('select', { 'aria-label': 'Quantity of operand ' + (k + 1), style: 'flex:1;min-width:0' }, MF_Q.map(([id, lab, unit]) => { const op = h('option', { value: id }, lab + (unit ? ' (' + unit + ')' : '')); if (id === d[0]) op.selected = true; return op; }));
      sel.disabled = optUi.running;
      sel.addEventListener('change', () => { q.q = sel.value; if (sel.value.startsWith('mtf') && !(q.nu > 0)) { q.nu = 50; q.field = 0; } save(); renderOpt(); });
      const opSel = h('select', { 'aria-label': 'Kind of operand ' + (k + 1) }, [['target', '='], ['min', '≥'], ['max', '≤']].map(([v, t]) => { const op = h('option', { value: v }, t); if ((q.op || 'target') === v) op.selected = true; return op; }));
      opSel.disabled = optUi.running;
      opSel.addEventListener('change', () => { q.op = opSel.value; save(); });
      const fmt = (a) => (a && a[k] !== null && a[k] !== undefined && Number.isFinite(a[k]) ? num(a[k], 5) : '—');
      const extra = [];
      if (d[0].startsWith('mtf')) extra.push(h('div', { class: 'hint', style: 'margin-top:4px;display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, 'at', numIn(q, 'nu', 'Frequency of operand ' + (k + 1), 60), 'cycles/mm, field', numIn(q, 'field', 'Field number of operand ' + (k + 1) + ' (0 = first)', 40), '(0 = first)'));
      if (d[0] === 'custom') {
        const ta = h('textarea', { rows: 2, style: 'width:100%;box-sizing:border-box;font:12px var(--mono);margin-top:6px;padding:5px;border:1px solid var(--line);border-radius:6px;background:var(--field, transparent);color:inherit', placeholder: '{"cmd": "pop", "fiber": {"mfd_um": 10.4}}', 'aria-label': 'Request of operand ' + (k + 1) }, q.json || '');
        ta.disabled = optUi.running; ta.addEventListener('change', () => { q.json = ta.value; save(); });
        const pin = h('input', { type: 'text', class: 'in', style: 'width:180px;min-height:30px;padding:3px 5px;font:12px var(--mono)', placeholder: 'e.g. planes[-1].power', value: q.path || '', 'aria-label': 'Output path of operand ' + (k + 1) });
        pin.disabled = optUi.running; pin.addEventListener('change', () => { q.path = pin.value.trim(); save(); });
        const ag = h('select', { 'aria-label': 'Aggregate of operand ' + (k + 1) }, ['mean', 'max', 'min', 'maxabs', 'rms', 'sum'].map((v) => { const op = h('option', { value: v }, v); if ((q.agg || 'mean') === v) op.selected = true; return op; }));
        ag.disabled = optUi.running; ag.addEventListener('change', () => { q.agg = ag.value; save(); });
        extra.push(ta, h('div', { class: 'hint', style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:4px' }, 'output', pin, 'over several values:', ag));
      }
      return h('div', { class: 'mfop', style: 'border:1px solid var(--line);border-radius:8px;padding:8px;margin-bottom:6px' },
        h('div', { style: 'display:flex;gap:6px;align-items:center' }, h('span', { class: 'hint', style: 'min-width:16px' }, String(k + 1)), sel,
          h('button', { class: 'btn sm danger', type: 'button', style: 'margin-left:auto', disabled: optUi.running, 'aria-label': 'Remove operand ' + (k + 1), onclick: () => { o.custom.splice(k, 1); save(); renderOpt(); } }, '×')),
        h('div', { class: 'hint', style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:6px' }, opSel, numIn(q, 'value', 'Target of operand ' + (k + 1)), 'weight', numIn(q, 'weight', 'Weight of operand ' + (k + 1), 54),
          h('span', { style: 'margin-left:auto;font-family:var(--mono);color:var(--ink)' }, 'now ' + fmt(now)), was ? h('span', { style: 'font-family:var(--mono)' }, 'was ' + fmt(was)) : null),
        ...extra);
    });
    const add = () => {
      let v = 0;
      try { const fo = call({ cmd: 'first_order', prescription: prescription(), wl: state.wl / 1000 }); if (fo && Number.isFinite(fo.efl)) v = +fo.efl.toFixed(3); } catch (e) { v = 0; }
      o.custom.push({ q: 'efl', op: 'target', value: v, weight: 1 }); save(); renderOpt();
    };
    return h('div', null, h('div', { class: 'subh', style: 'margin-top:6px' }, 'Operands'),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'Any quantity the analyses compute, held to a target (=) or a limit (≥, ≤) with a weight; each adds (value − target)² × weight² to the merit (limits only when broken). "Custom request" runs any command (its JSON, without the prescription, which is the design being optimised) and picks a number from its output by a path such as planes[-1].power or curves[*].tangential (* takes every element). Values update after each iteration.'),
      ...rows,
      h('div', { class: 'acts', style: 'margin-top:6px' }, h('button', { class: 'btn sm', type: 'button', id: 'mf-add', disabled: optUi.running, onclick: add }, 'Add operand')));
  }
  function buildOpt() {
    return h('section', { class: 'tab split', id: 'tab-opt' },
      h('div', { class: 'col' },
        h('div', { class: 'panel' }, h('h2', null, 'Variables', h('span', { class: 'status', id: 'optVarCount' })), h('div', { class: 'body', id: 'optVars' })),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Progress', h('span', { class: 'status', id: 'optStatus' })), h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:6px' }, h('div', { class: 'chartbox', style: 'min-height:190px' }, h('canvas', { id: 'optChart', 'aria-label': 'Merit function against iteration' }))))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'optTiles' }),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Merit function'), h('div', { class: 'body', id: 'optForm' }))));
  }
  function renderOpt() {
    const o = optDefaults(), n = state.rows.length;
    const box = (i, param) => {
      const key = i + ':' + param, c = h('input', { type: 'checkbox', id: 'ov-' + i + '-' + param, 'aria-label': param + ' of surface ' + (i + 1) });
      c.checked = !!o.vars[key];
      c.disabled = optUi.running;
      c.addEventListener('change', () => { if (c.checked) o.vars[key] = {}; else delete o.vars[key]; save(); renderOpt(); });
      return c;
    };
    // freeform coefficients varied: 1-based term numbers, e.g. "4, 9-11"
    const ffTerms = (i, r) => {
      const param = { zernike: 'zernike', qcon: 'qcon', polynomial: 'poly' }[r.kind];
      if (!param) return '—';
      const cur = Object.keys(o.vars).filter((k) => k.startsWith(i + ':' + param + ':')).map((k) => +k.split(':')[2] + 1).sort((a, b) => a - b);
      const inp = h('input', { type: 'text', class: 'in', id: 'ov-' + i + '-ff', style: 'width:96px;min-height:30px;padding:3px 5px;font-size:12px', placeholder: param === 'qcon' ? 'e.g. 1-3' : 'e.g. 4, 9', value: cur.join(', '), 'aria-label': 'freeform terms of surface ' + (i + 1) + ' to vary' });
      inp.disabled = optUi.running;
      inp.addEventListener('change', () => {
        const want = new Set();
        for (const part of inp.value.split(/[,;\s]+/).filter((x) => x)) {
          const m = part.match(/^(\d+)(?:-(\d+))?$/);
          if (!m) { toast('Terms are numbers or ranges such as 4, 9-11'); return; }
          for (let t = +m[1]; t <= +(m[2] || m[1]) && t <= 400; t++) if (t >= 1) want.add(t - 1);
        }
        const nmax = param === 'poly' ? (r.poly || []).length : 400;
        for (const k of Object.keys(o.vars)) if (k.startsWith(i + ':' + param + ':')) delete o.vars[k];
        for (const t of want) if (t < nmax) o.vars[i + ':' + param + ':' + t] = {};
        save(); renderOpt();
      });
      return inp;
    };
    const geoBox = (i, param, term, lab) => {
      const key = i + ':' + param + ':' + term, c = h('input', { type: 'checkbox', id: 'ov-' + i + '-' + param + term, 'aria-label': lab + ' of surface ' + (i + 1), title: lab });
      c.checked = !!o.vars[key]; c.disabled = optUi.running;
      c.addEventListener('change', () => { if (c.checked) o.vars[key] = {}; else delete o.vars[key]; save(); renderOpt(); });
      return c;
    };
    const bound = (i, which) => {
      const b = o.vars[i + ':thickness'];
      const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', style: 'width:64px;min-height:30px;padding:3px 5px;font-size:12px', placeholder: which, value: b && Number.isFinite(b[which]) ? String(b[which]) : '', 'aria-label': which + ' thickness of surface ' + (i + 1) });
      inp.addEventListener('change', () => { const v = inp.value.trim() === '' ? null : Number(inp.value); if (v !== null && !Number.isFinite(v)) { toast('Bounds must be numbers'); return; } b[which] = v; save(); });
      return inp;
    };
    const rows = state.rows.map((r, i) => {
      const std = r.kind === 'standard', canR = r.kind !== 'mesh' && i < n, canT = i < n - 1;
      return h('tr', null, h('td', { style: 'text-align:left' }, (i + 1) + ' ' + (r.name || '')),
        h('td', null, canR ? box(i, 'curvature') : '—'),
        h('td', null, canT ? box(i, 'thickness') : '—', ' ', canT && o.vars[i + ':thickness'] ? [bound(i, 'min'), ' ', bound(i, 'max')] : null),
        h('td', null, std || r.kind === 'polynomial' || r.kind === 'zernike' || r.kind === 'qcon' ? box(i, 'conic') : '—'), h('td', null, std ? box(i, 'a4') : '—'), h('td', null, std ? box(i, 'a6') : '—'),
        h('td', null, ffTerms(i, r)),
        h('td', { style: 'white-space:nowrap' }, geoBox(i, 'tilt', 0, 'tilt x'), ' ', geoBox(i, 'tilt', 1, 'tilt y')),
        h('td', { style: 'white-space:nowrap' }, geoBox(i, 'decenter', 0, 'decentre x'), ' ', geoBox(i, 'decenter', 1, 'decentre y')),
        h('td', null, r.cry ? geoBox(i, 'crystal_euler', 0, 'crystal angle φ') : '—'));
    });
    const count = optVariables().length;
    $('#optVarCount').textContent = count + ' selected';
    $('#optVars').replaceChildren(
      h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Tick what the optimiser may change. R varies the curvature (so a surface may pass through flat), t the distance to the next surface (give bounds to keep glass and air gaps sensible), k the conic constant, a4 and a6 the first asphere terms; Freeform terms lists the Zernike (Z1 = 1), Q-con (a₀ = 1) or polynomial (line number) coefficients to vary; tilt and decentre move a surface (degrees, mm), crystal φ turns a crystal’s axes about z. The thickness before the image surface is the image distance.'),
      h('div', { class: 'rtable' }, h('table', { style: 'width:100%' }, h('thead', null, h('tr', null, ['Surface', 'R', 't (min, max)', 'k', 'a4', 'a6', 'Freeform terms', 'Tilt x, y', 'Decentre x, y', 'Crystal φ'].map((c, j) => h('th', { style: j ? '' : 'text-align:left' }, c)))), h('tbody', null, rows))),
      h('div', { class: 'acts', style: 'margin-top:8px' },
        h('button', { class: 'btn sm', type: 'button', disabled: optUi.running, onclick: () => { state.rows.forEach((r, i) => { if (i < n - 1 && r.kind !== 'mesh') o.vars[i + ':curvature'] = o.vars[i + ':curvature'] || {}; }); save(); renderOpt(); } }, 'All curvatures'),
        h('button', { class: 'btn sm', type: 'button', disabled: optUi.running, onclick: () => { if (n >= 2) o.vars[(n - 2) + ':thickness'] = o.vars[(n - 2) + ':thickness'] || {}; save(); renderOpt(); } }, 'Image distance'),
        h('button', { class: 'btn sm danger', type: 'button', disabled: optUi.running, onclick: () => { o.vars = {}; o.cvars = {}; save(); renderOpt(); } }, 'Clear')),
      coatVarTable(o));
    const num0 = (obj, key) => (v) => { obj[key] = v; save(); };
    const ck = (label, obj, id) => h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id }); c.checked = !!obj.on; c.addEventListener('change', () => { obj.on = c.checked; save(); renderOpt(); }); return c; })(), label);
    $('#optForm').replaceChildren(...[
      h('p', { class: 'hint', style: 'margin-bottom:8px' }, 'Minimises the RMS spot radius over every field and wavelength of the current ray source (a grid across the pupil, aimed at the stop if rays fill the stop), plus the targets ticked below and the operands you add. A spot weight of 0 leaves only the targets. Method: damped least squares is the robust default; the trust region usually needs fewer traces and moves better along a bound that stops other variables; Nelder–Mead needs no derivatives, for a few variables when the merit is noisy or kinked (it runs as one search, without the live plot).'),
      h('div', { class: 'form' },
        field('Spot weight', o.spot, (v) => { if (v >= 0) o.spot = v; save(); }, { id: 'opt-spot' }),
        select('Rays across the pupil', String(o.n), [['3', '3 × 3'], ['5', '5 × 5'], ['7', '7 × 7'], ['9', '9 × 9']], (v) => { o.n = +v; save(); }, 'opt-n'),
        field('Most iterations', o.iters, (v) => { o.iters = clamp(Math.round(v || 1), 1, 500); save(); }, { id: 'opt-iters' }),
        select('Method', o.alg || 'dls', [['dls', 'Damped least squares'], ['trust_region', 'Trust region (dogleg)'], ['nelder_mead', 'Nelder–Mead simplex']], (v) => { o.alg = v; save(); renderOpt(); }, 'opt-alg'),
        o.alg === 'nelder_mead' ? null : select('Derivatives', o.jac || 'forward', [['forward', 'Forward differences'], ['central', 'Central differences (2× cost)']], (v) => { o.jac = v; save(); }, 'opt-jac')),
      h('div', { class: 'acts' }, ck('Hold the focal length (target starts at the current EFL)', o.efl, 'opt-efl-on')),
      o.efl.on ? h('div', { class: 'form' }, field('EFL target (mm)', o.efl.value, num0(o.efl, 'value'), { id: 'opt-efl' }), field('Weight', o.efl.weight, num0(o.efl, 'weight'), { id: 'opt-eflw' })) : null,
      h('div', { class: 'acts' }, ck('Limit the total track', o.track, 'opt-track-on')),
      o.track.on ? h('div', { class: 'form' }, field('Longest track (mm)', o.track.value, num0(o.track, 'value'), { id: 'opt-track' }), field('Weight', o.track.weight, num0(o.track, 'weight'), { id: 'opt-trackw' })) : null,
      mcMulti() ? optCfgForm(o) : null,
      h('div', { class: 'subh', style: 'margin-top:6px' }, 'Polarization targets'),
      ...POL_OPS.flatMap(([k, , label, unit, , , hint]) => [h('div', { class: 'acts' }, ck(label, o[k], 'opt-' + k + '-on')),
        o[k].on ? h('div', { class: 'form' }, field('Target' + (unit ? ' (°)' : ''), o[k].value, num0(o[k], 'value'), { id: 'opt-' + k + 'v' }), field('Weight', o[k].weight, num0(o[k], 'weight'), { id: 'opt-' + k + 'w' }), h('p', { class: 'hint', style: 'grid-column:1/-1;margin:0' }, hint)) : null]),
      h('div', { class: 'acts' }, ck('Output polarization state', o.state, 'opt-state-on')),
      o.state.on ? h('div', { class: 'form' }, select('Target state', o.state.target, OPT_STATES.map((x) => [x[0], x[1]]), (v) => { o.state.target = v; save(); renderOpt(); }, 'opt-state-t'),
        o.state.target === 'custom' ? field('s₁ s₂ s₃', o.state.custom, (v) => { o.state.custom = String(v || ''); save(); }, { text: true, id: 'opt-state-c' }) : null,
        field('Weight', o.state.weight, num0(o.state, 'weight'), { id: 'opt-state-w' }),
        h('p', { class: 'hint', style: 'grid-column:1/-1;margin:0' }, 'drives every ray’s output state (Lens-tab input polarization, linear x if unpolarized) toward this point on the Poincaré sphere; the residual is the angle on the sphere. Pair it with tilt, decentre, crystal-angle or coating-layer variables.')) : null,
      mfForm(o),
      h('div', { class: 'acts' }, h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id: 'opt-ign' }); c.checked = !!o.ignoreAp; c.addEventListener('change', () => { o.ignoreAp = c.checked; save(); }); return c; })(), 'Ignore clear apertures except the stop')),
      h('div', { class: 'acts', style: 'margin-top:4px' },
        h('button', { class: 'btn pri', type: 'button', disabled: optUi.running || !count, onclick: runOpt }, optUi.running ? 'Optimising…' : 'Optimize'),
        h('button', { class: 'btn', type: 'button', disabled: !optUi.running, onclick: () => { optUi.stop = true; } }, 'Stop'),
        h('button', { class: 'btn', type: 'button', disabled: optUi.running || !optUi.undo, onclick: () => { state.rows = optUi.undo; if (optUi.undoMc !== undefined) state.mc = optUi.undoMc; optUi.undo = null; optUi.msg = 'Restored the design from before the last run.'; changed(true); renderOpt(); } }, 'Undo')),
      globalForm(o, count)].filter(Boolean));
    const n0 = optUi.now, s0 = optUi.start, f = (d, k, dig) => (d && d[k] !== null && d[k] !== undefined && Number.isFinite(d[k]) ? num(d[k], dig) : '—');
    $('#optTiles').replaceChildren(
      tile('Merit', optUi.hist.length ? num(optUi.hist[optUi.hist.length - 1], 4) : '—', optUi.hist.length ? 'from ' + num(optUi.hist[0], 4) : 'run to see'),
      tile('RMS spot', f(n0, 'rms_um', 2), s0 ? 'µm, was ' + f(s0, 'rms_um', 2) : 'µm, all fields'),
      tile('EFL', f(n0, 'efl', 3), s0 ? 'mm, was ' + f(s0, 'efl', 3) : 'mm'),
      tile('Track', f(n0, 'track', 2), s0 ? 'mm, was ' + f(s0, 'track', 2) : 'mm'),
      tile('Iterations', String(Math.max(optUi.hist.length - 1, 0)), n0 && n0.failed ? n0.failed + ' rays fail' : optUi.msg ? '' : ' '),
      ...(o.state && o.state.on ? [tile('State error', f(n0, 'state_err_mean_deg', 3), s0 ? '° on the sphere, was ' + f(s0, 'state_err_mean_deg', 3) : '° mean, on the sphere')] : []),
      ...(POL_OPS.some(([k]) => o[k].on) ? [tile('Retardance RMS', f(n0, 'ret_rms_deg', 4), s0 ? '°, was ' + f(s0, 'ret_rms_deg', 4) : '°, ray RMS'), tile('Diattenuation', f(n0, 'dia_mean', 5), s0 ? 'mean, was ' + f(s0, 'dia_mean', 5) : 'ray mean'),
        tile('Leak', f(n0, 'leak_mean', 6), s0 ? 'mean, was ' + f(s0, 'leak_mean', 6) : 'ray mean'), tile('Transmission', f(n0, 't_mean', 4), s0 ? 'mean, was ' + f(s0, 't_mean', 4) : 'ray mean, unpolarized')] : []),
      ...(optAllCfg(o) && optUi.cfgNow && optUi.cfgNow.length === state.mc.configs.length ? state.mc.configs.map((c, k) => tile(c.name || 'Config ' + (k + 1), f(optUi.cfgNow[k], 'rms_um', 2) + ' µm', 'EFL ' + f(optUi.cfgNow[k], 'efl', 3) + ' mm' + (optUi.cfgStart ? ' · was ' + f(optUi.cfgStart[k], 'rms_um', 2) + ' µm' : ''))) : []));
    $('#optStatus').textContent = optUi.msg;
    drawOptChart();
  }
  function optCfgForm(o) {
    const mc = state.mc, all = optAllCfg(o);
    const sel = select('Configurations', all ? 'all' : 'active', [['active', 'Active configuration only (' + (mc.configs[mc.active].name || 'Config ' + (mc.active + 1)) + ')'], ['all', 'All ' + mc.configs.length + ' configurations together']], (v) => { o.mcMode = v; save(); renderOpt(); }, 'opt-mc');
    if (!all) return h('div', { class: 'form' }, sel);
    const cs = optCfgSet(o), nIn = (obj, key, id, lab) => { const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', style: 'width:84px;min-height:30px;padding:3px 6px', value: String(obj[key]), id, 'aria-label': lab });
      inp.addEventListener('change', () => { const v = Number(inp.value); if (!Number.isFinite(v) || (key === 'weight' && v < 0)) { toast('Enter a number'); inp.value = String(obj[key]); return; } obj[key] = v; save(); }); return inp; };
    const nPer = optVariables().filter((v) => v.param !== 'layer_nm' && mcParamOf(v) >= 0).length;
    const useEfl = () => { cs.forEach((c, k) => { try { const fo = call({ cmd: 'first_order', prescription: withRows(rowsOf(k), () => prescription()), wl: state.wl / 1000 }); if (fo && Number.isFinite(fo.efl)) c.efl = +fo.efl.toFixed(3); } catch (e) { /* keep */ } }); save(); renderOpt(); };
    return h('div', null, h('div', { class: 'form' }, sel),
      h('p', { class: 'hint', style: 'margin:2px 0 6px' }, 'One merit summed over every configuration, each traced with the current ray source and multiplied by its weight. Ticked variables that are configuration parameters (Configs panel: thickness, radius, conic) are varied separately in each configuration' + (nPer ? ' (' + nPer + ' here)' : '') + '; all others are shared.' + (o.efl.on ? ' The EFL targets in the table replace the single target above (same weight).' : '')),
      h('div', { class: 'rtable' }, h('table', { style: 'width:100%' },
        h('thead', null, h('tr', null, h('th', { style: 'text-align:left' }, 'Configuration'), h('th', null, 'Weight'), o.efl.on ? h('th', null, 'EFL target (mm)') : null)),
        h('tbody', null, mc.configs.map((c, k) => h('tr', null, h('td', { style: 'text-align:left' }, (k + 1) + ' ' + (c.name || ''), k === mc.active ? h('span', { class: 'hint' }, ' · active') : null),
          h('td', null, nIn(cs[k], 'weight', 'opt-mcw-' + k, 'Weight of configuration ' + (k + 1))), o.efl.on ? h('td', null, nIn(cs[k], 'efl', 'opt-mce-' + k, 'EFL target of configuration ' + (k + 1))) : null))))),
      o.efl.on ? h('div', { class: 'acts', style: 'margin-top:6px' }, h('button', { class: 'btn sm', type: 'button', onclick: useEfl }, 'Targets from current EFLs')) : null);
  }
  /** Coating layers the optimiser may thicken or thin, one row per coating in use. */
  function coatVarTable(o) {
    const used = [...new Set(state.rows.map((r) => r.coating).filter((c) => c && state.coatings[c]))];
    if (!used.length) return h('p', { class: 'hint', style: 'margin-top:10px' }, 'No surface has a coating, so there are no layer thicknesses to vary.');
    const rows = used.map((name) => {
      const items = state.coatings[name], on = state.rows.map((r, i) => (r.coating === name ? i + 1 : 0)).filter(Boolean);
      return h('tr', null, h('td', { style: 'text-align:left' }, name, h('div', { class: 'hint' }, 'surface' + (on.length > 1 ? 's ' : ' ') + on.join(', '))),
        h('td', { style: 'text-align:left' }, h('div', { class: 'layerboxes' }, items.map((it, k) => {
          if (it.t === 'repeat') return h('span', { class: 'hint', title: 'Repeated groups cannot be varied' }, '×' + it.times);
          const key = name + '|' + k, c = h('input', { type: 'checkbox', id: 'oc-' + nid('l'), 'aria-label': 'Layer ' + (k + 1) + ' of ' + name });
          c.checked = !!o.cvars[key]; c.disabled = optUi.running;
          c.addEventListener('change', () => { if (c.checked) o.cvars[key] = { min: 0 }; else delete o.cvars[key]; save(); renderOpt(); });
          const mn = it.kind === 'biaxial' ? 'birefringent' : String(it.material || ''); return h('label', { class: 'lbox', title: mn + ', ' + (it.mode === 'qwot' ? 'quarter-wave at ' + it.v + ' nm' : it.v + ' nm') }, c, String(k + 1), h('small', null, mn.replace(/^n=/, ''))); }))));
    });
    return h('div', { style: 'margin-top:12px' }, h('div', { class: 'subh' }, 'Coating layers'),
      h('p', { class: 'hint', style: 'margin:4px 0 6px' }, 'Tick layers whose physical thickness may change (kept ≥ 0). A coating used on several surfaces changes on all of them; quarter-wave layers become nanometre thicknesses.'),
      h('div', { class: 'rtable' }, h('table', { style: 'width:100%' }, h('thead', null, h('tr', null, h('th', { style: 'text-align:left' }, 'Coating'), h('th', { style: 'text-align:left' }, 'Layers (front first)'))), h('tbody', null, rows))));
  }
  function drawOptChart() {
    if (active !== 'opt') return;
    const cv = $('#optChart');
    if (optUi.hist.length < 2) { const { g, w, h: hh } = fitCanvas(cv); g.fillStyle = css('--mute'); g.font = '13px ' + css('--body'); g.fillText('The merit function will be plotted here, on a log scale.', 12, 24); return; }
    const y = optUi.hist.map((m) => Math.log10(Math.max(m, 1e-30)));
    lineChart(cv, { x: y.map((_, i) => i), xlabel: 'Iteration', series: [{ name: 'log₁₀ merit', y, color: css('--accent') }] });
  }
  async function runOpt() {
    const o = optDefaults(), vars = optVariables();
    if (!vars.length || optUi.running) return;
    const all = optAllCfg(o), wire = all ? optVariablesAll(vars) : vars;
    snapshot('Before optimisation', true);
    histRecord(true); hist.hold = 'start'; optUi.undo = clone(state.rows); optUi.undoMc = state.mc ? clone(state.mc) : null; optUi.running = true; optUi.stop = false; optUi.hist = []; optUi.msg = 'starting…';
    renderOpt();
    let lambda = 1e-3, radius = 1;
    const alg = o.alg || 'dls', once = alg === 'nelder_mead';
    const operands = { spot_weight: o.spot };
    if (o.efl.on) operands.efl = { value: o.efl.value, weight: o.efl.weight };
    if (o.track.on) operands.track_max = { value: o.track.value, weight: o.track.weight };
    for (const [k, wire] of POL_OPS) if (o[k].on) operands[wire] = { value: o[k].value, weight: o[k].weight };
    if (o.state && o.state.on) { try { operands.state_error = { target: optStateVec(o.state), weight: o.state.weight }; } catch (e) { optUi.running = false; hist.hold = null; optUi.msg = e.message; renderOpt(); return; } }
    try { const cu = mfWire(o); if (cu.length) operands.custom = cu; } catch (e) { optUi.running = false; hist.hold = null; optUi.msg = e.message; renderOpt(); return; }
    const t0 = performance.now();
    let it = 0;
    for (; it < o.iters && !optUi.stop; it++) {
      // DLS and the trust region run one iteration per call (live plot, Stop), carrying λ or the radius;
      // Nelder–Mead runs as one call, since a fresh simplex every iteration would undo its progress
      const extra = { n: o.n, variables: wire, operands, ignore_apertures: o.ignoreAp, max_iter: once ? o.iters : 1, algorithm: alg };
      if (alg === 'dls') extra.lambda = lambda; else if (alg === 'trust_region') extra.radius = radius;
      if (!once && o.jac === 'central') extra.jacobian = 'central';
      if (all) {
        const cs = optCfgSet(o);
        extra.configs = state.mc.configs.map((_, k) => Object.assign({ prescription: withRows(rowsOf(k), () => prescription()), weight: cs[k].weight }, o.efl.on ? { operands: Object.assign({}, operands, { efl: { value: cs[k].efl, weight: o.efl.weight } }) } : {}));
        extra.active = state.mc.active;
      }
      const res = await callAsync(traceReq('optimize', extra));
      if (res.error) { optUi.msg = res.error; break; }
      if (it === 0) { optUi.hist.push(res.merit_start); optUi.start = res.start; optUi.cfgStart = res.configs ? res.configs.map((c) => c.start) : null; }
      if (once && Array.isArray(res.history)) optUi.hist = res.history.slice(); else optUi.hist.push(res.merit);
      optUi.now = res.now; optUi.cfgNow = res.configs ? res.configs.map((c) => c.now) : null;
      if (res.lambda !== undefined) lambda = res.lambda;
      if (res.radius !== undefined) radius = res.radius;
      if (res.warnings && res.warnings.length) toast(res.warnings[0]);
      if (all) applyVariablesAll(res.variables, wire); else applyVariables(res.variables, vars);
      save();
      optUi.msg = 'iteration ' + (it + 1) + ', ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
      if (active === 'opt') renderOpt();
      if (once) { optUi.msg = 'Nelder–Mead: ' + res.evaluations + ' merit evaluations' + (res.converged ? ', converged' : '') + ' (' + ((performance.now() - t0) / 1000).toFixed(1) + ' s).'; break; }
      if (res.converged) { optUi.msg = 'Converged after ' + (it + 1) + ' iterations (' + ((performance.now() - t0) / 1000).toFixed(1) + ' s).'; break; }
    }
    if (optUi.stop) optUi.msg = 'Stopped after ' + it + ' iterations.';
    else if (it >= o.iters && !once) optUi.msg = 'Reached ' + o.iters + ' iterations; press Optimize again to continue.';
    optUi.running = false; hist.hold = null; hist.t = 0;
    changed(true);
    renderOpt();
  }
  refreshers.opt = renderOpt;
  // ── global search: glass substitution and multi-start (0.24) ──
  function glassCandidates() {
    const wl = state.wl / 1000, out = [];
    for (const name of Object.keys(state.materials)) {
      const w = matWire(name);
      if (!w || w.Constant || w.Thermal) continue;
      let n; try { const r = call({ cmd: 'material', material: w, from: wl, to: wl, steps: 1 }); n = r.n ? r.n[0] : NaN; } catch (e) { continue; }
      if (n > 1.35 && n < 2.3) out.push(name);
    }
    return out;
  }
  function globalForm(o, count) {
    const g = o.global = o.global || { starts: 8, spread: 1, seed: 1, rows: '', cands: '', passes: 1 };
    if (!g.strategy) g.strategy = 'multistart';
    if (!g.gens) g.gens = 30;
    const de = g.strategy === 'differential_evolution';
    const res = optUi.global;
    const box = h('div', { class: 'form' },
      select('Strategy', g.strategy, [['multistart', 'Random starts'], ['differential_evolution', 'Differential evolution']], (v) => { g.strategy = v; save(); renderOpt(); }, 'og-strategy'),
      de ? field('Population (0 = 5 per variable)', g.pop || 0, (v) => { g.pop = clamp(Math.round(v || 0), 0, 60); save(); }, { id: 'og-pop' }) : field('Random starts', g.starts, (v) => { g.starts = clamp(Math.round(v || 0), 0, 200); save(); }, { id: 'og-starts' }),
      de ? field('Generations', g.gens, (v) => { g.gens = clamp(Math.round(v || 1), 1, 500); save(); }, { id: 'og-gens' }) : null,
      field('Spread (× 30 % of each value)', g.spread, (v) => { if (v > 0) g.spread = v; save(); }, { id: 'og-spread' }),
      field('Seed', g.seed, (v) => { g.seed = Math.max(0, Math.round(v || 0)); save(); }, { id: 'og-seed' }),
      field('Substitute the glass of surfaces (e.g. 1, 3)', g.rows, (v) => { g.rows = String(v === null ? '' : v); save(); }, { text: true, id: 'og-rows', placeholder: 'none' }),
      field('Candidate glasses (blank = every glass in Materials)', g.cands, (v) => { g.cands = String(v === null ? '' : v); save(); }, { text: true, id: 'og-cands', placeholder: 'all glasses' }),
      field('Passes over the surfaces', g.passes, (v) => { g.passes = clamp(Math.round(v || 1), 1, 5); save(); }, { id: 'og-passes' }));
    const out = [h('div', { class: 'subh', style: 'margin-top:10px' }, 'Global search'),
      h('p', { class: 'hint' }, 'Runs the optimiser (up to "Most iterations" each time) from the current design, then tries every candidate glass on the listed surfaces (re-optimising each), then from random starts around the best design so far (or, with differential evolution, evolves a population spread over the variables’ bounds, or ± the spread where a variable has none, and polishes the best member); keeps the best. Uses the variables, targets and method above. Several minutes for big searches; the result can be undone.'),
      box, h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', id: 'og-run', disabled: optUi.running || !count, onclick: runGlobal }, optUi.running && optUi.globalRunning ? 'Searching…' : 'Global search'))];
    if (res) {
      const st = res.starts || [], gl = res.glass || [];
      out.push(h('p', { class: 'hint' }, 'Merit ' + num(res.merit_initial, 5) + ' → ' + num(res.merit, 5) + ' in ' + res.local_runs + ' local runs. ' +
        (gl.length ? gl.map((x) => 'Surface ' + (x.row + 1) + ': ' + (x.kept ? 'now ' + x.name : 'kept its glass') + (x.ranked.length ? ' (best: ' + x.ranked.slice(0, 3).map((r) => r.name + ' ' + num(r.merit, 4)).join(', ') + ')' : '')).join('; ') + '. ' : '') +
        (res.evolution ? 'Differential evolution: ' + res.evolution.population + ' members, ' + res.evolution.generations + ' generations, ' + res.evolution.evaluations + ' merit evaluations; best member ' + num(res.evolution.best_member_merit, 4) + ', polished ' + num(res.evolution.polished_merit, 4) + '. ' : '') +
        (st.length > 1 ? 'Starts: ' + st.map((x) => (x.error ? '✕' : num(x.merit, 4)) + (x.kept && x.start ? ' ✓' : '')).join(' · ') + '.' : '')));
    }
    return h('div', null, ...out);
  }
  async function runGlobal() {
    const o = optDefaults(), vars = optVariables();
    if (!vars.length || optUi.running) return;
    if (optAllCfg(o)) { toast('Global search works on the active configuration'); }
    const g = o.global;
    const rows = String(g.rows || '').split(/[,;\s]+/).filter((x) => x).map((x) => +x - 1).filter((x) => Number.isInteger(x) && x >= 0 && x < state.rows.length);
    const names = String(g.cands || '').trim() ? String(g.cands).split(/[,;\n]+/).map((x) => x.trim()).filter((x) => state.materials[x]) : glassCandidates();
    const operands = { spot_weight: o.spot };
    if (o.efl.on) operands.efl = { value: o.efl.value, weight: o.efl.weight };
    if (o.track.on) operands.track_max = { value: o.track.value, weight: o.track.weight };
    for (const [k, wire] of POL_OPS) if (o[k].on) operands[wire] = { value: o[k].value, weight: o[k].weight };
    if (o.state && o.state.on) { try { operands.state_error = { target: optStateVec(o.state), weight: o.state.weight }; } catch (e) { optUi.running = false; hist.hold = null; optUi.msg = e.message; renderOpt(); return; } }
    try { const cu = mfWire(o); if (cu.length) operands.custom = cu; } catch (e) { toast(e.message); return; }
    const wire = vars.filter((v) => !Number.isInteger(v.config));
    const req = traceReq('global_optimize', { n: o.n, variables: wire, operands, ignore_apertures: o.ignoreAp, max_iter: o.iters, starts: g.starts, spread: g.spread, seed: g.seed, algorithm: o.alg || 'dls' });
    if (o.jac === 'central' && o.alg !== 'nelder_mead') req.jacobian = 'central';
    if (g.strategy === 'differential_evolution') { req.strategy = g.strategy; req.generations = g.gens || 30; if (g.pop) req.population = g.pop; }
    if (rows.length && names.length) req.glass = { rows, passes: g.passes || 1, candidates: names.map((nm) => ({ name: nm, material: matWire(nm) })) };
    snapshot('Before global search', true);
    histRecord(true); optUi.undo = clone(state.rows); optUi.undoMc = state.mc ? clone(state.mc) : null; optUi.running = true; optUi.globalRunning = true; optUi.msg = 'global search…'; renderOpt();
    const t0 = performance.now();
    const res = await callAsync(req);
    optUi.running = false; optUi.globalRunning = false;
    if (res.error) { optUi.msg = res.error; renderOpt(); return; }
    applyVariables(res.variables, wire);
    for (const x of res.glass || []) if (x.kept && state.materials[x.name]) state.rows[x.row].material = x.name;
    optUi.global = res; optUi.hist = [res.merit_initial, res.merit]; optUi.start = res.start; optUi.now = res.now;
    optUi.msg = 'Global search: ' + res.local_runs + ' local runs in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s.';
    changed(true); renderOpt();
  }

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
    const thick = [select('Thickness as', it.mode, [['nm', 'Nanometres'], ['qwot', 'Quarter-wave at λ (nm)']], (v) => { it.mode = v; coatChanged(true); }, nid('c-mode')),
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
    seg($('#coatShow'), [['r', 'R'], ['t', 'T'], ['a', 'Absorbed'], ['pr', 'Phase r'], ['pt', 'Phase t'], ['col', 'Colour'], ['e', 'E-field']], coat.show, (k) => { coat.show = k; });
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
        field('Remove layers thinner than (nm, 0 = keep)', d.remove, (v) => { d.remove = Math.max(0, v || 0); save(); }, { id: 'cd-remove' }),
        field('Most iterations', d.iters, (v) => { d.iters = clamp(Math.round(v || 1), 1, 1000); save(); }, { id: 'cd-iters' })),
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
    const res = await callAsync({ cmd: 'coating_optimize', coating: coatWire(name, false), n_in: matWire(coat.nin), n_out: matWire(coat.nout), targets, variables, max_iter: d.iters, remove_below_nm: d.remove });
    cdUi.running = false; hist.hold = null; hist.t = 0;
    if (res.error) { cdUi.msg = res.error; renderCoat(); return; }
    const orig = state.coatings[name];
    if (orig) {
      state.coatings[name] = res.source.map((k, j) => {
        const it = clone(orig[k]), w = res.coating.items[j];
        if (res.varied[j] && it.t !== 'repeat' && w.Layer) { it.mode = 'nm'; it.v = +w.Layer.thickness.Nm.toPrecision(6); }
        return it;
      });
    }
    cdUi.report = Object.assign({ name }, res);
    cdUi.msg = 'Merit ' + num(res.merit_start, 4) + ' → ' + num(res.merit, 4) + ' in ' + res.iterations + ' iterations' + (res.removed ? ', ' + res.removed + ' layer' + (res.removed > 1 ? 's' : '') + ' removed or merged' : '') + (res.converged ? '' : ' (not converged; run again to continue)') + ', ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s. Undo restores the stack.';
    changed(true); renderCoat();
  }
  // ── colour of coatings: CIE 1931 diagram and swatches (0.26) ──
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
    $('#coatLegend').replaceChildren(h('span', null, h('i', { style: 'border-color:' + cR }), 'reflected, 0–80°'), h('span', null, h('i', { class: 'd', style: 'border-color:' + cT }), 'transmitted'), h('span', { class: 'hint' }, 'unpolarized; sRGB swatches (colours outside sRGB are clipped)'));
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
      h('p', { class: 'hint', style: 'grid-column:1/-1;margin:0' }, 'Porous films take up water: the index rises as √(n² + (1 − P)·RH·(1.333² − 1)) for packing density P (1 = dense, no shift; evaporated oxides 0.8–0.95). dn/dT and the film’s expansion act on the change from the reference temperature. Layers above n = 1.8 use the high-index values.' + (coat.show === 'e' || coat.show === 'col' ? '' : ' The dashed grey curve is the stack at the reference, dry.')));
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
          h('div', { class: 'view', style: 'min-height:180px' }, h('canvas', { id: 'polSpot', 'aria-label': 'Spot diagram' }), h('canvas', { id: 'polCut', 'aria-label': 'Cuts through the centre', style: 'display:none' }), h('div', { id: 'polTable', class: 'body', style: 'display:none;overflow:auto;position:absolute;inset:0' })))));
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
    // round-off (|x| < 1e-12, e.g. a diattenuation of 1e-16) reads as zero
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
    $('#polTiles').replaceChildren(tile('Contrast', d.contrast === null ? '—' : num(d.contrast, 4), 'centre circle'), tile('Aberration-free', d.reference_contrast === null ? '—' : num(d.reference_contrast, 4), 'non-polarizing pupil'),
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
    // colour bar
    const bx = w - barW + 6, by = oy + 4, bh = size - 8;
    for (let i = 0; i < bh; i++) { g.fillStyle = ramp(1 - i / bh); g.fillRect(bx, by + i, 12, 1.2); }
    g.fillStyle = css('--ink2'); g.textAlign = 'left'; g.fillText(num(hi, dec) + unit, bx + 16, by + 8); g.fillText(num(lo, dec) + unit, bx + 16, by + bh);
    g.font = '12px ' + css('--body'); g.fillStyle = css('--ink'); g.textAlign = 'left';
    g.fillText(pol.fmTip || 'Tap a cell for its values. Dashed circle: the largest field on the Lens tab.', 12, hh - 8);
    pol.fmGeom = { cellXY, cell, n: d.fields.length };
    const ok = d.fields.filter((f) => !f.error && Number.isFinite(f[key]));
    const at0 = d.fields[Math.floor(d.fields.length / 2)];
    $('#polTiles').replaceChildren(tile(label.split(' (')[0] + ' min', num(lo, dec), unit.trim() || ' '), tile('max', num(hi, dec), unit.trim() || ' '),
      tile('On axis', at0 && !at0.error && Number.isFinite(at0[key]) ? num(at0[key], dec) : '—', 'field centre'), tile('Field points', ok.length + ' / ' + d.fields.length, d.n + ' × ' + d.n + ' pupil rays each'));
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
      const d = pol.jp; $('#polSubT').textContent = 'Wavefront cuts through the pupil centre';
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
        t.push(tile('Depolarization at centre', num(mc[0][0] > 0 ? Math.sqrt(Math.max(ss - mc[0][0] * mc[0][0], 0)) / (Math.sqrt(3) * mc[0][0]) : NaN, 4), 'index of MPSF(0); ' + d.components + (d.correlation ? ' coherent modes' : ' components') + ' summed (ARM: non-depolarizing part)'));
        if (d.correlation) { const un = Math.max(0, ...d.correlation.sites.map((x) => x.unresolved_fraction || 0)); t[2] = tile('Coherent modes', String(d.correlation.modes), un > 1e-6 ? 'unresolved fluctuation ' + num(100 * un, 2) + ' % (raise ℓ or lower samples)' : 'partial correlation, fully resolved'); }
      } else t.push(tile('Cross-pol peak', p00 > 0 ? (x / p00 > 0 ? num(10 * Math.log10(x / p00), 1) : '−∞') : '—', 'dB, |ARMₓᵧ|²+|ARMᵧₓ|² vs centre'));
    }
    if (isPupilView(pol.view) && d.n_components > 0) t[3] = tile('Depolarizing', String(d.n_components), 'components per ray; Mueller pupil sums them');
    $('#polTiles').replaceChildren(...t);
  }
  const VIEW_HINT = {
    lc: 'Liquid-crystal cell: director profile from the Oseen–Frank energy, transmittance against voltage and the viewing cone.', pmeter: 'Polarimeter: condition number and noise of a measurement design, optimised settings, and a calibration demo.', fbire: 'Sub-wavelength gratings as uniaxial media: effective indices, retardance and geometric-phase efficiency.', mmap: 'An imaging polarimeter map: retardance, axes, diattenuation and depolarization at every point, with a Zernike fit.', mfit: 'Fit prescription values (coating layers, thicknesses, tilts) so the design reproduces measured Mueller matrices.',
    meas: 'Read Mueller matrices measured by a polarimeter (AxoScan / AxoStep exports, other instruments, spreadsheets): columns are found by name (M11…M44, wavelength, tilt, rotation, x, y), or 4 × 4 blocks. Every matrix is checked for physical realizability (Cloude) and decomposed (Lu–Chipman); a retardation-film model (R₀, R_th, slow axis, from tilt scans) or a sequence of retarders and rotators can be fitted, with uncertainties. Nothing leaves your computer.',
    synth: 'Solve for waveplate, variable-retarder (LCVR) and rotator settings on the Poincaré sphere: take one polarization state to another, write any retarder as an Euler sequence (Q-H-Q, LCVR 0°/45°/0°, linear retarder + rotator, …), fit an achromatic stack of plates over a band, or compensate this design’s chief-ray retardance. Every solution lists its settings, Jones and Mueller matrices, path on the sphere, alignment and retardance sensitivity, chromatic error and geometric phase. Independent of the design except for Compensate.',
    isim: 'A test scene imaged through the Mueller PSF of the selected field (primary wavelength, assumed the same across the scene), with the Lens-tab input polarization and the analyzer chosen here. Left: the simulated image; right: the same scene through an aberration-free, non-polarizing pupil of the same shape. Contrast is (max − min)/(max + min) near the centre. Whole field: Mueller PSFs at a grid of field nodes (and every Lens-tab wavelength if chosen), each placed at its chief ray so distortion and lateral colour show, blended across a scene that spans the field; set a scene width and centre to look at one region in detail.',
    fmap: 'One Jones pupil per field point on a square grid out to the largest field on the Lens tab. Each cell summarises the whole pupil: the Lu–Chipman decomposition of the pupil-summed Mueller matrix (what an extended detector sees), pupil means and maxima, or the cross-polarized leak for the Lens-tab input (linear x when unpolarized). Lines show the fast axis (retardance) or the transmission axis (diattenuation), longer for larger values. Odd reflections have their handedness flip removed.',
    scalar: 'Per-ray values from the ray source and input polarization on the Lens tab; the map shows the primary wavelength, the spot diagram all of them. Values are cumulative from the first surface to the chosen one (the last unless you pick another). Retardance has the geometric rotation removed and is not defined where the system acts as a pure polarizer.',
    wave: 'Optical path difference to a reference sphere centred on the chief-ray image point, through the exit pupil. Primary wavelength, the selected field.',
    jones: 'Jones pupil J(p) = [x̂′ₒ ŷ′ₒ]ᵀ · P · [x̂′ᵢ ŷ′ᵢ] · √(flux) · e^{i2π·OPD/λ}, in bases of global x projected ⟂ k. Phase is wrapped to ±180°.',
    mueller: 'Mueller matrix of the Jones pupil at each sample, each element divided by m₀₀ there; m₀₀ itself is shown relative to its maximum.',
    arm: 'Amplitude response matrix: the Fourier transform of the Jones pupil (zero-padded). An aberration-free, lossless, non-polarizing system gives ARM = I·Airy amplitude, so the off-diagonal panels show polarization crosstalk.',
    mpsf: 'Mueller point spread matrix: the Mueller matrix of the ARM at every image point, divided by the peak of m₀₀. Off-diagonal structure is image-plane depolarization, diattenuation and retardance.',
    depol: 'One ray through the depolarizing surfaces (Lens → surface → Depolarization). At each, the Mueller matrix is turned into its coherency matrix H, whose eigen-decomposition gives up to four Jones components; every combination is traced as a PRT matrix along the same ray and the results are added incoherently, in 3-D (coherency matrix Φ, 9 × 9 Z) and as a Mueller matrix. The table compares that sum with plain Mueller calculus along the path, which it must equal. Mueller pupil, Mueller PSF and the decomposition views use the same components.',
    bire: 'One ray through every combination of crystal modes (o/e in uniaxial, slow/fast in biaxial spaces), including the mode it reflects into wherever it meets a surface from inside a crystal. Branches that leave parallel are recombined coherently (retardance and fast axis of a waveplate, for instance); the side view shows walk-off and displacement. Needs at least one crystal (Lens → surface → Medium type).',
    sphere: 'One ray traced with several input states (Stokes vectors; |s| < 1 for partial polarization). Each surface is drawn as two arcs: the pull of its diattenuation towards its transmission axis, then a rotation by its retardance about its fast axis. States are in the local right-handed basis x′ = global x ⟂ k, y′ = k × x′; S₃ > 0 is right circular (Born & Wolf). Drag to rotate; tap a state to select it.',
    pcloud: 'Output polarization state of every pupil sample for one input state (from the Jones pupil, primary wavelength, selected field). Drag to rotate.',
    dpupil: 'Lu–Chipman (polar) decomposition of each Jones-pupil sample into a diattenuator followed by a retarder, the retarder split into a linear retarder followed by a rotator (M_R = M_rot · M_LR). Axes are in the exit basis (x′ = global x ⟂ k). With an odd number of reflections the basis changes handedness; removing the flip makes a normal-incidence mirror retardance-free, so TIR and reflection beyond Brewster read 180° − δ(Born & Wolf); the raw basis reads δ.',
    dpsf: 'Lu–Chipman decomposition M = M_Δ·M_R·M_D of the Mueller PSF at every image point brighter than 1e−3 of the peak. Each pixel is the Mueller matrix of one coherent ARM, so it does not depolarize; the PSF integrated over the window (the table until you tap a pixel, and the tiles) does, because different parts of the pupil add incoherently. Odd reflections: handedness flip removed, as in the pupil view.',
    zwave: 'Least-squares Zernike fit of the OPD over the transmitted pupil samples (normalised pupil coordinates, θ from +x). Fringe: 37 un-normalised terms, 1 at the edge. Standard: Noll ordering, each term unit RMS. OPD is negative where a ray’s path to the reference sphere is shorter than the chief ray’s.',
    zpauli: 'Each Jones-pupil sample is expanded as J = c₀σ₀ + c₁σ₁ + c₂σ₂ + c₃σ₃ (c_k = tr(Jσ_k)/2), and each complex map c_k is fitted with the Zernike basis. σ₁, σ₂, σ₃ terms are diattenuation and retardance aligned at 0°/90°, ±45° and circular. Removing the wavefront divides out exp(i2π·OPD/λ) first. After an odd number of reflections J ≈ r·diag(1, −1) in these bases (handedness flips), so σ₁ carries the reflection itself and σ₀ the s/p difference.',
    otm: 'Optical transfer matrix: the Fourier transform of the Mueller PSF, normalised so OTM₀₀(0) = 1. |OTM₀₀| is the MTF for unpolarized light.',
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
  const lensStokes = () => { const p = state.pol; if (p.kind === 'lin') { const a = (p.angle || 0) * Math.PI / 90; return [Math.cos(a), Math.sin(a), 0]; } return p.kind === 'rcp' ? [0, 0, 1] : p.kind === 'lcp' ? [0, 0, -1] : [0, 0, 0]; };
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
      // colour bar
      const bx = w - 26, by = cy - R * 0.6, bh = R * 1.2;
      for (let i = 0; i < bh; i++) { g.fillStyle = ramp(1 - i / bh); g.fillRect(bx, by + i, 10, 1.2); }
      g.fillStyle = css('--ink2'); g.font = '11px ' + css('--mono'); g.textAlign = 'right'; g.fillText('edge', bx - 4, by + 8); g.fillText('centre', bx - 4, by + bh - 2); g.textAlign = 'left';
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
    if (m === 'connect') items.push(txt('From', 'syFrom', 'H, V, D, A, R, L · s₁ s₂ s₃ · ψ°/χ°', 'sy-from'), txt('To', 'syTo', 'e.g. R or 30/10', 'sy-to'));
    if (m === 'decompose') items.push(num_('Retardance δ (°)', 'syRet', 'sy-ret'), num_('Fast axis azimuth ψ (°)', 'syAz', 'sy-az'), num_('Fast axis ellipticity χ (°)', 'syEl', 'sy-el'));
    if (m === 'achromat') items.push(num_('Target retardance δ (°)', 'syARet', 'sy-aret'), num_('Target fast axis ψ (°)', 'syAAz', 'sy-aaz'));
    if (m === 'decompose') items.push(select('Solve for', pol.syInv ? 'inv' : 'op', [['op', 'The retarder itself'], ['inv', 'Its inverse (a compensator)']], (x) => { pol.syInv = x === 'inv'; re(); }, 'sy-inv'), txt('Probe state (path)', 'syProbe', 'H', 'sy-probe'));
    if (m === 'achromat') items.push(txt('Plate retardances at λ₀ (°)', 'syPRet', '180 · or 90, 180, 90', 'sy-pret'), num_('Plates (if one retardance)', 'syPlates', 'sy-plates'), num_('Order (multi-order plates)', 'syOrder', 'sy-order'));
    if (m === 'compensate') items.push(txt('Keep this state (blank: cancel all retardance)', 'syPres', 'e.g. H or 30/0', 'sy-pres'));
    if (m === 'geometric_phase') items.push(area('States around the loop (one per line)', 'syStates', 'H\nD\nR', 'sy-states'));
    if (m !== 'geometric_phase') items.push(txt(m === 'achromat' ? 'Band (nm)' : 'Band for the chromatic check (nm)', 'syBand', m === 'achromat' ? '450–650' : 'blank: none', 'sy-band'), txt('λ₀ (nm)', 'syWl0', 'band centre', 'sy-wl0'));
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
    if (m.model !== 'none') items.push(select('Fit to', m.elems, [['all', 'All 15 normalised elements'], ['retarder', 'The retarder block (rows and columns 2–4)']], (x) => { m.elems = x; re(); }, 'md-elems'));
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
      g.font = '12px ' + css('--body'); g.fillText(X.name + (fit ? ' · dots: measured · line: model' : ' · normalised by M11'), w / 2, hh - 8);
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
      out.push(tile('Fit residual', num(r.rms_residual, 5), 'RMS of ' + r.n_residuals + ' normalised elements'));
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
      parts.push(h('div', { style: 'display:flex;gap:18px;flex-wrap:wrap;margin-top:8px' }, mat(sel.mueller, 'Point ' + (m.sel + 1) + ', measured (normalised)'), sel.model ? mat(sel.model.mueller, 'Model') : null, sel.analysis.filtered ? mat(sel.analysis.filtered, 'Nearest physical matrix') : null));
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
    parts.push(h('p', { class: 'hint', style: 'margin-top:8px' }, 'Read from ' + (m.name || 'the data') + ': ' + (imp.layout === 'columns' ? 'columns by name' : imp.layout === 'matrices' ? '4 × 4 blocks' : 'points') + (colTxt ? '; ' + colTxt : '') + (imp.metadata && imp.metadata.length ? '; metadata ' + imp.metadata.slice(0, 4).map((kv) => kv[0] + ' = ' + kv[1]).join(', ') : '') + '. Retardance, axes and diattenuation from the Lu–Chipman decomposition (fast axis + 90° = slow axis); “physical” from Cloude’s coherency eigenvalues. Click a point or a row to see its matrices.'),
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
    // left: eigenvalues of H at each depolarizer (normalised by tr H / 2 = m₀₀)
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
    parts.push(h('p', { class: 'hint', style: 'margin-top:6px' }, 'Stokes in ' + d.stokes_in.map((x) => num(x, 4)).join(', ') + ' → out ' + d.stokes_out.map((x) => num(x, 4)).join(', ') + ' (from Φ: ' + d.stokes_from_phi.map((x) => num(x, 4)).join(', ') + '). |Φk̂′|/tr Φ = ' + d.transversality.toExponential(1) + ', Z check ' + d.z_error.toExponential(1) + '. Across rays (Mueller PSF), the same components are assumed at every pupil sample: right for a spatially uniform element that fluctuates in time, wavelength or angle; not for rough-surface or volume scatter, whose fields are uncorrelated from ray to ray.'));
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
      mat('Mueller matrix M (unnormalised)', m), mat('Diattenuator M_D', r.m_d), mat('Retarder M_R', r.m_r), mat('Depolarizer M_Δ', r.m_delta));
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
    const scaleSel = v === 'dpsf' ? null : (v === 'mueller' || v === 'mpsf' || v === 'arm' || v === 'jones' || (v === 'otm' && pol.part !== 'phase')) ? select('Colour scale', pol.scale, [['shared', 'Shared across elements'], ['each', 'Each element to its own maximum']], (x) => { pol.scale = x; drawPol(); }, 'pol-scale') : null;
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
        whole && pol.isExtent > 0 ? field('Centre x (field units)', pol.isCx || 0, (x) => { pol.isCx = +x || 0; re(); }, { id: 'pol-iscx' }) : null,
        whole && pol.isExtent > 0 ? field('Centre y (field units)', pol.isCy || 0, (x) => { pol.isCy = +x || 0; re(); }, { id: 'pol-iscy' }) : null,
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
      $('#polForm').replaceChildren(...[fieldSel, select('Pupil samples', String(pol.pn), [['15', '15 × 15'], ['21', '21 × 21'], ['31', '31 × 31'], ['41', '41 × 41'], ['61', '61 × 61']], (x) => { pol.pn = +x; if (pol.m < 2 * pol.pn) pol.m = pol.pn > 63 ? 256 : 128; refreshers.pol(); }, 'pol-pn'),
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
          h('p', { class: 'hint', style: 'margin-top:8px' }, 'Every interface splits each ray into a reflected and a transmitted branch; a grating splits it into every propagating diffraction order. Rows of the prescription that describe the same surface are merged into one physical surface, and the last row is the detector. Only light landing inside the semi-diameter of the detector is counted, so give the last surface the size of your sensor or eye box. Uses the source, field and input polarization from the Lens tab. Polarization ray splitting instead follows every reflected and transmitted wave with its full polarization (both o and e modes in a crystal), adds the rows marked non-sequential (prism side faces) to the scene, and also reports the light that leaves the system.'))),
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

  // ═════════ VERIFY TAB ═════════
  // ═════════ SCRIPT TAB (0.28) ═════════
  // A script runs in its own Web Worker with the engine: pt.call(request), pt.req(cmd, extra) (a request on
  // the current design), pt.design, pt.setDesign(prescription), pt.progress(f); print(…), table(rows, cols),
  // plot({ x, series: [{ name, y }], xlabel, ylabel }). Stop ends the worker. The script is saved with the design.
  const SCRIPT_EXAMPLES = [
    ['bend', 'Bend the first lens and plot the RMS spot', `// Add the same curvature to both faces of the first element (its power stays nearly the same)
// and plot the RMS spot of every field against the bending.
const base = pt.design.prescription, xs = [], rms = [];
for (let k = -10; k <= 10; k++) {
  const p = JSON.parse(JSON.stringify(base)), dc = k * 0.002;
  for (const i of [0, 1]) if (typeof p.rows[i].radius === 'number') p.rows[i].radius = 1 / (1 / p.rows[i].radius + dc);
  const s = pt.call(pt.req('spots', { prescription: p }));
  xs.push(dc); rms.push(s.fields.map((f) => f.rms * 1000));
  pt.progress((k + 10) / 20);
}
plot({ x: xs, xlabel: 'Added curvature (1/mm)', ylabel: 'RMS spot (µm)', series: rms[0].map((_, i) => ({ name: 'field ' + (i + 1), y: rms.map((v) => v[i]) })) });
const best = xs[rms.map((v) => v[0]).indexOf(Math.min(...rms.map((v) => v[0])))];
print('Smallest on-axis spot at an added curvature of', best, '1/mm');`],
    ['chroma', 'Chromatic focal shift, 400–700 nm', `// Paraxial focal length against wavelength, relative to 550 nm.
const xs = [], f = [];
for (let wl = 0.40; wl <= 0.7001; wl += 0.01) {
  xs.push(+(wl * 1000).toFixed(1));
  f.push(pt.call({ cmd: 'first_order', prescription: pt.design.prescription, wl }).efl);
}
const f550 = f[xs.indexOf(550)];
plot({ x: xs, xlabel: 'Wavelength (nm)', ylabel: 'Focal shift (µm)', series: [{ name: 'f − f(550 nm)', y: f.map((v) => (v - f550) * 1000) }] });
print('f(550 nm) =', f550.toFixed(4), 'mm; range over the band', ((Math.max(...f) - Math.min(...f)) * 1000).toFixed(2), 'µm');`],
    ['mc', 'A Monte Carlo of my own: random decentres', `// Decentre every surface at random (uniform ±0.03 mm in x and y) and collect the on-axis RMS spot.
const N = 200, tol = 0.03, out = [];
let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
for (let k = 0; k < N; k++) {
  const p = JSON.parse(JSON.stringify(pt.design.prescription));
  p.rows.slice(0, -1).forEach((r) => { r.decenter = [tol * (2 * rnd() - 1), tol * (2 * rnd() - 1)]; });
  out.push(pt.call(pt.req('spots', { prescription: p })).fields[0].rms * 1000);
  if (k % 20 === 0) pt.progress(k / N);
}
out.sort((a, b) => a - b);
const q = (f) => out[Math.min(N - 1, Math.round(f * (N - 1)))];
table([{ quantity: 'median', 'RMS spot (µm)': q(0.5) }, { quantity: '90 %', 'RMS spot (µm)': q(0.9) }, { quantity: 'worst', 'RMS spot (µm)': q(1) }]);
const bins = 12, lo = out[0], hi = out[N - 1], h = new Array(bins).fill(0);
for (const v of out) h[Math.min(bins - 1, Math.floor((v - lo) / (hi - lo || 1) * bins))]++;
plot({ x: h.map((_, i) => +(lo + (i + 0.5) * (hi - lo) / bins).toFixed(3)), xlabel: 'RMS spot (µm)', ylabel: 'builds', series: [{ name: 'histogram', y: h }] });`],
    ['glass', 'Find glasses in the material database', `// Search the embedded refractiveindex.info database and tabulate n_d and V_d.
const hits = pt.call({ cmd: 'rii_catalog', query: 'ohara lanthanum', limit: 60 }).pages.filter((p) => p.has_n);
const rows = hits.map((p) => {
  const m = pt.call({ cmd: 'material', material: { RiiDb: { page: p.page } }, wavelengths: [0.4861327, 0.5875618, 0.6562725] }).n;
  return { glass: p.name, n_d: +m[1].toFixed(5), V_d: +((m[1] - 1) / (m[0] - m[2])).toFixed(2), page: p.page };
});
rows.sort((a, b) => b.n_d - a.n_d);
table(rows);
print(rows.length, 'glasses; add one in Materials → Material database.');`],
    ['csv', 'Ray table as CSV', `// Every ray at the image as CSV (Download output saves it).
const t = pt.call(pt.req('ray_table', { surface: 'last' }));
print(t.columns.join(','));
for (const r of t.rows) print(r.map((v) => (v === null ? '' : v)).join(','));`],
    ['opt', 'Re-optimise the curvatures and offer the result', `// Optimise every curvature for RMS spot with the focal length held, then offer the design.
const p = pt.design.prescription, n = p.rows.length;
const f0 = pt.call({ cmd: 'first_order', prescription: p, wl: pt.design.wl }).efl;
const vars = [];
p.rows.forEach((r, i) => { if (i < n - 1 && typeof r.radius === 'number') vars.push({ row: i, param: 'curvature' }); });
vars.push({ row: n - 2, param: 'thickness' });
const o = pt.call(pt.req('optimize', { variables: vars, max_iter: 20, operands: { spot_weight: 1, efl: { value: f0, weight: 5 } } }));
print('merit', o.merit_start.toExponential(3), '→', o.merit.toExponential(3), 'in', o.iterations, 'iterations');
const q = JSON.parse(JSON.stringify(p));
vars.forEach((v, j) => { const x = o.variables[j].value; if (v.param === 'curvature') q.rows[v.row].radius = Math.abs(x) < 1e-15 ? null : 1 / x; else q.rows[v.row].thickness = x; });
pt.setDesign(q);`],
    ['qhq', 'Q-H-Q settings for every polarization state', `// For target states round the equator and up to the poles, solve the quarter → half-wave pair that
// takes horizontal light there, and plot the plate azimuths (pol_synth, mode connect).
const xs = [], q = [], hw = [];
for (let k = 0; k <= 36; k++) {
  const chi = -45 + 2.5 * k;
  const r = pt.call({ cmd: 'pol_synth', mode: 'connect', from: 'H', to: { azimuth_deg: 30, ellipticity_deg: chi }, templates: [['QWP', 'HWP']], max_solutions: 1 });
  const s = r.templates[0].solutions[0];
  if (s) { xs.push(chi); q.push(s.elements[0].axis_deg); hw.push(s.elements[1].axis_deg); }
  pt.progress(k / 36);
}
plot({ x: xs, xlabel: 'Target ellipticity χ (°), azimuth 30°', ylabel: 'Fast-axis azimuth (°)', series: [{ name: 'QWP', y: q }, { name: 'HWP', y: hw }] });`],
    ['achro', 'Achromatic half-wave plate: error against the number of plates', `// Fit stacks of 1, 3, 5 and 7 zero-order half-wave plates for an achromatic half-wave plate, 450–650 nm
// (an even number of half-wave plates is a rotator at the design wavelength, never a half-wave plate).
const ns = [], worst = [], all = [1, 3, 5, 7];
for (const n of all) {
  const r = pt.call({ cmd: 'pol_synth', mode: 'achromat', target: { retarder: { retardance_deg: 180, azimuth_deg: 0 } }, band: [0.45, 0.65], plates: n, retardance_deg: 180, max_solutions: 1 });
  const s = r.solutions[0];
  ns.push(n); worst.push(s.band.max_deg);
  print(n, 'plates:', s.elements.map((e) => e.axis_deg.toFixed(2) + '°').join(', '), '→ worst', s.band.max_deg.toFixed(3) + '°');
  pt.progress(n / 7);
}
plot({ x: ns, xlabel: 'Plates', ylabel: 'Worst error across the band (°)', series: [{ name: 'stack', y: worst }] });`],
  ];
  const scr = { running: false, worker: null, out: [], t0: 0, progress: 0 };
  function buildScript() {
    return h('section', { class: 'tab split', id: 'tab-script' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', { class: 'seg', id: 'scrSeg' }), h('span', { class: 'status', id: 'scrStatus' })),
        h('div', { class: 'body', id: 'nbBox', style: 'display:none;overflow:auto' }),
        h('div', { class: 'body', id: 'scrBody', style: 'display:flex;flex-direction:column;gap:8px' }, h('div', { class: 'form', id: 'scrForm' }),
          h('textarea', { class: 'in', id: 'scrCode', spellcheck: 'false', 'aria-label': 'Script', style: 'flex:1;min-height:340px;font-family:var(--mono);font-size:12.5px;line-height:1.45;white-space:pre;tab-size:2' }),
          h('div', { class: 'acts', id: 'scrActs' }),
          h('details', null, h('summary', null, 'What a script can use'), h('div', { class: 'hint prose', style: 'margin-top:6px' },
            h('p', null, h('code', null, 'pt.call(request)'), ' runs any engine command and returns its result (it throws on an error); ', h('code', null, 'pt.req(cmd, extra)'), ' is a request on the current design (prescription, wavelengths, source, polarization) with your changes; ', h('code', null, 'pt.design'), ' is that design as the engine sees it.'),
            h('p', null, h('code', null, 'print(…)'), ', ', h('code', null, 'table(rows, columns?)'), ' (rows: objects or arrays), ', h('code', null, 'plot({ x, series: [{ name, y }], xlabel, ylabel })'), ', ', h('code', null, 'pt.progress(0…1)'), '. ', h('code', null, 'pt.setDesign(prescription)'), ' offers a design to adopt with one click.'),
            h('p', null, 'Scripts run in a separate worker with no access to the page or the network; Stop ends one at once. The commands are those of the engine API (README, “JSON API”); the Python package runs the same requests.')))))),
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', { id: 'scrOutT' }, 'Output')), h('div', { class: 'body', id: 'scrOut', style: 'overflow:auto' }))));
  }
  function scrCode() { if (typeof state.script !== 'string') state.script = SCRIPT_EXAMPLES[0][2]; return state.script; }
  function renderScript() {
    const mode = scrMode(), seg = $('#scrSeg');
    if (seg) seg.replaceChildren(...[['script', 'Script'], ['nb', 'Notebook']].map(([k, l]) => h('button', { type: 'button', class: mode === k ? 'on' : '', 'aria-pressed': mode === k ? 'true' : 'false', id: 'scr-mode-' + k, onclick: () => { state.scriptMode = k; save(); renderScript(); } }, l)));
    $('#nbBox').style.display = mode === 'nb' ? '' : 'none'; $('#scrBody').style.display = mode === 'nb' ? 'none' : 'flex';
    if (mode === 'nb') {
      const N = nbState();
      $('#scrOutT').textContent = 'Notebook';
      $('#scrOut').replaceChildren(h('div', { class: 'acts' },
        h('button', { class: 'btn pri', type: 'button', id: 'nb-run', onclick: nbRun }, nb.running ? 'Running…' : 'Run all (Shift+Enter)'),
        h('button', { class: 'btn', type: 'button', id: 'nb-stop', disabled: nb.running ? null : 'disabled', onclick: () => { if (nb.worker) nb.worker.terminate(); nb.worker = null; nb.running = false; $('#scrStatus').textContent = 'stopped'; renderNotebook(); } }, 'Stop'),
        h('button', { class: 'btn', type: 'button', id: 'nb-export', onclick: nbExport }, 'Export HTML'),
        h('button', { class: 'btn', type: 'button', id: 'nb-reset', onclick: () => { if (!confirm('Replace the notebook with the starter notebook?')) return; state.notebook = { cells: clone(NB_START), live: N.live }; nb.out = {}; save(); renderNotebook(); } }, 'Start over')),
        chk('Live: re-run after every design edit', N.live, (v) => { N.live = v; save(); if (v) nbRun(); }, 'nb-live'),
        h('p', { class: 'hint', style: 'margin-top:8px' }, 'Code cells run in order in one worker, so a later cell sees the variables of earlier ones; each cell shows its own output under it. Double-click a text cell to edit it (simple Markdown: # headings, **bold**, `code`). The notebook is saved with the design.'));
      renderNotebook();
      if (!Object.keys(nb.out).length && !nb.running) nbRun();
      return;
    }
    $('#scrOutT').textContent = 'Output';
    const ta = $('#scrCode');
    if (ta && document.activeElement !== ta) ta.value = scrCode();
    if (ta && !ta.dataset.bound) {
      ta.dataset.bound = '1';
      ta.addEventListener('input', () => { state.script = ta.value; save(); markDirty(); });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') { e.preventDefault(); const s0 = ta.selectionStart, s1 = ta.selectionEnd; ta.value = ta.value.slice(0, s0) + '  ' + ta.value.slice(s1); ta.selectionStart = ta.selectionEnd = s0 + 2; state.script = ta.value; save(); }
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runScript(); }
      });
    }
    $('#scrForm').replaceChildren(select('Example', '', [['', 'Load an example…']].concat(SCRIPT_EXAMPLES.map((x) => [x[0], x[1]])), (v) => {
      const ex = SCRIPT_EXAMPLES.find((x) => x[0] === v); if (!ex) return;
      state.script = ex[2]; $('#scrCode').value = ex[2]; save(); renderScript();
    }, 'scr-example'));
    $('#scrActs').replaceChildren(
      h('button', { class: 'btn pri', type: 'button', id: 'scr-run', disabled: scr.running ? 'disabled' : null, onclick: runScript }, scr.running ? 'Running…' : 'Run (Ctrl+Enter)'),
      h('button', { class: 'btn', type: 'button', id: 'scr-stop', disabled: scr.running ? null : 'disabled', onclick: stopScript }, 'Stop'),
      h('button', { class: 'btn', type: 'button', id: 'scr-clear', onclick: () => { scr.out = []; drawScriptOut(); } }, 'Clear output'),
      h('button', { class: 'btn', type: 'button', id: 'scr-dl', onclick: () => download((state.name || 'script') + ' output.txt', 'text/plain', scr.out.map(scrText).join('\n')) }, 'Download output'));
    drawScriptOut();
  }
  function scrText(m) {
    if (m.kind === 'print' || m.kind === 'error') return m.text;
    if (m.kind === 'table') { const cols = m.cols || (m.rows.length && !Array.isArray(m.rows[0]) ? Object.keys(m.rows[0]) : []); return [cols.join('\t')].concat(m.rows.map((r) => (Array.isArray(r) ? r : cols.map((c) => r[c])).join('\t'))).join('\n'); }
    if (m.kind === 'plot') return '[plot] ' + (m.spec.ylabel || '') + ' vs ' + (m.spec.xlabel || '');
    if (m.kind === 'design') return '[design offered]';
    if (m.kind === 'done') return '— finished in ' + (m.ms / 1000).toFixed(2) + ' s';
    return '';
  }
  function drawScriptOut() {
    const box = $('#scrOut'); if (!box) return;
    const pal = [css('--accent'), css('--pick'), '#2e8b57', '#8e44ad', '#c0392b', '#d68910'];
    const nodes = [];
    let lines = [];
    const flush = () => { if (lines.length) { nodes.push(h('pre', { style: 'margin:0 0 8px;white-space:pre-wrap;font-family:var(--mono);font-size:12px' }, lines.join('\n'))); lines = []; } };
    scr.out.forEach((m, k) => {
      if (m.kind === 'print') { lines.push(m.text); return; }
      flush();
      if (m.kind === 'error') nodes.push(h('pre', { style: 'margin:0 0 8px;white-space:pre-wrap;color:var(--bad,#c0392b);font-size:12px' }, m.text));
      else if (m.kind === 'done') nodes.push(h('p', { class: 'hint', style: 'margin:0 0 8px' }, scrText(m)));
      else if (m.kind === 'table') {
        const cols = m.cols || (m.rows.length && !Array.isArray(m.rows[0]) ? Object.keys(m.rows[0]) : (m.rows[0] || []).map((_, i) => String(i + 1)));
        const cell = (v) => h('td', null, typeof v === 'number' ? num(v, 6) : v === null || v === undefined ? '' : String(v));
        nodes.push(h('div', { class: 'rtable', style: 'margin-bottom:8px' }, h('table', null, h('thead', null, h('tr', null, cols.map((c) => h('th', null, c)))),
          h('tbody', null, m.rows.slice(0, 2000).map((r) => h('tr', null, (Array.isArray(r) ? r : cols.map((c) => r[c])).map(cell)))))));
      } else if (m.kind === 'plot') {
        const cv = h('canvas', { id: 'scrPlot' + k, 'aria-label': (m.spec.ylabel || 'plot') });
        nodes.push(h('div', { class: 'chartbox', style: 'height:260px;margin-bottom:8px' }, cv));
        requestAnimationFrame(() => { try { lineChart(cv, { x: m.spec.x, xlabel: m.spec.xlabel || '', ylabel: m.spec.ylabel || '', series: (m.spec.series || []).map((s, i) => ({ name: s.name || '', y: s.y, color: s.color || pal[i % pal.length] })) }); } catch (e) { /* bad plot spec */ } });
      } else if (m.kind === 'design') {
        nodes.push(h('div', { style: 'margin:0 0 8px' }, h('button', { class: 'btn sm pri', type: 'button', id: 'scr-use-' + k, onclick: () => scriptUseDesign(m.prescription) }, 'Use this design'), ' ', h('span', { class: 'hint' }, m.prescription.rows.length + ' rows offered by the script')));
      }
    });
    flush();
    box.replaceChildren(...nodes);
    box.scrollTop = box.scrollHeight;
  }
  function scriptUseDesign(p) {
    snapshot('Before a script’s design', true);
    if (p.rows.length === state.rows.length) {
      p.rows.forEach((r, i) => {
        const s0 = state.rows[i];
        s0.radius = typeof r.radius === 'number' ? r.radius : null; s0.thickness = r.thickness;
        if (typeof r.conic === 'number') s0.conic = r.conic;
        if (Array.isArray(r.asphere)) s0.asph = r.asphere.slice();
        if (r.semi_diameter !== undefined) s0.sd = r.semi_diameter;
        if (Array.isArray(r.decenter)) { s0.dx = r.decenter[0]; s0.dy = r.decenter[1]; }
      });
      changed(true); setDirty(true); histRecord(true); toast('Design updated from the script');
    } else {
      const keep = state.versions, st = stateFromImport({ prescription: p, wl: state.wl / 1000, wavelengths: state.wls.map((w) => w / 1000), source: sourceWire() });
      st.versions = keep; adopt(st, 'Design replaced by the script');
    }
  }
  function stopScript() {
    if (scr.worker) { scr.worker.terminate(); scr.worker = null; }
    if (scr.running) { scr.out.push({ kind: 'error', text: 'Stopped after ' + ((performance.now() - scr.t0) / 1000).toFixed(1) + ' s.' }); scr.running = false; }
    $('#scrStatus').textContent = ''; renderScript();
  }
  function runScript() {
    if (scr.running) return;
    const code = scrCode(), d = traceReq('x', {}); delete d.cmd;
    const glue = [
      'self.onmessage = function (e) {',
      '  var d = e.data, out = function (m) { self.postMessage(m); }, cp = function (x) { return JSON.parse(JSON.stringify(x)); };',
      '  var pt = { design: d.design,',
      '    call: function (r) { var o = self.PTEngineJS.call(cp(r)); if (o && typeof o.error === "string") throw new Error(o.error); return o; },',
      '    req: function (cmd, extra) { var b = cp(d.design); b.cmd = cmd; if (extra) for (var k in extra) b[k] = extra[k]; return b; },',
      '    setDesign: function (p) { out({ kind: "design", prescription: cp(p) }); },',
      '    progress: function (f) { out({ kind: "progress", value: +f }); } };',
      '  var fmt = function (x) { return typeof x === "string" ? x : typeof x === "number" ? String(x) : JSON.stringify(x, null, 1); };',
      '  var print = function () { out({ kind: "print", text: Array.prototype.map.call(arguments, fmt).join(" ") }); };',
      '  var table = function (rows, cols) { out({ kind: "table", rows: cp(rows), cols: cols || null }); };',
      '  var plot = function (spec) { out({ kind: "plot", spec: cp(spec) }); };',
      '  var t0 = performance.now();',
      '  try { (new Function("pt", "print", "table", "plot", "\\"use strict\\";\\n" + d.code))(pt, print, table, plot); out({ kind: "done", ms: performance.now() - t0 }); }',
      '  catch (x) { out({ kind: "error", text: String(x && x.message ? x.message : x) + (x && x.stack ? "\\n" + String(x.stack).split("\\n").filter(function (l) { return /anonymous/.test(l); }).slice(0, 3).join("\\n") : "") }); }',
      '};'].join('\n');
    let w;
    try { w = new Worker(URL.createObjectURL(new Blob([workerSource() + '\n' + glue], { type: 'text/javascript' }))); } catch (e) { toast('Scripts need Web Workers: ' + e.message); return; }
    scr.worker = w; scr.running = true; scr.t0 = performance.now(); scr.progress = 0;
    scr.out.push({ kind: 'print', text: '▶ ' + new Date().toLocaleTimeString() });
    $('#scrStatus').textContent = 'running…'; renderScript();
    w.onmessage = (e) => {
      const m = e.data;
      if (m.kind === 'progress') { $('#scrStatus').textContent = 'running… ' + Math.round(100 * Math.max(0, Math.min(1, m.value))) + ' %'; return; }
      scr.out.push(m);
      if (m.kind === 'done' || m.kind === 'error') { scr.running = false; w.terminate(); scr.worker = null; $('#scrStatus').textContent = m.kind === 'done' ? 'finished in ' + (m.ms / 1000).toFixed(2) + ' s' : 'error'; renderScript(); return; }
      drawScriptOut();
    };
    w.onerror = (e) => { e.preventDefault(); scr.out.push({ kind: 'error', text: e.message || 'script error' }); scr.running = false; scr.worker = null; $('#scrStatus').textContent = 'error'; renderScript(); };
    w.postMessage({ code, design: d });
  }
  refreshers.script = renderScript;

  function buildVerify() {
    return h('section', { class: 'tab split', id: 'tab-verify' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'On-device check against the Rust engine', h('span', { class: 'status', id: 'verStatus' })),
        h('div', { class: 'body' }, h('div', { class: 'tiles', id: 'verTiles', style: 'margin-bottom:10px' }), h('div', { class: 'acts', style: 'margin-bottom:10px' }, h('button', { class: 'btn pri', type: 'button', onclick: runVerify }, 'Run the check on this device')), h('div', { class: 'checks', id: 'verList' })))),
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'What this build is'), h('div', { class: 'body prose', id: 'verProse' })),
        h('div', { class: 'panel' }, h('h2', null, 'Design as text'), h('div', { class: 'body' },
          h('textarea', { class: 'in', id: 'designText', 'aria-label': 'Design JSON' }),
          h('div', { class: 'acts', style: 'margin-top:8px' },
            h('button', { class: 'btn sm', type: 'button', onclick: () => { $('#designText').value = JSON.stringify(state); } }, 'Show current design'),
            h('button', { class: 'btn sm', type: 'button', onclick: () => { const t = JSON.stringify(state); $('#designText').value = t; if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast('Design copied'), () => toast('Copy was blocked. Select the text and copy it by hand.')); } }, 'Copy'),
            h('button', { class: 'btn sm', type: 'button', onclick: () => { try { const s = JSON.parse($('#designText').value); if (!s.rows || !s.materials || !s.coatings) throw new Error('missing rows, materials or coatings'); state = normalize(s); save(); toast('Design loaded'); showTab('lens'); } catch (e) { toast('That text is not a Polartrace design: ' + e.message); } } }, 'Load from text'))))));
  }
  function relDiff(a, b, st, path) {
    if (typeof a === 'number' && typeof b === 'number') { let d = Math.abs(a - b) / (1 + Math.abs(a)); if (/\.(d|fast)_(orient|ellip)_deg$|\.linear_axis_deg$/.test(path)) d *= 1e-2; if (!(d <= st.max)) st.max = d; return; }
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { if (a !== b) st.bad = path; return; }
    for (const k of Object.keys(a)) { if (!(k in b)) { st.bad = path + '.' + k; continue; } relDiff(a[k], b[k], st, path + '.' + k); }
  }
  function runVerify() {
    $('#verStatus').textContent = 'running…';
    setTimeout(() => {
      const t0 = performance.now(), cases = self.PT_CASES || []; let pass = 0, worst = 0;
      const items = cases.map((cse) => {
        const st = { max: 0, bad: null };
        relDiff(cse.expect, JSON.parse(JSON.stringify(engine.call(cse.req))), st, '');
        const tol = cse.tol || 1e-8, loose = tol > 1e-8, ok = !st.bad && st.max < tol; if (ok) pass++; if (!loose) worst = Math.max(worst, st.max);
        const pn = cse.req.prescription ? cse.req.prescription.name : '', extraLab = { report: 'Design report (the whole HTML document), ' + pn, coating_field: 'Coating standing-wave field and damage, ' + (cse.req.coating ? cse.req.coating.name : ''), nsc_trace: 'Non-sequential Monte Carlo, ' + pn, drawing: 'Element drawing, ' + pn, gaussian_beam: 'Gaussian beam, ' + pn, colour: 'CIE colour of a ' + (cse.req.kind || 'reflectance') + ' spectrum', coating_colour: 'Coating colour vs angle, ' + (cse.req.coating ? cse.req.coating.name || 'bare interface' : ''), eye_rows: 'Navarro schematic eye, accommodation ' + (cse.req.accommodation || 0) + ' D', eyebox: 'Eye-box analysis, ' + pn, parse_ies: 'IES LM-63 photometric file', parse_ldt: 'EULUMDAT photometric file', parse_rays: 'Ray file', pulse: 'Ultrafast pulse (GD, GDD, TOD, pulse front; compared at 1e-4), ' + pn, fit_deformation: 'Zernike fit of FEA nodal displacements', rii_catalog: 'Material database search “' + (cse.req.query || '') + '”', rii_page: 'Material database page ' + cse.req.page, material: 'Dispersion of ' + (cse.req.material && cse.req.material.RiiDb ? cse.req.material.RiiDb.page : 'a material'), design_start: 'Design assistant: ' + (cse.req.kind || '') + ' starting point' + (cse.req.optimize === false ? '' : ' (compared at 1e-4)'), design_review: 'Design assistant: review, ' + pn, stock_catalog: 'Generic stock-lens catalogue', stock_match: 'Stock-lens matching (compared at 1e-4), ' + pn, tolerance_cost: 'Cost-aware tolerance allocation, ' + pn, stop_analysis: 'STOP analysis (deformations, rigid-body motion, temperature), ' + pn, sensor: 'Image sensor' + (cse.req.sensor && cse.req.sensor.polarizer ? ' (polarization camera)' : '') + ': sampling, noise, quantization', partial_coherence: 'Partially coherent imaging (' + ((cse.req.illumination || {}).kind || 'disk') + ' source, ' + ((cse.req.object || {}).kind || 'bars') + '), ' + pn, illum_design: 'Inverse illumination design, ' + (cse.req.kind || 'lens') + ', ' + ((cse.req.target && cse.req.target.profile) || 'uniform') + ' target' }[cse.req.cmd];
        const what = extraLab ? extraLab : cse.req.cmd === 'mueller_data' ? 'Measured Mueller data, ' + (cse.req.mode || 'parse') + (cse.req.mode === 'fit' ? ' (compared at 1e-4)' : '') : cse.req.cmd === 'pol_synth' ? 'Polarization synthesis, ' + cse.req.mode + (cse.req.prescription ? ' (' + cse.req.prescription.name + ')' : '') + ' (compared at 1e-4)' : cse.req.cmd === 'fans' ? 'Ray and OPD fans, ' + cse.req.prescription.name : cse.req.cmd === 'field_curves' ? 'Field curvature and distortion, ' + cse.req.prescription.name : cse.req.cmd === 'seidel' ? 'Seidel sums, ' + cse.req.prescription.name : cse.req.cmd === 'mtf' ? 'MTF and encircled energy, ' + cse.req.prescription.name : cse.req.cmd === 'tolerance' ? 'Tolerancing, ' + cse.req.prescription.name + (cse.req.compensators && cse.req.compensators.length ? ' with compensators (compared at 1e-4)' : '') : cse.req.cmd === 'import_zmx' ? 'Zemax import' : cse.req.cmd === 'coherence' ? 'Two-ray coherence, ' + cse.req.prescription.name : cse.req.cmd === 'depolarize' ? 'Depolarizing surfaces, one ray, ' + cse.req.prescription.name : cse.req.cmd === 'split' ? 'Polarization ray splitting, ' + cse.req.prescription.name : cse.req.cmd === 'birefringence' ? 'Ray doubling in crystals, ' + cse.req.prescription.name : cse.req.cmd === 'inspect' && cse.req.prescription.name.indexOf('plate') >= 0 ? 'Crystal ray record, ' + cse.req.prescription.name : cse.req.cmd === 'poincare' ? 'Poincaré trajectory of one ray, ' + cse.req.prescription.name : cse.req.cmd === 'mueller_decompose' ? 'Lu–Chipman decomposition of a Mueller matrix' : cse.req.cmd === 'pupil_decompose' ? 'Pupil decomposition, ' + cse.req.prescription.name : cse.req.cmd === 'jones_pupil' ? 'Jones pupil and OPD, ' + cse.req.prescription.name : cse.req.cmd === 'psf_matrix' ? 'ARM, Mueller PSF and OTM, ' + cse.req.prescription.name : cse.req.cmd === 'pupil_fit' ? 'Zernike and Pauli–Zernike fit, ' + cse.req.prescription.name : cse.req.cmd === 'coating_scan' ? 'Coating ' + (cse.req.coating.name || 'bare interface') + ', ' + cse.req.scan : cse.req.cmd === 'coating_optimize' ? 'Coating designer, ' + cse.req.coating.name + ' (compared at 1e-4)' : cse.req.cmd === 'image_sim' ? 'Polarized image simulation, ' + cse.req.prescription.name + ', ' + (cse.req.scene ? cse.req.scene.pattern : 'bars') : cse.req.cmd === 'parse_agf' ? 'Glass catalogue (.agf)' : cse.req.cmd === 'optimize' ? 'Optimiser, ' + cse.req.prescription.name + ' (compared at 1e-4)' : cse.req.cmd === 'spots' ? 'Spot diagrams, ' + cse.req.prescription.name + (cse.req.source && cse.req.source.aim === 'stop' ? ', aimed at the stop' : '') : cse.req.cmd === 'stop_info' ? 'Entrance pupil, ' + cse.req.prescription.name : cse.req.cmd === 'ghosts' ? 'Ghost paths, ' + cse.req.prescription.name + (cse.req.source ? ', ' + cse.req.source.kind + ' source' : '') : cse.req.cmd === 'trace' ? 'Rays from a ' + cse.req.source.kind + ' source' + (cse.req.source.aim === 'stop' ? ' aimed at the stop' : '') + ', ' + cse.req.prescription.name : (cse.req.cmd === 'inspect' ? (cse.req.polarization ? 'Polarized ray record, ' : 'Full ray record, ') : cse.req.cmd === 'first_order' ? 'First-order, ' : (cse.req.cmd || 'Request').replace(/_/g, ' ') + ', ') + pn;
        return h('div', { class: 'check' }, h('span', null, what), h('span', { class: ok ? 'ok' : 'no' }, st.bad ? 'mismatch' : st.max.toExponential(1)));
      });
      $('#verList').replaceChildren(...items);
      $('#verTiles').replaceChildren(tile('Engine in use', engine.name === 'wasm' ? 'Rust' : 'JS port', engine.name === 'wasm' ? 'WebAssembly build of pt-core' : 'line-for-line port of pt-core'), tile('Cases agreeing', pass + ' / ' + cases.length, 'below 1e-8 relative (optimiser 1e-4)'), tile('Worst deviation', worst.toExponential(1), 'relative, any number in any record'));
      $('#verStatus').textContent = 'finished in ' + (performance.now() - t0).toFixed(0) + ' ms';
    }, 20);
  }
  function renderVerify() {
    $('#verProse').replaceChildren(
      h('p', null, engine.name === 'wasm' ? 'This page is running the Rust engine compiled to WebAssembly.' : 'This page is running a JavaScript port of the Rust engine so that it works in a tablet browser with nothing to install. The Rust engine remains the reference: the check on the left replays stored requests and compares every number in the answers with what the Rust build produced.'),
      h('h3', null, 'What the stored cases cover'),
      h('ul', null, h('li', null, 'Full per-surface ray records (position, k̂, bases, Jones, PRT, Mueller, cumulative products) for twelve systems, including mirrors, an asphere, tilted and decentred surfaces, a fold mirror, a total-internal-reflection prism, a folded pancake path, a cylindrical lens, a globally placed freeform mirror and a lens with a tessellated (mesh) face, with and without a chosen input polarization.'), h('li', null, 'Traces from point sources and from explicit ray lists with per-ray wavelength and polarization; rays aimed at the aperture stop of a Cooke triplet over several fields; spot diagrams; entrance pupils.'), h('li', null, 'First-order focal data.'), h('li', null, 'Ghost-path searches (ray splitting at every interface) for four systems.'), h('li', null, 'Reflectance and transmittance of isotropic, absorbing and birefringent stacks against wavelength and angle.')),
      h('h3', null, 'What validates the Rust engine itself'),
      h('p', null, 'The separate physics validation report: about 180 comparisons against Born and Wolf, Macleod, Mansuripur (1990), Welford, Goodman, Lu and Chipman, an independent Berreman 4×4 code and closed-form results, covering thin films, crystals, polarization aberrations, depolarization, ray splitting and the lens-design analyses.'),
      h('h3', null, 'Not in this app yet'),
      h('ul', null, h('li', null, 'Importing STEP or IGES geometry (an STL mesh can be read as a lens surface; STEP, 3MF and OBJ are export only).'), h('li', null, 'Zemax files: sequential surfaces only. Merit functions and multi-configuration data are not read; coatings come in and out through a Zemax coating file.'), h('li', null, 'Stray light from the mechanics: the housing is drawn and exported but not traced (ghosts, ray splitting and surface scatter are).')));
    if (!$('#verList').children.length) runVerify();
  }
  refreshers.verify = renderVerify;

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
      h('p', { class: 'hint', style: 'margin:4px 0 8px' }, 'A starting point from first principles: a best-form singlet (Coddington shape factor), a cemented achromat (thin-lens achromat condition), the classic Cooke triplet scaled to your focal length, or a paraboloid. Thicknesses follow an edge rule, then the curvatures and the image distance are optimised for RMS spot over the field with the focal length held, and the clear apertures are set from the ray heights. It replaces the current design (Undo brings it back).'),
      form,
      h('div', { class: 'acts', style: 'margin:8px 0 14px' }, h('button', { class: 'btn pri', type: 'button', id: 'as-create', disabled: asst.busy ? 'disabled' : null, onclick: assistCreate }, asst.busy ? 'Working…' : 'Create design')),
      asst.out ? h('div', { class: 'hint', style: 'margin-bottom:12px' }, h('ul', null, asst.out.notes.map((n) => h('li', null, n))),
        'RMS spot: ' + asst.out.spots.map((s, i) => 'field ' + (i + 1) + ' ' + num(s.rms_um, 3) + ' µm (Airy ' + num(s.airy_um, 3) + ')').join(', ') + '.') : null,
      h('div', { class: 'subh' }, 'Review this design'),
      h('p', { class: 'hint', style: 'margin:4px 0 8px' }, 'Checks focus, f-number, the diffraction limit, vignetting, the dominant aberrations (with what usually cures them), field curvature, edge and centre thicknesses, intersecting surfaces, apertures larger than a surface and uncoated surfaces. Some findings have a one-click fix.'),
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
      const mk = r.mirror ? keyOf(r.material, 'Aluminium (mirror substrate)') : keyOf(r.material, g && g !== 'MIRROR' ? g : null);
      return row(r.name || 'S' + (i + 1), r.radius || null, r.thickness || 0, mk, r.semi_diameter || null, {
        conic: r.conic || 0, asph: r.asphere || [], kind: r.kind || 'standard', poly: r.poly || [], zern: r.zernike || [], zset: r.zernike_set || 'fringe', qc: r.qcon || [], normR: r.norm_radius || null, mirror: !!r.mirror, stop: p.stop === i, dx: (r.decenter || [0, 0])[0], dy: (r.decenter || [0, 0])[1],
        tx: (r.tilt || [0, 0, 0])[0], ty: (r.tilt || [0, 0, 0])[1], tz: (r.tilt || [0, 0, 0])[2], follow: r.follow || 'None' });
    });
    const wls = [res.wl].concat(res.wavelengths.filter((w) => w !== res.wl)).map((w) => +(w * 1000).toFixed(4));
    const st = { name: p.name || 'Imported', materials: mats, coatings: state ? state.coatings : clone(DEF_COATS), wl: wls[0], wls, ambient: 'Air', pattern: 'fan_y', nrays: 7, pol: { kind: 'unpol', angle: 0 }, rows };
    if (src.kind === 'point') { st.field = [0, 0]; st.fields = [[0, 0]]; st.beam = src.radius; st.src = { kind: 'point', points: src.points, pos: src.points[0], aim: src.radius, csv: '', fill: src.aim === 'stop' ? 'stop' : 'first' }; }
    else { st.fields = src.fields; st.field = src.fields[0]; st.beam = src.radius; st.src = { kind: 'collimated', pos: [0, 0, -100], aim: src.radius, csv: '', fill: src.aim === 'stop' ? 'stop' : 'first' }; }
    if (res.keepExtras) importExtras(res, st, keyOf);
    return st;
  }
  // Engine requests (File → Export, or written by scripts/agents) carry coatings, apertures and polarization in wire form.
  function importExtras(res, st, keyOf) {
    const warn = res.warnings, coats = st.coatings = clone(st.coatings);
    const nOf = (m) => (m && m.Constant ? m.Constant.n : null);
    const items = (list) => (list || []).map((it) => {
      if (it.Repeat) return { t: 'repeat', times: it.Repeat.times | 0, items: items(it.Repeat.items) };
      const L = it.Layer || {}, md = L.medium || {}, th = L.thickness || {};
      if (md.Biaxial) { const n = md.Biaxial.n.map(nOf); if (n.every((x) => x !== null)) return { t: 'layer', kind: 'biaxial', na: n[0], nb: n[1], nc: n[2], az: md.Biaxial.phi_deg || 0, mode: 'nm', v: th.Nm || 0 }; }
      if (!md.Iso) { warn.push('A coating layer with a tensor or non-constant biaxial medium was replaced by an air gap.'); return { t: 'layer', kind: 'iso', material: keyOf({ Catalog: { name: 'AIR' } }, 'Air'), mode: 'nm', v: 0 }; }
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
        let name = c.name || 'Imported coating', k = 2;
        while (coats[name] && JSON.stringify(coats[name]) !== js) name = (c.name || 'Imported coating') + ' (' + k++ + ')';
        coats[name] = ui; R.coating = name; R.flip = false;
      }
      const a = r.aperture;
      if (a === 'None') R.ap = 'none';
      else if (a && a.Annular) { R.ap = 'annular'; R.inner = a.Annular.inner; R.sd = a.Annular.outer; }
      else if (a && a.Rectangular) { R.ap = 'rect'; R.hx = a.Rectangular.half_x; R.hy = a.Rectangular.half_y; }
      else if (a && a.Elliptical) { R.ap = 'ellipse'; R.hx = a.Elliptical.half_x; R.hy = a.Elliptical.half_y; }
      else if (a && a.Circular) { R.ap = 'circular'; R.sd = a.Circular.radius; }
      const extra = ['grating', 'crystal', 'stress', 'thermal_gradient', 'scatter', 'depolarizer', 'deformation', 'mesh', 'global'].filter((f) => r[f]);
      if (extra.length) warn.push('Row ' + (i + 1) + ': ' + extra.join(', ') + ' not imported; set it in the Surface panel.');
    });
    if (res.ambient) st.ambient = keyOf(res.ambient, 'Air');
    const pz = res.polarization;
    if (pz && pz.jones) {
      const [[xr, xi], [yr, yi]] = pz.jones, r = Math.SQRT1_2;
      if (Math.abs(xi) < 1e-9 && Math.abs(yi) < 1e-9) st.pol = { kind: 'lin', angle: +(Math.atan2(yr, xr) * 180 / Math.PI).toFixed(4) };
      else if (Math.abs(xr - r) < 1e-6 && Math.abs(yi + r) < 1e-6) st.pol = { kind: 'rcp', angle: 0 };
      else if (Math.abs(xr - r) < 1e-6 && Math.abs(yi - r) < 1e-6) st.pol = { kind: 'lcp', angle: 0 };
      else warn.push('Elliptical input polarization was set to unpolarized.');
    } else if (pz && pz.stokes) {
      const [s0, s1, s2, s3] = pz.stokes, dop = Math.hypot(s1, s2, s3) / (s0 || 1);
      if (dop < 1e-6) st.pol = { kind: 'unpol', angle: 0 };
      else if (Math.abs(s3) < 1e-6 * (s0 || 1)) st.pol = { kind: 'lin', angle: +(Math.atan2(s2, s1) * 90 / Math.PI).toFixed(4) };
      else if (Math.abs(Math.abs(s3) - (s0 || 1)) < 1e-6) st.pol = { kind: s3 > 0 ? 'rcp' : 'lcp', angle: 0 };
      else warn.push('Partially or elliptically polarized input was set to unpolarized.');
    }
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
    if (src.kind === 'list') throw new Error('its source is a ray list, which the workbench cannot hold');
    if (!src.fields) src.fields = [[0, 0]];
    const res = { prescription: p, source: src, wl, wavelengths: (j.wavelengths && j.wavelengths.length ? j.wavelengths : [wl]), glass_names: [], ambient: p.ambient, polarization: j.polarization, keepExtras: true, warnings: [] };
    if (!j.source) res.warnings.push('The file has no source or wavelengths, so the beam is on axis with radius ' + src.radius + ' mm' + (j.wl || j.wavelengths ? '' : ' at 587.6 nm') + '. Set them in the Rays panel.');
    const st = stateFromImport(res);
    if (src.pattern) st.pattern = src.pattern;
    if (src.n) st.nrays = src.n;
    return { st, warnings: res.warnings, msg: 'Opened ' + (p.name || name) + (j.bare ? ' (a bare prescription)' : lines > 1 ? ' from line ' + (idx + 1) + ' of ' + lines + ' (a request file)' : ' from an engine request') };
  }
  function openText(txt, name, srcKind) {
    let d;
    try { d = designFromText(txt, name); adopt(d.st, d.msg, { src: srcKind, file: name }); }
    catch (e) { toast(name + ' could not be opened: ' + e.message); return; }
    if (d.warnings && d.warnings.length) showDialog('Opened ' + name, [h('p', null, 'Check these before you analyse the design:'), h('ul', null, d.warnings.map((w) => h('li', null, w)))]);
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
  function importZmxBuf(buf, name, coatingFile) {
    {
      let res;
      const glasses = Object.keys(state.materials).filter((k) => state.materials[k].Zemax).map((k) => ({ name: k, material: state.materials[k] }));
      try { res = call(Object.assign({ cmd: 'import_zmx', text: decodeText(buf), glasses }, coatingFile !== undefined ? { coating_file: coatingFile } : {})); } catch (e) { toast('Could not import ' + name + ': ' + e.message); return; }
      try { adopt(stateFromImport(res), 'Imported ' + name, { src: 'zmx', file: name }); } catch (e) { toast('Could not import ' + name + ': ' + e.message); return; }
      showDialog('Imported ' + name, [h('p', null, res.prescription.rows.length + ' surfaces, ' + res.wavelengths.length + ' wavelength' + (res.wavelengths.length > 1 ? 's' : '') + ', ' + (res.source.fields || res.source.points).length + ' field' + ((res.source.fields || res.source.points).length > 1 ? 's' : '') + '.' + (res.source.aim === 'stop' ? ' Rays are aimed at the stop.' : '')),
        res.warnings.length ? h('ul', null, res.warnings.map((w) => h('li', null, w))) : h('p', null, 'No warnings.'),
        h('p', { class: 'hint' }, 'Check the layout and the first-order data against the original. Coatings are read from a coating file (.dat) chosen together with the .zmx' + (coatingFile !== undefined ? ' (one was read)' : '') + '; tolerance, merit-function and multi-configuration data are not read.')]);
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
    const q = new URLSearchParams(hs.slice(1)), ex = q.get('example'), tab = q.get('tab'), view = q.get('view');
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
      h('p', null, 'A polarization ray tracer for lenses, coatings, crystals and depolarizing surfaces, with the classical lens-design analyses. Everything runs in this page; nothing is uploaded.'),
      h('p', { class: 'doclinks' }, h('a', { href: DOC_TUTORIALS, target: '_blank', rel: 'noopener', class: 'btn pri' }, 'Workflow tutorials'), ' ', h('a', { href: DOC_REFERENCE, target: '_blank', rel: 'noopener', class: 'btn' }, 'Technical reference'), h('span', { class: 'hint' }, ' Ten step-by-step tutorials; every formula and assumption.')),
      h('h3', null, 'Keyboard'),
      h('div', { class: 'welcome' }, h('div', { class: 'keys' },
        ...[['palette', 'command palette: any tab, view, example, file action or setting'], ['keys', 'see and change every shortcut'], ['undo', 'undo'], ['redo', 'redo'], ['file.save', 'save the design as a file'], ['tab.lens', 'go to a tab: G, then the tab’s letter (G E Elements, G S Spots, G P Polarization…)'], ['nexttab', 'next tab ([ for the previous one)'], ['view.fit', 'fit the layout or the 3D view'], ['panel.max', 'expand the panel under the pointer'], ['panel.pin', 'pin the panel under the pointer to the Board']]
          .filter(([id]) => hkKeyOf(id)).flatMap(([id, t]) => [h('kbd', null, hkKeyOf(id)), h('span', null, t)]),
        h('kbd', null, '↑ ↓'), h('span', null, 'in a number field, nudge the last digit typed; Shift ×10, Alt ÷10'),
        h('kbd', null, 'Esc'), h('span', null, 'close a menu, the palette or a dialog'))),
      h('p', null, h('button', { class: 'btn', type: 'button', id: 'help-keys', onclick: () => showKeys() }, 'All shortcuts and how to change them')),
      h('p', { class: 'hint' }, 'Drag the bar between a picture and its editor to resize them (double-click resets). The theme button in the header switches between system, light and dark.'),
      h('h3', null, 'First steps'),
      h('ol', null, h('li', null, 'Pick a system from Examples (top right), or use File → New, Open or Import Zemax (.zmx). The design’s name shows at the top left; tap it to rename. Loading an example keeps you on the tab you are on and tells you where it looks best.'),
        h('li', null, 'On the Lens tab tap a surface on the right to edit it. Under Rays set the source (collimated beam or point), fields, wavelengths and input polarization.'),
        h('li', null, 'Tap any ray in the layout to see everything tracked for it (Ray inspector). Configs (beside Surfaces) holds several versions of one design: zoom positions, swapped parts.'),
        h('li', null, 'Undo and redo any edit with ↶ ↷ in the header, or Ctrl+Z and Ctrl+Shift+Z.'),
        h('li', null, 'Use the tabs for analyses; every panel can export its picture (PNG) or table (CSV) from the buttons in its header.')),
      h('h3', null, 'What each tab does'),
      h('ul', null, li('Spots', 'spot diagrams per field with the Airy disk, on the image or any other surface.'), li('Rays', 'every ray at every surface (or one surface) as a sortable table, exported as CSV. Choose here which ray data is tracked: switching off polarization or Jones matrices saves time and memory, and the choice is saved with the design.'), li('Lens', 'the layout and the surface editor; Sequential or Non-sequential at the top of the layout. Non-sequential mode launches sources (collimated, point, Lambertian, sphere, Gaussian) by Monte Carlo through every surface in any order, splitting at interfaces and gratings, with irradiance and stray-light maps on detector surfaces. Each surface can be set to refract, reflect, both, absorb or pass.'), li('Analysis', 'ray and OPD fans, field curvature and distortion, Seidel sums, polychromatic and through-focus MTF, encircled energy, Gaussian beams, fibre coupling, physical optics propagation (diffraction of the sampled field through the system) and element drawings.'),
        li('Optimize', 'damped least squares on curvatures, thicknesses, conics, aspheres and coating layers, toward a small spot and focal-length, track and polarization targets (retardance, diattenuation, cross-polarized leak, transmission), plus any operands you add in the merit function editor (distortion, field curvature, Seidel terms, MTF, or any number from any analysis).'), li('Tolerance', 'sensitivity table and Monte Carlo of manufacturing errors with a refocus compensator.'),
        li('Coatings', 'thin-film stacks, isotropic and anisotropic; the shift with temperature and humidity; the standing-wave E-field inside the stack and a laser-damage estimate.'), li('File → Design report', 'a printable report of the design: layout, prescription, spots, MTF, aberrations, polarization, tolerancing and element drawings.'), li('Gratings', 'rigorous (RCWA) efficiencies of lamellar gratings and wire grids against angle, wavelength, height, period or fill; a surface can carry a grating and trace one order.'), li('Polarization', 'pupil maps (at any surface), maps across the field, Jones and Mueller pupils, polarization PSF and MTF, Zernike fits, Lu–Chipman decomposition, Poincaré sphere, ray doubling in crystals, depolarization, and the retarder solver: waveplate and LCVR settings between any two states, Euler (Q-H-Q, LCVR 0°/45°/0°) decompositions, achromatic stacks and compensators.'),
        li('Ghosts', 'ghost paths and full polarization ray splitting.'), li('Materials', 'dispersion data.'), li('Verify', 'replays stored results of the reference Rust engine on this device.')),
      h('h3', null, 'Saving your work'),
      h('p', null, 'Designs are kept in this browser automatically. File → Save writes a .ptdesign.json file you can send; File → Open reads it back; File → Share link puts the whole design inside a link.'),
      h('h3', null, 'Units'),
      h('p', null, 'Lengths in mm, wavelengths in nm on screen, angles in degrees. Optical path differences are in waves of the wavelength shown.'),
      h('h3', null, 'About this demo'),
      h('p', null, 'The engine is checked against published results (Born & Wolf, Macleod, Mansuripur, Welford, Goodman and others) in the physics validation report, and this JavaScript engine is checked number by number against the Rust engine. It is demonstration software: verify results that matter before relying on them.')]);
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
    if (R.sections.includes('tolerance')) req.tolerance = { monte_carlo: { trials: 30 } };
    return req;
  }
  function reportDialog() {
    const R = state.report = state.report || { title: '', author: '', notes: '', sections: REPORT_SECTIONS.map((x) => x[0]) };
    const msg = h('p', { class: 'hint', id: 'rep-msg' }, 'Builds a printable HTML report from the current design, ray source and wavelengths. Open it to print or save as PDF, or download the file.');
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
    return Object.assign({ cmd, prescription: p, wl: state.wl / 1000, material_names: state.rows.map((r) => (r.mirror ? null : r.material)), edge_margin: ana.cad.margin || 0 }, ana.cad.mirrorT > 0 ? { mirror_thickness: ana.cad.mirrorT } : {}, extra || {});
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
        mesh ? select('Units', cadUi.units, [['mm', 'Millimetres'], ['in', 'Inches']], (v) => { cadUi.units = v; keep(); }, 'cad-units') : null,
        mesh ? select('Coordinates', cadUi.frame, [['global', 'Global (assembled)'], ['local', 'Per part (local)']], (v) => { cadUi.frame = v; keep(); }, 'cad-frame') : null),
      h('div', { class: 'acts', style: 'flex-wrap:wrap;gap:6px 18px' },
        ck('Housing (barrel, spacers, retainers)', 'housing', 'cad-hs'),
        ck('Ray bundle (0.2 mm tubes)', 'rays', 'cad-rays', !mesh), ck('Aperture-stop plate', 'stop', 'cad-stop', !mesh), ck('Detector plate', 'detector', 'cad-det', !mesh)),
      h('p', { class: 'hint' }, np + ' optical part' + (np === 1 ? '' : 's') + '. ' + (mesh ? 'Round lenses and mirrors carry the edges set in the Elements tab (chamfers, bores, flats); prisms, cubes and tilted parts are built from their surfaces, with a square outline where the aperture is rectangular. Every part is a closed solid named after its surfaces, so CAD programs and slicers see separate bodies. Binary STL is the smallest; 3MF also carries the part names and units; Per part (local) puts each part\u2019s first vertex at the origin.' : 'STEP writes exact solids: spheres, planes and cylinders exactly, aspheres as B-spline profiles, and prisms, cubes, tilted and freeform faces as plane or B-spline faces' + (prisms ? ' (' + prisms + ' part' + (prisms === 1 ? '' : 's') + ' here)' : '') + '. Rays and plates are mesh only.')),
      h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'button', id: 'cad-go', onclick: () => { keep(); const d = document.getElementById('cad-dlg'); if (d) d.remove(); exportCad(cadUi); } }, 'Export'))], 'cad-dlg');
  }
  // ── Zemax export and the release package ──
  function zmxReq() {
    const r = traceReq('export_zmx'); r.material_names = state.rows.map((x) => (x.mirror ? null : x.material)); return r;
  }
  function exportZemax() {
    let r; try { r = call(zmxReq()); } catch (e) { toast('Could not export: ' + e.message); return; }
    if (r.error) { toast(r.error); return; }
    let name = fileStem() + '.zmx';
    if (r.coating_file) { name = fileStem() + '_zemax.zip'; download(name, 'application/zip', zipFiles([[r.file_name, r.text], [r.coating_file_name, r.coating_file]])); }
    else download(name, 'text/plain', r.text);
    toast(r.surfaces + ' surfaces written to ' + name + (r.warnings.length ? '. ' + r.warnings.length + ' note' + (r.warnings.length === 1 ? '' : 's') + ': ' + r.warnings.join('; ') : ''), r.warnings.length ? 12000 : undefined);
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
        !p.closest('#tab-board') ? h('button', { class: 'xb pin', type: 'button', title: 'Pin this picture, its numbers and the design to the Board, to compare with others', 'aria-label': 'Pin to the Board', onclick: () => pinPanel(p) }, 'Pin') : null,
        h('button', { class: 'xb png', type: 'button', title: 'Download the picture as PNG', onclick: () => exportPng(p) }, 'PNG'),
        h('button', { class: 'xb csv', type: 'button', title: 'Download the tables as CSV', onclick: () => exportCsv(p) }, 'CSV'));
      h2.append(box);
    }
    const upd = () => { for (const p of document.querySelectorAll('.panel')) { const b = p.querySelector('.xbtns'); if (!b) continue; const pn = b.querySelector('.png'), cs = b.querySelector('.csv'), pi = b.querySelector('.pin'); if (pn) pn.hidden = !p.querySelector('canvas'); if (pi) pi.hidden = !p.querySelector('canvas'); if (cs) cs.hidden = !p.querySelector('table'); } };
    let pend = false;
    new MutationObserver(() => { if (!pend) { pend = true; requestAnimationFrame(() => { pend = false; upd(); }); } }).observe($('#main'), { childList: true, subtree: true });
    upd();
  }

  // ═════════ ANALYSIS TAB ═════════
  const ana = { view: 'fan', field: 0, data: null, key: '', err: null, n: 33, m: 128, nu: 0, tfRange: 0.05, nfan: 21,
    cad: { el: 0, margin: 0, mirrorT: null, tct: 0.05, tdia: 0.05, trad: 0.2, cen: 3, pow: 3, irr: 1, stress: 10, imp: '5/ 3×0.16' },
    pp: { kind: 'gaussian', n: 256, width: null, radius: null, log: false, fib: false },
    eb: { pupil: 4, acc: 0, relief: 0, hx: 4, hy: 4, n: 7, rays: 15, field: 0, show: 'bright' },
    pu: { fwhm: 25, gdd: 0, shape: 'gaussian', n: 15, pol: 'x' },
    sk: { el: 0, tol: 0.25, maxc: 5, iters: 10, dmax: 1.5, etol: 0.05 },
    st: { row: 0, z: '', norm: null, dx: 0, dy: 0, dz: 0, tx: 0, ty: 0, temp: null, units: 'mm', fit: null },
    sn: { scene: 'star', period: null, irr: 0.04, pixel: 3.45, ff: 0.9, qe: 0.7, fw: 10000, rn: 2.5, dark: 5, exp: 10, bits: 12, pol: false, er: 300, noise: true, seed: 1 },
    pc: { obj: 'bars', period: null, duty: 0.5, bg: 0, depth: 0.2, il: 'disk', sigma: 0.5, sin: 0.3, sout: 0.7, sc: 0.5, rad: 0.2, ns: 21, n: 33 },
    gb: { w: null, wy: null, wz: null, sz: -1, m2: 1, after: null, mfd: 10.4, fkind: 'sm', slow: 0, ox: 0, oy: 0, dz: null, tilt: 0, n: 64 }, gbAuto: 0 };
  const ANA_VIEWS = [['fan', 'Ray fans (transverse aberration)'], ['opd', 'OPD fans'], ['field', 'Field curvature and distortion'], ['foot', 'Footprints and vignetting'], ['seidel', 'Seidel aberrations'], ['mtf', 'MTF (polychromatic)'], ['tf', 'Through-focus MTF'], ['ee', 'Encircled energy'], ['gauss', 'Gaussian beam (q-parameter)'], ['fiber', 'Fibre coupling (SM / PM)'], ['pop', 'Physical optics propagation'], ['eyebox', 'Eye box: the design seen by an eye'], ['pulse', 'Ultrafast pulse: dispersion and pulse front'], ['pcoh', 'Partially coherent imaging (bars, edges)'], ['sensor', 'Camera sensor: sampling, noise, polarization camera'], ['stop', 'STOP: surface deformations, rigid-body motion, temperature'], ['stock', 'Stock-lens matching'], ['draw', 'Element drawings and CAD export']];
  const ANA_HINT = {
    foot: 'Where the beam lands on each surface, against its semi-diameter, and how much of the entrance pupil reaches the image at each field. Pick a surface; a 21 × 21 grid per field and wavelength is traced through every surface in one run.',
    stock: 'Replace one lens element of the design by a stock lens. Candidates come from a generic catalogue of plano-convex, biconvex and plano-concave N-BK7 singlets and cemented N-BK7/N-SF11 achromats (D 6–50.8 mm, f 10–1000 mm; radii follow the usual vendor formulas, so check the vendor’s own data before ordering). Lenses whose focal length is within the tolerance of the element’s, and whose diameter covers the element but is at most the given ratio larger, are tried in both orientations. For each, the air spaces before and after it are re-optimised for polychromatic RMS spot with the system focal length held. Candidates that keep the system focal length within the EFL tolerance are ranked first by RMS spot, the others after them (greyed): the air spaces cannot restore the focal length of a single-element system, and a longer focal length would otherwise win on spot size alone. The design itself, with the same air spaces free, is the reference. “Use” puts the lens and its air spaces into the design.',
    fan: 'Transverse ray aberration on the image surface against normalised pupil coordinate, for the tangential (y) and sagittal (x) fans, relative to the primary-wavelength chief ray (so lateral colour shows as an offset). Pupil coordinates are on the stop when rays are aimed at it.',
    opd: 'Optical path difference (waves) along the same fans, referred to each wavelength\'s chief ray and its reference sphere centred on the chief-ray image point.',
    field: 'Tangential and sagittal focus positions (from close rays either side of the chief ray) measured from the image surface, and distortion of the chief-ray image height against its paraxial value, for field angles along y up to the largest field. Needs a collimated source.',
    seidel: 'Third-order (Seidel) sums per surface from paraxial marginal and chief rays (Welford): S_I spherical, S_II coma, S_III astigmatism, S_IV Petzval, S_V distortion, C_I axial and C_II lateral colour. Needs a coaxial system without tilts or decentres.',
    mtf: 'Diffraction MTF of the unpolarized PSF (incoherent sum over polarizations, depolarizing surfaces included), every wavelength on the primary wavelength\'s reference sphere so colour is included, weighted equally. Tangential = frequencies along y. The grey curves are the same pupil without aberrations.',
    tf: 'MTF at one spatial frequency as the image plane moves along the chief ray, from the same pupil data.',
    ee: 'Fraction of the energy inside a circle about the primary chief-ray image point: diffraction (from the polychromatic PSF), geometric (ray landing points) and the aberration-free limit.',
    gauss: 'A Gaussian beam (1/e² radius w₀ at its waist, optionally elliptical and with M² > 1) carried through the lens with the complex beam parameter q. The ABCD matrices come from real rays traced next to the beam\'s axis, so tilted and folded systems work; x and y are treated separately (the cross-coupling of the two is reported). Primary wavelength; the beam enters along z from the start plane.',
    pop: 'Physical optics propagation: the beam is sampled as a complex field on an N × N grid and diffracted from surface to surface, following a Gaussian pilot beam: by the angular spectrum near a focus, and on a grid of direction cosines against an exact spherical wavefront far from it, so fast beams and tiny foci stay resolved. Each surface is crossed by local rays (exact refraction or reflection, sag and obliquity in the optical path, ray-tube Jacobian for the irradiance), with its aperture and the coating or Fresnel transmission at normal incidence. It includes diffraction by apertures, truncation, aberrations and focal shift. The map is the irradiance at the image surface (log scale optional); the fibre coupling is the exact overlap with the mode. Coaxial systems only.',
    eyebox: 'An eye looks into the instrument: the Navarro schematic eye (aspheric cornea and lens, accommodation, dispersive media) is placed behind the last row, its cornea at the eye relief, and moved over a grid of positions across the eye box, looking straight ahead. At each position every field is traced to the retina. Brightness is the fraction of the launched rays that pass the eye pupil; blur is the RMS retinal spot as a visual angle; the perceived direction comes from where the image lands on the retina. Pupil swim is how much that direction wanders as the eye moves; uniformity is the dimmest over the brightest position that sees the field. Put the last row of the design where the eye should be (for an afocal instrument, near its exit pupil).',
    draw: 'Manufacturing drawing of each element (lens: a row with glass after it and the next row; mirror: a mirror row with a substrate behind it). Each surface ends at its clear aperture; the edge margin adds a flat annulus out to the mounting diameter. Tolerance codes follow ISO 10110 (0/ stress birefringence, 3/ form in fringes power(irregularity), 4/ centring, 5/ surface imperfections) and are written as you enter them. STEP export writes exact spherical, flat and cylindrical faces (spheres and flats on a common axis only); STL writes a triangle mesh of any surface. Coordinates are global, in mm.',
    pulse: 'An ultrafast pulse through the design. The spectral phase φ(ω) = ωL/c + coating phase is traced at five frequencies across the pupil (on the central wavelength\'s reference sphere), giving the group delay, group-delay dispersion (GDD) and third-order dispersion (TOD) of every pupil sample. The pulse-front delay is how far the pulse front lags the phase front relative to the chief ray (a lens delays the centre of the pulse front, Bor 1988); it lengthens a focused pulse even when the GDD is compensated. The temporal pulse at the reference point is the coherent sum over the pupil; put the image surface at focus. Pre-chirp the input (negative GDD) to compensate the glass.',
    pcoh: 'Image of a one-dimensional object (bars, a sine grating or an edge) under partially coherent Köhler illumination, by Abbe\'s method: every point of the source (a disk of radius σ, an annulus or a dipole, in units of the pupil radius) lights the object from its own direction, the object\'s diffraction orders pass through the traced pupil (its apodization and aberrations at the primary wavelength), and the intensities from all source points add. σ = 0 is coherent (cutoff NA/λ), σ = 1 fills the pupil (cutoff 2NA/λ). Periods are in the image plane. The right-hand chart is the contrast of the object against its frequency.',
    sensor: 'A test scene imaged through the design (the polarized image simulation: Mueller PSF of the first field at the primary wavelength, with the input polarization from Rays) onto an image sensor: square pixels with a fill factor, quantum efficiency, dark current, full well, shot and read noise and quantization (12 bits by default; gain = full well / 2^bits). The polarization camera puts 0°, 45°, 90° and 135° wire-grid micro-polarizers on the pixels in 2 × 2 super-pixels and reconstructs the degree and angle of linear polarization; set the input polarization in Rays → Input. Irradiance is for a scene value of 1.',
    stop: 'Structural–thermal–optical performance. A load case deforms one surface by Fringe Zernike terms (µm, over the semi-diameter unless given; load FEA nodal displacements x, y, dz from a CSV file to fit them, piston and tilt removed as rigid-body motion), moves it rigidly (decentre, axial shift, tilt) and soaks the whole design at a temperature. The deformation is traced exactly as part of the surface. Compared with the nominal design: RMS spot and centroid (boresight) per field on the image surface, best-focus shift, and RMS wavefront and Strehl of the first field. “Apply to the design” keeps the deformation on the row.',
    fiber: 'Coupling into a single-mode or polarization-maintaining fibre at the image surface: the Gaussian beam is sampled as rays (amplitude and wavefront curvature at the start plane), traced with full polarization, and overlapped with the fibre mode backed up to the plane after the last lens. Fresnel and coating losses, aberrations, clipping and polarization are all included. Defocus blank = at the Gaussian waist. PM fibres report the power in the slow and fast modes and the extinction ratio (PER) for the Lens tab\'s input polarization (linear x when unpolarized).' };
  // ═════════ FOOTPRINTS AND VIGNETTING ═════════
  // One grid trace (ray_table, every surface) per request: the beam's footprint on any surface against its clear
  // aperture, how full each surface is, and the fraction of the entrance pupil that reaches the image per field.
  ana.foot = ana.foot || { surf: null, n: 21, data: null, key: '' };
  function footReq() {
    const src = sourceWire(ana.foot.n); src.pattern = 'grid';
    return Object.assign(traceReq('ray_table'), { source: src, surface: 'all', track: { position: true, direction: false, path: false, polarization: false, jones: false }, max_rows: 400000 });
  }
  function footCompute(force) {
    let req; try { req = footReq(); } catch (e) { ana.err = e.message; ana.foot.data = null; footDraw(); return; }
    const key = JSON.stringify(req);
    if (!force && key === ana.foot.key && ana.foot.data) { footDraw(); return; }
    ana.foot.key = key; ana.foot.data = null; ana.err = null; $('#anaStatus').textContent = 'tracing…'; footDraw();
    const t0 = performance.now();
    runAsync(req).then((d) => {
      if (ana.foot.key !== key || ana.view !== 'foot') return;
      if (!d || d.error) { ana.err = d ? d.error : 'no result'; ana.foot.data = null; }
      else { ana.foot.data = footDigest(d); ana.err = null; $('#anaStatus').textContent = 'in ' + (performance.now() - t0).toFixed(0) + ' ms'; }
      footDraw();
    });
  }
  /** rows → per-surface hits and per-field throughput */
  function footDigest(d) {
    const c = (n) => d.columns.indexOf(n), iR = c('ray'), iF = c('field'), iS = c('status'), iSu = c('surface'), iX = c('local_x'), iY = c('local_y');
    const hits = new Map(), rays = new Map();
    for (const r of d.rows) {
      const f = iF >= 0 ? r[iF] : 0, key = r[iR];
      if (!rays.has(key)) rays.set(key, { f, ok: r[iS] === 'ok' });
      const s = r[iSu]; if (s === null || s === undefined || iX < 0) continue;
      if (!hits.has(s)) hits.set(s, []);
      hits.get(s).push([r[iX], r[iY], f]);
    }
    const byField = new Map();
    for (const { f, ok } of rays.values()) { const b = byField.get(f) || { n: 0, ok: 0 }; b.n++; if (ok) b.ok++; byField.set(f, b); }
    return { hits, byField, surfaces: [...hits.keys()].sort((a, b) => a - b), truncated: d.truncated };
  }
  function footDraw() {
    const v = ana.view; if (active !== 'ana' || v !== 'foot') return;
    { const c2 = $('#anaC2'); if (c2) c2.parentElement.style.display = ''; const c1 = $('#anaC1'), sv = $('#anaSvg'); if (c1) c1.parentElement.parentElement.style.display = 'grid'; if (sv) sv.style.display = 'none'; }
    $('#anaView').replaceChildren(select('', v, ANA_VIEWS, (x) => { ana.view = x; computeAna(false); }, 'ana-view'));
    $('#anaHint').textContent = ANA_HINT.foot;
    const F = ana.foot, D = F.data, rowsAll = seqRows();
    // the table counts surfaces and fields from 0, like the rows
    const surfOpts = D ? D.surfaces.map((s) => [String(s), surfaceName(s)]) : rowsAll.map(([i, l]) => [String(i), l]);
    const stop = state.rows.findIndex((r) => r.stop);
    if (F.surf === null || (D && !D.surfaces.includes(F.surf))) F.surf = D && D.surfaces.length ? (D.surfaces.includes(stop) ? stop : D.surfaces[0]) : Math.max(0, stop);
    $('#anaForm').replaceChildren(select('Surface', String(F.surf), surfOpts, (x) => { F.surf = +x; footDraw(); }, 'ft-surf'),
      select('Rays across the pupil', String(F.n), [['11', '11 × 11'], ['21', '21 × 21'], ['31', '31 × 31'], ['41', '41 × 41']], (x) => { F.n = +x; footCompute(false); }, 'ft-n'),
      h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: () => footCompute(true) }, 'Compute')));
    const cv1 = $('#anaC1'), cv2 = $('#anaC2');
    if (!D) { for (const cv of [cv1, cv2]) { const { g } = fitCanvas(cv); g.fillStyle = css(ana.err ? '--bad' : '--mute'); g.font = '13px ' + css('--body'); g.fillText(ana.err || 'Tracing…', 16, 26); } $('#anaTiles').replaceChildren(); $('#anaTable').replaceChildren(); return; }
    const pts = D.hits.get(F.surf) || [], row = F.surf, sd = caOf(row), apSd = state.rows[row] ? state.rows[row].sd : null;
    const fieldsN = [...D.byField.keys()].sort((a, b) => a - b), cols = stC();
    const fcol = (f) => cols[(fieldsN.indexOf(f) + cols.length) % cols.length];
    // footprint plot
    { const { g, w, h: hh } = fitCanvas(cv1); const R = Math.max(sd || 0, apSd || 0, ...pts.map((p) => Math.hypot(p[0], p[1]))) * 1.08 || 1;
      const s = Math.min(w, hh - 24) / (2 * R), cx = w / 2, cy = (hh - 24) / 2 + 4;
      g.strokeStyle = css('--line'); g.lineWidth = 1; g.beginPath(); g.moveTo(cx - R * s, cy); g.lineTo(cx + R * s, cy); g.moveTo(cx, cy - R * s); g.lineTo(cx, cy + R * s); g.stroke();
      if (apSd > 0) { g.strokeStyle = css('--ink2'); g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, apSd * s, 0, 2 * Math.PI); g.stroke(); }
      if (sd > 0 && Math.abs(sd - (apSd || 0)) > 1e-6) { g.strokeStyle = css('--accent'); g.setLineDash([5, 4]); g.beginPath(); g.arc(cx, cy, sd * s, 0, 2 * Math.PI); g.stroke(); g.setLineDash([]); }
      g.globalAlpha = 0.8; for (const [x, y, f] of pts) { g.fillStyle = fcol(f); g.fillRect(cx + x * s - 1.3, cy - y * s - 1.3, 2.6, 2.6); } g.globalAlpha = 1;
      g.fillStyle = css('--ink2'); g.font = '11px ' + css('--body'); g.textAlign = 'left';
      g.fillText('Surface ' + surfaceName(row) + (apSd > 0 ? ' · solid circle: semi-diameter ' + lenFmt(apSd, 3) : '') + (sd > 0 && Math.abs(sd - (apSd || 0)) > 1e-6 ? ' · dashed: clear aperture used ' + lenFmt(sd, 3) : ''), 8, hh - 6);
      cv1.setAttribute('role', 'img'); cv1.setAttribute('aria-label', 'Beam footprint on surface ' + surfaceName(row) + ': ' + pts.length + ' ray hits from ' + fieldsN.length + ' field' + (fieldsN.length > 1 ? 's' : '') + '.'); }
    // throughput against field
    const fl = fieldList(), fx = fieldsN.map((f) => { const p = fl[f]; return p && Array.isArray(p) ? Math.hypot(p[0], p[1]) : f; });
    const thr = fieldsN.map((f) => { const b = D.byField.get(f); return b.n ? b.ok / b.n : 0; }), rel = thr.map((t) => t / (thr[0] || 1));
    if (fieldsN.length > 1 && fx.every((x, i) => i === 0 || x > fx[i - 1])) lineChart(cv2, { x: fx, xlabel: state.src.kind === 'point' ? 'Field height (mm)' : 'Field angle (°)', ylabel: 'Fraction of the pupil reaching the image', ymin: 0, ymax: 1.05, series: [{ name: 'Through', y: thr, color: css('--accent') }, { name: 'Relative to the axis', y: rel, color: css('--pick') }] });
    else { const { g, w } = fitCanvas(cv2); g.fillStyle = css('--ink'); g.font = '600 15px ' + css('--body'); g.fillText(num(100 * thr[0], 1) + ' % of the pupil reaches the image', 16, 34); g.font = '12px ' + css('--body'); g.fillStyle = css('--mute'); g.fillText(fieldsN.length > 1 ? 'Fields are not in increasing order, so no curve is drawn.' : 'Add fields on the Lens tab to see vignetting across the field.', 16, 56); void w; }
    // tiles and table, per field on the chosen surface
    const per = fieldsN.map((f) => { const p = pts.filter((q) => q[2] === f); if (!p.length) return { f, n: 0 }; const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]); const rmax = Math.max(...p.map((q) => Math.hypot(q[0], q[1]))); const z0 = (v) => (Math.abs(v) < 1e-9 ? 0 : v); return { f, n: p.length, cx: z0((Math.min(...xs) + Math.max(...xs)) / 2), cy: z0((Math.min(...ys) + Math.max(...ys)) / 2), hx: (Math.max(...xs) - Math.min(...xs)) / 2, hy: (Math.max(...ys) - Math.min(...ys)) / 2, rmax }; });
    const rAll = Math.max(0, ...per.filter((p) => p.n).map((p) => p.rmax)), fill = apSd > 0 ? rAll / apSd : null;
    $('#anaTiles').replaceChildren(tile('Footprint', lenNum(2 * rAll, 3), lenUnit() + ' across, all fields'), tile('Aperture used', fill === null ? '—' : num(100 * fill, 1) + ' %', apSd > 0 ? 'of the ' + lenFmt(2 * apSd, 2) + ' diameter' : 'no semi-diameter set'),
      tile('Edge field', num(100 * thr[thr.length - 1], 1) + ' %', 'of the pupil gets through'), tile('Vignetting', num(100 * (1 - rel[rel.length - 1]), 1) + ' %', 'at the edge, relative to the axis'));
    const pf = (p) => fieldLabel(p.f);
    $('#anaTable').replaceChildren(stTable(['Field', 'Through', 'Hits here', 'Centre x, y (' + lenUnit() + ')', 'Half-width x, y', 'Largest radius', '% of semi-diameter'],
      per.map((p, i) => [pf(p), num(100 * thr[i], 1) + ' %', String(p.n), p.n ? lenNum(p.cx, 3) + ', ' + lenNum(p.cy, 3) : '—', p.n ? lenNum(p.hx, 3) + ', ' + lenNum(p.hy, 3) : '—', p.n ? lenNum(p.rmax, 3) : '—', p.n && apSd > 0 ? num(100 * p.rmax / apSd, 1) + ' %' : '—'])),
      h('p', { class: 'hint', style: 'margin-top:6px' }, 'Through = rays of a ' + F.n + ' × ' + F.n + ' grid over the entrance pupil that reach the image, per field and over all wavelengths. A lens surface filled past about 90 % of its semi-diameter leaves little room for the mount; one far below it is bigger than it needs to be. The aperture stop is full by definition.' + (D.truncated ? ' The row limit was reached: use fewer rays.' : '')));
    $('#anaLegend').replaceChildren(...fieldsN.map((f) => h('span', null, h('i', { style: 'border-color:' + fcol(f) }), fieldLabel(f))));
  }

  function buildAna() {
    const two = (a, b) => h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;flex:1;min-height:0' },
      h('div', { class: 'chartbox' }, h('canvas', { id: a })), h('div', { class: 'chartbox' }, h('canvas', { id: b })));
    return h('section', { class: 'tab split', id: 'tab-ana' },
      h('div', { class: 'col' }, h('div', { class: 'panel', style: 'flex:1' },
        h('h2', null, 'Analysis', h('span', { class: 'status', id: 'anaStatus' }), h('span', { class: 'wlchips', id: 'anaLegend' })),
        h('div', { class: 'body', style: 'display:flex;flex-direction:column;gap:8px' }, h('div', { id: 'anaView' }), two('anaC1', 'anaC2'),
          h('div', { id: 'anaSvg', style: 'display:none;flex:1;min-height:0;overflow:auto;background:#fff;border-radius:8px' })))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'anaTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Settings'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'anaForm' }), h('p', { class: 'hint', id: 'anaHint', style: 'margin-top:8px' }))),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Values'), h('div', { class: 'body', id: 'anaTable' }))));
  }
  function gbBeamWire() {
    const g = ana.gb, w = g.w > 0 ? g.w : Math.max((state.beam || 2) / 2, 1e-3), wy = g.wy > 0 ? g.wy : w;
    return { waist: wy !== w ? [w, wy] : w, waist_z: Number.isFinite(g.wz) ? g.wz : g.sz, start_z: g.sz, m2: g.m2 >= 1 ? g.m2 : 1 };
  }
  function anaReq() {
    const v = ana.view;
    if (v === 'draw') {
      const c = ana.cad;
      return cadReq('drawing', { element: c.el, tolerances: { thickness_mm: c.tct, diameter_mm: c.tdia, radius_frac: c.trad / 100, centring_arcmin: c.cen, form_power: c.pow, form_irregularity: c.irr, stress_nm_per_cm: c.stress, imperfections: c.imp } });
    }
    if (v === 'pop') {
      const pp = ana.pp, g = ana.gb, bw = gbBeamWire(), beam = { kind: pp.kind, start_z: g.sz };
      if (pp.kind === 'gaussian') { beam.waist = bw.waist; beam.waist_z = bw.waist_z; }
      else if (pp.kind === 'tophat') beam.radius = pp.radius > 0 ? pp.radius : state.beam || 5;
      else beam.mfd_um = g.mfd > 0 ? g.mfd : 10;
      if (pp.width > 0) beam.width = pp.width;
      const r = { cmd: 'pop', prescription: prescription(), wl: state.wl / 1000, beam, n: pp.n, out_n: 128 };
      if (pp.fib) r.fiber = { mfd_um: g.mfd > 0 ? g.mfd : 10, offset: [(g.ox || 0) / 1000, (g.oy || 0) / 1000] };
      return r;
    }
    if (v === 'eyebox') {
      const e = ana.eb, r = traceReq('eyebox', { n: e.rays });
      Object.assign(r, { eye: { pupil_mm: e.pupil, accommodation_d: e.acc, relief_mm: e.relief }, nx: e.n, ny: e.n, half: [e.hx, e.hy] });
      return r;
    }
    if (v === 'stock') {
      const els = lensElements(), c = ana.sk;
      if (!els.length) throw new Error('The design has no refracting lens element (glass between two surfaces, followed by an air space before the image).');
      const e = els[Math.min(c.el, els.length - 1)], r = traceReq('stock_match', {});
      Object.assign(r, { first: e[0], last: e[1], tolerance: c.tol, max_candidates: c.maxc, max_iter: c.iters, max_diameter_ratio: c.dmax, efl_tolerance: c.etol });
      return r;
    }
    if (v === 'stop') {
      const c = ana.st, r = traceReq('stop_analysis', {}), last = state.rows.length - 1;
      const z = String(c.z || '').split(/[\s,;]+/).filter(Boolean).map(Number).filter(Number.isFinite).map((x) => x / 1000);
      const m = { row: Math.min(Math.max(c.row, 0), last) };
      if (z.some((x) => x !== 0)) { m.zernike = z; if (c.norm > 0) m.norm_radius = c.norm; }
      if (c.dx || c.dy) m.decenter = [c.dx / 1000, c.dy / 1000];
      if (c.tx || c.ty) m.tilt = [c.tx / 3600, c.ty / 3600, 0];
      if (c.dz && m.row > 0) m.dz = c.dz / 1000;
      const cs = { name: 'Load case', rows: [m] };
      if (Number.isFinite(c.temp)) cs.temperature_c = c.temp;
      r.pupil_n = 21; r.cases = [cs];
      return r;
    }
    if (v === 'sensor') {
      const c = ana.sn, r = traceReq('image_sim', {});
      r.field_index = ana.field; r.n = 97; r.m = 256; r.crop = 127;
      r.scene = { pattern: c.scene };
      if (c.period > 0) r.scene.period_um = c.period;
      return r;
    }
    if (v === 'pcoh') {
      const c = ana.pc, r = traceReq('partial_coherence', {});
      r.field_index = ana.field; r.n = c.n;
      r.object = { kind: c.obj };
      if (c.period > 0) r.object.period_um = c.period;
      if (c.obj === 'bars') { r.object.duty = c.duty; r.object.background = c.bg; }
      if (c.obj === 'sine') r.object.depth = c.depth;
      r.illumination = c.il === 'annular' ? { kind: 'annular', sigma_in: c.sin, sigma_out: c.sout, source_n: c.ns } : c.il === 'dipole' ? { kind: 'dipole', sigma_c: c.sc, radius: c.rad, source_n: c.ns } : { kind: 'disk', sigma: c.sigma, source_n: c.ns };
      r.sweep = { steps: 40 };
      return r;
    }
    if (v === 'pulse') {
      const pu = ana.pu, r = traceReq('pulse', {});
      r.field_index = ana.field; r.n = pu.n; r.pulse = { fwhm_fs: pu.fwhm, gdd_fs2: pu.gdd, shape: pu.shape, polarization: pu.pol };
      return r;
    }
    if (v === 'gauss' || v === 'fiber') {
      const g = ana.gb, r = { cmd: 'gaussian_beam', prescription: prescription(), wl: state.wl / 1000, beam: gbBeamWire(), steps: 40 };
      if (v === 'gauss') r.after = g.after > 0 ? g.after : ana.gbAuto;
      return r;
    }
    if (v === 'fan' || v === 'opd') { const r = traceReq('fans', {}); r.n = ana.nfan; return r; }
    if (v === 'field') return traceReq('field_curves', {});
    if (v === 'seidel') return traceReq('seidel', {});
    const r = traceReq('mtf', {}); r.field_index = ana.field; r.n = ana.n; r.m = Math.max(ana.m, 2 * ana.n <= 64 ? 64 : 2 * ana.n <= 128 ? 128 : 256);
    if (v === 'tf') r.through_focus = { range_mm: ana.tfRange, steps: 21, nu: ana.nu > 0 ? ana.nu : undefined };
    return r;
  }
  // lens elements: runs of glass rows ending on the surface back into the ambient, not the image row
  function lensElements() {
    const rows = state.rows, amb = state.ambient || 'Air', out = [];
    let i = 0;
    while (i < rows.length - 1) {
      if (!rows[i].mirror && rows[i].material !== amb && !rows[i].cry) {
        let j = i;
        while (j < rows.length - 1 && rows[j].material !== amb && !rows[j].mirror) j++;
        if (j < rows.length - 1 && !rows[j].mirror) { out.push([i, j]); i = j + 1; continue; }
      }
      i++;
    }
    return out;
  }
  function useStock(k) {
    const d = ana.data; if (!d || !d.results || !d.results[k]) return;
    const res = d.results[k], els = lensElements(), e = els[Math.min(ana.sk.el, els.length - 1)]; if (!e) return;
    snapshot('Before stock lens ' + res.name, true);
    const [first, last] = e, pr = res.prescription.rows, nl = pr.length - state.rows.length + (last - first + 1);
    const keyOf = (w) => { const js = JSON.stringify(w); for (const k2 in state.materials) if (JSON.stringify(state.materials[k2]) === js) return k2; const nm = (w.Catalog && w.Catalog.name) || 'Stock glass'; state.materials[nm] = w; return nm; };
    const old = state.rows.slice(first, last + 1), stopIn = old.some((r) => r.stop), amb = state.ambient || 'Air';
    const nr = [];
    for (let q = 0; q < nl; q++) {
      const p = pr[first + q], tpl = q === 0 ? old[0] : q === nl - 1 ? old[old.length - 1] : old[Math.min(q, old.length - 2)];
      nr.push(Object.assign(clone(ROW_DEFAULTS), { name: res.name + (q === 0 ? ' front' : q === nl - 1 ? ' back' : ' cemented'), radius: p.radius, thickness: p.thickness, material: q === nl - 1 ? amb : keyOf(p.material), sd: p.semi_diameter, coating: tpl.coating, flip: tpl.flip, stop: q === 0 && stopIn }));
    }
    if (first > 0) state.rows[first - 1].thickness = pr[first - 1].thickness;
    state.rows.splice(first, last - first + 1, ...nr);
    changed(true); setDirty(true); histRecord(true);
    toast(res.name + ' (' + res.orientation + ') is now rows ' + (first + 1) + '–' + (first + nl) + '; RMS spot ' + num(res.rms_spot_um, 4) + ' µm');
    computeAna(true);
  }
  function computeAna(force) {
    if (ana.view === 'foot') { footCompute(force); return; }
    if (ana.field >= fieldList().length) ana.field = 0;
    let req; try { req = anaReq(); } catch (e) { ana.err = e.message; ana.data = null; drawAna(); return; }
    const key = ana.view + JSON.stringify(req) + (ana.view === 'sensor' ? JSON.stringify(ana.sn) : '');
    if (!force && key === ana.key && ana.data) { drawAna(); return; }
    ana.key = key; ana.data = null; ana.err = null; $('#anaStatus').textContent = 'computing…'; drawAna();
    const t0 = performance.now(), my = key;
    if (ana.view === 'sensor') {
      runAsync(req).then((im) => {
        if (ana.key !== my) return;
        if (im.error) { ana.err = im.error; ana.data = null; drawAna(); return; }
        const c = ana.sn, sen = { pixel_um: c.pixel, fill_factor: c.ff, qe: c.qe, full_well_e: c.fw, read_noise_e: c.rn, dark_e_per_s: c.dark, exposure_s: c.exp / 1000, bits: c.bits, noise: c.noise, seed: c.seed };
        if (c.pol) sen.polarizer = { extinction_ratio: c.er };
        const sr = { cmd: 'sensor', input: { nx: im.size, ny: im.size, dx_um: im.dx_um, dy_um: im.dy_um, image: im.image, stokes: im.stokes, irradiance_w_m2: c.irr, wl: req.wl }, sensor: sen };
        return runAsync(sr).then((r) => {
          if (ana.key !== my) return;
          if (r.error) { ana.err = r.error; ana.data = null; } else ana.data = { im, sen: r };
          $('#anaStatus').textContent = ana.err ? '' : 'in ' + (performance.now() - t0).toFixed(0) + ' ms';
          drawAna();
        });
      });
      return;
    }
    if (ana.view === 'fiber') {
      runAsync(req).then((gbr) => {
        if (ana.key !== my) return;
        if (gbr.error) { ana.err = gbr.error; ana.data = null; drawAna(); return; }
        const g = ana.gb, im = gbr.image, wd = (im.waist_distance[0] + im.waist_distance[1]) / 2, zr = Math.max((im.rayleigh[0] + im.rayleigh[1]) / 2, 1e-6);
        const dz = Number.isFinite(g.dz) ? g.dz : wd, pw = polWire() || { jones: [[1, 0], [0, 0]] };
        const fr = { cmd: 'fiber_coupling', prescription: req.prescription, wl: req.wl, beam: req.beam, polarization: pw, n: g.n,
          fiber: { mfd_um: g.mfd > 0 ? g.mfd : 10, kind: g.fkind, slow_axis_deg: g.slow || 0, offset: [(g.ox || 0) / 1000, (g.oy || 0) / 1000], defocus: dz, tilt_deg: [0, g.tilt || 0] },
          defocus_scan: { from: -2.5 * zr, to: 2.5 * zr, steps: 50 } };
        return runAsync(fr).then((r) => {
          if (ana.key !== my) return;
          if (r.error) { ana.err = r.error; ana.data = null; } else { ana.data = { gb: gbr, fc: r, dz, auto: !Number.isFinite(g.dz), pol: !!polWire() }; }
          $('#anaStatus').textContent = ana.err ? '' : 'in ' + (performance.now() - t0).toFixed(0) + ' ms';
          drawAna();
        });
      });
      return;
    }
    runAsync(req).then((r) => {
      if (ana.key !== my) return;
      if (ana.view === 'gauss' && !r.error && !(ana.gb.after > 0)) {
        const wd = Math.max(r.image.waist_distance[0], r.image.waist_distance[1]), want = wd > 0 ? +(1.6 * wd).toPrecision(3) : 0;
        if (want !== ana.gbAuto) { ana.gbAuto = want; computeAna(false); return; }
      }
      if (r.error) { ana.err = r.error; ana.data = null; } else { ana.data = r; }
      $('#anaStatus').textContent = ana.err ? '' : 'in ' + (performance.now() - t0).toFixed(0) + ' ms';
      drawAna();
    });
  }
  function anaChart(id, spec) { const cv = $('#' + id); if (cv) lineChart(cv, spec); }
  function clearChart(id, msg) { const cv = $('#' + id); if (!cv) return; const { g } = fitCanvas(cv); g.fillStyle = css('--mute'); g.font = '13px ' + css('--body'); g.fillText(msg || '', 12, 24); }
  function seidelBars(id, d) {
    const cv = $('#' + id); if (!cv) return;
    const { g, w, h: hh } = fitCanvas(cv), keys = ['S1', 'S2', 'S3', 'S4', 'S5', 'CL', 'CT'], cols = ['--accent', '--pick', '--third', '--w4', '--w5', '--w6', '--mute'];
    const rows = d.surfaces.concat([Object.assign({ name: 'Total', row: -1 }, d.total)]), mx = Math.max(1e-300, ...rows.flatMap((r) => keys.map((k) => Math.abs(r[k]))));
    const ml = 40, mb = 40, mt = 24, gw = (w - ml - 10) / rows.length, bw = Math.max(2, Math.min(10, (gw - 8) / keys.length)), y0 = mt + (hh - mt - mb) / 2, sc_ = (hh - mt - mb) / 2 / mx;
    g.strokeStyle = css('--line'); g.beginPath(); g.moveTo(ml, y0); g.lineTo(w - 10, y0); g.stroke();
    rows.forEach((r, i) => {
      const x0 = ml + i * gw + 4;
      keys.forEach((k, j) => { const v = r[k], y = y0 - v * sc_; g.fillStyle = css(cols[j]); g.fillRect(x0 + j * bw, Math.min(y, y0), bw - 1, Math.max(1, Math.abs(y - y0))); });
      g.fillStyle = css('--ink2'); g.font = '11px ' + css('--body'); g.textAlign = 'center'; g.fillText(r.row < 0 ? 'Σ' : String(r.row + 1), x0 + keys.length * bw / 2, hh - mb + 16);
    });
    g.textAlign = 'left'; g.font = '11px ' + css('--body');
    keys.forEach((k, j) => { g.fillStyle = css(cols[j]); g.fillRect(ml + j * 56, 4, 10, 10); g.fillStyle = css('--ink2'); g.fillText(k.replace('S1', 'S_I').replace('S2', 'S_II').replace('S3', 'S_III').replace('S4', 'S_IV').replace('S5', 'S_V').replace('CL', 'C_I').replace('CT', 'C_II'), ml + j * 56 + 13, 13); });
    g.fillStyle = css('--mute'); g.textAlign = 'center'; g.fillText('surface (bars scaled to the largest, ' + num(mx, 3) + ' mm)', (ml + w) / 2, hh - 8); g.textAlign = 'left';
  }
  function drawAna() {
    if (active !== 'ana') return;
    if (ana.view === 'foot') { footDraw(); return; }
    const v = ana.view, d = ana.data;
    { const c2 = $('#anaC2'); if (c2) c2.parentElement.style.display = v === 'seidel' || v === 'tf' || v === 'ee' || v === 'gauss' || v === 'fiber' || v === 'draw' || v === 'pop' || v === 'stock' ? 'none' : ''; }
    { const c1 = $('#anaC1'), sv = $('#anaSvg'); if (c1) c1.parentElement.parentElement.style.display = v === 'draw' ? 'none' : 'grid'; if (sv) sv.style.display = v === 'draw' ? 'block' : 'none'; }
    $('#anaView').replaceChildren(select('', v, ANA_VIEWS, (x) => { ana.view = x; computeAna(false); }, 'ana-view'));
    $('#anaHint').textContent = ANA_HINT[v];
    const fl = fieldList(), fieldSel = fl.length > 1 && (v === 'fan' || v === 'opd' || v === 'mtf' || v === 'tf' || v === 'ee' || v === 'pulse' || v === 'pcoh' || v === 'sensor') ? select('Field', String(ana.field), fl.map((f, i) => [String(i), fieldLabel(i)]), (x) => { ana.field = +x; if (v === 'fan' || v === 'opd') drawAna(); else computeAna(false); }, 'ana-field') : null;
    const recalc = h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: () => computeAna(true) }, 'Compute'));
    const form = [fieldSel];
    if (v === 'fan' || v === 'opd') form.push(select('Rays per fan', String(ana.nfan), [['11', '11'], ['21', '21'], ['41', '41'], ['81', '81']], (x) => { ana.nfan = +x; computeAna(false); }, 'ana-nfan'));
    if (v === 'mtf' || v === 'tf' || v === 'ee') form.push(select('Pupil samples', String(ana.n), [['17', '17 × 17'], ['33', '33 × 33'], ['49', '49 × 49'], ['65', '65 × 65']], (x) => { ana.n = +x; computeAna(false); }, 'ana-n'));
    if (v === 'gauss' || v === 'fiber') {
      const g = ana.gb, up = (k, pos) => (x) => { g[k] = x === null || x === '' || !Number.isFinite(+x) ? null : pos && !(+x > 0) ? null : +x; computeAna(false); };
      form.push(field('Waist radius w₀ (mm, blank = half the beam radius)', g.w, up('w', true), { id: 'gb-w', placeholder: num(Math.max((state.beam || 2) / 2, 1e-3), 3) }),
        field('Waist in y, if elliptical (mm)', g.wy, up('wy', true), { id: 'gb-wy', placeholder: 'same' }),
        field('Waist position z (mm, global; blank = start plane)', g.wz, up('wz'), { id: 'gb-wz', placeholder: 'start plane' }),
        field('Start plane z (mm, before the first surface)', g.sz, (x) => { if (Number.isFinite(x)) g.sz = x; computeAna(false); }, { id: 'gb-sz' }),
        field('M²', g.m2, (x) => { g.m2 = x >= 1 ? x : 1; computeAna(false); }, { id: 'gb-m2' }));
      if (v === 'gauss') form.push(field('Show beyond the image (mm, blank = past the waist)', g.after, up('after', true), { id: 'gb-after', placeholder: 'auto' }));
      else form.push(select('Fibre', g.fkind, [['sm', 'Single-mode'], ['pm', 'Polarization-maintaining']], (x) => { g.fkind = x; computeAna(false); }, 'fc-kind'),
        field('Mode-field diameter (µm)', g.mfd, (x) => { if (x > 0) g.mfd = x; computeAna(false); }, { id: 'fc-mfd' }),
        g.fkind === 'pm' ? field('Slow axis from x (deg)', g.slow, (x) => { g.slow = x || 0; computeAna(false); }, { id: 'fc-slow' }) : null,
        field('Fibre offset x (µm)', g.ox, (x) => { g.ox = x || 0; computeAna(false); }, { id: 'fc-ox' }), field('Fibre offset y (µm)', g.oy, (x) => { g.oy = x || 0; computeAna(false); }, { id: 'fc-oy' }),
        field('Fibre defocus from the image surface (mm, blank = at the waist)', g.dz, up('dz'), { id: 'fc-dz', placeholder: 'waist' }),
        field('Fibre tilt about x (deg)', g.tilt, (x) => { g.tilt = x || 0; computeAna(false); }, { id: 'fc-tilt' }),
        select('Beam samples', String(g.n), [['32', '32 × 32'], ['64', '64 × 64'], ['96', '96 × 96'], ['128', '128 × 128']], (x) => { g.n = +x; computeAna(false); }, 'fc-n'));
    }
    if (v === 'stock') {
      const c = ana.sk, els = lensElements(), set = (k, lo, hi) => (x) => { if (Number.isFinite(x)) c[k] = Math.min(Math.max(x, lo), hi); computeAna(false); };
      if (els.length) form.push(select('Element', String(Math.min(c.el, els.length - 1)), els.map((e, i) => [String(i), 'Rows ' + (e[0] + 1) + '–' + (e[1] + 1) + ' ' + (state.rows[e[0]].name || '')]), (x) => { c.el = +x; computeAna(false); }, 'sk-el'));
      form.push(field('Focal-length tolerance (fraction)', c.tol, set('tol', 0.01, 2), { id: 'sk-tol' }),
        field('Largest diameter / element diameter', c.dmax, set('dmax', 1, 10), { id: 'sk-dmax' }),
        field('System EFL tolerance (fraction)', c.etol, set('etol', 0, 1), { id: 'sk-etol' }),
        select('Candidates tried', String(c.maxc), [['3', '3'], ['5', '5'], ['10', '10'], ['20', '20']], (x) => { c.maxc = +x; computeAna(false); }, 'sk-maxc'),
        select('Optimiser iterations', String(c.iters), [['5', '5'], ['10', '10'], ['20', '20']], (x) => { c.iters = +x; computeAna(false); }, 'sk-it'));
    }
    if (v === 'stop') {
      const c = ana.st, last = state.rows.length - 1, rowsSel = state.rows.map((r, i) => [String(i), (i + 1) + ' ' + (r.name || 'Surface ' + (i + 1))]).slice(0, last);
      const set = (k) => (x) => { c[k] = Number.isFinite(x) ? x : 0; computeAna(false); };
      form.push(select('Surface', String(Math.min(c.row, Math.max(last - 1, 0))), rowsSel, (x) => { c.row = +x; c.fit = null; computeAna(false); }, 'st-row'),
        field('Deformation: Fringe Zernike Z1, Z2, … (µm)', c.z, (x) => { c.z = x === null ? '' : String(x); computeAna(false); }, { text: true, id: 'st-z', placeholder: 'e.g. 0, 0, 0, 0.05, 0.02' }),
        field('Normalisation radius (mm, blank = semi-diameter)', c.norm, (x) => { c.norm = x > 0 ? x : null; computeAna(false); }, { id: 'st-norm', placeholder: 'semi-diameter' }),
        select('FEA node units', c.units, [['mm', 'x, y, dz in mm'], ['um', 'x, y in mm, dz in µm']], (x) => { c.units = x; }, 'st-units'),
        h('label', { class: 'f' }, c.fit ? 'Fit: ' + c.fit.nodes + ' nodes, residual ' + num(1e6 * c.fit.residual_rms, 3) + ' nm rms' : 'FEA nodes', h('button', { class: 'btn sm', type: 'button', id: 'st-load', onclick: () => readBinaryFile('.csv,.txt,.dat', (buf, name) => {
          const rows0 = decodeText(buf).split(/\r?\n/).map((l) => l.trim().split(/[\s,;]+/).map(Number)).filter((a) => a.length >= 3 && a.slice(0, 3).every(Number.isFinite));
          const k = c.units === 'um' ? 1e-3 : 1, nodes = rows0.map((a) => [a[0], a[1], a[2] * k]);
          const r0 = call({ cmd: 'fit_deformation', nodes, norm_radius: c.norm > 0 ? c.norm : undefined, terms: 37 });
          if (r0.error) { toast(name + ': ' + r0.error); return; }
          c.fit = r0; c.norm = r0.norm_radius; c.z = r0.zernike.map((x) => +(x * 1000).toPrecision(6)).join(', ');
          toast('Fitted ' + r0.nodes + ' nodes: ' + num(1e6 * r0.surface_rms, 4) + ' nm rms surface after piston and tilt'); computeAna(false);
        }) }, 'Load FEA nodes (x y dz)…')),
        field('Decentre x (µm)', c.dx, set('dx'), { id: 'st-dx' }), field('Decentre y (µm)', c.dy, set('dy'), { id: 'st-dy' }), field('Axial shift (µm, not the first surface)', c.dz, set('dz'), { id: 'st-dz' }),
        field('Tilt about x (arcsec)', c.tx, set('tx'), { id: 'st-tx' }), field('Tilt about y (arcsec)', c.ty, set('ty'), { id: 'st-ty' }),
        field('Soak temperature (°C, blank = nominal)', c.temp, (x) => { c.temp = Number.isFinite(x) ? x : null; computeAna(false); }, { id: 'st-temp', placeholder: 'nominal' }),
        h('label', { class: 'f' }, 'Keep it', h('button', { class: 'btn sm', type: 'button', id: 'st-apply', onclick: () => {
          const z = String(c.z || '').split(/[\s,;]+/).filter(Boolean).map(Number).filter(Number.isFinite).map((x) => x / 1000);
          const rr = state.rows[c.row]; if (!rr) return;
          rr.deform = z.some((x) => x !== 0) ? Object.assign({ zernike: z }, c.norm > 0 ? { norm_radius: c.norm } : {}) : null;
          save(); setDirty(true); histRecord(true); toast(rr.deform ? 'The deformation is now part of row ' + (c.row + 1) : 'Deformation removed from row ' + (c.row + 1)); computeAna(true);
        } }, 'Apply to the design')));
    }
    if (v === 'sensor') {
      const c = ana.sn, set = (k, lo, hi) => (x) => { if (Number.isFinite(x)) c[k] = Math.min(Math.max(x, lo), hi); computeAna(false); };
      form.push(select('Scene', c.scene, [['star', 'Siemens star'], ['bars', 'Bars'], ['checker', 'Checkerboard'], ['edge', 'Edge'], ['point', 'Point (the PSF)']], (x) => { c.scene = x; computeAna(false); }, 'sn-scene'),
        c.scene === 'bars' || c.scene === 'checker' ? field('Period (µm, blank = auto)', c.period, (x) => { c.period = x > 0 ? x : null; computeAna(false); }, { id: 'sn-per', placeholder: 'auto' }) : null,
        field('Irradiance for scene value 1 (W/m²)', c.irr, set('irr', 0, 1e9), { id: 'sn-irr' }), field('Exposure (ms)', c.exp, set('exp', 1e-6, 1e6), { id: 'sn-exp' }),
        field('Pixel pitch (µm)', c.pixel, set('pixel', 0.2, 100), { id: 'sn-pix' }), field('Fill factor', c.ff, set('ff', 0.01, 1), { id: 'sn-ff' }),
        field('Quantum efficiency', c.qe, set('qe', 0, 1), { id: 'sn-qe' }), field('Full well (e⁻)', c.fw, set('fw', 1, 1e9), { id: 'sn-fw' }),
        field('Read noise (e⁻ rms)', c.rn, set('rn', 0, 1e4), { id: 'sn-rn' }), field('Dark current (e⁻/s)', c.dark, set('dark', 0, 1e9), { id: 'sn-dark' }),
        select('Bit depth', String(c.bits), [['8', '8'], ['10', '10'], ['12', '12'], ['14', '14'], ['16', '16'], ['0', 'none (analogue)']], (x) => { c.bits = +x; computeAna(false); }, 'sn-bits'),
        select('Noise', c.noise ? 'on' : 'off', [['on', 'Shot + read noise'], ['off', 'Expected values']], (x) => { c.noise = x === 'on'; computeAna(false); }, 'sn-noise'),
        select('Polarization camera', c.pol ? 'on' : 'off', [['off', 'Off'], ['on', 'On (0/45/90/135° micro-polarizers)']], (x) => { c.pol = x === 'on'; computeAna(false); }, 'sn-pol'),
        c.pol ? field('Micro-polarizer extinction ratio', c.er, set('er', 1.01, 1e9), { id: 'sn-er' }) : null,
        field('Noise seed', c.seed, (x) => { c.seed = Math.max(0, Math.round(x || 0)); computeAna(false); }, { id: 'sn-seed' }));
    }
    if (v === 'pcoh') {
      const c = ana.pc, set = (k, lo, hi) => (x) => { if (Number.isFinite(x)) c[k] = Math.min(Math.max(x, lo), hi); computeAna(false); };
      form.push(select('Object', c.obj, [['bars', 'Bars (binary amplitude grating)'], ['sine', 'Sine amplitude grating'], ['edge', 'Edge']], (x) => { c.obj = x; computeAna(false); }, 'pc-obj'),
        field('Period in the image (µm, blank = auto)', c.period, (x) => { c.period = x > 0 ? x : null; computeAna(false); }, { id: 'pc-per', placeholder: 'auto' }),
        c.obj === 'bars' ? field('Duty cycle (bar width / period)', c.duty, set('duty', 0.01, 0.99), { id: 'pc-duty' }) : null,
        c.obj === 'bars' ? field('Background amplitude between bars', c.bg, set('bg', -1, 1), { id: 'pc-bg' }) : null,
        c.obj === 'sine' ? field('Modulation depth ε', c.depth, set('depth', 0, 1), { id: 'pc-depth' }) : null,
        select('Illumination', c.il, [['disk', 'Disk (σ)'], ['annular', 'Annular'], ['dipole', 'Dipole (along x)']], (x) => { c.il = x; computeAna(false); }, 'pc-il'),
        c.il === 'disk' ? field('σ (0 = coherent, 1 = fills the pupil)', c.sigma, set('sigma', 0, 2), { id: 'pc-sigma' }) : null,
        c.il === 'annular' ? field('σ inner', c.sin, set('sin', 0, 2), { id: 'pc-sin' }) : null, c.il === 'annular' ? field('σ outer', c.sout, set('sout', 0, 2), { id: 'pc-sout' }) : null,
        c.il === 'dipole' ? field('Pole centre σ_c', c.sc, set('sc', 0, 2), { id: 'pc-sc' }) : null, c.il === 'dipole' ? field('Pole radius', c.rad, set('rad', 0.01, 1), { id: 'pc-rad' }) : null,
        select('Source samples across', String(c.ns), [['11', '11'], ['21', '21'], ['41', '41'], ['81', '81 (slow)']], (x) => { c.ns = +x; computeAna(false); }, 'pc-ns'),
        select('Pupil samples', String(c.n), [['17', '17 × 17'], ['33', '33 × 33'], ['49', '49 × 49']], (x) => { c.n = +x; computeAna(false); }, 'pc-n'));
    }
    if (v === 'pulse') {
      const pu = ana.pu, set = (k, lo, hi) => (x) => { if (Number.isFinite(x)) pu[k] = Math.min(Math.max(x, lo), hi); computeAna(false); };
      form.push(field('Input pulse FWHM (fs)', pu.fwhm, set('fwhm', 1, 1e6), { id: 'pu-fwhm' }), field('Input chirp, GDD (fs², negative = pre-compensation)', pu.gdd, set('gdd', -1e8, 1e8), { id: 'pu-gdd' }),
        select('Pulse shape', pu.shape, [['gaussian', 'Gaussian'], ['sech2', 'sech²']], (x) => { pu.shape = x; computeAna(false); }, 'pu-shape'),
        select('Input polarization', pu.pol, [['x', 'x'], ['y', 'y']], (x) => { pu.pol = x; computeAna(false); }, 'pu-pol'),
        select('Pupil samples', String(pu.n), [['9', '9 × 9'], ['15', '15 × 15'], ['21', '21 × 21'], ['31', '31 × 31 (slow)']], (x) => { pu.n = +x; computeAna(false); }, 'pu-n'),
        h('label', { class: 'f' }, 'Compensate', h('button', { class: 'btn sm', type: 'button', id: 'pu-comp', onclick: () => { if (ana.data && Number.isFinite(ana.data.gdd_fs2)) { pu.gdd = -Math.round(ana.data.gdd_fs2); computeAna(false); } } }, 'Pre-chirp by −GDD')));
    }
    if (v === 'eyebox') {
      const e = ana.eb, set = (k, lo, hi) => (x) => { if (Number.isFinite(x)) e[k] = Math.min(Math.max(x, lo), hi); computeAna(false); };
      form.push(fl.length > 1 ? select('Field', String(e.field), fl.map((f, i) => [String(i), fieldLabel(i)]), (x) => { e.field = +x; drawAna(); }, 'eb-field') : null,
        select('Map', e.show, [['bright', 'Brightness'], ['blur', 'Blur (RMS, arcmin)']], (x) => { e.show = x; drawAna(); }, 'eb-show'),
        field('Eye pupil diameter (mm)', e.pupil, set('pupil', 1, 8), { id: 'eb-pupil' }), field('Accommodation (D)', e.acc, set('acc', 0, 10), { id: 'eb-acc' }),
        field('Eye relief: cornea beyond the last row (mm)', e.relief, set('relief', -1000, 1000), { id: 'eb-relief' }),
        field('Eye box half-width x (mm)', e.hx, set('hx', 0, 50), { id: 'eb-hx' }), field('Eye box half-height y (mm)', e.hy, set('hy', 0, 50), { id: 'eb-hy' }),
        select('Positions', String(e.n), [['3', '3 × 3'], ['5', '5 × 5'], ['7', '7 × 7'], ['9', '9 × 9'], ['13', '13 × 13 (slow)']], (x) => { e.n = +x; computeAna(false); }, 'eb-n'),
        select('Rays across the beam', String(e.rays), [['11', '11'], ['15', '15'], ['21', '21'], ['31', '31 (slow)']], (x) => { e.rays = +x; computeAna(false); }, 'eb-rays'));
    }
    if (v === 'pop') {
      const pp = ana.pp, g = ana.gb;
      form.push(select('Beam', pp.kind, [['gaussian', 'Gaussian (waist below)'], ['tophat', 'Uniform (top hat)'], ['fiber', 'Fibre mode (MFD below)']], (x) => { pp.kind = x; computeAna(false); }, 'pop-kind'),
        pp.kind === 'gaussian' ? field('Waist radius w₀ (mm, blank = half the beam radius)', g.w, (x) => { g.w = x > 0 ? x : null; computeAna(false); }, { id: 'pop-w', placeholder: 'auto' }) : null,
        pp.kind === 'gaussian' ? field('Waist position z (mm, blank = start plane)', g.wz, (x) => { g.wz = Number.isFinite(x) ? x : null; computeAna(false); }, { id: 'pop-wz', placeholder: 'start plane' }) : null,
        pp.kind === 'tophat' ? field('Radius (mm, blank = beam radius)', pp.radius, (x) => { pp.radius = x > 0 ? x : null; computeAna(false); }, { id: 'pop-r', placeholder: 'beam radius' }) : null,
        pp.kind === 'fiber' || pp.fib ? field('Mode-field diameter (µm)', g.mfd, (x) => { if (x > 0) g.mfd = x; computeAna(false); }, { id: 'pop-mfd' }) : null,
        field('Start plane z (mm)', g.sz, (x) => { if (Number.isFinite(x)) g.sz = x; computeAna(false); }, { id: 'pop-sz' }),
        select('Grid', String(pp.n), [['128', '128 × 128'], ['256', '256 × 256'], ['512', '512 × 512'], ['1024', '1024 × 1024 (slow)']], (x) => { pp.n = +x; computeAna(false); }, 'pop-n'),
        field('Grid width at the start (mm, blank = auto)', pp.width, (x) => { pp.width = x > 0 ? x : null; computeAna(false); }, { id: 'pop-width', placeholder: 'auto' }),
        select('Map scale', pp.log ? 'log' : 'lin', [['lin', 'Linear'], ['log', 'Logarithmic (5 decades)']], (x) => { pp.log = x === 'log'; drawAna(); }, 'pop-log'),
        select('Fibre at the image', pp.fib ? 'on' : 'off', [['off', 'No'], ['on', 'Couple into a fibre (exact overlap)']], (x) => { pp.fib = x === 'on'; computeAna(false); }, 'pop-fib'));
    }
    if (v === 'draw') {
      const c = ana.cad, up = (k) => (x) => { c[k] = Number.isFinite(x) ? x : c[k]; computeAna(false); };
      const els = d && d.elements ? d.elements : [];
      form.push(els.length > 1 ? select('Element', String(c.el), els.map((e, i) => [String(i), (e.kind === 'mirror' ? 'Mirror' : 'Lens') + ' ' + (e.front + 1) + ' — ' + e.material]), (x) => { c.el = +x; computeAna(false); }, 'cad-el') : null,
        field('Edge margin beyond the clear apertures (mm)', c.margin, (x) => { c.margin = Math.max(x || 0, 0); computeAna(false); }, { id: 'cad-margin' }),
        field('Mirror substrate thickness (mm, blank = radius/3)', c.mirrorT, (x) => { c.mirrorT = x > 0 ? x : null; computeAna(false); }, { id: 'cad-mt', placeholder: 'radius/3' }),
        field('Centre thickness ± (mm)', c.tct, up('tct'), { id: 'cad-tct' }), field('Diameter −(mm)', c.tdia, up('tdia'), { id: 'cad-tdia' }), field('Radius ± (%)', c.trad, up('trad'), { id: 'cad-trad' }),
        field('3/ power (fringes)', c.pow, up('pow'), { id: 'cad-pow' }), field('3/ irregularity (fringes)', c.irr, up('irr'), { id: 'cad-irr' }), field('4/ centring (arcmin)', c.cen, up('cen'), { id: 'cad-cen' }),
        field('0/ stress birefringence (nm/cm)', c.stress, up('stress'), { id: 'cad-stress' }), field('5/ imperfections', c.imp, (x) => { c.imp = String(x === null ? '' : x); computeAna(false); }, { text: true, id: 'cad-imp' }),
        h('label', { class: 'f' }, 'Download', h('div', { class: 'acts' },
          h('button', { class: 'btn', type: 'button', onclick: () => { if (ana.data && ana.data.svg) download(fileStem() + '-element' + (ana.cad.el + 1) + '.svg', 'image/svg+xml', ana.data.svg); } }, 'SVG'),
          h('button', { class: 'btn', type: 'button', onclick: () => drawingCad('step') }, 'STEP'),
          h('button', { class: 'btn', type: 'button', onclick: () => drawingCad('stl_binary') }, 'STL'),
          h('button', { class: 'btn', type: 'button', onclick: () => drawingCad('3mf') }, '3MF'),
          h('button', { class: 'btn', type: 'button', onclick: cadDialog }, 'More…'))));
    }
    if (v === 'tf') form.push(field('Frequency (cycles/mm, blank = cutoff/4)', ana.nu > 0 ? ana.nu : null, (x) => { ana.nu = x > 0 ? x : 0; computeAna(false); }, { id: 'ana-nu', placeholder: 'cutoff/4' }), field('Focus range ± (mm)', ana.tfRange, (x) => { if (x > 0) ana.tfRange = x; computeAna(false); }, { id: 'ana-tfr' }));
    form.push(recalc);
    $('#anaForm').replaceChildren(...form.filter(Boolean));
    const wls = allWavelengths(), legend = () => $('#anaLegend').replaceChildren(...wls.map((w) => h('span', null, h('i', { style: 'background:' + css(wlToken(w)) }), num(w * 1000, 1) + ' nm')));
    if (!d) { clearChart('anaC1', ana.err || 'Computing…'); clearChart('anaC2', ''); $('#anaTiles').replaceChildren(); $('#anaTable').replaceChildren(h('p', { class: 'hint' }, ana.err || '')); $('#anaLegend').replaceChildren(); return; }
    if (v === 'fan' || v === 'opd') {
      legend();
      const f = d.fields[Math.min(ana.field, d.fields.length - 1)], opd = v === 'opd';
      const ser = (fan, comp) => f.wavelengths.map((wv) => ({ name: num(wv.wl * 1000, 1) + ' nm', color: css(wlToken(wv.wl)), y: fan(wv)[comp].map((x) => (x == null ? NaN : opd ? x : x * 1000)) }));
      const unit = opd ? 'OPD (waves)' : 'ε (µm)';
      anaChart('anaC1', { x: d.p, xlabel: 'Tangential: pupil y · ' + (opd ? 'OPD (waves)' : 'ε_y (µm)'), series: ser((wv) => wv.tangential, opd ? 'opd' : 'ey') });
      anaChart('anaC2', { x: d.p, xlabel: 'Sagittal: pupil x · ' + (opd ? 'OPD (waves)' : 'ε_x (µm)'), series: ser((wv) => wv.sagittal, opd ? 'opd' : 'ex') });
      const all = f.wavelengths.flatMap((wv) => (opd ? wv.tangential.opd.concat(wv.sagittal.opd) : wv.tangential.ey.concat(wv.sagittal.ex)).filter((x) => x != null));
      const mx = Math.max(0, ...all.map(Math.abs)) * (opd ? 1 : 1000);
      $('#anaTiles').replaceChildren(tile(opd ? 'Largest |OPD|' : 'Largest |ε|', num(mx, 3), opd ? 'waves, both fans' : 'µm, both fans'), tile('Field', fieldLabel(Math.min(ana.field, fl.length - 1)), f.wavelengths.length + ' wavelength' + (f.wavelengths.length > 1 ? 's' : '')),
        tile('Lateral colour', f.wavelengths.length > 1 ? num(1000 * Math.max(...f.wavelengths.map((wv) => Math.hypot(wv.chief[0], wv.chief[1]))), 3) : '—', 'µm, chief-ray spread'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, unit + ' at pupil edge'), h('thead', null, h('tr', null, ['λ (nm)', 'T −1', 'T +1', 'S −1', 'S +1'].map((x) => h('th', null, x)))),
        h('tbody', null, f.wavelengths.map((wv) => { const k = opd ? 'opd' : null, g = (fan, i, c) => { const x = fan[c][i]; return x == null ? '—' : num(opd ? x : x * 1000, 4); }; return h('tr', null, h('td', null, num(wv.wl * 1000, 1)), h('td', null, g(wv.tangential, 0, k || 'ey')), h('td', null, g(wv.tangential, d.n - 1, k || 'ey')), h('td', null, g(wv.sagittal, 0, k || 'ex')), h('td', null, g(wv.sagittal, d.n - 1, k || 'ex'))); })))));
      return;
    }
    if (v === 'field') {
      legend();
      const s1 = [], s2 = [];
      d.curves.forEach((c) => { const col = css(wlToken(c.wl)); s1.push({ name: 'T ' + num(c.wl * 1000, 0), color: col, y: c.tangential.map((x) => (x == null ? NaN : x)) }, { name: 'S ' + num(c.wl * 1000, 0), color: col, dash: [6, 4], y: c.sagittal.map((x) => (x == null ? NaN : x)) }); s2.push({ name: num(c.wl * 1000, 0) + ' nm', color: col, y: c.distortion_percent.map((x) => (x == null ? NaN : x)) }); });
      anaChart('anaC1', { x: d.fields, xlabel: 'Field (deg) · focus from image surface (mm), T solid, S dashed', series: s1 });
      anaChart('anaC2', { x: d.fields, xlabel: 'Field (deg) · distortion (%)', series: s2 });
      const c0 = d.curves[0], last = (a) => a[a.length - 1];
      $('#anaTiles').replaceChildren(tile('Distortion', num(last(c0.distortion_percent), 4), '% at ' + num(d.max_field, 2) + '°'), tile('Astigmatism', num(1000 * ((last(c0.tangential) || 0) - (last(c0.sagittal) || 0)), 2), 'µm T − S at the edge'),
        tile('Field curvature', num(1000 * (((last(c0.tangential) || 0) + (last(c0.sagittal) || 0)) / 2 - ((c0.tangential[0] || 0) + (c0.sagittal[0] || 0)) / 2), 2), 'µm mean focus, edge − centre'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Primary wavelength'), h('thead', null, h('tr', null, ['Field (°)', 'T (mm)', 'S (mm)', 'Distortion (%)', 'Chief height (mm)'].map((x) => h('th', null, x)))),
        h('tbody', null, d.fields.map((f, i) => h('tr', null, h('td', null, num(f, 3)), h('td', null, num(c0.tangential[i], 5)), h('td', null, num(c0.sagittal[i], 5)), h('td', null, num(c0.distortion_percent[i], 5)), h('td', null, num(c0.chief_height[i], 5))))))));
      return;
    }
    if (v === 'seidel') {
      $('#anaLegend').replaceChildren();
      seidelBars('anaC1', d); clearChart('anaC2', '');
      const ww = d.wavefront_waves, tm = d.transverse_mm;
      $('#anaTiles').replaceChildren(tile('W040', num(ww.W040, 3), 'waves spherical'), tile('W131', num(ww.W131, 3), 'waves coma'), tile('W222', num(ww.W222, 3), 'waves astigmatism'), tile('Distortion', num(d.distortion_percent, 4), '% (third order)'));
      const keys = ['S1', 'S2', 'S3', 'S4', 'S5', 'CL', 'CT'];
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Seidel sums (mm)'), h('thead', null, h('tr', null, ['Surface'].concat(['S_I', 'S_II', 'S_III', 'S_IV', 'S_V', 'C_I', 'C_II']).map((x) => h('th', null, x)))),
        h('tbody', null, d.surfaces.map((s) => h('tr', null, h('td', null, (s.row + 1) + (s.name ? ' ' + s.name : '')), ...keys.map((k) => h('td', null, num(s[k], 5))))).concat([h('tr', null, h('td', null, h('b', null, 'Total')), ...keys.map((k) => h('td', null, h('b', null, num(d.total[k], 5)))))])))),
        h('div', { class: 'rtable', style: 'margin-top:8px' }, h('table', null, h('caption', null, 'Wavefront coefficients and marginal-ray aberrations'), h('tbody', null,
          [['W040 spherical', num(ww.W040, 4) + ' waves'], ['W131 coma', num(ww.W131, 4) + ' waves'], ['W222 astigmatism', num(ww.W222, 4) + ' waves'], ['W220 field curvature', num(ww.W220, 4) + ' waves'], ['W311 distortion', num(ww.W311, 4) + ' waves'], ['W020 axial colour', num(ww.W020, 4) + ' waves'], ['W111 lateral colour', num(ww.W111, 4) + ' waves'],
            ['Spherical (transverse)', num(1000 * tm.spherical, 4) + ' µm'], ['Coma, tangential', num(1000 * tm.coma_tangential, 4) + ' µm'], ['Astigmatism (transverse)', num(1000 * tm.astigmatism, 4) + ' µm'], ['Axial colour (longitudinal)', num(1000 * d.longitudinal_mm.axial_color, 4) + ' µm'], ['Lateral colour', num(1000 * tm.lateral_color, 4) + ' µm'],
            ['Sagittal / tangential focus', num(1000 * d.longitudinal_mm.sagittal_focus, 4) + ' / ' + num(1000 * d.longitudinal_mm.tangential_focus, 4) + ' µm'], ['Lagrange invariant H', num(d.lagrange, 6) + ' mm']].map(([a, b]) => h('tr', null, h('td', { style: 'text-align:left' }, a), h('td', null, b)))))));
      return;
    }
    $('#anaLegend').replaceChildren();
    if (v === 'mtf') {
      anaChart('anaC1', { x: d.nu, xlabel: 'Spatial frequency (cycles/mm)', ymin: 0, ymax: 1.02, series: [{ name: 'Tangential', color: css('--accent'), y: d.tangential }, { name: 'Sagittal', color: css('--pick'), dash: [6, 4], y: d.sagittal }, { name: 'Diffraction limit T', color: css('--mute'), y: d.reference_tangential }, { name: 'Diffraction limit S', color: css('--mute'), dash: [2, 3], y: d.reference_sagittal }] });
      const half = (arr) => { for (let i = 1; i < arr.length; i++) if (arr[i] < 0.5) return d.nu[i - 1] + (d.nu[i] - d.nu[i - 1]) * (arr[i - 1] - 0.5) / (arr[i - 1] - arr[i]); return NaN; };
      anaChart('anaC2', { x: d.nu, xlabel: 'Frequency (cycles/mm) · MTF ÷ diffraction limit', ymin: 0, ymax: 1.05, series: [{ name: 'T / limit', color: css('--accent'), y: d.tangential.map((x, i) => (d.reference_tangential[i] > 0.02 ? x / d.reference_tangential[i] : NaN)) }, { name: 'S / limit', color: css('--pick'), dash: [6, 4], y: d.sagittal.map((x, i) => (d.reference_sagittal[i] > 0.02 ? x / d.reference_sagittal[i] : NaN)) }] });
      const at = (arr, nu) => { const i = Math.min(arr.length - 1, Math.round(nu / (d.nu[1] - d.nu[0]))); return arr[i]; };
      $('#anaTiles').replaceChildren(tile('Cutoff', num(d.cutoff, 1), 'cycles/mm, 2NA/λ_min'), tile('MTF50', num(half(d.tangential), 1) + ' / ' + num(half(d.sagittal), 1), 'cycles/mm, T / S'), tile('At cutoff/4', num(at(d.tangential, d.cutoff / 4), 3) + ' / ' + num(at(d.sagittal, d.cutoff / 4), 3), 'T / S'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Wavelengths'), h('thead', null, h('tr', null, ['λ (nm)', 'Weight', 'Transmission', 'RMS OPD (waves)', 'PSF pixel (µm)'].map((x) => h('th', null, x)))),
        h('tbody', null, d.wavelengths.map((w) => h('tr', null, h('td', null, num(w.wl * 1000, 1)), h('td', null, num(w.weight, 2)), h('td', null, num(w.transmission, 4)), h('td', null, num(w.rms_waves, 4)), h('td', null, num(w.dx_um, 4))))))),
        h('div', { class: 'rtable', style: 'margin-top:8px' }, h('table', null, h('caption', null, 'MTF'), h('thead', null, h('tr', null, ['ν (c/mm)', 'T', 'S', 'Limit'].map((x) => h('th', null, x)))),
          h('tbody', null, d.nu.filter((_, i) => i % 5 === 0).map((nu, k) => { const i = k * 5; return h('tr', null, h('td', null, num(nu, 1)), h('td', null, num(d.tangential[i], 4)), h('td', null, num(d.sagittal[i], 4)), h('td', null, num(d.reference_tangential[i], 4))); })))));
      return;
    }
    if (v === 'tf') {
      const t = d.through_focus, dz = t.dz.map((x) => x * 1000);
      anaChart('anaC1', { x: dz, xlabel: 'Focus shift (µm) · MTF at ' + num(t.nu, 1) + ' cycles/mm', ymin: 0, ymax: 1.02, series: [{ name: 'Tangential', color: css('--accent'), y: t.tangential }, { name: 'Sagittal', color: css('--pick'), dash: [6, 4], y: t.sagittal }] });
      clearChart('anaC2', '');
      const best = (a) => dz[a.indexOf(Math.max(...a))];
      $('#anaTiles').replaceChildren(tile('Best focus T', num(best(t.tangential), 2), 'µm'), tile('Best focus S', num(best(t.sagittal), 2), 'µm'), tile('Peak MTF', num(Math.max(...t.tangential), 3) + ' / ' + num(Math.max(...t.sagittal), 3), 'T / S'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Through focus'), h('thead', null, h('tr', null, ['dz (µm)', 'T', 'S'].map((x) => h('th', null, x)))), h('tbody', null, dz.map((z, i) => h('tr', null, h('td', null, num(z, 2)), h('td', null, num(t.tangential[i], 4)), h('td', null, num(t.sagittal[i], 4))))))));
      return;
    }
    if (v === 'stock') {
      const rs = d.results || [], xs = rs.map((_, i) => i + 1);
      if (rs.length) anaChart('anaC1', { x: xs, xlabel: 'Candidate rank · RMS spot after re-optimisation (µm)', ymin: 0, series: [{ name: 'Stock lens', color: css('--accent'), y: rs.map((r) => r.rms_spot_um) }, { name: 'Design', color: css('--mute'), dash: [6, 4], y: rs.map(() => d.design_rms_spot_um) }] });
      else clearChart('anaC1', 'No stock lens within the tolerances');
      clearChart('anaC2', '');
      const b = rs[0];
      $('#anaTiles').replaceChildren(tile('Element', num(d.element_f, 5), 'mm focal length, D ' + num(d.element_diameter, 4) + ' mm'), tile('Design', num(d.design_rms_spot_um, 4), 'µm RMS spot (air spaces re-optimised)'),
        b ? tile('Best stock', num(b.rms_spot_um, 4), 'µm · ' + b.name + (b.orientation === 'reversed' ? ' (reversed)' : '')) : h('span'), tile('Candidates', String(d.candidates_considered), 'lenses × 2 orientations'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Ranked candidates (greyed: the system focal length changes by more than ' + num(100 * ana.sk.etol, 3) + ' %)'), h('thead', null, h('tr', null, ['#', 'Lens', 'Way round', 'RMS spot (µm)', 'System EFL (mm)', ''].map((x) => h('th', null, x)))),
        h('tbody', null, rs.map((r, i) => h('tr', r.efl_ok === false ? { style: 'opacity:0.55' } : null, h('td', null, String(i + 1)), h('td', { style: 'text-align:left' }, r.name), h('td', { style: 'text-align:left' }, r.orientation), h('td', null, num(r.rms_spot_um, 4)), h('td', null, num(r.efl, 5)),
          h('td', null, h('button', { class: 'btn sm', type: 'button', id: 'sk-use-' + i, onclick: () => useStock(i) }, 'Use'))))))));
      return;
    }
    if (v === 'stop') {
      const nom = d.nominal, cs = d.cases[0], xs = nom.fields.map((_, i) => i + 1);
      anaChart('anaC1', { x: xs, xlabel: 'Field · RMS spot radius (µm)', ymin: 0, series: [{ name: 'Nominal', color: css('--mute'), dash: [6, 4], y: nom.fields.map((f) => f.rms_um) }, { name: cs.name, color: css('--accent'), y: cs.fields.map((f) => f.rms_um) }] });
      anaChart('anaC2', { x: xs, xlabel: 'Field · boresight shift of the centroid (µm)', series: [{ name: 'Δx', color: css('--accent'), y: cs.boresight.map((b) => b.dx_um) }, { name: 'Δy', color: css('--pick'), dash: [6, 4], y: cs.boresight.map((b) => b.dy_um) }] });
      const mb = Math.max(...cs.boresight.map((b) => Math.hypot(b.dx_um, b.dy_um)));
      $('#anaTiles').replaceChildren(tile('Wavefront', num(cs.wavefront_rms_waves, 4), 'waves rms (nominal ' + num(nom.wavefront_rms_waves, 4) + ')'), tile('Strehl', num(cs.strehl, 4), 'nominal ' + num(nom.strehl, 4)),
        tile('Focus change', num(1000 * cs.focus_change_mm, 4), 'µm'), tile('Boresight', num(mb, 4), 'µm, largest field'), tile('Δ RMS spot', num(Math.max(...cs.boresight.map((b) => b.rms_change_um)), 4), 'µm, worst field'),
        ana.st.fit ? tile('FEA fit', num(1e6 * ana.st.fit.residual_rms, 3), 'nm rms residual') : h('span'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Per field'), h('thead', null, h('tr', null, ['Field', 'RMS nominal (µm)', 'RMS load (µm)', 'Δx (µm)', 'Δy (µm)'].map((x) => h('th', null, x)))),
        h('tbody', null, nom.fields.map((f, i) => h('tr', null, h('td', null, fieldLabel(i)), h('td', null, num(f.rms_um, 4)), h('td', null, num(cs.fields[i].rms_um, 4)), h('td', null, num(cs.boresight[i].dx_um, 4)), h('td', null, num(cs.boresight[i].dy_um, 4))))))));
      return;
    }
    if (v === 'sensor') {
      const r = d.sen, gray = (id, nx, ny, vals, lo, hi, label, color) => {
        const cv = $('#' + id); if (!cv) return;
        const { g, w, h: hh } = fitCanvas(cv), side = Math.min(w - 20, hh - 40), cw = side / nx, ch = side / ny, x0 = (w - side) / 2, y0 = 8;
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
          const t = Math.min(Math.max((vals[j * nx + i] - lo) / ((hi - lo) || 1), 0), 1);
          g.fillStyle = color ? color(t) : 'rgb(' + Math.round(255 * t) + ',' + Math.round(255 * t) + ',' + Math.round(255 * t) + ')';
          g.fillRect(x0 + i * cw, y0 + (ny - 1 - j) * ch, Math.ceil(cw), Math.ceil(ch));
        }
        g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.textAlign = 'left'; g.fillText(label, x0, y0 + side + 16);
      };
      gray('anaC1', r.nx, r.ny, r.dn, 0, Math.max(r.max_dn, 1), r.nx + ' × ' + r.ny + ' pixels of ' + num(r.pixel_um, 3) + ' µm · DN 0 … ' + num(r.max_dn, 5));
      if (r.polarization) { const p = r.polarization; gray('anaC2', p.nx, p.ny, p.dolp, 0, 1, 'Degree of linear polarization 0 … 1 (super-pixels)', (t) => 'rgb(' + Math.round(40 + 200 * t) + ',' + Math.round(60 + 60 * t) + ',' + Math.round(200 - 150 * t) + ')'); }
      else { const row = r.dn.slice(Math.floor(r.ny / 2) * r.nx, Math.floor(r.ny / 2) * r.nx + r.nx); anaChart('anaC2', { x: row.map((_, i) => (i - (r.nx - 1) / 2) * r.pixel_um), xlabel: 'Centre row (µm) · DN', ymin: 0, series: [{ name: 'DN', color: css('--accent'), y: row }] }); }
      const tl = [tile('Peak signal', num(r.peak_signal_e, 5), 'e⁻'), tile('Peak SNR', num(r.snr_peak, 4), num(20 * Math.log10(Math.max(r.snr_peak, 1e-9)), 3) + ' dB'), tile('Saturated', String(r.saturated_pixels), 'pixels'),
        tile('Dynamic range', num(r.dynamic_range_db, 4), 'dB'), tile('Nyquist', num(r.nyquist_per_mm, 4), 'cycles/mm · pixel MTF ' + num(r.pixel_mtf_nyquist, 3)), tile('Optics', num(1000 / (2 * d.im.dx_um), 4), 'cycles/mm at the PSF pitch')];
      if (r.polarization) tl.push(tile('DoLP error', num(r.polarization.dolp_rms_error, 3), 'rms'), tile('AoLP error', num(r.polarization.aolp_rms_error_deg, 3), '° rms'));
      $('#anaTiles').replaceChildren(...tl);
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Sensor'), h('tbody', null,
        [['Pixels', r.nx + ' × ' + r.ny], ['Pitch', num(r.pixel_um, 4) + ' µm'], ['Gain', num(r.gain_e_per_dn, 4) + ' e⁻/DN'], ['Mean DN', num(r.mean_dn, 5)], ['Photons per pixel at value 1', num(r.photons_per_unit, 5)], ['QE', num(r.qe, 4)]].map(([a, b]) => h('tr', null, h('td', { style: 'text-align:left' }, a), h('td', null, b)))))));
      return;
    }
    if (v === 'pcoh') {
      anaChart('anaC1', { x: d.x_um, xlabel: 'x in the image (µm) · intensity / clear field', ymin: 0, series: [{ name: 'Image', color: css('--accent'), y: d.intensity }] });
      if (d.sweep) anaChart('anaC2', { x: d.sweep.frequency_per_mm, xlabel: 'Object frequency (cycles/mm) · contrast; coherent cutoff ' + num(d.coherent_cutoff_per_mm, 4), ymin: 0, ymax: 1.02, series: [{ name: 'Contrast', color: css('--accent'), y: d.sweep.contrast }] });
      else clearChart('anaC2', '');
      const tl = [tile('Image NA', num(d.na, 4), ''), tile('Contrast', num(d.contrast, 4), 'at ' + num(d.frequency_per_mm, 4) + ' cycles/mm'), tile('Coherent cutoff', num(d.coherent_cutoff_per_mm, 4), 'cycles/mm (NA/λ)'), tile('Incoherent cutoff', num(d.incoherent_cutoff_per_mm, 4), 'cycles/mm (2NA/λ)'), tile('Source points', String(d.source_points), 'σ_max ' + num(d.sigma_max, 3))];
      if (d.edge) tl.push(tile('Edge 10–90 %', num(d.edge.width_10_90_um, 4), 'µm'), tile('Overshoot', num(100 * d.edge.overshoot, 3), '%'));
      $('#anaTiles').replaceChildren(...tl);
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Image'), h('thead', null, h('tr', null, ['x (µm)', 'I'].map((x) => h('th', null, x)))), h('tbody', null, d.x_um.map((x, i) => h('tr', null, h('td', null, num(x, 4)), h('td', null, num(d.intensity[i], 5))))))));
      return;
    }
    if (v === 'pulse') {
      const f = d.focus;
      anaChart('anaC1', { x: f.t_fs, xlabel: 'Time (fs) · intensity / transform-limited peak', ymin: 0,
        series: [{ name: 'Focused pulse', color: css('--accent'), y: f.intensity }, { name: 'Chief ray only (dispersion, normalised)', color: css('--pick'), dash: [6, 4], y: f.chief_intensity.map((v0) => v0 * Math.max(...f.intensity)) }] });
      const cut = (axis) => d.pupil.filter((p) => Math.abs(axis === 'x' ? p.py : p.px) < 1e-9).sort((a, b) => (axis === 'x' ? a.px - b.px : a.py - b.py));
      const cx = cut('x'), cy = cut('y');
      if (cx.length > 1) anaChart('anaC2', { x: cx.map((p) => p.px), xlabel: 'Normalised pupil coordinate · pulse-front delay (fs)', series: [{ name: 'along x', color: css('--accent'), y: cx.map((p) => p.pfd_fs) }].concat(cy.length === cx.length ? [{ name: 'along y', color: css('--pick'), dash: [6, 4], y: cy.map((p) => p.pfd_fs) }] : []) });
      else clearChart('anaC2', '');
      $('#anaTiles').replaceChildren(tile('Group delay', num(d.group_delay_fs / 1000, 6), 'ps (chief ray)'), tile('GDD', num(d.gdd_fs2, 5), 'fs²'), tile('TOD', num(d.tod_fs3, 5), 'fs³'),
        tile('Pulse-front delay', num(d.pulse_front_delay_fs, 4), 'fs across the pupil'), tile('Pulse at focus', num(f.fwhm_fs, 4), 'fs FWHM (input ' + num(f.input_fwhm_fs, 4) + ')'), tile('Peak', num(100 * f.peak_rel_transform_limited, 4), '% of transform-limited'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Pupil samples'), h('thead', null, h('tr', null, ['px', 'py', 'pulse-front delay (fs)', 'GDD (fs²)', 'TOD (fs³)'].map((x) => h('th', null, x)))),
        h('tbody', null, d.pupil.slice(0, 400).map((p) => h('tr', null, h('td', null, num(p.px, 3)), h('td', null, num(p.py, 3)), h('td', null, num(p.pfd_fs, 5)), h('td', null, num(p.gdd_fs2, 5)), h('td', null, num(p.tod_fs3, 5))))))));
      return;
    }
    if (v === 'eyebox') {
      const e = ana.eb, fi = Math.min(e.field, d.fields.length - 1), f = d.fields[fi], G = d.grid, nx = G.nx, ny = G.ny;
      const vals = e.show === 'blur' ? f.rms_arcmin.map((x) => (x === null ? NaN : x)) : f.brightness, fin = vals.filter(Number.isFinite);
      const vmax = fin.length ? Math.max(...fin) : 1, vmin = e.show === 'blur' && fin.length ? Math.min(...fin) : 0;
      const cv = $('#anaC1');
      if (cv) {
        const { g, w, h: hh } = fitCanvas(cv), aspect = (G.half[1] || 1) / (G.half[0] || 1), side = Math.min(w - 120, (hh - 50) / Math.max(aspect, 0.2)), cw = side / nx, ch = side * Math.max(aspect, 0.2) / ny, x0 = 50, y0 = 14;
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
          const v0 = vals[j * nx + i], t = Number.isFinite(v0) ? (v0 - vmin) / (vmax - vmin || 1) : NaN;
          g.fillStyle = !Number.isFinite(t) ? css('--sunk') : e.show === 'blur' ? 'rgba(217,70,239,' + (0.15 + 0.85 * t).toFixed(3) + ')' : 'rgba(250,190,40,' + (0.08 + 0.92 * t).toFixed(3) + ')';
          const x = x0 + i * cw, y = y0 + (ny - 1 - j) * ch;
          g.fillRect(x + 1, y + 1, cw - 2, ch - 2);
          if (cw > 34 && Number.isFinite(v0)) { g.fillStyle = css('--ink'); g.font = '10px ' + css('--mono'); g.fillText(e.show === 'blur' ? num(v0, 2) : num(100 * v0, 2), x + 4, y + ch / 2 + 3); }
        }
        g.fillStyle = css('--mute'); g.font = '11px ' + css('--body');
        g.fillText('x ' + num(-G.half[0], 3) + ' … ' + num(G.half[0], 3) + ' mm', x0, y0 + ny * ch + 16);
        g.save(); g.translate(x0 - 10, y0 + ny * ch / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText('y ' + num(-G.half[1], 3) + ' … ' + num(G.half[1], 3) + ' mm', 0, 0); g.restore();
        g.fillText(e.show === 'blur' ? 'RMS blur (arcmin)' : 'brightness (% of launched rays)', x0 + side + 12, y0 + 12);
      }
      const cv2 = $('#anaC2');
      if (cv2) {
        const { g, w, h: hh } = fitCanvas(cv2), pts = f.direction_deg.map((q, k) => [q, k]).filter(([q, k]) => q && f.brightness[k] >= 0.1 * f.peak_brightness);
        if (pts.length) {
          const mx = pts.reduce((s0, [q]) => s0 + q[0], 0) / pts.length, my = pts.reduce((s0, [q]) => s0 + q[1], 0) / pts.length;
          const R = Math.max(1e-6, ...pts.map(([q]) => Math.hypot(q[0] - mx, q[1] - my))) * 60 * 1.2, cx = w / 2, cy = (hh - 30) / 2 + 8, sc0 = Math.min(w, hh - 40) / 2 / R;
          g.strokeStyle = css('--line'); g.beginPath(); g.moveTo(cx - R * sc0, cy); g.lineTo(cx + R * sc0, cy); g.moveTo(cx, cy - R * sc0); g.lineTo(cx, cy + R * sc0); g.stroke();
          for (const [q, k] of pts) { const t = f.brightness[k] / (f.peak_brightness || 1); g.fillStyle = css('--accent'); g.globalAlpha = 0.3 + 0.7 * t; g.beginPath(); g.arc(cx + (q[0] - mx) * 60 * sc0, cy - (q[1] - my) * 60 * sc0, 4, 0, 7); g.fill(); }
          g.globalAlpha = 1; g.fillStyle = css('--mute'); g.font = '11px ' + css('--body');
          g.fillText('perceived direction at each eye position, about the mean (' + num(mx, 3) + '°, ' + num(my, 3) + '°) · ±' + num(R, 3) + ' arcmin', 8, hh - 8);
        } else clearChart('anaC2', 'The field is not seen from the eye box.');
      }
      const sm = f, pc = (x) => (x === null || x === undefined ? '—' : num(100 * x, 3) + ' %');
      $('#anaTiles').replaceChildren(tile('Uniformity', pc(sm.uniformity), 'dimmest / brightest position, ' + fieldLabel(fi)), tile('Pupil swim', sm.swim_deg === null ? '—' : num(60 * sm.swim_deg, 3) + "'", 'arcmin across the eye box'),
        tile('Blur', sm.rms_arcmin_mean === null ? '—' : num(sm.rms_arcmin_mean, 3) + "'", 'mean RMS, arcmin (1′ ≈ 20/20 acuity)'), tile('Usable eye box', num(sm.half_area_mm2, 4) + ' mm²', 'brightness ≥ half the peak'),
        tile('Eye', num(d.eye.power_d, 4) + ' D', 'Navarro, ' + num(d.eye.pupil_mm, 2) + ' mm pupil, ' + num(d.eye.accommodation_d, 2) + ' D accommodation'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Field', 'Peak bright.', 'Uniformity', 'Swim (′)', 'Blur (′)', 'Half area (mm²)'].map((x) => h('th', null, x)))),
        h('tbody', null, d.fields.map((q, i) => h('tr', null, h('td', { style: 'text-align:left' }, fieldLabel(i)), h('td', null, pc(q.peak_brightness)), h('td', null, pc(q.uniformity)), h('td', null, q.swim_deg === null ? '—' : num(60 * q.swim_deg, 3)), h('td', null, q.rms_arcmin_mean === null ? '—' : num(q.rms_arcmin_mean, 3)), h('td', null, num(q.half_area_mm2, 4))))))));
      return;
    }
    if (v === 'pop') {
      const im = d.image, M = im.m, cv = $('#anaC1');
      if (cv) {
        const { g: gx, w, h: hh } = fitCanvas(cv), off = document.createElement('canvas'); off.width = M; off.height = M;
        const og = off.getContext('2d'), img = og.createImageData(M, M);
        let mx = 0; for (const x of im.irradiance) if (x > mx) mx = x;
        for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
          const v0 = mx > 0 ? im.irradiance[(M - 1 - j) * M + i] / mx : 0, t = ana.pp.log ? (v0 > 0 ? Math.max(0, 1 + Math.log10(v0) / 5) : 0) : v0, s0 = Math.sqrt(t), q = (j * M + i) * 4;
          img.data[q] = Math.round(255 * Math.min(1, 1.6 * s0)); img.data[q + 1] = Math.round(255 * Math.max(0, Math.min(1, 1.8 * s0 - 0.6))); img.data[q + 2] = Math.round(255 * Math.max(0, Math.min(1, 3 * s0 - 2))); img.data[q + 3] = 255;
        }
        og.putImageData(img, 0, 0);
        const side = Math.min(w - 20, hh - 40);
        gx.imageSmoothingEnabled = false; gx.drawImage(off, (w - side) / 2, 10, side, side);
        gx.fillStyle = css('--ink2'); gx.font = '11px ' + css('--mono'); gx.textAlign = 'left';
        gx.fillText('image plane · ' + num(im.dx * M, 4) + ' mm across · ' + (ana.pp.log ? 'log' : 'linear'), (w - side) / 2, side + 26);
      }
      const last = d.planes[d.planes.length - 1] || {}, pc = (x) => num(100 * x, 3) + ' %';
      const tiles = [tile('Power at the image', pc(last.power || 0), 'of the launched beam'), tile('Beam radius', last.radius ? num(1000 * last.radius[0], 4) + (Math.abs(last.radius[0] - last.radius[1]) > 1e-9 ? ' × ' + num(1000 * last.radius[1], 4) : '') : '—', 'µm, second moment (D4σ/2)'),
        tile('Peak irradiance', num(last.peak || 0, 4), 'per mm² of launched power')];
      if (d.coupling !== undefined) tiles.push(tile('Fibre coupling', pc(d.coupling), num(10 * Math.log10(Math.max(d.coupling, 1e-300)), 3) + ' dB'));
      $('#anaTiles').replaceChildren(...tiles);
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Surface', 'z (mm)', 'Power', 'Radius (µm)', 'Pilot w (µm)', 'Grid (µm)', 'Zone'].map((x) => h('th', null, x)))),
        h('tbody', null, d.planes.map((q) => h('tr', null, h('td', { style: 'text-align:left' }, (q.surface + 1) + ' ' + q.name), h('td', null, num(q.z, 3)), h('td', null, pc(q.power)), h('td', null, num(1000 * q.radius[0], 4)), h('td', null, num(1000 * q.pilot_w, 4)), h('td', null, num(1000 * q.dx, 4)), h('td', null, q.zone)))))),
        h('p', { class: 'hint', style: 'margin-top:6px' }, 'Grid ' + d.n + ' × ' + d.n + ', ' + num(d.start_width, 4) + ' mm wide at the start plane. "far" planes are carried against a sphere centred on the pilot waist; the grid rescales there.'));
      return;
    }
    if (v === 'draw') {
      $('#anaSvg').innerHTML = d.svg;
      const svgEl = $('#anaSvg').querySelector('svg'); if (svgEl) { svgEl.removeAttribute('width'); svgEl.removeAttribute('height'); svgEl.style.width = '100%'; svgEl.style.height = 'auto'; }
      const e = d.elements[d.element];
      $('#anaTiles').replaceChildren(tile('Elements', String(d.elements.length), 'lenses and mirrors'), tile('Centre thickness', num(e.center_thickness, 4), 'mm'), tile('Edge thickness', num(e.edge_thickness, 4), 'mm' + (e.edge_thickness < 1 ? ' — thin edge' : '')), tile('Volume', num(e.volume_mm3 / 1000, 4), 'cm³'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Element', 'Material', '⌀ (mm)', 'CT (mm)', 'ET (mm)', 'Volume (cm³)'].map((x) => h('th', null, x)))),
        h('tbody', null, d.elements.map((x) => h('tr', null, h('td', { style: 'text-align:left' }, (x.kind === 'mirror' ? 'Mirror ' : 'Lens ') + (x.front + 1)), h('td', { style: 'text-align:left' }, x.material), h('td', null, num(x.diameter, 3)), h('td', null, num(x.center_thickness, 4)), h('td', null, num(x.edge_thickness, 4)), h('td', null, num(x.volume_mm3 / 1000, 4))))))));
      return;
    }
    if (v === 'gauss') {
      const pr = d.profile, z = pr.z, im = d.image, um = (x) => x * 1000;
      const ell = Math.abs(im.w[0] - im.w[1]) > 1e-9 * Math.max(im.w[0], 1e-12) || pr.wx.some((x, i) => Math.abs(x - pr.wy[i]) > 1e-9 * x);
      anaChart('anaC1', { x: z, xlabel: 'Distance along the beam axis from the start plane (mm) · beam radius w (mm)', ymin: 0, series: [{ name: 'w_x', color: css('--accent'), y: pr.wx }].concat(ell ? [{ name: 'w_y', color: css('--pick'), dash: [6, 4], y: pr.wy }] : []) });
      const pair = (a, f, u) => (Math.abs(a[0] - a[1]) <= 1e-9 * Math.max(Math.abs(a[0]), 1e-12) ? f(a[0]) : f(a[0]) + ' × ' + f(a[1])) + (u ? ' ' + u : '');
      const rad = (x) => (x === null ? '∞' : num(x, 4));
      $('#anaTiles').replaceChildren(tile('Beam at image', pair(im.w, (x) => num(um(x), 4)), 'µm radius (1/e²)'), tile('Waist after', pair(im.waist, (x) => num(um(x), 4)), 'µm radius'),
        tile('Waist distance', pair(im.waist_distance, (x) => num(x, 4)), 'mm beyond the image surface'), tile('Rayleigh range', pair(im.rayleigh, (x) => num(x, 4)), 'mm'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'At each surface (after it)'), h('thead', null, h('tr', null, ['Surface', 'w (µm)', 'R (mm)', 'Waist w₀ (µm)', 'Waist at (mm)'].map((x) => h('th', null, x)))),
        h('tbody', null, d.surfaces.map((s) => h('tr', null, h('td', null, String(s.surface + 1) + ' ' + ((state.rows[s.surface] || {}).name || '')), h('td', null, pair(s.w, (x) => num(um(x), 4))), h('td', null, rad(s.radius[0]) + (s.radius[0] !== s.radius[1] ? ' / ' + rad(s.radius[1]) : '')), h('td', null, pair(s.waist, (x) => num(um(x), 4))), h('td', null, pair(s.waist_distance, (x) => num(x, 4)))))))),
        h('p', { class: 'hint', style: 'margin-top:8px' }, 'Input: w = ' + pair(d.input.w, (x) => num(um(x), 4), 'µm') + ' at the start plane, divergence ' + pair(d.input.divergence_mrad, (x) => num(x, 4), 'mrad') + ' (half angle). ' + (d.astigmatic_coupling ? 'The system couples x and y (twisted astigmatism, ' + num(d.cross_coupling, 3) + '); the beam radii here ignore that coupling.' : 'x and y are uncoupled.')));
      return;
    }
    if (v === 'fiber') {
      const f = d.fc, pct = (x) => num(100 * x, 3) + ' %', sc_ = f.scan;
      anaChart('anaC1', { x: sc_.defocus.map((x) => x * 1000), xlabel: 'Fibre position from the image surface (µm) · coupling efficiency', ymin: 0, series: [{ name: 'Efficiency', color: css('--accent'), y: sc_.efficiency }] });
      const tiles = [tile('Coupling', pct(f.efficiency), f.efficiency_db === null ? '' : num(f.efficiency_db, 3) + ' dB')];
      if (f.kind === 'pm') tiles.push(tile('PER', f.per_db === null ? '∞' : num(f.per_db, 3), 'dB slow / fast' + (d.pol ? '' : ' (linear x input)')));
      tiles.push(tile('Transmitted', pct(f.transmitted), 'of the beam, through the optics'), tile('Mode match', pct(f.efficiency / Math.max(f.transmitted, 1e-300)), 'coupling ÷ transmission'));
      $('#anaTiles').replaceChildren(...tiles);
      const im = d.gb.image;
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('tbody', null, [
        ['Fibre', f.kind === 'pm' ? 'polarization-maintaining' : 'single-mode'], ['Mode-field diameter', num(2000 * f.mode_radius, 4) + ' µm (NA ' + num(f.fiber_na, 4) + ')'],
        ['Focused beam waist', num(2000 * (im.waist[0] + im.waist[1]) / 2, 4) + ' µm diameter, ' + num((im.waist_distance[0] + im.waist_distance[1]) / 2, 4) + ' mm beyond the image surface'],
        ['Fibre defocus', num(d.dz, 5) + ' mm' + (d.auto ? ' (at the waist)' : '')],
        ['Slow / fast mode', f.kind === 'pm' ? pct(f.slow) + ' / ' + pct(f.fast) : '—'],
        ['Beam within the apertures', pct(f.through)], ['Rays traced', String(f.samples)],
        ['Fibre position (global)', f.fiber_position.map((x) => num(x, 4)).join(', ') + ' mm']].map(([a, b]) => h('tr', null, h('td', { style: 'text-align:left;vertical-align:top' }, a), h('td', { style: 'white-space:normal;text-align:left' }, b)))))));
      return;
    }
    if (v === 'ee') {
      const e = d.encircled, r = e.r_mm.map((x) => x * 1000);
      anaChart('anaC1', { x: r, xlabel: 'Radius (µm) · encircled energy', ymin: 0, ymax: 1.02, series: [{ name: 'Diffraction', color: css('--accent'), y: e.diffraction }, { name: 'Geometric', color: css('--pick'), dash: [6, 4], y: e.geometric }, { name: 'Diffraction limit', color: css('--mute'), dash: [2, 3], y: e.reference }] });
      clearChart('anaC2', '');
      const rAt = (a, f) => { for (let i = 1; i < a.length; i++) if (a[i] >= f) return r[i - 1] + (r[i] - r[i - 1]) * (f - a[i - 1]) / (a[i] - a[i - 1] || 1); return NaN; };
      $('#anaTiles').replaceChildren(tile('80 % radius', num(rAt(e.diffraction, 0.8), 2), 'µm, diffraction'), tile('80 % geometric', num(rAt(e.geometric, 0.8), 2), 'µm'), tile('Airy radius', num(e.airy_radius_mm * 1000, 2), 'µm, 0.61 λ_max / NA'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Encircled energy'), h('thead', null, h('tr', null, ['r (µm)', 'Diffraction', 'Geometric', 'Limit'].map((x) => h('th', null, x)))),
        h('tbody', null, r.filter((_, i) => i % 5 === 0).map((x, k) => { const i = k * 5; return h('tr', null, h('td', null, num(x, 2)), h('td', null, num(e.diffraction[i], 4)), h('td', null, num(e.geometric[i], 4)), h('td', null, num(e.reference[i], 4))); })))));
    }
  }
  refreshers.ana = () => computeAna(false);

  // ═════════ TOLERANCE TAB ═════════
  const tol = { budget: 5, shim: null, cost: null, costErr: null, radiusPct: 0.2, thick: 0.05, dec: 0.02, tilt: 0.02, index: 0.0005, coatPct: 1, stress: 0, crit: 'rms_spot_um', comp: 'focus', trials: 50, dist: 'uniform', seed: 1, n: 7, data: null, running: false, err: null };
  function buildTol() {
    return h('section', { class: 'tab split', id: 'tab-tol' },
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Sensitivities', h('span', { class: 'status', id: 'tolStatus' })), h('div', { class: 'body', id: 'tolTable' })),
        h('div', { class: 'panel' }, h('h2', null, 'Monte Carlo'), h('div', { class: 'chartbox', style: 'height:220px' }, h('canvas', { id: 'tolHist', 'aria-label': 'Histogram of Monte Carlo RMS spot radii' }))),
        h('div', { class: 'panel' }, h('h2', null, 'Cost-aware allocation'), h('div', { class: 'body', id: 'tolCost' }))),
      h('div', { class: 'col' },
        h('div', { class: 'tiles', id: 'tolTiles' }),
        h('div', { class: 'panel' }, h('h2', null, 'Tolerances'), h('div', { class: 'body' }, h('div', { class: 'form', id: 'tolForm' }),
          h('p', { class: 'hint', style: 'margin-top:8px' }, 'Criterion: RMS spot radius averaged over the fields, polychromatic, each field about its own centroid. With the focus compensator the image plane moves to the best common focus for every trial. Each surface is perturbed on its own (tilting one face of a lens makes a wedge). The pupil rays (a grid over 99 % of the pupil) are fixed in object space from the nominal design. A trial that vignettes more than half of a field\'s rays is counted as lost. Polarization criteria use the same rays: RMS retardance (geometric rotation removed), mean diattenuation, mean leak into the crossed polarization (input: the Lens tab polarization, else x) and mean transmission; every run reports all of them. Coating thickness scales every layer of a surface’s coating; stress birefringence adds a uniform pattern to each glass element (at ±45° in the table, a random azimuth in the Monte Carlo).')))));
  }
  function renderTolForm() {
    $('#tolForm').replaceChildren(
      field('Radius ± (% of R)', tol.radiusPct, (v) => { tol.radiusPct = Math.max(v || 0, 0); }, { id: 'tol-r' }),
      field('Thickness ± (mm)', tol.thick, (v) => { tol.thick = Math.max(v || 0, 0); }, { id: 'tol-t' }),
      field('Decentre ± (mm)', tol.dec, (v) => { tol.dec = Math.max(v || 0, 0); }, { id: 'tol-d' }),
      field('Surface tilt ± (deg)', tol.tilt, (v) => { tol.tilt = Math.max(v || 0, 0); }, { id: 'tol-a' }),
      field('Index ±', tol.index, (v) => { tol.index = Math.max(v || 0, 0); }, { id: 'tol-n' }),
      field('Coating thickness ± (%)', tol.coatPct, (v) => { tol.coatPct = Math.max(v || 0, 0); }, { id: 'tol-c' }),
      field('Stress birefringence ± (nm/cm)', tol.stress, (v) => { tol.stress = Math.max(v || 0, 0); }, { id: 'tol-s' }),
      select('Criterion', tol.crit, TOL_CRIT.map(([k, l]) => [k, l]), (v) => { tol.crit = v; }, 'tol-crit'),
      select('Compensator', tol.comp, [['focus', 'Refocus (image plane)'], ['opt', 'Re-optimise the Optimize tab’s variables'], ['focusopt', 'Refocus + Optimize-tab variables'], ['none', 'None']], (v) => { tol.comp = v; renderTolForm(); }, 'tol-comp'),
      tol.comp === 'opt' || tol.comp === 'focusopt' ? field('Compensator iterations per trial', tol.citer || 5, (v) => { tol.citer = Math.max(1, Math.min(50, Math.round(v || 5))); }, { id: 'tol-citer' }) : null,
      select('Rays per field', String(tol.n), [['5', '5 × 5 grid'], ['7', '7 × 7'], ['9', '9 × 9'], ['13', '13 × 13']], (v) => { tol.n = +v; }, 'tol-rays'),
      field('Monte Carlo trials', tol.trials, (v) => { tol.trials = Math.max(0, Math.min(2000, Math.round(v || 0))); }, { id: 'tol-mc' }),
      select('Distribution', tol.dist, [['uniform', 'Uniform in ±tolerance'], ['normal', 'Normal, σ = tolerance/2']], (v) => { tol.dist = v; }, 'tol-dist'),
      field('Random seed', tol.seed, (v) => { tol.seed = Math.max(0, Math.round(v || 0)); }, { id: 'tol-seed' }),
      tol.comp === 'opt' || tol.comp === 'focusopt' ? field('Spacer kit step for thickness compensators (mm, blank = continuous)', tol.shim, (v) => { tol.shim = v > 0 ? v : null; }, { id: 'tol-shim', placeholder: 'continuous' }) : null,
      h('label', { class: 'f' }, 'Run', h('button', { class: 'btn pri', type: 'button', id: 'tol-run', onclick: runTol }, tol.running ? 'Running…' : 'Run analysis')),
      field('Allowed rise of the criterion (budget)', tol.budget, (v) => { tol.budget = v > 0 ? v : 1; }, { id: 'tol-budget' }),
      h('label', { class: 'f' }, 'Cost-aware', h('button', { class: 'btn', type: 'button', id: 'tol-alloc', onclick: runTolCost }, tol.running ? 'Running…' : 'Allocate tolerances')));
  }
  function tolRequest(cmd) {
    const r = traceReq(cmd, {}); r.n = tol.n; r.compensator = tol.comp === 'focus' || tol.comp === 'focusopt' ? 'focus' : 'none';
    if (tol.comp === 'opt' || tol.comp === 'focusopt') {
      const cv = optVariables().filter((v) => v.param !== 'layer_nm' && !Number.isInteger(v.config));
      if (!cv.length) { toast('Tick the compensators as variables in the Optimize tab first'); return null; }
      r.compensators = cv.map((v) => { const o = { row: v.row, param: v.param }; for (const k of ['term', 'min', 'max']) if (v[k] !== undefined) o[k] = v[k]; if (v.param === 'thickness' && tol.shim > 0) o.step = tol.shim; return o; });
      r.compensator_iter = tol.citer || 5; r.compensator_rays = Math.max(5, Math.min(tol.n, 9));
    }
    r.tolerances = { radius_frac: tol.radiusPct / 100, thickness_mm: tol.thick, decenter_mm: tol.dec, tilt_deg: tol.tilt, index: tol.index, coating_frac: tol.coatPct / 100, stress_nm_per_cm: tol.stress };
    r.criterion = tol.crit;
    r.monte_carlo = { trials: tol.trials, distribution: tol.dist, seed: tol.seed };
    return r;
  }
  function runTolCost() {
    if (tol.running) return;
    const r = tolRequest('tolerance_cost'); if (!r) return;
    r.budget = tol.budget > 0 ? tol.budget : 1;
    tol.running = true; tol.costErr = null; renderTolForm(); $('#tolStatus').textContent = 'allocating…';
    const t0 = performance.now();
    runAsync(r).then((d) => {
      tol.running = false;
      if (d.error) { tol.costErr = d.error; tol.cost = null; } else tol.cost = d;
      $('#tolStatus').textContent = tol.costErr ? '' : 'allocation in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
      renderTolForm(); drawTolCost();
    });
  }
  function drawTolCost() {
    const box = $('#tolCost'); if (!box) return;
    const d = tol.cost;
    if (!d) { box.replaceChildren(h('p', { class: 'hint' }, tol.costErr || 'Give the allowed rise of the criterion and press Allocate: tolerances are loosened where the design is insensitive and tightened where it is not, at the least total cost (cost ∝ 1/tolerance, 1 unit per perturbation at commercial tolerances: radius 0.5 %, thickness 0.1 mm, decentre 0.05 mm, tilt 0.05°, index 0.001), then checked by Monte Carlo.')); return; }
    const fmt = (k, t) => (k === 'radius' || k === 'coating' ? num(t * 100, 3) + ' %' : k.startsWith('tilt') ? num(t, 4) + '°' : k === 'index' ? num(t, 5) : k === 'stress' ? num(t, 3) + ' nm/cm' : num(t, 4) + ' mm');
    box.replaceChildren(h('div', { class: 'tiles' }, tile('Cost', num(d.cost, 4), 'units (at your tolerances ' + num(d.cost_nominal, 4) + ')'), tile('RSS', num(d.rss, 4), 'budget ' + num(d.budget, 4)), tile('Yield', num(100 * d.yield, 3) + ' %', 'builds within nominal + budget'), tile('Monte Carlo 90 %', num(d.monte_carlo.p90, 4), 'nominal ' + num(d.nominal, 4))),
      h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Surface', 'Parameter', 'Sensitivity', 'Yours', 'Allocated', 'Cost'].map((x) => h('th', null, x)))),
        h('tbody', null, d.allocation.slice().sort((a, b) => (b.sensitivity || 0) * b.tolerance - (a.sensitivity || 0) * a.tolerance).map((a) => h('tr', null, h('td', null, String(a.row + 1)), h('td', { style: 'text-align:left' }, (TOL_KIND[a.kind] || a.kind) + (a.at_limit ? ' (' + a.at_limit + ')' : '')), h('td', null, num(a.sensitivity, 4)), h('td', null, fmt(a.kind, a.tolerance_nominal)), h('td', null, fmt(a.kind, a.tolerance)), h('td', null, num(a.cost, 3))))))));
  }
  function runTol() {
    if (tol.running) return;
    const r = tolRequest('tolerance'); if (!r) return;
    tol.running = true; tol.err = null; renderTolForm(); $('#tolStatus').textContent = 'running…';
    const t0 = performance.now();
    runAsync(r).then((d) => {
      tol.running = false;
      if (d.error) { tol.err = d.error; tol.data = null; } else tol.data = d;
      $('#tolStatus').textContent = tol.err ? '' : (d.perturbations.length * 2 + d.monte_carlo.trials) + ' systems in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s';
      renderTolForm(); drawTol();
    });
  }
  const TOL_KIND = { radius: 'Radius', thickness: 'Thickness', decenter_x: 'Decentre x', decenter_y: 'Decentre y', tilt_x: 'Tilt x', tilt_y: 'Tilt y', index: 'Index', coating: 'Coating thickness', stress: 'Stress birefringence' };
  // criterion key, label, unit, digits
  const TOL_CRIT = [['rms_spot_um', 'RMS spot radius', 'µm', 3], ['retardance_rms_deg', 'RMS retardance', '°', 4], ['diattenuation_mean', 'Mean diattenuation', '', 5], ['leak_mean', 'Mean cross-polarized leak', '', 6], ['transmission_mean', 'Mean transmission', '', 5]];
  function drawTol() {
    if (active !== 'tol') return;
    const d = tol.data;
    if (!d) { $('#tolTable').replaceChildren(h('p', { class: 'hint' }, tol.err || 'Set the tolerances and press Run analysis. A Cooke triplet with three fields takes a few seconds.')); $('#tolTiles').replaceChildren(); clearChart('tolHist', tol.err ? '' : 'The spread of the Monte Carlo trials appears here after a run.'); return; }
    const mc = d.monte_carlo, C = TOL_CRIT.find((c) => c[0] === d.criterion) || TOL_CRIT[0], U = C[2], dg = C[3], us = U ? ' ' + U : '', fall = d.criterion === 'transmission_mean';
    const nm = d.nominal_metrics || {}, ms = mc.metrics || {}, p90 = (k) => (ms[k] && ms[k].p90 !== null && ms[k].p90 !== undefined ? ms[k].p90 : null);
    $('#tolTiles').replaceChildren(tile('Nominal', num(d.nominal, dg), C[1].toLowerCase() + us), tile('RSS estimate', num(d.estimated, dg), U + ' (' + (fall ? '−' : '+') + num(d.rss, dg) + ')'),
      tile('Monte Carlo ' + (fall ? '10 %' : '90 %'), mc.trials ? num(fall ? (ms.transmission_mean || {}).p10 : mc.p90, dg) : '—', mc.trials ? U + (U ? '; ' : '') + 'median ' + num(mc.p50, dg) : 'no trials'), tile('Lost trials', String(mc.lost), 'of ' + mc.trials + (mc.lost ? ' (vignetted)' : '')),
      ...TOL_CRIT.filter((c) => c[0] !== d.criterion && c[0] !== 'diattenuation_mean').map((c) => tile(c[1].replace('Mean ', '').replace('RMS ', 'RMS '), num(nm[c[0]], c[3]), (c[2] ? c[2] + ', ' : '') + 'nominal' + (mc.trials && p90(c[0]) !== null ? '; MC 90 % ' + num(p90(c[0]), c[3]) : ''))));
    const fmtTol = (p) => (p.kind === 'radius' || p.kind === 'coating' ? num(p.tolerance * 100, 3) + ' %' : p.kind.startsWith('tilt') ? num(p.tolerance, 4) + '°' : p.kind === 'index' ? num(p.tolerance, 5) : p.kind === 'stress' ? num(p.tolerance, 3) + ' nm/cm' : num(p.tolerance, 4) + ' mm');
    const dm = (p, k) => { const a = p.metrics_plus && p.metrics_plus[k], b = p.metrics_minus && p.metrics_minus[k], n0 = nm[k]; if (![a, b, n0].every(Number.isFinite)) return '—'; return num(Math.abs(a - n0) > Math.abs(b - n0) ? a - n0 : b - n0, 4); };
    const extra = d.criterion === 'retardance_rms_deg' ? [['leak_mean', 'Δ leak']] : d.criterion === 'leak_mean' ? [['retardance_rms_deg', 'Δ ret. (°)']] : [['retardance_rms_deg', 'Δ ret. (°)'], ['leak_mean', 'Δ leak']];
    $('#tolTable').replaceChildren(h('p', { class: 'hint', style: 'margin-bottom:6px' }, 'Change of the criterion (' + C[1].toLowerCase() + us + ') for each tolerance applied alone, both signs; sorted by the worse sign' + (fall ? ' (a fall in transmission counts as worse)' : '') + '. The last columns give the larger change of the other polarization figures. Compensator: ' + (d.compensator === 'focus' ? 'refocus' : 'none') + ((d.compensators || []).length ? ' + re-optimised ' + d.compensators.map((c) => c.param + ' of surface ' + (c.row + 1) + ' (Monte Carlo moves ' + num(c.mean_move, 3) + ' ± ' + num(c.std_move, 3) + ', at most ' + num(c.max_move, 3) + ')').join(', ') : '') + '.'),
      h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Sensitivities' + (U ? ' (' + U + ')' : '')), h('thead', null, h('tr', null, ['Surface', 'Tolerance', '±', 'Δ +', 'Δ −', 'Worse', ...extra.map((x) => x[1])].map((x) => h('th', null, x)))),
        h('tbody', null, d.perturbations.slice(0, 60).map((p) => h('tr', null, h('td', { style: 'text-align:left' }, (p.row + 1) + (p.name ? ' ' + p.name : '')), h('td', null, TOL_KIND[p.kind] || p.kind), h('td', null, fmtTol(p)), h('td', null, num(p.delta_plus, 4)), h('td', null, num(p.delta_minus, 4)), h('td', null, h('b', null, num(p.worst, 4))), ...extra.map((x) => h('td', null, dm(p, x[0])))))))));
    const cv = $('#tolHist');
    if (!mc.values.length) { clearChart('tolHist', 'No Monte Carlo trials'); return; }
    const { g, w, h: hh } = fitCanvas(cv), vals = mc.values, lo = Math.min(...vals, d.nominal), hi = Math.max(...vals), nb = Math.max(8, Math.min(30, Math.round(Math.sqrt(vals.length) * 2))), bw = (hi - lo) / nb || 1;
    const bins = new Array(nb).fill(0); for (const v of vals) bins[Math.min(nb - 1, Math.floor((v - lo) / bw))]++;
    const ml = 40, mb = 34, mt = 14, mxb = Math.max(...bins), X = (v) => ml + (v - lo) / (hi - lo || 1) * (w - ml - 14), Y = (c) => hh - mb - c / mxb * (hh - mb - mt);
    g.fillStyle = css('--accent'); bins.forEach((c, i) => { const x0 = X(lo + i * bw), x1 = X(lo + (i + 1) * bw); g.fillRect(x0 + 1, Y(c), Math.max(1, x1 - x0 - 2), hh - mb - Y(c)); });
    const vline = (v, col, lab) => { g.strokeStyle = col; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(X(v), mt); g.lineTo(X(v), hh - mb); g.stroke(); g.setLineDash([]); g.fillStyle = col; g.font = '11px ' + css('--body'); g.textAlign = 'center'; g.fillText(lab, X(v), mt - 3); };
    vline(d.nominal, css('--ink2'), 'nominal'); if (fall) vline((ms.transmission_mean || {}).p10, css('--pick'), '10 %'); else vline(mc.p90, css('--pick'), '90 %');
    g.fillStyle = css('--mute'); g.font = '11px ' + css('--body'); g.textAlign = 'left'; g.fillText(num(lo, 3), ml, hh - mb + 14); g.textAlign = 'right'; g.fillText(num(hi, 3) + (U ? ' ' + U : ''), w - 14, hh - mb + 14);
    g.textAlign = 'center'; g.fillText(C[1] + (U ? ' (' + U + ')' : '') + ', ' + vals.length + ' trials, ' + mc.distribution, (ml + w) / 2, hh - 6);
  }
  refreshers.tol = () => { renderTolForm(); drawTol(); drawTolCost(); };

  // ───────── shell: menus, example gallery, command palette, resizable splits, shortcuts ─────────
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  const MOD = IS_MAC ? '⌘' : 'Ctrl';
  const ICON = {
    file: 'M4 1.8h5.2L12.6 5v9.2H4z M9 1.8V5h3.6', open: 'M1.8 4.2h4.4l1.4 1.6h6.6v8H1.8z', save: 'M2.4 2.4h9l2.2 2.2v9H2.4z M5 2.4v3.4h5V2.4 M5 13.6V9.4h6v4.2',
    zmx: 'M8 2v8 M4.8 6.8 8 10l3.2-3.2 M2.6 13.4h10.8', exp: 'M8 10V2 M4.8 5.2 8 2l3.2 3.2 M2.6 13.4h10.8', cad: 'M8 1.8 13.4 5v6L8 14.2 2.6 11V5z M2.6 5 8 8.2 13.4 5 M8 8.2v6',
    draw: 'M2.4 13.6h11.2 M3.6 11 10.8 3.8l1.4 1.4L5 12.4H3.6z', report: 'M3.4 1.8h9.2v12.4H3.4z M5.6 5h4.8 M5.6 7.6h4.8 M5.6 10.2h3', hist: 'M8 3.2A4.8 4.8 0 1 1 3.4 6.6 M3 2.6v3.6h3.6 M8 5.4V8l1.8 1.4',
    share: 'M10.8 4.4 5.2 7.4 M5.2 8.6l5.6 3 M12.2 4.2a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z M5.6 8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z M12.2 11.8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z',
    help: 'M8 14.4A6.4 6.4 0 1 0 8 1.6a6.4 6.4 0 0 0 0 12.8z M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.6.3-.8.7-.8 1.3', new: 'M8 3v10 M3 8h10',
    sun: 'M8 10.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z M8 1.2v1.6 M8 13.2v1.6 M1.2 8h1.6 M13.2 8h1.6 M3.2 3.2l1.1 1.1 M11.7 11.7l1.1 1.1 M12.8 3.2l-1.1 1.1 M4.3 11.7l-1.1 1.1',
    moon: 'M13.4 9.6A5.6 5.6 0 0 1 6.4 2.6a5.6 5.6 0 1 0 7 7z', auto: 'M8 14.4A6.4 6.4 0 1 0 8 1.6z M8 1.6a6.4 6.4 0 0 1 0 12.8',
    tab: 'M2 3.4h12v9.2H2z M2 6h12', view: 'M1.6 8S4 3.6 8 3.6 14.4 8 14.4 8 12 12.4 8 12.4 1.6 8 1.6 8z M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', ex: 'M8 14.4A6.4 6.4 0 1 0 8 1.6a6.4 6.4 0 0 0 0 12.8z M3 6.2c3 1.6 7 1.6 10 0',
    search: 'M7 11.6a4.6 4.6 0 1 0 0-9.2 4.6 4.6 0 0 0 0 9.2z M10.4 10.4 14 14',
    cmd: 'M8 1.8v2.4M8 11.8v2.4M1.8 8h2.4M11.8 8h2.4M3.6 3.6l1.7 1.7M10.7 10.7l1.7 1.7M12.4 3.6l-1.7 1.7M5.3 10.7l-1.7 1.7', undo: 'M5.4 6.4H10a3 3 0 0 1 0 6H6 M7.6 3.8 5 6.4 7.6 9', redo: 'M10.6 6.4H6a3 3 0 0 0 0 6h4 M8.4 3.8 11 6.4 8.4 9', gear: 'M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z M8 1.6v2 M8 12.4v2 M1.6 8h2 M12.4 8h2 M3.5 3.5l1.4 1.4 M11.1 11.1l1.4 1.4 M12.5 3.5l-1.4 1.4 M4.9 11.1l-1.4 1.4',
  };
  function svgIcon(k) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.5'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICON[k] || ICON.tab); s.append(p); return s;
  }
  // one floating layer at a time: a menu, the gallery or the palette
  const shell = { layer: null, anchor: null };
  function closeLayer() {
    if (!shell.layer) return;
    shell.layer.remove(); shell.layer = null;
    if (shell.anchor) { shell.anchor.setAttribute('aria-expanded', 'false'); shell.anchor = null; }
  }
  function openLayer(el, anchor, align) {
    closeLayer();
    document.body.append(el); shell.layer = el; shell.anchor = anchor || null;
    if (anchor) {
      anchor.setAttribute('aria-expanded', 'true');
      const r = anchor.getBoundingClientRect(), w = el.offsetWidth;
      const left = align === 'center' ? Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) : Math.max(8, Math.min(innerWidth - w - 8, r.right - w));
      el.style.left = left + 'px'; el.style.top = (r.bottom + 6) + 'px';
    }
  }
  document.addEventListener('pointerdown', (e) => { if (shell.layer && !shell.layer.contains(e.target) && !(shell.anchor && shell.anchor.contains(e.target))) closeLayer(); }, true);
  function menuKeys(el) {
    // arrow keys move through the items; Enter runs one; Escape closes
    el.addEventListener('keydown', (e) => {
      const items = [...el.querySelectorAll('.mi')]; const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const j = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length; items[j].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); const a = shell.anchor; closeLayer(); if (a) a.focus(); }
    });
  }
  const FILE_ITEMS = [['new', 'New design', 'new'], ['open', 'Open…', 'open', 'O'], ['save', 'Save', 'save', 'S'], '-', ['zmx', 'Import Zemax (.zmx)…', 'zmx'], ['export', 'Export for Python/CLI (.json)', 'exp'], ['cad', 'Export CAD (STEP, STL, 3MF, OBJ)…', 'cad'], ['zmxout', 'Export Zemax (.zmx)', 'zmx'], ['release', 'Release package (.zip)…', 'exp'], '-',
    ['draw', 'Element drawings', 'draw'], ['report', 'Design report…', 'report'], ['versions', 'Version history…', 'hist'], ['share', 'Share this design…', 'share'], ['openshared', 'Open a shared design…', 'open'], ['recent', 'Recent designs…', 'hist'], '-', ['tutorials', 'Workflow tutorials', 'help'], ['reference', 'Technical reference', 'help'], ['help', 'Help and getting started', 'help'], ['keys', 'Keyboard shortcuts…', 'gear'], ['units', 'Units and number format…', 'gear'], ['a11y', 'Accessibility…', 'gear']];
  function openFileMenu() {
    const btn = $('#fileBtn');
    if (shell.anchor === btn) { closeLayer(); return; }
    const m = h('div', { class: 'menu', role: 'menu', 'aria-label': 'File' }, FILE_ITEMS.map((it) => it === '-' ? h('div', { class: 'msep', role: 'separator' }) :
      h('button', { class: 'mi', role: 'menuitem', type: 'button', onclick: () => { closeLayer(); fileAction(it[0]); } }, svgIcon(it[2]), it[1], hkKeyOf(it[0] === 'help' || it[0] === 'keys' ? it[0] : 'file.' + it[0]) ? h('kbd', null, hkKeyOf(it[0] === 'help' || it[0] === 'keys' ? it[0] : 'file.' + it[0])) : null)));
    menuKeys(m); openLayer(m, btn, 'right'); m.querySelector('.mi').focus();
  }
  const TAB_NAME = () => Object.fromEntries(TABS.map(([id, l]) => [id, l]));
  function exampleGroups() {
    const g = {};
    for (const [nm, ex] of Object.entries(EXAMPLES)) { const t = (ex.show && ex.show.tab) || 'lens'; (g[t] = g[t] || []).push(nm); }
    const order = TABS.map(([id]) => id).filter((id) => g[id]);
    return order.map((id) => [id, g[id]]);
  }
  function exampleTip(nm) {
    const ex = EXAMPLES[nm], s = ex.show;
    if (s && s.tip) return s.tip.replace(/^[^:]{0,40}:\s*/, '');
    const rows = ex.rows || [], mats = [...new Set(rows.map((r) => r.material).filter((m) => m && !/^Air$/i.test(m) && !/^Glass n=/.test(m)))];
    const mir = rows.some((r) => r.mirror), wl = ex.wls && ex.wls.length > 1 ? ex.wls.length + ' wavelengths' : (ex.wl || 550) + ' nm';
    return rows.length + ' surfaces' + (mats.length ? ' in ' + mats.slice(0, 3).join(', ') + (mats.length > 3 ? ' and more' : '') : '') + (mir ? ', with a mirror' : '') + ', ' + wl + '.';
  }
  function loadExampleUI(nm) {
    closeLayer();
    recentKeep(); loadExample(nm, true); resetViews(); save(); setClean(); histRecord(true); renderCfgBar(); showExample(EXAMPLES[nm].show, nm);
  }
  function openGallery() {
    const btn = $('#exBtn');
    if (shell.anchor === btn) { closeLayer(); return; }
    const names = TAB_NAME();
    const q = h('input', { type: 'search', placeholder: 'Filter ' + Object.keys(EXAMPLES).length + ' examples: try “prism”, “MTF”, “grating”…', 'aria-label': 'Filter examples' });
    const body = h('div', { class: 'gbody' });
    const render = () => {
      const t = q.value.trim().toLowerCase(), out = [];
      for (const [tab, list] of exampleGroups()) {
        const hits = list.filter((nm) => !t || (nm + ' ' + exampleTip(nm) + ' ' + names[tab]).toLowerCase().includes(t));
        if (!hits.length) continue;
        out.push(h('div', { class: 'gh' }, 'Opens on ' + names[tab]), h('div', { class: 'gg' }, hits.map((nm) => h('button', { class: 'card' + (state.name === nm ? ' cur' : ''), type: 'button', title: (EXAMPLES[nm].show && EXAMPLES[nm].show.tip) || nm, onclick: () => loadExampleUI(nm) }, h('b', null, nm), h('span', null, exampleTip(nm))))));
      }
      body.replaceChildren(...(out.length ? out : [h('p', { class: 'hint', style: 'padding:18px 2px' }, 'No example mentions “' + q.value + '”.')]));
    };
    q.addEventListener('input', render);
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeLayer(); btn.focus(); }
      if (e.key === 'Enter') { const c = body.querySelector('.card'); if (c) c.click(); }
      if (e.key === 'ArrowDown') { e.preventDefault(); const c = body.querySelector('.card'); if (c) c.focus(); }
    });
    const gal = h('div', { class: 'gal', role: 'dialog', 'aria-label': 'Examples' }, h('div', { class: 'gtop' }, q, h('span', { class: 'hint' }, 'Loading replaces the current design (undo brings it back)')), body);
    gal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeLayer(); btn.focus(); return; }
      if (!/^Arrow/.test(e.key) || e.target === q) return;
      const cards = [...body.querySelectorAll('.card')], i = cards.indexOf(document.activeElement); if (i < 0) return;
      e.preventDefault();
      const cols = Math.max(1, Math.round(body.querySelector('.gg').offsetWidth / 258));
      const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowDown' ? i + cols : i - cols;
      if (j < 0 && e.key === 'ArrowUp') { q.focus(); return; }
      if (cards[Math.max(0, Math.min(cards.length - 1, j))]) cards[Math.max(0, Math.min(cards.length - 1, j))].focus();
    });
    render(); openLayer(gal, btn, 'center'); q.focus();
  }

  // theme: follows the system unless set; the button cycles system → light → dark
  const THEMES = [['auto', 'Theme: follows the system', 'auto'], ['light', 'Theme: light', 'sun'], ['dark', 'Theme: dark', 'moon'], ['contrast', 'Theme: high contrast', 'moon']];
  function themeGet() { try { return localStorage.getItem('polartrace.theme') || 'auto'; } catch (e) { return 'auto'; } }
  function themeSet(t) {
    try { localStorage.setItem('polartrace.theme', t); } catch (e) { /* storage unavailable */ }
    if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
    const th = THEMES.find((x) => x[0] === t) || THEMES[0], b = $('#themeBtn');
    if (b) { b.replaceChildren(svgIcon(th[2])); b.title = th[1] + ' (click to change)'; b.setAttribute('aria-label', th[1]); }
    // canvases read their colours on draw: redraw happens through the data-theme observer, or now for 'auto'
    if (t === 'auto' && refreshers[active]) requestAnimationFrame(() => { if (state) refreshers[active](); });
  }
  themeSet(themeGet());

  // ── command palette ──
  function paletteCommands() {
    const cmds = [], tn = TAB_NAME();
    // other words people use for a tab, so "spot diagram" or "stray light" finds it
    const TAB_WORDS = { lens: 'prescription surfaces radius thickness', spots: 'spot diagram footprint', rays: 'source fields wavelengths pupil', ana: 'mtf psf seidel aberrations fans wavefront', opt: 'optimise optimization merit', tol: 'tolerancing monte carlo sensitivity yield', coat: 'thin film layers ar', grat: 'diffraction rcwa', pol: 'jones mueller retardance waveplate', ghost: 'stray light flare scatter', env: 'temperature thermal laser athermal', spec: 'requirements specifications metrics', mat: 'glass catalogue index dispersion', script: 'notebook javascript', board: 'pins compare', elem: 'element designer cad housing drawing barrel', verify: 'conformance checks' };
    for (const [gname, ids] of TAB_GROUPS) for (const id of ids) cmds.push({ t: tn[id], k: 'Go to tab', g: gname, icon: 'tab', kw: TAB_WORDS[id], key: hkKeyOf('tab.' + id), run: () => showTab(id) });
    for (const [v, l] of VIEWS) cmds.push({ t: l, k: 'Polarization view', icon: 'view', run: () => { pol.view = v; showTab('pol'); if (refreshers.pol) refreshers.pol(); drawPol(); } });
    for (const [v, l] of ANA_VIEWS) cmds.push({ t: l, k: 'Analysis view', icon: 'view', run: () => { ana.view = v; showTab('ana'); computeAna(false); } });
    for (const it of FILE_ITEMS) if (it !== '-') cmds.push({ t: it[1].replace(/…$/, ''), k: 'File', icon: it[2], key: hkKeyOf(it[0] === 'help' || it[0] === 'keys' ? it[0] : 'file.' + it[0]), run: () => fileAction(it[0]) });
    cmds.push({ t: 'Design assistant: start or review a design', k: 'Tool', icon: 'cmd', run: () => showAssistant() });
    cmds.push({ t: 'Rename the design', k: 'Design', icon: 'draw', run: () => renameDesign() });
    cmds.push({ t: 'Undo', k: 'Edit', icon: 'undo', key: hkKeyOf('undo'), run: () => histGo(-1) }, { t: 'Redo', k: 'Edit', icon: 'redo', key: hkKeyOf('redo'), run: () => histGo(1) });
    for (const e of recentCache) cmds.push({ t: e.name + (e.file ? ' (' + e.file + ')' : ''), k: 'Recent design', icon: 'hist', sub: ago(e.time), run: () => recentOpen(e) });
    cmds.push({ t: 'Accessibility: high contrast, reduced motion', k: 'Settings', icon: 'gear', run: () => showA11y() });
    cmds.push({ t: 'Units: millimetres or inches, decimal point or comma', k: 'Settings', icon: 'gear', run: () => showUnits() });
    cmds.push({ t: 'Keyboard shortcuts: view and change', k: 'Settings', icon: 'gear', key: hkKeyOf('keys'), run: () => showKeys() });
    for (const c of HK || []) if (c.scope !== 'global' && c.scope === active) cmds.push({ t: c.label, k: HK_SCOPES[c.scope], icon: 'view', key: c.keys[0] ? hkLabel(c.keys[0]) : null, run: c.run });
    for (const [t, l, ic] of THEMES) cmds.push({ t: l.replace('Theme: ', 'Theme ').replace('follows the system', 'from the system'), k: 'Appearance', icon: ic, run: () => themeSet(t) });
    cmds.push({ t: 'Engine and parallel runs', k: 'Settings', icon: 'gear', run: () => showParallelDialog() });
    cmds.push({ t: 'Reset panel widths', k: 'Layout', icon: 'tab', run: () => { splitReset(); toast('Panel widths reset'); } });
    cmds.push({ t: 'Welcome and getting started', k: 'Help', icon: 'help', run: () => showWelcome() });
    for (const nm of Object.keys(EXAMPLES)) cmds.push({ t: nm, k: 'Example', icon: 'ex', sub: exampleTip(nm), run: () => loadExampleUI(nm) });
    return cmds;
  }
  // match: a contiguous run scores far above scattered letters; gaps cost, word starts earn
  function fuzzy(q, s) {
    q = q.toLowerCase().trim(); if (!q) return { score: 0, hits: [] };
    const a = s.toLowerCase(), at = a.indexOf(q);
    if (at >= 0) {
      const ws = at === 0 || /[\s(:/→,-]/.test(a[at - 1]);
      return { score: 100 + (ws ? 20 : 0) - at * 0.3 - a.length * 0.02, hits: [...Array(q.length).keys()].map((k) => at + k) };
    }
    // every word of the query must start a word (or run on) in the text, in order
    let i = 0, score = 40, last = -2; const hits = [];
    for (const ch of q) {
      if (ch === ' ') { last = -2; continue; }
      const j = a.indexOf(ch, i); if (j < 0) return null;
      const ws = j === 0 || /[\s(:/→,-]/.test(a[j - 1]);
      if (j === last + 1) score += 3; else if (ws) score += 1; else score -= 4 + Math.min(6, j - i);
      hits.push(j); last = j; i = j + 1;
    }
    return score > 30 ? { score: score - a.length * 0.02, hits } : null;
  }
  // fallback: every word of the query starts (by up to its first four letters) some word of the text, in any order
  function wordMatch(q, s) {
    const words = s.toLowerCase().split(/[^a-z0-9µ]+/).filter(Boolean);
    const qs = q.toLowerCase().split(/[^a-z0-9µ]+/).filter((w) => w.length >= 2);
    if (!qs.length) return null;
    for (const w of qs) { const stem = w.slice(0, Math.max(3, Math.min(4, w.length))); if (!words.some((x) => x.startsWith(stem))) return null; }
    return { score: 30 + qs.length };
  }
  function markText(s, hits) {
    if (!hits.length) return [s];
    const out = []; let cur = '', on = false; const set = new Set(hits);
    for (let i = 0; i < s.length; i++) { const m = set.has(i); if (m !== on) { if (cur) out.push(on ? h('mark', null, cur) : cur); cur = ''; on = m; } cur += s[i]; }
    if (cur) out.push(on ? h('mark', null, cur) : cur);
    return out;
  }
  const RECENT_KEY = 'polartrace.recentCmds';
  function openPalette(initial) {
    if (shell.layer && shell.layer.classList.contains('cmdp')) { closeLayer(); return; }
    const all = paletteCommands();
    let recent = []; try { recent = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch (e) { /* storage unavailable */ }
    const input = h('input', { type: 'text', placeholder: 'Jump to a tab or view, load an example, run a command…', 'aria-label': 'Command', autocomplete: 'off', spellcheck: 'false' });
    const res = h('div', { class: 'res', role: 'listbox' });
    let list = [], act = 0;
    const run = (c) => {
      closeLayer();
      try { recent = [c.k + '|' + c.t].concat(recent.filter((x) => x !== c.k + '|' + c.t)).slice(0, 6); localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch (e) { /* storage unavailable */ }
      c.run();
    };
    const render = () => {
      const q = input.value.trim();
      if (!q) {
        const rc = recent.map((r) => all.find((c) => c.k + '|' + c.t === r)).filter(Boolean);
        list = rc.concat(all.filter((c) => c.k === 'Go to tab' && !rc.includes(c))).map((c) => ({ c, hits: [] }));
      } else {
        list = all.map((c) => { const f = fuzzy(q, c.t); const f2 = f ? null : fuzzy(q, c.k + ' ' + c.t) || (c.sub ? fuzzy(q, c.sub) : null) || wordMatch(q, c.t + ' ' + (c.kw || '') + ' ' + c.k) || (c.sub ? wordMatch(q, c.sub) : null); return f ? { c, hits: f.hits, s: f.score + (c.k === 'Go to tab' ? 8 : c.k === 'Example' ? -2 : 0) } : f2 ? { c, hits: [], s: f2.score - 25 } : null; })
          .filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 60);
      }
      act = Math.min(act, Math.max(0, list.length - 1));
      res.replaceChildren(...(list.length ? list.map((x, i) => {
        const el = h('div', { class: 'it' + (i === act ? ' act' : ''), role: 'option', 'aria-selected': i === act ? 'true' : 'false', onclick: () => run(x.c), onmousemove: () => { if (act !== i) { act = i; paint(); } } },
          svgIcon(x.c.icon), h('span', { class: 't' }, ...markText(x.c.t, x.hits)), x.c.sub && q ? h('span', { class: 'sub' }, x.c.sub) : null,
          h('span', { class: 'k' }, !q && recent.includes(x.c.k + '|' + x.c.t) ? 'Recent' : x.c.g ? x.c.k + ', ' + x.c.g : x.c.k), x.c.key ? h('kbd', null, x.c.key) : null);
        return el;
      }) : [h('div', { class: 'empty' }, 'Nothing matches “' + q + '”. Try a tab name, a view (MTF, Poincaré, ghosts) or an example.')]));
    };
    const paint = () => { [...res.children].forEach((el, i) => { el.classList.toggle('act', i === act); el.setAttribute('aria-selected', i === act ? 'true' : 'false'); }); const a = res.children[act]; if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' }); };
    input.addEventListener('input', () => { act = 0; render(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); act = Math.min(list.length - 1, act + 1); paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); act = Math.max(0, act - 1); paint(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (list[act]) run(list[act].c); }
      else if (e.key === 'Escape') { e.preventDefault(); closeLayer(); }
    });
    const ov = h('div', { class: 'cmdp', role: 'dialog', 'aria-label': 'Command palette', onclick: (e) => { if (e.target === ov) closeLayer(); } },
      h('div', { class: 'box' }, h('div', { class: 'qrow' }, svgIcon('search'), input), res,
        h('div', { class: 'foot' }, h('span', null, h('kbd', null, '↑'), ' ', h('kbd', null, '↓'), ' move'), h('span', null, h('kbd', null, 'Enter'), ' run'), h('span', null, h('kbd', null, 'Esc'), ' close'), h('span', { class: 'spacer' }), h('span', null, all.length + ' commands'))));
    openLayer(ov);
    if (initial) input.value = initial;
    render(); input.focus();
  }

  // ── resizable splits: drag the gutter between the picture and the editor ──
  const SPLIT_KEY = 'polartrace.splits';
  function splitLoad() { try { return JSON.parse(localStorage.getItem(SPLIT_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function splitReset() { try { localStorage.removeItem(SPLIT_KEY); } catch (e) { /* storage unavailable */ } for (const s of document.querySelectorAll('section.split')) s.style.removeProperty('--split'); if (refreshers[active]) refreshers[active](); }
  function initSplits() {
    const saved = splitLoad();
    for (const sec of document.querySelectorAll('section.split')) {
      const kids = [...sec.children]; if (kids.length !== 2) continue;
      const g = h('div', { class: 'gutter', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize panels (drag; double-click to reset)', tabindex: '0', title: 'Drag to resize, double-click to reset' });
      sec.insertBefore(g, kids[1]);
      if (saved[sec.id]) sec.style.setProperty('--split', saved[sec.id] + 'fr');
      const apply = (fr) => { fr = Math.max(0.6, Math.min(6, fr)); sec.style.setProperty('--split', fr.toFixed(3) + 'fr'); return fr; };
      const store = (fr) => { const s = splitLoad(); s[sec.id] = fr; try { localStorage.setItem(SPLIT_KEY, JSON.stringify(s)); } catch (e) { /* storage unavailable */ } };
      let drag = null;
      g.addEventListener('pointerdown', (e) => { e.preventDefault(); g.setPointerCapture(e.pointerId); g.classList.add('drag'); const r = sec.getBoundingClientRect(); drag = { left: r.left + 14, width: r.width - 28 - 12 }; });
      g.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const x = e.clientX - drag.left, right = drag.width - x; if (right < 280 || x < 260) return;
        // left column is fr; right column has min 320 and grows as 1fr: ratio of widths
        drag.fr = apply(x / right);
        if (refreshers[active]) { cancelAnimationFrame(drag.raf); drag.raf = requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); }
      });
      const end = () => { if (!drag) return; g.classList.remove('drag'); if (drag.fr) store(drag.fr); drag = null; window.dispatchEvent(new Event('resize')); };
      g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
      g.addEventListener('dblclick', () => { sec.style.removeProperty('--split'); const s = splitLoad(); delete s[sec.id]; try { localStorage.setItem(SPLIT_KEY, JSON.stringify(s)); } catch (e) { /* storage unavailable */ } window.dispatchEvent(new Event('resize')); });
      g.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const cur = parseFloat(getComputedStyle(sec).getPropertyValue('--split')) || (sec.classList.contains('rays') ? 2.4 : 1.55);
        store(apply(cur * (e.key === 'ArrowRight' ? 1.08 : 1 / 1.08))); window.dispatchEvent(new Event('resize'));
      });
    }
  }

  // ── number fields: ↑/↓ nudge the last digit typed (Shift ×10, Alt ÷10) ──
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.ctrlKey || e.metaKey) return;
    if (!t || t.tagName !== 'INPUT' || t.type !== 'text' || t.inputMode !== 'decimal' || !t.closest('label.f, td')) return;
    const m = /^\s*(-?)(\d*)(?:[.,](\d*))?(?:e([+-]?\d+))?\s*$/i.exec(t.value);
    if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) return;
    e.preventDefault();
    const dec = m[3] !== undefined ? m[3].length : 0, ex = m[4] ? +m[4] : 0;
    let step = Math.pow(10, ex - dec); if (e.shiftKey) step *= 10; if (e.altKey) step /= 10;
    const v = parseLoc(t.value) + (e.key === 'ArrowUp' ? step : -step), nd = Math.max(0, dec - ex + (e.altKey ? 1 : 0));
    t.value = locNum(m[4] ? v.toExponential(Math.max(0, dec + (e.altKey ? 1 : 0))) : v.toFixed(Math.min(12, nd)));
    t.classList.add('nudged'); clearTimeout(t._nt); t._nt = setTimeout(() => t.classList.remove('nudged'), 450);
    // apply after a short pause so holding the key does not trace on every step
    clearTimeout(t._nc); t._nc = setTimeout(() => t.dispatchEvent(new Event('change', { bubbles: true })), 220);
  });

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
  /** colour for t in [0, 1] on the sequential ramp, or the diverging ramp for t in [−1, 1] */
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
    // colour bar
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
    hint: 'Figures of merit from WᵀW: condition number κ (√3 is the best a Stokes polarimeter can reach) and equally weighted variance. Optimising moves the angles (or retardances) from Halton starts by Nelder–Mead. The calibration demo simulates a dual-rotating-retarder instrument with small errors and recovers them from four reference samples.',
    defaults: () => ({ type: 'rotating_retarder', n: 4, ret: 132, ret2: 132, opt: true, show: 'scan', cal: null, calErr: null, scan: null }),
    seg: (s, rd) => select('', s.show, [['scan', 'Condition number against retardance'], ['states', 'Analyzer states on the sphere (S₁S₂ view)']], (x) => { s.show = x; rd(true); }, 'pm-show'),
    form: (s, re) => [
      select('Instrument', s.type, PM_TYPES, (x) => { s.type = x; s.n = x === 'drr' ? 36 : x === 'lcvr' ? 4 : 4; s.cal = null; re(); }, 'pm-type'),
      field('Measurements', s.n, (x) => { s.n = Math.max(s.type === 'drr' ? 16 : 4, Math.round(numOr(x, 4))); re(); }, { id: 'pm-n' }),
      s.type !== 'lcvr' ? field(s.type === 'drr' ? 'Retardance, first plate (°)' : 'Retardance (°)', s.ret, (x) => { s.ret = numOr(x, 132); re(); }, { id: 'pm-ret' }) : null,
      s.type === 'drr' ? field('Retardance, second plate (°)', s.ret2, (x) => { s.ret2 = numOr(x, 132); re(); }, { id: 'pm-ret2' }) : null,
      s.type !== 'drr' ? chk('Optimise the settings', s.opt, (v) => { s.opt = v; re(); }, 'pm-opt') : null,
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
      field('Ridge (index or catalogue name)', s.ridge, (x) => { s.ridge = String(x || 'N-BK7'); re(); }, { id: 'fb-ridge', text: true }),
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
        h('p', { class: 'hint', style: 'margin-top:6px' }, 'Centre (' + num(f.centre[0], 2) + ', ' + num(f.centre[1], 2) + ') mm, radius ' + num(f.radius, 2) + ' mm. Residual RMS ' + f.residual_rms.map((v) => fmtv(v, 4)).join(', ') + '°.'));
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
    hint: 'Every point is the chief ray of the current design traced at that angle of incidence (polarization ray tracing through coatings and crystals), normalised to m₀₀, and the ticked prescription values are fitted by Levenberg–Marquardt with 1σ uncertainties. The demo simulates noisy measurements of the design with each variable offset by the amount given, then fits them back. The normalised Mueller matrix of a lens near normal incidence carries little information; mirrors, crystals and oblique coatings are well determined.',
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
      select('Mount', s.mount, [['23.6', 'Aluminium (23.6 ppm/K)'], ['17.3', 'Stainless steel (17.3)'], ['8.6', 'Titanium (8.6)'], ['1.2', 'Invar (1.2)'], ['0', 'No expansion']], (x) => { s.mount = x; re(); }, 'th-mount'),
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
    ['distortion_pct', 'Distortion (worst field)', '%'], ['wavefront_rms_waves', 'RMS wavefront (first field)', 'waves'], ['strehl', 'Strehl (first field)', ''], ['retardance_max_deg', 'Peak retardance (first field)', '°'], ['diattenuation_max', 'Peak diattenuation (first field)', '']];
  const reqList = () => (Array.isArray(state.requirements) ? state.requirements : (state.requirements = []));
  const reqNeedsPol = () => reqList().some((r) => r.metric === 'retardance_max_deg' || r.metric === 'diattenuation_max');
  const reqNeedsWave = () => reqList().some((r) => r.metric === 'wavefront_rms_waves' || r.metric === 'strehl');
  function metricsReq(extra) {
    const r = traceReq('metrics', { n: 7 }); delete r.wavelengths; r.polarization = reqNeedsPol(); r.wavefront = reqNeedsWave() || !!(extra && extra.wavefront);
    r.requirements = reqList().map((q) => { const o = { metric: q.metric, label: q.label || undefined }; if (q.op === 'range') { o.min = q.min; o.max = q.max; } else { o.op = q.op; o.value = q.value; if (q.op === '=') o.tol = q.tol || 0; } return o; });
    return Object.assign(r, extra || {});
  }
  function reqEditor(re) {
    const L = reqList(), rows = L.map((q, i) => {
      const upd = () => { save(); markDirty(); sbSpec(); re(); };
      const opSel = h('select', { id: 'rq-op-' + i, 'aria-label': 'Comparison' }, [['<=', '≤'], ['>=', '≥'], ['=', '= ±'], ['range', 'between']].map(([v, t]) => { const o = h('option', { value: v }, t); if (q.op === v) o.selected = true; return o; }));
      opSel.addEventListener('change', () => { q.op = opSel.value; if (q.op === 'range' && typeof q.min !== 'number') { q.min = q.value; q.max = q.value; } upd(); });
      const mSel = h('select', { id: 'rq-m-' + i, 'aria-label': 'Metric' }, MET_CAT.map(([v, t]) => { const o = h('option', { value: v }, t); if (q.metric === v) o.selected = true; return o; }));
      mSel.addEventListener('change', () => { q.metric = mSel.value; upd(); });
      const nIn = (k, ph) => { const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'in', style: 'width:72px;min-height:30px;padding:3px 6px', value: typeof q[k] === 'number' ? String(q[k]) : '', placeholder: ph, 'aria-label': ph });
        inp.addEventListener('change', () => { const v = Number(inp.value); if (!Number.isFinite(v)) { toast('Enter a number'); return; } q[k] = v; upd(); }); return inp; };
      return h('tr', null, h('td', { style: 'text-align:left' }, mSel), h('td', null, opSel), h('td', null, q.op === 'range' ? [nIn('min', 'min'), ' … ', nIn('max', 'max')] : [nIn('value', 'value'), q.op === '=' ? [' ± ', nIn('tol', 'tol')] : null]),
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
    tiles: (s) => [tile('Met', s.res.passed + ' / ' + s.res.requirements.length, s.res.failed ? s.res.failed + ' failing' : 'all requirements met'), tile('EFL', fmtv(s.res.metrics.efl_mm, 3), 'mm'), tile('Worst RMS spot', fmtv(s.res.metrics.max_rms_spot_um, 2), 'µm'), tile('Strehl', fmtv(s.res.metrics.strehl, 3), 'first field')],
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
        s.res.changes.length ? stTable(['Row', 'Field', 'A', 'Current'], s.res.changes.slice(0, 200).map((c) => ['S' + (c.row + 1), c.field, f(c.a), f(c.b)])) : h('p', { class: 'hint' }, 'The prescriptions are identical.'));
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

  // ═════════ COMMENTS ON THE DESIGN ═════════
  const cmList = () => (Array.isArray(state.comments) ? state.comments : (state.comments = []));
  function cmTargets() {
    return [['Design', 'The whole design']].concat(state.rows.map((r, i) => ['S' + (i + 1), 'Surface ' + (i + 1) + (r.name ? ' · ' + r.name : '')]), TABS.filter(([t]) => t !== 'verify').map(([t, n]) => ['View: ' + n, 'The ' + n + ' view']));
  }
  function cmBadge() {
    const b = $('#cmBtn'); if (!b) return;
    const n = cmList().filter((c) => !c.resolved).length, k = b.querySelector('.cnt');
    if (k) k.textContent = n ? String(n) : '';
    b.title = n ? n + ' open comment' + (n > 1 ? 's' : '') : 'Comments';
  }
  function showComments(target) {
    const author = (() => { try { return localStorage.getItem('polartrace.author') || ''; } catch (e) { return ''; } })();
    let tgt = target || (active === 'lens' && lens.sel >= 0 ? 'S' + (lens.sel + 1) : 'View: ' + (TABS.find((t) => t[0] === active) || ['', 'Lens'])[1]);
    const list = h('div', { class: 'cmlist' });
    const render = () => {
      const L = cmList();
      list.replaceChildren(...(L.length ? L.map((c, i) => h('div', { class: 'cm' + (c.resolved ? ' done' : '') },
        h('div', { class: 'cmh' }, h('b', null, c.target), h('span', { class: 'hint' }, [c.author, c.time ? new Date(c.time).toLocaleString() : ''].filter(Boolean).join(' · ')),
          h('span', { style: 'flex:1' }),
          h('button', { class: 'btn sm', type: 'button', onclick: () => { c.resolved = !c.resolved; save(); markDirty(); render(); cmBadge(); } }, c.resolved ? 'Reopen' : 'Resolve'),
          h('button', { class: 'btn sm danger', type: 'button', 'aria-label': 'Delete comment', onclick: () => { L.splice(i, 1); save(); markDirty(); render(); cmBadge(); } }, '×')),
        h('p', null, c.text))) : [h('p', { class: 'hint' }, 'No comments yet. Comments are kept in the design: they travel with saved files and shared links and can be printed in the design report.')]));
    };
    const ta = h('textarea', { class: 'in', id: 'cm-text', rows: 3, placeholder: 'Write a comment…', style: 'width:100%;box-sizing:border-box' });
    const tsel = select('On', tgt, cmTargets(), (x) => { tgt = x; }, 'cm-target');
    const who = field('Your name', author, (v) => { try { localStorage.setItem('polartrace.author', String(v || '')); } catch (e) { /* storage unavailable */ } }, { text: true, id: 'cm-author' });
    const add = () => {
      const t = ta.value.trim(); if (!t) return;
      const a = (() => { try { return localStorage.getItem('polartrace.author') || ''; } catch (e) { return ''; } })();
      cmList().push({ id: Date.now().toString(36), target: tgt, text: t, author: a, time: new Date().toISOString(), resolved: false });
      ta.value = ''; save(); markDirty(); histRecord(); render(); cmBadge();
    };
    ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); add(); } });
    render();
    showDialog('Comments', [list, h('div', { class: 'form', style: 'margin-top:10px' }, tsel, who), ta, h('div', { class: 'acts', style: 'margin-top:8px;justify-content:flex-end' }, h('button', { class: 'btn pri', type: 'button', id: 'cm-add', onclick: add }, 'Add comment'))], 'cm-dlg');
    setTimeout(() => ta.focus(), 30);
  }

  // ═════════ NOTEBOOK (Script tab) ═════════
  // state.notebook = { cells: [{ kind: 'code' | 'text', src }], live }. All code cells run in order in one worker, so later cells see earlier variables.
  const NB_START = [
    { kind: 'text', src: '# Notebook\nCells run top to bottom in one scope. **Live** re-runs the whole notebook after every design edit. Use `pt.call`, `pt.req`, `print`, `table` and `plot` as in a script.' },
    { kind: 'code', src: 'const fo = pt.call(pt.req("first_order"));\nprint("EFL", fo.efl.toFixed(3), "mm");' },
    { kind: 'code', src: '// RMS spot against the image distance\nconst p = pt.design.prescription, k = p.rows.length - 2, t0 = p.rows[k].thickness;\nconst x = [], y = [];\nfor (let d = -2; d <= 2.0001; d += 0.1) {\n  const q = JSON.parse(JSON.stringify(p)); q.rows[k].thickness = t0 + d;\n  const s = pt.call(pt.req("spots", { prescription: q }));\n  x.push(+d.toFixed(3)); y.push(1000 * s.fields[0].rms);\n}\nplot({ x, xlabel: "Change of the image distance (mm)", series: [{ name: "RMS spot (µm)", y }] });' },
    { kind: 'text', src: 'Results update when the design changes if **Live** is on. **Export HTML** writes the notebook with its outputs as one page.' },
  ];
  const nb = { running: false, worker: null, out: {}, cur: -1, t0: 0, errCell: -1 };
  const nbState = () => { if (!state.notebook || !Array.isArray(state.notebook.cells)) state.notebook = { cells: clone(NB_START), live: false }; return state.notebook; };
  function nbMd(src) {
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const inl = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>');
    return src.split(/\n{2,}/).map((b) => {
      const lines = b.split('\n'), m = lines[0].match(/^(#{1,3})\s+(.*)$/);
      const rest = (m ? lines.slice(1) : lines).join('\n').trim();
      return (m ? '<h' + (m[1].length + 2) + '>' + inl(m[2]) + '</h' + (m[1].length + 2) + '>' : '') + (rest ? '<p>' + inl(rest).replace(/\n/g, '<br>') + '</p>' : '');
    }).join('');
  }
  function nbRun() {
    if (nb.running) { if (nb.worker) nb.worker.terminate(); nb.worker = null; nb.running = false; }
    const N = nbState(), d = traceReq('x', {}); delete d.cmd;
    const code = N.cells.map((c, k) => (c.kind === 'code' ? '__cell(' + k + ');\n' + c.src + '\n' : '')).join('');
    const glue = [
      'self.onmessage = function (e) {',
      '  var d = e.data, out = function (m) { self.postMessage(m); }, cp = function (x) { return JSON.parse(JSON.stringify(x)); };',
      '  var pt = { design: d.design,',
      '    call: function (r) { var o = self.PTEngineJS.call(cp(r)); if (o && typeof o.error === "string") throw new Error(o.error); return o; },',
      '    req: function (cmd, extra) { var b = cp(d.design); b.cmd = cmd; if (extra) for (var k in extra) b[k] = extra[k]; return b; },',
      '    setDesign: function (p) { out({ kind: "design", prescription: cp(p) }); }, progress: function () {} };',
      '  var fmt = function (x) { return typeof x === "string" ? x : typeof x === "number" ? String(x) : JSON.stringify(x, null, 1); };',
      '  var print = function () { out({ kind: "print", text: Array.prototype.map.call(arguments, fmt).join(" ") }); };',
      '  var table = function (rows, cols) { out({ kind: "table", rows: cp(rows), cols: cols || null }); };',
      '  var plot = function (spec) { out({ kind: "plot", spec: cp(spec) }); };',
      '  var __cell = function (k) { out({ kind: "cell", k: k }); };',
      '  var t0 = performance.now();',
      '  try { (new Function("pt", "print", "table", "plot", "__cell", "\\"use strict\\";\\n" + d.code))(pt, print, table, plot, __cell); out({ kind: "done", ms: performance.now() - t0 }); }',
      '  catch (x) { out({ kind: "error", text: String(x && x.message ? x.message : x) }); }',
      '};'].join('\n');
    let w;
    try { w = new Worker(URL.createObjectURL(new Blob([workerSource() + '\n' + glue], { type: 'text/javascript' }))); } catch (e) { toast('The notebook needs Web Workers: ' + e.message); return; }
    nb.worker = w; nb.running = true; nb.out = {}; nb.cur = -1; nb.errCell = -1; nb.t0 = performance.now();
    $('#scrStatus').textContent = 'running the notebook…';
    w.onmessage = (e) => {
      const m = e.data;
      if (m.kind === 'cell') { nb.cur = m.k; nb.out[m.k] = []; return; }
      if (m.kind === 'done' || m.kind === 'error') {
        if (m.kind === 'error') { nb.errCell = nb.cur; (nb.out[nb.cur] = nb.out[nb.cur] || []).push(m); }
        nb.running = false; w.terminate(); nb.worker = null; $('#scrStatus').textContent = m.kind === 'done' ? 'notebook ran in ' + (m.ms / 1000).toFixed(2) + ' s' : 'error in cell ' + (nb.cur + 1); renderNotebook(); return;
      }
      if (nb.cur >= 0) (nb.out[nb.cur] = nb.out[nb.cur] || []).push(m);
    };
    w.onerror = (e) => { e.preventDefault(); nb.running = false; nb.worker = null; (nb.out[nb.cur] = nb.out[nb.cur] || []).push({ kind: 'error', text: e.message || 'error' }); renderNotebook(); };
    w.postMessage({ code, design: d });
  }
  function nbOutputNodes(list, k) {
    const pal = stC(), nodes = [];
    (list || []).forEach((m, j) => {
      if (m.kind === 'print') nodes.push(h('pre', { class: 'nbo' }, m.text));
      else if (m.kind === 'error') nodes.push(h('pre', { class: 'nbo', style: 'color:var(--bad)' }, m.text));
      else if (m.kind === 'table') { const cols = m.cols || (m.rows.length && !Array.isArray(m.rows[0]) ? Object.keys(m.rows[0]) : (m.rows[0] || []).map((_, i) => String(i + 1))); nodes.push(stTable(cols, m.rows.slice(0, 500).map((r) => (Array.isArray(r) ? r : cols.map((c) => r[c])).map((v) => (typeof v === 'number' ? num(v, 6) : v === null || v === undefined ? '' : String(v)))))); }
      else if (m.kind === 'plot') { const cv = h('canvas', { 'aria-label': m.spec.ylabel || 'plot' }); nodes.push(h('div', { class: 'chartbox', style: 'height:240px' }, cv)); requestAnimationFrame(() => { try { lineChart(cv, { x: m.spec.x, xlabel: m.spec.xlabel || '', series: (m.spec.series || []).map((s, i) => ({ name: s.name || '', y: s.y, color: s.color || pal[i % pal.length] })) }); } catch (e) { /* bad plot */ } }); }
      else if (m.kind === 'design') nodes.push(h('button', { class: 'btn sm pri', type: 'button', id: 'nb-use-' + k + '-' + j, onclick: () => scriptUseDesign(m.prescription) }, 'Use this design'));
    });
    return nodes;
  }
  function renderNotebook() {
    const box = $('#nbBox'); if (!box) return;
    const N = nbState();
    const cells = N.cells.map((c, k) => {
      const tools = h('div', { class: 'nbt' },
        h('span', { class: 'hint' }, c.kind === 'code' ? '[' + (k + 1) + ']' : 'Text'),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Move up', disabled: k === 0 ? 'disabled' : null, onclick: () => { N.cells.splice(k - 1, 0, N.cells.splice(k, 1)[0]); save(); renderNotebook(); } }, '↑'),
        h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Move down', disabled: k === N.cells.length - 1 ? 'disabled' : null, onclick: () => { N.cells.splice(k + 1, 0, N.cells.splice(k, 1)[0]); save(); renderNotebook(); } }, '↓'),
        h('button', { class: 'btn sm danger', type: 'button', 'aria-label': 'Delete cell', onclick: () => { N.cells.splice(k, 1); save(); renderNotebook(); } }, '×'));
      if (c.kind === 'text' && !c.editing) {
        const div = h('div', { class: 'nbmd prose', ondblclick: () => { c.editing = true; renderNotebook(); } }); div.innerHTML = nbMd(c.src);
        return h('div', { class: 'nbc text' }, tools, div);
      }
      const ta = h('textarea', { class: 'in nbsrc', spellcheck: 'false', rows: Math.max(2, Math.min(18, c.src.split('\n').length + 1)), 'aria-label': 'Cell ' + (k + 1) }, c.src);
      ta.addEventListener('input', () => { c.src = ta.value; save(); markDirty(); });
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey || e.shiftKey) && e.key === 'Enter') { e.preventDefault(); if (c.kind === 'text') { c.editing = false; delete c.editing; renderNotebook(); } else nbRun(); }
        if (e.key === 'Tab') { e.preventDefault(); const s0 = ta.selectionStart; ta.value = ta.value.slice(0, s0) + '  ' + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = s0 + 2; c.src = ta.value; save(); }
      });
      if (c.kind === 'text') ta.addEventListener('blur', () => { delete c.editing; renderNotebook(); });
      return h('div', { class: 'nbc' + (nb.errCell === k ? ' err' : '') }, tools, ta, c.kind === 'code' ? h('div', { class: 'nbout' }, ...nbOutputNodes(nb.out[k], k)) : null);
    });
    box.replaceChildren(...cells,
      h('div', { class: 'acts', style: 'margin-top:6px' },
        h('button', { class: 'btn sm', type: 'button', id: 'nb-addc', onclick: () => { N.cells.push({ kind: 'code', src: '' }); save(); renderNotebook(); } }, '+ Code cell'),
        h('button', { class: 'btn sm', type: 'button', id: 'nb-addt', onclick: () => { N.cells.push({ kind: 'text', src: 'Notes', editing: true }); save(); renderNotebook(); } }, '+ Text cell')));
  }
  function nbExport() {
    const N = nbState(), esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const svgPlot = (sp) => {
      const W = 560, H = 240, ml = 50, mr = 10, mt = 10, mb = 34, x = sp.x || [], ser = sp.series || [], ys = ser.flatMap((s) => s.y).filter(Number.isFinite);
      if (!x.length || !ys.length) return '';
      const x0 = Math.min(...x), x1 = Math.max(...x), y0 = Math.min(...ys), y1 = Math.max(...ys) > y0 ? Math.max(...ys) : y0 + 1;
      const px = (v) => ml + (v - x0) / (x1 - x0 || 1) * (W - ml - mr), py = (v) => mt + (1 - (v - y0) / (y1 - y0)) * (H - mt - mb), pal = ['#2a6fdb', '#eb6834', '#1baf7a', '#eda100'];
      let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="max-width:100%;font:10px sans-serif"><rect x="' + ml + '" y="' + mt + '" width="' + (W - ml - mr) + '" height="' + (H - mt - mb) + '" fill="none" stroke="#ccc"/>';
      s += '<text x="' + (ml - 4) + '" y="' + (mt + 8) + '" text-anchor="end">' + +y1.toPrecision(4) + '</text><text x="' + (ml - 4) + '" y="' + (H - mb) + '" text-anchor="end">' + +y0.toPrecision(4) + '</text>';
      s += '<text x="' + ml + '" y="' + (H - mb + 14) + '">' + +x0.toPrecision(4) + '</text><text x="' + (W - mr) + '" y="' + (H - mb + 14) + '" text-anchor="end">' + +x1.toPrecision(4) + '</text><text x="' + (W / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(sp.xlabel || '') + '</text>';
      ser.forEach((q, i) => { const pts = x.map((v, k) => (Number.isFinite(q.y[k]) ? px(v).toFixed(1) + ',' + py(q.y[k]).toFixed(1) : null)).filter(Boolean).join(' '); s += '<polyline fill="none" stroke="' + pal[i % 4] + '" stroke-width="2" points="' + pts + '"/><text x="' + (ml + 8) + '" y="' + (mt + 14 + 12 * i) + '" fill="' + pal[i % 4] + '">' + esc(q.name || '') + '</text>'; });
      return s + '</svg>';
    };
    const outHtml = (list) => (list || []).map((m) => (m.kind === 'print' ? '<pre>' + esc(m.text) + '</pre>' : m.kind === 'error' ? '<pre class="err">' + esc(m.text) + '</pre>' : m.kind === 'plot' ? svgPlot(m.spec) : m.kind === 'table' ? (() => { const cols = m.cols || (m.rows.length && !Array.isArray(m.rows[0]) ? Object.keys(m.rows[0]) : []); return '<table><tr>' + cols.map((c) => '<th>' + esc(c) + '</th>').join('') + '</tr>' + m.rows.slice(0, 500).map((r) => '<tr>' + (Array.isArray(r) ? r : cols.map((c) => r[c])).map((v) => '<td>' + esc(typeof v === 'number' ? +v.toPrecision(6) : v === undefined || v === null ? '' : v) + '</td>').join('') + '</tr>').join('') + '</table>'; })() : '')).join('');
    const body = N.cells.map((c, k) => (c.kind === 'text' ? '<div class="md">' + nbMd(c.src) + '</div>' : '<div class="cell"><pre class="src">' + esc(c.src) + '</pre>' + outHtml(nb.out[k]) + '</div>')).join('\n');
    const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + esc((state.name || 'Design') + ' notebook') + '</title><style>body{font:14px/1.5 system-ui,sans-serif;max-width:860px;margin:24px auto;padding:0 20px;color:#16202c}pre{white-space:pre-wrap;font:12px ui-monospace,monospace;margin:4px 0}.src{background:#f3f5f8;border:1px solid #dde2e8;border-radius:6px;padding:8px}.err{color:#c62828}table{border-collapse:collapse;font-size:12px;margin:6px 0}td,th{border-bottom:1px solid #e2e6eb;padding:2px 8px;text-align:right}.cell{margin:14px 0}</style></head><body><h1>' + esc(state.name || 'Design') + ' · notebook</h1><p style="color:#6b7480">Polartrace, ' + new Date().toLocaleString() + '</p>' + body + '</body></html>';
    download(fileStem() + '_notebook.html', 'text/html', html);
  }
  // live re-run after design edits (only while the notebook is shown)
  function nbLive() { const N = state && state.notebook; if (!N || !N.live || active !== 'script' || scrMode() !== 'nb') return; clearTimeout(nbLive.t); nbLive.t = setTimeout(nbRun, 500); }
  const scrMode = () => (state && state.scriptMode === 'nb' ? 'nb' : 'script');

  // ═════════ BOARD: pinned views from any design, side by side ═════════
  // Each tile = a picture of a panel, the numbers shown with it, where it came from and a copy of the design.
  // Kept in this browser (IndexedDB, falling back to memory), apart from any design.
  const board = { tiles: [], loaded: false, filter: '', design: '', cmp: null };
  const BOARD_MAX = 60;
  const idb = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res) => {
      try {
        const r = indexedDB.open('polartrace', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('kv'); };
        r.onsuccess = () => res(r.result); r.onerror = () => res(null);
      } catch (e) { res(null); }
    }));
    const tx = async (mode, fn) => { const db = await open(); if (!db) return null; return new Promise((res) => { try { const t = db.transaction('kv', mode), s = t.objectStore('kv'), q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => res(null); } catch (e) { res(null); } }); };
    return { get: (k) => tx('readonly', (s) => s.get(k)), set: (k, v) => tx('readwrite', (s) => s.put(v, k)) };
  })();
  async function boardLoad() { if (board.loaded) return; board.loaded = true; const t = await idb.get('board'); if (Array.isArray(t)) board.tiles = t; boardBadge(); }
  function boardSave() { idb.set('board', board.tiles); boardBadge(); }
  function boardBadge() { const b = $('#tabbtn-board'); if (b) b.textContent = board.tiles.length ? 'Board ' + board.tiles.length : 'Board'; }
  function viewLabel(sec) {
    const tabName = (TABS.find((t) => t[0] === active) || ['', ''])[1];
    const sel = sec && sec.querySelector('h2 select');
    return sel && sel.selectedOptions[0] ? tabName + ' · ' + sel.selectedOptions[0].textContent : tabName;
  }
  async function pinPanel(p) {
    const cvs = [...p.querySelectorAll('canvas')].filter((c) => c.width > 20 && c.offsetParent !== null);
    if (!cvs.length) { toast(p.querySelector('table') ? 'The Board keeps pictures, and this view is a table: use its CSV button to keep the numbers' : 'Nothing to pin here yet'); return; }
    await boardLoad();
    const W = Math.max(...cvs.map((c) => c.width)), H = cvs.reduce((t, c) => t + c.height, 0), k = Math.min(1, 1400 / W), out = document.createElement('canvas');
    out.width = Math.round(W * k); out.height = Math.round(H * k);
    const g = out.getContext('2d'); g.fillStyle = css('--surf') || '#fff'; g.fillRect(0, 0, out.width, out.height);
    let y = 0; for (const c of cvs) { g.drawImage(c, 0, y, c.width * k, c.height * k); y += c.height * k; }
    let img = out.toDataURL('image/webp', 0.86); if (!img.startsWith('data:image/webp')) img = out.toDataURL('image/png');
    const sec = p.closest('section.tab'), stats = sec ? [...sec.querySelectorAll('.tiles .tile')].slice(0, 6).map((t) => [...t.children].map((c) => c.textContent.trim())) : [];
    const d = clone(state); delete d.versions;
    const hsel = [...p.querySelectorAll('h2 select')].map((x) => (x.selectedOptions[0] ? x.selectedOptions[0].textContent : '')).filter(Boolean);
    board.tiles.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), title: hsel.length ? hsel.join(' · ') : panelTitle(p), view: viewLabel(sec), tab: active, design: state.name || 'Untitled', time: new Date().toISOString(), img, w: out.width, h: out.height, stats, note: '', wide: false, snap: d });
    if (board.tiles.length > BOARD_MAX) board.tiles.length = BOARD_MAX;
    boardSave();
    toast('Pinned to the Board (' + board.tiles.length + ')');
  }
  function buildBoard() {
    return h('section', { class: 'tab', id: 'tab-board' },
      h('div', { class: 'boardbar' }, h('div', { class: 'acts', id: 'boardActs' }), h('span', { class: 'status', id: 'boardStatus' })),
      h('div', { class: 'boardgrid', id: 'boardGrid' }));
  }
  function boardShown() {
    const q = board.filter.trim().toLowerCase();
    return board.tiles.filter((t) => (!board.design || t.design === board.design) && (!q || (t.title + ' ' + t.view + ' ' + t.design + ' ' + t.note).toLowerCase().includes(q)));
  }
  async function renderBoard() {
    await boardLoad();
    const acts = $('#boardActs'), grid = $('#boardGrid'); if (!acts) return;
    const designs = [...new Set(board.tiles.map((t) => t.design))];
    const search = h('input', { type: 'search', class: 'in', id: 'board-q', placeholder: 'Filter by view, design or note', value: board.filter, style: 'min-width:220px' });
    search.addEventListener('input', () => { board.filter = search.value; drawBoardGrid(); });
    const picked = board.tiles.filter((t) => t.pick);
    acts.replaceChildren(
      search,
      select('', board.design, [['', 'All designs']].concat(designs.map((d) => [d, d])), (v) => { board.design = v; drawBoardGrid(); }, 'board-design'),
      h('button', { class: 'btn pri', type: 'button', id: 'board-cmp', disabled: picked.length >= 2 ? null : 'disabled', onclick: boardCompare }, picked.length >= 2 ? 'Compare ' + picked.length : 'Compare (tick 2 or more)'),
      h('button', { class: 'btn', type: 'button', id: 'board-export', disabled: board.tiles.length ? null : 'disabled', onclick: boardExport }, 'Export board'),
      h('button', { class: 'btn danger', type: 'button', id: 'board-clear', disabled: board.tiles.length ? null : 'disabled', onclick: () => { if (!confirm('Remove all ' + board.tiles.length + ' pinned views?')) return; board.tiles = []; boardSave(); renderBoard(); } }, 'Clear'));
    $('#boardStatus').textContent = board.tiles.length ? board.tiles.length + ' pinned · kept in this browser' : '';
    drawBoardGrid();
  }
  function drawBoardGrid() {
    const grid = $('#boardGrid'); if (!grid) return;
    const shown = boardShown();
    if (!board.tiles.length) {
      grid.replaceChildren(h('div', { class: 'boardempty' }, h('h3', null, 'Pin views here to compare them'),
        h('p', null, 'Press Pin in the header of any picture (spots, MTF, a pupil map, a thermal sweep…). Load other examples or versions and pin the same views; they collect here side by side, with their numbers and the design they came from.'),
        h('p', { class: 'hint' }, 'Tick two or more tiles and press Compare for a full-size side-by-side view. Open this design brings a tile’s design back. Export board writes one HTML page for a review.')));
      return;
    }
    let drag = null;
    grid.replaceChildren(...shown.map((t) => {
      const i = board.tiles.indexOf(t);
      const note = h('textarea', { class: 'in bnote', rows: 1, placeholder: 'Add a note…', 'aria-label': 'Note on ' + t.title }, t.note || '');
      note.addEventListener('change', () => { t.note = note.value; boardSave(); });
      const pick = h('input', { type: 'checkbox', 'aria-label': 'Compare this tile', title: 'Compare' }); pick.checked = !!t.pick;
      pick.addEventListener('change', () => { t.pick = pick.checked; boardSave(); renderBoard(); });
      const card = h('article', { class: 'btile' + (t.wide ? ' wide' : '') + (t.pick ? ' picked' : ''), draggable: 'true' },
        h('header', null, h('label', { class: 'bpick' }, pick), h('div', { class: 'bt' }, h('b', null, t.title), h('span', null, t.design + ' · ' + t.view)),
          h('button', { class: 'xb', type: 'button', title: t.wide ? 'Make narrow' : 'Make wide', 'aria-label': 'Toggle width', onclick: () => { t.wide = !t.wide; boardSave(); drawBoardGrid(); } }, t.wide ? '⇤' : '⇔'),
          h('button', { class: 'xb', type: 'button', title: 'Remove', 'aria-label': 'Remove tile', onclick: () => { board.tiles.splice(i, 1); boardSave(); renderBoard(); } }, '×')),
        h('button', { class: 'bimg', type: 'button', 'aria-label': 'Show ' + t.title + ' full size', onclick: () => boardZoom([t]) }, h('img', { src: t.img, alt: t.title + ', ' + t.design, loading: 'lazy' })),
        t.stats && t.stats.length ? h('div', { class: 'bstats' }, t.stats.slice(0, 4).map((s) => h('div', null, h('span', null, s[0]), h('b', null, s[1]), h('i', null, s[2] || '')))) : null,
        note,
        h('footer', null, h('span', { class: 'hint' }, new Date(t.time).toLocaleString()), h('span', { style: 'flex:1' }),
          h('button', { class: 'btn sm', type: 'button', onclick: () => boardOpen(t) }, 'Open this design')));
      card.addEventListener('dragstart', (e) => { drag = t; card.classList.add('drag'); try { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; } catch (x) { /* ignore */ } });
      card.addEventListener('dragend', () => { card.classList.remove('drag'); drag = null; });
      card.addEventListener('dragover', (e) => { if (drag && drag !== t) { e.preventDefault(); card.classList.add('over'); } });
      card.addEventListener('dragleave', () => card.classList.remove('over'));
      card.addEventListener('drop', (e) => { e.preventDefault(); card.classList.remove('over'); if (!drag || drag === t) return; const a = board.tiles.indexOf(drag); board.tiles.splice(a, 1); board.tiles.splice(board.tiles.indexOf(t), 0, drag); boardSave(); drawBoardGrid(); });
      return card;
    }));
  }
  function boardCompare() { const L = board.tiles.filter((t) => t.pick); if (L.length >= 2) boardZoom(L); }
  function boardZoom(L) {
    const labels = [];
    for (const t of L) for (const s of t.stats || []) if (!labels.includes(s[0])) labels.push(s[0]);
    const tbl = labels.length && L.length > 1 ? h('div', { class: 'rtable', style: 'margin-top:12px' }, h('table', null,
      h('thead', null, h('tr', null, h('th', { style: 'text-align:left' }, ''), L.map((t) => h('th', null, t.design + ' · ' + t.title)))),
      h('tbody', null, labels.map((lab) => h('tr', null, h('td', { style: 'text-align:left' }, lab), L.map((t) => { const s = (t.stats || []).find((x) => x[0] === lab); return h('td', null, s ? s[1] + (s[2] && s[2].length < 14 ? ' ' + s[2] : '') : '—'); })))))) : null;
    const old = document.getElementById('board-cmp-dlg'); if (old) old.remove();
    showDialog(L.length > 1 ? 'Compare ' + L.length + ' views' : L[0].title + ' · ' + L[0].design, [
      h('div', { class: 'bcmp', style: 'grid-template-columns:repeat(' + Math.min(L.length, 3) + ',minmax(0,1fr))' }, L.map((t) => h('figure', null, h('img', { src: t.img, alt: t.title }), h('figcaption', null, h('b', null, t.design), ' · ' + t.view + (t.note ? ' — ' + t.note : ''))))),
      tbl].filter(Boolean), 'board-cmp-dlg');
    const m = document.getElementById('board-cmp-dlg'); if (m) m.querySelector('.card').classList.add('wide');
  }
  function boardOpen(t) {
    if (!t.snap) { toast('This tile has no design copy'); return; }
    snapshot('Before opening a pinned design', true);
    const keep = state.versions, st = clone(t.snap); st.versions = keep;
    try { adopt(st, 'Opened “' + t.design + '” from the Board (the previous design is in the version history)'); showTab(t.tab && TABS.some((x) => x[0] === t.tab) ? t.tab : 'lens'); } catch (e) { toast('Could not open: ' + e.message); }
  }
  function boardExport() {
    const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const tiles = boardShown().map((t) => '<article' + (t.wide ? ' class="wide"' : '') + '><h3>' + esc(t.title) + '</h3><p class="m">' + esc(t.design) + ' · ' + esc(t.view) + ' · ' + esc(new Date(t.time).toLocaleString()) + '</p><img src="' + t.img + '" alt="' + esc(t.title) + '">'
      + (t.stats && t.stats.length ? '<dl>' + t.stats.map((s) => '<div><dt>' + esc(s[0]) + '</dt><dd>' + esc(s[1]) + ' <small>' + esc(s[2]) + '</small></dd></div>').join('') + '</dl>' : '') + (t.note ? '<p class="n">' + esc(t.note) + '</p>' : '') + '</article>').join('\n');
    const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Polartrace board</title><style>body{font:14px/1.5 system-ui,sans-serif;margin:24px;background:#f4f6f9;color:#16202c}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:16px}article{background:#fff;border:1px solid #dde2e8;border-radius:10px;padding:12px}article.wide{grid-column:span 2}h3{margin:0}.m{color:#6b7480;margin:2px 0 8px}img{width:100%;border-radius:6px;border:1px solid #e3e7ec}dl{display:flex;flex-wrap:wrap;gap:6px 18px;margin:8px 0 0}dt{color:#6b7480;font-size:12px}dd{margin:0;font-weight:600}small{font-weight:400;color:#6b7480}.n{margin:8px 0 0;font-style:italic}@media(max-width:900px){article.wide{grid-column:auto}}</style></head><body><h1>Polartrace board</h1><p style="color:#6b7480">' + boardShown().length + ' views · Polartrace · ' + new Date().toLocaleString() + '</p><main>' + tiles + '</main></body></html>';
    download('polartrace-board.html', 'text/html', html);
  }
  refreshers.board = () => renderBoard();

  // ═════════ ELEMENT DESIGNER: mechanical parts, CAD views, drawings ═════════
  // Each optical element (a glass between two surfaces, or a mirror and its substrate) becomes a solid of revolution
  // whose half-profile (r, z) is built from the two optical surfaces plus mechanical features: outer diameter, clear
  // apertures, flat or continued faces outside them, protective chamfers, mounting steps, a centre bore, and for mirrors
  // a substrate. Features live in state.rows[front].mech (only the values the user set), so they are saved, undone and shared.
  const el = { sel: 0, mode: 'glass', edges: true, section: false, ca: true, grid: true, ortho: false, asm: false, rays: true, explode: 0,
    cam: { yaw: -0.95, pitch: 0.42, dist: 80, tx: 0, ty: 0, tz: 0, fit: true }, measure: false, mpts: [], gl: null, cache: new Map(), drawSide: 'drawing' };
  const DENSITY = { 'N-BK7': 2.51, 'N-BK10': 2.39, 'N-K5': 2.59, 'N-BAK4': 3.05, 'N-BAK1': 3.19, 'N-SK2': 3.55, 'N-SK4': 3.54, 'N-SK16': 3.58, 'N-SSK8': 3.33, 'N-PK52A': 3.70, 'N-LAK9': 3.51, 'N-LAK12': 4.10, 'N-LAK22': 3.77,
    'N-LAF2': 4.30, 'N-LASF9': 4.44, 'N-F2': 3.61, 'F2': 3.60, 'N-SF2': 3.86, 'N-SF4': 3.15, 'N-SF5': 4.07, 'N-SF6': 5.18, 'N-SF8': 4.22, 'N-SF10': 4.28, 'N-SF11': 4.74, 'N-SF57': 3.53, 'N-KZFS4': 3.00, 'SF11': 4.74,
    'SIO2': 2.20, 'FUSED SILICA': 2.20, 'CAF2': 3.18, 'MGF2': 3.18, 'BAF2': 4.89, 'SAPPHIRE': 3.98, 'AL2O3': 3.98, 'ZNSE': 5.27, 'ZNS': 4.09, 'GE': 5.33, 'SI': 2.33, 'KBR': 2.75, 'ZERODUR': 2.53, 'ULE': 2.21, 'S-BSL7': 2.52, 'S-TIM2': 3.06, 'PMMA': 1.19, 'PC': 1.20 };
  const SUBSTRATES = [['zerodur', 'Zerodur', 2.53], ['silica', 'Fused silica', 2.20], ['bk7', 'N-BK7', 2.51], ['ule', 'ULE', 2.21], ['al6061', 'Aluminium 6061', 2.70], ['sic', 'Silicon carbide', 3.10]];
  const glassDensity = (name) => { const k = String(name || '').toUpperCase(); return DENSITY[k] || DENSITY[k.replace(/^N-/, '')] || (/^N?-?SF|^SF/.test(k) ? 3.9 : /^N?-?LA/.test(k) ? 4.0 : 2.5); };

  function elList() {
    const out = [], rows = state.rows, amb = String(state.ambient || 'AIR').toUpperCase(), n = rows.length;
    for (let i = 0; i < n - 1; i++) {
      const r = rows[i];
      if (r.ns) continue;
      if (r.mirror) { out.push({ front: i, back: null, mirror: true, name: r.name || 'Mirror ' + (i + 1), material: '' }); continue; }
      const m = String(r.cry ? r.cryNo : r.material || '').toUpperCase();
      if (!m || m === amb || m === 'AIR' || m === 'VACUUM') continue;
      if (Math.abs(r.thickness || 0) < 1e-9) continue;
      out.push({ front: i, back: i + 1, mirror: false, name: (r.name || 'S' + (i + 1)) + (rows[i + 1].name ? ' / ' + rows[i + 1].name : ''), material: r.cry ? 'crystal' : r.material });
    }
    return out;
  }
  const layoutSurf = (i) => (lens.layout && lens.layout.surfaces && lens.layout.surfaces[i]) || null;
  function caOf(i) { const s = layoutSurf(i); if (s && s.semi_diameter > 0) return s.semi_diameter; const r = state.rows[i]; return r && r.sd > 0 ? r.sd : 10; }
  /** sag function r → local z of row i (relative to its vertex) */
  function sagFn(i) {
    const r = state.rows[i];
    const kind = r.kind || 'standard';
    if (kind === 'standard' || kind === 'biconic' || kind === 'zernike' || kind === 'qcon' || kind === 'polynomial') {
      const c = r.radius ? 1 / r.radius : 0, k = r.conic || 0, a = kind === 'standard' ? (r.asph || []).filter(Number.isFinite) : [];
      const base = (x) => { const q = 1 - (1 + k) * c * c * x * x; if (q < 0) return NaN; let z = c * x * x / (1 + Math.sqrt(q)); let p = x * x * x * x; for (const ai of a) { z += ai * p; p *= x * x; } return z; };
      if (kind === 'standard' || kind === 'biconic') return { f: base, exact: true };
      // freeforms: meridional cut from the engine's layout when available, else the base conic
      const s = layoutSurf(i);
      if (s && Array.isArray(s.profile_y) && s.profile_y.length > 4) {
        const o = s.origin, pts = s.profile_y.map((p) => [Math.abs(p[1] - o[1]), p[2] - o[2]]).sort((u, v) => u[0] - v[0]);
        return { f: (x) => { if (x <= pts[0][0]) return pts[0][1]; for (let j = 1; j < pts.length; j++) if (x <= pts[j][0]) { const t = (x - pts[j - 1][0]) / (pts[j][0] - pts[j - 1][0] || 1); return pts[j - 1][1] + t * (pts[j][1] - pts[j - 1][1]); } return base(x); }, exact: false };
      }
      return { f: base, exact: false };
    }
    return { f: () => 0, exact: false };
  }
  function elDefaults(e) {
    const caF = caOf(e.front), caB = e.mirror ? caF : caOf(e.back), big = Math.max(caF, caB);
    const D = Math.ceil((2 * big + Math.max(2, 0.08 * big)) * 2) / 2;
    return { dia: D, caF: +caF.toFixed(3), caB: +caB.toFixed(3), chamF: D < 10 ? 0.2 : D < 50 ? 0.3 : 0.5, chamB: D < 10 ? 0.2 : D < 50 ? 0.3 : 0.5, chamAng: 45, faceF: 'flat', faceB: 'flat',
      stepF: 0, stepFDia: 0, stepB: 0, stepBDia: 0, bore: state.rows[e.front].ap === 'annular' && state.rows[e.front].inner > 0 ? +(2 * state.rows[e.front].inner * 0.95).toFixed(2) : 0, thick: Math.max(3, Math.round(D / 6)), back: 'flat', substrate: 'zerodur', density: e.mirror ? 2.53 : glassDensity(e.material) };
  }
  const elMech = (e) => Object.assign(elDefaults(e), (state.rows[e.front] && state.rows[e.front].mech) || {});
  function elSet(e, key, v) {
    const r = state.rows[e.front]; r.mech = Object.assign({}, r.mech || {}); if (v === null || v === undefined || v === '') delete r.mech[key]; else r.mech[key] = v;
    if (!Object.keys(r.mech).length) delete r.mech;
    save(); markDirty(); histRecord(); el.cache.clear(); elDraw();
  }

  /** The closed half-profile of an element: pts [[r, z], …] (z along the element axis, front vertex at 0) and a face tag per edge. */
  function elProfile(e) {
    const m = elMech(e), warn = [], err = [];
    const R = m.dia / 2, b = Math.max(0, Math.min((m.bore || 0) / 2, R * 0.9));
    const sF = sagFn(e.front), tF = state.rows[e.front].thickness || 0;
    let sgn = 1, F, B;
    if (e.mirror) {
      // substrate on the far side from the incoming light
      const prev = e.front > 0 ? layoutSurf(e.front - 1) : null, cur = layoutSurf(e.front), fr = cur ? frameOf(e.front) : null;
      if (prev && cur && fr) { const v = [cur.origin[0] - prev.origin[0], cur.origin[1] - prev.origin[1], cur.origin[2] - prev.origin[2]]; sgn = (v[0] * fr.Z[0] + v[1] * fr.Z[1] + v[2] * fr.Z[2]) >= 0 ? 1 : -1; }
      else { const tp = e.front > 0 ? state.rows[e.front - 1].thickness || 0 : 1; sgn = tp >= 0 ? 1 : -1; }
      F = (r) => sgn * sF.f(r);
      const deep = Math.max(F(Math.min(R, m.caF)), F(0), F(R)) ;
      B = m.back === 'contour' ? (r) => F(r) + m.thick : () => Math.max(F(0), F(R), deep) + m.thick;
    } else {
      sgn = tF >= 0 ? 1 : -1;
      const sB = sagFn(e.back);
      F = (r) => sgn * sF.f(r);
      B = (r) => Math.abs(tF) + sgn * sB.f(r);
      if (!sB.exact) warn.push(['info', 'The back surface is a freeform: its meridional cut is revolved.']);
    }
    if (!sF.exact && !e.mirror) warn.push(['info', 'The front surface is a freeform: its meridional cut is revolved.']);
    const caF = Math.min(m.caF, R), caB = Math.min(m.caB, R);
    const ok = (fn, r) => Number.isFinite(fn(r));
    if (!ok(F, caF)) err.push('The front surface does not reach its clear aperture (radius ' + num(caF, 2) + ' mm is beyond its hemisphere).');
    if (!ok(B, caB)) err.push('The back surface does not reach its clear aperture.');
    if (err.length) return { err, warn, m };
    const N = 48, tags = [], pts = [];
    const push = (r, z, tag) => { pts.push([r, z]); tags.push(tag); };
    const c = Math.max(0, m.chamF || 0), cb = Math.max(0, m.chamB || 0), ang = Math.max(10, Math.min(80, m.chamAng || 45)) * Math.PI / 180;
    // front face, axis (or bore) outward; inward direction is +z
    const faceF = m.faceF === 'extend' && ok(F, R) ? 'extend' : 'flat';
    for (let k = 0; k <= N; k++) { const r = b + (caF - b) * k / N; push(r, F(r), 'optic-f'); }
    let zF = faceF === 'extend' ? F(R) : F(caF);
    if (faceF === 'extend' && R > caF) { for (let k = 1; k <= 12; k++) { const r = caF + (R - caF) * k / 12; if (k < 12) push(r, F(r), 'face-f'); } }
    const rsF = m.stepF > 0 && m.stepFDia > 0 ? Math.min(Math.max(m.stepFDia / 2, caF), R - 0.05) : null;
    if (rsF !== null) { const z0 = faceF === 'extend' ? F(rsF) : zF; push(rsF, z0, 'face-f'); zF = z0 + m.stepF; push(rsF, zF, 'step-f'); }
    // back outer height
    const faceB = m.faceB === 'extend' && ok(B, R) ? 'extend' : 'flat';
    let zB = faceB === 'extend' ? B(R) : B(caB);
    const rsB = m.stepB > 0 && m.stepBDia > 0 ? Math.min(Math.max(m.stepBDia / 2, caB), R - 0.05) : null;
    const zBo = rsB !== null ? (faceB === 'extend' ? B(rsB) : zB) - m.stepB : zB;
    const et = zBo - zF;
    if (!(et > 0)) { err.push('The surfaces meet before the edge: edge thickness ' + num(et, 3) + ' mm. Reduce the diameter, or add thickness.'); return { err, warn, m }; }
    const ta = Math.tan(ang), roomF = R - Math.max(rsF !== null ? rsF : (faceF === 'extend' ? caF : caF), 0) - 0.02, roomB = R - Math.max(rsB !== null ? rsB : caB, 0) - 0.02;
    const cF = Math.max(0, Math.min(c, et / 2.2 / ta, roomF)), cB = Math.max(0, Math.min(cb, et / 2.2 / ta, roomB));
    if (c > cF + 1e-9 || cb > cB + 1e-9) warn.push(['warn', 'Chamfers reduced to fit the ' + num(et, 3) + ' mm edge and the room outside the clear aperture.']);
    const fTag = rsF !== null ? 'step-f' : 'face-f';
    while (cF > 0 && pts.length && pts[pts.length - 1][0] >= R - cF - 1e-9 && tags[tags.length - 1] === 'face-f') { pts.pop(); tags.pop(); }
    if (cF > 0) { push(R - cF, faceF === 'extend' && rsF === null ? F(R - cF) : zF, fTag); push(R, zF + cF * ta, 'cham-f'); }
    else push(R, zF, fTag);
    if (cB > 0) { push(R, zBo - cB * ta, 'edge'); push(R - cB, rsB === null && faceB === 'extend' ? B(R - cB) : zBo, 'cham-b'); }
    else push(R, zBo, 'edge');
    if (rsB !== null) { push(rsB, zBo, 'step-b'); push(rsB, zBo + m.stepB, 'step-b'); }
    if (faceB === 'extend' && R > caB) { for (let k = 11; k >= 1; k--) { const r = caB + (R - caB) * k / 12; if ((rsB === null || r < rsB) && r < R - cB - 1e-9) push(r, B(r), 'face-b'); } }
    for (let k = N; k >= 0; k--) { const r = b + (caB - b) * k / N; push(r, B(r), k === N && faceB === 'flat' && caB < R ? 'face-b' : 'optic-b'); }
    // close: bore wall or the axis
    tags.push(b > 0 ? 'bore' : 'axis');
    // checks
    const ct = B(b) - F(b);
    let tmin = Infinity; for (let k = 0; k <= 60; k++) { const r = b + (R - b) * k / 60; const t = (ok(B, r) ? B(Math.min(r, caB < R && faceB === 'flat' && r > caB ? caB : r)) : zB) - (ok(F, r) ? F(Math.min(r, caF < R && faceF === 'flat' && r > caF ? caF : r)) : zF); if (Number.isFinite(t)) tmin = Math.min(tmin, t); }
    if (tmin <= 0) { err.push('The two surfaces cross inside the element (thickness ' + num(tmin, 3) + ' mm). Add centre thickness or reduce the clear apertures.'); return { err, warn, m }; }
    const D = m.dia, etMin = Math.max(1, 0.04 * D);
    if (!e.mirror && et < etMin) warn.push(['warn', 'Thin edge: ' + num(et, 2) + ' mm. Aim for at least ' + num(etMin, 2) + ' mm (1 mm or 4 % of the diameter) so it can be edged and mounted.']);
    if (!e.mirror && D / Math.max(ct, et) > 12) warn.push(['warn', 'Thin for its diameter: D/t = ' + num(D / Math.max(ct, et), 1) + '. Above about 10 the part bends in polishing and mounting.']);
    if (e.mirror && D / m.thick > 10) warn.push(['warn', 'Thin substrate: D/t = ' + num(D / m.thick, 1) + '. 6:1 to 8:1 is the usual rule for a mirror that keeps its figure.']);
    const margin = R - Math.max(caF, caB);
    if (margin < 0.5) warn.push(['warn', 'Only ' + num(margin, 2) + ' mm between the clear aperture and the edge. Leave about 1 mm for chamfers, coating fixtures and mounting.']);
    const slope = (fn, r) => Math.abs(Math.atan((fn(r + 1e-4) - fn(r - 1e-4)) / 2e-4)) * 180 / Math.PI;
    const sl = Math.max(slope(F, Math.max(caF - 1e-3, 1e-3)), e.mirror ? 0 : slope(B, Math.max(caB - 1e-3, 1e-3)));
    if (sl > 55) warn.push(['warn', 'Steep surface: ' + num(sl, 1) + '° at the clear aperture. Above about 50° polishing and coating get hard (uneven thickness).']);
    if (b > 0 && 2 * b < 1) warn.push(['info', 'A bore under 1 mm is hard to core-drill.']);
    // volume (Pappus, from the closed polygon) and mass
    let V = 0, A2 = 0;
    for (let k = 0; k < pts.length; k++) { const [r1, z1] = pts[k], [r2, z2] = pts[(k + 1) % pts.length]; V += (z2 - z1) * (r1 * r1 + r1 * r2 + r2 * r2); A2 += r1 * z2 - r2 * z1; }
    V = Math.abs(V) * Math.PI / 3;
    const dens = e.mirror ? (SUBSTRATES.find((s) => s[0] === m.substrate) || [0, 0, m.density])[2] : m.density;
    return { pts, tags, ccw: A2 > 0, m, F, B, R, b, caF, caB, ct, et, zF, zBo, cF, cB, sgn, vol: V, mass: V / 1000 * dens, dens, warn, err, sagF: F(caF), sagB: B(caB) - Math.abs(tF) * (e.mirror ? 0 : 1) };
  }

  // ── geometry → meshes ──
  const TAGCOL = { 'optic-f': [0.62, 0.78, 0.96, 0.16], 'optic-b': [0.62, 0.78, 0.96, 0.16], 'face-f': [0.80, 0.84, 0.90, 0.30], 'face-b': [0.80, 0.84, 0.90, 0.30], 'step-f': [0.82, 0.85, 0.90, 0.42], 'step-b': [0.82, 0.85, 0.90, 0.42],
    'cham-f': [0.86, 0.88, 0.92, 0.48], 'cham-b': [0.86, 0.88, 0.92, 0.48], edge: [0.86, 0.88, 0.92, 0.50], bore: [0.86, 0.88, 0.92, 0.50], mirror: [0.86, 0.88, 0.93, 1.0], cap: [0.55, 0.70, 0.90, 0.5], metal: [0.34, 0.36, 0.40, 1.0], metal2: [0.62, 0.64, 0.68, 1.0] };
  function triangulate(poly) {
    // ear clipping on a simple polygon (r, z); returns index triples
    const n = poly.length, idx = [...Array(n).keys()], out = [];
    let area = 0; for (let i = 0; i < n; i++) { const a = poly[i], b2 = poly[(i + 1) % n]; area += a[0] * b2[1] - b2[0] * a[1]; }
    const sgn = area > 0 ? 1 : -1, cross = (a, b2, c2) => ((b2[0] - a[0]) * (c2[1] - a[1]) - (b2[1] - a[1]) * (c2[0] - a[0])) * sgn;
    const inside = (p, a, b2, c2) => cross(a, b2, p) >= 0 && cross(b2, c2, p) >= 0 && cross(c2, a, p) >= 0;
    let guard = 0;
    while (idx.length > 3 && guard++ < 20000) {
      let cut = false;
      for (let i = 0; i < idx.length; i++) {
        const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length], a = poly[ia], b2 = poly[ib], c2 = poly[ic];
        if (cross(a, b2, c2) <= 1e-12) continue;
        let ear = true;
        for (const j of idx) { if (j === ia || j === ib || j === ic) continue; if (inside(poly[j], a, b2, c2)) { ear = false; break; } }
        if (!ear) continue;
        out.push([ia, ib, ic]); idx.splice(i, 1); cut = true; break;
      }
      if (!cut) break;
    }
    if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
    return out;
  }
  /** Revolve a profile into triangles (pos3 nrm3 col4 per vertex) and feature lines, in element coordinates. */
  function revolve(P, e, segs, th0, th1) {
    const pts = P.pts, n = pts.length, tags = pts.map((_, k) => (P.tags[k + 1] !== undefined ? P.tags[k + 1] : P.tags[(k + 1) % n])), ccw = P.ccw, tri = [], lines = [];
    const full = Math.abs(th1 - th0 - 2 * Math.PI) < 1e-9;
    const enormal = (k) => { const [r1, z1] = pts[k], [r2, z2] = pts[(k + 1) % n], dr = r2 - r1, dz = z2 - z1, L = Math.hypot(dr, dz) || 1; return ccw ? [dz / L, -dr / L] : [-dz / L, dr / L]; };
    const en = pts.map((_, k) => enormal(k));
    const vn = (k, side) => { // normal at vertex of edge k: side 0 = start (pts[k]), 1 = end (pts[k+1])
      const j = side ? (k + 1) % n : k, other = side ? (k + 1) % n : (k - 1 + n) % n, a = en[k], b2 = en[other];
      if (tags[other] !== tags[k] || a[0] * b2[0] + a[1] * b2[1] < 0.82) return a;
      const s = [a[0] + b2[0], a[1] + b2[1]], L = Math.hypot(s[0], s[1]) || 1; void j; return [s[0] / L, s[1] / L];
    };
    const col = (tag) => (e.mirror && tag === 'optic-f' ? TAGCOL.mirror : TAGCOL[tag] || TAGCOL.edge);
    const V = (r, z, th, nr, nz, c) => { const ct = Math.cos(th), st = Math.sin(th); tri.push(r * ct, r * st, z, nr * ct, nr * st, nz, c[0], c[1], c[2], c[3]); };
    for (let k = 0; k < n; k++) {
      if (tags[k] === 'axis') continue;
      const [r1, z1] = pts[k], [r2, z2] = pts[(k + 1) % n];
      if (r1 < 1e-9 && r2 < 1e-9) continue;
      const n1 = vn(k, 0), n2 = vn(k, 1), c = col(tags[k]);
      for (let s = 0; s < segs; s++) {
        const a = th0 + (th1 - th0) * s / segs, b2 = th0 + (th1 - th0) * (s + 1) / segs;
        V(r1, z1, a, n1[0], n1[1], c); V(r2, z2, a, n2[0], n2[1], c); V(r2, z2, b2, n2[0], n2[1], c);
        V(r1, z1, a, n1[0], n1[1], c); V(r2, z2, b2, n2[0], n2[1], c); V(r1, z1, b2, n1[0], n1[1], c);
      }
    }
    // caps at the cut planes
    if (!full) {
      const T = triangulate(pts);
      for (const th of [th0, th1]) {
        const nx = th === th0 ? [Math.sin(th), -Math.cos(th)] : [-Math.sin(th), Math.cos(th)];
        const capC = /^metal/.test(P.tags[0] || '') ? TAGCOL[P.tags[0]].map((v, i) => (i < 3 ? v * 0.8 : 1)) : TAGCOL.cap;
        for (const [a, b2, c2] of T) for (const i of [a, b2, c2]) { const [r, z] = pts[i]; tri.push(r * Math.cos(th), r * Math.sin(th), z, nx[0], nx[1], 0, ...capC); }
      }
    }
    // feature lines: circles at corners and where faces change, profile lines at 0 and π (and at the cut)
    const ring = (r, z) => { if (r < 1e-6) return; const m = full ? 96 : Math.ceil(96 * (th1 - th0) / (2 * Math.PI)); for (let s = 0; s < m; s++) { const a = th0 + (th1 - th0) * s / m, b2 = th0 + (th1 - th0) * (s + 1) / m; lines.push(r * Math.cos(a), r * Math.sin(a), z, r * Math.cos(b2), r * Math.sin(b2), z); } };
    for (let k = 0; k < n; k++) { const prev = (k - 1 + n) % n; const a = en[prev], b2 = en[k]; if (tags[prev] !== tags[k] || a[0] * b2[0] + a[1] * b2[1] < 0.82) ring(pts[k][0], pts[k][1]); }
    const prof = (th) => { for (let k = 0; k < n; k++) { if (tags[k] === 'axis') continue; const [r1, z1] = pts[k], [r2, z2] = pts[(k + 1) % n]; lines.push(r1 * Math.cos(th), r1 * Math.sin(th), z1, r2 * Math.cos(th), r2 * Math.sin(th), z2); } };
    if (full) { prof(Math.PI / 2); prof(-Math.PI / 2); } else { prof(th0); prof(th1); }
    // clear-aperture circles (for the CA overlay)
    const ca = []; const caRing = (r, z) => { for (let s = 0; s < 96; s++) { const a = 2 * Math.PI * s / 96, b2 = 2 * Math.PI * (s + 1) / 96; ca.push(r * Math.cos(a), r * Math.sin(a), z, r * Math.cos(b2), r * Math.sin(b2), z); } };
    if (P.F) { caRing(P.caF, P.F(P.caF)); if (!e.mirror) caRing(P.caB, P.B(P.caB)); }
    return { tri: new Float32Array(tri), lines: new Float32Array(lines), ca: new Float32Array(ca) };
  }
  /** Global frame of row i from the engine layout (origin, local X, Y, Z), or the axis. */
  function frameOf(i) {
    const s = layoutSurf(i);
    if (!s) return null;
    const O = s.origin, sub = (a, b2) => [a[0] - b2[0], a[1] - b2[1], a[2] - b2[2]], nrm = (v) => { const L = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / L, v[1] / L, v[2] / L]; };
    const crs = (a, b2) => [a[1] * b2[2] - a[2] * b2[1], a[2] * b2[0] - a[0] * b2[2], a[0] * b2[1] - a[1] * b2[0]];
    if (!Array.isArray(s.profile_x) || s.profile_x.length < 2 || !Array.isArray(s.profile_y)) return { O, X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
    const X = nrm(sub(s.profile_x[s.profile_x.length - 1], s.profile_x[0])), Y0 = nrm(sub(s.profile_y[s.profile_y.length - 1], s.profile_y[0]));
    const Z = nrm(crs(X, Y0)), Y = crs(Z, X);
    return { O, X, Y, Z };
  }

  // ── WebGL renderer ──
  const M4 = {
    mul(a, b2) { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b2[i * 4 + k]; o[i * 4 + j] = s; } return o; },
    persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; },
    ortho(w, hh, n, f) { const o = new Float32Array(16); o[0] = 1 / w; o[5] = 1 / hh; o[10] = -2 / (f - n); o[14] = -(f + n) / (f - n); o[15] = 1; return o; },
    look(eye, tg, up) {
      const z = [eye[0] - tg[0], eye[1] - tg[1], eye[2] - tg[2]]; let L = Math.hypot(...z); z[0] /= L; z[1] /= L; z[2] /= L;
      const x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]]; L = Math.hypot(...x) || 1; x[0] /= L; x[1] /= L; x[2] /= L;
      const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]), -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]), -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]), 1]);
    },
    model(f) { // element → global: columns X, Y, Z·s, O
      if (!f) return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      return new Float32Array([f.X[0], f.X[1], f.X[2], 0, f.Y[0], f.Y[1], f.Y[2], 0, f.Z[0] * f.s, f.Z[1] * f.s, f.Z[2] * f.s, 0, f.O[0], f.O[1], f.O[2], 1]);
    },
  };
  function glInit(cv) {
    const gl = cv.getContext('webgl', { antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) return null;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = (vs, fs) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
    const mesh = prog(
      'attribute vec3 p; attribute vec3 n; attribute vec4 c; uniform mat4 uP, uV, uM; varying vec3 vn; varying vec3 vp; varying vec4 vc;\n'
      + 'void main(){ vec4 w = uM * vec4(p, 1.0); vec4 e = uV * w; vp = e.xyz; vn = mat3(uV) * (mat3(uM) * n); vc = c; gl_Position = uP * e; }',
      'precision mediump float; varying vec3 vn; varying vec3 vp; varying vec4 vc; uniform float uMode; uniform float uDim; uniform vec3 uTint;\n'
      + 'void main(){ vec3 N = normalize(vn); vec3 V = normalize(-vp); if (dot(N, V) < 0.0) N = -N;\n'
      + ' vec3 L1 = normalize(vec3(-0.45, 0.75, 0.55)); vec3 L2 = normalize(vec3(0.6, -0.2, 0.4));\n'
      + ' float d = 0.32 + 0.6 * max(dot(N, L1), 0.0) + 0.22 * max(dot(N, L2), 0.0);\n'
      + ' float s = pow(max(dot(N, normalize(L1 + V)), 0.0), 60.0) + 0.5 * pow(max(dot(N, normalize(L2 + V)), 0.0), 30.0);\n'
      + ' float fr = pow(1.0 - max(dot(N, V), 0.0), 3.0);\n'
      + ' vec3 base = vc.rgb * uTint;\n'
      + ' if (uMode < 0.5) { vec3 rgb = base * (0.30 + 0.45 * d) + vec3(s) * 0.9 + fr * 0.45 * vec3(0.75, 0.88, 1.0); float a = clamp(vc.a + fr * 0.55 + s * 0.6, 0.0, 1.0) * uDim; gl_FragColor = vec4(rgb, a); }\n'
      + ' else { vec3 rgb = base * d + vec3(s) * (vc.a > 0.95 ? 0.9 : 0.35); gl_FragColor = vec4(rgb, uDim); } }');
    const line = prog('attribute vec3 p; uniform mat4 uP, uV, uM; void main(){ gl_Position = uP * uV * uM * vec4(p, 1.0); }',
      'precision mediump float; uniform vec4 uC; void main(){ gl_FragColor = uC; }');
    return { gl, mesh, line, bufs: new Map() };
  }
  function glBuf(G, key, data) {
    let b = G.bufs.get(key);
    if (b && b.data === data) return b.buf;
    const gl = G.gl; if (!b) { b = { buf: gl.createBuffer() }; G.bufs.set(key, b); }
    gl.bindBuffer(gl.ARRAY_BUFFER, b.buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); b.data = data; return b.buf;
  }
  function cssRgb(name, fallback) {
    const v = css(name) || fallback; const m = v.match(/^#([0-9a-f]{6})$/i);
    if (m) return [parseInt(m[1].slice(0, 2), 16) / 255, parseInt(m[1].slice(2, 4), 16) / 255, parseInt(m[1].slice(4, 6), 16) / 255];
    const r = v.match(/rgba?\(([^)]+)\)/); if (r) { const p = r[1].split(',').map(Number); return [p[0] / 255, p[1] / 255, p[2] / 255]; }
    return [0.5, 0.5, 0.5];
  }

  /** the parts to show: the selected element, or all of them in their places */
  function elParts() {
    const L = elList(), parts = [];
    const one = (e, idx) => {
      const P = elProfile(e);
      if (P.err && P.err.length) return { e, idx, P };
      const key = JSON.stringify([e, P.pts.length, P.pts[0], P.pts[P.pts.length - 1], P.m, el.section, el.asm]);
      let g = el.cache.get(key);
      if (!g) { g = revolve(P, e, el.asm ? 72 : 120, el.section ? Math.PI : 0, el.section ? 2.5 * Math.PI : 2 * Math.PI); el.cache.set(key, g); if (el.cache.size > 80) el.cache.delete(el.cache.keys().next().value); }
      let f = null;
      if (el.asm) { const fr = frameOf(e.front); if (fr) f = Object.assign({}, fr, { s: P.sgn }); }
      if (!f && el.asm) { let z = 0; for (let k = 0; k < e.front; k++) z += Math.abs(state.rows[k].thickness || 0); f = { O: [0, 0, z], X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1], s: P.sgn }; }
      if (f && el.explode > 0) { f = Object.assign({}, f, { O: [f.O[0] + f.Z[0] * el.explode * idx, f.O[1] + f.Z[1] * el.explode * idx, f.O[2] + f.Z[2] * el.explode * idx] }); }
      return { e, idx, P, g, f };
    };
    if (el.asm) L.forEach((e, i) => parts.push(one(e, i)));
    else if (L[el.sel]) parts.push(one(L[el.sel], el.sel));
    return parts;
  }
  function elBounds(parts) {
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of parts) {
      if (!p.g) continue;
      const M = M4.model(p.f), t = p.g.tri;
      for (let i = 0; i < t.length; i += 10 * 37) { const x = t[i], y = t[i + 1], z = t[i + 2]; const g = [M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], g[k]); hi[k] = Math.max(hi[k], g[k]); } }
      const R = p.P.R; for (const zz of [p.P.zF, p.P.zBo]) for (const [x, y] of [[R, 0], [-R, 0], [0, R], [0, -R]]) { const g = [M[0] * x + M[4] * y + M[8] * zz + M[12], M[1] * x + M[5] * y + M[9] * zz + M[13], M[2] * x + M[6] * y + M[10] * zz + M[14]]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], g[k]); hi[k] = Math.max(hi[k], g[k]); } }
    }
    if (!Number.isFinite(lo[0])) { lo = [-10, -10, -10]; hi = [10, 10, 10]; }
    return { c: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], rad: Math.max(1, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2) };
  }
  function elCamera(w, hh, bnd) {
    const c = el.cam;
    if (c.fit) { c.tx = bnd.c[0]; c.ty = bnd.c[1]; c.tz = bnd.c[2]; c.dist = bnd.rad / Math.sin(0.35) * 1.08; c.fit = false; }
    const cp = Math.cos(c.pitch), eye = [c.tx + c.dist * cp * Math.sin(c.yaw), c.ty + c.dist * Math.sin(c.pitch), c.tz + c.dist * cp * Math.cos(c.yaw)];
    const V = M4.look(eye, [c.tx, c.ty, c.tz], Math.abs(Math.cos(c.pitch)) < 1e-3 ? [0, 0, 1] : [0, 1, 0]);
    const asp = w / hh, far = c.dist + bnd.rad * 6 + 1000, near = Math.max(0.01, c.dist - bnd.rad * 4) * 0.2;
    const P = el.ortho ? M4.ortho(c.dist * Math.tan(0.35) * asp, c.dist * Math.tan(0.35), -far, far) : M4.persp(0.7, asp, near, far);
    return { V, P, eye };
  }
  function elDraw3d() {
    const cv = $('#elCv'); if (!cv || active !== 'elem') return;
    const r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.max(10, Math.round(r.width * dpr)), H = Math.max(10, Math.round(r.height * dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    if (!el.gl) { try { el.gl = glInit(cv); } catch (e) { el.gl = null; el.glErr = e.message; } }
    const ov = $('#elOv'); if (ov) { if (ov.width !== W || ov.height !== H) { ov.width = W; ov.height = H; } }
    const parts = elParts(), G = el.gl;
    let HSm = [];
    if (el.asm && hsCfg().on) { const HS = housing(); el.lastHS = HS; if (!HS.err) HSm = hsMeshes(HS).map((m, i) => { const us = m.p.pts.map((q) => q[1]); return { idx: 'h' + i, e: { mirror: true }, metal: true, g: m.g, f: m.f, P: { pts: m.p.pts, tags: m.p.tags, R: Math.max(...m.p.pts.map((q) => q[0])), zF: Math.min(...us), zBo: Math.max(...us) } }; }); }
    const bnd = elBounds(parts.concat(HSm));
    el.lastParts = parts;
    if (!G) { const g = ov.getContext('2d'); g.clearRect(0, 0, W, H); g.fillStyle = css('--mute'); g.font = 14 * dpr + 'px ' + css('--body'); g.fillText('3D needs WebGL, which this browser does not offer. The drawing below still works.', 16 * dpr, 28 * dpr); return; }
    const gl = G.gl, cam = elCamera(W, H, bnd);
    el.lastCam = { cam, W, H, bnd };
    const bg = cssRgb('--sunk', '#eef1f5');
    gl.viewport(0, 0, W, H); gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    const I = M4.model(null), dark = (bg[0] + bg[1] + bg[2]) / 3 < 0.4, ink = cssRgb('--ink', '#16202c'), line2 = cssRgb('--line2', '#cfd6df'), acc = cssRgb('--accent', '#2a6fdb');
    const drawLines = (data, M, col, key) => { if (!data.length) return; gl.useProgram(G.line); const b = glBuf(G, key, data); gl.bindBuffer(gl.ARRAY_BUFFER, b); const lp = gl.getAttribLocation(G.line, 'p'); gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 12, 0);
      gl.uniformMatrix4fv(gl.getUniformLocation(G.line, 'uP'), false, cam.P); gl.uniformMatrix4fv(gl.getUniformLocation(G.line, 'uV'), false, cam.V); gl.uniformMatrix4fv(gl.getUniformLocation(G.line, 'uM'), false, M); gl.uniform4fv(gl.getUniformLocation(G.line, 'uC'), col); gl.drawArrays(gl.LINES, 0, data.length / 3); };
    // ground grid under the parts, in the plane y = lowest point
    if (el.grid) {
      const s = niceStep(bnd.rad * 3, 12), n = Math.ceil(bnd.rad * 2.2 / s), y0 = bnd.c[1] - bnd.rad * 1.05, g = [];
      const cx = Math.round(bnd.c[0] / s) * s, cz = Math.round(bnd.c[2] / s) * s;
      for (let i = -n; i <= n; i++) { g.push(cx + i * s, y0, cz - n * s, cx + i * s, y0, cz + n * s, cx - n * s, y0, cz + i * s, cx + n * s, y0, cz + i * s); }
      el.gridKey = (el.gridKey || 0); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      drawLines(new Float32Array(g), I, [line2[0], line2[1], line2[2], 0.9], 'grid'); gl.depthMask(true);
      el.gridStep = s;
    }
    // rays (assembly)
    if (el.asm && el.rays && Array.isArray(lens.rays) && lens.rays.length) {
      const seg = []; const rs = lens.rays.slice(0, 240);
      // Exploded: move each ray segment with the element it runs through, so the rays still meet the glass.
      // A sequential ray's points are the start and then one hit per surface, in order (point k is on row k − 1).
      const L = el.explode > 0 ? elList() : null, sh = L ? L.map((e, i) => { const f = frameOf(e.front), Z = f ? f.Z : [0, 0, 1]; return [Z[0] * el.explode * i, Z[1] * el.explode * i, Z[2] * el.explode * i]; }) : null;
      const inside = (row) => L.findIndex((e) => !e.mirror && e.front === row), upTo = (row) => { let k = 0; L.forEach((e, i) => { if (e.front <= row) k = i; }); return k; };
      for (const ray of rs) {
        const p = ray.points || [];
        for (let k = 0; k + 1 < p.length; k++) {
          let a = [0, 0, 0], b = a;
          if (L && L.length && !ray.nsc) {
            const ra = k - 1, rb = k, ins = ra >= 0 ? inside(ra) : -1;
            if (ins >= 0) a = b = sh[ins];                 // through the glass of one element
            else { const ib = inside(rb); b = sh[ib >= 0 ? ib : upTo(rb)]; a = ra < 0 ? b : sh[upTo(ra)]; } // across a gap: from one element to the next
          }
          seg.push(p[k][0] + a[0], p[k][1] + a[1], p[k][2] + a[2], p[k + 1][0] + b[0], p[k + 1][1] + b[1], p[k + 1][2] + b[2]);
        }
      }
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      drawLines(new Float32Array(seg), I, [acc[0], acc[1], acc[2], 0.55], 'rays:' + lens.rays.length + ':' + (lens.rays[0] && lens.rays[0].points ? lens.rays[0].points.length : 0) + ':' + el.explode);
    }
    const meshProg = G.mesh;
    const drawMesh = (p, cull, dim) => {
      gl.useProgram(meshProg); const b = glBuf(G, 'm' + p.idx + ':' + (p.g.tri.length), p.g.tri); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      const ap = gl.getAttribLocation(meshProg, 'p'), an = gl.getAttribLocation(meshProg, 'n'), ac = gl.getAttribLocation(meshProg, 'c');
      gl.enableVertexAttribArray(ap); gl.enableVertexAttribArray(an); gl.enableVertexAttribArray(ac);
      gl.vertexAttribPointer(ap, 3, gl.FLOAT, false, 40, 0); gl.vertexAttribPointer(an, 3, gl.FLOAT, false, 40, 12); gl.vertexAttribPointer(ac, 4, gl.FLOAT, false, 40, 24);
      gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uP'), false, cam.P); gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uV'), false, cam.V); gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uM'), false, M4.model(p.f));
      gl.uniform1f(gl.getUniformLocation(meshProg, 'uMode'), el.mode === 'glass' && !p.metal ? 0 : 1); gl.uniform1f(gl.getUniformLocation(meshProg, 'uDim'), dim);
      const tint = p.metal ? [1, 1, 1] : el.mode === 'solid' ? (p.e.mirror ? [0.95, 0.95, 0.97] : [0.88, 0.92, 1.0]) : [1, 1, 1];
      gl.uniform3fv(gl.getUniformLocation(meshProg, 'uTint'), tint);
      if (cull === 'none') gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(cull === 'front' ? gl.FRONT : gl.BACK); }
      gl.drawArrays(gl.TRIANGLES, 0, p.g.tri.length / 10);
      gl.disable(gl.CULL_FACE);
    };
    const selIdx = el.sel;
    const shown = parts.filter((p) => p.g);
    if (HSm.length && el.mode !== 'wire') { gl.disable(gl.BLEND); gl.depthMask(true); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1); for (const p of HSm) drawMesh(p, 'none', 1); gl.disable(gl.POLYGON_OFFSET_FILL); }
    if (el.mode === 'solid') { gl.disable(gl.BLEND); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1); for (const p of shown) drawMesh(p, 'none', 1); gl.disable(gl.POLYGON_OFFSET_FILL); }
    else if (el.mode === 'glass') {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      // far to near, back faces then front faces
      const order = shown.slice().sort((a, b2) => { const ca = a.f ? a.f.O : [0, 0, 0], cb = b2.f ? b2.f.O : [0, 0, 0]; const da = Math.hypot(ca[0] - cam.eye[0], ca[1] - cam.eye[1], ca[2] - cam.eye[2]), db = Math.hypot(cb[0] - cam.eye[0], cb[1] - cam.eye[1], cb[2] - cam.eye[2]); return db - da; });
      for (const p of order) { const dim = el.asm && p.idx !== selIdx ? 0.75 : 1; drawMesh(p, 'front', dim); drawMesh(p, 'back', dim); }
      gl.depthMask(true);
    }
    // edges
    if (el.edges || el.mode === 'wire') {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const p of shown.concat(HSm)) {
        const sel = el.asm && p.idx === selIdx, a = el.mode === 'wire' ? 0.95 : el.mode === 'glass' ? 0.55 : 0.85;
        const c = sel ? [acc[0], acc[1], acc[2], 1] : [ink[0], ink[1], ink[2], a * (dark ? 0.8 : 0.7)];
        if (el.mode === 'wire') { // extra meridians for a wireframe look
          if (!p.g.wire) { const wl = []; const P = p.P; for (let s = 0; s < 12; s++) { const th = s * Math.PI / 6; for (let k = 0; k < P.pts.length; k++) { if (P.tags[k] === 'axis') continue; const [r1, z1] = P.pts[k], [r2, z2] = P.pts[(k + 1) % P.pts.length]; wl.push(r1 * Math.cos(th), r1 * Math.sin(th), z1, r2 * Math.cos(th), r2 * Math.sin(th), z2); } } p.g.wire = new Float32Array(wl); }
          drawLines(p.g.wire, M4.model(p.f), [c[0], c[1], c[2], c[3] * 0.45], 'w' + p.idx + ':' + p.g.wire.length);
        }
        drawLines(p.g.lines, M4.model(p.f), c, 'l' + p.idx + ':' + p.g.lines.length);
      }
    }
    if (el.ca) { gl.enable(gl.BLEND); for (const p of shown) drawLines(p.g.ca, M4.model(p.f), [acc[0], acc[1], acc[2], 0.9], 'ca' + p.idx + ':' + p.g.ca.length); }
    // overlay: axis triad, scale
    const g2 = ov.getContext('2d'); g2.setTransform(1, 0, 0, 1, 0, 0); g2.clearRect(0, 0, W, H); g2.scale(dpr, dpr);
    const V = cam.V, ax = [[1, 0, 0, 'x', css('--pick')], [0, 1, 0, 'y', css('--third')], [0, 0, 1, 'z', css('--accent')]], ox = 40, oy = H / dpr - 40;
    g2.lineWidth = 2; g2.font = '11px ' + css('--body');
    for (const [x, y, z, lab, col] of ax) { const sx = V[0] * x + V[4] * y + V[8] * z, sy = V[1] * x + V[5] * y + V[9] * z; g2.strokeStyle = col; g2.fillStyle = col; g2.beginPath(); g2.moveTo(ox, oy); g2.lineTo(ox + sx * 24, oy - sy * 24); g2.stroke(); g2.fillText(lab, ox + sx * 30 - 3, oy - sy * 30 + 4); }
    if (el.grid && el.gridStep) { g2.fillStyle = css('--mute'); g2.fillText('grid ' + num(el.gridStep, 3) + ' mm' + (el.ortho ? ' · orthographic' : ''), 76, H / dpr - 14); }
    const bad = parts.filter((p) => !p.g);
    if (bad.length) { g2.fillStyle = css('--bad'); g2.font = '13px ' + css('--body'); bad.slice(0, 3).forEach((p, i) => g2.fillText((el.asm ? p.e.name + ': ' : '') + p.P.err[0], 14, 22 + 18 * i)); }
  }
  function elPick(px, py) {
    if (!el.asm || !el.lastCam || !el.lastParts) return;
    const { cam, W, H } = el.lastCam, dpr = W / $('#elCv').getBoundingClientRect().width, MVP = M4.mul(cam.P, cam.V);
    let best = -1, bd = Infinity;
    for (const p of el.lastParts) {
      if (!p.f) continue;
      const M = M4.model(p.f);
      for (const [x, y, z] of [[0, 0, (p.P.zF + p.P.zBo) / 2], [p.P.R * 0.7, 0, p.P.zF], [-p.P.R * 0.7, 0, p.P.zF], [0, p.P.R * 0.7, p.P.zBo], [0, -p.P.R * 0.7, p.P.zBo]]) {
        const g = [M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14], 1];
        const c = [0, 1, 2, 3].map((i) => MVP[i] * g[0] + MVP[4 + i] * g[1] + MVP[8 + i] * g[2] + MVP[12 + i]);
        const sx = (c[0] / c[3] * 0.5 + 0.5) * W / dpr, sy = (1 - (c[1] / c[3] * 0.5 + 0.5)) * H / dpr, d = Math.hypot(sx - px, sy - py);
        if (d < bd) { bd = d; best = p.idx; }
      }
    }
    if (best >= 0 && bd < 120 && best !== el.sel) { el.sel = best; elDraw(); }
  }

  // ── 2D drawing (SVG) ──
  function elDrawingSvg(e, P, forExport, cw, chh) {
    const pts = P.pts, m = P.m, R = P.R;
    const C = forExport ? { ink: '#111', mute: '#555', line: '#999', fill: '#dfe9f6', hatch: '#7a8ca3', acc: '#1f5fbf', bg: '#fff' } : { ink: 'var(--ink)', mute: 'var(--mute)', line: 'var(--line2)', fill: 'var(--glass)', hatch: 'var(--mute)', acc: 'var(--accent)', bg: 'transparent' };
    const zs = pts.map((p) => p[1]), zmin = Math.min(...zs), zmax = Math.max(...zs), zl = zmax - zmin;
    const Wd = Math.max(560, Math.round(cw || 900)), Hd = Math.max(300, Math.round(chh || 560)), tw = 270, ax = 70, aw = Wd - tw - 150, ay = 34, ah = Hd - 96;
    const sc = Math.min(aw / Math.max(zl, 1e-6), ah / (2 * R)) * 0.92, X = (z) => ax + aw / 2 + (z - (zmin + zmax) / 2) * sc, Y = (r) => ay + ah / 2 - r * sc;
    el.svgMap = { X, Y, sc, ax, aw, ay, ah, zmin, zmax };
    const path = (sgn) => pts.map((p, i) => (i ? 'L' : 'M') + X(p[1]).toFixed(2) + ' ' + Y(sgn * p[0]).toFixed(2)).join(' ') + 'Z';
    const fmt = (x, d) => num(x, d === undefined ? 2 : d), fmtL = (x, d) => lenNum(x, d === undefined ? 2 : d), UL = lenUnit();
    const t = [];
    t.push('<defs><pattern id="hatch' + (forExport ? 'x' : '') + '" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="' + C.hatch + '" stroke-width="0.6" opacity="0.55"/></pattern>'
      + '<marker id="ar' + (forExport ? 'x' : '') + '" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L10,5 L0,9 z" fill="' + C.ink + '"/></marker></defs>');
    if (forExport) t.push('<rect width="' + Wd + '" height="' + Hd + '" fill="#fff"/>');
    for (const sgn of [1, -1]) t.push('<path d="' + path(sgn) + '" fill="' + C.fill + '" stroke="none"/><path d="' + path(sgn) + '" fill="url(#hatch' + (forExport ? 'x' : '') + ')" stroke="' + C.ink + '" stroke-width="1.3" stroke-linejoin="round"/>');
    // centreline
    t.push('<line x1="' + (X(zmin) - 30) + '" y1="' + Y(0) + '" x2="' + (X(zmax) + 30) + '" y2="' + Y(0) + '" stroke="' + C.ink + '" stroke-width="0.6" stroke-dasharray="14 3 2 3"/>');
    // clear-aperture ticks
    const caTick = (z, r) => { for (const s of [1, -1]) t.push('<line x1="' + (X(z) - 7) + '" y1="' + Y(s * r) + '" x2="' + (X(z) + 7) + '" y2="' + Y(s * r) + '" stroke="' + C.acc + '" stroke-width="1.4"/>'); };
    caTick(P.F(P.caF), P.caF); if (!e.mirror) caTick(P.B(P.caB), P.caB);
    // dimensions
    const dimH = (z1, z2, y, label, above) => { const ty = y + (above ? -6 : 13); t.push('<line x1="' + X(z1) + '" y1="' + y + '" x2="' + X(z2) + '" y2="' + y + '" stroke="' + C.ink + '" stroke-width="0.7" marker-start="url(#ar' + (forExport ? 'x' : '') + ')" marker-end="url(#ar' + (forExport ? 'x' : '') + ')"/><text x="' + ((X(z1) + X(z2)) / 2) + '" y="' + ty + '" text-anchor="middle" font-size="11" fill="' + C.ink + '">' + label + '</text>'); };
    const ext = (x, y1, y2) => t.push('<line x1="' + x + '" y1="' + y1 + '" x2="' + x + '" y2="' + y2 + '" stroke="' + C.ink + '" stroke-width="0.5"/>');
    // centre thickness, below the part
    const yct = Y(-R) + 26, zf0 = P.F(P.b), zb0 = P.B(P.b);
    ext(X(zf0), Y(0) + 4, yct + 4); ext(X(zb0), Y(0) + 4, yct + 4); dimH(zf0, zb0, yct, (e.mirror ? 'T ' : 'CT ') + fmtL(zb0 - zf0, 3));
    // edge thickness, above
    if (!e.mirror) { const yet = Y(R) - 18; ext(X(P.zF), Y(R) - 2, yet - 4); ext(X(P.zBo), Y(R) - 2, yet - 4); dimH(P.zF, P.zBo, yet, 'ET ' + fmtL(P.et, 3), true); }
    // diameter, to the right
    const xd = X(zmax) + 34; t.push('<line x1="' + (X(zmax) + 4) + '" y1="' + Y(R) + '" x2="' + (xd + 4) + '" y2="' + Y(R) + '" stroke="' + C.ink + '" stroke-width="0.5"/><line x1="' + (X(zmax) + 4) + '" y1="' + Y(-R) + '" x2="' + (xd + 4) + '" y2="' + Y(-R) + '" stroke="' + C.ink + '" stroke-width="0.5"/>');
    t.push('<line x1="' + xd + '" y1="' + Y(R) + '" x2="' + xd + '" y2="' + Y(-R) + '" stroke="' + C.ink + '" stroke-width="0.7" marker-start="url(#ar' + (forExport ? 'x' : '') + ')" marker-end="url(#ar' + (forExport ? 'x' : '') + ')"/><text transform="translate(' + (xd + 14) + ' ' + Y(0) + ') rotate(-90)" text-anchor="middle" font-size="11" fill="' + C.ink + '">Ø ' + fmtL(m.dia, 2) + '</text>');
    if (P.b > 0) { const xb = X(zmin) - 30; t.push('<line x1="' + xb + '" y1="' + Y(P.b) + '" x2="' + xb + '" y2="' + Y(-P.b) + '" stroke="' + C.ink + '" stroke-width="0.7" marker-start="url(#ar' + (forExport ? 'x' : '') + ')" marker-end="url(#ar' + (forExport ? 'x' : '') + ')"/><text transform="translate(' + (xb - 6) + ' ' + Y(0) + ') rotate(-90)" text-anchor="middle" font-size="11" fill="' + C.ink + '">Ø ' + fmtL(2 * P.b, 2) + ' bore</text>'); }
    // chamfer note
    if (P.cF > 0 || P.cB > 0) { const xa = X(P.zF), ya = Y(R); t.push('<line x1="' + xa + '" y1="' + ya + '" x2="' + (xa - 40) + '" y2="' + (ya - 26) + '" stroke="' + C.ink + '" stroke-width="0.6"/><text x="' + (xa - 44) + '" y="' + (ya - 30) + '" text-anchor="end" font-size="11" fill="' + C.ink + '">' + (P.cF > 0 ? fmtL(P.cF, 2) + ' × ' + fmt(m.chamAng, 0) + '°' : 'no chamfer') + (P.cB > 0 && Math.abs(P.cB - P.cF) > 1e-9 ? ' (back ' + fmtL(P.cB, 2) + ')' : '') + '</text>'); }
    // title block / data table
    const rF = state.rows[e.front], rB = e.mirror ? null : state.rows[e.back];
    const Rtxt = (r) => (r && r.radius ? 'R ' + fmtL(r.radius, 3) + (r.conic ? ', k ' + fmt(r.conic, 4) : '') + ((r.asph || []).some((a) => a) ? ', asphere' : '') : 'flat');
    const rows = [['Element', esc2(e.name)], ['Material', esc2(e.mirror ? (SUBSTRATES.find((s) => s[0] === m.substrate) || ['', 'substrate'])[1] + ' substrate' : String(e.material))],
      ['Surface 1', Rtxt(rF) + (e.mirror ? ' (mirror)' : '') + ', CA Ø ' + fmtL(2 * P.caF, 2)], e.mirror ? ['Back', m.back === 'contour' ? 'follows the front' : 'flat'] : ['Surface 2', Rtxt(rB) + ', CA Ø ' + fmtL(2 * P.caB, 2)],
      ['Thickness', (e.mirror ? 'T ' : 'CT ') + fmtL(P.ct, 3) + ' ' + UL + (e.mirror ? '' : ', ET ' + fmtL(P.et, 3) + ' ' + UL)], ['Mass', fmt(P.mass, 2) + ' g (' + fmt(P.vol / 1000, 3) + ' cm³ at ' + fmt(P.dens, 2) + ' g/cm³)']];
    if (P.cF > 0 || P.cB > 0) rows.push(['Chamfers', 'front ' + fmtL(P.cF, 2) + ', back ' + fmtL(P.cB, 2) + ' ' + UL + ' × ' + fmt(m.chamAng, 0) + '°, fine ground']);
    if (m.stepF > 0 && m.stepFDia > 0) rows.push(['Front step', 'Ø ' + fmtL(m.stepFDia, 2) + ', ' + fmtL(m.stepF, 2) + ' deep']);
    if (m.stepB > 0 && m.stepBDia > 0) rows.push(['Back step', 'Ø ' + fmtL(m.stepBDia, 2) + ', ' + fmtL(m.stepB, 2) + ' deep']);
    { const I = elIso(e, m); rows.push(['Tolerances (' + ISO_GRADES[I.grade].label.toLowerCase() + ')', (e.mirror ? 'T' : 'CT') + ' ±' + fmtL(I.ct, 3) + ' · Ø ' + fmtL(m.dia, 2) + ' +0/−' + fmtL(I.dia, 3)]); if (!e.mirror) rows.push(['Material (ISO 10110)', I.stress + ' · ' + I.bub + ' · ' + I.inh]); rows.push([e.mirror ? 'Mirror face (ISO 10110)' : 'Surface 1 (ISO 10110)', isoSurf(I)]); if (!e.mirror) rows.push(['Surface 2 (ISO 10110)', isoSurf(I)]); }
    const rh = Math.min(22, (Hd - 50) / rows.length), tx = Wd - tw + 4, ty0 = 30; t.push('<rect x="' + (tx - 8) + '" y="' + (ty0 - 16) + '" width="' + (tw - 8) + '" height="' + (rows.length * rh + 14) + '" fill="none" stroke="' + C.line + '"/>');
    rows.forEach(([k, v], i) => t.push('<text x="' + tx + '" y="' + (ty0 + i * rh) + '" font-size="' + (rh < 20 ? 9 : 10) + '" fill="' + C.mute + '">' + k + '</text><text x="' + tx + '" y="' + (ty0 + i * rh + (rh < 20 ? 9.5 : 11)) + '" font-size="' + (rh < 20 ? 10 : 11) + '" fill="' + C.ink + '">' + v + '</text>'));
    t.push('<text x="' + 14 + '" y="' + (Hd - 14) + '" font-size="10" fill="' + C.mute + '">Polartrace · dimensions in ' + (UL === 'in' ? 'inches' : 'mm') + ' · scale ' + (sc >= 1 ? fmt(sc, 2) + ' : 1' : '1 : ' + fmt(1 / sc, 2)) + ' on screen · blue ticks: clear apertures</text>');
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + Wd + ' ' + Hd + '" font-family="IBM Plex Sans, Helvetica, Arial, sans-serif" style="width:100%;height:100%;display:block">' + t.join('') + '<g id="elMeas"></g></svg>';
  }
  const esc2 = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function elMeasureClick(ev) {
    if (!el.measure) return;
    const svg = ev.currentTarget.querySelector('svg'); if (!svg || !el.svgMap || !el.curP) return;
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const { X, Y, sc } = el.svgMap;
    let best = null, bd = 12;
    for (const s of [1, -1]) for (const q of el.curP.pts) { const d = Math.hypot(X(q[1]) - p.x, Y(s * q[0]) - p.y); if (d < bd) { bd = d; best = [q[1], s * q[0]]; } }
    const z = best ? best[0] : (p.x - X(0)) / sc, r = best ? best[1] : (Y(0) - p.y) / sc;
    el.mpts.push([z, r]); if (el.mpts.length > 2) el.mpts = [[z, r]];
    elMeasureDraw();
  }
  function elMeasureDraw() {
    const g = document.getElementById('elMeas'); if (!g || !el.svgMap) return;
    const { X, Y } = el.svgMap, a = el.mpts, acc = 'var(--pick)';
    let s = a.map(([z, r]) => '<circle cx="' + X(z) + '" cy="' + Y(r) + '" r="3.5" fill="' + acc + '"/>').join('');
    if (a.length === 2) {
      const [[z1, r1], [z2, r2]] = a, d = Math.hypot(z2 - z1, r2 - r1);
      s += '<line x1="' + X(z1) + '" y1="' + Y(r1) + '" x2="' + X(z2) + '" y2="' + Y(r2) + '" stroke="' + acc + '" stroke-width="1.4" stroke-dasharray="4 3"/>';
      s += '<text x="' + ((X(z1) + X(z2)) / 2 + 6) + '" y="' + ((Y(r1) + Y(r2)) / 2 - 6) + '" font-size="12" fill="' + acc + '" font-weight="600">' + num(d, 3) + ' mm (Δz ' + num(z2 - z1, 3) + ', Δr ' + num(r2 - r1, 3) + ')</text>';
    }
    g.innerHTML = s;
    const st = $('#elMeasSt'); if (st) st.textContent = el.measure ? (a.length === 2 ? 'Distance ' + num(Math.hypot(a[1][0] - a[0][0], a[1][1] - a[0][1]), 3) + ' mm' : 'click two points (they snap to corners)') : '';
  }

  // ── exports ──
  function elExportStl(all) {
    const L = elList(), e = L[el.sel]; if (!all && !e) return;
    exportCad({ fmt: 'stl_binary', parts: 'bodies', frame: all ? 'global' : 'local', housing: false, rays: false, stop: false, detector: false }, all ? L : [e], fileStem() + (all ? '_elements' : '_' + (e.name || 'element').replace(/\W+/g, '_')));
  }
  function elExportObj() {
    const e = elList()[el.sel]; if (!e) return;
    exportCad({ fmt: 'obj', parts: 'bodies', frame: 'local', housing: false, rays: false, stop: false, detector: false }, [e], fileStem() + '_' + (e.name || 'element').replace(/\W+/g, '_'));
  }
  function elExportDxf() {
    const e = elList()[el.sel]; if (!e) return; const P = elProfile(e); if (P.err && P.err.length) { toast(P.err[0]); return; }
    const o = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '2',
      '0', 'LAYER', '2', 'PROFILE', '70', '0', '62', '7', '6', 'CONTINUOUS', '0', 'LAYER', '2', 'CENTER', '70', '0', '62', '1', '6', 'CONTINUOUS', '0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
    const ln = (x1, y1, x2, y2, layer) => o.push('0', 'LINE', '8', layer, '10', x1.toFixed(6), '20', y1.toFixed(6), '30', '0', '11', x2.toFixed(6), '21', y2.toFixed(6), '31', '0');
    const pts = P.pts, n = pts.length;
    for (const s of [1, -1]) for (let k = 0; k < n; k++) { if (P.tags[k] === 'axis') continue; const a = pts[k], b2 = pts[(k + 1) % n]; ln(a[1], s * a[0], b2[1], s * b2[0], 'PROFILE'); }
    const zs = pts.map((p) => p[1]); ln(Math.min(...zs) - 2, 0, Math.max(...zs) + 2, 0, 'CENTER');
    o.push('0', 'ENDSEC', '0', 'EOF');
    download(fileStem() + '_' + e.name.replace(/\W+/g, '_') + '_profile.dxf', 'image/vnd.dxf', o.join('\r\n') + '\r\n');
  }
  function elExportSvg() {
    if (el.asm && hsCfg().on) { const HS = housing(); if (!HS.err) { download(fileStem() + '_assembly_section.svg', 'image/svg+xml', hsDrawingSvg(HS, true, 900, 520).replace('style="width:100%;height:100%;display:block"', 'width="900" height="520"')); return; } }
    const e = elList()[el.sel]; if (!e) return; const P = elProfile(e); if (P.err && P.err.length) { toast(P.err[0]); return; }
    download(fileStem() + '_' + e.name.replace(/\W+/g, '_') + '_drawing.svg', 'image/svg+xml', elDrawingSvg(e, P, true, 900, 560).replace('style="width:100%;height:100%;display:block"', 'width="900" height="560"').replace('<g id="elMeas"></g>', ''));
  }

  // ═════════ HOUSING: barrel, spacers, retainer and a stop diaphragm around the coaxial lenses ═════════
  // Works in (r, u): u along the axis of the first lens, from its front vertex. Each lens is mapped from its own (r, z)
  // profile. Spacers touch the lenses on their inner corner at a contact radius between the clear aperture and the
  // edge chamfer; their end faces clear the glass by 0.1 mm wherever the glass bulges past the contact plane.
  const HS_MAT = [['al6061', 'Aluminium 6061, black anodised', 2.70], ['brass', 'Brass', 8.50], ['ti', 'Titanium Ti-6Al-4V', 4.43], ['ss303', 'Stainless steel 303', 8.00], ['invar', 'Invar 36', 8.05], ['peek', 'PEEK', 1.32]];
  const hsDefaults = () => ({ on: false, wall: 2, clear: 0.025, load: 'auto', mat: 'al6061', retainer: 2, lip: 1.5, margin: 0.3, tube: 0.6 });
  const hsCfg = () => Object.assign(hsDefaults(), state.housing || {});
  function hsSet(k, v) { state.housing = Object.assign({}, state.housing || {}, { [k]: v }); save(); markDirty(); histRecord(); el.cache.clear(); elDraw(); }
  /** where the vertical line r = rc crosses a closed (r, z) polygon: [zmin, zmax] or null */
  function polyCut(pts, rc) {
    const zs = [];
    for (let k = 0; k < pts.length; k++) {
      const [r1, z1] = pts[k], [r2, z2] = pts[(k + 1) % pts.length];
      if ((r1 - rc) * (r2 - rc) > 0 || Math.abs(r2 - r1) < 1e-12) { if (Math.abs(r1 - rc) < 1e-9) zs.push(z1); continue; }
      const t = (rc - r1) / (r2 - r1); if (t >= 0 && t <= 1) zs.push(z1 + t * (z2 - z1));
    }
    return zs.length ? [Math.min(...zs), Math.max(...zs)] : null;
  }
  function housing() {
    const H = hsCfg(), L = elList(), notes = [], parts = [];
    const lenses = [];
    let ax = null;
    L.forEach((e, idx) => {
      if (e.mirror) { notes.push(e.name + ' is a mirror and is left out of the barrel.'); return; }
      const P = elProfile(e); if (P.err && P.err.length) { notes.push(e.name + ': ' + P.err[0]); return; }
      const fr = frameOf(e.front) || (() => { let z = 0; for (let k = 0; k < e.front; k++) z += Math.abs(state.rows[k].thickness || 0); return { O: [0, 0, z], X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }; })();
      if (!ax) ax = { O: fr.O, X: fr.X, Y: fr.Y, Z: fr.Z };
      const dz = fr.Z[0] * ax.Z[0] + fr.Z[1] * ax.Z[1] + fr.Z[2] * ax.Z[2], d = [fr.O[0] - ax.O[0], fr.O[1] - ax.O[1], fr.O[2] - ax.O[2]];
      const u0 = d[0] * ax.Z[0] + d[1] * ax.Z[1] + d[2] * ax.Z[2], lat = Math.hypot(d[0] - u0 * ax.Z[0], d[1] - u0 * ax.Z[1], d[2] - u0 * ax.Z[2]);
      if (Math.abs(Math.abs(dz) - 1) > 1e-7 || lat > 1e-4) { notes.push(e.name + ' is tilted or decentred and is left out of the barrel.'); return; }
      const k = dz * P.sgn, map = P.pts.map(([r, z]) => [r, u0 + k * z]);
      const us = map.map((p) => p[1]);
      lenses.push({ e, idx, P, k, u0, pts: map, umin: Math.min(...us), umax: Math.max(...us), R: P.R, cham: Math.max(P.cF || 0, P.cB || 0) });
    });
    if (!lenses.length) return { err: 'There are no coaxial lenses to put in a barrel.', notes };
    lenses.sort((a, b) => a.umin - b.umin);
    for (let i = 1; i < lenses.length; i++) if (lenses[i].umin < lenses[i - 1].umax - 1e-6 && polyCut(lenses[i].pts, lenses[i].R * 0.98) && polyCut(lenses[i - 1].pts, lenses[i - 1].R * 0.98) && polyCut(lenses[i].pts, lenses[i].R * 0.98)[0] < polyCut(lenses[i - 1].pts, lenses[i - 1].R * 0.98)[1]) notes.push(lenses[i - 1].e.name + ' and ' + lenses[i].e.name + ' overlap at the edge; they cannot both sit in the barrel as designed.');
    const c = Math.max(0, H.clear), n = lenses.length;
    // loading direction: bores must not grow toward the closed end
    const mism = (dir) => { let m = 0, run = 0; const order = dir === 'front' ? [...lenses].reverse() : lenses; for (const l of order) { if (l.R < run - 1e-9) m++; run = Math.max(run, l.R); } return m; };
    const load = H.load === 'front' || H.load === 'back' ? H.load : (mism('front') <= mism('back') ? 'front' : 'back');
    const bore = new Array(n);
    if (load === 'front') { let run = 0; for (let i = n - 1; i >= 0; i--) { run = Math.max(run, lenses[i].R); bore[i] = run + c; } }
    else { let run = 0; for (let i = 0; i < n; i++) { run = Math.max(run, lenses[i].R); bore[i] = run + c; } }
    // contact radius on each face
    const contact = (l) => {
      const ca = Math.max(l.P.caF, l.P.caB), lim = l.R - l.cham - 0.1;
      const rc = Math.min(lim, ca + Math.max(H.margin, 0));
      if (rc < ca - 1e-9 || lim <= ca) return { rc: Math.max(ca, Math.min(l.R - 0.05, lim)), tight: true };
      return { rc, tight: false };
    };
    lenses.forEach((l) => { const ct = contact(l); l.rc = ct.rc; if (ct.tight) notes.push(l.e.name + ': no room between the clear aperture and the chamfer; the spacers touch it at the clear-aperture edge.'); });
    const faceAt = (l, r, side) => { const cut = polyCut(l.pts, r); return cut ? (side < 0 ? cut[0] : cut[1]) : null; }; // side −1 front (min u), +1 back
    const rowsU = (i) => { // u of row i's vertex along the axis, from the layout
      const s = layoutSurf(i); if (!s || !ax) return null; const d = [s.origin[0] - ax.O[0], s.origin[1] - ax.O[1], s.origin[2] - ax.O[2]]; return d[0] * ax.Z[0] + d[1] * ax.Z[1] + d[2] * ax.Z[2];
    };
    const stops = state.rows.map((r, i) => (r.stop && !r.mirror ? { i, u: rowsU(i), sd: caOf(i) } : null)).filter((s) => s && s.u !== null);
    const lipLen = Math.max(0.5, H.lip), retLen = Math.max(0.8, H.retainer), tubeT = Math.max(0.3, H.tube), gap = 0.1;
    const metal = (pts, name, kind, info) => { let A2 = 0, V = 0; for (let k = 0; k < pts.length; k++) { const [r1, z1] = pts[k], [r2, z2] = pts[(k + 1) % pts.length]; A2 += r1 * z2 - r2 * z1; V += (z2 - z1) * (r1 * r1 + r1 * r2 + r2 * r2); } V = Math.abs(V) * Math.PI / 3;
      const dens = (HS_MAT.find((m) => m[0] === H.mat) || HS_MAT[0])[2];
      parts.push(Object.assign({ name, kind, pts, tags: pts.map(() => kind === 'barrel' ? 'metal' : 'metal2'), ccw: A2 > 0, vol: V, mass: V / 1000 * dens }, info)); };
    /** end face of a ring from rIn to rOut that rests on lens l at its contact radius; dir +1 = the ring lies at larger u */
    const endFace = (l, rIn, rOut, dir) => {
      const u0 = faceAt(l, rIn, dir); if (u0 === null) return null;
      const out = [[rIn, u0]]; let cur = u0;
      for (let s = 1; s <= 16; s++) { const r = rIn + (rOut - rIn) * s / 16, uf = faceAt(l, Math.min(r, l.R - 1e-6), dir); let need = u0; if (uf !== null && r <= l.R) need = dir > 0 ? Math.max(u0, uf + gap) : Math.min(u0, uf - gap); if (Math.abs(need - cur) > 1e-6) { out.push([r - (rOut - rIn) / 16 * 0.0001, cur]); out.push([r - (rOut - rIn) / 16 * 0.0001, need]); cur = need; } }
      out.push([rOut, cur]);
      return out;
    };
    const spacers = [];
    // a lens narrower than its bore gets a centring sleeve; the bore-to-lens gap is filled by it
    const edgeU = (l, side) => { const us = l.pts.filter((q) => q[0] >= l.R - 1e-6).map((q) => q[1]); return us.length ? (side < 0 ? Math.min(...us) : Math.max(...us)) : (side < 0 ? l.umin : l.umax); };
    lenses.forEach((l, i) => {
      const gapR = bore[i] - c - (l.R + c);
      if (gapR > 0.25) {
        const u1 = edgeU(l, -1), u2 = edgeU(l, 1);
        metal([[l.R + c, u1], [bore[i] - c, u1], [bore[i] - c, u2], [l.R + c, u2]], 'Sleeve, ' + l.e.name, 'sleeve', { od: 2 * (bore[i] - c), id: 2 * (l.R + c), len: u2 - u1 });
      } else if (gapR > 1e-6) notes.push(l.e.name + ' is ' + num(gapR * 2, 3) + ' mm under its bore: shim it, or hold it with an RTV bead.');
    });
    for (let i = 0; i + 1 < n; i++) {
      const a = lenses[i], b = lenses[i + 1], rOut = Math.max(bore[i], bore[i + 1]) - c;
      if (a.e.back === b.e.front) { notes.push(a.e.name + ' and ' + b.e.name + ' are cemented: they go into the barrel as one unit, seated on the larger element.'); continue; }
      const fa = endFace(a, a.rc, rOut, 1), fb = endFace(b, b.rc, rOut, -1);
      if (!fa || !fb) { notes.push('Could not find where a spacer touches ' + a.e.name + ' or ' + b.e.name + '.'); continue; }
      const len = fb[0][1] - fa[0][1], uaOut = Math.max(...fa.map((q) => q[1])), ubOut = Math.min(...fb.map((q) => q[1]));
      if (len < 0.05 || ubOut - uaOut < 0.05) { notes.push(a.e.name + ' and ' + b.e.name + ' touch or nearly touch (' + num(Math.min(len, ubOut - uaOut), 3) + ' mm at the spacer): no spacer fits; cement them or let them touch on a ground annulus.'); continue; }
      if (len < 0.3) notes.push('The spacer between ' + a.e.name + ' and ' + b.e.name + ' is only ' + num(len, 3) + ' mm long at its contact: hard to make; consider a shim or a longer air gap.');
      if (rOut - Math.max(a.rc, b.rc) < 0.4) notes.push('The spacer between ' + a.e.name + ' and ' + b.e.name + ' has a wall under 0.4 mm.');
      const st = stops.find((s2) => s2.u > fa[0][1] + 0.2 && s2.u < fb[0][1] - 0.2 && s2.sd < Math.min(a.rc, b.rc) - 0.2);
      const lip = st ? { u: st.u, r: st.sd, t: Math.min(0.5, (fb[0][1] - fa[0][1]) / 3) } : null;
      const pts = [];
      for (const q of fa) pts.push(q);
      for (let k = fb.length - 1; k >= 0; k--) pts.push(fb[k]);
      // inner wall from b back to a; a step halfway when the two contact radii differ
      const um = (fb[0][1] + fa[0][1]) / 2;
      if (lip) {
        const r1 = b.rc, r2 = a.rc, lu = lip.u;
        pts.push([r1, lu + lip.t / 2]); pts.push([lip.r, lu + lip.t / 2]); pts.push([lip.r, lu - lip.t / 2]); pts.push([r2, lu - lip.t / 2]);
      } else if (Math.abs(a.rc - b.rc) > 1e-6) { pts.push([b.rc, um]); pts.push([a.rc, um]); }
      metal(pts, 'Spacer ' + (spacers.length + 1) + (lip ? ' with stop' : ''), 'spacer', { od: 2 * rOut, id: 2 * Math.min(a.rc, b.rc), len, stop: lip ? 2 * lip.r : null, between: [a.e.name, b.e.name] });
      spacers.push({ i, ua: fa[0][1], ub: fb[0][1], step: bore[i] !== bore[i + 1] ? (bore[i] > bore[i + 1] ? edgeU(b, -1) - 0.05 : edgeU(a, 1) + 0.05) : null });
    }
    // closed end: a shoulder lip; open end: a retaining ring
    const first = lenses[0], last = lenses[n - 1];
    const shoulderL = load === 'front' ? last : first, retL = load === 'front' ? first : last, sDir = load === 'front' ? 1 : -1;
    const shoulderFace = endFace(shoulderL, shoulderL.rc, (load === 'front' ? bore[n - 1] : bore[0]) - 0.0001, sDir);
    const retBore = load === 'front' ? bore[0] : bore[n - 1];
    const retFace = endFace(retL, retL.rc, retBore - c, -sDir);
    const rMax = Math.max(...bore), Ro = rMax + Math.max(0.8, H.wall);
    const segs = lenses.map((l, i) => [l.umin, l.umax, bore[i]]);
    const retU = retFace ? retFace.map((p) => p[1]) : [load === 'front' ? first.umin : last.umax];
    const uEnd = sDir > 0 ? Math.min(...retU) - retLen : Math.max(...retU) + retLen;
    const uOpen = uEnd - sDir * 0.5;
    const uShoulder = shoulderFace ? shoulderFace[0][1] : (load === 'front' ? last.umax : first.umin);
    const uClosed = uShoulder + sDir * lipLen;
    // bore step positions: between consecutive lenses, the step sits at the middle of the spacer's contact span
    const boreAt = []; // [[u, r]] walking from the open end to the shoulder
    const ord = load === 'front' ? segs.map((s, i) => i) : segs.map((s, i) => n - 1 - i);
    let uCur = uOpen; boreAt.push([uCur, bore[ord[0]]]);
    for (let j = 0; j + 1 < ord.length; j++) {
      const a = ord[j], b = ord[j + 1]; if (Math.abs(bore[a] - bore[b]) < 1e-9) continue;
      const i0 = Math.min(a, b), sp = spacers.find((q) => q.i === i0);
      const um = sp && sp.step !== null ? sp.step : (load === 'front' ? lenses[b].umin : lenses[b].umax);
      boreAt.push([um, bore[a]]); boreAt.push([um, bore[b]]);
    }
    // barrel polygon in (r, u): outside from the open end to the closed end, the end face, the shoulder lip, the stepped bore back
    const bp = [];
    const lipFace = shoulderFace ? shoulderFace.map(([r, u]) => [r, u]) : [[shoulderL.rc, uShoulder], [bore[ord[ord.length - 1]], uShoulder]];
    bp.push([Ro, uOpen]); bp.push([Ro, uClosed]); bp.push([shoulderL.rc, uClosed]);
    for (const p of lipFace) bp.push(p);
    const lastBore = bore[ord[ord.length - 1]];
    for (let k = boreAt.length - 1; k >= 0; k--) bp.push(boreAt[k]);
    void lastBore;
    // orient so u increases in one sense; the polygon is closed implicitly
    metal(load === 'front' ? bp : bp.slice().reverse(), 'Barrel', 'barrel', { od: 2 * Ro, bores: [...new Set(bore.map((b) => +(2 * b).toFixed(3)))], len: Math.abs(uClosed - uOpen), load });
    if (retFace) {
      const rp = retFace.slice();
      rp.push([retBore - c, uEnd]); rp.push([retL.rc, uEnd]);
      metal(rp, 'Retaining ring', 'retainer', { od: 2 * (retBore - c), id: 2 * retL.rc, len: retLen, thread: 'M' + num(2 * retBore + 1, 1) + ' × 0.5 fine thread (suggested)' });
    }
    const fr = ax ? Object.assign({}, ax, { s: 1 }) : null;
    return { parts, lenses, notes, frame: fr, load, bore, Ro, H, stopsUsed: spacers.length };
  }
  function hsMeshes(HS) {
    const out = [];
    for (const p of HS.parts) {
      const key = 'hs:' + JSON.stringify([p.pts.length, p.pts[0], p.pts[p.pts.length - 1], p.name, el.section, HS.H]);
      let g = el.cache.get(key);
      if (!g) { g = revolve(Object.assign({}, p, { F: null }), { mirror: false }, 96, el.section ? Math.PI : 0, el.section ? 2.5 * Math.PI : 2 * Math.PI); el.cache.set(key, g); }
      out.push({ p, g, f: HS.frame });
    }
    return out;
  }
  function hsTable(HS) {
    const rows = HS.parts.map((p) => [p.name, p.kind === 'barrel' ? 'OD ' + lenNum(p.od, 2) + ', bores Ø ' + p.bores.map((b) => lenNum(b, 2)).join(' / ') : 'OD ' + lenNum(p.od, 2) + ', ID ' + lenNum(p.id, 2) + (p.stop ? ', stop Ø ' + lenNum(p.stop, 2) : ''), lenNum(p.len, 2), num(p.mass, 2)]);
    return stTable(['Part', 'Diameters (' + lenUnit() + ')', 'Length (' + lenUnit() + ')', 'Mass (g)'], rows);
  }
  function hsExportStl() {
    const HS = housing(); if (HS.err) { toast(HS.err); return; }
    exportCad({ fmt: 'stl_binary', parts: 'bodies', frame: 'global', housing: true, rays: false, stop: false, detector: false }, [], fileStem() + '_housing');
  }


  // ═════════ ISO 10110 CALLOUTS AND A ROUGH COST ESTIMATE ═════════
  const ISO_GRADES = {
    commercial: { label: 'Commercial', ct: 0.1, dia: 0.1, pow: 5, irr: 1, wedge: 3, sd: '5/5×0.25', stress: '0/20', bub: '1/3×0.25', inh: '2/1;3', mult: 1 },
    precision: { label: 'Precision', ct: 0.05, dia: 0.05, pow: 3, irr: 0.5, wedge: 1, sd: '5/3×0.16', stress: '0/10', bub: '1/2×0.16', inh: '2/2;2', mult: 1.9 },
    high: { label: 'High precision', ct: 0.025, dia: 0.025, pow: 1, irr: 0.25, wedge: 0.5, sd: '5/2×0.1', stress: '0/6', bub: '1/1×0.1', inh: '2/3;1', mult: 3.6 },
  };
  function elIso(e, m) {
    const g = ISO_GRADES[m.grade] || ISO_GRADES.commercial, o = m.iso || {};
    const pick = (k) => (o[k] !== undefined && o[k] !== null && o[k] !== '' ? o[k] : g[k]);
    return { grade: m.grade && ISO_GRADES[m.grade] ? m.grade : 'commercial', ct: +pick('ct'), dia: +pick('dia'), pow: +pick('pow'), irr: +pick('irr'), wedge: +pick('wedge'), sd: String(pick('sd')), stress: g.stress, bub: g.bub, inh: g.inh, mult: g.mult };
  }
  const isoSurf = (I) => '3/' + num(I.pow, I.pow % 1 ? 1 : 0) + '(' + num(I.irr, I.irr < 1 ? 2 : 0) + ') · 4/' + num(I.wedge, I.wedge % 1 ? 1 : 0) + '′ · ' + I.sd;
  // glass price per kg, 2026 USD, by family (a rough guide for comparing options, not a quote)
  function glassPrice(name) {
    const k = String(name || '').toUpperCase();
    if (/CAF2|FLUORITE/.test(k)) return 900; if (/SAPPHIRE|AL2O3/.test(k)) return 600; if (/ZNSE/.test(k)) return 1500; if (/^GE\b|GERMAN/.test(k)) return 2000; if (/^SI\b|SILICON/.test(k)) return 500;
    if (/SIO2|SILICA|QUARTZ/.test(k)) return 90; if (/ZERODUR|ULE/.test(k)) return 400;
    if (/LA|LASF|LAK|LAF|TAF|NBF|TAC|S-LAH|S-NBH/.test(k)) return 160; if (/SF|FD|S-TIH|S-NPH|FDS/.test(k)) return 110; if (/BAK|BAF|SK|SSK|BSM|PSK|KZF|BAL/.test(k)) return 70; if (/FK|FCD|S-FPL|PK/.test(k)) return 220;
    return 45;
  }
  /** a per-part cost model: blank, surfacing, centring and edging, coating, and set-up spread over the lot */
  function elCost(e, P, m, qty) {
    const I = elIso(e, m), D = m.dia, R = D / 2, rows = e.mirror ? [state.rows[e.front]] : [state.rows[e.front], state.rows[e.back]];
    const price = e.mirror ? ({ zerodur: 400, silica: 90, bk7: 45, ule: 400, al6061: 15, sic: 1200 }[m.substrate] || 100) : glassPrice(e.material);
    const thick = Math.max(P.ct, P.et || 0, (P.zBo - P.zF) || 0) + 2, blankG = Math.PI * (R + 1.5) ** 2 * thick / 1000 * P.dens;
    const mat = blankG / 1000 * price * 1.6;
    let surf = 0, setup = 400, lines = [];
    rows.forEach((r, i) => {
      const flat = !r.radius, asph = (r.kind && r.kind !== 'standard') || r.conic || (r.asph || []).some((x) => x);
      let c = 18 * (1 + Math.pow(D / 25, 1.3)) * I.mult * (flat ? 0.8 : 1) * (asph ? 8 : 1);
      if (e.mirror && i === 0) c *= 1.2;
      surf += c; setup += asph ? 1500 : flat ? 60 : 150;
      lines.push(['Surface ' + (i + 1) + (asph ? ' (asphere)' : flat ? ' (flat)' : ''), c]);
    });
    if (!e.mirror) { const back = rows[1]; void back; }
    const edge = (e.mirror ? 8 : 12) * (1 + D / 50) * (I.grade === 'commercial' ? 1 : I.grade === 'precision' ? 1.5 : 2.2);
    const coats = rows.filter((r) => r.coating).length, coat = coats * 10 * (1 + D / 50);
    const unitVar = mat + surf + edge + coat, unit = unitVar + setup / Math.max(1, qty);
    return { unit, lot: unit * qty, mat, surf, edge, coat, setup, lines, blankG, price, I, qty };
  }
  function isoForm(e, P, m) {
    const I = elIso(e, m), set = (k) => (v) => { const iso = Object.assign({}, m.iso || {}); if (v === null || v === '') delete iso[k]; else iso[k] = v; elSet(e, 'iso', Object.keys(iso).length ? iso : null); };
    const qty = state.costQty || 10, C = elCost(e, P, m, qty), usd = (x) => '$' + (x >= 100 ? Math.round(x).toLocaleString() : x.toFixed(2));
    return [
      h('div', { class: 'subh', style: 'grid-column:1/-1;margin-top:6px' }, 'Tolerances and finish (ISO 10110)'),
      select('Grade', I.grade, Object.entries(ISO_GRADES).map(([k, g]) => [k, g.label]), (v) => { const mm = Object.assign({}, state.rows[e.front].mech || {}); delete mm.iso; mm.grade = v; state.rows[e.front].mech = mm; save(); markDirty(); histRecord(); elDraw(); }, 'iso-grade'),
      field('Centre thickness ± (mm)', I.ct, (v) => set('ct')(v > 0 ? v : null), { id: 'iso-ct' }), field('Diameter −(mm)', I.dia, (v) => set('dia')(v > 0 ? v : null), { id: 'iso-dia' }),
      field('3/ power (fringes)', I.pow, (v) => set('pow')(v >= 0 ? v : null), { id: 'iso-pow' }), field('3/ irregularity (fringes)', I.irr, (v) => set('irr')(v >= 0 ? v : null), { id: 'iso-irr' }),
      field('4/ wedge (arcmin)', I.wedge, (v) => set('wedge')(v >= 0 ? v : null), { id: 'iso-wedge' }), field('5/ surface imperfections', I.sd, (v) => set('sd')(String(v || '').trim() ? (/^5\//.test(v) ? v : '5/' + v) : null), { id: 'iso-sd', text: true }),
      h('p', { class: 'hint', style: 'grid-column:1/-1;margin:2px 0' }, 'Material: ' + I.stress + ' (stress birefringence, nm/cm) · ' + I.bub + ' (bubbles) · ' + I.inh + ' (inhomogeneity and striae). Fringes at 546 nm; the callouts appear in the drawing’s table.'),
      h('div', { class: 'subh', style: 'grid-column:1/-1;margin-top:6px' }, 'Cost estimate'),
      select('Quantity', String(qty), [['1', '1 (prototype)'], ['10', '10'], ['100', '100'], ['1000', '1,000']], (v) => { state.costQty = +v; save(); elDraw(); }, 'cost-qty'),
      h('div', { style: 'grid-column:1/-1' }, stTable(['Item', 'Each', 'Note'], [
        ['Blank', usd(C.mat), num(C.blankG, 1) + ' g at about $' + C.price + '/kg, with cutting waste'],
        ...C.lines.map(([k, v]) => [k, usd(v), I.grade + ' grade']),
        ['Centring and edging', usd(C.edge), 'with chamfers'],
        ['Coating', usd(C.coat), C.coat ? 'AR on the coated faces' : 'none in the design'],
        ['Set-up and tooling', usd(C.setup / qty), usd(C.setup) + ' per lot, shared by ' + qty]])),
      h('p', { style: 'grid-column:1/-1;margin:4px 0 0' }, h('b', null, usd(C.unit) + ' each'), ', ' + usd(C.lot) + ' for ' + qty.toLocaleString() + '.'),
      h('p', { class: 'hint', style: 'grid-column:1/-1;margin:2px 0' }, 'A rough model for comparing options (grade, glass, aspheres, quantity) in 2026 US dollars; real quotes vary by a factor of two or more. Ask a shop before you commit.')];
  }

  function hsForm() {
    const H = hsCfg(), HS = el.lastHS && !el.lastHS.err ? el.lastHS : housing();
    const nf = (label, k, title) => field(label, H[k], (v) => { if (v === null || !Number.isFinite(+v)) return; hsSet(k, +v); }, { id: 'hs-' + k, title });
    const out = [h('div', { class: 'subh', style: 'grid-column:1/-1' }, 'Housing'),
      select('Load the lenses from', H.load, [['auto', HS.load ? 'Automatic (' + (HS.load === 'front' ? 'front' : 'back') + ')' : 'Automatic'], ['front', 'The front'], ['back', 'The back']], (v) => hsSet('load', v), 'hs-load'),
      select('Material', H.mat, HS_MAT.map((m) => [m[0], m[1]]), (v) => hsSet('mat', v), 'hs-mat'),
      nf('Barrel wall (mm)', 'wall'), nf('Radial clearance (mm)', 'clear'), nf('Contact past the clear aperture (mm)', 'margin'),
      nf('Retaining ring length (mm)', 'retainer'), nf('Shoulder lip (mm)', 'lip')];
    if (HS.err) out.push(h('p', { class: 'hint', style: 'grid-column:1/-1;color:var(--bad)' }, HS.err));
    else {
      out.push(h('div', { style: 'grid-column:1/-1' }, hsTable(HS)));
      const mass = HS.parts.reduce((a, p) => a + p.mass, 0) + HS.lenses.reduce((a, l) => a + l.P.mass, 0);
      out.push(h('p', { class: 'hint', style: 'grid-column:1/-1;margin:2px 0' }, 'Loaded from the ' + HS.load + '; ' + HS.lenses.length + ' lenses, ' + HS.parts.length + ' metal parts; assembly mass ' + num(mass, 1) + ' g.'));
    }
    if (HS.notes && HS.notes.length) out.push(h('ul', { class: 'elchecks', style: 'grid-column:1/-1' }, ...HS.notes.map((t) => h('li', { class: 'warn' }, t))));
    out.push(h('div', { class: 'acts', style: 'grid-column:1/-1' }, h('button', { class: 'btn', type: 'button', id: 'hs-stl', onclick: hsExportStl }, 'Housing STL'), h('button', { class: 'btn', type: 'button', id: 'hs-step', onclick: () => elExportStep(true) }, 'Lenses and housing, STEP')));
    return out;
  }
  // ═════════ STEP (AP214) SOLIDS: elements with their mechanical features, and the housing ═════════
  // Each part is a solid of revolution: one face per run of its half-profile. Straight runs become planes, cylinders and
  // cones; spherical optical surfaces become exact spheres; aspheres and freeforms become surfaces of revolution of a
  // cubic B-spline through the sampled profile. Faces meet at circular edges; no seams are written (readers add them).
  function stepWriter() {
    const L = []; let id = 0;
    const R = (x) => { let v = Math.abs(x) < 1e-12 ? 0 : +(+x).toPrecision(13); let s = String(v); if (/e/i.test(s)) { let [m, e] = s.split(/e/i); if (!m.includes('.')) m += '.'; s = m + 'E' + e; } else if (!s.includes('.')) s += '.'; return s; };
    const add = (txt) => { id++; L.push('#' + id + '=' + txt + ';'); return '#' + id; };
    const str = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, '_') + "'";
    const pt = (p) => add('CARTESIAN_POINT(\'\',(' + p.map(R).join(',') + '))');
    const dir = (d) => { const n = Math.hypot(d[0], d[1], d[2]) || 1; return add('DIRECTION(\'\',(' + d.map((x) => R(x / n)).join(',') + '))'); };
    const ax2 = (o, z, x) => add('AXIS2_PLACEMENT_3D(\'\',' + pt(o) + ',' + dir(z) + ',' + dir(x) + ')');
    return { L, add, R, str, pt, dir, ax2 };
  }
  const v3 = { add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] };
  /** body = { name, pts [[r,z]], tags, ccw, frame {O,X,Y,Z,s}, spheres { tag: {zc, R} }, colour [r,g,b] } → solid entity id */
  function stepSolid(W, body) {
    const f = body.frame, A = v3.mul(f.Z, f.s), X = f.X, O = f.O, pts = body.pts, n = pts.length, eps = 1e-9;
    // an edge k (pts[k] → pts[k+1]) belongs to the feature named at its end point
    const tags = pts.map((_, k) => (body.tags[k + 1] !== undefined ? body.tags[k + 1] : body.tags[(k + 1) % n]));
    const G = (r, z) => v3.add(O, v3.add(v3.mul(X, r), v3.mul(A, z)));
    const axisPt = (z) => v3.add(O, v3.mul(A, z));
    // runs of edges: [k0, k1] inclusive edge indices; an edge k joins pts[k] → pts[k+1]
    const straight = (k) => true && k;
    void straight;
    const edgeOk = (k) => tags[k] !== 'axis' && !(pts[k][0] < eps && pts[(k + 1) % n][0] < eps) && Math.hypot(pts[(k + 1) % n][0] - pts[k][0], pts[(k + 1) % n][1] - pts[k][1]) > 1e-10;
    const curved = (tg) => /^optic|^face-/.test(tg);
    const runs = [];
    for (let k = 0; k < n; k++) {
      if (!edgeOk(k)) continue;
      const last = runs[runs.length - 1];
      const prevK = last ? last[1] : -9;
      if (last && prevK === k - 1 && tags[k] === tags[prevK]) {
        // same tag: extend a curved run always; a straight run only when collinear
        const [a0, a1] = [pts[last[0]], pts[(last[0] + 1) % n]], b1 = pts[(k + 1) % n];
        const cr = (a1[0] - a0[0]) * (b1[1] - a0[1]) - (a1[1] - a0[1]) * (b1[0] - a0[0]);
        const len = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]) * Math.hypot(b1[0] - a0[0], b1[1] - a0[1]) || 1;
        if (curved(tags[k]) || Math.abs(cr) / len < 1e-9) { last[1] = k; continue; }
      }
      runs.push([k, k]);
    }
    // a curved run that is in fact collinear is straight
    const runPts = (rn) => { const out = []; for (let k = rn[0]; k <= rn[1]; k++) out.push(pts[k]); out.push(pts[(rn[1] + 1) % n]); return out; };
    // circles at run ends
    const circ = new Map();
    const circleAt = (k) => {
      const p = pts[k % n]; if (p[0] < 1e-9) return null;
      const key = k % n; if (circ.has(key)) return circ.get(key);
      const c = W.add('CIRCLE(\'\',' + W.ax2(axisPt(p[1]), A, X) + ',' + W.R(p[0]) + ')');
      const vtx = W.add('VERTEX_POINT(\'\',' + W.pt(G(p[0], p[1])) + ')');
      const e = W.add('EDGE_CURVE(\'\',' + vtx + ',' + vtx + ',' + c + ',.T.)');
      circ.set(key, e); circV.set(key, vtx); return e;
    };
    const circV = new Map();
    const Yc = v3.cross(A, X); // circle direction at angle 0
    const faces = [];
    for (const rn of runs) {
      const P = runPts(rn), a = P[0], b = P[P.length - 1], k0 = rn[0];
      // outward normal (2D) of the first edge of the run, and of the last
      const en = (p, q) => { const dr = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dr, dz) || 1; return body.ccw ? [dz / l, -dr / l] : [-dz / l, dr / l]; };
      const n3 = (nn) => v3.add(v3.mul(X, nn[0]), v3.mul(A, nn[1]));
      const nA = n3(en(P[0], P[1])), nB = n3(en(P[P.length - 2], P[P.length - 1]));
      const isLine = P.length === 2 || P.every((q) => Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) <= 1e-9 * (Math.hypot(b[0] - a[0], b[1] - a[1]) ** 2 + 1e-30));
      let surf, nat, seamCurve = null;
      const mid = P[Math.floor(P.length / 2)], mid3 = G(mid[0], mid[1]), nMid = n3(en(P[Math.max(0, Math.floor(P.length / 2) - 1)], P[Math.max(1, Math.floor(P.length / 2))]));
      const sph = body.spheres && body.spheres[tags[k0]];
      if (isLine && Math.abs(b[1] - a[1]) < 1e-10) { surf = W.add('PLANE(\'\',' + W.ax2(axisPt(a[1]), A, X) + ')'); nat = A; }
      else if (isLine && Math.abs(b[0] - a[0]) < 1e-10) { surf = W.add('CYLINDRICAL_SURFACE(\'\',' + W.ax2(axisPt(a[1]), A, X) + ',' + W.R(a[0]) + ')'); nat = X; }
      else if (isLine) {
        const dr = b[0] - a[0], dz = b[1] - a[1], D = v3.mul(A, Math.sign(dr * dz)), al = Math.atan(Math.abs(dr) / Math.abs(dz));
        surf = W.add('CONICAL_SURFACE(\'\',' + W.ax2(axisPt(a[1]), D, X) + ',' + W.R(a[0]) + ',' + W.R(al) + ')');
        nat = v3.sub(v3.mul(X, Math.cos(al)), v3.mul(D, Math.sin(al)));
      } else if (sph && Math.abs(Math.hypot(mid[0], mid[1] - sph.zc) - sph.R) < 1e-6 * Math.max(1, sph.R)) {
        surf = W.add('SPHERICAL_SURFACE(\'\',' + W.ax2(axisPt(sph.zc), A, X) + ',' + W.R(sph.R) + ')');
        nat = v3.sub(mid3, axisPt(sph.zc));
      } else {
        const deg = Math.min(3, P.length - 1), m = P.length, nk = m - deg + 1, kn = [], mult = [];
        for (let i = 0; i < nk; i++) { kn.push(i / (nk - 1)); mult.push(i === 0 || i === nk - 1 ? deg + 1 : 1); }
        const cps = P.map((q) => W.pt(G(q[0], q[1])));
        seamCurve = W.add('B_SPLINE_CURVE_WITH_KNOTS(\'\',' + deg + ',(' + cps.join(',') + '),.UNSPECIFIED.,.F.,.F.,(' + mult.join(',') + '),(' + kn.map(W.R).join(',') + '),.UNSPECIFIED.)');
        const a1 = W.add('AXIS1_PLACEMENT(\'\',' + W.pt(O) + ',' + W.dir(A) + ')');
        surf = W.add('SURFACE_OF_REVOLUTION(\'\',' + seamCurve + ',' + a1 + ')');
        const im = Math.max(1, Math.floor(P.length / 2)), tan = n3([P[im][0] - P[im - 1][0], P[im][1] - P[im - 1][1]]);
        nat = v3.cross(v3.cross(A, v3.sub(mid3, O)), tan);
      }
      const bounds = [];
      const oe = (e, flag) => W.add('ORIENTED_EDGE(\'\',*,*,' + e + ',' + (flag ? '.T.' : '.F.') + ')');
      const flagAt = (nrm, into) => v3.dot(v3.cross(nrm, Yc), into) > 0;
      const intoA = n3([P[1][0] - P[0][0], P[1][1] - P[0][1]]), intoB = n3([P[P.length - 2][0] - b[0], P[P.length - 2][1] - b[1]]);
      const eA = circleAt(k0), eB = circleAt(rn[1] + 1);
      if (!eA && !eB) continue;
      if (seamCurve) {
        const vA = eA ? circV.get(k0 % n) : W.add('VERTEX_POINT(\'\',' + W.pt(G(a[0], a[1])) + ')');
        const vB = eB ? circV.get((rn[1] + 1) % n) : W.add('VERTEX_POINT(\'\',' + W.pt(G(b[0], b[1])) + ')');
        const seam = W.add('EDGE_CURVE(\'\',' + vA + ',' + vB + ',' + seamCurve + ',.T.)');
        const fA = eA ? flagAt(nA, intoA) : null, fB = eB ? flagAt(nB, intoB) : null;
        const lp = [];
        if (eA) lp.push(oe(eA, fA));
        lp.push(oe(seam, true));
        if (eB) lp.push(oe(eB, fB));
        lp.push(oe(seam, false));
        bounds.push(W.add('EDGE_LOOP(\'\',(' + lp.join(',') + '))'));
      } else {
        if (eA) bounds.push(W.add('EDGE_LOOP(\'\',(' + oe(eA, flagAt(nA, intoA)) + '))'));
        if (eB) bounds.push(W.add('EDGE_LOOP(\'\',(' + oe(eB, flagAt(nB, intoB)) + '))'));
      }
      const same = v3.dot(nat, nMid) > 0;
      const bnd = bounds.map((lp, i) => W.add((i === 0 ? 'FACE_OUTER_BOUND' : 'FACE_BOUND') + '(\'\',' + lp + ',.T.)'));
      faces.push(W.add('ADVANCED_FACE(\'\',(' + bnd.join(',') + '),' + surf + ',' + (same ? '.T.' : '.F.') + ')'));
    }
    const shell = W.add('CLOSED_SHELL(\'\',(' + faces.join(',') + '))');
    return W.add('MANIFOLD_SOLID_BREP(' + W.str(body.name) + ',' + shell + ')');
  }
  function stepFile(bodies, title) {
    const W = stepWriter();
    const ac = W.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
    W.add("APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000," + ac + ')');
    const pc = W.add("PRODUCT_CONTEXT(''," + ac + ",'mechanical')");
    const pr = W.add('PRODUCT(' + W.str(title) + ',' + W.str(title) + ",'',(" + pc + '))');
    const pdf = W.add("PRODUCT_DEFINITION_FORMATION('',''," + pr + ')');
    const pdc = W.add("PRODUCT_DEFINITION_CONTEXT('part definition'," + ac + ",'design')");
    const pd = W.add("PRODUCT_DEFINITION('design',''," + pdf + ',' + pdc + ')');
    const pds = W.add("PRODUCT_DEFINITION_SHAPE(''," + "''," + pd + ')');
    const lu = W.add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
    const au = W.add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
    const su = W.add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
    const um = W.add("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06)," + lu + ",'distance_accuracy_value','confusion accuracy')");
    const ctx = W.add('(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((' + um + '))GLOBAL_UNIT_ASSIGNED_CONTEXT((' + lu + ',' + au + ',' + su + "))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))");
    const origin = W.ax2([0, 0, 0], [0, 0, 1], [1, 0, 0]);
    const solids = [], styled = [];
    for (const b of bodies) {
      // solids written by the engine (prisms, cubes, tilted and freeform parts): its entities, renumbered after ours
      const ids = b.raw ? (() => { const base = W.L.length; for (const l of b.raw.entities) W.add(l.replace(/#(\d+)/g, (m, n) => '#' + (+n + base))); return b.raw.solids.map((n) => '#' + (n + base)); })() : [stepSolid(W, b)];
      for (const s of ids) {
      solids.push(s);
      if (b.colour) {
        const col = W.add("COLOUR_RGB(''," + b.colour.map(W.R).join(',') + ')');
        const fasc = W.add("FILL_AREA_STYLE_COLOUR(''," + col + ')'), fas = W.add("FILL_AREA_STYLE('',(" + fasc + '))'), ssfa = W.add('SURFACE_STYLE_FILL_AREA(' + fas + ')');
        const sss = W.add("SURFACE_SIDE_STYLE('',(" + ssfa + '))'), ssu = W.add('SURFACE_STYLE_USAGE(.BOTH.,' + sss + ')'), psa = W.add('PRESENTATION_STYLE_ASSIGNMENT((' + ssu + '))');
        styled.push(W.add("STYLED_ITEM('color',(" + psa + '),' + s + ')'));
      }
      }
    }
    const rep = W.add("ADVANCED_BREP_SHAPE_REPRESENTATION(''," + '(' + solids.concat([origin]).join(',') + '),' + ctx + ')');
    W.add('SHAPE_DEFINITION_REPRESENTATION(' + pds + ',' + rep + ')');
    if (styled.length) W.add("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(" + styled.join(',') + '),' + ctx + ')');
    const now = new Date().toISOString().slice(0, 19);
    return 'ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((' + W.str(title + ': optical elements as solids') + "),'2;1');\nFILE_NAME(" + W.str(title) + ",'" + now + "',(''),(''),'Polartrace','Polartrace','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n" + W.L.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n';
  }
  /** sphere centres of an element's optical faces in its own (r, z) */
  function elSpheres(e, P) {
    const out = {}, sph = (row) => row && (row.kind || 'standard') === 'standard' && row.radius && !(row.conic) && !(row.asph || []).some((x) => x) ? row.radius : null;
    const rF = sph(state.rows[e.front]); if (rF) out['optic-f'] = { zc: P.sgn * rF, R: Math.abs(rF) };
    if (!e.mirror) { const rB = sph(state.rows[e.back]); if (rB) out['optic-b'] = { zc: Math.abs(state.rows[e.front].thickness || 0) + P.sgn * rB, R: Math.abs(rB) }; }
    else if (P.m.back === 'contour' && rF) out['optic-b'] = { zc: P.sgn * rF + P.m.thick, R: Math.abs(rF) };
    return out;
  }
  /** a round lens or mirror on one axis with surfaces of revolution: written from its Elements-tab profile (edges, bores, chamfers) */
  const elRevolvable = (e) => elCoaxial(e) && [e.front].concat(e.mirror ? [] : [e.back]).every((i) => ['standard', 'qcon'].includes(state.rows[i].kind || 'standard'));
  let stepErr = null, stepSkipped = [];
  function stepBodies(withHousing) {
    const bodies = [], viaEngine = []; stepErr = null; stepSkipped = [];
    elList().forEach((e) => {
      if (!elRevolvable(e)) { viaEngine.push(e.front); return; }
      const P = elProfile(e); if (P.err && P.err.length) { stepSkipped.push(e.name + ': ' + P.err[0]); return; }
      const fr = frameOf(e.front) || (() => { let z = 0; for (let k = 0; k < e.front; k++) z += Math.abs(state.rows[k].thickness || 0); return { O: [0, 0, z], X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }; })();
      bodies.push({ name: e.name, pts: P.pts, tags: P.tags, ccw: P.ccw, frame: Object.assign({}, fr, { s: P.sgn }), spheres: elSpheres(e, P), colour: e.mirror ? [0.78, 0.8, 0.84] : [0.62, 0.78, 0.95] });
    });
    if (viaEngine.length) {
      let r; try { r = call(cadReq('cad_export', { format: 'step', step_fragment: true, rows: viaEngine })); } catch (err) { r = { error: err.message }; }
      if (r.error) stepErr = r.error; else bodies.push({ raw: r, colour: [0.62, 0.78, 0.95] });
    }
    if (withHousing) { const HS = housing(); if (!HS.err) for (const p of HS.parts) bodies.push({ name: p.name, pts: p.pts, tags: p.pts.map(() => 'metal'), ccw: p.ccw, frame: HS.frame, colour: p.kind === 'barrel' ? [0.2, 0.21, 0.23] : [0.55, 0.57, 0.6] }); }
    return bodies;
  }
  function elExportStep(withHousing) {
    const b = stepBodies(withHousing === undefined ? hsCfg().on : withHousing);
    const missed = stepSkipped.concat(stepErr ? [stepErr] : []);
    if (!b.length) { toast(missed.length ? 'STEP: ' + missed.join(' · ') : 'No elements to export.', missed.length ? 9000 : undefined); return; }
    download(fileStem() + (withHousing ? '_assembly' : '_elements') + '.step', 'application/step', stepFile(b, state.name || 'Optical design'));
    const ns = b.reduce((n, x) => n + (x.raw ? x.raw.solids.length : 1), 0);
    toast(ns + ' solid' + (ns === 1 ? '' : 's') + ' written as STEP (global coordinates, mm).' + (missed.length ? ' Not written: ' + missed.join(' · ') : ''), missed.length ? 12000 : undefined);
  }

  /** assembly half-section: lenses and metal parts in (u, r), mirrored about the axis */
  function hsDrawingSvg(HS, forExport, cw, chh) {
    const C = forExport ? { ink: '#111', mute: '#555', glass: '#dfe9f6', metal: '#9aa3ad', metal2: '#c7cdd4', hatch: '#555' } : { ink: 'var(--ink)', mute: 'var(--mute)', glass: 'var(--glass)', metal: 'var(--line2)', metal2: 'var(--sunk)', hatch: 'var(--mute)' };
    const Wd = Math.max(560, Math.round(cw || 900)), Hd = Math.max(300, Math.round(chh || 520));
    const all = HS.parts.map((p) => p.pts).concat(HS.lenses.map((l) => l.pts)).flat();
    const umin = Math.min(...all.map((q) => q[1])), umax = Math.max(...all.map((q) => q[1])), rmax = Math.max(...all.map((q) => q[0]));
    const ax = 60, aw = Wd - 120, ay = 30, ah = Hd - 90, sc = Math.min(aw / Math.max(umax - umin, 1e-6), ah / (2 * rmax)) * 0.95;
    const X = (u) => ax + aw / 2 + (u - (umin + umax) / 2) * sc, Y = (r) => ay + ah / 2 - r * sc;
    const sfx = forExport ? 'x' : '';
    const path = (pts, sg) => pts.map((q, i) => (i ? 'L' : 'M') + X(q[1]).toFixed(2) + ' ' + Y(sg * q[0]).toFixed(2)).join(' ') + 'Z';
    const t = ['<defs><pattern id="hm' + sfx + '" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="' + C.hatch + '" stroke-width="0.7"/></pattern><pattern id="hg' + sfx + '" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><line x1="0" y1="0" x2="0" y2="7" stroke="' + C.hatch + '" stroke-width="0.4" opacity="0.5"/></pattern>'
      + '<marker id="ha' + sfx + '" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L10,5 L0,9 z" fill="' + C.ink + '"/></marker></defs>'];
    if (forExport) t.push('<rect width="' + Wd + '" height="' + Hd + '" fill="#fff"/>');
    for (const sg of [1, -1]) {
      for (const p of HS.parts) t.push('<path d="' + path(p.pts, sg) + '" fill="' + (p.kind === 'barrel' ? C.metal : C.metal2) + '"/><path d="' + path(p.pts, sg) + '" fill="url(#hm' + sfx + ')" stroke="' + C.ink + '" stroke-width="1" stroke-linejoin="round"/>');
      for (const l of HS.lenses) t.push('<path d="' + path(l.pts, sg) + '" fill="' + C.glass + '"/><path d="' + path(l.pts, sg) + '" fill="url(#hg' + sfx + ')" stroke="' + C.ink + '" stroke-width="1.1" stroke-linejoin="round"/>');
    }
    t.push('<line x1="' + (X(umin) - 20) + '" y1="' + Y(0) + '" x2="' + (X(umax) + 20) + '" y2="' + Y(0) + '" stroke="' + C.ink + '" stroke-width="0.6" stroke-dasharray="14 3 2 3"/>');
    const yd = Y(-rmax) + 24;
    t.push('<line x1="' + X(umin) + '" y1="' + yd + '" x2="' + X(umax) + '" y2="' + yd + '" stroke="' + C.ink + '" stroke-width="0.7" marker-start="url(#ha' + sfx + ')" marker-end="url(#ha' + sfx + ')"/><text x="' + ((X(umin) + X(umax)) / 2) + '" y="' + (yd + 14) + '" text-anchor="middle" font-size="11" fill="' + C.ink + '">' + lenFmt(umax - umin, 2) + ' overall</text>');
    const xd = X(umax) + 30;
    t.push('<line x1="' + xd + '" y1="' + Y(rmax) + '" x2="' + xd + '" y2="' + Y(-rmax) + '" stroke="' + C.ink + '" stroke-width="0.7" marker-start="url(#ha' + sfx + ')" marker-end="url(#ha' + sfx + ')"/><text transform="translate(' + (xd + 14) + ' ' + Y(0) + ') rotate(-90)" text-anchor="middle" font-size="11" fill="' + C.ink + '">Ø ' + lenNum(2 * rmax, 2) + '</text>');
    let y = 18; const leg = HS.parts.map((p) => p.name + ': ' + (p.kind === 'barrel' ? 'OD ' + lenNum(p.od, 2) : 'OD ' + lenNum(p.od, 2) + ' ID ' + lenNum(p.id, 2)) + ', L ' + lenNum(p.len, 2));
    for (const s2 of leg.slice(0, 8)) { t.push('<text x="12" y="' + y + '" font-size="10" fill="' + C.mute + '">' + esc2(s2) + '</text>'); y += 13; }
    t.push('<text x="12" y="' + (Hd - 12) + '" font-size="10" fill="' + C.mute + '">Polartrace · assembly half-section · ' + lenUnit() + ' · loaded from the ' + HS.load + '</text>');
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + Wd + ' ' + Hd + '" font-family="IBM Plex Sans, Helvetica, Arial, sans-serif" style="width:100%;height:100%;display:block">' + t.join('') + '</svg>';
  }
  // ── the tab ──
  function buildElem() {
    const cv = h('canvas', { id: 'elCv', 'aria-label': '3D view of the element. Drag to orbit, right-drag or Shift-drag to pan, wheel or pinch to zoom, double-click to fit.' });
    const ov = h('canvas', { id: 'elOv', 'aria-hidden': 'true', style: 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none' });
    const drawing = h('div', { class: 'body', id: 'elDrawing', style: 'padding:6px 10px;overflow:hidden' });
    drawing.addEventListener('click', elMeasureClick);
    const tab = h('section', { class: 'tab split', id: 'tab-elem' },
      h('div', { class: 'col' },
        h('div', { class: 'panel', style: 'flex:1.35' }, h('h2', null, h('span', { id: 'elPick', style: 'min-width:180px;text-transform:none;letter-spacing:0' }), h('span', { class: 'seg', id: 'elModeSeg' }), h('span', { class: 'status', id: 'elStatus' })),
          h('div', { class: 'eltools' }, h('span', { id: 'elTools', class: 'eltools-in' }), h('span', { class: 'viewbtns', id: 'elViews' })),
          h('div', { class: 'view', style: 'position:relative' }, cv, ov)),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, h('span', null, 'Drawing'), h('span', { class: 'status', id: 'elMeasSt' }), h('span', { class: 'viewbtns', id: 'elDrawBtns' })), drawing)),
      h('div', { class: 'col' }, h('div', { class: 'tiles', id: 'elTiles' }),
        h('div', { class: 'panel', style: 'flex:1' }, h('h2', null, 'Element'), h('div', { class: 'body', id: 'elForm', style: 'overflow:auto' }))));
    // camera interaction
    let drag = null;
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, pan: e.button === 2 || e.button === 1 || e.shiftKey, pts: (drag && drag.pts) || new Map() }; drag.pts.set(e.pointerId, [e.clientX, e.clientY]); });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const c = el.cam;
      if (drag.pts.size >= 2) { // pinch zoom + pan with two fingers
        const prev = [...drag.pts.values()], d0 = Math.hypot(prev[0][0] - prev[1][0], prev[0][1] - prev[1][1]); drag.pts.set(e.pointerId, [e.clientX, e.clientY]);
        const now = [...drag.pts.values()], d1 = Math.hypot(now[0][0] - now[1][0], now[0][1] - now[1][1]); if (d0 > 0 && d1 > 0) c.dist *= d0 / d1; elDraw3d(); return;
      }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      if (drag.pan) {
        const V = el.lastCam ? el.lastCam.cam.V : null; if (!V) return;
        const k = c.dist * 0.0016; const rx = [V[0], V[4], V[8]], uy = [V[1], V[5], V[9]];
        c.tx -= (rx[0] * dx - uy[0] * dy) * k; c.ty -= (rx[1] * dx - uy[1] * dy) * k; c.tz -= (rx[2] * dx - uy[2] * dy) * k;
      } else { c.yaw -= dx * 0.008; c.pitch = Math.max(-1.55, Math.min(1.55, c.pitch + dy * 0.008)); }
      elDraw3d();
    });
    const up = (e) => { if (!drag) return; drag.pts.delete(e.pointerId); if (drag.pts.size === 0) { if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) { const r = cv.getBoundingClientRect(); elPick(e.clientX - r.left, e.clientY - r.top); } drag = null; } };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => { e.preventDefault(); el.cam.dist *= Math.exp(e.deltaY * 0.0012); elDraw3d(); }, { passive: false });
    cv.addEventListener('dblclick', () => { el.cam.fit = true; elDraw3d(); });
    return tab;
  }
  const elSeg = (items, cur, on, idp) => items.map(([k, lab, title]) => h('button', { type: 'button', class: cur === k ? 'on' : '', title: title || null, 'aria-pressed': cur === k ? 'true' : 'false', id: idp + k, onclick: () => on(k) }, lab));
  const tgl = (lab, key, title) => h('button', { type: 'button', class: 'btn sm' + (el[key] ? ' on' : ''), 'aria-pressed': el[key] ? 'true' : 'false', title: title || null, id: 'el-' + key, onclick: () => { el[key] = !el[key]; if (key === 'section' || key === 'asm') { el.cache.clear(); el.cam.fit = true; } elDraw(); } }, lab);
  function setCam(yaw, pitch) { el.cam.yaw = yaw; el.cam.pitch = pitch; el.cam.fit = true; elDraw3d(); }
  function elDraw() {
    if (active !== 'elem') return;
    const L = elList();
    if (el.sel >= L.length) el.sel = Math.max(0, L.length - 1);
    $('#elPick').replaceChildren(L.length ? select('', String(el.sel), L.map((e, i) => [String(i), (i + 1) + ' · ' + e.name]), (x) => { el.sel = +x; el.mpts = []; if (!el.asm) el.cam.fit = true; elDraw(); }, 'el-pick') : document.createTextNode('No elements'));
    $('#elModeSeg').replaceChildren(...elSeg([['glass', 'Glass', 'Solid and transparent'], ['solid', 'Opaque', 'Solid and opaque, shaded'], ['wire', 'Wireframe']], el.mode, (k) => { el.mode = k; elDraw(); }, 'el-mode-'));
    const vb = (lab, fn, title) => h('button', { class: 'btn sm', type: 'button', title: title || null, onclick: fn }, lab);
    $('#elViews').replaceChildren(vb('Front', () => setCam(Math.PI, 0), 'Along the axis'), vb('Side', () => setCam(-Math.PI / 2, 0)), vb('Top', () => setCam(-Math.PI / 2, 1.5499)), vb('Iso', () => setCam(-0.95, 0.42)), vb('Fit', () => { el.cam.fit = true; elDraw3d(); }));
    $('#elTools').replaceChildren(...[tgl('Assembly', 'asm', 'Every element in its place, with the traced rays'), h('button', { type: 'button', class: 'btn sm' + (hsCfg().on ? ' on' : ''), id: 'el-housing', 'aria-pressed': hsCfg().on ? 'true' : 'false', title: 'A barrel, spacers and a retaining ring around the coaxial lenses', onclick: () => { const on = !hsCfg().on; if (on) { el.asm = true; el.section = true; el.cam.fit = true; } hsSet('on', on); } }, 'Housing'), tgl('Section', 'section', 'Cut away a quarter'), tgl('Edges', 'edges'), tgl('Clear apertures', 'ca'), tgl('Grid', 'grid'), tgl('Orthographic', 'ortho'),
      el.asm ? tgl('Rays', 'rays') : null,
      el.asm ? h('label', { class: 'elx' }, 'Explode', (() => { const s = h('input', { type: 'range', min: '0', max: '40', step: '1', value: String(el.explode), id: 'el-explode', 'aria-label': 'Explode the assembly along the axis (mm per element)' }); s.addEventListener('input', () => { el.explode = +s.value; elDraw3d(); }); return s; })()) : null].filter(Boolean));
    $('#elDrawBtns').replaceChildren(
      h('button', { class: 'btn sm' + (el.measure ? ' on' : ''), type: 'button', id: 'el-measure', 'aria-pressed': el.measure ? 'true' : 'false', onclick: () => { el.measure = !el.measure; el.mpts = []; elDraw(); } }, 'Measure'),
      vb('SVG', elExportSvg, 'Download the drawing as SVG'), vb('DXF', elExportDxf, 'Download the profile as DXF, to revolve in any CAD program'));
    if (!L.length) {
      $('#elTiles').replaceChildren(); $('#elForm').replaceChildren(h('p', { class: 'hint' }, 'This design has no lenses or mirrors yet. Add a glass between two surfaces on the Lens tab, or open an example.'));
      $('#elDrawing').replaceChildren(); elDraw3d(); return;
    }
    const e = L[el.sel], P = elProfile(e); el.curP = P.err && P.err.length ? null : P;
    // tiles
    $('#elTiles').replaceChildren(...(el.curP ? [tile(e.mirror ? 'Thickness' : 'Centre thickness', num(P.ct, 3), 'mm'), e.mirror ? tile('Sag at CA', num(Math.abs(P.F(P.caF) - P.F(0)), 3), 'mm') : tile('Edge thickness', num(P.et, 3), 'mm'),
      tile('Diameter', num(P.m.dia, 2), 'mm, clear Ø ' + num(2 * Math.max(P.caF, P.caB), 2)), tile('Mass', num(P.mass, 2), 'g, ' + num(P.vol / 1000, 3) + ' cm³'),
      (() => { const q = state.costQty || 10, C = elCost(e, P, elMech(e), q); return tile('Cost each', '$' + (C.unit >= 100 ? Math.round(C.unit).toLocaleString() : C.unit.toFixed(0)), 'rough, at ' + q.toLocaleString() + ' off'); })(),
      tile('Checks', P.warn.filter((w) => w[0] === 'warn').length ? String(P.warn.filter((w) => w[0] === 'warn').length) : 'OK', P.warn.filter((w) => w[0] === 'warn').length ? 'to look at, listed below' : 'edge, aspect, margin, slope')] : [tile('Problem', '—', P.err[0])]));
    // drawing
    const HSd = el.asm && hsCfg().on ? housing() : null;
    $('#elDrawing').replaceChildren(); if (HSd && !HSd.err) { const dr = $('#elDrawing').getBoundingClientRect(); $('#elDrawing').innerHTML = hsDrawingSvg(HSd, false, dr.width - 20, dr.height - 12); }
    else if (el.curP) { const dr = $('#elDrawing').getBoundingClientRect(); $('#elDrawing').innerHTML = elDrawingSvg(e, P, false, dr.width - 20, dr.height - 12); elMeasureDraw(); $('#elDrawing').style.cursor = el.measure ? 'crosshair' : ''; }
    else $('#elDrawing').replaceChildren(h('p', { class: 'hint', style: 'color:var(--bad)' }, P.err.join(' ')));
    elForm(e, P);
    $('#elStatus').textContent = el.asm ? L.length + ' elements' + (lens.layout ? '' : ' (axis only)') : '';
    elDraw3d();
  }
  function elForm(e, P) {
    const m = elMech(e), d = elDefaults(e), set = (k) => (v) => elSet(e, k, v === null ? null : v);
    const nf = (label, k, opts) => field(label, m[k], (v) => set(k)(v === null || !Number.isFinite(+v) ? null : +v), Object.assign({ id: 'elf-' + k }, opts || {}));
    const reset = h('button', { class: 'btn sm', type: 'button', id: 'el-reset', disabled: state.rows[e.front].mech ? null : 'disabled', onclick: () => { delete state.rows[e.front].mech; save(); markDirty(); histRecord(); el.cache.clear(); elDraw(); } }, 'Reset to defaults');
    const warnList = P.err && P.err.length ? P.err.map((x) => ['bad', x]) : P.warn;
    const items = [...(el.asm && hsCfg().on ? hsForm() : []),
      h('div', { class: 'subh', style: 'grid-column:1/-1' }, 'Size'),
      nf('Diameter (mm)', 'dia', { placeholder: String(d.dia) }), nf('Bore Ø (mm, 0 = none)', 'bore'),
      nf('Clear aperture, front (radius)', 'caF'), e.mirror ? null : nf('Clear aperture, back (radius)', 'caB'),
      h('div', { class: 'subh', style: 'grid-column:1/-1' }, 'Faces outside the clear aperture'),
      select('Front', m.faceF, [['flat', 'Flat annulus'], ['extend', 'Continue the surface']], set('faceF'), 'elf-faceF'),
      e.mirror ? null : select('Back', m.faceB, [['flat', 'Flat annulus'], ['extend', 'Continue the surface']], set('faceB'), 'elf-faceB'),
      h('div', { class: 'subh', style: 'grid-column:1/-1' }, 'Protective chamfers'),
      nf('Front (mm)', 'chamF'), nf('Back (mm)', 'chamB'), nf('Angle (°)', 'chamAng'),
      h('div', { class: 'subh', style: 'grid-column:1/-1' }, 'Mounting steps'),
      nf('Front step Ø (mm)', 'stepFDia'), nf('Front step depth (mm)', 'stepF'),
      e.mirror ? null : nf('Back step Ø (mm)', 'stepBDia'), e.mirror ? null : nf('Back step depth (mm)', 'stepB'),
      e.mirror ? h('div', { class: 'subh', style: 'grid-column:1/-1' }, 'Substrate') : h('div', { class: 'subh', style: 'grid-column:1/-1' }, 'Material'),
      e.mirror ? nf('Thickness at the edge (mm)', 'thick') : null,
      e.mirror ? select('Back', m.back, [['flat', 'Flat'], ['contour', 'Follows the front (meniscus)']], set('back'), 'elf-back') : null,
      e.mirror ? select('Substrate', m.substrate, SUBSTRATES.map((s) => [s[0], s[1] + ' (' + s[2] + ' g/cm³)']), set('substrate'), 'elf-sub') : nf('Density (g/cm³)', 'density', { placeholder: String(d.density) }),
      h('div', { style: 'grid-column:1/-1' }, reset),
      h('div', { class: 'subh', style: 'grid-column:1/-1;margin-top:6px' }, 'Manufacturability'),
      h('ul', { class: 'elchecks', style: 'grid-column:1/-1' }, ...(warnList.length ? warnList.map(([k, t]) => h('li', { class: k }, t)) : [h('li', { class: 'ok' }, 'Edge thickness, aspect ratio, margin outside the clear aperture and surface slope are all within the usual shop limits.')])),
      ...(P.err && P.err.length ? [] : isoForm(e, P, m)),
      h('div', { class: 'subh', style: 'grid-column:1/-1;margin-top:6px' }, 'Export'),
      h('div', { class: 'acts', style: 'grid-column:1/-1' },
        h('button', { class: 'btn', type: 'button', id: 'el-stl', onclick: () => elExportStl(false) }, 'STL'), h('button', { class: 'btn', type: 'button', id: 'el-obj', onclick: elExportObj }, 'OBJ'),
        h('button', { class: 'btn', type: 'button', id: 'el-dxf', onclick: elExportDxf }, 'DXF profile'), h('button', { class: 'btn', type: 'button', id: 'el-svg', onclick: elExportSvg }, 'SVG drawing'),
        h('button', { class: 'btn', type: 'button', id: 'el-stl-all', onclick: () => elExportStl(true) }, 'All elements, STL (in place)'), h('button', { class: 'btn', type: 'button', id: 'el-step', onclick: () => elExportStep(false) }, 'All elements, STEP'), h('button', { class: 'btn', type: 'button', id: 'el-cad', onclick: cadDialog }, 'More formats…')),
      h('p', { class: 'hint', style: 'grid-column:1/-1;margin:4px 0 0' }, 'Features are kept with the design (saved, undone and shared), and every export includes them. STEP writes true solids: planes, cylinders, cones and spheres exactly, aspheres as surfaces of revolution. Prisms, cubes, tilted parts and freeforms get plane or B-spline faces from their surfaces.')];
    const fb = $('#elForm'), st = fb.scrollTop; fb.replaceChildren(h('div', { class: 'form' }, ...items.filter(Boolean))); fb.scrollTop = st;
  }
  refreshers.elem = () => { elDraw(); recomputeLens(); };
  window.addEventListener('resize', () => { if (active === 'elem') elDraw3d(); });

  // ═════════ KEYBOARD: one registry of commands and their shortcuts, editable ═════════
  // A shortcut is a combo ("Mod+Shift+Z", "?", "F") or a two-step sequence ("G L"). Mod is Ctrl, or ⌘ on a Mac.
  // Each command has up to two shortcuts. Only the user's changes are stored (localStorage polartrace.hotkeys),
  // so new defaults reach everyone who has not rebound that command.
  const HK_KEY = 'polartrace.hotkeys';
  const HK_RESERVED = ['Mod+W', 'Mod+T', 'Mod+N', 'Mod+Q', 'Mod+Shift+T', 'Mod+Shift+N', 'Mod+Shift+W', 'Mod+Tab', 'Mod+Shift+Tab', 'Mod+L', 'Mod+R', 'Mod+Shift+R', 'F5', 'F11', 'F12', 'Alt+F4', 'Mod+Shift+I', 'Mod+Shift+J', 'Mod+Shift+Q'];
  const HK_SCOPES = { global: 'Everywhere', lens: 'Lens tab', elem: 'Elements tab', ghost: 'Ghosts tab', opt: 'Optimize tab' };
  const hk = { pending: null, pendingT: 0, capturing: false, hoverPanel: null };
  function tabCycle(d) { const order = TAB_GROUPS.flatMap((x) => x[1]), i = order.indexOf(active); showTab(order[(i + d + order.length) % order.length]); }
  function hkPanel() {
    // the panel under the pointer, else the first panel with a picture on the active tab
    const sec = document.getElementById('tab-' + active); if (!sec) return null;
    if (hk.hoverPanel && sec.contains(hk.hoverPanel)) return hk.hoverPanel;
    return [...sec.querySelectorAll('.panel')].find((p) => p.querySelector('canvas, svg.plot, .view')) || sec.querySelector('.panel');
  }
  function hkFit() {
    if (active === 'lens') { lens.view.fit = true; drawLens(); }
    else if (active === 'elem') { el.cam.fit = true; elDraw3d(); }
    else if (active === 'ghost') { gh.view.fit = true; drawGhost(); }
    else toast('Fit works on the Lens, Elements and Ghosts tabs.');
  }
  const lensView = (yaw, pitch) => { lens.view.yaw = yaw; lens.view.pitch = pitch; lens.view.fit = true; drawLens(); };
  const elToggle = (key) => { el[key] = !el[key]; if (key === 'section' || key === 'asm') { el.cache.clear(); el.cam.fit = true; } elDraw(); toast((key === 'asm' ? 'Assembly' : key === 'section' ? 'Section' : key === 'ortho' ? 'Orthographic' : key[0].toUpperCase() + key.slice(1)) + (el[key] ? ' on' : ' off'), 1200); };
  const TAB_KEYS = { lens: 'L', elem: 'E', rays: 'R', mat: 'D', coat: 'C', grat: 'G', spots: 'S', ana: 'A', pol: 'P', ghost: 'H', env: 'T', spec: 'Q', opt: 'O', tol: 'X', script: 'I', board: 'B', verify: 'V' };
  function hkCommands() {
    const C = [];
    const add = (id, label, group, keys, run, o) => C.push(Object.assign({ id, label, group, def: keys, run, scope: 'global', inputs: false }, o || {}));
    add('palette', 'Command palette', 'General', ['Mod+K', '/'], () => openPalette(), { inputs: true });
    add('stop', 'Stop background runs', 'General', ['Mod+.'], () => cancelWork(), { inputs: true });
    add('keys', 'Keyboard shortcuts', 'General', ['Mod+/'], () => showKeys(), { inputs: true });
    add('help', 'Help and getting started', 'General', ['?'], () => showHelp());
    add('examples', 'Examples gallery', 'General', ['Shift+E'], () => openGallery());
    add('assistant', 'Design assistant', 'General', ['Shift+A'], () => showAssistant());
    add('comments', 'Comments', 'General', ['Shift+C'], () => showComments());
    add('theme', 'Switch theme (system, light, dark)', 'General', ['Shift+T'], () => $('#themeBtn').click());
    add('rename', 'Rename the design', 'General', ['F2'], () => renameDesign());
    add('undo', 'Undo', 'Edit', ['Mod+Z'], () => histGo(-1));
    add('redo', 'Redo', 'Edit', ['Mod+Shift+Z', 'Mod+Y'], () => histGo(1));
    add('file.new', 'New design', 'File', ['Alt+N'], () => fileAction('new'));
    add('file.open', 'Open a design file', 'File', ['Mod+O'], () => { closeLayer(); fileAction('open'); }, { inputs: true });
    add('file.save', 'Save the design as a file', 'File', ['Mod+S'], () => { closeLayer(); fileAction('save'); }, { inputs: true });
    add('file.share', 'Share this design', 'File', ['Mod+Shift+S'], () => fileAction('share'), { inputs: true });
    add('file.recent', 'Recent designs', 'File', ['Shift+O'], () => showRecent());
    add('file.report', 'Design report', 'File', ['Shift+R'], () => fileAction('report'));
    add('file.versions', 'Version history', 'File', ['Shift+H'], () => fileAction('versions'));
    add('file.zmx', 'Import Zemax (.zmx)', 'File', [], () => fileAction('zmx'));
    add('file.export', 'Export for Python/CLI', 'File', [], () => fileAction('export'));
    add('file.step', 'Export CAD: STEP', 'File', [], () => fileAction('step'));
    add('file.cad', 'Export CAD (STEP, STL, 3MF, OBJ)…', 'File', [], () => fileAction('cad'));
    add('file.zmx', 'Export Zemax (.zmx)', 'File', [], () => fileAction('zmxout'));
    add('file.release', 'Release package (.zip)…', 'File', [], () => fileAction('release'));
    add('file.tutorials', 'Workflow tutorials', 'File', [], () => fileAction('tutorials'));
    add('nexttab', 'Next tab', 'Navigate', [']'], () => tabCycle(1));
    add('prevtab', 'Previous tab', 'Navigate', ['['], () => tabCycle(-1));
    const tn = TAB_NAME();
    for (const [gname, ids] of TAB_GROUPS) for (const id of ids) add('tab.' + id, 'Go to ' + tn[id], 'Navigate', TAB_KEYS[id] ? ['G ' + TAB_KEYS[id]] : [], () => showTab(id), { sub: gname });
    add('panel.max', 'Expand or restore the panel under the pointer', 'Panels', ['Shift+F'], () => { const p = hkPanel(); if (p) togglePanelMax(p); });
    add('panel.pin', 'Pin the panel under the pointer to the Board', 'Panels', ['Shift+P'], () => { const p = hkPanel(); if (p) pinPanel(p); });
    add('panel.png', 'Save the panel under the pointer as PNG', 'Panels', [], () => { const p = hkPanel(); const b = p && [...p.querySelectorAll('button')].find((x) => /^PNG$/.test(x.textContent.trim())); if (b) b.click(); else toast('This panel has no picture to save.'); });
    add('view.fit', 'Fit the view', 'View', ['F'], hkFit);
    add('glassmap', 'Glass map', 'View', ['G M'], () => { gm.mode = 'map'; showTab('mat'); });
    add('lens.side', 'Layout: side view', 'Lens', ['1'], () => lensView(0, 0), { scope: 'lens' });
    add('lens.top', 'Layout: top view', 'Lens', ['2'], () => lensView(0, Math.PI / 2), { scope: 'lens' });
    add('lens.3d', 'Layout: 3D view', 'Lens', ['3'], () => lensView(-0.7, 0.4), { scope: 'lens' });
    add('elem.front', 'Front view (along the axis)', 'Elements', ['1'], () => setCam(Math.PI, 0), { scope: 'elem' });
    add('elem.side', 'Side view', 'Elements', ['2'], () => setCam(-Math.PI / 2, 0), { scope: 'elem' });
    add('elem.top', 'Top view', 'Elements', ['3'], () => setCam(-Math.PI / 2, 1.5499), { scope: 'elem' });
    add('elem.iso', 'Iso view', 'Elements', ['4'], () => setCam(-0.95, 0.42), { scope: 'elem' });
    add('elem.mode', 'Cycle Glass, Opaque, Wireframe', 'Elements', ['M'], () => { const m = ['glass', 'solid', 'wire'], i = m.indexOf(el.mode); el.mode = m[(i + 1) % 3]; elDraw(); toast(['Glass', 'Opaque', 'Wireframe'][(i + 1) % 3], 1000); }, { scope: 'elem' });
    add('elem.glass', 'Glass (solid, transparent)', 'Elements', [], () => { el.mode = 'glass'; elDraw(); }, { scope: 'elem' });
    add('elem.solid', 'Opaque (solid, shaded)', 'Elements', [], () => { el.mode = 'solid'; elDraw(); }, { scope: 'elem' });
    add('elem.wire', 'Wireframe', 'Elements', [], () => { el.mode = 'wire'; elDraw(); }, { scope: 'elem' });
    add('elem.section', 'Section cut on or off', 'Elements', ['X'], () => elToggle('section'), { scope: 'elem' });
    add('elem.asm', 'Assembly on or off', 'Elements', ['B'], () => elToggle('asm'), { scope: 'elem' });
    add('elem.ortho', 'Orthographic on or off', 'Elements', ['O'], () => elToggle('ortho'), { scope: 'elem' });
    add('elem.edges', 'Edges on or off', 'Elements', ['E'], () => elToggle('edges'), { scope: 'elem' });
    add('elem.ca', 'Clear apertures on or off', 'Elements', [], () => elToggle('ca'), { scope: 'elem' });
    add('elem.grid', 'Grid on or off', 'Elements', [], () => elToggle('grid'), { scope: 'elem' });
    add('elem.rays', 'Rays on or off (assembly)', 'Elements', [], () => elToggle('rays'), { scope: 'elem' });
    add('elem.measure', 'Measure in the drawing', 'Elements', ['Shift+M'], () => { el.measure = !el.measure; el.mpts = []; elDraw(); }, { scope: 'elem' });
    add('elem.next', 'Next element', 'Elements', ['.'], () => { const n = elList().length; if (n) { el.sel = (el.sel + 1) % n; el.mpts = []; if (!el.asm) el.cam.fit = true; elDraw(); } }, { scope: 'elem' });
    add('elem.prev', 'Previous element', 'Elements', [','], () => { const n = elList().length; if (n) { el.sel = (el.sel - 1 + n) % n; el.mpts = []; if (!el.asm) el.cam.fit = true; elDraw(); } }, { scope: 'elem' });
    add('ghost.fit', 'Ghost layout: fit', 'Ghosts', [], () => { gh.view.fit = true; drawGhost(); }, { scope: 'ghost' });
    add('opt.run', 'Run the optimizer', 'Optimize', ['Mod+Enter'], () => runOpt(), { scope: 'opt', inputs: true });
    add('opt.stop', 'Stop the optimizer', 'Optimize', ['Escape'], () => { if (optUi.running) { optUi.stop = true; toast('Stopping…', 1200); } }, { scope: 'opt' });
    return C;
  }
  let HK = null;
  function hkLoad() { try { return JSON.parse(localStorage.getItem(HK_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function hkSaveUser(u) { try { if (Object.keys(u).length) localStorage.setItem(HK_KEY, JSON.stringify(u)); else localStorage.removeItem(HK_KEY); } catch (e) { /* storage unavailable */ } }
  function hkInit() { HK = hkCommands(); hkApply(); }
  function hkApply() {
    const u = hkLoad();
    for (const c of HK) c.keys = (Array.isArray(u[c.id]) ? u[c.id] : c.def).slice(0, 2).filter(Boolean);
    hkTitles();
  }
  const hkGet = (id) => (HK || []).find((c) => c.id === id);
  /** event → combo string, or null for a lone modifier */
  function hkCombo(e) {
    const k0 = e.key;
    if (!k0 || /^(Control|Shift|Alt|Meta|OS|Dead|Process|Unidentified)$/.test(k0)) return null;
    let k;
    if (/^Key[A-Z]$/.test(e.code) && (e.altKey || e.ctrlKey || e.metaKey || k0.length !== 1)) k = e.code.slice(3);
    else if (/^Digit\d$/.test(e.code) && (e.altKey || e.ctrlKey || e.metaKey)) k = e.code.slice(5);
    else if (k0 === ' ') k = 'Space';
    else if (k0.startsWith('Arrow')) k = k0.slice(5);
    else if (k0.length === 1) k = k0.toUpperCase();
    else k = k0;
    const sym = k0.length === 1 && !/[a-z0-9]/i.test(k0) && !e.ctrlKey && !e.metaKey && !e.altKey; // ?, [, … already carry Shift
    const p = [];
    if (e.ctrlKey || e.metaKey) p.push('Mod');
    if (e.altKey) p.push('Alt');
    if (e.shiftKey && !sym) p.push('Shift');
    p.push(k);
    return p.join('+');
  }
  function hkLabel(combo) {
    if (!combo) return '';
    const one = (c) => c.split('+').map((p) => p === 'Mod' ? MOD : p === 'Shift' ? '⇧' : p === 'Alt' ? (IS_MAC ? '⌥' : 'Alt') : p === 'Up' ? '↑' : p === 'Down' ? '↓' : p === 'Left' ? '←' : p === 'Right' ? '→' : p === 'Escape' ? 'Esc' : p === 'Enter' ? '↵' : p).join(IS_MAC ? '' : ' ');
    return combo.split(' ').map(one).join(' then ');
  }
  const hkKeyOf = (id) => { const c = hkGet(id); return c && c.keys[0] ? hkLabel(c.keys[0]) : null; };
  function hkTitles() {
    const t = [['#undoBtn', 'undo', 'Undo'], ['#redoBtn', 'redo', 'Redo'], ['#exBtn', 'examples', 'Examples'], ['#themeBtn', 'theme', 'Switch theme'], ['#helpBtn', 'help', 'Help'], ['#assistBtn', 'assistant', 'Design assistant'], ['#cmBtn', 'comments', 'Comments'], ['#cmdBtn', 'palette', 'Command palette']];
    for (const [sel, id, lab] of t) { const b = document.querySelector(sel); if (b) { const k = hkKeyOf(id); b.title = lab + (k ? ' (' + k + ')' : ''); } }
    for (const [, ids] of TAB_GROUPS) for (const id of ids) { const b = document.getElementById('tabbtn-' + id), k = hkKeyOf('tab.' + id); if (b) b.title = k ? 'Shortcut: ' + k : ''; }
    // the hints in the header and status bar follow the user's bindings
    for (const [sel, id] of [['#cmdKey', 'palette'], ['#sbKey', 'palette'], ['#sbKeysKey', 'keys']]) { const el = document.querySelector(sel), k = hkKeyOf(id); if (el) { el.textContent = k || '—'; el.parentElement && el.id === 'sbKeysKey' && (el.style.display = k ? '' : 'none'); } }
  }
  const hkScopeOk = (c) => c.scope === 'global' || c.scope === active;
  function hkFind(combo, editing) {
    const hit = (c) => c.keys.includes(combo) && hkScopeOk(c) && (!editing || c.inputs);
    return HK.find((c) => c.scope !== 'global' && hit(c)) || HK.find((c) => c.scope === 'global' && hit(c));
  }
  function hkPrefix(combo) { return HK.filter((c) => hkScopeOk(c)).some((c) => c.keys.some((k) => k.includes(' ') && k.split(' ')[0] === combo)); }
  function hkHint(prefix) {
    const opts = HK.filter((c) => hkScopeOk(c)).flatMap((c) => c.keys.filter((k) => k.split(' ')[0] === prefix && k.includes(' ')).map((k) => [k.split(' ')[1], c.label.replace(/^Go to /, '')]));
    toast(h('span', { class: 'hkhint' }, h('b', null, hkLabel(prefix) + ' then…'), ' ', ...opts.slice(0, 18).flatMap(([k, l]) => [h('kbd', null, k), ' ' + l + '  '])), 1600);
  }
  function hkDispatch(e) {
    if (hk.capturing || e.isComposing || e.repeat && !e.ctrlKey && !e.metaKey) return;
    const t = e.target, editing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !/^(checkbox|radio|range|button)$/.test(t.type));
    const combo = hkCombo(e); if (!combo) return;
    const plain = !/^(Mod|Alt)\+/.test(combo) && !/^F\d+$/.test(combo);
    if (editing && plain) { hk.pending = null; return; }
    const layer = document.querySelector('.modal, .cmdp');
    if (layer && !/^Mod\+/.test(combo)) return; // dialogs keep their own keys
    if (layer && document.querySelector('.modal') && combo !== 'Mod+/' && combo !== 'Mod+K') return;
    if (hk.pending) {
      const seq = hk.pending + ' ' + combo; hk.pending = null; clearTimeout(hk.pendingT);
      const c = hkFind(seq, editing);
      if (c) { e.preventDefault(); $('#toast').classList.remove('on'); c.run(); return; }
    }
    if (document.querySelector('.menu') && plain) return; // menus use their own arrows and Esc
    const c = hkFind(combo, editing);
    if (c && !(combo === 'Escape' && !(c.id === 'opt.stop' && optUi.running))) { e.preventDefault(); c.run(); return; }
    if (!editing && hkPrefix(combo)) { e.preventDefault(); hk.pending = combo; hkHint(combo); clearTimeout(hk.pendingT); hk.pendingT = setTimeout(() => { hk.pending = null; }, 1600); }
  }

  // ── the editor ──
  function hkConflicts(c, combo) {
    // another command that would answer the same keys where this one is active
    return HK.filter((o) => o !== c && (o.scope === c.scope || o.scope === 'global' || c.scope === 'global') && o.keys.some((k) => k === combo || k.split(' ')[0] === combo || combo.split(' ')[0] === k));
  }
  function hkSet(c, slot, combo, user) {
    const keys = c.keys.slice(); if (combo) keys[slot] = combo; else keys.splice(slot, 1);
    c.keys = [...new Set(keys.filter(Boolean))].slice(0, 2);
    const same = c.keys.length === c.def.length && c.keys.every((k, i) => k === c.def[i]);
    if (same) delete user[c.id]; else user[c.id] = c.keys.slice();
  }
  function showKeys() {
    const user = hkLoad(); let q = '', onlyChanged = false, capture = null;
    const msg = h('p', { class: 'hint', id: 'hk-msg', 'aria-live': 'polite' }, 'Click a shortcut to change it, then press the new keys. Two keys in a row (like G then L) make a sequence. Backspace clears; Esc cancels.');
    const list = h('div', { class: 'hklist', id: 'hk-list' });
    const commit = () => { hkSaveUser(user); hkTitles(); render(); };
    const startCapture = (c, slot, btn) => {
      if (capture) capture.stop();
      hk.capturing = true; btn.classList.add('rec'); btn.textContent = 'Press keys…';
      let first = null, timer = 0;
      const finish = (combo) => {
        stop();
        if (combo === null) { render(); return; }
        if (!combo) { hkSet(c, slot, null, user); msg.textContent = 'Cleared the shortcut for “' + c.label + '”.'; commit(); return; }
        if (HK_RESERVED.includes(combo.split(' ')[0])) { msg.textContent = hkLabel(combo) + ' belongs to the browser and cannot be used here. Try another.'; render(); return; }
        if (c.scope === 'global' && !/^(Mod|Alt)\+|^F\d+$/.test(combo.split(' ')[0]) && combo.split(' ')[0] === 'Escape') { msg.textContent = 'Esc closes dialogs and menus; pick another key.'; render(); return; }
        const cf = hkConflicts(c, combo);
        if (cf.length) {
          render();
          msg.replaceChildren(hkLabel(combo) + ' is already used by “' + cf.map((o) => o.label).join('”, “') + '”' + (cf.some((o) => o.scope !== c.scope) ? ' (' + cf.map((o) => HK_SCOPES[o.scope]).join(', ') + ')' : '') + '. ',
            h('button', { class: 'btn sm pri', type: 'button', id: 'hk-reassign', onclick: () => { for (const o of cf) { for (const k of o.keys.slice()) if (k === combo || k.split(' ')[0] === combo || combo.split(' ')[0] === k) hkSet(o, o.keys.indexOf(k), null, user); } hkSet(c, slot, combo, user); msg.textContent = 'Moved ' + hkLabel(combo) + ' to “' + c.label + '”.'; commit(); } }, 'Move it here'), ' ',
            h('button', { class: 'btn sm', type: 'button', onclick: () => { msg.textContent = 'Kept the shortcut where it was.'; } }, 'Keep it there'));
          return;
        }
        hkSet(c, slot, combo, user); msg.textContent = '“' + c.label + '”: ' + hkLabel(combo) + '.'; commit();
      };
      const onKey = (e) => {
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        if (e.key === 'Escape' && !first) { finish(null); return; }
        if ((e.key === 'Backspace' || e.key === 'Delete') && !first && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { finish(''); return; }
        const combo = hkCombo(e); if (!combo) return;
        if (first) { clearTimeout(timer); finish(first + ' ' + combo); return; }
        if (/^(Mod|Alt)\+/.test(combo) || /^F\d+$/.test(combo) || combo === 'Escape') { finish(combo); return; }
        first = combo; btn.textContent = hkLabel(combo) + ' …'; timer = setTimeout(() => finish(first), 900);
      };
      const stop = () => { clearTimeout(timer); window.removeEventListener('keydown', onKey, true); hk.capturing = false; capture = null; };
      window.addEventListener('keydown', onKey, true);
      capture = { stop };
    };
    const chip = (c, slot) => {
      const k = c.keys[slot];
      const b = h('button', { class: 'hkchip' + (k ? '' : ' none'), type: 'button', id: 'hk-' + c.id.replace(/\./g, '-') + '-' + slot, 'aria-label': (k ? 'Change ' + hkLabel(k) : 'Add a shortcut') + ' for ' + c.label }, k ? hkLabel(k) : slot && !c.keys[0] ? '' : '+ add');
      b.addEventListener('click', () => startCapture(c, slot, b));
      if (slot && !c.keys[0]) b.disabled = true;
      return b;
    };
    const render = () => {
      const ql = q.toLowerCase(), groups = new Map();
      for (const c of HK) {
        if (onlyChanged && !user[c.id]) continue;
        if (ql && !(c.label + ' ' + c.group + ' ' + c.keys.map(hkLabel).join(' ') + ' ' + c.keys.join(' ')).toLowerCase().includes(ql)) continue;
        if (!groups.has(c.group)) groups.set(c.group, []); groups.get(c.group).push(c);
      }
      list.replaceChildren(...(groups.size ? [...groups].map(([g, cs]) => h('section', null, h('h4', null, g, cs[0].scope !== 'global' ? h('span', { class: 'hint' }, ' · only on the ' + HK_SCOPES[cs[0].scope].replace(/ tab$/, '') + ' tab') : null),
        ...cs.map((c) => h('div', { class: 'hkrow' + (user[c.id] ? ' changed' : '') }, h('span', { class: 'hklab' }, c.label), chip(c, 0), chip(c, 1),
          h('button', { class: 'btn sm hkreset', type: 'button', title: 'Back to ' + (c.def.length ? c.def.map(hkLabel).join(' or ') : 'no shortcut'), disabled: user[c.id] ? null : 'disabled', 'aria-label': 'Reset ' + c.label, onclick: () => { delete user[c.id]; c.keys = c.def.slice(); msg.textContent = '“' + c.label + '” is back to its default.'; commit(); } }, 'Reset'))))) : [h('p', { class: 'hint' }, 'No command matches “' + q + '”.')]));
      const n = Object.keys(user).length; cnt.textContent = n ? n + ' changed' : 'all defaults';
    };
    const cnt = h('span', { class: 'hint' });
    const search = h('input', { type: 'search', placeholder: 'Find a command or a key…', 'aria-label': 'Find a command or a key', id: 'hk-q', style: 'flex:1;min-width:180px' });
    search.addEventListener('input', () => { q = search.value; render(); });
    const only = h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id: 'hk-only' }); c.addEventListener('change', () => { onlyChanged = c.checked; render(); }); return c; })(), 'Changed only');
    const exportKeys = () => download('polartrace-shortcuts.json', 'application/json', JSON.stringify({ format: 'polartrace-shortcuts', keys: user }, null, 1));
    const importKeys = () => {
      const inp = h('input', { type: 'file', accept: '.json,application/json' });
      inp.addEventListener('change', async () => {
        try { const j = JSON.parse(await inp.files[0].text()), k = j.keys || j; if (typeof k !== 'object') throw new Error('no shortcuts in the file');
          for (const id of Object.keys(user)) delete user[id];
          for (const [id, v] of Object.entries(k)) if (hkGet(id) && Array.isArray(v)) user[id] = v.filter((x) => typeof x === 'string').slice(0, 2);
          hkSaveUser(user); hkApply(); render(); msg.textContent = 'Loaded ' + Object.keys(user).length + ' changed shortcuts.';
        } catch (e) { msg.textContent = 'Could not read that file: ' + e.message; }
      });
      inp.click();
    };
    const sheet = () => {
      const groups = new Map(); for (const c of HK) if (c.keys.length) { if (!groups.has(c.group)) groups.set(c.group, []); groups.get(c.group).push(c); }
      const esc3 = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const body = [...groups].map(([g, cs]) => '<section><h2>' + esc3(g) + (cs[0].scope !== 'global' ? ' <small>(' + esc3(HK_SCOPES[cs[0].scope]) + ')</small>' : '') + '</h2><table>' + cs.map((c) => '<tr><td>' + esc3(c.label) + '</td><td>' + c.keys.map((k) => '<kbd>' + esc3(hkLabel(k)) + '</kbd>').join(' or ') + '</td></tr>').join('') + '</table></section>').join('');
      const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Polartrace keyboard shortcuts</title><style>body{font:13px/1.45 system-ui,sans-serif;margin:24px;color:#16202c}main{columns:2 320px;column-gap:28px}section{break-inside:avoid;margin:0 0 14px}h1{font-size:20px}h2{font-size:14px;margin:0 0 4px;border-bottom:1px solid #d6dbe1;padding-bottom:2px}small{color:#6b7480;font-weight:400}table{width:100%;border-collapse:collapse}td{padding:2px 0}td:last-child{text-align:right;white-space:nowrap}kbd{font:12px ui-monospace,monospace;border:1px solid #c9d0d8;border-bottom-width:2px;border-radius:4px;padding:0 5px;background:#f6f8fa}@media print{body{margin:0}}</style></head><body><h1>Polartrace keyboard shortcuts</h1><main>' + body + '</main></body></html>';
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' })); const w = window.open(url, '_blank'); if (!w) download('polartrace-shortcuts.html', 'text/html', html); setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    render();
    showDialog('Keyboard shortcuts', [
      h('div', { class: 'hktop' }, search, only, cnt),
      msg, list,
      h('div', { class: 'acts', style: 'margin-top:10px' },
        h('button', { class: 'btn', type: 'button', id: 'hk-resetall', onclick: () => { if (!Object.keys(user).length) return; for (const id of Object.keys(user)) delete user[id]; hkSaveUser(user); hkApply(); render(); msg.textContent = 'All shortcuts are back to their defaults.'; } }, 'Reset all'),
        h('button', { class: 'btn', type: 'button', id: 'hk-export', onclick: exportKeys }, 'Export'), h('button', { class: 'btn', type: 'button', id: 'hk-import', onclick: importKeys }, 'Import'),
        h('button', { class: 'btn', type: 'button', id: 'hk-sheet', onclick: sheet }, 'Printable cheat sheet')),
      h('p', { class: 'hint' }, 'Single-letter shortcuts are ignored while you type in a field. Tab shortcuts on the Lens and Elements tabs win over the same keys elsewhere. Shortcuts are kept in this browser.')], 'hk-dialog');
    const card = document.querySelector('#hk-dialog .card'); if (card) card.classList.add('wide');
    setTimeout(() => search.focus(), 30);
  }
  document.addEventListener('pointerover', (e) => { const p = e.target.closest && e.target.closest('.panel'); if (p) hk.hoverPanel = p; });

  // ═════════ RECENT DESIGNS AND DRAG-AND-DROP ═════════
  // A design you opened from a file or a link, or edited, is kept (up to 12, in IndexedDB) when another one replaces it,
  // so File → Recent designs brings it back. Dropping a file anywhere on the page opens it.
  const RECENT_MAX = 12;
  let recentCache = [];
  async function recentLoad() { const r = await idb.get('recent'); recentCache = Array.isArray(r) ? r : []; return recentCache; }
  let recentQ = Promise.resolve();
  function recentAdd(st, meta) {
    if (!st || !Array.isArray(st.rows)) return recentQ;
    const snap = clone(st);
    recentQ = recentQ.then(() => recentAddNow(snap, meta)).catch(() => {});
    return recentQ;
  }
  async function recentAddNow(st, meta) {
    await recentLoad();
    const name = st.name || 'Untitled', key = name + '|' + ((meta && meta.file) || '');
    const ent = { key, name, file: (meta && meta.file) || '', src: (meta && meta.src) || 'edited', time: Date.now(), n: st.rows.length, state: st };
    recentCache = [ent].concat(recentCache.filter((e) => e.key !== key)).slice(0, RECENT_MAX);
    await idb.set('recent', recentCache);
  }
  function recentKeep() { if (state && dirty) recentAdd(state, { src: 'edited', file: state._file || '' }); }
  const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(t).toLocaleDateString(); };
  function recentOpen(ent) {
    try { const st = clone(ent.state); adopt(st, 'Opened “' + ent.name + '” from recent designs'); } catch (e) { toast('Could not open: ' + e.message); }
  }
  async function showRecent() {
    await recentQ; await recentLoad();
    const list = h('div', { class: 'rclist', id: 'rc-list' });
    const render = () => {
      list.replaceChildren(...(recentCache.length ? recentCache.map((e, i) => h('div', { class: 'rcrow' },
        h('div', { class: 'rcmain' }, h('b', null, e.name), h('span', { class: 'hint' }, (e.file ? e.file + ' · ' : '') + ({ file: 'opened from a file', link: 'opened from a link', zmx: 'imported from Zemax', edited: 'edited here', drop: 'dropped on the page' }[e.src] || e.src) + ' · ' + e.n + ' surfaces · ' + ago(e.time))),
        h('button', { class: 'btn sm pri', type: 'button', id: 'rc-open-' + i, onclick: () => { document.getElementById('rc-dialog').remove(); recentOpen(e); } }, 'Open'),
        h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Remove ' + e.name + ' from the list', onclick: async () => { recentCache.splice(i, 1); await idb.set('recent', recentCache); render(); } }, 'Remove'))) : [h('p', { class: 'hint' }, 'Nothing yet. Designs you open from files or links, and designs you edit, appear here when another design replaces them.')]));
    };
    render();
    showDialog('Recent designs', [list, h('div', { class: 'acts', style: 'margin-top:10px' }, h('button', { class: 'btn', type: 'button', id: 'rc-clear', onclick: async () => { recentCache = []; await idb.set('recent', []); render(); } }, 'Clear the list')),
      h('p', { class: 'hint' }, 'Kept in this browser. Opening one keeps the design you have now in this list if it has edits. Tip: drop a .ptdesign.json or .zmx file anywhere on the page to open it.')], 'rc-dialog');
  }
  /** open any supported file: a design, a Zemax lens, a shortcut set */
  async function openFileObject(f) {
    const name = f.name || 'file', low = name.toLowerCase();
    const buf = await f.arrayBuffer();
    if (/\.zmx$/.test(low)) { importZmxBuf(buf, name); return; }
    const txt = decodeText(buf);
    let j = null; try { j = JSON.parse(txt); } catch (e) { /* maybe JSON lines */ }
    if (j && j.format === 'polartrace-shortcuts') { const u = j.keys || {}; const keep = {}; for (const [id, v] of Object.entries(u)) if (hkGet(id) && Array.isArray(v)) keep[id] = v.slice(0, 2); hkSaveUser(keep); hkApply(); toast('Loaded ' + Object.keys(keep).length + ' changed shortcuts from ' + name); return; }
    openText(txt, name, 'drop');
  }
  function initDrop() {
    let depth = 0;
    const ov = h('div', { class: 'dropov', id: 'dropov', 'aria-hidden': 'true' }, h('div', null, h('b', null, 'Drop to open'), h('span', null, 'A design (.ptdesign.json) or a Zemax lens (.zmx)')));
    document.body.append(ov);
    const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; ov.classList.add('on'); });
    window.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) ov.classList.remove('on'); });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; ov.classList.remove('on');
      // a drop on a field or panel that takes files itself (glass catalogues, measured data) is left to it
      if (e.target && e.target.closest && e.target.closest('[data-drop]')) return;
      const fs = [...e.dataTransfer.files];
      if (!fs.length) return;
      if (fs.length > 1) toast('Opened the first of ' + fs.length + ' files.');
      openFileObject(fs[0]);
    });
  }

  function showUnits() {
    const redraw = () => { try { localStorage.setItem('polartrace.units', JSON.stringify(UNITS)); } catch (e) { /* storage unavailable */ } unitsApply(); sbUpdate(); if (refreshers[active]) refreshers[active](); showUnits(); };
    const loc = (1.5).toLocaleString(navigator.language || undefined).includes(',') ? 'comma' : 'point';
    showDialog('Units and number format', [
      h('div', { class: 'form' },
        select('Lengths', UNITS.len, [['mm', 'Millimetres (mm)'], ['in', 'Inches (in)']], (v) => { UNITS.len = v; redraw(); }, 'un-len'),
        select('Decimal separator', UNITS.dec, [['auto', 'From the browser language (' + loc + ')'], ['.', 'Point: 1234.5678'], [',', 'Comma: 1234,5678']], (v) => { UNITS.dec = v; redraw(); }, 'un-dec')),
      h('p', null, 'Example: ' + num(1234.5678, 3) + '; a 25.4 mm length shows as ' + lenFmt(25.4, 2) + '.'),
      h('p', { class: 'hint' }, 'Inches apply to every length field (labels marked mm), the summary tiles, the status bar, the surface list, the layout scale bar and the element and assembly drawings. Designs are always stored in millimetres, so files and links open the same everywhere. Wavelengths stay in nm and spot sizes in µm. With a decimal comma, number fields accept either separator and CSV tables use semicolons.')], 'un-dialog');
  }

  // ── phones: a bottom bar of the four tab groups; each opens a sheet of its tabs ──
  const MNAV_ICON = { Build: '<path d="M3 13 13 3M9 3h4v4" stroke-linecap="round" stroke-linejoin="round"/>', Analyse: '<path d="M2.5 13.5h11M4 11V8M7 11V4.5M10 11V6.5M13 11V9" stroke-linecap="round"/>', Improve: '<path d="M2.5 11.5 6 8l3 2.5 4.5-6" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.5 4.5h3v3" stroke-linecap="round" stroke-linejoin="round"/>', Tools: '<path d="M10.5 2.8a3 3 0 0 0-3.6 3.9L2.8 10.8l2.4 2.4 4.1-4.1a3 3 0 0 0 3.9-3.6l-1.9 1.9-1.6-.4-.4-1.6z" stroke-linejoin="round"/>' };
  function initMnav() {
    const nav = h('nav', { class: 'mnav', id: 'mnav', 'aria-label': 'Workspaces (phone)' });
    const sheet = h('div', { class: 'msheet', id: 'msheet', role: 'dialog', 'aria-modal': 'true', hidden: true, onclick: (e) => { if (e.target === sheet) close(); } });
    const close = () => { sheet.hidden = true; };
    const openGroup = (gname, ids) => {
      const tn = TAB_NAME();
      sheet.replaceChildren(h('div', { class: 'msbox' }, h('div', { class: 'mshead' }, h('b', null, gname), h('button', { class: 'btn sm', type: 'button', onclick: close }, 'Close')),
        h('div', { class: 'msgrid' }, ...ids.map((id) => h('button', { type: 'button', class: 'mstab' + (id === active ? ' on' : ''), onclick: () => { close(); showTab(id); } }, tn[id], hkKeyOf('tab.' + id) ? h('small', null, hkKeyOf('tab.' + id)) : null)))));
      sheet.setAttribute('aria-label', gname); sheet.hidden = false;
      const f = sheet.querySelector('.mstab.on, .mstab'); if (f) f.focus();
    };
    const svg = (paths) => { const t = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); t.setAttribute('viewBox', '0 0 16 16'); t.setAttribute('fill', 'none'); t.setAttribute('stroke', 'currentColor'); t.setAttribute('stroke-width', '1.5'); t.setAttribute('aria-hidden', 'true'); t.innerHTML = paths; return t; };
    for (const [gname, ids] of TAB_GROUPS) nav.append(h('button', { type: 'button', class: 'mnb', 'data-g': gname, onclick: () => openGroup(gname, ids) }, svg(MNAV_ICON[gname] || MNAV_ICON.Tools), h('span', { class: 'mnl' }, gname), h('span', { class: 'mnt' })));
    nav.append(h('button', { type: 'button', class: 'mnb', onclick: () => openPalette() }, svg('<circle cx="7" cy="7" r="4.6"/><path d="M10.4 10.4 14 14" stroke-linecap="round"/>'), h('span', { class: 'mnl' }, 'Search'), h('span', { class: 'mnt' })));
    document.body.append(nav, sheet);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) close(); });
    mnavUpdate();
  }
  function mnavUpdate() {
    const nav = document.getElementById('mnav'); if (!nav) return;
    const tn = TAB_NAME();
    for (const b of nav.querySelectorAll('.mnb[data-g]')) { const g = TAB_GROUPS.find((x) => x[0] === b.dataset.g); const on = g && g[1].includes(active); b.classList.toggle('on', !!on); b.querySelector('.mnt').textContent = on ? tn[active] : ''; b.setAttribute('aria-current', on ? 'page' : 'false'); }
  }

  // ── accessibility: motion, high contrast, skip link, tab panels ──
  const A11Y = (() => { try { return Object.assign({ motion: 'system' }, JSON.parse(localStorage.getItem('polartrace.a11y') || '{}')); } catch (e) { return { motion: 'system' }; } })();
  function a11yApply() {
    const reduce = A11Y.motion === 'reduce' || (A11Y.motion === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    document.documentElement.toggleAttribute('data-reduce-motion', reduce);
  }
  function showA11y() {
    const set = (k, v) => { A11Y[k] = v; try { localStorage.setItem('polartrace.a11y', JSON.stringify(A11Y)); } catch (e) { /* storage unavailable */ } a11yApply(); showA11y(); };
    showDialog('Accessibility', [
      h('div', { class: 'form' },
        select('Theme', themeGet(), THEMES.map((t) => [t[0], ((s) => s[0].toUpperCase() + s.slice(1))(t[1].replace('Theme: ', ''))]), (v) => { themeSet(v); showA11y(); }, 'a11y-theme'),
        select('Motion', A11Y.motion, [['system', 'Follow the system setting'], ['reduce', 'Reduce: no animations'], ['allow', 'Allow animations']], (v) => set('motion', v), 'a11y-motion')),
      h('ul', null,
        h('li', null, 'Every control can be reached with the keyboard; ', h('kbd', null, hkKeyOf('keys') || 'Ctrl /'), ' lists the shortcuts, and you can rebind them.'),
        h('li', null, 'Charts and maps carry a text description for screen readers, and every table can be exported as CSV from its panel.'),
        h('li', null, 'High contrast uses black, white and saturated colours with thicker focus rings; the system high-contrast setting also turns it on when the theme follows the system.'),
        h('li', null, 'Dialogs keep the focus inside until they close, then return it to where you were. Press Esc to close any dialog, menu or the palette.')),
      h('p', { class: 'hint' }, 'Kept in this browser. Use the browser zoom (' + MOD + ' +) to make everything larger; the layout reflows down to phone width.')], 'a11y-dialog');
  }
  function initA11y() {
    a11yApply();
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', a11yApply);
    const skip = h('a', { class: 'skip', href: '#main', id: 'skiplink', onclick: (e) => { e.preventDefault(); const sec = document.getElementById('tab-' + active); const f = sec && sec.querySelector('button, input, select, canvas[tabindex], [tabindex="0"]'); if (f) f.focus(); else { const m = $('#main'); m.setAttribute('tabindex', '-1'); m.focus(); } } }, 'Skip to the workspace');
    document.body.prepend(skip);
    for (const [id] of TABS) { const sec = document.getElementById('tab-' + id); if (sec) { sec.setAttribute('role', 'tabpanel'); sec.setAttribute('aria-labelledby', 'tabbtn-' + id); } }
    // canvases without their own description get one from their panel's title
    const label = () => { for (const cv of document.querySelectorAll('section.tab.on canvas')) { if (cv.getAttribute('aria-label') || cv.getAttribute('aria-hidden') === 'true') continue; const p = cv.closest('.panel'), t = p && p.querySelector('h2'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', (t ? t.textContent.replace(/\s+(Expand|Pin|PNG|CSV)\b/g, '').trim().slice(0, 80) : 'Picture') + '. The numbers are in the tiles and tables beside it.'); } };
    new MutationObserver(() => { clearTimeout(initA11y.t); initA11y.t = setTimeout(label, 300); }).observe(document.getElementById('main'), { childList: true, subtree: true });
  }

  // ── status bar ──
  function sbSave() {
    const el = $('#sbSave'); if (!el) return;
    el.replaceChildren(h('span', { class: 'dot' + (dirty ? ' dirty' : '') }), dirty ? 'Edited, kept in this browser' : 'Saved in this browser');
    el.title = dirty ? 'Changes since the design was loaded or saved are kept in this browser automatically. File → Save writes a file.' : 'The design is kept in this browser.';
  }
  function sbFigs(f) {
    const el = $('#sbFigs'); if (!el) return;
    el.replaceChildren(...f.filter((x) => x && x[1] !== '—').flatMap(([k, v], i) => [i ? h('span', { class: 'sep', style: 'display:inline-block;margin:0 10px;vertical-align:-2px' }) : '', h('span', { class: 'fig' }, h('i', null, k), v)]));
  }
  // the status-bar figures follow every edit (a first-order calculation is cheap)
  function sbUpdate() {
    clearTimeout(sbUpdate.t);
    sbUpdate.t = setTimeout(() => {
      try {
        const p = prescription(), fo = call({ cmd: 'first_order', prescription: p, wl: state.wl / 1000 });
        const ok = fo && Number.isFinite(fo.efl);
        sbSpec(); cmBadge();
        sbFigs([['EFL', ok ? lenFmt(fo.efl, 2) : '—'], ok && state.src.kind === 'collimated' ? ['', 'f/' + num(Math.abs(fo.efl) / (2 * state.beam), 2)] : null, ['Surfaces', String(p.rows.length)], ['λ', allWavelengths().map((w) => num(w * 1000, 1)).join(', ') + ' nm']]);
      } catch (e) { sbFigs([]); }
    }, 120);
  }
  function sbStatus(msg) { const el = $('#sbStatus'); if (el) el.textContent = msg || ''; }
  /** the status bar while background runs are going: elapsed time, how many, and a Stop button after 1.5 s */
  function sbWorking(sec, n) {
    const el = $('#sbStatus'); if (!el) return;
    const label = 'Working' + (n > 1 ? ' (' + n + ' runs)' : '') + '… ' + (sec >= 1 ? sec.toFixed(sec < 10 ? 1 : 0) + ' s' : '');
    if (sec < 1.5) { el.textContent = label; return; }
    el.replaceChildren(h('span', null, label), ' ', h('button', { class: 'sbstop', type: 'button', id: 'sb-stop', title: 'Stop the background runs (' + (hkKeyOf('stop') || 'Esc') + ')', onclick: cancelWork }, 'Stop'));
  }

  // ── welcome: three ways in, and the keys worth knowing ──
  function showWelcome() {
    const start = (icon, title, text, fn) => h('button', { class: 'start', type: 'button', onclick: () => { document.querySelector('.modal') && document.querySelector('.modal').remove(); fn(); } }, svgIcon(icon), h('b', null, title), h('span', null, text));
    showDialog('Welcome to Polartrace', [h('div', { class: 'welcome' },
      h('p', { class: 'lede' }, 'Polarization ray tracing and lens design in one page: lenses, coatings, crystals, gratings and scatter, with spots, MTF, tolerancing and optimisation. Everything runs here; nothing is uploaded.'),
      h('div', { class: 'starts' },
        start('ex', 'Open an example', 'Forty-odd systems, from a doublet to a Wollaston prism, each opening on the view that shows it best.', () => openGallery()),
        start('cmd', 'Start from a specification', 'Give a focal length, f-number and field; the assistant builds a singlet, achromat, triplet or mirror.', () => showAssistant()),
        start('zmx', 'Import a Zemax file', 'Bring in a .zmx with its glasses; the material database resolves them.', () => fileAction('zmx'))),
      h('div', { class: 'keys' },
        h('kbd', null, MOD + ' K'), h('span', null, 'jump to any tab, analysis view or example'),
        h('kbd', null, '↑ ↓'), h('span', null, 'in a number field, nudge the last digit (Shift ×10)'),
        h('kbd', null, MOD + ' Z'), h('span', null, 'undo any edit; ' + MOD + ' ⇧ Z redoes'),
        h('kbd', null, MOD + ' S'), h('span', null, 'save the design as a file')),
      h('p', { class: 'hint' }, 'The full guide is under Help (the ? button), and every panel exports its picture or table from its header.'))]);
  }

  // ───────── boot ─────────
  async function boot() {
    await initWasm();
    if (!restore()) loadExample('Coated doublet', false);
    const main = $('#main');
    main.append(buildLens(), buildSpots(), buildRays(), buildAna(), buildOpt(), buildTol(), buildCoat(), buildGrat(), buildPol(), buildGhost(), buildStudyTab('env'), buildStudyTab('spec'), buildMat(), buildScript(), buildBoard(), buildElem(), buildVerify());
    wireExports();
    const tn = Object.fromEntries(TABS);
    $('#tabs').append(...TAB_GROUPS.map(([g, ids]) => h('div', { class: 'grp', role: 'presentation' }, h('span', { class: 'gl', 'aria-hidden': 'true' }, g),
      ...ids.map((id) => h('button', { type: 'button', role: 'tab', id: 'tabbtn-' + id, 'aria-selected': 'false', 'aria-controls': 'tab-' + id, onclick: () => showTab(id) }, tn[id])))));
    $('#tabs').addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const order = TAB_GROUPS.flatMap((x) => x[1]), i = order.indexOf(active), j = (i + (e.key === 'ArrowRight' ? 1 : -1) + order.length) % order.length;
      e.preventDefault(); showTab(order[j]); $('#tabbtn-' + order[j]).focus();
    });
    initSplits();
    $('#fileBtn').addEventListener('click', openFileMenu);
    $('#exBtn').addEventListener('click', openGallery);
    $('#cmdBtn').addEventListener('click', () => openPalette());
    $('#themeBtn').addEventListener('click', () => { const t = themeGet(), i = THEMES.findIndex((x) => x[0] === t); themeSet(THEMES[(i + 1) % THEMES.length][0]); toast(THEMES[(i + 1) % THEMES.length][1]); });
    $('#designChip').addEventListener('click', renameDesign);
    $('#cfgSel').addEventListener('change', (e) => mcSwitch(+e.target.value));
    renderCfgBar();
    $('#undoBtn').addEventListener('click', () => histGo(-1));
    $('#redoBtn').addEventListener('click', () => histGo(1));
    hkInit();
    document.addEventListener('keydown', hkDispatch);
    recentLoad(); initDrop(); initMnav(); initA11y();
    histInit();
    try { dirty = localStorage.getItem('polartrace.dirty') === '1'; } catch (e) { /* storage unavailable */ }
    showName();
    sbUpdate();
    showEngineChip();
    $('#engineChip').addEventListener('click', showParallelDialog);
    $('#engineChip').setAttribute('role', 'button'); $('#engineChip').setAttribute('tabindex', '0'); $('#engineChip').title = 'Engine and parallel runs';
    $('#helpBtn').addEventListener('click', showHelp);
    { const cb = $('#cmBtn'); if (cb) cb.addEventListener('click', () => showComments()); const sp = $('#sbSpec'); if (sp) { sp.addEventListener('click', () => showTab('spec')); sp.setAttribute('role', 'button'); sp.setAttribute('tabindex', '0'); } cmBadge(); boardLoad(); }
    $('#assistBtn').addEventListener('click', () => showAssistant());
    const fromLink = loadFromHash() || loadFromParams();
    const start = (location.hash || '').slice(1);
    if (!fromLink) showTab(TABS.some(([id]) => id === start) ? start : 'lens');
    try { if (!fromLink && !localStorage.getItem('polartrace.seenHelp')) { localStorage.setItem('polartrace.seenHelp', '1'); showWelcome(); } } catch (e) { /* storage unavailable */ }
    const redraw = () => refreshers[active] && (active === 'lens' ? drawLens() : active === 'opt' ? drawOptChart() : active === 'ghost' ? drawGhost() : active === 'spots' ? drawSpots() : active === 'ana' ? drawAna() : active === 'tol' ? drawTol() : refreshers[active]());
    window.addEventListener('resize', () => { if (active === 'lens') lens.view.fit = true; if (active === 'ghost') gh.view.fit = true; redraw(); });
    window.addEventListener('hashchange', () => { if (/^#(design|s)=/.test(location.hash)) { loadFromHash(); return; } if (loadFromParams()) return; const id = (location.hash || '').slice(1); if (id !== active && TABS.some(([t]) => t === id)) showTab(id); });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
    new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(redraw);
  }
  boot();
})();
