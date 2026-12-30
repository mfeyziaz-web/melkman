import test from "node:test";
import assert from "node:assert/strict";
import { handleGuidedTelegramUpdate } from "../src/guided-telegram.ts";

const env = {
  DB: {} ,
  TELEGRAM_BOT_TOKEN: "test-token",
  TELEGRAM_ARCHIVE_CHAT_ID: "-100123",
};

test("group /start is silently consumed without opening a guided session", async () => {
  const result = await handleGuidedTelegramUpdate({
    message: { text: "/start", from: { id: 101 }, chat: { id: -200, type: "group" } },
  }, env);
  assert.deepEqual(result, { handled: true });
});

test("group guided-registration command is silently consumed", async () => {
  const result = await handleGuidedTelegramUpdate({
    message: { text: "ثبت ملک جدید", from: { id: 101 }, chat: { id: -200, type: "supergroup" } },
  }, env);
  assert.deepEqual(result, { handled: true });
});

test("unrelated group commands fall through to the legacy command handler", async () => {
  const result = await handleGuidedTelegramUpdate({
    message: { text: "/properties", from: { id: 101 }, chat: { id: -200, type: "group" } },
  }, env);
  assert.deepEqual(result, { handled: false });
});

test("guided callbacks in groups are acknowledged without a group response", async () => {
  const result = await handleGuidedTelegramUpdate({
    callback_query: {
      id: "callback-1",
      data: "g:opaque-token:yes",
      from: { id: 101 },
      message: { chat: { id: -200, type: "group" }, message_id: 7 },
    },
  }, env);
  assert.deepEqual(result, { handled: true, callbackId: "callback-1" });
});

test("malformed Telegram updates are ignored safely", async () => {
  const result = await handleGuidedTelegramUpdate({ message: { text: "/start", chat: { id: 5, type: "private" } } }, env);
  assert.deepEqual(result, { handled: false });
});


test("cancel cannot delete a session while property creation is still in flight", async () => {
  const calls = [];
  const updatedAt = new Date().toISOString();
  const row = {
    office_id: "office-a",
    callback_token: "opaque-token",
    property_id: null,
    step: "creating",
    draft_json: JSON.stringify({ dealType: "sale", propertyType: "apartment" }),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    updated_at: updatedAt,
  };
  const db = {
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async first() {
          calls.push({ kind: "first", sql });
          if (sql.includes("FROM property_registration_sessions s")) return row;
          if (sql.includes("SELECT id FROM properties")) return null;
          return null;
        },
        async run() { calls.push({ kind: "run", sql }); return { meta: { changes: 1 } }; },
      };
      return statement;
    },
  };
  const result = await handleGuidedTelegramUpdate({
    message: {
      text: "/cancel",
      from: { id: 101 },
      chat: { id: 101, type: "private" },
    },
  }, { ...env, DB: db });

  assert.equal(result.handled, true);
  assert.match(result.text, /هنوز در حال انجام است/);
  assert.equal(calls.some(call => call.kind === "run" && call.sql.includes("DELETE FROM property_registration_sessions")), false);
});


test("stale creating session resets to review with a real line break", async () => {
  const calls = [];
  const row = {
    office_id: "office-a",
    callback_token: "opaque-token",
    property_id: null,
    step: "creating",
    draft_json: JSON.stringify({ dealType: "sale", propertyType: "apartment" }),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    updated_at: new Date(Date.now() - 180_000).toISOString(),
  };
  const db = {
    prepare(sql) {
      const statement = {
        bind() { return statement; },
        async first() {
          calls.push(sql);
          if (sql.includes("FROM property_registration_sessions s")) return row;
          if (sql.includes("SELECT id FROM properties")) return null;
          return null;
        },
        async run() { calls.push(sql); return { meta: { changes: 1 } }; },
      };
      return statement;
    },
  };
  const result = await handleGuidedTelegramUpdate({
    message: { text: "/start", from: { id: 101 }, chat: { id: 101, type: "private" } },
  }, { ...env, DB: db });

  assert.equal(result.handled, true);
  assert.match(result.text, /ساخت قبلی کامل نشد/);
  assert.match(result.text, /آماده است\.\nلطفاً اطلاعات ملک/);
  assert.equal(result.keyboard.inline_keyboard[0][0].callback_data, "g:opaque-token:yes");
});


test("review offers field-level editing and persists the selected step", async () => {
  const updates = [];
  const row = {
    office_id: "office-a",
    callback_token: "opaque-token",
    property_id: null,
    step: "review",
    draft_json: JSON.stringify({
      dealType: "rent", propertyType: "apartment", neighborhood: "مرکز شهر",
      areaSqm: 90, mortgageIrr: 500000000, rentMonthlyIrr: 15000000,
    }),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    updated_at: new Date().toISOString(),
  };
  const db = {
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async first() { return sql.includes("FROM property_registration_sessions s") ? row : null; },
        async run() { updates.push({ sql, values: statement.values }); return { meta: { changes: 1 } }; },
      };
      return statement;
    },
  };
  const result = await handleGuidedTelegramUpdate({
    callback_query: {
      id: "edit-callback",
      data: "g:opaque-token:edit:area_sqm",
      from: { id: 101 },
      message: { chat: { id: 101, type: "private" }, message_id: 8 },
    },
  }, { ...env, DB: db });

  assert.equal(result.handled, true);
  assert.match(result.text, /متراژ ملک چند مترمربع است/);
  assert.ok(result.text.includes("\n"));
  assert.equal(result.text.includes("\\n"), false);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].values[0], "area_sqm");
  assert.equal(result.keyboard.inline_keyboard[0][0].text, "بازگشت");
});

test("review edit menu omits monthly rent for non-rent deals", async () => {
  const row = {
    office_id: "office-a",
    callback_token: "opaque-token",
    property_id: null,
    step: "review",
    draft_json: JSON.stringify({ dealType: "sale", propertyType: "apartment", neighborhood: "مرکز شهر", areaSqm: 90 }),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    updated_at: new Date().toISOString(),
  };
  const db = {
    prepare(sql) {
      const statement = {
        bind() { return statement; },
        async first() { return sql.includes("FROM property_registration_sessions s") ? row : null; },
        async run() { return { meta: { changes: 1 } }; },
      };
      return statement;
    },
  };
  const result = await handleGuidedTelegramUpdate({
    callback_query: {
      id: "edit-menu",
      data: "g:opaque-token:edit",
      from: { id: 101 },
      message: { chat: { id: 101, type: "private" }, message_id: 9 },
    },
  }, { ...env, DB: db });

  assert.equal(result.handled, true);
  assert.ok(result.keyboard.inline_keyboard.flat().some(button => button.text === "محله"));
  assert.equal(result.keyboard.inline_keyboard.flat().some(button => button.text === "اجاره ماهانه"), false);
});
