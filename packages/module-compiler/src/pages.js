// Composed pages (view kind COMPOSED): normalization, reference validation and file generation.
// Structure is checked by the engine (validatePageSchema); this file checks the references that
// need the whole definition: entities, fields, actions, target pages and their parameters.
import { pageNodeAsWidget, pagePathParams, validatePageSchema, walkPageNodes, PAGE_COMPONENTS } from '@runly/module-engine/browser'

const diagnostic = (path, code, message) => ({ path, code, message, severity: 'error' })
const SYSTEM_FIELDS = new Set(['id', 'created_at', 'updated_at'])
const NUMERIC = new Set(['number', 'decimal', 'rollup', 'formula'])

export function composedFileName(view) {
  const leaf = String(view.key).split('.').at(-1).replace(/[^a-z0-9_-]/g, '-')
  return `views/${leaf}.page-composed.js`
}

export function generateComposedView(view) {
  return `import { defineView } from '@runly/module-engine'

export default defineView(${JSON.stringify({ key: view.key, kind: 'COMPOSED', version: view.version ?? '0.1.0', schema: view.schema }, null, 2)})
`
}

// A page may be authored as a view with `schema`, or flat (title, path, params, root...).
export function normalizePageView(view, definition) {
  const slug = String(view.key).split('.').at(-1)
  const schema = view.schema ?? {
    title: view.title ?? definition.name, description: view.description, path: view.path ?? `/app/m/${definition.key}/${slug}`,
    params: view.params, permissionKey: view.permissionKey, layout: view.layout, root: view.root ?? [],
  }
  return { key: view.key, kind: 'COMPOSED', version: view.version ?? '0.1.0', generated: false, schema: JSON.parse(JSON.stringify(schema)) }
}

