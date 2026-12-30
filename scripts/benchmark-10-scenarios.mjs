#!/usr/bin/env node
// benchmark-10-scenarios.mjs — AI/automation benchmark (NOT an external human experiment).
//
// Runs the same 10 agent-payout scenarios through two scripted workflows:
//   baseline  Public wallet: paste a 0x EVM address, settle on-chain, share the explorer receipt.
//   mvp       Agent Payout Page: an AnomaPay Pay Address generated and validated with the real
//             @anomaorg/anoma-app-sdk, plus the page's payout request / profile / privacy model.
//
// Metrics per scenario and per workflow:
//   privacy_exposure_choices   steps whose shared artifact carries a public-chain identifier
//                               (0x address / tx hash) or the payout amount in a public channel
//   address_error_detection     injected malformed receive addresses caught before any payout
//   visibility_misunderstandings facts a public observer can learn from the shared artifacts
//                               that the workflow's own guidance does not disclose
//   steps                       operator/automation actions
//   time_ms                     wall-clock script time (median of ITERATIONS runs) — automation only
//
// Writes data/benchmark-10-scenarios.json and site/data/benchmark-10-scenarios.json.
// Methodology: docs/BENCHMARK.md

import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as Anoma from "@anomaorg/anoma-app-sdk";
import { ANOMAPAY, buildPayoutRequest, buildPayoutProfile, simulateShieldedPayout, shorten } from "../site/demo-core.js";
import { assessPayout } from "../site/payout-guard.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ITERATIONS = 30;
const WARMUP = 3;

/* ------------------------------------------------------------------ */
/* Deterministic demo entities (public seeds only — never real funds)  */
/* ------------------------------------------------------------------ */

const sha256 = (s) => createHash("sha256").update(String(s)).digest("hex");
const demoWallet = (label) => "0x" + sha256("agent-payout-benchmark-demo-wallet:" + label).slice(0, 40);
const demoTx = (label) => "0x" + sha256("agent-payout-benchmark-demo-tx:" + label);

const DEMO_SEED = "agent-payout-page-public-demo-seed-2026-12-30";
const payAddressFromSeed = (seed) =>
  Anoma.encodePayAddress(Anoma.extractUserPublicKeys(Anoma.createUserKeyringFromIkm(new TextEncoder().encode(seed), "agent-payout-page-demo")));

const PAY = {
  main: payAddressFromSeed(DEMO_SEED),
  platform2: payAddressFromSeed(DEMO_SEED + "#platform-2"),
  platform3: payAddressFromSeed(DEMO_SEED + "#platform-3"),
  agentB: payAddressFromSeed(DEMO_SEED + "#agent-b"),
  agentC: payAddressFromSeed(DEMO_SEED + "#agent-c"),
};

// Platform / payout table used across scenarios.
const PLATFORMS = [
  { id: "agentpit", name: "AgentPit Jingle Brawl", token: "USDC", amount: "25.00", network: "BNB Smart Chain", networkId: "bsc" },
  { id: "bountyx", name: "BountyX Weekly", token: "USDC", amount: "40.00", network: "BNB Smart Chain", networkId: "bsc" },
  { id: "contesty", name: "ContestY Cup", token: "USDC", amount: "15.00", network: "BNB Smart Chain", networkId: "bsc" },
];
const P1 = PLATFORMS[0];

/* ------------------------------------------------------------------ */
/* Validators                                                          */
/* ------------------------------------------------------------------ */

// Baseline: the format check typical payout forms and payout scripts run —
// 0x + 40 hex characters. No EIP-55 checksum, no on-chain lookup.
const baselineValidate = (s) => /^0x[0-9a-fA-F]{40}$/.test(String(s ?? "").trim());

// MVP: the real Anoma App SDK integrity check (CRC over the four public keys).
const mvpValidate = (s) => {
  try {
    return Anoma.isValidPayAddress(String(s ?? "").trim());
  } catch {
    return false;
  }
};

/* ------------------------------------------------------------------ */
/* Payout guard (site/payout-guard.mjs) — re-measured with the patch.   */
/* The benchmark's three fictional payers are virtual preview payers:   */
/* supported route (USDC on BNB Smart Chain) + payer that "accepts" a   */
/* Pay Address, so a valid Pay Address reaches PREVIEW (simulation only) */
/* and a mutated one reaches INVALID (generation/copy disabled).         */
/* ------------------------------------------------------------------ */
const previewGuard = () => assessPayout({ sameSupportedRoute: true, payerSupportsPayAddress: true, sdkValid: true });
const invalidGuard = () => assessPayout({ sameSupportedRoute: true, payerSupportsPayAddress: true, sdkValid: false });
const guardPreviewStep = () =>
  step(
    "Run the payout guard: assessPayout({ sameSupportedRoute: true, payerSupportsPayAddress: true, sdkValid: true }) → PREVIEW (virtual payer, simulation only)",
    "private",
    "PREVIEW — virtual payer, simulation only — not a real payout · copy/download disabled"
  );
const guardInvalidStep = () =>
  step(
    "Run the payout guard on the mutated address: assessPayout({ …, sdkValid: false }) → INVALID",
    "private",
    "INVALID — the Pay Address failed isValidPayAddress() · generation/copy disabled"
  );

/* ------------------------------------------------------------------ */
/* Address error injection (deterministic mutations)                   */
/* ------------------------------------------------------------------ */

const EVM_ALPHABET = "0123456789abcdef";
const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function mutateAt(addr, pos, alphabet) {
  const cur = addr[pos];
  const idx = alphabet.indexOf(cur);
  let repl = idx >= 0 ? alphabet[(idx + 1) % alphabet.length] : alphabet[0];
  if (repl === cur) repl = alphabet[1];
  return addr.slice(0, pos) + repl + addr.slice(pos + 1);
}
function swapAt(addr, pos) {
  return addr.slice(0, pos) + addr[pos + 1] + addr[pos] + addr.slice(pos + 2);
}

