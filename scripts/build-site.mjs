#!/usr/bin/env node
// Bundles the Anoma App SDK for the browser and places its WASM next to it.
// 1. esbuild bundles src/sdk-entry.js -> site/vendor/anoma-sdk.browser.js
// 2. copies the SDK's index_bg.wasm -> site/vendor/assets/index_bg.wasm
// 3. rewrites the single `new URL("../../generated/.../index_bg.wasm", import.meta.url)`
//    in the bundle to `new URL("./assets/index_bg.wasm", import.meta.url)`
//    (esbuild 0.25 does not copy files referenced through new URL()).
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, statSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUTFILE = resolve(ROOT, "site/vendor/anoma-sdk.browser.js");
const WASM_SRC = resolve(ROOT, "node_modules/@anomaorg/arm-bindings/generated/web/wasm-bindgen/index_bg.wasm");
const WASM_DST = resolve(ROOT, "site/vendor/assets/index_bg.wasm");
const OLD_URL = "../../generated/web/wasm-bindgen/index_bg.wasm";
const NEW_URL = "./assets/index_bg.wasm";

mkdirSync(dirname(WASM_DST), { recursive: true });

if (!existsSync(WASM_SRC)) {
  console.error("WASM not found:", WASM_SRC);
  process.exit(1);
}

const result = await build({
  entryPoints: [resolve(ROOT, "src/sdk-entry.js")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  outfile: OUTFILE,
  minify: true,
  legalComments: "none",
  logLevel: "warning",
});

let code = readFileSync(OUTFILE, "utf8");
const hits = code.split(OLD_URL).length - 1;
if (hits !== 1) {
  console.error(`Expected exactly one WASM URL reference in the bundle, found ${hits}.`);
  process.exit(1);
}
code = code.replace(OLD_URL, NEW_URL);
writeFileSync(OUTFILE, code);
copyFileSync(WASM_SRC, WASM_DST);

const kb = (p) => (statSync(p).size / 1024).toFixed(1) + " KB";
console.log("site/vendor/anoma-sdk.browser.js", kb(OUTFILE), "warnings:", result.warnings.length);
console.log("site/vendor/assets/index_bg.wasm", kb(WASM_DST));
console.log("wasm URL rewritten:", OLD_URL, "->", NEW_URL);
