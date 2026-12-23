"""Browser-only owner Figma warehouse + one-order HUD checks, not GTA."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT',str(ROOT/'docs/design/implemented/delivery-warehouse')))
OUT.mkdir(parents=True,exist_ok=True)
SCENE=os.environ.get('REGAL_FIGMA_SCENE')
mock="window.events={};window.sent=[];window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:(...a)=>window.sent.push(a)};"
def background(page):
    if SCENE:
        page.evaluate("url=>{document.documentElement.style.backgroundImage='url('+url+')';document.documentElement.style.backgroundSize='cover';document.documentElement.style.backgroundPosition='center';}",Path(SCENE).resolve().as_uri())
    else: page.evaluate("document.documentElement.style.background='#6a7175'")
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1,bypass_csp=True)
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_init_script(mock);page.goto((ROOT/'client_packages/regal/delivery-warehouse/index.html').as_uri());background(page)
        assert page.locator('#start').is_disabled()
        page.evaluate("window.events['regal:deliveryWarehouseUI:state'](JSON.stringify({rank:'courier',offers:[{routeId:'docs',type:'documents',reward:'120',xp:5,address:'Адрес стенда'},{routeId:'food',type:'food',reward:'150',xp:5,address:'Адрес стенда'},{routeId:'parcel',type:'parcel',scope:'city',reward:'320',xp:8,address:'Адрес стенда'},{routeId:'fragile',type:'fragile',reward:'390',xp:10,address:'Адрес стенда'}],error:''}))")
        page.evaluate('document.fonts.ready')
        assert page.locator('#start').is_enabled()
        assert page.locator('#rank').inner_text()=='КУРЬЕР'
        assert page.locator('.offer[data-kind=parcel] small').inner_text()=='По городу • 1 адрес'
        assert page.locator('.offer[data-kind=documents]').get_attribute('aria-pressed')=='true'
        assert page.locator('.offer[data-kind=batch]').is_disabled()
        assert page.locator('.offer[data-kind=batch] span').inner_text()=='Недоступно'
        assert page.locator('.offer[data-kind=fragile]').is_enabled()
        page.locator('.offer[data-kind=fragile]').click()
        assert 'без оплаты и XP' in page.locator('#status').inner_text()
        page.screenshot(path=str(OUT/f'fragile-warehouse-{w}x{h}.png'))
        page.locator('.offer[data-kind=parcel]').click();assert page.locator('.offer[data-kind=parcel]').get_attribute('aria-pressed')=='true'
        scale=min(w/1440,h/810);box=page.locator('.panel').bounding_box()
        assert abs(box['width']-930*scale)<2 and abs(box['height']-640*scale)<2,box
        assert box['x']>=0 and box['y']>=0 and box['x']+box['width']<=w+1 and box['y']+box['height']<=h+1
        page.screenshot(path=str(OUT/f'warehouse-{w}x{h}.png'))
        page.locator('#start').click();assert page.evaluate("window.sent.some(x=>x[0]==='regal:deliveryWarehouseUI:start'&&x[1]==='parcel')")
        page.evaluate("window.events['regal:deliveryWarehouseUI:pending']()");assert page.locator('#start').is_disabled()
        page.evaluate("window.events['regal:deliveryWarehouseUI:state'](JSON.stringify({offers:[{routeId:'docs',type:'documents',reward:'120',xp:5,address:'Адрес стенда'}],error:'full'}))")
        assert 'Нет свободного места' in page.locator('#status').inner_text()
        page.evaluate("window.events['regal:deliveryWarehouseUI:state'](JSON.stringify({offers:[{routeId:'docs',type:'documents',reward:'120',xp:5,address:'Адрес стенда'}],error:'recipientUnavailable'}))")
        assert page.locator('#status').inner_text()=='Получатель сейчас недоступен.'
        page.keyboard.press('Escape');assert page.evaluate("window.sent.some(x=>x[0]==='regal:deliveryWarehouseUI:close')")
        assert not errors,errors;page.close()
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1,bypass_csp=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.add_init_script(mock)
        page.goto((ROOT/'client_packages/regal/hud/index.html').as_uri());background(page)
        page.evaluate("window.events['regal:hud:draw'](JSON.stringify({v:1,sessionId:1}))")
        page.evaluate("window.events['regal:hud:context'](JSON.stringify({delivery:{kind:'delivery',jobId:'a'.repeat(32),address:'Хавик-авеню, 42',type:'parcel',reward:'180',xp:5,distance:600,near:true,route:true}}))")
        page.evaluate('document.fonts.ready')
        assert page.locator('#delivery-number').inner_text()=='#AAAAAA'
        assert page.locator('#delivery-progress').inner_text()=='Доставлено  0/1'
        assert page.locator('#delivery-action').is_visible()
        assert not page.locator('#courier-task').is_visible()
        box=page.locator('#delivery-task').bounding_box()
        assert abs(box['width']-320*scale)<2 and abs(box['height']-192*scale)<2,box
        page.screenshot(path=str(OUT/f'hud-{w}x{h}.png'))
        page.evaluate("window.events['regal:hud:context'](JSON.stringify({delivery:{kind:'handoff',jobId:'a'.repeat(32),address:'Хавик-авеню, 42',type:'parcel',reward:'180',xp:5,distance:0,near:false,route:true}}))")
        assert page.locator('#delivery-detail').inner_text()=='Передача посылки…'
        assert not page.locator('#delivery-action').is_visible() and not page.locator('#delivery-paid').is_visible()
        page.screenshot(path=str(OUT/f'handoff-{w}x{h}.png'))
        page.evaluate("window.events['regal:hud:context'](JSON.stringify({delivery:{kind:'interrupted',jobId:'a'.repeat(32),address:'Хавик-авеню, 42',type:'parcel',reward:'180',xp:5,distance:0,near:false,route:true}}))")
        assert page.locator('#delivery-detail').inner_text()=='Передача прервана'
        assert not page.locator('#delivery-action').is_visible() and not page.locator('#delivery-paid').is_visible()
        page.evaluate("window.events['regal:hud:context'](JSON.stringify({delivery:{kind:'recipientUnavailable',jobId:'a'.repeat(32),address:'Хавик-авеню, 42',type:'parcel',reward:'180',xp:5,distance:0,near:true,route:true}}))")
        assert page.locator('#delivery-detail').inner_text()=='Получатель недоступен'
        assert not page.locator('#delivery-action').is_visible() and not page.locator('#delivery-paid').is_visible()
        page.screenshot(path=str(OUT/f'recipient-unavailable-{w}x{h}.png'))
        page.evaluate("window.events['regal:hud:context'](JSON.stringify({delivery:{kind:'damaged',jobId:'a'.repeat(32),near:false}}))")
        assert page.locator('#delivery-address').inner_text()=='Посылка повреждена'
        assert page.locator('#delivery-price').inner_text()=='' and not page.locator('#delivery-paid').is_visible() and not page.locator('#delivery-action').is_visible()
        page.screenshot(path=str(OUT/f'fragile-damaged-{w}x{h}.png'))
        assert not errors,errors;page.close()
        print(f'{w}x{h}: warehouse geometry, choices, pending/error, valid professional HUD and E')
    browser.close()
