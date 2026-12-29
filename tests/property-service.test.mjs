import test from "node:test";
import assert from "node:assert/strict";
import { validatePropertyInput } from "../src/property-service.ts";

const valid = {
  propertyCode: "TEH-001",
  dealType: "sale",
  propertyType: "apartment",
  areaSqm: 85,
  neighborhood: "سعادت‌آباد",
  description: "واحد نورگیر"
};

test("accepts a valid property draft", () => {
  assert.equal(validatePropertyInput(valid), null);
});
test("rejects empty or whitespace-containing property codes", () => {
  assert.notEqual(validatePropertyInput({ ...valid, propertyCode: " " }), null);
  assert.notEqual(validatePropertyInput({ ...valid, propertyCode: "TEH 001" }), null);
});
test("rejects unsupported deal and property types", () => {
  assert.notEqual(validatePropertyInput({ ...valid, dealType: "unknown" }), null);
  assert.notEqual(validatePropertyInput({ ...valid, propertyType: "unknown" }), null);
});
test("rejects non-positive or unreasonable area", () => {
  assert.notEqual(validatePropertyInput({ ...valid, areaSqm: 0 }), null);
  assert.notEqual(validatePropertyInput({ ...valid, areaSqm: -5 }), null);
});
test("allows omitted optional fields", () => {
  assert.equal(validatePropertyInput({ propertyCode: "A1", dealType: "rent", propertyType: "house" }), null);
});
