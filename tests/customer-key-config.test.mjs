import test from "node:test";
import assert from "node:assert/strict";
import { parseCustomerCryptoConfig } from "../src/customer-key-config.ts";

const b64 = bytes => Buffer.from(bytes).toString("base64url");
const aes = b64(crypto.getRandomValues(new Uint8Array(32)));
const lookup = b64(crypto.getRandomValues(new Uint8Array(32)));

test("parses a valid keyring and keeps the active and legacy key IDs", () => {
  const result = parseCustomerCryptoConfig(JSON.stringify({
    activeKeyId: "current_1", legacyKeyId: "old_1",
    keys: { current_1: aes, old_1: aes }, phoneLookupKeyBase64Url: lookup
  }));
  assert.equal(result.keyring.activeKeyId, "current_1");
  assert.equal(result.keyring.legacyKeyId, "old_1");
  assert.deepEqual(Object.keys(result.keyring.keys).sort(), ["current_1", "old_1"]);
  assert.equal(result.phoneLookupKeyBase64Url, lookup);
});

test("rejects malformed, oversized, and non-object configuration", () => {
  for (const raw of ["", "{", "[]", "null", " ".repeat(16_385)]) {
    assert.throws(() => parseCustomerCryptoConfig(raw));
  }
});

test("rejects unknown fields and invalid key IDs", () => {
  assert.throws(() => parseCustomerCryptoConfig(JSON.stringify({
    activeKeyId: "current", keys: { current: aes },
    phoneLookupKeyBase64Url: lookup, plaintextName: "must-not-be-accepted"
  })), /unsupported fields/);
  assert.throws(() => parseCustomerCryptoConfig(JSON.stringify({
    activeKeyId: "../bad", keys: { current: aes }, phoneLookupKeyBase64Url: lookup
  })), /active/);
});

test("requires active and legacy key IDs to resolve to supplied AES-256 keys", () => {
  assert.throws(() => parseCustomerCryptoConfig(JSON.stringify({
    activeKeyId: "missing", keys: { current: aes }, phoneLookupKeyBase64Url: lookup
  })), /Active/);
  assert.throws(() => parseCustomerCryptoConfig(JSON.stringify({
    activeKeyId: "current", legacyKeyId: "missing",
    keys: { current: aes }, phoneLookupKeyBase64Url: lookup
  })), /Legacy/);
  assert.throws(() => parseCustomerCryptoConfig(JSON.stringify({
    activeKeyId: "current", keys: { current: b64(new Uint8Array(16)) },
    phoneLookupKeyBase64Url: lookup
  })), /32-byte AES/);
});

test("requires an independent lookup key of at least 32 bytes", () => {
  assert.throws(() => parseCustomerCryptoConfig(JSON.stringify({
    activeKeyId: "current", keys: { current: aes },
    phoneLookupKeyBase64Url: b64(new Uint8Array(16))
  })), /lookup key/);
});

test("rejects invalid base64url and excessive key counts", () => {
  assert.throws(() => parseCustomerCryptoConfig(JSON.stringify({
    activeKeyId: "current", keys: { current: "not+base64" },
    phoneLookupKeyBase64Url: lookup
  })));
  const keys = Object.fromEntries(Array.from({ length: 17 }, (_, i) => ["k" + i, aes]));
  assert.throws(() => parseCustomerCryptoConfig(JSON.stringify({
    activeKeyId: "k0", keys, phoneLookupKeyBase64Url: lookup
  })), /number/);
});
