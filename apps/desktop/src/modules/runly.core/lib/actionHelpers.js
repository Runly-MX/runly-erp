// Module Builder — helpers of the action designer. Pure: they reuse the compiler's own validation
// (validateEntityActions) and the shared expression engine, so what the designer accepts is exactly
// what publishing and the server accept.
import { analyzeExpression, parseExpression, ExpressionError } from "@runly/module-engine/browser";
import { actionKind, contextTypes, requiredPermissions, validateEntityActions } from "@runly/module-compiler/browser";

export const PLACEMENT_LABELS = { row: "Menú de cada fila", detail: "Encabezado del registro", bulk: "Barra de selección múltiple", toolbar: "Barra de la lista (crear)" };
export const VARIANT_LABELS = { primary: "Principal", secondary: "Secundaria", outline: "Contorno", destructive: "Destructiva", ghost: "Discreta" };
export const OP_LABELS = {
  update: "Cambiar campos", transition: "Cambiar estado", setEnabled: "Activar o desactivar", delete: "Eliminar (desactivar)", create: "Crear un registro", automation: "Iniciar una automatización",
  openForm: "Abrir formulario", openRecord: "Abrir el registro", openView: "Abrir otra vista", navigate: "Ir a una ruta del módulo", message: "Mostrar un mensaje", refresh: "Actualizar la vista",
};
export const BUSINESS_STEP_OPS = ["update", "transition", "setEnabled", "delete", "create", "automation"];
export const PRESENTATION_STEP_OPS = ["openForm", "openRecord", "openView", "navigate", "message", "refresh"];

export function newAction(entity, existing = []) {
  let key = "accion";
  for (let i = 2; existing.some((item) => item.key === key); i++) key = `accion_${i}`;
  return { key, label: "", variant: "secondary", placements: ["row"], steps: [{ op: "update", set: {} }], _entity: entity?.key };
}

export function newStep(op, entity) {
  switch (op) {
    case "update": return { op, set: {} };
    case "transition": return { op, field: (entity?.fields ?? []).find((f) => f.type === "select")?.key ?? "", from: [], to: "" };
    case "setEnabled": return { op, enabled: false };
    case "create": return { op, entity: "", set: {} };
    case "automation": return { op, key: "" };
    case "openForm": return { op, mode: "edit" };
    case "navigate": return { op, path: "" };
    case "message": return { op, text: "", tone: "success" };
    default: return { op };
  }
}

// Fields an expression of the action can read, as the pickers list them.
export function contextFields(entity, action, { withParams = false } = {}) {
  const base = (entity?.fields ?? []).filter((field) => !["file", "json", "multiselect"].includes(field.type)).map((field) => ({ key: field.key, label: field.label, type: field.type === "relation" ? "text" : field.type }));
  const system = [
    ["record_id", "Id del registro", "text"], ["user_name", "Usuario actual", "text"], ["user_id", "Id del usuario", "text"], ["user_is_admin", "El usuario es administrador", "boolean"],
    ["company_id", "Empresa", "text"], ["today", "Hoy", "date"], ["selected_count", "Registros seleccionados", "number"],
  ].map(([key, label, type]) => ({ key, label, type }));
  const params = withParams ? (action?.params ?? []).map((param) => ({ key: `param_${param.key}`, label: `Dato: ${param.label || param.key}`, type: ["number", "decimal"].includes(param.type) ? "number" : param.type === "boolean" ? "boolean" : param.type === "date" ? "date" : "text" })) : [];
  return [...base, ...system, ...params];
}

// Same result shape as checkFormula: { ok, empty, error: { message, position }, type, dependencies, tree }.
export function checkActionExpression({ source, entity, action, expected, withParams = false, optional = false }) {
  if (!String(source ?? "").trim()) return optional ? { ok: true, empty: true, dependencies: [] } : { ok: false, dependencies: [], empty: true, error: { message: "Falta la expresión." } };
  try {
    const tree = parseExpression(source);
    const { type, dependencies } = analyzeExpression(tree, { fields: contextTypes(entity, action, { withParams }) });
    if (expected && type !== "any" && type !== expected) return { ok: false, tree, dependencies, error: { message: `Devuelve ${type} y se esperaba ${expected}.` } };
    return { ok: true, tree, type, dependencies };
  } catch (error) {
    if (error instanceof ExpressionError) return { ok: false, dependencies: [], error: { message: error.message, position: error.position } };
    throw error;
  }
}

