import { test } from "node:test";
import assert from "node:assert/strict";
import { runSearch } from "../search/run-search.js";

const provider = (source, permission, moduleKey = "runly.x") => ({
  source,
  permission,
  moduleKey,
  label: source,
  run: async () => [{ id: `${source}-1`, title: source, target: "/x" }],
});
const providers = [provider("contacts", "contacts.read"), provider("users", "identity.read"), provider("inventory", "inventory.read")];
const run = (tenant, sources) =>
  runSearch({ prisma: {}, providers, tenant, actorId: "a", q: "ana", moduleKey: null, limit: 5, sources, suggest: async () => [] });

test("sources narrows the providers that run", async () => {
  const tenant = { companyId: "c", isAdmin: true };
  const res = await run(tenant, ["contacts", "users"]);
  assert.deepEqual(res.groups.map((g) => g.source).sort(), ["contacts", "users"]);
});

test("sources never widens permissions", async () => {
  const tenant = { companyId: "c", isAdmin: false, permissionSet: new Set(["contacts.read"]) };
  const res = await run(tenant, ["contacts", "users", "inventory"]);
  assert.deepEqual(res.groups.map((g) => g.source), ["contacts"]);
});

test("no sources keeps every allowed provider", async () => {
  const tenant = { companyId: "c", isAdmin: true };
  const res = await run(tenant, []);
  assert.equal(res.groups.length, 3);
});
