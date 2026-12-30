  // ═════════ RECENT DESIGNS AND DRAG-AND-DROP ═════════
  // A design you opened from a file or a link, or edited, is kept (up to 12, in IndexedDB) when another one replaces it,
  // so File → Recent designs brings it back. Dropping a file anywhere on the page opens it.
  const RECENT_MAX = 12;
  let recentCache = [];
  async function recentLoad() { const r = await idb.get('recent'); recentCache = Array.isArray(r) ? r : []; return recentCache; }
  let recentQ = Promise.resolve();
  function recentAdd(st, meta) {
    if (!st || !Array.isArray(st.rows)) return recentQ;
    const snap = clone(st);
    recentQ = recentQ.then(() => recentAddNow(snap, meta)).catch(() => {});
    return recentQ;
  }
  async function recentAddNow(st, meta) {
    await recentLoad();
    const name = st.name || 'Untitled', key = name + '|' + ((meta && meta.file) || '');
    const ent = { key, name, file: (meta && meta.file) || '', src: (meta && meta.src) || 'edited', time: Date.now(), n: st.rows.length, state: st };
    recentCache = [ent].concat(recentCache.filter((e) => e.key !== key)).slice(0, RECENT_MAX);
    await idb.set('recent', recentCache);
  }
  function recentKeep() { if (state && dirty) recentAdd(state, { src: 'edited', file: state._file || '' }); }
  const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(t).toLocaleDateString(); };
  function recentOpen(ent) {
    try { const st = clone(ent.state); adopt(st, 'Opened “' + ent.name + '” from recent designs'); } catch (e) { toast('Could not open: ' + e.message); }
  }
  async function showRecent() {
    await recentQ; await recentLoad();
    const list = h('div', { class: 'rclist', id: 'rc-list' });
    const render = () => {
      list.replaceChildren(...(recentCache.length ? recentCache.map((e, i) => h('div', { class: 'rcrow' },
        h('div', { class: 'rcmain' }, h('b', null, e.name), h('span', { class: 'hint' }, (e.file ? e.file + ' · ' : '') + ({ file: 'opened from a file', link: 'opened from a link', zmx: 'imported from Zemax', edited: 'edited here', drop: 'dropped on the page' }[e.src] || e.src) + ' · ' + e.n + ' surfaces · ' + ago(e.time))),
        h('button', { class: 'btn sm pri', type: 'button', id: 'rc-open-' + i, onclick: () => { document.getElementById('rc-dialog').remove(); recentOpen(e); } }, 'Open'),
        h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Remove ' + e.name + ' from the list', onclick: async () => { recentCache.splice(i, 1); await idb.set('recent', recentCache); render(); } }, 'Remove'))) : [h('p', { class: 'hint' }, 'Nothing yet. Designs you open from files or links, and designs you edit, appear here when another design replaces them.')]));
    };
    render();
    showDialog('Recent designs', [list, h('div', { class: 'acts', style: 'margin-top:10px' }, h('button', { class: 'btn', type: 'button', id: 'rc-clear', onclick: async () => { recentCache = []; await idb.set('recent', []); render(); } }, 'Clear the list')),
      h('p', { class: 'hint' }, 'Kept in this browser. Opening one keeps the design you have now in this list if it has edits. Tip: drop a .ptdesign.json or .zmx file anywhere on the page to open it.')], 'rc-dialog');
  }
  /** open any supported file: a design, a Zemax lens, a shortcut set */
  async function openFileObject(f) {
    const name = f.name || 'file', low = name.toLowerCase();
    const buf = await f.arrayBuffer();
    if (/\.zmx$/.test(low)) { importZmxBuf(buf, name); return; }
    const txt = decodeText(buf);
    let j = null; try { j = JSON.parse(txt); } catch (e) { /* maybe JSON lines */ }
    if (j && j.format === 'polartrace-shortcuts') { const u = j.keys || {}; const keep = {}; for (const [id, v] of Object.entries(u)) if (hkGet(id) && Array.isArray(v)) keep[id] = v.slice(0, 2); hkSaveUser(keep); hkApply(); toast('Loaded ' + Object.keys(keep).length + ' changed shortcuts from ' + name); return; }
    openText(txt, name, 'drop');
  }
  function initDrop() {
    let depth = 0;
    const ov = h('div', { class: 'dropov', id: 'dropov', 'aria-hidden': 'true' }, h('div', null, h('b', null, 'Drop to open'), h('span', null, 'A design (.ptdesign.json) or a Zemax lens (.zmx)')));
    document.body.append(ov);
    const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; ov.classList.add('on'); });
    window.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) ov.classList.remove('on'); });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; ov.classList.remove('on');
      // a drop on a field or panel that takes files itself (glass catalogs, measured data) is left to it
      if (e.target && e.target.closest && e.target.closest('[data-drop]')) return;
      const fs = [...e.dataTransfer.files];
      if (!fs.length) return;
      if (fs.length > 1) toast('Opened the first of ' + fs.length + ' files.');
      openFileObject(fs[0]);
    });
  }

  function showUnits() {
    const redraw = () => { try { localStorage.setItem('polartrace.units', JSON.stringify(UNITS)); } catch (e) { /* storage unavailable */ } unitsApply(); sbUpdate(); if (refreshers[active]) refreshers[active](); showUnits(); };
    const loc = (1.5).toLocaleString(navigator.language || undefined).includes(',') ? 'comma' : 'point';
    showDialog('Units and number format', [
      h('div', { class: 'form' },
        select('Lengths', UNITS.len, [['mm', 'Millimeters (mm)'], ['in', 'Inches (in)']], (v) => { UNITS.len = v; redraw(); }, 'un-len'),
        select('Decimal separator', UNITS.dec, [['auto', 'From the browser language (' + loc + ')'], ['.', 'Point: 1234.5678'], [',', 'Comma: 1234,5678']], (v) => { UNITS.dec = v; redraw(); }, 'un-dec')),
      h('p', null, 'Example: ' + num(1234.5678, 3) + '; a 25.4 mm length shows as ' + lenFmt(25.4, 2) + '.'),
      h('p', { class: 'hint' }, 'Inches apply to every length field (labels marked mm), the summary tiles, the status bar, the surface list, the layout scale bar, and the element and assembly drawings. Designs are always stored in millimeters, so files and links open the same everywhere. Wavelengths stay in nm and spot sizes in µm. With a decimal comma, number fields accept either separator and CSV tables use semicolons.')], 'un-dialog');
  }

  // ── phones: a bottom bar of the four tab groups; each opens a sheet of its tabs ──
  const MNAV_ICON = { Build: '<path d="M3 13 13 3M9 3h4v4" stroke-linecap="round" stroke-linejoin="round"/>', Analyze: '<path d="M2.5 13.5h11M4 11V8M7 11V4.5M10 11V6.5M13 11V9" stroke-linecap="round"/>', Improve: '<path d="M2.5 11.5 6 8l3 2.5 4.5-6" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.5 4.5h3v3" stroke-linecap="round" stroke-linejoin="round"/>', Tools: '<path d="M10.5 2.8a3 3 0 0 0-3.6 3.9L2.8 10.8l2.4 2.4 4.1-4.1a3 3 0 0 0 3.9-3.6l-1.9 1.9-1.6-.4-.4-1.6z" stroke-linejoin="round"/>' };
  function initMnav() {
    const nav = h('nav', { class: 'mnav', id: 'mnav', 'aria-label': 'Workspaces (phone)' });
    const sheet = h('div', { class: 'msheet', id: 'msheet', role: 'dialog', 'aria-modal': 'true', hidden: true, onclick: (e) => { if (e.target === sheet) close(); } });
    const close = () => { sheet.hidden = true; };
    const openGroup = (gname, ids) => {
      const tn = TAB_NAME();
      sheet.replaceChildren(h('div', { class: 'msbox' }, h('div', { class: 'mshead' }, h('b', null, gname), h('button', { class: 'btn sm', type: 'button', onclick: close }, 'Close')),
        h('div', { class: 'msgrid' }, ...ids.map((id) => h('button', { type: 'button', class: 'mstab' + (id === active ? ' on' : ''), onclick: () => { close(); showTab(id); } }, tn[id], hkKeyOf('tab.' + id) ? h('small', null, hkKeyOf('tab.' + id)) : null)))));
      sheet.setAttribute('aria-label', gname); sheet.hidden = false;
      const f = sheet.querySelector('.mstab.on, .mstab'); if (f) f.focus();
    };
    const svg = (paths) => { const t = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); t.setAttribute('viewBox', '0 0 16 16'); t.setAttribute('fill', 'none'); t.setAttribute('stroke', 'currentColor'); t.setAttribute('stroke-width', '1.5'); t.setAttribute('aria-hidden', 'true'); t.innerHTML = paths; return t; };
    for (const [gname, ids] of TAB_GROUPS) nav.append(h('button', { type: 'button', class: 'mnb', 'data-g': gname, onclick: () => openGroup(gname, ids) }, svg(MNAV_ICON[gname] || MNAV_ICON.Tools), h('span', { class: 'mnl' }, gname), h('span', { class: 'mnt' })));
    nav.append(h('button', { type: 'button', class: 'mnb', onclick: () => openPalette() }, svg('<circle cx="7" cy="7" r="4.6"/><path d="M10.4 10.4 14 14" stroke-linecap="round"/>'), h('span', { class: 'mnl' }, 'Search'), h('span', { class: 'mnt' })));
    document.body.append(nav, sheet);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) close(); });
    mnavUpdate();
  }
  function mnavUpdate() {
    const nav = document.getElementById('mnav'); if (!nav) return;
    const tn = TAB_NAME();
    for (const b of nav.querySelectorAll('.mnb[data-g]')) { const g = TAB_GROUPS.find((x) => x[0] === b.dataset.g); const on = g && g[1].includes(active); b.classList.toggle('on', !!on); b.querySelector('.mnt').textContent = on ? tn[active] : ''; b.setAttribute('aria-current', on ? 'page' : 'false'); }
  }

  // ── accessibility: motion, high contrast, skip link, tab panels ──
  const A11Y = (() => { try { return Object.assign({ motion: 'system' }, JSON.parse(localStorage.getItem('polartrace.a11y') || '{}')); } catch (e) { return { motion: 'system' }; } })();
  function a11yApply() {
    const reduce = A11Y.motion === 'reduce' || (A11Y.motion === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    document.documentElement.toggleAttribute('data-reduce-motion', reduce);
  }
  function showA11y() {
    const set = (k, v) => { A11Y[k] = v; try { localStorage.setItem('polartrace.a11y', JSON.stringify(A11Y)); } catch (e) { /* storage unavailable */ } a11yApply(); showA11y(); };
    showDialog('Accessibility', [
      h('div', { class: 'form' },
        select('Palette', paletteGet(), PALETTES.map((x) => [x[0], x[1] + ': ' + x[2]]), (v) => { paletteSet(v); showA11y(); }, 'a11y-palette'),
        select('Theme', themeGet(), THEMES.map((t) => [t[0], ((s) => s[0].toUpperCase() + s.slice(1))(t[1].replace('Theme: ', ''))]), (v) => { themeSet(v); showA11y(); }, 'a11y-theme'),
        select('Motion', A11Y.motion, [['system', 'Follow the system setting'], ['reduce', 'Reduce: no animations'], ['allow', 'Allow animations']], (v) => set('motion', v), 'a11y-motion')),
      h('ul', null,
        h('li', null, 'Every control can be reached with the keyboard; ', h('kbd', null, hkKeyOf('keys') || 'Ctrl /'), ' lists the shortcuts, and you can rebind them.'),
        h('li', null, 'Charts and maps carry a text description for screen readers, and every table can be exported as CSV from its panel.'),
        h('li', null, 'High contrast uses black, white, and saturated colors with thicker focus rings; the system high-contrast setting also turns it on when the theme follows the system.'),
        h('li', null, 'Dialogs keep the focus inside until they close, then return it to where you were. Press Esc to close any dialog, menu, or the palette.')),
      h('p', { class: 'hint' }, 'Kept in this browser. Use the browser zoom (' + MOD + ' +) to make everything larger; the layout reflows down to phone width.')], 'a11y-dialog');
  }
  function initA11y() {
    a11yApply();
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', a11yApply);
    const skip = h('a', { class: 'skip', href: '#main', id: 'skiplink', onclick: (e) => { e.preventDefault(); const sec = document.getElementById('tab-' + active); const f = sec && sec.querySelector('button, input, select, canvas[tabindex], [tabindex="0"]'); if (f) f.focus(); else { const m = $('#main'); m.setAttribute('tabindex', '-1'); m.focus(); } } }, 'Skip to the workspace');
    document.body.prepend(skip);
    for (const [id] of TABS) { const sec = document.getElementById('tab-' + id); if (sec) { sec.setAttribute('role', 'tabpanel'); sec.setAttribute('aria-labelledby', 'tabbtn-' + id); } }
    // canvases without their own description get one from their panel's title
    const label = () => { for (const cv of document.querySelectorAll('section.tab.on canvas')) { if (cv.getAttribute('aria-label') || cv.getAttribute('aria-hidden') === 'true') continue; const p = cv.closest('.panel'), t = p && p.querySelector('h2'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', (t ? t.textContent.replace(/\s+(Expand|Pin|PNG|CSV)\b/g, '').trim().slice(0, 80) : 'Picture') + '. The numbers are in the tiles and tables beside it.'); } };
    new MutationObserver(() => { clearTimeout(initA11y.t); initA11y.t = setTimeout(label, 300); }).observe(document.getElementById('main'), { childList: true, subtree: true });
  }

  // ── status bar ──
  function sbSave() {
    const el = $('#sbSave'); if (!el) return;
    el.replaceChildren(h('span', { class: 'dot' + (dirty ? ' dirty' : '') }), dirty ? 'Edited, kept in this browser' : 'Saved in this browser');
    el.title = dirty ? 'Changes since the design was loaded or saved are kept in this browser automatically. File → Save writes a file.' : 'The design is kept in this browser.';
  }
  function sbFigs(f) {
    const el = $('#sbFigs'); if (!el) return;
    el.replaceChildren(...f.filter((x) => x && x[1] !== '—').flatMap(([k, v], i) => [i ? h('span', { class: 'sep', style: 'display:inline-block;margin:0 10px;vertical-align:-2px' }) : '', h('span', { class: 'fig' }, h('i', null, k), v)]));
  }
  // the status-bar figures follow every edit (a first-order calculation is cheap)
  function sbUpdate() {
    clearTimeout(sbUpdate.t);
    sbUpdate.t = setTimeout(() => {
      try {
        const p = prescription(), fo = call({ cmd: 'first_order', prescription: p, wl: state.wl / 1000 });
        const ok = fo && Number.isFinite(fo.efl);
        sbSpec(); cmBadge();
        sbFigs([['EFL', ok ? lenFmt(fo.efl, 2) : '—'], ok && state.src.kind === 'collimated' ? ['', 'f/' + num(Math.abs(fo.efl) / (2 * state.beam), 2)] : null, ['Surfaces', String(p.rows.length)], ['λ', allWavelengths().map((w) => num(w * 1000, 1)).join(', ') + ' nm']]);
      } catch (e) { sbFigs([]); }
    }, 120);
  }
  function sbStatus(msg) { const el = $('#sbStatus'); if (el) el.textContent = msg || ''; }
  /** the status bar while background runs are going: elapsed time, how many, and a Stop button after 1.5 s */
  function sbWorking(sec, n) {
    const el = $('#sbStatus'); if (!el) return;
    const label = 'Working' + (n > 1 ? ' (' + n + ' runs)' : '') + '… ' + (sec >= 1 ? sec.toFixed(sec < 10 ? 1 : 0) + ' s' : '');
    if (sec < 1.5) { el.textContent = label; return; }
    el.replaceChildren(h('span', null, label), ' ', h('button', { class: 'sbstop', type: 'button', id: 'sb-stop', title: 'Stop the background runs (' + (hkKeyOf('stop') || 'Esc') + ')', onclick: cancelWork }, 'Stop'));
  }


  // ── a two-minute tour: the real controls, one at a time, on the doublet everyone starts with ──
  const TOUR = [
    { tab: 'lens', sel: '#tab-lens .view', t: 'This is your lens', p: 'A cemented doublet with an anti-reflection coating. Each line is a real ray, traced through every surface with its full polarization. Drag to turn the view; tap a ray to see what happened to it at each surface.' },
    { tab: 'lens', sel: '#tab-lens > .col:last-child', t: 'Every surface, editable', p: 'Radii, thicknesses, glasses, and coatings live here. Change a number and the trace updates at once; in a number field, the ↑ ↓ keys nudge the last digit. Undo is always one keystroke away.' },
    { tab: 'spots', sel: '#tab-spots .panel', t: 'How sharp is it?', p: 'The spot diagram: where the rays land in the image, field by field. The circle is the Airy disk; spots inside it mean the lens is as sharp as diffraction allows.' },
    { tab: 'pol', sel: '#tab-pol .panel', t: 'What other tools leave out', p: 'Polarization across the pupil: how much each part of the beam is retarded, rotated, or dimmed by the glass and its coatings. This is what decides contrast in polarizing systems, and why Polartrace exists.' },
    { tab: 'pol', sel: '#tabs', t: 'Everything else is a tab away', p: 'Tabs are grouped by job: Build the system, Analyze it, Improve it. Optimize and Tolerance are under Improve.' },
    { tab: 'lens', sel: '#exBtn', t: 'Now explore', p: 'Examples opens dozens of ready systems; the “Start here” row is the gentlest path. ' + MOD + ' K jumps to any tab, view, or example by name.' },
  ];
  function startTour() {
    let i = 0;
    const ring = h('div', { class: 'tour-ring', 'aria-hidden': 'true' });
    const card = h('div', { class: 'tour-card', role: 'dialog', 'aria-modal': 'false', 'aria-live': 'polite' });
    const end = () => { ring.remove(); card.remove(); removeEventListener('resize', place); document.removeEventListener('keydown', key, true); showTab('lens'); };
    function place() {
      const s = TOUR[i], el = $(s.sel); if (!el) return;
      const r = el.getBoundingClientRect(), pad = 6;
      Object.assign(ring.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + 2 * pad + 'px', height: r.height + 2 * pad + 'px' });
      const cw = Math.min(360, innerWidth - 24), ch = card.offsetHeight || 200;
      let x = r.right + 16, y = r.top;                                   // beside the target if there is room,
      if (x + cw > innerWidth - 12) x = r.left - cw - 16;
      if (x < 12) { x = Math.max(12, Math.min(innerWidth - cw - 12, r.left)); y = r.bottom + 14; if (y + ch > innerHeight - 12) y = Math.max(12, r.top - ch - 14); } // else below or above it,
      if (y + ch > innerHeight - 12) y = innerHeight - ch - 12;          // and never off the screen
      if (r.height > innerHeight * 0.6 && r.width > innerWidth * 0.6) { x = innerWidth - cw - 28; y = innerHeight - ch - 28; } // a target filling the screen: a corner
      Object.assign(card.style, { left: Math.max(12, x) + 'px', top: Math.max(12, y) + 'px', width: cw + 'px' });
    }
    function show() {
      const s = TOUR[i];
      if (s.tab && active !== s.tab) showTab(s.tab);
      const el = $(s.sel); // on a small screen the target may be scrolled away: bring its top into view
      if (el) { const r = el.getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight * 0.5) el.scrollIntoView({ block: 'start', behavior: 'instant' }); }
      card.replaceChildren(
        h('div', { class: 'tour-n' }, (i + 1) + ' of ' + TOUR.length),
        h('h3', null, s.t), h('p', null, s.p),
        h('div', { class: 'tour-acts' },
          h('button', { class: 'btn sm', type: 'button', onclick: end }, i === TOUR.length - 1 ? 'Close' : 'Skip the tour'),
          h('span', { style: 'flex:1' }),
          i > 0 ? h('button', { class: 'btn sm', type: 'button', onclick: () => { i--; show(); } }, 'Back') : null,
          i < TOUR.length - 1 ? h('button', { class: 'btn sm pri', type: 'button', onclick: () => { i++; show(); } }, 'Next') : h('button', { class: 'btn sm pri', type: 'button', onclick: () => { end(); openGallery(); } }, 'Open the examples')));
      requestAnimationFrame(() => { place(); requestAnimationFrame(place); const b = card.querySelector('.pri'); if (b) b.focus(); });
    }
    function key(e) {
      if (e.key === 'Escape') { e.stopPropagation(); end(); }
      else if (e.key === 'ArrowRight' && i < TOUR.length - 1) { i++; show(); }
      else if (e.key === 'ArrowLeft' && i > 0) { i--; show(); }
    }
    document.body.append(ring, card); addEventListener('resize', place); document.addEventListener('keydown', key, true);
    show();
  }
  // ── welcome: a tour, three ways in, and the keys worth knowing ──
  function showWelcome() {
    const start = (icon, title, text, fn) => h('button', { class: 'start', type: 'button', onclick: () => { document.querySelector('.modal') && document.querySelector('.modal').remove(); fn(); } }, svgIcon(icon), h('b', null, title), h('span', null, text));
    showDialog('Welcome to Polartrace', [h('div', { class: 'welcome' },
      h('p', { class: 'lede' }, 'Polarization ray tracing and lens design in one page: lenses, coatings, crystals, gratings, and scatter, with spots, MTF, tolerancing, and optimization. Everything runs here; nothing is uploaded.'),
      h('button', { class: 'tourgo', type: 'button', onclick: () => { document.querySelector('.modal') && document.querySelector('.modal').remove(); if (state.name !== 'Coated doublet') loadExample('Coated doublet', false); setTimeout(startTour, 60); } },
        h('b', null, 'New here? Take the two-minute tour'), h('span', null, 'Six stops on a real lens: the layout, the editor, sharpness, polarization, and where everything else lives.')),
      h('div', { class: 'starts' },
        start('ex', 'Open an example', 'Forty-odd systems, from a doublet to a Wollaston prism, each opening on the view that shows it best.', () => openGallery()),
        start('cmd', 'Start from a specification', 'Give a focal length, f-number, and field; the assistant builds a singlet, achromat, triplet, or mirror.', () => showAssistant()),
        start('zmx', 'Import a Zemax file', 'Bring in a .zmx with its glasses; the material database resolves them.', () => fileAction('zmx'))),
      h('div', { class: 'keys' },
        h('kbd', null, MOD + ' K'), h('span', null, 'jump to any tab, analysis view, or example'),
        h('kbd', null, '↑ ↓'), h('span', null, 'in a number field, nudge the last digit (Shift ×10)'),
        h('kbd', null, MOD + ' Z'), h('span', null, 'undo any edit; ' + MOD + ' ⇧ Z redoes'),
        h('kbd', null, MOD + ' S'), h('span', null, 'save the design as a file')),
      h('p', { class: 'hint' }, 'The full guide is under Help (the ? button), and every panel exports its picture or table from its header.'))]);
  }

  // ───────── boot ─────────
  async function boot() {
    await initWasm();
    if (!restore()) loadExample('Coated doublet', false);
    const main = $('#main');
    main.append(buildLens(), buildSpots(), buildFast(), buildRays(), buildAna(), buildOpt(), buildTol(), buildCoat(), buildGrat(), buildPol(), buildGhost(), buildStudyTab('env'), buildStudyTab('spec'), buildMat(), buildScript(), buildBoard(), buildElem(), buildVerify());
    wireExports();
    const tn = Object.fromEntries(TABS);
    $('#tabs').append(...TAB_GROUPS.map(([g, ids]) => h('div', { class: 'grp', role: 'presentation' }, h('span', { class: 'gl', 'aria-hidden': 'true' }, g),
      ...ids.map((id) => h('button', { type: 'button', role: 'tab', id: 'tabbtn-' + id, 'aria-selected': 'false', 'aria-controls': 'tab-' + id, onclick: () => showTab(id) }, tn[id])))));
    $('#tabs').addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const order = TAB_GROUPS.flatMap((x) => x[1]), i = order.indexOf(active), j = (i + (e.key === 'ArrowRight' ? 1 : -1) + order.length) % order.length;
      e.preventDefault(); showTab(order[j]); $('#tabbtn-' + order[j]).focus();
    });
    const tb = $('#tabs'), tabsMore = () => tb.classList.toggle('more', tb.scrollLeft + tb.clientWidth < tb.scrollWidth - 2);
    tb.addEventListener('scroll', tabsMore, { passive: true }); window.addEventListener('resize', tabsMore); requestAnimationFrame(tabsMore);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(tabsMore);
    initSplits();
    $('#fileBtn').addEventListener('click', openFileMenu);
    $('#exBtn').addEventListener('click', openGallery);
    $('#cmdBtn').addEventListener('click', () => openPalette());
    $('#themeBtn').addEventListener('click', openAppearance);
    $('#designChip').addEventListener('click', renameDesign);
    $('#cfgSel').addEventListener('change', (e) => mcSwitch(+e.target.value));
    renderCfgBar();
    $('#undoBtn').addEventListener('click', () => histGo(-1));
    $('#redoBtn').addEventListener('click', () => histGo(1));
    hkInit();
    document.addEventListener('keydown', hkDispatch);
    recentLoad(); initDrop(); initMnav(); initA11y();
    histInit();
    try { dirty = localStorage.getItem('polartrace.dirty') === '1'; } catch (e) { /* storage unavailable */ }
    showName();
    sbUpdate();
    showEngineChip();
    $('#engineChip').addEventListener('click', showParallelDialog);
    $('#engineChip').setAttribute('role', 'button'); $('#engineChip').setAttribute('tabindex', '0'); $('#engineChip').title = 'Engine and parallel runs';
    $('#helpBtn').addEventListener('click', showHelp);
    { const cb = $('#cmBtn'); if (cb) cb.addEventListener('click', () => showComments()); const sp = $('#sbSpec'); if (sp) { sp.addEventListener('click', () => showTab('spec')); sp.setAttribute('role', 'button'); sp.setAttribute('tabindex', '0'); } cmBadge(); boardLoad(); }
    $('#assistBtn').addEventListener('click', () => showAssistant());
    const fromLink = loadFromHash() || loadFromParams();
    const start = (location.hash || '').slice(1);
    if (!fromLink) showTab(TABS.some(([id]) => id === start) ? start : 'lens');
    try { if (!fromLink && !localStorage.getItem('polartrace.seenHelp')) { localStorage.setItem('polartrace.seenHelp', '1'); showWelcome(); } } catch (e) { /* storage unavailable */ }
    const redraw = () => refreshers[active] && (active === 'lens' ? drawLens() : active === 'opt' ? drawOptChart() : active === 'ghost' ? drawGhost() : active === 'spots' ? drawSpots() : active === 'fast' ? drawFast() : active === 'ana' ? drawAna() : active === 'tol' ? drawTol() : refreshers[active]());
    window.addEventListener('resize', () => { if (active === 'lens') lens.view.fit = true; if (active === 'ghost') gh.view.fit = true; redraw(); });
    window.addEventListener('hashchange', () => { if (/^#(design|s)=/.test(location.hash)) { loadFromHash(); return; } if (loadFromParams()) return; const id = (location.hash || '').slice(1); if (id !== active && TABS.some(([t]) => t === id)) showTab(id); });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
    new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'data-scheme'] });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(redraw);
  }
  boot();
})();
