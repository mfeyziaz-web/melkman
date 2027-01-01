export type DivarSchemaValue = string | number | boolean | null | DivarSchemaValue[] | { [key: string]: DivarSchemaValue };

export interface DivarSchemaField {
  title?: string;
  type?: "string" | "integer" | "number" | "float" | "boolean" | "array";
  enum?: readonly DivarSchemaValue[];
  enumNames?: readonly string[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  items?: {
    type?: "string" | "integer" | "number" | "float" | "boolean";
    enum?: readonly DivarSchemaValue[];
    enumNames?: readonly string[];
  };
}

export interface DivarSubmitSchema {
  type?: "object";
  properties: Record<string, DivarSchemaField>;
  required?: readonly string[];
  additionalProperties?: boolean;
}

export interface DivarSchemaIssue {
  path: string;
  code: "required" | "type" | "enum" | "minimum" | "maximum" | "min_length" | "max_length" | "min_items" | "max_items" | "unknown_field" | "unsupported_schema";
  message: string;
}

const own = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesType(value: unknown, type: DivarSchemaField["type"] | DivarSchemaField["items"] extends infer _T ? string | undefined : never): boolean {
  switch (type) {
    case "string": return typeof value === "string";
    case "integer": return typeof value === "number" && Number.isInteger(value);
    case "number":
    case "float": return typeof value === "number" && Number.isFinite(value);
    case "boolean": return typeof value === "boolean";
    case "array": return Array.isArray(value);
    default: return false;
  }
}

/**
 * Validates the documented, commonly used subset of Kenar's category JSON Schema.
 * Unknown schema constructs fail closed instead of silently accepting unvalidated data.
 */
export function validateDivarSubmitSchema(schema: unknown, values: unknown): DivarSchemaIssue[] {
  if (!isRecord(schema) || !isRecord(schema.properties) || !isRecord(values)) {
    return [{ path: "$", code: "unsupported_schema", message: "ساختار schema یا داده‌های ارسالی معتبر نیست." }];
  }

  const properties = schema.properties as Record<string, unknown>;
  const required = Array.isArray(schema.required) ? schema.required : [];
  const issues: DivarSchemaIssue[] = [];

  for (const key of required) {
    if (typeof key !== "string" || !own(values, key)) {
      issues.push({ path: String(key), code: "required", message: "این فیلد الزامی است." });
    }
  }

  if (schema.additionalProperties === false) {
    for (const key of Object.keys(values)) {
      if (!own(properties, key)) {
        issues.push({ path: key, code: "unknown_field", message: "این فیلد در schema این دسته‌بندی تعریف نشده است." });
      }
    }
  }

  for (const [key, rawField] of Object.entries(properties)) {
    if (!isRecord(rawField)) {
      issues.push({ path: key, code: "unsupported_schema", message: "تعریف فیلد قابل پشتیبانی نیست." });
      continue;
    }
    if (!own(values, key)) continue;

    const field = rawField as DivarSchemaField;
    const value = values[key];
    const label = typeof field.title === "string" && field.title ? field.title : key;

    if (!field.type || !matchesType(value, field.type)) {
      issues.push({ path: key, code: "type", message: `نوع مقدار «${label}» با schema سازگار نیست.` });
      continue;
    }

    if (field.enum && !field.enum.some((item) => Object.is(item, value))) {
      issues.push({ path: key, code: "enum", message: `مقدار «${label}» در گزینه‌های مجاز نیست.` });
    }
    if (typeof value === "number") {
      if (field.minimum !== undefined && value < field.minimum) issues.push({ path: key, code: "minimum", message: `مقدار «${label}» کمتر از حد مجاز است.` });
      if (field.maximum !== undefined && value > field.maximum) issues.push({ path: key, code: "maximum", message: `مقدار «${label}» بیشتر از حد مجاز است.` });
    }
    if (typeof value === "string") {
      if (field.minLength !== undefined && value.length < field.minLength) issues.push({ path: key, code: "min_length", message: `طول «${label}» کمتر از حد مجاز است.` });
      if (field.maxLength !== undefined && value.length > field.maxLength) issues.push({ path: key, code: "max_length", message: `طول «${label}» بیشتر از حد مجاز است.` });
    }
    if (Array.isArray(value)) {
      if (field.minItems !== undefined && value.length < field.minItems) issues.push({ path: key, code: "min_items", message: `تعداد گزینه‌های «${label}» کمتر از حد مجاز است.` });
      if (field.maxItems !== undefined && value.length > field.maxItems) issues.push({ path: key, code: "max_items", message: `تعداد گزینه‌های «${label}» بیشتر از حد مجاز است.` });
      if (field.items) {
        for (let index = 0; index < value.length; index += 1) {
          const item = value[index];
          if (field.items.type && !matchesType(item, field.items.type)) {
            issues.push({ path: `${key}[${index}]`, code: "type", message: "نوع یکی از گزینه‌ها معتبر نیست." });
          }
          if (field.items.enum && !field.items.enum.some((allowed) => Object.is(allowed, item))) {
            issues.push({ path: `${key}[${index}]`, code: "enum", message: "یکی از گزینه‌های انتخاب‌شده مجاز نیست." });
          }
        }
      }
    }
  }

  return issues;
}
