import test from "node:test";
import assert from "node:assert/strict";
import {
  canChangeMemberRole,
  canInviteRole,
  canReadOffice,
  canWriteProperty
} from "../src/access-policy.ts";

const member = (role, status = "active") => ({ role, status });

test("only active memberships can read an office", () => {
  assert.equal(canReadOffice(member("agent")), true);
  assert.equal(canReadOffice(member("agent", "invited")), false);
  assert.equal(canReadOffice(member("agent", "suspended")), false);
  assert.equal(canReadOffice(null), false);
});

test("property writes are limited to owner, admin, and agent", () => {
  for (const role of ["owner", "admin", "agent"]) assert.equal(canWriteProperty(member(role)), true);
  for (const role of ["finance", "read_only"]) assert.equal(canWriteProperty(member(role)), false);
  assert.equal(canWriteProperty(member("agent", "suspended")), false);
});

test("owner may invite every non-owner role", () => {
  for (const role of ["admin", "agent", "finance", "read_only"]) {
    assert.equal(canInviteRole(member("owner"), role), true);
  }
  assert.equal(canInviteRole(member("owner"), "owner"), false);
});

test("admin may invite only agent and read_only", () => {
  assert.equal(canInviteRole(member("admin"), "agent"), true);
  assert.equal(canInviteRole(member("admin"), "read_only"), true);
  assert.equal(canInviteRole(member("admin"), "admin"), false);
  assert.equal(canInviteRole(member("admin"), "finance"), false);
  assert.equal(canInviteRole(member("admin", "suspended"), "agent"), false);
});

test("only active owner may change an active non-owner member role", () => {
  assert.equal(canChangeMemberRole(member("owner"), member("agent"), "finance"), true);
  assert.equal(canChangeMemberRole(member("admin"), member("agent"), "finance"), false);
  assert.equal(canChangeMemberRole(member("owner"), member("owner"), "agent"), false);
  assert.equal(canChangeMemberRole(member("owner"), member("agent", "invited"), "finance"), false);
  assert.equal(canChangeMemberRole(member("owner", "suspended"), member("agent"), "finance"), false);
  assert.equal(canChangeMemberRole(member("owner"), member("agent"), "owner"), false);
});
