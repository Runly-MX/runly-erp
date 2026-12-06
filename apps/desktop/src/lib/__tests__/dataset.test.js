import test from "node:test";
import assert from "node:assert/strict";
import { buildDataset, compareDatasets, describe, parseDate, parseNumber, parseQuestion, resultTable, run, scopeNote, setColumn, toCsv } from "../universal/data/dataset.js";

const sheet = (headers, table, extra = {}) => buildDataset({ name: "t", headers, rows: table.map((c, i) => ({ n: i + 2, c })), ...extra });
const people = () => sheet(
  ["Folio", "Nombre", "Departamento", "Estado", "Monto", "Fecha"],
  [
    ["00123", "Ana", "Ventas", "Activo", "1,200.50", "2024-03-05"],
    ["00124", "Luis", "Ventas", "Pendiente", "800", "2024-03-20"],
    ["00125", "Eva", "Soporte", "Activo", "", "2024-04-01"],
    ["00125", "Eva M", "Soporte", "activo", "300", "2024-04-02"],
    ["00127", "Pablo", "", "Pendiente", "99.5", "2024-05-09"],
  ],
);

test("identifiers keep zeros and are not treated as quantities", () => {
  const ds = people();
  assert.equal(ds.columns[0].type, "id");
  assert.equal(ds.rows[0][0], "00123");
  assert.equal(run(ds, { op: "sum", col: 0, filters: [] }).kind, "blocked");
  const long = sheet(["Cuenta"], [["123456789012345678"], ["123456789012345679"]]);
  assert.equal(long.columns[0].type, "id");
  assert.equal(long.rows[0][0], "123456789012345678");
});

test("numbers: es-MX reading, ambiguity blocks until confirmed", () => {
  assert.equal(parseNumber("$1,200.50").value, 1200.5);
  assert.equal(parseNumber("1.234,56").value, 1234.56);
  assert.equal(parseNumber("1,234").ambiguous, true);
  assert.equal(parseNumber("1,234", "mx").value, 1234);
  assert.equal(parseNumber("1,234", "eu").value, 1.234);
  const ds = sheet(["Importe"], [["1,234"], ["2,500"], ["3"]]);
  assert.equal(ds.columns[0].ambiguous, true);
  assert.equal(run(ds, { op: "sum", col: 0, filters: [] }).kind, "blocked");
  const ok = setColumn(ds, 0, { type: "number", format: "mx" });
  assert.equal(run(ok, { op: "sum", col: 0, filters: [] }).value, 3737);
});

test("dates: ISO exact, dd/mm vs mm/dd only when something decides", () => {
  assert.deepEqual(parseDate("2024-03-05"), { y: 2024, m: 3, d: 5, ambiguous: false });
  assert.equal(parseDate("05/03/2024").ambiguous, true);
  assert.equal(parseDate("25/03/2024").m, 3);
  assert.equal(parseDate("03/25/2024").d, 25);
  assert.equal(parseDate("05/03/2024", "mdy").m, 5);
});

test("operations: count, unique, empty, duplicates, measures, group", () => {
  const ds = people();
  assert.equal(run(ds, { op: "count", filters: [] }).value, 5);
  assert.equal(run(ds, { op: "unique", col: 3, filters: [] }).value, 2);
  assert.equal(run(ds, { op: "empty", col: 4, filters: [] }).value, 1);
  const dup = run(ds, { op: "duplicates", col: 0, filters: [] });
  assert.equal(dup.value, 1);
  assert.equal(dup.groups[0].value, "00125");
  assert.equal(run(ds, { op: "sum", col: 4, filters: [] }).value, 2400);
  assert.equal(run(ds, { op: "avg", col: 4, filters: [] }).value, 2400 / 4);
  assert.equal(run(ds, { op: "max", col: 5, filters: [] }).value, "2024-05-09");
  const g = run(ds, { op: "group", by: 2, measure: "sum", col: 4, filters: [] });
  assert.deepEqual(g.groups.map((x) => [x.label, x.value]), [["Ventas", 2000.5], ["Soporte", 300], ["(vacío)", 99.5]]);
  assert.equal(run(ds, { op: "group", by: 3, measure: "count", filters: [] }).groups.find((x) => x.label === "Activo").count, 3);
});

