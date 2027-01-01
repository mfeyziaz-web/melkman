import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const officeId = "11111111-1111-4111-8111-111111111111";
const propertyId = "22222222-2222-4222-8222-222222222222";
const secret = "test-webhook-secret";

function mockDb(role = "agent", propertyExists = true, mediaRows = [], membershipStatus = "active", stageChanges = 1) {
  const calls = [];
  let ingest = null;
  let insertedMedia = null;
  return {
    calls,
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; calls.push({ sql, values }); return statement; },
        async first() {
          if (sql.includes("FROM users u JOIN office_memberships")) {
            return { user_id: "user-1", role, status: membershipStatus };
          }
          if (sql.includes("SELECT id FROM properties")) return propertyExists ? { id: propertyId } : null;
          if (sql.includes("SELECT status, lease_token")) return ingest;
          if (sql.includes("SELECT id FROM property_media")) return insertedMedia;
          return null;
        },
        async all() { return { results: sql.includes("FROM property_media") ? mediaRows : [] }; },
        async run() {
          if (sql.includes("INSERT INTO telegram_media_ingest")) {
            const [office, property, chat, message, token, expiry, now] = statement.values;
            if (!ingest) ingest = { office_id: office, property_id: property, source_chat_id: chat,
              source_message_id: message, status: "pending", lease_token: token,
              lease_expires_at: expiry, created_at: now, updated_at: now };
            else if (ingest.status === "pending" && ingest.lease_expires_at <= now) {
              ingest.lease_token = token; ingest.lease_expires_at = expiry; ingest.updated_at = now;
            }
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET telegram_file_id")) {
            if (stageChanges === 1 && ingest && ingest.lease_token === statement.values[7]) {
              ingest.telegram_file_id = statement.values[0];
              ingest.archive_message_id = statement.values[1];
            }
            return { meta: { changes: stageChanges } };
          }
          if (sql.includes("SET lease_expires_at")) {
            if (ingest && ingest.lease_token === statement.values[5]) ingest.lease_expires_at = statement.values[0];
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("INSERT INTO property_media")) {
            const v = statement.values;
            insertedMedia = { id: v[0], office_id: v[1], property_id: v[2], telegram_file_id: v[3] };
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET status = 'completed'")) {
            if (ingest && ingest.lease_token === statement.values[7]) {
              ingest.status = "completed"; ingest.lease_token = null; ingest.lease_expires_at = null;
            }
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        }
      };
      return statement;
    }
  };
}

function photoUpdate(caption = `/addphoto ${officeId} ${propertyId}`) {
  return {
    message: {
      message_id: 77,
      caption,
      photo: [
        { file_id: "source-small", width: 320, height: 240 },
        { file_id: "source-large", width: 1280, height: 960 }
      ],
      from: { id: 12345 },
      chat: { id: 12345 }
    }
  };
}

async function invoke(update, DB) {
  const request = new Request("https://melkman.example/telegram/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": secret
    },
    body: JSON.stringify(update)
  });
  return worker.fetch(request, {
    TELEGRAM_BOT_TOKEN: "test-token",
    TELEGRAM_WEBHOOK_SECRET: secret,
    TELEGRAM_ARCHIVE_CHAT_ID: "-1001234567890",
    DB
  });
}

