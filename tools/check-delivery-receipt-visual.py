"""Browser-only owner Figma receipt/reconnect checks with confirmed test values; not GTA."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT','/tmp/regal-receipt-visual'));OUT.mkdir(parents=True,exist_ok=True)
SCENE=os.environ.get('REGAL_FIGMA_SCENE')
mock="window.events={};window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:()=>{}};"
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1,bypass_csp=True)
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_init_script(mock);page.goto((ROOT/'client_packages/regal/hud/index.html').as_uri())
        if SCENE:
            page.evaluate("url=>{document.documentElement.style.backgroundImage='url('+url+')';document.documentElement.style.backgroundSize='cover';document.documentElement.style.backgroundPosition='center';}",Path(SCENE).resolve().as_uri())
        else: page.evaluate("document.documentElement.style.background='#6a7175'")
        page.evaluate("window.events['regal:hud:draw'](JSON.stringify({v:1,sessionId:1}))")
        page.evaluate("window.events['regal:hud:context'](JSON.stringify({delivery:{kind:'paid',jobId:'a'.repeat(32),reward:'180',xp:35,nextWarehouse:true}}))")
        scale=min(w/1440,h/810);box=page.locator('#delivery-paid').bounding_box()
        assert abs(box['width']-344*scale)<2 and abs(box['height']-224*scale)<2,box
        assert page.locator('#delivery-paid-money').inner_text()=='+$180'
        assert page.locator('#delivery-paid-xp').inner_text()=='+35 XP'
        assert page.locator('#delivery-paid-progress').inner_text()=='Доставлено 1 из 1'
        assert not page.locator('#delivery-task').is_visible()
        page.evaluate('document.fonts.ready');page.screenshot(path=str(OUT/f'paid-{w}x{h}.png'))
        page.evaluate("window.events['regal:hud:context'](JSON.stringify({delivery:{kind:'restored',jobId:'a'.repeat(32),address:'Хавик-авеню, 42',type:'documents',reward:'180',xp:35,remainingSeconds:1080,near:true,route:true}}))")
        box=page.locator('#delivery-restored').bounding_box()
        assert abs(box['width']-415*scale)<2 and abs(box['height']-230*scale)<2,box
        assert '18 мин' in page.locator('#delivery-restored-time').inner_text()
        assert page.locator('#delivery-restored-action').is_visible() and not page.locator('#delivery-paid').is_visible()
        page.screenshot(path=str(OUT/f'restored-{w}x{h}.png'))
        page.evaluate("window.events['regal:hud:context'](JSON.stringify({deliveryOffice:true,delivery:{kind:'restored',jobId:'a'.repeat(32),address:'Адрес стенда',type:'documents',reward:'180',xp:35,remainingSeconds:1080,near:true,route:true}}))")
        assert not page.locator('#delivery-restored-action').is_visible()
        assert 'восстановлен' in page.locator('#delivery-restored-status').inner_text()
        page.evaluate("window.events['regal:hud:context'](JSON.stringify({delivery:{kind:'restored',jobId:'a'.repeat(32),address:'Адрес стенда',type:'documents',reward:'180',xp:35,remainingSeconds:-1}}))")
        assert not page.locator('#delivery-restored').is_visible()
        assert not errors,errors;page.close()
        print(f'{w}x{h}: Figma receipt/recovery geometry, verified values, E precedence and bad duration rejection')
    browser.close()
