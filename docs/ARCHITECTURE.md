# Architecture

```
┌──────────────────────────── browser (site/, static files only) ────────────────────────────┐
│                                                                                             │
│  index.html ── styles.css                                                                   │
│      │                                                                                      │
│      └─ app.js  (state, DOM, clipboard, sessionStorage)                                    │
│           │                                                                                 │
│           ├── demo-core.js ── pure logic shared with Node tests                            │
│           │      · classifyPlatform(entry)      WPA entry ↔ AnomaPay V1 networks/tokens     │
│           │      · buildPayoutRequest/Profile   the message + JSON handed to a platform    │
│           │      · simulateShieldedPayout()     public vs parties view for 3 operations     │
│           │      · filterPlatforms()            search + chips                              │
│           │                                                                                 │
│           ├── vendor/anoma-sdk.browser.js ── esbuild bundle of @anomaorg/anoma-app-sdk 2.0.1│
│           │      └─ vendor/assets/index_bg.wasm   (Rust crypto, 523 KB, loaded via initSdk) │
│           │                                                                                 │
│           └── data/platforms.json (361 slim WPA entries) + data/meta.json (provenance)     │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
          ▲ builds from
scripts/build-data.mjs   ← data/wpa-index-snapshot-2026-12-30.json (WPA index.json, sha256 recorded)
scripts/build-site.mjs   ← src/sdk-entry.js + node_modules/@anomaorg/anoma-app-sdk + arm-bindings wasm
scripts/benchmark-10-scenarios.mjs → data/benchmark-10-scenarios.json + site/data/benchmark-10-scenarios.json
```

## Data flow

1. **Build time** — `build-data.mjs` slims the WPA index (`au-payout-index/2.4`, 361 entries) to the fields the page shows and stores the source sha256 in `meta.json`. `build-site.mjs` bundles the SDK for browsers, copies the WASM asset next to it and fixes the SDK's WASM URL.
2. **Load time** — `app.js` fetches its own `data/*.json`, renders the list, and warms up the SDK (`initSdk()` → loads `assets/index_bg.wasm`).
3. **Step 1** — `filterPlatforms()` filters/sorts the snapshot; selecting a row runs `classifyPlatform()` to state whether AnomaPay V1 fits the recorded payout rail.
4. **Step 2** — `createUserKeyring()` (random) or `createUserKeyringFromIkm()` (public demo seed) → `extractUserPublicKeys()` → `encodePayAddress()` → `isValidPayAddress()`. The keyring JSON can go to `sessionStorage`; nothing else leaves the tab. A pasted address is checked with `isValidPayAddress()` and decoded with `decodePayAddress()`.
5. **Step 3** — `buildPayoutRequest()` and `buildPayoutProfile()` combine the selected platform with the Pay Address. `anoma-payout-profile/1` is a plain JSON document an operator can keep beside their payout settings.
6. **Step 4** — `simulateShieldedPayout()` produces, for each of mint / transfer / burn, a list of public facts (with `visible`/`hidden`) and a list of party facts, plus a one-line "what this step leaks". The demo ids are deterministic (`demo-<fnv1a>`), so repeated runs are identical.
7. **Benchmark section** — `app.js` also fetches `data/benchmark-10-scenarios.json` (written by `scripts/benchmark-10-scenarios.mjs`, an AI/automation benchmark — not an external human experiment) and renders totals plus the 10 scenario rows. See [`BENCHMARK.md`](BENCHMARK.md).

## Why these choices

- **Vanilla ES modules, no framework.** The page is a single purpose tool; the dependency surface stays at the SDK itself. Judges can read every line.
- **The SDK is bundled, not loaded from a CDN.** No third-party request at runtime; the exact package version is pinned in `package-lock.json`.
- **`src/sdk-entry.js` re-exports only 11 SDK functions.** The browser bundle contains no transfer/facilitator code paths that could spend funds.
- **The WASM URL rewrite is asserted.** `esbuild 0.25` leaves `new URL(…, import.meta.url)` strings untouched, so the build script replaces exactly one reference (`../../generated/web/wasm-bindgen/index_bg.wasm` → `./assets/index_bg.wasm`) and fails if the count is not 1. Tests check the built bundle.
- **WPA data is slimmed, not paraphrased.** Values are copied verbatim from the index; `meta.json` carries the snapshot time and sha256.

## Threat notes

- A static site cannot keep a secret. The keyring lives in the tab (memory + optional sessionStorage). A user who wants a long-lived wallet should use the official AnomaPay app; this prototype exists to generate a Pay Address, validate one, and explain the flow.
- Data fetched from disk is treated as data: every dynamic string inserted into the DOM goes through `esc()`.
- `site/` sends no request after load; tests assert there is no `XMLHttpRequest`/`WebSocket`/`sendBeacon` in `app.js` and no third-party script tag in `index.html`.
