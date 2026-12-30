import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const site = (f) => resolve(ROOT, "site", f);

test("built site files exist", () => {
  for (const f of ["index.html", "app.js", "demo-core.js", "payout-guard.mjs", "styles.css", "data/platforms.json", "data/meta.json", "vendor/anoma-sdk.browser.js", "vendor/assets/index_bg.wasm"]) {
    assert.ok(existsSync(site(f)), `missing site/${f}`);
    assert.ok(statSync(site(f)).size > 0, `empty site/${f}`);
  }
});

test("browser SDK bundle references the local wasm asset only", () => {
  const bundle = readFileSync(site("vendor/anoma-sdk.browser.js"), "utf8");
  assert.ok(bundle.includes("./assets/index_bg.wasm"));
  assert.ok(!bundle.includes("../../generated/web/wasm-bindgen/index_bg.wasm"));
  assert.ok(bundle.includes("createUserKeyring"));
  assert.ok(bundle.includes("encodePayAddress"));
  assert.ok(bundle.includes("isValidPayAddress"));
});

test("the page has the five steps and no external script", () => {
  const html = readFileSync(site("index.html"), "utf8");
  for (const id of ["step-1", "step-2", "step-3", "step-4", "step-5"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('src="./app.js"'));
  assert.ok(!/<script[^>]+src="https?:/.test(html));
  // No third-party trackers or analytics
  assert.ok(!/google-analytics|googletagmanager|plausible\.io|posthog/i.test(html));
});

test("the app never posts the keyring to a server", () => {
  const app = readFileSync(site("app.js"), "utf8");
  assert.ok(!/fetch\([^)]*keyring/i.test(app));
  assert.ok(!/XMLHttpRequest|WebSocket|sendBeacon/.test(app));
});

test("the payout guard is wired into the page and the first screen has the mismatch scenario", () => {
  const html = readFileSync(site("index.html"), "utf8");
  const app = readFileSync(site("app.js"), "utf8");
  assert.ok(html.includes('id="btn-try-mismatch"'));
  assert.ok(html.includes("Try a real payout mismatch"));
  assert.ok(html.includes('id="mismatch-result"'));
  assert.ok(app.includes('from "./payout-guard.mjs"'));
  assert.ok(app.includes("assessPayout("));
  assert.ok(app.includes("guard.status"));
  assert.ok(app.includes("btn-try-mismatch"));
});

test("session key storage is OFF by default and demo addresses disable copy", () => {
  const html = readFileSync(site("index.html"), "utf8");
  const app = readFileSync(site("app.js"), "utf8");
  const m = html.match(/<input[^>]*id="keep-session"[^>]*>/);
  assert.ok(m, "keep-session checkbox present");
  assert.ok(!/\schecked(\s|>|=)/.test(m[0]), "keep-session must not be checked by default");
  assert.ok(/state\.addressKind === "demo"/.test(app));
  assert.ok(/btn-copy-address[^\n]*disabled = state\.addressKind === "demo"/.test(app) || /disabled = state\.addressKind === "demo"/.test(app));
});

test("a changed or INVALID validation input clears the previous request and simulation output", () => {
  const app = readFileSync(site("app.js"), "utf8");
  assert.ok(/function resetOutput\(/.test(app), "resetOutput() must exist");
  const fn = app.slice(app.indexOf("function resetOutput("));
  assert.ok(fn.includes("state.requestGenerated = false"));
  assert.ok(fn.includes("state.demo = null"));
  assert.ok(fn.includes("demo-output"));
  assert.ok(fn.includes("request-text"));
  assert.ok(fn.includes("profile-json"));
  // Validate failure → resetOutput before the INVALID message
  const validate = app.slice(app.indexOf("function validateInput("), app.indexOf("function copyText("));
  const invalidBranch = validate.slice(validate.indexOf("if (!ok)"));
  assert.ok(invalidBranch.indexOf("resetOutput()") > -1);
  assert.ok(validate.includes("resetOutput();"));
  // the validation input's change handler also resets immediately
  assert.ok(app.includes('"validate-input").addEventListener("input"'));
  assert.ok(app.slice(app.indexOf('"validate-input").addEventListener("input"')).includes("resetOutput();"));
});

test("virtual preview payer shows PREVIEW only — never the UNCONFIRMED badge beside it", () => {
  const app = readFileSync(site("app.js"), "utf8");
  assert.ok(app.includes("PREVIEW · Virtual payer accepts this demo route. No funds move."));
  const detail = app.slice(app.indexOf("function renderPlatformDetail("), app.indexOf("/* ---------------- the payout guard"));
  assert.ok(detail.includes("e.virtual === true"), "virtual payer must branch before the UNCONFIRMED label");
  assert.ok(detail.indexOf("e.virtual === true") < detail.indexOf("payer acceptance UNCONFIRMED"));
});

test("step-3 request buttons start disabled and the page never claims a 'direct fit'", () => {
  const html = readFileSync(site("index.html"), "utf8");
  const demo = readFileSync(site("demo-core.js"), "utf8");
  const app = readFileSync(site("app.js"), "utf8");
  for (const id of ["btn-gen-request", "btn-copy-request", "btn-copy-profile", "btn-download-profile", "btn-run-demo"]) {
    const m = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`));
    assert.ok(m, `${id} present`);
    assert.ok(/\sdisabled(\s|>)/.test(m[0]), `${id} should start disabled`);
  }
  assert.ok(html.includes('id="guard-verdict"'));
  assert.ok(!/Direct fit/i.test(html));
  assert.ok(!/Direct fit/i.test(app));
  assert.ok(!/fit: "direct"/.test(demo));
});
