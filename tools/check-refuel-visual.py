"""Synthetic-only Figma A closed refuel CEF browser screenshots. No GTA or server."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
TARGET=(ROOT/"client_packages/regal/refuel/index.html").as_uri()
OUT=Path(os.environ.get("REGAL_VISUAL_OUTPUT","/tmp/regal-refuel-a"))
OUT.mkdir(parents=True,exist_ok=True)
NS="regal:refuelUI:"
GEN="a"*32
TYPES=["Regular","Plus","Premium","Diesel","Electro"]
BOUNDS=dict(headroomMl=4500,stepMl=1000,maxQuantityMl=4000,maxCost="84",full=False)
def fixture(remaining=500,balance="100",maximum=4000):
    return dict(code="ready",station=dict(name="Станция · пример",displayNumber=1),vehicle=dict(name="Модель · пример",recommendedFuel="Regular"),tank=dict(kind="typed",type="Regular",policyVersion="fixture",capacityMl=5000,remainingMl=remaining),balance=balance,purchaseEnabled=False,fuels=[dict(type=t,available=t in TYPES[:3],pricePerLitre="21" if t=="Regular" else None,recommended=t=="Regular",eligible=t=="Regular",canQuote=t=="Regular" and maximum>0,bounds=dict(headroomMl=5000-remaining,stepMl=1000,maxQuantityMl=maximum,maxCost=str(maximum*21//1000),full=maximum>0 and maximum==5000-remaining) if t=="Regular" else None) for t in TYPES])
S=fixture()
Q=dict(revision="1",type="Regular",quantityMl=2000,pricePerLitre="21",expectedCost="42",remainingMs=24000)
R=dict(type="Regular",quantityMl=2000,pricePerLitre="21",cost="42",capacityMl=5000,remainingMl=2500,balanceAfter="58",policyVersion="fixture")
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox","--disable-dev-shm-usage"])
    bare=br.new_page();bare.goto(TARGET);assert bare.locator("#panel").is_hidden();bare.close()
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        p=br.new_page(viewport={"width":w,"height":h})
        errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
        p.add_init_script("Date.now=()=>100000;window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)}")
        p.goto(TARGET);assert p.locator("#panel").is_hidden()
        p.evaluate("g=>handlers['regal:refuelUI:bind'](g)",GEN)
        p.evaluate("""()=>{document.body.style.background='#292b30';const m=document.createElement('div');m.textContent='ПРИМЕР ДАННЫХ · НЕ LIVE';m.style.cssText='position:fixed;left:12px;top:8px;color:#a9adb5;font:13px RegalInter,Arial;pointer-events:none';document.body.append(m)}""")
        draw=lambda d:p.evaluate("d=>handlers['regal:refuelUI:state']('a'.repeat(32),JSON.stringify(d))",d)
        def shot(name,expanded=False):
            scale=min(w/1920,h/1080);height=916 if expanded else 716
            box=p.locator("#panel").bounding_box()
            assert box and all(abs(box[k]-v)<1.5 for k,v in zip(["x","y","width","height"],[w/2-612*scale,h/2-height/2*scale,1224*scale,height*scale])),(name,w,h,box)
            p.evaluate("document.fonts.ready");p.screenshot(path=str(OUT/f"{name}-{w}x{h}.png"))
        draw(dict(kind="opening"));shot("01-check")
        draw(dict(kind="ready",snapshot=S));shot("initial");assert p.locator("#quantity").is_hidden();assert p.locator(".fuel").count()==5
        p.locator(".fuel").first.click();assert p.locator("#full").is_disabled();assert p.locator("#range").get_attribute("max")=="4000"
        p.locator("#range").fill("2000");p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"quote","Regular",2000]
        draw(dict(kind="quoting",snapshot=S,type="Regular",quantityMl=2000));shot("02-quote-loading",True)
        draw(dict(kind="quoteError",snapshot=S,type="Regular",quantityMl=2000));shot("03-quote-error",True)
        draw(dict(kind="expired",snapshot=S,quote={**Q,"remainingMs":0}));shot("04-expired",True)
        draw(dict(kind="insufficient",snapshot=S,quote=Q));shot("05-insufficient",True)
        draw(dict(kind="capacity",snapshot=S,quote=Q));shot("06-capacity",True)
        draw(dict(kind="quoted",snapshot=S,quote=Q));shot("selected",True)
        assert p.locator("#total").inner_text()=="$42";p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"pay","1"]
        draw(dict(kind="paying",snapshot=S,quote=Q));shot("07-paying",True)
        draw(dict(kind="unknown",snapshot=S,quote=Q));shot("08-unknown",True)
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"recover","1"]
        draw(dict(kind="settled",snapshot=S,quote=Q,receipt=R));shot("09-paid",True)
        draw(dict(kind="ready",snapshot=fixture(5000,"100",0)));p.locator(".fuel").first.click();shot("10-full",True);assert p.locator("#primary").is_disabled()
        draw(dict(kind="unavailable"));shot("11-unavailable")
        draw(dict(kind="ready",snapshot=S));assert p.locator(".fuel").last.is_disabled();shot("12-electro")
        p.locator(".fuel").first.click();p.locator("#sum").click();p.locator("#range").fill("2000");draw(dict(kind="quoted",snapshot=S,quote=Q));assert p.locator("#amount").inner_text()=="$42";shot("13-sum",True)
        assert not errors,errors
        p.close()
    br.close()
