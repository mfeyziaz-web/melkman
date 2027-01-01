import test from "node:test";
import assert from "node:assert/strict";
import { mapDivarValuesToPropertyDraft } from "../src/divar-integration/property-mapping.ts";
import { fixtureApartmentSaleSchema, fixtureApartmentRentSchema } from "../src/divar-integration/fixture-submit-schemas.ts";

test("maps explicitly configured non-monetary fields after schema validation", () => {
  const result = mapDivarValuesToPropertyDraft(
    fixtureApartmentSaleSchema,
    { size: 85, elevator: "has_elevator" },
    { size: { target: "areaSqm" } }
  );
  assert.deepEqual(result, { ok: true, value: { areaSqm: 85 } });
});

test("does not map monetary values unless IRR is explicitly declared", () => {
  const schema = {
    type: "object",
    required: ["price"],
    properties: { price: { type: "integer", minimum: 0 } }
  };
  const rejected = mapDivarValuesToPropertyDraft(schema, { price: 2500000000 }, { price: { target: "priceTotalIrr" } });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.issues[0]?.code, "unsupported_schema");

  const accepted = mapDivarValuesToPropertyDraft(schema, { price: 2500000000 }, { price: { target: "priceTotalIrr", unit: "irr" } });
  assert.deepEqual(accepted, { ok: true, value: { priceTotalIrr: 2500000000 } });
});

test("rejects unknown source keys and duplicate targets", () => {
  const unknown = mapDivarValuesToPropertyDraft(fixtureApartmentRentSchema, { size: 70, floor: 2 }, { area: { target: "areaSqm" } });
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.equal(unknown.issues[0]?.code, "unsupported_schema");

  const duplicate = mapDivarValuesToPropertyDraft(
    fixtureApartmentRentSchema,
    { size: 70, floor: 2 },
    { size: { target: "areaSqm" }, floor: { target: "areaSqm" } }
  );
  assert.equal(duplicate.ok, false);
});

test("does not infer or coerce internal deal and property enums", () => {
  const schema = {
    type: "object",
    required: ["kind"],
    properties: { kind: { type: "string" } }
  };
  const result = mapDivarValuesToPropertyDraft(schema, { kind: "آپارتمان" }, { kind: { target: "propertyType" } });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.issues[0]?.code, "enum");
});
