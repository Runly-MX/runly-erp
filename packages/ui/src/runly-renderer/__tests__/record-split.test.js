import test from "node:test";
import assert from "node:assert/strict";
import { buildListRow, fitsSplit, neighbourIndex } from "../record-split.js";

test("split fits from 1180px of content", () => {
  assert.equal(fitsSplit(1179), false);
  assert.equal(fitsSplit(1180), true);
});

test("arrows move between rows without leaving the list", () => {
  assert.equal(neighbourIndex(-1, "ArrowDown", 3), 0);
  assert.equal(neighbourIndex(-1, "ArrowUp", 3), null);
  assert.equal(neighbourIndex(0, "ArrowUp", 3), 0);
  assert.equal(neighbourIndex(2, "ArrowDown", 3), 2);
  assert.equal(neighbourIndex(1, "Enter", 3), null);
  assert.equal(neighbourIndex(0, "ArrowDown", 0), null);
});

test("list row takes title, subtitle, status and first alert from the blueprint", () => {
  const columns = [
    { field: "name", label: "Nombre", isLink: true },
    { field: "status", label: "Estado", type: "select", options: [{ value: "active", label: "Activo" }] },
  ];
  const schema = {
    card: { subtitleFields: ["brand", "model"] },
    alerts: [{ field: "driver_id", blank: true, label: "Sin conductor" }, { field: "insurance", equals: "expired", label: "Póliza vencida" }],
  };
  const row = buildListRow({ id: "1", name: "Unidad 4", brand: "Nissan", model: "NP300", status: "active", driver_id: null, insurance: "expired" }, columns, schema);
  assert.equal(row.title, "Unidad 4");
  assert.equal(row.subtitle, "Nissan NP300");
  assert.equal(row.statusLabel, "Activo");
  assert.equal(row.alert.label, "Sin conductor");
  assert.equal(row.moreAlerts, 1);
});
