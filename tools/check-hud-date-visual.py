"""Browser-only factual HUD date fixture; GTA native radar is not rasterized."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get('REGAL_VISUAL_OUTPUT', '/tmp/regal-hud-date'))
OUT.mkdir(parents=True, exist_ok=True)
URL = (ROOT/'client_packages/regal/hud/index.html').as_uri()
COMMON = dict(clock='12:45', weather='changing', street='Площадь Легиона',
              district='Лос-Сантос', radarHidden=False, cash='125400')
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,
                                 args=['--no-sandbox', '--disable-dev-shm-usage'])
    for width, height in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page = browser.new_page(viewport=dict(width=width,height=height),device_scale_factor=1)
        errors = []
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.add_init_script("window.events={};window.mp={events:{add:(n,f)=>window.events[n]=f}}")
        page.goto(URL)
        page.evaluate("document.documentElement.style.background='#393d42';document.fonts.ready")
        def draw(v):
            page.evaluate("v=>events['regal:hud:draw'](JSON.stringify(v))",v)
        def context(v):
            page.evaluate("v=>events['regal:hud:context'](JSON.stringify(v))",v)
        def shot(name):
            page.screenshot(path=str(OUT/f'hud-date-{name}-{width}x{height}.png'))
        def reserve():
            box=page.locator('.map-context').bounding_box()
            bottom=page.locator('.map-context').evaluate("e=>parseFloat(getComputedStyle(e).bottom)")
            assert box['y']>=0 and box['x']>=0 and box['x']+box['width']<=width+1,box
            assert abs(box['y']+box['height']-(height-bottom))<=1,(box,bottom)
        draw(dict(v=1,sessionId=42,health=90,armour=30,thirst=73))
        context(COMMON)
        baseline=page.locator('.map-context').bounding_box()
        assert page.locator('#game-date').is_hidden()
        assert page.locator('#hud-vitals').is_hidden()
        context({**COMMON,'date':'29.02.2000'})
        assert page.locator('#game-date').inner_text()=='29.02.2000'
        assert page.locator('#game-clock').inner_text()=='12:45'
        assert page.locator('#game-weather-label').inner_text()=='Смена погоды'
        assert page.locator('#cash-value').inner_text()=='$ 125\u202f400'
        assert page.locator('#thirst-row').is_visible() and page.locator('#hud-vitals').is_hidden()
        date=page.locator('#game-date').bounding_box()
        group=page.locator('#world-current').bounding_box()
        assert date['y']<=group['y']+1
        if date['y']+date['height']>group['y']+1:
            assert date['x']+date['width']<=group['x']+1,(date,group)
        for selector in ['#game-date','#game-clock','#game-weather-label']:
            assert page.locator(selector).evaluate('e=>e.scrollWidth<=e.clientWidth+1'),selector
        reserve()
        shot('full')
        context({**COMMON,'date':'29.02.1900'})
        assert page.locator('#game-date').is_hidden()
        assert page.locator('#game-date').text_content()==''
        assert page.locator('.map-context').bounding_box()==baseline
        shot('unknown')
        context({'date':'01.01.2026','radarHidden':False})
        assert page.locator('#game-date').inner_text()=='01.01.2026'
        assert page.locator('#world-current').is_hidden()
        assert page.locator('#location-pin').is_hidden()
        assert page.locator('#world-info').is_visible()
        reserve()
        shot('date-only')
        context({**COMMON,'date':'31.12.2025','clock':'23:59'})
        context({**COMMON,'date':'01.01.2026','clock':'00:00'})
        assert page.locator('#game-date').inner_text()=='01.01.2026'
        assert page.locator('#game-clock').inner_text()=='00:00'
        reserve()
        shot('rollover')
        context({**COMMON,'date':'01.01.2026','paused':True})
        assert page.locator('#hud').is_hidden() and page.locator('#game-date').text_content()==''
        context({'radarHidden':True})
        assert page.locator('#hud-vitals').is_visible() and page.locator('#game-date').is_hidden()
        context({**COMMON,'date':'01.01.2026'})
        draw(dict(v=1,sessionId=43))
        assert page.locator('#game-date').is_hidden()
        assert not errors,errors
        print(f'{width}x{height}: factual date, independent unknown, rollover, pause/reset and native radar reserve')
        page.close()
    browser.close()