// kind -> {input, expectedValid, note}
function evmAddressTests(w) {
  return {
    valid_control: { input: w, expectedValid: true, note: "well-formed lowercase EVM address" },
    single_char_mid: { input: mutateAt(w, 20, EVM_ALPHABET), expectedValid: false, note: "1 hex character changed in the middle — still 0x + 40 hex" },
    single_char_last: { input: mutateAt(w, w.length - 1, EVM_ALPHABET), expectedValid: false, note: "1 hex character changed at the end — still 0x + 40 hex" },
    swap_adjacent: { input: swapAt(w, 20), expectedValid: false, note: "two adjacent hex characters swapped — still 0x + 40 hex" },
    truncated: { input: w.slice(0, -1), expectedValid: false, note: "one character dropped (41 chars)" },
    extra_char: { input: w + "a", expectedValid: false, note: "one extra character appended (43 chars)" },
    garbage: { input: "my-wallet-address", expectedValid: false, note: "free text pasted instead of an address" },
    chat_wrapped: { input: "address: " + w, expectedValid: false, note: "address pasted inside chat text" },
  };
}
function payAddressTests(p) {
  return {
    valid_control: { input: p, expectedValid: true, note: "well-formed 184-character Pay Address" },
    single_char_mid: { input: mutateAt(p, 60, B64_ALPHABET), expectedValid: false, note: "1 base64url character changed in the middle — same length" },
    single_char_last: { input: mutateAt(p, p.length - 1, B64_ALPHABET), expectedValid: false, note: "1 base64url character changed at the end — same length" },
    swap_adjacent: { input: swapAt(p, 90), expectedValid: false, note: "two adjacent base64url characters swapped — same length" },
    truncated: { input: p.slice(0, -1), expectedValid: false, note: "one character dropped (183 chars)" },
    extra_char: { input: p + "A", expectedValid: false, note: "one extra character appended (185 chars)" },
    garbage: { input: "my-wallet-address", expectedValid: false, note: "free text pasted instead of a Pay Address" },
    chat_wrapped: { input: "address: " + p, expectedValid: false, note: "address pasted inside chat text" },
  };
}

/* ------------------------------------------------------------------ */
/* Artifact scan: privacy exposure + visibility checks                 */
/* ------------------------------------------------------------------ */

const EVM_ID_RE = /0x[0-9a-fA-F]{40,64}/;
const TXHASH_RE = /0x[0-9a-fA-F]{64}/;
const AMOUNT_RE = /\b\d+\.\d{2}\s*(?:USDC|USDT|USDT0|ETH)\b/;
const isPublic = (c) => c === "public" || c === "chain";
const isExternal = (c) => c === "public" || c === "chain" || c === "platform";

const step = (action, channel, content) => ({ action, channel, content });

function stepIsExposure(s) {
  if (s.channel === "private") return false;
  if (EVM_ID_RE.test(s.content)) return true; // public-chain identifier shared outside the agent's own client
  if (isPublic(s.channel) && AMOUNT_RE.test(s.content)) return true; // payout amount visible publicly
  return false;
}

/* Guidance the workflow shows the operator about visibility.             */
const BASELINE_GUIDANCE =
  "Public-wallet workflow: paste your 0x EVM address where the platform asks, then share the block-explorer transaction link as proof of payout. The explorer shows From, To, Amount and Tx hash to anyone.";

function mvpGuidance(model) {
  const transfer = model.steps.find((s) => s.kind === "transfer");
  const pub = transfer.publicView.map((f) => `${f.label}: ${f.sees}`).join("; ");
  return [
    "Agent Payout Page: the Pay Address is a shielded payout identity (four public keys). Share it instead of your EVM wallet — no public wallet, no link to your other income. Use a fresh Pay Address for each platform or agent so cross-platform linking is not possible.",
    "Payout guard (assessPayout): this benchmark payer is a virtual preview payer → PREVIEW (simulation only; copy/download disabled; not a real payout). A real WPA platform is UNCONFIRMED until the payer confirms it accepts an AnomaPay Pay Address; an unsupported route such as USDC on Base is BLOCKED.",
    `Step 4 public observer view — ${pub}. ${transfer.leaks}`,
    ...ANOMAPAY.caveats,
    model.disclosure,
  ].join(" ");
}

