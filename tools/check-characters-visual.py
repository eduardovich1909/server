"""Approved bottom character roster visual fixtures; browser, not native GTA."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
target = (root / "client_packages/regal/characters/index.html").as_uri()
out = Path(os.environ.get("REGAL_VISUAL_OUTPUT", "/tmp/regal-visual"))
out.mkdir(parents=True, exist_ok=True)
characters = [
    dict(id="12", slot=1, firstName="Артём", lastName="Хейз"),
    dict(id="13", slot=2, firstName="Александра-Маргарита", lastName="Константинопольская"),
]
points = [dict(id="airport", label="Аэропорт", hint="Прибытие в город"),
          dict(id="legion", label="Площадь Легиона", hint="Центр города")]

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM"),
                                 args=["--no-sandbox", "--disable-dev-shm-usage"])
    for width, height in [(1920, 1080), (1280, 720), (1366, 768), (2560, 1080)]:
        scale = min(1.5, width / 1280, height / 720)
        for state in ["ready", "selected", "pending", "create"]:
            p = browser.new_page(viewport=dict(width=width, height=height))
            errors = []
            p.on("pageerror", lambda error: errors.append(str(error)))
            p.add_init_script("window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...args)=>sent.push(args)}")
            p.goto(target)
            p.evaluate("document.fonts.ready")
            rows = characters[:1] if state == "create" else characters
            p.evaluate("s=>handlers['regal:ui:state'](JSON.stringify(s))",
                       dict(status="ready", characters=rows, spawnPoints=points, creationEnabled=True))
            assert p.locator("#play").is_hidden()
            assert p.locator("#spawn-wrap").is_hidden()
            assert p.locator("#list > .slot").count() == 3
            locked = p.locator("#list > .slot").nth(2)
            assert locked.get_attribute("aria-disabled") == "true" and locked.evaluate("e=>e.tagName") == "DIV"
            assert "Заблокирован" in locked.inner_text()
            if state == "create":
                p.locator("#list button").nth(1).click()
                assert p.locator("body").get_attribute("class") == "creation-mode"
                assert p.locator("#form").is_visible() and p.locator("#list").is_hidden()
                assert p.locator("#submit-label").inner_text() == "К внешности"
                assert p.locator("#first").evaluate("e=>e===document.activeElement")
            else:
                if state in ["selected", "pending"]:
                    p.locator("#list button").nth(1).click()
                    assert p.locator("#list .chosen").count() == 1
                    assert p.locator("#list .chosen").get_attribute("aria-pressed") == "true"
                    assert p.evaluate("sent")==[["regal:ui:ready"]]
                    assert p.locator("#spawn-wrap").is_visible()
                    p.locator(".spawn-card").nth(1).click()
                    button = p.locator("#play")
                    assert abs(button.bounding_box()["width"] - 238 * scale) <= 1
                    assert abs(button.bounding_box()["height"] - 46 * scale) <= 1
                    if state == "pending":
                        button.click()
                        assert button.is_disabled()
                        assert p.locator("#list button:disabled").count() == 2
                        assert p.evaluate("sent.at(-1).slice(2)") == ["13", "legion"]
                        assert "Ожидаем подтверждения" in p.locator("#status").inner_text()
                assert p.locator("body").get_attribute("class") == "roster-mode"
                row = p.locator("#list").bounding_box()
                assert abs(row["width"] - 846 * scale) <= 1
                assert abs(row["x"] + row["width"] / 2 - width / 2) <= 1
                assert row["y"] >= height * .50, (width, height, state, row)
                if state == "ready":
                    assert abs(row["y"] + row["height"] - (height - 24 * scale)) <= 1
                boxes = [p.locator("#list > .slot").nth(i).bounding_box() for i in range(3)]
                for i, box in enumerate(boxes):
                    assert abs(box["width"] - 274 * scale) <= 1
                    assert abs(box["y"] + box["height"] - (row["y"] + row["height"])) <= 1
                    if i:
                        assert abs(box["x"] - boxes[i-1]["x"] - boxes[i-1]["width"] - 12 * scale) <= 1
                assert p.evaluate("getComputedStyle(document.body).backgroundImage") == "none"
                assert p.evaluate("Math.abs(Number(getComputedStyle(document.body).backgroundColor.split(',').at(-1).replace(')',''))-33/255)<.01")
                assert p.locator("#list").evaluate("e=>[...e.querySelectorAll('.slot-name')].every(x=>x.scrollWidth<=x.clientWidth+1)")
                assert not p.evaluate("document.body.innerText.match(/Регал Коин|Разблокировать|Наличные|Уровень|500 RB/)")
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1 && document.documentElement.scrollHeight<=innerHeight+1")
            p.screenshot(path=str(out / f"characters-{state}-{width}x{height}.png"))
            assert not errors, errors
            p.close()
            print(f"{width}x{height}: {state}")
    browser.close()
