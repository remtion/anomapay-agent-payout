// payout-guard.mjs — the payout-route guard shared by the page and the Node tests.
// Pure logic only: no DOM, no network, no SDK import.
//
// The guard answers one question before the page is allowed to generate, copy or
// download a payout request:
//   "Is this a supported AnomaPay V1 route, is the Pay Address valid, and has the
//    payer confirmed that it accepts AnomaPay Pay Addresses?"
//
// Four outcomes:
//   BLOCKED      the recorded payout route is not an AnomaPay V1 network + token pair
//   INVALID      the Pay Address failed the SDK's local check (typo, missing address…)
//   UNCONFIRMED  the route matches and the Pay Address is valid, but the payer has not
//                confirmed it will send to an AnomaPay Pay Address
//   PREVIEW      virtual (simulated) payer + supported route + SDK-valid address:
//                simulation only — nothing can be copied, downloaded or sent
//
// In BLOCKED / INVALID / UNCONFIRMED every generation, copy and download action is
// disabled. PREVIEW is the only state where anything runs, and only the simulation
// and a clearly-labelled preview message are available.

export const PAYOUT_STATUS = Object.freeze({
  BLOCKED: "BLOCKED",
  INVALID: "INVALID",
  UNCONFIRMED: "UNCONFIRMED",
  PREVIEW: "PREVIEW",
});

const NO_ALLOW = Object.freeze({
  generatePreview: false,
  copyMessage: false,
  copyProfile: false,
  downloadProfile: false,
  simulate: false,
});

/**
 * @param {{ sameSupportedRoute?: boolean, payerSupportsPayAddress?: boolean, sdkValid?: boolean }} input
 * @returns {{
 *   status: "BLOCKED" | "INVALID" | "UNCONFIRMED" | "PREVIEW",
 *   reason: string,
 *   headline: string,
 *   message: string,
 *   inputs: { sameSupportedRoute: boolean, payerSupportsPayAddress: boolean, sdkValid: boolean },
 *   allow: { generatePreview: boolean, copyMessage: boolean, copyProfile: boolean, downloadProfile: boolean, simulate: boolean }
 * }}
 */
export function assessPayout(input = {}) {
  const sameSupportedRoute = input.sameSupportedRoute === true;
  const payerSupportsPayAddress = input.payerSupportsPayAddress === true;
  const sdkValid = input.sdkValid === true;
  const inputs = { sameSupportedRoute, payerSupportsPayAddress, sdkValid };

  if (!sameSupportedRoute) {
    return {
      status: PAYOUT_STATUS.BLOCKED,
      reason: "unsupported_route",
      headline: "BLOCKED — this payout route is not supported by AnomaPay V1",
      message:
        "The recorded payout is not a supported token on one of AnomaPay V1's five networks (Ethereum, BNB Smart Chain, Arbitrum, Monad, Stable). Do not send a Pay Address for this route. Payout request generation, copy and download are disabled.",
      inputs,
      allow: { ...NO_ALLOW },
    };
  }

  if (!sdkValid) {
    return {
      status: PAYOUT_STATUS.INVALID,
      reason: "sdk_validation_failed",
      headline: "INVALID — the Pay Address failed the SDK's local check",
      message:
        "A Pay Address must pass isValidPayAddress() before anything can be generated (a one-character typo, a wrong length or a missing address fails it). Generate a fresh Pay Address in step 2. Generation and copy are disabled.",
      inputs,
      allow: { ...NO_ALLOW },
    };
  }

  if (!payerSupportsPayAddress) {
    return {
      status: PAYOUT_STATUS.UNCONFIRMED,
      reason: "payer_acceptance_unconfirmed",
      headline: "UNCONFIRMED — the route matches, but the payer has not confirmed it accepts an AnomaPay Pay Address",
      message:
        "The recorded token and network match AnomaPay V1, and the Pay Address is valid — but no payer in the index has confirmed it will send to an AnomaPay Pay Address. Do not generate or copy a payout request until the payer confirms. A matching token and chain alone is not a confirmed payout route.",
      inputs,
      allow: { ...NO_ALLOW },
    };
  }

  return {
    status: PAYOUT_STATUS.PREVIEW,
    reason: "virtual_payer_preview",
    headline: "PREVIEW — virtual (simulated) payer, simulation only — not a real payout",
    message:
      "A virtual payer, a supported AnomaPay V1 route and an SDK-valid Pay Address. This is a preview only — not a real payout: only the simulation runs (plus a clearly-labelled preview message). Copy and download stay disabled; no funds move and nothing is sent.",
    inputs,
    allow: { generatePreview: true, copyMessage: false, copyProfile: false, downloadProfile: false, simulate: true },
  };
}

/** True only when the guard's decision allows `action` ("simulate" | "generatePreview" | …). */
export function guardAllows(guard, action) {
  return !!(guard && guard.allow && guard.allow[action] === true);
}

/** Build the three `assessPayout` inputs from a classifier result. */
export function guardInputs(fit, { payerSupportsPayAddress = false, sdkValid = false } = {}) {
  return {
    sameSupportedRoute: !!(fit && fit.routeSupported === true),
    payerSupportsPayAddress: payerSupportsPayAddress === true,
    sdkValid: sdkValid === true,
  };
}
