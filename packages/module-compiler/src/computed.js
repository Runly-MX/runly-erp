// Computed data of an entity: formula fields, unique constraints and check rules.
// Definition shape (all optional, all JSON):
//   field   { key, type: 'formula', resultType: 'number'|'text'|'boolean'|'date', expression: 'cantidad * precio',
//             displayFormat?: 'currency' | 'number' }       // normalized adds formula: { version: 1, tree }
//   entity  { uniques: [{ name, fields, activeOnly?, message? }],
//             checks:  [{ key, expression, message, label? }] }   // expression must evaluate to a boolean
// The expression source is what people write; the tree is what the engine stores and evaluates.
import {
  EXPRESSION_TYPES, EXPRESSION_VERSION, ExpressionError, analyzeExpression, analyzeFormulaFields, expressionDependencies, fieldTypeMap,
  parseExpression, validateUniques,
} from '@runly/module-engine/browser'

const IDENTIFIER = /^[a-z][a-z0-9_]*$/
export const MAX_CHECKS = 20
export const MAX_MESSAGE = 200
const diagnostic = (path, code, message) => ({ path, code, message, severity: 'error' })

export const isFormula = (field) => field?.type === 'formula'
export const isRollup = (field) => field?.type === 'rollup'
// Computed fields are derived by the server; clients can neither write nor default them.
export const isComputed = (field) => isFormula(field) || isRollup(field)
export const ROLLUP_AGGREGATES = ['count', 'sum', 'avg', 'min', 'max']
export const fieldName = (field) => field.key ?? field.name

// How a computed field is shown in tables, details and dashboards: as the type of its result.
export function displayType(field) {
  if (isRollup(field)) return field.displayFormat === 'currency' ? 'decimal' : 'number'
  if (!isFormula(field)) return field.type
  if (field.resultType === 'number') return field.displayFormat === 'currency' ? 'decimal' : 'number'
  return ({ date: 'date', boolean: 'boolean' })[field.resultType] ?? 'text'
}

