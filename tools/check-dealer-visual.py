"""Browser-only verification of the Figma dealer CEF. No GTA/server/production DB."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
TARGET=(ROOT/"client_packages/regal/dealer/index.html").as_uri()
OUT=Path(os.environ.get("REGAL_VISUAL_OUTPUT","/tmp/regal-dealer-visual"))
OUT.mkdir(parents=True,exist_ok=True)
OFFER={"kind":"offers","dealerId":"premium","balance":"1000","remainingMs":27000,"offers":[
    {"model":"blista","label":"Blista","price":"100"},
    {"model":"futo","label":"Futo","price":"200"},
    {"model":"sultan","label":"Sultan","price":"300"}]}
RECEIPT={"vehicle":{"id":"3","model":"blista","label":"Blista"},"price":"100","balanceAfter":"900"}
NS="regal:dealerUI:"
GEN="a"*32
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM"),args=["--no-sandbox","--disable-dev-shm-usage"])
    bare=br.new_page();bare.goto(TARGET);assert bare.locator("#shop").is_hidden();bare.close()
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        p=br.new_page(viewport={"width":w,"height":h})
        errors=[];p.on("pageerror",lambda e: errors.append(str(e)))
        p.add_init_script("window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)}")
        p.goto(TARGET);assert p.locator("#shop").is_hidden()
        assert p.evaluate("sent")==[]
        p.evaluate("d=>handlers['regal:dealerUI:state']('a'.repeat(32),JSON.stringify(d))",OFFER)
        assert p.locator("#shop").is_hidden()
        p.evaluate("g=>handlers['regal:dealerUI:bind'](g)",GEN)
        assert p.evaluate("sent")==[[NS+"ready",GEN]]
        p.evaluate("d=>handlers['regal:dealerUI:state']('b'.repeat(32),JSON.stringify(d))",OFFER)
        assert p.locator("#shop").is_hidden()
        p.evaluate("handlers['regal:dealerUI:bind']('b'.repeat(32))")
        assert p.evaluate("sent")==[[NS+"ready",GEN]]
        assert p.evaluate("getComputedStyle(document.body).backgroundColor")=="rgba(0, 0, 0, 0)"
        draw=lambda d:p.evaluate("d=>handlers['regal:dealerUI:state']('a'.repeat(32),JSON.stringify(d))",d)
        def fit():
            for sel in [".masthead",".close",".selection",".details",".preview-controls"]:
                n=p.locator(sel)
                if n.is_visible():
                    b=n.bounding_box()
                    assert b and b["x"]>=-1 and b["y"]>=-1 and b["x"]+b["width"]<=w+1 and b["y"]+b["height"]<=h+1,(w,h,sel,b)
            assert p.evaluate("""()=>[...document.querySelectorAll('.panel')].filter(n=>!n.hidden).every(n=>[...n.children].filter(c=>!c.hidden).every(c=>{const a=n.getBoundingClientRect(),b=c.getBoundingClientRect();return b.left>=a.left-1&&b.right<=a.right+1&&b.top>=a.top-1&&b.bottom<=a.bottom+1&&c.scrollWidth<=c.clientWidth+2;}))"""),(w,h,"inner overflow")
            if p.locator(".selection").is_visible():
                a=p.locator(".selection").bounding_box();b=p.locator(".details").bounding_box()
                assert b["x"]-a["x"]-a["width"]>w*.25,(w,h,a,b)
        def shot(name):
            if w in (1920,1280,1366,2560):p.screenshot(path=str(OUT/f"{name}-{w}x{h}.png"))
        # Explicit test-only schematic behind the transparent runtime CEF.
        p.evaluate("""night=>{
          let scene=document.createElement('div');scene.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:-1;background:'+(night?'#22252c':'#50545b');
          for(const [x,y,w,h,c] of [[0,58.3333,100,41.6667,night?'#171a20':'#363a40'],[0,0,18.2292,58.3333,night?'#343941':'#6a6d73'],[81.7708,0,18.2292,58.3333,night?'#30343c':'#62666c']]){
            const r=document.createElement('i');r.style.cssText='position:absolute;left:'+x+'%;top:'+y+'%;width:'+w+'%;height:'+h+'%;background:'+c;scene.appendChild(r);
          } document.body.prepend(scene);
        }""",w==1280)
        draw(OFFER);p.evaluate("document.fonts.ready");fit();assert p.locator("#vehicle").inner_text()=="Blista"
        assert p.locator("#price").inner_text()=="$100";assert "RegalInter" in p.locator("#vehicle").evaluate("n=>getComputedStyle(n).fontFamily");assert p.evaluate("document.fonts.check('700 30px RegalInter')")
        assert p.evaluate("sent")==[[NS+"ready",GEN],[NS+"preview",GEN,"1","blista"]]
        draw({**OFFER,"remainingMs":26000});p.wait_for_timeout(250)
        assert p.evaluate("sent")==[[NS+"ready",GEN],[NS+"preview",GEN,"1","blista"]]
        shot("offer")
        assert p.locator("#preview-controls").is_hidden()
        status=lambda d,g=GEN:p.evaluate("([g,d])=>handlers['regal:dealerUI:previewStatus'](g,JSON.stringify(d))",[g,d])
        status({"selectionId":"1","model":"blista","zoom":50},"b"*32);assert p.locator("#preview-controls").is_hidden()
        status({"selectionId":"1","model":"blista","zoom":50});assert p.locator("#preview-controls").is_visible();fit()
        a=p.locator(".selection").bounding_box();b=p.locator(".preview-controls").bounding_box();c=p.locator(".details").bounding_box()
        assert a["x"]+a["width"]<b["x"] and b["x"]+b["width"]<c["x"]
        shot("active-preview")
        p.locator("#rotate-right").click();assert p.evaluate("sent.at(-1)")==[NS+"control",GEN,"1","1","blista","right"]
        p.locator("#zoom-in").focus();p.keyboard.press("Enter");assert p.evaluate("sent.at(-1)")==[NS+"control",GEN,"2","1","blista","in"]
        status({"selectionId":"1","model":"blista","zoom":100});assert p.locator("#zoom-in").is_disabled()
        status(None);assert p.locator("#preview-controls").is_hidden()
        p.evaluate("sent=sent.filter(a=>a[0]!=='regal:dealerUI:control')")
        p.locator("#next").click();assert p.locator("#vehicle").inner_text()=="Futo"
        status({"selectionId":"1","model":"blista","zoom":50});assert p.locator("#preview-controls").is_hidden()
        status({"selectionId":"2","model":"futo","zoom":50});assert p.locator("#preview-controls").is_visible()
        p.keyboard.press("ArrowLeft");assert p.locator("#vehicle").inner_text()=="Blista"
        assert p.locator("#preview-controls").is_hidden()
        status({"selectionId":"3","model":"blista","zoom":50});assert p.locator("#preview-controls").is_visible()
        presentation=[[NS+"ready",GEN],[NS+"preview",GEN,"1","blista"],[NS+"preview",GEN,"2","futo"],[NS+"preview",GEN,"3","blista"]]
        assert p.evaluate("sent")==presentation
        p.locator("#primary").click();fit();assert p.locator("#selection").is_hidden();assert p.locator("#preview-controls").is_hidden();assert p.locator("#primary").inner_text()=="Купить за наличные"
        assert p.evaluate("sent")==presentation;p.locator("#primary").focus();assert p.evaluate("!document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',repeat:true,bubbles:true,cancelable:true}))");assert p.evaluate("sent")==presentation;shot("confirm")
        p.locator("#secondary").click();assert p.locator("#selection").is_visible()
        p.locator("#primary").click();p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"1","choose","blista"]
        draw({**OFFER,"remainingMs":26000});p.evaluate("handlers['regal:dealerUI:rejected']('b'.repeat(32),'1')");assert p.locator("#primary").is_hidden();assert p.locator("#state-title").inner_text()=="Проверяем покупку"
        draw({"kind":"settling"});fit();draw({"kind":"unknown"});fit();assert p.locator("#primary").inner_text()=="Проверить покупку"
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"2","retrySettlement"]
        draw({"kind":"purchased","receipt":RECEIPT});fit();assert p.locator("#balance").inner_text()=="Остаток наличных: $900";shot("receipt")
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"3","acknowledge"]
        draw({"kind":"acknowledging","receipt":RECEIPT});fit();draw({"kind":"recovering","receipt":RECEIPT});fit()
        assert p.locator("#price").inner_text()=="$100";assert p.locator("#primary").is_hidden()
        draw({"kind":"recoveryUnknown","receipt":RECEIPT});fit();shot("recovery")
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"4","retryRecovery"]
        draw({"kind":"recovering"});assert p.locator("#price").is_hidden();fit()
        draw({"kind":"recoveryUnknown"});assert p.locator("#primary").inner_text()=="Проверить квитанцию";fit()
        draw({"kind":"opening"});fit();draw({**OFFER,"offers":[]});assert p.locator("#selection").is_hidden();assert p.locator("#primary").is_hidden();fit()
        draw({"kind":"opening"});draw({**OFFER,"balance":"50"});assert p.locator("#primary").is_hidden();assert p.locator("#state-title").inner_text()=="Недостаточно наличных";fit()
        draw({"kind":"opening"});draw({**OFFER,"balance":"9007199254740991","offers":[{"model":"blista","label":"Длинное подтверждённое название автомобиля "*1+"модели","price":"9007199254740991"}]});fit()
        assert p.locator("#price").inner_text()=="$9 007 199 254 740 991"
        assert p.locator("#next").is_disabled()
        draw({"kind":"purchased","receipt":{**RECEIPT,"balanceAfter":"bad"}});assert p.locator("#price").is_hidden();assert p.locator("#primary").is_hidden()
        p.keyboard.press("Escape");p.keyboard.press("Escape");assert p.evaluate("sent.filter(a=>a[0]==='regal:dealerUI:close')")==[[NS+"close",GEN]]
        p.evaluate("handlers['regal:dealerUI:bind']('a'.repeat(32))");assert p.evaluate("sent.filter(a=>a[0]==='regal:dealerUI:ready')")==[[NS+"ready",GEN]]
        assert p.locator("#shop").is_hidden();assert not errors,errors
        print(f"{w}x{h}: layout, selection, offer, confirmation, settlement, receipt, ACK/recovery, empty and errors passed")
        p.close()
    br.close()
