#!/usr/bin/env node
// End-to-end check of the AnomaPay integration (Node, offline):
//   - real SDK: keyring -> Pay Address -> decode -> validate -> JSON round-trip
//   - WPA snapshot: classify every platform against the AnomaPay V1 network + token list
//   - the simulated payout walkthrough
// Writes evidence/anoma-sdk-check.json and prints a summary.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as Anoma from "@anomaorg/anoma-app-sdk";
import {
  ANOMAPAY,
  VIRTUAL_PREVIEW_PAYER,
  classifyPlatform,
  buildPayoutRequest,
  buildPayoutProfile,
  simulateShieldedPayout,
} from "../site/demo-core.js";
import { assessPayout, guardInputs } from "../site/payout-guard.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = { generated_at: new Date().toISOString(), checks: [] };
let failed = 0;
function check(name, pass, detail) {
  out.checks.push({ name, pass: !!pass, detail });
  if (!pass) failed++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

// --- 1. real SDK: deterministic demo keyring (public seed, never for real funds) ---
const seedText = "agent-payout-page-public-demo-seed-2026-12-30";
const ikm = new TextEncoder().encode(seedText);
const keyring = Anoma.createUserKeyringFromIkm(ikm, "agent-payout-page-demo");
const keys = Anoma.extractUserPublicKeys(keyring);
const payAddress = Anoma.encodePayAddress(keys);
const payAddress2 = Anoma.getPayAddressFromKeyring(keyring);
const addrAgain = Anoma.encodePayAddress(Anoma.extractUserPublicKeys(Anoma.createUserKeyringFromIkm(ikm, "agent-payout-page-demo")));

check("SDK createUserKeyringFromIkm + encodePayAddress produces a Pay Address", typeof payAddress === "string" && payAddress.length > 100, `${payAddress.length} chars, base64url=${/^[A-Za-z0-9_-]+$/.test(payAddress)}`);
check("getPayAddressFromKeyring agrees with encodePayAddress", payAddress === payAddress2);
check("deterministic seed reproduces the same Pay Address", payAddress === addrAgain);
check("isValidPayAddress accepts the generated address", Anoma.isValidPayAddress(payAddress));
const decoded = Anoma.decodePayAddress(payAddress);
const keyNames = ["authorityPublicKey", "discoveryPublicKey", "encryptionPublicKey", "nullifierKeyCommitment"];
const roundtrip = keyNames.every((k) => Buffer.from(decoded[k]).toString("hex") === Buffer.from(keys[k]).toString("hex"));
check("decodePayAddress returns the same four public keys", roundtrip, `lengths ${keyNames.map((k) => decoded[k].length).join("/")}`);
const mutated = payAddress.slice(0, 60) + (payAddress[60] === "A" ? "B" : "A") + payAddress.slice(61);
check("a mutated Pay Address is rejected (integrity check)", Anoma.isValidPayAddress(mutated) === false);
check("garbage strings are rejected", Anoma.isValidPayAddress("not-a-pay-address") === false && Anoma.isValidPayAddress("") === false);
const restored = Anoma.fromUserKeyringJson(JSON.parse(JSON.stringify(Anoma.toUserKeyringJson(keyring))));
check("keyring JSON round-trip keeps the same Pay Address", Anoma.getPayAddressFromKeyring(restored) === payAddress);
const fresh = Anoma.createUserKeyring();
check("a fresh random keyring differs from the demo keyring", Anoma.getPayAddressFromKeyring(fresh) !== payAddress);

out.sdk = {
  package: "@anomaorg/anoma-app-sdk",
  version: JSON.parse(readFileSync(resolve(ROOT, "node_modules/@anomaorg/anoma-app-sdk/package.json"), "utf8")).version,
  demoSeedNote: "Public demo seed — deterministic output for reproducible screenshots/tests. Never use for real funds.",
  payAddress,
  payAddressLength: payAddress.length,
  payAddressSha256: createHash("sha256").update(payAddress).digest("hex").slice(0, 16),
  publicKeysHex: Object.fromEntries(keyNames.map((k) => [k, Buffer.from(keys[k]).toString("hex")])),
  keyringJsonRoundTripOk: true,
};

// --- 2. WPA snapshot + AnomaPay fit ---
const platformsPath = resolve(ROOT, "site/data/platforms.json");
if (!existsSync(platformsPath)) {
  console.error("site/data/platforms.json missing — run `npm run build:data` first.");
  process.exit(1);
}
const platforms = JSON.parse(readFileSync(platformsPath, "utf8"));
const entries = platforms.entries;
const fitCounts = {};
for (const e of entries) {
  const f = classifyPlatform(e).fit;
  fitCounts[f] = (fitCounts[f] || 0) + 1;
}
out.wpa = {
  schema: platforms.schema,
  generated_at: platforms.generated_at,
  entries: entries.length,
  payout_observed_third_party: entries.filter((e) => e.payout_observed === "third_party").length,
  anoma_fit_counts: fitCounts,
};
check("WPA snapshot loaded", entries.length > 300, `${entries.length} entries, generated_at ${platforms.generated_at}`);
check("platform ids are unique", new Set(entries.map((e) => e.id)).size === entries.length);
const routeSamples = entries
  .filter((e) => classifyPlatform(e).fit === "route-match")
  .slice(0, 8)
  .map((e) => ({ id: e.id, name: e.name, rail: e.payout.rail, chain: e.payout.chain, network: classifyPlatform(e).network.label, token: classifyPlatform(e).token }));
out.wpa.routeMatchSamples = routeSamples;
console.log("      AnomaPay fit counts:", JSON.stringify(fitCounts));

// --- 2b. payout guard: BLOCKED / UNCONFIRMED / INVALID / PREVIEW ---
const taskmarket = entries.find((e) => e.id === "taskmarket-dev") || entries.find((e) => /taskmarket/i.test(e.name));
const tmFit = taskmarket ? classifyPlatform(taskmarket) : null;
const tmGuard = taskmarket ? assessPayout(guardInputs(tmFit, { payerSupportsPayAddress: true, sdkValid: true })) : null;
check(
  "payout guard BLOCKED for Taskmarket (USDC on Base) even with an SDK-valid address",
  !!tmGuard && tmGuard.status === "BLOCKED" && tmGuard.allow.generatePreview === false && tmGuard.allow.copyMessage === false && tmGuard.allow.downloadProfile === false && tmGuard.allow.simulate === false,
  tmGuard ? `status ${tmGuard.status} · allow ${JSON.stringify(tmGuard.allow)}` : "Taskmarket entry missing"
);
const bscSample = entries.find((e) => classifyPlatform(e).fit === "route-match");
const bscGuard = bscSample ? assessPayout(guardInputs(classifyPlatform(bscSample), { payerSupportsPayAddress: false, sdkValid: true })) : null;
check(
  "payout guard UNCONFIRMED for a matching token+chain when payer acceptance is unknown",
  !!bscGuard && bscGuard.status === "UNCONFIRMED" && bscGuard.allow.generatePreview === false && bscGuard.allow.copyMessage === false,
  bscGuard ? `${bscSample.id}: ${bscGuard.status}` : "no route-match entry"
);
const invalidGuard = assessPayout({ sameSupportedRoute: true, payerSupportsPayAddress: true, sdkValid: false });
check(
  "payout guard INVALID when the SDK address check fails",
  invalidGuard.status === "INVALID" && invalidGuard.allow.generatePreview === false && invalidGuard.allow.copyMessage === false
);
const previewGuard = assessPayout(guardInputs(classifyPlatform(VIRTUAL_PREVIEW_PAYER), { payerSupportsPayAddress: true, sdkValid: true }));
check(
  "payout guard PREVIEW allows simulation only (virtual payer)",
  previewGuard.status === "PREVIEW" && previewGuard.allow.simulate === true && previewGuard.allow.copyMessage === false && previewGuard.allow.downloadProfile === false && previewGuard.allow.copyProfile === false,
  `status ${previewGuard.status} · allow ${JSON.stringify(previewGuard.allow)}`
);
out.guard = { taskmarket: tmGuard, routeMatchSample: bscGuard, invalid: invalidGuard, preview: previewGuard };

// --- 3. payout hand-off + simulated flow ---
const request = buildPayoutRequest({ platformName: "AgentPit Jingle Brawl", payAddress, networkLabel: "BNB Smart Chain", token: "USDC" });
const profile = buildPayoutProfile({ label: "agent-income:agentpit-dev", payAddress, networkId: "bsc", token: "USDC", platformId: "agentpit-dev", createdAt: "2026-12-30T00:00:00.000Z" });
const demo = simulateShieldedPayout({ amount: "25.00", token: "USDC", network: "bsc", payAddress });
const publicText = JSON.stringify(demo.steps.map((s) => s.publicView.map((f) => f.value)));
check("payout request contains the Pay Address and network", request.includes(payAddress) && request.includes("BNB Smart Chain"));
check("payout profile schema is anoma-payout-profile/1", profile.schema === "anoma-payout-profile/1" && profile.payAddress === payAddress);
check("simulation has three steps (shield → transfer → unshield)", demo.steps.length === 3 && demo.steps.map((s) => s.kind).join(",") === "shield,transfer,unshield");
const transferStep = demo.steps[1];
const publicHiddenOk = transferStep.publicView.filter((f) => f.sees === "hidden").length >= 3 && !transferStep.publicView.some((f) => String(f.value).includes(payAddress) || String(f.value).includes("25.00"));
check("public view of the private transfer hides amount, sender, receiver", publicHiddenOk);
check("party view of the private transfer shows amount and the agent's Pay Address tail", transferStep.partyView.some((f) => f.value.includes("25.00")) && transferStep.partyView.some((f) => f.value.includes("…" + payAddress.slice(-6))));
const fromRow = transferStep.partyView.find((f) => f.label === "From").value;
const toRow = transferStep.partyView.find((f) => f.label === "To").value;
check("simulator shows two different shortened addresses for sender and receiver", fromRow !== toRow && !fromRow.includes(payAddress.slice(-6)) && toRow.includes(payAddress.slice(-6)), `from ${fromRow.slice(0, 40)} · to ${toRow.slice(-28)}`);
check("simulation is labelled simulated and cites the privacy model", demo.simulated === true && demo.disclosure.includes("docs.anoma.net/anoma-pay-privacy-guarantees"));
out.demo = {
  summary: { amount: demo.amount, token: demo.token, network: demo.network.label, ids: demo.ids },
  publicSees: demo.steps.map((s) => s.leaks),
  caveats: ANOMAPAY.caveats,
};
out.sampleRequest = request;
out.sampleProfile = profile;

// --- 4. built site artefacts ---
for (const f of ["site/index.html", "site/app.js", "site/demo-core.js", "site/payout-guard.mjs", "site/styles.css", "site/vendor/anoma-sdk.browser.js", "site/vendor/assets/index_bg.wasm"]) {
  check(`built file exists: ${f}`, existsSync(resolve(ROOT, f)));
}
const siteHtml = readFileSync(resolve(ROOT, "site/index.html"), "utf8");
check(
  "first screen has the 'Try a real payout mismatch' scenario; keep-session is OFF by default",
  siteHtml.includes('id="btn-try-mismatch"') && siteHtml.includes("Try a real payout mismatch") && !/<input[^>]*id="keep-session"[^>]*\schecked/.test(siteHtml)
);
check(
  "step-3 request buttons and simulate start disabled in the HTML",
  ["btn-gen-request", "btn-copy-request", "btn-copy-profile", "btn-download-profile", "btn-run-demo"].every((id) => {
    const m = siteHtml.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`));
    return m && /\sdisabled(\s|>)/.test(m[0]);
  })
);
const appSrc = readFileSync(resolve(ROOT, "site/app.js"), "utf8");
check(
  "a changed or INVALID validation input clears the previous request and simulation output (resetOutput)",
  /function resetOutput\(/.test(appSrc) && /validate-input"\)\.addEventListener\("input"/.test(appSrc) && /if \(!ok\) \{\s*resetOutput\(\);/.test(appSrc)
);
const detailSrc = appSrc.slice(appSrc.indexOf("function renderPlatformDetail("), appSrc.indexOf("/* ---------------- the payout guard"));
check(
  "virtual preview payer shows PREVIEW only — the UNCONFIRMED badge is hidden on the virtual path",
  appSrc.includes("PREVIEW · Virtual payer accepts this demo route. No funds move.") &&
    detailSrc.includes("e.virtual === true") &&
    detailSrc.indexOf("e.virtual === true") < detailSrc.indexOf("payer acceptance UNCONFIRMED")
);
const bundle = existsSync(resolve(ROOT, "site/vendor/anoma-sdk.browser.js")) ? readFileSync(resolve(ROOT, "site/vendor/anoma-sdk.browser.js"), "utf8") : "";
check("browser bundle points at its local WASM asset", bundle.includes("./assets/index_bg.wasm") && !bundle.includes("../../generated/web/wasm-bindgen/index_bg.wasm"));

// --- 5. 10-scenario benchmark (AI/automation benchmark — not an external human experiment) ---
const benchPath = resolve(ROOT, "data/benchmark-10-scenarios.json");
const benchSitePath = resolve(ROOT, "site/data/benchmark-10-scenarios.json");
const bench = existsSync(benchPath) ? JSON.parse(readFileSync(benchPath, "utf8")) : null;
const benchIds = bench ? bench.scenarios.map((s) => s.id).join(",") : "";
check(
  "benchmark exists with 10 scenarios (S01..S10)",
  !!bench && bench.scenarios.length === 10 && benchIds === "S01,S02,S03,S04,S05,S06,S07,S08,S09,S10",
  bench ? `${bench.scenarios.length} scenarios` : "missing — run npm run benchmark"
);
check(
  "benchmark disclosure says AI/automation, not an external human experiment",
  !!bench && /AI\/automation benchmark/.test(bench.disclosure) && /not an external human experiment/.test(bench.disclosure)
);
const bt = bench ? bench.totals.baseline : null;
const mt = bench ? bench.totals.mvp : null;
check(
  "benchmark: MVP catches all injected address errors; format-only baseline misses tampering",
  !!bench && mt.address_error_detection_rate === 1 && mt.address_errors_injected === bt.address_errors_injected && bt.address_error_detection_rate < 1,
  bench ? `baseline ${bt.address_errors_detected}/${bt.address_errors_injected}, mvp ${mt.address_errors_detected}/${mt.address_errors_injected}` : undefined
);
check(
  "benchmark: MVP reduces privacy exposures and visibility misunderstandings",
  !!bench && mt.privacy_exposure_choices < bt.privacy_exposure_choices && mt.visibility_misunderstandings < bt.visibility_misunderstandings,
  bench ? `exposures ${bt.privacy_exposure_choices}→${mt.privacy_exposure_choices}, misunderstandings ${bt.visibility_misunderstandings}→${mt.visibility_misunderstandings}` : undefined
);
check(
  "site serves the benchmark copy and has a benchmark section",
  existsSync(benchSitePath) && existsSync(benchPath) && readFileSync(benchSitePath, "utf8") === readFileSync(benchPath, "utf8") && readFileSync(resolve(ROOT, "site/index.html"), "utf8").includes('id="benchmark"')
);
out.benchmark = bench
  ? { schema: bench.schema, disclosure: bench.disclosure, totals: bench.totals, scenarios: bench.scenarios.map((s) => ({ id: s.id, title: s.title })) }
  : null;

out.failed = failed;
mkdirSync(resolve(ROOT, "evidence"), { recursive: true });
writeFileSync(resolve(ROOT, "evidence/anoma-sdk-check.json"), JSON.stringify(out, null, 2) + "\n");
console.log(`\nchecks: ${out.checks.length - failed}/${out.checks.length} passed`);
console.log("evidence/anoma-sdk-check.json written");
process.exit(failed ? 1 : 0);
