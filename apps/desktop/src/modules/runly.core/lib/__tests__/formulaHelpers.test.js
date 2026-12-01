import test from "node:test";
import assert from "node:assert/strict";
import { checkFormula, previewFormula, renameInSource, fieldUsages, formatPreviewValue } from "../formulaHelpers.js";

const entity = {
  key: "orden",
  fields: [
    { key: "cantidad", label: "Cantidad", type: "number" },
    { key: "precio", label: "Precio", type: "decimal" },
    { key: "nombre", label: "Nombre", type: "text" },
    { key: "subtotal", label: "Subtotal", type: "formula", resultType: "number", expression: "cantidad * precio" },
  ],
  checks: [{ key: "positiva", expression: "cantidad >= 0", message: "x" }],
  uniques: [{ name: "u", fields: ["nombre"] }],
};

test("checkFormula accepts valid text and reports dependencies and type", () => {
  const result = checkFormula({ source: "subtotal * 1.16", resultType: "number", entity, fieldKey: "total" });
  assert.equal(result.ok, true);
  assert.equal(result.type, "number");
  assert.deepEqual(result.dependencies, ["subtotal"]);
});

test("checkFormula explains syntax, unknown field, type, result and cycle errors", () => {
  const msg = (source, resultType = "number", fieldKey = "total") => checkFormula({ source, resultType, entity, fieldKey }).error?.message;
  assert.match(msg("cantidad +"), /inesperada|esperaba|No se esperaba/);
  assert.match(msg("zzz * 2"), /Campo desconocido/);
  assert.match(msg("nombre + 1"), /esperaba/);
  assert.match(msg("nombre"), /declara/);
  assert.match(msg("total + 1", "number", "total"), /referencia a sí mismo/);
  assert.equal(checkFormula({ source: "", resultType: "number", entity }).empty, true);
  assert.equal(typeof checkFormula({ source: "1 +", resultType: "number", entity }).error.position, "number");
});

test("a formula cannot create a cycle through another formula", () => {
  const cyclic = { ...entity, fields: [...entity.fields.filter((f) => f.key !== "subtotal"), { key: "subtotal", label: "S", type: "formula", resultType: "number", expression: "total + 1" }] };
  const result = checkFormula({ source: "subtotal + 1", resultType: "number", entity: cyclic, fieldKey: "total" });
  assert.equal(result.ok, false);
  assert.match(result.error.message, /circular/);
});

test("previewFormula computes with sample values and the engine's rounding", () => {
  const tree = checkFormula({ source: "cantidad * precio", resultType: "number", entity, fieldKey: "total" }).tree;
  assert.deepEqual(previewFormula({ tree, resultType: "number", entity, fieldKey: "total" }), { ok: true, value: 102 });
  assert.equal(previewFormula({ tree, resultType: "number", entity, fieldKey: "total", sample: { cantidad: 3, precio: 19.99 } }).value, 59.97);
  assert.equal(formatPreviewValue(true, "boolean"), "Sí");
  assert.equal(formatPreviewValue(null, "number"), "(vacío)");
});

test("renameInSource renames identifiers only (not strings or functions)", () => {
  assert.equal(renameInSource('IF(cantidad > 1, "cantidad", cantidad * 2)', "cantidad", "unidades"), 'IF(unidades > 1, "cantidad", unidades * 2)');
  assert.equal(renameInSource("ROUND(round2 * 1)", "ROUND", "x"), "ROUND(round2 * 1)");
});

test("fieldUsages lists formulas, rules and constraints that read a field", () => {
  const definition = { entities: [entity, { key: "tarea", fields: [{ key: "r", label: "Horas", type: "rollup", rollup: { entity: "orden", field: "cantidad", source: "precio", aggregate: "sum" } }] }] };
  assert.deepEqual(fieldUsages(definition, "orden", "cantidad"), ["fórmula «Subtotal»", "regla «positiva»", "resumen «Horas»"]);
  assert.deepEqual(fieldUsages(definition, "orden", "nombre"), ["restricción «u»"]);
});
