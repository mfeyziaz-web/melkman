import test from "node:test";
import assert from "node:assert/strict";
import { validatePropertyMediaInput, registerPropertyMedia, listPropertyMedia, removePropertyMedia, canAttachPropertyMedia, findPropertyMediaBySource, claimTelegramMediaIngest, releaseTelegramMediaIngest, stageTelegramMediaArchive, completeTelegramMediaIngest } from "../src/property-media-service.ts";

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


function ingestDb(existingMedia = null, initialRow = null) {
  let row = initialRow;
  let insertedMedia = null;
  const db = {
    get row() { return row; },
    get insertedMedia() { return insertedMedia; },
    async batch(statements) { const results = []; for (const statement of statements) results.push(await statement.run()); return results; },
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) { values = args; return statement; },
        async run() {
          if (sql.includes("INSERT INTO telegram_media_ingest")) {
            const [officeId, propertyId, chatId, messageId, token, expiry, now] = values;
            if (!row) {
              row = { office_id: officeId, property_id: propertyId, source_chat_id: chatId,
                source_message_id: messageId, status: "pending", lease_token: token,
                lease_expires_at: expiry, created_at: now, updated_at: now };
              return { meta: { changes: 1 } };
            }
            if (row.status === "pending" && row.lease_expires_at <= now) {
              row.lease_token = token; row.lease_expires_at = expiry; row.updated_at = now;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.startsWith("INSERT INTO property_media")) {
            const [id, officeId, propertyId, fileId, kind, archiveId, position, createdAt, chatId, messageId, token, now] = values;
            if (row && row.status === "pending" && row.lease_token === token && row.lease_expires_at > now &&
                row.office_id === officeId && row.property_id === propertyId &&
                row.source_chat_id === chatId && row.source_message_id === messageId) {
              insertedMedia = { id, office_id: officeId, property_id: propertyId, telegram_file_id: fileId };
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.includes("SET status = 'completed'")) {
            const [fileId, archiveId, now, officeId, propertyId, chatId, messageId, token, mediaId, leaseNow] = values;
            if (row && row.status === "pending" && row.lease_token === token && row.lease_expires_at > leaseNow &&
                row.office_id === officeId && row.property_id === propertyId &&
                row.source_chat_id === chatId && row.source_message_id === messageId &&
                insertedMedia?.id === mediaId) {
              row.status = "completed"; row.lease_token = null; row.lease_expires_at = null;
              row.telegram_file_id = fileId; row.archive_message_id = archiveId;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.includes("UPDATE telegram_media_ingest") && sql.includes("SET telegram_file_id")) {
            const [fileId, archiveId, now, officeId, propertyId, chatId, messageId, token] = values;
            if (row && row.office_id === officeId && row.property_id === propertyId &&
                row.source_chat_id === String(chatId) && row.source_message_id === messageId &&
                row.status === "pending" && row.lease_token === token && row.lease_expires_at > now &&
                (!row.telegram_file_id || (row.telegram_file_id === fileId && row.archive_message_id === archiveId))) {
              row.telegram_file_id = fileId; row.archive_message_id = archiveId; row.updated_at = now;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.includes("UPDATE telegram_media_ingest") && sql.includes("SET lease_expires_at")) {
            const [now, officeId, propertyId, chatId, messageId, token] = values;
            if (row && row.office_id === officeId && row.property_id === propertyId &&
                row.source_chat_id === chatId && row.source_message_id === messageId &&
                row.status === "pending" && row.lease_token === token) {
              row.lease_expires_at = now; row.updated_at = now;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          return { meta: { changes: 0 } };
        },
        async first() {
          if (sql.includes("FROM users u JOIN office_memberships")) return { user_id: "user-1", role: "agent", status: "active" };
          if (sql.includes("SELECT status, lease_token")) return row;
          if (sql.includes("SELECT id FROM property_media")) return existingMedia ?? insertedMedia;
          return null;
        }
      };
      return statement;
    }
  };
  return db;
}

test("only one concurrent delivery can claim the same Telegram source photo", async () => {
  const db = ingestDb();
  const claims = await Promise.all([
    claimTelegramMediaIngest(db, "office-a", "p1", 123, 456),
    claimTelegramMediaIngest(db, "office-a", "p1", 123, 456)
  ]);
  assert.equal(claims.filter(item => item.status === "claimed").length, 1);
  assert.equal(claims.filter(item => item.status === "busy").length, 1);
});

test("a failed archive attempt releases its lease so a retry can claim the same photo", async () => {
  const db = ingestDb();
  const first = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 457);
  assert.equal(first.status, "claimed");
  if (first.status !== "claimed") return;
  await releaseTelegramMediaIngest(db, "office-a", "p1", 123, 457, first.leaseToken);
  const retry = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 457);
  assert.equal(retry.status, "claimed");
  if (retry.status === "claimed") assert.notEqual(retry.leaseToken, first.leaseToken);
});

test("an unexpired Telegram media lease rejects duplicate claims", async () => {
  const db = ingestDb();
  const first = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 458);
  const second = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 458);
  assert.equal(first.status, "claimed");
  assert.equal(second.status, "busy");
});


