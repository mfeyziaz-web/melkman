import test from "node:test";
import assert from "node:assert/strict";
import { createCustomerRequirement, listCustomerRequirements, updateCustomerRequirement, validateCustomerRequirement } from "../src/customer-requirement-service.ts";

const valid = {
  dealType: "sale",
  propertyTypes: ["apartment", "house"],
  areas: ["سعادت‌آباد", "شهرک غرب"],
  areaMinSqm: 70,
  areaMaxSqm: 140,
  budgetMinIrr: 50000000000,
  budgetMaxIrr: 90000000000,
  bedroomsMin: 2,
  moveInDate: "2027-02-01"
};

test("accepts a valid structured requirement", () => {
  assert.equal(validateCustomerRequirement(valid), null);
});

test("rejects contradictory ranges, invalid enums, duplicate areas, and invalid dates", () => {
  assert.notEqual(validateCustomerRequirement({ ...valid, areaMinSqm: 150 }), null);
  assert.notEqual(validateCustomerRequirement({ ...valid, budgetMinIrr: 100, budgetMaxIrr: 10 }), null);
  assert.notEqual(validateCustomerRequirement({ ...valid, propertyTypes: ["spaceship"] }), null);
  assert.notEqual(validateCustomerRequirement({ ...valid, areas: ["تهران", " تهران "] }), null);
  assert.notEqual(validateCustomerRequirement({ ...valid, moveInDate: "2027-02-31" }), null);
});

test("rejects non-integer IRR budgets and plaintext notes", () => {
  assert.notEqual(validateCustomerRequirement({ ...valid, budgetMinIrr: 100.5 }), null);
  assert.notEqual(validateCustomerRequirement({ ...valid, notesCiphertext: "یادداشت معمولی" }), null);
});

function mockDb(member, customerExists = true, rows = []) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const statement = {
        sql,
        values: [],
        bind(...values) { statement.values = values; calls.push({ sql, values }); return statement; },
        async first() { return member; },
        async all() { return { results: rows }; }
      };
      return statement;
    },
    async batch(statements) {
      return statements.map((statement, index) => ({ meta: { changes: customerExists ? 1 : 0 } }));
    }
  };
}

test("creates a requirement through an atomic batch and scopes customer lookup to office", async () => {
  const db = mockDb({ user_id: "u1", role: "agent", status: "active" });
  const result = await createCustomerRequirement(db, "office-a", 123, "customer-a", valid);
  assert.equal(result.ok, true);
  assert.equal(db.calls.length, 3);
  assert.match(db.calls[1].sql, /c\.office_id = \?2 AND c\.id = \?3 AND c\.status = 'active'/);
  assert.deepEqual(db.calls[1].values.slice(0, 4), [db.calls[1].values[0], "office-a", "customer-a", "sale"]);
  assert.match(db.calls[2].sql, /customer_requirement\.created/);
});

test("does not create requirements for inactive or missing customers", async () => {
  const db = mockDb({ user_id: "u1", role: "owner", status: "active" }, false);
  const result = await createCustomerRequirement(db, "office-a", 123, "missing", valid);
  assert.equal(result.ok, false);
});

test("denies writes to read-only and finance members", async () => {
  for (const role of ["read_only", "finance"]) {
    const db = mockDb({ user_id: "u1", role, status: "active" });
    const result = await createCustomerRequirement(db, "office-a", 123, "customer-a", valid);
    assert.equal(result.ok, false);
    assert.equal(db.calls.length, 1);
  }
});

test("lists structured requirement criteria without returning encrypted notes", async () => {
  const rows = [{
    id: "req1", customer_id: "c1", deal_type: "sale",
    property_types_json: '["apartment"]', areas_json: '["ونک"]',
    area_min_sqm: 80, area_max_sqm: 120, budget_min_irr: 1000, budget_max_irr: 2000,
    bedrooms_min: 2, move_in_date: null, created_at: "now", updated_at: "now"
  }];
  const db = mockDb({ user_id: "u1", role: "read_only", status: "active" }, true, rows);
  const result = await listCustomerRequirements(db, "office-a", 123, "c1");
  assert.equal(result.ok, true);
  assert.deepEqual(result.rows[0]?.areas, ["ونک"]);
  assert.deepEqual(result.rows[0]?.property_types, ["apartment"]);
  assert.ok(!("notes_ciphertext" in (result.rows[0] ?? {})));
  assert.match(db.calls[1].sql, /r\.office_id = \?1 AND r\.customer_id = \?2/);
});

test("updates a requirement atomically within one office and audits the change", async () => {
  const db = mockDb({ user_id: "u1", role: "admin", status: "active" });
  const result = await updateCustomerRequirement(db, "office-a", 123, "req-a", valid);
  assert.equal(result.ok, true);
  assert.equal(db.calls.length, 3);
  assert.ok(db.calls[1].sql.includes("WHERE office_id = ?12 AND id = ?13 AND EXISTS"));
  assert.deepEqual(db.calls[1].values.slice(-2), ["office-a", "req-a"]);
  assert.match(db.calls[2].sql, /customer_requirement\.updated/);
  assert.match(db.calls[2].sql, /JOIN customers c ON c\.office_id = r\.office_id AND c\.id = r\.customer_id/);
  assert.match(db.calls[2].sql, /c\.status = 'active'/);
});

test("rejects invalid updates and denies finance/read-only members", async () => {
  const invalidDb = mockDb({ user_id: "u1", role: "owner", status: "active" });
  assert.equal((await updateCustomerRequirement(invalidDb, "office-a", 123, "req-a", { ...valid, areaMinSqm: 200 })).ok, false);
  assert.equal(invalidDb.calls.length, 0);
  for (const role of ["finance", "read_only"]) {
    const db = mockDb({ user_id: "u1", role, status: "active" });
    assert.equal((await updateCustomerRequirement(db, "office-a", 123, "req-a", valid)).ok, false);
    assert.equal(db.calls.length, 1);
  }
});
