import test from "node:test";
import assert from "node:assert/strict";
import { checkActionExpression, contextFields, describeAction, newAction, validateDraftAction } from "../actionHelpers.js";

const definition = {
  key: "custom.demo", automations: [],
  entities: [{
    key: "orden", label: "Orden", softDelete: true,
    fields: [{ key: "estado", label: "Estado", type: "select", options: [{ value: "a" }, { value: "b" }] }, { key: "total", label: "Total", type: "decimal" }, { key: "nota", label: "Nota", type: "text" }],
    actions: [],
  }],
};
const entity = definition.entities[0];

test("expressions are checked against the action context (fields, user, parameters)", () => {
  const action = { params: [{ key: "motivo", label: "Motivo", type: "text" }] };
  assert.equal(checkActionExpression({ source: 'estado == "a" AND user_is_admin', entity, action, expected: "boolean" }).ok, true);
  assert.equal(checkActionExpression({ source: "param_motivo", entity, action, withParams: true, expected: "text" }).ok, true);
  assert.equal(checkActionExpression({ source: "param_motivo", entity, action }).ok, false, "parameters do not exist in conditions");
  assert.equal(checkActionExpression({ source: "secreto > 1", entity, action }).ok, false);
  assert.equal(checkActionExpression({ source: "total + 1", entity, action, expected: "boolean" }).ok, false);
  assert.equal(checkActionExpression({ source: "", entity, action, optional: true }).ok, true);
  assert.ok(contextFields(entity, action, { withParams: true }).some((field) => field.key === "param_motivo"));
});

test("draft actions are validated with the compiler's rules, reported relative to the action", () => {
  const draft = { ...newAction(entity), label: "Aprobar", steps: [{ op: "update", set: { nota: "param_x" } }] };
  const errors = validateDraftAction(definition, "orden", draft, -1);
  assert.ok(errors.some((e) => e.path === "steps[0].set.nota" && e.code === "EXPR_UNKNOWN_FIELD"));
  const fixed = { ...draft, steps: [{ op: "update", set: { nota: 'user_name' } }] };
  assert.deepEqual(validateDraftAction(definition, "orden", fixed, -1), []);
  assert.ok(validateDraftAction(definition, "orden", { ...fixed, placements: [] }, -1).some((e) => e.path === "placements"));
});

test("the preview summary says what is asked, done and required", () => {
  const action = { key: "k", label: "Rechazar", placements: ["row", "bulk"], params: [{ key: "m", label: "Motivo", type: "text" }], confirm: { destructive: true }, steps: [{ op: "transition", field: "estado", from: ["a"], to: "b" }], bulk: { mode: "atomic", max: 10 } };
  const { lines, permissions } = describeAction(action, definition, "orden");
  assert.deepEqual(lines, ["Pide: Motivo.", "Pide confirmación (destructiva).", "Cambia estado de a a b.", "En selección: hasta 10 registros, todo o nada."]);
  assert.deepEqual(permissions, ["demo.orden.update"]);
});
