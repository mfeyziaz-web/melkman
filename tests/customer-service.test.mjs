import test from "node:test";
import assert from "node:assert/strict";
import { createCustomer, listCustomers, updateCustomerStatus, validateCustomerInput } from "../src/customer-service.ts";

const valid = {
  customerKind: "buyer",
  nameCiphertext: "v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA",
  phoneCiphertext: "v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA",
  phoneLookupHmac: "a".repeat(64),
  consentRecordedAt: "2026-12-30T00:00:00.000Z",
  notesCiphertext: "v2.key_1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA"
};

test("accepts encrypted customer data", () => {
  assert.equal(validateCustomerInput(valid), null);
});

test("rejects plaintext or missing customer name envelope", () => {
  assert.notEqual(validateCustomerInput({ ...valid, nameCiphertext: "علی رضایی" }), null);
  assert.notEqual(validateCustomerInput({ ...valid, nameCiphertext: "" }), null);
});

test("rejects unsupported customer kind and malformed lookup digest", () => {
  assert.notEqual(validateCustomerInput({ ...valid, customerKind: "broker" }), null);
  assert.notEqual(validateCustomerInput({ ...valid, phoneLookupHmac: "not-a-digest" }), null);
});

function mockDb(member, rows = [], changes = 1, batchError = false) {
  const calls = [];
  let batchCount = 0;
  return {
    calls,
    get batchCount() { return batchCount; },
    async batch(statements) {
      batchCount += 1;
      if (batchError) throw new Error("simulated audit insert failure");
      return statements.map(() => ({ meta: { changes } }));
    },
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
  assert.equal(db.batchCount, 1);
  assert.ok(db.calls[1].sql.includes("INSERT INTO customers"));
  assert.equal(db.calls[1].values[1], "office-a");
  assert.equal(db.calls[1].values[3], valid.nameCiphertext);

  const deniedDb = mockDb({ user_id: "user-2", role: "read_only", status: "active" });
  const denied = await createCustomer(deniedDb, "office-a", 456, valid);
  assert.equal(denied.ok, false);
  assert.equal(deniedDb.calls.length, 1);
});

test("does not report customer creation as successful when the atomic batch fails", async () => {
  const db = mockDb({ user_id: "user-1", role: "agent", status: "active" }, [], 1, true);
  const result = await createCustomer(db, "office-a", 123, valid);
  assert.equal(result.ok, false);
  assert.equal(db.batchCount, 1);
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
  assert.equal(db.batchCount, 1);
  assert.ok(db.calls[1].sql.includes("WHERE office_id = ?3 AND id = ?4"));

  const deniedDb = mockDb({ user_id: "user-2", role: "finance", status: "active" });
  const denied = await updateCustomerStatus(deniedDb, "office-a", 456, "customer-1", "blocked");
  assert.equal(denied.ok, false);
  assert.equal(deniedDb.calls.length, 1);
});

test("rejects malformed or non-canonical AES-GCM envelopes", () => {
  for (const value of [
    "علی رضایی",
    "v1:0123456789abcdef:encrypted",
    "v1.AAAAAAAAAAAAAAAA.AQ",
    "v2.bad.key.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA",
    "v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.trailing"
  ]) {
    assert.notEqual(validateCustomerInput({ ...valid, nameCiphertext: value }), null);
  }
  assert.notEqual(validateCustomerInput({ ...valid, phoneCiphertext: "plain phone value" }), null);
  assert.notEqual(validateCustomerInput({ ...valid, notesCiphertext: "plaintext notes" }), null);
});
