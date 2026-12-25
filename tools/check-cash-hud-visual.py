"""Browser-only cash HUD verification. No simulated raster of GTA's native map."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT','/tmp/regal-cash-hud-visual'))
OUT.mkdir(parents=True,exist_ok=True)
URL=(ROOT/'client_packages/regal/hud/index.html').as_uri()
CONTEXT={'clock':'12:45','weather':'clear','street':'Площадь Легиона','district':'Лос-Сантос','radarHidden':False}
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1)
        errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
        page.add_init_script("window.events={};window.mp={events:{add:(n,f)=>window.events[n]=f}};")
        page.goto(URL)
        page.evaluate("document.documentElement.style.background='#393d42';document.fonts.ready")
        def draw(value):
            page.evaluate("v=>window.events['regal:hud:draw'](JSON.stringify(v))",value)
        def context(**values):
            page.evaluate("v=>window.events['regal:hud:context'](JSON.stringify(v))",values)
        def screenshot(st):
            page.screenshot(path=str(OUT/f'{st}-{w}x{h}.png'))
        draw({'v':1,'sessionId':42,'thirst':73,'health':90,'armour':30})
        row=page.locator('#cash-row');amount=page.locator('#cash-value');loc=page.locator('#location')
        context(**CONTEXT)
        baseline=loc.bounding_box()
        assert row.is_hidden()
        context(**CONTEXT,cash='125400')
        assert amount.inner_text()=='$ 125\u202f400'
        normal=row.bounding_box()
        assert abs(normal['width']-154)<1 and abs(normal['height']-52)<1,normal
        assert abs(normal['y']+normal['height']-baseline['y']-baseline['height'])<1,(normal,baseline)
        assert abs(loc.bounding_box()['y']-(baseline['y']-60))<1
        assert page.locator('#thirst-row').bounding_box()['y']+page.locator('#thirst-row').bounding_box()['height']<=loc.bounding_box()['y']
        assert row.evaluate("e=>getComputedStyle(e).pointerEvents")=='none'
        assert 'RegalInter' in amount.evaluate("e=>getComputedStyle(e).fontFamily")
        assert page.locator('body').evaluate("e=>getComputedStyle(e).backgroundColor")=='rgba(0, 0, 0, 0)'
        screenshot('normal')
        context(**CONTEXT,cash='9007199254740991')
        assert amount.inner_text()=='$ 9\u202f007\u202f199\u202f254\u202f740\u202f991'
        big=row.bounding_box();value=amount.bounding_box()
        assert abs(big['width']-270)<1 and abs(big['height']-52)<1,big
        assert big['x']>=0 and big['y']>=0 and big['x']+big['width']<=w and big['y']+big['height']<=h
        assert value['x']+value['width']<=big['x']+big['width']-9
        assert amount.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        screenshot('max')
        context(**CONTEXT,cash='0');assert amount.inner_text()=='$ 0'
        screenshot('zero')
        context(**CONTEXT);assert row.is_hidden() and amount.text_content()=='' and loc.bounding_box()==baseline
        screenshot('unknown')
        context(cash='20',radarHidden=True);assert row.is_visible()
        assert page.locator('#hud-vitals').bounding_box()['y']>=row.bounding_box()['y']+row.bounding_box()['height']
        context(cash='20',paused=True);assert page.locator('#hud').is_hidden() and amount.text_content()==''
        context(cash='20');assert row.is_visible()
        draw({'v':1,'sessionId':43});assert row.is_hidden()
        context(cash='9007199254740992');assert row.is_hidden()
        context(**CONTEXT,cash='125400')
        page.evaluate("document.documentElement.style.background='#b8c5cb'");screenshot('day')
        page.evaluate("document.documentElement.style.background='#11161d'");screenshot('night')
        assert not errors,errors
        print(f'{w}x{h}: normal={normal}, max={big}, zero/unknown/pause/identity, no overflow or map reserve intrusion')
        page.close()
    browser.close()
