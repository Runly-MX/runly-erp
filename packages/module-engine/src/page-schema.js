// Composed pages (view kind COMPOSED, engine feature `pages` v1).
//
// A page is a serializable tree of nodes. There is no JavaScript, no CSS and no query text anywhere in
// it: layout nodes arrange, component nodes read data through the same authorized dashboard source
// contract (entity, filters, aggregate...) and trigger the same declared actions as the rest of the product.
// Everything a node may carry is listed in PAGE_COMPONENTS; anything else is rejected.
import { validateDashboardSchema, DASHBOARD_MAX_LIST_LIMIT } from './dashboard-schema.js'
import { validateDataViewFilters, validateDataViewOrder } from './data-view-schema.js'
import { parseExpression, analyzeExpression, ExpressionError } from './expressions.js'

export const PAGE_VERSION = 1
export const PAGE_DEVICES = Object.freeze(['mobile', 'tablet', 'desktop'])
export const PAGE_LIMITS = Object.freeze({ maxNodes: 120, maxDepth: 8, maxDataNodes: 24, maxColumns: 12, maxTableColumns: 12, maxRowActions: 6 })
export const PAGE_PARAM_TYPES = Object.freeze(['text', 'uuid', 'number'])
export const PAGE_ACTION_TYPES = Object.freeze(['entityAction', 'navigate', 'openForm'])

const IDENTIFIER = /^[a-z][a-z0-9_]*$/
const NODE_ID = /^[a-z][A-Za-z0-9_]{0,39}$/
const PAGE_PATH = /^\/app\/m\/[a-z][a-z0-9]*\.[a-z][a-z0-9_]*(?:\/(?::[a-z][a-zA-Z0-9]*|[a-zA-Z0-9._~-]+))+$/
const SIZES = ['sm', 'md', 'lg']
const RESPONSIVE_KEYS = ['base', 'md', 'lg']
const int = (min, max) => ({ type: 'int', min, max })
const str = (max = 200) => ({ type: 'string', max })
const oneOf = (...values) => ({ type: 'enum', values })
const responsive = (min, max) => ({ type: 'responsive', min, max })
const fieldList = (max) => ({ type: 'fields', max })

// category: layout | content | data | action. children: which node types may be nested (null = none).
// data: the node reads records through `source`; context: a page parameter it needs; actions: where actions may sit.
export const PAGE_COMPONENTS = Object.freeze({
  container: { category: 'layout', label: 'Contenedor', props: { maxWidth: oneOf('md', 'lg', 'xl', 'full'), gap: oneOf(...SIZES), align: oneOf('start', 'center') }, children: '*' },
  section: { category: 'layout', label: 'Sección', props: { title: str(), description: str(400), gap: oneOf(...SIZES) }, children: '*' },
  row: { category: 'layout', label: 'Fila', props: { gap: oneOf(...SIZES), align: oneOf('start', 'center', 'end', 'stretch'), stack: oneOf('md', 'lg', 'never') }, children: ['column'] },
  column: { category: 'layout', label: 'Columna', props: { span: responsive(1, 12), order: responsive(0, 12) }, children: '*', parent: ['row'] },
  grid: { category: 'layout', label: 'Cuadrícula', props: { columns: responsive(1, 6), gap: oneOf(...SIZES) }, children: '*' },
  tabs: { category: 'layout', label: 'Pestañas', props: {}, children: ['tab'] },
  tab: { category: 'layout', label: 'Pestaña', props: { label: str(60) }, children: '*', parent: ['tabs'] },
  accordion: { category: 'layout', label: 'Acordeón', props: {}, children: ['accordionItem'] },
  accordionItem: { category: 'layout', label: 'Panel', props: { label: str(80), open: { type: 'boolean' } }, children: '*', parent: ['accordion'] },
  heading: { category: 'content', label: 'Encabezado', props: { text: { ...str(160), required: true }, level: int(1, 3), description: str(400) }, children: null },
  text: { category: 'content', label: 'Texto', props: { text: { ...str(2000), required: true }, tone: oneOf('default', 'muted') }, children: null },
  separator: { category: 'content', label: 'Separador', props: {}, children: null },
  card: { category: 'content', label: 'Tarjeta', props: { title: str(), description: str(400) }, children: '*' },
  stat: { category: 'data', label: 'Indicador', data: 'aggregate', props: { label: { ...str(80), required: true }, format: oneOf('number', 'currency', 'percentage'), currency: str(3) }, children: null },
  chart: { category: 'data', label: 'Gráfico', data: 'series', props: { title: { ...str(80), required: true }, chart: { ...oneOf('bar', 'line', 'pie', 'donut'), required: true } }, children: null },
  recordList: { category: 'data', label: 'Lista de registros', data: 'records', props: { title: str(80), titleField: { ...str(60), required: true }, subtitleField: str(60), emptyText: str(120), open: { type: 'link' } }, children: null },
  recordTable: { category: 'data', label: 'Tabla de registros', data: 'table', actions: ['row', 'bulk', 'toolbar'], props: { title: str(80), columns: { ...fieldList(PAGE_LIMITS.maxTableColumns), required: true }, emptyText: str(120), open: { type: 'link' } }, children: null },
  recordDetail: { category: 'data', label: 'Detalle de registro', data: 'record', context: 'recordParam', actions: ['detail'], props: { fields: fieldList(24), title: str(80) }, children: null },
  form: { category: 'data', label: 'Formulario', data: 'form', props: { mode: { ...oneOf('create', 'edit'), required: true }, title: str(80), onSuccess: { type: 'link' } }, children: null },
  actionButton: { category: 'action', label: 'Botón de acción', actions: ['single'], props: { label: { ...str(60), required: true }, variant: oneOf('primary', 'secondary', 'outline', 'ghost') }, children: null },
})

