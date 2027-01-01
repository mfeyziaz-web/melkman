import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const secret = "receipt-webhook-secret";

function receiptDb() {
  const receipts = new Map();
  const sentBatches = { count: 0 };
  return {
    sentBatches,
    prepare(sql) {
      const statement = { values: [], bind(...values) { statement.values = values; return statement; },
        async first() {
          if (sql.includes("SELECT id FROM users WHERE telegram_user_id")) return null;
          if (sql.includes("SELECT status FROM telegram_update_receipts")) {
            const row = receipts.get(statement.values[0]);
            return row ? { status: row.status } : null;
          }
          return null;
        },
        async run() {
          if (sql.includes("INSERT INTO telegram_update_receipts")) {
            const [id, token, expires, now] = statement.values;
            const current = receipts.get(id);
            if (!current || (current.status === "processing" && current.expires <= now)) {
              receipts.set(id, { status: "processing", token, expires });
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.includes("UPDATE telegram_update_receipts")) {
            const [now, id, token] = statement.values;
            const row = receipts.get(id);
            if (!row || row.status !== "processing" || row.token !== token) return { meta: { changes: 0 } };
            receipts.set(id, { status: "completed", completedAt: now });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("DELETE FROM telegram_update_receipts")) {
            const [id, token] = statement.values;
            const row = receipts.get(id);
            if (row?.status === "processing" && row.token === token) receipts.delete(id);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        }
      };
      return statement;
    },
    async batch(statements) {
      sentBatches.count += 1;
      return statements.map(() => ({ meta: { changes: 1 } }));
    }
  };
}

async function invoke(update, DB) {
  return worker.fetch(new Request("https://melkman.example/telegram/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify(update)
  }), { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_WEBHOOK_SECRET: secret, DB });
}

test("repeated Telegram update does not repeat the office-creation side effect", async () => {
  const originalFetch = globalThis.fetch;
  const sentMessages = [];
  globalThis.fetch = async (_input, init) => {
    sentMessages.push(JSON.parse(String(init?.body ?? "{}")));
    return Response.json({ ok: true, result: { message_id: 1 } });
  };
  try {
    const db = receiptDb();
    const update = { update_id: 777, message: { text: "/newoffice دفتر آزمایشی", from: { id: 12345 }, chat: { id: 12345 } } };
    const first = await invoke(update, db);
    const second = await invoke(update, db);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal((await second.json()).duplicate, true);
    assert.equal(db.sentBatches.count, 1);
    assert.equal(sentMessages.length, 2);
    assert.match(sentMessages[1].text, /قبلاً پردازش شده است/);
  } finally { globalThis.fetch = originalFetch; }
});

test("failed reply delivery does not allow a retry to repeat the command side effect", async () => {
  const originalFetch = globalThis.fetch;
  let deliveryAttempts = 0;
  globalThis.fetch = async (_input, init) => {
    deliveryAttempts += 1;
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (deliveryAttempts === 1) return Response.json({ ok: false, description: "temporary delivery failure" });
    return Response.json({ ok: true, result: { message_id: 2 } });
  };
  try {
    const db = receiptDb();
    const update = { update_id: 778, message: { text: "/newoffice دفتر آزمایشی", from: { id: 12345 }, chat: { id: 12345 } } };
    const first = await invoke(update, db);
    const second = await invoke(update, db);
    assert.equal(first.status, 502);
    assert.equal(second.status, 200);
    assert.equal((await second.json()).duplicate, true);
    assert.equal(db.sentBatches.count, 1);
    assert.equal(deliveryAttempts, 2);
  } finally { globalThis.fetch = originalFetch; }
});