test("recognizes a previously indexed Telegram source photo before creating a new lease", async () => {
  const db = ingestDb({ id: "media-from-before-lease-table" });
  const result = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 459);
  assert.deepEqual(result, { status: "completed", mediaId: "media-from-before-lease-table" });
  assert.equal(db.row, null);
});


test("reclaims an expired pending lease with a fresh token", async () => {
  const db = ingestDb(null, {
    office_id: "office-a", property_id: "p1", source_chat_id: "123", source_message_id: 460,
    status: "pending", lease_token: "expired-token",
    lease_expires_at: new Date(Date.now() - 5_000).toISOString()
  });
  const result = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 460);
  assert.equal(result.status, "claimed");
  if (result.status === "claimed") assert.notEqual(result.leaseToken, "expired-token");
});

test("finalizes an active lease and records the archived media reference", async () => {
  const db = ingestDb();
  const claim = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 461);
  assert.equal(claim.status, "claimed");
  if (claim.status !== "claimed") return;
  const result = await completeTelegramMediaIngest(db, "office-a", "p1", 12345, 123, 461, claim.leaseToken, {
    telegramFileId: "archived-file", mediaKind: "photo", archiveMessageId: "archive-901"
  });
  assert.equal(result.ok, true);
  assert.equal(db.row.status, "completed");
  assert.equal(db.row.lease_token, null);
  assert.equal(db.insertedMedia.telegram_file_id, "archived-file");
});

test("a stale lease token cannot finalize a Telegram media claim", async () => {
  const db = ingestDb();
  const claim = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 462);
  assert.equal(claim.status, "claimed");
  if (claim.status !== "claimed") return;
  const result = await completeTelegramMediaIngest(db, "office-a", "p1", 12345, 123, 462, "stale-token", {
    telegramFileId: "archived-file", mediaKind: "photo", archiveMessageId: "archive-902"
  });
  assert.equal(result.ok, false);
  assert.equal(db.row.status, "pending");
  assert.equal(db.insertedMedia, null);
});


test("an expired lease cannot finalize even if it has not yet been reclaimed", async () => {
  const db = ingestDb();
  const claim = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 463);
  assert.equal(claim.status, "claimed");
  if (claim.status !== "claimed") return;
  db.row.lease_expires_at = new Date(Date.now() - 1_000).toISOString();
  const result = await completeTelegramMediaIngest(db, "office-a", "p1", 12345, 123, 463, claim.leaseToken, {
    telegramFileId: "late-archive", mediaKind: "photo", archiveMessageId: "archive-903"
  });
  assert.equal(result.ok, false);
  assert.equal(db.row.status, "pending");
  assert.equal(db.insertedMedia, null);
});

test("reclaimed lease reuses a staged archive reference instead of copying the photo again", async () => {
  const db = ingestDb();
  const first = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 464, 1);
  assert.equal(first.status, "claimed");
  if (first.status !== "claimed") return;
  const archived = { telegramFileId: "already-archived-file", archiveMessageId: "archive-904" };
  assert.equal(await stageTelegramMediaArchive(db, "office-a", "p1", 123, 464, first.leaseToken, archived), true);
  await releaseTelegramMediaIngest(db, "office-a", "p1", 123, 464, first.leaseToken);
  const retry = await claimTelegramMediaIngest(db, "office-a", "p1", 123, 464);
  assert.equal(retry.status, "claimed");
  if (retry.status !== "claimed") return;
  assert.deepEqual(retry.archived, archived);
  const result = await completeTelegramMediaIngest(db, "office-a", "p1", 12345, 123, 464, retry.leaseToken, {
    telegramFileId: retry.archived!.telegramFileId, mediaKind: "photo", archiveMessageId: retry.archived!.archiveMessageId
  });
  assert.equal(result.ok, true);
  assert.equal(db.row.status, "completed");
  assert.equal(db.insertedMedia.telegram_file_id, archived.telegramFileId);
});
