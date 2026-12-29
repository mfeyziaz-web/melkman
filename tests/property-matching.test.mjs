import test from "node:test";
import assert from "node:assert/strict";
import { scorePropertyMatch, matchPropertiesToRequirement } from "../src/property-matching.ts";

const requirement = {
  id: "req1", deal_type: "sale", property_types_json: '["apartment"]',
  areas_json: '["ونک","سعادت‌آباد"]', area_min_sqm: 80, area_max_sqm: 120,
  budget_min_irr: 500, budget_max_irr: 900, bedrooms_min: 2
};
const property = {
  id: "p1", property_code: "TEH-1", deal_type: "sale", property_type: "apartment",
  area_sqm: 100, neighborhood: "ونک", bedrooms: 3, price_total_irr: 700,
  mortgage_irr: null, rent_monthly_irr: null
};

test("scores a fully matching property and explains every criterion", () => {
  const result = scorePropertyMatch(requirement, property);
  assert.equal(result.score, 100);
  assert.equal(result.matched.length, 6);
  assert.deepEqual(result.unmatched, []);
});

test("penalizes missing or mismatching property attributes transparently", () => {
  const result = scorePropertyMatch(requirement, { ...property, area_sqm: null, neighborhood: "تهرانپارس", bedrooms: 1 });
  assert.ok(result.score < 100);
  assert.deepEqual(result.unmatched, ["متراژ", "محله", "تعداد اتاق"]);
});

test("uses monthly rent for rent budgets and mortgage for mortgage budgets", () => {
  const rentReq = { ...requirement, deal_type: "rent", budget_min_irr: 100, budget_max_irr: 200 };
  const rentProperty = { ...property, deal_type: "rent", rent_monthly_irr: 150 };
  assert.ok(scorePropertyMatch(rentReq, rentProperty).matched.includes("اجاره ماهانه"));
  const mortgageReq = { ...requirement, deal_type: "mortgage", budget_min_irr: 100, budget_max_irr: 200 };
  const mortgageProperty = { ...property, deal_type: "mortgage", mortgage_irr: 150 };
  assert.ok(scorePropertyMatch(mortgageReq, mortgageProperty).matched.includes("رهن"));
});

test("does not score unrequested optional criteria", () => {
  const minimal = { ...requirement, property_types_json: "[]", areas_json: "[]",
    area_min_sqm: null, area_max_sqm: null, budget_min_irr: null, budget_max_irr: null, bedrooms_min: null };
  assert.equal(scorePropertyMatch(minimal, property).score, 100);
});

function mockDb(member, requirementRow, properties) {
  const calls = [];
  let query = 0;
  return { calls, prepare(sql) {
    const statement = { sql, values: [], bind(...values) { statement.values = values; calls.push({sql,values}); return statement; },
      async first() { query++; return query === 1 ? member : requirementRow; },
      async all() { return { results: properties }; } };
    return statement;
  }};
}

test("queries only active properties and requirement inside the selected office", async () => {
  const db = mockDb({role:"agent",status:"active"}, requirement, [property]);
  const result = await matchPropertiesToRequirement(db, "office-a", 123, "req1");
  assert.equal(result.ok, true);
  assert.equal(result.rows[0].score, 100);
  assert.match(db.calls[1].sql, /r\.office_id = \?1 AND r\.id = \?2/);
  assert.match(db.calls[2].sql, /office_id = \?1 AND status = 'active' AND deal_type = \?2/);
});

test("denies inactive membership before querying requirements or properties", async () => {
  const db = mockDb({role:"agent",status:"suspended"}, requirement, [property]);
  const result = await matchPropertiesToRequirement(db, "office-a", 123, "req1");
  assert.equal(result.ok, false);
  assert.equal(db.calls.length, 1);
});