export function validatePageView(view, definition, viewIndex, errors, { permissionKeys, viewKeys, views }) {
  const base = `views[${viewIndex}]`
  const schema = view.schema
  const result = validatePageSchema(schema)
  for (const message of result.errors) errors.push(diagnostic(base, /forbidden/.test(message) ? 'UNSAFE_PAGE_CONTROL' : /not a known component|not a property|is not allowed/.test(message) ? 'UNKNOWN_PAGE_COMPONENT' : 'INVALID_PAGE', message))
  if (result.errors.length && !Array.isArray(schema?.root)) return
  if (schema.permissionKey && !permissionKeys.has(schema.permissionKey)) errors.push(diagnostic(`${base}.schema.permissionKey`, 'UNKNOWN_PERMISSION', `Page permission "${schema.permissionKey}" is not declared by the module.`))
  const entities = new Map((definition.entities ?? []).map((entity) => [entity.key, entity]))
  const params = new Set([...(schema.params ?? []).map((p) => p.name), ...pagePathParams(schema.path)])
  const hasField = (entity, field) => SYSTEM_FIELDS.has(field) || (entity.fields ?? []).some((f) => f.key === field || f.name === field)
  const fieldType = (entity, field) => (entity.fields ?? []).find((f) => f.key === field || f.name === field)?.type
  const pageByKey = new Map((views ?? []).filter((v) => v.kind === 'COMPOSED').map((v) => [v.key, v]))

  const checkEntity = (path, key) => { const entity = entities.get(key); if (!entity) errors.push(diagnostic(path, 'UNKNOWN_ENTITY', `Unknown entity "${key}".`)); return entity }
  const checkFields = (path, entity, list) => { for (const field of list.filter(Boolean)) if (!hasField(entity, field)) errors.push(diagnostic(path, 'UNKNOWN_FIELD', `Unknown field "${field}" of "${entity.key}".`)) }
  const checkLink = (path, link, entity) => {
    if (!link) return
    const target = pageByKey.get(link.page)
    if (!target) { errors.push(diagnostic(`${path}.page`, 'PAGE_LINK_NOT_FOUND', `Page "${link.page}" does not exist.`)); return }
    const targetParams = new Set([...(target.schema?.params ?? []).map((p) => p.name), ...pagePathParams(target.schema?.path)])
    for (const [name, value] of Object.entries(link.params ?? {})) {
      if (!targetParams.has(name)) errors.push(diagnostic(`${path}.params.${name}`, 'PAGE_PARAM_UNKNOWN', `Page "${link.page}" has no parameter "${name}".`))
      if (entity && !hasField(entity, value)) errors.push(diagnostic(`${path}.params.${name}`, 'UNKNOWN_FIELD', `Unknown field "${value}" of "${entity.key}".`))
    }
    for (const name of targetParams) if (!(name in (link.params ?? {})) && !params.has(name)) errors.push(diagnostic(path, 'PAGE_PARAM_MISSING', `Link to "${link.page}" must supply parameter "${name}".`))
  }
  const checkAction = (path, action, slot) => {
    if (action.type === 'navigate') {
      const target = pageByKey.get(action.page) ?? (views ?? []).find((v) => v.key === action.page)
      if (!target) errors.push(diagnostic(`${path}.page`, 'PAGE_LINK_NOT_FOUND', `Page "${action.page}" does not exist.`))
      else if (target.kind === 'COMPOSED') {
        const targetParams = new Set([...(target.schema?.params ?? []).map((p) => p.name), ...pagePathParams(target.schema?.path)])
        for (const name of targetParams) if (!params.has(name) && !(action.params && name in action.params)) errors.push(diagnostic(path, 'PAGE_PARAM_MISSING', `Navigation to "${action.page}" must supply parameter "${name}".`))
      }
    } else {
      const entity = checkEntity(`${path}.entity`, action.entity)
      if (entity && action.type === 'entityAction') {
        const declared = (entity.actions ?? []).find((a) => a.key === action.action)
        if (!declared) errors.push(diagnostic(`${path}.action`, 'UNKNOWN_ACTION', `Entity "${entity.key}" has no action "${action.action}".`))
        else if (slot && slot !== 'single' && !(declared.placements ?? []).includes(slot)) errors.push(diagnostic(`${path}.action`, 'ACTION_PLACEMENT_MISMATCH', `Action "${action.action}" is not declared for placement "${slot}".`))
      }
    }
  }

  walkPageNodes(schema.root, (node, _parent, _depth, path) => {
    const at = `${base}.schema.${path}`
    const spec = PAGE_COMPONENTS[node?.type]
    if (!spec) return
    if (spec.data) {
      const entity = checkEntity(`${at}.source.entity`, node.source?.entity)
      if (entity) {
        const widget = pageNodeAsWidget(node)
        const s = node.source ?? {}
        checkFields(at, entity, [s.aggregateField, s.groupBy, s.orderBy?.field, ...(s.filters ?? []).map((f) => f.field), ...(node.props?.columns ?? []), ...(node.props?.fields ?? []), node.props?.titleField, node.props?.subtitleField])
        if (widget && ['sum', 'avg'].includes(s.aggregate) && !NUMERIC.has(fieldType(entity, s.aggregateField))) errors.push(diagnostic(`${at}.source.aggregateField`, 'AGGREGATE_TYPE_MISMATCH', `${s.aggregate} requires a numeric field.`))
        checkLink(`${at}.props.open`, node.props?.open, entity)
        checkLink(`${at}.props.onSuccess`, node.props?.onSuccess, entity)
      }
    }
    if (node.type === 'actionButton' && node.actions) checkAction(`${at}.actions`, node.actions.primary ?? node.actions, 'single')
    for (const [slot, list] of Object.entries(spec.actions && !spec.actions.includes('single') ? (node.actions ?? {}) : {})) (Array.isArray(list) ? list : []).forEach((action, i) => checkAction(`${at}.actions.${slot}[${i}]`, action, slot))
  })
}
