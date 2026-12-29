import type { OfficeRole } from "./access-policy.js";
import type { RequirementDealType, RequirementPropertyType } from "./customer-requirement-service.js";

interface MembershipRow { role: OfficeRole; status: "invited" | "active" | "suspended"; }
interface RequirementRow {
  id: string; deal_type: RequirementDealType; property_types_json: string; areas_json: string;
  area_min_sqm: number | null; area_max_sqm: number | null;
  budget_min_irr: number | null; budget_max_irr: number | null; bedrooms_min: number | null;
}
interface PropertyRow {
  id: string; property_code: string; deal_type: RequirementDealType; property_type: RequirementPropertyType;
  area_sqm: number | null; neighborhood: string | null; bedrooms: number | null;
  price_total_irr: number | null; mortgage_irr: number | null; rent_monthly_irr: number | null;
}
export interface PropertyMatch {
  propertyId: string; propertyCode: string; score: number;
  matched: string[]; unmatched: string[];
}

function readStringArray(raw: string, allowed?: readonly string[]): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string =>
      typeof item === "string" && item.trim().length > 0 &&
      (!allowed || allowed.includes(item))
    ).map(item => item.trim());
  } catch { return []; }
}

function normalized(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

export function scorePropertyMatch(requirement: RequirementRow, property: PropertyRow): PropertyMatch {
  const matched: string[] = [];
  const unmatched: string[] = [];
  let earned = 0;
  let possible = 0;
  const assess = (label: string, weight: number, passes: boolean) => {
    possible += weight;
    if (passes) { earned += weight; matched.push(label); }
    else unmatched.push(label);
  };

  assess("نوع معامله", 30, property.deal_type === requirement.deal_type);

  const types = readStringArray(requirement.property_types_json);
  if (types.length) assess("نوع ملک", 15, types.includes(property.property_type));

  if (requirement.area_min_sqm !== null || requirement.area_max_sqm !== null) {
    const area = property.area_sqm;
    assess("متراژ", 20, area !== null &&
      (requirement.area_min_sqm === null || area >= requirement.area_min_sqm) &&
      (requirement.area_max_sqm === null || area <= requirement.area_max_sqm));
  }

  if (requirement.budget_min_irr !== null || requirement.budget_max_irr !== null) {
    const price = requirement.deal_type === "rent" ? property.rent_monthly_irr
      : requirement.deal_type === "mortgage" ? property.mortgage_irr : property.price_total_irr;
    assess(requirement.deal_type === "rent" ? "اجاره ماهانه" :
      requirement.deal_type === "mortgage" ? "رهن" : "قیمت کل",
      20, price !== null &&
      (requirement.budget_min_irr === null || price >= requirement.budget_min_irr) &&
      (requirement.budget_max_irr === null || price <= requirement.budget_max_irr));
  }

  const areas = readStringArray(requirement.areas_json);
  if (areas.length) assess("محله", 10, property.neighborhood !== null &&
    areas.some(area => normalized(area) === normalized(property.neighborhood!)));

  if (requirement.bedrooms_min !== null) assess("تعداد اتاق", 5,
    property.bedrooms !== null && property.bedrooms >= requirement.bedrooms_min);

  return {
    propertyId: property.id, propertyCode: property.property_code,
    score: possible ? Math.round(earned / possible * 100) : 0,
    matched, unmatched
  };
}

export async function matchPropertiesToRequirement(
  db: D1Database, officeId: string, telegramUserId: number, requirementId: string, limit = 20
): Promise<{ ok: true; rows: PropertyMatch[] } | { ok: false; message: string }> {
  const member = await db.prepare(`SELECT m.role, m.status FROM users u
    JOIN office_memberships m ON m.user_id = u.id
    WHERE u.telegram_user_id = ?1 AND m.office_id = ?2 LIMIT 1`)
    .bind(String(telegramUserId), officeId).first<MembershipRow>();
  if (!member || member.status !== "active") {
    return { ok: false, message: "برای مشاهدهٔ تطبیق‌ها به عضویت فعال این دفتر نیاز دارید." };
  }
  const requirement = await db.prepare(`SELECT r.id, r.deal_type, r.property_types_json, r.areas_json,
      r.area_min_sqm, r.area_max_sqm, r.budget_min_irr, r.budget_max_irr, r.bedrooms_min
    FROM customer_requirements r JOIN customers c
      ON c.office_id = r.office_id AND c.id = r.customer_id
    WHERE r.office_id = ?1 AND r.id = ?2 AND c.status = 'active' LIMIT 1`)
    .bind(officeId, requirementId).first<RequirementRow>();
  if (!requirement) return { ok: false, message: "نیازمندی فعال در این دفتر پیدا نشد." };

  const result = await db.prepare(`SELECT id, property_code, deal_type, property_type, area_sqm,
      neighborhood, bedrooms, price_total_irr, mortgage_irr, rent_monthly_irr
    FROM properties WHERE office_id = ?1 AND status = 'active' AND deal_type = ?2
    ORDER BY updated_at DESC LIMIT 200`)
    .bind(officeId, requirement.deal_type).all<PropertyRow>();
  const boundedLimit = Math.min(50, Math.max(1, Math.trunc(limit) || 20));
  const rows = result.results.map(property => scorePropertyMatch(requirement, property))
    .sort((a, b) => b.score - a.score || a.propertyCode.localeCompare(b.propertyCode))
    .slice(0, boundedLimit);
  return { ok: true, rows };
}