// Copy of a definition where computed fields carry their display type, so every generic check
// (dashboard aggregates, KPIs, list formats...) treats them as the value they hold.
export function withDisplayTypes(definition) {
  return { ...definition, entities: (definition.entities ?? []).map((entity) => ({
    ...entity,
    fields: (entity.fields ?? []).map((field) => (isComputed(field) ? { ...field, type: displayType(field), computed: true } : field)),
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
  const restricted = restrictedFields(entity)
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
      const { type, dependencies } = analyzeExpression(tree, { fields: types })
      // A rule that fails on a restricted value would tell the writer what it is: not allowed.
      const leaks = dependencies.filter((name) => restricted.has(name))
      if (leaks.length) errors.push(diagnostic(`${path}.expression`, 'CHECK_READS_RESTRICTED', `La regla lee «${leaks.join(', ')}», que depende de registros de otra entidad con permisos propios: no se puede usar en reglas.`))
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

// Fields whose value exposes data of another entity: rollups (the related entity's read permission)
// and formulas that read them, transitively. Returns Map<field name, Set<entity key>>.
export function restrictedFields(entity) {
  const result = new Map()
  const fields = entity.fields ?? []
  for (const field of fields.filter(isRollup)) if (field.rollup?.entity) result.set(fieldName(field), new Set([field.rollup.entity]))
  let grew = true
  while (grew) {
    grew = false
    for (const field of fields.filter(isFormula)) {
      let deps = []
      try { deps = expressionDependencies(formulaTree(field)) } catch { /* reported elsewhere */ }
      const needed = new Set()
      for (const dep of deps) for (const key of result.get(dep) ?? []) needed.add(key)
      const known = result.get(fieldName(field))
      if (needed.size && (!known || needed.size > known.size)) { result.set(fieldName(field), needed); grew = true }
    }
  }
  return result
}

export const entityHasComputed = (entity) => (entity.fields ?? []).some(isComputed) || (entity.checks?.length ?? 0) > 0

// Rollups that read this entity: [{ parent, field (rollup field), via (relation field of this entity) }].
export function rollupParents(entities, entity) {
  const key = entity.key ?? entity.name
  return entities.flatMap((parent) => (parent.fields ?? [])
    .filter((field) => isRollup(field) && field.rollup?.entity === key)
    .map((field) => ({ parent, field, via: field.rollup.field })))
}

// Does a field's value come, directly or through formulas, from a rollup?
function derivesFromRollup(entity, name, seen = new Set()) {
  const field = (entity.fields ?? []).find((f) => fieldName(f) === name)
  if (!field || seen.has(name)) return false
  seen.add(name)
  if (isRollup(field)) return true
  if (!isFormula(field)) return false
  try { return expressionDependencies(formulaTree(field)).some((dep) => derivesFromRollup(entity, dep, seen)) } catch { return false }
}

// Rollups aggregate related records: validated against the whole definition.
export function validateRollups(definition, errors) {
  const entities = new Map((definition.entities ?? []).map((entity) => [entity.key ?? entity.name, entity]))
  ;(definition.entities ?? []).forEach((entity, entityIndex) => (entity.fields ?? []).forEach((field, fieldIndex) => {
    if (!isRollup(field)) return
    const path = `entities[${entityIndex}].fields[${fieldIndex}]`
    const fail = (sub, code, message) => errors.push(diagnostic(`${path}.${sub}`, code, message))
    const r = field.rollup
    if (field.required) fail('required', 'ROLLUP_NOT_REQUIRED', 'Un campo de resumen no puede ser obligatorio.')
    if (field.default !== undefined) fail('default', 'FORMULA_NO_DEFAULT', 'Un campo de resumen no admite valor por defecto.')
    if (field.displayFormat !== undefined && !['currency', 'number'].includes(field.displayFormat)) fail('displayFormat', 'FORMULA_DISPLAY_FORMAT', 'displayFormat debe ser currency o number.')
    if (!r || typeof r !== 'object') { fail('rollup', 'ROLLUP_INVALID', 'El campo de resumen requiere la configuración rollup.'); return }
    if (!ROLLUP_AGGREGATES.includes(r.aggregate)) fail('rollup.aggregate', 'ROLLUP_AGGREGATE', `El cálculo debe ser uno de: ${ROLLUP_AGGREGATES.join(', ')}.`)
    const child = entities.get(r.entity)
    if (!child) { fail('rollup.entity', 'ROLLUP_ENTITY_NOT_FOUND', `La entidad relacionada «${r.entity}» no existe.`); return }
    if (child === entity) { fail('rollup.entity', 'ROLLUP_SELF', 'Un resumen no puede leer su propia entidad.'); return }
    if (entity.companyScoped === false || child.companyScoped === false) fail('rollup.entity', 'ROLLUP_COMPANY_SCOPE', 'Los resúmenes solo funcionan entre entidades de la misma empresa.')
    const via = (child.fields ?? []).find((f) => fieldName(f) === r.field)
    if (!via || via.type !== 'relation' || via.targetEntity !== (entity.key ?? entity.name)) fail('rollup.field', 'ROLLUP_RELATION_INVALID', `«${r.field}» debe ser un campo de relación de ${r.entity} hacia ${entity.key ?? entity.name}.`)
    if (r.aggregate && r.aggregate !== 'count') {
      const source = (child.fields ?? []).find((f) => fieldName(f) === r.source)
      const numeric = source && (['number', 'decimal'].includes(source.type) || (isFormula(source) && source.resultType === 'number'))
      if (!numeric) fail('rollup.source', 'ROLLUP_SOURCE_TYPE', `«${r.source}» debe ser un campo numérico de ${r.entity}.`)
      else if (derivesFromRollup(child, r.source)) fail('rollup.source', 'EXPR_CYCLE', `«${r.source}» depende de otro resumen: un resumen no puede leer valores derivados de resúmenes.`)
    }
  }))
}
