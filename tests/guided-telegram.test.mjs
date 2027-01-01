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
  assert.match(result.text, /آماده است\.\n🧾 لطفاً اطلاعات ملک/);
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
  assert.equal(result.keyboard.inline_keyboard[0][0].text, "↩️ بازگشت");
});

test("skip button and later inputs preserve cumulative edits until review", async () => {
  const updates = [];
  const original = {
    dealType: "sale", propertyType: "apartment", neighborhood: "مرکز شهر",
    areaSqm: 90, bedrooms: 2, priceIrr: 8000000000, description: "نورگیر",
  };
  const row = {
    office_id: "office-a",
    callback_token: "opaque-token",
    property_id: null,
    step: "bedrooms",
    draft_json: JSON.stringify({ ...original, __editSnapshot: JSON.stringify(original) }),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    updated_at: new Date().toISOString(),
  };
  const db = {
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async first() { return sql.includes("FROM property_registration_sessions s") ? row : null; },
        async run() {
          updates.push({ sql, values: statement.values });
          row.step = statement.values[0];
          row.draft_json = statement.values[1];
          row.updated_at = statement.values[3];
          return { meta: { changes: 1 } };
        },
      };
      return statement;
    },
  };
  const skipped = await handleGuidedTelegramUpdate({
    callback_query: {
      id: "skip-edited-bedroom",
      data: "g:opaque-token:skip",
      from: { id: 101 },
      message: { chat: { id: 101, type: "private" }, message_id: 12 },
    },
  }, { ...env, DB: db });

  assert.equal(skipped.handled, true);
  assert.match(skipped.text, /قیمت کل را به ریال/);
  assert.equal(row.step, "price");
  let savedDraft = JSON.parse(row.draft_json);
  assert.equal(savedDraft.bedrooms, undefined);
  assert.equal(savedDraft.priceIrr, original.priceIrr);
  assert.equal(JSON.parse(savedDraft.__editSnapshot).bedrooms, undefined);

  const changedPrice = await handleGuidedTelegramUpdate({
    message: { text: "8500000000", from: { id: 101 }, chat: { id: 101, type: "private" } },
  }, { ...env, DB: db });
  assert.equal(changedPrice.handled, true);
  assert.equal(row.step, "description");
  savedDraft = JSON.parse(row.draft_json);
  assert.equal(savedDraft.bedrooms, undefined);
  assert.equal(savedDraft.priceIrr, 8500000000);
  assert.equal(JSON.parse(savedDraft.__editSnapshot).priceIrr, 8500000000);

  const changedDescription = await handleGuidedTelegramUpdate({
    message: { text: "آسانسور دارد", from: { id: 101 }, chat: { id: 101, type: "private" } },
  }, { ...env, DB: db });
  assert.equal(changedDescription.handled, true);
  assert.equal(row.step, "review");
  savedDraft = JSON.parse(row.draft_json);
  assert.equal(savedDraft.bedrooms, undefined);
  assert.equal(savedDraft.priceIrr, 8500000000);
  assert.equal(savedDraft.description, "آسانسور دارد");
  assert.equal(savedDraft.__editSnapshot, undefined);
  assert.match(changedDescription.text, /۸۵۰۰۰۰۰۰۰۰|8500000000/);
  assert.equal(updates.length, 3);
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
  assert.ok(result.keyboard.inline_keyboard.flat().some(button => button.text === "📍 محله"));
  assert.equal(result.keyboard.inline_keyboard.flat().some(button => button.text === "اجاره ماهانه"), false);
});


test("office-selection callback cannot create a session for an office outside the user's writable list", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async all() {
          calls.push({ kind: "all", sql, values: statement.values });
          return { results: [{ id: "office-other", name: "دفتر دیگر" }] };
        },
        async first() { calls.push({ kind: "first", sql }); return null; },
        async run() { calls.push({ kind: "run", sql }); return { meta: { changes: 1 } }; },
      };
      return statement;
    },
  };
  const result = await handleGuidedTelegramUpdate({
    callback_query: {
      id: "unauthorized-office",
      data: "o:office-a",
      from: { id: 101 },
      message: { chat: { id: 101, type: "private" }, message_id: 10 },
    },
  }, { ...env, DB: db });

  assert.equal(result.handled, true);
  assert.match(result.text, /در دسترس نیست یا مجوز ثبت ندارید/);
  assert.equal(calls.some(call => call.kind === "run" && call.sql.includes("INSERT INTO property_registration_sessions")), false);
});

test("a callback token belonging to another Telegram user cannot load or mutate their session", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async first() {
          calls.push({ sql, values: statement.values });
          return null;
        },
        async run() { calls.push({ sql, values: statement.values, kind: "run" }); return { meta: { changes: 1 } }; },
      };
      return statement;
    },
  };
  const result = await handleGuidedTelegramUpdate({
    callback_query: {
      id: "foreign-session",
      data: "g:owner-token:yes",
      from: { id: 202 },
      message: { chat: { id: 202, type: "private" }, message_id: 11 },
    },
  }, { ...env, DB: db });

  assert.equal(result.handled, true);
  assert.match(result.text, /منقضی شده یا دیگر دسترسی ندارید/);
  assert.equal(calls[0].values[0], "202");
  assert.equal(calls[0].values[2], "owner-token");
  assert.equal(calls.some(call => call.kind === "run"), false);
});

