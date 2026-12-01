// api/<entity>-computed.js: the server-side authority for formula values and check rules.
// Clients never write computed fields: applyComputed() drops them from the input, merges the
// stored row with the pending change, evaluates every formula in dependency order and returns
// the values to store. The expression engine is the same one the Builder previews with.
import { analyzeFormulaFields } from '@runly/module-engine/browser'
import { entityHasComputed, fieldName, isFormula } from '../computed.js'

export { entityHasComputed }

export function generateComputedModule(config, entity) {
  const fields = entity.fields.map((field) => ({
    name: fieldName(field), type: field.type,
    ...(isFormula(field) ? { resultType: field.resultType, ...(field.maxLength ? { maxLength: field.maxLength } : {}), formula: { tree: field.formula.tree } } : {}),
  }))
  const { order } = analyzeFormulaFields(fields)
  const checks = (entity.checks ?? []).map((check) => ({ key: check.key, message: check.message, tree: check.tree }))
  return `// Generated: computed fields and check rules of ${entity.label}. Edit them in the Module Builder.
import { computeFormulaFields, evaluateExpression, fieldTypeMap } from '@runly/module-engine'

const FIELDS = ${JSON.stringify(fields)}
const ORDER = ${JSON.stringify(order)}
const CHECKS = ${JSON.stringify(checks)}
const TYPES = fieldTypeMap(FIELDS)

export const COMPUTED_FIELDS = new Set(ORDER)

// existing: the stored row (null on create). data: what the client sent.
// Returns { data, merged }: data to write (computed values included), merged = the record after the write.
export function applyComputed(existing, data) {
  const clean = Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => !COMPUTED_FIELDS.has(key)))
  const merged = { ...(existing ?? {}), ...clean }
  const computed = computeFormulaFields(FIELDS, merged, ORDER)
  return { data: { ...clean, ...computed }, merged: { ...merged, ...computed } }
}

// Messages of the rules the record breaks (a rule holds only when it evaluates to true).
export function failedChecks(record) {
  return CHECKS.filter((check) => {
    try { return evaluateExpression(check.tree, record, { fieldTypes: TYPES }) !== true } catch { return true }
  }).map((check) => check.message)
}
`
}
