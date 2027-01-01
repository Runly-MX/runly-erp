import test from "node:test";
import assert from "node:assert/strict";
import { pruneList, sampleResponse, sampleRows } from "../listHelpers.js";

const ENTITY = {
  key: "equipo",
  fields: [
    { key: "nombre", label: "Nombre", type: "text" },
    { key: "estado", label: "Estado", type: "select", options: [{ value: "A", label: "Activo" }, { value: "B", label: "Baja" }] },
    { key: "vence", label: "Vence", type: "date" },
  ],
};

test("pruneList drops references to missing or mistyped fields", () => {
  const next = pruneList({
    primaryField: "nombre", statusField: "nombre", counters: "estado", imageField: "nombre",
    folders: { field: "estado" },
    columns: [{ field: "nombre" }, { field: "borrado" }],
    filters: ["borrado"],
    card: { facts: ["borrado"], footer: { start: "vence", end: "borrado" } },
    alerts: [
      { field: "vence", overdue: true, label: "a", unless: { field: "borrado", in: ["A"] } },
      { field: "nombre", overdue: true, label: "b" },
    ],
    defaultSort: { field: "borrado", direction: "asc" },
  }, ENTITY.fields);
  assert.deepEqual(next, {
    primaryField: "nombre", counters: "estado", columns: [{ field: "nombre" }],
    card: { footer: { start: "vence" } }, alerts: [{ field: "vence", overdue: true, label: "a" }],
  });
  assert.deepEqual(pruneList({}, ENTITY.fields), {});
});

test("sample rows vary and counts ignore their own filter", () => {
  const rows = sampleRows(ENTITY, [ENTITY]);
  assert.equal(new Set(rows.map((row) => row.estado)).size, 2);
  assert.ok(new Set(rows.map((row) => row.vence)).size > 3);
  const response = sampleResponse("/x/equipos?page=1&pageSize=20&estado=A", ENTITY, [ENTITY], rows);
  assert.equal(response.data.length, 3);
  assert.deepEqual(response.meta.counts, { A: 3, B: 3 });
});
