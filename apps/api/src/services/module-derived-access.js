// Derived values (rollups, and formulas that read them) carry data of ANOTHER entity. Whoever can
// read the owner record but not that entity must not see them, nor infer them through filters,
// ordering, grouping, totals or chart widgets. The generated routes mask them per request; this
// guard covers the shared view services (dashboards, reports, calendars, kanban).
import { expressionDependencies } from '@runly/module-engine'

// Map<field name, Set<entity key>> from a stored model definition (RunlyModel.schema).
export function restrictedFieldMap(model, moduleKey) {
  const slug = moduleKey.split('.').at(-1)
  const prefix = `${slug}_`
  const fields = model?.schema?.fields ?? []
  const map = new Map()
  for (const field of fields) {
    if (field.type !== 'rollup' || !field.rollup?.table) continue
    const table = String(field.rollup.table)
    map.set(field.name, new Set([table.startsWith(prefix) ? table.slice(prefix.length) : table]))
  }
  let grew = true
  while (grew) {
    grew = false
    for (const field of fields) {
      if (field.type !== 'formula') continue
      const needed = new Set()
      for (const dep of expressionDependencies(field.formula?.tree ?? {})) for (const key of map.get(dep) ?? []) needed.add(key)
      if (needed.size && needed.size > (map.get(field.name)?.size ?? 0)) { map.set(field.name, needed); grew = true }
    }
  }
  return map
}

// Fields of `model` the caller cannot see. tenant = c.get('tenantContext').
export function hiddenDerivedFields(model, moduleKey, tenant) {
  if (tenant?.isAdmin) return new Set()
  const slug = moduleKey.split('.').at(-1)
  const hidden = new Set()
  for (const [name, entities] of restrictedFieldMap(model, moduleKey)) {
    if (![...entities].every((entity) => tenant?.permissionSet?.has(`${slug}.${entity}.read`))) hidden.add(name)
  }
  return hidden
}

// Every string in a view/widget definition that names a hidden field (filters, grouping, measures,
// ordering, display fields...). Conservative: any mention blocks the query, so no channel remains.
export function referencedHiddenFields(definition, hidden) {
  if (!hidden.size) return []
  const found = new Set()
  const walk = (node) => {
    if (typeof node === 'string') { if (hidden.has(node)) found.add(node) } else if (Array.isArray(node)) node.forEach(walk)
    else if (node && typeof node === 'object') Object.values(node).forEach(walk)
  }
  walk(definition)
  return [...found]
}

export const FORBIDDEN_DERIVED = 'FORBIDDEN_DERIVED_FIELD'

// Throws a generic, value-free error when the definition touches a field the caller cannot see.
export async function assertDerivedAccess({ prisma, moduleKey, entity, definition, tenant }) {
  if (tenant?.isAdmin) return
  const slug = moduleKey.split('.').at(-1)
  const model = await prisma.runlyModel.findFirst({
    where: { moduleKey, enabled: true, name: { in: [entity, `${slug}.${entity}`] } },
    select: { schema: true },
  })
  if (!model) return
  if (referencedHiddenFields(definition, hiddenDerivedFields(model, moduleKey, tenant)).length) {
    throw Object.assign(new Error(FORBIDDEN_DERIVED), { code: FORBIDDEN_DERIVED })
  }
}

// Can SUM/AVG run over this field? Stored decimals and integers, rollups, and formulas that return a number.
export function isNumericModelField(model, field) {
  if (['number', 'decimal', 'rollup'].includes(field?.type)) return true
  if (field?.type !== 'formula') return false
  return (model?.schema?.fields ?? []).find((item) => item.name === field.name)?.resultType === 'number'
}
