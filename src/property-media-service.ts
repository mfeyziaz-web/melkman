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


export type TelegramMediaClaim =
  | { status: "claimed"; leaseToken: string; archived?: { telegramFileId: string; archiveMessageId: string } }
  | { status: "completed"; mediaId: string | null }
  | { status: "busy" };

export async function claimTelegramMediaIngest(
  db: D1Database, officeId: string, propertyId: string,
  sourceChatId: number, sourceMessageId: number, leaseMs = 120_000
): Promise<TelegramMediaClaim> {
  const previouslyAttached = await findPropertyMediaBySource(db, officeId, propertyId, sourceChatId, sourceMessageId);
  if (previouslyAttached) return { status: "completed", mediaId: previouslyAttached };
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const expires = new Date(nowMs + leaseMs).toISOString();
  const leaseToken = crypto.randomUUID();
  await db.prepare(`INSERT INTO telegram_media_ingest
      (office_id, property_id, source_chat_id, source_message_id, status,
       lease_token, lease_expires_at, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?7, ?7)
    ON CONFLICT (office_id, property_id, source_chat_id, source_message_id)
    DO UPDATE SET lease_token = excluded.lease_token,
      lease_expires_at = excluded.lease_expires_at, updated_at = excluded.updated_at
    WHERE telegram_media_ingest.status = 'pending'
      AND telegram_media_ingest.lease_expires_at <= ?7`)
    .bind(officeId, propertyId, String(sourceChatId), sourceMessageId,
      leaseToken, expires, now).run();
  const row = await db.prepare(`SELECT status, lease_token, id, telegram_file_id, archive_message_id
    FROM telegram_media_ingest
    WHERE office_id = ?1 AND property_id = ?2 AND source_chat_id = ?3 AND source_message_id = ?4`)
    .bind(officeId, propertyId, String(sourceChatId), sourceMessageId)
    .first<{status: "pending" | "completed"; lease_token: string | null; id?: string;
      telegram_file_id?: string | null; archive_message_id?: string | null}>();
  if (row?.status === "completed") {
    const media = await findPropertyMediaBySource(db, officeId, propertyId, sourceChatId, sourceMessageId);
    return { status: "completed", mediaId: media };
  }
  if (row?.status === "pending" && row.lease_token === leaseToken) {
    const archived = row.telegram_file_id && row.archive_message_id
      ? { telegramFileId: row.telegram_file_id, archiveMessageId: row.archive_message_id }
      : undefined;
    return { status: "claimed", leaseToken, ...(archived ? { archived } : {}) };
  }
  return { status: "busy" };
}

export async function stageTelegramMediaArchive(
  db: D1Database, officeId: string, propertyId: string, sourceChatId: number,
  sourceMessageId: number, leaseToken: string,
  archived: { telegramFileId: string; archiveMessageId: string }
): Promise<boolean> {
  if (!archived.telegramFileId.trim() || archived.telegramFileId.length > 512 ||
      !archived.archiveMessageId.trim() || archived.archiveMessageId.length > 64) return false;
  const now = new Date().toISOString();
  const result = await db.prepare(`UPDATE telegram_media_ingest
    SET telegram_file_id = ?1, archive_message_id = ?2, updated_at = ?3
    WHERE office_id = ?4 AND property_id = ?5 AND source_chat_id = ?6
      AND source_message_id = ?7 AND status = 'pending' AND lease_token = ?8
      AND lease_expires_at > ?3
      AND (telegram_file_id IS NULL OR (telegram_file_id = ?1 AND archive_message_id = ?2))`)
    .bind(archived.telegramFileId, archived.archiveMessageId, now, officeId, propertyId,
      String(sourceChatId), sourceMessageId, leaseToken).run();
  return result.meta.changes === 1;
}

export async function releaseTelegramMediaIngest(
  db: D1Database, officeId: string, propertyId: string,
  sourceChatId: number, sourceMessageId: number, leaseToken: string
): Promise<void> {
  const now = new Date().toISOString();
  await db.prepare(`UPDATE telegram_media_ingest
    SET lease_expires_at = ?1, updated_at = ?1
    WHERE office_id = ?2 AND property_id = ?3 AND source_chat_id = ?4
      AND source_message_id = ?5 AND status = 'pending' AND lease_token = ?6`)
    .bind(now, officeId, propertyId, String(sourceChatId), sourceMessageId, leaseToken).run();
}

export async function completeTelegramMediaIngest(
  db: D1Database, officeId: string, propertyId: string, telegramUserId: number,
  sourceChatId: number, sourceMessageId: number, leaseToken: string,
  input: Omit<PropertyMediaInput, "sourceChatId" | "sourceMessageId">
): Promise<{ok:true; id:string} | {ok:false; message:string}> {
  const invalid = validatePropertyMediaInput(input);
  if (invalid) return {ok:false, message:invalid};
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canWrite(member)) return {ok:false, message:"برای افزودن رسانه به این ملک دسترسی فعال و مجاز ندارید."};
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    const results = await db.batch([
      db.prepare(`INSERT INTO property_media
        (id, office_id, property_id, telegram_file_id, media_kind, archive_message_id,
         position, created_at, source_chat_id, source_message_id)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
        WHERE EXISTS (
          SELECT 1 FROM telegram_media_ingest
          WHERE office_id = ?2 AND property_id = ?3 AND source_chat_id = ?9
            AND source_message_id = ?10 AND status = 'pending' AND lease_token = ?11
            AND lease_expires_at > ?12
        )`)
        .bind(id, officeId, propertyId, input.telegramFileId, input.mediaKind,
          input.archiveMessageId, input.position ?? 0, now, String(sourceChatId), sourceMessageId, leaseToken, now),
      db.prepare(`UPDATE telegram_media_ingest
        SET status = 'completed', lease_token = NULL, lease_expires_at = NULL,
            telegram_file_id = ?1, archive_message_id = ?2, updated_at = ?3
        WHERE office_id = ?4 AND property_id = ?5 AND source_chat_id = ?6
          AND source_message_id = ?7 AND status = 'pending' AND lease_token = ?8
          AND lease_expires_at > ?10
          AND EXISTS (SELECT 1 FROM property_media WHERE id = ?9)`)
        .bind(input.telegramFileId, input.archiveMessageId, now, officeId, propertyId,
          String(sourceChatId), sourceMessageId, leaseToken, id, now)
    ]);
    if ((results[0]?.meta?.changes ?? 0) === 1 && (results[1]?.meta?.changes ?? 0) === 1) return {ok:true,id};
    return {ok:false,message:"ثبت رسانه تأیید نشد؛ وضعیت آرشیو نیازمند بررسی است."};
  } catch {
    return {ok:false,message:"ثبت ارجاع رسانه انجام نشد؛ وضعیت آرشیو نیازمند بررسی است."};
  }
}
