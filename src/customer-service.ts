import type { OfficeRole } from "./access-policy.js";

export type CustomerKind = "buyer" | "seller" | "tenant" | "landlord" | "other";
export type CustomerStatus = "active" | "inactive" | "blocked";

export interface CustomerInput {
  customerKind: CustomerKind;
  nameCiphertext: string;
  phoneCiphertext?: string | null;
  phoneLookupHmac?: string | null;
  consentRecordedAt?: string | null;
  notesCiphertext?: string | null;
}

export interface CustomerSummary {
  id: string;
  customer_kind: CustomerKind;
  status: CustomerStatus;
  consent_recorded_at: string | null;
  created_at: string;
  updated_at: string;
}

interface MembershipRow {
  user_id: string;
  role: OfficeRole;
  status: "invited" | "active" | "suspended";
}

const CUSTOMER_KINDS: CustomerKind[] = ["buyer", "seller", "tenant", "landlord", "other"];
const CUSTOMER_STATUSES: CustomerStatus[] = ["active", "inactive", "blocked"];

function canReadCustomerData(member: MembershipRow | null): boolean {
  return member !== null && member.status === "active";
}

function canWriteCustomerData(member: MembershipRow | null): boolean {
  return member !== null && member.status === "active" &&
    (member.role === "owner" || member.role === "admin" || member.role === "agent");
}

/**
 * This service accepts encrypted envelopes only. It deliberately does not
 * encrypt plaintext itself: callers must use the separately reviewed
 * application encryption adapter before supplying any customer PII.
 */
export function validateCustomerInput(input: CustomerInput): string | null {
  if (!CUSTOMER_KINDS.includes(input.customerKind)) return "نوع مشتری معتبر نیست.";
  if (typeof input.nameCiphertext !== "string" || input.nameCiphertext.trim().length < 16 ||
      input.nameCiphertext.length > 4096) return "نام مشتری باید به‌شکل دادهٔ رمزگذاری‌شده معتبر ارسال شود.";
  if (input.phoneCiphertext !== undefined && input.phoneCiphertext !== null &&
      (typeof input.phoneCiphertext !== "string" || input.phoneCiphertext.length < 16 || input.phoneCiphertext.length > 4096)) {
    return "شماره تماس باید به‌شکل دادهٔ رمزگذاری‌شده معتبر ارسال شود.";
  }
  if (input.phoneLookupHmac !== undefined && input.phoneLookupHmac !== null &&
      !/^[a-f0-9]{64}$/i.test(input.phoneLookupHmac)) return "شناسهٔ جست‌وجوی تماس معتبر نیست.";
  if (input.notesCiphertext !== undefined && input.notesCiphertext !== null &&
      (typeof input.notesCiphertext !== "string" || input.notesCiphertext.length > 12000)) {
    return "یادداشت رمزگذاری‌شده معتبر نیست.";
  }
  if (input.consentRecordedAt !== undefined && input.consentRecordedAt !== null &&
      (Number.isNaN(Date.parse(input.consentRecordedAt)) || input.consentRecordedAt.length > 40)) {
    return "زمان ثبت رضایت معتبر نیست.";
  }
  return null;
}

async function membershipFor(db: D1Database, officeId: string, telegramUserId: number): Promise<MembershipRow | null> {
  return db.prepare(`SELECT m.user_id, m.role, m.status
    FROM users u JOIN office_memberships m ON m.user_id = u.id
    WHERE u.telegram_user_id = ?1 AND m.office_id = ?2 LIMIT 1`)
    .bind(String(telegramUserId), officeId).first<MembershipRow>();
}

export async function createCustomer(
  db: D1Database, officeId: string, telegramUserId: number, input: CustomerInput
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const invalid = validateCustomerInput(input);
  if (invalid) return { ok: false, message: invalid };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!member || !canWriteCustomerData(member)) return { ok: false, message: "برای ثبت مشتری در این دفتر دسترسی فعال و مجاز ندارید." };
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    const results = await db.batch([
      db.prepare(`INSERT INTO customers
        (id, office_id, customer_kind, name_ciphertext, phone_ciphertext, phone_lookup_hmac,
         status, consent_recorded_at, notes_ciphertext, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', ?7, ?8, ?9, ?9)`)
        .bind(id, officeId, input.customerKind, input.nameCiphertext,
          input.phoneCiphertext ?? null, input.phoneLookupHmac ?? null,
          input.consentRecordedAt ?? null, input.notesCiphertext ?? null, now),
      db.prepare(`INSERT INTO audit_events
        (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
        SELECT ?1, ?2, ?3, 'customer.created', 'customer', ?4, ?5, ?6
        WHERE EXISTS (SELECT 1 FROM customers WHERE office_id = ?2 AND id = ?4)`)
        .bind(crypto.randomUUID(), officeId, member.user_id, id,
          JSON.stringify({ customer_kind: input.customerKind }), now)
    ]);
    if (results.some(result => result.meta.changes !== 1)) {
      return { ok: false, message: "ثبت مشتری انجام نشد. داده‌ها را بررسی کنید و دوباره تلاش کنید." };
    }
    return { ok: true, id };
  } catch {
    return { ok: false, message: "ثبت مشتری انجام نشد. داده‌ها را بررسی کنید و دوباره تلاش کنید." };
  }
}

export async function listCustomers(
  db: D1Database, officeId: string, telegramUserId: number, limit = 20
): Promise<{ ok: true; rows: CustomerSummary[] } | { ok: false; message: string }> {
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canReadCustomerData(member)) return { ok: false, message: "به اطلاعات مشتریان این دفتر دسترسی فعال ندارید." };
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit) || 20));
  const result = await db.prepare(`SELECT id, customer_kind, status, consent_recorded_at, created_at, updated_at
    FROM customers WHERE office_id = ?1 ORDER BY updated_at DESC LIMIT ?2`)
    .bind(officeId, safeLimit).all<CustomerSummary>();
  return { ok: true, rows: result.results };
}

export async function updateCustomerStatus(
  db: D1Database, officeId: string, telegramUserId: number, customerId: string, status: CustomerStatus
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!CUSTOMER_STATUSES.includes(status)) return { ok: false, message: "وضعیت مشتری معتبر نیست." };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!member || !canWriteCustomerData(member)) return { ok: false, message: "برای تغییر وضعیت مشتری دسترسی فعال و مجاز ندارید." };
  const now = new Date().toISOString();
  try {
    const results = await db.batch([
      db.prepare(`UPDATE customers SET status = ?1, updated_at = ?2
        WHERE office_id = ?3 AND id = ?4`).bind(status, now, officeId, customerId),
      db.prepare(`INSERT INTO audit_events
        (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
        SELECT ?1, ?2, ?3, 'customer.status_changed', 'customer', ?4, ?5, ?6
        WHERE EXISTS (SELECT 1 FROM customers WHERE office_id = ?2 AND id = ?4)`)
        .bind(crypto.randomUUID(), officeId, member.user_id, customerId, JSON.stringify({ status }), now)
    ]);
    if (results[0]?.meta.changes !== 1) return { ok: false, message: "مشتری در این دفتر پیدا نشد." };
    if (results[1]?.meta.changes !== 1) return { ok: false, message: "ثبت رویداد تغییر وضعیت انجام نشد." };
    return { ok: true };
  } catch {
    return { ok: false, message: "تغییر وضعیت مشتری انجام نشد؛ هیچ تغییری ثبت نشد." };
  }
}
