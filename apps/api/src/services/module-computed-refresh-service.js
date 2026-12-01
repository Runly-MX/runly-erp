// Recomputes stored computed columns (formulas, rollups) of a module's existing rows.
// A published update can add a formula, change its expression or add a rollup; rows written
// before keep NULL or stale values until this runs. It is idempotent, set-based for rollups
// and batched for formulas, and it only writes rows whose value actually changes.
import { analyzeFormulaFields, computeFormulaFields } from '@runly/module-engine'

const IDENTIFIER = /^[a-z][a-z0-9_]*$/
const BATCH = 500
const safe = (name) => {
  if (!IDENTIFIER.test(name ?? '')) throw new Error(`UNSAFE_IDENTIFIER:${name}`)
  return `"${name}"`
}

const AGGREGATE = { count: () => 'COUNT(*)', sum: (s) => `COALESCE(SUM(c.${s}), 0)`, avg: (s) => `AVG(c.${s})`, min: (s) => `MIN(c.${s})`, max: (s) => `MAX(c.${s})` }

export function createModuleComputedRefreshService({ prisma }) {
  async function refreshRollups(model, rollups) {
    for (const field of rollups) {
      const r = field.rollup
      const scoped = model.companyScoped !== false ? ' AND c.company_id = p.company_id' : ''
      const sql = `UPDATE ${safe(model.tableName)} p SET ${safe(field.name)} = (SELECT ${AGGREGATE[r.aggregate](r.aggregate === 'count' ? '' : safe(r.source))} FROM ${safe(r.table)} c WHERE c.${safe(r.field)} = p.id${scoped} AND c.enabled IS NOT FALSE)`
      await prisma.$executeRawUnsafe(sql)
    }
  }

  async function refreshFormulas(model) {
    const { order } = analyzeFormulaFields(model.fields)
    if (!order.length) return 0
    let after = '00000000-0000-0000-0000-000000000000'
    let changed = 0
    for (;;) {
      const rows = await prisma.$queryRawUnsafe(`SELECT * FROM ${safe(model.tableName)} WHERE id > $1::uuid ORDER BY id LIMIT ${BATCH}`, after)
      if (!rows.length) break
      for (const row of rows) {
        const computed = computeFormulaFields(model.fields, row, order)
        const differs = order.some((name) => String(computed[name] ?? null) !== String(normalize(row[name])))
        if (!differs) continue
        const sets = order.map((name, index) => `${safe(name)} = $${index + 2}`).join(', ')
        await prisma.$executeRawUnsafe(`UPDATE ${safe(model.tableName)} SET ${sets} WHERE id = $1::uuid`, row.id, ...order.map((name) => computed[name] ?? null))
        changed++
      }
      after = rows[rows.length - 1].id
      if (rows.length < BATCH) break
    }
    return changed
  }

  // Rollups first: formulas may read them. Returns { [table]: rowsUpdated }.
  async function refreshModels({ models = [] }) {
    const report = {}
    for (const model of models) {
      const rollups = (model.fields ?? []).filter((field) => field.type === 'rollup')
      const formulas = (model.fields ?? []).filter((field) => field.type === 'formula')
      if (!rollups.length && !formulas.length) continue
      if (rollups.length) await refreshRollups(model, rollups)
      report[model.tableName] = formulas.length ? await refreshFormulas(model) : 0
    }
    return report
  }

  return { refreshModels }
}

function normalize(value) {
  if (value === undefined || value === null) return null
  if (value instanceof Date) return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`
  const text = String(value)
  return /^-?\d+(\.\d+)?$/.test(text) ? String(Number(text)) : text
}
