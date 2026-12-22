"""Browser-only verification. The matte mock background is not CEF and no GTA is run."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
target=(root/"client_packages/regal/garage/index.html").as_uri()
out=Path(os.environ.get("REGAL_VISUAL_OUTPUT","/tmp/regal-garage-visual"))
out.mkdir(parents=True,exist_ok=True)
snapshot={"status":"ready","cursor":"0","nextCursor":None,"vehicles":[
    {"id":"1","model":"blista","label":"Blista","state":"stored"},
    {"id":"2","model":"sultan","label":"Sultan","state":"active"}
]}
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM"),args=["--no-sandbox","--disable-dev-shm-usage"])
    for width,height in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        p=br.new_page(viewport={"width":width,"height":height})
        errors=[]
        p.on("pageerror",lambda e: errors.append(str(e)))
        p.add_init_script("window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)}")
        p.goto(target)
        assert p.locator("#detail").is_hidden()
        assert p.evaluate("sent.at(-1)")==["regal:garageUI:ready"]
        draw=lambda data:p.evaluate("data=>handlers['regal:garageUI:state'](JSON.stringify(data))",data)
        draw(snapshot)
        p.evaluate("document.fonts.ready")
        boxes=[p.locator(s).bounding_box() for s in [".masthead",".list",".detail",".close"]]
        print(width,height,boxes)
        assert all(b and b["x"]>=0 and b["y"]>=0 and b["x"]+b["width"]<=width+1 and b["y"]+b["height"]<=height+1 for b in boxes)
        assert boxes[2]["x"]-(boxes[1]["x"]+boxes[1]["width"])>width*.30
        if width==1920:
            p.evaluate("document.documentElement.style.background='linear-gradient(to bottom,#64676b 43.5185%,#41454a 43.5185%)'")
            p.screenshot(path=str(out/"garage-1920.png"))
        if width==1280:
            p.evaluate("document.documentElement.style.background='#16191f'")
            p.screenshot(path=str(out/"garage-night-1280.png"))
        p.locator("#action").click()
        assert p.evaluate("sent.at(-1)")==["regal:garageUI:action","spawn","1","0"]
        assert p.locator("#action").is_disabled()
        draw(snapshot)
        p.locator("#rows button").nth(1).click()
        assert p.locator("#action").inner_text()=="Вернуть автомобиль"
        if width==1920:
            p.wait_for_timeout(220)
            p.screenshot(path=str(out/"garage-return-1920.png"))
        p.locator("#action").click()
        assert p.evaluate("sent.at(-1)")==["regal:garageUI:action","return","2","0"]
        draw({**snapshot,"nextCursor":"2"})
        p.locator("#next").click()
        assert p.evaluate("sent.at(-1)")==["regal:garageUI:list","2"]
        draw({"status":"ready","vehicles":[],"cursor":"2","nextCursor":None})
        assert p.locator("#detail").is_hidden()
        p.locator("#first").click()
        assert p.evaluate("sent.at(-1)")==["regal:garageUI:list","0"]
        draw({"status":"unavailable"})
        assert p.locator("#retry").is_visible()
        p.locator("#retry").click()
        assert p.evaluate("sent.at(-1)")==["regal:garageUI:list","0"]
        draw({**snapshot,"vehicles":[{**snapshot["vehicles"][0],"state":"unavailable"}]})
        assert p.locator("#action").is_hidden()
        p.keyboard.press("Escape")
        assert p.evaluate("sent.at(-1)")==["regal:garageUI:close"]
        assert not errors,errors
        p.close()
    br.close()
