import test from "node:test";
import assert from "node:assert/strict";
import { validatePropertyMediaInput, registerPropertyMedia, listPropertyMedia, removePropertyMedia, canAttachPropertyMedia, findPropertyMediaBySource } from "../src/property-media-service.ts";

const valid = { telegramFileId: "AgAC_file", mediaKind: "photo", archiveMessageId: "901", position: 0 };
test("validates Telegram archive media references", () => {
  assert.equal(validatePropertyMediaInput(valid), null);
  assert.notEqual(validatePropertyMediaInput({ ...valid, telegramFileId: " " }), null);
  assert.notEqual(validatePropertyMediaInput({ ...valid, mediaKind: "audio" }), null);
  assert.notEqual(validatePropertyMediaInput({ ...valid, archiveMessageId: "" }), null);
  assert.notEqual(validatePropertyMediaInput({ ...valid, position: -1 }), null);
});

function dbFor(member, property = { id: "p1" }, changes = 1, sourceMedia = null) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const statement = { values: [], bind(...values) { statement.values = values; calls.push({ sql, values }); return statement; } };
      if (sql.includes("FROM users u JOIN office_memberships")) statement.first = async () => member;
      else if (sql.startsWith("SELECT id FROM property_media")) statement.first = async () => sourceMedia;
      else if (sql.includes("SELECT id FROM properties")) statement.first = async () => property;
      else if (sql.includes("SELECT id, property_id")) statement.all = async () => ({ results: [] });
      else if (sql.startsWith("DELETE")) statement.run = async () => ({ meta: { changes } });
      else if (sql.startsWith("INSERT")) statement.run = async () => ({ meta: { changes } });
      return statement;
    }
  };
}
test("registers archived media only for a writable active office member and same-office property", async () => {
  const db = dbFor({ user_id: "u1", role: "agent", status: "active" });
  const result = await registerPropertyMedia(db, "office-a", 123, "p1", valid);
  assert.equal(result.ok, true);
  assert.ok(db.calls[1].sql.includes("WHERE office_id = ?1 AND id = ?2"));
  assert.ok(db.calls[2].sql.startsWith("INSERT INTO property_media"));
  const denied = await registerPropertyMedia(dbFor({ user_id: "u2", role: "read_only", status: "active" }), "office-a", 123, "p1", valid);
  assert.equal(denied.ok, false);
  const missing = await registerPropertyMedia(dbFor({ user_id: "u1", role: "owner", status: "active" }, null), "office-a", 123, "missing", valid);
  assert.equal(missing.ok, false);
});
test("lists media only after active membership and property ownership checks", async () => {
  const db = dbFor({ user_id: "u1", role: "read_only", status: "active" });
  const result = await listPropertyMedia(db, "office-a", 123, "p1");
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.media, []);
  const denied = await listPropertyMedia(dbFor({ user_id: "u1", role: "agent", status: "suspended" }), "office-a", 123, "p1");
  assert.equal(denied.ok, false);
});
test("removes media only inside the selected office for writable members", async () => {
  const db = dbFor({ user_id: "u1", role: "admin", status: "active" });
  const result = await removePropertyMedia(db, "office-a", 123, "m1");
  assert.equal(result.ok, true);
  assert.deepEqual(db.calls[1].values, ["office-a", "m1"]);
  const denied = await removePropertyMedia(dbFor({ user_id: "u1", role: "read_only", status: "active" }), "office-a", 123, "m1");
  assert.equal(denied.ok, false);
});

test("preflights photo attachment permissions and office-scoped property ownership", async () => {
  assert.equal(await canAttachPropertyMedia(dbFor({ user_id: "u1", role: "agent", status: "active" }), "office-a", 123, "p1"), true);
  assert.equal(await canAttachPropertyMedia(dbFor({ user_id: "u1", role: "read_only", status: "active" }), "office-a", 123, "p1"), false);
  assert.equal(await canAttachPropertyMedia(dbFor({ user_id: "u1", role: "owner", status: "active" }, null), "office-a", 123, "missing"), false);
});

test("validates source Telegram message identifiers as a complete pair", () => {
  assert.equal(validatePropertyMediaInput({ ...valid, sourceChatId: 123, sourceMessageId: 9 }), null);
  assert.notEqual(validatePropertyMediaInput({ ...valid, sourceChatId: 123 }), null);
  assert.notEqual(validatePropertyMediaInput({ ...valid, sourceChatId: 123, sourceMessageId: 0 }), null);
});

test("looks up an already attached source Telegram message within the same office and property", async () => {
  const db = dbFor({ user_id: "u1", role: "agent", status: "active" });
  const result = await findPropertyMediaBySource(db, "office-a", "p1", 123, 456);
  assert.equal(result, null);
  assert.deepEqual(db.calls[0].values, ["office-a", "p1", "123", 456]);
  assert.match(db.calls[0].sql, /source_chat_id = \?3 AND source_message_id = \?4/);
});

test("returns the existing media record when Telegram retries an already indexed source message", async () => {
  const db = dbFor({ user_id: "u1", role: "agent", status: "active" }, { id: "p1" }, 0, { id: "media-existing" });
  const result = await registerPropertyMedia(db, "office-a", 123, "p1", { ...valid, sourceChatId: 123, sourceMessageId: 456 });
  assert.deepEqual(result, { ok: true, id: "media-existing" });
  assert.ok(db.calls.some(call => call.sql.includes("INSERT OR IGNORE INTO property_media")));
});

test("does not report success when an idempotent media insert was ignored without a matching source record", async () => {
  const db = dbFor({ user_id: "u1", role: "agent", status: "active" }, { id: "p1" }, 0, null);
  const result = await registerPropertyMedia(db, "office-a", 123, "p1", {
    ...valid, sourceChatId: 123, sourceMessageId: 789
  });
  assert.equal(result.ok, false);
});
