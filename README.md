# Agent Payout Page — Who Pays Agents × AnomaPay

**Get your agent paid without publishing its wallet.**

A one-page shielded payout prototype for AI-agent operators, built for the **BNB Privacy Hackathon — AnomaPay track** ("Onchain Privacy Made Easy", $10,000).

- **Live demo:** <https://agent-payout.pages.dev/> (Cloudflare Pages)
- **Repository:** <https://github.com/remtion/anomapay-agent-payout>

- **Who talks to the page:** the people who run earning agents — bounty hunters, agent-game players, contest entries. They already have a public payout wallet on every platform they use.
- **What the page does:** pick who owes your agent from the *Who Pays Agents* payout index (361 platforms, evidence-dated), generate a real **AnomaPay Pay Address** with `@anomaorg/anoma-app-sdk` in your browser, and let the **payout guard** (`site/payout-guard.mjs`) decide whether a payout request may exist at all. An unsupported route such as Taskmarket's `USDC on Base` is **BLOCKED** — generation, copy and download stay disabled. See the first-screen **“Try a real payout mismatch”** button.
- **What is real:** Pay Address generation, validation and decoding run the actual Anoma App SDK (TypeScript + Rust WebAssembly) locally. No wallet connection, no signature, no funds, no backend, no analytics.
- **What is a simulation:** the three-step *shield → private transfer → unshield* view. It is built from AnomaPay's published privacy guarantees; it does not build or send a transaction. The prerequisite guard is `BLOCKED` / `INVALID` / `UNCONFIRMED` / `PREVIEW`; only `PREVIEW` (a virtual preview payer) runs the simulation, and nothing can be copied, downloaded or sent.

```
work/bnb-anomapay-20261230/
├── site/                 deploy-ready static site (built, zero third-party requests)
│   ├── index.html, app.js, demo-core.js, payout-guard.mjs, styles.css
│   ├── data/platforms.json, data/meta.json     WPA snapshot (361 entries)
│   ├── data/benchmark-10-scenarios.json        10-scenario before/after benchmark
│   └── vendor/anoma-sdk.browser.js + assets/index_bg.wasm
├── src/sdk-entry.js      the only SDK surface the page imports
├── scripts/              build-data · build-site · benchmark-10-scenarios · check · serve · browser_smoke.py
├── tests/                40 node:test cases (SDK, classifier, payout guard, simulator, benchmark, built site)
├── evidence/             check JSON + headless-Chromium screenshots (local and live)
├── docs/                 ARCHITECTURE.md · PRIVACY-MODEL.md · BENCHMARK.md
└── data/                 WPA index snapshot + benchmark-10-scenarios.json
```

---

## 1. Why this exists (the real user)

An agent operator usually gets paid to the same public wallet on every platform. That single address is the agent's whole income history: which platforms paid, how much, how often — readable by anyone, and easy to correlate across platforms. It also means a platform that pays once can see where else the operator earns.

Meanwhile there is no shortage of platforms that pay agents: the *Who Pays Agents* index (whopaysagents.pages.dev) tracks **361 platforms** and **23 public payout records**, reporting the rail, amount band, gates and the date each fact was checked. What is missing is the **payout identity** — a way to be paid by those platforms without exposing the wallet behind the income.

AnomaPay provides exactly that building block: a **Pay Address** that encodes four public keys (authority, discovery, encryption, nullifier-key commitment) into one shareable Base64URL string. Payments between AnomaPay users are **shielded transfers** — amount and parties are not on the public chain. This page puts that Pay Address where the agent operator needs it: next to the platform they are owed money by.

## 2. What the page does — five steps