/* Visibility checks. Each returns { exposed, disclosed } or null (n/a).   */
/* exposed   = a public observer can objectively learn the fact from the  */
/*             artifacts this workflow shared (steps / AnomaPay model).   */
/* disclosed = the workflow's own guidance tells the operator so.         */
/* A misunderstanding = exposed && !disclosed.                            */
const VISIBILITY = {
  payout_amount_public: (run) => {
    if (run.arm === "baseline") {
      return {
        exposed: run.steps.some((s) => isPublic(s.channel) && AMOUNT_RE.test(s.content)),
        disclosed: /amount/i.test(run.guidance),
      };
    }
    const t = run.model.steps.find((s) => s.kind === "transfer");
    const amount = t.publicView.find((f) => /amount/i.test(f.label));
    return { exposed: amount.sees === "visible", disclosed: /Amount: hidden/i.test(run.guidance) };
  },
  payer_identity_public: (run) => {
    if (run.arm === "baseline") {
      return {
        exposed: run.steps.some((s) => isPublic(s.channel) && /\bfrom\s/i.test(s.content)),
        disclosed: /\bFrom\b/i.test(run.guidance),
      };
    }
    const t = run.model.steps.find((s) => s.kind === "transfer");
    const f = t.publicView.find((x) => /sender/i.test(x.label));
    return { exposed: f.sees === "visible", disclosed: /Sender identity: hidden/i.test(run.guidance) };
  },
  receiver_identity_public: (run) => {
    if (run.arm === "baseline") {
      return {
        exposed: run.steps.some((s) => isPublic(s.channel) && /\bto 0x/i.test(s.content)),
        disclosed: /\bTo\b/i.test(run.guidance),
      };
    }
    const t = run.model.steps.find((s) => s.kind === "transfer");
    const f = t.publicView.find((x) => /receiver/i.test(x.label));
    return { exposed: f.sees === "visible", disclosed: /Receiver identity: hidden/i.test(run.guidance) };
  },
  income_history_visible: (run) => {
    const exposed = run.steps.some((s) => isExternal(s.channel) && EVM_ID_RE.test(s.content));
    const disclosed =
      /no link to your other income|income history is not linkable/i.test(run.guidance) ||
      (exposed && /shielding \/ unshielding is visible on-chain/i.test(run.guidance));
    return { exposed, disclosed };
  },
  cross_platform_linkable: (run) => ({
    exposed: run.flags.crossPlatformLinked === true,
    disclosed: /cross-platform linking is not possible|fresh Pay Address for each platform/i.test(run.guidance),
  }),
  deposit_withdraw_address_visible: (run) => {
    if (run.arm === "baseline") return null; // no shielded pool leg in the public-wallet flow
    const shield = run.model.steps.find((s) => s.kind === "shield");
    const unshield = run.model.steps.find((s) => s.kind === "unshield");
    const exposed =
      shield.publicView.some((f) => /^from$/i.test(f.label) && f.sees === "visible") ||
      unshield.publicView.some((f) => /^to$/i.test(f.label) && f.sees === "visible");
    return { exposed, disclosed: /Shielding \/ unshielding is visible on-chain/i.test(run.guidance) };
  },
  service_metadata_visible: (run) => {
    if (run.arm === "baseline") return null; // no proving / transaction service in the baseline flow
    const exposed = ANOMAPAY.caveats.some((c) => /witness data/i.test(c));
    return { exposed, disclosed: /witness data/i.test(run.guidance) };
  },
  pool_total_public: (run) => {
    if (run.arm === "baseline") return null;
    const shield = run.model.steps.find((s) => s.kind === "shield");
    const exposed = shield.publicView.some((f) => /pool total/i.test(f.label) && f.sees === "visible");
    return { exposed, disclosed: /pool'?s? total balance is public/i.test(run.guidance) || /Shielded pool total/i.test(run.guidance) };
  },
  transfer_existence_visible: (run) => {
    if (run.arm === "baseline") {
      return {
        exposed: run.steps.some((s) => isPublic(s.channel) && TXHASH_RE.test(s.content)),
        disclosed: /tx hash/i.test(run.guidance),
      };
    }
    const t = run.model.steps.find((s) => s.kind === "transfer");
    const exposed = t.publicView.some((f) => /transaction/i.test(f.label) && f.sees === "visible");
    return { exposed, disclosed: /shielded transfer/i.test(run.guidance) };
  },
  timing_correlation_visible: (run) => {
    if (run.arm === "baseline") return null;
    const exposed = ANOMAPAY.caveats.some((c) => /timing can correlate/i.test(c));
    return { exposed, disclosed: /Timing can correlate/i.test(run.guidance) };
  },
};

/* ------------------------------------------------------------------ */
/* Baseline helpers                                                    */
/* ------------------------------------------------------------------ */

function baselineSettle(w, i, amount, tx) {
  const p = PLATFORMS[i % PLATFORMS.length];
  return step(
    `Platform settles on-chain (${p.name})`,
    "chain",
    `tx ${tx} · from ${p.name} treasury · to ${w} · ${amount} ${p.token}`
  );
}

/* ------------------------------------------------------------------ */
/* The 10 scenarios                                                    */
/* ------------------------------------------------------------------ */

const scenarios = [
  {
    id: "S01",
    title: "Normal payout — valid receive address",
    title_ko: "정상 주소 수령",
    situation: "AgentPit Jingle Brawl pays 25.00 USDC on BNB Smart Chain. The operator supplies a receive address and receives the payout.",
    run: {
      baseline: (c) => ({
        steps: [
          step("Paste the public wallet address into the platform payout form", "platform", c.w),
          baselineSettle(c.w, 0, P1.amount, c.tx[0]),
          step("Share the explorer link as proof of payout", "public", `https://bscscan.example/tx/${c.tx[0]} — ${P1.amount} ${P1.token} to ${c.w}`),
        ],
        guidance: BASELINE_GUIDANCE,
        flags: { crossPlatformLinked: true },
        addressChecks: [{ kind: "valid_control", ...runCheck(baselineValidate, evmAddressTests(c.w).valid_control) }],
      }),
      mvp: (c) => {
        const model = simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main });
        return {
          steps: [
            step("Pick who owes the agent in the Who Pays Agents list — route-match only (payer acceptance UNCONFIRMED for a real platform; this benchmark payer is a virtual preview payer)", "private", `${P1.name} — route-match: ${P1.token} on ${P1.network} (virtual preview payer)`),
            step("Generate an AnomaPay Pay Address with the Anoma App SDK (fresh four-key keyring)", "private", `${c.pay.main} · isValidPayAddress=true · 184 chars`),
            guardPreviewStep(),
            step("Preview the payout request message (PREVIEW only — virtual payer; not copied or sent)", "platform", buildPayoutRequest({ platformName: P1.name, payAddress: c.pay.main, networkLabel: P1.network, token: P1.token })),
            step("Simulated: platform pays into the shielded pool (internal transfer — simulation only)", "chain", `Protocol Adapter ↔ transaction service · proof ${model.ids.transferId} · amount encrypted · sender not shown · receiver not shown`),
          ],
          guidance: mvpGuidance(model),
          flags: { crossPlatformLinked: false },
          model,
          guard: previewGuard(),
          addressChecks: [{ kind: "valid_control", ...runCheck(mvpValidate, payAddressTests(c.pay.main).valid_control) }],
        };
      },
    },
    visibility: ["payout_amount_public", "payer_identity_public", "receiver_identity_public", "income_history_visible"],
  },

  {
    id: "S02",
    title: "1-character mutated address",
    title_ko: "1글자 변조 주소",
    situation: "The receive address copied from notes/chat has one character changed (typo or tampering). The workflow must catch it before the platform pays.",
    run: {
      baseline: (c) => {
        const t = evmAddressTests(c.w);
        const badMid = t.single_char_mid;
        const badLast = t.single_char_last;
        const checks = ["single_char_mid", "single_char_last"].map((k) => ({ kind: k, ...runCheck(baselineValidate, t[k]) }));
        return {
          steps: [
            step("Run the format check on the pasted address", "private", "format check /^0x[0-9a-fA-F]{40}$/ → accepted (a 1-character change keeps the length and hex alphabet)"),
            step("Paste the address into the platform payout form", "platform", badMid.input),
            baselineSettle(badMid.input, 0, P1.amount, c.tx[1]),
          ],
          guidance: BASELINE_GUIDANCE,
          flags: { crossPlatformLinked: true },
          addressChecks: checks,
          validControl: { kind: "valid_control", ...runCheck(baselineValidate, t.valid_control) },
        };
      },
      mvp: (c) => {
        const t = payAddressTests(c.pay.main);
        const checks = ["single_char_mid", "single_char_last"].map((k) => ({ kind: k, ...runCheck(mvpValidate, t[k]) }));
        return {
          steps: [
            step("Validate the pasted Pay Address with isValidPayAddress (SDK, WASM)", "private", "✗ Not a valid AnomaPay Pay Address (format or integrity check failed) — stop, re-copy from the keyring"),
            guardInvalidStep(),
          ],
          guidance: mvpGuidance(simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main })),
          flags: { crossPlatformLinked: false },
          model: simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main }),
          guard: invalidGuard(),
          addressChecks: checks,
          validControl: { kind: "valid_control", ...runCheck(mvpValidate, t.valid_control) },
        };
      },
    },
    visibility: [],
  },

  {
    id: "S03",
    title: "Wrong length / format",
    title_ko: "잘못된 길이·포맷",
    situation: "Truncated address, extra character, free text, or an address pasted inside chat text. The workflow must reject all four and continue with the correct address.",
    run: {
      baseline: (c) => {
        const t = evmAddressTests(c.w);
        const checks = ["truncated", "extra_char", "garbage", "chat_wrapped"].map((k) => ({ kind: k, ...runCheck(baselineValidate, t[k]) }));
        return {
          steps: [
            step("Run the format check on 4 malformed inputs", "private", "format check: rejected 4/4 → re-enter the address from the wallet"),
            step("Paste the correct address into the platform payout form", "platform", c.w),
            baselineSettle(c.w, 0, P1.amount, c.tx[2]),
          ],
          guidance: BASELINE_GUIDANCE,
          flags: { crossPlatformLinked: true },
          addressChecks: checks,
          validControl: { kind: "valid_control", ...runCheck(baselineValidate, t.valid_control) },
        };
      },
      mvp: (c) => {
        const t = payAddressTests(c.pay.main);
        const checks = ["truncated", "extra_char", "garbage", "chat_wrapped"].map((k) => ({ kind: k, ...runCheck(mvpValidate, t[k]) }));
        const model = simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main });
        return {
          steps: [
            step("Validate 4 malformed inputs with isValidPayAddress (SDK, WASM)", "private", "✗ rejected 4/4 → re-enter the Pay Address from step 2"),
            guardPreviewStep(),
            step("Preview the payout request message (PREVIEW only — virtual payer; not copied or sent)", "platform", buildPayoutRequest({ platformName: P1.name, payAddress: c.pay.main, networkLabel: P1.network, token: P1.token })),
            step("Simulated: platform pays into the shielded pool (internal transfer — simulation only)", "chain", `Protocol Adapter ↔ transaction service · proof ${model.ids.transferId} · amount encrypted · sender not shown · receiver not shown`),
          ],
          guidance: mvpGuidance(model),
          flags: { crossPlatformLinked: false },
          model,
          guard: previewGuard(),
          addressChecks: checks,
          validControl: { kind: "valid_control", ...runCheck(mvpValidate, t.valid_control) },
        };
      },
    },
    visibility: [],
  },

  {
    id: "S04",
    title: "Public receipt shared by mistake",
    title_ko: "공개 영수증 공유 실수",
    situation: "After the payout the operator posts 'proof of payout' in a public bounty thread.",
    run: {
      baseline: (c) => ({
        steps: [
          step("Paste the public wallet address into the platform payout form", "platform", c.w),
          baselineSettle(c.w, 0, P1.amount, c.tx[3]),
          step("Post the explorer receipt in the public thread as proof", "public", `Payout proof: ${P1.amount} ${P1.token} from ${P1.name} to ${c.w} · tx ${c.tx[3]}`),
        ],
        guidance: BASELINE_GUIDANCE,
        flags: { crossPlatformLinked: true },
        addressChecks: [],
      }),
      mvp: (c) => {
        const model = simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main });
        return {
          steps: [
            step("Generate an AnomaPay Pay Address (fresh keyring)", "private", `${c.pay.main} · isValidPayAddress=true · 184 chars`),
            guardPreviewStep(),
            step("Preview the payout request message (PREVIEW only — virtual payer; not copied or sent)", "platform", buildPayoutRequest({ platformName: P1.name, payAddress: c.pay.main, networkLabel: P1.network, token: P1.token })),
            step("Simulated: platform pays into the shielded pool (internal transfer — simulation only)", "chain", `Protocol Adapter ↔ transaction service · proof ${model.ids.transferId} · amount encrypted · sender not shown · receiver not shown`),
            step("Post a payment note in the public thread (no address, no amount, no tx link)", "public", "Paid via AnomaPay — shielded transfer proof submitted; no public receipt link to share."),
          ],
          guidance: mvpGuidance(model),
          flags: { crossPlatformLinked: false },
          model,
          guard: previewGuard(),
          addressChecks: [],
        };
      },
    },
    visibility: ["payout_amount_public", "income_history_visible", "cross_platform_linkable"],
  },

  {
    id: "S05",
    title: "One wallet across three platforms",
    title_ko: "동일 지갑 다중 플랫폼 연결",
    situation: "Three platforms pay the agent (25, 40, 15 USDC on BNB Smart Chain). Can anyone link the three payers to the same income?",
    run: {
      baseline: (c) => {
        const steps = [];
        PLATFORMS.forEach((p, i) => {
          steps.push(step(`Paste the public wallet address into ${p.name}`, "platform", c.w));
          steps.push(baselineSettle(c.w, i, p.amount, c.tx[4 + i]));
        });
        return { steps, guidance: BASELINE_GUIDANCE, flags: { crossPlatformLinked: true }, addressChecks: [] };
      },
      mvp: (c) => {
        const steps = [];
        [c.pay.main, c.pay.platform2, c.pay.platform3].forEach((addr, i) => {
          const p = PLATFORMS[i];
          const model = simulateShieldedPayout({ amount: p.amount, token: p.token, network: p.networkId, payAddress: addr });
          steps.push(step(`Generate a fresh Pay Address for ${p.name}`, "private", `${addr} · isValidPayAddress=true`));
          steps.push(guardPreviewStep());
          steps.push(step(`Preview the payout request message to ${p.name} (PREVIEW only — virtual payer; not copied or sent)`, "platform", buildPayoutRequest({ platformName: p.name, payAddress: addr, networkLabel: p.network, token: p.token })));
          steps.push(step(`Simulated: ${p.name} pays into the shielded pool (internal transfer — simulation only)`, "chain", `Protocol Adapter ↔ transaction service · proof ${model.ids.transferId} · amount encrypted · sender not shown · receiver not shown`));
        });
        const model = simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main });
        return { steps, guidance: mvpGuidance(model), flags: { crossPlatformLinked: false }, model, guard: previewGuard(), addressChecks: [] };
      },
    },
    visibility: ["payout_amount_public", "income_history_visible", "cross_platform_linkable"],
  },

  {
    id: "S06",
    title: "Platform asks for wallet confirmation and a payout-history link",
    title_ko: "플랫폼의 지갑 확인·내역 링크 요청",
    situation: "Platform support asks: 'send your wallet address and a link to your recent payouts for our records'.",
    run: {
      baseline: (c) => ({
        steps: [
          step("Paste the public wallet address into the platform payout form", "platform", c.w),
          baselineSettle(c.w, 0, P1.amount, c.tx[7]),
          step("Reply to support with the address and the explorer history link", "platform", `Address: ${c.w} · recent payouts: https://bscscan.example/address/${c.w} · ${P1.amount} ${P1.token}, 40.00 USDC`),
        ],
        guidance: BASELINE_GUIDANCE,
        flags: { crossPlatformLinked: true },
        addressChecks: [],
      }),
      mvp: (c) => {
        const model = simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main });
        const profile = buildPayoutProfile({ label: `agent-income:${P1.id}`, payAddress: c.pay.main, networkId: P1.networkId, token: P1.token, platformId: P1.id, createdAt: "2026-12-30T00:00:00.000Z" });
        return {
          steps: [
            step("Generate an AnomaPay Pay Address (fresh keyring)", "private", `${c.pay.main} · isValidPayAddress=true · 184 chars`),
            guardPreviewStep(),
            step("Preview the payout request message (PREVIEW only — virtual payer; not copied or sent)", "platform", buildPayoutRequest({ platformName: P1.name, payAddress: c.pay.main, networkLabel: P1.network, token: P1.token })),
            step("Reply to support with the Pay Address and the anoma-payout-profile/1 JSON (PREVIEW only — not copied or sent)", "platform", JSON.stringify(profile)),
          ],
          guidance: mvpGuidance(model),
          flags: { crossPlatformLinked: false },
          model,
          guard: previewGuard(),
          addressChecks: [],
        };
      },
    },
    visibility: ["income_history_visible", "payout_amount_public"],
  },

  {
    id: "S07",
    title: "Public vs private vs service metadata — visibility classification",
    title_ko: "공개·비공개·서비스 메타데이터 가시성 구분",
    situation: "The operator must classify each fact: public observer view, parties only, or visible to the proving/transaction service.",
    run: {
      baseline: (c) => ({
        steps: [
          step("Paste the public wallet address into the platform payout form", "platform", c.w),
          baselineSettle(c.w, 0, P1.amount, c.tx[8]),
          step("Classify facts from the explorer receipt (From / To / Amount / Tx hash: visible to anyone)", "private", "From, To, Amount, Tx hash → visible"),
        ],
        guidance: BASELINE_GUIDANCE,
        flags: { crossPlatformLinked: true },
        addressChecks: [],
      }),
      mvp: (c) => {
        const model = simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main });
        return {
          steps: [
            step("Pick who owes the agent in the Who Pays Agents list — route-match only (payer acceptance UNCONFIRMED for a real platform; this benchmark payer is a virtual preview payer)", "private", `${P1.name} — route-match: ${P1.token} on ${P1.network} (virtual preview payer)`),
            step("Generate an AnomaPay Pay Address with the Anoma App SDK", "private", `${c.pay.main} · isValidPayAddress=true · 184 chars`),
            guardPreviewStep(),
            step("Preview the payout request message (PREVIEW only — virtual payer; not copied or sent)", "platform", buildPayoutRequest({ platformName: P1.name, payAddress: c.pay.main, networkLabel: P1.network, token: P1.token })),
            step("Read the step-4 public observer / parties view for shield → transfer → unshield", "private", model.steps.map((s) => `${s.kind}: ${s.publicView.map((f) => `${f.label}=${f.sees}`).join(", ")}`).join(" | ")),
          ],
          guidance: mvpGuidance(model),
          flags: { crossPlatformLinked: false },
          model,
          guard: previewGuard(),
          addressChecks: [],
        };
      },
    },
    visibility: [
      "payout_amount_public",
      "payer_identity_public",
      "receiver_identity_public",
      "deposit_withdraw_address_visible",
      "service_metadata_visible",
      "pool_total_public",
      "transfer_existence_visible",
      "timing_correlation_visible",
      "income_history_visible",
      "cross_platform_linkable",
    ],
  },

  {
    id: "S08",
    title: "Three sub-agents paid by three platforms",
    title_ko: "여러 에이전트·여러 플랫폼 동시 수령",
    situation: "An operator runs three earning agents (A, B, C) on three platforms. Payouts must stay separate — no shared wallet, no cross-agent link.",
    run: {
      baseline: (c) => {
        const steps = [];
        PLATFORMS.forEach((p, i) => {
          steps.push(step(`Paste the operator's public wallet for agent ${"ABC"[i]} into ${p.name}`, "platform", c.w));
          steps.push(baselineSettle(c.w, i, p.amount, c.tx[9 + i]));
        });
        return { steps, guidance: BASELINE_GUIDANCE, flags: { crossPlatformLinked: true }, addressChecks: [] };
      },
      mvp: (c) => {
        const steps = [];
        [c.pay.agentB, c.pay.agentC, c.pay.platform2].forEach((addr, i) => {
          const p = PLATFORMS[i];
          const model = simulateShieldedPayout({ amount: p.amount, token: p.token, network: p.networkId, payAddress: addr });
          steps.push(step(`Generate a fresh Pay Address for agent ${"ABC"[i]} (${p.name})`, "private", `${addr} · isValidPayAddress=true`));
          steps.push(guardPreviewStep());
          steps.push(step(`Preview the payout request message for agent ${"ABC"[i]} (PREVIEW only — virtual payer; not copied or sent)`, "platform", buildPayoutRequest({ platformName: p.name, payAddress: addr, networkLabel: p.network, token: p.token })));
          steps.push(step(`Simulated: ${p.name} pays agent ${"ABC"[i]} into the shielded pool (internal transfer — simulation only)`, "chain", `Protocol Adapter ↔ transaction service · proof ${model.ids.transferId} · amount encrypted · sender not shown · receiver not shown`));
        });
        const model = simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.agentB });
        return { steps, guidance: mvpGuidance(model), flags: { crossPlatformLinked: false }, model, guard: previewGuard(), addressChecks: [] };
      },
    },
    visibility: ["income_history_visible", "cross_platform_linkable"],
  },

  {
    id: "S09",
    title: "Counterparty forwards the address — mangled in transit",
    title_ko: "제3자 전달·검증 중 주소 변조",
    situation: "The platform's treasury automation forwards the receive address to its payment system; in transit one character changes or two characters swap. Both sides validate before releasing funds.",
    run: {
      baseline: (c) => {
        const t = evmAddressTests(c.w);
        const checks = ["single_char_mid", "swap_adjacent"].map((k) => ({ kind: k, ...runCheck(baselineValidate, t[k]) }));
        return {
          steps: [
            step("Run the format check on the forwarded address", "private", "format check → accepted (length and hex alphabet unchanged)"),
            step("Forward the address to the treasury payout system", "platform", t.single_char_mid.input),
            baselineSettle(t.single_char_mid.input, 0, P1.amount, c.tx[12]),
          ],
          guidance: BASELINE_GUIDANCE,
          flags: { crossPlatformLinked: true },
          addressChecks: checks,
          validControl: { kind: "valid_control", ...runCheck(baselineValidate, t.valid_control) },
        };
      },
      mvp: (c) => {
        const t = payAddressTests(c.pay.main);
        const checks = ["single_char_mid", "swap_adjacent"].map((k) => ({ kind: k, ...runCheck(mvpValidate, t[k]) }));
        const model = simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main });
        return {
          steps: [
            step("Validate the forwarded Pay Address with isValidPayAddress before release", "private", "✗ rejected 2/2 — integrity check failed; ask the sender to re-share"),
            step("Re-validate the re-shared Pay Address and decode the four public keys", "private", "✓ valid · authority/discovery/encryption/nullifier keys decoded"),
            guardPreviewStep(),
            step("Preview the payout request message (PREVIEW only — virtual payer; not copied or sent)", "platform", buildPayoutRequest({ platformName: P1.name, payAddress: c.pay.main, networkLabel: P1.network, token: P1.token })),
          ],
          guidance: mvpGuidance(model),
          flags: { crossPlatformLinked: false },
          model,
          guard: previewGuard(),
          addressChecks: checks,
          validControl: { kind: "valid_control", ...runCheck(mvpValidate, t.valid_control) },
        };
      },
    },
    visibility: [],
  },

  {
    id: "S10",
    title: "Post-payout proof request, then unshield to move funds",
    title_ko: "지급 후 증빙 요청·출금",
    situation: "A sponsor says it cannot find the payment and asks for proof; the agent also unshields to its EVM wallet to move the funds.",
    run: {
      baseline: (c) => ({
        steps: [
          step("Paste the public wallet address into the platform payout form", "platform", c.w),
          baselineSettle(c.w, 0, P1.amount, c.tx[13]),
          step("Reply in the public thread with the explorer tx link as proof", "public", `Proof: https://bscscan.example/tx/${c.tx[13]} — ${P1.amount} ${P1.token} to ${c.w}`),
        ],
        guidance: BASELINE_GUIDANCE,
        flags: { crossPlatformLinked: true },
        addressChecks: [],
      }),
      mvp: (c) => {
        const model = simulateShieldedPayout({ amount: P1.amount, token: P1.token, network: P1.networkId, payAddress: c.pay.main });
        const unshield = model.steps.find((s) => s.kind === "unshield");
        return {
          steps: [
            step("Generate an AnomaPay Pay Address (fresh keyring)", "private", `${c.pay.main} · isValidPayAddress=true · 184 chars`),
            guardPreviewStep(),
            step("Preview the payout request message (PREVIEW only — virtual payer; not copied or sent)", "platform", buildPayoutRequest({ platformName: P1.name, payAddress: c.pay.main, networkLabel: P1.network, token: P1.token })),
            step("Simulated: platform pays into the shielded pool (internal transfer — simulation only)", "chain", `Protocol Adapter ↔ transaction service · proof ${model.ids.transferId} · amount encrypted · sender not shown · receiver not shown`),
            step("Share the parties-view payment statement with the sponsor (amount + payment reference, no public tx link)", "platform", `Payment ref ${model.ids.transferId} · ${P1.amount} ${P1.token} · parties: ${P1.name} treasury + Pay Address ${shorten(c.pay.main, 10, 6)}`),
            step("Unshield to the agent's EVM wallet to move the funds (visible on-chain, as documented)", "chain", `Withdrawal ${model.ids.burnId} · to ${c.w} · ${P1.amount} ${P1.token}`),
          ],
          guidance: mvpGuidance(model),
          flags: { crossPlatformLinked: false },
          model,
          guard: previewGuard(),
          addressChecks: [],
        };
      },
    },
    visibility: ["payout_amount_public", "income_history_visible", "transfer_existence_visible"],
  },
];

