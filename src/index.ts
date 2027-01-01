import { canChangeMemberRole, canInviteRole, isActiveMembership } from "./access-policy.ts";
import { createProperty, generateListingDraft, listProperties, searchProperties, updateProperty, updatePropertyStatus, type DealType, type PropertyStatus, type PropertyType } from "./property-service.ts";
import { createCustomerRequirement, listCustomerRequirements, updateCustomerRequirement, type CustomerRequirementInput } from "./customer-requirement-service.ts";
import { matchPropertiesToRequirement } from "./property-matching.ts";
import { parseEditRequirementArguments } from "./customer-requirement-command.ts";
import { canAttachPropertyMedia, findPropertyMediaBySource, listPropertyMedia, claimTelegramMediaIngest, releaseTelegramMediaIngest, stageTelegramMediaArchive, completeTelegramMediaIngest } from "./property-media-service.ts";
import { decorateGuidedMessage, handleGuidedTelegramUpdate } from "./guided-telegram.ts";
import { copyTelegramPhotoToArchive, sendArchivedPhotoAlbum, type TelegramPhotoSize } from "./telegram-media-archive.ts";
import { createCustomerFromPlaintext } from "./customer-application-service.ts";
import { listCustomers, updateCustomerStatus, type CustomerKind, type CustomerStatus } from "./customer-service.ts";
import { claimTelegramUpdate, completeTelegramUpdate, releaseTelegramUpdate } from "./telegram-update-receipt.ts";
interface HealthResponse { service: "MELKMAN"; status: "ok"; version: string; }
interface Env { TELEGRAM_BOT_TOKEN?: string; TELEGRAM_WEBHOOK_SECRET?: string; TELEGRAM_WEBHOOK_SETUP_SECRET?: string; TELEGRAM_ARCHIVE_CHAT_ID?: string; CUSTOMER_CRYPTO_CONFIG?: string; DB?: D1Database; }
interface TelegramUpdate { update_id?: number; message?: { message_id?: number; text?: string; caption?: string; photo?: TelegramPhotoSize[]; from?: { id?: number }; chat?: { id?: number }; }; callback_query?: { id: string; data?: string; from: { id: number }; message?: { chat: { id: number }; message_id: number }; } }
type Role = "owner" | "admin" | "agent" | "finance" | "read_only";
interface Membership { user_id: string; role: Role; status: "invited" | "active" | "suspended"; }
const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;
const TELEGRAM_TIMEOUT_MS = 8_000;
const ROLES: Role[] = ["owner", "admin", "agent", "finance", "read_only"];
const jsonHeaders = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
function json(data: unknown, status = 200): Response { return new Response(JSON.stringify(data), { status, headers: jsonHeaders }); }

