  // ═════════ ELEMENT DESIGNER: mechanical parts, CAD views, drawings ═════════
  // Each optical element (a glass between two surfaces, or a mirror and its substrate) becomes a solid of revolution
  // whose half-profile (r, z) is built from the two optical surfaces plus mechanical features: outer diameter, clear
  // apertures, flat or continued faces outside them, protective chamfers, mounting steps, a center bore, and for mirrors
  // a substrate. Features live in state.rows[front].mech (only the values the user set), so they are saved, undone, and shared.
  const el = { sel: 0, mode: 'glass', edges: true, section: false, ca: true, grid: true, ortho: false, asm: false, rays: true, explode: 0,
    cam: { yaw: -0.95, pitch: 0.42, dist: 80, tx: 0, ty: 0, tz: 0, fit: true }, measure: false, mpts: [], gl: null, cache: new Map(), drawSide: 'drawing' };
  const DENSITY = { 'N-BK7': 2.51, 'N-BK10': 2.39, 'N-K5': 2.59, 'N-BAK4': 3.05, 'N-BAK1': 3.19, 'N-SK2': 3.55, 'N-SK4': 3.54, 'N-SK16': 3.58, 'N-SSK8': 3.33, 'N-PK52A': 3.70, 'N-LAK9': 3.51, 'N-LAK12': 4.10, 'N-LAK22': 3.77,
    'N-LAF2': 4.30, 'N-LASF9': 4.44, 'N-F2': 3.61, 'F2': 3.60, 'N-SF2': 3.86, 'N-SF4': 3.15, 'N-SF5': 4.07, 'N-SF6': 5.18, 'N-SF8': 4.22, 'N-SF10': 4.28, 'N-SF11': 4.74, 'N-SF57': 3.53, 'N-KZFS4': 3.00, 'SF11': 4.74,
    'SIO2': 2.20, 'FUSED SILICA': 2.20, 'CAF2': 3.18, 'MGF2': 3.18, 'BAF2': 4.89, 'SAPPHIRE': 3.98, 'AL2O3': 3.98, 'ZNSE': 5.27, 'ZNS': 4.09, 'GE': 5.33, 'SI': 2.33, 'KBR': 2.75, 'ZERODUR': 2.53, 'ULE': 2.21, 'S-BSL7': 2.52, 'S-TIM2': 3.06, 'PMMA': 1.19, 'PC': 1.20 };
  const SUBSTRATES = [['zerodur', 'Zerodur', 2.53], ['silica', 'Fused silica', 2.20], ['bk7', 'N-BK7', 2.51], ['ule', 'ULE', 2.21], ['al6061', 'Aluminum 6061', 2.70], ['sic', 'Silicon carbide', 3.10]];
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
    if (tmin <= 0) { err.push('The two surfaces cross inside the element (thickness ' + num(tmin, 3) + ' mm). Add center thickness or reduce the clear apertures.'); return { err, warn, m }; }
    const D = m.dia, etMin = Math.max(1, 0.04 * D);
    if (!e.mirror && et < etMin) warn.push(['warn', 'Thin edge: ' + num(et, 2) + ' mm. Aim for at least ' + num(etMin, 2) + ' mm (1 mm or 4 % of the diameter) so it can be edged and mounted.']);
    if (!e.mirror && D / Math.max(ct, et) > 12) warn.push(['warn', 'Thin for its diameter: D/t = ' + num(D / Math.max(ct, et), 1) + '. Above about 10 the part bends in polishing and mounting.']);
    if (e.mirror && D / m.thick > 10) warn.push(['warn', 'Thin substrate: D/t = ' + num(D / m.thick, 1) + '. 6:1 to 8:1 is the usual rule for a mirror that keeps its figure.']);
    const margin = R - Math.max(caF, caB);
    if (margin < 0.5) warn.push(['warn', 'Only ' + num(margin, 2) + ' mm between the clear aperture and the edge. Leave about 1 mm for chamfers, coating fixtures, and mounting.']);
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
    // centerline
    t.push('<line x1="' + (X(zmin) - 30) + '" y1="' + Y(0) + '" x2="' + (X(zmax) + 30) + '" y2="' + Y(0) + '" stroke="' + C.ink + '" stroke-width="0.6" stroke-dasharray="14 3 2 3"/>');
    // clear-aperture ticks
    const caTick = (z, r) => { for (const s of [1, -1]) t.push('<line x1="' + (X(z) - 7) + '" y1="' + Y(s * r) + '" x2="' + (X(z) + 7) + '" y2="' + Y(s * r) + '" stroke="' + C.acc + '" stroke-width="1.4"/>'); };
    caTick(P.F(P.caF), P.caF); if (!e.mirror) caTick(P.B(P.caB), P.caB);
    // dimensions
    const dimH = (z1, z2, y, label, above) => { const ty = y + (above ? -6 : 13); t.push('<line x1="' + X(z1) + '" y1="' + y + '" x2="' + X(z2) + '" y2="' + y + '" stroke="' + C.ink + '" stroke-width="0.7" marker-start="url(#ar' + (forExport ? 'x' : '') + ')" marker-end="url(#ar' + (forExport ? 'x' : '') + ')"/><text x="' + ((X(z1) + X(z2)) / 2) + '" y="' + ty + '" text-anchor="middle" font-size="11" fill="' + C.ink + '">' + label + '</text>'); };
    const ext = (x, y1, y2) => t.push('<line x1="' + x + '" y1="' + y1 + '" x2="' + x + '" y2="' + y2 + '" stroke="' + C.ink + '" stroke-width="0.5"/>');
    // center thickness, below the part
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

