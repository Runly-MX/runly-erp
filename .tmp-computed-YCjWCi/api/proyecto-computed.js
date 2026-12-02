// Generated: computed fields and check rules of Proyecto. Edit them in the Module Builder.
import { computeFormulaFields, evaluateExpression, fieldTypeMap } from '@runly/module-engine'

const FIELDS = [{"name":"nombre","type":"text"},{"name":"horas_estimadas","type":"decimal"},{"name":"horas_reales","type":"rollup"},{"name":"tareas","type":"rollup"},{"name":"mayor_tarea","type":"rollup"},{"name":"avance","type":"formula","resultType":"number","formula":{"tree":{"op":"if","args":[{"op":"gt","args":[{"field":"horas_estimadas"},{"value":0}]},{"op":"round","args":[{"op":"mul","args":[{"op":"div","args":[{"field":"horas_reales"},{"field":"horas_estimadas"}]},{"value":100}]},{"value":1}]},{"value":0}]}}}]
const ORDER = ["avance"]
const ROLLUPS = ["horas_reales","tareas","mayor_tarea"]
const INITIAL_ROLLUPS = {"horas_reales":0,"tareas":0,"mayor_tarea":null}
const CHECKS = []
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

// Recomputes the rollups of one record (and the formulas that read them).
export async function refreshRollups(prisma, { companyId, id }) {
  const rows = await prisma.$queryRaw`SELECT * FROM proyectos_demo_proyecto WHERE id = ${id} AND company_id = ${companyId} FOR UPDATE`
  const parent = rows[0]
  if (!parent) return null
  const values = {}
  {
    const [row] = await prisma.$queryRaw`SELECT COALESCE(SUM(c.horas), 0) AS v FROM proyectos_demo_tarea c WHERE c.proyecto = ${id} AND c.company_id = ${companyId} AND c.enabled = true`
    values.horas_reales = row?.v === null || row?.v === undefined ? null : Number(row.v)
  }
  {
    const [row] = await prisma.$queryRaw`SELECT COUNT(*) AS v FROM proyectos_demo_tarea c WHERE c.proyecto = ${id} AND c.company_id = ${companyId} AND c.enabled = true`
    values.tareas = row?.v === null || row?.v === undefined ? null : Number(row.v)
  }
  {
    const [row] = await prisma.$queryRaw`SELECT MAX(c.horas) AS v FROM proyectos_demo_tarea c WHERE c.proyecto = ${id} AND c.company_id = ${companyId} AND c.enabled = true`
    values.mayor_tarea = row?.v === null || row?.v === undefined ? null : Number(row.v)
  }
  const computed = computeFormulaFields(FIELDS, { ...parent, ...values }, ORDER)
  const all = { ...values, ...computed }
  await prisma.$queryRaw`UPDATE proyectos_demo_proyecto SET horas_reales = ${all.horas_reales ?? null}, tareas = ${all.tareas ?? null}, mayor_tarea = ${all.mayor_tarea ?? null}, avance = ${all.avance ?? null}, updated_at = now() WHERE id = ${id} AND company_id = ${companyId} RETURNING id`
  return all
}
