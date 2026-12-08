import test from "node:test";
import assert from "node:assert/strict";
import { continueQuery as cont, describePlan, directQuery, parseQuery as parse, querySuggestions as suggest } from "../universal/query/grammar.js";
// The real server declarations (what GET /home/query/sources returns to someone who may query everything).
import { vocabularyOf } from "../../../../api/src/services/home-query/index.js";
import { createHomeSources } from "../../../../api/src/services/home-query/sources/index.js";

const SOURCES = createHomeSources({ prisma: {} }).map(vocabularyOf);
const INVENTORY = SOURCES.filter((s) => s.module === "runly.inventory");
const parseQuery = (text, sources = INVENTORY) => parse(text, sources);
const querySuggestions = (text, sources = INVENTORY) => suggest(text, sources);
const continueQuery = (text, prev, sources = INVENTORY) => cont(text, prev, sources);
const plan = (text, sources) => parseQuery(text, sources)?.plan ?? null;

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
  assert.deepEqual(querySuggestions("gráfica de inventario").map((s) => s.plan.groupBy), ["brand", "category", "location", "status"]);
  assert.deepEqual(querySuggestions("cuántos equipos").map((s) => s.title), ["Total de activos", "Activos por marca", "Activos por tipo", "Activos por ubicación"]);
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

test("ordering is a deterministic continuation; it keeps filters and grouping", () => {
  const prev = { v: 1, module: "runly.inventory", entity: "item", op: "group", groupBy: "location", filters: { brandId: "b1" } };
  const asc = continueQuery("ordénalos de menor a mayor", prev);
  assert.equal(asc.plan.order, "asc");
  assert.equal(asc.plan.groupBy, "location");
  assert.deepEqual(asc.plan.filters, { brandId: "b1" });
  assert.equal(continueQuery("ordenar", { ...prev, order: "asc" }).plan.order, "desc");
  assert.equal(continueQuery("descendente", asc.plan).plan.order, "desc");
  assert.equal(continueQuery("ascendente", prev).plan.order, "asc");
});

test("an independent query never inherits filters; a chart over a count asks for a dimension", () => {
  const prev = { v: 1, module: "runly.inventory", entity: "item", op: "count", filters: { brandId: "b1" } };
  assert.equal(continueQuery("cuántos equipos en mantenimiento", prev), null);
  assert.equal(continueQuery("mostrar gráfica", prev).needsDimension, true);
  assert.equal(continueQuery("", prev), null);
});

test("describePlan reads the plan back in Spanish", () => {
  assert.equal(describePlan({ op: "group", groupBy: "brand", filters: { status: "available" }, period: "month" }, INVENTORY[0]), "Activos por marca disponibles, registrados este mes");
});

import { drillPlan, presentationFor, resultToTsv, withoutChip } from "../universal/query/results.js";

test("results: presentation rules never force a chart the data cannot carry", () => {
  const groups = (n) => ({ kind: "groups", dimension: "brand", groups: Array.from({ length: n }, (_, i) => ({ key: `k${i}`, label: `L${i}`, count: n - i })), more: false });
  assert.equal(presentationFor({}, { kind: "number", total: 3 }).mode, "number");
  assert.equal(presentationFor({}, groups(5)).mode, "bar");
  assert.equal(presentationFor({}, groups(30)).mode, "table");
  assert.equal(presentationFor({ present: "pie" }, groups(5)).mode, "pie");
  const crowded = presentationFor({ present: "pie" }, groups(9));
  assert.equal(crowded.mode, "bar");
  assert.ok(crowded.note);
  assert.equal(presentationFor({ present: "table" }, groups(5)).mode, "table");
  assert.equal(presentationFor({}, { kind: "series", groups: [] }).mode, "line");
  assert.equal(presentationFor({}, { kind: "groups", duplicates: true, groups: [] }).mode, "table");
});

test("results: drill-down, chip removal and clipboard", () => {
  const plan = { v: 1, module: "runly.inventory", entity: "item", op: "group", groupBy: "brand", filters: { status: "available" }, present: "bar" };
  assert.deepEqual(drillPlan(plan, {}, { key: "b1", drill: { filters: { brandId: "b1" } } }), { v: 1, module: "runly.inventory", entity: "item", op: "list", filters: { status: "available", brandId: "b1" }, page: 1 });
  assert.equal(drillPlan(plan, {}, { key: null, drill: null }), null);
  assert.deepEqual(drillPlan({ ...plan, period: "year" }, {}, { drill: { filters: { createdFrom: "2026-02-01", createdTo: "2026-02-28" }, clearPeriod: true } }).period, undefined);
  assert.deepEqual(drillPlan(plan, {}, { drill: { filters: { serialNumber: "SN1" }, replace: true } }).filters, { serialNumber: "SN1" });
  assert.deepEqual(withoutChip({ ...plan, period: "month" }, { key: "createdFrom", period: true }).period, undefined);
  assert.deepEqual(withoutChip(plan, { key: "status" }).filters, {});
  assert.equal(resultToTsv({ kind: "groups", dimensionLabel: "Marca", groups: [{ label: "Cisco\tX", count: 2 }] }, INVENTORY[0]), "Marca\tActivos\nCisco X\t2");
});

import { admitFiles, columnStats, detectSerialColumn, recognizedIdentifiers, withHeader } from "../universal/query/attachments.js";

