import os as _os
ROOT = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), '..', '..'))
CHROME = _os.environ.get('CHROME', '/usr/bin/google-chrome')
import asyncio, json, re, sys, urllib.parse
from playwright.async_api import async_playwright
sys.path.insert(0, ROOT + '/web'); from ui_source import ui_source
src = ui_source()
ex_block = src[src.index('const EXAMPLES'):]
names = re.findall(r"^    '([^']+)': \{", ex_block, re.M)
TABS = re.findall(r"\['(\w+)', '[^']+'\]", re.search(r"const TABS = \[(.*?)\];", src).group(1))
VIEWS = re.findall(r"\['(\w+)', '", re.search(r"const VIEWS = \[(.*?)\];", src, re.S).group(1))
ANA = re.findall(r"\['(\w+)', '", re.search(r"const ANA_VIEWS = \[(.*?)\];", src).group(1))
INIT = r"""
window.__log=[];
document.addEventListener('DOMContentLoaded',()=>{ const t=document.getElementById('toast'); if(t) new MutationObserver(()=>{ if(t.textContent) window.__log.push('toast: '+t.textContent); }).observe(t,{childList:true,subtree:true,characterData:true}); });
"""
URL='file://' + ROOT + '/web/dist/index.html'
async def main(mode):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width': 1500, 'height': 1000})
        await ctx.add_init_script(INIT)
        pg = await ctx.new_page()
        errs=[]
        pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)[:300]))
        pg.on('console', lambda m: errs.append('console.%s %s'%(m.type, m.text[:300])) if m.type in ('error','warning') else None)
        async def drain(tag):
            log = await pg.evaluate("(()=>{const l=window.__log||[]; window.__log=[]; return l;})()")
            body = await pg.evaluate("document.body.innerText")
            import re as _re
            for m in _re.finditer(r"[^\n]*(bad [a-z_]+ request|Cannot read|is not a function|a field is missing|internal error|undefined|NaN)[^\n]*", body):
                log.append('TEXT: ' + m.group(0)[:200])
            out=[x for x in errs]+[x for x in log]
            errs.clear()
            for x in out:
                if not x.startswith('toast: Loaded'): print(tag, '|', x)
        await pg.goto(URL); await pg.wait_for_timeout(2500); await drain('load')
        if mode=='examples':
            for nm in names:
                await pg.goto(URL+'#example='+urllib.parse.quote(nm)); await pg.wait_for_timeout(1800)
                await drain('ex:'+nm)
        elif mode=='tabs':
            exn = sys.argv[2] if len(sys.argv)>2 else 'Cooke triplet, three fields'
            await pg.goto(URL+'#example='+urllib.parse.quote(exn)); await pg.wait_for_timeout(1500); await drain('ex')
            for t in TABS:
                await pg.goto(URL+'#'+t); await pg.wait_for_timeout(1500); await drain('tab:'+t)
        elif mode=='pol':
            for v in VIEWS:
                await pg.goto(URL+'#view='+v); await pg.wait_for_timeout(1800); await drain('pol:'+v)
        elif mode=='ana':
            await pg.goto(URL+'#ana'); await pg.wait_for_timeout(1500)
            sel = await pg.evaluate("""(()=>{ for (const s of document.querySelectorAll('select')) { if ([...s.options].some(o=>o.value==='seidel') && s.offsetParent) return s.id||'?'; } return null; })()""")
            print('ana select', sel)
            for v in ANA:
                await pg.evaluate("""(v)=>{ for (const s of document.querySelectorAll('select')) { if ([...s.options].some(o=>o.value==='seidel') && s.offsetParent) { s.value=v; s.dispatchEvent(new Event('change',{bubbles:true})); return; } } }""", v)
                await pg.wait_for_timeout(2500); await drain('ana:'+v)
        await b.close()
print(len(names),'examples', len(TABS),'tabs', len(VIEWS),'views', len(ANA),'ana')
asyncio.run(main(sys.argv[1]))
