import test from "node:test";
import assert from "node:assert/strict";
import { renameField } from "../fieldRename.js";

const definition = {
  entities: [
    {
      key: "orden",
      fields: [
        { key: "cantidad", type: "number" }, { key: "precio", type: "decimal" },
        { key: "total", type: "formula", resultType: "number", expression: 'IF(cantidad > 0, cantidad * precio, 0) & "cantidad"', formula: { version: 1, tree: {} } },
      ],
      checks: [{ key: "c", expression: "cantidad >= 0", message: "m", tree: {} }],
      uniques: [{ name: "u", fields: ["cantidad", "precio"] }],
    },
    { key: "linea", fields: [{ key: "orden", type: "relation", targetEntity: "orden" }, { key: "horas", type: "decimal" }, { key: "suma", type: "rollup", rollup: { entity: "orden", field: "cantidad", source: "precio", aggregate: "sum" } }] },
    { key: "proyecto", fields: [{ key: "total", type: "rollup", rollup: { entity: "orden", field: "cantidad", source: "cantidad", aggregate: "sum" } }] },
  ],
  views: [],
};

test("renaming a field rewrites formulas, rules, unique constraints and rollups that read it", () => {
  const next = renameField(definition, "orden", "cantidad", "unidades");
  const orden = next.entities[0];
  assert.equal(orden.fields[2].expression, 'IF(unidades > 0, unidades * precio, 0) & "cantidad"');
  assert.equal(orden.fields[2].formula, undefined, "the derived tree is dropped so the server re-derives it");
  assert.equal(orden.checks[0].expression, "unidades >= 0");
  assert.deepEqual(orden.uniques[0].fields, ["unidades", "precio"]);
  assert.deepEqual(next.entities[2].fields[0].rollup, { entity: "orden", field: "unidades", source: "unidades", aggregate: "sum" });
  assert.equal(next.entities[1].fields[2].rollup.field, "unidades");
});

test("renaming a field rewrites the actions that read or write it", () => {
  const def = {
    entities: [
      { key: "orden", fields: [{ key: "estado", type: "select" }, { key: "nota", type: "text" }], actions: [{
        key: "a", label: "A", placements: ["row"], visibleWhen: 'estado == "x"', success: "Orden {{estado}} lista", confirm: { message: "¿{{estado}}?" },
        steps: [{ op: "transition", field: "estado", to: "y" }, { op: "update", set: { nota: 'estado & "!"' } }, { op: "create", entity: "linea", set: { estado: "estado" } }, { op: "message", text: "{{estado}}" }],
      }] },
      { key: "linea", fields: [{ key: "estado", type: "text" }], actions: [{ key: "b", label: "B", placements: ["row"], steps: [{ op: "create", entity: "orden", set: { estado: '"n"' } }] }] },
    ],
    views: [],
  };
  const next = renameField(def, "orden", "estado", "fase");
  const a = next.entities[0].actions[0];
  assert.equal(a.visibleWhen, 'fase == "x"');
  assert.equal(a.success, "Orden {{fase}} lista");
  assert.equal(a.confirm.message, "¿{{fase}}?");
  assert.equal(a.steps[0].field, "fase");
  assert.deepEqual(a.steps[1].set, { nota: 'fase & "!"' });
  assert.deepEqual(a.steps[2].set, { estado: "fase" }, "the key belongs to the other entity, the value reads this one");
  assert.equal(a.steps[3].text, "{{fase}}");
  assert.deepEqual(next.entities[1].actions[0].steps[0].set, { fase: '"n"' }, "another entity's action that writes this field");
});
