import test from "node:test";
import assert from "node:assert/strict";
import { buildPropertySearchStatement, createProperty, searchProperties, updateProperty, updatePropertyStatus, validatePropertyInput, validatePropertyUpdate } from "../src/property-service.ts";

const valid = {
  propertyCode: "TEH-001",
  dealType: "sale",
  propertyType: "apartment",
  areaSqm: 85,
  neighborhood: "سعادت‌آباد",
  description: "واحد نورگیر"
};

test("accepts a valid property draft", () => {
  assert.equal(validatePropertyInput(valid), null);
});
test("rejects empty or whitespace-containing property codes", () => {
  assert.notEqual(validatePropertyInput({ ...valid, propertyCode: " " }), null);
  assert.notEqual(validatePropertyInput({ ...valid, propertyCode: "TEH 001" }), null);
});
test("rejects unsupported deal and property types", () => {
  assert.notEqual(validatePropertyInput({ ...valid, dealType: "unknown" }), null);
  assert.notEqual(validatePropertyInput({ ...valid, propertyType: "unknown" }), null);
});
test("rejects non-positive or unreasonable area", () => {
  assert.notEqual(validatePropertyInput({ ...valid, areaSqm: 0 }), null);
  assert.notEqual(validatePropertyInput({ ...valid, areaSqm: -5 }), null);
});
test("allows omitted optional fields", () => {
  assert.equal(validatePropertyInput({ propertyCode: "A1", dealType: "rent", propertyType: "house" }), null);
});


test("validates partial property edits and rejects empty edits", () => {
  assert.equal(validatePropertyUpdate({ areaSqm: 95, neighborhood: "جنت‌آباد" }), null);
  assert.notEqual(validatePropertyUpdate({ propertyCode: "BAD CODE" }), null);
  assert.notEqual(validatePropertyUpdate({}), null);
});

test("builds parameterized property filters scoped to one office", () => {
  const query = buildPropertySearchStatement("office-a", {
    status: "active",
    dealType: "sale",
    propertyType: "apartment",
    neighborhood: "سعادت‌آباد",
    areaMinSqm: 70,
    areaMaxSqm: 120,
    limit: 15
  });
  assert.ok(query.sql.includes("WHERE office_id = ?1"));
  assert.ok(query.sql.includes("status = ?4"));
  assert.ok(query.sql.includes("instr(lower(coalesce(neighborhood"));
  assert.deepEqual(query.values, ["office-a", "sale", "apartment", "active", "سعادت‌آباد", 70, 120, 15]);
});

function mockDb(member, rows = []) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const statement = {
        bind(...values) { calls.push({ sql, values }); return statement; },
        async first() { return member; },
        async all() { return { results: rows }; }
      };
      return statement;
    }
  };
}

test("searches only inside the requested office and requires active membership", async () => {
  const db = mockDb({ user_id: "user-1", role: "agent", status: "active" }, []);
  const result = await searchProperties(db, "office-a", 123, { status: "active" });
  assert.equal(result.ok, true);
  assert.equal(db.calls.length, 2);
  assert.ok(db.calls[1].sql.includes("WHERE office_id = ?1"));
  assert.equal(db.calls[1].values[0], "office-a");

  const deniedDb = mockDb({ user_id: "user-2", role: "agent", status: "suspended" });
  const denied = await searchProperties(deniedDb, "office-b", 456);
  assert.equal(denied.ok, false);
  assert.equal(deniedDb.calls.length, 1);
});

test("rejects contradictory area filters", async () => {
  const db = mockDb({ user_id: "user-1", role: "owner", status: "active" });
  const result = await searchProperties(db, "office-a", 123, { areaMinSqm: 120, areaMaxSqm: 70 });
  assert.equal(result.ok, false);
  assert.equal(db.calls.length, 0);
});


function mutationDb(changes = [1, 1]) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; }
      };
      calls.push({ sql, statement });
      return statement;
    },
    async batch(statements) {
      return statements.map((statement, index) => ({
        meta: { changes: changes[index] ?? 0 }
      }));
    }
  };
}

