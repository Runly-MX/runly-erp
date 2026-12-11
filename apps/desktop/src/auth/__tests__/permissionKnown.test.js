import test from "node:test";
import assert from "node:assert/strict";
import { knowsPermission } from "../permissionKnown.js";

test("a poll is allowed only when the permission is known for the active company", () => {
  const member = { permissions: ["chat.conversations.read"] };
  assert.equal(knowsPermission(null, "x"), false, "profile pending");
  assert.equal(knowsPermission({ permissions: [] }, "chat.conversations.read"), false, "member without role");
  assert.equal(knowsPermission(member, "chat.conversations.read"), true);
  assert.equal(knowsPermission(member, "notifications.read"), false, "chat only");
  assert.equal(knowsPermission({ isAdmin: true }, "anything"), true, "admin");
  assert.equal(knowsPermission(member, "chat.conversations.read", { profileCompanyId: "a", activeCompanyId: "b" }), false, "profile of another company");
  assert.equal(knowsPermission(member, "chat.conversations.read", { profileCompanyId: "a", activeCompanyId: "a" }), true);
});
