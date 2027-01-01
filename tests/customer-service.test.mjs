import test from "node:test";
import assert from "node:assert/strict";
import { createCustomer, listCustomers, updateCustomerStatus, validateCustomerInput } from "../src/customer-service.ts";

const valid = {
  customerKind: "buyer",
  nameCiphertext: "v1:0123456789abcdef:encrypted-payload",
  phoneCiphertext: "v1:fedcba9876543210:encrypted-phone",
  phoneLookupHmac: "a".repeat(64),
  consentRecordedAt: "2026-12-30T00:00:00.000Z",
  notesCiphertext: "v1:0123456789abcdef:encrypted-notes"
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
    },
    async batch(statements) {
      if (batchError) throw new Error("simulated audit failure");
      return statements.map(() => ({ meta: { changes } }));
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


test("rolls back customer creation when the atomic batch fails", async () => {
  const db = mockDb({ user_id: "user-1", role: "owner", status: "active" }, [], 1, true);
  const result = await createCustomer(db, "office-a", 123, valid);
  assert.equal(result.ok, false);
  assert.equal(db.calls.filter(call => call.sql.includes("INSERT INTO customers")).length, 1);
  assert.equal(db.calls.filter(call => call.sql.includes("INSERT INTO audit_events")).length, 1);
});

test("rolls back status update when the atomic batch fails", async () => {
  const db = mockDb({ user_id: "user-1", role: "owner", status: "active" }, [], 1, true);
  const result = await updateCustomerStatus(db, "office-a", 123, "customer-1", "inactive");
  assert.equal(result.ok, false);
  assert.equal(db.calls.filter(call => call.sql.includes("UPDATE customers")).length, 1);
  assert.equal(db.calls.filter(call => call.sql.includes("INSERT INTO audit_events")).length, 1);
});
