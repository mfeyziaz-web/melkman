import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { updateProperty } from "../src/property-service.ts";

class SqliteD1Statement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }

  async first() {
    return this.db.prepare(this.sql).get(...this.values) ?? null;
  }

  async run() {
    const result = this.db.prepare(this.sql).run(...this.values);
    return { meta: { changes: Number(result.changes) } };
  }
}

class SqliteD1Adapter {
  constructor(db) {
    this.db = db;
  }

  prepare(sql) {
    return new SqliteD1Statement(this.db, sql);
  }

  async batch(statements) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function createFixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  // Apply the repository's real migrations instead of maintaining a parallel
  // hand-written schema that can silently drift from production.
  for (const migration of [
    "0001_init.sql",
    "0002_single_owner_per_office.sql",
    "0003_property_query_indexes.sql",
    "0004_guided_property_registration.sql",
    "0005_idempotent_telegram_media.sql",
    "0006_telegram_media_ingest_claims.sql"
  ]) {
    const sql = readFileSync(new URL(`../migrations/${migration}`, import.meta.url), "utf8");
    sqlite.exec(sql);
  }

  sqlite.exec(`
    INSERT INTO offices (id, name, created_at, updated_at)
      VALUES ('office-a', 'Office A', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z');
    INSERT INTO users (id, telegram_user_id, created_at, updated_at)
      VALUES ('user-a', '123', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z');
    INSERT INTO office_memberships (office_id, user_id, role, status, created_at)
      VALUES ('office-a', 'user-a', 'owner', 'active', '2026-12-30T00:00:00Z');
    INSERT INTO properties
      (id, office_id, property_code, deal_type, property_type, status,
       price_total_irr, mortgage_irr, rent_monthly_irr, created_at, updated_at)
      VALUES
      ('property-a', 'office-a', 'A-001', 'sale', 'apartment', 'draft',
       90000000000, 3000000000, 25000000, '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z');
  `);

  return { sqlite, db: new SqliteD1Adapter(sqlite) };
}

function financialState(sqlite, officeId = "office-a") {
  return { ...sqlite.prepare(`
    SELECT deal_type, price_total_irr, mortgage_irr, rent_monthly_irr
    FROM properties WHERE office_id = ?1 AND id = 'property-a'
  `).get(officeId) };
}

test("executes sale to rent normalization against SQLite and preserves only rent fields", async () => {
  const { sqlite, db } = createFixture();
  try {
    const result = await updateProperty(db, "office-a", 123, "property-a", {
      dealType: "rent",
      mortgageIrr: 5000000000,
      rentMonthlyIrr: 35000000
    });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(financialState(sqlite), {
      deal_type: "rent",
      price_total_irr: null,
      mortgage_irr: 5000000000,
      rent_monthly_irr: 35000000
    });
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events").get().count, 1);
  } finally {
    sqlite.close();
  }
});

test("executes rent to mortgage normalization and clears monthly rent", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.prepare(`
      UPDATE properties SET deal_type = 'rent', price_total_irr = NULL,
        mortgage_irr = 4000000000, rent_monthly_irr = 30000000
      WHERE id = 'property-a'
    `).run();
    const result = await updateProperty(db, "office-a", 123, "property-a", { dealType: "mortgage" });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(financialState(sqlite), {
      deal_type: "mortgage",
      price_total_irr: null,
      mortgage_irr: 4000000000,
      rent_monthly_irr: null
    });
  } finally {
    sqlite.close();
  }
});

test("executes mortgage to sale normalization and clears mortgage fields", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.prepare(`
      UPDATE properties SET deal_type = 'mortgage', price_total_irr = NULL,
        mortgage_irr = 4000000000, rent_monthly_irr = NULL
      WHERE id = 'property-a'
    `).run();
    const result = await updateProperty(db, "office-a", 123, "property-a", {
      dealType: "sale",
      priceTotalIrr: 120000000000
    });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(financialState(sqlite), {
      deal_type: "sale",
      price_total_irr: 120000000000,
      mortgage_irr: null,
      rent_monthly_irr: null
    });
  } finally {
    sqlite.close();
  }
});

