import test from "node:test";
import assert from "node:assert/strict";
import * as Anoma from "@anomaorg/anoma-app-sdk";

const IKM = new TextEncoder().encode("agent-payout-page-test-seed");
const SALT = "agent-payout-page-test";

function keysEqual(a, b) {
  for (const k of ["authorityPublicKey", "discoveryPublicKey", "encryptionPublicKey", "nullifierKeyCommitment"]) {
    assert.deepEqual(Array.from(a[k]), Array.from(b[k]), k);
  }
}

test("SDK produces a valid Pay Address from a deterministic keyring", () => {
  const k = Anoma.createUserKeyringFromIkm(IKM, SALT);
  const keys = Anoma.extractUserPublicKeys(k);
  const addr = Anoma.encodePayAddress(keys);
  assert.equal(typeof addr, "string");
  assert.match(addr, /^[A-Za-z0-9_-]+$/);
  assert.equal(addr.length, 184); // observed with @anomaorg/anoma-app-sdk 2.0.1
  assert.equal(Anoma.isValidPayAddress(addr), true);
  assert.equal(Anoma.getPayAddressFromKeyring(k), addr);
});

test("same seed reproduces the same Pay Address", () => {
  const a = Anoma.getPayAddressFromKeyring(Anoma.createUserKeyringFromIkm(IKM, SALT));
  const b = Anoma.getPayAddressFromKeyring(Anoma.createUserKeyringFromIkm(IKM, SALT));
  assert.equal(a, b);
  const c = Anoma.getPayAddressFromKeyring(Anoma.createUserKeyringFromIkm(IKM, SALT + "-other"));
  assert.notEqual(a, c);
});

test("two fresh keyrings are different", () => {
  const a = Anoma.getPayAddressFromKeyring(Anoma.createUserKeyring());
  const b = Anoma.getPayAddressFromKeyring(Anoma.createUserKeyring());
  assert.notEqual(a, b);
  assert.equal(Anoma.isValidPayAddress(a), true);
  assert.equal(Anoma.isValidPayAddress(b), true);
});

test("decode(encode(keys)) returns the same four public keys", () => {
  const keys = Anoma.extractUserPublicKeys(Anoma.createUserKeyringFromIkm(IKM, SALT));
  const decoded = Anoma.decodePayAddress(Anoma.encodePayAddress(keys));
  keysEqual(keys, decoded);
  assert.equal(decoded.authorityPublicKey.length, 33);
  assert.equal(decoded.discoveryPublicKey.length, 33);
  assert.equal(decoded.encryptionPublicKey.length, 33);
  assert.equal(decoded.nullifierKeyCommitment.length, 32);
});

test("a mutated address or garbage fails validation", () => {
  const addr = Anoma.getPayAddressFromKeyring(Anoma.createUserKeyringFromIkm(IKM, SALT));
  const flip = (s, i) => s.slice(0, i) + (s[i] === "A" ? "B" : "A") + s.slice(i + 1);
  assert.equal(Anoma.isValidPayAddress(flip(addr, 0)), false);
  assert.equal(Anoma.isValidPayAddress(flip(addr, 60)), false);
  assert.equal(Anoma.isValidPayAddress(flip(addr, addr.length - 1)), false);
  assert.equal(Anoma.isValidPayAddress(addr.slice(0, -1)), false);
  assert.equal(Anoma.isValidPayAddress(""), false);
  assert.equal(Anoma.isValidPayAddress("not-a-pay-address"), false);
});

test("keyring JSON round-trip preserves the Pay Address", () => {
  const k = Anoma.createUserKeyringFromIkm(IKM, SALT);
  const json = JSON.parse(JSON.stringify(Anoma.toUserKeyringJson(k)));
  const k2 = Anoma.fromUserKeyringJson(json);
  assert.equal(Anoma.getPayAddressFromKeyring(k2), Anoma.getPayAddressFromKeyring(k));
});
