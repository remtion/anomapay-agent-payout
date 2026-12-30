import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PAYOUT_STATUS,
  assessPayout,
  guardAllows,
  guardInputs,
} from "../site/payout-guard.mjs";
import { VIRTUAL_PREVIEW_PAYER, classifyPlatform } from "../site/demo-core.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const platform = (id) => {
  const p = resolve(ROOT, "site/data/platforms.json");
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, "utf8")).entries.find((e) => e.id === id) || null;
};

const NO_ALLOW = { generatePreview: false, copyMessage: false, copyProfile: false, downloadProfile: false, simulate: false };

test("BLOCKED: unsupported chain/network mismatch disables generation, copy, download and simulation", () => {
  const g = assessPayout({ sameSupportedRoute: false, payerSupportsPayAddress: true, sdkValid: true });
  assert.equal(g.status, PAYOUT_STATUS.BLOCKED);
  assert.deepEqual(g.allow, NO_ALLOW);
  assert.match(g.headline, /BLOCKED/);
  assert.equal(guardAllows(g, "simulate"), false);
  assert.equal(guardAllows(g, "generatePreview"), false);
});

test("UNCONFIRMED: matching token+chain alone does NOT allow a payout request", () => {
  const g = assessPayout({ sameSupportedRoute: true, payerSupportsPayAddress: false, sdkValid: true });
  assert.equal(g.status, PAYOUT_STATUS.UNCONFIRMED);
  assert.deepEqual(g.allow, NO_ALLOW);
  assert.match(g.headline, /UNCONFIRMED/);
  assert.match(g.message, /not a confirmed payout route/i);
});

test("INVALID: SDK local address validation failure disables everything", () => {
  const g = assessPayout({ sameSupportedRoute: true, payerSupportsPayAddress: true, sdkValid: false });
  assert.equal(g.status, PAYOUT_STATUS.INVALID);
  assert.deepEqual(g.allow, NO_ALLOW);
  assert.match(g.headline, /INVALID/);
});

test("PREVIEW: virtual payer + supported route + SDK-valid address allows simulation ONLY", () => {
  const g = assessPayout({ sameSupportedRoute: true, payerSupportsPayAddress: true, sdkValid: true });
  assert.equal(g.status, PAYOUT_STATUS.PREVIEW);
  assert.equal(g.allow.simulate, true);
  assert.equal(g.allow.copyMessage, false);
  assert.equal(g.allow.copyProfile, false);
  assert.equal(g.allow.downloadProfile, false);
  assert.equal(g.allow.generatePreview, true);
  assert.match(g.headline, /PREVIEW/);
  assert.match(g.message, /not a real payout/i);
});

test("precedence: unsupported route beats a bad address; a bad address beats payer confirmation", () => {
  assert.equal(assessPayout({ sameSupportedRoute: false, payerSupportsPayAddress: false, sdkValid: false }).status, "BLOCKED");
  assert.equal(assessPayout({ sameSupportedRoute: true, payerSupportsPayAddress: false, sdkValid: false }).status, "INVALID");
  assert.equal(assessPayout({}).status, "BLOCKED");
});

test("Taskmarket (USDC on Base) reaches BLOCKED with an SDK-valid address; BSC USDC is UNCONFIRMED (not direct)", () => {
  const tm = platform("taskmarket-dev");
  if (!tm) return; // data snapshot not built yet
  const tmFit = classifyPlatform(tm);
  assert.equal(tmFit.fit, "token-only");
  assert.equal(assessPayout(guardInputs(tmFit, { payerSupportsPayAddress: true, sdkValid: true })).status, "BLOCKED");

  const bsc = {
    id: "x",
    name: "X",
    payout: { rail: "USDC on BNB Smart Chain", chain: "bsc" },
  };
  const bscFit = classifyPlatform(bsc);
  assert.equal(bscFit.fit, "route-match");
  const g = assessPayout(guardInputs(bscFit, { payerSupportsPayAddress: false, sdkValid: true }));
  assert.equal(g.status, "UNCONFIRMED");
  assert.equal(g.allow.generatePreview, false);
  assert.equal(g.allow.copyMessage, false);
});

test("virtual preview payer reaches PREVIEW only with a valid address", () => {
  const fit = classifyPlatform(VIRTUAL_PREVIEW_PAYER);
  assert.equal(assessPayout(guardInputs(fit, { payerSupportsPayAddress: true, sdkValid: true })).status, "PREVIEW");
  assert.equal(assessPayout(guardInputs(fit, { payerSupportsPayAddress: true, sdkValid: false })).status, "INVALID");
});
