import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerFromPlaintext } from "../src/customer-application-service.ts";
import { decryptCustomerFieldWithKeyring } from "../src/customer-crypto.ts";

const b64 = bytes => Buffer.from(bytes).toString("base64url");
const aes = b64(crypto.getRandomValues(new Uint8Array(32)));
const hmac = b64(crypto.getRandomValues(new Uint8Array(32)));
const config = JSON.stringify({ activeKeyId: "active", keys: { active: aes }, phoneLookupKeyBase64Url: hmac });

function dbMock() {
  const calls = [];
  return { calls, prepare(sql) {
    const statement = { bind(...values) { calls.push({ sql, values }); return statement; },
      async first() { return { user_id: "u1", role: "agent", status: "active" }; },
      async run() { return { meta: { changes: 1 } }; } };
    return statement;
  }, async batch(statements) {
    return statements.map(() => ({ meta: { changes: 1 } }));
  }};
}

test("encrypts plaintext customer fields before persistence", async () => {
  const db = dbMock();
  const result = await createCustomerFromPlaintext(db, "office-1", 123, {
    customerKind: "buyer", name: "مریم رضایی", phone: "+989121234567", notes: "تماس عصر"
  }, config);
  assert.equal(result.ok, true);
  const insert = db.calls.find(call => call.sql.includes("INSERT INTO customers"));
  assert.ok(insert);
  const values = insert.values;
  assert.notEqual(values[3], "مریم رضایی");
  assert.match(values[3], /^v2\.active\./);
  assert.equal(await decryptCustomerFieldWithKeyring(values[3], "office-1", "name", { activeKeyId: "active", keys: { active: aes } }), "مریم رضایی");
  assert.equal(await decryptCustomerFieldWithKeyring(values[4], "office-1", "phone", { activeKeyId: "active", keys: { active: aes } }), "+989121234567");
  assert.equal(await decryptCustomerFieldWithKeyring(values[7], "office-1", "notes", { activeKeyId: "active", keys: { active: aes } }), "تماس عصر");
  assert.match(values[5], /^[a-f0-9]{64}$/);
});

test("fails closed when crypto configuration is missing or malformed", async () => {
  const db = dbMock();
  const missing = await createCustomerFromPlaintext(db, "office-1", 123,
    { customerKind: "buyer", name: "مریم رضایی" }, "");
  assert.equal(missing.ok, false);
  assert.equal(db.calls.length, 0);
});

test("does not persist plaintext when customer input validation fails", async () => {
  const db = dbMock();
  const result = await createCustomerFromPlaintext(db, "office-1", 123,
    { customerKind: "buyer", name: "" }, config);
  assert.equal(result.ok, false);
  assert.equal(db.calls.filter(call => call.sql.includes("INSERT INTO customers")).length, 0);
});
