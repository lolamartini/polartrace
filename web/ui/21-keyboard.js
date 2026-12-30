  // ═════════ KEYBOARD: one registry of commands and their shortcuts, editable ═════════
  // A shortcut is a combo ("Mod+Shift+Z", "?", "F") or a two-step sequence ("G L"). Mod is Ctrl, or ⌘ on a Mac.
  // Each command has up to two shortcuts. Only the user's changes are stored (localStorage polartrace.hotkeys),
  // so new defaults reach everyone who has not rebound that command.
  const HK_KEY = 'polartrace.hotkeys';
  const HK_RESERVED = ['Mod+W', 'Mod+T', 'Mod+N', 'Mod+Q', 'Mod+Shift+T', 'Mod+Shift+N', 'Mod+Shift+W', 'Mod+Tab', 'Mod+Shift+Tab', 'Mod+L', 'Mod+R', 'Mod+Shift+R', 'F5', 'F11', 'F12', 'Alt+F4', 'Mod+Shift+I', 'Mod+Shift+J', 'Mod+Shift+Q'];
  const HK_SCOPES = { global: 'Everywhere', lens: 'Lens tab', elem: 'Elements tab', ghost: 'Ghosts tab', opt: 'Optimize tab' };
  const hk = { pending: null, pendingT: 0, capturing: false, hoverPanel: null };
  function tabCycle(d) { const order = TAB_GROUPS.flatMap((x) => x[1]), i = order.indexOf(active); showTab(order[(i + d + order.length) % order.length]); }
  function hkPanel() {
    // the panel under the pointer, else the first panel with a picture on the active tab
    const sec = document.getElementById('tab-' + active); if (!sec) return null;
    if (hk.hoverPanel && sec.contains(hk.hoverPanel)) return hk.hoverPanel;
    return [...sec.querySelectorAll('.panel')].find((p) => p.querySelector('canvas, svg.plot, .view')) || sec.querySelector('.panel');
  }
  function hkFit() {
    if (active === 'lens') { lens.view.fit = true; drawLens(); }
    else if (active === 'elem') { el.cam.fit = true; elDraw3d(); }
    else if (active === 'ghost') { gh.view.fit = true; drawGhost(); }
    else toast('Fit works on the Lens, Elements, and Ghosts tabs.');
  }
  const lensView = (yaw, pitch) => { lens.view.yaw = yaw; lens.view.pitch = pitch; lens.view.fit = true; drawLens(); };
  const elToggle = (key) => { el[key] = !el[key]; if (key === 'section' || key === 'asm') { el.cache.clear(); el.cam.fit = true; } elDraw(); toast((key === 'asm' ? 'Assembly' : key === 'section' ? 'Section' : key === 'ortho' ? 'Orthographic' : key[0].toUpperCase() + key.slice(1)) + (el[key] ? ' on' : ' off'), 1200); };
  const TAB_KEYS = { lens: 'L', elem: 'E', rays: 'R', mat: 'D', coat: 'C', grat: 'G', spots: 'S', fast: 'Z', ana: 'A', pol: 'P', ghost: 'H', env: 'T', spec: 'Q', opt: 'O', tol: 'X', script: 'I', board: 'B', verify: 'V' };
  function hkCommands() {
    const C = [];
    const add = (id, label, group, keys, run, o) => C.push(Object.assign({ id, label, group, def: keys, run, scope: 'global', inputs: false }, o || {}));
    add('palette', 'Command palette', 'General', ['Mod+K', '/'], () => openPalette(), { inputs: true });
    add('stop', 'Stop background runs', 'General', ['Mod+.'], () => cancelWork(), { inputs: true });
    add('keys', 'Keyboard shortcuts', 'General', ['Mod+/'], () => showKeys(), { inputs: true });
    add('help', 'Help and getting started', 'General', ['?'], () => showHelp());
    add('examples', 'Examples gallery', 'General', ['Shift+E'], () => openGallery());
    add('assistant', 'Design assistant', 'General', ['Shift+A'], () => showAssistant());
    add('comments', 'Comments', 'General', ['Shift+C'], () => showComments());
    add('theme', 'Switch theme (system, light, dark)', 'General', ['Shift+T'], () => $('#themeBtn').click());
    add('rename', 'Rename the design', 'General', ['F2'], () => renameDesign());
    add('undo', 'Undo', 'Edit', ['Mod+Z'], () => histGo(-1));
    add('redo', 'Redo', 'Edit', ['Mod+Shift+Z', 'Mod+Y'], () => histGo(1));
    add('file.new', 'New design', 'File', ['Alt+N'], () => fileAction('new'));
    add('file.open', 'Open a design file', 'File', ['Mod+O'], () => { closeLayer(); fileAction('open'); }, { inputs: true });
    add('file.save', 'Save the design as a file', 'File', ['Mod+S'], () => { closeLayer(); fileAction('save'); }, { inputs: true });
    add('file.share', 'Share this design', 'File', ['Mod+Shift+S'], () => fileAction('share'), { inputs: true });
    add('file.recent', 'Recent designs', 'File', ['Shift+O'], () => showRecent());
    add('file.report', 'Design report', 'File', ['Shift+R'], () => fileAction('report'));
    add('file.versions', 'Version history', 'File', ['Shift+H'], () => fileAction('versions'));
    add('file.zmx', 'Import Zemax (.zmx)', 'File', [], () => fileAction('zmx'));
    add('file.export', 'Export for Python/CLI', 'File', [], () => fileAction('export'));
    add('file.step', 'Export CAD: STEP', 'File', [], () => fileAction('step'));
    add('file.cad', 'Export CAD (STEP, STL, 3MF, OBJ)…', 'File', [], () => fileAction('cad'));
    add('file.zmx', 'Export Zemax (.zmx)', 'File', [], () => fileAction('zmxout'));
    add('file.release', 'Release package (.zip)…', 'File', [], () => fileAction('release'));
    add('file.tutorials', 'Workflow tutorials', 'File', [], () => fileAction('tutorials'));
    add('nexttab', 'Next tab', 'Navigate', [']'], () => tabCycle(1));
    add('prevtab', 'Previous tab', 'Navigate', ['['], () => tabCycle(-1));
    const tn = TAB_NAME();
    for (const [gname, ids] of TAB_GROUPS) for (const id of ids) add('tab.' + id, 'Go to ' + tn[id], 'Navigate', TAB_KEYS[id] ? ['G ' + TAB_KEYS[id]] : [], () => showTab(id), { sub: gname });
    add('panel.max', 'Expand or restore the panel under the pointer', 'Panels', ['Shift+F'], () => { const p = hkPanel(); if (p) togglePanelMax(p); });
    add('panel.pin', 'Pin the panel under the pointer to the Board', 'Panels', ['Shift+P'], () => { const p = hkPanel(); if (p) pinPanel(p); });
    add('panel.png', 'Save the panel under the pointer as PNG', 'Panels', [], () => { const p = hkPanel(); const b = p && [...p.querySelectorAll('button')].find((x) => /^PNG$/.test(x.textContent.trim())); if (b) b.click(); else toast('This panel has no picture to save.'); });
    add('view.fit', 'Fit the view', 'View', ['F'], hkFit);
    add('glassmap', 'Glass map', 'View', ['G M'], () => { gm.mode = 'map'; showTab('mat'); });
    add('lens.side', 'Layout: side view', 'Lens', ['1'], () => lensView(0, 0), { scope: 'lens' });
    add('lens.top', 'Layout: top view', 'Lens', ['2'], () => lensView(0, Math.PI / 2), { scope: 'lens' });
    add('lens.3d', 'Layout: 3D view', 'Lens', ['3'], () => lensView(-0.7, 0.4), { scope: 'lens' });
    add('elem.front', 'Front view (along the axis)', 'Elements', ['1'], () => setCam(Math.PI, 0), { scope: 'elem' });
    add('elem.side', 'Side view', 'Elements', ['2'], () => setCam(-Math.PI / 2, 0), { scope: 'elem' });
    add('elem.top', 'Top view', 'Elements', ['3'], () => setCam(-Math.PI / 2, 1.5499), { scope: 'elem' });
    add('elem.iso', 'Iso view', 'Elements', ['4'], () => setCam(-0.95, 0.42), { scope: 'elem' });
    add('elem.mode', 'Cycle Glass, Opaque, Wireframe', 'Elements', ['M'], () => { const m = ['glass', 'solid', 'wire'], i = m.indexOf(el.mode); el.mode = m[(i + 1) % 3]; elDraw(); toast(['Glass', 'Opaque', 'Wireframe'][(i + 1) % 3], 1000); }, { scope: 'elem' });
    add('elem.glass', 'Glass (solid, transparent)', 'Elements', [], () => { el.mode = 'glass'; elDraw(); }, { scope: 'elem' });
    add('elem.solid', 'Opaque (solid, shaded)', 'Elements', [], () => { el.mode = 'solid'; elDraw(); }, { scope: 'elem' });
    add('elem.wire', 'Wireframe', 'Elements', [], () => { el.mode = 'wire'; elDraw(); }, { scope: 'elem' });
    add('elem.section', 'Section cut on or off', 'Elements', ['X'], () => elToggle('section'), { scope: 'elem' });
    add('elem.asm', 'Assembly on or off', 'Elements', ['B'], () => elToggle('asm'), { scope: 'elem' });
    add('elem.ortho', 'Orthographic on or off', 'Elements', ['O'], () => elToggle('ortho'), { scope: 'elem' });
    add('elem.edges', 'Edges on or off', 'Elements', ['E'], () => elToggle('edges'), { scope: 'elem' });
    add('elem.ca', 'Clear apertures on or off', 'Elements', [], () => elToggle('ca'), { scope: 'elem' });
    add('elem.grid', 'Grid on or off', 'Elements', [], () => elToggle('grid'), { scope: 'elem' });
    add('elem.rays', 'Rays on or off (assembly)', 'Elements', [], () => elToggle('rays'), { scope: 'elem' });
    add('elem.measure', 'Measure in the drawing', 'Elements', ['Shift+M'], () => { el.measure = !el.measure; el.mpts = []; elDraw(); }, { scope: 'elem' });
    add('elem.next', 'Next element', 'Elements', ['.'], () => { const n = elList().length; if (n) { el.sel = (el.sel + 1) % n; el.mpts = []; if (!el.asm) el.cam.fit = true; elDraw(); } }, { scope: 'elem' });
    add('elem.prev', 'Previous element', 'Elements', [','], () => { const n = elList().length; if (n) { el.sel = (el.sel - 1 + n) % n; el.mpts = []; if (!el.asm) el.cam.fit = true; elDraw(); } }, { scope: 'elem' });
    add('ghost.fit', 'Ghost layout: fit', 'Ghosts', [], () => { gh.view.fit = true; drawGhost(); }, { scope: 'ghost' });
    add('opt.run', 'Run the optimizer', 'Optimize', ['Mod+Enter'], () => runOpt(), { scope: 'opt', inputs: true });
    add('opt.stop', 'Stop the optimizer', 'Optimize', ['Escape'], () => { if (optUi.running) { optUi.stop = true; toast('Stopping…', 1200); } }, { scope: 'opt' });
    return C;
  }
  let HK = null;
  function hkLoad() { try { return JSON.parse(localStorage.getItem(HK_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function hkSaveUser(u) { try { if (Object.keys(u).length) localStorage.setItem(HK_KEY, JSON.stringify(u)); else localStorage.removeItem(HK_KEY); } catch (e) { /* storage unavailable */ } }
  function hkInit() { HK = hkCommands(); hkApply(); }
  function hkApply() {
    const u = hkLoad();
    for (const c of HK) c.keys = (Array.isArray(u[c.id]) ? u[c.id] : c.def).slice(0, 2).filter(Boolean);
    hkTitles();
  }
  const hkGet = (id) => (HK || []).find((c) => c.id === id);
  /** event → combo string, or null for a lone modifier */
  function hkCombo(e) {
    const k0 = e.key;
    if (!k0 || /^(Control|Shift|Alt|Meta|OS|Dead|Process|Unidentified)$/.test(k0)) return null;
    let k;
    if (/^Key[A-Z]$/.test(e.code) && (e.altKey || e.ctrlKey || e.metaKey || k0.length !== 1)) k = e.code.slice(3);
    else if (/^Digit\d$/.test(e.code) && (e.altKey || e.ctrlKey || e.metaKey)) k = e.code.slice(5);
    else if (k0 === ' ') k = 'Space';
    else if (k0.startsWith('Arrow')) k = k0.slice(5);
    else if (k0.length === 1) k = k0.toUpperCase();
    else k = k0;
    const sym = k0.length === 1 && !/[a-z0-9]/i.test(k0) && !e.ctrlKey && !e.metaKey && !e.altKey; // ?, [, … already carry Shift
    const p = [];
    if (e.ctrlKey || e.metaKey) p.push('Mod');
    if (e.altKey) p.push('Alt');
    if (e.shiftKey && !sym) p.push('Shift');
    p.push(k);
    return p.join('+');
  }
  function hkLabel(combo) {
    if (!combo) return '';
    const one = (c) => c.split('+').map((p) => p === 'Mod' ? MOD : p === 'Shift' ? '⇧' : p === 'Alt' ? (IS_MAC ? '⌥' : 'Alt') : p === 'Up' ? '↑' : p === 'Down' ? '↓' : p === 'Left' ? '←' : p === 'Right' ? '→' : p === 'Escape' ? 'Esc' : p === 'Enter' ? '↵' : p).join(IS_MAC ? '' : ' ');
    return combo.split(' ').map(one).join(' then ');
  }
  const hkKeyOf = (id) => { const c = hkGet(id); return c && c.keys[0] ? hkLabel(c.keys[0]) : null; };
  function hkTitles() {
    const t = [['#undoBtn', 'undo', 'Undo'], ['#redoBtn', 'redo', 'Redo'], ['#exBtn', 'examples', 'Examples'], ['#themeBtn', 'theme', 'Switch theme'], ['#helpBtn', 'help', 'Help'], ['#assistBtn', 'assistant', 'Design assistant'], ['#cmBtn', 'comments', 'Comments'], ['#cmdBtn', 'palette', 'Command palette']];
    for (const [sel, id, lab] of t) { const b = document.querySelector(sel); if (b) { const k = hkKeyOf(id); b.title = lab + (k ? ' (' + k + ')' : ''); } }
    for (const [, ids] of TAB_GROUPS) for (const id of ids) { const b = document.getElementById('tabbtn-' + id), k = hkKeyOf('tab.' + id); if (b) b.title = k ? 'Shortcut: ' + k : ''; }
    // the hints in the header and status bar follow the user's bindings
    for (const [sel, id] of [['#cmdKey', 'palette'], ['#sbKey', 'palette'], ['#sbKeysKey', 'keys']]) { const el = document.querySelector(sel), k = hkKeyOf(id); if (el) { el.textContent = k || '—'; el.parentElement && el.id === 'sbKeysKey' && (el.style.display = k ? '' : 'none'); } }
  }
  const hkScopeOk = (c) => c.scope === 'global' || c.scope === active;
  function hkFind(combo, editing) {
    const hit = (c) => c.keys.includes(combo) && hkScopeOk(c) && (!editing || c.inputs);
    return HK.find((c) => c.scope !== 'global' && hit(c)) || HK.find((c) => c.scope === 'global' && hit(c));
  }
  function hkPrefix(combo) { return HK.filter((c) => hkScopeOk(c)).some((c) => c.keys.some((k) => k.includes(' ') && k.split(' ')[0] === combo)); }
  function hkHint(prefix) {
    const opts = HK.filter((c) => hkScopeOk(c)).flatMap((c) => c.keys.filter((k) => k.split(' ')[0] === prefix && k.includes(' ')).map((k) => [k.split(' ')[1], c.label.replace(/^Go to /, '')]));
    toast(h('span', { class: 'hkhint' }, h('b', null, hkLabel(prefix) + ' then…'), ' ', ...opts.slice(0, 18).flatMap(([k, l]) => [h('kbd', null, k), ' ' + l + '  '])), 1600);
  }
  function hkDispatch(e) {
    if (hk.capturing || e.isComposing || e.repeat && !e.ctrlKey && !e.metaKey) return;
    const t = e.target, editing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !/^(checkbox|radio|range|button)$/.test(t.type));
    const combo = hkCombo(e); if (!combo) return;
    const plain = !/^(Mod|Alt)\+/.test(combo) && !/^F\d+$/.test(combo);
    if (editing && plain) { hk.pending = null; return; }
    const layer = document.querySelector('.modal, .cmdp');
    if (layer && !/^Mod\+/.test(combo)) return; // dialogs keep their own keys
    if (layer && document.querySelector('.modal') && combo !== 'Mod+/' && combo !== 'Mod+K') return;
    if (hk.pending) {
      const seq = hk.pending + ' ' + combo; hk.pending = null; clearTimeout(hk.pendingT);
      const c = hkFind(seq, editing);
      if (c) { e.preventDefault(); $('#toast').classList.remove('on'); c.run(); return; }
    }
    if (document.querySelector('.menu') && plain) return; // menus use their own arrows and Esc
    const c = hkFind(combo, editing);
    if (c && !(combo === 'Escape' && !(c.id === 'opt.stop' && optUi.running))) { e.preventDefault(); c.run(); return; }
    if (!editing && hkPrefix(combo)) { e.preventDefault(); hk.pending = combo; hkHint(combo); clearTimeout(hk.pendingT); hk.pendingT = setTimeout(() => { hk.pending = null; }, 1600); }
  }

  // ── the editor ──
  function hkConflicts(c, combo) {
    // another command that would answer the same keys where this one is active
    return HK.filter((o) => o !== c && (o.scope === c.scope || o.scope === 'global' || c.scope === 'global') && o.keys.some((k) => k === combo || k.split(' ')[0] === combo || combo.split(' ')[0] === k));
  }
  function hkSet(c, slot, combo, user) {
    const keys = c.keys.slice(); if (combo) keys[slot] = combo; else keys.splice(slot, 1);
    c.keys = [...new Set(keys.filter(Boolean))].slice(0, 2);
    const same = c.keys.length === c.def.length && c.keys.every((k, i) => k === c.def[i]);
    if (same) delete user[c.id]; else user[c.id] = c.keys.slice();
  }
  function showKeys() {
    const user = hkLoad(); let q = '', onlyChanged = false, capture = null;
    const msg = h('p', { class: 'hint', id: 'hk-msg', 'aria-live': 'polite' }, 'Click a shortcut to change it, then press the new keys. Two keys in a row (like G then L) make a sequence. Backspace clears; Esc cancels.');
    const list = h('div', { class: 'hklist', id: 'hk-list' });
    const commit = () => { hkSaveUser(user); hkTitles(); render(); };
    const startCapture = (c, slot, btn) => {
      if (capture) capture.stop();
      hk.capturing = true; btn.classList.add('rec'); btn.textContent = 'Press keys…';
      let first = null, timer = 0;
      const finish = (combo) => {
        stop();
        if (combo === null) { render(); return; }
        if (!combo) { hkSet(c, slot, null, user); msg.textContent = 'Cleared the shortcut for “' + c.label + '”.'; commit(); return; }
        if (HK_RESERVED.includes(combo.split(' ')[0])) { msg.textContent = hkLabel(combo) + ' belongs to the browser and cannot be used here. Try another.'; render(); return; }
        if (c.scope === 'global' && !/^(Mod|Alt)\+|^F\d+$/.test(combo.split(' ')[0]) && combo.split(' ')[0] === 'Escape') { msg.textContent = 'Esc closes dialogs and menus; pick another key.'; render(); return; }
        const cf = hkConflicts(c, combo);
        if (cf.length) {
          render();
          msg.replaceChildren(hkLabel(combo) + ' is already used by “' + cf.map((o) => o.label).join('”, “') + '”' + (cf.some((o) => o.scope !== c.scope) ? ' (' + cf.map((o) => HK_SCOPES[o.scope]).join(', ') + ')' : '') + '. ',
            h('button', { class: 'btn sm pri', type: 'button', id: 'hk-reassign', onclick: () => { for (const o of cf) { for (const k of o.keys.slice()) if (k === combo || k.split(' ')[0] === combo || combo.split(' ')[0] === k) hkSet(o, o.keys.indexOf(k), null, user); } hkSet(c, slot, combo, user); msg.textContent = 'Moved ' + hkLabel(combo) + ' to “' + c.label + '”.'; commit(); } }, 'Move it here'), ' ',
            h('button', { class: 'btn sm', type: 'button', onclick: () => { msg.textContent = 'Kept the shortcut where it was.'; } }, 'Keep it there'));
          return;
        }
        hkSet(c, slot, combo, user); msg.textContent = '“' + c.label + '”: ' + hkLabel(combo) + '.'; commit();
      };
      const onKey = (e) => {
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        if (e.key === 'Escape' && !first) { finish(null); return; }
        if ((e.key === 'Backspace' || e.key === 'Delete') && !first && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { finish(''); return; }
        const combo = hkCombo(e); if (!combo) return;
        if (first) { clearTimeout(timer); finish(first + ' ' + combo); return; }
        if (/^(Mod|Alt)\+/.test(combo) || /^F\d+$/.test(combo) || combo === 'Escape') { finish(combo); return; }
        first = combo; btn.textContent = hkLabel(combo) + ' …'; timer = setTimeout(() => finish(first), 900);
      };
      const stop = () => { clearTimeout(timer); window.removeEventListener('keydown', onKey, true); hk.capturing = false; capture = null; };
      window.addEventListener('keydown', onKey, true);
      capture = { stop };
    };
    const chip = (c, slot) => {
      const k = c.keys[slot];
      const b = h('button', { class: 'hkchip' + (k ? '' : ' none'), type: 'button', id: 'hk-' + c.id.replace(/\./g, '-') + '-' + slot, 'aria-label': (k ? 'Change ' + hkLabel(k) : 'Add a shortcut') + ' for ' + c.label }, k ? hkLabel(k) : slot && !c.keys[0] ? '' : '+ add');
      b.addEventListener('click', () => startCapture(c, slot, b));
      if (slot && !c.keys[0]) b.disabled = true;
      return b;
    };
    const render = () => {
      const ql = q.toLowerCase(), groups = new Map();
      for (const c of HK) {
        if (onlyChanged && !user[c.id]) continue;
        if (ql && !(c.label + ' ' + c.group + ' ' + c.keys.map(hkLabel).join(' ') + ' ' + c.keys.join(' ')).toLowerCase().includes(ql)) continue;
        if (!groups.has(c.group)) groups.set(c.group, []); groups.get(c.group).push(c);
      }
      list.replaceChildren(...(groups.size ? [...groups].map(([g, cs]) => h('section', null, h('h4', null, g, cs[0].scope !== 'global' ? h('span', { class: 'hint' }, ' · only on the ' + HK_SCOPES[cs[0].scope].replace(/ tab$/, '') + ' tab') : null),
        ...cs.map((c) => h('div', { class: 'hkrow' + (user[c.id] ? ' changed' : '') }, h('span', { class: 'hklab' }, c.label), chip(c, 0), chip(c, 1),
          h('button', { class: 'btn sm hkreset', type: 'button', title: 'Back to ' + (c.def.length ? c.def.map(hkLabel).join(' or ') : 'no shortcut'), disabled: user[c.id] ? null : 'disabled', 'aria-label': 'Reset ' + c.label, onclick: () => { delete user[c.id]; c.keys = c.def.slice(); msg.textContent = '“' + c.label + '” is back to its default.'; commit(); } }, 'Reset'))))) : [h('p', { class: 'hint' }, 'No command matches “' + q + '”.')]));
      const n = Object.keys(user).length; cnt.textContent = n ? n + ' changed' : 'all defaults';
    };
    const cnt = h('span', { class: 'hint' });
    const search = h('input', { type: 'search', placeholder: 'Find a command or a key…', 'aria-label': 'Find a command or a key', id: 'hk-q', style: 'flex:1;min-width:180px' });
    search.addEventListener('input', () => { q = search.value; render(); });
    const only = h('label', { class: 'ck' }, (() => { const c = h('input', { type: 'checkbox', id: 'hk-only' }); c.addEventListener('change', () => { onlyChanged = c.checked; render(); }); return c; })(), 'Changed only');
    const exportKeys = () => download('polartrace-shortcuts.json', 'application/json', JSON.stringify({ format: 'polartrace-shortcuts', keys: user }, null, 1));
    const importKeys = () => {
      const inp = h('input', { type: 'file', accept: '.json,application/json' });
      inp.addEventListener('change', async () => {
        try { const j = JSON.parse(await inp.files[0].text()), k = j.keys || j; if (typeof k !== 'object') throw new Error('no shortcuts in the file');
          for (const id of Object.keys(user)) delete user[id];
          for (const [id, v] of Object.entries(k)) if (hkGet(id) && Array.isArray(v)) user[id] = v.filter((x) => typeof x === 'string').slice(0, 2);
          hkSaveUser(user); hkApply(); render(); msg.textContent = 'Loaded ' + Object.keys(user).length + ' changed shortcuts.';
        } catch (e) { msg.textContent = 'Could not read that file: ' + e.message; }
      });
      inp.click();
    };
    const sheet = () => {
      const groups = new Map(); for (const c of HK) if (c.keys.length) { if (!groups.has(c.group)) groups.set(c.group, []); groups.get(c.group).push(c); }
      const esc3 = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const body = [...groups].map(([g, cs]) => '<section><h2>' + esc3(g) + (cs[0].scope !== 'global' ? ' <small>(' + esc3(HK_SCOPES[cs[0].scope]) + ')</small>' : '') + '</h2><table>' + cs.map((c) => '<tr><td>' + esc3(c.label) + '</td><td>' + c.keys.map((k) => '<kbd>' + esc3(hkLabel(k)) + '</kbd>').join(' or ') + '</td></tr>').join('') + '</table></section>').join('');
      const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Polartrace keyboard shortcuts</title><style>body{font:13px/1.45 system-ui,sans-serif;margin:24px;color:#16202c}main{columns:2 320px;column-gap:28px}section{break-inside:avoid;margin:0 0 14px}h1{font-size:20px}h2{font-size:14px;margin:0 0 4px;border-bottom:1px solid #d6dbe1;padding-bottom:2px}small{color:#6b7480;font-weight:400}table{width:100%;border-collapse:collapse}td{padding:2px 0}td:last-child{text-align:right;white-space:nowrap}kbd{font:12px ui-monospace,monospace;border:1px solid #c9d0d8;border-bottom-width:2px;border-radius:4px;padding:0 5px;background:#f6f8fa}@media print{body{margin:0}}</style></head><body><h1>Polartrace keyboard shortcuts</h1><main>' + body + '</main></body></html>';
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' })); const w = window.open(url, '_blank'); if (!w) download('polartrace-shortcuts.html', 'text/html', html); setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
    render();
    showDialog('Keyboard shortcuts', [
      h('div', { class: 'hktop' }, search, only, cnt),
      msg, list,
      h('div', { class: 'acts', style: 'margin-top:10px' },
        h('button', { class: 'btn', type: 'button', id: 'hk-resetall', onclick: () => { if (!Object.keys(user).length) return; for (const id of Object.keys(user)) delete user[id]; hkSaveUser(user); hkApply(); render(); msg.textContent = 'All shortcuts are back to their defaults.'; } }, 'Reset all'),
        h('button', { class: 'btn', type: 'button', id: 'hk-export', onclick: exportKeys }, 'Export'), h('button', { class: 'btn', type: 'button', id: 'hk-import', onclick: importKeys }, 'Import'),
        h('button', { class: 'btn', type: 'button', id: 'hk-sheet', onclick: sheet }, 'Printable cheat sheet')),
      h('p', { class: 'hint' }, 'Single-letter shortcuts are ignored while you type in a field. Tab shortcuts on the Lens and Elements tabs win over the same keys elsewhere. Shortcuts are kept in this browser.')], 'hk-dialog');
    const card = document.querySelector('#hk-dialog .card'); if (card) card.classList.add('wide');
    setTimeout(() => search.focus(), 30);
  }
  document.addEventListener('pointerover', (e) => { const p = e.target.closest && e.target.closest('.panel'); if (p) hk.hoverPanel = p; });