function isTelegramUpdate(value: unknown): value is TelegramUpdate {
  if (typeof value !== "object" || value === null) return false;
  const update = value as TelegramUpdate;
  if (update.update_id !== undefined && (typeof update.update_id !== "number" || !Number.isSafeInteger(update.update_id) || update.update_id < 0)) return false;
  const message = update.message;
  if (message !== undefined) {
    if (typeof message !== "object" || message === null) return false;
    const candidate = message as TelegramUpdate["message"];
    if (candidate?.text !== undefined && typeof candidate.text !== "string") return false;
    if (candidate?.caption !== undefined && typeof candidate.caption !== "string") return false;
    if (candidate?.message_id !== undefined && (typeof candidate.message_id !== "number" || !Number.isSafeInteger(candidate.message_id))) return false;
    if (candidate?.photo !== undefined && (!Array.isArray(candidate.photo) || candidate.photo.some(photo =>
      typeof photo !== "object" || photo === null || typeof photo.file_id !== "string" ||
      typeof photo.width !== "number" || typeof photo.height !== "number"
    ))) return false;
    for (const identity of [candidate?.from?.id, candidate?.chat?.id]) {
      if (identity !== undefined && (typeof identity !== "number" || !Number.isSafeInteger(identity))) return false;
    }
  }
  const callback = update.callback_query;
  if (callback !== undefined) {
    if (typeof callback !== "object" || callback === null ||
        typeof callback.id !== "string" || !callback.id ||
        typeof callback.from !== "object" || callback.from === null ||
        typeof callback.from.id !== "number" || !Number.isSafeInteger(callback.from.id) ||
        (callback.data !== undefined && typeof callback.data !== "string")) return false;
    if (callback.message !== undefined) {
      const message = callback.message;
      if (typeof message !== "object" || message === null ||
          typeof message.message_id !== "number" || !Number.isSafeInteger(message.message_id) ||
          typeof message.chat !== "object" || message.chat === null ||
          typeof message.chat.id !== "number" || !Number.isSafeInteger(message.chat.id)) return false;
    }
  }
  return true;
}
function parseCommand(text: string): { command: string; argument: string } {
  const [head = "", ...rest] = text.trim().split(/\s+/);
  return { command: head.split("@", 1)[0].toLowerCase(), argument: rest.join(" ").trim() };
}
function parseKeyValues(raw: string): Record<string, string> | null {
  if (!raw.trim()) return {};
  const output: Record<string, string> = {};
  for (const entry of raw.split(";")) {
    const separator = entry.indexOf("=");
    if (separator <= 0) return null;
    const key = entry.slice(0, separator).trim().toLowerCase();
    if (!/^[a-z_]+$/.test(key) || Object.hasOwn(output, key)) return null;
    output[key] = entry.slice(separator + 1).trim();
  }
  return output;
}
async function telegramApiSucceeded(response: Response, allowUnmodified = false): Promise<boolean> {
  if (!response.ok) return false;
  let payload: { ok?: boolean; description?: string };
  try { payload = await response.json() as { ok?: boolean; description?: string }; }
  catch { return false; }
  return payload.ok === true || (allowUnmodified && payload.ok === false && /message is not modified/i.test(payload.description ?? ""));
}
async function sendTelegramMessage(token: string, chatId: number, text: string, replyMarkup?: unknown): Promise<boolean> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }), signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });
    return await telegramApiSucceeded(response);
  } catch { return false; }
}
async function editTelegramMessage(token: string, chatId: number, messageId: number, text: string, replyMarkup?: unknown): Promise<boolean> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, message_id: messageId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });
    return await telegramApiSucceeded(response, true);
  } catch { return false; }
}
async function getUserId(db: D1Database, telegramUserId: number): Promise<string | null> {
  const user = await db.prepare("SELECT id FROM users WHERE telegram_user_id = ?1")
    .bind(String(telegramUserId)).first<{ id: string }>();
  return user?.id ?? null;
}
async function getMembership(db: D1Database, officeId: string, telegramUserId: number): Promise<Membership | null> {
  return db.prepare(`SELECT m.user_id, m.role, m.status
    FROM users u JOIN office_memberships m ON m.user_id = u.id
    WHERE u.telegram_user_id = ?1 AND m.office_id = ?2 LIMIT 1`)
    .bind(String(telegramUserId), officeId).first<Membership>();
}
async function recordAudit(db: D1Database, officeId: string, actorUserId: string, eventType: string, entityType: string, entityId: string): Promise<void> {
  await db.prepare(`INSERT INTO audit_events
    (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, '{}', ?7)`)
    .bind(crypto.randomUUID(), officeId, actorUserId, eventType, entityType, entityId, new Date().toISOString()).run();
}
async function createOffice(db: D1Database, telegramUserId: number, officeName: string): Promise<void> {
  const existingId = await getUserId(db, telegramUserId);
  const userId = existingId ?? `tg_${telegramUserId}`;
  const officeId = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO users (id, telegram_user_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)")
      .bind(userId, String(telegramUserId), now),
    db.prepare("INSERT INTO offices (id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)")
      .bind(officeId, officeName, now),
    db.prepare("INSERT INTO office_memberships (office_id, user_id, role, status, created_at) VALUES (?1, ?2, 'owner', 'active', ?3)")
      .bind(officeId, userId, now),
    db.prepare(`INSERT INTO audit_events (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
      VALUES (?1, ?2, ?3, 'office.created', 'office', ?2, '{}', ?4)`)
      .bind(crypto.randomUUID(), officeId, userId, now)
  ]);
}
async function listOffices(db: D1Database, telegramUserId: number): Promise<string> {
  const rows = await db.prepare(`SELECT o.id, o.name, m.role, m.status
    FROM users u JOIN office_memberships m ON m.user_id = u.id
    JOIN offices o ON o.id = m.office_id WHERE u.telegram_user_id = ?1
    ORDER BY o.created_at DESC`).bind(String(telegramUserId))
    .all<{ id: string; name: string; role: string; status: string }>();
  if (!rows.results.length) return "هنوز عضو هیچ دفتری نیستید. برای ساخت دفتر از /newoffice نام دفتر استفاده کنید.";
  return ["دفترهای شما:", ...rows.results.map((row, i) =>
    `${i + 1}. ${row.name}\nشناسه: ${row.id}\nنقش: ${row.role} — وضعیت: ${row.status}`
  )].join("\n\n");
}
async function inviteMember(db: D1Database, actorId: number, officeId: string, targetId: number, role: Role): Promise<string> {
  const actor = await getMembership(db, officeId, actorId);
  if (!isActiveMembership(actor) || (actor.role !== "owner" && actor.role !== "admin")) return "اجازهٔ دعوت عضو به این دفتر را ندارید.";
  if (!canInviteRole(actor, role)) return "نقش درخواستی برای سطح دسترسی شما مجاز نیست.";
  if (actorId === targetId) return "نمی‌توانید خودتان را دعوت کنید.";
  const now = new Date().toISOString();
  const targetUserId = (await getUserId(db, targetId)) ?? `tg_${targetId}`;
  try {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO users (id, telegram_user_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)")
        .bind(targetUserId, String(targetId), now),
      db.prepare("INSERT INTO office_memberships (office_id, user_id, role, status, created_at) VALUES (?1, ?2, ?3, 'invited', ?4)")
        .bind(officeId, targetUserId, role, now),
      db.prepare(`INSERT INTO audit_events (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
        VALUES (?1, ?2, ?3, 'member.invited', 'membership', ?4, ?5, ?6)`)
        .bind(crypto.randomUUID(), officeId, actor.user_id, targetUserId, JSON.stringify({ role }), now)
    ]);
    return "دعوت ثبت شد. کاربر باید ربات را باز کند و دستور زیر را بفرستد:\n/accept " + officeId;
  } catch {
    return "دعوت انجام نشد؛ ممکن است این کاربر از قبل عضو یا دعوت‌شدهٔ این دفتر باشد.";
  }
}
async function acceptInvite(db: D1Database, telegramUserId: number, officeId: string): Promise<string> {
  const member = await getMembership(db, officeId, telegramUserId);
  if (!member || member.status !== "invited") return "دعوت فعال و قابل‌قبولی برای این حساب پیدا نشد.";
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE office_memberships SET status = 'active' WHERE office_id = ?1 AND user_id = ?2 AND status = 'invited'")
      .bind(officeId, member.user_id),
    db.prepare(`INSERT INTO audit_events (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
      SELECT ?1, ?2, ?3, 'member.accepted', 'membership', ?3, '{}', ?4
      WHERE EXISTS (SELECT 1 FROM office_memberships WHERE office_id = ?2 AND user_id = ?3 AND status = 'active')`)
      .bind(crypto.randomUUID(), officeId, member.user_id, now)
  ]);
  return "عضویت شما در دفتر فعال شد.";
}
async function changeRole(db: D1Database, actorId: number, officeId: string, targetId: number, role: Role): Promise<string> {
  const actor = await getMembership(db, officeId, actorId);
  const target = await getMembership(db, officeId, targetId);
  if (!canChangeMemberRole(actor, target, role)) return "تغییر نقش با این سطح دسترسی مجاز نیست.";
  if (!actor || !target) return "عضو یا مالک فعال پیدا نشد.";
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE office_memberships SET role = ?1 WHERE office_id = ?2 AND user_id = ?3 AND status = 'active' AND role <> 'owner'")
      .bind(role, officeId, target.user_id),
    db.prepare(`INSERT INTO audit_events (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
      VALUES (?1, ?2, ?3, 'member.role_changed', 'membership', ?4, ?5, ?6)`)
      .bind(crypto.randomUUID(), officeId, actor.user_id, target.user_id, JSON.stringify({ role }), now)
  ]);
  return "نقش عضو به «" + role + "» تغییر کرد.";
}
function commandHelp(): string {
  return [
    "راهنمای ملک‌من", "/start — شروع کار", "/help — راهنما",
    "/newoffice نام دفتر — ساخت دفتر و ثبت شما به‌عنوان مالک",
    "/myoffices — نمایش دفترها و شناسهٔ آن‌ها",
    "/newproperty دفتر کد sale apartment [متراژ] [محله] — ثبت پیش‌نویس ملک",
    "/properties شناسه‌دفتر — نمایش املاک دفتر",
    "/draftlisting شناسه‌دفتر شناسه‌ملک — ساخت متن پیش‌نویس آگهی از اطلاعات ثبت‌شده",
    "/addphoto شناسه‌دفتر شناسه‌ملک — همراه عکس ملک ارسال کنید تا در آرشیو خصوصی ذخیره شود",
    "/propertyphotos شناسه‌دفتر شناسه‌ملک — مشاهدهٔ حداکثر ۱۰ عکس ثبت‌شدهٔ ملک",
    "/searchproperties دفتر status=active;deal=sale;type=apartment;area_min=70;area_max=120;neighborhood=سعادت‌آباد — جست‌وجوی فیلترشده",
    "/editproperty دفتر ملک code=TEH-002;area=95;neighborhood=جنت‌آباد — ویرایش مشخصات ملک",
    "/setpropertystatus دفتر ملک وضعیت — تغییر وضعیت (draft/active/reserved/sold/rented/archived)",
    "/addrequirement دفتر مشتری deal=sale;types=apartment,house;areas=سعادت‌آباد|شهرک غرب;area_min=70;area_max=120;budget_min=50000000000;budget_max=90000000000;bedrooms=2;move_in=2027-02-01 — ثبت نیاز مشتری",
    "/matchproperties دفتر شناسه‌نیازمندی — تطبیق ملک‌های فعال با نیاز مشتری",
    "/newcustomer دفتر نوع name=نام مشتری;phone=شماره;notes=یادداشت;consent=yes — ثبت رمزگذاری‌شده؛ کارمند باید دریافت رضایت مشتری را تأیید کند",
    "/customers دفتر — فهرست شناسه و وضعیت مشتریان، بدون نمایش اطلاعات شخصی",
    "/customerstatus دفتر مشتری وضعیت — تغییر وضعیت (active/inactive/blocked)",
    "/requirements دفتر مشتری — نمایش نیازمندی‌های مشتری",
    "/editrequirement دفتر شناسه‌نیازمندی deal=rent;areas=ونک|جردن;budget_max=300000000 — جایگزینی کامل معیارهای نیازمندی",
    "در دستورهای جست‌وجو و ویرایش، فیلدها را با ; جدا کنید. برای پاک‌کردن area، neighborhood یا description مقدار خالی بنویسید.",
    "/invite شناسه‌دفتر شناسه‌تلگرام نقش — دعوت عضو",
    "/accept شناسه‌دفتر — پذیرش دعوت عضویت",
    "/setrole شناسه‌دفتر شناسه‌تلگرام نقش — تغییر نقش توسط مالک",
    "نقش‌ها: owner, admin, agent, finance, read_only"
  ].join("\n");
}
async function handleCommand(text: string, telegramUserId: number, chatId: number, env: Env): Promise<string> {
  const { command, argument } = parseCommand(text);
  if (command === "/start" || command === "/help") return commandHelp();
  if (!env.DB) return "پایگاه دادهٔ اختصاصی MELKMAN در دسترس نیست.";
  const db = env.DB;
  if (command === "/newoffice") {
    if (!argument || argument.length > 120) return "نام دفتر را پس از دستور وارد کنید. نمونه: /newoffice املاک نمونه";
    try { await createOffice(db, telegramUserId, argument); return "دفتر ایجاد شد و نقش مالک برای شما ثبت شد. برای مشاهده: /myoffices"; }
    catch { return "ساخت دفتر انجام نشد. لطفاً بعداً دوباره تلاش کنید."; }
  }
  if (command === "/newproperty") {
    const parts = argument.split(/\s+/).filter(Boolean);
    const officeId = parts[0] ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(officeId) || parts.length < 4) {
      return "نمونه: /newproperty شناسه‌دفتر کدملک sale apartment [متراژ] [محله]";
    }
    const area = parts[4] === undefined ? null : Number(parts[4]);
    if (parts[4] !== undefined && (!Number.isFinite(area) || area === null)) return "متراژ باید عدد معتبر باشد.";
    const result = await createProperty(db, officeId, telegramUserId, {
      propertyCode: parts[1]!, dealType: parts[2] as DealType, propertyType: parts[3] as PropertyType,
      areaSqm: area, neighborhood: parts.length > 5 ? parts.slice(5).join(" ") : null
    });
    return result.ok ? "پروندهٔ ملک به‌صورت پیش‌نویس ثبت شد. شناسه: " + result.id : result.message;
  }
  if (command === "/properties") {
    const officeId = argument.trim();
    if (!/^[0-9a-f-]{36}$/i.test(officeId)) return "نمونه: /properties شناسه‌دفتر";
    const result = await listProperties(db, officeId, telegramUserId);
    if (!result.ok) return result.message;
    if (!result.rows.length) return "هنوز ملکی در این دفتر ثبت نشده است.";
    return ["فهرست املاک:", ...result.rows.map((p, i) =>
      `${i + 1}. ${p.property_code} | ${p.deal_type} | ${p.property_type} | ${p.status}${p.area_sqm ? " | " + p.area_sqm + " متر" : ""}${p.neighborhood ? " | " + p.neighborhood : ""}\nشناسه: ${p.id}`
    )].join("\n\n");
  }
  if (command === "/draftlisting") {
    const parts = argument.split(/\s+/).filter(Boolean);
    const [officeId = "", propertyId = ""] = parts;
    if (parts.length !== 2 || !/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(propertyId)) {
      return "نمونه: /draftlisting شناسه‌دفتر شناسه‌ملک";
    }
    const result = await generateListingDraft(db, officeId, telegramUserId, propertyId);
    return result.ok ? result.text : result.message;
  }
  if (command === "/propertyphotos") {
    const parts = argument.split(/\s+/).filter(Boolean);
    const [officeId = "", propertyId = ""] = parts;
    if (parts.length !== 2 || !/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(propertyId)) return "نمونه: /propertyphotos شناسه‌دفتر شناسه‌ملک";
    const result = await listPropertyMedia(db, officeId, telegramUserId, propertyId);
    if (!result.ok) return result.message;
    const photos = result.media.filter(item => item.media_kind === "photo");
    if (!photos.length) return "برای این ملک عکسی ثبت نشده است.";
    const selected = photos.slice(0, 10);
    const sent = await sendArchivedPhotoAlbum(env.TELEGRAM_BOT_TOKEN ?? "", chatId, selected.map(item => item.telegram_file_id));
    if (!sent.ok) return sent.message;
    return photos.length > 10 ? "۱۰ عکس نخست ارسال شد. تعداد کل عکس‌های ثبت‌شده: " + photos.length : "تعداد " + sent.sent + " عکس ثبت‌شده ارسال شد.";
  }
  if (command === "/searchproperties") {
    const match = argument.match(/^(\S+)(?:\s+([\s\S]*))?$/);
    const officeId = match?.[1] ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(officeId)) return "نمونه: /searchproperties شناسه‌دفتر status=active;deal=sale";
    const values = parseKeyValues(match?.[2] ?? "");
    if (!values) return "فیلترها باید به شکل key=value و با ; جدا شوند.";
    const allowed = new Set(["status", "deal", "type", "area_min", "area_max", "neighborhood"]);
    if (Object.keys(values).some(key => !allowed.has(key))) return "یکی از نام فیلترها ناشناخته است.";
    const numberOrUndefined = (value: string | undefined) => value === undefined ? undefined : Number(value);
    const result = await searchProperties(db, officeId, telegramUserId, {
      status: values.status as PropertyStatus | undefined,
      dealType: values.deal as DealType | undefined,
      propertyType: values.type as PropertyType | undefined,
      areaMinSqm: numberOrUndefined(values.area_min),
      areaMaxSqm: numberOrUndefined(values.area_max),
      neighborhood: values.neighborhood
    });
    if (!result.ok) return result.message;
    if (!result.rows.length) return "ملکی با این فیلترها پیدا نشد.";
    return ["نتایج جست‌وجو:", ...result.rows.map((p, i) =>
      `${i + 1}. ${p.property_code} | ${p.deal_type} | ${p.property_type} | ${p.status}${p.area_sqm ? " | " + p.area_sqm + " متر" : ""}${p.neighborhood ? " | " + p.neighborhood : ""}\nشناسه: ${p.id}`
    )].join("\n\n");
  }
  if (command === "/editproperty") {
    const match = argument.match(/^(\S+)\s+(\S+)(?:\s+([\s\S]*))?$/);
    const officeId = match?.[1] ?? "";
    const propertyId = match?.[2] ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(propertyId)) {
      return "نمونه: /editproperty شناسه‌دفتر شناسه‌ملک area=95;neighborhood=جنت‌آباد";
    }
    const values = parseKeyValues(match?.[3] ?? "");
    if (!values || !Object.keys(values).length) return "حداقل یک فیلد را با قالب key=value وارد کنید.";
    const allowed = new Set(["code", "deal", "type", "area", "neighborhood", "description"]);
    if (Object.keys(values).some(key => !allowed.has(key))) return "یکی از نام فیلدهای ویرایش ناشناخته است.";
    const area = values.area === undefined ? undefined : values.area === "" ? null : Number(values.area);
    if (area !== undefined && area !== null && !Number.isFinite(area)) return "متراژ باید عدد معتبر باشد.";
    const result = await updateProperty(db, officeId, telegramUserId, propertyId, {
      propertyCode: values.code,
      dealType: values.deal as DealType | undefined,
      propertyType: values.type as PropertyType | undefined,
      areaSqm: area,
      neighborhood: values.neighborhood,
      description: values.description
    });
    return result.ok ? "مشخصات ملک با موفقیت ویرایش شد." : result.message;
  }
  if (command === "/newcustomer") {
    const match = argument.match(/^(\S+)\s+(buyer|seller|tenant|landlord|other)(?:\s+([\s\S]*))?$/i);
    const officeId = match?.[1] ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(officeId) || !match) {
      return "نمونه: /newcustomer شناسه‌دفتر buyer name=نام مشتری;phone=شماره;notes=یادداشت;consent=yes";
    }
    const values = parseKeyValues(match[3] ?? "");
    if (!values || !values.name?.trim()) return "نام مشتری الزامی است؛ فیلدها را با ; جدا کنید.";
    const allowed = new Set(["name", "phone", "notes", "consent"]);
    if (Object.keys(values).some(key => !allowed.has(key))) return "یکی از فیلدهای مشتری ناشناخته است.";
    if (values.consent !== "yes") return "پیش از ثبت، رضایت مشتری را خارج از ربات دریافت کنید؛ consent=yes فقط تأیید کارمند از دریافت آن است.";
    if (!env.CUSTOMER_CRYPTO_CONFIG) return "ثبت مشتری موقتاً غیرفعال است؛ تنظیم امن کلید رمزنگاری هنوز انجام نشده است.";
    const result = await createCustomerFromPlaintext(db, officeId, telegramUserId, {
      customerKind: match[2]!.toLowerCase() as CustomerKind,
      name: values.name.trim(),
      phone: values.phone?.trim() || null,
      notes: values.notes?.trim() || null,
      consentRecordedAt: new Date().toISOString()
    }, env.CUSTOMER_CRYPTO_CONFIG);
    return result.ok ? "مشتری با موفقیت و به‌صورت رمزگذاری‌شده ثبت شد (رضایت دریافت‌شده توسط کارمند تأیید شد). شناسه: " + result.id : result.message;
  }
  if (command === "/customers") {
    const officeId = argument.trim();
    if (!/^[0-9a-f-]{36}$/i.test(officeId)) return "نمونه: /customers شناسه‌دفتر";
    const result = await listCustomers(db, officeId, telegramUserId);
    if (!result.ok) return result.message;
    if (!result.rows.length) return "مشتری‌ای در این دفتر ثبت نشده است.";
    return ["فهرست مشتریان (بدون اطلاعات شخصی):", ...result.rows.map((row, i) =>
      `${i + 1}. ${row.customer_kind} | ${row.status}\nشناسه: ${row.id}`
    )].join("\n\n");
  }
  if (command === "/customerstatus") {
    const parts = argument.split(/\s+/).filter(Boolean);
    const [officeId = "", customerId = "", status] = parts;
    if (parts.length !== 3 || !/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(customerId)) {
      return "نمونه: /customerstatus شناسه‌دفتر شناسه‌مشتری inactive";
    }
    const result = await updateCustomerStatus(db, officeId, telegramUserId, customerId, status as CustomerStatus);
    return result.ok ? "وضعیت مشتری به‌روزرسانی شد." : result.message;
  }
  if (command === "/addrequirement") {
    const match = argument.match(/^(\S+)\s+(\S+)(?:\s+([\s\S]*))?$/);
    const officeId = match?.[1] ?? "";
    const customerId = match?.[2] ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(customerId)) {
      return "نمونه: /addrequirement شناسه‌دفتر شناسه‌مشتری deal=sale;areas=ونک|زعفرانیه;budget_max=90000000000";
    }
    const values = parseKeyValues(match?.[3] ?? "");
    if (!values || !values.deal) return "نوع معاملهٔ موردنیاز الزامی است؛ فیلدها را با ; جدا کنید.";
    const allowed = new Set(["deal", "types", "areas", "area_min", "area_max", "budget_min", "budget_max", "bedrooms", "move_in"]);
    if (Object.keys(values).some(key => !allowed.has(key))) return "یکی از فیلدهای نیازمندی ناشناخته است.";
    const parseOptionalNumber = (value: string | undefined) => value === undefined ? undefined : value === "" ? null : Number(value);
    const input: CustomerRequirementInput = {
      dealType: values.deal as CustomerRequirementInput["dealType"],
      propertyTypes: values.types === undefined || values.types === "" ? [] : values.types.split(",").map(value => value.trim()) as CustomerRequirementInput["propertyTypes"],
      areas: values.areas === undefined || values.areas === "" ? [] : values.areas.split("|").map(value => value.trim()),
      areaMinSqm: parseOptionalNumber(values.area_min),
      areaMaxSqm: parseOptionalNumber(values.area_max),
      budgetMinIrr: parseOptionalNumber(values.budget_min),
      budgetMaxIrr: parseOptionalNumber(values.budget_max),
      bedroomsMin: parseOptionalNumber(values.bedrooms),
      moveInDate: values.move_in === undefined || values.move_in === "" ? null : values.move_in
    };
    for (const key of ["area_min", "area_max", "budget_min", "budget_max", "bedrooms"]) {
      const value = values[key];
      if (value !== undefined && value !== "" && !Number.isFinite(Number(value))) return "مقادیر متراژ، بودجه و اتاق باید عدد معتبر باشند.";
    }
    const result = await createCustomerRequirement(db, officeId, telegramUserId, customerId, input);
    return result.ok ? "نیازمندی مشتری ثبت شد. شناسه: " + result.id : result.message;
  }
  if (command === "/editrequirement") {
    const parsed = parseEditRequirementArguments(argument);
    if (!parsed.ok) return parsed.message;
    const result = await updateCustomerRequirement(db, parsed.officeId, telegramUserId, parsed.requirementId, parsed.input);
    return result.ok ? "نیازمندی با موفقیت به‌روزرسانی شد." : result.message;
  }
  if (command === "/requirements") {
    const parts = argument.split(/\s+/).filter(Boolean);
    const [officeId = "", customerId = ""] = parts;
    if (parts.length !== 2 || !/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(customerId)) {
      return "نمونه: /requirements شناسه‌دفتر شناسه‌مشتری";
    }
    const result = await listCustomerRequirements(db, officeId, telegramUserId, customerId);
    if (!result.ok) return result.message;
    if (!result.rows.length) return "برای این مشتری هنوز نیازمندی ثبت نشده است.";
    return ["نیازمندی‌های مشتری:", ...result.rows.map((r, i) =>
      `${i + 1}. معامله: ${r.deal_type} | انواع ملک: ${r.property_types.join(", ") || "همه"}` +
      `\nمحله‌ها: ${r.areas.join("، ") || "همه"} | متراژ: ${r.area_min_sqm ?? "—"} تا ${r.area_max_sqm ?? "—"} متر` +
      `\nبودجه: ${r.budget_min_irr ?? "—"} تا ${r.budget_max_irr ?? "—"} ریال | اتاق: ${r.bedrooms_min ?? "—"}` +
      `\nتاریخ جابه‌جایی: ${r.move_in_date ?? "ثبت نشده"} | شناسه: ${r.id}`
    )].join("\n\n");
  }
  if (command === "/matchproperties") {
    const parts = argument.split(/\s+/).filter(Boolean);
    const [officeId = "", requirementId = ""] = parts;
    if (parts.length !== 2 || !/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(requirementId)) {
      return "نمونه: /matchproperties شناسه‌دفتر شناسه‌نیازمندی";
    }
    const result = await matchPropertiesToRequirement(db, officeId, telegramUserId, requirementId);
    if (!result.ok) return result.message;
    if (!result.rows.length) return "ملک فعالی با نوع معاملهٔ موردنیاز پیدا نشد.";
    return ["بهترین تطبیق‌ها (امتیاز از ۱۰۰):", ...result.rows.map((row, i) =>
      `${i + 1}. ${row.propertyCode} — ${row.score}٪` +
      `\nمنطبق: ${row.matched.join("، ") || "هیچ مورد"}` +
      `\nنیازمند بررسی: ${row.unmatched.join("، ") || "هیچ مورد"}` +
      `\nشناسه: ${row.propertyId}`
    )].join("\n\n");
  }
  if (command === "/setpropertystatus") {
    const parts = argument.split(/\s+/).filter(Boolean);
    const [officeId = "", propertyId = "", status] = parts;
    if (parts.length !== 3 || !/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(propertyId)) {
      return "نمونه: /setpropertystatus شناسه‌دفتر شناسه‌ملک active";
    }
    const result = await updatePropertyStatus(db, officeId, telegramUserId, propertyId, status as PropertyStatus);
    return result.ok ? "وضعیت ملک به‌روزرسانی شد." : result.message;
  }
  if (command === "/myoffices") {
    try { return await listOffices(db, telegramUserId); }
    catch { return "دریافت فهرست دفترها موقتاً ممکن نیست."; }
  }
  if (command === "/invite" || command === "/accept" || command === "/setrole") {
    const parts = argument.split(/\s+/).filter(Boolean);
    const officeId = parts[0] ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(officeId)) return "شناسهٔ دفتر معتبر نیست. ابتدا /myoffices را اجرا کنید.";
    if (command === "/accept") return acceptInvite(db, telegramUserId, officeId);
    if (command === "/invite") {
      const targetId = Number(parts[1]);
      const role = parts[2] as Role;
      if (!Number.isSafeInteger(targetId) || targetId <= 0 || !ROLES.includes(role) || parts.length !== 3) return "نمونه: /invite شناسه‌دفتر شناسه‌تلگرام agent";
      return inviteMember(db, telegramUserId, officeId, targetId, role);
    }
    const targetId = Number(parts[1]);
    const role = parts[2] as Role;
    if (!Number.isSafeInteger(targetId) || targetId <= 0 || !ROLES.includes(role) || parts.length !== 3) return "نمونه: /setrole شناسه‌دفتر شناسه‌تلگرام finance";
    return changeRole(db, telegramUserId, officeId, targetId, role);
  }
  return "دستور شناخته نشد. برای مشاهده راهنما /help را بفرستید.";
}
async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const configuredSecret = env.TELEGRAM_WEBHOOK_SECRET;
  const suppliedSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!configuredSecret || !suppliedSecret || suppliedSecret !== configuredSecret) return json({ error: "Unauthorized" }, 401);
  if (!env.TELEGRAM_BOT_TOKEN) return json({ error: "Telegram bot is not configured" }, 503);
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declaredLength = Number(contentLength);
    if (!Number.isSafeInteger(declaredLength) || declaredLength < 0) return json({ error: "Invalid content length" }, 400);
    if (declaredLength > MAX_WEBHOOK_BODY_BYTES) return json({ error: "Payload too large" }, 413);
  }
  let rawBody: string;
  try { rawBody = await request.text(); } catch { return json({ error: "Unable to read request body" }, 400); }
  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BODY_BYTES) return json({ error: "Payload too large" }, 413);
  let update: unknown;
  try { update = JSON.parse(rawBody); } catch { return json({ error: "Invalid JSON" }, 400); }
  if (!isTelegramUpdate(update)) return json({ error: "Invalid Telegram update" }, 400);
  const telegramUpdate = update as TelegramUpdate;
  const updateId = telegramUpdate.update_id;
  let receiptLeaseToken: string | null = null;
  const receiptChatId = telegramUpdate.message?.chat?.id ?? telegramUpdate.callback_query?.message?.chat?.id;
  if (env.DB && updateId !== undefined) {
    try {
      const claim = await claimTelegramUpdate(env.DB, updateId);
      if (claim.status === "completed") {
        if (typeof receiptChatId === "number") {
          const sent = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, receiptChatId,
            "این درخواست قبلاً پردازش شده است؛ برای بررسی نتیجه از دستور مرتبط استفاده کنید.");
          return sent ? json({ ok: true, duplicate: true }) : json({ error: "Telegram delivery failed" }, 502);
        }
        return json({ ok: true, duplicate: true });
      }
      if (claim.status === "busy") return json({ error: "Telegram update is already processing" }, 503);
      receiptLeaseToken = claim.leaseToken;
    } catch { return json({ error: "Telegram update receipt unavailable" }, 503); }
  }
  if (env.DB && (update.message || update.callback_query)) {
    try {
      const guided = await handleGuidedTelegramUpdate(update, {
        DB: env.DB,
        TELEGRAM_BOT_TOKEN: env.TELEGRAM_BOT_TOKEN,
        TELEGRAM_ARCHIVE_CHAT_ID: env.TELEGRAM_ARCHIVE_CHAT_ID
      });
      if (guided.handled) {
        // Persist completion before reply delivery so a Telegram retry cannot
        // repeat a side effect merely because the reply failed to send.
        if (receiptLeaseToken && env.DB && updateId !== undefined) {
          const completed = await completeTelegramUpdate(env.DB, updateId, receiptLeaseToken);
          if (!completed) return json({ error: "Telegram update receipt completion failed" }, 503);
          receiptLeaseToken = null;
        }
        if (guided.callbackId) {
          await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ callback_query_id: guided.callbackId }),
            signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
          });
        }
        if (typeof guided.chatId === "number" && guided.text) {
          const sent = typeof guided.editMessageId === "number"
            ? await editTelegramMessage(env.TELEGRAM_BOT_TOKEN, guided.chatId, guided.editMessageId, decorateGuidedMessage(guided.text), guided.keyboard)
            : await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, guided.chatId, decorateGuidedMessage(guided.text), guided.keyboard);
          if (!sent) return json({ error: "Telegram delivery failed" }, 502);
        }
        return json({ ok: true, guided: true });
      }
    } catch {
      if (receiptLeaseToken && env.DB && updateId !== undefined) {
        try { await releaseTelegramUpdate(env.DB, updateId, receiptLeaseToken); } catch { /* lease expiry permits recovery */ }
      }
      return json({ error: "Guided registration unavailable" }, 502);
    }
  }
  const message = telegramUpdate.message;
  const chatId = message?.chat?.id;
  const telegramUserId = message?.from?.id;
  const text = message?.text;
  const caption = message?.caption;
  if (typeof chatId !== "number" || typeof telegramUserId !== "number") {
    if (receiptLeaseToken && env.DB && updateId !== undefined) {
      const completed = await completeTelegramUpdate(env.DB, updateId, receiptLeaseToken);
      if (!completed) return json({ error: "Telegram update receipt completion failed" }, 503);
      receiptLeaseToken = null;
    }
    return json({ ok: true, ignored: true });
  }
  try {
    let reply = "";
    if (typeof text === "string") {
      reply = await handleCommand(text, telegramUserId, chatId, env);
    } else if (typeof caption === "string" && Array.isArray(message?.photo) && typeof message?.message_id === "number") {
      const parsed = parseCommand(caption);
      const parts = parsed.argument.split(/\s+/).filter(Boolean);
      const [officeId = "", propertyId = ""] = parts;
      if (parsed.command !== "/addphoto" || parts.length !== 2 ||
          !/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(propertyId)) {
        reply = "برای ثبت عکس، دستور /addphoto شناسه‌دفتر شناسه‌ملک را در کپشن همان عکس بنویسید.";
      } else if (!env.DB || !env.TELEGRAM_ARCHIVE_CHAT_ID) {
        reply = "آرشیو خصوصی تلگرام هنوز پیکربندی نشده است؛ تصویر ذخیره نشد.";
      } else if (!await canAttachPropertyMedia(env.DB, officeId, telegramUserId, propertyId)) {
        reply = "برای افزودن عکس به این ملک دسترسی ندارید یا ملک در دفتر انتخاب‌شده وجود ندارد.";
      } else {
        const claim = await claimTelegramMediaIngest(env.DB, officeId, propertyId, chatId, message.message_id);
        if (claim.status === "completed") {
          reply = "این عکس قبلاً ثبت شده است و دوباره ذخیره نشد.";
        } else if (claim.status === "busy") {
          reply = "درخواست این عکس در حال پردازش است؛ کمی بعد دوباره بررسی کنید.";
        } else {
          let archivedRef = claim.archived;
          if (!archivedRef) {
            const archiveCaption = [
              "🏡 MELKMAN",
              `office_id: ${officeId}`,
              `property_id: ${propertyId}`,
              `source_chat_id: ${chatId}`,
              `source_message_id: ${message.message_id}`,
              "media_kind: photo"
            ].join("\n");
            const archived = await copyTelegramPhotoToArchive(
              env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_ARCHIVE_CHAT_ID, message.photo, fetch,
              archiveCaption
            );
            if (!archived.ok) {
              await releaseTelegramMediaIngest(env.DB, officeId, propertyId, chatId, message.message_id, claim.leaseToken);
              reply = archived.message;
            } else {
              archivedRef = { telegramFileId: archived.archived.fileId, archiveMessageId: archived.archived.archiveMessageId };
              const staged = await stageTelegramMediaArchive(
                env.DB, officeId, propertyId, chatId, message.message_id, claim.leaseToken, archivedRef
              );
              if (!staged) {
                archivedRef = undefined;
                reply = "عکس به آرشیو منتقل شد، اما ذخیرهٔ مرحله‌ای شناسهٔ آرشیو ناموفق بود. برای جلوگیری از عکس تکراری، لطفاً آن را دوباره ارسال نکنید و مدیر بررسی کند.";
              }
            }
          }
          if (archivedRef) {
            const saved = await completeTelegramMediaIngest(
              env.DB, officeId, propertyId, telegramUserId, chatId, message.message_id, claim.leaseToken,
              { telegramFileId: archivedRef.telegramFileId, mediaKind: "photo", archiveMessageId: archivedRef.archiveMessageId }
            );
            reply = saved.ok
              ? "عکس با موفقیت در آرشیو خصوصی ذخیره و به پروندهٔ ملک متصل شد."
              : "عکس در آرشیو ثبت شده و شناسهٔ آن نگهداری شد؛ ثبت نهایی در پرونده ناموفق بود. تلاش بعدی بدون کپی دوباره ادامه می‌یابد.";
          }
        }
      }
    } else {
      if (receiptLeaseToken && env.DB && updateId !== undefined) {
        const completed = await completeTelegramUpdate(env.DB, updateId, receiptLeaseToken);
        if (!completed) return json({ error: "Telegram update receipt completion failed" }, 503);
        receiptLeaseToken = null;
      }
      return json({ ok: true, ignored: true });
    }
    if (receiptLeaseToken && env.DB && updateId !== undefined) {
      const completed = await completeTelegramUpdate(env.DB, updateId, receiptLeaseToken);
      if (!completed) return json({ error: "Telegram update receipt completion failed" }, 503);
      receiptLeaseToken = null;
    }
    const sent = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, chatId, reply);
    if (!sent) return json({ error: "Telegram delivery failed" }, 502);
  } catch {
    if (receiptLeaseToken && env.DB && updateId !== undefined) {
      try { await releaseTelegramUpdate(env.DB, updateId, receiptLeaseToken); } catch { /* lease expiry permits recovery */ }
    }
    return json({ error: "Telegram delivery unavailable" }, 502);
  }
  return json({ ok: true });
}
const TELEGRAM_WEBHOOK_URL = "https://melkman-api.mfeyziaz-c21.workers.dev/telegram/webhook";

