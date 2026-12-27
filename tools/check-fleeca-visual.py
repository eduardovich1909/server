"""Fleeca A2 fixture-only comparison; no native bridge, GTA or payment authority."""
import json, os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
TARGET=(ROOT/"client_packages/regal/fleeca/index.html").as_uri()
OUT=Path(os.environ.get("REGAL_VISUAL_OUTPUT","/tmp/regal-fleeca-a2"))
OUT.mkdir(parents=True,exist_ok=True)
FIXTURES=json.loads((ROOT/"tools/fixtures/fleeca-a2.json").read_text())
NS="regal:fleecaUI:"
GEN="a"*32
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox","--disable-dev-shm-usage"])
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        p=br.new_page(viewport={"width":w,"height":h})
        errors=[];p.on("pageerror",lambda e:errors.append(str(e)))
        p.add_init_script("window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)}")
        p.goto(TARGET)
        assert p.locator("#stage").is_hidden()
        assert p.evaluate("getComputedStyle(document.body).backgroundColor")=="rgba(0, 0, 0, 0)"
        p.evaluate("g=>handlers['regal:fleecaUI:bind'](g)",GEN)
        def draw(v):
            p.evaluate("v=>handlers['regal:fleecaUI:state']('a'.repeat(32),JSON.stringify(v))",v)
        draw(dict(revision=1,kind="unavailable",payable=False,balance="0"))
        assert p.locator("#balance").inner_text().endswith("$0")
        assert p.locator("#primary").is_disabled()
        draw(dict(revision=2,kind="receipt",payable=False,amount="10",fee="2",total="12",recipient="Fixture",account="2",balance="999"))
        assert p.locator("#total").inner_text()=="$12"
        assert p.locator("#balance").inner_text().endswith("—")
        assert p.locator("#primary").is_enabled()
        p.locator("#primary").click()
        assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"refresh",2]
        draw(dict(revision=1,kind="atm",payable=False))
        assert p.locator("#title").inner_text()=="Перевод выполнен"
        draw(dict(revision=3,kind="receipt",payable=False,amount="10",fee="2",total="11",recipient="Fixture",account="2"))
        assert p.locator("#primary").is_disabled()
        assert p.locator("#total").inner_text()=="—"
        draw(dict(revision=4,kind="receipt",payable=False,amount="9007199254740990",fee="1",total="9007199254740991",recipient="Очень длинное имя "*6,account="1234567890123456"))
        assert p.locator("#total").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        assert p.locator("#recipient").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        # Actual production renderer, mocked local state transport only. The
        # preview canvas/label are harness decorations, not a runtime overlay.
        p.evaluate("""()=>{document.body.style.background='#0b100e';
            const tag=document.createElement('div');tag.id='fixture-label';tag.textContent='ТЕСТ CEF · НЕ LIVE';
            tag.style.cssText='position:fixed;top:8px;left:12px;color:#abb7b0;font:13px RegalInter,Arial';document.body.append(tag)}""")
        scale=min(w/1920,h/1080);ox=w/2-960*scale;oy=h/2-540*scale
        def geometry(label):
            def bounds(sel,x,y,ww,hh):
                box=p.locator(sel).bounding_box()
                assert box and all(abs(box[k]-v)<1.5 for k,v in zip(["x","y","width","height"],[ox+x*scale,oy+y*scale,ww*scale,hh*scale])),(label,w,h,sel,box)
            bounds("#panel",460,245,1000,590)
            bounds("#left",488,421,538,278);bounds("#right",1050,421,382,278)
            bounds("#logo",484,265,144.9,40.572);bounds("#icon",488,361,46.464,46.464)
            bounds("#back",488,756,245,54);bounds("#primary",745,756,687,54)
            p.evaluate("document.fonts.ready")
            p.locator("#icon").evaluate("e=>e.decode()")
            assert p.evaluate("document.fonts.check('700 32px RegalInter')")
            for sel in ["#logo","#icon"]:
                assert p.locator(sel).evaluate("e=>e.complete&&e.naturalWidth>0")
            for sel in ["#recipient","#total","#amount","#status"]:
                assert p.locator(sel).evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(label,sel)
        def unknown_shot(recoverable,operation=None):
            label="runtime-unknown-recoverable" if recoverable else "runtime-unknown-nonrecoverable"
            if operation: label=f"runtime-{operation}-pending"
            geometry(label)
            assert p.locator("#title").inner_text()=="Результат неизвестен"
            assert p.locator("#balance").inner_text().endswith("—")
            for field in ["#amount","#summary","#fee","#total"]:
                assert p.locator(field).inner_text()=="—"
            assert p.locator("#back").is_enabled()
            assert p.locator("#primary").is_enabled()==recoverable
            assert p.locator("#primary").inner_text()==("Проверить результат" if recoverable else "Операции недоступны")
            p.screenshot(path=str(OUT/f"{label}-{w}x{h}.png"))
        draw(dict(revision=5,kind="unknown",payable=False,canRecover=True))
        assert p.locator("#primary").is_enabled() and p.locator("#total").inner_text()=="—"
        unknown_shot(True)
        p.locator("#primary").click()
        assert p.locator("#primary").evaluate("e=>getComputedStyle(e).color")=="rgb(140, 152, 144)", "Disabled read recovery remains styled enabled"
        assert p.locator("#primary").inner_text()=="Проверяем результат…"
        geometry("recovery-wait")
        p.screenshot(path=str(OUT/f"runtime-recovery-wait-{w}x{h}.png"))
        before=p.evaluate("sent.length")
        p.locator("#primary").evaluate("e=>e.click()")
        assert p.evaluate("sent.length")==before
        assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"recover",5]
        assert p.locator("#primary").is_disabled()
        draw(dict(revision=6,kind="unknown",payable=False,canRecover=False))
        assert p.locator("#primary").is_disabled()
        unknown_shot(False)
        revision=6
        for operation,icon,title,recipient in [
            ("deposit","deposit","Пополнение выполнено","Банковский счёт"),
            ("withdraw","withdraw","Снятие выполнено","Наличные")]:
            revision+=1
            draw(dict(revision=revision,kind="unknown",operation=operation,payable=False,canRecover=True))
            assert p.locator("#icon").get_attribute("src")==f"assets/{icon}.svg"
            unknown_shot(True,operation)
            p.locator("#primary").click()
            assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"recover",revision]
            revision+=1
            draw(dict(revision=revision,kind="receipt",operation=operation,payable=False,
                      amount="20",fee="0",total="20",account="1",balance="999"))
            label=f"runtime-{operation}-historical"
            geometry(label)
            assert p.locator("#title").inner_text()==title
            assert p.locator("#recipient").inner_text()==recipient
            assert p.locator("#icon").get_attribute("src")==f"assets/{icon}.svg"
            assert p.locator("#balance").inner_text().endswith("—")
            assert p.locator("#fee").inner_text()=="$0" and p.locator("#total").inner_text()=="$20"
            assert p.locator("#primary").inner_text()=="Обновить данные" and p.locator("#primary").is_enabled()
            p.screenshot(path=str(OUT/f"{label}-{w}x{h}.png"))
            p.locator("#primary").click()
            assert p.evaluate("sent.at(-1)")==[NS+"command",GEN,"refresh",revision]
            assert p.locator("#primary").is_disabled()
            assert p.locator("#primary").evaluate("e=>getComputedStyle(e).color")=="rgb(140, 152, 144)"
            assert p.locator("#primary").inner_text()=="Обновляем данные…"
            if operation=="deposit":
                geometry("refresh-wait")
                p.screenshot(path=str(OUT/f"runtime-refresh-wait-{w}x{h}.png"))
        revision+=1
        draw(dict(revision=revision,kind="receipt",operation="deposit",payable=False,amount="20",fee="1",total="21",account="1"))
        assert p.locator("#primary").is_disabled() and p.locator("#total").inner_text()=="—"
        p.keyboard.press("Escape")
        assert p.locator("#stage").is_hidden()
        draw(dict(revision=revision+1,kind="receipt",payable=False))
        assert p.locator("#stage").is_hidden()
        # Design fixture labels only, independently injected into DOM; no runtime
        # fixture mode, balance source, payable quote or synthetic receipt API.
        p.evaluate("document.getElementById('fixture-label').textContent='ПРИМЕР ДАННЫХ · НЕ LIVE'")
        for i,f in enumerate(FIXTURES):
            p.evaluate("""f=>{const ids=['balance','caption','title','label','recipient','account','amount-label','amount','total-label','total','unused','summary','unused','fee','hint','status','back','primary'];
             ids.forEach((id,i)=>{const e=document.getElementById(id);if(e){e.textContent=f.labels[i];e.style.fontSize='';}});
             document.getElementById('icon').src='assets/'+f.icon+'.svg';
             const btn=document.getElementById('primary');btn.className=f.cta;btn.disabled=true;
             document.getElementById('back').disabled=f.node==='8:247';
             document.getElementById('stage').hidden=false;}""",f)
            geometry(f["node"])
            assert p.locator("#primary").is_disabled()
            pending=f["node"]=="8:247"
            assert p.locator("#back").is_disabled()==pending
            assert p.locator("#back").evaluate("e=>getComputedStyle(e).color")==("rgb(140, 152, 144)" if pending else "rgb(243, 245, 244)")
            if pending:
                assert p.locator("#back").evaluate("e=>{const c=getComputedStyle(e).backgroundColor.match(/[0-9.]+/g).map(Number);return c[0]===37&&c[1]===46&&c[2]===41&&Math.abs(c[3]-230/255)<0.003}")
                before=p.evaluate("sent.length")
                p.evaluate("()=>document.getElementById('back').click()")
                assert p.evaluate("sent.length")==before
            p.screenshot(path=str(OUT/f"{i+1:02}-{w}x{h}.png"))
        assert not errors,errors
        p.close()
    br.close()
print("76 Fleeca A2 browser frames (44 design fixtures + 32 actual renderer read states); no live authority")
