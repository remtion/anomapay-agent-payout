// demo-core.js — pure logic shared by the browser page and the Node tests.
// No DOM, no network, no SDK import: the page calls the Anoma App SDK for the
// Pay Address, and hands the result here to build the payout hand-off and the
// privacy walkthrough.

export const ANOMAPAY = {
  app: "https://anomapay.app/",
  docs: "https://docs.anoma.net/anoma-pay-introduction",
  privacy: "https://docs.anoma.net/anoma-pay-privacy-guarantees",
  sdkDocs: "https://docs.anoma.net/sdk-overview",
  sdkPackage: "https://www.npmjs.com/package/@anomaorg/anoma-app-sdk",
  // Live networks listed in the AnomaPay introduction, accessed 2026-12-30.
  // The AnomaPay site says more chains are being added — re-check before relying on one.
  networks: [
    { id: "ethereum", label: "Ethereum Mainnet", aliases: ["ethereum", "ethereum mainnet", "eth mainnet"] },
    { id: "bsc", label: "BNB Smart Chain", aliases: ["bsc", "bnb", "bnb chain", "bnb smart chain", "binance smart chain"] },
    { id: "arbitrum", label: "Arbitrum", aliases: ["arbitrum", "arbitrum one"] },
    { id: "monad", label: "Monad", aliases: ["monad"] },
    { id: "stable", label: "Stable", aliases: ["stable"] },
  ],
  // Tokens listed in the AnomaPay introduction (accessed 2026-12-30).
  tokens: ["USDC", "USDT", "USDT0", "ETH", "XAUm", "MON", "STABLE", "WBTC", "XAN"],
  networksNote: "AnomaPay V1 is live on Ethereum Mainnet, BNB Smart Chain, Arbitrum, Monad and Stable (AnomaPay docs, accessed 2026-12-30). The AnomaPay site adds chains over time — re-check anomapay.app before relying on one.",
  tokensNote: "Tokens listed for AnomaPay V1: USDC, USDT, USDT0, ETH, XAUm, MON, STABLE, WBTC, XAN.",
  // What the published privacy model says (docs.anoma.net/anoma-pay-privacy-guarantees).
  caveats: [
    "Shielding / unshielding is visible on-chain: the addresses interacting with the forwarder contracts via Permit2 can be seen.",
    "The proving and transaction services receive the witness data for the proof they generate, so they see transaction metadata for that proof (they cannot take funds — authorisation stays on your device).",
    "The shielded pool's total balance is public, even though who owns which tokens inside it is not.",
    "Timing can correlate a deposit with a withdrawal. This demo does not claim timing privacy.",
  ],
};

export function networkById(id) {
  return ANOMAPAY.networks.find((n) => n.id === id) || null;
}

/** Deterministic short id for demo artefacts (FNV-1a). */
export function demoId(seed) {
  const s = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return "demo-" + h.toString(16).padStart(8, "0");
}

/** Shorten a long string in the middle for display: 0x1234…abcd */
export function shorten(value, head = 10, tail = 6) {
  if (!value) return "";
  const s = String(value);
  if (s.length <= head + tail + 1) return s;
  return s.slice(0, head) + "…" + s.slice(-tail);
}

/**
 * Compare one Who Pays Agents entry with the AnomaPay V1 network + token list.
 * Returns a 'fit' the page can explain honestly:
 *   route-match   recorded network AND token are both on the AnomaPay V1 lists — this is
 *                 only a route match: whether the payer actually accepts a Pay Address is
 *                 still UNCONFIRMED (no payer in the index has confirmed it)
 *   network-only  supported network, token unclear
 *   token-only    token mentioned, network not on the supported list
 *   none          recorded payout is on another rail/chain (or non-token: points, XP…)
 *   unknown       no payout fact recorded
 *
 * Every returned object carries `routeSupported` (true only for 'route-match') so that
 * payout-guard.mjs can decide BLOCKED / UNCONFIRMED without re-reading the prose.
 */

