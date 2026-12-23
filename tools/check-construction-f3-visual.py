"""Browser visual and bridge checks for approved Figma 2:9. No GTA claims."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT',str(ROOT/'docs/design/implemented/construction-f3')))
OUT.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1)
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_init_script("window.events={};window.sent=[];window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:(...args)=>window.sent.push(args)};")
        page.goto((ROOT/'client_packages/regal/jobs/index.html').as_uri())
        # Neutral test scene only, never shipped as a UI background.
        page.evaluate("document.documentElement.style.background='#393d42'")
        def draw(state):
            page.evaluate("s=>window.events['regal:jobsUI:state'](JSON.stringify(s))",state)
        state={'status':'ready','job':None,'construction':{'uniform':True},'nativeMap':True,'schools':[{'category':'A'},{'category':'B'}]}
        draw(state);page.evaluate('document.fonts.ready')
        assert page.locator('#construction-panel').is_visible() and not page.locator('#office').is_visible()
        assert page.locator('#construction-requirement').inner_text()=='Каска и служебная форма — бесплатно. Можно начать без опыта.'
        box=page.locator('.panel').bounding_box();scale=min(w/1440,h/810)
        assert abs(box['width']-1032*scale)<2 and abs(box['height']-578*scale)<2,box
        assert box['x']>=0 and box['y']>=0 and box['x']+box['width']<=w+1 and box['y']+box['height']<=h+1
        assert page.locator('body').evaluate("e=>getComputedStyle(e).backgroundColor")=='rgba(0, 0, 0, 0)'
        for selector in ['.construction-details','.construction-map','#construction-mark','#construction-map']:
            b=page.locator(selector).bounding_box()
            assert b['x']>=box['x'] and b['y']>=box['y'] and b['x']+b['width']<=box['x']+box['width'] and b['y']+b['height']<=box['y']+box['height'],b
        page.screenshot(path=str(OUT/f'construction-f3-{w}x{h}.png'))
        page.locator('#construction-mark').click();assert page.evaluate('window.sent.at(-1)')==['regal:jobsUI:mark','construction']
        assert page.locator('#construction-mark').is_disabled()
        draw(state);page.locator('#construction-map').click();assert page.evaluate('window.sent.at(-1)')==['regal:jobsUI:map','construction']
        draw({**state,'nativeMap':False,'construction':{'uniform':False},'schools':[]})
        assert not page.locator('#construction-map').is_visible() and 'бесплатно' not in page.locator('#construction-requirement').inner_text()
        assert page.locator('#tab-important').is_disabled()
        draw({**state,'job':'courier'})
        assert page.locator('#office').is_visible() and page.locator('#job-construction').is_visible()
        page.locator('#job-construction').click();assert page.locator('#construction-panel').is_visible()
        page.locator('#tab-important').click();assert page.locator('#school-panel').is_visible()
        page.locator('#tab-work').click();assert page.locator('#construction-panel').is_visible()
        page.locator('#job-courier').click();assert page.locator('#office').is_visible()
        page.locator('#mark').click();assert page.evaluate('window.sent.at(-1)')==['regal:jobsUI:mark']
        draw({'status':'unavailable'});assert not page.locator('#construction-panel').is_visible()
        page.keyboard.press('Escape');assert page.evaluate('window.sent.at(-1)')==['regal:jobsUI:close']
        assert not errors,errors
        print(f'{w}x{h}: F3 geometry, transparency, exact IDs, mixed tabs, unavailable controls')
        page.close()
    browser.close()
