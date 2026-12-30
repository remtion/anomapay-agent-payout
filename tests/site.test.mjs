import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const site = (f) => resolve(ROOT, "site", f);

test("built site files exist", () => {
  for (const f of ["index.html", "app.js", "demo-core.js", "styles.css", "data/platforms.json", "data/meta.json", "vendor/anoma-sdk.browser.js", "vendor/assets/index_bg.wasm"]) {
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
