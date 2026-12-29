import test from "node:test";
import assert from "node:assert/strict";
import { rotateCustomerEncryptionBatch } from "../src/customer-key-rotation.ts";
import {
  encryptCustomerField,
  decryptCustomerFieldWithKeyring,
  createPhoneLookupHmac
} from "../src/customer-crypto.ts";

const toBase64Url = bytes => Buffer.from(bytes).toString("base64url");

test("rotation re-encrypts a bounded page, rotates phone HMAC, and scopes updates to one office", async () => {
  const oldKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const newKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const newLookupKey = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const ring = {
    activeKeyId: "new-key",
    legacyKeyId: "old-key",
    keys: { "old-key": oldKey, "new-key": newKey }
  };
  const row = {
    id: "customer-001",
    name_ciphertext: await encryptCustomerField("مشتری نمونه", "office-a", "name", oldKey),
    phone_ciphertext: await encryptCustomerField("+989121234567", "office-a", "phone", oldKey),
    phone_lookup_hmac: await createPhoneLookupHmac("+989121234567", toBase64Url(crypto.getRandomValues(new Uint8Array(32)))),
    notes_ciphertext: await encryptCustomerField("یادداشت", "office-a", "notes", oldKey)
  };
  let selectSql = "";
  let selectBindings = [];
  let updates = [];
  const db = {
    prepare(sql) {
      return {
        bind(...values) {
          if (sql.includes("FROM users")) {
            return { first: async () => ({ role: "admin", status: "active" }) };
          }
          if (sql.startsWith("SELECT")) {
            selectSql = sql;
            selectBindings = values;
            return { all: async () => ({ results: [row] }) };
          }
          return { sql, values };
        }
      };
    },
    batch: async statements => { updates = statements; return statements.map(() => ({ meta: { changes: 1 } })); }
  };
  const result = await rotateCustomerEncryptionBatch(db, "office-a", 123456, null, ring, newLookupKey, { batchSize: 1 });
  assert.equal(result.processed, 1);
  assert.equal(result.nextCursor, "customer-001");
  assert.equal(result.done, false);
  assert.match(selectSql, /office_id = \?1/);
  assert.deepEqual(selectBindings, ["office-a", null, 1]);
  assert.equal(updates.length, 1);
  assert.match(updates[0].sql, /WHERE office_id = \?6 AND id = \?7/);
  const values = updates[0].values;
  assert.equal(await decryptCustomerFieldWithKeyring(values[0], "office-a", "name", ring), "مشتری نمونه");
  assert.equal(await decryptCustomerFieldWithKeyring(values[1], "office-a", "phone", ring), "+989121234567");
  assert.equal(await decryptCustomerFieldWithKeyring(values[3], "office-a", "notes", ring), "یادداشت");
  assert.equal(values[2], await createPhoneLookupHmac("+989121234567", newLookupKey));
  assert.match(updates[0].sql, /phone_lookup_hmac/);
});

test("rotation returns done for an empty page without issuing writes", async () => {
  let writes = 0;
  const db = {
    prepare: sql => ({ bind: (...values) => sql.includes("FROM users")
      ? { first: async () => ({ role: "owner", status: "active" }) }
      : { all: async () => ({ results: [] }) } }),
    batch: async () => { writes++; return []; }
  };
  const key = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const result = await rotateCustomerEncryptionBatch(db, "office-a", 123456, "last-id", {
    activeKeyId: "active", keys: { active: key }
  }, key);
  assert.deepEqual(result, { processed: 0, nextCursor: null, done: true });
  assert.equal(writes, 0);
});


test("rotation rejects agents and inactive members before reading customer rows", async () => {
  let customerReads = 0;
  const db = {
    prepare(sql) {
      return { bind: () => sql.includes("FROM users")
        ? { first: async () => ({ role: "agent", status: "active" }) }
        : { all: async () => { customerReads++; return { results: [] }; } } };
    }
  };
  const key = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  await assert.rejects(() => rotateCustomerEncryptionBatch(db, "office-a", 123456, null,
    { activeKeyId: "active", keys: { active: key } }, key), /owner or admin/);
  assert.equal(customerReads, 0);
});
