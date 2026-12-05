import test from "node:test";
import assert from "node:assert/strict";
import { createShowQueryResultTool } from "../mirai-query-result.js";

const source = { label: "Inventario", icon: "Package", path: "/app/m/runly.inventory/inventory", record: "/app/m/runly.inventory/inventory/{id}", noun: ["activo", "activos"], countLabel: "Total", columns: ["name", "status", "brand", "location", "area"].map((key) => ({ key, label: key })) };
const rows = Array.from({ length: 12 }, (_, i) => ({ id: `id${i}`, name: `Cam ${i}`, status: "Disponible", brand: "Axis", location: "Bodega", area: "TI" }));
const ctx = () => ({ companyId: "c", actorProfileId: "p", actorAuthUserId: "u" });

test("stores a capped result card and tells the model it is already shown", async () => {
  let seen;
  const tool = createShowQueryResultTool({ getService: async () => ({ run: async (plan) => { seen = plan; return { status: "ok", plan, chips: [{ label: "Estado: Disponible" }], source, result: { kind: "list", total: 12, more: true, rows } }; } }) });
  const c = ctx();
  const out = await tool.run({ module: "runly.inventory", entity: "item", op: "list", terms: ["camaras"] }, c);
  assert.equal(out.mostrada, true);
  assert.equal(seen.limit, 8);
  const [block] = c.resultBlocks;
  assert.equal(block.rows.length, 8);
  assert.equal(block.source.columns.length, 4);
  assert.equal(block.total, 12);
  assert.match(block.title, /Disponible/);
});

test("engine errors and clarifications never become cards", async () => {
  const c = ctx();
  const denied = createShowQueryResultTool({ getService: async () => ({ run: async () => { throw new Error("No tienes acceso a Inventario en esta empresa."); } }) });
  assert.match((await denied.run({ module: "runly.inventory", entity: "item", op: "list" }, c)).error, /acceso/);
  const ask = createShowQueryResultTool({ getService: async () => ({ run: async () => ({ status: "needs_input", ambiguities: [], unmatched: ["zzz"] }) }) });
  assert.equal((await ask.run({ module: "runly.inventory", entity: "item", op: "list", terms: ["zzz"] }, c)).necesita_aclarar, true);
  assert.equal(c.resultBlocks, undefined);
});
