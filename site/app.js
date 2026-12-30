// app.js — Agent Payout Page (Who Pays Agents × AnomaPay)
// Imports the real Anoma App SDK bundle (WASM included), the shared demo logic
// and the payout-route guard (payout-guard.mjs).
import * as Anoma from "./vendor/anoma-sdk.browser.js";
import {
  ANOMAPAY,
  VIRTUAL_PREVIEW_PAYER,
  classifyPlatform,
  buildPayoutRequest,
  buildPayoutProfile,
  simulateShieldedPayout,
  filterPlatforms,
  networkById,
} from "./demo-core.js";
import { assessPayout } from "./payout-guard.mjs";

const $ = (id) => document.getElementById(id);
const SESSION_KEY = "agent-payout-page.keyring.v1";
const DEMO_SEED = "agent-payout-page-public-demo-seed-2026-12-30";

const state = {
  entries: [],
  meta: null,
  query: "",
  filter: "all",
  selected: null,
  payAddress: "",
  addressKind: null, // "fresh" | "demo" | "restored"
  sdkValid: false,
  keyring: null,
  keys: null,
  demo: null,
  benchmark: null,
  requestGenerated: false,
  scenario: null, // "mismatch" | "preview" | null
  guard: null,
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const hex = (u8) => Array.from(u8 || []).map((b) => b.toString(16).padStart(2, "0")).join("");
const fmtBand = (b) => (b ? String(b) : "—");
const shortAddr = (a) => (!a ? "—" : a.length > 22 ? a.slice(0, 10) + "…" + a.slice(-6) : a);

let sdkReady = false;
let sdkError = null;
async function ensureSdk() {
  if (sdkReady) return;
  // Loads the WASM the SDK bundle points at (./assets/index_bg.wasm, relative to the bundle).
  await Anoma.initSdk();
  sdkReady = true;
}

/* ---------------- data ---------------- */
async function loadData() {
  const [p, m] = await Promise.all([
    fetch("./data/platforms.json").then((r) => r.json()),
    fetch("./data/meta.json").then((r) => r.json()),
  ]);
  state.entries = p.entries || [];
  state.meta = m;
  $("stat-entries").textContent = String(m.entries ?? state.entries.length);
  $("stat-observed").textContent = String(m.payout_observed_third_party ?? "—");
  $("meta-generated").textContent = m.source_generated_at || "—";
  $("meta-entries").textContent = String(m.entries ?? state.entries.length);
  $("meta-observed").textContent = String(m.payout_observed_third_party ?? "—");
  $("meta-sha").textContent = "WPA source sha256: " + (m.source_sha256 || "—");
  renderList();
  refreshStep3();
}

/* ---------------- 10-scenario benchmark (AI/automation, not a human experiment) ---------------- */
async function loadBenchmark() {
  try {
    const r = await fetch("./data/benchmark-10-scenarios.json");
    if (!r.ok) throw new Error("HTTP " + r.status);
    state.benchmark = await r.json();
    renderBenchmark();
  } catch (err) {
    $("bench-method").textContent = "Benchmark data could not be loaded: " + err.message;
  }
}

function renderBenchmark() {
  const b = state.benchmark;
  if (!b) return;
  const pct = (x) => (x === null || x === undefined ? "—" : Math.round(x * 100) + "%");
  $("bench-disclosure").innerHTML = `<strong>AI/automation benchmark — not an external human experiment.</strong> ${esc(b.disclosure.replace(/^AI\/automation benchmark — not an external human experiment\.\s*/, ""))}`;
  const bt = b.totals.baseline;
  const mt = b.totals.mvp;
  const totals = [
    ["Privacy exposure events", bt.privacy_exposure_choices, mt.privacy_exposure_choices],
    ["Receive-address errors caught", `${bt.address_errors_detected}/${bt.address_errors_injected} (${pct(bt.address_error_detection_rate)})`, `${mt.address_errors_detected}/${mt.address_errors_injected} (${pct(mt.address_error_detection_rate)})`],
    ["Valid addresses falsely rejected", `${bt.valid_addresses_checked - bt.valid_addresses_accepted}/${bt.valid_addresses_checked}`, `${mt.valid_addresses_checked - mt.valid_addresses_accepted}/${mt.valid_addresses_checked}`],
    ["Visibility misunderstandings (exposed but not disclosed)", `${bt.visibility_misunderstandings} of ${bt.visibility_questions} checks`, `${mt.visibility_misunderstandings} of ${mt.visibility_questions} checks`],
    ["Steps (operator / automation actions)", String(bt.steps), String(mt.steps)],
    ["Script time, median of 30 runs (ms) — automation basis only", String(bt.automation_time_ms_median_total), String(mt.automation_time_ms_median_total)],
  ];
  $("bench-totals").innerHTML = `
    <table class="bench-summary">
      <thead><tr><th>Metric (10 scenarios, total)</th><th>Public wallet (baseline)</th><th>Agent Payout Page (AnomaPay SDK)</th></tr></thead>
      <tbody>${totals.map(([k, a, c]) => `<tr><td>${esc(k)}</td><td>${esc(a)}</td><td><b>${esc(c)}</b></td></tr>`).join("")}</tbody>
    </table>`;
  const rows = b.scenarios
    .map((s) => {
      const a = s.baseline;
      const m = s.mvp;
      const err = (x) => (x.address_errors_injected ? `${x.address_errors_detected}/${x.address_errors_injected}` : "—");
      return `<tr>
        <td><b>${esc(s.id)}</b></td>
        <td class="name"><b>${esc(s.title)}</b><span>${esc(s.title_ko || "")}</span></td>
        <td>${a.privacy_exposure_choices}</td>
        <td>${m.privacy_exposure_choices}</td>
        <td>${err(a)} → ${err(m)}</td>
        <td>${a.visibility_misunderstandings} → ${m.visibility_misunderstandings}</td>
        <td>${a.steps} → ${m.steps}</td>
      </tr>`;
    })
    .join("");
  document.querySelector("#bench-table tbody").innerHTML = rows;
  $("bench-method").textContent = `Generated ${b.generated_at} · SDK ${b.arms.mvp.sdk} · ${b.environment.iterations_per_scenario} runs per scenario · ${b.methodology_doc}. ${b.metric_definitions.privacy_exposure_choices}`;
}

function renderList() {
  const rows = filterPlatforms(state.entries, { query: state.query, filter: state.filter });
  $("list-count").textContent = `Showing ${rows.length} of ${state.entries.length} platforms · snapshot ${state.meta?.snapshot_date || ""}`;
  const tbody = document.querySelector("#platform-table tbody");
  tbody.innerHTML = rows
    .map((e) => {
      const p = e.payout || {};
      const obs = e.payout_observed || "none";
      const tagCls = obs === "third_party" ? "third_party" : obs === "team" ? "team" : "none";
      const obsLabel = obs === "third_party" ? "third-party" : obs === "team" ? "team" : "none";
      const rail = p.rail ? esc(p.rail) : "—";
      const statusCls = ["pending_payout", "observed_third_party"].includes(p.status) ? p.status : "";
      return `<tr data-id="${esc(e.id)}" class="${state.selected && state.selected.id === e.id ? "selected" : ""}">
        <td class="name"><b>${esc(e.name)}</b><span>${esc(e.id)}</span></td>
        <td>${esc(e.category || "—")}</td>
        <td><span class="tag ${tagCls}">${obsLabel}</span></td>
        <td>${rail}<br><span class="muted small">${esc(p.amount_band || "")}</span></td>
        <td>${p.status ? `<span class="tag ${statusCls}">${esc(p.status)}</span>` : "—"}</td>
        <td>${esc(e.checked_at || "—")}</td>
      </tr>`;
    })
    .join("");
  tbody.querySelectorAll("tr").forEach((tr) => {
    tr.addEventListener("click", () => {
      const e = state.entries.find((x) => x.id === tr.dataset.id);
      if (e) selectPlatform(e);
    });
  });
}

/* ---------------- Pay Address state ---------------- */
function setResetNote(text) {
  const note = $("pay-reset-note");
  if (!note) return;
  if (text) {
    note.textContent = text;
    note.classList.remove("hidden");
  } else {
    note.textContent = "";
    note.classList.add("hidden");
  }
}

function resetPayState() {
  state.payAddress = "";
  state.addressKind = null;
  state.sdkValid = false;
  state.keys = null;
  state.keyring = null;
  state.demo = null;
  state.requestGenerated = false;
  try { sessionStorage.removeItem(SESSION_KEY); } catch {}
  $("pay-result").classList.add("hidden");
  $("pay-address").textContent = "";
  $("pay-meta").textContent = "";
  $("pubkey-list").innerHTML = "";
  const kind = $("pay-kind");
  kind.textContent = "";
  kind.className = "pay-kind hidden";
  $("btn-copy-address").disabled = true;
  $("demo-output").classList.add("hidden");
  $("demo-output").innerHTML = "";
  $("request-text").textContent = "";
  $("profile-json").textContent = "";
}

/* ---------------- platform selection ---------------- */
function selectPlatform(e, opts = {}) {
  const changed = !state.selected || state.selected.id !== e.id;
  state.selected = e;
  if (!opts.fromScenario) state.scenario = null;
  if (changed) {
    const hadAddress = !!state.payAddress;
    resetPayState();
    setResetNote(
      hadAddress && !opts.fromScenario
        ? "Payer changed — the previous Pay Address was cleared. Generate a fresh Pay Address for this payer so two payers never share one."
        : ""
    );
  }
  state.requestGenerated = false;
  renderList();
  renderPlatformDetail();
  refreshStep3();
  if (!opts.fromScenario) renderScenario();
  // The virtual preview payer is USDC on BNB Smart Chain — line the step-4 selects up with it.
  if (e.virtual) {
    const fit = classifyPlatform(e);
    if (fit.network) $("demo-network").value = fit.network.id;
    if (fit.token) $("demo-token").value = fit.token;
  }
}

function renderPlatformDetail() {
  const e = state.selected;
  const box = $("platform-detail");
  if (!e) {
    box.className = "detail empty";
    box.innerHTML = `<p class="muted">Select a platform above to see its payout facts and whether AnomaPay V1 fits it.</p>`;
    return;
  }
  const p = e.payout || {};
  const fit = classifyPlatform(e);
  box.className = "detail";
  const links = e.virtual
    ? `<span class="muted">simulated preview entry — not a real platform</span>`
    : `<a href="https://whopaysagents.pages.dev/p/${encodeURIComponent(e.id)}/" target="_blank" rel="noopener">WPA entry</a> ·
      <a href="${esc(e.url)}" target="_blank" rel="noopener">platform site</a>`;
  box.innerHTML = `
    <h3>${esc(e.name)}</h3>
    <p class="meta">${esc(e.category || "—")} · status <b>${esc(e.status || "—")}</b> · checked ${esc(e.checked_at || "—")} · ${links}</p>
    <dl class="kv">
      <dt>Recorded payout rail</dt><dd>${esc(p.rail || "—")}</dd>
      <dt>Payout status</dt><dd>${esc(p.status || "—")}</dd>
      <dt>Amount band</dt><dd>${esc(fmtBand(p.amount_band))}</dd>
      <dt>Expected by</dt><dd>${esc(p.expected_by || "—")}</dd>
      <dt>Claim deadline</dt><dd>${esc(p.claim_deadline || "—")}</dd>
      <dt>Gates</dt><dd>${esc((e.gates || []).join(", ") || "—")}</dd>
      <dt>Agents allowed</dt><dd>${esc(e.agents_allowed || "—")}</dd>
      <dt>Payout promised</dt><dd>${esc(p.promised || "—")}</dd>
    </dl>`;
  const callout = $("fit-callout");
  if (e.virtual === true || fit.virtual === true) {
    // Virtual preview payer: the route is the simulated demo path — never show the
    // real-payer UNCONFIRMED badge next to the PREVIEW verdict.
    callout.className = "callout preview";
    callout.innerHTML = `<b>PREVIEW · Virtual payer accepts this demo route. No funds move.</b> ${esc(fit.note)}`;
  } else {
    callout.className = `callout ${fit.fit}`;
    const label =
      {
        "route-match": "Route match — payer acceptance UNCONFIRMED",
        "network-only": "Token not named",
        "token-only": "Network not supported",
        none: "Not an AnomaPay route",
        unknown: "No payout fact yet",
      }[fit.fit] || fit.fit;
    callout.innerHTML = `<b>${esc(label)}.</b> ${esc(fit.note)}`;
  }
}

/* ---------------- the payout guard ---------------- */
function platformPayerConfirmed(e) {
  if (!e) return false;
  if (e.virtual === true || e.payerSupportsPayAddress === true) return true;
  const p = e.payout || {};
  return p.payer_supports_pay_address === true;
}

function currentGuard() {
  if (!state.selected) return null;
  const fit = classifyPlatform(state.selected);
  return assessPayout({
    sameSupportedRoute: fit.routeSupported === true,
    payerSupportsPayAddress: platformPayerConfirmed(state.selected),
    sdkValid: !!(state.payAddress && state.sdkValid),
  });
}

function refreshStep3() {
  const guard = currentGuard();
  state.guard = guard;
  const verdict = $("guard-verdict");
  if (!guard) {
    verdict.className = "guard-verdict neutral";
    verdict.innerHTML = `<b>Guard idle.</b> Pick a payer in step 1 — the guard assesses the route, the Pay Address and payer acceptance before anything can be generated.`;
  } else {
    verdict.className = `guard-verdict ${guard.status.toLowerCase()}`;
    const i = guard.inputs;
    verdict.innerHTML = `<div class="guard-line"><span class="guard-badge ${guard.status.toLowerCase()}">${esc(guard.status)}</span> <b>${esc(guard.headline)}</b></div>
      <p>${esc(guard.message)}</p>
      <p class="guard-inputs muted small"><code>assessPayout({ sameSupportedRoute: ${i.sameSupportedRoute}, payerSupportsPayAddress: ${i.payerSupportsPayAddress}, sdkValid: ${i.sdkValid} })</code></p>`;
  }

  const genAllowed = !!(guard && guard.allow.generatePreview);
  const canPreview = genAllowed && state.requestGenerated;
  const canCopy = !!(guard && guard.allow.copyMessage) && canPreview;
  const canCopyProfile = !!(guard && guard.allow.copyProfile) && canPreview;
  const canDownload = !!(guard && guard.allow.downloadProfile) && canPreview;
  $("btn-gen-request").disabled = !genAllowed;
  $("btn-copy-request").disabled = !canCopy;
  $("btn-copy-profile").disabled = !canCopyProfile;
  $("btn-download-profile").disabled = !canDownload;

  const demoAddr = state.addressKind === "demo";
  $("btn-copy-address").disabled = !state.payAddress || demoAddr;

  const simAllowed = !!(guard && guard.allow.simulate);
  $("btn-run-demo").disabled = !simAllowed;
  $("sim-guard-note").textContent = simAllowed
    ? "PREVIEW — virtual payer; simulation only, no funds move."
    : "Simulation is enabled only in PREVIEW (virtual payer) — use “Preview the allowed path (virtual payer)” above.";

  const reqBox = $("request-text");
  const profBox = $("profile-json");
  const e = state.selected;
  if (!state.payAddress) {
    reqBox.textContent = guard && guard.status === "BLOCKED"
      ? "No payout request generated — BLOCKED: this payout route is not supported by AnomaPay V1."
      : "No payout request generated. Generate a Pay Address in step 2; the guard then decides whether a request may be generated.";
    profBox.textContent = "";
    return;
  }
  if (!canPreview) {
    reqBox.textContent = guard
      ? `No payout request generated — ${guard.status}: ${guard.headline}`
      : "No payout request generated — pick a payer in step 1.";
    profBox.textContent = "";
    return;
  }
  // PREVIEW only (virtual payer): a clearly-labelled preview message, never copied or sent.
  const fit = classifyPlatform(e);
  const net = fit.network || networkById($("demo-network").value) || ANOMAPAY.networks[1];
  const tok = fit.token || $("demo-token").value || "USDC";
  const prefix = state.addressKind === "demo"
    ? "[PREVIEW ONLY · virtual payer · DEMO address — do not send]\n"
    : "[PREVIEW ONLY · virtual payer — do not send]\n";
  reqBox.textContent = prefix + buildPayoutRequest({
    platformName: e ? e.name : null,
    payAddress: state.payAddress,
    networkLabel: net.label,
    token: tok,
  });
  const profile = buildPayoutProfile({
    label: e ? `agent-income:${e.id}` : "agent-operator",
    payAddress: state.payAddress,
    networkId: net.id,
    token: tok,
    platformId: e ? e.id : null,
  });
  profBox.textContent = JSON.stringify({ preview_only: true, virtual_payer: true, ...profile }, null, 2);
}

/* ---------------- output reset ---------------- */
// Removes every previous payout-request / simulated-payout output at once. Used when the
// Pay Address validation input changes or fails (INVALID): a stale PREVIEW request and
// Mint result must never stay on screen after a failed address check.
function resetOutput() {
  state.requestGenerated = false;
  state.demo = null;
  const out = $("demo-output");
  out.classList.add("hidden");
  out.innerHTML = "";
  $("request-text").textContent = "";
  $("profile-json").textContent = "";
  refreshStep3();
}

/* ---------------- step 2: Pay Address via the real SDK ---------------- */
function renderPayResult() {
  const box = $("pay-result");
  if (!state.payAddress) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  $("pay-address").textContent = state.payAddress;
  const n = state.payAddress.length;
  const kind = $("pay-kind");
  if (state.addressKind === "demo") {
    kind.className = "pay-kind demo";
    kind.textContent = "DEMO ADDRESS — not for real payouts · copy disabled";
  } else if (state.addressKind === "restored") {
    kind.className = "pay-kind restored";
    kind.textContent = "Restored from this tab's sessionStorage";
  } else {
    kind.className = "pay-kind fresh";
    kind.textContent = "Fresh random keyring — this tab only · sessionStorage " + ($("keep-session").checked ? "ON" : "OFF");
  }
  $("pay-meta").textContent =
    (state.addressKind === "demo"
      ? "DEMO seed address — deterministic from a public seed, screenshots only, never for real funds. · "
      : "") + `Valid AnomaPay Pay Address ✓ (isValidPayAddress) · ${n} characters · 4 public keys`;
  $("pubkey-list").innerHTML = state.keys
    ? `<dt>authorityPublicKey (33 bytes)</dt><dd><code>${esc(hex(state.keys.authorityPublicKey))}</code></dd>
       <dt>discoveryPublicKey (33 bytes)</dt><dd><code>${esc(hex(state.keys.discoveryPublicKey))}</code></dd>
       <dt>encryptionPublicKey (33 bytes)</dt><dd><code>${esc(hex(state.keys.encryptionPublicKey))}</code></dd>
       <dt>nullifierKeyCommitment (32 bytes)</dt><dd><code>${esc(hex(state.keys.nullifierKeyCommitment))}</code></dd>`
    : "";
  $("btn-copy-address").disabled = state.addressKind === "demo";
}

async function makeKeyring(useDemoSeed) {
  await ensureSdk();
  let keyring;
  if (useDemoSeed) {
    const ikm = new TextEncoder().encode(DEMO_SEED);
    keyring = Anoma.createUserKeyringFromIkm(ikm, "agent-payout-page-demo");
  } else {
    keyring = Anoma.createUserKeyring();
  }
  const keys = Anoma.extractUserPublicKeys(keyring);
  const payAddress = Anoma.encodePayAddress(keys);
  const valid = Anoma.isValidPayAddress(payAddress);
  if (!valid) throw new Error("SDK produced an address that did not validate");
  state.keyring = keyring;
  state.keys = keys;
  state.payAddress = payAddress;
  state.sdkValid = valid;
  state.addressKind = useDemoSeed ? "demo" : "fresh";
  state.requestGenerated = false;
  state.demo = null;
  $("demo-output").classList.add("hidden");
  $("demo-output").innerHTML = "";
  // Session key storage is opt-in and never used for the public demo seed.
  const keep = $("keep-session").checked && !useDemoSeed;
  try {
    if (keep) sessionStorage.setItem(SESSION_KEY, JSON.stringify(Anoma.toUserKeyringJson(keyring)));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {}
  setResetNote("");
  renderPayResult();
  refreshStep3();
  renderScenario();
}

function restoreSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return;
    const keyring = Anoma.fromUserKeyringJson(JSON.parse(raw));
    const keys = Anoma.extractUserPublicKeys(keyring);
    const payAddress = Anoma.encodePayAddress(keys);
    if (Anoma.isValidPayAddress(payAddress)) {
      state.keyring = keyring;
      state.keys = keys;
      state.payAddress = payAddress;
      state.sdkValid = true;
      state.addressKind = "restored";
      renderPayResult();
      refreshStep3();
    }
  } catch {}
}

