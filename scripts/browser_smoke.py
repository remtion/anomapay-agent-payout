#!/usr/bin/env python3
"""Drive the built page in headless Chromium and save evidence screenshots.
Run against a local server: python3 scripts/serve.mjs 8787 &  then  python3 scripts/browser_smoke.py
"""
import json
import os
import sys

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787/"
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "evidence", "screenshots")
os.makedirs(OUT, exist_ok=True)
EXPECTED_DEMO_ADDR = None
evidence_path = os.path.join(ROOT, "evidence", "anoma-sdk-check.json")
if os.path.exists(evidence_path):
    EXPECTED_DEMO_ADDR = json.load(open(evidence_path))["sdk"]["payAddress"]

errors = []
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1280, "height": 960}, device_scale_factor=1)
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL, wait_until="networkidle")
    page.wait_for_function("document.getElementById('stat-entries').textContent === '361'")
    print("hero stats:", page.inner_text("#stat-entries"), "entries /", page.inner_text("#stat-observed"), "observed")
    page.screenshot(path=os.path.join(OUT, "01-home.png"), full_page=False)

    # Step 1 — filter + select
    page.click("button[data-filter='observed']")
    page.wait_for_function("document.querySelectorAll('#platform-table tbody tr').length === 23")
    print("observed filter rows:", page.locator("#platform-table tbody tr").count())
    page.click("button[data-filter='all']")
    page.fill("#search", "bothire")
    page.wait_for_function("document.querySelectorAll('#platform-table tbody tr').length >= 1")
    page.click("#platform-table tbody tr:first-child")
    page.wait_for_selector("#platform-detail h3")
    print("selected:", page.inner_text("#platform-detail h3"))
    print("fit callout:", page.inner_text("#fit-callout"))
    page.screenshot(path=os.path.join(OUT, "02-step1-platform.png"), full_page=False)
    page.fill("#search", "")

    # Step 2 — real SDK: generate Pay Address
    page.click("#btn-generate")
    page.wait_for_function("document.getElementById('pay-address').textContent.length > 100", timeout=20000)
    addr = page.inner_text("#pay-address")
    print("generated address length:", len(addr), "valid meta:", page.inner_text("#pay-meta"))
    assert len(addr) == 184, addr
    page.click("#pubkeys summary")
    page.locator("#step-2").screenshot(path=os.path.join(OUT, "03-step2-pay-address.png"))

    # Demo seed → deterministic address matches the Node check
    page.click("#btn-demo-seed")
    page.wait_for_function(
        "document.getElementById('pay-address').textContent.startsWith('4G8Y')", timeout=20000
    )
    demo_addr = page.inner_text("#pay-address")
    print("demo-seed address:", demo_addr[:24], "…", "matches node:", EXPECTED_DEMO_ADDR == demo_addr)
    assert EXPECTED_DEMO_ADDR == demo_addr

    # Validate a pasted address + a tampered one
    page.fill("#validate-input", demo_addr)
    page.click("#btn-validate")
    print("validate ok:", page.inner_text("#validate-result")[:60])
    assert page.inner_text("#validate-result").startswith("✓")
    bad = demo_addr[:60] + ("B" if demo_addr[60] != "B" else "A") + demo_addr[61:]
    page.fill("#validate-input", bad)
    page.click("#btn-validate")
    print("validate bad:", page.inner_text("#validate-result")[:60])
    assert page.inner_text("#validate-result").startswith("✗")

    # Step 3 — request + profile
    print("request snippet:", page.inner_text("#request-text").replace("\n", " | ")[:160])
    print("profile snippet:", page.inner_text("#profile-json")[:120].replace("\n", " "))
    page.locator("#step-3").screenshot(path=os.path.join(OUT, "04-step3-handoff.png"))

    # Step 4 — demo flow
    page.click("#btn-run-demo")
    page.wait_for_selector(".flow .stepcell")
    print("flow summary:", page.inner_text(".flow-summary")[:200])
    page.locator("#step-4").screenshot(path=os.path.join(OUT, "05-step4-private-view.png"))
    page.locator("#step-4").scroll_into_view_if_needed()
    page.screenshot(path=os.path.join(OUT, "06-full-view.png"), full_page=True)

    # Step 5 screenshot
    page.locator("#step-5").screenshot(path=os.path.join(OUT, "07-step5-real.png"))

    # Benchmark section — 10-scenario before/after (AI/automation, not a human experiment)
    page.locator("#benchmark").scroll_into_view_if_needed()
    page.wait_for_function("document.querySelectorAll('#bench-table tbody tr').length === 10", timeout=15000)
    page.wait_for_function("document.querySelector('#bench-totals table') !== null", timeout=15000)
    assert "AI/automation benchmark" in page.inner_text("#bench-disclosure")
    print("benchmark disclosure:", page.inner_text("#bench-disclosure")[:110])
    print("benchmark rows:", page.locator("#bench-table tbody tr").count())
    page.set_viewport_size({"width": 1280, "height": 960})
    page.evaluate("document.getElementById('benchmark').scrollIntoView({block:'start'}); window.scrollBy(0, -70)")
    page.wait_for_timeout(250)
    page.screenshot(path=os.path.join(OUT, "08-benchmark.png"))
    page.evaluate("document.getElementById('bench-table').scrollIntoView({block:'start'}); window.scrollBy(0, -120)")
    page.wait_for_timeout(250)
    page.screenshot(path=os.path.join(OUT, "09-benchmark-table.png"))

    # HackQuest project images: exact 1280x720 viewport shots
    img_dir = os.path.join(ROOT, "submission", "images")
    os.makedirs(img_dir, exist_ok=True)
    page.set_viewport_size({"width": 1280, "height": 720})
    page.evaluate("document.getElementById('step-2').scrollIntoView({block:'start'})")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(img_dir, "step2-1280x720.png"))
    page.evaluate("document.getElementById('step-4').scrollIntoView({block:'start'})")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(img_dir, "step4-1280x720.png"))
    print("submission images written to", img_dir)
    browser.close()

if errors:
    print("console errors:", errors)
    sys.exit(1)
print("no console errors")
print("screenshots in", OUT)