test("creates a property and audit event in one office-scoped D1 batch", async () => {
  const db = mutationDb();
  db.prepare = ((original) => (sql) => {
    const statement = original(sql);
    if (sql.includes("FROM users u JOIN office_memberships")) {
      statement.first = async () => ({ user_id: "user-1", role: "owner", status: "active" });
    }
    return statement;
  })(db.prepare.bind(db));
  const result = await createProperty(db, "office-a", 123, valid);
  assert.equal(result.ok, true);
  assert.equal(db.calls.length, 3);
  assert.ok(db.calls[1].sql.includes("INSERT INTO properties"));
  assert.ok(db.calls[2].sql.includes("WHERE EXISTS (SELECT 1 FROM properties WHERE office_id = ?2 AND id = ?4)"));
});

test("property edit and status changes batch their audit events", async () => {
  const makeDb = () => {
    const db = mutationDb();
    const original = db.prepare.bind(db);
    db.prepare = (sql) => {
      const statement = original(sql);
      if (sql.includes("FROM users u JOIN office_memberships")) {
        statement.first = async () => ({ user_id: "user-1", role: "admin", status: "active" });
      }
      return statement;
    };
    return db;
  };
  const edited = makeDb();
  const editResult = await updateProperty(edited, "office-a", 123, "property-1", { areaSqm: 90 });
  assert.equal(editResult.ok, true);
  assert.equal(edited.calls.length, 3);
  assert.ok(edited.calls[1].sql.includes("UPDATE properties"));
  assert.ok(edited.calls[2].sql.includes("property.updated"));
  assert.deepEqual(edited.calls[2].statement.values[4], JSON.stringify({ changed_fields: ["areaSqm"] }));
  assert.equal(edited.calls[2].statement.values[4].includes("90"), false, "audit metadata must not store raw property values");

  const statusDb = makeDb();
  const statusResult = await updatePropertyStatus(statusDb, "office-a", 123, "property-1", "active");
  assert.equal(statusResult.ok, true);
  assert.equal(statusDb.calls.length, 3);
  assert.ok(statusDb.calls[2].sql.includes("property.status_changed"));
});

test("does not report success when the property update did not change a row", async () => {
  const db = mutationDb([0, 0]);
  const original = db.prepare.bind(db);
  db.prepare = (sql) => {
    const statement = original(sql);
    if (sql.includes("FROM users u JOIN office_memberships")) {
      statement.first = async () => ({ user_id: "user-1", role: "owner", status: "active" });
    }
    return statement;
  };
  const result = await updatePropertyStatus(db, "office-a", 123, "missing-property", "active");
  assert.equal(result.ok, false);
  assert.match(result.message, /پیدا نشد/);
});

import { buildListingDraft, generateListingDraft } from "../src/property-service.ts";

test("builds a Persian listing draft only from recorded property fields", () => {
  const draft = buildListingDraft({
    property_code: "A-12", deal_type: "rent", property_type: "apartment", status: "draft",
    district: "منطقه ۲", neighborhood: "سعادت‌آباد", area_sqm: 90, building_age_years: 5,
    floor_number: 3, total_floors: 6, bedrooms: 2, price_total_irr: null,
    mortgage_irr: 5000000000, rent_monthly_irr: 25000000,
    features_json: '["پارکینگ","آسانسور",12]', description: "نورگیر و خوش‌نقشه"
  });
  assert.match(draft, /آپارتمان برای رهن و اجاره/);
  assert.match(draft, /۹۰|90/);
  assert.match(draft, /پارکینگ، آسانسور/);
  assert.doesNotMatch(draft, /12/);
  assert.match(draft, /پیش‌نویس/);
  assert.ok(draft.includes("\n"), "listing fields should be separated by actual line breaks");
  assert.equal(draft.includes("\\n"), false, "listing draft should not contain literal backslash-n text");
});

test("generates listing drafts only for active office members and draft/active properties", async () => {
  const row = {
    property_code: "A-12", deal_type: "sale", property_type: "apartment", status: "active",
    district: null, neighborhood: "ونک", area_sqm: 80, building_age_years: null,
    floor_number: null, total_floors: null, bedrooms: 2, price_total_irr: 80000000000,
    mortgage_irr: null, rent_monthly_irr: null, features_json: "[]", description: null
  };
  const makeDb = (member, property) => ({
    prepare(sql) {
      const statement = { bind() { return statement; } };
      if (sql.includes("FROM users u JOIN office_memberships")) statement.first = async () => member;
      else statement.first = async () => property;
      return statement;
    }
  });
  const result = await generateListingDraft(makeDb({ user_id: "u1", role: "read_only", status: "active" }, row), "office-a", 123, "p1");
  assert.equal(result.ok, true);
  if (result.ok) assert.match(result.text, /۸۰٬۰۰۰٬۰۰۰٬۰۰۰|80/);
  const denied = await generateListingDraft(makeDb({ user_id: "u1", role: "agent", status: "suspended" }, row), "office-a", 123, "p1");
  assert.equal(denied.ok, false);
  const closed = await generateListingDraft(makeDb({ user_id: "u1", role: "agent", status: "active" }, { ...row, status: "sold" }), "office-a", 123, "p1");
  assert.equal(closed.ok, false);
});

