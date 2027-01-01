import type { OfficeRole } from "./access-policy.js";

export type DealType = "sale" | "rent" | "mortgage" | "participation" | "pre_sale";
export type PropertyType = "apartment" | "house" | "land" | "commercial" | "office" | "industrial" | "other";
export type PropertyStatus = "draft" | "active" | "reserved" | "sold" | "rented" | "archived";
export interface PropertyInput {
  propertyCode: string;
  dealType: DealType;
  propertyType: PropertyType;
  areaSqm?: number | null;
  bedrooms?: number | null;
  priceTotalIrr?: number | null;
  mortgageIrr?: number | null;
  rentMonthlyIrr?: number | null;
  neighborhood?: string | null;
  description?: string | null;
}
export type PropertyUpdateInput = Partial<PropertyInput>;
export interface PropertyFilters {
  dealType?: DealType;
  propertyType?: PropertyType;
  status?: PropertyStatus;
  neighborhood?: string;
  areaMinSqm?: number;
  areaMaxSqm?: number;
  limit?: number;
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
  if (input.bedrooms !== undefined && input.bedrooms !== null && (!Number.isInteger(input.bedrooms) || input.bedrooms < 0 || input.bedrooms > 30)) return "تعداد اتاق باید عدد صحیح بین صفر تا ۳۰ باشد.";
  for (const amount of [input.priceTotalIrr, input.mortgageIrr, input.rentMonthlyIrr]) if (amount !== undefined && amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) return "مبلغ باید عدد صحیح و نامنفی باشد.";
  if (input.neighborhood !== undefined && input.neighborhood !== null && input.neighborhood.trim().length > 100) return "نام محله حداکثر ۱۰۰ نویسه است.";
  if (input.description !== undefined && input.description !== null && input.description.length > 3000) return "توضیحات حداکثر ۳۰۰۰ نویسه است.";
  return null;
}

export function validatePropertyUpdate(input: PropertyUpdateInput): string | null {
  if (!Object.keys(input).some(key => input[key as keyof PropertyInput] !== undefined)) return "حداقل یک فیلد برای ویرایش وارد کنید.";
  if (input.propertyCode !== undefined &&
      !/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,39}$/u.test(input.propertyCode.trim())) {
    return "کد ملک باید ۱ تا ۴۰ نویسه و بدون فاصله باشد.";
  }
  if (input.dealType !== undefined && !DEAL_TYPES.includes(input.dealType)) return "نوع معامله معتبر نیست.";
  if (input.propertyType !== undefined && !PROPERTY_TYPES.includes(input.propertyType)) return "نوع ملک معتبر نیست.";
  if (input.areaSqm !== undefined && input.areaSqm !== null &&
      (!Number.isFinite(input.areaSqm) || input.areaSqm <= 0 || input.areaSqm > 1000000)) return "متراژ باید عددی مثبت و معتبر باشد.";
  if (input.bedrooms !== undefined && input.bedrooms !== null && (!Number.isInteger(input.bedrooms) || input.bedrooms < 0 || input.bedrooms > 30)) return "تعداد اتاق باید عدد صحیح بین صفر تا ۳۰ باشد.";
  for (const amount of [input.priceTotalIrr, input.mortgageIrr, input.rentMonthlyIrr]) if (amount !== undefined && amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) return "مبلغ باید عدد صحیح و نامنفی باشد.";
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
  if (!member || !canWriteOfficeProperty(member)) return { ok: false, message: "برای ثبت ملک در این دفتر دسترسی فعال و مجاز ندارید." };
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    const results = await db.batch([
      db.prepare(`INSERT INTO properties
        (id, office_id, property_code, deal_type, property_type, status, area_sqm, bedrooms, price_total_irr, mortgage_irr, rent_monthly_irr, neighborhood, description, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, 'draft', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)`)
        .bind(id, officeId, input.propertyCode.trim(), input.dealType, input.propertyType,
          input.areaSqm ?? null, input.bedrooms ?? null, input.priceTotalIrr ?? null, input.mortgageIrr ?? null,
          input.rentMonthlyIrr ?? null, input.neighborhood?.trim() || null, input.description?.trim() || null, now),
      db.prepare(`INSERT INTO audit_events
        (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
        SELECT ?1, ?2, ?3, 'property.created', 'property', ?4, ?5, ?6
        WHERE EXISTS (SELECT 1 FROM properties WHERE office_id = ?2 AND id = ?4)`)
        .bind(crypto.randomUUID(), officeId, member.user_id, id,
          JSON.stringify({ property_code: input.propertyCode.trim() }), now)
    ]);
    if (results.some(result => result.meta.changes !== 1)) {
      return { ok: false, message: "ثبت ملک و رویداد حسابرسی به‌صورت کامل انجام نشد." };
    }
    return { ok: true, id };
  } catch {
    return { ok: false, message: "ثبت ملک انجام نشد؛ کد ملک ممکن است در این دفتر تکراری باشد." };
  }
}