test("attachments: limits per file, count and total; serial column detection and stats", () => {
  const f = (name, size) => ({ name, size });
  const { accepted, rejected } = admitFiles([f("a.xlsx", 9e6)], [f("b.exe", 10), f("c.pdf", 11e6), f("d.csv", 0), f("e.pdf", 9e6), f("g.png", 5e6), f("h.txt", 1)]);
  assert.deepEqual(accepted.map((x) => x.name), ["e.pdf", "h.txt"]);
  assert.deepEqual(rejected.map((x) => x.reason), ["Formato no admitido.", "Supera 10 MB.", "El archivo está vacío.", "Entre todos superan 20 MB."]);
  const rows = [{ n: 2, c: ["Switch", "A-1", "FOC123"] }, { n: 3, c: ["Router", "A-2", " foc123 "] }, { n: 4, c: ["Laptop", "A-3", ""] }];
  assert.equal(detectSerialColumn(["Nombre", "No. de activo", "No. de serie"], rows), 2);
  assert.equal(detectSerialColumn(["Nombre", "Etiqueta", "Dato"], [{ n: 2, c: ["x", "", "SN001"] }, { n: 3, c: ["y", "", "SN002"] }]), 2);
  assert.deepEqual(columnStats(rows, 2), { rows: 3, empty: 1, repeated: 1, unique: 1 });
});

test("attachments: the header row can be moved or removed without reading the file again", () => {
  const sheet = { width: 2, rows: [{ n: 1, c: ["Reporte", ""] }, { n: 3, c: ["Nombre", "Serie"] }, { n: 4, c: ["Switch", "00123"] }] };
  assert.deepEqual(withHeader(sheet, 3), { headers: ["Nombre", "Serie"], rows: [sheet.rows[2]] });
  assert.deepEqual(withHeader(sheet, null).headers, ["Columna 1", "Columna 2"]);
  assert.equal(withHeader(sheet, null).rows.length, 3);
  assert.deepEqual(withHeader(sheet, 1).headers, ["Reporte", "Columna 2"]);
});

test("attachments: recognized text gives barcodes first, then identifier-like tokens", () => {
  const pages = [{ text: "Modelo C9200 Serie FOC1234X fecha 2026", codes: [{ format: "CODE_128", value: "FOC1234X" }, { format: "QR", value: "SN-00042" }] }];
  assert.deepEqual(recognizedIdentifiers(pages), ["FOC1234X", "SN-00042", "C9200"]);
});

test("Q4: other applications answer to their own words; a continuation never jumps applications", () => {
  assert.deepEqual(plan("vehículos en mantenimiento", SOURCES), { v: 1, module: "runly.fleet", entity: "vehicle", op: "list", filters: { status: "maintenance" } });
  assert.equal(plan("cuántos vehículos por tipo", SOURCES).groupBy, "type");
  assert.equal(plan("mis tareas vencidas", SOURCES).module, "runly.projects");
  assert.equal(plan("órdenes de compra sin factura", SOURCES).entity, "order");
  assert.equal(plan("cuántos equipos", SOURCES).module, "runly.inventory");
  const prev = plan("cuántos vehículos", SOURCES);
  assert.equal(continueQuery("mis tareas vencidas", prev, SOURCES), null);
  assert.equal(continueQuery("por marca", prev, SOURCES).plan.groupBy, "brand");
});

test("a property word before its value is a label, whatever it is called", () => {
  for (const text of ["cámaras con status alta", "cámaras con estado alta", "equipos con estatus alta"]) {
    assert.equal(plan(text).filters.adminStatus, "registered", text);
    assert.equal(plan(text).groupBy, undefined, text);
  }
  assert.deepEqual(plan("cámaras con condición nuevo").terms, ["camaras", "nuevo"]);
  assert.deepEqual(plan("cámaras with conditions descompuesto").terms, ["camaras", "descompuesto"]);
  assert.equal(plan("equipos tipo cámara").op, "list");
  assert.deepEqual(plan("equipos tipo cámara").terms, ["camara"]);
  assert.equal(plan("equipos por estado").groupBy, "status");
});

test("directQuery: a short count or grouping asked to MirAI needs no model", () => {
  const count = directQuery("cuántas laptops tenemos", SOURCES);
  assert.equal(count.plan.op, "count");
  assert.deepEqual(count.plan.terms, ["laptops"]);
  assert.equal(directQuery("equipos por marca", SOURCES).plan.op, "group");
  for (const text of ["cuántas laptops tenemos y cuál es la más vieja", "por qué hay tantas laptops", "explícame cuántas laptops hay", "dónde están las laptops", "hola", "cuáles laptops tenemos"]) {
    assert.equal(directQuery(text, SOURCES), null, text);
  }
});

test("copied tables never paste a formula into Excel", () => {
  const source = { noun: ["activo", "activos"], columns: [{ key: "name", label: "Activo" }, { key: "n", label: "N" }] };
  const tsv = resultToTsv({ kind: "list", rows: [{ name: "=HYPERLINK(\"http://x\")", n: -5 }, { name: "-cmd", n: "+1" }, { name: "@SUM(A1)", n: 3 }] }, source);
  assert.equal(tsv, "Activo\tN\n'=HYPERLINK(\"http://x\")\t-5\n'-cmd\t'+1\n'@SUM(A1)\t3");
});
