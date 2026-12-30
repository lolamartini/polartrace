  // the carousel: native scroll-snap does the swiping; arrows, dots, keys, and mouse drag drive it too
  const track = $('#track'), slides = [...track.querySelectorAll('.slide')], dots = [...document.querySelectorAll('.dots button')];
  let cur = 0;
  const goTo = (i) => { i = Math.max(0, Math.min(slides.length - 1, i)); const s = slides[i]; track.scrollTo({ left: s.offsetLeft - (track.clientWidth - s.clientWidth) / 2, behavior: reduce ? 'auto' : 'smooth' }); };
  function setCur(i) {
    cur = i; slides.forEach((s, k) => { s.classList.toggle('on', k === i); s.setAttribute('aria-hidden', k === i ? 'false' : 'true'); s.inert = k !== i; });
    dots.forEach((b, k) => b.setAttribute('aria-current', k === i ? 'true' : 'false'));
    $('#dprev').disabled = i === 0; $('#dnext').disabled = i === slides.length - 1;
    fitDots();
  }
  // the demo bar stays on one line whatever the fonts measure on this machine: try it roomy, then snug
  // (tighter spacing), then tight (only the current demo keeps its label)
  const dotBar = document.querySelector('.dots');
  function fitDots() {
    if (!dotBar) return;
    const lines = () => { const c = dots.map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; }); return Math.max(...c) - Math.min(...c) > 8; };
    dotBar.classList.remove('snug', 'tight');
    if (dotBar.offsetParent === null) return; // hidden (phones show dots only): nothing to fit
    if (lines()) { dotBar.classList.add('snug'); if (lines()) dotBar.classList.add('tight'); }
  }
  new ResizeObserver(() => fitDots()).observe(dotBar.parentElement);
  if (document.fonts) document.fonts.ready.then(fitDots);
  const nearest = () => { const c = track.scrollLeft + track.clientWidth / 2; let best = 0, bd = 1e9; slides.forEach((s, k) => { const dd = Math.abs(s.offsetLeft + s.clientWidth / 2 - c); if (dd < bd) { bd = dd; best = k; } }); return best; };
  let full = false, hold = 0; // hold: ignore the scroll events a change of layout makes
  const now = () => performance.now();
  track.addEventListener('scroll', () => { if (now() < hold) return; const i = nearest(); if (i !== cur) setCur(i); }, { passive: true });
  const jump = (k) => { const sb = track.style.scrollBehavior; track.style.scrollBehavior = 'auto'; const s = slides[k]; track.scrollLeft = s.offsetLeft - (track.clientWidth - s.clientWidth) / 2; track.style.scrollBehavior = sb; setCur(k); };
  $('#dprev').addEventListener('click', () => goTo(cur - 1)); $('#dnext').addEventListener('click', () => goTo(cur + 1));
  dots.forEach((b) => b.addEventListener('click', () => goTo(+b.dataset.i)));
  track.addEventListener('keydown', (e) => { if (e.target !== track) return; if (e.key === 'ArrowRight') { e.preventDefault(); goTo(cur + 1); } if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(cur - 1); } });
  track.addEventListener('click', (e) => { // neighbors are inert, so a click on one lands on the track: bring that one in
    if (e.target !== track) return;
    const k = slides.findIndex((s) => { const r = s.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right; });
    if (k >= 0 && k !== cur) goTo(k);
  });
  { // drag with a mouse (touch and trackpads scroll natively)
    let x0 = 0, s0 = 0, drag = false, moved = false;
    track.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('input,button,select,a,.ctl')) return; x0 = e.clientX; s0 = track.scrollLeft; drag = true; moved = false; });
    addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - x0; if (!moved && Math.abs(dx) > 5) { moved = true; track.classList.add('drag'); } if (moved) track.scrollLeft = s0 - dx; });
    addEventListener('pointerup', (e) => { if (!drag) return; drag = false; if (!moved) return; track.classList.remove('drag'); const dx = e.clientX - x0; const i = nearest(); goTo(Math.abs(dx) > 60 && i === cur ? cur + (dx < 0 ? 1 : -1) : i); track.addEventListener('click', (ev) => ev.stopPropagation(), { capture: true, once: true }); });
  }
  setCur(0);
  // full screen: the whole carousel, so its bar, arrows, keys, and swipes still move between demos.
  // The browser's own full screen where it has one for elements, else the carousel fills the window.
  const car = $('#demos'), fsBtns = [...document.querySelectorAll('.slide .fs')];
  const refresh = () => dispatchEvent(new Event('resize'));
  const mark = (on) => fsBtns.forEach((b) => { b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen'); });
  function relayout() { hold = now() + 500; const k = cur; jump(k); requestAnimationFrame(() => { jump(k); refresh(); }); }
  function leave() {
    if (!full) return;
    full = false; car.classList.remove('full'); document.body.classList.remove('fs-lock'); mark(false);
    relayout(); fsBtns[cur].focus({ preventScroll: true });
  }
  function enter() {
    full = true; car.classList.add('full'); document.body.classList.add('fs-lock'); mark(true);
    if (car.requestFullscreen && document.fullscreenEnabled) car.requestFullscreen().catch(() => {});
    relayout(); fsBtns[cur].focus({ preventScroll: true });
  }
  fsBtns.forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!full) enter();
    else if (document.fullscreenElement) document.exitFullscreen().catch(leave);
    else leave();
  }));
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) leave(); else relayout(); });
  addEventListener('keydown', (e) => {
    if (!full) return;
    if (e.key === 'Escape' && !document.fullscreenElement) { leave(); return; }
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.target.closest('input,select,textarea') && e.target !== track) { e.preventDefault(); goTo(cur + (e.key === 'ArrowRight' ? 1 : -1)); }
  });
  // draw each demo when it first comes near the screen, and again on resize
  const io = new IntersectionObserver((es) => es.forEach((e) => { const dm = demos.find((x) => x.cv === e.target); if (e.isIntersecting && !dm.shown) { dm.shown = true; dm.dirty = false; dm.draw(); } }), { rootMargin: '200px' });
  demos.forEach((dm) => io.observe(dm.cv));
  let rz = 0; addEventListener('resize', () => { hold = now() + 400; clearTimeout(rz); rz = setTimeout(() => { demos.forEach((dm) => { if (dm.shown) dm.draw(); }); if (slides[cur]) jump(cur); }, 120); });
  // the rail: light up the section in view, and keep it in step while jumping
  { const links = [...document.querySelectorAll('.rail a')], secs = links.map((a) => document.getElementById(a.dataset.sec)).filter(Boolean);
    const mark = (id) => links.forEach((a) => a.setAttribute('aria-current', String(a.dataset.sec === id)));
    const pick = () => { const y = innerHeight * 0.4; let id = secs[0].id; secs.forEach((s) => { if (s.getBoundingClientRect().top <= y) id = s.id; }); mark(id); };
    let raf = 0; addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; pick(); }); }, { passive: true });
    pick(); }


  // ───── the background: faint rays drifting across the page, bent by faint lenses (and by the pointer) ─────
  (() => {
    const cv = document.getElementById('bgfx'); if (!cv || reduce) { if (cv) cv.remove(); return; }
    const g = cv.getContext('2d'), PAL = ['#f2cd43', '#e7843a', '#c8395f', '#7144b8', '#2e6fd8', '#22ad9c', '#bfd247'];
    let W = 0, H = 0, dpr = 1, rays = [], lenses = [], mx = -1e4, my = -1e4, last = 0, acc = 0, raf = 0, on = true;
    function size() {
      dpr = Math.min(1.5, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      // three lenses across the width: converging, diverging, converging (focal lengths in px)
      lenses = [[0.24, 0.55, 0.42 * W, 1], [0.55, 0.45, -0.55 * W, -1], [0.83, 0.5, 0.34 * W, 1]].map(([fx, fy, f, s]) => ({ x: fx * W, y: fy * H, f, s, h: Math.min(H * 0.42, 360) }));
    }
    const spawn = (x) => {
      const y = H * (0.12 + 0.76 * Math.random());
      return { x: x ?? -40, y, a: (Math.random() - 0.5) * 0.08, v: 34 + 30 * Math.random(), c: PAL[(Math.random() * PAL.length) | 0], tr: [], l: 0 };
    };
    function init() { size(); rays = []; for (let i = 0; i < 16; i++) rays.push(spawn(Math.random() * W)); }
    function step(dt) {
      for (const r of rays) {
        const x0 = r.x, dx = Math.cos(r.a) * r.v * dt;
        r.x += dx; r.y += Math.sin(r.a) * r.v * dt;
        for (const L of lenses) if (x0 < L.x && r.x >= L.x && Math.abs(r.y - L.y) < L.h) { r.a -= (r.y - L.y) / L.f; r.l = 1; } // a thin lens: deflection −y/f
        const ex = r.x - mx, ey = r.y - my, d2 = ex * ex + ey * ey;
        if (d2 < 160 * 160) r.a -= Math.sign(Math.cos(r.a)) * ey / 9000 * dt * 60 * (1 - Math.sqrt(d2) / 160); // the pointer is a weak lens
        r.a = Math.max(-0.9, Math.min(0.9, r.a)); r.l = Math.max(0, r.l - dt * 1.5);
        r.tr.push(r.x, r.y); if (r.tr.length > 140) r.tr.splice(0, 2);
        if (r.x > W + 60 || r.y < -60 || r.y > H + 60) Object.assign(r, spawn());
      }
    }
    function draw() {
      g.clearRect(0, 0, W, H);
      g.lineWidth = 1;
      for (const L of lenses) { // the lenses themselves, barely there
        g.strokeStyle = 'rgba(138,184,255,.045)'; g.beginPath();
        const b = L.s > 0 ? 14 : -10, w0 = L.s > 0 ? 2 : 12;
        g.moveTo(L.x - w0, L.y - L.h); g.quadraticCurveTo(L.x - w0 - b, L.y, L.x - w0, L.y + L.h);
        g.lineTo(L.x + w0, L.y + L.h); g.quadraticCurveTo(L.x + w0 + b, L.y, L.x + w0, L.y - L.h); g.closePath(); g.stroke();
      }
      for (const r of rays) {
        const t = r.tr, n = t.length / 2; if (n < 2) continue;
        for (let i = 1; i < n; i++) {
          g.strokeStyle = r.c; g.globalAlpha = 0.16 * (i / n) ** 1.6 + 0.0;
          g.beginPath(); g.moveTo(t[2 * i - 2], t[2 * i - 1]); g.lineTo(t[2 * i], t[2 * i + 1]); g.stroke();
        }
        g.globalAlpha = 0.35 + 0.4 * r.l; g.fillStyle = r.c; g.beginPath(); g.arc(r.x, r.y, 1.4 + r.l, 0, 7); g.fill();
      }
      g.globalAlpha = 1;
    }
    function tick(ts) {
      raf = 0; const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0; last = ts; acc += dt;
      if (acc >= 1 / 30) { step(acc); draw(); acc = 0; } // 30 frames a second is plenty
      if (on) raf = requestAnimationFrame(tick);
    }
    const run = (v) => { on = v; if (v && !raf) { last = 0; raf = requestAnimationFrame(tick); } };
    init();
    addEventListener('resize', () => { const r = rays; size(); rays = r; });
    addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { mx = e.clientX; my = e.clientY; } }, { passive: true });
    document.addEventListener('pointerleave', () => { mx = my = -1e4; });
    document.addEventListener('visibilitychange', () => run(!document.hidden && !document.body.classList.contains('pg-open')));
    new MutationObserver(() => run(!document.hidden && !document.body.classList.contains('pg-open') && !document.fullscreenElement)).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    run(true);
  })();
  { const pr = document.querySelector('.prog'); let q = 0; addEventListener('scroll', () => { if (!q) q = requestAnimationFrame(() => { q = 0; const h = document.documentElement.scrollHeight - innerHeight; pr.style.setProperty('--p', h > 0 ? (scrollY / h).toFixed(4) : 0); }); }, { passive: true }); }
  { const w = document.querySelector('.wins'); if (w) new IntersectionObserver((es, o) => es.forEach((e) => { if (e.isIntersecting) { w.classList.add('in'); o.disconnect(); } }), { threshold: 0.35 }).observe(w); }
  // ───── playground: the real app, in this page ─────
  const EX = [['', 'Coated doublet (or where you left off)'], ['Cooke triplet, three fields', 'Cooke triplet'], ['Wollaston prism', 'Wollaston prism'], ['Fresnel rhomb: circular from two TIRs', 'Fresnel rhomb'], ['Maltese cross: fast uncoated condenser', 'Maltese cross'],
    ['Conoscopic figure: liquid-crystal C-plate', 'Conoscopic figure'], ['MacNeille polarizing beamsplitter cube', 'MacNeille cube'], ['Grating spectrometer (600 lines/mm, RCWA)', 'Grating spectrometer'], ['Stray light: scatter from a dusty doublet', 'Stray light'], ['LED spotlight: freeform lens for a uniform disk (inverse design)', 'LED spotlight'], ['Telephoto zoom: three configurations', 'Telephoto zoom'], ['Coating designer: broadband AR at 0–30°', 'Coating designer'], ['view:meas', 'Measured Mueller data'], ['view:synth', 'Retarder solver and tolerancing']];
  let pg = null;
  function src(ex, tab, view) {
    const q = [];
    if (ex) q.push('example=' + encodeURIComponent(ex));
    if (tab) q.push('tab=' + tab);
    if (view) q.push('view=' + view);
    return 'app.html' + (/[?&]preview(=1)?(&|$)/.test(location.search) ? '?preview' : '') + (q.length ? '#' + q.join('&') : '');   // ?preview on this page: the workbench shows “Preview”, not its version
  }
  // a hover or focus on any button that opens the playground starts fetching it, so it opens almost at once
  { let pf = false; const warm = (e) => { if (pf || !(e.target.closest && e.target.closest('[data-open], a[href="#playground-open"]'))) return; pf = true; const l = document.createElement('link'); l.rel = 'prefetch'; l.href = 'app.html'; document.head.append(l); };
    document.addEventListener('pointerover', warm, { passive: true }); document.addEventListener('focusin', warm); }
  function openPlayground(ex, tab, view) {
    if (full) { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); leave(); } // the playground opens over the page, not behind the full-screen demos
    try { if (!localStorage.getItem('polartrace.theme')) localStorage.setItem('polartrace.theme', 'dark'); } catch (e) { /* storage unavailable */ }
    const label = ex || (view === 'synth' ? 'Retarder solver' : view === 'meas' ? 'Measured Mueller data' : view === 'lc' ? 'Liquid-crystal cell' : tab === 'spec' ? 'Specs' : tab === 'env' ? 'Thermal & laser' : tab === 'board' ? 'Board' : 'Workbench');
    if (!pg) {
      pg = document.createElement('div'); pg.className = 'pg'; pg.setAttribute('role', 'dialog'); pg.setAttribute('aria-label', 'Polartrace playground');
      pg.innerHTML = '<div class="bar"><span class="logo" style="font-size:16px"><svg viewBox="0 0 32 32" aria-hidden="true" style="width:22px;height:22px"><circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="1.5"/><ellipse cx="16" cy="16" rx="12.5" ry="5.6" transform="rotate(-32 16 16)" fill="none" stroke="url(#g)" stroke-width="2.6"/><circle cx="16" cy="16" r="1.9" fill="currentColor"/></svg>Playground</span><span class="what"></span><span class="sp"></span>'
        + '<label style="font-size:13.5px;color:var(--dmute)">Load <select aria-label="Load an example"></select></label><button class="x" type="button" data-act="close">Close</button></div>'
        + '<div class="frame"><div class="loading"><div><svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="none" stroke="#e6ecf3" stroke-opacity=".2" stroke-width="1.5"/><ellipse cx="16" cy="16" rx="12.5" ry="5.6" fill="none" stroke="url(#g)" stroke-width="2.4"/></svg>Starting the workbench…</div></div><iframe title="Polartrace workbench" allow="clipboard-write; fullscreen"></iframe></div>';
      document.body.append(pg);
      const sel = pg.querySelector('select');
      sel.innerHTML = '<option value="__">Choose…</option>' + EX.map(([v, t]) => '<option value="' + v.replace(/"/g, '&quot;') + '">' + t + '</option>').join('');
      sel.addEventListener('change', () => { const v = sel.value; if (v === '__') return; if (v.startsWith('view:')) navigate('', '', v.slice(5), sel.selectedOptions[0].textContent); else navigate(v, null, null); sel.value = '__'; });
      pg.querySelector('[data-act="close"]').addEventListener('click', closePlayground);
      pg.querySelector('iframe').addEventListener('load', () => pg.classList.add('ready'));
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pg && pg.style.display !== 'none' && document.activeElement && !pg.contains(document.activeElement)) closePlayground(); });
    }
    pg.style.display = ''; document.body.classList.add('pg-open');
    navigate(ex, tab, view, label);
    pg.querySelector('.x').focus();
  }
  function navigate(ex, tab, view, label) {
    const fr = pg.querySelector('iframe'), url = src(ex, tab, view);
    pg.querySelector('.what').innerHTML = '<b>' + (label || ex || 'Workbench').replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</b>';
    if (fr.getAttribute('src') && fr.contentWindow && pg.classList.contains('ready')) {
      // the app is already running: change the address inside it, it loads the example in place
      try { fr.contentWindow.location.hash = url.split('#')[1] || 'lens'; return; } catch (e) { /* fall through to a reload */ }
    }
    pg.classList.remove('ready'); fr.setAttribute('src', url);
  }
  function closePlayground() { if (!pg) return; pg.style.display = 'none'; document.body.classList.remove('pg-open'); }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (b) { e.preventDefault(); openPlayground(b.dataset.open || '', b.dataset.tab || '', b.dataset.view || ''); return; }
    const z = e.target.closest('[data-zoom]');
    if (z) { const img = z.querySelector('img'); const ov = document.createElement('div'); ov.className = 'zoom'; ov.innerHTML = '<img alt="">'; ov.querySelector('img').src = img.src; ov.querySelector('img').alt = img.alt; ov.addEventListener('click', () => ov.remove()); document.body.append(ov); document.addEventListener('keydown', function esc(ev) { if (ev.key === 'Escape') { ov.remove(); document.removeEventListener('keydown', esc); } }); }
  });
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-copy]'); if (!b) return; const done = () => { b.textContent = 'Copied'; b.classList.add('ok'); setTimeout(() => { b.textContent = 'Copy'; b.classList.remove('ok'); }, 1600); }; if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.copy).then(done, () => {}); });
  if (location.hash === '#playground-open') openPlayground('', '', '');
})();