/** A clearly-labelled virtual payer used only for the PREVIEW walkthrough (not a real platform). */
export const VIRTUAL_PREVIEW_PAYER = Object.freeze({
  id: "virtual-preview-payer",
  name: "Virtual preview payer (simulated — not a real platform)",
  url: "",
  category: "preview",
  status: "preview_only",
  agents_allowed: "n/a",
  payout_observed: "none",
  checked_at: "—",
  gates: [],
  virtual: true,
  payerSupportsPayAddress: true,
  payout: {
    rail: "USDC on BNB Smart Chain",
    chain: "bsc",
    chain_id: "eip155:56",
    status: "preview_only",
    amount_band: null,
    expected_by: null,
    claim_deadline: null,
    promised: "Virtual preview payer — simulation only. No funds, no real platform, no real payout.",
  },
});
function hasWord(hay, word) {
  const w = word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(^|[^a-z0-9])" + w + "($|[^a-z0-9])", "i").test(hay);
}

function networkFromText(text) {
  const hay = String(text || "").toLowerCase();
  for (const n of ANOMAPAY.networks) {
    if (n.aliases.some((a) => hasWord(hay, a))) return n;
  }
  return null;
}

export function classifyPlatform(entry) {
  const p = (entry && entry.payout) || {};
  // `chain` is the index's own structured field: trust it when present and do not
  // guess another network from prose. Otherwise read the recorded rail text.
  const chain = p.chain ? String(p.chain).toLowerCase() : null;
  let network = null;
  if (chain) {
    network = ANOMAPAY.networks.find((n) => n.id === chain || n.aliases.some((a) => a === chain)) || networkFromText(chain);
  } else {
    network = networkFromText(p.rail || "");
  }
  // Tokens come from the recorded rail only (the promised text is long prose).
  const railText = String(p.rail || "").toLowerCase();
  // Check longer token names first so "USDT0" is not read as "USDT".
  let token = null;
  for (const t of [...ANOMAPAY.tokens].sort((a, b) => b.length - a.length)) {
    if (hasWord(railText, t)) {
      token = t;
      break;
    }
  }
  const noRecord = !p.rail && !p.chain && !p.promised;

  if (noRecord) {
    return { fit: "unknown", routeSupported: false, network, token, note: "No payout fact recorded for this entry yet. The guard keeps payout request generation and copy disabled (BLOCKED)." };
  }
  if (network && token) {
    if (entry && entry.virtual === true) {
      return {
        fit: "route-match",
        routeSupported: true,
        network,
        token,
        via: chain ? "chain" : "rail",
        virtual: true,
        note: `Virtual preview payer (simulated — not a real platform): ${token} on ${network.label} matches AnomaPay V1 and this simulated payer accepts a Pay Address. PREVIEW only — simulation, not a real payout.`,
      };
    }
    return {
      fit: "route-match",
      routeSupported: true,
      network,
      token,
      via: chain ? "chain" : "rail",
      note: `Recorded payout: ${token} on ${network.label} — both are on AnomaPay V1's supported lists. That is only a route match: whether this payer will actually send to an AnomaPay Pay Address is UNCONFIRMED (no payer in the index has confirmed it). The guard keeps payout request generation and copy disabled until the payer confirms.`,
    };
  }
  if (network) {
    return {
      fit: "network-only",
      routeSupported: false,
      network,
      token: null,
      via: chain ? "chain" : "rail",
      note: `${network.label} is an AnomaPay network, but the recorded payout does not name a supported token — the route is not confirmed (BLOCKED; no Pay Address hand-off). Ask the platform which token it sends and whether it is one of: ${ANOMAPAY.tokens.join(", ")}.`,
    };
  }
  if (token) {
    const rawWhere = p.chain ? String(p.chain) : (p.rail || "another network");
    const where = rawWhere.charAt(0).toUpperCase() + rawWhere.slice(1);
    return {
      fit: "token-only",
      routeSupported: false,
      network: null,
      token,
      via: "rail",
      note: `BLOCKED — ${token} is an AnomaPay V1 token, but the recorded payout is on ${where}, which is not one of AnomaPay V1's networks (Ethereum, BNB Smart Chain, Arbitrum, Monad, Stable). No Pay Address hand-off for this route, and a normal transfer on ${where} is not an AnomaPay receipt. Ask the platform to pay ${token} on a supported network, or receive it first and shield it in the AnomaPay app later.`,
    };
  }
  return {
    fit: "none",
    routeSupported: false,
    network: null,
    token: null,
    via: null,
    note: `BLOCKED — this platform's recorded payout is on another rail or chain (${p.rail || p.chain || "not a token payout"}), not an AnomaPay V1 route. No Pay Address hand-off. You can still receive there and shield it in the AnomaPay app, or ask the platform for USDC on a supported network.`,
  };
}

