"""Browser fixtures for equipped/stowed backpack and existing ground inventory.
These validate web rendering only, not the native GTA object or its placement.
"""
import os
import runpy
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
runpy.run_path(str(root / "tools/check-ground-visual.py"), run_name="__main__")
target = (root / "client_packages/regal/inventory/index.html").as_uri()
out = Path(os.environ.get("REGAL_VISUAL_OUTPUT", "/tmp/regal-visual"))
out.mkdir(parents=True, exist_ok=True)
snapshot = dict(status="ready", items=[dict(slot=1, item="field_backpack", label="Рюкзак", quantity=1)],
                version="2", canMove=True, canBackpack=True, backpack=dict(equipped=False, items=[]))
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get("REGAL_CHROMIUM"),
                                 args=["--no-sandbox", "--disable-dev-shm-usage"])
    for width, height in [(1920, 1080), (1280, 720)]:
        page = browser.new_page(viewport=dict(width=width, height=height))
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.add_init_script("window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...args)=>sent.push(args)}")
        page.goto(target)
        page.evaluate("state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))", snapshot)
        page.evaluate("document.fonts.ready")
        slot = page.locator("#slots .slot").first
        assert slot.locator("use").get_attribute("href") == "#item-field_backpack"
        assert page.locator("#item-field_backpack").get_attribute("data-gta-model") == "prop_michael_backpack"
        assert not page.locator("#backpack-panel").is_visible()
        assert slot.locator("svg.item-glyph").is_visible()
        slot.click()
        page.screenshot(path=str(out / f"backpack-stowed-{width}.png"))
        slot.screenshot(path=str(out / f"backpack-item-{width}.png"))
        assert not errors, errors
        print(f"{width}x{height}: stowed backpack item renders in personal slot")
        page.close()
    browser.close()
