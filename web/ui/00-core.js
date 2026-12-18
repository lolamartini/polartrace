/* Polartrace Workbench UI. Talks to the engine only through engine.call(request). */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  // replaceChildren / append would turn a null (an optional child left out) into the text "null"
  for (const P of [Element.prototype, DocumentFragment.prototype]) for (const m of ['replaceChildren', 'append', 'prepend']) { const f = P[m]; if (f && !f._pt) { const g = function (...k) { return f.apply(this, k.filter((x) => x != null && x !== false)); }; g._pt = true; P[m] = g; } }
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const kid of kids.flat(3)) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return e;
  }
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  function toast(msg, ms, action) {
    const t = $('#toast'); t.replaceChildren(msg);
    if (action) t.append(h('button', { type: 'button', class: 'tact', onclick: () => { t.classList.remove('on'); action[1](); } }, action[0]));
    t.classList.toggle('act', !!action); t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms || 2600);
  }
  // ── units and number format: lengths in mm or inches, decimal point or comma (kept in this browser) ──
  const UNITS = (() => { try { return Object.assign({ len: 'mm', dec: 'auto' }, JSON.parse(localStorage.getItem('polartrace.units') || '{}')); } catch (e) { return { len: 'mm', dec: 'auto' }; } })();
  let DEC = '.';
  function unitsApply() { DEC = UNITS.dec === 'auto' ? ((1.5).toLocaleString(navigator.language || undefined).includes(',') ? ',' : '.') : UNITS.dec; document.documentElement.dataset.len = UNITS.len; }
  unitsApply();
  const INCH = () => UNITS.len === 'in';
  const locNum = (s) => (DEC === ',' ? String(s).replace(/\./g, ',') : String(s));
  /** a typed number: accepts a decimal comma when there is no point, and a Unicode minus */
  const parseLoc = (t) => { let x = String(t).trim().replace(/−/g, '-').replace(/\s/g, ''); if (x.includes(',') && !x.includes('.')) x = x.replace(',', '.'); return Number(x); };
  function num(x, d) {
    if (x === null || x === undefined || Number.isNaN(x)) return '—';
    if (!Number.isFinite(x)) return x > 0 ? '∞' : '−∞';
    if (x !== 0 && (Math.abs(x) < 1e-4 || Math.abs(x) >= 1e6)) return locNum(x.toExponential(3).replace('-', '−'));
    return locNum(x.toFixed(d === undefined ? 4 : d).replace('-', '−'));
  }
  /** a length in the display unit, with its unit: lenFmt(25.4, 2) → "1.000 in" or "25.40 mm" */
  const lenFmt = (mm, d) => (mm === null || mm === undefined || !Number.isFinite(mm) ? '—' : INCH() ? num(mm / 25.4, (d === undefined ? 4 : d) + 1) + ' in' : num(mm, d) + ' mm');
  const lenNum = (mm, d) => (INCH() ? num(mm / 25.4, (d === undefined ? 4 : d) + 1) : num(mm, d));
  const lenUnit = () => (INCH() ? 'in' : 'mm');
  const cplx = (z) => { const tiny = (v) => (Math.abs(v) < 5e-7 ? 0 : v); const re = tiny(z[0]), im = tiny(z[1]); return (re < 0 ? '−' : ' ') + Math.abs(re).toFixed(5) + (im < 0 ? ' − ' : ' + ') + Math.abs(im).toFixed(5) + 'i'; };
  const real = (v) => { const x = Math.abs(v) < 5e-7 ? 0 : v; return (x < 0 ? '−' : ' ') + Math.abs(x).toFixed(5); };
  const vec = (v) => '(' + v.map((x) => real(x).trim()).join(', ') + ')';

  // ───────── engine ─────────
  let engine = self.PTEngineJS;
  async function initWasm() {
    if (!self.PT_WASM_B64) return;
    try {
      const bytes = Uint8Array.from(atob(self.PT_WASM_B64), (ch) => ch.charCodeAt(0));
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex = instance.exports, enc = new TextEncoder(), dec = new TextDecoder();
      const wasm = { name: 'wasm', call(req) {
        const b = enc.encode(JSON.stringify(req)), p = ex.alloc(b.length);
        new Uint8Array(ex.memory.buffer, p, b.length).set(b);
        const q = ex.call_json(p, b.length), len = new DataView(ex.memory.buffer).getUint32(q, true);
        const s = dec.decode(new Uint8Array(ex.memory.buffer, q + 4, len));
        ex.free_result(q);
        return JSON.parse(s);
      } };
      if (wasm.call({ cmd: 'version' }).engine === 'rust') engine = wasm;
    } catch (e) { console.warn('WebAssembly engine unavailable, using the JavaScript engine', e); }
  }
  function call(req) { const r = engine.call(req); if (r && r.error) throw new Error(r.error); return r; }

