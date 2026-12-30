# Live verification — 2026-12-31 (payout-guard patch)

- **Live URL:** <https://agent-payout.pages.dev/> (Cloudflare Pages project `agent-payout`, production)
- **Deployment ID:** `44689444-e43e-4e63-ba83-e2b159c71f00` · deployment URL <https://44689444.agent-payout.pages.dev> · production · 2026-12-30T23:15:21Z (2026-12-31 08:15 KST)
- **Commit deployed:** `b03a7f0` (site + docs + benchmark), followed by `dc0e627` (live screenshots only)
- **GitHub:** <https://github.com/remtion/anomapay-agent-payout> `main` @ `dc0e627`

## Verification (headless Chromium, `scripts/browser_smoke.py https://agent-payout.pages.dev/ evidence/screenshots-live`)

- Console errors: **0**
- Hero stats: 361 entries / 23 observed; `#keep-session` unchecked (session key storage OFF by default).
- BotHire (route match, USDC on BNB Smart Chain) → callout **UNCONFIRMED** (no "Direct fit"); fresh Pay Address 184 chars; `sessionStorage` key **null**; guard **UNCONFIRMED**; Generate/Copy/Copy JSON/Download/Run demo all `disabled`.
- Demo seed → address `4G8YcBa…` matches the Node check; DEMO label; Copy address `disabled`.
- Change platform → Pay Address cleared (`#pay-reset-note` "Payer changed — the previous Pay Address was cleared…").
- **Try a real payout mismatch** → Taskmarket · USDC on Base → guard **BLOCKED**; Generate/Copy/Copy JSON/Download/Run demo all `disabled`; scenario shows 0.25 USDC paid on Base to `0x…e2cC` (masked), "not an AnomaPay receipt".
- **Preview the allowed path (virtual payer)** → guard **PREVIEW**; Generate preview request enabled → request starts `[PREVIEW ONLY · virtual payer · DEMO address — do not send]`; Copy message/Copy JSON/Download stay `disabled`; Run demo payout enabled → 3-step simulation; sender `Platform treasury · deposit wallet 0x7A3c1b…F7E41b` ≠ receiver `Agent operator — Pay Address 4G8YcBanQx…vnnx5d`.
- Benchmark section: 10 rows, disclosure "AI/automation benchmark — not an external human experiment"; live JSON totals 32→1 exposures · 4/8→8/8 address errors · 11→0 misunderstandings · 36→59 steps; `guard_model.per_scenario` S01 PREVIEW … S02 INVALID.
- Live files: `/payout-guard.mjs` 200 (`application/javascript`), `/data/benchmark-10-scenarios.json` generated 2026-12-30T23:13:42Z.

## Screenshots (live)

- `evidence/screenshots-live/01-home.png` … `09-benchmark-table.png` (refreshed)
- `evidence/screenshots-live/10-mismatch-blocked.png` — **Try a real payout mismatch → BLOCKED** (hero 4-step panel + Taskmarket)
- `evidence/screenshots-live/11-mismatch-step3-disabled.png` — **Step 3, all request buttons disabled**

## Local checks

- `npm run check` → **37/37 passed** (`evidence/anoma-sdk-check.json`)
- `npm test` → **40/40 passed**
- `npm run benchmark` (re-measured 2026-12-31 08:13 KST) → `data/benchmark-10-scenarios.json` + `site/data/benchmark-10-scenarios.json`

---

# Second deployment — Astra 41 P0/P1 fixes (2026-12-31 08:39 KST)

- **Commit deployed:** `8a26fe5` — *Fix validation reset + virtual-payer PREVIEW callout (Astra 41 P0/P1)* · <https://github.com/remtion/anomapay-agent-payout/commit/8a26fe5>
- **Deployment ID:** `300c1ab8-c071-4002-a92d-f1bfa6c5d094` · deployment URL <https://300c1ab8.agent-payout.pages.dev> · production · **<https://agent-payout.pages.dev/>**
- **Fix P0** — `resetOutput()` clears the previous payout request + profile + simulation (`#demo-output`) whenever the Pay Address validation input changes (`input` event) or `Validate` fails (`INVALID`).
- **Fix P1** — on the virtual preview payer path the fit callout reads **`PREVIEW · Virtual payer accepts this demo route. No funds move.`** (class `callout preview`); the `UNCONFIRMED` badge is not rendered there.
- **Live smoke** (`scripts/browser_smoke.py https://agent-payout.pages.dev/ evidence/screenshots-live`) — **all assertions PASS, console errors 0**:
  - Repro order exactly: `Preview the allowed path` → `Generate payout request` → `Run demo payout` → type `invalid-test-41` → `Validate` → request text no longer contains `PREVIEW ONLY`, `#demo-output` hidden and empty, Copy message / Copy JSON / Download disabled.
  - `fit-callout` for the virtual payer: **no `UNCONFIRMED`**, shows `PREVIEW · Virtual payer accepts this demo route. No funds move.` (class `callout preview`).
  - Earlier guard checks still PASS: Taskmarket · USDC on Base → BLOCKED (buttons disabled); BotHire → UNCONFIRMED; demo seed → 4G8YcBa…; platform change clears Pay Address; sessionStorage OFF.
- **Screenshots:** `evidence/screenshots-live/12-preview-virtual-payer-callout.png` (PREVIEW callout, no UNCONFIRMED), `13-invalid-cleared-output.png` (after invalid Validate), `14-after-invalid-step3.png` (request cleared, buttons disabled).
- **Local checks after the patch:** `npm run check` → **39/39 passed** · `npm test` → **42/42 passed**.
