import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { claimTelegramUpdate, completeTelegramUpdate, releaseTelegramUpdate } from "../src/telegram-update-receipt.ts";

class Statement {
  constructor(db, sql) { this.db = db; this.sql = sql; this.values = []; }
  bind(...values) { this.values = values; return this; }
  async first() { return this.db.prepare(this.sql).get(...this.values) ?? null; }
  async run() { const result = this.db.prepare(this.sql).run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}
class D1Adapter {
  constructor(db) { this.db = db; }
  prepare(sql) { return new Statement(this.db, sql); }
}
function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0007_telegram_update_receipts.sql", import.meta.url), "utf8"));
  return { sqlite, db: new D1Adapter(sqlite) };
}

test("claims a new Telegram update and completes it once", async () => {
  const { sqlite, db } = fixture();
  try {
    const claim = await claimTelegramUpdate(db, 101, new Date("2027-01-01T00:00:00.000Z"));
    assert.equal(claim.status, "claimed");
    if (claim.status !== "claimed") return;
    assert.equal(await completeTelegramUpdate(db, 101, claim.leaseToken, new Date("2027-01-01T00:00:01.000Z")), true);
    assert.equal((await claimTelegramUpdate(db, 101, new Date("2027-01-01T00:00:02.000Z"))).status, "completed");
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM telegram_update_receipts").get().count, 1);
  } finally { sqlite.close(); }
});

test("does not grant a concurrent claim while the five-minute lease is active", async () => {
  const { sqlite, db } = fixture();
  try {
    assert.equal((await claimTelegramUpdate(db, 202, new Date("2027-01-01T00:00:00.000Z"))).status, "claimed");
    assert.equal((await claimTelegramUpdate(db, 202, new Date("2027-01-01T00:04:59.000Z"))).status, "busy");
  } finally { sqlite.close(); }
});

test("reclaims an expired lease and rejects completion by the old owner", async () => {
  const { sqlite, db } = fixture();
  try {
    const first = await claimTelegramUpdate(db, 303, new Date("2027-01-01T00:00:00.000Z"));
    const second = await claimTelegramUpdate(db, 303, new Date("2027-01-01T00:05:00.000Z"));
    assert.equal(first.status, "claimed");
    assert.equal(second.status, "claimed");
    if (first.status === "claimed" && second.status === "claimed") {
      assert.notEqual(first.leaseToken, second.leaseToken);
      assert.equal(await completeTelegramUpdate(db, 303, first.leaseToken), false);
      assert.equal(await completeTelegramUpdate(db, 303, second.leaseToken), true);
    }
  } finally { sqlite.close(); }
});

test("releases only the matching active lease", async () => {
  const { sqlite, db } = fixture();
  try {
    const first = await claimTelegramUpdate(db, 404);
    assert.equal(first.status, "claimed");
    if (first.status !== "claimed") return;
    await releaseTelegramUpdate(db, 404, "not-the-owner");
    assert.equal((await claimTelegramUpdate(db, 404)).status, "busy");
    await releaseTelegramUpdate(db, 404, first.leaseToken);
    assert.equal((await claimTelegramUpdate(db, 404)).status, "claimed");
  } finally { sqlite.close(); }
});

test("prunes completed receipts older than 30 days but preserves recent and active receipts", async () => {
  const { sqlite, db } = fixture();
  try {
    sqlite.prepare(`INSERT INTO telegram_update_receipts
      (update_id, status, lease_token, lease_expires_at, created_at, updated_at)
      VALUES (?, 'completed', NULL, NULL, ?, ?)`).run(
      501, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z"
    );
    sqlite.prepare(`INSERT INTO telegram_update_receipts
      (update_id, status, lease_token, lease_expires_at, created_at, updated_at)
      VALUES (?, 'completed', NULL, NULL, ?, ?)`).run(
      502, "2026-12-20T00:00:00.000Z", "2026-12-20T00:00:00.000Z"
    );
    sqlite.prepare(`INSERT INTO telegram_update_receipts
      (update_id, status, lease_token, lease_expires_at, created_at, updated_at)
      VALUES (?, 'processing', ?, ?, ?, ?)`).run(
      503, "active-lease", "2027-01-01T00:10:00.000Z",
      "2027-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"
    );

    const result = await claimTelegramUpdate(db, 504, new Date("2027-01-01T00:00:00.000Z"));
    assert.equal(result.status, "claimed");
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM telegram_update_receipts WHERE update_id = 501").get().count, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM telegram_update_receipts WHERE update_id = 502").get().count, 1);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM telegram_update_receipts WHERE update_id = 503 AND status = 'processing'").get().count, 1);
  } finally { sqlite.close(); }
});
