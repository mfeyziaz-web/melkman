import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createCustomer, updateCustomerStatus } from "../src/customer-service.ts";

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

  async all() {
    const result = this.db.prepare(this.sql).all(...this.values);
    return { results: result };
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
  for (const migration of [
    "0001_init.sql",
    "0002_single_owner_per_office.sql",
    "0003_property_query_indexes.sql",
    "0004_guided_property_registration.sql",
    "0005_idempotent_telegram_media.sql",
    "0006_telegram_media_ingest_claims.sql"
  ]) {
    sqlite.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), "utf8"));
  }

  sqlite.exec(`
    INSERT INTO offices (id, name, created_at, updated_at)
      VALUES ('office-a', 'Office A', '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z');
    INSERT INTO users (id, telegram_user_id, created_at, updated_at)
      VALUES ('user-a', '123', '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z');
    INSERT INTO office_memberships (office_id, user_id, role, status, created_at)
      VALUES ('office-a', 'user-a', 'owner', 'active', '2027-01-01T00:00:00Z');
  `);

  return { sqlite, db: new SqliteD1Adapter(sqlite) };
}

const validCustomer = {
  customerKind: "buyer",
  nameCiphertext: "v2.test-key.valid-encrypted-envelope",
  phoneCiphertext: "v2.test-key.valid-encrypted-phone",
  phoneLookupHmac: "a".repeat(64),
  notesCiphertext: "v2.test-key.valid-encrypted-notes",
  consentRecordedAt: "2027-01-01T00:00:00.000Z"
};

test("creates customer and audit event atomically in SQLite", async () => {
  const { sqlite, db } = createFixture();
  try {
    const result = await createCustomer(db, "office-a", 123, validCustomer);
    assert.equal(result.ok, true);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM customers WHERE office_id = 'office-a'").get().count, 1);
    const audit = sqlite.prepare("SELECT event_type, entity_type, entity_id, metadata_json FROM audit_events WHERE office_id = 'office-a'").get();
    assert.equal(audit.event_type, "customer.created");
    assert.equal(audit.entity_type, "customer");
    assert.equal(audit.entity_id, result.id);
    assert.deepEqual(JSON.parse(audit.metadata_json), { customer_kind: "buyer" });
  } finally {
    sqlite.close();
  }
});

test("rolls back customer creation when the audit insert fails", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.exec(`
      CREATE TRIGGER reject_customer_created_audit
      BEFORE INSERT ON audit_events
      WHEN NEW.event_type = 'customer.created'
      BEGIN
        SELECT RAISE(ABORT, 'simulated audit failure');
      END;
    `);
    const result = await createCustomer(db, "office-a", 123, validCustomer);
    assert.equal(result.ok, false);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM customers").get().count, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events").get().count, 0);
  } finally {
    sqlite.close();
  }
});

test("updates customer status and audit event atomically", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.prepare(`
      INSERT INTO customers
        (id, office_id, customer_kind, name_ciphertext, status, created_at, updated_at)
      VALUES ('customer-a', 'office-a', 'buyer', 'v2.test-key.encrypted', 'active',
        '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z')
    `).run();
    const result = await updateCustomerStatus(db, "office-a", 123, "customer-a", "inactive");
    assert.deepEqual(result, { ok: true });
    assert.equal(sqlite.prepare("SELECT status FROM customers WHERE office_id = 'office-a' AND id = 'customer-a'").get().status, "inactive");
    const audit = sqlite.prepare("SELECT event_type, entity_id, metadata_json FROM audit_events").get();
    assert.equal(audit.event_type, "customer.status_changed");
    assert.equal(audit.entity_id, "customer-a");
    assert.deepEqual(JSON.parse(audit.metadata_json), { status: "inactive" });
  } finally {
    sqlite.close();
  }
});

test("rolls back customer status update when the audit insert fails", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.prepare(`
      INSERT INTO customers
        (id, office_id, customer_kind, name_ciphertext, status, created_at, updated_at)
      VALUES ('customer-a', 'office-a', 'buyer', 'v2.test-key.encrypted', 'active',
        '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z')
    `).run();
    sqlite.exec(`
      CREATE TRIGGER reject_customer_status_audit
      BEFORE INSERT ON audit_events
      WHEN NEW.event_type = 'customer.status_changed'
      BEGIN
        SELECT RAISE(ABORT, 'simulated audit failure');
      END;
    `);
    const result = await updateCustomerStatus(db, "office-a", 123, "customer-a", "inactive");
    assert.equal(result.ok, false);
    assert.equal(sqlite.prepare("SELECT status FROM customers WHERE office_id = 'office-a' AND id = 'customer-a'").get().status, "active");
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events").get().count, 0);
  } finally {
    sqlite.close();
  }
});

test("does not allow a member from another office to update a customer", async () => {
  const { sqlite, db } = createFixture();
  try {
    sqlite.exec(`
      INSERT INTO offices (id, name, created_at, updated_at)
        VALUES ('office-b', 'Office B', '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z');
      INSERT INTO users (id, telegram_user_id, created_at, updated_at)
        VALUES ('user-b', '456', '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z');
      INSERT INTO office_memberships (office_id, user_id, role, status, created_at)
        VALUES ('office-b', 'user-b', 'owner', 'active', '2027-01-01T00:00:00Z');
      INSERT INTO customers
        (id, office_id, customer_kind, name_ciphertext, status, created_at, updated_at)
      VALUES ('customer-a', 'office-a', 'buyer', 'v2.test-key.encrypted', 'active',
        '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z');
    `);
    const result = await updateCustomerStatus(db, "office-b", 456, "customer-a", "blocked");
    assert.equal(result.ok, false);
    assert.equal(sqlite.prepare("SELECT status FROM customers WHERE office_id = 'office-a' AND id = 'customer-a'").get().status, "active");
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_events").get().count, 0);
  } finally {
    sqlite.close();
  }
});
