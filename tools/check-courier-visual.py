"""Browser-only visual check of the passive courier HUD; not GTA validation."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get("REGAL_VISUAL_OUT", str(ROOT / "docs/design/implemented/courier")))
OUT.mkdir(parents=True, exist_ok=True)
URL = (ROOT / "client_packages/regal/hud/index.html").as_uri()
SCENE = """() => {
 document.body.style.background='linear-gradient(to bottom,#32373c 0 21.76%,#464b4e 21.76% 54.72%,#3c4042 54.72% 70%,#24292d 70% 100%)';
 for(let i=0;i<8;i++){const e=document.createElement('div');Object.assign(e.style,{position:'fixed',left:(5.8333+i*11.6146)+'%',top:'27.5926%',width:'7.2917%',height:'12.037%',background:'#292d32',zIndex:'-1'});document.body.append(e);}
}"""
def render(page, data):
    page.evaluate("(value)=>window.__regalEvents['regal:hud:context'](JSON.stringify(value))", data)
    page.evaluate("document.fonts.ready")
def visible(page, selector):
    return page.locator(selector).is_visible()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM") or None,headless=True,args=["--no-sandbox","--disable-dev-shm-usage"])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        page=browser.new_page(viewport={"width":w,"height":h},device_scale_factor=1,bypass_csp=True)
        page.add_init_script("window.__regalEvents={};window.mp={events:{add:(n,f)=>window.__regalEvents[n]=f}};")
        errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(URL)
        page.evaluate(SCENE)
        page.evaluate("""() => window.__regalEvents['regal:hud:draw'](JSON.stringify({v:1,sessionId:24}))""")
        render(page,{"courier":{"kind":"pickup","reward":"250","near":True,"route":True}})
        assert visible(page,"#courier-task") and visible(page,"#courier-action")
        box=page.locator("#courier-task").bounding_box()
        assert box and 0<=box["x"] and box["x"]+box["width"]<=w
        assert page.locator("#courier-reward").inner_text()=="Вознаграждение $250"
        page.screenshot(path=str(OUT / f"courier-pickup-{w}x{h}.png"))
        render(page,{"courier":{"kind":"delivery","reward":"250","near":False,"route":True}})
        assert not visible(page,"#courier-action")
        assert page.locator("#courier-detail").inner_text()=="Маршрут на карте"
        if w==1920: page.screenshot(path=str(OUT/"courier-delivery-far-1920x1080.png"))
        render(page,{"courier":{"kind":"delivery","reward":"250","near":True,"route":True}})
        assert visible(page,"#courier-action")
        assert page.locator("#courier-action-text").inner_text()=="Передать посылку"
        if w==1920:
            page.screenshot(path=str(OUT/"courier-delivery-1920x1080.png"))
            page.evaluate("document.body.style.background='#dedbd4'")
            page.screenshot(path=str(OUT/"courier-day-1920x1080.png"))
            page.evaluate("document.body.style.background='#15181c'")
            page.screenshot(path=str(OUT/"courier-night-1920x1080.png"))
            page.evaluate(SCENE)
        render(page,{"welcome":True,"courier":{"kind":"pickup","reward":"250","near":True}})
        assert not visible(page,"#courier-action") and visible(page,"#welcome-prompt")
        render(page,{"courier":{"kind":"paid","reward":"250","near":True}})
        assert not visible(page,"#courier-action")
        assert page.locator("#courier-reward").inner_text()=="+ $250"
        if w==1920: page.screenshot(path=str(OUT/"courier-paid-1920x1080.png"))
        render(page,{"courier":{"kind":"paid","reward":"0"}})
        assert not visible(page,"#courier-task")
        assert not errors,errors
        print(f"{w}x{h}: {box}, pickup/delivery/paid/other-prompt validated")
        page.close()
    browser.close()
