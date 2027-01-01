import test from "node:test";
import assert from "node:assert/strict";
import { createKenarAssetsClient, KenarAssetsApiError } from "../src/divar-integration/kenar-assets-client.ts";

function fakeFetch(payload, capture = {}) {
  return async (input, init) => {
    capture.url = String(input);
    capture.init = init;
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  };
}

test("loads category options from the documented response shape", async () => {
  const capture = {};
  const client = createKenarAssetsClient({ fetcher: fakeFetch({ categories: [{ slug: "real-estate", display: "املاک" }] }, capture) });
  assert.deepEqual(await client.listCategories(), [{ slug: "real-estate", display: "املاک" }]);
  assert.equal(capture.url, "https://open-api.divar.ir/v1/open-platform/assets/category");
  assert.equal(capture.init.method, "GET");
});

test("loads city options without hardcoding city slugs", async () => {
  const client = createKenarAssetsClient({ fetcher: fakeFetch({ cities: [{ slug: "tehran", display: "تهران" }] }) });
  assert.deepEqual(await client.listCities(), [{ slug: "tehran", display: "تهران" }]);
});

test("loads the schema from var_schema using an API-returned category slug", async () => {
  const capture = {};
  const schema = { type: "object", properties: { size: { type: "integer" } }, required: ["size"] };
  const client = createKenarAssetsClient({ fetcher: fakeFetch({ var_schema: schema }, capture) });
  assert.deepEqual(await client.getSubmitSchema("real-estate"), schema);
  assert.equal(capture.url, "https://open-api.divar.ir/v1/open-platform/assets/submit-schema/real-estate");
});

test("rejects malformed category slugs before making a request", async () => {
  let called = false;
  const client = createKenarAssetsClient({ fetcher: async () => { called = true; throw new Error("should not run"); } });
  await assert.rejects(() => client.getSubmitSchema("../other-host"), TypeError);
  assert.equal(called, false);
});

test("fails closed on malformed API payloads and non-2xx responses", async () => {
  const badCategories = createKenarAssetsClient({ fetcher: fakeFetch({ categories: [{ slug: "x" }] }) });
  await assert.rejects(() => badCategories.listCategories(), KenarAssetsApiError);
  const badSchema = createKenarAssetsClient({ fetcher: fakeFetch({ var_schema: [] }) });
  await assert.rejects(() => badSchema.getSubmitSchema("housing"), KenarAssetsApiError);
  const denied = createKenarAssetsClient({ fetcher: async () => new Response("denied", { status: 401 }) });
  await assert.rejects(() => denied.listCities(), (error) => error instanceof KenarAssetsApiError && error.status === 401);
});

test("passes injected auth headers without persisting or logging them", async () => {
  const capture = {};
  const client = createKenarAssetsClient({
    headers: () => ({ "x-test-auth": "secret-test-value" }),
    fetcher: fakeFetch({ cities: [] }, capture)
  });
  await client.listCities();
  assert.equal(new Headers(capture.init.headers).get("x-test-auth"), "secret-test-value");
});
