# Benchmark — 10 payout scenarios, before vs after

> **This is an AI/automation benchmark, not an external human experiment.**
> Every number in `data/benchmark-10-scenarios.json` is produced by one deterministic script
> (`scripts/benchmark-10-scenarios.mjs`) that runs the same 10 scenarios through two scripted
> workflows. No human participants were recruited, surveyed or timed. The wall-clock numbers
> are script execution times on one machine and are **not** human task-completion time.

Reproduce:

```bash
npm run benchmark          # rewrites data/benchmark-10-scenarios.json and site/data/benchmark-10-scenarios.json
npm run check              # includes benchmark integrity checks
npm test                   # includes tests/benchmark.test.mjs
```

Results are also rendered on the page (section **"10 payout scenarios — before vs after"**).

---

## 1. The two workflows

| | Baseline — public wallet (existing workflow) | MVP — Agent Payout Page (AnomaPay SDK) |
|---|---|---|
| Receive identity | One `0x` EVM address reused on every platform and sub-agent | A fresh AnomaPay **Pay Address** per platform / agent, generated in the browser with `@anomaorg/anoma-app-sdk` (`createUserKeyring*` → `encodePayAddress`) |
| Validation | `/^0x[0-9a-fA-F]{40}$/` — the format check typical payout forms and payout scripts run | `Anoma.isValidPayAddress()` — the SDK's real integrity (CRC) check, plus `decodePayAddress` |
| Payout guard | none | `site/payout-guard.mjs` — `assessPayout({ sameSupportedRoute, payerSupportsPayAddress, sdkValid })` → `BLOCKED` / `INVALID` / `UNCONFIRMED` / `PREVIEW`. Every MVP payout step runs through it; the benchmark's fictional payers are virtual preview payers (`USDC on BNB Smart Chain`, payer accepts a Pay Address), so a valid Pay Address yields `PREVIEW` (**simulation only** — request preview, not copied or sent) and a mutated address yields `INVALID` (generation/copy disabled) |
| Hand-off | Paste the address | Preview of the payout request message + machine-readable `anoma-payout-profile/1` JSON (Pay Address only) — only in `PREVIEW`, never copied or withdrawn |
| Proof | Share the block-explorer transaction link publicly | Parties-view payment statement (amount + payment reference); no public tx link |
| Visibility guidance | "The explorer shows From, To, Amount and Tx hash to anyone." | Step-4 public-observer / parties view from the published AnomaPay privacy model + its caveats (`docs/PRIVACY-MODEL.md`) |

Baseline assumptions (stated in the JSON under `arms.baseline.assumptions`):

- The baseline validator is a **format check on a lowercase address** (no EIP-55 checksum, no
  on-chain lookup). A checksum-aware wallet would catch some single-character errors, but
  lowercase addresses — the most common form pasted into payout forms — carry no checksum.
- The operator shares the explorer tx link as payout proof, and reuses the same wallet across
  platforms and sub-agents unless the scenario says otherwise.

MVP assumptions (in `arms.mvp.assumptions`):

- Pay Addresses come from the real SDK using **public demo seeds** (never real funds); a fresh
  keyring is used per platform or agent.
- The privacy model is the published AnomaPay privacy guarantees (accessed 2026-12-30), as
  encoded in the page's step-4 simulator: an internal (shielded → shielded) transfer hides
  amount, sender and receiver; shielding/unshielding addresses, the pool total, the fact that a
  shielded transfer occurred, service-side witness data and timing correlation stay visible —
  and the page's guidance discloses all of them.
- In **S10** the agent unshields to its EVM wallet to move the funds; that withdrawal is
  counted as **one exposure** because the model does not hide unshielding.
