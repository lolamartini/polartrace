  // ═════════ COMMENTS ON THE DESIGN ═════════
  const cmList = () => (Array.isArray(state.comments) ? state.comments : (state.comments = []));
  function cmTargets() {
    return [['Design', 'The whole design']].concat(state.rows.map((r, i) => ['S' + (i + 1), 'Surface ' + (i + 1) + (r.name ? ' · ' + r.name : '')]), TABS.filter(([t]) => t !== 'verify').map(([t, n]) => ['View: ' + n, 'The ' + n + ' view']));
  }
  function cmBadge() {
    const b = $('#cmBtn'); if (!b) return;
    const n = cmList().filter((c) => !c.resolved).length, k = b.querySelector('.cnt');
    if (k) k.textContent = n ? String(n) : '';
    b.title = n ? n + ' open comment' + (n > 1 ? 's' : '') : 'Comments';
  }
  function showComments(target) {
    const author = (() => { try { return localStorage.getItem('polartrace.author') || ''; } catch (e) { return ''; } })();
    let tgt = target || (active === 'lens' && lens.sel >= 0 ? 'S' + (lens.sel + 1) : 'View: ' + (TABS.find((t) => t[0] === active) || ['', 'Lens'])[1]);
    const list = h('div', { class: 'cmlist' });
    const render = () => {
      const L = cmList();
      list.replaceChildren(...(L.length ? L.map((c, i) => h('div', { class: 'cm' + (c.resolved ? ' done' : '') },
        h('div', { class: 'cmh' }, h('b', null, c.target), h('span', { class: 'hint' }, [c.author, c.time ? new Date(c.time).toLocaleString() : ''].filter(Boolean).join(' · ')),
          h('span', { style: 'flex:1' }),
          h('button', { class: 'btn sm', type: 'button', onclick: () => { c.resolved = !c.resolved; save(); markDirty(); render(); cmBadge(); } }, c.resolved ? 'Reopen' : 'Resolve'),
          h('button', { class: 'btn sm danger', type: 'button', 'aria-label': 'Delete comment', onclick: () => { L.splice(i, 1); save(); markDirty(); render(); cmBadge(); } }, '×')),
        h('p', null, c.text))) : [h('p', { class: 'hint' }, 'No comments yet. Comments are kept in the design: they travel with saved files and shared links and can be printed in the design report.')]));
    };
    const ta = h('textarea', { class: 'in', id: 'cm-text', rows: 3, placeholder: 'Write a comment…', style: 'width:100%;box-sizing:border-box' });
    const tsel = select('On', tgt, cmTargets(), (x) => { tgt = x; }, 'cm-target');
    const who = field('Your name', author, (v) => { try { localStorage.setItem('polartrace.author', String(v || '')); } catch (e) { /* storage unavailable */ } }, { text: true, id: 'cm-author' });
    const add = () => {
      const t = ta.value.trim(); if (!t) return;
      const a = (() => { try { return localStorage.getItem('polartrace.author') || ''; } catch (e) { return ''; } })();
      cmList().push({ id: Date.now().toString(36), target: tgt, text: t, author: a, time: new Date().toISOString(), resolved: false });
      ta.value = ''; save(); markDirty(); histRecord(); render(); cmBadge();
    };
    ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); add(); } });
    render();
    showDialog('Comments', [list, h('div', { class: 'form', style: 'margin-top:10px' }, tsel, who), ta, h('div', { class: 'acts', style: 'margin-top:8px;justify-content:flex-end' }, h('button', { class: 'btn pri', type: 'button', id: 'cm-add', onclick: add }, 'Add comment'))], 'cm-dlg');
    setTimeout(() => ta.focus(), 30);
  }

  // ═════════ NOTEBOOK (Script tab) ═════════
  // state.notebook = { cells: [{ kind: 'code' | 'text', src }], live }. All code cells run in order in one worker, so later cells see earlier variables.
  const NB_START = [
    { kind: 'text', src: '# Notebook\nCells run top to bottom in one scope. **Live** re-runs the whole notebook after every design edit. Use `pt.call`, `pt.req`, `print`, `table`, and `plot` as in a script.' },
    { kind: 'code', src: 'const fo = pt.call(pt.req("first_order"));\nprint("EFL", fo.efl.toFixed(3), "mm");' },
    { kind: 'code', src: '// RMS spot against the image distance\nconst p = pt.design.prescription, k = p.rows.length - 2, t0 = p.rows[k].thickness;\nconst x = [], y = [];\nfor (let d = -2; d <= 2.0001; d += 0.1) {\n  const q = JSON.parse(JSON.stringify(p)); q.rows[k].thickness = t0 + d;\n  const s = pt.call(pt.req("spots", { prescription: q }));\n  x.push(+d.toFixed(3)); y.push(1000 * s.fields[0].rms);\n}\nplot({ x, xlabel: "Change of the image distance (mm)", series: [{ name: "RMS spot (µm)", y }] });' },
    { kind: 'text', src: 'Results update when the design changes if **Live** is on. **Export HTML** writes the notebook with its outputs as one page.' },
  ];
  const nb = { running: false, worker: null, out: {}, cur: -1, t0: 0, errCell: -1 };
  const nbState = () => { if (!state.notebook || !Array.isArray(state.notebook.cells)) state.notebook = { cells: clone(NB_START), live: false }; return state.notebook; };
  function nbMd(src) {
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const inl = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>');
    return src.split(/\n{2,}/).map((b) => {
      const lines = b.split('\n'), m = lines[0].match(/^(#{1,3})\s+(.*)$/);
      const rest = (m ? lines.slice(1) : lines).join('\n').trim();
      return (m ? '<h' + (m[1].length + 2) + '>' + inl(m[2]) + '</h' + (m[1].length + 2) + '>' : '') + (rest ? '<p>' + inl(rest).replace(/\n/g, '<br>') + '</p>' : '');
    }).join('');
  }
  function nbRun() {
    if (nb.running) { if (nb.worker) nb.worker.terminate(); nb.worker = null; nb.running = false; }
    const N = nbState(), d = traceReq('x', {}); delete d.cmd;
    const code = N.cells.map((c, k) => (c.kind === 'code' ? '__cell(' + k + ');\n' + c.src + '\n' : '')).join('');
    const glue = [
      'self.onmessage = function (e) {',
      '  var d = e.data, out = function (m) { self.postMessage(m); }, cp = function (x) { return JSON.parse(JSON.stringify(x)); };',
      '  var pt = { design: d.design,',
      '    call: function (r) { var o = self.PTEngineJS.call(cp(r)); if (o && typeof o.error === "string") throw new Error(o.error); return o; },',
      '    req: function (cmd, extra) { var b = cp(d.design); b.cmd = cmd; if (extra) for (var k in extra) b[k] = extra[k]; return b; },',
      '    setDesign: function (p) { out({ kind: "design", prescription: cp(p) }); }, progress: function () {},',
      '    gpu: self.PTGpu ? { traceBatch: self.PTGpu.traceBatch, info: self.PTGpu.info, probe: self.PTGpu.probe, available: self.PTGpu.available } : null };',
      '  var fmt = function (x) { return typeof x === "string" ? x : typeof x === "number" ? String(x) : JSON.stringify(x, null, 1); };',
      '  var print = function () { out({ kind: "print", text: Array.prototype.map.call(arguments, fmt).join(" ") }); };',
      '  var table = function (rows, cols) { out({ kind: "table", rows: cp(rows), cols: cols || null }); };',
      '  var plot = function (spec) { out({ kind: "plot", spec: cp(spec) }); };',
      '  var __cell = function (k) { out({ kind: "cell", k: k }); };',
      '  var t0 = performance.now();',
      '  var fail = function (x) { out({ kind: "error", text: String(x && x.message ? x.message : x) }); };',
      '  // an async function, so that a cell can await (pt.gpu); cells without await run as before',
      '  var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;',
      '  try { new AsyncFunction("pt", "print", "table", "plot", "__cell", "\\"use strict\\";\\n" + d.code)(pt, print, table, plot, __cell).then(function () { out({ kind: "done", ms: performance.now() - t0 }); }, fail); }',
      '  catch (x) { fail(x); }',
      '};'].join('\n');
    let w;
    try { w = new Worker(URL.createObjectURL(new Blob([workerSource() + gpuWorkerSource() + '\n' + glue], { type: 'text/javascript' }))); } catch (e) { toast('The notebook needs Web Workers: ' + e.message); return; }
    nb.worker = w; nb.running = true; nb.out = {}; nb.cur = -1; nb.errCell = -1; nb.t0 = performance.now();
    $('#scrStatus').textContent = 'running the notebook…';
    w.onmessage = (e) => {
      const m = e.data;
      if (m.kind === 'cell') { nb.cur = m.k; nb.out[m.k] = []; return; }
      if (m.kind === 'done' || m.kind === 'error') {
        if (m.kind === 'error') { nb.errCell = nb.cur; (nb.out[nb.cur] = nb.out[nb.cur] || []).push(m); }
        nb.running = false; w.terminate(); nb.worker = null; $('#scrStatus').textContent = m.kind === 'done' ? 'notebook ran in ' + (m.ms / 1000).toFixed(2) + ' s' : 'error in cell ' + (nb.cur + 1); renderNotebook(); return;
      }
      if (nb.cur >= 0) (nb.out[nb.cur] = nb.out[nb.cur] || []).push(m);
    };
    w.onerror = (e) => { e.preventDefault(); nb.running = false; nb.worker = null; (nb.out[nb.cur] = nb.out[nb.cur] || []).push({ kind: 'error', text: e.message || 'error' }); renderNotebook(); };
    w.postMessage({ code, design: d });
  }
  function nbOutputNodes(list, k) {
    const pal = stC(), nodes = [];
    (list || []).forEach((m, j) => {
      if (m.kind === 'print') nodes.push(h('pre', { class: 'nbo' }, m.text));
      else if (m.kind === 'error') nodes.push(h('pre', { class: 'nbo', style: 'color:var(--bad)' }, m.text));
      else if (m.kind === 'table') { const cols = m.cols || (m.rows.length && !Array.isArray(m.rows[0]) ? Object.keys(m.rows[0]) : (m.rows[0] || []).map((_, i) => String(i + 1))); nodes.push(stTable(cols, m.rows.slice(0, 500).map((r) => (Array.isArray(r) ? r : cols.map((c) => r[c])).map((v) => (typeof v === 'number' ? num(v, 6) : v === null || v === undefined ? '' : String(v)))))); }
      else if (m.kind === 'plot') { const cv = h('canvas', { 'aria-label': m.spec.ylabel || 'plot' }); nodes.push(h('div', { class: 'chartbox', style: 'height:240px' }, cv)); requestAnimationFrame(() => { try { lineChart(cv, { x: m.spec.x, xlabel: m.spec.xlabel || '', series: (m.spec.series || []).map((s, i) => ({ name: s.name || '', y: s.y, color: s.color || pal[i % pal.length] })) }); } catch (e) { /* bad plot */ } }); }
      else if (m.kind === 'design') nodes.push(h('button', { class: 'btn sm pri', type: 'button', id: 'nb-use-' + k + '-' + j, onclick: () => scriptUseDesign(m.prescription) }, 'Use this design'));
    });
    return nodes;
  }
  function renderNotebook() {
    const box = $('#nbBox'); if (!box) return;
    const N = nbState();
    const cells = N.cells.map((c, k) => {
      const tools = h('div', { class: 'nbt' },
        h('span', { class: 'hint' }, c.kind === 'code' ? '[' + (k + 1) + ']' : 'Text'),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Move up', disabled: k === 0 ? 'disabled' : null, onclick: () => { N.cells.splice(k - 1, 0, N.cells.splice(k, 1)[0]); save(); renderNotebook(); } }, '↑'),
        h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Move down', disabled: k === N.cells.length - 1 ? 'disabled' : null, onclick: () => { N.cells.splice(k + 1, 0, N.cells.splice(k, 1)[0]); save(); renderNotebook(); } }, '↓'),
        h('button', { class: 'btn sm danger', type: 'button', 'aria-label': 'Delete cell', onclick: () => { N.cells.splice(k, 1); save(); renderNotebook(); } }, '×'));
      if (c.kind === 'text' && !c.editing) {
        const div = h('div', { class: 'nbmd prose', ondblclick: () => { c.editing = true; renderNotebook(); } }); div.innerHTML = nbMd(c.src);
        return h('div', { class: 'nbc text' }, tools, div);
      }
      const ta = h('textarea', { class: 'in nbsrc', spellcheck: 'false', rows: Math.max(2, Math.min(18, c.src.split('\n').length + 1)), 'aria-label': 'Cell ' + (k + 1) }, c.src);
      ta.addEventListener('input', () => { c.src = ta.value; save(); markDirty(); });
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey || e.shiftKey) && e.key === 'Enter') { e.preventDefault(); if (c.kind === 'text') { c.editing = false; delete c.editing; renderNotebook(); } else nbRun(); }
        if (e.key === 'Tab') { e.preventDefault(); const s0 = ta.selectionStart; ta.value = ta.value.slice(0, s0) + '  ' + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = s0 + 2; c.src = ta.value; save(); }
      });
      if (c.kind === 'text') ta.addEventListener('blur', () => { delete c.editing; renderNotebook(); });
      return h('div', { class: 'nbc' + (nb.errCell === k ? ' err' : '') }, tools, ta, c.kind === 'code' ? h('div', { class: 'nbout' }, ...nbOutputNodes(nb.out[k], k)) : null);
    });
    box.replaceChildren(...cells,
      h('div', { class: 'acts', style: 'margin-top:6px' },
        h('button', { class: 'btn sm', type: 'button', id: 'nb-addc', onclick: () => { N.cells.push({ kind: 'code', src: '' }); save(); renderNotebook(); } }, '+ Code cell'),
        h('button', { class: 'btn sm', type: 'button', id: 'nb-addt', onclick: () => { N.cells.push({ kind: 'text', src: 'Notes', editing: true }); save(); renderNotebook(); } }, '+ Text cell')));
  }
  function nbExport() {
    const N = nbState(), esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const svgPlot = (sp) => {
      const W = 560, H = 240, ml = 50, mr = 10, mt = 10, mb = 34, x = sp.x || [], ser = sp.series || [], ys = ser.flatMap((s) => s.y).filter(Number.isFinite);
      if (!x.length || !ys.length) return '';
      const x0 = Math.min(...x), x1 = Math.max(...x), y0 = Math.min(...ys), y1 = Math.max(...ys) > y0 ? Math.max(...ys) : y0 + 1;
      const px = (v) => ml + (v - x0) / (x1 - x0 || 1) * (W - ml - mr), py = (v) => mt + (1 - (v - y0) / (y1 - y0)) * (H - mt - mb), pal = ['#2a6fdb', '#eb6834', '#1baf7a', '#eda100'];
      let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="max-width:100%;font:10px sans-serif"><rect x="' + ml + '" y="' + mt + '" width="' + (W - ml - mr) + '" height="' + (H - mt - mb) + '" fill="none" stroke="#ccc"/>';
      s += '<text x="' + (ml - 4) + '" y="' + (mt + 8) + '" text-anchor="end">' + +y1.toPrecision(4) + '</text><text x="' + (ml - 4) + '" y="' + (H - mb) + '" text-anchor="end">' + +y0.toPrecision(4) + '</text>';
      s += '<text x="' + ml + '" y="' + (H - mb + 14) + '">' + +x0.toPrecision(4) + '</text><text x="' + (W - mr) + '" y="' + (H - mb + 14) + '" text-anchor="end">' + +x1.toPrecision(4) + '</text><text x="' + (W / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + esc(sp.xlabel || '') + '</text>';
      ser.forEach((q, i) => { const pts = x.map((v, k) => (Number.isFinite(q.y[k]) ? px(v).toFixed(1) + ',' + py(q.y[k]).toFixed(1) : null)).filter(Boolean).join(' '); s += '<polyline fill="none" stroke="' + pal[i % 4] + '" stroke-width="2" points="' + pts + '"/><text x="' + (ml + 8) + '" y="' + (mt + 14 + 12 * i) + '" fill="' + pal[i % 4] + '">' + esc(q.name || '') + '</text>'; });
      return s + '</svg>';
    };
    const outHtml = (list) => (list || []).map((m) => (m.kind === 'print' ? '<pre>' + esc(m.text) + '</pre>' : m.kind === 'error' ? '<pre class="err">' + esc(m.text) + '</pre>' : m.kind === 'plot' ? svgPlot(m.spec) : m.kind === 'table' ? (() => { const cols = m.cols || (m.rows.length && !Array.isArray(m.rows[0]) ? Object.keys(m.rows[0]) : []); return '<table><tr>' + cols.map((c) => '<th>' + esc(c) + '</th>').join('') + '</tr>' + m.rows.slice(0, 500).map((r) => '<tr>' + (Array.isArray(r) ? r : cols.map((c) => r[c])).map((v) => '<td>' + esc(typeof v === 'number' ? +v.toPrecision(6) : v === undefined || v === null ? '' : v) + '</td>').join('') + '</tr>').join('') + '</table>'; })() : '')).join('');
    const body = N.cells.map((c, k) => (c.kind === 'text' ? '<div class="md">' + nbMd(c.src) + '</div>' : '<div class="cell"><pre class="src">' + esc(c.src) + '</pre>' + outHtml(nb.out[k]) + '</div>')).join('\n');
    const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + esc((state.name || 'Design') + ' notebook') + '</title><style>body{font:14px/1.5 system-ui,sans-serif;max-width:860px;margin:24px auto;padding:0 20px;color:#16202c}pre{white-space:pre-wrap;font:12px ui-monospace,monospace;margin:4px 0}.src{background:#f3f5f8;border:1px solid #dde2e8;border-radius:6px;padding:8px}.err{color:#c62828}table{border-collapse:collapse;font-size:12px;margin:6px 0}td,th{border-bottom:1px solid #e2e6eb;padding:2px 8px;text-align:right}.cell{margin:14px 0}</style></head><body><h1>' + esc(state.name || 'Design') + ' · notebook</h1><p style="color:#6b7480">Polartrace, ' + new Date().toLocaleString() + '</p>' + body + '</body></html>';
    download(fileStem() + '_notebook.html', 'text/html', html);
  }
  // live re-run after design edits (only while the notebook is shown)
  function nbLive() { const N = state && state.notebook; if (!N || !N.live || active !== 'script' || scrMode() !== 'nb') return; clearTimeout(nbLive.t); nbLive.t = setTimeout(nbRun, 500); }
  const scrMode = () => (state && state.scriptMode === 'nb' ? 'nb' : 'script');

  // ═════════ BOARD: pinned views from any design, side by side ═════════
  // Each tile = a picture of a panel, the numbers shown with it, where it came from and a copy of the design.
  // Kept in this browser (IndexedDB, falling back to memory), apart from any design.
  const board = { tiles: [], loaded: false, filter: '', design: '', cmp: null };
  const BOARD_MAX = 60;
  const idb = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res) => {
      try {
        const r = indexedDB.open('polartrace', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('kv'); };
        r.onsuccess = () => res(r.result); r.onerror = () => res(null);
      } catch (e) { res(null); }
    }));
    const tx = async (mode, fn) => { const db = await open(); if (!db) return null; return new Promise((res) => { try { const t = db.transaction('kv', mode), s = t.objectStore('kv'), q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => res(null); } catch (e) { res(null); } }); };
    return { get: (k) => tx('readonly', (s) => s.get(k)), set: (k, v) => tx('readwrite', (s) => s.put(v, k)) };
  })();
  async function boardLoad() { if (board.loaded) return; board.loaded = true; const t = await idb.get('board'); if (Array.isArray(t)) board.tiles = t; boardBadge(); }
  function boardSave() { idb.set('board', board.tiles); boardBadge(); }
  function boardBadge() { const b = $('#tabbtn-board'); if (b) b.textContent = board.tiles.length ? 'Board ' + board.tiles.length : 'Board'; }
  function viewLabel(sec) {
    const tabName = (TABS.find((t) => t[0] === active) || ['', ''])[1];
    const sel = sec && sec.querySelector('h2 select');
    return sel && sel.selectedOptions[0] ? tabName + ' · ' + sel.selectedOptions[0].textContent : tabName;
  }
  async function pinPanel(p) {
    const cvs = [...p.querySelectorAll('canvas')].filter((c) => c.width > 20 && c.offsetParent !== null);
    if (!cvs.length) { toast(p.querySelector('table') ? 'The Board keeps pictures, and this view is a table: use its CSV button to keep the numbers' : 'Nothing to pin here yet'); return; }
    await boardLoad();
    const W = Math.max(...cvs.map((c) => c.width)), H = cvs.reduce((t, c) => t + c.height, 0), k = Math.min(1, 1400 / W), out = document.createElement('canvas');
    out.width = Math.round(W * k); out.height = Math.round(H * k);
    const g = out.getContext('2d'); g.fillStyle = css('--surf') || '#fff'; g.fillRect(0, 0, out.width, out.height);
    let y = 0; for (const c of cvs) { g.drawImage(c, 0, y, c.width * k, c.height * k); y += c.height * k; }
    let img = out.toDataURL('image/webp', 0.86); if (!img.startsWith('data:image/webp')) img = out.toDataURL('image/png');
    const sec = p.closest('section.tab'), stats = sec ? [...sec.querySelectorAll('.tiles .tile')].slice(0, 6).map((t) => [...t.children].map((c) => c.textContent.trim())) : [];
    const d = clone(state); delete d.versions;
    const hsel = [...p.querySelectorAll('h2 select')].map((x) => (x.selectedOptions[0] ? x.selectedOptions[0].textContent : '')).filter(Boolean);
    board.tiles.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), title: hsel.length ? hsel.join(' · ') : panelTitle(p), view: viewLabel(sec), tab: active, design: state.name || 'Untitled', time: new Date().toISOString(), img, w: out.width, h: out.height, stats, note: '', wide: false, snap: d });
    if (board.tiles.length > BOARD_MAX) board.tiles.length = BOARD_MAX;
    boardSave();
    toast('Pinned to the Board (' + board.tiles.length + ')');
  }
  function buildBoard() {
    return h('section', { class: 'tab', id: 'tab-board' },
      h('div', { class: 'boardbar' }, h('div', { class: 'acts', id: 'boardActs' }), h('span', { class: 'status', id: 'boardStatus' })),
      h('div', { class: 'boardgrid', id: 'boardGrid' }));
  }
  function boardShown() {
    const q = board.filter.trim().toLowerCase();
    return board.tiles.filter((t) => (!board.design || t.design === board.design) && (!q || (t.title + ' ' + t.view + ' ' + t.design + ' ' + t.note).toLowerCase().includes(q)));
  }
  async function renderBoard() {
    await boardLoad();
    const acts = $('#boardActs'), grid = $('#boardGrid'); if (!acts) return;
    const designs = [...new Set(board.tiles.map((t) => t.design))];
    const search = h('input', { type: 'search', class: 'in', id: 'board-q', placeholder: 'Filter by view, design, or note', value: board.filter, style: 'min-width:220px' });
    search.addEventListener('input', () => { board.filter = search.value; drawBoardGrid(); });
    const picked = board.tiles.filter((t) => t.pick);
    acts.replaceChildren(
      search,
      select('', board.design, [['', 'All designs']].concat(designs.map((d) => [d, d])), (v) => { board.design = v; drawBoardGrid(); }, 'board-design'),
      h('button', { class: 'btn pri', type: 'button', id: 'board-cmp', disabled: picked.length >= 2 ? null : 'disabled', onclick: boardCompare }, picked.length >= 2 ? 'Compare ' + picked.length : 'Compare (tick 2 or more)'),
      h('button', { class: 'btn', type: 'button', id: 'board-export', disabled: board.tiles.length ? null : 'disabled', onclick: boardExport }, 'Export board'),
      h('button', { class: 'btn danger', type: 'button', id: 'board-clear', disabled: board.tiles.length ? null : 'disabled', onclick: () => { if (!confirm('Remove all ' + board.tiles.length + ' pinned views?')) return; board.tiles = []; boardSave(); renderBoard(); } }, 'Clear'));
    $('#boardStatus').textContent = board.tiles.length ? board.tiles.length + ' pinned · kept in this browser' : '';
    drawBoardGrid();
  }
  function drawBoardGrid() {
    const grid = $('#boardGrid'); if (!grid) return;
    const shown = boardShown();
    if (!board.tiles.length) {
      grid.replaceChildren(h('div', { class: 'boardempty' }, h('h3', null, 'Pin views here to compare them'),
        h('p', null, 'Press Pin in the header of any picture (spots, MTF, a pupil map, a thermal sweep…). Load other examples or versions and pin the same views; they collect here side by side, with their numbers and the design they came from.'),
        h('p', { class: 'hint' }, 'Tick two or more tiles and press Compare for a full-size side-by-side view. Open this design brings a tile’s design back. Export board writes one HTML page for a review.')));
      return;
    }
    let drag = null;
    grid.replaceChildren(...shown.map((t) => {
      const i = board.tiles.indexOf(t);
      const note = h('textarea', { class: 'in bnote', rows: 1, placeholder: 'Add a note…', 'aria-label': 'Note on ' + t.title }, t.note || '');
      note.addEventListener('change', () => { t.note = note.value; boardSave(); });
      const pick = h('input', { type: 'checkbox', 'aria-label': 'Compare this tile', title: 'Compare' }); pick.checked = !!t.pick;
      pick.addEventListener('change', () => { t.pick = pick.checked; boardSave(); renderBoard(); });
      const card = h('article', { class: 'btile' + (t.wide ? ' wide' : '') + (t.pick ? ' picked' : ''), draggable: 'true' },
        h('header', null, h('label', { class: 'bpick' }, pick), h('div', { class: 'bt' }, h('b', null, t.title), h('span', null, t.design + ' · ' + t.view)),
          h('button', { class: 'xb', type: 'button', title: t.wide ? 'Make narrow' : 'Make wide', 'aria-label': 'Toggle width', onclick: () => { t.wide = !t.wide; boardSave(); drawBoardGrid(); } }, t.wide ? '⇤' : '⇔'),
          h('button', { class: 'xb', type: 'button', title: 'Remove', 'aria-label': 'Remove tile', onclick: () => { board.tiles.splice(i, 1); boardSave(); renderBoard(); } }, '×')),
        h('button', { class: 'bimg', type: 'button', 'aria-label': 'Show ' + t.title + ' full size', onclick: () => boardZoom([t]) }, h('img', { src: t.img, alt: t.title + ', ' + t.design, loading: 'lazy' })),
        t.stats && t.stats.length ? h('div', { class: 'bstats' }, t.stats.slice(0, 4).map((s) => h('div', null, h('span', null, s[0]), h('b', null, s[1]), h('i', null, s[2] || '')))) : null,
        note,
        h('footer', null, h('span', { class: 'hint' }, new Date(t.time).toLocaleString()), h('span', { style: 'flex:1' }),
          h('button', { class: 'btn sm', type: 'button', onclick: () => boardOpen(t) }, 'Open this design')));
      card.addEventListener('dragstart', (e) => { drag = t; card.classList.add('drag'); try { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; } catch (x) { /* ignore */ } });
      card.addEventListener('dragend', () => { card.classList.remove('drag'); drag = null; });
      card.addEventListener('dragover', (e) => { if (drag && drag !== t) { e.preventDefault(); card.classList.add('over'); } });
      card.addEventListener('dragleave', () => card.classList.remove('over'));
      card.addEventListener('drop', (e) => { e.preventDefault(); card.classList.remove('over'); if (!drag || drag === t) return; const a = board.tiles.indexOf(drag); board.tiles.splice(a, 1); board.tiles.splice(board.tiles.indexOf(t), 0, drag); boardSave(); drawBoardGrid(); });
      return card;
    }));
  }
  function boardCompare() { const L = board.tiles.filter((t) => t.pick); if (L.length >= 2) boardZoom(L); }
  function boardZoom(L) {
    const labels = [];
    for (const t of L) for (const s of t.stats || []) if (!labels.includes(s[0])) labels.push(s[0]);
    const tbl = labels.length && L.length > 1 ? h('div', { class: 'rtable', style: 'margin-top:12px' }, h('table', null,
      h('thead', null, h('tr', null, h('th', { style: 'text-align:left' }, ''), L.map((t) => h('th', null, t.design + ' · ' + t.title)))),
      h('tbody', null, labels.map((lab) => h('tr', null, h('td', { style: 'text-align:left' }, lab), L.map((t) => { const s = (t.stats || []).find((x) => x[0] === lab); return h('td', null, s ? s[1] + (s[2] && s[2].length < 14 ? ' ' + s[2] : '') : '—'); })))))) : null;
    const old = document.getElementById('board-cmp-dlg'); if (old) old.remove();
    showDialog(L.length > 1 ? 'Compare ' + L.length + ' views' : L[0].title + ' · ' + L[0].design, [
      h('div', { class: 'bcmp', style: 'grid-template-columns:repeat(' + Math.min(L.length, 3) + ',minmax(0,1fr))' }, L.map((t) => h('figure', null, h('img', { src: t.img, alt: t.title }), h('figcaption', null, h('b', null, t.design), ' · ' + t.view + (t.note ? ' — ' + t.note : ''))))),
      tbl].filter(Boolean), 'board-cmp-dlg');
    const m = document.getElementById('board-cmp-dlg'); if (m) m.querySelector('.card').classList.add('wide');
  }
  function boardOpen(t) {
    if (!t.snap) { toast('This tile has no design copy'); return; }
    snapshot('Before opening a pinned design', true);
    const keep = state.versions, st = clone(t.snap); st.versions = keep;
    try { adopt(st, 'Opened “' + t.design + '” from the Board (the previous design is in the version history)'); showTab(t.tab && TABS.some((x) => x[0] === t.tab) ? t.tab : 'lens'); } catch (e) { toast('Could not open: ' + e.message); }
  }
  function boardExport() {
    const esc = (s) => String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const tiles = boardShown().map((t) => '<article' + (t.wide ? ' class="wide"' : '') + '><h3>' + esc(t.title) + '</h3><p class="m">' + esc(t.design) + ' · ' + esc(t.view) + ' · ' + esc(new Date(t.time).toLocaleString()) + '</p><img src="' + t.img + '" alt="' + esc(t.title) + '">'
      + (t.stats && t.stats.length ? '<dl>' + t.stats.map((s) => '<div><dt>' + esc(s[0]) + '</dt><dd>' + esc(s[1]) + ' <small>' + esc(s[2]) + '</small></dd></div>').join('') + '</dl>' : '') + (t.note ? '<p class="n">' + esc(t.note) + '</p>' : '') + '</article>').join('\n');
    const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Polartrace board</title><style>body{font:14px/1.5 system-ui,sans-serif;margin:24px;background:#f4f6f9;color:#16202c}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:16px}article{background:#fff;border:1px solid #dde2e8;border-radius:10px;padding:12px}article.wide{grid-column:span 2}h3{margin:0}.m{color:#6b7480;margin:2px 0 8px}img{width:100%;border-radius:6px;border:1px solid #e3e7ec}dl{display:flex;flex-wrap:wrap;gap:6px 18px;margin:8px 0 0}dt{color:#6b7480;font-size:12px}dd{margin:0;font-weight:600}small{font-weight:400;color:#6b7480}.n{margin:8px 0 0;font-style:italic}@media(max-width:900px){article.wide{grid-column:auto}}</style></head><body><h1>Polartrace board</h1><p style="color:#6b7480">' + boardShown().length + ' views · Polartrace · ' + new Date().toLocaleString() + '</p><main>' + tiles + '</main></body></html>';
    download('polartrace-board.html', 'text/html', html);
  }
  refreshers.board = () => renderBoard();

