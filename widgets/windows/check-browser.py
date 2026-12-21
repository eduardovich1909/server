from pathlib import Path
from playwright.sync_api import expect, sync_playwright
import re
import json
import os
root=Path(__file__).parent
live='a'*40
storage={}
choice={'mode':'live'}
with sync_playwright() as pw:
    launch={'headless':True,'args':['--disable-gpu','--disable-dev-shm-usage']}
    if os.environ.get('CHROMIUM_BIN'): launch['executable_path']=os.environ['CHROMIUM_BIN']
    browser=pw.chromium.launch(**launch)
    page=browser.new_page(viewport={'width':430,'height':430})
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    def route(r):
        if r.request.url.startswith('http://regal-widget.test/'):
            return r.fulfill(body=(root/'Regal-Widget.html').read_bytes(),content_type='text/html; charset=utf-8')
        assert r.request.url.startswith('https://api.github.com/repos/eduardovich1909/server/')
        assert r.request.method=='GET' and 'authorization' not in r.request.headers
        if choice['mode']=='offline': return r.abort()
        url=r.request.url
        if '/commits/main' in url: obj={'sha':live,'commit':{'message':'Редизайн ателье и игрового HUD\nbody'}}
        elif '/actions/runs?' in url:
            assert f'head_sha={live}' in url and 'event=push' in url
            obj={'total_count':1,'workflow_runs':[{'id':55,'workflow_id':1,'head_sha':live if choice['mode']=='live' else 'b'*40,'head_branch':'main','event':'push','status':'completed','conclusion':'success'}]}
        elif '/pulls?' in url: obj=[]
        else: raise AssertionError(url)
        return r.fulfill(body=json.dumps(obj),headers={'Access-Control-Allow-Origin':'*'},content_type='application/json')
    page.route('**/*',route)
    page.goto('http://regal-widget.test/')
    expect(page.locator('#ci')).to_have_text('Прошли', timeout=20000)
    assert page.locator('#prs').inner_text()=='0'
    assert page.locator('#hash').get_attribute('href').endswith(live)
    page.set_viewport_size({'width':350,'height':420})
    assert page.evaluate('document.documentElement.scrollWidth===innerWidth')
    choice['mode']='wrong';page.reload()
    expect(page.locator('#ci')).to_have_text('Нет данных', timeout=20000)
    assert page.locator('#ci').get_attribute('data-ci')=='unknown'
    choice['mode']='offline';page.reload()
    expect(page.locator('#fresh')).to_have_text(re.compile(r'^Кэш'), timeout=20000)
    assert page.locator('#sha').inner_text()=='aaaaaaa'
    page.evaluate('localStorage.clear()');page.reload()
    expect(page.locator('#message')).to_have_text('GitHub недоступен', timeout=20000)
    choice['mode']='live';page.reload()
    expect(page.locator('#ci')).to_have_text('Прошли', timeout=20000)
    assert not errors,errors
    page.set_viewport_size({'width':420,'height':360})
    print('PASS: browser widget correct current SHA, CI mismatch rejected, PR=0, caching and offline without cache, 350–430px, fixed HTTPS read-only endpoint.')
    browser.close()
