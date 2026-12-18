  // ───── demos: small experiments in a carousel (this file and 07-demos-more.js) ─────
  // Same conventions as the engine; closed forms only, so each redraw is a few milliseconds.
  const cdiv = (a, b) => { const d = b.re * b.re + b.im * b.im; return C((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); };
  const csqrt = (z) => { const r = Math.hypot(z.re, z.im); return C(Math.sqrt(Math.max(0, (r + z.re) / 2)), (z.im < 0 ? -1 : 1) * Math.sqrt(Math.max(0, (r - z.re) / 2))); };
  const abs2 = (z) => z.re * z.re + z.im * z.im;
  const FONT = 'px Plex, system-ui, sans-serif', MONO = 'px "Plex Mono", ui-monospace, monospace';
  const INK = '#e6ecf3', INK2 = 'rgba(184,195,210,.85)', MUTE = 'rgba(133,147,166,.9)', GRID = 'rgba(230,236,243,.08)', AXIS = 'rgba(230,236,243,.25)';
  const CS = '#5b9cf5', CP = '#e7843a', CPH = '#bfd247', CAVG = '#e6ecf3';
  function cfit(cv) {
    const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), w = Math.max(1, Math.round(r.width * d)), hh = Math.max(1, Math.round(r.height * d));
    if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; }
    const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, r.width, r.height);
    return { g, w: r.width, h: r.height, d };
  }
  function segBind(id, fn) {
    const bs = document.querySelectorAll('#' + id + ' button');
    bs.forEach((b) => b.addEventListener('click', () => { bs.forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); fn(b.dataset.v); }));
    return document.querySelector('#' + id + ' [aria-pressed="true"]').dataset.v;
  }
  function sliderBind(id, fmt, fn) {
    const i = $('#' + id), o = $('#' + id + 'o');
    const set = () => { o.textContent = fmt(+i.value); fn(+i.value); };
    i.addEventListener('input', set); o.textContent = fmt(+i.value);
    return +i.value;
  }
  // an x–y chart frame: returns mappers
  function frame(g, x0, y0, w, h, xr, yr, o = {}) {
    const X = (v) => x0 + (v - xr[0]) / (xr[1] - xr[0]) * w, Y = (v) => y0 + h - (v - yr[0]) / (yr[1] - yr[0]) * h;
    g.lineWidth = 1; g.font = '11' + MONO; g.fillStyle = MUTE;
    g.textAlign = 'center'; g.textBaseline = 'top';
    for (const t of o.xt || []) { g.strokeStyle = GRID; g.beginPath(); g.moveTo(X(t), y0); g.lineTo(X(t), y0 + h); g.stroke(); g.fillText(o.xf ? o.xf(t) : t, X(t), y0 + h + 5); }
    g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const t of o.yt || []) { g.strokeStyle = GRID; g.beginPath(); g.moveTo(x0, Y(t)); g.lineTo(x0 + w, Y(t)); g.stroke(); g.fillText(o.yf ? o.yf(t) : t, x0 - 6, Y(t)); }
    g.strokeStyle = AXIS; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y0 + h); g.lineTo(x0 + w, y0 + h); g.stroke();
    g.font = '12' + FONT; g.fillStyle = INK2; g.textBaseline = 'alphabetic';
    if (o.xl) { g.textAlign = 'center'; g.fillText(o.xl, x0 + w / 2, y0 + h + 32); }
    if (o.yl) { g.save(); g.translate(x0 - 40, y0 + h / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText(o.yl, 0, 0); g.restore(); }
    return { X, Y };
  }
  function curve(g, xs, ys, X, Y, col, w, dash) {
    g.strokeStyle = col; g.lineWidth = w || 2; g.setLineDash(dash || []); g.beginPath();
    let pen = false;
    for (let i = 0; i < xs.length; i++) { const y = ys[i]; if (!Number.isFinite(y)) { pen = false; continue; } if (pen) g.lineTo(X(xs[i]), Y(y)); else { g.moveTo(X(xs[i]), Y(y)); pen = true; } }
    g.stroke(); g.setLineDash([]);
  }
  function legend(g, x, y, items) {
    g.font = '12' + FONT; g.textAlign = 'left'; g.textBaseline = 'middle';
    for (const [col, t, dash] of items) { g.strokeStyle = col; g.lineWidth = 2.4; g.setLineDash(dash || []); g.beginPath(); g.moveTo(x, y); g.lineTo(x + 18, y); g.stroke(); g.setLineDash([]); g.fillStyle = INK2; g.fillText(t, x + 24, y); x += 30 + g.measureText(t).width + 14; }
  }

  // colour: CIE 1931 observer (multi-lobe fit of Wyman, Sloan & Shirley 2013), equal-energy white, sRGB
  const gl = (x, m, a, b) => { const t = (x - m) / (x < m ? a : b); return Math.exp(-0.5 * t * t); };
  const cmf = (l) => [1.056 * gl(l, 599.8, 37.9, 31.0) + 0.362 * gl(l, 442.0, 16.0, 26.7) - 0.065 * gl(l, 501.1, 20.4, 26.2), 0.821 * gl(l, 568.8, 46.9, 40.5) + 0.286 * gl(l, 530.9, 16.3, 31.1), 1.217 * gl(l, 437.0, 11.8, 36.0) + 0.681 * gl(l, 459.0, 26.0, 13.8)];
  const lin = (v) => [3.2406 * v[0] - 1.5372 * v[1] - 0.4986 * v[2], -0.9689 * v[0] + 1.8758 * v[1] + 0.0415 * v[2], 0.0557 * v[0] - 0.2040 * v[1] + 1.0570 * v[2]];
  const enc = (c) => { c = Math.max(0, Math.min(1, c)); return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); };
  const WL = []; for (let l = 400; l <= 700; l += 7.5) WL.push(l);
  const WRGB = (() => { // each wavelength's share of white, in linear sRGB, so that T = 1 everywhere gives (1, 1, 1)
    const c = WL.map((l) => lin(cmf(l))), wt = [0, 0, 0];
    c.forEach((v) => { wt[0] += v[0]; wt[1] += v[1]; wt[2] += v[2]; });
    return c.map((v) => [v[0] / wt[0], v[1] / wt[1], v[2] / wt[2]]);
  })();
  const spectral = (l) => { const v = lin(cmf(l)), m = Math.min(0, v[0], v[1], v[2]), w = [v[0] - m, v[1] - m, v[2] - m], mx = Math.max(...w) || 1; return w.map((x) => x / mx); };
  const rgbCss = (v, k = 1) => 'rgb(' + enc(v[0] * k) + ',' + enc(v[1] * k) + ',' + enc(v[2] * k) + ')';

  const demos = [];
  function demo(key, init) { const cv = $('#' + key + '-cv'); const d = { key, cv, draw: null, dirty: true, shown: false }; d.draw = init(d); demos.push(d); return d; }
  const redraw = (d) => { d.dirty = true; if (d.shown) requestAnimationFrame(() => { if (d.dirty) { d.dirty = false; d.draw(); } }); };

  // 1. Fresnel ───────────────────────────────────────────
  demo('fr', (d) => {
    const MED = { ag: [1, C(1.5168, 0), 'air', 'N-BK7'], ga: [1.5168, C(1, 0), 'N-BK7', 'air'], al: [1, C(0.958, 6.69), 'air', 'aluminium'] };
    let m = segBind('fr-m', (v) => { m = v; redraw(d); }), ang = sliderBind('fr-a', (v) => v.toFixed(1) + '°', (v) => { ang = v; redraw(d); });
    function fres(n1, n2, th) { // Born & Wolf signs: r_p = −r_s at normal incidence, so the phase reads as ellipsometry's Δ
      const s = n1 * Math.sin(th), c = Math.cos(th), n2s = cm(n2, n2), q = csqrt(C(n2s.re - s * s, n2s.im)), a = C(n1 * c, 0);
      const rs = cdiv(ca(a, cs(q, -1)), ca(a, q)), u = cs(q, n1), v = cs(n2s, c), rp = cdiv(ca(v, cs(u, -1)), ca(v, u));
      const z = cdiv(rp, rs);
      let ph = Math.atan2(z.im, z.re) / D; if (ph <= -179.95) ph = 180; // r_p and r_s both real and opposite: call it +180°
      return { Rs: abs2(rs), Rp: abs2(rp), ph, tir: n2.im === 0 && s > n2.re, q };
    }
    return () => {
      const { g, w, h } = cfit(d.cv), [n1, n2, a1, a2] = MED[m], small = w < 520;
      const xs = [], rs = [], rp = [], ph = [];
      for (let i = 0; i <= 360; i++) { const t = i / 4; const r = fres(n1, n2, Math.min(t, 89.99) * D); xs.push(t); rs.push(r.Rs); rp.push(r.Rp); ph.push(Math.abs(r.ph)); }
      // the interface, on the left (or on top when narrow)
      const pw = small ? w : w * 0.34, ph0 = small ? h * 0.36 : h, cx = pw / 2, cy = ph0 / 2 + (small ? 4 : 10), L = Math.min(pw, ph0) * 0.42;
      g.fillStyle = m === 'ga' ? 'rgba(91,156,245,.10)' : 'rgba(0,0,0,0)'; g.fillRect(0, 0, pw, cy);
      g.fillStyle = m === 'al' ? 'rgba(190,200,214,.20)' : m === 'ag' ? 'rgba(91,156,245,.10)' : 'rgba(0,0,0,0)'; g.fillRect(0, cy, pw, ph0 - cy);
      g.strokeStyle = AXIS; g.lineWidth = 1; g.beginPath(); g.moveTo(8, cy); g.lineTo(pw - 8, cy); g.stroke();
      g.setLineDash([3, 4]); g.beginPath(); g.moveTo(cx, cy - L); g.lineTo(cx, cy + L); g.stroke(); g.setLineDash([]);
      g.font = '12' + FONT; g.fillStyle = MUTE; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillText(a1 + (m === 'ga' ? '  n = 1.517' : '  n = 1'), 10, 18); g.fillText(a2 + (m === 'ag' ? '  n = 1.517' : m === 'al' ? '  0.96 + 6.69i' : '  n = 1'), 10, ph0 - 10);
      const th = ang * D, r = fres(n1, n2, th), Ravg = (r.Rs + r.Rp) / 2;
      const ray = (x1, y1, x2, y2, alpha, col) => { if (alpha < 0.01) return; g.strokeStyle = col; g.globalAlpha = Math.max(0.12, alpha); g.lineWidth = 1 + 4 * alpha; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
        const an = Math.atan2(y2 - y1, x2 - x1), mx = (x1 + x2) / 2, my = (y1 + y2) / 2; g.fillStyle = col; g.beginPath(); g.moveTo(mx + 7 * Math.cos(an), my + 7 * Math.sin(an)); g.lineTo(mx + 7 * Math.cos(an + 2.5), my + 7 * Math.sin(an + 2.5)); g.lineTo(mx + 7 * Math.cos(an - 2.5), my + 7 * Math.sin(an - 2.5)); g.fill(); g.globalAlpha = 1; };
      ray(cx - L * Math.sin(th), cy - L * Math.cos(th), cx, cy, 1, INK);
      ray(cx, cy, cx + L * Math.sin(th), cy - L * Math.cos(th), Ravg, '#f2cd43');
      if (!r.tir && m !== 'al') { const st_ = n1 * Math.sin(th) / n2.re, tt = Math.asin(Math.min(1, st_)); ray(cx, cy, cx + L * Math.sin(tt), cy + L * Math.cos(tt), 1 - Ravg, '#22ad9c'); }
      if (r.tir) { g.fillStyle = '#bfd247'; g.font = '12' + FONT; g.textAlign = 'center'; g.fillText('evanescent only', cx + L * 0.55, cy + 18); }
      g.strokeStyle = 'rgba(230,236,243,.35)'; g.beginPath(); g.arc(cx, cy, 26, -Math.PI / 2 - th, -Math.PI / 2); g.stroke();
      g.fillStyle = INK2; g.font = '12' + MONO; g.textAlign = 'center'; g.fillText(ang.toFixed(1) + '°', cx - 34 * Math.sin(th / 2) - 6, cy - 34 * Math.cos(th / 2) - 4);
      // the chart
      const gx = small ? 52 : pw + 46, gy = small ? ph0 + 34 : 44, gw = w - gx - (small ? 44 : 52), gh = (small ? h - ph0 : h) - (small ? 34 : 44) - 52;
      const { X, Y } = frame(g, gx, gy, gw, gh, [0, 90], [0, 1], { xt: [0, 15, 30, 45, 60, 75, 90], yt: [0, 0.25, 0.5, 0.75, 1], xl: 'Angle of incidence (°)', yl: 'Reflectance' });
      // right axis for the phase
      g.font = '11' + MONO; g.fillStyle = 'rgba(191,210,71,.8)'; g.textAlign = 'left'; g.textBaseline = 'middle';
      for (const t of [0, 45, 90, 135, 180]) g.fillText(t + '°', gx + gw + 6, Y(t / 180));
      const cr = m === 'ga' ? Math.asin(1 / n1) / D : null, br = m === 'al' ? null : Math.atan(n2.re / n1) / D;
      if (cr) { g.fillStyle = 'rgba(191,210,71,.07)'; g.fillRect(X(cr), gy, X(90) - X(cr), gh); }
      const mark = (v, t) => { g.strokeStyle = 'rgba(230,236,243,.3)'; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(X(v), gy); g.lineTo(X(v), gy + gh); g.stroke(); g.setLineDash([]); g.fillStyle = MUTE; g.font = '11' + FONT; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillText(t, X(v), gy - 6); };
      if (br) mark(br, 'Brewster'); if (cr) mark(cr, 'critical');
      curve(g, xs, ph.map((v) => v / 180), X, Y, CPH, 1.6, [5, 4]);
      curve(g, xs, rs, X, Y, CS, 2.4); curve(g, xs, rp, X, Y, CP, 2.4);
      g.strokeStyle = 'rgba(230,236,243,.55)'; g.beginPath(); g.moveTo(X(ang), gy); g.lineTo(X(ang), gy + gh); g.stroke();
      for (const [v, c] of [[r.Rs, CS], [r.Rp, CP], [Math.abs(r.ph) / 180, CPH]]) { g.fillStyle = c; g.beginPath(); g.arc(X(ang), Y(v), 4.2, 0, 7); g.fill(); }
      legend(g, gx, small ? ph0 + 14 : 18, [[CS, 'Rs'], [CP, 'Rp'], [CPH, '|phase p − s|', [5, 4]]]);
      $('#fr-rs').textContent = (100 * r.Rs).toFixed(2) + ' %'; $('#fr-rp').textContent = (100 * r.Rp).toFixed(2) + ' %';
      $('#fr-ph').textContent = (r.ph > 0 ? '+' : '') + r.ph.toFixed(1) + '°';
      let lm;
      if (m === 'al') { let best = 0, bv = 9; for (let t = 40; t < 89.9; t += 0.05) { const v = Math.abs(Math.abs(fres(n1, n2, t * D).ph) - 90); if (v < bv) { bv = v; best = t; } } lm = 'principal ' + best.toFixed(1) + '°'; }
      else if (m === 'ga') lm = r.tir ? (Math.abs(ang - 54.6) < 0.3 ? 'rhomb angle: 45°' : 'TIR past ' + cr.toFixed(1) + '°') : 'Brewster ' + br.toFixed(1) + '°';
      else lm = 'Brewster ' + br.toFixed(1) + '°';
      $('#fr-lm').textContent = lm;
    };
  });

  // 2. thin-film AR coating (characteristic matrices, s and p) ───────────
  demo('tf', (d) => {
    let des = +segBind('tf-d', (v) => { des = +v; redraw(d); }), l0 = sliderBind('tf-w', (v) => v + ' nm', (v) => { l0 = v; redraw(d); }), aoi = sliderBind('tf-a', (v) => v.toFixed(1) + '°', (v) => { aoi = v; redraw(d); });
    const bk7 = (l) => { const x = (l / 1000) ** 2; return Math.sqrt(1 + 1.03961212 * x / (x - 0.00600069867) + 0.231792344 * x / (x - 0.0200179144) + 1.01046945 * x / (x - 103.560653)); };
    const stack = () => des === 0 ? [] : des === 1 ? [[1.38, l0 / (4 * 1.38)]] : [[1.38, l0 / (4 * 1.38)], [2.10, l0 / (2 * 2.10)], [1.65, l0 / (4 * 1.65)]];
    function R(layers, lam, s0, pol) { // films from the air side; thickness in nm
      const eta = (n) => { const c = Math.sqrt(1 - (s0 / n) ** 2); return pol ? n / c : n * c; };
      let m11 = 1, m12 = 0, m21 = 0, m22 = 1; // M = [[m11, i m12], [i m21, m22]]
      for (const [n, t] of layers) {
        const c = Math.sqrt(1 - (s0 / n) ** 2), dl = 2 * Math.PI * n * t * c / lam, e = eta(n), a = Math.cos(dl), b = Math.sin(dl) / e, k = e * Math.sin(dl);
        const n11 = m11 * a - m12 * k, n12 = m11 * b + m12 * a, n21 = m21 * a + m22 * k, n22 = -m21 * b + m22 * a; m11 = n11; m12 = n12; m21 = n21; m22 = n22;
      }
      const es = eta(bk7(lam)), e0 = eta(1), B = C(m11, m12 * es), Cc = C(m22 * es, m21);
      return abs2(cdiv(C(e0 * B.re - Cc.re, e0 * B.im - Cc.im), C(e0 * B.re + Cc.re, e0 * B.im + Cc.im)));
    }
    return () => {
      const { g, w, h } = cfit(d.cv), L = stack(), s0 = Math.sin(aoi * D), xs = [], Rs = [], Rp = [], Ra = [];
      for (let l = 380; l <= 780; l += 2) { const a = R(L, l, s0, 0), b = R(L, l, s0, 1); xs.push(l); Rs.push(100 * a); Rp.push(100 * b); Ra.push(50 * (a + b)); }
      const top = Math.max(2, ...Ra.filter((_, i) => xs[i] >= 420 && xs[i] <= 700)) * 1.15, ymax = top <= 2 ? 2 : top <= 5 ? 5 : top <= 8 ? 8 : 12;
      const gx = 54, gy = 40, gw = w - gx - 22, gh = h - gy - 92;
      const yt = []; for (let v = 0; v <= ymax + 1e-9; v += ymax <= 2 ? 0.5 : ymax <= 5 ? 1 : 2) yt.push(v);
      const { X, Y } = frame(g, gx, gy, gw, gh, [380, 780], [0, ymax], { xt: [400, 450, 500, 550, 600, 650, 700, 750], yt, yf: (v) => v + '%', yl: 'Reflectance' });
      for (let l = 380; l < 780; l += 2) { g.fillStyle = rgbCss(spectral(l), 0.85); g.fillRect(X(l), gy + gh + 22, X(l + 2) - X(l) + 0.5, 8); }
      g.fillStyle = INK2; g.font = '12' + FONT; g.textAlign = 'center'; g.fillText('Wavelength (nm)', gx + gw / 2, gy + gh + 48);
      g.fillStyle = 'rgba(230,236,243,.05)'; g.fillRect(X(430), gy, X(670) - X(430), gh);
      g.strokeStyle = 'rgba(230,236,243,.3)'; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(X(l0), gy); g.lineTo(X(l0), gy + gh); g.stroke(); g.setLineDash([]);
      g.fillStyle = MUTE; g.font = '11' + FONT; g.fillText('λ₀', X(l0), gy - 6);
      const clip = (v) => Math.min(v, ymax * 1.02);
      if (aoi > 0.5) { curve(g, xs, Rs.map(clip), X, Y, CS, 1.6, [5, 3]); curve(g, xs, Rp.map(clip), X, Y, CP, 1.6, [5, 3]); }
      curve(g, xs, Ra.map(clip), X, Y, CAVG, 2.6);
      legend(g, gx, 18, aoi > 0.5 ? [[CAVG, 'unpolarized'], [CS, 's', [5, 3]], [CP, 'p', [5, 3]]] : [[CAVG, 'reflectance, normal incidence']]);
      // the stack, drawn to scale in the corner
      const sx = gx + gw - 118, sy = gy + 10, tot = L.reduce((a, l) => a + l[1], 0) || 1, sc = 64 / Math.max(tot, 200);
      g.fillStyle = 'rgba(91,156,245,.18)'; g.fillRect(sx, sy + 8 + tot * sc, 110, 16); g.fillStyle = MUTE; g.font = '11' + FONT; g.textAlign = 'left'; g.fillText('N-BK7', sx + 6, sy + 20 + tot * sc);
      let yy = sy + 8 + tot * sc;
      for (let i = L.length - 1; i >= 0; i--) { const [n, t] = L[i], hh = t * sc; yy -= hh; g.fillStyle = n > 2 ? 'rgba(242,205,67,.55)' : n > 1.5 ? 'rgba(231,132,58,.5)' : 'rgba(34,173,156,.55)'; g.fillRect(sx, yy, 110, hh); g.fillStyle = '#0a0f16'; g.font = '10' + MONO; if (hh > 9) g.fillText((n > 2 ? 'H ' : n > 1.5 ? 'M ' : 'L ') + n.toFixed(2) + ' · ' + t.toFixed(0) + ' nm', sx + 4, yy + hh / 2 + 3); }
      if (!L.length) { g.fillStyle = MUTE; g.fillText('bare glass', sx + 6, sy + 2); }
      // numbers
      let sa = 0, na = 0, rv = 0, wv = 0, mn = 1e9, ml = 0, X_ = 0, Y_ = 0, Z_ = 0;
      xs.forEach((l, i) => { const r = Ra[i] / 100; if (l >= 430 && l <= 670) { sa += r; na++; if (r < mn) { mn = r; ml = l; } } const c = cmf(l); rv += r * c[1]; wv += c[1]; X_ += r * c[0]; Y_ += r * c[1]; Z_ += r * c[2]; });
      $('#tf-av').textContent = (100 * sa / na).toFixed(2) + ' %'; $('#tf-rv').textContent = (100 * rv / wv).toFixed(2) + ' %'; $('#tf-mn').textContent = (100 * mn).toFixed(2) + ' % at ' + ml + ' nm';
      const wl = lin([xs.reduce((a, l) => a + cmf(l)[0], 0), wv, xs.reduce((a, l) => a + cmf(l)[2], 0)]), v = lin([X_, Y_, Z_]).map((x, i) => Math.max(0, x / wl[i])), mx = Math.max(...v) || 1;
      const hue = $('#tf-hue'); hue.innerHTML = '<i style="display:inline-block;width:42px;height:14px;border-radius:4px;vertical-align:-2px;border:1px solid rgba(255,255,255,.15);background:' + rgbCss(v, 0.9 / mx) + '"></i>';
    };
  });

  // 3. singlet: exact meridional rays through two spherical surfaces ───────────
  demo('sg', (d) => {
    const n = 1.5168, T = 5, lam = 587.6e-6;
    const FORMS = { cf: [51.68, Infinity], ff: [Infinity, -51.68], bf: [59.41, -397.1], bc: [103.36, -103.36] };
    let form = segBind('sg-f', (v) => { form = v; redraw(d); }), hb = sliderBind('sg-h', (v) => v.toFixed(1) + ' mm', (v) => { hb = v; redraw(d); });
    function refract(dz, dy, nz, ny, n1, n2) { // unit direction, unit normal (any orientation)
      let c = -(dz * nz + dy * ny); if (c < 0) { nz = -nz; ny = -ny; c = -c; }
      const e = n1 / n2, k = 1 - e * e * (1 - c * c); if (k < 0) return null;
      const f = e * c - Math.sqrt(k); return [e * dz + f * nz, e * dy + f * ny];
    }
    function hit(z, y, dz, dy, zv, R) { // intersection with a sphere of vertex zv and radius R (or a plane)
      if (!Number.isFinite(R)) { const s = (zv - z) / dz; return [zv, y + s * dy, 1, 0]; }
      const cz = zv + R, oz = z - cz, b = oz * dz + y * dy, cc = oz * oz + y * y - R * R, disc = b * b - cc; if (disc < 0) return null;
      const s1 = -b - Math.sqrt(disc), s2 = -b + Math.sqrt(disc), pz1 = z + s1 * dz, pz2 = z + s2 * dz, s = Math.abs(pz1 - zv) < Math.abs(pz2 - zv) ? s1 : s2;
      const pz = z + s * dz, py = y + s * dy; return [pz, py, (pz - cz) / R, py / R];
    }
    function trace(y0) { // returns the segments and the exit ray
      const [R1, R2] = FORMS[form], pts = [[-30, y0]];
      const a = hit(-30, y0, 1, 0, 0, R1); if (!a) return null; pts.push([a[0], a[1]]);
      const t1 = refract(1, 0, a[2], a[3], 1, n); if (!t1) return null;
      const b = hit(a[0], a[1], t1[0], t1[1], T, R2); if (!b) return null; pts.push([b[0], b[1]]);
      const t2 = refract(t1[0], t1[1], b[2], b[3], n, 1); if (!t2) return null;
      return { pts, z: b[0], y: b[1], dz: t2[0], dy: t2[1] };
    }
    const yAt = (r, z) => r.y + (z - r.z) * r.dy / r.dz;
    return () => {
      const { g, w, h } = cfit(d.cv), [R1, R2] = FORMS[form];
      const p = trace(1e-3), zpar = p.z - p.y * p.dz / p.dy; // paraxial focus
      const N = 41, rays = [];
      for (let i = 0; i < N; i++) { const y0 = -hb + 2 * hb * i / (N - 1); const r = trace(y0 === 0 ? 1e-9 : y0); if (r) rays.push([y0, r]); }
      const marg = rays[rays.length - 1][1], zmar = marg.z - marg.y * marg.dz / marg.dy;
      // best focus: smallest area-weighted RMS over the fan, by a scan and a golden-section refinement
      const rms = (z) => { let s = 0, ww = 0; for (const [y0, r] of rays) { const wt = Math.abs(y0) + 1e-6, y = yAt(r, z); s += wt * y * y; ww += wt; } return Math.sqrt(s / ww); };
      let lo = Math.min(zmar, zpar) - 2, hi = Math.max(zmar, zpar) + 1;
      for (let k = 0; k < 60; k++) { const m1 = lo + (hi - lo) * 0.382, m2 = lo + (hi - lo) * 0.618; if (rms(m1) < rms(m2)) hi = m2; else lo = m1; }
      const zb = (lo + hi) / 2, rb = rms(zb);
      // layout: the lens and rays across the top, the caustic magnified below
      const zA = -22, zB = zpar + 16, mainH = h * 0.56, sc = Math.min((w - 36) / (zB - zA), (mainH - 30) / 44), ox = 18 - zA * sc, oy = 18 + mainH / 2;
      const P = (z, y) => [ox + z * sc, oy - y * sc];
      g.strokeStyle = 'rgba(230,236,243,.18)'; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(...P(zA, 0)); g.lineTo(...P(zB, 0)); g.stroke(); g.setLineDash([]);
      // the lens outline
      const sag = (R, y) => Number.isFinite(R) ? R - Math.sign(R) * Math.sqrt(R * R - y * y) : 0, ap = 21;
      g.beginPath();
      for (let i = 0; i <= 40; i++) { const y = -ap + 2 * ap * i / 40; const q = P(sag(R1, y), y); i ? g.lineTo(...q) : g.moveTo(...q); }
      for (let i = 40; i >= 0; i--) { const y = -ap + 2 * ap * i / 40; g.lineTo(...P(T + sag(R2, y), y)); }
      g.closePath(); g.fillStyle = 'rgba(91,156,245,.16)'; g.fill(); g.strokeStyle = 'rgba(138,184,255,.7)'; g.lineWidth = 1.3; g.stroke();
      const col = (y0) => { const t = (y0 / hb + 1) / 2; return iriStops[2 + Math.min(7, Math.floor(t * 7.999))]; };
      g.lineWidth = 1.1;
      for (const [y0, r] of rays) { if (rays.length > 25 && Math.round((y0 + hb) / (2 * hb) * (N - 1)) % 2) continue; g.strokeStyle = col(y0); g.globalAlpha = 0.85; g.beginPath(); g.moveTo(...P(...r.pts[0])); for (const q of r.pts.slice(1)) g.lineTo(...P(...q)); g.lineTo(...P(zB, yAt(r, zB))); g.stroke(); }
      g.globalAlpha = 1;
      const tick_ = (z, t, c) => { const q = P(z, 0); g.strokeStyle = c; g.lineWidth = 1.5; g.beginPath(); g.moveTo(q[0], q[1] - 7); g.lineTo(q[0], q[1] + 7); g.stroke(); g.fillStyle = c; g.font = '11' + FONT; g.textAlign = 'center'; g.fillText(t, q[0], q[1] - 11); };
      // the magnified view of the focus
      const iz0 = Math.min(zmar, zb) - 0.6 * (zpar - zmar + 0.2), iz1 = zpar + 0.35 * (zpar - zmar + 0.2), iy = Math.max(rb * 4, 0.02);
      const bx = 18, by = mainH + 26, bw = w - 36, bh = h - by - 26;
      const Q = (z, y) => [bx + (z - iz0) / (iz1 - iz0) * bw, by + bh / 2 - y / iy * bh / 2];
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(bx, by, bw, bh); g.strokeStyle = 'rgba(230,236,243,.12)'; g.strokeRect(bx, by, bw, bh);
      g.save(); g.beginPath(); g.rect(bx, by, bw, bh); g.clip();
      for (const [y0, r] of rays) { g.strokeStyle = col(y0); g.globalAlpha = 0.75; g.lineWidth = 1; g.beginPath(); g.moveTo(...Q(iz0, yAt(r, iz0))); g.lineTo(...Q(iz1, yAt(r, iz1))); g.stroke(); }
      g.globalAlpha = 1;
      const vm = (z, t, c, row) => { const a = Q(z, iy), b = Q(z, -iy); g.strokeStyle = c; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); g.setLineDash([]);
        g.font = '11' + FONT; const tw = g.measureText(t).width, tx = Math.max(bx + 4 + tw / 2, Math.min(bx + bw - 4 - tw / 2, a[0])); g.fillStyle = 'rgba(10,15,22,.75)'; g.fillRect(tx - tw / 2 - 3, by + 4 + row * 15, tw + 6, 14); g.fillStyle = c; g.textAlign = 'center'; g.fillText(t, tx, by + 15 + row * 15); };
      vm(zpar, 'paraxial focus', '#e6ecf3', 0); vm(zb, 'best focus', '#bfd247', 1); vm(zmar, 'marginal focus', '#e7843a', 2);
      g.restore();
      g.fillStyle = MUTE; g.font = '11' + FONT; g.textAlign = 'left';
      g.fillText('near focus, magnified: ' + ((iz1 - iz0)).toFixed(1) + ' mm along, ±' + (iy * 1000).toFixed(0) + ' µm across', bx, by + bh + 16);
      tick_(zpar, 'F′', '#e6ecf3');
      const c1 = 1 / R1, c2 = 1 / R2, efl = 1 / ((n - 1) * (c1 - c2 + (n - 1) * T * c1 * c2 / n)); // thick-lens focal length (1/∞ = 0)
      $('#sg-fn').textContent = 'f/' + (efl / (2 * hb)).toFixed(1);
      $('#sg-lsa').textContent = (zpar - zmar).toFixed(2) + ' mm';
      $('#sg-rms').textContent = (rb * 1000).toFixed(rb < 0.01 ? 2 : 1) + ' µm';
      $('#sg-airy').textContent = (1.22 * lam * efl / (2 * hb) * 1000).toFixed(1) + ' µm';
    };
  });

  // 4. conoscopic figure: a c-cut uniaxial plate between polarizers ───────────
  demo('cs', (d) => {
    const MAT = { q: { no: 1.5443, ne: 1.5534, r: [0.5, 25, 0.1, 6], u: 'mm' }, c: { no: 1.6584, ne: 1.4864, r: [0.005, 0.2, 0.001, 0.04], u: 'mm' } };
    const din = $('#cs-d');
    let mat = segBind('cs-m', (v) => { mat = v; const M = MAT[v]; din.min = M.r[0]; din.max = M.r[1]; din.step = M.r[2]; din.value = M.r[3]; thick = M.r[3]; $('#cs-do').textContent = fmtT(thick); redraw(d); });
    const fmtT = (v) => v < 0.1 ? (v * 1000).toFixed(0) + ' µm' : v.toFixed(v < 1 ? 2 : 1) + ' mm';
    let thick = sliderBind('cs-d', fmtT, (v) => { thick = v; redraw(d); });
    let pz = segBind('cs-p', (v) => { pz = v; redraw(d); }), light = segBind('cs-l', (v) => { light = v; redraw(d); }), na = sliderBind('cs-n', (v) => v.toFixed(2), (v) => { na = v; redraw(d); });
    const off = document.createElement('canvas'), N = 240; off.width = off.height = N; const og = off.getContext('2d'), img = og.createImageData(N, N);
    const G = spectral(546);
    return () => {
      const { g, w, h } = cfit(d.cv), { no, ne } = MAT[mat], dnm = thick * 1e6, px = img.data;
      const gam = (s) => dnm * ((no / ne) * Math.sqrt(ne * ne - s * s) - Math.sqrt(no * no - s * s)); // path difference e − o, nm
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const x = (i + 0.5) / N * 2 - 1, y = (j + 0.5) / N * 2 - 1, r = Math.hypot(x, y), k = 4 * (j * N + i);
        if (r > 1) { px[k + 3] = 0; continue; }
        const G_ = gam(na * r), phi = Math.atan2(y, x), s2 = Math.sin(2 * phi) ** 2; // polarizer along x
        let R = 0, Gr = 0, B = 0;
        const T = (l) => { const sd = Math.sin(Math.PI * G_ / l) ** 2; return pz === 'x' ? s2 * sd : pz === 'par' ? 1 - s2 * sd : sd; };
        if (light === 'w') { for (let q = 0; q < WL.length; q++) { const t = T(WL[q]), c = WRGB[q]; R += t * c[0]; Gr += t * c[1]; B += t * c[2]; } }
        else { const t = T(546); R = t * G[0]; Gr = t * G[1]; B = t * G[2]; }
        px[k] = enc(R); px[k + 1] = enc(Gr); px[k + 2] = enc(B); px[k + 3] = 255;
      }
      og.putImageData(img, 0, 0);
      const D_ = Math.min(w, h) - 56, x0 = (w - D_) / 2, y0 = (h - D_) / 2 + 4;
      g.imageSmoothingEnabled = true; g.drawImage(off, x0, y0, D_, D_);
      g.strokeStyle = 'rgba(230,236,243,.25)'; g.lineWidth = 1; g.beginPath(); g.arc(x0 + D_ / 2, y0 + D_ / 2, D_ / 2, 0, 7); g.stroke();
      // polarizer and analyzer directions
      const arrow = (cx, cy, ang, t, c) => { g.strokeStyle = c; g.fillStyle = c; g.lineWidth = 1.6; const dx = Math.cos(ang) * 14, dy = -Math.sin(ang) * 14; g.beginPath(); g.moveTo(cx - dx, cy - dy); g.lineTo(cx + dx, cy + dy); g.stroke(); g.font = '11' + FONT; g.textAlign = 'left'; g.fillText(t, cx + 22, cy + 4); };
      if (pz === 'c') { g.fillStyle = MUTE; g.font = '11' + FONT; g.textAlign = 'left'; g.fillText('circular polarizer and analyzer: no brushes', 14, 20); }
      else { arrow(26, 22, 0, 'polarizer', INK2); arrow(26, 44, pz === 'x' ? Math.PI / 2 : 0, 'analyzer', INK2); }
      g.fillStyle = MUTE; g.font = '11' + FONT; g.textAlign = 'right'; g.fillText('optic axis ⊙ out of the page', w - 14, h - 12);
      g.textAlign = 'left'; g.fillText('NA ' + na.toFixed(2) + ' at the rim', 14, h - 12);
      const dn = ne - no, rim = gam(na) / 550;
      $('#cs-dn').textContent = (dn > 0 ? '+' : '') + dn.toFixed(4); $('#cs-rim').textContent = Math.abs(rim).toFixed(2) + ' waves at 550 nm';
    };
  });

  // 5. photoelasticity: a disk in diametral compression (Frocht's closed form) ───────────
  demo('pe', (d) => {
    const R = 0.025, Cso = 7.8e-11; // disk radius (m); stress-optic coefficient of polycarbonate (1/Pa): fringe value ≈ 7 kN/m at 546 nm
    let P = sliderBind('pe-p', (v) => v.toFixed(0) + ' N', (v) => { P = v; redraw(d); }), alpha = sliderBind('pe-a', (v) => v.toFixed(1) + '°', (v) => { alpha = v; redraw(d); });
    let pol = segBind('pe-c', (v) => { pol = v; $('#pe-al').hidden = v !== 'p'; $('#pe-as').hidden = v !== 'p'; redraw(d); }), light = segBind('pe-l', (v) => { light = v; redraw(d); });
    const off = document.createElement('canvas'), N = 260; off.width = off.height = N; const og = off.getContext('2d'), img = og.createImageData(N, N);
    const Na = spectral(589);
    function stress(x, y) { // bracketed terms of σx, σy, τxy per unit 2P/(π t); load along y at (0, ±R)
      const a = R - y, b = R + y, r1 = x * x + a * a, r2 = x * x + b * b, r14 = r1 * r1, r24 = r2 * r2;
      return [-(a * x * x / r14 + b * x * x / r24 - 1 / (2 * R)), -(a * a * a / r14 + b * b * b / r24 - 1 / (2 * R)), a * a * x / r14 - b * b * x / r24];
    }
    return () => {
      const { g, w, h } = cfit(d.cv), px = img.data, K = 2 * P / Math.PI * Cso * 1e9, al = alpha * D; // Γ (nm) = C (2P/π) × bracket
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N * 2 - 1) * R, y = (1 - (j + 0.5) / N * 2) * R, k = 4 * (j * N + i);
        if (x * x + y * y > R * R) { px[k + 3] = 0; continue; }
        const [sx, sy, txy] = stress(x, y), G_ = K * Math.hypot(sx - sy, 2 * txy), phi = 0.5 * Math.atan2(2 * txy, sx - sy);
        const iso = pol === 'p' ? Math.sin(2 * (phi - al)) ** 2 : 1;
        let r = 0, gg = 0, b = 0;
        if (light === 'w') { for (let q = 0; q < WL.length; q++) { const t = iso * Math.sin(Math.PI * G_ / WL[q]) ** 2, c = WRGB[q]; r += t * c[0]; gg += t * c[1]; b += t * c[2]; } }
        else { const t = iso * Math.sin(Math.PI * G_ / 589) ** 2; r = t * Na[0]; gg = t * Na[1]; b = t * Na[2]; }
        px[k] = enc(r); px[k + 1] = enc(gg); px[k + 2] = enc(b); px[k + 3] = 255;
      }
      og.putImageData(img, 0, 0);
      const D_ = Math.min(w, h) - 80, x0 = (w - D_) / 2, y0 = (h - D_) / 2;
      g.imageSmoothingEnabled = true; g.drawImage(off, x0, y0, D_, D_);
      g.strokeStyle = 'rgba(230,236,243,.35)'; g.lineWidth = 1.2; g.beginPath(); g.arc(x0 + D_ / 2, y0 + D_ / 2, D_ / 2, 0, 7); g.stroke();
      // the jaws and the load
      const cx = x0 + D_ / 2;
      g.fillStyle = 'rgba(160,175,195,.35)'; g.fillRect(cx - 46, y0 - 16, 92, 14); g.fillRect(cx - 46, y0 + D_ + 2, 92, 14);
      g.strokeStyle = INK2; g.fillStyle = INK2; g.lineWidth = 1.6;
      const arr = (yA, yB) => { g.beginPath(); g.moveTo(cx, yA); g.lineTo(cx, yB); g.stroke(); g.beginPath(); g.moveTo(cx, yB); g.lineTo(cx - 5, yB - Math.sign(yB - yA) * 8); g.lineTo(cx + 5, yB - Math.sign(yB - yA) * 8); g.fill(); };
      if (y0 > 34) { arr(y0 - 38, y0 - 18); arr(y0 + D_ + 38, y0 + D_ + 18); }
      g.font = '12' + FONT; g.textAlign = 'left'; g.fillText('P = ' + P.toFixed(0) + ' N', cx + 12, Math.max(14, y0 - 22));
      g.fillStyle = MUTE; g.font = '11' + FONT; g.fillText('Ø 50 mm polycarbonate', 14, h - 12);
      g.textAlign = 'right'; g.fillText(pol === 'p' ? 'plane polariscope, crossed' : 'circular polariscope, dark field', w - 14, h - 12);
      const c0 = stress(0, 0), G0 = K * Math.hypot(c0[0] - c0[1], 2 * c0[2]);
      $('#pe-n0').textContent = (G0 / 550).toFixed(2) + ' at 550 nm';
      $('#pe-ds').textContent = (8 * P / (Math.PI * 0.05 * 0.006) / 1e6).toFixed(2) + ' MPa (6 mm thick)';
    };
  });


  // 5. diffraction: the PSF of an annular pupil with defocus, by the Hankel transform ───────────
  demo('df', (d) => {
    let eps = sliderBind('df-e', (v) => v.toFixed(2), (v) => { eps = v; redraw(d); }), w20 = sliderBind('df-w', (v) => (v > 0 ? '+' : '') + v.toFixed(2) + ' λ', (v) => { w20 = v; redraw(d); });
    let scale = segBind('df-s', (v) => { scale = v; redraw(d); });
    function J0(x) { // Abramowitz & Stegun 9.4.1 and 9.4.3, |error| < 5e-8
      x = Math.abs(x);
      if (x <= 3) { const t = (x / 3) ** 2; return 1 + t * (-2.2499997 + t * (1.2656208 + t * (-0.3163866 + t * (0.0444479 + t * (-0.0039444 + t * 0.0002100))))); }
      const t = 3 / x, f = 0.79788456 + t * (-0.00000077 + t * (-0.00552740 + t * (-0.00009512 + t * (0.00137237 + t * (-0.00072805 + t * 0.00014476))))),
        th = x - 0.78539816 + t * (-0.04166397 + t * (-0.00003954 + t * (0.00262573 + t * (-0.00054125 + t * (-0.00029333 + t * 0.00013558)))));
      return f * Math.cos(th) / Math.sqrt(x);
    }
    const NX = 400, XMAX = 5; // radius in units of λN
    const off = document.createElement('canvas'), N = 220; off.width = off.height = N; const og = off.getContext('2d'), img = og.createImageData(N, N);
    const ramp = [[10, 15, 22], [46, 111, 216], [34, 173, 156], [191, 210, 71], [242, 205, 67], [255, 255, 255]];
    const cmap = (t) => { t = Math.max(0, Math.min(1, t)) * (ramp.length - 1); const i = Math.min(ramp.length - 2, Math.floor(t)), f = t - i, a = ramp[i], b = ramp[i + 1]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; };
    function profile(e, w) { // I(x), normalized so a clear, perfect pupil peaks at 1; Simpson over ρ in [e, 1]
      const M = 240, h = (1 - e) / M, I = new Float64Array(NX + 1);
      const rho = [], wt = [], cph = [], sph = [];
      for (let j = 0; j <= M; j++) { const r = e + j * h, ph = 2 * Math.PI * w * r * r; rho.push(r); wt.push((j === 0 || j === M ? 1 : j % 2 ? 4 : 2) * h / 3 * r); cph.push(Math.cos(ph)); sph.push(Math.sin(ph)); }
      for (let i = 0; i <= NX; i++) {
        const v = Math.PI * XMAX * i / NX; let re = 0, im = 0;
        for (let j = 0; j <= M; j++) { const b = J0(v * rho[j]) * wt[j]; re += b * cph[j]; im += b * sph[j]; }
        I[i] = 4 * (re * re + im * im);
      }
      return I;
    }
    const perfect = profile(0, 0);
    return () => {
      const { g, w, h } = cfit(d.cv), I = profile(eps, w20), ref = profile(eps, 0), at = (x) => { const u = Math.min(NX, x / XMAX * NX), i = Math.floor(u), f = u - i; return i >= NX ? I[NX] : I[i] * (1 - f) + I[i + 1] * f; };
      const peak = Math.max(...I), small = w < 560;
      // the image of a point
      const px = img.data, show = (v) => scale === 'log' ? Math.max(0, 1 + Math.log10(Math.max(v, 1e-12)) / 3) : Math.sqrt(v); // log: three decades
      const half = 3.2; // ±3.2 λN across the picture
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const x = ((i + 0.5) / N * 2 - 1) * half, y = ((j + 0.5) / N * 2 - 1) * half, k = 4 * (j * N + i), c = cmap(show(at(Math.hypot(x, y)) / peak));
        px[k] = c[0]; px[k + 1] = c[1]; px[k + 2] = c[2]; px[k + 3] = 255;
      }
      og.putImageData(img, 0, 0);
      const S = small ? Math.min(w - 24, h * 0.5) : Math.min(w * 0.46, h - 56), ix = small ? (w - S) / 2 : 20, iy = small ? 16 : (h - S) / 2;
      g.imageSmoothingEnabled = true; g.drawImage(off, ix, iy, S, S);
      g.strokeStyle = 'rgba(230,236,243,.15)'; g.strokeRect(ix, iy, S, S);
      const airy = 1.22 / (2 * half) * S; g.strokeStyle = 'rgba(230,236,243,.45)'; g.setLineDash([3, 4]); g.beginPath(); g.arc(ix + S / 2, iy + S / 2, airy, 0, 7); g.stroke(); g.setLineDash([]);
      g.fillStyle = MUTE; g.font = '11' + FONT; g.textAlign = 'left'; g.fillText('dashed: 1.22 λN, the clear pupil’s first dark ring', ix, iy + S + 16);
      // the pupil, inset
      const pr = 22, pcx = ix + S - pr - 10, pcy = iy + pr + 10;
      g.fillStyle = 'rgba(9,13,19,.75)'; g.beginPath(); g.arc(pcx, pcy, pr + 6, 0, 7); g.fill();
      g.fillStyle = '#5b9cf5'; g.beginPath(); g.arc(pcx, pcy, pr, 0, 7); g.fill();
      if (eps > 0) { g.fillStyle = '#0a0f16'; g.beginPath(); g.arc(pcx, pcy, pr * eps, 0, 7); g.fill(); }
      g.fillStyle = MUTE; g.textAlign = 'center'; g.fillText('pupil', pcx, pcy + pr + 18);
      // the radial profile
      const gx = small ? 50 : ix + S + 62, gy = small ? iy + S + 46 : 64, gw = w - gx - 22, gh = (small ? h - gy : h - 64) - 52;
      const xs = [], yP = [], yR = [], yI = [];
      for (let i = 0; i <= NX; i++) { xs.push(XMAX * i / NX); yP.push(perfect[i]); yR.push(ref[i]); yI.push(I[i]); }
      const lg = scale === 'log', tr = (v) => lg ? Math.max(-4, Math.log10(Math.max(v, 1e-12))) : v;
      const { X, Y } = frame(g, gx, gy, gw, gh, [0, XMAX], lg ? [-4, 0] : [0, 1], { xt: [0, 1, 2, 3, 4, 5], yt: lg ? [-4, -3, -2, -1, 0] : [0, 0.25, 0.5, 0.75, 1], yf: lg ? (v) => '1e' + v : null, xl: 'Radius (λ × f-number)', yl: 'Intensity' });
      curve(g, xs, yP.map(tr), X, Y, 'rgba(230,236,243,.45)', 1.4, [4, 4]);
      if (eps > 0 && w20 !== 0) curve(g, xs, yR.map(tr), X, Y, CS, 1.4, [2, 3]);
      curve(g, xs, yI.map(tr), X, Y, '#f2cd43', 2.4);
      legend(g, gx, gy - 22, [['#f2cd43', 'this pupil'], ['rgba(230,236,243,.6)', 'clear, perfect', [4, 4]]].concat(eps > 0 && w20 !== 0 ? [[CS, 'no defocus', [2, 3]]] : []));
      // numbers
      let ee = 0; for (let i = 1; i <= NX; i++) { const v0 = Math.PI * XMAX * (i - 1) / NX, v1 = Math.PI * XMAX * i / NX, a = 0.5 * (I[i - 1] * v0 + I[i] * v1) * (v1 - v0); if (XMAX * i / NX <= 1.22) ee += a; }
      const total = 2 * (1 - eps * eps); // Parseval: ∫ I v dv over all v
      let z1 = null; for (let i = 2; i < NX; i++) if (I[i] < I[i - 1] && I[i] <= I[i + 1]) { z1 = XMAX * i / NX; break; }
      $('#df-st').textContent = (I[0] / ref[0]).toFixed(3); $('#df-ee').textContent = (100 * ee / total).toFixed(1) + ' %';
      $('#df-z1').textContent = z1 ? z1.toFixed(2) + ' λN' : '—'; $('#df-pk').textContent = (100 * I[0]).toFixed(1) + ' %';
    };
  });

  // 7. Lyot filter: quartz plates doubling in thickness between parallel polarizers ───────────
  demo('ly', (d) => {
    const DN = 0.0091; // quartz birefringence near 550 nm, taken as constant
    let n = sliderBind('ly-n', (v) => String(v), (v) => { n = v; redraw(d); }), t0 = sliderBind('ly-d', (v) => v.toFixed(3) + ' mm', (v) => { t0 = v; redraw(d); });
    return () => {
      const { g, w, h } = cfit(d.cv), G0 = DN * t0 * 1e6; // retardance of the thinnest plate, nm
      const T = (l) => { let t = 1; for (let k = 0; k < n; k++) t *= Math.cos(Math.PI * G0 * (1 << k) / l) ** 2; return t; };
      const xs = [], ys = []; for (let l = 400; l <= 700; l += 0.05) { xs.push(l); ys.push(T(l)); }
      // the stack, across the top
      const sy = 22, sh = Math.min(70, h * 0.17), plates = [], total = (1 << n) - 1, sx0 = 40, sw = w - 130, unit = Math.min(26, (sw - (n + 1) * 26) / Math.max(1, total));
      let x = sx0; const pol = (xx) => { g.fillStyle = 'rgba(200,212,228,.18)'; g.fillRect(xx, sy, 6, sh); g.strokeStyle = 'rgba(200,212,228,.7)'; g.strokeRect(xx, sy, 6, sh); g.beginPath(); g.moveTo(xx + 3, sy + 6); g.lineTo(xx + 3, sy + sh - 6); g.stroke(); };
      for (let k = 0; k < n; k++) { pol(x); x += 14; const pw = Math.max(3, unit * (1 << k)); g.fillStyle = 'rgba(46,111,216,.25)'; g.fillRect(x, sy, pw, sh); g.strokeStyle = 'rgba(120,170,240,.7)'; g.strokeRect(x, sy, pw, sh); plates.push([x, pw]); x += pw + 12; }
      pol(x);
      g.fillStyle = MUTE; g.font = '11' + FONT; g.textAlign = 'left'; g.fillText('polarizers ∥, plate axes at 45°, each plate twice the last', sx0, sy + sh + 16);
      // transmission
      const gx = 54, gy = sy + sh + 52, gw = w - gx - 22, gh = h - gy - 66;
      const { X, Y } = frame(g, gx, gy, gw, gh, [400, 700], [0, 1], { xt: [400, 450, 500, 550, 600, 650, 700], yt: [0, 0.25, 0.5, 0.75, 1], yl: 'Transmission' });
      for (let l = 400; l < 700; l += 1) { const t = T(l + 0.5); g.fillStyle = rgbCss(spectral(l + 0.5), 0.25 + 0.75 * t); g.globalAlpha = 0.15 + 0.85 * t; g.fillRect(X(l), Y(t), X(l + 1) - X(l) + 0.6, Y(0) - Y(t)); }
      g.globalAlpha = 1;
      for (let l = 400; l < 700; l += 1) { g.fillStyle = rgbCss(spectral(l + 0.5), 0.85); g.fillRect(X(l), gy + gh + 22, X(l + 1) - X(l) + 0.5, 8); }
      g.fillStyle = INK2; g.font = '12' + FONT; g.textAlign = 'center'; g.fillText('Wavelength (nm)', gx + gw / 2, gy + gh + 48);
      curve(g, xs, ys, X, Y, '#e6ecf3', 1.3);
      // numbers: the comb, the passband nearest 550 nm, the colour
      const peaks = []; for (let i = 1; i < ys.length - 1; i++) if (ys[i] >= ys[i - 1] && ys[i] > ys[i + 1] && ys[i] > 0.5) peaks.push(i);
      let pk = peaks.reduce((b, i) => (b < 0 || Math.abs(xs[i] - 550) < Math.abs(xs[b] - 550) ? i : b), -1), fw = null;
      if (pk >= 0) { let a = pk, b = pk; while (a > 0 && ys[a] > ys[pk] / 2) a--; while (b < ys.length - 1 && ys[b] > ys[pk] / 2) b++; fw = xs[b] - xs[a]; g.strokeStyle = '#bfd247'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(xs[a]), Y(ys[pk] / 2)); g.lineTo(X(xs[b]), Y(ys[pk] / 2)); g.stroke(); }
      $('#ly-fw').textContent = fw == null ? '—' : fw.toFixed(fw < 1 ? 2 : 1) + ' nm'; $('#ly-nt').textContent = String(peaks.length);
      $('#ly-fsr').textContent = (550 * 550 / G0).toFixed(1) + ' nm'; // set by the thinnest plate; the thickest sets the width
      // the teeth can be narrower than WL's 7.5 nm steps, so the colour uses a dense sum
      const cd = [0, 0, 0], wd = [0, 0, 0]; for (let l = 400; l <= 700; l += 0.25) { const v = lin(cmf(l)), t = T(l); for (let k = 0; k < 3; k++) { cd[k] += t * v[k]; wd[k] += v[k]; } }
      const col = cd.map((v, k) => Math.max(0, v / wd[k])), mx = Math.max(...col) || 1;
      $('#ly-col').innerHTML = '<i style="display:inline-block;width:42px;height:14px;border-radius:4px;vertical-align:-2px;border:1px solid rgba(255,255,255,.15);background:' + rgbCss(col, 0.95 / mx) + '"></i>';
    };
  });


