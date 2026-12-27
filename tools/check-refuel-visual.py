"""Synthetic-only Figma A closed refuel CEF browser screenshots. No GTA or server."""
import os
import base64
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
    return dict(code="ready",station=dict(name="Станция · пример",displayNumber=1),vehicle=dict(name="Модель · пример",recommendedFuel="Regular"),tank=dict(kind="typed",type="Regular",policyVersion="fixture",capacityMl=5000,remainingMl=remaining),balance=balance,purchaseEnabled=False,quotePolicyVersion="fixture",fuels=[dict(type=t,available=t in TYPES[:3],pricePerLitre="21" if t=="Regular" else None,recommended=t=="Regular",eligible=t=="Regular",canQuote=t=="Regular" and maximum>0,bounds=dict(headroomMl=5000-remaining,stepMl=1000,maxQuantityMl=maximum,maxCost=str(maximum*21//1000),full=maximum>0 and maximum==5000-remaining) if t=="Regular" else None) for t in TYPES])
S=fixture()
Q=dict(revision="1",type="Regular",policyVersion="fixture",quantityMl=2000,pricePerLitre="21",expectedCost="42",remainingMs=24000)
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
        assert p.get_by_role("group",name="Уровень топлива неизвестен",exact=True).count()==1
        assert p.get_by_role("button",name="Regular, доступность неизвестна, цена не подтверждена",exact=True).is_disabled()
        draw(dict(kind="ready",snapshot=S));shot("initial");assert p.locator("#quantity").is_hidden();assert p.locator(".fuel").count()==5
        assert p.locator(".fuel .sub").first.inner_text()=="Рекомендуется"
        assert p.get_by_role("button",name="Regular, доступно, рекомендуется, $21 за литр",exact=True).is_enabled()
        assert p.get_by_role("button",name="Plus, доступно, цена не подтверждена",exact=True).is_disabled()
        assert p.get_by_role("button",name="Electro, недоступно, цена не подтверждена",exact=True).is_disabled()
        assert p.get_by_role("group",name="Уровень топлива: 0.5 л из 5 л",exact=True).count()==1
        assert p.locator(".fuel .sub").nth(1).inner_text()=="Бензин"
        assert p.locator(".station-logo").get_attribute("aria-label")=="Логотип АЗС не подтверждён"
        assert p.locator(".logo-slot").get_attribute("aria-label")=="Логотип марки не подтверждён"
        # Same actual tank with an incompatible current policy must remain visible, with no purchase.
        old={**S,"quotePolicyVersion":"fixture-new","fuels":[{**f,"canQuote":False,"bounds":None} for f in S["fuels"]]}
        draw(dict(kind="ready",snapshot=old))
        assert p.locator("#capacity").inner_text()=="5 л" and p.locator("#fuel-level").get_attribute("stroke-dasharray")=="10 100"
        assert p.locator(".fuel:disabled").count()==5 and p.locator("#quantity").is_hidden();shot("policy-mismatch")
        draw(dict(kind="ready",snapshot=S))
        p.locator(".fuel").first.click();assert p.locator("#full").is_disabled();assert p.locator("#range").get_attribute("max")=="4000"
        assert p.get_by_role("button",name="Литры",pressed=True).count()==1
        assert p.get_by_role("button",name="Сумма",pressed=False).count()==1
        rng=p.locator("#range");rng.focus();rng.press("Home");assert rng.input_value()=="1000"
        rng.press("ArrowRight");assert rng.input_value()=="2000"
        assert abs(float(rng.evaluate("e=>getComputedStyle(e).getPropertyValue('--range-fill')").rstrip("%"))-100/3)<1e-6
        gradient=rng.evaluate("e=>getComputedStyle(e).backgroundImage")
        assert "rgb(214, 41, 62)" in gradient and "rgb(65, 67, 74)" in gradient,gradient
        assert rng.get_attribute("aria-valuetext")=="2 л"
        # Sample rendered native thumb and both sides of the actual gradient (not just declarations).
        data="data:image/png;base64,"+base64.b64encode(rng.screenshot()).decode("ascii")
        pixels=p.evaluate("""async data=>{const img=new Image();img.src=data;await img.decode();
          const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
          const g=c.getContext('2d');g.drawImage(img,0,0);
          const sample=x=>Array.from(g.getImageData(Math.round(x),Math.floor(c.height/2),1,1).data).slice(0,3);
          return [sample(c.width*.12),sample(c.width*.34),sample(c.width*.8)];}""",data)
        assert all(max(abs(a-b) for a,b in zip(actual,expected))<=8 for actual,expected in zip(pixels,[[214,41,62],[245,247,250],[65,67,74]])),pixels
        box=rng.bounding_box();p.mouse.click(box["x"]+box["width"]*.8,box["y"]+box["height"]*.5);assert rng.input_value()=="3000"
        rng.press("End");assert rng.input_value()=="4000";rng.press("Home");assert rng.input_value()=="1000"
        rng.press("ArrowRight");assert rng.input_value()=="2000"
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"quote","Regular",2000]
        draw(dict(kind="quoting",snapshot=S,type="Regular",quantityMl=2000));shot("02-quote-loading",True)
        draw(dict(kind="quoteError",snapshot=S,type="Regular",quantityMl=2000));shot("03-quote-error",True)
        draw(dict(kind="expired",snapshot=S,quote={**Q,"remainingMs":0}));assert p.locator("#formula").inner_text()=="—" and p.locator("#total").inner_text()=="—";shot("04-expired",True)
        draw(dict(kind="insufficient",snapshot=S,quote=Q));assert p.locator("#total-label").inner_text()=="Сумма запроса";shot("05-insufficient",True)
        draw(dict(kind="capacity",snapshot=S,quote=Q));assert all(p.locator(sel).inner_text()=="—" for sel in ["#amount","#formula","#total","#min","#max"]);shot("06-capacity",True)
        draw(dict(kind="quoted",snapshot=S,quote=Q));shot("selected",True)
        assert p.locator("#total").inner_text()=="$42";p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"pay","1"]
        draw(dict(kind="paying",snapshot=S,quote=Q));assert p.locator("#total-label").inner_text()=="Сумма запроса" and p.locator("#primary").is_disabled() and p.locator("#primary").inner_text()=="Проверяем оплату…";shot("07-paying",True)
        draw(dict(kind="unknown",snapshot=S,quote=Q));assert p.locator("#total-label").inner_text()=="Сумма запроса" and p.locator("#total").inner_text()=="$42";assert p.locator("#min").inner_text()=="—" and p.locator("#max").inner_text()=="—";shot("08-unknown",True)
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"recover","1"]
        draw(dict(kind="settled",snapshot=S,quote=Q,receipt=R));assert p.locator("#amount-label").inner_text()=="Заправлено" and p.locator("#amount").inner_text()=="2 л";assert p.locator("#min").inner_text()=="—" and p.locator("#max").inner_text()=="—";shot("09-paid",True)
        draw(dict(kind="ready",snapshot=fixture(5000,"100",0)));p.locator(".fuel").first.click();shot("10-full",True);assert p.locator("#primary").is_disabled() and p.locator("#primary").inner_text()=="Бак заполнен"
        draw(dict(kind="unavailable"));shot("11-unavailable")
        assert p.get_by_role("group",name="Уровень топлива неизвестен",exact=True).count()==1
        assert p.get_by_role("button",name="Regular, доступность неизвестна, цена не подтверждена",exact=True).is_disabled()
        draw(dict(kind="ready",snapshot=S));assert p.locator(".fuel").last.is_disabled();shot("12-electro")
        p.locator(".fuel").first.click();p.locator("#sum").click()
        assert p.get_by_role("button",name="Литры",pressed=False).count()==1
        assert p.get_by_role("button",name="Сумма",pressed=True).count()==1
        p.locator("#range").fill("2000");draw(dict(kind="quoted",snapshot=S,quote=Q));assert p.locator("#amount").inner_text()=="$42";shot("13-sum",True)
        # Reconnect is a historical read, with no current station/vehicle/tank/bounds.
        original={**Q,"remainingMs":0}
        draw(dict(kind="unknown",snapshot=None,quote=original))
        assert p.locator("#capacity").inner_text()=="—" and p.locator("#total").inner_text()=="$42"
        assert p.locator("#min").inner_text()=="—" and p.locator(".fuel:disabled").count()==5
        shot("14-reconnect-unknown",True)
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"recover","1"]
        draw(dict(kind="recovering",snapshot=None,quote=original))
        assert p.locator("#primary").is_disabled();shot("15-reconnect-checking",True)
        draw(dict(kind="settled",snapshot=None,quote=original,receipt=R,historical=True))
        assert p.locator("#message").inner_text()=="Историческая квитанция" and p.locator("#capacity").inner_text()=="—"
        assert p.locator("#total-label").inner_text()=="Списано наличными";shot("16-reconnect-receipt",True)
        p.locator("#primary").click();assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"refresh"]
        draw(dict(kind="rejected",snapshot=None,quote=original,historical=True))
        assert p.locator("#total-label").inner_text()=="Сумма запроса" and p.locator("#primary").inner_text()=="Обновить данные"
        assert all(p.locator(sel).inner_text()=="—" for sel in ["#min","#max","#limit-label"])
        shot("17-reconnect-released",True)
        assert not errors,errors
        p.close()
    br.close()
