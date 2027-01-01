import assert from "node:assert/strict";
import { test } from "node:test";
import { daysUntil, joinFields, resolveAlerts, resolveRecordIcon, statusColor } from "../record-summary.js";
import { pickCardColumns } from "../table-card-columns.js";

test("resolveAlerts returns detail and a resolved action", () => {
  const rule = (action) => [{ field: "x", blank: true, label: "L", detail: "D", action }];
  assert.deepEqual(resolveAlerts(rule({ label: "Ver", hrefTemplate: "/a/:id" }), { id: "1", x: null })[0].action, { label: "Ver", href: "/a/1" });
  assert.equal("action" in resolveAlerts(rule({ label: "Ver", hrefTemplate: "/a/:other" }), { x: null })[0], false);
  assert.deepEqual(resolveAlerts(rule({ label: "Editar", edit: true }), { x: null })[0], { label: "L", tone: "warn", covers: ["x"], detail: "D", action: { label: "Editar", edit: true } });
});

test("resolveRecordIcon reads a name or a field map without accents or case", () => {
  const config = { field: "type", map: [["camion", "Truck"], ["moto", "Bike"]], fallback: "Car" };
  assert.equal(resolveRecordIcon("Package", {}), "Package");
  assert.equal(resolveRecordIcon(config, { type: "CAMIÓN de carga" }), "Truck");
  assert.equal(resolveRecordIcon(config, { type: "Sedán" }), "Car");
  assert.equal(resolveRecordIcon(undefined, {}), null);
});

test("resolveAlerts matches equals, in and blank, and ignores unsent fields", () => {
  const rules = [
    { field: "insurance.status", equals: "expired", label: "Póliza vencida", tone: "bad" },
    { field: "status", in: ["maintenance"], label: "En taller" },
    { field: "driver_id", blank: true, label: "Sin conductor", tone: "nope" },
    { field: "missing", blank: true, label: "No enviado" },
    { field: "plate", blank: true, label: "Sin placa" },
  ];
  const row = { insurance: { status: "expired" }, status: "maintenance", driver_id: null, plate: "  " };
  assert.deepEqual(resolveAlerts(rules, row).map(({ covers, ...alert }) => alert), [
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

test("statusColor reads true/false states through their label", () => {
  const column = { options: [{ value: true, label: "Activo" }, { value: false, label: "Inactivo" }] };
  assert.equal(statusColor(column, true), "#059669");
  assert.equal(statusColor(column, false), "#64748b");
});

test("date alerts compare calendar days and skip the states they exclude", () => {
  assert.equal(daysUntil("2027-01-10T00:00:00.000Z", "2027-01-10"), 0);
  assert.equal(daysUntil("2027-01-09", "2027-01-10"), -1);
  assert.equal(daysUntil("nada", "2027-01-10"), null);
  const far = "2999-01-01";
  const past = "2001-01-01";
  const overdue = [{ field: "due", overdue: true, label: "Vencida", tone: "bad", unless: { field: "status", in: ["paid"] } }];
  assert.equal(resolveAlerts(overdue, { due: past, status: "open" }).length, 1);
  assert.equal(resolveAlerts(overdue, { due: past, status: "paid" }).length, 0);
  assert.equal(resolveAlerts(overdue, { due: far }).length, 0);
  const soon = [{ field: "due", dueWithin: 7, label: "Por vencer" }];
  assert.equal(resolveAlerts(soon, { due: new Date().toISOString() }).length, 1);
  for (const due of [past, far, null]) assert.equal(resolveAlerts(soon, { due }).length, 0);
});