- **Re-measured 2026-12-31 after the payout-guard patch**: every MVP scenario now includes a
  payout-guard step (`assessPayout`). The three fictional benchmark payers (AgentPit Jingle
  Brawl, BountyX Weekly, ContestY Cup — USDC on BNB Smart Chain) are **virtual preview
  payers**: `sameSupportedRoute=true`, `payerSupportsPayAddress=true`, `sdkValid` is the real
  SDK check. Valid Pay Address → `PREVIEW` (simulation only; the request message is a
  clearly-labelled preview, not copied or sent); mutated Pay Address (S02) → `INVALID`
  (generation/copy disabled). A **real** WPA platform is `UNCONFIRMED` until the payer confirms
  it accepts an AnomaPay Pay Address, and an unsupported route such as Taskmarket's `USDC on
  Base` is `BLOCKED`. Per-scenario guard status is recorded in `guard_model.per_scenario`.

---

## 2. The 10 scenarios

| # | Scenario (KR) | What happens |
|---|---|---|
| S01 | 정상 주소 수령 — normal payout, valid address | 25.00 USDC on BNB Smart Chain to a valid receive address |
| S02 | 1글자 변조 주소 — 1-character mutated address | mid-string and last-character mutations, same length/alphabet |
| S03 | 잘못된 길이·포맷 — wrong length / format | truncated, extra character, free text, address wrapped in chat text |
| S04 | 공개 영수증 공유 실수 — public receipt shared by mistake | operator posts "proof of payout" in a public thread |
| S05 | 동일 지갑 다중 플랫폼 연결 — one wallet across three platforms | 25 + 40 + 15 USDC from three platforms |
| S06 | 지갑 확인·내역 링크 요청 — platform asks for wallet confirmation + payout-history link | support asks for address and past payouts |
| S07 | 공개·비공개·서비스 메타데이터 가시성 구분 — visibility classification | public observer vs parties vs proving/transaction service |
| S08 | 여러 에이전트·여러 플랫폼 동시 수령 — three sub-agents paid by three platforms | agents A, B, C must stay unlinked |
| S09 | 제3자 전달·검증 중 주소 변조 — counterparty forwards the address, mangled in transit | 1-character swap / change before treasury releases funds |
| S10 | 지급 후 증빙 요청·출금 — post-payout proof request, then unshield | sponsor asks for proof; agent unshields to move funds |

---

## 3. Metrics (exact definitions)

All four metrics are computed from the **actual artifacts the scripted workflow produces**
(generated request strings, addresses, guidance text, SDK return values) — not from a survey.

1. **Privacy exposure events** (`privacy_exposure_choices`)
   A workflow step whose artifact, shared outside the agent's own client (`platform`, `public`
   or `chain` channel), contains a **public-chain identifier** (`0x` address or tx hash) or —
   on a public/chain channel — the **payout amount**.
   The AnomaPay Pay Address is a shielded payout identity, not a public-chain identifier, so
   handing it over is not counted.
2. **Receive-address error detection** (`address_error_detection_rate`)
   Share of injected malformed receive addresses rejected **before any payout is sent**.
   8 injected errors per arm: 1-character change ×2, adjacent swap ×2, truncation ×2, extra
   character ×2, free text ×2, chat-wrapped text ×2. Valid-address controls are reported
   separately as **false positives** (4 valid addresses per arm).
3. **Visibility misunderstandings** (`visibility_misunderstandings`)
   A fact a public observer can objectively learn from the shared artifacts (or from the
   AnomaPay model in the MVP arm) that the workflow's **own guidance does not disclose**
   (`exposed && !disclosed`). Over-cautious warnings (disclosed but not exposed) are not
   counted. Checked facts: payout amount, payer identity, receiver identity, wallet / other
   income history, cross-platform linkability, shield/unshield address visibility, service
   witness metadata, pool total, transfer existence, timing correlation.
4. **Steps** (`steps`)
   Operator / automation actions executed in the scenario. In the re-measured MVP arm this
   includes the payout-guard step in every scenario: 13 `PREVIEW` guard steps (one in each
   single-payout scenario, three each in S05 and S08) + 1 `INVALID` guard step in S02 = 14.
5. **Script time** (`automation_time_ms`)
   Wall-clock time to execute the scripted workflow on one machine: median of 30 runs after 3
   warm-ups. It includes the real SDK (`isValidPayAddress`, WASM) calls in the MVP arm.
   **Automation basis only — not human task time.**

---

## 4. Recorded result (deterministic fields; times vary by machine)

**Re-measured 2026-12-31 08:13 KST** (after the payout-guard patch; `generated_at` in the JSON).

| Metric (10 scenarios, total) | Public wallet (baseline) | Agent Payout Page (AnomaPay SDK) |
|---|---:|---:|
| Privacy exposure events | **32** | **1** (the S10 unshield, as documented) |
| Receive-address errors caught | 4 / 8 (50%) | **8 / 8 (100%)** |
| Valid addresses falsely rejected | 0 / 4 | 0 / 4 |
| Visibility misunderstandings | 11 of 23 checks | **0 of 27 checks** |
| Steps (operator / automation actions) | 36 | **59** (was 45 before the guard: +14 guard steps) |
| Script time, median of 30 runs | ~0.01 ms | ~0.4 ms (SDK WASM validation) |

Per scenario (exposures · errors caught · misunderstandings · steps):

| # | Baseline | MVP | MVP guard |
|---|---|---|---|
| S01 | 3 · — · 1 · 3 | 0 · — · 0 · 5 | PREVIEW |
| S02 | 2 · 0/2 · — · 3 | 0 · 2/2 · — · 2 | INVALID |
| S03 | 2 · 4/4 · — · 3 | 0 · 4/4 · — · 4 | PREVIEW |
| S04 | 3 · — · 2 · 3 | 0 · — · 0 · 5 | PREVIEW |
| S05 | 6 · — · 2 · 6 | 0 · — · 0 · 12 | PREVIEW |
| S06 | 3 · — · 1 · 3 | 0 · — · 0 · 4 | PREVIEW |
| S07 | 2 · — · 2 · 3 | 0 · — · 0 · 5 | PREVIEW |
| S08 | 6 · — · 2 · 6 | 0 · — · 0 · 12 | PREVIEW |
| S09 | 2 · 0/2 · — · 3 | 0 · 2/2 · — · 4 | PREVIEW |
| S10 | 3 · — · 1 · 3 | 1 · — · 0 · 6 | PREVIEW |
| **Total** | **32 · 4/8 · 11 · 36** | **1 · 8/8 · 0 · 59** | 9 scenarios PREVIEW + S02 INVALID |

The exact recorded artefact — every step, address preview, visibility check and timing sample —
is in [`../data/benchmark-10-scenarios.json`](../data/benchmark-10-scenarios.json)
(a copy is served at `site/data/benchmark-10-scenarios.json`).

---

## 5. What the numbers do and do not say

- **Do**: they show, reproducibly, that the scripted public-wallet workflow exposes a
  public-chain identifier in 32 places across the 10 scenarios while the Agent Payout Page flow
  leaves one exposure (the documented unshield); that a format-only EVM check misses the four
  same-alphabet tampering errors the SDK's integrity check catches; and that the baseline
  guidance leaves 11 exposed facts undisclosed (mostly wallet-history and cross-platform
  linkability) while the page's step-4 guidance discloses every fact it is checked against.
- **Do not**: read the times as human task time, or the counts as user-study results. There
  was no human study. The baseline is a documented model of the common public-wallet workflow,
  and the MVP's visibility claims come from the AnomaPay documentation, not from an on-chain
  observation.
- **Honest costs of the MVP** are in the table too: it adds 23 steps across the 10 scenarios
  (generating and validating a fresh Pay Address, plus the 14 payout-guard steps added in the
  2026-12-31 re-measurement) and its scripted time is higher because the real SDK validates
  every address. It also does not hide shielding / unshielding (S10), the pool total,
  service-side witness data or timing correlation — all disclosed in the page.
