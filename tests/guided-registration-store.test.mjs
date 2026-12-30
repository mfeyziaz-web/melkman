import test from "node:test";
import assert from "node:assert/strict";
import { claimGuidedReview, loadGuidedSession } from "../src/guided-registration-store.ts";

function claimDb() {
  let claimed = false;
  let captured;
  return {
    get captured() { return captured; },
    prepare(sql) {
      const statement = {
        values: [],
        bind(...values) { statement.values = values; return statement; },
        async run() {
          captured = { sql, values: statement.values };
          if (claimed) return { meta: { changes: 0 } };
          claimed = true;
          return { meta: { changes: 1 } };
        }
      };
      return statement;
    }
  };
}

const session = {
  officeId: "office-a",
  callbackToken: "opaque-token",
  step: "review",
  draft: { dealType: "sale", propertyType: "apartment" },
  expiresAt: "2099-01-01T00:00:00.000Z",
  updatedAt: "2026-12-31T00:00:00.000Z"
};

test("review claim is an atomic one-time transition to creating", async () => {
  const db = claimDb();
  assert.equal(await claimGuidedReview(db, 101, session), true);
  assert.equal(await claimGuidedReview(db, 101, session), false);
  assert.match(db.captured.sql, /SET step = 'creating'/);
  assert.match(db.captured.sql, /step = 'review' AND property_id IS NULL/);
  assert.match(db.captured.sql, /m.status = 'active'/);
  assert.match(db.captured.sql, /m.role IN \('owner', 'admin', 'agent'\)/);
  assert.deepEqual(db.captured.values.slice(1), ["101", "office-a", "opaque-token"]);
});

test("session loading restores updated_at for safe creation recovery", async () => {
  const row = {
    office_id: "office-a", callback_token: "opaque-token", property_id: null,
    step: "creating", draft_json: JSON.stringify(session.draft),
    expires_at: "2099-01-01T00:00:00.000Z", updated_at: "2026-12-31T00:00:00.000Z"
  };
  const db = {
    prepare(sql) {
      assert.match(sql, /s\.updated_at/);
      const statement = { bind() { return statement; }, async first() { return row; } };
      return statement;
    }
  };
  const loaded = await loadGuidedSession(db, 101);
  assert.equal(loaded?.step, "creating");
  assert.equal(loaded?.updatedAt, row.updated_at);
  assert.equal(loaded?.callbackToken, "opaque-token");
});

test("corrupt persisted session JSON is rejected", async () => {
  const db = {
    prepare() {
      const statement = {
        bind() { return statement; },
        async first() {
          return {
            office_id: "office-a", callback_token: "opaque-token", property_id: null,
            step: "review", draft_json: "{broken",
            expires_at: "2099-01-01T00:00:00.000Z", updated_at: "2026-12-31T00:00:00.000Z"
          };
        }
      };
      return statement;
    }
  };
  assert.equal(await loadGuidedSession(db, 101), null);
});
