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
  close_gap()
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
  p.evaluate("state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))",{**snapshot,'version':'3','ground':{'status':'unavailable'}})
  assert not p.locator('#ground-panel').is_visible()
  assert p.locator('#slots').is_visible()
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
