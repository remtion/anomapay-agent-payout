# Privacy model

This page repeats AnomaPay's published model and nothing stronger. Sources (accessed 2026-12-30):

- AnomaPay — Introduction: <https://docs.anoma.net/anoma-pay-introduction>
- AnomaPay — Privacy Guarantees: <https://docs.anoma.net/anoma-pay-privacy-guarantees>
- Anoma App SDK — overview & getting started: <https://docs.anoma.net/sdk-overview>, <https://docs.anoma.net/getting-started>
- AnomaPay — Transfers (mint / transfer / burn): <https://docs.anoma.net/transfers>

## Three operations

| Operation | Direction | On the public chain | In the shielded pool |
|---|---|---|---|
| **Mint** (shield / deposit) | EVM wallet → shielded pool | Permit2 → forwarder contract; the depositor address and amount are visible; pool total rises | a new private resource (note) is encrypted to the depositor's keys |
| **Transfer** (pay) | shielded → shielded | Protocol Adapter interacts with the transaction service; **amount encrypted, sender and receiver not shown** | a new resource is encrypted to the receiver's public keys; change goes back to the sender |
| **Burn** (unshield / withdraw) | shielded pool → EVM wallet | forwarder → recipient address; the withdrawal address and amount are visible | the resource is consumed |

## What stays hidden (shielded transfers)

- **Sender identity** — the on-chain observer sees the Protocol Adapter interacting with the transaction service, not your address.
- **Transaction amount** — encrypted in the Anoma Resource Machine state.
- **Receiver identity** — known only to the sender.

## What is still visible (state it, do not hide it)

- **Shielding / unshielding** — the addresses interacting with the forwarder contracts via Permit2 are visible on-chain.
- **Proving and transaction services** — currently receive the witness data to generate proofs. They cannot steal funds (the private key that authorises resource consumption stays on your system), but they see the metadata of the proof they process (only the witness data sent to them, not all notes).
- **Pool total** — the total shielded pool balance is public; who owns which tokens inside the pool is private.
- **Timing** — this page's demo does not claim timing privacy: a deposit and a withdrawal close in time can be correlated by an observer. (This is our own caveat, not a quote from the docs.)

## What this prototype does NOT claim

- It does not claim that the demo's numbers are an on-chain transaction — the walkthrough is a simulation labelled `simulated: true`.
- It does not claim an "unlinkable" property beyond what the docs state; the docs say deposit and withdrawal addresses are visible on-chain.
- It does not claim AnomaPay V1 works on every chain. As of the introduction page (accessed 2026-12-30): **Ethereum Mainnet, BNB Smart Chain, Arbitrum, Monad, Stable**; tokens **USDC, USDT, USDT0, ETH, XAUm, MON, STABLE, WBTC, XAN**. The anomapay.app landing page lists more chains as "expanding" — re-check before relying on one.

## Why a Pay Address helps an agent operator

An agent operator who is paid to the same public address on every platform exposes one readable income history, and lets each platform see the others. Handing out a **Pay Address** instead means:

- the platform is given four public keys encoded in one string (authority, discovery, encryption, nullifier-key commitment) — not the wallet the operator spends from;
- an AnomaPay user paying that address makes a shielded transfer: the amount and both parties stay off the public chain;
- the operator decides when, and to which EVM address, to unshield.

The `Who Pays Agents` fit callout keeps this honest per platform: on 2026-12-30 only 5 of 361 entries record a payout rail that names a supported token on a supported network — a **route match only**, and the payout guard returns **UNCONFIRMED** because no payer in the index has confirmed it accepts an AnomaPay Pay Address (generation/copy stay disabled until it does). 91 name a supported token on another chain (mostly USDC on Base, or Solana) → **BLOCKED**; 265 record another rail or no token payout → **BLOCKED**. A normal transfer on another chain (for example Taskmarket's USDC on Base payment) is **not** an AnomaPay receipt. Only the virtual preview payer reaches **PREVIEW** (simulation only).
