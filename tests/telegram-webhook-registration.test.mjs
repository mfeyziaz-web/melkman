import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const webhookUrl = "https://melkman-api.mfeyziaz-c21.workers.dev/telegram/webhook";
const env = { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret" };

function mockTelegram(existingUrl = "") {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/getWebhookInfo")) return Response.json({ ok: true, result: { url: existingUrl } });
    if (url.endsWith("/setWebhook")) return Response.json({ ok: true, result: true });
    throw new Error("Unexpected Telegram API request");
  };
  return { calls, restore: () => { globalThis.fetch = originalFetch; } };
}

async function invoke(method = "POST", configuredEnv = env) {
  return worker.fetch(new Request("https://melkman.example/telegram/register-webhook", { method }), configuredEnv);
}

test("registration sets the fixed MELKMAN webhook using existing Worker secrets", async () => {
  const telegram = mockTelegram();
  try {
    const response = await invoke();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, configured: true, alreadyConfigured: false });
    assert.equal(telegram.calls.length, 2);
    assert.equal(telegram.calls[1].body.url, webhookUrl);
    assert.equal(telegram.calls[1].body.secret_token, env.TELEGRAM_WEBHOOK_SECRET);
    assert.deepEqual(telegram.calls[1].body.allowed_updates, ["message", "callback_query"]);
    assert.equal(telegram.calls[1].body.drop_pending_updates, false);
  } finally { telegram.restore(); }
});

test("registration is idempotent when the correct webhook is already set", async () => {
  const telegram = mockTelegram(webhookUrl);
  try {
    const response = await invoke();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, configured: true, alreadyConfigured: true });
    assert.equal(telegram.calls.length, 1);
  } finally { telegram.restore(); }
});

test("registration refuses to overwrite a different existing webhook", async () => {
  const telegram = mockTelegram("https://another-service.example/webhook");
  try {
    const response = await invoke();
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "A different webhook is already configured" });
    assert.equal(telegram.calls.length, 1);
  } finally { telegram.restore(); }
});

test("registration refuses to run when Worker secrets are missing", async () => {
  const response = await invoke("POST", {});
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Telegram is not configured" });
});

test("registration endpoint accepts POST only", async () => {
  const telegram = mockTelegram();
  try {
    const response = await invoke("GET");
    assert.equal(response.status, 405);
    assert.equal(telegram.calls.length, 0);
  } finally { telegram.restore(); }
});
