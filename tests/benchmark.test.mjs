import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = resolve(ROOT, "data/benchmark-10-scenarios.json");
const SITE = resolve(ROOT, "site/data/benchmark-10-scenarios.json");

const load = () => JSON.parse(readFileSync(DATA, "utf8"));

test("benchmark file exists in data/ and site/data/ and they match", () => {
  assert.ok(existsSync(DATA), "data/benchmark-10-scenarios.json missing — run `npm run benchmark`");
  assert.ok(existsSync(SITE), "site/data/benchmark-10-scenarios.json missing — run `npm run benchmark`");
  assert.equal(readFileSync(DATA, "utf8"), readFileSync(SITE, "utf8"));
});

test("benchmark declares itself an AI/automation benchmark, not a human experiment", () => {
  const b = load();
  assert.equal(b.schema, "anoma-payout-benchmark/1");
  assert.match(b.disclosure, /AI\/automation benchmark/i);
  assert.match(b.disclosure, /not an external human experiment/i);
  assert.ok(b.arms.baseline && b.arms.mvp);
  assert.ok(Array.isArray(b.arms.baseline.assumptions) && b.arms.baseline.assumptions.length > 0);
  assert.match(b.arms.mvp.sdk, /^@anomaorg\/anoma-app-sdk@/);
});

test("benchmark has exactly 10 scenarios S01..S10 with both arms", () => {
  const b = load();
  assert.equal(b.scenarios.length, 10);
  assert.deepEqual(b.scenarios.map((s) => s.id), ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09", "S10"]);
  for (const s of b.scenarios) {
    assert.ok(s.title && s.title_ko && s.situation, s.id);
    for (const arm of ["baseline", "mvp"]) {
      const a = s[arm];
      assert.ok(a.steps > 0, `${s.id} ${arm} steps`);
      assert.equal(a.step_list.length, a.steps);
      assert.ok(a.automation_time_ms && a.automation_time_ms.median_ms >= 0, `${s.id} ${arm} time`);
      assert.equal(typeof a.privacy_exposure_choices, "number");
      assert.equal(typeof a.visibility_misunderstandings, "number");
    }
  }
});

test("totals show the MVP ahead on exposure, address errors and misunderstandings", () => {
  const b = load();
  const base = b.totals.baseline;
  const mvp = b.totals.mvp;
  assert.ok(mvp.privacy_exposure_choices < base.privacy_exposure_choices, "exposures");
  assert.equal(mvp.address_errors_injected, base.address_errors_injected);
  assert.equal(mvp.address_errors_detected, mvp.address_errors_injected, "SDK integrity check catches all injected errors");
  assert.ok(base.address_errors_detected < base.address_errors_injected, "format-only baseline misses same-alphabet tampering");
  assert.ok(mvp.valid_addresses_accepted === mvp.valid_addresses_checked, "no false positives");
  assert.ok(base.valid_addresses_accepted === base.valid_addresses_checked, "no false positives (baseline)");
  assert.ok(mvp.visibility_misunderstandings < base.visibility_misunderstandings, "misunderstandings");
  assert.equal(base.steps + mvp.steps > 0, true);
});

test("address error checks were run against the real SDK / baseline validators", () => {
  const b = load();
  const injected = b.scenarios.flatMap((s) => [...s.baseline.address_checks.map((c) => ({ ...c, arm: "baseline", id: s.id })), ...s.mvp.address_checks.map((c) => ({ ...c, arm: "mvp", id: s.id }))]).filter((c) => c.expected_valid === false);
  assert.equal(injected.length, 16); // 8 per arm
  for (const c of injected.filter((x) => x.arm === "mvp")) assert.equal(c.actual_valid, false, `${c.id} mvp ${c.kind}`);
  const maskedTypes = new Set(injected.filter((x) => x.arm === "baseline").map((x) => x.kind));
  for (const k of ["single_char_mid", "single_char_last", "swap_adjacent"]) assert.ok(maskedTypes.has(k));
});

test("the built site carries the benchmark section and loads the benchmark JSON", () => {
  const html = readFileSync(resolve(ROOT, "site/index.html"), "utf8");
  assert.ok(html.includes('id="benchmark"'));
  assert.match(html, /AI\/automation benchmark — not an external human experiment/);
  const app = readFileSync(resolve(ROOT, "site/app.js"), "utf8");
  assert.ok(app.includes("./data/benchmark-10-scenarios.json"));
  assert.ok(app.includes("renderBenchmark"));
  const css = readFileSync(resolve(ROOT, "site/styles.css"), "utf8");
  assert.ok(css.includes(".bench-disclosure"));
});
