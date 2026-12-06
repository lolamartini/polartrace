# Hover, click, drag, wheel and double-click on every visible canvas and table row, per tab.
import os as _os
ROOT = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), '..', '..'))
CHROME = _os.environ.get('CHROME', '/usr/bin/google-chrome')
import asyncio, re, sys, urllib.parse
from playwright.async_api import async_playwright
U='file://' + ROOT + '/web/dist/index.html'
async def main(ex, tabs):
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        pg = await b.new_page(viewport={'width':1500,'height':1000}); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
        pg.on('console', lambda m: errs.append('console '+m.text[:200]) if m.type=='error' else None)
        for t in tabs:
            if t.startswith('view='): await pg.goto(U+'#example='+urllib.parse.quote(ex)+'&'+t); await pg.wait_for_timeout(2200)
            elif t.startswith('ana='):
                await pg.goto(U+'#example='+urllib.parse.quote(ex)+'&tab=ana'); await pg.wait_for_timeout(1500)
                await pg.evaluate("(v)=>{ for (const s of document.querySelectorAll('select')) { if ([...s.options].some(o=>o.value==='seidel') && s.offsetParent) { s.value=v; s.dispatchEvent(new Event('change',{bubbles:true})); return; } } }", t[4:]); await pg.wait_for_timeout(2500)
            else: await pg.goto(U+'#example='+urllib.parse.quote(ex)+'&tab='+t); await pg.wait_for_timeout(1800)
            boxes = await pg.evaluate("[...document.querySelectorAll('main canvas')].filter(c=>c.offsetParent).map(c=>{const r=c.getBoundingClientRect(); return [r.x,r.y,r.width,r.height]}).filter(r=>r[2]>30&&r[3]>30)")
            for (x,y,w,h) in boxes[:6]:
                if y > 990 or x > 1490: continue
                h = min(h, 990-y)
                for fx, fy in [(.5,.5),(.2,.3),(.8,.7),(.05,.95),(.95,.05)]:
                    await pg.mouse.move(x+w*fx, y+h*fy); await pg.wait_for_timeout(60)
                await pg.mouse.click(x+w*.5, y+h*.5); await pg.wait_for_timeout(200)
                await pg.mouse.click(x+w*.3, y+h*.6); await pg.wait_for_timeout(200)
                await pg.mouse.dblclick(x+w*.5, y+h*.5); await pg.wait_for_timeout(200)
                await pg.mouse.move(x+w*.4, y+h*.4); await pg.mouse.down(); await pg.mouse.move(x+w*.7, y+h*.6, steps=6); await pg.mouse.up(); await pg.wait_for_timeout(200)
                await pg.mouse.move(x+w*.5, y+h*.5); await pg.mouse.wheel(0, -300); await pg.wait_for_timeout(150); await pg.mouse.wheel(0, 600); await pg.wait_for_timeout(150)
                await pg.mouse.click(x+w*.5, y+h*.5, button='right'); await pg.wait_for_timeout(150); await pg.keyboard.press('Escape')
            rows = await pg.evaluate("[...document.querySelectorAll('main table tbody tr')].filter(r=>r.offsetParent && getComputedStyle(r).cursor==='pointer').length")
            for i in range(min(rows, 8)):
                await pg.evaluate("(i)=>{const r=[...document.querySelectorAll('main table tbody tr')].filter(r=>r.offsetParent && getComputedStyle(r).cursor==='pointer')[i]; if(r) r.click();}", i); await pg.wait_for_timeout(250)
            print(t, len(boxes), 'canvases', rows, 'clickable rows', ('ERRORS: ' + ' || '.join(dict.fromkeys(errs))) if errs else '', flush=True); errs.clear()
        await b.close()
asyncio.run(main(sys.argv[1], sys.argv[2].split(',')))
