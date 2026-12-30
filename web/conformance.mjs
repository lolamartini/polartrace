// Conformance check: the JavaScript engine must reproduce the Rust engine.
// Usage: node web/conformance.mjs [--write]   (needs target/release/pt; SHARD=i/n and LAST=n run a part, see below)
// --write also saves web/conformance_cases.json, which the app re-runs on device.
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { readFileSync, writeFileSync } from 'fs';
const require = createRequire(import.meta.url);
const engine = require('./engine.js');

const C = (n, k = 0) => ({ Constant: { n, k } });
const cat = (name) => ({ Catalog: { name } });
const layer = (medium, thickness) => ({ Layer: { medium, thickness, label: '' } });
const iso = (m) => ({ Iso: m });
const biax = (n, phi = 0, theta = 0, psi = 0) => ({ Biaxial: { n: n.map((x) => C(x)), phi_deg: phi, theta_deg: theta, psi_deg: psi } });
const qw = (at_um) => ({ Qwot: { at_um } });
const ar = { name: 'AR', items: [layer(iso(C(2.1)), { Nm: 18 }), layer(iso(cat('MgF2')), qw(0.6))] };
const hr = { name: 'HR', items: [{ Repeat: { times: 8, items: [layer(iso(C(2.35)), qw(0.55)), layer(iso(C(1.46)), qw(0.55))] } }, layer(iso(C(0.2, 3.4)), { Nm: 30 })] };
const bi = { name: 'biaxial', items: [layer(biax([1.5, 1.7, 1.9], 20, 35, -50), { Nm: 210 }), layer(iso(C(2.1)), { Nm: 70 })] };
const rp = { name: 'RP', items: [0.47, 0.55, 0.63].map((w) => ({ Repeat: { times: 30, items: [layer(biax([1.8, 1.57, 1.57], 30), qw(w)), layer(iso(C(1.57)), qw(w))] } })) };
const none = { name: '', items: [] };
const row = (radius, thickness, material, semi_diameter, extra = {}) => Object.assign({ name: '', radius, conic: 0, asphere: [], thickness, material, semi_diameter, coating: none, mirror: false }, extra);

const doublet = { name: 'doublet', ambient: cat('AIR'), rows: [
  row(61.47, 6, cat('N-BK7'), 12.7, { coating: ar }), row(-44.64, 2.5, cat('N-SF11'), 12.7),
  row(-129.94, 95, cat('AIR'), 12.7, { coating: ar }), row(null, 0, cat('AIR'), null)] };
const asphere = { name: 'asphere', ambient: C(1), rows: [
  row(25, 8, C(1.58), 11, { conic: -0.8, asphere: [2e-6, -1.5e-9], coating: bi }),
  row(null, 30, C(1), 11, { coating: bi }), row(null, 0, C(1), null)] };
const cass = { name: 'two mirror', ambient: C(1), rows: [
  row(-200, -60, C(1), 30, { mirror: true, conic: -1, coating: hr }),
  row(-90, 80, C(1.5, 0), 12, { mirror: true, conic: -2.2, coating: bi }), row(null, 0, C(1), null)] };
const pancake = { name: 'pancake', ambient: C(1.57), rows: [
  row(null, 5, C(1.57), 20, { coating: { name: 'hm', items: [layer(iso(C(0.13, 3.3)), { Nm: 24 })] } }),
  row(null, 1, C(1.57), 20, { coating: { name: 'qwp', items: [layer(biax([1.67, 1.57, 1.57], 45), { Nm: 1375 })] } }),
  row(-80, -1, C(1.57), 20, { coating: rp, mirror: true }),
  row(null, -5, C(1.57), 20, { coating: { name: 'qwp', items: [layer(biax([1.67, 1.57, 1.57], 45), { Nm: 1375 })] } }),
  row(null, 5, C(1.57), 20, { coating: { name: 'hm', items: [layer(iso(C(0.13, 3.3)), { Nm: 24 })] }, mirror: true }),
  row(null, 1, C(1.57), 20, { coating: { name: 'qwp', items: [layer(biax([1.67, 1.57, 1.57], 45), { Nm: 1375 })] } }),
  row(-80, 10, C(1.0), 20, { coating: rp }), row(null, 0, C(1), null)] };
const tir = { name: 'tir', ambient: C(1.6), rows: [row(18, 5, C(1.0), 17.5), row(null, 0, C(1), null)] };
const fold = { name: 'fold mirror', ambient: C(1), rows: [
  row(40, 5, cat('N-BK7'), 12, { coating: ar }), row(-40, 30, C(1), 12),
  row(null, -25, C(1.5), 18, { mirror: true, tilt: [45, 0, 0], follow: 'Fold', coating: hr }),
  row(null, 0, C(1), null, { decenter: [0.5, -0.3] })] };
const prism = { name: 'prism tir', ambient: C(1), rows: [
  row(null, 12, cat('N-BK7'), 10), row(null, -12, C(1), 16, { tilt: [45, 0, 0], follow: 'Fold' }),
  row(null, -8, C(1), 10, { coating: bi }), row(null, 0, C(1), null)] };
const wedge = { name: 'tilted plate', ambient: C(1), rows: [
  row(30, 6, C(1.6), 10, { tilt: [3, -8, 20], decenter: [1, -2], coating: bi }), row(null, 12, C(1), 10, { tilt: [10, 5, 0], follow: 'Tilt', coating: ar }),
  row(null, 0, C(1), null)] };
// sphere sag sampled as a triangle mesh (height field), front face of a lens
function sphereMesh(R, half, m) {
  const z = (x, y) => { const r2 = x * x + y * y; return r2 / (R * (1 + Math.sqrt(1 - r2 / (R * R)))); };
  const P = (i, j) => { const x = -half + 2 * half * i / m, y = -half + 2 * half * j / m; return [x, y, z(x, y)]; };
  const out = [];
  for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) {
    const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
    out.push([...a, ...b, ...c], [...a, ...c, ...d]);
  }
  return out;
}
const cyl = { name: 'cylinder', ambient: C(1), rows: [
  row(50, 6, cat('N-BK7'), null, { kind: 'biconic', radius_x: null, conic: -0.3, aperture: { Rectangular: { half_x: 12, half_y: 8 } }, coating: ar }),
  row(-200, 60, C(1), null, { kind: 'biconic', radius_x: -120, conic_x: 0.4, aperture: { Elliptical: { half_x: 12, half_y: 9 } } }),
  row(null, 0, C(1), null)] };
const freeform = { name: 'freeform mirror', ambient: C(1), rows: [
  row(-300, -70, C(1.5), null, { kind: 'polynomial', poly: [[2, 0, 4e-4], [0, 2, -2e-4], [2, 1, 3e-6], [0, 3, -1e-6]], mirror: true, coating: hr,
    global: { origin: [0.5, -1, 2], tilt: [4, -2, 10] }, follow: 'Fold', aperture: { Annular: { inner: 3, outer: 22 } } }),
  row(null, 0, C(1), 30, { global: { origin: [0, 9, -68], tilt: [-8, 0, 0] } })] };
const meshLens = { name: 'mesh lens', ambient: C(1), rows: [
  row(40, 7, C(1.6), null, { kind: 'mesh', mesh: sphereMesh(40, 12, 10), coating: bi }),
  row(-60, 50, C(1), 11, { coating: ar }),
  row(null, 0, C(1), 15)] };
const cooke = { name: 'Cooke triplet', ambient: cat('AIR'), stop: 4, rows: [
  row(22.01359, 3.25896, cat('N-SK16'), 10, { coating: ar }), row(-435.76044, 6.00755, cat('AIR'), 10),
  row(-22.21328, 0.99997, cat('N-F2'), 6.5), row(20.29192, 4.75041, cat('AIR'), 6.5),
  row(null, 2.0, cat('AIR'), 4.6), row(79.6836, 2.95208, cat('N-SK16'), 8.5), row(-18.39533, 42.20778, cat('AIR'), 8.5, { coating: ar }),
  row(null, 0, cat('AIR'), 20)] };
const ptsrc = (pos, R, n, pattern) => ({ kind: 'point', position: pos, radius: R, n, pattern });
const listSrc = { kind: 'list', rays: [
  { r: [0, 2, -30], k: [0, -0.02, 1] },
  { r: [3, -1, -30], k: [-0.05, 0.03, 1], wl: 0.486 },
  { r: [-4, 4, -25], k: [0.1, -0.1, 1], wl: 0.656, jones: [[0, 0], [1, 0]] },
  { r: [6, 0, -20], k: [0, 0, 1], jones: [[0.7071, 0], [0, 0.7071]] }] };
const rii = readFileSync(new URL('../data/rii/Al-Rakic.yml', import.meta.url), 'utf8');
const riiBk7 = readFileSync(new URL('../data/rii/N-BK7.yml', import.meta.url), 'utf8');

