// api/<entity>-computed.js: the server-side authority for formula values, rollups and check rules.
// Clients never write computed fields: applyComputed() drops them from the input, merges the
// stored row with the pending change, evaluates every formula in dependency order and returns
// the values to store. The expression engine is the same one the Builder previews with.
// Rollups are refreshed by refreshRollups(), called inside the transaction of every write to a
// related record, after locking the owner row so concurrent writes serialize.
import { analyzeFormulaFields } from '@runly/module-engine/browser'
import { entityHasComputed, fieldName, isFormula, isRollup } from '../computed.js'
import { moduleSlug } from './helpers.js'

export { entityHasComputed }

function aggregateSql(rollup) {
  const source = `c.${rollup.source}`
  return { count: 'COUNT(*)', sum: `COALESCE(SUM(${source}), 0)`, avg: `AVG(${source})`, min: `MIN(${source})`, max: `MAX(${source})` }[rollup.aggregate]
}

function refreshRollupsSource(config, entity, rollups, formulaOrder) {
  const slug = moduleSlug(config.key)
  const table = `${slug}_${entity.name}`
  const scoped = entity.companyScoped !== false
  const own = scoped ? ' AND company_id = ${companyId}' : ''
  const lines = ['', '// Recomputes the rollups of one record (and the formulas that read them).', 'export async function refreshRollups(prisma, { companyId, id }) {']
  lines.push('  const rows = await prisma.$queryRaw`SELECT * FROM ' + table + ' WHERE id = ${id}' + own + ' FOR UPDATE`')
  lines.push('  const parent = rows[0]', '  if (!parent) return null', '  const values = {}')
  for (const field of rollups) {
    const r = field.rollup
    const child = config.entities.find((item) => (item.key ?? item.name) === r.entity)
    const childScope = child.companyScoped !== false ? ' AND c.company_id = ${companyId}' : ''
    const enabled = child.softDelete !== false ? ' AND c.enabled = true' : ''
    lines.push('  {')
    lines.push('    const [row] = await prisma.$queryRaw`SELECT ' + aggregateSql(r) + ' AS v FROM ' + `${slug}_${r.entity}` + ' c WHERE c.' + r.field + ' = ${id}' + childScope + enabled + '`')
    lines.push(`    values.${fieldName(field)} = row?.v === null || row?.v === undefined ? null : Number(row.v)`)
    lines.push('  }')
  }
  lines.push('  const computed = computeFormulaFields(FIELDS, { ...parent, ...values }, ORDER)')
  lines.push('  const all = { ...values, ...computed }')
  const columns = [...rollups.map(fieldName), ...formulaOrder]
  const set = columns.map((name) => `${name} = \${all.${name} ?? null}`).join(', ')
  lines.push('  await prisma.$queryRaw`UPDATE ' + table + ' SET ' + set + ', updated_at = now() WHERE id = ${id}' + own + ' RETURNING id`')
  lines.push('  return all', '}')
  return lines.join('\n')
}

export function generateComputedModule(config, entity) {
  const fields = entity.fields.map((field) => ({
    name: fieldName(field), type: field.type,
    ...(isFormula(field) ? { resultType: field.resultType, ...(field.maxLength ? { maxLength: field.maxLength } : {}), formula: { tree: field.formula.tree } } : {}),
  }))
  const { order } = analyzeFormulaFields(fields)
  const rollups = entity.fields.filter(isRollup)
  const initial = Object.fromEntries(rollups.map((field) => [fieldName(field), ['count', 'sum'].includes(field.rollup.aggregate) ? 0 : null]))
  const checks = (entity.checks ?? []).map((check) => ({ key: check.key, message: check.message, tree: check.tree }))
  return `// Generated: computed fields and check rules of ${entity.label}. Edit them in the Module Builder.
import { computeFormulaFields, evaluateExpression, fieldTypeMap } from '@runly/module-engine'

const FIELDS = ${JSON.stringify(fields)}
const ORDER = ${JSON.stringify(order)}
const ROLLUPS = ${JSON.stringify(rollups.map(fieldName))}
const INITIAL_ROLLUPS = ${JSON.stringify(initial)}
const CHECKS = ${JSON.stringify(checks)}
const TYPES = fieldTypeMap(FIELDS)

export const COMPUTED_FIELDS = new Set([...ORDER, ...ROLLUPS])

// existing: the stored row (null on create). data: what the client sent.
// Returns { data, merged }: data to write (formula values included; rollups only on create),
// merged = the record after the write.
export function applyComputed(existing, data) {
  const clean = Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => !COMPUTED_FIELDS.has(key)))
  const merged = { ...(existing ?? INITIAL_ROLLUPS), ...clean }
  const computed = computeFormulaFields(FIELDS, merged, ORDER)
  return { data: { ...clean, ...(existing ? {} : INITIAL_ROLLUPS), ...computed }, merged: { ...merged, ...computed } }
}

// Messages of the rules the record breaks (a rule holds only when it evaluates to true).
export function failedChecks(record) {
  return CHECKS.filter((check) => {
    try { return evaluateExpression(check.tree, record, { fieldTypes: TYPES }) !== true } catch { return true }
  }).map((check) => check.message)
}
${rollups.length ? refreshRollupsSource(config, entity, rollups, order) : ''}
`
}
