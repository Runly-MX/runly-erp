import test from "node:test";
import assert from "node:assert/strict";
import { createMiraiHistoryAccess, noteSource } from "../mirai-history-access.js";

const scope = (perms, isAdmin = false) => ({ isAdmin, permissionSet: new Set(perms) });

test("a reply keeps its ERP sources and is restricted when the permission set changes; plain replies never are", async () => {
  let current = scope(["contacts.contacts.read"]);
  const access = createMiraiHistoryAccess({ prisma: {}, resolveScope: async () => current });
  const ctx = { erpModules: new Set(["runly.contacts"]) };
  const sources = await access.stamp(ctx);
  assert.equal(sources.length, 1);
  const rows = [{ id: 1, sources }, { id: 2, sources: null }, { id: 3, sources: [] }];
  assert.deepEqual((await access.mark(rows, {})).map((r) => Boolean(r.restricted)), [false, false, false]);
  current = scope([]);
  assert.deepEqual((await access.mark(rows, {})).map((r) => Boolean(r.restricted)), [true, false, false]);
});

test("a reply that read another conversation is restricted when the reader is no longer in it", async () => {
  let allowed = true;
  const prisma = { $queryRaw: async () => (allowed ? [{ ok: 1 }] : []) };
  const access = createMiraiHistoryAccess({ prisma, resolveScope: async () => null });
  const ctx = {};
  noteSource(ctx, "conv", "019a0000-0000-7000-8000-000000000001");
  const sources = await access.stamp(ctx);
  assert.deepEqual(sources, [{ k: "conv", id: "019a0000-0000-7000-8000-000000000001" }]);
  assert.equal((await access.mark([{ sources }], { actorProfileId: "p" }))[0].restricted, undefined);
  allowed = false;
  assert.equal((await access.mark([{ sources }], { actorProfileId: "p" }))[0].restricted, true);
});

test("an unknown or unverifiable source is restricted (deny by default)", async () => {
  const access = createMiraiHistoryAccess({ prisma: {}, resolveScope: async () => null });
  assert.equal((await access.mark([{ sources: [{ k: "erp", m: "runly.x", key: "abc" }] }], {}))[0].restricted, true);
  assert.equal((await access.mark([{ sources: [{ k: "other" }] }], {}))[0].restricted, true);
});