export function buildPropertySearchStatement(officeId: string, filters: PropertyFilters = {}): { sql: string; values: unknown[] } {
  const clauses = ["office_id = ?1"];
  const values: unknown[] = [officeId];
  const add = (clause: string, value: unknown) => {
    values.push(value);
    clauses.push(clause.replace("?", `?${values.length}`));
  };
  if (filters.dealType !== undefined) add("deal_type = ?", filters.dealType);
  if (filters.propertyType !== undefined) add("property_type = ?", filters.propertyType);
  if (filters.status !== undefined) add("status = ?", filters.status);
  if (filters.neighborhood?.trim()) add("instr(lower(coalesce(neighborhood, '')), lower(?)) > 0", filters.neighborhood.trim());
  if (filters.areaMinSqm !== undefined) add("area_sqm >= ?", filters.areaMinSqm);
  if (filters.areaMaxSqm !== undefined) add("area_sqm <= ?", filters.areaMaxSqm);
  values.push(Math.min(50, Math.max(1, Math.trunc(filters.limit ?? 20) || 20)));
  return {
    sql: `SELECT id, property_code, deal_type, property_type, status, area_sqm, neighborhood, updated_at
      FROM properties WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT ?${values.length}`,
    values
  };
}

export async function searchProperties(
  db: D1Database, officeId: string, telegramUserId: number, filters: PropertyFilters = {}
): Promise<{ ok: true; rows: PropertySummary[] } | { ok: false; message: string }> {
  if (filters.dealType !== undefined && !DEAL_TYPES.includes(filters.dealType)) return { ok: false, message: "فیلتر نوع معامله معتبر نیست." };
  if (filters.propertyType !== undefined && !PROPERTY_TYPES.includes(filters.propertyType)) return { ok: false, message: "فیلتر نوع ملک معتبر نیست." };
  if (filters.status !== undefined && !PROPERTY_STATUSES.includes(filters.status)) return { ok: false, message: "فیلتر وضعیت معتبر نیست." };
  if (filters.neighborhood !== undefined && filters.neighborhood.trim().length > 100) return { ok: false, message: "فیلتر محله حداکثر ۱۰۰ نویسه است." };
  if (filters.areaMinSqm !== undefined && (!Number.isFinite(filters.areaMinSqm) || filters.areaMinSqm <= 0)) return { ok: false, message: "حداقل متراژ معتبر نیست." };
  if (filters.areaMaxSqm !== undefined && (!Number.isFinite(filters.areaMaxSqm) || filters.areaMaxSqm <= 0)) return { ok: false, message: "حداکثر متراژ معتبر نیست." };
  if (filters.areaMinSqm !== undefined && filters.areaMaxSqm !== undefined && filters.areaMinSqm > filters.areaMaxSqm) return { ok: false, message: "حداقل متراژ نمی‌تواند از حداکثر بیشتر باشد." };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!member || !canReadOfficeMember(member)) return { ok: false, message: "به اطلاعات این دفتر دسترسی فعال ندارید." };
  const query = buildPropertySearchStatement(officeId, filters);
  const result = await db.prepare(query.sql).bind(...query.values).all<PropertySummary>();
  return { ok: true, rows: result.results };
}

export async function listProperties(
  db: D1Database, officeId: string, telegramUserId: number, limit = 20
): Promise<{ ok: true; rows: PropertySummary[] } | { ok: false; message: string }> {
  return searchProperties(db, officeId, telegramUserId, { limit });
}


interface ListingDraftRow {
  property_code: string; deal_type: DealType; property_type: PropertyType; status: PropertyStatus;
  district: string | null; neighborhood: string | null; area_sqm: number | null;
  building_age_years: number | null; floor_number: number | null; total_floors: number | null;
  bedrooms: number | null; price_total_irr: number | null; mortgage_irr: number | null;
  rent_monthly_irr: number | null; features_json: string; description: string | null;
}
const DEAL_LABELS: Record<DealType, string> = {
  sale: "فروش", rent: "رهن و اجاره", mortgage: "رهن کامل",
  participation: "مشارکت", pre_sale: "پیش‌فروش"
};
const PROPERTY_LABELS: Record<PropertyType, string> = {
  apartment: "آپارتمان", house: "خانه", land: "زمین", commercial: "ملک تجاری",
  office: "دفتر اداری", industrial: "ملک صنعتی", other: "ملک"
};

