"""Character creation CEF only: real catalogue, synthetic bridge; no GTA."""
import json
import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('REGAL_VISUAL_OUTPUT','/tmp/regal-appearance-visual'))
OUT.mkdir(parents=True,exist_ok=True)
catalog=json.loads(subprocess.check_output(['node','-e',
    "const c=require('./packages/rp/appearance/catalog');console.log(JSON.stringify({rev:0,mode:'creation',look:c.defaults,options:c.choices()}))"],cwd=ROOT))
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM'),args=['--no-sandbox','--disable-dev-shm-usage'])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        p=browser.new_page(viewport={'width':w,'height':h})
        errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
        p.add_init_script("window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...args)=>sent.push(args)}")
        p.goto((ROOT/'client_packages/regal/appearance/index.html').as_uri());p.evaluate('document.fonts.ready')
        assert p.locator('#finish').is_disabled()
        p.evaluate("s=>handlers['regal:styleUI:state'](JSON.stringify(s))",catalog)
        p.evaluate("handlers['regal:styleUI:view'](JSON.stringify({camera:false,preview:false,reason:'camera-busy'}))")
        assert p.locator('#view').is_hidden() and p.locator('#finish-label').inner_text()=='К выбору места'
        def checked(name):
            rail=p.locator('#controls').bounding_box();status=p.locator('#status').bounding_box();finish=p.locator('#finish').bounding_box()
            for r in [rail,status,finish,p.locator('#tools').bounding_box(),p.locator('#cancel').bounding_box()]:
                assert r and r['x']>=-1 and r['y']>=-1 and r['x']+r['width']<=w+1 and r['y']+r['height']<=h+1,(name,r)
            assert rail['y']+rail['height']+6<=status['y'],(w,h,name,rail,status)
            assert status['y']+status['height']+6<=finish['y'],(w,h,name,status,finish)
            assert abs(rail['x']-finish['x'])<=1 and abs(rail['width']-finish['width'])<=1
            assert abs(finish['y']+finish['height']-(h-h*.0445))<=1
            assert abs(finish['height']-h*.08)<=1
            assert p.locator('#status').evaluate('e=>e.scrollWidth<=e.clientWidth+1 && e.scrollHeight<=e.clientHeight+1')
            p.screenshot(path=str(OUT/f'appearance-{name}-{w}x{h}.png'))
        checked('heritage')
        p.locator('#parent-father').click();checked('parent-options')
        p.locator('#skin').scroll_into_view_if_needed()
        assert p.locator('#skin').evaluate('e=>{const a=e.getBoundingClientRect(), b=document.querySelector("#detail").getBoundingClientRect();return a.bottom<=b.bottom+1}')
        for kind in ['face','hair','kit']:
            p.locator('#tab-'+kind).click();checked(kind)
        p.locator('#tab-heritage').focus();p.keyboard.press('ArrowDown')
        assert p.locator('#tab-face').get_attribute('aria-selected')=='true'
        assert p.locator('#tab-face').evaluate('e=>e===document.activeElement')
        p.locator('#feature-5').scroll_into_view_if_needed()
        assert p.locator('#feature-5').evaluate('e=>{const a=e.getBoundingClientRect(), b=document.querySelector("#detail").getBoundingClientRect();return a.bottom<=b.bottom+1}')
        p.locator('#detail').evaluate('e=>e.scrollTop=0')
        p.evaluate("handlers['regal:styleUI:view'](JSON.stringify({camera:true,preview:true}))")
        assert p.locator('#view').is_visible();checked('camera-confirmed')
        p.locator('#view-body').click()
        assert p.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(sent.some(x=>x[0]==='regal:styleUI:camera' && x[2]===22 && x[3]==='body'))))")
        p.locator('#scene').focus();p.keyboard.press('ArrowRight');p.keyboard.press('+')
        assert p.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(sent.some(x=>x[0]==='regal:styleUI:camera' && x[1]===10 && x[2]===28 && x[3]==='body'))))")
        p.locator('#feature-0').focus();p.keyboard.press('ArrowRight');assert p.locator('#feature-0').get_attribute('aria-valuenow')=='1'
        p.locator('#finish').click();assert p.locator('#finish').is_disabled() and p.locator('#cancel').is_disabled() and p.locator('#controls').get_attribute('aria-busy')=='true';checked('pending')
        p.evaluate("handlers['regal:styleUI:error'](JSON.stringify({code:'STALE'}))")
        assert p.locator('#finish').is_disabled() and p.locator('#cancel').is_enabled()
        assert 'Вернитесь к списку' in p.locator('#status').inner_text()
        checked('stale')
        # Creation error message accepts bounded UTF-8 plain text (160 chars).
        message='Не удалось сохранить персонажа. Проверьте параметры и вернитесь к списку перед повторным действием. Параметры персонажа требуют подтверждения сервером.'
        assert len(message)<=160
        p.evaluate("msg=>handlers['regal:styleUI:error'](JSON.stringify({code:'STALE',message:msg}))",message)
        assert p.locator('#status').inner_text()==message;checked('long-error')
        p.keyboard.press('Escape');assert p.evaluate('sent.at(-1)')==['regal:styleUI:cancel']
        assert not errors,errors;p.close();print(w,h,'appearance rail, status, keyboard and bounds')
    browser.close()
