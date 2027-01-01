import test from "node:test";
import assert from "node:assert/strict";
import { createDivarIntegration } from "../src/divar-integration/provider.ts";
import { fixtureDivarProvider } from "../src/divar-integration/fixture-provider.ts";

const adapter = createDivarIntegration(fixtureDivarProvider);

test("fixture provider is explicitly read-only", () => {
  assert.equal(adapter.capabilities.mode, "fixture");
  assert.equal(adapter.capabilities.createListing, false);
  assert.equal(adapter.capabilities.editListing, false);
  assert.equal(adapter.capabilities.deleteListing, false);
  assert.equal(adapter.capabilities.sendMessage, false);
});

test("search filters fixture listings without network access", async () => {
  const rows = await adapter.search({ city: "تهران", dealType: "rent" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].token, "fixture-tehran-rent-002");
  assert.equal("description" in rows[0], false);
});

test("detail lookup returns only a known fixture token", async () => {
  const row = await adapter.get("fixture-tehran-apartment-001");
  assert.equal(row?.areaSqm, 85);
  assert.equal(await adapter.get("not-found"), null);
});

test("invalid search ranges are rejected before provider invocation", async () => {
  await assert.rejects(() => adapter.search({ minAreaSqm: 100, maxAreaSqm: 50 }), TypeError);
  await assert.rejects(() => adapter.search({ limit: 51 }), TypeError);
});

test("invalid listing tokens are rejected", async () => {
  await assert.rejects(() => adapter.get("../secret"), TypeError);
});
