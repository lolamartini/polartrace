# For every example: run tolerance analysis, the optimiser, and a ghost search; report errors and odd output.
import os as _os
ROOT = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), '..', '..'))
CHROME = _os.environ.get('CHROME', '/usr/bin/google-chrome')
import asyncio, re, sys, urllib.parse
from playwright.async_api import async_playwright
U='file://' + ROOT + '/web/dist/index.html'
sys.path.insert(0, ROOT + '/web'); from ui_source import ui_source
src = ui_source()
names = re.findall(r"^    '([^']+)': \{", src[src.index('const EXAMPLES'):], re.M)
INIT = r"""window.__log=[]; document.addEventListener('DOMContentLoaded',()=>{ const t=document.getElementById('toast'); if(t) new MutationObserver(()=>{ if(t.textContent) window.__log.push(t.textContent); }).observe(t,{childList:true,subtree:true,characterData:true}); }); localStorage.setItem('polartrace.welcomed','1');"""
BAD = re.compile(r"(bad [a-z_]+ request|a field is missing|internal error|Cannot read|is not a function|\bundefined\b|\bNaN\b|\[object Object\])")
async def main(which):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1500,'height':1000}); await ctx.add_init_script(INIT)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)[:250]))
        for nm in names:
            out=[]
            if which == 'tol':
                await pg.goto(U+'#example='+urllib.parse.quote(nm)+'&tab=tol'); await pg.wait_for_timeout(1500)
                await pg.evaluate("window.__log=[]")
                btn = await pg.query_selector('#tol-run')
                if btn and await btn.is_enabled():
                    await btn.click()
                    for _ in range(80):
                        await pg.wait_for_timeout(500)
                        if 'Running' not in (await btn.inner_text()): break
                txt = await pg.evaluate("document.querySelector('#tab-tol').innerText")
            else:
                await pg.goto(U+'#example='+urllib.parse.quote(nm)+'&tab=opt'); await pg.wait_for_timeout(1500)
                await pg.evaluate("window.__log=[]")
                btns = [x for x in await pg.query_selector_all('#tab-opt button.btn.pri') if (await x.inner_text()).strip() == 'Optimize']
                if btns and await btns[0].is_enabled():
                    await btns[0].click()
                    for _ in range(80):
                        await pg.wait_for_timeout(500)
                        if not await pg.evaluate("[...document.querySelectorAll('#tab-opt button')].some(b=>/Optimising/.test(b.innerText))"): break
                txt = await pg.evaluate("document.querySelector('#tab-opt').innerText")
            log = await pg.evaluate("window.__log")
            out += errs; errs.clear()
            out += ['TEXT: '+m.group(0) + ' … ' + txt[max(0,m.start()-60):m.end()+40].replace('\n',' ') for m in BAD.finditer(txt)][:2]
            out += ['toast: '+x for x in log if re.search(r'error|fail|cannot|could not|not |invalid|bad', x, re.I) and not re.search('Loaded', x)]
            first = re.sub(r'\s+',' ', txt)[:0]
            print('%-55s %s' % (nm[:55], ' || '.join(out) if out else 'ok'), flush=True)
        await b.close()
asyncio.run(main(sys.argv[1]))