function constantTimeSecretMatch(provided: string, expected: string): boolean {
  const a = new TextEncoder().encode(provided);
  const b = new TextEncoder().encode(expected);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return difference === 0;
}

async function registerTelegramWebhook(request: Request, env: Env): Promise<Response> {
  if (!env.TELEGRAM_WEBHOOK_SETUP_SECRET) {
    return json({ error: "Webhook setup authentication is not configured" }, 503);
  }
  const suppliedSecret = request.headers.get("x-melkman-setup-secret") ?? "";
  if (!constantTimeSecretMatch(suppliedSecret, env.TELEGRAM_WEBHOOK_SETUP_SECRET)) {
    return json({ error: "Unauthorized" }, 401);
  }
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
    return json({ error: "Telegram is not configured" }, 503);
  }
  try {
    const infoResponse = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getWebhookInfo`, {
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });
    if (!infoResponse.ok) return json({ error: "Telegram registration unavailable" }, 502);
    const info = await infoResponse.json() as { ok?: boolean; result?: { url?: string } };
    if (info.ok !== true) return json({ error: "Telegram registration unavailable" }, 502);
    const existingUrl = info.result?.url ?? "";
    if (existingUrl !== "" && existingUrl !== TELEGRAM_WEBHOOK_URL) {
      return json({ error: "A different webhook is already configured" }, 409);
    }
    // getWebhookInfo does not expose the configured secret_token. Reapply setWebhook
    // even when the URL matches so the current Worker secret is synchronized.

    const setResponse = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: TELEGRAM_WEBHOOK_URL,
        secret_token: env.TELEGRAM_WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: false
      }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });
    if (!setResponse.ok) return json({ error: "Telegram registration unavailable" }, 502);
    const result = await setResponse.json() as { ok?: boolean };
    if (result.ok !== true) return json({ error: "Telegram registration unavailable" }, 502);

    // Verify Telegram's persisted webhook state after setWebhook; never expose credentials.
    const verifyResponse = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getWebhookInfo`, {
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });
    if (!verifyResponse.ok) return json({ error: "Telegram webhook verification unavailable" }, 502);
    const verification = await verifyResponse.json() as {
      ok?: boolean;
      result?: {
        url?: string;
        pending_update_count?: number;
        last_error_date?: number;
        last_error_message?: string;
        allowed_updates?: string[];
      };
    };
    if (verification.ok !== true || verification.result?.url !== TELEGRAM_WEBHOOK_URL) {
      return json({ error: "Telegram did not confirm the configured webhook URL" }, 502);
    }
    return json({
      ok: true,
      configured: true,
      alreadyConfigured: existingUrl === TELEGRAM_WEBHOOK_URL,
      webhook: {
        url: verification.result.url,
        pendingUpdateCount: verification.result.pending_update_count ?? 0,
        lastErrorDate: verification.result.last_error_date ?? null,
        lastErrorMessage: verification.result.last_error_message ?? null,
        allowedUpdates: verification.result.allowed_updates ?? []
      }
    });
  } catch {
    return json({ error: "Telegram registration unavailable" }, 502);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") return json({ service: "MELKMAN", description: "Telegram-first real estate operations platform", status: "initial" });
    if (request.method === "GET" && url.pathname === "/health") {
      const body: HealthResponse = { service: "MELKMAN", status: "ok", version: "0.1.0" };
      return json(body);
    }
    if (url.pathname === "/telegram/register-webhook") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
      return registerTelegramWebhook(request, env);
    }
    if (url.pathname === "/telegram/webhook") return handleTelegramWebhook(request, env);
    return json({ error: "Not found" }, 404);
  }
} satisfies ExportedHandler<Env>;
