  // 9. GRIN rod: paraxial rays in n(r) = n0 (1 − g² r² / 2) are sinusoids of period P = 2π/g ──────
  demo('gr', (d) => {
    const n0 = 1.62, a = 1.0; // index on the axis, rod radius (mm)
    let pl = sliderBind('gr-l', (v) => v.toFixed(2) + ' P', (v) => { pl = v; redraw(d); });
    let gg = sliderBind('gr-g', (v) => v.toFixed(3) + ' /mm', (v) => { gg = v; redraw(d); });
    let src = segBind('gr-s', (v) => { src = v; redraw(d); });
    const COLS = ['#e6ecf3', '#bfd247', '#22ad9c', '#5b9cf5', '#c8395f'];
    const fmm = (v) => !Number.isFinite(v) ? '∞' : Math.abs(v) >= 100 ? v.toFixed(0) + ' mm' : v.toFixed(2) + ' mm';
    return () => {
      const { g, w, h } = cfit(d.cv), P = 2 * Math.PI / gg, L = pl * P, gL = gg * L, sn = Math.sin(gL), cn = Math.cos(gL);
      const nr = (r) => n0 * (1 - gg * gg * r * r / 2), NA = Math.sqrt(Math.max(0, n0 * n0 - nr(a) ** 2));
      const f = Math.abs(sn) < 1e-3 ? Infinity : 1 / (n0 * gg * sn), bfd = Math.abs(sn) < 1e-3 ? Infinity : cn / (n0 * gg * sn);
      // the rays, as entry height r0 and angle in air th
      const rays = [];
      for (let i = -4; i <= 4; i++) {
        if (src === 'par') rays.push({ r0: 0.85 * a * i / 4, th: 0, k: Math.abs(i) });
        else if (src === 'tilt') rays.push({ r0: 0.85 * a * i / 4, th: 3 * D, k: Math.abs(i) });
        else { const tm = Math.asin(Math.min(0.95, 0.8 * NA)); rays.push({ r0: 0, th: tm * i / 4, k: Math.abs(i), pt: true }); }
      }
      const pre = src === 'pt' ? 0 : Math.max(0.22 * L, 1.2);
      let post = bfd > 0 && Number.isFinite(bfd) ? Math.min(Math.max(1.35 * bfd, 0.45 * L), 2.2 * L) : 0.6 * L;
      post = Math.max(post, 1.5);
      const x0 = 30, x1 = w - 24, top = 54, bot = h - 34, cy = (top + bot) / 2;
      const sx = (x1 - x0) / (pre + L + post), sy = Math.min((bot - top) * 0.40 / a, sx * 40), X = (z) => x0 + (z + pre) * sx, Y = (r) => cy - r * sy;
      // the rod, shaded by its index
      const gr = g.createLinearGradient(0, Y(a), 0, Y(-a));
      gr.addColorStop(0, 'rgba(46,111,216,.07)'); gr.addColorStop(0.5, 'rgba(91,156,245,.30)'); gr.addColorStop(1, 'rgba(46,111,216,.07)');
      g.fillStyle = gr; g.fillRect(X(0), Y(a), X(L) - X(0), Y(-a) - Y(a));
      g.strokeStyle = 'rgba(138,184,255,.55)'; g.lineWidth = 1; g.strokeRect(X(0), Y(a), X(L) - X(0), Y(-a) - Y(a));
      g.strokeStyle = AXIS; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(x0 - 10, cy); g.lineTo(x1, cy); g.stroke(); g.setLineDash([]);
      // quarter-pitch marks along the top
      g.font = '11' + MONO; g.textAlign = 'center'; g.fillStyle = MUTE;
      for (let q = 1; q * P / 4 <= L + 1e-9; q++) { const xq = X(q * P / 4); g.strokeStyle = 'rgba(191,210,71,.5)'; g.beginPath(); g.moveTo(xq, Y(a) - 6); g.lineTo(xq, Y(a)); g.stroke(); g.fillText(['¼', '½', '¾', '1'][(q - 1) % 4] + (q > 4 ? '+' + Math.floor((q - 1) / 4) : '') + ' P', xq, Y(a) - 10); }
      g.textAlign = 'left'; g.font = '12' + FONT; g.fillStyle = INK2;
      g.fillText('n(r) = ' + n0.toFixed(2) + ' (1 − g²r²/2)   rod Ø ' + (2 * a).toFixed(1) + ' mm', x0, 22);
      g.fillStyle = MUTE; g.font = '11' + FONT; g.fillText('heights × ' + (sy / sx).toFixed(1) + ' for clarity', x0, 38);
      // trace
      for (const ry of rays) {
        const u0 = Math.tan(Math.asin(Math.sin(ry.th) / n0));
        g.strokeStyle = COLS[ry.k]; g.lineWidth = 1.5; g.globalAlpha = 0.9; g.beginPath();
        if (!ry.pt) { g.moveTo(X(-pre), Y(ry.r0 - Math.tan(ry.th) * pre)); g.lineTo(X(0), Y(ry.r0)); } else g.moveTo(X(0), Y(0));
        let lost = false, rL = 0, uL = 0;
        for (let i = 1; i <= 240; i++) {
          const z = L * i / 240, r = ry.r0 * Math.cos(gg * z) + u0 / gg * Math.sin(gg * z);
          if (Math.abs(r) > a) { g.lineTo(X(z), Y(Math.sign(r) * a)); lost = true; break; }
          g.lineTo(X(z), Y(r));
        }
        if (!lost) {
          rL = ry.r0 * cn + u0 / gg * sn; uL = -ry.r0 * gg * sn + u0 * cn;
          const s = nr(rL) * uL / Math.sqrt(1 + uL * uL);
          if (Math.abs(s) < 1) { const t = Math.tan(Math.asin(s)); g.lineTo(X(L + post), Y(rL + t * post)); }
        }
        g.stroke(); g.globalAlpha = 1;
      }
      // the focus of a parallel beam
      if (src === 'par' && Number.isFinite(bfd) && bfd >= -1e-9 && bfd <= post) { const xf = X(L + Math.max(0, bfd)); g.strokeStyle = '#f2cd43'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(xf, cy - 10); g.lineTo(xf, cy + 10); g.stroke(); g.fillStyle = '#f2cd43'; g.font = '11' + FONT; g.textAlign = 'center'; g.fillText('focus', xf, cy + 24); }
      $('#gr-p').textContent = P.toFixed(2) + ' mm'; $('#gr-len').textContent = L.toFixed(2) + ' mm';
      $('#gr-f').textContent = Number.isFinite(f) ? fmm(f) : '∞ (afocal)';
      $('#gr-b').textContent = !Number.isFinite(bfd) ? '—' : Math.abs(bfd) < 0.005 ? 'on the face' : bfd > 0 ? fmm(bfd) : fmm(-bfd) + ' inside';
      $('#gr-na').textContent = NA.toFixed(3);
    };
  });

  // 10. diffraction efficiency of blazed, sinusoidal, and binary gratings (scalar, thin phase) ──────
  demo('bg', (d) => {
    let prof = segBind('bg-p', (v) => { prof = v; redraw(d); });
    let lb = sliderBind('bg-b', (v) => v.toFixed(0) + ' nm', (v) => { lb = v; redraw(d); });
    let lpm = sliderBind('bg-d', (v) => v.toFixed(0) + ' /mm', (v) => { lpm = v; redraw(d); });
    const sinc = (x) => Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    function J(m, x) { m = Math.abs(m); let t = 1; for (let k = 1; k <= m; k++) t *= x / 2 / k; let s = 0; for (let k = 0; k < 60; k++) { s += t; t *= -(x * x / 4) / ((k + 1) * (k + m + 1)); if (Math.abs(t) < 1e-17) break; } return s; }
    function eff(m, lam) { // same groove depth for all three: a peak-to-valley phase of 2π λB/λ
      const x = lb / lam;
      if (prof === 'saw') return sinc(m - x) ** 2;
      if (prof === 'sin') return J(m, Math.PI * x) ** 2;
      if (m === 0) return Math.cos(Math.PI * x) ** 2;
      return m % 2 ? (2 / (m * Math.PI)) ** 2 * Math.sin(Math.PI * x) ** 2 : 0;
    }
    const ORD = [[1, '#bfd247', 2.6], [0, 'rgba(230,236,243,.55)', 1.4, [5, 4]], [-1, '#5b9cf5', 1.6], [2, '#e7843a', 1.6]];
    return () => {
      const { g, w, h } = cfit(d.cv), dnm = 1e6 / lpm, si = lb / (2 * dnm), L0 = 250, L1 = 2000;
      const prop = (m, lam) => si <= 1 && Math.abs(m * lam / dnm - si) <= 1;
      // the groove profile, three periods across the top
      const px0 = 56, pw = Math.min(260, w * 0.36), py = 18, ph = 34;
      g.strokeStyle = '#e6ecf3'; g.lineWidth = 1.6; g.beginPath();
      for (let i = 0; i <= 300; i++) { const u = i / 100, fr = u - Math.floor(u); const y = prof === 'saw' ? fr : prof === 'sin' ? 0.5 + 0.5 * Math.sin(2 * Math.PI * u) : (fr < 0.5 ? 1 : 0); const X_ = px0 + u / 3 * pw, Y_ = py + ph - y * ph; if (i) g.lineTo(X_, Y_); else g.moveTo(X_, Y_); }
      g.stroke(); g.fillStyle = MUTE; g.font = '11' + FONT; g.textAlign = 'left';
      g.fillText('groove profile, depth λB/2 (reflection)', px0 + pw + 14, py + 14);
      g.fillText('period ' + (dnm / 1000).toFixed(2) + ' µm' + (si <= 1 ? ', Littrow at λB: ' + (Math.asin(si) / D).toFixed(1) + '°' : ''), px0 + pw + 14, py + 30);
      // efficiencies against wavelength
      const gx = 56, gy = py + ph + 34, gw = w - gx - 24, gh = h - gy - 56;
      const { X, Y } = frame(g, gx, gy, gw, gh, [L0, L1], [0, 1], { xt: [250, 500, 750, 1000, 1250, 1500, 1750, 2000], yt: [0, 0.25, 0.5, 0.75, 1], xl: 'Wavelength (nm)', yl: 'Efficiency' });
      g.fillStyle = 'rgba(191,210,71,.08)';
      for (const [m, col, lw, dash] of ORD) {
        let xs = [], ys = [];
        const flush = () => { if (xs.length > 1) curve(g, xs, ys, X, Y, col, lw, dash); xs = []; ys = []; };
        for (let lam = L0; lam <= L1; lam += 2) { if (prop(m, lam)) { xs.push(lam); ys.push(eff(m, lam)); } else flush(); }
        flush();
      }
      g.strokeStyle = 'rgba(230,236,243,.35)'; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(X(lb), gy); g.lineTo(X(lb), gy + gh); g.stroke(); g.setLineDash([]);
      g.fillStyle = MUTE; g.font = '11' + FONT; g.textAlign = 'center'; g.fillText('λB', X(lb), gy - 6);
      legend(g, gx + 8, gy + 14, ORD.map(([m, col, , dash]) => [col, 'order ' + (m > 0 ? '+' : '') + m, dash]));
      // numbers
      let best = 0, bl = 0, a50 = null, b50 = null;
      for (let lam = L0; lam <= L1; lam += 1) { if (!prop(1, lam)) continue; const e = eff(1, lam); if (e > best) { best = e; bl = lam; } if (e >= 0.5) { if (a50 == null) a50 = lam; b50 = lam; } }
      $('#bg-pk').textContent = (100 * best).toFixed(1) + ' % at ' + bl.toFixed(0) + ' nm';
      $('#bg-50').textContent = a50 == null ? 'nowhere' : a50.toFixed(0) + '–' + b50.toFixed(0) + ' nm';
      $('#bg-0').textContent = (100 * eff(0, lb)).toFixed(1) + ' %';
      const r = dnm / lb; $('#bg-r').textContent = r.toFixed(1) + (r < 3 ? '  (use RCWA)' : '');
    };
  });

  // 11. nodal aberration theory: astigmatism and coma of a two-mirror telescope with a decentered secondary ──────
  demo('na', (d) => {
    const A_P = 1.6, A_S = -0.6, C_P = 1, C_S = -1; // illustrative W222 and W131 of the primary and secondary (aplanatic: the comas cancel)
    let sg = sliderBind('na-s', (v) => v.toFixed(2), (v) => { sg = v; redraw(d); });
    let az = sliderBind('na-a', (v) => v.toFixed(0) + '°', (v) => { az = v; redraw(d); });
    let what = segBind('na-w', (v) => { what = v; redraw(d); });
    const off = document.createElement('canvas'), N = 120; off.width = off.height = N; const og = off.getContext('2d'), img = og.createImageData(N, N);
    const cmul = (p, q) => C(p.re * q.re - p.im * q.im, p.re * q.im + p.im * q.re);
    return () => {
      const { g, w, h } = cfit(d.cv), s = C(sg * Math.cos(az * D), sg * Math.sin(az * D));
      const A = (H) => { const u = C(H.re - s.re, H.im - s.im); const a1 = cmul(H, H), a2 = cmul(u, u); return C(A_P * a1.re + A_S * a2.re, A_P * a1.im + A_S * a2.im); };
      const Cm = (H) => C((C_P + C_S) * H.re - C_S * s.re, (C_P + C_S) * H.im - C_S * s.im);
      const size = Math.min(w - 60, h - 60), x0 = (w - size) / 2, y0 = 36, F = (u) => x0 + (u + 1) / 2 * size, G = (v) => y0 + (1 - (v + 1) / 2) * size;
      // the magnitude as a background
      const mx = 2.2 + 1.5 * sg, px = img.data;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const H = C(-1 + 2 * (i + 0.5) / N, 1 - 2 * (j + 0.5) / N), m = what === 'astig' ? Math.hypot(A(H).re, A(H).im) / mx : Math.hypot(Cm(H).re, Cm(H).im) / 1.2, t = Math.min(1, Math.sqrt(m)), k = (j * N + i) * 4;
        px[k] = 12 + 26 * t; px[k + 1] = 18 + 58 * t; px[k + 2] = 28 + 112 * t; px[k + 3] = 255;
      }
      og.putImageData(img, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(off, x0, y0, size, size);
      g.strokeStyle = 'rgba(230,236,243,.25)'; g.strokeRect(x0, y0, size, size);
      g.beginPath(); g.moveTo(F(0), y0); g.lineTo(F(0), y0 + size); g.moveTo(x0, G(0)); g.lineTo(x0 + size, G(0)); g.stroke();
      // glyphs on a grid
      const n = 11, cell = size / n;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const H = C(-1 + 2 * (i + 0.5) / n, 1 - 2 * (j + 0.5) / n), cx = F(H.re), cy = G(H.im);
        if (what === 'astig') {
          const a = A(H), m = Math.hypot(a.re, a.im), L = Math.min(1, m / mx) * cell * 0.9, ang = Math.atan2(a.im, a.re) / 2;
          if (L < 0.8) { g.fillStyle = '#f2cd43'; g.beginPath(); g.arc(cx, cy, 1.4, 0, 7); g.fill(); continue; }
          g.strokeStyle = '#f2cd43'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx - L / 2 * Math.cos(ang), cy + L / 2 * Math.sin(ang)); g.lineTo(cx + L / 2 * Math.cos(ang), cy - L / 2 * Math.sin(ang)); g.stroke();
        } else {
          const c = Cm(H), m = Math.hypot(c.re, c.im), r = Math.min(1, m / 1.2) * cell * 0.42, ang = Math.atan2(c.im, c.re);
          if (r < 0.8) { g.fillStyle = '#f2cd43'; g.beginPath(); g.arc(cx, cy, 1.4, 0, 7); g.fill(); continue; }
          const ux = Math.cos(ang), uy = -Math.sin(ang); // a comet: head toward the coma direction, a 60° flare behind it
          g.fillStyle = 'rgba(242,205,67,.85)'; g.beginPath(); g.moveTo(cx + ux * r, cy + uy * r);
          g.lineTo(cx - ux * r + uy * r * 0.58, cy - uy * r - ux * r * 0.58); g.lineTo(cx - ux * r - uy * r * 0.58, cy - uy * r + ux * r * 0.58); g.closePath(); g.fill();
        }
      }
      // nodes: roots of (A_P + A_S) H² − 2 A_S σ H + A_S σ² = 0
      const W = A_P + A_S, sq0 = Math.sqrt(A_S * A_S - W * A_S), sq = C(sq0 * s.re, sq0 * s.im); // the discriminant is σ²(A_S² − W A_S)
      const nodes = [C((A_S * s.re + sq.re) / W, (A_S * s.im + sq.im) / W), C((A_S * s.re - sq.re) / W, (A_S * s.im - sq.im) / W)];
      const cross = (H, col) => { const x = F(H.re), y = G(H.im); if (Math.abs(H.re) > 1.02 || Math.abs(H.im) > 1.02) return; g.strokeStyle = '#0a0f16'; g.lineWidth = 5; g.beginPath(); g.moveTo(x - 7, y - 7); g.lineTo(x + 7, y + 7); g.moveTo(x + 7, y - 7); g.lineTo(x - 7, y + 7); g.stroke(); g.strokeStyle = col; g.lineWidth = 2.2; g.stroke(); };
      if (what === 'astig') nodes.forEach((H) => cross(H, '#e7843a'));
      if (sg > 0) { g.strokeStyle = '#22ad9c'; g.lineWidth = 1.6; g.beginPath(); g.arc(F(s.re), G(s.im), 6, 0, 7); g.stroke(); }
      g.font = '11' + FONT; g.fillStyle = MUTE; g.textAlign = 'center';
      g.fillText('field x', x0 + size / 2, y0 + size + 18); g.save(); g.translate(x0 - 12, y0 + size / 2); g.rotate(-Math.PI / 2); g.fillText('field y', 0, 0); g.restore();
      g.textAlign = 'left'; g.fillStyle = INK2; g.font = '12' + FONT;
      g.fillText(what === 'astig' ? 'astigmatism: line length = size, line angle = axis    ✕ node   ○ secondary’s axis' : 'coma: comet size and direction    ○ secondary’s axis', x0, y0 - 14);
      const fmtH = (H) => Math.hypot(H.re, H.im).toFixed(2) + ' ∠ ' + ((Math.atan2(H.im, H.re) / D + 360) % 360).toFixed(0) + '°';
      $('#na-n').textContent = sg === 0 ? 'both at the center' : fmtH(nodes[0]) + ', ' + fmtH(nodes[1]);
      $('#na-a0').textContent = (Math.abs(A_S) * sg * sg).toFixed(3) + ' W₂₂₂';
      $('#na-c').textContent = (Math.abs(C_S) * sg).toFixed(2) + ' W₁₃₁';
    };
  });


  // 12. stray light: a Monte Carlo trace of scatter through a doublet in its barrel (2-D, meridional) ──────
  demo('sc', (d) => {
    const SURF = [[0, 62.8, 1.5168], [4.0, -45.7, 1.6727], [6.5, -128.2, 1]]; // vertex z, radius, index after (N-BK7, SF5, air)
    const SD = 12.7, RB = 13.6, Z0 = -26, ZH = -20, HOOD = 12.2, DET = 6; // lens semi-diameter, barrel radius, start, hood plane and opening, detector half-height
    // the detector at the paraxial focus of the doublet (a marginal-free ray at 0.5 mm)
    function refract(dz, dy, nz, ny, n1, n2) { let c = -(dz * nz + dy * ny); if (c < 0) { nz = -nz; ny = -ny; c = -c; } const e = n1 / n2, k = 1 - e * e * (1 - c * c); if (k < 0) return null; const f = e * c - Math.sqrt(k); return [e * dz + f * nz, e * dy + f * ny]; }
    function hitS(z, y, dz, dy, zv, R) { const zc = zv + R, bz = z - zc, b = bz * dz + y * dy, c = bz * bz + y * y - R * R, q = b * b - c; if (q < 0) return null; const s1 = -b - Math.sqrt(q), s2 = -b + Math.sqrt(q); const zA = z + s1 * dz, zB = z + s2 * dz; const s = Math.abs(zA - zv) < Math.abs(zB - zv) ? s1 : s2; if (s <= 1e-9) return null; const hz = z + s * dz, hy = y + s * dy; return [s, hz, hy, (hz - zc) / R, hy / R]; }
    let ZD; { let z = -5, y = 0.5, dz = 1, dy = 0, n = 1; for (const [zv, R, n2] of SURF) { const h = hitS(z, y, dz, dy, zv, R); z = h[1]; y = h[2]; [dz, dy] = refract(dz, dy, h[3], h[4], n, n2); n = n2; } ZD = z - y * dz / dy; }
    let where = segBind('sc-w', (v) => { where = v; reset(); }), model = segBind('sc-m', (v) => { model = v; reset(); }), wall = segBind('sc-b', (v) => { wall = v; reset(); });
    let tis = sliderBind('sc-t', (v) => v.toFixed(1) + ' %', (v) => { tis = v; reset(); }), ang = sliderBind('sc-a', (v) => v.toFixed(1) + '°', (v) => { ang = v; reset(); });
    const NB = 240, MAXN = 160000, PER = 2500;
    let H, n, paths, seed, raf = 0;
    function reset() { H = { sp: new Float64Array(NB), sc: new Float64Array(NB), wl: new Float64Array(NB) }; n = 0; paths = { sp: [], sc: [], wl: [] }; seed = 12345; go(); }
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    function scatterDir(dz, dy, nz, ny, mdl) { // direction cosine along the surface, β, perturbed by the model; the normal points along the ray
      if (nz * dz + ny * dy < 0) { nz = -nz; ny = -ny; }
      const tz = -ny, ty = nz, b0 = dz * tz + dy * ty;
      for (let k = 0; k < 40; k++) {
        const b = mdl === 'lam' ? 2 * rnd() - 1 : mdl === 'gau' ? b0 + 0.06 * Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()) : b0 + 0.004 * Math.tan(Math.PI * (rnd() - 0.5));
        if (Math.abs(b) < 0.999) { const c = Math.sqrt(1 - b * b); return [b * tz + c * nz, b * ty + c * ny]; }
      }
      return [dz, dy];
    }
    function traceOne(keep) {
      const th = ang * D, h = (2 * rnd() - 1) * 11.6; // aim across the front of the lens
      let dz = Math.cos(th), dy = Math.sin(th), z = Z0, y = h - (0 - Z0) * dy / dz, n0 = 1, kind = 'sp';
      const pts = keep ? [[z, y]] : null;
      // the hood: rays outside its opening stop there
      { const yh = y + (ZH - z) * dy / dz; if (Math.abs(yh) > HOOD) { return; } }
      // through the lens
      let si = 0;
      for (; si < 3; si++) {
        const [zv, R, n2] = SURF[si], hh = hitS(z, y, dz, dy, zv, R);
        if (!hh || Math.abs(hh[2]) > SD) { // misses the clear aperture: lost in the cell, or reaches the barrel
          if (pts) pts.push([hh ? hh[1] : z + 4, hh ? Math.sign(hh[2]) * SD : y]); return; }
        z = hh[1]; y = hh[2]; if (pts) pts.push([z, y]);
        const r = refract(dz, dy, hh[3], hh[4], n0, n2); if (!r) return;
        [dz, dy] = r; n0 = n2;
        if ((where === 'front' && si === 0) || (where === 'back' && si === 2)) if (rnd() < tis / 100) { [dz, dy] = scatterDir(dz, dy, hh[3], hh[4], model); kind = 'sc'; }
      }
      // behind the lens: the detector, or the barrel wall (absorbs, or scatters like matte paint)
      const rho = wall === 'black' ? 0.05 : wall === 'metal' ? 0.3 : 0;
      for (let bounce = 0; bounce < 6; bounce++) {
        if (dz <= 0 && bounce > 0) { if (pts) pts.push([z + dz * 30, y + dy * 30]); return; } // heads back out of the barrel
        const sD = dz > 0 ? (ZD - z) / dz : Infinity, sW = dy > 0 ? (RB - y) / dy : dy < 0 ? (-RB - y) / dy : Infinity;
        if (sD <= sW) {
          const yd = y + sD * dy; if (pts) pts.push([ZD, yd]);
          if (Math.abs(yd) < DET) { const bin = Math.floor((yd + DET) / (2 * DET) * NB); H[kind][bin] += 1; }
          if (pts) paths[kind].push(pts); return;
        }
        z += sW * dz; y += sW * dy; if (pts) pts.push([z, y]);
        if (z < SURF[2][0] || rnd() >= rho) { if (pts) paths[kind].push(pts); return; }
        kind = 'wl'; const b = 2 * rnd() - 1, c = Math.sqrt(1 - b * b), ny = y > 0 ? -1 : 1; dz = b; dy = c * ny; // Lambertian off the wall: sin θ uniform in 2-D
      }
    }
    function chief(th) { // the ray through the middle of the front face, to the detector
      let dz = Math.cos(th), dy = Math.sin(th), z = -10, n0 = 1, y = -(0 - z) * dy / dz;
      for (const [zv, R, n2] of SURF) { const hh = hitS(z, y, dz, dy, zv, R); if (!hh) return 99; z = hh[1]; y = hh[2]; const r = refract(dz, dy, hh[3], hh[4], n0, n2); if (!r) return 99; [dz, dy] = r; n0 = n2; }
      return y + (ZD - z) * dy / dz;
    }
    function go() { if (!raf && d.shown) raf = requestAnimationFrame(step); }
    function step() {
      raf = 0;
      for (let i = 0; i < PER && n < MAXN; i++, n++) { const k = n < 4000 && (n % 25 === 0 || (paths.sc.length + paths.wl.length < 140 && n % 3 === 0)); traceOne(k); }
      d.draw(); if (n < MAXN && d.shown) go();
    }
    const COL = { sp: '#5b9cf5', sc: '#f2cd43', wl: '#e7843a' };
    reset();
    return () => {
      if (n < MAXN) go(); // starts (or resumes) the trace once the demo is on screen
      const { g, w, h } = cfit(d.cv); if (!H) return;
      const pw = Math.max(260, w * 0.70), top = 44, bot = h - 44, cy = (top + bot) / 2;
      const sx = (pw - 30) / (ZD - Z0 + 4), sy = Math.min((bot - top) / 2 / (RB + 1), sx * 3.2), X = (z) => 20 + (z - Z0) * sx, Y = (y) => cy - y * sy;
      // barrel, hood, lens, detector
      g.fillStyle = 'rgba(138,151,169,.16)'; g.fillRect(X(ZH), Y(RB) - 8, X(ZD + 2) - X(ZH), 8); g.fillRect(X(ZH), Y(-RB), X(ZD + 2) - X(ZH), 8);
      g.fillRect(X(ZH) - 3, Y(RB), 3, Y(HOOD) - Y(RB)); g.fillRect(X(ZH) - 3, Y(-HOOD), 3, Y(-RB) - Y(-HOOD));
      g.fillStyle = 'rgba(91,156,245,.14)'; g.strokeStyle = 'rgba(138,184,255,.6)'; g.lineWidth = 1;
      const face = (zv, R, rev) => { const pts = []; for (let i = 0; i <= 40; i++) { const yy = -SD + 2 * SD * i / 40, s = R - Math.sign(R) * Math.sqrt(R * R - yy * yy); pts.push([zv + s, yy]); } return rev ? pts.reverse() : pts; };
      for (let k = 0; k < 2; k++) { const a = face(SURF[k][0], SURF[k][1]), b = face(SURF[k + 1][0], SURF[k + 1][1], true); g.beginPath(); [...a, ...b].forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.closePath(); g.fill(); g.stroke(); }
      if (where !== 'none') { const k = where === 'front' ? 0 : 2, a = face(SURF[k][0], SURF[k][1]); g.strokeStyle = '#f2cd43'; g.setLineDash([2, 3]); g.lineWidth = 2; g.beginPath(); a.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.stroke(); g.setLineDash([]); }
      g.fillStyle = '#e6ecf3'; g.fillRect(X(ZD), Y(DET), 3, Y(-DET) - Y(DET));
      // rays
      for (const kind of ['sp', 'wl', 'sc']) {
        g.strokeStyle = COL[kind]; g.globalAlpha = kind === 'sp' ? 0.35 : 0.55; g.lineWidth = 1;
        for (const pts of paths[kind].slice(0, kind === 'sp' ? 90 : 160)) { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(Math.max(-RB, Math.min(RB, p[1])))) : g.moveTo(X(p[0]), Y(p[1])))); g.stroke(); }
      }
      g.globalAlpha = 1;
      g.font = '11' + FONT; g.fillStyle = MUTE; g.textAlign = 'left';
      g.fillText('100 mm achromatic doublet in a barrel · heights × ' + (sy / sx).toFixed(1), 20, 20);
      g.textAlign = 'center'; g.fillText('detector', X(ZD), Y(DET) - 8); g.fillText('hood', X(ZH), Y(RB) - 14);
      // the irradiance on the detector, log scale, beside it
      const gx = pw + 34, gw = w - gx - 16, tot = new Float64Array(NB);
      let peak = 0; for (let i = 0; i < NB; i++) { tot[i] = H.sp[i] + H.sc[i] + H.wl[i]; peak = Math.max(peak, tot[i]); }
      const L0 = -6, LX = (v) => gx + (Math.max(L0, Math.log10(v)) - L0) / -L0 * gw, BY = (i) => Y(-DET + (i + 0.5) / NB * 2 * DET);
      g.strokeStyle = AXIS; g.beginPath(); g.moveTo(gx, Y(DET)); g.lineTo(gx, Y(-DET)); g.stroke();
      g.font = '10' + MONO; g.fillStyle = MUTE; g.textAlign = 'center';
      for (let e = L0; e <= 0; e += 2) { const x = gx + (e - L0) / -L0 * gw; g.strokeStyle = 'rgba(230,236,243,.07)'; g.beginPath(); g.moveTo(x, Y(DET)); g.lineTo(x, Y(-DET)); g.stroke(); g.fillText(e === 0 ? '1' : '1e' + e, x, Y(-DET) + 14); }
      g.font = '11' + FONT; g.fillText('irradiance (log)', gx + gw / 2, Y(-DET) + 30);
      if (peak > 0) {
        for (const [arr, col] of [[tot, '#e6ecf3'], [H.sc, COL.sc], [H.wl, COL.wl]]) {
          g.strokeStyle = col; g.lineWidth = col === '#e6ecf3' ? 1.6 : 1.1; g.beginPath(); let on = false;
          for (let i = 0; i < NB; i++) { const v = arr[i] / peak; if (v <= 0) { on = false; continue; } const x = LX(v), yy = BY(i); if (on) g.lineTo(x, yy); else { g.moveTo(x, yy); on = true; } }
          g.stroke();
        }
      }
      legend(g, gx, Y(DET) - 48, [['#e6ecf3', 'all'], [COL.sc, 'scatter']]); legend(g, gx, Y(DET) - 30, [[COL.wl, 'via walls']]);
      // numbers
      const sum = (a) => a.reduce((s, v) => s + v, 0), Ssp = sum(H.sp), Ssc = sum(H.sc), Swl = sum(H.wl), all = Ssp + Ssc + Swl;
      $('#sc-s').textContent = all ? (100 * (Ssc + Swl) / all).toFixed(2) + ' %' : '—';
      $('#sc-wl').textContent = Ssc + Swl ? (100 * Swl / (Ssc + Swl)).toFixed(0) + ' %' : '—';
      const yImg = chief(ang * D); // where the image lands
      if (Math.abs(yImg) > DET - 1.2) $('#sc-h').textContent = 'image off the detector';
      else { const b = (yy) => Math.max(0, Math.min(NB - 1, Math.floor((yy + DET) / (2 * DET) * NB))); const a = (tot[b(yImg + 1)] + tot[b(yImg - 1)]) / 2; $('#sc-h').textContent = peak ? (a > 0 ? (a / peak).toExponential(1) : '< 1e-5') : '—'; }
      $('#sc-n').textContent = (n / 1000).toFixed(0) + 'k';
    };
  });

