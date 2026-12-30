import type { CustomerRequirementInput } from "./customer-requirement-service.js";

export type EditRequirementParseResult =
  | { ok: true; officeId: string; requirementId: string; input: CustomerRequirementInput }
  | { ok: false; message: string };

export function parseEditRequirementArguments(argument: string): EditRequirementParseResult {
  const trimmed = argument.trim();
  const match = trimmed.match(/^([0-9a-f-]{36})\\s+([0-9a-f-]{36})(?:\\s+([\\s\\S]*))?$/i);
  const officeId = match?.[1] ?? "";
  const requirementId = match?.[2] ?? "";
  if (!match || !/^[0-9a-f-]{36}$/i.test(officeId) || !/^[0-9a-f-]{36}$/i.test(requirementId)) {
    return { ok: false, message: "نمونه: /editrequirement شناسه‌دفتر شناسه‌نیازمندی deal=rent;areas=ونک|جردن;budget_max=300000000" };
  }

  const values: Record<string, string> = {};
  const raw = match[3] ?? "";
  for (const entry of raw.trim() ? raw.split(";") : []) {
    const separator = entry.indexOf("=");
    if (separator <= 0) return { ok: false, message: "فیلدها باید به شکل key=value و با ; جدا شوند." };
    const key = entry.slice(0, separator).trim().toLowerCase();
    if (!/^[a-z_]+$/.test(key) || Object.hasOwn(values, key)) {
      return { ok: false, message: "نام فیلد نامعتبر یا تکراری است." };
    }
    values[key] = entry.slice(separator + 1).trim();
  }

  const allowed = new Set(["deal", "types", "areas", "area_min", "area_max", "budget_min", "budget_max", "bedrooms", "move_in"]);
  if (Object.keys(values).some(key => !allowed.has(key))) return { ok: false, message: "یکی از فیلدهای نیازمندی ناشناخته است." };
  if (!values.deal || !["sale", "rent", "mortgage", "participation", "pre_sale"].includes(values.deal)) {
    return { ok: false, message: "نوع معامله معتبر و الزامی است." };
  }

  const numberFields = ["area_min", "area_max", "budget_min", "budget_max", "bedrooms"];
  for (const key of numberFields) {
    const value = values[key];
    if (value !== undefined && value !== "" && !Number.isFinite(Number(value))) {
      return { ok: false, message: "مقادیر متراژ، بودجه و اتاق باید عدد معتبر باشند." };
    }
  }
  const optionalNumber = (value: string | undefined) => value === undefined || value === "" ? null : Number(value);
  return {
    ok: true,
    officeId,
    requirementId,
    input: {
      dealType: values.deal as CustomerRequirementInput["dealType"],
      propertyTypes: values.types ? values.types.split(",").map(value => value.trim()) as CustomerRequirementInput["propertyTypes"] : [],
      areas: values.areas ? values.areas.split("|").map(value => value.trim()) : [],
      areaMinSqm: optionalNumber(values.area_min),
      areaMaxSqm: optionalNumber(values.area_max),
      budgetMinIrr: optionalNumber(values.budget_min),
      budgetMaxIrr: optionalNumber(values.budget_max),
      bedroomsMin: optionalNumber(values.bedrooms),
      moveInDate: values.move_in || null
    }
  };
}
