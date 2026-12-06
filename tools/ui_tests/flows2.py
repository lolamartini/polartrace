import os as _os
ROOT = _os.path.abspath(_os.path.join(_os.path.dirname(__file__), '..', '..'))
CHROME = _os.environ.get('CHROME', '/usr/bin/google-chrome')
import asyncio, re, json, urllib.parse
from playwright.async_api import async_playwright
U='file://' + ROOT + '/web/dist/index.html'
INIT = r"""window.__log=[]; document.addEventListener('DOMContentLoaded',()=>{ const t=document.getElementById('toast'); if(t) new MutationObserver(()=>{ if(t.textContent) window.__log.push(t.textContent); }).observe(t,{childList:true,subtree:true,characterData:true}); });"""
def ok(name, cond, detail=''): print(('PASS ' if cond else 'FAIL ')+name+('  -- '+str(detail)[:400] if detail else ''), flush=True)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1500,'height':1000}, accept_downloads=True); await ctx.add_init_script(INIT)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
        toasts = lambda: pg.evaluate("(()=>{const l=window.__log; window.__log=[]; return l;})()")
        async def go(h, w=2000): await pg.goto(U+'#'+h); await pg.wait_for_timeout(w)
        # script examples
        await go('example=Cooke%20triplet%2C%20three%20fields&tab=script')
        opts = await pg.evaluate("[...document.querySelectorAll('#scr-example select, select#scr-example')].flatMap(s=>[...s.options].map(o=>o.value)).filter(Boolean)")
        bad=[]
        for v in opts:
            await pg.evaluate("(v)=>{const s=document.querySelector('#scr-example select, select#scr-example'); s.value=v; s.dispatchEvent(new Event('change',{bubbles:true}));}", v); await pg.wait_for_timeout(300)
            await pg.click('#scr-run'); 
            for _ in range(60):
                await pg.wait_for_timeout(500)
                if not await pg.evaluate("document.querySelector('#scr-run').disabled"): break
            out = await pg.evaluate("(document.querySelector('#scrOut')||document.querySelector('#tab-script')).innerText")
            if re.search(r'Error|error:|undefined|NaN', out): bad.append((v, re.search(r'.*(Error|error:|undefined|NaN).*', out).group(0)[:200]))
        ok('all %d script examples run cleanly' % len(opts), not bad and len(opts) > 0, bad)
        # notebook
        btns = await pg.query_selector_all('button')
        for bt in btns:
            if (await bt.inner_text()).strip() == 'Notebook' and await bt.is_visible(): await bt.click(); break
        await pg.wait_for_timeout(600)
        if await pg.query_selector('#nb-run'):
            await pg.click('#nb-run'); await pg.wait_for_timeout(6000)
            txt = await pg.evaluate("document.querySelector('#tab-script').innerText")
            ok('notebook runs', not re.search(r'Error|undefined', txt), re.findall(r'.*(?:Error|undefined).*', txt)[:3])
        else: ok('notebook runs', False, 'no #nb-run')
        # hotkey editor: open, rebind a command, check conflict warning, reset
        await go('tab=lens'); await toasts()
        await pg.keyboard.press('Control+/'); await pg.wait_for_timeout(600)
        dlg = await pg.evaluate("document.querySelector('.modal, dialog[open]')?.innerText.slice(0,200)")
        ok('shortcut editor opens', bool(dlg), dlg)
        chips = await pg.query_selector_all('.modal .hkchip, dialog .hkchip')
        ok('shortcut editor lists chips', len(chips) > 10, len(chips))
        if chips:
            await chips[0].click(); await pg.wait_for_timeout(300)
            await pg.keyboard.press('Control+Shift+Y'); await pg.wait_for_timeout(500)
            t1 = await pg.evaluate("document.querySelector('.modal, dialog[open]').innerText")
            ok('rebinding records the new key', 'Y' in t1, '')
            chips = await pg.query_selector_all('.modal .hkchip, dialog .hkchip')
            await chips[3].click(); await pg.wait_for_timeout(300)
            await pg.keyboard.press('Control+Shift+Y'); await pg.wait_for_timeout(500)
            t = await toasts(); t2 = await pg.evaluate("document.querySelector('.modal, dialog[open]').innerText")
            ok('a clash is reported', any(re.search('already|used|clash|conflict|taken', x, re.I) for x in t) or re.search('already|clash|conflict|in use', t2, re.I), (t, ''))
        await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
        # versions and compare
        await go('example=Coated%20doublet&tab=spec'); await toasts()
        await pg.evaluate("(()=>{ for (const s of document.querySelectorAll('#tab-spec select')) { if ([...s.options].some(o=>o.value==='cmp')) { s.value='cmp'; s.dispatchEvent(new Event('change',{bubbles:true})); } } })()"); await pg.wait_for_timeout(800)
        if await pg.query_selector('#cmp-snap'):
            await pg.click('#cmp-snap'); await pg.wait_for_timeout(800)
            await go('tab=lens', 1200)
            await pg.fill('input[id^="s-t-"]', '7'); await pg.press('input[id^="s-t-"]', 'Enter'); await pg.wait_for_timeout(600)
            await go('tab=spec', 1500)
            txt = await pg.evaluate("document.querySelector('#tab-spec').innerText")
            ok('compare shows the changed value', re.search(r'thickness', txt, re.I) is not None, re.findall(r'.*thickness.*', txt, re.I)[:2])
        else: ok('compare designs', False, 'no #cmp-snap')
        # board: pin twice, compare, note, export
        await go('example=Coated%20doublet&tab=spots'); await toasts()
        pins = [x for x in await pg.query_selector_all('button') if (await x.inner_text()).strip() == 'Pin' and await x.is_visible()]
        if pins: await pins[0].click(); await pg.wait_for_timeout(800)
        await go('tab=ana', 2000)
        pins = [x for x in await pg.query_selector_all('button') if (await x.inner_text()).strip() == 'Pin' and await x.is_visible()]
        if pins: await pins[0].click(); await pg.wait_for_timeout(800)
        t = await toasts(); ok('pinning works', sum('Pinned' in x for x in t) >= 1, t)
        await go('tab=board', 1500)
        n = await pg.evaluate("document.querySelectorAll('#boardGrid > *').length"); ok('board shows tiles', n >= 2, n)
        for k in range(2):
            await pg.evaluate("(k)=>{const c=document.querySelectorAll('#boardGrid input[type=checkbox]')[k]; if(c) c.click();}", k); await pg.wait_for_timeout(400)
        cbs = await pg.query_selector_all('#boardGrid input[type=checkbox]')
        txt = await pg.evaluate("document.querySelector('#tab-board').innerText")
        ok('board compare opens', 'Compare' in txt or len(cbs) >= 2, '')
        if await pg.query_selector('#board-export'):
            async with pg.expect_download() as dl: await pg.click('#board-export')
            d = await dl.value; await d.save_as('/tmp/pt_ui_board.html'); s = open('/tmp/pt_ui_board.html').read()
            ok('board export writes HTML with images', '<img' in s and 'data:image' in s, len(s))
        # report and drawings downloads
        await go('example=Cooke%20triplet%2C%20three%20fields&tab=lens'); await toasts()
        for item, ext in [('Export for Python/CLI (.json)', 'json'), ('Export CAD: STEP solids', 'step'), ('Export CAD: STL mesh', 'stl')]:
            await pg.click('#fileBtn'); await pg.wait_for_timeout(300)
            try:
                async with pg.expect_download(timeout=20000) as dl: await pg.click('text=' + item)
                d = await dl.value; path = '/tmp/pt_ui_out.' + ext; await d.save_as(path)
                head = open(path, 'rb').read(200)
                good = {'json': b'{' in head[:5], 'step': head.startswith(b'ISO-10303-21'), 'stl': head.startswith(b'solid')}[ext]
                ok('download ' + item, good, (d.suggested_filename, head[:40]))
            except Exception as e: ok('download ' + item, False, str(e)[:200])
        await pg.click('#fileBtn'); await pg.wait_for_timeout(300); await pg.click('text=Design report…'); await pg.wait_for_timeout(1000)
        dl_btn = [x for x in await pg.query_selector_all('.modal button, dialog button') if re.search('Download|Save|Write|Report', await x.inner_text())]
        if dl_btn:
            try:
                async with pg.expect_download(timeout=60000) as dl: await dl_btn[-1].click()
                d = await dl.value; await d.save_as('/tmp/pt_ui_report.html'); s = open('/tmp/pt_ui_report.html').read()
                ok('design report downloads', '<html' in s.lower() and len(s) > 10000 and 'undefined' not in s and 'NaN' not in s, (len(s), re.findall(r'.{40}(?:undefined|NaN).{20}', s)[:3]))
            except Exception as e: ok('design report downloads', False, str(e)[:200])
        else: ok('design report dialog', False, await pg.evaluate("document.querySelector('.modal, dialog[open]')?.innerText.slice(0,300)"))
        await pg.keyboard.press('Escape')
        # zemax import through the file menu
        await go('tab=lens'); await toasts()
        open('/tmp/pt_ui_d.zmx','w').write(open(ROOT + '/python/examples/tutorials/expected/../t04_zemax.py').read().split('ZMX = """')[1].split('"""')[0])
        await pg.click('#fileBtn'); await pg.wait_for_timeout(300)
        async with pg.expect_file_chooser() as fc: await pg.click('text=Import Zemax (.zmx)…')
        f = await fc.value; await f.set_files('/tmp/pt_ui_d.zmx'); await pg.wait_for_timeout(1500)
        t = await toasts(); body = await pg.evaluate("document.body.innerText")
        ok('zemax import', 'Colleague' in body, t)
        # theme cycling and contrast
        for i in range(4):
            await pg.click('#themeBtn'); await pg.wait_for_timeout(300)
        ok('theme cycling has no errors', not errs, errs)
        ok('no page errors', not errs, errs[:5])
        await b.close()
asyncio.run(main())
