import assert from "node:assert/strict";
import { test } from "node:test";
import { joinFields, resolveAlerts, statusColor } from "../record-summary.js";
import { pickCardColumns } from "../table-card-columns.js";

test("resolveAlerts matches equals, in and blank, and ignores unsent fields", () => {
  const rules = [
    { field: "insurance.status", equals: "expired", label: "Póliza vencida", tone: "bad" },
    { field: "status", in: ["maintenance"], label: "En taller" },
    { field: "driver_id", blank: true, label: "Sin conductor", tone: "nope" },
    { field: "missing", blank: true, label: "No enviado" },
    { field: "plate", blank: true, label: "Sin placa" },
  ];
  const row = { insurance: { status: "expired" }, status: "maintenance", driver_id: null, plate: "  " };
  assert.deepEqual(resolveAlerts(rules, row), [
    { label: "Póliza vencida", tone: "bad" },
    { label: "En taller", tone: "warn" },
    { label: "Sin conductor", tone: "warn" },
    { label: "Sin placa", tone: "warn" },
  ]);
  assert.deepEqual(resolveAlerts(rules, { driver_id: 0, plate: false }), []);
  assert.deepEqual(resolveAlerts(undefined, row), []);
});

test("joinFields skips empty values", () => {
  assert.equal(joinFields({ brand: "Nissan", model: "", year: 2024, a: { b: "x" } }, ["brand", "model", "year", "a.b"]), "Nissan 2024 x");
  assert.equal(joinFields({}, ["brand"]), "");
  assert.equal(joinFields({}, undefined), "");
});

test("statusColor prefers the option colour, then known values, then the option accent", () => {
  const column = { options: [{ value: "active", color: "#111111" }, { value: "sold" }] };
  assert.equal(statusColor(column, "active"), "#111111");
  assert.equal(statusColor({}, "Expired"), "#dc2626");
  assert.match(statusColor(column, "sold"), /^#/);
  assert.equal(statusColor({}, "sold"), null);
});

test("pickCardColumns: card keys read hidden columns and never repeat a field", () => {
  const col = (field, extra = {}) => ({ key: field, field, ...extra });
  const all = ["name", "status", "brand", "a", "b", "c", "d", "e", "driver", "plate"].map((f) => col(f, { isLink: f === "name" }));
  const alerts = col("alerts", { type: "alerts" });
  const visible = [alerts, all[0], all[1], all[2]];
  const card = { subtitleFields: ["brand"], facts: ["name", "brand", "driver", "a", "b", "c", "d", "e"], footer: { start: "driver", end: "plate" } };
  const picked = pickCardColumns(visible, null, null, { card, allColumns: all });
  assert.equal(picked.primary.field, "name");
  assert.deepEqual(picked.details.map((c) => c.field), ["a", "b", "c", "d"]);
  assert.equal(picked.footerStart.field, "driver");
  assert.equal(picked.footerEnd.field, "plate");
  // Without card keys: the remaining visible columns, alerts excluded.
  assert.deepEqual(pickCardColumns(visible).details.map((c) => c.field), ["brand"]);
});
