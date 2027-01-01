import test from "node:test";
import assert from "node:assert/strict";
import { createCustomer, listCustomers, updateCustomerStatus, validateCustomerInput } from "../src/customer-service.ts";
import { encryptCustomerField } from "../src/customer-crypto.ts";

const testKey = Buffer.alloc(32, 7).toString("base64url");
const validNameEnvelope = await encryptCustomerField("علی رضایی", "office-a", "name", testKey);
const validPhoneEnvelope = await encryptCustomerField("+989121234567", "office-a", "phone", testKey);
const validNotesEnvelope = await encryptCustomerField("پیگیری عصر", "office-a", "notes", testKey);

const valid = {
  customerKind: "buyer",
  nameCiphertext: validNameEnvelope,
  phoneCiphertext: validPhoneEnvelope,
  phoneLookupHmac: "a".repeat(64),
  consentRecordedAt: "2026-12-30T00:00:00.000Z",
  notesCiphertext: validNotesEnvelope
};

test("accepts encrypted customer data", () => {
  assert.equal(validateCustomerInput(valid), null);
});

test("rejects plaintext or missing customer name envelope", () => {
  assert.notEqual(validateCustomerInput({ ...valid, nameCiphertext: "علی رضایی" }), null);
  assert.notEqual(validateCustomerInput({ ...valid, nameCiphertext: "v1.AAAAAAAAAAAAAAAA.dGV4dA" }), null);
  assert.notEqual(validateCustomerInput({ ...valid, nameCiphertext: "v2.bad.key.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA" }), null);
  assert.notEqual(validateCustomerInput({ ...valid, phoneCiphertext: "plain text that is long enough" }), null);
  assert.notEqual(validateCustomerInput({ ...valid, notesCiphertext: "v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA" }), null);
  assert.notEqual(validateCustomerInput({ ...valid, nameCiphertext: "" }), null);
});

test("rejects unsupported customer kind and malformed lookup digest", () => {
  assert.notEqual(validateCustomerInput({ ...valid, customerKind: "broker" }), null);
  assert.notEqual(validateCustomerInput({ ...valid, phoneLookupHmac: "not-a-digest" }), null);
});

function mockDb(member, rows = [], changes = 1) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const statement = {
        bind(...values) { calls.push({ sql, values }); return statement; },
        async first() { return member; },
        async all() { return { results: rows }; },
        async run() { return { meta: { changes } }; }
      };
      return statement;
    }
  };
}

test("creates a customer only for an active writable office member", async () => {
  const db = mockDb({ user_id: "user-1", role: "agent", status: "active" });
  const result = await createCustomer(db, "office-a", 123, valid);
  assert.equal(result.ok, true);
  assert.equal(db.calls.length, 3);
  assert.ok(db.calls[1].sql.includes("INSERT INTO customers"));
  assert.equal(db.calls[1].values[1], "office-a");
  assert.equal(db.calls[1].values[3], valid.nameCiphertext);

  const deniedDb = mockDb({ user_id: "user-2", role: "read_only", status: "active" });
  const denied = await createCustomer(deniedDb, "office-a", 456, valid);
  assert.equal(denied.ok, false);
  assert.equal(deniedDb.calls.length, 1);
});

test("lists customer metadata only and scopes the query to one office", async () => {
  const rows = [{ id: "c-1", customer_kind: "buyer", status: "active", consent_recorded_at: null,
    created_at: "now", updated_at: "now" }];
  const db = mockDb({ user_id: "user-1", role: "read_only", status: "active" }, rows);
  const result = await listCustomers(db, "office-a", 123, 500);
  assert.equal(result.ok, true);
  assert.equal(result.rows.length, 1);
  assert.ok(db.calls[1].sql.includes("WHERE office_id = ?1"));
  assert.deepEqual(db.calls[1].values, ["office-a", 50]);
});

test("updates customer status only for writable members and same-office records", async () => {
  const db = mockDb({ user_id: "user-1", role: "owner", status: "active" });
  const result = await updateCustomerStatus(db, "office-a", 123, "customer-1", "inactive");
  assert.equal(result.ok, true);
  assert.ok(db.calls[1].sql.includes("WHERE office_id = ?3 AND id = ?4"));

  const deniedDb = mockDb({ user_id: "user-2", role: "finance", status: "active" });
  const denied = await updateCustomerStatus(deniedDb, "office-a", 456, "customer-1", "blocked");
  assert.equal(denied.ok, false);
  assert.equal(deniedDb.calls.length, 1);
});
