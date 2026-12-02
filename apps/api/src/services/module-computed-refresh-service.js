// Phase 6: every recalculation is a persistent job (module_backfill_job) with an id cursor checkpointed in the same short
// transaction as each batch, so an interruption resumes where it stopped instead of restarting or running one long statement.
// Recomputes stored computed columns (formulas, rollups) of a module's existing rows, but only the
// ones a published update can have changed: new or edited formulas, formulas that read them, new or
// edited rollups and rollups over a child formula that changed. Visual-only changes recompute nothing.
// Idempotent and resumable (id cursor); rollups are one set-based statement, formulas are batched and
// only changed values are written. Records are never deleted, and no column other than the computed
// ones is touched.
import { analyzeFormulaFields, computeFormulaFields } from '@runly/module-engine'

const IDENTIFIER = /^[a-z][a-z0-9_]*$/
export const REFRESH_BATCH = 500
export const LEASE_MS = 60_000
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

export function createModuleComputedRefreshService({ prisma, now = () => new Date() }) {
  const ZERO = '00000000-0000-0000-0000-000000000000'

  // Rollups of one batch of rows (set-based over the batch ids only; scoped per company like the original statement).
  async function rollupBatch(db, model, rollups, ids) {
    for (const field of model.fields.filter((f) => rollups.includes(f.name))) {
      const r = field.rollup
      const scoped = model.companyScoped !== false ? ' AND c.company_id = p.company_id' : ''
      const sql = `UPDATE ${safe(model.tableName)} p SET ${safe(field.name)} = (SELECT ${AGGREGATE[r.aggregate](r.aggregate === 'count' ? '' : safe(r.source))} FROM ${safe(r.table)} c WHERE c.${safe(r.field)} = p.id${scoped}) WHERE p.id = ANY($1::uuid[])`
      await db.$executeRawUnsafe(sql, ids)
    }
  }

  // One short transaction per batch: recompute the batch and move the checkpoint together.
  async function runBatch(job, model) {
    const formulas = job.formulas ?? []
    const rollups = job.rollups ?? []
    const { order } = analyzeFormulaFields(model.fields)
    const targets = order.filter((name) => formulas.includes(name))
    return prisma.$transaction(async (tx) => {
      const page = await tx.$queryRawUnsafe(`SELECT id FROM ${safe(model.tableName)} WHERE id > $1::uuid ORDER BY id LIMIT ${job.batchSize}`, job.cursor ?? ZERO)
      if (!page.length) return { done: true, scanned: 0, updated: 0, cursor: job.cursor }
      const ids = page.map((r) => r.id)
      if (rollups.length) await rollupBatch(tx, model, rollups, ids)
      let updated = 0
      if (targets.length) {
        const rows = await tx.$queryRawUnsafe(`SELECT * FROM ${safe(model.tableName)} WHERE id = ANY($1::uuid[]) ORDER BY id`, ids)
        for (const row of rows) {
          const computed = computeFormulaFields(model.fields, row, order)
          if (!targets.some((name) => String(computed[name] ?? null) !== String(normalize(row[name])))) continue
          const sets = targets.map((name, index) => `${safe(name)} = $${index + 2}`).join(', ')
          await tx.$executeRawUnsafe(`UPDATE ${safe(model.tableName)} SET ${sets} WHERE id = $1::uuid`, row.id, ...targets.map((name) => computed[name] ?? null))
          updated++
        }
      }
      const cursor = ids[ids.length - 1]
      await tx.moduleBackfillJob.update({ where: { id: job.id }, data: { cursor, scanned: { increment: ids.length }, updated: { increment: updated }, heartbeatAt: now() } })
      return { done: page.length < job.batchSize, scanned: ids.length, updated, cursor }
    }, { timeout: 30_000 })
  }

  // Takes the lease of a job (pending, or running with a dead heartbeat). null = someone else is working on it.
  async function claim(jobId) {
    const stale = new Date(now().getTime() - LEASE_MS)
    const taken = await prisma.moduleBackfillJob.updateMany({ where: { id: jobId, OR: [{ status: 'PENDING' }, { status: 'RUNNING', heartbeatAt: { lt: stale } }] }, data: { status: 'RUNNING', attempts: { increment: 1 }, heartbeatAt: now(), error: null } })
    return taken.count === 1 ? prisma.moduleBackfillJob.findUnique({ where: { id: jobId } }) : null
  }

  // models: the module's current model definitions (by table). maxBatches only exists so tests can stop a job part-way.
  async function runJob(jobId, { models, onProgress, maxBatches = Infinity } = {}) {
    const job = await claim(jobId)
    if (!job) return { skipped: true }
    const model = (models ?? []).find((m) => m.tableName === job.tableName) ?? await loadModel(job)
    if (!model) { await prisma.moduleBackfillJob.update({ where: { id: job.id }, data: { status: 'FAILED', error: 'MODEL_NOT_FOUND', finishedAt: now() } }); return { failed: true } }
    let batches = 0
    try {
      let current = job
      for (;;) {
        if (batches >= maxBatches) return { interrupted: true, scanned: current.scanned }
        const step = await runBatch(current, model)
        batches++
        current = await prisma.moduleBackfillJob.findUnique({ where: { id: job.id } })
        onProgress?.({ table: job.tableName, scanned: current.scanned, updated: current.updated })
        if (step.done) break
      }
      await prisma.moduleBackfillJob.update({ where: { id: job.id }, data: { status: 'DONE', finishedAt: now() } })
      return { done: true, scanned: current.scanned, updated: current.updated }
    } catch (error) {
      await prisma.moduleBackfillJob.update({ where: { id: job.id }, data: { status: 'FAILED', error: String(error?.message ?? error).slice(0, 500), finishedAt: now() } }).catch(() => {})
      throw error
    }
  }

  async function loadModel(job) {
    const row = await prisma.runlyModel.findFirst({ where: { moduleKey: job.moduleKey, tableName: job.tableName, enabled: true }, include: { fields: true } })
    if (!row) return null
    return { tableName: row.tableName, companyScoped: row.companyScoped, fields: row.schema?.fields ?? [] }
  }

  // Jobs left pending or running by an interrupted process: resume them from their checkpoint.
  async function resumePending({ moduleKey = null, onProgress } = {}) {
    const stale = new Date(now().getTime() - LEASE_MS)
    const jobs = await prisma.moduleBackfillJob.findMany({ where: { ...(moduleKey ? { moduleKey } : {}), OR: [{ status: 'PENDING' }, { status: 'RUNNING', heartbeatAt: { lt: stale } }] }, orderBy: { createdAt: 'asc' } })
    const results = []
    for (const job of jobs) results.push({ id: job.id, table: job.tableName, ...(await runJob(job.id, { onProgress })) })
    return results
  }

  async function listJobs({ moduleKey }) {
    return prisma.moduleBackfillJob.findMany({ where: { moduleKey }, orderBy: { createdAt: 'desc' }, take: 50 })
  }

  // previous: Map<tableName, previous model definition> read BEFORE the metadata sync, or null when
  // unknown (everything computed is refreshed). Returns { [table]: { formulas, rollups, scanned, updated } }.
  async function refreshModels({ moduleKey, models = [], previous = null, onProgress, batchSize = REFRESH_BATCH }) {
    const changes = new Map()
    for (const model of models) changes.set(model.tableName, computedChanges(model, previous?.get(model.tableName) ?? null))
    const childFormulas = new Map([...changes].map(([table, c]) => [table, new Set(c.formulas)]))
    const report = {}
    for (const model of models) {
      if (!(model.fields ?? []).some((f) => f.type === 'rollup' || f.type === 'formula')) continue
      const change = computedChanges(model, previous?.get(model.tableName) ?? null, childFormulas)
      const rollupSet = new Set(change.rollups)
      const readers = model.fields.filter((f) => f.type === 'formula' && [...rollupSet].some((name) => JSON.stringify(treeOf(f) ?? {}).includes(`"field":"${name}"`))).map((f) => f.name)
      const formulas = [...new Set([...change.formulas, ...readers])]
      if (!formulas.length && !change.rollups.length) continue
      // One open job per table: a second update while one is unfinished joins it and restarts it from the beginning (idempotent).
      const open = await prisma.moduleBackfillJob.findFirst({ where: { moduleKey, tableName: model.tableName, status: { in: ['PENDING', 'RUNNING'] } } })
      const job = open
        ? await prisma.moduleBackfillJob.update({ where: { id: open.id }, data: { formulas: [...new Set([...(open.formulas ?? []), ...formulas])], rollups: [...new Set([...(open.rollups ?? []), ...change.rollups])], cursor: null, scanned: 0, updated: 0, status: 'PENDING', heartbeatAt: now() } })
        : await prisma.moduleBackfillJob.create({ data: { moduleKey, tableName: model.tableName, formulas, rollups: change.rollups, batchSize } })
      const result = await runJob(job.id, { models: [model], onProgress })
      report[model.tableName] = { formulas, rollups: change.rollups, jobId: job.id, ...(result.done ? { scanned: result.scanned, updated: result.updated } : { pending: true }) }
    }
    return report
  }

  return { refreshModels, runJob, resumePending, listJobs }
}

function normalize(value) {
  if (value === undefined || value === null) return null
  if (value instanceof Date) return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`
  const text = String(value)
  return /^-?\d+(\.\d+)?$/.test(text) ? String(Number(text)) : text
}