const ALL_TYPES = new Set(Object.keys(PAGE_COMPONENTS))
export const PAGE_COMPONENT_TYPES = Object.freeze([...ALL_TYPES])

// What a toolchain/renderer needs to know about each component (Hub, MCP, Builder palette).
export function describePageComponents() {
  return Object.entries(PAGE_COMPONENTS).map(([type, spec]) => ({
    type, label: spec.label, category: spec.category, data: spec.data ?? null, context: spec.context ?? null,
    actions: spec.actions ?? [], children: spec.children === '*' ? 'any' : spec.children ?? [], parent: spec.parent ?? null,
    props: Object.fromEntries(Object.entries(spec.props).map(([name, rule]) => [name, { ...rule }])),
    since: PAGE_VERSION,
  }))
}

export function pagePathParams(path) {
  return [...String(path ?? '').matchAll(/\/:([a-z][a-zA-Z0-9]*)/g)].map((match) => match[1])
}

// Depth-first walk; visit(node, parent, depth, path).
export function walkPageNodes(nodes, visit, parent = null, depth = 1, base = 'root') {
  for (const [index, node] of (Array.isArray(nodes) ? nodes : []).entries()) {
    const path = `${base}[${index}]`
    visit(node, parent, depth, path)
    if (Array.isArray(node?.children)) walkPageNodes(node.children, visit, node, depth + 1, `${path}.children`)
  }
}

function validateProp(name, rule, value, at, errors) {
  const bad = (message) => errors.push(`${at}.props.${name} ${message}`)
  if (rule.type === 'string') { if (typeof value !== 'string' || !value.trim() || value.length > rule.max) bad(`must be text of up to ${rule.max} characters`) }
  else if (rule.type === 'enum') { if (!rule.values.includes(value)) bad(`must be one of ${rule.values.join(', ')}`) }
  else if (rule.type === 'int') { if (!Number.isInteger(value) || value < rule.min || value > rule.max) bad(`must be an integer from ${rule.min} to ${rule.max}`) }
  else if (rule.type === 'boolean') { if (typeof value !== 'boolean') bad('must be boolean') }
  else if (rule.type === 'fields') { if (!Array.isArray(value) || !value.length || value.length > rule.max || !value.every((field) => IDENTIFIER.test(field ?? ''))) bad(`must list 1-${rule.max} field identifiers`) }
  else if (rule.type === 'responsive') {
    const ok = Number.isInteger(value) ? value >= rule.min && value <= rule.max
      : value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0 && Object.entries(value).every(([key, v]) => RESPONSIVE_KEYS.includes(key) && Number.isInteger(v) && v >= rule.min && v <= rule.max)
    if (!ok) bad(`must be an integer or { base, md, lg } from ${rule.min} to ${rule.max}`)
  } else if (rule.type === 'link') {
    if (!value || typeof value !== 'object' || typeof value.page !== 'string' || !value.page) bad('must be { page, params? }')
    else if (value.params !== undefined && (typeof value.params !== 'object' || Array.isArray(value.params) || !Object.values(value.params).every((v) => typeof v === 'string' && IDENTIFIER.test(v)))) bad('params must map page parameters to field identifiers')
  }
}

