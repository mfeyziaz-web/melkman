import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const officeId = "11111111-1111-4111-8111-111111111111";
const propertyId = "22222222-2222-4222-8222-222222222222";
const secret = "test-webhook-secret";

function mockDb(role = "agent", propertyExists = true) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; calls.push({ sql, values }); return statement; },
        async first() {
          if (sql.includes("FROM users u JOIN office_memberships")) {
            return { user_id: "user-1", role, status: "active" };
          }
          if (sql.includes("SELECT id FROM properties")) return propertyExists ? { id: propertyId } : null;
          return null;
        },
        async run() { return { meta: { changes: 1 } }; }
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
