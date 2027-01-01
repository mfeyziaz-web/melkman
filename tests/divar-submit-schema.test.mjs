import test from "node:test";
import assert from "node:assert/strict";
import { validateDivarSubmitSchema } from "../src/divar-integration/submit-schema.ts";
import { fixtureApartmentSaleSchema, fixtureApartmentRentSchema } from "../src/divar-integration/fixture-submit-schemas.ts";

test("accepts valid category fields against a synthetic schema", () => {
  assert.deepEqual(
    validateDivarSubmitSchema(fixtureApartmentSaleSchema, {
      size: 85,
      elevator: "has_elevator",
      comfort_amenities: ["parking", "balcony"]
    }),
    []
  );
});

test("reports required fields without inventing defaults", () => {
  const issues = validateDivarSubmitSchema(fixtureApartmentRentSchema, { size: 70 });
  assert.deepEqual(issues.map((issue) => [issue.path, issue.code]), [["floor", "required"]]);
});

test("rejects wrong primitive types, enum values, and unknown fields", () => {
  const issues = validateDivarSubmitSchema(fixtureApartmentSaleSchema, {
    size: "85",
    elevator: "maybe",
    unexpected: true
  });
  assert.deepEqual(
    issues.map((issue) => [issue.path, issue.code]),
    [["unexpected", "unknown_field"], ["size", "type"], ["elevator", "enum"]]
  );
});

test("validates array item enums and numeric bounds", () => {
  const issues = validateDivarSubmitSchema(fixtureApartmentSaleSchema, {
    size: 0,
    elevator: "no_elevator",
    comfort_amenities: ["parking", "pool"]
  });
  assert.deepEqual(
    issues.map((issue) => [issue.path, issue.code]),
    [["size", "minimum"], ["comfort_amenities[1]", "enum"]]
  );
});

test("rejects malformed schemas instead of accepting unvalidated data", () => {
  assert.equal(validateDivarSubmitSchema({ properties: [] }, {}).at(0)?.code, "unsupported_schema");
  assert.equal(validateDivarSubmitSchema(fixtureApartmentSaleSchema, null).at(0)?.code, "unsupported_schema");
});

test("keeps rent deposit and monthly rent as distinct values in supplied fields", () => {
  const rentSchema = {
    type: "object",
    required: ["mortgage_irr", "rent_monthly_irr"],
    properties: {
      mortgage_irr: { type: "integer", minimum: 0 },
      rent_monthly_irr: { type: "integer", minimum: 0 }
    }
  };
  assert.deepEqual(
    validateDivarSubmitSchema(rentSchema, { mortgage_irr: 500000000, rent_monthly_irr: 15000000 }),
    []
  );
});

test("fails closed when the schema contains unsupported JSON Schema keywords", () => {
  const unsupported = {
    type: "object",
    properties: { size: { type: "integer", pattern: "^[0-9]+$" } }
  };
  assert.equal(validateDivarSubmitSchema(unsupported, { size: 12 }).at(0)?.code, "unsupported_schema");
});

test("rejects malformed required lists and non-object root schemas", () => {
  assert.equal(validateDivarSubmitSchema({ type: "array", properties: {} }, {}).at(0)?.code, "unsupported_schema");
  assert.equal(validateDivarSubmitSchema({ properties: {}, required: "size" }, {}).at(0)?.code, "unsupported_schema");
});
