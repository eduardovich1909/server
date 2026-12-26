from pathlib import Path
import os
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
target=(root/"client_packages/regal/inventory/index.html").as_uri()
out=Path(os.environ.get("REGAL_VISUAL_OUTPUT","/tmp/regal-visual"))
out.mkdir(parents=True,exist_ok=True)
def row(slot,item,label,n=1):
 return dict(slot=slot,item=item,label=label,quantity=n)
snapshot=dict(status='ready',items=[row(1,'water','Вода',2),row(2,'bandage','Бинт'),row(7,'toolkit','Инструменты')],version='2',canMove=True,canBackpack=True,backpack=dict(equipped=True,items=[row(3,'toolkit','Инструменты')]),ground=dict(status='ready',items=[dict(dropId='7',item='water',label='Вода',quantity=1),dict(dropId='8',item='bandage',label='Бинт',quantity=2)]))
with sync_playwright() as pw:
 br=pw.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width,height in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
  p=br.new_page(viewport=dict(width=width,height=height))
  errors=[];p.on('pageerror',lambda err:errors.append(str(err)))
  p.add_init_script("window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...args)=>sent.push(args)}")
  p.goto(target)
  p.evaluate("state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))",snapshot)
  p.evaluate("document.fonts.ready")
  boxes=[p.locator(s).bounding_box() for s in ['#ground-panel','#backpack-panel','.inventory','.close']]
  print(width,height,boxes)
  assert all(b and b['x']>=0 and b['y']>=0 and b['x']+b['width']<=width+1 and b['y']+b['height']<=height+1 for b in boxes), boxes
  assert boxes[0]['x']==boxes[1]['x'] and boxes[0]['y']+boxes[0]['height']<boxes[1]['y']
  assert boxes[2]['x']-(boxes[0]['x']+boxes[0]['width'])>width*.25
  def close_gap():
   personal=p.locator('.inventory').bounding_box()
   close=p.locator('.close').bounding_box()
   gap=close['y']-personal['y']-personal['height']
   assert gap>=8*min(1,height/1080,width/960),(width,height,personal,close,gap)
   assert close['y']+close['height']<=height+1,close
  def artwork_bounds():
   scale=min(1,height/1080,width/960)
   boxes=p.evaluate('''()=>Array.from(document.querySelectorAll('.has-ground .slot .item-glyph'),icon=>{
    const rect=node=>{const r=node.getBoundingClientRect();return [r.x,r.y,r.width,r.height]};
    const use=icon.querySelector('use'), shape=use.getBBox(), matrix=use.getScreenCTM();
    const a=new DOMPoint(shape.x,shape.y).matrixTransform(matrix),z=new DOMPoint(shape.x+shape.width,shape.y+shape.height).matrixTransform(matrix);
    return {icon:rect(icon),art:[a.x,a.y,z.x-a.x,z.y-a.y],slot:rect(icon.closest('.slot')),qty:rect(icon.closest('.slot').querySelector('.qty'))};
   })''')
   assert boxes, (width,height,'no artwork in fixture')
   for b in boxes:
    x,y,w,h=b['icon']; sx,sy,sw,sh=b['slot']; qx,qy,qw,qh=b['qty']
    assert abs(w-32*scale)<=1 and abs(h-32*scale)<=1,(width,height,'approved artwork size',b)
    assert abs(x+w/2-sx-sw/2)<=1 and abs(y+h/2-sy-sh/2)<=1,(width,height,'center',b)
    assert sx<=x and sy<=y and x+w<=sx+sw and y+h<=sy+sh,(width,height,'inside cell',b)
    # The SVG viewport is partly transparent; test the rendered artwork bounds.
    ax,ay,aw,ah=b['art']
    overlap_x=min(ax+aw,qx+qw)-max(ax,qx); overlap_y=min(ay+ah,qy+qh)-max(ay,qy)
    assert min(overlap_x,overlap_y)<=1,(width,height,'quantity overlaps artwork',b)
  close_gap()
  artwork_bounds()
  p.locator('#slots .slot').first.click()
  close_gap()
  p.evaluate("state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))",snapshot)
  assert p.locator('#ground-slots .slot').count()==30
  if width==1920:
   p.evaluate('document.documentElement.style.background = "linear-gradient(to bottom,#565a61,#77756e 58%,#3e3a34)"')
   p.locator('#heading').click()
   p.screenshot(path=str(out/'ground-1920.png'))
  if width==1920:
   p.locator('#ground-slots .slot').first.drag_to(p.locator('#slots .slot').nth(3))
   assert p.evaluate('sent.at(-1)')==['regal:inventoryUI:groundPick','2',4,'7']
   p.evaluate("state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))",snapshot)
  if width==1280:
   p.evaluate('document.documentElement.style.background = "#101217"')
   p.screenshot(path=str(out/'ground-night-1280.png'))
  p.locator('#pick-ground').click()
  assert p.evaluate('sent.at(-1)')==['regal:inventoryUI:groundPick','2',3,'7']
  assert p.locator('#ground-count').inner_text()=='2 / 30'
  # The same approved bounds apply to a real stowed backpack item in the personal grid.
  stowed={**snapshot,'version':'3','items':snapshot['items']+[row(9,'field_backpack','Рюкзак')],
          'backpack':{'equipped':False,'items':[]}}
  p.evaluate("state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))",stowed)
  assert not p.locator('#backpack-panel').is_visible()
  assert p.locator('#slots .slot').nth(8).locator('use').get_attribute('href')=='#item-field_backpack'
  artwork_bounds()
  p.screenshot(path=str(out/f'ground-stowed-{width}.png'))
  p.evaluate("state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))",{**snapshot,'version':'4','ground':{'status':'unavailable'}})
  assert not p.locator('#ground-panel').is_visible()
  assert p.locator('#slots').is_visible()
  # Layout reserve is unnecessary in normal inventory, but action
  # notices plus water controls must not push the real Escape control outside.
  fixture={**snapshot,'canDrink':True,'thirst':99,'version':'5'}
  def apply(value):
   p.evaluate("s=>handlers['regal:inventoryUI:state'](JSON.stringify(s))",value)
  def check_feedback(name,expected):
   status=p.locator('#status')
   assert status.inner_text()==expected and status.is_visible()==bool(expected)
   close_gap()
   personal=p.locator('.inventory').bounding_box()
   assert personal['y']+personal['height']<=height+1,(width,height,name,personal)
   if expected:
    b=status.bounding_box()
    assert b and b['y']>=personal['y'] and b['y']+b['height']<=personal['y']+personal['height']
    assert status.evaluate('e=>e.scrollWidth<=e.clientWidth+1 && e.scrollHeight<=e.clientHeight+1')
   expected_rows=7 if expected and height<=820 else 8
   grid=p.locator('#slots')
   geometry=grid.evaluate('e=>({h:e.getBoundingClientRect().height,cell:e.firstElementChild.getBoundingClientRect().height,gap:parseFloat(getComputedStyle(e).rowGap)})')
   assert abs(geometry['h']-(expected_rows*geometry['cell']+(expected_rows-1)*geometry['gap']+2))<=1,geometry
   if name.endswith('-move'):
    close=p.locator('.close').bounding_box()
    print(width,height,name,'Esc bottom',round(close['y']+close['height'],2),'rows',expected_rows)
   assert p.locator('#slots .slot').count()==100
   assert p.locator('#slots').evaluate('e=>e.scrollHeight>e.clientHeight')
   p.locator('#slots .slot').last.scroll_into_view_if_needed()
   assert p.locator('#slots').evaluate('e=>e.scrollTop>0')
   p.locator('#slots').evaluate('e=>e.scrollTop=0')
   artwork_bounds()
   p.screenshot(path=str(out/f'inventory-feedback-{name}-{width}x{height}.png'))
  for equipped in [True,False]:
   img={**fixture,'backpack':fixture['backpack'] if equipped else {'equipped':False,'items':[]}}
   name='equipped' if equipped else 'stowed'
   apply(img)
   assert p.locator('#backpack-panel').is_visible()==equipped
   p.locator('#slots .slot').first.drag_to(p.locator('#slots .slot').nth(3))
   assert p.evaluate('sent.at(-1)')==['regal:inventoryUI:move','5',1,4]
   apply({**img,'outcome':'unavailable'});check_feedback(name+'-move','Перемещение недоступно.')
   p.locator('#slots .slot').first.click();assert p.locator('#drink').is_enabled()
   p.locator('#drink').click();assert p.evaluate('sent.at(-1)')==['regal:inventoryUI:drink','5',1]
   apply({**img,'outcome':'unavailable'});check_feedback(name+'-water','Сейчас нельзя выпить воду.')
   apply({**img,'outcome':'stale'});check_feedback(name+'-stale','Инвентарь изменился. Выберите ячейку заново.')
   p.locator('#slots .slot').first.click();p.locator('#drop-ground').click()
   assert p.evaluate('sent.at(-1)')==['regal:inventoryUI:groundDrop','5',1]
   apply({**img,'outcome':'unavailable'});check_feedback(name+'-ground','Сейчас нельзя взаимодействовать с предметами на земле.')
   p.locator('#slots .slot').first.drag_to(p.locator('#slots .slot').nth(3))
   assert p.evaluate('sent.at(-1)')==['regal:inventoryUI:move','5',1,4]
   apply({**img,'version':'6','items':[row(4,'water','Вода',2),*img['items'][1:]],'outcome':'moved'})
   assert 'Вода' in p.locator('#slots .slot').nth(3).get_attribute('aria-label')
   check_feedback(name+'-recovered','')
  p.keyboard.press('Escape')
  assert p.evaluate('sent.at(-1)')==['regal:inventoryUI:close']
  assert not errors,errors
  if width==1920:
   # Direct children only: previous renderer replaced 100 cells on every response.
   update=p.evaluate('''img=>{
    const state=handlers["regal:inventoryUI:state"], apply=m=>state(JSON.stringify(m));
    apply(img);
    const grid=document.querySelector("#slots"), steady=grid.children[6];
    grid.children[0].focus();steady.focus({preventScroll:true});
    grid.scrollTop=180;
    const scroll=grid.scrollTop, observer=new MutationObserver(()=>{});
    observer.observe(grid,{childList:true});
    const items=img.items.map(row=>row.slot===1?{...row,slot:3}:row);
    apply({...img,items,version:"3"});
    const dirty=observer.takeRecords().reduce((n,m)=>n+m.removedNodes.length,0);
    observer.disconnect();
    return {dirty,focus:document.activeElement===steady,scroll:grid.scrollTop===scroll};
   }''',snapshot)
   print("Confirmed move: personal cells replaced",update)
   assert update==dict(dirty=2,focus=True,scroll=True),update
  p.close()
 br.close()
