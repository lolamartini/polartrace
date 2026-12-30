  // ═════════ HOUSING: barrel, spacers, retainer, and a stop diaphragm around the coaxial lenses ═════════
  // Works in (r, u): u along the axis of the first lens, from its front vertex. Each lens is mapped from its own (r, z)
  // profile. Spacers touch the lenses on their inner corner at a contact radius between the clear aperture and the
  // edge chamfer; their end faces clear the glass by 0.1 mm wherever the glass bulges past the contact plane.
  const HS_MAT = [['al6061', 'Aluminum 6061, black anodized', 2.70], ['brass', 'Brass', 8.50], ['ti', 'Titanium Ti-6Al-4V', 4.43], ['ss303', 'Stainless steel 303', 8.00], ['invar', 'Invar 36', 8.05], ['peek', 'PEEK', 1.32]];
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
      if (Math.abs(Math.abs(dz) - 1) > 1e-7 || lat > 1e-4) { notes.push(e.name + ' is tilted or decentered and is left out of the barrel.'); return; }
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
    // a lens narrower than its bore gets a centering sleeve; the bore-to-lens gap is filled by it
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
  /** a per-part cost model: blank, surfacing, centering and edging, coating, and set-up spread over the lot */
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
      field('Center thickness ± (mm)', I.ct, (v) => set('ct')(v > 0 ? v : null), { id: 'iso-ct' }), field('Diameter −(mm)', I.dia, (v) => set('dia')(v > 0 ? v : null), { id: 'iso-dia' }),
      field('3/ power (fringes)', I.pow, (v) => set('pow')(v >= 0 ? v : null), { id: 'iso-pow' }), field('3/ irregularity (fringes)', I.irr, (v) => set('irr')(v >= 0 ? v : null), { id: 'iso-irr' }),
      field('4/ wedge (arcmin)', I.wedge, (v) => set('wedge')(v >= 0 ? v : null), { id: 'iso-wedge' }), field('5/ surface imperfections', I.sd, (v) => set('sd')(String(v || '').trim() ? (/^5\//.test(v) ? v : '5/' + v) : null), { id: 'iso-sd', text: true }),
      h('p', { class: 'hint', style: 'grid-column:1/-1;margin:2px 0' }, 'Material: ' + I.stress + ' (stress birefringence, nm/cm) · ' + I.bub + ' (bubbles) · ' + I.inh + ' (inhomogeneity and striae). Fringes at 546 nm; the callouts appear in the drawing’s table.'),
      h('div', { class: 'subh', style: 'grid-column:1/-1;margin-top:6px' }, 'Cost estimate'),
      select('Quantity', String(qty), [['1', '1 (prototype)'], ['10', '10'], ['100', '100'], ['1000', '1,000']], (v) => { state.costQty = +v; save(); elDraw(); }, 'cost-qty'),
      h('div', { style: 'grid-column:1/-1' }, stTable(['Item', 'Each', 'Note'], [
        ['Blank', usd(C.mat), num(C.blankG, 1) + ' g at about $' + C.price + '/kg, with cutting waste'],
        ...C.lines.map(([k, v]) => [k, usd(v), I.grade + ' grade']),
        ['Centering and edging', usd(C.edge), 'with chamfers'],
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
    const str = (s) => "'" + Array.from(String(s)).map((ch) => (ch === '\\' ? '\\\\' : ch === "'" ? "''" : /[\x20-\x7e]/.test(ch) ? ch : '\\X2\\' + Array.from({ length: ch.length }, (_, i) => ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('') + '\\X0\\')).join('') + "'";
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
    // an assembly: one part (product, shape, material) per solid, placed at the origin (solids are in global coordinates)
    const top = W.add("SHAPE_REPRESENTATION(" + W.str(title) + ',(' + origin + '),' + ctx + ')');
    W.add('SHAPE_DEFINITION_REPRESENTATION(' + pds + ',' + top + ')');
    let nPart = 0;
    const part = (solid, name, material) => {
      const pn = W.str(name), p2 = W.add('PRODUCT(' + pn + ',' + pn + ",'',(" + pc + '))');
      W.add("PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(" + p2 + '))');
      const f2 = W.add("PRODUCT_DEFINITION_FORMATION(''," + "''," + p2 + ')'), d2 = W.add("PRODUCT_DEFINITION('design',''," + f2 + ',' + pdc + ')'), s2 = W.add("PRODUCT_DEFINITION_SHAPE(''," + "''," + d2 + ')');
      const a2 = W.ax2([0, 0, 0], [0, 0, 1], [1, 0, 0]), r2 = W.add('ADVANCED_BREP_SHAPE_REPRESENTATION(' + pn + ',(' + a2 + ',' + solid + '),' + ctx + ')');
      W.add('SHAPE_DEFINITION_REPRESENTATION(' + s2 + ',' + r2 + ')');
      const nu = W.add("NEXT_ASSEMBLY_USAGE_OCCURRENCE('" + (++nPart) + "'," + pn + ",''," + pd + ',' + d2 + ',$)'), ns = W.add("PRODUCT_DEFINITION_SHAPE(''," + "''," + nu + ')');
      const it = W.add("ITEM_DEFINED_TRANSFORMATION(''," + "''," + a2 + ',' + origin + ')');
      const rr = W.add("(REPRESENTATION_RELATIONSHIP(''," + "''," + r2 + ',' + top + ')REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(' + it + ')SHAPE_REPRESENTATION_RELATIONSHIP())');
      W.add('CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(' + rr + ',' + ns + ')');
      if (material) W.add('MATERIAL_DESIGNATION(' + W.str(material) + ',(' + d2 + '))');
    };
    const solids = [], styled = [];
    for (const b of bodies) {
      // solids written by the engine (prisms, cubes, tilted, and freeform parts): its entities, renumbered after ours
      const ids = b.raw ? (() => { const base = W.L.length; for (const l of b.raw.entities) W.add(l.replace(/#(\d+)/g, (m, n) => '#' + (+n + base))); return b.raw.solids.map((n) => '#' + (n + base)); })() : [stepSolid(W, b)];
      ids.forEach((s, j) => {
        const el = b.raw ? b.raw.elements[j] : null, rn = (i) => (i !== null && i !== undefined && state.rows[i] ? String(state.rows[i].name || '').trim() : '');
        const name = el ? ([rn(el.front), rn(el.back)].filter((x) => x).join(' / ') || 'Element ' + (el.front + 1)) : b.name;
        part(s, name || 'Part', el ? el.material : b.material);
      });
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
    if (styled.length) W.add("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(" + styled.join(',') + '),' + ctx + ')');
    const now = new Date().toISOString().slice(0, 19);
    return 'ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((' + W.str(title + ': optical elements as solids') + "),'2;1');\nFILE_NAME(" + W.str(title) + ",'" + now + "',(''),(''),'Polartrace','Polartrace','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n" + W.L.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n';
  }
  /** sphere centers of an element's optical faces in its own (r, z) */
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
      bodies.push({ name: e.name, material: e.mirror ? (P.m.substrate || '') : String(state.rows[e.front].material || ''), pts: P.pts, tags: P.tags, ccw: P.ccw, frame: Object.assign({}, fr, { s: P.sgn }), spheres: elSpheres(e, P), colour: e.mirror ? [0.78, 0.8, 0.84] : [0.62, 0.78, 0.95] });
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
    $('#elTools').replaceChildren(...[tgl('Assembly', 'asm', 'Every element in its place, with the traced rays'), h('button', { type: 'button', class: 'btn sm' + (hsCfg().on ? ' on' : ''), id: 'el-housing', 'aria-pressed': hsCfg().on ? 'true' : 'false', title: 'A barrel, spacers, and a retaining ring around the coaxial lenses', onclick: () => { const on = !hsCfg().on; if (on) { el.asm = true; el.section = true; el.cam.fit = true; } hsSet('on', on); } }, 'Housing'), tgl('Section', 'section', 'Cut away a quarter'), tgl('Edges', 'edges'), tgl('Clear apertures', 'ca'), tgl('Grid', 'grid'), tgl('Orthographic', 'ortho'),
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
    $('#elTiles').replaceChildren(...(el.curP ? [tile(e.mirror ? 'Thickness' : 'Center thickness', num(P.ct, 3), 'mm'), e.mirror ? tile('Sag at CA', num(Math.abs(P.F(P.caF) - P.F(0)), 3), 'mm') : tile('Edge thickness', num(P.et, 3), 'mm'),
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
      h('ul', { class: 'elchecks', style: 'grid-column:1/-1' }, ...(warnList.length ? warnList.map(([k, t]) => h('li', { class: k }, t)) : [h('li', { class: 'ok' }, 'Edge thickness, aspect ratio, margin outside the clear aperture, and surface slope are all within the usual shop limits.')])),
      ...(P.err && P.err.length ? [] : isoForm(e, P, m)),
      h('div', { class: 'subh', style: 'grid-column:1/-1;margin-top:6px' }, 'Export'),
      h('div', { class: 'acts', style: 'grid-column:1/-1' },
        h('button', { class: 'btn', type: 'button', id: 'el-stl', onclick: () => elExportStl(false) }, 'STL'), h('button', { class: 'btn', type: 'button', id: 'el-obj', onclick: elExportObj }, 'OBJ'),
        h('button', { class: 'btn', type: 'button', id: 'el-dxf', onclick: elExportDxf }, 'DXF profile'), h('button', { class: 'btn', type: 'button', id: 'el-svg', onclick: elExportSvg }, 'SVG drawing'),
        h('button', { class: 'btn', type: 'button', id: 'el-stl-all', onclick: () => elExportStl(true) }, 'All elements, STL (in place)'), h('button', { class: 'btn', type: 'button', id: 'el-step', onclick: () => elExportStep(false) }, 'All elements, STEP'), h('button', { class: 'btn', type: 'button', id: 'el-cad', onclick: cadDialog }, 'More formats…')),
      h('p', { class: 'hint', style: 'grid-column:1/-1;margin:4px 0 0' }, 'Features are kept with the design (saved, undone, and shared), and every export includes them. STEP writes true solids: planes, cylinders, cones, and spheres exactly, aspheres as surfaces of revolution. Prisms, cubes, tilted parts, and freeforms get plane or B-spline faces from their surfaces.')];
    const fb = $('#elForm'), st = fb.scrollTop; fb.replaceChildren(h('div', { class: 'form' }, ...items.filter(Boolean))); fb.scrollTop = st;
  }
  refreshers.elem = () => { elDraw(); recomputeLens(); };
  window.addEventListener('resize', () => { if (active === 'elem') elDraw3d(); });