test("validates guided bedrooms and monetary fields", () => {
  assert.equal(validatePropertyInput({ ...valid, bedrooms: 2, priceTotalIrr: 50000000000 }), null);
  assert.notEqual(validatePropertyInput({ ...valid, bedrooms: 31 }), null);
  assert.notEqual(validatePropertyInput({ ...valid, rentMonthlyIrr: -1 }), null);
  assert.notEqual(validatePropertyUpdate({ mortgageIrr: 1.5 }), null);
});
test("guided property update maps bedroom and price fields to database columns", async () => {
  const db = mutationDb();
  const original = db.prepare.bind(db);
  db.prepare = (sql) => {
    const statement = original(sql);
    if (sql.includes("FROM users u JOIN office_memberships")) statement.first = async () => ({ user_id: "user-1", role: "agent", status: "active" });
    return statement;
  };
  const result = await updateProperty(db, "office-a", 123, "property-1", { bedrooms: 2, priceTotalIrr: 50000000000 });
  assert.equal(result.ok, true);
  assert.ok(db.calls[1].sql.includes("bedrooms = ?1"));
  assert.match(db.calls[1].sql, /price_total_irr = CASE WHEN/);
  assert.deepEqual(db.calls[1].statement.values.slice(0, 2), [2, 50000000000]);
});


test("normalizes monetary columns atomically when a property's deal type changes", async () => {
  const makeDb = () => {
    const db = mutationDb();
    const original = db.prepare.bind(db);
    db.prepare = (sql) => {
      const statement = original(sql);
      if (sql.includes("FROM users u JOIN office_memberships")) {
        statement.first = async () => ({ user_id: "user-1", role: "admin", status: "active" });
      }
      return statement;
    };
    return db;
  };

  const rent = makeDb();
  assert.equal((await updateProperty(rent, "office-a", 123, "p1", {
    dealType: "rent", mortgageIrr: 5000000000, rentMonthlyIrr: 25000000
  })).ok, true);
  const rentSql = rent.calls[1].sql;
  assert.ok(rentSql.includes("deal_type = ?1"));
  assert.match(rentSql, /price_total_irr = CASE WHEN/);
  assert.match(rentSql, /mortgage_irr = CASE WHEN/);
  assert.match(rentSql, /rent_monthly_irr = CASE WHEN/);
  assert.deepEqual(rent.calls[1].statement.values.slice(0, 3), ["rent", 5000000000, 25000000]);

  const mortgage = makeDb();
  await updateProperty(mortgage, "office-a", 123, "p1", { dealType: "mortgage" });
  assert.ok(mortgage.calls[1].sql.includes("mortgage_irr = CASE WHEN deal_type IN ('rent', 'mortgage') AND ?1 IN ('rent', 'mortgage') THEN mortgage_irr ELSE NULL END"));
  assert.ok(mortgage.calls[1].sql.includes("rent_monthly_irr = CASE WHEN deal_type = 'rent' AND ?1 = 'rent' THEN rent_monthly_irr ELSE NULL END"));

  const sale = makeDb();
  await updateProperty(sale, "office-a", 123, "p1", { dealType: "sale" });
  assert.ok(sale.calls[1].sql.includes("price_total_irr = CASE WHEN deal_type IN ('sale', 'pre_sale', 'participation') AND ?1 IN ('sale', 'pre_sale', 'participation') THEN price_total_irr ELSE NULL END"));
  assert.ok(sale.calls[1].sql.includes("mortgage_irr = CASE WHEN deal_type IN ('rent', 'mortgage') AND ?1 IN ('rent', 'mortgage') THEN mortgage_irr ELSE NULL END"));
});
