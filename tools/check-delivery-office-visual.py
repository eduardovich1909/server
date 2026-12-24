"""Browser-only owner Figma dispatcher and report checks; no native GTA claims."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT',str(ROOT/'docs/design/implemented/delivery-office')))
OUT.mkdir(parents=True,exist_ok=True)
SCENE=os.environ.get('REGAL_FIGMA_SCENE')
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1,bypass_csp=True)
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_init_script("window.events={};window.sent=[];window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:(...a)=>window.sent.push(a)};")
        page.goto((ROOT/'client_packages/regal/delivery-office/index.html').as_uri())
        if SCENE:
            page.evaluate("url=>{document.documentElement.style.backgroundImage='url('+url+')';document.documentElement.style.backgroundSize='cover';document.documentElement.style.backgroundPosition='center';}",Path(SCENE).resolve().as_uri())
        else: page.evaluate("document.documentElement.style.background='#6a7175'")
        assert not page.locator('#action').is_visible()
        assert page.locator('#rank').inner_text()=='—'
        page.evaluate("window.events['regal:deliveryOfficeUI:state'](JSON.stringify({code:'notReady',shift:null}))")
        assert not page.locator('#action').is_visible() and page.locator('#title').inner_text()=='Диспетчер недоступен'
        page.evaluate("window.events['regal:deliveryOfficeUI:state'](JSON.stringify({code:'ready',shift:null}))")
        page.evaluate('document.fonts.ready')
        assert page.locator('#action').is_enabled()
        assert page.locator('#rank').inner_text()=='—'
        assert page.locator('#scooter span').inner_text()=='Недоступно' and page.locator('#van span').inner_text()=='Недоступно'
        page.evaluate("window.events['regal:deliveryOfficeUI:state'](JSON.stringify({code:'activityBusy',shift:null}))")
        assert page.locator('#action').is_enabled() and page.locator('#status').inner_text()=='Завершите экзамен или другую рабочую операцию.'
        assert page.locator('#description').inner_text()=='Униформа пока недоступна на стенде.'
        page.evaluate("window.events['regal:deliveryOfficeUI:state'](JSON.stringify({code:'ready',shift:null,uniformStatus:'available'}))")
        assert page.locator('#description').inner_text()=='Форма выдаётся бесплатно на смену.'
        assert page.locator('.portrait').evaluate('e=>e.complete&&e.naturalWidth===1024&&e.naturalHeight===1280')
        assert page.locator('.option.scooter').get_attribute('aria-disabled')=='true'
        scale=min(w/1440,h/810)
        box=page.locator('#dispatcher').bounding_box()
        assert abs(box['width']-972*scale)<2 and abs(box['height']-610*scale)<2,box
        assert box['x']>=0 and box['y']>=0 and box['x']+box['width']<=w+1 and box['y']+box['height']<=h+1
        page.screenshot(path=str(OUT/f'dispatcher-{w}x{h}.png'))
        page.locator('#action').click();assert page.evaluate("window.sent.filter(x=>x[0]==='regal:deliveryOfficeUI:start').length")==1
        walking={"xp":"10","rank":{"id":"senior","label":"Старший курьер","level":3,"minXp":"10","nextXp":"20"},"scooter":False,"van":False,"assigned":False,"transportAvailable":False}
        page.evaluate("d=>window.events['regal:deliveryOfficeUI:state'](JSON.stringify(d))",{"code":"ready","shift":None,"service":walking,"ordersReady":True,"uniformStatus":"available"})
        assert page.locator('#rank').inner_text()=='СТАРШИЙ КУРЬЕР'
        assert page.locator('#walk').is_enabled() and page.locator('#scooter').is_disabled() and page.locator('#van').is_disabled()
        assert page.locator('#scooter span').inner_text()=='Недоступно' and page.locator('#van span').inner_text()=='Недоступно'
        page.screenshot(path=str(OUT/f'walking-only-{w}x{h}.png'))
        page.evaluate("d=>window.events['regal:deliveryOfficeUI:state'](JSON.stringify(d))",{"code":"ready","shift":{"state":"active","transport":"van"},"service":walking,"ordersReady":True})
        assert page.locator('#action').is_hidden() and page.locator('#van').is_disabled()
        assert 'недоступен' in page.locator('#status').inner_text()
        page.evaluate("window.events['regal:deliveryOfficeUI:state'](JSON.stringify({code:'notReady',shift:null}))")
        assert page.locator('#rank').inner_text()=='—' and page.locator('#action').is_hidden()
        page.screenshot(path=str(OUT/f'unknown-{w}x{h}.png'))
        profile={"xp":"100","rank":{"id":"courier","label":"Курьер","level":2,"minXp":"100","nextXp":"400"},"scooter":True,"van":False,"assigned":False,"transportAvailable":True}
        page.evaluate("d=>window.events['regal:deliveryOfficeUI:state'](JSON.stringify(d))",{"code":"ready","shift":None,"service":profile,"ordersReady":True,"uniformStatus":"available"})
        assert page.locator('.rank').inner_text()=='КУРЬЕР'
        assert page.locator('.option.scooter').is_enabled() and page.locator('.option.van').is_disabled()
        page.locator('.option.scooter').click();assert page.locator('.option.scooter').get_attribute('aria-pressed')=='true'
        page.screenshot(path=str(OUT/f'scooter-{w}x{h}.png'))
        page.locator('#action').click();assert page.evaluate("window.sent.at(-1)")==['regal:deliveryOfficeUI:start','scooter']
        active={"state":"active","transport":"scooter"}
        page.evaluate("d=>window.events['regal:deliveryOfficeUI:state'](JSON.stringify(d))",{"code":"ready","shift":active,"service":profile,"ordersReady":True})
        assert page.locator('.option.scooter').is_enabled();page.locator('.option.scooter').click();assert page.evaluate("window.sent.at(-1)")==['regal:deliveryOfficeUI:restore']
        page.screenshot(path=str(OUT/f'restore-{w}x{h}.png'))
        page.evaluate("window.events['regal:deliveryOfficeUI:pending']()")
        assert page.locator('#action').is_disabled()
        page.evaluate("window.events['regal:deliveryOfficeUI:state'](JSON.stringify({code:'started',shift:{state:'active'},uniformStatus:'worn'}))")
        assert page.locator('#title').inner_text()=='Смена начата' and page.locator('#description').inner_text()=='Служебная форма надета.'
        page.screenshot(path=str(OUT/f'uniform-{w}x{h}.png'))
        page.evaluate("window.events['regal:deliveryOfficeUI:state'](JSON.stringify({code:'started',shift:{state:'active'},uniformStatus:'unavailable'}))")
        assert page.locator('#description').inner_text()=='Форму надеть не удалось.'
        page.locator('#action').click();assert page.evaluate("window.sent.filter(x=>x[0]==='regal:deliveryOfficeUI:end').length")==1
        page.evaluate("window.events['regal:deliveryOfficeUI:state'](JSON.stringify({code:'ended',shift:{state:'ended'},report:{deliveries:12,earned:'2040',xp:'420',seconds:2700}}))")
        assert page.locator('#earned').inner_text()=='$2 040' and page.locator('#rate').inner_text()=='$2 720 / ч'
        assert page.locator('#duration').inner_text()=='45 мин' and page.locator('#xp').inner_text()=='+420 XP'
        box=page.locator('#report').bounding_box()
        assert abs(box['width']-660*scale)<2 and abs(box['height']-636*scale)<2,box
        page.screenshot(path=str(OUT/f'report-{w}x{h}.png'))
        page.locator('#done').click();assert page.evaluate("window.sent.some(x=>x[0]==='regal:deliveryOfficeUI:close')")
        assert not errors,errors
        print(f'{w}x{h}: correct dispatcher/report geometry, asset, actions, values and closure')
        page.close()
    browser.close()