const reqs = [];
for (const [p, wl, field, R] of [[doublet, 0.5876, [0, 0], 11], [doublet, 0.4861, [2, 3], 9], [asphere, 0.55, [0, 5], 9], [cass, 0.633, [0.3, 0.2], 28], [pancake, 0.55, [4, 7], 8], [tir, 0.55, [0, 0], 17], [fold, 0.55, [1, 2], 9], [prism, 0.6328, [2, -3], 6], [wedge, 0.55, [0, 4], 7]]) {
  const pz = { jones: [[0.6, 0.2], [-0.3, 0.7]] };
  reqs.push({ cmd: 'layout', prescription: p, wl });
  reqs.push({ cmd: 'trace', prescription: p, wl, field, beam_radius: R, pattern: 'cross', n: 7 });
  reqs.push({ cmd: 'pupil', prescription: p, wl, field, beam_radius: R, n: 7 });
  reqs.push({ cmd: 'first_order', prescription: p, wl });
  const rad = Math.PI / 180, d = [Math.tan(field[0] * rad), Math.tan(field[1] * rad), 1];
  reqs.push({ cmd: 'inspect', prescription: p, wl, ray: { r: [0.31 * R - 25 * d[0], -0.47 * R - 25 * d[1], -25], k: d } });
  reqs.push({ cmd: 'inspect', prescription: p, wl, polarization: pz, ray: { r: [-0.2 * R - 25 * d[0], 0.4 * R - 25 * d[1], -25], k: d } });
  reqs.push({ cmd: 'pupil', prescription: p, wl, field, beam_radius: R, n: 5, polarization: pz });
  reqs.push({ cmd: 'trace', prescription: p, wl, field, beam_radius: R, pattern: 'grid', n: 4, polarization: { jones: [[1, 0], [0, -1]] } });
}
for (const [coating, nin, nout] of [[ar, C(1), cat('N-BK7')], [hr, C(1), C(1.52)], [bi, C(1), C(1.6)], [rp, C(1.57), C(1.57)], [none, C(1.5), C(1)]]) {
  reqs.push({ cmd: 'coating_scan', coating, n_in: nin, n_out: nout, scan: 'wavelength', from: 0.4, to: 0.75, steps: 35, aoi_deg: 25 });
  reqs.push({ cmd: 'coating_scan', coating, n_in: nin, n_out: nout, scan: 'angle', from: 0, to: 85, steps: 17, wl: 0.55 });
}
// color and photometry (0.26)
{
  const w = []; for (let l = 0.36; l <= 0.8001; l += 0.01) w.push(+l.toFixed(3));
  const bb = w.map((l) => 1 / Math.pow(l, 5) / (Math.exp(14388 / (l * 3000)) - 1));
  reqs.push({ cmd: 'colour', spectrum: { wl: w, values: w.map((l) => 0.5 + 0.4 * Math.sin(l * 40)) }, illuminant: 'D65' });
  reqs.push({ cmd: 'colour', spectrum: { wl: w, values: w.map((l) => Math.exp(-(((l - 0.6) / 0.03) ** 2))) }, kind: 'transmittance', illuminant: 'A' });
  reqs.push({ cmd: 'colour', spectrum: { wl: w, values: bb }, kind: 'emission' });
  reqs.push({ cmd: 'coating_colour', coating: hr, n_in: C(1), n_out: C(1.52), aoi_deg: [0, 30, 60], illuminant: 'D65' });
  reqs.push({ cmd: 'coating_colour', coating: ar, n_in: C(1), n_out: cat('N-BK7'), aoi_deg: 45, illuminant: 'E', environment: { humidity: 60, low: { packing: 0.9 } } });
  reqs.push({ cmd: 'nsc_trace', prescription: doublet, wl: 0.55, seed: 7, paths: 0, sources: [{ kind: 'point', position: [0, 0, -40], direction: [0, 0, 1], cone_deg: 8, rays: 1500, power: 2, wavelengths: [[0.45, 1], [0.55, 2], [0.63, 1]] }], detectors: [{ row: 3, nx: 16 }], far_field: { nx: 12, max_deg: 30 } });
}
// schematic eye and eye box (0.26)
{
  reqs.push({ cmd: 'eye_rows', accommodation_d: 0, pupil_mm: 4, wl: 0.5876 });
  reqs.push({ cmd: 'eye_rows', accommodation_d: 3, pupil_mm: 2.5, wl: 0.48 });
  const K = (n) => ({ Catalog: { name: n } });
  const tel = { name: 'Kepler 4x', ambient: C(1), stop: 0, rows: [{ name: 'Objective', radius: 103.4, thickness: 4, material: K('N-BK7'), semi_diameter: 12 }, { radius: -103.4, thickness: 123.5, material: C(1), semi_diameter: 12 },
    { name: 'Eyepiece', radius: 25.8, thickness: 5, material: K('N-BK7'), semi_diameter: 10 }, { radius: -25.8, thickness: 28, material: C(1), semi_diameter: 10 }, { name: 'Exit pupil', radius: null, thickness: 0, material: C(1), semi_diameter: 10 }] };
  reqs.push({ cmd: 'eyebox', prescription: tel, wl: 0.5876, wavelengths: [0.5876, 0.4861], source: { kind: 'collimated', fields: [[0, 0], [0, 1.5]], radius: 10, n: 9 }, eye: { pupil_mm: 4, relief_mm: 1, accommodation_d: 0.5 }, nx: 3, ny: 2, half: [3, 2] });
}
// diffractive phase surfaces and metasurfaces (0.26)
{
  const doe = (ph, model, extra) => ({ name: 'doe', ambient: C(1), rows: [{ name: 'DOE', radius: 60, thickness: 3, material: cat('N-BK7'), semi_diameter: 10 }, Object.assign({ name: 'Phase', radius: null, thickness: 90, material: C(1), semi_diameter: 10, grating: Object.assign({ period_um: 1, order: 1, model, phase: ph }, extra || {}) }), { radius: null, thickness: 0, material: C(1), semi_diameter: 10 }] });
  const src = { kind: 'collimated', radius: 8, n: 9, fields: [[0, 0], [0, 3]] };
  reqs.push({ cmd: 'spots', prescription: doe({ kind: 'radial', coeffs: [-300, 12, -0.5], norm_radius: 10, design_um: 0.55 }, 'ideal'), wl: 0.55, wavelengths: [0.55, 0.48, 0.65], source: src });
  reqs.push({ cmd: 'trace', prescription: doe({ kind: 'hyperbolic', focal_mm: 80, design_um: 0.6, efficiency: 'kinoform', blaze_order: 1 }, 'ideal'), wl: 0.5, source: src });
  reqs.push({ cmd: 'first_order', prescription: doe({ kind: 'radial', coeffs: [-400], norm_radius: 10, design_um: 0.5876 }, 'ideal'), wl: 0.4861 });
  reqs.push({ cmd: 'trace', prescription: doe({ kind: 'linear', period_um: 2, angle_deg: 30 }, 'rcwa', { depth_um: 0.4, fill: 0.5, ridge: cat('N-BK7'), harmonics: 6 }), wl: 0.55, source: { kind: 'collimated', radius: 2, n: 3, fields: [[0, 0]] } });
  reqs.push({ cmd: 'trace', prescription: doe({ kind: 'radial', coeffs: [-200], norm_radius: 10, design_um: 0.55 }, 'rcwa', { depth_um: 0.5, fill: 0.5, ridge: cat('N-BK7'), harmonics: 5 }), wl: 0.55, source: { kind: 'collimated', radius: 5, n: 3, fields: [[0, 0]] } });
}
// measured sources: IES, EULUMDAT, ray files; angular far field and LM-63 export (0.26)
{
  const iesText = "IESNA:LM-63-2002\nTILT=NONE\n1 -1 1 19 7 1 2 0 0 0\n1 1 0\n0 5 10 15 20 25 30 35 40 45 50 55 60 65 70 75 80 85 90\n0 30 60 90 120 150 180\n1500.0000 1494.2920 1477.2116 1448.8887 1409.5389 1359.4617 1299.0381 1228.7281 1149.0667 1060.6602 964.1814 860.3647 750.0000 633.9274 513.0302 388.2286 260.4723 130.7336 0.0000\n1433.0127 1427.5597 1411.2420 1384.1840 1346.5915 1298.7506 1241.0254 1173.8553 1097.7514 1013.2930 921.1228 821.9423 716.5064 605.6173 490.1192 370.8910 248.8400 124.8953 0.0000\n1250.0000 1245.2434 1231.0097 1207.4073 1174.6158 1132.8847 1082.5318 1023.9401 957.5556 883.8835 803.4845 716.9705 625.0000 528.2728 427.5252 323.5238 217.0602 108.9447 0.0000\n1000.0000 996.1947 984.8078 965.9258 939.6926 906.3078 866.0254 819.1520 766.0444 707.1068 642.7876 573.5764 500.0000 422.6183 342.0201 258.8190 173.6482 87.1557 0.0000\n750.0000 747.1460 738.6058 724.4444 704.7695 679.7308 649.5191 614.3640 574.5333 530.3301 482.0907 430.1823 375.0000 316.9637 256.5151 194.1143 130.2361 65.3668 0.0000\n566.9873 564.8297 558.3735 547.6677 532.7938 513.8650 491.0254 464.4488 434.3375 400.9206 364.4524 325.2106 283.4936 239.6192 193.9211 146.7471 98.4563 49.4162 0.0000\n500.0000 498.0973 492.4039 482.9629 469.8463 453.1539 433.0127 409.5760 383.0222 353.5534 321.3938 286.7882 250.0000 211.3091 171.0101 129.4095 86.8241 43.5779 0.0000\n", ldtText = "Polartrace test\n1\n1\n1\n0\n19\n5\nreport\nLambertian LDT\n1\nlamb.ldt\ndate\n100\n100\n10\n100\n100\n0\n0\n0\n0\n100\n100\n1.0\n0\n1\n1\nLED\n1000\n4000\n80\n10\n1\n1\n1\n1\n1\n1\n1\n1\n1\n1\n0\n0\n5\n10\n15\n20\n25\n30\n35\n40\n45\n50\n55\n60\n65\n70\n75\n80\n85\n90\n1000.0000\n996.1947\n984.8078\n965.9258\n939.6926\n906.3078\n866.0254\n819.1520\n766.0444\n707.1068\n642.7876\n573.5764\n500.0000\n422.6183\n342.0201\n258.8190\n173.6482\n87.1557\n0.0000\n", raysText = "x,y,z,l,m,n,power,wl\n0 0 0 0 0 1 1 0.55\n1 0 0 0 0 1 2 0.55\n0 1 0 0 0.6 0.8 1 0.6\n";
  reqs.push({ cmd: 'parse_ies', text: iesText });
  reqs.push({ cmd: 'parse_ldt', text: ldtText });
  reqs.push({ cmd: 'parse_rays', text: raysText });
  const lum = { v_deg: [0, 30, 60, 90, 180], h_deg: [0, 90, 180, 270, 360], candela: [[100, 90, 40, 5, 0], [100, 70, 30, 2, 0], [100, 50, 20, 1, 0], [100, 70, 30, 2, 0], [100, 90, 40, 5, 0]] };
  reqs.push({ cmd: 'nsc_trace', prescription: doublet, wl: 0.55, seed: 4, paths: 3, sources: [{ kind: 'luminaire', luminaire: lum, position: [0, 0, -30], direction: [0, 0, 1], radius: 0.5, rays: 1200, power: 1 }], detectors: [{ row: 3, nx: 8 }], far_field: { kind: 'angular', v_step_deg: 15, h_step_deg: 45 }, label: 'doublet <test>' });
  reqs.push({ cmd: 'nsc_trace', prescription: doublet, wl: 0.55, seed: 5, paths: 2, sources: [{ kind: 'rays', rays_list: [[0, 0, 0, 0, 0, 1, 1, 0.55], [1, 0.5, 0, 0, 0.05, 1, 2, 0.6], [-2, 0, 0, 0.02, 0, 1, 1, 0]], position: [0, 0, -5], power: 3 }], detectors: [{ row: 3, nx: 4 }] });
}
// ultrafast pulses (0.27): third derivatives of a ~1e6 rad phase amplify rounding, so compared at 1e-4
{
  const sing = { name: 'singlet', ambient: cat('AIR'), rows: [row(51.68, 4, cat('N-BK7'), 12), row(null, 96, cat('AIR'), 12), row(null, 0, cat('AIR'), null)] };
  reqs.push({ cmd: 'pulse', prescription: sing, wl: 0.8, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 7, pulse: { fwhm_fs: 20, gdd_fs2: -150 } });
  reqs.push({ cmd: 'pulse', prescription: doublet, wl: 0.8, source: { kind: 'collimated', fields: [[0, 1]], radius: 6 }, n: 5, pulse: { fwhm_fs: 40, shape: 'sech2', polarization: 'y' } });
}
// partially coherent imaging (0.27)
{
  const cA = (f) => ({ kind: 'collimated', fields: [f], aim: 'stop' });
  reqs.push({ cmd: 'partial_coherence', prescription: cooke, wl: 0.5876, source: cA([0, 5]), n: 17, object: { kind: 'bars', duty: 0.4, period_um: 12, background: 0.1 }, illumination: { kind: 'annular', sigma_in: 0.3, sigma_out: 0.7, source_n: 15 }, sweep: { steps: 9 } });
  reqs.push({ cmd: 'partial_coherence', prescription: cooke, wl: 0.5876, source: cA([0, 0]), n: 17, object: { kind: 'edge' }, illumination: { kind: 'dipole', sigma_c: 0.5, radius: 0.2, source_n: 11 }, nx: 41 });
  reqs.push({ cmd: 'partial_coherence', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 21, object: { kind: 'sine', depth: 0.3, period_um: 8 }, illumination: { kind: 'disk', sigma: 0.5, source_n: 9 } });
}
// image sensors (0.27)
{
  const N = 41, img = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = i - 20, y = j - 20; img.push(Math.exp(-(x * x + y * y) / 120) + 0.05); }
  const S = [img, img.map((v) => 0.3 * v), img.map((v) => -0.2 * v), img.map(() => 0)];
  reqs.push({ cmd: 'sensor', input: { nx: N, ny: N, dx_um: 0.7, image: img, irradiance_w_m2: 0.02, wl: 0.6 }, sensor: { pixel_um: 2.2, fill_factor: 0.7, qe: [[0.4, 0.3], [0.55, 0.75], [0.7, 0.5]], full_well_e: 8000, read_noise_e: 2, dark_e_per_s: 50, exposure_s: 0.005, bits: 10, offset_dn: 20, prnu: 0.01, dsnu_e: 1.5, seed: 3 } });
  reqs.push({ cmd: 'sensor', input: { nx: N, ny: N, dx_um: 0.7, stokes: S, irradiance_w_m2: 0.05, wl: 0.55 }, sensor: { pixel_um: 1.8, polarizer: { extinction_ratio: 300 }, full_well_e: 20000, read_noise_e: 2, bits: 12, seed: 9 } });
}
// STOP analysis, cost-aware tolerancing and assembly shims (0.27)
{
  const nodes = []; for (let k = 0; k < 60; k++) { const r = 20 * Math.sqrt((k * 0.618034) % 1), t = 2.399963 * k, x = r * Math.cos(t), y = r * Math.sin(t); nodes.push([x, y, 1e-4 * (x * x - y * y) / 400 + 3e-5 * x / 20 + 2e-5]); }
  reqs.push({ cmd: 'fit_deformation', nodes, norm_radius: 20, terms: 15, remove: ['piston', 'tilt', 'power'] });
  const par = { name: 'paraboloid', ambient: C(1), rows: [row(-400, -200, C(0.13, 3.3), 30, { conic: -1, mirror: true }), row(null, 0, C(1), 10)] };
  reqs.push({ cmd: 'stop_analysis', prescription: par, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [0, 0.2]], radius: 10, n: 5 }, pupil_n: 11, cases: [{ name: 'sag', rows: [{ row: 0, zernike: [0, 0, 0, 2e-5, 0, 0, 0, 0, 0, 3e-5], decenter: [0.01, 0], tilt: [0.002, 0, 0] }] }] });
  reqs.push({ cmd: 'stop_analysis', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0]], radius: 8, n: 5 }, pupil_n: 9, cases: [{ name: 'hot', temperature_c: 50, rows: [{ row: 1, dz: 0.02, zernike: [0, 0, 0, 1e-5], norm_radius: 12 }] }] });
  reqs.push({ cmd: 'tolerance', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 5, tolerances: { radius_frac: 0.005, thickness_mm: 0.05, decenter_mm: 0.02, tilt_deg: 0, index: 0.0005 }, per_row: [{ row: 0, kind: 'radius', tol: 0.001 }, { row: 1, kind: 'decenter_x', tol: 0 }], monte_carlo: { trials: 8, seed: 5 } });
  reqs.push({ cmd: 'tolerance_cost', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 10 }, n: 5, tolerances: { radius_frac: 0.005, thickness_mm: 0.05, decenter_mm: 0.02, tilt_deg: 0.02, index: 0.0005 }, budget: 3, cost: { decenter: { c0: 2, min: 0.01 } }, monte_carlo: { trials: 6, seed: 1 } });
  // embedded refractiveindex.info database
  reqs.push({ cmd: 'rii_catalog', query: 'silver', limit: 40 }, { cmd: 'rii_catalog', query: 'n-sf', shelf: 'specs', limit: 60 });
  reqs.push({ cmd: 'rii_page', page: 'main/Ag/Johnson', data: true, wavelengths: [0.19, 0.4, 0.55, 1.2, 2.5] }, { cmd: 'rii_page', page: 'main/CaMg_CO3_2/Querry-o', wavelengths: [2.5, 3.0, 3.1546] });
  for (const pg of ['main/SiO2/Malitson', 'main/Si/Green-2008', 'main/BeAl2O4/Walling-γ', 'main/H2O/Hale', 'organic/benzene/Moutzouris', 'specs/OHARA-optical/S-LAH79', 'other/AlAs-GaAs/Papatryfonos-0'])
    reqs.push({ cmd: 'material', material: { RiiDb: { page: pg } }, from: 0.3, to: 2.0, steps: 40 });
  const dbLens = { name: 'db singlet', ambient: cat('AIR'), rows: [row(51.68, 4, { RiiDb: { page: 'specs/OHARA-optical/S-LAH79' } }, 12), row(null, 96, cat('AIR'), 12), row(null, 0, cat('AIR'), null)] };
  reqs.push({ cmd: 'first_order', prescription: dbLens, wl: 0.5876 }, { cmd: 'first_order', prescription: dbLens, wl: 2.6 });
  reqs.push({ cmd: 'spots', prescription: dbLens, wl: 0.5876, wavelengths: [0.4861, 0.5876, 0.6563], source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 8, pattern: 'grid', n: 7 } });
  reqs.push({ cmd: 'first_order', prescription: Object.assign({}, dbLens, { rows: [row(51.68, 4, { RiiDb: { page: 'other/Kapton/Philipp' } }, 12)].concat(dbLens.rows.slice(1)) }), wl: 0.25 });
  reqs.push({ cmd: 'import_zmx', text: 'VERS 140000\nUNIT MM X W X CM MR CPMM\nWAVM 1 0.5876 1\nSURF 0\n  TYPE STANDARD\n  CURV 0\n  DISZ INFINITY\nSURF 1\n  STOP\n  TYPE STANDARD\n  CURV 0.016\n  DISZ 4\n  GLAS S-LAH79 0 0 2.0033 28.27\n  DIAM 10\nSURF 2\n  TYPE STANDARD\n  CURV -0.004\n  DISZ 50\n  GLAS H-ZF7LA 0 0 1.80518 25.46\n  DIAM 10\nSURF 3\n  TYPE STANDARD\n  CURV 0\n  DISZ 0\n' });
  // design assistant (0.28)
  reqs.push({ cmd: 'design_start', kind: 'singlet', efl: 100, fno: 8, field_deg: 1 }, { cmd: 'design_start', kind: 'achromat', efl: 75, fno: 4, field_deg: 2 },
    { cmd: 'design_start', kind: 'achromat', efl: 100, fno: 10, field_deg: 0, optimize: false }, { cmd: 'design_start', kind: 'paraboloid', efl: 200, fno: 4, field_deg: 0.3 });
  { const bad = { name: 'bad', ambient: cat('AIR'), stop: 0, rows: [row(30, 2, cat('N-SF11'), 14), row(-80, 0.1, cat('AIR'), 14), row(-60, 3, cat('N-BK7'), 12), row(-200, 40, cat('AIR'), 12), row(null, 0, cat('AIR'), null)] };
    reqs.push({ cmd: 'design_review', prescription: bad, wl: 0.5876, wavelengths: [0.4861, 0.5876, 0.6563], source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 9 } }, { cmd: 'design_review', prescription: bad, wl: 0.5876 }); }
  reqs.push({ cmd: 'stock_catalog' });
  reqs.push({ cmd: 'stock_match', prescription: { name: 'singlet', ambient: cat('AIR'), rows: [row(51.68, 4, cat('N-BK7'), 12), row(null, 96, cat('AIR'), 12), row(null, 0, cat('AIR'), null)] }, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0]], radius: 8 }, first: 0, last: 1, max_candidates: 3, max_iter: 6 });
  reqs.push({ cmd: 'stock_match', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0]], radius: 8 }, first: 0, last: 2, max_candidates: 2, max_iter: 4, generic: false, catalog: [{ name: 'user ACH', kind: 'ACH', rows: doublet.rows.slice(0, 3).map((r) => Object.assign({}, r)) }] });
}
// numerical robustness (0.27): grazing incidence, near-degenerate anisotropic modes, tangent rays,
// Rayleigh anomalies, out-of-range dispersion, POP far-zone estimate
{
  const ul = (n, th) => ({ name: 'u', items: [layer({ Biaxial: { n: n.map((x) => C(x)), phi_deg: 0, theta_deg: th, psi_deg: 0 } }, { Nm: 300 })] });
  reqs.push({ cmd: 'coating_scan', coating: hr, n_in: C(1), n_out: C(1.52), scan: 'angle', from: 85, to: 90, steps: 10, wl: 0.55 });
  reqs.push({ cmd: 'coating_scan', coating: bi, n_in: C(1.52), n_out: C(1), scan: 'angle', from: 80, to: 90, steps: 10, wl: 0.55 });
  reqs.push({ cmd: 'coating_scan', coating: ul([1.55, 1.55, 1.75], 0), n_in: C(1), n_out: C(1.52), scan: 'angle', from: 0, to: 1e-3, steps: 20, wl: 0.55 });
  reqs.push({ cmd: 'coating_scan', coating: ul([1.55, 1.55, 1.75], 30), n_in: C(1), n_out: C(1.52), scan: 'angle', from: 0, to: 90, steps: 45, wl: 0.55 });
  reqs.push({ cmd: 'grating_efficiency', wl: 1.0 + Math.sin(10 * Math.PI / 180), grating: { period_um: 1.0, depth_um: 0.3, fill: 0.5, ridge: C(1.5), harmonics: 10 }, incident: C(1), substrate: C(1.5), theta_deg: 10, phi_deg: 0 });
  reqs.push({ cmd: 'grating_efficiency', wl: 0.6328, grating: { period_um: 1.0, depth_um: 0.3, fill: 0.5, ridge: C(1.5), harmonics: 10 }, incident: C(1), substrate: C(1.5), theta_deg: 90, phi_deg: 0 });
  const hemi = { name: 'hemisphere', ambient: C(1), rows: [row(10, 5, C(1.5), 10), row(null, 20, C(1), 30), row(null, 0, C(1), 50)] };
  reqs.push({ cmd: 'inspect', prescription: hemi, wl: 0.55, ray: { r: [10, 0, -5], k: [0, 0, 1] } });
  reqs.push({ cmd: 'first_order', prescription: { name: 'sf11', ambient: cat('AIR'), rows: [row(50, 5, cat('N-SF11'), 10), row(null, 90, cat('AIR'), 10), row(null, 0, cat('AIR'), null)] }, wl: 0.243 });
  const free = { name: 'free', ambient: C(1), rows: [row(null, 0.0066, C(1), 50), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'pop', prescription: free, wl: 0.5, beam: { kind: 'gaussian', waist: 0.001, waist_z: 0, start_z: 0 }, n: 64 });
}
// gradient-index media and bulk absorption
{
  const C2 = (n, k) => ({ Constant: { n, k } });
  const g = 0.3, n0 = 1.6, L = Math.PI / (2 * g);
  const rod = { name: 'grin rod', ambient: C(1), rows: [row(null, L, C(n0), 1, { grin: { nr2: -n0 * g * g / 2, nr4: 0.002 } }), row(null, 3, C(1), 1), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'first_order', prescription: rod, wl: 0.55 });
  reqs.push({ cmd: 'trace', prescription: rod, wl: 0.55, source: { kind: 'collimated', radius: 0.8, n: 5, fields: [[0, 2]] } });
  reqs.push({ cmd: 'ray_table', prescription: rod, wl: 0.55, source: { kind: 'point', position: [0.2, 0.1, -3], na: 0.15, n: 3, fields: [[0, 0]] } });
  const curved = { name: 'grin curved', ambient: C(1), rows: [row(8, 4, C2(1.55, 1e-6), 3, { grin: { nr2: -0.01, nz1: 0.004, nz2: -1e-4, step_mm: 0.2 } }), row(-12, 10, C(1), 3), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'spots', prescription: curved, wl: 0.6, source: { kind: 'collimated', radius: 2, n: 5, fields: [[0, 0], [0, 3]] } });
  reqs.push({ cmd: 'ray_table', prescription: curved, wl: 0.6, source: { kind: 'collimated', radius: 2, n: 3, fields: [[1, 2]] } });
  // through the batch tracer
  const rsrc = { kind: 'collimated', radius: 0.8, n: 5, pattern: 'grid', fields: [[0, 0], [0, 2]] }, csrc = { kind: 'collimated', radius: 2, n: 5, pattern: 'grid', fields: [[0, 0], [1, 2]] };
  for (const precision of ['f32', 'f64', 'qf128']) reqs.push({ cmd: 'trace_batch', prescription: rod, wl: 0.55, source: rsrc, precision, polarization: true, check: precision === 'f32', output: 'rays' });
  reqs.push({ cmd: 'trace_batch', prescription: curved, wl: 0.6, source: csrc, precision: 'df64', polarization: { jones: [[0.6, 0], [0.8, 0]] }, output: 'rays' });
  reqs.push({ cmd: 'spots', prescription: curved, wl: 0.6, source: { kind: 'collimated', radius: 2, n: 5, fields: [[0, 0], [0, 3]] }, precision: 'qf128' });
}
// sliced grating profiles (blazed, sinusoidal, slanted)
{
  const ge = (gr, wl, th, ph) => ({ cmd: 'grating_efficiency', wl, grating: gr, incident: C(1), substrate: C(1.5), theta_deg: th, phi_deg: ph || 0 });
  reqs.push(ge({ period_um: 3, depth_um: 1.1, ridge: C(1.5), harmonics: 15, profile: 'blazed', slices: 12 }, 0.55, 5));
  reqs.push(ge({ period_um: 1.2, depth_um: 0.4, ridge: C(1.6), harmonics: 10, profile: 'sinusoidal', slices: 10 }, 0.6328, 20, 30));
  reqs.push(ge({ period_um: 0.8, depth_um: 0.5, fill: 0.45, ridge: C(1.7), groove: C(1.2), harmonics: 9, profile: 'slanted', slant_deg: 35, slices: 8 }, 0.532, -12));
  reqs.push(ge({ period_um: 0.9, depth_um: 0.15, ridge: { Constant: { n: 0.15, k: 3.5 } }, harmonics: 10, profile: 'blazed', slices: 10 }, 0.633, 30));
  const bz = { name: 'blazed grating', ambient: C(1), rows: [row(null, 3, C(1.5), 10, { grating: { period_um: 4, depth_um: 1.2, ridge: C(1.5), harmonics: 12, order: -1, profile: 'blazed', slices: 10 } }), row(null, 40, C(1), 10), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'ray_table', prescription: bz, wl: 0.6, source: { kind: 'collimated', radius: 3, n: 3, fields: [[0, 0], [0, 3]] } });
}
// coating thickness taper across a curved surface
{
  const film = { name: 'AR3', items: [1.38, 2.1, 1.38].map((n, i) => ({ Layer: { medium: { Iso: C(n) }, thickness: { Nm: [95, 60, 110][i] }, label: '' } })) };
  const dome = { name: 'tapered dome', ambient: C(1), rows: [row(14, 6, C(1.52), 12, { coating: film, coating_taper: { power: 1.3, a2: 0.05, a4: -0.02 } }), row(-30, 20, C(1), 12, { coating: film, coating_taper: { power: 0.8 } }), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'ray_table', prescription: dome, wl: 0.55, source: { kind: 'collimated', radius: 10, n: 5, fields: [[0, 0], [0, 10]] } });
  reqs.push({ cmd: 'jones_pupil', prescription: dome, wl: 0.55, source: { kind: 'collimated', fields: [[0, 5]], radius: 10 }, n: 9 });
  // through the batch tracer
  const dsrc = { kind: 'collimated', radius: 10, n: 5, pattern: 'grid', fields: [[0, 0], [0, 10]] };
  for (const precision of ['f32', 'f64', 'qf128', 'dd']) reqs.push({ cmd: 'trace_batch', prescription: dome, wl: 0.55, source: dsrc, precision, polarization: { jones: [[0.6, 0], [0.8, 0]] }, check: precision === 'qf128', output: 'rays' });
  reqs.push({ cmd: 'jones_pupil', prescription: dome, wl: 0.55, source: { kind: 'collimated', fields: [[0, 5]], radius: 10 }, n: 9, precision: 'df64' });
}
// inverse illumination design (0.26)
reqs.push({ cmd: 'illum_design', kind: 'lens', material: cat('N-BK7'), max_angle_deg: 35, inner_radius_mm: 4, vertex_mm: 8, target: { distance_mm: 300, radius_mm: 80, profile: 'gaussian', sigma_mm: 30 }, steps: 400, terms: 6, verify_rays: 3000, seed: 3 });
reqs.push({ cmd: 'illum_design', kind: 'reflector', source: { intensity: 'isotropic' }, max_angle_deg: 95, vertex_mm: 12, target: { distance_mm: 800, radius_mm: 150, profile: 'ring', inner_mm: 60 }, steps: 300, terms: 7 });
reqs.push({ cmd: 'illum_design', kind: 'lens', source: { luminaire: { v_deg: [0, 30, 60, 90, 180], h_deg: [0, 360], candela: [[100, 90, 40, 5, 0], [100, 90, 40, 5, 0]] } }, max_angle_deg: 30, target: { distance_mm: 200, radius_mm: 50, profile: 'radial', radial: [[0, 1], [25, 2], [50, 1]] }, steps: 300 });
// design report: the whole HTML document must match (0.25)
reqs.push({ cmd: 'report', prescription: doublet, wl: 0.5876, wavelengths: [0.4861, 0.5876, 0.6563], source: { kind: 'collimated', fields: [[0, 0], [0, 1.5]], radius: 8, n: 7 }, title: 'Doublet <report>', author: 'conformance', date: '2026-11-20', notes: 'A & B', sections: ['summary', 'layout', 'prescription', 'spots', 'aberrations', 'field', 'polarization', 'drawing'] });
reqs.push({ cmd: 'report', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 1.5]], radius: 8, n: 7 }, title: 'Specs', date: '2026-11-22', sections: ['requirements', 'comments'], requirements: [{ metric: 'efl_mm', min: 95, max: 105, label: 'Focal length <spec>' }, { metric: 'rms_spot_um', op: '<=', value: 5 }, { metric: 'f_number', op: '=', value: 6, tol: 0.5 }], comments: [{ target: 'S2', text: 'Check the cement <&> wedge', author: 'A. Reviewer', time: '2026-11-21' }, { text: 'Fine', resolved: true }] });
reqs.push({ cmd: 'report', prescription: doublet, wl: 0.5876, sections: ['requirements', 'comments'] });
// coating environment and standing-wave field, laser damage (0.25)
{
  const env = { temperature_c: 65, reference_c: 20, humidity: 75, split_n: 1.7, high: { packing: 0.85, dndt: 2e-5, cte: 6e-6 }, low: { packing: 0.92, dndt: 1e-5, cte: 0.5e-6 }, layers: [null, { packing: 0.7 }] };
  const met = { name: 'm', items: [{ Layer: { medium: { Iso: { Constant: { n: 0.2, k: 3.1 } } }, thickness: { Nm: 18 }, label: '' } }, { Layer: { medium: { Iso: C(1.46) }, thickness: { Nm: 90 }, label: '' } }] };
  reqs.push({ cmd: 'coating_scan', coating: hr, n_in: C(1), n_out: C(1.52), scan: 'wavelength', from: 0.4, to: 0.75, steps: 35, aoi_deg: 10, environment: env });
  reqs.push({ cmd: 'coating_scan', coating: ar, n_in: C(1), n_out: cat('N-BK7'), scan: 'angle', from: 0, to: 80, steps: 16, wl: 0.55, environment: env });
  for (const pol of ['s', 'p', 'u']) reqs.push({ cmd: 'coating_field', coating: hr, n_in: C(1), n_out: C(1.52), wl: 0.6, aoi_deg: 40, pol, points: 12, lidt: { high: 4, low: 15, substrate: 25, layers: [3], pulse_ns: 10, ref_pulse_ns: 1 } });
  reqs.push({ cmd: 'coating_field', coating: met, n_in: C(1), n_out: cat('N-BK7'), wl: 0.55, aoi_deg: 60, pol: 'p', points: 15, ambient_nm: 80, substrate_nm: 0, environment: env });
  reqs.push({ cmd: 'coating_field', coating: ar, n_in: C(1), n_out: cat('N-BK7'), wl: 0.5, pol: 'u', points: 8, environment: env, lidt: { low: 10, high: 3 } });
}
// thin-film coating designer (0.21)
{
  const ar2 = { name: 'AR2', items: [layer(iso(C(2.1)), { Nm: 30 }), layer(iso(cat('MgF2')), qw(0.55))] };
  reqs.push({ cmd: 'coating_optimize', coating: ar2, n_in: C(1), n_out: cat('N-BK7'), targets: [{ quantity: 'R', wl: [0.45, 0.65], value: 0, points: 21 }], max_iter: 4, remove_below_nm: 2 });
  const fm = { name: 'overcoated silver', items: [layer(iso(C(1.46)), { Nm: 100 }), layer(iso(C(2.3)), { Nm: 50 }), layer(iso(C(0.13, 3.3)), { Nm: 200 })] };
  reqs.push({ cmd: 'coating_optimize', coating: fm, variables: [{ layer: 0, max: 300 }, { layer: 1 }], n_in: C(1), n_out: C(1.5), max_iter: 5,
    targets: [{ quantity: 'retardance_r', wl: 0.633, aoi_deg: [35, 55], value: 0, points: 5 }, { quantity: 'R', wl: 0.633, aoi_deg: 45, value: 0.95, kind: 'min', weight: 3 }, { quantity: 'diattenuation_r', wl: [0.6, 0.66], aoi_deg: 45, value: 0, points: 3, weight: 0.5 }] });
  const lp = { name: 'long-pass', items: [layer(iso(C(1.46)), { Nm: 40 }), { Repeat: { times: 6, items: [layer(iso(C(2.3)), qw(0.62)), layer(iso(C(1.46)), qw(0.62))] } }, layer(iso(C(2.3)), { Nm: 70 }), layer(iso(C(1.46)), { Nm: 70 })] };
  reqs.push({ cmd: 'coating_optimize', coating: lp, n_in: C(1), n_out: C(1.52), max_iter: 4, targets: [{ quantity: 'T', wl: [0.68, 0.8], aoi_deg: 10, value: 1, points: 7 }, { quantity: 'Ts', wl: [0.45, 0.55], value: 0.02, kind: 'max', points: 6 }, { quantity: 'retardance_t', wl: 0.7, aoi_deg: [0, 30], value: 0, points: 4, weight: 0.2 }] });
  const bc = { name: 'birefringent', items: [layer(biax([1.5, 1.7, 1.9], 20, 35, -50), { Nm: 210 }), layer(iso(C(2.1)), { Nm: 70 })] };
  reqs.push({ cmd: 'coating_optimize', coating: bc, n_in: C(1), n_out: C(1.6), max_iter: 5, targets: [{ quantity: 'Rp', wl: 0.55, aoi_deg: [20, 50], value: 0.1, points: 4 }, { quantity: 'A', wl: 0.55, value: 0 }] });
  // population searches before the polish: a half mirror for a pancake lens (R = T = 0.5, no retardance) and a
  // short birefringent reflective polarizer (block p, pass s)
  const hm = { name: 'half mirror', items: [layer(iso(C(2.3)), { Nm: 60 }), layer(iso(C(1.46)), { Nm: 60 }), layer(iso(C(0.13, 3.3)), { Nm: 10 }), layer(iso(C(1.46)), { Nm: 60 }), layer(iso(C(2.3)), { Nm: 60 })] };
  const hmt = ['Rs', 'Rp', 'Ts', 'Tp'].map((q) => ({ quantity: q, wl: [0.45, 0.65], aoi_deg: 10, value: 0.5, points: 5 })).concat([{ quantity: 'retardance_r', wl: [0.45, 0.65], aoi_deg: 10, value: 0, points: 5 }]);
  const hmv = [0, 1, 2, 3, 4].map((i) => ({ layer: i, min: 0, max: i === 2 ? 40 : 250 }));
  for (const [strategy, seed] of [['gorilla', 1], ['gorilla', 7], ['differential_evolution', 3]]) reqs.push({ cmd: 'coating_optimize', coating: hm, variables: hmv, n_in: C(1.57), n_out: C(1.57), targets: hmt, max_iter: 6, strategy, seed, population: 10, generations: 6 });
  const rp = { name: 'reflective polarizer', items: [0, 1, 2, 3].flatMap((k) => [layer(biax([1.8, 1.57, 1.57], 0, 0, 0), { Nm: 70 + 6 * k }), layer(iso(C(1.57)), { Nm: 80 + 6 * k })]) };
  reqs.push({ cmd: 'coating_optimize', coating: rp, variables: rp.items.map((_, i) => ({ layer: i, min: 30, max: 140 })), n_in: C(1.57), n_out: C(1.57), max_iter: 4, strategy: 'gorilla', population: 8, generations: 4, seed: 2,
    targets: [{ quantity: 'Rp', wl: [0.5, 0.6], aoi_deg: [0, 15], value: 1, kind: 'min', points: 3 }, { quantity: 'Ts', wl: [0.5, 0.6], aoi_deg: 15, value: 1, kind: 'min', points: 3 }] });
  // the other searches: particle swarm, CMA-ES, basin hopping, simulated annealing
  for (const [strategy, seed] of [['particle_swarm', 1], ['cma_es', 2], ['basin_hopping', 3], ['simulated_annealing', 4]])
    reqs.push({ cmd: 'coating_optimize', coating: hm, variables: hmv, n_in: C(1.57), n_out: C(1.57), targets: hmt, max_iter: 6, strategy, seed, population: 10, generations: strategy === 'basin_hopping' ? 3 : 8, local_steps: 4 });
  // analytic thickness derivatives (every quantity, with min/max kinds) against differences, on a lossy stack at angles
  const lossy = { name: 'lossy', items: [layer(iso(C(2.1, 0.01)), { Nm: 80 }), layer(iso(C(1.46)), { Nm: 110 }), layer(iso(C(0.13, 3.3)), { Nm: 8 }), layer(iso(C(1.46)), { Nm: 95 })] };
  const allq = ['R', 'T', 'A', 'Rs', 'Rp', 'Ts', 'Tp', 'retardance_r', 'retardance_t', 'diattenuation_r', 'diattenuation_t'];
  for (const jacobian of ['analytic', 'difference'])
    reqs.push({ cmd: 'coating_optimize', coating: lossy, n_in: C(1), n_out: C(1.52), max_iter: 5, jacobian,
      targets: allq.map((q, k) => ({ quantity: q, wl: [0.45, 0.7], aoi_deg: [0, 40], value: q.startsWith('retardance') ? 10 : 0.3, kind: k % 3 === 1 ? 'max' : k % 3 === 2 ? 'min' : 'target', points: 3 })) });
  // needle optimization with gradual evolution: a broadband AR coating grown from one layer, and a half mirror
  const H = iso(C(2.3)), L = iso(C(1.46));
  reqs.push({ cmd: 'coating_optimize', coating: { name: 'AR', items: [layer(L, { Nm: 94 })] }, n_in: C(1), n_out: C(1.52), needle_materials: [H, L], strategy: 'needle', needles: 6, max_iter: 30,
    targets: [0, 30].map((a) => ({ quantity: 'R', wl: [0.42, 0.68], aoi_deg: a, points: 9, value: 0 })) });
  reqs.push({ cmd: 'coating_optimize', coating: { name: 'hm', items: [layer(H, { Nm: 60 }), layer(L, { Nm: 60 })] }, n_in: C(1.57), n_out: C(1.57), strategy: 'needle', needles: 4, needle_positions: 4, max_iter: 20,
    targets: ['Rs', 'Rp'].map((q) => ({ quantity: q, wl: [0.45, 0.65], aoi_deg: 10, value: 0.5, points: 5 })) });
}
for (const m of [cat('N-BK7'), cat('N-SF11'), cat('SiO2'), cat('MgF2'), cat('Al2O3'), C(1.7, 0.1)]) reqs.push({ cmd: 'material', material: m, from: 0.35, to: 1.6, steps: 25 });
for (const [p, wl, field, R, pz] of [[doublet, 0.55, [0, 3], 9, null], [asphere, 0.55, [0, 0], 8, { jones: [[1, 0], [0, 0]] }], [pancake, 0.55, [3, 5], 6, { jones: [[0.7071, 0], [0, -0.7071]] }], [fold, 0.55, [0, 0], 8, null], [prism, 0.6328, [1, 1], 5, { jones: [[0.6, 0], [0.8, 0]] }]])
  reqs.push({ cmd: 'ghosts', prescription: p, wl, field, beam_radius: R, n: 3, threshold: 3e-6, polarization: pz });
{
  const W3 = [0.4861, 0.5876, 0.6563];
  const lin45 = { jones: [[0.7071, 0], [0.7071, 0]] };
  for (const [p, wl, R] of [[cyl, 0.5876, 7], [freeform, 0.55, 18], [meshLens, 0.55, 9]]) {
    reqs.push({ cmd: 'layout', prescription: p, wl });
    reqs.push({ cmd: 'trace', prescription: p, wl, wavelengths: W3, field: [1, -2], beam_radius: R, pattern: 'cross', n: 7, polarization: lin45 });
    reqs.push({ cmd: 'pupil', prescription: p, wl, wavelengths: W3, field: [0.5, 1], beam_radius: R, n: 6 });
    reqs.push({ cmd: 'inspect', prescription: p, wl, polarization: lin45, ray: { r: [0.23 * R, -0.41 * R, -20], k: [0.01, 0.02, 1] } });
    reqs.push({ cmd: 'first_order', prescription: p, wl, object_z: -250 });
  }
  reqs.push({ cmd: 'ghosts', prescription: meshLens, wl: 0.55, beam_radius: 8, n: 3, threshold: 1e-6 });
  reqs.push({ cmd: 'ghosts', prescription: cyl, wl: 0.5876, wavelengths: W3, beam_radius: 6, n: 3, threshold: 1e-6, polarization: lin45 });
  // point source and explicit ray list
  for (const [p, wl, src] of [[doublet, 0.5876, ptsrc([1, -2, -300], 10, 7, 'grid')], [asphere, 0.55, ptsrc([0, 0, -40], 6, 5, 'cross')], [cyl, 0.5876, listSrc], [meshLens, 0.55, listSrc]]) {
    reqs.push({ cmd: 'trace', prescription: p, wl, wavelengths: [wl, 0.656], source: src, polarization: { jones: [[1, 0], [0, 0]] } });
    reqs.push({ cmd: 'pupil', prescription: p, wl, source: src });
    reqs.push({ cmd: 'ghosts', prescription: p, wl, source: src, threshold: 1e-5 });
  }
  reqs.push({ cmd: 'first_order', prescription: doublet, wl: 0.5876, object_z: -300 });
  // aperture stop, ray aiming, several fields
  const F3 = [[0, 0], [0, 14], [3, 20]];
  const aimC = (extra) => Object.assign({ kind: 'collimated', fields: F3, pattern: 'cross', n: 5, aim: 'stop' }, extra || {});
  reqs.push({ cmd: 'stop_info', prescription: cooke, wl: 0.5876 });
  reqs.push({ cmd: 'stop_info', prescription: Object.assign({}, cyl, { stop: 0 }), wl: 0.5876, fallback_radius: 5 });
  reqs.push({ cmd: 'trace', prescription: cooke, wl: 0.5876, wavelengths: W3, source: aimC() });
  reqs.push({ cmd: 'spots', prescription: cooke, wl: 0.5876, wavelengths: W3, source: aimC({ n: 7 }) });
  reqs.push({ cmd: 'pupil', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]], n: 5 }), polarization: lin45 });
  // the batch tracer at every precision (timings are skipped in the comparison)
  for (const precision of ['f32', 'df64', 'f64', 'qf128', 'dd']) reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, wavelengths: W3, source: aimC({ pattern: 'grid' }), precision, check: precision === 'df64', output: 'rays' });
  for (const p of [asphere, cass, tir, fold, wedge]) reqs.push({ cmd: 'trace_batch', prescription: p, wl: 0.55, beam_radius: 3, pattern: 'grid', n: 5, precision: 'qf128', output: 'rays' });
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, source: aimC(), output: 'summary' });
  // plaid mode: fates, spot moments (double-double sums) and an image grid, with no per-ray output
  // (stream and phases, the memory figures and timings, are skipped in the comparison)
  for (const precision of ['f32', 'df64', 'f64', 'qf128', 'dd']) reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, wavelengths: W3, source: aimC({ pattern: 'grid', n: 9 }), precision, mode: 'plaid' });
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, wavelengths: [0.4861, 0.6563], source: { kind: 'collimated', fields: [[0, 0], [2, 14]], radius: 8, pattern: 'grid', n: 21 }, mode: 'plaid', image: { nx: 12, ny: 9, center: [0.013, 6.007], half_width: 3.1, half_height: 8.3 } });
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 0], [0, 10]], pattern: 'grid', n: 15 }), mode: 'plaid', image: { nx: 16 } });
  reqs.push({ cmd: 'trace_batch', prescription: tir, wl: 0.55, beam_radius: 3, pattern: 'cross', n: 9, precision: 'f32', mode: 'plaid' });
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, source: aimC(), mode: 'plaid', polarization: true, image: { nx: 9 } });
  // plaid mode with the polarization: its figures over all rays and by spot, and a map of the transmitted light
  const coatedCooke = Object.assign({}, cooke, { rows: cooke.rows.map((r, i) => (i === 0 || i === 3 ? Object.assign({}, r, { coating: { name: 'stack', items: [layer(iso(C(2.3)), { Nm: 60 }), layer(iso(C(1.46)), { Nm: 94 }), layer(iso(C(2.3, 0.01)), { Nm: 60 })] } }) : r)) });
  for (const precision of ['f32', 'df64', 'f64', 'qf128', 'dd']) reqs.push({ cmd: 'trace_batch', prescription: coatedCooke, wl: 0.5876, wavelengths: W3, source: aimC({ pattern: 'grid', n: 7 }), precision, mode: 'plaid', polarization: true, image: { nx: 6, ny: 5 } });
  reqs.push({ cmd: 'trace_batch', prescription: tir, wl: 0.55, beam_radius: 3, pattern: 'grid', n: 9, mode: 'plaid', polarization: lin45 });
  // generate: who makes the rays (a GPU can make them itself; on the CPU the host does)
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [2, 14]], radius: 8, pattern: 'grid', n: 13 }, mode: 'plaid', generate: 'host' });
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, source: { kind: 'collimated', radius: 8, pattern: 'grid', n: 13 }, mode: 'plaid', generate: 'device' });
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, source: { kind: 'collimated', radius: 8, pattern: 'grid', n: 13 }, generate: 'device' });
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, source: aimC(), mode: 'plaid', generate: 'fast' });
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, source: aimC(), image: { nx: 4 } });
  // enough targets that aiming starts from the map fitted to seed targets (analysis::aim_problems)
  reqs.push({ cmd: 'trace_batch', prescription: cooke, wl: 0.5876, wavelengths: [0.4861, 0.6563], source: aimC({ fields: [[0, 0], [2, 18]], pattern: 'grid', n: 27 }), precision: 'f64', output: 'rays' });
  // a mesh surface: Möller–Trumbore over the BVH in each precision (rays on shared edges and vertices included)
  for (const precision of ['f32', 'f64', 'qf128', 'dd']) reqs.push({ cmd: 'trace_batch', prescription: meshLens, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [1, 2]], radius: 9, pattern: 'grid', n: 9 }, precision, check: precision === 'f32', output: 'rays' });
  reqs.push({ cmd: 'spots', prescription: meshLens, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 9, n: 5 }, precision: 'df64' });
  // spot diagrams through the batch tracer
  for (const precision of ['f32', 'dd']) reqs.push({ cmd: 'spots', prescription: cooke, wl: 0.5876, wavelengths: W3, source: aimC({ n: 5 }), precision });
  reqs.push({ cmd: 'spots', prescription: cooke, wl: 0.5876, source: aimC({ n: 3 }), backend: 'cpu', surface: 2 });
  // pupils, PSF, MTF and pupil fits through the batch tracer
  for (const precision of ['f32', 'qf128']) reqs.push({ cmd: 'mtf', prescription: cooke, wl: 0.5876, wavelengths: W3, source: aimC(), field_index: 1, n: 9, m: 32, nu_steps: 8, precision, through_focus: { steps: 3 } });
  reqs.push({ cmd: 'jones_pupil', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]] }), n: 7, precision: 'dd' });
  reqs.push({ cmd: 'psf_matrix', prescription: doublet, wl: 0.55, beam_radius: 5, n: 7, m: 16, crop: 4, precision: 'df64' });
  reqs.push({ cmd: 'pupil_fit', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 10]] }), n: 9, terms: 9, backend: 'cpu' });
  // with the polarization: coatings (isotropic, absorbing), a metal-backed HR fold, total internal reflection
  for (const precision of ['f32', 'df64', 'f64', 'qf128', 'dd']) reqs.push({ cmd: 'trace_batch', prescription: doublet, wl: 0.55, beam_radius: 5, pattern: 'grid', n: 5, precision, polarization: true, check: precision === 'f32', output: 'rays' });
  for (const p of [fold, tir]) reqs.push({ cmd: 'trace_batch', prescription: p, wl: 0.55, beam_radius: 3, pattern: 'grid', n: 5, precision: 'qf128', polarization: { jones: [[1, 0], [0, 0]] }, output: 'rays' });
  reqs.push({ cmd: 'trace_batch', prescription: cass, wl: 0.55, beam_radius: 3, n: 3, polarization: true });
  reqs.push({ cmd: 'ghosts', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 10]], n: 3 }), threshold: 1e-5 });
  reqs.push({ cmd: 'spots', prescription: cooke, wl: 0.5876, source: { kind: 'collimated', fields: F3, radius: 4, n: 5 } });
  reqs.push({ cmd: 'trace', prescription: cooke, wl: 0.5876, source: { kind: 'point', points: [[0, 0, -400], [0, 60, -400]], pattern: 'fan_y', n: 5, aim: 'stop' } });
  reqs.push({ cmd: 'spots', prescription: doublet, wl: 0.5876, source: { kind: 'point', points: [[0, 0, -300], [0, -20, -300]], radius: 8, n: 5 } });
  reqs.push({ cmd: 'spots', prescription: cyl, wl: 0.5876, source: listSrc });
  reqs.push({ cmd: 'trace', prescription: cyl, wl: 0.5876, source: aimC() });
  // optimizer: a few iterations on the triplet (all six curvatures and the image distance, EFL target, track limit), and to convergence on a singlet
  const cv = [0, 1, 2, 3, 5, 6].map((row) => ({ row, param: 'curvature' })).concat([{ row: 6, param: 'thickness', min: 30, max: 60 }]);
  reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.5876, wavelengths: W3, source: aimC({ n: 5 }), variables: cv, operands: { spot_weight: 1, efl: { value: 50, weight: 20 }, track_max: { value: 70, weight: 5 } }, max_iter: 3 });
  // the merit traced by the batch tracer at each CPU precision (the browser engine has no GPU: the error must match)
  for (const precision of ['f32', 'df64', 'f64', 'qf128', 'dd']) reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.5876, wavelengths: W3, source: aimC({ n: 5 }), variables: cv, operands: { spot_weight: 1, efl: { value: 50, weight: 20 } }, max_iter: 3, backend: 'cpu', precision });
  reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.5876, source: aimC({ n: 3 }), variables: cv, max_iter: 2, algorithm: 'trust_region', jacobian: 'central', precision: 'df64' });
  reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.5876, source: aimC({ n: 3 }), variables: cv, operands: { retardance: { value: 0, weight: 1 } }, max_iter: 1, backend: 'cpu' });
  // polarization operands on the batch tracer
  for (const precision of ['f32', 'qf128', 'dd']) reqs.push({ cmd: 'optimize', prescription: doublet, wl: 0.55, beam_radius: 5, pattern: 'grid', n: 3, polarization: { jones: [[1, 0], [0, 0]] },
    variables: [0, 1, 2].map((r) => ({ row: r, param: 'curvature' })), operands: { retardance: { value: 0, weight: 10 }, diattenuation: { value: 0, weight: 100 }, transmission_min: { value: 0.99, weight: 10 }, leak: { value: 0, weight: 10 }, state_error: { target: [1, 0, 0], weight: 1 } }, max_iter: 2, precision });
  reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.5876, source: aimC({ n: 3 }), variables: cv, max_iter: 1, backend: 'tpu' });
  // every build's figures through the batch tracer (with polarization through the AR coatings)
  for (const precision of ['f32', 'qf128']) reqs.push({ cmd: 'tolerance', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 0], [0, 14]] }), n: 3, precision, criterion: precision === 'f32' ? 'rms_spot_um' : 'retardance_rms_deg',
    tolerances: { radius_frac: 0.002, thickness_mm: 0.02, decenter_mm: 0.01, tilt_deg: 0.01, index: 0.0005, coating_frac: 0.02 }, monte_carlo: { trials: 4, seed: 5 } });
  reqs.push({ cmd: 'tolerance', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 10]] }), n: 3, precision: 'df64', compensators: [{ row: 6, param: 'thickness' }], compensator_iter: 2, compensator_rays: 5, tolerances: { radius_frac: 0.002, thickness_mm: 0.02, decenter_mm: 0, tilt_deg: 0, index: 0 }, monte_carlo: { trials: 3, seed: 2 } });
  reqs.push({ cmd: 'tolerance', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 10]] }), n: 3, backend: 'tpu', compensators: [{ row: 6, param: 'thickness' }], tolerances: { radius_frac: 0.002 } });
  const singlet = { name: 'singlet', ambient: C(1), rows: [row(100, 1, C(1.5), null), row(-100, 99, C(1), null), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'optimize', prescription: singlet, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 2, n: 9 },
    variables: [{ row: 0, param: 'curvature' }, { row: 1, param: 'curvature' }, { row: 1, param: 'thickness' }, { row: 0, param: 'conic' }, { row: 1, param: 'a4' }], operands: { efl: { value: 100, weight: 100 } }, max_iter: 4 });
  // merit function editor: custom operands picked from other commands (0.25)
  reqs.push({ cmd: 'optimize', prescription: singlet, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 2, n: 5 },
    variables: [{ row: 0, param: 'curvature' }, { row: 1, param: 'curvature' }, { row: 1, param: 'thickness' }],
    operands: { spot_weight: 0.1, custom: [{ cmd: { cmd: 'first_order' }, path: 'bfl', value: 0, weight: 10 }, { cmd: { cmd: 'field_curves', source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 2 }, n: 5 }, path: 'curves[*].tangential', agg: 'maxabs', op: 'max', value: 0.05, weight: 50 }, { cmd: { cmd: 'first_order' }, path: 'efl', op: 'min', value: 90 }] }, max_iter: 4 });
  // several configurations in one merit: shared and per-configuration variables, per-configuration EFL targets (0.21)
  {
    const zoom = (gap, bfl) => ({ name: 'two-group zoom', ambient: C(1), rows: [row(40, 4, C(1.6), 12), row(-200, gap, C(1), 12), row(-60, 2, C(1.6), 10), row(80, bfl, C(1), 10), row(null, 0, C(1), null)] });
    const zv = [{ row: 0, param: 'curvature' }, { row: 3, param: 'curvature' }, { row: 1, param: 'thickness', config: 0, min: 1, max: 40 }, { row: 1, param: 'thickness', config: 1, min: 1, max: 40 }, { row: 3, param: 'thickness', config: 0 }, { row: 3, param: 'thickness', config: 1 }];
    reqs.push({ cmd: 'optimize', prescription: zoom(5, 50), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 4, n: 5 }, variables: zv, operands: { efl: { value: 60, weight: 10 } },
      configs: [{ prescription: zoom(5, 50), operands: { efl: { value: 60, weight: 10 } } }, { prescription: zoom(15, 40), operands: { efl: { value: 85, weight: 10 } }, weight: 2 }], active: 1, max_iter: 4 });
  }
  reqs.push({ cmd: 'trace', prescription: doublet, wl: 0.55, source: { kind: 'point', position: [0, 0, 5], radius: 3, n: 3 } });
  // polarization PSF: Jones pupil and ARM / Mueller PSF / OTM on small grids
  const para = { name: 'paraboloid', ambient: C(1), rows: [row(-200, -100.02, C(1.5), 30, { conic: -1, mirror: true, coating: hr }), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'jones_pupil', prescription: para, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 7 });
  reqs.push({ cmd: 'psf_matrix', prescription: para, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 9, m: 32, crop: 6 });
  reqs.push({ cmd: 'jones_pupil', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]] }), n: 9 });
  reqs.push({ cmd: 'psf_matrix', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]] }), n: 9, m: 32, crop: 8 });
  reqs.push({ cmd: 'psf_matrix', prescription: fold, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0.5]], radius: 6 }, n: 7, m: 16 });
  // polarized image simulation (0.23)
  reqs.push({ cmd: 'image_sim', prescription: para, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 9, m: 32, crop: 12, scene: { pattern: 'bars', period_um: 30 }, polarization: lin45 });
  reqs.push({ cmd: 'image_sim', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]] }), n: 9, m: 32, crop: 10, scene: { pattern: 'star', spokes: 12 }, analyzer: { kind: 'linear', angle_deg: 30 }, polarization: { jones: [[1, 0], [0, 0]] } });
  reqs.push({ cmd: 'image_sim', prescription: fold, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0.5]], radius: 6 }, n: 7, m: 16, scene: { pattern: 'checker', period_um: 20, angle_deg: 10 }, analyzer: { kind: 'circular', handedness: 'left' }, polarization: { jones: [[0.7071, 0], [0, 0.7071]] } });
  reqs.push({ cmd: 'image_sim', prescription: para, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 9, m: 32, crop: 8, scene: { pattern: 'image', pixel_um: 6, data: [[0, 1, 0.5], [1, 0, 0.25], [0.2, 0.9, 1], [1, 1, 0]] } });
  reqs.push({ cmd: 'image_sim', prescription: para, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 9, m: 32, scene: { pattern: 'edge', angle_deg: 30 }, analyzer: { kind: 'linear', angle_deg: 90 } });
  reqs.push({ cmd: 'image_sim', prescription: para, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 9, m: 32, scene: { pattern: 'sine', period_um: 25 }, analyzer: { kind: 'diagonal' } });
  reqs.push({ cmd: 'image_sim', prescription: fold, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 6 }, n: 7, m: 16, scene: { pattern: 'bars', period_airy: 3.5, angle_deg: 60 }, analyzer: { kind: 'linear', angle_deg: 45 } });
  // whole-field image simulation (0.24)
  reqs.push({ cmd: 'image_sim', mode: 'field', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 0]] }), n: 7, m: 16, pixels: 32, field_grid: { nx: 3, ny: 2, x_max: 10, y_max: 14 }, scene: { pattern: 'checker', cycles: 6 }, polarization: lin45 });
  reqs.push({ cmd: 'image_sim', mode: 'field', prescription: cooke, wl: 0.5876, wavelengths: W3, wl_weights: [1, 2, 1], source: aimC({ fields: [[0, 0]] }), n: 7, m: 16, pixels: 32, field_grid: { nx: 2, ny: 3, x_max: 8, y_max: 12 }, extent_um: 300, center: [3, 10], scene: { pattern: 'bars', period_um: 40, angle_deg: 30 }, analyzer: { kind: 'linear', angle_deg: 90 }, polarization: { jones: [[1, 0], [0, 0]] } });
  reqs.push({ cmd: 'image_sim', mode: 'field', prescription: doublet, wl: 0.5876, source: { kind: 'point', position: [0, 0, -500], radius: 8 }, n: 7, m: 16, pixels: 32, field_grid: { nx: 2, ny: 2, x_max: 20, y_max: 20 }, scene: { pattern: 'image', data: [[0, 1, 0.5], [1, 0, 0.25], [0.2, 0.9, 1]] }, analyzer: { kind: 'circular' } });
  reqs.push({ cmd: 'psf_matrix', prescription: doublet, wl: 0.55, source: { kind: 'point', position: [0, 3, -300], radius: 8 }, n: 9, m: 32 });
  reqs.push({ cmd: 'jones_pupil', prescription: pancake, wl: 0.55, source: { kind: 'collimated', fields: [[0, 2]], radius: 8 }, n: 5 });
  reqs.push({ cmd: 'psf_matrix', prescription: para, wl: 0.55, source: { kind: 'collimated', radius: 10 }, n: 8, m: 32 });
  // Huygens PSF (the grid's center off the peak: symmetric patterns have equal peaks)
  reqs.push({ cmd: 'huygens_psf', prescription: para, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 10 }, n: 15, nx: 9, half_width: 0.004, center: [0.0003, 0.0007] });
  reqs.push({ cmd: 'huygens_psf', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[2, 14]] }), n: 13, nx: 8, ny: 5, polarization: lin45, defocus: 0.05 });
  reqs.push({ cmd: 'huygens_psf', prescription: Object.assign({}, cooke, { rows: cooke.rows.map((r, i, a) => (i === a.length - 1 ? Object.assign({}, r, { tilt: [12, 5, 0] }) : r)) }), wl: 0.5876, source: aimC({ fields: [[0, 14]] }), n: 13, nx: 7, precision: 'df64' });
  reqs.push({ cmd: 'huygens_psf', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]] }), n: 5, nx: 3, half_width: 1 });
  reqs.push({ cmd: 'huygens_psf', prescription: cooke, wl: 0.5876, source: aimC(), n: 5, nx: 0 });
  // Lu–Chipman decomposition: single matrices, Jones pupils, Mueller PSF
  const Mex = [[0.7599, -0.0623, 0.0295, 0.1185], [-0.0573, 0.4687, -0.1811, -0.1863], [0.0384, -0.1714, 0.5394, 0.0282], [0.0886, 0.1951, 0.0185, 0.4675]];
  for (const mu of [Mex, [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, -1, 0], [0, 0, 0, -1]], [[0.5, 0.5, 0, 0], [0.5, 0.5, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], [[1, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]],
    [[1, 0.2, 0, 0], [0.2, 1, 0, 0], [0, 0, 0.9798, 0], [0, 0, 0, 0.9798]], [[1, 0, 0, 0], [0, 0.5, 0.866, 0], [0, -0.866, 0.5, 0], [0, 0, 0, 1]], [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], [[1, 0], [0, 1]]])
    reqs.push({ cmd: 'mueller_decompose', mueller: mu });
  reqs.push({ cmd: 'mueller_decompose' });
  reqs.push({ cmd: 'pupil_decompose', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]] }), n: 9 });
  reqs.push({ cmd: 'pupil_decompose', prescription: fold, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0.5]], radius: 6 }, n: 7 });
  reqs.push({ cmd: 'pupil_decompose', prescription: fold, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0.5]], radius: 6 }, n: 7, undo_flip: false });
  reqs.push({ cmd: 'pupil_decompose', prescription: pancake, wl: 0.55, source: { kind: 'collimated', fields: [[0, 2]], radius: 8 }, n: 5 });
  // the remaining pupil commands through the batch tracer
  reqs.push({ cmd: 'pupil_decompose', prescription: fold, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0.5]], radius: 6 }, n: 7, precision: 'dd' });
  reqs.push({ cmd: 'image_sim', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]] }), n: 9, m: 32, crop: 10, scene: { pattern: 'star', spokes: 12 }, precision: 'qf128' });
  reqs.push({ cmd: 'image_sim', mode: 'field', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 0]] }), n: 7, m: 16, pixels: 32, field_grid: { nx: 2, ny: 2, x_max: 10, y_max: 14 }, scene: { pattern: 'checker', cycles: 6 }, precision: 'f32' });
  reqs.push({ cmd: 'pulse', prescription: doublet, wl: 0.8, source: { kind: 'collimated', fields: [[0, 1]], radius: 6 }, n: 5, pulse: { fwhm_fs: 40 }, precision: 'df64' });
  reqs.push({ cmd: 'partial_coherence', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 0]] }), n: 9, object: { kind: 'edge' }, illumination: { kind: 'disk', sigma: 0.5, source_n: 7 }, nx: 21, precision: 'f64' });
  reqs.push({ cmd: 'nodal_aberrations', prescription: cooke, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 14]], radius: 8 }, grid: { nx: 3, ny: 3 }, n: 7, precision: 'qf128' });
  reqs.push({ cmd: 'field_map', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 0]] }), grid: { nx: 3, ny: 2, x_max: 8 }, n: 5, precision: 'f32' });
  reqs.push({ cmd: 'pulse', prescription: doublet, wl: 0.8, beam_radius: 3, n: 5, backend: 'tpu' });
  reqs.push({ cmd: 'pupil_decompose', prescription: prism, wl: 0.55, source: { kind: 'collimated', fields: [[0, 1]], radius: 3 }, n: 5 });
  reqs.push({ cmd: 'psf_matrix', prescription: fold, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0.5]], radius: 6 }, n: 9, m: 32, crop: 6, decompose: true });
  // birefringent crystals
  const S2 = Math.SQRT1_2;
  const uni = (no, ne, axis, mode) => ({ kind: 'uniaxial', indices: [no, ne], axis, mode });
  const calc = (mode, axis, t = 10, ex = {}) => ({ name: 'calcite plate', ambient: C(1), rows: [row(null, t, C(1.6584), 20, Object.assign({ crystal: uni(C(1.6584), C(1.4864), axis, mode) }, ex)), row(null, 10, C(1), 20), row(null, 0, C(1), null)] });
  const xin = { jones: [[1, 0], [0, 0]] }, d45 = { jones: [[S2, 0], [S2, 0]] };
  for (const [m, ax] of [['o', [0, S2, S2]], ['e', [0, S2, S2]], ['e', [0.3, -0.5, 0.8]], ['slow', [1, 0, 0]], ['fast', [1, 0, 0]]])
    reqs.push({ cmd: 'inspect', prescription: calc(m, ax), wl: 0.5893, ray: { r: [0.2, -0.1, -1], k: [0.1, 0.25, 1] }, polarization: d45 });
  reqs.push({ cmd: 'inspect', prescription: calc('e', [0, 0, 1], 4, { tilt: [12, -7, 0] }), wl: 0.5893, ray: { r: [0, 0, -1], k: [0, Math.sin(0.7), Math.cos(0.7)] }, polarization: xin });
  const biaxP = { name: 'biaxial plate', ambient: C(1), rows: [row(10, 3, C(1.6), 12, { crystal: { kind: 'biaxial', indices: [C(1.6), C(1.65), C(1.72)], euler: [20, 35, -10], mode: 'slow' } }),
    row(null, 2, C(1.5), 12, { crystal: { kind: 'uniaxial', indices: [cat('CALCITE-O'), cat('CALCITE-E')], axis: [1, 1, 0], mode: 'e' } }), row(-30, 20, C(1), 12), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'trace', prescription: biaxP, wl: 0.55, source: { kind: 'collimated', fields: [[2, -3]], radius: 5, pattern: 'grid', n: 5 }, polarization: d45 });
  reqs.push({ cmd: 'pupil', prescription: biaxP, wl: 0.55, source: { kind: 'collimated', fields: [[2, -3]], radius: 5, pattern: 'grid', n: 5 }, polarization: d45 });
  reqs.push({ cmd: 'jones_pupil', prescription: biaxP, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0]], radius: 5 }, n: 7 });
  reqs.push({ cmd: 'poincare', prescription: biaxP, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0]], radius: 5 }, pupil: [0.4, 0.6], steps: 3 });
  reqs.push({ cmd: 'inspect', prescription: { name: 'bad', ambient: C(1), rows: [row(null, 5, C(1.5), 10, { crystal: uni(C(1.6), C(1.5), [0, 0, 1], 'o') }), row(null, -5, C(1), 10, { mirror: true }), row(null, 0, C(1), null)] }, wl: 0.55, ray: { r: [0, 0, -1], k: [0, 0, 1] } });
  reqs.push({ cmd: 'inspect', prescription: { name: 'bad2', ambient: C(1), rows: [row(null, 5, C(1.5), 10, { crystal: { kind: 'biaxial', indices: [C(1.5), C(1.6), C(1.7)], mode: 'o' } }), row(null, 0, C(1), null)] }, wl: 0.55, ray: { r: [0, 0, -1], k: [0, 0, 1] } });
  reqs.push({ cmd: 'inspect', prescription: calc('e', [0, S2, S2]), wl: 0.5893, ray: { r: [0, 0, -1], k: [0, 0.9, 0.4] } });
  // ray table, geometric tracing, per-surface spots and pupil maps (0.18)
  {
    const src5 = { kind: 'collimated', fields: [[2, -3]], radius: 5, pattern: 'grid', n: 5 };
    reqs.push({ cmd: 'ray_table', prescription: biaxP, wl: 0.55, source: src5, polarization: d45, track: { jones: true } });
    reqs.push({ cmd: 'ray_table', prescription: biaxP, wl: 0.55, source: src5, track: { polarization: false }, surface: 1 });
    reqs.push({ cmd: 'ray_table', prescription: pancake, wl: 0.55, field: [3, 5], beam_radius: 6, pattern: 'cross', n: 5, polarization: { jones: [[0.7071, 0], [0, -0.7071]] }, surface: 'last', track: { position: false, jones: true } });
    reqs.push({ cmd: 'ray_table', prescription: cooke, wl: 0.5876, wavelengths: [0.4861, 0.5876], source: aimC({ n: 5 }), track: { direction: false, path: false }, max_rows: 40 });
    reqs.push({ cmd: 'ray_table', prescription: doublet, wl: 0.5876, field: [0, 3], beam_radius: 14, pattern: 'grid', n: 5, surface: 2 });
    reqs.push({ cmd: 'trace', prescription: biaxP, wl: 0.55, source: src5, polarization: d45, track: { polarization: false } });
    reqs.push({ cmd: 'trace', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 9, pattern: 'cross', n: 5 }, track: { polarization: false } });
    reqs.push({ cmd: 'spots', prescription: cooke, wl: 0.5876, wavelengths: [0.4861, 0.5876], source: aimC({ n: 5 }), surface: 3 });
    reqs.push({ cmd: 'spots', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 9, n: 5 }, surface: 1, track: { polarization: false } });
    reqs.push({ cmd: 'pupil', prescription: pancake, wl: 0.55, field: [3, 5], beam_radius: 6, n: 5, polarization: { jones: [[0.7071, 0], [0, -0.7071]] }, surface: 2 });
    reqs.push({ cmd: 'pupil', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]], n: 5 }), polarization: lin45, surface: 4 });
  }
  // polarization operands and coating-layer variables (0.19)
  reqs.push({ cmd: 'optimize', prescription: fold, wl: 0.633, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 6, n: 5 }, polarization: lin45,
    variables: [{ row: 2, param: 'layer_nm', layer: 1, min: 5, max: 400 }, { row: 0, param: 'layer_nm', layer: 1, min: 50, max: 200 }], operands: { spot_weight: 0, retardance: { value: 0, weight: 2 }, leak: { value: 0, weight: 50 } }, max_iter: 3 });
  // output-state target, tilt and crystal variables (0.32)
  reqs.push({ cmd: 'optimize', prescription: fold, wl: 0.633, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 6, n: 5 }, polarization: lin45,
    variables: [{ row: 2, param: 'tilt', term: 0, min: -5, max: 5 }], operands: { spot_weight: 0, state_error: { target: [0, 0.98, 0.2], weight: 3 } }, max_iter: 3 });
  reqs.push({ cmd: 'optimize', prescription: { name: 'plate', ambient: C(1), rows: [row(null, 0.8, C(1.6), 6, { crystal: { kind: 'biaxial', indices: [C(1.54), C(1.55), C(1.553)], euler: [20, 0, 0], mode: 'slow' } }), row(null, 10, C(1), 6), row(null, 0, C(1), null)] }, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 2, n: 3 },
    variables: [{ row: 0, param: 'crystal_euler', term: 0, min: -90, max: 90 }, { row: 0, param: 'decenter', term: 1 }], operands: { spot_weight: 0.01, state_error: { target: [0, 0, 1], weight: 1 } }, max_iter: 4 });
  reqs.push({ cmd: 'optimize', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 9, n: 5 },
    variables: [{ row: 0, param: 'layer_nm', layer: 0, tied: [[2, 0]] }, { row: 0, param: 'layer_nm', layer: 1, tied: [[2, 1]] }, { row: 1, param: 'curvature' }], operands: { spot_weight: 0.2, transmission_min: { value: 1, weight: 30 }, diattenuation: { value: 0, weight: 10 } }, max_iter: 3 });
  // gratings: RCWA efficiencies and grating surfaces in the tracer (0.19)
  {
    const dg = { period_um: 1.0, depth_um: 0.4, fill: 0.4, ridge: C(1.5), groove: C(1), harmonics: 8 };
    reqs.push({ cmd: 'grating_efficiency', wl: 0.6328, grating: dg, incident: C(1), substrate: C(1.5), theta_deg: 30, phi_deg: 40 });
    reqs.push({ cmd: 'grating_efficiency', wl: 0.6328, grating: dg, incident: C(1), substrate: C(1.5), theta_deg: 0, phi_deg: 0 });
    reqs.push({ cmd: 'grating_efficiency', wl: 0.55, grating: { period_um: 0.14, depth_um: 0.15, fill: 0.5, ridge: C(0.96, 6.7), harmonics: 12 }, substrate: C(1.52), theta_deg: 10, phi_deg: 20 });
    reqs.push({ cmd: 'grating_efficiency', wl: 0.8, grating: { period_um: 1.2, depth_um: 0.2, fill: 0.5, ridge: C(0.2, 5), groove: C(1), harmonics: 10 }, substrate: C(0.2, 5), theta_deg: 19.47, phi_deg: 0 });
    const gt = (o) => ({ name: 'transmission grating', ambient: C(1), rows: [
      row(null, 2, C(1.5), 12, { grating: Object.assign({ period_um: 1.6, depth_um: 0.5, fill: 0.45, ridge: C(1.5), order: 1, angle_deg: 90, harmonics: 6 }, o) }),
      row(null, 5, C(1.5), 12), row(40, 60, C(1), 12), row(null, 0, C(1), null)] });
    reqs.push({ cmd: 'trace', prescription: gt({}), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [2, 1]], radius: 4, pattern: 'cross', n: 5 }, polarization: lin45 });
    reqs.push({ cmd: 'pupil', prescription: gt({}), wl: 0.55, source: { kind: 'collimated', fields: [[1, 0]], radius: 4 }, n: 5, polarization: lin45 });
    reqs.push({ cmd: 'inspect', prescription: gt({ order: -1, angle_deg: 20 }), wl: 0.6, ray: { r: [0.5, 1, -5], k: [0.05, 0.1, 1] } });
    reqs.push({ cmd: 'trace', prescription: gt({ model: 'ideal', t_pass: 0.95, t_block: 0.02, order: 0, period_um: 0.14 }), wl: 0.55, source: { kind: 'collimated', fields: [[3, -2]], radius: 4, pattern: 'cross', n: 3 }, polarization: lin45 });
    const conc = { name: 'concave grating', ambient: C(1), rows: [
      row(-100, -100, C(1), 15, { mirror: true, grating: { period_um: 1.2, depth_um: 0.12, fill: 0.5, ridge: C(0.2, 5), order: 1, harmonics: 6 }, tilt: [5, 0, 0] }), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'ray_table', prescription: conc, wl: 0.6, source: { kind: 'point', position: [0, -5, -100], radius: 6, pattern: 'cross', n: 3 }, track: { jones: true } });
    const gflat = { name: 'grating and window', ambient: C(1), rows: [row(null, 2, C(1.5), 12, { grating: { period_um: 1.6, depth_um: 0.5, fill: 0.45, ridge: C(1.5), order: 1, angle_deg: 90, harmonics: 6 } }), row(null, 20, C(1), 12), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'field_map', prescription: gflat, wl: 0.55, source: { kind: 'collimated', radius: 4 }, grid: { nx: 3, ny: 1, x_max: 2 }, n: 5, polarization: lin45 });
    // ruled gratings in the batch tracer (geometry only): transmission orders, an evanescent order, a concave reflection grating
    const gsrc = { kind: 'collimated', fields: [[0, 0], [2, 1]], radius: 4, pattern: 'grid', n: 5 };
    for (const precision of ['f32', 'f64', 'qf128']) reqs.push({ cmd: 'trace_batch', prescription: gt({}), wl: 0.55, source: gsrc, precision, check: precision === 'f32', output: 'rays' });
    reqs.push({ cmd: 'trace_batch', prescription: gt({ model: 'ideal', order: -2, angle_deg: 30, period_um: 2.5 }), wl: 0.55, source: gsrc, precision: 'df64', output: 'rays' });
    reqs.push({ cmd: 'trace_batch', prescription: gt({ model: 'ideal', order: 1, period_um: 0.3 }), wl: 0.55, source: gsrc, output: 'summary' });
    reqs.push({ cmd: 'trace_batch', prescription: conc, wl: 0.6, source: { kind: 'point', position: [0, -5, -100], radius: 6, pattern: 'grid', n: 5 }, precision: 'dd', output: 'rays' });
    reqs.push({ cmd: 'trace_batch', prescription: gt({}), wl: 0.55, source: gsrc, polarization: true });
    // ideal gratings carry the polarization (a partial polarizer across the grooves)
    for (const precision of ['f32', 'f64', 'qf128']) reqs.push({ cmd: 'trace_batch', prescription: gt({ model: 'ideal', order: -2, angle_deg: 30, period_um: 2.5, t_pass: 0.9, t_block: 0.3 }), wl: 0.55, source: gsrc, precision, polarization: { jones: [[0.6, 0], [0.8, 0]] }, check: precision === 'f32', output: 'rays' });
    const concI = JSON.parse(JSON.stringify(conc)); Object.assign(concI.rows[0].grating, { model: 'ideal', t_pass: 0.8, t_block: 0.5 });
    reqs.push({ cmd: 'trace_batch', prescription: concI, wl: 0.6, source: { kind: 'point', position: [0, -5, -100], radius: 6, pattern: 'grid', n: 5 }, precision: 'df64', polarization: true, output: 'rays' });
    reqs.push({ cmd: 'jones_pupil', prescription: concI, wl: 0.6, source: { kind: 'point', position: [0, -5, -100], radius: 6 }, n: 7, precision: 'qf128' });
    reqs.push({ cmd: 'spots', prescription: gt({ model: 'ideal', order: 1, period_um: 2 }), wl: 0.55, source: gsrc, precision: 'qf128' });
  }
  // anisotropic gratings: birefringent lamellar ridges, liquid-crystal polarization gratings (0.20)
  {
    const bx = (a, b, c, ph, th, ps) => ({ Biaxial: { n: [C(a), C(b), C(c)], phi_deg: ph, theta_deg: th, psi_deg: ps } });
    const ag = { period_um: 1.0, depth_um: 0.4, fill: 0.4, ridge_medium: bx(1.5, 1.55, 1.7, 30, 60, 10), groove: C(1), harmonics: 6 };
    reqs.push({ cmd: 'grating_efficiency', wl: 0.6328, grating: ag, incident: C(1), substrate: C(1.5), theta_deg: 25, phi_deg: 15 });
    reqs.push({ cmd: 'grating_efficiency', wl: 0.6328, grating: Object.assign({}, ag, { groove_medium: bx(1.6, 1.6, 1.45, 0, 90, 0) }), incident: C(1), substrate: C(1.5), theta_deg: 10, phi_deg: 70 });
    const pg = { period_um: 5, depth_um: 1.375, profile: 'polarization', ridge_medium: bx(1.7, 1.5, 1.5, 0, 0, 0), harmonics: 6 };
    reqs.push({ cmd: 'grating_efficiency', wl: 0.55, grating: pg, incident: C(1), substrate: C(1.5), theta_deg: 0, phi_deg: 0 });
    reqs.push({ cmd: 'grating_efficiency', wl: 0.6, grating: pg, incident: C(1), substrate: C(1.5), theta_deg: 12, phi_deg: 30 });
    const pgSys = { name: 'polarization grating', ambient: C(1), rows: [row(null, 3, C(1.5), 12, { grating: Object.assign({ order: 1 }, pg) }), row(null, 20, C(1), 12), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'trace', prescription: pgSys, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [1, 2]], radius: 4, pattern: 'cross', n: 3 }, polarization: { jones: [[0.7071, 0], [0, 0.7071]] } });
    reqs.push({ cmd: 'inspect', prescription: pgSys, wl: 0.55, ray: { r: [0.5, 1, -5], k: [0.05, 0.1, 1] } });
    // gratings in non-sequential ray splitting: every propagating order is a branch (0.21)
    reqs.push({ cmd: 'split', prescription: pgSys, wl: 0.55, ray: { r: [0, 0.3, -1], k: [0, 0.02, 1] }, polarization: { jones: [[0.7071, 0], [0, 0.7071]] }, threshold: 1e-5 });
    reqs.push({ cmd: 'ghosts', prescription: pgSys, wl: 0.55, beam_radius: 3, n: 3, threshold: 1e-5 });
  }
  {
    const gw = { name: 'grating and window (ghosts)', ambient: C(1), rows: [row(null, 2, C(1.5), 12, { grating: { period_um: 1.6, depth_um: 0.5, fill: 0.45, ridge: C(1.5), order: 1, angle_deg: 90, harmonics: 5 } }), row(null, 20, C(1), 12), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'split', prescription: gw, wl: 0.6328, ray: { r: [0, 0.3, -1], k: [0, 0.02, 1] }, threshold: 1e-6 });
    reqs.push({ cmd: 'split', prescription: gw, wl: 0.6328, source: { kind: 'collimated', fields: [[0, 2]], radius: 3, pattern: 'fan_y', n: 3 }, polarization: { jones: [[1, 0], [0, 0]] }, threshold: 1e-5 });
    reqs.push({ cmd: 'ghosts', prescription: gw, wl: 0.6328, field: [1, 0], beam_radius: 3, n: 3, threshold: 1e-6 });
    const cg = { name: 'concave grating (ghosts)', ambient: C(1), rows: [
      row(-100, -100, C(1), 15, { mirror: true, grating: { period_um: 1.2, depth_um: 0.12, fill: 0.5, ridge: C(0.2, 5), order: 1, harmonics: 6 }, tilt: [5, 0, 0] }), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'split', prescription: cg, wl: 0.6328, ray: { r: [0, 1, -1], k: [0, 0, 1] }, threshold: 1e-8 });
    const gi = { name: 'ideal grating (ghosts)', ambient: C(1), rows: [row(null, 2, C(1.5), 12, { grating: { model: 'ideal', period_um: 2, order: 1, t_pass: 0.9, t_block: 0.1 } }), row(null, 10, C(1), 12), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'ghosts', prescription: gi, wl: 0.55, beam_radius: 2, n: 3, threshold: 1e-6 });
  }
  // field maps (0.19)
  reqs.push({ cmd: 'field_map', prescription: cooke, wl: 0.5876, source: aimC({}), grid: { nx: 3, ny: 3, x_max: 14, y_max: 20 }, n: 7, polarization: lin45 });
  reqs.push({ cmd: 'field_map', prescription: fold, wl: 0.633, source: { kind: 'collimated', fields: [[0, 0], [2, -3]], radius: 4 }, n: 5, polarization: { jones: [[0.7071, 0], [0, 0.7071]] } });
  reqs.push({ cmd: 'field_map', prescription: doublet, wl: 0.5876, source: { kind: 'point', position: [0, 0, -300], radius: 8 }, grid: { nx: 1, ny: 3, y_max: 15 }, n: 5, undo_flip: false });
  // housing traced as black walls
  {
    const tube = { name: 'tube', ambient: C(1), rows: [row(null, 10, C(1), 10), row(null, 0, C(1), 10)] };
    reqs.push({ cmd: 'nsc_trace', prescription: tube, wl: 0.55, paths: 2, seed: 3, sources: [{ kind: 'point', position: [0, 0, -1e-6], cone_deg: 80, rays: 1500 }], detectors: [{ row: 1, nx: 4 }],
      housing: [{ name: 'Tube', profile: [[10, -0.5], [11, -0.5], [11, 10], [10, 10]] }, { name: 'Ring', profile: [[6, 4], [10, 4], [10, 5], [6, 5]], reflectance: 0, axis_z: [0, 0.01, 1] }] });
  }
  // interferometric null test (CGH)
  {
    const mirror = (R, k, a) => ({ name: 'mirror', ambient: C(1), rows: [row(R, 0, C(1), 50, { mirror: true, conic: k, asphere: a })] });
    reqs.push({ cmd: 'null_test', prescription: mirror(-400, -1, []), row: 0, wl: 0.6328, n: 11 });
    reqs.push({ cmd: 'null_test', prescription: mirror(300, -0.5, [1e-9, -2e-14]), row: 0, wl: 0.6328, n: 9, terms: 6, cgh_position: 0.7 });
    reqs.push({ cmd: 'null_test', prescription: mirror(400, 0.2, []), row: 0, wl: 0.6328, semi_diameter: 30, focus_z: -395 });
  }
  // nodal aberration fits
  reqs.push({ cmd: 'nodal_aberrations', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 20]] }), grid: { nx: 3, ny: 3 }, n: 9 });
  {
    const tl = (b) => ({ name: 'tilted singlet', stop: 0, ambient: C(1), rows: [row(null, 20, C(1), 5),
      row(60, 5, cat('N-BK7'), 8, { tilt: [b, 0, 0], decenter: [0, -20 * Math.sin(b * Math.PI / 180)] }),
      row(-300, 94.449, C(1), 8, { tilt: [b, 0, 0], decenter: [0, -25 * Math.sin(b * Math.PI / 180)] }), row(null, 0, C(1), 30, { tilt: [b, 0, 0], decenter: [0, -119.449 * Math.sin(b * Math.PI / 180)] })] });
    reqs.push({ cmd: 'nodal_aberrations', prescription: tl(1), wl: 0.5876, source: { kind: 'collimated', radius: 5, fields: [[0, 3]] }, grid: { nx: 4, ny: 3, x_max: 2 }, n: 11 });
    reqs.push({ cmd: 'nodal_aberrations', prescription: tl(0), wl: 0.5876, source: { kind: 'point', position: [0, 0, -100] } });
  }
  reqs.push({ cmd: 'field_map', prescription: pancake, wl: 0.55, field: [3, 5], beam_radius: 6, n: 5, polarization: { jones: [[0.7071, 0], [0, -0.7071]] } });
  // ray doubling
  const qwp = { name: 'quartz qwp', ambient: C(1), rows: [row(null, 0.01749, cat('QUARTZ-O'), 10, { crystal: uni(cat('QUARTZ-O'), cat('QUARTZ-E'), [S2, S2, 0], 'o') }), row(null, 5, C(1), 10), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'birefringence', prescription: qwp, wl: 0.6328, source: { kind: 'collimated', fields: [[0, 0]], radius: 2 } });
  reqs.push({ cmd: 'birefringence', prescription: qwp, wl: 0.6328, source: { kind: 'collimated', fields: [[3, 1]], radius: 2 }, pupil: [0.5, -0.2] });
  reqs.push({ cmd: 'birefringence', prescription: calc('o', [0, S2, S2]), wl: 0.5893, ray: { r: [0, 0, -1], k: [0, 0.1, 1] } });
  reqs.push({ cmd: 'birefringence', prescription: biaxP, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0]], radius: 5 }, pupil: [0.2, 0.3] });
  reqs.push({ cmd: 'birefringence', prescription: doublet, wl: 0.55, source: { kind: 'collimated', radius: 5 } });
  // crystal faces: TIR, mirrors, coatings, optical activity, prisms
  const calG = (ax, mode, ex = {}) => Object.assign({ kind: 'uniaxial', indices: [cat('CALCITE-O'), cat('CALCITE-E')], axis: ax, mode, frame: 'global' }, ex);
  const glan = { name: 'glan-taylor', ambient: C(1), rows: [row(null, 8, cat('CALCITE-O'), 6, { crystal: calG([0, 1, 0], 'e') }), row(null, 0.02, C(1), 9, { tilt: [38.5, 0, 0] }),
    row(null, 8, cat('CALCITE-O'), 9, { tilt: [38.5, 0, 0], crystal: calG([0, 1, 0], 'e') }), row(null, 10, C(1), 6), row(null, 0, C(1), null)] };
  const woll = { name: 'wollaston', ambient: C(1), rows: [row(null, 5, cat('CALCITE-O'), 8, { crystal: calG([0, 1, 0], 'o') }), row(null, 5, cat('CALCITE-O'), 12, { tilt: [20, 0, 0], crystal: calG([1, 0, 0], 'e') }), row(null, 30, C(1), 12), row(null, 0, C(1), null)] };
  const qact = (rot) => ({ kind: 'uniaxial', indices: [cat('QUARTZ-O'), cat('QUARTZ-E')], axis: [0.05, 0.02, 1], mode: 'slow', rotation_deg_per_mm: rot, rotation_wl_um: 0.5893 });
  const rtrip = { name: 'quartz round trip', ambient: C(1), rows: [row(null, 1, cat('QUARTZ-O'), 8, { crystal: qact(21.72), coating: hr }), row(null, -1, C(1), 8, { mirror: true, coating: hr }), row(null, -10, C(1), 8), row(null, 0, C(1), null)] };
  const coatedCry = { name: 'coated crystal plate', ambient: C(1), rows: [row(10, 4, C(1.6), 8, { crystal: { kind: 'biaxial', indices: [C(1.6), C(1.65), C(1.72)], euler: [20, 35, -10], mode: 'fast' }, coating: hr }), row(null, 10, C(1), 8, { coating: hr }), row(null, 0, C(1), null)] };
  for (const pr of [glan, woll, rtrip, coatedCry]) {
    reqs.push({ cmd: 'birefringence', prescription: pr, wl: 0.6328, source: { kind: 'collimated', fields: [[0, 0]], radius: 2 }, pupil: [0.3, -0.4] });
    reqs.push({ cmd: 'trace', prescription: pr, wl: 0.6328, source: { kind: 'collimated', fields: [[0.5, 1]], radius: 2, pattern: 'grid', n: 5 }, polarization: d45 });
  }
  reqs.push({ cmd: 'inspect', prescription: Object.assign({}, glan, { rows: glan.rows.map((r, i) => (i === 1 ? Object.assign({}, r, { reflect_mode: 'e' }) : r)) }), wl: 0.6328, ray: { r: [0, 0.3, -1], k: [0, 0, 1] }, polarization: d45 });
  reqs.push({ cmd: 'poincare', prescription: rtrip, wl: 0.5893, source: { kind: 'collimated', fields: [[0, 0]], radius: 2 }, pupil: [0.2, 0.1], steps: 3 });
  reqs.push({ cmd: 'inspect', prescription: Object.assign({}, glan, { rows: glan.rows.map((r, i) => (i === 1 ? Object.assign({}, r, { reflect_mode: 'up' }) : r)) }), wl: 0.6328, ray: { r: [0, 0, -1], k: [0, 0, 1] } });
  // non-sequential polarization ray splitting
  const side = row(null, 0, C(1), null, { nonsequential: true, global: { origin: [0, 6, 4], tilt: [-90, 0, 0] }, aperture: { Rectangular: { half_x: 6, half_y: 5 } }, front_medium_of: 0 });
  const glanS = Object.assign({}, glan, { rows: glan.rows.slice(0, 4).concat([side, glan.rows[4]]) });
  const plate = { name: 'plate', ambient: C(1), rows: [row(null, 5, C(1.5), 10), row(null, 10, C(1), 10), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'split', prescription: plate, wl: 0.55, ray: { r: [0, 0, -1], k: [0, 0.05, 1] }, threshold: 1e-12 });
  reqs.push({ cmd: 'split', prescription: plate, wl: 0.55, source: { kind: 'collimated', fields: [[0, 3]], radius: 4, pattern: 'fan_y', n: 3 }, polarization: d45, threshold: 1e-8 });
  for (const pr of [glan, glanS, woll, coatedCry, rtrip]) reqs.push({ cmd: 'split', prescription: pr, wl: 0.6328, source: { kind: 'collimated', fields: [[0, 0]], radius: 2, pattern: 'fan_y', n: 3 }, polarization: d45, threshold: 1e-5 });
  reqs.push({ cmd: 'split', prescription: glanS, wl: 0.6328, ray: { r: [0.2, 0.5, -1], k: [0.01, 0.02, 1] }, threshold: 1e-6, escape: 25 });
  reqs.push({ cmd: 'trace', prescription: glanS, wl: 0.6328, source: { kind: 'collimated', fields: [[0, 0]], radius: 2, pattern: 'grid', n: 3 }, polarization: d45 });
  reqs.push({ cmd: 'ghosts', prescription: glanS, wl: 0.6328, beam_radius: 2, n: 3, threshold: 1e-4 });
  reqs.push({ cmd: 'layout', prescription: glanS, wl: 0.6328 });
  // depolarizing surfaces (spectral decomposition)
  {
    // physical: Σ of six pure Mueller matrices of random Jones matrices, normalized (rounded to 6 digits; the eigenvalues of H stay positive)
    const Mr = [[1.0, -0.018752, -0.252942, 0.065534], [0.303799, -0.299998, -0.460245, 0.148551], [0.076206, 0.260494, 0.16054, 0.059475], [0.136331, 0.019323, 0.065306, 0.141284]];
    const iso = (a, b) => [[1, 0, 0, 0], [0, a, 0, 0], [0, 0, a, 0], [0, 0, 0, b]];
    const depA = { name: 'depol random', ambient: C(1), rows: [row(40, 5, C(1.6), 12, { tilt: [5, 3, 0], depolarizer: { mueller: Mr } }), row(-60, 4, C(1), 12, { tilt: [-4, 0, 2] }),
      row(null, 3, C(1.5), 12, { depolarizer: { mueller: iso(0.6, 0.3), combine: 'replace' } }), row(null, 30, C(1), 12), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'jones_pupil', prescription: depA, wl: 0.55, beam_radius: 3, n: 5, precision: 'f64' });
    const parD = (frame) => ({ name: 'depol paraboloid ' + frame, ambient: C(1), rows: [row(-160, -80, C(1.52), 40, { conic: -1, mirror: true, coating: ar, depolarizer: { mueller: iso(0.7, 0.5), frame } }), row(null, 0, C(1), 5)] });
    const bad = { name: 'depol filtered', ambient: C(1), rows: [row(null, 5, C(1.5), 10, { depolarizer: { mueller: [[1, 0.2, 0, 0], [0.2, 1, 0, 0], [0, 0, -1, 0.1], [0, 0, 0.1, 0.9]], frame: 'global' } }), row(null, 10, C(1), 10), row(null, 0, C(1), null)] };
    const ideal = { name: 'depol ideal + crystal', ambient: C(1), rows: [row(null, 2, cat('CALCITE-O'), 10, { crystal: calG([0, 1, 1], 'e'), depolarizer: { mueller: iso(0, 0) } }), row(null, 10, C(1), 10, { depolarizer: { mueller: iso(0.5, -0.2), frame: 'global' } }), row(null, 0, C(1), null)] };
    const stk = { stokes: [1, 0.3, -0.5, 0.6] };
    for (const pr of [depA, bad, ideal]) {
      reqs.push({ cmd: 'depolarize', prescription: pr, wl: 0.55, ray: { r: [1, 2, -5], k: [0.05, -0.03, 1] }, polarization: stk });
      reqs.push({ cmd: 'inspect', prescription: pr, wl: 0.55, ray: { r: [-1, 1.5, -5], k: [0.02, 0.01, 1] }, polarization: { jones: [[0.6, 0.2], [-0.3, 0.7]] } });
      reqs.push({ cmd: 'poincare', prescription: pr, wl: 0.55, ray: { r: [0.5, 1, -5], k: [0.01, 0.03, 1] }, states: [[1, 0, 0], [0, 0.6, 0.8]], steps: 3 });
    }
    for (const fr of ['sp', 'global']) {
      const pr = parD(fr), src = { kind: 'collimated', fields: [[0.1, 0.2]], radius: 30 };
      reqs.push({ cmd: 'depolarize', prescription: pr, wl: 0.55, source: src, pupil: [0.3, -0.4], polarization: { jones: [[0.7071, 0], [0, 0.7071]] } });
      reqs.push({ cmd: 'pupil', prescription: pr, wl: 0.55, source: Object.assign({ pattern: 'grid', n: 4 }, src), polarization: { jones: [[0.6, 0.2], [-0.3, 0.7]] } });
      reqs.push({ cmd: 'jones_pupil', prescription: pr, wl: 0.55, source: src, n: 5 });
      reqs.push({ cmd: 'psf_matrix', prescription: pr, wl: 0.55, source: src, n: 7, m: 32, crop: 4, decompose: true });
      reqs.push({ cmd: 'pupil_decompose', prescription: pr, wl: 0.55, source: src, n: 5 });
    }

  // partially correlated depolarizers: coherent-mode PSF and two-ray coherence
  {
    const iso = (a, b) => [[1, 0, 0, 0], [0, a, 0, 0], [0, 0, a, 0], [0, 0, 0, b]];
    const mu = (v) => [[[v, 0], [0, 0]], [[0, 0], [v, 0.1]]];
    const parC = (corr, frame, combine) => ({ name: 'depol corr paraboloid', ambient: C(1), rows: [row(-160, -80, C(1.52), 40, { conic: -1, mirror: true, coating: ar, depolarizer: { mueller: iso(0.7, 0.5), frame, combine, correlation: corr } }), row(null, 0, C(1), 5)] });
    const src = { kind: 'collimated', fields: [[0.1, 0.2]], radius: 30 };
    for (const [corr, frame, combine] of [[{ length_mm: 8 }, 'global', 'after'], [{ length_mm: 1e-6, mean_jones: mu(0.5) }, 'global', 'replace'], [{ length_mm: 20, mean_jones: mu(0.4) }, 'sp', 'after'], [{ length_mm: 1e9 }, 'sp', 'replace']])
      reqs.push({ cmd: 'psf_matrix', prescription: parC(corr, frame, combine), wl: 0.55, source: src, n: 7, m: 16, crop: 3, decompose: true });
    const two = { name: 'depol corr two surfaces', ambient: C(1), rows: [row(80, 4, C(1.6), 20, { depolarizer: { mueller: iso(0.6, 0.4), frame: 'global', correlation: { length_mm: 3, mean_jones: mu(0.3) } } }),
      row(-80, 10, C(1), 20, { depolarizer: { mueller: Mr } }), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'psf_matrix', prescription: two, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 6 }, n: 5, m: 16, crop: 3 });
    for (const pr of [two, parC({ length_mm: 8, mean_jones: mu(0.5) }, 'global', 'after'), depA]) {
      reqs.push({ cmd: 'coherence', prescription: pr, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0.5]], radius: 5 }, pupil: [0.1, -0.2], pupil_b: [0.6, 0.3], polarization: { stokes: [1, 0.2, 0.3, -0.4] } });
      reqs.push({ cmd: 'coherence', prescription: pr, wl: 0.55, ray: { r: [0, 1, -5], k: [0, 0, 1] }, ray_b: { r: [1.5, -0.5, -5], k: [0.01, 0, 1] }, polarization: { jones: [[0.6, 0.2], [-0.3, 0.7]] } });
    }
  }
  }
  // lens-design analyses
  for (const [pr, srcA, wls] of [[doublet, { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 11 }, W3], [cooke, aimC({ fields: [[0, 0], [0, 14], [0, 20]] }), W3], [asphere, { kind: 'collimated', fields: [[0, 2]], radius: 8 }, [0.55]],
    [cass, { kind: 'collimated', fields: [[0, 0.2]], radius: 25 }, [0.633]], [doublet, { kind: 'point', points: [[0, 0, -300], [0, 8, -300]], radius: 9 }, [0.5876, 0.6563]]]) {
    reqs.push({ cmd: 'fans', prescription: pr, wl: wls[0], wavelengths: wls, source: srcA, n: 9 });
    reqs.push({ cmd: 'seidel', prescription: pr, wl: wls[0], wavelengths: wls, source: srcA });
    if (srcA.kind === 'collimated') reqs.push({ cmd: 'field_curves', prescription: pr, wl: wls[0], wavelengths: wls, source: srcA, steps: 7 });
  }
  reqs.push({ cmd: 'mtf', prescription: cooke, wl: 0.5876, wavelengths: W3, weights: [1, 2, 1], source: aimC({ fields: [[0, 0], [0, 14]] }), field_index: 1, n: 15, m: 32, nu_steps: 12, through_focus: { range_mm: 0.1, steps: 5, nu: 40 } });
  reqs.push({ cmd: 'mtf', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 2]], radius: 10 }, n: 11, m: 32, nu_steps: 10, ee_radius_mm: 0.05 });
  reqs.push({ cmd: 'mtf', prescription: cass, wl: 0.633, source: { kind: 'point', position: [0, 3, -3000], radius: 25 }, n: 11, m: 32, nu_steps: 8 });
  {
    const zmxText = readFileSync(new URL('../data/zmx/achromat_example.zmx', import.meta.url), 'utf8');
    reqs.push({ cmd: 'import_zmx', text: zmxText });
    reqs.push({ cmd: 'import_zmx', text: zmxText.replace('UNIT MM', 'UNIT IN').replace('ENPD 2.54E+1', 'ENPD 1').replace(/DISZ ([0-9.]+)/g, (m, v) => 'DISZ ' + (v / 25.4)).replace(/CURV (\S+)/g, (m, v) => 'CURV ' + (v * 25.4)) + '\nSURF 9\n  TYPE TOROIDAL\n' });
    reqs.push({ cmd: 'import_zmx', text: 'VERS 1\nUNIT MM\nWAVL 0.55 0.65\nPWAV 2\nFTYP 1 0 2\nYFLN 0 5\nSURF 0\n DISZ 200\nSURF 1\n TYPE EVENASPH\n CURV 0.01\n PARM 1 0.001\n PARM 2 1e-6\n DISZ 5\n GLAS MYGLASS 0 0 1.6 40\n STOP\nSURF 2\n TYPE COORDBRK\n PARM 3 5\n DISZ 10\nSURF 3\n GLAS MIRROR\n DISZ -50\nSURF 4\n' });
    reqs.push({ cmd: 'import_zmx', text: 'not a lens file' });
    // weights, vignetting, unused wavelength slots; then what an export cannot hold
    reqs.push({ cmd: 'import_zmx', text: 'VERS 1\nUNIT MM\nENPD 10\nFTYP 0 0 3 2 0 0 0\nXFLN 0 0 0\nYFLN 0 3 5\nFWGN 1 2 0.5 1 1\nVDXN 0 0 0 0\nVDYN 0 0.1 0.2\nVCYN 0 0 0.3\nWAVM 1 0.5 1\nWAVM 2 0.6 3\nWAVM 3 0.55 1\nWAVM 4 0.55 1\nPWAV 1\nSURF 0\n DISZ INFINITY\nSURF 1\n STOP\n CURV 0.02\n DISZ 4\n GLAS XG 0 0 1.62 40\n DIAM 8\nSURF 2\n DISZ 30\nSURF 3\n' });
    const odd = Object.assign({}, doublet, { thermal: { temperature_c: 40 }, rows: doublet.rows.map((r, i) => Object.assign({}, r, i === 0 ? { stress: { kind: 'uniform', nm_per_cm: 5, angle_deg: 0 }, scatter: { model: 'gaussian', tis: 0.01, sigma_deg: 1 }, aperture: { Annular: { inner: 2, outer: 10 } } } : i === 1 ? { deformation: { zernike: [0, 0, 0, 1e-4] }, thermal_gradient: { delta_k: 2 }, coating_taper: { power: 1 } } : {})) });
    reqs.push({ cmd: 'export_zmx', prescription: odd, wl: 0.5876, wavelengths: [0.4861, 0.5876], wavelength_weights: [1, 2], field_weights: [1, 0.5], source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 8 } });
    reqs.push({ cmd: 'export_zmx', prescription: doublet, wl: 0.5876, field_weights: [1], source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 8 } });
    // stress birefringence (0.22)
    const sp = (st, st2) => ({ name: 'stressed lens', ambient: C(1), rows: [row(40, 6, cat('N-BK7'), 12, { stress: st }), row(-60, 3, C(1), 12, st2 ? { tilt: [2, 0, 0] } : {}), row(null, 4, C(1.52), 12, st2 ? { stress: st2 } : {}), row(null, 50, C(1), 12), row(null, 0, C(1), null)] });
    const sU = { kind: 'uniform', nm_per_cm: 400, angle_deg: 25 }, sR = { kind: 'radial', nm_per_cm: -900, radius: 12, power: 2 }, sR3 = { kind: 'radial', nm_per_cm: 300, radius: 10, power: 3 };
    reqs.push({ cmd: 'inspect', prescription: sp(sU, sR), wl: 0.55, polarization: lin45, ray: { r: [2, -3, -5], k: [0.02, 0.05, 1] } });
    reqs.push({ cmd: 'trace', prescription: sp(sR, sR3), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [2, 3]], radius: 8, pattern: 'grid', n: 4 }, polarization: lin45 });
    reqs.push({ cmd: 'pupil_decompose', prescription: sp(sR, sU), wl: 0.6, source: { kind: 'collimated', fields: [[1, 2]], radius: 8 }, n: 7 });
    reqs.push({ cmd: 'field_map', prescription: { name: 'stressed window', ambient: C(1), rows: [row(null, 6, cat('N-BK7'), 12, { stress: sR }), row(null, 10, C(1), 12), row(null, 0, C(1), null)] }, wl: 0.55, source: { kind: 'collimated', radius: 6 }, grid: { nx: 3, ny: 2, x_max: 3, y_max: 3 }, n: 5, polarization: lin45 });
    reqs.push({ cmd: 'ray_table', prescription: sp(sU, sR3), wl: 0.55, source: { kind: 'collimated', fields: [[0, 1]], radius: 6, pattern: 'cross', n: 3 }, track: { jones: true } });
    // Zemax glass catalogs (0.22)
    const agf = readFileSync(new URL('../data/agf/sample_catalog.agf', import.meta.url), 'utf8');
    reqs.push({ cmd: 'parse_agf', text: agf });
    const glasses = engine.call({ cmd: 'parse_agf', text: agf }).glasses;
    for (const g of glasses) reqs.push({ cmd: 'material', material: g.material, from: 0.3, to: 2.4, steps: 42 });
    reqs.push({ cmd: 'import_zmx', text: zmxText, glasses: glasses.map((g) => ({ name: g.name, material: g.material })) });
    reqs.push({ cmd: 'parse_agf', text: 'nothing here' });
    // thermal effects (0.24)
    const gl = Object.fromEntries(glasses.map((g) => [g.name, g.material]));
    const hot = (T, extra) => Object.assign({}, doublet, { name: 'doublet at ' + T + ' °C', thermal: Object.assign({ temperature_c: T }, extra || {}) });
    reqs.push({ cmd: 'first_order', prescription: hot(60), wl: 0.5876 });
    reqs.push({ cmd: 'trace', prescription: hot(-20, { mount_cte: 12e-6, reference_c: 22 }), wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 8, pattern: 'cross', n: 3 }, polarization: lin45 });
    const agfLens = { name: 'catalog lens', ambient: C(1), thermal: { temperature_c: 45 }, rows: [row(50, 5, gl['N-BK7'], 12, { asphere: [1e-5, -2e-8] }), row(-80, 2, gl['N-SF11'], 12), row(-300, 45, C(1), 12, { mirror: false }), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'inspect', prescription: agfLens, wl: 0.55, ray: { r: [1, 3, -5], k: [0.02, -0.03, 1] }, polarization: lin45 });
    const grad = { name: 'heated window', ambient: C(1), rows: [row(null, 10, cat('N-BK7'), 20, { thermal_gradient: { delta_k: 8 } }), row(null, 10, C(1), 20, { thermal_gradient: { delta_k: -3, radius: 15, youngs_gpa: 70, stress_optic: 3.1, cte: 5e-6 } }), row(null, 3, C(1.5), 20), row(null, 10, C(1), 20), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'pupil_decompose', prescription: grad, wl: 0.6, source: { kind: 'collimated', fields: [[0, 0]], radius: 15 }, n: 5 });
    reqs.push({ cmd: 'material', material: { Thermal: { base: gl['N-BK7'], dt: 35, data: gl['N-BK7'].Zemax.thermal } }, from: 0.35, to: 2.0, steps: 20 });
  }
  reqs.push({ cmd: 'tolerance', prescription: doublet, wl: 0.5876, wavelengths: W3, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 10 }, n: 5, monte_carlo: { trials: 6, seed: 7 } });
  reqs.push({ cmd: 'tolerance', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 10]] }), n: 3, compensator: 'none', tolerances: { radius_frac: 0.001, index: 0 }, monte_carlo: { trials: 4, distribution: 'normal', seed: 3 } });
  // scatter in ghosts and splitting (0.24)
  {
    const sw = (sc1, sc2) => ({ name: 'scattering window', ambient: C(1), rows: [row(null, 5, C(1.5), 12, { scatter: sc1 }), row(null, 20, C(1), 12, sc2 ? { scatter: sc2 } : {}), row(-60, -30, C(1), 25, { mirror: true, scatter: { model: 'harvey', tis: 0.02, slope: -1.5, rolloff: 0.02, rings: 3, azimuths: 6 } }), row(null, 0, C(1), 25)] });
    const lam = { model: 'lambertian', tis: 0.01, rings: 3, azimuths: 8, depolarization: 0.5 }, gau = { model: 'gaussian', tis: 0.05, sigma_deg: 3, side: 'transmit', rings: 2, azimuths: 6, depolarization: 0.2 };
    reqs.push({ cmd: 'ghosts', prescription: sw(lam, gau), wl: 0.55, beam_radius: 4, n: 3, threshold: 1e-7, polarization: lin45 });
    reqs.push({ cmd: 'ghosts', prescription: sw(gau), wl: 0.55, beam_radius: 4, n: 3, threshold: 1e-7, max_scatter: 2 });
    reqs.push({ cmd: 'split', prescription: sw(lam, gau), wl: 0.55, ray: { r: [0, 1, -5], k: [0, 0.02, 1] }, threshold: 1e-6, polarization: lin45 });
    reqs.push({ cmd: 'split', prescription: sw(Object.assign({}, lam, { side: 'reflect' })), wl: 0.55, source: { kind: 'collimated', fields: [[0, 1]], radius: 3, pattern: 'fan_y', n: 3 }, threshold: 1e-6, max_scatter: 2 });
  }
  // freeform surfaces (0.24)
  {
    const ffl = (front, back) => ({ name: 'freeform lens', ambient: C(1), rows: [row(null, 6, cat('N-BK7'), 12, front), row(-80, 40, C(1), 12, back || {}), row(null, 0, C(1), null)] });
    const zF = { kind: 'zernike', radius: 70, zernike: [0, 0.002, -0.001, 0.01, 0.004, -0.003, 0.002, 0.001, -0.002, 0.0008, 0.0005, -0.0004, 0.0003], norm_radius: 12 };
    const zS = { kind: 'zernike', zernike_set: 'standard', radius: 70, conic: -0.5, zernike: [0, 0, 0, 0.01, 0.003, -0.002, 0.001, 0.0015, -0.0007, 0.0006, 0.0009, 0, 0, 0.0004, -0.0003, 0.0002, 0.0001, 0, 0, 0, 0, 0.0002] };
    const qC = { kind: 'qcon', radius: 60, conic: -1.2, qcon: [0.02, -0.01, 0.004, -0.001], norm_radius: 11 };
    const xy = { kind: 'polynomial', radius: 70, poly: [[2, 0, 1e-4], [0, 2, -2e-4], [2, 1, 3e-6], [0, 3, -1e-6]] };
    reqs.push({ cmd: 'inspect', prescription: ffl(zF, qC), wl: 0.55, ray: { r: [2, -3, -5], k: [0.02, 0.05, 1] }, polarization: lin45 });
    reqs.push({ cmd: 'trace', prescription: ffl(zS, xy), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [2, 3]], radius: 8, pattern: 'grid', n: 4 }, polarization: lin45 });
    reqs.push({ cmd: 'spots', prescription: ffl(qC), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 9, n: 5 } });
    reqs.push({ cmd: 'mtf', prescription: ffl(zS, qC), wl: 0.55, source: { kind: 'collimated', fields: [[0, 2]], radius: 8 }, n: 17 });
    reqs.push({ cmd: 'layout', prescription: ffl(zF, zS), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 8, n: 3 } });
    reqs.push({ cmd: 'first_order', prescription: Object.assign(ffl(zS, qC), { thermal: { temperature_c: 60 } }), wl: 0.5876 });
    reqs.push({ cmd: 'optimize', prescription: ffl(zF, qC), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 8, n: 5 },
      variables: [{ row: 0, param: 'zernike', term: 3 }, { row: 0, param: 'zernike', term: 8 }, { row: 1, param: 'qcon', term: 0 }, { row: 1, param: 'curvature' }], operands: { efl: { value: 75, weight: 5 } }, max_iter: 3 });
    reqs.push({ cmd: 'optimize', prescription: ffl(xy), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 8, n: 5 }, variables: [{ row: 0, param: 'poly', term: 0 }, { row: 0, param: 'poly', term: 1 }], max_iter: 2 });
    // deformations folded into the batch tracer's polynomial shape (plane, conic, asphere, polynomial and Zernike bases)
    const dfm = (z, set) => ({ deformation: Object.assign({ zernike: z, norm_radius: 10 }, set ? { set } : {}) });
    const dPlane = dfm([0, 0, 0, 0, 0.002, 0.001, -0.0015, 0.0008]), dConic = Object.assign({ radius: 30, conic: -0.5 }, dfm([0, 0, 0, 0.003, 0, 0, 0, 0, 0.0005]));
    const dAsph = Object.assign({ radius: 25, conic: -1, asphere: [1e-5, -2e-8, 3e-11] }, dfm([0, 0, 0, 0, 0, 0, 0.0012]));
    const dBack = Object.assign({ radius: -80 }, dfm([0, 0, 0, 0, 0, 0.001, 0, 0, 0, 0, 0, -0.0004], 'standard'));
    const dsrc = { kind: 'collimated', fields: [[0, 0], [2, 3]], radius: 8, pattern: 'grid', n: 5 };
    for (const precision of ['f32', 'f64', 'qf128']) reqs.push({ cmd: 'trace_batch', prescription: ffl(dPlane, dBack), wl: 0.55, source: dsrc, precision, check: precision === 'f32', output: 'rays' });
    reqs.push({ cmd: 'trace_batch', prescription: ffl(dConic), wl: 0.55, source: dsrc, precision: 'dd', polarization: true, output: 'rays' });
    reqs.push({ cmd: 'trace_batch', prescription: ffl(dAsph), wl: 0.55, source: dsrc, precision: 'df64', output: 'rays' });
    reqs.push({ cmd: 'trace_batch', prescription: ffl(Object.assign({}, xy, dfm([0, 0, 0, 0.002, 0.001])), Object.assign({}, zS, dfm([0, 0, 0, 0.001, 0, 0, 0, 0.0003]))), wl: 0.55, source: dsrc, precision: 'qf128', output: 'rays' });
    reqs.push({ cmd: 'spots', prescription: ffl(dAsph, dBack), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 8, n: 5 }, precision: 'df64' });
    // the batch tracer through every freeform shape, at every precision
    for (const precision of ['f32', 'df64', 'f64', 'qf128', 'dd']) {
      reqs.push({ cmd: 'trace_batch', prescription: ffl(zF, qC), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [1, 2]], radius: 8, pattern: 'grid', n: 5 }, precision, check: precision === 'df64', output: 'rays' });
      reqs.push({ cmd: 'trace_batch', prescription: ffl(zS, xy), wl: 0.55, beam_radius: 8, pattern: 'grid', n: 5, precision, polarization: precision !== 'dd', output: 'rays' });
    }
    for (const p of [cyl, freeform]) reqs.push({ cmd: 'trace_batch', prescription: p, wl: 0.55, beam_radius: 4, pattern: 'grid', n: 5, precision: 'qf128', polarization: true, output: 'rays' });
    reqs.push({ cmd: 'optimize', prescription: ffl(zF, qC), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 8, n: 5 },
      variables: [{ row: 0, param: 'zernike', term: 3 }, { row: 1, param: 'qcon', term: 0 }, { row: 1, param: 'curvature' }], operands: { efl: { value: 75, weight: 5 } }, max_iter: 1, backend: 'cpu', precision: 'df64' });
    const ffz = 'VERS 1\nUNIT CM\nSURF 0\n  TYPE STANDARD\n  DISZ INFINITY\nSURF 1\n  STOP\n  TYPE SZERNSAG\n  CURV 0.1\n  DISZ 0.5\n  GLAS N-BK7 0 0 1.5168 64.17\n  XDAT 1 11 0 0\n  XDAT 2 1.2 0 0\n  XDAT 6 0.001\n  XDAT 13 -0.0002\nSURF 2\n  TYPE XPOLYNOM\n  CURV -0.0125\n  DISZ 4\n  XDAT 1 9 0 0\n  XDAT 2 1 0 0\n  XDAT 5 0.002\n  XDAT 7 -0.001\n  XDAT 11 0.0003\nSURF 3\n  TYPE FZERNSAG\n  PARM 2 0.001\n  XDAT 1 4 0 0\nSURF 4\n  TYPE STANDARD\n';
    reqs.push({ cmd: 'import_zmx', text: ffz });
  }
  // Gaussian beams and fiber coupling (0.24)
  {
    const gl = { name: 'fiber coupler', ambient: C(1), rows: [row(25, 4, cat('N-BK7'), 6, { coating: { name: 'AR', items: [layer(iso(C(1.38)), { Nm: 280 })] } }), row(-25, 22, C(1), 6, { tilt: [0.5, 0, 0] }), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'gaussian_beam', prescription: gl, wl: 1.55, beam: { waist: [0.6, 0.4], waist_z: -80, start_z: -2, m2: 1.2, angle_deg: [0.3, -0.5], center: [0.1, 0] }, after: 5, steps: 6 });
    reqs.push({ cmd: 'gaussian_beam', prescription: doublet, wl: 0.5876, beam: { waist: 1.5 }, steps: 3 });
    reqs.push({ cmd: 'fiber_coupling', prescription: gl, wl: 1.55, beam: { waist: 0.6, waist_z: -80, start_z: -2 }, fiber: { mfd_um: 10.4, defocus: 1.5, offset: [0.002, -0.001], tilt_deg: [0.2, 0] }, n: 20, defocus_scan: { from: -0.5, to: 0.5, steps: 4 } });
    reqs.push({ cmd: 'fiber_coupling', prescription: gl, wl: 1.55, beam: { waist: [0.6, 0.5], start_z: -2 }, fiber: { mode_radius: 0.005, kind: 'pm', slow_axis_deg: 15 }, polarization: { jones: [[0.8, 0], [0, 0.6]] }, n: 16, extent: 2 });
  }
  // global optimization and tolerance compensators (0.24)
  {
    const gd = (g2) => ({ name: 'doublet ' + g2, ambient: C(1), rows: [row(61.47, 6, cat('N-BK7'), 12.7), row(-44.64, 2.5, cat(g2), 12.7), row(-129.94, 95, C(1), 12.7), row(null, 0, C(1), null)] });
    const gv = [{ row: 0, param: 'curvature' }, { row: 1, param: 'curvature' }, { row: 2, param: 'curvature' }, { row: 2, param: 'thickness', min: 80, max: 110 }];
    const gsrc = { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 9, n: 5 };
    reqs.push({ cmd: 'global_optimize', prescription: gd('N-SK16'), wl: 0.5876, wavelengths: W3, source: gsrc, variables: gv, operands: { efl: { value: 100, weight: 10 } }, max_iter: 12, starts: 2, seed: 4,
      glass: { rows: [1], candidates: ['N-BK7', 'N-F2', 'N-SF11'].map((n) => ({ name: n, material: cat(n) })) } });
    // 15 iterations: the best run converges on its 16th, where the 1e-7 stopping test is a near-tie between engines
    reqs.push({ cmd: 'global_optimize', prescription: gd('N-F2'), wl: 0.5876, source: gsrc, variables: gv, max_iter: 15, starts: 3, seed: 11, spread: 0.8 });
    // optimizer algorithms: trust region, Nelder–Mead, central differences, differential evolution. Kept short:
    // finite differences turn the engines' ~1e-12 differences into ~1e-6, and long runs can split on a near-tie
    const sg = { name: 'singlet', ambient: C(1), rows: [row(100, 1, C(1.5), null), row(-100, 99, C(1), null), row(null, 0, C(1), null)] };
    const ssrc = { kind: 'collimated', fields: [[0, 0]], radius: 2, n: 9 };
    const sv = [{ row: 0, param: 'curvature' }, { row: 1, param: 'curvature' }, { row: 1, param: 'thickness', min: 90, max: 110 }];
    const so = { spot_weight: 1, efl: { value: 100, weight: 100 } };
    // (the first is traced by the full tracer: from this start the trust region magnifies the engines' ~1e-7 differences in the
    // first step about a thousandfold, near the 1e-4 limit; the others take the default, the batch tracer)
    for (const extra of [{ algorithm: 'trust_region', backend: 'full' }, { algorithm: 'nelder_mead', max_iter: 12 }, { jacobian: 'central' }, { algorithm: 'trust_region', jacobian: 'central', radius: 0.5 }])
      reqs.push(Object.assign({ cmd: 'optimize', prescription: sg, wl: 0.55, source: ssrc, variables: sv, operands: so, max_iter: 6 }, extra));
    // a two-layer AR coating from a poor start: bounds active (damped least squares stops at 400 nm)
    const vc = (d1, d2) => ({ name: 'v-coat', ambient: C(1), rows: [row(null, 5, C(1.52), null, { coating: { name: 'v', items: [layer(iso(C(1.38)), { Nm: d1 }), layer(iso(C(2.1)), { Nm: d2 })] } }), row(null, 10, C(1), null), row(null, 0, C(1), null)] });
    const vv = [{ row: 0, param: 'layer_nm', layer: 0, min: 0, max: 400 }, { row: 0, param: 'layer_nm', layer: 1, min: 0, max: 400 }];
    const vo = { spot_weight: 0, transmission_min: { value: 1, weight: 100 } };
    for (const alg of ['dls', 'trust_region', 'nelder_mead']) reqs.push({ cmd: 'optimize', prescription: vc(180, 100), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 1, n: 3 }, variables: vv, operands: vo, max_iter: 8, algorithm: alg });
    reqs.push({ cmd: 'global_optimize', prescription: vc(180, 100), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 1, n: 3 }, variables: vv, operands: vo, max_iter: 6, strategy: 'differential_evolution', seed: 2, population: 8, generations: 5 });
    reqs.push({ cmd: 'global_optimize', prescription: sg, wl: 0.55, source: ssrc, variables: sv, operands: so, max_iter: 6, strategy: 'differential_evolution', population: 8, generations: 4, seed: 5, algorithm: 'trust_region' });
    reqs.push({ cmd: 'global_optimize', prescription: vc(180, 100), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 1, n: 3 }, variables: vv, operands: vo, max_iter: 6, strategy: 'gorilla', seed: 4, population: 8, generations: 4 });
    reqs.push({ cmd: 'global_optimize', prescription: sg, wl: 0.55, source: ssrc, variables: sv, operands: so, max_iter: 6, strategy: 'gorilla', population: 8, generations: 3, seed: 9 });
    // (basin hopping's difference gradients magnify the engines' ~1e-12 merit differences; this seed's run stays clear of
    // the local polish's stopping test)
    for (const [strategy, seed] of [['particle_swarm', 1], ['cma_es', 2], ['basin_hopping', 5], ['simulated_annealing', 4]])
      reqs.push({ cmd: 'global_optimize', prescription: vc(180, 100), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 1, n: 3 }, variables: vv, operands: vo, max_iter: 6, strategy, seed, population: 8, generations: strategy === 'basin_hopping' ? 2 : 4, local_steps: 3 });
    // custom operands inherit the beam; one that gives nothing is reported
    reqs.push({ cmd: 'optimize', prescription: sg, wl: 0.55, source: ssrc, variables: sv, max_iter: 0,
      operands: { spot_weight: 0, custom: [{ cmd: { cmd: 'spots' }, path: 'fields[*].rms', agg: 'max', value: 0, weight: 1000 }, { cmd: { cmd: 'first_order' }, path: 'no_such_key', value: 0 }] } });
    reqs.push({ cmd: 'optimize', prescription: sg, wl: 0.55, source: ssrc, variables: sv, operands: { spot: 1 } });
    reqs.push({ cmd: 'optimize', prescription: sg, wl: 0.55, source: ssrc, variables: sv, operands: { efl: { value: 100, wieght: 3 } } });
    reqs.push({ cmd: 'optimize', prescription: sg, wl: 0.55, source: ssrc, variables: [{ row: 0, param: 'curvature', minimum: 0 }] });
    reqs.push({ cmd: 'optimize', prescription: sg, wl: 0.55, source: ssrc, variables: sv, algorithm: 'newton' });
    reqs.push({ cmd: 'tolerance', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 8 }, n: 5, compensator: 'none', compensators: [{ row: 2, param: 'thickness' }, { row: 2, param: 'curvature' }], compensator_iter: 3, compensator_rays: 5,
      tolerances: { radius_frac: 0.003, thickness_mm: 0.05, decenter_mm: 0.01, tilt_deg: 0, index: 0.001, coating_frac: 0 }, monte_carlo: { trials: 3, seed: 6 } });
  }
  // element drawings and CAD export (0.24): numbers and the SVG/STEP/STL text itself
  {
    const ach = { name: 'achromat 1', ambient: C(1), rows: [row(61.47, 6, cat('N-BK7'), 12.7, { coating: { name: 'AR', items: [layer(iso(C(1.38)), { Nm: 100 })] } }), row(-44.64, 2.5, cat('N-SF11'), 12), row(-129.94, 95, C(1), 12.7), row(null, 0, C(1), null)] };
    const cass = { name: 'cassegrain', ambient: C(1), rows: [row(-200, -80, C(1.5), 30, { mirror: true, conic: -1 }), row(-100, 120, C(1.5), 8, { mirror: true }), row(null, 0, C(1), null)] };
    const ffs = { name: 'freeform singlet', ambient: C(1), rows: [row(70, 6, cat('N-BK7'), 12, { kind: 'zernike', zernike: [0, 0.002, -0.001, 0.01, 0.004], norm_radius: 12 }), row(-80, 40, C(1), 12, { tilt: [1, 0, 0] }), row(null, 0, C(1), null)] };
    reqs.push({ cmd: 'drawing', prescription: ach, wl: 0.5876, element: 0, edge_margin: 0.5, tolerances: { thickness_mm: 0.1, imperfections: '5/ 2×0.1' } });
    reqs.push({ cmd: 'drawing', prescription: cass, wl: 0.55, element: 1 });
    reqs.push({ cmd: 'drawing', prescription: ffs, wl: 0.55, material_names: ['N-BK7 (Schott)'] });
    reqs.push({ cmd: 'cad_export', prescription: ach, wl: 0.5876, format: 'step', edge_margin: 0.5 });
    reqs.push({ cmd: 'cad_export', prescription: cass, wl: 0.55, format: 'stl', segments: 24, rings: 4 });
    reqs.push({ cmd: 'cad_export', prescription: ffs, wl: 0.55, format: 'stl', segments: 16, rings: 3 });
    reqs.push({ cmd: 'cad_export', prescription: ffs, wl: 0.55, format: 'step' });
    // flat-faced prisms (a TIR run, a cube half pair, a plate), chamfers, an aspheric face with its seam, tilted flat faces as planes,
    // a lens whose faces meet before its edge, the assembly with names and materials
    const rap = { name: "right-angle prism 'A'", ambient: C(1), rows: [row(null, 10, cat('N-BK7'), 10, { name: 'Entrance' }), row(null, -10, C(1), 14, { name: 'Hypotenuse', tilt: [45, 0, 0], follow: 'Fold' }), row(null, -15, C(1), 10, { name: 'Exit' }), row(null, 0, C(1), 8)] };
    const rhomb = { name: 'rhomb', ambient: C(1), rows: [row(null, 14.071367, C(1.51), 10), row(null, -28.142734, C(1), 30, { tilt: [54.6, 0, 0], follow: 'Fold' }), row(null, 14.071367, C(1), 30, { tilt: [-54.6, 0, 0], follow: 'Fold' }), row(null, 15, C(1), 10), row(null, 0, C(1), 10)] };
    const rect = (h) => ({ Rectangular: { half_x: h[0], half_y: h[1] } });
    const cube2 = { name: 'cube', ambient: C(1), rows: [row(null, 12, C(1.683), null, { aperture: rect([12, 12]) }), row(null, 12, C(1.683), null, { tilt: [45, 0, 0], aperture: rect([12, 16.9706]) }), row(null, 15, C(1), null, { aperture: rect([12, 12]) }), row(null, 0, C(1), 20)] };
    const asph = { name: 'asphere Ø', ambient: C(1), rows: [row(5.2568465, 3, cat('N-BK7'), 3, { conic: -0.66139197, asphere: [8.9888599e-5, 6.5182399e-7] }), row(null, 8.5, C(1), 3), row(null, 0, C(1), 0.5)] };
    const wedge = { name: 'tilted window', ambient: C(1), rows: [row(null, 5, cat('N-BK7'), 8), row(null, 20, C(1), 12, { tilt: [20, 0, 0] }), row(null, 0, C(1), 12)] };
    const thin = { name: 'thin edge', ambient: C(1), rows: [row(11.16, 2.5, cat('N-BK7'), 7), row(-15.37, 30, C(1), 7), row(null, 0, C(1), 7)] };
    for (const [pr, fmt, x] of [[rap, 'step', {}], [rap, 'stl', { chamfers: [{ row: 0, size: 1 }] }], [rap, 'step', { chamfers: [{ row: 0, size: 1 }] }], [rhomb, 'step', { chamfers: [{ row: 0, size: 0.5 }] }], [cube2, 'step', {}], [cube2, 'obj', { chamfers: [{ row: 1, size: 0.4 }] }],
      [asph, 'step', {}], [wedge, 'step', { chamfers: [{ row: 0, size: 0.3 }] }], [thin, 'step', {}], [thin, 'stl', {}], [cube2, 'step', { step_fragment: true }]]) reqs.push(Object.assign({ cmd: 'cad_export', prescription: pr, wl: 0.55, format: fmt }, x));
    // mesh formats, named bodies, prisms with a rectangular outline, plates, rays, revolved parts, units and frames
    const cube = { name: 'cube', ambient: C(1), rows: [row(null, 12, C(1.6), null, { name: 'Entrance', aperture: { Rectangular: { half_x: 12, half_y: 12 } } }),
      row(null, 12, C(1.6), null, { name: 'Hypotenuse', tilt: [45, 0, 0], aperture: { Rectangular: { half_x: 12, half_y: 17 } } }),
      row(null, 20, C(1), null, { name: 'Exit', aperture: { Rectangular: { half_x: 12, half_y: 12 } } }), row(null, 0, C(1), null, { aperture: { Rectangular: { half_x: 8, half_y: 6 } } })] };
    const achS = Object.assign({}, ach, { stop: 0 });
    const rays = [[[0, 1, -10], [0, 1, 5], [0, 0.4, 8.5], [0, 0, 103.5]], [[0, -1, -10], [0, -1, 5]]];
    const ring = { name: 'Spacer', profile: [[12.8, 8.6], [15, 8.6], [15, 12], [12.8, 12]], origin: [0, 0, 0], axis_z: [0, 0, 1] };
    reqs.push({ cmd: 'cad_export', prescription: achS, wl: 0.5876, format: 'stl', segments: 16, rings: 3, stop_plate: true, detector: true, rays, bodies: [ring] });
    reqs.push({ cmd: 'cad_export', prescription: achS, wl: 0.5876, format: 'obj', segments: 12, rings: 2, units: 'in', frame: 'local' });
    reqs.push({ cmd: 'cad_export', prescription: achS, wl: 0.5876, format: 'stl_binary', segments: 12, rings: 2, edge_margin: 0.5 });
    reqs.push({ cmd: 'cad_export', prescription: achS, wl: 0.5876, format: '3mf', quality: 'draft', detector: true, bodies: [ring] });
    reqs.push({ cmd: 'cad_export', prescription: achS, wl: 0.5876, format: 'stl', parts: 'separate', segments: 10, rings: 2, skip_rows: [1] });
    reqs.push({ cmd: 'cad_export', prescription: achS, wl: 0.5876, format: 'obj', chord_tolerance: 0.05, elements: [0] });
    reqs.push({ cmd: 'cad_export', prescription: cube, wl: 0.55, format: 'stl', segments: 16, detector: true });
    reqs.push({ cmd: 'cad_export', prescription: cube, wl: 0.55, format: '3mf', segments: 12, frame: 'local' });
    reqs.push({ cmd: 'cad_export', prescription: cube, wl: 0.55, format: 'step' });
    {
      const R = (hx, hy) => ({ Rectangular: { half_x: hx, half_y: hy } });
      const wedge = { name: 'wedge', ambient: C(1), rows: [row(null, 5, C(1.5), null, { aperture: R(10, 6) }), row(null, 20, C(1), null, { tilt: [8, 0, 0], aperture: R(10, 7) }), row(null, 0, C(1), 5)] };
      const cyl = { name: 'cyl', ambient: C(1), rows: [row(40, 5, cat('N-BK7'), null, { kind: 'biconic', radius_x: 1e18, aperture: R(10, 8) }), row(null, 40, C(1), null, { aperture: R(10, 8) }), row(null, 0, C(1), 5)] };
      const wl2 = { name: 'wedged lens', ambient: C(1), rows: [row(60, 5, cat('N-BK7'), 10), row(null, 40, C(1), 10, { tilt: [3, 0, 0] }), row(null, 0, C(1), null)] };
      const ffm = { name: 'ffm', ambient: C(1), rows: [row(-200, -80, C(1), 20, { mirror: true, kind: 'zernike', zernike: [0, 0, 0.01, 0.02], norm_radius: 20 }), row(null, 0, C(1), null)] };
      reqs.push({ cmd: 'cad_export', prescription: wedge, wl: 0.55, format: 'step' });
      reqs.push({ cmd: 'cad_export', prescription: wedge, wl: 0.55, format: 'step', edge_margin: 0.7 });
      reqs.push({ cmd: 'cad_export', prescription: cyl, wl: 0.55, format: 'step' });
      reqs.push({ cmd: 'cad_export', prescription: wl2, wl: 0.55, format: 'step', edge_margin: 0.7 });
      reqs.push({ cmd: 'cad_export', prescription: ffm, wl: 0.55, format: 'step' });
      reqs.push({ cmd: 'cad_export', prescription: cube, wl: 0.55, format: 'step', edge_margin: 0.7 });
      reqs.push({ cmd: 'cad_export', prescription: ach, wl: 0.5876, format: 'step', step_fragment: true });
      reqs.push({ cmd: 'cad_export', prescription: cube, wl: 0.55, format: 'step', step_fragment: true, elements: [1] });
    }
    reqs.push({ cmd: 'cad_export', prescription: { name: 'air', ambient: C(1), rows: [row(null, 10, C(1), 5), row(null, 0, C(1), null)] }, wl: 0.55, format: 'stl', rays: [[[0, 0, 0], [0, 0, 10]]] });
    reqs.push({ cmd: 'cad_export', prescription: achS, wl: 0.5876, format: 'gltf' });
    {
      const ar = { name: 'AR', items: [{ Layer: { medium: { Iso: { Catalog: { name: 'MgF2' } } }, thickness: { Qwot: { at_um: 0.55 } }, label: '' } }] };
      const C = (n) => ({ Constant: { n } }), K = (n) => ({ Catalog: { name: n } });
      const zp = { name: 'Asph doublet', ambient: C(1), stop: 0, rows: [
        { name: 'Crown front', radius: 61.47, conic: -0.5, asphere: [1e-6, -2e-9], thickness: 6, material: K('N-BK7'), semi_diameter: 12.7, coating: ar },
        { name: 'Cemented', radius: -44.64, thickness: 2.5, material: K('N-SF11'), semi_diameter: 12.7 },
        { name: 'Flint back', radius: -129.9, thickness: 20, material: C(1), semi_diameter: 12.7 },
        { name: 'Fold', radius: null, thickness: -40, material: C(1.5), semi_diameter: 20, mirror: true, tilt: [45, 0, 0], follow: 'Fold' },
        { name: 'Plate', radius: null, thickness: -3, material: C(1.52), semi_diameter: 10, tilt: [0, 5, 0], follow: 'Tilt' },
        { name: 'Plate back', radius: null, thickness: -30, material: C(1), semi_diameter: 10, tilt: [0, 2, 0], decenter: [0.5, 0] },
        { name: 'Image', radius: null, thickness: 0, material: C(1), semi_diameter: 5 }] };
      const zsrc = { kind: 'collimated', radius: 10, fields: [[0, 0], [0, 2], [0, 3]] };
      reqs.push({ cmd: 'export_zmx', prescription: zp, wl: 0.5876, wavelengths: [0.4861, 0.5876, 0.6563], source: zsrc });
      reqs.push({ cmd: 'export_zmx', prescription: zp, wl: 0.55, source: { kind: 'point', points: [[0, 0, -200], [0, 5, -200], [0, 8, -190]] }, material_names: ['N-BK7 (Schott)', 'my glass', null] });
      reqs.push({ cmd: 'export_zmx', prescription: achS, wl: 0.5876, source: { kind: 'collimated', fields: Array.from({ length: 14 }, (_, i) => [0, i * 0.2]) } });
      const zf = { name: 'free', ambient: C(1.33), stop: 0, rows: [
        { name: 'z', kind: 'zernike', zernike: [0, 0.01, -0.002, 0.003], norm_radius: 8, radius: 50, thickness: 3, material: C(1.6), semi_diameter: 8, aperture: { Rectangular: { half_x: 6, half_y: 4 } } },
        { name: 'p', kind: 'polynomial', poly: [[2, 0, 1e-3], [0, 2, 2e-3], [1, 2, -1e-5], [0, 0, 0.1]], radius: -80, thickness: 10, material: C(1), semi_diameter: 8 },
        { name: 'b', kind: 'biconic', radius: 100, thickness: 5, material: C(1), semi_diameter: 8 },
        { name: 'img', radius: null, thickness: 0, material: C(1), semi_diameter: 8 }] };
      reqs.push({ cmd: 'export_zmx', prescription: zf, wl: 0.5876 });
      reqs.push({ cmd: 'export_zmx', wl: 0.5876 });
      {
        const L = (m, t) => ({ Layer: { medium: { Iso: m }, thickness: t, label: '' } });
        const ar3 = { name: 'AR 3-layer', items: [L(K('MgF2'), { Qwot: { at_um: 0.55 } }), L({ RiiDb: { page: 'main/ZrO2/Wood' } }, { Waves: { waves: 0.5, at_um: 0.55 } }), { Repeat: { times: 2, items: [L(K('Al2O3'), { Nm: 40 })] } }] };
        const metal = { name: 'Silver', items: [L({ Constant: { n: 0.05, k: 3.5 } }, { Nm: 150 })] };
        const cp = { name: 'Coated', ambient: C(1), stop: 0, rows: [
          { name: 'F', radius: 61.47, thickness: 6, material: K('N-BK7'), semi_diameter: 12.7, coating: ar3 },
          { name: 'B', radius: -44.64, thickness: 50, material: C(1), semi_diameter: 12.7, coating: ar3 },
          { name: 'M', radius: null, thickness: -40, material: C(1), semi_diameter: 20, mirror: true, tilt: [45, 0, 0], follow: 'Fold', coating: metal },
          { name: 'Image', radius: null, thickness: 0, material: C(1), semi_diameter: 15 }] };
        const csrc = { kind: 'collimated', radius: 10, fields: [[0, 0], [0, 3]] };
        reqs.push({ cmd: 'export_zmx', prescription: cp, wl: 0.55, wavelengths: [0.48, 0.55, 0.65, 2.2], source: csrc });
        const ex = engine.call({ cmd: 'export_zmx', prescription: cp, wl: 0.55, wavelengths: [0.48, 0.55, 0.65], source: csrc });
        reqs.push({ cmd: 'import_zmx', text: ex.text, coating_file: ex.coating_file });
        const cf = '! test\nMATE LOW\n0.4 1.46 0\n0.8 1.45 0\n0.6 1.455 -0.001\nbad line here\nMATE HI\n0.5 2.3 0\nCOAT TWO\nLOW 0.25\nHI 0.1 1\nMGF2 0.25 0 2\nCOAT MISSING\nNOPE 0.25\nTAPR X\n1 2 3\nIDEAL ID 0.9 0.1\nCOAT AR\nHI zz\n';
        reqs.push({ cmd: 'import_zmx', text: 'VERS 1\nUNIT MM\nWAVM 1 0.6 1\nPWAV 1\nSURF 0\n DISZ INFINITY\nSURF 1\n STOP\n CURV 0.02\n DISZ 4\n GLAS XG 0 0 1.62 40\n COAT two\n DIAM 8\nSURF 2\n CURV -0.01\n DISZ 30\n COAT MISSING\n DIAM 8\nSURF 3\n COAT AR\n', coating_file: cf });
      }
      // surfaces Zemax has no exact type for (fitted), gratings and phases, global placement, an ambient medium, TIR folds, apertures
      {
        const img = (sd) => row(null, 0, C(1), sd);
        const zcases = [
          { name: 'qcon', ambient: C(1), rows: [row(51.5, 8, cat('N-BK7'), 14, { kind: 'qcon', qcon: [-0.021295838, -0.00020411772, -2.3806957e-06], norm_radius: 14 }), row(null, 94.4, C(1), 14), img(4)] },
          { name: 'long asphere', ambient: C(1), rows: [row(-5, 5, cat('N-BK7'), 3.2), row(-4.8656, 490, C(1), 5.13, { conic: -1, asphere: [-5.13e-4, -2.30e-4, 5.12e-5, -6.91e-6, 5.38e-7, -2.44e-8, 5.95e-10, -6.10e-12] }), img(195)] },
          { name: 'cylinder', ambient: C(1), rows: [row(60, 6, cat('N-BK7'), null, { kind: 'biconic', aperture: { Rectangular: { half_x: 12, half_y: 10 } } }), row(null, 110.9, C(1), null, { aperture: { Rectangular: { half_x: 12, half_y: 10 } } }), row(null, 0, C(1), null, { aperture: { Elliptical: { half_x: 12, half_y: 6 } } })] },
          { name: 'hybrid', ambient: C(1), rows: [row(54.46, 4, cat('N-BK7'), 12.5), row(null, 97.6, C(1), 12.5, { grating: { model: 'ideal', period_um: 1, order: 1, phase: { kind: 'radial', design_um: 0.5876, efficiency: 'kinoform', coeffs: [-426.68, 1.5], norm_radius: 12.5 } } }), img(5)] },
          { name: 'metalens', ambient: C(1), rows: [row(null, 0.5, cat('N-BK7'), 5), row(null, 20, C(1), 5, { grating: { model: 'ideal', period_um: 1, order: 1, phase: { kind: 'hyperbolic', design_um: 0.55, efficiency: 'ideal', focal_mm: 20 } } }), img(2)] },
          { name: 'gratings', ambient: C(1), rows: [row(null, 3, cat('N-BK7'), 10, { grating: { model: 'rcwa', period_um: 1.6667, depth_um: 0.6, angle_deg: 90, order: 1, ridge: cat('N-BK7') } }), row(null, 20, C(1), 10, { grating: { model: 'ideal', period_um: 2, angle_deg: 0, order: -1, profile: 'polarization' } }), img(20)] },
          { name: 'off-axis', ambient: C(1), rows: [row(null, -98, C(1.52), null, { mirror: true, follow: 'Fold', kind: 'polynomial', poly: [[2, 0, -0.0025], [0, 2, -0.0025], [0, 3, 2e-6]], aperture: { Elliptical: { half_x: 16, half_y: 20 } }, global: { origin: [1, 0, 20], tilt: [8, 2, 0] } }), row(null, 0, C(1), null, { aperture: { Rectangular: { half_x: 4, half_y: 4 } } })] },
          { name: 'placed window', ambient: C(1.33), rows: [row(40, 5, cat('N-BK7'), 10), row(null, 10, C(1.33), 10), row(null, 3, cat('N-SF11'), 8, { global: { origin: [0.5, 0, 18], tilt: [0, 3, 0] } }), row(null, 30, C(1.33), 8), img(10)] },
          { name: 'rhomb', ambient: C(1), rows: [row(null, 15, C(1.51), 10), row(null, -20, C(1), 30, { tilt: [54.6, 0, 0], follow: 'Fold' }), row(null, -15, C(1), 30, { tilt: [54.6, 0, 0], follow: 'Fold' }), row(null, -15, C(1), 10), img(10)] },
          { name: 'riidb glass', ambient: C(1), rows: [row(60, 5, { RiiDb: { page: 'specs/OHARA-optical/S-BSL7' } }, 10), row(-60, 50, C(1), 10), img(5)] },
        ];
        for (const zc of zcases) {
          const zs = { kind: 'collimated', radius: 4, fields: [[0, 0], [0, 1]] };
          reqs.push({ cmd: 'export_zmx', prescription: zc, wl: 0.5876, source: zs });
          const ex = engine.call({ cmd: 'export_zmx', prescription: zc, wl: 0.5876, source: zs });
          if (ex.text) reqs.push({ cmd: 'import_zmx', text: ex.text, coating_file: ex.coating_file || undefined });
        }
      }
      reqs.push({ cmd: 'import_zmx', text: 'VERS 1\nMNUM 3 1\nUNIT MM\nWAVM 1 0.55 1\nSURF 0\n DISZ INFINITY\nSURF 1\n STOP\n CURV 0.02\n DISZ 4\n GLAS XG 0 0 1.62 0\n COAT AR\n DIAM 8\nSURF 2\n CURV -0.01\n DISZ 30\n COAT MYCOAT\n DIAM 8\nSURF 3\n COAT V2\n', coatings: [{ name: 'v2', coating: ar }] });
    }
    reqs.push({ cmd: 'drawing', prescription: cube, wl: 0.55, element: 1 });
  }
  // surface modes and Monte Carlo non-sequential tracing (0.25)
  {
    const modes = (m1, m2, extra) => ({ name: 'modes ' + m1 + '/' + m2, ambient: C(1), rows: [row(40, 5, cat('N-BK7'), 12, { surface_mode: m1, scatter: { model: 'lambertian', tis: 0.01, rings: 2, azimuths: 6 } }), row(-60, 0, C(1), 12, { surface_mode: m2 })].concat(extra || [], [row(null, 50, C(1), 12, { surface_mode: 'pass' }), row(null, 0, C(1), 8)]) });
    reqs.push({ cmd: 'trace', prescription: modes('refract', 'split', [row(null, 3, C(1), 12, { surface_mode: 'pass', material: C(2) })]), wl: 0.55, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 10, pattern: 'grid', n: 4 }, polarization: lin45 });
    reqs.push({ cmd: 'trace', prescription: modes('auto', 'absorb'), wl: 0.55, source: { kind: 'collimated', radius: 10, pattern: 'fan_y', n: 3 } });
    reqs.push({ cmd: 'inspect', prescription: modes('reflect', 'auto'), wl: 0.55, ray: { r: [0, 2, -5], k: [0, 0.01, 1] } });
    reqs.push({ cmd: 'split', prescription: modes('split', 'refract', [row(null, 4, C(1), 6, { surface_mode: 'absorb' })]), wl: 0.55, ray: { r: [0, 1, -5], k: [0, 0.02, 1] }, threshold: 1e-6, polarization: lin45 });
    reqs.push({ cmd: 'ghosts', prescription: modes('auto', 'reflect'), wl: 0.55, beam_radius: 4, n: 3, threshold: 1e-6 });
    const pipe = { name: 'nsc doublet', ambient: C(1), rows: [row(61.47, 6, cat('N-BK7'), 12.7, { scatter: { model: 'harvey', tis: 0.01, slope: -2, rolloff: 0.02, rings: 3, azimuths: 6 } }), row(-44.64, 2.5, cat('N-SF11'), 12.7), row(-129.94, 50, C(1), 12.7), row(null, 45, C(1), 3, { surface_mode: 'absorb' }), row(null, 0, C(1), 8)] };
    reqs.push({ cmd: 'nsc_trace', prescription: pipe, wl: 0.5876, sources: [{ kind: 'collimated', radius: 10, position: [0, 0, -5], rays: 1500 }, { kind: 'gaussian', fwhm_deg: [2, 4], waist: [1, 0.5], rays: 300, position: [0, 0, -20], wavelengths: [[0.48, 1], [0.65, 2]], polarization: { jones: [[1, 0], [0, 0]] } }],
      detectors: [{ row: 4, nx: 12 }, { row: 3, nx: 6, ny: 4, half_x: 3, half_y: 2 }], seed: 5, paths: 3, far_field: { nx: 6, max_deg: 30 } });
    reqs.push({ cmd: 'nsc_trace', prescription: pipe, wl: 0.5876, sources: [{ kind: 'lambertian', radius: 1, cone_deg: 40, rays: 800 }, { kind: 'sphere', radius: 0.5, rays: 400, position: [0, 0, -30] }, { kind: 'point', cone_deg: 10, rays: 400, position: [0, 0, -40], half_x: 1 }], seed: 9, paths: 2, threshold: 0.05, max_hits: 8 });
  }
  // physical optics propagation (0.25)
  {
    const pl = { name: 'pop lens', ambient: C(1), rows: [row(50, 5, C(1.5), 10, { coating: { name: 'AR', items: [layer(iso(C(1.38)), { Nm: 190 })] } }), row(-50, 45, C(1), 10, { asphere: [1e-5] }), row(null, 0, C(1), 10)] };
    const pm = { name: 'pop mirror', ambient: C(1), rows: [row(-200, -100, { Constant: { n: 0.958, k: 6.69 } }, 5, { mirror: true, conic: -1 }), row(null, 0, C(1), 5)] };
    reqs.push({ cmd: 'pop', prescription: pl, wl: 1.064, beam: { kind: 'gaussian', waist: [0.5, 0.4], waist_z: -100, start_z: -1 }, n: 128, fiber: { mode_radius: 0.05, offset: [0.002, 0] } });
    reqs.push({ cmd: 'pop', prescription: pm, wl: 0.5, beam: { kind: 'tophat', radius: 6, start_z: -1 }, n: 128, width: 60, out_n: 32 });
    reqs.push({ cmd: 'pop', prescription: pl, wl: 0.633, beam: { kind: 'fiber', mfd_um: 4, start_z: -20 }, n: 64, near: 2 });
    reqs.push({ cmd: 'pop', prescription: { name: 'pop aperture', ambient: C(1), rows: [row(null, 1333.3, C(1), 1), row(null, 0, C(1), null)] }, wl: 0.5, beam: { kind: 'tophat', radius: 4, start_z: -1e-9, width: 20 }, n: 128 });
  }
  // polarization in tolerancing (0.22)
  reqs.push({ cmd: 'tolerance', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 10 }, n: 5, criterion: 'retardance_rms_deg', polarization: lin45,
    tolerances: { coating_frac: 0.02, stress_nm_per_cm: 6, decenter_mm: 0 }, monte_carlo: { trials: 8, seed: 11 } });
  reqs.push({ cmd: 'tolerance', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 1]], radius: 8 }, n: 3, criterion: 'transmission_mean', tolerances: { coating_frac: 0.05, tilt_deg: 0 }, monte_carlo: { trials: 5, distribution: 'normal', seed: 2 } });
  reqs.push({ cmd: 'tolerance', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 1]], radius: 8 }, n: 3, criterion: 'leak_mean', polarization: { jones: [[1, 0], [0, 0]] }, tolerances: { stress_nm_per_cm: 10, coating_frac: 0 }, monte_carlo: { trials: 5, seed: 5 } });
  reqs.push({ cmd: 'seidel', prescription: prism, wl: 0.55, source: { kind: 'collimated', radius: 3 } });
  reqs.push({ cmd: 'field_curves', prescription: cooke, wl: 0.5876, source: aimC(), max_field: 25, steps: 5 });
  // Poincaré sphere for one ray
  reqs.push({ cmd: 'poincare', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]] }), pupil: [0.3, -0.7], steps: 5 });
  reqs.push({ cmd: 'poincare', prescription: fold, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0.5]], radius: 6 }, pupil: [0.5, 0.5], states: [[0, 0, 0], [0.3, 0.4, 0.5], [0, 0, 1]], steps: 4 });
  reqs.push({ cmd: 'poincare', prescription: pancake, wl: 0.55, source: { kind: 'collimated', fields: [[0, 2]], radius: 8 }, pupil: [-0.4, 0.2], steps: 3 });
  reqs.push({ cmd: 'poincare', prescription: prism, wl: 0.55, source: { kind: 'collimated', fields: [[0, 1]], radius: 3 }, states: [[0, 1, 0]], steps: 6 });
  reqs.push({ cmd: 'poincare', prescription: doublet, wl: 0.55, source: { kind: 'point', position: [0, 3, -300], radius: 8 }, pupil: [0, 1], steps: 2 });
  reqs.push({ cmd: 'poincare', prescription: doublet, wl: 0.55, ray: { r: [0, 2, -5], k: [0, -0.05, 1] }, states: [[1, 0, 0]], steps: 2 });
  reqs.push({ cmd: 'poincare', prescription: doublet, wl: 0.55, source: { kind: 'collimated', radius: 5 }, states: [[1, 1, 0]] });
  // Zernike / Pauli–Zernike fits
  reqs.push({ cmd: 'pupil_fit', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 14]] }), n: 15 });
  reqs.push({ cmd: 'pupil_fit', prescription: cooke, wl: 0.5876, source: aimC({ fields: [[0, 10]] }), n: 13, basis: 'standard', terms: 28, remove_wavefront: false });
  reqs.push({ cmd: 'pupil_fit', prescription: fold, wl: 0.55, source: { kind: 'collimated', fields: [[1, 0.5]], radius: 6 }, n: 11, terms: 16 });
  reqs.push({ cmd: 'pupil_fit', prescription: pancake, wl: 0.55, source: { kind: 'collimated', fields: [[0, 2]], radius: 8 }, n: 9, basis: 'standard', terms: 21 });
  reqs.push({ cmd: 'pupil_fit', prescription: para, wl: 0.55, source: { kind: 'collimated', radius: 10 }, n: 5, terms: 37 });
  reqs.push({ cmd: 'pupil_fit', prescription: para, wl: 0.55, source: { kind: 'collimated', radius: 10 }, n: 9, basis: 'zernike' });
  reqs.push({ cmd: 'psf_matrix', prescription: para, wl: 0.55, source: { kind: 'list', rays: [] }, n: 9, m: 32 });
}
// polarization synthesis (0.29): Euler decompositions, state-to-state retarder solutions, achromats, compensators
{
  reqs.push({"cmd": "pol_synth", "mode": "connect", "from": "H", "to": "R", "max_solutions": 4});
  reqs.push({"cmd": "pol_synth", "mode": "connect", "from": [0.3, 0.4, 0.5], "to": {"azimuth_deg": -20, "ellipticity_deg": 10}, "band": [0.5, 0.6], "wl": 0.55});
  reqs.push({"cmd": "pol_synth", "mode": "decompose", "retarder": {"retardance_deg": 120, "azimuth_deg": 10, "ellipticity_deg": 15}, "band": [0.5, 0.6], "wl": 0.55, "max_solutions": 3});
  reqs.push({"cmd": "pol_synth", "mode": "decompose", "jones": [[[0.9, 0.1], [0.2, 0]], [[-0.1, 0.05], [0.8, -0.3]]], "invert": true, "templates": [["QWP", "HWP", "QWP"], [{"type": "linear", "retardance_deg": "free", "axis_deg": 22.5, "min_deg": 0, "max_deg": 300}, "LCVR@67.5", "rotator"]]});
  reqs.push({"cmd": "pol_synth", "mode": "achromat", "target": {"retarder": {"retardance_deg": 180, "azimuth_deg": 0}}, "band": [0.45, 0.65], "wl": 0.55, "plates": 3, "retardance_deg": 180});
  reqs.push({"cmd": "pol_synth", "mode": "achromat", "target": {"retarder": {"retardance_deg": 90, "azimuth_deg": 0}}, "band": [0.45, 0.65], "wl": 0.55, "plates": 3, "retardance_deg": [90, 180, 90], "plate": {"no": {"Constant": {"n": 1.544, "k": 0}}, "ne": {"Constant": {"n": 1.553, "k": 0}}}});
  reqs.push({"cmd": "pol_synth", "mode": "geometric_phase", "states": ["H", "D", "R", "A"]});
  reqs.push({"cmd": "pol_synth", "mode": "compensate", "prescription": {"name": "fold", "ambient": {"Constant": {"n": 1, "k": 0}}, "rows": [{"name": "", "radius": 40, "conic": 0, "asphere": [], "thickness": 5, "material": {"Catalog": {"name": "N-BK7"}}, "semi_diameter": 12, "mirror": false}, {"name": "", "radius": -40, "conic": 0, "asphere": [], "thickness": 30, "material": {"Constant": {"n": 1, "k": 0}}, "semi_diameter": 12, "mirror": false}, {"name": "", "radius": null, "conic": 0, "asphere": [], "thickness": -25, "material": {"Constant": {"n": 1.5, "k": 0}}, "semi_diameter": 18, "coating": {"name": "Ag", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 0.13, "k": 3.3}}}, "thickness": {"Nm": 200}, "label": ""}}]}, "mirror": true, "tilt": [45, 0, 0], "follow": "Fold"}, {"name": "", "radius": null, "conic": 0, "asphere": [], "thickness": 0, "material": {"Constant": {"n": 1, "k": 0}}, "semi_diameter": null, "mirror": false}]}, "wl": 0.633, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 6}, "n": 11, "max_solutions": 2});
  reqs.push({"cmd": "pol_synth", "mode": "compensate", "prescription": {"name": "fold", "ambient": {"Constant": {"n": 1, "k": 0}}, "rows": [{"name": "", "radius": 40, "conic": 0, "asphere": [], "thickness": 5, "material": {"Catalog": {"name": "N-BK7"}}, "semi_diameter": 12, "mirror": false}, {"name": "", "radius": -40, "conic": 0, "asphere": [], "thickness": 30, "material": {"Constant": {"n": 1, "k": 0}}, "semi_diameter": 12, "mirror": false}, {"name": "", "radius": null, "conic": 0, "asphere": [], "thickness": -25, "material": {"Constant": {"n": 1.5, "k": 0}}, "semi_diameter": 18, "coating": {"name": "Ag", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 0.13, "k": 3.3}}}, "thickness": {"Nm": 200}, "label": ""}}]}, "mirror": true, "tilt": [45, 0, 0], "follow": "Fold"}, {"name": "", "radius": null, "conic": 0, "asphere": [], "thickness": 0, "material": {"Constant": {"n": 1, "k": 0}}, "semi_diameter": null, "mirror": false}]}, "wl": 0.633, "source": {"kind": "collimated", "fields": [[0, 0]], "radius": 6}, "n": 11, "max_solutions": 2, "preserve": {"azimuth_deg": 30}, "band": [0.6, 0.66]});
  reqs.push({"cmd": "pol_synth", "mode": "connect", "from": "H", "to": "X"});
  // tolerance (0.31): Monte Carlo of a fixed sequence
  reqs.push({"cmd": "pol_synth", "mode": "tolerance", "sequence": [{"type": "linear", "retardance_deg": 90, "axis_deg": 45}], "from": "H", "to": "R", "trials": 300, "seed": 7});
  reqs.push({"cmd": "pol_synth", "mode": "tolerance", "sequence": [{"type": "linear", "retardance_deg": 90, "axis_deg": 12}, {"type": "linear", "retardance_deg": 180, "axis_deg": 71}, {"type": "rotator", "rotation_deg": 20}], "distribution": "uniform", "axis_tol_deg": 0.3, "retardance_tol_pct": 2, "tolerances": [null, {"axis_deg": 1}], "band": [0.5, 0.6], "wl": 0.55, "band_points": 4, "trials": 200, "seed": 2, "spec_deg": 2});
  reqs.push({"cmd": "pol_synth", "mode": "tolerance", "sequence": [{"type": "linear", "retardance_deg": 90, "axis_deg": 100}, {"type": "linear", "retardance_deg": 180, "axis_deg": 20}], "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10}, "adjust": [1, {"element": 0, "parameter": "retardance"}], "trials": 60, "seed": 4});
  reqs.push({"cmd": "pol_synth", "mode": "tolerance", "sequence": [{"type": "linear", "retardance_deg": 90, "axis_deg": 45}], "target": {"retarder": {"retardance_deg": 90, "azimuth_deg": 40}}, "trials": 50});
  reqs.push({"cmd": "pol_synth", "mode": "tolerance", "sequence": [{"type": "rotator", "rotation_deg": 10}], "adjust": [{"element": 0, "parameter": "retardance"}]});
}

// measured Mueller data (0.31)
{
  const film = { type: 'film', mean_index: 1.52, thickness_um: 60 };
  const tilts = []; for (let k = 0; k < 9; k++) for (const plane of [0, 90]) tilts.push({ wavelength_nm: 550, aoi_deg: -40 + 10 * k, plane_deg: plane });
  reqs.push({ cmd: 'mueller_data', mode: 'simulate', model: film, parameters: [140, 70, 15], points: tilts, noise: 0.002, seed: 9, format: 'csv', title: 'film' });
  const scan = []; for (let k = 0; k < 13; k++) scan.push({ wavelength_nm: 550, aoi_deg: -60 + 10 * k, plane_deg: 90, rotation_deg: 0 });
  reqs.push({ cmd: 'mueller_data', mode: 'simulate', model: film, parameters: [120, -90, 40], points: scan, format: 'csv' });
  const seqm = { type: 'sequence', sequence: [{ type: 'linear', retardance_deg: 'free', axis_deg: 'free' }], wl_nm: 550 };
  const spec = []; for (let k = 0; k < 11; k++) spec.push({ wavelength_nm: 450 + 25 * k });
  reqs.push({ cmd: 'mueller_data', mode: 'simulate', model: seqm, parameters: [97, 33], points: spec, noise: 0.001, seed: 4, format: 'csv' });
  // a fit to points given directly (simulated in JS here; both engines see the same numbers)
  const sim = engine.call({ cmd: 'mueller_data', mode: 'simulate', model: film, parameters: [140, 70, 15], points: tilts, noise: 0.002, seed: 9 });
  const meas = sim.points.map((p) => ({ mueller: p.mueller, wavelength_nm: p.wavelength_nm, aoi_deg: p.aoi_deg, plane_deg: p.plane_deg }));
  reqs.push({ cmd: 'mueller_data', mode: 'fit', model: film, points: meas });
  reqs.push({ cmd: 'mueller_data', mode: 'fit', model: Object.assign({ free: ['R0_nm', 'slow_axis_deg'] }, film), points: meas, elements: 'retarder' });
  const csv = engine.call({ cmd: 'mueller_data', mode: 'simulate', model: film, parameters: [120, -90, 40], points: scan, noise: 0.003, seed: 2, format: 'csv' }).text;
  reqs.push({ cmd: 'mueller_data', mode: 'fit', model: film, text: csv });
  const sp = engine.call({ cmd: 'mueller_data', mode: 'simulate', model: seqm, parameters: [97, 33], points: spec, noise: 0.001, seed: 4, format: 'csv' }).text;
  reqs.push({ cmd: 'mueller_data', mode: 'fit', model: seqm, text: sp });
  reqs.push({ cmd: 'mueller_data', mode: 'fit', model: { type: 'sequence', sequence: ['QWP', { type: 'linear', retardance_deg: 'free', axis_deg: 0 }], dispersion: 'none' }, text: sp });
  // import layouts and options
  reqs.push({ cmd: 'mueller_data', text: 'Title: film\r\nTilt axis (deg): 0\r\nWavelength (nm),Tilt (deg),M11,M12,M13,M14,M21,M22,M23,M24,M31,M32,M33,M34,M41,M42,M43,M44,Retardance (nm)\r\n550,-20,1,0,0,0,0,1,0,0,0,0,0.5,0.866025,0,0,-0.866025,0.5,10\r\n550,20,2,0,0,0,0,2,0,0,0,0,1,1.73205,0,0,-1.73205,1,11\r\nnot data\r\n' });
  reqs.push({ cmd: 'mueller_data', text: '# AxoScan export\n# Wavelength = 0.633 um\nX\tY\tm00\tm01\tm02\tm03\tm10\tm11\tm12\tm13\tm20\tm21\tm22\tm23\tm30\tm31\tm32\tm33\tT\n0\t0\t1\t0.01\t0\t0\t0.01\t0.99\t0.05\t0.02\t0\t-0.05\t0.6\t0.79\t0\t0.03\t-0.79\t0.6\t0.91\n1\t0\t1\t0.02\t0\t0\t0.02\t1.01\t0.05\t0.02\t0\t-0.05\t0.6\t0.79\t0\t0.03\t-0.79\t0.62\t0.9\n', circular_sign: -1, frame_rotation_deg: 10, physical_tol: 0.001 });
  reqs.push({ cmd: 'mueller_data', text: 'Wavelength: 532 nm\nAOI: 10\n1 0 0 0\n0 0.9 0.1 0\n0 -0.1 0.4 0.9\n0 0 -0.9 0.42\n\nwavelength: 600 nm\n1 0 0 0\n0 1 0 0\n0 0 0.2 0.98\n0 0 -0.98 0.2\n1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1\n', transpose: true });
  reqs.push({ cmd: 'mueller_data', text: 'lambda (µm);MM11;MM12;MM13;MM14;MM21;MM22;MM23;MM24;MM31;MM32;MM33;MM34;MM41;MM42;MM43;MM44;sample rotation (rad)\n0.5;1;0;0;0;0;1;0;0;0;0;0;1;0;0;-1;0;0.1\n0.55;1;0;0;0;0;1;0;0;0;0;0.1;0.99;0;0;-0.99;0.1;0.2\n' });
  reqs.push({ cmd: 'mueller_data', text: 'M11,M12\n1,0\n' });
  reqs.push({ cmd: 'mueller_data', text: 'hello\nworld\n' });
  reqs.push({ cmd: 'mueller_data', mode: 'fit', model: { type: 'film', free: ['bogus'] }, points: meas });
  reqs.push({ cmd: 'mueller_data', mode: 'simulate', model: film, parameters: [1, 2], points: tilts });
}

// liquid-crystal cells (0.32)
reqs.push({ cmd: 'lc_cell', preset: 'TN', voltages: [0, 1, 1.5, 2, 3, 5], view: { voltages: [0, 5], aoi_step_deg: 20, azimuth_step_deg: 45 } });
reqs.push({ cmd: 'lc_cell', preset: 'VA', voltages: [5, 0, 2.5], layers: 24, color: false, view: { voltages: [6, 0], max_aoi_deg: 70, aoi_step_deg: 35, azimuth_step_deg: 90, photopic: true } });
reqs.push({ cmd: 'lc_cell', preset: 'STN', cell: { ne: [1.6, 0.009], no: [1.47, 0.004] }, voltages: [0, 2, 2.4], layers: 30 });
reqs.push({ cmd: 'lc_cell', preset: 'ECB', cell: { pretilt_deg: 0, k11: 10, eps_par: 15, eps_perp: 5 }, voltages: [1.2, 0.9], color: false });
reqs.push({ cmd: 'lc_cell', preset: 'XX' });
// polarimeters (0.32)
reqs.push({ cmd: 'polarimeter', type: 'rotating_retarder', n: 4, angles_deg: [-45, 0, 30, 60], retardance_deg: 100, optimize: true, starts: 3 });
reqs.push({ cmd: 'polarimeter', type: 'lcvr', n: 5 });
reqs.push({ cmd: 'polarimeter', type: 'drr', retardance1_deg: 90, retardance2_deg: 90, n: 30 });
reqs.push({ cmd: 'polarimeter', mode: 'simulate', type: 'drr', system: { retardance1_deg: 128.4, retardance2_deg: 125.9, offset1_deg: 1.3, offset2_deg: -0.7, analyzer_deg: 0.4 }, samples: [{ sample: 'air' }, { sample: { polarizer_deg: 0 } }, { sample: { polarizer_deg: 45 } }, { sample: { retarder: { retardance_deg: 90, axis_deg: 30 } } }], noise: 0.001, seed: 8, n: 24 });
reqs.push({ cmd: 'polarimeter', mode: 'simulate', type: 'rotating_retarder', angles_deg: [15.1, 51.7, 128.3, 164.9], samples: [{ sample: { stokes: [1, 0.3, -0.5, 0.4] } }], noise: 0.01, trials: 500, seed: 3 });
{
  const sim = engine.call({ cmd: 'polarimeter', mode: 'simulate', type: 'drr', system: { retardance1_deg: 128.4, retardance2_deg: 125.9, offset1_deg: 1.3, offset2_deg: -0.7, analyzer_deg: 0.4 }, samples: [{ sample: 'air' }, { sample: { polarizer_deg: 0 } }, { sample: { polarizer_deg: 45 } }, { sample: { retarder: { retardance_deg: 90, axis_deg: 30 } } }], noise: 0.001, seed: 8, n: 24 });
  reqs.push({ cmd: 'polarimeter', mode: 'calibrate', type: 'drr', n: 24, data: sim.data });
  reqs.push({ cmd: 'polarimeter', mode: 'measure', type: 'drr', n: 24, note: 'singular: 24 < 25', system: { retardance1_deg: 128.4, retardance2_deg: 125.9, offset1_deg: 1.3, offset2_deg: -0.7, analyzer_deg: 0.4 }, intensities: sim.data[3].intensities });
}
reqs.push({ cmd: 'polarimeter', mode: 'measure', type: 'rotating_retarder', intensities: [0.5, 0.2, 0.3, 0.4] });
reqs.push({ cmd: 'polarimeter', mode: 'measure', type: 'drr', retardance1_deg: 90, retardance2_deg: 90, intensities: engine.call({ cmd: 'polarimeter', mode: 'simulate', type: 'drr', retardance1_deg: 90, retardance2_deg: 90, samples: [{ sample: { retarder: { retardance_deg: 60, axis_deg: 20 } } }] }).data[0].intensities });
reqs.push({ cmd: 'polarimeter', type: 'lcvr', optimize: true, starts: 2 });
// form birefringence (0.32)
reqs.push({ cmd: 'form_birefringence' });
reqs.push({ cmd: 'form_birefringence', ridge: { Catalog: { name: 'N-BK7' } }, fill: 0.62, period_um: 0.25, depth_um: 1.4, model: 'emt2', wavelengths: [0.45, 0.55, 0.65, 0.8] });
reqs.push({ cmd: 'form_birefringence', ridge: 3.4, groove: 1.44, fill: 0.3, period_um: 0.6, depth_um: 0.5, wavelengths: [1.3, 1.55, 2.0], model: 'emt0' });
reqs.push({ cmd: 'form_birefringence', fill: 1.2 });
// Mueller maps (0.32)
{
  const pts = [];
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
    const x = -4 + i, y = -4 + j, r2 = (x * x + y * y) / 16; if (r2 > 1) continue;
    const g = (25 * r2 + 3 * x / 4) * Math.PI / 180, th = Math.atan2(y, x) + 0.2, c2 = Math.cos(2 * th), s2 = Math.sin(2 * th), cg = Math.cos(g), sg = Math.sin(g);
    pts.push({ x, y, wavelength_nm: 633, mueller: [[1, 0.002 * x, 0, 0], [0, c2 * c2 + s2 * s2 * cg, c2 * s2 * (1 - cg), -s2 * sg], [0, c2 * s2 * (1 - cg), s2 * s2 + c2 * c2 * cg, c2 * sg], [0, s2 * sg, -c2 * sg, cg]] });
  }
  reqs.push({ cmd: 'mueller_data', mode: 'map', points: pts, terms: 10 });
  reqs.push({ cmd: 'mueller_data', mode: 'map', points: pts.slice(0, 5), terms: 15, include_points: true });
  reqs.push({ cmd: 'mueller_data', mode: 'map', text: 'X (mm)\tY (mm)\tM11\tM12\tM13\tM14\tM21\tM22\tM23\tM24\tM31\tM32\tM33\tM34\tM41\tM42\tM43\tM44\n0\t0\t1\t0\t0\t0\t0\t1\t0\t0\t0\t0\t0.9\t0.43\t0\t0\t-0.43\t0.9\n1\t0\t1\t0\t0\t0\t0\t1\t0\t0\t0\t0\t0.8\t0.6\t0\t0\t-0.6\t0.8\n0\t1\t1\t0\t0\t0\t0\t1.02\t0\t0\t0\t0\t1\t0\t0\t0\t0\t1\n', terms: 1 });
  reqs.push({ cmd: 'mueller_data', mode: 'map', points: [{ mueller: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] }] });
}
// fit a whole design (0.32)
{
  const row = (r, t, mat, sd) => ({ name: '', radius: r, conic: 0, asphere: [], thickness: t, material: mat, semi_diameter: sd, mirror: false });
  const mirror = Object.assign(row(null, -25, C(1.5), 18), { mirror: true, tilt: [45, 0, 0], follow: 'Fold', coating: { name: 'protected silver', items: [layer(iso(C(1.46)), { Nm: 93 }), layer(iso(C(0.13, 3.3)), { Nm: 200 })] } });
  const p = { name: 'fold', ambient: C(1), rows: [row(null, 30, C(1), 12), mirror, row(null, 0, C(1), null)] };
  const fields = [-6, -2, 0, 3, 7].map((a) => ({ aoi_deg: a, plane_deg: 90, wavelength_nm: 633 }));
  const base = { cmd: 'mueller_data', prescription: p, source: { kind: 'collimated', fields: [[0, 0]], radius: 3 }, wl: 0.633 };
  const path = 'rows/1/coating/items/0/Layer/thickness/Nm';
  reqs.push(Object.assign({ mode: 'simulate_design', points: fields, variables: [{ path }], noise: 0.0005, seed: 6 }, base));
  const sim = engine.call(Object.assign({ mode: 'simulate_design', points: fields, variables: [{ path }], noise: 0.0005, seed: 6 }, base));
  const meas = sim.points.map((q) => ({ mueller: q.mueller, aoi_deg: q.aoi_deg, plane_deg: q.plane_deg, wavelength_nm: q.wavelength_nm }));
  reqs.push(Object.assign({ mode: 'fit_design', points: meas, variables: [{ path, start: 120, label: 'overcoat' }, { path: 'rows/1/tilt/0' }] }, base));
  reqs.push(Object.assign({ mode: 'fit_design', points: meas, variables: [{ path: 'rows/9/thickness' }] }, base));
}
// thermal sweep (0.32)
{
  const bk = cat('N-BK7');
  const sing = { name: 'singlet', ambient: C(1), rows: [row(103.36, 1, bk, 12), row(-103.36, 99.9, C(1), 12), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'thermal_sweep', prescription: sing, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 3, n: 7 }, from_c: -30, to_c: 70, steps: 4 });
  reqs.push({ cmd: 'thermal_sweep', prescription: sing, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 0]], radius: 8, n: 5 }, temperatures: [0, 20, 45], mount_cte: 4.4e-6, pupil_n: 5,
    mount_stress: [{ row: 0, nm_per_cm_per_k: 0.2 }], gradient: [{ row: 0, k_per_k: 0.05 }] });
  reqs.push({ cmd: 'thermal_sweep', prescription: fold, wl: 0.633, source: { kind: 'collimated', fields: [[0, 0]], radius: 4, n: 5 }, temperatures: [-10, 20, 50], polarization: true, pupil_n: 5 });
  reqs.push({ cmd: 'thermal_sweep', prescription: sing, temperatures: [] });
  reqs.push({ cmd: 'thermal_sweep', prescription: sing, temperatures: [20], mount_stress: [{ row: 9, nm_per_cm_per_k: 1 }] });
}
// laser ghost focus (0.32)
{
  const bk = cat('N-BK7');
  const pcx = { name: 'pcx', ambient: C(1), rows: [row(null, 8, bk, 8), row(-10, 20, C(1), 8), row(null, 0, C(1), null)] };
  const dbl = { name: 'doublet', ambient: C(1), rows: [row(61.7, 6, bk, 12, { coating: ar }), row(-44.2, 2.5, cat('N-SF11'), 12), row(-128.5, 95, C(1), 12), row(null, 0, C(1), null)] };
  reqs.push({ cmd: 'ghost_focus', prescription: pcx, beam: { radius_mm: 0.5 }, laser: { energy_j: 0.01, lidt: 10 } });
  reqs.push({ cmd: 'ghost_focus', prescription: dbl, wl: 0.532, beam: { radius_mm: 3, m2: 1.3, waist_z: -200 }, laser: { power_w: 5, lidt: 1e6 }, reflectance: [null, null, null, 0.02] });
  reqs.push({ cmd: 'ghost_focus', prescription: dbl, beam: { radius_mm: 2 }, reflectance: { default: 0.002 } });
  reqs.push({ cmd: 'ghost_focus', prescription: fold });
  reqs.push({ cmd: 'ghost_focus', prescription: pcx, beam: { radius_mm: -1 } });
}
// metrics, requirements and comparison (0.32)
{
  const bk = cat('N-BK7');
  const pcx = { name: 'pcx', ambient: C(1), rows: [row(51.68, 4, bk, 10), row(null, 96, C(1), 10), row(null, 0, C(1), null)] };
  const pcx2 = JSON.parse(JSON.stringify(pcx)); pcx2.rows[0].thickness = 4.5; pcx2.rows[1].coating = ar; pcx2.name = 'pcx b';
  const src = { kind: 'collimated', fields: [[0, 0], [0, 5]], radius: 5, n: 7 };
  const rq = [{ metric: 'f_number', op: '<=', value: 10.5 }, { metric: 'efl_mm', min: 99, max: 101.5 }, { metric: 'rms_spot_um', op: '<', value: 1, label: 'Sharp' }, { metric: 'distortion_pct', op: '=', value: 0, tol: 0.5 }, { metric: 'strehl', op: '>=', value: 0.8 }];
  reqs.push({ cmd: 'metrics', prescription: pcx, wl: 0.5876, source: src, requirements: rq });
  reqs.push({ cmd: 'metrics', prescription: fold, wl: 0.633, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 6, n: 5 }, polarization: true, pupil_n: 7 });
  reqs.push({ cmd: 'compare', a: pcx, b: pcx2, wl: 0.5876, source: src, requirements: rq, wavefront: false });
  reqs.push({ cmd: 'metrics', prescription: pcx, requirements: [{ metric: 'nope', value: 1 }] });
  reqs.push({ cmd: 'metrics', prescription: pcx, requirements: [{ metric: 'efl_mm', op: '~', value: 1 }] });
}
{
  // design-feedback fixes: field selection, metrics in a medium, mtf sizes, drawing to the image, STEP aspheres,
  // ghost descriptions, user thermal data, arrays / pass-through screens / matte absorbers / far-field axis
  const seq = {"prescription": {"name": "Optical Sequin hogel v1", "ambient": {"Catalog": {"name": "AIR"}}, "rows": [{"name": "L1 front (stop, black-matrix aperture)", "radius": 0.65, "conic": -0.5, "asphere": [0.0, 0.0], "thickness": 0.45, "material": {"Sellmeier": {"b": [1.1819], "c": [0.011313]}}, "semi_diameter": 0.5, "aperture": {"Circular": {"radius": 0.42}}, "coating": {"name": "AR4-polymer (air side)", "items": [{"Layer": {"medium": {"Iso": {"Catalog": {"name": "SIO2"}}}, "thickness": {"Nm": 92.0}, "label": "L1"}}, {"Layer": {"medium": {"Iso": {"Constant": {"n": 2.1, "k": 0.0}}}, "thickness": {"Nm": 112.0}, "label": "H1"}}, {"Layer": {"medium": {"Iso": {"Catalog": {"name": "SIO2"}}}, "thickness": {"Nm": 30.0}, "label": "L2"}}, {"Layer": {"medium": {"Iso": {"Constant": {"n": 2.1, "k": 0.0}}}, "thickness": {"Nm": 14.0}, "label": "H2"}}]}}, {"name": "L1 back", "radius": -1.5, "conic": 0.0, "asphere": [0.0, 0.0], "thickness": 0.72, "material": {"Catalog": {"name": "AIR"}}, "semi_diameter": 0.5, "aperture": {"Rectangular": {"half_x": 0.5, "half_y": 0.5}}, "coating": {"name": "AR4-polymer (substrate side)", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 2.1, "k": 0.0}}}, "thickness": {"Nm": 14.0}, "label": "H2"}}, {"Layer": {"medium": {"Iso": {"Catalog": {"name": "SIO2"}}}, "thickness": {"Nm": 30.0}, "label": "L2"}}, {"Layer": {"medium": {"Iso": {"Constant": {"n": 2.1, "k": 0.0}}}, "thickness": {"Nm": 112.0}, "label": "H1"}}, {"Layer": {"medium": {"Iso": {"Catalog": {"name": "SIO2"}}}, "thickness": {"Nm": 92.0}, "label": "L1"}}]}}, {"name": "Encapsulant top", "radius": null, "thickness": 0.05, "material": {"Constant": {"n": 1.41, "k": 0.0}}, "semi_diameter": 0.6}, {"name": "Emitter plane (micro-LED)", "radius": null, "thickness": 0.0, "material": {"Constant": {"n": 1.41, "k": 0.0}}}], "stop": 0}, "wl": 0.53, "wavelengths": [0.46, 0.53, 0.62], "source": {"kind": "collimated", "radius": 0.42, "fields": [[0, 0], [0, 12.5], [0, 25], [17.7, 17.7], [25, 25]], "pattern": "grid", "n": 9, "aim": "stop"}};
  reqs.push({ cmd: 'jones_pupil', ...seq, n: 9, field_index: 1 });
  reqs.push({ cmd: 'jones_pupil', ...seq, n: 9, field: [0, 12.5] });
  // exit pupil from nearly parallel chief rays: used to lose ~8 digits to cancellation (2e-6 apart at 5° and 25°)
  reqs.push({ cmd: 'jones_pupil', ...seq, n: 9, field: [0, 5] });
  reqs.push({ cmd: 'jones_pupil', ...seq, n: 9, field: [0, 25] });
  reqs.push({ cmd: 'metrics', ...seq, polarization: { stokes: [1, 0, 0, 0] }, pupil_n: 7 });
  reqs.push({ cmd: 'first_order', ...seq });
  reqs.push({ cmd: 'mtf', ...seq, n: 16, m: 40, nu_steps: 30, nu_max: 200 });
  reqs.push({ cmd: 'drawing', ...seq });
  reqs.push({ cmd: 'cad_export', format: 'step', ...seq });
  reqs.push({ cmd: 'ghosts', ...seq, source: { ...seq.source, fields: [[0, 0]] } });
  reqs.push({ cmd: 'thermal_sweep', ...seq, prescription: {"name": "Optical Sequin hogel v1", "ambient": {"Catalog": {"name": "AIR"}}, "rows": [{"name": "L1 front (stop, black-matrix aperture)", "radius": 0.65, "conic": -0.5, "asphere": [0.0, 0.0], "thickness": 0.45, "material": {"Thermal": {"base": {"Sellmeier": {"b": [1.1819], "c": [0.011313]}}, "data": {"dn_dt": -0.00011, "cte": 6.5e-05}}}, "semi_diameter": 0.5, "aperture": {"Circular": {"radius": 0.42}}, "coating": {"name": "AR4-polymer (air side)", "items": [{"Layer": {"medium": {"Iso": {"Catalog": {"name": "SIO2"}}}, "thickness": {"Nm": 92.0}, "label": "L1"}}, {"Layer": {"medium": {"Iso": {"Constant": {"n": 2.1, "k": 0.0}}}, "thickness": {"Nm": 112.0}, "label": "H1"}}, {"Layer": {"medium": {"Iso": {"Catalog": {"name": "SIO2"}}}, "thickness": {"Nm": 30.0}, "label": "L2"}}, {"Layer": {"medium": {"Iso": {"Constant": {"n": 2.1, "k": 0.0}}}, "thickness": {"Nm": 14.0}, "label": "H2"}}]}}, {"name": "L1 back", "radius": -1.5, "conic": 0.0, "asphere": [0.0, 0.0], "thickness": 0.72, "material": {"Catalog": {"name": "AIR"}}, "semi_diameter": 0.5, "aperture": {"Rectangular": {"half_x": 0.5, "half_y": 0.5}}, "coating": {"name": "AR4-polymer (substrate side)", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 2.1, "k": 0.0}}}, "thickness": {"Nm": 14.0}, "label": "H2"}}, {"Layer": {"medium": {"Iso": {"Catalog": {"name": "SIO2"}}}, "thickness": {"Nm": 30.0}, "label": "L2"}}, {"Layer": {"medium": {"Iso": {"Constant": {"n": 2.1, "k": 0.0}}}, "thickness": {"Nm": 112.0}, "label": "H1"}}, {"Layer": {"medium": {"Iso": {"Catalog": {"name": "SIO2"}}}, "thickness": {"Nm": 92.0}, "label": "L1"}}]}}, {"name": "Encapsulant top", "radius": null, "thickness": 0.05, "material": {"Constant": {"n": 1.41, "k": 0.0}}, "semi_diameter": 0.6}, {"name": "Emitter plane (micro-LED)", "radius": null, "thickness": 0.0, "material": {"Constant": {"n": 1.41, "k": 0.0}}}], "stop": 0}, from_c: -20, to_c: 60, steps: 3, mount_cte: 2.3e-5 });
  const nscArr = {"cmd": "nsc_trace", "prescription": {"name": "array test", "ambient": {"Catalog": {"name": "AIR"}}, "rows": [{"name": "lens front", "radius": 0.65, "thickness": 0.0, "material": {"Sellmeier": {"b": [1.1819], "c": [0.011313]}}, "nonsequential": true, "global": {"origin": [0, 0, 0.0], "tilt": [0, 0, 0]}, "aperture": {"Rectangular": {"half_x": 0.5, "half_y": 0.5}}, "array": {"nx": 3, "ny": 3, "pitch": [1.0, 1.0], "rows": 2}, "conic": -0.5, "asphere": [0.3, -0.2]}, {"name": "lens back", "radius": null, "thickness": 0.0, "material": {"Catalog": {"name": "AIR"}}, "nonsequential": true, "global": {"origin": [0, 0, 0.45], "tilt": [0, 0, 0]}, "aperture": {"Rectangular": {"half_x": 0.5, "half_y": 0.5}}, "front_medium_of": 0}, {"name": "screen", "radius": null, "thickness": 0.0, "material": {"Catalog": {"name": "AIR"}}, "nonsequential": true, "global": {"origin": [0, 0, 1.0], "tilt": [0, 0, 0]}, "aperture": {"Rectangular": {"half_x": 3.0, "half_y": 3.0}}, "surface_mode": "pass"}, {"name": "black wall", "radius": null, "thickness": 0.0, "material": {"Catalog": {"name": "AIR"}}, "nonsequential": true, "global": {"origin": [0, 0, 3.0], "tilt": [0, 0, 0]}, "aperture": {"Rectangular": {"half_x": 3.0, "half_y": 3.0}}, "surface_mode": "absorb", "scatter": {"model": "lambertian", "tis": 0.05}}, {"name": "image", "radius": null, "thickness": 0.0, "material": {"Catalog": {"name": "AIR"}}, "nonsequential": true, "global": {"origin": [0, 0, 10], "tilt": [0, 0, 0]}, "aperture": {"Rectangular": {"half_x": 5, "half_y": 5}}}]}, "wl": 0.53, "seed": 3, "paths": 5, "sources": [{"kind": "collimated", "radius": 1.5, "position": [0, 0, -1], "direction": [0, 0, 1], "rays": 3000}], "detectors": [{"row": 18, "pass": true, "nx": 16}, {"row": 20, "nx": 8}], "far_field": {"nx": 16, "ny": 16, "max_deg": 60, "axis": [0, 0, -1]}};
  reqs.push(nscArr);
  reqs.push({ cmd: 'expand_arrays', prescription: nscArr.prescription });
}
reqs.push({ cmd: 'parse_rii', name: 'Al', yaml: rii });
reqs.push({ cmd: 'parse_rii', name: 'N-BK7', yaml: riiBk7 });
reqs.push({ cmd: 'catalog' });

