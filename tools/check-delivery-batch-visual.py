"""Browser-only owner Figma 1:6 and 2:29 batch screen checks, not GTA."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUT',str(ROOT/'docs/design/implemented/delivery-batch')));OUT.mkdir(parents=True,exist_ok=True)
SCENE=os.environ.get('REGAL_FIGMA_SCENE')
mock="window.events={};window.sent=[];window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:(...a)=>window.sent.push(a)};"
def background(page):
    if SCENE:
        page.evaluate("url=>{document.documentElement.style.backgroundImage='url('+url+')';document.documentElement.style.backgroundSize='cover';document.documentElement.style.backgroundPosition='center';}",Path(SCENE).resolve().as_uri())
    else: page.evaluate("document.documentElement.style.background='#6a7175'")
def send(page,event,value): page.evaluate("([n,v])=>window.events[n](JSON.stringify(v))",[event,value])
def job(i): return dict(jobId=str(i+1)*32,address=['Алта-стрит, 18','Хавик-авеню, 42','Пауэр-стрит, 11','Элгин-авеню, 7','Тестовый адрес 5'][i],reward=str(100+i*10),xp=5,remainingSeconds=800,distance=600+i*300)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1,bypass_csp=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.add_init_script(mock)
        page.goto((ROOT/'client_packages/regal/delivery-warehouse/index.html').as_uri());background(page)
        send(page,'regal:deliveryWarehouseUI:state',dict(rank='forwarder',offers=[dict(routeId='docs',type='documents',address='Тест',reward='120',xp=5)],batches=[dict(groupId='small',count=3,reward='300',xp=15),dict(groupId='large',count=5,reward='600',xp=25)],error=''))
        page.locator('.offer[data-kind=batch]').click();assert '5 отправлений' in page.locator('#start').inner_text();page.locator('.offer[data-kind=batch]').click();assert '3 отправления' in page.locator('#start').inner_text();page.locator('.offer[data-kind=batch]').click();assert '5 отправлений' in page.locator('#start').inner_text();page.screenshot(path=str(OUT/f'batch-warehouse-{w}x{h}.png'))
        page.locator('#start').click();assert page.evaluate("window.sent.some(x=>x[0]==='regal:deliveryWarehouseUI:batchStart'&&x[1]==='large')")
        page.goto((ROOT/'client_packages/regal/delivery-batch/index.html').as_uri());background(page)
        send(page,'regal:deliveryBatchUI:state',dict(batchId='b'*32,total=5,paid=1,expired=0,jobs=[job(i) for i in range(4)],selected='2'*32,nativeMap=True))
        page.evaluate('document.fonts.ready');assert page.locator('.row').count()==4;assert page.locator('.row').nth(1).get_attribute('aria-pressed')=='true'
        scale=min(w/1440,h/810);box=page.locator('.panel').bounding_box();assert abs(box['width']-1080*scale)<2 and abs(box['height']-656*scale)<2
        assert page.locator('#total').inner_text()=='$460';assert page.locator('#map').is_visible();page.screenshot(path=str(OUT/f'batch-route-{w}x{h}.png'))
        page.locator('.row').nth(3).click();page.locator('#start').click();assert page.evaluate("window.sent.some(x=>x[0]==='regal:deliveryBatchUI:select'&&x[2]==='4'.repeat(32))")
        send(page,'regal:deliveryBatchUI:state',dict(batchId='b'*32,total=5,paid=0,expired=0,jobs=[job(i) for i in range(5)],selected='5'*32,nativeMap=False))
        assert not page.locator('#map').is_visible();assert page.locator('.row').count()==5
        last=page.locator('.row').last.bounding_box();rows=page.locator('.rows').bounding_box();assert last['y']+last['height']<=rows['y']+rows['height']+1,(last,rows)
        page.screenshot(path=str(OUT/f'batch-five-{w}x{h}.png'));page.keyboard.press('Escape');assert page.evaluate("window.sent.some(x=>x[0]==='regal:deliveryBatchUI:close')")
        page.goto((ROOT/'client_packages/regal/hud/index.html').as_uri());background(page);send(page,'regal:hud:draw',dict(v=1,sessionId=1))
        send(page,'regal:hud:context',dict(delivery=dict(kind='batchSelect',total=5,paid=2,expired=1,near=True,route=False)))
        assert page.locator('#delivery-progress').inner_text()=='Доставлено  2/5  •  Истекло 1';assert page.locator('#delivery-action-text').inner_text()=='Выбрать адрес'
        send(page,'regal:hud:context',dict(delivery=dict(kind='delivery',jobId='a'*32,address='Хавик-авеню, 42',type='parcel',reward='180',xp=5,distance=600,total=5,paid=2,expired=1,near=True,chooseAddress=True,route=True)))
        assert page.locator('#delivery-progress').inner_text()=='Доставлено  2/5  •  Истекло 1';assert page.locator('#delivery-action-text').inner_text()=='Выбрать адрес';page.screenshot(path=str(OUT/f'batch-hud-{w}x{h}.png'))
        send(page,'regal:hud:context',dict(delivery=dict(kind='paid',jobId='a'*32,reward='180',xp=5,total=5,paid=3,expired=1,nextBatch=True,near=False)))
        assert page.locator('#delivery-paid-fill').evaluate('e=>e.style.width')=='60%';assert page.locator('#delivery-paid-progress').inner_text()=='Доставлено 3 из 5 • Истекло 1';assert page.locator('#delivery-paid-next').inner_text()=='Выберите следующий адрес';page.screenshot(path=str(OUT/f'batch-paid-{w}x{h}.png'))
        send(page,'regal:hud:context',dict(delivery=dict(kind='batchRestored',total=5,paid=2,expired=1,remainingSeconds=121,near=True)))
        assert '2 посылки' in page.locator('#delivery-restored-time').inner_text();assert page.locator('#delivery-restored-action').is_visible();page.screenshot(path=str(OUT/f'batch-restored-{w}x{h}.png'))
        assert not errors,errors;page.close();print(f'{w}x{h}: warehouse, 4/5-route layout, selection, progress and receipt')
    browser.close()