export function validatePageAction(action, at, errors, { scope } = {}) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) { errors.push(`${at} must be an object`); return }
  if (!PAGE_ACTION_TYPES.includes(action.type)) { errors.push(`${at}.type must be one of ${PAGE_ACTION_TYPES.join(', ')}`); return }
  if (['sql', 'script', 'code', 'url', 'href', 'handler'].some((key) => key in action)) errors.push(`${at} contains forbidden controls`)
  if (action.type === 'entityAction') {
    if (!IDENTIFIER.test(action.entity ?? '')) errors.push(`${at}.entity is required`)
    if (!IDENTIFIER.test(action.action ?? '')) errors.push(`${at}.action is required`)
    if (scope === 'row' && action.scope !== undefined && action.scope !== 'record') errors.push(`${at}.scope must be record in row actions`)
    if (scope === 'bulk' && action.scope !== undefined && action.scope !== 'selection') errors.push(`${at}.scope must be selection in bulk actions`)
  } else if (action.type === 'navigate') {
    if (typeof action.page !== 'string' || !action.page) errors.push(`${at}.page is required`)
  } else if (action.type === 'openForm') {
    if (!IDENTIFIER.test(action.entity ?? '')) errors.push(`${at}.entity is required`)
  }
  if (action.label !== undefined && (typeof action.label !== 'string' || action.label.length > 60)) errors.push(`${at}.label must be up to 60 characters`)
  if (action.refresh !== undefined && (!Array.isArray(action.refresh) || !action.refresh.every((id) => NODE_ID.test(id ?? '')))) errors.push(`${at}.refresh must list node ids`)
}

// The data node as a dashboard widget: one validator for sources, filters, limits and forbidden query controls.
export function pageNodeAsWidget(node) {
  const spec = PAGE_COMPONENTS[node.type]
  const source = node.source ?? {}
  const props = node.props ?? {}
  if (node.type === 'stat') return { key: node.id, type: 'stat', label: props.label, format: props.format, currency: props.currency, source }
  if (node.type === 'chart') return { key: node.id, type: 'chart', title: props.title, chart: props.chart, source }
  if (spec?.data === 'records') return { key: node.id, type: 'list', title: props.title ?? node.id, display: { titleField: props.titleField, subtitleField: props.subtitleField }, source }
  return null
}

function validateDataNode(node, spec, at, params, errors) {
  const source = node.source
  if (!source || typeof source !== 'object' || Array.isArray(source)) { errors.push(`${at}.source is required`); return }
  if (['sql', 'query', 'table', 'companyId', 'company_id', 'companyScoped'].some((key) => key in source)) errors.push(`${at}.source contains forbidden query controls`)
  if (!IDENTIFIER.test(source.entity ?? '')) errors.push(`${at}.source.entity is required`)
  if (spec.data === 'aggregate' || spec.data === 'series' || spec.data === 'records') {
    const widget = pageNodeAsWidget(node)
    const result = validateDashboardSchema({ title: 'page', path: '/app/m/x.y/p', widgets: [widget] })
    for (const message of result.errors) if (!/widgets must be a non-empty|schema\.title|schema\.path/.test(message)) errors.push(`${at}: ${message.replace(/^DASHBOARD schema\.widgets\[0\]\./, '')}`)
  } else if (spec.data === 'table') {
    errors.push(...validateDataViewFilters(source.filters, `${at}.source.filters`), ...validateDataViewOrder(source.orderBy, `${at}.source.orderBy`))
    if (source.pageSize !== undefined && (!Number.isInteger(source.pageSize) || source.pageSize < 1 || source.pageSize > DASHBOARD_MAX_LIST_LIMIT)) errors.push(`${at}.source.pageSize must be between 1 and ${DASHBOARD_MAX_LIST_LIMIT}`)
  } else if (spec.data === 'record' || (spec.data === 'form' && node.props?.mode === 'edit')) {
    if (!params.has(source.recordParam)) errors.push(`${at}.source.recordParam must name a page parameter declared in the path`)
  }
  for (const [index, filter] of (Array.isArray(source.filters) ? source.filters : []).entries()) {
    const value = filter?.value
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (Object.keys(value).join() !== 'param' || !params.has(value.param)) errors.push(`${at}.source.filters[${index}].value must be a literal or { param } naming a page parameter`)
    }
  }
}