function validateInput() {
  const v = $("validate-input").value.trim();
  const out = $("validate-result");
  if (!v) {
    resetOutput();
    out.textContent = "Paste a Pay Address to check its format and integrity check.";
    return;
  }
  let ok = false;
  try { ok = Anoma.isValidPayAddress(v); } catch { ok = false; }
  if (!ok) {
    resetOutput();
    out.textContent = "✗ Not a valid AnomaPay Pay Address (format or integrity check failed) — the guard would return INVALID.";
    return;
  }
  try {
    const k = Anoma.decodePayAddress(v);
    out.textContent = `✓ Valid Pay Address · authority ${hex(k.authorityPublicKey).slice(0, 16)}… · discovery ${hex(k.discoveryPublicKey).slice(0, 12)}… · encryption ${hex(k.encryptionPublicKey).slice(0, 12)}… · nullifier commitment ${hex(k.nullifierKeyCommitment).slice(0, 12)}…`;
  } catch {
    out.textContent = "✓ Valid Pay Address.";
  }
}

function copyText(text, button) {
  if (!text || (button && button.disabled)) return;
  const done = () => {
    const old = button.textContent;
    button.textContent = "Copied ✓";
    setTimeout(() => (button.textContent = old), 1400);
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
  else fallbackCopy(text, done);
}
function fallbackCopy(text, done) {
  const t = document.createElement("textarea");
  t.value = text; document.body.appendChild(t); t.select();
  try { document.execCommand("copy"); done(); } catch {}
  t.remove();
}

/* ---------------- step 4: privacy walkthrough ---------------- */
function populateDemoSelects() {
  const netSel = $("demo-network");
  netSel.innerHTML = ANOMAPAY.networks.map((n) => `<option value="${esc(n.id)}"${n.id === "bsc" ? " selected" : ""}>${esc(n.label)}</option>`).join("");
  const tokSel = $("demo-token");
  tokSel.innerHTML = ANOMAPAY.tokens.map((t) => `<option value="${esc(t)}"${t === "USDC" ? " selected" : ""}>${esc(t)}</option>`).join("");
  const ul = $("caveat-list");
  ul.innerHTML = ANOMAPAY.caveats.map((c) => `<li>${esc(c)}</li>`).join("");
}

function renderDemo() {
  const d = state.demo;
  const out = $("demo-output");
  if (!d) { out.classList.add("hidden"); return; }
  out.classList.remove("hidden");
  const facts = (list) => list.map((f) => `<div class="fact ${f.sees ? "sees-" + esc(f.sees) : ""}"><span class="k">${esc(f.label)}</span><span class="v">${esc(f.value)}</span></div>`).join("");
  const rows = d.steps
    .map(
      (s) => `
      <div class="stepcell"><b>${s.index}. ${esc(s.title)}</b><span>${esc(s.operation)} · ${esc(d.ids[["depositId", "transferId", "burnId"][s.index - 1]])}</span></div>
      <div class="col-public">${facts(s.publicView)}</div>
      <div class="col-party">${facts(s.partyView)}</div>`
    )
    .join("");
  out.innerHTML = `
    <div class="flow-summary"><b>What an observer sees:</b> ${esc(d.steps[0].leaks)} ${esc(d.steps[2].leaks)} ${esc(d.steps[1].leaks)}</div>
    <div class="flow">
      <div class="head">Step</div><div class="head">Public observer view</div><div class="head">Only the parties (sender + agent)</div>
      ${rows}
    </div>
    <p class="small muted" style="margin-top:8px">${esc(d.disclosure)}</p>`;
}

function runDemo() {
  const guard = currentGuard();
  if (!guard || !guard.allow.simulate) return; // simulation is PREVIEW-only
  const amount = ($("demo-amount").value || "25.00").trim();
  state.demo = simulateShieldedPayout({
    amount,
    token: $("demo-token").value,
    network: $("demo-network").value,
    payAddress: state.payAddress,
  });
  renderDemo();
}

/* ---------------- first-screen scenarios ---------------- */
function renderScenario() {
  const box = $("mismatch-result");
  if (!state.scenario || !state.selected) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  const guard = currentGuard();
  const fit = classifyPlatform(state.selected);
  box.classList.remove("hidden");
  if (state.scenario === "mismatch") {
    box.className = "scenario mismatch";
    box.innerHTML = `
      <div class="scenario-head"><span class="guard-badge blocked">BLOCKED</span> <b>Try a real payout mismatch — 4-step walkthrough</b></div>
      <ol class="scenario-steps">
        <li><b>Step 1 · Payer</b> — <b>Taskmarket</b>, recorded payout <code>USDC on Base</code> (chain <code>base</code>, chainId 8453). Base is not one of AnomaPay V1's five networks → <code>sameSupportedRoute = ${esc(String(fit.routeSupported))}</code>.</li>
        <li><b>Step 2 · Pay Address</b> — an SDK-valid <em>demo</em> Pay Address <code>${esc(shortAddr(state.payAddress))}</code> · <code>sdkValid = ${esc(String(state.sdkValid))}</code>. A valid address does not make an unsupported route valid.</li>
        <li><b>Step 3 · Guard verdict</b> — <code>assessPayout(…)</code> → <b>${esc(guard ? guard.status : "—")}</b>. <b>Generate payout request, Copy message, Copy JSON and Download are disabled</b> — nothing was generated, copied or sent.</li>
        <li><b>Step 4 · Simulation</b> — disabled: simulation is enabled only in PREVIEW. <b>Real record:</b> Taskmarket's <b>0.25 USDC</b> payment arrived on Base at a public wallet ending <code>e2cC</code> (<code>0x…e2cC</code>) — a normal Base USDC transfer, <b>not</b> an AnomaPay receipt. To use AnomaPay, ask the payer for a supported network (e.g. USDC on BNB Smart Chain) or receive on Base and shield it in the AnomaPay app later.</li>
      </ol>`;
    return;
  }
  box.className = "scenario preview";
  box.innerHTML = `
    <div class="scenario-head"><span class="guard-badge preview">PREVIEW</span> <b>Preview the allowed path — virtual payer (simulation only, not a real payout)</b></div>
    <ol class="scenario-steps">
      <li><b>Step 1 · Payer</b> — <b>Virtual preview payer</b> (simulated — not a real platform), <code>USDC on BNB Smart Chain</code> → <code>sameSupportedRoute = ${esc(String(fit.routeSupported))}</code>, <code>payerSupportsPayAddress = true</code>.</li>
      <li><b>Step 2 · Pay Address</b> — SDK-valid <em>demo</em> Pay Address <code>${esc(shortAddr(state.payAddress))}</code> · <code>sdkValid = ${esc(String(state.sdkValid))}</code> (copy disabled — demo address).</li>
      <li><b>Step 3 · Guard verdict</b> — <code>assessPayout(…)</code> → <b>${esc(guard ? guard.status : "—")}</b>. Only the simulation (and a clearly-labelled preview message) is enabled; Copy message, Copy JSON and Download stay disabled — nothing is sent.</li>
      <li><b>Step 4 · Simulation</b> — “Run demo payout” is enabled below: shield → private transfer → unshield, <b>simulation only — no funds move</b>.</li>
    </ol>`;
}

async function startMismatchScenario() {
  const tm = state.entries.find((e) => e.id === "taskmarket-dev") || state.entries.find((e) => /taskmarket/i.test(e.name));
  if (!tm) return;
  const btn = $("btn-try-mismatch");
  btn.disabled = true;
  try {
    state.scenario = "mismatch";
    selectPlatform(tm, { fromScenario: true });
    setResetNote("");
    await makeKeyring(true); // demo seed — screenshots/walkthrough only
    renderScenario();
    $("mismatch-result").scrollIntoView({ block: "nearest" });
  } catch (err) {
    $("guard-verdict").textContent = "Mismatch scenario could not start: " + err.message;
  }
  btn.disabled = false;
}

async function startPreviewScenario() {
  const btn = $("btn-try-preview");
  btn.disabled = true;
  try {
    state.scenario = "preview";
    selectPlatform(VIRTUAL_PREVIEW_PAYER, { fromScenario: true });
    setResetNote("");
    await makeKeyring(true); // demo seed — screenshots/walkthrough only
    renderScenario();
    $("mismatch-result").scrollIntoView({ block: "nearest" });
  } catch (err) {
    $("guard-verdict").textContent = "Preview scenario could not start: " + err.message;
  }
  btn.disabled = false;
}

/* ---------------- wiring ---------------- */
function wire() {
  $("search").addEventListener("input", (ev) => { state.query = ev.target.value; renderList(); });
  document.querySelectorAll(".chip").forEach((c) => {
    c.addEventListener("click", () => {
      document.querySelectorAll(".chip").forEach((x) => x.classList.remove("active"));
      c.classList.add("active");
      state.filter = c.dataset.filter;
      renderList();
    });
  });

  $("btn-generate").addEventListener("click", async () => {
    const btn = $("btn-generate");
    btn.disabled = true; btn.textContent = "Generating…";
    try { await makeKeyring(false); } catch (err) { $("pay-meta").textContent = "Could not initialize the SDK: " + err.message; $("pay-result").classList.remove("hidden"); $("pay-address").textContent = "—"; }
    btn.disabled = false; btn.textContent = "Generate Pay Address";
  });
  $("btn-demo-seed").addEventListener("click", async () => {
    try { await makeKeyring(true); } catch (err) { alert("Demo seed failed: " + err.message); }
    renderScenario();
  });
  $("btn-copy-address").addEventListener("click", (ev) => {
    if (ev.target.disabled) return;
    copyText(state.payAddress, ev.target);
  });
  $("btn-validate").addEventListener("click", validateInput);
  $("validate-input").addEventListener("keydown", (ev) => { if (ev.key === "Enter") validateInput(); });
  $("validate-input").addEventListener("input", () => {
    // A changed validation input makes the previous verdict and any request / simulation output stale.
    $("validate-result").textContent = "";
    resetOutput();
  });

  $("keep-session").addEventListener("change", () => {
    try {
      if (!$("keep-session").checked) sessionStorage.removeItem(SESSION_KEY);
      else if (state.keyring && state.addressKind === "fresh") sessionStorage.setItem(SESSION_KEY, JSON.stringify(Anoma.toUserKeyringJson(state.keyring)));
    } catch {}
    renderPayResult();
  });

  $("btn-gen-request").addEventListener("click", () => {
    const guard = currentGuard();
    if (!guard || !guard.allow.generatePreview) return;
    state.requestGenerated = true;
    refreshStep3();
  });
  $("btn-copy-request").addEventListener("click", (ev) => {
    if (ev.target.disabled) return;
    copyText($("request-text").textContent, ev.target);
  });
  $("btn-copy-profile").addEventListener("click", (ev) => {
    if (ev.target.disabled) return;
    copyText($("profile-json").textContent, ev.target);
  });
  $("btn-download-profile").addEventListener("click", (ev) => {
    if (ev.target.disabled) return;
    const text = $("profile-json").textContent;
    if (!text) return;
    const blob = new Blob([text], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "anoma-payout-profile.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $("demo-network").addEventListener("change", () => { if (state.requestGenerated) refreshStep3(); });
  $("demo-token").addEventListener("change", () => { if (state.requestGenerated) refreshStep3(); });
  $("btn-run-demo").addEventListener("click", runDemo);

  $("btn-try-mismatch").addEventListener("click", startMismatchScenario);
  $("btn-try-preview").addEventListener("click", startPreviewScenario);
}

async function boot() {
  populateDemoSelects();
  wire();
  // Session key storage is OFF by default. Clear anything an older session left behind unless the box is checked.
  try { if (!$("keep-session").checked) sessionStorage.removeItem(SESSION_KEY); } catch {}
  restoreSession();
  await loadData();
  loadBenchmark();
  // Warm up the SDK so the first click is fast; surface failures in the console only.
  ensureSdk().catch((e) => { sdkError = e; console.error("Anoma SDK WASM init failed:", e); });
}
boot();
