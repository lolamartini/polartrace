# Type edge-case values into every visible text/number input on a tab; log page errors and suspicious text.
import os as _os
ROOT = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), '..', '..'))
CHROME = _os.environ.get('CHROME', '/usr/bin/google-chrome')
import asyncio, re, sys, urllib.parse
from playwright.async_api import async_playwright
U='file://' + ROOT + '/web/dist/index.html'
VALUES = ['0', '-1', '1e6', '', 'abc', '0.0001']
INIT = r"""
window.__log=[];
document.addEventListener('DOMContentLoaded',()=>{ const t=document.getElementById('toast'); if(t) new MutationObserver(()=>{ if(t.textContent) window.__log.push('toast: '+t.textContent); }).observe(t,{childList:true,subtree:true,characterData:true}); });
window.alert=(m)=>window.__log.push('ALERT '+m); window.confirm=()=>true;
"""
BAD = re.compile(r"(bad [a-z_]+ request|a field is missing|internal error|Cannot read|is not a function|\bundefined\b|\bNaN\b|\[object Object\]|(?<![−-])\bInfinity\b)")
OKTOAST = re.compile(r"is not a number|must be|between|at least|at most|Loaded|positive|Undone|Redone|too |more than|give|needs|Enter|whole number", re.I)
ENUM = """() => { const els=[...document.querySelectorAll('main input:not([type]), main input[type=text], main input[type=number]')].filter(e=>e.offsetParent&&!e.disabled&&!e.readOnly&&!/search|filter/i.test(e.placeholder||'')); els.forEach((e,i)=>e.dataset.fz=i); return els.length; }"""
async def main(ex, tabs):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1500,'height':1000}); await ctx.add_init_script(INIT)
        pg = await ctx.new_page(); errs=[]; seen=set()
        pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)[:300]))
        async def load(t):
            await pg.goto(U+'#example='+urllib.parse.quote(ex)+'&tab='+t); await pg.wait_for_timeout(1500)
            await pg.evaluate("window.__log=[]")
        for t in tabs:
            await load(t)
            n = await pg.evaluate(ENUM); print(t, n, 'inputs', flush=True)
            base_txt = set(m.group(0) for m in BAD.finditer(await pg.evaluate("document.querySelector('main').innerText")))
            for i in range(min(n, 70)):
                await pg.evaluate(ENUM)
                lab = await pg.evaluate("(i)=>{const e=document.querySelector('[data-fz=\"'+i+'\"]'); if(!e) return null; const l=e.closest('label'); return (e.id||'')+' '+((l&&l.innerText)||e.getAttribute('aria-label')||e.placeholder||'').trim().slice(0,40)}", i)
                if lab is None: continue
                for v in VALUES:
                    ok = await pg.evaluate("([i,v])=>{const e=document.querySelector('[data-fz=\"'+i+'\"]'); if(!e) return false; e.focus(); e.value=v; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); e.blur(); return true;}", [i, v])
                    if not ok: break
                    await pg.wait_for_timeout(450)
                    log = await pg.evaluate("(()=>{const l=window.__log; window.__log=[]; return l;})()")
                    txt = await pg.evaluate("document.querySelector('main').innerText")
                    out = list(errs); errs.clear()
                    out += [x for x in log if not OKTOAST.search(x)]
                    for m in BAD.finditer(txt):
                        if m.group(0) in base_txt: continue
                        s0 = txt.rfind('\n', 0, m.start()) + 1; e0 = txt.find('\n', m.end()); out.append('TEXT: ' + txt[s0:e0 if e0 > 0 else None][:150])
                    for x in dict.fromkeys(out):
                        key = (t, lab.split(' ',1)[-1], x[:80])
                        if key in seen: continue
                        seen.add(key); print('%s | %s = %r | %s' % (t, lab, v, x[:240]), flush=True)
                # restore the design for the next input
                if i % 6 == 5: await load(t)
        await b.close()
asyncio.run(main(sys.argv[1], sys.argv[2].split(',')))