// Returns { valid, errors, dataNodes }. Never throws. Structure only: entities, fields, actions and
// pages of the module are checked by the compiler, which knows the definition.
export function validatePageSchema(schema) {
  const errors = []
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return { valid: false, errors: ['COMPOSED schema must be a plain object'], dataNodes: [] }
  if (!schema.title || typeof schema.title !== 'string') errors.push('COMPOSED schema.title is required')
  if (schema.description !== undefined && (typeof schema.description !== 'string' || schema.description.length > 400)) errors.push('COMPOSED schema.description must be up to 400 characters')
  if (typeof schema.path !== 'string' || !PAGE_PATH.test(schema.path) || schema.path.includes('..')) errors.push('COMPOSED schema.path must stay inside /app/m/<moduleKey> (":name" segments declare parameters)')
  const params = new Map()
  for (const [index, param] of (Array.isArray(schema.params) ? schema.params : []).entries()) {
    if (!/^[a-z][a-zA-Z0-9]*$/.test(param?.name ?? '') || !PAGE_PARAM_TYPES.includes(param?.type ?? 'text')) errors.push(`COMPOSED schema.params[${index}] needs a name and a type of ${PAGE_PARAM_TYPES.join(', ')}`)
    else params.set(param.name, param.type ?? 'text')
  }
  for (const name of pagePathParams(schema.path)) if (!params.has(name)) params.set(name, 'text')
  if (schema.params !== undefined && !Array.isArray(schema.params)) errors.push('COMPOSED schema.params must be an array')
  if (schema.layout?.maxWidth !== undefined && !['md', 'lg', 'xl', 'full'].includes(schema.layout.maxWidth)) errors.push('COMPOSED schema.layout.maxWidth is unsupported')
  if (schema.layout?.gap !== undefined && !SIZES.includes(schema.layout.gap)) errors.push('COMPOSED schema.layout.gap is unsupported')
  if (!Array.isArray(schema.root) || schema.root.length === 0) errors.push('COMPOSED schema.root must be a non-empty array of nodes')

  const ids = new Set()
  const dataNodes = []
  let count = 0
  const paramNames = new Set(params.keys())
  walkPageNodes(schema.root, (node, parent, depth, path) => {
    const at = `COMPOSED ${path}`
    if (++count > PAGE_LIMITS.maxNodes) { if (count === PAGE_LIMITS.maxNodes + 1) errors.push(`COMPOSED supports at most ${PAGE_LIMITS.maxNodes} nodes`); return }
    if (!node || typeof node !== 'object' || Array.isArray(node)) { errors.push(`${at} must be an object`); return }
    if (depth > PAGE_LIMITS.maxDepth) errors.push(`${at} exceeds the nesting limit of ${PAGE_LIMITS.maxDepth}`)
    if (!NODE_ID.test(node.id ?? '')) errors.push(`${at}.id must be a stable identifier`)
    else if (ids.has(node.id)) errors.push(`${at}.id "${node.id}" is duplicated`)
    ids.add(node.id)
    const spec = PAGE_COMPONENTS[node.type]
    if (!spec) { errors.push(`${at}.type "${node.type}" is not a known component`); return }
    const allowedKeys = ['id', 'type', 'props', 'source', 'actions', 'visible', 'children', 'label']
    for (const key of Object.keys(node)) if (!allowedKeys.includes(key)) errors.push(`${at}.${key} is not allowed`)
    const parentSpec = parent ? PAGE_COMPONENTS[parent.type] : null
    if (spec.parent && !spec.parent.includes(parent?.type)) errors.push(`${at}: ${node.type} must be placed inside ${spec.parent.join(' or ')}`)
    if (parentSpec && Array.isArray(parentSpec.children) && !parentSpec.children.includes(node.type)) errors.push(`${at}: ${parent.type} only accepts ${parentSpec.children.join(', ')}`)
    if (parentSpec && parentSpec.children === null) errors.push(`${at}: ${parent.type} cannot have children`)
    if (!spec.children && Array.isArray(node.children) && node.children.length) errors.push(`${at}: ${node.type} cannot have children`)
    if (!spec.parent && spec.category === 'layout' && parentSpec && parentSpec.children !== '*' && !parentSpec.children?.includes?.(node.type)) errors.push(`${at}: not allowed inside ${parent.type}`)
    const props = node.props ?? {}
    if (typeof props !== 'object' || Array.isArray(props)) { errors.push(`${at}.props must be an object`); return }
    for (const key of Object.keys(props)) if (!(key in spec.props)) errors.push(`${at}.props.${key} is not a property of ${node.type}`)
    for (const [name, rule] of Object.entries(spec.props)) {
      if (props[name] === undefined) { if (rule.required) errors.push(`${at}.props.${name} is required`) } else validateProp(name, rule, props[name], at, errors)
    }
    if (spec.data) { dataNodes.push(node); validateDataNode(node, spec, at, paramNames, errors) } else if (node.source !== undefined) errors.push(`${at}.source is not allowed on ${node.type}`)
    if (spec.children === '*' && node.children !== undefined && !Array.isArray(node.children)) errors.push(`${at}.children must be an array`)
    // Actions: where each component accepts them.
    if (node.actions !== undefined) {
      if (!spec.actions) errors.push(`${at}.actions is not allowed on ${node.type}`)
      else if (spec.actions.includes('single')) {
        validatePageAction(node.actions.primary ?? node.actions, `${at}.actions`, errors)
      } else for (const [slot, list] of Object.entries(node.actions)) {
        if (!spec.actions.includes(slot)) { errors.push(`${at}.actions.${slot} is not an action slot of ${node.type}`); continue }
        if (!Array.isArray(list) || list.length > PAGE_LIMITS.maxRowActions) { errors.push(`${at}.actions.${slot} must list up to ${PAGE_LIMITS.maxRowActions} actions`); continue }
        list.forEach((action, i) => validatePageAction(action, `${at}.actions.${slot}[${i}]`, errors, { scope: slot }))
      }
    } else if (node.type === 'actionButton') errors.push(`${at}.actions is required`)
    if (node.visible !== undefined) {
      const visible = node.visible
      if (!visible || typeof visible !== 'object' || Array.isArray(visible)) errors.push(`${at}.visible must be an object`)
      else {
        if (visible.devices !== undefined && (!Array.isArray(visible.devices) || !visible.devices.length || !visible.devices.every((d) => PAGE_DEVICES.includes(d)))) errors.push(`${at}.visible.devices must list ${PAGE_DEVICES.join(', ')}`)
        if (visible.when !== undefined) {
          try {
            const scope = new Map([...params].map(([name, type]) => [`params.${name}`, type === 'number' ? 'number' : 'text']))
            analyzeExpression(parseExpression(visible.when), { fields: scope })
          } catch (error) {
            if (!(error instanceof ExpressionError)) throw error
            errors.push(`${at}.visible.when: ${error.message}`)
          }
        }
      }
    }
  })
  if (dataNodes.length > PAGE_LIMITS.maxDataNodes) errors.push(`COMPOSED supports at most ${PAGE_LIMITS.maxDataNodes} data components per page`)
  return { valid: errors.length === 0, errors, dataNodes: dataNodes.map((node) => node.id) }
}
