// app.js — Agent Payout Page (Who Pays Agents × AnomaPay)
// Imports the real Anoma App SDK bundle (WASM included) and the shared demo logic.
import * as Anoma from "./vendor/anoma-sdk.browser.js";
import {
  ANOMAPAY,
  classifyPlatform,
  buildPayoutRequest,
  buildPayoutProfile,
  simulateShieldedPayout,
  filterPlatforms,
  networkById,
} from "./demo-core.js";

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
  keyring: null,
  keys: null,
  demo: null,
  benchmark: null,
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const hex = (u8) => Array.from(u8 || []).map((b) => b.toString(16).padStart(2, "0")).join("");
const fmtBand = (b) => (b ? String(b) : "—");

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

function selectPlatform(e) {
  state.selected = e;
  renderList();
  renderPlatformDetail();
  renderHandoff();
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
  box.innerHTML = `
    <h3>${esc(e.name)}</h3>
    <p class="meta">${esc(e.category || "—")} · status <b>${esc(e.status || "—")}</b> · checked ${esc(e.checked_at || "—")} ·
      <a href="https://whopaysagents.pages.dev/p/${encodeURIComponent(e.id)}/" target="_blank" rel="noopener">WPA entry</a> ·
      <a href="${esc(e.url)}" target="_blank" rel="noopener">platform site</a></p>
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
  callout.className = `callout ${fit.fit}`;
  const label = { direct: "Direct fit", "network-only": "Check the token", "token-only": "Ask for a supported network", none: "Not a direct fit", unknown: "No payout fact yet" }[fit.fit];
  callout.innerHTML = `<b>${esc(label)}.</b> ${esc(fit.note)}`;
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
  $("pay-meta").textContent = `Valid AnomaPay Pay Address ✓ (isValidPayAddress) · ${n} characters · 4 public keys`;
  $("pubkey-list").innerHTML = state.keys
    ? `<dt>authorityPublicKey (33 bytes)</dt><dd><code>${esc(hex(state.keys.authorityPublicKey))}</code></dd>
       <dt>discoveryPublicKey (33 bytes)</dt><dd><code>${esc(hex(state.keys.discoveryPublicKey))}</code></dd>
       <dt>encryptionPublicKey (33 bytes)</dt><dd><code>${esc(hex(state.keys.encryptionPublicKey))}</code></dd>
       <dt>nullifierKeyCommitment (32 bytes)</dt><dd><code>${esc(hex(state.keys.nullifierKeyCommitment))}</code></dd>`
    : "";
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
  if (!Anoma.isValidPayAddress(payAddress)) throw new Error("SDK produced an address that did not validate");
  state.keyring = keyring;
  state.keys = keys;
  state.payAddress = payAddress;
  if ($("keep-session").checked) {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(Anoma.toUserKeyringJson(keyring)));
    } catch {}
  } else {
    try { sessionStorage.removeItem(SESSION_KEY); } catch {}
  }
  renderPayResult();
  renderHandoff();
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
      renderPayResult();
      renderHandoff();
    }
  } catch {}
}

function validateInput() {
  const v = $("validate-input").value.trim();
  const out = $("validate-result");
  if (!v) { out.textContent = "Paste a Pay Address to check its format and integrity check."; return; }
  let ok = false;
  try { ok = Anoma.isValidPayAddress(v); } catch { ok = false; }
  if (!ok) {
    out.textContent = "✗ Not a valid AnomaPay Pay Address (format or integrity check failed).";
    return;
  }
  try {
    const k = Anoma.decodePayAddress(v);
    out.textContent = `✓ Valid Pay Address · authority ${hex(k.authorityPublicKey).slice(0, 16)}… · discovery ${hex(k.discoveryPublicKey).slice(0, 12)}… · encryption ${hex(k.encryptionPublicKey).slice(0, 12)}… · nullifier commitment ${hex(k.nullifierKeyCommitment).slice(0, 12)}…`;
  } catch {
    out.textContent = "✓ Valid Pay Address.";
  }
}

/* ---------------- step 3: handoff ---------------- */
function renderHandoff() {
  const e = state.selected;
  const fit = e ? classifyPlatform(e) : null;
  const net = (fit && fit.network) || networkById($("demo-network")?.value || "bsc") || ANOMAPAY.networks[1];
  const tok = (fit && fit.token) || $("demo-token")?.value || "USDC";
  const reqBox = $("request-text");
  const profBox = $("profile-json");
  if (!state.payAddress) {
    reqBox.textContent = "Generate a Pay Address first.";
    profBox.textContent = "";
    return;
  }
  reqBox.textContent = buildPayoutRequest({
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
  profBox.textContent = JSON.stringify(profile, null, 2);
}

function copyText(text, button) {
  if (!text) return;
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
  const amount = ($("demo-amount").value || "25.00").trim();
  state.demo = simulateShieldedPayout({
    amount,
    token: $("demo-token").value,
    network: $("demo-network").value,
    payAddress: state.payAddress,
  });
  renderDemo();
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
  });
  $("btn-copy-address").addEventListener("click", (ev) => copyText(state.payAddress, ev.target));
  $("btn-validate").addEventListener("click", validateInput);
  $("validate-input").addEventListener("keydown", (ev) => { if (ev.key === "Enter") validateInput(); });

  $("btn-copy-request").addEventListener("click", (ev) => copyText($("request-text").textContent, ev.target));
  $("btn-copy-profile").addEventListener("click", (ev) => copyText($("profile-json").textContent, ev.target));
  $("btn-download-profile").addEventListener("click", () => {
    const text = $("profile-json").textContent;
    if (!text) return;
    const blob = new Blob([text], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "anoma-payout-profile.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $("demo-network").addEventListener("change", renderHandoff);
  $("demo-token").addEventListener("change", renderHandoff);
  $("btn-run-demo").addEventListener("click", runDemo);
}

async function boot() {
  populateDemoSelects();
  wire();
  restoreSession();
  await loadData();
  loadBenchmark();
  // Warm up the SDK so the first click is fast; surface failures in the console only.
  ensureSdk().catch((e) => { sdkError = e; console.error("Anoma SDK WASM init failed:", e); });
}
boot();
