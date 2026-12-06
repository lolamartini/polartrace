import os as _os
ROOT = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), '..', '..'))
CHROME = _os.environ.get('CHROME', '/usr/bin/google-chrome')
import asyncio, re, json, urllib.parse, os
from playwright.async_api import async_playwright
U='file://' + ROOT + '/web/dist/index.html'
INIT = r"""
window.__log=[];
document.addEventListener('DOMContentLoaded',()=>{ const t=document.getElementById('toast'); if(t) new MutationObserver(()=>{ if(t.textContent) window.__log.push(t.textContent); }).observe(t,{childList:true,subtree:true,characterData:true}); });
"""
results=[]
def ok(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, detail)); print(('PASS ' if cond else 'FAIL ')+name+('  -- '+str(detail)[:300] if detail else ''), flush=True)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1500,'height':1000}, accept_downloads=True)
        await ctx.grant_permissions(['clipboard-read','clipboard-write'])
        await ctx.add_init_script(INIT)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
        toasts = lambda: pg.evaluate("(()=>{const l=window.__log; window.__log=[]; return l;})()")
        async def go(h, w=2000):
            await pg.goto(U+'#'+h); await pg.wait_for_timeout(w)
        efl = lambda: pg.evaluate("document.body.innerText.match(/EFL\\s*([−\\-0-9.,]+)/)?.[1]")
        async def fill(sel, val):
            await pg.fill(sel, val); await pg.press(sel, 'Enter'); await pg.wait_for_timeout(600)
        # 1 edit, invalid input, undo/redo
        await go('example=Coated%20doublet&tab=lens'); await toasts()
        e0 = await efl()
        r_sel = 'input[id^="s-r-"]'
        await fill(r_sel, 'abc'); t = await toasts()
        ok('invalid number refused', any('not a number' in x for x in t), t)
        ok('value restored after invalid input', (await pg.input_value(r_sel)) == '61.47', await pg.input_value(r_sel))
        await fill(r_sel, '70'); e1 = await efl()
        ok('editing radius changes EFL', e1 != e0, (e0, e1))
        await pg.click('body', position={'x':5,'y':500}); await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(800)
        ok('undo restores EFL', (await efl()) == e0, (await efl(), e0))
        ok('undo restores field', (await pg.input_value(r_sel)) == '61.47', await pg.input_value(r_sel))
        await pg.keyboard.press('Control+Shift+z'); await pg.wait_for_timeout(800)
        ok('redo reapplies', (await efl()) == e1, (await efl(), e1))
        await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(500)
        await fill(r_sel, '1e999'); t = await toasts()
        ok('1e999 refused', any('not a number' in x for x in t), t)
        await fill(r_sel, '-0'); t = await toasts(); ok('-0 radius no error', not errs, errs)
        await pg.keyboard.press('Control+z'); await pg.wait_for_timeout(400)
        # 2 share code round trip
        await go('example=Wollaston%20prism&tab=lens'); await toasts()
        name0 = await pg.evaluate("document.title")
        await pg.click('#fileBtn'); await pg.wait_for_timeout(300); await pg.click('text=Share this design…'); await pg.wait_for_timeout(800)
        code = await pg.evaluate("[...document.querySelectorAll('textarea, input')].map(e=>e.value).find(v=>/PT1:/.test(v))||''")
        link = await pg.evaluate("[...document.querySelectorAll('textarea, input')].map(e=>e.value).find(v=>/#s=/.test(v))||''")
        ok('share dialog gives code and link', code.startswith('PT1:') and '#s=' in link, (code[:30], link[:60]))
        await pg.keyboard.press('Escape')
        await go('example=Coated%20doublet&tab=lens'); await toasts()
        if link:
            await pg.goto(U+'#'+link.split('#',1)[1]); await pg.wait_for_timeout(2500)
            ok('share link restores the design', 'Wollaston' in (await pg.evaluate("document.body.innerText"))[:3000], await pg.evaluate("document.title"))
        await go('example=Coated%20doublet&tab=lens'); await toasts()
        await pg.click('#fileBtn'); await pg.wait_for_timeout(300); await pg.click('text=Open a shared design…'); await pg.wait_for_timeout(500)
        await pg.fill('#share-in', 'PT1:garbage!!'); 
        btns = await pg.query_selector_all('button')
        for bt in btns:
            if (await bt.inner_text()).strip() in ('Open', 'Open design', 'Load'):
                if await bt.is_visible(): await bt.click(); break
        await pg.wait_for_timeout(600); t = await toasts()
        ok('garbage share code gives a message', bool(t) and not errs, t)
        await pg.keyboard.press('Escape')
        if code:
            await pg.fill('#share-in', code) if await pg.query_selector('#share-in') else None
        # 3 save / open file round trip
        await go('example=Cooke%20triplet%2C%20three%20fields&tab=lens'); await toasts()
        async with pg.expect_download() as dl:
            await pg.keyboard.press('Control+s')
        d = await dl.value; path = '/tmp/pt_ui_saved.json'; await d.save_as(path)
        data = json.load(open(path)); ok('Ctrl+S saves a JSON design', 'rows' in json.dumps(data)[:20000], d.suggested_filename)
        await go('example=Coated%20doublet&tab=lens'); await toasts()
        async with pg.expect_file_chooser() as fc:
            await pg.keyboard.press('Control+o')
        f = await fc.value; await f.set_files(path); await pg.wait_for_timeout(1500)
        body = await pg.evaluate("document.body.innerText")
        ok('opening the saved file restores it', 'L3 back' in body, (await toasts()))
        # broken file
        open('/tmp/pt_ui_broken.json','w').write('{"rows": [1, 2, "x"]}')
        async with pg.expect_file_chooser() as fc:
            await pg.keyboard.press('Control+o')
        f = await fc.value; await f.set_files('/tmp/pt_ui_broken.json'); await pg.wait_for_timeout(1500)
        t = await toasts(); ok('broken design file handled', not errs, (t, errs))
        open('/tmp/pt_ui_notjson.json','w').write('hello')
        async with pg.expect_file_chooser() as fc:
            await pg.keyboard.press('Control+o')
        f = await fc.value; await f.set_files('/tmp/pt_ui_notjson.json'); await pg.wait_for_timeout(1500)
        t = await toasts(); ok('non-JSON file gives a message', bool(t) and not errs, (t, errs))
        # 4 units
        await go('example=Cooke%20triplet%2C%20three%20fields&tab=lens'); await toasts()
        mm_t = await pg.input_value('input[id^="s-t-"]')
        await pg.click('#fileBtn'); await pg.wait_for_timeout(300); await pg.click('text=Units and number format…'); await pg.wait_for_timeout(500)
        await pg.select_option('#un-len select, select#un-len', 'in') if await pg.query_selector('#un-len select, select#un-len') else None
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(800)
        in_t = await pg.input_value('input[id^="s-t-"]')
        try: conv = abs(float(in_t.replace(',','.'))*25.4 - float(mm_t)) < 1e-3
        except Exception: conv = False
        ok('inches convert the thickness field', conv, (mm_t, in_t))
        st = await pg.evaluate("document.body.innerText.match(/EFL\\s*[−\\-0-9.,]+\\s*\\w+/)?.[0]")
        ok('status bar in inches', st and ' in' in st, st)
        await fill('input[id^="s-t-"]', '0.2'); 
        await pg.click('#fileBtn'); await pg.wait_for_timeout(300); await pg.click('text=Units and number format…'); await pg.wait_for_timeout(500)
        if await pg.query_selector('#un-len select, select#un-len'): await pg.select_option('#un-len select, select#un-len', 'mm')
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(800)
        ok('typed inches stored as mm', abs(float((await pg.input_value('input[id^="s-t-"]')).replace(',','.')) - 5.08) < 1e-3, await pg.input_value('input[id^="s-t-"]'))
        # 5 theme and phone
        await pg.set_viewport_size({'width':390,'height':844})
        bad=[]
        for t in ['lens','spots','rays','ana','opt','tol','coat','grat','pol','ghost','env','spec','mat','script','board','elem','verify']:
            await go('tab='+t, 1300)
            w = await pg.evaluate("[document.documentElement.scrollWidth, window.innerWidth, [...document.querySelectorAll('main *')].filter(e=>{const r=e.getBoundingClientRect(); return r.right>window.innerWidth+2 && getComputedStyle(e).position!=='fixed' && e.offsetParent && !e.closest('.rtable,.tbl,pre,.scroll,[style*=overflow],canvas')}).slice(0,3).map(e=>e.tagName+'.'+e.className+':'+Math.round(e.getBoundingClientRect().right))]")
            if w[0] > w[1] + 2 or w[2]: bad.append((t, w))
        ok('phone layout: no horizontal overflow', not bad, bad)
        await pg.set_viewport_size({'width':1500,'height':1000})
        # 6 keyboard: palette, shortcuts dialog, focus visible
        await go('tab=lens'); await toasts()
        await pg.keyboard.press('Control+k'); await pg.wait_for_timeout(400)
        await pg.keyboard.type('spot diagram'); await pg.wait_for_timeout(400); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(1000)
        ok('command palette navigates', 'spots' in (await pg.evaluate("location.hash")) or 'Spot' in (await pg.evaluate("document.querySelector('[aria-selected=true], .tab.on, nav .on')?.innerText||''")), await pg.evaluate("location.hash"))
        await pg.keyboard.press('?'); await pg.wait_for_timeout(500)
        ok('? opens shortcuts', 'shortcut' in (await pg.evaluate("document.body.innerText")).lower(), '')
        await pg.keyboard.press('Escape')
        # tab through the header: focus should always be visible
        await go('tab=lens'); invisible=[]
        for i in range(40):
            await pg.keyboard.press('Tab')
            r = await pg.evaluate("(()=>{const e=document.activeElement; if(!e||e===document.body) return null; const s=getComputedStyle(e); const r=e.getBoundingClientRect(); return {tag:e.tagName, txt:(e.innerText||e.value||'').slice(0,20), outline:s.outlineStyle+' '+s.outlineWidth, shadow:s.boxShadow, vis:r.width>0&&r.height>0}})()")
            if r and (r['outline'].startswith('none') and r['shadow']=='none'): invisible.append(r['tag']+':'+r['txt'])
        ok('keyboard focus always visible', not invisible, invisible[:8])
        ok('no page errors in flows', not errs, errs[:5])
        await b.close()
asyncio.run(main())
