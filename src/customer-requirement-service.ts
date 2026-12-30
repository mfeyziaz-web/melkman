import type { OfficeRole } from "./access-policy.js";

export type RequirementDealType = "sale" | "rent" | "mortgage" | "participation" | "pre_sale";
export type RequirementPropertyType = "apartment" | "house" | "land" | "commercial" | "office" | "industrial" | "other";

export interface CustomerRequirementInput {
  dealType: RequirementDealType;
  propertyTypes?: RequirementPropertyType[];
  areas?: string[];
  areaMinSqm?: number | null;
  areaMaxSqm?: number | null;
  budgetMinIrr?: number | null;
  budgetMaxIrr?: number | null;
  bedroomsMin?: number | null;
  moveInDate?: string | null;
  notesCiphertext?: string | null;
}

export interface CustomerRequirementSummary {
  id: string;
  customer_id: string;
  deal_type: RequirementDealType;
  property_types: RequirementPropertyType[];
  areas: string[];
  area_min_sqm: number | null;
  area_max_sqm: number | null;
  budget_min_irr: number | null;
  budget_max_irr: number | null;
  bedrooms_min: number | null;
  move_in_date: string | null;
  created_at: string;
  updated_at: string;
}

interface MembershipRow {
  user_id: string;
  role: OfficeRole;
  status: "invited" | "active" | "suspended";
}

interface RequirementRow extends Omit<CustomerRequirementSummary, "property_types" | "areas"> {
  property_types_json: string;
  areas_json: string;
}

const DEAL_TYPES: RequirementDealType[] = ["sale", "rent", "mortgage", "participation", "pre_sale"];
const PROPERTY_TYPES: RequirementPropertyType[] = ["apartment", "house", "land", "commercial", "office", "industrial", "other"];

function canRead(member: MembershipRow | null): boolean {
  return member !== null && member.status === "active";
}

function canWrite(member: MembershipRow | null): boolean {
  return member !== null && member.status === "active" &&
    (member.role === "owner" || member.role === "admin" || member.role === "agent");
}

function validOptionalNumber(value: number | null | undefined, min: number, max: number): boolean {
  return value === undefined || value === null ||
    (Number.isFinite(value) && value >= min && value <= max);
}

export function validateCustomerRequirement(input: CustomerRequirementInput): string | null {
  if (!DEAL_TYPES.includes(input.dealType)) return "نوع معاملهٔ موردنیاز معتبر نیست.";
  const propertyTypes = input.propertyTypes ?? [];
  if (!Array.isArray(propertyTypes) || propertyTypes.length > PROPERTY_TYPES.length ||
      propertyTypes.some(value => !PROPERTY_TYPES.includes(value)) ||
      new Set(propertyTypes).size !== propertyTypes.length) {
    return "انواع ملک انتخاب‌شده معتبر نیستند.";
  }
  const areas = input.areas ?? [];
  if (!Array.isArray(areas) || areas.length > 30 ||
      areas.some(value => typeof value !== "string" || value.trim().length < 1 || value.trim().length > 100) ||
      new Set(areas.map(value => value.trim().toLocaleLowerCase())).size !== areas.length) {
    return "فهرست محله‌ها معتبر نیست؛ حداکثر ۳۰ محله با نام غیرتکراری وارد کنید.";
  }
  if (!validOptionalNumber(input.areaMinSqm, 1, 1000000) ||
      !validOptionalNumber(input.areaMaxSqm, 1, 1000000) ||
      (input.areaMinSqm != null && input.areaMaxSqm != null && input.areaMinSqm > input.areaMaxSqm)) {
    return "محدودهٔ متراژ معتبر نیست.";
  }
  if (!validOptionalNumber(input.budgetMinIrr, 0, Number.MAX_SAFE_INTEGER) ||
      !validOptionalNumber(input.budgetMaxIrr, 0, Number.MAX_SAFE_INTEGER) ||
      (input.budgetMinIrr != null && !Number.isSafeInteger(input.budgetMinIrr)) ||
      (input.budgetMaxIrr != null && !Number.isSafeInteger(input.budgetMaxIrr)) ||
      (input.budgetMinIrr != null && input.budgetMaxIrr != null && input.budgetMinIrr > input.budgetMaxIrr)) {
    return "محدودهٔ بودجه معتبر نیست؛ مبلغ باید به ریال و عدد صحیح باشد.";
  }
  if (input.bedroomsMin !== undefined && input.bedroomsMin !== null &&
      (!Number.isSafeInteger(input.bedroomsMin) || input.bedroomsMin < 0 || input.bedroomsMin > 30)) {
    return "حداقل تعداد اتاق معتبر نیست.";
  }
  if (input.moveInDate !== undefined && input.moveInDate !== null &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(input.moveInDate) ||
       Number.isNaN(Date.parse(input.moveInDate + "T00:00:00Z")) ||
       new Date(input.moveInDate + "T00:00:00Z").toISOString().slice(0, 10) !== input.moveInDate)) {
    return "تاریخ جابه‌جایی باید به‌شکل YYYY-MM-DD باشد.";
  }
  if (input.notesCiphertext !== undefined && input.notesCiphertext !== null &&
      (input.notesCiphertext.length > 12000 ||
       !/^v[12]\.[A-Za-z0-9_.-]{10,}$/.test(input.notesCiphertext))) {
    return "یادداشت باید با قالب رمزگذاری‌شدهٔ معتبر ارسال شود.";
  }
  return null;
}

