interface HealthResponse {
  service: "MELKMAN";
  status: "ok";
  version: string;
}

interface Env {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  DB?: D1Database;
}

interface TelegramUpdate {
  message?: {
    text?: string;
    from?: { id?: number };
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
  return new Response(JSON.stringify(data), { status, headers: jsonHeaders });
}

function isTelegramUpdate(value: unknown): value is TelegramUpdate {
  if (typeof value !== "object" || value === null) return false;
  const message = (value as TelegramUpdate).message;
  if (message === undefined) return true;
  if (typeof message !== "object" || message === null) return false;
  const candidate = message as TelegramUpdate["message"];
  if (candidate?.text !== undefined && typeof candidate.text !== "string") return false;
  for (const identity of [candidate?.from?.id, candidate?.chat?.id]) {
    if (identity !== undefined && (typeof identity !== "number" || !Number.isSafeInteger(identity))) return false;
  }
  return true;
}

function parseCommand(text: string): { command: string; argument: string } {
  const [head = "", ...rest] = text.trim().split(/\s+/);
  return { command: head.split("@", 1)[0].toLowerCase(), argument: rest.join(" ").trim() };
}

async function sendTelegramMessage(token: string, chatId: number, text: string): Promise<boolean> {
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
    signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
  });
  return response.ok;
}

async function createOffice(db: D1Database, telegramUserId: number, officeName: string): Promise<string> {
  const existing = await db.prepare(
    "SELECT id FROM users WHERE telegram_user_id = ?1"
  ).bind(String(telegramUserId)).first<{ id: string }>();

  const userId = existing?.id ?? `tg_${telegramUserId}`;
  const officeId = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.batch([
    db.prepare(
      "INSERT OR IGNORE INTO users (id, telegram_user_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)"
    ).bind(userId, String(telegramUserId), now),
    db.prepare(
      "INSERT INTO offices (id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)"
    ).bind(officeId, officeName, now),
    db.prepare(
      "INSERT INTO office_memberships (office_id, user_id, role, status, created_at) VALUES (?1, ?2, 'owner', 'active', ?3)"
    ).bind(officeId, userId, now)
  ]);

  return officeId;
}

async function listOffices(db: D1Database, telegramUserId: number): Promise<string> {
  const rows = await db.prepare(
    `SELECT o.name, m.role, m.status
     FROM users u
     JOIN office_memberships m ON m.user_id = u.id
     JOIN offices o ON o.id = m.office_id
     WHERE u.telegram_user_id = ?1
     ORDER BY o.created_at DESC`
  ).bind(String(telegramUserId)).all<{ name: string; role: string; status: string }>();

  if (!rows.results.length) return "هنوز عضو هیچ دفتری نیستید. برای ساخت دفتر از /newoffice نام دفتر استفاده کنید.";
  return ["دفترهای شما:", ...rows.results.map((row, i) =>
    `${i + 1}. ${row.name} — نقش: ${row.role} — وضعیت: ${row.status}`
  )].join("\n");
}

function commandHelp(): string {
  return [
    "راهنمای ملک‌من",
    "/start — شروع کار",
    "/help — راهنما",
    "/newoffice نام دفتر — ساخت دفتر و ثبت شما به‌عنوان مالک",
    "/myoffices — نمایش دفترهایی که عضو آن‌ها هستید",
    "",
    "در این نسخه، ساخت دفتر نیازمند اتصال پایگاه دادهٔ اختصاصی MELKMAN است."
  ].join("\n");
}

async function handleCommand(
  text: string,
  telegramUserId: number,
  env: Env
): Promise<string> {
  const { command, argument } = parseCommand(text);

  if (command === "/start" || command === "/help") return commandHelp();

  if (command === "/newoffice") {
    if (!argument || argument.length > 120) {
      return "نام دفتر را پس از دستور وارد کنید. نمونه: /newoffice املاک نمونه";
    }
    if (!env.DB) return "ثبت دفتر هنوز فعال نشده است؛ اتصال D1 اختصاصی MELKMAN باید ابتدا بررسی و تنظیم شود.";
    try {
      await createOffice(env.DB, telegramUserId, argument);
      return `دفتر «${argument}» ایجاد شد و نقش مالک برای شما ثبت شد.\nبرای مشاهده: /myoffices`;
    } catch {
      return "ساخت دفتر انجام نشد. لطفاً بعداً دوباره تلاش کنید یا با مدیر سامانه تماس بگیرید.";
    }
  }

  if (command === "/myoffices") {
    if (!env.DB) return "فهرست دفترها هنوز فعال نشده است؛ اتصال D1 اختصاصی MELKMAN لازم است.";
    try {
      return await listOffices(env.DB, telegramUserId);
    } catch {
      return "دریافت فهرست دفترها موقتاً ممکن نیست.";
    }
  }

  return "دستور شناخته نشد. برای مشاهده راهنما /help را بفرستید.";
}

async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const configuredSecret = env.TELEGRAM_WEBHOOK_SECRET;
  const suppliedSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!configuredSecret || !suppliedSecret || suppliedSecret !== configuredSecret) {
    return json({ error: "Unauthorized" }, 401);
  }
  if (!env.TELEGRAM_BOT_TOKEN) return json({ error: "Telegram bot is not configured" }, 503);

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declaredLength = Number(contentLength);
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) return json({ error: "Invalid content length" }, 400);
    if (declaredLength > MAX_WEBHOOK_BODY_BYTES) return json({ error: "Payload too large" }, 413);
  }

  let rawBody: string;
  try { rawBody = await request.text(); }
  catch { return json({ error: "Unable to read request body" }, 400); }
  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BODY_BYTES) return json({ error: "Payload too large" }, 413);

  let update: unknown;
  try { update = JSON.parse(rawBody); }
  catch { return json({ error: "Invalid JSON" }, 400); }
  if (!isTelegramUpdate(update)) return json({ error: "Invalid Telegram update" }, 400);

  const message = update.message;
  const chatId = message?.chat?.id;
  const telegramUserId = message?.from?.id;
  const text = message?.text;
  if (typeof chatId !== "number" || typeof telegramUserId !== "number" || typeof text !== "string") {
    return json({ ok: true, ignored: true });
  }

  try {
    const reply = await handleCommand(text, telegramUserId, env);
    const sent = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, reply);
    if (!sent) return json({ error: "Telegram delivery failed" }, 502);
  } catch {
    return json({ error: "Telegram delivery unavailable" }, 502);
  }
  return json({ ok: true });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return json({ service: "MELKMAN", description: "Telegram-first real estate operations platform", status: "initial" });
    }
    if (request.method === "GET" && url.pathname === "/health") {
      const body: HealthResponse = { service: "MELKMAN", status: "ok", version: "0.1.0" };
      return json(body);
    }
    if (url.pathname === "/telegram/webhook") return handleTelegramWebhook(request, env);
    return json({ error: "Not found" }, 404);
  }
} satisfies ExportedHandler<Env>;
