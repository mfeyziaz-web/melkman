import test from "node:test";
import assert from "node:assert/strict";
import { parseEditRequirementArguments } from "../src/customer-requirement-command.ts";

const officeId = "11111111-1111-4111-8111-111111111111";
const requirementId = "22222222-2222-4222-8222-222222222222";

test("parses a complete edit command with multiword areas and numeric fields", () => {
  const result = parseEditRequirementArguments(`${officeId} ${requirementId} deal=rent;types=apartment,house;areas=شهرک غرب|سعادت‌آباد;area_min=70;budget_max=300000000;bedrooms=2;move_in=2027-02-01`);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.officeId, officeId);
  assert.equal(result.requirementId, requirementId);
  assert.deepEqual(result.input.propertyTypes, ["apartment", "house"]);
  assert.deepEqual(result.input.areas, ["شهرک غرب", "سعادت‌آباد"]);
  assert.equal(result.input.areaMinSqm, 70);
  assert.equal(result.input.budgetMaxIrr, 300000000);
  assert.equal(result.input.bedroomsMin, 2);
});

test("rejects malformed identifiers, missing deal, and unknown keys", () => {
  assert.equal(parseEditRequirementArguments("bad id deal=sale").ok, false);
  assert.equal(parseEditRequirementArguments(`${officeId} ${requirementId} areas=ونک`).ok, false);
  assert.equal(parseEditRequirementArguments(`${officeId} ${requirementId} deal=sale;unexpected=x`).ok, false);
});

test("rejects nonnumeric values and duplicate keys", () => {
  assert.equal(parseEditRequirementArguments(`${officeId} ${requirementId} deal=sale;budget_max=abc`).ok, false);
  assert.equal(parseEditRequirementArguments(`${officeId} ${requirementId} deal=sale;deal=rent`).ok, false);
});

test("uses full-replacement semantics: omitted criteria become empty or null", () => {
  const result = parseEditRequirementArguments(`${officeId} ${requirementId} deal=sale`);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.input.propertyTypes, []);
  assert.deepEqual(result.input.areas, []);
  assert.equal(result.input.areaMinSqm, null);
  assert.equal(result.input.budgetMaxIrr, null);
  assert.equal(result.input.moveInDate, null);
});
