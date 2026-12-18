(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ───── the bench: light through a polarizer and a waveplate ─────
  // Jones calculus with the engine's conventions: exp[i(kz − ωt)], fast axis gets e^{−iδ/2}, S3 > 0 for (1, −i)/√2.
  const st = { d: 90, th: 45, al: 0, dv: 120, t: 0 }, trail = [];
  const cv = $('#bench'), g = cv.getContext('2d');
  const C = (re, im) => ({ re, im }), cm = (a, b) => C(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re), ca = (a, b) => C(a.re + b.re, a.im + b.im), cs = (a, s) => C(a.re * s, a.im * s);
  function plate(th, d) {
    const c = Math.cos(th), s = Math.sin(th), em = C(Math.cos(d / 2), -Math.sin(d / 2)), ep = C(Math.cos(d / 2), Math.sin(d / 2)), off = cs(ca(em, cs(ep, -1)), c * s);
    return [[ca(cs(em, c * c), cs(ep, s * s)), off], [off, ca(cs(em, s * s), cs(ep, c * c))]];
  }
  const apply = (J, e) => [ca(cm(J[0][0], e[0]), cm(J[0][1], e[1])), ca(cm(J[1][0], e[0]), cm(J[1][1], e[1]))];
  function stokes(e) {
    const s0 = e[0].re ** 2 + e[0].im ** 2 + e[1].re ** 2 + e[1].im ** 2;
    const x = cm(e[0], C(e[1].re, -e[1].im));
    return [(e[0].re ** 2 + e[0].im ** 2 - e[1].re ** 2 - e[1].im ** 2) / s0, 2 * x.re / s0, 2 * x.im / s0];
  }
  const D = Math.PI / 180;
  const delta = () => (st.d === 'v' ? st.dv : st.d) * D;
  function fieldAt(e, phase) { // real field vector of complex amplitude e at phase φ = kz − ωt
    const c = Math.cos(phase), s = Math.sin(phase);
    return [e[0].re * c - e[0].im * s, e[1].re * c - e[1].im * s];
  }
  let W = 0, H = 0, dpr = 1;
  const setText = (s, t) => { const e = $(s); if (e.textContent !== t) e.textContent = t; };
  function fit() { const r = cv.getBoundingClientRect(); dpr = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0); }
  const iriStops = ['#8d97a3', '#e9e6d8', '#f2cd43', '#e7843a', '#c8395f', '#7144b8', '#2e6fd8', '#22ad9c', '#bfd247', '#e7894a'];
  function draw() {
    if (!W) fit();
    g.clearRect(0, 0, W, H);
    const ein = [C(Math.cos(st.al * D), 0), C(Math.sin(st.al * D), 0)], d = delta(), th = st.th * D;
    const eout = apply(plate(th, d), ein), S = stokes(eout), Sin = stokes(ein);
    // layout: beam on the left two-thirds, ellipse and sphere on the right
    const bw = W * 0.66, ax = 16, ay = H * 0.5, z0 = ax + 6, z1 = bw - 10, amp = Math.min(H * 0.24, 70);
    const zp = z0 + (z1 - z0) * 0.22, zw0 = z0 + (z1 - z0) * 0.5, zw1 = zw0 + (z1 - z0) * 0.07;
    // oblique projection: transverse x goes into the page (down-right), y goes up
    const P = (z, ex, ey) => [z + ex * 0.42, ay - ey - ex * 0.30];
    // axis
    g.strokeStyle = 'rgba(230,236,243,.22)'; g.lineWidth = 1; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(z0, ay); g.lineTo(z1, ay); g.stroke(); g.setLineDash([]);
    // elements: a slab drawn as a parallelogram
    const slab = (z, w, fill, stroke) => {
      const r = amp * 1.18, q = [P(z, -r, -r), P(z, r, -r), P(z, r, r), P(z, -r, r)];
      g.fillStyle = fill; g.strokeStyle = stroke; g.lineWidth = 1.2;
      for (const off of w ? [w, 0] : [0]) { g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p[0] + off, p[1]) : g.moveTo(p[0] + off, p[1]))); g.closePath(); g.fill(); g.stroke(); }
      return r;
    };
    // the field: vectors and the tip curve, coloured along z
    const k = 2 * Math.PI / ((z1 - z0) / 3.1), n = 150;
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const z = z0 + (z1 - z0) * i / n;
      let e;
      if (z < zp) e = [C(Math.cos(0.3 + i * 0.02) * 0, 0), C(0, 0)];
      if (z < zp) { // unpolarized light before the polarizer: a slowly wandering direction, drawn faint
        const a = Math.sin(i * 0.37) * 1.9 + Math.cos(i * 0.11) * 1.3; e = [C(Math.cos(a) * 0.75, 0), C(Math.sin(a) * 0.75, 0)];
      } else if (z < zw0) e = ein;
      else if (z < zw1) e = apply(plate(th, d * (z - zw0) / (zw1 - zw0)), ein);
      else e = eout;
      const f = fieldAt(e, k * z - st.t), tip = P(z, f[0] * amp, f[1] * amp), base = P(z, 0, 0);
      const col = z < zp ? 'rgba(230,236,243,.18)' : iriStops[Math.min(iriStops.length - 1, Math.floor((z - zp) / (z1 - zp) * iriStops.length))];
      if (i % 3 === 0) { g.strokeStyle = z < zp ? 'rgba(230,236,243,.12)' : 'rgba(230,236,243,.28)'; g.lineWidth = 1; g.beginPath(); g.moveTo(base[0], base[1]); g.lineTo(tip[0], tip[1]); g.stroke(); }
      if (prev && z >= zp) { g.strokeStyle = col; g.lineWidth = 2.4; g.beginPath(); g.moveTo(prev[0], prev[1]); g.lineTo(tip[0], tip[1]); g.stroke(); }
      prev = z >= zp ? tip : null;
    }
    // polarizer and waveplate drawn over the field
    const r = slab(zp, 0, 'rgba(160,175,195,.10)', 'rgba(200,212,228,.55)');
    g.strokeStyle = 'rgba(230,236,243,.75)'; g.lineWidth = 1.4;
    const pa = st.al * D; { const a = P(zp, -Math.cos(pa) * r * .9, -Math.sin(pa) * r * .9), b = P(zp, Math.cos(pa) * r * .9, Math.sin(pa) * r * .9); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
    slab(zw0, zw1 - zw0, 'rgba(46,111,216,.16)', 'rgba(120,170,240,.6)');
    g.strokeStyle = '#bfd247'; g.lineWidth = 2;
    { const zc = (zw0 + zw1) / 2, a = P(zc, -Math.cos(th) * r * .95, -Math.sin(th) * r * .95), b = P(zc, Math.cos(th) * r * .95, Math.sin(th) * r * .95); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
    g.font = (W < 420 ? 11 : 12) + 'px Plex, system-ui, sans-serif'; g.fillStyle = 'rgba(184,195,210,.85)'; g.textAlign = 'center';
    const ly = H - 8;
    g.textAlign = 'left'; g.fillText('unpolarized', z0, ly);
    g.textAlign = 'right'; g.fillText('polarized', z1, ly);
    g.textAlign = 'center'; g.fillText('polarizer', zp, 14); g.fillText('waveplate', (zw0 + zw1) / 2 + 4, 14);

    // right column: output ellipse (looking into the beam) and the Poincaré sphere
    const cx = bw + (W - bw) / 2, rr = Math.min((W - bw) / 2 - 18, H * 0.15);
    const ey = H * 0.2;
    g.strokeStyle = 'rgba(230,236,243,.18)'; g.lineWidth = 1; g.beginPath(); g.arc(cx, ey, rr, 0, 7); g.stroke();
    g.beginPath(); g.moveTo(cx - rr, ey); g.lineTo(cx + rr, ey); g.moveTo(cx, ey - rr); g.lineTo(cx, ey + rr); g.stroke();
    g.strokeStyle = '#f2cd43'; g.lineWidth = 2.2; g.beginPath();
    for (let i = 0; i <= 90; i++) { const f = fieldAt(eout, -i / 90 * 2 * Math.PI), x = cx - f[0] * rr * 0.92, y = ey - f[1] * rr * 0.92; if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.stroke();
    const fn = fieldAt(eout, -st.t); g.fillStyle = '#f2cd43'; g.beginPath(); g.arc(cx - fn[0] * rr * 0.92, ey - fn[1] * rr * 0.92, 3.6, 0, 7); g.fill();
    g.fillStyle = 'rgba(184,195,210,.85)'; g.fillText('output ellipse', cx, ey + rr + 16);
    // sphere
    const sy = H * 0.66, sr = Math.min(rr * 1.05, H * 0.17), yaw = -0.6, pitch = 0.42;
    const proj = (s) => { const x = s[0] * Math.cos(yaw) - s[1] * Math.sin(yaw), y = s[0] * Math.sin(yaw) + s[1] * Math.cos(yaw), zz = s[2]; const y2 = y * Math.cos(pitch) - zz * Math.sin(pitch), z2 = y * Math.sin(pitch) + zz * Math.cos(pitch); return [cx + x * sr, sy - z2 * sr, y2]; };
    g.strokeStyle = 'rgba(230,236,243,.22)'; g.lineWidth = 1; g.beginPath(); g.arc(cx, sy, sr, 0, 7); g.stroke();
    const ring = (fnr) => { g.beginPath(); for (let i = 0; i <= 72; i++) { const p = proj(fnr(i / 72 * 2 * Math.PI)); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); } g.stroke(); };
    g.strokeStyle = 'rgba(230,236,243,.14)'; ring((a) => [Math.cos(a), Math.sin(a), 0]); ring((a) => [Math.cos(a), 0, Math.sin(a)]);
    // the plate's path from the input state: rotation about the fast axis
    const f = [Math.cos(2 * th), Math.sin(2 * th), 0];
    const rot = (v, a) => { const c = Math.cos(a), s = Math.sin(a), dt = f[0] * v[0] + f[1] * v[1] + f[2] * v[2], cr = [f[1] * v[2] - f[2] * v[1], f[2] * v[0] - f[0] * v[2], f[0] * v[1] - f[1] * v[0]]; return [v[0] * c + cr[0] * s + f[0] * dt * (1 - c), v[1] * c + cr[1] * s + f[1] * dt * (1 - c), v[2] * c + cr[2] * s + f[2] * dt * (1 - c)]; };
    g.strokeStyle = '#bfd247'; g.lineWidth = 2; g.beginPath();
    for (let i = 0; i <= 60; i++) { const p = proj(rot(Sin, -d * i / 60)); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }
    g.stroke();
    const lab = (s, t) => { const p = proj(s); g.fillStyle = 'rgba(184,195,210,.75)'; g.fillText(t, p[0] + (s[0] > 0.5 ? 0 : 0), p[1] + (s[2] > 0.5 ? -6 : s[2] < -0.5 ? 14 : 4)); };
    lab([1.18, 0, 0], 'H'); lab([0, 0, 1.12], 'R'); lab([0, 0, -1.12], 'L'); lab([0, 1.2, 0], '45°');
    if (trail.length > 1) { // the output states visited during a sweep, newest brightest; dimmer on the far side
      for (let i = 1; i < trail.length; i++) {
        const a = proj(trail[i - 1]), b = proj(trail[i]), age = i / trail.length, back = a[2] + b[2] > 0;
        g.strokeStyle = back ? 'rgba(242,205,67,' + (0.12 + 0.2 * age).toFixed(3) + ')' : 'rgba(242,205,67,' + (0.4 + 0.55 * age).toFixed(3) + ')';
        g.lineWidth = back ? 1 : 1.8; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      }
    }
    const pin = proj(Sin), po = proj(S);
    g.strokeStyle = '#e6ecf3'; g.lineWidth = 1.6; g.beginPath(); g.arc(pin[0], pin[1], 4.5, 0, 7); g.stroke();
    g.fillStyle = '#f2cd43'; g.beginPath(); g.arc(po[0], po[1], 5, 0, 7); g.fill();
    g.fillStyle = 'rgba(184,195,210,.85)'; g.fillText('Poincaré sphere', cx, H - 8);

    // readout
    const az = 0.5 * Math.atan2(S[1], S[0]) / D, el = 0.5 * Math.asin(Math.max(-1, Math.min(1, S[2]))) / D;
    setText('#ro-a', Math.abs(el) > 44.9 ? '—' : az.toFixed(1) + '°'); setText('#ro-e', el.toFixed(1) + '°');
    setText('#ro-s', el > 44.9 ? 'Right-circular' : el < -44.9 ? 'Left-circular' : Math.abs(el) < 0.1 ? 'Linear' : (el > 0 ? 'Right' : 'Left') + ' elliptical');
    return S;
  }
  // sweep: turn the polarizer, the fast axis or both, and trace the output on the sphere
  const sw = { on: false, what: 'al' }, swBtn = $('#sw');
  const setAngle = (key, v) => { st[key] = v; $('#' + key).value = v; $('#' + key + 'o').textContent = v.toFixed(1) + '°'; };
  function setSweep(on) {
    sw.on = on; swBtn.setAttribute('aria-pressed', on ? 'true' : 'false'); $('#demo-wp .ro').setAttribute('aria-live', on ? 'off' : 'polite'); swBtn.querySelector('span').textContent = on ? 'Stop' : 'Sweep';
    if (on) trail.length = 0;
    schedule();
  }
  function advance(dt) { // 30°/s; with both, the fast axis turns at 0.382 of that so the pair never repeats and the trail covers the sphere
    const r = 30 * dt;
    if (sw.what !== 'th') setAngle('al', (st.al + r) % 180);
    if (sw.what !== 'al') setAngle('th', (st.th + (sw.what === 'both' ? r * 0.382 : r)) % 180);
  }
  swBtn.addEventListener('click', () => setSweep(!sw.on));
  document.querySelectorAll('#swWhat button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#swWhat button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
    sw.what = b.dataset.w; trail.length = 0;
    if (!sw.on) setSweep(true);
  }));
  let visible = true, raf = 0, last = 0;
  function tick(ts) {
    raf = 0;
    const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0; last = ts;
    if (!reduce) st.t += 3 * (dt || 1 / 60);
    if (sw.on) advance(dt);
    const S = draw();
    if (sw.on) { trail.push(S); if (trail.length > 900) trail.shift(); }
    schedule();
  }
  function schedule() { if (visible && (!reduce || sw.on)) { if (!raf) raf = requestAnimationFrame(tick); } else last = 0; }
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; schedule(); }).observe(cv);
  new ResizeObserver(() => { fit(); draw(); }).observe(cv);
  document.querySelectorAll('#wp-plate button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#wp-plate button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
    st.d = b.dataset.d === 'v' ? 'v' : +b.dataset.d; const v = st.d === 'v'; $('#del').hidden = !v; $('#des').hidden = !v; trail.length = 0; draw();
  }));
  const bind = (id, key, fmt) => { const i = $('#' + id), o = $('#' + id + 'o'); i.addEventListener('input', () => {
    // dragging the angle being swept takes it over; anything else keeps the sweep going with a fresh trail
    if (sw.on && (sw.what === key || (sw.what === 'both' && (key === 'al' || key === 'th')))) setSweep(false);
    trail.length = 0; st[key] = +i.value; o.textContent = fmt(+i.value); draw();
  }); };
  bind('th', 'th', (v) => v.toFixed(1) + '°'); bind('al', 'al', (v) => v.toFixed(1) + '°'); bind('de', 'dv', (v) => v + '°');
  fit(); draw(); schedule();

