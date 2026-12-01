// Module Builder — helpers of the formula designer. Pure functions (no React): the same
// expression engine the server evaluates with (@runly/module-engine) checks the text here, so
// what the designer accepts is what publishing accepts.
import {
  ExpressionError, analyzeExpression, analyzeFormulaFields, computeFormulaFields, evaluateExpression, expressionDependencies,
  fieldTypeMap, parseExpression, FIELD_EXPRESSION_TYPE,
} from "@runly/module-engine/browser";

export const RESULT_TYPES = [
  { value: "number", label: "Número" },
  { value: "text", label: "Texto" },
  { value: "boolean", label: "Sí/No" },
  { value: "date", label: "Fecha" },
];
export const RESULT_TYPE_LABELS = Object.fromEntries(RESULT_TYPES.map((item) => [item.value, item.label.toLowerCase()]));

// Fields a formula can read: simple values, other formulas and rollups (never relations or files).
export const isFormulaSource = (field) => Boolean(FIELD_EXPRESSION_TYPE[field.type]) || field.type === "formula" || field.type === "rollup";

export const FUNCTION_GROUPS = [
  { label: "Lógica", items: [
    { name: "IF", insert: "IF(, , )", caret: 3, text: "IF(condición, si es cierto, si no)", help: "Elige entre dos valores según una condición." },
    { name: "AND", insert: "AND(, )", caret: 4, text: "AND(a, b)", help: "Cierto si todas las condiciones lo son (también: a AND b)." },
    { name: "OR", insert: "OR(, )", caret: 3, text: "OR(a, b)", help: "Cierto si alguna condición lo es (también: a OR b)." },
    { name: "NOT", insert: "NOT()", caret: 4, text: "NOT(a)", help: "Invierte una condición." },
    { name: "COALESCE", insert: "COALESCE(, )", caret: 9, text: "COALESCE(a, b)", help: "El primer valor que no esté vacío." },
    { name: "EMPTY", insert: "EMPTY()", caret: 6, text: "EMPTY(a)", help: "Cierto si el campo está vacío." },
  ] },
  { label: "Números", items: [
    { name: "ROUND", insert: "ROUND(, 2)", caret: 6, text: "ROUND(número, decimales)", help: "Redondea (0.5 sube)." },
    { name: "FLOOR", insert: "FLOOR()", caret: 6, text: "FLOOR(número)", help: "Redondea hacia abajo." },
    { name: "CEIL", insert: "CEIL()", caret: 5, text: "CEIL(número)", help: "Redondea hacia arriba." },
    { name: "ABS", insert: "ABS()", caret: 4, text: "ABS(número)", help: "Valor absoluto." },
    { name: "MIN", insert: "MIN(, )", caret: 4, text: "MIN(a, b)", help: "El menor." },
    { name: "MAX", insert: "MAX(, )", caret: 4, text: "MAX(a, b)", help: "El mayor." },
  ] },
  { label: "Texto", items: [
    { name: "CONCAT", insert: "CONCAT(, )", caret: 7, text: "CONCAT(a, b)", help: "Une valores en un texto (también: a & b)." },
    { name: "UPPER", insert: "UPPER()", caret: 6, text: "UPPER(texto)", help: "Mayúsculas." },
    { name: "LOWER", insert: "LOWER()", caret: 6, text: "LOWER(texto)", help: "Minúsculas." },
    { name: "TRIM", insert: "TRIM()", caret: 5, text: "TRIM(texto)", help: "Quita espacios al inicio y al final." },
    { name: "CONTAINS", insert: "CONTAINS(, )", caret: 9, text: "CONTAINS(texto, buscado)", help: "Cierto si el texto contiene lo buscado." },
    { name: "LEN", insert: "LEN()", caret: 4, text: "LEN(texto)", help: "Número de caracteres." },
    { name: "TEXT", insert: "TEXT()", caret: 5, text: "TEXT(valor)", help: "Convierte un valor en texto." },
    { name: "NUMBER", insert: "NUMBER()", caret: 7, text: "NUMBER(texto)", help: "Convierte un texto en número." },
  ] },
  { label: "Fechas", items: [
    { name: "DAYS_BETWEEN", insert: "DAYS_BETWEEN(, )", caret: 13, text: "DAYS_BETWEEN(inicio, fin)", help: "Días entre dos fechas." },
    { name: "ADD_DAYS", insert: "ADD_DAYS(, 30)", caret: 9, text: "ADD_DAYS(fecha, días)", help: "Suma días a una fecha." },
    { name: "YEAR", insert: "YEAR()", caret: 5, text: "YEAR(fecha)", help: "Año de la fecha." },
    { name: "MONTH", insert: "MONTH()", caret: 6, text: "MONTH(fecha)", help: "Mes de la fecha (1 a 12)." },
    { name: "DAY", insert: "DAY()", caret: 4, text: "DAY(fecha)", help: "Día del mes." },
  ] },
];

export const OPERATORS = ["+", "-", "*", "/", "(", ")", ">", "<", ">=", "<=", "==", "!=", "AND", "OR", "&"];