test("photo webhook archives the image and stores the confirmed archive reference", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/sendPhoto")) {
      return Response.json({ ok: true, result: { message_id: 501, photo: [
        { file_id: "archived-file", width: 1280, height: 960 }
      ] } });
    }
    return Response.json({ ok: true, result: { message_id: 502 } });
  };
  try {
    const db = mockDb();
    const response = await invoke(photoUpdate(), db);
    assert.equal(response.status, 200);
    assert.equal(requests.filter(item => item.url.endsWith("/sendPhoto")).length, 1);
    assert.equal(requests.find(item => item.url.endsWith("/sendPhoto")).body.photo, "source-large");
    assert.ok(db.calls.some(call => call.sql.includes("INSERT INTO property_media")));
    const insert = db.calls.find(call => call.sql.includes("INSERT INTO property_media"));
    assert.equal(insert.values[3], "archived-file");
    assert.equal(insert.values[5], "501");
    const archiveUpload = requests.find(item => item.url.endsWith("/sendPhoto"));
    assert.match(archiveUpload.body.caption, /office_id: /);
    assert.match(archiveUpload.body.caption, /property_id: /);
    assert.match(archiveUpload.body.caption, /source_message_id: 77/);
    assert.ok(archiveUpload.body.caption.includes("\n"));
    assert.equal(archiveUpload.body.caption.includes("\\n"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("photo webhook checks office write permission before contacting the archive", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async input => {
    requests.push(String(input));
    return Response.json({ ok: true, result: { message_id: 502 } });
  };
  try {
    const response = await invoke(photoUpdate(), mockDb("read_only"));
    assert.equal(response.status, 200);
    assert.equal(requests.some(url => url.endsWith("/sendPhoto")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("malformed photo caption never triggers archive upload", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async input => {
    requests.push(String(input));
    return Response.json({ ok: true, result: { message_id: 502 } });
  };
  try {
    const response = await invoke(photoUpdate("/addphoto invalid-id"));
    assert.equal(response.status, 200);
    assert.equal(requests.some(url => url.endsWith("/sendPhoto")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("property photos command sends only office-scoped archived photos", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    requests.push({ url, body });
    return url.endsWith("/sendMediaGroup")
      ? Response.json({ ok: true, result: [{ message_id: 601 }, { message_id: 602 }] })
      : Response.json({ ok: true, result: { message_id: 603 } });
  };
  try {
    const db = mockDb("agent", true, [
      { id: "m1", property_id: propertyId, telegram_file_id: "archived-1", media_kind: "photo", archive_message_id: "501", position: 0, created_at: "2026-01-01" },
      { id: "m2", property_id: propertyId, telegram_file_id: "archived-2", media_kind: "photo", archive_message_id: "502", position: 1, created_at: "2026-01-02" },
      { id: "m3", property_id: propertyId, telegram_file_id: "doc-1", media_kind: "document", archive_message_id: "503", position: 2, created_at: "2026-01-03" }
    ]);
    const response = await invoke({ message: { text: `/propertyphotos ${officeId} ${propertyId}`, from: { id: 12345 }, chat: { id: 12345 } } }, db);
    assert.equal(response.status, 200);
    const album = requests.find(item => item.url.endsWith("/sendMediaGroup"));
    assert.ok(album);
    assert.deepEqual(album.body.media.map(item => item.media), ["archived-1", "archived-2"]);
    assert.equal(requests.some(item => item.url.endsWith("/sendPhoto")), false);
  } finally { globalThis.fetch = originalFetch; }
});

test("property photos command refuses suspended members before sending photos", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async input => {
    requests.push(String(input));
    return Response.json({ ok: true, result: { message_id: 604 } });
  };
  try {
    const db = mockDb("agent", true, [
      { id: "m1", property_id: propertyId, telegram_file_id: "private-photo", media_kind: "photo", archive_message_id: "501", position: 0, created_at: "2026-01-01" }
    ], "suspended");
    const response = await invoke({ message: { text: `/propertyphotos ${officeId} ${propertyId}`, from: { id: 12345 }, chat: { id: 12345 } } }, db);
    assert.equal(response.status, 200);
    assert.equal(requests.some(url => url.endsWith("/sendPhoto") || url.endsWith("/sendMediaGroup")), false);
  } finally { globalThis.fetch = originalFetch; }
});


test("archive upload failure does not create a property media database reference", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith("/sendPhoto")) return Response.json({ ok: false, description: "archive unavailable" });
    return Response.json({ ok: true, result: { message_id: 701 } });
  };
  try {
    const db = mockDb();
    const response = await invoke(photoUpdate(), db);
    assert.equal(response.status, 200);
    assert.equal(requests.filter(url => url.endsWith("/sendPhoto")).length, 1);
    assert.equal(db.calls.some(call => call.sql.includes("INSERT INTO property_media")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("duplicate webhook delivery reuses the completed media claim without copying twice", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/sendPhoto")) return Response.json({ ok: true, result: { message_id: 801, photo: [
      { file_id: "archived-once", width: 1280, height: 960 }
    ] } });
    return Response.json({ ok: true, result: { message_id: 802 } });
  };
  try {
    const db = mockDb();
    assert.equal((await invoke(photoUpdate(), db)).status, 200);
    assert.equal((await invoke(photoUpdate(), db)).status, 200);
    assert.equal(requests.filter(item => item.url.endsWith("/sendPhoto")).length, 1);
  } finally { globalThis.fetch = originalFetch; }
});


test("failed archive-reference staging does not attempt final property-media registration", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/sendPhoto")) {
      return Response.json({ ok: true, result: { message_id: 901, photo: [
        { file_id: "staged-failed-file", width: 1280, height: 960 }
      ] } });
    }
    return Response.json({ ok: true, result: { message_id: 902 } });
  };
  try {
    const db = mockDb("agent", true, [], "active", 0);
    const response = await invoke(photoUpdate(), db);
    assert.equal(response.status, 200);
    assert.equal(requests.filter(item => item.url.endsWith("/sendPhoto")).length, 1);
    assert.equal(db.calls.some(call => call.sql.startsWith("INSERT INTO property_media")), false);
    assert.equal(db.calls.some(call => call.sql.includes("SET status = 'completed'")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("webhook treats HTTP 200 with Telegram ok=false as a delivery failure", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({
    ok: false,
    error_code: 400,
    description: "Bad Request: chat not found"
  });
  try {
    const response = await invoke({
      message: { text: "/help", from: { id: 12345 }, chat: { id: 12345, type: "private" } }
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "Telegram delivery failed" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("webhook treats an unreadable Telegram send response as a delivery failure", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("not-json", { status: 200 });
  try {
    const response = await invoke({
      message: { text: "/help", from: { id: 12345 }, chat: { id: 12345, type: "private" } }
    });
    assert.equal(response.status, 502);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("webhook rejects malformed callback queries before guided dispatch", async () => {
  const originalFetch = globalThis.fetch;
  let telegramCalls = 0;
  globalThis.fetch = async () => {
    telegramCalls += 1;
    return Response.json({ ok: true, result: true });
  };
  try {
    const response = await invoke({
      callback_query: { id: "callback-1", data: "g:token:yes", from: null }
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "Invalid Telegram update" });
    assert.equal(telegramCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