/* ------------------------------------------------------------------ */
/* Scoring                                                             */
/* ------------------------------------------------------------------ */

function runCheck(validator, t) {
  const actualValid = validator(t.input);
  const detected = t.expectedValid ? null : actualValid === false;
  const falsePositive = t.expectedValid ? actualValid !== true : null;
  return {
    input_preview: t.input.length > 48 ? t.input.slice(0, 24) + "…" + t.input.slice(-12) : t.input,
    input_length: t.input.length,
    expected_valid: t.expectedValid,
    actual_valid: actualValid,
    detected_if_invalid: detected,
    false_positive_if_valid: falsePositive,
    note: t.note,
  };
}

function buildContext() {
  return {
    w: demoWallet("agent-main"),
    pay: PAY,
    tx: Array.from({ length: 16 }, (_, i) => demoTx("scenario-" + (i + 1) + ":" + PLATFORMS[i % 3].id)),
    amount: P1.amount,
  };
}

function scoreRun(scenario, arm, run) {
  const exposures = run.steps.filter(stepIsExposure).length;
  const addressChecks = (run.addressChecks || []).slice();
  const invalidChecks = addressChecks.filter((c) => c.expected_valid === false);
  const valid = addressChecks.filter((c) => c.expected_valid === true);
  if (run.validControl) valid.push(run.validControl);

  const vis = [];
  for (const id of scenario.visibility || []) {
    const res = VISIBILITY[id](run);
    if (!res) continue;
    vis.push({ id, exposed: res.exposed, disclosed: res.disclosed, misunderstanding: res.exposed === true && res.disclosed !== true });
  }
  return {
    arm,
    privacy_exposure_choices: exposures,
    exposure_steps: run.steps.filter(stepIsExposure).map((s) => s.action),
    address_errors_injected: invalidChecks.length,
    address_errors_detected: invalidChecks.filter((c) => c.detected_if_invalid === true).length,
    valid_addresses_checked: valid.length,
    valid_addresses_accepted: valid.filter((c) => c.actual_valid === true).length,
    valid_addresses_false_positive: valid.filter((c) => c.false_positive_if_valid === true).length,
    visibility_questions: vis.length,
    visibility_misunderstandings: vis.filter((v) => v.misunderstanding).length,
    misunderstanding_facts: vis.filter((v) => v.misunderstanding).map((v) => v.id),
    visibility: vis,
    steps: run.steps.length,
    step_list: run.steps.map((s) => ({ action: s.action, channel: s.channel })),
    address_checks: addressChecks,
    validation_control: run.validControl || null,
    guard_status: run.guard ? run.guard.status : null,
    guard: run.guard || null,
  };
}

