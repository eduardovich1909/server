"""Browser-only coordinate-schematic interaction: all positions are clearly synthetic test fixtures."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT',str(ROOT/'docs/design/implemented/delivery-embedded-map')));OUT.mkdir(parents=True,exist_ok=True)
SCENE=os.environ.get('REGAL_FIGMA_SCENE')
mock="window.events={};window.sent=[];window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:(...a)=>window.sent.push(a)};"
def send(page,event,value): page.evaluate("([n,v])=>window.events[n](JSON.stringify(v))",[event,value])
def point(x,y): return dict(x=x,y=y,z=30,dimension=0)
def open_page(browser,w,h,path):
    page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1,bypass_csp=True)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.add_init_script(mock);page.goto((ROOT/path).as_uri())
    if SCENE: page.evaluate("url=>{document.documentElement.style.backgroundImage='url('+url+')';document.documentElement.style.backgroundSize='cover';document.documentElement.style.backgroundPosition='center';}",Path(SCENE).resolve().as_uri())
    return page,errors
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page,errors=open_page(browser,w,h,'client_packages/regal/jobs/index.html')
        state=dict(status='ready',job='courier',nativeMap=True,schools=[dict(category='A'),dict(category='B')],mapPoints=[dict(id='courier',label='Курьер',**point(0,0)),dict(id='school:A',label='Автошкола A',**point(200,150)),dict(id='school:B',label='Автошкола B',**point(-100,-100))],mapPlayer=point(100,-150))
        send(page,'regal:jobsUI:state',state);page.evaluate('document.fonts.ready')
        pane=page.locator('#interactive-map');assert pane.is_visible();assert page.locator('.regal-map-marker').count()==3
        assert not page.locator('#decorative-map').is_visible();assert 'Схема' in page.locator('#map-note').inner_text()
        assert page.get_by_role('button',name='Курьер',exact=True).get_attribute('aria-pressed')=='true'
        page.screenshot(path=str(OUT/f'f3-schematic-{w}x{h}.png'))
        a=page.get_by_role('button',name='Курьер',exact=True);start=a.evaluate('e=>[e.style.left,e.style.top]')
        page.get_by_role('button',name='Приблизить').click();assert float(pane.get_attribute('data-zoom'))>1
        box=page.locator('.regal-map-viewport').bounding_box();x=box['x']+box['width']*.52;y=box['y']+box['height']*.28
        # Drag on the grid, not a clickable marker, and verify exact marker position changes.
        before=a.evaluate('e=>[e.style.left,e.style.top]');page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+18,y+12,steps=4);page.mouse.up()
        assert a.evaluate('e=>[e.style.left,e.style.top]')!=before
        page.mouse.move(x,y);page.mouse.wheel(0,-100);assert float(pane.get_attribute('data-zoom'))>1.5
        page.get_by_role('button',name='Показать все точки').click();assert pane.get_attribute('data-zoom')=='1.00';assert a.evaluate('e=>[e.style.left,e.style.top]')==start
        page.get_by_role('button',name='Автошкола B',exact=True).click();assert page.locator('#title').inner_text()=='Автошкола';assert page.locator('#category-B').get_attribute('aria-pressed')=='true'
        page.locator('#mark').click();assert page.evaluate('window.sent.at(-1)')==['regal:jobsUI:mark','B']
        send(page,'regal:jobsUI:state',{**state,'mapPoints':[dict(id='bad',label='bad',**point(0,0)),dict(id='bad',label='bad',**point(1,1))]});assert not pane.is_visible();assert page.locator('#native-map').is_visible()
        assert not errors,errors;page.close()
        page,errors=open_page(browser,w,h,'client_packages/regal/delivery-batch/index.html')
        jobs=[dict(jobId=str(i+1)*32,address='Тестовый адрес '+str(i+1),reward='100',xp=5,distance=300,destination=point(x,y)) for i,(x,y) in enumerate([(0,0),(200,150),(-100,-100),(160,-120),(-220,200)])]
        state=dict(batchId='b'*32,total=5,paid=0,expired=0,jobs=jobs,selected='2'*32,nativeMap=True,embeddedMap=True,mapPlayer=point(100,-150))
        send(page,'regal:deliveryBatchUI:state',state);page.evaluate('document.fonts.ready')
        assert page.locator('#batch-interactive-map').is_visible() and page.locator('.regal-map-marker').count()==5
        assert page.get_by_role('button',name='Тестовый адрес 2',exact=True).get_attribute('aria-pressed')=='true'
        page.screenshot(path=str(OUT/f'batch-schematic-{w}x{h}.png'))
        page.get_by_role('button',name='Тестовый адрес 5',exact=True).click();assert page.locator('.row').last.get_attribute('aria-pressed')=='true'
        assert page.get_by_role('button',name='Тестовый адрес 5',exact=True).get_attribute('aria-pressed')=='true'
        page.locator('.row').first.click();assert page.get_by_role('button',name='Тестовый адрес 1',exact=True).get_attribute('aria-pressed')=='true'
        page.locator('#start').click();assert page.evaluate('window.sent.at(-1)')==['regal:deliveryBatchUI:select','b'*32,'1'*32]
        send(page,'regal:deliveryBatchUI:state',{**state,'paid':1,'jobs':jobs[1:]});assert page.locator('.regal-map-marker').count()==4
        send(page,'regal:deliveryBatchUI:state',{**state,'embeddedMap':False});assert not page.locator('#batch-interactive-map').is_visible();assert page.locator('#map').is_visible()
        assert not errors,errors;page.close()
        print(f'{w}x{h}: F3 map fit, zoom, drag, reset, school selection; batch map selection, expiry/paid removal and fallback')
    browser.close()
