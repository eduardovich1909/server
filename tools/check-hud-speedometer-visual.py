"""Chromium CEF fixture only: driver telemetry vs absent passenger frame.
This does not claim GTA driver-seat or speedometer native acceptance.
"""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
out=Path(os.environ.get('REGAL_VISUAL_OUTPUT','/tmp/regal-hud-speedometer'))
out.mkdir(parents=True,exist_ok=True)
url=(root/'client_packages/regal/hud/index.html').as_uri()
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM'),args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h})
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_init_script("window.events={};window.mp={events:{add:(n,f)=>window.events[n]=f}}")
        page.goto(url)
        page.evaluate("document.documentElement.style.background='#393d42'; document.fonts.ready")
        page.evaluate("x=>events['regal:hud:draw'](JSON.stringify(x))",{'v':1,'sessionId':1})
        def context(v):
            page.evaluate("x=>events['regal:hud:context'](JSON.stringify(x))",v)
        def shot(name):
            page.screenshot(path=str(out/f'{name}-{w}x{h}.png'))
        instrument=page.locator('#instrument')
        context({'radarHidden':False,'vehicle':{'speed':0}})
        assert instrument.is_visible() and page.locator('#vehicle-speed').inner_text()=='0'
        b=instrument.bounding_box()
        assert b and b['x']>=0 and b['y']>=0 and b['x']+b['width']<=w+1 and b['y']+b['height']<=h+1,b
        shot('driver-zero')
        context({'radarHidden':False,'vehicle':{'speed':36,'rpm':30,'gear':2,'engine':True,'locked':False,'lights':'low','belted':False}})
        assert instrument.is_visible() and page.locator('#vehicle-speed').inner_text()=='36'
        moving=instrument.bounding_box()
        assert moving and moving['x']>=0 and moving['y']>=0 and moving['x']+moving['width']<=w+1 and moving['y']+moving['height']<=h+1,moving
        # Optional indicator row changes the panel extent; retain its right anchor.
        assert abs(b['x']+b['width']-moving['x']-moving['width'])<=1,(b,moving)
        shot('driver-moving')
        context({'radarHidden':False})
        assert instrument.is_hidden()
        shot('passenger-or-unknown')
        context({'radarHidden':False,'vehicle':{'speed':-1}})
        assert instrument.is_hidden() and not errors,errors
        print(f'{w}x{h}: visible 0,36; absent/invalid hidden; instrument within viewport')
        page.close()
    browser.close()
