// Computed data of an entity: formula fields, unique constraints and check rules.
// Definition shape (all optional, all JSON):
//   field   { key, type: 'formula', resultType: 'number'|'text'|'boolean'|'date', expression: 'cantidad * precio',
//             displayFormat?: 'currency' | 'number' }       // normalized adds formula: { version: 1, tree }
//   entity  { uniques: [{ name, fields, activeOnly?, message? }],
//             checks:  [{ key, expression, message, label? }] }   // expression must evaluate to a boolean
// The expression source is what people write; the tree is what the engine stores and evaluates.
import {
  EXPRESSION_TYPES, EXPRESSION_VERSION, ExpressionError, analyzeExpression, analyzeFormulaFields, fieldTypeMap,
  parseExpression, validateUniques,
} from '@runly/module-engine/browser'

const IDENTIFIER = /^[a-z][a-z0-9_]*$/
export const MAX_CHECKS = 20
export const MAX_MESSAGE = 200
const diagnostic = (path, code, message) => ({ path, code, message, severity: 'error' })

export const isFormula = (field) => field?.type === 'formula'
export const fieldName = (field) => field.key ?? field.name

// How a computed field is shown in tables, details and dashboards: as the type of its result.
export function displayType(field) {
  if (!isFormula(field)) return field.type
  if (field.resultType === 'number') return field.displayFormat === 'currency' ? 'decimal' : 'number'
  return ({ date: 'date', boolean: 'boolean' })[field.resultType] ?? 'text'
}

// Copy of a definition where computed fields carry their display type, so every generic check
// (dashboard aggregates, KPIs, list formats...) treats them as the value they hold.
export function withDisplayTypes(definition) {
  return { ...definition, entities: (definition.entities ?? []).map((entity) => ({
    ...entity,
    fields: (entity.fields ?? []).map((field) => (isFormula(field) ? { ...field, type: displayType(field), computed: true } : field)),
  })) }
}

// The tree of a formula field: derived from its source, or taken as stored. Throws ExpressionError.
export function formulaTree(field) {
  if (typeof field.expression === 'string') return parseExpression(field.expression)
  if (field.formula?.tree) return field.formula.tree
  throw new ExpressionError('EXPR_MISSING', 'El campo calculado no tiene expresión.')
}

export function normalizeComputedField(field) {
  if (!isFormula(field)) return field
  let tree
  try { tree = formulaTree(field) } catch { return field }
  const { formula: _drop, ...rest } = field
  return { ...rest, formula: { version: EXPRESSION_VERSION, tree } }
}

function engineFields(entity) {
  return (entity.fields ?? []).map((field) => {
    const base = { name: fieldName(field), type: field.type, ...(field.resultType ? { resultType: field.resultType } : {}) }
    if (!isFormula(field)) return base
    try { return { ...base, formula: { tree: formulaTree(field) } } } catch { return base }
  })
}

// Validates formulas, unique constraints and checks of one entity. Pushes diagnostics.
export function validateEntityComputed(entity, base, errors) {
  const fields = entity.fields ?? []
  fields.forEach((field, index) => {
    if (!isFormula(field)) return
    const path = `${base}.fields[${index}]`
    if (field.required) errors.push(diagnostic(`${path}.required`, 'FORMULA_NOT_REQUIRED', 'Un campo calculado no puede ser obligatorio.'))
    if (field.default !== undefined) errors.push(diagnostic(`${path}.default`, 'FORMULA_NO_DEFAULT', 'Un campo calculado no admite valor por defecto.'))
    if (!EXPRESSION_TYPES.includes(field.resultType)) errors.push(diagnostic(`${path}.resultType`, 'EXPR_RESULT_TYPE', 'El campo calculado requiere un tipo de resultado (number, text, boolean o date).'))
    if (field.displayFormat !== undefined && !['currency', 'number'].includes(field.displayFormat)) errors.push(diagnostic(`${path}.displayFormat`, 'FORMULA_DISPLAY_FORMAT', 'displayFormat debe ser currency o number.'))
    try { formulaTree(field) } catch (error) {
      if (error instanceof ExpressionError) errors.push(diagnostic(`${path}.expression`, error.code, error.message))
      else throw error
    }
  })
  const { errors: formulaErrors } = analyzeFormulaFields(engineFields(entity))
  for (const error of formulaErrors) {
    const index = fields.findIndex((field) => fieldName(field) === error.field)
    // A source that failed to parse was already reported above.
    if (index >= 0 && error.code !== 'EXPR_RESULT_TYPE' && !(typeof fields[index].expression === 'string' && error.code === 'EXPR_MISSING')) errors.push(diagnostic(`${base}.fields[${index}].expression`, error.code, error.message))
  }
  if (entity.uniques !== undefined) {
    const model = { tableName: 'x', companyScoped: true, softDelete: true, fields: fields.map((f) => ({ name: fieldName(f), type: f.type })), uniques: entity.uniques }
    for (const message of validateUniques(model)) errors.push(diagnostic(`${base}.${message.split(' ')[0]}`, 'INVALID_UNIQUE', message))
  }
  validateChecks(entity, base, errors)
}

function validateChecks(entity, base, errors) {
  if (entity.checks === undefined) return
  if (!Array.isArray(entity.checks) || entity.checks.length > MAX_CHECKS) { errors.push(diagnostic(`${base}.checks`, 'INVALID_CHECKS', `checks must be a list of at most ${MAX_CHECKS} rules.`)); return }
  const types = fieldTypeMap((entity.fields ?? []).map((f) => ({ name: fieldName(f), type: f.type, resultType: f.resultType })))
  const keys = new Set()
  entity.checks.forEach((check, index) => {
    const path = `${base}.checks[${index}]`
    if (!check || typeof check !== 'object' || Array.isArray(check)) { errors.push(diagnostic(path, 'INVALID_CHECKS', 'A check must be an object.')); return }
    if (!IDENTIFIER.test(check.key ?? '') || keys.has(check.key)) errors.push(diagnostic(`${path}.key`, 'INVALID_CHECK_KEY', 'Check key must be unique lowercase snake_case.'))
    keys.add(check.key)
    if (typeof check.message !== 'string' || !check.message.trim() || check.message.length > MAX_MESSAGE) errors.push(diagnostic(`${path}.message`, 'INVALID_CHECK_MESSAGE', `La regla necesita un mensaje de hasta ${MAX_MESSAGE} caracteres.`))
    try {
      const tree = typeof check.expression === 'string' ? parseExpression(check.expression) : check.tree
      const { type } = analyzeExpression(tree, { fields: types })
      if (type !== 'boolean') errors.push(diagnostic(`${path}.expression`, 'CHECK_NOT_BOOLEAN', 'La regla debe evaluarse a verdadero o falso.'))
    } catch (error) {
      if (error instanceof ExpressionError) errors.push(diagnostic(`${path}.expression`, error.code, error.message))
      else if (error instanceof TypeError) errors.push(diagnostic(`${path}.expression`, 'EXPR_MISSING', 'La regla no tiene expresión.'))
      else throw error
    }
  })
}

export function normalizeChecks(checks) {
  return (checks ?? []).map((check) => {
    let tree = check.tree
    try { if (typeof check.expression === 'string') tree = parseExpression(check.expression) } catch { /* reported by validation */ }
    return { key: check.key, ...(check.label ? { label: check.label } : {}), expression: check.expression, tree, message: check.message }
  })
}

export const entityHasComputed = (entity) => (entity.fields ?? []).some(isFormula) || (entity.checks?.length ?? 0) > 0