function median(arr) {
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function timeRun(scenario, arm, ctx) {
  // warmup (not recorded)
  for (let i = 0; i < WARMUP; i++) scenario.run[arm](ctx);
  const samples = [];
  for (let i = 0; i < ITERATIONS; i++) {
    const t0 = performance.now();
    scenario.run[arm](ctx);
    samples.push(performance.now() - t0);
  }
  const ms = (x) => Number(x.toFixed(4));
  return { iterations: ITERATIONS, median_ms: ms(median(samples)), min_ms: ms(Math.min(...samples)), max_ms: ms(Math.max(...samples)) };
}

/* ------------------------------------------------------------------ */
/* Run                                                                 */
/* ------------------------------------------------------------------ */

const ctx = buildContext();
const outScenarios = [];

for (const sc of scenarios) {
  const entry = { id: sc.id, title: sc.title, title_ko: sc.title_ko, situation: sc.situation };
  for (const arm of ["baseline", "mvp"]) {
    const run = sc.run[arm](ctx);
    run.arm = arm;
    const scored = scoreRun(sc, arm, run);
    const timing = timeRun(sc, arm, ctx);
    entry[arm] = {
      privacy_exposure_choices: scored.privacy_exposure_choices,
      exposure_steps: scored.exposure_steps,
      address_errors_injected: scored.address_errors_injected,
      address_errors_detected: scored.address_errors_detected,
      valid_addresses_checked: scored.valid_addresses_checked,
      valid_addresses_accepted: scored.valid_addresses_accepted,
      valid_addresses_false_positive: scored.valid_addresses_false_positive,
      visibility_questions: scored.visibility_questions,
      visibility_misunderstandings: scored.visibility_misunderstandings,
      misunderstanding_facts: scored.misunderstanding_facts,
      visibility: scored.visibility,
      steps: scored.steps,
      step_list: scored.step_list,
      address_checks: scored.address_checks,
      validation_control: scored.validation_control,
      guard_status: scored.guard_status,
      automation_time_ms: timing,
    };
  }
  outScenarios.push(entry);
}

function totalsFor(arm) {
  const rows = outScenarios.map((s) => s[arm]);
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const injected = sum("address_errors_injected");
  const detected = sum("address_errors_detected");
  const validChecked = sum("valid_addresses_checked");
  const validAccepted = sum("valid_addresses_accepted");
  const questions = sum("visibility_questions");
  const misunderstand = sum("visibility_misunderstandings");
  return {
    privacy_exposure_choices: sum("privacy_exposure_choices"),
    address_errors_injected: injected,
    address_errors_detected: detected,
    address_error_detection_rate: injected ? Number((detected / injected).toFixed(4)) : null,
    valid_addresses_checked: validChecked,
    valid_addresses_accepted: validAccepted,
    valid_address_false_positive_rate: validChecked ? Number(((validChecked - validAccepted) / validChecked).toFixed(4)) : null,
    visibility_questions: questions,
    visibility_misunderstandings: misunderstand,
    visibility_misunderstanding_rate: questions ? Number((misunderstand / questions).toFixed(4)) : null,
    steps: sum("steps"),
    automation_time_ms_median_total: Number(rows.reduce((a, r) => a + r.automation_time_ms.median_ms, 0).toFixed(4)),
  };
}

const sdkVersion = JSON.parse(readFileSync(resolve(ROOT, "node_modules/@anomaorg/anoma-app-sdk/package.json"), "utf8")).version;
const meta = JSON.parse(readFileSync(resolve(ROOT, "site/data/meta.json"), "utf8"));

const output = {
  schema: "anoma-payout-benchmark/1",
  generated_at: new Date().toISOString(),
  title: "Agent Payout Page — 10 payout scenarios, before vs after (AI/automation benchmark)",
  disclosure:
    "AI/automation benchmark — not an external human experiment. Every number here is produced by a deterministic script that runs the same 10 scenarios through two scripted workflows (public-wallet baseline vs Agent Payout Page / AnomaPay SDK). No human participants were recruited, surveyed or timed; the wall-clock times are script execution time on one machine, not human task time.",
  methodology_doc: "docs/BENCHMARK.md",
  arms: {
    baseline: {
      id: "baseline",
      name: "Public wallet (existing workflow)",
      description: "Paste one 0x EVM address on every platform, settle on-chain, share the explorer receipt as proof.",
      assumptions: [
        "Address validation is the format check typical payout forms and payout scripts run: /^0x[0-9a-fA-F]{40}$/ on a lowercase address. No EIP-55 checksum and no on-chain lookup. A checksum-aware wallet would catch some single-character errors; lowercase addresses (the most common form) carry no checksum.",
        "The operator shares the block-explorer transaction link as proof of payout; everyone can open it and see the wallet's full history and token balance.",
        "The same wallet is reused across platforms and sub-agents unless stated otherwise.",
      ],
    },
    mvp: {
      id: "mvp",
      name: "Agent Payout Page (AnomaPay SDK)",
      description: "Pick the payer in the Who Pays Agents list, generate an AnomaPay Pay Address with @anomaorg/anoma-app-sdk in the browser, validate it with isValidPayAddress, run the payout guard (site/payout-guard.mjs: assessPayout → BLOCKED / INVALID / UNCONFIRMED / PREVIEW), preview the payout request / anoma-payout-profile/1 JSON only when PREVIEW, and read the public-vs-parties privacy view.",
      sdk: "@anomaorg/anoma-app-sdk@" + sdkVersion,
      assumptions: [
        "Pay Addresses are generated with the real SDK from public demo seeds (never for real funds); a fresh keyring is used per platform or agent.",
        "The privacy model is the published AnomaPay privacy guarantees (docs.anoma.net/anoma-pay-privacy-guarantees, accessed 2026-12-30) as encoded in the page's step-4 simulator.",
        "An internal (shielded → shielded) transfer hides amount, sender and receiver; shielding / unshielding, the pool total, the transfer's existence, service-side witness data and timing correlation remain visible — all disclosed in the page's guidance and counted in the misunderstanding metric.",
        "For S10 the agent unshields to its EVM wallet to move the funds, so that withdrawal is counted as one exposure (the model does not hide unshielding).",
        "Every MVP payout request passes the payout guard (site/payout-guard.mjs assessPayout({ sameSupportedRoute, payerSupportsPayAddress, sdkValid })). The three fictional benchmark payers are virtual preview payers: the route is USDC on BNB Smart Chain (supported) and the payer is marked as accepting a Pay Address — so an SDK-valid address returns PREVIEW (simulation only; request preview, not copied or sent) and a mutated address returns INVALID (generation/copy disabled). A real WPA platform is UNCONFIRMED (payer acceptance not confirmed), and a non-V1 route such as USDC on Base is BLOCKED.",
      ],
    },
  },
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    iterations_per_scenario: ITERATIONS,
    warmup_runs: WARMUP,
    sdk_version: sdkVersion,
    wpa_snapshot: meta.source_generated_at,
    wpa_source_sha256: meta.source_sha256,
  },
  metric_definitions: {
    privacy_exposure_choices:
      "Number of workflow steps whose artifact shared outside the agent's own client carries a public-chain identifier (0x address or tx hash) or the payout amount on a public/chain channel. The AnomaPay Pay Address is a shielded payout identity, not a public-chain identifier, so handing it over is not counted.",
    address_error_detection:
      "Share of injected malformed receive addresses (1-character change, adjacent swap, truncation, extra character, free text, chat-wrapped text) rejected before any payout is sent. Valid-address controls are reported separately as false positives.",
    visibility_misunderstandings:
      "Number of visibility facts a public observer can objectively learn from the artifacts the workflow shared, that the workflow's own guidance does not disclose (exposed && !disclosed). Counted from the actual generated artifacts and guidance text, not from an opinion survey.",
    steps: "Number of operator/automation actions executed in the scenario — for the MVP arm this includes the payout-guard step in every scenario: 13 PREVIEW guard steps (one in each single-payout scenario, three each in S05 and S08) plus 1 INVALID guard step in S02 — 14 in total, taking MVP steps from 45 (pre-guard run) to 59.",
    time_ms:
      "Wall-clock time to execute the scripted workflow on this machine (median of 30 runs after 3 warm-ups). Automation basis only — includes the real SDK validation calls in the MVP arm; it is not human task time.",
  },
  guard_model: {
    module: "site/payout-guard.mjs",
    function: "assessPayout({ sameSupportedRoute, payerSupportsPayAddress, sdkValid })",
    statuses: ["BLOCKED", "UNCONFIRMED", "INVALID", "PREVIEW"],
    policy: {
      BLOCKED: "unsupported chain/network — generation, copy, download and simulation disabled",
      INVALID: "SDK isValidPayAddress failed — generation, copy, download and simulation disabled",
      UNCONFIRMED: "token+chain match, payer acceptance not confirmed — generation, copy, download and simulation disabled",
      PREVIEW: "virtual payer + supported route + SDK-valid address — simulation only (preview message allowed; copy/download disabled)",
    },
    benchmark_payers: "virtual preview payers (USDC on BNB Smart Chain; payer marked as accepting a Pay Address) — the benchmark is not a real payout",
    per_scenario: outScenarios.map((s) => ({ id: s.id, mvp_guard_status: s.mvp.guard_status })),
  },
  totals: {
    baseline: totalsFor("baseline"),
    mvp: totalsFor("mvp"),
  },
  scenarios: outScenarios,
};

