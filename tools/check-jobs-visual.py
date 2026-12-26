"""Browser-only F3 visual and interaction checks; no native GTA claims."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUTPUT',os.environ.get('REGAL_VISUAL_OUT',str(ROOT/'docs/design/implemented/delivery-jobs'))))
OUT.mkdir(parents=True,exist_ok=True)
SCENE=os.environ.get('REGAL_FIGMA_SCENE')
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={'width':w,'height':h},device_scale_factor=1,bypass_csp=True)
        errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_init_script("window.events={};window.sent=[];window.mp={events:{add:(n,f)=>window.events[n]=f},trigger:(...args)=>window.sent.push(args)};")
        page.goto((ROOT/'client_packages/regal/jobs/index.html').as_uri())
        if SCENE:
            scene=Path(SCENE).resolve().as_uri()
            page.evaluate("url=>{document.documentElement.style.backgroundImage='url('+url+')';document.documentElement.style.backgroundSize='cover';document.documentElement.style.backgroundPosition='center';}",scene)
        else: page.evaluate("document.documentElement.style.background='#6a7175'")
        assert not page.locator('#mark').is_visible()
        for name,state in [('loading',{'status':'loading'}),('empty',{'status':'ready','job':None,'nativeMap':False}),('unavailable',{'status':'unavailable'})]:
            page.evaluate("s=>window.events['regal:jobsUI:state'](JSON.stringify(s))",state)
            assert page.locator('#title').inner_text()=='Работы'
            assert page.locator('#brand-label').inner_text()=='RP' and page.locator('#description').is_hidden() and not page.locator('#description').inner_text()
            assert page.locator('#mark').is_hidden() and page.locator('#native-map').is_hidden() and page.locator('#status').is_visible()
            page.screenshot(path=str(OUT/f'{name}-{w}x{h}.png'))
        page.evaluate("window.events['regal:jobsUI:state'](JSON.stringify({status:'ready',job:'courier',nativeMap:true}))")
        page.evaluate('document.fonts.ready')
        assert page.locator('#mark').is_visible() and page.locator('#mark').is_enabled()
        assert page.locator('#title').inner_text()=='Курьер' and page.locator('#description').is_visible() and page.locator('#brand-label').inner_text()=='DELIVERY'
        assert page.locator('#decorative-map').evaluate('e=>e.complete&&e.naturalWidth===1024&&e.naturalHeight===1024')
        assert page.locator('#native-map').inner_text()=='Открыть карту GTA'
        assert page.locator('#native-map').is_enabled() and page.locator('.dot').count()==0
        box=page.locator('.panel').bounding_box();scale=min(w/1440,h/810)
        assert abs(box['width']-964*scale)<2 and abs(box['height']-580*scale)<2,box
        assert box['x']>=0 and box['y']>=0 and box['x']+box['width']<=w+1 and box['y']+box['height']<=h+1
        page.screenshot(path=str(OUT/f'jobs-{w}x{h}.png'))
        page.locator('#native-map').click()
        assert page.locator('#native-map').is_disabled() and page.locator('#mark').is_disabled()
        assert page.evaluate("window.sent.filter(x=>x[0]==='regal:jobsUI:map').length")==1
        page.evaluate("window.events['regal:jobsUI:state'](JSON.stringify({status:'ready',job:'courier',nativeMap:false}))")
        assert not page.locator('#native-map').is_visible()
        page.locator('#mark').click();assert page.locator('#mark').is_disabled()
        assert page.evaluate("window.sent.filter(x=>x[0]==='regal:jobsUI:mark').length")==1
        page.evaluate("window.events['regal:jobsUI:state'](JSON.stringify({status:'unavailable'}))")
        assert not page.locator('#mark').is_visible() and page.locator('#status').is_visible()
        assert page.locator('#title').inner_text()=='Работы' and page.locator('#description').is_hidden()
        page.evaluate("window.events['regal:jobsUI:state'](JSON.stringify({status:'ready',job:'trial-courier',nativeMap:true,trialRouteEnabled:true}))")
        assert page.locator('#title').inner_text()=='Пробная доставка'
        assert page.locator('#description').inner_text()=='Подойдите к точке выдачи\nи нажмите E пешком.'
        assert page.locator('#mark').inner_text()=='Отметить точку выдачи' and page.locator('#mark').is_enabled()
        assert page.locator('#map-note').inner_text()=='Иллюстрация • точка выдачи в GTA' and page.locator('#decorative-map').is_visible()
        assert page.locator('.dot').count()==0
        title=page.locator('#title').bounding_box();desc=page.locator('#description').bounding_box()
        assert title['y']+title['height']+5*scale<=desc['y'],(title,desc)
        assert page.locator('#title').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        page.screenshot(path=str(OUT/f'trial-pickup-{w}x{h}.png'))
        page.locator('#mark').click();assert page.evaluate("window.sent.at(-1)")==['regal:jobsUI:mark']
        page.evaluate("window.events['regal:jobsUI:state'](JSON.stringify({status:'ready',job:'trial-courier',nativeMap:false,trialRouteEnabled:false}))")
        assert page.locator('#mark').is_disabled() and not page.locator('#native-map').is_visible()
        assert 'Проверьте текущее поручение.' in page.locator('#description').inner_text()
        page.screenshot(path=str(OUT/f'trial-restricted-{w}x{h}.png'))
        page.evaluate("window.events['regal:jobsUI:state'](JSON.stringify({status:'ready',job:'courier',nativeMap:true,schools:[{category:'A'},{category:'B'}]}))")
        page.locator('#tab-important').click();assert page.locator('#title').inner_text()=='Автошкола' and not page.locator('#office').is_visible()
        assert page.locator('#category-A').get_attribute('aria-pressed')=='true';page.screenshot(path=str(OUT/f'school-{w}x{h}.png'))
        page.locator('#category-B').click();page.locator('#school-map').click();assert page.evaluate("window.sent.at(-1)")==['regal:jobsUI:map','B']
        page.evaluate("window.events['regal:jobsUI:state'](JSON.stringify({status:'ready',job:null,nativeMap:false,mode:'exam',schools:[{category:'A',licensed:false},{category:'B',licensed:false}]}))")
        assert page.locator('#mark').inner_text()=='Начать экзамен' and not page.locator('#tabs').is_visible();page.screenshot(path=str(OUT/f'instructor-{w}x{h}.png'))
        page.evaluate("window.events['regal:jobsUI:state'](JSON.stringify({status:'ready',job:null,nativeMap:false,mode:'exam',schools:[{category:'A',licensed:true},{category:'B',licensed:false}]}))")
        assert page.locator('#category-A').is_disabled() and page.locator('#category-B').get_attribute('aria-pressed')=='true'
        page.locator('#mark').click();assert page.evaluate("window.sent.at(-1)")==['regal:jobsUI:startExam','B']
        page.evaluate("window.events['regal:jobsUI:state'](JSON.stringify({status:'ready',job:null,nativeMap:false,mode:'exam',schools:[{category:'A',licensed:true}]}))")
        assert not page.locator('#mark').is_visible() and not page.locator('#category-B').is_visible()
        page.keyboard.press('Escape');assert page.evaluate("window.sent.some(x=>x[0]==='regal:jobsUI:close')")
        assert not errors,errors
        print(f'{w}x{h}: correct geometry, asset, mark gating and close')
        page.close()
    browser.close()
