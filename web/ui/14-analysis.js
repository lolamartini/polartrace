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
  const ANA_VIEWS = [['fan', 'Ray fans (transverse aberration)'], ['opd', 'OPD fans'], ['field', 'Field curvature and distortion'], ['foot', 'Footprints and vignetting'], ['seidel', 'Seidel aberrations'], ['nodal', 'Full-field aberrations (nodal)'], ['null', 'Interferometric null test (CGH)'], ['mtf', 'MTF (polychromatic)'], ['tf', 'Through-focus MTF'], ['ee', 'Encircled energy'], ['gauss', 'Gaussian beam (q-parameter)'], ['fiber', 'Fiber coupling (SM / PM)'], ['pop', 'Physical optics propagation'], ['eyebox', 'Eye box: the design seen by an eye'], ['pulse', 'Ultrafast pulse: dispersion and pulse front'], ['pcoh', 'Partially coherent imaging (bars, edges)'], ['sensor', 'Camera sensor: sampling, noise, polarization camera'], ['stop', 'STOP: surface deformations, rigid-body motion, temperature'], ['stock', 'Stock-lens matching'], ['draw', 'Element drawings and CAD export']];
  const ANA_HINT = {
    null: 'Plan the interferometer test of a concave mirror or lens surface at its center of curvature. The departure from the best-fit sphere shows how many fringes the bare test would give; a computer-generated hologram (CGH) between the interferometer focus and the surface turns the spherical wave into the surface’s normals. The whole double-pass test is then traced through the designed CGH: its residual is the null’s design error.',
    nodal: 'Astigmatism and coma across the whole field, from real-ray Zernike fits (Fringe Z5/Z6 and Z7/Z8) on a field grid. In a centered system both vanish on axis; tilting or decentering an element moves these zeros (the nodes) off axis, and astigmatism usually splits into two nodes. Lines show the astigmatism axis, arrows the coma direction, both scaled to the largest; red marks are the fitted nodes. Put the image surface at best focus first: a far-defocused reference adds false coma.',
    foot: 'Where the beam lands on each surface, against its semi-diameter, and how much of the entrance pupil reaches the image at each field. Pick a surface; a 21 × 21 grid per field and wavelength is traced through every surface in one run.',
    stock: 'Replace one lens element of the design by a stock lens. Candidates come from a generic catalog of plano-convex, biconvex, and plano-concave N-BK7 singlets and cemented N-BK7/N-SF11 achromats (D 6–50.8 mm, f 10–1000 mm; radii follow the usual vendor formulas, so check the vendor’s own data before ordering). Lenses whose focal length is within the tolerance of the element’s, and whose diameter covers the element but is at most the given ratio larger, are tried in both orientations. For each, the air spaces before and after it are re-optimized for polychromatic RMS spot with the system focal length held. Candidates that keep the system focal length within the EFL tolerance are ranked first by RMS spot, the others after them (grayed): the air spaces cannot restore the focal length of a single-element system, and a longer focal length would otherwise win on spot size alone. The design itself, with the same air spaces free, is the reference. “Use” puts the lens and its air spaces into the design.',
    fan: 'Transverse ray aberration on the image surface against normalized pupil coordinate, for the tangential (y) and sagittal (x) fans, relative to the primary-wavelength chief ray (so lateral color shows as an offset). Pupil coordinates are on the stop when rays are aimed at it.',
    opd: 'Optical path difference (waves) along the same fans, referred to each wavelength\'s chief ray and its reference sphere centered on the chief-ray image point.',
    field: 'Tangential and sagittal focus positions (from close rays either side of the chief ray) measured from the image surface, and distortion of the chief-ray image height against its paraxial value, for field angles along y up to the largest field. Needs a collimated source.',
    seidel: 'Third-order (Seidel) sums per surface from paraxial marginal and chief rays (Welford): S_I spherical, S_II coma, S_III astigmatism, S_IV Petzval, S_V distortion, C_I axial, and C_II lateral color. Needs a coaxial system without tilts or decenters.',
    mtf: 'Diffraction MTF of the unpolarized PSF (incoherent sum over polarizations, depolarizing surfaces included), every wavelength on the primary wavelength\'s reference sphere so color is included, weighted equally. Tangential = frequencies along y. The gray curves are the same pupil without aberrations.',
    tf: 'MTF at one spatial frequency as the image plane moves along the chief ray, from the same pupil data.',
    ee: 'Fraction of the energy inside a circle about the primary chief-ray image point: diffraction (from the polychromatic PSF), geometric (ray landing points) and the aberration-free limit.',
    gauss: 'A Gaussian beam (1/e² radius w₀ at its waist, optionally elliptical and with M² > 1) carried through the lens with the complex beam parameter q. The ABCD matrices come from real rays traced next to the beam\'s axis, so tilted and folded systems work; x and y are treated separately (the cross-coupling of the two is reported). Primary wavelength; the beam enters along z from the start plane.',
    pop: 'Physical optics propagation: the beam is sampled as a complex field on an N × N grid and diffracted from surface to surface, following a Gaussian pilot beam: by the angular spectrum near a focus, and on a grid of direction cosines against an exact spherical wavefront far from it, so fast beams and tiny foci stay resolved. Each surface is crossed by local rays (exact refraction or reflection, sag and obliquity in the optical path, ray-tube Jacobian for the irradiance), with its aperture and the coating or Fresnel transmission at normal incidence. It includes diffraction by apertures, truncation, aberrations, and focal shift. The map is the irradiance at the image surface (log scale optional); the fiber coupling is the exact overlap with the mode. Coaxial systems only.',
    eyebox: 'An eye looks into the instrument: the Navarro schematic eye (aspheric cornea and lens, accommodation, dispersive media) is placed behind the last row, its cornea at the eye relief, and moved over a grid of positions across the eye box, looking straight ahead. At each position every field is traced to the retina. Brightness is the fraction of the launched rays that pass the eye pupil; blur is the RMS retinal spot as a visual angle; the perceived direction comes from where the image lands on the retina. Pupil swim is how much that direction wanders as the eye moves; uniformity is the dimmest over the brightest position that sees the field. Put the last row of the design where the eye should be (for an afocal instrument, near its exit pupil).',
    draw: 'Manufacturing drawing of each element (lens: a row with glass after it and the next row; mirror: a mirror row with a substrate behind it). Each surface ends at its clear aperture; the edge margin adds a flat annulus out to the mounting diameter. Tolerance codes follow ISO 10110 (0/ stress birefringence, 3/ form in fringes power(irregularity), 4/ centering, 5/ surface imperfections) and are written as you enter them. STEP export writes exact spherical, flat, and cylindrical faces (spheres and flats on a common axis only); STL writes a triangle mesh of any surface. Coordinates are global, in mm.',
    pulse: 'An ultrafast pulse through the design. The spectral phase φ(ω) = ωL/c + coating phase is traced at five frequencies across the pupil (on the central wavelength\'s reference sphere), giving the group delay, group-delay dispersion (GDD) and third-order dispersion (TOD) of every pupil sample. The pulse-front delay is how far the pulse front lags the phase front relative to the chief ray (a lens delays the center of the pulse front, Bor 1988); it lengthens a focused pulse even when the GDD is compensated. The temporal pulse at the reference point is the coherent sum over the pupil; put the image surface at focus. Pre-chirp the input (negative GDD) to compensate the glass.',
    pcoh: 'Image of a one-dimensional object (bars, a sine grating, or an edge) under partially coherent Köhler illumination, by Abbe\'s method: every point of the source (a disk of radius σ, an annulus, or a dipole, in units of the pupil radius) lights the object from its own direction, the object\'s diffraction orders pass through the traced pupil (its apodization and aberrations at the primary wavelength), and the intensities from all source points add. σ = 0 is coherent (cutoff NA/λ), σ = 1 fills the pupil (cutoff 2NA/λ). Periods are in the image plane. The right-hand chart is the contrast of the object against its frequency.',
    sensor: 'A test scene imaged through the design (the polarized image simulation: Mueller PSF of the first field at the primary wavelength, with the input polarization from Rays) onto an image sensor: square pixels with a fill factor, quantum efficiency, dark current, full well, shot and read noise and quantization (12 bits by default; gain = full well / 2^bits). The polarization camera puts 0°, 45°, 90°, and 135° wire-grid micro-polarizers on the pixels in 2 × 2 super-pixels and reconstructs the degree and angle of linear polarization; set the input polarization in Rays → Input. Irradiance is for a scene value of 1.',
    stop: 'Structural–thermal–optical performance. A load case deforms one surface by Fringe Zernike terms (µm, over the semi-diameter unless given; load FEA nodal displacements x, y, dz from a CSV file to fit them, piston and tilt removed as rigid-body motion), moves it rigidly (decenter, axial shift, tilt) and soaks the whole design at a temperature. The deformation is traced exactly as part of the surface. Compared with the nominal design: RMS spot and centroid (boresight) per field on the image surface, best-focus shift, and RMS wavefront and Strehl of the first field. “Apply to the design” keeps the deformation on the row.',
    fiber: 'Coupling into a single-mode or polarization-maintaining fiber at the image surface: the Gaussian beam is sampled as rays (amplitude and wavefront curvature at the start plane), traced with full polarization, and overlapped with the fiber mode backed up to the plane after the last lens. Fresnel and coating losses, aberrations, clipping, and polarization are all included. Defocus blank = at the Gaussian waist. PM fibers report the power in the slow and fast modes and the extinction ratio (PER) for the Lens tab\'s input polarization (linear x when unpolarized).' };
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
    $('#anaTable').replaceChildren(stTable(['Field', 'Through', 'Hits here', 'Center x, y (' + lenUnit() + ')', 'Half-width x, y', 'Largest radius', '% of semi-diameter'],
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
    if (v === 'null') {
      const cand = nullRows();
      if (!cand.length) throw new Error('No curved surface to test: add a mirror or lens surface with a radius.');
      if (!cand.includes(ana.nullRow)) ana.nullRow = cand[0];
      return { cmd: 'null_test', prescription: prescription(), row: ana.nullRow, wl: (ana.nullWl || 632.8) / 1000, cgh_position: ana.nullPos || 0.5, n: 31 };
    }
    if (v === 'nodal') {
      if (state.src.kind !== 'collimated') throw new Error('Full-field aberrations need a collimated beam with field angles (Lens tab → Rays).');
      const F = fieldExtent();
      if (!(F > 0)) throw new Error('Add an off-axis field on the Lens tab: the grid spans ± the largest one.');
      const r = traceReq('nodal_aberrations', {}); r.grid = { nx: ana.nodG || 7, ny: ana.nodG || 7, x_max: F, y_max: F }; r.n = 15; return r;
    }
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
  // rows a null test can plan for: curved standard surfaces
  function nullRows() { const o = []; state.rows.forEach((r, i) => { if ((r.kind || 'standard') === 'standard' && Number.isFinite(r.radius) && r.radius !== 0 && r.sd > 0) o.push(i); }); return o; }
  // full-field display: astigmatism as lines along the axis, coma as arrows, nodes as red crosses
  function nodalPlot(id, d) {
    const cv = $('#' + id); if (!cv) return;
    const { g, w, h: hh } = fitCanvas(cv), gr = d.grid, xm = gr.x_max || 1, ym = gr.y_max || 1, ok = d.fields.filter((f) => !f.error);
    const gap = 28, top = 34, side = Math.max(60, Math.min((w - 3 * gap) / 2, hh - top - 34));
    [['astig', 'Astigmatism (Z5, Z6): line along the axis'], ['coma', 'Coma (Z7, Z8): arrow along the direction']].forEach(([kind, title], pi) => {
      const ox = gap + pi * (side + gap) + Math.max(0, (w - 3 * gap - 2 * side) / 2), oy = top;
      const cell = side / Math.max(gr.nx, gr.ny), pad = cell / 2;
      const X = (x) => ox + pad + (x + xm) / (2 * xm) * (side - 2 * pad), Y = (y) => oy + pad + (ym - y) / (2 * ym) * (side - 2 * pad);
      g.fillStyle = css('--ink2'); g.font = '12px ' + css('--body'); g.textAlign = 'center'; g.fillText(title, ox + side / 2, oy - 12);
      g.strokeStyle = css('--line'); g.lineWidth = 1; g.strokeRect(ox + 0.5, oy + 0.5, side, side);
      g.beginPath(); g.moveTo(X(0), oy); g.lineTo(X(0), oy + side); g.moveTo(ox, Y(0)); g.lineTo(ox + side, Y(0)); g.setLineDash([3, 4]); g.stroke(); g.setLineDash([]);
      const mag = (f) => (kind === 'astig' ? f.astigmatism_waves : f.coma_waves), mx = Math.max(1e-300, ...ok.map(mag)), L = 0.42 * cell;
      g.strokeStyle = css('--accent'); g.fillStyle = css('--accent'); g.lineWidth = 2;
      for (const f of ok) {
        const cx = X(f.field[0]), cy = Y(f.field[1]), l = L * mag(f) / mx, a = (kind === 'astig' ? f.astigmatism_angle_deg : f.coma_angle_deg) * Math.PI / 180, ux = Math.cos(a), uy = -Math.sin(a);
        g.beginPath(); g.moveTo(cx - ux * l, cy - uy * l); g.lineTo(cx + ux * l, cy + uy * l); g.stroke();
        if (kind === 'coma' && l > 4) { const tx = cx + ux * l, ty = cy + uy * l; g.beginPath(); g.moveTo(tx, ty); g.lineTo(tx - 6 * ux + 3.5 * uy, ty - 6 * uy - 3.5 * ux); g.lineTo(tx - 6 * ux - 3.5 * uy, ty - 6 * uy + 3.5 * ux); g.closePath(); g.fill(); }
        g.beginPath(); g.arc(cx, cy, 1.5, 0, 2 * Math.PI); g.fill();
      }
      const nodes = kind === 'astig' ? d.astigmatism.nodes_deg || [] : d.coma.node_deg ? [d.coma.node_deg] : [];
      g.strokeStyle = css('--bad'); g.lineWidth = 2.5;
      for (const q of nodes) { if (Math.abs(q[0]) > xm || Math.abs(q[1]) > ym) continue; const cx = X(q[0]), cy = Y(q[1]); g.beginPath(); g.moveTo(cx - 6, cy - 6); g.lineTo(cx + 6, cy + 6); g.moveTo(cx - 6, cy + 6); g.lineTo(cx + 6, cy - 6); g.stroke(); }
      g.lineWidth = 1; g.fillStyle = css('--mute'); g.font = '11px ' + css('--body');
      g.fillText('field ±' + num(xm, 3) + '° · longest ' + num(mx, 3) + ' waves', ox + side / 2, oy + side + 16);
    });
    g.textAlign = 'left';
  }
  function drawAna() {
    if (active !== 'ana') return;
    if (ana.view === 'foot') { footDraw(); return; }
    const v = ana.view, d = ana.data;
    { const c2 = $('#anaC2'); if (c2) c2.parentElement.style.display = v === 'null' || v === 'nodal' || v === 'seidel' || v === 'tf' || v === 'ee' || v === 'gauss' || v === 'fiber' || v === 'draw' || v === 'pop' || v === 'stock' ? 'none' : ''; }
    { const c1 = $('#anaC1'), sv = $('#anaSvg'); if (c1) c1.parentElement.parentElement.style.display = v === 'draw' ? 'none' : 'grid'; if (sv) sv.style.display = v === 'draw' ? 'block' : 'none'; }
    $('#anaView').replaceChildren(select('', v, ANA_VIEWS, (x) => { ana.view = x; computeAna(false); }, 'ana-view'));
    $('#anaHint').textContent = ANA_HINT[v];
    const fl = fieldList(), fieldSel = fl.length > 1 && (v === 'fan' || v === 'opd' || v === 'mtf' || v === 'tf' || v === 'ee' || v === 'pulse' || v === 'pcoh' || v === 'sensor') ? select('Field', String(ana.field), fl.map((f, i) => [String(i), fieldLabel(i)]), (x) => { ana.field = +x; if (v === 'fan' || v === 'opd') drawAna(); else computeAna(false); }, 'ana-field') : null;
    const recalc = h('label', { class: 'f' }, 'Recalculate', h('button', { class: 'btn', type: 'button', onclick: () => computeAna(true) }, 'Compute'));
    const form = [fieldSel];
    if (v === 'null') {
      const cand = nullRows();
      if (cand.length) form.push(select('Surface', String(cand.includes(ana.nullRow) ? ana.nullRow : cand[0]), cand.map((i) => [String(i), 'Row ' + (i + 1) + ' ' + (state.rows[i].name || '') + (state.rows[i].mirror ? ' (mirror)' : '')]), (x) => { ana.nullRow = +x; computeAna(false); }, 'null-row'));
      form.push(field('Test wavelength (nm)', ana.nullWl || 632.8, (x) => { if (x > 100 && x < 20000) ana.nullWl = x; computeAna(false); }, { id: 'null-wl' }),
        field('CGH position (0 = at the focus, 1 = at the vertex)', ana.nullPos || 0.5, (x) => { if (x > 0 && x < 1) ana.nullPos = x; computeAna(false); }, { id: 'null-pos' }));
    }
    if (v === 'nodal') form.push(select('Field grid', String(ana.nodG || 7), [['5', '5 × 5'], ['7', '7 × 7'], ['9', '9 × 9'], ['11', '11 × 11']], (x) => { ana.nodG = +x; computeAna(false); }, 'ana-nodg'));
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
      else form.push(select('Fiber', g.fkind, [['sm', 'Single-mode'], ['pm', 'Polarization-maintaining']], (x) => { g.fkind = x; computeAna(false); }, 'fc-kind'),
        field('Mode-field diameter (µm)', g.mfd, (x) => { if (x > 0) g.mfd = x; computeAna(false); }, { id: 'fc-mfd' }),
        g.fkind === 'pm' ? field('Slow axis from x (deg)', g.slow, (x) => { g.slow = x || 0; computeAna(false); }, { id: 'fc-slow' }) : null,
        field('Fiber offset x (µm)', g.ox, (x) => { g.ox = x || 0; computeAna(false); }, { id: 'fc-ox' }), field('Fiber offset y (µm)', g.oy, (x) => { g.oy = x || 0; computeAna(false); }, { id: 'fc-oy' }),
        field('Fiber defocus from the image surface (mm, blank = at the waist)', g.dz, up('dz'), { id: 'fc-dz', placeholder: 'waist' }),
        field('Fiber tilt about x (deg)', g.tilt, (x) => { g.tilt = x || 0; computeAna(false); }, { id: 'fc-tilt' }),
        select('Beam samples', String(g.n), [['32', '32 × 32'], ['64', '64 × 64'], ['96', '96 × 96'], ['128', '128 × 128']], (x) => { g.n = +x; computeAna(false); }, 'fc-n'));
    }
    if (v === 'stock') {
      const c = ana.sk, els = lensElements(), set = (k, lo, hi) => (x) => { if (Number.isFinite(x)) c[k] = Math.min(Math.max(x, lo), hi); computeAna(false); };
      if (els.length) form.push(select('Element', String(Math.min(c.el, els.length - 1)), els.map((e, i) => [String(i), 'Rows ' + (e[0] + 1) + '–' + (e[1] + 1) + ' ' + (state.rows[e[0]].name || '')]), (x) => { c.el = +x; computeAna(false); }, 'sk-el'));
      form.push(field('Focal-length tolerance (fraction)', c.tol, set('tol', 0.01, 2), { id: 'sk-tol' }),
        field('Largest diameter / element diameter', c.dmax, set('dmax', 1, 10), { id: 'sk-dmax' }),
        field('System EFL tolerance (fraction)', c.etol, set('etol', 0, 1), { id: 'sk-etol' }),
        select('Candidates tried', String(c.maxc), [['3', '3'], ['5', '5'], ['10', '10'], ['20', '20']], (x) => { c.maxc = +x; computeAna(false); }, 'sk-maxc'),
        select('Optimizer iterations', String(c.iters), [['5', '5'], ['10', '10'], ['20', '20']], (x) => { c.iters = +x; computeAna(false); }, 'sk-it'));
    }
    if (v === 'stop') {
      const c = ana.st, last = state.rows.length - 1, rowsSel = state.rows.map((r, i) => [String(i), (i + 1) + ' ' + (r.name || 'Surface ' + (i + 1))]).slice(0, last);
      const set = (k) => (x) => { c[k] = Number.isFinite(x) ? x : 0; computeAna(false); };
      form.push(select('Surface', String(Math.min(c.row, Math.max(last - 1, 0))), rowsSel, (x) => { c.row = +x; c.fit = null; computeAna(false); }, 'st-row'),
        field('Deformation: Fringe Zernike Z1, Z2, … (µm)', c.z, (x) => { c.z = x === null ? '' : String(x); computeAna(false); }, { text: true, id: 'st-z', placeholder: 'e.g., 0, 0, 0, 0.05, 0.02' }),
        field('Normalization radius (mm, blank = semi-diameter)', c.norm, (x) => { c.norm = x > 0 ? x : null; computeAna(false); }, { id: 'st-norm', placeholder: 'semi-diameter' }),
        select('FEA node units', c.units, [['mm', 'x, y, dz in mm'], ['um', 'x, y in mm, dz in µm']], (x) => { c.units = x; }, 'st-units'),
        h('label', { class: 'f' }, c.fit ? 'Fit: ' + c.fit.nodes + ' nodes, residual ' + num(1e6 * c.fit.residual_rms, 3) + ' nm rms' : 'FEA nodes', h('button', { class: 'btn sm', type: 'button', id: 'st-load', onclick: () => readBinaryFile('.csv,.txt,.dat', (buf, name) => {
          const rows0 = decodeText(buf).split(/\r?\n/).map((l) => l.trim().split(/[\s,;]+/).map(Number)).filter((a) => a.length >= 3 && a.slice(0, 3).every(Number.isFinite));
          const k = c.units === 'um' ? 1e-3 : 1, nodes = rows0.map((a) => [a[0], a[1], a[2] * k]);
          const r0 = call({ cmd: 'fit_deformation', nodes, norm_radius: c.norm > 0 ? c.norm : undefined, terms: 37 });
          if (r0.error) { toast(name + ': ' + r0.error); return; }
          c.fit = r0; c.norm = r0.norm_radius; c.z = r0.zernike.map((x) => +(x * 1000).toPrecision(6)).join(', ');
          toast('Fitted ' + r0.nodes + ' nodes: ' + num(1e6 * r0.surface_rms, 4) + ' nm rms surface after piston and tilt'); computeAna(false);
        }) }, 'Load FEA nodes (x y dz)…')),
        field('Decenter x (µm)', c.dx, set('dx'), { id: 'st-dx' }), field('Decenter y (µm)', c.dy, set('dy'), { id: 'st-dy' }), field('Axial shift (µm, not the first surface)', c.dz, set('dz'), { id: 'st-dz' }),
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
        c.il === 'dipole' ? field('Pole center σ_c', c.sc, set('sc', 0, 2), { id: 'pc-sc' }) : null, c.il === 'dipole' ? field('Pole radius', c.rad, set('rad', 0.01, 1), { id: 'pc-rad' }) : null,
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
      form.push(select('Beam', pp.kind, [['gaussian', 'Gaussian (waist below)'], ['tophat', 'Uniform (top hat)'], ['fiber', 'Fiber mode (MFD below)']], (x) => { pp.kind = x; computeAna(false); }, 'pop-kind'),
        pp.kind === 'gaussian' ? field('Waist radius w₀ (mm, blank = half the beam radius)', g.w, (x) => { g.w = x > 0 ? x : null; computeAna(false); }, { id: 'pop-w', placeholder: 'auto' }) : null,
        pp.kind === 'gaussian' ? field('Waist position z (mm, blank = start plane)', g.wz, (x) => { g.wz = Number.isFinite(x) ? x : null; computeAna(false); }, { id: 'pop-wz', placeholder: 'start plane' }) : null,
        pp.kind === 'tophat' ? field('Radius (mm, blank = beam radius)', pp.radius, (x) => { pp.radius = x > 0 ? x : null; computeAna(false); }, { id: 'pop-r', placeholder: 'beam radius' }) : null,
        pp.kind === 'fiber' || pp.fib ? field('Mode-field diameter (µm)', g.mfd, (x) => { if (x > 0) g.mfd = x; computeAna(false); }, { id: 'pop-mfd' }) : null,
        field('Start plane z (mm)', g.sz, (x) => { if (Number.isFinite(x)) g.sz = x; computeAna(false); }, { id: 'pop-sz' }),
        select('Grid', String(pp.n), [['128', '128 × 128'], ['256', '256 × 256'], ['512', '512 × 512'], ['1024', '1024 × 1024 (slow)']], (x) => { pp.n = +x; computeAna(false); }, 'pop-n'),
        field('Grid width at the start (mm, blank = auto)', pp.width, (x) => { pp.width = x > 0 ? x : null; computeAna(false); }, { id: 'pop-width', placeholder: 'auto' }),
        select('Map scale', pp.log ? 'log' : 'lin', [['lin', 'Linear'], ['log', 'Logarithmic (5 decades)']], (x) => { pp.log = x === 'log'; drawAna(); }, 'pop-log'),
        select('Fiber at the image', pp.fib ? 'on' : 'off', [['off', 'No'], ['on', 'Couple into a fiber (exact overlap)']], (x) => { pp.fib = x === 'on'; computeAna(false); }, 'pop-fib'));
    }
    if (v === 'draw') {
      const c = ana.cad, up = (k) => (x) => { c[k] = Number.isFinite(x) ? x : c[k]; computeAna(false); };
      const els = d && d.elements ? d.elements : [];
      form.push(els.length > 1 ? select('Element', String(c.el), els.map((e, i) => [String(i), (e.kind === 'mirror' ? 'Mirror' : 'Lens') + ' ' + (e.front + 1) + ' — ' + e.material]), (x) => { c.el = +x; computeAna(false); }, 'cad-el') : null,
        field('Edge margin beyond the clear apertures (mm)', c.margin, (x) => { c.margin = Math.max(x || 0, 0); computeAna(false); }, { id: 'cad-margin' }),
        field('Mirror substrate thickness (mm, blank = radius/3)', c.mirrorT, (x) => { c.mirrorT = x > 0 ? x : null; computeAna(false); }, { id: 'cad-mt', placeholder: 'radius/3' }),
        field('Center thickness ± (mm)', c.tct, up('tct'), { id: 'cad-tct' }), field('Diameter −(mm)', c.tdia, up('tdia'), { id: 'cad-tdia' }), field('Radius ± (%)', c.trad, up('trad'), { id: 'cad-trad' }),
        field('3/ power (fringes)', c.pow, up('pow'), { id: 'cad-pow' }), field('3/ irregularity (fringes)', c.irr, up('irr'), { id: 'cad-irr' }), field('4/ centering (arcmin)', c.cen, up('cen'), { id: 'cad-cen' }),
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
        tile('Lateral color', f.wavelengths.length > 1 ? num(1000 * Math.max(...f.wavelengths.map((wv) => Math.hypot(wv.chief[0], wv.chief[1]))), 3) : '—', 'µm, chief-ray spread'));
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
        tile('Field curvature', num(1000 * (((last(c0.tangential) || 0) + (last(c0.sagittal) || 0)) / 2 - ((c0.tangential[0] || 0) + (c0.sagittal[0] || 0)) / 2), 2), 'µm mean focus, edge − center'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Primary wavelength'), h('thead', null, h('tr', null, ['Field (°)', 'T (mm)', 'S (mm)', 'Distortion (%)', 'Chief height (mm)'].map((x) => h('th', null, x)))),
        h('tbody', null, d.fields.map((f, i) => h('tr', null, h('td', null, num(f, 3)), h('td', null, num(c0.tangential[i], 5)), h('td', null, num(c0.sagittal[i], 5)), h('td', null, num(c0.distortion_percent[i], 5)), h('td', null, num(c0.chief_height[i], 5))))))));
      return;
    }
    if (v === 'null') {
      $('#anaLegend').replaceChildren();
      const pr = d.departure.profile;
      anaChart('anaC1', { x: pr.map((q) => q[0]), xlabel: 'Height on the surface (mm) · double-pass departure from the best-fit sphere (waves at ' + num(d.wl * 1000, 1) + ' nm)', series: [{ name: 'Without a null', color: css('--accent'), y: pr.map((q) => q[1]) }] });
      const c = d.cgh;
      $('#anaTiles').replaceChildren(tile('Departure', num(d.departure.pv_waves, 3), 'waves PV, double pass, no null'), tile('Steepest fringes', num(d.departure.max_slope_waves_per_mm, 3), 'fringes/mm without a null'),
        tile('CGH lines', num(c.max_line_density_per_mm, 3), 'per mm at most · Ø ' + num(2 * c.semi_diameter, 3) + ' mm'), tile('Null residual', num(d.residual.rms_waves, 2), 'waves RMS, traced double pass'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Test layout and CGH (radial phase, ρ = h / ' + num(c.norm_radius, 4) + ' mm)'), h('tbody', null,
        [['Best-fit sphere radius', num(d.best_fit_sphere.radius, 6) + ' mm'], ['Surface departure (PV)', num(d.departure.pv_um_surface, 4) + ' µm'], ['Focus → CGH', num(c.distance_to_focus, 5) + ' mm'], ['CGH → vertex', num(c.distance_to_vertex, 5) + ' mm'],
          ['CGH smallest period', c.min_period_um ? num(c.min_period_um, 4) + ' µm' : '—'], ['Phase fit error', num(c.fit_error_waves, 3) + ' waves'], ['Residual PV (traced)', num(d.residual.pv_waves, 3) + ' waves']]
          .concat(c.coeffs.map((v2, i) => ['c' + (i + 1) + ' · ρ^' + (2 * i + 2), num(v2, 8) + ' rad'])).map(([a, b]) => h('tr', null, h('td', { style: 'text-align:left' }, a), h('td', null, b)))))));
      return;
    }
    if (v === 'nodal') {
      $('#anaLegend').replaceChildren();
      nodalPlot('anaC1', d);
      const z6 = (v) => (Math.abs(v) < 1e-4 * d.h_max_deg ? 0 : v), pt = (q) => (q ? '(' + num(z6(q[0]), 3) + '°, ' + num(z6(q[1]), 3) + '°)' : '—'), an = d.astigmatism.nodes_deg;
      $('#anaTiles').replaceChildren(tile('Coma node', pt(d.coma.node_deg), 'field where coma vanishes'), tile('Astigmatism nodes', an ? pt(an[0]) + ' · ' + pt(an[1]) : '—', 'one double node when centered'),
        tile('Image-surface center', pt(d.focus.centre_deg), 'vertex of the fitted focus bowl'), tile('Fit residual', num(Math.max(d.astigmatism.fit_rms_waves, d.coma.fit_rms_waves), 3), 'waves RMS, A and C fits'));
      const ok = d.fields.filter((f) => !f.error);
      const cfmtN = (c) => num(Math.abs(c[0]) < 1e-9 ? 0 : c[0], 5) + (Math.abs(c[1]) > 1e-9 ? (c[1] < 0 ? ' − ' : ' + ') + num(Math.abs(c[1]), 5) + 'i' : '');
      const coefRows = [['Astigmatism c₀ (constant)', d.astigmatism.c0], ['Astigmatism c₁ (linear in H)', d.astigmatism.c1], ['Astigmatism c₂ (quadratic in H)', d.astigmatism.c2], ['Coma d₀ (constant)', d.coma.d0], ['Coma d₁ (linear in H)', d.coma.d1]]
        .map(([a, c]) => h('tr', null, h('td', { style: 'text-align:left' }, a), h('td', null, cfmtN(c))));
      const fieldRows = ok.map((f) => h('tr', null, h('td', null, num(f.field[0], 2) + ', ' + num(f.field[1], 2)), h('td', null, num(f.astigmatism_waves, 4)), h('td', null, num(f.astigmatism_angle_deg, 1)),
        h('td', null, num(f.coma_waves, 4)), h('td', null, num(f.coma_angle_deg, 1)), h('td', null, num(f.zernike_waves[3], 4)), h('td', null, num(f.residual_rms_waves, 4))));
      $('#anaTable').replaceChildren(
        h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Nodal coefficients (H normalized to ' + num(d.h_max_deg, 3) + '°; waves)'), h('tbody', null, coefRows))),
        h('div', { class: 'rtable', style: 'margin-top:8px' }, h('table', null, h('caption', null, 'Per field'),
          h('thead', null, h('tr', null, ['Field (°)', 'Astig. (waves)', 'Axis (°)', 'Coma (waves)', 'Dir. (°)', 'Z4 focus', 'Fit resid.'].map((x) => h('th', null, x)))), h('tbody', null, fieldRows))));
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
          [['W040 spherical', num(ww.W040, 4) + ' waves'], ['W131 coma', num(ww.W131, 4) + ' waves'], ['W222 astigmatism', num(ww.W222, 4) + ' waves'], ['W220 field curvature', num(ww.W220, 4) + ' waves'], ['W311 distortion', num(ww.W311, 4) + ' waves'], ['W020 axial color', num(ww.W020, 4) + ' waves'], ['W111 lateral color', num(ww.W111, 4) + ' waves'],
            ['Spherical (transverse)', num(1000 * tm.spherical, 4) + ' µm'], ['Coma, tangential', num(1000 * tm.coma_tangential, 4) + ' µm'], ['Astigmatism (transverse)', num(1000 * tm.astigmatism, 4) + ' µm'], ['Axial color (longitudinal)', num(1000 * d.longitudinal_mm.axial_color, 4) + ' µm'], ['Lateral color', num(1000 * tm.lateral_color, 4) + ' µm'],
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
      if (rs.length) anaChart('anaC1', { x: xs, xlabel: 'Candidate rank · RMS spot after re-optimization (µm)', ymin: 0, series: [{ name: 'Stock lens', color: css('--accent'), y: rs.map((r) => r.rms_spot_um) }, { name: 'Design', color: css('--mute'), dash: [6, 4], y: rs.map(() => d.design_rms_spot_um) }] });
      else clearChart('anaC1', 'No stock lens within the tolerances');
      clearChart('anaC2', '');
      const b = rs[0];
      $('#anaTiles').replaceChildren(tile('Element', num(d.element_f, 5), 'mm focal length, D ' + num(d.element_diameter, 4) + ' mm'), tile('Design', num(d.design_rms_spot_um, 4), 'µm RMS spot (air spaces re-optimized)'),
        b ? tile('Best stock', num(b.rms_spot_um, 4), 'µm · ' + b.name + (b.orientation === 'reversed' ? ' (reversed)' : '')) : h('span'), tile('Candidates', String(d.candidates_considered), 'lenses × 2 orientations'));
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('caption', null, 'Ranked candidates (grayed: the system focal length changes by more than ' + num(100 * ana.sk.etol, 3) + ' %)'), h('thead', null, h('tr', null, ['#', 'Lens', 'Way round', 'RMS spot (µm)', 'System EFL (mm)', ''].map((x) => h('th', null, x)))),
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
      else { const row = r.dn.slice(Math.floor(r.ny / 2) * r.nx, Math.floor(r.ny / 2) * r.nx + r.nx); anaChart('anaC2', { x: row.map((_, i) => (i - (r.nx - 1) / 2) * r.pixel_um), xlabel: 'Center row (µm) · DN', ymin: 0, series: [{ name: 'DN', color: css('--accent'), y: row }] }); }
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
        series: [{ name: 'Focused pulse', color: css('--accent'), y: f.intensity }, { name: 'Chief ray only (dispersion, normalized)', color: css('--pick'), dash: [6, 4], y: f.chief_intensity.map((v0) => v0 * Math.max(...f.intensity)) }] });
      const cut = (axis) => d.pupil.filter((p) => Math.abs(axis === 'x' ? p.py : p.px) < 1e-9).sort((a, b) => (axis === 'x' ? a.px - b.px : a.py - b.py));
      const cx = cut('x'), cy = cut('y');
      if (cx.length > 1) anaChart('anaC2', { x: cx.map((p) => p.px), xlabel: 'Normalized pupil coordinate · pulse-front delay (fs)', series: [{ name: 'along x', color: css('--accent'), y: cx.map((p) => p.pfd_fs) }].concat(cy.length === cx.length ? [{ name: 'along y', color: css('--pick'), dash: [6, 4], y: cy.map((p) => p.pfd_fs) }] : []) });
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
      if (d.coupling !== undefined) tiles.push(tile('Fiber coupling', pc(d.coupling), num(10 * Math.log10(Math.max(d.coupling, 1e-300)), 3) + ' dB'));
      $('#anaTiles').replaceChildren(...tiles);
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('thead', null, h('tr', null, ['Surface', 'z (mm)', 'Power', 'Radius (µm)', 'Pilot w (µm)', 'Grid (µm)', 'Zone'].map((x) => h('th', null, x)))),
        h('tbody', null, d.planes.map((q) => h('tr', null, h('td', { style: 'text-align:left' }, (q.surface + 1) + ' ' + q.name), h('td', null, num(q.z, 3)), h('td', null, pc(q.power)), h('td', null, num(1000 * q.radius[0], 4)), h('td', null, num(1000 * q.pilot_w, 4)), h('td', null, num(1000 * q.dx, 4)), h('td', null, q.zone)))))),
        h('p', { class: 'hint', style: 'margin-top:6px' }, 'Grid ' + d.n + ' × ' + d.n + ', ' + num(d.start_width, 4) + ' mm wide at the start plane. "far" planes are carried against a sphere centered on the pilot waist; the grid rescales there.'));
      return;
    }
    if (v === 'draw') {
      $('#anaSvg').innerHTML = d.svg;
      const svgEl = $('#anaSvg').querySelector('svg'); if (svgEl) { svgEl.removeAttribute('width'); svgEl.removeAttribute('height'); svgEl.style.width = '100%'; svgEl.style.height = 'auto'; }
      const e = d.elements[d.element];
      $('#anaTiles').replaceChildren(tile('Elements', String(d.elements.length), 'lenses and mirrors'), tile('Center thickness', num(e.center_thickness, 4), 'mm'), tile('Edge thickness', num(e.edge_thickness, 4), 'mm' + (e.edge_thickness < 1 ? ' — thin edge' : '')), tile('Volume', num(e.volume_mm3 / 1000, 4), 'cm³'));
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
      anaChart('anaC1', { x: sc_.defocus.map((x) => x * 1000), xlabel: 'Fiber position from the image surface (µm) · coupling efficiency', ymin: 0, series: [{ name: 'Efficiency', color: css('--accent'), y: sc_.efficiency }] });
      const tiles = [tile('Coupling', pct(f.efficiency), f.efficiency_db === null ? '' : num(f.efficiency_db, 3) + ' dB')];
      if (f.kind === 'pm') tiles.push(tile('PER', f.per_db === null ? '∞' : num(f.per_db, 3), 'dB slow / fast' + (d.pol ? '' : ' (linear x input)')));
      tiles.push(tile('Transmitted', pct(f.transmitted), 'of the beam, through the optics'), tile('Mode match', pct(f.efficiency / Math.max(f.transmitted, 1e-300)), 'coupling ÷ transmission'));
      $('#anaTiles').replaceChildren(...tiles);
      const im = d.gb.image;
      $('#anaTable').replaceChildren(h('div', { class: 'rtable' }, h('table', null, h('tbody', null, [
        ['Fiber', f.kind === 'pm' ? 'polarization-maintaining' : 'single-mode'], ['Mode-field diameter', num(2000 * f.mode_radius, 4) + ' µm (NA ' + num(f.fiber_na, 4) + ')'],
        ['Focused beam waist', num(2000 * (im.waist[0] + im.waist[1]) / 2, 4) + ' µm diameter, ' + num((im.waist_distance[0] + im.waist_distance[1]) / 2, 4) + ' mm beyond the image surface'],
        ['Fiber defocus', num(d.dz, 5) + ' mm' + (d.auto ? ' (at the waist)' : '')],
        ['Slow / fast mode', f.kind === 'pm' ? pct(f.slow) + ' / ' + pct(f.fast) : '—'],
        ['Beam within the apertures', pct(f.through)], ['Rays traced', String(f.samples)],
        ['Fiber position (global)', f.fiber_position.map((x) => num(x, 4)).join(', ') + ' mm']].map(([a, b]) => h('tr', null, h('td', { style: 'text-align:left;vertical-align:top' }, a), h('td', { style: 'white-space:normal;text-align:left' }, b)))))));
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