test("a duplicate confirmation cannot create a second property after the atomic claim is lost", async () => {
  const calls = [];
  const row = {
    office_id: "office-a",
    callback_token: "opaque-token",
    property_id: null,
    step: "review",
    draft_json: JSON.stringify({ dealType: "sale", propertyType: "apartment" }),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    updated_at: new Date().toISOString(),
  };
  const db = {
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async first() {
          calls.push({ kind: "first", sql, values: statement.values });
          return sql.includes("FROM property_registration_sessions s") ? row : null;
        },
        async run() {
          calls.push({ kind: "run", sql, values: statement.values });
          return { meta: { changes: 0 } };
        },
      };
      return statement;
    },
  };
  const result = await handleGuidedTelegramUpdate({
    callback_query: {
      id: "duplicate-confirmation",
      data: "g:opaque-token:yes",
      from: { id: 101 },
      message: { chat: { id: 101, type: "private" }, message_id: 12 },
    },
  }, { ...env, DB: db });

  assert.equal(result.handled, true);
  assert.match(result.text, /قبلاً پردازش شده/);
  assert.equal(calls.some(call => call.kind === "run" && call.sql.includes("INSERT INTO properties")), false);
  assert.equal(calls.some(call => call.kind === "run" && call.sql.includes("INSERT INTO audit_events")), false);
});


test("editing deal type preserves property details and clears incompatible financial values", async () => {
  const original = {
    dealType: "rent", propertyType: "apartment", neighborhood: "پونک",
    areaSqm: 125, bedrooms: 2, mortgageIrr: 500000000, rentMonthlyIrr: 15000000,
    description: "نورگیر",
  };
  const row = {
    office_id: "office-a", callback_token: "opaque-token", property_id: null,
    step: "deal_type",
    draft_json: JSON.stringify({ ...original, __editSnapshot: JSON.stringify(original) }),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    updated_at: new Date().toISOString(),
  };
  const updates = [];
  const db = {
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async first() { return sql.includes("FROM property_registration_sessions s") ? row : null; },
        async run() { updates.push(statement.values); return { meta: { changes: 1 } }; },
      };
      return statement;
    },
  };
  const result = await handleGuidedTelegramUpdate({
    callback_query: {
      id: "change-deal-type", data: "g:opaque-token:sale", from: { id: 101 },
      message: { chat: { id: 101, type: "private" }, message_id: 20 },
    },
  }, { ...env, DB: db });

  assert.equal(result.handled, true);
  assert.match(result.text, /اطلاعات ملک را بررسی کنید/);
  const saved = JSON.parse(updates[0][1]);
  assert.equal(saved.dealType, "sale");
  assert.equal(saved.propertyType, "apartment");
  assert.equal(saved.neighborhood, "پونک");
  assert.equal(saved.areaSqm, 125);
  assert.equal(saved.bedrooms, 2);
  assert.equal(saved.description, "نورگیر");
  assert.equal(saved.mortgageIrr, undefined);
  assert.equal(saved.rentMonthlyIrr, undefined);
  assert.equal(saved.__editSnapshot, undefined);
});

test("editing property type preserves all other property details and financial values", async () => {
  const original = {
    dealType: "sale", propertyType: "apartment", neighborhood: "پونک",
    areaSqm: 125, bedrooms: 2, priceIrr: 12_000_000_000, description: "نورگیر",
  };
  const row = {
    office_id: "office-a", callback_token: "opaque-token", property_id: null,
    step: "property_type",
    draft_json: JSON.stringify({ ...original, __editSnapshot: JSON.stringify(original) }),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    updated_at: new Date().toISOString(),
  };
  const updates = [];
  const db = {
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async first() { return sql.includes("FROM property_registration_sessions s") ? row : null; },
        async run() { updates.push(statement.values); return { meta: { changes: 1 } }; },
      };
      return statement;
    },
  };
  const result = await handleGuidedTelegramUpdate({
    callback_query: {
      id: "change-property-type", data: "g:opaque-token:house", from: { id: 101 },
      message: { chat: { id: 101, type: "private" }, message_id: 21 },
    },
  }, { ...env, DB: db });

  assert.equal(result.handled, true);
  const saved = JSON.parse(updates[0][1]);
  assert.equal(saved.dealType, "sale");
  assert.equal(saved.propertyType, "house");
  assert.equal(saved.neighborhood, "پونک");
  assert.equal(saved.areaSqm, 125);
  assert.equal(saved.bedrooms, 2);
  assert.equal(saved.priceIrr, 12_000_000_000);
  assert.equal(saved.description, "نورگیر");
  assert.equal(saved.__editSnapshot, undefined);
});