export function buildListingDraft(row: ListingDraftRow): string {
  const lines = [`${PROPERTY_LABELS[row.property_type]} برای ${DEAL_LABELS[row.deal_type]}`];
  const location = [row.district, row.neighborhood].filter(Boolean).join("، ");
  if (location) lines.push(`موقعیت: ${location}`);
  if (row.area_sqm !== null) lines.push(`متراژ: ${row.area_sqm} مترمربع`);
  if (row.bedrooms !== null) lines.push(`تعداد اتاق: ${row.bedrooms}`);
  if (row.building_age_years !== null) lines.push(`سن بنا: ${row.building_age_years} سال`);
  if (row.floor_number !== null) lines.push(`طبقه: ${row.floor_number}${row.total_floors !== null ? ` از ${row.total_floors}` : ""}`);
  if (row.deal_type === "rent") {
    if (row.mortgage_irr !== null) lines.push(`رهن: ${row.mortgage_irr.toLocaleString("fa-IR")} ریال`);
    if (row.rent_monthly_irr !== null) lines.push(`اجاره ماهانه: ${row.rent_monthly_irr.toLocaleString("fa-IR")} ریال`);
  } else if (row.price_total_irr !== null) {
    lines.push(`قیمت: ${row.price_total_irr.toLocaleString("fa-IR")} ریال`);
  } else if (row.deal_type === "mortgage" && row.mortgage_irr !== null) {
    lines.push(`مبلغ رهن: ${row.mortgage_irr.toLocaleString("fa-IR")} ریال`);
  }
  let features: unknown = [];
  try { features = JSON.parse(row.features_json); } catch { features = []; }
  if (Array.isArray(features)) {
    const safeFeatures = features.filter((value): value is string =>
      typeof value === "string" && value.trim().length > 0 && value.length <= 80).slice(0, 20);
    if (safeFeatures.length) lines.push(`امکانات: ${safeFeatures.join("، ")}`);
  }
  if (row.description?.trim()) lines.push(row.description.trim());
  lines.push("پیش‌نویس؛ پیش از انتشار، اطلاعات و مجوز انتشار را بررسی کنید.");
  return lines.join("\n");
}

export async function generateListingDraft(
  db: D1Database, officeId: string, telegramUserId: number, propertyId: string
): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!member || !canReadOfficeMember(member)) return { ok: false, message: "به اطلاعات این دفتر دسترسی فعال ندارید." };
  const row = await db.prepare(`SELECT property_code, deal_type, property_type, status, district, neighborhood,
      area_sqm, building_age_years, floor_number, total_floors, bedrooms, price_total_irr,
      mortgage_irr, rent_monthly_irr, features_json, description
    FROM properties WHERE office_id = ?1 AND id = ?2 LIMIT 1`)
    .bind(officeId, propertyId).first<ListingDraftRow>();
  if (!row) return { ok: false, message: "ملک در این دفتر پیدا نشد." };
  if (row.status !== "draft" && row.status !== "active") {
    return { ok: false, message: "برای ملک رزروشده، فروخته‌شده، اجاره‌رفته یا بایگانی‌شده پیش‌نویس آگهی ساخته نمی‌شود." };
  }
  return { ok: true, text: buildListingDraft(row) };
}

