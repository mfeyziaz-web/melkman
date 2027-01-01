import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const officeId = "11111111-1111-4111-8111-111111111111";
const propertyId = "22222222-2222-4222-8222-222222222222";
const secret = "test-webhook-secret";

function mockDb(role = "agent", propertyExists = true, mediaRows = [], membershipStatus = "active") {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; calls.push({ sql, values }); return statement; },
        async first() {
          if (sql.includes("FROM users u JOIN office_memberships")) {
            return { user_id: "user-1", role, status: membershipStatus };
          }
          if (sql.includes("SELECT id FROM properties")) return propertyExists ? { id: propertyId } : null;
          return null;
        },
        async all() { return { results: sql.includes("FROM property_media") ? mediaRows : [] }; },
        async run() { return { meta: { changes: 1 } }; }
      };
      return statement;
    },
    async batch(statements) { return statements.map(() => ({ meta: { changes: 1 } })); }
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

async function invoke(update, DB, extraEnv = {}) {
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
    DB,
    ...extraEnv
  });
}

test("webhook rejects Telegram HTTP 200 responses with ok false", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: false, description: "bot was blocked" }, { status: 200 });
  try {
    const response = await invoke({ message: {
      text: "/help", from: { id: 12345 }, chat: { id: 12345 }
    } }, mockDb());
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "Telegram delivery failed" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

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


test("customer registration encrypts personal fields before the D1 insert", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true, result: { message_id: 801 } });
  const aes = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const hmac = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const cryptoConfig = JSON.stringify({ activeKeyId: "active", keys: { active: aes }, phoneLookupKeyBase64Url: hmac });
  try {
    const db = mockDb();
    const response = await invoke({ message: {
      text: `/newcustomer ${officeId} buyer name=مریم رضایی;phone=09121234567;notes=تماس عصر;consent=yes`,
      from: { id: 12345 }, chat: { id: 12345 }
    } }, db, { CUSTOMER_CRYPTO_CONFIG: cryptoConfig });
    assert.equal(response.status, 200);
    const insert = db.calls.find(call => call.sql.includes("INSERT INTO customers"));
    assert.ok(insert);
    assert.match(insert.values[3], /^v2\.active\./);
    assert.notEqual(insert.values[3], "مریم رضایی");
    assert.notEqual(insert.values[4], "09121234567");
    assert.notEqual(insert.values[7], "تماس عصر");
    assert.ok(db.calls.some(call => call.sql.includes("INSERT INTO audit_events")));
  } finally { globalThis.fetch = originalFetch; }
});

test("customer registration fails closed when the Worker encryption secret is missing", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true, result: { message_id: 802 } });
  try {
    const db = mockDb();
    const response = await invoke({ message: {
      text: `/newcustomer ${officeId} buyer name=مریم رضایی;consent=yes`,
      from: { id: 12345 }, chat: { id: 12345 }
    } }, db);
    assert.equal(response.status, 200);
    assert.equal(db.calls.some(call => call.sql.includes("INSERT INTO customers")), false);
  } finally { globalThis.fetch = originalFetch; }
});

test("customer registration requires explicit consent", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true, result: { message_id: 803 } });
  try {
    const db = mockDb();
    const response = await invoke({ message: {
      text: `/newcustomer ${officeId} buyer name=مریم رضایی`,
      from: { id: 12345 }, chat: { id: 12345 }
    } }, db, { CUSTOMER_CRYPTO_CONFIG: "invalid" });
    assert.equal(response.status, 200);
    assert.equal(db.calls.some(call => call.sql.includes("INSERT INTO customers")), false);
  } finally { globalThis.fetch = originalFetch; }
});