/**
 * The message an agent operator can paste into a payout request so a platform
 * pays to their Pay Address instead of a public wallet.
 */
export function buildPayoutRequest({ platformName, payAddress, networkLabel, token }) {
  const lines = [];
  lines.push(`Hi — please send my payout to my AnomaPay Pay Address instead of my wallet:`);
  lines.push(payAddress);
  if (networkLabel) lines.push(`Network: ${networkLabel}${token ? ` · Token: ${token}` : ""}`);
  if (platformName) lines.push(`(Agent payout for: ${platformName})`);
  lines.push(`This is a shielded AnomaPay Pay Address: internal transfers to it keep the amount and both parties off the public chain.`);
  return lines.join("\n");
}

/** Machine-readable profile an agent operator can keep next to their payout settings. */
export function buildPayoutProfile({ label, payAddress, networkId = "bsc", token = "USDC", platformId = null, createdAt = null }) {
  const n = networkById(networkId);
  return {
    schema: "anoma-payout-profile/1",
    agent: label || "agent-operator",
    payAddress,
    prefer: { network: n ? n.id : networkId, networkLabel: n ? n.label : networkId, token },
    platformId,
    createdAt: createdAt || new Date().toISOString(),
    note: "Share the payAddress, not your EVM wallet. A Pay Address encodes four public keys only; the private keyring stays in your own client.",
  };
}

function findNetworkFromText(text) {
  const hay = String(text || "").toLowerCase();
  for (const n of ANOMAPAY.networks) {
    if (n.aliases.some((a) => hay.includes(a))) return n;
  }
  return null;
}

/**
 * Simulate the three operations from the AnomaPay docs (mint → transfer → burn)
 * and split every fact into what a public observer sees and what the parties see.
 * This is a simulation built from the published privacy model — no chain, no funds.
 */
