import test from "node:test";
import assert from "node:assert/strict";
import { createPosMiraiCapabilities } from "../mirai-capabilities.js";
import { PosServiceError } from "../service-helpers.js";

const row = (over) => ({ netTotal: "950.50", transactions: 8, avgTicket: "118.81", netTax: "131.10", returns: { total: "49.50" }, cancellations: { total: "0.00" }, ...over });
function setup(over = {}) {
  const calls = [];
  const analytics = {
    overview: async (companyId, query, scope) => {
      calls.push({ companyId, query, scope });
      return { current: row(), previous: row({ netTotal: "700.00" }), previousPeriod: { from: "2026-12-28", to: "2026-12-28" }, payments: [{ name: "Efectivo", net: "950.50" }], outlets: [{ label: "Centro", netTotal: "950.50" }],
        topProducts: Array.from({ length: 9 }, (_, i) => ({ label: `P${i}`, netTotal: "1.00" })), scope: { pendingSync: 2 } };
    },
    sales: async (companyId, query, scope, opts) => { calls.push({ companyId, query, scope, opts }); return { total: 41, rows: [{ label: "Cafe", quantities: { PIECE: "3" }, ...row() }], totals: row() }; },
    cash: async () => { throw new PosServiceError("Periodo invalido.", 400); },
    ...over,
  };
  const cap = createPosMiraiCapabilities({ prisma: {}, analytics, today: () => "2026-12-29" });
  return { cap, calls, tool: (name) => cap.tools.find((t) => t.name === name) };
}
const admin = { companyId: "c1", actorProfileId: "u1", isAdmin: true, permissionSet: new Set() };

test("sales today: exact figures of the analytics service, compared with the day before", async () => {
  const { cap, calls, tool } = setup();
  assert.ok(cap.tools.every((t) => t.permission === "pos.analytics.read"));
  const out = await tool("pos_sales_summary").run({}, admin);
  assert.deepEqual(calls[0], { companyId: "c1", query: { from: "2026-12-29", to: "2026-12-29" }, scope: { actorId: "u1", all: true, costs: false } });
  assert.equal(out.ventasNetas, "950.50");
  assert.equal(out.periodoAnterior.ventasNetas, "700.00");
  assert.equal(out.productosMasVendidos.length, 5);
  assert.match(out.aviso, /2 operaciones/);
  assert.equal(out.alcance, undefined);
});

test("without pos.analytics.all the answer is limited to the person and says so", async () => {
  const { calls, tool } = setup();
  const out = await tool("pos_sales_summary").run({ from: "2026-12-01" }, { ...admin, isAdmin: false });
  assert.equal(calls[0].scope.all, false);
  assert.deepEqual(calls[0].query, { from: "2026-12-01", to: "2026-12-29" });
  assert.match(out.alcance, /Solo las operaciones de esta persona/);
});

test("grouping maps to the service's keys; an unknown group and a bad period are answers, not crashes", async () => {
  const { calls, tool } = setup();
  const out = await tool("pos_sales_by").run({ groupBy: "producto", search: "cafe" }, admin);
  assert.equal(calls[0].query.group, "product");
  assert.equal(out.total, 41);
  assert.deepEqual(out.grupos[0].cantidades, { PIECE: "3" });
  assert.equal(out.totales, undefined);
  assert.match((await tool("pos_sales_by").run({ groupBy: "x" }, admin)).error, /groupBy/);
  assert.equal((await tool("pos_cash_shifts").run({ from: "nope" }, admin)).error, "Periodo invalido.");
});
