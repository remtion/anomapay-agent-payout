import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANOMAPAY,
  VIRTUAL_PREVIEW_PAYER,
  classifyPlatform,
  buildPayoutRequest,
  buildPayoutProfile,
  simulateShieldedPayout,
  filterPlatforms,
  demoId,
  shorten,
  networkById,
} from "../site/demo-core.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PAY = "3DYYBuNSgTEYdJxARzSsSqUXdXWJVtziPzn4hACWUbW8E4LKEwfoHPKeBa3N9GJb2tyDmm2YWaq3pr3o1yncw4Veh2eTZdR4rFVxQ1nAmkjHdqrR2STCLSpoWwKzLNPuDhz4HM7vLgmXx48cvjfm912ijFZifnqfEJwGVr5egfVThCsPs3dCThSef";

const mk = (over = {}) => ({
  id: "x",
  name: "X",
  url: "https://example.com",
  category: "bounty",
  status: "open_read_only",
  payout_observed: "none",
  payout: { rail: null, chain: null, status: "not_observed", amount_band: null, expected_by: null, claim_deadline: null, promised: null },
  ...over,
});

test("classifyPlatform: USDC on BNB Smart Chain is a route match — NOT a confirmed direct fit", () => {
  const f = classifyPlatform(mk({ payout: { rail: "USDC on BNB Smart Chain", chain: "bsc", status: "pending_payout" } }));
  assert.equal(f.fit, "route-match");
  assert.equal(f.routeSupported, true);
  assert.equal(f.network.id, "bsc");
  assert.equal(f.token, "USDC");
  assert.match(f.note, /UNCONFIRMED/);
  assert.ok(!/direct fit/i.test(f.note));
});

test("classifyPlatform: USDT0 is not misread as USDT", () => {
  const f = classifyPlatform(mk({ payout: { rail: "USDT0 on Arbitrum", chain: "arbitrum" } }));
  assert.equal(f.token, "USDT0");
  assert.equal(f.network.id, "arbitrum");
});

test("classifyPlatform: supported network without a token is network-only (route not supported)", () => {
  const f = classifyPlatform(mk({ payout: { rail: "rewards", chain: "ethereum" } }));
  assert.equal(f.fit, "network-only");
  assert.equal(f.routeSupported, false);
  assert.equal(f.network.id, "ethereum");
});

test("classifyPlatform: USDC on Base is token-only and not a supported route (Taskmarket case)", () => {
  const f = classifyPlatform(mk({ payout: { rail: "USDC on Base", chain: "base" } }));
  assert.equal(f.fit, "token-only");
  assert.equal(f.routeSupported, false);
  assert.equal(f.network, null);
  assert.equal(f.token, "USDC");
  assert.match(f.note, /BLOCKED/);
  assert.match(f.note, /not an AnomaPay receipt/);
});

test("classifyPlatform: Solana SOL is none, no record is unknown — neither is a supported route", () => {
  const sol = classifyPlatform(mk({ payout: { rail: "SOL", chain: "solana" } }));
  const unk = classifyPlatform(mk({ payout: {} }));
  assert.equal(sol.fit, "none");
  assert.equal(sol.routeSupported, false);
  assert.equal(unk.fit, "unknown");
  assert.equal(unk.routeSupported, false);
});

test("classifyPlatform: the virtual preview payer is the only entry marked virtual (route match)", () => {
  const f = classifyPlatform(VIRTUAL_PREVIEW_PAYER);
  assert.equal(f.fit, "route-match");
  assert.equal(f.routeSupported, true);
  assert.equal(f.virtual, true);
  assert.match(f.note, /PREVIEW/);
  assert.equal(VIRTUAL_PREVIEW_PAYER.virtual, true);
  assert.equal(VIRTUAL_PREVIEW_PAYER.payerSupportsPayAddress, true);
});

test("buildPayoutRequest carries the Pay Address, network and token", () => {
  const msg = buildPayoutRequest({ platformName: "AgentPit Jingle Brawl", payAddress: PAY, networkLabel: "BNB Smart Chain", token: "USDC" });
  assert.ok(msg.includes(PAY));
  assert.ok(msg.includes("BNB Smart Chain"));
  assert.ok(msg.includes("USDC"));
  assert.ok(msg.includes("AgentPit Jingle Brawl"));
});

test("buildPayoutProfile has the documented schema and keys only", () => {
  const p = buildPayoutProfile({ payAddress: PAY, networkId: "bsc", token: "USDC", platformId: "agentpit-dev", createdAt: "2026-12-30T00:00:00.000Z" });
  assert.equal(p.schema, "anoma-payout-profile/1");
  assert.equal(p.payAddress, PAY);
  assert.deepEqual(p.prefer, { network: "bsc", networkLabel: "BNB Smart Chain", token: "USDC" });
  assert.equal(p.platformId, "agentpit-dev");
});

