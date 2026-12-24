"""Browser verification for approved construction HUD. Native GTA not simulated."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT',str(ROOT/'docs/design/implemented/construction-hud')))
OUT.mkdir(parents=True,exist_ok=True)
URL=(ROOT/'client_packages/regal/hud/index.html').as_uri()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1)
        errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
        page.add_init_script("window.events={};window.mp={events:{add:(n,f)=>window.events[n]=f}};")
        page.goto(URL)
        page.evaluate("document.documentElement.style.background='#393d42'")
        page.evaluate("window.events['regal:hud:draw'](JSON.stringify({v:1,sessionId:42}))")
        assert page.locator('body').evaluate("e=>getComputedStyle(e).backgroundColor")=='rgba(0, 0, 0, 0)'
        scale=min(w/1440,h/810)
        def draw(state,**extras):
            page.evaluate("s=>window.events['regal:hud:context'](JSON.stringify(s))",{'construction':state,**extras})
        def box(selector,width,height,right=None,top=None,bottom=None):
            b=page.locator(selector).bounding_box()
            assert abs(b['width']-width*scale)<2 and abs(b['height']-height*scale)<2,b
            if right is not None:assert abs(w-b['x']-b['width']-right*scale)<2,b
            if top is not None:assert abs(b['y']-top*scale)<2,b
            if bottom is not None:assert abs(h-b['y']-b['height']-bottom*scale)<2,b
            assert b['x']>=0 and b['y']>=0 and b['x']+b['width']<=w+1 and b['y']+b['height']<=h+1,b
        def screenshot(name):
            page.evaluate("document.fonts.ready")
            page.screenshot(path=str(OUT/f'{name}-{w}x{h}.png'))
        draw({'kind':'pickup','distance':0,'action':'pickup'})
        box('#construction-task',336,134,right=32,top=132);box('#construction-action',420,46,bottom=54)
        assert page.locator('#construction-action-text').inner_text()=='Взять стройматериалы'
        screenshot('pickup')
        draw({'kind':'carrying','distance':38});assert page.locator('#construction-action').is_hidden()
        draw({'kind':'carrying','distance':0,'action':'build'})
        assert page.locator('#construction-step').inner_text()=='02/03';screenshot('carry')
        draw({'kind':'building','distance':0,'progress':.65})
        box('#construction-progress',404,82,bottom=18)
        assert page.locator('#construction-percent').inner_text()=='65%'
        assert page.locator('#construction-action').is_hidden();screenshot('building')
        draw({'kind':'building','progress':1});assert page.locator('#construction-paid').is_hidden()
        draw({'kind':'paid','reward':'150','xp':10,'completed':1,'nextPickup':True})
        box('#construction-paid',336,180,right=32,top=132)
        assert page.locator('#construction-paid-total').inner_text()=='Сделано: 1';screenshot('paid')
        draw({'kind':'paid','reward':'150','xp':10});assert page.locator('#construction-paid-total').is_hidden()
        draw({'kind':'pickup','distance':0,'action':'pickup'},welcome=True)
        assert page.locator('#construction-action').is_hidden() and page.locator('#welcome-prompt').is_visible()
        draw({'kind':'offShift','action':'officeOpen'},delivery={'kind':'warehouse','near':True})
        assert page.locator('#construction-action').is_hidden() and page.locator('#delivery-action').is_visible()
        draw({'kind':'offShift','action':'officeOpen'},courier={'kind':'pickup','reward':'250','near':True})
        assert page.locator('#construction-action').is_visible() and page.locator('#courier-action').is_hidden()
        draw({'kind':'building','progress':-1});assert page.locator('#construction-progress').is_hidden()
        draw({'kind':'pickup','action':'pickup'},paused=True);assert page.locator('#hud').is_hidden()
        draw(None);assert page.locator('#construction-task').is_hidden() and page.locator('#construction-action').is_hidden()
        draw(None,dealer=True)
        assert page.locator('#welcome-prompt').is_visible()
        assert page.locator('#near-key').inner_text()=='E'
        assert page.locator('#near-title').inner_text()=='Автосалон'
        assert page.locator('#near-action').inner_text()=='Открыть автосалон'
        b=page.locator('#welcome-prompt').bounding_box()
        assert b['x']>=0 and b['y']>=0 and b['x']+b['width']<=w+1 and b['y']+b['height']<=h+1,b
        for key in ['#near-title','#near-action']:
            assert page.locator(key).evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        screenshot('dealer-prompt')
        draw(None,dealer=True,garage=True)
        assert page.locator('#near-key').inner_text()=='G'
        draw(None)
        assert page.locator('#welcome-prompt').is_hidden()
        assert not errors,errors
        print(f'{w}x{h}: all four Figma states, real fields, one contextual E, transparent HUD')
        page.close()
    browser.close()
