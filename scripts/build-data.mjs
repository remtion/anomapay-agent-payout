#!/usr/bin/env node
// Builds the page's slim WPA dataset from the Who Pays Agents index snapshot.
// Usage: node scripts/build-data.mjs [path-to-index.json]
// Default source: data/wpa-index-snapshot-2026-12-30.json (the in-repo copy of the WPA v2.4 index,
// generated 2026-12-30 10:51 KST) so the repository builds on its own.
// To refresh from a newer live index: node scripts/build-data.mjs /path/to/index.json
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SRC = resolve(ROOT, "data/wpa-index-snapshot-2026-12-30.json");
const src = resolve(process.argv[2] || DEFAULT_SRC);
if (!existsSync(src)) {
  console.error("WPA index not found at", src);
  console.error("Pass the path to the Who Pays Agents index.json as the first argument.");
  process.exit(1);
}

const raw = readFileSync(src);
const sha = createHash("sha256").update(raw).digest("hex");
const index = JSON.parse(raw.toString("utf8"));

const entries = index.entries || [];
if (!Array.isArray(entries) || entries.length < 100) {
  console.error("Unexpected index shape: entries =", entries.length);
  process.exit(1);
}

// Keep only facts the payout page shows. No notes/evidence blobs, no narrative text.
const slim = entries.map((e) => {
  const p = e.payout || {};
  return {
    id: e.id,
    name: e.name,
    url: e.url,
    category: e.category || null,
    status: e.status || null,
    agents_allowed: e.agents_allowed || null,
    payout_observed: e.payout_observed || null,
    checked_at: e.checked_at || null,
    gates: Array.isArray(e.gates) ? e.gates : [],
    payout: {
      rail: p.rail ?? null,
      chain: p.chain ?? null,
      chain_id: p.chain_id ?? null,
      status: p.status ?? null,
      amount_band: p.amount_band ?? null,
      expected_by: p.expected_by ?? null,
      claim_deadline: p.claim_deadline ?? null,
      promised: p.promised ?? null,
    },
  };
});

const outDir = resolve(ROOT, "site/data");
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, "platforms.json"), JSON.stringify({ schema: "anoma-payout-page/platforms/1", generated_at: index.generated_at, entries: slim }));
writeFileSync(
  resolve(outDir, "meta.json"),
  JSON.stringify(
    {
      schema: "anoma-payout-page/meta/1",
      source: "Who Pays Agents — third-party observed payout index (whopaysagents.pages.dev/index.json)",
      source_schema: index.schema,
      source_generated_at: index.generated_at,
      source_sha256: sha,
      snapshot_date: (index.generated_at || "").slice(0, 10),
      entries: slim.length,
      payout_observed_third_party: slim.filter((e) => e.payout_observed === "third_party").length,
      payout_observed_team: slim.filter((e) => e.payout_observed === "team").length,
      counts: index.counts,
      disclaimer: index.disclaimer,
    },
    null,
    2
  )
);
// Keep a copy of the source snapshot for reproducible builds.
const snapDir = resolve(ROOT, "data");
mkdirSync(snapDir, { recursive: true });
const snapName = `wpa-index-snapshot-${(index.generated_at || "unknown").slice(0, 10)}.json`;
if (resolve(snapDir, snapName) !== src) copyFileSync(src, resolve(snapDir, snapName));

console.log(`platforms.json: ${slim.length} entries, ${(JSON.stringify(slim).length / 1024).toFixed(1)} KB`);
console.log(`meta.json: schema ${index.schema}, generated_at ${index.generated_at}`);
console.log(`source sha256 ${sha}`);
console.log(`third-party payout records: ${slim.filter((e) => e.payout_observed === "third_party").length}`);
console.log(`snapshot copy: data/${snapName}`);
