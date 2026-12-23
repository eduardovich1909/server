"""Browser visual/bridge verification of Figma 2:41, 3:2, 2:132. Not GTA."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT',str(ROOT/'docs/design/implemented/construction-office')))
OUT.mkdir(parents=True,exist_ok=True)
URL=(ROOT/'client_packages/regal/construction-office/index.html').as_uri()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1)
        errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
        page.add_init_script("window.events={};window.sent=[];window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:(...args)=>window.sent.push(args)};")
        page.goto(URL)
        page.evaluate("document.documentElement.style.background='#393d42'")
        assert page.locator('body').evaluate("e=>getComputedStyle(e).backgroundColor")=='rgba(0, 0, 0, 0)'
        assert page.locator('#panel').is_hidden()
        assert page.evaluate("window.sent[0]")==['regal:constructionOfficeUI:ready']
        def draw(state):
            page.evaluate("s=>window.events['regal:constructionOfficeUI:state'](JSON.stringify(s))",state)
        def screenshot(name,report=False):
            page.evaluate("document.fonts.ready")
            box=page.locator('#panel').bounding_box();scale=min(w/1440,h/810)
            assert abs(box['width']-564*scale)<2 and abs(box['height']-(474 if report else 466)*scale)<2,box
            assert box['x']>=0 and box['y']>=0 and box['x']+box['width']<=w+1 and box['y']+box['height']<=h+1
            for sel in ['header','#title','#description','#primary']:
                b=page.locator(sel).bounding_box()
                assert b['x']>=box['x'] and b['y']>=box['y'] and b['x']+b['width']<=box['x']+box['width'] and b['y']+b['height']<=box['y']+box['height'],b
            page.screenshot(path=str(OUT/f'{name}-{w}x{h}.png'))
        draw({'mode':'start','xp':'0','uniformStatus':'available','pending':False})
        assert page.locator('#experience').inner_text()=='0 XP'
        assert page.locator('#kit-status').inner_text()=='Бесплатно'
        screenshot('start')
        page.locator('#primary').click();assert page.evaluate('window.sent.at(-1)')==['regal:constructionOfficeUI:start']
        assert page.locator('#primary').is_disabled()
        draw({'mode':'active','xp':'80','uniformStatus':'worn','canEnd':True,'pending':False})
        assert page.locator('#kit-status').inner_text()=='Выдана'
        screenshot('active')
        page.locator('#primary').click();assert page.evaluate('window.sent.at(-1)')==['regal:constructionOfficeUI:end']
        draw({'mode':'active','xp':'80','canEnd':False,'pending':False})
        assert page.locator('#primary').is_disabled() and page.locator('#kit-status').inner_text()=='Недоступна'
        draw({'mode':'active','xp':'80','canEnd':True,'pending':True});assert page.locator('#primary').is_disabled()
        draw({'mode':'report','report':{'completed':8,'earned':'1200','xp':'80','seconds':1080}})
        assert page.locator('#earned').inner_text()=='$1 200' and page.locator('#duration').inner_text()=='18 мин'
        screenshot('report',True)
        page.locator('#primary').click();assert page.evaluate('window.sent.at(-1)')==['regal:constructionOfficeUI:close']
        draw({'mode':'report','report':{'completed':8,'earned':'fake','xp':'80','seconds':1080}});assert page.locator('#panel').is_hidden()
        draw({'mode':'error','code':'activityBusy'});assert 'экзамен' in page.locator('#description').inner_text()
        page.keyboard.press('Escape');assert page.evaluate('window.sent.at(-1)')==['regal:constructionOfficeUI:close']
        draw({'mode':'start','pending':False});assert page.locator('#experience').inner_text()=='Опыт недоступен'
        page.evaluate("document.documentElement.style.background='#d3d3d3'");assert page.locator('#panel').is_visible()
        assert not errors,errors
        print(f'{w}x{h}: Figma geometry, transparency, actual values, controls, error and pending')
        page.close()
    # No game bridge: no fabricated example, no actionable buttons.
    page=browser.new_page();page.goto(URL);assert page.locator('#panel').is_hidden();page.close()
    browser.close()
