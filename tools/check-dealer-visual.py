"""Browser-only verification of the Figma dealer CEF. No GTA/server/production DB."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
TARGET=(ROOT/"client_packages/regal/dealer/index.html").as_uri()
OUT=Path(os.environ.get("REGAL_VISUAL_OUTPUT","/tmp/regal-dealer-b4"))
OUT.mkdir(parents=True,exist_ok=True)
OFFER={"kind":"offers","dealerId":"premium","balance":"1000","remainingMs":27000,"offers":[
    {"model":"blista","label":"Blista","price":"100"},
    {"model":"futo","label":"Futo","price":"200"},
    {"model":"sultan","label":"Sultan","price":"300"}]}
RECEIPT={"vehicle":{"id":"3","model":"blista","label":"Blista"},"price":"100","balanceAfter":"900"}
NS="regal:dealerUI:"
GEN="a"*32
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox","--disable-dev-shm-usage"])
    bare=br.new_page();bare.goto(TARGET);assert bare.locator("#shop").is_hidden();bare.close()
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        p=br.new_page(viewport={"width":w,"height":h})
        errors=[];p.on("pageerror",lambda e: errors.append(str(e)))
        p.add_init_script("Date.now=()=>100000;window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)}")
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
            scale=min(w/1920,h/1080)
            def bounds(sel,x,y,width,height):
                b=p.locator(sel).bounding_box()
                assert b and all(abs(b[k]-v)<=1.5 for k,v in zip(("x","y","width","height"),(x,y,width,height))),(w,h,sel,b)
            bounds(".cockpit",w/2-740*scale,h-280*scale,1480*scale,232*scale)
            bounds(".masthead",48*scale,40*scale,365*scale,90*scale)
            bounds(".close",w-242*scale,40*scale,194*scale,46*scale)
            if p.locator("#preview-controls").is_visible():
                bounds("#preview-controls",w/2-740*scale,h-356*scale,764*scale,62*scale)
            assert p.evaluate("""()=>[...document.querySelectorAll('.cockpit *')].filter(n=>!n.closest('[hidden]')&&n.getBoundingClientRect().width).every(n=>{const a=document.querySelector('.cockpit').getBoundingClientRect(),b=n.getBoundingClientRect();return b.left>=a.left-1&&b.right<=a.right+1&&b.top>=a.top-1&&b.bottom<=a.bottom+1&&n.scrollWidth<=n.clientWidth+2;})"""),(w,h,"inner overflow")
        def shot(name):
            if w in (1920,1280,1366,2560):p.screenshot(path=str(OUT/f"{name}-{w}x{h}.png"))
        # Neutral Figma comparison background at 16:9, test-only fixture marker.
        p.evaluate("""night=>{
          document.body.style.background=night?'#27292c':'#50545b';
          const marker=document.createElement('div');
          marker.textContent='ПРИМЕР ДАННЫХ  ·  НЕ LIVE';
          marker.style.cssText='position:fixed;top:calc(34 * var(--u));left:50%;transform:translateX(-50%);font:500 calc(15 * var(--u)) var(--regal-font);color:#b8b9be;pointer-events:none';
          document.body.append(marker);
        }""",w in (1920,1280))
        draw({"kind":"opening"});fit();shot("loading")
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
        p.locator("#primary").click();fit();assert p.locator("#selection").is_visible();assert p.locator("#prev").is_disabled();assert p.locator("#next").is_disabled();assert p.locator("#preview-controls").is_hidden();assert p.locator("#primary").inner_text()=="Купить за наличные"
        assert p.evaluate("sent")==presentation;p.locator("#primary").focus();assert p.evaluate("!document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',repeat:true,bubbles:true,cancelable:true}))");assert p.evaluate("sent")==presentation;shot("confirm")
        p.locator("#secondary").click();assert p.locator("#selection").is_visible()
        p.locator("#primary").click();p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"1","choose","blista"]
        draw({**OFFER,"remainingMs":26000});p.evaluate("handlers['regal:dealerUI:rejected']('b'.repeat(32),'1')");assert p.locator("#primary").is_hidden();assert p.locator("#state-title").inner_text()=="Проверяем покупку"
        shot("pending");draw({"kind":"settling"});fit();shot("settling");draw({"kind":"unknown"});fit();shot("unknown");assert p.locator("#primary").inner_text()=="Проверить покупку"
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"2","retrySettlement"]
        draw({"kind":"purchased","receipt":RECEIPT});fit();assert p.locator("#balance").inner_text()=="После покупки: $900 наличными";shot("receipt")
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"3","acknowledge"]
        draw({"kind":"acknowledging","receipt":RECEIPT});fit();shot("ack-pending");draw({"kind":"recovering","receipt":RECEIPT});fit();shot("recovery-receipt")
        assert p.locator("#price").inner_text()=="$100";assert p.locator("#primary").is_hidden()
        draw({"kind":"recoveryUnknown","receipt":RECEIPT});fit();shot("ack-unknown")
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"4","retryRecovery"]
        draw({"kind":"recovering"});assert p.locator("#price").is_hidden();fit();shot("recovering")
        draw({"kind":"recoveryUnknown"});assert p.locator("#primary").inner_text()=="Проверить квитанцию";fit();shot("recovery-unchecked")
        draw({"kind":"opening"});fit();draw({**OFFER,"offers":[]});assert p.locator("#selection").is_hidden();assert p.locator("#primary").is_hidden();fit();shot("empty")
        draw({"kind":"opening"});draw({**OFFER,"balance":"50"});assert p.locator("#primary").is_hidden();assert p.locator("#state-title").inner_text()=="Недостаточно наличных";fit();shot("insufficient")
        draw({"kind":"opening"});draw({**OFFER,"balance":"9007199254740991","offers":[{"model":"blista","label":"Длинное подтверждённое название автомобиля "*1+"модели","price":"9007199254740991"}]});fit()
        assert p.locator("#price").inner_text()=="$9 007 199 254 740 991"
        assert p.locator("#next").is_disabled()
        draw({"kind":"purchased","receipt":{**RECEIPT,"balanceAfter":"bad"}});assert p.locator("#price").is_hidden();assert p.locator("#primary").is_hidden();fit();shot("error")
        p.keyboard.press("Escape");p.keyboard.press("Escape");assert p.evaluate("sent.filter(a=>a[0]==='regal:dealerUI:close')")==[[NS+"close",GEN]]
        p.evaluate("handlers['regal:dealerUI:bind']('a'.repeat(32))");assert p.evaluate("sent.filter(a=>a[0]==='regal:dealerUI:ready')")==[[NS+"ready",GEN]]
        assert p.locator("#shop").is_hidden();assert not errors,errors
        print(f"{w}x{h}: layout, selection, offer, confirmation, settlement, receipt, ACK/recovery, empty and errors passed")
        p.close()
    br.close()
