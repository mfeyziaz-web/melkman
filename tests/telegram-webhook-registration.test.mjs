import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

const webhookUrl = "https://melkman-api.mfeyziaz-c21.workers.dev/telegram/webhook";
const env = { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret", TELEGRAM_WEBHOOK_SETUP_SECRET: "test-setup-secret" };

function mockTelegram(existingUrl = "") {
  const calls = [];
  let infoCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/getWebhookInfo")) {
      infoCalls++;
      return Response.json({ ok: true, result: infoCalls === 1
        ? { url: existingUrl }
        : { url: webhookUrl, pending_update_count: 2, last_error_date: 1798678000,
            last_error_message: "Webhook timeout", allowed_updates: ["message", "callback_query"] } });
    }
    if (url.endsWith("/setWebhook")) return Response.json({ ok: true, result: true });
    throw new Error("Unexpected Telegram API request");
  };
  return { calls, restore: () => { globalThis.fetch = originalFetch; } };
}

async function invoke(method = "POST", configuredEnv = env, setupSecret = "test-setup-secret") {
  return worker.fetch(new Request("https://melkman.example/telegram/register-webhook", {
    method,
    headers: setupSecret === null ? {} : { "x-melkman-setup-secret": setupSecret },
  }), configuredEnv);
}

test("registration sets the fixed MELKMAN webhook using existing Worker secrets", async () => {
  const telegram = mockTelegram();
  try {
    const response = await invoke();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true, configured: true, alreadyConfigured: false,
      webhook: { url: webhookUrl, pendingUpdateCount: 2, lastErrorDate: 1798678000,
        lastErrorMessage: "Webhook timeout", allowedUpdates: ["message", "callback_query"] }
    });
    assert.equal(telegram.calls.length, 3);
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
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.configured, true);
    assert.equal(body.alreadyConfigured, true);
    assert.equal(body.webhook.url, webhookUrl);
    assert.equal(body.webhook.pendingUpdateCount, 2);
    assert.equal(telegram.calls.length, 3);
    assert.equal(telegram.calls[1].url.endsWith("/setWebhook"), true);
    assert.equal(telegram.calls[1].body.url, webhookUrl);
    assert.equal(telegram.calls[1].body.secret_token, env.TELEGRAM_WEBHOOK_SECRET);
    assert.equal(telegram.calls[1].body.drop_pending_updates, false);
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

test("registration refuses requests without the setup credential", async () => {
  const telegram = mockTelegram();
  try {
    const response = await invoke("POST", env, null);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized" });
    assert.equal(telegram.calls.length, 0);
  } finally { telegram.restore(); }
});

test("registration refuses an incorrect setup credential", async () => {
  const telegram = mockTelegram();
  try {
    const response = await invoke("POST", env, "wrong-secret");
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized" });
    assert.equal(telegram.calls.length, 0);
  } finally { telegram.restore(); }
});

test("registration fails closed when the setup credential is not configured", async () => {
  const response = await invoke("POST", { ...env, TELEGRAM_WEBHOOK_SETUP_SECRET: undefined });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Webhook setup authentication is not configured" });
});

test("registration refuses to run when Telegram secrets are missing after authentication", async () => {
  const response = await invoke("POST", { TELEGRAM_WEBHOOK_SETUP_SECRET: env.TELEGRAM_WEBHOOK_SETUP_SECRET });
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