// Engine view of an entity where `draft` replaces (or adds) the field being edited.
function engineFields(entity, draft, selfKey) {
  const list = (entity?.fields ?? []).filter((field) => field.key !== selfKey).map((field) => {
    const base = { name: field.key, type: field.type, ...(field.resultType ? { resultType: field.resultType } : {}) };
    if (field.type !== "formula") return base;
    try { return { ...base, formula: { tree: field.formula?.tree ?? parseExpression(field.expression ?? "") } }; } catch { return base; }
  });
  if (draft) list.push({ name: draft.key || selfKey || "__nuevo", type: "formula", resultType: draft.resultType, ...(draft.tree ? { formula: { tree: draft.tree } } : {}) });
  return list;
}

// Validates formula text against the entity. Returns
// { ok, tree?, type?, dependencies, error?: { message, position? } }.
export function checkFormula({ source, resultType, entity, fieldKey }) {
  if (!String(source ?? "").trim()) return { ok: false, dependencies: [], empty: true, error: { message: "Escribe la fórmula." } };
  let tree;
  try { tree = parseExpression(source); } catch (error) { return failure(error); }
  const fields = engineFields(entity, { key: fieldKey, resultType, tree }, fieldKey);
  const { errors } = analyzeFormulaFields(fields);
  const own = errors.find((error) => error.field === (fieldKey || "__nuevo")) ?? errors.find((error) => error.code === "EXPR_CYCLE");
  if (own) return { ok: false, tree, dependencies: expressionDependencies(tree), error: { message: own.message, path: own.path } };
  const analysis = analyzeExpression(tree, { fields: fieldTypeMap(fields) });
  return { ok: true, tree, type: analysis.type, dependencies: analysis.dependencies };
}

function failure(error) {
  if (error instanceof ExpressionError) return { ok: false, dependencies: [], error: { message: error.message, position: error.position } };
  throw error;
}

// Sample value per field type for the live preview.
export function sampleValue(field) {
  switch (field.type) {
    case "number": return 4;
    case "decimal": return 25.5;
    case "boolean": return true;
    case "date": case "datetime": return "2026-01-15";
    case "select": { const option = field.options?.[0]; return typeof option === "object" ? option?.value : option ?? ""; }
    default: return field.label ? `${field.label} ejemplo` : "Texto";
  }
}

// Evaluates the formula with the given sample values (missing ones use defaults).
// Dependencies that are themselves formulas are computed from their own sources first.
export function previewFormula({ tree, resultType, entity, fieldKey, sample = {} }) {
  const fields = engineFields(entity, { key: fieldKey, resultType, tree }, fieldKey);
  const { order, errors } = analyzeFormulaFields(fields);
  if (errors.length) return { ok: false, message: errors[0].message };
  const values = {};
  for (const field of entity?.fields ?? []) if (field.key !== fieldKey && isFormulaSource(field)) values[field.key] = field.type === "rollup" ? 0 : sampleValue(field);
  Object.assign(values, sample);
  try {
    const computed = computeFormulaFields(fields, values, order);
    return { ok: true, value: computed[fieldKey || "__nuevo"] ?? null };
  } catch (error) {
    return { ok: false, message: error?.message ?? "No se pudo calcular." };
  }
}

export function evaluateRule({ tree, entity, sample }) {
  try { return { ok: true, value: evaluateExpression(tree, sample, { fieldTypes: fieldTypeMap(engineFields(entity)) }) }; } catch (error) { return { ok: false, message: error?.message }; }
}

export function formatPreviewValue(value, resultType) {
  if (value === null || value === undefined) return "(vacío)";
  if (resultType === "boolean") return value ? "Sí" : "No";
  if (resultType === "number") return new Intl.NumberFormat("es-MX", { maximumFractionDigits: 4 }).format(value);
  return String(value);
}

// Renames a field key inside formula text without touching strings or function names.
export function renameInSource(source, from, to) {
  if (typeof source !== "string") return source;
  return source.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b([A-Za-z_][A-Za-z0-9_]*)\b(?!\s*\()/g, (match, quoted, id) => (quoted ? quoted : id === from ? to : id));
}

// Where a field is used by other definitions of its entity (shown before deleting it).
export function fieldUsages(definition, entityKey, fieldKey) {
  const entity = (definition?.entities ?? []).find((item) => item.key === entityKey);
  const usages = [];
  for (const field of entity?.fields ?? []) {
    if (field.key === fieldKey) continue;
    if (field.type === "formula" && dependenciesOf(field.expression).includes(fieldKey)) usages.push(`fórmula «${field.label}»`);
  }
  for (const check of entity?.checks ?? []) if (dependenciesOf(check.expression).includes(fieldKey)) usages.push(`regla «${check.key}»`);
  for (const unique of entity?.uniques ?? []) if (unique.fields?.includes(fieldKey)) usages.push(`restricción «${unique.name}»`);
  for (const other of definition?.entities ?? []) {
    for (const field of other.fields ?? []) {
      const rollup = field.type === "rollup" ? field.rollup : null;
      if (!rollup) continue;
      const touchesChild = rollup.entity === entityKey && (rollup.field === fieldKey || rollup.source === fieldKey);
      if (touchesChild) usages.push(`resumen «${field.label}»`);
    }
  }
  return usages;
}

function dependenciesOf(source) {
  try { return expressionDependencies(parseExpression(source ?? "")); } catch { return []; }
}
