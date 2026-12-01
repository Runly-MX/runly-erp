// Declarative unique constraints: model.uniques = [{ name, fields, activeOnly?, message? }].
// Each one becomes a UNIQUE INDEX, so the database (not a read-then-insert check) rejects
// concurrent duplicates:
//   * company scoped models prefix company_id: values are unique per company, never across tenants.
//   * activeOnly (default true when the model soft-deletes) makes the index partial (WHERE enabled),
//     so disabling a record frees its value and re-enabling a duplicate fails loudly.
//   * NULL values never collide (PostgreSQL semantics): an empty serial number is not a duplicate.
import { ModuleEngineError } from './errors.js'

const NAME_RE = /^[a-z][a-z0-9_]*$/
export const MAX_INDEX_NAME = 63
export const MAX_UNIQUE_FIELDS = 4
const UNIQUE_TYPES = new Set(['text', 'number', 'decimal', 'select', 'date', 'datetime', 'email', 'phone', 'relation', 'boolean', 'color'])

export function uniqueIndexName(tableName, name) { return `${tableName}_uq_${name}` }

// Validates model.uniques against the model's own fields. Returns error strings.
export function validateUniques(model) {
  const errors = []
  if (model.uniques === undefined) return errors
  if (!Array.isArray(model.uniques)) return ['uniques must be an array']
  const fields = new Map((model.fields ?? []).map((f) => [f.name, f]))
  const names = new Set()
  model.uniques.forEach((unique, i) => {
    const at = `uniques[${i}]`
    if (!unique || typeof unique !== 'object' || Array.isArray(unique)) { errors.push(`${at} must be an object`); return }
    if (!NAME_RE.test(unique.name ?? '')) errors.push(`${at}.name must be lowercase snake_case`)
    else if (names.has(unique.name)) errors.push(`${at}.name "${unique.name}" is duplicated`)
    else if (model.tableName && uniqueIndexName(model.tableName, unique.name).length > MAX_INDEX_NAME) errors.push(`${at}.name makes the index name longer than ${MAX_INDEX_NAME} characters`)
    names.add(unique.name)
    if (!Array.isArray(unique.fields) || !unique.fields.length || unique.fields.length > MAX_UNIQUE_FIELDS) { errors.push(`${at}.fields must list 1 to ${MAX_UNIQUE_FIELDS} fields`); return }
    if (new Set(unique.fields).size !== unique.fields.length) errors.push(`${at}.fields has repeated fields`)
    for (const name of unique.fields) {
      const field = fields.get(name)
      if (!field) errors.push(`${at}.fields references unknown field "${name}"`)
      else if (!UNIQUE_TYPES.has(field.type)) errors.push(`${at}.fields: "${name}" (${field.type}) cannot be part of a unique constraint`)
    }
    if (unique.activeOnly !== undefined && typeof unique.activeOnly !== 'boolean') errors.push(`${at}.activeOnly must be a boolean`)
    if (unique.message !== undefined && (typeof unique.message !== 'string' || unique.message.length > 200)) errors.push(`${at}.message must be a string up to 200 characters`)
  })
  return errors
}

// Unique constraints as index objects ({ name, fields, unique, where? }) in generation order.
export function uniqueIndexes(model) {
  return (model.uniques ?? []).map((unique) => ({
    name: uniqueIndexName(model.tableName, unique.name),
    fields: [...(model.companyScoped !== false ? ['company_id'] : []), ...unique.fields],
    unique: true,
    ...(model.softDelete !== false && unique.activeOnly !== false ? { where: 'enabled' } : {}),
    constraint: unique.name,
  }))
}

// Every index of the model: explicit indexes first, then the ones declared as constraints.
export function modelIndexes(model) {
  return [...(model.indexes ?? []), ...uniqueIndexes(model)]
}

export function indexCreateSql(table, idx, quote) {
  if (!Array.isArray(idx.fields) || !idx.fields.length) throw new ModuleEngineError('index fields are required', 'AME_INVALID_MODEL')
  const cols = idx.fields.map(quote).join(', ')
  const name = idx.name ?? `${table}_${idx.fields.join('_')}_idx`
  const where = idx.where === 'enabled' ? ' WHERE "enabled"' : ''
  return `CREATE ${idx.unique ? 'UNIQUE INDEX' : 'INDEX'} IF NOT EXISTS "${name}" ON "${table}" (${cols})${where};`
}

// Groups of rows that already break the unique index (a new constraint over old data).
// Returns SQL with columns: key_0.., count, ids. Read only; nothing is modified.
export function duplicateSamplesSql(table, index, limit = 5) {
  const cols = index.fields.map((f) => {
    if (!NAME_RE.test(f)) throw new ModuleEngineError(`unsafe identifier "${f}"`, 'AME_UNSAFE_IDENTIFIER')
    return `"${f}"`
  })
  const keys = cols.map((c, i) => `${c}::text AS key_${i}`).join(', ')
  const where = [...cols.map((c) => `${c} IS NOT NULL`), ...(index.where === 'enabled' ? ['"enabled"'] : [])].join(' AND ')
  return `SELECT ${keys}, COUNT(*)::bigint AS count, (array_agg("id"::text ORDER BY "created_at"))[1:5] AS ids FROM "${table}" WHERE ${where} GROUP BY ${cols.join(', ')} HAVING COUNT(*) > 1 ORDER BY COUNT(*) DESC LIMIT ${Math.max(1, Math.min(20, Math.trunc(limit)))}`
}