test("updates only the matching office when two offices have the same property id", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.exec(`
      INSERT INTO offices (id, name, created_at, updated_at)
        VALUES ('office-b', 'Office B', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z');
      INSERT INTO users (id, telegram_user_id, created_at, updated_at)
        VALUES ('user-b', '456', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z');
      INSERT INTO office_memberships (office_id, user_id, role, status, created_at)
        VALUES ('office-b', 'user-b', 'owner', 'active', '2026-12-30T00:00:00Z');
      INSERT INTO properties
        (id, office_id, property_code, deal_type, property_type, status,
         price_total_irr, mortgage_irr, rent_monthly_irr, created_at, updated_at)
        VALUES
        ('property-a', 'office-b', 'B-001', 'sale', 'apartment', 'draft',
         70000000000, NULL, NULL, '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z');
    `);

    const result = await updateProperty(db, "office-b", 456, "property-a", {
      dealType: "rent",
      mortgageIrr: 3000000000,
      rentMonthlyIrr: 25000000
    });

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(financialState(sqlite, "office-a"), {
      deal_type: "sale",
      price_total_irr: 90000000000,
      mortgage_irr: 3000000000,
      rent_monthly_irr: 25000000
    });
    assert.deepEqual(financialState(sqlite, "office-b"), {
      deal_type: "rent",
      price_total_irr: null,
      mortgage_irr: 3000000000,
      rent_monthly_irr: 25000000
    });
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE office_id = 'office-a'").get().count, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events WHERE office_id = 'office-b'").get().count, 1);
  } finally {
    sqlite.close();
  }
});

test("rolls back the property update if the audit insert fails", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.exec(`
      CREATE TRIGGER reject_property_audit
      BEFORE INSERT ON audit_events
      BEGIN
        SELECT RAISE(ABORT, 'simulated audit storage failure');
      END;
    `);
    const before = financialState(sqlite);
    const result = await updateProperty(db, "office-a", 123, "property-a", {
      dealType: "rent",
      mortgageIrr: 5000000000,
      rentMonthlyIrr: 35000000
    });
    assert.equal(result.ok, false);
    assert.deepEqual(financialState(sqlite), before);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events").get().count, 0);
  } finally {
    sqlite.close();
  }
});


for (const dealType of ["pre_sale", "participation"]) {
  test(`preserves sale price and clears rent fields when changing to ${dealType}`, async () => {
    const { sqlite, db } = createFixture();
    try {
      const result = await updateProperty(db, "office-a", 123, "property-a", { dealType });
      assert.deepEqual(result, { ok: true });
      assert.deepEqual(financialState(sqlite), {
        deal_type: dealType,
        price_total_irr: 90000000000,
        mortgage_irr: null,
        rent_monthly_irr: null
      });
    } finally {
      sqlite.close();
    }
  });
}

test("preserves the current sale price when editing a non-financial field", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.prepare(`
      UPDATE properties SET mortgage_irr = NULL, rent_monthly_irr = NULL
      WHERE id = 'property-a'
    `).run();
    const result = await updateProperty(db, "office-a", 123, "property-a", { areaSqm: 90 });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(financialState(sqlite), {
      deal_type: "sale",
      price_total_irr: 90000000000,
      mortgage_irr: null,
      rent_monthly_irr: null
    });
  } finally {
    sqlite.close();
  }
});


test("accepts an explicit null to clear the current deal's price", async () => {
  const { sqlite, db } = createFixture();
  try {
    const result = await updateProperty(db, "office-a", 123, "property-a", { priceTotalIrr: null });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(financialState(sqlite), {
      deal_type: "sale",
      price_total_irr: null,
      mortgage_irr: null,
      rent_monthly_irr: null
    });
  } finally {
    sqlite.close();
  }
});

test("rejects unsafe financial integers without changing the property or audit log", async () => {
  const { sqlite, db } = createFixture();
  try {
    const before = financialState(sqlite);
    const result = await updateProperty(db, "office-a", 123, "property-a", {
      priceTotalIrr: Number.MAX_SAFE_INTEGER + 1
    });
    assert.equal(result.ok, false);
    assert.deepEqual(financialState(sqlite), before);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events").get().count, 0);
  } finally {
    sqlite.close();
  }
});


test("does not carry stale sale fields into a rent transition when new amounts are omitted", async () => {
  const { sqlite, db } = createFixture();
  try {
    const result = await updateProperty(db, "office-a", 123, "property-a", { dealType: "rent" });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(financialState(sqlite), {
      deal_type: "rent",
      price_total_irr: null,
      mortgage_irr: null,
      rent_monthly_irr: null
    });
  } finally {
    sqlite.close();
  }
});

test("does not carry mortgage fields into a sale transition when no sale price is supplied", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.prepare(`
      UPDATE properties SET deal_type = 'mortgage', price_total_irr = NULL,
        mortgage_irr = 4000000000, rent_monthly_irr = NULL
      WHERE office_id = 'office-a' AND id = 'property-a'
    `).run();
    const result = await updateProperty(db, "office-a", 123, "property-a", { dealType: "sale" });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(financialState(sqlite), {
      deal_type: "sale",
      price_total_irr: null,
      mortgage_irr: null,
      rent_monthly_irr: null
    });
  } finally {
    sqlite.close();
  }
});
