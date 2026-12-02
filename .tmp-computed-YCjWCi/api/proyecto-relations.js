// Generated: same-module relation integrity for proyecto.
import { ProyectosDemoServiceError } from './service-helpers.js'

// Every relation value must point to an existing, enabled record of the
// same company.
export async function assertRelationTargets(db, { companyId, data }) {

}

// Runs before a proyecto is disabled (inside the caller's transaction):
// restrict rules first, then setNull, then cascade through each child's own
// service so its rules apply too.
export async function beforeDisable(db, { companyId, id, actorId }) {
  {
    const rows = await db.$queryRaw`SELECT COUNT(*)::int AS total FROM proyectos_demo_tarea WHERE proyecto = ${id} AND company_id = ${companyId} AND enabled = true`
    const total = Number(rows[0]?.total ?? 0)
    if (total > 0) throw new ProyectosDemoServiceError('No se puede desactivar: ' + total + ' Tareas lo usan.', 409)
  }
}

// Relations to system entities, resolved through moduleContext.relations
// (the owning module's permissions and company scope).
export const EXTERNAL_RELATIONS = []

export async function assertExternalTargets(c, moduleContext, data) {
  const relations = moduleContext?.relations
  if (!relations) return
  for (const relation of EXTERNAL_RELATIONS) {
    const value = data?.[relation.field]
    if (value === undefined || value === null || value === '') continue
    const found = await relations.resolve(c, relation.type, [String(value)])
    if (!found.has(String(value))) throw new ProyectosDemoServiceError('El registro seleccionado en "' + relation.label + '" no existe, está inactivo o no tienes acceso.', 400)
  }
}

// Adds <field>__label ("Título · detalle") and <field>__url to each row.
export async function withExternalLabels(c, moduleContext, rows) {
  const relations = moduleContext?.relations
  if (!relations || !Array.isArray(rows)) return rows
  for (const relation of EXTERNAL_RELATIONS) {
    const ids = [...new Set(rows.map((row) => row?.[relation.field]).filter(Boolean).map(String))]
    if (!ids.length) continue
    const found = await relations.resolve(c, relation.type, ids).catch(() => new Map())
    for (const row of rows) {
      const value = row?.[relation.field]
      if (!value) continue
      const hit = found.get(String(value))
      row[relation.field + '__label'] = hit ? (hit.subtitle ? hit.title + ' · ' + hit.subtitle : hit.title) : 'No disponible (inactivo o sin acceso)'
      row[relation.field + '__url'] = hit?.url ?? null
    }
  }
  return rows
}
