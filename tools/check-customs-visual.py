"""Synthetic LS Customs A2 private read/estimate browser fixture; no GTA/native/payment."""
import os
import copy
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
TARGET=(ROOT/"client_packages/regal/customs/index.html").as_uri()
OUT=Path(os.environ.get("REGAL_VISUAL_OUTPUT","/tmp/regal-customs-a2"))
OUT.mkdir(parents=True,exist_ok=True)
NS="regal:customsUI:"
GEN="a"*32
CATS=[("performance","Характеристики"),("body","Кузов"),("appearance","Внешний вид"),("lightsSound","Свет и звук")]
TECH=[("engine","Двигатель"),("turbo","Турбо"),("transmission","КПП"),("suspension","Подвеска"),("brakes","Тормоза")]
ENGINE=[("stock","Сток"),("level1","Уровень 1"),("level2","Уровень 2"),("level3","Уровень 3")]
def fixture(empty=False):
    opts=[dict(key=k,label=v,available=not empty and k!="level3",price=None if empty else {"stock":"0","level1":"25"}.get(k),
               affordable=True if not empty and k in ("stock","level1") else None,canEstimate=not empty and k=="level1") for k,v in ENGINE]
    slots=[dict(key=k,label=v,available=(not empty and k=="engine"),installed="stock" if not empty and k=="engine" else None,options=opts if k=="engine" else []) for k,v in TECH]
    return dict(code="ready",catalogVersion="fixture-v1",vehicle=dict(model="fixture",label="Модель · пример"),
                balance="100",installEnabled=False,previewEnabled=False,categories=[dict(key=k,label=v,slots=slots if k=="performance" else []) for k,v in CATS])
S=fixture()
Q=dict(code="quoted",catalogVersion="fixture-v1",slot="engine",option="level1",price="25",installed="stock",installEnabled=False,previewEnabled=False,remainingMs=24000)
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox","--disable-dev-shm-usage"])
    bare=br.new_page();bare.goto(TARGET);assert bare.locator("#stage").is_hidden();bare.close()
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        p=br.new_page(viewport={"width":w,"height":h})
        errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
        p.add_init_script("""window.fixtureTime=1000;Object.defineProperty(performance,'now',{value:()=>fixtureTime});
          window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)}""")
        p.goto(TARGET);assert p.locator("#stage").is_hidden();assert p.evaluate("getComputedStyle(document.body).backgroundColor")=="rgba(0, 0, 0, 0)"
        p.evaluate("g=>handlers['regal:customsUI:bind'](g)",GEN)
        p.evaluate("""()=>{document.body.style.background='#27292c';const m=document.createElement('div');m.textContent='ПРИМЕР ДАННЫХ · НЕ LIVE';m.style.cssText='position:fixed;left:12px;top:8px;color:#a9adb5;font:13px RegalInter,Arial;pointer-events:none';document.body.append(m)}""")
        rev=0
        def draw(kind,**data):
            global rev
            rev+=1
            p.evaluate("d=>handlers['regal:customsUI:state']('a'.repeat(32),JSON.stringify(d))",dict(kind=kind,revision=str(rev),**data))
        def shot(name,mode):
            scale=min(w/1920,h/1080);ox=w/2-960*scale;oy=h/2-540*scale
            def bounds(sel,x,y,width,height):
                box=p.locator(sel).bounding_box()
                expected=[ox+x*scale,oy+y*scale,width*scale,height*scale]
                assert box and all(abs(box[k]-v)<1.5 for k,v in zip(["x","y","width","height"],expected)),(name,w,h,sel,box)
            bounds("#categories",48,160,252,222);bounds("#close",1672,44,200,48)
            if mode in ("summary","expanded"):
                bounds("#levels",344,810,1144,154);bounds("#tabs",344,972,1144,60)
                bounds("#summary" if mode=="summary" else "#expanded",1528,840 if mode=="summary" else 700,344,192 if mode=="summary" else 332)
            else:
                assert p.locator("#levels").is_hidden() and p.locator("#tabs").is_hidden()
                bounds("#status",1528,700,344,332)
            p.evaluate("document.fonts.ready");assert p.evaluate("document.fonts.check('700 32px RegalInter')")
            p.screenshot(path=str(OUT/f"{name}-{w}x{h}.png"))
        draw("installing");assert p.locator("#stage").is_hidden()
        draw("loading");shot("04-loading","status")
        unpriced=copy.deepcopy(S);unpriced["categories"][0]["slots"][0]["options"][1].update(price=None,affordable=None,canEstimate=False)
        draw("ready",snapshot=unpriced);shot("00-ready","summary")
        assert p.locator("#option-level3").is_disabled() and p.locator("#slot-turbo").is_disabled()
        p.locator("#option-level1").focus();p.keyboard.press("Enter");assert p.locator("#summary-total").inner_text()=="—";assert p.locator("#summary-install").is_disabled()
        assert p.evaluate("sent")==[[NS+"ready",GEN]];shot("01-selection","summary")
        draw("ready",snapshot=S);p.locator("#option-level1").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"1","estimate","engine","level1"]
        draw("estimating");shot("05-estimating","status")
        draw("estimated",snapshot=S,quote=Q);assert p.locator("#estimate-total").inner_text()=="$25";assert p.locator("#estimate-install").is_disabled()
        shot("02-estimated","expanded");p.locator("#cancel").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"2","cancel"]
        draw("ready",snapshot=S);p.locator("#option-level1").click();draw("estimated",snapshot=S,quote=Q)
        p.evaluate("fixtureTime+=24001");p.wait_for_timeout(350);assert p.locator("#status-title").inner_text()=="Условия изменились";shot("06-expired","status")
        p.locator("#status-action").click();assert p.evaluate("sent.at(-1)")[-1]=="refresh"
        draw("ready",snapshot=S);p.locator("#option-level1").click();draw("stale");shot("07-stale","status")
        draw("ready",snapshot=fixture(True));assert p.locator("#status-title").inner_text()=="Тюнинг недоступен";assert p.locator("#status-action").is_disabled();shot("03-empty","status")
        draw("unavailable");shot("08-unavailable","status")
        draw("ready",snapshot=S);p.locator("#option-level1").click();draw("insufficient");shot("09-insufficient","status")
        # Maximum canonical cash/quote and long user-facing labels: still exact, no overlap.
        big=copy.deepcopy(S);big["balance"]="9007199254740991"
        big["vehicle"]["label"]="Модель очень длинная "*4
        big["vehicle"]["label"]=big["vehicle"]["label"].strip()
        big["categories"][0]["slots"][0]["options"][1]["price"]=big["balance"]
        draw("ready",snapshot=big);p.locator("#option-level1").click()
        draw("estimated",snapshot=big,quote={**Q,"price":big["balance"]})
        assert p.locator("#estimate-total").inner_text()=="$"+big["balance"]
        assert p.locator("#estimate-total").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert not errors,errors
        p.locator("#close").click();assert p.locator("#stage").is_hidden();draw("ready",snapshot=S);assert p.locator("#stage").is_hidden()
        p.close()
    br.close()
