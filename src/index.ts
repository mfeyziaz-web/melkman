interface HealthResponse {
  service: "MELKMAN";
  status: "ok";
  version: string;
}

interface Env {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
}

interface TelegramUpdate {
  message?: {
    text?: string;
    chat?: { id?: number };
  };
}

const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;
const TELEGRAM_TIMEOUT_MS = 8_000;

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: jsonHeaders
  });
}

function isTelegramUpdate(value: unknown): value is TelegramUpdate {
  if (typeof value !== "object" || value === null) return false;
  const message = (value as TelegramUpdate).message;
  if (message === undefined) return true;
  if (typeof message !== "object" || message === null) return false;

  const candidate = message as TelegramUpdate["message"];
  if (candidate?.text !== undefined && typeof candidate.text !== "string") return false;
  if (candidate?.chat !== undefined) {
    if (typeof candidate.chat !== "object" || candidate.chat === null) return false;
    if (candidate.chat.id !== undefined && typeof candidate.chat.id !== "number") return false;
  }
  return true;
}

function commandReply(text: string): string {
  const command = text.trim().split(/\s+/, 1)[0].split("@", 1)[0].toLowerCase();

  if (command === "/start") {
    return [
      "به ملک‌من خوش آمدید 🏠",
      "",
      "سامانه مدیریت هوشمند دفتر املاک.",
      "برای شروع، در نسخه فعلی اتصال مدیر دفتر و ساخت اولین دفتر در حال آماده‌سازی است.",
      "",
      "راهنما: /help"
    ].join("\n");
  }

  if (command === "/help") {
    return [
      "راهنمای ملک‌من",
      "/start — شروع کار",
      "/help — نمایش راهنما",
      "",
      "امکانات مدیریت فایل، مشتری، پیگیری و اعضای دفتر به‌تدریج فعال می‌شوند."
    ].join("\n");
  }

  return "در حال حاضر فقط دستورهای /start و /help فعال هستند.";
}

async function sendTelegramMessage(
  token: string,
  chatId: number,
  text: string
): Promise<boolean> {
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
    signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
  });

  return response.ok;
}

async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const configuredSecret = env.TELEGRAM_WEBHOOK_SECRET;
  const suppliedSecret = request.headers.get("x-telegram-bot-api-secret-token");

  if (!configuredSecret || !suppliedSecret || suppliedSecret !== configuredSecret) {
    return json({ error: "Unauthorized" }, 401);
  }

  if (!env.TELEGRAM_BOT_TOKEN) {
    return json({ error: "Telegram bot is not configured" }, 503);
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declaredLength = Number(contentLength);
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) {
      return json({ error: "Invalid content length" }, 400);
    }
    if (declaredLength > MAX_WEBHOOK_BODY_BYTES) {
      return json({ error: "Payload too large" }, 413);
    }
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return json({ error: "Unable to read request body" }, 400);
  }

  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BODY_BYTES) {
    return json({ error: "Payload too large" }, 413);
  }

  let update: unknown;
  try {
    update = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  if (!isTelegramUpdate(update)) {
    return json({ error: "Invalid Telegram update" }, 400);
  }

  const message = update.message;
  const chatId = message?.chat?.id;
  const text = message?.text;

  if (typeof chatId !== "number" || !Number.isSafeInteger(chatId) || typeof text !== "string") {
    return json({ ok: true, ignored: true });
  }

  try {
    const sent = await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      commandReply(text)
    );

    if (!sent) {
      return json({ error: "Telegram delivery failed" }, 502);
    }
  } catch {
    return json({ error: "Telegram delivery unavailable" }, 502);
  }

  return json({ ok: true });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return json({
        service: "MELKMAN",
        description: "Telegram-first real estate operations platform",
        status: "initial"
      });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      const body: HealthResponse = {
        service: "MELKMAN",
        status: "ok",
        version: "0.1.0"
      };
      return json(body);
    }

    if (url.pathname === "/telegram/webhook") {
      return handleTelegramWebhook(request, env);
    }

    return json({ error: "Not found" }, 404);
  }
} satisfies ExportedHandler<Env>;
