import type { OfficeRole } from "./access-policy.js";

type Membership = { user_id: string; role: OfficeRole; status: "invited" | "active" | "suspended" };
export type PropertyMediaKind = "photo" | "document" | "video";
export interface PropertyMediaInput {
  telegramFileId: string;
  mediaKind: PropertyMediaKind;
  archiveMessageId: string;
  position?: number;
  sourceChatId?: number;
  sourceMessageId?: number;
}
export interface PropertyMediaRecord {
  id: string;
  property_id: string;
  telegram_file_id: string;
  media_kind: PropertyMediaKind;
  archive_message_id: string;
  position: number;
  created_at: string;
  source_chat_id?: string | null;
  source_message_id?: number | null;
}
const MEDIA_KINDS: PropertyMediaKind[] = ["photo", "document", "video"];

async function membershipFor(db: D1Database, officeId: string, telegramUserId: number): Promise<Membership | null> {
  return db.prepare(`SELECT m.user_id, m.role, m.status
    FROM users u JOIN office_memberships m ON m.user_id = u.id
    WHERE u.telegram_user_id = ?1 AND m.office_id = ?2 LIMIT 1`)
    .bind(String(telegramUserId), officeId).first<Membership>();
}
function canRead(member: Membership | null): boolean {
  return member !== null && member.status === "active";
}
function canWrite(member: Membership | null): boolean {
  return member !== null && member.status === "active" &&
    (member.role === "owner" || member.role === "admin" || member.role === "agent");
}
export async function canAttachPropertyMedia(
  db: D1Database, officeId: string, telegramUserId: number, propertyId: string
): Promise<boolean> {
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canWrite(member)) return false;
  const property = await db.prepare("SELECT id FROM properties WHERE office_id = ?1 AND id = ?2 LIMIT 1")
    .bind(officeId, propertyId).first<{ id: string }>();
  return property !== null;
}

export function validatePropertyMediaInput(input: PropertyMediaInput): string | null {
  if (!input.telegramFileId.trim() || input.telegramFileId.length > 512) return "شناسه فایل تلگرام معتبر نیست.";
  if (!MEDIA_KINDS.includes(input.mediaKind)) return "نوع رسانه معتبر نیست.";
  if (!input.archiveMessageId.trim() || input.archiveMessageId.length > 64) return "شناسه پیام آرشیو تلگرام الزامی و نامعتبر است.";
  if (input.position !== undefined && (!Number.isSafeInteger(input.position) || input.position < 0 || input.position > 10000)) {
    return "ترتیب رسانه باید عدد صحیح بین صفر تا ۱۰۰۰۰ باشد.";
  }
  if ((input.sourceChatId === undefined) !== (input.sourceMessageId === undefined) ||
      (input.sourceChatId !== undefined && (!Number.isSafeInteger(input.sourceChatId) ||
       !Number.isSafeInteger(input.sourceMessageId) || input.sourceMessageId! < 1))) {
    return "شناسه پیام مبدأ تلگرام معتبر نیست.";
  }
  return null;
}

export async function findPropertyMediaBySource(
  db: D1Database, officeId: string, propertyId: string, sourceChatId: number, sourceMessageId: number
): Promise<string | null> {
  const row = await db.prepare(`SELECT id FROM property_media
    WHERE office_id = ?1 AND property_id = ?2 AND source_chat_id = ?3 AND source_message_id = ?4 LIMIT 1`)
    .bind(officeId, propertyId, String(sourceChatId), sourceMessageId).first<{id:string}>();
  return row?.id ?? null;
}
/** Register only after Telegram confirms that the media was copied to the private archive. */
export async function registerPropertyMedia(
  db: D1Database, officeId: string, telegramUserId: number, propertyId: string, input: PropertyMediaInput
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const invalid = validatePropertyMediaInput(input);
  if (invalid) return { ok: false, message: invalid };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canWrite(member)) return { ok: false, message: "برای افزودن رسانه به این ملک دسترسی فعال و مجاز ندارید." };
  const property = await db.prepare("SELECT id FROM properties WHERE office_id = ?1 AND id = ?2 LIMIT 1")
    .bind(officeId, propertyId).first<{ id: string }>();
  if (!property) return { ok: false, message: "ملک در این دفتر پیدا نشد." };
  const id = crypto.randomUUID();
  try {
    const insertSql = input.sourceChatId === undefined
      ? `INSERT INTO property_media
          (id, office_id, property_id, telegram_file_id, media_kind, archive_message_id, position, created_at)
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
      : `INSERT OR IGNORE INTO property_media
          (id, office_id, property_id, telegram_file_id, media_kind, archive_message_id, position, created_at, source_chat_id, source_message_id)
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`;
    const insert = db.prepare(insertSql);
    const createdAt = new Date().toISOString();
    if (input.sourceChatId === undefined) {
      await insert.bind(id, officeId, propertyId, input.telegramFileId, input.mediaKind,
        input.archiveMessageId, input.position ?? 0, createdAt).run();
    } else {
      await insert.bind(id, officeId, propertyId, input.telegramFileId, input.mediaKind,
        input.archiveMessageId, input.position ?? 0, createdAt,
        String(input.sourceChatId), input.sourceMessageId).run();
    }
    if (input.sourceChatId !== undefined) {
      const existing = await db.prepare(`SELECT id FROM property_media
        WHERE office_id = ?1 AND property_id = ?2 AND source_chat_id = ?3 AND source_message_id = ?4 LIMIT 1`)
        .bind(officeId, propertyId, String(input.sourceChatId), input.sourceMessageId).first<{id:string}>();
      if (existing) return { ok: true, id: existing.id };
      return { ok: false, message: "ثبت رسانه تأیید نشد؛ لطفاً دوباره تلاش کنید." };
    }
    return { ok: true, id };
  } catch {
    return { ok: false, message: "ثبت ارجاع رسانه انجام نشد؛ وضعیت ملک و شناسه‌ها را بررسی کنید." };
  }
}
export async function listPropertyMedia(
  db: D1Database, officeId: string, telegramUserId: number, propertyId: string
): Promise<{ ok: true; media: PropertyMediaRecord[] } | { ok: false; message: string }> {
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canRead(member)) return { ok: false, message: "به رسانه‌های این دفتر دسترسی فعال ندارید." };
  const property = await db.prepare("SELECT id FROM properties WHERE office_id = ?1 AND id = ?2 LIMIT 1")
    .bind(officeId, propertyId).first<{ id: string }>();
  if (!property) return { ok: false, message: "ملک در این دفتر پیدا نشد." };
  const rows = await db.prepare(`SELECT id, property_id, telegram_file_id, media_kind, archive_message_id, position, created_at
    FROM property_media WHERE office_id = ?1 AND property_id = ?2 ORDER BY position ASC, created_at ASC`)
    .bind(officeId, propertyId).all<PropertyMediaRecord>();
  return { ok: true, media: rows.results };
}
export async function removePropertyMedia(
  db: D1Database, officeId: string, telegramUserId: number, mediaId: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canWrite(member)) return { ok: false, message: "برای حذف رسانه دسترسی فعال و مجاز ندارید." };
  const result = await db.prepare("DELETE FROM property_media WHERE office_id = ?1 AND id = ?2")
    .bind(officeId, mediaId).run();
  if (result.meta.changes !== 1) return { ok: false, message: "رسانه در این دفتر پیدا نشد." };
  return { ok: true };
}
