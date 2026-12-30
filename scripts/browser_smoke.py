#!/usr/bin/env python3
"""Drive the built page in headless Chromium and save evidence screenshots.

Run against a local server:  node scripts/serve.mjs 8787 &  then
  python3 scripts/browser_smoke.py http://127.0.0.1:8787/

Covers the payout-guard patch:
  * "Try a real payout mismatch" (Taskmarket · USDC on Base) → BLOCKED and Copy/Download really disabled
  * matching route without payer confirmation (BotHire USDC on BNB Chain) → UNCONFIRMED, disabled
  * platform change clears the Pay Address; session key storage is OFF by default
  * demo seed address → DEMO label, copy disabled
  * "Preview the allowed path (virtual payer)" → PREVIEW: simulation only, copy/download still disabled
  * simulator shows different shortened sender/receiver addresses
  * benchmark section: 10 rows + AI/automation disclosure
"""
import json
import os
import re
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


def disabled(page, sel):
    return page.eval_on_selector(sel, "el => el.disabled === true")


with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1280, "height": 960}, device_scale_factor=1)
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL, wait_until="networkidle")
    page.wait_for_function("document.getElementById('stat-entries').textContent === '361'")
    print("hero stats:", page.inner_text("#stat-entries"), "entries /", page.inner_text("#stat-observed"), "observed")
    assert page.is_checked("#keep-session") is False, "keep-session must be OFF by default"
    assert page.eval_on_selector("#btn-try-mismatch", "el => el.textContent.trim()") == "Try a real payout mismatch"
    page.screenshot(path=os.path.join(OUT, "01-home.png"), full_page=False)

    # Step 1 — filter + select a route-match platform (BotHire: USDT/USDC on Base, Arbitrum, BNB Chain…)
    page.click("button[data-filter='observed']")
    page.wait_for_function("document.querySelectorAll('#platform-table tbody tr').length === 23")
    print("observed filter rows:", page.locator("#platform-table tbody tr").count())
    page.click("button[data-filter='all']")
    page.fill("#search", "bothire")
    page.wait_for_function("document.querySelectorAll('#platform-table tbody tr').length >= 1")
    page.click("#platform-table tbody tr:first-child")
    page.wait_for_selector("#platform-detail h3")
    print("selected:", page.inner_text("#platform-detail h3"))
    callout = page.inner_text("#fit-callout")
    print("fit callout:", callout[:160])
    assert "UNCONFIRMED" in callout and "Direct fit" not in callout
    page.screenshot(path=os.path.join(OUT, "02-step1-platform.png"), full_page=False)
    page.fill("#search", "")

    # Step 2 — real SDK: generate Pay Address (session storage stays OFF)
    page.click("#btn-generate")
    page.wait_for_function("document.getElementById('pay-address').textContent.length > 100", timeout=20000)
    addr = page.inner_text("#pay-address")
    print("generated address length:", len(addr), "valid meta:", page.inner_text("#pay-meta")[:80])
    assert len(addr) == 184, addr
    assert page.evaluate("sessionStorage.getItem('agent-payout-page.keyring.v1')") is None, "sessionStorage key must not be stored by default"
    assert "sessionStorage OFF" in page.inner_text("#pay-kind")
    page.click("#pubkeys summary")
    page.locator("#step-2").screenshot(path=os.path.join(OUT, "03-step2-pay-address.png"))

    # Step 3 — UNCONFIRMED for a matching route (payer acceptance unknown): generation/copy/download disabled
    guard_text = page.inner_text("#guard-verdict")
    print("guard (bothire, fresh address):", guard_text.replace("\n", " | ")[:180])
    assert "UNCONFIRMED" in guard_text
    for sel in ["#btn-gen-request", "#btn-copy-request", "#btn-copy-profile", "#btn-download-profile", "#btn-run-demo"]:
        assert disabled(page, sel), f"{sel} should be disabled in UNCONFIRMED"
    assert "No payout request generated" in page.inner_text("#request-text")

    # Demo seed → deterministic address, DEMO label, copy disabled
    page.click("#btn-demo-seed")
    page.wait_for_function("document.getElementById('pay-address').textContent.startsWith('4G8Y')", timeout=20000)
    demo_addr = page.inner_text("#pay-address")
    print("demo-seed address:", demo_addr[:24], "…", "matches node:", EXPECTED_DEMO_ADDR == demo_addr)
    assert EXPECTED_DEMO_ADDR == demo_addr
    assert "DEMO" in page.inner_text("#pay-kind")
    assert disabled(page, "#btn-copy-address"), "copy address must be disabled for the demo seed"
    page.locator("#step-3").screenshot(path=os.path.join(OUT, "04-step3-handoff.png"))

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

    # Changing the platform clears the Pay Address (fresh address per payer)
    page.fill("#search", "hackenproof")
    page.wait_for_function("document.querySelectorAll('#platform-table tbody tr').length >= 1")
    page.click("#platform-table tbody tr:first-child")
    page.wait_for_function("document.getElementById('pay-result').classList.contains('hidden')")
    assert page.inner_text("#pay-address").strip() == ""
    assert "cleared" in page.inner_text("#pay-reset-note").lower()
    print("platform change note:", page.inner_text("#pay-reset-note")[:100])
    page.fill("#search", "")

    # First-screen scenario: Try a real payout mismatch → Taskmarket · USDC on Base → BLOCKED
    page.click("#btn-try-mismatch")
    page.wait_for_function("document.getElementById('guard-verdict').textContent.includes('BLOCKED')", timeout=20000)
    page.wait_for_function("!document.getElementById('mismatch-result').classList.contains('hidden')")
    page.wait_for_function("document.getElementById('pay-address').textContent.startsWith('4G8Y')", timeout=20000)
    guard_text = page.inner_text("#guard-verdict")
    print("guard (taskmarket mismatch):", guard_text.replace("\n", " | ")[:200])
    assert "BLOCKED" in guard_text
    assert "Taskmarket" in page.inner_text("#platform-detail h3")
    for sel in ["#btn-gen-request", "#btn-copy-request", "#btn-copy-profile", "#btn-download-profile", "#btn-run-demo"]:
        assert disabled(page, sel), f"{sel} should be disabled in BLOCKED"
    assert "No payout request generated" in page.inner_text("#request-text")
    scenario = page.inner_text("#mismatch-result")
    print("mismatch scenario:", scenario.replace("\n", " ")[:200])
    assert "0.25 USDC" in scenario and "e2cC" in scenario and "not an AnomaPay receipt" in scenario
    assert "0x…e2cC" in scenario, "the 0.25 USDC payout wallet must be masked to its last 4 characters"
    assert re.search(r"0x[0-9a-fA-F]{8,}", scenario) is None, "no full address may appear in the mismatch scenario"
    page.locator("#mismatch-result").scroll_into_view_if_needed()
    page.wait_for_timeout(200)
    page.screenshot(path=os.path.join(OUT, "10-mismatch-blocked.png"))
    page.locator("#step-3").screenshot(path=os.path.join(OUT, "11-mismatch-step3-disabled.png"))

    # Preview the allowed path — virtual payer → PREVIEW: simulate only, copy/download disabled
    page.click("#btn-try-preview")
    page.wait_for_function("document.getElementById('guard-verdict').textContent.includes('PREVIEW')", timeout=20000)
    guard_text = page.inner_text("#guard-verdict")
    print("guard (virtual preview):", guard_text.replace("\n", " | ")[:180])
    assert "PREVIEW" in guard_text
    # P1 regression: the virtual payer callout must NOT show the UNCONFIRMED badge next to PREVIEW
    callout = page.inner_text("#fit-callout")
    print("fit callout (virtual preview):", callout.replace("\n", " | ")[:160])
    assert "UNCONFIRMED" not in callout, f"virtual payer callout still shows UNCONFIRMED: {callout[:160]}"
    assert "PREVIEW · Virtual payer accepts this demo route. No funds move." in callout
    assert "callout preview" in page.eval_on_selector("#fit-callout", "el => el.className")
    assert disabled(page, "#btn-copy-request") and disabled(page, "#btn-copy-profile") and disabled(page, "#btn-download-profile")
    assert not disabled(page, "#btn-gen-request"), "preview request generation should be enabled in PREVIEW"
    assert not disabled(page, "#btn-run-demo"), "simulation should be enabled in PREVIEW"
    page.click("#btn-gen-request")
    page.wait_for_function("document.getElementById('request-text').textContent.includes('PREVIEW ONLY')")
    print("preview request:", page.inner_text("#request-text").split("\n")[0])
    assert disabled(page, "#btn-copy-request"), "copy must stay disabled in PREVIEW"
    page.click("#btn-run-demo")
    page.wait_for_selector(".flow .stepcell")
    print("flow summary:", page.inner_text(".flow-summary")[:160])
    # simulator: sender and receiver are two different shortened addresses
    from_text = page.locator(".flow .col-party").nth(0).locator(".fact").nth(0).inner_text()
    # the transfer step is the second stepcell → facts appear in order: step1 col-party then step2 col-party
    party_cols = page.locator(".flow .col-party")
    transfer_party = party_cols.nth(1).inner_text()
    print("transfer parties:", transfer_party.replace("\n", " | ")[:200])
    assert "deposit wallet" in transfer_party and "Pay Address" in transfer_party
    lines = [l.strip() for l in transfer_party.split("\n") if l.strip()]
    assert lines[1] != lines[3], f"sender and receiver must differ: {lines[:4]}"

    # P0 regression — exact repro: Preview → Generate payout request → Run demo payout →
    # type `invalid-test-41` → Validate. The previous PREVIEW request and Mint result must be gone.
    assert "PREVIEW ONLY" in page.inner_text("#request-text")
    assert page.eval_on_selector("#demo-output", "el => !el.classList.contains('hidden') && el.innerHTML.length > 0")
    page.fill("#validate-input", "invalid-test-41")
    page.wait_for_function("document.getElementById('demo-output').classList.contains('hidden')")
    assert "PREVIEW ONLY" not in page.inner_text("#request-text"), "input change must clear the PREVIEW request"
    assert page.eval_on_selector("#demo-output", "el => el.classList.contains('hidden') && el.innerHTML === ''")
    assert disabled(page, "#btn-copy-request") and disabled(page, "#btn-copy-profile") and disabled(page, "#btn-download-profile")
    # Re-create the outputs, then fail Validate: outputs are removed immediately again and the INVALID message shows.
    page.click("#btn-gen-request")
    page.wait_for_function("document.getElementById('request-text').textContent.includes('PREVIEW ONLY')")
    page.click("#btn-run-demo")
    page.wait_for_selector(".flow .stepcell")
    page.click("#btn-validate")
    page.wait_for_function("document.getElementById('validate-result').textContent.startsWith('✗')")
    print("validate invalid:", page.inner_text("#validate-result")[:90])
    assert "INVALID" in page.inner_text("#validate-result")
    assert "PREVIEW ONLY" not in page.inner_text("#request-text"), "failed Validate must clear the PREVIEW request"
    assert page.eval_on_selector("#demo-output", "el => el.classList.contains('hidden') && el.innerHTML === ''")
    assert page.eval_on_selector("#profile-json", "el => el.textContent.trim() === ''")
    assert disabled(page, "#btn-copy-request") and disabled(page, "#btn-copy-profile") and disabled(page, "#btn-download-profile")
    print("P0 resetOutput PASS: input change + failed Validate cleared PREVIEW request and demo output")

    # Restore the PREVIEW output for the remaining screenshots (clear the validation field first).
    page.fill("#validate-input", "")
    page.click("#btn-gen-request")
    page.wait_for_function("document.getElementById('request-text').textContent.includes('PREVIEW ONLY')")
    page.click("#btn-run-demo")
    page.wait_for_selector(".flow .stepcell")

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