async function membershipFor(db: D1Database, officeId: string, telegramUserId: number): Promise<MembershipRow | null> {
  return db.prepare(`SELECT m.user_id, m.role, m.status
    FROM users u JOIN office_memberships m ON m.user_id = u.id
    WHERE u.telegram_user_id = ?1 AND m.office_id = ?2 LIMIT 1`)
    .bind(String(telegramUserId), officeId).first<MembershipRow>();
}

function mapRow(row: RequirementRow): CustomerRequirementSummary {
  let propertyTypes: RequirementPropertyType[] = [];
  let areas: string[] = [];
  try {
    const parsed = JSON.parse(row.property_types_json);
    if (Array.isArray(parsed)) propertyTypes = parsed.filter((v): v is RequirementPropertyType => PROPERTY_TYPES.includes(v));
  } catch { /* malformed legacy JSON is omitted from the response */ }
  try {
    const parsed = JSON.parse(row.areas_json);
    if (Array.isArray(parsed)) areas = parsed.filter((v): v is string => typeof v === "string");
  } catch { /* malformed legacy JSON is omitted from the response */ }
  const { property_types_json: _propertyTypesJson, areas_json: _areasJson, ...summary } = row;
  return { ...summary, property_types: propertyTypes, areas };
}

export async function createCustomerRequirement(
  db: D1Database, officeId: string, telegramUserId: number, customerId: string,
  input: CustomerRequirementInput
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const invalid = validateCustomerRequirement(input);
  if (invalid) return { ok: false, message: invalid };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!member || !canWrite(member)) return { ok: false, message: "برای ثبت نیازمندی در این دفتر دسترسی فعال و مجاز ندارید." };
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const statements = [
    db.prepare(`INSERT INTO customer_requirements
      (id, office_id, customer_id, deal_type, property_types_json, areas_json,
       area_min_sqm, area_max_sqm, budget_min_irr, budget_max_irr,
       bedrooms_min, move_in_date, notes_ciphertext, created_at, updated_at)
      SELECT ?1, ?2, c.id, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14
      FROM customers c WHERE c.office_id = ?2 AND c.id = ?3 AND c.status = 'active'`)
      .bind(id, officeId, customerId, input.dealType, JSON.stringify(input.propertyTypes ?? []),
        JSON.stringify((input.areas ?? []).map(value => value.trim())),
        input.areaMinSqm ?? null, input.areaMaxSqm ?? null, input.budgetMinIrr ?? null,
        input.budgetMaxIrr ?? null, input.bedroomsMin ?? null, input.moveInDate ?? null,
        input.notesCiphertext ?? null, now),
    db.prepare(`INSERT INTO audit_events
      (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
      SELECT ?1, ?2, ?3, 'customer_requirement.created', 'customer_requirement', ?4, ?5, ?6
      WHERE EXISTS (SELECT 1 FROM customer_requirements r JOIN customers c ON c.office_id = r.office_id AND c.id = r.customer_id WHERE r.office_id = ?2 AND r.id = ?4 AND c.status = 'active')`)
      .bind(crypto.randomUUID(), officeId, member.user_id, id,
        JSON.stringify({ deal_type: input.dealType }), now)
  ];
  try {
    const results = await db.batch(statements);
    if (results.some(result => result.meta.changes !== 1)) {
      return { ok: false, message: "مشتری فعال در این دفتر پیدا نشد یا ثبت نیازمندی کامل نشد." };
    }
    return { ok: true, id };
  } catch {
    return { ok: false, message: "ثبت نیازمندی انجام نشد؛ اطلاعات مشتری و محدوده‌ها را بررسی کنید." };
  }
}

