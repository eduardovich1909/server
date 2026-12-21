from datetime import datetime, timezone
from pathlib import Path
import json
import os
import re
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).parent
live = "a" * 40
with sync_playwright() as pw:
    opts = {"headless": True, "args": ["--disable-gpu", "--disable-dev-shm-usage"]}
    if os.environ.get("CHROMIUM_BIN"):
        opts["executable_path"] = os.environ["CHROMIUM_BIN"]
    browser = pw.chromium.launch(**opts)
    page = browser.new_page(viewport={"width": 420, "height": 470})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("http://regal-widget.test/**", lambda r: r.fulfill(
        body=(root / "Regal-Widget.html").read_bytes(), content_type="text/html; charset=utf-8"))
    page.add_init_script("""(() => {
       const sha = 'a'.repeat(40);
       const mode = sessionStorage.getItem('mockMode') || 'live';
       window.fetch = async (target, options) => {
         const url = new URL(target);
         if (url.protocol !== 'https:' || options.credentials !== 'omit') throw Error('unexpected auth');
         if (mode === 'offline') throw Error('offline test');
         let data;
         if (url.hostname === 'raw.githubusercontent.com' || url.pathname.endsWith('/contents/widgets/progress.json')) {
           data={schema:1,project:'Regal RP',phase:'coding',task:'Новая задача проекта',detail:'Тестовая отметка',updatedAt:new Date().toISOString()};
         } else if (url.hostname==='api.github.com' && url.pathname.endsWith('/commits/main')) {
           data={sha,commit:{message:'Merge PR #6: cinematic character editor and contextual HUD'}};
         } else if (url.hostname==='api.github.com' && url.pathname.endsWith('/actions/runs')) {
           if(url.searchParams.get('head_sha')!==sha || url.searchParams.get('event')!=='push') throw Error('Wrong query');
           data={total_count:1,workflow_runs:[{id:55,workflow_id:1,head_sha:mode==='live'?sha:'b'.repeat(40),head_branch:'main',event:'push',status:'completed',conclusion:'success'}]};
         } else if (url.hostname==='api.github.com' && url.pathname.endsWith('/pulls')) {
           data=[];
         } else throw Error('Unknown fixture endpoint '+url);
         return {ok:true,json:async()=>data};
       };
    })()""")
    page.goto("http://regal-widget.test/")
    expect(page.locator("#ci")).to_have_text("Прошли", timeout=20000)
    expect(page.locator("#active")).to_have_text("Новая задача проекта")
    expect(page.locator("#message")).to_have_text("Новое ателье и игровой HUD")
    assert page.locator("#prs").inner_text() == "0"
    assert page.locator("#hash").get_attribute("href").endswith(live)
    page.set_viewport_size({"width": 350, "height": 480})
    assert page.evaluate("document.documentElement.scrollWidth===innerWidth")
    page.evaluate("sessionStorage.setItem('mockMode','wrong')")
    page.reload()
    expect(page.locator("#ci")).to_have_text("Нет данных")
    page.evaluate("sessionStorage.setItem('mockMode','offline')")
    page.reload()
    expect(page.locator("#fresh")).to_have_text(re.compile(r"^Кэш"))
    assert page.locator("#sha").inner_text() == "aaaaaaa"
    page.evaluate("localStorage.clear()")
    page.reload()
    expect(page.locator("#message")).to_have_text("GitHub недоступен")
    assert not errors, errors
    print("PASS: browser widgets render Russian title and live task, validate CI SHA, distinguish cache/offline, fit 350px.")
    browser.close()
