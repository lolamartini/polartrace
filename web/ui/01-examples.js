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
  const ROW_DEFAULTS = { kind: 'standard', conic: 0, asph: [], rx: null, kx: 0, poly: [], zern: [], zset: 'fringe', qc: [], normR: null, mesh: null, meshName: '', meshScale: 1, meshCenter: true, ap: 'circular', inner: 0, hx: 0, hy: 0, place: 'axis', g: [0, 0, 0, 0, 0, 0], coating: '', flip: false, mirror: false, stop: false, tx: 0, ty: 0, tz: 0, dx: 0, dy: 0, follow: 'None', cry: '', cryNo: 'Calcite (o)', cryNe: 'Calcite (e)', cryN3: 'n=1.63', cryTheta: 90, cryPhi: 45, cryEuler: [0, 0, 0], cryMode: 'o', cryFrame: 'local', cryRot: 0, cryRotWl: 589.3, reflMode: '', ns: false, nsFront: 'amb', nsBack: 'self', dep: '', depA: 0.5, depB: 0.3, depM: '1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1', depCombine: 'after', depFrame: 'global', depCorr: '', depL: 5, depMu: 0, gr: '', grPeriod: 1, grDepth: 0.3, grFill: 0.5, grAngle: 0, grOrder: 1, grRidge: 'N-BK7', grGroove: '', grN: 10, grTp: 1, grTb: 0, grPh: '', grPhC: '', grPhR: 10, grPhF: 100, grPhW: 550, grPhEff: 'ideal', grProfile: 'lamellar', grBire: false, grNo: 'Liquid crystal (o) 1.52', grNe: 'Liquid crystal (e) 1.73', grAxTh: 90, grAxPh: 0, sc: '', scTis: 0.001, scSide: '', scSigma: 2, scSlope: -2, scRoll: 0.01, scDepol: 0, scRings: 4, scAz: 12, smode: '', st: '', stB: 10, stAng: 0, stR: 10, stP: 2, stDT: 5, stE: 82, stK: 2.77, grin: null, taper: 0, taperA2: 0 };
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
    'GRIN rod lens: quarter pitch focuses on its back face': { wl: 632.8, field: [0, 0], beam: 0.4, pattern: 'fan_y', nrays: 11, ambient: 'Air',
      show: { tab: 'ana', ana: 'fan', tip: 'Analysis → Ray fans: a 4.63 mm gradient-index rod with flat faces: its index falls from the axis as r² (nr2 = −0.093 /mm², g = 0.339 /mm), so the rays curve inside it and a collimated beam comes to a focus on the back face, a quarter of the 18.5 mm pitch. The fans show the small aberration left by the r⁴ term; change the profile in the Surface panel under Gradient index.' },
      rows: [
      row('GRIN rod (front)', null, 4.6336, 'N-SK16', 0.9, { grin: { nr2: -0.09296, nr4: 0.0006 } }),
      row('Back face (focus)', null, 0, 'Air', 0.9)] },
    'Tilted lens: nodal aberrations move off axis': { wl: 587.6, field: [0, 0], fields: [[0, 0], [0, 3]], beam: 5, pattern: 'fan_y', nrays: 11, ambient: 'Air',
      show: { tab: 'ana', ana: 'nodal', tip: 'Analysis → Full-field aberrations: an f/9.5 N-BK7 singlet with its stop 20 mm in front, tilted by 1.5° about x. A centred lens has zero coma and astigmatism on axis; the tilt moves the coma node (red cross, right) 1.3° off axis and splits astigmatism into two nodes 0.9° apart (left). Set the lens tilts to 0 on the Lens tab to bring every node back to the centre.' },
      rows: [
      row('Stop', null, 20, 'Air', 5, { stop: true }),
      row('Singlet front', 60, 5, 'N-BK7', 8, { tx: 1.5 }),
      row('Singlet back', -300, 94.449, 'Air', 8, { tx: 1.5 }),
      row('Image', null, 0, 'Air', 25)] },
    'Null test: f/4 paraboloid with a CGH': { wl: 632.8, field: [0, 0], beam: 50, pattern: 'fan_y', nrays: 11, ambient: 'Air',
      show: { tab: 'ana', ana: 'null', tip: 'Analysis → Interferometric null test: a 100 mm f/4 paraboloid tested at its centre of curvature departs 3.0 µm from the best-fit sphere (9.6 waves double pass at 633 nm). A computer-generated hologram halfway to the interferometer focus, 1.5 lines/mm at most, turns the spherical test wave into the paraboloid’s normals; tracing the whole double-pass test through it leaves 2 × 10⁻⁵ waves RMS.' },
      rows: [
      row('Paraboloid', -400, -200, 'Air', 50, { conic: -1, mirror: true }),
      row('Focus', null, 0, 'Air', 5)] },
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
      src: { kind: 'point', pos: [0, 0, -10], aim: 7, csv: '' }, show: { tab: 'pol', pol: 'jones', part: 'amp', pn: 121, scale: 'each', tip: 'Polarization → Jones pupil, cross-polarized elements: a 90 µm liquid-crystal film with its axis along the beam, in a cone of NA 0.57, draws the conoscopic interference figure — isochromatic rings crossed by the dark isogyres.' }, rows: [
      row('Cover glass', null, 1, 'Glass n=1.52', 14),
      row('LC film (cemented)', null, 1, 'Glass n=1.52', 14, { coating: 'Liquid-crystal C-plate, 90 µm' }),
      row('Back of cell', null, 8, 'Air', 14),
      row('Detector', null, 0, 'Air', 40)] },
  };