// refusals: both engines must give the same message
{
  const L = (n, nm) => ({ Layer: { medium: { Iso: C(n) }, thickness: { Nm: nm }, label: '' } });
  reqs.push({ cmd: 'coating_scan', coating: { name: 'too many', items: [{ Repeat: { times: 1000, items: [{ Repeat: { times: 1000, items: [L(2, 50)] } }] } }] }, n_in: C(1), n_out: C(1.5), scan: 'wavelength', from: 0.5, to: 0.6, steps: 3 });
  reqs.push({ cmd: 'form_birefringence', ridge: C(1.5), groove: C(1), fill: 0.5, period_um: 0.2, depth_um: 1, wavelengths: [] });
  const g0 = { name: 'grating period 0', ambient: C(1), rows: [{ name: '', radius: null, thickness: 10, material: C(1), semi_diameter: 10, grating: { period_um: 0, model: 'ideal', order: 1 } }, { name: '', radius: null, thickness: 0, material: C(1), semi_diameter: null }] };
  reqs.push({ cmd: 'trace', prescription: g0, wl: 0.55, source: { kind: 'collimated', radius: 2, fields: [[0, 0]], pattern: 'fan_y', n: 3 } });
}
// specs over every wavelength, MTF requirements, lone limits
{
  const src = { kind: 'collimated', fields: [[0, 0], [0, 3]], radius: 9, n: 7 }, W = [0.5876, 0.4861, 0.6563];
  const rq = [{ metric: 'mtf', nu: 20, min: 0.3 }, { metric: 'mtf', op: '>', value: 0.2 }, { metric: 'strehl_worst', max: 0.9 }, { metric: 'wavefront_rms_worst_waves', op: '<', value: 0.2 }, { metric: 'max_rms_spot_um', max: 40, label: 'Sharp' }];
  reqs.push({ cmd: 'metrics', prescription: doublet, wl: 0.5876, wavelengths: W, source: src, requirements: rq, mtf_nu: 10, weights: [2, 1, 1] });
  reqs.push({ cmd: 'metrics', prescription: doublet, wl: 0.5876, wavelengths: W, source: src, monochromatic: true });
  reqs.push({ cmd: 'metrics', prescription: doublet, wl: 0.5876, wavelengths: W, source: { kind: 'point', points: [[0, 0, -400], [0, 8, -400]], radius: 9, n: 7 }, polarization: true, pupil_n: 7 });
  reqs.push({ cmd: 'metrics', prescription: doublet, wl: 0.5876, source: src, requirements: [{ metric: 'mtf', min: 0.3 }] });
  reqs.push({ cmd: 'metrics', prescription: doublet, wl: 0.5876, source: src, requirements: [{ metric: 'mtf', nu: -1, min: 0.3 }] });
  reqs.push({ cmd: 'compare', a: doublet, b: Object.assign({}, doublet, { stop: 1, ambient: C(1) }), wl: 0.5876, source: src, wavefront: false });
  // tolerancing: whole elements, image-quality criteria, per-row tolerances, and what is refused
  const tq = (o) => Object.assign({ cmd: 'tolerance', prescription: doublet, wl: 0.5876, wavelengths: W, source: { kind: 'collimated', fields: [[0, 0], [0, 2]], radius: 9 }, n: 5, monte_carlo: { trials: 6, seed: 3 } }, o);
  const osrc0 = { kind: 'collimated', fields: [[0, 0], [0, 10]], radius: 4 };
  const off = { radius_frac: 0, thickness_mm: 0, decenter_mm: 0, tilt_deg: 0, index: 0 };
  reqs.push(tq({ tolerances: { element_decenter_mm: 0.05, element_tilt_deg: 0.1 } }));
  reqs.push(tq({ prescription: cooke, source: osrc0, criterion: 'rms_spot_worst_um', tolerances: Object.assign({}, off, { element_decenter_mm: 0.02, element_tilt_deg: 0.05 }), per_row: [{ row: 0, kind: 'radius', tol: 0.002 }, { row: 2, kind: 'element_tilt_x', tol: 0 }], monte_carlo: { trials: 5, distribution: 'normal' } }));
  reqs.push(tq({ criterion: 'wavefront_rms_worst_waves', tolerances: Object.assign({}, off, { element_tilt_deg: 0.1, decenter_mm: 0.02 }) }));
  reqs.push(tq({ criterion: 'mtf', mtf_nu: 20, pupil_n: 9, tolerances: Object.assign({}, off, { element_decenter_mm: 0.05, radius_frac: 0.005 }), monte_carlo: { trials: 2 } }));
  reqs.push(tq({ cmd: 'tolerance_cost', criterion: 'mtf', mtf_nu: 400, pupil_n: 9, budget: 0.05, tolerances: Object.assign({}, off, { radius_frac: 0.005 }), monte_carlo: { trials: 3 } }));
  reqs.push(tq({ cmd: 'tolerance_cost', criterion: 'transmission_mean', budget: 0.001, per_row: [{ row: 0, kind: 'tilt_x', tol: 0 }] }));
  reqs.push(tq({ tolerances: { thicknes_mm: 0.1 } }), tq({ tolerances: { index: -1 } }), tq({ tolerances: { index: 'x' } }), tq({ compensator: 'refocus' }), tq({ monte_carlo: { trials: 3, distribution: 'gauss' } }), tq({ monte_carlo: { trails: 3 } }),
    tq({ monte_carlo: { trials: 2.5 } }), tq({ criterion: 'mtf' }), tq({ criterion: 'rms' }), tq({ per_row: [{ row: 0, kind: 'radus', tol: 0.1 }] }), tq({ per_row: [{ row: 2, kind: 'index', tol: 0.1 }] }), tq({ per_row: [{ row: 9, kind: 'radius', tol: 0.1 }] }), tq({ per_row: [{ row: 0, kind: 'radius' }] }), tq({ per_row: {} }));
  // misspelled fields are named in the warnings
  reqs.push({ cmd: 'spots', prescription: Object.assign({ sotp: 1 }, doublet, { rows: doublet.rows.map((r, i) => (i ? r : Object.assign({ semi_diamter: 4 }, r))) }), wl: 0.5876, wavelenghts: W, source: Object.assign({ patern: 'grid', whatever: 1 }, src), _mine: 1 });
  // optimizer: thickness limits, field and wavelength weights, higher asphere terms, the x section of a biconic
  const osrc = { kind: 'collimated', fields: [[0, 0], [0, 10], [0, 18]], radius: 5, n: 7 }, ops = { spot_weight: 1, efl: { value: 50, weight: 50 } };
  const gv = [0, 1, 2, 3, 5, 6].flatMap((r) => [{ row: r, param: 'curvature' }, { row: r, param: 'thickness' }]);
  const lim = { min_center_glass: { value: 1.5, weight: 100 }, min_edge_glass: { value: 1, weight: 100 }, min_center_air: { value: 0.5, weight: 100 }, min_edge_air: { value: 0.3, weight: 100 } };
  reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.5876, wavelengths: W, source: osrc, variables: gv, max_iter: 2, operands: Object.assign({}, ops, lim, { field_weights: [1, 2, 0.5], wavelength_weights: [2, 1, 1] }) });
  reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.5876, source: osrc, variables: gv, max_iter: 0, operands: Object.assign({}, ops, { min_center_glass: { value: 3, weight: 1 }, min_edge_air: { value: 6, weight: 1 } }) });
  reqs.push({ cmd: 'optimize', prescription: cass, wl: 0.633, source: { kind: 'collimated', fields: [[0, 0]], radius: 25, n: 7 }, variables: [{ row: 0, param: 'conic' }], max_iter: 1, operands: { spot_weight: 1, min_center_air: { value: 70, weight: 1 }, min_edge_air: { value: 70, weight: 1 } } });
  reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.5876, source: osrc, variables: gv, operands: { field_weights: [1, 2] } });
  reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.5876, source: osrc, variables: gv, operands: { wavelength_weights: [0] } });
  reqs.push({ cmd: 'optimize', prescription: asphere, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 9, n: 9 }, variables: [{ row: 0, param: 'a10' }], max_iter: 1 });
  reqs.push({ cmd: 'optimize', prescription: cyl, wl: 0.55, source: { kind: 'collimated', fields: [[0, 0]], radius: 6, n: 9 }, variables: [{ row: 1, param: 'curvature_x' }, { row: 1, param: 'conic_x' }], max_iter: 2, operands: { spot_weight: 1, min_edge_glass: { value: 7, weight: 1 } } });
  reqs.push({ cmd: 'optimize', prescription: cyl, wl: 0.55, source: osrc, variables: [{ row: 1, param: 'a10' }] });
  reqs.push({ cmd: 'optimize', prescription: cooke, wl: 0.55, source: osrc, variables: [{ row: 1, param: 'curvature_x' }] });
}
reqs.push({ cmd: 'mtf', prescription: doublet, wl: 0.5876, source: { kind: 'collimated', fields: [[0, 1]], radius: 6 }, n: 11, m: 32, nu_max: 40, nu_steps: 4, encircled: false });
// a report whose tolerance criterion falls when the lens gets worse: it quotes the 10 % value
reqs.push({ cmd: 'report', prescription: doublet, wl: 0.5876, wavelengths: [0.5876], source: { kind: 'collimated', fields: [[0, 0]], radius: 5, pattern: 'fan_y', n: 5, aim: 'first' }, sections: ['tolerance'], date: '2025-01-01', tolerance: { n: 5, criterion: 'mtf', mtf_nu: 20, tolerances: { decenter_mm: 0.05 }, monte_carlo: { trials: 6, seed: 3 } } });
// SHARD=2/4 runs the second quarter of the requests (four at once take a third of the time), LAST=20 the last twenty
const [shard, shards] = (process.env.SHARD || '1/1').split('/').map(Number), last = +(process.env.LAST || reqs.length);
{ const all = reqs.splice(0); all.forEach((r, i) => { if (i % shards === shard - 1 && i >= all.length - last) reqs.push(r); }); }
if (process.argv.includes('--write') && (shards > 1 || process.env.LAST)) { console.error('--write needs every request: leave out SHARD and LAST'); process.exit(2); }
// PT_BIN: another build of the command-line tool to compare with
const PT = process.env.PT_BIN || fileURLToPath(new URL('../target/release/pt' + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));
const input = reqs.map((r) => JSON.stringify(r)).join('\n') + '\n';
if (process.env.DUMP_REQS) { writeFileSync(process.env.DUMP_REQS, JSON.stringify(reqs)); console.log('wrote', reqs.length, 'requests to', process.env.DUMP_REQS); process.exit(0); }
const rust = execFileSync(PT, ['api'], { input, maxBuffer: 1 << 28 }).toString().trim().split('\n').map((l) => JSON.parse(l));
// materials parsed by each engine must also evaluate identically
const iParsed = reqs.findIndex((r) => r.cmd === 'parse_rii' && r.name === 'N-BK7');
if (iParsed >= 0) reqs.push({ cmd: 'material', material: rust[iParsed], from: 0.2, to: 2.0, steps: 30 });
if (iParsed >= 0) rust.push(JSON.parse(execFileSync(PT, ['api'], { input: JSON.stringify(reqs[reqs.length - 1]) + '\n' }).toString()));

