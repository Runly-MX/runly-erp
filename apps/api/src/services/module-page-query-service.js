// Data for composed pages (view kind COMPOSED). One request carries every data node of the page, so
// components never fan out into N+1 calls. Nodes become dashboard-style sources and run through the
// same authorized query service: company scope, soft delete, derived-field guard, bounded limits.
import { PAGE_COMPONENTS, pageNodeAsWidget, walkPageNodes, validatePageSchema } from '@runly/module-engine'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function coerceParam(type, value) {
  if (value === undefined || value === null || value === '') return undefined
  if (type === 'uuid') return UUID.test(String(value)) ? String(value).toLowerCase() : undefined
  if (type === 'number') { const n = Number(value); return Number.isFinite(n) ? n : undefined }
  return String(value).slice(0, 200)
}

// Declared parameters -> typed values. Anything undeclared is dropped; invalid values are absent.
export function resolveParams(schema, raw = {}) {
  const types = new Map((schema.params ?? []).map((p) => [p.name, p.type ?? 'text']))
  for (const match of String(schema.path).matchAll(/\/:([a-z][a-zA-Z0-9]*)/g)) if (!types.has(match[1])) types.set(match[1], 'text')
  return Object.fromEntries([...types].map(([name, type]) => [name, coerceParam(type, raw?.[name])]))
}

// Entities a set of nodes reads: the route checks `<slug>.<entity>.read` for each.
export function pageReadEntities(schema, nodeIds) {
  const wanted = nodeIds ? new Set(nodeIds) : null
  const entities = new Set()
  walkPageNodes(schema.root, (node) => { if (PAGE_COMPONENTS[node.type]?.data && (!wanted || wanted.has(node.id)) && node.source?.entity) entities.add(node.source.entity) })
  return [...entities]
}

function widgetFor(node, params, paging) {
  const spec = PAGE_COMPONENTS[node.type]
  const source = { ...node.source }
  const missing = []
  source.filters = (source.filters ?? []).map((filter) => {
    if (filter?.value && typeof filter.value === 'object' && !Array.isArray(filter.value)) {
      const value = params[filter.value.param]
      if (value === undefined) missing.push(filter.value.param)
      return { ...filter, value }
    }
    return filter
  })
  if (missing.length) return { error: { code: 'PARAM_REQUIRED', message: 'Falta un parámetro de la página.' } }
  if (spec.data === 'table') return { widget: { key: node.id, type: 'table', display: { columns: node.props.columns }, source: { ...source, page: Number.isInteger(paging?.[node.id]) ? paging[node.id] : 1 } } }
  if (spec.data === 'record') {
    if (params[source.recordParam] === undefined) return { error: { code: 'PARAM_REQUIRED', message: 'Falta el registro solicitado.' } }
    return { widget: { key: node.id, type: 'table', display: { columns: node.props.fields ?? [] }, source: { entity: source.entity, pageSize: 1, filters: [{ field: 'id', operator: 'eq', value: params[source.recordParam] }] } } }
  }
  const widget = pageNodeAsWidget({ ...node, source })
  return widget ? { widget } : null
}

export function createModulePageQueryService({ dashboardQuery }) {
  async function executePage({ moduleKey, schema, nodeIds, params, paging, companyId, tenant }) {
    const check = validatePageSchema(schema)
    if (!check.valid) throw Object.assign(new Error('INVALID_PAGE'), { code: 'INVALID_PAGE', details: check.errors })
    const typed = resolveParams(schema, params)
    const wanted = nodeIds ? new Set(nodeIds) : null
    const nodes = []
    walkPageNodes(schema.root, (node) => { if (PAGE_COMPONENTS[node.type]?.data && (!wanted || wanted.has(node.id))) nodes.push(node) })
    if (wanted && nodes.length !== wanted.size) throw Object.assign(new Error('UNKNOWN_NODE'), { code: 'UNKNOWN_NODE' })
    const entries = await Promise.all(nodes.map(async (node) => {
      const built = widgetFor(node, typed, paging)
      if (!built) return [node.id, { status: 'success', data: { kind: 'none' } }]
      if (built.error) return [node.id, { status: 'error', error: built.error }]
      const [, result] = Object.entries(await dashboardQuery.executeDashboard({ moduleKey, widgets: [built.widget], companyId, tenant }))[0]
      return [node.id, result]
    }))
    return Object.fromEntries(entries)
  }
  return { executePage }
}
