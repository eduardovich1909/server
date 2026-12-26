"""Read-only Nearby B browser fixtures; no GTA, data or native acceptance."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
target = (root / "client_packages/regal/inventory/index.html").as_uri()
out = Path(os.environ.get("REGAL_VISUAL_OUTPUT", "/tmp/regal-visual"))
out.mkdir(parents=True, exist_ok=True)
base = dict(status="ready", version="2", canMove=True, canBackpack=True,
            items=[dict(slot=1, item="water", label="Вода", quantity=2)],
            backpack=dict(equipped=True, items=[dict(slot=3, item="toolkit", label="Набор инструментов", quantity=1)]))
fixtures = [
    ("ready", dict(mode="preview", status="ready", items=[
        dict(viewSlot=1, item="water", label="Вода", quantity=2),
        dict(viewSlot=2, item="bandage", label="Бинт", quantity=1)]), "2 / 30", "Только просмотр"),
    ("empty", dict(mode="preview", status="ready", items=[]), "0 / 30", "Рядом ничего нет"),
    ("unavailable", dict(mode="preview", status="unavailable"), "— / 30", "Окружение недоступно"),
]

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM"),
                                 args=["--no-sandbox", "--disable-dev-shm-usage"])
    for width, height in [(1920, 1080), (1280, 720), (1366, 768), (2560, 1080)]:
        p = browser.new_page(viewport=dict(width=width, height=height))
        errors = []
        p.on("pageerror", lambda err: errors.append(str(err)))
        p.add_init_script("window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...args)=>sent.push(args)}")
        p.goto(target)
        p.evaluate("document.fonts.ready")
        for name, ground, count, text in fixtures:
            p.evaluate("state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))", {**base, "ground": ground})
            boxes = [p.locator(s).bounding_box() for s in ["#ground-panel", "#backpack-panel", ".inventory", ".close"]]
            assert all(b and b["x"] >= 0 and b["y"] >= 0 and b["x"] + b["width"] <= width+1 and b["y"] + b["height"] <= height+1 for b in boxes), boxes
            assert boxes[0]["x"] == boxes[1]["x"] and boxes[0]["y"] + boxes[0]["height"] < boxes[1]["y"]
            assert boxes[2]["x"] - (boxes[0]["x"] + boxes[0]["width"]) > width*.25
            def close_gap():
                personal = p.locator(".inventory").bounding_box()
                close = p.locator(".close").bounding_box()
                gap = close["y"] - personal["y"] - personal["height"]
                assert gap >= 8 * min(1, height / 1080, width / 960), (width, height, name, personal, close, gap)
                assert close["y"] + close["height"] <= height + 1, close
            close_gap()
            assert p.locator("#ground-slots .slot").count() == 30
            assert p.locator("#bag-slots .slot").count() == 30
            assert p.locator("#slots .slot").count() == 100
            assert p.locator("#ground-count").inner_text() == count
            assert p.locator("#ground-name").inner_text() == text
            assert not p.locator("#pick-ground").is_visible()
            assert not p.locator("#drop-ground").is_visible()
            assert p.locator("#pick-ground").is_disabled()
            assert p.locator("#drop-ground").is_disabled()
            assert p.locator("#ground-slots button").count() == 0
            assert p.locator("#ground-slots [draggable=true]").count() == 0
            if name == "ready":
                p.locator("#ground-slots .slot").first.drag_to(p.locator("#slots .slot").nth(2))
                p.locator("#slots .slot").first.click()
                close_gap()
                assert not p.evaluate("sent.some(args=>/ground(Pick|Drop)$/.test(args[0]))")
            if name == "unavailable":
                assert p.locator("#ground-slots .slot").first.get_attribute("aria-label") == "Окружение, данные недоступны"
            p.screenshot(path=str(out / f"ground-preview-{name}-{width}x{height}.png"))
            print(f"{width}x{height}: {name} {count}")
        p.evaluate("state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))",
                   {**base, "ground": {"status": "ready", "items": [{"dropId": "7", "item": "water", "label": "Вода", "quantity": 1}]}})
        assert p.locator("#ground-count").inner_text() == "— / 30"
        assert not p.locator("#pick-ground").is_visible()
        p.keyboard.press("Escape")
        assert p.evaluate("sent.at(-1)") == ["regal:inventoryUI:close"]
        assert not errors, errors
        p.close()
    browser.close()