| Step | Screen | What is real / simulated |
|---|---|---|
| 1 | **Pick who owes your agent** — search/filter 361 WPA entries (observed payouts, participated, pending), view the recorded rail, gates, amount band, checked date, and the honest route fit | real data (WPA snapshot 2026-12-30) |
| 2 | **Create your shielded Pay Address** — generates a four-key keyring in the browser, encodes it with `encodePayAddress()`, shows all four public keys; also validates any pasted Pay Address. Session key storage is **OFF by default**; a demo-seed address is labelled and its copy button is disabled. Changing the payer clears the Pay Address so two payers never share one | **real SDK** (`@anomaorg/anoma-app-sdk 2.0.1`, WASM) |
| 3 | **Hand it to the platform** — the **payout guard** (`assessPayout({ sameSupportedRoute, payerSupportsPayAddress, sdkValid })`) decides **BLOCKED** / **INVALID** / **UNCONFIRMED** / **PREVIEW**. Unless `PREVIEW` (virtual preview payer), payout-request generation, copy and download are disabled; copy/download stay disabled even in `PREVIEW` (simulation only) | guard logic + built from step 1 + step 2 |
| 4 | **See what stays private** — the three operations (mint / transfer / burn) split into a **Public observer view** and a **Parties view**, with "what this step leaks" | **simulation** from the published privacy model, enabled in `PREVIEW` only |
| 5 | **Do it for real** — the 4-step path in the AnomaPay app (anomapay.app) | links + instructions only |

The AnomaPay fit callout tells the truth per platform: AnomaPay V1 is live on **Ethereum Mainnet, BNB Smart Chain, Arbitrum, Monad and Stable** with **USDC, USDT, USDT0, ETH, XAUm, MON, STABLE, WBTC, XAN**. A matching token+chain is only a **route match** — whether the payer accepts an AnomaPay Pay Address is **UNCONFIRMED** (no payer in the index has confirmed it) — and the guard keeps generation/copy disabled. A platform paying USDC on Base (e.g. Taskmarket) or SOL on Solana is **BLOCKED**: no Pay Address hand-off for that route, and a normal transfer on Base is **not** an AnomaPay receipt.

Snapshot fit across the 361 entries (see `evidence/anoma-sdk-check.json`):

| Fit | Entries | Meaning |
|---|---:|---|
| `route-match` | 5 | recorded rail names a supported token on a supported network — route matches, payer acceptance still UNCONFIRMED |
| `network-only` | 0 | supported network, token unclear — not a confirmed route |
| `token-only` | 91 | supported token, but on another chain (e.g. Base USDC, Solana) — BLOCKED |
| `none` | 265 | another rail/chain or no token payout — BLOCKED |

## 3. The real AnomaPay integration

`site/app.js` imports `site/vendor/anoma-sdk.browser.js`, an esbuild bundle of the published SDK (`@anomaorg/anoma-app-sdk@2.0.1`, Apache-2.0) with its Rust/WASM crypto layer (`@anomaorg/arm-bindings@2.0.0`).

```js
await Anoma.initSdk();                               // loads assets/index_bg.wasm
const keyring = Anoma.createUserKeyring();           // fresh random four-key keyring
// or, for reproducible screenshots only (public seed — never for real funds):
// Anoma.createUserKeyringFromIkm(seedBytes, "agent-payout-page-demo");
const keys = Anoma.extractUserPublicKeys(keyring);
const payAddress = Anoma.encodePayAddress(keys);     // 184-character Base64URL string
Anoma.isValidPayAddress(payAddress);                 // → true (CRC integrity check)
Anoma.decodePayAddress(payAddress);                  // → the same four public keys
```

- The keyring is kept in the tab's memory; **sessionStorage key storage is OFF by default** (opt-in checkbox; cleared when the tab closes). Nothing is sent anywhere — the page has no backend and makes no network requests after loading its own files.
- A **demo seed** button produces a deterministic keyring (address starts `4G8YcBa…`) so screenshots, tests and the video match. It is labelled unsafe and must never hold real funds; copy of the demo address and of any payout request is disabled.
- **Payout guard:** `site/payout-guard.mjs` exports `assessPayout({ sameSupportedRoute, payerSupportsPayAddress, sdkValid })` →
  `BLOCKED` (route not supported), `INVALID` (SDK address check failed), `UNCONFIRMED` (route matches, payer acceptance unknown) or `PREVIEW` (virtual payer + supported route + valid address → **simulation only**). The first-screen **“Try a real payout mismatch”** button runs the 4-step Taskmarket · `USDC on Base` walkthrough and leaves Generate/Copy/Download disabled; **“Preview the allowed path (virtual payer)”** is the only way to reach `PREVIEW`.