test("filters, search and sort (empty values last, numbers numerically)", () => {
  const ds = people();
  assert.equal(run(ds, { op: "count", filters: [{ col: 3, mode: "eq", value: "ACTIVO" }] }).value, 3);
  assert.equal(run(ds, { op: "rows", search: "pablo", filters: [] }).rows.length, 1);
  const r = run(ds, { op: "rows", sort: { col: 4, dir: "desc" }, filters: [] });
  assert.deepEqual(r.rows.map((i) => ds.rows[i][1]), ["Ana", "Luis", "Eva M", "Pablo", "Eva"]);
});

test("a truncated sheet never presents its figures as complete", () => {
  const ds = sheet(["A"], [["1"], ["2"]], { truncated: true });
  const out = run(ds, { op: "count", filters: [] });
  assert.equal(out.complete, false);
  assert.match(scopeNote(ds, out), /primeras 2 filas/);
  assert.equal(scopeNote(people(), run(people(), { op: "count", filters: [] })), null);
});

test("questions in Spanish and follow-ups", () => {
  const ds = people();
  assert.equal(parseQuestion("cuántos registros hay", ds).plan.op, "count");
  assert.deepEqual(parseQuestion("valores repetidos en folio", ds).plan, { op: "duplicates", col: 0, filters: [] });
  const sum = parseQuestion("suma de monto por departamento", ds).plan;
  assert.deepEqual([sum.op, sum.by, sum.col, sum.measure], ["group", 2, 4, "sum"]);
  const first = parseQuestion("agrupa por departamento", ds);
  assert.equal(first.plan.by, 2);
  const follow = parseQuestion("solo Pendiente", ds, first.plan);
  assert.equal(follow.plan.op, "group");
  assert.deepEqual(follow.plan.filters, [{ col: 3, mode: "eq", value: "Pendiente" }]);
  assert.deepEqual(parseQuestion("quita los filtros", ds, follow.plan).plan.filters, []);
  assert.equal(parseQuestion("buenos días", ds), null);
  assert.match(describe(ds, follow.plan), /Estado» = «Pendiente/);
});

test("comparison: matches, missing, extra, duplicates and field differences", () => {
  const A = sheet(["Serie", "Responsable"], [["A1", "Ana"], ["A2", "Luis"], ["A3", "Eva"], ["a3", "Eva"], ["", "x"]]);
  const B = sheet(["Serial", "Asignado"], [["a1", "ana"], ["A2", "Luisa"], ["B9", "Zoe"]]);
  const c = compareDatasets(A, B, { keysA: [0], keysB: [0], fields: [{ a: 1, b: 1 }] });
  assert.equal(c.matches.length, 2);
  assert.equal(c.different.length, 1);
  assert.equal(c.different[0].diffs[0].valueB, "Luisa");
  assert.deepEqual(c.onlyA.map((i) => A.rows[i][0]), ["A3"]);
  assert.deepEqual(c.onlyB.map((i) => B.rows[i][0]), ["B9"]);
  assert.equal(c.duplicatesA.length, 1);
  assert.equal(c.emptyA.length, 1);
  assert.equal(c.complete, true);
});

test("export keeps text as shown and escapes", () => {
  const ds = people();
  const t = resultTable(ds, run(ds, { op: "rows", limit: 1, filters: [] }));
  const csv = toCsv(t.header, [["00123", 'a "b", c']]);
  assert.ok(csv.includes("\r\n00123,"));
  assert.ok(csv.includes('"a ""b"", c"'));
});

import { contextKey, lookupValues } from "../universal/data/context.js";

test("context key changes with company, person or permissions", () => {
  const a = contextKey({ companyId: "c1", userId: "u1", permissions: ["x.read", "y.read"] });
  assert.equal(a, contextKey({ companyId: "c1", userId: "u1", permissions: ["y.read", "x.read"] }));
  assert.notEqual(a, contextKey({ companyId: "c2", userId: "u1", permissions: ["x.read", "y.read"] }));
  assert.notEqual(a, contextKey({ companyId: "c1", userId: "u2", permissions: ["x.read", "y.read"] }));
  assert.notEqual(a, contextKey({ companyId: "c1", userId: "u1", permissions: ["x.read"] }));
});

test("lookup values are distinct, non-empty and capped", () => {
  const ds = sheet(["S"], [["A1"], ["a1"], [""], ["B2"], ["C3"]]);
  assert.deepEqual(lookupValues(ds, 0, 2), { values: ["A1", "B2"], more: 1 });
});

test("'ver filas' returns to the rows", () => {
  const ds = people();
  const g = parseQuestion("agrupa por departamento", ds).plan;
  assert.equal(parseQuestion("ver filas", ds, g).plan.op, "rows");
});
