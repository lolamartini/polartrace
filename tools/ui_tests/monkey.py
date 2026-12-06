# Click every visible control on a tab (buttons, checkboxes, selects: each option), log errors.
import os as _os
ROOT = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), '..', '..'))
CHROME = _os.environ.get('CHROME', '/usr/bin/google-chrome')
import asyncio, re, sys, urllib.parse, json
from playwright.async_api import async_playwright
U='file://' + ROOT + '/web/dist/index.html'
SKIP = re.compile(r'^(Reset|Delete|Clear|Remove|Close|×|✕|Stop|Open…|Paste…|Import|Load|Export|Download|PNG|SVG|CSV|DXF|STL|OBJ|STEP|JSON|HTML|Print|Share|Copy|Examples|File|Assistant|Housing STL|Lenses and housing, STEP|All elements.*|Run all|Start tour)', re.I)
INIT = r"""
window.__log=[];
document.addEventListener('DOMContentLoaded',()=>{ const t=document.getElementById('toast'); if(t) new MutationObserver(()=>{ if(t.textContent) window.__log.push('toast: '+t.textContent); }).observe(t,{childList:true,subtree:true,characterData:true}); });
window.alert=(m)=>window.__log.push('ALERT '+m); window.confirm=(m)=>{window.__log.push('CONFIRM '+m); return true;}; window.prompt=(m)=>{window.__log.push('PROMPT '+m); return null;};
"""
BAD = re.compile(r"(bad [a-z_]+ request|a field is missing|internal error|Cannot read|is not a function|\bundefined\b|\bNaN\b|\[object Object\]|Infinity|null\b)")
TOASTOK = re.compile(r"toast: (Loaded|Copied|Saved|Pinned|Undo|Redo|Stopping|Optimis|Running|Done|Applied|Restored|Switched|Opened|Added|Removed|Kept|Reset|Theme|Units)", re.I)
ENUMJS = """() => { const els=[...document.querySelectorAll('main button, main [role=tab], main input[type=checkbox], main select')].filter(e=>e.offsetParent&&!e.disabled); els.forEach((e,i)=>e.dataset.mk=i); return els.length; }"""
async def main(exname, tabs):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1500,'height':1000}, accept_downloads=True)
        await ctx.add_init_script(INIT)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)[:300]))
        pg.on('console', lambda m: errs.append('console.error '+m.text[:300]) if m.type=='error' else None)
        pg.on('dialog', lambda d: asyncio.ensure_future(d.dismiss()))
        found=[]
        async def check(tag):
            log = await pg.evaluate("(()=>{const l=window.__log||[]; window.__log=[]; return l;})()")
            main_txt = await pg.evaluate("(document.querySelector('main')||document.body).innerText")
            out=[x for x in errs]; errs.clear()
            out += [x for x in log if not TOASTOK.search(x)]
            for m in BAD.finditer(main_txt):
                line = main_txt[max(0,main_txt.rfind('\n',0,m.start())+1):main_txt.find('\n',m.end()) if main_txt.find('\n',m.end())>0 else None]
                out.append('TEXT: '+line[:160])
            for x in dict.fromkeys(out):
                if (tag, x) not in seen: seen.add((tag,x)); found.append(tag+' | '+x)
        seen=set()
        for t in tabs:
            await pg.goto(U+'#example='+urllib.parse.quote(exname)+'&tab='+t); await pg.wait_for_timeout(2000)
            await check(t+':load')
            baseline = set()
            # buttons
            n = await pg.evaluate("""() => { const els=[...document.querySelectorAll('main button, main [role=tab], main input[type=checkbox], main select')].filter(e=>e.offsetParent&&!e.disabled); els.forEach((e,i)=>e.dataset.mk=i); return els.length; }""")
            print(t, n, 'controls', flush=True)
            clicked=0
            for i in range(n):
                await pg.evaluate("ENUM".replace('ENUM',''))
                await pg.evaluate(ENUMJS)
                info = await pg.evaluate("(i)=>{const e=document.querySelector('[data-mk=\"'+i+'\"]'); if(!e||!e.offsetParent||e.disabled) return null; return {tag:e.tagName, text:(e.innerText||e.value||e.getAttribute('aria-label')||e.title||'').trim().slice(0,40), opts:e.tagName==='SELECT'?[...e.options].map(o=>o.value):null};}", i)
                if not info: continue
                if info['tag']=='SELECT':
                    for v in info['opts'][:25]:
                        ok = await pg.evaluate("([i,v])=>{const e=document.querySelector('[data-mk=\"'+i+'\"]'); if(!e) return false; e.value=v; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return true;}", [i, v])
                        if not ok:
                            await pg.evaluate(ENUMJS)
                            ok = await pg.evaluate("([i,v])=>{const e=document.querySelector('[data-mk=\"'+i+'\"]'); if(!e||e.tagName!=='SELECT') return false; e.value=v; e.dispatchEvent(new Event('change',{bubbles:true})); return true;}", [i, v])
                            if not ok: break
                        await pg.wait_for_timeout(350)
                        await check('%s:select[%s]=%s'%(t,info['text'][:20],v))
                        # re-tag new controls? keep simple
                    continue
                if SKIP.match(info['text'] or ''): continue
                try:
                    await pg.evaluate("(i)=>document.querySelector('[data-mk=\"'+i+'\"]').click()", i)
                except Exception as ex: print("  clickfail", info["text"], str(ex).split("\n")[0][:150]); continue
                clicked+=1
                await pg.wait_for_timeout(400)
                await check('%s:click[%s]'%(t,info['text']))
            print(t, 'clicked', clicked, flush=True)
            await pg.wait_for_timeout(1500); await check(t+':end')
        print('\n'.join(found) if found else 'no issues')
        await b.close()
ex = sys.argv[1]; tabs = sys.argv[2].split(',')
asyncio.run(main(ex, tabs))
