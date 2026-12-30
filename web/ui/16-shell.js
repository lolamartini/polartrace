  // ───────── shell: menus, example gallery, command palette, resizable splits, shortcuts ─────────
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  const MOD = IS_MAC ? '⌘' : 'Ctrl';
  const ICON = {
    file: 'M4 1.8h5.2L12.6 5v9.2H4z M9 1.8V5h3.6', open: 'M1.8 4.2h4.4l1.4 1.6h6.6v8H1.8z', save: 'M2.4 2.4h9l2.2 2.2v9H2.4z M5 2.4v3.4h5V2.4 M5 13.6V9.4h6v4.2',
    zmx: 'M8 2v8 M4.8 6.8 8 10l3.2-3.2 M2.6 13.4h10.8', exp: 'M8 10V2 M4.8 5.2 8 2l3.2 3.2 M2.6 13.4h10.8', cad: 'M8 1.8 13.4 5v6L8 14.2 2.6 11V5z M2.6 5 8 8.2 13.4 5 M8 8.2v6',
    draw: 'M2.4 13.6h11.2 M3.6 11 10.8 3.8l1.4 1.4L5 12.4H3.6z', report: 'M3.4 1.8h9.2v12.4H3.4z M5.6 5h4.8 M5.6 7.6h4.8 M5.6 10.2h3', hist: 'M8 3.2A4.8 4.8 0 1 1 3.4 6.6 M3 2.6v3.6h3.6 M8 5.4V8l1.8 1.4',
    share: 'M10.8 4.4 5.2 7.4 M5.2 8.6l5.6 3 M12.2 4.2a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z M5.6 8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z M12.2 11.8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z',
    help: 'M8 14.4A6.4 6.4 0 1 0 8 1.6a6.4 6.4 0 0 0 0 12.8z M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.6.3-.8.7-.8 1.3', new: 'M8 3v10 M3 8h10',
    sun: 'M8 10.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z M8 1.2v1.6 M8 13.2v1.6 M1.2 8h1.6 M13.2 8h1.6 M3.2 3.2l1.1 1.1 M11.7 11.7l1.1 1.1 M12.8 3.2l-1.1 1.1 M4.3 11.7l-1.1 1.1',
    moon: 'M13.4 9.6A5.6 5.6 0 0 1 6.4 2.6a5.6 5.6 0 1 0 7 7z', auto: 'M8 14.4A6.4 6.4 0 1 0 8 1.6z M8 1.6a6.4 6.4 0 0 1 0 12.8',
    tab: 'M2 3.4h12v9.2H2z M2 6h12', view: 'M1.6 8S4 3.6 8 3.6 14.4 8 14.4 8 12 12.4 8 12.4 1.6 8 1.6 8z M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', ex: 'M8 14.4A6.4 6.4 0 1 0 8 1.6a6.4 6.4 0 0 0 0 12.8z M3 6.2c3 1.6 7 1.6 10 0',
    search: 'M7 11.6a4.6 4.6 0 1 0 0-9.2 4.6 4.6 0 0 0 0 9.2z M10.4 10.4 14 14',
    cmd: 'M8 1.8v2.4M8 11.8v2.4M1.8 8h2.4M11.8 8h2.4M3.6 3.6l1.7 1.7M10.7 10.7l1.7 1.7M12.4 3.6l-1.7 1.7M5.3 10.7l-1.7 1.7', undo: 'M5.4 6.4H10a3 3 0 0 1 0 6H6 M7.6 3.8 5 6.4 7.6 9', redo: 'M10.6 6.4H6a3 3 0 0 0 0 6h4 M8.4 3.8 11 6.4 8.4 9', gear: 'M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z M8 1.6v2 M8 12.4v2 M1.6 8h2 M12.4 8h2 M3.5 3.5l1.4 1.4 M11.1 11.1l1.4 1.4 M12.5 3.5l-1.4 1.4 M4.9 11.1l-1.4 1.4',
  };
  function svgIcon(k) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.5'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICON[k] || ICON.tab); s.append(p); return s;
  }
  // one floating layer at a time: a menu, the gallery, or the palette
  const shell = { layer: null, anchor: null };
  function closeLayer() {
    if (!shell.layer) return;
    shell.layer.remove(); shell.layer = null;
    if (shell.anchor) { shell.anchor.setAttribute('aria-expanded', 'false'); shell.anchor = null; }
  }
  function openLayer(el, anchor, align) {
    closeLayer();
    document.body.append(el); shell.layer = el; shell.anchor = anchor || null;
    if (anchor) {
      anchor.setAttribute('aria-expanded', 'true');
      const r = anchor.getBoundingClientRect(), w = el.offsetWidth;
      const left = align === 'center' ? Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) : Math.max(8, Math.min(innerWidth - w - 8, r.right - w));
      el.style.left = left + 'px'; el.style.top = (r.bottom + 6) + 'px';
    }
  }
  document.addEventListener('pointerdown', (e) => { if (shell.layer && !shell.layer.contains(e.target) && !(shell.anchor && shell.anchor.contains(e.target))) closeLayer(); }, true);
  function menuKeys(el) {
    // arrow keys move through the items; Enter runs one; Escape closes
    el.addEventListener('keydown', (e) => {
      const items = [...el.querySelectorAll('.mi')]; const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const j = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length; items[j].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); const a = shell.anchor; closeLayer(); if (a) a.focus(); }
    });
  }
  const FILE_ITEMS = [['new', 'New design', 'new'], ['open', 'Open…', 'open', 'O'], ['save', 'Save', 'save', 'S'], '-', ['zmx', 'Import Zemax (.zmx)…', 'zmx'], ['export', 'Export for Python/CLI (.json)', 'exp'], ['cad', 'Export CAD (STEP, STL, 3MF, OBJ)…', 'cad'], ['zmxout', 'Export Zemax (.zmx)', 'zmx'], ['release', 'Release package (.zip)…', 'exp'], '-',
    ['draw', 'Element drawings', 'draw'], ['report', 'Design report…', 'report'], ['versions', 'Version history…', 'hist'], ['share', 'Share this design…', 'share'], ['openshared', 'Open a shared design…', 'open'], ['recent', 'Recent designs…', 'hist'], '-', ['tutorials', 'Workflow tutorials', 'help'], ['reference', 'Technical reference', 'help'], ['help', 'Help and getting started', 'help'], ['keys', 'Keyboard shortcuts…', 'gear'], ['units', 'Units and number format…', 'gear'], ['a11y', 'Accessibility…', 'gear']];
  function openFileMenu() {
    const btn = $('#fileBtn');
    if (shell.anchor === btn) { closeLayer(); return; }
    const m = h('div', { class: 'menu', role: 'menu', 'aria-label': 'File' }, FILE_ITEMS.map((it) => it === '-' ? h('div', { class: 'msep', role: 'separator' }) :
      h('button', { class: 'mi', role: 'menuitem', type: 'button', onclick: () => { closeLayer(); fileAction(it[0]); } }, svgIcon(it[2]), it[1], hkKeyOf(it[0] === 'help' || it[0] === 'keys' ? it[0] : 'file.' + it[0]) ? h('kbd', null, hkKeyOf(it[0] === 'help' || it[0] === 'keys' ? it[0] : 'file.' + it[0])) : null)));
    menuKeys(m); openLayer(m, btn, 'right'); m.querySelector('.mi').focus();
  }
  const TAB_NAME = () => Object.fromEntries(TABS.map(([id, l]) => [id, l]));
  // a path for newcomers through the examples, each adding one idea to the last
  const START_HERE = ['Coated doublet', 'Cooke triplet, three fields', 'Parabolic mirror', 'Quartz quarter-wave plate', 'Wollaston prism', 'Fold mirror: tune the overcoat to cancel retardance', 'Coating designer: broadband AR at 0–30°'];
  function exampleGroups() {
    const g = {};
    for (const [nm, ex] of Object.entries(EXAMPLES)) { const t = (ex.show && ex.show.tab) || 'lens'; (g[t] = g[t] || []).push(nm); }
    const order = TABS.map(([id]) => id).filter((id) => g[id]);
    return order.map((id) => [id, g[id]]);
  }
  function exampleTip(nm) {
    const ex = EXAMPLES[nm], s = ex.show;
    if (s && s.tip) return s.tip.replace(/^[^:]{0,40}:\s*/, '');
    const rows = ex.rows || [], mats = [...new Set(rows.map((r) => r.material).filter((m) => m && !/^Air$/i.test(m) && !/^Glass n=/.test(m)))];
    const mir = rows.some((r) => r.mirror), wl = ex.wls && ex.wls.length > 1 ? ex.wls.length + ' wavelengths' : (ex.wl || 550) + ' nm';
    return rows.length + ' surfaces' + (mats.length ? ' in ' + mats.slice(0, 3).join(', ') + (mats.length > 3 ? ' and more' : '') : '') + (mir ? ', with a mirror' : '') + ', ' + wl + '.';
  }
  function loadExampleUI(nm) {
    closeLayer();
    recentKeep(); loadExample(nm, true); resetViews(); save(); setClean(); histRecord(true); renderCfgBar(); showExample(EXAMPLES[nm].show, nm);
  }
  function openGallery() {
    const btn = $('#exBtn');
    if (shell.anchor === btn) { closeLayer(); return; }
    const names = TAB_NAME();
    const q = h('input', { type: 'search', placeholder: 'Filter ' + Object.keys(EXAMPLES).length + ' examples: try “prism”, “MTF”, “grating”…', 'aria-label': 'Filter examples' });
    const body = h('div', { class: 'gbody' });
    const render = () => {
      const t = q.value.trim().toLowerCase(), out = [];
      const card = (nm) => h('button', { class: 'card' + (state.name === nm ? ' cur' : ''), type: 'button', title: (EXAMPLES[nm].show && EXAMPLES[nm].show.tip) || nm, onclick: () => loadExampleUI(nm) }, h('b', null, nm), h('span', null, exampleTip(nm)));
      const first = START_HERE.filter((nm) => EXAMPLES[nm]);
      if (!t && first.length) out.push(h('div', { class: 'gh' }, 'Start here: simplest first'), h('div', { class: 'gg start-here' }, first.map(card)));
      for (const [tab, list] of exampleGroups()) {
        const hits = list.filter((nm) => !t || (nm + ' ' + exampleTip(nm) + ' ' + names[tab]).toLowerCase().includes(t));
        if (!hits.length) continue;
        out.push(h('div', { class: 'gh' }, 'Opens on ' + names[tab]), h('div', { class: 'gg' }, hits.map((nm) => h('button', { class: 'card' + (state.name === nm ? ' cur' : ''), type: 'button', title: (EXAMPLES[nm].show && EXAMPLES[nm].show.tip) || nm, onclick: () => loadExampleUI(nm) }, h('b', null, nm), h('span', null, exampleTip(nm))))));
      }
      body.replaceChildren(...(out.length ? out : [h('p', { class: 'hint', style: 'padding:18px 2px' }, 'No example mentions “' + q.value + '”.')]));
    };
    q.addEventListener('input', render);
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeLayer(); btn.focus(); }
      if (e.key === 'Enter') { const c = body.querySelector('.card'); if (c) c.click(); }
      if (e.key === 'ArrowDown') { e.preventDefault(); const c = body.querySelector('.card'); if (c) c.focus(); }
    });
    const gal = h('div', { class: 'gal', role: 'dialog', 'aria-label': 'Examples' }, h('div', { class: 'gtop' }, q, h('span', { class: 'hint' }, 'Loading replaces the current design (undo brings it back)')), body);
    gal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeLayer(); btn.focus(); return; }
      if (!/^Arrow/.test(e.key) || e.target === q) return;
      const cards = [...body.querySelectorAll('.card')], i = cards.indexOf(document.activeElement); if (i < 0) return;
      e.preventDefault();
      const cols = Math.max(1, Math.round(body.querySelector('.gg').offsetWidth / 258));
      const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowDown' ? i + cols : i - cols;
      if (j < 0 && e.key === 'ArrowUp') { q.focus(); return; }
      if (cards[Math.max(0, Math.min(cards.length - 1, j))]) cards[Math.max(0, Math.min(cards.length - 1, j))].focus();
    });
    render(); openLayer(gal, btn, 'center'); q.focus();
  }

  // theme: a palette (Studio, Kawaii, Paper, Ocean) and a mode (follow the system, light, dark, high contrast).
  // Each palette has a light and a dark scheme; high contrast is its own palette. The header button opens both.
  const THEMES = [['auto', 'Theme: follows the system', 'auto'], ['light', 'Theme: light', 'sun'], ['dark', 'Theme: dark', 'moon'], ['contrast', 'Theme: high contrast', 'moon']];
  const PALETTES = [['studio', 'Studio', 'Cool grays and blue: the default', ['#f6f8fb', '#2a6fdb', '#eb6834', '#111720']],
    ['kawaii', 'Kawaii', 'Pastel pink and lavender, soft and round \u2661', ['#fff4f9', '#cf3f86', '#7f5fd9', '#9eeef6']],
    ['paper', 'Paper', 'Warm paper and ink, with serif headings', ['#f4eee2', '#a94b24', '#2c6a89', '#2e251c']],
    ['ocean', 'Ocean', 'Teal and coral', ['#edf5f6', '#0a7b8a', '#d85b30', '#061419']]];
  function themeGet() { try { return localStorage.getItem('polartrace.theme') || 'auto'; } catch (e) { return 'auto'; } }
  function paletteGet() { try { const p = localStorage.getItem('polartrace.palette'); return PALETTES.some((x) => x[0] === p) ? p : 'studio'; } catch (e) { return 'studio'; } }
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  function themeApply() {
    const t = themeGet(), p = paletteGet(), root = document.documentElement;
    if (t === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', t);
    root.setAttribute('data-scheme', t === 'light' || t === 'dark' ? t : darkQuery.matches ? 'dark' : 'light');
    if (p === 'studio' || t === 'contrast') root.removeAttribute('data-palette'); else root.setAttribute('data-palette', p);
    const th = THEMES.find((x) => x[0] === t) || THEMES[0], b = $('#themeBtn'), pn = (PALETTES.find((x) => x[0] === p) || PALETTES[0])[1];
    if (b) { b.replaceChildren(svgIcon(th[2])); b.title = 'Appearance: ' + pn + ', ' + th[1].replace('Theme: ', ''); b.setAttribute('aria-label', b.title); }
    // canvases read their colors on draw: the attribute observer redraws; 'auto' may not change an attribute
    if (refreshers[active]) requestAnimationFrame(() => { if (state) refreshers[active](); });
  }
  function themeSet(t) { try { localStorage.setItem('polartrace.theme', t); } catch (e) { /* storage unavailable */ } themeApply(); }
  function paletteSet(p) { try { localStorage.setItem('polartrace.palette', p); } catch (e) { /* storage unavailable */ } themeApply(); }
  darkQuery.addEventListener('change', themeApply);
  themeApply();
  function openAppearance() {
    const btn = $('#themeBtn');
    if (shell.anchor === btn) { closeLayer(); return; }
    const t = themeGet(), p = paletteGet();
    const el = h('div', { class: 'apm', role: 'dialog', 'aria-label': 'Appearance' },
      h('h4', null, 'Palette'),
      h('div', { class: 'pals' }, PALETTES.map(([id, name, tip, sw]) => h('button', { class: 'pal', type: 'button', title: tip, 'aria-pressed': String(id === p), onclick: () => { paletteSet(id); if (themeGet() === 'contrast') themeSet('auto'); openAppearance(); openAppearance(); } },
        h('i', null, sw.map((c) => h('b', { style: 'background:' + c }))), h('span', null, name)))),
      h('h4', null, 'Mode'),
      h('div', { class: 'modes', role: 'group', 'aria-label': 'Mode' }, [['auto', 'System'], ['light', 'Light'], ['dark', 'Dark'], ['contrast', 'Contrast']].map(([id, name]) =>
        h('button', { type: 'button', 'aria-pressed': String(id === t), title: id === 'contrast' ? 'High contrast: black, white, and saturated colors' : '', onclick: () => { themeSet(id); openAppearance(); openAppearance(); } }, name))));
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeLayer(); btn.focus(); } });
    openLayer(el, btn);
    const cur = el.querySelector('.pal[aria-pressed="true"]'); if (cur) cur.focus();
  }

  // ── command palette ──
  function paletteCommands() {
    const cmds = [], tn = TAB_NAME();
    // other words people use for a tab, so "spot diagram" or "stray light" finds it
    const TAB_WORDS = { lens: 'prescription surfaces radius thickness', spots: 'spot diagram footprint', fast: 'plaid billion rays gpu graphics card webgpu irradiance map high throughput', rays: 'source fields wavelengths pupil', ana: 'mtf psf seidel aberrations fans wavefront', opt: 'optimize optimization merit', tol: 'tolerancing monte carlo sensitivity yield', coat: 'thin film layers ar', grat: 'diffraction rcwa', pol: 'jones mueller retardance waveplate', ghost: 'stray light flare scatter', env: 'temperature thermal laser athermal', spec: 'requirements specifications metrics', mat: 'glass catalog index dispersion', script: 'notebook javascript', board: 'pins compare', elem: 'element designer cad housing drawing barrel', verify: 'conformance checks' };
    for (const [gname, ids] of TAB_GROUPS) for (const id of ids) cmds.push({ t: tn[id], k: 'Go to tab', g: gname, icon: 'tab', kw: TAB_WORDS[id], key: hkKeyOf('tab.' + id), run: () => showTab(id) });
    for (const [v, l] of VIEWS) cmds.push({ t: l, k: 'Polarization view', icon: 'view', run: () => { pol.view = v; showTab('pol'); if (refreshers.pol) refreshers.pol(); drawPol(); } });
    for (const [v, l] of ANA_VIEWS) cmds.push({ t: l, k: 'Analysis view', icon: 'view', run: () => { ana.view = v; showTab('ana'); computeAna(false); } });
    for (const it of FILE_ITEMS) if (it !== '-') cmds.push({ t: it[1].replace(/…$/, ''), k: 'File', icon: it[2], key: hkKeyOf(it[0] === 'help' || it[0] === 'keys' ? it[0] : 'file.' + it[0]), run: () => fileAction(it[0]) });
    cmds.push({ t: 'Design assistant: start or review a design', k: 'Tool', icon: 'cmd', run: () => showAssistant() });
    cmds.push({ t: 'Rename the design', k: 'Design', icon: 'draw', run: () => renameDesign() });
    cmds.push({ t: 'Undo', k: 'Edit', icon: 'undo', key: hkKeyOf('undo'), run: () => histGo(-1) }, { t: 'Redo', k: 'Edit', icon: 'redo', key: hkKeyOf('redo'), run: () => histGo(1) });
    for (const e of recentCache) cmds.push({ t: e.name + (e.file ? ' (' + e.file + ')' : ''), k: 'Recent design', icon: 'hist', sub: ago(e.time), run: () => recentOpen(e) });
    cmds.push({ t: 'Accessibility: high contrast, reduced motion', k: 'Settings', icon: 'gear', run: () => showA11y() });
    cmds.push({ t: 'Units: millimeters or inches, decimal point or comma', k: 'Settings', icon: 'gear', run: () => showUnits() });
    cmds.push({ t: 'Keyboard shortcuts: view and change', k: 'Settings', icon: 'gear', key: hkKeyOf('keys'), run: () => showKeys() });
    for (const c of HK || []) if (c.scope !== 'global' && c.scope === active) cmds.push({ t: c.label, k: HK_SCOPES[c.scope], icon: 'view', key: c.keys[0] ? hkLabel(c.keys[0]) : null, run: c.run });
    for (const [t, l, ic] of THEMES) cmds.push({ t: l.replace('Theme: ', 'Theme ').replace('follows the system', 'from the system'), k: 'Appearance', icon: ic, run: () => themeSet(t) });
    for (const [p, name, tip] of PALETTES) cmds.push({ t: 'Palette: ' + name + ' (' + tip.replace(/: the default$/, '') + ')', k: 'Appearance', icon: 'sun', run: () => { paletteSet(p); if (themeGet() === 'contrast') themeSet('auto'); } });
    cmds.push({ t: 'Engine and parallel runs', k: 'Settings', icon: 'gear', run: () => showParallelDialog() });
    cmds.push({ t: 'Reset panel widths', k: 'Layout', icon: 'tab', run: () => { splitReset(); toast('Panel widths reset'); } });
    cmds.push({ t: 'Welcome and getting started', k: 'Help', icon: 'help', run: () => showWelcome() });
    cmds.push({ t: 'Report how an export opened elsewhere', k: 'Help', icon: 'help', run: () => window.open(EXPORT_REPORT, '_blank', 'noopener') });
    cmds.push({ t: 'Take the two-minute tour', k: 'Help', icon: 'help', run: () => { if (state.name !== 'Coated doublet') loadExample('Coated doublet', false); setTimeout(startTour, 60); } });
    for (const nm of Object.keys(EXAMPLES)) cmds.push({ t: nm, k: 'Example', icon: 'ex', sub: exampleTip(nm), run: () => loadExampleUI(nm) });
    return cmds;
  }
  // match: a contiguous run scores far above scattered letters; gaps cost, word starts earn
  function fuzzy(q, s) {
    q = q.toLowerCase().trim(); if (!q) return { score: 0, hits: [] };
    const a = s.toLowerCase(), at = a.indexOf(q);
    if (at >= 0) {
      const ws = at === 0 || /[\s(:/→,-]/.test(a[at - 1]);
      return { score: 100 + (ws ? 20 : 0) - at * 0.3 - a.length * 0.02, hits: [...Array(q.length).keys()].map((k) => at + k) };
    }
    // every word of the query must start a word (or run on) in the text, in order
    let i = 0, score = 40, last = -2; const hits = [];
    for (const ch of q) {
      if (ch === ' ') { last = -2; continue; }
      const j = a.indexOf(ch, i); if (j < 0) return null;
      const ws = j === 0 || /[\s(:/→,-]/.test(a[j - 1]);
      if (j === last + 1) score += 3; else if (ws) score += 1; else score -= 4 + Math.min(6, j - i);
      hits.push(j); last = j; i = j + 1;
    }
    return score > 30 ? { score: score - a.length * 0.02, hits } : null;
  }
  // fallback: every word of the query starts (by up to its first four letters) some word of the text, in any order
  function wordMatch(q, s) {
    const words = s.toLowerCase().split(/[^a-z0-9µ]+/).filter(Boolean);
    const qs = q.toLowerCase().split(/[^a-z0-9µ]+/).filter((w) => w.length >= 2);
    if (!qs.length) return null;
    for (const w of qs) { const stem = w.slice(0, Math.max(3, Math.min(4, w.length))); if (!words.some((x) => x.startsWith(stem))) return null; }
    return { score: 30 + qs.length };
  }
  function markText(s, hits) {
    if (!hits.length) return [s];
    const out = []; let cur = '', on = false; const set = new Set(hits);
    for (let i = 0; i < s.length; i++) { const m = set.has(i); if (m !== on) { if (cur) out.push(on ? h('mark', null, cur) : cur); cur = ''; on = m; } cur += s[i]; }
    if (cur) out.push(on ? h('mark', null, cur) : cur);
    return out;
  }
  const RECENT_KEY = 'polartrace.recentCmds';
  function openPalette(initial) {
    if (shell.layer && shell.layer.classList.contains('cmdp')) { closeLayer(); return; }
    const all = paletteCommands();
    let recent = []; try { recent = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch (e) { /* storage unavailable */ }
    const input = h('input', { type: 'text', placeholder: 'Jump to a tab or view, load an example, run a command…', 'aria-label': 'Command', autocomplete: 'off', spellcheck: 'false' });
    const res = h('div', { class: 'res', role: 'listbox' });
    let list = [], act = 0;
    const run = (c) => {
      closeLayer();
      try { recent = [c.k + '|' + c.t].concat(recent.filter((x) => x !== c.k + '|' + c.t)).slice(0, 6); localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch (e) { /* storage unavailable */ }
      c.run();
    };
    const render = () => {
      const q = input.value.trim();
      if (!q) {
        const rc = recent.map((r) => all.find((c) => c.k + '|' + c.t === r)).filter(Boolean);
        list = rc.concat(all.filter((c) => c.k === 'Go to tab' && !rc.includes(c))).map((c) => ({ c, hits: [] }));
      } else {
        list = all.map((c) => { const f = fuzzy(q, c.t); const f2 = f ? null : fuzzy(q, c.k + ' ' + c.t) || (c.sub ? fuzzy(q, c.sub) : null) || wordMatch(q, c.t + ' ' + (c.kw || '') + ' ' + c.k) || (c.sub ? wordMatch(q, c.sub) : null); return f ? { c, hits: f.hits, s: f.score + (c.k === 'Go to tab' ? 8 : c.k === 'Example' ? -2 : 0) } : f2 ? { c, hits: [], s: f2.score - 25 } : null; })
          .filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 60);
      }
      act = Math.min(act, Math.max(0, list.length - 1));
      res.replaceChildren(...(list.length ? list.map((x, i) => {
        const el = h('div', { class: 'it' + (i === act ? ' act' : ''), role: 'option', 'aria-selected': i === act ? 'true' : 'false', onclick: () => run(x.c), onmousemove: () => { if (act !== i) { act = i; paint(); } } },
          svgIcon(x.c.icon), h('span', { class: 't' }, ...markText(x.c.t, x.hits)), x.c.sub && q ? h('span', { class: 'sub' }, x.c.sub) : null,
          h('span', { class: 'k' }, !q && recent.includes(x.c.k + '|' + x.c.t) ? 'Recent' : x.c.g ? x.c.k + ', ' + x.c.g : x.c.k), x.c.key ? h('kbd', null, x.c.key) : null);
        return el;
      }) : [h('div', { class: 'empty' }, 'Nothing matches “' + q + '”. Try a tab name, a view (MTF, Poincaré, ghosts) or an example.')]));
    };
    const paint = () => { [...res.children].forEach((el, i) => { el.classList.toggle('act', i === act); el.setAttribute('aria-selected', i === act ? 'true' : 'false'); }); const a = res.children[act]; if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' }); };
    input.addEventListener('input', () => { act = 0; render(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); act = Math.min(list.length - 1, act + 1); paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); act = Math.max(0, act - 1); paint(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (list[act]) run(list[act].c); }
      else if (e.key === 'Escape') { e.preventDefault(); closeLayer(); }
    });
    const ov = h('div', { class: 'cmdp', role: 'dialog', 'aria-label': 'Command palette', onclick: (e) => { if (e.target === ov) closeLayer(); } },
      h('div', { class: 'box' }, h('div', { class: 'qrow' }, svgIcon('search'), input), res,
        h('div', { class: 'foot' }, h('span', null, h('kbd', null, '↑'), ' ', h('kbd', null, '↓'), ' move'), h('span', null, h('kbd', null, 'Enter'), ' run'), h('span', null, h('kbd', null, 'Esc'), ' close'), h('span', { class: 'spacer' }), h('span', null, all.length + ' commands'))));
    openLayer(ov);
    if (initial) input.value = initial;
    render(); input.focus();
  }

  // ── resizable splits: drag the gutter between the picture and the editor ──
  const SPLIT_KEY = 'polartrace.splits';
  function splitLoad() { try { return JSON.parse(localStorage.getItem(SPLIT_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function splitReset() { try { localStorage.removeItem(SPLIT_KEY); } catch (e) { /* storage unavailable */ } for (const s of document.querySelectorAll('section.split')) s.style.removeProperty('--split'); if (refreshers[active]) refreshers[active](); }
  function initSplits() {
    const saved = splitLoad();
    for (const sec of document.querySelectorAll('section.split')) {
      const kids = [...sec.children]; if (kids.length !== 2) continue;
      const g = h('div', { class: 'gutter', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize panels (drag; double-click to reset)', tabindex: '0', title: 'Drag to resize, double-click to reset' });
      sec.insertBefore(g, kids[1]);
      if (saved[sec.id]) sec.style.setProperty('--split', saved[sec.id] + 'fr');
      const apply = (fr) => { fr = Math.max(0.6, Math.min(6, fr)); sec.style.setProperty('--split', fr.toFixed(3) + 'fr'); return fr; };
      const store = (fr) => { const s = splitLoad(); s[sec.id] = fr; try { localStorage.setItem(SPLIT_KEY, JSON.stringify(s)); } catch (e) { /* storage unavailable */ } };
      let drag = null;
      g.addEventListener('pointerdown', (e) => { e.preventDefault(); g.setPointerCapture(e.pointerId); g.classList.add('drag'); const r = sec.getBoundingClientRect(); drag = { left: r.left + 14, width: r.width - 28 - 12 }; });
      g.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const x = e.clientX - drag.left, right = drag.width - x; if (right < 280 || x < 260) return;
        // left column is fr; right column has min 320 and grows as 1fr: ratio of widths
        drag.fr = apply(x / right);
        if (refreshers[active]) { cancelAnimationFrame(drag.raf); drag.raf = requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); }
      });
      const end = () => { if (!drag) return; g.classList.remove('drag'); if (drag.fr) store(drag.fr); drag = null; window.dispatchEvent(new Event('resize')); };
      g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
      g.addEventListener('dblclick', () => { sec.style.removeProperty('--split'); const s = splitLoad(); delete s[sec.id]; try { localStorage.setItem(SPLIT_KEY, JSON.stringify(s)); } catch (e) { /* storage unavailable */ } window.dispatchEvent(new Event('resize')); });
      g.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const cur = parseFloat(getComputedStyle(sec).getPropertyValue('--split')) || (sec.classList.contains('rays') ? 2.4 : 1.55);
        store(apply(cur * (e.key === 'ArrowRight' ? 1.08 : 1 / 1.08))); window.dispatchEvent(new Event('resize'));
      });
    }
  }

  // ── number fields: ↑/↓ nudge the last digit typed (Shift ×10, Alt ÷10) ──
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.ctrlKey || e.metaKey) return;
    if (!t || t.tagName !== 'INPUT' || t.type !== 'text' || t.inputMode !== 'decimal' || !t.closest('label.f, td')) return;
    const m = /^\s*(-?)(\d*)(?:[.,](\d*))?(?:e([+-]?\d+))?\s*$/i.exec(t.value);
    if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) return;
    e.preventDefault();
    const dec = m[3] !== undefined ? m[3].length : 0, ex = m[4] ? +m[4] : 0;
    let step = Math.pow(10, ex - dec); if (e.shiftKey) step *= 10; if (e.altKey) step /= 10;
    const v = parseLoc(t.value) + (e.key === 'ArrowUp' ? step : -step), nd = Math.max(0, dec - ex + (e.altKey ? 1 : 0));
    t.value = locNum(m[4] ? v.toExponential(Math.max(0, dec + (e.altKey ? 1 : 0))) : v.toFixed(Math.min(12, nd)));
    t.classList.add('nudged'); clearTimeout(t._nt); t._nt = setTimeout(() => t.classList.remove('nudged'), 450);
    // apply after a short pause so holding the key does not trace on every step
    clearTimeout(t._nc); t._nc = setTimeout(() => t.dispatchEvent(new Event('change', { bubbles: true })), 220);
  });