function diff(a, b, path, st) {
  if (/^trace_batch\.(stream|phases)\./.test(path)) return; // how the trace was cut to the memory, and its timings
  if (typeof a === 'number' && typeof b === 'number') {
    if (/^trace_batch\.(ms|ms_rays|rays_per_s|check\.ms_reference)$/.test(path)) return; // timings
    let d = Math.abs(a - b) / (1 + Math.abs(a));
    // axis angles of a small diattenuation or retardance are ill-conditioned (round-off ÷ magnitude): compared at 1e-6°
    if (/\.(d|fast)_(orient|ellip)_deg$|\.linear_axis_deg$/.test(path)) d *= 1e-2;
    if (!(d <= st.max)) { st.max = d; st.where = path; }
    return;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { if (a !== b) st.mismatch.push(path + ': ' + JSON.stringify(a) + ' vs ' + JSON.stringify(b)); return; }
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) st.mismatch.push(path + ': key count ' + ka.length + ' vs ' + kb.length);
  for (const k of ka) { if (!(k in b)) { st.mismatch.push(path + '.' + k + ' missing in js'); continue; } diff(a[k], b[k], path + '.' + k, st); }
}
let worst = 0, worstOpt = 0, fail = 0;
// The optimizer (and pol_synth's solver, the LC relaxation, the calibrations) differentiates by finite differences
// or iterates to a tolerance, which turns the engines' ~1e-12 differences into ~1e-6 differences; compare at 1e-4.
// The same rule is stored with every on-device case (field "tol"), so the Verify tab applies it too.
// null_test: the phase polynomial's high coefficients come from a 6–8 term fit and agree to ~1e-8 (the traced residual to rounding)
const isLoose = (r) => r.cmd === 'pol_synth' || r.cmd === 'null_test' || (r.cmd === 'mueller_data' && r.mode === 'fit_design') || r.cmd === 'lc_cell' || (r.cmd === 'polarimeter' && (r.optimize || r.mode === 'calibrate')) || (r.cmd === 'mueller_data' && r.mode === 'fit') || r.cmd === 'optimize' || r.cmd === 'coating_optimize' || r.cmd === 'global_optimize' || r.cmd === 'pulse' || r.cmd === 'stock_match' || (r.cmd === 'design_start' && r.optimize !== false) || (r.cmd === 'tolerance_cost' && r.compensators) || (r.cmd === 'tolerance' && Array.isArray(r.compensators) && r.compensators.length > 0);
const t0 = Date.now();
reqs.forEach((r, i) => {
  const js = JSON.parse(JSON.stringify(engine.call(r)));
  if (process.env.SHOW && r.cmd === process.env.SHOW) console.log('SHOW #' + i, JSON.stringify(js).slice(0, +(process.env.SHOWN || 700)));
  const st = { max: 0, where: '', mismatch: [] };
  diff(rust[i], js, r.cmd, st);
  const loose = isLoose(r);
  // The freeform-lens optimization (Zernike and Q-con terms by finite differences) is the most sensitive to the
  // last bits of the system maths library: 4e-5 on one Linux machine, 3e-4 on GitHub's runners. Compared at 1e-3.
  const tol = (r.cmd === 'optimize' && r.prescription && r.prescription.name === 'freeform lens') ? 1e-3 : loose ? 1e-4 : 1e-8;
  if (process.env.NEAR && st.max > +process.env.NEAR) console.log("NEAR #" + i, r.cmd, r.prescription ? r.prescription.name : "", st.max.toExponential(2), st.where);
  const ok = st.mismatch.length === 0 && st.max < tol;
  if (!ok) { fail++; if (process.env.DUMP) writeFileSync('/tmp/fail_' + i + '.json', JSON.stringify(r)); console.log('FAIL #' + i, r.cmd, r.prescription ? r.prescription.name : (r.coating ? r.coating.name : ''), 'max', st.max.toExponential(2), st.where, st.mismatch.slice(0, 4)); }
  if (!loose) worst = Math.max(worst, st.max); else worstOpt = Math.max(worstOpt, st.max);
});
console.log(`${reqs.length - fail}/${reqs.length} requests agree; worst relative deviation ${worst.toExponential(2)} (optimizer outputs: ${worstOpt.toExponential(2)}, compared at 1e-4); js time ${Date.now() - t0} ms`);
if (process.argv.includes('--write')) {
  // compact on-device subset: skip bulky layout/trace bodies
  const keep = reqs.map((r, i) => [r, rust[i]]).filter(([r]) => ['inspect', 'first_order', 'coating_scan', 'coating_optimize', 'image_sim', 'parse_agf'].includes(r.cmd) || (r.cmd === 'ghosts' && r.prescription.name !== 'pancake') || (r.cmd === 'trace' && r.source) || (r.cmd === 'ray_table' && !r.max_rows) || (r.surface !== undefined && r.cmd !== 'ray_table') || r.cmd === 'stop_info' || (r.cmd === 'spots' && r.prescription.name !== 'Cooke triplet') || (r.cmd === 'optimize' && ['singlet', 'two-group zoom'].includes(r.prescription.name)) || (['jones_pupil', 'psf_matrix'].includes(r.cmd) && r.prescription.name === 'paraboloid' && r.source.kind === 'collimated' && r.source.fields) || (r.cmd === 'pupil_fit' && r.prescription.name !== 'paraboloid') || r.cmd === 'mueller_decompose' || r.cmd === 'poincare' || r.cmd === 'birefringence' || ['fans', 'seidel', 'nodal_aberrations', 'null_test', 'field_curves', 'import_zmx', 'tolerance', 'drawing', 'gaussian_beam', 'nsc_trace', 'coating_field', 'report', 'colour', 'coating_colour', 'eye_rows', 'eyebox', 'parse_ies', 'parse_ldt', 'parse_rays', 'illum_design', 'pulse', 'partial_coherence', 'sensor', 'fit_deformation', 'stop_analysis', 'tolerance_cost', 'stock_match', 'design_start', 'design_review', 'rii_page', 'pol_synth', 'mueller_data', 'lc_cell', 'polarimeter', 'form_birefringence', 'thermal_sweep', 'ghost_focus', 'metrics', 'compare'].includes(r.cmd) || (r.cmd === 'material' && r.material.RiiDb) || (r.cmd === 'rii_catalog' && r.query) || (r.cmd === 'mtf' && r.prescription.name !== 'Cooke triplet') || (r.cmd === 'split' && ['plate', 'glan-taylor', 'wollaston', 'concave grating (ghosts)'].includes(r.prescription.name)) || (r.prescription && /^depol/.test(r.prescription.name) && r.cmd !== 'psf_matrix') || (r.cmd === 'pupil_decompose' && r.prescription.name !== 'Cooke triplet'));
  writeFileSync(new URL('./conformance_cases.json', import.meta.url), JSON.stringify(keep.map(([req, expect]) => ({ req, expect, tol: isLoose(req) ? 1e-4 : 1e-8 }))));
  console.log('wrote', keep.length, 'cases');
}
process.exit(fail ? 1 : 0);
