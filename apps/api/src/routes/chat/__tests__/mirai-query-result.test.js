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
  assert.equal(out.total, 12);
  assert.equal(out.filas.length, 5);
  const [block] = c.resultBlocks;
  assert.equal(block.v, 2);
  assert.equal(block.source.columns.length, 4);
  assert.match(block.title, /Disponible/);
  assert.deepEqual(JSON.parse(JSON.stringify(block.plan)), { ...seen, limit: 8 });
  // The stored card is the recipe: no record, count or label of the result is kept (re-run when shown).
  const stored = JSON.stringify(block);
  assert.ok(!stored.includes("Cam 0") && !("rows" in block) && !("total" in block) && !("groups" in block));
});

test("engine errors and clarifications never become cards", async () => {
  const c = ctx();
  const denied = createShowQueryResultTool({ getService: async () => ({ run: async () => { throw new Error("No tienes acceso a Inventario en esta empresa."); } }) });
  assert.match((await denied.run({ module: "runly.inventory", entity: "item", op: "list" }, c)).error, /acceso/);
  const ask = createShowQueryResultTool({ getService: async () => ({ run: async () => ({ status: "needs_input", ambiguities: [], unmatched: ["zzz"] }) }) });
  assert.equal((await ask.run({ module: "runly.inventory", entity: "item", op: "list", terms: ["zzz"] }, c)).necesita_aclarar, true);
  assert.equal(c.resultBlocks, undefined);
});

test("a 'cuántos' question becomes a total even when the model asked for a list", async () => {
  const seen = [];
  const tool = createShowQueryResultTool({ getService: async () => ({ run: async (plan) => { seen.push(plan.op); return { status: "ok", plan, chips: [], source, result: { kind: plan.op === "count" ? "number" : "list", total: 118, rows } }; } }) });
  const count = { ...ctx(), userText: "cuántas laptops tenemos" };
  await tool.run({ module: "runly.inventory", entity: "item", op: "list", terms: ["laptops"] }, count);
  assert.equal(count.resultBlocks[0].plan.op, "count");
  await tool.run({ module: "runly.inventory", entity: "item", op: "list", terms: ["laptops"] }, { ...ctx(), userText: "cuáles laptops tenemos" });
  await tool.run({ module: "runly.inventory", entity: "item", op: "list", groupBy: "brand" }, { ...ctx(), userText: "cuántas laptops por marca" });
  assert.deepEqual(seen, ["count", "list", "list"]);
});
