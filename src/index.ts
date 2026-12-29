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
  return typeof message === "object" && message !== null;
}

function commandReply(text: string): string {
  const command = text.trim().split(/\\s+/, 1)[0].split("@", 1)[0].toLowerCase();

  if (command === "/start") {
    return [
      "به ملک‌من خوش آمدید 🏠",
      "",
      "سامانه مدیریت هوشمند دفتر املاک.",
      "برای شروع، در نسخه فعلی اتصال مدیر دفتر و ساخت اولین دفتر در حال آماده‌سازی است.",
      "",
      "راهنما: /help"
    ].join("\\n");
  }

  if (command === "/help") {
    return [
      "راهنمای ملک‌من",
      "/start — شروع کار",
      "/help — نمایش راهنما",
      "",
      "امکانات مدیریت فایل، مشتری، پیگیری و اعضای دفتر به‌تدریج فعال می‌شوند."
    ].join("\\n");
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
    body: JSON.stringify({ chat_id: chatId, text })
  });

  return response.ok;
}

async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  const configuredSecret = env.TELEGRAM_WEBHOOK_SECRET;
  const suppliedSecret = request.headers.get("x-telegram-bot-api-secret-token");

  if (!configuredSecret || !suppliedSecret || suppliedSecret !== configuredSecret) {
    return json({ error: "Unauthorized" }, 401);
  }

  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  if (!env.TELEGRAM_BOT_TOKEN) {
    return json({ error: "Telegram bot is not configured" }, 503);
  }

  let update: unknown;
  try {
    update = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  if (!isTelegramUpdate(update)) {
    return json({ error: "Invalid Telegram update" }, 400);
  }

  const message = update.message;
  const chatId = message?.chat?.id;
  const text = message?.text;

  if (typeof chatId !== "number" || typeof text !== "string") {
    return json({ ok: true, ignored: true });
  }

  try {
    const sent = await sendTelegramMessage(
      env.TELEGRAM_BOT_TOKEN,
      chatId,
      commandReply(text)
    );

    if (!sent) {
      // Avoid returning Telegram's response body: it may contain operational details.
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
