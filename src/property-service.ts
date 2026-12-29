import type { OfficeRole } from "./access-policy.js";

export type DealType = "sale" | "rent" | "mortgage" | "participation" | "pre_sale";
export type PropertyType = "apartment" | "house" | "land" | "commercial" | "office" | "industrial" | "other";
export type PropertyStatus = "draft" | "active" | "reserved" | "sold" | "rented" | "archived";
export interface PropertyInput {
  propertyCode: string;
  dealType: DealType;
  propertyType: PropertyType;
  areaSqm?: number | null;
  neighborhood?: string | null;
  description?: string | null;
}
export interface PropertySummary {
  id: string;
  property_code: string;
  deal_type: DealType;
  property_type: PropertyType;
  status: PropertyStatus;
  area_sqm: number | null;
  neighborhood: string | null;
  updated_at: string;
}
interface MembershipRow { user_id: string; role: OfficeRole; status: "invited" | "active" | "suspended"; }
const DEAL_TYPES: DealType[] = ["sale", "rent", "mortgage", "participation", "pre_sale"];
const PROPERTY_TYPES: PropertyType[] = ["apartment", "house", "land", "commercial", "office", "industrial", "other"];
const PROPERTY_STATUSES: PropertyStatus[] = ["draft", "active", "reserved", "sold", "rented", "archived"];

function canReadOfficeMember(member: MembershipRow | null): boolean {
  return member !== null && member.status === "active";
}
function canWriteOfficeProperty(member: MembershipRow | null): boolean {
  return member !== null && member.status === "active" &&
    (member.role === "owner" || member.role === "admin" || member.role === "agent");
}

export function validatePropertyInput(input: PropertyInput): string | null {
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,39}$/u.test(input.propertyCode.trim())) return "کد ملک باید ۱ تا ۴۰ نویسه و بدون فاصله باشد.";
  if (!DEAL_TYPES.includes(input.dealType)) return "نوع معامله معتبر نیست.";
  if (!PROPERTY_TYPES.includes(input.propertyType)) return "نوع ملک معتبر نیست.";
  if (input.areaSqm !== undefined && input.areaSqm !== null && (!Number.isFinite(input.areaSqm) || input.areaSqm <= 0 || input.areaSqm > 1000000)) return "متراژ باید عددی مثبت و معتبر باشد.";
  if (input.neighborhood !== undefined && input.neighborhood !== null && input.neighborhood.trim().length > 100) return "نام محله حداکثر ۱۰۰ نویسه است.";
  if (input.description !== undefined && input.description !== null && input.description.length > 3000) return "توضیحات حداکثر ۳۰۰۰ نویسه است.";
  return null;
}

async function membershipFor(db: D1Database, officeId: string, telegramUserId: number): Promise<MembershipRow | null> {
  return db.prepare(`SELECT m.user_id, m.role, m.status
    FROM users u JOIN office_memberships m ON m.user_id = u.id
    WHERE u.telegram_user_id = ?1 AND m.office_id = ?2 LIMIT 1`)
    .bind(String(telegramUserId), officeId).first<MembershipRow>();
}

export async function createProperty(
  db: D1Database, officeId: string, telegramUserId: number, input: PropertyInput
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const invalid = validatePropertyInput(input);
  if (invalid) return { ok: false, message: invalid };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canWriteOfficeProperty(member)) return { ok: false, message: "برای ثبت ملک در این دفتر دسترسی فعال و مجاز ندارید." };
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await db.prepare(`INSERT INTO properties
      (id, office_id, property_code, deal_type, property_type, status, area_sqm, neighborhood, description, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, 'draft', ?6, ?7, ?8, ?9, ?9)`)
      .bind(id, officeId, input.propertyCode.trim(), input.dealType, input.propertyType,
        input.areaSqm ?? null, input.neighborhood?.trim() || null, input.description?.trim() || null, now).run();
    await db.prepare(`INSERT INTO audit_events
      (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
      VALUES (?1, ?2, ?3, 'property.created', 'property', ?4, ?5, ?6)`)
      .bind(crypto.randomUUID(), officeId, member!.user_id, id,
        JSON.stringify({ property_code: input.propertyCode.trim() }), now).run();
    return { ok: true, id };
  } catch {
    return { ok: false, message: "ثبت ملک انجام نشد؛ کد ملک ممکن است در این دفتر تکراری باشد." };
  }
}

export async function listProperties(
  db: D1Database, officeId: string, telegramUserId: number, limit = 20
): Promise<{ ok: true; rows: PropertySummary[] } | { ok: false; message: string }> {
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canReadOfficeMember(member)) return { ok: false, message: "به اطلاعات این دفتر دسترسی فعال ندارید." };
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit) || 20));
  const result = await db.prepare(`SELECT id, property_code, deal_type, property_type, status, area_sqm, neighborhood, updated_at
    FROM properties WHERE office_id = ?1 ORDER BY updated_at DESC LIMIT ?2`)
    .bind(officeId, safeLimit).all<PropertySummary>();
  return { ok: true, rows: result.results };
}

export async function updatePropertyStatus(
  db: D1Database, officeId: string, telegramUserId: number, propertyId: string, status: PropertyStatus
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!PROPERTY_STATUSES.includes(status)) return { ok: false, message: "وضعیت ملک معتبر نیست." };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canWriteOfficeProperty(member)) return { ok: false, message: "برای تغییر ملک دسترسی فعال و مجاز ندارید." };
  const now = new Date().toISOString();
  const result = await db.prepare(`UPDATE properties SET status = ?1, updated_at = ?2
    WHERE office_id = ?3 AND id = ?4`).bind(status, now, officeId, propertyId).run();
  if (!result.meta.changes) return { ok: false, message: "ملک در این دفتر پیدا نشد." };
  await db.prepare(`INSERT INTO audit_events
    (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
    VALUES (?1, ?2, ?3, 'property.status_changed', 'property', ?4, ?5, ?6)`)
    .bind(crypto.randomUUID(), officeId, member!.user_id, propertyId, JSON.stringify({ status }), now).run();
  return { ok: true };
}
