"""Browser-only owner Figma parcel card checks; not GTA."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT','/tmp/regal-parcel-visual'))
OUT.mkdir(parents=True,exist_ok=True)
SCENE=os.environ.get('REGAL_FIGMA_SCENE')
mock="window.events={};window.sent=[];window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:(...a)=>window.sent.push(a)};"
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1,bypass_csp=True)
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_init_script(mock);page.goto((ROOT/'client_packages/regal/inventory/index.html').as_uri())
        if SCENE:
            page.evaluate("url=>{document.documentElement.style.backgroundImage='url('+url+')';document.documentElement.style.backgroundSize='cover';document.documentElement.style.backgroundPosition='center';}",Path(SCENE).resolve().as_uri())
        else: page.evaluate("document.documentElement.style.background='#6a7175'")
        page.evaluate("window.events['regal:inventoryUI:state'](JSON.stringify({status:'ready',items:[{slot:1,item:'delivery_parcel',quantity:1,label:'Запечатанная посылка',parcelJobId:'a'.repeat(32)}],version:'1',canMove:true,ground:{status:'ready',items:[]}}))")
        page.locator('#slots .slot').first.click()
        assert page.locator('#parcel-info').is_visible()
        assert not page.locator('#drop-ground').is_visible()
        page.locator('#parcel-info').click()
        assert page.locator('#parcel-route').is_disabled()
        assert not page.locator('#inventory-shell').is_visible()
        page.evaluate("window.events['regal:inventoryUI:parcelResult'](JSON.stringify({jobId:'a'.repeat(32),status:'ready',address:'Хавик-авеню, 42'}))")
        assert page.locator('#parcel-title').inner_text()=='Посылка #AAAAAA'
        assert page.locator('#parcel-route').is_enabled()
        page.evaluate("window.events['regal:inventoryUI:refreshing']()")
        assert page.locator('#parcel-route').is_disabled()
        page.evaluate("window.events['regal:inventoryUI:state'](JSON.stringify({status:'ready',items:[{slot:1,item:'delivery_parcel',quantity:1,label:'Запечатанная посылка',parcelJobId:'a'.repeat(32)}],version:'2',canMove:true}))")
        assert page.locator('#parcel-route').is_enabled()
        scale=min(w/1440,h/810);box=page.locator('.parcel-card').bounding_box()
        assert abs(box['width']-524*scale)<2 and abs(box['height']-444*scale)<2,box
        page.evaluate('document.fonts.ready')
        page.screenshot(path=str(OUT/f'parcel-{w}x{h}.png'))
        page.locator('#parcel-route').click()
        assert page.evaluate("window.sent.some(x=>x[0]==='regal:inventoryUI:parcelRoute'&&x[1]==='a'.repeat(32))")
        assert page.locator('#parcel-route').is_disabled()
        page.keyboard.press('Escape')
        assert page.locator('#inventory-shell').is_visible() and not page.locator('#parcel-overlay').is_visible()
        page.locator('#slots .slot').first.click();page.locator('#parcel-info').click()
        assert page.locator('#parcel-overlay').is_visible()
        page.evaluate("window.events['regal:inventoryUI:state'](JSON.stringify({status:'ready',items:[],version:'3',canMove:true}))")
        assert page.locator('#inventory-shell').is_visible() and not page.locator('#parcel-overlay').is_visible()
        assert page.locator('#slots .slot').first.evaluate('(el)=>el===document.activeElement')
        assert page.locator('#count').inner_text()=='0 / 100'
        assert not errors,errors;page.close()
        print(f'{w}x{h}: Figma card geometry, confirmed address, route intent, ESC, protected parcel and removal focus')
    browser.close()