function permissionKeysOf(definition) {
  const slug = String(definition.key ?? "").split(".").pop();
  const generated = (definition.entities ?? []).flatMap((entity) => ["read", "create", "update", "delete"].map((action) => `${slug}.${entity.key}.${action}`));
  return new Set([...generated, ...(definition.permissions ?? []).map((permission) => permission.key)]);
}

export function viewKeysOf(definition) {
  const slug = String(definition.key ?? "").split(".").pop();
  return new Set([...(definition.views ?? []).map((view) => view.key), ...(definition.entities ?? []).flatMap((entity) => ["table", "form", "detail", "page"].map((kind) => `${slug}.${entity.key}.${kind}`))]);
}

// Diagnostics of one draft action (index -1 = new) against the whole definition.
export function validateDraftAction(definition, entityKey, draft, index) {
  const entity = (definition.entities ?? []).find((item) => item.key === entityKey);
  const { _entity, ...clean } = draft;
  const others = (entity?.actions ?? []).filter((_, i) => i !== index);
  const actions = index >= 0 ? entity.actions.map((a, i) => (i === index ? clean : a)) : [...others, clean];
  const at = index >= 0 ? index : actions.length - 1;
  const errors = [];
  validateEntityActions({ ...entity, actions }, "e", errors, { entities: definition.entities, definition, permissionKeys: permissionKeysOf(definition), viewKeys: viewKeysOf(definition) });
  return errors.filter((error) => error.path.startsWith(`e.actions[${at}]`)).map((error) => ({ ...error, path: error.path.replace(`e.actions[${at}]`, "").replace(/^\./, "") }));
}

// A plain-language summary of what the button does and what it needs (the preview in the designer).
export function describeAction(action, definition, entityKey) {
  const slug = String(definition.key ?? "").split(".").pop();
  const entity = (definition.entities ?? []).find((item) => item.key === entityKey);
  const lines = [];
  if ((action.params ?? []).length) lines.push(`Pide: ${action.params.map((param) => param.label || param.key).join(", ")}.`);
  if (action.confirm) lines.push(`Pide confirmación${action.confirm.destructive ? " (destructiva)" : ""}.`);
  for (const step of action.steps ?? []) {
    const target = (definition.entities ?? []).find((item) => item.key === step.entity);
    const text = {
      update: `Cambia ${Object.keys(step.set ?? {}).map((key) => entity?.fields?.find((f) => f.key === key)?.label ?? key).join(", ") || "campos"}.`,
      transition: `Cambia ${step.field || "el estado"}${step.from?.length ? ` de ${step.from.join(" / ")}` : ""} a ${step.to || "…"}.`,
      setEnabled: step.enabled ? "Activa el registro." : "Desactiva el registro.", delete: "Elimina (desactiva) el registro.",
      create: `Crea un registro de ${target?.label ?? (step.entity || "…")}.`, automation: `Inicia la automatización ${step.key || "…"}.`,
      openForm: step.mode === "create" ? "Abre el formulario de alta." : "Abre el formulario de edición.", openRecord: "Abre el detalle.", openView: `Abre la vista ${step.view || "…"}.`,
      navigate: `Va a ${step.path || "…"}.`, message: `Muestra «${step.text || "…"}».`, refresh: "Actualiza la vista.",
    }[step.op];
    if (text) lines.push(text);
  }
  if (actionKind(action) === "business" && (action.placements ?? []).includes("bulk")) lines.push(`En selección: hasta ${action.bulk?.max ?? 50} registros, ${action.bulk?.mode === "atomic" ? "todo o nada" : "con resultado por registro"}.`);
  const permissions = actionKind(action) === "business" ? requiredPermissions(action, slug, entityKey).filter((key) => !key.endsWith(".read")) : [];
  return { lines, permissions };
}