export async function updateCustomerRequirement(
  db: D1Database, officeId: string, telegramUserId: number, requirementId: string,
  input: CustomerRequirementInput
): Promise<{ ok: true } | { ok: false; message: string }> {
  const invalid = validateCustomerRequirement(input);
  if (invalid) return { ok: false, message: invalid };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!member || !canWrite(member)) return { ok: false, message: "برای ویرایش نیازمندی در این دفتر دسترسی فعال و مجاز ندارید." };
  const now = new Date().toISOString();
  try {
    const results = await db.batch([
      db.prepare(`UPDATE customer_requirements SET deal_type = ?1, property_types_json = ?2, areas_json = ?3,
        area_min_sqm = ?4, area_max_sqm = ?5, budget_min_irr = ?6, budget_max_irr = ?7,
        bedrooms_min = ?8, move_in_date = ?9, notes_ciphertext = ?10, updated_at = ?11
        WHERE office_id = ?12 AND id = ?13 AND EXISTS (
          SELECT 1 FROM customers c WHERE c.office_id = ?12
            AND c.id = customer_requirements.customer_id AND c.status = 'active'
        )`)
        .bind(input.dealType, JSON.stringify(input.propertyTypes ?? []),
          JSON.stringify((input.areas ?? []).map(value => value.trim())),
          input.areaMinSqm ?? null, input.areaMaxSqm ?? null, input.budgetMinIrr ?? null,
          input.budgetMaxIrr ?? null, input.bedroomsMin ?? null, input.moveInDate ?? null,
          input.notesCiphertext ?? null, now, officeId, requirementId),
      db.prepare(`INSERT INTO audit_events
        (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
        SELECT ?1, ?2, ?3, 'customer_requirement.updated', 'customer_requirement', ?4, ?5, ?6
        WHERE EXISTS (
          SELECT 1 FROM customer_requirements r
          JOIN customers c ON c.office_id = r.office_id AND c.id = r.customer_id
          WHERE r.office_id = ?2 AND r.id = ?4 AND c.status = 'active'
        )`)
        .bind(crypto.randomUUID(), officeId, member.user_id, requirementId,
          JSON.stringify({ deal_type: input.dealType }), now)
    ]);
    if (results.some(result => result.meta.changes !== 1)) {
      return { ok: false, message: "نیازمندی یا مشتری فعال در این دفتر پیدا نشد؛ تغییری ثبت نشد." };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: "ویرایش نیازمندی انجام نشد؛ اطلاعات و محدوده‌ها را بررسی کنید." };
  }
}

export async function listCustomerRequirements(
  db: D1Database, officeId: string, telegramUserId: number, customerId: string
): Promise<{ ok: true; rows: CustomerRequirementSummary[] } | { ok: false; message: string }> {
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!canRead(member)) return { ok: false, message: "به نیازمندی‌های این دفتر دسترسی فعال ندارید." };
  const result = await db.prepare(`SELECT r.id, r.customer_id, r.deal_type, r.property_types_json, r.areas_json,
      r.area_min_sqm, r.area_max_sqm, r.budget_min_irr, r.budget_max_irr,
      r.bedrooms_min, r.move_in_date, r.created_at, r.updated_at
    FROM customer_requirements r
    JOIN customers c ON c.office_id = r.office_id AND c.id = r.customer_id
    WHERE r.office_id = ?1 AND r.customer_id = ?2 AND c.status = 'active'
    ORDER BY r.updated_at DESC LIMIT 50`)
    .bind(officeId, customerId).all<RequirementRow>();
  return { ok: true, rows: result.results.map(mapRow) };
}
