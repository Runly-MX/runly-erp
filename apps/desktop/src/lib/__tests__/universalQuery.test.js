import test from "node:test";
import assert from "node:assert/strict";
import { continueQuery, describePlan, parseQuery, querySuggestions } from "../universal/query/grammar.js";

const plan = (text) => parseQuery(text)?.plan ?? null;

test("counts, lists, groups and charts from natural phrases", () => {
  assert.deepEqual(plan("Cuántos equipos tenemos"), { v: 1, module: "runly.inventory", entity: "item", op: "count", filters: {} });
  assert.deepEqual(plan("cuantos switches Cisco tenemos"), { v: 1, module: "runly.inventory", entity: "item", op: "count", filters: {}, terms: ["switches", "cisco"] });
  assert.equal(plan("Muéstrame los equipos en bodega").op, "list");
  assert.deepEqual(plan("Muéstrame los equipos en bodega").terms, ["bodega"]);
  assert.deepEqual(plan("Inventario por ubicación"), { v: 1, module: "runly.inventory", entity: "item", op: "group", filters: {}, groupBy: "location" });
  const chart = plan("Gráfica de equipos por marca");
  assert.equal(chart.groupBy, "brand");
  assert.equal(chart.present, "bar");
  assert.equal(plan("Equipos sin número de serie").filters.missingSerial, true);
  assert.equal(plan("activos sin no. de serie").filters.missingSerial, true);
  assert.equal(plan("Activos registrados este mes").period, "month");
  assert.equal(plan("cuantos equipos este año").period, "year");
  assert.equal(plan("cuántos equipos en mantenimiento").filters.status, "maintenance");
  assert.equal(plan("total de equipos por estado administrativo").groupBy, "adminStatus");
});

test("reports, exports and duplicates", () => {
  const r = parseQuery("Informe de activos para baja");
  assert.equal(r.action, "report");
  assert.equal(r.plan.op, "list");
  assert.equal(r.plan.filters.adminStatus, "deregistration_proposed");
  const e = parseQuery("exportar equipos cisco a excel");
  assert.equal(e.action, "export");
  assert.equal(e.format, "xlsx");
  assert.deepEqual(e.plan.terms, ["cisco"]);
  const d = parseQuery("series duplicadas");
  assert.equal(d.plan.op, "duplicates");
  assert.equal(d.plan.field, "serialNumber");
  assert.equal(parseQuery("números de activo repetidos").plan.field, "assetTag");
});

test("typos, accents and plurals; plain sentences and open-intents stay out", () => {
  assert.equal(plan("cuantso equipos hay").op, "count");
  assert.equal(plan("CUÁNTAS LAPTOPS").op, "count");
  assert.equal(plan("grafica de inventario por tipos").groupBy, "category");
  assert.equal(parseQuery("ver notas"), null);
  assert.equal(parseQuery("abrir inventario"), null);
  assert.equal(parseQuery("revisar contrato de renta con Ana"), null);
  assert.equal(plan("cuantos equipos hay en esta oficina").groupBy, undefined);
});

test("a chart without a dimension asks for one; suggestions are the real dimensions", () => {
  assert.equal(parseQuery("gráfica de inventario").needsDimension, true);
  assert.deepEqual(querySuggestions("gráfica de inventario").map((s) => s.plan.groupBy), ["category", "brand", "location", "status"]);
  assert.deepEqual(querySuggestions("cuántos equipos").map((s) => s.title), ["Total de activos", "Activos por marca", "Activos por ubicación", "Activos por estado"]);
  assert.deepEqual(querySuggestions("cuántos equipos ubica").map((s) => s.plan.groupBy), ["location"]);
});

test("structured continuation: the required sequence", () => {
  let p = plan("Cuántos equipos tenemos");
  const a = continueQuery("Solo Cisco", p);
  assert.deepEqual(a.plan.terms, ["cisco"]);
  p = { ...a.plan, terms: undefined, filters: { brandId: "b1" } };
  const b = continueQuery("Agrúpalos por ubicación", p);
  assert.equal(b.plan.op, "group");
  assert.equal(b.plan.groupBy, "location");
  assert.equal(b.plan.filters.brandId, "b1");
  const c = continueQuery("Ahora por tipo", b.plan);
  assert.equal(c.plan.groupBy, "category");
  const d = continueQuery("Mostrar gráfica", c.plan);
  assert.equal(d.plan.present, "bar");
  assert.equal(d.plan.op, "group");
  const e = continueQuery("Exportar a Excel", d.plan);
  assert.equal(e.action, "export");
  assert.equal(e.format, "xlsx");
  assert.deepEqual(e.plan.filters, { brandId: "b1" });
  assert.equal(continueQuery("tabla", d.plan).plan.present, "table");
  assert.deepEqual(continueQuery("quitar filtros", d.plan).plan.filters, {});
});

test("an independent query never inherits filters; a chart over a count asks for a dimension", () => {
  const prev = { v: 1, module: "runly.inventory", entity: "item", op: "count", filters: { brandId: "b1" } };
  assert.equal(continueQuery("cuántos equipos en mantenimiento", prev), null);
  assert.equal(continueQuery("mostrar gráfica", prev).needsDimension, true);
  assert.equal(continueQuery("", prev), null);
});

test("describePlan reads the plan back in Spanish", () => {
  assert.equal(describePlan({ op: "group", groupBy: "brand", filters: { status: "available" }, period: "month" }), "Activos por marca disponibles, registrados este mes");
});