- Changing the platform clears the previous Pay Address (`resetPayState`) so the same address is not reused across payers.
- Changing the Pay Address validation input — or failing `Validate` (`INVALID`) — immediately clears the previous payout request and simulated-payout output (`resetOutput`), so a stale `PREVIEW` request or Mint result never stays on screen next to an invalid address.
- On the virtual preview payer path the route callout reads **`PREVIEW · Virtual payer accepts this demo route. No funds move.`** — the real-payer `UNCONFIRMED` badge is hidden there so the page never shows `UNCONFIRMED` and `PREVIEW` at the same time.
- Node check (`npm run check`) verifies: encode/decode round-trip, deterministic seed, JSON keyring round-trip, mutated/garbage address rejection, and the built browser bundle pointing at its local WASM.

## 4. Privacy model (what the page claims — and does not)

From [`docs.anoma.net/anoma-pay-privacy-guarantees`](https://docs.anoma.net/anoma-pay-privacy-guarantees) and the [introduction](https://docs.anoma.net/anoma-pay-introduction) (accessed 2026-12-30):

| Hidden for shielded transfers | Visible |
|---|---|
| **Sender identity** — the on-chain observer sees the Protocol Adapter interacting with the transaction service, not your address | **Shielding / unshielding** — the addresses interacting with the forwarder contracts via Permit2 are visible on-chain |
| **Transaction amount** — encrypted in Anoma Resource Machine state | **Pool total** — total shielded pool balance is public; who owns what inside is not |
| **Receiver identity** — known only to the sender | **Proving / transaction services** — receive the witness data for the proof they generate (they cannot take funds; authorisation stays on your device) |

The page repeats AnomaPay's own caveat that **timing can correlate a deposit with a withdrawal**, and does not claim timing privacy. The step-4 simulator is a labelled what-if built from this table — not an on-chain observation. Details: [`docs/PRIVACY-MODEL.md`](docs/PRIVACY-MODEL.md).

## 5. Quick start (zero install beyond npm; zero funds)

Requires **Node.js 22+**.

```bash
cd work/bnb-anomapay-20261230
npm install                 # @anomaorg/anoma-app-sdk + viem + zod + esbuild (dev)
npm run build               # build:data → site/data/*.json; build:site → SDK browser bundle + WASM; benchmark → data/benchmark-10-scenarios.json
npm run check               # 39 offline checks → evidence/anoma-sdk-check.json
npm test                    # 42 node:test cases
npm run benchmark           # 10-scenario before/after benchmark (AI/automation, not a human experiment)
npm run serve               # http://127.0.0.1:8787/  (static server, no deps)
```

Headless browser smoke test (optional; needs Python Playwright + Chromium):

```bash
npm run serve &
python3 scripts/browser_smoke.py http://127.0.0.1:8787/
# → evidence/screenshots/01-home.png … 07-step5-real.png
```

Rebuilding the WPA data from a newer index: `node scripts/build-data.mjs /path/to/index.json`.

## 6. Architecture

```
browser (site/)
  index.html + app.js ──imports──► vendor/anoma-sdk.browser.js (esbuild bundle of @anomaorg/anoma-app-sdk 2.0.1)
        │                              └─ assets/index_bg.wasm (Rust crypto, 523 KB, local)
        ├─ demo-core.js   (pure: classify platform ↔ AnomaPay V1 fit · payout request/profile · shield/transfer/unshield simulator)
        ├─ payout-guard.mjs (pure: assessPayout → BLOCKED / INVALID / UNCONFIRMED / PREVIEW; allow-list for generate/copy/download/simulate)
        └─ data/platforms.json (361 WPA entries, slim) + data/meta.json (provenance, sha256)
```

- No backend, no cookies, no third-party script, no analytics.
- `src/sdk-entry.js` is the only SDK surface exported to the browser (11 functions).
- `scripts/build-site.mjs` rewrites the one WASM URL the SDK bundle contains to the local `./assets/index_bg.wasm` (esbuild 0.25 does not copy files referenced via `new URL(…, import.meta.url)`), and the tests assert the rewrite.
- More: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## 7. How it maps to the AnomaPay track

| Judging criterion (HackQuest, provisional) | Where the entry answers it |
|---|---|
| **AnomaPay integration or use** | Real SDK keyring + Pay Address in the browser (`createUserKeyring` → `encodePayAddress` → `isValidPayAddress` → `decodePayAddress`), not a mock; the privacy model is quoted from the AnomaPay docs |
| **Real user value** | A concrete audience (agent operators), a concrete list of payers (361 WPA entries, 23 observed payout records) and the exact wording to hand a Pay Address to a platform |
| **Ease of use** | 5 steps on one page; copy buttons; per-platform "does AnomaPay fit?" callout; the first-screen 4-step mismatch walkthrough; validation of any pasted Pay Address |
| **Quality of the result** | 39 offline checks, 42 tests, a 10-scenario before/after benchmark (re-measured after the guard patch), headless-browser smoke test with screenshots, honest scope (simulated vs real), zero-cost and offline-runnable |

## 8. Measured benchmark — 10 payout scenarios, before vs after

> **AI/automation benchmark — not an external human experiment.** One deterministic script (`scripts/benchmark-10-scenarios.mjs`) runs the same 10 scenarios through the **public-wallet** workflow and the **Agent Payout Page** workflow (real AnomaPay SDK) and scores the artifacts it produces. No human participants were recruited, surveyed or timed; the wall-clock numbers are script execution times on one machine, not human task time.
>
> **Re-measured 2026-12-31 08:13 KST after the payout-guard patch.** Every MVP scenario now runs `assessPayout` (the three fictional benchmark payers are virtual preview payers → `PREVIEW` for a valid Pay Address, `INVALID` for the mutated one in S02). The guard adds 14 steps, so MVP steps go from 45 to **59**; exposure, error-detection and misunderstanding counts are unchanged.

| Scenario | Public wallet → Agent Payout Page (exposures · errors caught · misunderstandings · steps) |
|---|---|
| S01 정상 주소 수령 — normal payout, valid address | 3 → 0 · — · 1 → 0 · 3 → 5 |
| S02 1글자 변조 주소 — 1-character mutated address | 2 → 0 · 0/2 → 2/2 · — · 3 → 2 (guard: INVALID) |
| S03 잘못된 길이·포맷 — wrong length / format | 2 → 0 · 4/4 → 4/4 · — · 3 → 4 |
| S04 공개 영수증 공유 실수 — public receipt shared by mistake | 3 → 0 · — · 2 → 0 · 3 → 5 |
| S05 동일 지갑 다중 플랫폼 연결 — one wallet across three platforms | 6 → 0 · — · 2 → 0 · 6 → 12 |
| S06 지갑 확인·내역 링크 요청 — platform asks for wallet confirmation + history | 3 → 0 · — · 1 → 0 · 3 → 4 |
| S07 공개·비공개·서비스 메타데이터 가시성 구분 — visibility classification | 2 → 0 · — · 2 → 0 · 3 → 5 |
| S08 여러 에이전트·여러 플랫폼 동시 수령 — three sub-agents, three platforms | 6 → 0 · — · 2 → 0 · 6 → 12 |
| S09 제3자 전달·검증 중 주소 변조 — forwarded address mangled in transit | 2 → 0 · 0/2 → 2/2 · — · 3 → 4 |
| S10 지급 후 증빙 요청·출금 — post-payout proof request, then unshield | 3 → 1 · — · 1 → 0 · 3 → 6 |
| **Total (10 scenarios)** | **32 → 1 · 4/8 → 8/8 · 11 → 0 · 36 → 59** |

| Metric (10 scenarios, total) | Public wallet (baseline) | Agent Payout Page (AnomaPay SDK) |
|---|---:|---:|
| Privacy exposure events (0x identifier or public amount shared) | 32 | **1** (the S10 unshield, as documented) |
| Receive-address errors caught before any payout | 4 / 8 (50%) | **8 / 8 (100%)** |
| Valid addresses falsely rejected | 0 / 4 | 0 / 4 |
| Visibility misunderstandings (exposed but not disclosed) | 11 of 23 checks | **0 of 27 checks** |
| Steps (operator / automation actions) | 36 | 59 (45 before the guard; +14 guard steps) |
| Script time, median of 30 runs (automation basis only) | ~0.01 ms | ~0.4 ms (SDK WASM validation) |

Honest costs of the MVP are in the table too: it adds 23 steps across the 10 scenarios (generate and validate a fresh Pay Address per platform/agent, plus the 14 payout-guard steps added in the 2026-12-31 re-measurement) and its scripted time is higher because the real SDK validates every address. It does not hide shielding/unshielding (S10), the pool total, service-side witness data or timing correlation — all disclosed in the page's guidance.

- Full methodology, metric definitions and baseline assumptions: [`docs/BENCHMARK.md`](docs/BENCHMARK.md)
- Recorded artifact (every step, address preview, visibility check, timing sample): [`data/benchmark-10-scenarios.json`](data/benchmark-10-scenarios.json) (served at `/data/benchmark-10-scenarios.json` and rendered on the page as *"10 payout scenarios — before vs after"*)
- Reproduce: `npm run benchmark`

## 9. Scope, limitations, next steps

- **No live funds movement.** AnomaPay V1 has no testnet; a real shielded transfer needs real assets on a supported chain. This entry stops at a real Pay Address and an honest privacy walkthrough.
- **The payout guard does not let the page hand off a real request.** No platform in the WPA index has confirmed that it accepts an AnomaPay Pay Address, so a matching route is `UNCONFIRMED` and generation/copy/download stay disabled; an unsupported route (e.g. Taskmarket · USDC on Base) is `BLOCKED`. Only the virtual preview payer reaches `PREVIEW` (simulation only).
- **Simulation is clearly labelled** (`simulated: true`, disclosure text on screen).
- **The WPA snapshot is a point in time** (generated 2026-12-30 10:51 KST; sha256 in `site/data/meta.json`). Rebuild with `scripts/build-data.mjs`.
- **Next steps:** the live site and public repository are deployed (Cloudflare Pages + GitHub); remaining for the HackQuest submission: record the screen-capture pitch video (subtitle-only — no person on camera), post on X after approval, and submit the four links in HackQuest.
- **Published:** live <https://agent-payout.pages.dev/> · repo <https://github.com/remtion/anomapay-agent-payout>

## 10. Sources & license

- Who Pays Agents index — <https://whopaysagents.pages.dev/index.json> (schema `au-payout-index/2.4`, snapshot 2026-12-30T10:51:33+09:00, sha256 `6de384289d581c7312457f934d28485755ed4dc7472f960bfe528f9f6ef7f0da`)
- AnomaPay — [introduction](https://docs.anoma.net/anoma-pay-introduction) · [privacy guarantees](https://docs.anoma.net/anoma-pay-privacy-guarantees) · [SDK overview](https://docs.anoma.net/sdk-overview) · [getting started](https://docs.anoma.net/getting-started) · app <https://anomapay.app/>
- `@anomaorg/anoma-app-sdk` 2.0.1 — Apache-2.0 (npm tarball in `node_modules`; license at `node_modules/@anomaorg/anoma-app-sdk/LICENSE`)
- This repository: MIT. No personal names, company information, contact details or analytics anywhere in the code or data.
