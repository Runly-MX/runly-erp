// Recomputes stored computed columns (formulas, rollups) of a module's existing rows, but only the
// ones a published update can have changed: new or edited formulas, formulas that read them, new or
// edited rollups and rollups over a child formula that changed. Visual-only changes recompute nothing.
// Idempotent and resumable (id cursor); rollups are one set-based statement, formulas are batched and
// only changed values are written. Records are never deleted, and no column other than the computed
// ones is touched.
import { analyzeFormulaFields, computeFormulaFields } from '@runly/module-engine'

const IDENTIFIER = /^[a-z][a-z0-9_]*$/
export const REFRESH_BATCH = 500
const safe = (name) => {
  if (!IDENTIFIER.test(name ?? '')) throw new Error(`UNSAFE_IDENTIFIER:${name}`)
  return `"${name}"`
}
const AGGREGATE = { count: () => 'COUNT(*)', sum: (s) => `COALESCE(SUM(c.${s}), 0)`, avg: (s) => `AVG(c.${s})`, min: (s) => `MIN(c.${s})`, max: (s) => `MAX(c.${s})` }
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const treeOf = (field) => field.formula?.tree ?? null

// What changed in the computed fields of `model` against `previous` (null = new or unknown: everything).
export function computedChanges(model, previous, childChanges = new Map()) {
  const fields = model.fields ?? []
  const formulas = fields.filter((f) => f.type === 'formula')
  const rollups = fields.filter((f) => f.type === 'rollup')
  const before = new Map((previous?.fields ?? []).map((f) => [f.name, f]))
  const changed = new Set()
  for (const field of [...formulas, ...rollups]) {
    const old = before.get(field.name)
    const edited = !old || old.type !== field.type
      || (field.type === 'formula' && (!same(treeOf(old), treeOf(field)) || old.resultType !== field.resultType))
      || (field.type === 'rollup' && !same(old.rollup, field.rollup))
    if (edited) changed.add(field.name)
  }
  // A rollup also changes when the child formula it aggregates changed.
  for (const rollup of rollups) {
    const source = childChanges.get(rollup.rollup?.table)
    if (source?.has(rollup.rollup?.source)) changed.add(rollup.name)
  }
  // A field whose type changed or that was removed can alter formulas reading it.
  for (const field of fields) { const old = before.get(field.name); if (old && old.type !== field.type) changed.add(field.name) }
  // Formulas that read anything changed, transitively.
  const reads = new Map(formulas.map((f) => [f.name, JSON.stringify(treeOf(f) ?? {})]))
  let grew = true
  while (grew) {
    grew = false
    for (const formula of formulas) {
      if (changed.has(formula.name)) continue
      const text = reads.get(formula.name)
      if ([...changed].some((name) => text.includes(`"field":"${name}"`))) { changed.add(formula.name); grew = true }
    }
  }
  return {
    formulas: formulas.filter((f) => changed.has(f.name)).map((f) => f.name),
    rollups: rollups.filter((f) => changed.has(f.name)).map((f) => f.name),
  }
}

export function createModuleComputedRefreshService({ prisma }) {
  async function refreshRollups(model, names) {
    for (const field of model.fields.filter((f) => names.includes(f.name))) {
      const r = field.rollup
      const scoped = model.companyScoped !== false ? ' AND c.company_id = p.company_id' : ''
      const sql = `UPDATE ${safe(model.tableName)} p SET ${safe(field.name)} = (SELECT ${AGGREGATE[r.aggregate](r.aggregate === 'count' ? '' : safe(r.source))} FROM ${safe(r.table)} c WHERE c.${safe(r.field)} = p.id${scoped} AND c.enabled IS NOT FALSE)`
      await prisma.$executeRawUnsafe(sql)
    }
  }

  async function refreshFormulas(model, names, onProgress) {
    const { order } = analyzeFormulaFields(model.fields)
    const targets = order.filter((name) => names.includes(name))
    let after = '00000000-0000-0000-0000-000000000000'
    let scanned = 0
    let updated = 0
    for (;;) {
      const rows = await prisma.$queryRawUnsafe(`SELECT * FROM ${safe(model.tableName)} WHERE id > $1::uuid ORDER BY id LIMIT ${REFRESH_BATCH}`, after)
      if (!rows.length) break
      for (const row of rows) {
        const computed = computeFormulaFields(model.fields, row, order)
        if (!targets.some((name) => String(computed[name] ?? null) !== String(normalize(row[name])))) continue
        const sets = targets.map((name, index) => `${safe(name)} = $${index + 2}`).join(', ')
        await prisma.$executeRawUnsafe(`UPDATE ${safe(model.tableName)} SET ${sets} WHERE id = $1::uuid`, row.id, ...targets.map((name) => computed[name] ?? null))
        updated++
      }
      scanned += rows.length
      after = rows[rows.length - 1].id
      onProgress?.({ table: model.tableName, scanned, updated })
      if (rows.length < REFRESH_BATCH) break
    }
    return { scanned, updated }
  }

  // previous: Map<tableName, previous model definition> read BEFORE the metadata sync, or null when
  // unknown (everything computed is refreshed). Returns { [table]: { formulas, rollups, scanned, updated } }.
  async function refreshModels({ models = [], previous = null, onProgress }) {
    const byTable = new Map(models.map((m) => [m.tableName, m]))
    const changes = new Map()
    // Child formula changes first: they decide which parent rollups to refresh.
    for (const model of models) changes.set(model.tableName, computedChanges(model, previous?.get(model.tableName) ?? null))
    const childFormulas = new Map([...changes].map(([table, c]) => [table, new Set(c.formulas)]))
    const report = {}
    for (const model of models) {
      if (!(model.fields ?? []).some((f) => f.type === 'rollup' || f.type === 'formula')) continue
      const change = computedChanges(model, previous?.get(model.tableName) ?? null, childFormulas)
      // A rollup refresh can change a formula that reads it: add those formulas too.
      const rollupSet = new Set(change.rollups)
      const readers = model.fields.filter((f) => f.type === 'formula' && [...rollupSet].some((name) => JSON.stringify(treeOf(f) ?? {}).includes(`"field":"${name}"`))).map((f) => f.name)
      const formulas = [...new Set([...change.formulas, ...readers])]
      if (!formulas.length && !change.rollups.length) continue
      if (change.rollups.length) await refreshRollups(model, change.rollups)
      const stats = formulas.length ? await refreshFormulas(model, formulas, onProgress) : { scanned: 0, updated: 0 }
      report[model.tableName] = { formulas, rollups: change.rollups, ...stats }
    }
    void byTable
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