export async function updateProperty(
  db: D1Database, officeId: string, telegramUserId: number, propertyId: string, input: PropertyUpdateInput
): Promise<{ ok: true } | { ok: false; message: string }> {
  const invalid = validatePropertyUpdate(input);
  if (invalid) return { ok: false, message: invalid };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!member || !canWriteOfficeProperty(member)) return { ok: false, message: "برای ویرایش ملک دسترسی فعال و مجاز ندارید." };
  const columns: Record<keyof PropertyInput, string> = {
    propertyCode: "property_code", dealType: "deal_type", propertyType: "property_type",
    areaSqm: "area_sqm", bedrooms: "bedrooms", priceTotalIrr: "price_total_irr",
    mortgageIrr: "mortgage_irr", rentMonthlyIrr: "rent_monthly_irr",
    neighborhood: "neighborhood", description: "description"
  };
  const values: unknown[] = [];
  const assignments: string[] = [];
  let dealTypeExpression = "deal_type";
  const moneyKeys = new Set<keyof PropertyInput>(["priceTotalIrr", "mortgageIrr", "rentMonthlyIrr"]);
  for (const key of (Object.keys(input) as (keyof PropertyInput)[]).filter(key => input[key] !== undefined && !moneyKeys.has(key))) {
    const value = input[key];
    values.push(typeof value === "string" ? (value.trim() || (key === "neighborhood" || key === "description" ? null : "")) : value);
    const placeholder = `?${values.length}`;
    assignments.push(`${columns[key]} = ${placeholder}`);
    if (key === "dealType") dealTypeExpression = placeholder;
  }
  const candidate = (key: "priceTotalIrr" | "mortgageIrr" | "rentMonthlyIrr", column: string) => {
    if (input[key] === undefined) {
      // Preserve only fields that are valid for both the stored and target
      // deal types; this prevents stale values crossing incompatible types.
      const compatible = key === "priceTotalIrr"
        ? `deal_type IN ('sale', 'pre_sale', 'participation') AND ${dealTypeExpression} IN ('sale', 'pre_sale', 'participation')`
        : key === "mortgageIrr"
          ? `deal_type IN ('rent', 'mortgage') AND ${dealTypeExpression} IN ('rent', 'mortgage')`
          : `deal_type = 'rent' AND ${dealTypeExpression} = 'rent'`;
      return `CASE WHEN ${compatible} THEN ${column} ELSE NULL END`;
    }
    values.push(input[key]);
    return `?${values.length}`;
  };
  const price = candidate("priceTotalIrr", "price_total_irr");
  const mortgage = candidate("mortgageIrr", "mortgage_irr");
  const rent = candidate("rentMonthlyIrr", "rent_monthly_irr");
  assignments.push(
    `price_total_irr = CASE WHEN ${dealTypeExpression} IN ('sale', 'pre_sale', 'participation') THEN ${price} ELSE NULL END`,
    `mortgage_irr = CASE WHEN ${dealTypeExpression} IN ('rent', 'mortgage') THEN ${mortgage} ELSE NULL END`,
    `rent_monthly_irr = CASE WHEN ${dealTypeExpression} = 'rent' THEN ${rent} ELSE NULL END`
  );
  const now = new Date().toISOString();
  values.push(now, officeId, propertyId);
  const updateStatement = db.prepare(`UPDATE properties SET ${assignments.join(", ")}, updated_at = ?${values.length - 2}
    WHERE office_id = ?${values.length - 1} AND id = ?${values.length}`).bind(...values);
  try {
    const results = await db.batch([
      updateStatement,
      db.prepare(`INSERT INTO audit_events
        (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
        SELECT ?1, ?2, ?3, 'property.updated', 'property', ?4, ?5, ?6
        WHERE EXISTS (SELECT 1 FROM properties WHERE office_id = ?2 AND id = ?4)`)
        .bind(crypto.randomUUID(), officeId, member.user_id, propertyId, JSON.stringify({ changed_fields: Object.keys(input).sort() }), now)
    ]);
    if (results.some(result => result.meta.changes !== 1)) return { ok: false, message: "ملک در این دفتر پیدا نشد یا ویرایش کامل نشد." };
    return { ok: true };
  } catch {
    return { ok: false, message: "ویرایش ملک انجام نشد؛ مقادیر و کد ملک را بررسی کنید." };
  }
}

export async function updatePropertyStatus(
  db: D1Database, officeId: string, telegramUserId: number, propertyId: string, status: PropertyStatus
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!PROPERTY_STATUSES.includes(status)) return { ok: false, message: "وضعیت ملک معتبر نیست." };
  const member = await membershipFor(db, officeId, telegramUserId);
  if (!member || !canWriteOfficeProperty(member)) return { ok: false, message: "برای تغییر ملک دسترسی فعال و مجاز ندارید." };
  const now = new Date().toISOString();
  try {
    const results = await db.batch([
      db.prepare(`UPDATE properties SET status = ?1, updated_at = ?2
        WHERE office_id = ?3 AND id = ?4`).bind(status, now, officeId, propertyId),
      db.prepare(`INSERT INTO audit_events
        (id, office_id, actor_user_id, event_type, entity_type, entity_id, metadata_json, created_at)
        SELECT ?1, ?2, ?3, 'property.status_changed', 'property', ?4, ?5, ?6
        WHERE EXISTS (SELECT 1 FROM properties WHERE office_id = ?2 AND id = ?4)`)
        .bind(crypto.randomUUID(), officeId, member.user_id, propertyId, JSON.stringify({ status }), now)
    ]);
    if (results.some(result => result.meta.changes !== 1)) return { ok: false, message: "ملک در این دفتر پیدا نشد یا تغییر وضعیت کامل نشد." };
    return { ok: true };
  } catch {
    return { ok: false, message: "تغییر وضعیت ملک انجام نشد." };
  }
}
