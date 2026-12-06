# Degenerate designs built through the UI: one surface, image moved to the front, a duplicated image; then visit every tab.
import os as _os
ROOT = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), '..', '..'))
CHROME = _os.environ.get('CHROME', '/usr/bin/google-chrome')
import asyncio, re, urllib.parse
from playwright.async_api import async_playwright
U='file://' + ROOT + '/web/dist/index.html'
TABS='lens,spots,rays,ana,opt,tol,coat,grat,pol,ghost,env,spec,mat,elem'.split(',')
INIT = r"""window.__log=[]; document.addEventListener('DOMContentLoaded',()=>{ const t=document.getElementById('toast'); if(t) new MutationObserver(()=>{ if(t.textContent) window.__log.push(t.textContent); }).observe(t,{childList:true,subtree:true,characterData:true}); }); localStorage.setItem('polartrace.welcomed','1');"""
BAD = re.compile(r"(bad [a-z_]+ request|a field is missing|internal error|Cannot read|is not a function|\bundefined\b|\bNaN\b|\[object Object\])")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1500,'height':1000}); await ctx.add_init_script(INIT)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append('PAGEERROR '+str(e)[:250]))
        async def btn(label, k=0):
            return await pg.evaluate("([l,k])=>{const b=[...document.querySelectorAll('#tab-lens button')].filter(x=>x.innerText.trim()===l&&x.offsetParent)[k]; if(b){b.click(); return true;} return false;}", [label, k])
        async def openrow(i):
            await pg.evaluate("(i)=>{const r=[...document.querySelectorAll('.srow > button.head')][i]; if(r) r.click();}", i); await pg.wait_for_timeout(300)
        async def sweep(tag):
            for t in TABS:
                await pg.goto(U+'#tab='+t); await pg.wait_for_timeout(1200)
                txt = await pg.evaluate("document.querySelector('main').innerText")
                log = await pg.evaluate("(()=>{const l=window.__log; window.__log=[]; return l;})()")
                out = list(errs); errs.clear()
                out += ['TEXT: ' + txt[max(0,m.start()-70):m.end()+30].replace('\n',' ') for m in BAD.finditer(txt)][:2]
                out += [x for x in log if not re.search('Loaded|Saved', x)]
                if out: print(tag, t, '|', ' || '.join(dict.fromkeys(out))[:500], flush=True)
        # A: one surface
        await pg.goto(U+'#example=Cooke%20triplet%2C%20three%20fields&tab=lens'); await pg.wait_for_timeout(1800)
        for _ in range(10):
            await openrow(0); await btn('Delete'); await pg.wait_for_timeout(250)
        n = await pg.evaluate("document.querySelectorAll('.srow').length"); print('A rows left', n, flush=True)
        await sweep('A:one-surface')
        # B: image moved to the front
        await pg.goto(U+'#example=Coated%20doublet&tab=lens'); await pg.wait_for_timeout(1800)
        for i in range(3, 0, -1):
            await openrow(i); await btn('Move up'); await pg.wait_for_timeout(250)
        await sweep('B:image-first')
        # C: duplicated surfaces and zero thickness everywhere
        await pg.goto(U+'#example=Coated%20doublet&tab=lens'); await pg.wait_for_timeout(1800)
        for i in range(4):
            await openrow(1); await btn('Duplicate'); await pg.wait_for_timeout(250)
        for i in range(6):
            await openrow(i)
            await pg.evaluate("()=>{const e=document.querySelector('input[id^=\"s-t-\"]'); if(e){e.value='0'; e.dispatchEvent(new Event('change',{bubbles:true}));}}"); await pg.wait_for_timeout(200)
        await sweep('C:zero-thickness')
        # D: a mirror at the image and a huge radius ratio
        await pg.goto(U+'#example=Coated%20doublet&tab=lens'); await pg.wait_for_timeout(1800)
        await openrow(0)
        await pg.evaluate("()=>{const e=document.querySelector('input[id^=\"s-r-\"]'); e.value='0.5'; e.dispatchEvent(new Event('change',{bubbles:true}));}"); await pg.wait_for_timeout(400)
        await sweep('D:tiny-radius')
        print('done', flush=True)
        await b.close()
asyncio.run(main())