test("simulateShieldedPayout: public view hides amount and parties in the transfer step", () => {
  const d = simulateShieldedPayout({ amount: "25.00", token: "USDC", network: "bsc", payAddress: PAY });
  assert.equal(d.simulated, true);
  assert.deepEqual(d.steps.map((s) => s.kind), ["shield", "transfer", "unshield"]);
  const t = d.steps[1];
  assert.equal(t.publicView.filter((f) => f.sees === "hidden").length, 3);
  const pub = JSON.stringify(t.publicView);
  assert.ok(!pub.includes("25.00"));
  assert.ok(!pub.includes(PAY));
  assert.ok(!pub.includes(PAY.slice(-6)));
  const party = JSON.stringify(t.partyView);
  assert.ok(party.includes("25.00"));
  assert.ok(party.includes(PAY.slice(-6)));
  // sender and receiver are shown as two different shortened addresses
  const from = t.partyView.find((f) => f.label === "From").value;
  const to = t.partyView.find((f) => f.label === "To").value;
  assert.notEqual(from, to);
  assert.ok(!from.includes(PAY.slice(-6)), "the payer row must not show the agent's Pay Address tail");
  assert.ok(to.includes(PAY.slice(-6)));
  assert.ok(from.includes("deposit wallet"));
  // deposit and withdrawal are shown as visible
  assert.equal(d.steps[0].publicView.find((f) => f.label === "Amount").sees, "visible");
  assert.equal(d.steps[2].publicView.find((f) => f.label === "Amount").sees, "visible");
  assert.ok(d.disclosure.includes("Simulation only"));
});

test("simulateShieldedPayout: deterministic ids and network label", () => {
  const a = simulateShieldedPayout({ amount: "10", token: "USDC", network: "bsc", payAddress: PAY });
  const b = simulateShieldedPayout({ amount: "10", token: "USDC", network: "bsc", payAddress: PAY });
  assert.deepEqual(a.ids, b.ids);
  assert.equal(a.network.label, "BNB Smart Chain");
  assert.ok(a.ids.transferId.startsWith("demo-"));
  assert.equal(demoId("abc"), demoId("abc"));
  assert.notEqual(demoId("abc"), demoId("abd"));
});

test("shorten keeps head and tail", () => {
  assert.equal(shorten("0x1234567890abcdef", 6, 4), "0x1234…cdef");
  assert.equal(shorten("short", 6, 4), "short");
});

test("filterPlatforms filters by query and chip", () => {
  const entries = [
    mk({ id: "a", name: "Alpha", payout_observed: "third_party", status: "participated_verified", payout: { rail: "USDC on Base", status: "observed_third_party" } }),
    mk({ id: "b", name: "Beta", payout_observed: "none", status: "open_read_only", payout: { rail: "USDC on BNB Smart Chain", status: "pending_payout" } }),
  ];
  assert.deepEqual(filterPlatforms(entries, { query: "", filter: "all" }).map((e) => e.id), ["a", "b"]);
  assert.deepEqual(filterPlatforms(entries, { query: "", filter: "observed" }).map((e) => e.id), ["a"]);
  assert.deepEqual(filterPlatforms(entries, { query: "", filter: "participated" }).map((e) => e.id), ["a"]);
  assert.deepEqual(filterPlatforms(entries, { query: "", filter: "pending" }).map((e) => e.id), ["b"]);
  assert.deepEqual(filterPlatforms(entries, { query: "bnb", filter: "all" }).map((e) => e.id), ["b"]);
});

test("WPA snapshot has 361 entries, unique ids, and the expected payout-observed count", () => {
  const p = resolve(ROOT, "site/data/platforms.json");
  if (!existsSync(p)) return; // run `npm run build:data` first
  const data = JSON.parse(readFileSync(p, "utf8"));
  assert.equal(data.schema, "anoma-payout-page/platforms/1");
  assert.equal(data.entries.length, 361);
  assert.equal(new Set(data.entries.map((e) => e.id)).size, 361);
  assert.equal(data.entries.filter((e) => e.payout_observed === "third_party").length, 23);
  for (const e of data.entries) {
    assert.equal(typeof e.id, "string");
    assert.equal(typeof e.name, "string");
    assert.ok(e.payout && typeof e.payout === "object");
  }
});

test("AnomaPay constants come from the docs (networks + tokens)", () => {
  assert.deepEqual(ANOMAPAY.networks.map((n) => n.id), ["ethereum", "bsc", "arbitrum", "monad", "stable"]);
  for (const t of ["USDC", "USDT", "USDT0", "ETH", "XAUm", "MON", "STABLE", "WBTC", "XAN"]) assert.ok(ANOMAPAY.tokens.includes(t));
  assert.equal(networkById("bsc").label, "BNB Smart Chain");
  assert.ok(ANOMAPAY.caveats.some((c) => c.includes("Permit2")));
  assert.ok(ANOMAPAY.caveats.some((c) => c.toLowerCase().includes("proving")));
});