export function simulateShieldedPayout(input) {
  const {
    amount = "25.00",
    token = "USDC",
    network = "bsc",
    depositor = "0x7A3c1bF0A2e4D9C8b6E5f4A3d2C1b0A9e8F7E41b",
    withdrawTo = "0x9F04A1b2C3d4E5f60718293a4b5c6d7e8f90c2D7",
    payAddress = "",
    senderLabel = "Platform treasury",
    agentLabel = "Agent operator",
  } = input || {};
  const net = findNetworkFromText(network) || networkById(network) || { id: network, label: String(network).toUpperCase() };
  const amt = String(amount);
  const seed = `${amt}|${token}|${net.id}|${depositor}|${withdrawTo}|${payAddress}`;
  const transferId = demoId(seed + "|transfer");
  const depositId = demoId(seed + "|deposit");
  const burnId = demoId(seed + "|burn");
  const depShort = shorten(depositor, 8, 6);
  const wdShort = shorten(withdrawTo, 8, 6);
  const payShort = payAddress ? shorten(payAddress, 10, 6) : "(generate a Pay Address first)";

  return {
    schema: "anoma-payout-demo/1",
    simulated: true,
    amount: amt,
    token,
    network: net,
    ids: { depositId, transferId, burnId },
    steps: [
      {
        index: 1,
        kind: "shield",
        title: "Shield — deposit into the pool",
        operation: "Mint (EVM → shielded pool)",
        publicView: [
          { label: "Transaction", value: `Permit2 → forwarder contract (deposit ${depositId})`, sees: "visible" },
          { label: "From", value: depShort, sees: "visible" },
          { label: "Amount", value: `${amt} ${token} on ${net.label}`, sees: "visible" },
          { label: "Shielded pool total", value: `+${amt} ${token}`, sees: "visible" },
          { label: "Who owns the new note", value: "not shown", sees: "hidden" },
        ],
        partyView: [
          { label: "Depositor", value: `${senderLabel} · ${depShort}` },
          { label: "New private note", value: `${amt} ${token}, encrypted to the depositor's keys` },
          { label: "What this step leaks", value: `That ${depShort} deposited ${amt} ${token}.` },
        ],
        leaks: `An observer learns that ${depShort} put ${amt} ${token} into the pool.`,
      },
      {
        index: 2,
        kind: "transfer",
        title: "Pay — shielded transfer to the agent",
        operation: "Transfer (shielded → shielded)",
        publicView: [
          { label: "Transaction", value: `Protocol Adapter ↔ transaction service, proof ${transferId}`, sees: "visible" },
          { label: "Amount", value: "encrypted (not visible)", sees: "hidden" },
          { label: "Sender identity", value: "not shown — the observer sees the adapter, not an address", sees: "hidden" },
          { label: "Receiver identity", value: "known only to the sender", sees: "hidden" },
        ],
        partyView: [
          // The sender (payer) and the receiver (agent) are different parties with different
          // addresses: the payer's deposit wallet vs. the agent's Pay Address.
          { label: "From", value: `${senderLabel} · deposit wallet ${depShort}` },
          { label: "To", value: `${agentLabel} — Pay Address ${payShort}` },
          { label: "Amount", value: `${amt} ${token}` },
          { label: "Who can decrypt this note", value: "the sender and the agent only" },
          { label: "What this step leaks", value: "That a shielded transfer happened — not who paid whom or how much." },
        ],
        leaks: "Nothing about the amount or the two parties; only that a shielded transfer proof was submitted.",
      },
      {
        index: 3,
        kind: "unshield",
        title: "Unshield — withdraw to an EVM wallet",
        operation: "Burn (shielded pool → EVM)",
        publicView: [
          { label: "Transaction", value: `Forwarder contract → recipient (withdrawal ${burnId})`, sees: "visible" },
          { label: "To", value: wdShort, sees: "visible" },
          { label: "Amount", value: `${amt} ${token} on ${net.label}`, sees: "visible" },
          { label: "Link to the deposit in step 1", value: "not on-chain", sees: "hidden" },
        ],
        partyView: [
          { label: "Withdraw to", value: `${agentLabel} chose ${wdShort}` },
          { label: "Shielded balance after", value: `0.00 ${token}` },
          { label: "What this step leaks", value: `That ${amt} ${token} left the pool to ${wdShort}.` },
        ],
        leaks: `An observer learns ${amt} ${token} left the pool to ${wdShort} — but not that it came from ${depShort}.`,
      },
    ],
    caveats: ANOMAPAY.caveats,
    disclosure:
      "Simulation only. No transaction is built, signed or sent; no wallet is connected; no funds move. The split between public and private facts follows the AnomaPay privacy guarantees documentation (docs.anoma.net/anoma-pay-privacy-guarantees, accessed 2026-12-30).",
  };
}

/** Filter + search the WPA list for the page. */
export function filterPlatforms(entries, { query = "", filter = "all" } = {}) {
  const q = query.trim().toLowerCase();
  return entries.filter((e) => {
    if (filter === "observed" && e.payout_observed !== "third_party") return false;
    if (filter === "participated" && e.status !== "participated_verified") return false;
    if (filter === "pending" && (e.payout || {}).status !== "pending_payout") return false;
    if (!q) return true;
    const hay = [e.id, e.name, e.url, e.category, (e.payout || {}).rail, (e.payout || {}).chain, (e.payout || {}).status]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}
