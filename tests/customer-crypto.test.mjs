import test from "node:test";
import assert from "node:assert/strict";
import {
  createEncryptedCustomerFields,
  decryptCustomerField,
  encryptCustomerField,
  createPhoneLookupHmac,
  encryptCustomerFieldWithKeyring,
  decryptCustomerFieldWithKeyring,
  createEncryptedCustomerFieldsWithKeyring
} from "../src/customer-crypto.ts";

const toBase64Url = (bytes) => Buffer.from(bytes).toString("base64url");
const encryptionKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const lookupKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const keys = { encryptionKeyBase64Url: encryptionKey, phoneLookupKeyBase64Url: lookupKey };

test("AES-GCM encrypts and decrypts customer fields with a versioned envelope", async () => {
  const encrypted = await encryptCustomerField("مریم رضایی", "office-a", "name", encryptionKey);
  assert.match(encrypted, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(await decryptCustomerField(encrypted, "office-a", "name", encryptionKey), "مریم رضایی");
});

test("uses a fresh nonce so identical plaintext encrypts differently", async () => {
  const a = await encryptCustomerField("same value", "office-a", "name", encryptionKey);
  const b = await encryptCustomerField("same value", "office-a", "name", encryptionKey);
  assert.notEqual(a, b);
});

test("authenticated context prevents cross-office and cross-field decryption", async () => {
  const encrypted = await encryptCustomerField("secret", "office-a", "name", encryptionKey);
  await assert.rejects(() => decryptCustomerField(encrypted, "office-b", "name", encryptionKey));
  await assert.rejects(() => decryptCustomerField(encrypted, "office-a", "notes", encryptionKey));
});

test("rejects tampering, wrong keys, and malformed envelopes", async () => {
  const encrypted = await encryptCustomerField("secret", "office-a", "name", encryptionKey);
  const parts = encrypted.split(".");
  const tampered = Buffer.from(parts[2] ?? "", "base64url");
  tampered[Math.floor(tampered.length / 2)] ^= 1;
  parts[2] = tampered.toString("base64url");
  await assert.rejects(() => decryptCustomerField(parts.join("."), "office-a", "name", encryptionKey));
  const otherKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  await assert.rejects(() => decryptCustomerField(encrypted, "office-a", "name", otherKey));
  await assert.rejects(() => decryptCustomerField("bad-envelope", "office-a", "name", encryptionKey));
});

test("encrypts customer fields and creates a keyed phone lookup digest", async () => {
  const fields = await createEncryptedCustomerFields({
    name: "مریم رضایی", phone: "+989121234567", notes: "تماس عصر"
  }, "office-a", keys);
  assert.match(fields.nameCiphertext, /^v1\./);
  assert.match(fields.phoneCiphertext ?? "", /^v1\./);
  assert.match(fields.notesCiphertext ?? "", /^v1\./);
  assert.match(fields.phoneLookupHmac ?? "", /^[a-f0-9]{64}$/);
  assert.ok(fields.phoneCiphertext);
  assert.equal(await decryptCustomerField(fields.phoneCiphertext, "office-a", "phone", encryptionKey), "+989121234567");
});

test("normalizes phone formatting but rejects malformed phone values", async () => {
  const a = await createPhoneLookupHmac("+98 912-123-4567", lookupKey);
  const b = await createPhoneLookupHmac("+989121234567", lookupKey);
  assert.equal(a, b);
  await assert.rejects(() => createPhoneLookupHmac("abc", lookupKey));
});

test("rejects weak or incorrectly sized keys", async () => {
  await assert.rejects(() => encryptCustomerField("x", "office-a", "name", toBase64Url(new Uint8Array(16))));
  await assert.rejects(() => createPhoneLookupHmac("+989121234567", toBase64Url(new Uint8Array(16))));
});

test("keyring writes a key-identified v2 envelope and decrypts with retained old keys", async () => {
  const oldKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const newKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const oldRing = { activeKeyId: "key-2026-01", keys: { "key-2026-01": oldKey } };
  const oldEnvelope = await encryptCustomerFieldWithKeyring("old record", "office-a", "name", oldRing);
  assert.match(oldEnvelope, /^v2\.key-2026-01\./);

  const rotatedRing = {
    activeKeyId: "key-2026-02",
    legacyKeyId: "key-2026-01",
    keys: { "key-2026-01": oldKey, "key-2026-02": newKey }
  };
  assert.equal(await decryptCustomerFieldWithKeyring(oldEnvelope, "office-a", "name", rotatedRing), "old record");
  const newEnvelope = await encryptCustomerFieldWithKeyring("new record", "office-a", "name", rotatedRing);
  assert.match(newEnvelope, /^v2\.key-2026-02\./);
  assert.equal(await decryptCustomerFieldWithKeyring(newEnvelope, "office-a", "name", rotatedRing), "new record");
});

test("keyring rejects unknown key IDs and malformed keyring identifiers", async () => {
  const ring = { activeKeyId: "active", keys: { active: encryptionKey } };
  const envelope = await encryptCustomerFieldWithKeyring("secret", "office-a", "name", ring);
  await assert.rejects(() => decryptCustomerFieldWithKeyring(envelope.replace("v2.active.", "v2.missing."), "office-a", "name", ring));
  await assert.rejects(() => encryptCustomerFieldWithKeyring("secret", "office-a", "name", { activeKeyId: "../bad", keys: {} }));
});

test("keyring can decrypt legacy v1 envelopes with an explicit legacy key", async () => {
  const oldKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const currentKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const legacyEnvelope = await encryptCustomerField("legacy data", "office-a", "notes", oldKey);
  const ring = {
    activeKeyId: "current",
    legacyKeyId: "legacy",
    keys: { legacy: oldKey, current: currentKey }
  };
  assert.equal(await decryptCustomerFieldWithKeyring(legacyEnvelope, "office-a", "notes", ring), "legacy data");
});

test("encrypts complete customer records with the active keyring and independent phone HMAC", async () => {
  const oldKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const activeKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const independentLookupKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const config = {
    keyring: {
      activeKeyId: "active-2027",
      legacyKeyId: "legacy-2026",
      keys: { "active-2027": activeKey, "legacy-2026": oldKey }
    },
    phoneLookupKeyBase64Url: independentLookupKey
  };
  const fields = await createEncryptedCustomerFieldsWithKeyring({
    name: "مریم رضایی", phone: "+989121234567", notes: "تماس عصر"
  }, "office-a", config);
  assert.match(fields.nameCiphertext, /^v2\.active-2027\./);
  assert.match(fields.phoneCiphertext ?? "", /^v2\.active-2027\./);
  assert.match(fields.notesCiphertext ?? "", /^v2\.active-2027\./);
  assert.equal(await decryptCustomerFieldWithKeyring(fields.nameCiphertext, "office-a", "name", config.keyring), "مریم رضایی");
  assert.equal(await decryptCustomerFieldWithKeyring(fields.phoneCiphertext ?? "", "office-a", "phone", config.keyring), "+989121234567");
  assert.equal(await decryptCustomerFieldWithKeyring(fields.notesCiphertext ?? "", "office-a", "notes", config.keyring), "تماس عصر");
  assert.equal(fields.phoneLookupHmac, await createPhoneLookupHmac("+989121234567", independentLookupKey));
});

test("rejects customer record encryption when active key is missing", async () => {
  await assert.rejects(() => createEncryptedCustomerFieldsWithKeyring(
    { name: "مریم" }, "office-a",
    { keyring: { activeKeyId: "missing", keys: {} }, phoneLookupKeyBase64Url: lookupKey }
  ));
});

test("versioned keyring envelopes remain bound to the office and field context", async () => {
  const ring = { activeKeyId: "tenant-key", keys: { "tenant-key": encryptionKey } };
  const envelope = await encryptCustomerFieldWithKeyring("tenant secret", "office-a", "name", ring);
  await assert.rejects(() => decryptCustomerFieldWithKeyring(envelope, "office-b", "name", ring));
  await assert.rejects(() => decryptCustomerFieldWithKeyring(envelope, "office-a", "notes", ring));
});

test("versioned customer encryption leaves absent optional fields empty", async () => {
  const ring = { activeKeyId: "tenant-key", keys: { "tenant-key": encryptionKey } };
  const fields = await createEncryptedCustomerFieldsWithKeyring({ name: "مریم", phone: null, notes: "" }, "office-a", {
    keyring: ring, phoneLookupKeyBase64Url: lookupKey
  });
  assert.match(fields.nameCiphertext, /^v2\\.tenant-key\\./);
  assert.equal(fields.phoneCiphertext, null);
  assert.equal(fields.notesCiphertext, null);
  assert.equal(fields.phoneLookupHmac, null);
});

