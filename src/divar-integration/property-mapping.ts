import type { PropertyInput } from "../property-service.ts";
import { validateDivarSubmitSchema, type DivarSubmitSchema, type DivarSchemaIssue } from "./submit-schema.ts";

export type DivarPropertyFieldTarget = Exclude<keyof PropertyInput, "propertyCode">;
export interface DivarPropertyFieldMapping {
  target: DivarPropertyFieldTarget;
  /** Monetary fields are accepted only when the source schema is explicitly known to use IRR. */
  unit?: "irr";
}
export type DivarPropertyFieldMap = Record<string, DivarPropertyFieldMapping>;

export type DivarPropertyMappingResult =
  | { ok: true; value: Partial<Omit<PropertyInput, "propertyCode">> }
  | { ok: false; issues: DivarSchemaIssue[] };

/**
 * Maps validated category values only through an explicit, reviewed field map.
 * It never guesses category slugs, field names, deal/property types, or currency units.
 */
export function mapDivarValuesToPropertyDraft(
  schema: DivarSubmitSchema,
  values: unknown,
  fieldMap: DivarPropertyFieldMap
): DivarPropertyMappingResult {
  const validationIssues = validateDivarSubmitSchema(schema, values);
  if (validationIssues.length) return { ok: false, issues: validationIssues };
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    return { ok: false, issues: [{ path: "$", code: "unsupported_schema", message: "مقادیر دسته‌بندی معتبر نیستند." }] };
  }

  const monetaryTargets = new Set<DivarPropertyFieldTarget>(["priceTotalIrr", "mortgageIrr", "rentMonthlyIrr"]);
  const numericTargets = new Set<DivarPropertyFieldTarget>(["areaSqm", "bedrooms", "priceTotalIrr", "mortgageIrr", "rentMonthlyIrr"]);
  const stringTargets = new Set<DivarPropertyFieldTarget>(["dealType", "propertyType", "neighborhood", "description"]);
  const output: Partial<Omit<PropertyInput, "propertyCode">> = {};
  const usedTargets = new Set<DivarPropertyFieldTarget>();
  const record = values as Record<string, unknown>;
  const issues: DivarSchemaIssue[] = [];

  for (const [sourceKey, mapping] of Object.entries(fieldMap)) {
    if (!Object.prototype.hasOwnProperty.call(schema.properties, sourceKey)) {
      issues.push({ path: sourceKey, code: "unsupported_schema", message: "فیلد مبدأ در schema وجود ندارد." });
      continue;
    }
    if (!mapping || usedTargets.has(mapping.target)) {
      issues.push({ path: sourceKey, code: "unsupported_schema", message: "نگاشت تکراری یا نامعتبر است." });
      continue;
    }
    usedTargets.add(mapping.target);
    if (!Object.prototype.hasOwnProperty.call(record, sourceKey)) continue;

    const value = record[sourceKey];
    if (monetaryTargets.has(mapping.target) && mapping.unit !== "irr") {
      issues.push({ path: sourceKey, code: "unsupported_schema", message: "واحد مبلغ باید پیش از نگاشت به‌طور صریح ریال تأیید شود." });
      continue;
    }
    if (numericTargets.has(mapping.target) && (typeof value !== "number" || !Number.isFinite(value))) {
      issues.push({ path: sourceKey, code: "type", message: "این فیلد باید عددی باشد." });
      continue;
    }
    if (stringTargets.has(mapping.target) && typeof value !== "string") {
      issues.push({ path: sourceKey, code: "type", message: "این فیلد باید متنی باشد." });
      continue;
    }
    if (mapping.target === "dealType" && !["sale", "rent", "mortgage", "participation", "pre_sale"].includes(value as string)) {
      issues.push({ path: sourceKey, code: "enum", message: "نوع معامله با مقادیر داخلی MELKMAN تطبیق ندارد." });
      continue;
    }
    if (mapping.target === "propertyType" && !["apartment", "house", "land", "commercial", "office", "industrial", "other"].includes(value as string)) {
      issues.push({ path: sourceKey, code: "enum", message: "نوع ملک با مقادیر داخلی MELKMAN تطبیق ندارد." });
      continue;
    }
    (output as Record<string, unknown>)[mapping.target] = value;
  }

  return issues.length ? { ok: false, issues } : { ok: true, value: output };
}
