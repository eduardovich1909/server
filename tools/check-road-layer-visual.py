"""Browser-only synthetic calibration fixture. Never modifies the game asset."""
import hashlib
import os
from pathlib import Path
import shutil
import tempfile
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get('REGAL_VISUAL_OUT', '/tmp/regal-road-layer'))
OUT.mkdir(parents=True, exist_ok=True)
def point(x, y):
    return dict(x=x, y=y, z=0, dimension=0)
def send(page, name, state):
    page.evaluate("([n,s])=>window.events[n](JSON.stringify(s))", [name, state])
with tempfile.TemporaryDirectory(prefix='regal-road-fixture-') as tmp, sync_playwright() as p:
    root = Path(tmp)/'regal'
    shutil.copytree(ROOT/'client_packages/regal', root, ignore=shutil.ignore_patterns('authorized-map.png'))
    file = root/'map/authorized-map.png'
    img = Image.new('RGB', (800,600), '#30353b')
    d = ImageDraw.Draw(img)
    for x in range(0,800,100): d.line((x,0,x,600), fill='#58626c', width=3)
    for y in range(0,600,100): d.line((0,y,800,y), fill='#58626c', width=3)
    d.text((10,20),'SYNTHETIC CALIBRATION TEST',fill='white')
    img.save(file)
    layer = dict(width=800,height=600,minX=-400,maxX=400,minY=-300,maxY=300,attribution='Synthetic fixture',sha256=hashlib.sha256(file.read_bytes()).hexdigest())
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        for mode in ['jobs','delivery-batch']:
            page=browser.new_page(viewport={'width':w,'height':h})
            errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            page.add_init_script("window.events={};window.sent=[];window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:(...a)=>window.sent.push(a)};")
            page.goto((root/mode/'index.html').as_uri())
            if mode=='jobs':
                event='regal:jobsUI:state'
                state=dict(status='ready',job='courier',nativeMap=True,mapPoints=[dict(id='courier',label='Курьер',**point(0,0))],mapPlayer=point(100,-100),roadLayer=layer)
                marker=page.get_by_role('button',name='Курьер',exact=True)
            else:
                event='regal:deliveryBatchUI:state'
                state=dict(batchId='b'*32,total=3,paid=0,expired=0,jobs=[dict(jobId=str(i+1)*32,address='Тест '+str(i+1),reward='100',xp=5,distance=300,destination=point(x,y)) for i,(x,y) in enumerate([(0,0),(200,150),(-100,-100)])],selected='1'*32,nativeMap=True,embeddedMap=True,mapPlayer=point(100,-150),roadLayer=layer)
                marker=page.get_by_role('button',name='Тест 1',exact=True)
            send(page,event,state)
            raster=page.locator('.regal-map-raster'); raster.wait_for(state='visible')
            assert 'Synthetic fixture' in page.locator('#map-note').inner_text()
            def aligned():
                return marker.evaluate("""m=>{const r=document.querySelector('.regal-map-raster');return Math.abs(parseFloat(m.style.left)-(parseFloat(r.style.left)+parseFloat(r.style.width)/2))<.01&&Math.abs(parseFloat(m.style.top)-(parseFloat(r.style.top)+parseFloat(r.style.height)/2))<.01;}""")
            assert aligned()
            page.get_by_role('button',name='Приблизить').click(); assert aligned()
            page.get_by_role('button',name='Показать все точки').click(); assert aligned()
            page.screenshot(path=str(OUT/f'{mode}-fixture-{w}x{h}.png'))
            send(page,event,{**state,'mapPlayer':point(500,500)});assert not raster.is_visible();assert 'Synthetic fixture' not in page.locator('#map-note').inner_text()
            send(page,event,{**state,'roadLayer':{**layer,'width':1600,'height':1200,'sha256':'a'*64}});page.wait_for_timeout(150);assert not raster.is_visible()
            # Missing image — checksum query changes, actual asset deleted only in temp copy.
            png=file.read_bytes();file.unlink()
            send(page,event,{**state,'roadLayer':{**layer,'sha256':'c'*64}});page.wait_for_timeout(150);assert not raster.is_visible()
            file.write_bytes(png)
            assert not errors,errors;page.close()
        print(f'{w}x{h}: F3 and batch, actual PNG decode, aligned zoom/reset, dimension and missing image fallback, no CSP bypass')
    browser.close()
