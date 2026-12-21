import os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).parent
phase=os.getenv('QA_PHASE','final')
output=Path(os.getenv('QA_OUTPUT',str(root))).resolve()
output.mkdir(parents=True,exist_ok=True)
chromium=os.getenv('CHROMIUM_PATH')
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=chromium, args=['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--allow-file-access-from-files'])
 for w,h,lighting in [(1920,1080,'day'),(1280,720,'day'),(1920,1080,'night'),(1280,720,'night')]:
  p=b.new_page(viewport={'width':w,'height':h})
  errors=[];p.on('pageerror',lambda e: errors.append(str(e)))
  p.goto((root/'demo.html').as_uri()+'?light='+lighting)
  p.evaluate("document.fonts.ready")
  assert p.evaluate("document.fonts.check('800 32px RegalInter')")
  assert p.evaluate("async ()=>{const i=new Image();i.src='scene.webp';await i.decode();return [i.naturalWidth,i.naturalHeight].join('x')==='1672x941'}")
  assert p.evaluate('document.documentElement.scrollWidth===innerWidth && document.documentElement.scrollHeight===innerHeight')
  assert p.locator('svg use').count()==3
  expect(p.get_by_role('heading',name='Vanguard R',exact=False)).to_be_visible()
  bg=p.evaluate("getComputedStyle(document.body,'::before').backgroundImage")
  assert 'scene.webp' in bg
  p.screenshot(path=str(output/f'showroom-{phase}-{w}x{h}-{lighting}.png'))
  first=p.get_by_role('heading',name='Vanguard R',exact=False).bounding_box()
  last=p.locator('#configure').bounding_box()
  assert first and 0<first['x']<w*.15 and first['y']>h*.7
  assert last and last['x']>w*.7 and last['x']+last['width']<w
  expect(p.locator('#count')).to_have_text('01 / 02')
  p.get_by_role('button',name='Следующий вариант').click()
  expect(p.locator('#value-speed')).to_have_text('314 км/ч')
  expect(p.locator('#count')).to_have_text('02 / 02')
  p.keyboard.press('ArrowLeft')
  expect(p.locator('#count')).to_have_text('01 / 02')
  paint=p.get_by_role('button',name='Кармин')
  paint.click()
  expect(paint).to_have_attribute('aria-pressed','true')
  expect(p.locator('#demo-note')).to_contain_text('Фото не перекрашивается')
  p.keyboard.press('ArrowRight')
  expect(p.get_by_role('button',name='Тёмно-синий')).to_be_focused()
  p.keyboard.press('Enter')
  expect(p.get_by_role('button',name='Тёмно-синий')).to_have_attribute('aria-pressed','true')
  p.get_by_role('button',name='Комплектация').click()
  dialog=p.get_by_role('dialog');expect(dialog).to_be_visible()
  expect(dialog).to_contain_text('Тёмно-синий')
  p.keyboard.press('Escape');expect(dialog).to_be_hidden()
  expect(p.locator('#showroom')).to_be_visible()
  p.keyboard.press('Escape');expect(p.locator('#showroom')).to_be_hidden()
  p.get_by_role('button',name='Открыть стенд').click()
  expect(p.locator('#showroom')).to_be_visible()
  p.get_by_role('button',name='Выйти из автосалона').click()
  expect(p.locator('#showroom')).to_be_hidden()
  p.goto((root/'index.html').as_uri())
  expect(p.locator('#showroom')).to_be_hidden()
  assert p.evaluate("getComputedStyle(document.body).backgroundImage==='none' && getComputedStyle(document.body).backgroundColor==='rgba(0, 0, 0, 0)'")
  p.evaluate("RegalShowroom.render({id:'demo',open:true,name:'Тест <img>',price:0,specs:{speed:99,trunk:0}})")
  expect(p.locator('#vehicle-name')).to_have_text('Тест <img>')
  assert p.locator('#vehicle-name img').count()==0
  expect(p.locator('#price')).to_have_text('$0')
  for key in ('exit','selector','paints','configure','stat-fuel'):
   expect(p.locator('#'+key)).to_be_hidden()
  assert not errors,errors
  print(f'{w}x{h} {lighting} Chromium {b.version}: no raster in core; demo geometry/assets; SVG; pointer; arrow keyboard; paint/Enter; dialog and exit/ESC PASS',flush=True)
  p.close()
 b.close()
