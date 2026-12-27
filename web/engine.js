/* Polartrace engine — JavaScript port of the Rust crates pt-core / pt-api.
 *
 * Exists so the UI runs in any browser (including Android tablets) without a
 * WebAssembly build. It implements the same JSON API as `pt_api::call` and is
 * checked against the Rust engine by web/conformance.mjs. When a WebAssembly
 * build of pt-api is embedded, the UI uses that instead.
 *
 * Conventions are identical to the Rust code: exp[i(k·r − ωt)], N = n + iκ,
 * ŝ = k̂×η/|k̂×η|, p̂ = k̂×ŝ, complex numbers are [re, im].
 */
(function (root) {
  'use strict';
  // The release version has one home, Cargo.toml: web/build.py writes it over the placeholder, and Node reads it from there.
  const VERSION = ((v) => (v[0] !== '@' ? v : typeof require === 'function' ? /^version = "([^"]+)"/m.exec(require('fs').readFileSync(__dirname + '/../Cargo.toml', 'utf8'))[1] : 'dev'))('@VERSION@');
  // ───────── complex scalars ─────────
  const c = (re, im = 0) => [re, im];
  const ZERO = [0, 0], ONE = [1, 0], I = [0, 1];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  const sc = (a, s) => [a[0] * s, a[1] * s];
  const neg = (a) => [-a[0], -a[1]];
  const conj = (a) => [a[0], -a[1]];
  const abs2 = (a) => a[0] * a[0] + a[1] * a[1];
  const abs = (a) => Math.hypot(a[0], a[1]);
  const div = (a, b) => { const d = abs2(b); return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
  const csqrt = (z) => {
    const r = abs(z);
    if (r === 0) return [0, 0];
    const re = Math.sqrt((r + Math.abs(z[0])) / 2), im = z[1] / (2 * re);
    return z[0] >= 0 ? [re, im] : [Math.abs(im), z[1] >= 0 ? re : -re];
  };
  const cexp = (z) => { const e = Math.exp(z[0]); return [e * Math.cos(z[1]), e * Math.sin(z[1])]; };
  const sqrtForward = (z) => {
    let s = csqrt(z);
    if (s[1] < 0 || (Math.abs(s[1]) <= 1e-14 * Math.max(abs(s), 1e-300) && s[0] < 0)) s = neg(s);
    return s;
  };
  // sqrtForward with |q| floored at 1e-12 (grazing incidence, critical angles): see math.rs q_floor
  const qFloor = (z) => { const s = sqrtForward(z); return Math.hypot(s[0], s[1]) < 1e-12 ? [1e-12, 0] : s; };

  // ───────── real 3-vectors / 3×3 ─────────
  const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vsc = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.sqrt(dot(a, a));
  const unit = (a) => vsc(a, 1 / norm(a));
  const anyPerp = (v) => unit(cross(v, Math.abs(v[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  // 3 × 3 products written out (the hottest functions in a trace); same operation order as the generic form
  const m3row = (r, b) => [r[0] * b[0][0] + r[1] * b[1][0] + r[2] * b[2][0], r[0] * b[0][1] + r[1] * b[1][1] + r[2] * b[2][1], r[0] * b[0][2] + r[1] * b[1][2] + r[2] * b[2][2]];
  const m3mul = (a, b) => [m3row(a[0], b), m3row(a[1], b), m3row(a[2], b)];
  const m3T = (a) => [[a[0][0], a[1][0], a[2][0]], [a[0][1], a[1][1], a[2][1]], [a[0][2], a[1][2], a[2][2]]];
  const rotZ = (a) => { const s = Math.sin(a), k = Math.cos(a); return [[k, -s, 0], [s, k, 0], [0, 0, 1]]; };
  const rotX = (a) => { const s = Math.sin(a), k = Math.cos(a); return [[1, 0, 0], [0, k, -s], [0, s, k]]; };
  const m3v = (m, v) => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
  const M3I = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const rotY = (a) => { const s = Math.sin(a), k = Math.cos(a); return [[k, 0, s], [0, 1, 0], [-s, 0, k]]; };

  // ───────── complex 3-vectors, 2×2 and 3×3 ─────────
  const ccross = (a, b) => [sub(mul(a[1], b[2]), mul(a[2], b[1])), sub(mul(a[2], b[0]), mul(a[0], b[2])), sub(mul(a[0], b[1]), mul(a[1], b[0]))];
  const cv = (v) => v.map((x) => [x, 0]);
  const hnorm = (v) => Math.sqrt(abs2(v[0]) + abs2(v[1]) + abs2(v[2]));
  const m2 = (a, b, cc, d) => [[a, b], [cc, d]];
  const m2mul = (a, b) => [[add(mul(a[0][0], b[0][0]), mul(a[0][1], b[1][0])), add(mul(a[0][0], b[0][1]), mul(a[0][1], b[1][1]))],
    [add(mul(a[1][0], b[0][0]), mul(a[1][1], b[1][0])), add(mul(a[1][0], b[0][1]), mul(a[1][1], b[1][1]))]];
  const m2add = (a, b) => [[add(a[0][0], b[0][0]), add(a[0][1], b[0][1])], [add(a[1][0], b[1][0]), add(a[1][1], b[1][1])]];
  const m2sub = (a, b) => [[sub(a[0][0], b[0][0]), sub(a[0][1], b[0][1])], [sub(a[1][0], b[1][0]), sub(a[1][1], b[1][1])]];
  const m2inv = (m) => {
    const det = sub(mul(m[0][0], m[1][1]), mul(m[0][1], m[1][0]));
    if (abs(det) < 1e-300) return null;
    return [[div(m[1][1], det), div(neg(m[0][1]), det)], [div(neg(m[1][0]), det), div(m[0][0], det)]];
  };
  const M2I = () => m2(ONE, ZERO, ZERO, ONE);
  // written out like m3mul, same operation order; rcmul and cmrul take a real matrix on the left or right
  const cdot3 = (p, q, r, x, y, z) => [(p[0] * x[0] - p[1] * x[1]) + (q[0] * y[0] - q[1] * y[1]) + (r[0] * z[0] - r[1] * z[1]), (p[0] * x[1] + p[1] * x[0]) + (q[0] * y[1] + q[1] * y[0]) + (r[0] * z[1] + r[1] * z[0])];
  const cm3row = (r, b) => [cdot3(r[0], r[1], r[2], b[0][0], b[1][0], b[2][0]), cdot3(r[0], r[1], r[2], b[0][1], b[1][1], b[2][1]), cdot3(r[0], r[1], r[2], b[0][2], b[1][2], b[2][2])];
  const cm3mul = (a, b) => [cm3row(a[0], b), cm3row(a[1], b), cm3row(a[2], b)];
  const rdot3 = (a, b, c, x, y, z) => [a * x[0] + b * y[0] + c * z[0], a * x[1] + b * y[1] + c * z[1]];
  const rcmul = (a, b) => a.map((r) => [rdot3(r[0], r[1], r[2], b[0][0], b[1][0], b[2][0]), rdot3(r[0], r[1], r[2], b[0][1], b[1][1], b[2][1]), rdot3(r[0], r[1], r[2], b[0][2], b[1][2], b[2][2])]);
  const cmrul = (a, b) => a.map((r) => [rdot3(b[0][0], b[1][0], b[2][0], r[0], r[1], r[2]), rdot3(b[0][1], b[1][1], b[2][1], r[0], r[1], r[2]), rdot3(b[0][2], b[1][2], b[2][2], r[0], r[1], r[2])]);
  const cm3 = (m) => m.map((r) => r.map((x) => [x, 0]));
  const cm3I = () => cm3([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  const cm3v = (m, v) => m.map((r) => add(add(mul(r[0], v[0]), mul(r[1], v[1])), mul(r[2], v[2])));

  // ───────── materials ─────────
  const sq = (x) => x * x;
  const CATALOG = {
    'AIR': { Constant: { n: 1, k: 0 } }, 'VACUUM': { Constant: { n: 1, k: 0 } },
    'N-BK7': { Sellmeier: { b: [1.03961212, 0.231792344, 1.01046945], c: [0.00600069867, 0.0200179144, 103.560653] } },
    'SIO2': { Sellmeier: { b: [0.6961663, 0.4079426, 0.8974794], c: [sq(0.0684043), sq(0.1162414), sq(9.896161)] } },
    'N-SF11': { Sellmeier: { b: [1.73759695, 0.313747346, 1.89878101], c: [0.013188707, 0.0623068142, 155.23629] } },
    'N-SK16': { Sellmeier: { b: [1.34317774, 0.241144399, 0.994317969], c: [0.00704687339, 0.0229005, 92.7508526] } },
    'N-F2': { Sellmeier: { b: [1.39757037, 0.159201403, 1.2686543], c: [0.00995906143, 0.0546931752, 119.248346] } },
    'MGF2': { Sellmeier: { b: [0.48755108, 0.39875031, 2.3120353], c: [sq(0.04338408), sq(0.09461442), sq(23.793604)] } },
    'AL2O3': { Sellmeier: { b: [1.4313493, 0.65054713, 5.3414021], c: [sq(0.0726631), sq(0.1193242), sq(18.028251)] } },
  };
  // calcite and α-quartz, o and e rays: Ghosh, Opt. Commun. 163, 95 (1999)
  CATALOG['CALCITE-O'] = { Sellmeier: { b: [0.73358749, 0.96464345, 1.82831454], c: [0, 1.94325203e-2, 120] } };
  CATALOG['CALCITE-E'] = { Sellmeier: { b: [0.35859695, 0.82427830, 0.14429128], c: [0, 1.06689543e-2, 120] } };
  CATALOG['QUARTZ-O'] = { Sellmeier: { b: [0.28604141, 1.07044083, 1.10202242], c: [0, 1.00585997e-2, 100] } };
  CATALOG['QUARTZ-E'] = { Sellmeier: { b: [0.28851804, 1.09509924, 1.15662475], c: [0, 1.02101864e-2, 100] } };
  CATALOG.BK7 = CATALOG['N-BK7']; CATALOG.FUSED_SILICA = CATALOG.SIO2; CATALOG.F_SILICA = CATALOG.SIO2; CATALOG.SAPPHIRE = CATALOG.AL2O3;

  function interp(x, y, xq) {
    if (!x.length) return NaN;
    if (xq <= x[0]) return y[0];
    if (xq >= x[x.length - 1]) return y[y.length - 1];
    let lo = 0, hi = x.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (x[mid] <= xq) lo = mid + 1; else hi = mid; }
    const i = lo, t = (xq - x[i - 1]) / (x[i] - x[i - 1]);
    return y[i - 1] * (1 - t) + y[i] * t;
  }
  function riiFormula(kind, cf, l) {
    const g = (i) => (i < cf.length ? cf[i] : 0);
    const l2 = l * l;
    let n2, n, i;
    switch (kind) {
      case 1: case 2:
        n2 = 1 + g(0);
        for (i = 1; i + 1 < cf.length; i += 2) n2 += cf[i] * l2 / (l2 - (kind === 1 ? cf[i + 1] * cf[i + 1] : cf[i + 1]));
        return Math.sqrt(n2);
      case 3:
        n2 = g(0);
        for (i = 1; i + 1 < cf.length; i += 2) n2 += cf[i] * Math.pow(l, cf[i + 1]);
        return Math.sqrt(n2);
      case 4:
        n2 = g(0);
        if (cf.length > 4) n2 += g(1) * Math.pow(l, g(2)) / (l2 - Math.pow(g(3), g(4)));
        if (cf.length > 8) n2 += g(5) * Math.pow(l, g(6)) / (l2 - Math.pow(g(7), g(8)));
        for (i = 9; i + 1 < cf.length; i += 2) n2 += cf[i] * Math.pow(l, cf[i + 1]);
        return Math.sqrt(n2);
      case 5:
        n = g(0);
        for (i = 1; i + 1 < cf.length; i += 2) n += cf[i] * Math.pow(l, cf[i + 1]);
        return n;
      case 6:
        n = 1 + g(0);
        for (i = 1; i + 1 < cf.length; i += 2) n += cf[i] / (cf[i + 1] - 1 / l2);
        return n;
      case 7: { const d = l2 - 0.028; return g(0) + g(1) / d + g(2) / (d * d) + g(3) * l2 + g(4) * l2 * l2 + g(5) * l2 * l2 * l2; }
      case 8: { const r = g(0) + g(1) * l2 / (l2 - g(2)) + g(3) * l2; return Math.sqrt((1 + 2 * r) / (1 - r)); }
      case 9: return Math.sqrt(g(0) + g(1) / (l2 - g(2)) + g(3) * (l - g(4)) / (sq(l - g(4)) + g(5)));
      default: return NaN;
    }
  }
  // Zemax glass-catalog formulas 1–13 (mirrors material::zemax_formula)
  function zemaxFormula(kind, cf, l) {
    const g = (i) => (cf[i] === undefined ? 0 : cf[i]), l2 = l * l;
    const sell = (pairs) => { let n2 = 1; for (let j = 0; j < pairs; j++) n2 += g(2 * j) * l2 / (l2 - g(2 * j + 1)); return Math.sqrt(n2); };
    const poly = (pw) => { let n2 = 0; pw.forEach((p, i) => { n2 += g(i) * Math.pow(l, p); }); return Math.sqrt(n2); };
    switch (kind) {
      case 1: return poly([0, 2, -2, -4, -6, -8]);
      case 2: return sell(3);
      case 3: { const ll = 1 / (l2 - 0.028); return g(0) + g(1) * ll + g(2) * ll * ll + g(3) * l2 + g(4) * l2 * l2 + g(5) * l2 * l2 * l2; }
      case 4: return Math.sqrt(1 + g(0) + g(1) * l2 / (l2 - g(2) * g(2)) + g(3) / (l2 - g(4) * g(4)));
      case 5: return g(0) + g(1) / l + g(2) / Math.pow(l, 3.5);
      case 6: return sell(4);
      case 7: return Math.sqrt(g(0) + g(1) / (l2 - g(2)) - g(3) * l2);
      case 8: return Math.sqrt(g(0) + g(1) * l2 / (l2 - g(2)) - g(3) * l2);
      case 9: return Math.sqrt(g(0) + g(1) * l2 / (l2 - g(2)) + g(3) * l2 / (l2 - g(4)));
      case 10: return poly([0, 2, -2, -4, -6, -8, -10, -12]);
      case 11: return sell(5);
      case 12: return poly([0, 2, -2, -4, -6, -8, 4, 6]);
      case 13: return poly([0, 2, 4, -2, -4, -6, -8, -10, -12]);
      default: return NaN;
    }
  }
  /** Parse a Zemax glass catalog (mirrors material::parse_agf). */
  function parseAgf(text) {
    const out = [], warn = [];
    let cur = null;
    const finish = (g) => {
      if (!(g.formula >= 1 && g.formula <= 13)) { warn.push(g.name + ': dispersion formula ' + g.formula + ' is not supported; skipped'); return; }
      const it = g.it.slice().sort((a, b) => a[0] - b[0]), kWl = [], k = [];
      for (let i = 0; i < it.length;) { let j = i, sum = 0; while (j < it.length && it[j][0] === it[i][0]) { sum += it[j][1]; j++; } kWl.push(it[i][0]); k.push(sum / (j - i)); i = j; }
      const none = k.every((x) => x === 0);
      const zm = { name: g.name, formula: g.formula, coeffs: g.cd, k_wl: none ? [] : kWl, k: none ? [] : k };
      if (g.td) zm.thermal = { d0: g.td[0], d1: g.td[1], d2: g.td[2], e0: g.td[3], e1: g.td[4], ltk: g.td[5], t_ref: g.td[6], cte: g.cte };
      out.push({ name: g.name, material: { Zemax: zm }, nd: g.nd, vd: g.vd, range: g.ld, status: g.status });
    };
    for (const line of String(text).split(/\r?\n/)) {
      const parts = line.trim().replace(/^﻿/, '').split(/\s+/).filter((x) => x !== '');
      if (!parts.length) continue;
      const tag = parts[0], rest = parts.slice(1), num = (i) => { const v = rest[i] === undefined ? NaN : Number(rest[i]); return Number.isFinite(v) ? v : NaN; };
      if (tag === 'NM') {
        if (cur) finish(cur);
        const f = num(1), st = num(6);
        cur = { name: rest[0] || '', formula: Number.isFinite(f) && f >= 0 ? Math.min(Math.trunc(f), 255) : 0, nd: num(3), vd: num(4), status: Number.isFinite(st) ? Math.trunc(st) : 0, cd: [], ld: null, it: [], td: null, cte: 0 };
      } else if (!cur) continue;
      else if (tag === 'CD') cur.cd = rest.map((x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; });
      else if (tag === 'TD') { const v = [0, 1, 2, 3, 4, 5, 6].map(num); if (v.every(Number.isFinite)) cur.td = v; }
      else if (tag === 'ED') { if (Number.isFinite(num(0))) cur.cte = num(0) * 1e-6; }
      else if (tag === 'LD') { if (Number.isFinite(num(0)) && Number.isFinite(num(1))) cur.ld = [num(0), num(1)]; }
      else if (tag === 'IT') { const l = num(0), tau = num(1), d = num(2); if (l > 0 && tau > 0 && d > 0) cur.it.push([l, -l * Math.log(Math.min(tau, 1)) / (4 * Math.PI * d * 1000)]); }
    }
    if (cur) finish(cur);
    return { glasses: out, warnings: warn };
  }
  // Schott absolute dn/dT (mirrors ThermalData::dn)
  const thermalDn = (d, n, wl, dt) => { const g = (k) => (typeof d[k] === 'number' ? d[k] : 0), ltk = g('ltk');
    return (n * n - 1) / (2 * n) * (g('d0') * dt + g('d1') * dt * dt + g('d2') * dt * dt * dt + (g('e0') * dt + g('e1') * dt * dt) / (wl * wl - ltk * ltk)) + g('dn_dt') * dt; };
  function materialThermal(m) {
    if (!m) return null;
    if (m.Zemax) return m.Zemax.thermal || null;
    if (m.Offset) return materialThermal(m.Offset.base);
    // user thermal data: {"Thermal": {"base": M, "data": {"dn_dt": …, "cte": …}}} (dt 0 = at t_ref)
    if (m.Thermal) return m.Thermal.data || null;
    if (m.Catalog) { const u = String(m.Catalog.name).toUpperCase(); return u === 'N-BK7' || u === 'BK7' ? { d0: 1.86e-6, d1: 1.31e-8, d2: -1.37e-11, e0: 4.34e-7, e1: 6.27e-10, ltk: 0.17, t_ref: 20, cte: 7.1e-6 } : null; }
    return null;
  }
  /** The prescription at its temperature (mirrors Prescription::at_temperature). */
  function atTemperature(p0) {
    const p = JSON.parse(JSON.stringify(p0)), th = p0.thermal || null;
    delete p.thermal;
    const airy = (m) => index(m, 0.5876)[0] <= 1.01;
    if (th) {
      const refc = typeof th.reference_c === 'number' ? th.reference_c : 20, mcte = typeof th.mount_cte === 'number' ? th.mount_cte : 23.6e-6, T = th.temperature_c, dtm = T - refc, n = p0.rows.length;
      for (let i = 0; i < n; i++) {
        const row = p0.rows[i], after = materialThermal(row.material), before = i > 0 ? materialThermal(p0.rows[i - 1].material) : null;
        const scaleA = row.mirror ? mcte : (after || before) ? (after || before).cte || 0 : mcte, sc = 1 + scaleA * dtm, r = p.rows[i];
        if (i + 1 < n) {
          if (row.mirror) r.thickness = (r.thickness || 0) * (1 + mcte * dtm);
          else if (!r.nonsequential) { const a = after ? after.cte || 0 : airy(row.material) ? mcte : null; if (a !== null) r.thickness = (r.thickness || 0) * (1 + a * dtm); }
        }
        if (typeof r.radius === 'number') r.radius *= sc;
        if (typeof r.radius_x === 'number') r.radius_x *= sc;
        if (typeof r.semi_diameter === 'number') r.semi_diameter *= sc;
        if (typeof r.norm_radius === 'number') r.norm_radius *= sc;
        if (Array.isArray(r.zernike)) r.zernike = r.zernike.map((a) => a * sc);
        if (Array.isArray(r.qcon)) r.qcon = r.qcon.map((a) => a * sc);
        if (Array.isArray(r.asphere)) r.asphere = r.asphere.map((a, k) => a * Math.pow(sc, 1 - (2 * k + 4)));
        if (after && !row.mirror) r.material = { Thermal: { base: row.material, dt: T - (typeof after.t_ref === 'number' ? after.t_ref : 20), data: after } };
      }
    }
    p.rows.forEach((r, i) => {
      const row = p0.rows[i], g = row.thermal_gradient;
      if (g && !row.stress) {
        const td = materialThermal(row.material), alpha = typeof g.cte === 'number' ? g.cte : td ? td.cte : 7.1e-6;
        const E = typeof g.youngs_gpa === 'number' ? g.youngs_gpa : 82, K = typeof g.stress_optic === 'number' ? g.stress_optic : 2.77;
        const ds = alpha * E * 1e9 * g.delta_k / 2, b = -K * 1e-12 * ds * 1e7;
        r.stress = { kind: 'radial', nm_per_cm: b, angle_deg: 0, radius: typeof g.radius === 'number' ? g.radius : typeof row.semi_diameter === 'number' ? row.semi_diameter : 10, power: 2 };
      }
      delete r.thermal_gradient;
    });
    return p;
  }
  function index(m, wl) {
    if (m.Constant) return [m.Constant.n, m.Constant.k || 0];
    if (m.Sellmeier) {
      const l2 = wl * wl; let n2 = 1;
      m.Sellmeier.b.forEach((b, i) => { n2 += b * l2 / (l2 - m.Sellmeier.c[i]); });
      return [Math.sqrt(n2), 0];
    }
    if (m.Offset) { const b = index(m.Offset.base, wl); return [b[0] + m.Offset.dn, b[1]]; }
    if (m.Cauchy) { const l2 = wl * wl; return [m.Cauchy.a + m.Cauchy.b / l2 + m.Cauchy.c / (l2 * l2), 0]; }
    if (m.Catalog) { const b = CATALOG[String(m.Catalog.name).toUpperCase()]; return b ? index(b, wl) : [NaN, 0]; }
    if (m.Thermal) { const b = index(m.Thermal.base, wl); return [b[0] + thermalDn(m.Thermal.data, b[0], wl, typeof m.Thermal.dt === 'number' ? m.Thermal.dt : 0), b[1]]; }
    if (m.Zemax) {
      const z = m.Zemax, kw = z.k_wl || [], kk = z.k || [];
      return [zemaxFormula(z.formula, z.coeffs, wl), kw.length && kk.length === kw.length ? interp(kw, kk, wl) : 0];
    }
    if (m.Rii) return riiEval(m.Rii.data, wl);
    if (m.RiiDb) { let d; try { d = riidbPageData(m.RiiDb.page); } catch (e) { return [NaN, 0]; } return riiEval(d, wl); }
    return [NaN, 0];
  }
  // ───────── embedded refractiveindex.info database (see crates/pt-core/src/riidb.rs, tools/riidb_build.py) ─────────
  // raw DEFLATE (RFC 1951) decoder with table lookup; used only for the embedded database
  function inflateRaw(src) {
    let out = new Uint8Array(Math.max(1024, src.length * 3)), op = 0, pos = 0, bitbuf = 0, bitcnt = 0;
    const need = (n) => { while (bitcnt < n) { bitbuf |= (pos < src.length ? src[pos] : 0) << bitcnt; pos++; bitcnt += 8; } };
    const bits = (n) => { need(n); const v = bitbuf & ((1 << n) - 1); bitbuf >>>= n; bitcnt -= n; return v; };
    const grow = (n) => { if (op + n > out.length) { const o = new Uint8Array(Math.max(out.length * 2, op + n)); o.set(out.subarray(0, op)); out = o; } };
    const build = (lens) => {
      let max = 0; for (const l of lens) if (l > max) max = l;
      const tab = new Int32Array(1 << Math.max(max, 1)), cnt = new Int32Array(16), next = new Int32Array(16);
      for (const l of lens) cnt[l]++;
      cnt[0] = 0; let code = 0;
      for (let b = 1; b < 16; b++) { code = (code + cnt[b - 1]) << 1; next[b] = code; }
      for (let s = 0; s < lens.length; s++) {
        const l = lens[s]; if (!l) continue;
        let c = next[l]++, r = 0;
        for (let i = 0; i < l; i++) { r = (r << 1) | (c & 1); c >>= 1; }
        for (let j = r; j < tab.length; j += 1 << l) tab[j] = (s << 4) | l;
      }
      return { tab, max };
    };
    const sym = (h) => { need(h.max); const e = h.tab[bitbuf & ((1 << h.max) - 1)], l = e & 15; if (!l) throw new Error('corrupt deflate stream'); bitbuf >>>= l; bitcnt -= l; return e >> 4; };
    const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    const LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    const DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    let fixed = null, last = 0;
    while (!last) {
      last = bits(1); const type = bits(2);
      if (type === 0) {
        bitbuf = 0; bitcnt = 0;
        const len = src[pos] | (src[pos + 1] << 8); pos += 4;
        grow(len); out.set(src.subarray(pos, pos + len), op); op += len; pos += len;
        continue;
      }
      let lit, dist;
      if (type === 1) {
        if (!fixed) { const l = new Array(288); for (let i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8; fixed = [build(l), build(new Array(30).fill(5))]; }
        [lit, dist] = fixed;
      } else if (type === 2) {
        const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4, ord = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
        const cl = new Array(19).fill(0); for (let i = 0; i < hclen; i++) cl[ord[i]] = bits(3);
        const ch = build(cl), lens = [];
        while (lens.length < hlit + hdist) {
          const s = sym(ch);
          if (s < 16) lens.push(s);
          else if (s === 16) { const p = lens[lens.length - 1], r = 3 + bits(2); for (let i = 0; i < r; i++) lens.push(p); }
          else if (s === 17) { const r = 3 + bits(3); for (let i = 0; i < r; i++) lens.push(0); }
          else { const r = 11 + bits(7); for (let i = 0; i < r; i++) lens.push(0); }
        }
        lit = build(lens.slice(0, hlit)); dist = build(lens.slice(hlit));
      } else throw new Error('corrupt deflate stream');
      for (;;) {
        const s = sym(lit);
        if (s < 256) { grow(1); out[op++] = s; continue; }
        if (s === 256) break;
        const li = s - 257, len = LB[li] + (LE[li] ? bits(LE[li]) : 0), di = sym(dist), d = DB[di] + (DE[di] ? bits(DE[di]) : 0);
        grow(len);
        for (let i = 0; i < len; i++, op++) out[op] = out[op - d];
      }
    }
    return out.subarray(0, op);
  }
  const RIIDB = { index: null, num: null, keys: null, cache: new Map() };
  function riidbRaw(which) {
    // the browser build puts base64 strings in PT_RIIDB (page and worker); under Node the files are read from data/
    const g = typeof globalThis !== 'undefined' ? globalThis : root;
    if (!g.PT_RIIDB && typeof document !== 'undefined') {
      const el = document.getElementById('pt-riidb');
      if (el && el.textContent.trim() !== 'null') g.PT_RIIDB = JSON.parse(el.textContent);
    }
    if (!(g.PT_RIIDB && g.PT_RIIDB[which]) && g.PT_RIIDB_URL && typeof XMLHttpRequest !== 'undefined') {
      // the website serves the database as separate files: the page fetches them in the background; if a
      // material is needed before that finishes, read the file synchronously here (binary via the x-user-defined charset)
      const x = new XMLHttpRequest();
      x.open('GET', g.PT_RIIDB_URL + 'riidb-' + which + '.bin', false); x.overrideMimeType('text/plain; charset=x-user-defined'); x.send();
      if (x.status !== 200 && x.status !== 0) throw new Error('could not load the refractiveindex.info database (HTTP ' + x.status + ')');
      const t = x.responseText, u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i) & 0xff;
      g.PT_RIIDB = Object.assign(g.PT_RIIDB || {}, { [which]: u });
    }
    if (g.PT_RIIDB && g.PT_RIIDB[which]) {
      const s = g.PT_RIIDB[which];
      if (s instanceof Uint8Array) return s;
      if (typeof atob === 'function') { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
      return new Uint8Array(Buffer.from(s, 'base64'));
    }
    if (typeof require === 'function' && typeof __dirname === 'string') {
      const fs = require('fs'), path = require('path');
      return new Uint8Array(fs.readFileSync(path.join(__dirname, '..', 'data', 'riidb-' + which + '.bin')));
    }
    throw new Error('the refractiveindex.info database is not embedded in this build');
  }
  function riidbIndex() {
    if (!RIIDB.index) RIIDB.index = JSON.parse(new TextDecoder('utf-8').decode(inflateRaw(riidbRaw('index'))));
    return RIIDB.index;
  }
  function riidbNum() { if (!RIIDB.num) RIIDB.num = inflateRaw(riidbRaw('num')); return RIIDB.num; }
  function riidbFind(page) {
    const ix = riidbIndex();
    if (!RIIDB.keys) {
      RIIDB.keys = new Map();
      ix.shelves.forEach((s, si) => s.books.forEach((b, bi) => b.pages.forEach((p, pi) => { const k = s.id + '/' + b.id + '/' + p.id; if (!RIIDB.keys.has(k)) RIIDB.keys.set(k, [si, bi, pi]); })));
    }
    const t = RIIDB.keys.get(page);
    if (!t) return null;
    const s = ix.shelves[t[0]], b = s.books[t[1]];
    return [s, b, b.pages[t[2]]];
  }
  function riidbColumns(bl) {
    const nc = bl.type === 'tabulated nk' ? 3 : 2, rows = bl.rows || 0, buf = riidbNum(), cols = [], des = new Array(rows);
    let pos = bl.off || 0;
    const rd = () => {
      let x = 0, mul = 1, b;
      do { b = buf[pos++]; x += (b & 127) * mul; mul *= 128; } while (b & 128);
      return x % 2 === 0 ? x / 2 : -(x + 1) / 2;
    };
    for (let c = 0; c < nc; c++) {
      for (let i = 0; i < rows; i++) des[i] = rd();
      let pe = 0, pm = 0; const col = new Array(rows);
      for (let i = 0; i < rows; i++) { const dm = rd(), e = pe + des[i], m = e === pe ? pm + dm : dm; col[i] = Number(m + 'e' + e); pe = e; pm = m; }
      cols.push(col);
    }
    return cols;
  }
  const riiNums = (s) => String(s || '').trim().split(/\s+/).filter((x) => x.length).map(Number).filter((x) => !Number.isNaN(x));
  function riidbFileData(f) {
    return f.blocks.map((b) => {
      if (b.type.startsWith('formula ')) {
        const r = typeof b.range === 'string' ? riiNums(b.range) : [];
        return { Formula: { kind: parseInt(b.type.slice(8), 10), coeffs: riiNums(b.coeffs), range: r.length === 2 ? r : null } };
      }
      const c = riidbColumns(b);
      if (b.type === 'tabulated nk') return { Table: { wl: c[0], n: c[1], k: c[2] } };
      if (b.type === 'tabulated n') return { Table: { wl: c[0], n: c[1], k: [] } };
      if (b.type === 'tabulated k') return { Table: { wl: c[0], n: [], k: c[1] } };
      throw new Error("unsupported table '" + b.type + "'");
    });
  }
  function riidbPageData(page) {
    const f = riidbFind(page);
    if (!f) throw new Error("refractiveindex.info page '" + page + "' is not in the embedded database (ids are shelf/book/page, e.g. main/SiO2/Malitson)");
    const file = f[2].file;
    if (!RIIDB.cache.has(file)) RIIDB.cache.set(file, riidbFileData(riidbIndex().files[file]));
    return RIIDB.cache.get(file);
  }
  const riidbHasN = (f) => f.blocks.some((b) => b.type !== 'tabulated k');
  function riidbRange(page) {
    const f = riidbFind(page); if (!f) return null;
    let r = null;
    for (const b of riidbIndex().files[f[2].file].blocks) {
      let br = null;
      if (typeof b.range === 'string') { const v = riiNums(b.range); if (v.length === 2) br = v; }
      else if (Array.isArray(b.range) && b.range.length === 2) br = b.range;
      if (br) r = r ? [Math.max(r[0], br[0]), Math.min(r[1], br[1])] : [br[0], br[1]];
    }
    return r;
  }
  function riidbPageInfo(page, withData) {
    const f = riidbFind(page);
    if (!f) throw new Error("refractiveindex.info page '" + page + "' is not in the embedded database");
    const [s, b, p] = f, file = riidbIndex().files[p.file];
    const blocks = file.blocks.map((bl) => {
      const o = { type: bl.type };
      if (bl.coeffs !== undefined && bl.coeffs !== null) o.coefficients = riiNums(bl.coeffs);
      if (bl.range !== undefined && bl.range !== null) o.range = typeof bl.range === 'string' ? riiNums(bl.range) : bl.range;
      if (bl.rows !== undefined && bl.rows !== null) o.rows = bl.rows;
      if (withData && bl.type.startsWith('tabulated')) o.data = riidbColumns(bl);
      return o;
    });
    const nul = (x) => (x === undefined ? null : x);
    return {
      page, shelf: s.name, book: b.name, book_group: nul(b.group), name: p.name, group: nul(p.group), file: file.path, references: nul(file.refs), comments: nul(file.comments),
      conditions: nul(file.conditions), properties: nul(file.properties), range_um: riidbRange(page), blocks,
      has_k: file.blocks.some((x) => x.type === 'tabulated nk' || x.type === 'tabulated k'), has_n: riidbHasN(file),
    };
  }
  function riidbCatalog(query, shelf, limit) {
    const ix = riidbIndex(), words = String(query || '').toLowerCase().split(/\s+/).filter((w) => w.length);
    const nul = (x) => (x === undefined ? null : x);
    if (!words.length && !shelf) {
      return { source: ix.source, url: ix.url, commit: ix.commit, license: ix.license, stats: ix.stats,
        shelves: ix.shelves.map((s) => ({ id: s.id, name: s.name, books: s.books.map((b) => ({ id: b.id, name: b.name, group: nul(b.group), pages: b.pages.map((p) => ({ id: p.id, name: p.name, group: nul(p.group) })) })) })) };
    }
    const hits = [], seen = new Set(); let total = 0;
    for (const s of ix.shelves) {
      if (shelf && s.id !== shelf) continue;
      for (const b of s.books) for (const p of b.pages) {
        const hay = [s.id, s.name, b.id, b.name, b.group || '', p.id, p.name, p.group || ''].join(' ').toLowerCase(), key = s.id + '/' + b.id + '/' + p.id;
        if (words.every((w) => hay.includes(w)) && !seen.has(key)) {
          seen.add(key); total++;
          if (hits.length < limit) hits.push({ page: key, shelf: s.name, book: b.name, name: p.name, group: nul(p.group), range_um: riidbRange(key), has_n: riidbHasN(ix.files[p.file]) });
        }
      }
    }
    return { source: ix.source, commit: ix.commit, query: query === undefined ? null : query, matches: total, pages: hits };
  }
  // supplier glass by name (mirrors riidb::find_glass)
  function riidbFindGlass(name, nd) {
    let ix;
    try { ix = riidbIndex(); } catch (e) { return null; }
    const up = String(name).toUpperCase();
    let best = null;
    for (const s of ix.shelves) {
      if (s.id !== 'specs') continue;
      for (const b of s.books) for (const p of b.pages) {
        if (p.id.toUpperCase() !== up && p.name.toUpperCase() !== up) continue;
        if (!riidbHasN(ix.files[p.file])) continue;
        const key = s.id + '/' + b.id + '/' + p.id, score = nd > 1 ? Math.abs(riiEval(riidbPageData(key), 0.5875618)[0] - nd) : 0;
        if (!Number.isFinite(score)) continue;
        if (!best || score < best[0] - 1e-12) best = [score, key, b.name];
      }
    }
    return best ? [best[1], best[2]] : null;
  }
  function riiEval(data, wl) {
    let n = NaN, k = 0;
    for (const d of data) {
      if (d.Formula) n = riiFormula(d.Formula.kind, d.Formula.coeffs, wl);
      else if (d.Table) {
        const t = d.Table;
        if (t.n.length === t.wl.length && t.n.length) n = interp(t.wl, t.n, wl);
        if (t.k.length === t.wl.length && t.k.length) k = interp(t.wl, t.k, wl);
      }
    }
    return [n, k];
  }
  function parseRii(name, text) {
    const out = []; let inData = false, type = null, coeffs = [], range = null, rows = [], inTable = false;
    const nums = (s) => s.trim().split(/\s+/).map(Number).filter((x) => !Number.isNaN(x));
    const flush = () => {
      if (type) {
        if (type.startsWith('formula ')) out.push({ Formula: { kind: parseInt(type.slice(8), 10), coeffs, range } });
        else if (type.startsWith('tabulated')) {
          const which = type.slice(9).trim(), wl = [], n = [], k = [];
          // a few database tables are not in wavelength order (interpolation needs it): stable sort, as in Rust
          rows = rows.filter((r) => r.length >= 2).map((r, i) => [r, i]).sort((a, b) => (a[0][0] < b[0][0] ? -1 : a[0][0] > b[0][0] ? 1 : a[1] - b[1])).map((x) => x[0]);
          for (const r of rows) {
            if (r.length < 2) continue;
            wl.push(r[0]);
            if (which === 'nk') { n.push(r[1]); k.push(r.length > 2 ? r[2] : 0); }
            else if (which === 'n') n.push(r[1]);
            else if (which === 'k') k.push(r[1]);
            else throw new Error("unsupported table '" + type + "'");
          }
          out.push({ Table: { wl, n, k } });
        }
      }
      type = null; coeffs = []; range = null; rows = [];
    };
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const indent = line.length - line.trimStart().length;
      if (indent === 0) { if (inData) flush(); inData = t.startsWith('DATA:'); inTable = false; continue; }
      if (!inData) continue;
      if (t.startsWith('- type:')) { flush(); type = t.slice(7).trim(); inTable = false; }
      else if (t.startsWith('coefficients:')) { coeffs = nums(t.slice(13)); inTable = false; }
      else if (t.startsWith('wavelength_range:')) { const v = nums(t.slice(17)); if (v.length === 2) range = v; inTable = false; }
      else if (t.startsWith('data:')) inTable = true;
      else if (inTable) { const v = nums(t); if (v.length) rows.push(v); }
    }
    flush();
    if (!out.length) throw new Error('no DATA blocks found');
    return { Rii: { name, data: out } };
  }

  // ───────── isotropic thin films (Macleod) ─────────
  function isoSolve(nIn, layers, nOut, wl, alpha) {
    const a2 = [alpha * alpha, 0];
    const qIn = qFloor(sub(mul(nIn, nIn), a2)), qOut = qFloor(sub(mul(nOut, nOut), a2));
    const k0 = 2 * Math.PI / (wl * 1000);
    const res = [];
    for (let pol = 0; pol < 2; pol++) {
      const eta = (n, q) => (pol === 0 ? q : div(mul(n, n), q));
      const eta0 = eta(nIn, qIn), etas = eta(nOut, qOut);
      let b = ONE, cc = etas, logScale = 0;
      for (let li = layers.length - 1; li >= 0; li--) {
        const l = layers[li];
        const q = qFloor(sub(mul(l.n, l.n), a2)), e = eta(l.n, q), delta = sc(q, k0 * l.d);
        const ea = [Math.cos(delta[0]), Math.sin(delta[0])], damp = Math.exp(-2 * delta[1]);
        const cs = sc(add(sc(ea, damp), conj(ea)), 0.5);
        const sn = div(sub(sc(ea, damp), conj(ea)), [0, 2]);
        logScale += delta[1];
        const nb = sub(mul(cs, b), mul(div(mul(I, sn), e), cc));
        const nc = add(neg(mul(mul(I, e), mul(sn, b))), mul(cs, cc));
        b = nb; cc = nc;
      }
      const den = add(mul(eta0, b), cc);
      res.push([div(sub(mul(eta0, b), cc), den), sc(div(sc(eta0, 2), den), Math.exp(-logScale))]);
    }
    const cosRatio = div(div(qIn, nIn), div(qOut, nOut));
    return { r: m2(res[0][0], ZERO, ZERO, neg(res[1][0])), t: m2(res[0][1], ZERO, ZERO, mul(res[1][1], cosRatio)), qIn, qOut, nIn, nOut };
  }

  // ───────── anisotropic thin films (Mansuripur 1990) ─────────
  function isotropicIndex(eps) {
    const e = eps[0][0], tol = 1e-13 * Math.max(abs(e), 1);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (abs(sub(eps[i][j], i === j ? e : ZERO)) > tol) return null;
    return sqrtForward(e);
  }
  function sVector(a, b, hint) {
    if (hint) return [[hint[0], 0], [hint[1], 0], ZERO];
    const rho = Math.hypot(a, b);
    return rho < 1e-12 ? [ZERO, [-1, 0], ZERO] : [[b / rho, 0], [-a / rho, 0], ZERO];
  }
  function modesIso(n, a, b, s) {
    const q = qFloor(sub(mul(n, n), [a * a + b * b, 0]));
    const kf = [[a, 0], [b, 0], q], kb = [[a, 0], [b, 0], neg(q)];
    const pf = ccross(kf, s).map((x) => div(x, n)), pb = ccross(kb, s).map((x) => div(x, n));
    return { q: [q, q, neg(q), neg(q)], e: [s, pf, s, pb], h: [ccross(kf, s), ccross(kf, pf), ccross(kb, s), ccross(kb, pb)] };
  }
  function waveMatrix(eps, a, b, q) {
    const m = eps.map((r) => r.map((x) => [x[0], x[1]]));
    const q2 = mul(q, q), aq = sc(q, a), bq = sc(q, b);
    m[0][0] = sub(add(m[0][0], [-b * b, 0]), q2); m[0][1] = add(m[0][1], [a * b, 0]); m[0][2] = add(m[0][2], aq);
    m[1][0] = add(m[1][0], [a * b, 0]); m[1][1] = sub(add(m[1][1], [-a * a, 0]), q2); m[1][2] = add(m[1][2], bq);
    m[2][0] = add(m[2][0], aq); m[2][1] = add(m[2][1], bq); m[2][2] = add(m[2][2], [-a * a - b * b, 0]);
    return m;
  }
  function charQuartic(eps, a, b) {
    const P = (c0, c1, c2) => [c0, [c1, 0], [c2, 0], ZERO, ZERO, ZERO, ZERO];
    const pmul = (x, y) => { const o = Array.from({ length: 7 }, () => [0, 0]); for (let i = 0; i < 7; i++) for (let j = 0; j < 7 - i; j++) o[i + j] = add(o[i + j], mul(x[i], y[j])); return o; };
    const plin = (x, y, s) => x.map((v, i) => add(v, sc(y[i], s)));
    const m = [
      [P(sub(eps[0][0], [b * b, 0]), 0, -1), P(add(eps[0][1], [a * b, 0]), 0, 0), P(eps[0][2], a, 0)],
      [P(add(eps[1][0], [a * b, 0]), 0, 0), P(sub(eps[1][1], [a * a, 0]), 0, -1), P(eps[1][2], b, 0)],
      [P(eps[2][0], a, 0), P(eps[2][1], b, 0), P(sub(eps[2][2], [a * a + b * b, 0]), 0, 0)],
    ];
    const minor = (r0, r1, c0, c1) => plin(pmul(m[r0][c0], m[r1][c1]), pmul(m[r0][c1], m[r1][c0]), -1);
    let det = pmul(m[0][0], minor(1, 2, 1, 2));
    det = plin(det, pmul(m[0][1], minor(1, 2, 0, 2)), -1);
    det = plin(det, pmul(m[0][2], minor(1, 2, 0, 1)), 1);
    return det.slice(0, 5);
  }
  function quarticRoots(co) {
    const m = [0, 1, 2, 3].map((i) => div(co[i], co[4]));
    const ev = (x) => add(mul(add(mul(add(mul(add(x, m[3]), x), m[2]), x), m[1]), x), m[0]);
    const dv = (x) => add(mul(add(mul(add(sc(x, 4), sc(m[3], 3)), x), sc(m[2], 2)), x), m[1]);
    const bound = 1 + Math.max(...m.map(abs));
    const scale = Math.min(bound, Math.max(Math.pow(abs(m[0]), 0.25), 1e-3) * 1.5);
    const seed = [0.4, 0.9];
    const r = [[scale, 0], sc(seed, scale), sc(mul(seed, seed), scale), sc(mul(mul(seed, seed), seed), scale)];
    for (let it = 0; it < 500; it++) {
      let change = 0;
      for (let i = 0; i < 4; i++) {
        let den = ONE;
        for (let j = 0; j < 4; j++) if (j !== i) den = mul(den, sub(r[i], r[j]));
        if (abs(den) < 1e-300) { r[i] = add(r[i], [1e-8, 1e-8]); change = 1; continue; }
        const d = div(ev(r[i]), den);
        r[i] = sub(r[i], d);
        change = Math.max(change, abs(d) / (1 + abs(r[i])));
      }
      if (change < 1e-15) break;
    }
    for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) { const d = dv(r[i]); if (abs(d) > 1e-6) r[i] = sub(r[i], div(ev(r[i]), d)); }
    return r;
  }
  function nullVectors(m) {
    const cr = [ccross(m[0], m[1]), ccross(m[0], m[2]), ccross(m[1], m[2])];
    const norms = cr.map(hnorm), rn = m.map(hnorm), rmax = Math.max(...rn);
    let ib = 0; for (let i = 1; i < 3; i++) if (norms[i] > norms[ib]) ib = i;
    if (norms[ib] > 1e-7 * rmax * rmax) return [cr[ib].map((x) => sc(x, 1 / norms[ib])), null];
    let ir = 0; for (let i = 1; i < 3; i++) if (rn[i] > rn[ir]) ir = i;
    const w = m[ir].map((x) => sc(conj(x), 1 / Math.max(rn[ir], 1e-300)));
    let best = null, bn = -1;
    for (let ax = 0; ax < 3; ax++) {
      const e = [ZERO, ZERO, ZERO]; e[ax] = ONE;
      const proj = add(add(mul(conj(w[0]), e[0]), mul(conj(w[1]), e[1])), mul(conj(w[2]), e[2]));
      const u = e.map((x, i) => sub(x, mul(w[i], proj))), n = hnorm(u);
      if (n > bn) { bn = n; best = u.map((x) => sc(x, 1 / n)); }
    }
    const u2 = ccross(w, best).map(conj), n2 = hnorm(u2);
    return [best, u2.map((x) => sc(x, 1 / n2))];
  }
  // near-degenerate modes: see anisotropic.rs (wave_matrix_dq, bil, adj_times, smallest_two, polish_mode)
  const waveMatrixDq = (a, b, q) => [[sc(q, -2), ZERO, [a, 0]], [ZERO, sc(q, -2), [b, 0]], [[a, 0], [b, 0], ZERO]];
  const cm3vec = (m, v) => m.map((r) => add(add(mul(r[0], v[0]), mul(r[1], v[1])), mul(r[2], v[2])));
  const bil = (u, m, v) => { const mv = cm3vec(m, v); return add(add(mul(u[0], mv[0]), mul(u[1], mv[1])), mul(u[2], mv[2])); };
  const cm3ad = (a) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => conj(a[j][i])));
  function adjTimes(m, v) {
    const cof = (r0, r1, c0, c1) => sub(mul(m[r0][c0], m[r1][c1]), mul(m[r0][c1], m[r1][c0]));
    const adj = [[cof(1, 2, 1, 2), neg(cof(0, 2, 1, 2)), cof(0, 1, 1, 2)], [neg(cof(1, 2, 0, 2)), cof(0, 2, 0, 2), neg(cof(0, 1, 0, 2))], [cof(1, 2, 0, 1), neg(cof(0, 2, 0, 1)), cof(0, 1, 0, 1)]];
    return cm3vec(adj, v);
  }
  function smallestTwo(m) {
    let a = cm3mul(cm3ad(m), m), v = cm3I();
    for (let it = 0; it < 40; it++) {
      let off = 0, dia = 0;
      for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) { if (p === q) dia += abs2(a[p][q]); else off += abs2(a[p][q]); }
      if (off <= 1e-32 * Math.max(dia, 1e-300)) break;
      for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
        const apq = a[p][q], mm = Math.sqrt(abs2(apq));
        if (mm < 1e-300) continue;
        const e = sc(apq, 1 / mm), tau = (a[q][q][0] - a[p][p][0]) / (2 * mm);
        const t = (tau >= 0 ? 1 : -1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau)), cs = 1 / Math.sqrt(1 + t * t), sn = t * cs;
        const g = cm3I(); g[p][p] = [cs, 0]; g[q][q] = [cs, 0]; g[p][q] = sc(e, sn); g[q][p] = sc(neg(conj(e)), sn);
        a = cm3mul(cm3mul(cm3ad(g), a), g); v = cm3mul(v, g);
      }
    }
    const idx = [0, 1, 2].sort((x, y) => a[x][x][0] - a[y][y][0]);
    const col = (k) => [v[0][k], v[1][k], v[2][k]];
    return [col(idx[0]), col(idx[1])];
  }
  function polishMode(eps, a, b, q0, e0) {
    let q = q0, e = e0;
    for (let it = 0; it < 2; it++) {
      const m = waveMatrix(eps, a, b, q);
      let scale = 0; for (const r of m) for (const z of r) scale = Math.max(scale, abs(z)); scale = Math.max(scale, 1e-300);
      const x = adjTimes(m, e), nx = hnorm(x);
      if (nx > 1e-10 * scale * scale * hnorm(e)) e = x.map((z) => sc(z, 1 / nx));
      const den = bil(e, waveMatrixDq(a, b, q), e);
      if (abs(den) > 1e-12 * (1 + abs(q))) {
        const dq = div(bil(e, m, e), den);
        if (abs(dq) < 1e-3 * (1 + abs(q))) q = sub(q, dq);
      }
    }
    return [q, e];
  }
  function modesGeneral(eps, a, b) {
    const roots = quarticRoots(charQuartic(eps, a, b));
    const qe = [], used = [false, false, false, false];
    for (let i = 0; i < 4; i++) {
      if (used[i]) continue;
      used[i] = true;
      let j = -1;
      for (let jj = i + 1; jj < 4; jj++) if (!used[jj] && abs(sub(roots[i], roots[jj])) < 1e-4 * (1 + abs(roots[i]))) { j = jj; break; }
      let done = false;
      if (j >= 0) {
        used[j] = true;
        const mean = sc(add(roots[i], roots[j]), 0.5), m0 = waveMatrix(eps, a, b, mean), m1 = waveMatrixDq(a, b, mean);
        const us = smallestTwo(m0), [u1, u2] = us;
        const ra = (p, q) => bil(us[p], m0, us[q]), rb = (p, q) => bil(us[p], m1, us[q]);
        const b00 = rb(0, 0), b01 = rb(0, 1), b10 = rb(1, 0), b11 = rb(1, 1), detb = sub(mul(b00, b11), mul(b01, b10));
        if (abs(detb) > 1e-12 * (abs(b00) + abs(b11) + abs(b01) + abs(b10)) ** 2) {
          const a00 = ra(0, 0), a01 = ra(0, 1), a10 = ra(1, 0), a11 = ra(1, 1);
          const ib = [[div(b11, detb), neg(div(b01, detb))], [neg(div(b10, detb)), div(b00, detb)]];
          const n00 = neg(add(mul(ib[0][0], a00), mul(ib[0][1], a10))), n01 = neg(add(mul(ib[0][0], a01), mul(ib[0][1], a11)));
          const n10 = neg(add(mul(ib[1][0], a00), mul(ib[1][1], a10))), n11 = neg(add(mul(ib[1][0], a01), mul(ib[1][1], a11)));
          const half = sc(sub(n00, n11), 0.5), disc = csqrt(add(mul(half, half), mul(n01, n10))), mid = sc(add(n00, n11), 0.5);
          const nscale = abs(n00) + abs(n01) + abs(n10) + abs(n11);
          const vecs = [add(mid, disc), sub(mid, disc)].map((lam, k) => {
            const c1 = [n01, sub(lam, n00)], c2 = [sub(lam, n11), n10], n1 = abs(c1[0]) + abs(c1[1]), n2 = abs(c2[0]) + abs(c2[1]);
            const v = Math.max(n1, n2) <= 1e-12 * Math.max(nscale, 1e-300) ? (k === 0 ? [ONE, ZERO] : [ZERO, ONE]) : n1 >= n2 ? c1 : c2;
            return [lam, v];
          });
          for (const [lam, v] of vecs) {
            const e = [0, 1, 2].map((t) => add(mul(u1[t], v[0]), mul(u2[t], v[1]))), ne = hnorm(e);
            qe.push(polishMode(eps, a, b, add(mean, lam), e.map((z) => sc(z, 1 / Math.max(ne, 1e-300)))));
          }
          const n = qe.length, ea = qe[n - 2][1], eb = qe[n - 1][1];
          const ov = add(add(mul(conj(ea[0]), eb[0]), mul(conj(ea[1]), eb[1])), mul(conj(ea[2]), eb[2]));
          if (abs(ov) > 1 - 1e-6) {
            const w = eb.map((z, t) => sub(z, mul(ea[t], ov))), nw = hnorm(w);
            qe[n - 1][1] = nw > 1e-8 ? w.map((z) => sc(z, 1 / nw)) : hnorm(ea.map((z, t) => sub(z, u1[t]))) > 0.5 ? u1 : u2;
          }
          done = true;
        }
        if (!done) for (const r of [roots[i], roots[j]]) qe.push(polishMode(eps, a, b, r, nullVectors(waveMatrix(eps, a, b, r))[0]));
      } else qe.push(polishMode(eps, a, b, roots[i], nullVectors(waveMatrix(eps, a, b, roots[i]))[0]));
    }
    const fwd = [], bwd = [];
    for (const [q, e] of qe) {
      const h = ccross([[a, 0], [b, 0], q], e);
      const forward = Math.abs(q[1]) > 1e-10 * (1 + abs(q)) ? q[1] > 0 : sub(mul(e[0], conj(h[1])), mul(e[1], conj(h[0])))[0] > 0;
      (forward ? fwd : bwd).push([q, e, h]);
    }
    if (fwd.length !== 2 || bwd.length !== 2) throw new Error('mode classification failed (' + fwd.length + ' forward, ' + bwd.length + ' backward)');
    const all = fwd.concat(bwd);
    return { q: all.map((x) => x[0]), e: all.map((x) => x[1]), h: all.map((x) => x[2]) };
  }
  const modes = (eps, a, b, s) => { const n = isotropicIndex(eps); return n ? modesIso(n, a, b, s) : modesGeneral(eps, a, b); };
  const tanA = (md, i, j) => m2(md.e[i][0], md.e[j][0], md.e[i][1], md.e[j][1]);
  const tanB = (md, i, j) => m2(md.h[i][0], md.h[j][0], md.h[i][1], md.h[j][1]);
  function anisoSolve(nIn, layers, nOut, wl, a, b, sHint) {
    const s = sVector(a, b, sHint), k0 = 2 * Math.PI / (wl * 1000);
    const subm = modesIso(nOut, a, b, s);
    let eNext = tanA(subm, 0, 1), hNext = tanB(subm, 0, 1), tAcc = M2I();
    const step = (md) => {
      const af = tanA(md, 0, 1), ab = tanA(md, 2, 3), bf = tanB(md, 0, 1), bb = tanB(md, 2, 3);
      const eInv = m2inv(eNext);
      if (!eInv) throw new Error('singular interface matrix');
      const f = m2mul(hNext, eInv);
      const inv = m2inv(m2sub(m2mul(f, ab), bb));
      if (!inv) throw new Error('singular reflection matrix');
      const r = m2mul(inv, m2sub(bf, m2mul(f, af)));
      return { af, ab, bf, bb, r, tfer: m2mul(eInv, m2add(af, m2mul(ab, r))) };
    };
    for (let li = layers.length - 1; li >= 0; li--) {
      const l = layers[li], md = modes(l.eps, a, b, s), st = step(md), d = k0 * l.d;
      const ph = (q, sgn) => cexp(mul([0, sgn * d], q));
      const pf = m2(ph(md.q[0], 1), ZERO, ZERO, ph(md.q[1], 1)), pb = m2(ph(md.q[2], -1), ZERO, ZERO, ph(md.q[3], -1));
      const rEntry = m2mul(pb, m2mul(st.r, pf));
      tAcc = m2mul(tAcc, m2mul(st.tfer, pf));
      eNext = m2add(st.af, m2mul(st.ab, rEntry));
      hNext = m2add(st.bf, m2mul(st.bb, rEntry));
    }
    const amb = modesIso(nIn, a, b, s), st = step(amb);
    return { r: st.r, t: m2mul(tAcc, st.tfer), qIn: amb.q[0], qOut: subm.q[0], nIn, nOut };
  }

  // ───────── film result helpers ─────────
  function filmR(f, es, ep) {
    const o0 = add(mul(f.r[0][0], es), mul(f.r[0][1], ep)), o1 = add(mul(f.r[1][0], es), mul(f.r[1][1], ep));
    return (abs2(o0) + abs2(o1)) / (abs2(es) + abs2(ep));
  }
  function filmT(f, es, ep) {
    const o0 = add(mul(f.t[0][0], es), mul(f.t[0][1], ep)), o1 = add(mul(f.t[1][0], es), mul(f.t[1][1], ep));
    const fs = f.qOut[0] / f.qIn[0];
    const fp = div(mul(conj(f.nOut), f.qOut), f.nOut)[0] / div(mul(conj(f.nIn), f.qIn), f.nIn)[0];
    return (abs2(o0) * fs + abs2(o1) * fp) / (abs2(es) + abs2(ep));
  }

  // ───────── coatings ─────────
  function mediumTensor(med, wl) {
    if (med.Iso) { const n = index(med.Iso, wl), e = mul(n, n); return [[e, ZERO, ZERO], [ZERO, e, ZERO], [ZERO, ZERO, e]]; }
    if (med.Biaxial) {
      const B = med.Biaxial, rad = Math.PI / 180;
      const R = m3mul(m3mul(rotZ(B.phi_deg * rad), rotY(B.theta_deg * rad)), rotZ(B.psi_deg * rad));
      const d = B.n.map((m) => { const n = index(m, wl); return mul(n, n); });
      return [0, 1, 2].map((i) => [0, 1, 2].map((j) => add(add(sc(d[0], R[i][0] * R[j][0]), sc(d[1], R[i][1] * R[j][1])), sc(d[2], R[i][2] * R[j][2]))));
    }
    if (med.Tensor) return med.Tensor.eps.map((r) => r.map((x) => [x[0], x[1]]));
    throw new Error('unknown medium');
  }
  function refIndex(med, wl) {
    if (med.Iso) return index(med.Iso, wl)[0];
    if (med.Biaxial) return index(med.Biaxial.n[0], wl)[0];
    return csqrt(med.Tensor.eps[0][0])[0];
  }
  function thicknessNm(layer) {
    const t = layer.thickness;
    if (t.Nm !== undefined) return t.Nm;
    if (t.Qwot) return t.Qwot.at_um * 1000 / (4 * refIndex(layer.medium, t.Qwot.at_um));
    return t.Waves.waves * t.Waves.at_um * 1000 / refIndex(layer.medium, t.Waves.at_um);
  }
  function flatten(items, out) {
    out = out || [];
    for (const it of items || []) {
      if (it.Layer) out.push(it.Layer);
      else if (it.Repeat) for (let i = 0; i < it.Repeat.times; i++) flatten(it.Repeat.items, out);
    }
    return out;
  }
  function resolveCoating(coating, wl) {
    const layers = flatten(coating && coating.items);
    const isotropic = layers.every((l) => !!l.medium.Iso);
    return {
      wl, isotropic, count: layers.length, total: layers.reduce((s, l) => s + thicknessNm(l), 0),
      iso: isotropic ? layers.map((l) => ({ n: index(l.medium.Iso, wl), d: thicknessNm(l) })) : [],
      aniso: isotropic ? [] : layers.map((l) => ({ eps: mediumTensor(l.medium, wl), d: thicknessNm(l) })),
    };
  }
  function evalCoating(rc, nIn, nOut, kl, sl) {
    const reversed = kl[2] < 0, nr = nIn[0];
    if (rc.isotropic) return isoSolve(nIn, reversed ? rc.iso.slice().reverse() : rc.iso, nOut, rc.wl, nr * Math.hypot(kl[0], kl[1]));
    const sgn = reversed ? -1 : 1, hint = sl ? [sl[0], sl[1] * sgn] : null;
    let layers = rc.aniso;
    if (reversed) {
      const D = [1, -1, -1];
      layers = rc.aniso.slice().reverse().map((l) => ({ d: l.d, eps: l.eps.map((r, i) => r.map((x, j) => sc(x, D[i] * D[j]))) }));
    }
    return anisoSolve(nIn, layers, nOut, rc.wl, nr * kl[0], nr * kl[1] * sgn, hint);
  }

  // ───────── polarization algebra ─────────
  function jonesToMueller(j) {
    // M = A (J ⊗ J*) A⁻¹, A⁻¹ = A†/2
    const A = [[ONE, ZERO, ZERO, ONE], [ONE, ZERO, ZERO, [-1, 0]], [ZERO, ONE, ONE, ZERO], [ZERO, [0, -1], I, ZERO]];
    const K = [];
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { const row = []; for (let cc = 0; cc < 2; cc++) for (let d = 0; d < 2; d++) row.push(mul(j[a][cc], conj(j[b][d]))); K.push(row); }
    const mm = (X, Y) => X.map((r) => [0, 1, 2, 3].map((jj) => r.reduce((s, x, k) => add(s, mul(x, Y[k][jj])), ZERO)));
    const Ainv = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((jj) => sc(conj(A[jj][i]), 0.5)));
    return mm(mm(A, K), Ainv).map((r) => r.map((x) => x[0]));
  }
  function diattenuation(j) {
    const h00 = abs2(j[0][0]) + abs2(j[1][0]), h11 = abs2(j[0][1]) + abs2(j[1][1]);
    const h01 = add(mul(conj(j[0][0]), j[0][1]), mul(conj(j[1][0]), j[1][1]));
    return h00 + h11 === 0 ? 0 : Math.sqrt(sq(h00 - h11) + 4 * abs2(h01)) / (h00 + h11);
  }
  const meanIntensity = (j) => (abs2(j[0][0]) + abs2(j[0][1]) + abs2(j[1][0]) + abs2(j[1][1])) / 2;
  function retardance(j) {
    if (1 - diattenuation(j) < 1e-9) return NaN; // singular Jones matrix: undefined
    const jh = [[conj(j[0][0]), conj(j[1][0])], [conj(j[0][1]), conj(j[1][1])]];
    const a = m2mul(jh, j);
    const det = Math.max(sub(mul(a[0][0], a[1][1]), mul(a[0][1], a[1][0]))[0], 0), s = Math.sqrt(det);
    const tr = a[0][0][0] + a[1][1][0], t = Math.sqrt(Math.max(tr + 2 * s, 1e-300));
    const h = m2add(a, m2([s, 0], ZERO, ZERO, [s, 0])).map((r) => r.map((x) => sc(x, 1 / t)));
    const hi = m2inv(h), u = hi ? m2mul(j, hi) : j;
    const rt = csqrt(sub(mul(u[0][0], u[1][1]), mul(u[0][1], u[1][0])));
    const a2 = sc(add(div(u[0][0], rt), conj(div(u[1][1], rt))), 0.5), b2 = sc(sub(div(u[0][1], rt), conj(div(u[1][0], rt))), 0.5);
    return 2 * Math.atan2(Math.sqrt(a2[1] * a2[1] + abs2(b2)), Math.abs(a2[0]));
  }

  // ───────── surfaces ─────────
  // integer power by repeated squaring, like Rust's f64::powi
  function powi(x, n) { let r = 1, b = x, e = n < 0 ? -n : n; while (e) { if (e & 1) r *= b; b *= b; e >>= 1; } return n < 0 ? 1 / r : r; }
  const curv = (r) => (r && Number.isFinite(r) && r !== 0 ? 1 / r : 0);
  function rowAperture(row) {
    if (row.aperture !== undefined && row.aperture !== null) return row.aperture;
    return row.semi_diameter && Number.isFinite(row.semi_diameter) && row.semi_diameter > 0 ? { Circular: { radius: row.semi_diameter } } : 'None';
  }
  // edges inclusive with a 1e-9 relative tolerance (see Aperture::contains)
  function apContains(ap, x, y, tol) {
    const T = tol === undefined ? 1e-9 : tol;
    if (!ap || ap === 'None') return true;
    if (ap.Circular) return x * x + y * y <= ap.Circular.radius * ap.Circular.radius * (1 + T);
    if (ap.Annular) { const r2 = x * x + y * y; return r2 <= ap.Annular.outer * ap.Annular.outer * (1 + T) && r2 >= ap.Annular.inner * ap.Annular.inner * (1 - T); }
    if (ap.Rectangular) return Math.abs(x) <= ap.Rectangular.half_x * (1 + T) && Math.abs(y) <= ap.Rectangular.half_y * (1 + T);
    if (ap.Elliptical) return sq(x / ap.Elliptical.half_x) + sq(y / ap.Elliptical.half_y) <= 1 + T;
    return true;
  }
  function apExtent(ap) {
    if (!ap || ap === 'None') return null;
    if (ap.Circular) return [ap.Circular.radius, ap.Circular.radius];
    if (ap.Annular) return [ap.Annular.outer, ap.Annular.outer];
    const q = ap.Rectangular || ap.Elliptical;
    return q ? [q.half_x, q.half_y] : null;
  }
  function apOutline(ap, fallback) {
    const ring = (ax, ay) => { const o = []; for (let i = 0; i <= 48; i++) { const a = 2 * Math.PI * i / 48; o.push([ax * Math.cos(a), ay * Math.sin(a)]); } return o; };
    if (ap && ap.Rectangular) {
      const hx = ap.Rectangular.half_x, hy = ap.Rectangular.half_y, v = [];
      for (const [x0, y0, x1, y1] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) for (let i = 0; i < 12; i++) { const t = i / 12; v.push([hx * (x0 + (x1 - x0) * t), hy * (y0 + (y1 - y0) * t)]); }
      v.push([-hx, -hy]);
      return v;
    }
    const e = apExtent(ap) || [fallback, fallback];
    return ring(e[0], e[1]);
  }
  function buildMesh(flat) {
    const tris = flat.map((t, id) => ({ a: [t[0], t[1], t[2]], b: [t[3], t[4], t[5]], c: [t[6], t[7], t[8]], id }));
    const nodes = [];
    const build = (start, len) => {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], clo = lo.slice(), chi = hi.slice();
      for (let i = start; i < start + len; i++) {
        const t = tris[i];
        for (const v of [t.a, t.b, t.c]) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
        for (let k = 0; k < 3; k++) { const c = (t.a[k] + t.b[k] + t.c[k]) / 3; clo[k] = Math.min(clo[k], c); chi[k] = Math.max(chi[k], c); }
      }
      const idx = nodes.length;
      nodes.push({ lo, hi, start, len, left: -1, right: -1 });
      if (len <= 4) return idx;
      const ext = [chi[0] - clo[0], chi[1] - clo[1], chi[2] - clo[2]];
      const ax = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
      const part = tris.slice(start, start + len).sort((p, q) => (p.a[ax] + p.b[ax] + p.c[ax]) - (q.a[ax] + q.b[ax] + q.c[ax]));
      for (let i = 0; i < len; i++) tris[start + i] = part[i];
      const half = len >> 1;
      nodes[idx].left = build(start, half); nodes[idx].right = build(start + half, len - half);
      return idx;
    };
    if (tris.length) build(0, tris.length);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const t of tris) for (const v of [t.a, t.b, t.c]) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
    return { tris, nodes, lo, hi };
  }
  function meshIntersect(m, o, d, tMin) {
    if (!m.nodes.length) return null;
    const inv = [1 / d[0], 1 / d[1], 1 / d[2]];
    const boxHit = (nd, tMax) => {
      let t0 = -Infinity, t1 = tMax;
      for (let a = 0; a < 3; a++) {
        let ta = (nd.lo[a] - o[a]) * inv[a], tb = (nd.hi[a] - o[a]) * inv[a];
        if (ta > tb) { const x = ta; ta = tb; tb = x; }
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1 + 1e-9 * (1 + Math.abs(t1))) return false; // slack for rays grazing a box corner
      }
      return true;
    };
    let best = null;
    const stack = [0];
    while (stack.length) {
      const nd = m.nodes[stack.pop()], tMax = best ? best.t * (1 + 1e-12) + 1e-12 : Infinity;
      if (!boxHit(nd, tMax)) continue;
      if (nd.left >= 0) { stack.push(nd.left, nd.right); continue; }
      for (let i = nd.start; i < nd.start + nd.len; i++) {
        const tri = m.tris[i], e1 = vsub(tri.b, tri.a), e2 = vsub(tri.c, tri.a), p = cross(d, e2), det = dot(e1, p);
        if (Math.abs(det) < 1e-14) continue;
        const iv = 1 / det, sv = vsub(o, tri.a), u = dot(sv, p) * iv;
        if (u < -1e-12 || u > 1 + 1e-12) continue;
        const q = cross(sv, e1), v = dot(d, q) * iv;
        if (v < -1e-12 || u + v > 1 + 1e-12) continue;
        const t = dot(e2, q) * iv;
        let better = !best;
        if (best) { const tol = 1e-12 * (1 + Math.abs(best.t)); better = t < best.t - tol || (Math.abs(t - best.t) <= tol && tri.id < best.id); }
        if (t > tMin && better) best = { t, n: unit(cross(e1, e2)), id: tri.id };
      }
    }
    return best ? { t: best.t, p: vadd(o, vsc(d, best.t)), n: best.n } : null;
  }
  // ---- freeform terms (mirror of pt_core::freeform) ----
  const FF_FRINGE = [[0,0,0],[1,1,0],[1,1,1],[2,0,0],[2,2,0],[2,2,1],[3,1,0],[3,1,1],[4,0,0],[3,3,0],[3,3,1],[4,2,0],[4,2,1],[5,1,0],[5,1,1],[6,0,0],
    [4,4,0],[4,4,1],[5,3,0],[5,3,1],[6,2,0],[6,2,1],[7,1,0],[7,1,1],[8,0,0],[5,5,0],[5,5,1],[6,4,0],[6,4,1],[7,3,0],[7,3,1],[8,2,0],[8,2,1],[9,1,0],[9,1,1],[10,0,0],[12,0,0]];
  function ffNoll(j) {
    let n = 0, j1 = Math.max(j, 1) - 1;
    while (j1 > n) { n += 1; j1 -= n; }
    const m = n % 2 + 2 * Math.floor((j1 + (n + 1) % 2) / 2);
    return [n, m, m !== 0 && j % 2 === 1 ? 1 : 0];
  }
  function ffFact(k) { let a = 1; for (let b = 1; b <= k; b++) a *= b; return a; }
  function ffRadial(n, m, rho) {
    let r = 0, dr = 0;
    const hm = (n - m) / 2, hp = (n + m) / 2;
    for (let s = 0; s <= hm; s++) {
      const c = (s % 2 === 0 ? 1 : -1) * ffFact(n - s) / (ffFact(s) * ffFact(hp - s) * ffFact(hm - s));
      const p = n - 2 * s;
      r += c * powi(rho, p);
      if (p > 0) dr += c * p * powi(rho, p - 1);
    }
    return [r, dr];
  }
  function zernikeSag(coeffs, norm, standard, x, y) {
    const u = x / norm, v = y / norm, rho = Math.hypot(u, v), th = Math.atan2(v, u), rs = Math.max(rho, 1e-12);
    let z = 0, zx = 0, zy = 0;
    for (let k = 0; k < coeffs.length; k++) {
      const a = coeffs[k];
      if (a === 0) continue;
      let nm;
      if (standard) nm = ffNoll(k + 1); else if (k < 37) nm = FF_FRINGE[k]; else continue;
      const [n, m, sn] = nm;
      const nrm = standard ? (m === 0 ? Math.sqrt(n + 1) : Math.sqrt(2 * (n + 1))) : 1;
      const [r, dr] = ffRadial(n, m, rho);
      let ang, dang;
      if (m === 0) { ang = 1; dang = 0; } else if (sn) { ang = Math.sin(m * th); dang = m * Math.cos(m * th); } else { ang = Math.cos(m * th); dang = -m * Math.sin(m * th); }
      const rOver = m === 0 ? 0 : ffRadial(n, m, rs)[0] / rs;
      const c = Math.cos(th), sx = Math.sin(th);
      z += a * nrm * r * ang;
      zx += a * nrm * (dr * ang * c - rOver * dang * sx) / norm;
      zy += a * nrm * (dr * ang * sx + rOver * dang * c) / norm;
    }
    return [z, zx, zy];
  }
  function jacobiP(n, a, b, t) {
    if (n === 0) return 1;
    let p0 = 1, p1 = (a + 1) + (a + b + 2) * (t - 1) / 2;
    for (let k = 2; k <= n; k++) {
      const c = 2 * k + a + b;
      const a1 = 2 * k * (k + a + b) * (c - 2);
      const a2 = (c - 1) * (c * (c - 2) * t + a * a - b * b);
      const a3 = 2 * (k + a - 1) * (k + b - 1) * c;
      const p2 = (a2 * p1 - a3 * p0) / a1;
      p0 = p1; p1 = p2;
    }
    return p1;
  }
  function qconSag(coeffs, norm, x, y) {
    const r = Math.hypot(x, y), u = r / norm, xx = u * u, t = 2 * xx - 1;
    let s = 0, ds = 0;
    for (let m = 0; m < coeffs.length; m++) {
      const a = coeffs[m];
      if (a === 0) continue;
      s += a * jacobiP(m, 0, 4, t);
      if (m > 0) ds += a * (m + 5) * jacobiP(m - 1, 1, 5, t);
    }
    const z = powi(u, 4) * s;
    const dzdr = (4 * powi(u, 3) * s + 2 * powi(u, 5) * ds) / norm;
    if (r < 1e-300) return [z, 0, 0];
    return [z, dzdr * x / r, dzdr * y / r];
  }
  function buildSystem(p) {
    if (p.thermal || p.rows.some((r) => r.thermal_gradient)) p = atTemperature(p);
    let origin = [0, 0, 0], frame = M3I();
    const rad = Math.PI / 180;
    const surfaces = p.rows.map((row, i) => {
      const kind = row.kind || 'standard', cu = curv(row.radius), asph = row.asphere || [];
      const g = row.global, tl = row.tilt || [0, 0, 0], dc = row.decenter || [0, 0];
      let vertex, pose;
      if (g) { const gt = g.tilt || [0, 0, 0]; vertex = g.origin.slice(); pose = m3mul(m3mul(rotX(gt[0] * rad), rotY(gt[1] * rad)), rotZ(gt[2] * rad)); }
      else { vertex = vadd(origin, m3v(frame, [dc[0], dc[1], 0])); pose = m3mul(frame, m3mul(m3mul(rotX(tl[0] * rad), rotY(tl[1] * rad)), rotZ(tl[2] * rad))); }
      const rel = m3mul(m3T(frame), pose), ap = rowAperture(row);
      const s = {
        name: row.name || 'S' + (i + 1), origin: vertex, rot: pose, rotT: m3T(pose), c: cu, k: row.conic || 0, asph, ap,
        kind: kind === 'biconic' ? 'biconic' : kind === 'polynomial' ? 'poly' : kind === 'mesh' ? 'mesh' : kind === 'zernike' ? 'zernike' : kind === 'qcon' ? 'qcon' : asph.length ? 'asphere' : cu === 0 ? 'plane' : 'conic',
        cx: curv(row.radius_x), kx: row.conic_x || 0, terms: row.poly || [],
        ffc: kind === 'zernike' ? (row.zernike || []) : (row.qcon || []), ffStd: row.zernike_set === 'standard',
        ffNorm: row.norm_radius > 0 ? row.norm_radius : (typeof row.semi_diameter === 'number' ? row.semi_diameter : 1),
        mode: row.surface_mode || 'auto', mirror: (!!row.mirror && row.surface_mode !== 'refract') || row.surface_mode === 'reflect', material: row.material, coating: row.coating || { name: '', items: [] }, crystal: row.crystal || null, reflect_mode: row.reflect_mode || null, nonseq: !!row.nonsequential, depolarizer: row.depolarizer || null, grating: row.grating || null, stress: row.stress || null, scatter: row.scatter || null, grin: row.grin || null, coating_taper: row.coating_taper || null,
        key: JSON.stringify([kind, cu, row.conic || 0, asph, row.radius_x || null, row.conic_x || 0, row.poly || [], row.mesh || [], ap, row.coating || null, row.zernike || [], row.zernike_set || null, row.qcon || [], row.norm_radius || null, row.deformation || null]),
      };
      // surface deformation (STOP analysis): see surface.rs Deform
      if (row.deformation && Array.isArray(row.deformation.zernike) && row.deformation.zernike.some((a) => a !== 0)) {
        const df = row.deformation;
        s.deform = { coeffs: df.zernike, norm: df.norm_radius > 0 ? df.norm_radius : (typeof row.semi_diameter === 'number' && row.semi_diameter > 0 ? row.semi_diameter : 1), standard: df.set === 'standard' };
      }
      if (s.kind === 'mesh') s.mesh = buildMesh(row.mesh || []);
      if (row.nonsequential) return s; // does not move the running axis
      const follow = row.follow || 'None';
      if (follow === 'Tilt') { frame = pose; origin = vertex; } else if (follow === 'Fold') { frame = m3mul(pose, rel); origin = vertex; }
      origin = vadd(origin, m3v(frame, [0, 0, row.thickness]));
      return s;
    });
    return { ambient: p.ambient, surfaces };
  }
  // the image (detector) surface: last surface of the sequential path
  const imageSurf = (sys) => { for (let i = sys.surfaces.length - 1; i >= 0; i--) if (!sys.surfaces[i].nonseq) return sys.surfaces[i]; return null; };
  function conicRoots(cu, k, o, d) {
    const g = 1 + k;
    const a = cu * (d[0] * d[0] + d[1] * d[1] + g * d[2] * d[2]);
    const b = 2 * (cu * (o[0] * d[0] + o[1] * d[1] + g * o[2] * d[2]) - d[2]);
    const cc = cu * (o[0] * o[0] + o[1] * o[1] + g * o[2] * o[2]) - 2 * o[2];
    const disc = b * b - 4 * a * cc, out = [null, null];
    if (disc < 0) return out;
    // numerically stable roots (see surface.rs): q = -(b + sign(b) sqrt(disc))/2, t = cc/q and q/a
    const sqd = Math.sqrt(disc);
    const q = b >= 0 ? -0.5 * (b + sqd) : -0.5 * (b - sqd);
    const near = b >= 0 ? 1 : 0, far = 1 - near;
    const cand = [[near, Math.abs(q) < 1e-300 ? null : cc / q], [far, Math.abs(a) < 1e-300 ? null : q / a]];
    for (const [i, t] of cand) if (t !== null && Number.isFinite(t) && 1 - cu * g * (o[2] + t * d[2]) >= -1e-12) out[i] = t;
    return out;
  }
  function conicT(cu, k, o, d) {
    const [t, u] = conicRoots(cu, k, o, d);
    if (t === null) return u;
    if (u === null) return t;
    const lo = Math.min(t, u), hi = Math.max(t, u);
    return lo >= -1e-9 ? lo : hi;
  }
  function intersectAfter(s, o, d, tMin) {
    if (s.deform) {
      const base = intersectAfterBase(s, o, d, tMin);
      if (!base) return null;
      const h = refineDeform(s, o, d, base.t);
      return h && h.t > tMin ? h : null;
    }
    return intersectAfterBase(s, o, d, tMin);
  }
  function intersectAfterBase(s, o, d, tMin) {
    if (s.kind === 'conic') {
      let t = Infinity;
      for (const r of conicRoots(s.c, s.k, o, d)) if (r !== null && r > tMin && r < t) t = r;
      if (!Number.isFinite(t)) return null;
      const p = vadd(o, vsc(d, t));
      return { t, p, n: unit([-s.c * p[0], -s.c * p[1], 1 - s.c * (1 + s.k) * p[2]]) };
    }
    if (s.kind === 'asphere') {
      let best = null;
      for (const t0 of conicRoots(s.c, s.k, o, d)) {
        if (t0 === null) continue;
        const h = intersectBase(s, vadd(o, vsc(d, t0)), d);
        if (h && t0 + h.t > tMin && (!best || t0 + h.t < best.t)) best = { t: t0 + h.t, p: h.p, n: h.n };
      }
      return best;
    }
    if (s.kind === 'mesh') return meshIntersect(s.mesh, o, d, tMin);
    const h = intersectBase(s, o, d);
    return h && h.t > tMin ? h : null;
  }
  function intersect(s, o, d) { // o, d in local coordinates; adds the deformation, if any
    const base = intersectBase(s, o, d);
    if (!base || !s.deform) return base;
    return refineDeform(s, o, d, base.t);
  }
  function baseSag(s, x, y) {
    const h = intersectBase(s, [x, y, 0], [0, 0, 1]);
    if (!h || Math.abs(h.n[2]) < 1e-12) return null;
    return [h.p[2], -h.n[0] / h.n[2], -h.n[1] / h.n[2]];
  }
  function refineDeform(s, o, d, t0) {
    const df = s.deform;
    let t = t0;
    for (let it = 0; it < 30; it++) {
      const p = vadd(o, vsc(d, t)), b = baseSag(s, p[0], p[1]);
      if (!b) return null;
      const z = zernikeSag(df.coeffs, df.norm, df.standard, p[0], p[1]);
      const gx = b[1] + z[1], gy = b[2] + z[2], f = p[2] - b[0] - z[0], fp = d[2] - gx * d[0] - gy * d[1];
      if (Math.abs(fp) < 1e-14) return null;
      const dt = f / fp; t -= dt;
      if (Math.abs(dt) < 1e-13) {
        const q = vadd(o, vsc(d, t)), b2 = baseSag(s, q[0], q[1]);
        if (!b2) return null;
        const z2 = zernikeSag(df.coeffs, df.norm, df.standard, q[0], q[1]);
        return { t, p: q, n: unit([-(b2[1] + z2[1]), -(b2[2] + z2[2]), 1]) };
      }
    }
    return null;
  }
  function intersectBase(s, o, d) {
    if (s.kind === 'plane') {
      if (Math.abs(d[2]) < 1e-14) return null;
      const t = -o[2] / d[2];
      return { t, p: vadd(o, vsc(d, t)), n: [0, 0, 1] };
    }
    if (s.kind === 'conic') {
      const t = conicT(s.c, s.k, o, d);
      if (t === null) return null;
      const p = vadd(o, vsc(d, t));
      return { t, p, n: unit([-s.c * p[0], -s.c * p[1], 1 - s.c * (1 + s.k) * p[2]]) };
    }
    if (s.kind === 'mesh') return meshIntersect(s.mesh, o, d, 1e-9);
    let sag, t;
    if (s.kind === 'biconic') {
      const cx = s.cx, cy = s.c, kx = s.kx, ky = s.k;
      sag = (x, y) => {
        const a = (1 + kx) * cx * cx * x * x + (1 + ky) * cy * cy * y * y;
        if (a > 1) return null;
        const sr = Math.sqrt(1 - a), num = cx * x * x + cy * y * y, den = 1 + sr;
        const ds = (kk, cc, u) => -((1 + kk) * cc * cc * u) / Math.max(sr, 1e-300);
        return [num / den, (2 * cx * x * den - num * ds(kx, cx, x)) / (den * den), (2 * cy * y * den - num * ds(ky, cy, y)) / (den * den)];
      };
      if (Math.abs(d[2]) < 1e-14) return null;
      t = -o[2] / d[2];
    } else if (s.kind === 'zernike' || s.kind === 'qcon') {
      sag = (x, y) => {
        const r2 = x * x + y * y, sq0 = 1 - (1 + s.k) * s.c * s.c * r2;
        if (sq0 < 0) return null;
        const sr = Math.sqrt(sq0), dz = s.c / (2 * Math.max(sr, 1e-300)), z0 = s.c * r2 / (1 + sr);
        const f = s.kind === 'zernike' ? zernikeSag(s.ffc, s.ffNorm, s.ffStd, x, y) : qconSag(s.ffc, s.ffNorm, x, y);
        return [z0 + f[0], 2 * x * dz + f[1], 2 * y * dz + f[2]];
      };
      t = conicT(s.c, s.k, o, d);
      if (t === null) { if (Math.abs(d[2]) <= 1e-14) return null; t = -o[2] / d[2]; }
    } else if (s.kind === 'poly') {
      sag = (x, y) => {
        const r2 = x * x + y * y, sq0 = 1 - (1 + s.k) * s.c * s.c * r2;
        if (sq0 < 0) return null;
        const sr = Math.sqrt(sq0), dz = s.c / (2 * Math.max(sr, 1e-300));
        let z = s.c * r2 / (1 + sr), zx = 2 * x * dz, zy = 2 * y * dz;
        for (const tm of s.terms) {
          const i = tm[0] | 0, j = tm[1] | 0, a = tm[2];
          z += a * powi(x, i) * powi(y, j);
          if (i > 0) zx += a * i * powi(x, i - 1) * powi(y, j);
          if (j > 0) zy += a * j * powi(x, i) * powi(y, j - 1);
        }
        return [z, zx, zy];
      };
      t = conicT(s.c, s.k, o, d);
      if (t === null) { if (Math.abs(d[2]) <= 1e-14) return null; t = -o[2] / d[2]; }
    } else {
      sag = (x, y) => {
        const r2 = x * x + y * y, sq0 = 1 - (1 + s.k) * s.c * s.c * r2;
        if (sq0 < 0) return null;
        const sr = Math.sqrt(sq0);
        let zz = s.c * r2 / (1 + sr), dd = s.c / (2 * Math.max(sr, 1e-300)), pw = r2;
        s.asph.forEach((a, i) => { dd += a * (i + 2) * pw; pw *= r2; zz += a * pw; });
        return [zz, 2 * x * dd, 2 * y * dd];
      };
      t = conicT(s.c, s.k, o, d);
      if (t === null) t = -o[2] / d[2];
    }
    for (let it = 0; it < 50; it++) {
      const p = vadd(o, vsc(d, t)), sg = sag(p[0], p[1]);
      if (!sg) return null;
      const fp = d[2] - sg[1] * d[0] - sg[2] * d[1];
      if (Math.abs(fp) < 1e-14) return null;
      const dt = (p[2] - sg[0]) / fp;
      t -= dt;
      if (Math.abs(dt) < 1e-13) {
        const q = vadd(o, vsc(d, t)), g2 = sag(q[0], q[1]);
        if (!g2) return null;
        return { t, p: q, n: unit([-g2[1], -g2[2], 1]) };
      }
    }
    return null;
  }

  // ───────── tracer ─────────
  const basisIn = (k, eta) => { const sx = cross(k, eta); const s = norm(sx) < 1e-12 ? anyPerp(k) : unit(sx); return { s, p: cross(k, s), k }; };
  const basisOut = (b, ko) => ({ s: b.s, p: cross(ko, b.s), k: ko });
  const bmat = (b) => [[b.s[0], b.p[0], b.k[0]], [b.s[1], b.p[1], b.k[1]], [b.s[2], b.p[2], b.k[2]]];
  function prtMatrix(bi, bo, j) {
    const j3 = [[j[0][0], j[0][1], ZERO], [j[1][0], j[1][1], ZERO], [ZERO, ZERO, ONE]];
    return cmrul(rcmul(bmat(bo), j3), m3T(bmat(bi)));
  }
  function jonesFromPrt(P, bi, bo) {
    const m = cmrul(rcmul(m3T(bmat(bo)), P), bmat(bi));
    return m2(m[0][0], m[0][1], m[1][0], m[1][1]);
  }
  // coating frame = tangent frame at the intercept (see system.rs)
  // coating thickness factor across a surface (mirrors surface.rs CoatingTaper): |cos θ|^p (1 + a2 sin²θ + a4 sin⁴θ)
  function taperFactor(tp, cosT) {
    const c = Math.min(Math.abs(cosT), 1), s2 = 1 - c * c;
    return Math.pow(c, tp.power || 0) * (1 + s2 * ((tp.a2 || 0) + s2 * (tp.a4 || 0)));
  }
  function taperCoating(s, rc, ng) {
    if (!s.coating_taper) return rc;
    const f = taperFactor(s.coating_taper, dot(ng, [s.rot[0][2], s.rot[1][2], s.rot[2][2]]));
    return Object.assign({}, rc, { iso: rc.iso.map((l) => Object.assign({}, l, { d: l.d * f })), aniso: rc.aniso.map((l) => Object.assign({}, l, { d: l.d * f })) });
  }
  function evalTangent(s, rc0, nIn, nOut, k, sv, ng) {
    const rc = taperCoating(s, rc0, ng);
    const xr = [s.rot[0][0], s.rot[1][0], s.rot[2][0]];
    let xt = vsub(xr, vsc(ng, dot(xr, ng)));
    if (norm(xt) < 1e-9) { const yr = [s.rot[0][1], s.rot[1][1], s.rot[2][1]]; xt = vsub(yr, vsc(ng, dot(yr, ng))); }
    xt = unit(xt);
    const yt = cross(ng, xt);
    return evalCoating(rc, nIn, nOut, [dot(k, xt), dot(k, yt), dot(k, ng)], [dot(sv, xt), dot(sv, yt), dot(sv, ng)]);
  }

  // ───────── bulk birefringent media (mirrors crystal.rs) ─────────
  function crystalSel(m) {
    const k = String(m === undefined ? 'o' : m).toLowerCase();
    if (k === 'o' || k === 'ordinary') return 'o';
    if (k === 'e' || k === 'extraordinary') return 'e';
    if (k === 'slow' || k === 'fast') return k;
    throw new Error("unknown crystal mode '" + k + "' (o, e, slow or fast)");
  }
  function gyration(cr, n, wl) {
    const r = cr.rotation_deg_per_mm || 0;
    if (r === 0) return 0;
    const w0 = cr.rotation_wl_um === undefined ? 0.5893 : cr.rotation_wl_um, rho = r * Math.PI / 180 * powi(w0 / wl, 2);
    return rho * n * (wl / 1000) / Math.PI;
  }
  function resolveCrystal(cr, rotLocal, wl) {
    const fr = String(cr.frame === undefined ? 'local' : cr.frame).toLowerCase();
    if (fr !== 'local' && fr !== 'global') throw new Error("unknown crystal frame '" + fr + "' (local or global)");
    const rot = fr === 'global' ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : rotLocal;
    const sel = crystalSel(cr.mode), n = (cr.indices || []).map((m) => index(m, wl)), kind = String(cr.kind || 'uniaxial').toLowerCase();
    if (n.some((x) => !Number.isFinite(x[0]))) throw new Error('a crystal index is undefined at this wavelength');
    if (kind === 'uniaxial') {
      if (n.length !== 2) throw new Error('a uniaxial crystal needs indices [n_o, n_e]');
      const ax = cr.axis || [0, 0, 1], a0 = m3v(rot, ax), an = Math.hypot(...a0);
      if (!(an > 0)) throw new Error('the optic axis must not be zero');
      const a = a0.map((x) => x / an), eo = mul(n[0], n[0]), ee = mul(n[1], n[1]), de = sub(ee, eo);
      const eps = [0, 1, 2].map((i) => [0, 1, 2].map((j) => add(sc(de, a[i] * a[j]), i === j ? eo : ZERO)));
      return { eps, axis: a, sel, g: gyration(cr, n[0][0], wl) };
    }
    if (kind === 'biaxial') {
      if (n.length !== 3) throw new Error('a biaxial crystal needs indices [n_x, n_y, n_z]');
      if (sel === 'o' || sel === 'e') throw new Error('biaxial crystals have no ordinary ray: use mode slow or fast');
      const e = cr.euler || [0, 0, 0], rd = Math.PI / 180, R = m3mul(rot, m3mul(m3mul(rotZ(e[0] * rd), rotY(e[1] * rd)), rotZ(e[2] * rd)));
      const eps = [0, 1, 2].map((i) => [0, 1, 2].map((j) => { let t = ZERO; for (let k = 0; k < 3; k++) t = add(t, sc(mul(n[k], n[k]), R[i][k] * R[j][k])); return t; }));
      const nm = Math.sqrt(add(add(mul(n[0], n[0]), mul(n[1], n[1])), mul(n[2], n[2]))[0] / 3);
      return { eps, axis: null, sel, g: gyration(cr, nm, wl) };
    }
    throw new Error("unknown crystal kind '" + kind + "' (uniaxial or biaxial)");
  }
  function toFrame(eps, R) {
    return [0, 1, 2].map((i) => [0, 1, 2].map((j) => { let t = ZERO; for (let k = 0; k < 3; k++) for (let l = 0; l < 3; l++) t = add(t, sc(eps[k][l], R[k][i] * R[l][j])); return t; }));
  }
  function sideModes(side, R, alpha) {
    const s = sVector(alpha, 0, null);
    if (side.iso) { const n2 = mul(side.iso, side.iso); return modes([[n2, ZERO, ZERO], [ZERO, n2, ZERO], [ZERO, ZERO, n2]], alpha, 0, s); }
    const ef = toFrame(side.cr.eps, R), m0 = modes(ef, alpha, 0, s), g = side.cr.g || 0;
    if (g === 0) return m0;
    const khat = (q) => { const v = [alpha, 0, q[0]], n = Math.hypot(...v); return v.map((x) => x / n); };
    const gy = (k) => { const m = ef.map((r) => r.slice()), i = (x) => [0, g * x];
      m[0][1] = add(m[0][1], i(-k[2])); m[0][2] = add(m[0][2], i(k[1])); m[1][0] = add(m[1][0], i(k[2])); m[1][2] = add(m[1][2], i(-k[0])); m[2][0] = add(m[2][0], i(-k[1])); m[2][1] = add(m[2][1], i(k[0])); return m; };
    const kf = khat(sc(add(m0.q[0], m0.q[1]), 0.5)), kb = khat(sc(add(m0.q[2], m0.q[3]), 0.5));
    const mf = modes(gy(kf), alpha, 0, s), mb = modes(gy(kb), alpha, 0, s);
    return { q: [mf.q[0], mf.q[1], mb.q[2], mb.q[3]], e: [mf.e[0], mf.e[1], mb.e[2], mb.e[3]], h: [mf.h[0], mf.h[1], mb.h[2], mb.h[3]] };
  }
  function inv4cx(a) {
    const m = a.map((r) => r.slice()), o = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? [1, 0] : ZERO)));
    for (let col = 0; col < 4; col++) {
      let p = col;
      for (let r = col + 1; r < 4; r++) if (abs(m[r][col]) > abs(m[p][col])) p = r;
      if (!(abs(m[p][col]) > 1e-300)) throw new Error('singular layer matrix');
      let t = m[col]; m[col] = m[p]; m[p] = t; t = o[col]; o[col] = o[p]; o[p] = t;
      const piv = m[col][col];
      for (let k = 0; k < 4; k++) { m[col][k] = div(m[col][k], piv); o[col][k] = div(o[col][k], piv); }
      for (let r = 0; r < 4; r++) if (r !== col) { const f = m[r][col]; if (f[0] !== 0 || f[1] !== 0) for (let k = 0; k < 4; k++) { const a1 = m[col][k], b1 = o[col][k]; m[r][k] = sub(m[r][k], mul(f, a1)); o[r][k] = sub(o[r][k], mul(f, b1)); } }
    }
    return o;
  }
  const mul4cx = (a, b) => [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => { let t = ZERO; for (let k = 0; k < 4; k++) t = add(t, mul(a[i][k], b[k][j])); return t; }));
  function stackMatrix(stack, R, alpha) {
    let t = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? [1, 0] : ZERO)));
    const s = sVector(alpha, 0, null);
    for (const [eps, d] of stack.layers) {
      const m = modes(toFrame(eps, R), alpha, 0, s), k0d = 2 * Math.PI * d / (stack.wl * 1000);
      const psi = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i < 2 ? m.e[j][i] : m.h[j][i - 2])));
      const pinv = inv4cx(psi);
      const pd = psi.map((row) => row.map((x, j) => mul(x, cexp(mul([0, -1], sc(m.q[j], k0d))))));
      t = mul4cx(t, mul4cx(pd, pinv));
    }
    return t;
  }
  function solve4c(m, b) {
    for (let col = 0; col < 4; col++) {
      let p = col;
      for (let r = col + 1; r < 4; r++) if (abs(m[r][col]) > abs(m[p][col])) p = r;
      if (!(abs(m[p][col]) > 1e-300)) throw new Error('singular crystal interface');
      let t = m[col]; m[col] = m[p]; m[p] = t; t = b[col]; b[col] = b[p]; b[p] = t;
      for (let r = col + 1; r < 4; r++) {
        const f = div(m[r][col], m[col][col]);
        for (let k = col; k < 4; k++) m[r][k] = sub(m[r][k], mul(f, m[col][k]));
        b[r] = sub(b[r], mul(f, b[col]));
      }
    }
    const x = [ZERO, ZERO, ZERO, ZERO];
    for (let col = 3; col >= 0; col--) { let t = b[col]; for (let k = col + 1; k < 4; k++) t = sub(t, mul(m[col][k], x[k])); x[col] = div(t, m[col][col]); }
    return x;
  }
  function frameFor(kvec, eta) {
    const kt = vsub(kvec, vsc(eta, dot(kvec, eta))), ktn = Math.hypot(...kt);
    let u;
    if (ktn > 1e-12) u = vsc(kt, 1 / ktn);
    else { let t = vsub([1, 0, 0], vsc(eta, eta[0])); if (Math.hypot(...t) < 1e-6) t = vsub([0, 1, 0], vsc(eta, eta[1])); u = unit(t); }
    const v = cross(eta, u);
    return { R: [[u[0], v[0], eta[0]], [u[1], v[1], eta[1]], [u[2], v[2], eta[2]]], alpha: ktn > 1e-12 ? ktn : 0 };
  }
  const rtC = (R, v) => [0, 1, 2].map((i) => add(add(sc(v[0], R[0][i]), sc(v[1], R[1][i])), sc(v[2], R[2][i])));
  const rC = (R, v) => [0, 1, 2].map((i) => add(add(sc(v[0], R[i][0]), sc(v[1], R[i][1])), sc(v[2], R[i][2])));
  const poyZ = (e, h) => sub(mul(e[0], conj(h[1])), mul(e[1], conj(h[0])))[0];
  function crystalSplit(inc, kvec, eIn, eta, out, stack) {
    const { R, alpha } = frameFor(kvec, eta), a = sideModes(inc, R, alpha), b = sideModes(out, R, alpha);
    const tm = stack && stack.layers.length ? stackMatrix(stack, R, alpha) : null;
    let incf;
    if (inc.cr && eIn) { const ef = rtC(R, eIn), kf = [[alpha, 0], ZERO, [dot(kvec, eta), 0]]; incf = [[ef, ccross(kf, ef)]]; }
    else incf = [[a.e[0], a.h[0]], [a.e[1], a.h[1]]];
    const amps = incf.map(([e, h]) => {
      const cols = [[a.e[2], a.h[2], 1], [a.e[3], a.h[3], 1], [b.e[0], b.h[0], -1], [b.e[1], b.h[1], -1]];
      const m = [[], [], [], []];
      cols.forEach(([ee, hh, sg], j) => {
        let v = [ee[0], ee[1], hh[0], hh[1]];
        if (tm && sg < 0) v = [0, 1, 2, 3].map((i) => { let t = ZERO; for (let k = 0; k < 4; k++) t = add(t, mul(tm[i][k], v[k])); return t; });
        for (let i = 0; i < 4; i++) m[i][j] = sc(v[i], sg);
      });
      return solve4c(m, [neg(e[0]), neg(e[1]), neg(h[0]), neg(h[1])]);
    });
    return { R, alpha, a, b, inc: incf, amps };
  }
  function selectIn(b, idx, alpha, cr, sel, R) {
    const [i0, i1] = idx;
    if (sel === 'o' || sel === 'e') {
      const ax = cr.axis || [0, 0, 1], af = [0, 1, 2].map((i) => R[0][i] * ax[0] + R[1][i] * ax[1] + R[2][i] * ax[2]);
      const ov = (j) => abs(add(add(sc(b.e[j][0], af[0]), sc(b.e[j][1], af[1])), sc(b.e[j][2], af[2])));
      const o = ov(i0) <= ov(i1) ? i0 : i1;
      return sel === 'o' ? o : o === i0 ? i1 : i0;
    }
    const nn_ = (j) => Math.sqrt(alpha * alpha + b.q[j][0] * b.q[j][0]), slow = nn_(i0) >= nn_(i1) ? i0 : i1;
    return sel === 'slow' ? slow : slow === i0 ? i1 : i0;
  }
  const selectMode = (b, alpha, cr, R) => selectIn(b, [0, 1], alpha, cr, cr.sel, R);
  const evanQ = (q) => Math.abs(q[1]) > 1e-9 * (1 + abs(q));
  function crystalBuild(sp, inc, eIn, kUnit, which, mirror, tir, selOut) {
    const R = sp.R, a = sp.a, b = sp.b, [w, m0] = which;
    let reflect, md, mi, fields;
    if (w === 'reflIso') { reflect = true; md = a; mi = 2; fields = sp.amps.map((t) => [0, 1, 2].map((i) => add(mul(a.e[2][i], t[0]), mul(a.e[3][i], t[1])))); }
    else if (w === 'refl') { reflect = true; md = a; mi = m0; fields = sp.amps.map((t) => a.e[mi].map((x) => mul(x, t[mi - 2]))); }
    else if (w === 'transIso') { reflect = false; md = b; mi = 0; fields = sp.amps.map((t) => [0, 1, 2].map((i) => add(mul(b.e[0][i], t[2]), mul(b.e[1][i], t[3])))); }
    else { reflect = false; md = b; mi = m0; fields = sp.amps.map((t) => b.e[mi].map((x) => mul(x, t[2 + mi]))); }
    const kf = [sp.alpha, 0, md.q[mi][0]], kg = m3v(R, kf), nOut = Math.hypot(...kg), kOut = vsc(kg, 1 / nOut);
    const e = md.e[mi], h = md.h[mi];
    const sv = m3v(R, [sub(mul(e[1], conj(h[2])), mul(e[2], conj(h[1])))[0], sub(mul(e[2], conj(h[0])), mul(e[0], conj(h[2])))[0], sub(mul(e[0], conj(h[1])), mul(e[1], conj(h[0])))[0]]);
    const svn = Math.hypot(...sv), dirOut = svn > 0 ? vsc(sv, 1 / svn) : kOut;
    const sIn0 = poyZ(sp.inc[0][0], sp.inc[0][1]), flux = Math.abs(sIn0) > 0 ? Math.abs(poyZ(md.e[mi], md.h[mi]) / sIn0) : 0;
    const cvr = (v) => v.map((x) => [x, 0]), outer = (p, bc) => p.map((x) => bc.map((y) => mul(x, y))), cj = (v) => v.map(conj);
    let P;
    if (inc.cr && eIn) {
      const kin = cvr(kUnit), proj = add(add(mul(conj(eIn[0]), kin[0]), mul(conj(eIn[1]), kin[1])), mul(conj(eIn[2]), kin[2]));
      const wv = kin.map((x, i) => sub(x, mul(eIn[i], proj))), wn = hnorm(wv);
      P = outer(rC(R, fields[0]), cj(eIn));
      if (wn > 1e-12) { const W = outer(cvr(kOut), cj(wv.map((x) => sc(x, 1 / wn)))); P = P.map((r, i) => r.map((x, j) => add(x, W[i][j]))); }
    } else {
      const sg = rC(R, sp.a.e[0]).map((x) => [x[0], 0]), pg0 = rC(R, sp.a.e[1]).map((x) => [x[0], 0]), pn = hnorm(pg0), pg = pg0.map((x) => sc(x, 1 / pn));
      const A = outer(rC(R, fields[0]), sg), B = outer(rC(R, fields[1]), pg), K = outer(cvr(kOut), cvr(kUnit));
      P = A.map((r, i) => r.map((x, j) => add(add(x, B[i][j]), K[i][j])));
    }
    const eOut = w === 'refl' ? rC(R, a.e[m0]) : w === 'trans' ? rC(R, b.e[m0]) : null;
    return { kOut, nOut, dirOut, eOut, prt: P, flux, interaction: !reflect ? 'refract' : mirror ? 'reflect' : tir ? 'tir' : 'reflect', selOut };
  }
  function crystalInteract(inc, kUnit, nIn, eIn, eta, out, stack, mirror, reflSel) {
    const sp = crystalSplit(inc, vsc(kUnit, nIn), eIn, eta, out, stack), R = sp.R, a = sp.a, b = sp.b;
    const tir = !mirror && evanQ(b.q[0]) && evanQ(b.q[1]);
    let which, selOut = null;
    if (mirror || tir) {
      if (inc.iso) which = ['reflIso', 2];
      else {
        const sel = reflSel || inc.cr.sel, m = selectIn(a, [2, 3], sp.alpha, inc.cr, sel, R);
        if (evanQ(a.q[m])) throw new Error('the reflected crystal mode is evanescent here');
        which = ['refl', m]; selOut = sel;
      }
    } else if (out.iso) which = ['transIso', 0];
    else {
      const m = selectMode(b, sp.alpha, out.cr, R);
      if (evanQ(b.q[m])) throw new Error('the traced crystal mode is evanescent here');
      which = ['trans', m];
    }
    return crystalBuild(sp, inc, eIn, kUnit, which, mirror, tir, selOut);
  }
  function crystalLabel(md, idx, alpha, cr, R, m) {
    if (cr.axis) return selectIn(md, idx, alpha, cr, 'o', R) === m ? 'o' : 'e';
    return selectIn(md, idx, alpha, cr, 'slow', R) === m ? 'slow' : 'fast';
  }
  function crystalChildren(inc, kUnit, nIn, eIn, eta, out, stack, mirror) {
    const sp = crystalSplit(inc, vsc(kUnit, nIn), eIn, eta, out, stack), R = sp.R, a = sp.a, b = sp.b;
    const tir = !mirror && evanQ(b.q[0]) && evanQ(b.q[1]), v = [];
    if (inc.iso) { if (!evanQ(a.q[2])) v.push([crystalBuild(sp, inc, eIn, kUnit, ['reflIso', 2], mirror, tir, null), null]); }
    else for (const m of [2, 3]) if (!evanQ(a.q[m])) { const l = crystalLabel(a, [2, 3], sp.alpha, inc.cr, R, m); v.push([crystalBuild(sp, inc, eIn, kUnit, ['refl', m], mirror, tir, l), l]); }
    if (out.iso) { if (!evanQ(b.q[0])) v.push([crystalBuild(sp, inc, eIn, kUnit, ['transIso', 0], mirror, tir, null), null]); }
    else for (const m of [0, 1]) if (!evanQ(b.q[m])) { const l = crystalLabel(b, [0, 1], sp.alpha, out.cr, R, m); v.push([crystalBuild(sp, inc, eIn, kUnit, ['trans', m], mirror, tir, null), l]); }
    return v;
  }
  function coatingLayers(s, rc0, k, ng) {
    const rc = taperCoating(s, rc0, ng);
    let out;
    if (rc.isotropic) out = rc.iso.map((l) => { const n2 = mul(l.n, l.n); return [[[n2, ZERO, ZERO], [ZERO, n2, ZERO], [ZERO, ZERO, n2]], l.d]; });
    else {
      const xr = [s.rot[0][0], s.rot[1][0], s.rot[2][0]];
      let xt = vsub(xr, vsc(ng, dot(xr, ng)));
      if (norm(xt) < 1e-9) { const yr = [s.rot[0][1], s.rot[1][1], s.rot[2][1]]; xt = vsub(yr, vsc(ng, dot(yr, ng))); }
      xt = unit(xt);
      const yt = cross(ng, xt), T = [[xt[0], yt[0], ng[0]], [xt[1], yt[1], ng[1]], [xt[2], yt[2], ng[2]]];
      out = rc.aniso.map((l) => [[0, 1, 2].map((i) => [0, 1, 2].map((j) => { let t = ZERO; for (let a = 0; a < 3; a++) for (let bb = 0; bb < 3; bb++) t = add(t, sc(l.eps[a][bb], T[i][a] * T[j][bb])); return t; })), l.d]);
    }
    if (dot(k, ng) < 0) out.reverse();
    return out;
  }

  function prepare(sys, wl) {
    const crystals = sys.surfaces.map((s) => { if (!s.crystal || s.mirror) return null; try { return { ok: resolveCrystal(s.crystal, s.rot, wl) }; } catch (e) { return { err: e.message }; } });
    const nAfter = sys.surfaces.map((s) => (s.crystal && !s.mirror && (s.crystal.indices || []).length ? index(s.crystal.indices[0], wl) : index(s.material, wl)));
    return { sys, wl, nAmbient: index(sys.ambient, wl), nAfter, coatings: sys.surfaces.map((s) => resolveCoating(s.coating, wl)), crystals, gratings: sys.surfaces.map((s) => resolveGrating(s.grating, wl)), gcache: new Map() };
  }
  /** geo: geometry only (no coatings, PRT or Jones) outside crystals: the polarization fields of the hits are null. */
  // ───────── stress birefringence (mirrors stress.rs) ─────────
  function stressLocal(st, x, y) {
    if (st.kind === 'radial') {
      const rr = Math.hypot(x, y);
      if (rr < 1e-12) return [0, [1, 0, 0]];
      const r0 = typeof st.radius === 'number' ? st.radius : 10, p = typeof st.power === 'number' ? st.power : 2;
      return [st.nm_per_cm * Math.pow(rr / r0, p), [x / rr, y / rr, 0]];
    }
    const a = (st.angle_deg || 0) * Math.PI / 180;
    return [st.nm_per_cm, [Math.cos(a), Math.sin(a), 0]];
  }
  function stressSegment(st, s, a, b, k, wl) {
    const len = norm(vsub(b, a)), n = st.kind === 'uniform' ? 1 : 8;
    let P = cm3I();
    for (let j = 0; j < n; j++) {
      const f = (j + 0.5) / n, m = m3v(s.rotT, vsub(vadd(a, vsc(vsub(b, a), f)), s.origin));
      const [bb, axl] = stressLocal(st, m[0], m[1]), ax = m3v(s.rot, axl), tr = vsub(ax, vsc(k, dot(k, ax))), tn = norm(tr);
      if (tn < 1e-12 || bb === 0) continue;
      const u = vsc(tr, 1 / tn), v = cross(k, u), delta = 2 * Math.PI * bb * 1e-7 * (len / n) * 1000 / wl;
      const es = [Math.cos(0.5 * delta), Math.sin(0.5 * delta)], ef = [Math.cos(0.5 * delta), -Math.sin(0.5 * delta)];
      const q = [0, 1, 2].map((r) => [0, 1, 2].map((c) => add(add([k[r] * k[c], 0], sc(es, u[r] * u[c])), sc(ef, v[r] * v[c]))));
      P = cm3mul(q, P);
    }
    return P;
  }
  // ───────── gradient-index media (mirrors grin.rs) ─────────
  const GRIN_STEP_MM = 0.05, GRIN_MAX_STEPS = 400000, GRIN_BISECT = 60, GRIN_VIA_EVERY = 8, GRIN_VIA_MAX = 2000;
  function grinIndex(g, n0, p) {
    const r2 = p[0] * p[0] + p[1] * p[1], z = p[2];
    return n0 + r2 * ((g.nr2 || 0) + r2 * ((g.nr4 || 0) + r2 * (g.nr6 || 0))) + z * ((g.nz1 || 0) + z * ((g.nz2 || 0) + z * (g.nz3 || 0)));
  }
  function grinD(g, n0, p) {
    const r2 = p[0] * p[0] + p[1] * p[1], z = p[2], n = grinIndex(g, n0, p);
    const gr = 2 * (g.nr2 || 0) + r2 * (4 * (g.nr4 || 0) + r2 * 6 * (g.nr6 || 0)), gz = (g.nz1 || 0) + z * (2 * (g.nz2 || 0) + z * 3 * (g.nz3 || 0));
    return [n * gr * p[0], n * gr * p[1], n * gz];
  }
  function grinStep(g, n0, r, t, dt) {
    const a = vsc(grinD(g, n0, r), dt);
    const b = vsc(grinD(g, n0, vadd(vadd(r, vsc(t, dt / 2)), vsc(a, dt / 8))), dt);
    const c = vsc(grinD(g, n0, vadd(vadd(r, vsc(t, dt)), vsc(b, dt / 2))), dt);
    const r1 = [0, 1, 2].map((i) => r[i] + (t[i] + (a[i] + b[i] * 2) / 6) * dt);
    const t1 = [0, 1, 2].map((i) => t[i] + (a[i] + b[i] * 4 + c[i]) / 6);
    return [r1, t1];
  }
  function rotationBetween(a, b) {
    const v = cross(a, b), c = dot(a, b);
    if (1 + c < 1e-15) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const K = [[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]], K2 = m3mul(K, K);
    return [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + K[i][j] + K2[i][j] / (1 + c)));
  }
  function grinChordHit(rot, org, target, a, b) {
    const d = vsub(b, a), len = norm(d);
    if (!(len > 0)) return null;
    const u = vsc(d, 1 / len);
    const o = m3v(target.rotT, vsub(vadd(org, m3v(rot, a)), target.origin)), du = m3v(target.rotT, m3v(rot, u));
    const h = intersect(target, o, du);
    return h && h.t >= 0 && h.t <= len ? { t: h.t, p: h.p, n: h.n, u } : null;
  }
  function grinPropagate(g, rot, org, n0, r, k, target) {
    const rt = m3T(rot);
    let p = m3v(rt, vsub(r, org)), kd = m3v(rt, k), t = vsc(kd, grinIndex(g, n0, p));
    const dt = (g.step_mm > 0 ? g.step_mm : GRIN_STEP_MM) / n0;
    let arc = 0, opl = 0, tr = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const via = [];
    for (let it = 0; it < GRIN_MAX_STEPS; it++) {
      const [p1, t1] = grinStep(g, n0, p, t, dt);
      if (grinChordHit(rot, org, target, p, p1)) {
        let lo = 0, hi = 1;
        for (let b = 0; b < GRIN_BISECT; b++) {
          const mid = 0.5 * (lo + hi), pm = grinStep(g, n0, p, t, dt * mid)[0];
          if (grinChordHit(rot, org, target, p, pm)) hi = mid; else lo = mid;
        }
        const [ph, th] = grinStep(g, n0, p, t, dt * hi);
        const h = grinChordHit(rot, org, target, p, ph);
        if (!h) return null;
        const pe = vadd(p, vsc(h.u, h.t)), ne = grinIndex(g, n0, pe);
        opl += h.t * (grinIndex(g, n0, p) + 4 * grinIndex(g, n0, vadd(p, vsc(h.u, h.t / 2))) + ne) / 6;
        arc += h.t;
        const ke = vsc(th, 1 / norm(th));
        tr = m3mul(rotationBetween(kd, ke), tr);
        return { arc, opl, p: h.p, n: h.n, kEnd: m3v(rot, ke), nEnd: ne, transport: m3mul(m3mul(rot, tr), rt), via };
      }
      const len = norm(vsub(p1, p));
      opl += len * (grinIndex(g, n0, p) + 4 * grinIndex(g, n0, vsc(vadd(p, p1), 0.5)) + grinIndex(g, n0, p1)) / 6;
      arc += len;
      const k1 = vsc(t1, 1 / norm(t1));
      tr = m3mul(rotationBetween(kd, k1), tr);
      p = p1; t = t1; kd = k1;
      if ((it + 1) % GRIN_VIA_EVERY === 0 && via.length < GRIN_VIA_MAX) via.push(vadd(org, m3v(rot, p)));
    }
    return null;
  }
  // start point, then each intercept preceded by the points of a curved (GRIN) path
  function pathPoints(r0, hits) { const out = [r0]; for (const h of hits) { if (h.via) for (const q of h.via) out.push(q); out.push(h.r); } return out; }
  // internal transmittance of a straight path of t mm in a medium of index n = [n, κ]: exp(−4πκt/λ)
  function bulkTransmittance(n, t, wl) { return n[1] > 0 && t > 0 ? Math.exp(-4 * Math.PI * n[1] * t * 1000 / wl) : 1; }
  // lean: only what the end of the ray needs (positions, directions, optical path, PRT matrix, flux), without each
  // hit's cumulative Jones matrix and geometric transform (isotropic surfaces)
  function trace(prep, r0, k0, geo, lean) {
    const kk = unit(k0);
    let r = r0, k = kk, prtCum = cm3I(), qCum = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], oplCum = 0, fluxCum = 1, first = null, nCur = prep.nAmbient;
    let cryCur = null, dir = kk, eCur = null, stressCur = null, grinCur = null;
    const hits = []; let status = { status: 'ok' };
    for (let i = 0; i < prep.sys.surfaces.length; i++) {
      const s = prep.sys.surfaces[i];
      if (s.nonseq || s.mode === 'pass') continue;
      // through a gradient-index medium: a curved path to this surface
      let grinOpl = null, grinHit = null, grinVia = null;
      if (grinCur !== null) {
        const sj = prep.sys.surfaces[grinCur];
        const g = sj.grin ? grinPropagate(sj.grin, sj.rot, sj.origin, prep.nAfter[grinCur][0], r, k, s) : null;
        if (!g) { status = { status: 'missed', at: i }; break; }
        if (!geo) prtCum = cm3mul(g.transport.map((row) => row.map((x) => [x, 0])), prtCum);
        qCum = m3mul(g.transport, qCum);
        k = g.kEnd; dir = g.kEnd; nCur = [g.nEnd, nCur[1]];
        grinOpl = g.opl; grinHit = { t: g.arc, p: g.p, n: g.n }; grinVia = g.via;
      }
      const nIn = nCur; let nOut = prep.nAfter[i];
      const hit = grinHit || intersect(s, m3v(s.rotT, vsub(r, s.origin)), m3v(s.rotT, dir));
      if (!hit) { status = { status: 'missed', at: i }; break; }
      const segOpl = grinOpl !== null ? grinOpl : nIn[0] * hit.t;
      // entering a gradient-index medium: the index where the ray enters
      if (s.grin && !(prep.crystals && prep.crystals[i])) nOut = [grinIndex(s.grin, nOut[0], hit.p), nOut[1]];
      if (!apContains(s.ap, hit.p[0], hit.p[1])) { status = { status: 'vignetted', at: i }; break; }
      if (s.mode === 'absorb') { status = { status: 'absorbed', at: i }; break; }
      const pos = vadd(s.origin, m3v(s.rot, hit.p)), ng = m3v(s.rot, hit.n);
      let eta = ng;
      if (dot(eta, dir) < 0) eta = vsc(eta, -1);
      const cosI = Math.min(Math.max(dot(k, eta), -1), 1);
      // stress birefringence along the segment just travelled (isotropic media only)
      let Ps = null;
      if (stressCur !== null && grinCur === null && !geo && !cryCur) { const sj = prep.sys.surfaces[stressCur]; if (sj.stress) Ps = stressSegment(sj.stress, sj, r, pos, k, prep.wl); }
      if (Ps) prtCum = cm3mul(Ps, prtCum);
      const afterHit = (refracted, crystalAfter) => {
        const h = hits[hits.length - 1];
        if (Ps && h) { const js = jonesFromPrt(Ps, h.bi, h.bi); h.prt = cm3mul(h.prt, Ps); h.jones = m2mul(h.jones, js); }
        if (refracted) { stressCur = !crystalAfter && s.stress ? i : null; grinCur = !crystalAfter && s.grin ? i : null; }
      };
      const cz = prep.crystals ? prep.crystals[i] : null;
      if (cz && cz.err) { status = { status: 'unsupported', at: i }; break; }
      const cryNext = cz ? cz.ok : null;
      if (cryCur || cryNext) {
        let reflSel = null;
        if (s.reflect_mode) { try { reflSel = crystalSel(s.reflect_mode); } catch (e) { status = { status: 'unsupported', at: i }; break; } }
        const stack = { layers: coatingLayers(s, prep.coatings[i], k, ng), wl: prep.wl };
        let rf;
        try { rf = crystalInteract(cryCur ? { cr: cryCur } : { iso: nIn }, k, nIn[0], eCur, eta, cryNext && !s.mirror ? { cr: cryNext } : { iso: nOut }, stack, !!s.mirror, reflSel); }
        catch (e) { status = { status: 'evanescent', at: i }; break; }
        const reflecting = rf.interaction !== 'refract';
        const bi = basisIn(k, eta), bo = basisOut(bi, rf.kOut), P = rf.prt;
        const pr = (a, b) => { let t = ZERO; for (let ii = 0; ii < 3; ii++) for (let jj = 0; jj < 3; jj++) t = add(t, sc(P[ii][jj], a[ii] * b[jj])); return t; };
        const jones = [[pr(bo.s, bi.s), pr(bo.s, bi.p)], [pr(bo.p, bi.s), pr(bo.p, bi.p)]];
        const Q = m3mul(m3mul(bmat(bo), reflecting ? [[1, 0, 0], [0, -1, 0], [0, 0, 1]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]]), m3T(bmat(bi)));
        prtCum = cm3mul(P, prtCum); qCum = m3mul(Q, qCum); const bulk = bulkTransmittance(nIn, hit.t, prep.wl); fluxCum *= rf.flux * bulk;
        if (!first) first = bi;
        const jonesCum = jonesFromPrt(prtCum, first, bo);
        const opl = nIn[0] * dot(k, dir) * hit.t; oplCum += opl;
        let nA, cryAfter;
        if (reflecting) { if (cryCur) { nA = [rf.nOut, 0]; cryAfter = Object.assign({}, cryCur, { sel: rf.selOut || cryCur.sel }); } else { nA = nIn; cryAfter = null; } }
        else if (cryNext) { nA = [rf.nOut, 0]; cryAfter = cryNext; } else { nA = nOut; cryAfter = null; }
        const aoeC = Math.atan2(Math.hypot(...cross(rf.kOut, eta)), Math.abs(dot(rf.kOut, eta)));
        hits.push({ surface: i, name: s.name, interaction: rf.interaction, r: pos, normal: eta, k_in: k, k_out: rf.kOut, n_in: nIn, n_out: nA,
          aoi: Math.atan2(Math.hypot(...cross(k, eta)), dot(k, eta)), aoe: aoeC, bi, bo, jones, prt: P, prt_cum: prtCum, q: Q, q_cum: qCum,
          jones_cum: jonesCum, flux: rf.flux * bulk, flux_cum: fluxCum, path: hit.t, opl, opl_cum: oplCum, via: grinVia });
        if (geo) Object.assign(hits[hits.length - 1], { jones: null, prt: null, prt_cum: null, jones_cum: null });
        afterHit(!reflecting, !!cryAfter);
        r = pos; k = rf.kOut; dir = rf.dirOut; nCur = nA; cryCur = cryAfter; eCur = rf.eOut;
        continue;
      }
      if (prep.gratings[i]) {
        const reflecting = !!s.mirror;
        let gr;
        try { gr = gratingOrder(prep, i, s, hit.p, k, eta, nIn, nOut, reflecting, geo); } catch (e) { status = { status: 'unsupported', at: i }; break; }
        if (!gr) { status = { status: 'evanescent', at: i }; break; }
        const bi = basisIn(k, eta), bo = gr.bo, kOut = gr.kOut;
        if (reflecting) nOut = nIn;
        const Q = m3mul(m3mul(bmat(bo), reflecting ? [[1, 0, 0], [0, -1, 0], [0, 0, 1]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]]), m3T(bmat(bi)));
        let P = null, jonesCum = null;
        if (!geo) { P = prtMatrix(bi, bo, gr.jones); prtCum = cm3mul(P, prtCum); }
        const bulk = bulkTransmittance(nIn, hit.t, prep.wl); qCum = m3mul(Q, qCum); fluxCum *= gr.flux * bulk;
        if (!first) first = bi;
        if (!geo) jonesCum = jonesFromPrt(prtCum, first, bo);
        const opl = segOpl + gr.opl; oplCum += opl;
        hits.push({ surface: i, name: s.name, interaction: reflecting ? 'reflect' : 'refract', r: pos, normal: eta, k_in: k, k_out: kOut, n_in: nIn, n_out: nOut,
          aoi: Math.atan2(Math.hypot(...cross(k, eta)), dot(k, eta)), aoe: Math.acos(Math.min(Math.max(Math.abs(dot(kOut, eta)), -1), 1)), bi, bo, jones: gr.jones, prt: P, prt_cum: geo ? null : prtCum, q: Q, q_cum: qCum,
          jones_cum: jonesCum, flux: gr.flux * bulk, flux_cum: fluxCum, path: hit.t, opl, opl_cum: oplCum, via: grinVia });
        afterHit(!reflecting, false);
        r = pos; k = kOut; dir = kOut; nCur = nOut;
        continue;
      }
      let kOut, inter;
      const refl = () => unit(vsub(k, vsc(eta, 2 * dot(k, eta))));
      if (s.mirror) { kOut = refl(); inter = 'reflect'; }
      else {
        const mu = nIn[0] / nOut[0], disc = 1 - mu * mu * (1 - cosI * cosI);
        if (disc < 0) { kOut = refl(); inter = 'tir'; }
        else { kOut = unit(vadd(vsc(k, mu), vsc(eta, Math.sqrt(disc) - mu * cosI))); inter = 'refract'; }
      }
      const reflecting = inter !== 'refract';
      const bi = basisIn(k, eta), bo = basisOut(bi, kOut);
      let jones = null, P = null, jonesCum = null;
      if (!geo) {
        let film;
        try { film = evalTangent(s, prep.coatings[i], nIn, nOut, k, bi.s, ng); } catch (e) { status = { status: 'coating_error', at: i }; break; }
        jones = reflecting ? film.r : film.t;
      }
      if (reflecting) nOut = nIn;
      const cosO = Math.abs(dot(kOut, eta));
      const flux = (reflecting ? 1 : nIn[0] * cosI > 0 ? (nOut[0] * cosO) / (nIn[0] * cosI) : 0) * bulkTransmittance(nIn, hit.t, prep.wl);
      // the geometric transform Q is only reported with the polarization record; a geometric trace skips it
      const Q = geo || lean ? null : m3mul(m3mul(bmat(bo), reflecting ? [[1, 0, 0], [0, -1, 0], [0, 0, 1]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]]), m3T(bmat(bi)));
      if (!geo) { P = prtMatrix(bi, bo, jones); prtCum = cm3mul(P, prtCum); if (Q) qCum = m3mul(Q, qCum); }
      fluxCum *= flux;
      if (!first) first = bi;
      if (!geo && !lean) jonesCum = jonesFromPrt(prtCum, first, bo);
      const opl = segOpl; oplCum += opl;
      hits.push({ surface: i, name: s.name, interaction: inter, r: pos, normal: eta, k_in: k, k_out: kOut, n_in: nIn, n_out: nOut,
        aoi: Math.atan2(Math.hypot(...cross(k, eta)), dot(k, eta)), aoe: Math.acos(Math.min(Math.max(cosO, -1), 1)), bi, bo, jones, prt: P, prt_cum: prtCum, q: Q, q_cum: qCum,
        jones_cum: jonesCum, flux, flux_cum: fluxCum, path: hit.t, opl, opl_cum: oplCum, via: grinVia });
      if (geo) { const hh = hits[hits.length - 1]; hh.prt_cum = null; }
      afterHit(inter === 'refract', false);
      r = pos; k = kOut; dir = kOut; nCur = nOut;
    }
    return { start: r0, k0: kk, hits, status, end: { r, k } };
  }
  const pathOk = (p) => p.status.status === 'ok';
  /** The optional `surface` of a request (index into the prescription rows), or null for the image. */
  function surfaceArg(req, sys) {
    if (req.surface === undefined || req.surface === null) return null;
    const k = req.surface;
    if (!Number.isInteger(k) || k < 0 || k >= sys.surfaces.length) throw new Error('surface ' + k + ' out of range');
    if (sys.surfaces[k].nonseq) throw new Error('surface ' + k + ' is non-sequential');
    return k;
  }
  /** The hit on surface ks (null: the last hit of a ray that got through), or null if the ray did not reach it. */
  const hitAt = (p, ks) => (ks === null ? (pathOk(p) && p.hits.length ? p.hits[p.hits.length - 1] : null) : p.hits.find((h) => h.surface === ks) || null);
  /** The path up to and including hit h, as if it ended there. */
  const cutPath = (p, h) => (h ? { start: p.start, k0: p.k0, hits: p.hits.slice(0, p.hits.indexOf(h) + 1), status: { status: 'ok' }, end: { r: h.r, k: h.k_out } } : p);
  const pathT = (p) => (p.hits.length ? meanIntensity(p.hits[p.hits.length - 1].jones_cum) * p.hits[p.hits.length - 1].flux_cum : 1);
  function cumRetardance(first, h) {
    return retardance(jonesFromPrt(cm3mul(cm3(m3T(h.q_cum)), h.prt_cum), first.bi, first.bi));
  }

  // ───────── API (mirrors pt_api::call) ─────────
  function pupilPoints(pattern, radius, n) {
    n = Math.max(1, n | 0);
    const lin = (i) => (n === 1 ? 0 : radius * (2 * i / (n - 1) - 1));
    const pts = [];
    if (pattern === 'fan_x') for (let i = 0; i < n; i++) pts.push([lin(i), 0]);
    else if (pattern === 'cross') { for (let i = 0; i < n; i++) pts.push([0, lin(i)]); for (let i = 0; i < n; i++) pts.push([lin(i), 0]); }
    else if (pattern === 'grid') { for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) { const x = lin(ix), y = lin(iy); if (x * x + y * y <= radius * radius * (1 + 1e-12)) pts.push([x, y]); } }
    else for (let i = 0; i < n; i++) pts.push([0, lin(i)]);
    return pts;
  }
  const deg = 180 / Math.PI;
  const nn = (x) => (Number.isFinite(x) ? x : null);
  function transverseBasis(k) {
    let x = vsub([1, 0, 0], vsc(k, k[0]));
    if (norm(x) < 1e-9) x = vsub([0, 1, 0], vsc(k, k[1]));
    x = unit(x);
    return [x, cross(k, x)];
  }
  function inputState(req) {
    const j = req.polarization && req.polarization.jones;
    if (!j || !Array.isArray(j[0]) || !Array.isArray(j[1])) return null;
    return abs2(j[0]) + abs2(j[1]) === 0 ? null : [j[0], j[1]];
  }
  function ellipse(ea, eb) {
    const s0 = abs2(ea) + abs2(eb), s1 = abs2(ea) - abs2(eb), z = mul(ea, conj(eb));
    return [0.5 * Math.atan2(2 * mul(conj(ea), eb)[0], s1), 0.5 * Math.asin(Math.min(1, Math.max(-1, 2 * z[1] / Math.max(s0, 1e-300))))];
  }
  function propagateState(startK, h, st) {
    const [x, y] = transverseBasis(startK);
    const eIn = [0, 1, 2].map((i) => add(sc(st[0], x[i]), sc(st[1], y[i]))), e = cm3v(h.prt_cum, eIn);
    const t = (abs2(e[0]) + abs2(e[1]) + abs2(e[2])) * h.flux_cum / (abs2(st[0]) + abs2(st[1]));
    const [xo, yo] = transverseBasis(h.k_out), comp = (b) => add(add(sc(e[0], b[0]), sc(e[1], b[1])), sc(e[2], b[2]));
    const ex = comp(xo), ey = comp(yo), el = ellipse(ex, ey);
    return { e, t, psi: el[0] * deg, chi: el[1] * deg };
  }
  // ───────── non-sequential ray splitting (mirrors nonseq.rs) ─────────
  function buildScene(p, wl) {
    const sys = buildSystem(p), axis = trace(prepare(sys, wl), [0, 0, -1], [0, 0, 1]);
    const surfaces = [], known = [], nominal = [];
    let cur = [p.ambient, null], detector = 0;
    const same = (a, b) => norm(vsub(a.origin, b.origin)) < 1e-9 && Math.sqrt(a.rot.reduce((t, r, i) => t + r.reduce((u, x, j) => u + sq(x - b.rot[i][j]), 0), 0)) < 1e-9 && a.key === b.key;
    const after = (i) => { const s = sys.surfaces[i]; return s.crystal && !s.mirror ? [(s.crystal.indices || [])[0] || s.material, [s.crystal, s.rot]] : [s.material, null]; };
    sys.surfaces.forEach((s, i) => {
      if (s.mode === 'pass' && i + 1 !== sys.surfaces.length && !s.nonseq) return; // a non-sequential pass row is a screen
      if (s.nonseq) {
        const row = p.rows[i], n = sys.surfaces.length;
        const back = Number.isInteger(row.back_medium_of) && row.back_medium_of < n ? after(row.back_medium_of) : after(i);
        const front = Number.isInteger(row.front_medium_of) && row.front_medium_of < n ? after(row.front_medium_of) : row.front_material ? [row.front_material, null] : [p.ambient, null];
        surfaces.push({ s, front: front[0], back: back[0], frontCry: front[1], backCry: back[1], rows: [i] }); known.push([true, true]);
        return;
      }
      let idx = surfaces.findIndex((q) => !q.s.nonseq && same(q.s, s));
      if (idx < 0) { surfaces.push({ s, front: cur[0], back: cur[0], frontCry: cur[1], backCry: cur[1], rows: [] }); known.push([false, false]); idx = surfaces.length - 1; }
      const q = surfaces[idx], h = axis.hits.find((x) => x.surface === i);
      q.rows.push(i); detector = idx;
      const forward = h ? m3v(s.rotT, h.k_in)[2] >= 0 : true, reflected = h ? h.interaction !== 'refract' : s.mirror;
      const near = forward ? 'front' : 'back', far = forward ? 'back' : 'front', ni = forward ? 0 : 1, aft = after(i);
      const set = (side, m) => { q[side] = m[0]; q[side + 'Cry'] = m[1]; };
      if (!s.mirror) { set(near, cur); set(far, aft); known[idx] = [true, true]; }
      else { if (!known[idx][ni]) set(near, cur); if (!known[idx][1 - ni]) set(far, aft); }
      nominal.push([idx, reflected, s.grating ? Math.trunc(s.grating.order || 0) : null, false]);
      if (!s.mirror && !reflected) cur = aft;
    });
    nominal.pop();
    return { surfaces, detector, nominal, ambient: p.ambient };
  }
  function resolveSide(c, wl) {
    if (!c) return null;
    const cr = Object.assign({}, c[0], { mode: String(c[0].kind || 'uniaxial').toLowerCase() === 'biaxial' ? 'slow' : 'o' });
    try { return resolveCrystal(cr, c[1], wl); } catch (e) { return null; }
  }
  const prepareScene = (scene, wl) => ({ n: scene.surfaces.map((q) => [index(q.front, wl), index(q.back, wl)]), coatings: scene.surfaces.map((q) => resolveCoating(q.s.coating, wl)),
    cry: scene.surfaces.map((q) => [resolveSide(q.frontCry, wl), resolveSide(q.backCry, wl)]), wl, ambientN: index(scene.ambient, wl),
    gratings: scene.surfaces.map((q) => { try { return resolveGrating(q.s.grating, wl); } catch (e) { return { err: e.message }; } }), gcache: new Map() });
  const orderLabel = (m) => (m > 0 ? 'm=+' + m : 'm=' + m);
  // every propagating order of the grating on scene surface i (mirrors PreparedScene::grating_kids), or null without a grating
  function gratingKids(scene, sp, i, hitP, k, eta, forward, nIn, nOut, mirror) {
    const rg = sp.gratings[i];
    if (!rg) return null;
    if (rg.err) return [];
    const s = scene.surfaces[i].s, ideal = rg.g.model === 'ideal', out = [];
    const sides = ideal ? [mirror] : mirror ? [true] : [true, false];
    const N = Math.max(0, Math.min(40, Math.trunc(rg.g.harmonics === undefined ? 10 : rg.g.harmonics)));
    const ms = ideal ? [Math.trunc(rg.g.order || 0)] : Array.from({ length: 2 * N + 1 }, (_, j) => j - N);
    for (const refl of sides) for (const m of ms) {
      let go = null;
      try { go = gratingOrder(sp, i, s, hitP, k, eta, nIn, nOut, refl, false, m, sp.n[i][0], 2 * i + (forward ? 1 : 0)); } catch (e) { go = null; }
      if (go) out.push({ refl, m, go });
    }
    return out;
  }
  // scattered directions and weights (mirrors scatter::directions)
  function scatterDirs(sc, kSpec, eta, xref) {
    let t1 = vsub(xref, vsc(eta, dot(eta, xref)));
    if (norm(t1) < 1e-9) { const y = cross(eta, [1, 0, 0]); t1 = norm(y) > 1e-9 ? y : cross(eta, [0, 1, 0]); }
    t1 = unit(t1);
    const t2 = cross(eta, t1), sgn = dot(kSpec, eta) >= 0 ? 1 : -1, b0 = [dot(kSpec, t1), dot(kSpec, t2)];
    const rings = Math.min(Math.max(Math.trunc(sc.rings === undefined || sc.rings === null ? 4 : sc.rings), 1), 64), az = Math.min(Math.max(Math.trunc(sc.azimuths === undefined || sc.azimuths === null ? 12 : sc.azimuths), 1), 128);
    let cx, cy, rmax, bsdf;
    if (sc.model === 'gaussian') { const sg = Math.max(Math.sin((typeof sc.sigma_deg === 'number' ? sc.sigma_deg : 2) * (Math.PI / 180)), 1e-9); cx = b0[0]; cy = b0[1]; rmax = 3 * sg; bsdf = (r) => Math.exp(-(r * r) / (2 * sg * sg)); }
    else if (sc.model === 'harvey') { const sl = typeof sc.slope === 'number' ? sc.slope : -2, l = Math.max(typeof sc.rolloff === 'number' ? sc.rolloff : 0.01, 1e-9); cx = b0[0]; cy = b0[1]; rmax = 1 + Math.hypot(b0[0], b0[1]); bsdf = (r) => Math.pow(1 + (r / l) * (r / l), 0.5 * sl); }
    else { cx = 0; cy = 0; rmax = 1; bsdf = () => 1; }
    let edges;
    if (sc.model === 'harvey' && rings > 1) { const l = Math.min(Math.max(typeof sc.rolloff === 'number' ? sc.rolloff : 0.01, 1e-9), rmax); edges = [0]; for (let k = 0; k < rings; k++) edges.push(l * Math.pow(rmax / l, k / (rings - 1))); }
    else { edges = []; for (let k = 0; k <= rings; k++) edges.push(rmax * k / rings); }
    const dphi = 2 * Math.PI / az, out = [];
    let sum = 0;
    for (let i = 0; i < rings; i++) {
      const lo = edges[i], hi = edges[i + 1], r = 0.5 * (lo + hi), w = bsdf(r) * 0.5 * (hi * hi - lo * lo) * dphi;
      for (let j = 0; j < az; j++) {
        const ph = (j + 0.5) * dphi, bx = cx + r * Math.cos(ph), by = cy + r * Math.sin(ph), b2 = bx * bx + by * by;
        if (b2 >= 1) continue;
        out.push([vadd(vadd(vsc(t1, bx), vsc(t2, by)), vsc(eta, sgn * Math.sqrt(1 - b2))), w]); sum += w;
      }
    }
    if (sum > 0) for (const o of out) o[1] /= sum;
    return out;
  }
  function scatterBasis(bi, k) { let so = vsub(bi.s, vsc(k, dot(k, bi.s))); if (norm(so) < 1e-12) so = vsub(bi.p, vsc(k, dot(k, bi.p))); so = unit(so); return { s: so, p: cross(k, so), k }; }
  const scatterApplies = (sc, reflected, mirror) => (sc.side === 'reflect' ? reflected : sc.side === 'transmit' ? !reflected : sc.side === 'both' ? true : reflected || !mirror);
  function splitTrace(scene, sp, r0, k0, opt) {
    const [x0, y0] = transverseBasis(k0);
    const amp = (P, v) => { const e = cm3v(P, cv(v)); return abs2(e[0]) + abs2(e[1]) + abs2(e[2]); };
    const power = (P, flux) => {
      if (opt.state) { const e = cm3v(P, [0, 1, 2].map((i) => add(sc(opt.state[0], x0[i]), sc(opt.state[1], y0[i])))); return (abs2(e[0]) + abs2(e[1]) + abs2(e[2])) * flux / (abs2(opt.state[0]) + abs2(opt.state[1])); }
      return 0.5 * (amp(P, x0) + amp(P, y0)) * flux;
    };
    const out = [], stack = [{ r: r0, k: k0, prt: cm3I(), flux: 1, steps: [], points: [r0], depol: 0 }];
    let nodes = 0, truncated = false;
    while (stack.length) {
      const node = stack.pop();
      let best = null;
      scene.surfaces.forEach((q, i) => {
        const s = q.s;
        if (s.mode === 'pass' && i !== scene.detector) return;
        const h = intersectAfter(s, m3v(s.rotT, vsub(node.r, s.origin)), m3v(s.rotT, node.k), 1e-7);
        if (h && apContains(s.ap, h.p[0], h.p[1]) && (!best || h.t < best.h.t - 1e-9 * (1 + Math.abs(best.h.t)))) best = { h, i };
      });
      if (!best) continue;
      const i = best.i, s = scene.surfaces[i].s, hit = vadd(s.origin, m3v(s.rot, best.h.p)), points = node.points.concat([hit]);
      if (i === scene.detector) { out.push({ steps: node.steps, power: power(node.prt, node.flux), r: hit, k: node.k, points, depol: node.depol }); continue; }
      if (node.steps.length >= opt.maxHits || s.mode === 'absorb') continue;
      nodes++;
      if (nodes > opt.maxNodes) { truncated = true; break; }
      const ng = m3v(s.rot, best.h.n), forward = dot(node.k, ng) >= 0;
      const nIn = sp.n[i][forward ? 0 : 1], nOut = sp.n[i][forward ? 1 : 0], eta = forward ? ng : vsc(ng, -1);
      const cosI = Math.min(Math.max(dot(node.k, eta), -1), 1), bi = basisIn(node.k, eta);
      const gk = gratingKids(scene, sp, i, best.h.p, node.k, eta, forward, nIn, nOut, !!s.mirror);
      if (gk) {
        for (const g of gk) {
          const P = cm3mul(prtMatrix(bi, g.go.bo, g.go.jones), node.prt), flux = node.flux * g.go.flux;
          if (power(P, flux) >= opt.threshold) stack.push({ r: hit, k: g.go.kOut, prt: P, flux, steps: node.steps.concat([[i, g.refl, g.m, false]]), points, depol: node.depol });
        }
        continue;
      }
      let film;
      try { film = evalTangent(s, sp.coatings[i], nIn, nOut, node.k, bi.s, ng); } catch (e) { continue; }
      const spawn = (kOut, jones, flux, reflected, scattered, depol) => {
        const P = cm3mul(prtMatrix(bi, scattered ? scatterBasis(bi, kOut) : basisOut(bi, kOut), jones), node.prt);
        if (power(P, flux) >= opt.threshold) stack.push({ r: hit, k: kOut, prt: P, flux, steps: node.steps.concat([[i, reflected, null, scattered]]), points, depol });
      };
      const mirror = !!s.mirror, nscat = node.steps.filter((x) => x[3]).length, sc = s.scatter && nscat < opt.maxScatter ? s.scatter : null, xref = [s.rot[0][0], s.rot[1][0], s.rot[2][0]];
      const side = (kSpec, jones, flux, reflected) => {
        if (sc && scatterApplies(sc, reflected, mirror)) {
          spawn(kSpec, jones, flux * (1 - sc.tis), reflected, false, node.depol);
          const dp = 1 - (1 - node.depol) * (1 - (sc.depolarization || 0));
          for (const [ks, w] of scatterDirs(sc, kSpec, eta, xref)) spawn(ks, jones, flux * sc.tis * w, reflected, true, dp);
        } else spawn(kSpec, jones, flux, reflected, false, node.depol);
      };
      const mu = nIn[0] / nOut[0], disc = 1 - mu * mu * (1 - cosI * cosI);
      if (s.mode !== 'refract' || disc < 0) side(unit(vsub(node.k, vsc(eta, 2 * dot(node.k, eta)))), film.r, node.flux, true);
      if (disc >= 0 && s.mode !== 'reflect') { const kt = unit(vadd(vsc(node.k, mu), vsc(eta, Math.sqrt(disc) - mu * cosI))); side(kt, film.t, node.flux * (nOut[0] * Math.abs(dot(kt, eta))) / (nIn[0] * cosI), false); }
    }
    return { out, truncated };
  }
  const splitPower = (P, flux, x0, y0, state) => {
    const amp = (v) => { const e = cm3v(P, cv(v)); return abs2(e[0]) + abs2(e[1]) + abs2(e[2]); };
    if (state) { const e = cm3v(P, [0, 1, 2].map((i) => add(sc(state[0], x0[i]), sc(state[1], y0[i])))); return (abs2(e[0]) + abs2(e[1]) + abs2(e[2])) * flux / (abs2(state[0]) + abs2(state[1])); }
    return 0.5 * (amp(x0) + amp(y0)) * flux;
  };
  // nearest scene surface ahead (mirrors PreparedScene::nearest)
  // Bounding-volume hierarchy over the bounded scene surfaces (mirrors nonseq.rs Bvh; scenes of more than
  // SCENE_BVH_MIN surfaces). Boxes: see surface_box in nonseq.rs
  const SCENE_BVH_MIN = 24;
  function surfaceBox(s) {
    const ext = apExtent(s.ap);
    if (!ext || !Number.isFinite(ext[0]) || !Number.isFinite(ext[1]) || s.deform) return null;
    if (!['plane', 'conic', 'asphere', 'qcon'].includes(s.kind)) return null;
    const [hx, hy] = ext, rho = Math.hypot(hx, hy), c = s.c || 0, k = s.k || 0;
    let zlo = 0, zhi = 0;
    if (s.kind !== 'plane') {
      const M = 1024;
      for (let q = 0; q <= M; q++) {
        const r = rho * q / M, zs = [], arg = 1 - (1 + k) * c * c * r * r;
        // closed form for conics and even aspheres, and the traced sag (Q-con, and as a cross-check)
        if (s.kind !== 'qcon' && arg >= 0) {
          const r2 = r * r; let z = c * r2 / (1 + Math.sqrt(arg)), rp = r2 * r2;
          if (s.kind === 'asphere') for (const a of s.asph) { z += a * rp; rp *= r2; }
          zs.push(z);
        }
        const h = intersect(s, [r, 0, -(10 + 10 * rho)], [0, 0, 1]);
        if (h) zs.push(h.p[2]);
        for (const z of zs) if (Number.isFinite(z)) { zlo = Math.min(zlo, z); zhi = Math.max(zhi, z); }
      }
      if (c !== 0 && k > -1 && 1 / (Math.abs(c) * Math.sqrt(1 + k)) <= rho) { const z = 1 / (c * (1 + k)); zlo = Math.min(zlo, z); zhi = Math.max(zhi, z); }
    }
    const pad = 0.1 * (zhi - zlo) + 1e-3 * rho + 1e-9;
    const z0 = zlo - pad, z1 = zhi + pad, px = hx * 1.001 + 1e-9, py = hy * 1.001 + 1e-9;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const x of [-px, px]) for (const y of [-py, py]) for (const z of [z0, z1]) {
      const g = vadd(s.origin, m3v(s.rot, [x, y, z]));
      for (let q = 0; q < 3; q++) { lo[q] = Math.min(lo[q], g[q]); hi[q] = Math.max(hi[q], g[q]); }
    }
    return [lo, hi];
  }
  function sceneBvh(scene) {
    if (scene.bvh !== undefined) return scene.bvh;
    if (scene.surfaces.length <= SCENE_BVH_MIN) { scene.bvh = null; return null; }
    const unbounded = [], boxed = [];
    scene.surfaces.forEach((q, i) => { const b = surfaceBox(q.s); if (b) boxed.push([i, b[0], b[1]]); else unbounded.push(i); });
    const nodes = [], items = [];
    const split = (node, set) => {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], clo = lo.slice(), chi = hi.slice();
      for (const [, a, b] of set) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], a[k]); hi[k] = Math.max(hi[k], b[k]); const c = (a[k] + b[k]) * 0.5; clo[k] = Math.min(clo[k], c); chi[k] = Math.max(chi[k], c); }
      nodes[node].lo = lo; nodes[node].hi = hi;
      const ext = [chi[0] - clo[0], chi[1] - clo[1], chi[2] - clo[2]], axis = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
      if (set.length <= 4 || ext[axis] <= 0) { nodes[node].start = items.length; nodes[node].count = set.length; for (const q of set) items.push(q[0]); return; }
      set.sort((a, b) => (a[1][axis] + a[2][axis]) - (b[1][axis] + b[2][axis]) || a[0] - b[0]);
      const mid = set.length >> 1, left = nodes.length;
      nodes.push({ lo: null, hi: null, start: 0, count: 0 }, { lo: null, hi: null, start: 0, count: 0 });
      nodes[node].start = left; nodes[node].count = 0;
      split(left, set.slice(0, mid)); split(left + 1, set.slice(mid));
    };
    if (boxed.length) { nodes.push({ lo: null, hi: null, start: 0, count: 0 }); split(0, boxed); }
    scene.bvh = { nodes, items, unbounded };
    return scene.bvh;
  }
  function sceneNearest(scene, r, dir, keep) {
    const bvh = sceneBvh(scene);
    if (bvh) {
      // same rule as the scan below, for any visiting order: the nearer hit wins, and of hits within 1e-9 relative
      // the lower scene index
      let best = null;
      const test = (i) => {
        const s = scene.surfaces[i].s;
        if (s.mode === 'pass' && !keep(i)) return;
        const h = intersectAfter(s, m3v(s.rotT, vsub(r, s.origin)), m3v(s.rotT, dir), 1e-7);
        if (!h || !apContains(s.ap, h.p[0], h.p[1])) return;
        if (!best) { best = { h, i }; return; }
        const tol = 1e-9 * (1 + Math.abs(best.h.t));
        if (h.t < best.h.t - tol || (h.t <= best.h.t + tol && i < best.i)) best = { h, i };
      };
      for (const i of bvh.unbounded) test(i);
      if (bvh.nodes.length) {
        const inv = [1 / dir[0], 1 / dir[1], 1 / dir[2]];
        const enter = (n) => {
          let t0 = -Infinity, t1 = Infinity;
          for (let a = 0; a < 3; a++) {
            if (dir[a] === 0) { if (r[a] < n.lo[a] || r[a] > n.hi[a]) return null; continue; }
            const ta = (n.lo[a] - r[a]) * inv[a], tb = (n.hi[a] - r[a]) * inv[a];
            t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb));
          }
          return t1 >= t0 && t1 >= 0 ? t0 : null;
        };
        const stack = [0];
        while (stack.length) {
          const n = bvh.nodes[stack.pop()], t0 = enter(n);
          if (t0 === null) continue;
          const lim = best ? best.h.t : Infinity;
          if (t0 > lim + 1e-9 * (1 + Math.abs(lim))) continue;
          if (n.count > 0) { for (let q = n.start; q < n.start + n.count; q++) test(bvh.items[q]); }
          else stack.push(n.start + 1, n.start);
        }
      }
      return best;
    }
    let best = null;
    scene.surfaces.forEach((q, i) => {
      const s = q.s;
      if (s.mode === 'pass' && !keep(i)) return;
      const h = intersectAfter(s, m3v(s.rotT, vsub(r, s.origin)), m3v(s.rotT, dir), 1e-7);
      if (h && apContains(s.ap, h.p[0], h.p[1]) && (!best || h.t < best.h.t - 1e-9 * (1 + Math.abs(best.h.t)))) best = { h, i };
    });
    return best;
  }
  // every child of a node at scene surface i (mirrors PreparedScene::interact)
  function sceneInteract(scene, sp, node, best, hit, opl, points, maxScatter, az, pick = null) {
    const i = best.i, s = scene.surfaces[i].s, kids = [];
    const ng = m3v(s.rot, best.h.n), forward = dot(node.dir, ng) >= 0;
    const nOut = sp.n[i][forward ? 1 : 0], cryOut = sp.cry[i][forward ? 1 : 0], eta = forward ? ng : vsc(ng, -1), mirror = !!s.mirror, nIn = node.n;
    if (!node.cry && !cryOut) {
      const cosI = Math.min(Math.max(dot(node.k, eta), -1), 1), bi = basisIn(node.k, eta);
      const gk = gratingKids(scene, sp, i, best.h.p, node.k, eta, forward, nIn, nOut, mirror);
      if (gk) {
        for (const g of gk) kids.push({ r: hit, k: g.go.kOut, dir: g.go.kOut, n: g.refl ? nIn : nOut, cry: null, e: null, prt: cm3mul(prtMatrix(bi, g.go.bo, g.go.jones), node.prt), flux: node.flux * g.go.flux, opl: opl + g.go.opl, steps: node.steps.concat([{ surface: i, interaction: g.refl ? 'reflect' : 'refract', mode: orderLabel(g.m) }]), points, nscat: node.nscat, depol: node.depol });
        return kids;
      }
      let film;
      try { film = evalTangent(s, sp.coatings[i], nIn, nOut, node.k, bi.s, ng); } catch (e) { return kids; }
      const kr = unit(vsub(node.k, vsc(eta, 2 * dot(node.k, eta))));
      const mu = nIn[0] / nOut[0], disc = 1 - mu * mu * (1 - cosI * cosI), tir = !mirror && disc < 0;
      const sc0 = s.scatter && node.nscat < maxScatter ? s.scatter : null, x0 = [s.rot[0][0], s.rot[1][0], s.rot[2][0]];
      const xref = az === 0 ? x0 : vadd(vadd(vsc(x0, Math.cos(az)), vsc(cross(eta, x0), Math.sin(az))), vsc(eta, dot(eta, x0) * (1 - Math.cos(az))));
      const side = (kSpec, jones, flux, inter, n) => {
        const reflected = inter !== 'refract';
        const mk = (k, f, scattered, depol) => ({ r: hit, k, dir: k, n, cry: null, e: null, prt: cm3mul(prtMatrix(bi, scattered ? scatterBasis(bi, k) : basisOut(bi, k), jones), node.prt), flux: f, opl, steps: node.steps.concat([{ surface: i, interaction: inter, mode: scattered ? 'scatter' : null }]), points, nscat: node.nscat + (scattered ? 1 : 0), depol });
        if (sc0 && scatterApplies(sc0, reflected, mirror)) {
          kids.push(mk(kSpec, flux * (1 - sc0.tis), false, node.depol));
          const dp = 1 - (1 - node.depol) * (1 - (sc0.depolarization || 0));
          const dirs = scatterDirs(sc0, kSpec, eta, xref);
          // Monte Carlo: one direction drawn with probability w/W, carrying W (see nonseq.rs interact)
          if (pick === null) for (const [ks, w] of dirs) kids.push(mk(ks, flux * sc0.tis * w, true, dp));
          else {
            let wsum = 0; for (const d of dirs) wsum += d[1];
            if (dirs.length && wsum > 0) { let acc = 0, j = dirs.length - 1; for (let q = 0; q < dirs.length; q++) { acc += dirs[q][1]; if (pick * wsum < acc) { j = q; break; } } kids.push(mk(dirs[j][0], flux * sc0.tis * wsum, true, dp)); }
          }
        } else kids.push(mk(kSpec, flux, false, node.depol));
      };
      if (s.mode !== 'refract' || disc < 0) side(kr, film.r, node.flux, tir ? 'tir' : 'reflect', nIn);
      if (disc >= 0 && s.mode !== 'reflect') {
        const kt = unit(vadd(vsc(node.k, mu), vsc(eta, Math.sqrt(disc) - mu * cosI)));
        side(kt, film.t, node.flux * (nOut[0] * Math.abs(dot(kt, eta))) / (nIn[0] * cosI), 'refract', nOut);
      }
      return kids;
    }
    const stk = { layers: coatingLayers(s, sp.coatings[i], node.k, ng), wl: sp.wl };
    let cs;
    try { cs = crystalChildren(node.cry ? { cr: node.cry } : { iso: nIn }, node.k, node.n[0], node.e, eta, cryOut ? { cr: cryOut } : { iso: nOut }, stk, mirror); } catch (e) { return kids; }
    const anyT = cs.some(([rf]) => rf.interaction === 'refract');
    for (const [rf, lab] of cs) {
      const refl = rf.interaction !== 'refract';
      if ((s.mode === 'refract' && refl && anyT) || (s.mode === 'reflect' && !refl)) continue;
      const base = refl ? node.cry : cryOut, cry = base ? Object.assign({}, base, { sel: lab || base.sel }) : null;
      const n = cry ? [rf.nOut, 0] : refl ? nIn : nOut;
      kids.push({ r: hit, k: rf.kOut, dir: rf.dirOut, n, cry, e: rf.eOut, prt: cm3mul(rf.prt, node.prt), flux: node.flux * rf.flux, opl, steps: node.steps.concat([{ surface: i, interaction: rf.interaction, mode: lab }]), points, nscat: node.nscat, depol: node.depol });
    }
    return kids;
  }
  const sceneStart = (sp, r0, k0) => ({ r: r0, k: k0, dir: k0, n: sp.ambientN, cry: null, e: null, prt: cm3I(), flux: 1, opl: 0, steps: [], points: [r0], nscat: 0, depol: 0 });
  function splitPol(scene, sp, r0, k0in, opt, escape) {
    const k0 = unit(k0in), [x0, y0] = transverseBasis(k0), power = (P, flux) => splitPower(P, flux, x0, y0, opt.state);
    const res = { branches: [], dropped: 0, truncated: false }, det = scene.detector;
    const stack = [sceneStart(sp, r0, k0)];
    let nodes = 0;
    while (stack.length) {
      const node = stack.pop(), best = sceneNearest(scene, node.r, node.dir, (i) => i === det);
      const pw = power(node.prt, node.flux);
      if (!best) { res.branches.push({ steps: node.steps, power: pw, detected: false, absorbed: false, r: node.r, k: node.k, dir: node.dir, points: node.points.concat([vadd(node.r, vsc(node.dir, escape))]), prt: node.prt, flux: node.flux, opl: node.opl, depol: node.depol }); continue; }
      const i = best.i, s = scene.surfaces[i].s, hit = vadd(s.origin, m3v(s.rot, best.h.p)), points = node.points.concat([hit]);
      const opl = node.opl + node.n[0] * dot(node.k, node.dir) * best.h.t;
      if (i === det || s.mode === 'absorb') { const absorbed = i !== det; res.branches.push({ steps: node.steps, power: pw, detected: !absorbed, absorbed, r: hit, k: node.k, dir: node.dir, points, prt: node.prt, flux: node.flux, opl, depol: node.depol }); continue; }
      if (node.steps.length >= opt.maxHits) { res.dropped += pw; continue; }
      nodes++;
      if (nodes > opt.maxNodes) { res.truncated = true; break; }
      for (const child of sceneInteract(scene, sp, node, best, hit, opl, points, opt.maxScatter, 0)) {
        const pc = power(child.prt, child.flux);
        if (pc >= opt.threshold) stack.push(child); else res.dropped += pc;
      }
    }
    return res;
  }
  // one Monte Carlo walk (mirrors PreparedScene::walk)
  // `pass`: detector surfaces that record the ray (crossings) and let it go on; an absorbing surface with a scatter
  // model is a matte black wall (tis scatters back, the rest is absorbed there: absorbedAlong)
  function sceneWalk(scene, sp, r0, k0in, opt, detectors, rnd, escape, pass = []) {
    const k0 = unit(k0in), [x0, y0] = transverseBasis(k0), power = (P, flux) => splitPower(P, flux, x0, y0, opt.state);
    let node = sceneStart(sp, r0, k0), loss = 0, scale = 1;
    const crossings = [], absorbedAlong = [];
    const end = (kind, surface, r, k, local, pw, steps, points) => ({ end: kind, surface, r, k, local, power: pw, loss, steps, points, depol: node.depol, crossings, absorbedAlong });
    for (;;) {
      const pw = power(node.prt, node.flux) * scale, best = sceneNearest(scene, node.r, node.dir, (i) => detectors.includes(i) || pass.includes(i));
      if (!best) return end('escaped', null, node.r, node.k, [0, 0, 0], pw, node.steps, node.points.concat([vadd(node.r, vsc(node.dir, escape))]));
      const i = best.i, s = scene.surfaces[i].s, hit = vadd(s.origin, m3v(s.rot, best.h.p)), points = node.points.concat([hit]);
      const opl = node.opl + node.n[0] * dot(node.k, node.dir) * best.h.t;
      if (pass.includes(i) && !detectors.includes(i)) {
        crossings.push({ surface: i, local: best.h.p, k: node.k, power: pw, steps: node.steps.slice() });
        if (s.mode === 'pass') { node = Object.assign({}, node, { r: hit, opl, points }); continue; }
      }
      const sc = s.scatter;
      if (detectors.includes(i) || (s.mode === 'absorb' && !(sc && sc.tis > 0 && node.nscat < opt.maxScatter))) return end(detectors.includes(i) ? 'detected' : 'absorbed', i, hit, node.k, best.h.p, pw, node.steps, points);
      if (s.mode === 'absorb') {
        // matte black wall: scatter tis of the light back off the surface, absorb the rest here
        const ng = m3v(s.rot, best.h.n), eta = dot(node.dir, ng) >= 0 ? ng : vsc(ng, -1);
        const kr = unit(vsub(node.k, vsc(eta, 2 * dot(node.k, eta))));
        const az = 2 * Math.PI * rnd(), xr0 = [s.rot[0][0], s.rot[1][0], s.rot[2][0]];
        const xref = vadd(vadd(vsc(xr0, Math.cos(az)), vsc(cross(eta, xr0), Math.sin(az))), vsc(eta, dot(eta, xr0) * (1 - Math.cos(az))));
        const dirs = scatterDirs(sc, kr, eta, xref);
        let wsum = 0; for (const d of dirs) wsum += d[1];
        if (!dirs.length || !(wsum > 0)) return end('absorbed', i, hit, node.k, best.h.p, pw, node.steps, points);
        const u = rnd() * wsum;
        let acc = 0, pick = dirs.length - 1;
        for (let j = 0; j < dirs.length; j++) { acc += dirs[j][1]; if (u < acc) { pick = j; break; } }
        const ks = dirs[pick][0], bi = basisIn(node.k, eta), bo = scatterBasis(bi, ks);
        const prtS = cm3mul(prtMatrix(bi, bo, [[ONE, ZERO], [ZERO, ONE]]), node.prt);
        const flux = node.flux * Math.min(sc.tis, 1) * wsum, depol = 1 - (1 - node.depol) * (1 - (sc.depolarization || 0));
        node = { r: hit, k: ks, dir: ks, n: node.n, cry: null, e: null, prt: prtS, flux, opl, steps: node.steps.concat([{ surface: i, interaction: 'reflect', mode: 'scatter' }]), points, nscat: node.nscat + 1, depol };
        const pNow = power(node.prt, node.flux) * scale;
        absorbedAlong.push([i, Math.max(pw - pNow, 0)]);
        if (pNow < opt.threshold) {
          if (rnd() < 0.5) scale *= 2;
          else { loss += pNow; return end('lost', i, hit, node.k, best.h.p, 0, node.steps, node.points); }
        }
        continue;
      }
      if (node.steps.length >= opt.maxHits) return end('lost', i, hit, node.k, best.h.p, pw, node.steps, points);
      const az = s.scatter ? 2 * Math.PI * rnd() : 0, pickU = s.scatter ? rnd() : null;
      const kids = sceneInteract(scene, sp, node, best, hit, opl, points, opt.maxScatter, az, pickU);
      const pws = kids.map((c) => power(c.prt, c.flux) * scale);
      let total = 0; for (const x of pws) total += x;
      if (!kids.length || !(total > 0)) return end('absorbed', i, hit, node.k, best.h.p, pw, node.steps, points);
      if (pw - total > 1e-12 * pw) loss += pw - total;
      const u = rnd() * total;
      let acc = 0, pick = kids.length - 1;
      for (let j = 0; j < pws.length; j++) { acc += pws[j]; if (u < acc) { pick = j; break; } }
      const child = kids[pick];
      child.flux *= total / pws[pick];
      node = child;
      const pNow = power(node.prt, node.flux) * scale;
      if (pNow < opt.threshold) {
        if (rnd() < 0.5) scale *= 2;
        else { loss += pNow; return end('lost', i, hit, node.k, best.h.p, 0, node.steps, node.points); }
      }
    }
  }
  // descending power; near-equal powers (mirror-symmetric paths) ordered by path so both engines agree
  // descending power on a relative grid of 1e-9 (log scale), then by path: a total order (mirrors split::by_power)
  const powerKey = (a) => (a > 0 && Number.isFinite(a) ? Math.round(Math.log(a) * 1e9) : -Infinity);
  const byPower = (a, b, sa, sb) => { const ka = powerKey(a), kb = powerKey(b); return ka !== kb ? (kb > ka ? 1 : -1) : sa < sb ? -1 : sa > sb ? 1 : 0; };
  function splitCmd(req) {
    const sys = buildSystem(req.prescription), scene = buildScene(req.prescription, req.wl);
    const st0 = req.polarization && req.polarization.jones ? jonesState(req.polarization.jones) : null;
    const rays = req.ray ? [{ r: req.ray.r.slice(), k: unit(req.ray.k), wl: req.wl, pp: [req.ray.r[0], req.ray.r[1]], state: st0, field: 0, aimed: null }] : sourceRays(req, sys, st0, false);
    if (rays.length > 64) throw new Error(rays.length + ' rays: ray splitting is limited to 64 input rays');
    let escape = req.escape;
    if (typeof escape !== 'number') {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const q of scene.surfaces) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], q.s.origin[a]); hi[a] = Math.max(hi[a], q.s.origin[a]); }
      escape = Math.max(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 3, 10);
    }
    const g = (k, d) => (typeof req[k] === 'number' ? req[k] : d);
    const base = { threshold: Math.max(g('threshold', 1e-4), 1e-14), maxHits: Math.trunc(g('max_hits', 40)), maxNodes: Math.trunc(g('max_nodes', 20000)), maxScatter: Math.trunc(g('max_scatter', 1)) };
    const preps = new Map(), aggs = [], outRays = [];
    let td = 0, te = 0, tdr = 0, ta = 0, truncated = false;
    const sig = (b) => b.steps.map((x) => (x.surface + 1) + (x.interaction === 'refract' ? 'T' : x.interaction === 'reflect' ? 'R' : 'TIR') + (x.mode ? ':' + x.mode : '')).concat([b.detected ? 'detector' : b.absorbed ? 'absorbed' : 'out']).join(' ');
    for (const sr of rays) {
      if (!preps.has(sr.wl)) preps.set(sr.wl, prepareScene(scene, sr.wl));
      const res = splitPol(scene, preps.get(sr.wl), sr.r, sr.k, Object.assign({ state: sr.state }, base), escape);
      truncated = truncated || res.truncated;
      const k0 = unit(sr.k);
      let sIn = [1, 0, 0, 0];
      if (sr.state) { const [a, b] = sr.state, n = abs2(a) + abs2(b), ab = mul(a, conj(b)); sIn = [1, (abs2(a) - abs2(b)) / n, 2 * ab[0] / n, 2 * ab[1] / n]; }
      let det = 0, esc = 0, abso = 0;
      const sigs = res.branches.map(sig), order = res.branches.map((_, i) => i).sort((p, q) => byPower(res.branches[p].power, res.branches[q].power, sigs[p], sigs[q]));
      const bl = order.map((bi) => {
        const b = res.branches[bi];
        if (b.detected) det += b.power; else if (b.absorbed) abso += b.power; else esc += b.power;
        const f = Math.sqrt(Math.max(b.flux, 0)), j = pLocal(b.prt, k0, b.k).map((r) => r.map((z) => sc(z, f))), m = jonesToMueller(j);
        const so = [0, 1, 2, 3].map((r) => m[r][0] * sIn[0] + m[r][1] * sIn[1] + m[r][2] * sIn[2] + m[r][3] * sIn[3]);
        // scattering depolarizes a fraction D of the light: that part keeps its power and loses its polarization
        for (let q = 1; q < 4; q++) so[q] *= 1 - b.depol;
        const pp = Math.sqrt(so[1] * so[1] + so[2] * so[2] + so[3] * so[3]), dop = so[0] > 0 ? pp / so[0] : NaN;
        const psi0 = Math.hypot(so[1], so[2]) > 1e-9 * so[0] ? 0.5 * Math.atan2(so[2], so[1]) : NaN, psi = psi0 <= -0.5 * Math.PI + 1e-12 ? psi0 + Math.PI : psi0, chi = pp > 1e-12 * so[0] ? 0.5 * Math.asin(Math.min(1, Math.max(-1, so[3] / pp))) : NaN;
        const path = sigs[bi], exit = b.detected ? null : b.steps.length ? b.steps[b.steps.length - 1].surface : null;
        const ag = aggs.find((x) => x.path === path);
        if (ag) { ag.power += b.power; ag.rays++; } else aggs.push({ path, detected: b.detected, exit, power: b.power, rays: 1 });
        return { path, steps: b.steps, power: b.power, detected: b.detected, absorbed: b.absorbed, points: b.points, r: b.r, k: b.k, dir: b.dir, opl: b.opl, depolarized: b.depol, jones: j, stokes: so, dop: nn(dop), psi_deg: nn(psi * deg), chi_deg: nn(chi * deg) };
      });
      td += det; te += esc; tdr += res.dropped; ta += abso;
      outRays.push({ pupil: sr.pp, field: sr.field, wl: sr.wl, detected: det, escaped: esc, absorbed: abso, dropped: res.dropped, truncated: res.truncated, branches: bl });
    }
    const nr = Math.max(rays.length, 1);
    aggs.sort((p, q) => byPower(p.power, q.power, p.path, q.path));
    return { rays: outRays, paths: aggs.map((a) => ({ path: a.path, detected: a.detected, exit_surface: a.exit, power: a.power / nr, rays: a.rays })), totals: { detected: td / nr, escaped: te / nr, absorbed: ta / nr, dropped: tdr / nr },
      scene_surfaces: scene.surfaces.length, surfaces: scene.surfaces.map((q) => ({ name: q.s.name, rows: q.rows, nonsequential: !!q.s.nonseq })), detector: scene.detector, escape, truncated };
  }
  // ───────── ray sources (mirrors TraceReq::rays in pt-api) ─────────
  function wavelengths(req) {
    const w = (req.wavelengths || []).filter((x) => Number.isFinite(x) && x > 0);
    return w.length ? w : [req.wl];
  }
  function jonesState(j) { return abs2(j[0]) + abs2(j[1]) === 0 ? null : [j[0], j[1]]; }
  // ───────── ray aiming (mirrors analysis.rs) ─────────
  const launchRay = (L, x, y) => (L.dir ? { r: vsub([x, y, 0], vsc(L.dir, L.back)), k: L.dir } : { r: L.p.slice(), k: unit(vsub([x, y, 0], L.p)) });
  function aimingSystem(sys, stop) { return { ambient: sys.ambient, surfaces: sys.surfaces.slice(0, stop + 1).map((s) => Object.assign({}, s, { ap: 'None' })) }; }
  // Every surface sequential, between plain media (no crystal, gradient index or grating): such a ray's path is
  // intersections and Snell's law alone.
  const plainPath = (prep) => prep.sys.surfaces.every((s, i) => !s.nonseq && s.mode !== 'pass' && s.mode !== 'absorb' && !s.grin && !(prep.crystals && prep.crystals[i]) && !prep.gratings[i]);
  // where a ray meets the last surface (global frame), or null: trace(…, geo) without its record, the same arithmetic
  function plainEnd(prep, r, k0) {
    const S = prep.sys.surfaces;
    let k = unit(k0), n = prep.nAmbient[0];
    for (let i = 0; i < S.length; i++) {
      const s = S[i], hit = intersect(s, m3v(s.rotT, vsub(r, s.origin)), m3v(s.rotT, k));
      if (!hit || !apContains(s.ap, hit.p[0], hit.p[1])) return null;
      r = vadd(s.origin, m3v(s.rot, hit.p));
      if (i === S.length - 1) return r;
      let eta = m3v(s.rot, hit.n);
      if (dot(eta, k) < 0) eta = vsc(eta, -1);
      const cosI = Math.min(Math.max(dot(k, eta), -1), 1), mu = n / prep.nAfter[i][0], disc = 1 - mu * mu * (1 - cosI * cosI);
      if (s.mirror || disc < 0) k = unit(vsub(k, vsc(eta, 2 * dot(k, eta))));
      else { k = unit(vadd(vsc(k, mu), vsc(eta, Math.sqrt(disc) - mu * cosI))); n = prep.nAfter[i][0]; }
    }
    return null;
  }
  function stopHit(prep, L, x, y) {
    const ry = launchRay(L, x, y);
    if (prep.plain === undefined) prep.plain = plainPath(prep);
    if (prep.plain) {
      const e = plainEnd(prep, ry.r, ry.k);
      if (!e) return null;
      const s = imageSurf(prep.sys), l = m3v(s.rotT, vsub(e, s.origin));
      return [l[0], l[1]];
    }
    const p = trace(prep, ry.r, ry.k, true);
    if (!pathOk(p) || p.hits.length !== prep.sys.surfaces.length) return null;
    const s = imageSurf(prep.sys), l = m3v(s.rotT, vsub(p.hits[p.hits.length - 1].r, s.origin));
    return [l[0], l[1]];
  }
  function aim(prep, L, target) {
    const [tx, ty] = target;
    let x = tx, y = ty, f = stopHit(prep, L, x, y);
    if (!f) return { x, y, ok: false };
    for (let it = 0; it < 40; it++) {
      const ex = f[0] - tx, ey = f[1] - ty;
      if (Math.hypot(ex, ey) < 1e-10) return { x, y, ok: true };
      const h = 1e-6 * (1 + Math.max(Math.abs(x), Math.abs(y)));
      const fx = stopHit(prep, L, x + h, y), fy = stopHit(prep, L, x, y + h);
      if (!fx || !fy) return { x, y, ok: false };
      const a = (fx[0] - f[0]) / h, b = (fy[0] - f[0]) / h, c = (fx[1] - f[1]) / h, d = (fy[1] - f[1]) / h, det = a * d - b * c;
      if (Math.abs(det) < 1e-300) return { x, y, ok: false };
      const dx = -(d * ex - b * ey) / det, dy = -(-c * ex + a * ey) / det;
      let step = 1, moved = false;
      for (let k = 0; k < 12; k++) {
        const nx = x + step * dx, ny = y + step * dy, nf = stopHit(prep, L, nx, ny);
        if (nf) { x = nx; y = ny; f = nf; moved = true; break; }
        step *= 0.5;
      }
      if (!moved) return { x, y, ok: false };
    }
    return { x, y, ok: Math.hypot(f[0] - tx, f[1] - ty) < 1e-10 };
  }
  // Many targets of one launch and wavelength at once (mirrors analysis::aim_problems): fewer than
  // AIM_WARM_MIN targets are aimed one by one as aim() does; more, from a polynomial map fitted to up to
  // 144 seed targets aimed that way, with fixed-matrix steps (each must shrink the miss fourfold, up to
  // three, aiming for 1e-12 mm), then Newton as aim() does; a target that fails on that path is aimed as aim() aims it.
  const AIM_WARM_MIN = 512, SEED_CELLS = 12, FIT_DEGREE = 10;
  function seedTargets(t) {
    const n = t.length, m = SEED_CELLS;
    if (!n || t.some((p) => !(isFinite(p[0]) && isFinite(p[1])))) return [];
    const axis = (c) => {
      const order = [...Array(n).keys()].sort((a, b) => (t[a][c] - t[b][c]) || (a - b));
      const cell = new Array(n), lo = new Array(m).fill(Infinity), hi = new Array(m).fill(-Infinity);
      order.forEach((i, rank) => { const k = Math.floor(rank * m / n); cell[i] = k; lo[k] = Math.min(lo[k], t[i][c]); hi[k] = Math.max(hi[k], t[i][c]); });
      return [cell, lo.map((l, k) => 0.5 * (l + hi[k]))];
    };
    const [cx, mx] = axis(0), [cy, my] = axis(1), best = new Array(m * m).fill(null);
    t.forEach((p, i) => {
      const d = Math.hypot(p[0] - mx[cx[i]], p[1] - my[cy[i]]), c = cy[i] * m + cx[i];
      if (!best[c] || d < best[c][0]) best[c] = [d, i];
    });
    return best.filter((b) => b).map((b) => b[1]);
  }
  // least squares (modified Gram–Schmidt, twice; monomials the seeds cannot tell apart are left out)
  function aimFit(seeds) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [t] of seeds) { x0 = Math.min(x0, t[0]); x1 = Math.max(x1, t[0]); y0 = Math.min(y0, t[1]); y1 = Math.max(y1, t[1]); }
    let deg = FIT_DEGREE;
    while (deg > 0 && (deg + 1) * (deg + 2) > seeds.length) deg--;
    if (deg === 0) return null;
    const half = (lo, hi) => (hi > lo ? 0.5 * (hi - lo) : 1), center = [0.5 * (x0 + x1), 0.5 * (y0 + y1)], scale = [half(x0, x1), half(y0, y1)];
    const uv = (t) => [(t[0] - center[0]) / scale[0], (t[1] - center[1]) / scale[1]];
    const mono = [];
    for (let d = 0; d <= deg; d++) for (let i = d; i >= 0; i--) mono.push([i, d - i]);
    const pts = seeds.map(([t]) => uv(t)), dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
    const q = [], kept = [];
    mono.forEach(([i, j], c) => {
      const col = pts.map(([u, v]) => Math.pow(u, i) * Math.pow(v, j)), norm0 = Math.sqrt(dot(col, col)), w = col.slice(), r = new Array(q.length + 1).fill(0);
      for (let pass = 0; pass < 2; pass++) q.forEach((qj, jj) => { const s = dot(qj, w); r[jj] += s; for (let k = 0; k < w.length; k++) w[k] -= s * qj[k]; });
      const norm = Math.sqrt(dot(w, w));
      if (!(norm > 1e-9 * norm0)) return;
      r[q.length] = norm;
      q.push(w.map((a) => a / norm));
      kept.push([c, r]);
    });
    const zero = () => Array.from({ length: FIT_DEGREE + 1 }, () => new Array(FIT_DEGREE + 1).fill(0));
    const solve = (b) => {
      const qb = q.map((qj) => dot(qj, b)), z = new Array(kept.length).fill(0);
      for (let k = kept.length - 1; k >= 0; k--) { let s = 0; for (let mm = k + 1; mm < kept.length; mm++) s += kept[mm][1][k] * z[mm]; z[k] = (qb[k] - s) / kept[k][1][k]; }
      if (!z.every(isFinite)) return null;
      const c = zero();
      kept.forEach(([col], k) => { const [i, j] = mono[col]; c[i][j] = z[k]; });
      return c;
    };
    const cx = solve(seeds.map((s) => s[1][0])), cy = solve(seeds.map((s) => s[1][1]));
    if (!cx || !cy) return null;
    const dx = zero(), dy = zero();
    for (let i = 0; i <= deg; i++) for (let j = 1; j <= deg - i; j++) { dx[i][j - 1] = j * cx[i][j]; dy[i][j - 1] = j * cy[i][j]; }
    // the launch point for target t, and d(x, y)/d(t) (row-major)
    const guess = (t) => {
      const [u, v] = uv(t), pv = [1];
      for (let j = 1; j <= deg; j++) pv[j] = pv[j - 1] * v;
      let x = 0, y = 0, xu = 0, yu = 0, xv = 0, yv = 0;
      for (let i = deg; i >= 0; i--) {
        let rx = 0, ry = 0, rdx = 0, rdy = 0;
        for (let j = 0; j <= deg - i; j++) { rx += cx[i][j] * pv[j]; ry += cy[i][j] * pv[j]; rdx += dx[i][j] * pv[j]; rdy += dy[i][j] * pv[j]; }
        xu = xu * u + x; yu = yu * u + y; x = x * u + rx; y = y * u + ry; xv = xv * u + rdx; yv = yv * u + rdy;
      }
      const su = 1 / scale[0], sv = 1 / scale[1];
      return [[x, y], [xu * su, xv * sv, yu * su, yv * sv]];
    };
    // (the map itself, for aimMap)
    return Object.assign(guess, { center, scale, degree: deg, cx, cy });
  }
  /** A polynomial map from stop targets to launch points for one launch and wavelength, over (±half) × the unit
   * disc (analysis::aim_map): about 450 seed targets aimed as aim() does, 64 more to measure the fit. What a GPU
   * aims the rays of a pupil grid from. null when a seed cannot be aimed or the fit fails. */
  function aimMap(prep, L, half) {
    const stop = imageSurf(prep.sys);
    if (!stop) return null;
    const ts = [], N = 23;
    for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) { const x = 2 * ix / (N - 1) - 1, y = 2 * iy / (N - 1) - 1; if (x * x + y * y <= 1) ts.push([x, y]); }
    for (let k = 0; k < 32; k++) { const a = 2 * Math.PI * (k + 0.5) / 32; ts.push([Math.cos(a), Math.sin(a)]); }
    const nSeeds = ts.length;
    for (let k = 0; k < 64; k++) { const r = Math.sqrt((k + 0.5) / 64), a = 2.399963229728653 * k; ts.push([r * Math.cos(a), r * Math.sin(a)]); }
    const scaled = ts.map((t) => [t[0] * half[0], t[1] * half[1]]), aimed = scaled.map((t) => aim(prep, L, t));
    if (aimed.some((a) => !a.ok)) return null;
    const fit = aimFit(scaled.slice(0, nSeeds).map((t, i) => [t, [aimed[i].x, aimed[i].y]]));
    if (!fit) return null;
    let residual = 0;
    for (let i = nSeeds; i < scaled.length; i++) { const g = fit(scaled[i])[0]; residual = Math.max(residual, Math.hypot(g[0] - aimed[i].x, g[1] - aimed[i].y)); }
    if (!Number.isFinite(residual)) return null;
    const rt = stop.rotT, flat = (c) => { const out = []; for (let i = 0; i <= FIT_DEGREE; i++) for (let j = 0; j <= FIT_DEGREE; j++) out.push(c[i][j]); return out; };
    return { center: fit.center, scale: fit.scale, degree: fit.degree, cx: flat(fit.cx), cy: flat(fit.cy), residual, frame: [...rt[0], ...rt[1], ...stop.origin] };
  }
  /** Steps a GPU takes from an aim map to the stop target, each one a trace to the stop (stream.rs
   * device_aim_steps), or null when the map is too rough to step from. `wide`: aim to 1e-12 mm, else to what f32 resolves. */
  function deviceAimSteps(map, wide) {
    const s = Math.max(map.scale[0], map.scale[1]), rho = Math.max(100 * map.residual / s, 1e-6);
    if (!(rho <= 0.05)) return null;
    let e = Math.max(map.residual, 1e-7 * s), k = 0;
    const tol = wide ? 1e-12 : 6e-8 * s;
    while (e > tol) { e *= rho; k++; }
    return k <= 5 ? Math.max(k + 1, wide ? 3 : 2) : null;
  }
  /** The samples of a pupil grid as runs of columns, row by row, without listing them (stream.rs PupilSeq): the
   * same points in the same order as pupilPoints('grid', radius, n). */
  function pupilSeq(radius, n) {
    n = Math.max(1, n | 0);
    const lin = (i) => (n === 1 ? 0 : radius * (2 * i / (n - 1) - 1));
    const inside = (ix, y) => { const x = lin(ix); return x * x + y * y <= radius * radius * (1 + 1e-12); };
    const m0 = (n - 1) >> 1, m1 = n >> 1, rows = [], before = [0];
    for (let iy = 0; iy < n; iy++) {
      const y = lin(iy);
      let row = [0, 0];
      if (inside(m0, y) || inside(m1, y)) {
        // first column inside, in 0..=m0 (m1 if only it is inside); last column inside, in m1..n
        let lo = 0, hi = inside(m0, y) ? m0 : m1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (inside(mid, y)) hi = mid; else lo = mid + 1; }
        const first = lo;
        lo = inside(m1, y) ? m1 : m0; hi = n - 1;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (inside(mid, y)) lo = mid; else hi = mid - 1; }
        row = [first, lo + 1 - first];
      }
      rows.push(row);
      before.push(before[iy] + row[1]);
    }
    /** The rows that samples from..to lie in: [row, index from `from` one past its last sample, the column its
     * sample at index 0 would have (as a u32, wrapping)]. */
    const rowsOf = (from, to) => {
      const out = [];
      let lo = 0, hi = before.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (before[mid] <= from) lo = mid + 1; else hi = mid; }
      for (let iy = lo - 1; iy < rows.length && before[iy] < to; iy++) {
        const [first, len] = rows[iy];
        if (len > 0 && before[iy + 1] > from) out.push([iy, Math.min(before[iy + 1], to) - from, (first + from - before[iy]) >>> 0]);
      }
      return out;
    };
    return { n, len: before[n], coord: lin, rowsOf };
  }
  // from a fitted start: fixed-matrix steps, then Newton (as aim); null if that fails
  function aimWarm(prep, L, t, x, y, g) {
    let f = stopHit(prep, L, x, y);
    if (!f) return null;
    const miss = (p) => Math.hypot(p[0] - t[0], p[1] - t[1]);
    for (let n = 0; miss(f) >= 1e-12; n++) {
      if (n === 3) break;
      const ex = t[0] - f[0], ey = t[1] - f[1], dx = g[0] * ex + g[1] * ey, dy = g[2] * ex + g[3] * ey, nf = stopHit(prep, L, x + dx, y + dy);
      if (!(nf && miss(nf) * 4 < miss(f))) break;
      x += dx; y += dy; f = nf;
    }
    if (miss(f) < 1e-12) return { x, y, ok: true };
    for (let it = 0; it < 40; it++) {
      const ex = f[0] - t[0], ey = f[1] - t[1];
      if (Math.hypot(ex, ey) < 1e-10) return { x, y, ok: true };
      const h = 1e-6 * (1 + Math.max(Math.abs(x), Math.abs(y)));
      const fx = stopHit(prep, L, x + h, y), fy = stopHit(prep, L, x, y + h);
      if (!fx || !fy) return null;
      const a = (fx[0] - f[0]) / h, b = (fy[0] - f[0]) / h, c = (fx[1] - f[1]) / h, d = (fy[1] - f[1]) / h, det = a * d - b * c;
      if (Math.abs(det) < 1e-300) return null;
      const sx = -(d * ex - b * ey) / det, sy = -(-c * ex + a * ey) / det;
      let step = 1, moved = false;
      for (let k = 0; k < 12; k++) {
        const nx = x + step * sx, ny = y + step * sy, nf = stopHit(prep, L, nx, ny);
        if (nf) { x = nx; y = ny; f = nf; moved = true; break; }
        step *= 0.5;
      }
      if (!moved) return null;
    }
    return miss(f) < 1e-10 ? { x, y, ok: true } : null;
  }
  function aimMany(prep, L, targets, seeds) {
    if (targets.length < AIM_WARM_MIN || !imageSurf(prep.sys)) return targets.map((t) => aim(prep, L, t));
    seeds = seeds || seedTargets(targets);
    const seedRes = seeds.map((i) => aim(prep, L, targets[i])), fit = seeds.length ? aimFit(seeds.map((i, k) => [targets[i], [seedRes[k].x, seedRes[k].y], seedRes[k].ok]).filter((s) => s[2])) : null;
    const out = targets.map((t) => {
      if (!fit) return aim(prep, L, t);
      const [[x, y], g] = fit(t);
      return (isFinite(x) && isFinite(y) && g.every(isFinite) && aimWarm(prep, L, t, x, y, g)) || aim(prep, L, t);
    });
    seeds.forEach((i, k) => { out[i] = seedRes[k]; });
    return out;
  }
  const stopExtent = (sys, stop, fallback) => (sys.surfaces[stop] && apExtent(sys.surfaces[stop].ap)) || [fallback, fallback];
  function entrancePupil(sys, stop, wl, fallback) {
    const ay = stopExtent(sys, stop, fallback)[1], prep = prepare(aimingSystem(sys, stop), wl), back = Math.max(3 * ay, 20), frac = 1e-3;
    const a1 = aim(prep, { dir: [0, 0, 1], back }, [0, frac * ay]);
    const u = 1e-4, dir = unit([0, Math.sin(u), Math.cos(u)]), a0 = aim(prep, { dir, back }, [0, 0]);
    if (!(a1.ok && a0.ok)) return null;
    return { diameter: 2 * a1.y / frac, z: -a0.y * dir[2] / dir[1] };
  }

  // ───────── RCWA: lamellar gratings, conical incidence (mirrors rcwa.rs) ─────────
  // Fields e^{i(kx x + ky y + kz z − ωt)}, k normalized by k0. Layer 0 < z < d between region I (z < 0)
  // and region II (z > d). Orders m = −N…N, kx_m = kx0 + m·λ/Λ. Tangential E and H' = iη0·H:
  // dE/dz = P H', dH'/dz = Q E, P = [[Kx Z Ky, I − Kx Z Kx], [Ky Z Ky − I, −Ky Z Kx]], Q = [[Kx Ky, ε − Kx²], [Ky² − εxx, −Ky Kx]],
  // Z = ⟦ε⟧⁻¹ (Laurent), εxx = ⟦1/ε⟧⁻¹ (Li's inverse rule: Ex is normal to the ridge walls).
  const RC = (r, c) => ({ r, c, re: new Float64Array(r * c), im: new Float64Array(r * c) });
  function rcEye(n) { const a = RC(n, n); for (let i = 0; i < n; i++) a.re[i * n + i] = 1; return a; }
  function rcMul(a, b) {
    const c = RC(a.r, b.c), n = a.c, m = b.c;
    for (let i = 0; i < a.r; i++) for (let k = 0; k < n; k++) {
      const ar = a.re[i * n + k], ai = a.im[i * n + k];
      if (ar === 0 && ai === 0) continue;
      for (let j = 0; j < m; j++) { const br = b.re[k * m + j], bi = b.im[k * m + j]; c.re[i * m + j] += ar * br - ai * bi; c.im[i * m + j] += ar * bi + ai * br; }
    }
    return c;
  }
  function rcAdd(a, b, sgn) { const c = RC(a.r, a.c); for (let i = 0; i < a.re.length; i++) { c.re[i] = a.re[i] + sgn * b.re[i]; c.im[i] = a.im[i] + sgn * b.im[i]; } return c; }
  const cdv = (ar, ai, br, bi) => { const d = br * br + bi * bi; return [(ar * br + ai * bi) / d, (ai * br - ar * bi) / d]; };
  /** Solve A X = B by Gaussian elimination with partial pivoting (largest |z|²). */
  function rcSolve(A0, B0) {
    const n = A0.r, m = B0.c, A = { r: n, c: n, re: A0.re.slice(), im: A0.im.slice() }, B = { r: n, c: m, re: B0.re.slice(), im: B0.im.slice() };
    for (let col = 0; col < n; col++) {
      let piv = col, best = A.re[col * n + col] ** 2 + A.im[col * n + col] ** 2;
      for (let row = col + 1; row < n; row++) { const v = A.re[row * n + col] ** 2 + A.im[row * n + col] ** 2; if (v > best) { best = v; piv = row; } }
      if (!(best > 0)) throw new Error('singular matrix in RCWA');
      if (piv !== col) {
        for (let k = 0; k < n; k++) { let t = A.re[col * n + k]; A.re[col * n + k] = A.re[piv * n + k]; A.re[piv * n + k] = t; t = A.im[col * n + k]; A.im[col * n + k] = A.im[piv * n + k]; A.im[piv * n + k] = t; }
        for (let k = 0; k < m; k++) { let t = B.re[col * m + k]; B.re[col * m + k] = B.re[piv * m + k]; B.re[piv * m + k] = t; t = B.im[col * m + k]; B.im[col * m + k] = B.im[piv * m + k]; B.im[piv * m + k] = t; }
      }
      const pr = A.re[col * n + col], pi = A.im[col * n + col];
      for (let row = col + 1; row < n; row++) {
        const [fr, fi] = cdv(A.re[row * n + col], A.im[row * n + col], pr, pi);
        if (fr === 0 && fi === 0) continue;
        for (let k = col; k < n; k++) { const xr = A.re[col * n + k], xi = A.im[col * n + k]; A.re[row * n + k] -= fr * xr - fi * xi; A.im[row * n + k] -= fr * xi + fi * xr; }
        for (let k = 0; k < m; k++) { const xr = B.re[col * m + k], xi = B.im[col * m + k]; B.re[row * m + k] -= fr * xr - fi * xi; B.im[row * m + k] -= fr * xi + fi * xr; }
      }
    }
    const X = RC(n, m);
    for (let k = 0; k < m; k++) for (let row = n - 1; row >= 0; row--) {
      let sr = B.re[row * m + k], si = B.im[row * m + k];
      for (let j = row + 1; j < n; j++) { const ar = A.re[row * n + j], ai = A.im[row * n + j], xr = X.re[j * m + k], xi = X.im[j * m + k]; sr -= ar * xr - ai * xi; si -= ar * xi + ai * xr; }
      const [qr, qi] = cdv(sr, si, A.re[row * n + row], A.im[row * n + row]);
      X.re[row * m + k] = qr; X.im[row * m + k] = qi;
    }
    return X;
  }
  /** Eigenvalues and eigenvectors of a general complex matrix: Householder to Hessenberg, shifted QR to Schur form, back substitution. */
  function rcEig(A0) {
    const n = A0.r, H = { r: n, c: n, re: A0.re.slice(), im: A0.im.slice() }, Z = rcEye(n), eps = 2.220446049250313e-16;
    const vr = new Float64Array(n), vi = new Float64Array(n);
    for (let k = 0; k < n - 2; k++) {
      let x2 = 0;
      for (let i = k + 1; i < n; i++) x2 += H.re[i * n + k] * H.re[i * n + k] + H.im[i * n + k] * H.im[i * n + k];
      const xn = Math.sqrt(x2);
      if (xn === 0) continue;
      const x0r = H.re[(k + 1) * n + k], x0i = H.im[(k + 1) * n + k], x0a = Math.sqrt(x0r * x0r + x0i * x0i);
      const er = x0a > 0 ? x0r / x0a : 1, ei = x0a > 0 ? x0i / x0a : 0;
      const len = n - k - 1;
      for (let i = 0; i < len; i++) { vr[i] = H.re[(k + 1 + i) * n + k]; vi[i] = H.im[(k + 1 + i) * n + k]; }
      vr[0] += er * xn; vi[0] += ei * xn;
      let v2 = 0;
      for (let i = 0; i < len; i++) v2 += vr[i] * vr[i] + vi[i] * vi[i];
      if (v2 === 0) continue;
      const f = 2 / v2;
      for (let j = 0; j < n; j++) {
        let sr = 0, si = 0;
        for (let i = 0; i < len; i++) { const hr = H.re[(k + 1 + i) * n + j], hi = H.im[(k + 1 + i) * n + j]; sr += vr[i] * hr + vi[i] * hi; si += vr[i] * hi - vi[i] * hr; }
        sr *= f; si *= f;
        for (let i = 0; i < len; i++) { H.re[(k + 1 + i) * n + j] -= vr[i] * sr - vi[i] * si; H.im[(k + 1 + i) * n + j] -= vr[i] * si + vi[i] * sr; }
      }
      for (const M of [H, Z]) for (let row = 0; row < n; row++) {
        let sr = 0, si = 0;
        for (let j = 0; j < len; j++) { const hr = M.re[row * n + k + 1 + j], hi = M.im[row * n + k + 1 + j]; sr += hr * vr[j] - hi * vi[j]; si += hr * vi[j] + hi * vr[j]; }
        sr *= f; si *= f;
        for (let j = 0; j < len; j++) { M.re[row * n + k + 1 + j] -= sr * vr[j] + si * vi[j]; M.im[row * n + k + 1 + j] -= si * vr[j] - sr * vi[j]; }
      }
      for (let i = k + 2; i < n; i++) { H.re[i * n + k] = 0; H.im[i * n + k] = 0; }
    }
    let norm = 0;
    for (let i = 0; i < n * n; i++) norm += H.re[i] * H.re[i] + H.im[i] * H.im[i];
    norm = Math.sqrt(norm);
    const a1 = (i, j) => Math.abs(H.re[i * n + j]) + Math.abs(H.im[i * n + j]);
    let hi = n - 1, iter = 0, total = 0;
    while (hi > 0) {
      let l = hi;
      while (l > 0) {
        const s = a1(l, l) + a1(l - 1, l - 1);
        if (a1(l, l - 1) <= eps * (s === 0 ? norm : s)) { H.re[l * n + l - 1] = 0; H.im[l * n + l - 1] = 0; break; }
        l--;
      }
      if (l === hi) { hi--; iter = 0; continue; }
      iter++; total++;
      if (total > 100 * n) throw new Error('RCWA eigenvalues did not converge');
      let mr, mi;
      if (iter % 10 === 0) { mr = H.re[hi * n + hi] + Math.abs(H.re[hi * n + hi - 1]) + Math.abs(H.im[hi * n + hi - 1]); mi = H.im[hi * n + hi]; }
      else {
        const ar = H.re[(hi - 1) * n + hi - 1], ai = H.im[(hi - 1) * n + hi - 1], br = H.re[(hi - 1) * n + hi], bi = H.im[(hi - 1) * n + hi];
        const cr = H.re[hi * n + hi - 1], ci = H.im[hi * n + hi - 1], dr = H.re[hi * n + hi], di = H.im[hi * n + hi];
        const hr = (ar - dr) / 2, hi2 = (ai - di) / 2, bcr = br * cr - bi * ci, bci = br * ci + bi * cr;
        const [sr0, si0] = csq(hr * hr - hi2 * hi2 + bcr, 2 * hr * hi2 + bci);
        const p1r = (ar + dr) / 2 + sr0, p1i = (ai + di) / 2 + si0, p2r = (ar + dr) / 2 - sr0, p2i = (ai + di) / 2 - si0;
        const d1 = (p1r - dr) * (p1r - dr) + (p1i - di) * (p1i - di), d2 = (p2r - dr) * (p2r - dr) + (p2i - di) * (p2i - di);
        if (d1 <= d2) { mr = p1r; mi = p1i; } else { mr = p2r; mi = p2i; }
      }
      for (let k = l; k <= hi; k++) { H.re[k * n + k] -= mr; H.im[k * n + k] -= mi; }
      const gc = [], gsr = [], gsi = [];
      for (let k = l; k < hi; k++) {
        const ar = H.re[k * n + k], ai = H.im[k * n + k], br = H.re[(k + 1) * n + k], bi = H.im[(k + 1) * n + k];
        const aa = Math.sqrt(ar * ar + ai * ai), r = Math.sqrt(ar * ar + ai * ai + br * br + bi * bi);
        let c, sr, si;
        if (r === 0) { c = 1; sr = 0; si = 0; }
        else if (aa === 0) { c = 0; sr = br / r; si = -bi / r; }
        else { c = aa / r; const ur = ar / aa, ui = ai / aa; sr = (ur * br + ui * bi) / r; si = (ui * br - ur * bi) / r; }
        gc.push(c); gsr.push(sr); gsi.push(si);
        for (let j = k; j < n; j++) {
          const xr = H.re[k * n + j], xi = H.im[k * n + j], yr = H.re[(k + 1) * n + j], yi = H.im[(k + 1) * n + j];
          H.re[k * n + j] = c * xr + sr * yr - si * yi; H.im[k * n + j] = c * xi + sr * yi + si * yr;
          H.re[(k + 1) * n + j] = -(sr * xr + si * xi) + c * yr; H.im[(k + 1) * n + j] = -(sr * xi - si * xr) + c * yi;
        }
      }
      for (let k = l; k < hi; k++) {
        const c = gc[k - l], sr = gsr[k - l], si = gsi[k - l];
        for (const [M, rows] of [[H, k + 2], [Z, n]]) for (let i = 0; i < rows; i++) {
          const xr = M.re[i * n + k], xi = M.im[i * n + k], yr = M.re[i * n + k + 1], yi = M.im[i * n + k + 1];
          M.re[i * n + k] = c * xr + sr * yr + si * yi; M.im[i * n + k] = c * xi + sr * yi - si * yr;
          M.re[i * n + k + 1] = -(sr * xr - si * xi) + c * yr; M.im[i * n + k + 1] = -(sr * xi + si * xr) + c * yi;
        }
      }
      for (let k = l; k <= hi; k++) { H.re[k * n + k] += mr; H.im[k * n + k] += mi; }
    }
    const val = { re: new Float64Array(n), im: new Float64Array(n) };
    for (let i = 0; i < n; i++) { val.re[i] = H.re[i * n + i]; val.im[i] = H.im[i * n + i]; }
    const small = eps * Math.max(norm, 1e-300), X = RC(n, n), xr = new Float64Array(n), xi = new Float64Array(n);
    for (let k = n - 1; k >= 0; k--) {
      xr.fill(0); xi.fill(0); xr[k] = 1;
      for (let i = k - 1; i >= 0; i--) {
        let sr = 0, si = 0;
        for (let j = i + 1; j <= k; j++) { const tr = H.re[i * n + j], ti = H.im[i * n + j]; sr += tr * xr[j] - ti * xi[j]; si += tr * xi[j] + ti * xr[j]; }
        let dr = H.re[i * n + i] - val.re[k], di = H.im[i * n + i] - val.im[k];
        if (Math.abs(dr) + Math.abs(di) < small) { dr = small; di = 0; }
        const [qr, qi] = cdv(-sr, -si, dr, di);
        xr[i] = qr; xi[i] = qi;
      }
      let nn2 = 0;
      for (let i = 0; i < n; i++) {
        let sr = 0, si = 0;
        for (let j = 0; j <= k; j++) { const zr = Z.re[i * n + j], zi = Z.im[i * n + j]; sr += zr * xr[j] - zi * xi[j]; si += zr * xi[j] + zi * xr[j]; }
        X.re[i * n + k] = sr; X.im[i * n + k] = si; nn2 += sr * sr + si * si;
      }
      const s = 1 / Math.sqrt(nn2);
      for (let i = 0; i < n; i++) { X.re[i * n + k] *= s; X.im[i * n + k] *= s; }
    }
    return { val, vec: X };
  }
  /** Principal complex square root from real square roots only (identical in both engines). */
  function csq(re, im) {
    const r = Math.sqrt(re * re + im * im);
    if (r === 0) return [0, 0];
    if (re >= 0) { const t = Math.sqrt((r + re) / 2); return [t, im / (2 * t)]; }
    const t = Math.sqrt((r - re) / 2); return [Math.abs(im) / (2 * t), im >= 0 ? t : -t];
  }
  /** kz of a wave: Im > 0 (decaying forward), or Re > 0 when (numerically) real. */
  function kzBranch(re, im) {
    let [a, b] = csq(re, im);
    const m = Math.sqrt(a * a + b * b);
    if (Math.abs(b) <= 1e-12 * m) { if (a < 0) { a = -a; b = -b; } }
    else if (b < 0) { a = -a; b = -b; }
    if (m < 1e-12) { a = 1e-12; b = 0; }
    return [a, b];
  }
  /** Fourier coefficients c_m (m = −2N…2N) of a centered ridge (value vr, width fill·Λ) in grooves (value vg). */
  function lamellar(vr, vg, fill, N) {
    const out = [];
    for (let m = -2 * N; m <= 2 * N; m++) {
      if (m === 0) out.push([vg[0] + fill * (vr[0] - vg[0]), vg[1] + fill * (vr[1] - vg[1])]);
      else { const s = Math.sin(Math.PI * m * fill) / (Math.PI * m); out.push([(vr[0] - vg[0]) * s, (vr[1] - vg[1]) * s]); }
    }
    return out;
  }
  const cinv = (z) => cdv(1, 0, z[0], z[1]);
  const cmulz = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  /**
   * One lamellar layer: eps1 (incidence), eps2 (substrate), ridge and groove permittivities, fill factor, normalized
   * thickness d = k0·h, ratio = λ/Λ, kx0, ky0, N harmonics; inc = [[Ex, Ey] complex, …] tangential incident fields.
   * Returns per incident field the reflected and transmitted tangential amplitudes of every order, and the kz.
   */
  /**
   * Fourier-space permittivity functions of Li's rule for a 1-D grating with a general tensor ε(x)
   * (Li 2003): the 9 functions 1/εxx, εxy/εxx, εxz/εxx, εyx/εxx, εzx/εxx, εyy − εyx·εxy/εxx,
   * εyz − εyx·εxz/εxx, εzy − εzx·εxy/εxx, εzz − εzx·εxz/εxx, each a product of a discontinuous
   * function and a field component continuous across the ridge walls (Dx, Ey, Ez).
   */
  function liFuncs(T) {
    const ix = cinv(T[0][0]), d = (a) => cmulz(a, ix);
    const fxy = d(T[0][1]), fxz = d(T[0][2]), fyx = d(T[1][0]), fzx = d(T[2][0]);
    const sb = (a, b, c) => { const p = cmulz(b, c); return [a[0] - p[0], a[1] - p[1]]; };
    return [ix, fxy, fxz, fyx, fzx, sb(T[1][1], fyx, T[0][1]), sb(T[1][2], fyx, T[0][2]), sb(T[2][1], fzx, T[0][1]), sb(T[2][2], fzx, T[0][2])];
  }
  const isoT = (e) => [[e, [0, 0], [0, 0]], [[0, 0], e, [0, 0]], [[0, 0], [0, 0], e]];
  /** Coefficients m = −2N…2N of the 9 functions: lamellar (ridge, grooves) or a liquid-crystal polarization grating. */
  function anisoFourier(g, N) {
    const out = [];
    if (g.profile === 'polarization') {
      const S = 512, T0 = g.erT || isoT(g.er), acc = [];
      for (let f = 0; f < 9; f++) { const row = []; for (let m = -2 * N; m <= 2 * N; m++) row.push([0, 0]); acc.push(row); }
      for (let s = 0; s < S; s++) {
        const th = Math.PI * s / S, c = Math.cos(th), sn = Math.sin(th), R = [[c, -sn, 0], [sn, c, 0], [0, 0, 1]], T = [];
        for (let i = 0; i < 3; i++) { T.push([]); for (let j = 0; j < 3; j++) { let re = 0, im = 0; for (let k = 0; k < 3; k++) for (let l = 0; l < 3; l++) { const w = R[i][k] * R[j][l]; re += w * T0[k][l][0]; im += w * T0[k][l][1]; } T[i].push([re, im]); } }
        const F = liFuncs(T);
        for (let m = -2 * N; m <= 2 * N; m++) {
          const a = -2 * Math.PI * m * s / S, cr = Math.cos(a), ci = Math.sin(a), q = m + 2 * N;
          for (let f = 0; f < 9; f++) { acc[f][q][0] += (F[f][0] * cr - F[f][1] * ci) / S; acc[f][q][1] += (F[f][0] * ci + F[f][1] * cr) / S; }
        }
      }
      return acc;
    }
    const fr = liFuncs(g.erT || isoT(g.er)), fg = liFuncs(g.egT || isoT(g.eg));
    for (let f = 0; f < 9; f++) out.push(lamellar(fr[f], fg[f], g.fill, N));
    return out;
  }
  /** RCWA of an anisotropic layer: first-order system d[ex, ey, hx, hy]/dz = M[…], 4M modes split into forward and backward. */
  function rcwaAniso(g, inc) {
    const N = g.N, M = 2 * N + 1, M2 = 2 * M, M4 = 4 * M, ky = g.ky0, kx = [];
    for (let m = -N; m <= N; m++) kx.push(g.kx0 + m * g.ratio);
    const fc = anisoFourier(g, N), toe = (c) => { const T = RC(M, M); for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) { const z = c[i - j + 2 * N]; T.re[i * M + j] = z[0]; T.im[i * M + j] = z[1]; } return T; };
    const [Tix, Txy, Txz, Tyx, Tzx, Tyy, Tyz, Tzy, Tzz] = fc.map(toe);
    const Exx = rcSolve(Tix, rcEye(M)), Exy = rcMul(Exx, Txy), Exz = rcMul(Exx, Txz);
    const Eyx = rcMul(Tyx, Exx), Ezx = rcMul(Tzx, Exx);
    const Eyy = rcAdd(Tyy, rcMul(Eyx, Txy), 1), Eyz = rcAdd(Tyz, rcMul(Eyx, Txz), 1), Ezy = rcAdd(Tzy, rcMul(Ezx, Txy), 1), Ezz = rcAdd(Tzz, rcMul(Ezx, Txz), 1);
    const Zi = rcSolve(Ezz, rcEye(M));
    // ez = Aex ex + Aey ey + Ahx hx + Ahy hy
    const neg = (A) => { const B = RC(A.r, A.c); for (let i = 0; i < A.re.length; i++) { B.re[i] = -A.re[i]; B.im[i] = -A.im[i]; } return B; };
    const Aex = neg(rcMul(Zi, Ezx)), Aey = neg(rcMul(Zi, Ezy)), Ahx = RC(M, M), Ahy = RC(M, M);
    for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) {
      const zr = Zi.re[i * M + j], zi = Zi.im[i * M + j];
      Ahx.re[i * M + j] = ky * zi; Ahx.im[i * M + j] = -ky * zr; // −i·ky·Zi
      Ahy.re[i * M + j] = -zi * kx[j]; Ahy.im[i * M + j] = zr * kx[j]; // i·Zi·Kx
    }
    const Mx = RC(M4, M4), put = (bi, bj, A, f) => { for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) { const [re, im] = f(i, j, A ? [A.re[i * M + j], A.im[i * M + j]] : [0, 0]); Mx.re[(bi * M + i) * M4 + bj * M + j] = re; Mx.im[(bi * M + i) * M4 + bj * M + j] = im; } };
    const iK = (s) => (i, j, a) => [-s(i) * a[1], s(i) * a[0]]; // i·s(i)·a
    const As = [Aex, Aey, Ahx, Ahy];
    for (let b = 0; b < 4; b++) {
      put(0, b, As[b], (i, j, a) => { const v = iK((ii) => kx[ii])(i, j, a); return [v[0] + (b === 3 && i === j ? 1 : 0), v[1]]; });
      put(1, b, As[b], (i, j, a) => { const v = iK(() => ky)(i, j, a); return [v[0] - (b === 2 && i === j ? 1 : 0), v[1]]; });
    }
    // hx' = (Eyx + ky Kx) ex + (Eyy − Kx²) ey + Eyz ez ; hy' = (ky² − Exx) ex − (ky Kx + Exy) ey − Exz ez
    const EyzA = As.map((A) => rcMul(Eyz, A)), ExzA = As.map((A) => rcMul(Exz, A));
    put(2, 0, null, (i, j) => [Eyx.re[i * M + j] + (i === j ? ky * kx[i] : 0) + EyzA[0].re[i * M + j], Eyx.im[i * M + j] + EyzA[0].im[i * M + j]]);
    put(2, 1, null, (i, j) => [Eyy.re[i * M + j] - (i === j ? kx[i] * kx[i] : 0) + EyzA[1].re[i * M + j], Eyy.im[i * M + j] + EyzA[1].im[i * M + j]]);
    put(2, 2, null, (i, j) => [EyzA[2].re[i * M + j], EyzA[2].im[i * M + j]]);
    put(2, 3, null, (i, j) => [EyzA[3].re[i * M + j], EyzA[3].im[i * M + j]]);
    put(3, 0, null, (i, j) => [(i === j ? ky * ky : 0) - Exx.re[i * M + j] - ExzA[0].re[i * M + j], -Exx.im[i * M + j] - ExzA[0].im[i * M + j]]);
    put(3, 1, null, (i, j) => [-(i === j ? ky * kx[i] : 0) - Exy.re[i * M + j] - ExzA[1].re[i * M + j], -Exy.im[i * M + j] - ExzA[1].im[i * M + j]]);
    put(3, 2, null, (i, j) => [-ExzA[2].re[i * M + j], -ExzA[2].im[i * M + j]]);
    put(3, 3, null, (i, j) => [-ExzA[3].re[i * M + j], -ExzA[3].im[i * M + j]]);
    const eg = rcEig(Mx), fw = [], bw = [], q = [];
    for (let j = 0; j < M4; j++) {
      const qr = eg.val.im[j], qi = -eg.val.re[j], m = Math.sqrt(qr * qr + qi * qi);
      q.push([qr, qi]);
      const forward = Math.abs(qi) <= 1e-9 * m ? qr > 0 : qi > 0;
      (forward ? fw : bw).push(j);
    }
    if (fw.length !== M2) throw new Error('could not separate forward and backward modes in the anisotropic layer');
    const sub = (cols, top) => { const A = RC(M2, M2); cols.forEach((c, jj) => { for (let i = 0; i < M2; i++) { A.re[i * M2 + jj] = eg.vec.re[(i + top) * M4 + c]; A.im[i * M2 + jj] = eg.vec.im[(i + top) * M4 + c]; } }); return A; };
    const Wp = sub(fw, 0), Vp = sub(fw, M2), Wm = sub(bw, 0), Vm = sub(bw, M2);
    const ex = (z, sg) => { const a = Math.exp(-sg * z[1] * g.d); return [a * Math.cos(sg * z[0] * g.d), a * Math.sin(sg * z[0] * g.d)]; };
    const Xp = fw.map((j) => ex(q[j], 1)), Xm = bw.map((j) => ex(q[j], -1));
    // regions
    const kzOf = (e) => kx.map((x) => kzBranch(e[0] - x * x - ky * ky, e[1]));
    const qHomo = (e) => { const Q = RC(M2, M2); for (let i = 0; i < M; i++) { Q.re[i * M2 + i] = ky * kx[i]; Q.re[i * M2 + M + i] = e[0] - kx[i] * kx[i]; Q.im[i * M2 + M + i] = e[1]; Q.re[(M + i) * M2 + i] = ky * ky - e[0]; Q.im[(M + i) * M2 + i] = -e[1]; Q.re[(M + i) * M2 + M + i] = -ky * kx[i]; } return Q; };
    const vHomo = (e, kz) => { const Q = qHomo(e), V = RC(M2, M2); for (let j = 0; j < M2; j++) { const [ir, ii] = cinv(kz[j % M]); const fr = ii, fi = -ir; for (let i = 0; i < M2; i++) { const a = Q.re[i * M2 + j], b = Q.im[i * M2 + j]; V.re[i * M2 + j] = a * fr - b * fi; V.im[i * M2 + j] = a * fi + b * fr; } } return V; };
    const k1 = kzOf(g.eps1), k2 = kzOf(g.eps2), V1 = vHomo(g.eps1, k1), V2 = vHomo(g.eps2, k2);
    const scaleCols = (A, X) => { const B = RC(A.r, A.c); for (let i = 0; i < A.r; i++) for (let j = 0; j < A.c; j++) { const a = A.re[i * A.c + j], b = A.im[i * A.c + j], x = X[j]; B.re[i * A.c + j] = a * x[0] - b * x[1]; B.im[i * A.c + j] = a * x[1] + b * x[0]; } return B; };
    const scaleRows = (A, X) => { const B = RC(A.r, A.c); for (let i = 0; i < A.r; i++) for (let j = 0; j < A.c; j++) { const a = A.re[i * A.c + j], b = A.im[i * A.c + j], x = X[i]; B.re[i * A.c + j] = a * x[0] - b * x[1]; B.im[i * A.c + j] = a * x[1] + b * x[0]; } return B; };
    const R = rcSolve(rcAdd(Vm, rcMul(V2, Wm), -1), scaleCols(rcAdd(rcMul(V2, Wp), Vp, -1), Xp));
    const XR = scaleRows(R, Xm), F = rcAdd(Wp, rcMul(Wm, XR), 1), G = rcAdd(Vp, rcMul(Vm, XR), 1), S = rcAdd(G, rcMul(V1, F), 1);
    const ni = inc.length, a = RC(M2, ni);
    inc.forEach((e, c) => { a.re[N * ni + c] = e[0][0]; a.im[N * ni + c] = e[0][1]; a.re[(M + N) * ni + c] = e[1][0]; a.im[(M + N) * ni + c] = e[1][1]; });
    const rhs = rcMul(V1, a);
    for (let i = 0; i < rhs.re.length; i++) { rhs.re[i] *= 2; rhs.im[i] *= 2; }
    const cp = rcSolve(S, rhs), r = rcAdd(rcMul(F, cp), a, -1), cm = rcMul(R, cp), t = rcAdd(rcMul(Wp, scaleRows(cp, Xp)), rcMul(Wm, cm), 1);
    const pick = (Mx2, c) => { const out = []; for (let i = 0; i < M; i++) out.push([[Mx2.re[i * ni + c], Mx2.im[i * ni + c]], [Mx2.re[(M + i) * ni + c], Mx2.im[(M + i) * ni + c]]]); return out; };
    return { N, kx, ky, k1, k2, refl: inc.map((_, c) => pick(r, c)), trans: inc.map((_, c) => pick(t, c)) };
  }
  function rcwaSolve(g, inc) {
    if (g.profile === 'polarization' || g.erT || g.egT) return rcwaAniso(g, inc);
    const N = g.N, M = 2 * N + 1, M2 = 2 * M, ky = g.ky0, kx = [];
    for (let m = -N; m <= N; m++) kx.push(g.kx0 + m * g.ratio);
    const homo = !(g.fill > 0 && g.fill < 1) || (g.er[0] === g.eg[0] && g.er[1] === g.eg[1]);
    // region matrices: Q for a homogeneous medium, and its kz
    const kzOf = (e) => kx.map((x) => kzBranch(e[0] - x * x - ky * ky, e[1]));
    const qHomo = (e) => {
      const Q = RC(M2, M2);
      for (let i = 0; i < M; i++) {
        Q.re[i * M2 + i] = ky * kx[i];
        Q.re[i * M2 + M + i] = e[0] - kx[i] * kx[i]; Q.im[i * M2 + M + i] = e[1];
        Q.re[(M + i) * M2 + i] = ky * ky - e[0]; Q.im[(M + i) * M2 + i] = -e[1];
        Q.re[(M + i) * M2 + M + i] = -ky * kx[i];
      }
      return Q;
    };
    // V = −i Q W diag(1/q)
    const vOf = (Q, W, q) => {
      const QW = rcMul(Q, W), V = RC(M2, M2);
      for (let j = 0; j < M2; j++) {
        const [ir, ii] = cinv(q[j]);
        const fr = ii, fi = -ir; // −i/q
        for (let i = 0; i < M2; i++) { const a = QW.re[i * M2 + j], b = QW.im[i * M2 + j]; V.re[i * M2 + j] = a * fr - b * fi; V.im[i * M2 + j] = a * fi + b * fr; }
      }
      return V;
    };
    const k1 = kzOf(g.eps1), k2 = kzOf(g.eps2), q1 = k1.concat(k1), q2 = k2.concat(k2), I2 = rcEye(M2);
    const V1 = vOf(qHomo(g.eps1), I2, q1), V2 = vOf(qHomo(g.eps2), I2, q2);
    let W, V, q;
    if (homo) {
      const e = g.fill >= 1 || (g.er[0] === g.eg[0] && g.er[1] === g.eg[1]) ? g.er : g.eg, kq = kzOf(e);
      W = I2; q = kq.concat(kq); V = vOf(qHomo(e), W, q);
    } else {
      const ce = lamellar(g.er, g.eg, g.fill, N), ci = lamellar(cinv(g.er), cinv(g.eg), g.fill, N);
      if (g.shift) { shiftCoeffs(ce, g.shift, N); shiftCoeffs(ci, g.shift, N); }
      const E = RC(M, M), A = RC(M, M);
      for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) { const c = ce[i - j + 2 * N], d = ci[i - j + 2 * N]; E.re[i * M + j] = c[0]; E.im[i * M + j] = c[1]; A.re[i * M + j] = d[0]; A.im[i * M + j] = d[1]; }
      const Zm = rcSolve(E, rcEye(M)), Exx = rcSolve(A, rcEye(M));
      const P = RC(M2, M2), Q = RC(M2, M2);
      for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) {
        const zr = Zm.re[i * M + j], zi = Zm.im[i * M + j], d = i === j ? 1 : 0;
        P.re[i * M2 + j] = ky * kx[i] * zr; P.im[i * M2 + j] = ky * kx[i] * zi;
        P.re[i * M2 + M + j] = d - kx[i] * zr * kx[j]; P.im[i * M2 + M + j] = -kx[i] * zi * kx[j];
        P.re[(M + i) * M2 + j] = ky * ky * zr - d; P.im[(M + i) * M2 + j] = ky * ky * zi;
        P.re[(M + i) * M2 + M + j] = -ky * zr * kx[j]; P.im[(M + i) * M2 + M + j] = -ky * zi * kx[j];
        Q.re[i * M2 + j] = d * ky * kx[i];
        Q.re[i * M2 + M + j] = E.re[i * M + j] - d * kx[i] * kx[i]; Q.im[i * M2 + M + j] = E.im[i * M + j];
        Q.re[(M + i) * M2 + j] = d * ky * ky - Exx.re[i * M + j]; Q.im[(M + i) * M2 + j] = -Exx.im[i * M + j];
        Q.re[(M + i) * M2 + M + j] = -d * ky * kx[i];
      }
      const eg = rcEig(rcMul(P, Q));
      W = eg.vec; q = [];
      for (let j = 0; j < M2; j++) q.push(kzBranch(-eg.val.re[j], -eg.val.im[j]));
      V = vOf(Q, W, q);
    }
    // X = e^{i q d}
    const X = q.map((z) => { const a = Math.exp(-z[1] * g.d); return [a * Math.cos(z[0] * g.d), a * Math.sin(z[0] * g.d)]; });
    const V2W = rcMul(V2, W), Rl = rcAdd(V, V2W, 1), Rr = rcAdd(V, V2W, -1);
    for (let i = 0; i < M2; i++) for (let j = 0; j < M2; j++) { const a = Rr.re[i * M2 + j], b = Rr.im[i * M2 + j], x = X[j]; Rr.re[i * M2 + j] = a * x[0] - b * x[1]; Rr.im[i * M2 + j] = a * x[1] + b * x[0]; }
    const R = rcSolve(Rl, Rr), XR = RC(M2, M2);
    for (let i = 0; i < M2; i++) for (let j = 0; j < M2; j++) { const a = R.re[i * M2 + j], b = R.im[i * M2 + j], x = X[i]; XR.re[i * M2 + j] = a * x[0] - b * x[1]; XR.im[i * M2 + j] = a * x[1] + b * x[0]; }
    const F = rcMul(W, rcAdd(I2, XR, 1)), G = rcMul(V, rcAdd(I2, XR, -1)), S = rcAdd(G, rcMul(V1, F), 1);
    const a = RC(M2, inc.length);
    inc.forEach((e, c) => { a.re[N * inc.length + c] = e[0][0]; a.im[N * inc.length + c] = e[0][1]; a.re[(M + N) * inc.length + c] = e[1][0]; a.im[(M + N) * inc.length + c] = e[1][1]; });
    const rhs = rcMul(V1, a);
    for (let i = 0; i < rhs.re.length; i++) { rhs.re[i] *= 2; rhs.im[i] *= 2; }
    const cp = rcSolve(S, rhs), r = rcAdd(rcMul(F, cp), a, -1), cm = rcMul(R, cp), Xc = RC(M2, inc.length);
    for (let i = 0; i < M2; i++) for (let c = 0; c < inc.length; c++) { const u = cp.re[i * inc.length + c], v = cp.im[i * inc.length + c], x = X[i]; Xc.re[i * inc.length + c] = u * x[0] - v * x[1] + cm.re[i * inc.length + c]; Xc.im[i * inc.length + c] = u * x[1] + v * x[0] + cm.im[i * inc.length + c]; }
    const t = rcMul(W, Xc);
    const pick = (Mx, c) => { const out = []; for (let i = 0; i < M; i++) out.push([[Mx.re[i * inc.length + c], Mx.im[i * inc.length + c]], [Mx.re[(M + i) * inc.length + c], Mx.im[(M + i) * inc.length + c]]]); return out; };
    return { N, kx, ky, k1, k2, refl: inc.map((_, c) => pick(r, c)), trans: inc.map((_, c) => pick(t, c)) };
  }

  // move a ridge from x = 0 to x = shift·Λ: c_m → c_m·e^{−2πi·m·shift} (mirrors rcwa.rs shift_coeffs)
  function shiftCoeffs(c, shift, N) {
    for (let idx = 0; idx < c.length; idx++) {
      const m = idx - 2 * N;
      if (m === 0) continue;
      const a = -2 * Math.PI * m * shift, co = Math.cos(a), si = Math.sin(a), z = c[idx];
      c[idx] = [z[0] * co - z[1] * si, z[0] * si + z[1] * co];
    }
  }
  // slices of a grating profile from the incidence side: [fill, center shift / Λ, thickness / depth] (mirrors profile_slices)
  function profileSlices(g) {
    const kind = g.profile || 'lamellar', ns = g.slices === undefined || g.slices === null ? 16 : g.slices;
    if (!(Number.isInteger(ns) && ns >= 1 && ns <= 200)) throw new Error('grating slices must be between 1 and 200');
    const u = (j) => (j + 0.5) / ns, fill = g.fill === undefined ? 0.5 : g.fill, out = [];
    if (kind === 'lamellar' || kind === 'polarization') return [[fill, 0, 1]];
    if (kind === 'blazed') { for (let j = 0; j < ns; j++) out.push([u(j), -0.5 + 0.5 * u(j), 1 / ns]); return out; }
    if (kind === 'sinusoidal') { for (let j = 0; j < ns; j++) out.push([Math.acos(Math.min(Math.max(1 - 2 * u(j), -1), 1)) / Math.PI, 0, 1 / ns]); return out; }
    if (kind === 'slanted') {
      const t = Math.tan((g.slant_deg || 0) * Math.PI / 180) * (g.depth_um || 0) / g.period_um;
      for (let j = 0; j < ns; j++) out.push([fill, (0.5 - u(j)) * t, 1 / ns]);
      return out;
    }
    throw new Error("unknown grating profile '" + kind + "' (lamellar, blazed, sinusoidal, slanted or polarization)");
  }
  function rcwaProfile(gr, base, inc) {
    const sl = profileSlices(gr);
    if (sl.length === 1 && sl[0][1] === 0) return rcwaSolve(base, inc);
    if (base.profile === 'polarization' || base.erT || base.egT) throw new Error('blazed, sinusoidal and slanted profiles need isotropic ridge and groove media');
    return rcwaStack(sl.map(([fill, shift, frac]) => Object.assign({}, base, { fill, shift, d: base.d * frac })), inc);
  }
  // stack of isotropic lamellar layers, enhanced transmittance-matrix recursion (mirrors rcwa.rs rcwa_stack)
  function rcwaStack(ls, inc) {
    if (ls.length === 1) return rcwaSolve(ls[0], inc);
    const g = ls[0], N = g.N, M = 2 * N + 1, M2 = 2 * M, ky = g.ky0, kx = [];
    for (let m = -N; m <= N; m++) kx.push(g.kx0 + m * g.ratio);
    const kzOf = (e) => kx.map((x) => kzBranch(e[0] - x * x - ky * ky, e[1]));
    const qHomo = (e) => {
      const Q = RC(M2, M2);
      for (let i = 0; i < M; i++) {
        Q.re[i * M2 + i] = ky * kx[i];
        Q.re[i * M2 + M + i] = e[0] - kx[i] * kx[i]; Q.im[i * M2 + M + i] = e[1];
        Q.re[(M + i) * M2 + i] = ky * ky - e[0]; Q.im[(M + i) * M2 + i] = -e[1];
        Q.re[(M + i) * M2 + M + i] = -ky * kx[i];
      }
      return Q;
    };
    const vOf = (Q, W, q) => {
      const QW = rcMul(Q, W), V = RC(M2, M2);
      for (let j = 0; j < M2; j++) {
        const [ir, ii] = cinv(q[j]);
        const fr = ii, fi = -ir;
        for (let i = 0; i < M2; i++) { const a = QW.re[i * M2 + j], b = QW.im[i * M2 + j]; V.re[i * M2 + j] = a * fr - b * fi; V.im[i * M2 + j] = a * fi + b * fr; }
      }
      return V;
    };
    const k1 = kzOf(g.eps1), k2 = kzOf(g.eps2), q1 = k1.concat(k1), q2 = k2.concat(k2), I2 = rcEye(M2);
    const V1 = vOf(qHomo(g.eps1), I2, q1), V2 = vOf(qHomo(g.eps2), I2, q2);
    const modes = (l) => {
      const same = l.er[0] === l.eg[0] && l.er[1] === l.eg[1];
      if (!(l.fill > 0 && l.fill < 1) || same) {
        const e = l.fill >= 1 || same ? l.er : l.eg, kq = kzOf(e), q = kq.concat(kq);
        return { W: I2, V: vOf(qHomo(e), I2, q), q };
      }
      const ce = lamellar(l.er, l.eg, l.fill, N), ci = lamellar(cinv(l.er), cinv(l.eg), l.fill, N);
      if (l.shift) { shiftCoeffs(ce, l.shift, N); shiftCoeffs(ci, l.shift, N); }
      const E = RC(M, M), A = RC(M, M);
      for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) { const c = ce[i - j + 2 * N], d = ci[i - j + 2 * N]; E.re[i * M + j] = c[0]; E.im[i * M + j] = c[1]; A.re[i * M + j] = d[0]; A.im[i * M + j] = d[1]; }
      const Zm = rcSolve(E, rcEye(M)), Exx = rcSolve(A, rcEye(M));
      const P = RC(M2, M2), Q = RC(M2, M2);
      for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) {
        const zr = Zm.re[i * M + j], zi = Zm.im[i * M + j], d = i === j ? 1 : 0;
        P.re[i * M2 + j] = ky * kx[i] * zr; P.im[i * M2 + j] = ky * kx[i] * zi;
        P.re[i * M2 + M + j] = d - kx[i] * zr * kx[j]; P.im[i * M2 + M + j] = -kx[i] * zi * kx[j];
        P.re[(M + i) * M2 + j] = ky * ky * zr - d; P.im[(M + i) * M2 + j] = ky * ky * zi;
        P.re[(M + i) * M2 + M + j] = -ky * zr * kx[j]; P.im[(M + i) * M2 + M + j] = -ky * zi * kx[j];
        Q.re[i * M2 + j] = d * ky * kx[i];
        Q.re[i * M2 + M + j] = E.re[i * M + j] - d * kx[i] * kx[i]; Q.im[i * M2 + M + j] = E.im[i * M + j];
        Q.re[(M + i) * M2 + j] = d * ky * ky - Exx.re[i * M + j]; Q.im[(M + i) * M2 + j] = -Exx.im[i * M + j];
        Q.re[(M + i) * M2 + M + j] = -d * ky * kx[i];
      }
      const eg = rcEig(rcMul(P, Q)), q = [];
      for (let j = 0; j < M2; j++) q.push(kzBranch(-eg.val.re[j], -eg.val.im[j]));
      return { W: eg.vec, V: vOf(Q, eg.vec, q), q };
    };
    let Y = V2;
    const st = [];
    for (let li = ls.length - 1; li >= 0; li--) {
      const l = ls[li], { W, V, q } = modes(l);
      const X = q.map((z) => { const a = Math.exp(-z[1] * l.d); return [a * Math.cos(z[0] * l.d), a * Math.sin(z[0] * l.d)]; });
      const YW = rcMul(Y, W), Rl = rcAdd(V, YW, 1), Rr = rcAdd(V, YW, -1);
      for (let i = 0; i < M2; i++) for (let j = 0; j < M2; j++) { const a = Rr.re[i * M2 + j], b = Rr.im[i * M2 + j], x = X[j]; Rr.re[i * M2 + j] = a * x[0] - b * x[1]; Rr.im[i * M2 + j] = a * x[1] + b * x[0]; }
      const R = rcSolve(Rl, Rr), XR = RC(M2, M2);
      for (let i = 0; i < M2; i++) for (let j = 0; j < M2; j++) { const a = R.re[i * M2 + j], b = R.im[i * M2 + j], x = X[i]; XR.re[i * M2 + j] = a * x[0] - b * x[1]; XR.im[i * M2 + j] = a * x[1] + b * x[0]; }
      const F = rcMul(W, rcAdd(I2, XR, 1)), G = rcMul(V, rcAdd(I2, XR, -1));
      Y = rcMul(G, rcSolve(F, I2));
      st.push({ W, X, R, F, G });
    }
    st.reverse();
    const S = rcAdd(st[0].G, rcMul(V1, st[0].F), 1), ni = inc.length;
    const a = RC(M2, ni);
    inc.forEach((e, c) => { a.re[N * ni + c] = e[0][0]; a.im[N * ni + c] = e[0][1]; a.re[(M + N) * ni + c] = e[1][0]; a.im[(M + N) * ni + c] = e[1][1]; });
    const rhs = rcMul(V1, a);
    for (let i = 0; i < rhs.re.length; i++) { rhs.re[i] *= 2; rhs.im[i] *= 2; }
    let cp = rcSolve(S, rhs), t = null;
    const r = rcAdd(rcMul(st[0].F, cp), a, -1);
    st.forEach((L, li) => {
      const cm = rcMul(L.R, cp), Xc = RC(M2, ni);
      for (let i = 0; i < M2; i++) for (let c = 0; c < ni; c++) { const u = cp.re[i * ni + c], v = cp.im[i * ni + c], x = L.X[i]; Xc.re[i * ni + c] = u * x[0] - v * x[1] + cm.re[i * ni + c]; Xc.im[i * ni + c] = u * x[1] + v * x[0] + cm.im[i * ni + c]; }
      const eb = rcMul(L.W, Xc);
      if (li + 1 < st.length) cp = rcSolve(st[li + 1].F, eb); else t = eb;
    });
    const pick = (Mx, c) => { const out = []; for (let i = 0; i < M; i++) out.push([[Mx.re[i * ni + c], Mx.im[i * ni + c]], [Mx.re[(M + i) * ni + c], Mx.im[(M + i) * ni + c]]]); return out; };
    return { N, kx, ky, k1, k2, refl: inc.map((_, c) => pick(r, c)), trans: inc.map((_, c) => pick(t, c)) };
  }

  /** Resolve a row's grating at one wavelength. */
  function resolveGrating(g, wl) {
    if (!g) return null;
    if (!(g.period_um > 0)) throw new Error('grating period must be positive');
    const n2 = (m) => { const n = index(m, wl); return cmulz(n, n); };
    const out = { g, er: g.ridge ? n2(g.ridge) : [1, 0], eg: g.groove ? n2(g.groove) : null, erT: null, egT: null, profile: g.profile === 'polarization' ? 'polarization' : 'lamellar' };
    // a birefringent medium (tensor in the grating frame: x along the grating vector, y along the grooves, z the normal)
    if (g.ridge_medium) { if (g.ridge_medium.Iso) out.er = n2(g.ridge_medium.Iso); else out.erT = mediumTensor(g.ridge_medium, wl); }
    if (g.groove_medium) { if (g.groove_medium.Iso) out.eg = n2(g.groove_medium.Iso); else out.egT = mediumTensor(g.groove_medium, wl); }
    return out;
  }
  /**
   * Diffraction order of a ruled grating surface: direction, (s, p) → (s′, p′) Jones matrix and flux factor.
   * The ruling is the phase 2π·m·(x cos a + y sin a)/Λ in the surface's local x–y plane; its gradient,
   * projected into the tangent plane, is the grating vector. Returns null if the order is evanescent.
   */
  // order m (default: the configured one); groove: index filling the grooves when none is given; keyI: cache key of the surface
  // diffractive phase surfaces (mirrors PhaseProfile in rcwa.rs)
  function phaseValue(ph, x, y) {
    const tp = 2 * Math.PI;
    if (ph.kind === 'radial') {
      const rn = typeof ph.norm_radius === 'number' ? ph.norm_radius : 1, r2 = (x * x + y * y) / (rn * rn);
      let p = 0, t = r2; for (const a of ph.coeffs || []) { p += a * t; t *= r2; } return p;
    }
    if (ph.kind === 'hyperbolic') { const f = typeof ph.focal_mm === 'number' ? ph.focal_mm : 100, l0 = (typeof ph.design_um === 'number' ? ph.design_um : 0.55) * 1e-3; return -tp / l0 * (Math.sqrt(x * x + y * y + f * f) - Math.abs(f)); }
    if (ph.kind === 'linear') { const a = (typeof ph.angle_deg === 'number' ? ph.angle_deg : 0) * Math.PI / 180; return tp * (x * Math.cos(a) + y * Math.sin(a)) / ((typeof ph.period_um === 'number' ? ph.period_um : 1) * 1e-3); }
    return 0;
  }
  function phaseGrad(ph, x, y) {
    const tp = 2 * Math.PI;
    if (ph.kind === 'radial') {
      const rn = typeof ph.norm_radius === 'number' ? ph.norm_radius : 1, r2 = (x * x + y * y) / (rn * rn);
      let d = 0, t = 1; (ph.coeffs || []).forEach((a, i) => { d += a * (i + 1) * t; t *= r2; });
      d = d / (rn * rn); return [2 * x * d, 2 * y * d];
    }
    if (ph.kind === 'hyperbolic') { const f = typeof ph.focal_mm === 'number' ? ph.focal_mm : 100, l0 = (typeof ph.design_um === 'number' ? ph.design_um : 0.55) * 1e-3, q = -tp / l0 / Math.sqrt(x * x + y * y + f * f); return [q * x, q * y]; }
    if (ph.kind === 'linear') { const a = (typeof ph.angle_deg === 'number' ? ph.angle_deg : 0) * Math.PI / 180, k = tp / ((typeof ph.period_um === 'number' ? ph.period_um : 1) * 1e-3); return [k * Math.cos(a), k * Math.sin(a)]; }
    return [0, 0];
  }
  function phaseEff(ph, m, wl) {
    if (ph.efficiency === 'kinoform') {
      const mb = Number.isInteger(ph.blaze_order) ? ph.blaze_order : m, x = mb * (typeof ph.design_um === 'number' ? ph.design_um : 0.55) / wl - m;
      if (Math.abs(x) < 1e-12) return 1; const px = Math.PI * x; return (Math.sin(px) / px) ** 2;
    }
    return 1;
  }
  function gratingOrder(prep, i, s, hitP, k, eta, nIn, nOut, refl, geo, mo, groove, keyI) {
    const rg = prep.gratings[i], g = rg.g, wl = prep.wl, m = mo === undefined ? Math.trunc(g.order || 0) : mo;
    let periodUm = g.period_um, angDeg = g.angle_deg || 0, phaseOpl = null, eff = 1;
    if (g.phase) {
      const gr = phaseGrad(g.phase, hitP[0], hitP[1]), gn = Math.hypot(gr[0], gr[1]);
      periodUm = gn > 1e-12 ? 2 * Math.PI / gn * 1e3 : Infinity; angDeg = gn > 1e-12 ? Math.atan2(gr[1], gr[0]) * 180 / Math.PI : 0;
      phaseOpl = m * phaseValue(g.phase, hitP[0], hitP[1]) * wl * 1e-3 / (2 * Math.PI); eff = phaseEff(g.phase, m, wl);
    }
    const a = angDeg * Math.PI / 180;
    const t = m3v(s.rot, [Math.cos(a), Math.sin(a), 0]), gz = eta, tp = vsub(t, vsc(gz, dot(t, gz))), tn = norm(tp);
    if (tn < 1e-9) return null;
    const gx = vsc(tp, 1 / tn), gy = cross(gz, gx), ratio = wl / periodUm * tn;
    const n1 = nIn[0], kx0 = n1 * dot(k, gx), ky0 = n1 * dot(k, gy), kz0 = n1 * dot(k, gz), kxm = kx0 + m * ratio;
    const eo = refl ? cmulz(nIn, nIn) : cmulz(nOut, nOut), kzm = kzBranch(eo[0] - kxm * kxm - ky0 * ky0, eo[1]);
    if (!(kzm[0] > 1e-9)) return null;
    const kOut = unit(vadd(vadd(vsc(gx, kxm), vsc(gy, ky0)), vsc(gz, refl ? -kzm[0] : kzm[0])));
    const flux = Math.abs(kz0) > 0 ? kzm[0] / kz0 : 0, bi = basisIn(k, eta), so = cross(kOut, eta), sn = norm(so);
    const so_ = sn < 1e-12 ? unit(vsub(bi.s, vsc(kOut, dot(bi.s, kOut)))) : vsc(so, 1 / sn), bo = { s: so_, p: cross(kOut, so_), k: kOut };
    const opl = phaseOpl !== null ? phaseOpl : m * (wl / periodUm) * (hitP[0] * Math.cos(a) + hitP[1] * Math.sin(a));
    if (geo) return { kOut, bo, flux, jones: null, opl };
    let Es, Ep;
    if (g.model === 'ideal') {
      const w = (kk) => unit(vsub(gy, vsc(kk, dot(gy, kk)))), wi = w(k), pi = cross(k, wi), wo = w(kOut), po = cross(kOut, wo), amp = Math.sqrt(eff) / Math.sqrt(flux);
      const tpa = (g.t_pass === undefined ? 1 : g.t_pass) * amp, tba = (g.t_block === undefined ? (g.phase ? 1 : 0) : g.t_block) * amp;
      const out = (e) => [0, 1, 2].map((j) => [tpa * dot(pi, e) * po[j] + tba * dot(wi, e) * wo[j], 0]);
      Es = out(bi.s); Ep = out(bi.p);
    } else {
      const N = Math.max(0, Math.min(40, Math.trunc(g.harmonics === undefined ? 10 : g.harmonics)));
      if (Math.abs(m) > N) throw new Error('grating order beyond the harmonics');
      const key = (keyI === undefined ? i : keyI) + '|' + kx0 + '|' + ky0 + '|' + ratio;
      let sol = prep.gcache.get(key);
      if (!sol) {
        const tg = (e) => [[dot(e, gx), 0], [dot(e, gy), 0]], e1 = cmulz(nIn, nIn);
        sol = rcwaProfile(g, { N, kx0, ky0, ratio, d: 2 * Math.PI * (g.depth_um || 0) / wl, fill: g.fill === undefined ? 0.5 : g.fill, er: rg.er, eg: rg.eg || cmulz(groove || nIn, groove || nIn), erT: rg.erT, egT: rg.egT, profile: rg.profile, eps1: e1, eps2: cmulz(nOut, nOut) }, [tg(bi.s), tg(bi.p)]);
        prep.gcache.set(key, sol);
      }
      const idx = m + N, side = refl ? sol.refl : sol.trans, kzz = refl ? sol.k1[idx] : sol.k2[idx];
      const full = (e) => { const num = add(sc(e[0], kxm), sc(e[1], ky0)), q = cdv(num[0], num[1], kzz[0], kzz[1]), ez = refl ? q : [-q[0], -q[1]];
        return [0, 1, 2].map((j) => add(add(sc(e[0], gx[j]), sc(e[1], gy[j])), sc(ez, gz[j]))); };
      Es = full(side[0][idx]); Ep = full(side[1][idx]);
    }
    const pr = (u, E) => add(add(sc(E[0], u[0]), sc(E[1], u[1])), sc(E[2], u[2]));
    return { kOut, bo, flux, opl, jones: [[pr(bo.s, Es), pr(bo.s, Ep)], [pr(bo.p, Es), pr(bo.p, Ep)]] };
  }
  /** Efficiencies of every order of a lamellar grating for TE and TM incidence (mirrors rcwa::efficiency). */
  function gratingEfficiency(req) {
    const wl = req.wl, g = req.grating || {}, rg = resolveGrating(Object.assign({ model: 'rcwa' }, g), wl);
    const n1 = index(req.incident || { Constant: { n: 1, k: 0 } }, wl), n2 = index(req.substrate || { Constant: { n: 1.5, k: 0 } }, wl);
    if (!(Math.abs(req.theta_deg || 0) < 90)) throw new Error('theta_deg must be between −90° and 90° (at grazing incidence no power reaches the grating)');
    const th = (req.theta_deg || 0) * Math.PI / 180, ph = (req.phi_deg || 0) * Math.PI / 180, N = Math.max(0, Math.min(40, Math.trunc(g.harmonics === undefined ? 10 : g.harmonics)));
    const k = [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)], sx = cross(k, [0, 0, 1]), sTE = norm(sx) < 1e-12 ? [0, 1, 0] : unit(sx), pTM = cross(k, sTE);
    const e1 = cmulz(n1, n1), ratio = wl / g.period_um, kx0 = n1[0] * k[0], ky0 = n1[0] * k[1], kz0 = n1[0] * k[2];
    const sol = rcwaProfile(g, { N, kx0, ky0, ratio, d: 2 * Math.PI * (g.depth_um || 0) / wl, fill: g.fill === undefined ? 0.5 : g.fill, er: rg.er, eg: rg.eg || e1, erT: rg.erT, egT: rg.egT, profile: rg.profile, eps1: e1, eps2: cmulz(n2, n2) },
      [[[sTE[0], 0], [sTE[1], 0]], [[pTM[0], 0], [pTM[1], 0]]]);
    const orders = [], sum = { r_te: 0, r_tm: 0, t_te: 0, t_tm: 0 };
    for (let m = -N; m <= N; m++) {
      const idx = m + N, o = { m, kx: sol.kx[idx] };
      for (const [side, kz, sg] of [['r', sol.k1[idx], 1], ['t', sol.k2[idx], -1]]) {
        const prop = kz[0] > 1e-9 && Math.abs(kz[1]) <= 1e-9 * Math.max(1, Math.abs(kz[0]));
        if (!prop) { o[side + '_te'] = null; o[side + '_tm'] = null; o[side + '_angle_deg'] = null; o[side + '_rcp'] = null; o[side + '_lcp'] = null; continue; }
        o[side + '_angle_deg'] = Math.atan2(Math.sqrt(sol.kx[idx] * sol.kx[idx] + ky0 * ky0), kz[0]) * deg * (sol.kx[idx] < 0 ? -1 : 1);
        ['te', 'tm'].forEach((pp, c) => {
          const e = (side === 'r' ? sol.refl : sol.trans)[c][idx], num = add(sc(e[0], sol.kx[idx]), sc(e[1], ky0)), q = cdv(num[0], num[1], kz[0], kz[1]), ez = sg > 0 ? q : [-q[0], -q[1]];
          const eff = kz[0] / kz0 * (abs2(e[0]) + abs2(e[1]) + abs2(ez));
          o[side + '_' + pp] = eff; sum[side + '_' + pp] += eff;
        });
        // circular input (TE ∓ i·TM)/√2: S₃ > 0 ('rcp', this engine's convention) and S₃ < 0 ('lcp')
        const arr = side === 'r' ? sol.refl : sol.trans;
        [['rcp', -1], ['lcp', 1]].forEach(([nm, sg2]) => {
          const e0 = arr[0][idx], e1_ = arr[1][idx], r2 = Math.SQRT1_2;
          const comb = (u, v) => [r2 * (u[0] - sg2 * v[1]), r2 * (u[1] + sg2 * v[0])];
          const ex = comb(e0[0], e1_[0]), ey = comb(e0[1], e1_[1]), num = add(sc(ex, sol.kx[idx]), sc(ey, ky0)), q = cdv(num[0], num[1], kz[0], kz[1]), ez = sg > 0 ? q : [-q[0], -q[1]];
          o[side + '_' + nm] = kz[0] / kz0 * (abs2(ex) + abs2(ey) + abs2(ez));
        });
      }
      orders.push(o);
    }
    return { wl, harmonics: N, orders, sum, te_total: sum.r_te + sum.t_te, tm_total: sum.r_tm + sum.t_tm };
  }

  // ───────── best focus (mirrors FocusSums in analysis.rs) ─────────
  function focusSums(pts) {
    const n = pts.length, o = { a: 0, b: 0, c: 0, n, terms: [] };
    if (!n) return o;
    let px = 0, py = 0, sx = 0, sy = 0;
    for (const [x, y, k] of pts) { px += x; py += y; sx += k[0] / k[2]; sy += k[1] / k[2]; }
    px /= n; py /= n; sx /= n; sy /= n;
    for (const [x, y, k] of pts) {
      const ax = x - px, ay = y - py, bx = k[0] / k[2] - sx, by = k[1] / k[2] - sy;
      o.a += ax * ax + ay * ay; o.b += ax * bx + ay * by; o.c += bx * bx + by * by; o.terms.push([ax, ay, bx, by]);
    }
    return o;
  }
  const bestShift = (f) => (f.c > 0 ? -f.b / f.c : 0);
  const rmsAt = (f, dz) => { if (!f.n) return NaN; let s = 0; for (const t of f.terms) s += sq(t[0] + t[2] * dz) + sq(t[1] + t[3] * dz); return Math.sqrt(s / f.n); };

  // ───────── ray sources (mirrors TraceReq in pt-api) ─────────
  function srcKind(req) { const k = req.source && req.source.kind; return !k ? 'collimated' : k; }
  function srcRadius(req) { const s = req.source; return s && typeof s.radius === 'number' ? s.radius : (req.beam_radius || 0); }
  function aimStop(req) {
    const wants = !!(req.source && req.source.aim === 'stop');
    if (!wants || srcKind(req) === 'list') return null;
    const st = req.prescription.stop;
    if (typeof st === 'number' && st >= 0 && st < req.prescription.rows.length) return st;
    throw new Error('rays are set to aim at the aperture stop, but no surface is marked as the stop');
  }
  function backDistance(req) {
    const st = req.prescription.stop, wants = !!(req.source && req.source.aim === 'stop');
    if (typeof st === 'number' && wants) { const e = stopExtent(buildSystem(req.prescription), st, srcRadius(req)); return Math.max(3 * Math.max(e[0], e[1]), 20); }
    return Math.max(3 * srcRadius(req), 20);
  }
  function launches(req) {
    const src = req.source || {};
    if (srcKind(req) === 'point') {
      let pts = (src.points || []).slice();
      if (!pts.length) { if (!src.position) throw new Error('point source needs a position'); pts = [src.position]; }
      return pts.map((p) => { if (p[2] >= 0) throw new Error('the point source must lie in front of the first vertex (z < 0)'); return { L: { p: p.slice() }, label: p }; });
    }
    if (srcKind(req) === 'collimated') {
      let fs = (src.fields || []).slice();
      if (!fs.length) fs = [src.field || req.field || [0, 0]];
      const back = backDistance(req), rad = Math.PI / 180;
      return fs.map((f) => ({ L: { dir: unit([Math.tan(f[0] * rad), Math.tan(f[1] * rad), 1]), back }, label: f }));
    }
    return [];
  }
  function sourceRays(req, sys, state, forceGrid) {
    const src = req.source || {}, kind = srcKind(req), radius = srcRadius(req);
    const pattern = forceGrid ? 'grid' : (src.pattern !== undefined && src.pattern !== null ? src.pattern : req.pattern || '');
    const n = src.n !== undefined && src.n !== null ? src.n : req.n || 0, out = [];
    if (kind === 'list') {
      for (const r of src.rays || []) {
        if (r.k[0] === 0 && r.k[1] === 0 && r.k[2] === 0) throw new Error('a ray in the list has a zero direction vector');
        const st = r.jones ? jonesState(r.jones) : state, wl = r.wl && r.wl > 0 ? r.wl : req.wl;
        out.push({ r: r.r.slice(), k: unit(r.k), wl, pp: [r.r[0], r.r[1]], state: st, field: 0, aimed: null });
      }
      return out;
    }
    if (kind !== 'point' && kind !== 'collimated') throw new Error("unknown source kind '" + kind + "'");
    const ls = launches(req), stop = aimStop(req), wls = wavelengths(req);
    if (stop === null) {
      ls.forEach((l, fi) => { for (const wl of wls) for (const pp of pupilPoints(pattern, radius, n)) { const ry = launchRay(l.L, pp[0], pp[1]); out.push({ r: ry.r, k: ry.k, wl, pp, state, field: fi, aimed: null }); } });
    } else {
      const [ax, ay] = stopExtent(sys, stop, radius), asys = aimingSystem(sys, stop), preps = wls.map((w) => prepare(asys, w));
      const tgs = pupilPoints(pattern, 1, n).map((pp) => [pp[0] * ax, pp[1] * ay]), seeds = tgs.length >= AIM_WARM_MIN ? seedTargets(tgs) : null;
      ls.forEach((l, fi) => wls.forEach((wl, wi) => {
        aimMany(preps[wi], l.L, tgs, seeds).forEach((a, q) => {
          const ry = launchRay(l.L, a.x, a.y);
          out.push({ r: ry.r, k: ry.k, wl, pp: tgs[q], state, field: fi, aimed: a.ok });
        });
      }));
    }
    return out;
  }
  function chiefRay(req, sys, fi, wl) {
    const ls = launches(req);
    if (!ls[fi]) return null;
    const stop = aimStop(req);
    if (stop === null) return launchRay(ls[fi].L, 0, 0);
    const a = aim(prepare(aimingSystem(sys, stop), wl), ls[fi].L, [0, 0]);
    return launchRay(ls[fi].L, a.x, a.y);
  }
  function prepCache(sys) { const m = new Map(); return (wl) => { if (!m.has(wl)) m.set(wl, prepare(sys, wl)); return m.get(wl); }; }
  function imageDistance(sys, objectZ, wl) {
    const u = 1e-5, prep = prepare(sys, wl), P = [0, 0, objectZ];
    const a = trace(prep, P, [0, 0, 1]), b = trace(prep, P, [0, u, 1]);
    if (!pathOk(a) || !pathOk(b) || !a.hits.length) return null;
    const ye = m3v(a.hits[a.hits.length - 1].q_cum, [0, 1, 0]), ka = a.end.k, kb = b.end.k, slope = dot(kb, ye) / dot(kb, ka);
    if (Math.abs(slope) < 1e-14) return null;
    const w = vsub(b.end.r, a.end.r), w0 = vsub(w, vsc(kb, dot(w, ka) / dot(kb, ka)));
    return -dot(w0, ye) / slope;
  }
  // ───────── damped least-squares optimizer (mirrors optimize.rs) ─────────
  const OPT_SCALE = { curvature: 0.01, curvature_x: 0.01, thickness: 1, conic: 1, conic_x: 1, a4: 1e-5, a6: 1e-8, a8: 1e-11, a10: 1e-14, a12: 1e-17, a14: 1e-20, a16: 1e-23, a18: 1e-26, a20: 1e-29, layer_nm: 10, zernike: 1e-3, qcon: 1e-3, poly: 1e-5, tilt: 0.1, decenter: 0.01, crystal_euler: 1 };
  const ASPH_INDEX = { a4: 0, a6: 1, a8: 2, a10: 3, a12: 4, a14: 5, a16: 6, a18: 7, a20: 8 };
  function getVar(p, v) {
    const r = p.rows[v.row];
    if (!r) throw new Error('variable refers to row ' + (v.row + 1) + ' which does not exist');
    if (v.param === 'curvature') return r.radius && Number.isFinite(r.radius) && r.radius !== 0 ? 1 / r.radius : 0;
    if (v.param === 'thickness') return r.thickness;
    if (v.param === 'conic') return r.conic || 0;
    if (v.param === 'curvature_x' || v.param === 'conic_x') {
      if (r.kind !== 'biconic') throw new Error(v.param + ' varies the x section of a biconic surface; row ' + (v.row + 1) + ' is not one');
      return v.param === 'conic_x' ? r.conic_x || 0 : r.radius_x && Number.isFinite(r.radius_x) ? 1 / r.radius_x : 0;
    }
    if (v.param === 'layer_nm') {
      const it = r.coating && r.coating.items && typeof v.layer === 'number' ? r.coating.items[v.layer] : null;
      if (!it || !it.Layer) throw new Error('layer ' + ((typeof v.layer === 'number' ? v.layer : 0) + 1) + ' of the coating on row ' + (v.row + 1) + ' is not a single layer');
      return thicknessNm(it.Layer);
    }
    const ti = typeof v.term === 'number' ? v.term : 0;
    if (v.param === 'zernike' || v.param === 'qcon') { const a = (r[v.param] || [])[ti]; return a === undefined ? 0 : a; }
    if (v.param === 'poly') { const t = (r.poly || [])[ti]; if (!t) throw new Error('row ' + (v.row + 1) + ' has no polynomial term ' + (ti + 1)); return t[2]; }
    if (v.param === 'tilt') { if (ti > 2 || ti < 0) throw new Error('tilt terms are 0 (about x), 1 (y), 2 (z)'); return (r.tilt || [0, 0, 0])[ti]; }
    if (v.param === 'decenter') { if (ti > 1 || ti < 0) throw new Error('decenter terms are 0 (x), 1 (y)'); return (r.decenter || [0, 0])[ti]; }
    if (v.param === 'crystal_euler') { if (!r.crystal) throw new Error('row ' + (v.row + 1) + ' has no crystal'); if (ti > 2 || ti < 0) throw new Error('crystal_euler terms are 0, 1, 2'); return (r.crystal.euler || [0, 0, 0])[ti]; }
    if (!(v.param in ASPH_INDEX)) throw new Error("unknown variable '" + v.param + "'");
    if ((r.kind || 'standard') !== 'standard') throw new Error(v.param + ' is a term of a standard (even-asphere) surface; row ' + (v.row + 1) + ' is not one');
    const a = (r.asphere || [])[ASPH_INDEX[v.param]];
    return a === undefined ? 0 : a;
  }
  function setVar(p, v, value) {
    const r = p.rows[v.row];
    if (v.param === 'curvature') r.radius = Math.abs(value) < 1e-15 ? null : 1 / value;
    else if (v.param === 'thickness') r.thickness = value;
    else if (v.param === 'conic') r.conic = value;
    else if (v.param === 'curvature_x') r.radius_x = Math.abs(value) < 1e-15 ? null : 1 / value;
    else if (v.param === 'conic_x') r.conic_x = value;
    else if (v.param === 'layer_nm') {
      const it = r.coating && r.coating.items && typeof v.layer === 'number' ? r.coating.items[v.layer] : null;
      const put = (row, k) => { const rr = p.rows[row], q = rr && rr.coating && rr.coating.items ? rr.coating.items[k] : null; if (q && q.Layer) { const items = rr.coating.items.slice(); items[k] = { Layer: Object.assign({}, q.Layer, { thickness: { Nm: value } }) }; rr.coating = Object.assign({}, rr.coating, { items }); } };
      if (it && it.Layer) put(v.row, v.layer);
      for (const [row, k] of v.tied || []) put(row, k);
    }
    else if (v.param === 'zernike' || v.param === 'qcon') { const i = typeof v.term === 'number' ? v.term : 0; const c = (r[v.param] || []).slice(); while (c.length <= i) c.push(0); c[i] = value; r[v.param] = c; }
    else if (v.param === 'poly') { const i = typeof v.term === 'number' ? v.term : 0; if (r.poly && r.poly[i]) { r.poly = r.poly.map((t) => t.slice()); r.poly[i][2] = value; } }
    else if (v.param === 'tilt') { const i = typeof v.term === 'number' ? v.term : 0; if (i <= 2) { r.tilt = (r.tilt || [0, 0, 0]).slice(); r.tilt[i] = value; } }
    else if (v.param === 'decenter') { const i = typeof v.term === 'number' ? v.term : 0; if (i <= 1) { r.decenter = (r.decenter || [0, 0]).slice(); r.decenter[i] = value; } }
    else if (v.param === 'crystal_euler') { const i = typeof v.term === 'number' ? v.term : 0; if (r.crystal && i <= 2) { const e = (r.crystal.euler || [0, 0, 0]).slice(); e[i] = value; r.crystal = Object.assign({}, r.crystal, { euler: e }); } }
    else if (v.param in ASPH_INDEX) { const i = ASPH_INDEX[v.param]; r.asphere = (r.asphere || []).slice(); while (r.asphere.length <= i) r.asphere.push(0); r.asphere[i] = value; }
  }
  const clonePresc = (p) => Object.assign({}, p, { rows: p.rows.map((r) => Object.assign({}, r)) });
  // the end of a ray's polarization trace (optimize::PolEnd), from the full tracer (which must have hits) or the batch tracer
  const polEndPath = (pth) => { const h = pth.hits[pth.hits.length - 1]; return { prt: h.prt_cum, q: h.q_cum, first: pth.hits[0].bi, last: h.bo, flux: h.flux_cum, kEnd: pth.end.k }; };
  function polEndBatch(g) {
    const b = g.pol, v = (a) => a.map((x) => x[0] + x[1]);
    const basis = (sv, pv) => { const s_ = v(sv), p_ = v(pv); return { s: s_, p: p_, k: cross(s_, p_) }; };
    const prt = [0, 1, 2].map((i) => [0, 1, 2].map((j) => { const c = b.prt[3 * i + j]; return [c[0][0] + c[0][1], c[1][0] + c[1][1]]; }));
    const q = [0, 1, 2].map((i) => [0, 1, 2].map((j) => b.q[3 * i + j][0] + b.q[3 * i + j][1]));
    return { prt, q, first: basis(b.s_in, b.p_in), last: basis(b.s_out, b.p_out), flux: b.flux[0] + b.flux[1], kEnd: v(g.k) };
  }
  const polEndJones = (pe) => jonesFromPrt(pe.prt, pe.first, pe.last);
  // polarization figures of one traced ray (mirrors optimize::ray_pol)
  function rayPol(pe, k0, st) {
    const ret = retardance(jonesFromPrt(cm3mul(cm3(m3T(pe.q)), pe.prt), pe.first, pe.first)) * deg, [x, y] = transverseBasis(k0);
    const eIn = [0, 1, 2].map((i) => add(sc(st[0], x[i]), sc(st[1], y[i]))), e = cm3v(pe.prt, eIn);
    let ov = [0, 0], ne = 0, ni = 0;
    for (let i = 0; i < 3; i++) {
      let zi = [0, 0];
      for (let j = 0; j < 3; j++) zi = add(zi, sc(eIn[j], pe.q[i][j]));
      ov = add(ov, mul(conj(zi), e[i])); ne += abs2(e[i]); ni += abs2(zi);
    }
    const leak = ne > 0 && ni > 0 ? Math.max(1 - abs2(ov) / (ne * ni), 0) : 0, j = polEndJones(pe);
    return [Number.isFinite(ret) ? ret : NaN, diattenuation(j), leak, meanIntensity(j) * pe.flux];
  }
  // output-state error of one ray (mirrors optimize::ray_state_err)
  function rayStateErr(pe, k0, st, t) {
    const [x, y] = transverseBasis(k0);
    const eIn = [0, 1, 2].map((i) => add(sc(st[0], x[i]), sc(st[1], y[i]))), e = cm3v(pe.prt, eIn), [xo, yo] = transverseBasis(pe.kEnd);
    let ex = [0, 0], ey = [0, 0];
    for (let i = 0; i < 3; i++) { ex = add(ex, sc(e[i], xo[i])); ey = add(ey, sc(e[i], yo[i])); }
    const s0 = abs2(ex) + abs2(ey);
    if (!(s0 > 0)) return NaN;
    const xy = mul(conj(ex), ey), sv = [(abs2(ex) - abs2(ey)) / s0, 2 * xy[0] / s0, -2 * xy[1] / s0];
    const tn = Math.max(Math.sqrt(t[0] * t[0] + t[1] * t[1] + t[2] * t[2]), 1e-300), d = (sv[0] * t[0] + sv[1] * t[1] + sv[2] * t[2]) / tn;
    return Math.acos(Math.min(Math.max(d, -1), 1)) * 180 / Math.PI;
  }
  // custom merit operands (mirrors optimize::pick / aggregate / custom_values)
  function optPick(v, path) {
    const toks = []; let cur = '', i = 0; const s = String(path).trim();
    while (i < s.length) {
      const ch = s[i++];
      if (ch === '.') { if (cur) { toks.push({ key: cur }); cur = ''; } }
      else if (ch === '[') {
        if (cur) { toks.push({ key: cur }); cur = ''; }
        const j = s.indexOf(']', i);
        if (j < 0) throw new Error("unclosed [ in path '" + path + "'");
        const inner = s.slice(i, j).trim(); i = j + 1;
        if (inner === '*') toks.push({ all: true });
        else { if (!/^[+-]?\d+$/.test(inner)) throw new Error('bad index [' + inner + "] in path '" + path + "'"); toks.push({ idx: parseInt(inner, 10) }); }
      } else cur += ch;
    }
    if (cur) toks.push({ key: cur });
    let set = [v];
    for (const t of toks) {
      const next = [];
      for (const x of set) {
        if (t.key !== undefined) { if (x && typeof x === 'object' && !Array.isArray(x) && x[t.key] !== undefined) next.push(x[t.key]); }
        else if (t.idx !== undefined) { if (Array.isArray(x)) { const j = t.idx < 0 ? x.length + t.idx : t.idx; if (j >= 0 && j < x.length) next.push(x[j]); } }
        else if (Array.isArray(x)) for (const y of x) next.push(y);
      }
      set = next;
    }
    const out = [];
    const nums = (x) => { if (typeof x === 'number') out.push(x); else if (x === null) return; else if (typeof x === 'boolean') out.push(x ? 1 : 0); else if (Array.isArray(x)) x.forEach(nums); };
    set.forEach(nums);
    return out;
  }
  function optAggregate(xs, agg) {
    const v = xs.filter((x) => Number.isFinite(x));
    if (!v.length) return null;
    const n = v.length;
    switch (agg) {
      case 'mean': { let s = 0; for (const x of v) s += x; return s / n; }
      case 'sum': { let s = 0; for (const x of v) s += x; return s; }
      case 'max': return v.reduce((a, b) => Math.max(a, b), -Infinity);
      case 'min': return v.reduce((a, b) => Math.min(a, b), Infinity);
      case 'rms': { let s = 0; for (const x of v) s += x * x; return Math.sqrt(s / n); }
      case 'maxabs': return v.reduce((a, b) => Math.max(a, Math.abs(b)), 0);
      default: throw new Error("unknown aggregate '" + agg + "' (mean, max, min, sum, rms, maxabs)");
    }
  }
  const OPT_NO_NEST = ['optimize', 'global_optimize', 'tolerance', 'coating_optimize', 'validate', 'report'];
  // fields a custom operand's command inherits from the optimization (mirrors optimize::CUSTOM_INHERIT)
  const OPT_INHERIT = ['source', 'wavelengths', 'polarization'];
  const optContext = (req) => { const o = {}; for (const k of OPT_INHERIT) if (req[k] !== undefined && req[k] !== null) o[k] = req[k]; return o; };
  function optCustom(ops, p, wl, ctx) {
    const cache = new Map(), vals = [], res = [], notes = [];
    ops.forEach((op, k) => {
      const name = op.cmd && typeof op.cmd.cmd === 'string' ? op.cmd.cmd : null;
      if (!name) throw new Error('custom operand ' + (k + 1) + ': the request has no cmd');
      if (OPT_NO_NEST.includes(name)) throw new Error('custom operand ' + (k + 1) + ": '" + name + "' cannot be used inside an optimization");
      const key = canon(op.cmd);
      let out;
      if (cache.has(key)) out = cache.get(key);
      else {
        const r = Object.assign({}, op.cmd, { prescription: JSON.parse(JSON.stringify(p)) });
        if (r.wl === undefined || r.wl === null) r.wl = wl;
        for (const f of OPT_INHERIT) if ((r[f] === undefined || r[f] === null) && ctx && ctx[f] !== undefined) r[f] = JSON.parse(JSON.stringify(ctx[f]));
        let o;
        try { o = call(r); } catch (e) { o = { error: e.message }; }
        out = o && o.error === undefined ? { ok: JSON.parse(JSON.stringify(o)) } : { err: o && typeof o.error === 'string' ? o.error : 'error' };
        cache.set(key, out);
      }
      let v = null;
      if (out.ok) {
        v = optAggregate(optPick(out.ok, op.path), typeof op.agg === 'string' ? op.agg : 'mean');
        if (v === null) notes.push('custom operand ' + (k + 1) + ' (' + name + ' → ' + op.path + '): the path matched no number, so it adds a constant 1000 × weight');
      } else notes.push('custom operand ' + (k + 1) + ' (' + name + ' → ' + op.path + '): the command failed (' + out.err + '), so it adds a constant 1000 × weight');
      const w = typeof op.weight === 'number' ? op.weight : 1, kind = typeof op.op === 'string' ? op.op : 'target';
      if (v === null) res.push(1e3 * w);
      else if (kind === 'target') res.push((v - op.value) * w);
      else if (kind === 'min') res.push(Math.max(op.value - v, 0) * w);
      else if (kind === 'max') res.push(Math.max(v - op.value, 0) * w);
      else throw new Error('custom operand ' + (k + 1) + ": unknown op '" + kind + "' (target, min, max)");
      vals.push(v === null ? null : v);
    });
    return [vals, res, notes];
  }
  // geo (mirrors optimize.rs): residuals from a geometric trace when no operand needs polarization
  /** The batch arithmetic a request's `backend`/`precision` ask for, or null (as batch::mode; this engine has no GPU). */
  function batchModeOf(req) {
    if ((req.backend === undefined || req.backend === null) && (req.precision === undefined || req.precision === null)) return null;
    const be = req.backend === undefined || req.backend === null ? 'cpu' : req.backend;
    if (typeof be !== 'string') throw new Error('backend must be "cpu" or "gpu"');
    if (be !== 'cpu' && be !== 'gpu') throw new Error("unknown backend '" + be + "' (cpu, gpu)");
    if (be === 'gpu') throw new Error('this build of the engine has no GPU backend (build pt-api with the `gpu` feature; the browser engine has none)');
    if (req.precision !== undefined && req.precision !== null && typeof req.precision !== 'string') throw new Error('precision must be a string');
    return batchPrecision(typeof req.precision === 'string' ? req.precision : 'f64');
  }
  // sag of a row's surface at (x, y) from its prescription (mirrors optimize::row_sag)
  function rowSag(r, x, y) {
    const cv = (q) => (typeof q === 'number' && Number.isFinite(q) && q !== 0 ? 1 / q : 0), kind = r.kind || 'standard', k = r.conic || 0;
    if (kind === 'mesh') return 0;
    const cy = cv(r.radius), cx = kind === 'biconic' ? cv(r.radius_x) : cy, kx = kind === 'biconic' ? r.conic_x || 0 : k, x2 = x * x, y2 = y * y;
    let z = (cx * x2 + cy * y2) / (1 + Math.sqrt(Math.max(1 - (1 + kx) * cx * cx * x2 - (1 + k) * cy * cy * y2, 0)));
    const norm = r.norm_radius > 0 ? r.norm_radius : typeof r.semi_diameter === 'number' ? r.semi_diameter : 1;
    if (kind === 'standard') { const r2 = x2 + y2; let q = r2 * r2; for (const a of r.asphere || []) { z += a * q; q *= r2; } }
    else if (kind === 'polynomial') { for (const t of r.poly || []) z += t[2] * Math.pow(x, t[0]) * Math.pow(y, t[1]); }
    else if (kind === 'zernike') z += zernikeSag(r.zernike || [], norm, r.zernike_set === 'standard', x, y)[0];
    else if (kind === 'qcon') z += qconSag(r.qcon || [], norm, x, y)[0];
    return z;
  }
  // the spaces between surfaces, along the light (mirrors optimize::gaps)
  function optGaps(p, wl) {
    const seq = p.rows.map((_, i) => i).filter((i) => !p.rows[i].nonsequential), out = [];
    const sd = (r) => { const e = apExtent(rowAperture(r)), h = e ? Math.max(e[0], e[1]) : 0; return h > 0 && Number.isFinite(h) ? h : null; };
    let dir = 1, glass = p.ambient ? index(p.ambient, wl)[0] > 1.01 : false;
    for (let j = 0; j + 1 < seq.length; j++) {
      const a = p.rows[seq[j]], b = p.rows[seq[j + 1]];
      if (a.mirror || a.follow === 'Fold' || a.surface_mode === 'reflect') dir = -dir; else glass = index(a.material, wl)[0] > 1.01;
      if (b.global) continue;
      let edge = null;
      const sa = sd(a), sb = sd(b);
      if (j + 2 !== seq.length && (sa !== null || sb !== null)) {
        const ha = sa !== null ? sa : sb, hb = sb !== null ? sb : sa;
        edge = Infinity;
        for (const [x, y] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) edge = Math.min(edge, dir * (a.thickness + rowSag(b, x * hb, y * hb) - rowSag(a, x * ha, y * ha)));
      }
      out.push({ row: seq[j], glass, center: dir * a.thickness, edge });
    }
    return out;
  }
  function optGapNotes(start, p, ops, wl) {
    const before = optGaps(start, wl), out = [];
    optGaps(p, wl).forEach((g, i) => {
      const g0 = before[i]; if (!g0) return;
      const what = g.glass ? 'glass' : 'air', lims = g.glass ? [ops.min_center_glass, ops.min_edge_glass] : [ops.min_center_air, ops.min_edge_air];
      [[g.center, g0.center, lims[0]], [g.edge, g0.edge, lims[1]]].forEach(([now, was, lim], k) => {
        if (now === null) return;
        const place = k === 0 ? 'center' : 'edge';
        if (lim && now < lim.value - 0.01) out.push('the ' + what + ' after row ' + (g.row + 1) + ' is ' + now.toFixed(3) + ' mm at the ' + place + ', below the ' + String(lim.value) + " mm limit: raise the limit's weight");
        else if (now < -1e-6 && (was === null || Math.abs(was - now) > 1e-9)) out.push('the ' + what + ' after row ' + (g.row + 1) + ' is ' + now.toFixed(3) + ' mm at the ' + place + ': its surfaces cross, so it cannot be built. Set a minimum on the thickness or a min_' + place + '_' + what + ' limit');
      });
    });
    return out;
  }
  // each ray's weight over the mean weight, or null (mirrors optimize::ray_weights)
  function optRayWeights(ops, rays, nf, wls) {
    const fw = ops.field_weights, lw = ops.wavelength_weights;
    if (!fw && !lw) return null;
    for (const [name, w, n, what] of [['field_weights', fw, nf, 'field'], ['wavelength_weights', lw, wls.length, 'wavelength']]) {
      if (!w) continue;
      if (w.length !== n) throw new Error(name + ': ' + w.length + ' weights for ' + n + ' ' + what + 's; give one for each');
      if (w.some((x) => !(Number.isFinite(x) && x >= 0))) throw new Error(name + ': weights must be numbers ≥ 0');
    }
    const w = rays.map((b) => { const i = wls.indexOf(b.wl); return (fw ? fw[b.field] : 1) * (lw && i >= 0 ? lw[i] : 1); });
    let sum = 0; for (const x of w) sum += x;
    const mean = sum / Math.max(w.length, 1);
    if (!(mean > 0)) throw new Error('the field and wavelength weights leave no ray with a weight above 0');
    return w.map((x) => x / mean);
  }
  const optNeedsPol = (ops) => !!(ops && (ops.retardance || ops.diattenuation || ops.leak || ops.transmission_min || ops.state_error));
  function optResiduals(req, p, ops, ignore, geo, ctx, mode) {
    const need = optNeedsPol(ops), geoArg = !!geo;
    geo = geoArg && !need;
    const q = clonePresc(p);
    if (ignore) q.rows.forEach((row, i) => { if (q.stop !== i) { row.aperture = 'None'; row.semi_diameter = null; } });
    const req2 = Object.assign({}, req, { prescription: q }), sys = buildSystem(q), rays = sourceRays(req2, sys, null, true);
    const ls = imageSurf(sys);
    if (!ls) throw new Error('empty system');
    const at = prepCache(sys), n = rays.length, land = [], pq = [], sq = [], st = inputState(req) || [[1, 0], [0, 0]];
    if (mode) {
      // the batch tracer at the request's precision (as optimize.rs residuals_many), one batch system per wavelength
      const wls = [];
      for (const b of rays) if (!wls.includes(b.wl)) wls.push(b.wl);
      for (let i = 0; i < n; i++) { land.push(null); pq.push(null); if (ops.state_error) sq.push(null); }
      const bsyss = wls.map((wl) => batchSystem(at(wl)));
      // polarization where the full tracer would trace it: always for polarization operands, else unless `geo`
      // (the diagnostics), as far as the batch tracer can (else those stay NaN)
      const unsupported = bsyss.map((b) => b.polUnsupported).find((x) => x);
      if (need && unsupported) throw new Error(unsupported);
      const pol = need || (!geoArg && !unsupported);
      for (let w = 0; w < wls.length; w++) {
        const bsys = bsyss[w], wl = wls[w], idx = [];
        rays.forEach((b, i) => { if (b.wl === wl) idx.push(i); });
        const got = batchTrace(bsys, idx.map((i) => ({ r: rays[i].r, k: rays[i].k })), mode, pol);
        idx.forEach((i, j) => {
          const g = got[j];
          if (g.pol && g.pol.hit && g.stop === 'ok') {
            const pe = polEndBatch(g);
            pq[i] = rayPol(pe, rays[i].k, st);
            if (ops.state_error) sq[i] = rayStateErr(pe, rays[i].k, st, ops.state_error.target);
          }
          if (g.stop !== 'ok') return;
          // relative to the image vertex before rounding to f64
          land[i] = m3v(ls.rotT, [0, 1, 2].map((c) => (g.r[c][0] - ls.origin[c]) + g.r[c][1]));
        });
      }
    }
    for (const b of mode ? [] : rays) {
      const pth = trace(at(b.wl), b.r, b.k, geo), ok = pathOk(pth) && pth.hits.length;
      land.push(ok ? m3v(ls.rotT, vsub(pth.end.r, ls.origin)) : null);
      const pe = ok && !geo ? polEndPath(pth) : null;
      if (ops.state_error) sq.push(pe ? rayStateErr(pe, b.k, st, ops.state_error.target) : null);
      pq.push(pe ? rayPol(pe, b.k, st) : null);
    }
    let nf = 0;
    for (const b of rays) nf = Math.max(nf, b.field + 1);
    const cen = []; for (let i = 0; i < nf; i++) cen.push([0, 0, 0]);
    const wl0 = (Array.isArray(req.wavelengths) ? req.wavelengths : []).filter((w) => Number.isFinite(w) && w > 0);
    const wts = optRayWeights(ops, rays, nf, wl0.length ? wl0 : [req.wl]), wt = (i) => (wts ? wts[i] : 1), rt = (i) => (wts ? Math.sqrt(wts[i]) : 1);
    rays.forEach((b, i) => { const l = land[i]; if (l) { const c = cen[b.field], w = wt(i); c[0] += w * l[0]; c[1] += w * l[1]; c[2] += w; } });
    for (const c of cen) if (c[2] > 0) { c[0] /= c[2]; c[1] /= c[2]; }
    const scale0 = ops.spot_weight * 1000 / Math.sqrt(Math.max(n, 1)), r = [];
    let ss = 0, ok = 0, failed = 0;
    rays.forEach((b, i) => {
      const l = land[i], scale = scale0 * rt(i);
      if (l) { const dx = l[0] - cen[b.field][0], dy = l[1] - cen[b.field][1]; r.push(dx * scale, dy * scale); ss += wt(i) * (dx * dx + dy * dy); ok += wt(i); }
      else { r.push(scale, scale); failed++; }
    });
    const fo = handlers.first_order_inf({ prescription: q, wl: req.wl });
    const efl = fo && Number.isFinite(fo.efl) ? fo.efl : null;
    if (ops.efl) r.push(efl !== null ? (efl - ops.efl.value) * ops.efl.weight : 1e3 * ops.efl.weight);
    let track = 0;
    for (let i = 0; i < q.rows.length - 1; i++) track += q.rows[i].thickness;
    if (ops.track_max) r.push(Math.max(track - ops.track_max.value, 0) * ops.track_max.weight);
    if (OPT_GAPS.some((k) => ops[k])) {
      // from p: the traced copy has its apertures (so its edges) removed
      for (const g of optGaps(p, req.wl)) {
        const cT = g.glass ? ops.min_center_glass : ops.min_center_air, eT = g.glass ? ops.min_edge_glass : ops.min_edge_air;
        if (cT) r.push(Math.max(cT.value - g.center, 0) * cT.weight);
        if (eT && g.edge !== null) r.push(Math.max(eT.value - g.edge, 0) * eT.weight);
      }
    }
    const sn = 1 / Math.sqrt(Math.max(n, 1));
    [[ops.retardance, 0], [ops.diattenuation, 1], [ops.leak, 2], [ops.transmission_min, 3]].forEach(([tg, k]) => {
      if (!tg) return;
      for (let i = 0; i < pq.length; i++) {
        const q = pq[i];
        if (!q) { r.push(0); continue; }
        const x = q[k], v = k === 2 ? Math.sqrt(Math.max(x - tg.value, 0)) : k === 3 ? Math.max(tg.value - x, 0) : Number.isFinite(x) ? x - tg.value : 0;
        r.push(v * tg.weight * (sn * rt(i)));
      }
    });
    let sSe = 0, nSe = 0;
    if (ops.state_error) { const se = ops.state_error, w = typeof se.weight === 'number' ? se.weight : 1, v0 = typeof se.value === 'number' ? se.value : 0; sq.forEach((a, i) => { if (a !== null && Number.isFinite(a)) { sSe += a; nSe++; r.push(Math.max(a - v0, 0) * w * (sn * rt(i))); } else r.push(0); }); }
    let custom = [], notes = [];
    if (ops.custom && ops.custom.length) { const [vals, res, nt] = optCustom(ops.custom, p, req.wl, ctx); for (const x of res) r.push(x); custom = vals; notes = nt; }
    let sR = 0, nR = 0, sD = 0, sL = 0, sT = 0, nOk = 0;
    for (const q of pq) { if (!q) continue; if (Number.isFinite(q[0])) { sR += q[0] * q[0]; nR++; } sD += q[1]; sL += q[2]; sT += q[3]; nOk++; }
    const mean = (s_, k) => (k > 0 ? s_ / k : NaN);
    return { r, diag: { rms_um: ok > 0 ? Math.sqrt(ss / ok) * 1000 : null, efl, track, failed, rays: n, ret_rms_deg: nn(Math.sqrt(mean(sR, nR))), dia_mean: nn(mean(sD, nOk)), leak_mean: nn(mean(sL, nOk)), t_mean: nn(mean(sT, nOk)), state_err_mean_deg: nn(mean(sSe, nSe)), custom }, notes };
  }
  function solveLinear(a, b) {
    const n = b.length;
    a = a.map((row) => row.slice()); b = b.slice();
    for (let col = 0; col < n; col++) {
      let piv = col;
      for (let row = col + 1; row < n; row++) if (Math.abs(a[row][col]) > Math.abs(a[piv][col])) piv = row;
      if (Math.abs(a[piv][col]) < 1e-300) return null;
      let t = a[col]; a[col] = a[piv]; a[piv] = t; t = b[col]; b[col] = b[piv]; b[piv] = t;
      for (let row = col + 1; row < n; row++) {
        const f = a[row][col] / a[col][col];
        for (let k = col; k < n; k++) a[row][k] -= f * a[col][k];
        b[row] -= f * b[col];
      }
    }
    const x = new Array(n).fill(0);
    for (let row = n - 1; row >= 0; row--) { let s = b[row]; for (let k = row + 1; k < n; k++) s -= a[row][k] * x[k]; x[row] = s / a[row][row]; }
    return x;
  }
  const dotv = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  // unknown fields are errors, as serde's deny_unknown_fields makes them in optimize.rs
  const OPT_GAPS = ['min_center_glass', 'min_edge_glass', 'min_center_air', 'min_edge_air'];
  const OPT_FIELDS = {
    operands: ['spot_weight', 'efl', 'track_max', 'retardance', 'diattenuation', 'leak', 'transmission_min', 'state_error', 'custom', ...OPT_GAPS, 'field_weights', 'wavelength_weights'],
    target: ['value', 'weight'], state: ['target', 'value', 'weight'],
    custom: ['cmd', 'path', 'agg', 'op', 'value', 'weight'],
    variable: ['row', 'param', 'min', 'max', 'layer', 'term', 'tied', 'config', 'step'],
  };
  function optStrict(o, kind) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return;
    const ok = OPT_FIELDS[kind];
    const exp = ok.length === 1 ? '`' + ok[0] + '`' : ok.length === 2 ? '`' + ok[0] + '` or `' + ok[1] + '`' : 'one of ' + ok.map((x) => '`' + x + '`').join(', ');
    for (const k of Object.keys(o)) if (!ok.includes(k)) throw new Error('bad optimize request: unknown field `' + k + '`, expected ' + exp);
  }
  function optCheckOps(o) {
    optStrict(o, 'operands');
    for (const k of ['efl', 'track_max', 'retardance', 'diattenuation', 'leak', 'transmission_min', ...OPT_GAPS]) if (o[k]) optStrict(o[k], 'target');
    if (o.state_error) optStrict(o.state_error, 'state');
    if (Array.isArray(o.custom)) o.custom.forEach((c) => optStrict(c, 'custom'));
  }
  function optimize(req) {
    const vars = req.variables || [];
    vars.forEach((v) => optStrict(v, 'variable'));
    const parseOps = (o) => { optCheckOps(o); const ops = { spot_weight: typeof o.spot_weight === 'number' ? o.spot_weight : 1, efl: o.efl ? { value: o.efl.value, weight: typeof o.efl.weight === 'number' ? o.efl.weight : 1 } : null,
      track_max: o.track_max ? { value: o.track_max.value, weight: typeof o.track_max.weight === 'number' ? o.track_max.weight : 1 } : null };
    for (const k of ['field_weights', 'wavelength_weights']) ops[k] = Array.isArray(o[k]) ? o[k].slice() : null;
    for (const k of ['retardance', 'diattenuation', 'leak', 'transmission_min', ...OPT_GAPS]) ops[k] = o[k] ? { value: o[k].value, weight: typeof o[k].weight === 'number' ? o[k].weight : 1 } : null;
    ops.state_error = o.state_error && Array.isArray(o.state_error.target) && o.state_error.target.length === 3 ? { target: o.state_error.target.slice(), value: typeof o.state_error.value === 'number' ? o.state_error.value : 0, weight: typeof o.state_error.weight === 'number' ? o.state_error.weight : 1 } : null;
    ops.custom = Array.isArray(o.custom) ? o.custom : [];
      return ops; };
    const ops = parseOps(req.operands || {});
    const multi = Array.isArray(req.configs) && req.configs.length > 0;
    const configs = multi ? req.configs.map((c) => ({ prescription: c.prescription, ops: c.operands ? parseOps(c.operands) : ops, weight: typeof c.weight === 'number' ? c.weight : 1 })) : [{ prescription: req.prescription, ops, weight: 1 }];
    const nc = configs.length;
    for (const v of vars) if (Number.isInteger(v.config) && v.config >= nc) throw new Error('variable refers to configuration ' + (v.config + 1) + ' which does not exist');
    const active = Number.isInteger(req.active) && req.active >= 0 && req.active < nc ? req.active : 0;
    const ignore = req.ignore_apertures === undefined ? true : !!req.ignore_apertures;
    const maxIter = typeof req.max_iter === 'number' ? Math.floor(req.max_iter) : 10;
    let lambda = typeof req.lambda === 'number' ? req.lambda : 1e-3;
    if (!vars.length) throw new Error('choose at least one variable');
    const base = req.prescription, scales = vars.map((v) => { if (!(v.param in OPT_SCALE)) throw new Error("unknown variable '" + v.param + "'"); return OPT_SCALE[v.param]; });
    const lo = vars.map((v, j) => { const m = typeof v.min === 'number' ? v.min / scales[j] : -Infinity; return v.param === 'layer_nm' ? Math.max(m, 0) : m; }), hi = vars.map((v, j) => (typeof v.max === 'number' ? v.max / scales[j] : Infinity));
    const clamp = (u) => { for (let j = 0; j < u.length; j++) u[j] = Math.min(Math.max(u[j], lo[j]), hi[j]); };
    let u = vars.map((v, j) => getVar(Number.isInteger(v.config) ? configs[v.config].prescription : base, v) / scales[j]);
    clamp(u);
    const apply = (uu, k) => { const p = clonePresc(configs[k].prescription); for (let j = 0; j < uu.length; j++) if (!Number.isInteger(vars[j].config) || vars[j].config === k) setVar(p, vars[j], uu[j] * scales[j]); return p; };
    const ctx = optContext(req);
    const algIn = typeof req.algorithm === 'string' ? req.algorithm : 'dls';
    const algorithm = ['dls', 'damped_least_squares', 'lm'].includes(algIn) ? 'dls' : ['trust_region', 'dogleg'].includes(algIn) ? 'trust_region' : ['nelder_mead', 'simplex'].includes(algIn) ? 'nelder_mead' : null;
    if (!algorithm) throw new Error("unknown algorithm '" + algIn + "' (dls, trust_region, nelder_mead)");
    const jacIn = typeof req.jacobian === 'string' ? req.jacobian : 'forward';
    if (jacIn !== 'forward' && jacIn !== 'central') throw new Error("unknown jacobian '" + jacIn + "' (forward, central)");
    const central = jacIn === 'central';
    // backend/precision: the merit traced by the batch tracer (this engine has no GPU)
    const mode = batchModeOf(req);
    const hStep = mode ? Math.max(Math.sqrt(mode.EPS), 1e-6) : 1e-6;
    let evals = 0;
    const evalAt = (uu, geo) => {
      evals++;
      const r = [], diags = [];
      configs.forEach((c, k) => {
        let q;
        try { q = optResiduals(req, apply(uu, k), c.ops, ignore, geo, ctx, mode); } catch (e) { throw nc > 1 ? new Error('configuration ' + (k + 1) + ': ' + e.message) : e; }
        if (c.weight === 1) for (const x of q.r) r.push(x); else { const w = Math.sqrt(Math.max(c.weight, 0)); for (const x of q.r) r.push(x * w); }
        diags.push(q.diag); q.diag.__notes = q.notes;
      });
      return { r, diag: diags[active], diags };
    };
    let cur = evalAt(u), m = dotv(cur.r, cur.r);
    const warnings = [];
    cur.diags.forEach((d, k) => { for (const n of d.__notes || []) warnings.push(nc > 1 ? 'configuration ' + (k + 1) + ': ' + n : n); });
    const stripNotes = (d) => { const o = Object.assign({}, d); delete o.__notes; return o; };
    const mStart = m, dStart = stripNotes(cur.diag), dsStart = cur.diags.map(stripNotes), history = [m], nv = u.length;
    let converged = false, iterations = 0, moved = false;
    let radius = typeof req.radius === 'number' && req.radius > 0 ? req.radius : 1;
    const evalGeo = (uu) => evalAt(uu, true).r;
    const jacobian = (uu, rr) => {
      const h = hStep, jac = [];
      for (let j = 0; j < nv; j++) {
        if (central && uu[j] - h >= lo[j] && uu[j] + h <= hi[j]) {
          const up = uu.slice(), um = uu.slice(); up[j] = uu[j] + h; um[j] = uu[j] - h;
          const rp = evalGeo(up), rm = evalGeo(um), du = up[j] - um[j];
          jac.push(rp.map((x, i) => (x - rm[i]) / du)); continue;
        }
        const u2 = uu.slice();
        u2[j] = uu[j] + h > hi[j] ? uu[j] - h : uu[j] + h;
        const r2 = evalGeo(u2), du = u2[j] - uu[j];
        jac.push(r2.map((x, i) => (x - rr[i]) / du));
      }
      return jac;
    };
    const normal = (jac, rr) => { const a = [], g = []; for (let i = 0; i < nv; i++) { a.push([]); for (let j = 0; j < nv; j++) a[i].push(dotv(jac[i], jac[j])); g.push(dotv(jac[i], rr)); } return [a, g]; };
    const freeSet = (g) => { let gmax = 0; for (const x of g) gmax = Math.max(gmax, Math.abs(x)); const eps = 1e-6 * gmax, f = []; for (let j = 0; j < nv; j++) if (!((u[j] <= lo[j] && g[j] > eps) || (u[j] >= hi[j] && g[j] < -eps))) f.push(j); return f; };
    if (algorithm === 'dls') {
      while (iterations < maxIter) {
        iterations++;
        const [a, g] = normal(jacobian(u, cur.r), cur.r), free = freeSet(g);
        let accepted = false, gain = 0;
        for (let k = 0; k < 12; k++) {
          if (!free.length) break;
          const aa = free.map((i) => free.map((j) => a[i][j]));
          free.forEach((j, kk) => { aa[kk][kk] += lambda * Math.max(a[j][j], 1e-12); });
          const df = solveLinear(aa, free.map((j) => -g[j]));
          if (!df) { lambda *= 4; continue; }
          const delta = new Array(nv).fill(0); free.forEach((j, kk) => { delta[j] = df[kk]; });
          const un = u.map((x, j) => x + delta[j]);
          clamp(un);
          let nx = null;
          try { nx = evalAt(un, true); } catch (e) { nx = null; }
          if (nx) {
            const mn = dotv(nx.r, nx.r);
            if (mn < m) { gain = m - mn; u = un; cur = nx; m = mn; lambda = Math.max(lambda / 3, 1e-12); accepted = true; moved = true; break; }
          }
          lambda *= 4;
        }
        history.push(m);
        if (!accepted || gain <= 1e-7 * (m + gain)) { converged = true; break; }
      }
    } else if (algorithm === 'trust_region') {
      while (iterations < maxIter) {
        iterations++;
        const [a, g] = normal(jacobian(u, cur.r), cur.r), free = freeSet(g), nf = free.length;
        let accepted = false, gain = 0;
        if (nf > 0) {
          const af = free.map((i) => free.map((j) => a[i][j])), gf = free.map((i) => g[i]);
          const aa = af.map((row) => row.slice());
          for (let j = 0; j < nf; j++) aa[j][j] += 1e-10 * Math.max(af[j][j], 1e-12);
          const gn = solveLinear(aa, gf.map((x) => -x));
          const gg = dotv(gf, gf), ag = af.map((row) => dotv(row, gf)), gbg = dotv(gf, ag);
          for (let k = 0; k < 12; k++) {
            let step;
            if (gn && Math.sqrt(dotv(gn, gn)) <= radius) step = gn.slice();
            else if (gg === 0) step = new Array(nf).fill(0);
            else {
              const tc = gbg > 0 ? gg / gbg : Infinity, pc = gf.map((x) => -tc * x), npc = Math.sqrt(dotv(pc, pc));
              if (gn && Number.isFinite(npc) && npc < radius) {
                const d = gn.map((x, i) => x - pc[i]), qa = dotv(d, d), qb = 2 * dotv(pc, d), qc = npc * npc - radius * radius;
                const tau = qa > 0 ? (-qb + Math.sqrt(Math.max(qb * qb - 4 * qa * qc, 0))) / (2 * qa) : 0;
                step = pc.map((x, i) => x + tau * d[i]);
              } else { const ng = Math.sqrt(gg); step = gf.map((x) => -radius * x / ng); }
            }
            const un = u.slice();
            free.forEach((j, kk) => { un[j] += step[kk]; });
            clamp(un);
            const pp = un.map((x, i) => x - u[i]), np = Math.sqrt(dotv(pp, pp)), app = a.map((row) => dotv(row, pp));
            const pred = -(2 * dotv(g, pp) + dotv(pp, app));
            if (np > 0 && pred > 0) {
              let nx = null;
              try { nx = evalAt(un, true); } catch (e) { nx = null; }
              if (nx) {
                const mn = dotv(nx.r, nx.r);
                if (mn < m) {
                  const rho = (m - mn) / pred;
                  if (rho > 0.75 && np > 0.99 * radius) radius = Math.min(2 * radius, 1e6); else if (rho < 0.25) radius = 0.25 * np;
                  gain = m - mn; u = un; cur = nx; m = mn; moved = true; accepted = true; break;
                }
              }
            }
            radius = 0.25 * (np > 0 ? Math.min(radius, np) : radius);
            if (radius < 1e-12) break;
          }
        }
        history.push(m);
        if (!accepted || gain <= 1e-7 * (m + gain)) { converged = true; break; }
      }
    } else {
      const budget = Math.max(maxIter * (nv + 1), nv + 2), size = typeof req.simplex === 'number' && req.simplex > 0 ? req.simplex : 1;
      const f = (x) => { try { const r = evalGeo(x); return dotv(r, r); } catch (e) { return Infinity; } };
      let xs = [u.slice()], fs = [m];
      for (let j = 0; j < nv; j++) { const x = u.slice(); x[j] = u[j] + size > hi[j] ? u[j] - size : u[j] + size; clamp(x); fs.push(f(x)); xs.push(x); }
      let used = nv;
      const sorted = () => { const idx = xs.map((_, i) => i); idx.sort((a, b) => (fs[a] < fs[b] ? -1 : fs[a] > fs[b] ? 1 : a - b)); xs = idx.map((i) => xs[i]); fs = idx.map((i) => fs[i]); };
      sorted();
      const towards = (a, b, t) => { const x = a.map((v, j) => v + t * (b[j] - v)); clamp(x); return x; };
      while (used < budget) {
        iterations++;
        const best = fs[0], worst = fs[nv];
        let spread = 0; for (let i = 1; i <= nv; i++) for (let j = 0; j < nv; j++) spread = Math.max(spread, Math.abs(xs[i][j] - xs[0][j]));
        if (Math.abs(worst - best) <= 1e-12 * Math.abs(best) || spread < 1e-10) { converged = true; history.push(best); break; }
        const cen = new Array(nv).fill(0);
        for (let i = 0; i < nv; i++) for (let j = 0; j < nv; j++) cen[j] += xs[i][j] / nv;
        const xr = towards(cen, xs[nv], -1), fr = f(xr); used++;
        if (fr < fs[0]) { const xe = towards(cen, xr, 2), fe = f(xe); used++; if (fe < fr) { xs[nv] = xe; fs[nv] = fe; } else { xs[nv] = xr; fs[nv] = fr; } }
        else if (fr < fs[nv - 1]) { xs[nv] = xr; fs[nv] = fr; }
        else {
          const outside = fr < fs[nv], xc = outside ? towards(cen, xr, 0.5) : towards(cen, xs[nv], 0.5), fc = f(xc); used++;
          if ((outside && fc <= fr) || (!outside && fc < fs[nv])) { xs[nv] = xc; fs[nv] = fc; }
          else { const b0 = xs[0].slice(); for (let i = 1; i <= nv; i++) { xs[i] = towards(b0, xs[i], 0.5); fs[i] = f(xs[i]); } used += nv; }
        }
        sorted();
        history.push(fs[0]);
      }
      if (fs[0] < m) { u = xs[0].slice(); cur = evalAt(u, true); m = dotv(cur.r, cur.r); moved = true; }
    }
    // steps were traced geometrically when no operand needs polarization: diagnostics from one full trace at the end
    if (moved) cur = evalAt(u, false);
    configs.forEach((c, k) => { for (const n of optGapNotes(c.prescription, apply(u, k), c.ops, req.wl)) warnings.push(nc > 1 ? 'configuration ' + (k + 1) + ': ' + n : n); });
    const out = { variables: vars.map((v, j) => Object.assign({ row: v.row, param: v.param, value: u[j] * scales[j] }, typeof v.layer === 'number' ? { layer: v.layer } : {}, typeof v.term === 'number' ? { term: v.term } : {}, Number.isInteger(v.config) ? { config: v.config } : {})), merit_start: mStart, merit: m, history, iterations, converged, start: dStart, now: stripNotes(cur.diag), algorithm, evaluations: evals };
    if (mode) { out.backend = 'cpu'; out.precision = mode.name; }
    if (algorithm === 'dls') out.lambda = lambda; else if (algorithm === 'trust_region') out.radius = radius;
    if (warnings.length) out.warnings = warnings;
    if (multi) { out.configs = dsStart.map((d, k) => ({ start: d, now: stripNotes(cur.diags[k]) })); out.active = active; }
    return out;
  }


  // ───────── thin-film coating designer (mirrors coatdesign.rs) ─────────
  const COAT_Q = ['R', 'T', 'A', 'Rs', 'Rp', 'Ts', 'Tp', 'retardance_r', 'retardance_t', 'diattenuation_r', 'diattenuation_t'];
  const wrap180 = (d) => { let x = d % 360; if (x > 180) x -= 360; else if (x <= -180) x += 360; return x; };
  const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v));
  function coatQuantity(q, f) {
    const arg = (z) => (abs(z) < 1e-14 ? 0 : Math.atan2(z[1], z[0]) * deg), dia = (a, b) => (a + b > 0 ? (a - b) / (a + b) : 0);
    const rs = () => filmR(f, ONE, ZERO), rp = () => filmR(f, ZERO, ONE), ts = () => filmT(f, ONE, ZERO), tp = () => filmT(f, ZERO, ONE);
    switch (q) {
      case 'R': return 0.5 * (rs() + rp());
      case 'T': return 0.5 * (ts() + tp());
      case 'A': return 1 - 0.5 * (rs() + rp()) - 0.5 * (ts() + tp());
      case 'Rs': return rs(); case 'Rp': return rp(); case 'Ts': return ts(); case 'Tp': return tp();
      case 'retardance_r': return wrap180(arg(f.r[1][1]) - arg(f.r[0][0]) + 180);
      case 'retardance_t': return wrap180(arg(f.t[1][1]) - arg(f.t[0][0]));
      case 'diattenuation_r': return dia(rs(), rp());
      case 'diattenuation_t': return dia(ts(), tp());
      default: throw new Error("unknown coating target '" + q + "'");
    }
  }
  function coatingOptimize(req) {
    const coat = req.coating, targets = req.targets || [];
    const maxIter = typeof req.max_iter === 'number' ? Math.floor(req.max_iter) : 50;
    let lambda = typeof req.lambda === 'number' ? req.lambda : 1e-3;
    const removeBelow = typeof req.remove_below_nm === 'number' ? req.remove_below_nm : 0;
    if (!targets.length) throw new Error('add at least one target');
    const copyItem = (it) => (it.Layer ? { Layer: { medium: it.Layer.medium, thickness: it.Layer.thickness, label: it.Layer.label || '' } } : it);
    let slots = (coat.items || []).map((it, i) => ({ item: copyItem(it), v: null, src: i }));
    if (Array.isArray(req.variables)) {
      for (const v of req.variables) {
        const sl = slots[v.layer];
        if (!sl || !sl.item.Layer) throw new Error('layer ' + (v.layer + 1) + ' is not a single top-level layer');
        sl.v = [Math.max(typeof v.min === 'number' ? v.min : 0, 0), typeof v.max === 'number' ? v.max : Infinity];
      }
    } else for (const sl of slots) if (sl.item.Layer) sl.v = [0, Infinity];
    if (!slots.some((sl) => sl.v)) throw new Error('choose at least one layer to vary');
    for (const sl of slots) if (sl.v) sl.item = { Layer: Object.assign({}, sl.item.Layer, { thickness: { Nm: thicknessNm(sl.item.Layer) } }) };
    const samples = (sp, n) => (Array.isArray(sp) ? (n <= 1 ? [0.5 * (sp[0] + sp[1])] : Array.from({ length: n }, (_, i) => sp[0] + (sp[1] - sp[0]) * i / (n - 1))) : [sp]);
    const pts = [], counts = targets.map(() => 0);
    targets.forEach((t, ti) => {
      const np = (sp) => (Array.isArray(sp) ? Math.min(Math.max(t.points === undefined ? 11 : t.points | 0, 1), 401) : 1), aoi = t.aoi_deg === undefined ? 0 : t.aoi_deg;
      for (const wl of samples(t.wl, np(t.wl))) for (const a of samples(aoi, np(aoi))) {
        if (!(wl > 0)) throw new Error('target wavelengths must be positive');
        pts.push({ t: ti, wl, aoi: a }); counts[ti]++;
      }
      if (!COAT_Q.includes(t.quantity)) throw new Error("unknown coating target '" + t.quantity + "'");
    });
    const W = (t) => (typeof t.weight === 'number' ? t.weight : 1);
    const values = (sl) => {
      const cc = { items: sl.map((x) => x.item) }, out = [];
      let rc = null;
      for (const p of pts) {
        if (!rc || rc.wl !== p.wl) rc = resolveCoating(cc, p.wl);
        const a = p.aoi / deg, f = evalCoating(rc, index(req.n_in, p.wl), index(req.n_out, p.wl), [Math.sin(a), 0, Math.cos(a)], null);
        out.push(coatQuantity(targets[p.t].quantity, f));
      }
      return out;
    };
    const resid = (vals) => pts.map((p, k) => {
      const t = targets[p.t], ret = t.quantity.startsWith('retardance'), scale = W(t) / Math.sqrt(counts[p.t]) * (ret ? 0.01 : 1);
      let d = ret ? wrap180(vals[k] - t.value) : vals[k] - t.value;
      if (t.kind === 'max') d = Math.max(d, 0); else if (t.kind === 'min') d = Math.min(d, 0);
      return d * scale;
    });
    const startVals = values(slots), r0 = resid(startVals), meritStart = dotv(r0, r0), history = [meritStart];
    let iterations = 0, converged = false, removed = 0, m;
    for (let round = 0; round < 10; round++) {
      const idx = slots.map((_, i) => i).filter((i) => slots[i].v), nv = idx.length, sc = 10;
      const lo = idx.map((i) => slots[i].v[0] / sc), hi = idx.map((i) => slots[i].v[1] / sc);
      const apply = (uu) => slots.map((sl, i) => { const j = idx.indexOf(i); return j < 0 ? sl : { item: { Layer: Object.assign({}, sl.item.Layer, { thickness: { Nm: uu[j] * sc } }) }, v: sl.v, src: sl.src }; });
      let u = idx.map((i) => thicknessNm(slots[i].item.Layer) / sc);
      for (let j = 0; j < nv; j++) u[j] = Math.min(Math.max(u[j], lo[j]), hi[j]);
      const evalAt = (uu) => resid(values(apply(uu)));
      let r = evalAt(u);
      m = dotv(r, r);
      if (round > 0) history.push(m);
      converged = false;
      let it = 0;
      while (it < maxIter) {
        it++; iterations++;
        const h = 1e-6, jac = [];
        for (let j = 0; j < nv; j++) {
          const u2 = u.slice();
          u2[j] = u[j] + h > hi[j] ? u[j] - h : u[j] + h;
          const r2 = evalAt(u2), du = u2[j] - u[j];
          jac.push(r2.map((x, i) => (x - r[i]) / du));
        }
        const a = [], g = [];
        for (let i = 0; i < nv; i++) { a.push([]); for (let j = 0; j < nv; j++) a[i].push(dotv(jac[i], jac[j])); g.push(dotv(jac[i], r)); }
        let accepted = false, gain = 0;
        for (let k = 0; k < 12; k++) {
          const aa = a.map((row) => row.slice());
          for (let j = 0; j < nv; j++) aa[j][j] += lambda * Math.max(a[j][j], 1e-12);
          const delta = solveLinear(aa, g.map((x) => -x));
          if (!delta) { lambda *= 4; continue; }
          const un = u.map((x, j) => Math.min(Math.max(x + delta[j], lo[j]), hi[j]));
          let rn = null;
          try { rn = evalAt(un); } catch (e) { rn = null; }
          if (rn) {
            const mn = dotv(rn, rn);
            if (mn < m) { gain = m - mn; u = un; r = rn; m = mn; lambda = Math.max(lambda / 3, 1e-12); accepted = true; break; }
          }
          lambda *= 4;
        }
        history.push(m);
        if (!accepted || gain <= 1e-9 * (m + gain) || m < 1e-24) { converged = true; break; }
      }
      slots = apply(u);
      if (!(removeBelow > 0)) break;
      const before = slots.length;
      slots = slots.filter((sl) => !(sl.v && sl.item.Layer && thicknessNm(sl.item.Layer) < removeBelow));
      const gone = before - slots.length;
      if (!gone) break;
      removed += gone;
      const merged = [];
      for (const sl of slots) {
        const prev = merged[merged.length - 1];
        if (prev && sl.item.Layer && prev.item.Layer && canon(prev.item.Layer.medium) === canon(sl.item.Layer.medium) && (prev.v || sl.v)) {
          const d = thicknessNm(prev.item.Layer) + thicknessNm(sl.item.Layer);
          const v = prev.v && sl.v ? [Math.min(prev.v[0], sl.v[0]), Math.max(prev.v[1], sl.v[1])] : (() => { const b = prev.v || sl.v; return [b[0], Math.max(b[1], d)]; })();
          prev.item = { Layer: { medium: prev.item.Layer.medium, thickness: { Nm: d }, label: prev.item.Layer.label } }; prev.v = v; removed++;
          continue;
        }
        merged.push(sl);
      }
      slots = merged;
      if (!slots.some((sl) => sl.v)) break;
    }
    const finalVals = values(slots), rf = resid(finalVals);
    m = dotv(rf, rf);
    const tv = targets.map((t, ti) => {
      const ix = pts.map((_, k) => k).filter((k) => pts[k].t === ti);
      return { quantity: t.quantity, value: t.value, kind: t.kind || 'eq', wl: ix.map((k) => pts[k].wl), aoi_deg: ix.map((k) => pts[k].aoi), start: ix.map((k) => startVals[k]), now: ix.map((k) => finalVals[k]) };
    });
    const items = slots.map((sl) => sl.item), layers = flatten(items);
    return { coating: { name: coat.name, items }, varied: slots.map((sl) => !!sl.v), source: slots.map((sl) => sl.src), merit_start: meritStart, merit: m, history, iterations, converged, removed, lambda, targets: tv,
      layers: layers.length, thickness_nm: layers.reduce((s, l) => s + thicknessNm(l), 0) };
  }

  // ───────── polarization PSF: Jones pupil, ARM, Mueller PSF, OTM (mirrors psf.rs) ─────────
  function lineClosest(p1, d1, p2, d2) {
    // s = (d1×d2)·(d2×w) / |d1×d2|²: no cancellation for nearly parallel lines (see psf.rs line_closest)
    const w = vsub(p1, p2), n = cross(d1, d2), den = dot(n, n);
    return den < 1e-18 ? null : dot(n, cross(d2, w)) / den;
  }
  const totalOpl = (L, r0, path, nAmb) => (L.dir ? nAmb * dot(L.dir, r0) : 0) + (path.hits.length ? path.hits[path.hits.length - 1].opl_cum : 0);
  function sphereT(p, k, p0, s) {
    const dv = vsub(p, p0), b = dot(k, dv), cc = dot(dv, dv) - s * s, disc = Math.sqrt(Math.max(b * b - cc, 0)), t1 = b + disc, t2 = b - disc, tgt = -s;
    return Math.abs(t1 - tgt) <= Math.abs(t2 - tgt) ? t1 : t2;
  }
  function reref(jp, p0, s) {
    const [cr, ck, oplC] = jp.chiefEnd, ttC = sphereT(cr, ck, p0, s), lam = jp.wl / 1000;
    const points = jp.points.map((pt) => {
      if (!pt.end) return pt;
      const [r, k, opl] = pt.end, opd = ((opl - jp.n_img * sphereT(r, k, p0, s)) - (oplC - jp.n_img * ttC)) / lam, a = 2 * Math.PI * (opd - pt.opd), dph = [Math.cos(a), Math.sin(a)];
      const rot = (j) => j.map((row) => row.map((z) => mul(z, dph)));
      return Object.assign({}, pt, { jones: pt.jones ? rot(pt.jones) : pt.jones, comps: pt.comps ? pt.comps.map(([l, j]) => [l, rot(j)]) : pt.comps, opd });
    });
    return Object.assign({}, jp, { points, p0, s });
  }
  // mode: an arithmetic of the batch tracer (`backend`/`precision` of the pupil commands): every pupil ray in one batch trace
  function jonesPupil(req, n, fi = (Number.isInteger(req.field_index) && req.field_index >= 0 ? req.field_index : 0), wlIn = undefined, reference = null, mode = null) {
    if (!(n >= 3) || n % 2 === 0) throw new Error('the pupil grid needs an odd number of samples, at least 3');
    if (srcKind(req) === 'list') throw new Error('polarization PSFs need a collimated beam or a point source, not a ray list');
    const sys = buildSystem(req.prescription), wl = wlIn === undefined ? req.wl : wlIn, ls = launches(req);
    if (!ls[fi]) throw new Error('no field to trace');
    const L = ls[fi].L, prep = prepare(sys, wl);
    const last = imageSurf(sys);
    if (!last) throw new Error('empty system');
    const xi = [last.rot[0][0], last.rot[1][0], last.rot[2][0]], yi = [last.rot[0][1], last.rot[1][1], last.rot[2][1]];
    const nAmb = index(sys.ambient, wl)[0], stop = aimStop(req), radius = srcRadius(req);
    const aprep = stop === null ? null : prepare(aimingSystem(sys, stop), wl);
    const ext = stop === null ? [radius, radius] : stopExtent(sys, stop, radius);
    const launchAt = (l, px, py) => { if (aprep) { const a = aim(aprep, l, [px * ext[0], py * ext[1]]); return launchRay(l, a.x, a.y); } return launchRay(l, px * radius, py * radius); };
    const L2 = L.dir ? { dir: unit(vadd(L.dir, [0, 1e-4, 0])), back: L.back } : { p: vadd(L.p, [0, 1e-3, 0]) };
    const half = (n - 1) / 2, inPupil = (px, py) => px * px + py * py <= 1 + 1e-12;
    // with a batch mode: the chief ray, the perturbed chief ray and the samples inside the pupil in one batch trace
    // (as psf::batch_pupil); ends {r, k, opl: [hi, lo], prt, flux}
    let bat = null;
    if (mode) {
      const dp = sys.surfaces.findIndex((q) => q.depolarizer);
      if (dp >= 0) throw new Error('surface ' + dp + " ('" + sys.surfaces[dp].name + "'): a depolarizer needs the full tracer (leave out backend and precision)");
      const bsys = batchSystem(prep);
      if (bsys.polUnsupported) throw new Error(bsys.polUnsupported);
      const samples = [];
      for (let k = 0; k < n * n; k++) { const px = (k % n - half) / half, py = (Math.floor(k / n) - half) / half; if (inPupil(px, py)) samples.push([k, px, py]); }
      // the chief ray and the samples aimed together (as psf::batch_pupil)
      const aims = aprep ? aimMany(aprep, L, [[0, 0]].concat(samples.map(([, px, py]) => [px * ext[0], py * ext[1]]))) : null;
      const at = (q, px, py) => (aims ? launchRay(L, aims[q].x, aims[q].y) : launchAt(L, px, py));
      const rays = [at(0, 0, 0), launchAt(L2, 0, 0)].concat(samples.map(([, px, py], q) => at(q + 1, px, py)));
      const got = batchTrace(bsys, rays.map((ry) => ({ r: ry.r, k: ry.k })), mode, true);
      const end = (q, l) => {
        const g = got[q];
        if (g.stop !== 'ok' || !g.pol.hit) return null;
        const v = (a) => a.map((x) => x[0] + x[1]), st0 = l.dir ? bsys.nAmbient * dot(l.dir, rays[q].r) : 0;
        return { r: v(g.r), k: v(g.k), opl: [st0 + g.opl[0], g.opl[1]], prt: [0, 1, 2].map((i) => [0, 1, 2].map((j) => { const c = g.pol.prt[3 * i + j]; return [c[0][0] + c[0][1], c[1][0] + c[1][1]]; })), flux: g.pol.flux[0] + g.pol.flux[1] };
      };
      bat = { chief: end(0, L), perturbed: end(1, L2), nImg: bsys.surfaces.length ? bsys.surfaces[bsys.surfaces.length - 1].nOut : bsys.nAmbient, samples: samples.map(([k], q) => [k, rays[q + 2], end(q + 2, L)]) };
    }
    const chief = launchAt(L, 0, 0), cp = trace(prep, chief.r, chief.k);
    if (!pathOk(cp) || !cp.hits.length) throw new Error('the chief ray does not reach the image surface');
    let p0, kc, nImg, oplC, e2;
    if (bat) {
      if (!bat.chief) throw new Error('the chief ray does not reach the image surface');
      p0 = bat.chief.r; kc = bat.chief.k; nImg = bat.nImg; oplC = bat.chief.opl; e2 = bat.perturbed;
    } else {
      p0 = cp.end.r; kc = cp.end.k; nImg = cp.hits[cp.hits.length - 1].n_out[0]; oplC = [totalOpl(L, chief.r, cp, nAmb), 0];
      const c2 = launchAt(L2, 0, 0), cp2 = trace(prep, c2.r, c2.k);
      e2 = pathOk(cp2) && cp2.hits.length ? { r: cp2.end.r, k: cp2.end.k } : null;
    }
    const chiefEnd = [p0, kc, oplC[0] + oplC[1]];
    let s = -1e5;
    if (e2) { const v = lineClosest(p0, kc, e2.r, e2.k); if (v !== null && Number.isFinite(v) && Math.abs(v) < 1e5 && Math.abs(v) > 1e-6) s = v; }
    let p0r = p0;
    if (reference) { p0r = reference[0]; s = reference[1]; }
    const R = Math.abs(s), points = [], ttC = sphereT(p0, kc, p0r, s);
    // OPD (the optical paths as high and low parts), Jones matrix and direction of a sample that reached the image
    const setEnd = (pt, ray, en) => {
      const ki = en.k, tt = sphereT(en.r, ki, p0r, s);
      const opdW = (((en.opl[0] - oplC[0]) + (en.opl[1] - oplC[1])) - nImg * (tt - ttC)) / (wl / 1000);
      const [xa, ya] = transverseBasis(unit(ray.k)), [xo, yo] = transverseBasis(ki);
      const e = (a, bb) => { const v = cm3v(en.prt, cv(bb)); return add(add(sc(v[0], a[0]), sc(v[1], a[1])), sc(v[2], a[2])); };
      const amp = Math.sqrt(Math.max(en.flux, 0)), ang = 2 * Math.PI * opdW, ph = [amp * Math.cos(ang), amp * Math.sin(ang)];
      pt.jones = [[mul(e(xo, xa), ph), mul(e(xo, ya), ph)], [mul(e(yo, xa), ph), mul(e(yo, ya), ph)]];
      pt.opd = opdW; pt.end = [en.r, ki, en.opl[0] + en.opl[1]]; pt.alpha = dot(ki, xi) - dot(kc, xi); pt.beta = dot(ki, yi) - dot(kc, yi);
      return ang;
    };
    const lean = !sys.surfaces.some((q) => q.depolarizer);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) points.push({ i, j, px: (i - half) / half, py: (j - half) / half, jones: null, opd: NaN, comps: null, dctx: null, end: null, alpha: 0, beta: 0 });
    if (bat) {
      for (const [k, ray, en] of bat.samples) if (en) setEnd(points[k], ray, en);
    } else {
      for (const pt of points) {
        if (!inPupil(pt.px, pt.py)) continue;
        const ray = launchAt(L, pt.px, pt.py), path = trace(prep, ray.r, ray.k, false, lean);
        if (pathOk(path) && path.hits.length) {
          const h = path.hits[path.hits.length - 1], ki = path.end.k;
          const ang = setEnd(pt, ray, { r: path.end.r, k: ki, opl: [totalOpl(L, ray.r, path, nAmb), 0], prt: h.prt_cum, flux: h.flux_cum });
          const ch = depolChains(sys, path);
          if (ch) {
            const phz = [Math.cos(ang), Math.sin(ang)];
            pt.comps = ch.comps.map((c_) => [c_.labels, pLocal(c_.prt, ray.k, ki).map((r) => r.map((z) => mul(z, phz)))]);
            if (ch.dh.some((x) => x.d.correlation)) pt.dctx = { path, dh: ch.dh, phz };
          }
        }
      }
    }
    let san = 0, sad = 0, sbn = 0, sbd = 0, ampSum = 0, fre = 0, fim = 0, sum = 0, sum2 = 0, lo = Infinity, hi = -Infinity, cnt = 0;
    for (const p of points) {
      if (!p.jones) continue;
      san += p.alpha * p.px; sad += p.px * p.px; sbn += p.beta * p.py; sbd += p.py * p.py;
      const a = Math.sqrt(meanIntensity(p.jones)), ph = 2 * Math.PI * p.opd;
      ampSum += a; fre += a * Math.cos(ph); fim += a * Math.sin(ph);
      sum += p.opd; sum2 += p.opd * p.opd; lo = Math.min(lo, p.opd); hi = Math.max(hi, p.opd); cnt++;
    }
    if (!cnt) throw new Error('no pupil ray reached the image surface');
    const mean = sum / cnt, loc = m3v(last.rotT, vsub(p0r, last.origin));
    let maxStep = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = points[j * n + i];
      if (!a.jones) continue;
      if (i + 1 < n && points[j * n + i + 1].jones) maxStep = Math.max(maxStep, Math.abs(points[j * n + i + 1].opd - a.opd));
      if (j + 1 < n && points[(j + 1) * n + i].jones) maxStep = Math.max(maxStep, Math.abs(points[(j + 1) * n + i].opd - a.opd));
    }
    return { chiefEnd, p0: p0r, kc, s, refl: cp.hits.filter((h) => h.interaction !== 'refract').length, n, wl, points, chief: [loc[0], loc[1]], ref_radius: R, n_img: nImg, s_alpha: sad > 0 ? san / sad : 0, s_beta: sbd > 0 ? sbn / sbd : 0,
      strehl: ampSum > 0 ? (fre * fre + fim * fim) / (ampSum * ampSum) : 0, rms_waves: Math.sqrt(Math.max(sum2 / cnt - mean * mean, 0)), pv_waves: hi - lo, max_step_waves: maxStep,
      n_components: Math.max(0, ...points.map((p) => (p.comps ? p.comps.length : 0))) };
  }
  function fft1(re, im, sign) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      while (j & bit) { j ^= bit; bit >>= 1; }
      j |= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = sign * 2 * Math.PI / len, h = len / 2;
      for (let k = 0; k < h; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        for (let st = 0; st < n; st += len) {
          const a = st + k, b = a + h, xr = re[b] * wr - im[b] * wi, xim = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xim; re[a] += xr; im[a] += xim;
        }
      }
    }
  }
  function fft2(re, im, m, sign) {
    for (let r = 0; r < m; r++) {
      const a = re.subarray(r * m, (r + 1) * m), b = im.subarray(r * m, (r + 1) * m);
      let nz = false; for (let q = 0; q < m && !nz; q++) if (a[q] !== 0 || b[q] !== 0) nz = true;
      if (nz) fft1(a, b, sign);
    }
    const tr = new Float64Array(m), ti = new Float64Array(m);
    for (let c = 0; c < m; c++) {
      for (let r = 0; r < m; r++) { tr[r] = re[r * m + c]; ti[r] = im[r * m + c]; }
      fft1(tr, ti, sign);
      for (let r = 0; r < m; r++) { re[r * m + c] = tr[r]; im[r * m + c] = ti[r]; }
    }
  }
  const mod = (a, m) => ((a % m) + m) % m;
  function cropArr(a, m, k) {
    const w = 2 * k + 1, out = new Array(w * w);
    for (let v = 0; v < w; v++) { const iv = mod(v - k, m); for (let u = 0; u < w; u++) out[v * w + u] = a[iv * m + mod(u - k, m)]; }
    return out;
  }
  const flat = (j) => [j[0][0], j[0][1], j[1][0], j[1][1]];
  function compMueller(cs, flip) {
    const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (const [, j0] of cs) { const j = flip ? [j0[0], j0[1].map((z) => [-z[0], -z[1]])] : j0, mj = jonesToMueller(j); for (let r = 0; r < 4; r++) for (let q = 0; q < 4; q++) m[r][q] += mj[r][q]; }
    return m;
  }
  function pupilJson(jp) {
    const pts = jp.points.map((p) => {
      if (!p.jones) return { i: p.i, j: p.j, px: p.px, py: p.py, jones: null };
      const o = { i: p.i, j: p.j, px: p.px, py: p.py, jones: p.jones, opd_waves: p.opd, mueller: jonesToMueller(p.jones), diattenuation: diattenuation(p.jones), retardance_deg: nn(retardance(p.jones) * deg) };
      if (p.comps) { const md = compMueller(p.comps, false); o.mueller = md; o.components = p.comps.length; o.depolarization_index = nn(depolIndexOf(md)); }
      return o;
    });
    return { n: jp.n, wl: jp.wl, points: pts, chief: jp.chief, ref_radius: jp.ref_radius, n_image: jp.n_img, s_alpha: jp.s_alpha, s_beta: jp.s_beta, strehl: jp.strehl, rms_waves: jp.rms_waves, pv_waves: jp.pv_waves, max_step_waves: jp.max_step_waves, n_components: jp.n_components };
  }
  // Jones pupil, ARM and Mueller PSF in FFT order (mirrors psf::psf_core)
  function psfCore(req, n, m, fi = 0, wl = undefined, mode = null) {
    const jp = jonesPupil(req, n, fi, wl === undefined ? req.wl : wl, null, mode), half = (n - 1) / 2, mm = m * m;
    const valid = jp.points.filter((p) => p.jones).length;
    const are = [0, 1, 2, 3].map(() => new Float64Array(mm)), aim_ = [0, 1, 2, 3].map(() => new Float64Array(mm));
    for (const p of jp.points) {
      if (!p.jones) continue;
      const idx = mod(p.j - half, m) * m + mod(p.i - half, m);
      flat(p.jones).forEach((z, e) => { are[e][idx] = z[0]; aim_[e][idx] = z[1]; });
    }
    for (let e = 0; e < 4; e++) { fft2(are[e], aim_[e], m, 1); for (let k = 0; k < mm; k++) { are[e][k] /= valid; aim_[e][k] /= valid; } }
    const mp = Array.from({ length: 16 }, () => new Float64Array(mm));
    const addMp = (re, im) => {
      for (let k = 0; k < mm; k++) {
        const mu = jonesToMueller([[[re[0][k], im[0][k]], [re[1][k], im[1][k]]], [[re[2][k], im[2][k]], [re[3][k], im[3][k]]]]);
        for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) mp[a * 4 + b][k] += mu[a][b];
      }
    };
    const labels = [];
    for (const p of jp.points) if (p.comps) for (const [l] of p.comps) if (!labels.some((x) => x.join() === l.join())) labels.push(l);
    const corr = correlatedModes(jp);
    if (corr) {
      const accR = Array.from({ length: 16 }, () => new Float64Array(mm)), accI = Array.from({ length: 16 }, () => new Float64Array(mm));
      const re = [0, 1, 2, 3].map(() => new Float64Array(mm)), im = [0, 1, 2, 3].map(() => new Float64Array(mm));
      const cells = corr.points.map((pi) => { const p = jp.points[pi]; return mod(p.j - half, m) * m + mod(p.i - half, m); });
      forEachMode(jp, corr, (field) => {
        for (let e = 0; e < 4; e++) { re[e].fill(0); im[e].fill(0); }
        field.forEach((j, q) => { flat(j).forEach((z, e) => { re[e][cells[q]] = z[0]; im[e][cells[q]] = z[1]; }); });
        for (let e = 0; e < 4; e++) { fft2(re[e], im[e], m, 1); for (let k = 0; k < mm; k++) { re[e][k] /= valid; im[e][k] /= valid; } }
        for (let e = 0; e < 4; e++) for (let g = 0; g < 4; g++) {
          const ar = re[e], ai = im[e], br = re[g], bi = im[g], sr = accR[e * 4 + g], si = accI[e * 4 + g];
          for (let k = 0; k < mm; k++) { sr[k] += ar[k] * br[k] + ai[k] * bi[k]; si[k] += ai[k] * br[k] - ar[k] * bi[k]; }
        }
      });
      for (let k = 0; k < mm; k++) {
        const mu = cohToMueller([0, 1, 2, 3].map((e) => [0, 1, 2, 3].map((g) => [accR[e * 4 + g][k], accI[e * 4 + g][k]])));
        for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) mp[a * 4 + b][k] = mu[a][b];
      }
    } else if (!labels.length) addMp(are, aim_);
    else for (const l of labels) {
      const re = [0, 1, 2, 3].map(() => new Float64Array(mm)), im = [0, 1, 2, 3].map(() => new Float64Array(mm));
      for (const p of jp.points) {
        const hit = p.comps && p.comps.find((x) => x[0].join() === l.join());
        if (!hit) continue;
        const idx = mod(p.j - half, m) * m + mod(p.i - half, m);
        flat(hit[1]).forEach((z, e) => { re[e][idx] = z[0]; im[e][idx] = z[1]; });
      }
      for (let e = 0; e < 4; e++) { fft2(re[e], im[e], m, 1); for (let k = 0; k < mm; k++) { re[e][k] /= valid; im[e][k] /= valid; } }
      addMp(re, im);
    }
    return { jp, valid, are, aim_, mp, labels, corr };
  }
  function psfMatrix(req) {
    const mode = batchModeOf(req);
    const n = (typeof req.n === 'number' ? req.n : 31), m = (typeof req.m === 'number' ? req.m : 128);
    if (!(m > 0 && (m & (m - 1)) === 0) || m < 2 * n) throw new Error('the FFT size must be a power of two and at least twice the pupil grid (' + 2 * n + ')');
    const kPsf = Math.min((typeof req.crop === 'number' ? req.crop : 32), m / 2 - 1);
    const mm = m * m, { jp, valid, are, aim_, mp, labels, corr } = psfCore(req, n, m, 0, undefined, mode);
    const ore = mp.map((a) => Float64Array.from(a)), oim = mp.map(() => new Float64Array(mm));
    for (let e = 0; e < 16; e++) fft2(ore[e], oim[e], m, -1);
    const norm0 = ore[0][0];
    for (let e = 0; e < 16; e++) for (let k = 0; k < mm; k++) { ore[e][k] /= norm0; oim[e][k] /= norm0; }
    const kOtm = Math.min(n - 1, m / 2 - 1), dp = 2 / (n - 1), lam = jp.wl / 1000;
    const dx = Math.abs(jp.s_alpha) > 0 ? lam / (jp.n_img * m * Math.abs(jp.s_alpha) * dp) : NaN;
    const dy = Math.abs(jp.s_beta) > 0 ? lam / (jp.n_img * m * Math.abs(jp.s_beta) * dp) : NaN;
    const s4 = [0, 0, 0, 0];
    for (const p of jp.points) if (p.jones) flat(p.jones).forEach((z, e) => { s4[e] += Math.hypot(z[0], z[1]); });
    const ideal = s4.reduce((t, x) => t + sq(x / valid), 0) / 2;
    const cr = (a, k) => cropArr(a, m, k);
    const out = { n, m, wl: jp.wl, valid, dx: nn(dx), dy: nn(dy), dnu_x: nn(1 / (m * dx)), dnu_y: nn(1 / (m * dy)),
      cutoff_x: 2 * jp.n_img * Math.abs(jp.s_alpha) / lam, cutoff_y: 2 * jp.n_img * Math.abs(jp.s_beta) / lam,
      strehl: jp.strehl, rms_waves: jp.rms_waves, pv_waves: jp.pv_waves, max_step_waves: jp.max_step_waves, m00_peak: mp[0][0], m00_peak_ideal: ideal, m00_total: mp[0].reduce((t, x) => t + x, 0),
      chief: jp.chief, ref_radius: jp.ref_radius, reflections: jp.refl, psf_size: 2 * kPsf + 1, otm_size: 2 * kOtm + 1, components: corr ? corr.nModes : labels.length,
      arm: [0, 1, 2, 3].map((e) => ({ re: cr(are[e], kPsf), im: cr(aim_[e], kPsf) })),
      mpsf: mp.map((a) => cr(a, kPsf)),
      otm: ore.map((a, e) => ({ re: cr(a, kOtm), im: cr(oim[e], kOtm) })) };
    if (corr) out.correlation = { model: 'partially correlated (Gaussian Schell): W = vec⟨J⟩vec⟨J⟩† + ρ(d)(H − vec⟨J⟩vec⟨J⟩†)', modes: corr.nModes,
      sites: corr.sites.map((st) => ({ surface: st.surface, correlated: st.correlated, length_mm: nn(st.length), options: st.options.length, rank: st.rank, unresolved_fraction: st.unresolved })) };
    if (req.decompose) out.lu_chipman = psfMaps(out.mpsf, 1e-3, (req.undo_flip === undefined ? true : !!req.undo_flip) && jp.refl % 2 === 1, labels.length > 0);
    return out;
  }


  // ───────── Huygens PSF (mirrors huygens.rs) ─────────
  function huygensPsf(req) {
    const mode = batchModeOf(req), int = (k, d) => (Number.isInteger(req[k]) && req[k] >= 0 ? req[k] : d);
    const n = int('n', 65), nx = int('nx', 65), ny = int('ny', nx);
    if (nx < 1 || ny < 1 || nx > 1024 || ny > 1024) throw new Error('the image grid needs 1 to 1024 points a side');
    if (n * n * nx * ny > 4e9) throw new Error('too many pupil samples times image points (at most 4e9): lower n, nx or ny');
    const jp = jonesPupil(req, n, undefined, undefined, null, mode);
    if (jp.n_components > 0) throw new Error('a Huygens PSF adds coherent waves: for a depolarizing surface use psf_matrix');
    const ls = imageSurf(buildSystem(req.prescription)), axis = (i) => [ls.rot[0][i], ls.rot[1][i], ls.rot[2][i]], ex = axis(0), ey = axis(1), ez = axis(2);
    const lam = jp.wl / 1000, kn = 2 * Math.PI / lam, chief = jp.chief;
    const center = Array.isArray(req.center) && req.center.length === 2 && req.center.every((v) => typeof v === 'number') ? req.center : chief;
    const defocus = typeof req.defocus === 'number' ? req.defocus : 0, zc = m3v(ls.rotT, vsub(jp.chiefEnd[0], ls.origin))[2];
    const origin = vadd(vadd(vadd(ls.origin, vsc(ex, center[0])), vsc(ey, center[1])), vsc(ez, zc + defocus));
    const steep = Math.max(Math.abs(jp.s_alpha), Math.abs(jp.s_beta)), na = jp.n_img * steep;
    if (!(na > 0)) throw new Error('the rays arrive parallel: there is no image point');
    const half = typeof req.half_width === 'number' ? req.half_width : 4 * lam / na;
    if (!(half > 0)) throw new Error('half_width must be positive (mm)');
    const dx = nx > 1 ? 2 * half / (nx - 1) : 0, at = (i, m) => (i - (m - 1) / 2) * dx;
    const st = inputState(req), m0 = st ? Math.sqrt(abs2(st[0]) + abs2(st[1])) : 1;
    const states = st ? [[sc(st[0], 1 / m0), sc(st[1], 1 / m0)]] : [[[1, 0], [0, 0]], [[0, 0], [1, 0]]], ns = states.length;
    const amp = states.map(() => 0), field = new Float64Array(6 * ns * nx * ny), cosx = new Float64Array(nx), sinx = new Float64Array(nx), v = new Float64Array(6);
    let rays = 0;
    for (const p of jp.points) {
      if (!p.jones || !p.end) continue;
      rays++;
      const [r, k, opl] = p.end, [xo, yo] = transverseBasis(k), j = p.jones;
      const ph = kn * ((opl - jp.chiefEnd[2]) + jp.n_img * dot(k, vsub(origin, r))) - 2 * Math.PI * p.opd, q = [Math.cos(ph), Math.sin(ph)];
      const gx = kn * jp.n_img * dot(k, ex), gy = kn * jp.n_img * dot(k, ey);
      for (let ix = 0; ix < nx; ix++) { cosx[ix] = Math.cos(gx * at(ix, nx)); sinx[ix] = Math.sin(gx * at(ix, nx)); }
      states.forEach((s, si) => {
        const a = mul(add(mul(j[0][0], s[0]), mul(j[0][1], s[1])), q), b = mul(add(mul(j[1][0], s[0]), mul(j[1][1], s[1])), q);
        amp[si] += Math.sqrt(abs2(a) + abs2(b));
        for (let i = 0; i < 3; i++) { v[2 * i] = a[0] * xo[i] + b[0] * yo[i]; v[2 * i + 1] = a[1] * xo[i] + b[1] * yo[i]; }
        for (let iy = 0; iy < ny; iy++) {
          const y = at(iy, ny), cy = Math.cos(gy * y), sy = Math.sin(gy * y);
          for (let ix = 0, o = 6 * (iy * nx * ns + si); ix < nx; ix++, o += 6 * ns) {
            const c = cosx[ix] * cy - sinx[ix] * sy, s1 = cosx[ix] * sy + sinx[ix] * cy;
            for (let i = 0; i < 6; i += 2) { field[o + i] += v[i] * c - v[i + 1] * s1; field[o + i + 1] += v[i] * s1 + v[i + 1] * c; }
          }
        }
      });
    }
    const ideal = amp.reduce((t, a) => t + a * a, 0), psf = [];
    let peak = -1, pa = [0, 0], sum = 0, mx = 0, my = 0;
    for (let iy = 0; iy < ny; iy++) {
      const row = [];
      for (let ix = 0; ix < nx; ix++) {
        let t = 0;
        for (let o = 6 * ns * (iy * nx + ix), e = o + 6 * ns; o < e; o++) t += field[o] * field[o];
        t /= ideal;
        if (t > peak) { peak = t; pa = [ix, iy]; }
        sum += t; mx += t * at(ix, nx); my += t * at(iy, ny);
        row.push(t);
      }
      psf.push(row);
    }
    const replica = lam / (jp.n_img * steep * 2 / (n - 1)), reach = Math.max(half, Math.abs(at(ny - 1, ny))), warnings = [];
    if (reach > 0.5 * replica) warnings.push('the image grid reaches ' + reach.toFixed(4) + ' mm from its center, past half the distance (' + replica.toFixed(4) + ' mm) at which the pupil samples repeat the pattern: raise n or lower half_width');
    return { n, nx, ny, wl: jp.wl, rays, center: [center[0], center[1]], defocus, step: dx, half_width: half, psf, peak, peak_at: [center[0] + at(pa[0], nx), center[1] + at(pa[1], ny)],
      centroid: [center[0] + mx / sum, center[1] + my / sum], chief: [chief[0], chief[1]], replica_mm: replica, warnings };
  }

  // ───────── polarized image simulation (mirrors imagesim.rs) ─────────
  function sceneValue(sc, x, y) {
    const kind = sc.pattern || 'bars', per = typeof sc.period_um === 'number' ? sc.period_um : 10, a = (sc.angle_deg || 0) * (Math.PI / 180);
    const u = x * Math.cos(a) + y * Math.sin(a), tau = 2 * Math.PI;
    switch (kind) {
      case 'sine': return 0.5 * (1 + Math.cos(tau * u / per));
      case 'checker': return Math.cos(tau * x / per) * Math.cos(tau * y / per) >= 0 ? 1 : 0;
      case 'star': { const sp = typeof sc.spokes === 'number' ? sc.spokes : 16; return x === 0 && y === 0 ? 0.5 : Math.cos(sp * Math.atan2(y, x)) >= 0 ? 1 : 0; }
      case 'edge': return u > 0 ? 1 : u === 0 ? 0.5 : 0;
      case 'point': return x === 0 && y === 0 ? 1 : 0;
      case 'image': {
        const rows = Array.isArray(sc.data) ? sc.data : null;
        if (!rows) return 0;
        const hgt = rows.length, w = Array.isArray(rows[0]) ? rows[0].length : 0, px = typeof sc.pixel_um === 'number' ? sc.pixel_um : 1;
        const fi = x / px + 0.5 * w, fj = -y / px + 0.5 * hgt;
        if (fi < 0 || fj < 0) return 0;
        const i = Math.floor(fi), j = Math.floor(fj);
        if (i >= w || j >= hgt) return 0;
        const v = Array.isArray(rows[j]) ? rows[j][i] : undefined;
        return typeof v === 'number' ? v : 0;
      }
      default: return Math.cos(tau * u / per) >= 0 ? 1 : 0;
    }
  }
  // whole-field image simulation (mirrors imagesim::run_field)
  function isPolSetup(req) {
    const st = inputState(req);
    let sIn = [1, 0, 0, 0];
    if (st) { const [a, b] = st, n2 = abs2(a) + abs2(b), ab = mul(a, conj(b)); sIn = [1, (abs2(a) - abs2(b)) / n2, 2 * ab[0] / n2, 2 * ab[1] / n2]; }
    const an = req.analyzer || {}, ak = an.kind || 'none';
    let av;
    if (ak === 'linear') { const th = (an.angle_deg || 0) * (Math.PI / 180); av = [0.5, 0.5 * Math.cos(2 * th), 0.5 * Math.sin(2 * th), 0]; }
    else if (ak === 'circular') av = [0.5, 0, 0, 0.5 * (an.handedness === 'left' ? -1 : 1)];
    else if (ak === 'none') av = [1, 0, 0, 0];
    else throw new Error("unknown analyzer '" + ak + "'");
    return [sIn, av];
  }
  function isConvolve(sf, ker, m) {
    const mm = m * m, kr = Float64Array.from(ker), ki = new Float64Array(mm);
    fft2(kr, ki, m, -1);
    const pr = new Float64Array(mm), pi = new Float64Array(mm);
    for (let q = 0; q < mm; q++) { const a = sf[0][q], b = sf[1][q], c2 = kr[q], d = ki[q]; pr[q] = a * c2 - b * d; pi[q] = a * d + b * c2; }
    fft2(pr, pi, m, 1);
    for (let q = 0; q < mm; q++) pr[q] /= mm;
    return pr;
  }
  function imageSimField(req) {
    const mode = batchModeOf(req);
    const n = (typeof req.n === 'number' ? req.n : 21), m = (typeof req.m === 'number' ? req.m : 64);
    if (!(m > 0 && (m & (m - 1)) === 0) || m < 2 * n) throw new Error('the FFT size must be a power of two and at least twice the pupil grid (' + 2 * n + ')');
    const npx = (typeof req.pixels === 'number' ? req.pixels : 256);
    if (!(npx > 0 && (npx & (npx - 1)) === 0) || npx < 32 || npx > 1024) throw new Error('pixels must be a power of two from 32 to 1024');
    const kind = srcKind(req);
    if (kind === 'list') throw new Error('image simulation needs a collimated beam or a point source');
    const g = req.field_grid || {}, gi = (k) => Math.max(1, Math.trunc(typeof g[k] === 'number' ? g[k] : 3)), gf = (k) => Math.abs(typeof g[k] === 'number' ? g[k] : 0);
    const nx = gi('nx'), ny = gi('ny'), xm = gf('x_max'), ym = gf('y_max');
    if (nx * ny > 121) throw new Error('at most 121 field nodes (11 × 11)');
    if (!(xm > 0 || ym > 0)) throw new Error('give the field extent (field_grid.x_max / y_max)');
    const ax = (k, cnt, mx) => (cnt === 1 ? 0 : -mx + 2 * mx * k / (cnt - 1)), pts = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) pts.push([ax(i, nx, xm), ax(j, ny, ym)]);
    const nn = pts.length, e = 1e-3 * Math.max(xm, ym);
    pts.push([e, 0], [0, e], [0, 0]);
    const t = JSON.parse(JSON.stringify(req));
    t.source = t.source || {};
    if (kind === 'point') { const p0 = t.source.points && t.source.points.length ? t.source.points[0] : t.source.position; if (!p0) throw new Error('point source needs a position'); t.source.points = pts.map((p) => [p[0], p[1], p0[2]]); }
    else t.source.fields = pts;
    const sys = buildSystem(t.prescription), ls = imageSurf(sys);
    if (!ls) throw new Error('empty system');
    const chief = (fi, wl) => { const la = launcher(t, sys, fi), r = la.ray(0, 0, wl), path = trace(prepare(sys, wl), r.r, r.k); if (!pathOk(path)) throw new Error('a chief ray does not reach the image'); const l = m3v(ls.rotT, vsub(path.end.r, ls.origin)); return [l[0], l[1]]; };
    const c0 = chief(nn + 2, t.wl), cx = chief(nn, t.wl), cy = chief(nn + 1, t.wl);
    const tanmap = kind !== 'point', phi = (v) => (tanmap ? Math.tan(v * (Math.PI / 180)) : v), iphi = (v) => (tanmap ? Math.atan(v) * (180 / Math.PI) : v);
    const dmx = (cx[0] - c0[0]) / phi(e) * 1000, dmy = (cy[1] - c0[1]) / phi(e) * 1000;
    const wx = Math.abs(dmx * phi(xm)), wy = Math.abs(dmy * phi(ym));
    const halfW = typeof req.extent_um === 'number' ? 0.5 * req.extent_um : Math.max(wx, wy);
    if (!(halfW > 0) || !Number.isFinite(halfW)) throw new Error('the image of the field has no extent');
    const p = 2 * halfW / npx;
    const cen = Array.isArray(req.center) ? [typeof req.center[0] === 'number' ? req.center[0] : 0, typeof req.center[1] === 'number' ? req.center[1] : 0] : [0, 0];
    const ox = dmx * phi(cen[0]), oy = dmy * phi(cen[1]);
    const [sIn, av] = isPolSetup(req), aS = av[0] * sIn[0] + av[1] * sIn[1] + av[2] * sIn[2] + av[3] * sIn[3];
    const wls = wavelengths(t);
    const wts = Array.isArray(req.wl_weights) && req.wl_weights.length === wls.length ? req.wl_weights.map((x) => Math.max(typeof x === 'number' ? x : 0, 0)) : wls.map(() => 1);
    const wsum = wts.reduce((a, b) => a + b, 0);
    if (!(wsum > 0)) throw new Error('the wavelength weights add up to zero');
    const sc = Object.assign({}, req.scene || { pattern: 'checker' });
    let core0 = null;
    try { core0 = psfCore(t, n, m, nn + 2, t.wl, mode); } catch (err) { core0 = null; }
    if (typeof sc.period_um !== 'number') {
      if (typeof sc.cycles === 'number') sc.period_um = 2 * halfW / sc.cycles;
      else if (typeof sc.period_airy === 'number' && core0) sc.period_um = sc.period_airy * 0.61 * core0.jp.wl / (core0.jp.n_img * Math.max(Math.abs(core0.jp.s_alpha), Math.abs(core0.jp.s_beta)));
    }
    if (sc.pattern === 'image' && typeof sc.pixel_um !== 'number') {
      const rows = Array.isArray(sc.data) ? sc.data.length : 1, cols = Array.isArray(sc.data) && Array.isArray(sc.data[0]) ? sc.data[0].length : 1;
      sc.pixel_um = 2 * halfW / Math.max(rows, cols, 1);
    }
    const n2 = 2 * npx, mm2 = n2 * n2, pos = (i) => (i + 0.5 - 0.5 * npx) * p;
    const scene = new Float64Array(mm2);
    for (let j = 0; j < npx; j++) for (let i = 0; i < npx; i++) scene[j * n2 + i] = sceneValue(sc, pos(i), pos(j));
    const sr = Float64Array.from(scene), si = new Float64Array(mm2);
    fft2(sr, si, n2, -1);
    const sf = [sr, si];
    const gcoord = (v, mx, cnt) => (cnt === 1 || mx === 0 ? 0 : Math.min(Math.max((v + mx) / (2 * mx) * (cnt - 1), 0), cnt - 1));
    const lerp = (gv, cnt) => { if (cnt === 1) return [0, 0, 0]; const i0 = Math.min(Math.floor(gv), cnt - 2); return [i0, i0 + 1, gv - i0]; };
    const image = new Float64Array(npx * npx), reference = new Float64Array(npx * npx), nodes = new Array(nn).fill(null);
    let pitchMax = 0;
    const sg = (i) => (i < m / 2 ? i : i - m);
    const wrap = (k) => mod(k, n2);
    const splat = (ker, u, w, v) => {
      const i0 = Math.floor(u), j0 = Math.floor(w), fu = u - i0, fw = w - j0, a0 = wrap(i0), a1 = wrap(i0 + 1), b0 = wrap(j0), b1 = wrap(j0 + 1);
      ker[b0 * n2 + a0] += v * (1 - fu) * (1 - fw); ker[b0 * n2 + a1] += v * fu * (1 - fw); ker[b1 * n2 + a0] += v * (1 - fu) * fw; ker[b1 * n2 + a1] += v * fu * fw;
    };
    wls.forEach((wl, wi) => {
      const wlW = wts[wi] / wsum;
      if (wlW === 0) return;
      for (let k = 0; k < nn; k++) {
        const core = psfCore(t, n, m, k, wl, mode), jp = core.jp, dp = 2 / (n - 1), lam = jp.wl / 1000;
        const dx = lam / (jp.n_img * m * Math.abs(jp.s_alpha) * dp) * 1000, dy = lam / (jp.n_img * m * Math.abs(jp.s_beta) * dp) * 1000;
        if (!(Number.isFinite(dx) && Number.isFinite(dy) && dx > 0 && dy > 0)) throw new Error('the image sampling is undefined (no aperture in image space?)');
        pitchMax = Math.max(pitchMax, dx, dy);
        const mmk = m * m, norm = mmk / core.valid, ideal = [dmx * phi(pts[k][0]), dmy * phi(pts[k][1])];
        const shift = [(jp.chief[0] - c0[0]) * 1000 - ideal[0], (jp.chief[1] - c0[1]) * 1000 - ideal[1]];
        const ker = new Float64Array(mm2);
        for (let iv = 0; iv < m; iv++) for (let iu = 0; iu < m; iu++) {
          const q = iv * m + iu;
          let v = 0;
          for (let kk = 0; kk < 4; kk++) { if (av[kk] === 0) continue; for (let j = 0; j < 4; j++) if (sIn[j] !== 0) v += av[kk] * core.mp[kk * 4 + j][q] * sIn[j]; }
          if (v !== 0) splat(ker, (shift[0] + sg(iu) * dx) / p, (shift[1] + sg(iv) * dy) / p, v / norm);
        }
        const half = (n - 1) / 2, pr = new Float64Array(mmk), pi = new Float64Array(mmk);
        for (const pp of jp.points) if (pp.jones) pr[mod(pp.j - half, m) * m + mod(pp.i - half, m)] = 1 / core.valid;
        fft2(pr, pi, m, 1);
        const rker = new Float64Array(mm2);
        for (let iv = 0; iv < m; iv++) for (let iu = 0; iu < m; iu++) { const q = iv * m + iu, v = (pr[q] * pr[q] + pi[q] * pi[q]) / norm * aS; if (v !== 0) splat(rker, sg(iu) * dx / p, sg(iv) * dy / p, v); }
        const ci = isConvolve(sf, ker, n2), cr = isConvolve(sf, rker, n2), ki = k % nx, kj = Math.floor(k / nx);
        for (let j = 0; j < npx; j++) {
          const [j0, j1, tj] = lerp(gcoord(iphi((oy + pos(j)) / dmy), ym, ny), ny), wj = kj === j0 ? 1 - tj : kj === j1 ? tj : 0;
          if (wj === 0) continue;
          for (let i = 0; i < npx; i++) {
            const [i0, i1, ti] = lerp(gcoord(iphi((ox + pos(i)) / dmx), xm, nx), nx), wI = ki === i0 ? 1 - ti : ki === i1 ? ti : 0, w = wlW * wI * wj;
            if (w !== 0) { image[j * npx + i] += w * ci[j * n2 + i]; reference[j * npx + i] += w * cr[j * n2 + i]; }
          }
        }
        if (wi === 0) {
          const chiefUm = [(jp.chief[0] - c0[0]) * 1000, (jp.chief[1] - c0[1]) * 1000], rc = Math.hypot(chiefUm[0], chiefUm[1]), ri = Math.hypot(ideal[0], ideal[1]);
          const m00 = core.mp[0].reduce((a, b) => a + b, 0) / norm;
          nodes[k] = { field: pts[k], chief_um: chiefUm, ideal_um: ideal, distortion_pct: ri > 0 ? 100 * (rc - ri) / ri : null, strehl: jp.strehl, transmission: m00 };
        }
      }
    });
    const mean = (img) => img.reduce((a, b) => a + b, 0) / (npx * npx);
    const sceneOut = Array.from({ length: npx * npx }, (_, q) => scene[Math.floor(q / npx) * n2 + q % npx]);
    return { mode: 'field', pixels: npx, pixel_um: p, extent_um: 2 * halfW, n, m, field_grid: { nx, ny, x_max: xm, y_max: ym }, mapping: tanmap ? 'f·tan θ' : 'm·h', scale_um: [dmx, dmy], center: cen,
      wavelengths: wls, wl_weights: wts, stokes_in: sIn, analyzer: av, nodes, scene: sceneOut, image: Array.from(image), reference: Array.from(reference), mean: mean(image), reference_mean: mean(reference),
      psf_pitch_um: pitchMax, period_um: typeof sc.period_um === 'number' ? sc.period_um : null, undersampled: pitchMax > p };
  }
  function imageSim(req) {
    const mode = batchModeOf(req);
    if (req.mode === 'field') return imageSimField(req);
    const n = (typeof req.n === 'number' ? req.n : 31), m = (typeof req.m === 'number' ? req.m : 128);
    if (!(m > 0 && (m & (m - 1)) === 0) || m < 2 * n) throw new Error('the FFT size must be a power of two and at least twice the pupil grid (' + 2 * n + ')');
    const k = Math.min((typeof req.crop === 'number' ? req.crop : 48), m / 2 - 1);
    const { jp, valid, mp } = psfCore(req, n, m, 0, undefined, mode), dp = 2 / (n - 1), lam = jp.wl / 1000;
    const dx = lam / (jp.n_img * m * Math.abs(jp.s_alpha) * dp), dy = lam / (jp.n_img * m * Math.abs(jp.s_beta) * dp);
    if (!(Number.isFinite(dx) && Number.isFinite(dy) && dx > 0 && dy > 0)) throw new Error('the image sampling is undefined (no aperture in image space?)');
    const mm = m * m, st = inputState(req);
    let sIn = [1, 0, 0, 0];
    if (st) { const [a, b] = st, nn2 = abs2(a) + abs2(b), ab = mul(a, conj(b)); sIn = [1, (abs2(a) - abs2(b)) / nn2, 2 * ab[0] / nn2, 2 * ab[1] / nn2]; }
    const an = req.analyzer || {}, ak = an.kind || 'none';
    let av;
    if (ak === 'linear') { const th = (an.angle_deg || 0) * (Math.PI / 180); av = [0.5, 0.5 * Math.cos(2 * th), 0.5 * Math.sin(2 * th), 0]; }
    else if (ak === 'circular') av = [0.5, 0, 0, 0.5 * (an.handedness === 'left' ? -1 : 1)];
    else if (ak === 'none') av = [1, 0, 0, 0];
    else throw new Error("unknown analyzer '" + ak + "'");
    const airy = 0.61 * jp.wl / (jp.n_img * Math.max(Math.abs(jp.s_alpha), Math.abs(jp.s_beta)));
    const sc = Object.assign({}, req.scene || { pattern: 'bars' }), sg = (i) => (i < m / 2 ? i : i - m);
    if (typeof sc.period_um !== 'number' && typeof sc.period_airy === 'number') sc.period_um = sc.period_airy * airy;
    const scene = new Float64Array(mm);
    for (let iv = 0; iv < m; iv++) for (let iu = 0; iu < m; iu++) scene[iv * m + iu] = sceneValue(sc, sg(iu) * dx * 1000, sg(iv) * dy * 1000);
    const sr = Float64Array.from(scene), si = new Float64Array(mm);
    fft2(sr, si, m, -1);
    const conv = (ker) => {
      const kr = Float64Array.from(ker), ki = new Float64Array(mm);
      fft2(kr, ki, m, -1);
      const pr = new Float64Array(mm), pi = new Float64Array(mm);
      for (let q = 0; q < mm; q++) { const a = sr[q], b = si[q], c2 = kr[q], d = ki[q]; pr[q] = a * c2 - b * d; pi[q] = a * d + b * c2; }
      fft2(pr, pi, m, 1);
      return Array.from(pr, (x) => x / mm);
    };
    const norm = mm / valid, stokes = [];
    for (let kk = 0; kk < 4; kk++) {
      const ker = new Float64Array(mm);
      for (let j = 0; j < 4; j++) if (sIn[j] !== 0) { const mj = mp[kk * 4 + j]; for (let q = 0; q < mm; q++) ker[q] += mj[q] * sIn[j]; }
      stokes.push(conv(ker).map((x) => x / norm));
    }
    const image = Array.from({ length: mm }, (_, q) => av[0] * stokes[0][q] + av[1] * stokes[1][q] + av[2] * stokes[2][q] + av[3] * stokes[3][q]);
    const half = (n - 1) / 2, pr = new Float64Array(mm), pi = new Float64Array(mm);
    for (const p of jp.points) if (p.jones) pr[mod(p.j - half, m) * m + mod(p.i - half, m)] = 1 / valid;
    fft2(pr, pi, m, 1);
    const psf0 = Array.from({ length: mm }, (_, q) => pr[q] * pr[q] + pi[q] * pi[q]);
    const r0 = conv(psf0).map((x) => x / norm), aS = av[0] * sIn[0] + av[1] * sIn[1] + av[2] * sIn[2] + av[3] * sIn[3], reference = r0.map((x) => x * aS);
    const pix = Math.min(dx, dy) * 1000, per = ['bars', 'sine', 'checker'].includes(sc.pattern || 'bars') ? (typeof sc.period_um === 'number' ? sc.period_um : 10) : 0;
    const rc = typeof req.contrast_um === 'number' ? req.contrast_um : (Math.max(0, Math.min(k - 1, Math.max(Math.floor(k / 4), Math.ceil(0.75 * per / pix)))) + 0.5) * pix;
    const contrast = (img) => {
      let lo = Infinity, hi = -Infinity;
      for (let iv = 0; iv < m; iv++) for (let iu = 0; iu < m; iu++) { const x = sg(iu) * dx * 1000, y = sg(iv) * dy * 1000; if (x * x + y * y <= rc * rc) { lo = Math.min(lo, img[iv * m + iu]); hi = Math.max(hi, img[iv * m + iu]); } }
      return hi + lo > 0 ? (hi - lo) / (hi + lo) : null;
    };
    const mean = (img) => img.reduce((t, x) => t + x, 0) / mm, ci = contrast(image), crf = contrast(reference);
    const cr = (a) => cropArr(a, m, k);
    return { m, n, wl: jp.wl, dx_um: dx * 1000, dy_um: dy * 1000, size: 2 * k + 1, stokes_in: sIn, analyzer: av,
      scene: cr(scene), image: cr(image), reference: cr(reference), stokes: stokes.map(cr),
      contrast: ci, reference_contrast: crf, contrast_ratio: ci !== null && crf !== null && crf > 1e-6 ? ci / crf : null, contrast_radius_um: rc,
      mean: mean(image), reference_mean: mean(reference), strehl: jp.strehl, airy_radius_um: airy, period_um: typeof sc.period_um === 'number' ? sc.period_um : null };
  }

  // ───────── Zernike and Pauli–Zernike pupil fits (mirrors zernike.rs) ─────────
  const FRINGE = [[0, 0, 0], [1, 1, 0], [1, 1, 1], [2, 0, 0], [2, 2, 0], [2, 2, 1], [3, 1, 0], [3, 1, 1], [4, 0, 0], [3, 3, 0], [3, 3, 1], [4, 2, 0], [4, 2, 1], [5, 1, 0], [5, 1, 1], [6, 0, 0],
    [4, 4, 0], [4, 4, 1], [5, 3, 0], [5, 3, 1], [6, 2, 0], [6, 2, 1], [7, 1, 0], [7, 1, 1], [8, 0, 0], [5, 5, 0], [5, 5, 1], [6, 4, 0], [6, 4, 1], [7, 3, 0], [7, 3, 1], [8, 2, 0], [8, 2, 1], [9, 1, 0], [9, 1, 1], [10, 0, 0], [12, 0, 0]];
  function zBasis(kind, terms) {
    if (kind === 'fringe') {
      if (!(terms >= 1 && terms <= 37)) throw new Error('the Fringe set has 1 to 37 terms');
      return FRINGE.slice(0, terms).map(([n, m, s]) => ({ n, m, sin: !!s, norm: 1 }));
    }
    if (kind === 'standard') {
      if (!(terms >= 1 && terms <= 231)) throw new Error('the standard (Noll) set is limited to 1 to 231 terms');
      const out = [];
      for (let n = 0; out.length < terms; n++) for (let m = n % 2; m <= n; m += 2) {
        if (m === 0) out.push({ n, m, sin: false, norm: Math.sqrt(n + 1) });
        else { const firstCos = (out.length + 1) % 2 === 0, norm = Math.sqrt(2 * (n + 1)); out.push({ n, m, sin: !firstCos, norm }); out.push({ n, m, sin: firstCos, norm }); }
      }
      return out.slice(0, terms);
    }
    throw new Error("unknown Zernike basis '" + kind + "' (fringe or standard)");
  }
  function fact(k) { let f = 1; for (let i = 2; i <= k; i++) f *= i; return f; }
  function ipow(x, e) { let r = 1; for (let i = 0; i < e; i++) r *= x; return r; }
  function zRadial(n, m, rho) {
    let s = 0;
    for (let k = 0; k <= (n - m) / 2; k++) {
      const v = fact(n - k) / (fact(k) * fact((n + m) / 2 - k) * fact((n - m) / 2 - k)) * ipow(rho, n - 2 * k);
      s += k % 2 === 1 ? -v : v;
    }
    return s;
  }
  function zEval(t, x, y) {
    const rho = Math.sqrt(x * x + y * y), th = Math.atan2(y, x);
    const ang = t.m === 0 ? 1 : t.sin ? Math.sin(t.m * th) : Math.cos(t.m * th);
    return t.norm * zRadial(t.n, t.m, rho) * ang;
  }
  function zName(t) {
    const k = (t.n - t.m) / 2, ord = (i) => ['', 'secondary ', 'tertiary ', 'quaternary ', 'quinary ', 'senary '][i] ?? 'high-order ';
    let base;
    if (t.m === 0) { if (k === 0) return 'Piston'; if (k === 1) return 'Defocus'; base = ord(k - 2) + 'spherical'; }
    else if (t.m === 1) { if (k === 0) return t.sin ? 'Tilt y' : 'Tilt x'; base = ord(k - 1) + 'coma'; }
    else base = ord(k) + ({ 2: 'astigmatism', 3: 'trefoil', 4: 'tetrafoil', 5: 'pentafoil', 6: 'hexafoil' }[t.m] || t.m + '-foil');
    base = base[0].toUpperCase() + base.slice(1);
    const suffix = t.m === 0 ? '' : t.m % 2 === 1 ? (t.sin ? ' y' : ' x') : t.sin ? ' ' + String(45 / (t.m / 2)) + '°' : ' 0°';
    return base + suffix;
  }
  function zLsq(a, ys) {
    const nz = a.length ? a[0].length : 0;
    if (a.length < nz) throw new Error(a.length + ' pupil samples cannot determine ' + nz + ' Zernike terms; use a finer grid or fewer terms');
    const g = Array.from({ length: nz }, () => new Array(nz).fill(0));
    for (const r of a) for (let i = 0; i < nz; i++) for (let j = 0; j < nz; j++) g[i][j] += r[i] * r[j];
    return ys.map((y) => {
      const m = g.map((r) => r.slice()), b = new Array(nz).fill(0);
      a.forEach((r, q) => { for (let i = 0; i < nz; i++) b[i] += r[i] * y[q]; });
      for (let c = 0; c < nz; c++) {
        let p = c;
        for (let r = c + 1; r < nz; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
        if (Math.abs(m[p][c]) < 1e-12 * Math.max(Math.abs(m[0][0]), 1e-300)) throw new Error('the Zernike fit is singular on this pupil grid; use a finer grid or fewer terms');
        let t = m[c]; m[c] = m[p]; m[p] = t; t = b[c]; b[c] = b[p]; b[p] = t;
        for (let r = c + 1; r < nz; r++) {
          const f = m[r][c] / m[c][c];
          if (f !== 0) { for (let k = c; k < nz; k++) m[r][k] -= f * m[c][k]; b[r] -= f * b[c]; }
        }
      }
      const x = new Array(nz).fill(0);
      for (let c = nz - 1; c >= 0; c--) { let s = b[c]; for (let k = c + 1; k < nz; k++) s -= m[c][k] * x[k]; x[c] = s / m[c][c]; }
      return x;
    });
  }
  function zResid(a, y, c) {
    let s = 0;
    a.forEach((r, q) => { let f = 0; for (let i = 0; i < r.length; i++) f += r[i] * c[i]; s += (y[q] - f) * (y[q] - f); });
    return Math.sqrt(s / Math.max(y.length, 1));
  }
  function pupilFit(req) {
    const mode = batchModeOf(req);
    const n = (typeof req.n === 'number' ? req.n : 31), kind = req.basis || 'fringe', terms = (typeof req.terms === 'number' ? req.terms : 37);
    const remove = req.remove_wavefront === undefined ? true : !!req.remove_wavefront;
    const zs = zBasis(kind, terms), jp = jonesPupil(req, n, undefined, undefined, null, mode);
    const a = [], w = [], pa = [[], [], [], [], [], [], [], []];
    for (const p of jp.points) {
      if (!p.jones) continue;
      a.push(zs.map((z) => zEval(z, p.px, p.py))); w.push(p.opd);
      let j = p.jones;
      if (remove) { const ang = -2 * Math.PI * p.opd, ph = [Math.cos(ang), Math.sin(ang)]; j = j.map((r) => r.map((z) => mul(z, ph))); }
      const half = [0.5, 0], I1 = [0, 1];
      const cs = [mul(add(j[0][0], j[1][1]), half), mul(sub(j[0][0], j[1][1]), half), mul(add(j[0][1], j[1][0]), half), mul(mul(sub(j[0][1], j[1][0]), half), I1)];
      cs.forEach((z, k) => { pa[2 * k].push(z[0]); pa[2 * k + 1].push(z[1]); });
    }
    const sol = zLsq(a, [w].concat(pa));
    const pauli = [0, 1, 2, 3].map((k) => {
      const re = sol[1 + 2 * k], im = sol[2 + 2 * k];
      const res = Math.sqrt(sq(zResid(a, pa[2 * k], re)) + sq(zResid(a, pa[2 * k + 1], im)));
      let ss = 0; pa[2 * k].forEach((x, q) => { const y = pa[2 * k + 1][q]; ss += x * x + y * y; });
      return { re, im, rms: Math.sqrt(ss / w.length), residual_rms: res };
    });
    return { basis: kind, terms: zs.length, n, wl: jp.wl, samples: w.length, remove_wavefront: remove,
      nm: zs.map((z) => [z.n, z.sin ? -z.m : z.m]), names: zs.map(zName),
      wavefront: { coef: sol[0], residual_rms: zResid(a, w, sol[0]), rms: jp.rms_waves, pv: jp.pv_waves, strehl: jp.strehl }, pauli };
  }


  // ───────── Lu–Chipman polar decomposition (mirrors decompose.rs) ─────────
  function mul4(a, b) { const o = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[i][k] * b[k][j]; o[i][j] = s; } return o; }
  function mul3(a, b) { const o = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let s = 0; for (let k = 0; k < 3; k++) s += a[i][k] * b[k][j]; o[i][j] = s; } return o; }
  const det3 = (a) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  function inv3(a) {
    const d = det3(a);
    if (!(Math.abs(d) > 1e-300)) return null;
    const c = (r1, c1, r2, c2) => a[r1][c1] * a[r2][c2] - a[r1][c2] * a[r2][c1];
    return [[c(1, 1, 2, 2) / d, -c(0, 1, 2, 2) / d, c(0, 1, 1, 2) / d], [-c(1, 0, 2, 2) / d, c(0, 0, 2, 2) / d, -c(0, 0, 1, 2) / d], [c(1, 0, 2, 1) / d, -c(0, 0, 2, 1) / d, c(0, 0, 1, 1) / d]];
  }
  function inv4(a) {
    const m = a.map((r) => r.slice()), o = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
    for (let c = 0; c < 4; c++) {
      let p = c;
      for (let r = c + 1; r < 4; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
      if (!(Math.abs(m[p][c]) > 1e-300)) return null;
      let t = m[c]; m[c] = m[p]; m[p] = t; t = o[c]; o[c] = o[p]; o[p] = t;
      const piv = m[c][c];
      for (let k = 0; k < 4; k++) { m[c][k] /= piv; o[c][k] /= piv; }
      for (let r = 0; r < 4; r++) if (r !== c) { const f = m[r][c]; if (f !== 0) for (let k = 0; k < 4; k++) { m[r][k] -= f * m[c][k]; o[r][k] -= f * o[c][k]; } }
    }
    return o;
  }
  function eigSym3(a) {
    const p1 = a[0][1] * a[0][1] + a[0][2] * a[0][2] + a[1][2] * a[1][2];
    let l;
    if (p1 === 0) l = [a[0][0], a[1][1], a[2][2]].sort((x, y) => y - x);
    else {
      const q = (a[0][0] + a[1][1] + a[2][2]) / 3, p2 = powi(a[0][0] - q, 2) + powi(a[1][1] - q, 2) + powi(a[2][2] - q, 2) + 2 * p1, p = Math.sqrt(p2 / 6);
      const b = a.map((row, i) => row.map((x, j) => (x - (i === j ? q : 0)) / p)), r = det3(b) / 2;
      const phi = r <= -1 ? Math.PI / 3 : r >= 1 ? 0 : Math.acos(r) / 3;
      const l1 = q + 2 * p * Math.cos(phi), l3 = q + 2 * p * Math.cos(phi + 2 * Math.PI / 3);
      l = [l1, 3 * q - l1 - l3, l3];
    }
    return l.map((x) => Math.max(x, 0));
  }
  const axisOf = (n) => [Math.hypot(n[0], n[1]) > 1e-12 ? 0.5 * Math.atan2(n[1], n[0]) * deg : NaN, 0.5 * Math.asin(Math.min(1, Math.max(-1, n[2]))) * deg];
  function luChipman(m) {
    const m00 = m[0][0];
    if (!(m00 > 0) || !Number.isFinite(m00)) return null;
    const dvec = [m[0][1] / m00, m[0][2] / m00, m[0][3] / m00], pvec = [m[1][0] / m00, m[2][0] / m00, m[3][0] / m00];
    const d = Math.sqrt(dvec[0] * dvec[0] + dvec[1] * dvec[1] + dvec[2] * dvec[2]);
    let sum = 0; for (const row of m) for (const x of row) sum += x * x;
    const depolIndex = Math.sqrt(Math.max(sum - m00 * m00, 0) / (3 * m00 * m00)), sd = Math.sqrt(Math.max(1 - d * d, 0));
    const md = [[m00, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (let i = 0; i < 3; i++) {
      md[0][i + 1] = m00 * dvec[i]; md[i + 1][0] = m00 * dvec[i];
      for (let j = 0; j < 3; j++) { const u = d > 0 ? (1 - sd) * dvec[i] * dvec[j] / (d * d) : 0; md[i + 1][j + 1] = m00 * ((i === j ? sd : 0) + u); }
    }
    const out = { m00, d, dvec, pvec, ret: NaN, rvec: [NaN, NaN, NaN], linRet: NaN, linAxis: NaN, rotation: NaN, depol: NaN, depolIndex, md, mr: null, mdelta: null };
    if (d > 1 - 1e-9) return out;
    const mdi = inv4(md);
    if (!mdi) return out;
    const mp = mul4(m, mdi);
    const mpr = [[mp[1][1], mp[1][2], mp[1][3]], [mp[2][1], mp[2][2], mp[2][3]], [mp[3][1], mp[3][2], mp[3][3]]], pd = [mp[1][0], mp[2][0], mp[3][0]];
    const mt = [[mpr[0][0], mpr[1][0], mpr[2][0]], [mpr[0][1], mpr[1][1], mpr[2][1]], [mpr[0][2], mpr[1][2], mpr[2][2]]];
    const mm = mul3(mpr, mt), l = eigSym3(mm);
    const k1 = Math.sqrt(l[0]) + Math.sqrt(l[1]) + Math.sqrt(l[2]), k2 = Math.sqrt(l[0] * l[1]) + Math.sqrt(l[1] * l[2]) + Math.sqrt(l[2] * l[0]), k3 = Math.sqrt(l[0] * l[1] * l[2]);
    const a = mm.map((r) => r.slice()), b = mm.map((r) => r.slice());
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) b[i][j] *= k1; a[i][i] += k2; b[i][i] += k3; }
    const ai = inv3(a);
    if (!ai) return out;
    const sign = det3(mpr) < 0 ? -1 : 1, mdl = mul3(ai, b).map((r) => r.map((x) => x * sign));
    out.depol = 1 - Math.abs(mdl[0][0] + mdl[1][1] + mdl[2][2]) / 3;
    out.mdelta = [[1, 0, 0, 0], [pd[0], mdl[0][0], mdl[0][1], mdl[0][2]], [pd[1], mdl[1][0], mdl[1][1], mdl[1][2]], [pd[2], mdl[2][0], mdl[2][1], mdl[2][2]]];
    const mdli = inv3(mdl);
    if (!mdli) return out;
    const mr = mul3(mdli, mpr);
    out.mr = [[1, 0, 0, 0], [0, mr[0][0], mr[0][1], mr[0][2]], [0, mr[1][0], mr[1][1], mr[1][2]], [0, mr[2][0], mr[2][1], mr[2][2]]];
    const cr = (mr[0][0] + mr[1][1] + mr[2][2] - 1) / 2, av = [(mr[1][2] - mr[2][1]) / 2, (mr[2][0] - mr[0][2]) / 2, (mr[0][1] - mr[1][0]) / 2];
    const sr = Math.sqrt(av[0] * av[0] + av[1] * av[1] + av[2] * av[2]), r = Math.atan2(sr, cr);
    let n;
    if (sr > 1e-6) n = [av[0] / sr, av[1] / sr, av[2] / sr];
    else if (r > 1) {
      const bb = (i, j) => (mr[i][j] + (i === j ? 1 : 0)) / 2;
      let i = 0; for (let k = 1; k < 3; k++) if (bb(k, k) > bb(i, i)) i = k;
      const ni = Math.sqrt(Math.max(bb(i, i), 0));
      n = [0, 1, 2].map((j) => (j === i ? ni : bb(i, j) / ni));
    } else n = [0, 0, 0];
    const nn0 = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
    if (nn0 > 0) n = n.map((x) => x / nn0);
    out.ret = r; out.rvec = nn0 > 0 ? n : [NaN, NaN, NaN];
    const h0 = Math.cos(r / 2), s0 = Math.sin(r / 2), q = [h0, s0 * n[0], s0 * n[1], s0 * n[2]];
    const psi = Math.hypot(q[0], q[3]) < 1e-7 ? 0 : Math.atan2(-q[3], q[0]), c = Math.cos(psi), sn = Math.sin(psi), l0 = Math.hypot(q[0], q[3]), l1 = c * q[1] + sn * q[2], l2 = c * q[2] - sn * q[1];
    out.rotation = psi; out.linRet = 2 * Math.atan2(Math.hypot(l1, l2), l0); out.linAxis = Math.hypot(l1, l2) > 1e-12 ? 0.5 * Math.atan2(l2, l1) : NaN;
    return out;
  }
  function lcJson(lc) {
    const da = lc.d > 1e-12 ? axisOf(lc.dvec.map((x) => x / lc.d)) : [NaN, NaN], ra = Number.isFinite(lc.rvec[0]) ? axisOf(lc.rvec) : [NaN, NaN];
    return { m00: lc.m00, diattenuation: lc.d, diattenuation_vector: lc.dvec, d_orient_deg: nn(da[0]), d_ellip_deg: nn(da[1]),
      polarizance_vector: lc.pvec, polarizance: Math.sqrt(lc.pvec[0] * lc.pvec[0] + lc.pvec[1] * lc.pvec[1] + lc.pvec[2] * lc.pvec[2]),
      retardance_deg: nn(lc.ret * deg), fast_axis: lc.rvec.map(nn), fast_orient_deg: nn(ra[0]), fast_ellip_deg: nn(ra[1]),
      linear_retardance_deg: nn(lc.linRet * deg), linear_axis_deg: nn(lc.linAxis * deg), rotation_deg: nn(lc.rotation * deg),
      depolarization_power: nn(lc.depol), depolarization_index: lc.depolIndex, m_d: lc.md, m_r: lc.mr, m_delta: lc.mdelta };
  }
  function muellerDecompose(req) {
    const m = req.mueller;
    if (!m) throw new Error("mueller_decompose needs a 'mueller' matrix");
    if (!Array.isArray(m) || m.length !== 4 || m.some((r) => !Array.isArray(r) || r.length !== 4)) throw new Error('mueller must be a 4 × 4 array');
    if (m.some((r) => r.some((x) => typeof x !== 'number'))) throw new Error('mueller entries must be numbers');
    const lc = luChipman(m);
    if (!lc) throw new Error('m00 must be positive');
    const o = lcJson(lc), dec = depolDecompose(m);
    o.coherency_eigenvalues = dec.eigenvalues; o.physical = !dec.filtered; o.components = dec.components.length;
    return o;
  }
  function pupilDecompose(req) {
    const mode = batchModeOf(req);
    const n = (typeof req.n === 'number' ? req.n : 21), undo = req.undo_flip === undefined ? true : !!req.undo_flip;
    const jp = jonesPupil(req, n, undefined, undefined, null, mode), flip = undo && jp.refl % 2 === 1;
    const points = jp.points.map((p) => {
      if (!p.jones) return { i: p.i, j: p.j, px: p.px, py: p.py };
      const j = flip ? [p.jones[0], p.jones[1].map((z) => [-z[0], -z[1]])] : p.jones, m = p.comps ? compMueller(p.comps, flip) : jonesToMueller(j), lc = luChipman(m);
      if (!lc) return null;
      const o = lcJson(lc);
      for (const k of p.comps ? ['m_d', 'm_r', 'm_delta'] : ['m_d', 'm_r', 'm_delta', 'polarizance_vector', 'polarizance', 'depolarization_power', 'depolarization_index']) delete o[k];
      return Object.assign(o, { i: p.i, j: p.j, px: p.px, py: p.py, mueller: m });
    });
    return { n, wl: jp.wl, reflections: jp.refl, flip_removed: flip, points, n_components: jp.n_components };
  }
  /** Orientations in degrees on (−90, 90], with values within 1e-6° of −90 sent to +90 so both engines agree at the cut. */
  const wrapO = (o) => (Number.isFinite(o) && o < -90 + 1e-6 ? o + 180 : o);
  /** Polarization across the field: one Jones pupil per field point, summarized (mirrors decompose::run_field_map). */
  // nodal_aberrations: Fringe Z1–Z9 per field point, then the nodal fits (see crates/pt-api/src/nodal.rs)
  function natFringe9(x, y) { const r2 = x * x + y * y; return [1, x, y, 2 * r2 - 1, x * x - y * y, 2 * x * y, (3 * r2 - 2) * x, (3 * r2 - 2) * y, 6 * r2 * r2 - 6 * r2 + 1]; }
  function natLsq(a, b, k) {
    const m = [...Array(k)].map(() => new Array(k + 1).fill(0));
    a.forEach((row, q) => { const y = b[q]; for (let i = 0; i < k; i++) { for (let j = 0; j < k; j++) m[i][j] += row[i] * row[j]; m[i][k] += row[i] * y; } });
    for (let c = 0; c < k; c++) {
      let p = c;
      for (let r = c + 1; r < k; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
      if (Math.abs(m[p][c]) < 1e-300) return null;
      const t = m[c]; m[c] = m[p]; m[p] = t;
      for (let r = c + 1; r < k; r++) { const f = m[r][c] / m[c][c]; for (let j = c; j <= k; j++) m[r][j] -= f * m[c][j]; }
    }
    const x = new Array(k).fill(0);
    for (let c = k - 1; c >= 0; c--) { let s = m[c][k]; for (let j = c + 1; j < k; j++) s -= m[c][j] * x[j]; x[c] = s / m[c][c]; }
    return x;
  }
  // null_test: interferometric test of a concave asphere with a CGH null (see crates/pt-api/src/nulltest.rs)
  function nullTest(req) {
    const rows = req.prescription && req.prescription.rows;
    if (!Array.isArray(rows)) throw new Error('bad request: missing prescription rows');
    if (typeof req.row !== 'number' || req.row < 0 || !Number.isInteger(req.row)) throw new Error('null_test needs `row`: the surface to test');
    const ri = req.row, row = rows[ri];
    if (!row) throw new Error('row ' + (ri + 1) + ' is not in the prescription');
    if ((row.kind || 'standard') !== 'standard') throw new Error('null_test plans tests of rotationally symmetric surfaces (conic and even asphere)');
    const r0 = row.radius;
    if (!(typeof r0 === 'number' && Number.isFinite(r0) && r0 !== 0)) throw new Error('null_test needs a curved surface (a radius)');
    const lamUm = typeof req.wl === 'number' ? req.wl : 0.6328, lam = lamUm * 1e-3;
    const terms = Math.min(16, Math.max(1, Number.isInteger(req.terms) && req.terms >= 0 ? req.terms : 8));
    const sdIn = typeof req.semi_diameter === 'number' ? req.semi_diameter : typeof row.semi_diameter === 'number' ? row.semi_diameter : null;
    if (!(sdIn > 0)) throw new Error("null_test needs the surface's semi_diameter");
    const rmax = sdIn, flip = r0 > 0, C1 = { Constant: { n: 1, k: 0 } };
    const tr = { name: typeof row.name === 'string' ? row.name : 'Surface under test', radius: flip ? -r0 : r0, conic: typeof row.conic === 'number' ? row.conic : 0,
      asphere: Array.isArray(row.asphere) ? row.asphere.map((v) => (typeof v === 'number' ? v : 0) * (flip ? -1 : 1)) : [], thickness: 0, material: C1, semi_diameter: rmax, mirror: true };
    const surf = buildSystem({ name: 's', ambient: C1, rows: [tr] }).surfaces[0], sag = (r) => cadSag(surf, r, 0);
    const sagSlope = (r) => { const h = intersect(surf, [r, 0, -1e3], [0, 0, 1]); if (!h) throw new Error('the surface has no sag at r = ' + r.toFixed(3) + ' mm'); return [h.p[2], Math.abs(h.n[2]) > 1e-300 ? -h.n[0] / h.n[2] : 0]; };
    const ze = sag(rmax);
    if (!(ze < 0)) throw new Error('null_test needs a concave surface: a convex one is tested through the back or with a Hindle sphere');
    const rBfs = (rmax * rmax + ze * ze) / (2 * ze), zF = typeof req.focus_z === 'number' ? req.focus_z : rBfs;
    const frac = typeof req.cgh_position === 'number' ? req.cgh_position : 0.5;
    if (!(frac > 0 && frac < 1)) throw new Error("cgh_position is the plate's place between the focus (0) and the vertex (1), strictly inside");
    const zC = zF * (1 - frac), N = 801, hs = [], gs = [], opd = [], rs = [];
    for (let k = 0; k < N; k++) {
      const r = rmax * k / (N - 1), [z, zp] = sagSlope(r), nn = Math.sqrt(1 + zp * zp), nr = zp / nn, nz = -1 / nn;
      const t = (zC - z) / nz, h = r + t * nr, ax = h, az = zC - zF, ar = ax / Math.sqrt(ax * ax + az * az);
      hs.push(h); gs.push(2 * Math.PI * (-nr - ar) / lam); opd.push(2 * (Math.sqrt(r * r + (z - zF) * (z - zF)) - Math.abs(zF)) / lam); rs.push(r);
    }
    for (let k = 1; k < N; k++) if (hs[k] <= hs[k - 1]) throw new Error('the surface normals cross before the plate (at r = ' + rs[k].toFixed(3) + ' mm): move the plate closer to the surface (cgh_position nearer 1)');
    const hmax = hs[N - 1], phi = new Array(N).fill(0);
    for (let k = 1; k < N; k++) phi[k] = phi[k - 1] + 0.5 * (gs[k] + gs[k - 1]) * (hs[k] - hs[k - 1]);
    // well-conditioned basis u·P_{i−1}(2u − 1), u = (h/h_max)², then expanded in u^i (as nulltest.rs)
    const leg = [[1]];
    if (terms > 1) leg.push([-1, 2]);
    for (let k = 1; k < terms - 1; k++) {
      const q = new Array(k + 2).fill(0);
      leg[k].forEach((v, j) => { q[j + 1] += (2 * k + 1) * 2 * v; q[j] -= (2 * k + 1) * v; });
      leg[k - 1].forEach((v, j) => { q[j] -= k * v; });
      leg.push(q.map((v) => v / (k + 1)));
    }
    leg.length = terms;
    const A = hs.map((h) => { const u = (h / hmax) * (h / hmax); return leg.map((c) => { let acc = 0; for (let j = c.length - 1; j >= 0; j--) acc = acc * u + c[j]; return u * acc; }); });
    const dd = natLsq(A, phi, terms); if (!dd) throw new Error('the phase fit failed');
    const coeffs = new Array(terms).fill(0);
    leg.forEach((c, i) => c.forEach((v, j) => { coeffs[j] += dd[i] * v; }));
    let fitErr = 0; A.forEach((rw, q) => { let f = 0; for (let i = 0; i < terms; i++) f += rw[i] * dd[i]; fitErr = Math.max(fitErr, Math.abs(f - phi[q])); }); fitErr /= 2 * Math.PI;
    let dens = 0; for (const g of gs) dens = Math.max(dens, Math.abs(g) / (2 * Math.PI));
    let slope = 0; for (let k = 1; k < N; k++) slope = Math.max(slope, Math.abs((opd[k] - opd[k - 1]) / (rs[k] - rs[k - 1])));
    let omin = Infinity, omax = -Infinity; for (const v of opd) { omin = Math.min(omin, v); omax = Math.max(omax, v); }
    const grating = { model: 'ideal', order: 1, period_um: 1, phase: { kind: 'radial', coeffs, norm_radius: hmax, design_um: lamUm } };
    tr.thickness = zC;
    const test = { name: 'Null test (CGH)', ambient: C1, stop: 1, rows: [
      { name: 'CGH (going)', radius: null, thickness: -zC, material: C1, semi_diameter: hmax * 1.02, grating },
      tr,
      { name: 'CGH (returning)', radius: null, thickness: zF - zC, material: C1, semi_diameter: hmax * 1.02, grating },
      { name: 'Interferometer focus', radius: null, thickness: 0, material: C1, semi_diameter: hmax }] };
    const source = { kind: 'point', position: [0, 0, zF - zC], radius: hmax };
    const n = Math.min(101, Math.max(7, Number.isInteger(req.n) && req.n >= 0 ? req.n : 31)) | 1;
    let jp;
    try { jp = jonesPupil({ prescription: test, wl: lamUm, source }, n, 0, lamUm, null); } catch (e) { throw new Error('the check trace failed: ' + e.message); }
    const v = jp.points.filter((q) => q.jones && Number.isFinite(q.opd)).map((q) => q.opd);
    if (v.length < 8) throw new Error('the check trace lost the beam: the plate does not return the light to the focus');
    let m = 0; for (const x of v) m += x; m /= v.length;
    let s2 = 0, lo = Infinity, hi = -Infinity; for (const x of v) { s2 += (x - m) * (x - m); lo = Math.min(lo, x); hi = Math.max(hi, x); }
    const prof = []; for (let k = 0; k < N; k += 20) prof.push([rs[k], opd[k]]);
    return { wl: lamUm, row: ri, mirrored: flip, best_fit_sphere: { radius: flip ? -rBfs : rBfs, focus_z: zF },
      departure: { pv_waves: omax - omin, max_slope_waves_per_mm: slope, pv_um_surface: (omax - omin) * lamUm / 2, profile: prof },
      cgh: { z: zC, distance_to_vertex: -zC, distance_to_focus: zC - zF, semi_diameter: hmax, coeffs, norm_radius: hmax, order: 1, max_line_density_per_mm: dens, min_period_um: dens > 0 ? 1000 / dens : null, fit_error_waves: fitErr },
      residual: { rms_waves: Math.sqrt(s2 / v.length), pv_waves: hi - lo, pupil_samples: n }, test_prescription: test, source };
  }
  function natAngle(x, y) { const m = Math.hypot(x, y), sn = (v) => (Math.abs(v) <= Math.max(1e-8 * m, 1e-9) ? 0 : v); return Math.atan2(sn(y), sn(x)) * 180 / Math.PI; }
  function nodalAberrations(req) {
    const mode = batchModeOf(req);
    const n = Math.min(41, Math.max(5, Number.isInteger(req.n) && req.n >= 0 ? req.n : 15));
    if (srcKind(req) !== 'collimated') throw new Error('nodal_aberrations needs a collimated beam (fields in degrees)');
    const fmax = launches(req).reduce((m, l) => Math.max(m, Math.abs(l.label[0] || 0), Math.abs(l.label[1] || 0)), 0);
    const g = req.grid || {}, gi = (k) => Math.min(21, Math.max(3, Math.trunc(typeof g[k] === 'number' ? g[k] : 5)));
    const nx = gi('nx'), ny = gi('ny'), xm = typeof g.x_max === 'number' ? g.x_max : (fmax > 0 ? fmax : 1), ym = typeof g.y_max === 'number' ? g.y_max : xm;
    const hmax = Math.max(Math.abs(xm), Math.abs(ym));
    if (!(hmax > 0)) throw new Error('nodal_aberrations needs a field grid with x_max or y_max > 0');
    const ax = (k, m, mx) => -mx + 2 * mx * k / (m - 1), pts = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) pts.push([ax(i, nx, xm), ax(j, ny, ym)]);
    const r2 = JSON.parse(JSON.stringify(req));
    r2.source = r2.source || {}; r2.source.fields = pts;
    const fits = pts.map((_, fi) => {
      let jp; try { jp = jonesPupil(r2, n, fi, req.wl, null, mode); } catch (e) { return null; }
      const a = [], b = [];
      for (const p of jp.points) if (p.jones && Number.isFinite(p.opd) && p.px * p.px + p.py * p.py <= 1 + 1e-12) { a.push(natFringe9(p.px, p.py)); b.push(p.opd); }
      if (a.length < 12) return null;
      const z = natLsq(a, b, 9); if (!z) return null;
      let rr = 0; a.forEach((row, q) => { let f = 0; for (let i = 0; i < 9; i++) f += row[i] * z[i]; rr += (b[q] - f) * (b[q] - f); });
      return [z, Math.sqrt(rr / a.length)];
    });
    const ra = [], ba = [], rc = [], bc = [], rf = [], bf = [], fields = [];
    pts.forEach((p, k) => {
      const f = fits[k], hx = p[0] / hmax, hy = p[1] / hmax;
      if (!f) { fields.push({ field: p, error: 'no wavefront at this field' }); return; }
      const [z, res] = f, h2 = [hx * hx - hy * hy, 2 * hx * hy];
      ra.push([1, 0, hx, -hy, h2[0], -h2[1]]); ba.push(z[4]); ra.push([0, 1, hy, hx, h2[1], h2[0]]); ba.push(z[5]);
      rc.push([1, 0, hx, -hy]); bc.push(z[6]); rc.push([0, 1, hy, hx]); bc.push(z[7]);
      rf.push([1, hx, hy, hx * hx + hy * hy]); bf.push(z[3]);
      fields.push({ field: p, zernike_waves: z, residual_rms_waves: res, astigmatism_waves: Math.hypot(z[4], z[5]), astigmatism_angle_deg: 0.5 * natAngle(z[4], z[5]), coma_waves: Math.hypot(z[6], z[7]), coma_angle_deg: natAngle(z[6], z[7]) });
    });
    const ca = natLsq(ra, ba, 6); if (!ca) throw new Error('astigmatism fit failed (too few fields)');
    const cc = natLsq(rc, bc, 4); if (!cc) throw new Error('coma fit failed (too few fields)');
    const cf = natLsq(rf, bf, 4); if (!cf) throw new Error('focus fit failed (too few fields)');
    const rms = (rows, b, c) => { let s = 0; rows.forEach((r, q) => { let f = 0; for (let i = 0; i < c.length; i++) f += r[i] * c[i]; s += (b[q] - f) * (b[q] - f); }); return Math.sqrt(s / Math.max(rows.length, 1)); };
    const cdiv = (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
    const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
    const csqrt = (z) => { const r = Math.hypot(z[0], z[1]), re = Math.sqrt(Math.max((r + z[0]) / 2, 0)), im = Math.sqrt(Math.max((r - z[0]) / 2, 0)); return [re, z[1] < 0 ? -im : im]; };
    const c0 = [ca[0], ca[1]], c1 = [ca[2], ca[3]], c2 = [ca[4], ca[5]], d0 = [cc[0], cc[1]], d1 = [cc[2], cc[3]];
    const deg = (z) => [z[0] * hmax, z[1] * hmax];
    const comaNode = Math.hypot(d1[0], d1[1]) > 1e-12 ? deg(cdiv([-d0[0], -d0[1]], d1)) : null;
    let astigNodes = null;
    if (Math.hypot(c2[0], c2[1]) > 1e-12) {
      const cc1 = cmul(c1, c1), c20 = cmul(c2, c0), disc = csqrt([cc1[0] - 4 * c20[0], cc1[1] - 4 * c20[1]]), two = [2 * c2[0], 2 * c2[1]];
      astigNodes = [deg(cdiv([-c1[0] + disc[0], -c1[1] + disc[1]], two)), deg(cdiv([-c1[0] - disc[0], -c1[1] - disc[1]], two))];
    }
    const focusCentre = Math.abs(cf[3]) > 1e-12 ? [-cf[1] / (2 * cf[3]) * hmax, -cf[2] / (2 * cf[3]) * hmax] : null;
    return {
      wl: req.wl, n, h_max_deg: hmax, grid: { nx, ny, x_max: xm, y_max: ym }, fields,
      astigmatism: { c0, c1, c2, nodes_deg: astigNodes, fit_rms_waves: rms(ra, ba, ca) },
      coma: { d0, d1, node_deg: comaNode, fit_rms_waves: rms(rc, bc, cc) },
      focus: { e0: cf[0], tilt: [cf[1], cf[2]], curvature: cf[3], centre_deg: focusCentre, fit_rms_waves: rms(rf, bf, cf) },
    };
  }
  function fieldMap(req) {
    const mode = batchModeOf(req);
    const n = (typeof req.n === 'number' ? req.n : 11), undo = req.undo_flip === undefined ? true : !!req.undo_flip, g = req.grid || null;
    const r2 = JSON.parse(JSON.stringify(req)), kind = srcKind(r2);
    if (kind === 'list') throw new Error('field maps need a collimated beam or a point source');
    r2.source = r2.source || {};
    let pts, z0 = 0, grid = null;
    if (kind === 'point') { const p0 = r2.source.points && r2.source.points.length ? r2.source.points[0] : r2.source.position; if (!p0) throw new Error('point source needs a position'); z0 = p0[2]; }
    if (g) {
      const nx = Math.max(1, Math.trunc(g.nx || 1)), ny = Math.max(1, Math.trunc(g.ny || 1)), xm = g.x_max || 0, ym = g.y_max || 0;
      if (nx * ny > 441) throw new Error('at most 441 field points (21 × 21)');
      const ax = (k, m, mx) => (m === 1 ? 0 : -mx + 2 * mx * k / (m - 1));
      pts = [];
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) pts.push([ax(i, nx, xm), ax(j, ny, ym)]);
      grid = { nx, ny, x_max: xm, y_max: ym };
    } else pts = launches(r2).map((l) => [l.label[0], l.label[1]]);
    if (kind === 'point') r2.source.points = pts.map((p) => [p[0], p[1], z0]); else r2.source.fields = pts;
    const st = inputState(req), si = st ? [abs2(st[0]) + abs2(st[1]), abs2(st[0]) - abs2(st[1]), 2 * mul(st[0], conj(st[1]))[0], 2 * mul(st[0], conj(st[1]))[1]] : [1, 1, 0, 0];
    const pn = Math.sqrt(si[1] * si[1] + si[2] * si[2] + si[3] * si[3]), sh = pn > 0 ? [si[1] / pn, si[2] / pn, si[3] / pn] : [1, 0, 0];
    const half = (n - 1) / 2;
    // every field point is independent: parallel parts (planParts, kind 'fields')
    const job = (fi) => {
      let jp;
      try { jp = jonesPupil(r2, n, fi, req.wl, null, mode); } catch (e) { return { field: pts[fi], error: e.message }; }
      const flip = undo && jp.refl % 2 === 1, sum = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      let rays = 0, launched = 0, ds = 0, dmax = 0, rs = 0, rmax = 0, nr = 0, chief = null;
      for (const p of jp.points) {
        if (p.px * p.px + p.py * p.py <= 1 + 1e-12) launched++;
        if (!p.jones) continue;
        const j = flip ? [p.jones[0], p.jones[1].map((z) => [-z[0], -z[1]])] : p.jones, m = p.comps ? compMueller(p.comps, flip) : jonesToMueller(j), lc = luChipman(m);
        rays++;
        for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) sum[a][b] += m[a][b];
        if (!lc) continue;
        ds += lc.d; dmax = Math.max(dmax, lc.d);
        if (Number.isFinite(lc.ret)) { const r = lc.ret * deg; rs += r; rmax = Math.max(rmax, r); nr++; }
        if (p.i === half && p.j === half) { const ra = Number.isFinite(lc.rvec[0]) ? axisOf(lc.rvec) : [NaN, NaN]; chief = { diattenuation: lc.d, retardance_deg: nn(lc.ret * deg), fast_orient_deg: nn(wrapO(ra[0])), fast_ellip_deg: nn(ra[1]), transmission: m[0][0] }; }
      }
      const o = { field: pts[fi], rays, launched, vignetted: launched ? 1 - rays / launched : 0, transmission: rays ? sum[0][0] / rays : NaN,
        dia_mean: rays ? ds / rays : NaN, dia_max: dmax, ret_mean_deg: nr ? rs / nr : NaN, ret_max_deg: rmax, chief, strehl: jp.strehl, rms_waves: jp.rms_waves, reflections: jp.refl, flip_removed: flip };
      const lc = luChipman(sum);
      if (lc) {
        const j = lcJson(lc);
        for (const k of ['diattenuation', 'd_orient_deg', 'retardance_deg', 'fast_orient_deg', 'fast_ellip_deg', 'linear_retardance_deg', 'linear_axis_deg', 'depolarization_index']) o[k] = j[k];
        // a near-perfect polarizer has no meaningful retarder part
        if (lc.d > 1 - 1e-4) for (const k of ['retardance_deg', 'fast_orient_deg', 'fast_ellip_deg', 'linear_retardance_deg', 'linear_axis_deg']) o[k] = null;
        for (const k of ['d_orient_deg', 'fast_orient_deg', 'linear_axis_deg']) if (o[k] !== null) o[k] = nn(wrapO(o[k]));
        const so = [0, 1, 2, 3].map((a) => sum[a][0] * si[0] + sum[a][1] * si[1] + sum[a][2] * si[2] + sum[a][3] * si[3]);
        o.leak = so[0] > 0 ? nn((so[0] - (sh[0] * so[1] + sh[1] * so[2] + sh[2] * so[3])) / (2 * so[0])) : null;
      }
      o.transmission = nn(o.transmission); o.dia_mean = nn(o.dia_mean); o.ret_mean_deg = nn(o.ret_mean_deg);
      return o;
    };
    const P = parted(req, 'fields', pts.length, job);
    if (P.part) return P.part;
    return { kind, n, wl: req.wl, grid, input_stokes: si, fields: P.all };
  }
  function psfMaps(mpsf, floor, flip, depol) {
    const len = mpsf[0].length, peak = Math.max(0, ...mpsf[0]), dia = [], ret = [], rot = [], dpi = [], sum = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    const sg = (r) => (flip && r >= 2 ? -1 : 1);
    for (let k = 0; k < len; k++) {
      const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      mpsf.forEach((a, e) => { m[e >> 2][e & 3] = sg(e >> 2) * a[k]; sum[e >> 2][e & 3] += sg(e >> 2) * a[k]; });
      const l = m[0][0] > floor * peak ? luChipman(m) : null;
      if (l) { dia.push(l.d); ret.push(nn(l.ret * deg)); rot.push(nn(l.rotation * deg)); dpi.push(l.depolIndex); } else { dia.push(null); ret.push(null); rot.push(null); dpi.push(null); }
    }
    const t = luChipman(sum);
    const o = { diattenuation: dia, retardance_deg: ret, rotation_deg: rot, floor, flip_removed: flip, sum, integrated: t ? lcJson(t) : null };
    if (depol) o.depolarization_index = dpi;
    return o;
  }


  // ───────── depolarizing surfaces: spectral decomposition (mirrors pt_core::depol) ─────────
  const C0 = [0, 0];
  const c4mul = (a, b) => [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => { let s = [0, 0]; for (let k = 0; k < 4; k++) s = add(s, mul(a[i][k], b[k][j])); return s; }));
  const c4adj = (a) => [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => conj(a[j][i])));
  const c4eye = () => [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? [1, 0] : [0, 0])));
  const cnrm = (z) => Math.sqrt(z[0] * z[0] + z[1] * z[1]);
  const cdiv = (z, s) => [z[0] / s, z[1] / s];
  const DA = [[[1, 0], C0, C0, [1, 0]], [[1, 0], C0, C0, [-1, 0]], [C0, [1, 0], [1, 0], C0], [C0, [0, -1], [0, 1], C0]];
  function coherency(M) {
    const ainv = c4adj(DA).map((r) => r.map((z) => mul(z, [0.5, 0])));
    const n = c4mul(c4mul(ainv, M.map((r) => r.map((x) => [x, 0]))), DA), h = [0, 1, 2, 3].map(() => [C0, C0, C0, C0]);
    for (let p = 0; p < 2; p++) for (let q = 0; q < 2; q++) for (let r = 0; r < 2; r++) for (let s = 0; s < 2; s++) h[2 * p + r][2 * q + s] = n[2 * p + q][2 * r + s];
    return h;
  }
  const PAULI = [[[[1, 0], C0], [C0, [1, 0]]], [[[1, 0], C0], [C0, [-1, 0]]], [[C0, [1, 0]], [[1, 0], C0]], [[C0, [0, 1]], [[0, -1], C0]]];
  function coherencyPauli(M) {
    const h = [0, 1, 2, 3].map(() => [C0, C0, C0, C0]);
    for (let k = 0; k < 4; k++) for (let l = 0; l < 4; l++) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c_ = 0; c_ < 2; c_++) for (let d = 0; d < 2; d++)
      h[2 * a + c_][2 * b + d] = add(h[2 * a + c_][2 * b + d], sc(mul(PAULI[k][a][b], conj(PAULI[l][c_][d])), 0.5 * M[k][l]));
    return h;
  }
  function hermitianEig(h0) {
    let a = h0.map((r) => r.map((z) => [z[0], z[1]])), v = c4eye();
    for (let sweep = 0; sweep < 60; sweep++) {
      let off = 0, dia = 0;
      for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) { const t = a[p][q][0] * a[p][q][0] + a[p][q][1] * a[p][q][1]; if (p === q) dia += t; else off += t; }
      if (off <= 1e-30 * Math.max(dia, 1e-300)) break;
      for (let p = 0; p < 3; p++) for (let q = p + 1; q < 4; q++) {
        const apq = a[p][q], m = cnrm(apq);
        if (m < 1e-300) continue;
        const e = cdiv(apq, m), tau = (a[q][q][0] - a[p][p][0]) / (2 * m);
        const t = (tau >= 0 ? 1 : -1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau)), cs = 1 / Math.sqrt(1 + t * t), sn = t * cs;
        const g = c4eye();
        g[p][p] = [cs, 0]; g[q][q] = [cs, 0]; g[p][q] = sc(e, sn); g[q][p] = sc(neg(conj(e)), sn);
        a = c4mul(c4mul(c4adj(g), a), g); v = c4mul(v, g);
      }
    }
    const idx = [0, 1, 2, 3].sort((x, y) => a[y][y][0] - a[x][x][0] || x - y);
    const w = [], vecs = [];
    for (const k of idx) {
      w.push(a[k][k][0]);
      const col = [0, 1, 2, 3].map((r) => v[r][k]), mx = Math.max(...col.map(cnrm));
      let piv = col.findIndex((z) => cnrm(z) >= mx * (1 - 1e-9)); if (piv < 0) piv = 0;
      const ph = cnrm(col[piv]) > 0 ? cdiv(conj(col[piv]), cnrm(col[piv])) : [1, 0];
      vecs.push(col.map((z) => mul(z, ph)));
    }
    return { w, vecs };
  }
  const muellerCache = new Map();
  function depolDecompose(M) {
    const key = JSON.stringify(M);
    if (muellerCache.has(key)) return muellerCache.get(key);
    const h = coherency(M), { w, vecs } = hermitianEig(h), tol = 1e-12 * Math.max(Math.max(w[0], 0), 1e-300), comps = [];
    let filtered = false;
    w.forEach((l, i) => { if (l < -tol) filtered = true; if (l > tol) { const s = Math.sqrt(l), c_ = vecs[i]; comps.push([[sc(c_[0], s), sc(c_[1], s)], [sc(c_[2], s), sc(c_[3], s)]]); } });
    const rec = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (const j of comps) { const mj = jonesToMueller(j); for (let r = 0; r < 4; r++) for (let c_ = 0; c_ < 4; c_++) rec[r][c_] += mj[r][c_]; }
    const d = { h, eigenvalues: w, components: comps, filtered, reconstructed: rec };
    if (muellerCache.size > 64) muellerCache.clear();
    muellerCache.set(key, d);
    return d;
  }
  const dReplaces = (d) => String(d.combine || '').toLowerCase() === 'replace';
  const dGlobal = (d) => String(d.frame || '').toLowerCase() === 'global';
  function dBases(d, h) {
    if (!dGlobal(d)) return [h.bi, h.bo];
    const tb = (k) => { const [x, y] = transverseBasis(k); return { s: x, p: y, k }; };
    return [tb(h.k_in), tb(h.k_out)];
  }
  function dEmbed(bi, bo, j) {
    const oi = [bi.s, bi.p, bi.k], oo = [bo.s, bo.p, bo.k], jh = [[j[0][0], j[0][1], C0], [j[1][0], j[1][1], C0], [C0, C0, [1, 0]]];
    const P = [0, 1, 2].map(() => [C0, C0, C0]);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      const w = jh[a][b];
      if (w[0] * w[0] + w[1] * w[1] === 0) continue;
      for (let r = 0; r < 3; r++) for (let c_ = 0; c_ < 3; c_++) P[r][c_] = add(P[r][c_], sc(w, oo[a][r] * oi[b][c_]));
    }
    return P;
  }
  function depolHits(sys, path) {
    const out = [];
    path.hits.forEach((h, i) => { const d = sys.surfaces[h.surface].depolarizer; if (d) out.push({ hit: i, d, dec: depolDecompose(d.mueller) }); });
    return out;
  }
  function depolComponents(path, dh) {
    let count = 1;
    for (const x of dh) count *= Math.max(x.dec.components.length, 1);
    if (count > 256) throw new Error(count + ' depolarization components on one ray (limit 256): use fewer depolarizing surfaces');
    let out = [{ labels: [], prt: cm3I() }], flux = 1;
    path.hits.forEach((h, hi) => {
      const x = dh.find((q) => q.hit === hi);
      if (!x) { flux *= h.flux; out.forEach((c_) => { c_.prt = cm3mul(h.prt, c_.prt); }); return; }
      const rep = dReplaces(x.d);
      if (!rep) flux *= h.flux;
      const [bi, bo] = dBases(x.d, h), next = [];
      for (const c_ of out) x.dec.components.forEach((j, k) => {
        const P = rep ? dEmbed(bi, bo, j) : cm3mul(dEmbed(bo, bo, j), h.prt);
        next.push({ labels: c_.labels.concat([k]), prt: cm3mul(P, c_.prt) });
      });
      out = next;
    });
    const s = Math.sqrt(Math.max(flux, 0));
    out.forEach((c_) => { c_.prt = c_.prt.map((r) => r.map((z) => mul(z, [s, 0]))); });
    return out;
  }
  function depolChains(sys, path) { const dh = depolHits(sys, path); return dh.length ? { dh, comps: depolComponents(path, dh) } : null; }
  function muellerTotal(comps, ki, ko) {
    const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (const c_ of comps) { const mj = jonesToMueller(pLocal(c_.prt, ki, ko)); for (let r = 0; r < 4; r++) for (let q = 0; q < 4; q++) m[r][q] += mj[r][q]; }
    return m;
  }
  const m4mul = (a, b) => a.map((r) => [0, 1, 2, 3].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j] + r[3] * b[3][j]));
  const m4v = (m, s) => m.map((r) => r[0] * s[0] + r[1] * s[1] + r[2] * s[2] + r[3] * s[3]);
  function muellerCalculus(path, dh, k0) {
    const [x0, y0] = transverseBasis(k0);
    let frame = { s: x0, p: y0, k: k0 }, seg = cm3I(), flux = 1, acc = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
    const proj = (bo, P, bi) => { const e = (a, b) => { const v = cm3v(P, cv(b)); return add(add(sc(v[0], a[0]), sc(v[1], a[1])), sc(v[2], a[2])); }; return [[e(bo.s, bi.s), e(bo.s, bi.p)], [e(bo.p, bi.s), e(bo.p, bi.p)]]; };
    const scl = (j, s) => j.map((r) => r.map((z) => mul(z, [s, 0])));
    path.hits.forEach((h, hi) => {
      const x = dh.find((q) => q.hit === hi);
      if (!x) { seg = cm3mul(h.prt, seg); flux *= h.flux; return; }
      const [bi, bo] = dBases(x.d, h);
      let j;
      if (dReplaces(x.d)) j = proj(bi, seg, frame); else { flux *= h.flux; j = proj(bo, cm3mul(h.prt, seg), frame); }
      acc = m4mul(m4mul(x.d.mueller, jonesToMueller(scl(j, Math.sqrt(Math.max(flux, 0))))), acc);
      seg = cm3I(); flux = 1; frame = bo;
    });
    const ko = path.hits.length ? path.hits[path.hits.length - 1].k_out : k0, [xo, yo] = transverseBasis(ko);
    return m4mul(jonesToMueller(scl(proj({ s: xo, p: yo, k: ko }, seg, frame), Math.sqrt(Math.max(flux, 0)))), acc);
  }
  function phiFromStokes(s, k) {
    const [x, y] = transverseBasis(k), xx = (s[0] + s[1]) / 2, yy = (s[0] - s[1]) / 2, xy = [s[2] / 2, s[3] / 2];
    return [0, 1, 2].map((r) => [0, 1, 2].map((q) => add(add([x[r] * x[q] * xx + y[r] * y[q] * yy, 0], sc(xy, x[r] * y[q])), sc(conj(xy), y[r] * x[q]))));
  }
  function stokesFromPhi(phi, k) {
    const [x, y] = transverseBasis(k), q = (a, b) => { const v = cm3v(phi, cv(b)); return add(add(sc(v[0], a[0]), sc(v[1], a[1])), sc(v[2], a[2])); };
    const xx = q(x, x)[0], yy = q(y, y)[0], xy = q(x, y);
    return [xx + yy, xx - yy, 2 * xy[0], 2 * xy[1]];
  }
  const cm3adj = (a) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => conj(a[j][i])));
  function phiOut(comps, phi) {
    let o = [0, 1, 2].map(() => [C0, C0, C0]);
    for (const c_ of comps) { const t = cm3mul(cm3mul(c_.prt, phi), cm3adj(c_.prt)); o = o.map((r, i) => r.map((z, j) => add(z, t[i][j]))); }
    return o;
  }
  const depolIndexOf = (m) => { const s = m.reduce((t, r) => t + r.reduce((u, x) => u + x * x, 0), 0); return m[0][0] > 0 ? Math.sqrt(Math.max(s - m[0][0] * m[0][0], 0)) / (Math.sqrt(3) * m[0][0]) : NaN; };
  const lcm = (m) => { const l = luChipman(m); return l ? lcJson(l) : null; };
  function inputStokes(req) {
    const pz = req.polarization || {};
    if (pz.stokes) {
      const s = pz.stokes;
      if (!(Array.isArray(s) && s.length === 4) || !(s[0] > 0) || s[1] * s[1] + s[2] * s[2] + s[3] * s[3] > s[0] * s[0] * (1 + 1e-9)) throw new Error('polarization.stokes needs S0 > 0 and S1² + S2² + S3² ≤ S0²');
      return s.slice();
    }
    const st = pz.jones ? jonesState(pz.jones) : null;
    if (!st) return [1, 0, 0, 0];
    const [a, b] = st, ab = mul(a, conj(b));
    return [abs2(a) + abs2(b), abs2(a) - abs2(b), 2 * ab[0], 2 * ab[1]];
  }
  const dopOf = (s) => (s[0] > 0 ? Math.sqrt(s[1] * s[1] + s[2] * s[2] + s[3] * s[3]) / s[0] : NaN);
  const mxAbs = (m) => Math.max(...m.map((r) => Math.max(...r.map(Math.abs))));
  function depolSummary(sys, path, req) {
    const ch = depolChains(sys, path);
    if (!ch) return null;
    const k0 = unit(path.k0), ko = path.hits.length ? path.hits[path.hits.length - 1].k_out : k0, mt = muellerTotal(ch.comps, k0, ko), si = inputStokes(req), so = m4v(mt, si);
    return { surfaces: ch.dh.map((x) => ({ hit: x.hit, surface: path.hits[x.hit].surface, rank: x.dec.components.length, eigenvalues: x.dec.eigenvalues, filtered: x.dec.filtered })),
      n_components: ch.comps.length, mueller_total: mt, depolarization_index: nn(depolIndexOf(mt)), stokes_in: si, stokes_out: so, dop_out: nn(dopOf(so)) };
  }
  function depolarizeCmd(req) {
    const sys = buildSystem(req.prescription), wl = req.wl, ray = singleRay(req, sys), path = trace(prepare(sys, wl), ray.r, ray.k);
    if (!pathOk(path) || !path.hits.length) throw new Error('the ray does not reach the image surface (' + JSON.stringify(path.status) + ')');
    const k0 = unit(ray.k), ko = path.hits[path.hits.length - 1].k_out, dh = depolHits(sys, path), comps = depolComponents(path, dh), sIn = inputStokes(req);
    const mtot = muellerTotal(comps, k0, ko), mcal = muellerCalculus(path, dh, k0), sOut = m4v(mtot, sIn);
    const phiIn = phiFromStokes(sIn, k0), phiO = phiOut(comps, phiIn), sPhi = stokesFromPhi(phiO, ko);
    const tr = Math.max(Math.abs(phiO[0][0][0] + phiO[1][1][0] + phiO[2][2][0]), 1e-300), pk = cm3v(phiO, cv(ko));
    const transv = Math.sqrt(pk.reduce((t, z) => t + abs2(z), 0)) / tr;
    const z = Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => [0, 0]));
    for (const c_ of comps) { const P = c_.prt; for (let r = 0; r < 9; r++) for (let q = 0; q < 9; q++) z[r][q] = add(z[r][q], mul(P[Math.floor(r / 3)][Math.floor(q / 3)], conj(P[r % 3][q % 3]))); }
    let zerr = 0;
    for (let r = 0; r < 9; r++) { let v = [0, 0]; for (let q = 0; q < 9; q++) v = add(v, mul(z[r][q], phiIn[Math.floor(q / 3)][q % 3])); zerr = Math.max(zerr, cnrm(sub(v, phiO[Math.floor(r / 3)][r % 3]))); }
    const scale = Math.max(mxAbs(mcal), 1e-300);
    const diff = (a, b) => mxAbs(a.map((r, i) => r.map((x, j) => x - b[i][j])));
    const depols = dh.map((x) => {
      const h = path.hits[x.hit], pa = coherencyPauli(x.d.mueller);
      let pd = 0; for (let e = 0; e < 16; e++) pd = Math.max(pd, cnrm(sub(pa[e >> 2][e & 3], x.dec.h[e >> 2][e & 3])));
      return { hit: x.hit, surface: h.surface, name: sys.surfaces[h.surface].name, combine: dReplaces(x.d) ? 'replace' : 'after', frame: dGlobal(x.d) ? 'global' : 'sp',
        mueller: x.d.mueller, coherency: x.dec.h, pauli_difference: pd, trace_h: x.dec.h[0][0][0] + x.dec.h[1][1][0] + x.dec.h[2][2][0] + x.dec.h[3][3][0],
        eigenvalues: x.dec.eigenvalues, physical: !x.dec.filtered, filtered: x.dec.filtered, rank: x.dec.components.length, components: x.dec.components,
        component_mueller: x.dec.components.map(jonesToMueller), reconstructed: x.dec.reconstructed, reconstruction_error: diff(x.dec.reconstructed, x.d.mueller), decomposition: lcm(x.dec.reconstructed) };
    });
    const compJson = comps.slice(0, 64).map((c_) => { const j = pLocal(c_.prt, k0, ko), m = jonesToMueller(j); return { labels: c_.labels, prt: c_.prt, jones: j, mueller: m, power: m[0][0] }; });
    return { ray: { r: ray.r, k: k0 }, wl, k_out: ko, depolarizers: depols, n_components: comps.length, components: compJson,
      mueller_total: mtot, mueller_calculus: mcal, max_difference: diff(mtot, mcal) / scale,
      stokes_in: sIn, stokes_out: sOut, stokes_from_phi: sPhi, dop_in: nn(dopOf(sIn)), dop_out: nn(dopOf(sOut)),
      phi_in: phiIn, phi_out: phiO, transversality: transv, z, z_error: zerr, decomposition: lcm(mtot) };
  }

  // ───────── partially correlated depolarizers (mirrors depol.rs / psf.rs coherent modes) ─────────
  const corrMean = (cr) => { const m = cr.mean_jones; return m ? [[[m[0][0][0], m[0][0][1]], [m[0][1][0], m[0][1][1]]], [[m[1][0][0], m[1][0][1]], [m[1][1][0], m[1][1][1]]]] : [[C0, C0], [C0, C0]]; };
  const corrRho = (cr, d) => (!(cr.length_mm > 0) ? (d === 0 ? 1 : 0) : Math.exp(-d * d / (2 * cr.length_mm * cr.length_mm)));
  function fluctuation(M, mean) {
    const h = coherency(M), v = [mean[0][0], mean[0][1], mean[1][0], mean[1][1]];
    const hd = h.map((r, a) => r.map((z, b) => sub(z, mul(v[a], conj(v[b])))));
    const { w, vecs } = hermitianEig(hd), tr = Math.max(Math.abs(h[0][0][0] + h[1][1][0] + h[2][2][0] + h[3][3][0]), 1e-300);
    if (w[3] < -1e-9 * tr) throw new Error('the mean Jones matrix carries more than this Mueller matrix allows (H − vec⟨J⟩vec⟨J⟩† has eigenvalue ' + w[3].toExponential(3) + '); reduce it');
    const tol = 1e-12 * Math.max(w[0], 1e-300), out = [];
    w.forEach((l, i) => { if (l > tol) { const s = Math.sqrt(l), c_ = vecs[i]; out.push([[sc(c_[0], s), sc(c_[1], s)], [sc(c_[2], s), sc(c_[3], s)]]); } });
    return out;
  }
  function pivotedCholesky(n, kern, tol, maxRank) {
    const d = []; for (let i = 0; i < n; i++) d.push(kern(i, i));
    const cols = [];
    for (;;) {
      let tr = 0; for (const x of d) tr += x;
      if (tr <= tol || cols.length >= maxRank) return { cols, res: Math.max(tr, 0) };
      let p = 0; for (let i = 1; i < n; i++) if (d[i] > d[p]) p = i;
      if (!(d[p] > 0)) return { cols, res: Math.max(tr, 0) };
      const piv = Math.sqrt(d[p]), col = new Array(n);
      for (let i = 0; i < n; i++) { let v = kern(i, p); for (const c0 of cols) v -= c0[i] * c0[p]; col[i] = v / piv; }
      for (let i = 0; i < n; i++) { d[i] -= col[i] * col[i]; if (d[i] < 0) d[i] = 0; }
      d[p] = 0;
      cols.push(col);
    }
  }
  function depolChain(path, dh, js) {
    let P = cm3I(), flux = 1, k = 0;
    path.hits.forEach((h, hi) => {
      const x = dh.find((q) => q.hit === hi);
      if (!x) { flux *= h.flux; P = cm3mul(h.prt, P); return; }
      const [bi, bo] = dBases(x.d, h), j = js[k++];
      let Q;
      if (dReplaces(x.d)) Q = dEmbed(bi, bo, j); else { flux *= h.flux; Q = cm3mul(dEmbed(bo, bo, j), h.prt); }
      P = cm3mul(Q, P);
    });
    const s = Math.sqrt(Math.max(flux, 0));
    return P.map((r) => r.map((z) => mul(z, [s, 0])));
  }
  const MAX_MODES = 1536;
  function sitesFor(paths, maxModes) {
    const [p0, d0] = paths[0], seq = d0.map((x) => p0.hits[x.hit].surface);
    for (const [p, d] of paths) { const sq = d.map((x) => p.hits[x.hit].surface); if (sq.join() !== seq.join()) throw new Error('rays meet different depolarizing surfaces: a partially correlated depolarizer needs every ray to cross the same ones'); }
    const n = paths.length, ncorr = Math.max(1, d0.filter((x) => x.d.correlation).length);
    const sharedProd = d0.filter((x) => !x.d.correlation).reduce((t, x) => t * Math.max(x.dec.components.length, 1), 1);
    const budget = Math.max(1, Math.floor(Math.pow(Math.floor(maxModes / Math.max(sharedProd, 1)), 1 / ncorr)));
    return d0.map((x, k) => {
      const surface = seq[k], cr = x.d.correlation;
      if (!cr) return { surface, correlated: false, length: Infinity, options: x.dec.components.map((j) => Array(n).fill(j)), rank: 0, unresolved: 0 };
      if (seq.filter((q) => q === surface).length > 1) throw new Error('surface ' + (surface + 1) + ' carries a partially correlated depolarizer and is met twice by a ray; use shared modes there');
      const mean = corrMean(cr), fl = fluctuation(x.d.mueller, mean), hasMean = flat(mean).some((z) => z[0] * z[0] + z[1] * z[1] > 0);
      const perCol = Math.max(fl.length, 1), maxRank = Math.max(1, Math.floor(Math.max(budget - (hasMean ? 1 : 0), 0) / perCol));
      const pos = paths.map(([p, dd]) => p.hits[dd[k].hit].r);
      const { cols, res } = pivotedCholesky(n, (a, b) => corrRho(cr, norm(vsub(pos[a], pos[b]))), 1e-8 * n, maxRank);
      const options = [];
      if (hasMean) options.push(Array(n).fill(mean));
      for (const col of cols) for (const f of fl) options.push(col.map((v) => f.map((r) => r.map((z) => mul(z, [v, 0])))));
      return { surface, correlated: true, length: cr.length_mm, options, rank: cols.length, unresolved: res / n };
    });
  }
  function correlatedModes(jp) {
    const points = [];
    jp.points.forEach((p, i) => { if (p.dctx) points.push(i); });
    if (!points.length) return null;
    if (points.length !== jp.points.filter((p) => p.jones).length) throw new Error('some pupil rays miss the partially correlated depolarizer: every ray must cross it');
    const sites = sitesFor(points.map((i) => [jp.points[i].dctx.path, jp.points[i].dctx.dh]), MAX_MODES);
    const nModes = sites.reduce((t, s) => t * Math.max(s.options.length, 1), 1);
    if (nModes > 4 * MAX_MODES) throw new Error(nModes + ' coherent modes: too many, use a longer correlation length or fewer depolarizing surfaces');
    return { points, sites, nModes };
  }
  function forEachMode(jp, cm, f) {
    const ns = cm.sites.length;
    if (!ns || cm.sites.some((x) => !x.options.length)) return;
    const last = ns - 1, radix = cm.sites.slice(0, last).map((x) => x.options.length), idx = radix.map(() => 0);
    const basis = [[[[1, 0], C0], [C0, C0]], [[C0, [1, 0]], [C0, C0]], [[C0, C0], [[1, 0], C0]], [[C0, C0], [C0, [1, 0]]]];
    const field = cm.points.map(() => null);
    for (;;) {
      const maps = cm.points.map((pi, q) => {
        const { path, dh, phz } = jp.points[pi].dctx, k0 = unit(path.k0), ko = path.hits[path.hits.length - 1].k_out;
        return basis.map((b) => { const js = cm.sites.slice(0, last).map((x, k) => x.options[idx[k]][q]).concat([b]); return pLocal(depolChain(path, dh, js), k0, ko).map((r) => r.map((z) => mul(z, phz))); });
      });
      for (const opt of cm.sites[last].options) {
        for (let q = 0; q < field.length; q++) {
          const x = opt[q], t = maps[q], w = [x[0][0], x[0][1], x[1][0], x[1][1]];
          field[q] = [0, 1].map((r) => [0, 1].map((c_) => add(add(add(mul(t[0][r][c_], w[0]), mul(t[1][r][c_], w[1])), mul(t[2][r][c_], w[2])), mul(t[3][r][c_], w[3]))));
        }
        f(field);
      }
      let k = 0;
      for (;;) { if (k === idx.length) return; idx[k]++; if (idx[k] < radix[k]) break; idx[k] = 0; k++; }
    }
  }
  function cohToMueller(sm) {
    const k = [0, 1, 2, 3].map(() => [C0, C0, C0, C0]);
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c_ = 0; c_ < 2; c_++) for (let d = 0; d < 2; d++) k[2 * a + b][2 * c_ + d] = sm[2 * a + c_][2 * b + d];
    const ak = [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((q) => { let t = [0, 0]; for (let x = 0; x < 4; x++) t = add(t, mul(DA[r][x], k[x][q])); return t; }));
    return [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((q) => { let t = [0, 0]; for (let x = 0; x < 4; x++) t = add(t, sc(mul(ak[r][x], conj(DA[q][x])), 0.5)); return t[0]; }));
  }
  function coherenceCmd(req) {
    if (!req.ray_b && !req.pupil_b) throw new Error('coherence needs a second ray: ray_b ({r, k}) or pupil_b ([px, py])');
    const sys = buildSystem(req.prescription), wl = req.wl, ra = singleRay(req, sys);
    const rbReq = Object.assign({}, req); delete rbReq.ray; delete rbReq.pupil;
    if (req.ray_b) rbReq.ray = req.ray_b; if (req.pupil_b) rbReq.pupil = req.pupil_b;
    const rb = singleRay(rbReq, sys), prep = prepare(sys, wl), pa = trace(prep, ra.r, ra.k), pb = trace(prep, rb.r, rb.k);
    for (const [p, n] of [[pa, 'first'], [pb, 'second']]) if (!pathOk(p) || !p.hits.length) throw new Error('the ' + n + ' ray does not reach the image surface (' + JSON.stringify(p.status) + ')');
    const dha = depolHits(sys, pa), dhb = depolHits(sys, pb), sites = !dha.length && !dhb.length ? [] : sitesFor([[pa, dha], [pb, dhb]], 4096);
    const s = inputStokes(req), c2 = [[[(s[0] + s[1]) / 2, 0], [s[2] / 2, s[3] / 2]], [[s[2] / 2, -s[3] / 2], [(s[0] - s[1]) / 2, 0]]];
    const ka = unit(ra.k), kb = unit(rb.k), [xa, ya] = transverseBasis(ka), [xb, yb] = transverseBasis(kb), ea = [xa, ya], eb = [xb, yb];
    const phi = (e1, e2) => [0, 1, 2].map((r) => [0, 1, 2].map((q) => { let z = [0, 0]; for (let p = 0; p < 2; p++) for (let t = 0; t < 2; t++) z = add(z, sc(c2[p][t], e1[p][r] * e2[t][q])); return z; }));
    const faa = phi(ea, ea), fab = phi(ea, eb), fbb = phi(eb, eb), trc = (m) => add(add(m[0][0], m[1][1]), m[2][2]);
    const radix = sites.map((x) => x.options.length), idx = radix.map(() => 0);
    let ia = 0, ib = 0, x = [0, 0], nModes = 0;
    for (;;) {
      const jsa = sites.map((st, k) => st.options[idx[k]][0]), jsb = sites.map((st, k) => st.options[idx[k]][1]);
      const qa = depolChain(pa, dha, jsa), qb = depolChain(pb, dhb, jsb);
      ia += trc(cm3mul(cm3mul(qa, faa), cm3adj(qa)))[0]; ib += trc(cm3mul(cm3mul(qb, fbb), cm3adj(qb)))[0]; x = add(x, trc(cm3mul(cm3mul(qa, fab), cm3adj(qb))));
      nModes++;
      let k = 0, done = !radix.length;
      while (!done) { if (k === idx.length) { done = true; break; } idx[k]++; if (idx[k] < radix[k]) break; idx[k] = 0; k++; }
      if (done) break;
    }
    const vis = ia + ib > 0 ? 2 * cnrm(x) / (ia + ib) : NaN, phases = Array.from({ length: 25 }, (_, i) => i * 15);
    const curve = phases.map((ph) => ia + ib + 2 * mul([Math.cos(ph * Math.PI / 180), Math.sin(ph * Math.PI / 180)], conj(x))[0]);
    const opl = (p) => (p.hits.length ? p.hits[p.hits.length - 1].opl_cum : 0);
    const siteJson = dha.map((q, k) => { const dist = norm(vsub(pa.hits[q.hit].r, pb.hits[dhb[k].hit].r)); return { surface: pa.hits[q.hit].surface, correlated: !!q.d.correlation, distance_mm: dist, rho: q.d.correlation ? corrRho(q.d.correlation, dist) : 1, modes: sites[k] ? sites[k].options.length : 0 }; });
    return { ray_a: { r: ra.r, k: ka }, ray_b: { r: rb.r, k: kb }, wl, stokes_in: s, intensity_a: ia, intensity_b: ib, cross: x, visibility: nn(vis), n_modes: nModes, phases_deg: phases, intensity: curve, sites: siteJson, opl_difference_waves: (opl(pa) - opl(pb)) / (wl / 1000) };
  }

  // ───────── lens-design analyses: fans, field curves, Seidel (mirrors analyses.rs) ─────────
  function launcher(req, sys, fi) {
    if (srcKind(req) === 'list') throw new Error('this analysis needs a collimated beam or a point source, not a ray list');
    const ls = launches(req);
    if (!ls[fi]) throw new Error('no such field');
    const stop = aimStop(req), radius = srcRadius(req), aimSys = stop === null ? null : aimingSystem(sys, stop), ext = stop === null ? [radius, radius] : stopExtent(sys, stop, radius);
    const mk = (L) => ({ L, ray: (px, py, wl) => { if (aimSys) { const a = aim(prepare(aimSys, wl), L, [px * ext[0], py * ext[1]]); return launchRay(L, a.x, a.y); } return launchRay(L, px * radius, py * radius); }, with: (L2) => mk(L2) });
    return mk(ls[fi].L);
  }
  function localEnd(sys, path) { const ls = imageSurf(sys); return [m3v(ls.rotT, vsub(path.end.r, ls.origin)), m3v(ls.rotT, path.end.k)]; }
  function fansCmd(req) {
    const n = Math.min(201, Math.max(3, Math.trunc((typeof req.n === 'number' ? req.n : 21)))), sys = buildSystem(req.prescription), wls = wavelengths(req), nf = launches(req).length, nAmb = index(sys.ambient, req.wl)[0];
    const ps = Array.from({ length: n }, (_, i) => -1 + 2 * i / (n - 1)), fields = [];
    for (let fi = 0; fi < nf; fi++) {
      const la = launcher(req, sys, fi), r0 = la.ray(0, 0, req.wl), cp0 = trace(prepare(sys, req.wl), r0.r, r0.k);
      if (!pathOk(cp0)) throw new Error('the chief ray of field ' + (fi + 1) + ' does not reach the image surface');
      const c0 = localEnd(sys, cp0)[0], perWl = [];
      for (const wl of wls) {
        const prep = prepare(sys, wl), jp = jonesPupil(req, 3, fi, wl, null), chief = la.ray(0, 0, wl), cp = trace(prep, chief.r, chief.k);
        const nImg = cp.hits.length ? cp.hits[cp.hits.length - 1].n_out[0] : 1, oplC = totalOpl(la.L, chief.r, cp, nAmb), ttC = sphereT(cp.end.r, cp.end.k, jp.p0, jp.s);
        const fan = (sag) => {
          const ex = [], ey = [], opd = [];
          for (const p of ps) {
            const ray = sag ? la.ray(p, 0, wl) : la.ray(0, p, wl), path = trace(prep, ray.r, ray.k);
            if (pathOk(path)) {
              const r = localEnd(sys, path)[0], tt = sphereT(path.end.r, path.end.k, jp.p0, jp.s);
              ex.push(r[0] - c0[0]); ey.push(r[1] - c0[1]);
              opd.push(nn(((totalOpl(la.L, ray.r, path, nAmb) - nImg * tt) - (oplC - nImg * ttC)) / (wl / 1000)));
            } else { ex.push(null); ey.push(null); opd.push(null); }
          }
          return { ex, ey, opd };
        };
        const cl = localEnd(sys, cp)[0];
        perWl.push({ wl, chief: [cl[0] - c0[0], cl[1] - c0[1]], tangential: fan(false), sagittal: fan(true) });
      }
      fields.push({ field: fi, chief: [c0[0], c0[1]], wavelengths: perWl });
    }
    return { n, p: ps, fields };
  }
  function fieldCurvesCmd(req) {
    if (srcKind(req) !== 'collimated') throw new Error('field curvature and distortion need a collimated source (object at infinity)');
    const sys = buildSystem(req.prescription), src = req.source || {};
    let fl = (src.fields || []).slice(); if (!fl.length) fl = [src.field || req.field || [0, 0]];
    const fmaxSrc = Math.max(0, ...fl.map((f) => Math.hypot(f[0], f[1])));
    const maxField = typeof req.max_field === 'number' ? req.max_field : (fmaxSrc > 0 ? fmaxSrc : 1);
    if (!(maxField > 0 && maxField < 89)) throw new Error('max_field must be between 0 and 89 degrees');
    const steps = Math.min(201, Math.max(2, Math.trunc((typeof req.steps === 'number' ? req.steps : 21)))), d = typeof req.delta === 'number' ? req.delta : 1e-3;
    const la0 = launcher(req, sys, 0), back = la0.L.dir ? la0.L.back : 20, rad = Math.PI / 180;
    const at = (f) => la0.with({ dir: unit([0, Math.tan(f * rad), 1]), back });
    const fields = Array.from({ length: steps }, (_, i) => maxField * i / (steps - 1)), curves = [];
    for (const wl of wavelengths(req)) {
      const prep = prepare(sys, wl), zt = [], zs = [], yc = [];
      for (const f of fields) {
        const la = at(f), tr = (px, py) => { const r = la.ray(px, py, wl), p = trace(prep, r.r, r.k); return pathOk(p) ? localEnd(sys, p) : null; };
        const foc = (a, b, y) => { if (!a || !b) return NaN; const q = y ? 1 : 0, pa = a[0][q], pb = b[0][q], sa = a[1][q] / a[1][2], sb = b[1][q] / b[1][2]; return Math.abs(sa - sb) < 1e-300 ? NaN : -(pa - pb) / (sa - sb); };
        zt.push(nn(foc(tr(0, d), tr(0, -d), true))); zs.push(nn(foc(tr(d, 0), tr(-d, 0), false)));
        const c = tr(0, 0); yc.push(c ? c[0][1] : NaN);
      }
      const f0 = maxField * 1e-4, la = at(f0), r = la.ray(0, 0, wl), p = trace(prep, r.r, r.k), y0 = pathOk(p) ? localEnd(sys, p)[0][1] : NaN, scale = y0 / Math.tan(f0 * rad);
      const dist = fields.map((f, i) => (f === 0 ? 0 : nn(100 * (yc[i] - scale * Math.tan(f * rad)) / (scale * Math.tan(f * rad)))));
      curves.push({ wl, tangential: zt, sagittal: zs, chief_height: yc.map(nn), distortion_percent: dist, paraxial_scale: nn(scale) });
    }
    return { fields, max_field: maxField, curves };
  }
  function seidelCmd(req) {
    const p = req.prescription, wl = req.wl, wls = wavelengths(req), rows = p.rows.map((r, i) => [i, r]).filter(([, r]) => !r.nonsequential);
    for (const [i, r] of rows) {
      if ((r.tilt || []).some((x) => x) || (r.decenter || []).some((x) => x) || r.global) throw new Error('Seidel sums need a coaxial system: row ' + (i + 1) + ' is tilted, decentered or placed globally');
      if ((r.kind || 'standard').toLowerCase() !== 'standard') throw new Error('Seidel sums support standard (conic / even asphere) surfaces only; row ' + (i + 1) + ' is not');
      if (r.grin) throw new Error('Seidel sums need homogeneous media: row ' + (i + 1) + ' has a gradient index; use real-ray fans and spots');
    }
    if (rows.length < 2) throw new Error('Seidel sums need at least one surface before the image');
    const ns = rows.length - 1;
    const idxAfter = (w) => { let sign = 1, cur = index(p.ambient, w)[0]; return rows.map(([, r]) => { if (r.mirror) sign = -sign; else cur = index(r.material, w)[0]; return sign * cur; }); };
    const n0 = index(p.ambient, wl)[0], na = idxAfter(wl), wmin = Math.min(...wls), wmax = Math.max(...wls), nlo = idxAfter(wmin), nhi = idxAfter(wmax);
    const curv = rows.map(([, r]) => (r.radius ? 1 / r.radius : 0));
    const tr = (y0, u0) => { let y = y0, u = u0, n = n0; const out = []; for (let j = 0; j < ns; j++) { const np = na[j], up = (n * u - y * curv[j] * (np - n)) / np; out.push([y, u, up]); y += (rows[j][1].thickness || 0) * up; u = up; n = np; } return out; };
    const kind = srcKind(req), src = req.source || {};
    let finite = false, z0 = 0;
    if (kind === 'point') { const pt = (src.points && src.points[0]) || src.position; if (!pt) throw new Error('point source needs a position'); finite = true; z0 = pt[2]; }
    else if (kind !== 'collimated') throw new Error('Seidel sums need a collimated beam or a point source');
    const stop = Number.isInteger(p.stop) && p.stop < ns ? p.stop : 0, sys = buildSystem(p), aims = src.aim === 'stop';
    let ym, um;
    { const y1 = 1, u1 = finite ? 1 / (-z0) : 0, t0 = tr(y1, u1);
      if (aims && Number.isInteger(p.stop)) { const ay = stopExtent(sys, stop, srcRadius(req))[1], k = ay / t0[stop][0]; ym = y1 * k; um = u1 * k; } else { const r = srcRadius(req); ym = r; um = u1 * r; } }
    let fl = (src.fields || []).slice(); if (!fl.length) fl = [src.field || req.field || [0, 0]];
    let yb, ub;
    if (finite) {
      const pts = src.points && src.points.length ? src.points : (src.position ? [src.position] : []), h = Math.max(0, ...pts.map((q) => Math.hypot(q[0], q[1])));
      const a = tr(h, 0)[stop][0], b = tr(-z0, 1)[stop][0], u = Math.abs(b) > 1e-300 ? -a / b : 0; yb = h + u * (-z0); ub = u;
    } else {
      const th = Math.max(0, ...fl.map((f) => Math.hypot(f[0], f[1]))) * Math.PI / 180; ub = Math.tan(th);
      const a = tr(0, ub)[stop][0], b = tr(1, 0)[stop][0]; yb = Math.abs(b) > 1e-300 ? -a / b : 0;
    }
    const mr = tr(ym, um), cr = tr(yb, ub), lag = n0 * (ub * ym - um * yb), per = [], tot = [0, 0, 0, 0, 0, 0, 0];
    let n = n0, nl = index(p.ambient, wmin)[0], nh = index(p.ambient, wmax)[0];
    for (let j = 0; j < ns; j++) {
      const [y, u, up] = mr[j], [ybj, ubar] = cr[j], c = curv[j], np = na[j], a = n * (u + y * c), ab = n * (ubar + ybj * c), duo = up / np - u / n;
      let s1 = -a * a * y * duo, s2 = -a * ab * y * duo, s3 = -ab * ab * y * duo, s5;
      const s4 = -lag * lag * c * (1 / np - 1 / n);
      s5 = Math.abs(a) > 1e-300 ? ab / a * (s3 + s4) : 0;
      const r = rows[j][1], b4 = (r.conic || 0) * c * c * c / 8 + ((r.asphere || [])[0] || 0);
      if (b4 !== 0 && y !== 0) { const d1 = 8 * b4 * Math.pow(y, 4) * (np - n), q = ybj / y; s1 += d1; s2 += d1 * q; s3 += d1 * q * q; s5 += d1 * q * q * q; }
      const dn = nl - nh, dnp = nlo[j] - nhi[j], dd = n !== 0 && np !== 0 ? dnp / np - dn / n : 0, c1 = a * y * dd, c2 = ab * y * dd, v = [s1, s2, s3, s4, s5, c1, c2];
      for (let k = 0; k < 7; k++) tot[k] += v[k];
      per.push({ row: rows[j][0], name: r.name || '', S1: s1, S2: s2, S3: s3, S4: s4, S5: s5, CL: c1, CT: c2, y, u_out: up, ybar: ybj, ubar_out: cr[j][2] });
      n = np; nl = nlo[j]; nh = nhi[j];
    }
    const lam = wl / 1000, npk = na[ns - 1], upk = mr[ns - 1][2], tsc = Math.abs(npk * upk) > 1e-300 ? 1 / (2 * npk * upk) : NaN;
    return { surfaces: per, total: { S1: tot[0], S2: tot[1], S3: tot[2], S4: tot[3], S5: tot[4], CL: tot[5], CT: tot[6] },
      wavefront_waves: { W040: tot[0] / 8 / lam, W131: tot[1] / 2 / lam, W222: tot[2] / 2 / lam, W220: tot[3] / 4 / lam, W311: tot[4] / 2 / lam, W020: tot[5] / 2 / lam, W111: tot[6] / lam },
      transverse_mm: { spherical: tot[0] * tsc, coma_sagittal: tot[1] * tsc, coma_tangential: 3 * tot[1] * tsc, astigmatism: 2 * tot[2] * tsc, petzval: tot[3] * tsc, distortion: tot[4] * tsc, axial_color: 2 * tot[5] * tsc, lateral_color: 2 * tot[6] * tsc },
      longitudinal_mm: { sagittal_focus: -(tot[2] + tot[3]) * tsc / upk, tangential_focus: -(3 * tot[2] + tot[3]) * tsc / upk, petzval_focus: -tot[3] * tsc / upk, axial_color: -2 * tot[5] * tsc / upk },
      distortion_percent: lag !== 0 ? -100 * tot[4] / (2 * lag) : 0,
      lagrange: lag, marginal: { y: ym, u: um }, chief: { y: yb, u: ub }, stop, final_nu: npk * upk, wavelengths: [wmin, wmax] };
  }

  // ───────── MTF, through-focus MTF, encircled energy (mirrors analyses.rs) ─────────
  // the pupil's Jones elements (one set per depolarizer component), each n × n; the PSF only when asked for
  function monoPupil(jp, m, flatPh) {
    const n = jp.n, valid = Math.max(1, jp.points.filter((p) => p.jones).length);
    const hasC = jp.points.some((p) => p.comps), sets = [];
    for (const p of jp.points) {
      if (!p.jones) continue;
      const list = hasC ? (p.comps ? p.comps.map((x) => x[1]) : [p.jones]) : [p.jones];
      while (sets.length < list.length) sets.push([[0, 1, 2, 3].map(() => new Float64Array(n * n)), [0, 1, 2, 3].map(() => new Float64Array(n * n))]);
      const idx = p.j * n + p.i;
      list.forEach((j0, k) => {
        const ph = [Math.cos(-2 * Math.PI * p.opd), Math.sin(-2 * Math.PI * p.opd)], j = flatPh ? j0.map((r) => r.map((z) => mul(z, ph))) : j0;
        flat(j).forEach((z, e) => { sets[k][0][e][idx] = z[0]; sets[k][1][e][idx] = z[1]; });
      });
    }
    let ts = 0;
    for (const p of jp.points) { if (p.comps) ts += p.comps.reduce((t, x) => t + meanIntensity(x[1]), 0); else if (p.jones) ts += meanIntensity(p.jones); }
    const dp = 2 / (n - 1), lam = jp.wl / 1000;
    return { n, m, sets, valid, dx: lam / (jp.n_img * m * Math.abs(jp.s_alpha) * dp), dy: lam / (jp.n_img * m * Math.abs(jp.s_beta) * dp), t: ts / valid };
  }
  // unpolarized PSF (FFT order, m × m)
  function monoPsf(mo) {
    const { n, m, valid } = mo, half = (n - 1) / 2, mm = m * m, out = new Float64Array(mm);
    for (const [pr, pi] of mo.sets) for (let e = 0; e < 4; e++) {
      const re = new Float64Array(mm), im = new Float64Array(mm);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = mod(j - half, m) * m + mod(i - half, m); re[q] = pr[e][j * n + i]; im[q] = pi[e][j * n + i]; }
      fft2(re, im, m, 1);
      for (let k = 0; k < mm; k++) { const a = re[k] / valid, b = im[k] / valid; out[k] += 0.5 * (a * a + b * b); }
    }
    return out;
  }
  function otmFull(psf, m) { const re = Float64Array.from(psf), im = new Float64Array(m * m); fft2(re, im, m, -1); return [re, im]; }
  // OTM along ν_x and ν_y at the bins up to frequency nu, normalized to 1 at zero: the overlap of the pupil with
  // itself shifted by k samples, which is the PSF's transform (Wiener–Khinchin; m ≥ 2n, so nothing wraps)
  function otmAxes(mo, nu) {
    const { n, m, sets } = mo;
    let d = 0;
    for (const [re, im] of sets) for (let e = 0; e < 4; e++) for (let q = 0; q < n * n; q++) d += re[e][q] * re[e][q] + im[e][q] * im[e][q];
    const axis = (step, stride, along) => {
      const len = Math.min(m / 2, Math.floor(nu / step) + 3), v = [];
      for (let k = 0; k < len; k++) {
        let a = 0, b = 0;
        if (k < n) for (const [re, im] of sets) for (let e = 0; e < 4; e++) {
          const R = re[e], I = im[e];
          for (let row = 0; row < n; row++) for (let i = 0; i + k < n; i++) {
            const q = along ? row * n + i : i * n + row, w = q + k * stride;
            a += R[w] * R[q] + I[w] * I[q]; b += I[w] * R[q] - R[w] * I[q];
          }
        }
        v.push([a / d, b / d]);
      }
      return v;
    };
    return [axis(1 / (m * mo.dx), 1, true), axis(1 / (m * mo.dy), n, false)];
  }
  function interpC(v, step, nu) { const f = nu / step, i = Math.floor(f); if (i + 1 >= v.length) return [0, 0]; const t = f - i; return add(sc(v[i], 1 - t), sc(v[i + 1], t)); }
  function besselJ1(x) {
    const ax = Math.abs(x);
    if (ax < 8) {
      const y = x * x;
      const a1 = x * (72362614232.0 + y * (-7895059235.0 + y * (242396853.1 + y * (-2972611.439 + y * (15704.48260 + y * (-30.16036606))))));
      const a2 = 144725228442.0 + y * (2300535178.0 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y))));
      return a1 / a2;
    }
    const z = 8 / ax, y = z * z, xx = ax - 2.356194491;
    const a1 = 1.0 + y * (0.183105e-2 + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * (-0.240337019e-6))));
    const a2 = 0.04687499995 + y * (-0.2002690873e-3 + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)));
    const ans = Math.sqrt(2 / Math.PI / ax) * (Math.cos(xx) * a1 - z * Math.sin(xx) * a2);
    return x < 0 ? -ans : ans;
  }
  function mtfCmd(req) {
    const mode = batchModeOf(req);
    // n is rounded up to odd and m up to a power of two of at least 2n, so any sizes work; the sizes used are returned
    const fi = req.field_index || 0, n = Math.max(3, (typeof req.n === 'number' ? Math.round(req.n) : 33) | 1);
    let m = 1; const mReq = Math.max(typeof req.m === 'number' ? req.m : 128, 2 * n); while (m < mReq) m *= 2;
    const wls = wavelengths(req), weights = Array.isArray(req.weights) && req.weights.length === wls.length ? req.weights.map((x) => Math.max(typeof x === 'number' ? x : 1, 0)) : wls.map(() => 1);
    const base = jonesPupil(req, n, fi, req.wl, null, mode), refpt = [base.p0, base.s];
    const monos = wls.map((wl, i) => { const jp = wl === req.wl ? base : jonesPupil(req, n, fi, wl, refpt, mode); return { wl, w: weights[i], a: monoPupil(jp, m, false), b: monoPupil(jp, m, true), jp }; });
    const na = base.n_img * Math.max(Math.abs(base.s_alpha), Math.abs(base.s_beta)), lamMin = Math.min(...wls) / 1000, cutoff = 2 * na / lamMin;
    const nuMax = typeof req.nu_max === 'number' && req.nu_max > 0 ? req.nu_max : cutoff, steps = Math.min(2000, Math.max(2, Math.trunc((typeof req.nu_steps === 'number' ? req.nu_steps : 100))));
    const nus = Array.from({ length: steps + 1 }, (_, k) => nuMax * k / steps);
    const poly = (pick) => {
      const sx = nus.map(() => [0, 0]), sy = nus.map(() => [0, 0]); let wsum = 0;
      for (const mo of monos) {
        const p = pick(mo), w = mo.w * p.t, [ox, oy] = otmAxes(p, nuMax), stx = 1 / (m * p.dx), sty = 1 / (m * p.dy);
        nus.forEach((nu, k) => { sx[k] = add(sx[k], sc(interpC(ox, stx, nu), w)); sy[k] = add(sy[k], sc(interpC(oy, sty, nu), w)); });
        wsum += w;
      }
      const f = (v) => v.map((z) => (wsum > 0 ? Math.hypot(z[0], z[1]) / wsum : 0));
      return [f(sx), f(sy)];
    };
    const [ms, mt] = poly((x) => x.a), [rs, rt] = poly((x) => x.b);
    const out = { field_index: fi, nu: nus, tangential: mt, sagittal: ms, reference_tangential: rt, reference_sagittal: rs, cutoff, na, n, m,
      wavelengths: monos.map((x) => ({ wl: x.wl, weight: x.w, transmission: x.a.t, dx_um: x.a.dx * 1000, rms_waves: x.jp.rms_waves })) };
    if (req.through_focus) {
      const tf = req.through_focus, range = typeof tf.range_mm === 'number' ? tf.range_mm : 0.05, ts_ = Math.min(101, Math.max(2, Math.trunc(tf.steps === undefined ? 11 : tf.steps))), nu0 = typeof tf.nu === 'number' ? tf.nu : cutoff / 4;
      const dzs = Array.from({ length: ts_ }, (_, k) => -range + 2 * range * k / (ts_ - 1)), tt = [], tsg = [];
      for (const dz of dzs) {
        const rp = [vadd(base.p0, vsc(base.kc, dz)), base.s - dz];
        let sx = [0, 0], sy = [0, 0], wsum = 0;
        wls.forEach((wl, i) => {
          const mo = monoPupil(reref(monos[i].jp, rp[0], rp[1]), m, false), [ox, oy] = otmAxes(mo, nu0), ww = weights[i] * mo.t;
          sx = add(sx, sc(interpC(ox, 1 / (m * mo.dx), nu0), ww)); sy = add(sy, sc(interpC(oy, 1 / (m * mo.dy), nu0), ww)); wsum += ww;
        });
        tsg.push(wsum > 0 ? Math.hypot(sx[0], sx[1]) / wsum : 0); tt.push(wsum > 0 ? Math.hypot(sy[0], sy[1]) / wsum : 0);
      }
      out.through_focus = { dz: dzs, nu: nu0, tangential: tt, sagittal: tsg };
    }
    if (req.encircled === false) return out; // the MTF alone: the encircled energy traces 41 × 41 more rays per wavelength
    const sys = buildSystem(req.prescription), la = launcher(req, sys, fi), ls = imageSurf(sys), c0 = m3v(ls.rotT, vsub(base.p0, ls.origin)), pts = [], ng = 41;
    wls.forEach((wl, i) => {
      const prep = prepare(sys, wl);
      for (let j = 0; j < ng; j++) for (let q = 0; q < ng; q++) {
        const px = -1 + 2 * q / (ng - 1), py = -1 + 2 * j / (ng - 1);
        if (px * px + py * py > 1 + 1e-12) continue;
        const r = la.ray(px, py, wl), path = trace(prep, r.r, r.k);
        if (pathOk(path)) { const l = vsub(m3v(ls.rotT, vsub(path.end.r, ls.origin)), c0); pts.push([Math.hypot(l[0], l[1]), weights[i] * pathT(path)]); }
      }
    });
    const r98 = (() => { const v = pts.slice().sort((a, b) => a[0] - b[0]), tot = v.reduce((t, x) => t + x[1], 0); let acc = 0, r = 0; for (const [d, w] of v) { acc += w; r = d; if (acc >= 0.98 * tot) break; } return r; })();
    const lamMax = Math.max(...wls) / 1000, airy = 0.61 * lamMax / Math.max(na, 1e-12), rMax = typeof req.ee_radius_mm === 'number' && req.ee_radius_mm > 0 ? req.ee_radius_mm : Math.max(5 * airy, 1.25 * r98);
    const rr = Array.from({ length: 61 }, (_, k) => rMax * k / 60);
    const eeOf = (pick) => {
      const acc = rr.map(() => 0); let wsum = 0;
      for (const mo of monos) {
        const p = pick(mo), w = mo.w * p.t, [re] = otmFull(monoPsf(p), m), d = re[0];
        if (!(d > 0)) continue;
        const dnx = 1 / (m * p.dx), dny = 1 / (m * p.dy), lim = 1.05 * 2 * na / (mo.wl / 1000), terms = [];
        for (let v = 0; v < m; v++) { const fy = (v < m / 2 ? v : v - m) * dny; for (let u = 0; u < m; u++) { const fx = (u < m / 2 ? u : u - m) * dnx, rho = Math.hypot(fx, fy); if (rho <= lim) terms.push([rho, re[v * m + u] / d]); } }
        rr.forEach((r, k) => { let s = 0; for (const [rho, o] of terms) s += o * (rho === 0 ? Math.PI * r * r : r * besselJ1(2 * Math.PI * r * rho) / rho); acc[k] += w * Math.min(1, Math.max(0, s * dnx * dny)); });
        wsum += w;
      }
      return acc.map((x) => (wsum > 0 ? x / wsum : 0));
    };
    const ee = eeOf((x) => x.a), eeRef = eeOf((x) => x.b);
    const gtot = pts.reduce((t, x) => t + x[1], 0), geo = rr.map((r) => (gtot > 0 ? pts.filter((x) => x[0] <= r * (1 + 1e-9)).reduce((t, x) => t + x[1], 0) / gtot : 0));
    out.encircled = { r_mm: rr, diffraction: ee, reference: eeRef, geometric: geo, airy_radius_mm: airy };
    return out;
  }

  // ───────── Zemax .zmx import (mirrors zmx.rs) ─────────
  const ZCAT = ['AIR', 'N-BK7', 'N-SF11', 'N-SK16', 'N-F2', 'SIO2', 'MGF2', 'AL2O3', 'CALCITE-O', 'CALCITE-E', 'QUARTZ-O', 'QUARTZ-E'];
  function zGlass(name, nd, vd, warn, lib) {
    const hit = (lib || []).find((g) => String(g.name).toUpperCase() === name.toUpperCase());
    if (hit) return hit.material;
    const up = name.toUpperCase(), alias = { F_SILICA: 'SIO2', SILICA: 'SIO2', FUSED_SILICA: 'SIO2', SILICA_SPECIAL: 'SIO2', SAPPHIRE: 'AL2O3' }[up] || up;
    if (ZCAT.includes(alias)) return { Catalog: { name: alias } };
    const fg = riidbFindGlass(name, nd);
    if (fg) { warn.push('glass ' + name + ': from the refractiveindex.info database (' + fg[1] + ', ' + fg[0] + ')'); return { RiiDb: { page: fg[0] } }; }
    if (nd > 1 && vd > 0) {
      const ld = 0.5875618, lf = 0.4861327, lc = 0.6562725, b = (nd - 1) / vd / (1 / (lf * lf) - 1 / (lc * lc));
      warn.push('glass ' + name + ': not in the built-in catalog, modeled from n_d = ' + nd + ' and V_d = ' + vd);
      return { Cauchy: { a: nd - b / (ld * ld), b, c: 0 } };
    }
    if (nd > 1 && vd === 0) { warn.push('glass ' + name + ': not in the built-in catalog and V_d = 0: a constant index n = ' + nd); return { Constant: { n: nd, k: 0 } }; }
    warn.push('glass ' + name + ': no catalog entry and no n_d/V_d on the GLAS line; using n = 1.5');
    return { Constant: { n: 1.5, k: 0 } };
  }
  // Zemax coating file (mirrors zmx.rs parse_coating_file)
  function zParseCoatingFile(text, refWl, warn) {
    const pnum = (t) => (t !== undefined && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : null);
    const mates = [], coats = [], skipped = []; let st = '';
    for (const line of text.split('\n')) {
      const l = line.trim();
      if (!l || l[0] === '!' || l[0] === '#') continue;
      const tok = l.split(/\s+/), kw = tok[0].toUpperCase();
      if (kw === 'MATE') { mates.push({ name: tok[1] || '', rows: [] }); st = 'm'; }
      else if (kw === 'COAT') { coats.push({ name: tok[1] || '', layers: [] }); st = 'c'; }
      else if (['IDEA', 'IDEAL', 'IDE2', 'IDEAL2', 'TAPR', 'TABL', 'TABLE', 'ENCO'].includes(kw)) { if (!skipped.includes(kw)) skipped.push(kw); st = 's'; }
      else if (st === 'm') { const v = tok.map(pnum).filter((x) => x !== null); if (v.length >= 2 && tok.length === v.length) mates[mates.length - 1].rows.push([v[0], v[1], Math.abs(v.length > 2 ? v[2] : 0)]); }
      else if (st === 'c') {
        const t = pnum(tok[1]);
        if (t !== null) {
          const ab = pnum(tok[2]), lo = pnum(tok[3]);
          if ((lo === null ? 0 : lo) !== 0) warn.push('coating file: coating ' + coats[coats.length - 1].name + ': a layer loop is not read');
          coats[coats.length - 1].layers.push([tok[0], t, (ab === null ? 0 : ab) !== 0]);
        } else warn.push('coating file: line "' + l + '" is not a layer (material thickness)');
      }
    }
    for (const k of skipped) warn.push('coating file: ' + k + ' blocks are not read');
    const out = [];
    coat: for (const c of coats) {
      const items = [];
      for (const [m, t, ab] of c.layers) {
        const x = mates.find((q) => q.name.toUpperCase() === m.toUpperCase());
        let mat;
        if (x && x.rows.length) { const r = x.rows.slice().sort((a, b) => a[0] - b[0]); mat = { Rii: { name: x.name, data: [{ Table: { wl: r.map((q) => q[0]), n: r.map((q) => q[1]), k: r.map((q) => q[2]) } }] } }; }
        else if (CATALOG[m.toUpperCase()]) mat = { Catalog: { name: m } };
        else { warn.push('coating file: coating ' + c.name + ': material ' + m + ' is not defined; the coating was left out'); continue coat; }
        items.push({ Layer: { medium: { Iso: mat }, thickness: ab ? { Nm: t * 1000 } : { Waves: { waves: t, at_um: refWl } }, label: m } });
      }
      out.push([c.name, { name: c.name, items }]);
    }
    return out;
  }
  function importZmx(req) {
    if (typeof req.text !== 'string') throw new Error("import_zmx needs the file contents in 'text'");
    const warn = [], surfs = [], num = (s) => { const v = Number(String(s).trim()); return s === undefined || String(s).trim() === '' || !Number.isFinite(v) ? NaN : v; };
    let name = '', unit = 1, enpd = null, wavm = [], wavl = [], pwav = 1, ftyp = 0, nfld = 0, nwav = 0, xfln = [], yfln = [], fwgn = [], mnum = 1;
    const vig = [];
    for (const raw of req.text.split(/\r?\n/)) {
      const parts = raw.trim().split(/\s+/).filter((x) => x !== '');
      if (!parts.length) continue;
      const key = parts[0], rest = parts.slice(1), arg = (i) => (rest[i] === undefined ? NaN : num(rest[i]));
      if (key === 'NAME') name = rest.join(' ');
      else if (key === 'UNIT') { const u = (rest[0] || '').toUpperCase(); unit = u === 'CM' ? 10 : u === 'IN' ? 25.4 : u === 'METER' || u === 'M' ? 1000 : 1; }
      else if (key === 'ENPD') enpd = arg(0);
      else if (key === 'WAVM') { if (rest.length >= 2) wavm.push([Math.trunc(arg(0)), arg(1), arg(2)]); }
      else if (key === 'WAVL') wavl = rest.map(num).filter((x) => x > 0);
      else if (key === 'PWAV') pwav = Math.trunc(Math.max(arg(0), 1));
      else if (key === 'FTYP') { ftyp = Math.trunc(arg(0)); if (rest.length >= 3) nfld = Math.trunc(Math.max(arg(2), 0)) || 0; if (rest.length >= 4) nwav = Math.trunc(Math.max(arg(3), 0)) || 0; }
      else if (key === 'XFLN') xfln = rest.map(num);
      else if (key === 'YFLN') yfln = rest.map(num);
      else if (key === 'FWGN' || key === 'FWGT') fwgn = rest.map(num);
      else if (['VDXN', 'VDYN', 'VCXN', 'VCYN', 'VANN'].includes(key)) { if (rest.slice(0, nfld > 0 ? nfld : rest.length).some((s) => Math.abs(num(s)) > 0)) vig.push(key); }
      else if (key === 'SURF') surfs.push({ kind: 'STANDARD', curv: 0, disz: 0, coni: 0, parm: [0, 0, 0, 0, 0, 0, 0, 0, 0], diam: null, stop: false, comm: '', glas: null, xdat: [], coat: null, ap: null });
      else if (key === 'MNUM') { const v = Math.max(arg(0), 1); mnum = Number.isFinite(v) ? Math.trunc(v) : 1; }
      else if (surfs.length) {
        const s = surfs[surfs.length - 1];
        if (key === 'TYPE') s.kind = (rest[0] || '').toUpperCase();
        else if (key === 'CURV') s.curv = arg(0);
        else if (key === 'DISZ') s.disz = (rest[0] || '').toUpperCase().startsWith('INF') ? Infinity : arg(0);
        else if (key === 'CONI') s.coni = arg(0);
        else if (key === 'PARM') { const i = Math.trunc(arg(0)); if (i >= 0 && i <= 8 && rest[0] !== undefined && rest[0] !== '') s.parm[i] = arg(1); }
        else if ((key === 'SQAP' || key === 'ELAP') && rest.length >= 2) s.ap = [arg(0), arg(1), key === 'ELAP'];
        else if (key === 'XDAT') { const i = Math.trunc(arg(0)); if (i >= 1 && i <= 400) { while (s.xdat.length <= i) s.xdat.push(0); s.xdat[i] = arg(1); } }
        else if (key === 'DIAM') s.diam = arg(0);
        else if (key === 'STOP') s.stop = true;
        else if (key === 'COMM') s.comm = rest.join(' ');
        else if (key === 'GLAS') s.glas = rest.length ? [rest[0], arg(3), arg(4)] : null;
        else if (key === 'COAT') s.coat = rest.length ? rest[0] : null;
      }
    }
    if (surfs.length < 2) throw new Error('no surfaces found: is this a Zemax sequential .zmx file (text)?');
    const obj = surfs.shift(), rows = [], ns = surfs.length, gnames = [], coatAt = [];
    const libG = Array.isArray(req.glasses) ? req.glasses.filter((g) => g && typeof g.name === 'string' && g.material) : [];
    // a glass on the object surface: the medium around the lens
    const ambient = obj.glas && obj.glas[0].toUpperCase() !== 'MIRROR' ? zGlass(obj.glas[0], obj.glas[1], obj.glas[2], warn, libG) : null;
    let stop = null, medium = ambient || { Constant: { n: 1, k: 0 } }, curName = null;
    surfs.forEach((s, i) => {
      const last = i + 1 === ns;
      const row = { name: s.comm || 'S' + (i + 1), radius: null, thickness: last || !Number.isFinite(s.disz) ? 0 : s.disz * unit, material: medium, semi_diameter: s.diam > 0 ? s.diam * unit : null };
      if (s.kind === 'COORDBRK') {
        row.decenter = [s.parm[1] * unit, s.parm[2] * unit]; row.tilt = [s.parm[3], s.parm[4], s.parm[5]]; row.follow = 'Tilt'; row.semi_diameter = null;
        if (s.parm[6] !== 0) warn.push('surface ' + (i + 1) + ': coordinate break with order flag ' + s.parm[6] + '; imported as decenter then tilt');
        rows.push(row); gnames.push(curName); return;
      }
      const ff = s.kind === 'FZERNSAG' || s.kind === 'SZERNSAG' || s.kind === 'XPOLYNOM';
      if (!ff && s.kind !== 'STANDARD' && s.kind !== 'EVENASPH' && s.kind !== 'BINARY_2' && s.kind !== 'DGRATING') warn.push('surface ' + (i + 1) + ': type ' + s.kind + ' is not supported; imported as a standard surface');
      if (s.curv !== 0 && Number.isFinite(s.curv)) row.radius = unit / s.curv;
      row.conic = s.coni;
      if (s.kind === 'EVENASPH' || s.kind === 'BINARY_2') {
        if (s.parm[1] !== 0) warn.push('surface ' + (i + 1) + ': the r² aspheric term (' + s.parm[1] + ') is not supported and was ignored');
        const a = []; for (let k = 2; k <= 8; k++) a.push(s.parm[k] / Math.pow(unit, 2 * k - 1));
        while (a.length && a[a.length - 1] === 0) a.pop();
        row.asphere = a;
      }
      if (s.kind === 'BINARY_2') {
        const x = (k) => (s.xdat[k] === undefined ? 0 : s.xdat[k]);
        const nterm = Math.min(Math.trunc(Math.max(x(1), 0)), Math.max(s.xdat.length - 3, 0)), rn = x(2) * unit, order = s.parm[0] !== 0 ? Math.round(s.parm[0]) : 1;
        if (rn > 0 && nterm > 0) { const coeffs = []; for (let t = 0; t < nterm; t++) coeffs.push(x(3 + t)); row.grating = { model: 'ideal', period_um: 1, order, phase: { kind: 'radial', coeffs, norm_radius: rn, efficiency: 'ideal' } }; }
        else warn.push('surface ' + (i + 1) + ': BINARY_2 without phase terms; imported as an even asphere');
      }
      if (s.kind === 'DGRATING') {
        const lpu = s.parm[1];
        if (lpu !== 0 && Number.isFinite(lpu)) { const order = Math.round(s.parm[2]); row.grating = { model: 'ideal', period_um: 1 / Math.abs(lpu), order: lpu < 0 ? -order : order, angle_deg: 90 }; }
      }
      if (s.ap && s.ap[0] > 0 && s.ap[1] > 0) row.aperture = s.ap[2] ? { Elliptical: { half_x: s.ap[0] * unit, half_y: s.ap[1] * unit } } : { Rectangular: { half_x: s.ap[0] * unit, half_y: s.ap[1] * unit } };
      if (ff) {
        const x = (k) => (s.xdat[k] === undefined ? 0 : s.xdat[k]);
        const nterm = Math.min(Math.trunc(Math.max(x(1), 0)), Math.max(s.xdat.length - 3, 0)), rn = x(2) * unit;
        if ([1, 2, 3, 4, 5, 6, 7, 8].some((k) => s.parm[k] !== 0)) warn.push('surface ' + (i + 1) + ': the even-asphere terms of the ' + s.kind + ' surface are not supported and were ignored');
        if (!(rn > 0)) warn.push('surface ' + (i + 1) + ': ' + s.kind + ' has no normalization radius; imported as a standard surface');
        else if (s.kind === 'XPOLYNOM') {
          const terms = []; let d = 1, j = 0;
          for (let t = 0; t < nterm; t++) {
            const c = x(3 + t), ii = d - j;
            if (c !== 0) terms.push([ii, j, c * unit / powi(rn, d)]);
            j += 1; if (j > d) { d += 1; j = 0; }
          }
          row.kind = 'polynomial'; row.poly = terms;
          warn.push('surface ' + (i + 1) + ': XY polynomial imported from extra data (' + nterm + ' terms, normalization radius ' + rn + ' mm); please verify the sag');
        } else {
          let z = []; for (let t = 0; t < nterm; t++) z.push(x(3 + t) * unit);
          while (z.length && z[z.length - 1] === 0) z.pop();
          if (s.kind === 'FZERNSAG' && z.length > 37) { warn.push('surface ' + (i + 1) + ': Fringe Zernike terms beyond 37 were ignored'); z = z.slice(0, 37); }
          row.kind = 'zernike'; row.zernike = z; row.zernike_set = s.kind === 'SZERNSAG' ? 'standard' : 'fringe'; row.norm_radius = rn;
          warn.push('surface ' + (i + 1) + ': ' + (s.kind === 'SZERNSAG' ? 'Standard' : 'Fringe') + ' Zernike sag imported from extra data (' + nterm + ' terms, normalization radius ' + rn + ' mm); please verify the sag');
        }
      }
      if (s.stop) stop = i;
      if (s.glas && s.glas[0].toUpperCase() === 'MIRROR' && s.comm.endsWith('[TIR]')) { gnames.push(curName); row.name = s.comm.replace(/\[TIR\]$/, '').trim() || 'S' + (i + 1); row.material = { Constant: { n: 1, k: 0 } }; }
      else if (s.glas && s.glas[0].toUpperCase() === 'MIRROR') { gnames.push('MIRROR'); row.mirror = true; row.material = { Constant: { n: 0.958, k: 6.69 } }; }
      else if (s.glas) { curName = s.glas[0]; gnames.push(curName); medium = zGlass(s.glas[0], s.glas[1], s.glas[2], warn, libG); row.material = medium; }
      else if (!last) { curName = null; gnames.push(null); medium = { Constant: { n: 1, k: 0 } }; row.material = medium; }
      else gnames.push(curName);
      if (s.coat !== null) coatAt.push([rows.length, i, s.coat]);
      rows.push(row);
    });
    if (mnum > 1) warn.push('the file has ' + mnum + ' configurations; the base configuration was imported (multi-configuration data is not read)');
    // (Zemax writes 24 WAVM lines whatever the count: FTYP's fourth number is how many are in use)
    const used = wavm.filter((w) => w[1] > 0 && w[2] !== 0 && (nwav === 0 || w[0] <= nwav));
    let wls = used.map((w) => w[1]), wwts = used.map((w) => (w[2] > 0 ? w[2] : 1)), primary = (wavm.find((w) => w[0] === pwav) || [])[1];
    if (!wls.length) { wls = wavl.slice(); wwts = wls.map(() => 1); primary = wavl[pwav - 1]; }
    if (!wls.length) { wls = [0.5876]; wwts = [1]; warn.push('no wavelengths found; using 587.6 nm'); }
    const wl = primary > 0 ? primary : wls[0];
    const fromFile = typeof req.coating_file === 'string' ? zParseCoatingFile(req.coating_file, wl, warn) : [];
    for (const [ri, i, c] of coatAt) {
      const given = Array.isArray(req.coatings) ? req.coatings.find((g) => g && typeof g.name === 'string' && g.name.toUpperCase() === c.toUpperCase()) : null;
      if (given && given.coating && typeof given.coating === 'object' && !Array.isArray(given.coating)) { rows[ri].coating = given.coating; continue; }
      const ff = fromFile.find((x) => x[0].toUpperCase() === c.toUpperCase());
      if (ff) rows[ri].coating = ff[1];
      else if (c.toUpperCase() === 'AR') rows[ri].coating = { name: 'AR (λ/4 MgF₂ at 550 nm)', items: [{ Layer: { medium: { Iso: { Catalog: { name: 'MgF2' } } }, thickness: { Qwot: { at_um: 0.55 } }, label: '' } }] };
      else warn.push('surface ' + (i + 1) + ': coating ' + c + " is not in the request's coatings or the coating file; left uncoated");
    }
    const nf = Math.max(1, nfld > 0 ? nfld : Math.min(1, Math.max(xfln.length, yfln.length)));
    const fv = (v, i) => (Number.isFinite(v[i]) ? v[i] : 0), fields = Array.from({ length: nf }, (_, i) => [fv(xfln, i), fv(yfln, i)]);
    const fwts = Array.from({ length: nf }, (_, i) => (Number.isFinite(fwgn[i]) && fwgn[i] >= 0 ? fwgn[i] : 1));
    if (wwts.some((w) => w !== wwts[0]) || fwts.some((w) => w !== fwts[0])) warn.push("field and wavelength weights are returned as field_weights and wavelength_weights: the optimizer uses both, mtf and metrics take the wavelengths' as weights; the design itself weighs everything equally");
    if (vig.length) warn.push("vignetting factors (" + vig.join(", ") + ") are not read: rays are clipped by the surfaces' semi-diameters instead, so check those apertures");
    if (enpd === null) warn.push("no entrance pupil diameter (ENPD): the beam radius was taken from surface 1's semi-diameter; check it");
    const radius = enpd !== null ? enpd * unit / 2 : (surfs[0] && surfs[0].diam ? surfs[0].diam * unit : 5);
    const source = { kind: 'collimated', radius, pattern: 'fan_y', n: 7 };
    if (Number.isFinite(obj.disz)) {
      const d = obj.disz * unit;
      source.kind = 'point'; source.points = fields.map((q) => (ftyp === 1 ? [q[0] * unit, q[1] * unit, -d] : [d * Math.tan(q[0] * Math.PI / 180), d * Math.tan(q[1] * Math.PI / 180), -d]));
    } else {
      if (ftyp !== 0) warn.push('field type ' + ftyp + ' with an object at infinity: fields read as angles');
      source.fields = fields;
    }
    if (enpd !== null && stop !== null && (stop > 0 || surfs[stop].diam !== null)) source.aim = 'stop';
    const p = { name: name || 'Imported', ambient: ambient || { Constant: { n: 1, k: 0 } }, rows };
    if (stop !== null) p.stop = stop;
    buildSystem(p);
    return { prescription: p, glass_names: gnames, source, wl, wavelengths: wls, wavelength_weights: wwts, field_weights: fwts, warnings: warn, units_mm_per: unit };
  }
  // ───────── Zemax .zmx export (mirrors zmx.rs run_export) ─────────
  const zn = (x) => (x === 0 || !Number.isFinite(x) ? '0' : x.toExponential(11).replace('e+', 'e'));
  // least squares by Householder QR, step for step as zmx.rs `lsq`
  function zmxLsq(a, b) {
    const m = a.length, n = m ? a[0].length : 0;
    for (let k = 0; k < n; k++) {
      let nn = 0; for (let i = k; i < m; i++) nn += a[i][k] * a[i][k];
      const norm = Math.sqrt(nn); if (norm === 0) continue;
      const alpha = a[k][k] > 0 ? -norm : norm, v = []; for (let i = k; i < m; i++) v.push(a[i][k]);
      v[0] -= alpha; let vn = 0; for (const x of v) vn += x * x; if (vn === 0) continue;
      for (let j = k; j < n; j++) { let sum = 0; v.forEach((x, q) => { sum += x * a[k + q][j]; }); const f = 2 * sum / vn; v.forEach((x, q) => { a[k + q][j] -= f * x; }); }
      let sum = 0; v.forEach((x, q) => { sum += x * b[k + q]; }); const f = 2 * sum / vn; v.forEach((x, q) => { b[k + q] -= f * x; });
    }
    const x = new Array(n).fill(0);
    for (let k = n - 1; k >= 0; k--) { let sum = b[k]; for (let j = k + 1; j < n; j++) sum -= a[k][j] * x[j]; x[k] = Math.abs(a[k][k]) > 1e-300 ? sum / a[k][k] : 0; }
    return x;
  }
  const zIpow = (x, n) => { let p = 1; for (let i = 0; i < n; i++) p *= x; return p; };
  const zConicSag = (c, k, r2) => { const q = 1 - (1 + k) * c * c * r2; return q < 0 ? NaN : c * r2 / (1 + Math.sqrt(q)); };
  function zFitEven(s, c, k, rmax) {
    const a = [], b = [];
    for (let j = 0; j < 48; j++) {
      const r = rmax * j / 47, t = (r / rmax) * (r / rmax), row = []; let p = t;
      for (let q = 0; q < 7; q++) { p *= t; row.push(p); }
      a.push(row); b.push(cadSag(s, r, 0) - zConicSag(c, k, r * r));
    }
    const coef = zmxLsq(a, b).map((v, m) => v / zIpow(rmax, 2 * m + 4));
    let err = 0;
    for (let j = 0; j < 191; j++) { const r = rmax * (j + 0.5) / 191; let z = zConicSag(c, k, r * r); coef.forEach((v, m) => { z += v * zIpow(r, 2 * m + 4); }); err = Math.max(err, Math.abs(z - cadSag(s, r, 0))); }
    if (!Number.isFinite(err)) throw new Error('the fit failed');
    return [coef, err];
  }
  function zFitXpoly(s, hx, hy, round, rn) {
    const pw = []; for (let d = 1; d <= 7; d++) for (let bb = 0; bb <= d; bb++) pw.push([2 * (d - bb), 2 * bb]);
    const inside = (x, y) => !round || (x / hx) * (x / hx) + (y / hy) * (y / hy) <= 1 + 1e-12;
    const a = [], b = [];
    for (let iy = 0; iy < 25; iy++) for (let ix = 0; ix < 25; ix++) {
      const x = hx * (ix / 12 - 1), y = hy * (iy / 12 - 1); if (!inside(x, y)) continue;
      a.push(pw.map(([p, q]) => zIpow(x / rn, p) * zIpow(y / rn, q))); b.push(cadSag(s, x, y));
    }
    const c = zmxLsq(a, b); let err = 0;
    for (let iy = 0; iy < 49; iy++) for (let ix = 0; ix < 49; ix++) {
      const x = hx * (ix / 24 - 1), y = hy * (iy / 24 - 1); if (!inside(x, y)) continue;
      let z = 0; c.forEach((v, i) => { z += v * zIpow(x / rn, pw[i][0]) * zIpow(y / rn, pw[i][1]); }); err = Math.max(err, Math.abs(z - cadSag(s, x, y)));
    }
    const terms = [];
    c.forEach((v, i) => { const [p, q] = pw[i], d = p + q, tix = (d - 1) * (d + 2) / 2 + q; while (terms.length <= tix) terms.push(0); terms[tix] = v; });
    if (!Number.isFinite(err)) throw new Error('the fit failed');
    return [terms, err];
  }
  function zFitBinary2(ph, rn) {
    const a = [], b = [];
    for (let j = 0; j < 48; j++) { const r = rn * j / 47, t = (r / rn) * (r / rn), row = []; let p = 1; for (let q = 0; q < 8; q++) { p *= t; row.push(p); } a.push(row); b.push(phaseValue(ph, r, 0)); }
    const c = zmxLsq(a, b); let err = 0;
    for (let j = 0; j < 191; j++) { const r = rn * (j + 0.5) / 191, t = (r / rn) * (r / rn); let z = 0, p = 1; for (const v of c) { p *= t; z += v * p; } err = Math.max(err, Math.abs(z - phaseValue(ph, r, 0))); }
    return [c, err];
  }
  const zExp2 = (x) => x.toExponential(2).replace('e+', 'e');
  const zTiltAngles = (r) => { const d = 180 / Math.PI; return [Math.atan2(-r[1][2], r[2][2]) * d, Math.asin(Math.min(1, Math.max(-1, r[0][2]))) * d, Math.atan2(-r[0][1], r[0][0]) * d]; };
  function zGlassCatalog(m) {
    if (m && m.Catalog && String(m.Catalog.name).startsWith('N-')) return 'SCHOTT';
    if (m && m.RiiDb) { const shelf = m.RiiDb.page.split('/')[1]; if (shelf === undefined) return null; const v = shelf.split('-')[0].toUpperCase(); return ['SCHOTT', 'OHARA', 'HOYA', 'CDGM', 'HIKARI', 'SUMITA', 'NHG'].includes(v) ? v : null; }
    return null;
  }
  function zGlasLine(m, given, nd, nF, nC) {
    const vd = Math.abs(nF - nC) > 1e-12 ? (nd - 1) / (nF - nC) : 0;
    const cat = m && m.Catalog ? m.Catalog.name : m && m.Zemax ? m.Zemax.name : m && m.RiiDb && zGlassCatalog(m) && m.RiiDb.page.split('/')[2] !== undefined ? m.RiiDb.page.split('/')[2] : null;
    const raw = typeof given === 'string' ? given : cat, gname = raw !== null && raw !== undefined ? raw.split(' (')[0].trim().replace(/ /g, '_').toUpperCase() : '';
    return gname ? '  GLAS ' + gname + ' 0 0 ' + zn(nd) + ' ' + zn(vd) + ' 0 0 0 0 0 0\n' : '  GLAS ___BLANK 1 0 ' + zn(nd) + ' ' + zn(vd) + ' 0 0 0 0 0 0\n';
  }
  function exportZmx(req) {
    const p = req.prescription; if (!p || !Array.isArray(p.rows)) throw new Error('bad request: missing prescription');
    const sys = buildSystem(p);
    const wl = typeof req.wl === 'number' ? req.wl : 0.5876;
    let wls = Array.isArray(req.wavelengths) ? req.wavelengths.filter((w) => typeof w === 'number' && w > 0) : [];
    if (!wls.length) wls = [wl];
    let pwav = 0; wls.forEach((w, k) => { if (Math.abs(w - wl) < Math.abs(wls[pwav] - wl)) pwav = k; });
    const warn = [], ld = 0.5875618, lf = 0.4861327, lc = 0.6562725;
    const amb = index(p.ambient, ld), ambAir = Math.abs(amb[0] - 1) < 1e-6 && Math.abs(amb[1]) < 1e-9;
    const src = req.source || {}, point = src.kind === 'point' && Array.isArray(src.points) && src.points.length > 0;
    const firstSd = p.rows.length && typeof p.rows[0].semi_diameter === 'number' ? p.rows[0].semi_diameter : 5;
    const radius = typeof src.radius === 'number' && src.radius > 0 ? src.radius : firstSd;
    let ftyp, fx, fy, objd = null;
    if (point) {
      const pts = src.points.filter((q) => Array.isArray(q) && [0, 1, 2].every((k) => typeof q[k] === 'number'));
      objd = -(pts.length ? pts[0][2] : -100);
      if (pts.some((q) => Math.abs(q[2] - pts[0][2]) > 1e-9)) warn.push("the source points are not in one plane; the object distance is the first point's");
      ftyp = 1; fx = pts.map((q) => q[0]); fy = pts.map((q) => q[1]);
    } else {
      let f = Array.isArray(src.fields) ? src.fields.filter((q) => Array.isArray(q) && typeof q[0] === 'number' && typeof q[1] === 'number') : [];
      if (!f.length) f = [[0, 0]];
      ftyp = 0; fx = f.map((q) => q[0]); fy = f.map((q) => q[1]);
    }
    if (fx.length > 12) warn.push(fx.length + ' fields: Zemax files hold 12; the first 12 were written');
    if (wls.length > 24) warn.push(wls.length + ' wavelengths: Zemax files hold 24; the first 24 were written');
    const zWeights = (key, n, what) => {
      if (!Array.isArray(req[key])) return [];
      if (req[key].length !== n || req[key].some((x) => !(typeof x === 'number' && x >= 0))) throw new Error(key + ': give one weight ≥ 0 for each of the ' + n + ' ' + what + 's');
      return req[key];
    };
    const wwts = zWeights('wavelength_weights', wls.length, 'wavelength'), fwts = zWeights('field_weights', fx.length, 'field');
    if (p.thermal) warn.push("the design's temperature is not written: radii, thicknesses and indices are those at the reference temperature");
    const nf = Math.min(fx.length, 12), flist = (v) => Array.from({ length: 12 }, (_, i) => zn(i < nf ? v[i] : 0)).join(' ');
    const name = String(p.name || '').trim() || 'Polartrace design', t = [];
    t.push('VERS 190000 0 0\nMODE SEQ\n', 'NAME ' + name + '\n', 'UNIT MM X W X CM MR CPMM\n', '\u0001HEAD\u0001', 'ENPD ' + zn(2 * radius) + '\n', 'FTYP ' + ftyp + ' 0 ' + nf + ' ' + Math.min(wls.length, 24) + ' 0 0 0\n', 'XFLN ' + flist(fx) + '\nYFLN ' + flist(fy) + '\n');
    if (fwts.length) t.push('FWGN ' + Array.from({ length: 12 }, (_, i) => (i < nf ? zn(fwts[i]) : '1')).join(' ') + '\n');
    wls.slice(0, 24).forEach((w, k) => t.push('WAVM ' + (k + 1) + ' ' + zn(w) + ' ' + (wwts.length ? zn(wwts[k]) : '1') + '\n'));
    t.push('PWAV ' + (pwav + 1) + '\n', 'SURF 0\n  TYPE STANDARD\n  CURV 0\n', objd !== null ? '  DISZ ' + zn(objd) + '\n' : '  DISZ INFINITY\n');
    if (!ambAir) t.push(zGlasLine(p.ambient, null, amb[0], index(p.ambient, lf)[0], index(p.ambient, lc)[0]));
    let k = 0;
    const surf = (body) => { k += 1; t.push('SURF ' + k + '\n' + body); };
    const cb = (dx, dy, tl, order, disz) => { let b = '  TYPE COORDBRK\n  CURV 0\n'; [dx, dy, tl[0], tl[1], tl[2]].forEach((v, i) => { b += '  PARM ' + (i + 1) + ' ' + zn(v) + '\n'; }); if (order) b += '  PARM 6 1\n'; return b + '  DISZ ' + zn(disz) + '\n'; };
    const KN = { biconic: 'Biconic', mesh: 'Mesh', qcon: 'Qcon', polynomial: 'Polynomial', zernike: 'Zernike', standard: 'Standard' };
    const names = Array.isArray(req.material_names) ? req.material_names : null, n = p.rows.length, coats = [], cats = [];
    const rad = Math.PI / 180, tiltM = (q) => m3mul(m3mul(rotX(q[0] * rad), rotY(q[1] * rad)), rotZ(q[2] * rad)), small = (v) => (Math.abs(v) < 1e-12 ? 0 : v);
    let origin = [0, 0, 0], frame = M3I();
    p.rows.forEach((r, i) => {
      const last = i + 1 === n, rname = r.name || '';
      if (r.nonsequential) { warn.push('row ' + (i + 1) + ' (' + rname + '): non-sequential rows are not written'); return; }
      const follow = r.follow || 'None', g = r.global;
      const vertex = g ? g.origin.slice() : vadd(origin, m3v(frame, [(r.decenter || [0, 0])[0], (r.decenter || [0, 0])[1], 0]));
      const pose = g ? tiltM(g.tilt || [0, 0, 0]) : m3mul(frame, tiltM(r.tilt || [0, 0, 0]));
      let gdz = 0, de = r.decenter || [0, 0], tl = r.tilt || [0, 0, 0];
      if (g) {
        const d = m3v(m3T(frame), vsub(vertex, origin)), relG = m3mul(m3T(frame), pose);
        tl = zTiltAngles(relG).map((v) => (Math.abs(v) < 1e-12 ? 0 : v)); gdz = small(d[2]); de = [small(d[0]), small(d[1])];
      }
      const rel = m3mul(m3T(frame), pose);
      if (follow === 'Tilt') { frame = pose; origin = vertex; } else if (follow === 'Fold') { frame = m3mul(pose, rel); origin = vertex; }
      origin = vadd(origin, m3v(frame, [0, 0, r.thickness]));
      if (g) warn.push('row ' + (i + 1) + ' (' + rname + '): its global placement is written as coordinate breaks from the running axis');
      if (r.crystal) warn.push('row ' + (i + 1) + ' (' + rname + '): crystals are not written; the medium is written as its ordinary index');
      if (r.grin) warn.push('row ' + (i + 1) + ' (' + rname + '): gradient-index media are not written; the medium is written as its base index');
      for (const [key, what] of [['deformation', 'the surface deformation'], ['stress', 'stress birefringence'], ['thermal_gradient', 'the thermal gradient'], ['scatter', 'surface scatter'], ['depolarizer', 'the depolarizer'], ['coating_taper', "the coating's thickness taper"]]) {
        if (r[key]) warn.push('row ' + (i + 1) + ' (' + rname + '): ' + what + ' is not written');
      }
      if (r.aperture && r.aperture.Annular) warn.push('row ' + (i + 1) + ' (' + rname + '): the annular aperture is written as its outer edge; the central obscuration is not');
      const tilted = tl.some((x) => x !== 0) || de.some((x) => x !== 0), thick = last ? 0 : r.thickness;
      if (gdz !== 0) surf('  TYPE STANDARD\n  COMM placement of ' + rname.trim() + '\n  CURV 0\n  DISZ ' + zn(gdz) + '\n');
      if (tilted) {
        surf(cb(de[0], de[1], tl, false, 0));
        if (follow === 'None' && !g) warn.push('row ' + (i + 1) + ' (' + rname + '): tilted on its own; written between a coordinate break and its inverse (order flag 1)');
      }
      const gr = r.grating || null, ph0 = gr && gr.phase ? gr.phase : null;
      const phase = ph0 && (ph0.kind === 'radial' || ph0.kind === 'hyperbolic') ? ph0 : null;
      const lin = gr && !phase ? (ph0 && ph0.kind === 'linear' ? [typeof ph0.period_um === 'number' ? ph0.period_um : gr.period_um, typeof ph0.angle_deg === 'number' ? ph0.angle_deg : 0] : [gr.period_um, gr.angle_deg || 0]) : null;
      let grot = 0;
      if (lin) { let d = lin[1] - 90; while (d > 180) d -= 360; while (d <= -180) d += 360; grot = Math.abs(d) < 1e-9 ? 0 : d; }
      if (grot !== 0) surf(cb(0, 0, [0, 0, grot], false, 0));
      let b = '';
      if (p.stop === i) b += '  STOP\n';
      let curv = typeof r.radius === 'number' && Number.isFinite(r.radius) && r.radius !== 0 ? 1 / r.radius : 0, conic = r.conic || 0;
      const kn = r.kind || 'standard', asph = r.asphere || [], sf = sys.surfaces[i];
      const ap = r.aperture;
      let extX, extY, round;
      if (ap && ap.Rectangular) { extX = ap.Rectangular.half_x; extY = ap.Rectangular.half_y; round = false; }
      else if (ap && ap.Elliptical) { extX = ap.Elliptical.half_x; extY = ap.Elliptical.half_y; round = true; }
      else if (ap) { const e = apExtent(ap); extX = e ? e[0] : 0; extY = e ? e[1] : 0; round = true; }
      else { extX = extY = typeof r.semi_diameter === 'number' ? r.semi_diameter : 0; round = true; }
      const rmax = Math.max(extX, extY);
      let kind;
      if (kn === 'standard') kind = asph.length > 7 ? 'FIT_EVEN' : asph.some((a) => a !== 0) ? 'EVENASPH' : 'STANDARD';
      else if (kn === 'zernike') kind = r.zernike_set === 'standard' ? 'SZERNSAG' : 'FZERNSAG';
      else if (kn === 'polynomial') kind = 'XPOLYNOM';
      else if (kn === 'qcon') kind = 'FIT_EVEN';
      else if (kn === 'biconic') kind = 'FIT_XPOLY';
      else kind = 'OTHER';
      let even = asph.slice(0, 7), xterms = null;
      if (kind === 'FIT_EVEN') {
        let fit = null; if (rmax > 0) { try { fit = zFitEven(sf, curv, conic, rmax); } catch (e) { fit = null; } }
        if (fit) { even = fit[0]; warn.push('row ' + (i + 1) + ' (' + rname + '): written as an even asphere (r⁴…r¹⁶) fitted to its sag; largest deviation ' + (fit[1] * 1e6).toFixed(3) + ' nm'); kind = 'EVENASPH'; }
        else { warn.push('row ' + (i + 1) + ' (' + rname + '): could not be fitted as an even asphere; written as a standard surface with its base radius'); kind = 'STANDARD'; }
      } else if (kind === 'FIT_XPOLY') {
        let fit = null; if (rmax > 0) { try { fit = zFitXpoly(sf, extX, extY, round, rmax); } catch (e) { fit = null; } }
        if (fit) { warn.push('row ' + (i + 1) + ' (' + rname + '): written as an extended polynomial (to x¹⁴, y¹⁴) on a flat base, fitted to its sag; largest deviation ' + (fit[1] * 1e6).toFixed(3) + ' nm'); xterms = [fit[0], rmax]; kind = 'XPOLYNOM'; curv = 0; conic = 0; }
        else { warn.push('row ' + (i + 1) + ' (' + rname + '): could not be fitted as a polynomial; written as a standard surface with its base radius'); kind = 'STANDARD'; }
      } else if (kind === 'OTHER') { warn.push('row ' + (i + 1) + ' (' + rname + '): a ' + (KN[kn] || kn) + ' surface is written as a standard surface with its base radius'); kind = 'STANDARD'; }
      let bin = null;
      if (gr && phase) {
        if (kind === 'STANDARD' || kind === 'EVENASPH') {
          const rn = phase.kind === 'radial' ? (typeof phase.norm_radius === 'number' && phase.norm_radius > 0 ? phase.norm_radius : 1) : Math.max(rmax, 1e-9);
          let terms;
          if (phase.kind === 'radial') terms = (phase.coeffs || []).slice();
          else { const [c, e] = zFitBinary2(phase, rn); warn.push('row ' + (i + 1) + ' (' + rname + '): the hyperbolic phase is written as Binary 2 terms to ρ¹⁶ fitted over the aperture; largest deviation ' + zExp2(e / (2 * Math.PI)) + ' waves'); terms = c; }
          bin = [terms, rn, gr.order || 0]; kind = 'BINARY_2';
          if (gr.model !== 'ideal' || phase.efficiency === 'kinoform') warn.push('row ' + (i + 1) + ' (' + rname + '): the diffraction efficiency model is not written (Zemax takes the order at 100 %)');
        } else warn.push('row ' + (i + 1) + ' (' + rname + '): a diffractive phase on a ' + kind + ' surface is not written');
      } else if (gr && lin) {
        if (kind === 'STANDARD' && lin[0] > 0) {
          kind = 'DGRATING';
          if (gr.profile === 'polarization') warn.push('row ' + (i + 1) + ' (' + rname + '): a polarization grating is written as a plain grating in order ' + (gr.order || 0) + ' (Zemax does not split by handedness)');
          else if (gr.model !== 'ideal') warn.push('row ' + (i + 1) + ' (' + rname + '): the grating is written as its period and order; Zemax does not compute its RCWA efficiencies');
        } else warn.push('row ' + (i + 1) + ' (' + rname + '): a grating on a ' + kind + ' surface is not written');
      }
      const tir = !r.mirror && follow === 'Fold';
      b += '  TYPE ' + kind + '\n';
      if (tir) { b += '  COMM ' + rname.trim() + ' [TIR]\n'; warn.push('row ' + (i + 1) + ' (' + rname + '): total internal reflection written as a mirror; Zemax applies its coating to it as to a mirror'); }
      else if (rname.trim()) b += '  COMM ' + rname.trim() + '\n';
      b += '  CURV ' + zn(curv) + '\n';
      if (conic !== 0) b += '  CONI ' + zn(conic) + '\n';
      if (kind === 'EVENASPH' || kind === 'BINARY_2') even.forEach((a, j) => { if (a !== 0 || kind === 'EVENASPH') b += '  PARM ' + (j + 2) + ' ' + zn(a) + '\n'; });
      if (kind === 'DGRATING') b += '  PARM 1 ' + zn(1 / lin[0]) + '\n  PARM 2 ' + (gr.order || 0) + '\n';
      if (bin) {
        b += '  PARM 0 ' + bin[2] + '\n  XDAT 1 ' + bin[0].length + '\n  XDAT 2 ' + zn(bin[1]) + '\n';
        bin[0].forEach((c, j) => { b += '  XDAT ' + (j + 3) + ' ' + zn(c) + '\n'; });
      }
      if (kind === 'FZERNSAG' || kind === 'SZERNSAG' || kind === 'XPOLYNOM') {
        let terms, rn;
        if (xterms) { terms = xterms[0]; rn = xterms[1]; }
        else if (kind === 'XPOLYNOM') {
          rn = typeof r.norm_radius === 'number' ? r.norm_radius : typeof r.semi_diameter === 'number' ? r.semi_diameter : 1;
          terms = [];
          for (const q of r.poly || []) {
            const ii = Math.trunc(Math.max(q[0], 0)), j = Math.trunc(Math.max(q[1], 0)), d = ii + j;
            if (d === 0) { warn.push('row ' + (i + 1) + ' (' + rname + '): a constant polynomial term is not written'); continue; }
            const tix = (d - 1) * (d + 2) / 2 + j;
            while (terms.length <= tix) terms.push(0);
            terms[tix] += q[2] * powi(rn, d);
          }
        } else { terms = (r.zernike || []).slice(); rn = typeof r.norm_radius === 'number' ? r.norm_radius : typeof r.semi_diameter === 'number' ? r.semi_diameter : 1; }
        b += '  XDAT 1 ' + terms.length + '\n  XDAT 2 ' + zn(rn) + '\n';
        terms.forEach((c, j) => { b += '  XDAT ' + (j + 3) + ' ' + zn(c) + '\n'; });
      }
      const own = tilted && (follow === 'None' || follow === 'Fold') ? 0 : thick;
      b += '  DISZ ' + zn(own) + '\n';
      if (r.mirror || tir) b += '  GLAS MIRROR\n';
      else {
        const m = r.material, nd = index(m, ld)[0], nF = index(m, lf)[0], nC = index(m, lc)[0], air = Math.abs(nd - 1) < 1e-6 && Math.abs(index(m, ld)[1]) < 1e-9;
        if (!air && !last) {
          b += zGlasLine(m, names ? names[i] : null, nd, nF, nC);
          const c = zGlassCatalog(m); if (c && !cats.includes(c)) cats.push(c);
        }
      }
      if (r.coating && flatten(r.coating.items).length > 0) {
        let cn = String(r.coating.name || '').trim().replace(/ /g, '_'); if (!cn) cn = 'COATING';
        b += '  COAT ' + cn + '\n';
        if (!coats.some((q) => q[0] === cn)) coats.push([cn, r.coating]);
      }
      const ex = r.aperture ? apExtent(r.aperture) : null, exm = ex ? Math.max(ex[0], ex[1]) : null;
      const sd = exm !== null && exm > 0 && Number.isFinite(exm) ? exm : typeof r.semi_diameter === 'number' && r.semi_diameter > 0 ? r.semi_diameter : null;
      if (sd !== null) b += '  DIAM ' + zn(sd) + ' 1 0 0 1 ""\n';
      if (ap && ap.Rectangular) b += '  SQAP ' + zn(ap.Rectangular.half_x) + ' ' + zn(ap.Rectangular.half_y) + '\n';
      else if (ap && ap.Elliptical) b += '  ELAP ' + zn(ap.Elliptical.half_x) + ' ' + zn(ap.Elliptical.half_y) + '\n';
      surf(b);
      if (grot !== 0) surf(cb(0, 0, [0, 0, -grot], true, 0));
      if (tilted) {
        if (follow === 'None') surf(cb(-de[0], -de[1], [-tl[0], -tl[1], -tl[2]], true, thick - gdz));
        else if (follow === 'Fold') { surf(cb(0, 0, tl, false, thick)); warn.push('row ' + (i + 1) + ' (' + rname + '): fold written as coordinate break, mirror, coordinate break; check the layout'); }
      } else if (gdz !== 0 && follow === 'None') surf('  TYPE STANDARD\n  COMM back from ' + rname.trim() + '\n  CURV 0\n  DISZ ' + zn(-gdz) + '\n');
    });
    const file = Array.from(name).map((c) => (/^[A-Za-z0-9_-]$/.test(c) ? c : '_')).join('') || 'polartrace';
    let cfile = null, cname = null;
    if (coats.length) {
      const wmin = Math.min(...wls), wmax = Math.max(0, ...wls), lo = Math.min(0.35, 0.9 * wmin), hi = Math.max(1.8, 1.1 * wmax), mats = [];
      let body = '', cl = '';
      for (const [cn, c] of coats) {
        cl += 'COAT ' + cn + '\n';
        for (const l of flatten(c.items)) {
          const key = JSON.stringify(l.medium), had = mats.find((m) => m[1] === key);
          let mname;
          if (had) mname = had[0];
          else {
            let base;
            if (l.medium.Iso) {
              const m = l.medium.Iso;
              base = m.Catalog ? m.Catalog.name : m.Rii ? m.Rii.name : m.Zemax ? m.Zemax.name : m.RiiDb ? (m.RiiDb.page.split('/')[1] !== undefined ? m.RiiDb.page.split('/')[1] : m.RiiDb.page) : m.Constant ? 'N' + m.Constant.n.toFixed(4) : (l.label || '');
            } else { warn.push('coating ' + cn + ': an anisotropic layer is written with its first principal index'); base = l.label || ''; }
            let nm = Array.from('PT_' + String(base).toUpperCase()).map((ch) => (/^[A-Za-z0-9_]$/.test(ch) ? ch : '_')).slice(0, 20).join('');
            if (nm === 'PT_') nm = 'PT_MAT';
            if (mats.some((m) => m[0] === nm)) { const tail = '_' + (mats.length + 1); nm = Array.from(nm).slice(0, 20 - tail.length).join('') + tail; }
            mats.push([nm, key, l.medium]); mname = nm;
          }
          cl += mname + ' ' + zn(thicknessNm(l) / 1000) + ' 1\n';
        }
      }
      for (const [nm, , med] of mats) {
        body += 'MATE ' + nm + '\n';
        for (let q = 0; q <= 60; q++) {
          const w = lo + (hi - lo) * q / 60, nk = med.Iso ? index(med.Iso, w) : [refIndex(med, w), 0];
          body += zn(w) + ' ' + zn(nk[0]) + ' ' + zn(-Math.abs(nk[1])) + '\n';
        }
      }
      const head = '! Coatings of ' + name + ", written by Polartrace.\n! Add these lines to Zemax's COATING.DAT, or copy this file to the Coatings folder and choose it as the coating file.\n! MATE: wavelength (um), n, k (negative k absorbs). COAT: material, physical thickness (um), 1 = absolute.\n";
      warn.push('coatings ' + coats.map((c) => c[0]).join(', ') + ' are defined in ' + file + "_coatings.dat, which the .zmx names as its coating file: keep the two together (copy it to Zemax's Coatings folder), or add its lines to COATING.DAT");
      cfile = head + body + cl; cname = file + '_coatings.dat';
    }
    let head = '';
    if (cats.length) head += 'GCAT ' + cats.join(' ') + '\n';
    if (coats.length) head += 'COFN QF "' + file + '_coatings.dat" "SCATTER_PROFILE.DAT" "ABG_DATA.DAT" "PROFILE.GRD"\n';
    return { text: t.join('').replace('\u0001HEAD\u0001', head), file_name: file + '.zmx', surfaces: k, warnings: warn, coating_file: cfile, coating_file_name: cname };
  }
  // ───────── tolerancing (mirrors tolerance.rs) ─────────
  // parallel parts (0.28): with `_part: {kind, i, n}` compute chunk i of n of a command's `n` independent
  // items and return them raw; with `_parts_in[kind]` use the supplied items; otherwise compute them all
  function parted(req, kind, n, fn) {
    if (req._part && req._part.kind === kind) {
      const [a, b] = chunkRange(n, req._part.i, req._part.n), out = [];
      for (let k = a; k < b; k++) out.push(fn(k));
      return { part: { _part_out: out } };
    }
    const pin = req._parts_in && req._parts_in[kind];
    if (pin) return { all: pin };
    const all = []; for (let k = 0; k < n; k++) all.push(fn(k));
    return { all };
  }
  // chunk i of n of `len` items: [a, b), the first `len % n` chunks one longer
  function chunkRange(len, i, n) {
    const q = Math.floor(len / n), r = len % n, a = i * q + Math.min(i, r);
    return [a, a + q + (i < r ? 1 : 0)];
  }
  // per-item random seed (mirrors pt_core::par::item_seed)
  function itemSeed(seed, k) {
    let z = ((seed >>> 0) + Math.imul(k >>> 0, 0x9E3779B9)) >>> 0;
    z = Math.imul(z ^ (z >>> 16), 0x85EBCA6B) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xC2B2AE35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  }
  function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const TOL_METRICS = ['rms_spot_um', 'retardance_rms_deg', 'diattenuation_mean', 'leak_mean', 'transmission_mean', 'rms_spot_worst_um', 'wavefront_rms_worst_waves', 'mtf'];
  const TOL_KINDS = ['radius', 'thickness', 'decenter_x', 'decenter_y', 'tilt_x', 'tilt_y', 'index', 'coating', 'stress', 'element_decenter_x', 'element_decenter_y', 'element_tilt_x', 'element_tilt_y'];
  const TOL_TOLS = [['radius_frac', 0.002], ['thickness_mm', 0.05], ['decenter_mm', 0.02], ['tilt_deg', 0.02], ['index', 0.0005], ['coating_frac', 0.01], ['stress_nm_per_cm', 0], ['element_decenter_mm', 0], ['element_tilt_deg', 0]];
  const whole = (v) => Number.isInteger(v) && v >= 0;
  // the object req[key] with only the keys ok, or null (tolerance::strict)
  function tolStrict(req, key, ok) {
    const v = req[key];
    if (v === undefined || v === null) return null;
    if (!isObj(v)) throw new Error(key + ' must be an object');
    const bad = Object.keys(v).sort().find((k) => !ok.includes(k));
    if (bad !== undefined) throw new Error(key + ': unknown field `' + bad + '`, expected one of ' + ok.join(', '));
    return v;
  }
  // glass elements, each with whether it can be moved as a unit (tolerance::elements)
  function tolElements(p, wl) {
    const out = []; let cur = [], glass = p.ambient ? index(p.ambient, wl)[0] > 1.01 : false;
    p.rows.forEach((r, i) => {
      if (r.nonsequential) return;
      const after = r.mirror || r.follow === 'Fold' || r.surface_mode === 'reflect' ? glass : index(r.material, wl)[0] > 1.01;
      if (after && !glass) cur = [i];
      else if (cur.length) { cur.push(i); if (!after) { out.push([cur, cur.every((j) => (p.rows[j].follow || 'None') === 'None' && !p.rows[j].global)]); cur = []; } }
      glass = after;
    });
    return out;
  }
  const rotXYZ = (t) => m3mul(m3mul(rotX(t[0] / deg), rotY(t[1] / deg)), rotZ(t[2] / deg));
  function tiltAngles(r) { return [Math.atan2(-r[1][2], r[2][2]) * deg, Math.asin(Math.min(Math.max(r[0][2], -1), 1)) * deg, Math.atan2(-r[0][1], r[0][0]) * deg]; }
  function tolTiltElement(p, rows, axis, a) {
    const rm = rotXYZ(axis === 0 ? [a, 0, 0] : [0, a, 0]), front = (p.rows[rows[0]].decenter || [0, 0]).slice(); let z = 0, shift = 0;
    rows.forEach((i, j) => {
      const r = p.rows[i], d = r.decenter || [0, 0], v = m3v(rm, [d[0] - front[0], d[1] - front[1], z]), dz = v[2] - z;
      z += r.thickness || 0;
      r.decenter = [front[0] + v[0], front[1] + v[1]]; r.tilt = tiltAngles(m3mul(rm, rotXYZ(r.tilt || [0, 0, 0])));
      if (j > 0) p.rows[rows[j - 1]].thickness = (p.rows[rows[j - 1]].thickness || 0) + dz - shift;
      shift = dz;
    });
    const l = p.rows[rows[rows.length - 1]]; l.thickness = (l.thickness || 0) - shift;
  }
  // the image surface moved by dz along its own normal (tolerance::refocused)
  function tolRefocused(p, dz) {
    const q = JSON.parse(JSON.stringify(p)), seq = q.rows.map((_, i) => i).filter((i) => !q.rows[i].nonsequential);
    if (dz === 0 || seq.length < 2) return q;
    const a = q.rows[seq[seq.length - 2]], b = q.rows[seq[seq.length - 1]], normal = (t) => m3v(rotXYZ(t || [0, 0, 0]), [0, 0, 1]);
    if (b.global) { const n = normal(b.global.tilt); b.global.origin = b.global.origin.map((o, k) => o + dz * n[k]); return q; }
    const n = normal(b.tilt), d = b.decenter || [0, 0];
    a.thickness = (a.thickness || 0) + dz * n[2]; b.decenter = [d[0] + dz * n[0], d[1] + dz * n[1]];
    return q;
  }
  function tolScaleItems(items, f) { for (const it of items || []) { if (it.Layer) it.Layer.thickness = { Nm: thicknessNm(it.Layer) * f }; else if (it.Repeat) tolScaleItems(it.Repeat.items, f); } }
  function tolApply(p, q, x, ang) {
    if (q.kind === 'element_decenter_x' || q.kind === 'element_decenter_y') { for (const i of q.rows) { const d = (p.rows[i].decenter || [0, 0]).slice(); d[q.kind === 'element_decenter_y' ? 1 : 0] += x; p.rows[i].decenter = d; } return; }
    if (q.kind === 'element_tilt_x' || q.kind === 'element_tilt_y') { tolTiltElement(p, q.rows, q.kind === 'element_tilt_y' ? 1 : 0, x); return; }
    const r = p.rows[q.row];
    if (q.kind === 'coating') { if (r.coating) tolScaleItems(r.coating.items, 1 + x); }
    else if (q.kind === 'stress') r.stress = { kind: 'uniform', nm_per_cm: x, angle_deg: ang || 0 };
    else if (q.kind === 'radius') { if (r.radius) r.radius = r.radius * (1 + x); }
    else if (q.kind === 'thickness') r.thickness = (r.thickness || 0) + x;
    else if (q.kind === 'decenter_x' || q.kind === 'decenter_y') { const d = (r.decenter || [0, 0]).slice(); d[q.kind === 'decenter_x' ? 0 : 1] += x; r.decenter = d; }
    else if (q.kind === 'tilt_x' || q.kind === 'tilt_y') { const t = (r.tilt || [0, 0, 0]).slice(); t[q.kind === 'tilt_x' ? 0 : 1] += x; r.tilt = t; }
    else if (q.kind === 'index') r.material = { Offset: { base: r.material, dn: x } };
  }
  const fsRms = (f, dz) => { if (!f.n) return NaN; let s = 0; for (const [ax, ay, bx, by] of f.terms) { const x = ax + bx * dz, y = ay + by * dz; s += x * x + y * y; } return Math.sqrt(s / f.n); };
  function tolCriterion(p, rays, focus, st, mode, needPol) {
    const lost = [new Array(8).fill(NaN), 0], sys = buildSystem(p), ls = imageSurf(sys);
    if (!ls) return lost;
    const cache = new Map(), sums = [];
    let sR = 0, nR = 0, sD = 0, sL = 0, sT = 0, nOk = 0;
    if (mode) {
      // the batch tracer (as tolerance.rs criteria_batch): per field, the rays of each wavelength together
      const wls = [];
      for (const fr of rays) for (const r of fr) if (!wls.includes(r.wl)) wls.push(r.wl);
      const at = prepCache(sys), bsyss = wls.map((wl) => batchSystem(at(wl)));
      const unsupported = bsyss.map((b) => b.polUnsupported).find((x) => x);
      if (needPol && unsupported) throw new Error(unsupported);
      const pol = !unsupported, pts = rays.map(() => []);
      rays.forEach((fr, fi) => wls.forEach((wl, wi) => {
        const grp = fr.filter((r) => r.wl === wl);
        if (!grp.length) return;
        batchTrace(bsyss[wi], grp.map((r) => ({ r: r.r, k: r.k })), mode, pol).forEach((g, j) => {
          if (g.stop !== 'ok') return;
          const l = m3v(ls.rotT, [0, 1, 2].map((c) => (g.r[c][0] - ls.origin[c]) + g.r[c][1]));
          pts[fi].push([l[0], l[1], m3v(ls.rotT, g.k.map((c) => c[0] + c[1]))]);
          if (!pol) { sR = sD = sL = sT = NaN; nR = nOk = 1; }
          else if (g.pol && g.pol.hit) { const q = rayPol(polEndBatch(g), grp[j].k, st); if (Number.isFinite(q[0])) { sR += q[0] * q[0]; nR++; } sD += q[1]; sL += q[2]; sT += q[3]; nOk++; }
        });
      }));
      for (let fi = 0; fi < rays.length; fi++) {
        if (!pts[fi].length || 2 * pts[fi].length < rays[fi].length) return lost;
        sums.push(focusSums(pts[fi]));
      }
    }
    for (const fr of mode ? [] : rays) {
      const pts = [];
      for (const r of fr) {
        if (!cache.has(r.wl)) cache.set(r.wl, prepare(sys, r.wl));
        const path = trace(cache.get(r.wl), r.r, r.k);
        if (pathOk(path)) {
          const l = m3v(ls.rotT, vsub(path.end.r, ls.origin)); pts.push([l[0], l[1], m3v(ls.rotT, path.end.k)]);
          if (path.hits.length) { const q = rayPol(polEndPath(path), r.k, st); if (Number.isFinite(q[0])) { sR += q[0] * q[0]; nR++; } sD += q[1]; sL += q[2]; sT += q[3]; nOk++; }
        }
      }
      if (!pts.length || 2 * pts.length < fr.length) return lost;
      sums.push(focusSums(pts));
    }
    let dz = 0;
    if (focus) { let b = 0, c = 0; for (const s of sums) { b += s.b; c += s.c; } dz = c > 0 ? -b / c : 0; }
    const mean = (s, k) => (k > 0 ? s / k : NaN);
    return [[1000 * sums.reduce((t, s) => t + fsRms(s, dz), 0) / sums.length, Math.sqrt(mean(sR, nR)), mean(sD, nOk), mean(sL, nOk), mean(sT, nOk), 1000 * Math.max(0, ...sums.map((s) => fsRms(s, dz))), NaN, NaN], dz];
  }
  const tolMetricsJson = (m, ci) => Object.fromEntries(TOL_METRICS.map((k, i) => [k, nn(m[i])]).filter((_, i) => i < 6 || i === ci));
  function toleranceCmd(req) {
    const sys = buildSystem(req.prescription), n = Math.min(31, Math.max(3, Math.trunc((typeof req.n === 'number' ? req.n : 7))));
    if (req.compensator !== undefined && req.compensator !== null && req.compensator !== 'focus' && req.compensator !== 'none') throw new Error('unknown compensator ' + JSON.stringify(req.compensator) + ': "focus" or "none" (other compensators go in `compensators`)');
    const focus = req.compensator !== 'none', tl = tolStrict(req, 'tolerances', TOL_TOLS.map((t) => t[0])) || {};
    const [tr, tt, td, ta, tn, tc, ts, ed, et] = TOL_TOLS.map(([k, d]) => {
      const v = tl[k]; if (v === undefined || v === null) return d;
      if (typeof v !== 'number' || !(v >= 0)) throw new Error('tolerances: ' + k + ' must be a number ≥ 0');
      return v;
    });
    const cname = typeof req.criterion === 'string' ? req.criterion : 'rms_spot_um', ci = TOL_METRICS.indexOf(cname);
    if (ci < 0) throw new Error("unknown tolerance criterion '" + cname + "': one of " + TOL_METRICS.join(', '));
    const nu = typeof req.mtf_nu === 'number' && req.mtf_nu > 0 ? req.mtf_nu : null;
    if (ci === 7 && nu === null) throw new Error('the mtf criterion needs mtf_nu, the spatial frequency (cycles/mm)');
    const pn = whole(req.pupil_n) ? Math.max(3, req.pupil_n) | 1 : null;
    const mcIn = tolStrict(req, 'monte_carlo', ['trials', 'distribution', 'seed']) || {};
    const count = (k, d) => { const v = mcIn[k]; if (v === undefined || v === null) return d; if (!whole(v)) throw new Error('monte_carlo: ' + k + ' must be a whole number ≥ 0'); return v; };
    const trials = Math.min(2000, count('trials', 50)), seed = count('seed', 1);
    if (mcIn.distribution !== undefined && mcIn.distribution !== null && mcIn.distribution !== 'uniform' && mcIn.distribution !== 'normal') throw new Error('monte_carlo: unknown distribution ' + JSON.stringify(mcIn.distribution) + ': "uniform" or "normal"');
    const normal = mcIn.distribution === 'normal';
    const sg = ci === 4 || ci === 7 ? -1 : 1, st = inputState(req) || [[1, 0], [0, 0]];
    if (srcKind(req) === 'list') throw new Error('tolerancing needs a collimated beam or a point source, not a ray list');
    const nf = launches(req).length;
    if (!nf) throw new Error('no rays to trace');
    const rays = Array.from({ length: nf }, () => []);
    for (let fi = 0; fi < nf; fi++) {
      const la = launcher(req, sys, fi);
      for (const wl of wavelengths(req)) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const px = -1 + 2 * i / (n - 1), py = -1 + 2 * j / (n - 1);
        if (px * px + py * py <= 1 + 1e-12) { const r = la.ray(0.99 * px, 0.99 * py, wl); rays[fi].push({ r: r.r, k: r.k, wl }); }
      }
    }
    if (req.compensators !== undefined && req.compensators !== null && !Array.isArray(req.compensators)) throw new Error('bad compensators: expected a list');
    const comps = Array.isArray(req.compensators) ? req.compensators : [], citer = typeof req.compensator_iter === 'number' ? Math.floor(req.compensator_iter) : 5;
    // assembly shims (0.27): see tolerance.rs
    const steps = comps.map((v) => (typeof v.step === 'number' && v.step > 0 ? v.step : 0)), baseVals = comps.map((v) => getVar(req.prescription, v));
    const snap = (j, x) => (steps[j] > 0 ? baseVals[j] + Math.round((x - baseVals[j]) / steps[j]) * steps[j] : x);
    // with backend/precision the nominal compensation must succeed (see tolerance.rs)
    const batch = ['backend', 'precision'].some((k) => req[k] !== undefined && req[k] !== null);
    const compensate = (p, strict) => {
      if (!comps.length) return [p, []];
      const r = { cmd: 'optimize', prescription: p, variables: comps, max_iter: citer, operands: { spot_weight: 1 } };
      for (const k of ['wl', 'wavelengths', 'source', 'polarization', 'backend', 'precision']) if (req[k] !== undefined) r[k] = req[k];
      r.source = Object.assign({}, r.source || {}, { n: typeof req.compensator_rays === 'number' ? Math.trunc(req.compensator_rays) : 7, pattern: 'grid' });
      const q = JSON.parse(JSON.stringify(p));
      try { const out = optimize(r), vals = out.variables.map((v, j) => snap(j, v.value)); comps.forEach((v, j) => setVar(q, v, vals[j])); return [q, vals]; }
      catch (e) { if (strict) throw new Error('compensator: ' + e.message); return [q, comps.map((v) => getVar(p, v))]; }
    };
    // backend/precision: every build's figures through the batch tracer (tolerance.rs criteria_batch)
    const mode = batchModeOf(req), crit = (p) => {
      const [m, dz] = tolCriterion(p, rays, focus, st, mode, ci > 0 && ci < 5);
      if (ci < 6 || !Number.isFinite(m[0])) return m;
      // the wavefront or MTF of a build that is not lost, at its focus
      const q = tolRefocused(p, dz);
      if (ci === 7) { m[7] = MET.worstMtf({ wavelengths: req.wavelengths, weights: req.weights, n: pn || 21, m: 64 }, q, req.source, req.wl, nu); return m; }
      m[6] = 0;
      for (let fi = 0; fi < nf; fi++) {
        try { m[6] = Math.max(m[6], jonesPupil(Object.assign({}, req, { prescription: q }), pn || 11, fi, req.wl, null, null).rms_waves); } catch (e) { m[6] = NaN; }
        if (!Number.isFinite(m[6])) break;
      }
      return m;
    };
    const [pnom, cnom] = compensate(req.prescription, batch);
    const clone = () => JSON.parse(JSON.stringify(pnom));
    const nom = crit(pnom);
    if (!Number.isFinite(nom[0])) throw new Error('the nominal system loses every ray of a field');
    const nominal = nom[ci];
    if (!Number.isFinite(nominal)) throw new Error(cname + ' is undefined for the nominal system');
    const rows = req.prescription.rows, last = rows.length - 1, perts = [];
    rows.forEach((r, i) => {
      if (i === last || r.nonsequential) return;
      const add = (kind, tol) => perts.push({ row: i, kind, tol, rows: [] });
      if (typeof r.radius === 'number' && Number.isFinite(r.radius)) add('radius', tr);
      if (!(focus && i + 1 === last)) add('thickness', tt);
      add('decenter_x', td); add('decenter_y', td); add('tilt_x', ta); add('tilt_y', ta);
      const glassy = !r.mirror && index(r.material, req.wl)[0] > 1.01;
      if (glassy) add('index', tn);
      if (r.coating && flatten(r.coating.items).length > 0) add('coating', tc);
      if (glassy && !r.stress && !r.crystal) add('stress', ts);
    });
    // whole elements after the surfaces, so a Monte Carlo without them draws the same numbers
    const warnings = [];
    for (const [el, ok] of tolElements(req.prescription, req.wl)) {
      if (!ok) { if (ed > 0 || et > 0) warnings.push('the element on rows ' + (el[0] + 1) + ' to ' + (el[el.length - 1] + 1) + ' is not moved as a whole: a coordinate break or an absolute position is part of it'); continue; }
      for (const [kind, tol] of [['element_decenter_x', ed], ['element_decenter_y', ed], ['element_tilt_x', et], ['element_tilt_y', et]]) perts.push({ row: el[0], kind, tol, rows: el });
    }
    // per-row overrides (0.27): see tolerance.rs
    if (req.per_row !== undefined && req.per_row !== null) {
      if (!Array.isArray(req.per_row)) throw new Error('per_row must be a list of {row, kind, tol}');
      req.per_row.forEach((o, k) => {
        if (!isObj(o) || !whole(o.row) || typeof o.kind !== 'string' || !(typeof o.tol === 'number' && o.tol >= 0)) throw new Error('per_row ' + k + ': give row (from 0), kind and tol (≥ 0)');
        if (!TOL_KINDS.includes(o.kind)) throw new Error('per_row ' + k + ": unknown kind '" + o.kind + "': one of " + TOL_KINDS.join(', '));
        const q = perts.find((x) => x.row === o.row && x.kind === o.kind);
        if (q) q.tol = o.tol;
        else if (o.row >= last) throw new Error('per_row ' + k + ': row ' + (o.row + 1) + ' has no tolerances (the image, or past the end)');
        else throw new Error('per_row ' + k + ': row ' + (o.row + 1) + ' has no ' + o.kind + ' tolerance; it has ' + perts.filter((x) => x.row === o.row).map((x) => x.kind).join(', '));
      });
    }
    for (let k = perts.length - 1; k >= 0; k--) if (!(perts[k].tol > 0)) perts.splice(k, 1);
    // parallel parts (0.28, see planParts): `_part` computes one chunk of the sensitivity runs or of the
    // Monte Carlo trials and returns them raw; `_parts_in` supplies all of them back to finish as usual
    const part = req._part || null, pin = req._parts_in || null;
    const sensOne = (q) => {
      const pp = clone(); tolApply(pp, q, q.tol, q.kind === 'stress' ? 45 : 0); const mp = crit(compensate(pp)[0]);
      const pm = clone(); tolApply(pm, q, -q.tol, q.kind === 'stress' ? 45 : 0); const mm = crit(compensate(pm)[0]);
      return [mp, mm];
    };
    const trialOne = (k) => {
      // each trial draws from its own stream (0.28): the same numbers in any order, in both engines
      const rng = mulberry(itemSeed(seed, k)), pp = clone();
      for (const q of perts) {
        let x;
        if (normal) { const u1 = Math.max(rng(), 1e-300), u2 = rng(); x = 0.5 * q.tol * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); } else x = q.tol * (2 * rng() - 1);
        const ang = q.kind === 'stress' ? 180 * rng() : 0;
        tolApply(pp, q, x, ang);
      }
      const [pc, cv] = compensate(pp);
      return [crit(pc), cv];
    };
    if (part && (part.kind === 'sens' || part.kind === 'mc')) {
      const [a, b] = chunkRange(part.kind === 'sens' ? perts.length : trials, part.i, part.n), out = [];
      for (let k = a; k < b; k++) out.push(part.kind === 'sens' ? sensOne(perts[k]) : trialOne(k));
      return { _part_out: out };
    }
    // (`_mc_only`, set by tolerance_cost's verification: the trials alone, no table)
    const listed = req._mc_only === true ? [] : perts, sens = pin && pin.sens ? pin.sens : listed.map(sensOne);
    const table = []; let rss = 0;
    for (let qi = 0; qi < listed.length; qi++) {
      const q = perts[qi], [mp, mm] = sens[qi];
      const plus = mp[ci], minus = mm[ci];
      const dp = plus - nominal, dm = minus - nominal, worst = Number.isFinite(dp) && Number.isFinite(dm) ? Math.max(sg * dp, sg * dm) : Infinity;
      if (Number.isFinite(worst)) rss += Math.max(worst, 0) ** 2;
      const line = { row: q.row, name: rows[q.row].name || '', kind: q.kind, tolerance: q.tol, plus: nn(plus), minus: nn(minus), delta_plus: nn(dp), delta_minus: nn(dm), worst: nn(worst), metrics_plus: tolMetricsJson(mp, ci), metrics_minus: tolMetricsJson(mm, ci) };
      if (q.rows.length) line.rows = q.rows;
      table.push([worst, line]);
    }
    const tkey = (a) => (Number.isFinite(a) ? Math.round(a * 1e9) : Infinity);
    table.forEach((x, i) => { x.push(i); });
    table.sort((a, b) => { const ka = tkey(a[0]), kb = tkey(b[0]); return ka !== kb ? (kb > ka ? 1 : -1) : a[2] - b[2]; });
    rss = Math.sqrt(rss);
    const vals = [], all = [], moves = comps.map(() => []); let lost = 0;
    const mcRes = pin && pin.mc ? pin.mc : null;
    for (let k = 0; k < trials; k++) {
      const [m, cv] = mcRes ? mcRes[k] : trialOne(k), v = m[ci];
      if (Number.isFinite(m[0]) && Number.isFinite(v)) { vals.push(v); all.push(m); cv.forEach((x, j) => moves[j].push(x - cnom[j])); } else lost++;
    }
    const sorted = vals.slice().sort((a, b) => a - b), nv = sorted.length, pct = (p) => (nv ? sorted[Math.min(nv - 1, Math.round(p * (nv - 1)))] : NaN);
    const mean = nv ? sorted.reduce((a, b) => a + b, 0) / nv : NaN, sd = nv > 1 ? Math.sqrt(sorted.reduce((t, x) => t + (x - mean) ** 2, 0) / (nv - 1)) : 0;
    const metrics = {};
    TOL_METRICS.forEach((name, k) => {
      if (k >= 6 && k !== ci) return;
      const xs = all.map((m) => m[k]).filter(Number.isFinite).sort((a, b) => a - b), n2 = xs.length, mu = n2 ? xs.reduce((a, b) => a + b, 0) / n2 : NaN;
      const sdv = n2 > 1 ? Math.sqrt(xs.reduce((t, x) => t + (x - mu) ** 2, 0) / (n2 - 1)) : 0, q = (p) => (n2 ? xs[Math.min(n2 - 1, Math.round(p * (n2 - 1)))] : NaN);
      metrics[name] = { mean: nn(mu), std: nn(sdv), min: nn(q(0)), p10: nn(q(0.1)), p50: nn(q(0.5)), p90: nn(q(0.9)), max: nn(q(1)) };
    });
    const compJson = comps.map((v, j) => {
      const xs = moves[j], n2 = Math.max(xs.length, 1), mu = xs.reduce((a, b) => a + b, 0) / n2;
      const sdv = xs.length > 1 ? Math.sqrt(xs.reduce((t, x) => t + (x - mu) * (x - mu), 0) / (xs.length - 1)) : 0, mx = xs.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
      return { row: v.row, param: v.param, nominal: cnom[j], mean_move: mu, std_move: sdv, max_move: mx };
    });
    const out = { compensators: compJson, criterion: cname, compensator: focus ? 'focus' : 'none', nominal, nominal_metrics: tolMetricsJson(nom, ci), tolerances: { radius_frac: tr, thickness_mm: tt, decenter_mm: td, tilt_deg: ta, index: tn, coating_frac: tc, stress_nm_per_cm: ts, element_decenter_mm: ed, element_tilt_deg: et },
      perturbations: table.map((x) => x[1]), rss, estimated: nominal + sg * rss,
      monte_carlo: { trials, distribution: normal ? 'normal' : 'uniform', values: vals, lost, mean: nn(mean), std: nn(sd), min: nn(pct(0)), p50: nn(pct(0.5)), p90: nn(pct(0.9)), p98: nn(pct(0.98)), max: nn(pct(1)), metrics },
      rays_per_field: rays.map((r) => r.length) };
    if (ci === 7) out.mtf_nu = nu;
    if (ci === 7 && nominal < 0.1) warnings.push('the nominal MTF at ' + nu + ' cycles/mm is already ' + nominal.toFixed(3) + ': a fall from there says little, so choose a lower frequency');
    if (warnings.length) out.warnings = warnings;
    return out;
  }

  // ───────── polarization synthesis on the Poincaré sphere (mirrors polsynth.rs) ─────────
  const PS = (() => {
    const D2R = Math.PI / 180, PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37];
    const ident = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    function rot(a, t) {
      const s = Math.sin(t), c = Math.cos(t), k = 1 - c;
      return [[c + a[0] * a[0] * k, a[0] * a[1] * k - a[2] * s, a[0] * a[2] * k + a[1] * s],
        [a[1] * a[0] * k + a[2] * s, c + a[1] * a[1] * k, a[1] * a[2] * k - a[0] * s],
        [a[2] * a[0] * k - a[1] * s, a[2] * a[1] * k + a[0] * s, c + a[2] * a[2] * k]];
    }
    function mm(a, b) { const o = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]; return o; }
    const tr = (a) => [[a[0][0], a[1][0], a[2][0]], [a[0][1], a[1][1], a[2][1]], [a[0][2], a[1][2], a[2][2]]];
    const app = (a, v) => [a[0][0] * v[0] + a[0][1] * v[1] + a[0][2] * v[2], a[1][0] * v[0] + a[1][1] * v[1] + a[1][2] * v[2], a[2][0] * v[0] + a[2][1] * v[1] + a[2][2] * v[2]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const norm = (a) => Math.sqrt(dot(a, a));
    const ang = (a, b) => Math.atan2(norm(cross(a, b)), dot(a, b)) / D2R;
    function rotAngle(r) { const v = [(r[2][1] - r[1][2]) / 2, (r[0][2] - r[2][0]) / 2, (r[1][0] - r[0][1]) / 2]; return Math.atan2(norm(v), (r[0][0] + r[1][1] + r[2][2] - 1) / 2) / D2R; }
    const sumsq = (r) => { let s = 0; for (const x of r) s += x * x; return s; };
    const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
    function elRot(e, scale) {
      if (e.kind === 0) { const t = 2 * e.axis * D2R; return rot([Math.cos(t), Math.sin(t), 0], -e.ret * scale * D2R); }
      return rot([0, 0, 1], 2 * e.axis * D2R);
    }
    function elRotPart(e, t) {
      if (e.kind === 0) { const a = 2 * e.axis * D2R; return rot([Math.cos(a), Math.sin(a), 0], -e.ret * t * D2R); }
      return rot([0, 0, 1], 2 * e.axis * t * D2R);
    }
    const elAxis = (e) => { if (e.kind === 0) { const a = 2 * e.axis * D2R; return [Math.cos(a), Math.sin(a), 0]; } return [0, 0, 1]; };
    const elTurn = (e) => (e.kind === 0 ? e.ret : 2 * e.axis);
    function elJones(e, scale) {
      const s = Math.sin(e.axis * D2R), c = Math.cos(e.axis * D2R);
      if (e.kind === 0) {
        const h = 0.5 * e.ret * scale * D2R, em = [Math.cos(h), -Math.sin(h)], ep = [Math.cos(h), Math.sin(h)], off = sc(sub(em, ep), c * s);
        return [[add(sc(em, c * c), sc(ep, s * s)), off], [off, add(sc(em, s * s), sc(ep, c * c))]];
      }
      return [[[c, 0], [-s, 0]], [[s, 0], [c, 0]]];
    }
    function numOrFree(v) {
      if (v === undefined || v === null || v === 'free') return null;
      if (typeof v !== 'number') throw new Error('expected a number or "free", got ' + JSON.stringify(v));
      return v;
    }
    function parseSlot(v) {
      const lin = (ret, axis, label) => ({ kind: 0, ret, axis, lo: 0, hi: 360, label });
      if (typeof v === 'string') {
        const up = v.trim().toUpperCase();
        if (up === 'QWP') return lin(90, null, 'QWP');
        if (up === 'HWP') return lin(180, null, 'HWP');
        if (up === 'RETARDER') return lin(null, null, 'retarder');
        if (up === 'ROTATOR') return { kind: 1, ret: null, axis: null, lo: 0, hi: 180, label: 'rotator' };
        if (up === 'LCVR0') return lin(null, 0, 'LCVR@0°');
        if (up === 'LCVR45') return lin(null, 45, 'LCVR@45°');
        if (up === 'LCVR90') return lin(null, 90, 'LCVR@90°');
        const num = (x) => { const s = x.replace(/°+$/, ''), n = s === '' ? NaN : Number(s); if (!Number.isFinite(n)) throw new Error('bad element "' + v + '"'); return n; };
        if (up.startsWith('LCVR@')) { const a = num(up.slice(5)); return lin(null, a, 'LCVR@' + a + '°'); }
        if (up.startsWith('PLATE:')) { const d = num(up.slice(6)); return lin(d, null, d + '° plate'); }
        throw new Error('unknown element "' + v + '" (QWP, HWP, plate:δ, LCVR0, LCVR45, LCVR@θ, retarder, rotator)');
      }
      const t = v.type || 'linear';
      if (t === 'rotator') return { kind: 1, ret: null, axis: numOrFree(v.rotation_deg), lo: 0, hi: 180, label: typeof v.label === 'string' ? v.label : 'rotator' };
      if (t !== 'linear') throw new Error('unknown element type "' + t + '" (linear or rotator)');
      const ret = numOrFree(v.retardance_deg), axis = numOrFree(v.axis_deg), lo = typeof v.min_deg === 'number' ? v.min_deg : 0, hi = typeof v.max_deg === 'number' ? v.max_deg : lo + 360;
      if (hi <= lo) throw new Error('element max_deg must exceed min_deg');
      let label = v.label;
      if (typeof label !== 'string') label = ret !== null && axis === null ? ret + '° plate' : ret === null && axis !== null ? 'variable retarder @' + axis + '°' : ret === null ? 'retarder' : ret + '° plate @' + axis + '°';
      return { kind: 0, ret, axis, lo, hi, label };
    }
    function params(slots) {
      const ps = [];
      slots.forEach((s, i) => {
        if (s.kind === 0) {
          if (s.ret === null) ps.push({ slot: i, kind: 'ret', lo: s.lo, hi: s.hi, period: 360 });
          if (s.axis === null) ps.push({ slot: i, kind: 'axis', lo: 0, hi: 180, period: 180 });
        } else if (s.axis === null) ps.push({ slot: i, kind: 'rot', lo: 0, hi: 180, period: 180 });
      });
      return ps;
    }
    function build(slots, ps, x) {
      const els = slots.map((s) => ({ kind: s.kind, ret: s.ret === null ? 0 : s.ret, axis: s.axis === null ? 0 : s.axis }));
      ps.forEach((p, i) => { if (p.kind === 'ret') els[p.slot].ret = x[i]; else els[p.slot].axis = x[i]; });
      return els;
    }
    function seqRot(els, scale, order) {
      let r = ident();
      for (const e of els) { const e2 = { kind: e.kind, ret: e.kind === 0 ? e.ret + 360 * order : e.ret, axis: e.axis }; r = mm(elRot(e2, scale), r); }
      return r;
    }
    function residual(goal, els) {
      if (goal.kind === 'op') { const r = seqRot(els, 1, 0), o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push(r[i][j] - goal.t[i][j]); return o; }
      if (goal.kind === 'state') { const s = app(seqRot(els, 1, 0), goal.a); return [s[0] - goal.b[0], s[1] - goal.b[1], s[2] - goal.b[2]]; }
      const o = [];
      for (const scl of goal.scales) { const r = seqRot(els, scl, goal.order); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push(r[i][j] - goal.t[i][j]); }
      return o;
    }
    function solveLin(a, b) {
      const n = b.length; a = a.map((r) => r.slice()); b = b.slice();
      for (let col = 0; col < n; col++) {
        let piv = col;
        for (let row = col + 1; row < n; row++) if (Math.abs(a[row][col]) > Math.abs(a[piv][col])) piv = row;
        if (Math.abs(a[piv][col]) < 1e-300) return null;
        let t = a[col]; a[col] = a[piv]; a[piv] = t; t = b[col]; b[col] = b[piv]; b[piv] = t;
        for (let row = col + 1; row < n; row++) { const f = a[row][col] / a[col][col]; for (let k = col; k < n; k++) a[row][k] -= f * a[col][k]; b[row] -= f * b[col]; }
      }
      const x = new Array(n).fill(0);
      for (let row = n - 1; row >= 0; row--) { let s = b[row]; for (let k = row + 1; k < n; k++) s -= a[row][k] * x[k]; x[row] = s / a[row][row]; }
      return x;
    }
    function jacobian(res, x, m) {
      const n = x.length, h = 1e-6, jac = [];
      for (let i = 0; i < m; i++) jac.push(new Array(n).fill(0));
      for (let k = 0; k < n; k++) {
        const xp = x.slice(); xp[k] += h; const xm = x.slice(); xm[k] -= h;
        const rp = res(xp), rm = res(xm);
        for (let i = 0; i < m; i++) jac[i][k] = (rp[i] - rm[i]) / (2 * h);
      }
      return jac;
    }
    function lm(res, x0, iters) {
      const n = x0.length; let x = x0, r = res(x), cost = sumsq(r), lam = 1e-3;
      for (let it = 0; it < iters; it++) {
        if (cost < 1e-30) break;
        const m = r.length, jac = jacobian(res, x, m), a = [], g = new Array(n).fill(0);
        for (let i = 0; i < n; i++) {
          a.push(new Array(n).fill(0));
          for (let j = 0; j < n; j++) { let s = 0; for (let q = 0; q < m; q++) s += jac[q][i] * jac[q][j]; a[i][j] = s; }
          let s = 0; for (let q = 0; q < m; q++) s += jac[q][i] * r[q]; g[i] = s;
        }
        let improved = false;
        while (lam < 1e12) {
          const b = a.map((row) => row.slice());
          for (let i = 0; i < n; i++) b[i][i] += lam * a[i][i] + 1e-15;
          const d = solveLin(b, g.map((v) => -v));
          if (d) {
            const xn = x.map((v, i) => v + d[i]), rn = res(xn), cn = sumsq(rn);
            if (cn < cost) { x = xn; r = rn; cost = cn; lam = Math.max(lam / 3, 1e-12); improved = true; break; }
          }
          lam *= 4;
        }
        if (!improved) break;
      }
      return [x, cost];
    }
    function polish(res, x0) {
      const n = x0.length;
      const grad = (x) => { const r = res(x), jac = jacobian(res, x, r.length), o = []; for (let k = 0; k < n; k++) { let s = 0; for (let q = 0; q < r.length; q++) s += 2 * jac[q][k] * r[q]; o.push(s); } return o; };
      let x = x0, cost = sumsq(res(x));
      if (n === 0) return [x, cost];
      let g = grad(x);
      for (let it = 0; it < 20; it++) {
        const h = 1e-4, hm = [];
        for (let i = 0; i < n; i++) hm.push(new Array(n).fill(0));
        for (let k = 0; k < n; k++) {
          const xp = x.slice(); xp[k] += h; const xm = x.slice(); xm[k] -= h;
          const gp = grad(xp), gm = grad(xm);
          for (let i = 0; i < n; i++) hm[i][k] = (gp[i] - gm[i]) / (2 * h);
        }
        for (let i = 0; i < n; i++) for (let k = 0; k < i; k++) { const a = 0.5 * (hm[i][k] + hm[k][i]); hm[i][k] = a; hm[k][i] = a; }
        const d = solveLin(hm, g.map((v) => -v));
        if (!d) break;
        const xn = x.map((v, i) => v + d[i]), cn = sumsq(res(xn)), gn = grad(xn);
        if (!(cn <= cost * (1 + 1e-14) + 1e-300) || !(sumsq(gn) < sumsq(g))) break;
        const step = Math.sqrt(sumsq(d));
        x = xn; cost = cn; g = gn;
        if (step < 1e-10) break;
      }
      return [x, cost];
    }
    function cmpKey(ka, xa, kb, xb) {
      if (Math.abs(ka - kb) > 1e-9 * Math.max(Math.abs(ka), Math.abs(kb), 1)) return ka < kb ? -1 : 1;
      for (let i = 0; i < Math.min(xa.length, xb.length); i++) if (Math.abs(xa[i] - xb[i]) > 1e-6) return xa[i] < xb[i] ? -1 : 1;
      return 0;
    }
    function halton(i, b) { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }
    function wrap(v, p) { let w = v % p; if (w < 0) w += p; if (p - w < 1e-9) w = 0; return w; }
    function canon(ps, x) {
      const o = [];
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i], v = x[i];
        if (p.kind === 'ret') {
          const w = wrap(v, 360); let pick = null;
          for (let k = -2; k <= 2; k++) { const c_ = w + 360 * k; if (c_ >= p.lo - 1e-9 && c_ <= p.hi + 1e-9) { pick = c_; break; } }
          if (pick === null) return null;
          o.push(pick);
        } else o.push(wrap(v, p.period));
      }
      return o;
    }
    function same(ps, a, b, tol) { for (let i = 0; i < ps.length; i++) { const d = wrap(a[i] - b[i], ps[i].period); if (Math.min(d, ps[i].period - d) > tol) return false; } return true; }
    function rank(jac, n) {
      const m = jac.length, cols = [];
      for (let k = 0; k < n; k++) cols.push(jac.map((row) => row[k]));
      let big = 0; for (const c_ of cols) big = Math.max(big, Math.sqrt(sumsq(c_)));
      if (big === 0) return 0;
      const basis = [];
      for (const c_ of cols) {
        for (const q of basis) { let s = 0; for (let i = 0; i < m; i++) s += q[i] * c_[i]; for (let i = 0; i < m; i++) c_[i] -= s * q[i]; }
        const l = Math.sqrt(sumsq(c_));
        if (l > 1e-7 * big) basis.push(c_.map((v) => v / l));
      }
      return basis.length;
    }
    const stateErr = (goal, r) => (goal.kind === 'state' ? ang(app(r, goal.a), goal.b) : rotAngle(mm(r, tr(goal.t))));
    function pathOf(els, start, n) {
      const pts = [start]; let cur = start, len = 0;
      for (const e of els) {
        const a = elAxis(e), c_ = clamp(dot(a, cur), -1, 1);
        len += Math.abs(elTurn(e)) * Math.sqrt(Math.max(1 - c_ * c_, 0));
        for (let k = 1; k <= n; k++) pts.push(app(elRotPart(e, k / n), cur));
        cur = app(elRot(e, 1), cur);
        pts[pts.length - 1] = cur;
      }
      return [pts, len];
    }
    function solidAngle(pts) {
      const a = pts[0]; let om = 0;
      for (let i = 1; i < pts.length - 1; i++) { const b = pts[i], c_ = pts[i + 1], num = dot(a, cross(b, c_)), den = 1 + dot(a, b) + dot(b, c_) + dot(c_, a); om += 2 * Math.atan2(num, den); }
      return om;
    }
    function slerpEdge(a, b, n) {
      const th = Math.atan2(norm(cross(a, b)), dot(a, b)), o = [];
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        if (th < 1e-12) { o.push(b); continue; }
        const s0 = Math.sin((1 - t) * th) / Math.sin(th), s1 = Math.sin(t * th) / Math.sin(th);
        o.push([s0 * a[0] + s1 * b[0], s0 * a[1] + s1 * b[1], s0 * a[2] + s1 * b[2]]);
      }
      return o;
    }
    function sens(goal, els) {
      const probes = goal.kind === 'state' ? [goal.a] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]], r0 = seqRot(els, 1, 0);
      const dev = (r) => { let m = 0; for (const p of probes) m = Math.max(m, ang(app(r, p), app(r0, p))); return m; };
      let sa = 0, sr = 0;
      for (let i = 0; i < els.length; i++) {
        if (els[i].kind !== 0) continue;
        const h = 1e-3;
        let e = els.map((x) => ({ ...x })); e[i].axis += h;
        let d = dev(seqRot(e, 1, 0)) / h; sa += d * d;
        e = els.map((x) => ({ ...x })); e[i].ret *= 1.001;
        d = dev(seqRot(e, 1, 0)) * 10; sr += d * d;
      }
      return [Math.sqrt(sa), Math.sqrt(sr)];
    }
    function solJson(goal, slots, els, ctx, cost, family) {
      const r = seqRot(els, 1, 0); let jt = [[ONE, ZERO], [ZERO, ONE]]; const jl = [];
      for (const e of els) { const j = elJones(e, 1); jt = m2mul(j, jt); jl.push(j); }
      const mu = jonesToMueller(jt); let chk = 0;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) chk = Math.max(chk, Math.abs(mu[i + 1][j + 1] / mu[0][0] - r[i][j]));
      const start = goal.kind === 'state' ? goal.a : ctx.probe, [path, len] = pathOf(els, start, 24);
      const elements = slots.map((s, i) => { const e = els[i]; return e.kind === 0 ? { label: s.label, type: 'linear', retardance_deg: e.ret, axis_deg: e.axis, free: [s.ret === null, s.axis === null] } : { label: s.label, type: 'rotator', rotation_deg: e.axis, free: [s.axis === null] }; });
      const [sa, sr] = sens(goal, els), err = stateErr(goal, r);
      let tot = 0; for (const e of els) if (e.kind === 0) tot += Math.abs(e.ret);
      const o = { elements, error_deg: err, residual: Math.sqrt(cost), family_dim: family, jones: jt, element_jones: jl, mueller: mu, mueller_check: chk, path, path_length_deg: len / 1,
        axis_sensitivity_deg_per_deg: sa, retardance_sensitivity_deg_per_pct: sr, total_retardance_deg: tot };
      if (goal.kind === 'state') {
        const [fine] = pathOf(els, goal.a, 128), end = fine[fine.length - 1];
        for (const p of slerpEdge(end, goal.a, 128)) fine.push(p);
        const om = solidAngle(fine);
        o.solid_angle_sr = om; o.geometric_phase_deg = -om / 2 / D2R;
      }
      let key = sa + len * 1e-6;
      if (ctx.scales.length) {
        const errs = []; let mx = 0, ss = 0;
        for (const [, s] of ctx.scales) { const e = stateErr(goal, seqRot(els, s, ctx.order)); mx = Math.max(mx, e); ss += e * e; errs.push(e); }
        o.chromatic = { wl: ctx.scales.map((x) => x[0]), error_deg: errs, max_deg: mx, rms_deg: Math.sqrt(ss / ctx.scales.length) };
        key = mx * 1e3 + sa + len * 1e-6;
      }
      return [o, key];
    }
    function parseState(v) {
      if (typeof v === 'string') {
        const m = { H: [1, 0, 0], V: [-1, 0, 0], D: [0, 1, 0], '+45': [0, 1, 0], A: [0, -1, 0], '-45': [0, -1, 0], R: [0, 0, 1], RCP: [0, 0, 1], L: [0, 0, -1], LCP: [0, 0, -1] }[v.toUpperCase()];
        if (!m) throw new Error('unknown state "' + v + '" (H, V, D, A, R, L)');
        return m;
      }
      let raw;
      if (Array.isArray(v)) { if (!v.every((x) => typeof x === 'number')) throw new Error('states are numbers'); raw = v; }
      else if (v && typeof v === 'object' && (v.azimuth_deg !== undefined || v.ellipticity_deg !== undefined)) {
        const p = (typeof v.azimuth_deg === 'number' ? v.azimuth_deg : 0) * D2R, x = (typeof v.ellipticity_deg === 'number' ? v.ellipticity_deg : 0) * D2R;
        raw = [Math.cos(2 * x) * Math.cos(2 * p), Math.cos(2 * x) * Math.sin(2 * p), Math.sin(2 * x)];
      } else throw new Error('a state is a name (H, V, D, A, R, L), [s1, s2, s3], [S0, S1, S2, S3] or {azimuth_deg, ellipticity_deg}');
      let s;
      if (raw.length === 3) s = raw; else if (raw.length === 4) s = raw.slice(1); else throw new Error('a Stokes state has 3 or 4 components');
      const l = norm(s);
      if (!(l > 1e-12)) throw new Error('the state is unpolarized: it has no point on the sphere');
      return [s[0] / l, s[1] / l, s[2] / l];
    }
    function retarderOfMueller(m) {
      const lc = luChipman(m);
      if (!lc || !lc.mr) throw new Error('the matrix has no retarder part (zero transmission or a perfect polarizer)');
      const mr = lc.mr;
      return [[mr[1][1], mr[1][2], mr[1][3]], [mr[2][1], mr[2][2], mr[2][3]], [mr[3][1], mr[3][2], mr[3][3]]];
    }
    function parseJones(v) {
      const g = (i, k) => {
        const z = v && v[i] ? v[i][k] : undefined;
        if (Array.isArray(z) && typeof z[0] === 'number' && typeof z[1] === 'number') return [z[0], z[1]];
        if (typeof z === 'number') return [z, 0];
        throw new Error('jones is [[[re, im], [re, im]], [[re, im], [re, im]]]');
      };
      return [[g(0, 0), g(0, 1)], [g(1, 0), g(1, 1)]];
    }
    function parseElements(v) {
      if (!Array.isArray(v)) throw new Error('sequence is a list of elements');
      return v.map((e) => {
        const s = parseSlot(e);
        if (s.kind === 0) {
          if (s.ret === null) throw new Error('sequence elements need numeric retardance_deg');
          if (s.axis === null) throw new Error('sequence elements need numeric axis_deg');
          return { kind: 0, ret: s.ret, axis: s.axis };
        }
        if (s.axis === null) throw new Error('sequence rotators need numeric rotation_deg');
        return { kind: 1, ret: 0, axis: s.axis };
      });
    }
    function parseOp(v) {
      v = v || {};
      let r;
      if (v.jones !== undefined && v.jones !== null) r = retarderOfMueller(jonesToMueller(parseJones(v.jones)));
      else if (Array.isArray(v.mueller)) {
        const a = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((k) => { const x = v.mueller[i] ? v.mueller[i][k] : undefined; if (typeof x !== 'number') throw new Error('mueller is a 4 × 4 array of numbers'); return x; }));
        r = retarderOfMueller(a);
      } else if (v.retarder && typeof v.retarder === 'object' && !Array.isArray(v.retarder)) {
        const rt = v.retarder, d = rt.retardance_deg;
        if (typeof d !== 'number') throw new Error('retarder needs retardance_deg');
        let f;
        if (Array.isArray(rt.fast_axis)) {
          const s = rt.fast_axis.filter((x) => typeof x === 'number');
          if (s.length !== 3) throw new Error('fast_axis is [s1, s2, s3]');
          const l = norm(s); if (!(l > 0)) throw new Error('fast_axis is zero');
          f = [s[0] / l, s[1] / l, s[2] / l];
        } else f = parseState({ azimuth_deg: typeof rt.azimuth_deg === 'number' ? rt.azimuth_deg : 0, ellipticity_deg: typeof rt.ellipticity_deg === 'number' ? rt.ellipticity_deg : 0 });
        r = rot(f, -d * D2R);
      } else if (typeof v.rotation_deg === 'number') r = rot([0, 0, 1], 2 * v.rotation_deg * D2R);
      else if (Array.isArray(v.sequence)) r = seqRot(parseElements(v.sequence), 1, 0);
      else throw new Error('give the target as jones, mueller, retarder {retardance_deg, fast_axis | azimuth_deg, ellipticity_deg}, rotation_deg or sequence');
      if (v.invert === true) r = tr(r);
      return r;
    }
    function opJson(r) {
      const m = [[1, 0, 0, 0], [0, r[0][0], r[0][1], r[0][2]], [0, r[1][0], r[1][1], r[1][2]], [0, r[2][0], r[2][1], r[2][2]]], lc = luChipman(m);
      if (!lc) return { rotation_matrix: r };
      const f = lc.rvec, ok = Number.isFinite(f[0]);
      return { retardance_deg: lc.ret / D2R, fast_axis: ok ? f : null,
        fast_azimuth_deg: ok && Math.abs(f[0]) + Math.abs(f[1]) > 1e-12 ? 0.5 * Math.atan2(f[1], f[0]) / D2R : null,
        fast_ellipticity_deg: ok ? 0.5 * Math.asin(clamp(f[2], -1, 1)) / D2R : null,
        linear_retardance_deg: lc.linRet / D2R, linear_axis_deg: Number.isFinite(lc.linAxis) ? lc.linAxis / D2R : null, rotation_deg: lc.rotation / D2R, rotation_matrix: r };
    }
    function templateList(req, def) {
      if (Array.isArray(req.templates)) {
        const o = req.templates.map((t) => {
          if (!Array.isArray(t)) throw new Error('templates is a list of element lists');
          if (!t.length || t.length > 8) throw new Error('a template has 1 to 8 elements');
          return t.map(parseSlot);
        });
        if (!o.length) throw new Error('templates is empty');
        return o;
      }
      return def.map((t) => t.map(parseSlot));
    }
    function specJson(slots) {
      return slots.map((s) => (s.kind === 0 ? { label: s.label, type: 'linear', retardance_deg: s.ret === null ? 'free' : s.ret, axis_deg: s.axis === null ? 'free' : s.axis } : { label: s.label, type: 'rotator', rotation_deg: s.axis === null ? 'free' : s.axis }));
    }
    function familyPins(jac, n, fam) {
      const r = rank(jac.map((row) => row.slice()), n); let keep = []; for (let i = 0; i < n; i++) keep.push(i);
      const pins = [];
      for (let i = 0; i < n; i++) {
        if (pins.length === fam) break;
        const trial = keep.filter((k) => k !== i), sub = jac.map((row) => trial.map((k) => row[k]));
        if (rank(sub, trial.length) === r) { keep = trial; pins.push(i); }
      }
      return pins;
    }
    function search(res, ps, fixed, starts) {
      const n = ps.length, keep = [];
      for (let i = 0; i < n; i++) if (!fixed.some((f) => f[0] === i)) keep.push(i);
      const base = new Array(n).fill(0); for (const f of fixed) base[f[0]] = f[1];
      const full = (y) => { const z = base.slice(); keep.forEach((k, j) => { z[k] = y[j]; }); return z; }, sub = (y) => res(full(y));
      const conv = [], other = [], ns = !keep.length ? 1 : starts > 0 ? starts : clamp(12 * keep.length, 12, 96);
      for (let k = 0; k < ns; k++) {
        const y0 = keep.map((i) => ps[i].lo + (ps[i].hi - ps[i].lo) * halton(k + 1, PRIMES[i % PRIMES.length])), [y, c_] = lm(sub, y0, 100);
        if (c_ <= 1e-18) { const cx = canon(ps, full(y)); if (cx && !conv.some(([z]) => same(ps, z, cx, 1e-4))) conv.push([cx, c_]); }
        else { const [yp, cp] = polish(sub, y), x = full(yp), cx = canon(ps, x); other.push([cx || x, cp]); }
      }
      return [conv, other];
    }
    function closest(near) {
      let cmin = Infinity; for (const v of near) cmin = Math.min(cmin, v[1]);
      let pick = null;
      for (const [x, c_] of near) if (c_ <= cmin * (1 + 1e-6) + 1e-20 && (!pick || cmpKey(0, x, 0, pick[0]) < 0)) pick = [x.slice(), c_];
      return pick;
    }
    function pinGrid(ps, pins) {
      const step = pins.length === 1 ? 15 : 45; let combos = [[]];
      for (const p of pins) {
        const vals = []; for (let v = ps[p].lo; v < ps[p].hi - 1e-9; v += step) vals.push(v);
        const next = []; for (const c_ of combos) for (const v of vals) next.push(c_.concat([[p, v]]));
        combos = next;
      }
      return combos;
    }
    function runTemplate(goal, slots, ctx, starts, max) {
      const ps = params(slots), label = slots.map((s) => s.label).join(' → '), res = (x) => residual(goal, build(slots, ps, x)), nfree = ps.length, found = [], tol = 1e-18;
      let best = null;
      if (nfree === 0) { const c_ = sumsq(res([])); if (c_ <= tol) found.push([[], c_]); else best = [[], c_]; }
      else {
        const [conv, near] = search(res, ps, [], starts);
        const at = conv.length ? conv[0][0].slice() : (closest(near) || [null])[0];
        let fam = 0, pins = [];
        if (at) { const jac = jacobian(res, at, res(at).length); fam = nfree - rank(jac.map((row) => row.slice()), nfree); if (fam > 0) pins = familyPins(jac, nfree, fam); }
        if (fam > 0 && pins.length === fam) {
          const near2 = [];
          for (const combo of pinGrid(ps, pins)) {
            const [c2, o2] = search(res, ps, combo, starts);
            for (const [x, c_] of c2) if (!found.some(([y]) => same(ps, y, x, 1e-4))) found.push([x, c_]);
            for (const o of o2) near2.push(o);
          }
          if (!found.length) best = closest(near2) || closest(near);
        } else {
          for (const v of conv) found.push(v);
          if (!found.length) best = closest(near);
        }
      }
      const spec = specJson(slots);
      if (!found.length) {
        const [x, c_] = best, cx = canon(ps, x), els = build(slots, ps, cx || x), [s] = solJson(goal, slots, els, ctx, c_, 0);
        return { template: label, elements: spec, free_parameters: nfree, reachable: false, solutions: [], closest: s };
      }
      const sols = found.map(([x, c_]) => { const els = build(slots, ps, x), fam = nfree === 0 ? 0 : nfree - rank(jacobian(res, x, res(x).length), nfree); const [v, k] = solJson(goal, slots, els, ctx, c_, fam); return [v, k, x]; });
      const nFound = sols.length;
      sols.sort((a, b) => cmpKey(a[1], a[2], b[1], b[2]));
      let fam = 0; for (const s of sols) fam = Math.max(fam, s[0].family_dim);
      return { template: label, elements: spec, free_parameters: nfree, reachable: true, family_dim: fam, found: nFound, solutions: sols.slice(0, max).map((s) => s[0]) };
    }
    function chromaCtx(req, probe) {
      const ctx = { probe, scales: [], order: 0 };
      if (Array.isArray(req.band)) {
        const a = req.band[0], z = req.band[1];
        if (typeof a !== 'number' || typeof z !== 'number') throw new Error('band is [from, to] (µm)');
        const wl0 = typeof req.wl === 'number' ? req.wl : 0.5 * (a + z), k = clamp(Number.isInteger(req.band_points) && req.band_points >= 0 ? req.band_points : 11, 2, 101);
        for (let i = 0; i < k; i++) { const l = a + (z - a) * i / (k - 1); ctx.scales.push([l, wl0 / l]); }
      }
      return ctx;
    }
    function summary(templates) {
      const all = [];
      templates.forEach((t, ti) => (t.solutions || []).forEach((s, si) => {
        const key = (s.chromatic ? s.chromatic.max_deg : 0) * 1e3 + s.axis_sensitivity_deg_per_deg;
        all.push([key, s.elements.length, ti, si]);
      }));
      all.sort((a, b) => (a[1] !== b[1] ? a[1] - b[1] : cmpKey(a[0], [a[2], a[3]], b[0], [b[2], b[3]])));
      return all.slice(0, 8).map((x) => ({ template: x[2], solution: x[3], name: templates[x[2]].template }));
    }
    const OP_T = [['QWP', 'HWP', 'QWP'], ['QWP', 'QWP', 'HWP'], ['LCVR0', 'LCVR45', 'LCVR0'], ['LCVR45', 'LCVR0', 'LCVR45'], ['retarder', 'rotator'], ['retarder'], ['HWP', 'HWP']];
    const ST_T = [['retarder'], ['QWP'], ['HWP'], ['LCVR0'], ['LCVR45'], ['rotator'], ['QWP', 'HWP'], ['HWP', 'QWP'], ['QWP', 'QWP'], ['LCVR0', 'LCVR45'], ['LCVR45', 'LCVR0']];
    const uint = (v, d) => (Number.isInteger(v) && v >= 0 ? v : d);
    function solveAll(goal, req, def, ctx) {
      const ts = templateList(req, def), starts = uint(req.starts, 0), max = clamp(uint(req.max_solutions, 6), 1, 64);
      return ts.map((t) => runTemplate(goal, t, ctx, starts, max));
    }
    function achromat(req) {
      const target = parseOp(req.target), b = req.band;
      if (!Array.isArray(b)) throw new Error('achromat needs band [from, to] (µm)');
      const a = b[0], z = b[1];
      if (typeof a !== 'number' || typeof z !== 'number') throw new Error('band is [from, to]');
      if (!(z > a && a > 0)) throw new Error('band must be increasing and positive');
      const wl0 = typeof req.wl === 'number' ? req.wl : 0.5 * (a + z), k = clamp(uint(req.band_points, 11), 3, 101), order = typeof req.order === 'number' ? req.order : 0;
      const wls = []; for (let i = 0; i < k; i++) wls.push(a + (z - a) * i / (k - 1));
      let scales;
      if (req.plate && typeof req.plate === 'object' && !Array.isArray(req.plate)) {
        const no = req.plate.no, ne = req.plate.ne, bi = (l) => (index(ne, l)[0] - index(no, l)[0]) / l, b0 = bi(wl0);
        if (!(Math.abs(b0) > 0)) throw new Error('the plate has no birefringence at wl');
        scales = wls.map((l) => bi(l) / b0);
      } else scales = wls.map((l) => wl0 / l);
      let slots;
      if (Array.isArray(req.templates)) slots = templateList(req, [])[0];
      else {
        const n = clamp(uint(req.plates, 3), 1, 8);
        const rets = Array.isArray(req.retardance_deg) ? req.retardance_deg.filter((x) => typeof x === 'number') : new Array(n).fill(typeof req.retardance_deg === 'number' ? req.retardance_deg : 180);
        if (rets.length !== n) throw new Error('retardance_deg lists one value per plate');
        slots = rets.map((d) => parseSlot('plate:' + d));
      }
      const ps = params(slots);
      if (!ps.length) throw new Error('achromat needs at least one free parameter');
      const goal = { kind: 'achro', t: target, scales, order }, res = (x) => residual(goal, build(slots, ps, x));
      let ns = uint(req.starts, 0); ns = ns > 0 ? ns : clamp(16 * ps.length, 16, 128);
      const found = [];
      for (let kk = 0; kk < ns; kk++) {
        const x0 = ps.map((p, i) => p.lo + (p.hi - p.lo) * halton(kk + 1, PRIMES[i % PRIMES.length])), [xl] = lm(res, x0, 200), [x, c_] = polish(res, xl), cx = canon(ps, x);
        if (!cx) continue;
        const f = found.find(([y]) => same(ps, y, cx, 1e-3));
        if (f) { if (c_ < f[1]) f[1] = c_; } else found.push([cx, c_]);
      }
      found.sort((p, q) => cmpKey(p[1], p[0], q[1], q[0]));
      const curve = (els) => { const e = scales.map((s) => rotAngle(mm(seqRot(els, s, order), tr(target)))); let mx = 0, s2 = 0; for (const v of e) { mx = Math.max(mx, v); s2 += v * v; } return [e, mx, Math.sqrt(s2 / e.length)]; };
      const ctx = { probe: [1, 0, 0], scales: wls.map((l, i) => [l, scales[i]]), order }, max = clamp(uint(req.max_solutions, 4), 1, 32);
      const sols = found.slice(0, max).map(([x, c_]) => {
        const els = build(slots, ps, x), [s] = solJson({ kind: 'op', t: target }, slots, els, ctx, c_, 0), [e, mx, rms] = curve(els);
        s.band = { wl: wls, error_deg: e, max_deg: mx, rms_deg: rms, operator: scales.map((sc_) => opJson(seqRot(els, sc_, order))) };
        return s;
      });
      const t = opJson(target);
      let reference = null;
      if (typeof t.linear_axis_deg === 'number' && typeof t.rotation_deg === 'number' && Math.abs(t.rotation_deg) < 1e-6) {
        const el = [{ kind: 0, ret: typeof t.linear_retardance_deg === 'number' ? t.linear_retardance_deg : 0, axis: t.linear_axis_deg }], [e, mx, rms] = curve(el);
        reference = { elements: [{ type: 'linear', retardance_deg: el[0].ret, axis_deg: t.linear_axis_deg }], error_deg: e, max_deg: mx, rms_deg: rms };
      }
      return { mode: 'achromat', target: t, wl: wl0, order, wavelengths: wls, retardance_scale: scales, solutions: sols, single_plate: reference, starts: ns };
    }
    function compensate(req) {
      const jr = { ...req, cmd: 'jones_pupil', n: uint(req.n, 11) }; delete jr.parallel;
      const jp = call(jr);
      if (jp && jp.error) throw new Error(jp.error);
      if (!Array.isArray(jp.points)) throw new Error('jones_pupil returned no points');
      const js = [];
      for (const p of jp.points) { if (!p.jones) continue; js.push([typeof p.px === 'number' ? p.px : 0, typeof p.py === 'number' ? p.py : 0, parseJones(p.jones)]); }
      if (!js.length) throw new Error('no ray reached the image');
      let ci = 0;
      for (let i = 1; i < js.length; i++) if (js[i][0] * js[i][0] + js[i][1] * js[i][1] < js[ci][0] * js[ci][0] + js[ci][1] * js[ci][1]) ci = i;
      const rsys = retarderOfMueller(jonesToMueller(js[ci][2])), preserve = req.preserve === undefined || req.preserve === null ? null : parseState(req.preserve);
      const goal = preserve ? { kind: 'state', a: app(rsys, preserve), b: preserve } : { kind: 'op', t: tr(rsys) };
      const ctx = chromaCtx(req, [1, 0, 0]), temps = solveAll(goal, req, preserve ? ST_T : OP_T, ctx);
      const stats = (jc) => {
        let ss = 0, mx = 0, n = 0, es = 0, emx = 0;
        for (const [, , j] of js) {
          const jj = m2mul(jc, j), r = retardance(jj) / D2R;
          if (Number.isFinite(r)) { ss += r * r; mx = Math.max(mx, r); n += 1; }
          if (preserve) {
            const m = jonesToMueller(jj), s = preserve;
            const o = [m[1][0] + m[1][1] * s[0] + m[1][2] * s[1] + m[1][3] * s[2], m[2][0] + m[2][1] * s[0] + m[2][2] * s[1] + m[2][3] * s[2], m[3][0] + m[3][1] * s[0] + m[3][2] * s[1] + m[3][3] * s[2]];
            const e = ang(o, s); es += e * e; emx = Math.max(emx, e);
          }
        }
        const o = { retardance_rms_deg: n > 0 ? Math.sqrt(ss / n) : NaN, retardance_max_deg: mx, samples: js.length };
        if (preserve) { o.state_error_rms_deg = Math.sqrt(es / js.length); o.state_error_max_deg = emx; }
        return o;
      };
      const before = stats([[ONE, ZERO], [ZERO, ONE]]);
      for (const t of temps) for (const s of t.solutions || []) s.pupil_after = stats(parseJones(s.jones));
      return { mode: 'compensate', system: opJson(rsys), chief: [js[ci][0], js[ci][1]], preserve, pupil_before: before, templates: temps, best: summary(temps) };
    }
    // ── tolerance: Monte Carlo of a fixed sequence (mirrors polsynth.rs run_tolerance) ──
    function tolDraw(r, normal) { if (normal) { const u1 = 1 - r(), u2 = r(); return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); } return 2 * r() - 1; }
    function pctRank(sorted, p) { if (!sorted.length) return NaN; const k = clamp(Math.ceil(p * sorted.length), 1, sorted.length); return sorted[k - 1]; }
    function tolerance(req) {
      const els = parseElements(req.sequence);
      if (!els.length) throw new Error('tolerance needs a sequence of at least one element');
      const nEl = els.length, nom = seqRot(els, 1, 0), stateMode = req.from !== undefined && req.from !== null;
      let goal;
      if (stateMode) { const a = parseState(req.from), b = req.to === undefined || req.to === null ? app(nom, a) : parseState(req.to); goal = { kind: 'state', a, b }; }
      else if (req.target && typeof req.target === 'object' && !Array.isArray(req.target)) goal = { kind: 'op', t: parseOp(req.target) };
      else goal = { kind: 'op', t: nom };
      const dist = typeof req.distribution === 'string' ? req.distribution : 'normal';
      if (dist !== 'normal' && dist !== 'uniform') throw new Error('unknown distribution "' + dist + '" (normal or uniform)');
      const normal = dist === 'normal';
      const axDef = typeof req.axis_tol_deg === 'number' ? req.axis_tol_deg : 0.5, rtDef = typeof req.retardance_tol_pct === 'number' ? req.retardance_tol_pct : 1;
      if (!(axDef >= 0) || !(rtDef >= 0)) throw new Error('tolerances must be zero or positive');
      const tol = els.map(() => [axDef, rtDef]);
      if (Array.isArray(req.tolerances)) req.tolerances.slice(0, nEl).forEach((v, i) => { if (v && typeof v.axis_deg === 'number') tol[i][0] = Math.max(v.axis_deg, 0); if (v && typeof v.retardance_pct === 'number') tol[i][1] = Math.max(v.retardance_pct, 0); });
      els.forEach((e, i) => { if (e.kind === 1) tol[i][1] = 0; });
      const trials = clamp(Number.isInteger(req.trials) && req.trials >= 0 ? req.trials : 2000, 10, 20000);
      const seed = Number.isInteger(req.seed) && req.seed >= 0 ? req.seed >>> 0 : 1;
      const spec = typeof req.spec_deg === 'number' ? req.spec_deg : 1;
      const ctx = chromaCtx(req, [1, 0, 0]), scales = ctx.scales.length ? ctx.scales.map((x) => x[1]) : [1];
      const errOf = (e) => { let m = 0; for (const sc of scales) m = Math.max(m, stateErr(goal, seqRot(e, sc, 0))); return m; };
      const adjust = [];
      if (Array.isArray(req.adjust)) for (const v of req.adjust) {
        let i, k;
        if (Number.isInteger(v) && v >= 0) { i = v; k = 0; }
        else {
          if (!v || !Number.isInteger(v.element) || v.element < 0) throw new Error('adjust entries are element indices or {element, parameter}');
          i = v.element; const pp = typeof v.parameter === 'string' ? v.parameter : 'axis';
          if (pp === 'axis') k = 0; else if (pp === 'retardance') k = 1; else throw new Error('unknown adjust parameter "' + pp + '" (axis or retardance)');
        }
        if (i >= nEl) throw new Error('adjust element ' + i + ' is outside the sequence (0…' + (nEl - 1) + ')');
        if (k === 1 && els[i].kind === 1) throw new Error('element ' + i + ' is a rotator: only its rotation (axis) can be adjusted');
        adjust.push([i, k]);
      }
      const cloneEls = (e) => e.map((x) => ({ kind: x.kind, ret: x.ret, axis: x.axis }));
      const realign = (e) => {
        if (!adjust.length) return;
        const base = cloneEls(e), x0 = adjust.map(([i, k]) => (k === 0 ? base[i].axis : base[i].ret));
        const res = (x) => { const t = cloneEls(base); adjust.forEach(([i, k], j) => { if (k === 0) t[i].axis = x[j]; else t[i].ret = x[j]; }); return residual(goal, t); };
        const x = lm(res, x0, 40)[0];
        adjust.forEach(([i, k], j) => { if (k === 0) e[i].axis = x[j]; else e[i].ret = x[j]; });
      };
      const nominalErr = errOf(els), errs = [], cloud = [], probe = goal.kind === 'state' ? goal.a : [1, 0, 0], moves = adjust.map(() => 0);
      for (let k = 0; k < trials; k++) {
        const rng = mulberry(itemSeed(seed, k)), e = cloneEls(els);
        for (let i = 0; i < nEl; i++) { e[i].axis += tolDraw(rng, normal) * tol[i][0]; if (e[i].kind === 0) e[i].ret *= 1 + tolDraw(rng, normal) * tol[i][1] / 100; }
        if (adjust.length) { const before = cloneEls(e); realign(e); adjust.forEach(([i, kk], j) => { const d = kk === 0 ? e[i].axis - before[i].axis : e[i].ret - before[i].ret; moves[j] = Math.max(moves[j], Math.abs(d)); }); }
        errs.push(errOf(e));
        if (cloud.length < 400) cloud.push(app(seqRot(e, 1, 0), probe));
      }
      const n = errs.length;
      let sm = 0, sq = 0, pass = 0; for (const x of errs) { sm += x; sq += x * x; if (x <= spec) pass++; }
      const mean = sm / n, rms = Math.sqrt(sq / n), sorted = errs.slice().sort((a, b) => a - b), mx = sorted[sorted.length - 1];
      const nb = 30, top = mx > 0 ? mx : 1, hist = new Array(nb).fill(0);
      for (const x of errs) hist[Math.min(Math.trunc(x / top * nb), nb - 1)] += 1;
      const sd = normal ? 1 : 1 / Math.sqrt(3), probes = stateMode ? [probe] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]], wgt = stateMode ? 1 : 0.5;
      const outs = (e) => { const r = seqRot(e, 1, 0); return probes.map((p) => app(r, p)); };
      const budget = []; let vr = 0;
      for (let i = 0; i < nEl; i++) for (let kind = 0; kind < 2; kind++) {
        if (kind === 1 && els[i].kind === 1) continue;
        const h = 1e-4, a = cloneEls(els), b = cloneEls(els);
        if (kind === 0) { a[i].axis += h; b[i].axis -= h; } else { a[i].ret *= 1 + h / 100; b[i].ret *= 1 - h / 100; }
        const oa = outs(a), ob = outs(b); let s2 = 0;
        for (let q = 0; q < oa.length; q++) for (let c = 0; c < 3; c++) { const d = (oa[q][c] - ob[q][c]) / (2 * h); s2 += d * d; }
        const g = Math.sqrt(wgt * s2) / D2R, t = tol[i][kind], c = g * t * sd;
        vr += c * c; budget.push([i, kind, g, t, c]);
      }
      const bud = budget.map(([i, kind, g, t, c]) => ({ element: i, parameter: kind === 0 ? (els[i].kind === 1 ? 'rotation' : 'axis') : 'retardance', tolerance: t, unit: kind === 0 ? 'deg' : '%', sensitivity: g, rms_contribution_deg: c, share: vr > 0 ? c * c / vr : 0 }));
      bud.sort((a, b) => (b.rms_contribution_deg - a.rms_contribution_deg) || (a.element - b.element));
      const o = {
        mode: 'tolerance', elements: els.map((e) => (e.kind === 0 ? { type: 'linear', retardance_deg: e.ret, axis_deg: e.axis } : { type: 'rotator', rotation_deg: e.axis })), goal: stateMode ? 'state' : 'operator',
        distribution: normal ? 'normal' : 'uniform', trials, seed, tolerances: tol.map((t) => ({ axis_deg: t[0], retardance_pct: t[1] })),
        spec_deg: spec, nominal_error_deg: nominalErr,
        error_deg: { mean, rms, p50: pctRank(sorted, 0.5), p90: pctRank(sorted, 0.9), p95: pctRank(sorted, 0.95), p99: pctRank(sorted, 0.99), max: mx },
        yield: pass / n, histogram: { bin_width_deg: top / nb, counts: hist }, linear_rms_deg: Math.sqrt(vr), budget: bud, cloud, probe, band_points: scales.length,
      };
      if (goal.kind === 'state') o.target = goal.b;
      if (adjust.length) o.adjust = adjust.map(([i, k], j) => ({ element: i, parameter: k === 0 ? 'axis' : 'retardance', max_move_deg: moves[j] }));
      return o;
    }
    function run(req) {
      const mode = typeof req.mode === 'string' ? req.mode : req.from !== undefined ? 'connect' : 'decompose';
      if (mode === 'decompose') {
        const t = parseOp(req), probe = req.probe === undefined || req.probe === null ? [1, 0, 0] : parseState(req.probe), ctx = chromaCtx(req, probe), temps = solveAll({ kind: 'op', t }, req, OP_T, ctx);
        return { mode: 'decompose', target: opJson(t), probe, templates: temps, best: summary(temps) };
      }
      if (mode === 'connect') {
        const a = parseState(req.from), b = parseState(req.to), ctx = chromaCtx(req, a), temps = solveAll({ kind: 'state', a, b }, req, ST_T, ctx);
        return { mode: 'connect', from: a, to: b, separation_deg: ang(a, b), templates: temps, best: summary(temps) };
      }
      if (mode === 'achromat') return achromat(req);
      if (mode === 'compensate') return compensate(req);
      if (mode === 'tolerance') return tolerance(req);
      if (mode === 'geometric_phase') {
        if (!Array.isArray(req.states)) throw new Error('geometric_phase needs states (at least 3)');
        if (req.states.length < 3) throw new Error('geometric_phase needs at least 3 states');
        const v = req.states.map(parseState), pts = [v[0]];
        for (let i = 0; i < v.length; i++) for (const p of slerpEdge(v[i], v[(i + 1) % v.length], 32)) pts.push(p);
        const poly = v.concat([v[0]]), om = solidAngle(poly);
        return { mode: 'geometric_phase', states: v, solid_angle_sr: om, geometric_phase_deg: -om / 2 / D2R, path: pts };
      }
      throw new Error('unknown pol_synth mode "' + mode + '" (decompose, connect, achromat, compensate, geometric_phase, tolerance)');
    }
    return { run, lib: { parseSlot, params, build, seqRot, lm, solveLin, halton, wrap, jacobian, sumsq, elRot } };
  })();

  // ───────── Measured Mueller data: import, check, fit (mirrors measured.rs) ─────────
  const MD = (() => {
    const P = PS.lib, D2R = Math.PI / 180;
    const trimQ = (s) => s.trim().replace(/^"+|"+$/g, '').replace(/^'+|'+$/g, '').trim();
    function splitLine(line) {
      const t = line.trim();
      let parts;
      if (t.includes('\t')) parts = t.split('\t'); else if (t.includes(',')) parts = t.split(','); else if (t.includes(';')) parts = t.split(';'); else parts = t === '' ? [] : t.split(/\s+/);
      return parts.map(trimQ);
    }
    const NUM = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
    const num = (t) => { if (typeof t !== 'string' || t === '' || !NUM.test(t)) return null; const v = Number(t); return Number.isFinite(v) ? v : null; };
    function key(t) {
      let s = '', depth = 0;
      for (const ch of t) {
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(depth - 1, 0);
        else if (depth === 0) for (const l of ch.toLowerCase()) if (/[a-z0-9]/.test(l) || l === 'λ') s += l;
      }
      return s;
    }
    function unitOf(t) {
      const l = t.toLowerCase();
      if (l.includes('µm') || l.includes('μm') || l.includes('um)') || l.includes('um]') || l.includes('micron')) return 'um';
      if (l.includes('nm')) return 'nm';
      if (l.includes('rad') && !l.includes('grad')) return 'rad';
      return '';
    }
    function muellerName(t) {
      let k = key(t);
      for (const suf of ['m11', 'm00']) if (k.length > 3 && k.endsWith(suf) && k.slice(0, k.length - 3).startsWith('m') && k.length === 6) k = k.slice(0, 3);
      let rest = k.startsWith('mm') ? k.slice(2) : k.startsWith('m') ? k.slice(1) : null;
      if (rest === null) return null;
      if (rest.endsWith('norm')) rest = rest.slice(0, -4);
      if (rest.length !== 2 || !/^[0-9]$/.test(rest[0]) || !/^[0-9]$/.test(rest[1])) return null;
      const i = +rest[0], j = +rest[1];
      if (i > 4 || j > 4) return null;
      return [i, j];
    }
    function varName(t) {
      const k = key(t), is = (a) => a.includes(k);
      if (k.startsWith('wavelength') || is(['lambda', 'wl', 'λ', 'wave'])) return 'wl';
      if (is(['tiltaxis', 'tiltaxisangle', 'tiltazimuth'])) return 'tiltaxis';
      if (is(['aoi', 'incidence', 'incidenceangle', 'angleofincidence', 'tilt', 'tiltangle', 'theta', 'polar', 'polarangle', 'inclination', 'inclinationangle'])) return 'aoi';
      if (is(['plane', 'planeofincidence', 'phi', 'azimuth', 'azimuthangle', 'incidenceplane'])) return 'plane';
      if (is(['rotation', 'samplerotation', 'rot', 'rotationangle', 'samplerot', 'stagerotation'])) return 'rot';
      if (is(['x', 'xpos', 'xposition', 'posx', 'xmm'])) return 'x';
      if (is(['y', 'ypos', 'yposition', 'posy', 'ymm'])) return 'y';
      if (is(['t', 'transmittance', 'transmission', 'intensity', 'totaltransmittance', 'm11raw', 'm00raw'])) return 't';
      return null;
    }
    function metaPair(line) {
      const t = line.trim();
      for (const sep of [':', '=']) {
        const i = t.indexOf(sep);
        if (i >= 0) {
          const a = t.slice(0, i).trim(), b = t.slice(i + 1).trim();
          if (a !== '' && b !== '' && utf8len(a) < 60) return [a.replace(/^"+|"+$/g, ''), b.replace(/^"+|"+$/g, '').replace(/,+$/, '')];
        }
      }
      const p = splitLine(t);
      if (p.length === 2 && p[0] !== '' && num(p[0]) === null) return [p[0], p[1]];
      return null;
    }
    const utf8len = (s) => { let n = 0; for (const ch of s) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; } return n; };
    const isComment = (t) => t.startsWith('#') || t.startsWith('//') || t.startsWith(';') || t.startsWith('%') || t.startsWith('!');
    const stripC = (t) => t.replace(/^[#%!;/]+/, '').trim();
    function leadNum(s) { let t = ''; for (const c of s.trim()) { if (/[0-9.+\-eE]/.test(c)) t += c; else break; } return num(t); }
    const newPoint = (m) => ({ m, m00: null, wl: null, aoi: 0, plane: 0, rot: 0, x: null, y: null, reported: [] });
    function setVar(p, v, x, unit) {
      const ang = unit === 'rad' ? x / D2R : x;
      if (v === 'wl') p.wl = unit === 'um' ? x * 1000 : x;
      else if (v === 'aoi') p.aoi = ang; else if (v === 'plane') p.plane = ang; else if (v === 'tiltaxis') p.plane = ang + 90;
      else if (v === 'rot') p.rot = ang; else if (v === 'x') p.x = x; else if (v === 'y') p.y = x; else if (v === 't') p.m00 = x;
    }
    const lines_ = (text) => { const a = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l)); if (a.length && a[a.length - 1] === '') a.pop(); return a; };
    function parseText(text) {
      const lines = lines_(text), meta = [], warnings = [];
      let header = null;
      for (let li = 0; li < lines.length; li++) {
        const t = lines[li].trim();
        if (t === '' || isComment(t)) continue;
        const toks = splitLine(t);
        if (toks.filter((x) => muellerName(x) !== null).length >= 9) { header = [li, toks]; break; }
      }
      const points = [], columns = []; let skipped = 0, layout;
      if (header) {
        layout = 'columns';
        const [hl, toks] = header;
        for (const l of lines.slice(0, hl)) { const t = l.trim(); if (t === '') continue; const kv = metaPair(stripC(t)); if (kv) meta.push(kv); }
        const idx = toks.map(muellerName), zero = idx.some((x) => x && (x[0] === 0 || x[1] === 0));
        const elCol = [[-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1], [-1, -1, -1, -1]];
        idx.forEach((ij, c) => { if (ij) { const a = zero ? ij[0] : ij[0] - 1, b = zero ? ij[1] : ij[1] - 1; if (a >= 0 && a < 4 && b >= 0 && b < 4 && elCol[a][b] === -1) elCol[a][b] = c; } });
        const missing = []; for (let e = 0; e < 16; e++) if (elCol[e >> 2][e % 4] === -1) missing.push(zero ? 'm' + (e >> 2) + (e % 4) : 'M' + ((e >> 2) + 1) + (e % 4 + 1));
        if (missing.length > (elCol[0][0] === -1 ? 1 : 0)) throw new Error('the header names Mueller elements but not all 16 (missing ' + missing.join(', ') + ').');
        const vars = [], reported = [];
        const WHAT = { wl: 'wavelength_nm', aoi: 'aoi_deg', plane: 'plane_deg', tiltaxis: 'plane_deg (tilt axis + 90°)', rot: 'rotation_deg', x: 'x', y: 'y', t: 'm00 (transmittance)' };
        toks.forEach((t, c) => {
          if (idx[c]) return;
          const v = varName(t);
          if (v && !vars.some((x) => x[1] === v)) { vars.push([c, v, unitOf(t)]); columns.push({ column: t, as: WHAT[v] }); }
          else if (t !== '') reported.push([c, t]);
        });
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (elCol[i][j] !== -1) columns.push({ column: toks[elCol[i][j]], as: 'M' + (i + 1) + (j + 1) });
        let wlUm = false;
        const wv = vars.find((v) => v[1] === 'wl' && v[2] === '');
        if (wv) { const vals = []; for (const l of lines.slice(hl + 1)) { const x = num(splitLine(l)[wv[0]]); if (x !== null) vals.push(x); } wlUm = vals.length > 0 && vals.every((v) => v < 3); }
        for (const l of lines.slice(hl + 1)) {
          const t = l.trim();
          if (t === '' || isComment(t)) continue;
          const tk = splitLine(t), m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
          let ok = true;
          for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const c = elCol[i][j]; if (c === -1) { m[i][j] = 1; continue; } const v = num(tk[c]); if (v === null) ok = false; else m[i][j] = v; }
          if (!ok) { skipped++; continue; }
          const p = newPoint(m);
          for (const [c, v, u] of vars) { const x = num(tk[c]); if (x !== null) setVar(p, v, x, v === 'wl' && u === '' && wlUm ? 'um' : u); }
          for (const [c, name] of reported) { const x = num(tk[c]); if (x !== null) p.reported.push([name, x]); }
          points.push(p);
        }
        if (skipped > 0) warnings.push(skipped + ' line(s) after the header were not rows of numbers and were skipped');
      } else {
        layout = 'matrices';
        let pend = [], rows = [];
        const flush = (p) => { for (const [v, x, u] of pend) setVar(p, v, x, u); };
        for (const l of lines) {
          const t = l.trim();
          if (t === '' || isComment(t)) { if (rows.length && rows.length !== 4) { skipped++; rows = []; } continue; }
          const tk = splitLine(t).filter((x) => x !== ''), nums = tk.map(num).filter((x) => x !== null);
          if (nums.length === tk.length && nums.length === 16) { const m = [0, 1, 2, 3].map((i) => nums.slice(4 * i, 4 * i + 4)); const p = newPoint(m); flush(p); points.push(p); continue; }
          if (nums.length === tk.length && nums.length === 4) { rows.push(nums.slice()); if (rows.length === 4) { const p = newPoint(rows); flush(p); points.push(p); rows = []; } continue; }
          const kv = metaPair(stripC(t));
          if (kv) {
            const v = varName(kv[0]), x = leadNum(kv[1]);
            if (v && x !== null) { const u = unitOf(kv[0] + ' ' + kv[1]); pend = pend.filter((q) => q[0] !== v); pend.push([v, x, u]); }
            else if (!points.length) meta.push(kv);
          } else skipped++;
        }
        if (!points.length) throw new Error('no Mueller matrices found: give a header with M11…M44 (or m00…m33) columns, 4 × 4 blocks of numbers, or lines of 16 numbers.');
        columns.push({ column: '4 × 4 blocks / 16-number lines', as: 'M11…M44 (row-major)' });
        if (skipped > 0) warnings.push(skipped + ' line(s) were neither matrix rows nor key: value lines and were skipped');
      }
      if (!points.length) throw new Error('the header was found but no data rows follow it.');
      if (layout === 'columns') for (const [k, v] of meta) {
        const vr = varName(k), x = leadNum(v);
        if (vr && x !== null && (vr === 'plane' || vr === 'tiltaxis' || vr === 'rot') && !columns.some((c) => { const a = c.as || ''; return (vr === 'rot' && a === 'rotation_deg') || (vr !== 'rot' && a.startsWith('plane_deg')); })) {
          const u = unitOf(k + ' ' + v);
          for (const p of points) setVar(p, vr, x, u);
          columns.push({ column: k + ': ' + v + ' (metadata)', as: vr === 'rot' ? 'rotation_deg' : 'plane_deg' });
        }
      }
      const mw = meta.find(([k]) => varName(k) === 'wl');
      if (mw) { const x = leadNum(mw[1]); if (x !== null) { const w = unitOf(mw[0] + ' ' + mw[1]) === 'um' || x < 3 ? x * 1000 : x; for (const p of points) if (p.wl === null) p.wl = w; } }
      return { points, meta, columns, layout, skipped, warnings };
    }
    function finishPoints(points, req, warnings) {
      const transpose = req.transpose === true, csign = typeof req.circular_sign === 'number' ? req.circular_sign : 1;
      if (csign !== 1 && csign !== -1) throw new Error('circular_sign is 1 or -1');
      const fr = (typeof req.frame_rotation_deg === 'number' ? req.frame_rotation_deg : 0) * 2 * D2R, cf = Math.cos(fr), sf = Math.sin(fr);
      const wlDef = typeof req.wavelength_nm === 'number' ? req.wavelength_nm : null;
      let unnorm = 0;
      for (const p of points) {
        let m = p.m.map((r) => r.slice());
        if (transpose) m = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => m[j][i]));
        const m00 = m[0][0];
        if (!(Math.abs(m00) > 1e-300)) throw new Error('a matrix has M11 = 0: it cannot be normalized');
        if (Math.abs(m00 - 1) > 1e-6) { unnorm++; if (p.m00 === null) p.m00 = m00; }
        m = m.map((r) => r.map((x) => x / m00));
        if (csign < 0) for (let k = 0; k < 4; k++) { m[3][k] = -m[3][k]; m[k][3] = -m[k][3]; }
        if (fr !== 0) {
          const a = m.map((r) => r.slice());
          for (let k = 0; k < 4; k++) { const u = m[1][k], v = m[2][k]; a[1][k] = cf * u - sf * v; a[2][k] = sf * u + cf * v; }
          const b = a.map((r) => r.slice());
          for (let k = 0; k < 4; k++) { const u = a[k][1], v = a[k][2]; b[k][1] = cf * u - sf * v; b[k][2] = sf * u + cf * v; }
          m = b;
        }
        p.m = m;
        if (p.aoi < 0) { p.aoi = -p.aoi; p.plane += 180; }
        if (p.wl === null) p.wl = wlDef;
      }
      if (unnorm > 0 && unnorm < points.length) warnings.push(unnorm + ' of ' + points.length + ' matrices were not normalized (M11 ≠ 1); all are shown normalized, M11 kept as m00');
    }
    function m4OfJson(v) {
      if (!Array.isArray(v) || v.length !== 4 || v.some((r) => !Array.isArray(r) || r.length !== 4)) throw new Error('mueller must be a 4 × 4 array');
      if (v.some((r) => r.some((x) => typeof x !== 'number'))) throw new Error('mueller entries must be numbers');
      return v.map((r) => r.slice());
    }
    function pointsOfJson(v) {
      if (!Array.isArray(v)) throw new Error('points is a list of {mueller, wavelength_nm, aoi_deg, plane_deg, rotation_deg}');
      const o = v.map((q) => {
        const p = newPoint(m4OfJson(q.mueller)), n = (x) => (typeof x === 'number' ? x : null);
        p.wl = n(q.wavelength_nm); p.aoi = n(q.aoi_deg) ?? 0; p.plane = n(q.plane_deg) ?? 0; p.rot = n(q.rotation_deg) ?? 0; p.x = n(q.x); p.y = n(q.y); p.m00 = n(q.m00);
        return p;
      });
      if (!o.length) throw new Error('points is empty');
      return o;
    }
    function load(req) {
      const warnings = []; let pts, info;
      if (typeof req.text === 'string') {
        const p = parseText(req.text);
        warnings.push(...p.warnings);
        info = { layout: p.layout, columns: p.columns, metadata: p.meta.map(([k, v]) => [k, v]), skipped_lines: p.skipped };
        pts = p.points;
      } else if (Array.isArray(req.points)) { pts = pointsOfJson(req.points); info = { layout: 'points' }; }
      else throw new Error('give the measurement as text (a file\'s contents) or points');
      finishPoints(pts, req, warnings);
      info.warnings = warnings;
      return [pts, info];
    }
    const axis180 = (a) => P.wrap(a, 180);
    function summary(m, wl) {
      const lc = luChipman(m);
      if (!lc) return null;
      const v = lcJson(lc), lin = v.linear_retardance_deg, fast = v.linear_axis_deg;
      const o = { diattenuation: v.diattenuation, polarizance: v.polarizance, retardance_deg: v.retardance_deg, linear_retardance_deg: v.linear_retardance_deg,
        fast_axis_deg: fast === null ? null : axis180(fast), slow_axis_deg: fast === null ? null : axis180(fast + 90),
        circular_retardance_deg: Number.isFinite(lc.rotation) ? 2 * lc.rotation / D2R : null,
        depolarization_index: v.depolarization_index, depolarization_power: v.depolarization_power };
      if (lin !== null && wl !== null) o.linear_retardance_nm = lin / 360 * wl;
      return o;
    }
    function analyse(p, tol) {
      const dec = depolDecompose(p.m);
      let s = 0; for (const x of dec.eigenvalues) s += x;
      const lam = dec.eigenvalues.map((x) => (Math.abs(s) > 0 ? x / s : x));
      let lmin = Infinity; for (const x of lam) lmin = Math.min(lmin, x);
      let o = summary(p.m, p.wl); if (o === null) o = {};
      o.coherency_eigenvalues = lam; o.physical = lmin >= -tol; o.negativity = Math.max(-lmin, 0);
      if (dec.filtered) { const r = dec.reconstructed, r00 = r[0][0]; if (r00 > 0) o.filtered = r.map((row) => row.map((x) => x / r00)); }
      return o;
    }
    function pointJson(p, tol) {
      const o = { mueller: p.m.map((r) => r.slice()), aoi_deg: p.aoi, plane_deg: p.plane, rotation_deg: p.rot, analysis: analyse(p, tol) };
      if (p.wl !== null) o.wavelength_nm = p.wl;
      if (p.m00 !== null) o.m00 = p.m00;
      if (p.x !== null) o.x = p.x;
      if (p.y !== null) o.y = p.y;
      if (p.reported.length) { const r = {}; for (const [k, v] of p.reported) r[k] = v; o.reported = r; }
      return o;
    }
    const signedAoi = (p, base) => (Math.abs(P.wrap(p.plane - base, 360) - 180) < 1e-6 ? -p.aoi : p.aoi);
    const planeBase = (pts) => P.wrap(pts[0].plane, 180);
    function varying(pts) {
      const base = planeBase(pts), o = [];
      const ch = (f) => { const v = pts.map(f).filter((x) => x !== null); return v.length === pts.length && v.some((x) => Math.abs(x - v[0]) > 1e-9); };
      if (ch((p) => p.wl)) o.push('wavelength_nm');
      if (ch((p) => signedAoi(p, base))) o.push('aoi_deg');
      if (ch((p) => (p.aoi > 1e-12 ? P.wrap(p.plane, 180) : base))) o.push('plane_deg');
      if (ch((p) => p.rot)) o.push('rotation_deg');
      if (ch((p) => p.x)) o.push('x');
      if (ch((p) => p.y)) o.push('y');
      return o;
    }
    const FILM_NAMES = ['R0_nm', 'Rth_nm', 'slow_axis_deg', 'mean_index', 'thickness_um'], FILM_UNITS = ['nm', 'nm', 'deg', '', 'µm'];
    function parseModel(req) {
      const m = req.model && typeof req.model === 'object' ? req.model : {};
      const t = typeof m.type === 'string' ? m.type : Array.isArray(m.sequence) ? 'sequence' : 'film';
      if (t === 'sequence') {
        if (!Array.isArray(m.sequence)) throw new Error('a sequence model needs sequence (elements in pol_synth syntax, with free parameters)');
        const slots = m.sequence.map(P.parseSlot), ps = P.params(slots), disp = typeof m.dispersion === 'string' ? m.dispersion : 'zero_order';
        if (disp !== 'zero_order' && disp !== 'none') throw new Error('unknown dispersion "' + disp + '" (zero_order or none)');
        const wl0 = typeof m.wl_nm === 'number' ? m.wl_nm : 550;
        return { kind: 'seq', slots, ps, zeroOrder: disp === 'zero_order', wl0, names: ps.map((p) => (p.kind === 'ret' ? 'retardance_deg' : p.kind === 'axis' ? 'axis_deg' : 'rotation_deg')), units: ps.map(() => 'deg'), fixed: [] };
      }
      if (t === 'film') {
        const fixed = [0, 0, 0, 1.5, 50];
        FILM_NAMES.forEach((n, i) => { if (typeof m[n] === 'number') fixed[i] = m[n]; });
        if (!(fixed[4] > 0) || !(fixed[3] > 1)) throw new Error('film thickness_um must be positive and mean_index above 1');
        let free = [true, true, true, false, false];
        if (Array.isArray(m.free)) {
          free = [false, false, false, false, false];
          for (const v of m.free) { if (typeof v !== 'string') throw new Error('free is a list of parameter names'); const i = FILM_NAMES.indexOf(v); if (i < 0) throw new Error('unknown film parameter "' + v + '" (' + FILM_NAMES.join(', ') + ')'); free[i] = true; }
        }
        const ix = [0, 1, 2, 3, 4].filter((i) => free[i]);
        return { kind: 'film', free, names: ix.map((i) => FILM_NAMES[i]), units: ix.map((i) => FILM_UNITS[i]), fixed };
      }
      throw new Error('unknown model type "' + t + '" (sequence or film)');
    }
    const r3m4 = (r) => [[1, 0, 0, 0], [0, r[0][0], r[0][1], r[0][2]], [0, r[1][0], r[1][1], r[1][2]], [0, r[2][0], r[2][1], r[2][2]]];
    function filmMueller(r0, rth, slow, nbar, dUm, wlNm, aoi, plane, rot) {
      const dd = dUm * 1000, s = 2 * nbar + (2 / 3) * rth / dd, nz = nbar - (2 / 3) * rth / dd, nx = 0.5 * s + 0.5 * r0 / dd, ny = 0.5 * s - 0.5 * r0 / dd;
      const psi = (slow + rot - plane) * D2R, c = Math.cos(psi), sn = Math.sin(psi), ex = nx * nx, ey = ny * ny, ez = nz * nz;
      const exx = ex * c * c + ey * sn * sn, eyy = ex * sn * sn + ey * c * c, exy = (ex - ey) * c * sn;
      const th = aoi * D2R, al = Math.sin(th), a2 = al * al, a = exx, b = eyy - a2, z = ez - a2;
      const c2 = ez, c1 = -(z * (a + b) + a2 * b), c0 = z * (a * b - exy * exy);
      const disc = Math.sqrt(Math.max(c1 * c1 - 4 * c2 * c0, 0)), qq = -0.5 * (c1 + (c1 >= 0 ? disc : -disc));
      let q1 = qq / c2, q2 = qq !== 0 ? c0 / qq : 0;
      if (q2 > q1) { const t = q1; q1 = q2; q2 = t; }
      const deg = disc <= 1e-7 * Math.abs(c1);
      if (deg) { q1 = -c1 / (2 * c2); q2 = q1; }
      const k1 = Math.sqrt(Math.max(q1, 0)), k2 = Math.sqrt(Math.max(q2, 0)), ct = Math.cos(th);
      const cr = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const mode = (q2v, q, other) => {
        const r1 = [a - q2v, exy, al * q], r2 = [exy, b - q2v, 0], r3 = [al * q, 0, z];
        const cands = [cr(r1, r2), cr(r2, r3), cr(r1, r3)];
        let e = cands[0], bn = -1;
        for (const cv of cands) { const n = cv[0] * cv[0] + cv[1] * cv[1] + cv[2] * cv[2]; if (n > bn) { bn = n; e = cv; } }
        if (other < 2 || !(bn > 1e-24 * (a * a + b * b + z * z))) { const kk = Math.sqrt(a2 + q2v); e = other === 1 ? [0, 1, 0] : [q / kk, 0, -al / kk]; }
        const nn0 = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]), u = [e[0] / nn0, e[1] / nn0, e[2] / nn0];
        return [u[0], u[1], -q * u[1], q * u[0] - al * u[2]];
      };
      const f1 = deg ? mode(q1, k1, 0) : mode(q1, k1, 2), f2 = deg ? mode(q2, k2, 1) : mode(q2, k2, 2);
      const b1 = deg ? mode(q1, -k1, 0) : mode(q1, -k1, 2), b2 = deg ? mode(q2, -k2, 1) : mode(q2, -k2, 2);
      const fp = [ct, 0, 0, 1], fs = [0, 1, -ct, 0], rp = [-ct, 0, 0, 1], rs = [0, 1, ct, 0];
      const solve4 = (cols, rhs) => { const A = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => cols[j][i])); const x = P.solveLin(A, rhs.slice()); return x || [NaN, NaN, NaN, NaN]; };
      const neg = (v) => [-v[0], -v[1], -v[2], -v[3]];
      const tinP = solve4([f1, f2, neg(rp), neg(rs)], fp), tinS = solve4([f1, f2, neg(rp), neg(rs)], fs);
      const tout1 = solve4([b1, b2, neg(fp), neg(fs)], neg(f1)), tout2 = solve4([b1, b2, neg(fp), neg(fs)], neg(f2));
      const delta = deg ? 0 : 2 * Math.PI * dd / wlNm * (k1 - k2);
      const e1 = [Math.cos(0.5 * delta), Math.sin(0.5 * delta)], e2 = [Math.cos(0.5 * delta), -Math.sin(0.5 * delta)];
      const cs = (u, k) => [u[0] * k, u[1] * k], ca = (u, v) => [u[0] + v[0], u[1] + v[1]], csub = (u, v) => [u[0] - v[0], u[1] - v[1]];
      const ti00 = tinP[0], ti01 = tinS[0], ti10 = tinP[1], ti11 = tinS[1], to00 = tout1[2], to01 = tout2[2], to10 = tout1[3], to11 = tout2[3];
      const j00 = ca(cs(e1, to00 * ti00), cs(e2, to01 * ti10)), j01 = ca(cs(e1, to00 * ti01), cs(e2, to01 * ti11));
      const j10 = ca(cs(e1, to10 * ti00), cs(e2, to11 * ti10)), j11 = ca(cs(e1, to10 * ti01), cs(e2, to11 * ti11));
      const ph = plane * D2R, cp = Math.cos(ph), sp = Math.sin(ph);
      const rj00 = csub(cs(j00, cp), cs(j10, sp)), rj01 = csub(cs(j01, cp), cs(j11, sp)), rj10 = ca(cs(j00, sp), cs(j10, cp)), rj11 = ca(cs(j01, sp), cs(j11, cp));
      const l00 = csub(cs(rj00, cp), cs(rj01, sp)), l01 = ca(cs(rj00, sp), cs(rj01, cp)), l10 = csub(cs(rj10, cp), cs(rj11, sp)), l11 = ca(cs(rj10, sp), cs(rj11, cp));
      const mu = jonesToMueller([[l00, l01], [l10, l11]]), m00 = mu[0][0];
      return mu.map((r) => r.map((x) => x / m00));
    }
    function fullFilm(model, x) { const f = model.fixed.slice(); let j = 0; for (let i = 0; i < 5; i++) if (model.free[i]) f[i] = x[j++]; return f; }
    function modelMueller(model, x, p) {
      if (model.kind === 'seq') {
        const els = P.build(model.slots, model.ps, x);
        for (const e of els) if (e.kind === 0) e.axis += p.rot;
        const sc = model.zeroOrder && p.wl !== null ? model.wl0 / p.wl : 1;
        return r3m4(P.seqRot(els, sc, 0));
      }
      const f = fullFilm(model, x);
      return filmMueller(f[0], f[1], f[2], f[3], f[4], p.wl === null ? 550 : p.wl, p.aoi, p.plane, p.rot);
    }
    const RET = [[1, 1], [1, 2], [1, 3], [2, 1], [2, 2], [2, 3], [3, 1], [3, 2], [3, 3]];
    function elemList(req) {
      const e = typeof req.elements === 'string' ? req.elements : 'all';
      if (e === 'all') { const o = []; for (let k = 1; k < 16; k++) o.push([k >> 2, k % 4]); return o; }
      if (e === 'retarder') return RET;
      throw new Error('unknown elements "' + e + '" (all or retarder)');
    }
    function cmpFit(a, b) {
      if (Math.abs(a[1] - b[1]) > 1e-9 * Math.max(Math.abs(a[1]), Math.abs(b[1]), 1e-30)) return a[1] < b[1] ? -1 : 1;
      for (let i = 0; i < Math.min(a[0].length, b[0].length); i++) if (Math.abs(a[0][i] - b[0][i]) > 1e-6) return Math.abs(a[0][i]) < Math.abs(b[0][i]) ? -1 : 1;
      return 0;
    }
    function canonX(model, x) {
      if (model.kind === 'seq') model.ps.forEach((p, i) => { if (p.kind === 'axis' || p.kind === 'rot') x[i] = P.wrap(x[i], 180); else { const w = P.wrap(x[i], 360); if (w + 1e-9 >= p.lo && w <= p.hi + 1e-9) x[i] = w; } });
      else model.names.forEach((n, i) => { if (n === 'slow_axis_deg') x[i] = P.wrap(x[i], 180); });
    }
    function starts(model, pts, req) {
      const st = req.start && typeof req.start === 'object' ? req.start : {};
      if (model.kind === 'seq') {
        const n = model.ps.length, o = [];
        if (Array.isArray(req.start)) o.push(req.start.map((v) => (typeof v === 'number' ? v : 0)));
        const k = 12 + 4 * n, PR = [2, 3, 5, 7, 11, 13, 17, 19];
        for (let i = 0; i < k; i++) o.push(model.ps.map((p, j) => { const u = P.halton(i + 1, PR[j % 8]); return p.kind === 'ret' ? p.lo + u * Math.min(p.hi - p.lo, 360) : u * 180; }));
        return o;
      }
      let best = 0; pts.forEach((p, i) => { if (p.aoi < pts[best].aoi) best = i; });
      const p = pts[best], w = p.wl === null ? 550 : p.wl;
      let r0 = model.fixed[0], slow = model.fixed[2];
      const lc = luChipman(p.m);
      if (lc) { if (Number.isFinite(lc.linRet)) r0 = lc.linRet / D2R / 360 * w; if (Number.isFinite(lc.linAxis)) slow = axis180(lc.linAxis / D2R + 90 - p.rot); }
      const r0s = typeof st.R0_nm === 'number' ? [st.R0_nm] : [r0, w - r0, w + r0], rths = typeof st.Rth_nm === 'number' ? [st.Rth_nm] : [0, 100, -100, 300, -300];
      if (typeof st.slow_axis_deg === 'number') slow = st.slow_axis_deg;
      const o = [];
      for (const a of r0s) for (const b of rths) { const full = [a, b, slow, typeof st.mean_index === 'number' ? st.mean_index : model.fixed[3], typeof st.thickness_um === 'number' ? st.thickness_um : model.fixed[4]]; o.push([0, 1, 2, 3, 4].filter((i) => model.free[i]).map((i) => full[i])); }
      return o;
    }
    function jacRel(res, x, m) {
      const n = x.length, jac = [];
      for (let i = 0; i < m; i++) jac.push(new Array(n).fill(0));
      for (let k = 0; k < n; k++) {
        const h = 1e-5 * Math.max(Math.abs(x[k]), 1), xp = x.slice(), xm = x.slice(); xp[k] += h; xm[k] -= h;
        const rp = res(xp), rm = res(xm);
        for (let i = 0; i < m; i++) jac[i][k] = (rp[i] - rm[i]) / (2 * h);
      }
      return jac;
    }
    function lmFit(res, x0, iters) {
      const n = x0.length; let x = x0, r = res(x), cost = P.sumsq(r), lam = 1e-3;
      for (let it = 0; it < iters; it++) {
        if (cost < 1e-30) break;
        const m = r.length, jac = jacRel(res, x, m), a = [], g = new Array(n).fill(0);
        for (let i = 0; i < n; i++) {
          a.push(new Array(n).fill(0));
          for (let j = 0; j < n; j++) { let s = 0; for (let q = 0; q < m; q++) s += jac[q][i] * jac[q][j]; a[i][j] = s; }
          let s = 0; for (let q = 0; q < m; q++) s += jac[q][i] * r[q]; g[i] = s;
        }
        let improved = false, small = false;
        while (lam < 1e12) {
          const b = a.map((row) => row.slice());
          for (let i = 0; i < n; i++) b[i][i] += lam * a[i][i] + 1e-15;
          const d = P.solveLin(b, g.map((v) => -v));
          if (d) {
            const xn = x.map((v, i) => v + d[i]), rn = res(xn), cn = P.sumsq(rn);
            if (cn < cost) { small = cost - cn <= 1e-14 * cost; x = xn; r = rn; cost = cn; lam = Math.max(lam / 3, 1e-12); improved = true; break; }
          }
          lam *= 4;
        }
        if (!improved || small) break;
      }
      return [x, cost];
    }
    function invSym(a) {
      const n = a.length, cols = [];
      for (let k = 0; k < n; k++) { const e = new Array(n).fill(0); e[k] = 1; const c = P.solveLin(a.map((r) => r.slice()), e); if (!c) return null; cols.push(c); }
      return [...Array(n).keys()].map((i) => [...Array(n).keys()].map((j) => cols[j][i]));
    }
    function runFit(req) {
      const [pts, info] = load(req), tol = typeof req.physical_tol === 'number' ? req.physical_tol : 0.005, model = parseModel(req), els = elemList(req), np = model.names.length;
      const res = (x) => { const r = []; for (const p of pts) { const m = modelMueller(model, x, p); for (const [i, j] of els) r.push(m[i][j] - p.m[i][j]); } return r; };
      const nres = pts.length * els.length, st = starts(model, pts, req);
      let best = null;
      if (np === 0) best = [[], P.sumsq(res([]))];
      else for (const x0 of st) { const [x, c] = lmFit(res, x0, 200); canonX(model, x); const cand = [x, c]; best = best === null ? cand : cmpFit(cand, best) < 0 ? cand : best; }
      const [x, cost] = best, sig = new Array(np).fill(NaN);
      if (np > 0 && nres > np) {
        const jac = jacRel(res, x, nres), a = [];
        for (let i = 0; i < np; i++) { a.push(new Array(np).fill(0)); for (let j = 0; j < np; j++) { let s = 0; for (let q = 0; q < nres; q++) s += jac[q][i] * jac[q][j]; a[i][j] = s; } }
        const inv = invSym(a);
        if (inv) { const s2 = cost / (nres - np); for (let i = 0; i < np; i++) sig[i] = Math.sqrt(Math.max(s2 * inv[i][i], 0)); }
      }
      const r = res(x), rms = Math.sqrt(cost / nres); let mx = 0; for (const v of r) mx = Math.max(mx, Math.abs(v));
      const outPts = pts.map((p, k) => {
        const mm = modelMueller(model, x, p), o = pointJson(p, tol); let s = 0;
        for (let q = 0; q < els.length; q++) s += r[k * els.length + q] ** 2;
        o.model = { mueller: mm, analysis: summary(mm, p.wl) }; o.residual_rms = Math.sqrt(s / els.length);
        return o;
      });
      const prm = model.names.map((n, i) => ({ name: n, value: x[i], sigma: Number.isFinite(sig[i]) ? sig[i] : null, unit: model.units[i], fitted: true }));
      let derived = {};
      if (model.kind === 'film') {
        for (let i = 0; i < 5; i++) if (!model.free[i]) prm.push({ name: FILM_NAMES[i], value: model.fixed[i], sigma: null, unit: FILM_UNITS[i], fitted: false });
        const f = fullFilm(model, x), dd = f[4] * 1000, s = 2 * f[3] + (2 / 3) * f[1] / dd, nz = f[3] - (2 / 3) * f[1] / dd;
        derived = { nx: 0.5 * s + 0.5 * f[0] / dd, ny: 0.5 * s - 0.5 * f[0] / dd, nz, nz_factor: Math.abs(f[0]) > 1e-12 ? f[1] / f[0] + 0.5 : null };
      }
      const vars = varying(pts); let curve = null;
      if (vars.length === 1) {
        const v = vars[0], bp = planeBase(pts);
        const get = (p) => (v === 'wavelength_nm' ? (p.wl === null ? 550 : p.wl) : v === 'aoi_deg' ? signedAoi(p, bp) : v === 'plane_deg' ? p.plane : v === 'rotation_deg' ? p.rot : NaN);
        const xs = pts.map(get);
        if (xs.every(Number.isFinite)) {
          let lo = Infinity, hi = -Infinity; for (const t of xs) { lo = Math.min(lo, t); hi = Math.max(hi, t); }
          const base = pts[0], n = 121, cx = [], cmu = [], can = [];
          for (let i = 0; i < n; i++) {
            const t = lo + (hi - lo) * i / (n - 1), q = Object.assign({}, base);
            if (v === 'wavelength_nm') q.wl = t; else if (v === 'aoi_deg') { q.aoi = Math.abs(t); q.plane = bp + (t < 0 ? 180 : 0); } else if (v === 'plane_deg') q.plane = t; else if (v === 'rotation_deg') q.rot = t;
            const mm = modelMueller(model, x, q);
            cx.push(t); can.push(summary(mm, q.wl)); cmu.push(mm);
          }
          curve = { variable: v, x: cx, mueller: cmu, analysis: can };
        }
      }
      const o = { mode: 'fit', model: req.model && typeof req.model.type === 'string' ? req.model.type : model.kind === 'seq' ? 'sequence' : 'film', elements_fitted: els.length === 9 ? 'retarder' : 'all',
        parameters: prm, derived, rms_residual: rms, max_residual: mx, n_points: pts.length, n_residuals: nres, starts: st.length, varying: vars, points: outPts, curve, import: info };
      if (model.kind === 'seq' && pts.some((p) => p.aoi > 1e-9)) o.import.warnings.push('a sequence model is evaluated at normal incidence: the angle of incidence of the data is ignored (use the film model for tilt scans)');
      return o;
    }
    function runParse(req) {
      const [pts, info] = load(req), tol = typeof req.physical_tol === 'number' ? req.physical_tol : 0.005, ps = pts.map((p) => pointJson(p, tol));
      let worst = 0; for (const p of ps) worst = Math.max(worst, typeof p.analysis.negativity === 'number' ? p.analysis.negativity : 0);
      return { mode: 'parse', n_points: pts.length, physical: ps.filter((p) => p.analysis.physical === true).length, worst_negativity: worst, physical_tol: tol, varying: varying(pts), points: ps, import: info };
    }
    const fmtNum = (v) => { const r = Math.round(v * 1e6) / 1e6; return String(r === 0 ? 0 : r); };
    function runSimulate(req) {
      const model = parseModel(req);
      let x = [];
      if (Array.isArray(req.parameters)) x = req.parameters.map((v) => { if (typeof v !== 'number') throw new Error('parameters are numbers'); return v; });
      if (x.length !== model.names.length) throw new Error('the model has ' + model.names.length + ' free parameter(s) (' + model.names.join(', ') + '); give that many parameters');
      const pts = pointsOfJson(Array.isArray(req.points) ? req.points.map((q) => (q && q.mueller !== undefined && q.mueller !== null ? q : Object.assign({}, q, { mueller: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] }))) : null);
      const noise = typeof req.noise === 'number' ? req.noise : 0, rng = mulberry(Number.isInteger(req.seed) && req.seed >= 0 ? req.seed >>> 0 : 1);
      for (const p of pts) {
        if (p.aoi < 0) { p.aoi = -p.aoi; p.plane += 180; }
        const m = modelMueller(model, x, p);
        if (noise > 0) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (i + j > 0) { const u1 = 1 - rng(), u2 = rng(); m[i][j] += noise * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); }
        p.m = m;
      }
      const o = { mode: 'simulate', points: pts.map((p) => pointJson(p, 0.005)) };
      if (req.format === 'csv') {
        const vars = varying(pts), head = [], hasWl = pts.every((p) => p.wl !== null), tilt = vars.includes('aoi_deg') || pts.some((p) => p.aoi !== 0);
        if (hasWl) head.push('Wavelength (nm)');
        if (tilt) head.push('Tilt (deg)');
        if (vars.includes('rotation_deg')) head.push('Sample rotation (deg)');
        for (let i = 1; i <= 4; i++) for (let j = 1; j <= 4; j++) head.push('M' + i + j);
        let s = '';
        if (typeof req.title === 'string') s += 'Title: ' + req.title + '\n';
        if (tilt) s += 'Tilt axis (deg): ' + fmtNum(P.wrap(planeBase(pts) - 90, 180)) + '\n';
        s += head.join(',') + '\n';
        for (const p of pts) {
          const row = [];
          if (hasWl) row.push(fmtNum(p.wl));
          if (tilt) row.push(fmtNum(signedAoi(p, planeBase(pts))));
          if (vars.includes('rotation_deg')) row.push(fmtNum(p.rot));
          for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) row.push((p.m[i][j] + 0).toFixed(6));
          s += row.join(',') + '\n';
        }
        o.text = s;
      }
      return o;
    }
    // ── fitting a whole design ──
    function pathGet(v, path) {
      let cur = v;
      for (const k of path.split('/').filter((x) => x !== '')) {
        if (Array.isArray(cur)) { if (!/^\d+$/.test(k)) throw new Error('"' + k + '" in ' + path + ' is not an index'); const j = +k; if (j >= cur.length) throw new Error('index ' + k + ' in ' + path + ' is out of range'); cur = cur[j]; }
        else if (cur && typeof cur === 'object') { if (!(k in cur)) throw new Error('the design has no "' + k + '" in ' + path); cur = cur[k]; }
        else throw new Error(path + ' goes past a number');
      }
      return cur;
    }
    function pathSet(v, path, x) {
      const keys = path.split('/').filter((k) => k !== ''); let cur = v;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i], last = i + 1 === keys.length;
        if (Array.isArray(cur)) { if (!/^\d+$/.test(k)) throw new Error('"' + k + '" in ' + path + ' is not an index'); const j = +k; if (j >= cur.length) throw new Error('index ' + k + ' in ' + path + ' is out of range'); if (last) { cur[j] = x; return; } cur = cur[j]; }
        else if (cur && typeof cur === 'object') { if (last) { cur[k] = x; return; } if (!(k in cur)) throw new Error('the design has no "' + k + '" in ' + path); cur = cur[k]; }
        else throw new Error(path + ' goes past a number');
      }
      throw new Error('an empty path');
    }
    function designMueller(base, fx, fy, wl) {
      const jr = JSON.parse(JSON.stringify(base)); jr.cmd = 'jones_pupil'; jr.n = 3; jr.wl = wl; jr.wavelengths = [wl]; jr.source = Object.assign({}, jr.source || {}, { fields: [[fx, fy]] }); delete jr.parallel;
      const jp = call(jr);
      if (jp && jp.error) throw new Error(jp.error);
      if (!Array.isArray(jp.points)) throw new Error('jones_pupil returned no points');
      const p = jp.points.find((q) => typeof q.px === 'number' && Math.abs(q.px) < 1e-12 && typeof q.py === 'number' && Math.abs(q.py) < 1e-12);
      if (!p) throw new Error('no chief ray');
      if (!p.jones) throw new Error('the chief ray at field (' + fx + '°, ' + fy + '°) does not reach the image');
      const mu = jonesToMueller(p.jones), m00 = mu[0][0];
      if (!(m00 > 0)) throw new Error('no light reaches the image along the chief ray');
      return mu.map((r) => r.map((x) => x / m00));
    }
    function designSetup(req) {
      const p = req.prescription;
      if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('fit_design needs the design (prescription) and its source');
      if ((req.source && typeof req.source.kind === 'string' ? req.source.kind : 'collimated') !== 'collimated') throw new Error('the points map to field angles: use a collimated source');
      const vars = [];
      if (Array.isArray(req.variables)) for (const v of req.variables) {
        if (!v || typeof v.path !== 'string') throw new Error('each variable has a path into the prescription, e.g. rows/2/coating/items/0/Layer/thickness/Nm');
        const cur = pathGet(p, v.path); if (typeof cur !== 'number') throw new Error(v.path + ' is not a number in the design');
        vars.push({ path: v.path, label: typeof v.label === 'string' ? v.label : v.path, start: typeof v.start === 'number' ? v.start : cur });
      }
      const base = Object.assign({}, req); for (const k of ['text', 'points', 'variables', 'mode', 'model', 'start', 'elements']) delete base[k];
      return [base, vars];
    }
    const fieldOf = (p) => { const a = p.plane * D2R; return [p.aoi * Math.cos(a), p.aoi * Math.sin(a)]; };
    function designModel(base, vars, x, p, wl0) {
      const b = JSON.parse(JSON.stringify(base)); vars.forEach((v, i) => pathSet(b.prescription, v.path, x[i]));
      const [fx, fy] = fieldOf(p); return designMueller(b, fx, fy, p.wl === null ? wl0 : p.wl / 1000);
    }
    function runSimulateDesign(req) {
      const [base, vars] = designSetup(req), x = vars.map((v) => v.start), wl0 = typeof req.wl === 'number' ? req.wl : 0.55;
      const pts = pointsOfJson(Array.isArray(req.points) ? req.points.map((q) => (q && q.mueller !== undefined && q.mueller !== null ? q : Object.assign({}, q, { mueller: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] }))) : null);
      const noise = typeof req.noise === 'number' ? req.noise : 0, rng = mulberry(Number.isInteger(req.seed) && req.seed >= 0 ? req.seed >>> 0 : 1);
      for (const p of pts) { const m = designModel(base, vars, x, p, wl0); if (noise > 0) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (i + j > 0) { const u1 = 1 - rng(), u2 = rng(); m[i][j] += noise * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); } p.m = m; }
      return { mode: 'simulate_design', points: pts.map((p) => pointJson(p, 0.005)) };
    }
    function runFitDesign(req) {
      const [pts, info] = load(req), tol = typeof req.physical_tol === 'number' ? req.physical_tol : 0.005, [base, vars] = designSetup(req);
      if (!vars.length) throw new Error('give at least one variable to fit (a path into the prescription)');
      const els = elemList(req), wl0 = typeof req.wl === 'number' ? req.wl : 0.55, nres = pts.length * els.length; let err = null;
      const res = (x) => { const r = []; for (const p of pts) { let m; try { m = designModel(base, vars, x, p, wl0); } catch (e) { err = e.message; for (let q = 0; q < els.length; q++) r.push(1e3); continue; } for (const [i, j] of els) r.push(m[i][j] - p.m[i][j]); } return r; };
      const x0 = vars.map((v) => v.start), r0 = res(x0);
      if (err !== null) throw new Error(err);
      const cost0 = P.sumsq(r0), [x, cost] = lmFit(res, x0.slice(), 100), np = vars.length, sig = new Array(np).fill(NaN);
      if (nres > np) {
        const jac = jacRel(res, x, nres), a = [];
        for (let i = 0; i < np; i++) { a.push(new Array(np).fill(0)); for (let j = 0; j < np; j++) { let s = 0; for (let q = 0; q < nres; q++) s += jac[q][i] * jac[q][j]; a[i][j] = s; } }
        const inv = invSym(a); if (inv) { const s2 = cost / (nres - np); for (let i = 0; i < np; i++) sig[i] = Math.sqrt(Math.max(s2 * inv[i][i], 0)); }
      }
      const r = res(x), outPts = pts.map((p, k) => { const mm = designModel(base, vars, x, p, wl0), o = pointJson(p, tol); let s = 0; for (let q = 0; q < els.length; q++) s += r[k * els.length + q] ** 2; o.model = { mueller: mm, analysis: summary(mm, p.wl) }; o.residual_rms = Math.sqrt(s / els.length); return o; });
      const fitted = JSON.parse(JSON.stringify(req.prescription)); vars.forEach((v, i) => pathSet(fitted, v.path, x[i]));
      return { mode: 'fit_design', parameters: vars.map((v, i) => ({ path: v.path, label: v.label, start: v.start, value: x[i], sigma: Number.isFinite(sig[i]) ? sig[i] : null })),
        rms_residual: Math.sqrt(cost / nres), rms_residual_start: Math.sqrt(cost0 / nres), n_points: pts.length, n_residuals: nres, elements_fitted: els.length === 9 ? 'retarder' : 'all', varying: varying(pts), points: outPts, prescription: fitted, import: info };
    }
    function runMap(req) {
      const [pts, info] = load(req), tol = typeof req.physical_tol === 'number' ? req.physical_tol : 0.005;
      if (pts.some((p) => p.x === null || p.y === null)) throw new Error('a map needs x and y for every point');
      const uniq = (v) => { v = v.slice().sort((a, b) => a - b); const o = []; for (const x of v) if (!o.length || Math.abs(x - o[o.length - 1]) > 1e-9 * Math.max(Math.abs(x), Math.abs(o[o.length - 1]), 1)) o.push(x); return o; };
      const xs = uniq(pts.map((p) => p.x)), ys = uniq(pts.map((p) => p.y));
      const find = (v, x) => { let b = 0; v.forEach((u, i) => { if (Math.abs(u - x) < Math.abs(v[b] - x)) b = i; }); return b; };
      const nm = pts.every((p) => p.wl !== null), nx = xs.length, ny = ys.length;
      const maps = [0, 1, 2, 3, 4, 5].map(() => ys.map(() => new Array(nx).fill(null)));
      const names = ['retardance', 'fast_axis_deg', 'slow_axis_deg', 'diattenuation', 'depolarization_index', 'negativity'];
      const r1 = [], r2 = [], gs = [], wx = [], wy = []; let nphys = 0;
      const cx = 0.5 * (xs[0] + xs[nx - 1]), cy = 0.5 * (ys[0] + ys[ny - 1]);
      let rad = 0; for (const p of pts) rad = Math.max(rad, Math.sqrt((p.x - cx) ** 2 + (p.y - cy) ** 2)); rad = Math.max(rad, 1e-300);
      const val = (v) => (v === undefined ? null : v);
      for (const p of pts) {
        const a = analyse(p, tol), i = find(ys, p.y), j = find(xs, p.x), g = nm ? val(a.linear_retardance_nm) : val(a.linear_retardance_deg);
        maps[0][i][j] = g; maps[1][i][j] = val(a.fast_axis_deg); maps[2][i][j] = val(a.slow_axis_deg); maps[3][i][j] = val(a.diattenuation); maps[4][i][j] = val(a.depolarization_index); maps[5][i][j] = val(a.negativity);
        if (a.physical === true) nphys++;
        if (typeof g === 'number') { const psi = (typeof a.fast_axis_deg === 'number' ? a.fast_axis_deg : 0) * D2R; r1.push(g * Math.cos(2 * psi)); r2.push(g * Math.sin(2 * psi)); gs.push(g); wx.push((p.x - cx) / rad); wy.push((p.y - cy) / rad); }
      }
      const n = gs.length; let sm = 0, sq = 0, mn = Infinity, mx = -Infinity, s1 = 0, s2 = 0;
      for (const g of gs) { sm += g; sq += g * g; mn = Math.min(mn, g); mx = Math.max(mx, g); }
      for (const v of r1) s1 += v; for (const v of r2) s2 += v;
      const mean = sm / Math.max(n, 1), rms = Math.sqrt(sq / Math.max(n, 1)), meanFast = 0.5 * Math.atan2(s2, s1) / D2R;
      const terms = Math.min(Math.max(Number.isInteger(req.terms) && req.terms >= 0 ? req.terms : 15, 1), 37);
      let fit = null;
      if (gs.length >= terms) {
        const basis = zBasis('fringe', terms), A = gs.map((_, k) => basis.map((t) => zEval(t, wx[k], wy[k]))), c = zLsq(A, [r1, r2]);
        const resid = (y, cc) => { let s = 0; for (let k = 0; k < y.length; k++) { let v = 0; for (let i = 0; i < cc.length; i++) v += A[k][i] * cc[i]; s += (y[k] - v) ** 2; } return Math.sqrt(s / y.length); };
        fit = { basis: 'fringe', centre: [cx, cy], radius: rad, terms: basis.map((t, i) => ({ j: i + 1, name: zName(t), c_cos: c[0][i], c_sin: c[1][i], magnitude: Math.hypot(c[0][i], c[1][i]) })), residual_rms: [resid(r1, c[0]), resid(r2, c[1])] };
      }
      const out = { mode: 'map', x: xs, y: ys, unit: nm ? 'nm' : 'deg', n_points: pts.length, physical: nphys, retardance_stats: { mean, rms, min: mn, max: mx, pv: mx - mn, mean_fast_axis_deg: Math.hypot(s1, s2) > 1e-9 * gs.reduce((a, g) => a + Math.abs(g), 0) ? P.wrap(meanFast, 180) : null }, fit, import: info, maps: {} };
      names.forEach((nme, k) => { out.maps[nme] = maps[k]; });
      if (req.include_points === true) out.points = pts.map((p) => pointJson(p, tol));
      return out;
    }
    function run(req) {
      const mode = typeof req.mode === 'string' ? req.mode : req.model !== undefined && req.model !== null ? 'fit' : 'parse';
      if (mode === 'parse' || mode === 'analyze' || mode === 'analyse') return runParse(req);
      if (mode === 'fit') return runFit(req);
      if (mode === 'simulate') return runSimulate(req);
      if (mode === 'map') return runMap(req);
      if (mode === 'fit_design') return runFitDesign(req);
      if (mode === 'simulate_design') return runSimulateDesign(req);
      throw new Error('unknown mueller_data mode "' + mode + '" (parse, fit, simulate, map, fit_design, simulate_design)');
    }
    return { run, filmMueller };
  })();

  // ───────── Liquid-crystal cells (mirrors lc.rs) ─────────
  const LC = (() => {
    const D2R = Math.PI / 180, EPS0 = 8.854187817;
    const cauchyN = (c, wl) => { let n = c[0]; if (c.length > 1) n += c[1] / (wl * wl); if (c.length > 2) n += c[2] / (wl * wl * wl * wl); return n; };
    function indexOf(v, def) {
      if (v === undefined || v === null) return [def];
      if (typeof v === 'number') return [v];
      if (!Array.isArray(v)) throw new Error('an index is a number or Cauchy coefficients [A, B (µm²), C (µm⁴)]');
      const o = v.map((x) => { if (typeof x !== 'number') throw new Error('Cauchy coefficients are numbers'); return x; });
      if (!o.length || o.length > 3) throw new Error('Cauchy coefficients are [A], [A, B] or [A, B, C]');
      return o;
    }
    const PRESETS = { TN: [90, 2, 0, 0, 1.58, 1.48, 11, 6.5, 17, 13.4, 3.8, 5, 0, 90], STN: [240, 5, 0, 0.5, 1.63, 1.49, 11, 6.5, 17, 13.4, 3.8, 6, 45, 135], ECB: [0, 2, 45, 0, 1.58, 1.48, 11, 6.5, 17, 13.4, 3.8, 3, 0, 90], VA: [0, 88, 45, 0, 1.58, 1.48, 13, 7, 15, 3.6, 7.4, 3.5, 0, 90] };
    function parseCell(req) {
      const name = typeof req.preset === 'string' ? req.preset : 'TN', pr = PRESETS[name];
      if (!pr) throw new Error("unknown preset '" + name + "' (TN, STN, ECB, VA)");
      const c = req.cell && typeof req.cell === 'object' ? req.cell : {}, g = (k, d) => (typeof c[k] === 'number' ? c[k] : d), pre = g('pretilt_deg', pr[1]);
      const cell = { d: g('thickness_um', pr[11]), twist: g('twist_deg', pr[0]) * D2R, preB: pre * D2R, preT: g('pretilt_top_deg', pre) * D2R, rub: g('rubbing_deg', pr[2]) * D2R, q0d: 2 * Math.PI * g('d_over_p', pr[3]),
        ne: indexOf(c.ne, pr[4]), no: indexOf(c.no, pr[5]), k11: g('k11', pr[6]), k22: g('k22', pr[7]), k33: g('k33', pr[8]), ePar: g('eps_par', pr[9]), ePerp: g('eps_perp', pr[10]), ng: g('glass_index', 1.5) };
      if (!(cell.d > 0) || !(cell.k11 > 0 && cell.k22 > 0 && cell.k33 > 0) || !(cell.ePerp > 0 && cell.ePar > 0)) throw new Error('cell thickness, elastic constants and permittivities must be positive');
      if (Math.abs(cell.preB) > 90 * D2R + 1e-9 || Math.abs(cell.preT) > 90 * D2R + 1e-9) throw new Error('pretilt is between −90° and 90°');
      return [cell, typeof req.polarizer_deg === 'number' ? req.polarizer_deg : pr[12], typeof req.analyzer_deg === 'number' ? req.analyzer_deg : pr[13]];
    }
    function energyOf(c, n, v2) {
      const A = (t) => { const s = Math.sin(t), co = Math.cos(t); return c.k11 * co * co + c.k33 * s * s; };
      const dA = (t) => (c.k33 - c.k11) * Math.sin(2 * t);
      const B = (t) => { const s = Math.sin(t), co = Math.cos(t), cc = co * co, ss = s * s; return cc * (c.k22 * cc + c.k33 * ss); };
      const dB = (t) => { const s = Math.sin(t), co = Math.cos(t), cc = co * co, ss = s * s; return Math.sin(2 * t) * (-2 * c.k22 * cc + c.k33 * (cc - ss)); };
      const ezz = (t) => { const s = Math.sin(t); return c.ePerp + (c.ePar - c.ePerp) * s * s; };
      const dezz = (t) => (c.ePar - c.ePerp) * Math.sin(2 * t);
      const full = (x) => { const th = new Array(n + 1).fill(0), ph = new Array(n + 1).fill(0); th[0] = c.preB; th[n] = c.preT; ph[0] = c.rub; ph[n] = c.rub + c.twist; for (let j = 1; j < n; j++) { th[j] = x[2 * (j - 1)]; ph[j] = x[2 * (j - 1) + 1]; } return [th, ph]; };
      const energy = (x) => {
        const [th, ph] = full(x), h = 1 / n; let f = 0, ii = 0;
        for (let k = 0; k < n; k++) { const m = 0.5 * (th[k] + th[k + 1]), dt = (th[k + 1] - th[k]) / h, dp = (ph[k + 1] - ph[k]) / h, cm = Math.cos(m); f += h * (0.5 * A(m) * dt * dt + 0.5 * B(m) * dp * dp - c.k22 * c.q0d * cm * cm * dp); ii += h / ezz(m); }
        return f - 0.5 * v2 / ii;
      };
      const grad = (x) => {
        const [th, ph] = full(x), h = 1 / n; let ii = 0;
        for (let k = 0; k < n; k++) ii += h / ezz(0.5 * (th[k] + th[k + 1]));
        const ef = 0.5 * v2 / (ii * ii), g = new Array(2 * (n - 1)).fill(0);
        for (let k = 0; k < n; k++) {
          const m = 0.5 * (th[k] + th[k + 1]), dt = (th[k + 1] - th[k]) / h, dp = (ph[k + 1] - ph[k]) / h, a = A(m), b = B(m), q = c.k22 * c.q0d;
          const dm = h * (0.5 * dA(m) * dt * dt + 0.5 * dB(m) * dp * dp + q * Math.sin(2 * m) * dp) + ef * h * (-dezz(m) / (ezz(m) * ezz(m)));
          const cm = Math.cos(m), gt = a * dt, gp = b * dp - q * cm * cm;
          for (const [node, sgn] of [[k, -1], [k + 1, 1]]) if (node >= 1 && node < n) { const i = 2 * (node - 1); g[i] += 0.5 * dm + sgn * gt; g[i + 1] += sgn * gp; }
        }
        return g;
      };
      return { energy, grad, full };
    }
    function bandSolve(a, w, b) {
      const n = b.length, l = []; for (let i = 0; i < n; i++) l.push(new Array(w + 1).fill(0));
      for (let i = 0; i < n; i++) for (let j = Math.max(i - w, 0); j <= i; j++) {
        let s = a[i][j + w - i];
        for (let k = Math.max(Math.max(i - w, 0), Math.max(j - w, 0)); k < j; k++) s -= l[i][k + w - i] * l[j][k + w - j];
        if (i === j) { if (!(s > 0)) return null; l[i][w] = Math.sqrt(s); } else l[i][j + w - i] = s / l[j][w];
      }
      const y = new Array(n).fill(0);
      for (let i = 0; i < n; i++) { let s = b[i]; for (let k = Math.max(i - w, 0); k < i; k++) s -= l[i][k + w - i] * y[k]; y[i] = s / l[i][w]; }
      const x = new Array(n).fill(0);
      for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < Math.min(i + w + 1, n); k++) s -= l[k][i + w - k] * x[k]; x[i] = s / l[i][w]; }
      return x;
    }
    function relax(e, x0) {
      const m = x0.length; if (!m) return x0;
      const w = 3; let x = x0, f = e.energy(x), lam = 1e-6;
      for (let it = 0; it < 200; it++) {
        const g = e.grad(x); let gn = 0; for (const v of g) gn = Math.max(gn, Math.abs(v));
        if (gn < 1e-11) break;
        const hs = 1e-6, hb = []; for (let i = 0; i < m; i++) hb.push(new Array(2 * w + 1).fill(0));
        for (let col = 0; col < 2 * w + 1; col++) {
          const xp = x.slice(); for (let j = col; j < m; j += 2 * w + 1) xp[j] += hs;
          const gp = e.grad(xp);
          for (let j = col; j < m; j += 2 * w + 1) for (let i = Math.max(j - w, 0); i < Math.min(j + w + 1, m); i++) hb[i][j + w - i] = (gp[i] - g[i]) / hs;
        }
        for (let i = 0; i < m; i++) for (let j = i + 1; j < Math.min(i + w + 1, m); j++) { const v = 0.5 * (hb[i][j + w - i] + hb[j][i + w - j]); hb[i][j + w - i] = v; hb[j][i + w - j] = v; }
        let scale = 1e-12; for (let i = 0; i < m; i++) scale = Math.max(scale, Math.abs(hb[i][w]));
        let moved = false;
        for (let tries = 0; tries < 40; tries++) {
          const a = hb.map((r) => r.slice()); for (let i = 0; i < m; i++) a[i][w] += lam * scale;
          const d = bandSolve(a, w, g.map((v) => -v));
          if (d) {
            let t = 1, gd = 0; for (let i = 0; i < m; i++) gd += -g[i] * d[i];
            for (let ls = 0; ls < 30; ls++) {
              const xn = x.map((v, i) => v + t * d[i]), fn = e.energy(xn);
              if (fn <= f - 1e-4 * t * Math.max(gd, 0) || Math.abs(fn - f) <= 1e-15 * Math.max(Math.abs(f), 1)) {
                let dm = 0; for (const v of d) dm = Math.max(dm, Math.abs(v)); dm *= t;
                x = xn; f = fn; moved = dm > 1e-13; break;
              }
              t *= 0.5;
            }
            break;
          }
          lam = Math.max(lam * 10, 1e-6);
        }
        lam = Math.max(lam / 10, 1e-12);
        if (!moved) break;
      }
      return x;
    }
    function profiles(c, n, volts) {
      const m = 2 * (n - 1); let x = new Array(m).fill(0);
      for (let j = 1; j < n; j++) { const t = j / n; x[2 * (j - 1)] = c.preB + (c.preT - c.preB) * t; x[2 * (j - 1) + 1] = c.rub + c.twist * t; }
      let seeded = false; const out = [];
      for (const v of volts) {
        if (Math.abs(v) > 0 && !seeded) { const dir = c.ePar >= c.ePerp ? 1 : -1; for (let j = 1; j < n; j++) x[2 * (j - 1)] += dir * 0.02 * Math.sin(Math.PI * j / n); seeded = true; }
        const e = energyOf(c, n, EPS0 * v * v);
        x = relax(e, x.slice());
        const [th, ph] = e.full(x); out.push({ th, ph });
      }
      return out;
    }
    const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]], cadd = (a, b) => [a[0] + b[0], a[1] + b[1]], csub = (a, b) => [a[0] - b[0], a[1] - b[1]], cs = (a, k) => [a[0] * k, a[1] * k];
    function cellJones(c, p, wl, al, be) {
      const ne = cauchyN(c.ne, wl), no = cauchyN(c.no, wl), ne2 = ne * ne, no2 = no * no, dl = ne2 - no2, n = p.th.length - 1;
      const k0h = 2 * Math.PI / wl * c.d / n, qo = Math.sqrt(Math.max(no2 - al * al - be * be, 0));
      let J = [[[1, 0], [0, 0]], [[0, 0], [1, 0]]];
      for (let k = 0; k < n; k++) {
        const t = 0.5 * (p.th[k] + p.th[k + 1]), f = 0.5 * (p.ph[k] + p.ph[k + 1]), cv = [Math.cos(t) * Math.cos(f), Math.cos(t) * Math.sin(f), Math.sin(t)];
        const s = cv[0] * al + cv[1] * be, qa = no2 + dl * cv[2] * cv[2], qb = 2 * dl * cv[2] * s, qc = no2 * (al * al + be * be) + dl * s * s - ne2 * no2;
        const qe = (-qb + Math.sqrt(Math.max(qb * qb - 4 * qa * qc, 0))) / (2 * qa);
        const ko = [al, be, qo];
        let eo = [ko[1] * cv[2] - ko[2] * cv[1], ko[2] * cv[0] - ko[0] * cv[2], ko[0] * cv[1] - ko[1] * cv[0]];
        const ke = [al, be, qe], kc = ke[0] * cv[0] + ke[1] * cv[1] + ke[2] * cv[2], kk = ke[0] * ke[0] + ke[1] * ke[1] + ke[2] * ke[2];
        const d = [ke[0] * kc - cv[0] * kk, ke[1] * kc - cv[1] * kk, ke[2] * kc - cv[2] * kk], dc = d[0] * cv[0] + d[1] * cv[1] + d[2] * cv[2];
        let ee = [(d[0] - dl / ne2 * dc * cv[0]) / no2, (d[1] - dl / ne2 * dc * cv[1]) / no2, (d[2] - dl / ne2 * dc * cv[2]) / no2];
        const nO = Math.sqrt(eo[0] * eo[0] + eo[1] * eo[1]), nE = Math.sqrt(ee[0] * ee[0] + ee[1] * ee[1]);
        if (nO < 1e-9 || nE < 1e-9 || Math.abs(eo[0] * ee[1] - eo[1] * ee[0]) < 1e-9 * nO * nE) { eo = [1, 0, 0]; ee = [0, 1, 0]; }
        const bx0 = eo[0], by0 = eo[1], bx1 = ee[0], by1 = ee[1], det = bx0 * by1 - bx1 * by0, po = k0h * qo, pe = k0h * qe;
        const e0 = [Math.cos(po), Math.sin(po)], e1 = [Math.cos(pe), Math.sin(pe)];
        const s00 = cs(csub(cs(e0, bx0 * by1), cs(e1, bx1 * by0)), 1 / det), s01 = cs(cadd(cs(e0, -bx0 * bx1), cs(e1, bx1 * bx0)), 1 / det);
        const s10 = cs(csub(cs(e0, by0 * by1), cs(e1, by1 * by0)), 1 / det), s11 = cs(cadd(cs(e0, -by0 * bx1), cs(e1, by1 * bx0)), 1 / det);
        const S = [[s00, s01], [s10, s11]];
        J = [[cadd(cmul(S[0][0], J[0][0]), cmul(S[0][1], J[1][0])), cadd(cmul(S[0][0], J[0][1]), cmul(S[0][1], J[1][1]))], [cadd(cmul(S[1][0], J[0][0]), cmul(S[1][1], J[1][0])), cadd(cmul(S[1][0], J[0][1]), cmul(S[1][1], J[1][1]))]];
      }
      return J;
    }
    function polField(psi, al, be, ng) {
      const kz = Math.sqrt(Math.max(ng * ng - al * al - be * be, 0)), k = [al / ng, be / ng, kz / ng], a = [-Math.sin(psi), Math.cos(psi), 0];
      const e = [k[1] * a[2] - k[2] * a[1], k[2] * a[0] - k[0] * a[2], k[0] * a[1] - k[1] * a[0]], n = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
      const sg = e[0] * Math.cos(psi) + e[1] * Math.sin(psi) < 0 ? -1 : 1;
      return [sg * e[0] / n, sg * e[1] / n, sg * e[2] / n];
    }
    function transmittance(c, p, wl, aoi, az, pol, ana) {
      const s = Math.sin(aoi * D2R), al = s * Math.cos(az * D2R), be = s * Math.sin(az * D2R), J = cellJones(c, p, wl, al, be);
      const e1 = polField(pol * D2R, al, be, c.ng), e2 = polField(ana * D2R, al, be, c.ng);
      const ex = cadd(cs(J[0][0], e1[0]), cs(J[0][1], e1[1])), ey = cadd(cs(J[1][0], e1[0]), cs(J[1][1], e1[1]));
      const kz = Math.sqrt(Math.max(c.ng * c.ng - al * al - be * be, 1e-12)), ez = cs(cadd(cs(ex, al), cs(ey, be)), -1 / kz);
      const t = cadd(cadd(cs(ex, e2[0]), cs(ey, e2[1])), cs(ez, e2[2]));
      return t[0] * t[0] + t[1] * t[1];
    }
    const grid = (k) => (380 + 5 * k) * 1e-3;
    function photopic(c, p, aoi, az, pol, ana) { const r = new Array(81); for (let k = 0; k < 81; k++) r[k] = transmittance(c, p, grid(k), aoi, az, pol, ana); return xyzObject(r, ILL_D65); }
    const xyOf = (x) => { const s = x[0] + x[1] + x[2]; return s > 0 ? [x[0] / s, x[1] / s] : [NaN, NaN]; };
    const nn = (x) => (Number.isFinite(x) ? x : null);
    function run(req) {
      const [c, pol, ana] = parseCell(req), n = Math.min(Math.max(Number.isInteger(req.layers) && req.layers >= 0 ? req.layers : 40, 4), 400), wl = typeof req.wl === 'number' ? req.wl : 0.55;
      let volts;
      if (Array.isArray(req.voltages)) volts = req.voltages.map((v) => { if (typeof v !== 'number') throw new Error('voltages are numbers'); return v; });
      else { volts = []; for (let k = 0; k <= 24; k++) volts.push(0.25 * k); }
      const order = volts.map((_, i) => i).sort((a, b) => (Math.abs(volts[a]) - Math.abs(volts[b])) || (a - b));
      const profs = profiles(c, n, order.map((i) => volts[i])), colour = req.colour === undefined ? true : !!req.colour, vt = new Array(volts.length);
      order.forEach((i, k) => {
        const p = profs[k]; let mx = -Infinity; for (const t of p.th) mx = Math.max(mx, t);
        const o = { voltage: volts[i], transmittance: transmittance(c, p, wl, 0, 0, pol, ana), mid_tilt_deg: p.th[Math.floor(n / 2)] / D2R, max_tilt_deg: mx / D2R, profile: { tilt_deg: p.th.map((t) => t / D2R), twist_deg: p.ph.map((t) => t / D2R) } };
        if (colour) { const x = photopic(c, p, 0, 0, pol, ana), xy = xyOf(x); o.Y = x[1]; o.x = nn(xy[0]); o.y = nn(xy[1]); }
        vt[i] = o;
      });
      const de = c.ePar - c.ePerp, th = (k) => (Math.abs(de) > 0 ? Math.PI * Math.sqrt(k / (EPS0 * Math.abs(de))) : null), tw = c.twist / Math.PI;
      const out = { cell: { thickness_um: c.d, twist_deg: c.twist / D2R, pretilt_deg: c.preB / D2R, pretilt_top_deg: c.preT / D2R, rubbing_deg: c.rub / D2R, d_over_p: c.q0d / (2 * Math.PI), ne: cauchyN(c.ne, wl), no: cauchyN(c.no, wl), k11: c.k11, k22: c.k22, k33: c.k33, eps_par: c.ePar, eps_perp: c.ePerp, glass_index: c.ng, delta_n_d_nm: (cauchyN(c.ne, wl) - cauchyN(c.no, wl)) * c.d * 1000 },
        polarizer_deg: pol, analyzer_deg: ana, wl, layers: n, thresholds_v: { splay: th(c.k11), bend: th(c.k33), twist_cell: th(c.k11 + (c.k33 - 2 * c.k22) * tw * tw) }, vt };
      if (req.view !== undefined && req.view !== null) {
        const v = req.view;
        let vv;
        if (Array.isArray(v.voltages)) vv = v.voltages.map((x) => { if (typeof x !== 'number') throw new Error('view voltages are numbers'); return x; });
        else vv = [volts.length ? volts[0] : 0, volts.length ? volts[volts.length - 1] : 5];
        if (vv.length !== 2) throw new Error('view.voltages is [bright, dark]');
        const max = Math.min(Math.max(typeof v.max_aoi_deg === 'number' ? v.max_aoi_deg : 60, 0), 85), st = Math.max(typeof v.aoi_step_deg === 'number' ? v.aoi_step_deg : 5, 0.5), azs = Math.max(typeof v.azimuth_step_deg === 'number' ? v.azimuth_step_deg : 15, 1), photo = v.photopic === true;
        const o2 = Math.abs(vv[1]) < Math.abs(vv[0]) ? [1, 0] : [0, 1], pp = profiles(c, n, [vv[o2[0]], vv[o2[1]]]), pb = pp[o2.indexOf(0)], pd = pp[o2.indexOf(1)];
        const na = Math.round(max / st) + 1, nz = Math.round(360 / azs), aoi = [], az = [];
        for (let i = 0; i < na; i++) aoi.push(Math.min(i * st, max));
        for (let i = 0; i < nz; i++) az.push(i * 360 / nz);
        const tb = [], td = [], cr = [];
        for (const a of aoi) { const rb = [], rd = [], rc = []; for (const z of az) { const b = photo ? photopic(c, pb, a, z, pol, ana)[1] / 100 : transmittance(c, pb, wl, a, z, pol, ana), d = photo ? photopic(c, pd, a, z, pol, ana)[1] / 100 : transmittance(c, pd, wl, a, z, pol, ana); rb.push(b); rd.push(d); rc.push(b / Math.max(d, 1e-9)); } tb.push(rb); td.push(rd); cr.push(rc); }
        out.view = { voltages: vv, aoi_deg: aoi, azimuth_deg: az, photopic: photo, bright: tb, dark: td, contrast: cr, contrast_normal: cr[0][0] };
      }
      return out;
    }
    return { run };
  })();

  // ───────── Polarimeters: design, simulate, measure, calibrate (mirrors polarimeter.rs) ─────────
  const PM = (() => {
    const P = PS.lib, D2R = Math.PI / 180;
    const retarder = (delta, axis) => { const r = P.elRot({ kind: 0, ret: delta, axis }, 1); return [[1, 0, 0, 0], [0, r[0][0], r[0][1], r[0][2]], [0, r[1][0], r[1][1], r[1][2]], [0, r[2][0], r[2][1], r[2][2]]]; };
    const polarizer = (psi) => { const c = Math.cos(2 * psi * D2R), s = Math.sin(2 * psi * D2R); return [[0.5, 0.5 * c, 0.5 * s, 0], [0.5 * c, 0.5 * c * c, 0.5 * c * s, 0], [0.5 * s, 0.5 * c * s, 0.5 * s * s, 0], [0, 0, 0, 0]]; };
    const mm = (a, b) => { const o = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[i][k] * b[k][j]; o[i][j] = s; } return o; };
    const PN = ['retardance1_deg', 'retardance2_deg', 'offset1_deg', 'offset2_deg', 'analyzer_deg', 'polarizer_deg', 'retardance_scale'];
    const sysDefault = (k) => (k === 0 ? [132, 0, 0, 0, 0, 0, 1] : k === 1 ? [0, 0, 0, 0, 0, 0, 1] : [127, 127, 0, 0, 0, 0, 1]);
    function vectors(d, p) {
      const o = [];
      if (d.kind === 0) { const pa = polarizer(p[4]); for (const t of d.angles) { const m = mm(pa, retarder(p[0], t + p[2])); o.push([m[0], [1, 0, 0, 0]]); } }
      else if (d.kind === 1) { const pa = polarizer(p[4]); for (const r of d.lcvr) { const m = mm(pa, mm(retarder(p[6] * r[1], d.axes[1] + p[3]), retarder(p[6] * r[0], d.axes[0] + p[2]))); o.push([m[0], [1, 0, 0, 0]]); } }
      else { const pa = polarizer(p[4]), pp = polarizer(p[5]); for (let k = 0; k < d.n; k++) { const t = 180 * k / d.n, gen = mm(retarder(p[0], t + p[2]), pp), ana = mm(pa, retarder(p[1], d.ratio * t + p[3])); o.push([ana[0], [gen[0][0], gen[1][0], gen[2][0], gen[3][0]]]); } }
      return o;
    }
    const wmat = (d, p) => vectors(d, p).map(([a, g]) => (d.kind === 2 ? [...Array(16).keys()].map((e) => a[e >> 2] * g[e % 4]) : a.slice()));
    function symEig(a0) {
      const n = a0.length, a = a0.map((r) => r.slice());
      for (let it = 0; it < 100; it++) {
        let off = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) off += a[i][j] * a[i][j];
        if (off < 1e-30) break;
        for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
          if (Math.abs(a[p][q]) < 1e-300) continue;
          const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
          const t = th === 0 ? 1 : (th > 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
          for (let k = 0; k < n; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
          for (let k = 0; k < n; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
        }
      }
      return [...Array(n).keys()].map((i) => a[i][i]).sort((x, y) => x - y);
    }
    const gram = (w) => { const m = w[0].length, g = []; for (let i = 0; i < m; i++) g.push(new Array(m).fill(0)); for (const row of w) for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) g[i][j] += row[i] * row[j]; return g; };
    function inv(a) { const n = a.length, cols = []; for (let k = 0; k < n; k++) { const e = new Array(n).fill(0); e[k] = 1; const c = P.solveLin(a.map((r) => r.slice()), e); if (!c) return null; cols.push(c); } return [...Array(n).keys()].map((i) => [...Array(n).keys()].map((j) => cols[j][i])); }
    function figures(w) {
      const g = gram(w), e = symEig(g), lo = e[0], hi = e[e.length - 1], kappa = lo > hi * 1e-14 ? Math.sqrt(hi / lo) : Infinity;
      const gi = Number.isFinite(kappa) ? inv(g) : null;
      if (gi) { const d = g.map((_, i) => gi[i][i]); return [kappa, d.reduce((a, b) => a + b, 0), d]; }
      return [kappa, Infinity, g.map(() => Infinity)];
    }
    function nelderMead(f, x0, step, iters) {
      const n = x0.length; let s = [x0.slice()];
      for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += step; s.push(x); }
      let fv = s.map((x) => f(x));
      for (let it = 0; it < iters; it++) {
        const idx = [...Array(n + 1).keys()].sort((a, b) => (fv[a] - fv[b]) || (a - b));
        s = idx.map((i) => s[i]); fv = idx.map((i) => fv[i]);
        if (Math.abs(fv[n] - fv[0]) <= 1e-13 * Math.max(Math.abs(fv[0]), 1e-13)) break;
        const cen = new Array(n).fill(0); for (const x of s.slice(0, n)) for (let i = 0; i < n; i++) cen[i] += x[i] / n;
        const pt = (t) => cen.map((c, i) => c + t * (s[n][i] - c));
        const xr = pt(-1), fr = f(xr);
        if (fr < fv[0]) { const xe = pt(-2), fe = f(xe); if (fe < fr) { s[n] = xe; fv[n] = fe; } else { s[n] = xr; fv[n] = fr; } }
        else if (fr < fv[n - 1]) { s[n] = xr; fv[n] = fr; }
        else {
          const xc = fr < fv[n] ? pt(-0.5) : pt(0.5), fc = f(xc);
          if (fc < Math.min(fv[n], fr)) { s[n] = xc; fv[n] = fc; }
          else for (let k = 1; k <= n; k++) { const x = s[0].map((v, i) => v + 0.5 * (s[k][i] - v)); fv[k] = f(x); s[k] = x; }
        }
      }
      let b = 0; for (let i = 1; i <= n; i++) if (fv[i] < fv[b]) b = i;
      return [s[b].slice(), fv[b]];
    }
    function parseDesign(req) {
      const t = typeof req.type === 'string' ? req.type : 'rotating_retarder', kind = t === 'rotating_retarder' ? 0 : t === 'lcvr' ? 1 : t === 'drr' ? 2 : -1;
      if (kind < 0) throw new Error("unknown polarimeter type '" + t + "' (rotating_retarder, lcvr, drr)");
      const p = sysDefault(kind), sys = req.system && typeof req.system === 'object' ? req.system : {};
      PN.forEach((nm, i) => { if (typeof sys[nm] === 'number') p[i] = sys[nm]; });
      if (kind === 0 && typeof req.retardance_deg === 'number') p[0] = req.retardance_deg;
      if (kind === 2) { if (typeof req.retardance1_deg === 'number') p[0] = req.retardance1_deg; if (typeof req.retardance2_deg === 'number') p[1] = req.retardance2_deg; }
      const n = Number.isInteger(req.n) && req.n >= 0 ? req.n : null;
      const d = { kind, n: 0, angles: [], lcvr: [], axes: [0, 45], ratio: typeof req.ratio === 'number' ? req.ratio : 5 };
      if (kind === 0) {
        if (Array.isArray(req.angles_deg)) d.angles = req.angles_deg.map((v) => { if (typeof v !== 'number') throw new Error('angles are numbers'); return v; });
        else { const nn = Math.max(n === null ? 4 : n, 4); for (let k = 0; k < nn; k++) d.angles.push(180 * k / nn); }
        d.n = d.angles.length;
        if (d.n < 4) throw new Error('a Stokes polarimeter needs at least 4 measurements');
      } else if (kind === 1) {
        if (Array.isArray(req.axes_deg)) { if (req.axes_deg.length !== 2) throw new Error('axes_deg is [first, second]'); d.axes = [typeof req.axes_deg[0] === 'number' ? req.axes_deg[0] : 0, typeof req.axes_deg[1] === 'number' ? req.axes_deg[1] : 45]; }
        if (Array.isArray(req.retardances_deg)) for (const r of req.retardances_deg) { if (!Array.isArray(r) || r.length !== 2) throw new Error('retardances_deg is a list of [δ₁, δ₂] pairs'); d.lcvr.push([typeof r[0] === 'number' ? r[0] : 0, typeof r[1] === 'number' ? r[1] : 0]); }
        else { const nn = Math.max(n === null ? 4 : n, 4); for (let k = 0; k < nn; k++) d.lcvr.push([90 + 360 * P.halton(k + 1, 2), 90 + 360 * P.halton(k + 1, 3)]); }
        d.n = d.lcvr.length;
        if (d.n < 4) throw new Error('a Stokes polarimeter needs at least 4 measurements');
      } else d.n = Math.max(n === null ? 36 : n, 16);
      const free = [];
      if (req.optimize === true) { if (kind === 0) { free.push(true); for (let i = 0; i < d.n; i++) free.push(true); } else if (kind === 1) for (let i = 0; i < 2 * d.n; i++) free.push(true); else free.push(true, true); }
      return [d, p, free];
    }
    const designVars = (d, p) => (d.kind === 0 ? [p[0]].concat(d.angles) : d.kind === 1 ? d.lcvr.flatMap((r) => [r[0], r[1]]) : [p[0], p[1]]);
    function setDesign(d, p, x) { if (d.kind === 0) { p[0] = x[0]; d.angles = d.angles.map((_, i) => x[i + 1]); } else if (d.kind === 1) d.lcvr = d.lcvr.map((_, i) => [x[2 * i], x[2 * i + 1]]); else { p[0] = x[0]; p[1] = x[1]; } }
    const cloneD = (d) => ({ kind: d.kind, n: d.n, angles: d.angles.slice(), lcvr: d.lcvr.map((r) => r.slice()), axes: d.axes.slice(), ratio: d.ratio });
    const nn = (v) => (Number.isFinite(v) ? v : null);
    function designJson(d, p) {
      const w = wmat(d, p), [k, ewv, vr] = figures(w), sys = {}; PN.forEach((n, i) => { sys[n] = p[i]; });
      const o = { type: ['rotating_retarder', 'lcvr', 'drr'][d.kind], measurements: d.n, condition_number: nn(k), ewv: nn(ewv), variance: vr.map(nn), w, system: sys };
      if (d.kind === 0) { o.angles_deg = d.angles; o.retardance_deg = p[0]; } else if (d.kind === 1) { o.axes_deg = d.axes; o.retardances_deg = d.lcvr; } else { o.ratio = d.ratio; o.retardance1_deg = p[0]; o.retardance2_deg = p[1]; }
      if (d.kind < 2) o.analyzer_states = vectors(d, p).map(([a]) => { const n = Math.max(Math.sqrt(a[1] * a[1] + a[2] * a[2] + a[3] * a[3]), 1e-300); return [a[1] / n, a[2] / n, a[3] / n]; });
      return o;
    }
    const PR10 = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29];
    function runDesign(req) {
      let [d, p, free] = parseDesign(req);
      const before = designJson(d, p);
      if (!free.length) return { mode: 'design', design: before };
      const ewvObj = req.objective === 'ewv', starts = Math.min(Math.max(Number.isInteger(req.starts) && req.starts >= 0 ? req.starts : 8, 1), 64), x0 = designVars(d, p);
      const obj = (x) => { const dd = cloneD(d), pp = p.slice(); setDesign(dd, pp, x); const [k, e] = figures(wmat(dd, pp)), v = ewvObj ? e : k; return Number.isFinite(v) ? v : 1e12; };
      let best = null;
      for (let s = 0; s < starts; s++) {
        const xs = s === 0 ? x0.slice() : x0.map((v, i) => v + 60 * (P.halton(s + 1, PR10[i % 10]) - 0.5));
        let x = nelderMead(obj, xs, 20, 4000)[0];
        for (let r = 0; r < 3; r++) x = nelderMead(obj, x, 2, 4000)[0];
        const v = obj(x);
        if (best === null || v < best[1] - 1e-12) best = [x, v];
      }
      setDesign(d, p, best[0]);
      if (d.kind === 0) { d.angles = d.angles.map((a) => P.wrap(a, 180)); p[0] = P.wrap(p[0], 360); }
      else if (d.kind === 1) d.lcvr = d.lcvr.map((r) => [P.wrap(r[0], 360), P.wrap(r[1], 360)]);
      else { p[0] = P.wrap(p[0], 360); p[1] = P.wrap(p[1], 360); }
      return { mode: 'design', objective: ewvObj ? 'ewv' : 'condition', initial: before, design: designJson(d, p) };
    }
    function sampleMueller(v) {
      const id = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
      if (v === 'air' || v === undefined || v === null) return id;
      if (typeof v === 'object' && typeof v.polarizer_deg === 'number') return polarizer(v.polarizer_deg).map((r) => r.map((x) => x * 2));
      if (typeof v === 'object' && v.retarder && typeof v.retarder === 'object') return retarder(typeof v.retarder.retardance_deg === 'number' ? v.retarder.retardance_deg : 90, typeof v.retarder.axis_deg === 'number' ? v.retarder.axis_deg : 0);
      if (typeof v === 'object' && Array.isArray(v.stokes)) { const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; for (let i = 0; i < 4; i++) { if (typeof v.stokes[i] !== 'number') throw new Error('stokes is [S0, S1, S2, S3]'); m[i][0] = v.stokes[i]; } return m; }
      if (typeof v === 'object' && Array.isArray(v.mueller)) { const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const x = v.mueller[i] && v.mueller[i][j]; if (typeof x !== 'number') throw new Error('mueller is a 4 × 4 array'); m[i][j] = x; } return m; }
      throw new Error('a sample is "air", {polarizer_deg}, {retarder: {retardance_deg, axis_deg}}, {stokes} or {mueller}');
    }
    const intensities = (d, p, m, scale) => vectors(d, p).map(([a, g]) => { let s = 0; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) s += a[i] * m[i][j] * g[j]; return scale * s; });
    function lsq(w, gi, y) { const m = w[0].length, wty = new Array(m).fill(0); w.forEach((row, k) => { for (let i = 0; i < m; i++) wty[i] += row[i] * y[k]; }); return [...Array(m).keys()].map((i) => { let s = 0; for (let j = 0; j < m; j++) s += gi[i][j] * wty[j]; return s; }); }
    function runSimulate(req) {
      const [d, p] = parseDesign(req), sigma = typeof req.noise === 'number' ? req.noise : 0, i0 = typeof req.source_intensity === 'number' ? req.source_intensity : 1;
      const rng = mulberry(Number.isInteger(req.seed) && req.seed >= 0 ? req.seed >>> 0 : 1);
      if (!Array.isArray(req.samples)) throw new Error('simulate needs samples');
      const gauss = () => { const u1 = 1 - rng(), u2 = rng(); return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); };
      const out = req.samples.map((s) => { const v = intensities(d, p, sampleMueller(s.sample), i0); if (sigma > 0) for (let i = 0; i < v.length; i++) v[i] += sigma * gauss(); return { sample: s.sample, intensities: v }; });
      let mc = null;
      if (Number.isInteger(req.trials) && req.trials >= 0) {
        const w = wmat(d, p), gi = inv(gram(w));
        if (gi && req.samples.length) {
          const m = sampleMueller(req.samples[0].sample), truth = d.kind === 2 ? [...Array(16).keys()].map((e) => m[e >> 2][e % 4]) : [0, 1, 2, 3].map((i) => m[i][0]);
          const clean = intensities(d, p, m, 1), np = truth.length, vr = new Array(np).fill(0);
          for (let t = 0; t < req.trials; t++) { const noisy = clean.map((x) => x + sigma * gauss()), est = lsq(w, gi, noisy); for (let i = 0; i < np; i++) vr[i] += (est[i] - truth[i]) ** 2 / req.trials; }
          mc = { trials: req.trials, variance: vr, predicted: [...Array(np).keys()].map((i) => sigma * sigma * gi[i][i]) };
        }
      }
      return { mode: 'simulate', design: designJson(d, p), data: out, monte_carlo: mc };
    }
    function runMeasure(req) {
      const [d, p] = parseDesign(req);
      if (!Array.isArray(req.intensities)) throw new Error('measure needs intensities');
      const y = req.intensities.map((v) => { if (typeof v !== 'number') throw new Error('intensities are numbers'); return v; });
      if (y.length !== d.n) throw new Error(y.length + ' intensities for ' + d.n + ' measurements');
      const w = wmat(d, p), kappa = figures(w)[0];
      if (!(kappa < 1e8)) throw new Error('the measurement matrix is singular or nearly so (condition number ' + (Number.isFinite(kappa) ? kappa.toExponential(3).replace(/e([+-])(\d)$/, 'e$1$2').replace('e+', 'e') : 'inf') + '): this design cannot measure everything');
      const gi = inv(gram(w));
      if (!gi) throw new Error('the measurement matrix is singular: this design cannot measure everything');
      const est = lsq(w, gi, y), fit = w.map((r) => r.reduce((s, a, i) => s + a * est[i], 0));
      let ss = 0; fit.forEach((a, i) => { ss += (a - y[i]) ** 2; });
      const o = { mode: 'measure', residual_rms: Math.sqrt(ss / y.length) };
      if (d.kind === 2) { const m = [0, 1, 2, 3].map((i) => est.slice(4 * i, 4 * i + 4)); o.mueller = m; const lc = luChipman(m); if (lc) o.decomposition = lcJson(lc); }
      else { o.stokes = est; const s0 = est[0]; o.dop = s0 > 0 ? Math.sqrt(est[1] * est[1] + est[2] * est[2] + est[3] * est[3]) / s0 : null; }
      return o;
    }
    function runCalibrate(req) {
      const [d, p0] = parseDesign(req);
      if (!Array.isArray(req.data)) throw new Error('calibrate needs data: [{sample, intensities}]');
      const sm = req.data.map((e) => { const m = sampleMueller(e.sample); if (!Array.isArray(e.intensities)) throw new Error('each data entry has intensities'); const y = e.intensities.map((v) => { if (typeof v !== 'number') throw new Error('intensities are numbers'); return v; }); if (y.length !== d.n) throw new Error(y.length + ' intensities for ' + d.n + ' measurements'); return [m, y]; });
      const defFree = d.kind === 0 ? [0, 2, 4] : d.kind === 1 ? [6, 2, 3, 4] : [0, 1, 2, 3, 4];
      const free = Array.isArray(req.free) ? req.free.map((v) => { const i = typeof v === 'string' ? PN.indexOf(v) : -1; if (i < 0) throw new Error('free names are ' + PN.join(', ')); return i; }) : defFree;
      const i0 = typeof req.source_intensity === 'number' ? req.source_intensity : 1, np = free.length + 1;
      const build = (x) => { const p = p0.slice(); free.forEach((i, k) => { p[i] = x[k]; }); return [p, x[free.length]]; };
      const res = (x) => { const [p, s] = build(x), r = []; for (const [m, y] of sm) { const v = intensities(d, p, m, s); v.forEach((a, i) => r.push(a - y[i])); } return r; };
      const x0 = free.map((i) => p0[i]).concat([i0]), [x, cost] = P.lm(res, x0, 300), nres = sm.length * d.n, jac = P.jacobian(res, x, nres);
      const a = []; for (let i = 0; i < np; i++) { a.push(new Array(np).fill(0)); for (let j = 0; j < np; j++) { let s = 0; for (let q = 0; q < nres; q++) s += jac[q][i] * jac[q][j]; a[i][j] = s; } }
      const s2 = nres > np ? cost / (nres - np) : NaN, cov = inv(a), prm = [];
      free.forEach((i, k) => { const sg = cov ? Math.sqrt(Math.max(s2 * cov[k][k], 0)) : NaN; prm.push({ name: PN[i], value: x[k], sigma: nn(sg) }); });
      const sg = cov ? Math.sqrt(Math.max(s2 * cov[np - 1][np - 1], 0)) : NaN; prm.push({ name: 'source_intensity', value: x[np - 1], sigma: nn(sg) });
      return { mode: 'calibrate', parameters: prm, rms_residual: Math.sqrt(cost / nres), n_intensities: nres, design: designJson(d, build(x)[0]) };
    }
    function run(req) {
      const m = typeof req.mode === 'string' ? req.mode : 'design';
      if (m === 'design') return runDesign(req); if (m === 'simulate') return runSimulate(req); if (m === 'measure') return runMeasure(req); if (m === 'calibrate') return runCalibrate(req);
      throw new Error("unknown polarimeter mode '" + m + "' (design, simulate, measure, calibrate)");
    }
    return { run };
  })();

  // ───────── Form birefringence (mirrors formbire.rs) ─────────
  const FB = (() => {
    const nOf = (v, wl, def) => (v === undefined || v === null ? def : typeof v === 'number' ? v : index(v, wl)[0]);
    function rytov(n1, n2, f, lo, te) {
      const e1 = n1 * n1, e2 = n2 * n2, w1 = te ? 1 : 1 / e1, w2 = te ? 1 : 1 / e2, b = Math.PI * lo * (1 - f);
      const g = (n) => {
        const q1 = Math.sqrt(Math.max(e1 - n * n, 0)), q2s = e2 - n * n, a1 = Math.PI * lo * f * q1;
        if (q2s >= 0) { const q2 = Math.sqrt(q2s), a2 = b * q2; return q1 * w1 * Math.sin(a1) * Math.cos(a2) + q2 * w2 * Math.cos(a1) * Math.sin(a2); }
        const q2 = Math.sqrt(-q2s), a2 = b * q2; return q1 * w1 * Math.sin(a1) * Math.cosh(a2) - q2 * w2 * Math.cos(a1) * Math.sinh(a2);
      };
      const lo0 = Math.min(n2, n1), hi0 = Math.max(n2, n1), k = 4000, rs = (x) => (x > 0 || Object.is(x, 0) ? 1 : x < 0 || Object.is(x, -0) ? -1 : NaN);
      let hi = hi0 - 1e-15, ghi = g(hi), lw = hi;
      for (let i = 1; i <= k; i++) {
        const x = hi0 - (hi0 - lo0 + 1e-9) * i / k, gx = g(x);
        if (gx === 0) return x;
        if (rs(gx) !== rs(ghi)) { lw = x; break; }
        hi = x; ghi = gx; lw = x;
      }
      let a = lw, bb = hi; const ga = g(a);
      for (let it = 0; it < 200; it++) { const m = 0.5 * (a + bb), gm = g(m); if (rs(gm) === rs(ga)) a = m; else bb = m; if (Math.abs(bb - a) < 1e-15) break; }
      return 0.5 * (a + bb);
    }
    function emt(n1, n2, f, lo) {
      const e1 = n1 * n1, e2 = n2 * n2, te0 = f * e1 + (1 - f) * e2, tm0 = 1 / (f / e1 + (1 - f) / e2), k = Math.PI * Math.PI / 3 * lo * lo * f * f * (1 - f) * (1 - f);
      const te2 = te0 + k * (e1 - e2) * (e1 - e2), tm2 = tm0 + k * (1 / e1 - 1 / e2) ** 2 * te0 * tm0 ** 3;
      return [Math.sqrt(te0), Math.sqrt(tm0), Math.sqrt(te2), Math.sqrt(tm2)];
    }
    function run(req) {
      const f = typeof req.fill === 'number' ? req.fill : 0.5;
      if (!(f > 0 && f < 1)) throw new Error('fill is the ridge fraction, between 0 and 1');
      const period = typeof req.period_um === 'number' ? req.period_um : 0.2, depth = typeof req.depth_um === 'number' ? req.depth_um : 1;
      if (!(period > 0) || !(depth >= 0)) throw new Error('period_um must be positive and depth_um zero or positive');
      let wls; if (Array.isArray(req.wavelengths)) wls = req.wavelengths.map((v) => { if (typeof v !== 'number') throw new Error('wavelengths are numbers (µm)'); return v; }); else { wls = []; for (let k = 0; k <= 30; k++) wls.push(0.4 + 0.01 * k); }
      if (!wls.length) throw new Error('wavelengths: give at least one wavelength (µm), or leave it out for 0.40-0.70 µm');
      const model = typeof req.model === 'string' ? req.model : 'rytov';
      if (!['emt0', 'emt2', 'rytov'].includes(model)) throw new Error("unknown model '" + model + "' (emt0, emt2, rytov)");
      const rows = [], warn = [];
      for (const wl of wls) {
        const n1 = nOf(req.ridge, wl, 1.5), n2 = nOf(req.groove, wl, 1), lo = period / wl, e = emt(n1, n2, f, lo), rte = rytov(n1, n2, f, lo, true), rtm = rytov(n1, n2, f, lo, false);
        const [nte, ntm] = model === 'emt0' ? [e[0], e[1]] : model === 'emt2' ? [e[2], e[3]] : [rte, rtm], dn = nte - ntm, ret = 360 * dn * depth / wl, zero = lo < 1 / Math.max(n1, n2);
        rows.push({ wl, n_te: nte, n_tm: ntm, delta_n: dn, retardance_deg: ret, pb_efficiency: Math.sin(0.5 * ret * Math.PI / 180) ** 2, emt0: [e[0], e[1]], emt2: [e[2], e[3]], rytov: [rte, rtm], period_over_wavelength: lo, zero_order: zero });
        if (!zero && !warn.length) warn.push('at ' + wl + ' µm the period is above λ/n: diffraction orders propagate and the grating is not an effective medium');
      }
      const wl0 = typeof req.wl === 'number' ? req.wl : wls[Math.floor(wls.length / 2)], n1 = nOf(req.ridge, wl0, 1.5), n2 = nOf(req.groove, wl0, 1), lo = period / wl0, e = emt(n1, n2, f, lo);
      const dn0 = model === 'emt0' ? e[0] - e[1] : model === 'emt2' ? e[2] - e[3] : rytov(n1, n2, f, lo, true) - rytov(n1, n2, f, lo, false);
      return { model, fill: f, period_um: period, depth_um: depth, wl: wl0, delta_n_at_wl: dn0, quarter_wave_depth_um: wl0 / (4 * dn0), half_wave_depth_um: wl0 / (2 * dn0), rows, warnings: warn };
    }
    return { run };
  })();

  // ───────── thermal sweep (mirrors crates/pt-api/src/thermal.rs) ─────────
  const TSW = (() => {
    function temps(req) {
      if (Array.isArray(req.temperatures)) {
        const v = req.temperatures.filter((x) => typeof x === 'number');
        if (!v.length) throw new Error('temperatures is empty');
        return v;
      }
      const from = typeof req.from_c === 'number' ? req.from_c : -20, to = typeof req.to_c === 'number' ? req.to_c : 60;
      const steps = Math.min(200, Math.max(1, Number.isInteger(req.steps) && req.steps >= 0 ? req.steps : 8));
      const out = [];
      for (let i = 0; i <= steps; i++) out.push(from + (to - from) * i / steps);
      return out;
    }
    function slope(x, y) {
      const pts = [];
      x.forEach((a, i) => { if (Number.isFinite(a) && Number.isFinite(y[i])) pts.push([a, y[i]]); });
      if (pts.length < 2) return NaN;
      const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
      let sxx = 0, sxy = 0;
      for (const p of pts) { sxx += (p[0] - mx) ** 2; sxy += (p[0] - mx) * (p[1] - my); }
      return sxx > 0 ? sxy / sxx : NaN;
    }
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const sub = (r) => { const o = call(r); if (o && o.error) throw new Error(o.error); return o; };
    function run(req) {
      const p0 = req.prescription;
      if (!p0 || typeof p0 !== 'object' || Array.isArray(p0)) throw new Error('prescription is required');
      const ts = temps(req), th0 = p0.thermal || {};
      const tref = typeof req.reference_c === 'number' ? req.reference_c : typeof th0.reference_c === 'number' ? th0.reference_c : 20;
      const mcte = typeof req.mount_cte === 'number' ? req.mount_cte : typeof th0.mount_cte === 'number' ? th0.mount_cte : 23.6e-6;
      const wl = typeof req.wl === 'number' ? req.wl : 0.55, nrows = Array.isArray(p0.rows) ? p0.rows.length : 0;
      const rowList = (k) => {
        const key = k === 'mount_stress' ? 'nm_per_cm_per_k' : 'k_per_k', v = [];
        if (Array.isArray(req[k])) for (const e of req[k]) {
          if (!e || !Number.isInteger(e.row) || e.row < 0) throw new Error(`${k}: each entry needs a row`);
          if (e.row >= nrows) throw new Error(`${k}: row ${e.row} is out of range`);
          if (typeof e[key] !== 'number') throw new Error(`${k}: row ${e.row} needs ${key}`);
          v.push([e.row, e[key]]);
        }
        return v;
      };
      const ms = rowList('mount_stress'), gr = rowList('gradient');
      const pol = req.polarization === true || ms.length > 0 || gr.length > 0;
      const pupilN = Number.isInteger(req.pupil_n) && req.pupil_n >= 0 ? (Math.max(3, req.pupil_n) | 1) : 11;
      const src = req.source && typeof req.source === 'object' ? req.source : { kind: 'collimated', fields: [[0, 0]], radius: 1, n: 7 };
      const rows = []; let naRef = NaN;
      for (const t of ts) {
        const dt = t - tref, p = JSON.parse(JSON.stringify(p0));
        p.thermal = { temperature_c: t, reference_c: tref, mount_cte: mcte };
        for (const [r, c] of ms) {
          const sd = typeof p.rows[r].semi_diameter === 'number' ? p.rows[r].semi_diameter : 10;
          p.rows[r].stress = { kind: 'radial', nm_per_cm: c * Math.abs(dt), angle_deg: 0, radius: sd, power: 2 };
        }
        for (const [r, g] of gr) {
          if (p.rows[r].stress === undefined || p.rows[r].stress === null) {
            let tg = p.rows[r].thermal_gradient;
            if (!tg || typeof tg !== 'object') tg = {};
            tg.delta_k = g * dt; p.rows[r].thermal_gradient = tg;
          }
        }
        const fo = sub({ cmd: 'first_order', prescription: p, wl }) || {};
        const sp = sub({ cmd: 'spots', prescription: p, wl, source: src, track: { polarization: false } });
        const fields = Array.isArray(sp.fields) ? sp.fields : [];
        const mean = (k) => { const v = fields.map((f) => f[k]).filter((x) => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
        const rmsFixed = mean('rms');
        if (Math.abs(t - tref) < 1e-9 || !Number.isFinite(naRef)) { const na = mean('na'); if (Math.abs(t - tref) < 1e-9 || Number.isNaN(naRef)) naRef = na; }
        const o = { temperature_c: t, efl: num(fo.efl), bfl: num(fo.bfl), focus_shift: num(sp.focus_shift), rms_spot: Number.isFinite(rmsFixed) ? rmsFixed : null,
          rms_spot_refocused: num(sp.rms_at_best), through: fields.reduce((s, f) => s + (Number.isInteger(f.through) ? f.through : 0), 0) };
        if (pol) {
          const s1 = JSON.parse(JSON.stringify(src));
          if (Array.isArray(s1.fields) && s1.fields.length) s1.fields = [s1.fields[0]];
          const jp = sub({ cmd: 'jones_pupil', prescription: p, wl, wavelengths: [wl], source: s1, n: pupilN });
          const rs = (Array.isArray(jp.points) ? jp.points : []).map((q) => q.retardance_deg).filter((x) => typeof x === 'number');
          const rr = rs.length ? Math.sqrt(rs.reduce((a, x) => a + x * x, 0) / rs.length) : NaN, rm = rs.length ? rs.reduce((m, x) => Math.max(m, x), 0) : NaN;
          o.retardance_rms_deg = Number.isFinite(rr) ? rr : null;
          o.retardance_max_deg = Number.isFinite(rm) ? rm : null;
          o.wavefront_rms_waves = num(jp.rms_waves);
        }
        rows.push(o);
      }
      const col = (k) => rows.map((r) => (typeof r[k] === 'number' ? r[k] : NaN));
      const efl = col('efl'), fs = col('focus_shift');
      let iref = 0; ts.forEach((t, i) => { if (Math.abs(t - tref) < Math.abs(ts[iref] - tref)) iref = i; });
      const fsRef = fs[iref]; for (let i = 0; i < fs.length; i++) { fs[i] -= fsRef; rows[i].focus_change = num(fs[i]); }
      const eflRef = efl[iref], dof = naRef > 0 ? wl * 1e-3 / (2 * naRef * naRef) : NaN;
      const span = fs.filter(Number.isFinite).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
      const eflPpm = slope(ts, efl) / eflRef * 1e6, warnings = [];
      if (Number.isFinite(dof) && span > dof) warnings.push(`focus moves ${(span * 1e3).toFixed(1)} µm over the range, beyond the ±${(dof * 1e3).toFixed(1)} µm depth of focus`);
      if (!(p0.rows || []).some((r) => r && r.material && materialThermal(r.material))) warnings.push('no glass in the design has thermal data (dn/dT); only the mount expands');
      const summary = { reference_c: tref, mount_cte: mcte, efl_ref: num(eflRef), efl_ppm_per_k: num(eflPpm), focus_um_per_k: num(slope(ts, fs) * 1e3),
        max_focus_shift_mm: span, na: num(naRef), depth_of_focus_mm: num(dof), athermal: Number.isFinite(dof) && span <= dof };
      if (pol) summary.retardance_max_deg = num(col('retardance_max_deg').filter(Number.isFinite).reduce((m, x) => Math.max(m, x), 0));
      return { rows, summary, warnings };
    }
    return { run, slope };
  })();
  // ───────── laser ghost focus (mirrors crates/pt-api/src/ghostfocus.rs) ─────────
  const GF = (() => {
    const inv = (q) => { const d = q[0] * q[0] + q[1] * q[1]; return [q[0] / d, -q[1] / d]; };
    const abcd = (q, a, b, c, d) => {
      const nr = a * q[0] + b, ni = a * q[1], dr = c * q[0] + d, di = c * q[1], den = dr * dr + di * di;
      return [(nr * dr + ni * di) / den, (ni * dr - nr * di) / den];
    };
    const radius2 = (q, lam) => -lam / (Math.PI * inv(q)[1]);
    function path(nsurf, g) {
      const last = nsurf - 1, v = [];
      if (!g) { for (let k = 0; k <= last; k++) v.push([k, false]); return v; }
      const [i, j] = g;
      for (let k = 0; k < j; k++) v.push([k, false]);
      v.push([j, true]);
      for (let k = j - 1; k >= i + 1; k--) v.push([k, false]);
      v.push([i, true]);
      for (let k = i + 1; k <= last; k++) v.push([k, false]);
      return v;
    }
    function walk(sys, steps, qIn, lam) {
      let q = qIn, dir = 1, wMin = Infinity, at = null, wImage = NaN;
      const segs = [], nb = (k) => (k === 0 ? sys.amb : sys.n[k - 1]);
      for (let si = 0; si < steps.length; si++) {
        const [k, refl] = steps[si], nin = dir > 0 ? nb(k) : sys.n[k];
        if (refl) { q = abcd(q, 1, 0, 2 * nin * sys.c[k] * dir, 1); dir = -dir; }
        else { const nout = dir > 0 ? sys.n[k] : nb(k); q = abcd(q, 1, 0, -(nout - nin) * sys.c[k] * dir, 1); }
        if (si + 1 === steps.length) {
          wImage = Math.sqrt(radius2(q, lam));
          if (wImage < wMin) { wMin = wImage; at = { segment: Math.max(0, segs.length - 1), surface: k, z: sys.z[k], distance_mm: 0, inside_glass: false, medium: 'image', on_image: true }; }
          break;
        }
        const nk = steps[si + 1][0], len = Math.abs(sys.z[nk] - sys.z[k]);
        const n = dir > 0 ? sys.n[k] : nb(k), medium = dir > 0 ? sys.matNames[k + 1] : sys.matNames[k];
        const zs = -n * q[0];
        let zw, ww;
        if (zs > 0 && zs < len) { zw = zs; ww = Math.sqrt(radius2([0, q[1]], lam)); }
        else {
          const a = Math.sqrt(radius2(q, lam)), b = Math.sqrt(radius2([q[0] + len / n, q[1]], lam));
          if (a <= b) { zw = 0; ww = a; } else { zw = len; ww = b; }
        }
        const zg = sys.z[k] + dir * zw, inside = n > 1.01;
        segs.push({ from: sys.names[k], to: sys.names[nk], from_row: k, to_row: nk, direction: dir > 0 ? '+z' : '−z', n, medium, length_mm: len, min_radius_mm: ww, min_at_z: zg, waist_inside: zs > 0 && zs < len });
        if (ww < wMin) {
          wMin = ww;
          at = { segment: segs.length - 1, surface: zw <= len - zw ? k : nk, z: zg, distance_mm: Math.min(zw, len - zw), inside_glass: inside, medium, on_image: false };
        }
        q = [q[0] + len / n, q[1]];
      }
      return { wMin, at, wImage, segs };
    }
    function matIndex(m, wl) {
      const n = index(m, wl)[0];
      if (!Number.isFinite(n) || n <= 0) throw new Error('a material has no index at this wavelength');
      return n;
    }
    const matName = (m, n) => (n <= 1.01 ? 'air' : m && m.Catalog && typeof m.Catalog.name === 'string' ? m.Catalog.name : `n = ${n.toFixed(4)}`);
    const nz = (a) => Array.isArray(a) && a.some((x) => typeof x === 'number' && x !== 0);
    function run(req) {
      const p = req.prescription || {}, rows = p.rows;
      if (!Array.isArray(rows)) throw new Error('prescription with rows is required');
      if (rows.length < 2) throw new Error('the prescription needs at least one surface and an image');
      const wl = typeof req.wl === 'number' ? req.wl : 1.064;
      rows.forEach((r, k) => {
        if (r.mirror === true) throw new Error(`row ${k} is a mirror: ghost_focus handles centered refracting systems`);
        if (nz(r.tilt) || nz(r.decenter) || (r.global !== undefined && r.global !== null)) throw new Error(`row ${k} is tilted or decentered: ghost_focus works on axis`);
      });
      const amb = matIndex(p.ambient, wl);
      const sys = { z: [], c: [], n: [], amb, names: [], matNames: [matName(p.ambient, amb)] };
      let z = 0;
      rows.forEach((r, k) => {
        sys.z.push(z);
        sys.c.push(typeof r.radius === 'number' && r.radius !== 0 && Number.isFinite(r.radius) ? 1 / r.radius : 0);
        const n = matIndex(r.material, wl);
        sys.n.push(n); sys.matNames.push(matName(r.material, n));
        sys.names.push(typeof r.name === 'string' && r.name ? r.name : k + 1 === rows.length ? 'image' : `S${k + 1}`);
        z += typeof r.thickness === 'number' ? r.thickness : 0;
      });
      const nsurf = rows.length, ov = req.reflectance, refl = [], nb = (k) => (k === 0 ? amb : sys.n[k - 1]);
      for (let k = 0; k < nsurf; k++) {
        let given = Array.isArray(ov) && typeof ov[k] === 'number' ? ov[k] : null;
        if (given === null && k + 1 < nsurf && ov && !Array.isArray(ov) && typeof ov.default === 'number') given = ov.default;
        let r;
        if (given !== null) r = given;
        else if (k + 1 === nsurf) r = 0;
        else {
          const coat = rows[k].coating, has = coat && Array.isArray(coat.items) && coat.items.length > 0;
          if (has) {
            const nin = k === 0 ? p.ambient : rows[k - 1].material;
            const cs = call({ cmd: 'coating_scan', coating: coat, n_in: nin, n_out: rows[k].material, scan: 'angle', wl, from: 0, to: 0, steps: 1 });
            if (cs && cs.error) throw new Error(cs.error);
            r = 0.5 * ((typeof cs.rs[0] === 'number' ? cs.rs[0] : NaN) + (typeof cs.rp[0] === 'number' ? cs.rp[0] : NaN));
          } else r = ((nb(k) - sys.n[k]) / (nb(k) + sys.n[k])) ** 2;
        }
        if (!(r >= 0 && r <= 1)) throw new Error(`reflectance of row ${k} must be in [0, 1]`);
        refl.push(r);
      }
      const beam = req.beam || {}, wIn = typeof beam.radius_mm === 'number' ? beam.radius_mm : 1;
      if (!(wIn > 0)) throw new Error('beam.radius_mm must be positive');
      const m2 = Math.max(1, typeof beam.m2 === 'number' ? beam.m2 : 1), wz = typeof beam.waist_z === 'number' ? beam.waist_z : 0, lam = m2 * wl * 1e-3;
      const zr = Math.PI * amb * wIn * wIn / lam, qIn = [wz / amb, zr / amb], wSurf = Math.sqrt(radius2(qIn, lam));
      const laser = req.laser || {};
      let fIn = NaN, unit = '';
      if (typeof laser.energy_j === 'number') { fIn = 2 * laser.energy_j / (Math.PI * (wSurf * 0.1) ** 2); unit = 'J/cm²'; }
      else if (typeof laser.power_w === 'number') { fIn = 2 * laser.power_w / (Math.PI * (wSurf * 0.1) ** 2); unit = 'W/cm²'; }
      const lidt = typeof laser.lidt === 'number' ? laser.lidt : null;
      const nominal = walk(sys, path(nsurf, null), qIn, lam), ghosts = [];
      for (let j = 0; j < nsurf; j++) for (let i = 0; i < j; i++) {
        const rr = refl[i] * refl[j];
        if (rr <= 0) continue;
        const w = walk(sys, path(nsurf, [i, j]), qIn, lam), conc = (wSurf / w.wMin) ** 2, rel = rr * conc;
        const o = { surfaces: [i, j], label: `${sys.names[j]} ↔ ${sys.names[i]}`, reflectances: [refl[i], refl[j]], power_fraction: rr, min_radius_mm: w.wMin, concentration: conc,
          relative_peak_fluence: rel, focus: w.at, image_radius_mm: w.wImage, image_relative_fluence: rr * (wSurf / w.wImage) ** 2, segments: w.segs };
        if (Number.isFinite(fIn)) { o.peak_fluence = rel * fIn; if (lidt !== null) o.damage_margin = lidt / o.peak_fluence; }
        ghosts.push(o);
      }
      // stable sort, descending
      ghosts.sort((a, b) => (b.relative_peak_fluence || 0) - (a.relative_peak_fluence || 0));
      const warnings = [];
      for (const g of ghosts) {
        const inside = g.focus && g.focus.inside_glass === true, near = g.focus && typeof g.focus.distance_mm === 'number' ? g.focus.distance_mm : Infinity;
        if (typeof g.damage_margin === 'number') {
          if (g.damage_margin < 1) warnings.push(`ghost ${g.label}: peak fluence exceeds the damage threshold (${g.damage_margin.toFixed(2)}×)`);
          else if (g.damage_margin < 2) warnings.push(`ghost ${g.label}: damage margin only ${g.damage_margin.toFixed(2)}×`);
        }
        if (inside && g.concentration > 1) warnings.push(`ghost ${g.label} focuses inside ${g.focus.medium || 'glass'} (${near.toFixed(2)} mm from the nearest surface)`);
      }
      const out = { wl, beam: { radius_mm: wIn, radius_at_first_surface_mm: wSurf, m2, waist_z: wz }, reflectances: refl,
        nominal: { min_radius_mm: nominal.wMin, concentration: (wSurf / nominal.wMin) ** 2, focus: nominal.at, image_radius_mm: nominal.wImage, segments: nominal.segs }, ghosts, warnings };
      if (Number.isFinite(fIn)) {
        out.input_peak = fIn; out.unit = unit; out.nominal.peak = fIn * (wSurf / nominal.wMin) ** 2;
        if (lidt !== null) {
          out.lidt = lidt;
          const worst = ghosts.map((g) => g.damage_margin).filter((x) => typeof x === 'number').reduce((m, x) => Math.min(m, x), Infinity);
          out.worst_margin = Number.isFinite(worst) ? worst : null;
        }
      }
      return out;
    }
    return { run };
  })();
  // ───────── metrics, requirements and design comparison (mirrors crates/pt-api/src/metrics.rs) ─────────
  const MET = (() => {
    const UNITS = [
      ['efl_mm', "Effective focal length (image space, n'/Φ)", 'mm'], ['efl_air_mm', 'Focal length reduced to air (1/Φ)', 'mm'], ['bfl_mm', 'Back focal length', 'mm'], ['f_number', 'Working f-number', ''], ['total_track_mm', 'Total track', 'mm'],
      ['rms_spot_um', 'RMS spot (mean over fields)', 'µm'], ['max_rms_spot_um', 'RMS spot (worst field)', 'µm'], ['rms_spot_refocused_um', 'RMS spot at best focus', 'µm'],
      ['best_focus_shift_mm', 'Best-focus shift', 'mm'], ['airy_radius_um', 'Airy radius', 'µm'], ['spot_to_airy', 'Worst RMS spot / Airy radius', ''],
      ['transmission', 'Rays through / launched', ''], ['distortion_pct', 'Distortion (worst field)', '%'], ['wavefront_rms_waves', 'RMS wavefront (first field)', 'waves'],
      ['strehl', 'Strehl (first field)', ''], ['wavefront_rms_worst_waves', 'RMS wavefront (worst field)', 'waves'], ['strehl_worst', 'Strehl (worst field)', ''], ['mtf', 'MTF (worst field and direction)', ''],
      ['retardance_max_deg', 'Peak retardance (all fields)', '°'], ['diattenuation_max', 'Peak diattenuation (all fields)', ''],
    ];
    const fin = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    const nmax = (a, x) => (Number.isNaN(a) ? x : Number.isNaN(x) ? a : Math.max(a, x));
    const nf = (v) => (typeof v === 'number' ? v : NaN);
    const sub = (r) => { const o = call(r); if (o && o.error) throw new Error(o.error); return o; };
    function compute(req, p) {
      const wl = typeof req.wl === 'number' ? req.wl : 0.55;
      const src = req.source && typeof req.source === 'object' ? req.source : { kind: 'collimated', fields: [[0, 0]], radius: 1, n: 7 };
      const m = {};
      const fo = sub({ cmd: 'first_order', prescription: p, wl }) || {};
      const efl = nf(fo.efl);
      // first_order measures from the last row (the image plane); the back focal length starts at the last optical vertex
      const rws = Array.isArray(p.rows) ? p.rows : [], gap = rws.length >= 2 && typeof rws[rws.length - 2].thickness === 'number' ? rws[rws.length - 2].thickness : 0;
      m.efl_mm = fin(efl);
      // f-number and distortion use 1/Φ: with the image in a medium n', f' = n'/Φ overstates the image scale by n'
      const eflAir = typeof fo.efl_air === 'number' ? fo.efl_air : efl;
      m.efl_air_mm = fin(eflAir); m.bfl_mm = fin(nf(fo.bfl) + gap);
      const collimated = (typeof src.kind === 'string' ? src.kind : 'collimated') === 'collimated', r = nf(src.radius);
      m.f_number = collimated && r > 0 ? fin(Math.abs(eflAir / (2 * r))) : null;
      m.total_track_mm = (Array.isArray(p.rows) ? p.rows : []).reduce((s, row) => s + Math.abs(typeof row.thickness === 'number' ? row.thickness : 0), 0);
      const sreq = { cmd: 'spots', prescription: p, wl, source: src, track: { polarization: false } };
      if (req.monochromatic !== true && Array.isArray(req.wavelengths) && req.wavelengths.length) sreq.wavelengths = req.wavelengths;
      const sp = sub(sreq);
      const fields = Array.isArray(sp.fields) ? sp.fields : [];
      const rms = fields.map((f) => f.rms).filter((x) => typeof x === 'number');
      const mean = rms.length ? rms.reduce((a, b) => a + b, 0) / rms.length : NaN, worst = rms.reduce(nmax, NaN);
      m.rms_spot_um = fin(mean * 1e3); m.max_rms_spot_um = fin(worst * 1e3);
      m.rms_spot_refocused_um = fin(nf(sp.rms_at_best) * 1e3); m.best_focus_shift_mm = fin(nf(sp.focus_shift));
      const af = fields.find((f) => typeof f.airy === 'number'), airy = af ? af.airy : NaN;
      m.airy_radius_um = fin(airy * 1e3);
      m.spot_to_airy = fin(fields.map((f) => (typeof f.rms === 'number' && typeof f.airy === 'number' && f.airy > 0 ? f.rms / f.airy : NaN)).filter((x) => !Number.isNaN(x)).reduce(nmax, NaN));
      let th = 0, la = 0; fields.forEach((f) => { th += Number.isInteger(f.through) ? f.through : 0; la += Number.isInteger(f.launched) ? f.launched : 0; });
      m.transmission = la > 0 ? th / la : null;
      let dist = NaN;
      if (collimated && Number.isFinite(eflAir)) for (const f of fields) {
        const fl = Array.isArray(f.field) ? f.field : [], fx = typeof fl[0] === 'number' ? fl[0] : 0, fy = typeof fl[1] === 'number' ? fl[1] : 0;
        const ideal = Math.abs(eflAir) * Math.sqrt(Math.tan(fx / deg) ** 2 + Math.tan(fy / deg) ** 2);
        if (ideal > 1e-9 && Array.isArray(f.chief) && typeof f.chief[0] === 'number' && typeof f.chief[1] === 'number') {
          const d = (Math.hypot(f.chief[0], f.chief[1]) - ideal) / ideal * 100;
          if (!Number.isFinite(dist) || Math.abs(d) > Math.abs(dist)) dist = d;
        }
      }
      m.distortion_pct = fin(dist);
      // `polarization`: true, or any input polarization object (the peaks are properties of the system, not of the input)
      const pol = req.polarization !== undefined && req.polarization !== null && req.polarization !== false;
      const n = Number.isInteger(req.pupil_n) && req.pupil_n >= 0 ? (Math.max(3, req.pupil_n) | 1) : 11;
      if (req.wavefront !== false || pol) {
        const [fkey, flds] = sourceFields(src);
        let ret = NaN, dia = NaN, wmax = NaN, smin = NaN, failed = false;
        for (let k = 0; k < flds.length; k++) {
          const s1 = Object.assign({}, src); if (flds[k] !== null) s1[fkey] = [flds[k]];
          let jp = null;
          try { jp = sub({ cmd: 'jones_pupil', prescription: p, wl, wavelengths: [wl], source: s1, n }); } catch (e) { jp = null; }
          if (jp) {
            const w = nf(jp.rms_waves), st = nf(jp.strehl);
            if (k === 0) { m.wavefront_rms_waves = fin(w); m.strehl = fin(st); }
            wmax = nmax(wmax, w); smin = -nmax(-smin, -st);
            if (pol) {
              const pts = Array.isArray(jp.points) ? jp.points : [];
              const mx = (key, a0) => pts.map((q) => q[key]).filter((x) => typeof x === 'number').reduce(nmax, a0);
              ret = mx('retardance_deg', ret); dia = mx('diattenuation', dia);
            }
          } else { if (k === 0) { m.wavefront_rms_waves = null; m.strehl = null; } failed = true; }
        }
        // a field without a pupil (every ray lost) has no wavefront: the worst field is then unknown, not the worst of the rest
        m.wavefront_rms_worst_waves = failed ? null : fin(wmax); m.strehl_worst = failed ? null : fin(smin);
        if (pol) { m.retardance_max_deg = fin(ret); m.diattenuation_max = fin(dia); }
      }
      if (typeof req.mtf_nu === 'number') m.mtf = fin(worstMtf(req, p, src, wl, req.mtf_nu));
      return m;
    }
    function sourceFields(src) {
      const key = src.kind === 'point' ? 'points' : 'fields';
      return [key, Array.isArray(src[key]) && src[key].length ? src[key] : [null]];
    }
    // the lowest MTF at nu over the fields and both directions, over the request's wavelengths and weights
    function worstMtf(req, p, src, wl, nu) {
      if (!(nu > 0)) throw new Error('mtf: nu must be a positive spatial frequency (cycles/mm)');
      const [key, flds] = sourceFields(src);
      let worst = Infinity;
      for (const f0 of flds) {
        const s1 = Object.assign({}, src); if (f0 !== null) s1[key] = [f0];
        const r = { cmd: 'mtf', prescription: p, wl, source: s1, nu_max: nu, nu_steps: 2, encircled: false };
        if (req.monochromatic !== true) for (const k of ['wavelengths', 'weights']) if (Array.isArray(req[k]) && req[k].length) r[k] = req[k];
        for (const k of ['n', 'm']) if (whole(req[k])) r[k] = req[k];
        let o; try { o = sub(r); } catch (e) { return NaN; }
        for (const d of ['tangential', 'sagittal']) { const v = Array.isArray(o[d]) ? o[d][o[d].length - 1] : null; if (typeof v !== 'number') return NaN; worst = Math.min(worst, v); }
      }
      return worst;
    }
    // the value of every mtf requirement that names its own nu
    function mtfValues(req, p) {
      const src = req.source && typeof req.source === 'object' ? req.source : { kind: 'collimated', fields: [[0, 0]], radius: 1, n: 7 };
      const wl = typeof req.wl === 'number' ? req.wl : 0.55, done = new Map();
      return (Array.isArray(req.requirements) ? req.requirements : []).map((r, i) => {
        if (!r || r.metric !== 'mtf') return undefined;
        if (typeof r.nu !== 'number') { if (typeof req.mtf_nu !== 'number') throw new Error(`requirement ${i}: mtf needs nu, the spatial frequency (cycles/mm)`); return undefined; }
        if (!done.has(r.nu)) { try { done.set(r.nu, worstMtf(req, p, src, wl, r.nu)); } catch (e) { throw new Error(`requirement ${i}: ` + e.message); } }
        return done.get(r.nu);
      });
    }
    function check(reqs, m, mtf) {
      const out = [];
      if (!Array.isArray(reqs)) return out;
      reqs.forEach((r, i) => {
        r = r || {};
        const key = r.metric;
        if (typeof key !== 'string') throw new Error(`requirement ${i}: metric is required`);
        const u = UNITS.find((x) => x[0] === key);
        if (!u) throw new Error(`requirement ${i}: unknown metric ${key}`);
        const v = mtf[i] !== undefined ? fin(mtf[i]) : typeof m[key] === 'number' ? m[key] : null;
        const hasLo = typeof r.min === 'number', hasHi = typeof r.max === 'number';
        let target, margin;
        if (hasLo !== hasHi) { target = hasLo ? `>= ${fmtNum(r.min)}` : `<= ${fmtNum(r.max)}`; margin = v === null ? null : hasLo ? v - r.min : r.max - v; }
        else if (hasLo) { target = `${fmtNum(r.min)} … ${fmtNum(r.max)}`; margin = v === null ? null : Math.min(v - r.min, r.max - v); }
        else {
          const op = typeof r.op === 'string' ? r.op : '<=';
          if (typeof r.value !== 'number') throw new Error(`requirement ${i}: value (or min and/or max) is required`);
          const t = r.value, tol = typeof r.tol === 'number' ? r.tol : 0;
          if (op === '<' || op === '<=') margin = v === null ? null : t - v;
          else if (op === '>' || op === '>=') margin = v === null ? null : v - t;
          else if (op === '=' || op === '==') margin = v === null ? null : tol - Math.abs(v - t);
          else throw new Error(`requirement ${i}: op must be <, <=, >, >= or =`);
          target = op === '=' || op === '==' ? `= ${fmtNum(t)} ± ${fmtNum(tol)}` : `${op} ${fmtNum(t)}`;
        }
        const strict = !hasLo && !hasHi && (r.op === '<' || r.op === '>');
        const pass = margin === null ? null : strict ? margin > 0 : margin >= 0;
        const nu = key === 'mtf' && typeof r.nu === 'number' ? r.nu : null;
        const q = { label: typeof r.label === 'string' ? r.label : nu !== null ? `MTF at ${fmtNum(nu)} cycles/mm (worst field and direction)` : u[1], metric: key, unit: u[2], value: v, target, margin: margin === null ? null : fin(margin), pass };
        if (nu !== null) q.nu = nu;
        out.push(q);
      });
      return out;
    }
    // Rust's {} formatting of f64: shortest round-trip, integers without a fraction
    function fmtNum(x) { return Number.isInteger(x) ? String(x) : String(x); }
    const catalog = () => UNITS.map((u) => ({ metric: u[0], label: u[1], unit: u[2] }));
    function run(req) {
      const p = req.prescription;
      if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('prescription is required');
      const m = compute(req, p), checks = check(req.requirements, m, mtfValues(req, p)), failed = checks.filter((c) => c.pass !== true).length;
      return { metrics: m, catalog: catalog(), requirements: checks, passed: checks.length - failed, failed };
    }
    const differs = (u, v) => !(typeof u === 'number' && typeof v === 'number' ? Math.abs(u - v) <= 1e-12 * Math.max(Math.abs(u), Math.abs(v), 1) : JSON.stringify(canon(u)) === JSON.stringify(canon(v)));
    function runCompare(req) {
      const a = req.a, b = req.b, isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
      if (!isObj(a) || !isObj(b)) throw new Error('compare needs prescriptions a and b');
      const ma = compute(req, a), mb = compute(req, b), ca = check(req.requirements, ma, mtfValues(req, a)), cb = check(req.requirements, mb, mtfValues(req, b));
      const rows = UNITS.filter((u) => u[0] in ma || u[0] in mb).map((u) => {
        const x = typeof ma[u[0]] === 'number' ? ma[u[0]] : null, y = typeof mb[u[0]] === 'number' ? mb[u[0]] : null;
        return { metric: u[0], label: u[1], unit: u[2], a: u[0] in ma ? ma[u[0]] : null, b: u[0] in mb ? mb[u[0]] : null, delta: x !== null && y !== null ? fin(y - x) : null, delta_pct: x !== null && y !== null && x !== 0 ? fin((y - x) / Math.abs(x) * 100) : null };
      });
      const ra = Array.isArray(a.rows) ? a.rows : [], rb = Array.isArray(b.rows) ? b.rows : [], changes = [];
      for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
        const x = ra[i], y = rb[i];
        if (x !== undefined && y !== undefined) {
          const keys = Object.keys(x || {}); for (const k of Object.keys(y || {})) if (!keys.includes(k)) keys.push(k);
          keys.sort();
          for (const k of keys) {
            const u = x[k] === undefined ? null : x[k], v = y[k] === undefined ? null : y[k];
            if (differs(u, v)) changes.push({ row: i, field: k, a: u, b: v });
          }
        } else if (x !== undefined) changes.push({ row: i, field: 'row', a: 'present', b: 'removed' });
        else if (y !== undefined) changes.push({ row: i, field: 'row', a: 'absent', b: 'added' });
      }
      // what belongs to the whole system (row null)
      for (const k of ['ambient', 'stop', 'thermal']) { const u = a[k] === undefined ? null : a[k], v = b[k] === undefined ? null : b[k]; if (differs(u, v)) changes.push({ row: null, field: k, a: u, b: v }); }
      return { a: { name: a.name === undefined ? null : a.name, metrics: ma, requirements: ca }, b: { name: b.name === undefined ? null : b.name, metrics: mb, requirements: cb }, rows, changes };
    }
    // order-independent canonical form (serde_json::Value equality ignores key order)
    function canon(v) {
      if (Array.isArray(v)) return v.map(canon);
      if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) o[k] = canon(v[k]); return o; }
      return v;
    }
    return { run, runCompare, compute, check, catalog, UNITS, worstMtf };
  })();
  // ───────── Poincaré sphere: one ray, surface by surface (mirrors poincare.rs) ─────────
  const pm2 = (a, b) => [[add(mul(a[0][0], b[0][0]), mul(a[0][1], b[1][0])), add(mul(a[0][0], b[0][1]), mul(a[0][1], b[1][1]))], [add(mul(a[1][0], b[0][0]), mul(a[1][1], b[1][0])), add(mul(a[1][0], b[0][1]), mul(a[1][1], b[1][1]))]];
  const padj = (a) => [[conj(a[0][0]), conj(a[1][0])], [conj(a[0][1]), conj(a[1][1])]];
  const pdet = (a) => sub(mul(a[0][0], a[1][1]), mul(a[0][1], a[1][0]));
  function pLocal(P, ki, ko) {
    const [xi, yi] = transverseBasis(ki), [xo, yo] = transverseBasis(ko);
    const e = (a, b) => { const v = cm3v(P, cv(b)); return add(add(sc(v[0], a[0]), sc(v[1], a[1])), sc(v[2], a[2])); };
    return [[e(xo, xi), e(xo, yi)], [e(yo, xi), e(yo, yi)]];
  }
  function pPolar(j) {
    const a = pm2(padj(j), j), det = Math.max(pdet(a)[0], 0), s = Math.sqrt(det), t = Math.sqrt(Math.max(a[0][0][0] + a[1][1][0] + 2 * s, 0));
    if (!(t > 1e-300)) return null;
    const h = [[sc(add(a[0][0], [s, 0]), 1 / t), sc(a[0][1], 1 / t)], [sc(a[1][0], 1 / t), sc(add(a[1][1], [s, 0]), 1 / t)]];
    const h0 = (h[0][0][0] + h[1][1][0]) / 2, hv = [(h[0][0][0] - h[1][1][0]) / 2, h[0][1][0], -h[0][1][1]], deth = pdet(h)[0];
    let u = null;
    if (Math.abs(deth) > 1e-6 * h0 * h0) {
      const hi = [[sc(h[1][1], 1 / deth), sc(h[0][1], -1 / deth)], [sc(h[1][0], -1 / deth), sc(h[0][0], 1 / deth)]], uu = pm2(j, hi), du = pdet(uu);
      const ang = -Math.atan2(du[1], du[0]) / 2, ph = [Math.cos(ang), Math.sin(ang)], v = uu.map((r) => r.map((z) => mul(z, ph)));
      let q = [v[0][0][0], -v[0][0][1], -v[0][1][1], -v[0][1][0]];
      if (q[0] < 0) q = q.map((x) => -x);
      const qn = Math.sqrt(q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
      u = { th: Math.atan2(qn, q[0]), q: qn > 0 ? [q[1] / qn, q[2] / qn, q[3] / qn] : [0, 0, 0] };
    }
    return { h0, hv, u };
  }
  const pPauli = (a, v, b) => [[add(a, sc(b, v[0])), mul(b, [v[1], -v[2]])], [mul(b, [v[1], v[2]]), sub(a, sc(b, v[0]))]];
  function hPow(h0, hv, t) {
    const hn = Math.sqrt(hv[0] * hv[0] + hv[1] * hv[1] + hv[2] * hv[2]);
    if (hn < 1e-15 * Math.max(Math.abs(h0), 1e-300)) { const x = Math.pow(Math.max(h0, 0), t); return [[[x, 0], [0, 0]], [[0, 0], [x, 0]]]; }
    const ap = Math.max(h0 + hn, 0), am0 = Math.max(h0 - hn, 0), am = am0 < 1e-6 * ap ? 0 : am0;
    const lp = Math.pow(ap, t), lm = Math.pow(am, t);
    return pPauli([(lp + lm) / 2, 0], [hv[0] / hn, hv[1] / hn, hv[2] / hn], [(lp - lm) / 2, 0]);
  }
  const mmul4 = (m, v) => [0, 1, 2, 3].map((i) => { let a = 0; for (let k = 0; k < 4; k++) a += m[i][k] * v[k]; return a; });
  const normPt = (s) => (s[0] > 0 ? [s[1] / s[0], s[2] / s[0], s[3] / s[0]] : null);
  function pAxes(j) {
    const l = luChipman(jonesToMueller(j));
    if (!l) return null;
    return { diattenuation: l.d, d_axis: l.d > 1e-12 ? l.dvec.map((x) => x / l.d) : null, retardance_deg: nn(l.ret * deg),
      fast_axis: Number.isFinite(l.rvec[0]) && l.ret > 1e-9 ? l.rvec : null, linear_retardance_deg: nn(l.linRet * deg), rotation_deg: nn(l.rotation * deg) };
  }
  function poincare(req) {
    const steps = Math.min(200, Math.max(1, Number.isInteger(req.steps) && req.steps >= 0 ? req.steps : 12));
    const states = req.states === undefined ? [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] : req.states;
    if (!Array.isArray(states) || states.some((x) => !Array.isArray(x) || x.length !== 3 || x.some((y) => typeof y !== 'number'))) throw new Error('states must be [[s1, s2, s3], …]');
    for (const x of states) if (Math.sqrt(x[0] * x[0] + x[1] * x[1] + x[2] * x[2]) > 1 + 1e-9) throw new Error('each input state needs |(s1, s2, s3)| ≤ 1');
    const sys = buildSystem(req.prescription), wl = req.wl, prep = prepare(sys, wl), pupil = req.pupil === undefined ? [0, 0] : req.pupil;
    let ray;
    if (req.ray) ray = { r: req.ray.r, k: req.ray.k };
    else {
      if (srcKind(req) === 'list') throw new Error('give a ray ({r, k}) or use a collimated beam or a point source');
      const ls = launches(req);
      if (!ls.length) throw new Error('no field to trace');
      const L = ls[0].L, radius = srcRadius(req), stop = aimStop(req);
      if (stop !== null) { const ap = prepare(aimingSystem(sys, stop), wl), ext = stopExtent(sys, stop, radius), a = aim(ap, L, [pupil[0] * ext[0], pupil[1] * ext[1]]); ray = launchRay(L, a.x, a.y); }
      else ray = launchRay(L, pupil[0] * radius, pupil[1] * radius);
    }
    const path = trace(prep, ray.r, ray.k);
    if (!path.hits.length) throw new Error('the ray misses the first surface');
    const js = path.hits.map((h) => pLocal(h.prt, h.k_in, h.k_out));
    const surfaces = path.hits.map((h, i) => ({ surface: h.surface, name: h.name, interaction: h.interaction, aoi_deg: h.aoi * deg, flux_factor: h.flux, axes: pAxes(js[i]) }));
    const last = path.hits[path.hits.length - 1], k0 = unit(ray.k), jc = pLocal(last.prt_cum, k0, last.k_out), cum = pAxes(jc);
    if (cum) cum.transmission = meanIntensity(jc) * last.flux_cum;
    const parts = js.map(pPolar);
    const dh = depolHits(sys, path), mcum = path.hits.map(() => null);
    if (dh.length) {
      path.hits.forEach((h, i) => {
        const sub = Object.assign({}, path, { hits: path.hits.slice(0, i + 1) });
        mcum[i] = muellerTotal(depolComponents(sub, dh.filter((x) => x.hit <= i)), k0, h.k_out);
      });
      const m = mcum[mcum.length - 1];
      if (cum && m) { cum.transmission = m[0][0]; cum.depolarization_index = nn(depolIndexOf(m)); cum.mueller = m; }
    }
    const outStates = states.map((s0) => {
      const sIn = [1, s0[0], s0[1], s0[2]];
      let st = sIn;
      const stp = path.hits.map((h, i) => {
        const arc = [], pp = parts[i];
        if (dh.some((x) => x.hit === i)) {
          const a = normPt(st), b = normPt(mmul4(mcum[i], sIn));
          if (a && b) for (let k = 1; k <= steps; k++) { const tt = k / steps; arc.push([0, 1, 2].map((e) => a[e] * (1 - tt) + b[e] * tt)); }
        } else if (pp) {
          for (let k = 1; k <= steps; k++) arc.push(normPt(mmul4(jonesToMueller(hPow(pp.h0, pp.hv, k / steps)), st)));
          if (pp.u) {
            const hm = hPow(pp.h0, pp.hv, 1);
            for (let k = 1; k <= steps; k++) { const a = pp.u.th * (k / steps), v = pPauli([Math.cos(a), 0], pp.u.q, [0, -Math.sin(a)]); arc.push(normPt(mmul4(jonesToMueller(pm2(v, hm)), st))); }
          }
        }
        if (mcum[i]) st = mmul4(mcum[i], sIn);
        else { const ns = mmul4(jonesToMueller(pLocal(h.prt_cum, k0, h.k_out)), sIn); st = ns.map((x) => x * h.flux_cum); }
        const p2 = Math.sqrt(st[1] * st[1] + st[2] * st[2] + st[3] * st[3]);
        const psi = Math.hypot(st[1], st[2]) > 1e-9 * st[0] ? 0.5 * Math.atan2(st[2], st[1]) : NaN, chi = p2 > 1e-9 * st[0] ? 0.5 * Math.asin(Math.min(1, Math.max(-1, st[3] / p2))) : NaN;
        return { surface: h.surface, stokes: st, point: normPt(st), dop: st[0] > 0 ? p2 / st[0] : null, psi_deg: nn(psi * deg), chi_deg: nn(chi * deg), arc };
      });
      return { input: [1, s0[0], s0[1], s0[2]], steps: stp };
    });
    return Object.assign({}, path.status, { pupil, ray: { r: ray.r, k: k0 }, wl, surfaces, cumulative: cum, states: outStates });
  }


  // ───────── ray doubling in crystals (mirrors birefringence.rs) ─────────
  function singleRay(req, sys) {
    const wl = req.wl, pupil = req.pupil === undefined ? [0, 0] : req.pupil;
    if (req.ray) return { r: req.ray.r, k: req.ray.k };
    if (srcKind(req) === 'list') throw new Error('give a ray ({r, k}) or use a collimated beam or a point source');
    const ls = launches(req);
    if (!ls.length) throw new Error('no field to trace');
    const L = ls[0].L, radius = srcRadius(req), stop = aimStop(req);
    if (stop !== null) { const ap = prepare(aimingSystem(sys, stop), wl), ext = stopExtent(sys, stop, radius), a = aim(ap, L, [pupil[0] * ext[0], pupil[1] * ext[1]]); return launchRay(L, a.x, a.y); }
    return launchRay(L, pupil[0] * radius, pupil[1] * radius);
  }
  function birefringence(req) {
    const sys = buildSystem(req.prescription), wl = req.wl, pupil = req.pupil === undefined ? [0, 0] : req.pupil;
    let ray;
    if (req.ray) ray = { r: req.ray.r, k: req.ray.k };
    else {
      if (srcKind(req) === 'list') throw new Error('give a ray ({r, k}) or use a collimated beam or a point source');
      const ls = launches(req);
      if (!ls.length) throw new Error('no field to trace');
      const L = ls[0].L, radius = srcRadius(req), stop = aimStop(req);
      if (stop !== null) { const ap = prepare(aimingSystem(sys, stop), wl), ext = stopExtent(sys, stop, radius), a = aim(ap, L, [pupil[0] * ext[0], pupil[1] * ext[1]]); ray = launchRay(L, a.x, a.y); }
      else ray = launchRay(L, pupil[0] * radius, pupil[1] * radius);
    }
    const pairOf = (c) => (String(c.kind || 'uniaxial').toLowerCase() === 'biaxial' ? ['slow', 'fast'] : ['o', 'e']);
    const dec = [];
    let med = null;
    req.prescription.rows.forEach((row, i) => {
      if (med) dec.push([i, 'reflect', med]);
      if (!row.mirror) { if (row.crystal) { const p = pairOf(row.crystal); dec.push([i, 'enter', p]); med = p; } else med = null; }
    });
    if (!dec.some((d) => d[1] === 'enter')) throw new Error('the system has no crystal');
    if (dec.length > 8) throw new Error('ray doubling is limited to 8 mode decisions (256 branches)');
    const k0 = unit(ray.k), branches = [], ends = [], seen = new Set();
    for (let combo = 0; combo < (1 << dec.length); combo++) {
      const p = JSON.parse(JSON.stringify(req.prescription));
      dec.forEach(([row, kind, pair], bit) => { const m = pair[(combo >> bit) & 1]; if (kind === 'enter') p.rows[row].crystal.mode = m; else p.rows[row].reflect_mode = m; });
      const path = trace(prepare(buildSystem(p), wl), ray.r, ray.k);
      const used = [], labels = [];
      dec.forEach(([row, kind, pair], bit) => {
        const m = pair[(combo >> bit) & 1], hh = path.hits.find((x) => x.surface === row);
        if (!hh) return;
        const refl = hh.interaction !== 'refract';
        if (kind === 'enter' && !refl) { used.push({ row, kind: 'enter', mode: m }); labels.push(m); }
        else if (kind === 'reflect' && refl) { used.push({ row, kind: 'reflect', mode: m }); labels.push(m + ' (refl. ' + (row + 1) + ')'); }
      });
      const key = labels.join(',') + '|' + path.hits.length;
      if (seen.has(key)) continue;
      seen.add(key);
      const o = Object.assign({}, path.status, { modes: labels, decisions: used, points: pathPoints(ray.r, path.hits) });
      const h = path.hits[path.hits.length - 1];
      if (pathOk(path) && h) {
        const f = Math.sqrt(Math.max(h.flux_cum, 0)), jj = pLocal(h.prt_cum, k0, h.k_out).map((r) => r.map((z) => sc(z, f)));
        Object.assign(o, { k_out: h.k_out, end: h.r, opl: h.opl_cum, transmission: meanIntensity(jj), jones: jj });
        ends.push({ r: h.r, k: h.k_out, opl: h.opl_cum, j: jj, n: h.n_out[0] });
      } else ends.push(null);
      branches.push(o);
    }
    const bright = ends.map((e, i) => [i, e]).filter(([, e]) => e && meanIntensity(e.j) > 1e-12);
    let coherent;
    if (!bright.length) coherent = { possible: false, reason: 'no branch carries light to the last surface' };
    else {
      const e0 = bright[0][1], r0 = e0.r, kref = e0.k, nImg = e0.n, lam = wl / 1000;
      const parallel = bright.every(([, e]) => dot(e.k, kref) > 1 - 1e-12);
      let sep = 0;
      const opls = bright.map(([, e]) => { const d = vsub(r0, e.r), lat = vsub(d, vsc(kref, dot(d, kref))); sep = Math.max(sep, Math.hypot(...lat)); return e.opl + nImg * dot(kref, d); });
      if (parallel) {
        let js = [[ZERO, ZERO], [ZERO, ZERO]];
        bright.forEach(([, e], b) => { const ph = 2 * Math.PI * (opls[b] - opls[0]) / lam, z = [Math.cos(ph), Math.sin(ph)]; js = js.map((r, i) => r.map((x, jj) => add(x, mul(e.j[i][jj], z)))); });
        const l = luChipman(jonesToMueller(js));
        coherent = { possible: true, separation_mm: sep, jones: js, mueller: jonesToMueller(js), transmission: meanIntensity(js), decomposition: l ? lcJson(l) : null, branches_used: bright.map(([i]) => i), opl_difference_waves: opls.map((o) => (o - opls[0]) / lam) };
      } else coherent = { possible: false, reason: 'the bright branches leave in different directions', separation_mm: sep, branches_used: bright.map(([i]) => i) };
    }
    const crystals = dec.filter((d) => d[1] === 'enter').map(([i, , p]) => ({ row: i, modes: p }));
    const decisions = dec.map(([i, k, p]) => ({ row: i, kind: k, modes: p }));
    return { pupil, ray: { r: ray.r, k: k0 }, wl, crystals, decisions, branches, coherent };
  }


  // ───────── Gaussian beams and fiber coupling (mirrors gauss.rs) ─────────
  function gbPair(v, d) {
    if (Array.isArray(v) && v.length >= 2) return [typeof v[0] === 'number' ? v[0] : d, typeof v[1] === 'number' ? v[1] : d];
    if (typeof v === 'number') return [v, v];
    return [d, d];
  }
  const gbInf = (x) => (Number.isFinite(x) ? x : null);
  function gbBeam(req) {
    const b = req.beam || {};
    const w0 = gbPair(b.waist, 1);
    if (!(w0[0] > 0 && w0[1] > 0)) throw new Error('the beam waist must be positive');
    const startZ = typeof b.start_z === 'number' ? b.start_z : -1;
    const waistZ = typeof b.waist_z === 'number' ? b.waist_z : startZ;
    const m2 = typeof b.m2 === 'number' ? b.m2 : 1;
    if (!(m2 >= 1)) throw new Error('M² must be at least 1');
    const ang = gbPair(b.angle_deg, 0), rd = Math.PI / 180;
    const k0 = unit([Math.tan(ang[0] * rd), Math.tan(ang[1] * rd), 1]);
    const [ex, ey] = transverseBasis(k0);
    return { w0, waistZ, startZ, m2, center: gbPair(b.center, 0), k0, ex, ey };
  }
  const gbOrigin = (bm) => [bm.center[0], bm.center[1], bm.startZ];
  function gbQStart(bm, a, n, lam) {
    const zr = Math.PI * n * bm.w0[a] * bm.w0[a] / (bm.m2 * lam);
    return [(bm.startZ - bm.waistZ) / bm.k0[2], zr];
  }
  function gbProps(q, n, lm) {
    const inv = div(ONE, q);
    const w = Math.sqrt(-lm / (Math.PI * n * inv[1]));
    const r = Math.abs(inv[0]) < 1e-300 ? Infinity : 1 / inv[0];
    const w0 = Math.sqrt(q[1] * lm / (Math.PI * n));
    return [w, r, w0, -q[0]];
  }
  function gbMeasure(a, b, s, e) {
    const ha = a.hits[s], hb = b.hits[s], ka = ha.k_out, kb = hb.k_out;
    const w = vsub(hb.r, ha.r), w0 = vsub(w, vsc(kb, dot(w, ka) / dot(kb, ka)));
    return [dot(w0, e), dot(kb, e) / dot(kb, ka) * ha.n_out[0]];
  }
  const gbPrs = (req) => { if (!req.prescription || !Array.isArray(req.prescription.rows)) throw new Error('bad request: missing prescription'); return req.prescription; };
  function gaussianBeam(req) {
    const p = gbPrs(req), wl = typeof req.wl === 'number' ? req.wl : 0.55, bm = gbBeam(req);
    const sys = buildSystem(p), prep = prepare(sys, wl), nAmb = prep.nAmbient[0], lam = wl * 1e-3, lm = lam * bm.m2, o = gbOrigin(bm);
    const chief = trace(prep, o, bm.k0);
    if (!pathOk(chief) || !chief.hits.length) throw new Error("the beam's central ray does not get through the system");
    const h = 1e-4, u = 1e-5, es = [bm.ex, bm.ey], pos = [], ang = [];
    for (const e of es) {
      const a = trace(prep, vadd(o, vsc(e, h)), bm.k0), b = trace(prep, o, unit(vadd(bm.k0, vsc(e, u))));
      if (!pathOk(a) || !pathOk(b) || a.hits.length !== chief.hits.length || b.hits.length !== chief.hits.length) throw new Error('rays next to the beam\'s central ray do not follow it through the system');
      pos.push(a); ang.push(b);
    }
    const nh = chief.hits.length, qin = [cdiv(gbQStart(bm, 0, nAmb, lam), nAmb), cdiv(gbQStart(bm, 1, nAmb, lam), nAmb)];
    const surfaces = [], pz = [], pwx = [], pwy = [];
    const steps = Math.min(Math.max(Math.trunc(typeof req.steps === 'number' ? req.steps : 24), 2), 400);
    let zc = 0, prevR = o, prevQ = [sc(qin[0], nAmb), sc(qin[1], nAmb)], prevN = nAmb, coupling = 0, last = null;
    for (let s = 0; s < nh; s++) {
      const hit = chief.hits[s], len = norm(vsub(hit.r, prevR));
      for (let k = 0; k < steps; k++) {
        const t = len * k / steps;
        pz.push(zc + t); pwx.push(gbProps(add(prevQ[0], [t, 0]), prevN, lm)[0]); pwy.push(gbProps(add(prevQ[1], [t, 0]), prevN, lm)[0]);
      }
      zc += len;
      const ns = hit.n_out[0], kc = hit.k_out;
      const v = m3v(hit.q_cum, bm.ex), exS = unit(vsub(v, vsc(kc, dot(v, kc)))), eyS = cross(kc, exS), ef = [exS, eyS];
      const abcd = [], q = [];
      for (let ax = 0; ax < 2; ax++) {
        const [ya, sa] = gbMeasure(chief, pos[ax], s, ef[ax]), [yb, sb] = gbMeasure(chief, ang[ax], s, ef[ax]);
        const m = [ya / h, yb / (nAmb * u), sa / h, sb / (nAmb * u)];
        const yc = gbMeasure(chief, pos[ax], s, ef[1 - ax])[0], ycb = gbMeasure(chief, ang[ax], s, ef[1 - ax])[0];
        coupling = Math.max(coupling, Math.abs(yc / h), Math.abs(ycb / (nAmb * u)) / (Math.abs(m[1]) + 1));
        const qt = div(add(sc(qin[ax], m[0]), [m[1], 0]), add(sc(qin[ax], m[2]), [m[3], 0]));
        q.push(sc(qt, ns)); abcd.push(m);
      }
      const [wx, rx, w0x, dx] = gbProps(q[0], ns, lm), [wy, ry, w0y, dy] = gbProps(q[1], ns, lm);
      const ob = { surface: hit.surface, z: zc, n: ns, w: [wx, wy], radius: [gbInf(rx), gbInf(ry)], waist: [w0x, w0y], waist_distance: [dx, dy], rayleigh: [q[0][1], q[1][1]], abcd, position: hit.r.slice() };
      surfaces.push(ob); last = ob; prevR = hit.r; prevQ = q; prevN = ns;
    }
    const ext = Math.max(typeof req.after === 'number' ? req.after : 0, 0);
    if (ext > 0) {
      for (let k = 0; k <= steps; k++) { const t = ext * k / steps; pz.push(zc + t); pwx.push(gbProps(add(prevQ[0], [t, 0]), prevN, lm)[0]); pwy.push(gbProps(add(prevQ[1], [t, 0]), prevN, lm)[0]); }
    } else { pz.push(zc); pwx.push(gbProps(prevQ[0], prevN, lm)[0]); pwy.push(gbProps(prevQ[1], prevN, lm)[0]); }
    const [wix, rix] = gbProps(sc(qin[0], nAmb), nAmb, lm), [wiy, riy] = gbProps(sc(qin[1], nAmb), nAmb, lm);
    return { input: { w: [wix, wiy], radius: [gbInf(rix), gbInf(riy)], rayleigh: [qin[0][1] * nAmb, qin[1][1] * nAmb], n: nAmb,
      divergence_mrad: [lm / (Math.PI * nAmb * bm.w0[0]) * 1e3, lm / (Math.PI * nAmb * bm.w0[1]) * 1e3] },
      surfaces, image: last, profile: { z: pz, wx: pwx, wy: pwy }, cross_coupling: coupling, astigmatic_coupling: coupling > 1e-6 };
  }
  function fiberCoupling(req) {
    const p = gbPrs(req), wl = typeof req.wl === 'number' ? req.wl : 0.55, bm = gbBeam(req), fb = req.fiber || {};
    let wf;
    if (typeof fb.mode_radius === 'number') wf = fb.mode_radius; else if (typeof fb.mfd_um === 'number') wf = fb.mfd_um * 5e-4; else throw new Error('the fiber needs a mode_radius (mm) or mfd_um');
    if (!(wf > 0)) throw new Error('the fiber mode radius must be positive');
    const pm = fb.kind === 'pm', off = gbPair(fb.offset, 0), dz = typeof fb.defocus === 'number' ? fb.defocus : 0, tilt = gbPair(fb.tilt_deg, 0), rd = Math.PI / 180;
    const slow = (typeof fb.slow_axis_deg === 'number' ? fb.slow_axis_deg : 0) * rd;
    const jv = (req.polarization && req.polarization.jones) || [];
    const g0 = (i, k, d) => (jv[i] && typeof jv[i][k] === 'number' ? jv[i][k] : d);
    let jx = [g0(0, 0, 1), g0(0, 1, 0)], jy = [g0(1, 0, 0), g0(1, 1, 0)];
    const jn = Math.sqrt(abs2(jx) + abs2(jy));
    if (!(jn > 0)) throw new Error('the polarization needs a non-zero Jones vector');
    jx = cdiv(jx, jn); jy = cdiv(jy, jn);
    const n = Math.min(Math.max(Math.trunc(typeof req.n === 'number' ? req.n : 64), 8), 400);
    const extent = Math.min(Math.max(typeof req.extent === 'number' ? req.extent : 2.5, 1), 5);
    const sys = buildSystem(p), prep = prepare(sys, wl), nAmb = prep.nAmbient[0], lam = wl * 1e-3, k0 = 2 * Math.PI / lam, o = gbOrigin(bm);
    const chief = trace(prep, o, bm.k0);
    if (!pathOk(chief) || !chief.hits.length) throw new Error("the beam's central ray does not get through the system");
    const hc = chief.hits[chief.hits.length - 1], p0 = hc.r, kc = hc.k_out, nImg = hc.n_out[0];
    const v0 = m3v(hc.q_cum, bm.ex), exc = unit(vsub(v0, vsc(kc, dot(v0, kc)))), eyc = cross(kc, exc);
    const pf = vadd(vadd(vadd(p0, vsc(exc, off[0])), vsc(eyc, off[1])), vsc(kc, dz));
    const af = unit(vadd(vadd(kc, vsc(exc, Math.tan(tilt[0] * rd))), vsc(eyc, Math.tan(tilt[1] * rd))));
    const fx = unit(vsub(exc, vsc(af, dot(af, exc)))), fy = cross(af, fx);
    const sa = Math.sin(slow), ca = Math.cos(slow), es = vadd(vsc(fx, ca), vsc(fy, sa)), ef = vsub(vsc(fy, ca), vsc(fx, sa));
    const wst = [0, 0], rst = [0, 0];
    for (let a = 0; a < 2; a++) { const r = gbProps(gbQStart(bm, a, nAmb, lam), nAmb, lam * bm.m2); wst[a] = r[0]; rst[a] = r[1]; }
    const eIn = [0, 1, 2].map((i) => add(mul([bm.ex[i], 0], jx), mul([bm.ey[i], 0], jy)));
    const du = 2 * extent * wst[0] / n, dv = 2 * extent * wst[1] / n, da = du * dv;
    const nh = chief.hits.length;
    const qPt = nh >= 2 ? chief.hits[nh - 2].r : o, nPl = nh >= 2 ? chief.hits[nh - 2].n_out[0] : nAmb;
    if (Math.abs(nPl - nImg) > 1e-12) throw new Error('the medium before the image surface differs from the one after it');
    const dist = dot(vsub(pf, qPt), af), cp = vsub(pf, vsc(af, dist)), zrF = Math.PI * nImg * wf * wf / lam;
    const nn = n * n, ok = new Array(nn).fill(false), xy = new Array(nn), amp = new Array(nn);
    let pThrough = 0, pTrans = 0;
    const cdotv = (rv, e) => add(add(mul([rv[0], 0], e[0]), mul([rv[1], 0], e[1])), mul([rv[2], 0], e[2]));
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const u = -extent * wst[0] + (i + 0.5) * du, v = -extent * wst[1] + (j + 0.5) * dv;
      const inten = Math.exp(-2 * (u * u / (wst[0] * wst[0]) + v * v / (wst[1] * wst[1])));
      const cx = Number.isFinite(rst[0]) ? u / rst[0] : 0, cy = Number.isFinite(rst[1]) ? v / rst[1] : 0;
      const phIn = nAmb * ((Number.isFinite(rst[0]) ? u * u / (2 * rst[0]) : 0) + (Number.isFinite(rst[1]) ? v * v / (2 * rst[1]) : 0));
      const r0 = vadd(vadd(o, vsc(bm.ex, u)), vsc(bm.ey, v)), d0 = unit(vadd(vadd(bm.k0, vsc(bm.ex, cx)), vsc(bm.ey, cy)));
      const path = trace(prep, r0, d0);
      if (!pathOk(path) || path.hits.length !== nh) continue;
      const hl = path.hits[nh - 1], e = cm3v(hl.prt_cum, eIn), fl = Math.max(hl.flux_cum, 0);
      let r, k, opl;
      if (nh >= 2) { const hh = path.hits[nh - 2]; r = hh.r; k = hh.k_out; opl = hh.opl_cum; } else { r = r0; k = d0; opl = 0; }
      const t = dot(vsub(cp, r), af) / dot(k, af), x = vsub(vadd(r, vsc(k, t)), cp);
      const phase = k0 * (phIn + opl + nImg * t), rot = sc([Math.cos(phase), Math.sin(phase)], Math.sqrt(inten * fl));
      const idx = j * n + i;
      ok[idx] = true; xy[idx] = [dot(x, fx), dot(x, fy)]; amp[idx] = [mul(cdotv(es, e), rot), mul(cdotv(ef, e), rot)];
      pThrough += inten * da; pTrans += inten * da * (abs2(e[0]) + abs2(e[1]) + abs2(e[2])) * fl;
    }
    const jac = (idx) => {
      const i = idx % n, j = Math.floor(idx / n);
      const d = (ia, ja, ib, jb, hh) => { const a = ja * n + ia, b = jb * n + ib; return ok[a] && ok[b] ? [(xy[b][0] - xy[a][0]) / hh, (xy[b][1] - xy[a][1]) / hh] : null; };
      let gu = i > 0 && i + 1 < n ? d(i - 1, j, i + 1, j, 2 * du) : null;
      if (!gu && i + 1 < n) gu = d(i, j, i + 1, j, du);
      if (!gu && i > 0) gu = d(i - 1, j, i, j, du);
      let gv = j > 0 && j + 1 < n ? d(i, j - 1, i, j + 1, 2 * dv) : null;
      if (!gv && j + 1 < n) gv = d(i, j, i, j + 1, dv);
      if (!gv && j > 0) gv = d(i, j - 1, i, j, dv);
      return gu && gv ? Math.abs(gu[0] * gv[1] - gu[1] * gv[0]) : 0;
    };
    const pIn = Math.PI * wst[0] * wst[1] / 2, sj = new Array(nn).fill(0);
    for (let idx = 0; idx < nn; idx++) if (ok[idx]) sj[idx] = Math.sqrt(jac(idx)) * da;
    const overlap = (dd) => {
      const q = [-dd, -zrF], g = div([0, k0 * nImg / 2], q), wp2 = -1 / g[0], fNorm = Math.PI * wp2 / 2;
      let os = [0, 0], of = [0, 0];
      for (let idx = 0; idx < nn; idx++) {
        if (sj[idx] === 0) continue;
        const [x, y] = xy[idx], r2 = x * x + y * y;
        let ph = 0;
        if (g[1] !== 0) { const rs = k0 * nImg / (2 * g[1]); ph = Math.sign(rs) * k0 * nImg * (Math.sqrt(r2 + rs * rs) - Math.abs(rs)); }
        const ea = Math.exp(g[0] * r2), fm = sc([ea * Math.cos(ph), -ea * Math.sin(ph)], sj[idx]);
        os = add(os, mul(amp[idx][0], fm)); of = add(of, mul(amp[idx][1], fm));
      }
      return [abs2(os) / (pIn * fNorm), abs2(of) / (pIn * fNorm)];
    };
    const [es_, ef_] = overlap(dist);
    const out = { efficiency: es_ + ef_, slow: es_, fast: ef_, kind: pm ? 'pm' : 'sm', efficiency_db: gbInf(10 * Math.log10(es_ + ef_)),
      through: pThrough / pIn, transmitted: pTrans / pIn, mode_radius: wf, fiber_na: lam / (Math.PI * nImg * wf),
      fiber_position: pf.slice(), fiber_axis: af.slice(), beam_at_start: wst.slice(), samples: ok.filter((x) => x).length };
    if (pm) out.per_db = gbInf(10 * Math.log10(es_ / ef_));
    if (req.defocus_scan) {
      const scn = req.defocus_scan, from = typeof scn.from === 'number' ? scn.from : -0.1, to = typeof scn.to === 'number' ? scn.to : 0.1;
      const st = Math.min(Math.max(Math.trunc(typeof scn.steps === 'number' ? scn.steps : 40), 1), 400), zs = [], e2 = [];
      for (let k = 0; k <= st; k++) { const z = from + (to - from) * k / st, [a, b] = overlap(dist + z); zs.push(dz + z); e2.push(a + b); }
      out.scan = { defocus: zs, efficiency: e2 };
    }
    return out;
  }

  // ───────── global search: glass substitution and multi-start (mirrors global.rs) ─────────
  function globalOptimize(req) {
    const vars = req.variables || [];
    if (!vars.length) throw new Error('choose at least one variable');
    const scales = vars.map((v) => { if (!(v.param in OPT_SCALE)) throw new Error("unknown variable '" + v.param + "'"); return OPT_SCALE[v.param]; });
    const deep = (x) => JSON.parse(JSON.stringify(x));
    const setValues = (r0, vals) => {
      const r = deep(r0);
      vars.forEach((v, j) => {
        if (Number.isInteger(v.config)) { const c = (r.configs || [])[v.config]; if (c) setVar(c.prescription, v, vals[j]); }
        else { setVar(r.prescription, v, vals[j]); for (const c of r.configs || []) setVar(c.prescription, v, vals[j]); }
      });
      return r;
    };
    const valuesOf = (out) => out.variables.map((v) => v.value);
    const setMaterial = (r0, row, m) => { const r = deep(r0); r.prescription.rows[row].material = deep(m); for (const c of r.configs || []) c.prescription.rows[row].material = deep(m); return r; };
    let cur = deep(req);
    cur.max_iter = typeof req.max_iter === 'number' ? Math.floor(req.max_iter) : 20;
    const first = optimize(cur);
    const meritInitial = first.merit_start;
    cur = setValues(cur, valuesOf(first));
    let mBest = first.merit, best = first, calls = 1;
    const changes = [];
    if (req.glass) {
      const gs = req.glass, rows = (gs.rows || []).filter((x) => Number.isInteger(x) && x >= 0);
      const cands = (gs.candidates || []).map((c) => [typeof c.name === 'string' ? c.name : '', c.material]);
      const passes = Math.min(Math.max(Number.isInteger(gs.passes) ? gs.passes : 1, 1), 5), nrows = cur.prescription.rows.length;
      const mats = req.prescription.rows.map((r) => JSON.stringify(r.material));
      for (let pass = 0; pass < passes; pass++) {
        let changed = false;
        for (const row of rows) {
          if (row >= nrows) throw new Error('glass substitution refers to row ' + (row + 1) + ' which does not exist');
          const ranked = []; let bestRow = null;
          cands.forEach(([, mat], ci) => {
            if (mats[row] === JSON.stringify(mat)) return;
            const trial = setMaterial(cur, row, mat);
            calls += 1;
            let out; try { out = optimize(trial); } catch (e) { return; }
            const m = typeof out.merit === 'number' ? out.merit : Infinity;
            if (!Number.isFinite(m)) return;
            ranked.push([m, ci]);
            if (!bestRow || m < bestRow[0]) bestRow = [m, trial, out, ci];
          });
          ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
          const entry = { pass, row, kept: false, merit_before: mBest, ranked: ranked.slice(0, 8).map(([m, ci]) => ({ name: cands[ci][0], merit: m })) };
          if (bestRow) {
            const [m, trial, out, ci] = bestRow;
            if (m < mBest * (1 - 1e-6)) { cur = setValues(trial, valuesOf(out)); mBest = m; best = out; changed = true; mats[row] = JSON.stringify(cands[ci][1]); entry.kept = true; entry.name = cands[ci][0]; entry.material = cands[ci][1]; entry.merit = m; }
          }
          changes.push(entry);
        }
        if (!changed) break;
      }
    }
    const strategy = typeof req.strategy === 'string' ? req.strategy : 'multistart';
    if (strategy !== 'multistart' && strategy !== 'differential_evolution') throw new Error("unknown strategy '" + strategy + "' (multistart, differential_evolution)");
    const spread = typeof req.spread === 'number' ? req.spread : 1;
    const rng = mulberry(Number.isInteger(req.seed) && req.seed >= 0 ? req.seed : 1);
    if (strategy === 'differential_evolution') {
      // mirrors global.rs: DE/rand/1/bin in a box per variable, then a local polish of the best member
      const nv = vars.length;
      const np = Math.min(Math.max(Number.isInteger(req.population) && req.population >= 0 ? req.population : Math.max(5 * nv, 10), 4), 60);
      const gens = Math.min(Number.isInteger(req.generations) && req.generations >= 0 ? req.generations : 30, 500);
      const fmut = typeof req.mutation === 'number' ? req.mutation : 0.7, cr = typeof req.crossover === 'number' ? req.crossover : 0.9;
      const x0 = vars.map((v) => getVar(Number.isInteger(v.config) ? cur.configs[v.config].prescription : cur.prescription, v));
      const blo = [], bhi = [];
      vars.forEach((v, j) => {
        const half = spread * Math.max(0.3 * Math.abs(x0[j]), scales[j]);
        blo.push(typeof v.min === 'number' ? v.min : x0[j] - half); bhi.push(typeof v.max === 'number' ? v.max : x0[j] + half);
        if (v.param === 'layer_nm') blo[j] = Math.max(blo[j], 0);
        if (bhi[j] < blo[j]) bhi[j] = blo[j];
      });
      const boxed = (x) => { for (let j = 0; j < nv; j++) x[j] = Math.min(Math.max(x[j], blo[j]), bhi[j]); };
      const pop = [x0.slice()];
      for (let i = 1; i < np; i++) pop.push(vars.map((_, j) => blo[j] + rng() * (bhi[j] - blo[j])));
      const merit = (x) => { try { const o = optimize(Object.assign(setValues(cur, x), { max_iter: 0 })); return typeof o.merit === 'number' && Number.isFinite(o.merit) ? o.merit : Infinity; } catch (e) { return Infinity; } };
      const fit = pop.map(merit);
      let evaluations = np;
      const bestOf = () => { let bi = 0, bf = Infinity; fit.forEach((f, i) => { if (f < bf) { bi = i; bf = f; } }); return [bi, bf]; };
      const curve = [bestOf()[1]];
      const pick = (not) => { for (;;) { const k = Math.min(Math.floor(rng() * np), np - 1); if (!not.includes(k)) return k; } };
      for (let gI = 0; gI < gens; gI++) {
        const trials = [];
        for (let i = 0; i < np; i++) {
          const a = pick([i]), b = pick([i, a]), c = pick([i, a, b]), jr = Math.min(Math.floor(rng() * nv), nv - 1);
          const t = pop[i].slice();
          for (let j = 0; j < nv; j++) if (rng() < cr || j === jr) t[j] = pop[a][j] + fmut * (pop[b][j] - pop[c][j]);
          boxed(t); trials.push(t);
        }
        const ft = trials.map(merit);
        evaluations += np;
        trials.forEach((t, i) => { if (ft[i] <= fit[i]) { pop[i] = t; fit[i] = ft[i]; } });
        curve.push(bestOf()[1]);
      }
      const [ib, fb] = bestOf();
      const trial = setValues(cur, pop[ib]);
      calls += 1;
      let polished = null;
      try { const o = optimize(trial), m = typeof o.merit === 'number' ? o.merit : Infinity; polished = m; if (m < mBest * (1 - 1e-6)) best = o; } catch (e) { polished = null; }
      return Object.assign({}, best, { merit_initial: meritInitial, strategy, evolution: { population: np, generations: gens, evaluations, best_merit: curve, best_member_merit: fb, polished_merit: polished }, glass: changes, local_runs: calls });
    }
    const starts = Math.min(Number.isInteger(req.starts) && req.starts >= 0 ? req.starts : 8, 200), list = [{ start: 0, merit: mBest, kept: true }];
    for (let s = 1; s <= starts; s++) {
      const x = vars.map((v, j) => {
        const p0 = Number.isInteger(v.config) ? cur.configs[v.config].prescription : cur.prescription, x0 = getVar(p0, v);
        let xn = x0 + spread * (2 * rng() - 1) * Math.max(0.3 * Math.abs(x0), scales[j]);
        if (typeof v.min === 'number') xn = Math.max(xn, v.min);
        if (typeof v.max === 'number') xn = Math.min(xn, v.max);
        if (v.param === 'layer_nm') xn = Math.max(xn, 0);
        return xn;
      });
      const trial = setValues(cur, x);
      calls += 1;
      try {
        const out = optimize(trial), m = typeof out.merit === 'number' ? out.merit : Infinity, kept = m < mBest * (1 - 1e-6);
        list.push({ start: s, merit: m, merit_start: out.merit_start, kept });
        if (kept) { cur = setValues(trial, valuesOf(out)); mBest = m; best = out; }
      } catch (e) { list.push({ start: s, error: e.message, kept: false }); }
    }
    return Object.assign({}, best, { merit_initial: meritInitial, starts: list, strategy, glass: changes, local_runs: calls });
  }

  // ───────── element drawings and CAD export (mirrors cad.rs) ─────────
  function cadFmt(x, d) {
    if (!Number.isFinite(x)) return '0';
    const p = Math.pow(10, d), v = Math.round(Math.abs(x) * p);
    if (v === 0) return d === 0 ? '0' : '0.' + '0'.repeat(d);
    let s = String(v);
    if (d > 0) { while (s.length < d + 1) s = '0' + s; s = s.slice(0, s.length - d) + '.' + s.slice(s.length - d); }
    return x < 0 ? '-' + s : s;
  }
  const cadExtent = (s) => { const e = apExtent(s.ap); if (!e) return null; const r = Math.max(e[0], e[1]); return r > 0 && Number.isFinite(r) ? r : null; };
  function cadSag(s, x, y) { const h = intersect(s, [x, y, -1e3], [0, 0, 1]); if (!h) throw new Error('surface ' + s.name + ' has no sag at (' + x.toFixed(3) + ', ' + y.toFixed(3) + ')'); return h.p[2]; }
  const cadGlob = (s, q) => vadd(s.origin, m3v(s.rot, q));
  const cadLoc = (s, g) => m3v(s.rotT, vsub(g, s.origin));
  const cadRect = (s) => { const q = s.ap && s.ap.Rectangular; return q && q.half_x > 0 && q.half_y > 0 && Number.isFinite(q.half_x) && Number.isFinite(q.half_y) ? [q.half_x, q.half_y] : null; };
  const cadSquare = (r) => (r.tilt || []).every((t) => t === 0) && (r.decenter || []).every((d) => d === 0) && !r.global;
  const CAD_NO_ELEMENTS = 'no lens or mirror elements (rows with glass after them, or mirrors, with clear apertures)';
  // height, in the frame of sf, where the line through (x, y) parallel to sf's axis meets surface s
  function cadCapZ(sf, s, x, y) {
    const o = cadGlob(sf, [x, y, -1e3]), d = m3v(sf.rot, [0, 0, 1]);
    const h = intersect(s, m3v(s.rotT, vsub(o, s.origin)), m3v(s.rotT, d));
    if (!h) throw new Error('surface ' + s.name + " is not met at (" + x.toFixed(3) + ', ' + y.toFixed(3) + ") of the element's outline");
    return m3v(sf.rotT, vsub(cadGlob(s, h.p), sf.origin))[2];
  }
  const cadFlatRow = (r) => !r.mirror && (r.kind || 'standard') === 'standard' && (r.radius === null || r.radius === undefined || !Number.isFinite(r.radius) || r.radius === 0) && (r.asphere || []).every((a) => a === 0) && r.deformation == null;
  // whether the plane of row b meets the plane of row a inside a's outline (or only touches it there)
  function cadCrossing(sys, a, b) {
    const sa = sys.surfaces[a], sb = sys.surfaces[b], rh = cadRect(sa), ex = cadExtent(sa);
    let pts;
    if (rh) pts = [[-rh[0], -rh[1]], [rh[0], -rh[1]], [rh[0], rh[1]], [-rh[0], rh[1]]];
    else if (ex !== null) { pts = []; for (let k = 0; k < 16; k++) { const t = 2 * Math.PI * k / 16; pts.push([ex * Math.cos(t), ex * Math.sin(t)]); } }
    else return false;
    let lo = Infinity, hi = -Infinity;
    for (const [x, y] of pts) { let z; try { z = cadCapZ(sa, sb, x, y); } catch (err) { return true; } lo = Math.min(lo, z); hi = Math.max(hi, z); }
    const tol = 1e-9 * (1 + Math.max(Math.abs(hi), Math.abs(lo)));
    return lo < tol && hi > -tol;
  }
  const cadUnit = (a) => { const l = Math.sqrt(dot(a, a)); return [a[0] / l, a[1] / l, a[2] / l]; };
  // a prism of flat faces (see cad.rs poly_build): corners, and faces as loops anticlockwise from outside
  function cadPolyBuild(sys, e) {
    const rows = e.poly, m = rows.length, S = (k) => sys.surfaces[rows[k]], name = 'rows ' + (rows[0] + 1) + '–' + (rows[m - 1] + 1);
    const half = (q, r) => { const h = cadRect(q); if (h) return h; const x = cadExtent(q); if (x !== null) return [x, x]; throw new Error('row ' + (r + 1) + ' needs a clear aperture for its prism'); };
    const dirs = [];
    for (let k = 0; k < m - 1; k++) { const d = vsub(S(k + 1).origin, S(k).origin); if (dot(d, d) === 0) throw new Error(name + ': two faces of the prism share a vertex'); dirs.push(cadUnit(d)); }
    const pl = [];
    for (let k = 0; k < m; k++) {
      const n = m3v(S(k).rot, [0, 0, 1]), c = dot(n, dirs[k === 0 ? 0 : k - 1]);
      if (Math.abs(c) < 1e-9) throw new Error('row ' + (rows[k] + 1) + ': the axis runs along this face');
      const mo = (k === 0) === (c > 0) ? [-n[0], -n[1], -n[2]] : n;
      pl.push([mo, dot(mo, S(k).origin), rows[k]]);
    }
    const pts = [], ends = e.hull ? [rows[0], rows[m - 1]] : [e.axis];
    for (const r of ends) { const q = sys.surfaces[r], [hx, hy] = half(q, r); for (const [x, y] of [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]) pts.push(cadGlob(q, [x, y, 0])); }
    let sc = 1; for (const q of pts) sc = Math.max(sc, Math.abs(q[0]), Math.abs(q[1]), Math.abs(q[2]));
    const tol = 1e-7 * sc, dtol = 1e-6 * sc;
    if (e.hull) {
      const np = pts.length;
      for (let a = 0; a < np; a++) for (let b = a + 1; b < np; b++) for (let c = b + 1; c < np; c++) {
        const nn = cross(vsub(pts[b], pts[a]), vsub(pts[c], pts[a])), l = Math.sqrt(dot(nn, nn));
        if (l < 1e-9 * sc * sc) continue;
        const n = [nn[0] / l, nn[1] / l, nn[2] / l], d = dot(n, pts[a]);
        let pos = false, neg = false;
        for (const q of pts) { const t = dot(n, q) - d; if (t > tol) pos = true; else if (t < -tol) neg = true; }
        if (pos && neg) continue;
        pl.push(pos ? [[-n[0], -n[1], -n[2]], -d, null] : [n, d, null]);
      }
    } else {
      const q = sys.surfaces[e.axis], [hx, hy] = half(q, e.axis), ax = m3v(q.rot, [1, 0, 0]), ay = m3v(q.rot, [0, 1, 0]);
      for (const [n, h] of [[ax, hx], [[-ax[0], -ax[1], -ax[2]], hx], [ay, hy], [[-ay[0], -ay[1], -ay[2]], hy]]) pl.push([n, dot(n, q.origin) + h, null]);
    }
    const planes = [];
    for (const q of pl) if (!planes.some((p) => dot(p[0], q[0]) > 1 - 1e-9 && Math.abs(p[1] - q[1]) < dtol)) planes.push(q);
    let pp = cadPolySolve(planes, dtol, name);
    if (e.chamfer > 0) {
      // a bevel on every edge: on the bisector of its faces' normals, through the lines a chamfer width in on each face
      const done = new Set(), add = [];
      pp.f.forEach(([ids, n1], fi) => {
        for (let t = 0; t < ids.length; t++) {
          const a = ids[t], b = ids[(t + 1) % ids.length], key = Math.min(a, b) + ',' + Math.max(a, b);
          if (done.has(key)) continue;
          done.add(key);
          const other = pp.f.find((q, fj) => fj !== fi && q[0].includes(a) && q[0].includes(b));
          if (!other) continue;
          const n2 = other[1], ed = cadUnit(vsub(pp.v[b], pp.v[a]));
          let t1 = cadUnit(cross(n1, ed));
          const mid = [(pp.v[a][0] + pp.v[b][0]) / 2, (pp.v[a][1] + pp.v[b][1]) / 2, (pp.v[a][2] + pp.v[b][2]) / 2];
          let c1 = [0, 0, 0]; for (const i of ids) c1 = vadd(c1, pp.v[i]); c1 = [c1[0] / ids.length, c1[1] / ids.length, c1[2] / ids.length];
          if (dot(t1, vsub(c1, mid)) < 0) t1 = [-t1[0], -t1[1], -t1[2]];
          const nb = cadUnit(vadd(n1, n2)), p1 = [mid[0] + t1[0] * e.chamfer, mid[1] + t1[1] * e.chamfer, mid[2] + t1[2] * e.chamfer];
          add.push([nb, dot(nb, p1), null]);
        }
      });
      for (const q of add) planes.push(q);
      pp = cadPolySolve(planes, dtol, name);
    }
    return pp;
  }
  function cadPolySolve(planes, dtol, name) {
    const v = [], np = planes.length;
    for (let i = 0; i < np; i++) for (let j = i + 1; j < np; j++) for (let k = j + 1; k < np; k++) {
      const a = planes[i], b = planes[j], c = planes[k], bc = cross(b[0], c[0]), det = dot(a[0], bc);
      if (Math.abs(det) < 1e-9) continue;
      const ca = cross(c[0], a[0]), ab = cross(a[0], b[0]);
      const x = [(a[1] * bc[0] + b[1] * ca[0] + c[1] * ab[0]) / det, (a[1] * bc[1] + b[1] * ca[1] + c[1] * ab[1]) / det, (a[1] * bc[2] + b[1] * ca[2] + c[1] * ab[2]) / det];
      if (planes.some((p) => dot(p[0], x) - p[1] > dtol)) continue;
      if (v.some((w) => { const d = vsub(w, x); return dot(d, d) < dtol * dtol; })) continue;
      v.push(x);
    }
    const f = [];
    for (const p of planes) {
      const ids = []; for (let i = 0; i < v.length; i++) if (Math.abs(dot(p[0], v[i]) - p[1]) <= dtol) ids.push(i);
      if (ids.length < 3) continue;
      let c = [0, 0, 0]; for (const i of ids) c = vadd(c, v[i]);
      c = [c[0] / ids.length, c[1] / ids.length, c[2] / ids.length];
      const u = cadUnit(vsub(v[ids[0]], c)), w = cross(p[0], u);
      const ang = (i) => { const d = vsub(v[i], c); return Math.atan2(dot(d, w), dot(d, u)); };
      ids.sort((a, b) => ang(a) - ang(b));
      f.push([ids, p[0], p[2]]);
    }
    const used = new Map();
    for (const [ids] of f) for (let t = 0; t < ids.length; t++) {
      const a = ids[t], b = ids[(t + 1) % ids.length], key = Math.min(a, b) + ',' + Math.max(a, b), d = a < b ? 1 : -1;
      used.set(key, used.has(key) ? used.get(key) + d * 10 : d);
    }
    if (v.length < 4 || f.length < 4 || [...used.values()].some((q) => Math.abs(q) !== 9)) throw new Error(name + ": the prism's faces do not close a solid (check the clear apertures and chamfers)");
    return { v, f };
  }
  function cadStepPoly(st, sys, e) {
    const W = cadStepW(st), pp = cadPolyBuild(sys, e), vid = pp.v.map((q) => W.vertex(q)), edges = new Map(), faces = [];
    for (const [ids, n] of pp.f) {
      const lp = [];
      for (let t = 0; t < ids.length; t++) {
        const a = ids[t], b = ids[(t + 1) % ids.length], lo = Math.min(a, b), hi = Math.max(a, b), key = lo + ',' + hi;
        if (!edges.has(key)) edges.set(key, W.lineEdge(vid[lo], vid[hi], pp.v[lo], pp.v[hi]));
        lp.push([edges.get(key), a === lo]);
      }
      const pl = W.plane(pp.v[ids[0]], n);
      faces.push(W.face([lp], pl, true));
    }
    const sh = W.add("CLOSED_SHELL('',(" + faces.map((x) => '#' + x).join(',') + '))');
    return W.add("MANIFOLD_SOLID_BREP('element " + (e.front + 1) + "',#" + sh + ')');
  }
  function cadElements(p, sys, wl, req) {
    const nAmb = index(p.ambient, wl)[0], margin = Math.max(typeof req.edge_margin === 'number' ? req.edge_margin : 0, 0), out = [], n = p.rows.length;
    let skip = 0;
    for (let i = 0; i < Math.max(n - 1, 0); i++) {
      const row = p.rows[i];
      if (row.nonsequential || i < skip) continue;
      const s = sys.surfaces[i];
      const axis = !row.mirror && i + 1 < n && !cadSquare(row) && cadSquare(p.rows[i + 1]) ? i + 1 : i;
      const rh = cadRect(sys.surfaces[axis]), outline = rh ? [rh[0] + margin, rh[1] + margin] : null;
      if (row.mirror) {
        const sd = cadExtent(s); if (sd === null) throw new Error('mirror on row ' + (i + 1) + ' needs a clear aperture');
        const rmax = sd + margin, dir = i > 0 && p.rows[i - 1].thickness < 0 ? -1 : 1;
        const tsub = typeof req.mirror_thickness === 'number' && req.mirror_thickness > 0 ? req.mirror_thickness : rmax / 3;
        let lo = Infinity, hi = -Infinity;
        for (let j = 0; j < 64; j++) { const a = 2 * Math.PI * j / 64, z = cadSag(s, sd * Math.cos(a), sd * Math.sin(a)); lo = Math.min(lo, z); hi = Math.max(hi, z); }
        const zb = dir > 0 ? Math.max(hi, 0) + tsub : Math.min(lo, 0) - tsub;
        out.push({ mirror: true, front: i, back: null, zb, rmax, sdF: sd, sdB: rmax, outline, axis, poly: [], hull: false, chamfer: 0 });
        continue;
      }
      const glassy = Math.abs(index(row.material, wl)[0] - nAmb) > 1e-6;
      if (glassy && i + 1 < n) {
        // flat faces joined by total internal reflection (a right-angle prism, a rhomb) make one solid; so does a
        // pair of flat faces that meet inside the outline (a cube half) or have a rectangular outline (a plate, a wedge)
        let j = i + 1;
        while (j + 1 < n && !p.rows[j].mirror && p.rows[j].follow === 'Fold' && !p.rows[j].nonsequential) j++;
        let tir = j > i + 1;
        for (let k = i; tir && k <= j; k++) if (!cadFlatRow(p.rows[k])) tir = false;
        if (tir || (cadFlatRow(row) && cadFlatRow(p.rows[i + 1]) && (cadCrossing(sys, i, i + 1) || outline))) {
          const last = tir ? j : i + 1, sa = sys.surfaces[axis];
          let hh = cadRect(sa); if (!hh) { const r = cadExtent(sa); if (r !== null) hh = [r, r]; }
          if (!hh) throw new Error('row ' + (axis + 1) + ' needs a clear aperture for its prism');
          const sdF0 = cadExtent(s), sdF = sdF0 !== null ? sdF0 : Math.max(hh[0], hh[1]), sdB0 = cadExtent(sys.surfaces[last]), sdB = sdB0 !== null ? sdB0 : sdF;
          const poly = []; for (let k = i; k <= last; k++) poly.push(k);
          out.push({ mirror: false, front: i, back: last, zb: 0, rmax: Math.max(hh[0], hh[1]), sdF, sdB, outline: hh, axis, poly, hull: tir, chamfer: 0 });
          skip = tir ? j : 0;
          continue;
        }
        const sdF = cadExtent(s); if (sdF === null) throw new Error('row ' + (i + 1) + ' needs a clear aperture (semi-diameter) for its element');
        // a medium that runs up to the image plane (an encapsulant, an immersion layer) takes the front aperture there
        let sdB = cadExtent(sys.surfaces[i + 1]); if (sdB === null && i + 1 === n - 1) sdB = sdF;
        if (sdB === null) throw new Error('row ' + (i + 2) + ' needs a clear aperture (semi-diameter) for its element');
        const rmax = outline ? Math.max(outline[0], outline[1]) : Math.max(sdF, sdB) + margin;
        out.push({ mirror: false, front: i, back: i + 1, zb: 0, rmax, sdF, sdB, outline, axis, poly: [], hull: false, chamfer: 0 });
      }
    }
    if (!out.length) throw new Error(CAD_NO_ELEMENTS);
    // chamfers: [{row (0-based front row of the element), size (mm)}]
    for (const c of Array.isArray(req.chamfers) ? req.chamfers : []) {
      if (c && Number.isInteger(c.row) && c.row >= 0 && typeof c.size === 'number') { const e = out.find((q) => q.front === c.row); if (e) e.chamfer = Math.max(c.size, 0); }
    }
    return out;
  }
  function cadOrient(tris) { let vol = 0; for (const t of tris) vol += dot(t[0], cross(t[1], t[2])); if (vol < 0) for (const t of tris) { const x = t[1]; t[1] = t[2]; t[2] = x; } }
  function cadRoundCap(tris, sf, zf, sd, rmax, na, nr, sign) {
    const ang = (j) => 2 * Math.PI * (j % na) / na, rings = [], c0 = [0, 0, zf(0, 0)];
    for (let k = 1; k <= nr; k++) { const r = sd * k / nr, o = []; for (let j = 0; j < na; j++) { const c = Math.cos(ang(j)), sn = Math.sin(ang(j)); o.push([r * c, r * sn, zf(r * c, r * sn)]); } rings.push(o); }
    if (rmax > sd + 1e-9) { const last = rings[rings.length - 1]; rings.push(last.map((q, j) => [rmax * Math.cos(ang(j)), rmax * Math.sin(ang(j)), q[2]])); }
    const g = (q) => cadGlob(sf, q), c0g = g(c0);
    const add = (a, b, c) => { if (sign > 0) tris.push([a, b, c]); else tris.push([a, c, b]); };
    for (let j = 0; j < na; j++) add(c0g, g(rings[0][j]), g(rings[0][(j + 1) % na]));
    for (let k = 0; k < rings.length - 1; k++) for (let j = 0; j < na; j++) {
      const i0 = g(rings[k][j]), o0 = g(rings[k + 1][j]), o1 = g(rings[k + 1][(j + 1) % na]), i1 = g(rings[k][(j + 1) % na]);
      add(i0, o0, o1); add(i0, o1, i1);
    }
    return rings[rings.length - 1].map(g);
  }
  // closed mesh of one element (global, outward normals) and whether its faces were kept from crossing
  function cadMeshEl(sys, e, na, nr) {
    if (e.poly.length) {
      const pp = cadPolyBuild(sys, e), tris = [];
      for (const [ids] of pp.f) for (let t = 1; t < ids.length - 1; t++) tris.push([pp.v[ids[0]], pp.v[ids[t]], pp.v[ids[t + 1]]]);
      cadOrient(tris);
      return { tris, clamped: false };
    }
    const sf = sys.surfaces[e.axis], tris = [];
    const on = (i, x, y) => (i === e.axis ? cadSag(sf, x, y) : cadCapZ(sf, sys.surfaces[i], x, y));
    const front = (x, y) => on(e.front, x, y), back = (x, y) => (e.back !== null ? on(e.back, x, y) : e.zb);
    let clamped = false;
    if (!e.outline) {
      const fr = cadRoundCap(tris, sf, front, e.sdF, e.rmax, na, nr, -1);
      const br = cadRoundCap(tris, sf, back, e.back !== null ? e.sdB : e.rmax, e.rmax, na, nr, 1);
      for (let j = 0; j < na; j++) { const f0 = fr[j], f1 = fr[(j + 1) % na], b0 = br[j], b1 = br[(j + 1) % na]; tris.push([f0, f1, b1]); tris.push([f0, b1, b0]); }
    } else {
      const [hx, hy] = e.outline, g = Math.max(Math.floor(na / 4), 2);
      const gx = hx >= hy ? g : Math.max(Math.round(g * hx / hy), 2), gy = hx >= hy ? Math.max(Math.round(g * hy / hx), 2) : g;
      const xy = (i, j) => [-hx + 2 * hx * i / gx, -hy + 2 * hy * j / gy];
      const zf = [], zb = []; let sum = 0;
      for (let i = 0; i <= gx; i++) { zf.push([]); zb.push([]); for (let j = 0; j <= gy; j++) { const [x, y] = xy(i, j); zf[i].push(front(x, y)); zb[i].push(back(x, y)); sum += zb[i][j] - zf[i][j]; } }
      const up = sum >= 0;
      for (let i = 0; i <= gx; i++) for (let j = 0; j <= gy; j++) if ((up && zb[i][j] < zf[i][j]) || (!up && zb[i][j] > zf[i][j])) { zb[i][j] = zf[i][j]; clamped = true; }
      const pf = (i, j) => { const [x, y] = xy(i, j); return cadGlob(sf, [x, y, zf[i][j]]); }, pb = (i, j) => { const [x, y] = xy(i, j); return cadGlob(sf, [x, y, zb[i][j]]); };
      for (let i = 0; i < gx; i++) for (let j = 0; j < gy; j++) {
        tris.push([pb(i, j), pb(i + 1, j), pb(i + 1, j + 1)]); tris.push([pb(i, j), pb(i + 1, j + 1), pb(i, j + 1)]);
        tris.push([pf(i, j), pf(i + 1, j + 1), pf(i + 1, j)]); tris.push([pf(i, j), pf(i, j + 1), pf(i + 1, j + 1)]);
      }
      const per = [];
      for (let i = 0; i < gx; i++) per.push([i, 0]); for (let j = 0; j < gy; j++) per.push([gx, j]);
      for (let i = gx; i >= 1; i--) per.push([i, gy]); for (let j = gy; j >= 1; j--) per.push([0, j]);
      for (let k = 0; k < per.length; k++) { const a = per[k], b = per[(k + 1) % per.length], f0 = pf(a[0], a[1]), f1 = pf(b[0], b[1]), b0 = pb(a[0], a[1]), b1 = pb(b[0], b[1]); tris.push([f0, f1, b1]); tris.push([f0, b1, b0]); }
    }
    cadOrient(tris);
    return { tris, clamped };
  }
  const cadMesh = (sys, e, na, nr) => cadMeshEl(sys, e, na, nr).tris;
  const cadVolume = (tris) => { let v = 0; for (const t of tris) v += dot(t[0], cross(t[1], t[2])); return v / 6; };
  function cadMatName(p, i, req) {
    const mn = req.material_names; if (Array.isArray(mn) && typeof mn[i] === 'string') return mn[i];
    return cadMatLabel(p.rows[i].material || {});
  }
  function cadMatLabel(m) {
    if (m.Catalog) return m.Catalog.name; if (m.Zemax) return m.Zemax.name; if (m.Rii) return m.Rii.name;
    if (m.Constant) return 'n = ' + cadFmt(m.Constant.n, 4);
    if (m.RiiDb) { const q = String(m.RiiDb.page).split('/'); return q.length >= 3 ? (q[0] === 'specs' ? q[2] : q[1]) : String(m.RiiDb.page); }
    if (m.Offset) return cadMatLabel(m.Offset.base || {});
    return 'glass';
  }
  const cadR = (p, i) => { const r = p.rows[i].radius; return typeof r === 'number' && Number.isFinite(r) && r !== 0 ? r : null; };
  // volume of a round element on one axis with faces of revolution (Pappus, Simpson's rule between the aperture kinks); null otherwise
  function cadExactVolume(p, sys, e) {
    const rev = (i) => { const k = p.rows[i].kind || 'standard'; return (k === 'standard' || k === 'qcon') && p.rows[i].deformation == null; };
    if (e.poly.length || e.outline || e.axis !== e.front || !rev(e.front)) return null;
    const sf = sys.surfaces[e.front];
    let back = null;
    if (e.back !== null) {
      const sb = sys.surfaces[e.back], rel = m3mul(sf.rotT, sb.rot), off = m3v(sf.rotT, vsub(sb.origin, sf.origin));
      let dev = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) dev = Math.max(dev, Math.abs(rel[i][j] - (i === j ? 1 : 0)));
      if (!rev(e.back) || dev > 1e-9 || Math.abs(off[0]) > 1e-9 || Math.abs(off[1]) > 1e-9) return null;
      back = [sb, off[2]];
    }
    const t = (r) => { const zf = cadSag(sf, Math.min(r, e.sdF), 0), zb = back ? cadSag(back[0], Math.min(r, e.sdB), 0) + back[1] : e.zb; return r * (zb - zf); };
    const a = Math.min(e.sdF, e.sdB, e.rmax), b = Math.min(Math.max(e.sdF, e.sdB), e.rmax);
    let sum = 0;
    for (const [lo, hi] of [[0, a], [a, b], [b, e.rmax]]) {
      if (hi <= lo) continue;
      const n = 256, h = (hi - lo) / n;
      let s = t(lo) + t(hi);
      for (let k = 1; k < n; k++) s += t(lo + h * k) * (k % 2 === 1 ? 4 : 2);
      sum += s * h / 3;
    }
    return 2 * Math.PI * Math.abs(sum);
  }
  function cadSummary(p, sys, e, req, na, nr) {
    if (e.poly.length) {
      const tris = cadMeshEl(sys, e, na, nr).tris;
      let path = 0;
      for (let k = 0; k + 1 < e.poly.length; k++) { const d = vsub(sys.surfaces[e.poly[k + 1]].origin, sys.surfaces[e.poly[k]].origin); path += Math.sqrt(dot(d, d)); }
      return { kind: 'prism', front: e.front, back: e.back, rows: e.poly.slice(), material: cadMatName(p, e.front, req), radius_front: null, radius_back: null, sd_front: e.sdF, sd_back: e.sdB, diameter: 2 * e.rmax,
        center_thickness: path, edge_thickness: path, sag_front: 0, sag_back: 0, volume_mm3: cadVolume(tris), outline: [2 * e.outline[0], 2 * e.outline[1]] };
    }
    const sf = sys.surfaces[e.front], z1 = cadSag(sf, 0, e.sdF);
    let ct, et, z2;
    if (e.back !== null) {
      const sb = sys.surfaces[e.back], zb = cadSag(sb, 0, e.sdB);
      const bv = cadLoc(sf, cadGlob(sb, [0, 0, cadSag(sb, 0, 0)])), brr = cadLoc(sf, cadGlob(sb, [0, e.sdB, zb]));
      ct = bv[2] - cadSag(sf, 0, 0); et = brr[2] - z1; z2 = zb;
    } else { ct = Math.abs(e.zb); et = Math.abs(e.zb - z1); z2 = e.zb; }
    // the faces' own shape where it can be integrated, else a fine mesh (the export resolution would read low)
    const vEx = cadExactVolume(p, sys, e), vol = vEx !== null ? vEx : cadVolume(cadMesh(sys, e, 1024, 64));
    return { kind: e.mirror ? 'mirror' : 'lens', front: e.front, back: e.back, material: cadMatName(p, e.front, req), radius_front: cadR(p, e.front), radius_back: e.back !== null ? cadR(p, e.back) : null,
      sd_front: e.sdF, sd_back: e.sdB, diameter: 2 * e.rmax, center_thickness: ct, edge_thickness: et, sag_front: z1, sag_back: z2, volume_mm3: vol,
      outline: e.outline ? [2 * e.outline[0], 2 * e.outline[1]] : 'round' };
  }
  // ── mesh bodies and the mesh file formats ──
  function cadRevolve(profile, o, rot, na) {
    const ang = (j) => 2 * Math.PI * (j % na) / na, n = profile.length, tris = [];
    for (let k = 0; k < n; k++) {
      const [r1, z1] = profile[k], [r2, z2] = profile[(k + 1) % n];
      if (r1 < 1e-12 && r2 < 1e-12) continue;
      for (let j = 0; j < na; j++) {
        const pp = (r, z, a) => vadd(o, m3v(rot, [r * Math.cos(a), r * Math.sin(a), z])), a0 = ang(j), a1 = ang(j + 1);
        const q00 = pp(r1, z1, a0), q01 = pp(r1, z1, a1), q10 = pp(r2, z2, a0), q11 = pp(r2, z2, a1);
        if (r2 > 1e-12) tris.push([q00, q10, q11]);
        if (r1 > 1e-12) tris.push([q00, q11, q01]);
      }
    }
    cadOrient(tris); return tris;
  }
  function cadCuboid(hx, hy, z0, z1, o, rot) {
    const c = (i) => vadd(o, m3v(rot, [i & 1 ? hx : -hx, i & 2 ? hy : -hy, i & 4 ? z1 : z0]));
    const tris = [];
    for (const q of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) { tris.push([c(q[0]), c(q[1]), c(q[2])]); tris.push([c(q[0]), c(q[2]), c(q[3])]); }
    cadOrient(tris); return tris;
  }
  function cadTubes(lines, radius, m) {
    const all = [];
    for (const l of lines) for (let w = 0; w + 1 < l.length; w++) {
      const a = l[w], b = l[w + 1], d = vsub(b, a), len = norm(d);
      if (!(len > 1e-9)) continue;
      const u = [d[0] / len, d[1] / len, d[2] / len], v = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const c1 = cross(u, v), n1 = norm(c1), e1 = [c1[0] / n1, c1[1] / n1, c1[2] / n1], e2 = cross(u, e1);
      const ring = (c) => { const o = []; for (let k = 0; k < m; k++) { const t = 2 * Math.PI * k / m; o.push(vadd(c, vsc(vadd(vsc(e1, Math.cos(t)), vsc(e2, Math.sin(t))), radius))); } return o; };
      const ra = ring(a), rb = ring(b), tris = [];
      for (let k = 0; k < m; k++) { const k1 = (k + 1) % m; tris.push([ra[k], ra[k1], rb[k1]]); tris.push([ra[k], rb[k1], rb[k]]); tris.push([a, ra[k1], ra[k]]); tris.push([b, rb[k], rb[k1]]); }
      cadOrient(tris); for (const t of tris) all.push(t);
    }
    return all;
  }
  const cadVec3 = (v) => (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number') ? v.slice() : null);
  function cadFrameOf(o, z, x) {
    z = z || [0, 0, 1];
    if (!(norm(z) > 1e-12)) throw new Error("a body's axis_z is zero");
    const zn = norm(z); z = [z[0] / zn, z[1] / zn, z[2] / zn];
    const dflt = () => (Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    x = x || dflt(); x = vsub(x, vsc(z, dot(x, z)));
    if (!(norm(x) > 1e-9)) { x = dflt(); x = vsub(x, vsc(z, dot(x, z))); }
    const xn = norm(x); x = [x[0] / xn, x[1] / xn, x[2] / xn];
    const y = cross(z, x);
    return { o: o || [0, 0, 0], rot: [[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]] };
  }
  const cadSafe = (s) => { const n = Array.from(s).map((c) => (/^[A-Za-z0-9_-]$/.test(c) ? c : '_')).join(''); return n || 'body'; };
  const cadXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  function cadOutPts(b, local, scale) {
    const rt = m3T(b.rot);
    return b.tris.map((t) => t.map((q) => vsc(local ? m3v(rt, vsub(q, b.origin)) : q, scale)));
  }
  const cadUnitNormal = (t) => { const nv = cross(vsub(t[1], t[0]), vsub(t[2], t[0])), l = norm(nv); return l > 0 ? [nv[0] / l, nv[1] / l, nv[2] / l] : [0, 0, 0]; };
  function cadStlAscii(bodies) {
    const out = [];
    for (const [name, tris] of bodies) {
      out.push('solid ' + name + '\n');
      for (const t of tris) {
        const nv = cadUnitNormal(t);
        out.push('facet normal ' + cadFmt(nv[0], 6) + ' ' + cadFmt(nv[1], 6) + ' ' + cadFmt(nv[2], 6) + '\n outer loop\n');
        for (const q of t) out.push('  vertex ' + cadFmt(q[0], 6) + ' ' + cadFmt(q[1], 6) + ' ' + cadFmt(q[2], 6) + '\n');
        out.push(' endloop\nendfacet\n');
      }
      out.push('endsolid ' + name + '\n');
    }
    return out.join('');
  }
  const cadUtf8 = (s) => new TextEncoder().encode(s);
  function cadStlBinary(title, bodies) {
    let n = 0; for (const b of bodies) n += b[1].length;
    const buf = new Uint8Array(84 + 50 * n), dv = new DataView(buf.buffer);
    const h = cadUtf8('Polartrace binary STL: ' + title).slice(0, 80); buf.fill(32, 0, 80); buf.set(h, 0);
    dv.setUint32(80, n, true);
    let off = 84;
    for (const [, tris] of bodies) for (const t of tris) {
      for (const q of [cadUnitNormal(t), t[0], t[1], t[2]]) for (const c of q) { dv.setFloat32(off, c, true); off += 4; }
      off += 2;
    }
    return buf;
  }
  function cadIndexed(tris) {
    const map = new Map(), verts = [], faces = [];
    for (const t of tris) {
      const ix = t.map((q) => { const v = [cadFmt(q[0], 6), cadFmt(q[1], 6), cadFmt(q[2], 6)], key = v.join(' '); if (!map.has(key)) { verts.push(v); map.set(key, verts.length - 1); } return map.get(key); });
      if (ix[0] !== ix[1] && ix[1] !== ix[2] && ix[0] !== ix[2]) faces.push(ix);
    }
    return { verts, faces };
  }
  function cadObj(unit, bodies) {
    const out = ['# Polartrace OBJ, units ' + unit + '\n']; let base = 0;
    for (const [name, tris] of bodies) {
      const { verts, faces } = cadIndexed(tris);
      out.push('o ' + name + '\n');
      for (const q of verts) out.push('v ' + q[0] + ' ' + q[1] + ' ' + q[2] + '\n');
      for (const t of faces) out.push('f ' + (base + t[0] + 1) + ' ' + (base + t[1] + 1) + ' ' + (base + t[2] + 1) + '\n');
      base += verts.length;
    }
    return out.join('');
  }
  function cadModel3mf(unit, bodies) {
    const out = ['<?xml version="1.0" encoding="UTF-8"?>\n<model unit="' + unit + '" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n<resources>\n'];
    bodies.forEach(([name, tris], k) => {
      const { verts, faces } = cadIndexed(tris);
      out.push('<object id="' + (k + 1) + '" name="' + cadXml(name) + '" type="model"><mesh><vertices>\n');
      for (const q of verts) out.push('<vertex x="' + q[0] + '" y="' + q[1] + '" z="' + q[2] + '"/>\n');
      out.push('</vertices><triangles>\n');
      for (const t of faces) out.push('<triangle v1="' + t[0] + '" v2="' + t[1] + '" v3="' + t[2] + '"/>\n');
      out.push('</triangles></mesh></object>\n');
    });
    out.push('</resources>\n<build>\n');
    for (let k = 0; k < bodies.length; k++) out.push('<item objectid="' + (k + 1) + '"/>\n');
    out.push('</build>\n</model>\n');
    return out.join('');
  }
  let CRC_T = null;
  function cadCrc32(d) {
    if (!CRC_T) { CRC_T = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; } }
    let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = CRC_T[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0;
  }
  // a zip with the files stored and a fixed date (1980-01-01), so the bytes depend only on the contents
  function cadZip(files) {
    const parts = [], central = []; let off = 0;
    const le = (arr, bytes) => { const b = new Uint8Array(arr.length * bytes), dv = new DataView(b.buffer); arr.forEach((x, i) => (bytes === 2 ? dv.setUint16(i * 2, x, true) : dv.setUint32(i * 4, x >>> 0, true))); return b; };
    for (const [name, data] of files) {
      const nm = cadUtf8(name), crc = cadCrc32(data), size = data.length;
      const local = [le([0x04034b50], 4), le([20, 0x0800, 0, 0, 0x0021], 2), le([crc, size, size], 4), le([nm.length, 0], 2), nm, data];
      central.push(le([0x02014b50], 4), le([20, 20, 0x0800, 0, 0, 0x0021], 2), le([crc, size, size], 4), le([nm.length, 0, 0, 0, 0], 2), le([0, off], 4), nm);
      for (const b of local) { parts.push(b); off += b.length; }
    }
    let cdLen = 0; for (const b of central) cdLen += b.length;
    const all = parts.concat(central, [le([0x06054b50], 4), le([0, 0, files.length, files.length], 2), le([cdLen, off], 4), le([0], 2)]);
    let n = 0; for (const b of all) n += b.length;
    const out = new Uint8Array(n); let k = 0; for (const b of all) { out.set(b, k); k += b.length; }
    return out;
  }
  function cadBase64(d) {
    const T = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', out = [];
    for (let i = 0; i < d.length; i += 3) {
      const len = Math.min(3, d.length - i), n = (d[i] << 16) | ((len > 1 ? d[i + 1] : 0) << 8) | (len > 2 ? d[i + 2] : 0);
      for (let k = 0; k < 4; k++) out.push(k <= len ? T[(n >> (18 - 6 * k)) & 63] : '=');
    }
    return out.join('');
  }
  function cad3mf(unit, bodies) {
    const types = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n';
    const rels = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n';
    return cadZip([['[Content_Types].xml', cadUtf8(types)], ['_rels/.rels', cadUtf8(rels)], ['3D/3dmodel.model', cadUtf8(cadModel3mf(unit, bodies))]]);
  }

  // Clamped cubic B-spline interpolation of an (r, z) profile (mirrors cad.rs bs_interp / asphere_profile)
  function bsBasis(kn, k, u) {
    const n = [1, 0, 0, 0], left = [0, 0, 0, 0], right = [0, 0, 0, 0];
    for (let j = 1; j <= 3; j++) {
      left[j] = u - kn[k + 1 - j]; right[j] = kn[k + j] - u;
      let saved = 0;
      for (let r = 0; r < j; r++) { const d = right[r + 1] + left[j - r], t = d !== 0 ? n[r] / d : 0; n[r] = saved + right[r + 1] * t; saved = left[j - r] * t; }
      n[j] = saved;
    }
    return n;
  }
  function bsSpan(kn, ncp, u) { if (u >= kn[ncp]) return ncp - 1; let k = 3; while (k + 1 < ncp && u >= kn[k + 1]) k++; return k; }
  function bsInterp(q) {
    const n = q.length; if (n < 4) return null;
    const u = new Array(n).fill(0);
    for (let i = 1; i < n; i++) u[i] = u[i - 1] + Math.sqrt((q[i][0] - q[i - 1][0]) ** 2 + (q[i][1] - q[i - 1][1]) ** 2);
    const tot = u[n - 1]; if (!(tot > 0)) return null;
    for (let i = 0; i < n; i++) u[i] /= tot;
    const kn = [0, 0, 0, 0]; for (let j = 1; j < n - 3; j++) kn.push((u[j] + u[j + 1] + u[j + 2]) / 3); kn.push(1, 1, 1, 1);
    const a = Array.from({ length: n }, () => new Array(n).fill(0));
    u.forEach((ui, i) => { const k = bsSpan(kn, n, ui), b = bsBasis(kn, k, ui); for (let j = 0; j < 4; j++) a[i][k - 3 + j] = b[j]; });
    const br = q.map((x) => x[0]), bz = q.map((x) => x[1]);
    for (let c = 0; c < n; c++) {
      let piv = c; for (let r = c; r < n; r++) if (Math.abs(a[r][c]) >= Math.abs(a[piv][c])) piv = r;
      if (Math.abs(a[piv][c]) < 1e-14) return null;
      [a[c], a[piv]] = [a[piv], a[c]]; [br[c], br[piv]] = [br[piv], br[c]]; [bz[c], bz[piv]] = [bz[piv], bz[c]];
      for (let r = c + 1; r < n; r++) { const f = a[r][c] / a[c][c]; if (f !== 0) { for (let k = c; k < n; k++) a[r][k] -= f * a[c][k]; br[r] -= f * br[c]; bz[r] -= f * bz[c]; } }
    }
    const cp = new Array(n);
    for (let r = n - 1; r >= 0; r--) { let sr = br[r], sz = bz[r]; for (let k = r + 1; k < n; k++) { sr -= a[r][k] * cp[k][0]; sz -= a[r][k] * cp[k][1]; } cp[r] = [sr / a[r][r], sz / a[r][r]]; }
    return [cp, kn];
  }
  function bsEval(cp, kn, u) { const k = bsSpan(kn, cp.length, u), b = bsBasis(kn, k, u); let r = 0, z = 0; for (let j = 0; j < 4; j++) { r += b[j] * cp[k - 3 + j][0]; z += b[j] * cp[k - 3 + j][1]; } return [r, z]; }
  function cadAsphereProfile(s, sd) {
    let best = null;
    for (const m of [16, 32, 64, 128, 256]) {
      const pts = []; for (let k = 0; k <= m; k++) { const r = sd * k / m; pts.push([r, cadSag(s, r, 0)]); }
      const f = bsInterp(pts); if (!f) continue;
      const [cp, kn] = f; let err = 0;
      for (let k = 0; k < m; k++) {
        const rm = sd * (k + 0.5) / m; let lo = 0, hi = 1;
        for (let it = 0; it < 60; it++) { const mid = 0.5 * (lo + hi); if (bsEval(cp, kn, mid)[0] < rm) lo = mid; else hi = mid; }
        const [r, z] = bsEval(cp, kn, 0.5 * (lo + hi)); err = Math.max(err, Math.abs(z - cadSag(s, r, 0)));
      }
      if (!best || err < best[0]) best = [err, cp, kn];
      if (err < 1e-7) break;
    }
    if (!best) throw new Error('surface ' + s.name + ': could not fit its profile');
    return [best[1], best[2]];
  }
  // ── general STEP solids (mirrors cad.rs step_general) ──
  function cadKnotLists(kn) {
    const kv = [], km = [];
    for (const k of kn) { if (kv.length && Math.abs(k - kv[kv.length - 1]) < 1e-15) km[km.length - 1]++; else { kv.push(k); km.push(1); } }
    return [km.join(','), kv.map((k) => cadFmt(k, 12)).join(',')];
  }
  function cadUniformKnots(n) { const k = [0, 0, 0, 0]; for (let j = 1; j < n - 3; j++) k.push((j + 1) / (n - 1)); k.push(1, 1, 1, 1); return k; } // averaged knots for the parameters i/(n−1)
  function cadInterpRows(rows) {
    const n = rows.length ? rows[0].length : 0;
    if (n < 4) throw new Error('too few points for a B-spline');
    const kn = cadUniformKnots(n), a = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) { const u = i / (n - 1), k = bsSpan(kn, n, u), b = bsBasis(kn, k, u); for (let j = 0; j < 4; j++) a[i][k - 3 + j] = b[j]; }
    const perm = Array.from({ length: n }, (_, i) => i);
    for (let c = 0; c < n; c++) {
      let piv = c; for (let r = c; r < n; r++) if (Math.abs(a[r][c]) >= Math.abs(a[piv][c])) piv = r;
      if (Math.abs(a[piv][c]) < 1e-14) throw new Error('singular B-spline interpolation');
      [a[c], a[piv]] = [a[piv], a[c]]; [perm[c], perm[piv]] = [perm[piv], perm[c]];
      for (let r = c + 1; r < n; r++) { const f = a[r][c] / a[c][c]; a[r][c] = f; if (f !== 0) for (let k = c + 1; k < n; k++) a[r][k] -= f * a[c][k]; }
    }
    return rows.map((row) => {
      const y = perm.map((i) => row[i].slice());
      for (let r = 0; r < n; r++) for (let k = 0; k < r; k++) { const t = y[k]; for (let q = 0; q < 3; q++) y[r][q] -= t[q] * a[r][k]; }
      for (let r = n - 1; r >= 0; r--) { for (let k = r + 1; k < n; k++) { const t = y[k]; for (let q = 0; q < 3; q++) y[r][q] -= t[q] * a[r][k]; } for (let q = 0; q < 3; q++) y[r][q] /= a[r][r]; }
      return y;
    });
  }
  function cadInterpGrid(g) {
    const nv = g[0].length, c1 = cadInterpRows(g);
    const cols = []; for (let j = 0; j < nv; j++) cols.push(c1.map((r) => r[j]));
    const c2 = cadInterpRows(cols);
    return g.map((_, i) => { const r = []; for (let j = 0; j < nv; j++) r.push(c2[j][i]); return r; });
  }
  function cadStepW(st) {
    const add = (x) => { st.push(x); return st.length; };
    const pt = (q) => add("CARTESIAN_POINT('',(" + cadFmt(q[0], 6) + ',' + cadFmt(q[1], 6) + ',' + cadFmt(q[2], 6) + '))');
    const dr = (q) => add("DIRECTION('',(" + cadFmt(q[0], 9) + ',' + cadFmt(q[1], 9) + ',' + cadFmt(q[2], 9) + '))');
    const ax = (o, z, x) => { const a = pt(o), b = dr(z), c = dr(x); return add("AXIS2_PLACEMENT_3D('',#" + a + ',#' + b + ',#' + c + ')'); };
    if (!st.fit) st.fit = [];
    const W = { add, pt, dr, ax, fit: st.fit };
    W.curve = (cp, deg) => { const kn = deg === 1 ? [0, 0, 1, 1] : cadUniformKnots(cp.length), ids = cp.map((q) => '#' + pt(q)), [ms, ks] = cadKnotLists(kn); return add("B_SPLINE_CURVE_WITH_KNOTS(''," + deg + ',(' + ids.join(',') + '),.UNSPECIFIED.,.F.,.F.,(' + ms + '),(' + ks + '),.UNSPECIFIED.)'); };
    W.surface = (net, dv) => {
      const rows = net.map((r) => '(' + r.map((q) => '#' + pt(q)).join(',') + ')');
      const [mu, ku] = cadKnotLists(cadUniformKnots(net.length)), [mv, kv] = cadKnotLists(dv === 1 ? [0, 0, 1, 1] : cadUniformKnots(net[0].length));
      return add("B_SPLINE_SURFACE_WITH_KNOTS('',3," + dv + ',(' + rows.join(',') + '),.UNSPECIFIED.,.F.,.F.,.F.,(' + mu + '),(' + mv + '),(' + ku + '),(' + kv + '),.UNSPECIFIED.)');
    };
    W.lineEdge = (va, vb, a, b) => { const d = vsub(b, a), l = norm(d), pa = pt(a), dd = dr([d[0] / l, d[1] / l, d[2] / l]), vc = add("VECTOR('',#" + dd + ',' + cadFmt(l, 6) + ')'), ln = add("LINE('',#" + pa + ',#' + vc + ')'); return add("EDGE_CURVE('',#" + va + ',#' + vb + ',#' + ln + ',.T.)'); };
    W.vertex = (q) => { const i = pt(q); return add("VERTEX_POINT('',#" + i + ')'); };
    W.face = (loops, surf, same) => {
      const b = loops.map((lp, k) => { const oes = lp.map(([e2, f]) => '#' + add("ORIENTED_EDGE('',*,*,#" + e2 + ',' + (f ? '.T.' : '.F.') + ')')), l = add("EDGE_LOOP('',(" + oes.join(',') + '))'); return '#' + add((k === 0 ? 'FACE_OUTER_BOUND' : 'FACE_BOUND') + "('',#" + l + ',.T.)'); });
      return add("ADVANCED_FACE('',(" + b.join(',') + '),#' + surf + ',' + (same ? '.T.' : '.F.') + ')');
    };
    W.plane = (o, n0) => { const l = norm(n0), n = [n0[0] / l, n0[1] / l, n0[2] / l], t = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], x0 = vsub(t, vsc(n, dot(t, n))), lx = norm(x0), a = ax(o, n, [x0[0] / lx, x0[1] / lx, x0[2] / lx]); return add("PLANE('',#" + a + ')'); };
    return W;
  }
  const CAD_FIT_TOL = 1e-5;
  // largest height error (mm, local axis) of the bicubic B-spline through grid (local points) at its cell centers, against f
  function cadGridFitError(grid, f) {
    const net = cadInterpGrid(grid), nu = net.length, nv = net[0].length, ku = cadUniformKnots(nu), kv = cadUniformKnots(nv);
    let worst = 0;
    for (let i = 0; i < nu - 1; i++) for (let j = 0; j < nv - 1; j++) {
      const u = (i + 0.5) / (nu - 1), v = (j + 0.5) / (nv - 1), su = bsSpan(ku, nu, u), sv = bsSpan(kv, nv, v), bu = bsBasis(ku, su, u), bv = bsBasis(kv, sv, v);
      let x = 0, y = 0, z = 0;
      for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) { const w = bu[a] * bv[b], q = net[su - 3 + a][sv - 3 + b]; x += q[0] * w; y += q[1] * w; z += q[2] * w; }
      worst = Math.max(worst, Math.abs(z - f(x, y)));
    }
    return worst;
  }
  const cadFitJson = (f) => f.map(([r, e, g]) => ({ row: r, max_error_nm: e * 1e6, grid: g }));
  function cadNetNormal(net) {
    const i = Math.floor(net.length / 2), j = Math.floor(net[0].length / 2), i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, net.length - 1), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, net[0].length - 1);
    return cross(vsub(net[i1][j], net[i0][j]), vsub(net[i][j1], net[i][j0]));
  }
  const CAD_CROSS = ': the two faces of this element cross inside its outline; STEP needs a solid without self-intersection (export a mesh instead)';
  function cadStepGeneral(st, sys, e) {
    const W = cadStepW(st), sf = sys.surfaces[e.axis];
    const on = (i, x, y) => (i === e.axis ? cadSag(sf, x, y) : cadCapZ(sf, sys.surfaces[i], x, y));
    const front = (x, y) => on(e.front, x, y), back = (x, y) => (e.back !== null ? on(e.back, x, y) : e.zb);
    const g = (q) => cadGlob(sf, q), gz = m3v(sf.rot, [0, 0, 1]), neg = (v) => [-v[0], -v[1], -v[2]];
    const solidName = 'element ' + (e.front + 1), faces = [];
    const finish = () => { const sh = W.add("CLOSED_SHELL('',(" + faces.map((f) => '#' + f).join(',') + '))'); return W.add("MANIFOLD_SOLID_BREP('" + solidName + "',#" + sh + ')'); };
    if (e.outline) {
      const [hx, hy] = e.outline, dims = (m) => (hx >= hy ? [m, Math.max(Math.round(m * hy / hx), 4)] : [Math.max(Math.round(m * hx / hy), 4), m]);
      // the coarsest grid whose B-splines follow both faces to CAD_FIT_TOL
      let m = 32, fitErr;
      for (;;) {
        const [gx, gy] = dims(m); fitErr = 0;
        for (const f of [front, back]) {
          const grid = []; for (let i = 0; i <= gx; i++) { const r = []; for (let j = 0; j <= gy; j++) { const x = -hx + 2 * hx * i / gx, y = -hy + 2 * hy * j / gy; r.push([x, y, f(x, y)]); } grid.push(r); }
          fitErr = Math.max(fitErr, cadGridFitError(grid, f));
        }
        if (fitErr <= CAD_FIT_TOL || m >= 128) break;
        m *= 2;
      }
      const [gx, gy] = dims(m);
      const xy = (i, j) => [-hx + 2 * hx * i / gx, -hy + 2 * hy * j / gy];
      const zf = [], zb = []; let sum = 0;
      for (let i = 0; i <= gx; i++) { zf.push([]); zb.push([]); for (let j = 0; j <= gy; j++) { const [x, y] = xy(i, j); zf[i].push(front(x, y)); zb[i].push(back(x, y)); sum += zb[i][j] - zf[i][j]; } }
      const up = sum >= 0, sc = Math.max(hx, hy), tol = 1e-7 * Math.max(sc, 1);
      for (let i = 0; i <= gx; i++) for (let j = 0; j <= gy; j++) { const f = zf[i][j], bb = zb[i][j]; if (up ? bb - f < -tol : f - bb < -tol) throw new Error('row ' + (e.front + 1) + CAD_CROSS); }
      const planar = (z) => {
        const c = z[0][0], b = (z[gx][0] - c) / (2 * hx), d = (z[0][gy] - c) / (2 * hy), pl = (x, y) => c + b * (x + hx) + d * (y + hy);
        for (let i = 0; i <= gx; i++) for (let j = 0; j <= gy; j++) { const [x, y] = xy(i, j); if (Math.abs(z[i][j] - pl(x, y)) > 1e-9 * Math.max(sc, 1)) return null; }
        return [c, b, d];
      };
      const pls = [planar(zf), planar(zb)], zs = [zf, zb];
      const nets = [0, 1].map((k) => { if (pls[k]) return null; const grid = []; for (let i = 0; i <= gx; i++) { const r = []; for (let j = 0; j <= gy; j++) { const [x, y] = xy(i, j); r.push(g([x, y, zs[k][i][j]])); } grid.push(r); } return cadInterpGrid(grid); });
      if (nets.some((x) => x)) W.fit.push([e.front, fitErr, m]);
      const ci = [[0, 0], [gx, 0], [gx, gy], [0, gy]];
      const cpt = (k, c) => { const [i, j] = ci[c], [x, y] = xy(i, j); return g([x, y, zs[k][i][j]]); };
      const vf = [], vb = [], merged = [];
      for (let c = 0; c < 4; c++) { vf.push(W.vertex(cpt(0, c))); const [i, j] = ci[c]; merged.push(Math.abs(zb[i][j] - zf[i][j]) <= tol); vb.push(merged[c] ? vf[c] : W.vertex(cpt(1, c))); }
      const side = (c) => { const o = []; if (c === 0) for (let i = 0; i <= gx; i++) o.push([i, 0]); else if (c === 1) for (let j = 0; j <= gy; j++) o.push([gx, j]); else if (c === 2) for (let i = gx; i >= 0; i--) o.push([i, gy]); else for (let j = gy; j >= 0; j--) o.push([0, j]); return o; };
      const edge = (k, c, va, vb2) => { if (!nets[k]) return W.lineEdge(va, vb2, cpt(k, c), cpt(k, (c + 1) % 4)); const cv = W.curve(side(c).map(([i, j]) => nets[k][i][j]), 3); return W.add("EDGE_CURVE('',#" + va + ',#' + vb2 + ',#' + cv + ',.T.)'); };
      const ef = [], eb = [], wall = [true, true, true, true];
      for (let c = 0; c < 4; c++) {
        ef.push(edge(0, c, vf[c], vf[(c + 1) % 4]));
        const gone = merged[c] && merged[(c + 1) % 4] && side(c).every(([i, j]) => Math.abs(zb[i][j] - zf[i][j]) <= tol);
        if (gone) { wall[c] = false; eb.push(ef[c]); } else eb.push(edge(1, c, vb[c], vb[(c + 1) % 4]));
      }
      const vert = [null, null, null, null];
      for (let c = 0; c < 4; c++) if (!merged[c]) vert[c] = W.lineEdge(vf[c], vb[c], cpt(0, c), cpt(1, c));
      for (let k = 0; k < 2; k++) {
        const es = k === 0 ? ef : eb, outUp = (k === 1) === up;
        const lp = outUp ? [0, 1, 2, 3].map((c) => [es[c], true]) : [3, 2, 1, 0].map((c) => [es[c], false]);
        const outward = outUp ? gz : neg(gz);
        let surf, same;
        if (nets[k]) { surf = W.surface(nets[k], 3); same = dot(cadNetNormal(nets[k]), outward) > 0; }
        else { const [, b, d] = pls[k]; let n = m3v(sf.rot, [-b, -d, 1]); if (!(dot(n, outward) > 0)) n = neg(n); surf = W.plane(cpt(k, 0), n); same = true; }
        faces.push(W.face([lp], surf, same));
      }
      const wn = [[0, -1, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0]];
      for (let c = 0; c < 4; c++) {
        if (!wall[c]) continue;
        const d = (c + 1) % 4; let lp = [[ef[c], true]];
        if (vert[d] !== null) lp.push([vert[d], true]);
        lp.push([eb[c], false]);
        if (vert[c] !== null) lp.push([vert[c], false]);
        if (!up) lp = lp.reverse().map(([e2, f]) => [e2, !f]);
        const pl = W.plane(cpt(0, c), m3v(sf.rot, wn[c]));
        faces.push(W.face([lp], pl, true));
      }
      return finish();
    }
    const na = 128, c1 = 0.9987954562051724, s1 = 0.049067674327418015, cs = [[1, 0]];
    for (let a = 1; a < na; a++) { const [c, sn] = cs[a - 1]; cs.push([c * c1 - sn * s1, sn * c1 + c * s1]); }
    const cosa = (a) => cs[a % na][0], sina = (a) => cs[a % na][1];
    const capGrid = (zfn, sd, nr) => {
      const z0 = zfn(0, 0), grid = [];
      for (let a = 0; a <= na; a++) { const c = cosa(a), s2 = sina(a), r0 = []; for (let k = 0; k <= nr; k++) { const r = sd * k / nr; r0.push(k === 0 ? [0, 0, z0] : [r * c, r * s2, zfn(r * c, r * s2)]); } grid.push(r0); }
      return grid;
    };
    const sdb = e.back !== null ? e.sdB : e.rmax;
    // the coarsest radial grid whose B-splines follow both caps to CAD_FIT_TOL
    let nr = 24, nf, nb, fitErr;
    for (;;) {
      const gf = capGrid(front, e.sdF, nr), gb = capGrid(back, sdb, nr);
      fitErr = Math.max(cadGridFitError(gf, front), cadGridFitError(gb, back));
      if (fitErr <= CAD_FIT_TOL || nr >= 96) { nf = cadInterpGrid(gf); nb = cadInterpGrid(gb); break; }
      nr *= 2;
    }
    const up = nb[0][0][2] >= nf[0][0][2], tol = 1e-7 * Math.max(e.rmax, 1);
    for (let a = 0; a < na; a++) for (let k = 0; k <= 16; k++) {
      const r = e.rmax * k / 16, rf = Math.min(r, e.sdF), rb = Math.min(r, sdb), d = back(rb * cosa(a), rb * sina(a)) - front(rf * cosa(a), rf * sina(a));
      if ((up && d < -tol) || (!up && d > tol)) throw new Error('row ' + (e.front + 1) + CAD_CROSS);
    }
    const gnet = (net) => net.map((r) => r.map(g));
    // a flat cap (a plane face, tilted or not): its local unit normal
    const flatCap = (net) => {
      const c = net[0][0], n0 = cross(vsub(net[0][nr], c), vsub(net[Math.floor(na / 4)][nr], c)), l = Math.sqrt(dot(n0, n0));
      if (l === 0) return null;
      const n = [n0[0] / l, n0[1] / l, n0[2] / l];
      for (const r of net) for (const q of r) if (Math.abs(dot(n, vsub(q, c))) > tol) return null;
      return n;
    };
    const sideOf = (net, sd, outUp) => {
      const outward = outUp ? gz : neg(gz), rim = net.map((r) => r[nr]);
      const v = W.vertex(g(rim[0])), cv = W.curve(rim.map(g), 3), ed = W.add("EDGE_CURVE('',#" + v + ',#' + v + ',#' + cv + ',.T.)');
      const fc = flatCap(net);
      if (fc) { let ng = m3v(sf.rot, fc); if (dot(ng, outward) < 0) ng = [-ng[0], -ng[1], -ng[2]]; faces.push(W.face([[[ed, outUp]]], W.plane(g(net[0][0]), ng), true)); }
      else { const gn = gnet(net), surf = W.surface(gn, 3); faces.push(W.face([[[ed, outUp]]], surf, dot(cadNetNormal(gn), outward) > 0)); }
      if (e.rmax > sd + 1e-9) {
        const s = e.rmax / sd, outer = rim.map((q) => [q[0] * s, q[1] * s, q[2]]);
        const vo = W.vertex(g(outer[0])), co = W.curve(outer.map(g), 3), eo = W.add("EDGE_CURVE('',#" + vo + ',#' + vo + ',#' + co + ',.T.)');
        const ruled = rim.map((q, i) => [g(q), g(outer[i])]), sr = W.surface(ruled, 1);
        const same = dot(cross(vsub(ruled[Math.floor(na / 4)][0], ruled[0][0]), vsub(ruled[0][1], ruled[0][0])), outward) > 0;
        faces.push(W.face([[[eo, outUp]], [[ed, !outUp]]], sr, same));
        return [eo, vo];
      }
      return [ed, v];
    };
    if (!flatCap(nf) || !flatCap(nb)) W.fit.push([e.front, fitErr, nr]);
    const fr = sideOf(nf, e.sdF, !up), br = sideOf(nb, sdb, up);
    const [bot, top] = up ? [fr, br] : [br, fr];
    const zr = (net) => net[0][nr][2], [zbot, ztop] = up ? [zr(nf), zr(nb)] : [zr(nb), zr(nf)];
    const seam = W.lineEdge(bot[1], top[1], g([e.rmax, 0, zbot]), g([e.rmax, 0, ztop]));
    const ac = W.ax(sf.origin, gz, m3v(sf.rot, [1, 0, 0])), cyl = W.add("CYLINDRICAL_SURFACE('',#" + ac + ',' + cadFmt(e.rmax, 6) + ')');
    faces.push(W.face([[[bot[0], true], [seam, true], [top[0], false], [seam, false]]], cyl, true));
    return finish();
  }
  function cadStepElement(st, p, sys, e) { if (e.poly.length) return cadStepPoly(st, sys, e); const id = cadStepSolid(st, p, sys, e); return id !== null ? id : cadStepGeneral(st, sys, e); }
  function cadStepSolid(st, p, sys, e) {
    if (e.outline || e.axis !== e.front) return null;
    const sf = sys.surfaces[e.front], zx = m3v(sf.rot, [0, 0, 1]), xx = m3v(sf.rot, [1, 0, 0]);
    const add = (x) => { st.push(x); return st.length; };
    const pt = (q) => add("CARTESIAN_POINT('',(" + cadFmt(q[0], 6) + ',' + cadFmt(q[1], 6) + ',' + cadFmt(q[2], 6) + '))');
    const dr = (q) => add("DIRECTION('',(" + cadFmt(q[0], 9) + ',' + cadFmt(q[1], 9) + ',' + cadFmt(q[2], 9) + '))');
    const ax = (o, z, x) => { const a = pt(o), b = dr(z), c = dr(x); return add("AXIS2_PLACEMENT_3D('',#" + a + ',#' + b + ',#' + c + ')'); };
    // a cap is flat (null), a sphere (radius) or a rotationally symmetric asphere ({rev: row}) swept from its profile
    const simple = (i) => {
      const r = p.rows[i], kind = r.kind || 'standard';
      if (r.crystal || (kind !== 'standard' && kind !== 'qcon')) return null;
      const plain = kind === 'standard' && (r.asphere || []).every((a) => a === 0) && !(r.conic || 0);
      return [plain ? cadR(p, i) : { rev: i }];
    };
    const s1 = simple(e.front); if (!s1) return null;
    const r1 = s1[0]; let r2 = null, tb;
    if (e.back !== null) {
      const sb = sys.surfaces[e.back], s2 = simple(e.back);
      if (!s2) return null;
      r2 = s2[0];
      const rel = m3mul(sf.rotT, sb.rot), off = m3v(sf.rotT, vsub(sb.origin, sf.origin));
      let mx = 0; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) mx = Math.max(mx, Math.abs(rel[a][b] - (a === b ? 1 : 0)));
      if (mx > 1e-9 || Math.abs(off[0]) > 1e-9 || Math.abs(off[1]) > 1e-9) return null;
      tb = off[2];
    } else tb = e.zb;
    const up = tb > 0, gp = (z, r) => vadd(vadd(sf.origin, vsc(zx, z)), vsc(xx, r));
    const sagR = (rad, r, v) => { if (rad !== null && typeof rad === 'object') return v + cadSag(sys.surfaces[rad.rev], r, 0); if (rad === null) return v; const c = 1 / rad, q = 1 - c * c * r * r; if (q < 0) throw new Error('a clear aperture is larger than its sphere'); return v + c * r * r / (1 + Math.sqrt(q)); };
    const z1 = sagR(r1, e.sdF, 0), z2 = sagR(r2, e.sdB, tb);
    if ((up ? z2 - z1 : z1 - z2) <= 0) throw new Error('row ' + (e.front + 1) + ': the two faces of this element meet before its edge (edge thickness ' + cadFmt(up ? z2 - z1 : z1 - z2, 3) + ' mm); add center thickness or reduce the clear apertures');
    const tf = (b) => (b ? '.T.' : '.F.');
    const circle = (z, r) => { const a = ax(vadd(sf.origin, vsc(zx, z)), zx, xx), c = add("CIRCLE('',#" + a + ',' + cadFmt(r, 6) + ')'), pv = pt(gp(z, r)), v = add("VERTEX_POINT('',#" + pv + ')'), ec = add("EDGE_CURVE('',#" + v + ',#' + v + ',#' + c + ',.T.)'); return [ec, v]; };
    const faces = [];
    // a surface of revolution is bounded by its rim circle and the profile curve as a seam, apex to rim, both ways
    const cap = (rad, z0, sd, ed, vr, outUp) => {
      let surf, same, seam = null;
      if (rad !== null && typeof rad === 'object') {
        const [cp, kn] = cadAsphereProfile(sys.surfaces[rad.rev], sd);
        const ids = cp.map(([r, z]) => '#' + pt(gp(z0 + z, r)));
        const kv = [], km = [];
        for (const k of kn) { if (kv.length && Math.abs(k - kv[kv.length - 1]) < 1e-15) km[km.length - 1]++; else { kv.push(k); km.push(1); } }
        const cv = add("B_SPLINE_CURVE_WITH_KNOTS('',3,(" + ids.join(',') + '),.UNSPECIFIED.,.F.,.F.,(' + km.join(',') + '),(' + kv.map((k) => cadFmt(k, 12)).join(',') + '),.UNSPECIFIED.)');
        const va = add("VERTEX_POINT('',#" + pt(gp(z0 + cp[0][1], cp[0][0])) + ')');
        seam = add("EDGE_CURVE('',#" + va + ',#' + vr + ',#' + cv + ',.T.)');
        const o = pt(vadd(sf.origin, vsc(zx, z0))), d = dr(zx), a1 = add("AXIS1_PLACEMENT('',#" + o + ',#' + d + ')');
        // swept about +axis from the vertex outward, the surface normal (∂/∂angle × ∂/∂curve) points along −axis
        surf = add("SURFACE_OF_REVOLUTION('',#" + cv + ',#' + a1 + ')'); same = !outUp;
      } else if (rad === null) { const a = ax(vadd(sf.origin, vsc(zx, z0)), outUp ? zx : vsc(zx, -1), xx); surf = add("PLANE('',#" + a + ')'); same = true; }
      else { const a = ax(vadd(sf.origin, vsc(zx, z0 + rad)), zx, xx); surf = add("SPHERICAL_SURFACE('',#" + a + ',' + cadFmt(Math.abs(rad), 6) + ')'); same = (rad < 0) === outUp; }
      const oe = add("ORIENTED_EDGE('',*,*,#" + ed + ',' + tf(outUp) + ')');
      let lp;
      if (seam !== null) { const s1 = add("ORIENTED_EDGE('',*,*,#" + seam + ',.T.)'), s2 = add("ORIENTED_EDGE('',*,*,#" + seam + ',.F.)'); lp = add("EDGE_LOOP('',(#" + s1 + ',#' + oe + ',#' + s2 + '))'); }
      else lp = add("EDGE_LOOP('',(#" + oe + '))');
      const fb = add("FACE_OUTER_BOUND('',#" + lp + ',.T.)');
      return add("ADVANCED_FACE('',(#" + fb + '),#' + surf + ',' + tf(same) + ')');
    };
    const annulus = (z, outer, inner, outUp) => {
      const o1 = add("ORIENTED_EDGE('',*,*,#" + outer + ',' + tf(outUp) + ')'), l1 = add("EDGE_LOOP('',(#" + o1 + '))'), b1 = add("FACE_OUTER_BOUND('',#" + l1 + ',.T.)');
      const o2 = add("ORIENTED_EDGE('',*,*,#" + inner + ',' + tf(!outUp) + ')'), l2 = add("EDGE_LOOP('',(#" + o2 + '))'), b2 = add("FACE_BOUND('',#" + l2 + ',.T.)');
      const a = ax(vadd(sf.origin, vsc(zx, z)), outUp ? zx : vsc(zx, -1), xx), pl = add("PLANE('',#" + a + ')');
      return add("ADVANCED_FACE('',(#" + b1 + ',#' + b2 + '),#' + pl + ',.T.)');
    };
    const [ef, vf] = circle(z1, e.sdF), frontOut = !up;
    let frontRim, backRim;
    if (e.rmax > e.sdF + 1e-9) { const [eo, vo] = circle(z1, e.rmax); faces.push(cap(r1, 0, e.sdF, ef, vf, frontOut)); faces.push(annulus(z1, eo, ef, frontOut)); frontRim = [eo, vo, z1]; }
    else { faces.push(cap(r1, 0, e.sdF, ef, vf, frontOut)); frontRim = [ef, vf, z1]; }
    if (e.back !== null) {
      const [eb, vb] = circle(z2, e.sdB);
      if (e.rmax > e.sdB + 1e-9) { const [eo, vo] = circle(z2, e.rmax); faces.push(cap(r2, tb, e.sdB, eb, vb, up)); faces.push(annulus(z2, eo, eb, up)); backRim = [eo, vo, z2]; }
      else { faces.push(cap(r2, tb, e.sdB, eb, vb, up)); backRim = [eb, vb, z2]; }
    } else { const [eb, vb] = circle(e.zb, e.rmax); faces.push(cap(null, e.zb, e.rmax, eb, vb, up)); backRim = [eb, vb, e.zb]; }
    const [bot, top] = up ? [frontRim, backRim] : [backRim, frontRim];
    const pb = pt(gp(bot[2], e.rmax)), dz = dr(zx), vec = add("VECTOR('',#" + dz + ',' + cadFmt(top[2] - bot[2], 6) + ')'), ln = add("LINE('',#" + pb + ',#' + vec + ')');
    const seam = add("EDGE_CURVE('',#" + bot[1] + ',#' + top[1] + ',#' + ln + ',.T.)');
    const o1 = add("ORIENTED_EDGE('',*,*,#" + bot[0] + ',.T.)'), o2 = add("ORIENTED_EDGE('',*,*,#" + seam + ',.T.)'), o3 = add("ORIENTED_EDGE('',*,*,#" + top[0] + ',.F.)'), o4 = add("ORIENTED_EDGE('',*,*,#" + seam + ',.F.)');
    const lp = add("EDGE_LOOP('',(#" + o1 + ',#' + o2 + ',#' + o3 + ',#' + o4 + '))'), fb = add("FACE_OUTER_BOUND('',#" + lp + ',.T.)');
    const ac = ax(vadd(sf.origin, vsc(zx, bot[2])), zx, xx), cyl = add("CYLINDRICAL_SURFACE('',#" + ac + ',' + cadFmt(e.rmax, 6) + ')');
    faces.push(add("ADVANCED_FACE('',(#" + fb + '),#' + cyl + ',.T.)'));
    const sh = add("CLOSED_SHELL('',(" + faces.map((f) => '#' + f).join(',') + '))');
    return add("MANIFOLD_SOLID_BREP('element " + (e.front + 1) + "',#" + sh + ')');
  }
  // a STEP string: quoted, apostrophes doubled, outside printable ASCII as \X2\ hex (ISO 10303-21)
  function cadStepStr(t) {
    let o = "'";
    for (const ch of String(t)) {
      const c = ch.codePointAt(0);
      if (ch === "'") o += "''"; else if (ch === '\\') o += '\\\\'; else if (c >= 32 && c <= 126) o += ch;
      else { let h = ''; for (let i = 0; i < ch.length; i++) h += ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0'); o += '\\X2\\' + h + '\\X0\\'; }
    }
    return o + "'";
  }
  function cadElName(p, e, k) {
    const rn = (i) => String(p.rows[i].name || '').trim();
    if (e.back !== null && (rn(e.front) || rn(e.back))) return rn(e.front) + ' / ' + rn(e.back);
    if (e.back === null && rn(e.front)) return rn(e.front);
    return (e.mirror ? 'Mirror' : 'Element') + ' ' + (k + 1);
  }
  function cadStep(p, sys, els, name, summaries) {
    const nm = name.split("'").join(''), st = [];
    st.push("APPLICATION_CONTEXT('core data for automotive mechanical design processes')", "APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#1)", "PRODUCT_CONTEXT('',#1,'mechanical')",
      "PRODUCT_DEFINITION_CONTEXT('part definition',#1,'design')", "PRODUCT('" + nm + "','" + nm + "','',(#3))", "PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#5))", "PRODUCT_DEFINITION_FORMATION('','',#5)",
      "PRODUCT_DEFINITION('design','',#7,#4)", "PRODUCT_DEFINITION_SHAPE('','',#8)", '(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))', '(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))',
      '(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())', "UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),#10,'distance_accuracy_value','confusion accuracy')",
      "(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#13))GLOBAL_UNIT_ASSIGNED_CONTEXT((#10,#11,#12))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))");
    const add = (x) => { st.push(x); return st.length; };
    const a = add("CARTESIAN_POINT('',(0.000000,0.000000,0.000000))"), b = add("DIRECTION('',(0.000000000,0.000000000,1.000000000))"), c = add("DIRECTION('',(1.000000000,0.000000000,0.000000000))");
    const origin = add("AXIS2_PLACEMENT_3D('',#" + a + ',#' + b + ',#' + c + ')');
    const top = add("SHAPE_REPRESENTATION('" + nm + "',(#" + origin + '),#14)');
    add('SHAPE_DEFINITION_REPRESENTATION(#9,#' + top + ')');
    els.forEach((e, k) => {
      const sid = cadStepElement(st, p, sys, e), pn = cadStepStr(cadElName(p, e, k));
      const pr = add('PRODUCT(' + pn + ',' + pn + ",'',(#3))");
      add("PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#" + pr + '))');
      const pf = add("PRODUCT_DEFINITION_FORMATION('','',#" + pr + ')'), pd = add("PRODUCT_DEFINITION('design','',#" + pf + ',#4)'), ps = add("PRODUCT_DEFINITION_SHAPE('','',#" + pd + ')');
      const a2 = add("CARTESIAN_POINT('',(0.000000,0.000000,0.000000))"), b2 = add("DIRECTION('',(0.000000000,0.000000000,1.000000000))"), c2 = add("DIRECTION('',(1.000000000,0.000000000,0.000000000))");
      const pa = add("AXIS2_PLACEMENT_3D('',#" + a2 + ',#' + b2 + ',#' + c2 + ')');
      const rp = add('ADVANCED_BREP_SHAPE_REPRESENTATION(' + pn + ',(#' + pa + ',#' + sid + '),#14)');
      add('SHAPE_DEFINITION_REPRESENTATION(#' + ps + ',#' + rp + ')');
      const nu = add("NEXT_ASSEMBLY_USAGE_OCCURRENCE('" + (k + 1) + "'," + pn + ",'',#8,#" + pd + ',$)'), ns = add("PRODUCT_DEFINITION_SHAPE('','',#" + nu + ')');
      const it = add("ITEM_DEFINED_TRANSFORMATION('','',#" + pa + ',#' + origin + ')');
      const rr = add("(REPRESENTATION_RELATIONSHIP('','',#" + rp + ',#' + top + ')REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#' + it + ')SHAPE_REPRESENTATION_RELATIONSHIP())');
      add('CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#' + rr + ',#' + ns + ')');
      const m = summaries && summaries[k] ? summaries[k].material : null;
      if (typeof m === 'string' && m) add('MATERIAL_DESIGNATION(' + cadStepStr(m) + ',(#' + pd + '))');
    });
    let s = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('Polartrace optical elements'),'2;1');\n";
    s += "FILE_NAME('" + nm + ".step','',('Polartrace'),(''),'Polartrace','Polartrace','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n";
    s += st.map((l, i) => '#' + (i + 1) + '=' + l + ';\n').join('');
    return [s + 'ENDSEC;\nEND-ISO-10303-21;\n', st.fit || []];
  }
  const cadEsc = (s) => String(s).split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;');
  function cadSvg(p, sys, e, d, req) {
    const sf = sys.surfaces[e.front], tl = req.tolerances || {}, g = (k, dv) => (typeof tl[k] === 'number' ? tl[k] : dv), F = cadFmt;
    const tCt = g('thickness_mm', 0.05), tDia = g('diameter_mm', 0.05), tRad = g('radius_frac', 0.002), tCen = g('centring_arcmin', 3), fPow = g('form_power', 3), fIrr = g('form_irregularity', 1);
    const stress = g('stress_nm_per_cm', 10), digs = typeof tl.imperfections === 'string' ? tl.imperfections : '5/ 3×0.16';
    const m = 40, front = [], back = [];
    for (let i = 0; i <= m; i++) { const y = -e.sdF + 2 * e.sdF * i / m; front.push([cadSag(sf, 0, y), y]); }
    if (e.back !== null) { const sb = sys.surfaces[e.back]; for (let i = 0; i <= m; i++) { const y = -e.sdB + 2 * e.sdB * i / m, q = cadLoc(sf, cadGlob(sb, [0, y, cadSag(sb, 0, y)])); back.push([q[2], q[1]]); } }
    else { back.push([e.zb, -e.rmax]); back.push([e.zb, e.rmax]); }
    const zf0 = front[0][0], zf1 = front[m][0], zb0 = back[0][0], zb1 = back[back.length - 1][0];
    const poly = [[zf0, -e.rmax]].concat(front, [[zf1, e.rmax], [zb1, e.rmax]], back.slice().reverse(), [[zb0, -e.rmax]]);
    let zlo = Infinity, zhi = -Infinity; for (const [z] of poly) { zlo = Math.min(zlo, z); zhi = Math.max(zhi, z); }
    const aw = 380, ah = 330, raw = Math.min(aw / Math.max(zhi - zlo, 1e-6), ah / (2 * e.rmax));
    const steps = [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01], scale = steps.find((x) => x <= raw) || 0.01;
    const cx = 270 - scale * (zlo + zhi) / 2, cy = 285, px = (z) => cx + scale * z, py = (y) => cy - scale * y;
    let s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 594" width="840" height="594" font-family="Helvetica, Arial, sans-serif" font-size="11">\n';
    s += '<defs><pattern id="h" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#9aa4b2" stroke-width="0.8"/></pattern>';
    s += '<marker id="a" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L10,5 L0,9 z" fill="#222"/></marker></defs>\n';
    s += '<rect x="10" y="10" width="820" height="574" fill="#fff" stroke="#222" stroke-width="1.2"/>\n';
    s += '<text x="30" y="40" font-size="16" font-weight="bold">' + (e.mirror ? 'Mirror' : 'Lens') + ' ' + (e.front + 1) + ' — ' + cadEsc(d.material) + '</text>\n';
    s += '<text x="30" y="58" fill="#555">' + cadEsc(p.name || '') + ' · scale ' + F(scale / 3.7795, 2) + ':1 · dimensions in mm</text>\n';
    s += '<polygon points="' + poly.map(([z, y]) => F(px(z), 2) + ',' + F(py(y), 2)).join(' ') + '" fill="url(#h)" stroke="#222" stroke-width="1.4"/>\n';
    s += '<line x1="' + F(px(zlo) - 25, 2) + '" y1="' + F(cy, 2) + '" x2="' + F(px(zhi) + 25, 2) + '" y2="' + F(cy, 2) + '" stroke="#c33" stroke-width="0.8" stroke-dasharray="12 3 2 3"/>\n';
    const yd = py(-e.rmax) + 28, za = front[m / 2][0], zb_ = e.back !== null ? back[m / 2][0] : e.zb;
    const dimH = (x1, x2, y, txt) => {
      s += '<line x1="' + F(x1, 2) + '" y1="' + F(y, 2) + '" x2="' + F(x2, 2) + '" y2="' + F(y, 2) + '" stroke="#222" stroke-width="0.8" marker-start="url(#a)" marker-end="url(#a)"/>\n';
      s += '<text x="' + F((x1 + x2) / 2, 2) + '" y="' + F(y - 5, 2) + '" text-anchor="middle">' + txt + '</text>\n';
    };
    for (const z of [za, zb_]) s += '<line x1="' + F(px(z), 2) + '" y1="' + F(cy, 2) + '" x2="' + F(px(z), 2) + '" y2="' + F(yd + 4, 2) + '" stroke="#888" stroke-width="0.6"/>\n';
    dimH(px(Math.min(za, zb_)), px(Math.max(za, zb_)), yd, F(d.center_thickness, 3) + ' ± ' + F(tCt, 3));
    const ye = py(e.rmax) - 18, ea = zf1, eb = zb1;
    for (const z of [ea, eb]) s += '<line x1="' + F(px(z), 2) + '" y1="' + F(py(e.rmax), 2) + '" x2="' + F(px(z), 2) + '" y2="' + F(ye - 4, 2) + '" stroke="#888" stroke-width="0.6"/>\n';
    dimH(px(Math.min(ea, eb)), px(Math.max(ea, eb)), ye, F(d.edge_thickness, 3) + ' (edge)');
    const xd = px(zhi) + 45;
    s += '<line x1="' + F(xd, 2) + '" y1="' + F(py(e.rmax), 2) + '" x2="' + F(xd, 2) + '" y2="' + F(py(-e.rmax), 2) + '" stroke="#222" stroke-width="0.8" marker-start="url(#a)" marker-end="url(#a)"/>\n';
    for (const y of [e.rmax, -e.rmax]) s += '<line x1="' + F(px(Math.max(zb1, zf1)), 2) + '" y1="' + F(py(y), 2) + '" x2="' + F(xd + 4, 2) + '" y2="' + F(py(y), 2) + '" stroke="#888" stroke-width="0.6"/>\n';
    s += '<text x="' + F(xd - 6, 2) + '" y="' + F(cy, 2) + '" transform="rotate(-90 ' + F(xd - 6, 2) + ' ' + F(cy, 2) + ')" text-anchor="middle">⌀ ' + F(2 * e.rmax, 3) + ' −' + F(tDia, 3) + '</text>\n';
    let y = 90;
    const row = (k, v, bold) => { s += '<text x="540" y="' + F(y, 2) + '" fill="#555">' + k + '</text><text x="650" y="' + F(y, 2) + '"' + (bold ? ' font-weight="bold"' : '') + '>' + v + '</text>\n'; y += 17; };
    const rad = (r) => (r !== null && r !== undefined ? 'R ' + F(r, 3) + ' ± ' + F(Math.abs(r) * tRad, 3) : 'flat (∞)');
    const surfTxt = (i) => {
      const r = p.rows[i]; let t = '';
      if ((r.kind || 'standard') !== 'standard') t += ' · ' + r.kind;
      else if ((r.conic || 0) !== 0 || (r.asphere || []).length) t += ' · asphere k ' + F(r.conic || 0, 4);
      return t;
    };
    const coat = (i) => {
      const r = p.rows[i];
      if (!(r.coating && r.coating.items && flatten(r.coating.items).length > 0)) return null;
      const ch = Array.from(r.coating.name || ''), nm = ch.slice(0, 30).join('');
      return cadEsc(ch.length > 30 ? nm + '…' : nm);
    };
    const ca = (sd) => F(2 * sd, 3);
    s += '<line x1="525" y1="70" x2="525" y2="570" stroke="#ccc"/>\n';
    row('Material', cadEsc(d.material), true);
    row('Surface 1', rad(d.radius_front) + surfTxt(e.front), false);
    row('  clear aperture', '⌀ ' + ca(e.sdF), false);
    if (coat(e.front) !== null) row('  coating', coat(e.front), false);
    if (e.back !== null) { row('Surface 2', rad(d.radius_back) + surfTxt(e.back), false); row('  clear aperture', '⌀ ' + ca(e.sdB), false); if (coat(e.back) !== null) row('  coating', coat(e.back), false); }
    else row('Back', 'flat, fine ground', false);
    row('Center thickness', F(d.center_thickness, 3) + ' ± ' + F(tCt, 3), false);
    row('Edge thickness', F(d.edge_thickness, 3), false);
    row('Diameter', F(2 * e.rmax, 3) + ' +0/−' + F(tDia, 3), false);
    row('Sag 1 / 2', F(d.sag_front, 4) + ' / ' + F(d.sag_back - (e.back !== null ? 0 : e.zb), 4), false);
    row('Volume', F(d.volume_mm3, 1) + ' mm³', false);
    y += 8;
    row('ISO 10110', '', true);
    row('  0/ stress birefr.', F(stress, 0) + ' nm/cm', false);
    row('  3/ form (both)', '3/ ' + F(fPow, 0) + '(' + F(fIrr, 0) + ')', false);
    row('  4/ centering', '4/ ' + F(tCen, 1) + '′', false);
    row('  5/ imperfections', cadEsc(digs), false);
    s += '<text x="30" y="572" fill="#888" font-size="9">Polartrace · form tolerances in fringes at 546.07 nm · design wavelength ' + F(typeof req.wl === 'number' ? req.wl : 0.55, 4) + ' µm · ISO 10110 codes as given in the request</text>\n';
    return s + '</svg>\n';
  }
  function cadPresc(req) { if (!req.prescription || !Array.isArray(req.prescription.rows)) throw new Error('bad request: missing prescription'); return req.prescription; }
  function drawingCmd(req) {
    const p = cadPresc(req), wl = typeof req.wl === 'number' ? req.wl : 0.55, sys = buildSystem(p), els = cadElements(p, sys, wl, req);
    const k = Number.isInteger(req.element) && req.element >= 0 ? req.element : 0;
    if (k >= els.length) throw new Error('there are ' + els.length + ' elements; element ' + (k + 1) + ' does not exist');
    const all = els.map((e) => cadSummary(p, sys, e, req, 256, 64));
    return { element: k, elements: all, svg: cadSvg(p, sys, els[k], all[k], req) };
  }
  function cadExportCmd(req) {
    const p = cadPresc(req), wl = typeof req.wl === 'number' ? req.wl : 0.55, sys = buildSystem(p);
    const extra = (Array.isArray(req.bodies) && req.bodies.length > 0) || (Array.isArray(req.rays) && req.rays.length > 0);
    let els;
    // with rows: [] only the bodies and rays are wanted: the optical elements need not be valid
    try { els = cadElements(p, sys, wl, req); } catch (e) { if ((e.message === CAD_NO_ELEMENTS || (Array.isArray(req.rows) && !req.rows.length)) && extra) els = []; else throw e; }
    if (Array.isArray(req.elements)) { const want = req.elements.filter((x) => Number.isInteger(x) && x >= 0); els = els.filter((_, i) => want.includes(i)); if (!els.length && !extra) throw new Error('none of the requested elements exist'); }
    if (Array.isArray(req.rows)) { const keep = req.rows.filter((x) => Number.isInteger(x) && x >= 0); els = els.filter((e) => keep.includes(e.front)); }
    if (Array.isArray(req.skip_rows)) { const skip = req.skip_rows.filter((x) => Number.isInteger(x) && x >= 0); els = els.filter((e) => !skip.includes(e.front)); }
    let name = Array.from(p.name || '').map((ch) => (/^[A-Za-z0-9_-]$/.test(ch) ? ch : '_')).join('');
    if (!name) name = 'polartrace';
    const format = typeof req.format === 'string' ? req.format : 'step';
    const q = { draft: [32, 6], normal: [96, 24], fine: [256, 64] }[req.quality] || [64, 16];
    let na = Math.min(Math.max(Number.isInteger(req.segments) ? req.segments : q[0], 8), 720), nr = Math.min(Math.max(Number.isInteger(req.rings) ? req.rings : q[1], 1), 200);
    if (typeof req.chord_tolerance === 'number' && req.chord_tolerance > 0 && Number.isFinite(req.chord_tolerance)) {
      let rr = 1; for (const e of els) rr = Math.max(rr, e.rmax);
      const a = Math.acos(Math.min(Math.max(1 - req.chord_tolerance / rr, -1), 1));
      na = Math.min(Math.max(a > 0 ? Math.ceil(Math.PI / a) : 720, 8), 720); nr = Math.min(Math.max(Math.floor(na / 4), 2), 200);
    }
    const warnings = [];
    let bodyInfo = [];
    const summaries = els.map((e) => cadSummary(p, sys, e, req, na, nr));
    for (const e of els) if (e.chamfer > 0 && !e.poly.length) warnings.push('row ' + (e.front + 1) + ': the engine cuts chamfers on flat-faced prisms only; this part is written without one');
    let text = null, data = null, ext, mime, splineFit = null;
    if (format === 'step') {
      if (extra || req.stop_plate === true || req.detector === true) warnings.push('STEP holds the optical elements only; rays, plates and other bodies are written to the mesh formats (stl, stl_binary, obj, 3mf)');
      if (!els.length) throw new Error(CAD_NO_ELEMENTS);
      if (req.step_fragment === true) { const st = [], ids = els.map((e) => cadStepElement(st, p, sys, e)); return { format: 'step', entities: st.slice(), solids: ids, elements: summaries, warnings, spline_fit: cadFitJson(st.fit || []) }; }
      const sf = cadStep(p, sys, els, name, summaries); text = sf[0]; ext = 'step'; mime = 'application/step'; splineFit = cadFitJson(sf[1]);
      for (const q of splineFit) if (q.max_error_nm > CAD_FIT_TOL * 1e6) warnings.push('row ' + (q.row + 1) + ': a face written as a B-spline departs up to ' + cadFmt(q.max_error_nm, 1) + ' nm from its true shape (finest grid ' + q.grid + '); export a mesh at a fine resolution if that matters');
    } else {
      if (!['stl', 'stl_binary', 'obj', '3mf'].includes(format)) throw new Error("unknown CAD format '" + format + "' (step, stl, stl_binary, obj or 3mf)");
      const bodies = [];
      els.forEach((e, k) => {
        const m = cadMeshEl(sys, e, na, nr), rn = (i) => String(p.rows[i].name || '').trim();
        let nm;
        if (e.back !== null && (rn(e.front) || rn(e.back))) nm = rn(e.front) + ' / ' + rn(e.back);
        else if (e.back === null && rn(e.front)) nm = rn(e.front);
        else nm = (e.mirror ? 'Mirror' : 'Element') + ' ' + (k + 1);
        if (m.clamped) warnings.push(nm + ': its faces cross inside the outline; the solid was closed where they meet');
        else if (e.back !== null && e.outline === null && summaries[k].center_thickness * summaries[k].edge_thickness <= 0) warnings.push(nm + ': its faces meet before the edge (edge thickness ' + cadFmt(summaries[k].edge_thickness * Math.sign(summaries[k].center_thickness || 1), 3) + ' mm), so the mesh crosses itself; add center thickness or reduce the clear apertures');
        const sf = sys.surfaces[e.axis];
        bodies.push({ name: nm, kind: e.mirror ? 'mirror' : 'lens', tris: m.tris, origin: sf.origin, rot: sf.rot });
      });
      if (req.stop_plate === true) {
        const i = Number.isInteger(p.stop) && p.stop < sys.surfaces.length ? p.stop : null;
        if (i === null) warnings.push('no aperture stop is set; no stop plate written');
        else {
          const s = sys.surfaces[i], ri = cadExtent(s); if (ri === null) throw new Error('the stop needs a semi-diameter for its plate');
          const ro = typeof req.stop_outer === 'number' && req.stop_outer > ri ? req.stop_outer : ri * 1.4 + 2, tt = 0.25;
          bodies.push({ name: 'Aperture stop', kind: 'stop', tris: cadRevolve([[ri, -tt], [ro, -tt], [ro, tt], [ri, tt]], s.origin, s.rot, na), origin: s.origin, rot: s.rot });
        }
      }
      if (req.detector === true) {
        const s = sys.surfaces[sys.surfaces.length - 1]; if (!s) throw new Error('no rows');
        const t = typeof req.detector_thickness === 'number' && req.detector_thickness > 0 ? req.detector_thickness : 0.5, rh = cadRect(s), r = cadExtent(s);
        const tris = rh ? cadCuboid(rh[0], rh[1], 0, t, s.origin, s.rot) : r !== null ? cadRevolve([[0, 0], [r, 0], [r, t], [0, t]], s.origin, s.rot, na) : null;
        if (tris) bodies.push({ name: 'Detector', kind: 'detector', tris, origin: s.origin, rot: s.rot }); else warnings.push('the image row has no aperture; no detector plate written');
      }
      if (Array.isArray(req.bodies)) req.bodies.forEach((bv, k) => {
        const prof = (Array.isArray(bv.profile) ? bv.profile : []).filter((qq) => Array.isArray(qq) && typeof qq[0] === 'number' && typeof qq[1] === 'number').map((qq) => [qq[0], qq[1]]);
        if (prof.length < 3) throw new Error('body ' + (k + 1) + ": 'profile' needs at least three [r, z] points");
        const fr = cadFrameOf(cadVec3(bv.origin), cadVec3(bv.axis_z), cadVec3(bv.axis_x));
        bodies.push({ name: typeof bv.name === 'string' ? bv.name : 'Body ' + (k + 1), kind: 'part', tris: cadRevolve(prof, fr.o, fr.rot, na), origin: fr.o, rot: fr.rot });
      });
      if (Array.isArray(req.rays)) {
        const lines = req.rays.map((l) => (Array.isArray(l) ? l.map(cadVec3).filter(Boolean) : []));
        const rad = (typeof req.ray_diameter === 'number' && req.ray_diameter > 0 ? req.ray_diameter : 0.2) / 2, tris = cadTubes(lines, rad, 8);
        if (tris.length) bodies.push({ name: 'Rays', kind: 'rays', tris, origin: [0, 0, 0], rot: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] });
      }
      if (!bodies.length) throw new Error('nothing to export');
      bodyInfo = bodies.map((b) => ({ name: b.name, kind: b.kind, triangles: b.tris.length, volume_mm3: cadVolume(b.tris) }));
      const inch = req.units === 'in', local = req.frame === 'local', scale = inch ? 1 / 25.4 : 1, seen = [];
      const named = bodies.map((b) => { const base = cadSafe(b.name); let nm = base, k = 2; while (seen.includes(nm)) { nm = base + '_' + k; k++; } seen.push(nm); return [format === '3mf' ? b.name : nm, cadOutPts(b, local, scale)]; });
      const separate = req.parts === 'separate' && format !== '3mf', fext = format === 'obj' ? 'obj' : 'stl';
      const one = (f, set) => (f === 'stl' ? cadUtf8(cadStlAscii(set)) : f === 'stl_binary' ? cadStlBinary(name, set) : cadUtf8(cadObj(inch ? 'in' : 'mm', set)));
      if (separate) { data = cadZip(named.map((b) => [b[0] + '.' + fext, one(format, [b])])); ext = 'zip'; mime = 'application/zip'; }
      else if (format === 'stl') { text = cadStlAscii(named); ext = 'stl'; mime = 'model/stl'; }
      else if (format === 'obj') { text = cadObj(inch ? 'in' : 'mm', named); ext = 'obj'; mime = 'model/obj'; }
      else if (format === 'stl_binary') { data = cadStlBinary(name, named); ext = 'stl'; mime = 'model/stl'; }
      else { data = cad3mf(inch ? 'inch' : 'millimeter', named); ext = '3mf'; mime = 'model/3mf'; }
    }
    const out = { format, file_name: name + '.' + ext, mime, elements: summaries, bodies: bodyInfo, warnings, units: req.units === 'in' && format !== 'step' ? 'in' : 'mm' };
    if (splineFit) out.spline_fit = splineFit;
    if (text !== null) out.text = text;
    if (data !== null) { out.data = cadBase64(data); out.encoding = 'base64'; }
    return out;
  }


  // ───────── Monte Carlo non-sequential tracing (mirrors nsc.rs) ─────────
  const NSC_KINDS = ['collimated', 'point', 'lambertian', 'sphere', 'gaussian', 'luminaire', 'rays'];
  // ───────── inverse illumination design (mirrors illum.rs) ─────────
  function illTrap(x, y) { const c = new Array(x.length).fill(0); for (let i = 1; i < x.length; i++) c[i] = c[i - 1] + 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]); return c; }
  function illInv(x, c, v) {
    if (v <= c[0]) return x[0];
    const n = c.length; if (v >= c[n - 1]) return x[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (c[mid] <= v) lo = mid; else hi = mid; }
    const d = c[hi] - c[lo];
    return d <= 0 ? x[lo] : x[lo] + (x[hi] - x[lo]) * (v - c[lo]) / d;
  }
  function illLstsq(a, y) {
    const m = a.length, k = a[0].length, q = [], r = [];
    for (let j = 0; j < k; j++) { const col = []; for (let i = 0; i < m; i++) col.push(a[i][j]); q.push(col); r.push(new Array(k).fill(0)); }
    for (let j = 0; j < k; j++) {
      for (let p = 0; p < j; p++) { let d = 0; for (let i = 0; i < m; i++) d += q[p][i] * q[j][i]; r[p][j] = d; for (let i = 0; i < m; i++) q[j][i] -= d * q[p][i]; }
      let nrm = 0; for (let i = 0; i < m; i++) nrm += q[j][i] * q[j][i]; nrm = Math.sqrt(nrm); r[j][j] = nrm;
      if (nrm > 0) for (let i = 0; i < m; i++) q[j][i] /= nrm;
    }
    const qty = []; for (let j = 0; j < k; j++) { let s = 0; for (let i = 0; i < m; i++) s += q[j][i] * y[i]; qty.push(s); }
    const b = new Array(k).fill(0);
    for (let j = k - 1; j >= 0; j--) { let s = qty[j]; for (let p = j + 1; p < k; p++) s -= r[j][p] * b[p]; b[j] = r[j][j] !== 0 ? s / r[j][j] : 0; }
    return b;
  }
  function illumDesign(req) {
    const kind = typeof req.kind === 'string' ? req.kind : 'lens';
    if (kind !== 'lens' && kind !== 'reflector') throw new Error("unknown design kind '" + kind + "' (lens, reflector)");
    const wl = typeof req.wl === 'number' ? req.wl : 0.55, deg = Math.PI / 180;
    const t0 = Math.max(typeof req.min_angle_deg === 'number' ? req.min_angle_deg : 0, 0) * deg, t1 = (typeof req.max_angle_deg === 'number' ? req.max_angle_deg : kind === 'lens' ? 60 : 110) * deg;
    if (!(t1 > t0) || (kind === 'lens' && t1 >= 89 * deg) || t1 >= 179 * deg) throw new Error('collection angles: min < max, max below 89° for a lens and 179° for a reflector');
    const tg = req.target || {}, dist = typeof tg.distance_mm === 'number' ? tg.distance_mm : 500, rt = typeof tg.radius_mm === 'number' ? tg.radius_mm : 100;
    if (!(dist > 0 && rt > 0)) throw new Error('target: distance_mm and radius_mm must be positive');
    const profile = typeof tg.profile === 'string' ? tg.profile : 'uniform', nTab = 2001;
    const rho = []; for (let i = 0; i < nTab; i++) rho.push(rt * i / (nTab - 1));
    const sigma = typeof tg.sigma_mm === 'number' ? tg.sigma_mm : rt / 2, inner = typeof tg.inner_mm === 'number' ? tg.inner_mm : 0.5 * rt;
    const pairs = Array.isArray(tg.radial) ? tg.radial.filter((p) => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number') : null; // complete [r, value] pairs only
    const user = pairs ? [pairs.map((p) => p[0]), pairs.map((p) => p[1])] : null;
    const e = rho.map((p) => profile === 'uniform' ? 1 : profile === 'gaussian' ? Math.exp(-(p * p) / (2 * sigma * sigma)) : profile === 'ring' ? (p >= inner ? 1 : 0) : profile === 'radial' ? (user ? Math.max(colInterp(user[0], user[1], p), 0) : 1) : NaN);
    if (e.some((v) => Number.isNaN(v))) throw new Error("unknown target profile '" + profile + "' (uniform, gaussian, ring, radial)");
    const fe = illTrap(rho, rho.map((p, i) => p * e[i]));
    if (!(fe[nTab - 1] > 0)) throw new Error('the target profile carries no flux');
    const src = req.source || {}, law = typeof src.intensity === 'string' ? src.intensity : 'lambertian';
    let lumAvg = null;
    if (src.luminaire && typeof src.luminaire === 'object') {
      if (!Array.isArray(src.luminaire.v_deg)) throw new Error('luminaire: missing v_deg');
      if (!Array.isArray(src.luminaire.candela)) throw new Error('luminaire: missing candela');
      const v = src.luminaire.v_deg.map((x) => (typeof x === 'number' ? x : 0)), rows = src.luminaire.candela;
      lumAvg = [v, v.map((_, j) => { let s = 0; for (const r of rows) s += typeof r[j] === 'number' ? r[j] : 0; return s / Math.max(rows.length, 1); })];
    }
    const th = []; for (let i = 0; i < nTab; i++) th.push(t0 + (t1 - t0) * i / (nTab - 1));
    const iof = (t) => (lumAvg ? Math.max(colInterp(lumAvg[0], lumAvg[1], t / deg), 0) : law === 'isotropic' ? 1 : Math.max(Math.cos(t), 0));
    const gs = illTrap(th, th.map((t) => iof(t) * Math.sin(t))), gtot = gs[nTab - 1];
    if (!(gtot > 0)) throw new Error('the source emits nothing into the collection angles');
    const crossed = req.mapping === 'crossed';
    const targetRho = (t) => { const g = colInterp(th, gs, t) / gtot, gg = crossed ? 1 - g : g; return illInv(rho, fe, gg * fe[nTab - 1]); };
    const nGlass = req.material !== undefined && req.material !== null ? index(req.material, wl)[0] : 1.5;
    let m, srcZ, tgtZ, r0;
    if (kind === 'lens') {
      const ri = typeof req.inner_radius_mm === 'number' ? req.inner_radius_mm : 5; r0 = typeof req.vertex_mm === 'number' ? req.vertex_mm : 2 * ri;
      if (!(ri > 0 && r0 > ri && dist > r0)) throw new Error('lens: need 0 < inner_radius_mm < vertex_mm < target distance');
      m = nGlass; srcZ = -ri; tgtZ = dist - ri;
    } else {
      const sv = typeof req.vertex_mm === 'number' ? req.vertex_mm : 10;
      if (!(sv > 0)) throw new Error('reflector: vertex_mm (source to mirror vertex) must be positive');
      m = 1; srcZ = -sv; tgtZ = -sv - dist; r0 = sv;
    }
    const steps = Math.min(Math.max(Number.isInteger(req.steps) ? req.steps : 2000, 100), 20000);
    const deriv = (t, r) => {
      const st = Math.sin(t), ct = Math.cos(t), pr = r * st, pz = srcZ + r * ct, tr = targetRho(t);
      let ux = tr - pr, uz = tgtZ - pz; const un = Math.hypot(ux, uz); ux /= un; uz /= un;
      const ue = ux * ct - uz * st, ur = ux * st + uz * ct;
      return r * ue / (m - ur);
    };
    let t = t0, r = r0;
    const h = (t1 - t0) / steps, pts = [[t, r, r * Math.sin(t), srcZ + r * Math.cos(t)]];
    for (let k = 0; k < steps; k++) {
      const k1 = deriv(t, r), k2 = deriv(t + 0.5 * h, r + 0.5 * h * k1), k3 = deriv(t + 0.5 * h, r + 0.5 * h * k2), k4 = deriv(t + h, r + h * k3);
      r += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4); t += h;
      if (!(Number.isFinite(r) && r > 0)) throw new Error('the surface could not be integrated (the mapping asks for a turning surface): try a smaller collection angle or a larger target distance');
      pts.push([t, r, r * Math.sin(t), srcZ + r * Math.cos(t)]);
    }
    for (let k = 1; k < pts.length; k++) if (pts[k][2] <= pts[k - 1][2]) throw new Error('the surface folds back (ρ not increasing): reduce the collection angle');
    const vz = pts[0][3], rmax = pts[pts.length - 1][2], prof = pts.map((p) => [p[2], p[3] - vz]);
    const terms = Math.min(Math.max(Number.isInteger(req.terms) ? req.terms : 8, 1), 12);
    const stp = Math.max(Math.floor(prof.length / 400), 1), sub = []; for (let i = 0; i < prof.length; i += stp) sub.push(prof[i]);
    const A = sub.map((p) => { const u = p[0] / rmax, row = []; for (let i = 0; i <= terms; i++) row.push(Math.pow(u, 2 * i + 2)); return row; });
    const beta = illLstsq(A, sub.map((p) => p[1]));
    const c = 2 * beta[0] / (rmax * rmax), asph = beta.slice(1).map((b, i) => b / Math.pow(rmax, 2 * i + 4));
    const fit = (p) => { let s = 0.5 * c * p * p; asph.forEach((a, i) => { s += a * Math.pow(p, 2 * i + 4); }); return s; };
    let ss = 0, mx = 0;
    for (const p of prof) { const d = fit(p[0]) - p[1]; ss += d * d; mx = Math.max(mx, Math.abs(d)); }
    const rms = Math.sqrt(ss / prof.length), radius = c === 0 ? null : 1 / c, conic = c === 0 ? 0 : -1, sd = rmax * 1.02;
    const mat = req.material !== undefined && req.material !== null ? req.material : { Constant: { n: 1.5, k: 0 } }, air = { Constant: { n: 1, k: 0 } };
    let rows;
    if (kind === 'lens') {
      const ri = -srcZ, innerSd = Math.min(ri * Math.sin(t1) * 1.02, ri * 0.999);
      rows = [{ name: 'Inner face (sphere about the source)', radius: -ri, thickness: r0 - ri, material: mat, semi_diameter: innerSd },
        { name: 'Freeform outer face', radius, conic, asphere: asph, thickness: dist - r0, material: air, semi_diameter: sd },
        { name: 'Target', radius: null, thickness: 0, material: air, semi_diameter: rt * 1.3 }];
    } else {
      rows = [{ name: 'Freeform reflector', radius, conic, asphere: asph, thickness: -(-srcZ + dist), material: req.mirror_material !== undefined && req.mirror_material !== null ? req.mirror_material : { Constant: { n: 0.958, k: 6.69 } }, semi_diameter: sd, mirror: true },
        { name: 'Target', radius: null, thickness: 0, material: air, semi_diameter: rt * 1.3 }];
    }
    const prescription = { name: 'Illumination ' + kind + ': ' + profile + ' target', ambient: air, rows };
    const source = { position: [0, 0, srcZ], direction: [0, 0, 1], power: 1 };
    if (lumAvg) { source.kind = 'luminaire'; source.luminaire = src.luminaire; }
    else if (law === 'isotropic') { source.kind = 'point'; source.cone_deg = t1 / deg; }
    else { source.kind = 'lambertian'; source.radius = 1e-4; source.cone_deg = t1 / deg; }
    const detRow = rows.length - 1, pstep = Math.max(Math.floor(prof.length / 200), 1), profOut = [];
    for (let i = 0; i < prof.length; i += pstep) profOut.push([prof[i][0], prof[i][1]]);
    const out = { kind, profile: profOut, surface: { radius, conic, asphere: asph, semi_diameter: sd }, fit_rms_mm: rms, fit_max_mm: mx, n: nGlass,
      collected_fraction: lumAvg ? null : law === 'isotropic' ? (Math.cos(t0) - Math.cos(t1)) / 2 : Math.pow(Math.sin(Math.min(t1, Math.PI / 2)), 2) - Math.pow(Math.sin(t0), 2),
      prescription, source, detector_row: detRow };
    const vr = Number.isInteger(req.verify_rays) && req.verify_rays > 0 ? req.verify_rays : 0;
    if (vr > 0) {
      const nb = 20, nx = 200, hw = rt * 1.3, px = 2 * hw / nx;
      const s2 = Object.assign({}, source, { rays: Math.min(vr, 500000), wavelengths: [[wl, 1]] });
      const o = call(JSON.parse(JSON.stringify({ cmd: 'nsc_trace', prescription, wl, seed: Number.isInteger(req.seed) && req.seed >= 0 ? req.seed : 1, paths: 0, sources: [s2], detectors: [{ row: detRow, nx, half_x: hw, half_y: hw }] })));
      if (o && typeof o.error === 'string') throw new Error(o.error);
      const d = o.detectors[0], irr = d.irradiance, sum = new Array(nb).fill(0), area = new Array(nb).fill(0);
      let inside = 0;
      for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) {
        const x = -hw + (i + 0.5) * px, yy = -hw + (j + 0.5) * px, rr = Math.hypot(x, yy), v = irr[j * nx + i];
        if (rr < rt) inside += v * px * px;
        const b = Math.floor(rr / (1.3 * rt) * nb);
        if (b < nb) { sum[b] += v * px * px; area[b] += px * px; }
      }
      const radial = []; for (let b = 0; b < nb; b++) radial.push([(b + 0.5) * 1.3 * rt / nb, area[b] > 0 ? sum[b] / area[b] : 0]);
      const vals = []; for (let b = 0; b < nb; b++) { const rc = (b + 0.5) * 1.3 * rt / nb; if (rc < 0.8 * rt && (profile !== 'ring' || rc > inner * 1.1)) vals.push(area[b] > 0 ? sum[b] / area[b] : 0); }
      let mean = 0; for (const v of vals) mean += v; mean /= Math.max(vals.length, 1);
      let sd2 = 0; for (const v of vals) sd2 += (v - mean) * (v - mean); sd2 = Math.sqrt(sd2 / Math.max(vals.length, 1));
      out.verify = { rays: Math.min(vr, 500000), detected: typeof d.power === 'number' ? d.power : 0, inside_target: inside, radial, uniformity_cv: mean > 0 ? sd2 / mean : null, target_mean: mean };
    }
    return out;
  }
  // ───────── measured sources: IES / EULUMDAT / ray files (mirrors luminaire.rs) ─────────
  const lumNums = (text) => text.split(/[\s,]+/).filter((t) => t.length).map((t) => (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t) ? parseFloat(t) : NaN)).filter((x) => !Number.isNaN(x));
  function lumUnfold(h, cd) {
    if (!h.length) throw new Error('no horizontal angles');
    if (h.length === 1) return [[0, 360], [cd[0].slice(), cd[0].slice()]];
    const hh = h.slice(), cc = cd.map((r) => r.slice());
    if (Math.abs(h[h.length - 1] - 90) < 1e-9) for (let k = h.length - 2; k >= 0; k--) { hh.push(180 - h[k]); cc.push(cd[k].slice()); }
    if (Math.abs(hh[hh.length - 1] - 180) < 1e-9) { const n = hh.length; for (let k = n - 2; k >= 0; k--) { hh.push(360 - hh[k]); cc.push(cc[k].slice()); } }
    const l3 = hh[hh.length - 1];
    if (Math.abs(l3 - 360) > 1e-9) {
      if (l3 < 360 && Math.abs(hh[0]) < 1e-9) { hh.push(360); cc.push(cc[0].slice()); }
      else throw new Error('horizontal angles must end at 0, 90, 180 or 360° (got ' + l3 + ')');
    }
    return [hh, cc];
  }
  function lumLumens(v, h, cd) {
    let t = 0;
    for (let i = 0; i + 1 < h.length; i++) { const dh = (h[i + 1] - h[i]) * Math.PI / 180; for (let j = 0; j + 1 < v.length; j++) { const om = dh * (Math.cos(v[j] * Math.PI / 180) - Math.cos(v[j + 1] * Math.PI / 180)); t += 0.25 * (cd[i][j] + cd[i][j + 1] + cd[i + 1][j] + cd[i + 1][j + 1]) * om; } }
    return t;
  }
  function lumTableJson(v, h, cd, name, extra) {
    let peak = 0; for (const r of cd) for (const x of r) peak = Math.max(peak, x);
    return Object.assign({ v_deg: v, h_deg: h, candela: cd, lumens: lumLumens(v, h, cd), peak_cd: peak, name }, extra);
  }
  function lumPadV(v, cd) {
    if (v[0] > 1e-9) { v.unshift(0); for (const r of cd) r.unshift(0); }
    if (Math.abs(v[v.length - 1] - 180) > 1e-9) { v.push(180); for (const r of cd) r.push(0); }
  }
  function parseIes(text) {
    const up = text.toUpperCase(), ti = up.indexOf('TILT=');
    if (ti < 0) throw new Error('not an IES file: no TILT= line');
    let le = text.indexOf('\n', ti); if (le < 0) le = text.length;
    const tilt = up.slice(ti + 5, le).trim();
    let tok = lumNums(text.slice(le));
    if (tilt.startsWith('INCLUDE')) { if (tok.length < 2) throw new Error('truncated TILT data'); const n = Math.trunc(tok[1]), skip = 2 + 2 * n; if (tok.length < skip) throw new Error('truncated TILT data'); tok = tok.slice(skip); }
    if (tok.length < 13) throw new Error('truncated IES header');
    const lamps = tok[0], lmLamp = tok[1], mult = tok[2], nv = Math.trunc(tok[3]), nh = Math.trunc(tok[4]), ptype = Math.trunc(tok[5]);
    if (ptype !== 1) throw new Error('photometric type ' + ptype + ': only type C (1) is supported');
    const base = 13, need = base + nv + nh + nv * nh;
    if (nv < 2 || nh < 1 || tok.length < need) throw new Error('IES data: expected ' + (nv + nh + nv * nh) + ' numbers after the header, found ' + Math.max(tok.length - base, 0));
    const v = tok.slice(base, base + nv), h = tok.slice(base + nv, base + nv + nh), cd = [];
    for (let i = 0; i < nh; i++) { const st = base + nv + nh + i * nv; cd.push(tok.slice(st, st + nv).map((x) => x * mult)); }
    lumPadV(v, cd);
    const [hh, cc] = lumUnfold(h, cd);
    const ln = text.split('\n').find((l) => l.toUpperCase().startsWith('[LUMINAIRE]'));
    return lumTableJson(v, hh, cc, ln ? ln.slice(11).trim() : '', { format: 'ies', lamp_lumens: lmLamp > 0 ? lamps * lmLamp : -1 });
  }
  function parseLdt(text) {
    const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
    const num = (i) => { if (i >= lines.length) throw new Error('truncated EULUMDAT file'); const s = lines[i].trim().replace(/,/g, '.'); if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) throw new Error('EULUMDAT line ' + (i + 1) + ': not a number'); return parseFloat(s); };
    const isym = Math.trunc(num(2)), mc = Math.trunc(num(3)), ng = Math.trunc(num(5)), conv = num(23), nsets = Math.trunc(num(25));
    let flux = 0; for (let k = 0; k < nsets; k++) flux += num(26 + 6 * k + 2);
    let i = 26 + 6 * nsets + 10;
    const call0 = []; for (let k = 0; k < mc; k++) call0.push(num(i++));
    const g = []; for (let k = 0; k < ng; k++) g.push(num(i++));
    let nplanes;
    if (isym === 0) nplanes = mc; else if (isym === 1) nplanes = 1; else if (isym === 2 || isym === 3) nplanes = Math.trunc(mc / 2) + 1; else if (isym === 4) nplanes = Math.trunc(mc / 4) + 1; else throw new Error('EULUMDAT symmetry ' + isym + ' unknown');
    const scale = flux / 1000 * conv, planes = [];
    for (let k = 0; k < nplanes; k++) { const r = []; for (let q = 0; q < ng; q++) r.push(num(i++) * scale); planes.push(r); }
    let h, cd;
    if (isym === 1) { h = [0]; cd = planes; }
    else if (isym === 0) { h = call0.slice(); cd = planes; if (Math.abs((h.length ? h[h.length - 1] : 0) - 360) > 1e-9) { h.push(360); cd.push(cd[0].slice()); } }
    else if (isym === 3) {
      const fh = [], fc = []; let k2 = 0;
      for (const c of call0) if (c >= 90 - 1e-9 && c <= 270 + 1e-9) { fh.push(c); fc.push(planes[k2++].slice()); }
      const n = fh.length; for (let k = 0; k < n; k++) { fh.push((((180 - fh[k]) % 360) + 360) % 360); fc.push(fc[k].slice()); }
      let pairs = fh.map((c, k) => [c, fc[k]]); pairs.sort((a, b) => a[0] - b[0]);
      const dd = []; for (const p of pairs) if (!dd.length || Math.abs(dd[dd.length - 1][0] - p[0]) >= 1e-9) dd.push(p);
      h = dd.map((p) => p[0]); cd = dd.map((p) => p[1]); h.push(360); cd.push(cd[0].slice());
    } else { h = call0.slice(0, nplanes); cd = planes; }
    const v = g.slice(); lumPadV(v, cd);
    if (!(isym === 0 || isym === 3)) [h, cd] = lumUnfold(h, cd);
    return lumTableJson(v, h, cd, lines.length > 8 ? lines[8].trim() : '', { format: 'eulumdat', lamp_lumens: flux });
  }
  function parseRays(text) {
    const rays = [];
    text.split('\n').forEach((line, ln) => {
      const t = line.trim();
      if (!t || t[0] === '#' || /^\p{L}/u.test(t)) return;
      const v = lumNums(t);
      if (v.length < 6) throw new Error('ray file line ' + (ln + 1) + ': need at least x y z l m n');
      const n = Math.sqrt(v[3] * v[3] + v[4] * v[4] + v[5] * v[5]);
      if (!(n > 0)) throw new Error('ray file line ' + (ln + 1) + ': zero direction');
      rays.push([v[0], v[1], v[2], v[3] / n, v[4] / n, v[5] / n, v.length > 6 ? v[6] : 1, v.length > 7 ? v[7] : 0]);
    });
    if (!rays.length) throw new Error('no rays in the file');
    return { rays, count: rays.length };
  }
  function parseCmd(req) {
    if (typeof req.text !== 'string') throw new Error('give the file contents as text');
    return req.cmd === 'parse_ies' ? parseIes(req.text) : req.cmd === 'parse_ldt' ? parseLdt(req.text) : parseRays(req.text);
  }
  function lumTable(l) {
    const g = (k) => (l && Array.isArray(l[k]) ? l[k].map((x) => (typeof x === 'number' ? x : NaN)) : null);
    const v = g('v_deg'), h = g('h_deg');
    if (!v) throw new Error('luminaire: missing v_deg');
    if (!h) throw new Error('luminaire: missing h_deg');
    if (!Array.isArray(l.candela)) throw new Error('luminaire: missing candela');
    const cd = l.candela.map((r) => (Array.isArray(r) ? r.map((x) => (typeof x === 'number' ? x : 0)) : []));
    if (v.length < 2 || h.length < 2 || cd.length !== h.length || cd.some((r) => r.length !== v.length)) throw new Error('luminaire: candela must have one row of v_deg values per h_deg');
    const nv = v.length - 1, cdf = [];
    let acc = 0;
    for (let i = 0; i + 1 < h.length; i++) { const dh = (h[i + 1] - h[i]) * Math.PI / 180; for (let j = 0; j < nv; j++) { const om = dh * (Math.cos(v[j] * Math.PI / 180) - Math.cos(v[j + 1] * Math.PI / 180)); acc += Math.max(0.25 * (cd[i][j] + cd[i][j + 1] + cd[i + 1][j] + cd[i + 1][j + 1]) * om, 0); cdf.push(acc); } }
    if (!(acc > 0)) throw new Error('luminaire: the intensity table is all zero');
    return { v, h, cdf, nv };
  }
  function lumSample(t, rnd) {
    const tot = t.cdf[t.cdf.length - 1], u = rnd() * tot;
    let lo = 0, hi = t.cdf.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (t.cdf[mid] > u) hi = mid; else lo = mid + 1; }
    const i = Math.floor(lo / t.nv), j = lo % t.nv, u2 = rnd(), u3 = rnd();
    const c0 = Math.cos(t.v[j] * Math.PI / 180), c1 = Math.cos(t.v[j + 1] * Math.PI / 180), ct = c0 + (c1 - c0) * u2;
    return [ct, (t.h[i] + (t.h[i + 1] - t.h[i]) * u3) * Math.PI / 180];
  }
  function lumFixed(x, d) {
    const s = Math.pow(10, d), r = Math.round(Math.abs(x) * s), neg = x < 0 && r > 0, ip = Math.floor(r / s), fp = r - ip * s;
    let out = (neg ? '-' : '') + String(ip);
    if (d > 0) out += '.' + String(fp).padStart(d, '0');
    return out;
  }
  function iesText(v, h, cd, label) {
    let s = 'IESNA:LM-63-2002\n[TEST] Polartrace Monte Carlo far field\n[LUMINAIRE] ' + label + '\n[MANUFAC] Polartrace\nTILT=NONE\n';
    s += '1 -1 1 ' + v.length + ' ' + h.length + ' 1 2 0 0 0\n1 1 0\n';
    const row = (xs) => { let out = ''; xs.forEach((x, k) => { out += x; out += (k + 1) % 10 === 0 || k + 1 === xs.length ? '\n' : ' '; }); return out; };
    s += row(v.map((x) => lumFixed(x, 2))); s += row(h.map((x) => lumFixed(x, 2)));
    for (const r of cd) s += row(r.map((x) => lumFixed(x, 3)));
    return s;
  }
  function nscSources(req, wl) {
    const list = Array.isArray(req.sources) ? req.sources : [];
    if (!list.length) throw new Error('give at least one source');
    return list.map((s) => {
      const kind = typeof s.kind === 'string' ? s.kind : 'point';
      if (!NSC_KINDS.includes(kind)) throw new Error("unknown source kind '" + kind + "' (collimated, point, lambertian, sphere, gaussian, luminaire, rays)");
      const lum = kind === 'luminaire' ? lumTable(s.luminaire) : null;
      let list = [];
      if (kind === 'rays') {
        if (!Array.isArray(s.rays_list) || !s.rays_list.length) throw new Error('a ray-file source needs rays_list (from parse_rays)');
        list = s.rays_list.map((r) => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => (Array.isArray(r) && typeof r[k] === 'number' ? r[k] : k === 6 ? 1 : 0)));
      }
      let listSum = 0; for (const r of list) listSum += r[6];
      if (kind === 'rays' && !(listSum > 0)) throw new Error("the ray file's powers sum to zero");
      const v3 = (v, d) => (Array.isArray(v) && v.length >= 3 ? [0, 1, 2].map((i) => (typeof v[i] === 'number' ? v[i] : d[i])) : d);
      let axis = v3(s.direction, [0, 0, 1]);
      if (norm(axis) === 0) throw new Error('a source direction must not be zero');
      axis = unit(axis);
      const [ex, ey] = transverseBasis(axis);
      const f2 = (v, d) => (Array.isArray(v) && v.length >= 2 ? [typeof v[0] === 'number' ? v[0] : d, typeof v[1] === 'number' ? v[1] : d] : typeof v === 'number' ? [v, v] : [d, d]);
      const half = typeof s.half_x === 'number' && typeof s.half_y === 'number' ? [s.half_x, s.half_y] : null;
      let wls = Array.isArray(s.wavelengths) ? s.wavelengths.filter((q) => Array.isArray(q) && typeof q[0] === 'number').map((q) => [q[0], typeof q[1] === 'number' ? q[1] : 1]).filter((q) => q[0] > 0 && q[1] > 0) : [];
      if (!wls.length) wls = [[typeof s.wl === 'number' ? s.wl : wl, 1]];
      let state = null;
      const j = s.polarization && s.polarization.jones;
      if (Array.isArray(j) && j.length === 2) { const a = [j[0][0] || 0, j[0][1] || 0], b = [j[1][0] || 0, j[1][1] || 0]; if (abs2(a) + abs2(b) > 0) state = [a, b]; }
      const cone = Math.min(Math.max(typeof s.cone_deg === 'number' ? s.cone_deg : kind === 'point' ? 180 : 90, 0), 180) * (Math.PI / 180);
      return { kind, pos: v3(s.position, [0, 0, -10]), axis, ex, ey, radius: Math.max(typeof s.radius === 'number' ? s.radius : 1, 0), half, cone,
        fwhm: f2(s.fwhm_deg, 1), waist: f2(s.waist, 0), power: typeof s.power === 'number' ? s.power : 1,
        rays: kind === 'rays' ? Math.min(list.length, 1000000) : Math.min(Math.max(Number.isInteger(s.rays) ? s.rays : 1000, 1), 1000000), wls, state,
        radiusSet: typeof s.radius === 'number', lum, list, listSum };
    });
  }
  function nscSample(s, idx, rnd) {
    const tp = 2 * Math.PI;
    if (s.kind === 'rays') {
      const r = s.list[idx % s.list.length], wl = r[7] > 0 ? r[7] : s.wls[0][0];
      return [vadd(s.pos, [r[0], r[1], r[2]]), unit([r[3], r[4], r[5]]), wl, r[6] * s.list.length / s.listSum];
    }
    let wl;
    if (s.wls.length === 1) wl = s.wls[0][0];
    else { let tot = 0; for (const w of s.wls) tot += w[1]; const u = rnd() * tot; let acc = 0, pick = s.wls.length - 1; for (let j = 0; j < s.wls.length; j++) { acc += s.wls[j][1]; if (u < acc) { pick = j; break; } } wl = s.wls[pick][0]; }
    const disk = (r) => { const u1 = rnd(), u2 = rnd(), rr = r * Math.sqrt(u1); return [rr * Math.cos(tp * u2), rr * Math.sin(tp * u2)]; };
    const about = (n, ct, ph) => { const [a, b] = transverseBasis(n), st = Math.sqrt(Math.max(1 - ct * ct, 0)); return unit(vadd(vadd(vsc(n, ct), vsc(a, st * Math.cos(ph))), vsc(b, st * Math.sin(ph)))); };
    if (s.kind === 'collimated') {
      let x, y;
      if (s.half) { const u1 = rnd(), u2 = rnd(); x = s.half[0] * (2 * u1 - 1); y = s.half[1] * (2 * u2 - 1); } else [x, y] = disk(s.radius);
      return [vadd(vadd(s.pos, vsc(s.ex, x)), vsc(s.ey, y)), s.axis, wl, 1];
    }
    if (s.kind === 'point') { const u1 = rnd(), u2 = rnd(), ct = 1 - u1 * (1 - Math.cos(s.cone)); return [s.pos.slice(), about(s.axis, ct, tp * u2), wl, 1]; }
    if (s.kind === 'luminaire') {
      const [ct, ph] = lumSample(s.lum, rnd), st = Math.sqrt(Math.max(1 - ct * ct, 0));
      const dir = unit(vadd(vadd(vsc(s.axis, ct), vsc(s.ex, st * Math.cos(ph))), vsc(s.ey, st * Math.sin(ph))));
      let p0 = s.pos.slice();
      if (s.radiusSet && s.radius > 0) { const [x, y] = disk(s.radius); p0 = vadd(vadd(s.pos, vsc(s.ex, x)), vsc(s.ey, y)); }
      return [p0, dir, wl, 1];
    }
    if (s.kind === 'lambertian') {
      const [x, y] = disk(s.radius), u3 = rnd(), u4 = rnd(), st = Math.sin(Math.min(s.cone, Math.PI / 2)) * Math.sqrt(u3);
      return [vadd(vadd(s.pos, vsc(s.ex, x)), vsc(s.ey, y)), about(s.axis, Math.sqrt(Math.max(1 - st * st, 0)), tp * u4), wl, 1];
    }
    if (s.kind === 'sphere') {
      const u1 = rnd(), u2 = rnd(), z = 1 - 2 * u1, rr = Math.sqrt(Math.max(1 - z * z, 0));
      const n = vadd(vadd(vsc(s.ex, rr * Math.cos(tp * u2)), vsc(s.ey, rr * Math.sin(tp * u2))), vsc(s.axis, z));
      const u3 = rnd(), u4 = rnd(), st = Math.sqrt(u3);
      return [vadd(s.pos, vsc(n, s.radius)), about(n, Math.sqrt(Math.max(1 - st * st, 0)), tp * u4), wl, 1];
    }
    const u1 = Math.max(rnd(), 1e-300), u2 = rnd(), u3 = Math.max(rnd(), 1e-300), u4 = rnd();
    const g = Math.sqrt(-2 * Math.log(u1)), g1 = g * Math.cos(tp * u2), g2 = g * Math.sin(tp * u2);
    const hh = Math.sqrt(-2 * Math.log(u3)), g3 = hh * Math.cos(tp * u4), g4 = hh * Math.sin(tp * u4);
    const k = 1 / Math.sqrt(8 * Math.log(2)), sx = s.fwhm[0] * (Math.PI / 180) * k, sy = s.fwhm[1] * (Math.PI / 180) * k;
    const dir = unit(vadd(vadd(s.axis, vsc(s.ex, Math.tan(sx * g1))), vsc(s.ey, Math.tan(sy * g2))));
    return [vadd(vadd(s.pos, vsc(s.ex, 0.5 * s.waist[0] * g3)), vsc(s.ey, 0.5 * s.waist[1] * g4)), dir, wl, 1];
  }
  const NSC_CATS = ['direct', 'ghost', 'scattered'];
  const NSC_CHUNK = 4096, NSC_MAX_PATHS = 50000;
  // housing bodies → non-sequential absorbing meshes (see nsc.rs with_housing)
  function nscWithHousing(req) {
    const p0 = req.prescription;
    if (!p0 || !Array.isArray(p0.rows)) throw new Error('bad request: missing prescription');
    const nRows = p0.rows.length;
    if (!Array.isArray(req.housing)) return [p0, nRows];
    const p = Object.assign({}, p0, { rows: p0.rows.slice() });
    req.housing.forEach((bv, k) => {
      const prof = (Array.isArray(bv.profile) ? bv.profile : []).filter((q) => Array.isArray(q) && typeof q[0] === 'number' && typeof q[1] === 'number').map((q) => [q[0], q[1]]);
      if (prof.length < 3) throw new Error('body ' + (k + 1) + ": 'profile' needs at least three [r, z] points");
      const fr = cadFrameOf(cadVec3(bv.origin), cadVec3(bv.axis_z), cadVec3(bv.axis_x)), tris = cadRevolve(prof, fr.o, fr.rot, 64);
      const nm = typeof bv.name === 'string' ? bv.name : 'Body ' + (k + 1), refl = typeof bv.reflectance === 'number' ? bv.reflectance : 0.05;
      if (!(refl >= 0 && refl <= 1)) throw new Error('housing body ' + (k + 1) + ': reflectance must be within 0–1');
      const sc = bv.scatter && typeof bv.scatter === 'object' && !Array.isArray(bv.scatter) ? bv.scatter : refl > 0 ? { model: 'lambertian', tis: refl } : null;
      p.rows.push({ name: 'Housing: ' + nm, kind: 'mesh', mesh: tris.map((t) => [t[0][0], t[0][1], t[0][2], t[1][0], t[1][1], t[1][2], t[2][0], t[2][1], t[2][2]]), radius: null, conic: 0, asphere: [], thickness: 0,
        material: { Constant: { n: 1, k: 0 } }, semi_diameter: null, mirror: false, global: { origin: [0, 0, 0] }, nonsequential: true, surface_mode: 'absorb', scatter: sc });
    });
    return [p, nRows];
  }
  function nscTrace(req) {
    const [p, nRows] = nscWithHousing(req);
    const wl0 = typeof req.wl === 'number' ? req.wl : 0.55, srcs = nscSources(req, wl0);
    let totalRays = 0; for (const s of srcs) totalRays += s.rays;
    if (totalRays > 2000000) throw new Error('at most 2 000 000 rays per run');
    const scene = buildScene(p, wl0), g = (k, d) => (typeof req[k] === 'number' ? req[k] : d);
    const opt = { threshold: Math.max(g('threshold', 1e-3), 1e-12), maxHits: Math.trunc(g('max_hits', 60)), maxScatter: Math.trunc(g('max_scatter', 2)) };
    const surfOf = (row) => scene.surfaces.findIndex((q) => q.rows.includes(row)), lastRow = Math.max(nRows - 1, 0);
    const dlist = Array.isArray(req.detectors) && req.detectors.length ? req.detectors : [{ row: lastRow }];
    const dets = dlist.map((d) => {
      const row = Number.isInteger(d.row) && d.row >= 0 ? d.row : lastRow, surf = surfOf(row);
      if (surf < 0) throw new Error('detector row ' + (row + 1) + ' is not a surface of the scene');
      const ext = apExtent(scene.surfaces[surf].s.ap);
      const hx = typeof d.half_x === 'number' ? d.half_x : ext ? ext[0] : 10, hy = typeof d.half_y === 'number' ? d.half_y : ext ? ext[1] : hx;
      const nx = Math.min(Math.max(Number.isInteger(d.nx) ? d.nx : 64, 1), 1024), ny = Math.min(Math.max(Number.isInteger(d.ny) ? d.ny : nx, 1), 1024);
      return { surf, pass: d.pass === true, row, nx, ny, hx, hy, total: new Array(nx * ny).fill(0), stray: new Array(nx * ny).fill(0), power: [0, 0, 0], rays: 0, sx: 0, sy: 0, sxx: 0, syy: 0, lum: new Array(nx * ny).fill(0), xyz: [0, 0, 0] };
    });
    dets.forEach((d, i) => { if (dets.findIndex((q) => q.surf === d.surf) !== i) throw new Error('two detectors on row ' + (d.row + 1)); });
    const detSurfs = dets.filter((d) => !d.pass).map((d) => d.surf), passSurfs = dets.filter((d) => d.pass).map((d) => d.surf);
    const ff = req.far_field || null, angular = !!(ff && ff.kind === 'angular');
    let av = 5, ah = 15;
    if (angular) { av = Math.min(Math.max(typeof ff.v_step_deg === 'number' ? ff.v_step_deg : 5, 0.5), 45); ah = Math.min(Math.max(typeof ff.h_step_deg === 'number' ? ff.h_step_deg : 15, 0.5), 90); }
    const anv = Math.round(180 / av) + 1, anh = Math.round(360 / ah);
    av = 180 / (anv - 1); ah = 360 / anh;
    let aAxis = ff && Array.isArray(ff.axis) && ff.axis.length >= 3 ? [0, 1, 2].map((i) => (typeof ff.axis[i] === 'number' ? ff.axis[i] : [0, 0, 1][i])) : [0, 0, 1];
    aAxis = norm(aAxis) > 0 ? unit(aAxis) : [0, 0, 1];
    const [aEx, aEy] = transverseBasis(aAxis);
    // Cartesian far field: x, y, z unless an `axis` is given
    const [fAxis, fEx, fEy] = ff && Array.isArray(ff.axis) && !angular ? [aAxis, aEx, aEy] : [[0, 0, 1], [1, 0, 0], [0, 1, 0]];
    const ang = new Array(angular ? anv * anh : 0).fill(0), angLum = new Array(ang.length).fill(0);
    const fnx = ff && !angular ? Math.min(Math.max(Number.isInteger(ff.nx) ? ff.nx : 64, 1), 1024) : 0, fny = ff && !angular ? Math.min(Math.max(Number.isInteger(ff.ny) ? ff.ny : 64, 1), 1024) : 0;
    const fmax = ff ? Math.min(Math.max(typeof ff.max_deg === 'number' ? ff.max_deg : 60, 1), 89) : 60, far = new Array(fnx * fny).fill(0), farLum = new Array(fnx * fny).fill(0);
    const keep = Math.min(Math.trunc(g('paths', 60)), NSC_MAX_PATHS), paths = [], escape = g('escape', 20);
    // every ray draws from its own stream (0.28, mirrors nsc.rs): item_seed(seed, ray index). Tallies are
    // kept per chunk of NSC_CHUNK rays (by global ray index) and added in chunk order, so a run split into
    // parts (planParts, `_part` / `_parts_in`) gives exactly the same numbers as one run
    const seed = Number.isInteger(req.seed) && req.seed >= 0 ? req.seed : 1, preps = new Map();
    const nominal = scene.nominal.map((x) => [x[0], x[1], x[2]]);
    const offs = []; { let o = 0; for (const s of srcs) { offs.push(o); o += s.rays; } }
    const nChunks = Math.ceil(totalRays / NSC_CHUNK);
    const traceChunk = (c) => {
      const A = { launched: 0, loss: 0, absorbed: 0, escaped: 0, lost: 0, absorbedBy: [], paths: [], count: 0,
        dets: dets.map(() => ({ power: [0, 0, 0], rays: 0, sx: 0, sy: 0, sxx: 0, syy: 0, xyz: [0, 0, 0], total: new Map(), lum: new Map(), stray: new Map() })),
        ang: new Map(), angLum: new Map(), far: new Map(), farLum: new Map() };
      const madd = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
      const g0 = c * NSC_CHUNK, g1 = Math.min(totalRays, g0 + NSC_CHUNK);
      for (let gi = g0; gi < g1; gi++) {
        let si = srcs.length - 1; while (si > 0 && offs[si] > gi) si--;
        const s = srcs[si], n = gi - offs[si], w0 = s.power / s.rays;
        const rnd = mulberry(itemSeed(seed, gi));
        const [r0, k0, wl, wmul] = nscSample(s, n, rnd), w = w0 * wmul;
        if (!preps.has(wl)) preps.set(wl, prepareScene(scene, wl));
        const end = sceneWalk(scene, preps.get(wl), r0, k0, Object.assign({ state: s.state }, opt), detSurfs, rnd, escape, passSurfs);
        A.launched += w; A.loss += end.loss * w;
        const pw = end.power * w, scattered = end.steps.some((st) => st.mode === 'scatter');
        const direct = !scattered && end.steps.length === nominal.length && end.steps.every((st, j) => st.surface === nominal[j][0] && (st.interaction !== 'refract') === nominal[j][1] && (nominal[j][2] === null || st.mode === orderLabel(nominal[j][2])));
        const cat = scattered ? 2 : direct ? 0 : 1;
        const tally = (di, cat, pw, x, y) => {
          const dd = dets[di], d = A.dets[di];
          d.power[cat] += pw; d.rays++;
          d.sx += pw * x; d.sy += pw * y; d.sxx += pw * x * x; d.syy += pw * y * y;
          const c3 = cmf(wl);
          for (let q = 0; q < 3; q++) d.xyz[q] += pw * c3[q];
          const ix = Math.floor((x + dd.hx) / (2 * dd.hx) * dd.nx), iy = Math.floor((y + dd.hy) / (2 * dd.hy) * dd.ny);
          if (ix >= 0 && iy >= 0 && ix < dd.nx && iy < dd.ny) { const kk = iy * dd.nx + ix; madd(d.total, kk, pw); madd(d.lum, kk, 683 * pw * c3[1]); if (cat !== 0) madd(d.stray, kk, pw); }
        };
        // pass-through screens: direct while the steps so far follow the prescription's own path
        for (const cr of end.crossings) {
          const sc = cr.steps.some((st) => st.mode === 'scatter');
          const onPath = cr.steps.length <= nominal.length && cr.steps.every((st, j) => st.surface === nominal[j][0] && (st.interaction !== 'refract') === nominal[j][1] && (nominal[j][2] === null || st.mode === orderLabel(nominal[j][2])));
          tally(dets.findIndex((q) => q.pass && q.surf === cr.surface), sc ? 2 : onPath ? 0 : 1, cr.power * w, cr.local[0], cr.local[1]);
        }
        for (const [sf, pa0] of end.absorbedAlong) { const pa = pa0 * w; A.absorbed += pa; const a = A.absorbedBy.find((q) => q[0] === sf); if (a) a[1] += pa; else A.absorbedBy.push([sf, pa]); }
        if (end.end === 'detected') {
          tally(dets.findIndex((q) => !q.pass && q.surf === end.surface), cat, pw, end.local[0], end.local[1]);
        } else if (end.end === 'absorbed') {
          A.absorbed += pw;
          if (end.surface !== null) { const a = A.absorbedBy.find((q) => q[0] === end.surface); if (a) a[1] += pw; else A.absorbedBy.push([end.surface, pw]); }
        } else if (end.end === 'escaped') {
          A.escaped += pw;
          if (angular) {
            const ct = Math.min(Math.max(dot(end.k, aAxis), -1), 1), vv = Math.acos(ct) * 180 / Math.PI;
            let hd = Math.atan2(dot(end.k, aEy), dot(end.k, aEx)) * 180 / Math.PI; if (hd < 0) hd += 360;
            const iv = Math.min(Math.round(vv / av), anv - 1), ih = Math.round(hd / ah) % anh;
            madd(A.ang, ih * anv + iv, pw); madd(A.angLum, ih * anv + iv, 683 * pw * cmf(wl)[1]);
          }
          const kx = dot(end.k, fEx), ky = dot(end.k, fEy), kz = dot(end.k, fAxis);
          if (fnx > 0 && kz > 0) {
            const sm = Math.sin(fmax * (Math.PI / 180)), ix = Math.floor((kx + sm) / (2 * sm) * fnx), iy = Math.floor((ky + sm) / (2 * sm) * fny);
            if (ix >= 0 && iy >= 0 && ix < fnx && iy < fny) { madd(A.far, iy * fnx + ix, pw); madd(A.farLum, iy * fnx + ix, 683 * pw * cmf(wl)[1]); }
          }
        } else A.lost += pw;
        if (gi < keep) A.paths.push({ points: end.points, end: end.end, category: NSC_CATS[cat], power: pw, wl });
        A.count++;
      }
      return A;
    };
    if (req._part && req._part.kind === 'chunks') {
      const [a, b] = chunkRange(nChunks, req._part.i, req._part.n), outp = [];
      for (let c = a; c < b; c++) outp.push(traceChunk(c));
      return { _part_out: outp };
    }
    const chunksIn = req._parts_in && req._parts_in.chunks ? req._parts_in.chunks : null;
    let launched = 0, absorbed = 0, escaped = 0, lost = 0, loss = 0, count = 0;
    const absorbedBy = [];
    for (let c = 0; c < nChunks; c++) {
      const A = chunksIn ? chunksIn[c] : traceChunk(c);
      launched += A.launched; loss += A.loss; absorbed += A.absorbed; escaped += A.escaped; lost += A.lost; count += A.count;
      for (const [sf, pw] of A.absorbedBy) { const a = absorbedBy.find((q) => q[0] === sf); if (a) a[1] += pw; else absorbedBy.push([sf, pw]); }
      for (const pth of A.paths) paths.push(pth);
      A.dets.forEach((d, di) => {
        const T = dets[di];
        for (let q = 0; q < 3; q++) { T.power[q] += d.power[q]; T.xyz[q] += d.xyz[q]; }
        T.rays += d.rays; T.sx += d.sx; T.sy += d.sy; T.sxx += d.sxx; T.syy += d.syy;
        for (const [k, v] of d.total) T.total[k] += v;
        for (const [k, v] of d.lum) T.lum[k] += v;
        for (const [k, v] of d.stray) T.stray[k] += v;
      });
      for (const [k, v] of A.ang) ang[k] += v;
      for (const [k, v] of A.angLum) angLum[k] += v;
      for (const [k, v] of A.far) far[k] += v;
      for (const [k, v] of A.farLum) farLum[k] += v;
    }
    const detJson = dets.map((d) => {
      const px = (2 * d.hx / d.nx) * (2 * d.hy / d.ny), tot = d.power[0] + d.power[1] + d.power[2];
      const cx = tot > 0 ? d.sx / tot : 0, cy = tot > 0 ? d.sy / tot : 0, rms = tot > 0 ? Math.sqrt(Math.max((d.sxx / tot - cx * cx) + (d.syy / tot - cy * cy), 0)) : 0;
      const irr = d.total.map((x) => x / px);
      let peak = 0; for (const x of irr) peak = Math.max(peak, x);
      const lux = d.lum.map((x) => x / (px * 1e-6));
      let lm = 0; for (const x of d.lum) lm += x;
      let lpk = 0; for (const x of lux) lpk = Math.max(lpk, x);
      const col = d.xyz[1] > 0 ? colDescribe([d.xyz[0] / d.xyz[1] * 100, 100, d.xyz[2] / d.xyz[1] * 100]) : null;
      return { pass: d.pass, luminous_lm: lm, illuminance_lx: lux, illuminance_peak_lx: lpk, colour: col, row: d.row, name: scene.surfaces[d.surf].s.name, nx: d.nx, ny: d.ny, half_x: d.hx, half_y: d.hy, pixel_mm2: px, irradiance: irr, stray: d.stray.map((x) => x / px), power: tot, direct: d.power[0], ghost: d.power[1], scattered: d.power[2], rays: d.rays, peak, centroid: [cx, cy], rms_radius: rms };
    });
    let detTot = 0; for (const d of dets) if (!d.pass) detTot += d.power[0] + d.power[1] + d.power[2];
    const out = { rays: count, launched, totals: { detected: detTot, absorbed, escaped, lost, surface_loss: loss }, detectors: detJson,
      absorbed_by: absorbedBy.map(([sf, pw]) => ({ surface: sf, rows: scene.surfaces[sf].rows, name: scene.surfaces[sf].s.name, power: pw })), paths,
      scene_surfaces: scene.surfaces.map((q) => ({ name: q.s.name, rows: q.rows })) };
    if (angular) {
      const vdeg = [], hdeg = [], inten = [], cdT = [];
      for (let k = 0; k < anv; k++) vdeg.push(k * av);
      for (let m = 0; m < anh; m++) hdeg.push(m * ah);
      for (let m = 0; m < anh; m++) {
        const ri = [], rc = [];
        for (let k = 0; k < anv; k++) { const lo = Math.max(vdeg[k] - 0.5 * av, 0) * Math.PI / 180, hi = Math.min(vdeg[k] + 0.5 * av, 180) * Math.PI / 180, om = ah * Math.PI / 180 * (Math.cos(lo) - Math.cos(hi)); ri.push(ang[m * anv + k] / om); rc.push(angLum[m * anv + k] / om); }
        inten.push(ri); cdT.push(rc);
      }
      hdeg.push(360); inten.push(inten[0].slice()); cdT.push(cdT[0].slice());
      let flm = 0; for (const x of angLum) flm += x;
      let fpw = 0; for (const x of ang) fpw += x;
      out.far_field = { kind: 'angular', v_deg: vdeg, h_deg: hdeg, intensity: inten, candela: cdT, luminous_lm: flm, power: fpw, ies: iesText(vdeg, hdeg, cdT, typeof req.label === 'string' ? req.label : p.name || '') };
    }
    if (fnx > 0) {
      const sm = Math.sin(fmax * (Math.PI / 180)), dl = 2 * sm / fnx, dm = 2 * sm / fny, inten = new Array(fnx * fny).fill(0);
      const cd = new Array(fnx * fny).fill(0);
      for (let j = 0; j < fny; j++) for (let i = 0; i < fnx; i++) { const l = -sm + (i + 0.5) * dl, m = -sm + (j + 0.5) * dm, kz2 = 1 - l * l - m * m; inten[j * fnx + i] = kz2 > 0 ? far[j * fnx + i] * Math.sqrt(kz2) / (dl * dm) : 0; cd[j * fnx + i] = kz2 > 0 ? farLum[j * fnx + i] * Math.sqrt(kz2) / (dl * dm) : 0; }
      let fp = 0; for (const x of far) fp += x;
      let cdmax = 0; for (const x of cd) cdmax = Math.max(cdmax, x);
      let flm = 0; for (const x of farLum) flm += x;
      out.far_field = { nx: fnx, ny: fny, max_deg: fmax, axis: fAxis, intensity: inten, power: fp, candela: cd, candela_peak: cdmax, luminous_lm: flm };
    }
    return out;
  }

  // ───────── schematic eye and eye box (mirrors eye.rs) ─────────
  function eyeRows(acc, pupil) {
    const l = Math.log(Math.max(acc, 0) + 1), cauchy = (a, b) => ({ Cauchy: { a, b, c: 0 } }), dnLens = 9e-5 * (10 * acc + acc * acc);
    const aq = 3.05 - 0.05 * l, lt = 4.0 + 0.1 * l, vit = 24.00398 - 0.55 - aq - lt;
    return [
      { name: 'Cornea (anterior)', radius: 7.72, conic: -0.26, thickness: 0.55, material: cauchy(1.365821, 0.0035146), semi_diameter: 5.5 },
      { name: 'Cornea (posterior)', radius: 6.50, conic: 0, thickness: aq, material: cauchy(1.327749, 0.0033323), semi_diameter: 5.5 },
      { name: 'Eye pupil', radius: null, thickness: 0, material: cauchy(1.327749, 0.0033323), semi_diameter: 0.5 * pupil },
      { name: 'Lens (anterior)', radius: 10.2 - 1.75 * l, conic: -3.1316 - 0.34 * l, thickness: lt, material: cauchy(1.407265 + dnLens, 0.004397), semi_diameter: 4.5 },
      { name: 'Lens (posterior)', radius: -6.0 + 0.2294 * l, conic: -1.0 - 0.125 * l, thickness: vit, material: cauchy(1.326389, 0.0033185), semi_diameter: 4.5 },
      { name: 'Retina', radius: -12.0, conic: 0, thickness: 0, material: cauchy(1.326389, 0.0033185), semi_diameter: 11.0 }];
  }
  function eyeParams(e) {
    e = e || {};
    const cl = (v, d, a, b) => Math.min(Math.max(typeof v === 'number' ? v : d, a), b);
    return [cl(e.accommodation_d, 0, 0, 10), cl(e.pupil_mm, 4, 1, 8), typeof e.relief_mm === 'number' ? e.relief_mm : 0];
  }
  function eyePower(acc, pupil, wl) {
    const r = eyeRows(acc, pupil);
    r.unshift({ name: 'Air', radius: null, thickness: 10, material: { Constant: { n: 1, k: 0 } }, semi_diameter: 6 });
    const fo = call({ cmd: 'first_order', prescription: { name: 'eye', ambient: { Constant: { n: 1, k: 0 } }, rows: r }, wl });
    if (fo && typeof fo.error === 'string') throw new Error(fo.error);
    if (typeof fo.efl !== 'number') throw new Error('first-order data of the eye unavailable');
    const nv = 1.326389 + 0.0033185 / (wl * wl), f = fo.efl / nv;
    return [f, 1000 / f];
  }
  function eyeRowsCmd(req) {
    const [acc, pupil] = eyeParams(req), wl = typeof req.wl === 'number' ? req.wl : 0.5876, [f, p] = eyePower(acc, pupil, wl);
    return { rows: eyeRows(acc, pupil), efl_mm: f, power_d: p, accommodation_d: acc, pupil_mm: pupil, axial_length_mm: 24.00398 };
  }
  function eyeboxCmd(req) {
    const p = req.prescription;
    if (!p || typeof p !== 'object') throw new Error('bad eyebox request: missing prescription');
    if (!Array.isArray(p.rows) || !p.rows.length) throw new Error('bad eyebox request: the prescription has no rows');
    const [acc, pupil, relief] = eyeParams(req.eye), wl = typeof req.wl === 'number' ? req.wl : 0.5876;
    const nx = Math.min(Math.max(Number.isInteger(req.nx) ? req.nx : 5, 1), 41), ny = Math.min(Math.max(Number.isInteger(req.ny) ? req.ny : nx, 1), 41);
    let hx = 4, hy = 4;
    if (Array.isArray(req.half)) { hx = typeof req.half[0] === 'number' ? req.half[0] : 4; hy = typeof req.half[1] === 'number' ? req.half[1] : 4; }
    else if (typeof req.half === 'number') { hx = req.half; hy = req.half; }
    if (!(hx >= 0 && hy >= 0)) throw new Error('half: the eye box half-widths must be ≥ 0');
    const [fEye, pEye] = eyePower(acc, pupil, wl);
    const coord = (i, n, h) => (n === 1 ? 0 : -h + 2 * h * i / (n - 1));
    const xs = [], ys = [];
    for (let i = 0; i < nx; i++) xs.push(coord(i, nx, hx));
    for (let j = 0; j < ny; j++) ys.push(coord(j, ny, hy));
    const eye = eyeRows(acc, pupil), fields = [];
    // every eye position is independent: parallel parts (planParts, kind 'pos'); only what is tallied travels
    const job = (at) => {
      const i = at % nx, j = Math.floor(at / nx), r = JSON.parse(JSON.stringify(p.rows));
      r[r.length - 1].thickness = relief;
      for (const er of eye) r.push(Object.assign({}, er, { decenter: [xs[i], ys[j]] }));
      const sr = { cmd: 'spots', prescription: Object.assign({}, p, { rows: r }), wl };
      for (const k of ['wavelengths', 'source', 'polarization']) if (req[k] !== undefined && req[k] !== null) sr[k] = req[k];
      const o = call(JSON.parse(JSON.stringify(sr)));
      if (o && typeof o.error === 'string') throw new Error(o.error);
      return (o.fields || []).map((fd) => ({ field: fd.field, launched: fd.launched, through: fd.through, rms: fd.rms, centroid: fd.centroid }));
    };
    const P = parted(req, 'pos', nx * ny, job);
    if (P.part) return P.part;
    for (let at = 0; at < nx * ny; at++) {
      const i = at % nx, j = Math.floor(at / nx), fs = P.all[at];
      if (!fields.length) for (const fd of fs) fields.push([fd.field, new Array(nx * ny).fill(0), new Array(nx * ny).fill(NaN), new Array(nx * ny).fill(null).map(() => [NaN, NaN])]);
      fs.slice(0, fields.length).forEach((fd, k) => {
        const launched = typeof fd.launched === 'number' ? fd.launched : 0, through = typeof fd.through === 'number' ? fd.through : 0, at = j * nx + i;
        fields[k][1][at] = launched > 0 ? through / launched : 0;
        if (through > 0) {
          if (typeof fd.rms === 'number') fields[k][2][at] = fd.rms / fEye * (180 / Math.PI) * 60;
          if (Array.isArray(fd.centroid) && typeof fd.centroid[0] === 'number' && typeof fd.centroid[1] === 'number') fields[k][3][at] = [-Math.atan(fd.centroid[0] / fEye) * 180 / Math.PI, -Math.atan(fd.centroid[1] / fEye) * 180 / Math.PI];
        }
      });
    }
    const fin = (v) => (Number.isFinite(v) ? v : null), outFields = [];
    let summary = {};
    fields.forEach(([fv, b, blur, dir], k) => {
      let bmax = 0; for (const v of b) bmax = Math.max(bmax, v);
      const seen = []; for (let a = 0; a < b.length; a++) if (bmax > 0 && b[a] >= 0.1 * bmax && Number.isFinite(dir[a][0])) seen.push(a);
      let dx0 = Infinity, dx1 = -Infinity, dy0 = Infinity, dy1 = -Infinity;
      for (const a of seen) { dx0 = Math.min(dx0, dir[a][0]); dx1 = Math.max(dx1, dir[a][0]); dy0 = Math.min(dy0, dir[a][1]); dy1 = Math.max(dy1, dir[a][1]); }
      const swim = seen.length ? Math.hypot(dx1 - dx0, dy1 - dy0) : NaN;
      let bmin = Infinity; for (const a of seen) bmin = Math.min(bmin, b[a]);
      let half = 0; for (const v of b) if (bmax > 0 && v >= 0.5 * bmax) half++;
      const cell = (nx > 1 ? 2 * hx / (nx - 1) : 0) * (ny > 1 ? 2 * hy / (ny - 1) : 0);
      const bs = seen.map((a) => blur[a]).filter(Number.isFinite);
      let bsum = 0; for (const v of bs) bsum += v;
      const f = { field: fv, brightness: b, rms_arcmin: blur.map(fin), direction_deg: dir.map((d) => (Number.isFinite(d[0]) ? d : null)), peak_brightness: bmax,
        uniformity: seen.length ? fin(bmin / bmax) : null, swim_deg: fin(swim), half_area_mm2: half * cell, rms_arcmin_mean: fin(bs.length ? bsum / bs.length : NaN) };
      if (k === 0) summary = { uniformity: f.uniformity, swim_deg: f.swim_deg, half_area_mm2: f.half_area_mm2, rms_arcmin_mean: f.rms_arcmin_mean };
      outFields.push(f);
    });
    let ws = NaN; for (const f of outFields) if (typeof f.swim_deg === 'number') ws = Number.isNaN(ws) ? f.swim_deg : Math.max(ws, f.swim_deg);
    summary.worst_swim_deg = Number.isFinite(ws) ? ws : null;
    return { eye: { model: 'navarro', accommodation_d: acc, pupil_mm: pupil, relief_mm: relief, efl_mm: fEye, power_d: pEye }, grid: { nx, ny, half: [hx, hy], x: xs, y: ys }, fields: outFields, summary };
  }
  // ───────── color and photometry (mirrors color.rs) ─────────
  // CIE 1931 2° color-matching functions and the D65 and A illuminants, 380–780 nm in 5 nm steps (CIE 015:2018 tables).
  const CIE_X = [0.001368, 0.002236, 0.004243, 0.00765, 0.01431, 0.02319, 0.04351, 0.07763, 0.13438, 0.21477, 0.2839, 0.3285, 0.34828, 0.34806, 0.3362, 0.3187, 0.2908, 0.2511, 0.19536, 0.1421, 0.09564, 0.05795001, 0.03201, 0.0147, 0.0049, 0.0024, 0.0093, 0.0291, 0.06327, 0.1096, 0.1655, 0.2257499, 0.2904, 0.3597, 0.4334499, 0.5120501, 0.5945, 0.6784, 0.7621, 0.8425, 0.9163, 0.9786, 1.0263, 1.0567, 1.0622, 1.0456, 1.0026, 0.9384, 0.8544499, 0.7514, 0.6424, 0.5419, 0.4479, 0.3608, 0.2835, 0.2187, 0.1649, 0.1212, 0.0874, 0.0636, 0.04677, 0.0329, 0.0227, 0.01584, 0.01135916, 0.008110916, 0.005790346, 0.004109457, 0.002899327, 0.00204919, 0.001439971, 0.000999949, 0.000690079, 0.000476021, 0.000332301, 0.000234826, 0.000166151, 0.000117413, 8.3075e-05, 5.8707e-05, 4.151e-05];
  const CIE_Y = [3.9e-05, 6.4e-05, 0.00012, 0.000217, 0.000396, 0.00064, 0.00121, 0.00218, 0.004, 0.0073, 0.0116, 0.01684, 0.023, 0.0298, 0.038, 0.048, 0.06, 0.0739, 0.09098, 0.1126, 0.13902, 0.1693, 0.20802, 0.2586, 0.323, 0.4073, 0.503, 0.6082, 0.71, 0.7932, 0.862, 0.9148501, 0.954, 0.9803, 0.9949501, 1.0, 0.995, 0.9786, 0.952, 0.9154, 0.87, 0.8163, 0.757, 0.6949, 0.631, 0.5668, 0.503, 0.4412, 0.381, 0.321, 0.265, 0.217, 0.175, 0.1382, 0.107, 0.0816, 0.061, 0.04458, 0.032, 0.0232, 0.017, 0.01192, 0.00821, 0.005723, 0.004102, 0.002929, 0.002091, 0.001484, 0.001047, 0.00074, 0.00052, 0.0003611, 0.0002492, 0.0001719, 0.00012, 8.48e-05, 6e-05, 4.24e-05, 3e-05, 2.12e-05, 1.499e-05];
  const CIE_Z = [0.006450001, 0.01054999, 0.02005001, 0.03621, 0.06785001, 0.1102, 0.2074, 0.3713, 0.6456, 1.0390501, 1.3856, 1.62296, 1.74706, 1.7826, 1.77211, 1.7441, 1.6692, 1.5281, 1.28764, 1.0419, 0.8129501, 0.6162, 0.46518, 0.3533, 0.272, 0.2123, 0.1582, 0.1117, 0.07824999, 0.05725001, 0.04216, 0.02984, 0.0203, 0.0134, 0.008749999, 0.005749999, 0.0039, 0.002749999, 0.0021, 0.0018, 0.001650001, 0.0014, 0.0011, 0.001, 0.0008, 0.0006, 0.00034, 0.00024, 0.00019, 0.0001, 5e-05, 3e-05, 2e-05, 1e-05, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
  const ILL_D65 = [49.9755, 52.3118, 54.6482, 68.7015, 82.7549, 87.1204, 91.486, 92.4589, 93.4318, 90.057, 86.6823, 95.7736, 104.865, 110.936, 117.008, 117.41, 117.812, 116.336, 114.861, 115.392, 115.923, 112.367, 108.811, 109.082, 109.354, 108.578, 107.802, 106.296, 104.79, 106.239, 107.689, 106.047, 104.405, 104.225, 104.046, 102.023, 100.0, 98.1671, 96.3342, 96.0611, 95.788, 92.2368, 88.6856, 89.3459, 90.0062, 89.8026, 89.5991, 88.6489, 87.6987, 85.4936, 83.2886, 83.4939, 83.6992, 81.863, 80.0268, 80.1207, 80.2146, 81.2462, 82.2778, 80.281, 78.2842, 74.0027, 69.7213, 70.6652, 71.6091, 72.979, 74.349, 67.9765, 61.604, 65.7448, 69.8856, 72.4863, 75.087, 69.3398, 63.5927, 55.0054, 46.4182, 56.6118, 66.8054, 65.0941, 63.3828];
  const ILL_A = [9.7951, 10.8996, 12.0853, 13.3543, 14.708, 16.148, 17.6753, 19.2907, 20.995, 22.7883, 24.6709, 26.6425, 28.7027, 30.8508, 33.0859, 35.4068, 37.8121, 40.3002, 42.8693, 45.5174, 48.2423, 51.0418, 53.9132, 56.8539, 59.8611, 62.932, 66.0635, 69.2525, 72.4959, 75.7903, 79.1326, 82.5193, 85.947, 89.4124, 92.912, 96.4423, 100.0, 103.582, 107.184, 110.803, 114.436, 118.08, 121.731, 125.386, 129.043, 132.697, 136.346, 139.988, 143.618, 147.235, 150.836, 154.418, 157.979, 161.516, 165.028, 168.51, 171.963, 175.383, 178.769, 182.118, 185.429, 188.701, 191.931, 195.118, 198.261, 201.359, 204.409, 207.411, 210.365, 213.268, 216.12, 218.92, 221.667, 224.361, 227.0, 229.585, 232.115, 234.589, 237.008, 239.37, 241.675];
  const colGrid = (k) => (380 + 5 * k) * 1e-3;
  function cmf(wl) {
    const f = (wl * 1e3 - 380) / 5;
    if (!(f >= 0 && f <= 80)) return [0, 0, 0];
    const i = Math.min(Math.floor(f), 79), t = f - i, l = (a) => a[i] + (a[i + 1] - a[i]) * t;
    return [l(CIE_X), l(CIE_Y), l(CIE_Z)];
  }
  function colIlluminant(name) {
    if (name === 'D65' || name === 'd65') return ILL_D65;
    if (name === 'A' || name === 'a') return ILL_A;
    if (name === 'E' || name === 'e') return new Array(81).fill(100);
    throw new Error("unknown illuminant '" + name + "' (D65, A or E)");
  }
  function colInterp(xs, ys, u) {
    if (!xs.length) return 0;
    if (u <= xs[0]) return ys[0];
    if (u >= xs[xs.length - 1]) return ys[xs.length - 1];
    let j = 0; while (j + 1 < xs.length && xs[j + 1] < u) j++;
    const x0 = xs[j], x1 = xs[j + 1];
    if (x1 <= x0) return ys[j];
    return ys[j] + (ys[j + 1] - ys[j]) * (u - x0) / (x1 - x0);
  }
  function xyzObject(r, ill) {
    let x = 0, y = 0, z = 0, n = 0;
    for (let k = 0; k < 81; k++) { const s = ill[k]; x += s * r[k] * CIE_X[k]; y += s * r[k] * CIE_Y[k]; z += s * r[k] * CIE_Z[k]; n += s * CIE_Y[k]; }
    const kk = 100 / n; return [x * kk, y * kk, z * kk];
  }
  function colDescribe(xyz) {
    const s = xyz[0] + xyz[1] + xyz[2], [x, y] = s > 0 ? [xyz[0] / s, xyz[1] / s] : [0.3127, 0.3290];
    const d = xyz[0] + 15 * xyz[1] + 3 * xyz[2], [u, v] = d > 0 ? [4 * xyz[0] / d, 9 * xyz[1] / d] : [0.1978, 0.4683];
    const xx = xyz[0] / 100, yy = xyz[1] / 100, zz = xyz[2] / 100;
    const lin = [3.2404542 * xx - 1.5371385 * yy - 0.4985314 * zz, -0.9692660 * xx + 1.8760108 * yy + 0.0415560 * zz, 0.0556434 * xx - 0.2040259 * yy + 1.0572252 * zz];
    const inGamut = lin.every((c) => c >= -1e-4 && c <= 1 + 1e-4);
    const enc = (c) => { c = Math.min(Math.max(c, 0), 1); return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; };
    const rgb = lin.map(enc), hex = '#' + rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');
    const n = (x - 0.3320) / (0.1858 - y), cct = 449 * n * n * n + 3525 * n * n + 6823.3 * n + 5520.33;
    return { X: xyz[0], Y: xyz[1], Z: xyz[2], x, y, u_prime: u, v_prime: v, srgb: rgb, hex, in_gamut: inGamut, cct_k: cct };
  }
  function colSpectrum(v) {
    const g = (k) => (v && Array.isArray(v[k]) ? v[k].map((x) => (typeof x === 'number' ? x : NaN)) : null);
    const w = g('wl'), y = g('values');
    if (!w || !y) throw new Error('the spectrum needs wl (µm) and values');
    if (w.length !== y.length || !w.length) throw new Error("the spectrum's wl and values must have the same, non-zero length");
    if (w.concat(y).some((x) => !Number.isFinite(x)) || w.some((x, i) => i > 0 && x <= w[i - 1])) throw new Error("the spectrum's wavelengths must increase and all values be finite");
    return [w, y];
  }
  function colourCmd(req) {
    const [w, y] = colSpectrum(req.spectrum), kind = typeof req.kind === 'string' ? req.kind : 'reflectance', s = [];
    for (let k = 0; k < 81; k++) s.push(colInterp(w, y, colGrid(k)));
    if (kind === 'reflectance' || kind === 'transmittance') { const o = colDescribe(xyzObject(s, colIlluminant(typeof req.illuminant === 'string' ? req.illuminant : 'D65'))); o.kind = kind; return o; }
    if (kind === 'emission') {
      let x = 0, yy = 0, z = 0, tot = 0;
      for (let k = 0; k < 81; k++) { x += s[k] * CIE_X[k]; yy += s[k] * CIE_Y[k]; z += s[k] * CIE_Z[k]; tot += s[k]; }
      const sc = yy > 0 ? 100 / yy : 0, o = colDescribe([x * sc, yy * sc, z * sc]);
      o.kind = 'emission'; o.luminous_efficacy_lm_per_w = tot > 0 ? 683 * yy / tot : 0; return o;
    }
    throw new Error("unknown spectrum kind '" + kind + "' (reflectance, transmittance, emission)");
  }
  function coatingColourCmd(req) {
    if (!req.coating) throw new Error('bad coating_colour request: missing coating');
    const ill = colIlluminant(typeof req.illuminant === 'string' ? req.illuminant : 'D65');
    const angles = Array.isArray(req.aoi_deg) ? req.aoi_deg.filter((v) => typeof v === 'number') : typeof req.aoi_deg === 'number' ? [req.aoi_deg] : [0];
    if (!angles.length || angles.length > 90 || angles.some((a) => !(a >= 0 && a < 90))) throw new Error('aoi_deg: one to 90 angles from 0 to 90°');
    const out = [];
    for (const a of angles) {
      const r = [], t = [], th = a / deg;
      for (let k = 0; k < 81; k++) {
        const wl = colGrid(k), rc = coatApplyEnv(resolveCoating(req.coating, wl), req.environment);
        const f = evalCoating(rc, index(req.n_in, wl), index(req.n_out, wl), [Math.sin(th), 0, Math.cos(th)], null);
        r.push(0.5 * (filmR(f, ONE, ZERO) + filmR(f, ZERO, ONE))); t.push(0.5 * (filmT(f, ONE, ZERO) + filmT(f, ZERO, ONE)));
      }
      const rd = colDescribe(xyzObject(r, ill)), td = colDescribe(xyzObject(t, ill));
      rd.mean = r.reduce((p, q) => p + q, 0) / 81; td.mean = t.reduce((p, q) => p + q, 0) / 81;
      out.push({ aoi_deg: a, reflected: rd, transmitted: td });
    }
    return { angles: out, illuminant: typeof req.illuminant === 'string' ? req.illuminant : 'D65' };
  }
  // ───────── design report (mirrors report.rs) ─────────
  const REP_SECTIONS = ['summary', 'requirements', 'layout', 'prescription', 'spots', 'mtf', 'aberrations', 'field', 'polarization', 'tolerance', 'drawing', 'comments'];
  const REP_PAL = ['#2563eb', '#d97706', '#059669', '#db2777', '#7c3aed', '#0891b2'];
  const repEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const repFx = (v, d) => { if (typeof v !== 'number' || !Number.isFinite(v)) return '—'; const s = v.toFixed(d); return /^-[0.]*$/.test(s) ? s.slice(1) : s; };
  const repNum = (v) => (typeof v === 'number' ? v : undefined);
  function repStep(span, n) { if (!(span > 0)) return 1; const raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; }
  const repTick = (v, st) => repFx(v, st >= 1 ? 0 : Math.floor(-Math.floor(Math.log10(st))));
  const f1 = (x) => x.toFixed(1), f2 = (x) => x.toFixed(2);
  function repChart(series, xlabel, ylabel, ylim) {
    const w = 520, h = 240, ml = 52, mr = 12, mt = 10, mb = 38;
    const xs = series.flatMap((s) => s.x).filter(Number.isFinite), ys = series.flatMap((s) => s.y).filter(Number.isFinite);
    if (!xs.length || !ys.length) return '<p class="note">No data.</p>';
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0, y1;
    if (ylim) [y0, y1] = ylim; else { y0 = Math.min(...ys); y1 = Math.max(...ys); const pad = y1 > y0 ? (y1 - y0) * 0.08 : Math.max(Math.abs(y0), 1e-3) * 0.1; y0 -= pad; y1 += pad; }
    const px = (x) => ml + (x - x0) / (x1 > x0 ? x1 - x0 : 1) * (w - ml - mr), py = (y) => mt + (1 - (y - y0) / (y1 > y0 ? y1 - y0 : 1)) * (h - mt - mb);
    let s = '<svg class="chart" viewBox="0 0 ' + w + ' ' + h + '" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica, Arial, sans-serif" font-size="10">';
    const ys_ = repStep(y1 - y0, 5);
    for (let v = Math.ceil(y0 / ys_ - 1e-9) * ys_; v <= y1 + 1e-9 * Math.abs(ys_); v += ys_) s += '<line x1="' + ml + '" x2="' + f1(w - mr) + '" y1="' + f1(py(v)) + '" y2="' + f1(py(v)) + '" stroke="#e5e7eb"/><text x="' + f1(ml - 5) + '" y="' + f1(py(v) + 3) + '" text-anchor="end" fill="#6b7280">' + repTick(v, ys_) + '</text>';
    const xs_ = repStep(x1 - x0, 6);
    for (let v = Math.ceil(x0 / xs_ - 1e-9) * xs_; v <= x1 + 1e-9 * Math.abs(xs_); v += xs_) s += '<text x="' + f1(px(v)) + '" y="' + f1(h - mb + 13) + '" text-anchor="middle" fill="#6b7280">' + repTick(v, xs_) + '</text>';
    s += '<line x1="' + ml + '" x2="' + f1(w - mr) + '" y1="' + f1(h - mb) + '" y2="' + f1(h - mb) + '" stroke="#9ca3af"/>';
    s += '<text x="' + f1((ml + w - mr) / 2) + '" y="' + f1(h - 6) + '" text-anchor="middle" fill="#374151">' + repEsc(xlabel) + '</text>';
    s += '<text transform="translate(11 ' + f1((mt + h - mb) / 2) + ') rotate(-90)" text-anchor="middle" fill="#374151">' + repEsc(ylabel) + '</text>';
    for (const se of series) {
      let d = '', pen = false;
      se.x.forEach((x, i) => { const y = se.y[i]; if (!(Number.isFinite(x) && Number.isFinite(y))) { pen = false; return; } d += (pen ? ' L' : ' M') + f1(px(x)) + ' ' + f1(py(Math.min(Math.max(y, y0), y1))); pen = true; });
      s += '<path d="' + d.trim() + '" fill="none" stroke="' + se.color + '" stroke-width="1.6"' + (se.dash ? ' stroke-dasharray="5 3"' : '') + '/>';
    }
    s += '</svg>';
    return s + '<div class="legend">' + series.map((se) => '<span><i style="border-color:' + se.color + (se.dash ? ';border-top-style:dashed' : '') + '"></i>' + repEsc(se.name) + '</span>').join('') + '</div>';
  }
  function repMat(m) {
    if (m && typeof m === 'object') {
      if (m.Catalog) return m.Catalog.name || '?';
      if (m.Constant) { const n = typeof m.Constant.n === 'number' ? m.Constant.n : 1, k = typeof m.Constant.k === 'number' ? m.Constant.k : 0; return n === 1 && k === 0 ? 'air' : k !== 0 ? 'n=' + repFx(n, 4) + ' k=' + repFx(k, 4) : 'n=' + repFx(n, 4); }
      if (m.Thermal) return repMat(m.Thermal.base);
      const k = Object.keys(m)[0];
      if (k !== undefined) return m[k] && typeof m[k].name === 'string' ? m[k].name : k;
    }
    return typeof m === 'string' ? m : '?';
  }
  function repLayout(lay, rays) {
    const pts = [], surf = lay.surfaces || [];
    const prof = (s) => (s.profile_y || []).map((p) => [p[2], p[1]]);
    for (const s of surf) pts.push(...prof(s));
    const rl = rays && rays.rays ? rays.rays : [];
    for (const r of rl) (r.points || []).slice(1).forEach((p) => pts.push([p[2], p[1]]));
    if (!pts.length) return '<p class="note">Nothing to draw.</p>';
    let z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [z, y] of pts) { z0 = Math.min(z0, z); z1 = Math.max(z1, z); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const w = 680, h = 300, pad = 16, sc = Math.min((w - 2 * pad) / Math.max(z1 - z0, 1e-9), (h - 2 * pad) / Math.max(y1 - y0, 1e-9)), cz = (z0 + z1) / 2, cy = (y0 + y1) / 2;
    const tx = (z) => w / 2 + (z - cz) * sc, ty = (y) => h / 2 - (y - cy) * sc;
    const path = (arr) => arr.map(([z, y], k) => (k ? ' L' : 'M') + f1(tx(z)) + ' ' + f1(ty(y))).join('');
    let s = '<svg class="layout" viewBox="0 0 ' + w + ' ' + h + '" xmlns="http://www.w3.org/2000/svg">';
    for (let i = 0; i + 1 < surf.length; i++) {
      const n = typeof surf[i].n_after === 'number' ? surf[i].n_after : 1;
      if (Math.abs(n - (typeof lay.n_ambient === 'number' ? lay.n_ambient : 1)) < 1e-6 || surf[i].mirror === true) continue;
      const a = prof(surf[i]), b = prof(surf[i + 1]);
      if (!a.length || !b.length) continue;
      s += '<path d="' + path(a.concat(b.slice().reverse())) + ' Z" fill="#dbeafe" stroke="none"/>';
    }
    for (const r of rl) s += '<path d="' + path((r.points || []).map((p) => [p[2], p[1]])) + '" fill="none" stroke="' + REP_PAL[(r.field_index || 0) % REP_PAL.length] + '" stroke-width="0.7" opacity="0.8"/>';
    for (const sf of surf) s += '<path d="' + path(prof(sf)) + '" fill="none" stroke="' + (sf.mirror === true ? '#111827' : '#374151') + '" stroke-width="1.2"/>';
    const bar = repStep((z1 - z0) / 4, 1);
    s += '<line x1="' + pad + '" x2="' + f1(pad + bar * sc) + '" y1="' + f1(h - 8) + '" y2="' + f1(h - 8) + '" stroke="#111827" stroke-width="2"/><text x="' + pad + '" y="' + f1(h - 12) + '" font-size="10" font-family="Helvetica, Arial, sans-serif" fill="#374151">' + repTick(bar, bar) + ' mm</text>';
    return s + '</svg>';
  }
  function repSpots(sp) {
    let out = '<div class="spots">';
    (sp.fields || []).forEach((fd, fi) => {
      const pts = (fd.points || []).filter((p) => typeof p[0] === 'number' && typeof p[1] === 'number').map((p) => [p[0], p[1]]);
      let r = typeof fd.airy === 'number' ? fd.airy : 0;
      for (const [x, y] of pts) r = Math.max(r, Math.hypot(x, y));
      r = r > 0 ? r * 1.1 : 1e-3;
      const w = 150, c = 75, k = 65 / r;
      let s = '<figure><svg viewBox="0 0 ' + w + ' ' + w + '" xmlns="http://www.w3.org/2000/svg"><rect x="0.5" y="0.5" width="149" height="149" fill="none" stroke="#e5e7eb"/>';
      if (typeof fd.airy === 'number' && fd.airy > 0) s += '<circle cx="' + c + '" cy="' + c + '" r="' + f2(fd.airy * k) + '" fill="none" stroke="#9ca3af" stroke-dasharray="3 2"/>';
      for (const [x, y] of pts) s += '<circle cx="' + f2(c + x * k) + '" cy="' + f2(c - y * k) + '" r="1.2" fill="' + REP_PAL[fi % REP_PAL.length] + '"/>';
      const fl = (fd.field || []).map((v) => repFx(v, 2)).join(', ');
      s += '</svg><figcaption>Field ' + (fi + 1) + ' (' + fl + ')<br>RMS ' + repFx(typeof fd.rms === 'number' ? fd.rms * 1e3 : undefined, 2) + ' µm · GEO ' + repFx(typeof fd.geo === 'number' ? fd.geo * 1e3 : undefined, 2) + ' µm<br>box ' + repFx(2 * r * 1e3, 1) + ' µm</figcaption></figure>';
      out += s;
    });
    return out + '</div><p class="note">Spots about each field\'s centroid; the dashed circle is the Airy radius.</p>';
  }
  const repTable = (head, rows) => '<table><thead><tr>' + head.map((x) => '<th>' + repEsc(x) + '</th>').join('') + '</tr></thead><tbody>' + rows.map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  const REP_CSS = "body{font:13px/1.45 Helvetica,Arial,sans-serif;color:#111827;max-width:900px;margin:24px auto;padding:0 24px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:26px 0 8px;padding-bottom:4px;border-bottom:1px solid #d1d5db;break-after:avoid}.meta{color:#6b7280;margin-bottom:10px}table{border-collapse:collapse;width:100%;font-size:12px;margin:6px 0}th,td{border-bottom:1px solid #e5e7eb;padding:3px 6px;text-align:right}th:first-child,td:first-child{text-align:left}th{color:#374151;font-weight:600;background:#f9fafb}svg.layout{width:100%;height:auto;border:1px solid #e5e7eb}svg.chart{width:100%;max-width:620px;height:auto}.legend{font-size:11px;color:#374151;display:flex;gap:14px;flex-wrap:wrap}.legend i{display:inline-block;width:18px;border-top:2px solid;margin-right:5px;vertical-align:middle}.spots{display:flex;flex-wrap:wrap;gap:10px}.spots figure{margin:0;width:150px;font-size:11px;text-align:center}.note{color:#6b7280;font-size:11.5px}.err{color:#b91c1c}.ok{color:#047857}.bad{color:#b91c1c}.tiles{display:flex;flex-wrap:wrap;gap:8px}.tile{border:1px solid #e5e7eb;border-radius:6px;padding:6px 10px;min-width:120px}.tile b{display:block;font-size:16px}.tile span{color:#6b7280;font-size:11px}section{break-inside:auto}.drawing svg{width:100%;height:auto;border:1px solid #e5e7eb}.pb{break-before:page}button.print{float:right;font:12px Helvetica,Arial,sans-serif;padding:5px 10px}@media print{button.print{display:none}body{margin:0;max-width:none}}";
  const REP_HEAD = { summary: 'Summary', layout: 'Layout', prescription: 'Prescription', spots: 'Spot diagrams', mtf: 'Modulation transfer function', aberrations: 'Third-order aberrations', field: 'Field curvature and distortion', polarization: 'Polarization across the pupil', tolerance: 'Tolerancing', drawing: 'Element drawings', requirements: 'Requirements', comments: 'Comments' };
  const REP_CRIT = { rms_spot_um: 'RMS spot, µm', rms_spot_worst_um: 'RMS spot, worst field, µm', wavefront_rms_worst_waves: 'RMS wavefront, worst field, waves', mtf: 'MTF, worst field', retardance_rms_deg: 'RMS retardance, °', diattenuation_mean: 'mean diattenuation', leak_mean: 'mean cross-polarized leak', transmission_mean: 'mean transmission' };
  function reportCmd(req) {
    const p = req.prescription;
    if (!p || typeof p !== 'object') throw new Error('bad report request: missing prescription');
    if (!Array.isArray(p.rows)) throw new Error('bad report request: the prescription has no rows');
    const rows = p.rows, wl = typeof req.wl === 'number' ? req.wl : 0.55;
    const sections = Array.isArray(req.sections) ? req.sections.filter((x) => typeof x === 'string') : REP_SECTIONS.slice();
    for (const s of sections) if (!REP_SECTIONS.includes(s)) throw new Error("unknown report section '" + s + "' (" + REP_SECTIONS.join(', ') + ')');
    const base = (cmd) => { const r = { cmd, prescription: p, wl }; for (const k of ['wavelengths', 'source', 'polarization']) if (req[k] !== undefined && req[k] !== null) r[k] = req[k]; return r; };
    const run = (r) => { const o = call(JSON.parse(JSON.stringify(r))); if (o && typeof o.error === 'string') throw new Error(o.error); return o; };
    const tryRun = (r) => { try { return run(r); } catch (e) { return null; } };
    const title = typeof req.title === 'string' ? req.title : (typeof p.name === 'string' && p.name ? p.name : 'Optical design');
    const wls = Array.isArray(req.wavelengths) && req.wavelengths.filter((v) => typeof v === 'number').length ? req.wavelengths.filter((v) => typeof v === 'number') : [wl];
    const src = req.source || {};
    let body = '';
    const errors = {}, done = [];
    for (const sec of sections) {
      let html;
      try {
        if (sec === 'summary') {
          const fo = tryRun(base('first_order'));
          let track = 0; for (let i = 0; i < rows.length - 1; i++) track += typeof rows[i].thickness === 'number' ? rows[i].thickness : 0;
          const sp = tryRun(base('spots')), nfields = Array.isArray(src.fields) ? src.fields.length : 1;
          const tile = (label, v, unit) => '<div class="tile"><span>' + repEsc(label) + '</span><b>' + v + '</b><span>' + repEsc(unit) + '</span></div>';
          let t = '<div class="tiles">';
          t += tile('Effective focal length', repFx(fo ? repNum(fo.efl) : undefined, 3), 'mm');
          t += tile('Back focus beyond the image surface', repFx(fo ? repNum(fo.bfl) : undefined, 3), 'mm (paraxial)');
          t += tile('Track', repFx(track, 2), 'mm, first vertex to image');
          if (sp) {
            const fs = sp.fields || [];
            let worst = NaN; for (const x of fs) if (typeof x.rms === 'number') worst = Number.isNaN(worst) ? x.rms : Math.max(worst, x.rms);
            t += tile('RMS spot, worst field', repFx(worst * 1e3, 2), 'µm');
            if (fs.length && typeof fs[0].na === 'number') t += tile('Image-space NA', repFx(fs[0].na, 4), 'f/' + repFx(1 / (2 * fs[0].na), 2) + ' working');
          }
          t += tile('Surfaces', String(rows.length), nfields + ' field(s), ' + wls.length + ' wavelength(s)');
          t += '</div>';
          const wtxt = wls.map((w) => repFx(w * 1e3, 1) + ' nm').join(', ');
          const srcTxt = src.kind === 'collimated' ? 'collimated beam, radius ' + repFx(repNum(src.radius), 3) + ' mm, fields ' + (Array.isArray(src.fields) ? src.fields.map((q) => '(' + repFx(q[0], 2) + '°, ' + repFx(q[1], 2) + '°)').join(' ') : '') : typeof src.kind === 'string' ? src.kind : 'default';
          html = t + '<p>Wavelengths: ' + wtxt + '. Source: ' + repEsc(srcTxt) + '.</p>';
        } else if (sec === 'layout') {
          const lay = run(base('layout')), tr = base('trace');
          if (tr.source && typeof tr.source === 'object') tr.source = Object.assign({}, tr.source, { pattern: 'fan_y', n: 7 }); else { tr.pattern = 'fan_y'; tr.n = 7; }
          const rays = tryRun(tr) || {};
          html = repLayout(lay, rays) + '<p class="note">Meridional section (y–z), rays of each field in its own color, shaded glass.</p>';
        } else if (sec === 'prescription') {
          const rr = rows.map((r, i) => {
            const rad = typeof r.radius === 'number' && Number.isFinite(r.radius) && r.radius !== 0 ? repFx(r.radius, 4) : '∞', extra = [];
            if (typeof r.conic === 'number' && r.conic !== 0) extra.push('k ' + repFx(r.conic, 5));
            if (Array.isArray(r.asphere) && r.asphere.length) extra.push('asphere (' + r.asphere.length + ' terms)');
            if (r.mirror === true) extra.push('mirror');
            if (typeof r.surface_mode === 'string' && r.surface_mode !== 'auto') extra.push(r.surface_mode);
            if (r.nonsequential === true) extra.push('non-sequential');
            const coat = r.coating && typeof r.coating.name === 'string' && r.coating.name ? repEsc(r.coating.name) : r.coating && Array.isArray(r.coating.items) && r.coating.items.length ? 'yes' : '—';
            const ml = Array.isArray(req.material_names) && typeof req.material_names[i] === 'string' ? req.material_names[i] : repMat(r.material);
            return [(i + 1) + ' ' + repEsc(typeof r.name === 'string' ? r.name : ''), rad, repFx(repNum(r.thickness), 4), repEsc(ml), repFx(repNum(r.semi_diameter), 3), coat, repEsc(extra.join(', '))];
          });
          html = repTable(['Surface', 'Radius (mm)', 'Thickness (mm)', 'Material after', 'Semi-diameter (mm)', 'Coating', 'Notes'], rr);
        } else if (sec === 'spots') html = repSpots(run(base('spots')));
        else if (sec === 'mtf') {
          const nf = Math.max(Array.isArray(src.fields) ? src.fields.length : 1, 1), store = [];
          let cutoff;
          for (let fi = 0; fi < Math.min(nf, REP_PAL.length); fi++) {
            const r = base('mtf'); r.field_index = fi; r.n = 25; r.m = 128;
            if (req.mtf && typeof req.mtf.nu_max === 'number') r.nu_max = req.mtf.nu_max;
            const o = run(r); cutoff = repNum(o.cutoff);
            const g = (k) => (Array.isArray(o[k]) ? o[k].map((v) => (typeof v === 'number' ? v : NaN)) : []);
            store.push([g('nu'), g('tangential'), g('sagittal')]);
          }
          const series = [];
          store.forEach(([nu, t, s2], fi) => { series.push({ name: 'field ' + (fi + 1) + ' T', x: nu, y: t, color: REP_PAL[fi], dash: false }); series.push({ name: 'field ' + (fi + 1) + ' S', x: nu, y: s2, color: REP_PAL[fi], dash: true }); });
          html = repChart(series, 'Spatial frequency (cycles/mm)', 'MTF', [0, 1]) + '<p class="note">Polychromatic diffraction MTF (tangential solid, sagittal dashed); incoherent cutoff ' + repFx(cutoff, 1) + ' cycles/mm.</p>';
        } else if (sec === 'aberrations') {
          const s2 = run(base('seidel')), w = s2.wavefront_waves || {}, t = s2.transverse_mm || {}, um = (v) => (typeof v === 'number' ? v * 1e3 : undefined);
          const names = [['W040', 'Spherical', 'spherical'], ['W131', 'Coma', 'coma_tangential'], ['W222', 'Astigmatism', 'astigmatism'], ['W220', 'Field curvature (Petzval)', 'petzval'], ['W311', 'Distortion', 'distortion']];
          const rr = names.map(([k, n, tk]) => [n, k, repFx(repNum(w[k]), 4), repFx(um(t[tk]), 3)]);
          rr.push(['Axial color', 'W020 (Δλ)', repFx(repNum(w.W020), 4), repFx(um(t.axial_color), 3)]);
          rr.push(['Lateral color', 'W111 (Δλ)', repFx(repNum(w.W111), 4), repFx(um(t.lateral_color), 3)]);
          html = repTable(['Aberration', 'Coefficient', 'Waves', 'Transverse (µm)'], rr) + '<p class="note">Third-order (Seidel) sums at the edge of the field and pupil: wavefront coefficients in waves and transverse aberrations in µm. Distortion ' + repFx(repNum(s2.distortion_percent), 4) + ' %.</p>';
        } else if (sec === 'field') {
          const o = run(base('field_curves')), x = (o.fields || []).map((v) => (typeof v === 'number' ? v : NaN)), cv = o.curves || [];
          const g = (c, k) => (Array.isArray(c[k]) ? c[k].map((v) => (typeof v === 'number' ? v : NaN)) : []);
          const s1 = [], s2 = [];
          cv.slice(0, REP_PAL.length).forEach((c, k) => {
            const lab = repFx(typeof c.wl === 'number' ? c.wl * 1e3 : undefined, 0) + ' nm';
            s1.push({ name: lab + ' T', x, y: g(c, 'tangential'), color: REP_PAL[k], dash: false }); s1.push({ name: lab + ' S', x, y: g(c, 'sagittal'), color: REP_PAL[k], dash: true });
            s2.push({ name: lab, x, y: g(c, 'distortion_percent'), color: REP_PAL[k], dash: false });
          });
          html = repChart(s1, 'Field (deg)', 'Focus shift (mm)', null) + repChart(s2, 'Field (deg)', 'Distortion (%)', null) + '<p class="note">Focus position of tangential and sagittal fans (mm along the axis from the image surface) and real-ray distortion against field angle.</p>';
        } else if (sec === 'polarization') {
          const r = base('pupil'); r.n = 11;
          const pts = run(r).points || [];
          const stat = (k) => { const v = pts.filter((q) => q.ok === true).map((q) => q[k]).filter((x) => typeof x === 'number' && Number.isFinite(x)); if (!v.length) return [NaN, NaN, NaN]; let s3 = 0; for (const x of v) s3 += x; return [v.reduce((a, b) => Math.min(a, b), Infinity), s3 / v.length, v.reduce((a, b) => Math.max(a, b), -Infinity)]; };
          const rr = [['transmission', 'Transmission, unpolarized', 4], ['diattenuation', 'Diattenuation', 5], ['retardance_deg', 'Retardance (°)', 4]].map(([k, n, d]) => { const [a, b, c2] = stat(k); return [n, repFx(a, d), repFx(b, d), repFx(c2, d)]; });
          html = repTable(['Quantity', 'min', 'mean', 'max'], rr) + '<p class="note">Over an 11 × 11 grid across the pupil of the first field (polarization ray tracing through every coating and interface).</p>';
        } else if (sec === 'tolerance') {
          const r = base('tolerance');
          if (req.tolerance && typeof req.tolerance === 'object' && !Array.isArray(req.tolerance)) Object.assign(r, req.tolerance);
          if (r.monte_carlo === undefined) r.monte_carlo = { trials: 30 };
          const o = run(r), ps = (o.perturbations || []).slice();
          ps.sort((a, b) => Math.abs(typeof b.worst === 'number' ? b.worst : 0) - Math.abs(typeof a.worst === 'number' ? a.worst : 0));
          const rr = ps.slice(0, 12).map((q) => [repEsc(q.kind || '') + ' on surface ' + (typeof q.row === 'number' ? q.row + 1 : 0), repFx(repNum(q.tolerance), 4), repFx(repNum(q.delta_minus), 3), repFx(repNum(q.delta_plus), 3)]);
          const mc = o.monte_carlo || {}, cn = typeof o.criterion === 'string' ? o.criterion : 'rms_spot_um', crit = REP_CRIT[cn] || cn, falls = cn === 'transmission_mean' || cn === 'mtf', tail = falls ? ((mc.metrics || {})[cn] || {}).p10 : mc.p90;
          html = '<div class="tiles"><div class="tile"><span>Nominal</span><b>' + repFx(repNum(o.nominal), 3) + '</b><span>' + repEsc(crit) + '</span></div><div class="tile"><span>RSS estimate</span><b>' + repFx(repNum(o.estimated), 3) + '</b><span>' + repEsc(crit) + '</span></div><div class="tile"><span>Monte Carlo ' + (falls ? 10 : 90) + ' %</span><b>' + repFx(repNum(tail), 3) + '</b><span>' + (Number.isInteger(mc.trials) ? mc.trials : 0) + ' trials, compensator ' + repEsc(typeof o.compensator === 'string' ? o.compensator : 'none') + '</span></div></div>' +
            repTable(['Perturbation', 'Tolerance', 'Δ for −', 'Δ for +'], rr) + '<p class="note">Largest sensitivities: change in the criterion for − and + tolerance.</p>';
        } else if (sec === 'requirements') {
          const r = base('metrics'); r.requirements = req.requirements;
          const o = run(r), rq = Array.isArray(o.requirements) ? o.requirements : [];
          const sig = (v) => (typeof v === 'number' && Math.abs(v) >= 100 ? repFx(v, 2) : typeof v === 'number' && Math.abs(v) >= 1 ? repFx(v, 4) : repFx(repNum(v), 6));
          if (!rq.length) html = '<p class="note">No requirements are set for this design.</p>';
          else html = '<p class="note">' + (Number.isInteger(o.passed) ? o.passed : 0) + ' of ' + rq.length + ' requirements met.</p>' + repTable(['Requirement', 'Target', 'Value', 'Margin', ''], rq.map((q) => {
            const u = typeof q.unit === 'string' ? q.unit : '';
            return [repEsc(typeof q.label === 'string' ? q.label : ''), repEsc((typeof q.target === 'string' ? q.target : '') + (u ? ' ' + u : '')), sig(q.value), sig(q.margin), q.pass === true ? '<b class="ok">pass</b>' : q.pass === false ? '<b class="bad">fail</b>' : '—'];
          }));
        } else if (sec === 'comments') {
          const cs = Array.isArray(req.comments) ? req.comments : [];
          const st = (v, d) => (typeof v === 'string' ? v : d);
          html = !cs.length ? '<p class="note">No comments.</p>' : repTable(['On', 'Comment', 'By', ''], cs.map((c) => [repEsc(st(c && c.target, 'Design')), repEsc(st(c && c.text, '')), repEsc([st(c && c.author, ''), st(c && c.time, '')].filter((x) => x).join(', ')), c && c.resolved === true ? 'resolved' : 'open']));
        } else if (sec === 'drawing') {
          const dbase = () => { const r = base('drawing'); if (req.drawing && typeof req.drawing === 'object' && !Array.isArray(req.drawing)) Object.assign(r, req.drawing); if (Array.isArray(req.material_names)) r.material_names = req.material_names; return r; };
          const o = run(dbase()), n = Array.isArray(o.elements) ? o.elements.length : 0;
          let s3 = '';
          for (let e = 0; e < Math.min(n, 8); e++) { const r = dbase(); r.element = e; const d = tryRun(r); if (d && typeof d.svg === 'string') s3 += '<div class="drawing">' + d.svg + '</div>'; }
          html = s3 || '<p class="note">No lens elements to draw.</p>';
        }
        body += '<section><h2' + (sec === 'drawing' ? ' class="pb"' : '') + '>' + REP_HEAD[sec] + '</h2>' + html + '</section>';
      } catch (e) {
        const msg = String(e && e.message ? e.message : e);
        body += '<section><h2' + (sec === 'drawing' ? ' class="pb"' : '') + '>' + REP_HEAD[sec] + '</h2><p class="err">Not available: ' + repEsc(msg) + '</p></section>';
        errors[sec] = msg;
      }
      done.push(sec);
    }
    const meta = [typeof req.date === 'string' && req.date ? repEsc(req.date) : '', typeof req.author === 'string' && req.author ? repEsc(req.author) : '', 'Polartrace ' + handlers.version().version].filter((x) => x);
    const notes = typeof req.notes === 'string' && req.notes ? '<p>' + repEsc(req.notes) + '</p>' : '';
    const t = repEsc(title);
    const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + t + '</title><style>' + REP_CSS + '</style></head><body><button class="print" onclick="window.print()">Print / save as PDF</button><h1>' + t + '</h1><div class="meta">' + meta.join(' · ') + '</div>' + notes + body + '</body></html>';
    return { html, sections: done, errors };
  }
  // ───────── coating environment and standing-wave field (mirrors coatfield.rs) ─────────
  const COAT_NW = 1.333;
  const coatProps = (v) => ({ packing: v && typeof v.packing === 'number' ? Math.min(Math.max(v.packing, 0), 1) : 1, dndt: v && typeof v.dndt === 'number' ? v.dndt : 0, cte: v && typeof v.cte === 'number' ? v.cte : 0 });
  function coatApplyEnv(rc, env) {
    if (!env || !rc.isotropic) return rc;
    const dt = (typeof env.temperature_c === 'number' ? env.temperature_c : 20) - (typeof env.reference_c === 'number' ? env.reference_c : 20);
    const w = Math.min(Math.max((typeof env.humidity === 'number' ? env.humidity : 0) / 100, 0), 1), split = typeof env.split_n === 'number' ? env.split_n : 1.8;
    const hi = coatProps(env.high), lo = coatProps(env.low), over = Array.isArray(env.layers) ? env.layers : null;
    rc = Object.assign({}, rc, { iso: rc.iso.map((l, i) => {
      const o = over && over[i] && typeof over[i] === 'object' ? coatProps(over[i]) : l.n[0] > split ? hi : lo;
      const n2 = add(mul(l.n, l.n), [(1 - o.packing) * w * (COAT_NW * COAT_NW - 1), 0]);
      return { n: add(sqrtForward(n2), [o.dndt * dt, 0]), d: l.d * (1 + o.cte * dt) };
    }) });
    return rc;
  }
  const ccs = (z) => { const ch = Math.cosh(z[1]), sh = Math.sinh(z[1]); return [[Math.cos(z[0]) * ch, -Math.sin(z[0]) * sh], [Math.sin(z[0]) * ch, Math.cos(z[0]) * sh]]; };
  function coatingField(req) {
    if (!req.coating) throw new Error('bad coating_field request: missing coating');
    const wl = typeof req.wl === 'number' ? req.wl : 0.55, aoi = typeof req.aoi_deg === 'number' ? req.aoi_deg : 0, pol = typeof req.pol === 'string' ? req.pol : 's';
    if (!['s', 'p', 'u'].includes(pol)) throw new Error("unknown polarization '" + pol + "' (s, p or u for unpolarized)");
    const pts = Math.min(Math.max(Number.isInteger(req.points) ? req.points : 40, 2), 1000);
    const ambNm = Math.max(typeof req.ambient_nm === 'number' ? req.ambient_nm : 150, 0), subNm = Math.max(typeof req.substrate_nm === 'number' ? req.substrate_nm : 150, 0);
    let rc = resolveCoating(req.coating, wl);
    if (!rc.isotropic) throw new Error('the field profile needs an isotropic coating');
    rc = coatApplyEnv(rc, req.environment);
    const n0 = index(req.n_in, wl), ns = index(req.n_out, wl), alpha = n0[0] * Math.sin(aoi / deg), a2 = [alpha * alpha, 0], k0 = 2 * Math.PI / (wl * 1000);
    const nl = rc.iso.length, tops = [0];
    for (let j = 0; j < nl; j++) tops.push(tops[j] + rc.iso[j].d);
    const total = tops[nl], pols = pol === 's' ? [0] : pol === 'p' ? [1] : [0, 1];
    const z = [], na = ambNm > 0 ? pts : 0, nsub = subNm > 0 ? pts : 0;
    for (let k = 0; k < na; k++) z.push(-ambNm + ambNm * k / na);
    for (let j = 0; j < nl; j++) for (let k = 0; k <= pts; k++) z.push(tops[j] + rc.iso[j].d * k / pts);
    for (let k = 1; k <= nsub; k++) z.push(total + subNm * k / nsub);
    const e2 = new Array(z.length).fill(0), layAbs = new Array(nl).fill(0), wsum = pols.length;
    let rr = 0, tt = 0;
    for (const pp of pols) {
      const eta = (n, q) => (pp === 0 ? q : div(mul(n, n), q));
      const q0 = qFloor(sub(mul(n0, n0), a2)), qs = qFloor(sub(mul(ns, ns), a2)), eta0 = eta(n0, q0), etas = eta(ns, qs);
      const bot = new Array(nl), ql = new Array(nl), el = new Array(nl);
      let e = [1, 0], hh = etas;
      for (let j = nl - 1; j >= 0; j--) {
        const l = rc.iso[j], q = qFloor(sub(mul(l.n, l.n), a2)), et = eta(l.n, q);
        ql[j] = q; el[j] = et; bot[j] = [e, hh];
        const [cs, sn] = ccs(sc(q, k0 * l.d));
        const ne = sub(mul(cs, e), mul(div(mul(I, sn), et), hh)), nh = add(mul(neg(mul(mul(I, et), sn)), e), mul(cs, hh));
        e = ne; hh = nh;
      }
      const eT = e, hT = hh;
      const a0 = div(add(mul(eta0, eT), hT), sc(eta0, 2)), b0 = div(sub(mul(eta0, eT), hT), sc(eta0, 2));
      const inc = pp === 0 ? abs2(a0) : abs2(a0) * abs2(div(n0, q0)), flux0 = eta0[0] * abs2(a0);
      rr += abs2(div(b0, a0)) / wsum; tt += etas[0] / flux0 / wsum;
      const tot = (e_, h_, et, q) => {
        if (pp === 0) return abs2(e_);
        const hv = div(h_, et), a = sc(add(e_, hv), 0.5), b = sc(sub(e_, hv), 0.5);
        return abs2(add(a, b)) + (alpha * alpha / abs2(q)) * abs2(sub(a, b));
      };
      const up = (e_, h_, et, q, u) => { const [cs, sn] = ccs(sc(q, k0 * u)); return [sub(mul(cs, e_), mul(div(mul(I, sn), et), h_)), add(mul(neg(mul(mul(I, et), sn)), e_), mul(cs, h_))]; };
      let idx = 0;
      for (let k = 0; k < na; k++) { const [e_, h_] = up(eT, hT, eta0, q0, -z[k]); e2[idx++] += tot(e_, h_, eta0, q0) / inc / wsum; }
      for (let j = 0; j < nl; j++) {
        const d = rc.iso[j].d, [eb, hb] = bot[j];
        for (let k = 0; k <= pts; k++) { const depth = d * k / pts, [e_, h_] = up(eb, hb, el[j], ql[j], d - depth); e2[idx++] += tot(e_, h_, el[j], ql[j]) / inc / wsum; }
        const [et_, ht_] = up(eb, hb, el[j], ql[j], d);
        layAbs[j] += (mul(et_, conj(ht_))[0] - mul(eb, conj(hb))[0]) / flux0 / wsum;
      }
      for (let k = 1; k <= nsub; k++) { const s = subNm * k / nsub, e_ = cexp(mul(I, sc(qs, k0 * s))); e2[idx++] += tot(e_, mul(etas, e_), etas, qs) / inc / wsum; }
    }
    const off = na;
    let peak = 0, peakZ = 0;
    for (let k = na; k < e2.length; k++) if (e2[k] > peak) { peak = e2[k]; peakZ = z[k]; }
    const lid = req.lidt && typeof req.lidt === 'object' && !Array.isArray(req.lidt) ? req.lidt : null, split = lid && typeof lid.split_n === 'number' ? lid.split_n : 1.8;
    const scale = lid && typeof lid.pulse_ns === 'number' && typeof lid.ref_pulse_ns === 'number' && lid.pulse_ns > 0 && lid.ref_pulse_ns > 0 ? Math.sqrt(lid.pulse_ns / lid.ref_pulse_ns) : 1;
    const over = lid && Array.isArray(lid.layers) ? lid.layers : null;
    let worst = null;
    const layers = [];
    for (let j = 0; j < nl; j++) {
      const s0 = off + j * (pts + 1);
      let pk = 0, pz = 0;
      for (let k = s0; k <= s0 + pts; k++) if (e2[k] > pk) { pk = e2[k]; pz = z[k]; }
      const n = rc.iso[j].n, o = { index: j, n: [n[0], n[1]], d_nm: rc.iso[j].d, top_nm: tops[j], peak: pk, peak_z: pz, absorbed: layAbs[j] };
      if (lid) {
        const f = over && typeof over[j] === 'number' ? over[j] : n[0] > split ? (typeof lid.high === 'number' ? lid.high : null) : (typeof lid.low === 'number' ? lid.low : null);
        if (f !== null) { const th = pk > 0 ? f * scale / pk : Infinity; o.threshold = th; if (!worst || th < worst[0]) worst = [th, { layer: j }]; }
      }
      layers.push(o);
    }
    const front = e2[Math.min(off, e2.length - 1)], subE2 = nl > 0 ? e2[off + (nl - 1) * (pts + 1) + pts] : front;
    const out = { z_nm: z, e2, boundaries_nm: tops, layers, peak, peak_z: peakZ, front, substrate_interface: subE2, R: rr, T: tt, A: 1 - rr - tt, total_nm: total, wl, aoi_deg: aoi, pol };
    if (lid) {
      if (typeof lid.substrate === 'number') { const th = subE2 > 0 ? lid.substrate * scale / subE2 : Infinity; out.substrate_threshold = th; if (!worst || th < worst[0]) worst = [th, { substrate: true }]; }
      if (worst) out.lidt = { threshold: worst[0], limited_by: worst[1], pulse_scale: scale };
    }
    return out;
  }
  // ───────── physical optics propagation (mirrors pop.rs) ─────────
  function popShift(a, n) { const h = n / 2; for (let j = 0; j < h; j++) for (let i = 0; i < n; i++) { const p = j * n + i, q = (j + h) * n + (i + h) % n, t = a[p]; a[p] = a[q]; a[q] = t; } }
  const popG = (f, i) => (i - f.n / 2) * f.d;
  function popPoint(f, i, j) {
    const a = popG(f, i), b = popG(f, j);
    if (f.far === null) return [a, b, 1];
    const nz2 = 1 - a * a - b * b;
    if (nz2 <= 0) return null;
    const nz = Math.sqrt(nz2), s = f.far;
    return [Math.abs(s) * a / nz, Math.abs(s) * b / nz, nz2 * nz2 / (s * s)];
  }
  function popPower(f) { let p = 0; for (let k = 0; k < f.re.length; k++) p += f.re[k] * f.re[k] + f.im[k] * f.im[k]; return p * f.d * f.d; }
  function popChirp(f, coef) {
    const n = f.n;
    for (let j = 0; j < n; j++) {
      const y = popG(f, j);
      for (let i = 0; i < n; i++) {
        const x = popG(f, i), ph = coef * (x * x + y * y), k = j * n + i, c = Math.cos(ph), s = Math.sin(ph), r = f.re[k], m = f.im[k];
        f.re[k] = r * c - m * s; f.im[k] = r * s + m * c;
      }
    }
  }
  function popScale(f, s) { for (let k = 0; k < f.re.length; k++) { f.re[k] *= s; f.im[k] *= s; } }
  function popAt(f, x, y, lm) {
    const n = f.n;
    let gx = x, gy = y, amp = 1, ph = 0;
    if (f.far !== null) {
      const s = f.far, rho = Math.sqrt(x * x + y * y + s * s), nz = Math.abs(s) / rho;
      gx = x / rho; gy = y / rho; amp = nz * nz / Math.abs(s); ph = 2 * Math.PI / lm * Math.sign(s) * (rho - Math.abs(s));
    }
    const fx = gx / f.d + n / 2, fy = gy / f.d + n / 2;
    let i0 = Math.floor(fx), j0 = Math.floor(fy);
    if (i0 < 0 || j0 < 0 || i0 + 1 >= n || j0 + 1 >= n) return null;
    const tx = fx - i0, ty = fy - j0;
    const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
    const ks = [j0 * n + i0, j0 * n + i0 + 1, (j0 + 1) * n + i0, (j0 + 1) * n + i0 + 1];
    let re = 0, im = 0;
    for (let q = 0; q < 4; q++) { re += w[q] * f.re[ks[q]]; im += w[q] * f.im[ks[q]]; }
    const c = amp * Math.cos(ph), sn = amp * Math.sin(ph);
    return [re * c - im * sn, re * sn + im * c];
  }
  function popAngular(f, d, lm) {
    if (d === 0) return;
    const n = f.n;
    popShift(f.re, n); popShift(f.im, n);
    fft2(f.re, f.im, n, -1);
    const df = 1 / (n * f.d), k = 2 * Math.PI / lm;
    for (let j = 0; j < n; j++) {
      const fy = (j < n / 2 ? j : j - n) * df;
      for (let i = 0; i < n; i++) {
        const fx = (i < n / 2 ? i : i - n) * df, q = 1 - (lm * fx) * (lm * fx) - (lm * fy) * (lm * fy), idx = j * n + i;
        if (q <= 0) { f.re[idx] = 0; f.im[idx] = 0; continue; }
        const ph = k * d * (Math.sqrt(q) - 1), c = Math.cos(ph), s = Math.sin(ph), r = f.re[idx], m = f.im[idx];
        f.re[idx] = r * c - m * s; f.im[idx] = r * s + m * c;
      }
    }
    fft2(f.re, f.im, n, 1);
    popScale(f, 1 / (n * n));
    popShift(f.re, n); popShift(f.im, n);
  }
  function popToFar(f, s, lm) {
    const n = f.n, dx = f.d;
    popChirp(f, Math.PI / (lm * s));
    popShift(f.re, n); popShift(f.im, n);
    fft2(f.re, f.im, n, s > 0 ? -1 : 1);
    popShift(f.re, n); popShift(f.im, n);
    popScale(f, dx * dx / lm);
    f.d = lm / (n * dx); f.far = s;
  }
  function popToWaist(f, lm) {
    const n = f.n, s = f.far === null ? 1 : f.far, dl = f.d;
    popShift(f.re, n); popShift(f.im, n);
    fft2(f.re, f.im, n, s > 0 ? 1 : -1);
    popShift(f.re, n); popShift(f.im, n);
    popScale(f, dl * dl / lm);
    f.d = lm / (n * dl); f.far = null;
    popChirp(f, -Math.PI / (lm * s));
  }
  function popMoments(f) {
    const n = f.n; let p = 0, sx = 0, sy = 0, sxx = 0, syy = 0, pk = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const pt = popPoint(f, i, j); if (!pt) continue;
      const [x, y, w] = pt, k = j * n + i, a = f.re[k] * f.re[k] + f.im[k] * f.im[k];
      p += a; sx += a * x; sy += a * y; sxx += a * x * x; syy += a * y * y; pk = Math.max(pk, a * w);
    }
    const kc = (n / 2) * n + n / 2, pc = popPoint(f, n / 2, n / 2), axis = (f.re[kc] * f.re[kc] + f.im[kc] * f.im[kc]) * (pc ? pc[2] : 0);
    if (p <= 0) return [[0, 0], [0, 0], 0, axis];
    const cx = sx / p, cy = sy / p;
    return [[2 * Math.sqrt(Math.max(sxx / p - cx * cx, 0)), 2 * Math.sqrt(Math.max(syy / p - cy * cy, 0))], [cx, cy], pk, axis];
  }
  function popCmd(req) {
    const p = req.prescription;
    if (!p || !Array.isArray(p.rows)) throw new Error('bad request: missing prescription');
    const wl = typeof req.wl === 'number' ? req.wl : 0.55, lam = wl * 1e-3, n = Number.isInteger(req.n) ? req.n : 256, PI = Math.PI;
    if (!(n >= 64 && n <= 2048) || (n & (n - 1)) !== 0) throw new Error('the grid size n must be a power of two from 64 to 2048');
    const near = Math.max(typeof req.near === 'number' ? req.near : 1, 0.01), sys = buildSystem(p), nAmb = index(p.ambient, wl)[0];
    p.rows.forEach((r, i) => {
      if (r.nonsequential) return;
      if (r.global || (r.tilt || [0, 0, 0]).some((t) => t !== 0) || (r.decenter || [0, 0]).some((d) => d !== 0)) throw new Error('row ' + (i + 1) + ': physical optics propagation needs a coaxial system (no tilts, decenters or global placement)');
    });
    const b = req.beam || {}, kind = typeof b.kind === 'string' ? b.kind : 'gaussian', startZ = typeof b.start_z === 'number' ? b.start_z : -1;
    const pair = (v, d) => (Array.isArray(v) && v.length >= 2 ? [typeof v[0] === 'number' ? v[0] : d, typeof v[1] === 'number' ? v[1] : d] : typeof v === 'number' ? [v, v] : [d, d]);
    let w0, waistZ, tophat = null;
    if (kind === 'gaussian') { w0 = pair(b.waist, 1); waistZ = typeof b.waist_z === 'number' ? b.waist_z : startZ; }
    else if (kind === 'tophat') { const r = typeof b.radius === 'number' ? b.radius : 1; w0 = [r, r]; waistZ = startZ; tophat = r; }
    else if (kind === 'fiber') { const w = typeof b.mode_radius === 'number' ? b.mode_radius : typeof b.mfd_um === 'number' ? b.mfd_um * 5e-4 : null; if (w === null) throw new Error('a fiber beam needs mode_radius (mm) or mfd_um'); w0 = [w, w]; waistZ = startZ; }
    else throw new Error("unknown beam kind '" + kind + "' (gaussian, tophat, fiber)");
    if (!(w0[0] > 0 && w0[1] > 0)) throw new Error('the beam size must be positive');
    const wp = 0.5 * (w0[0] + w0[1]);
    let nm = nAmb;
    let q = [startZ - waistZ, PI * nm * wp * wp / lam];
    const wq = (qq, nn) => Math.sqrt(lam / (PI * nn)) * Math.sqrt(abs2(qq) / qq[1]);
    const wStart = wq(q, nm);
    const width = typeof b.width === 'number' ? b.width : typeof req.width === 'number' ? req.width : tophat !== null ? 2.5 * tophat : 8 * wStart * Math.max(w0[0], w0[1]) / wp;
    let f;
    {
      const lm = lam / nm, s0 = q[0], far = Math.abs(s0) > near * q[1];
      f = { n, d: far ? width / (n * Math.abs(s0)) : width / n, re: new Float64Array(n * n), im: new Float64Array(n * n), far: far ? s0 : null };
      const z = startZ - waistZ;
      const gx = (a) => { const zr = PI * nm * w0[a] * w0[a] / lam; return [w0[a] * Math.sqrt(1 + (z / zr) * (z / zr)), z === 0 ? Infinity : z * (1 + (zr / z) * (zr / z))]; };
      const [wx, rx] = gx(0), [wy, ry] = gx(1);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const pt = popPoint(f, i, j); if (!pt) continue;
        const [x, y, w] = pt;
        let a, ph;
        if (tophat !== null) { a = x * x + y * y <= tophat * tophat ? 1 : 0; ph = 0; }
        else { a = Math.exp(-(x * x) / (wx * wx) - (y * y) / (wy * wy)); ph = PI / lm * ((Number.isFinite(rx) ? x * x / rx : 0) + (Number.isFinite(ry) ? y * y / ry : 0)); }
        let amp = a;
        if (f.far !== null) { const s = f.far, rho = Math.sqrt(x * x + y * y + s * s); ph -= 2 * PI / lm * Math.sign(s) * (rho - Math.abs(s)); amp /= Math.sqrt(w); }
        const k = j * n + i;
        f.re[k] = amp * Math.cos(ph); f.im[k] = amp * Math.sin(ph);
      }
    }
    const p0 = popPower(f), planes = [], nrows = p.rows.length;
    let prev = [0, 0, startZ], cum = 0, stopped = null, farErr = 0;
    for (let i = 0; i < nrows; i++) {
      const row = p.rows[i], s = sys.surfaces[i];
      if (row.nonsequential || s.mode === 'pass') continue;
      const dist = norm(vsub(s.origin, prev)); prev = s.origin;
      const lm = lam / nm, s1 = q[0], s2 = s1 + dist, zr = q[1], far2 = Math.abs(s2) > near * zr;
      if (f.far === null && !far2) popAngular(f, dist, lm);
      else if (f.far === null) { popAngular(f, -s1, lm); popToFar(f, s2, lm); }
      else if (!far2) { popToWaist(f, lm); popAngular(f, s2, lm); }
      else { popToWaist(f, lm); popToFar(f, s2, lm); }
      if (far2) farErr = Math.max(farErr, lm / (2 * Math.PI * Math.abs(s2)));
      q = [s2, zr]; cum += dist;
      const [rms, cen, pk, axis] = popMoments(f), pin = popPower(f), spacing = f.far !== null ? f.d * Math.abs(f.far) : f.d;
      const rec = { surface: i, name: s.name, z: cum, power: pin / p0, radius: rms, centroid: cen, peak: pk / p0, axis: axis / p0, dx: spacing, zone: f.far !== null ? 'far' : 'near', pilot_w: wq(q, nm) };
      if (i + 1 === nrows) { planes.push(rec); break; }
      if (s.mode === 'absorb') { rec.absorbed = true; planes.push(rec); stopped = i; break; }
      planes.push(rec);
      const mirror = !!s.mirror, n1 = nm, n2 = mirror ? n1 : index(row.material, wl)[0];
      const coat = evalCoating(resolveCoating(row.coating || { name: '', items: [] }, wl), [n1, 0], mirror ? index(row.material, wl) : [n2, 0], [0, 0, 1], null);
      const amp = mirror ? Math.sqrt(0.5 * (filmR(coat, ONE, ZERO) + filmR(coat, ZERO, ONE))) : Math.sqrt(0.5 * (filmT(coat, ONE, ZERO) + filmT(coat, ZERO, ONE)));
      const cv = typeof row.radius === 'number' && Number.isFinite(row.radius) && row.radius !== 0 ? 1 / row.radius : 0;
      const phi = mirror ? -2 * n1 * cv : (n2 - n1) * cv;
      const qt = [q[0] / n1, q[1] / n1], qt2 = div(ONE, sub(div(ONE, qt), [phi, 0])), q2 = [qt2[0] * n2, qt2[1] * n2];
      const lm1 = lam / n1, lm2 = lam / n2, sNew = q2[0], farNew = Math.abs(sNew) > near * q2[1], k0 = 2 * PI / lam, ap = s.ap, srcFar = f.far;
      const ray = (x, y) => {
        const d = srcFar !== null ? unit([x * Math.sign(srcFar), y * Math.sign(srcFar), Math.abs(srcFar)]) : [0, 0, 1];
        const L = 1e3, o = vsub([x, y, 0], vsc(d, L)), h = intersect(s, o, d);
        if (!h) return null;
        const t1 = h.t - L, nl = h.n, eta = dot(nl, d) < 0 ? vsc(nl, -1) : nl;
        let dout, nn;
        if (mirror) { dout = unit(vsub(d, vsc(eta, 2 * dot(d, eta)))); nn = n1; }
        else {
          const mu = n1 / n2, ci = dot(d, eta), disc = 1 - mu * mu * (1 - ci * ci);
          if (disc < 0) return null;
          dout = unit(vadd(vsc(d, mu), vsc(eta, Math.sqrt(disc) - mu * ci))); nn = n2;
        }
        if (Math.abs(dout[2]) < 1e-12) return null;
        const t2 = -h.p[2] / dout[2];
        return [h.p[0] + dout[0] * t2, h.p[1] + dout[1] * t2, n1 * t1 + nn * t2];
      };
      const outFar = farNew ? sNew : null, dOut = outFar !== null ? spacing / Math.abs(outFar) : spacing, hj = 1e-3 * spacing;
      const g = { n, d: dOut, re: new Float64Array(n * n), im: new Float64Array(n * n), far: outFar };
      for (let j = 0; j < n; j++) for (let i2 = 0; i2 < n; i2++) {
        const pt = popPoint(g, i2, j); if (!pt) continue;
        const [u, v, w] = pt;
        let x = u, y = v, ok = true;
        for (let it = 0; it < 3; it++) { const r = ray(x, y); if (!r) { ok = false; break; } x += u - r[0]; y += v - r[1]; }
        if (!ok || !apContains(ap, x, y)) continue;
        const r0 = ray(x, y), fv = popAt(f, x, y, lm1);
        if (!r0 || !fv) continue;
        const ra = ray(x + hj, y), rb = ray(x, y + hj);
        if (!ra || !rb) continue;
        const det = ((ra[0] - r0[0]) * (rb[1] - r0[1]) - (ra[1] - r0[1]) * (rb[0] - r0[0])) / (hj * hj);
        if (!(Math.abs(det) > 1e-9)) continue;
        let ph = k0 * r0[2], a = amp / Math.sqrt(Math.abs(det));
        if (outFar !== null) { const rho = Math.sqrt(u * u + v * v + outFar * outFar); ph -= 2 * PI / lm2 * Math.sign(outFar) * (rho - Math.abs(outFar)); a /= Math.sqrt(w); }
        const c0 = a * Math.cos(ph), s0 = a * Math.sin(ph), k = j * n + i2;
        g.re[k] = fv[0] * c0 - fv[1] * s0; g.im[k] = fv[0] * s0 + fv[1] * c0;
      }
      f = g; q = q2; nm = n2;
    }
    const out = { planes, n, launched: p0, start_width: width, stopped_at: stopped, far_zone_error_est: farErr };
    if (farErr > 1e-3) out.warnings = ['the beam is fast: the far-zone propagation is accurate to about ' + (100 * farErr).toFixed(2) + ' % here; raise near (with a larger n and width) to keep the exact angular spectrum further from the waist'];
    const outN = Math.min(Math.max(Number.isInteger(req.out_n) ? req.out_n : 128, 16), n);
    let m = 1; while (m < outN) m *= 2; m = Math.min(m, n);
    const full = (f.far !== null ? f.d * Math.abs(f.far) : f.d) * n, [rr, cc] = popMoments(f), rmax = Math.max(rr[0], rr[1]) + Math.max(Math.abs(cc[0]), Math.abs(cc[1])), span = typeof req.out_span === 'number' && req.out_span > 0 ? req.out_span : rmax > 0 ? Math.min(full, 16 * rmax) : full, dxm = span / m, lm = lam / nm, irr = new Array(m * m).fill(0);
    for (let j = 0; j < m; j++) { const y = (j - m / 2) * dxm; for (let i = 0; i < m; i++) { const x = (i - m / 2) * dxm, v = popAt(f, x, y, lm); if (v) irr[j * m + i] = (v[0] * v[0] + v[1] * v[1]) / p0; } }
    out.image = { m, dx: dxm, irradiance: irr, far: f.far !== null };
    if (req.fiber) {
      const fb = req.fiber, wf = typeof fb.mode_radius === 'number' ? fb.mode_radius : typeof fb.mfd_um === 'number' ? fb.mfd_um * 5e-4 : null;
      if (wf === null) throw new Error('the fiber needs mode_radius (mm) or mfd_um');
      const off = pair(fb.offset, 0);
      let orr = 0, oi = 0, fp = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const pt = popPoint(f, i, j); if (!pt) continue;
        const [x, y, w] = pt, k = j * n + i;
        let a = f.re[k], b2 = f.im[k], da = f.d * f.d;
        if (f.far !== null) {
          const sf = f.far, rho = Math.sqrt(x * x + y * y + sf * sf), ph = 2 * PI / lm * Math.sign(sf) * (rho - Math.abs(sf)), sw = Math.sqrt(w);
          const cc = sw * Math.cos(ph), ss = sw * Math.sin(ph), t = a * cc - b2 * ss; b2 = a * ss + b2 * cc; a = t; da /= w;
        }
        const gm = Math.exp(-((x - off[0]) * (x - off[0]) + (y - off[1]) * (y - off[1])) / (wf * wf));
        orr += a * gm * da; oi += b2 * gm * da; fp += gm * gm * da;
      }
      out.coupling = (orr * orr + oi * oi) / (p0 * fp);
    }
    return out;
  }
  // ───────── stock lenses (0.27): see stock.rs ─────────
  function stockCatalog() {
    const r2 = (x) => Math.round(x * 100) / 100, sagF = (r, hh) => (!Number.isFinite(r) || r === 0 ? 0 : Math.abs(r) - Math.sqrt(Math.max(r * r - hh * hh, 0)));
    const rowF = (radius, t, glass, sd) => ({ name: '', radius, conic: 0, asphere: [], thickness: t, material: { Catalog: { name: glass } }, semi_diameter: sd, coating: { name: '', items: [] }, mirror: false });
    const idx = (g, wl) => index({ Catalog: { name: g } }, wl)[0];
    const nd = idx('N-BK7', 0.5876), nf = idx('N-BK7', 0.4861), nc = idx('N-BK7', 0.6563), nd2 = idx('N-SF11', 0.5876), nf2 = idx('N-SF11', 0.4861), nc2 = idx('N-SF11', 0.6563);
    const v1 = (nd - 1) / (nf - nc), v2 = (nd2 - 1) / (nf2 - nc2), out = [];
    const fstr = (x) => String(x);
    for (const d of [6, 12.7, 25.4, 50.8]) {
      const hh = d / 2;
      for (const f of [10, 12.7, 15, 20, 25, 30, 35, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000]) {
        if (f < 1.2 * d) continue;
        let r = r2(f * (nd - 1)), t = r2(1.5 + sagF(r, hh));
        out.push({ name: 'PCX N-BK7 f' + fstr(f) + ' D' + fstr(d), kind: 'PCX', f, diameter: d, rows: [rowF(r, t, 'N-BK7', hh), rowF(null, 0, 'AIR', hh)] });
        r = r2(2 * f * (nd - 1)); t = r2(1.5 + 2 * sagF(r, hh));
        out.push({ name: 'BCX N-BK7 f' + fstr(f) + ' D' + fstr(d), kind: 'BCX', f, diameter: d, rows: [rowF(r, t, 'N-BK7', hh), rowF(-r, 0, 'AIR', hh)] });
        r = r2(-f * (nd - 1));
        out.push({ name: 'PCV N-BK7 f-' + fstr(f) + ' D' + fstr(d), kind: 'PCV', f: -f, diameter: d, rows: [rowF(r, 2, 'N-BK7', hh), rowF(null, 0, 'AIR', hh)] });
        if (f >= 2 * d) {
          const phi = 1 / f, p1 = phi * v1 / (v1 - v2), p2 = -phi * v2 / (v1 - v2), c1 = p1 / (2 * (nd - 1));
          const ra = r2(1 / c1), rb = r2(-1 / c1), c3 = -c1 - p2 / (nd2 - 1), rc = r2(1 / c3);
          const t1 = r2(2 + sagF(ra, hh) + sagF(rb, hh)), t2 = r2(1.5 + (rc > 0 ? sagF(rc, hh) : 0));
          out.push({ name: 'ACH N-BK7/N-SF11 f' + fstr(f) + ' D' + fstr(d), kind: 'ACH', f, diameter: d, rows: [rowF(ra, t1, 'N-BK7', hh), rowF(rb, t2, 'N-SF11', hh), rowF(rc, 0, 'AIR', hh)] });
        }
      }
    }
    return out;
  }
  function stockFlipped(rows) {
    const n = rows.length;
    return rows.map((_, k) => {
      const src = rows[n - 1 - k], r = JSON.parse(JSON.stringify(src));
      r.radius = typeof src.radius === 'number' ? -src.radius : null;
      if (k + 1 < n) { r.thickness = rows[n - 2 - k].thickness; r.material = rows[n - 2 - k].material; } else { r.thickness = 0; r.material = rows[n - 1].material; }
      return r;
    });
  }
  function stockMatchCmd(req) {
    const p = req.prescription, rows = p && p.rows;
    if (!Array.isArray(rows)) throw new Error('prescription rows are required');
    if (!Number.isInteger(req.first)) throw new Error("first (the element's first row) is required");
    if (!Number.isInteger(req.last)) throw new Error("last (the element's last row) is required");
    const first = req.first, last = req.last;
    if (!(first < last && last + 1 < rows.length)) throw new Error('the element must be rows first < last, before the image row');
    const tol = typeof req.tolerance === 'number' ? req.tolerance : 0.25, dmax = Math.max(typeof req.max_diameter_ratio === 'number' ? req.max_diameter_ratio : 1.5, 1), maxc = Math.min(Math.max(Number.isInteger(req.max_candidates) ? req.max_candidates : 10, 1), 60);
    const iters = Number.isInteger(req.max_iter) ? req.max_iter : 15, wl = typeof req.wl === 'number' ? req.wl : 0.5876;
    const fl = (rs) => { const e = JSON.parse(JSON.stringify(rs)); e[e.length - 1].thickness = 10; e.push({ name: '', radius: null, thickness: 0, material: p.ambient, semi_diameter: null }); const fo = call({ cmd: 'first_order', prescription: { name: 'element', ambient: p.ambient, rows: e }, wl }); return fo && typeof fo.efl === 'number' ? fo.efl : null; };
    const fEl = fl(rows.slice(first, last + 1));
    if (fEl === null) throw new Error('the element has no focal length (afocal?)');
    let ap = 0; for (const r of rows.slice(first, last + 1)) if (typeof r.semi_diameter === 'number') ap = Math.max(ap, r.semi_diameter); ap *= 2;
    let cands = req.generic === false ? [] : stockCatalog();
    if (Array.isArray(req.catalog)) for (const u0 of req.catalog) {
      const u = JSON.parse(JSON.stringify(u0));
      if (typeof u.f !== 'number' || typeof u.diameter !== 'number') {
        if (!Array.isArray(u.rows) || !u.rows.length) continue;
        u.f = fl(u.rows); let dd = 0; for (const r of u.rows) if (typeof r.semi_diameter === 'number') dd = Math.max(dd, r.semi_diameter); u.diameter = dd * 2;
      }
      cands.push(u);
    }
    let pool = [];
    for (const c_ of cands) { if (typeof c_.f !== 'number' || typeof c_.diameter !== 'number') continue; const m = Math.abs((c_.f - fEl) / fEl); if (m <= tol && c_.diameter >= 0.999 * ap && c_.diameter <= dmax * ap * 1.001 && Math.sign(c_.f) === Math.sign(fEl)) pool.push([m, c_]); }
    pool.sort((a, b) => a[0] - b[0] || (a[1].name < b[1].name ? -1 : a[1].name > b[1].name ? 1 : 0));
    pool = pool.slice(0, maxc);
    const fs = call({ cmd: 'first_order', prescription: p, wl }), eflSys = fs && typeof fs.efl === 'number' ? fs.efl : null, eflW = typeof req.efl_weight === 'number' ? req.efl_weight : 10;
    if (fs && fs.error) throw new Error(fs.error);
    const base = (pr, vars) => {
      const src = Object.assign({}, req.source || {}, { pattern: 'grid' }); if (src.n === undefined || src.n === null) src.n = 7;
      const ops = { spot_weight: 1 }; if (eflSys !== null && eflW > 0) ops.efl = { value: eflSys, weight: eflW };
      const r = { cmd: 'optimize', prescription: pr, wl, source: src, variables: vars, max_iter: iters, operands: ops };
      if (req.wavelengths !== undefined && req.wavelengths !== null) r.wavelengths = req.wavelengths;
      const o = call(r); if (o.error) throw new Error(o.error);
      return [typeof o.merit === 'number' ? o.merit : NaN, o];
    };
    const varsFor = (f0, l0) => { const v = [{ row: l0, param: 'thickness' }]; if (f0 > 0) v.unshift({ row: f0 - 1, param: 'thickness' }); return v; };
    const spot = (o) => (o.now && typeof o.now.rms_um === 'number' ? o.now.rms_um : NaN);
    // every (candidate, orientation) is independent: parallel parts (planParts, kind 'cands')
    const job = (ji) => {
      const [mis, c_] = pool[ji >> 1], lens = c_.rows || [], orient = ji & 1 ? 'reversed' : 'as listed', lr = ji & 1 ? stockFlipped(lens) : lens;
      {
        const nr = rows.slice(0, first).map((r) => r), nL = lr.length;
        lr.forEach((r0, k) => { const r = JSON.parse(JSON.stringify(r0)); if (k + 1 === nL) { r.thickness = rows[last].thickness; r.material = rows[last].material; } nr.push(r); });
        for (const r of rows.slice(last + 1)) nr.push(r);
        const pc = Object.assign({}, p, { rows: nr });
        if (Number.isInteger(p.stop)) { const s_ = p.stop; pc.stop = s_ < first ? s_ : s_ <= last ? first : s_ + nL - (last + 1 - first); }
        let res; try { res = base(pc, varsFor(first, first + nL - 1)); } catch (e) { return null; }
        const [m, o] = res, pf = JSON.parse(JSON.stringify(pc));
        for (const v of o.variables || []) if (Number.isInteger(v.row) && typeof v.value === 'number') pf.rows[v.row].thickness = v.value;
        return { name: c_.name, kind: c_.kind, f: c_.f, diameter: c_.diameter, f_mismatch: mis, orientation: orient, merit: m, rms_spot_um: spot(o), efl: o.now ? o.now.efl : null, prescription: pf, variables: o.variables };
      }
    };
    const P = parted(req, 'cands', 2 * pool.length, job);
    if (P.part) return P.part;
    const results = P.all.filter((x) => x !== null);
    const [m0, o0] = base(p, varsFor(first, last));
    { const eflTol = Math.max(typeof req.efl_tolerance === 'number' ? req.efl_tolerance : 0.05, 0);
      for (const r of results) r.efl_ok = (eflSys !== null && typeof r.efl === 'number') ? Math.abs((r.efl - eflSys) / eflSys) <= eflTol : true;
      const key = (r) => (Number.isFinite(r.rms_spot_um) ? r.rms_spot_um : Infinity);
      results.sort((a, b) => { const ga = a.efl_ok ? 0 : 1, gb = b.efl_ok ? 0 : 1; if (ga !== gb) return ga - gb; const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : 0; }); }
    return { element_f: fEl, element_diameter: ap, system_efl: eflSys, design_merit: m0, design_rms_spot_um: spot(o0), candidates_considered: pool.length, results };
  }
  // ───────── cost-aware tolerancing (0.27): see tolcost.rs ─────────
  const tolCostDefaults = (kind) => ({ radius: [0.005, 0.0005, 0.02], thickness: [0.1, 0.01, 0.5], decenter_x: [0.05, 0.005, 0.2], decenter_y: [0.05, 0.005, 0.2], tilt_x: [0.05, 0.005, 0.3], tilt_y: [0.05, 0.005, 0.3], index: [0.001, 0.0001, 0.003], coating: [0.02, 0.005, 0.05], stress: [10, 2, 20],
    element_decenter_x: [0.05, 0.005, 0.2], element_decenter_y: [0.05, 0.005, 0.2], element_tilt_x: [0.05, 0.005, 0.3], element_tilt_y: [0.05, 0.005, 0.3] }[kind] || [1, 1e-6, 1e6]);
  const tolFamily = (kind) => (kind === 'decenter_x' || kind === 'decenter_y' ? 'decenter' : kind === 'tilt_x' || kind === 'tilt_y' ? 'tilt' : kind.startsWith('element_') ? kind.slice(0, -2) : kind);
  function tolAllocate(s, b, lo, hi, budget) {
    const n = s.length, t = new Array(n).fill(0), fixed = new Array(n).fill(false);
    for (let i = 0; i < n; i++) if (!(s[i] > 0)) { t[i] = hi[i]; fixed[i] = true; }
    for (let it = 0; it < 2 * n + 2; it++) {
      let used = 0; for (let i = 0; i < n; i++) if (fixed[i]) used += (s[i] * t[i]) ** 2;
      const left = Math.max(budget * budget - used, 0);
      let denom = 0; for (let i = 0; i < n; i++) if (!fixed[i]) denom += Math.pow(s[i] * s[i], 1 / 3) * Math.pow(b[i], 2 / 3);
      if (denom <= 0) break;
      const kappa = Math.sqrt(left) / Math.sqrt(denom);
      let changed = false;
      for (let i = 0; i < n; i++) if (!fixed[i]) t[i] = kappa * Math.pow(b[i] / (s[i] * s[i]), 1 / 3);
      for (let i = 0; i < n; i++) { if (fixed[i]) continue; if (t[i] > hi[i]) { t[i] = hi[i]; fixed[i] = true; changed = true; } else if (t[i] < lo[i]) { t[i] = lo[i]; fixed[i] = true; changed = true; } }
      if (!changed) break;
    }
    return t;
  }
  function toleranceCostCmd(req) {
    const st = toleranceCostStages(req), run = (r) => { const o = call(r); if (o.error) throw new Error(o.error); return o; };
    const s0 = run(st.sensitivities), alloc = st.allocate(s0);
    return alloc.finish(run(alloc.verify));
  }
  // The two tolerancing runs of an allocation as requests of their own, so the app can split each over its workers:
  // { sensitivities, allocate(result) → { verify, finish(result) → the command's answer } }
  function toleranceCostStages(req) {
    const budget = req.budget;
    if (typeof budget !== 'number') throw new Error('budget (the allowed rise of the criterion) is required');
    if (!(budget > 0)) throw new Error('budget must be positive');
    return { sensitivities: Object.assign({}, req, { cmd: 'tolerance', monte_carlo: { trials: 0 } }), allocate: (s0) => toleranceCostAllocate(req, budget, s0) };
  }
  function toleranceCostAllocate(req, budget, s0) {
    const nominal = s0.nominal, perts = s0.perturbations || [], rows = [], sv = [], bv = [], lov = [], hiv = [];
    for (const p of perts) {
      const kind = p.kind || '', t0n = typeof p.tolerance === 'number' ? p.tolerance : 0, worst = typeof p.worst === 'number' ? p.worst : Infinity;
      const [dt0, dlo, dhi] = tolCostDefaults(kind), cfg = (req.cost && req.cost[tolFamily(kind)]) || {};
      const c0 = typeof cfg.c0 === 'number' ? cfg.c0 : 1, t0 = typeof cfg.t0 === 'number' ? cfg.t0 : dt0, lo = typeof cfg.min === 'number' ? cfg.min : dlo, hi = typeof cfg.max === 'number' ? cfg.max : dhi;
      const s = Number.isFinite(worst) && t0n > 0 ? Math.max(worst, 0) / t0n : Infinity;
      sv.push(Number.isFinite(s) ? s : 1e12); bv.push(c0 * t0); lov.push(lo); hiv.push(hi);
      rows.push([p.row, kind, p.name, t0n, s, c0, t0]);
    }
    const t = tolAllocate(sv, bv, lov, hiv, budget);
    let costNom = 0, costNew = 0, rss = 0;
    const table = rows.map(([row, kind, name, t0n, s, c0, t0], i) => {
      const cn = c0 * t0 / t0n, cnew = c0 * t0 / t[i]; costNom += cn; costNew += cnew; rss += (sv[i] * t[i]) ** 2;
      return { row, name, kind, sensitivity: Number.isFinite(s) ? s : null, tolerance_nominal: t0n, tolerance: t[i], cost_nominal: cn, cost: cnew, at_limit: Math.abs(t[i] - lov[i]) < 1e-15 ? 'min' : Math.abs(t[i] - hiv[i]) < 1e-15 ? 'max' : '' };
    });
    rss = Math.sqrt(rss);
    // the allocated tolerances, and the perturbations the request itself drops (tol 0)
    const ver = Object.assign({}, req, { cmd: 'tolerance', _mc_only: true, per_row: rows.map((r, i) => ({ row: r[0], kind: r[1], tol: t[i] })).concat((Array.isArray(req.per_row) ? req.per_row : []).filter((o) => o.tol === 0)) });
    if (ver.monte_carlo === undefined || ver.monte_carlo === null) ver.monte_carlo = { trials: 100 };
    return { verify: ver, finish: (v) => toleranceCostFinish(s0, v, { nominal, budget, table, costNom, costNew, rss }) };
  }
  function toleranceCostFinish(s0, v, { nominal, budget, table, costNom, costNew, rss }) {
    const vals = (v.monte_carlo.values || []).filter((x) => typeof x === 'number'), lost = v.monte_carlo.lost || 0, trials = vals.length + lost;
    // a criterion whose fall is the degradation
    const falls = s0.criterion === 'transmission_mean' || s0.criterion === 'mtf';
    const warn = s0.warnings ? { warnings: s0.warnings } : {};
    const good = vals.filter((x) => (falls ? x >= nominal - budget : x <= nominal + budget)).length;
    return { ...warn, criterion: s0.criterion, nominal, budget, allocation: table, cost_nominal: costNom, cost: costNew, rss_nominal: s0.rss, rss, monte_carlo: v.monte_carlo, yield: trials > 0 ? good / trials : NaN,
      yield_builds: [good, trials], yield_note: good + ' of ' + trials + ' Monte Carlo builds keep the criterion at or ' + (falls ? 'above nominal − budget' : 'below nominal + budget') + '; builds that lose rays count as failures', compensators: v.compensators };
  }
  // ───────── STOP analysis (0.27): see stop.rs ─────────
  function fitDeformationCmd(req) {
    if (!Array.isArray(req.nodes)) throw new Error('nodes: [[x, y, dz], …] is required');
    const nodes = req.nodes.filter((n) => Array.isArray(n) && typeof n[0] === 'number' && typeof n[1] === 'number' && typeof n[2] === 'number').map((n) => [n[0], n[1], n[2]]);
    const standard = req.set === 'standard', terms = Math.min(Math.max(Number.isInteger(req.terms) ? req.terms : 37, 1), standard ? 45 : 37);
    if (nodes.length < terms) throw new Error(nodes.length + ' nodes cannot determine ' + terms + ' Zernike terms');
    let norm = req.norm_radius > 0 ? req.norm_radius : 0;
    if (!norm) { for (const n of nodes) norm = Math.max(norm, Math.hypot(n[0], n[1])); norm = Math.max(norm, 1e-9); }
    const remove = Array.isArray(req.remove) ? req.remove.filter((x) => typeof x === 'string') : ['piston', 'tilt'];
    const drop = [];
    for (const r of remove) { if (r === 'piston') drop.push(0); else if (r === 'tilt') drop.push(1, 2); else if (r === 'power') drop.push(3); else throw new Error("unknown term to remove '" + r + "' (piston, tilt, power)"); }
    const zterm = (j, x, y) => { const c = new Array(j + 1).fill(0); c[j] = 1; return zernikeSag(c, norm, standard, x, y)[0]; };
    const a = nodes.map((n) => { const r = []; for (let j = 0; j < terms; j++) r.push(zterm(j, n[0], n[1])); return r; }), y = nodes.map((n) => n[2]);
    const c = illLstsq(a, y);
    const stats = (v) => { const m = v.reduce((t, x) => t + x, 0) / v.length; const rms = Math.sqrt(v.reduce((t, x) => t + (x - m) ** 2, 0) / v.length); let lo = Infinity, hi = -Infinity; for (const x of v) { lo = Math.min(lo, x); hi = Math.max(hi, x); } return [rms, hi - lo]; };
    const fit = a.map((r) => r.reduce((t, p, j) => t + p * c[j], 0)), kept = c.map((x, j) => (drop.includes(j) ? 0 : x)), fitKept = a.map((r) => r.reduce((t, p, j) => t + p * kept[j], 0));
    const resid = y.map((v, i) => v - fit[i]), [dR, dP] = stats(y), [kR, kP] = stats(fitKept), [rR, rP] = stats(resid);
    return { zernike: kept, all: c, removed: drop.map((j) => ({ term: j + 1, value: c[j] })), norm_radius: norm, set: standard ? 'standard' : 'fringe', nodes: nodes.length, data_rms: dR, data_pv: dP, surface_rms: kR, surface_pv: kP, residual_rms: rR, residual_pv: rP };
  }
  function stopApplyCase(p0, cs) {
    const p = JSON.parse(JSON.stringify(p0)), nrows = (p.rows || []).length;
    for (const m of cs.rows || []) {
      if (!Number.isInteger(m.row)) throw new Error('every case row needs its row index');
      const i = m.row;
      if (i >= nrows) throw new Error('load case refers to row ' + (i + 1) + ' but the design has ' + nrows);
      if (Array.isArray(m.zernike)) { const d = { zernike: m.zernike }; if (typeof m.norm_radius === 'number') d.norm_radius = m.norm_radius; if (typeof m.set === 'string') d.set = m.set; p.rows[i].deformation = d; }
      for (const [k, key] of [[0, 'decenter'], [1, 'tilt']]) if (Array.isArray(m[key])) {
        const want = k === 0 ? 2 : 3, cur = (Array.isArray(p.rows[i][key]) ? p.rows[i][key] : []).map((x) => (typeof x === 'number' ? x : 0));
        while (cur.length < want) cur.push(0); cur.length = want;
        m[key].slice(0, want).forEach((x, j) => { cur[j] += typeof x === 'number' ? x : 0; });
        p.rows[i][key] = cur;
      }
      if (typeof m.dz === 'number') {
        if (i === 0) throw new Error('dz on the first row would move the object space: decenter/tilt it or shift the source instead');
        p.rows[i - 1].thickness = (p.rows[i - 1].thickness || 0) + m.dz; p.rows[i].thickness = (p.rows[i].thickness || 0) - m.dz;
      }
    }
    if (typeof cs.temperature_c === 'number') { const th = p.thermal && typeof p.thermal === 'object' ? p.thermal : { reference_c: 20, mount_cte: 23.6e-6 }; th.temperature_c = cs.temperature_c; p.thermal = th; }
    return p;
  }
  function stopMetrics(req, p) {
    const sp = { cmd: 'spots', prescription: p, wl: req.wl, source: req.source };
    if (req.wavelengths !== undefined && req.wavelengths !== null) sp.wavelengths = req.wavelengths;
    const s = call(sp); if (s.error) throw new Error(s.error);
    const jp = { cmd: 'jones_pupil', prescription: p, wl: req.wl, source: req.source, n: Number.isInteger(req.pupil_n) ? req.pupil_n : 21 };
    if (req.polarization !== undefined && req.polarization !== null) jp.polarization = req.polarization;
    const j = call(jp); if (j.error) throw new Error(j.error);
    const k = (x) => (typeof x === 'number' ? x * 1000 : null);
    return { fields: (s.fields || []).map((f) => ({ field: f.field, rms_um: k(f.rms), centroid_um: [k(f.centroid ? f.centroid[0] : null), k(f.centroid ? f.centroid[1] : null)], through: f.through })),
      focus_shift_mm: s.focus_shift, rms_at_best_um: k(s.rms_at_best), wavefront_rms_waves: j.rms_waves, wavefront_pv_waves: j.pv_waves, strehl: j.strehl };
  }
  function stopAnalysisCmd(req) {
    const nominal = stopMetrics(req, req.prescription), out = [];
    (req.cases || []).forEach((c_, k) => {
      const m = stopMetrics(req, stopApplyCase(req.prescription, c_));
      const nf = nominal.fields, f = (v) => (typeof v === 'number' ? v : NaN);
      m.boresight = m.fields.map((a, i) => ({ dx_um: f(a.centroid_um[0]) - f(nf[i].centroid_um[0]), dy_um: f(a.centroid_um[1]) - f(nf[i].centroid_um[1]), rms_change_um: f(a.rms_um) - f(nf[i].rms_um) }));
      m.name = typeof c_.name === 'string' ? c_.name : 'Case ' + (k + 1);
      m.focus_change_mm = f(m.focus_shift_mm) - f(nominal.focus_shift_mm);
      out.push(m);
    });
    return { nominal, cases: out };
  }
  // ───────── image sensors (0.27): see sensor.rs ─────────
  function sensorCmd(req) {
    const inp = req.input || {}, s = req.sensor || {};
    if (!Number.isInteger(inp.nx)) throw new Error('input.nx is required');
    if (typeof inp.dx_um !== 'number') throw new Error('input.dx_um is required');
    const nx = inp.nx, ny = Number.isInteger(inp.ny) ? inp.ny : nx, dx = inp.dx_um, dy = typeof inp.dy_um === 'number' ? inp.dy_um : dx;
    if (nx < 2 || ny < 2 || !(dx > 0 && dy > 0)) throw new Error('the input needs at least 2 × 2 samples and a positive pitch');
    const get = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'number' ? x : 0)) : null);
    const image = get(inp.image), stokes = Array.isArray(inp.stokes) ? inp.stokes.map(get).filter((x) => x) : null;
    for (const m of [image].concat(stokes || [])) if (m && m.length !== nx * ny) throw new Error('an input map has ' + m.length + ' values, expected nx·ny = ' + nx * ny);
    const pol = !!(s.polarizer && typeof s.polarizer === 'object' && !Array.isArray(s.polarizer));
    if (pol && (!stokes || stokes.length < 3)) throw new Error("a polarization camera needs the input's Stokes maps (input.stokes)");
    if (!pol && !image && !stokes) throw new Error('input.image or input.stokes is required');
    const num0 = (v, d) => (typeof v === 'number' ? v : d);
    const e0 = num0(inp.irradiance_w_m2, 1), wl = num0(inp.wl, 0.55), p = num0(s.pixel_um, 3.45), ff = Math.min(Math.max(num0(s.fill_factor, 1), 1e-6), 1);
    let qe = 0.7;
    if (typeof s.qe === 'number') qe = s.qe;
    else if (Array.isArray(s.qe)) { const pts = s.qe.filter((q) => Array.isArray(q) && typeof q[0] === 'number' && typeof q[1] === 'number'); if (pts.length) qe = colInterp(pts.map((q) => q[0]), pts.map((q) => q[1]), wl); }
    const fw = num0(s.full_well_e, 10000), rn = num0(s.read_noise_e, 2.5), dark = num0(s.dark_e_per_s, 5), t = num0(s.exposure_s, 0.01);
    const bits = Number.isInteger(s.bits) ? s.bits : 12, gain = num0(s.gain_e_per_dn, bits > 0 ? fw / 2 ** bits : 1), offset = num0(s.offset_dn, 0);
    const prnu = num0(s.prnu, 0), dsnu = num0(s.dsnu_e, 0), noise = s.noise === undefined ? true : !!s.noise, sub = Math.min(Math.max(Number.isInteger(s.subsample) ? s.subsample : 4, 1), 32);
    const seed = Number.isInteger(s.seed) ? s.seed : 1, er = pol && typeof s.polarizer.extinction_ratio === 'number' ? s.polarizer.extinction_ratio : Infinity;
    const q = 1, r = Number.isFinite(er) && er > 0 ? 1 / er : 0;
    const nxs = Math.min(Math.max(Math.floor(((nx - 1) * dx) / p), 1), 2048), nys = Math.min(Math.max(Math.floor(((ny - 1) * dy) / p), 1), 2048);
    const interp = (m, x, y) => {
      const fx = Math.min(Math.max(x / dx + (nx - 1) / 2, 0), nx - 1), fy = Math.min(Math.max(y / dy + (ny - 1) / 2, 0), ny - 1);
      const i0 = Math.min(Math.floor(fx), nx - 2), j0 = Math.min(Math.floor(fy), ny - 2), tx = fx - i0, ty = fy - j0;
      return (1 - tx) * (1 - ty) * m[j0 * nx + i0] + tx * (1 - ty) * m[j0 * nx + i0 + 1] + (1 - tx) * ty * m[(j0 + 1) * nx + i0] + tx * ty * m[(j0 + 1) * nx + i0 + 1];
    };
    const a = p * Math.sqrt(ff), areaM2 = (a * 1e-6) * (a * 1e-6), phPerValue = e0 * areaM2 * t * (wl * 1e-6) / (6.62607015e-34 * 2.99792458e8);
    const angle = (i, j) => [[90, 45], [135, 0]][j % 2][i % 2] * Math.PI / 180;
    const fixed = mulberry((seed ^ 0x9E3779B9) >>> 0), rng = mulberry(seed);
    const normal = (g) => { const u1 = 1 - g(), u2 = g(); return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); };
    const poisson = (g, mean) => {
      if (mean <= 0) return 0;
      if (mean < 30) { const l = Math.exp(-mean); let k = 0, pp = 1; for (;;) { pp *= g(); if (pp <= l) return k; k += 1; } }
      return Math.max(Math.round(mean + Math.sqrt(mean) * normal(g)), 0);
    };
    const maxdn = bits > 0 ? 2 ** bits - 1 : Infinity, npx = nxs * nys, dn = new Array(npx).fill(0), expect = new Array(npx).fill(0), truth = new Array(npx);
    let saturated = 0;
    for (let j = 0; j < nys; j++) for (let i = 0; i < nxs; i++) {
      const xc = (i - (nxs - 1) / 2) * p, yc = (j - (nys - 1) / 2) * p;
      let v = 0, s0 = 0, s1 = 0, s2 = 0;
      for (let sj = 0; sj < sub; sj++) for (let si = 0; si < sub; si++) {
        const x = xc + ((si + 0.5) / sub - 0.5) * a, y = yc + ((sj + 0.5) / sub - 0.5) * a;
        if (stokes) { s0 += interp(stokes[0], x, y); s1 += interp(stokes[1], x, y); s2 += interp(stokes[2], x, y); }
        if (!pol) v += image ? interp(image, x, y) : interp(stokes[0], x, y);
      }
      const ns = sub * sub, k = j * nxs + i;
      s0 /= ns; s1 /= ns; s2 /= ns; truth[k] = [s0, s1, s2];
      let val;
      if (pol) { const th = angle(i, j); val = 0.5 * ((q + r) * s0 + (q - r) * (s1 * Math.cos(2 * th) + s2 * Math.sin(2 * th))); } else val = v / ns;
      const gk = prnu > 0 ? 1 + prnu * normal(fixed) : 1, dk = dsnu > 0 ? dsnu * normal(fixed) : 0;
      const photo = qe * Math.max(val, 0) * phPerValue * gk, meanE = Math.max(photo + dark * t + dk, 0);
      expect[k] = meanE;
      let e = noise ? poisson(rng, meanE) + rn * normal(rng) : meanE;
      e = Math.min(Math.max(e, 0), fw);
      if (e >= fw) saturated++;
      let d = e / gain + offset;
      if (bits > 0) d = Math.round(d);
      dn[k] = Math.min(Math.max(d, 0), maxdn);
    }
    let peak = 0; for (const x of expect) peak = Math.max(peak, x);
    const sig = Math.max(peak - dark * t, 0), snr = sig / Math.max(Math.sqrt(sig + dark * t + rn * rn + (gain * gain) / 12 * (bits > 0 ? 1 : 0)), 1e-300);
    let sumDn = 0, maxDn = 0; for (const x of dn) { sumDn += x; maxDn = Math.max(maxDn, x); }
    const sincF = (x) => (Math.abs(x) < 1e-12 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
    const out = { nx: nxs, ny: nys, pixel_um: p, dn, electrons_expected: expect, qe, photons_per_unit: phPerValue, mean_dn: sumDn / npx, max_dn: maxDn, saturated_pixels: saturated,
      peak_signal_e: sig, snr_peak: snr, dynamic_range_db: 20 * Math.log10(fw / Math.max(rn, 1e-300)), gain_e_per_dn: gain, nyquist_per_mm: 1000 / (2 * p), pixel_mtf_nyquist: Math.abs(sincF(Math.sqrt(ff) * 0.5)) };
    if (pol) {
      const sx = Math.floor(nxs / 2), sy = Math.floor(nys / 2), dolp = [], aolp = [], tD = [], tA = [];
      let e2d = 0, e2a = 0, cnt = 0, s0max = 0;
      for (const v of truth) s0max = Math.max(s0max, v[0]);
      for (let jj = 0; jj < sy; jj++) for (let ii = 0; ii < sx; ii++) {
        const iv = [0, 0, 0, 0], tr = [0, 0, 0];
        for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const i = 2 * ii + di, j = 2 * jj + dj, k = j * nxs + i, e = (dn[k] - offset) * gain - dark * t;
          const th = Math.round(angle(i, j) * 180 / Math.PI), idx = th === 0 ? 0 : th === 45 ? 1 : th === 90 ? 2 : 3;
          iv[idx] = e;
          for (let c_ = 0; c_ < 3; c_++) tr[c_] += 0.25 * truth[k][c_];
        }
        const s0 = (iv[0] + iv[1] + iv[2] + iv[3]) / (2 * (q + r)), s1 = (iv[0] - iv[2]) / (q - r), s2 = (iv[1] - iv[3]) / (q - r);
        const d = s0 > 0 ? Math.sqrt(s1 * s1 + s2 * s2) / s0 : 0, an = 0.5 * Math.atan2(s2, s1);
        const td = tr[0] > 0 ? Math.sqrt(tr[1] * tr[1] + tr[2] * tr[2]) / tr[0] : 0, ta = 0.5 * Math.atan2(tr[2], tr[1]);
        dolp.push(d); aolp.push(an * 180 / Math.PI); tD.push(td); tA.push(ta * 180 / Math.PI);
        if (tr[0] > 0.05 * s0max) {
          e2d += (d - td) ** 2;
          let da = an - ta; da = ((((da + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI) - Math.PI / 2;
          if (td > 0.05) e2a += (da * 180 / Math.PI) ** 2;
          cnt++;
        }
      }
      out.polarization = { nx: sx, ny: sy, dolp, aolp_deg: aolp, true_dolp: tD, true_aolp_deg: tA, dolp_rms_error: cnt ? Math.sqrt(e2d / cnt) : 0, aolp_rms_error_deg: cnt ? Math.sqrt(e2a / cnt) : 0, extinction_ratio: er };
    }
    return out;
  }
  function pcohCmd(req) {
    const mode = batchModeOf(req);
    const n = Number.isInteger(req.n) ? req.n : 33, fi = Number.isInteger(req.field_index) ? req.field_index : 0;
    const jp = jonesPupil(req, n, fi, req.wl, null, mode);
    const pre = new Array(n * n).fill(0), pim = new Array(n * n).fill(0), pok = new Array(n * n).fill(false);
    for (const p of jp.points) if (p.jones) { const a = Math.sqrt(meanIntensity(p.jones)), ph = 2 * Math.PI * p.opd; pre[p.j * n + p.i] = a * Math.cos(ph); pim[p.j * n + p.i] = a * Math.sin(ph); pok[p.j * n + p.i] = true; }
    const pAt = (x, y) => {
      if (x * x + y * y > 1 + 1e-12) return [0, 0];
      const fx = (x + 1) * 0.5 * (n - 1), fy = (y + 1) * 0.5 * (n - 1);
      const i0 = Math.min(Math.max(Math.floor(fx), 0), n - 2), j0 = Math.min(Math.max(Math.floor(fy), 0), n - 2), tx = fx - i0, ty = fy - j0;
      let re = 0, im = 0, ws = 0;
      for (const [i, j, w] of [[i0, j0, (1 - tx) * (1 - ty)], [i0 + 1, j0, tx * (1 - ty)], [i0, j0 + 1, (1 - tx) * ty], [i0 + 1, j0 + 1, tx * ty]]) if (pok[j * n + i]) { re += w * pre[j * n + i]; im += w * pim[j * n + i]; ws += w; }
      return ws > 0 ? [re / ws, im / ws] : [0, 0];
    };
    const na = jp.n_img * Math.abs(jp.s_alpha);
    if (!(na > 0)) throw new Error('the image-space numerical aperture is zero (afocal system?)');
    const fc = na / (req.wl * 1e-3);
    const il = req.illumination || {}, kind = il.kind || 'disk', ns = Math.min(Math.max(Number.isInteger(il.source_n) ? il.source_n : 21, 1), 401);
    let smax, inside;
    if (kind === 'disk') { const sg = typeof il.sigma === 'number' ? Math.max(il.sigma, 0) : 0.5; smax = sg; inside = (x, y) => x * x + y * y <= sg * sg * (1 + 1e-12); }
    else if (kind === 'annular') { const si = typeof il.sigma_in === 'number' ? il.sigma_in : 0.5, so = typeof il.sigma_out === 'number' ? il.sigma_out : 0.8; smax = so; inside = (x, y) => { const r2 = x * x + y * y; return r2 <= so * so * (1 + 1e-12) && r2 >= si * si * (1 - 1e-12); }; }
    else if (kind === 'dipole') { const sc_ = typeof il.sigma_c === 'number' ? il.sigma_c : 0.6, r = typeof il.radius === 'number' ? il.radius : 0.2; smax = sc_ + r; inside = (x, y) => ((x - sc_) ** 2 + y * y <= r * r * (1 + 1e-12)) || ((x + sc_) ** 2 + y * y <= r * r * (1 + 1e-12)); }
    else throw new Error("unknown illumination kind '" + kind + "' (disk, annular, dipole)");
    const src = [];
    if (smax === 0 || ns === 1) src.push([0, 0]);
    else {
      for (let j = 0; j < ns; j++) for (let i = 0; i < ns; i++) { const x = smax * (2 * (i + 0.5) / ns - 1), y = smax * (2 * (j + 0.5) / ns - 1); if (inside(x, y)) src.push([x, y]); }
      if (!src.length) throw new Error('no source point falls inside the illumination shape: raise source_n');
    }
    const w = 1 / src.length;
    let clear = 0; for (const [x, y] of src) { const p = pAt(x, y); clear += w * (p[0] * p[0] + p[1] * p[1]); }
    if (!(clear > 0)) throw new Error('no illumination passes the pupil (dark field): reduce σ');
    const obj = req.object || {}, okind = obj.kind || 'bars';
    const sincF = (x) => (Math.abs(x) < 1e-12 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
    const lamUm = typeof obj.period_um === 'number' ? obj.period_um : (okind === 'edge' ? 40 : 2) * req.wl / na;
    if (!(lamUm > 0)) throw new Error('object.period_um must be positive');
    const orders = (L) => {
      const mmax = Math.floor((1 + smax) * L * 1e-3 * fc) + 1;
      if (mmax > 4000) throw new Error('too many diffraction orders: use a shorter period');
      const o = [];
      for (let m = -mmax; m <= mmax; m++) {
        let re;
        if (okind === 'sine') { const e = typeof obj.depth === 'number' ? obj.depth : 0.1; re = m === 0 ? 1 : Math.abs(m) === 1 ? 0.5 * e : 0; }
        else if (okind === 'bars' || okind === 'edge') { const duty = okind === 'edge' ? 0.5 : Math.min(Math.max(typeof obj.duty === 'number' ? obj.duty : 0.5, 0), 1), bg = typeof obj.background === 'number' ? obj.background : 0; re = bg * (m === 0 ? 1 : 0) + (1 - bg) * duty * sincF(m * duty); }
        else throw new Error("unknown object kind '" + okind + "' (sine, bars, edge)");
        if (re !== 0) o.push([m, re, 0]);
      }
      return o;
    };
    const image = (L, xs) => {
      const ords = orders(L), step = L * 1e-3 * fc, out = new Array(xs.length).fill(0);
      for (const [sx, sy] of src) {
        const amps = [];
        for (const [m, ore, oim] of ords) { const p = pAt(m / step + sx, sy), re = ore * p[0] - oim * p[1], im = ore * p[1] + oim * p[0]; if (re !== 0 || im !== 0) amps.push([m, re, im]); }
        for (let k = 0; k < xs.length; k++) {
          let a = 0, b = 0;
          for (const [m, re, im] of amps) { const ph = 2 * Math.PI * m * xs[k] / L, c_ = Math.cos(ph), s_ = Math.sin(ph); a += re * c_ - im * s_; b += re * s_ + im * c_; }
          out[k] += w * (a * a + b * b);
        }
      }
      return out.map((v) => v / clear);
    };
    const contrast = (v) => { let lo = Infinity, hi = -Infinity; for (const x of v) { lo = Math.min(lo, x); hi = Math.max(hi, x); } return hi + lo > 0 ? (hi - lo) / (hi + lo) : 0; };
    const nx = Number.isInteger(req.nx) ? req.nx : okind === 'edge' ? 201 : 64, xs = [];
    if (okind === 'edge') { const half = Math.min(6 * req.wl / na, 0.24 * lamUm); for (let k = 0; k < nx; k++) xs.push(-0.25 * lamUm - half + 2 * half * k / Math.max(nx - 1, 1)); }
    else for (let k = 0; k < nx; k++) xs.push(-0.5 * lamUm + lamUm * k / nx);
    const img = image(lamUm, xs);
    const out = { na, wl: req.wl, coherent_cutoff_per_mm: fc, incoherent_cutoff_per_mm: 2 * fc, source_points: src.length, sigma_max: smax, period_um: lamUm, frequency_per_mm: 1e3 / lamUm, x_um: xs, intensity: img, contrast: contrast(img), strehl: jp.strehl };
    if (okind === 'edge') {
      const cross = (lev) => { for (let k = 1; k < img.length; k++) if (img[k - 1] < lev && img[k] >= lev) return xs[k - 1] + (lev - img[k - 1]) / (img[k] - img[k - 1]) * (xs[k] - xs[k - 1]); return NaN; };
      const mx = Math.max(...img);
      out.edge = { width_10_90_um: cross(0.9) - cross(0.1), overshoot: mx - 1, max: mx, at_edge: image(lamUm, [-0.25 * lamUm])[0] };
    }
    if (req.sweep && typeof req.sweep === 'object') {
      const sw = req.sweep, f0 = typeof sw.from === 'number' ? sw.from : 0.05 * fc, f1 = typeof sw.to === 'number' ? sw.to : 2 * fc, steps = Math.min(Math.max(Number.isInteger(sw.steps) ? sw.steps : 40, 2), 400);
      const fr = [], cs = [];
      for (let k = 0; k < steps; k++) { const f = f0 + (f1 - f0) * k / (steps - 1); if (!(f > 0)) continue; const L = 1e3 / f, x2 = []; for (let q = 0; q < 32; q++) x2.push(-0.5 * L + L * q / 32); fr.push(f); cs.push(contrast(image(L, x2))); }
      out.sweep = { frequency_per_mm: fr, contrast: cs };
    }
    return out;
  }
  // ───────── ultrafast pulses (0.27): see pulse.rs ─────────
  const C_MM_FS = 2.99792458e-4;
  function pulseFwhm(t, y) {
    let im = 0; for (let i = 1; i < y.length; i++) if (y[i] > y[im]) im = i;
    const ym = y[im]; if (!(ym > 0)) return NaN;
    const half = 0.5 * ym;
    let lo = t[0], hi = t[t.length - 1];
    for (let i = im; i >= 1; i--) if (y[i - 1] < half) { lo = t[i - 1] + (half - y[i - 1]) / (y[i] - y[i - 1]) * (t[i] - t[i - 1]); break; }
    for (let i = im; i < y.length - 1; i++) if (y[i + 1] < half) { hi = t[i] + (y[i] - half) / (y[i] - y[i + 1]) * (t[i + 1] - t[i]); break; }
    return hi - lo;
  }
  function pulseCmd(req) {
    const mode = batchModeOf(req);
    const n = Number.isInteger(req.n) ? req.n : 15, fi = Number.isInteger(req.field_index) ? req.field_index : 0;
    const pu = req.pulse || {}, pol = pu.polarization === 'y' ? 1 : 0, tau0 = typeof pu.fwhm_fs === 'number' ? pu.fwhm_fs : 50;
    if (!(tau0 > 0)) throw new Error('pulse.fwhm_fs must be positive');
    const chirpIn = typeof pu.gdd_fs2 === 'number' ? pu.gdd_fs2 : 0, sech = pu.shape === 'sech2';
    const wl0 = req.wl, w0 = 2 * Math.PI * C_MM_FS / (wl0 * 1e-3), h = 5e-3 * w0;
    const jp0 = jonesPupil(req, n, fi, wl0, null, mode), ref = [jp0.p0, jp0.s];
    const jps = [], wls = [];
    for (let k = -2; k <= 2; k++) { const w = w0 + k * h, wl = 2 * Math.PI * C_MM_FS / w * 1e3; wls.push(wl); jps.push(k === 0 ? jp0 : jonesPupil(req, n, fi, wl, ref, mode)); }
    const chiefL = jps.map((jp) => { const [cr, ck, opl] = jp.chiefEnd; return opl - jp.n_img * sphereT(cr, ck, jp.p0, jp.s); });
    const pts = []; let chief = -1;
    for (let p = 0; p < jp0.points.length; p++) {
      const coat = [], ph = [];
      let ok = true;
      for (let k = 0; k < 5; k++) {
        const pt = jps[k].points[p];
        if (!pt.jones) { ok = false; break; }
        const z = mul(pt.jones[pol][pol], [Math.cos(-2 * Math.PI * pt.opd), Math.sin(-2 * Math.PI * pt.opd)]);
        coat.push(abs(z) > 0 ? Math.atan2(z[1], z[0]) : 0);
      }
      if (!ok) continue;
      for (let k = 0; k < 5; k++) {
        const c2 = coat[2], ck = k === 2 ? c2 : c2 + ((((coat[k] - c2 + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
        const lam = wls[k] * 1e-3, l = chiefL[k] + jps[k].points[p].opd * lam, w = w0 + (k - 2) * h;
        ph.push(w * l / C_MM_FS + ck);
      }
      const gd = (ph[0] - 8 * ph[1] + 8 * ph[3] - ph[4]) / (12 * h);
      const gdd = (-ph[0] + 16 * ph[1] - 30 * ph[2] + 16 * ph[3] - ph[4]) / (12 * h * h);
      const tod = (-ph[0] + 2 * ph[1] - 2 * ph[3] + ph[4]) / (2 * h * h * h);
      const pt = jps[2].points[p];
      if (pt.px === 0 && pt.py === 0) chief = pts.length;
      pts.push({ px: pt.px, py: pt.py, amp: abs(pt.jones[pol][pol]), phi0: ph[2], gd, gdd, tod });
    }
    if (chief < 0) throw new Error('the chief ray did not reach the image');
    const c = pts[chief], gdC = c.gd, gddC = c.gdd, todC = c.tod, phiC = c.phi0;
    const pfdOf = (p) => (p.gd - p.phi0 / w0) - (gdC - phiC / w0);
    let lo = Infinity, hi = -Infinity, glo = Infinity, ghi = -Infinity;
    for (const p of pts) { lo = Math.min(lo, pfdOf(p)); hi = Math.max(hi, pfdOf(p)); glo = Math.min(glo, p.gdd); ghi = Math.max(ghi, p.gdd); }
    const pfd = hi - lo, ln2 = Math.log(2), gtot = gddC + chirpIn;
    const tauB = tau0 * Math.sqrt(1 + (4 * ln2 * gtot / (tau0 * tau0)) ** 2);
    const span = 6 * (tauB + pfd + tau0) + (Math.abs(todC) / (tau0 * tau0)) * 6;
    const nw = 1024, nt = 512, bw = 4 * ln2 / tau0;
    const dw = Math.min(2 * Math.PI / span, 20 * bw / nw), tmax = Math.min(Math.PI / dw, 0.5 * span);
    const spec = (d) => (sech ? 1 / Math.cosh(0.5 * Math.PI * (tau0 / 1.7627471740390860) * d) : Math.exp(-(tau0 * tau0) * d * d / (8 * ln2)));
    const ds = []; for (let j = 0; j < nw; j++) ds.push((j - nw / 2) * dw);
    const er = new Array(nw).fill(0), ei = new Array(nw).fill(0), cr = new Array(nw).fill(0), ci = new Array(nw).fill(0);
    let asum = 0;
    for (const p of pts) {
      asum += p.amp;
      for (let j = 0; j < nw; j++) {
        const d = ds[j], phs = (p.phi0 - phiC) + (p.gd - gdC) * d + 0.5 * (p.gdd + chirpIn) * d * d + p.tod * d * d * d / 6, sv = p.amp * spec(d);
        er[j] += sv * Math.cos(phs); ei[j] += sv * Math.sin(phs);
      }
    }
    for (let j = 0; j < nw; j++) { const d = ds[j], phs = 0.5 * (gddC + chirpIn) * d * d + todC * d * d * d / 6, sv = spec(d); cr[j] = sv * Math.cos(phs); ci[j] = sv * Math.sin(phs); }
    const ts = []; for (let m = 0; m < nt; m++) ts.push(-tmax + 2 * tmax * m / (nt - 1));
    const dft = (re, im) => ts.map((tt) => { let a = 0, b = 0; for (let j = 0; j < nw; j++) { const c_ = Math.cos(ds[j] * tt), s_ = Math.sin(ds[j] * tt); a += re[j] * c_ + im[j] * s_; b += im[j] * c_ - re[j] * s_; } return a * a + b * b; });
    const it = dft(er, ei), ic = dft(cr, ci);
    let sSum = 0; for (const d of ds) sSum += spec(d);
    const tlPeak = (asum * sSum) ** 2, pk = Math.max(...it), icPk = Math.max(Math.max(...ic), 1e-300);
    return { wl: wl0, omega0_rad_fs: w0, n, group_delay_fs: gdC, phase_delay_fs: phiC / w0, gdd_fs2: gddC, tod_fs3: todC,
      pulse_front_delay_fs: pfd, pfd_range_fs: [lo, hi], gdd_range_fs2: [glo, ghi],
      pupil: pts.map((p) => ({ px: p.px, py: p.py, pfd_fs: pfdOf(p), gd_rel_fs: p.gd - gdC, gdd_fs2: p.gdd, tod_fs3: p.tod, amplitude: p.amp })),
      focus: { t_fs: ts, intensity: it.map((v) => v / tlPeak), chief_intensity: ic.map((v) => v / icPk), fwhm_fs: pulseFwhm(ts, it), chief_fwhm_fs: pulseFwhm(ts, ic), input_fwhm_fs: tau0, peak_rel_transform_limited: pk / tlPeak, gaussian_estimate_fs: tauB } };
  }
  const handlers = {
    trace_batch: traceBatchCmd,
    gpu_info: () => ({ available: false, reason: 'the JavaScript engine has no GPU backend' }),
    gpu_pack: () => { throw new Error('the JavaScript engine has no GPU backend (in the browser, web/gpu.js packs for WebGPU)'); },
    pulse: pulseCmd,
    stock_catalog: () => ({ lenses: stockCatalog() }),
    stock_match: stockMatchCmd,
    tolerance_cost: toleranceCostCmd,
    fit_deformation: fitDeformationCmd,
    stop_analysis: stopAnalysisCmd,
    sensor: sensorCmd,
    partial_coherence: pcohCmd,
    optimize,
    pop: popCmd,
    coating_field: coatingField,
    report: reportCmd,
    colour: colourCmd,
    eye_rows: eyeRowsCmd,
    illum_design: illumDesign,
    parse_ies: parseCmd,
    parse_ldt: parseCmd,
    parse_rays: parseCmd,
    eyebox: eyeboxCmd,
    color: colourCmd,
    coating_colour: coatingColourCmd,
    coating_color: coatingColourCmd,
    nsc_trace: nscTrace,
    drawing: drawingCmd,
    cad_export: cadExportCmd,
    global_optimize: globalOptimize,
    gaussian_beam: gaussianBeam,
    fiber_coupling: fiberCoupling,
    jones_pupil: (req) => { const mode = batchModeOf(req); return pupilJson(jonesPupil(req, (typeof req.n === 'number' ? req.n : 21), undefined, undefined, null, mode)); },
    psf_matrix: psfMatrix,
    huygens_psf: huygensPsf,
    image_sim: imageSim,
    pupil_fit: pupilFit,
    pupil_decompose: pupilDecompose,
    mueller_decompose: muellerDecompose,
    poincare,
    pol_synth: (req) => PS.run(req),
    mueller_data: (req) => MD.run(req),
    lc_cell: (req) => LC.run(req),
    polarimeter: (req) => PM.run(req),
    form_birefringence: (req) => FB.run(req),
    thermal_sweep: (req) => TSW.run(req),
    ghost_focus: (req) => GF.run(req),
    metrics: (req) => MET.run(req),
    compare: (req) => MET.runCompare(req),
    birefringence,
    split: splitCmd,
    depolarize: depolarizeCmd,
    coherence: coherenceCmd,
    fans: fansCmd,
    field_curves: fieldCurvesCmd,
    seidel: seidelCmd,
    mtf: mtfCmd,
    export_zmx: exportZmx,
    import_zmx: (req) => { const o = importZmx(req); try { vPrescription(o.prescription, 'prescription'); } catch (e) { throw new Error('imported prescription is invalid: ' + e.message); } return o; },
    tolerance: toleranceCmd,
    stop_info(req) {
      const p = req.prescription, st = p.stop;
      if (!(typeof st === 'number' && st >= 0 && st < p.rows.length)) return null;
      const sys = buildSystem(p), fb = typeof req.fallback_radius === 'number' ? req.fallback_radius : 1, e = stopExtent(sys, st, fb);
      const ep = entrancePupil(sys, st, (typeof req.wl === 'number' ? req.wl : 0.55), fb);
      return { stop: st, stop_extent: e, epd: ep ? ep.diameter : null, ep_z: ep ? ep.z : null };
    },
    spots(req) {
      const mode = batchModeOf(req);
      const sys = buildSystem(req.prescription), wls = wavelengths(req), rays = sourceRays(req, sys, inputState(req), true), at = prepCache(sys);
      const ks = surfaceArg(req, sys), ls = ks === null ? imageSurf(sys) : sys.surfaces[ks], geo = !!(req.track && req.track.polarization === false);
      if (mode && ks !== null) throw new Error('spots with backend/precision: on the image only (leave out `surface`)');
      if (!ls) throw new Error('empty system');
      // backend/precision: where each ray lands through the batch tracer (local position relative to the image before
      // rounding, direction, index after the image), as lib.rs batch_ends
      let ends = null;
      if (mode) {
        ends = rays.map(() => null);
        const bwls = [];
        for (const b of rays) if (!bwls.includes(b.wl)) bwls.push(b.wl);
        for (const wl of bwls) {
          const bsys = batchSystem(at(wl)), idx = [], nImg = bsys.surfaces.length ? bsys.surfaces[bsys.surfaces.length - 1].nOut : 1;
          rays.forEach((b, i) => { if (b.wl === wl) idx.push(i); });
          batchTrace(bsys, idx.map((i) => ({ r: rays[i].r, k: rays[i].k })), mode, false).forEach((g, j) => {
            if (g.stop === 'ok') ends[idx[j]] = [m3v(ls.rotT, [0, 1, 2].map((c) => (g.r[c][0] - ls.origin[c]) + g.r[c][1])), g.k.map((c) => c[0] + c[1]), nImg];
          });
        }
      }
      const toLocal = (p) => m3v(ls.rotT, vsub(p, ls.origin)), lch = launches(req), nf = Math.max(lch.length, 1), fields = [], all = { a: 0, b: 0, c: 0, n: 0, terms: [] };
      for (let fi = 0; fi < nf; fi++) {
        const pts = [], fpts = []; let launched = 0, nImg = 1;
        rays.forEach((b, bi) => {
          if (b.field !== fi) return;
          launched++;
          let e = null;
          if (ends) e = ends[bi];
          else { const p = trace(at(b.wl), b.r, b.k, geo), h = hitAt(p, ks); if (h) e = [toLocal(h.r), h.k_out, h.n_out[0]]; }
          if (e) { const [l, kOut] = e; nImg = e[2]; const wi = wls.indexOf(b.wl); pts.push([l[0], l[1], wi < 0 ? 0 : wi, kOut]); fpts.push([l[0], l[1], m3v(ls.rotT, kOut)]); }
        });
        let chief = null;
        const cr = chiefRay(req, sys, fi, wls[0]);
        if (cr) { const p = trace(at(wls[0]), cr.r, cr.k, geo), h = hitAt(p, ks); if (h) chief = [toLocal(h.r), h.k_out]; }
        const n = pts.length, o = { index: fi, field: lch[fi] ? lch[fi].label : null, launched, through: n, chief: chief ? [chief[0][0], chief[0][1]] : null };
        if (n > 0) {
          let cx = 0, cy = 0;
          for (const q of pts) { cx += q[0]; cy += q[1]; }
          cx /= n; cy /= n;
          let ss = 0, geo = 0;
          for (const q of pts) { const d2 = sq(q[0] - cx) + sq(q[1] - cy); ss += d2; geo = Math.max(geo, Math.sqrt(d2)); }
          let kref;
          if (chief) kref = chief[1]; else { let m = [0, 0, 0]; for (const q of pts) m = vadd(m, q[3]); kref = unit(m); }
          let na = 0;
          for (const q of pts) na = Math.max(na, norm(cross(q[3], kref)));
          na *= nImg;
          o.centroid = [cx, cy]; o.rms = Math.sqrt(ss / n); o.geo = geo; o.na = na; o.airy = na > 0 ? 0.61 * wls[0] / 1000 / na : null;
          o.per_wl = wls.map((w, wi) => {
            const sel = pts.filter((q) => q[2] === wi), m = sel.length;
            if (!m) return { wl: w, rays: 0 };
            let a = 0, bb = 0;
            for (const q of sel) { a += q[0]; bb += q[1]; }
            a /= m; bb /= m;
            let qq = 0;
            for (const q of sel) qq += sq(q[0] - a) + sq(q[1] - bb);
            return { wl: w, rays: m, centroid: [a, bb], rms: Math.sqrt(qq / m) };
          });
          o.points = pts.map((q) => [q[0] - cx, q[1] - cy, q[2]]);
          const fs = focusSums(fpts);
          o.focus_shift = bestShift(fs); o.rms_at_best = rmsAt(fs, o.focus_shift);
          all.a += fs.a; all.b += fs.b; all.c += fs.c; all.n += fs.n; for (const t of fs.terms) all.terms.push(t);
        }
        fields.push(o);
      }
      return { fields, wavelengths: wls, focus_shift: bestShift(all), rms_at_best: rmsAt(all, bestShift(all)) };
    },
    ghosts(req) {
      const scene = buildScene(req.prescription, req.wl), num = (v, d) => (typeof v === 'number' ? v : d), preps = new Map();
      const sceneAt = (wl) => { if (!preps.has(wl)) preps.set(wl, prepareScene(scene, wl)); return preps.get(wl); };
      const opt = { threshold: Math.max(num(req.threshold, 1e-6), 1e-12), maxHits: Math.floor(num(req.max_hits, 24)), state: inputState(req), maxNodes: Math.floor(num(req.max_nodes, 4000)), maxScatter: Math.floor(num(req.max_scatter, 1)) };
      const sig = (steps) => steps.map((st) => st[0] + (st[1] ? 'R' : 'T') + (st[3] ? '~' : '') + (st[2] !== null && st[2] !== undefined ? '(' + orderLabel(st[2]) + ')' : '')).join(' ');
      const det = scene.surfaces[scene.detector].s, paths = [], byKey = {}, arrivals = [];
      const rays = sourceRays(req, buildSystem(req.prescription), opt.state, true), launched = Math.max(rays.length, 1);
      let truncated = false;
      for (const b of rays) {
        const res = splitTrace(scene, sceneAt(b.wl), b.r, b.k, Object.assign({}, opt, { state: b.state }));
        truncated = truncated || res.truncated;
        for (const a of res.out) {
          const key = sig(a.steps), loc = m3v(det.rotT, vsub(a.r, det.origin)), r2 = b.pp[0] * b.pp[0] + b.pp[1] * b.pp[1];
          let g = byKey[key];
          if (!g) { g = byKey[key] = { sig: key, steps: a.steps, power: 0, depol: 0, rays: 0, sx: 0, sy: 0, sxx: 0, best: Infinity, points: [] }; paths.push(g); }
          g.power += a.power; g.depol += a.power * a.depol; g.rays++; g.sx += loc[0]; g.sy += loc[1]; g.sxx += loc[0] * loc[0] + loc[1] * loc[1];
          if (r2 < g.best) { g.best = r2; g.points = a.points; }
          arrivals.push({ x: loc[0], y: loc[1], power: a.power, key });
        }
      }
      paths.sort((a, b) => byPower(a.power, b.power, a.sig, b.sig));
      const nominalSig = sig(scene.nominal), nomPath = paths.find((g) => g.sig === nominalSig), nominalPower = nomPath ? nomPath.power / launched : 0;
      const total = paths.reduce((t, g) => t + g.power, 0) / launched;
      return {
        surfaces: scene.surfaces.map((q, i) => ({ name: q.s.name, rows: q.rows, n_front: sceneAt(req.wl).n[i][0][0], n_back: sceneAt(req.wl).n[i][1][0] })),
        detector: scene.detector, nominal: nominalSig, launched: rays.length,
        paths: paths.map((g) => { const n = Math.max(g.rays, 1), cx = g.sx / n, cy = g.sy / n, p = g.power / launched; const hits = g.steps.filter((st) => st[1] || st[3]).map((st) => { const what = st[1] && st[3] ? 'scatters back at' : st[1] ? 'reflects at' : 'scatters through', sq = scene.surfaces[st[0]], j = sq && sq.rows && sq.rows.length ? sq.rows[0] : st[0], rw = (req.prescription.rows || [])[j], nm = rw && typeof rw.name === 'string' && rw.name ? rw.name : null; return what + ' row ' + (j + 1) + (nm ? ' (' + nm + ')' : ''); });
          return { description: hits.length ? hits.join(', then ') : 'direct: transmitted through every surface', sig: g.sig, steps: g.steps.map((st) => (st[2] !== null && st[2] !== undefined ? [st[0], st[1] ? 'R' : 'T', st[2]] : st[3] ? [st[0], st[1] ? 'R' : 'T', 'scatter'] : [st[0], st[1] ? 'R' : 'T'])), depolarized: g.power > 0 ? g.depol / g.power : 0, scattered: g.steps.some((st) => !!st[3]), reflections: g.steps.filter((st) => st[1]).length, power: p, rel: nominalPower > 0 ? p / nominalPower : null, rays: g.rays, centroid: [cx, cy], rms: Math.sqrt(arrivals.reduce((t, a) => (a.key === g.sig ? t + sq(a.x - cx) + sq(a.y - cy) : t), 0) / n), nominal: g.sig === nominalSig, points: g.points }; }),
        arrivals: arrivals.map((a) => ({ x: a.x, y: a.y, power: a.power, path: paths.findIndex((g) => g.sig === a.key) })),
        total_power: total, nominal_power: nominalPower, ghost_power: total - nominalPower, truncated,
      };
    },
    version: () => ({ engine: 'js', version: VERSION }),
    catalog: () => ['AIR', 'N-BK7', 'N-SF11', 'N-SK16', 'N-F2', 'SIO2', 'MGF2', 'AL2O3', 'CALCITE-O', 'CALCITE-E', 'QUARTZ-O', 'QUARTZ-E'],
    layout(req) {
      const sys = buildSystem(req.prescription), wl = (typeof req.wl === 'number' ? req.wl : 0.55);
      let maxSd = 1;
      sys.surfaces.forEach((s) => { const e = apExtent(s.ap); if (e) maxSd = Math.max(maxSd, e[0], e[1]); });
      const surfaces = sys.surfaces.map((s) => {
        let ext = apExtent(s.ap);
        if (!ext && s.kind === 'mesh' && s.mesh.tris.length) ext = [Math.max(Math.abs(s.mesh.lo[0]), Math.abs(s.mesh.hi[0])), Math.max(Math.abs(s.mesh.lo[1]), Math.abs(s.mesh.hi[1]))];
        if (!ext) ext = [maxSd, maxSd];
        const [sx, sy] = ext;
        const sag = (x, y) => { const h = intersect(s, [x, y, -1e3], [0, 0, 1]); return h ? vadd(s.origin, m3v(s.rot, h.p)) : null; };
        const prof = (ax) => { const o = []; for (let i = 0; i <= 24; i++) { const f = 2 * i / 24 - 1, p = ax ? sag(sx * f, 0) : sag(0, sy * f); if (p) o.push(p); } return o; };
        const outline = !s.ap || s.ap === 'None' ? apOutline({ Elliptical: { half_x: sx, half_y: sy } }, maxSd) : apOutline(s.ap, maxSd);
        const rim = []; for (const [x, y] of outline) { const p = sag(x, y); if (p) rim.push(p); }
        return { name: s.name, origin: s.origin, semi_diameter: Math.max(sx, sy), sd_x: sx, sd_y: sy, mirror: s.mirror, n_after: index(s.material, wl)[0], profile_y: prof(false), profile_x: prof(true), rim };
      });
      return { surfaces, n_ambient: index(sys.ambient, wl)[0] };
    },
    trace(req) {
      const sys = buildSystem(req.prescription), at = prepCache(sys), wls = wavelengths(req);
      const geo = !!(req.track && req.track.polarization === false);
      return { rays: sourceRays(req, sys, inputState(req), false).map((b) => {
        const p = trace(at(b.wl), b.r, b.k, geo), wi = wls.indexOf(b.wl);
        return Object.assign({}, p.status, b.aimed === null ? {} : { aimed: b.aimed }, { start: b.r, k: b.k, wl: b.wl, wl_index: wi < 0 ? null : wi, jones: b.state ? [b.state[0], b.state[1]] : null, field_index: b.field, pupil: b.pp,
          points: pathPoints(b.r, p.hits), transmission: geo ? null : b.state && p.hits.length ? propagateState(b.k, p.hits[p.hits.length - 1], b.state).t : pathT(p) });
      }) };
    },
    ray_table(req) {
      const sys = buildSystem(req.prescription), at = prepCache(sys), wls = wavelengths(req), st = inputState(req), tr = req.track || {};
      const on = (k, d) => (tr[k] === undefined ? d : !!tr[k]);
      const pos = on('position', true), dirn = on('direction', true), path = on('path', true), polar = on('polarization', true), jm = polar && on('jones', false);
      const sel = req.surface === undefined || req.surface === null || req.surface === 'all' ? 'all' : req.surface === 'last' ? 'last' : surfaceArg(req, sys);
      const maxRows = Math.max(1, Math.floor(typeof req.max_rows === 'number' ? req.max_rows : 100000));
      const cols = ['ray', 'field', 'wl_nm', 'pupil_x', 'pupil_y', 'status', 'stopped_at', 'surface', 'interaction'];
      if (pos) cols.push('x', 'y', 'z', 'local_x', 'local_y');
      if (dirn) cols.push('kx', 'ky', 'kz', 'aoi_deg', 'aoe_deg', 'n_in', 'n_out');
      if (path) cols.push('path_mm', 'opl_mm');
      if (polar) { cols.push('transmission', 'diattenuation', 'retardance_deg'); if (st) cols.push('throughput', 'psi_deg', 'chi_deg'); }
      if (jm) cols.push('jxx_re', 'jxx_im', 'jxy_re', 'jxy_im', 'jyx_re', 'jyx_im', 'jyy_re', 'jyy_im');
      const rows = []; let truncated = false, nr = 0;
      for (const b of sourceRays(req, sys, st, false)) {
        if (rows.length >= maxRows) { truncated = true; break; }
        const p = trace(at(b.wl), b.r, b.k, !polar), ok = pathOk(p), base = [nr++, b.field, b.wl * 1000, b.pp[0], b.pp[1], p.status.status, ok ? null : p.status.at];
        const hs = sel === 'all' ? p.hits : sel === 'last' ? p.hits.slice(-1) : p.hits.filter((h) => h.surface === sel);
        const blank = cols.length - base.length;
        if (!hs.length) { rows.push(base.concat(Array(blank).fill(null))); continue; }
        for (const h of hs) {
          if (rows.length >= maxRows) { truncated = true; break; }
          const row = base.concat([h.surface, h.interaction]), s_ = sys.surfaces[h.surface];
          if (pos) { const l = m3v(s_.rotT, vsub(h.r, s_.origin)); row.push(h.r[0], h.r[1], h.r[2], l[0], l[1]); }
          if (dirn) row.push(h.k_out[0], h.k_out[1], h.k_out[2], h.aoi * deg, h.aoe * deg, h.n_in[0], h.n_out[0]);
          if (path) row.push(h.path, h.opl_cum);
          if (polar) {
            row.push(meanIntensity(h.jones_cum) * h.flux_cum, nn(diattenuation(h.jones_cum)), nn(cumRetardance(p.hits[0], h) * deg));
            if (st) { const q = propagateState(p.k0, h, st); row.push(q.t, nn(q.psi), nn(q.chi)); }
          }
          if (jm) for (const z of [h.jones_cum[0][0], h.jones_cum[0][1], h.jones_cum[1][0], h.jones_cum[1][1]]) row.push(z[0], z[1]);
          rows.push(row);
        }
      }
      return { columns: cols, rows, rays: nr, truncated, geometric: !polar };
    },
    field_map(req) { return fieldMap(req); },
    nodal_aberrations(req) { return nodalAberrations(req); },
    null_test(req) { return nullTest(req); },
    grating_efficiency(req) { return gratingEfficiency(req); },
    inspect(req) {
      const wl = (typeof req.wl === 'number' ? req.wl : 0.55), isys = buildSystem(req.prescription), p = trace(prepare(isys, wl), req.ray.r, req.ray.k), first = p.hits[0], st = inputState(req), this_sys = () => isys;
      return Object.assign({}, p.status, { start: p.start, end_k: p.end.k, hits: p.hits.map((h) => Object.assign({
        surface: h.surface, name: h.name, interaction: h.interaction, r: h.r, normal: h.normal, k_in: h.k_in, k_out: h.k_out, n_in: h.n_in, n_out: h.n_out,
        aoi_deg: h.aoi * deg, aoe_deg: h.aoe * deg, s_in: h.bi.s, p_in: h.bi.p, s_out: h.bo.s, p_out: h.bo.p,
        jones: h.jones, prt: h.prt, prt_cum: h.prt_cum, q: h.q, q_cum: h.q_cum, jones_cum: h.jones_cum,
        mueller: jonesToMueller(h.jones), mueller_cum: jonesToMueller(h.jones_cum),
        flux_factor: h.flux, flux_factor_cum: h.flux_cum, path: h.path, opl: h.opl, opl_cum: h.opl_cum,
        diattenuation_cum: diattenuation(h.jones_cum), retardance_cum_deg: nn(cumRetardance(first, h) * deg), transmission_cum: meanIntensity(h.jones_cum) * h.flux_cum,
      }, st ? (() => { const q = propagateState(p.k0, h, st); return { e_out: q.e, throughput: q.t, psi_deg: q.psi, chi_deg: q.chi }; })() : {})) }, (() => { if (!pathOk(p)) return {}; const d = depolSummary(this_sys(req), p, req); return d ? { depolarization: d } : {}; })());
    },
    pupil(req) {
      const sys = buildSystem(req.prescription), at = prepCache(sys), wls = wavelengths(req), ends = [], ks = surfaceArg(req, sys);
      const points = sourceRays(req, sys, inputState(req), true).map((b) => {
        const pf = trace(at(b.wl), b.r, b.k), wi = wls.indexOf(b.wl), hk = hitAt(pf, ks), p = ks === null ? pf : cutPath(pf, hk);
        const o = { x: b.pp[0], y: b.pp[1], ok: ks === null ? pathOk(p) : !!hk, wl: b.wl, wl_index: wi < 0 ? null : wi, field_index: b.field };
        if (o.ok) {
          if (p.hits.length) {
            const last = p.hits[p.hits.length - 1];
            o.diattenuation = diattenuation(last.jones_cum); o.retardance_deg = nn(cumRetardance(p.hits[0], last) * deg); o.transmission = pathT(p);
            const ls = sys.surfaces[last.surface], loc = m3v(ls.rotT, vsub(last.r, ls.origin)); o.image = [loc[0], loc[1]];
            if (b.state) { const q = propagateState(b.k, last, b.state); o.throughput = q.t; o.psi_deg = q.psi; o.chi_deg = q.chi; }
            const ch = depolChains(sys, p);
            if (ch) {
              const mt = muellerTotal(ch.comps, unit(b.k), last.k_out);
              o.transmission = mt[0][0]; o.depolarization_index = nn(depolIndexOf(mt));
              if (b.state) {
                const [a0, b0] = b.state, ab = mul(a0, conj(b0)), si = [abs2(a0) + abs2(b0), abs2(a0) - abs2(b0), 2 * ab[0], 2 * ab[1]], so = m4v(mt, si), pp = Math.sqrt(so[1] * so[1] + so[2] * so[2] + so[3] * so[3]);
                o.throughput = so[0] / si[0]; o.dop = nn(so[0] > 0 ? pp / so[0] : NaN);
                o.psi_deg = nn(Math.hypot(so[1], so[2]) > 1e-9 * so[0] ? 0.5 * Math.atan2(so[2], so[1]) * deg : NaN);
                o.chi_deg = nn(pp > 1e-9 * so[0] ? 0.5 * Math.asin(Math.min(1, Math.max(-1, so[3] / pp))) * deg : NaN);
              }
            }
          }
          ends.push([b.wl, p.end.r]);
        }
        return o;
      });
      const lsf = ks === null ? imageSurf(sys) : sys.surfaces[ks];
      const spot = (sel) => {
        const n = Math.max(sel.length, 1), cen = sel.reduce((a, b) => vadd(a, b), [0, 0, 0]).map((x) => x / n);
        const rms = Math.sqrt(sel.reduce((s, p) => s + dot(vsub(p, cen), vsub(p, cen)), 0) / n);
        return { centroid: lsf ? m3v(lsf.rotT, vsub(cen, lsf.origin)) : cen, rms_radius: rms, rays: sel.length };
      };
      return { points, spot: spot(ends.map((e) => e[1])), spots: wls.map((w) => Object.assign(spot(ends.filter((e) => e[0] === w).map((e) => e[1])), { wl: w })) };
    },
    first_order_inf(req) {
      const wl = (typeof req.wl === 'number' ? req.wl : 0.55), sys = buildSystem(req.prescription), h = 1e-4, prep = prepare(sys, wl);
      const a = trace(prep, [0, 0, -1], [0, 0, 1]), b = trace(prep, [0, h, -1], [0, 0, 1]);
      if (!pathOk(a) || !pathOk(b) || !a.hits.length) return null;
      const ye = m3v(a.hits[a.hits.length - 1].q_cum, [0, 1, 0]), ka = a.end.k, kb = b.end.k;
      const u = dot(kb, ye) / dot(kb, ka);
      if (Math.abs(u) < 1e-15) return null;
      const w = vsub(b.end.r, a.end.r), w0 = vsub(w, vsc(kb, dot(w, ka) / dot(kb, ka)));
      const nl = a.hits[a.hits.length - 1].n_out, nImg = nl && Math.abs(nl[0]) > 0 ? Math.abs(nl[0]) : 1;
      // efl is image-space f' = n'/Φ; efl_air = 1/Φ is the focal length reduced to air (equal when n' = 1)
      return { efl: -h / u, bfl: -dot(w0, ye) / u, n_image: nImg, efl_air: -h / u / nImg };
    },
    first_order(req) {
      const fo = this.first_order_inf(req);
      if (typeof req.object_z !== 'number') return fo;
      const out = fo || {};
      out.image_distance = imageDistance(buildSystem(req.prescription), req.object_z, (typeof req.wl === 'number' ? req.wl : 0.55));
      return out;
    },
    coating_optimize(req) { return coatingOptimize(req); },
    coating_scan(req) {
      const byAngle = req.scan === 'angle', from = (typeof req.from === 'number' ? req.from : 0.4), to = (typeof req.to === 'number' ? req.to : 0.7);
      const steps = Math.max(1, ((typeof req.steps === 'number' ? req.steps : 100)) | 0);
      const out = { abs_s: [], abs_p: [], phase_rs: [], phase_rp: [], phase_ts: [], phase_tp: [], x: [], rs: [], rp: [], ts: [], tp: [] };
      const arg = (z) => { if (abs(z) < 1e-10) return 0; const a = Math.atan2(z[1], z[0]) * deg; return a <= -180 ? a + 360 : a; };
      const absorb = (x) => (x < 0 && x > -1e-12 ? 0 : x);
      let rc = null;
      for (let i = 0; i <= steps; i++) {
        const v = from + (to - from) * i / steps;
        const wl = byAngle ? ((typeof req.wl === 'number' ? req.wl : 0.55)) : v, a = (byAngle ? v : (req.aoi_deg || 0)) / deg;
        if (!rc || rc.wl !== wl) rc = coatApplyEnv(resolveCoating(req.coating, wl), req.environment);
        const f = evalCoating(rc, index(req.n_in, wl), index(req.n_out, wl), [Math.sin(a), 0, Math.cos(a)], null);
        out.x.push(v); out.rs.push(filmR(f, ONE, ZERO)); out.rp.push(filmR(f, ZERO, ONE)); out.ts.push(filmT(f, ONE, ZERO)); out.tp.push(filmT(f, ZERO, ONE));
        const k = out.x.length - 1; out.abs_s.push(absorb(1 - out.rs[k] - out.ts[k])); out.abs_p.push(absorb(1 - out.rp[k] - out.tp[k]));
        out.phase_rs.push(arg(f.r[0][0])); out.phase_rp.push(arg(f.r[1][1])); out.phase_ts.push(arg(f.t[0][0])); out.phase_tp.push(arg(f.t[1][1]));
      }
      const layers = flatten(req.coating.items);
      out.layers = layers.length; out.thickness_nm = layers.reduce((s, l) => s + thicknessNm(l), 0);
      return out;
    },
    material(req) {
      const from = (typeof req.from === 'number' ? req.from : 0.4), to = (typeof req.to === 'number' ? req.to : 0.8), steps = Math.max(1, ((typeof req.steps === 'number' ? req.steps : 80)) | 0);
      const wl = [], n = [], k = [];
      const ws = Array.isArray(req.wavelengths) ? req.wavelengths.filter((x) => typeof x === 'number') : null;
      if (ws) for (const w of ws) { const z = index(req.material, w); wl.push(w); n.push(z[0]); k.push(z[1]); }
      else for (let i = 0; i <= steps; i++) { const w = from + (to - from) * i / steps, z = index(req.material, w); wl.push(w); n.push(z[0]); k.push(z[1]); }
      return { wl, n, k };
    },
    parse_rii: (req) => { if (typeof req.yaml !== 'string') throw new Error('missing yaml'); return parseRii(typeof req.name === 'string' ? req.name : 'rii', req.yaml); },
    design_start: designStart,
    design_review: designReview,
    rii_catalog: (req) => riidbCatalog(typeof req.query === 'string' ? req.query : undefined, typeof req.shelf === 'string' ? req.shelf : null, typeof req.limit === 'number' ? Math.floor(req.limit) : 200),
    rii_page(req) {
      if (typeof req.page !== 'string') throw new Error('rii_page needs page (shelf/book/page)');
      const info = riidbPageInfo(req.page, req.data === true);
      if (Array.isArray(req.wavelengths)) {
        const wl = req.wavelengths.filter((x) => typeof x === 'number'), d = riidbPageData(req.page), ix = wl.map((l) => riiEval(d, l));
        info.n = ix.map((z) => z[0]); info.k = ix.map((z) => z[1]); info.wavelengths = wl;
      }
      return info;
    },
    parse_agf(req) {
      if (typeof req.text !== 'string') throw new Error("parse_agf needs the catalog contents in 'text'");
      const r = parseAgf(req.text);
      if (!r.glasses.length) throw new Error('no glasses found: is this a Zemax glass catalog (.agf)?');
      return { glasses: r.glasses, warnings: r.warnings, count: r.glasses.length };
    },
  };
  // see lib.rs request_wavelengths / check_indices
  function requestWavelengths(req) {
    const out = [];
    const take = (v) => {
      if (typeof v === 'number') out.push(v);
      else if (Array.isArray(v)) for (const e of v) { if (typeof e === 'number') out.push(e); else if (Array.isArray(e) && typeof e[0] === 'number') out.push(e[0]); }
    };
    take(req.wl); take(req.wls); take(req.wavelengths); if (req.source) take(req.source.wavelengths);
    if (Array.isArray(req.sources)) for (const s of req.sources) if (s) take(s.wavelengths);
    return out;
  }
  // ───────── request shape (mirrors the Rust engine's typed deserialization) ─────────
  // The Rust engine reads prescriptions, coatings and materials into typed structs and refuses a request whose
  // fields have the wrong type; these checks give the JavaScript engine the same behavior, instead of failing later
  // with a TypeError deep inside a trace (or, worse, tracing a half-understood row).
  const shapeErr = (path, what, v) => { throw new Error(path + ': expected ' + what + ', got ' + (v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v === 'string' ? 'the string "' + v.slice(0, 40) + '"' : typeof v === 'object' ? 'an object' : typeof v + ' ' + String(v))); };
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  // NaN and ±Infinity count as missing: in JSON they travel as null, which the Rust engine refuses
  const vNum = (v, p) => { if (typeof v !== 'number' || !Number.isFinite(v)) shapeErr(p, 'a number', v); };
  const vStr = (v, p) => { if (typeof v !== 'string') shapeErr(p, 'a string', v); };
  const vNumOrNull = (v, p) => { if (v !== null && v !== undefined && (typeof v !== 'number' || !Number.isFinite(v))) shapeErr(p, 'a number or null', v); };
  const vArr = (v, p, n, each) => { if (!Array.isArray(v)) shapeErr(p, n ? 'an array of ' + n : 'an array', v); if (n && v.length !== n) throw new Error(p + ': expected an array of ' + n + ', got ' + v.length); if (each) v.forEach((x, i) => each(x, p + '[' + i + ']')); };
  const vNums = (v, p, n) => vArr(v, p, n, vNum);
  const opt = (o, key, p, f) => { if (o[key] !== undefined) f(o[key], p + '.' + key); };
  const req1 = (o, key, p, f) => { if (o[key] === undefined) throw new Error(p + ': missing field "' + key + '"'); f(o[key], p + '.' + key); };
  function variant(v, p, what) {
    if (!isObj(v)) shapeErr(p, what, v);
    const ks = Object.keys(v);
    if (ks.length !== 1) throw new Error(p + ': expected ' + what + ' (an object with a single key), got keys ' + (ks.join(', ') || 'none'));
    return ks[0];
  }
  const MATERIAL_CHECKS = {
    Constant: (b, p) => { req1(b, 'n', p, vNum); opt(b, 'k', p, vNum); },
    Sellmeier: (b, p) => { req1(b, 'b', p, (v, q) => vNums(v, q)); req1(b, 'c', p, (v, q) => vNums(v, q)); },
    Cauchy: (b, p) => { req1(b, 'a', p, vNum); req1(b, 'b', p, vNum); req1(b, 'c', p, vNum); },
    Catalog: (b, p) => req1(b, 'name', p, vStr),
    Rii: (b, p) => { req1(b, 'name', p, vStr); req1(b, 'data', p, (v, q) => vArr(v, q)); },
    RiiDb: (b, p) => req1(b, 'page', p, vStr),
    Offset: (b, p) => { req1(b, 'base', p, vMaterial); req1(b, 'dn', p, vNum); },
    Zemax: (b, p) => { req1(b, 'name', p, vStr); req1(b, 'formula', p, vNum); req1(b, 'coeffs', p, (v, q) => vNums(v, q)); },
    Thermal: (b, p) => { req1(b, 'base', p, vMaterial); opt(b, 'dt', p, vNum); req1(b, 'data', p, (v, q) => { if (!isObj(v)) shapeErr(q, 'an object', v); }); },
  };
  function vMaterial(v, p) {
    const k = variant(v, p, 'a material');
    const f = MATERIAL_CHECKS[k];
    // worded as serde words it, so both engines refuse an unknown material identically
    if (!f) throw new Error('unknown variant `' + k + '`, expected one of ' + Object.keys(MATERIAL_CHECKS).map((x) => '`' + x + '`').join(', '));
    if (!isObj(v[k])) shapeErr(p + '.' + k, 'an object', v[k]);
    f(v[k], p + '.' + k);
  }
  function vMedium(v, p) {
    const k = variant(v, p, 'a medium (Iso, Biaxial or Tensor)'), b = v[k], q = p + '.' + k;
    if (k === 'Iso') vMaterial(b, q);
    else if (k === 'Biaxial') { if (!isObj(b)) shapeErr(q, 'an object', b); req1(b, 'n', q, (x, r) => vArr(x, r, 3, vMaterial)); for (const a of ['phi_deg', 'theta_deg', 'psi_deg']) req1(b, a, q, vNum); }
    else if (k === 'Tensor') { if (!isObj(b)) shapeErr(q, 'an object', b); req1(b, 'eps', q, (x, r) => vArr(x, r, 3, (row, r2) => vArr(row, r2, 3, (c, r3) => vNums(c, r3, 2)))); }
    else throw new Error(p + ': unknown medium "' + k + '" (expected Iso, Biaxial or Tensor)');
  }
  function vThickness(v, p) {
    const k = variant(v, p, 'a thickness (Nm, Qwot or Waves)'), b = v[k], q = p + '.' + k;
    if (k === 'Nm') vNum(b, q);
    else if (k === 'Qwot') { if (!isObj(b)) shapeErr(q, 'an object', b); req1(b, 'at_um', q, vNum); }
    else if (k === 'Waves') { if (!isObj(b)) shapeErr(q, 'an object', b); req1(b, 'waves', q, vNum); req1(b, 'at_um', q, vNum); }
    else throw new Error(p + ': unknown thickness "' + k + '" (expected Nm, Qwot or Waves)');
  }
  function vStackItem(v, p) {
    const k = variant(v, p, 'a coating item (Layer or Repeat)'), b = v[k], q = p + '.' + k;
    if (!isObj(b)) shapeErr(q, 'an object', b);
    if (k === 'Layer') { req1(b, 'medium', q, vMedium); req1(b, 'thickness', q, vThickness); opt(b, 'label', q, vStr); }
    else if (k === 'Repeat') { req1(b, 'times', q, (x, r) => { if (!(Number.isInteger(x) && x >= 0)) shapeErr(r, 'a whole number ≥ 0', x); }); req1(b, 'items', q, (x, r) => vArr(x, r, 0, vStackItem)); }
    else throw new Error(p + ': unknown coating item "' + k + '" (expected Layer or Repeat)');
  }
  function vCoating(v, p) {
    if (!isObj(v)) shapeErr(p, 'a coating (an object with name and items)', v);
    req1(v, 'name', p, vStr);
    req1(v, 'items', p, (x, q) => vArr(x, q, 0, vStackItem));
  }
  const vBool = (v, p) => { if (typeof v !== 'boolean') shapeErr(p, 'true or false', v); };
  function vRow(r, p) {
    if (!isObj(r)) shapeErr(p, 'a row (an object)', r);
    opt(r, 'name', p, vStr);
    opt(r, 'radius', p, vNumOrNull);
    opt(r, 'conic', p, vNum);
    opt(r, 'asphere', p, (v, q) => vNums(v, q));
    req1(r, 'thickness', p, vNum);
    req1(r, 'material', p, vMaterial);
    opt(r, 'semi_diameter', p, vNumOrNull);
    opt(r, 'coating', p, vCoating);
    opt(r, 'mirror', p, vBool);
    opt(r, 'decenter', p, (v, q) => vNums(v, q, 2));
    opt(r, 'tilt', p, (v, q) => vNums(v, q, 3));
    opt(r, 'radius_x', p, vNumOrNull);
    opt(r, 'conic_x', p, vNum);
    opt(r, 'poly', p, (v, q) => vArr(v, q, 0, (t, q2) => vNums(t, q2, 3)));
    opt(r, 'mesh', p, (v, q) => vArr(v, q, 0, (t, q2) => vNums(t, q2, 9)));
    opt(r, 'zernike', p, (v, q) => vNums(v, q));
    opt(r, 'qcon', p, (v, q) => vNums(v, q));
    opt(r, 'norm_radius', p, vNumOrNull);
  }
  function vPrescription(v, p) {
    if (!isObj(v)) shapeErr(p, 'a prescription (an object with ambient and rows)', v);
    opt(v, 'name', p, vStr);
    req1(v, 'ambient', p, vMaterial);
    req1(v, 'rows', p, (x, q) => vArr(x, q, 0, vRow));
    opt(v, 'stop', p, (x, q) => { if (x !== null && !(Number.isInteger(x) && x >= 0)) shapeErr(q, 'a row index or null', x); });
  }
  // Most layers a coating may expand to (mirrors MAX_COATING_LAYERS in the Rust engine).
  const MAX_COATING_LAYERS = 100000;
  const expandedLayers = (items) => (Array.isArray(items) ? items : []).reduce((n, it) => n + (!isObj(it) ? 0 : it.Layer ? 1 : isObj(it.Repeat) && typeof it.Repeat.times === 'number' ? it.Repeat.times * expandedLayers(it.Repeat.items) : 0), 0);
  function vCoatingSize(c, where) {
    const n = expandedLayers(c && c.items);
    if (n > MAX_COATING_LAYERS) throw new Error(where + ': the coating expands to ' + n + ' layers; the most is ' + MAX_COATING_LAYERS);
  }
  // Which top-level fields of a request are typed, by command.
  const COATING_CMDS = new Set(['coating_scan', 'coating_field', 'coating_optimize', 'coating_colour']);
  function checkShape(req) {
    const cmd = req.cmd;
    const bad = (e) => { throw new Error('bad ' + cmd + ' request: ' + e.message); };
    if (COATING_CMDS.has(cmd) && isObj(req.coating)) vCoatingSize(req.coating, 'coating');
    if (isObj(req.prescription) && Array.isArray(req.prescription.rows)) req.prescription.rows.forEach((r, i) => { if (isObj(r) && isObj(r.coating)) vCoatingSize(r.coating, 'row ' + (i + 1)); });
    try {
      if (req.prescription !== undefined) vPrescription(req.prescription, 'prescription');
      if (cmd === 'compare') { opt(req, 'a', 'request', vPrescription); opt(req, 'b', 'request', vPrescription); }
      if (COATING_CMDS.has(cmd)) { req1(req, 'coating', 'request', vCoating); opt(req, 'n_in', 'request', vMaterial); opt(req, 'n_out', 'request', vMaterial); }
      if (cmd === 'material') req1(req, 'material', 'request', vMaterial);
      if (Array.isArray(req.configs)) req.configs.forEach((c, i) => { if (isObj(c) && c.prescription !== undefined) vPrescription(c.prescription, 'configs[' + i + '].prescription'); });
    } catch (e) { bad(e); }
  }
  function checkIndices(req) {
    const p = req.prescription;
    if (!p || typeof p !== 'object' || Array.isArray(p)) return;
    const wls = requestWavelengths(req);
    if (!wls.length) return;
    const mats = [['the ambient medium', p.ambient]];
    (p.rows || []).forEach((r, i) => {
      mats.push(['row ' + (i + 1), r.material]);
      if (r.crystal && Array.isArray(r.crystal.indices)) for (const m of r.crystal.indices) mats.push(['row ' + (i + 1) + ' (crystal)', m]);
    });
    for (const [place, m] of mats) {
      if (m === undefined || m === null) continue;
      if (m.RiiDb && typeof m.RiiDb.page === 'string') {
        try { riidbPageData(m.RiiDb.page); } catch (e) { throw new Error(place + ': ' + e.message); }
        const f = riidbFind(m.RiiDb.page);
        if (f && !riidbHasN(riidbIndex().files[f[2].file])) throw new Error(place + ': refractiveindex.info page ' + m.RiiDb.page + ' gives only the extinction coefficient k, not the refractive index n; pick another page of the same material for n');
      }
      for (const wl of wls) {
        if (!(wl > 0)) continue;
        let n;
        try { n = index(m, wl); } catch (e) { break; }
        const nm = m.Catalog && typeof m.Catalog.name === 'string' ? m.Catalog.name : m.RiiDb && typeof m.RiiDb.page === 'string' ? m.RiiDb.page : null;
        if (Number.isFinite(n[0]) && Number.isFinite(n[1]) && n[0] <= 0) throw new Error(place + ': ' + (nm || 'its material') + ' has n = ' + n[0].toFixed(4) + ' ≤ 0 at ' + wl + ' µm (negative-index data, or a formula used beyond its fit); refraction needs n > 0');
        if (!(Number.isFinite(n[0]) && Number.isFinite(n[1]) && n[0] > 0)) {
          const name = nm || 'its material';
          throw new Error(place + ': ' + name + ' has no real refractive index at ' + wl + ' µm (its dispersion formula is outside the range it was fitted for)');
        }
      }
    }
  }
  // warnings for database materials used outside their data range, or where the published k < 0
  function rangeWarnings(req) {
    const p = req.prescription, out = [];
    if (!p || typeof p !== 'object' || Array.isArray(p)) return out;
    const wls = requestWavelengths(req), seen = new Set(), mats = [p.ambient].concat((p.rows || []).map((r) => r.material));
    for (const m of mats) {
      if (!m || !m.RiiDb || typeof m.RiiDb.page !== 'string') continue;
      const page = m.RiiDb.page, r = riidbRange(page) || [0, Infinity], a = r[0], b = r[1];
      for (const wl of wls) {
        if (!(wl > 0) || seen.has(page + '|' + wl)) continue;
        seen.add(page + '|' + wl);
        if (wl < a * (1 - 1e-12) || wl > b * (1 + 1e-12)) out.push(page + ': ' + wl + ' µm is outside its data range ' + a + '–' + b + ' µm (tables are held at their end values, formulas extrapolated)');
        const k = index(m, wl)[1];
        if (k < 0) out.push(page + ': the published k is ' + rustExp3(k) + ' < 0 at ' + wl + ' µm (measurement noise near zero absorption); used as published, which is a small gain');
      }
    }
    return out;
  }
  // Rust's {:.3e}: mantissa with three decimals, exponent without '+'
  function rustExp3(x) { return x.toExponential(3).replace('e+', 'e'); }
  // Row arrays (mirrors lib.rs expand_arrays): a row with `array` {nx, ny, pitch: [px, py], rows} stands for
  // `rows` consecutive rows repeated on an nx × ny grid centered on their own position (offsets along global x, y,
  // added to global.origin or else to decenter); row references are renumbered.
  function expandArrays(p) {
    const rows = p && Array.isArray(p.rows) ? p.rows : null;
    if (!rows || !rows.some((r) => r && r.array !== undefined && r.array !== null)) return null;
    const n = rows.length, groups = [];
    let i = 0;
    while (i < n) {
      const a = rows[i] ? rows[i].array : null;
      if (a === undefined || a === null) { i++; continue; }
      if (typeof a !== 'object' || Array.isArray(a)) throw new Error('row ' + (i + 1) + ': array must be an object {nx, ny, pitch, rows}');
      const cnt = (k) => { const v = a[k]; if (v === undefined || v === null) return 1; if (!Number.isInteger(v) || v < 1) throw new Error('row ' + (i + 1) + ': array.' + k + ' must be a whole number ≥ 1'); return v; };
      const nx = cnt('nx'), ny = cnt('ny'), k = cnt('rows');
      const pitch = (j) => (Array.isArray(a.pitch) && typeof a.pitch[j] === 'number' ? a.pitch[j] : null);
      if ((nx > 1 && pitch(0) === null) || (ny > 1 && pitch(1) === null)) throw new Error('row ' + (i + 1) + ': array.pitch [px, py] (mm) is required');
      if (i + k > n) throw new Error('row ' + (i + 1) + ': array.rows ' + k + ' runs past the last row');
      for (let j = i + 1; j < i + k; j++) if (rows[j] && rows[j].array !== undefined && rows[j].array !== null) throw new Error('row ' + (j + 1) + ': an array inside the array of row ' + (i + 1));
      groups.push([i, k, nx, ny, pitch(0) === null ? 0 : pitch(0), pitch(1) === null ? 0 : pitch(1)]);
      i += k;
    }
    let total = n; for (const g of groups) total += g[1] * (g[2] * g[3] - 1);
    if (total > 200000) throw new Error('the arrays expand to ' + total + ' rows; at most 200 000');
    const first = new Array(n).fill(0);
    let cur = 0, gi = 0; i = 0;
    while (i < n) {
      if (gi < groups.length && groups[gi][0] === i) { const [s0, k, nx, ny] = groups[gi]; for (let j = 0; j < k; j++) first[s0 + j] = cur + j; cur += k * nx * ny; i += k; gi++; }
      else { first[i] = cur; cur++; i++; }
    }
    const remap = (r, group) => {
      for (const key of ['front_medium_of', 'back_medium_of']) {
        const j = r[key];
        if (Number.isInteger(j) && j >= 0 && j < n) r[key] = group && j >= group[0] && j < group[0] + group[1] ? group[2] + (j - group[0]) : first[j];
      }
    };
    const out = [];
    gi = 0; i = 0;
    while (i < n) {
      if (gi < groups.length && groups[gi][0] === i) {
        const [s0, k, nx, ny, px, py] = groups[gi];
        for (let cj = 0; cj < ny; cj++) for (let ci = 0; ci < nx; ci++) {
          const c = cj * nx + ci, base = first[s0] + c * k, dx = (ci - (nx - 1) / 2) * px, dy = (cj - (ny - 1) / 2) * py;
          for (let j = 0; j < k; j++) {
            const r = JSON.parse(JSON.stringify(rows[s0 + j]));
            delete r.array;
            if (r.global && typeof r.global === 'object' && !Array.isArray(r.global)) {
              const g = Array.isArray(r.global.origin) ? r.global.origin : [];
              const f = (q) => (typeof g[q] === 'number' ? g[q] : 0);
              r.global.origin = [f(0) + dx, f(1) + dy, f(2)];
            } else {
              const d = Array.isArray(r.decenter) ? r.decenter : [];
              r.decenter = [(typeof d[0] === 'number' ? d[0] : 0) + dx, (typeof d[1] === 'number' ? d[1] : 0) + dy];
            }
            r.name = (typeof r.name === 'string' ? r.name : '') + ' [' + ci + ',' + cj + ']';
            remap(r, [s0, k, base]);
            out.push(r);
          }
        }
        i += k; gi++;
      } else { const r = JSON.parse(JSON.stringify(rows[i])); remap(r, null); out.push(r); i++; }
    }
    const q = Object.assign({}, p, { rows: out });
    if (Number.isInteger(p.stop) && p.stop >= 0 && p.stop < n) q.stop = first[p.stop];
    return [q, first];
  }
  // `field: [fx, fy]` picks one field for single-field commands (jones_pupil, mtf, psf_matrix, …): the source is
  // narrowed to that field and field_index set to 0. A field_index past the source's fields is an error.
  function selectField(req) {
    const src = req.source, kind = src && typeof src.kind === 'string' ? src.kind : 'collimated';
    const f = req.field;
    if (Array.isArray(f) && f.length === 2 && f.every((x) => typeof x === 'number')) {
      if (src && typeof src === 'object' && !Array.isArray(src) && kind === 'collimated') return { ...req, source: { ...src, fields: [f] }, field_index: 0 };
    } else if (Number.isInteger(req.field_index) && req.field_index >= 0 && src && Array.isArray(src.fields) && kind === 'collimated' && src.fields.length && req.field_index >= src.fields.length) {
      throw new Error('field_index ' + req.field_index + " is past the source's " + src.fields.length + ' field(s) (indices start at 0)');
    }
    return req;
  }
  // Names a request may use (mirrors fields.rs): a field no command knows is reported, not silently ignored.
  const FIELD_NAMES = {
    REQUEST: ('a abs_p abs_s absorbed_by accommodation_d active adjust after aim_gpu algorithm allocation ambient_nm analyzer'
      + ' analyzer_deg angles_deg aoi_deg aoi_step_deg array asphere author axes_deg axial_color axis_deg axis_tol_deg'
      + ' azimuth_deg azimuth_step_deg b backend band band_points basis batch beam beam_radius bodies branches budget'
      + ' cases catalog cell center cgh cgh_position chamfers check chord_tolerance chunk_rays circular_sign cmd coating'
      + ' coating_file coatings coherent color colour columns comments compensator compensator_iter compensator_rays'
      + ' compensators configs conic contrast contrast_um cost criterion crop crossover crown crystal cte cutoff_x'
      + ' d_orient_deg data date decenter decompose defocus defocus_scan delta delta_minus delta_plus departure'
      + ' depolarization_index depolarization_power depth_um design_rms_spot_um detected detector detector_thickness'
      + ' detectors diattenuation distribution dn dndt dnu_x drawing dropped edge edge_margin encircled ee_radius_mm efl efl_ok'
      + ' efl_tolerance efl_weight electrons_expected element elements ellipticity_deg environment error escape escaped'
      + ' extent extent_um eye fallback_radius far_field fast_orient_deg fiber field field_deg field_grid field_index field_weights'
      + ' fill findings first flint fno focus focus_change focus_z format frame frame_rotation_deg free from from_c'
      + ' gdd_fs2 generate generations generic glass glasses global gpu_aim gradient grating grid groove half half_width hits'
      + ' housing id ignore_apertures illuminant illumination image incident include_points inner_radius_mm input'
      + ' intensities intensity invert jacobian jones kind label lambda laser last lateral_color layer layers lidt limit'
      + ' linear_axis_deg linear_retardance_deg m m00 m00_total m_d m_delta m_r mapping margin material material_names'
      + ' max max_angle_deg max_aoi_deg max_candidates max_deg max_diameter_ratio max_error_nm max_field max_hits'
      + ' max_iter max_nodes max_rows max_scatter max_solutions memory_limit_mb merit metric min min_angle_deg min_deg'
      + ' mirror mirror_material mirror_thickness mode model monochromatic monte_carlo mount_cte mount_stress mpsf mtf'
      + ' mtf_nu mueller mutation n n_in n_out name near nodes noise nominal nominal_metrics nonsequential norm_radius'
      + ' note notes now nu nu_max nu_steps nx ny object object_z objective offset op operands optimize order orders otm'
      + ' otm_size out_n out_span output packing page parallel param parameter parameters parts pass path paths pattern'
      + ' per_row period_um perturbations pfd_fs phase_rp phase_rs phi_deg photopic physical_tol pixels plane_deg planes'
      + ' plate plates points pol polarizance polarization polarizer_deg population precision prescription preserve'
      + ' preset probe psf_size pulse pulse_front_delay_fs pupil pupil_b pupil_mm pupil_n pv_waves px py quality query r'
      + ' radius ratio ray ray_b ray_diameter rays reference_c reflectance remove remove_below_nm remove_wavefront'
      + ' requirements residual results retardance1_deg retardance2_deg retardance_deg retardance_max_deg retardance_pct'
      + ' retardance_tol_pct retardances_deg retarder ridge rings rms_spot_um rotation_deg row rows rp rs rss'
      + ' rss_nominal samples scan scene sections seed segments semi_diameter sensor sequence set shelf simplex'
      + ' skip_rows solutions source source_intensity sources spec_deg spectrum spread start starts states status'
      + ' step_fragment steps stokes stop stop_outer stop_plate strategy strehl substrate substrate_nm sum surface'
      + ' surface_mode surfaces sweep system target targets te_total temperatures templates term terms text theta_deg'
      + ' thickness threads threshold through_focus tied tilt time_limit_s title tm_total to to_c tod_fs3 tol tolerance'
      + ' tolerances totals track transmission transpose trials type undo_flip unit units value variables verify'
      + ' verify_rays vertex_mm view voltages warnings wavefront wavelength_nm wavelength_weights wavelengths weights width wl wl_weights'
      + ' wls x y yaml').split(' '),
    SOURCE: ('aim field fields intensity kind luminaire n na name pattern points position radius rays wavelengths').split(' '),
    PRESCRIPTION: ('ambient name rows stop thermal').split(' '),
    ROW: ('aperture array asphere back_medium_of coating coating_taper conic conic_x crystal decenter deformation'
      + ' depolarizer follow front_material front_medium_of global grating grin kind material mesh mirror name'
      + ' nonsequential norm_radius poly qcon radius radius_x reflect_mode scatter semi_diameter stress surface_mode'
      + ' thermal_gradient thickness tilt zernike zernike_set').split(' '),
  };
  const FIELD_SETS = Object.fromEntries(Object.entries(FIELD_NAMES).map(([k, v]) => [k, new Set(v)]));
  function editDistance(s, t) {
    const a = [...s], b = [...t], d = [];
    for (let i = 0; i <= a.length; i++) { d.push([]); for (let j = 0; j <= b.length; j++) {
      if (!i || !j) { d[i].push(i + j); continue; }
      let m = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) m = Math.min(m, d[i - 2][j - 2] + 1);
      d[i].push(m);
    } }
    return d[a.length][b.length];
  }
  function fieldWarnings(req) {
    const out = [], obj = (o) => o && typeof o === 'object' && !Array.isArray(o);
    const unknown = (o, set, place) => {
      if (!obj(o)) return;
      for (const k of Object.keys(o).sort()) {
        if (k[0] === '_' || FIELD_SETS[set].has(k) || o[k] === undefined) continue;
        let best = Infinity, name = '';
        for (const n of FIELD_NAMES[set]) { const e = editDistance(k, n); if (e < best) { best = e; name = n; } }
        out.push(place + 'unknown field `' + k + '` ignored' + (best <= 2 && best < [...k].length ? ' (did you mean `' + name + '`?)' : ''));
      }
    };
    unknown(req, 'REQUEST', ''); unknown(req.source, 'SOURCE', 'source: ');
    for (const key of ['prescription', 'a', 'b']) {
      const p = req[key];
      if (!p || !Array.isArray(p.rows)) continue;
      unknown(p, 'PRESCRIPTION', key + ': '); p.rows.forEach((r, i) => unknown(r, 'ROW', key + ', row ' + (i + 1) + ': '));
    }
    return out;
  }
  let callDepth = 0;
  function call(req) {
    const asked = callDepth === 0 ? req : null;
    callDepth++;
    try {
      if (req && req.prescription && typeof req.prescription === 'object' && !Array.isArray(req.prescription)) {
        const ex = expandArrays(req.prescription);
        if (ex) {
          if (req.cmd === 'expand_arrays') return { prescription: ex[0], rows: ex[0].rows.length, first_row: ex[1] };
          req = Object.assign({}, req, { prescription: ex[0] });
        }
      }
      if (req && req.cmd === 'expand_arrays') {
        const p = req.prescription;
        if (!p || !Array.isArray(p.rows)) throw new Error('expand_arrays needs a prescription');
        return { prescription: p, rows: p.rows.length, first_row: p.rows.map((_, i) => i) };
      }
      const h = req.cmd === 'first_order_inf' ? null : handlers[req.cmd];
      if (!h) return { error: "unknown cmd '" + req.cmd + "'" };
      checkShape(req);
      checkIndices(req);
      req = selectField(req);
      const out = h.call(handlers, req), w = rangeWarnings(req);
      if (asked) w.push(...fieldWarnings(asked));
      if (w.length && out && typeof out === 'object' && !Array.isArray(out)) {
        const all = Array.isArray(out.warnings) ? out.warnings.slice() : typeof out.warnings === 'string' ? [out.warnings] : [];
        for (const x of w) if (!all.includes(x)) all.push(x);
        out.warnings = all;
      }
      return out;
    } catch (e) {
      // A TypeError or SyntaxError here means a field the handler needed was missing or of the wrong kind; say so
      // rather than passing on the bare JavaScript message.
      const msg = String(e && e.message ? e.message : e);
      if (e instanceof TypeError || e instanceof SyntaxError || e instanceof RangeError) return { error: 'bad ' + (req && req.cmd) + ' request: a field is missing or has the wrong type (' + msg + ')' };
      return { error: msg };
    } finally { callDepth--; }
  }
  // ───────── batch tracer at a chosen precision (mirrors hprec.rs, batch.rs) ─────────
  // Each arithmetic is { name, EPS, from, add, sub, mul, div, neg, sqrt, ap (≈ value as a number), dd ([hi, lo]) }.
  // f32 rounds every operation with Math.fround: a correctly rounded f64 result rounded again to f32 is the
  // correctly rounded f32 result for + − × ÷ √, so this is IEEE single arithmetic, as Rust's f32.
  const BATCH_MAX_RAYS = 20000000, BATCH_MAX_LISTED = 100000, BATCH_TINY = 1e-30, BATCH_MAX_COEFFS = 12, BATCH_MAX_DEGREE = 20, BATCH_MAX_QCON = 30;
  function eftOps(R, splitter) {
    const twoSum = (a, b) => { const s = R(a + b), bb = R(s - a); return [s, R(R(a - R(s - bb)) + R(b - bb))]; };
    const quickTwoSum = (a, b) => { const s = R(a + b); return [s, R(b - R(s - a))]; };
    const split = (a) => { const t = R(splitter * a), hi = R(t - R(t - a)); return [hi, R(a - hi)]; };
    const twoProd = (a, b) => {
      const p = R(a * b), [ah, al] = split(a), [bh, bl] = split(b);
      return [p, R(R(R(R(R(ah * bh) - p) + R(ah * bl)) + R(al * bh)) + R(al * bl))];
    };
    // three_sum(a, b, c) → [a, b, c]; three_sum2(a, b, c) → [a, b]
    const threeSum = (a, b, c) => { const [t1, t2] = twoSum(a, b), [s, t3] = twoSum(c, t1), [u, v] = twoSum(t2, t3); return [s, u, v]; };
    const threeSum2 = (a, b, c) => { const [t1, t2] = twoSum(a, b), [s, t3] = twoSum(c, t1); return [s, R(t2 + t3)]; };
    return { R, twoSum, quickTwoSum, split, twoProd, threeSum, threeSum2 };
  }
  const EF32 = eftOps(Math.fround, 4097), EF64 = eftOps((x) => x, 134217729);
  function doubleWord(E) {
    const R = E.R;
    const mk = (hi, lo) => { const [h, l] = E.quickTwoSum(hi, lo); return [h, l]; };
    const add = (a, b) => {
      const [s1, s2] = E.twoSum(a[0], b[0]), [t1, t2] = E.twoSum(a[1], b[1]);
      const [u1, u2] = E.quickTwoSum(s1, R(s2 + t1));
      return E.quickTwoSum(u1, R(u2 + t2));
    };
    const neg = (a) => [-a[0], -a[1]];
    const sub = (a, b) => add(a, neg(b));
    const mul = (a, b) => {
      const [p1, p2] = E.twoProd(a[0], b[0]);
      return E.quickTwoSum(p1, R(p2 + R(R(a[0] * b[1]) + R(a[1] * b[0]))));
    };
    const mulWord = (a, b) => { const [p1, p2] = E.twoProd(a[0], b); return E.quickTwoSum(p1, R(p2 + R(a[1] * b))); };
    const div = (a, b) => {
      const q1 = R(a[0] / b[0]); let r = sub(a, mulWord(b, q1));
      const q2 = R(r[0] / b[0]); r = sub(r, mulWord(b, q2));
      const q3 = R(r[0] / b[0]);
      return add(E.quickTwoSum(q1, q2), [q3, 0]);
    };
    const sqrt = (a) => {
      if (!(a[0] > 0)) return a[0] === 0 ? [0, 0] : [NaN, NaN];
      const x = R(1 / R(Math.sqrt(a[0]))), ax = R(a[0] * x);
      const y = E.twoSum(ax, R(sub(a, mul([ax, 0], [ax, 0]))[0] * R(x * 0.5)));
      return add(y, [R(sub(a, mul(y, y))[0] * R(0.5 / y[0])), 0]);
    };
    return { mk, add, sub, mul, div, neg, sqrt };
  }
  function qfOps() {
    const E = EF32, R = Math.fround, q = E.quickTwoSum;
    // bottom-up quick_two_sum, then top-down two_sum: exact whatever the sizes, no branches (as Qf::renorm)
    const renorm = (c0, c1, c2, c3, c4) => {
      if (!Number.isFinite(c0)) return [c0, c1, c2, c3];
      let s; [s, c4] = q(c3, c4); [s, c3] = q(c2, s); [s, c2] = q(c1, s); [c0, c1] = q(c0, s);
      const [s0, e0] = E.twoSum(c0, c1), [s1, e1] = E.twoSum(e0, c2), [s2, e2] = E.twoSum(e1, c3);
      return [s0, s1, s2, R(e2 + c4)];
    };
    const mulWord = (a, b) => {
      const [p0, q0] = E.twoProd(a[0], b); let [p1, q1] = E.twoProd(a[1], b); let [p2, q2] = E.twoProd(a[2], b);
      const p3 = R(a[3] * b);
      const s0 = p0; let s1, s2; [s1, s2] = E.twoSum(q0, p1);
      [s2, q1, p2] = E.threeSum(s2, q1, p2);
      [q1, q2] = E.threeSum2(q1, q2, p3);
      return renorm(s0, s1, s2, q1, R(q2 + p2));
    };
    const neg = (a) => [-a[0], -a[1], -a[2], -a[3]];
    const add = (a, b) => {
      const [s0, t0a] = E.twoSum(a[0], b[0]); let [s1, t1] = E.twoSum(a[1], b[1]); let [s2, t2] = E.twoSum(a[2], b[2]); let [s3, t3] = E.twoSum(a[3], b[3]);
      let t0; [s1, t0] = E.twoSum(s1, t0a);
      [s2, t0, t1] = E.threeSum(s2, t0, t1);
      [s3, t0] = E.threeSum2(s3, t0, t2);
      t2 = R(R(t0 + t1) + t3);
      return renorm(s0, s1, s2, s3, t2);
    };
    const sub = (a, b) => add(a, neg(b));
    const mul = (a, b) => {
      const [p0, q0] = E.twoProd(a[0], b[0]); let [p1, q1] = E.twoProd(a[0], b[1]); let [p2, q2] = E.twoProd(a[1], b[0]);
      let [p3, q3] = E.twoProd(a[0], b[2]); let [p4, q4] = E.twoProd(a[1], b[1]); let [p5, q5] = E.twoProd(a[2], b[0]);
      let q0m = q0, q1m = q1, q2m = q2;
      [p1, p2, q0m] = E.threeSum(p1, p2, q0m);
      [p2, q1m, q2m] = E.threeSum(p2, q1m, q2m);
      [p3, p4, p5] = E.threeSum(p3, p4, p5);
      const [s0, t0a] = E.twoSum(p2, p3); let [s1, t1] = E.twoSum(q1m, p4);
      let s2 = R(q2m + p5), t0; [s1, t0] = E.twoSum(s1, t0a);
      s2 = R(s2 + R(t0 + t1));
      let x = R(a[0] * b[3]); x = R(x + R(a[1] * b[2])); x = R(x + R(a[2] * b[1])); x = R(x + R(a[3] * b[0]));
      x = R(x + q0m); x = R(x + q3); x = R(x + q4); x = R(x + q5);
      return renorm(p0, p1, s0, R(s1 + x), s2);
    };
    const div = (a, b) => {
      const b0 = b[0], q0 = R(a[0] / b0); let r = sub(a, mulWord(b, q0));
      const q1 = R(r[0] / b0); r = sub(r, mulWord(b, q1));
      const q2 = R(r[0] / b0); r = sub(r, mulWord(b, q2));
      const q3 = R(r[0] / b0); r = sub(r, mulWord(b, q3));
      return renorm(q0, q1, q2, q3, R(r[0] / b0));
    };
    const D = doubleWord(EF64);
    const dd = (a) => { let acc = [0, 0]; for (let i = 3; i >= 0; i--) acc = D.add(acc, [a[i], 0]); return acc; };
    const sqrt = (a) => {
      const a0 = a[0];
      if (!(a0 > 0)) return a0 === 0 ? [0, 0, 0, 0] : [NaN, NaN, NaN, NaN];
      const h = mulWord(a, 0.5); let r = [R(1 / R(Math.sqrt(a0))), 0, 0, 0];
      for (let i = 0; i < 3; i++) r = add(r, mul(r, sub([0.5, 0, 0, 0], mul(h, mul(r, r)))));
      return mul(a, r);
    };
    const from = (x) => {
      const c0 = R(x), r1 = x - c0, c1 = R(r1), r2 = r1 - c1, c2 = R(r2), c3 = R(r2 - c2);
      return renorm(c0, c1, c2, c3, 0);
    };
    return { name: 'qf128', EPS: 1.262177448353619e-29, from, add, sub, mul, div, neg, sqrt, ap: (a) => { const d = dd(a); return d[0] + d[1]; }, dd };
  }
  const BATCH_ARITH = (() => {
    const F = Math.fround, Df = doubleWord(EF32), Dd = doubleWord(EF64);
    return {
      f32: { name: 'f32', EPS: 5.960464477539063e-8, from: F, add: (a, b) => F(a + b), sub: (a, b) => F(a - b), mul: (a, b) => F(a * b), div: (a, b) => F(a / b), neg: (a) => -a, sqrt: (a) => F(Math.sqrt(a)), ap: (a) => a, dd: (a) => [a, 0] },
      f64: { name: 'f64', EPS: 1.1102230246251565e-16, from: (x) => x, add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b, div: (a, b) => a / b, neg: (a) => -a, sqrt: Math.sqrt, ap: (a) => a, dd: (a) => [a, 0] },
      df64: Object.assign({}, Df, { name: 'df64', EPS: 3.552713678800501e-15, from: (x) => { const hi = F(x); return Df.mk(hi, F(x - hi)); }, ap: (a) => a[0] + a[1], dd: (a) => EF64.twoSum(a[0], a[1]) }),
      qf128: qfOps(),
      dd: Object.assign({}, Dd, { name: 'dd', EPS: 1.232595164407831e-32, from: (x) => [x, 0], ap: (a) => a[0] + a[1], dd: (a) => [a[0], a[1]] }),
    };
  })();
  // double-double constants π/2, ln 2, 2π (hprec::PIO2, LN2, TWO_PI)
  const HP_PIO2 = [Math.PI / 2, 6.123233995736766e-17], HP_LN2 = [Math.LN2, 2.3190468138462996e-17], HP_TWO_PI = [2 * Math.PI, 2.4492935982947064e-16];
  // f64::round: halves away from zero
  const roundAway = (v) => Math.sign(v) * Math.round(Math.abs(v));
  // constants, sine, cosine and exponential in each arithmetic (Real::from_dd, sin_cos, exp; hprec sin_cos_series, exp_series)
  (() => {
    const F = Math.fround, A = BATCH_ARITH;
    A.f32.fromDd = (hi, lo) => F(F(hi) + F(lo));
    A.f64.fromDd = (hi, lo) => hi + lo;
    A.df64.fromDd = (hi, lo) => A.df64.add(A.df64.from(hi), A.df64.from(lo));
    A.qf128.fromDd = (hi, lo) => A.qf128.add(A.qf128.from(hi), A.qf128.from(lo));
    A.dd.fromDd = (hi, lo) => A.dd.mk(hi, lo);
    for (const name of ['f32', 'df64', 'qf128', 'dd']) {
      const X = A[name], f = X.from;
      X.MIN_EXP = name === 'dd' ? -708 : -87;
      X.sinCos = (x) => {
        const k = roundAway(X.ap(x) / (Math.PI / 2));
        if (!(Math.abs(k) < 1e6)) return [f(NaN), f(NaN)];
        const r = X.sub(x, X.mul(f(k), X.fromDd(HP_PIO2[0], HP_PIO2[1]))), r2 = X.mul(r, r);
        let sn = r, cs = f(1), ts = r, tc = f(1);
        const tiny = X.EPS * 1e-2;
        for (let n = 1; n < 30; n++) {
          const m = 2 * n;
          tc = X.div(X.neg(X.mul(tc, r2)), f((m - 1) * m));
          ts = X.div(X.neg(X.mul(ts, r2)), f(m * (m + 1)));
          cs = X.add(cs, tc); sn = X.add(sn, ts);
          if (Math.abs(X.ap(tc)) <= tiny) break;
        }
        switch (((k % 4) + 4) % 4) {
          case 0: return [sn, cs];
          case 1: return [cs, X.neg(sn)];
          case 2: return [X.neg(sn), X.neg(cs)];
          default: return [X.neg(cs), sn];
        }
      };
      X.exp = (x) => {
        const a = X.ap(x);
        if (a < X.MIN_EXP) return f(0);
        if (a > -X.MIN_EXP) return f(Infinity);
        if (Number.isNaN(a)) return f(NaN);
        const m = roundAway(a / Math.LN2), r = X.sub(x, X.mul(f(m), X.fromDd(HP_LN2[0], HP_LN2[1])));
        let sm = f(1), t = f(1);
        for (let n = 1; n < 40; n++) { t = X.div(X.mul(t, r), f(n)); sm = X.add(sm, t); if (Math.abs(X.ap(t)) <= X.EPS * 1e-2) break; }
        return X.mul(sm, f(2 ** m));
      };
    }
    A.f64.MIN_EXP = -708;
    A.f64.sinCos = (x) => [Math.sin(x), Math.cos(x)];
    A.f64.exp = Math.exp;
    // ln: the f64 logarithm refined by two Halley steps y ← y + 2(x − eʸ)/(x + eʸ) (hprec::ln_halley)
    for (const name of ['f32', 'df64', 'qf128', 'dd']) {
      const X = A[name], f = X.from;
      X.ln = (x) => {
        const a = X.ap(x);
        if (!(a > 0)) return f(a === 0 ? -Infinity : NaN);
        let y = f(Math.log(a));
        for (let i = 0; i < 2; i++) { const e = X.exp(y); y = X.add(y, X.div(X.mul(f(2), X.sub(x, e)), X.add(x, e))); }
        return y;
      };
    }
    A.f64.ln = Math.log;
  })();
  function batchPrecision(s) {
    if (!Object.prototype.hasOwnProperty.call(BATCH_ARITH, s)) throw new Error("unknown precision '" + s + "' (f32, df64, f64, qf128, dd)");
    return BATCH_ARITH[s];
  }
  /** The Zernike sum as a polynomial in x and y: [[i, j, [hi, lo]], …] sorted by (i, j), or null above degree 20
   * (as freeform::zernike_monomials: integer polynomials, scaled in double-double). */
  // most triangles in one mesh surface; the BVH boxes' slack, relative to their size (batch::MAX_MESH_TRIANGLES, BOX_SLACK)
  const BATCH_MAX_MESH = 4000000, BATCH_BOX_SLACK = 1e-4;
  function zernikeMonomials(coeffs, norm, standard) {
    const D = BATCH_ARITH.dd, fact = (k) => { let a = 1n; for (let b = 2n; b <= BigInt(k); b++) a *= b; return a; };
    const binom = (n, k) => fact(n) / (fact(k) * fact(n - k));
    const ddInt = (v) => { const hi = Number(v); return D.fromDd(hi, Number(v - BigInt(hi))); };
    const acc = new Map();
    for (let k = 0; k < coeffs.length; k++) {
      const a = coeffs[k];
      if (a === 0) continue;
      let nm;
      if (standard) nm = ffNoll(k + 1); else if (k < 37) nm = FF_FRINGE[k]; else continue;
      const [n, m, sn] = nm;
      if (n > BATCH_MAX_DEGREE) return null;
      const poly = new Map();
      for (let s2 = 0; s2 <= (n - m) / 2; s2++) {
        const c = (s2 % 2 === 0 ? 1n : -1n) * fact(n - s2) / (fact(s2) * fact((n + m) / 2 - s2) * fact((n - m) / 2 - s2));
        const q = (n - m) / 2 - s2;
        for (let t = 0; t <= q; t++) {
          const rq = binom(q, t);
          for (let l = 0; l <= m; l++) {
            const real = l % 2 === 0;
            if (m > 0 && real === !!sn) continue;
            const sign = Math.floor(l / 2) % 2 === 0 ? 1n : -1n;
            const key = (2 * t + m - l) * 64 + 2 * (q - t) + l;
            poly.set(key, (poly.get(key) || 0n) + c * rq * binom(m, l) * sign);
          }
        }
      }
      const nrm = standard ? D.sqrt(D.from(m === 0 ? n + 1 : 2 * (n + 1))) : D.from(1);
      const scale = D.mul(D.from(a), nrm);
      for (const key of [...poly.keys()].sort((x, y) => x - y)) {
        const v = poly.get(key);
        if (v === 0n) continue;
        let term = D.mul(scale, ddInt(v));
        for (let e = 0; e < Math.floor(key / 64) + key % 64; e++) term = D.div(term, D.from(norm));
        acc.set(key, D.add(acc.has(key) ? acc.get(key) : D.from(0), term));
      }
    }
    return [...acc.keys()].sort((x, y) => x - y).map((key) => [Math.floor(key / 64), key % 64, acc.get(key).slice()]).filter((t) => t[2][0] !== 0);
  }
  // the sum of two monomial lists (double-double coefficients), sorted by (i, j), zeros left out (batch::add_monomials)
  function addMonomials(a, b) {
    const D = BATCH_ARITH.dd, acc = new Map();
    for (const [i, j, c] of a.concat(b)) { const key = i * 64 + j; acc.set(key, D.add(acc.has(key) ? acc.get(key) : D.from(0), D.fromDd(c[0], c[1]))); }
    return [...acc.keys()].sort((x, y) => x - y).map((key) => [Math.floor(key / 64), key % 64, acc.get(key).slice()]).filter((t) => t[2][0] !== 0);
  }
  // an even asphere's aₘ r^(2m+4) as monomials, r^(2n) = Σₖ C(n, k) x^(2k) y^(2n−2k), a·C exact (batch::asphere_monomials)
  function asphereMonomials(coeffs) {
    const out = [];
    for (let m = 0; m < coeffs.length; m++) {
      const a = coeffs[m];
      if (a === 0) continue;
      const n = m + 2;
      if (2 * n > BATCH_MAX_DEGREE) return null;
      let c = 1;
      for (let k = 0; k <= n; k++) { out.push([2 * k, 2 * (n - k), EF64.twoProd(a, c)]); c = c * (n - k) / (k + 1); }
    }
    return addMonomials(out, []);
  }
  /** Flatten a prepared system for the batch tracer, or say why it needs the full tracer (as BatchSystem::new). */
  function batchSystem(prep) {
    const out = [];
    let polUnsupported = null;
    // the extinction coefficient of the medium a ray arrives in
    let kappaIn = prep.nAmbient[1];
    prep.sys.surfaces.forEach((s, i) => {
      if (s.nonseq || s.mode === 'pass') return;
      const why = (what) => new Error('surface ' + i + " ('" + s.name + "'): " + what + ' needs the full tracer (backend "cpu", precision "f64" in the other commands)');
      // a ruled grating (geometry only): order, λ/period, the grating vector's direction, cos and sin of its angle
      let grating = null;
      if (s.grating) {
        let rg;
        try { rg = resolveGrating(s.grating, prep.wl); } catch (e) { throw why('a grating it cannot resolve (' + e.message + ')'); }
        const g = rg.g, order = Math.trunc(g.order || 0);
        if (g.phase) throw why('a diffractive phase surface');
        if (g.model !== 'ideal' && Math.abs(order) > Math.max(0, Math.min(40, Math.trunc(g.harmonics === undefined ? 10 : g.harmonics)))) throw why('a grating order beyond its harmonics');
        if (kappaIn !== 0 || (!s.mirror && prep.nAfter[i][1] !== 0)) throw why('a grating next to an absorbing medium');
        const a = (g.angle_deg || 0) * Math.PI / 180;
        grating = { order, ratio: prep.wl / g.period_um, tv: m3v(s.rot, [Math.cos(a), Math.sin(a), 0]), cosA: Math.cos(a), sinA: Math.sin(a), ideal: g.model === 'ideal',
          tPass: g.t_pass === undefined || g.t_pass === null ? 1 : g.t_pass, tBlock: g.t_block === undefined || g.t_block === null ? 0 : g.t_block };
      }
      if (s.crystal) throw why('a crystal');
      if (s.kind === 'mesh' && !s.mesh.tris.length) throw why('an empty mesh');
      if (s.kind === 'mesh' && s.mesh.tris.length > BATCH_MAX_MESH) throw why('more than ' + BATCH_MAX_MESH + ' mesh triangles');
      if (s.kind === 'asphere' && s.asph.length > BATCH_MAX_COEFFS) throw why('more than ' + BATCH_MAX_COEFFS + ' asphere coefficients');
      // shape: kind, c, k (in x for a biconic), c2, k2 (biconic y), coeffs (asphere or Q-con), norm (Q-con), terms [i, j, [hi, lo]]
      const shape = { kind: s.kind, c: s.c, k: s.k, c2: 0, k2: 0, coeffs: s.kind === 'asphere' ? s.asph : [], norm: 1, terms: [] };
      if (s.kind === 'biconic') Object.assign(shape, { c: s.cx, k: s.kx, c2: s.c, k2: s.k });
      else if (s.kind === 'poly') {
        shape.terms = s.terms.map((tm) => {
          const i = tm[0] | 0, j = tm[1] | 0;
          if (!(i >= 0 && i <= BATCH_MAX_DEGREE && j >= 0 && j <= BATCH_MAX_DEGREE)) throw why('a polynomial power outside 0…' + BATCH_MAX_DEGREE);
          return [i, j, [tm[2], 0]];
        });
      } else if (s.kind === 'zernike') {
        const tv = zernikeMonomials(s.ffc, s.ffNorm, s.ffStd);
        if (!tv) throw why('a Zernike term above order ' + BATCH_MAX_DEGREE);
        Object.assign(shape, { kind: 'poly', terms: tv });
      } else if (s.kind === 'qcon') {
        if (s.ffc.length > BATCH_MAX_QCON) throw why('more than ' + BATCH_MAX_QCON + ' Q-con coefficients');
        Object.assign(shape, { coeffs: s.ffc, norm: s.ffNorm });
      }
      // a Zernike deformation: its monomials added to the shape's (a conic base plus Σ a·xⁱyʲ)
      if (s.deform) {
        const dv = zernikeMonomials(s.deform.coeffs, s.deform.norm, s.deform.standard);
        if (!dv) throw why('a deformation term above order ' + BATCH_MAX_DEGREE);
        if (dv.length) {
          let base;
          if (shape.kind === 'plane' || shape.kind === 'conic' || shape.kind === 'poly') base = shape.terms;
          else if (shape.kind === 'asphere') { base = asphereMonomials(shape.coeffs); if (!base) throw why('a deformed asphere with a power above ' + BATCH_MAX_DEGREE); }
          else if (shape.kind === 'mesh') throw why('a deformation on a mesh');
          else throw why('a deformation on a biconic or Q-con surface');
          Object.assign(shape, { kind: 'poly', coeffs: [], terms: addMonomials(base, dv) });
        }
      }
      const co = prep.coatings[i];
      const polWhy = grating && !grating.ideal ? 'an RCWA grating' : !co.isotropic ? 'an anisotropic coating' : s.stress ? 'stress birefringence' : null;
      if (polWhy && !polUnsupported) polUnsupported = 'surface ' + i + " ('" + s.name + "'): " + polWhy + ' needs the full tracer for polarization';
      out.push({ index: i, origin: s.origin, rot: s.rot, ...shape, maxDeg: shape.terms.reduce((a, t) => Math.max(a, t[0], t[1]), 0), ap: s.ap, reflect: !!s.mirror, absorb: s.mode === 'absorb', nOut: prep.nAfter[i][0],
        nOutIm: prep.nAfter[i][1], layers: co.isotropic ? co.iso.map((l) => [l.n[0], l.n[1], l.d]) : [], grating,
        // a triangle mesh: its triangles in BVH order and the BVH (batch::BatchMesh)
        mesh: s.kind === 'mesh' ? s.mesh : null,
        taper: s.coating_taper ? [s.coating_taper.power || 0, s.coating_taper.a2 || 0, s.coating_taper.a4 || 0] : null,
        // a gradient-index medium after the surface: nr2, nr4, nr6, nz1, nz2, nz3 and the step Δt = step/n₀
        grin: s.grin ? [['nr2', 'nr4', 'nr6', 'nz1', 'nz2', 'nz3'].map((c) => s.grin[c] || 0), (s.grin.step_mm > 0 ? s.grin.step_mm : GRIN_STEP_MM) / prep.nAfter[i][0]] : null });
      if (!s.mirror) kappaIn = prep.nAfter[i][1];
    });
    return { nAmbient: prep.nAmbient[0], nAmbientIm: prep.nAmbient[1], wl: prep.wl, surfaces: out, polUnsupported };
  }
  /** Trace rays [{r, k}] through a batch system in arithmetic A (as batch::trace_one); with `pol` each ray also
   * carries its polarization (as batch::BatchPol: prt, q, flux, s_in, p_in, s_out, p_out, hit). */
  function batchTrace(bsys, rays, A, pol) {
    const f = A.from, one = f(1), two = f(2), zero = f(0), half = f(0.5), four = f(4);
    // aperture edges: 1e-9, or 256 roundoffs where the precision cannot place a ray that finely (batch::edge_tolerance)
    const edgeTol = Math.max(256 * A.EPS, 1e-9);
    const vadd = (a, b) => [A.add(a[0], b[0]), A.add(a[1], b[1]), A.add(a[2], b[2])];
    const vsub = (a, b) => [A.sub(a[0], b[0]), A.sub(a[1], b[1]), A.sub(a[2], b[2])];
    const vsc = (a, s) => [A.mul(a[0], s), A.mul(a[1], s), A.mul(a[2], s)];
    const vdot = (a, b) => A.add(A.add(A.mul(a[0], b[0]), A.mul(a[1], b[1])), A.mul(a[2], b[2]));
    const vneg = (a) => [A.neg(a[0]), A.neg(a[1]), A.neg(a[2])];
    const vunit = (a) => { const n = A.sqrt(vdot(a, a)); return [A.div(a[0], n), A.div(a[1], n), A.div(a[2], n)]; };
    const conv = bsys.surfaces.map((s) => ({ origin: s.origin.map(f), rot: s.rot.map((row) => row.map(f)), c: f(s.c), k: f(s.k), c2: f(s.c2), k2: f(s.k2), coeffs: s.coeffs.map(f),
      norm2: A.mul(f(s.norm), f(s.norm)), dcoeffs: s.coeffs.slice(1).map((a, m) => A.mul(f(a), f(m + 6))), terms: s.terms.map(([i, j, a]) => [i, j, A.fromDd(a[0], a[1])]), maxDeg: s.maxDeg, nOut: f(s.nOut),
      nOutC: pol ? [f(s.nOut), f(s.nOutIm)] : null, layers: pol ? s.layers.map((l) => [[f(l[0]), f(l[1])], f(l[2])]) : null,
      grin: s.grin ? [s.grin[0].map(f), f(s.grin[1])] : null, tris: s.mesh ? s.mesh.tris.map((t) => [t.a.map(f), t.b.map(f), t.c.map(f)]) : null }));
    // complex numbers [re, im] in A (batch::Cx)
    const cadd = (a, b) => [A.add(a[0], b[0]), A.add(a[1], b[1])], csub = (a, b) => [A.sub(a[0], b[0]), A.sub(a[1], b[1])];
    const cmul = (a, b) => [A.sub(A.mul(a[0], b[0]), A.mul(a[1], b[1])), A.add(A.mul(a[0], b[1]), A.mul(a[1], b[0]))];
    const cscale = (a, x) => [A.mul(a[0], x), A.mul(a[1], x)], cneg = (a) => [A.neg(a[0]), A.neg(a[1])], cconj = (a) => [a[0], A.neg(a[1])];
    const cI = (a) => [A.neg(a[1]), a[0]], creal = (x) => [x, zero];
    const cdiv = (a, b) => {
      const d = A.add(A.mul(b[0], b[0]), A.mul(b[1], b[1]));
      return [A.div(A.add(A.mul(a[0], b[0]), A.mul(a[1], b[1])), d), A.div(A.sub(A.mul(a[1], b[0]), A.mul(a[0], b[1])), d)];
    };
    // principal square root, the forward branch, the floor at 1e-12 (Cx::q_floor)
    const qFloorA = (z) => {
      const [a, b] = z, m = A.sqrt(A.add(A.mul(a, a), A.mul(b, b)));
      let sq;
      if (A.ap(m) === 0) sq = creal(zero);
      else if (A.ap(a) >= 0) { const re = A.sqrt(A.mul(A.add(m, a), half)); sq = [re, A.div(b, A.mul(re, two))]; }
      else { let im = A.sqrt(A.mul(A.sub(m, a), half)); if (A.ap(b) < 0) im = A.neg(im); sq = [A.div(b, A.mul(im, two)), im]; }
      const sr = A.ap(sq[0]), si = A.ap(sq[1]), n = Math.hypot(sr, si);
      if (si < 0 || (Math.abs(si) <= 1e-14 * Math.max(n, 1e-300) && sr < 0)) sq = cneg(sq);
      return n < 1e-12 ? creal(f(1e-12)) : sq;
    };
    // isotropic stack (batch::iso_film): [r_s, r_p, t_s, t_p], s and p together
    const isoFilm = (nIn, layers, reversed, nOut, k0, a2, dScale) => {
      const a2c = creal(a2), qIn = qFloorA(csub(cmul(nIn, nIn), a2c)), qOut = qFloorA(csub(cmul(nOut, nOut), a2c)), c1 = creal(one);
      const eta = (p, n, q) => (p === 0 ? q : cdiv(cmul(n, n), q));
      const eta0 = [eta(0, nIn, qIn), eta(1, nIn, qIn)], b = [c1, c1], cc = [eta(0, nOut, qOut), eta(1, nOut, qOut)];
      let logScale = zero;
      const n = layers.length;
      for (let j = 0; j < n; j++) {
        const [ln, d] = reversed ? layers[j] : layers[n - 1 - j];
        const q = qFloorA(csub(cmul(ln, ln), a2c)), delta = cscale(q, A.mul(k0, A.mul(d, dScale)));
        const [snR, csR] = A.sinCos(delta[0]), ea = [csR, snR], damp = A.exp(A.mul(f(-2), delta[1]));
        const cs = cscale(cadd(cscale(ea, damp), cconj(ea)), half);
        const sn = cscale(cneg(cI(csub(cscale(ea, damp), cconj(ea)))), half);
        logScale = A.add(logScale, delta[1]);
        for (let p = 0; p < 2; p++) {
          const e = eta(p, ln, q);
          const nb = csub(cmul(cs, b[p]), cI(cmul(cdiv(sn, e), cc[p])));
          const nc = cadd(cneg(cI(cmul(cmul(e, sn), b[p]))), cmul(cs, cc[p]));
          b[p] = nb; cc[p] = nc;
        }
      }
      const scale = A.exp(A.neg(logScale)), rt = [];
      for (let p = 0; p < 2; p++) {
        const den = cadd(cmul(eta0[p], b[p]), cc[p]);
        rt[p] = cdiv(csub(cmul(eta0[p], b[p]), cc[p]), den);
        rt[2 + p] = cscale(cdiv(cscale(eta0[p], two), den), scale);
      }
      const cosRatio = cdiv(cdiv(qIn, nIn), cdiv(qOut, nOut));
      return [rt[0], cneg(rt[1]), rt[2], cmul(rt[3], cosRatio)];
    };
    // |cos θ|^p (1 + a2 sin²θ + a4 sin⁴θ), cos θ the local normal's z (batch::taper_factor)
    const taperFactor = (tp, cz) => {
      let c = A.ap(cz) < 0 ? A.neg(cz) : cz;
      if (A.ap(c) > 1) c = one;
      const pw = tp[0] === 0 ? one : A.ap(c) <= 0 ? f(tp[0] > 0 ? 0 : Infinity) : A.exp(A.mul(f(tp[0]), A.ln(c)));
      const s2 = A.sub(one, A.mul(c, c));
      return A.mul(pw, A.add(one, A.mul(s2, A.add(f(tp[1]), A.mul(s2, f(tp[2]))))));
    };
    const vcross = (a, b) => [A.sub(A.mul(a[1], b[2]), A.mul(a[2], b[1])), A.sub(A.mul(a[2], b[0]), A.mul(a[0], b[2])), A.sub(A.mul(a[0], b[1]), A.mul(a[1], b[0]))];
    const mat3 = (a, b, mul, addf) => { const o = []; for (let ij = 0; ij < 9; ij++) { const i = (ij / 3) | 0, j = ij % 3; o.push(addf(addf(mul(a[3 * i], b[j]), mul(a[3 * i + 1], b[3 + j])), mul(a[3 * i + 2], b[6 + j]))); } return o; };
    // wavenumber in rad/nm
    const k0 = pol ? A.div(A.fromDd(HP_TWO_PI[0], HP_TWO_PI[1]), A.mul(f(bsys.wl), f(1000))) : null;
    const toGlobal = (m, v) => [0, 1, 2].map((i) => A.add(A.add(A.mul(m[i][0], v[0]), A.mul(m[i][1], v[1])), A.mul(m[i][2], v[2])));
    const toLocal = (m, v) => [0, 1, 2].map((i) => A.add(A.add(A.mul(m[0][i], v[0]), A.mul(m[1][i], v[1])), A.mul(m[2][i], v[2])));
    function conicRootsR(c, k, o, d) {
      const g = A.add(one, k);
      const a = A.mul(c, A.add(A.add(A.mul(d[0], d[0]), A.mul(d[1], d[1])), A.mul(A.mul(g, d[2]), d[2])));
      const b = A.mul(two, A.sub(A.mul(c, A.add(A.add(A.mul(o[0], d[0]), A.mul(o[1], d[1])), A.mul(A.mul(g, o[2]), d[2]))), d[2]));
      const cc = A.sub(A.mul(c, A.add(A.add(A.mul(o[0], o[0]), A.mul(o[1], o[1])), A.mul(A.mul(g, o[2]), o[2]))), A.mul(two, o[2]));
      const disc = A.sub(A.mul(b, b), A.mul(A.mul(four, a), cc)), out = [null, null];
      if (A.ap(disc) < 0) return out;
      const sq = A.sqrt(disc), bPos = A.ap(b) >= 0;
      const qv = bPos ? A.neg(A.mul(half, A.add(b, sq))) : A.neg(A.mul(half, A.sub(b, sq)));
      const near = bPos ? 1 : 0, far = 1 - near;
      const cand = [[near, Math.abs(A.ap(qv)) < BATCH_TINY ? null : A.div(cc, qv)], [far, Math.abs(A.ap(a)) < BATCH_TINY ? null : A.div(qv, a)]];
      for (const [i, t] of cand) if (t !== null && Number.isFinite(A.ap(t)) && A.ap(A.sub(one, A.mul(A.mul(c, g), A.add(o[2], A.mul(t, d[2]))))) >= -1e-12) out[i] = t;
      return out;
    }
    function conicTR(c, k, o, d) {
      const [t, u] = conicRootsR(c, k, o, d);
      if (t === null) return u;
      if (u === null) return t;
      const [lo, hi] = A.ap(t) < A.ap(u) ? [t, u] : [u, t];
      return A.ap(lo) >= -1e-9 ? lo : hi;
    }
    function conicSag(c, k, r2) {
      const s = A.sub(one, A.mul(A.mul(A.mul(A.add(one, k), c), c), r2));
      if (A.ap(s) < 0) return null;
      const sq = A.sqrt(s), sqm = A.ap(sq) > BATCH_TINY ? sq : f(BATCH_TINY);
      return [A.div(A.mul(c, r2), A.add(one, sq)), A.div(c, A.mul(two, sqm))];
    }
    function asphereSag(s, x, y) {
      const r2 = A.add(A.mul(x, x), A.mul(y, y)), cs = conicSag(s.c, s.k, r2);
      if (!cs) return null;
      let [z, dd] = cs, pw = r2;
      s.coeffs.forEach((a, i) => { dd = A.add(dd, A.mul(A.mul(a, f(i + 2)), pw)); pw = A.mul(pw, r2); z = A.add(z, A.mul(a, pw)); });
      return [z, A.mul(A.mul(two, x), dd), A.mul(A.mul(two, y), dd)];
    }
    // conic base plus Σ a·xⁱyʲ, the powers by repeated products (batch::poly_sag)
    function polySag(s, x, y) {
      const cs = conicSag(s.c, s.k, A.add(A.mul(x, x), A.mul(y, y)));
      if (!cs) return null;
      let z = cs[0], zx = A.mul(A.mul(two, x), cs[1]), zy = A.mul(A.mul(two, y), cs[1]);
      const px = [one], py = [one];
      for (let n = 1; n <= s.maxDeg; n++) { px.push(A.mul(px[n - 1], x)); py.push(A.mul(py[n - 1], y)); }
      for (const [i, j, a] of s.terms) {
        z = A.add(z, A.mul(A.mul(a, px[i]), py[j]));
        if (i > 0) zx = A.add(zx, A.mul(A.mul(A.mul(a, f(i)), px[i - 1]), py[j]));
        if (j > 0) zy = A.add(zy, A.mul(A.mul(A.mul(a, f(j)), px[i]), py[j - 1]));
      }
      return [z, zx, zy];
    }
    // batch::biconic_sag
    function biconicSag(s, x, y) {
      const cx = s.c, kx = s.k, cy = s.c2, ky = s.k2;
      const gx = A.mul(A.mul(A.add(one, kx), cx), cx), gy = A.mul(A.mul(A.add(one, ky), cy), cy);
      const q = A.sub(one, A.add(A.mul(A.mul(gx, x), x), A.mul(A.mul(gy, y), y)));
      if (A.ap(q) < 0) return null;
      const sq = A.sqrt(q), sqm = A.ap(sq) > BATCH_TINY ? sq : f(BATCH_TINY);
      const num = A.add(A.mul(A.mul(cx, x), x), A.mul(A.mul(cy, y), y)), den = A.add(one, sq), den2 = A.mul(den, den);
      return [A.div(num, den), A.div(A.add(A.mul(A.mul(A.mul(two, cx), x), den), A.mul(num, A.div(A.mul(gx, x), sqm))), den2),
        A.div(A.add(A.mul(A.mul(A.mul(two, cy), y), den), A.mul(num, A.div(A.mul(gy, y), sqm))), den2)];
    }
    // Σ wₘ Pₘ^(a,b)(t) (batch::jacobi_sum)
    function jacobiSum(w, a, b, t) {
      if (!w.length) return zero;
      let p0 = one, p1 = A.add(f(a + 1), A.mul(f((a + b + 2) / 2), A.sub(t, one))), sum = w[0];
      if (w.length > 1) sum = A.add(sum, A.mul(w[1], p1));
      for (let k = 2; k < w.length; k++) {
        const c = 2 * k + a + b, a1 = 2 * k * (k + a + b) * (c - 2), a3 = 2 * (k + a - 1) * (k + b - 1) * c;
        const p2 = A.div(A.sub(A.mul(A.mul(f(c - 1), A.add(A.mul(f(c * (c - 2)), t), f(a * a - b * b))), p1), A.mul(f(a3), p0)), f(a1));
        p0 = p1; p1 = p2;
        sum = A.add(sum, A.mul(w[k], p2));
      }
      return sum;
    }
    // batch::qcon_sag
    function qconSag(s, x, y) {
      const r2 = A.add(A.mul(x, x), A.mul(y, y)), cs = conicSag(s.c, s.k, r2);
      if (!cs) return null;
      const uu = A.div(r2, s.norm2), t = A.sub(A.mul(two, uu), one);
      const sm = jacobiSum(s.coeffs, 0, 4, t), ds = jacobiSum(s.dcoeffs, 1, 5, t), u4 = A.mul(uu, uu);
      const dd = A.add(cs[1], A.div(A.add(A.mul(A.mul(two, uu), sm), A.mul(u4, ds)), s.norm2));
      return [A.add(cs[0], A.mul(u4, sm)), A.mul(A.mul(two, x), dd), A.mul(A.mul(two, y), dd)];
    }
    const shapeSag = (kind, s, x, y) => (kind === 'poly' ? polySag(s, x, y) : kind === 'biconic' ? biconicSag(s, x, y) : kind === 'qcon' ? qconSag(s, x, y) : asphereSag(s, x, y));
    function newton(kind, s, o, d, t0) {
      let t = t0;
      for (let it = 0; it < 60; it++) {
        const p = vadd(o, vsc(d, t)), sg = shapeSag(kind, s, p[0], p[1]);
        if (!sg) return null;
        const fv = A.sub(p[2], sg[0]), fp = A.sub(A.sub(d[2], A.mul(sg[1], d[0])), A.mul(sg[2], d[1]));
        if (Math.abs(A.ap(fp)) < 1e-14) return null;
        const dt = A.div(fv, fp);
        t = A.sub(t, dt);
        if (Math.abs(A.ap(dt)) <= 256 * A.EPS * (1 + Math.abs(A.ap(t)))) {
          const q = vadd(o, vsc(d, t)), g = shapeSag(kind, s, q[0], q[1]);
          if (!g) return null;
          return [t, q, vunit([A.neg(g[1]), A.neg(g[2]), one])];
        }
      }
      return null;
    }
    // the nearest triangle ahead (t > 1e-9) by Möller–Trumbore over the BVH (batch::mesh_hit): bounds near 1 and
    // distances compared on differences in A, boxes widened by BATCH_BOX_SLACK (they only cull)
    function meshHit(mesh, tris, o, d) {
      const tol = Math.max(256 * A.EPS, 1e-12), oa = o.map(A.ap), inv = d.map((x) => 1 / A.ap(x));
      const boxHit = (nd, tMax) => {
        let t0 = -Infinity, t1 = tMax, size = 0;
        for (let a = 0; a < 3; a++) size = Math.max(size, Math.abs(nd.hi[a] - nd.lo[a]), Math.abs(nd.lo[a]), Math.abs(nd.hi[a]));
        const mg = BATCH_BOX_SLACK * (1 + size);
        for (let a = 0; a < 3; a++) {
          let ta = (nd.lo[a] - mg - oa[a]) * inv[a], tb = (nd.hi[a] + mg - oa[a]) * inv[a];
          if (ta > tb) { const x = ta; ta = tb; tb = x; }
          t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
          if (t0 > t1 + BATCH_BOX_SLACK * (1 + Math.abs(t1))) return false;
        }
        return true;
      };
      let best = null;
      const stack = [0];
      while (stack.length) {
        const nd = mesh.nodes[stack.pop()];
        const tMax = best ? A.ap(best.t) + tol * (1 + Math.abs(A.ap(best.t))) : Infinity;
        if (!boxHit(nd, tMax)) continue;
        if (nd.left >= 0) { stack.push(nd.left, nd.right); continue; }
        for (let ti = nd.start; ti < nd.start + nd.len; ti++) {
          const [a, b, c] = tris[ti], e1 = vsub(b, a), e2 = vsub(c, a), p = vcross(d, e2), det = vdot(e1, p);
          if (Math.abs(A.ap(det)) < 1e-14) continue;
          const iv = A.div(one, det), sv = vsub(o, a), u = A.mul(vdot(sv, p), iv);
          if (!(A.ap(u) >= -tol && A.ap(A.sub(u, one)) <= tol)) continue;
          const q = vcross(sv, e1), v = A.mul(vdot(d, q), iv);
          if (A.ap(v) < -tol || A.ap(A.sub(A.add(u, v), one)) > tol) continue;
          const t = A.mul(vdot(e2, q), iv), id = mesh.tris[ti].id;
          let better = !best;
          if (best) { const tl = tol * (1 + Math.abs(A.ap(best.t))), dt = A.ap(A.sub(t, best.t)); better = dt < -tl || (Math.abs(dt) <= tl && id < best.id); }
          if (A.ap(t) > 1e-9 && better) best = { t, n: vunit(vcross(e1, e2)), id };
        }
      }
      return best ? [best.t, vadd(o, vsc(d, best.t)), best.n] : null;
    }
    function hit(bs, s, o, d) {
      if (bs.kind === 'mesh') return meshHit(bs.mesh, s.tris, o, d);
      if (bs.kind === 'plane') {
        if (Math.abs(A.ap(d[2])) < 1e-14) return null;
        const t = A.neg(A.div(o[2], d[2]));
        return [t, vadd(o, vsc(d, t)), [zero, zero, one]];
      }
      if (bs.kind === 'conic') {
        const t = conicTR(s.c, s.k, o, d);
        if (t === null) return null;
        const p = vadd(o, vsc(d, t));
        return [t, p, vunit([A.neg(A.mul(s.c, p[0])), A.neg(A.mul(s.c, p[1])), A.sub(one, A.mul(A.mul(s.c, A.add(one, s.k)), p[2]))])];
      }
      if (bs.kind === 'biconic') {
        if (Math.abs(A.ap(d[2])) < 1e-14) return null;
        return newton(bs.kind, s, o, d, A.neg(A.div(o[2], d[2])));
      }
      let t0 = conicTR(s.c, s.k, o, d);
      if (t0 === null) {
        // polynomial and Q-con need a ray that crosses the vertex plane
        if (bs.kind !== 'asphere' && !(Math.abs(A.ap(d[2])) > 1e-14)) return null;
        t0 = A.neg(A.div(o[2], d[2]));
      }
      return newton(bs.kind, s, o, d, t0);
    }
    // gradient-index media (batch::grin_propagate, in A with the same order of operations)
    const vdivA = (v, d) => [A.div(v[0], d), A.div(v[1], d), A.div(v[2], d)];
    const gIndex = (c, n0, p) => {
      const r2 = A.add(A.mul(p[0], p[0]), A.mul(p[1], p[1])), z = p[2];
      return A.add(A.add(n0, A.mul(r2, A.add(c[0], A.mul(r2, A.add(c[1], A.mul(r2, c[2])))))), A.mul(z, A.add(c[3], A.mul(z, A.add(c[4], A.mul(z, c[5]))))));
    };
    const gD = (c, n0, p) => {
      const r2 = A.add(A.mul(p[0], p[0]), A.mul(p[1], p[1])), z = p[2], n = gIndex(c, n0, p);
      const gr = A.add(A.mul(two, c[0]), A.mul(r2, A.add(A.mul(four, c[1]), A.mul(A.mul(r2, f(6)), c[2]))));
      const gz = A.add(c[3], A.mul(z, A.add(A.mul(two, c[4]), A.mul(A.mul(z, f(3)), c[5]))));
      return [A.mul(A.mul(n, gr), p[0]), A.mul(A.mul(n, gr), p[1]), A.mul(n, gz)];
    };
    const gStep = (c, n0, r, t, dt) => {
      const a = vsc(gD(c, n0, r), dt);
      const b = vsc(gD(c, n0, vadd(vadd(r, vsc(t, A.div(dt, two))), vsc(a, A.div(dt, f(8))))), dt);
      const cc = vsc(gD(c, n0, vadd(vadd(r, vsc(t, dt)), vsc(b, A.div(dt, two)))), dt);
      return [vadd(r, vsc(vadd(t, vdivA(vadd(a, vsc(b, two)), f(6))), dt)), vadd(t, vdivA(vadd(vadd(a, vsc(b, four)), cc), f(6)))];
    };
    const id9 = () => [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (i % 4 === 0 ? one : zero));
    const rmul = (a, b) => mat3(a, b, A.mul, A.add);
    const rotBetween = (a, b) => {
      const v = vcross(a, b), c = vdot(a, b), id = id9();
      if (A.ap(A.add(one, c)) < 1e-15) return id;
      const kq = [zero, A.neg(v[2]), v[1], v[2], zero, A.neg(v[0]), A.neg(v[1]), v[0], zero], kk = rmul(kq, kq), d = A.add(one, c);
      return id.map((x, i) => A.add(A.add(x, kq[i]), A.div(kk[i], d)));
    };
    const chordHit = (src, tb, ts, a, b) => {
      const d = vsub(b, a), len = A.sqrt(vdot(d, d));
      if (!(A.ap(len) > 0)) return null;
      const u = vdivA(d, len);
      const o = toLocal(ts.rot, vsub(vadd(src.origin, toGlobal(src.rot, a)), ts.origin)), du = toLocal(ts.rot, toGlobal(src.rot, u));
      const h = hit(tb, ts, o, du);
      return h && A.ap(h[0]) >= 0 && A.ap(A.sub(len, h[0])) >= 0 ? [h[0], h[1], h[2], u] : null;
    };
    const grinPropagateA = (src, tb, ts, r, k) => {
      const [c, dt] = src.grin, n0 = src.nOut;
      let p = toLocal(src.rot, vsub(r, src.origin)), kd = toLocal(src.rot, k), t = vsc(kd, gIndex(c, n0, p));
      let arc = zero, opl = zero, tr = id9();
      for (let it = 0; it < GRIN_MAX_STEPS; it++) {
        const [p1, t1] = gStep(c, n0, p, t, dt);
        if (chordHit(src, tb, ts, p, p1)) {
          let lo = zero, hi = one;
          for (let q = 0; q < GRIN_BISECT; q++) {
            const mid = A.mul(half, A.add(lo, hi));
            if (chordHit(src, tb, ts, p, gStep(c, n0, p, t, A.mul(dt, mid))[0])) hi = mid; else lo = mid;
          }
          const [ph, th] = gStep(c, n0, p, t, A.mul(dt, hi)), h = chordHit(src, tb, ts, p, ph);
          if (!h) return null;
          const [sd, pl, nl, u] = h, ne = gIndex(c, n0, vadd(p, vsc(u, sd)));
          opl = A.add(opl, A.div(A.mul(sd, A.add(A.add(gIndex(c, n0, p), A.mul(four, gIndex(c, n0, vadd(p, vsc(u, A.div(sd, two)))))), ne)), f(6)));
          arc = A.add(arc, sd);
          const ke = vdivA(th, A.sqrt(vdot(th, th)));
          let transport = null;
          if (pol) {
            const m = src.rot.flat(), mt = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
            transport = rmul(rmul(m, rmul(rotBetween(kd, ke), tr)), mt);
          }
          return { arc, opl, pl, nl, kEnd: toGlobal(src.rot, ke), nEnd: ne, transport };
        }
        const d = vsub(p1, p), len = A.sqrt(vdot(d, d));
        opl = A.add(opl, A.div(A.mul(len, A.add(A.add(gIndex(c, n0, p), A.mul(four, gIndex(c, n0, vdivA(vadd(p, p1), two)))), gIndex(c, n0, p1))), f(6)));
        arc = A.add(arc, len);
        const k1 = vdivA(t1, A.sqrt(vdot(t1, t1)));
        if (pol) tr = rmul(rotBetween(kd, k1), tr);
        p = p1; t = t1; kd = k1;
      }
      return null;
    };
    return rays.map((ray) => {
      let r = ray.r.map(f), k = ray.k.map(f), nCur = f(bsys.nAmbient), opl = zero, stop = 'ok', at = 0;
      // the surface whose gradient-index medium the ray is in
      let gcur = null;
      let nCurC = pol ? [f(bsys.nAmbient), f(bsys.nAmbientIm)] : null, flux = one, first = null, last = null;
      let prt = [], qm = [];
      for (let j = 0; j < 9; j++) { prt.push(creal(j % 4 === 0 ? one : zero)); qm.push(j % 4 === 0 ? one : zero); }
      for (let j = 0; j < bsys.surfaces.length; j++) {
        const bs = bsys.surfaces[j], s = conv[j];
        at = bs.index;
        let h, gopl = null;
        if (gcur !== null) {
          // through a gradient-index medium: a curved path to this surface
          const g = grinPropagateA(conv[gcur], bs, s, r, k);
          if (!g) { stop = 'missed'; break; }
          if (g.transport) { prt = mat3(g.transport.map(creal), prt, cmul, cadd); qm = mat3(g.transport, qm, A.mul, A.add); }
          k = g.kEnd; nCur = g.nEnd;
          if (pol) nCurC = [g.nEnd, nCurC[1]];
          h = [g.arc, g.pl, g.nl]; gopl = g.opl;
        } else h = hit(bs, s, toLocal(s.rot, vsub(r, s.origin)), toLocal(s.rot, k));
        if (!h) { stop = 'missed'; break; }
        const [t, pl, nl] = h;
        // entering a gradient-index medium: the index where the ray enters
        let nOut = s.nOut, nOutC = s.nOutC;
        if (s.grin) { nOut = gIndex(s.grin[0], s.nOut, pl); if (pol) nOutC = [nOut, s.nOutC[1]]; }
        if (!apContains(bs.ap, A.ap(pl[0]), A.ap(pl[1]), edgeTol)) { stop = 'vignetted'; break; }
        if (bs.absorb) { stop = 'absorbed'; break; }
        const pos = vadd(s.origin, toGlobal(s.rot, pl));
        let eta = toGlobal(s.rot, nl);
        if (A.ap(vdot(eta, k)) < 0) eta = vneg(eta);
        const ci = vdot(k, eta), reflect = () => vunit(vsub(k, vsc(eta, A.mul(two, ci))));
        // a grating's order: its direction, and what the polarization needs (gy, kzm)
        let gpol = null;
        if (bs.grating) {
          // the vector grating equation (as batch::trace_one)
          const g = bs.grating, tv = g.tv.map(f), tp = vsub(tv, vsc(eta, vdot(tv, eta))), tn = A.sqrt(vdot(tp, tp));
          if (A.ap(tn) < 1e-9) { stop = 'evanescent'; break; }
          const gx = vsc(tp, A.div(one, tn)), gy = vcross(eta, gx), ratio = A.mul(f(g.ratio), tn), mo = f(g.order);
          const kxm = A.add(A.mul(nCur, vdot(k, gx)), A.mul(mo, ratio)), ky0 = A.mul(nCur, vdot(k, gy));
          const n2 = bs.reflect ? nCur : nOut, arg = A.sub(A.sub(A.mul(n2, n2), A.mul(kxm, kxm)), A.mul(ky0, ky0));
          if (!(A.ap(arg) > 0)) { stop = 'evanescent'; break; }
          const kzm = A.sqrt(arg);
          if (!(A.ap(kzm) > 1e-9)) { stop = 'evanescent'; break; }
          const kg = vunit(vadd(vadd(vsc(gx, kxm), vsc(gy, ky0)), vsc(eta, bs.reflect ? A.neg(kzm) : kzm)));
          opl = A.add(opl, A.mul(A.mul(mo, f(g.ratio)), A.add(A.mul(pl[0], f(g.cosA)), A.mul(pl[1], f(g.sinA)))));
          gpol = { kg, gy, kzm, g };
        }
        let kOut, reflecting = true;
        if (gpol) { kOut = gpol.kg; reflecting = !!bs.reflect; }
        else if (bs.reflect) kOut = reflect();
        else {
          const mu = A.div(nCur, nOut), disc = A.sub(one, A.mul(A.mul(mu, mu), A.sub(one, A.mul(ci, ci))));
          if (A.ap(disc) < 0) kOut = reflect();
          else { kOut = vunit(vadd(vsc(k, mu), vsc(eta, A.sub(A.sqrt(disc), A.mul(mu, ci))))); reflecting = false; }
        }
        if (pol) {
          // bases (prt::Basis::incident / exiting)
          const sx = vcross(k, eta);
          const sV = A.ap(vdot(sx, sx)) < 1e-24 ? vunit(vcross(k, Math.abs(A.ap(k[0])) < 0.9 ? [one, zero, zero] : [zero, one, zero])) : vunit(sx);
          const pIn = vcross(k, sV), pOut = vcross(kOut, sV);
          if (gpol) {
            // an ideal grating (as batch::trace_one): P = t_pass·p̂′p̂ᵀ + t_block·ŵ′ŵᵀ + k̂′k̂ᵀ over √flux
            const fl = A.div(gpol.kzm, A.mul(nCur, ci)), amp = A.div(one, A.sqrt(fl)), tpa = A.mul(f(gpol.g.tPass), amp), tba = A.mul(f(gpol.g.tBlock), amp);
            const w = (kk) => vunit(vsub(gpol.gy, vsc(kk, vdot(gpol.gy, kk)))), wi = w(k), wo = w(kOut), pgi = vcross(k, wi), pgo = vcross(kOut, wo);
            const sx2 = vcross(kOut, eta), soV = A.ap(vdot(sx2, sx2)) < 1e-24 ? vunit(vsub(sV, vsc(kOut, vdot(sV, kOut)))) : vunit(sx2), poV = vcross(kOut, soV);
            flux = A.mul(flux, fl);
            const sg = reflecting ? A.neg(one) : one, pm = [], qq = [];
            for (let ij = 0; ij < 9; ij++) {
              const i = (ij / 3) | 0, j = ij % 3;
              pm.push(creal(A.add(A.add(A.mul(A.mul(tpa, pgo[i]), pgi[j]), A.mul(A.mul(tba, wo[i]), wi[j])), A.mul(kOut[i], k[j]))));
              qq.push(A.add(A.add(A.mul(soV[i], sV[j]), A.mul(A.mul(sg, poV[i]), pIn[j])), A.mul(kOut[i], k[j])));
            }
            prt = mat3(pm, prt, cmul, cadd);
            qm = mat3(qq, qm, A.mul, A.add);
            if (!first) first = [sV, pIn];
            last = [soV, poV];
          } else {
          // the coating in the tangent frame of the surface's own normal: reversed from the back
          const cg = vdot(k, toGlobal(s.rot, nl)), a2 = A.mul(A.mul(nCurC[0], nCurC[0]), A.sub(one, A.mul(cg, cg)));
          // a tapered coating: every layer's thickness times the factor at the local normal
          const film = isoFilm(nCurC, s.layers, A.ap(cg) < 0, nOutC, k0, a2, bs.taper ? taperFactor(bs.taper, nl[2]) : one);
          const [j0, j1] = reflecting ? [film[0], film[1]] : [film[2], film[3]];
          // flux factor: cosines on refraction, bulk absorption over the segment
          let fl;
          if (reflecting) fl = one;
          else if (A.ap(A.mul(nCur, ci)) > 0) { let co = vdot(kOut, eta); if (A.ap(co) < 0) co = A.neg(co); fl = A.div(A.mul(nOut, co), A.mul(nCur, ci)); }
          else fl = zero;
          if (A.ap(nCurC[1]) > 0 && A.ap(t) > 0) fl = A.mul(fl, A.exp(A.neg(A.mul(A.mul(A.mul(f(2.0e6), k0), nCurC[1]), t))));
          flux = A.mul(flux, fl);
          // P = s_out s_inᵀ j0 + p_out p_inᵀ j1 + k_out kᵀ;  Q the same with j = (1, ±1)
          const sg = reflecting ? A.neg(one) : one, pm = [], qq = [];
          for (let ij = 0; ij < 9; ij++) {
            const i = (ij / 3) | 0, j = ij % 3, ss = A.mul(sV[i], sV[j]), pp = A.mul(pOut[i], pIn[j]), kk = A.mul(kOut[i], k[j]);
            pm.push(cadd(cadd(cscale(j0, ss), cscale(j1, pp)), creal(kk)));
            qq.push(A.add(A.add(ss, A.mul(A.mul(sg, pOut[i]), pIn[j])), kk));
          }
          prt = mat3(pm, prt, cmul, cadd);
          qm = mat3(qq, qm, A.mul, A.add);
          if (!first) first = [sV, pIn];
          last = [sV, pOut];
          }
        }
        opl = A.add(opl, gopl !== null ? gopl : A.mul(nCur, t));
        if (!reflecting) { nCur = nOut; if (pol) nCurC = nOutC; gcur = bs.grin ? j : null; }
        r = pos; k = kOut;
      }
      const out = { stop, at, r: r.map(A.dd), k: k.map(A.dd), opl: A.dd(opl) };
      if (pol) {
        const z3 = [[0, 0], [0, 0], [0, 0]];
        out.pol = { prt: prt.map((c) => [A.dd(c[0]), A.dd(c[1])]), q: qm.map(A.dd), flux: A.dd(flux),
          s_in: first ? first[0].map(A.dd) : z3, p_in: first ? first[1].map(A.dd) : z3, s_out: last ? last[0].map(A.dd) : z3, p_out: last ? last[1].map(A.dd) : z3, hit: !!first };
      }
      return out;
    });
  }
  /** `mode` of a trace_batch request: true for "plaid" (trace_batch in batch.rs gives the same refusals). */
  function batchPlaidMode(req) {
    let plaid = false;
    if (req.mode !== undefined && req.mode !== null) {
      if (req.mode === 'plaid') plaid = true;
      else if (req.mode !== 'standard') throw new Error('unknown mode ' + JSON.stringify(req.mode) + ' ("standard", "plaid")');
    }
    // who makes a plaid trace's rays: only a GPU makes them itself, and this engine has none
    if (req.generate !== undefined && req.generate !== null && !['auto', 'host', 'device'].includes(req.generate)) throw new Error('unknown generate ' + JSON.stringify(req.generate) + ' ("auto", "host", "device")');
    if (plaid && req.check === true) throw new Error('mode "plaid" keeps no ray to compare: run check in the standard mode, on fewer rays');
    if (req.image !== undefined && req.image !== null && !plaid) throw new Error('image (a grid of ray counts on the image surface) needs mode "plaid"');
    return plaid;
  }
  /** Units of transmission an image cell counts in (reduce.rs WEIGHT_UNIT). */
  const PLAID_UNIT = 1 / 16777216;
  /** Σ1, Σx, Σy, Σx², Σy² of landing points in double-double (reduce.rs Moments). */
  function plaidMoments() {
    const D = BATCH_ARITH.dd, two = (v) => D.add([v[0], 0], [v[1], 0]);
    const m = { n: 0, sx: [0, 0], sy: [0, 0], sxx: [0, 0], syy: [0, 0] };
    m.add = (x, y) => {
      const X = two(x), Y = two(y);
      m.n++; m.sx = D.add(m.sx, X); m.sy = D.add(m.sy, Y); m.sxx = D.add(m.sxx, D.mul(X, X)); m.syy = D.add(m.syy, D.mul(Y, Y));
    };
    // n points by their sums about (x0, y0): Σ(x − x0), Σ(y − y0), Σ(x − x0)², Σ(y − y0)², each [hi, lo]
    // (reduce.rs add_about: what the GPU's reduce pass returns for a block of rays)
    m.addAbout = (n, x0, y0, q) => {
      if (!n) return;
      const nn = [n, 0], X = two(x0), Y = two(y0), [dx, dy, dxx, dyy] = q.map(two), tw = [2, 0];
      m.n += n;
      m.sx = D.add(D.add(m.sx, D.mul(nn, X)), dx); m.sy = D.add(D.add(m.sy, D.mul(nn, Y)), dy);
      m.sxx = D.add(D.add(D.add(m.sxx, D.mul(nn, D.mul(X, X))), D.mul(D.mul(tw, X), dx)), dxx);
      m.syy = D.add(D.add(D.add(m.syy, D.mul(nn, D.mul(Y, Y))), D.mul(D.mul(tw, Y), dy)), dyy);
    };
    m.centroid = () => { const n = [m.n, 0]; return [D.div(m.sx, n)[0], D.div(m.sy, n)[0]]; };
    m.rms = () => {
      const n = [m.n, 0], cx = D.div(m.sx, n), cy = D.div(m.sy, n);
      return Math.sqrt(Math.max(D.sub(D.sub(D.div(D.add(m.sxx, m.syy), n), D.mul(cx, cx)), D.mul(cy, cy))[0], 0));
    };
    return m;
  }
  /** Sums of the rays' polarization figures in double-double (reduce.rs PolSums). */
  function plaidPolSums() {
    const D = BATCH_ARITH.dd, m = { n: 0, t: [0, 0], d: [0, 0], nr: 0, r2: [0, 0] };
    m.add = (t, d, ret) => {
      m.n++; m.t = D.add(m.t, [t, 0]); m.d = D.add(m.d, [d, 0]);
      if (Number.isFinite(ret)) { m.nr++; m.r2 = D.add(m.r2, D.mul([ret, 0], [ret, 0])); }
    };
    // (another set's sums: a PolSums, or what the GPU's reduce pass gives)
    m.merge = (o) => { m.n += o.n; m.t = D.add(m.t, o.t); m.d = D.add(m.d, o.d); m.nr += o.nr; m.r2 = D.add(m.r2, o.r2); };
    // mean transmission, mean diattenuation, RMS retardance (degrees)
    m.means = () => { const n = [Math.max(m.n, 1), 0]; return [D.div(m.t, n)[0], D.div(m.d, n)[0], Math.sqrt(Math.max(D.div(m.r2, [Math.max(m.nr, 1), 0])[0], 0))]; };
    return m;
  }
  /** The plaid image grid of a request (image_grid in batch.rs): { nx, ny, x0, y0, invDx, invDy }. */
  function plaidImageGrid(spec, req, plan) {
    if (typeof spec !== 'object' || Array.isArray(spec)) throw new Error('image must be an object: {nx, ny, half_width, half_height, center}');
    const given = (k) => spec[k] !== undefined && spec[k] !== null;
    const int = (k, d) => { if (!given(k)) return d; if (!(Number.isInteger(spec[k]) && spec[k] >= 1)) throw new Error('image.' + k + ' must be a positive whole number'); return spec[k]; };
    const len = (k) => { if (!given(k)) return null; if (!(typeof spec[k] === 'number' && Number.isFinite(spec[k]) && spec[k] > 0)) throw new Error('image.' + k + ' must be a positive length (mm)'); return spec[k]; };
    const nx = int('nx', 256), ny = int('ny', nx);
    if (nx * ny > 4194304) throw new Error('an image of ' + nx + ' × ' + ny + ' cells: the most is 4194304 cells (2048 × 2048)');
    let c = null;
    if (given('center')) { c = spec.center; if (!(Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === 'number'))) throw new Error('image.center must be [x, y] (mm)'); }
    let hw = len('half_width'), hh = len('half_height');
    if (!(c && hw !== null)) {
      // where a sample of the rays lands (CPU, f64)
      let pilot;
      if (srcKind(req) === 'list') { const step = Math.max(1, Math.ceil(plan.srs.length / 4096)); pilot = plan.srs.filter((b, i) => i % step === 0); }
      else {
        const src = req.source || {}, n = Math.max(1, (src.n !== undefined && src.n !== null ? src.n : req.n || 0) | 0);
        const pattern = src.pattern !== undefined && src.pattern !== null ? src.pattern : req.pattern || '', m = Math.min(n, pattern === 'grid' ? 33 : 1025);
        pilot = sourceRays(Object.assign({}, req, { n: m, source: req.source ? Object.assign({}, req.source, { n: m }) : req.source }), buildSystem(req.prescription), null, false);
      }
      const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
      plan.wls.forEach((wl, wi) => {
        const rays = pilot.filter((b) => b.wl === wl).map((b) => ({ r: b.r, k: unit(b.k) }));
        for (const r of batchTrace(plan.jobs[wi].bsys, rays, BATCH_ARITH.f64, false)) if (r.stop === 'ok') for (let j = 0; j < 2; j++) { lo[j] = Math.min(lo[j], r.r[j][0]); hi[j] = Math.max(hi[j], r.r[j][0]); }
      });
      if (lo[0] > hi[0]) throw new Error('no pilot ray reached the image surface, so the image grid cannot be placed: give image.center and image.half_width');
      if (!c) c = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
      let reach = 0;
      for (let j = 0; j < 2; j++) reach = Math.max(reach, Math.max(hi[j] - c[j], c[j] - lo[j]));
      const auto = Math.max(1.1 * reach, 1e-3, 1e-9 * Math.max(Math.abs(c[0]), Math.abs(c[1])));
      if (hw === null) hw = auto;
    }
    if (hh === null) hh = hw;
    return { nx, ny, x0: c[0] - hw, y0: c[1] - hh, invDx: nx / (2 * hw), invDy: ny / (2 * hh) };
  }
  /** trace_batch with mode "plaid": summed as it is traced (fates, spot moments in double-double, with `polarization`
   * its figures, an optional image grid of ray counts and transmissions); no record is kept per ray. The JavaScript engine makes
   * the rays in one piece (up to BATCH_MAX_RAYS) and traces them a few thousand at a time. */
  function traceBatchPlaid(req) {
    if (typeof req.output === 'string' && req.output !== 'summary') throw new Error('mode "plaid" has no per-ray output (output "' + req.output + '"): it returns the summary, and an image grid on request');
    const t0 = Date.now();
    const plan = traceBatchPlan(Object.assign({}, req, { output: 'summary', mode: undefined, image: undefined }), false);
    batchGenerateCheck(req);
    const { srs, wls, jobs, A, msRays, polar } = plan, nw = wls.length;
    const grid = req.image !== undefined && req.image !== null ? plaidImageGrid(req.image, req, plan) : null;
    const nFields = srs.reduce((m, b) => Math.max(m, b.field + 1), 0);
    const mom = [], counts = { ok: 0, missed: 0, vignetted: 0, absorbed: 0, evanescent: 0 };
    const pols = polar ? [] : null;
    for (let g = 0; g < nFields * nw; g++) { mom.push(plaidMoments()); if (polar) pols.push(plaidPolSums()); }
    const cells = grid ? grid.nx * grid.ny : 0, image = grid ? new Array(cells).fill(0) : null, light = grid && polar ? new Array(cells).fill(0) : null;
    let outside = 0, ms = 0;
    const STEP = 8192;
    jobs.forEach((job, wi) => {
      for (let a = 0; a < job.rays.length; a += STEP) {
        const t1 = Date.now();
        const recs = plan.trace(job.bsys, job.rays.slice(a, a + STEP), A);
        recs.forEach((r, m) => {
          counts[r.stop]++;
          if (r.stop !== 'ok') return;
          const src = srs[job.idx[a + m]], group = src.field * nw + wi;
          mom[group].add(r.r[0], r.r[1]);
          const fig = polar && r.pol && r.pol.hit ? rayPol(polEndBatch(r), unit(src.k), [[1, 0], [0, 0]]) : null;
          if (fig) pols[group].add(fig[3], fig[1], fig[0]);
          if (grid) {
            const u = (r.r[0][0] + r.r[0][1] - grid.x0) * grid.invDx, v = (r.r[1][0] + r.r[1][1] - grid.y0) * grid.invDy;
            if (u >= 0 && v >= 0 && u < grid.nx && v < grid.ny) {
              const c = Math.floor(v) * grid.nx + Math.floor(u);
              image[c]++;
              if (fig) light[c] += Math.round(Math.min(Math.max(fig[3], 0), 64) / PLAID_UNIT); // whole units, as reduce.rs counts them
            } else outside++;
          }
        });
        ms += Date.now() - t1;
      }
    });
    return plaidResponse({ backend: plan.backend, A, n: srs.length, counts, mom, pols, wls, nFields, grid, image, light, outside, ms, msRays, msTotal: Date.now() - t0,
      stream: { chunks: 1, chunk_rays: srs.length, memory_budget_mb: null, memory_available_mb: null, aimed_by_chunk: false }, generated: 'host' });
  }
  /** A plaid trace's response from its sums (trace_batch in batch.rs): `mom` one plaidMoments per field and
   * wavelength, `pols` the same of plaidPolSums (or null), `image` the grid's counts row-major (or null) and
   * `light` each cell's transmission in units of PLAID_UNIT (or null). */
  function plaidResponse(o) {
    const { backend, A, n, counts, mom, pols, wls, nFields, grid, image, light, outside, ms, msRays, msTotal, stream, generated } = o, nw = wls.length;
    const spots = [];
    for (let fi = 0; fi < nFields; fi++) wls.forEach((wl, wi) => {
      const m = mom[fi * nw + wi];
      if (!m.n) return;
      const spot = { field_index: fi, wl, wl_index: wi, rays: m.n, centroid: m.centroid(), rms: m.rms() };
      if (pols) [spot.transmission_mean, spot.diattenuation_mean, spot.retardance_rms_deg] = pols[fi * nw + wi].means();
      spots.push(spot);
    });
    const perS = (t) => (t > 0 ? n / (t / 1e3) : 0), phase = (t) => ({ ms: t, rays_per_s: perS(t) });
    const res = { backend, precision: A.name, unit_roundoff: A.EPS, n, counts, spots, ms, ms_rays: msRays, rays_per_s: perS(ms),
      stream, mode: 'plaid', generated, phases: { generate: phase(msRays), total: phase(msTotal), trace: phase(ms) } };
    if (grid) {
      const dx = 1 / grid.invDx, dy = 1 / grid.invDy, rows = [];
      let inside = 0, max = 0;
      for (let i = 0; i < image.length; i++) { inside += image[i]; if (image[i] > max) max = image[i]; }
      for (let iy = 0; iy < grid.ny; iy++) rows.push(Array.from(image.slice(iy * grid.nx, (iy + 1) * grid.nx)));
      res.image = { nx: grid.nx, ny: grid.ny, x: [grid.x0, grid.x0 + grid.nx * dx], y: [grid.y0, grid.y0 + grid.ny * dy], cell_mm: [dx, dy], inside, outside, max, counts: rows };
      if (light) {
        res.image.transmitted = [];
        for (let iy = 0; iy < grid.ny; iy++) res.image.transmitted.push(Array.from(light.slice(iy * grid.nx, (iy + 1) * grid.nx), (v) => v * PLAID_UNIT));
      }
    }
    if (pols) {
      const all = plaidPolSums();
      pols.forEach(all.merge);
      const [t, d, ret] = all.means();
      res.polarization = { rays: all.n, transmission_mean: t, diattenuation_mean: d, retardance_rms_deg: ret };
    }
    return res;
  }
  /** What the browser's GPU driver (web/gpu.js) needs of a plaid trace_batch request, checked as trace_batch
   * checks it: the batch systems (one per wavelength), the image grid, and the rays either for the device to
   * make itself (`device`: a pupil grid, aimed at the stop or not, as stream.rs next_device gives it) or from
   * the host (`host()`: the plan of batch.plan, every ray in memory). */
  function traceBatchPlaidPlan(req) {
    if (!batchPlaidMode(req)) throw new Error('not a plaid request (mode "plaid")');
    if (typeof req.output === 'string' && req.output !== 'summary') throw new Error('mode "plaid" has no per-ray output (output "' + req.output + '"): it returns the summary, and an image grid on request');
    if (req.precision !== undefined && req.precision !== null && req.precision !== 'f32') throw new Error("the browser's GPU path traces in f32 only (WebGPU cannot keep df64 or qf128 arithmetic exact)");
    const polar = !(req.polarization === undefined || req.polarization === null || req.polarization === false);
    const A = batchPrecision('f32'), sys = buildSystem(req.prescription), at = prepCache(sys);
    const kind = srcKind(req), src = req.source || {};
    const pattern = src.pattern !== undefined && src.pattern !== null ? src.pattern : req.pattern || '';
    const n = src.n !== undefined && src.n !== null ? src.n : req.n || 0;
    const cannot = 'generate "device" needs mode "plaid", backend "gpu" and a pupil grid (pattern "grid"); leave generate out to let the engine choose';
    const hostReq = Object.assign({}, req, { backend: 'gpu', precision: 'f32', output: 'summary', mode: undefined, image: undefined, generate: undefined });
    let device = null, wls, nFields, bsys, msAim = 0, hostPlan = null;
    const host = () => hostPlan || (hostPlan = traceBatchPlan(hostReq, true));
    if ((kind === 'point' || kind === 'collimated') && pattern === 'grid' && req.generate !== 'host') {
      const ls = launches(req), stop = aimStop(req), order = wavelengths(req);
      wls = [];
      for (const w of order) if (!wls.includes(w)) wls.push(w);
      nFields = ls.length;
      bsys = wls.map((wl) => batchSystem(at(wl)));
      const seq = pupilSeq(stop === null ? srcRadius(req) : 1, n), groups = [];
      ls.forEach((l, fi) => order.forEach((wl) => groups.push({ field: fi, wi: wls.indexOf(wl), wl, L: l.L, aim: null })));
      let ok = true, aimSys = null, ext = null;
      if (stop !== null) {
        // each group's aim map, fitted now: one the device cannot step from sends the whole trace to the host
        const t0 = Date.now(), asys = aimingSystem(sys, stop), preps = wls.map((wl) => prepare(asys, wl));
        ext = stopExtent(sys, stop, srcRadius(req));
        try { aimSys = preps.map((p) => batchSystem(p)); } catch (e) { ok = false; }
        for (const g of groups) {
          if (!ok) break;
          const map = aimMap(preps[g.wi], g.L, ext), steps = map ? deviceAimSteps(map, false) : null;
          if (steps === null) { ok = false; break; }
          const r0 = launchRay(g.L, 0, 0);
          g.aim = { map, steps, launch: g.L.dir ? [...r0.r, ...unit(r0.k)] : [...g.L.p, 0, 0, 0] };
        }
        msAim = Date.now() - t0;
        if (!ok && req.generate === 'device') throw new Error('generate "device": the GPU cannot aim these rays at the stop (a seed ray could not be aimed, or the aim is too irregular for a fitted map); leave generate out, and the host aims them');
      }
      if (ok) {
        /** Rays from..to of group g for the device: { point, shared, cols, rows: [[value, end, column at 0], …], aim } */
        const tables = (g, from, to) => {
          const L = g.L, point = !L.dir;
          let shared, col, row;
          if (g.aim) { shared = [...g.aim.launch, ...g.aim.map.frame, 0]; col = (x) => x * ext[0]; row = (y) => y * ext[1]; }
          else if (point) { shared = [L.p[0], L.p[1], L.p[2], 0 - L.p[2]]; col = (x) => x - L.p[0]; row = (y) => y - L.p[1]; }
          else { const r0 = launchRay(L, 0, 0), k = unit(r0.k); shared = [r0.r[2], k[0], k[1], k[2]]; col = (x) => launchRay(L, x, 0).r[0]; row = (y) => launchRay(L, 0, y).r[1]; }
          const cols = [];
          for (let i = 0; i < seq.n; i++) cols.push(col(seq.coord(i)));
          return { point, shared, cols, rows: seq.rowsOf(from, to).map(([iy, end, c0]) => [row(seq.coord(iy)), end, c0]), aim: g.aim };
        };
        device = { per: seq.len, groups, tables, aimed: stop !== null, aimSys };
      }
    } else if (req.generate === 'device') throw new Error(cannot);
    if (!device) { const plan = host(); wls = plan.wls; nFields = plan.srs.reduce((m, b) => Math.max(m, b.field + 1), 0); bsys = plan.jobs.map((j) => j.bsys); }
    if (polar) for (const b of bsys) if (b.polUnsupported) throw new Error(b.polUnsupported);
    const total = device ? device.per * device.groups.length : host().srs.length;
    if (total > 1e11) throw new Error(total + ' rays: the most trace_batch takes is 100000000000');
    const grid = req.image !== undefined && req.image !== null ? plaidImageGrid(req.image, req, { srs: device ? [] : host().srs, wls, jobs: bsys.map((b) => ({ bsys: b })) }) : null;
    return { A, wls, nFields, bsys, grid, polar, device, host, total, msAim, moments: plaidMoments, polSums: plaidPolSums, finish: (o) => plaidResponse(Object.assign({ backend: 'gpu', A, wls, nFields, grid }, o)) };
  }
  function batchGenerateCheck(req) {
    if (req.generate === 'device') throw new Error('generate "device" needs mode "plaid", backend "gpu" and a pupil grid (pattern "grid"); leave generate out to let the engine choose');
  }
  function traceBatchCmd(req) {
    if (batchPlaidMode(req)) return traceBatchPlaid(req);
    batchGenerateCheck(req);
    if (req.output === 'file') throw new Error('this build of the engine cannot write files: output "file" needs the native engine');
    const plan = traceBatchPlan(req, false), outs = [];
    let ms = 0;
    plan.jobs.forEach((job, j) => { const t0 = Date.now(); outs.push(plan.cpu(j, plan.A)); ms += Date.now() - t0; });
    return traceBatchFinish(plan, outs, ms);
  }
  /** trace_batch up to the tracing: the rays, one job per wavelength ({ bsys, idx, rays }) and what the response
   * needs. `gpu`: for the browser's WebGPU driver (web/gpu.js), which traces the jobs at f32 itself and hands the
   * records to traceBatchFinish; the JavaScript engine alone refuses backend "gpu". */
  function traceBatchPlan(req, gpu) {
    const backend = typeof req.backend === 'string' ? req.backend : 'cpu';
    if (backend !== 'cpu' && backend !== 'gpu') throw new Error("unknown backend '" + backend + "' (cpu, gpu)");
    if (backend === 'gpu' && !gpu) throw new Error('this build of the engine has no GPU backend: the JavaScript engine traces on the CPU (backend "cpu")');
    if (gpu && req.precision !== undefined && req.precision !== 'f32') throw new Error("the browser's GPU path traces in f32 only (WebGPU cannot keep df64 or qf128 arithmetic exact)");
    const A = batchPrecision(gpu ? 'f32' : typeof req.precision === 'string' ? req.precision : 'f64'), check = req.check === true;
    // `polarization`: true or an input polarization (the figures are the system's, not the input's)
    const polar = !(req.polarization === undefined || req.polarization === null || req.polarization === false);
    const sys = buildSystem(req.prescription), at = prepCache(sys);
    const tRays = Date.now();
    const srs = sourceRays(req, sys, null, false);
    const msRays = Date.now() - tRays;
    if (srs.length > BATCH_MAX_RAYS) throw new Error(srs.length + ' rays: the most trace_batch takes is ' + BATCH_MAX_RAYS);
    const output = typeof req.output === 'string' ? req.output : srs.length > BATCH_MAX_LISTED ? 'summary' : 'rays';
    if (output !== 'rays' && output !== 'summary') throw new Error("unknown output '" + output + "' (rays, summary, file)");
    const wls = [], jobs = [];
    for (const b of srs) if (!wls.includes(b.wl)) wls.push(b.wl);
    for (const wl of wls) {
      const bsys = batchSystem(at(wl)), idx = [];
      if (polar && bsys.polUnsupported) throw new Error(bsys.polUnsupported);
      srs.forEach((b, i) => { if (b.wl === wl) idx.push(i); });
      jobs.push({ bsys, idx, rays: idx.map((i) => ({ r: srs[i].r, k: unit(srs[i].k) })) });
    }
    // rays traced on the CPU in arithmetic B (an arithmetic or a precision's name); cpu(j, B): job j's rays
    const trace = (bsys, rays, B) => batchTrace(bsys, rays, typeof B === 'string' ? batchPrecision(B) : B, polar), cpu = (j, B) => trace(jobs[j].bsys, jobs[j].rays, B);
    return { backend, A, check, polar, srs, output, wls, jobs, cpu, trace, msRays };
  }
  /** The trace_batch response from a plan and each job's traced records (as batchTrace gives them); `ms` the tracing time. */
  function traceBatchFinish(plan, outs, ms) {
    const { backend, A, check, polar, srs, output, wls, jobs, msRays } = plan;
    const out = new Array(srs.length), ref = check ? new Array(srs.length) : null;
    let msRef = 0;
    jobs.forEach((job, j) => {
      job.idx.forEach((i, m) => { out[i] = outs[j][m]; });
      if (check) { const t1 = Date.now(), want = plan.cpu(j, BATCH_ARITH.dd); msRef += Date.now() - t1; job.idx.forEach((i, m) => { ref[i] = want[m]; }); }
    });
    const dd = (v) => v[0] + v[1], counts = { ok: 0, missed: 0, vignetted: 0, absorbed: 0, evanescent: 0 };
    for (const r of out) counts[r.stop]++;
    const spots = [], nFields = srs.reduce((m, b) => Math.max(m, b.field + 1), 0);
    for (let fi = 0; fi < nFields; fi++) {
      wls.forEach((wl, wi) => {
        const pts = [];
        srs.forEach((b, i) => { if (b.field === fi && b.wl === wl && out[i].stop === 'ok') pts.push([dd(out[i].r[0]), dd(out[i].r[1])]); });
        if (!pts.length) return;
        const n = pts.length; let cx = 0, cy = 0;
        for (const p of pts) { cx += p[0] / n; cy += p[1] / n; }
        const rms = Math.sqrt(pts.reduce((a, p) => a + (p[0] - cx) ** 2 + (p[1] - cy) ** 2, 0) / n);
        spots.push({ field_index: fi, wl, wl_index: wi, rays: n, centroid: [cx, cy], rms });
      });
    }
    const res = { backend, precision: A.name, unit_roundoff: A.EPS, n: out.length, counts, spots, ms, ms_rays: msRays, rays_per_s: ms > 0 ? out.length / (ms / 1e3) : 0 };
    // per ray: transmission (unpolarized), diattenuation, retardance (deg), Jones matrix (first hit's s,p → last hit's)
    const figures = srs.map((b, i) => {
      const g = out[i];
      if (!g.pol || !g.pol.hit || g.stop !== 'ok') return null;
      const pe = polEndBatch(g);
      return [rayPol(pe, unit(b.k), [[1, 0], [0, 0]]), polEndJones(pe)];
    });
    if (polar) {
      const ok = figures.filter((x) => x).map((x) => x[0]), n = Math.max(ok.length, 1), rets = ok.map((f) => f[0]).filter((x) => Number.isFinite(x));
      res.polarization = { rays: ok.length, transmission_mean: ok.reduce((a, f) => a + f[3], 0) / n, diattenuation_mean: ok.reduce((a, f) => a + f[1], 0) / n,
        retardance_rms_deg: Math.sqrt(rets.reduce((a, x) => a + x * x, 0) / Math.max(rets.length, 1)) };
    }
    if (output === 'rays') {
      const more = A.name === 'qf128' || A.name === 'dd', lo = (v) => (v[0] - dd(v)) + v[1];
      res.rays = srs.map((b, i) => {
        const r = out[i], o = { status: r.stop, at: r.at, r: r.r.map(dd), k: r.k.map(dd), opl: dd(r.opl), field_index: b.field, wl: b.wl };
        if (more) { o.r_lo = r.r.map(lo); o.k_lo = r.k.map(lo); o.opl_lo = lo(r.opl); }
        if (figures[i]) { const [fg, j] = figures[i]; o.transmission = fg[3]; o.diattenuation = fg[1]; o.retardance_deg = fg[0]; o.jones_cum = j; }
        return o;
      });
    }
    if (check) {
      let dr = 0, dk = 0, dopl = 0, differ = 0, both = 0, dprt = 0, dflux = 0;
      const d = (a, b) => Math.abs((a[0] - b[0]) + (a[1] - b[1]));
      out.forEach((g, i) => {
        const w = ref[i];
        if (g.pol && w.pol && g.stop === 'ok' && w.stop === 'ok') {
          for (let j = 0; j < 9; j++) dprt = Math.max(dprt, d(g.pol.prt[j][0], w.pol.prt[j][0]), d(g.pol.prt[j][1], w.pol.prt[j][1]));
          dflux = Math.max(dflux, d(g.pol.flux, w.pol.flux));
        }
        if (g.stop !== w.stop) { differ++; return; }
        if (g.stop !== 'ok') return;
        both++;
        for (let j = 0; j < 3; j++) { dr = Math.max(dr, d(g.r[j], w.r[j])); dk = Math.max(dk, d(g.k[j], w.k[j])); }
        dopl = Math.max(dopl, d(g.opl, w.opl));
      });
      res.check = { reference: 'cpu dd', rays_compared: both, fates_differ: differ, max_dr_mm: dr, max_dk: dk, max_dopl_mm: dopl, ms_reference: msRef };
      if (polar) { res.check.max_dprt = dprt; res.check.max_dflux = dflux; }
    }
    return res;
  }
  // ───────── design assistant (mirrors assist.rs) ─────────
  function acall(r) { const o = call(JSON.parse(JSON.stringify(r))); if (o && typeof o.error === 'string') throw new Error(o.error); return o; }
  const aCat = (n) => ({ Catalog: { name: n } });
  const aRow = (name, radius, t, mat, sd) => ({ name, radius, conic: 0, asphere: [], thickness: t, material: mat, semi_diameter: sd });
  const aN = (m, wl) => { try { return index(m, wl)[0]; } catch (e) { return NaN; } };
  function aSag(c, k, h) { const a = 1 - (1 + k) * c * c * h * h; return a < 0 ? NaN : c * h * h / (1 + Math.sqrt(a)); }
  const A_FL = 0.4861327, A_DL = 0.5875618, A_CL = 0.6562725;
  const A_COOKE = [[22.01359, 3.25896, 'N-SK16'], [-435.76044, 6.00755, 'AIR'], [-22.21328, 0.99997, 'N-F2'], [20.29192, 4.75041, 'AIR'], [79.68360, 2.95208, 'N-SK16'], [-18.39533, 42.20778, 'AIR']];
  function designStart(req) {
    const kind = typeof req.kind === 'string' ? req.kind : 'achromat', efl = typeof req.efl === 'number' ? req.efl : 100, fno = typeof req.fno === 'number' ? req.fno : 5;
    const field = Math.max(typeof req.field_deg === 'number' ? req.field_deg : 1, 0);
    if (!(efl > 0) || !(fno >= 0.5)) throw new Error('design_start needs efl > 0 and fno ≥ 0.5');
    let wls = Array.isArray(req.wavelengths) ? req.wavelengths.filter((x) => typeof x === 'number') : [];
    if (!wls.length) wls = [A_FL, A_DL, A_CL];
    const wl = typeof req.wl === 'number' ? req.wl : wls[Math.floor(wls.length / 2)];
    const crown = typeof req.crown === 'string' ? req.crown : kind === 'triplet' ? 'N-SK16' : 'N-BK7', flint = typeof req.flint === 'string' ? req.flint : 'N-F2';
    const d = efl / fno, a = d / 2, sd0 = 1.08 * a + 0.3, te = Math.max(1, 0.04 * d), tmin = Math.max(1, 0.03 * d), phi = 1 / efl, notes = [];
    const centre = (c1, c2, h) => {
      const s1 = aSag(c1, 0, h), s2 = aSag(c2, 0, h);
      if (!(Number.isFinite(s1) && Number.isFinite(s2))) throw new Error('f/' + fno + ' is too fast for ' + ({ achromat: 'an achromat', singlet: 'a singlet', triplet: 'a Cooke triplet', paraboloid: 'a paraboloid' }[kind] || 'this design') + ' of this focal length: a surface is smaller than the beam');
      return Math.max(te + s1 - s2, tmin);
    };
    let stop = 0, aim = 'first', mirror = false, rows;
    if (kind === 'singlet') {
      const n = aN(aCat(crown), wl), k = 2 * (n * n - 1) / (n + 2), c1 = phi / (n - 1) * (k + 1) / 2, c2 = phi / (n - 1) * (k - 1) / 2;
      notes.push('Best-form singlet in ' + crown + ' (n = ' + n.toFixed(4) + '): Coddington shape factor K = 2(n² − 1)/(n + 2) = ' + k.toFixed(3) + ', R₁ = ' + (1 / c1).toFixed(2) + ' mm, R₂ = ' + (1 / c2).toFixed(2) + ' mm, before optimization.');
      const tc = centre(c1, c2, sd0);
      rows = [aRow('Lens front (stop)', 1 / c1, tc, aCat(crown), sd0), aRow('Lens back', 1 / c2, efl, aCat('AIR'), sd0), aRow('Image', null, 0, aCat('AIR'), null)];
    } else if (kind === 'achromat') {
      const m1 = aCat(crown), m2 = aCat(flint), v = (m) => (aN(m, A_DL) - 1) / (aN(m, A_FL) - aN(m, A_CL)), v1 = v(m1), v2 = v(m2);
      if (!Number.isFinite(v1 - v2) || Math.abs(v1 - v2) < 5) throw new Error(crown + ' and ' + flint + ' have Abbe numbers ' + v1.toFixed(1) + ' and ' + v2.toFixed(1) + ': too close for an achromat');
      const pa = phi * v1 / (v1 - v2), pb = -phi * v2 / (v1 - v2), n1 = aN(m1, wl), n2 = aN(m2, wl);
      const c1 = pa / (2 * (n1 - 1)), c2 = -c1, c3 = c2 - pb / (n2 - 1);
      notes.push('Thin-lens achromat ' + crown + ' (V = ' + v1.toFixed(2) + ') + ' + flint + ' (V = ' + v2.toFixed(2) + '): crown power ' + (pa * 1000).toFixed(3) + ' D, flint ' + (pb * 1000).toFixed(3) + ' D (φa/V₁ + φb/V₂ = 0); crown equiconvex to start.');
      const tc = centre(c1, c2, sd0);
      rows = [aRow('Crown front (stop)', 1 / c1, tc, m1, sd0), aRow('Cemented', 1 / c2, tmin, m2, sd0), aRow('Flint back', 1 / c3, efl, aCat('AIR'), sd0), aRow('Image', null, 0, aCat('AIR'), null)];
    } else if (kind === 'triplet') {
      const s = efl / 50; stop = 3; aim = 'stop';
      notes.push('Cooke triplet (SK16 / F2, the classic 50 mm design) scaled by ' + s.toFixed(3) + '; stop at the second element, sized for f/' + fno + '.');
      const names = ['L1 front', 'L1 back', 'L2 front', 'L2 back (stop)', 'L3 front', 'L3 back'];
      rows = A_COOKE.map(([rr, t, m], i) => aRow(names[i], rr * s, t * s, aCat(m === 'N-SK16' ? crown : m), null));
      rows[3].semi_diameter = 0.4 * a;
      rows.push(aRow('Image', null, 0, aCat('AIR'), null));
    } else if (kind === 'paraboloid') {
      mirror = true;
      notes.push('Paraboloidal mirror R = −2f = ' + (-2 * efl).toFixed(2) + ' mm, conic −1: free of spherical aberration on axis; coma limits the field.');
      const m = aRow('Mirror (stop)', -2 * efl, -efl, aCat('AIR'), sd0); m.conic = -1; m.mirror = true;
      rows = [m, aRow('Image', null, 0, aCat('AIR'), null)];
    } else throw new Error("unknown design kind '" + kind + "' (singlet, achromat, triplet, paraboloid)");
    const dname = { singlet: 'Singlet', achromat: 'Achromatic doublet', triplet: 'Cooke triplet' }[kind] || 'Paraboloid';
    let p = { name: typeof req.name === 'string' ? req.name : dname, ambient: aCat('AIR'), rows, stop };
    const fields = field > 0 ? [[0, 0], [0, 0.7 * field], [0, field]] : [[0, 0]];
    const src = { kind: 'collimated', fields, radius: a, pattern: 'grid', n: 7 };
    if (aim === 'stop') src.aim = 'stop';
    const base = (pp, extra) => Object.assign({ prescription: pp, wl, wavelengths: wls, source: src }, extra);
    const sizeStop = (pp) => {
      if (aim !== 'stop') return;
      for (let it = 0; it < 3; it++) {
        const si = acall({ cmd: 'stop_info', prescription: pp, wl });
        if (typeof si.epd !== 'number') throw new Error('no entrance pupil');
        const r0 = typeof pp.rows[stop].semi_diameter === 'number' ? pp.rows[stop].semi_diameter : a;
        pp.rows[stop].semi_diameter = r0 * d / si.epd;
      }
    };
    const refocus = (pp) => {
      const n = pp.rows.length, fo = acall({ cmd: 'first_order', prescription: pp, wl });
      if (fo && typeof fo.bfl === 'number') pp.rows[n - 2].thickness = (typeof pp.rows[n - 2].thickness === 'number' ? pp.rows[n - 2].thickness : 0) + fo.bfl;
    };
    sizeStop(p); refocus(p);
    const n = p.rows.length, vars = [];
    for (let i = 0; i < n - 1; i++) if (typeof p.rows[i].radius === 'number') vars.push({ row: i, param: 'curvature' });
    const ncurv = vars.length;
    if (kind === 'triplet') for (const i of [1, 3]) vars.push({ row: i, param: 'thickness', min: 0.5 });
    vars.push({ row: n - 2, param: 'thickness' });
    const iters = typeof req.max_iter === 'number' ? Math.floor(req.max_iter) : 25;
    const optimise = req.optimize !== false && !mirror && iters > 0;
    const runOpt = (pp, its) => {
      const o = acall(base(pp, { cmd: 'optimize', variables: vars, max_iter: its, operands: { spot_weight: 1, efl: { value: efl, weight: 5 } } }));
      const q = JSON.parse(JSON.stringify(pp));
      vars.forEach((v, j) => {
        const x = o.variables && o.variables[j] ? o.variables[j].value : undefined;
        if (typeof x !== 'number') return;
        if (v.param === 'curvature') q.rows[v.row].radius = Math.abs(x) < 1e-15 ? null : 1 / x;
        else if (v.param === 'thickness') q.rows[v.row].thickness = x;
      });
      return [q, o];
    };
    let mStart = null, mEnd = null, its = 0;
    if (optimise) {
      const [q, o] = runOpt(p, iters);
      p = q; mStart = o.merit_start; mEnd = o.merit; its = o.iterations || 0;
      notes.push('Optimized ' + ncurv + ' curvatures' + (kind === 'triplet' ? ', both air spaces' : '') + ' and the image distance for RMS spot over ' + fields.length + ' field' + (fields.length > 1 ? 's' : '') + ' and ' + wls.length + ' wavelength' + (wls.length > 1 ? 's' : '') + ', f held at ' + efl + ' mm (' + its + ' iterations).');
      sizeStop(p);
    }
    const sei = acall(base(p, { cmd: 'seidel' }));
    for (const s of sei.surfaces || []) {
      if (!Number.isInteger(s.row) || typeof s.y !== 'number' || typeof s.ybar !== 'number') continue;
      const i = s.row;
      if (i === stop) { if (aim !== 'stop') p.rows[i].semi_diameter = Math.round((1.01 * a + 0.02) * 1000) / 1000; continue; }
      p.rows[i].semi_diameter = Math.round((1.06 * (Math.abs(s.y) + Math.abs(s.ybar)) + 0.3) * 100) / 100;
    }
    for (let i = 0; i < Math.max(p.rows.length - 2, 0); i++) {
      if (mirror || aN(p.rows[i].material, wl) < 1.01) continue;
      const sdv = (j) => (typeof p.rows[j].semi_diameter === 'number' ? p.rows[j].semi_diameter : sd0), h = Math.max(sdv(i), sdv(i + 1));
      const cc = (j) => (typeof p.rows[j].radius === 'number' ? 1 / p.rows[j].radius : 0), s1 = aSag(cc(i), 0, h), s2 = aSag(cc(i + 1), 0, h);
      const t = typeof p.rows[i].thickness === 'number' ? p.rows[i].thickness : 0;
      if (Number.isFinite(s1) && Number.isFinite(s2) && t - s1 + s2 < te) p.rows[i].thickness = t + te - (t - s1 + s2);
    }
    if (optimise) { const [q, o] = runOpt(p, 8); p = q; mEnd = o.merit; sizeStop(p); } else refocus(p);
    const fo = acall({ cmd: 'first_order', prescription: p, wl }), sp = acall(base(p, { cmd: 'spots' }));
    const spots = (sp.fields || []).map((f) => ({ field: f.field, rms_um: typeof f.rms === 'number' ? f.rms * 1000 : null, airy_um: typeof f.airy === 'number' ? f.airy * 1000 : null }));
    return { kind, prescription: p, source: src, wl, wavelengths: wls, notes, first_order: fo, spots, merit_start: mStart, merit: mEnd, iterations: its };
  }
  function aFinding(id, sev, title, detail, fix) { const o = { id, severity: sev, title, detail }; if (fix) o.fix = fix; return o; }
  function designReview(req) {
    const p = req.prescription;
    if (!p || !Array.isArray(p.rows)) throw new Error('design_review needs a prescription');
    const rows = p.rows, n = rows.length;
    if (n < 2) throw new Error('design_review needs at least one surface and the image');
    const wl = typeof req.wl === 'number' ? req.wl : 0.55, lam = wl / 1000, out = [];
    let spotRatio = NaN;
    const fo = acall({ cmd: 'first_order', prescription: p, wl }) || {};
    const efl = fo && typeof fo.efl === 'number' ? fo.efl : null;
    let si = null; try { si = acall({ cmd: 'stop_info', prescription: p, wl }); } catch (e) { si = null; }
    const epd = si && typeof si.epd === 'number' ? si.epd : req.source && typeof req.source.radius === 'number' ? 2 * req.source.radius : null;
    const fno = efl !== null && epd !== null && epd > 0 ? Math.abs(efl) / epd : null, dof = fno !== null ? 2 * lam * fno * fno : null;
    if (efl !== null && fno !== null) out.push(aFinding('first_order', 'info', 'f = ' + efl.toFixed(3) + ' mm, f/' + fno.toFixed(2), 'Entrance pupil ' + (epd !== null ? epd : NaN).toFixed(3) + ' mm; depth of focus ±2λN² = ±' + (dof !== null ? dof : NaN).toFixed(4) + ' mm at ' + (wl * 1000).toFixed(1) + ' nm.', null));
    else out.push(aFinding('first_order', 'warn', 'No paraxial focus', 'The system is afocal or its axial ray is lost: first-order quantities are undefined.', null));
    const tImg = typeof rows[n - 2].thickness === 'number' ? rows[n - 2].thickness : 0, hasSrc = req.source && typeof req.source === 'object' && !Array.isArray(req.source);
    if (!hasSrc && typeof fo.bfl === 'number' && dof !== null && Math.abs(fo.bfl) > Math.max(dof, 1e-4))
      out.push(aFinding('focus', 'warn', 'Image plane ' + (-fo.bfl).toFixed(4) + ' mm from the paraxial focus', 'Beyond the depth of focus (±' + dof.toFixed(4) + ' mm): row ' + (n - 1) + ' thickness ' + (tImg + fo.bfl).toFixed(4) + ' mm puts the image at the paraxial focus.', { kind: 'set', row: n - 2, param: 'thickness', value: tImg + fo.bfl }));
    if (hasSrc) {
      const sr = { cmd: 'spots', prescription: p, wl, source: Object.assign({}, req.source, { pattern: 'grid' }) };
      if (req.wavelengths !== undefined) sr.wavelengths = req.wavelengths;
      if (sr.source.n === undefined || sr.source.n === null) sr.source.n = 9;
      let sp = null; try { sp = acall(sr); } catch (e) { sp = null; }
      if (sp) {
        const fs = sp.fields || [];
        let dl = 0, worst = 0, wf = 0;
        fs.forEach((f, k) => {
          const rms = typeof f.rms === 'number' ? f.rms : NaN, airy = typeof f.airy === 'number' ? f.airy : NaN;
          if (rms <= airy) dl++;
          if (rms / airy > worst) { worst = rms / airy; wf = k; }
          const l = typeof f.launched === 'number' ? f.launched : 0, t = typeof f.through === 'number' ? f.through : 0;
          if (l > 0 && t < l) out.push(aFinding('vignetting', t < 0.5 * l ? 'issue' : 'warn', 'Field ' + (k + 1) + ': ' + (100 * (1 - t / l)).toFixed(0) + ' % of the rays are lost', 'Clipped by an aperture or failed (total internal reflection, missed surface). Enlarge the clear apertures that clip, or accept the vignetting.', null));
        });
        let ms = 0; for (const f of fs) if (typeof f.rms === 'number') ms += f.rms;
        const meanRms = ms / Math.max(fs.length, 1);
        if (typeof sp.focus_shift === 'number' && typeof sp.rms_at_best === 'number' && dof !== null && Math.abs(sp.focus_shift) > Math.max(dof, 1e-4) && sp.rms_at_best < 0.95 * meanRms) {
          const para = typeof fo.bfl === 'number' ? ' The paraxial focus is ' + (-fo.bfl).toFixed(4) + ' mm away.' : '';
          out.push(aFinding('focus', 'warn', 'Image plane ' + (-sp.focus_shift).toFixed(4) + ' mm from the best focus', 'Refocusing (row ' + (n - 1) + ' thickness ' + (tImg + sp.focus_shift).toFixed(4) + ' mm) brings the mean RMS spot from ' + (meanRms * 1000).toFixed(2) + ' µm to ' + (sp.rms_at_best * 1000).toFixed(2) + ' µm.' + para, { kind: 'set', row: n - 2, param: 'thickness', value: tImg + sp.focus_shift }));
        }
        if (fs.length) {
          spotRatio = worst;
          if (dl === fs.length) out.push(aFinding('diffraction', 'ok', 'Diffraction-limited over the field', 'The RMS spot is inside the Airy radius at all ' + fs.length + ' field' + (fs.length > 1 ? 's' : '') + '.', null));
          else out.push(aFinding('diffraction', worst > 5 ? 'warn' : 'info', 'RMS spot up to ' + worst.toFixed(1) + '× the Airy radius (field ' + (wf + 1) + ')', dl + ' of ' + fs.length + ' fields are diffraction-limited.', null));
        }
      }
      const sr2 = { cmd: 'seidel', prescription: p, wl, source: req.source };
      if (req.wavelengths !== undefined) sr2.wavelengths = req.wavelengths;
      let se = null; try { se = acall(sr2); } catch (e) { se = null; }
      if (se && fno !== null) {
        const airy = 1.22 * lam * fno, tr = se.transverse_mm || {};
        const cures = [['spherical', 'Spherical aberration', 'Bend the lenses (shape factor), split the power over more elements, use a higher-index glass, or an asphere near the stop.'],
          ['coma_tangential', 'Coma', 'Bend the elements or move the stop; symmetry about the stop cancels it.'],
          ['astigmatism', 'Astigmatism', 'Move the stop or bend the elements away from it; a meniscus concentric with the stop helps.'],
          ['petzval', 'Field curvature (Petzval)', 'Add negative power far from the stop or a field flattener near the image; high-index positive and low-index negative glasses reduce the Petzval sum.'],
          ['axial_color', 'Axial color', 'Achromatise: pair a crown and a flint (φa/V₁ + φb/V₂ = 0).'],
          ['lateral_color', 'Lateral color', 'Make the design more symmetric about the stop, or correct color in each group.']];
        const ranked = cures.map((c, i) => [Math.abs(typeof tr[c[0]] === 'number' ? tr[c[0]] : 0), i]);
        ranked.sort((x, y) => (y[0] < x[0] ? -1 : y[0] > x[0] ? 1 : x[1] - y[1]));
        const poor = !(spotRatio <= 3);
        for (const [v, i] of ranked.slice(0, 2)) {
          if (v > airy && !(spotRatio <= 1)) {
            const c = cures[i], key = { spherical: 'S1', coma_tangential: 'S2', astigmatism: 'S3', petzval: 'S4', axial_color: 'CL' }[c[0]] || 'CT';
            let top = [0, -1];
            for (const s of se.surfaces || []) { const x = Math.abs(typeof s[key] === 'number' ? s[key] : 0); if (x > top[0]) top = [x, Number.isInteger(s.row) ? s.row : 0]; }
            const at = top[1] >= 0 ? ' Largest contribution: row ' + (top[1] + 1) + '.' : '';
            const bal = poor ? '' : ' (Third order; balanced against higher orders here, the RMS spot is within ' + spotRatio.toFixed(1) + ' Airy radii.)';
            out.push(aFinding('third_order', v > 4 * airy && poor ? 'warn' : 'info', c[1] + ': ' + v.toFixed(4) + ' mm transverse, ' + (v / airy).toFixed(1) + '× the Airy radius', c[2] + at + bal, null));
          }
        }
        if (typeof se.distortion_percent === 'number' && Math.abs(se.distortion_percent) > 1) out.push(aFinding('distortion', 'info', 'Distortion ' + se.distortion_percent.toFixed(2) + ' % at the edge of the field', 'It moves image points without blurring them; a design symmetric about the stop has little.', null));
        const pz = se.longitudinal_mm ? se.longitudinal_mm.petzval_focus : undefined;
        if (typeof pz === 'number' && dof !== null && Math.abs(pz) > dof) out.push(aFinding('field_curvature', 'info', 'Petzval surface sags ' + pz.toFixed(4) + ' mm at the edge of the field', 'More than the depth of focus (±' + dof.toFixed(4) + ' mm): the image is curved.', null));
      }
    }
    const cv = (r) => (typeof r.radius === 'number' ? 1 / r.radius : 0), kOf = (r) => (typeof r.conic === 'number' ? r.conic : 0), sdOf = (r, dflt) => (typeof r.semi_diameter === 'number' ? r.semi_diameter : dflt);
    for (let i = 0; i < n - 1; i++) {
      const a = rows[i], b = rows[i + 1], h = Math.max(sdOf(a, 0), sdOf(b, 0));
      if (h <= 0 || a.mirror === true || i + 1 === n - 1) continue;
      const s1 = aSag(cv(a), kOf(a), sdOf(a, h)), s2 = aSag(cv(b), kOf(b), sdOf(b, h));
      if (!Number.isFinite(s1) || !Number.isFinite(s2)) { const j = Number.isFinite(s1) ? i + 1 : i; out.push(aFinding('aperture', 'issue', 'Row ' + (j + 1) + ': the clear aperture is larger than the surface', 'The semi-diameter exceeds the extent of the sphere or conic; reduce it.', null)); continue; }
      const t = typeof a.thickness === 'number' ? a.thickness : 0, edge = t - s1 + s2;
      if (aN(a.material, wl) > 1.01) {
        if (edge < 0.5) out.push(aFinding('edge', 'issue', 'Row ' + (i + 1) + ': edge thickness ' + edge.toFixed(3) + ' mm', 'Too thin to make (at least about 0.5–1 mm). Thicken the element to an edge of 1 mm: center ' + (t + 1 - edge).toFixed(3) + ' mm.', { kind: 'set', row: i, param: 'thickness', value: t + 1 - edge }));
        if (t < 0.5) out.push(aFinding('centre', 'warn', 'Row ' + (i + 1) + ': center thickness ' + t.toFixed(3) + ' mm', 'Very thin at the center: fragile and hard to polish.', null));
      } else if (edge < 0) out.push(aFinding('overlap', 'issue', 'Rows ' + (i + 1) + ' and ' + (i + 2) + ' intersect at the edge (' + edge.toFixed(3) + ' mm)', 'Widen the air space to clear the edges by 0.2 mm: ' + (t - edge + 0.2).toFixed(3) + ' mm.', { kind: 'set', row: i, param: 'thickness', value: t - edge + 0.2 }));
    }
    const bare = []; let loss = 1, nprev = aN(p.ambient, wl);
    for (let i = 0; i < n - 1; i++) {
      const r = rows[i], nn = aN(r.material, wl), coated = !!(r.coating && Array.isArray(r.coating.items) && r.coating.items.length);
      if (r.mirror !== true && Number.isFinite(nn) && Number.isFinite(nprev)) {
        const rf = ((nn - nprev) / (nn + nprev)) ** 2;
        if (!coated && rf > 0.01) { bare.push(i); loss *= 1 - rf; }
        nprev = nn;
      }
    }
    if (bare.length) out.push(aFinding('coatings', 'warn', bare.length + ' uncoated surface' + (bare.length > 1 ? 's' : '') + ' reflect' + (bare.length > 1 ? '' : 's') + ' more than 1 %', 'Rows ' + bare.map((i) => i + 1).join(', ') + ': together ' + (100 * (1 - loss)).toFixed(1) + ' % lost to reflection (and ghost light). An anti-reflection coating on each recovers most of it.', { kind: 'ar_coat', rows: bare }));
    let worstSev = 0; for (const f of out) worstSev = Math.max(worstSev, { issue: 3, warn: 2, info: 1 }[f.severity] || 0);
    return { findings: out, summary: ['no remarks', 'notes only', 'worth a look', 'needs fixing'][worstSev], efl, fno };
  }
  // ───────── parallel plans (0.28) ─────────
  // planParts(req, n): split a request into independent parts for n workers, or null if it does not split.
  // Returns { parts: [request…], finish(results) → the request that combines them }. Every part and the
  // combining request are ordinary engine calls; the combined result is identical to the unsplit one.
  const PART_KINDS = { tolerance: ['sens', 'mc'], nsc_trace: ['chunks'], stock_match: ['cands'], eyebox: ['pos'], field_map: ['fields'] };
  function planParts(req, n) {
    const kinds = PART_KINDS[req && req.cmd];
    if (!kinds || !(n >= 2)) return null;
    const parts = [], map = [], idle = (kind) => req.cmd === 'tolerance' && (kind === 'sens' ? req._mc_only === true : !!req.monte_carlo && req.monte_carlo.trials === 0);
    for (const kind of kinds) if (!idle(kind)) for (let i = 0; i < n; i++) { parts.push(Object.assign({}, req, { _part: { kind, i, n } })); map.push(kind); }
    return {
      parts,
      finish(results) {
        const pin = {};
        results.forEach((r, k) => {
          if (r && r.error) throw new Error(r.error);
          (pin[map[k]] = pin[map[k]] || []).push(...r._part_out);
        });
        return Object.assign({}, req, { _parts_in: pin });
      },
    };
  }
  // A rough cost of a request, in "ray-surface" units, for the auto choice (calibrated per device by the UI).
  function costUnits(req) {
    const p = req && req.prescription, ns = p && Array.isArray(p.rows) ? p.rows.length : 4;
    const src = (req && req.source) || {}, nf = Array.isArray(src.fields) ? src.fields.length : Array.isArray(src.points) ? src.points.length : 1;
    const nw = Array.isArray(req.wavelengths) && req.wavelengths.length ? req.wavelengths.length : 1;
    const comp = Array.isArray(req.compensators) ? req.compensators.length : 0;
    switch (req.cmd) {
      case 'tolerance': {
        const nr = Math.pow(typeof req.n === 'number' ? req.n : 7, 2) * 0.8 * nf * nw + (req.criterion === 'mtf' ? Math.pow(req.pupil_n || 21, 2) * nf * nw * 2 : req.criterion === 'wavefront_rms_worst_waves' ? Math.pow(req.pupil_n || 11, 2) * nf * 2 : 0), mc = req.monte_carlo || {}, trials = typeof mc.trials === 'number' ? mc.trials : 50;
        const perts = req._mc_only === true ? 0 : ns * 6, per = comp ? (comp + 1) * (typeof req.compensator_iter === 'number' ? req.compensator_iter : 5) * 40 * nf * nw + nr : nr;
        return (2 * perts + trials) * per * ns;
      }
      case 'nsc_trace': { let r = 0; for (const s of req.sources || []) r += typeof s.rays === 'number' ? s.rays : 10000; return r * ns * 3; }
      case 'stock_match': return 2 * (typeof req.max_candidates === 'number' ? req.max_candidates : 6) * (typeof req.max_iter === 'number' ? req.max_iter : 10) * 3 * 49 * nw * ns;
      case 'eyebox': { const g = req.grid || {}; return (g.nx || 5) * (g.ny || 5) * nf * 49 * nw * (ns + 10); }
      case 'field_map': { const g = req.grid || {}, m = typeof req.n === 'number' ? req.n : 11; return ((g.nx || 1) * (g.ny || 1) || nf) * m * m * ns * 3; }
      default: return 0;
    }
  }
  // trace_batch in two halves around the tracing, for the browser's WebGPU driver (web/gpu.js)
  const api = { call, name: 'js', planParts, costUnits, toleranceCostStages, batch: { plan: (req) => traceBatchPlan(req, true), finish: traceBatchFinish, plaid: traceBatchPlaidPlan,
    // one ray's polarization figures (retardance deg, diattenuation, …, transmission) from its end state, as finish computes them
    figure: (pe, k) => rayPol(pe, unit(k), [[1, 0], [0, 0]]), cross } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PTEngineJS = api;
})(typeof self !== 'undefined' ? self : this);
