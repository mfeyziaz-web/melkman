import test from "node:test";
import assert from "node:assert/strict";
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
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE offices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Tehran',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      telegram_user_id TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE office_memberships (
      office_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id),
      role TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      PRIMARY KEY (office_id, user_id),
      FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
    );
    CREATE TABLE properties (
      id TEXT NOT NULL,
      office_id TEXT NOT NULL,
      property_code TEXT NOT NULL,
      deal_type TEXT NOT NULL,
      property_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      area_sqm REAL,
      bedrooms INTEGER,
      price_total_irr INTEGER,
      mortgage_irr INTEGER,
      rent_monthly_irr INTEGER,
      neighborhood TEXT,
      description TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (office_id, id),
      UNIQUE (office_id, property_code),
      FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE
    );
    CREATE TABLE audit_events (
      id TEXT NOT NULL,
      office_id TEXT NOT NULL,
      actor_user_id TEXT,
      event_type TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      PRIMARY KEY (office_id, id),
      FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE,
      FOREIGN KEY (office_id, actor_user_id)
        REFERENCES office_memberships(office_id, user_id) ON DELETE RESTRICT
    );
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

function financialState(sqlite) {
  return { ...sqlite.prepare(`
    SELECT deal_type, price_total_irr, mortgage_irr, rent_monthly_irr
    FROM properties WHERE id = 'property-a'
  `).get() };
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

test("does not update a property outside the requested office", async () => {
  const { sqlite, db } = createFixture();
  try {
    const result = await updateProperty(db, "office-b", 123, "property-a", {
      dealType: "rent",
      rentMonthlyIrr: 20000000
    });
    assert.equal(result.ok, false);
    assert.deepEqual(financialState(sqlite), {
      deal_type: "sale",
      price_total_irr: 90000000000,
      mortgage_irr: 3000000000,
      rent_monthly_irr: 25000000
    });
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events").get().count, 0);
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
