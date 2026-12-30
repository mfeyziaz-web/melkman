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