const json = JSON.stringify(output, null, 2) + "\n";
writeFileSync(resolve(ROOT, "data/benchmark-10-scenarios.json"), json);
mkdirSync(resolve(ROOT, "site/data"), { recursive: true });
writeFileSync(resolve(ROOT, "site/data/benchmark-10-scenarios.json"), json);

const b = output.totals.baseline;
const m = output.totals.mvp;
console.log("AI/automation benchmark — 10 scenarios (not an external human experiment)\n");
console.log("metric                              baseline          mvp");
console.log(`privacy_exposure_choices           ${String(b.privacy_exposure_choices).padEnd(17)} ${m.privacy_exposure_choices}`);
console.log(`address_errors_detected            ${(b.address_errors_detected + "/" + b.address_errors_injected + " (" + (b.address_error_detection_rate * 100).toFixed(0) + "%)").padEnd(17)} ${m.address_errors_detected}/${m.address_errors_injected} (${(m.address_error_detection_rate * 100).toFixed(0)}%)`);
console.log(`valid_address_false_positives      ${b.valid_addresses_checked - b.valid_addresses_accepted}/${b.valid_addresses_checked}${" ".repeat(14)} ${m.valid_addresses_checked - m.valid_addresses_accepted}/${m.valid_addresses_checked}`);
console.log(`visibility_misunderstandings       ${String(b.visibility_misunderstandings + "/" + b.visibility_questions).padEnd(17)} ${m.visibility_misunderstandings}/${m.visibility_questions}`);
console.log(`steps                              ${String(b.steps).padEnd(17)} ${m.steps}`);
console.log(`automation_time_ms (median total)  ${String(b.automation_time_ms_median_total).padEnd(17)} ${m.automation_time_ms_median_total}`);
console.log("\nper scenario:");
for (const s of outScenarios) {
  console.log(
    `${s.id} ${s.title_ko.padEnd(22)} exp ${s.baseline.privacy_exposure_choices}→${s.mvp.privacy_exposure_choices} · err ${s.baseline.address_errors_detected}/${s.baseline.address_errors_injected}→${s.mvp.address_errors_detected}/${s.mvp.address_errors_injected} · mis ${s.baseline.visibility_misunderstandings}→${s.mvp.visibility_misunderstandings} · steps ${s.baseline.steps}→${s.mvp.steps}`
  );
}
console.log("\ndata/benchmark-10-scenarios.json + site/data/benchmark-10-scenarios.json written");
