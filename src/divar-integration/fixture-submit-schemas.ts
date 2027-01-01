import type { DivarSubmitSchema } from "./submit-schema.ts";

/** Synthetic examples only; these are not copied from a live Divar category response. */
export const fixtureApartmentSaleSchema: DivarSubmitSchema = {
  type: "object",
  required: ["size", "elevator"],
  additionalProperties: false,
  properties: {
    size: { title: "متراژ", type: "integer", minimum: 1, maximum: 100000 },
    elevator: { title: "آسانسور", type: "string", enum: ["has_elevator", "no_elevator"], enumNames: ["دارد", "ندارد"] },
    comfort_amenities: {
      title: "امکانات",
      type: "array",
      items: { type: "string", enum: ["parking", "storage", "balcony"] },
      maxItems: 10
    }
  }
};

export const fixtureApartmentRentSchema: DivarSubmitSchema = {
  type: "object",
  required: ["size", "floor"],
  additionalProperties: false,
  properties: {
    size: { title: "متراژ", type: "integer", minimum: 1 },
    floor: { title: "طبقه", type: "integer", minimum: -5, maximum: 200 },
    description: { title: "توضیحات", type: "string", maxLength: 3000 }
  }
};
