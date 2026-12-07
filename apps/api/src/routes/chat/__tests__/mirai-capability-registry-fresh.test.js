import test from "node:test";
import assert from "node:assert/strict";
import { createMiraiCapabilityRegistry } from "../mirai-capability-registry.js";

test("a module disabled or uninstalled stops being offered on the very next call (no stale cache)", async () => {
  const state = { installed: ["runly.contacts"], disabled: [] };
  const prisma = {
    runlyModule: { findMany: async () => state.installed.map((key) => ({ key })) },
    companyModule: { findMany: async () => state.disabled.map((key) => ({ module: { key } })) },
  };
  const registry = createMiraiCapabilityRegistry({
    prisma,
    resolveScopedErpContext: async () => ({ companyId: "c1", isAdmin: true, permissionSet: new Set() }),
    capabilities: [{ moduleKey: "runly.contacts", label: "Contactos", summary: "", tools: [{ name: "t", permission: "x" }], actions: [] }],
  });
  assert.equal((await registry.listModules({})).modules.length, 1, "positive: offered while enabled");
  state.disabled = ["runly.contacts"];
  assert.equal((await registry.listModules({})).modules.length, 0, "company disable applies immediately");
  state.disabled = []; state.installed = [];
  assert.equal((await registry.listModules({})).modules.length, 0, "uninstall applies immediately");
});
