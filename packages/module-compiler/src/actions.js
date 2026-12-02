// Declarative business actions of an entity (entity.actions[]), contract version 1.
//
//   { key, label, description?, icon?, variant?, placements: ['row','detail','bulk','toolbar'],
//     permission?, visibleWhen?, enabledWhen?, disabledReason?,
//     params?: [{ key, label, type, required?, options?, default?, hint? }],
//     confirm?: { title?, message?, destructive? },
//     steps: [ { op, ... } ], success?, failure?, after?: 'refresh'|'close'|'list',
//     bulk?: { mode?: 'partial'|'atomic', max?: number } }
//
// Business steps (executed by the server through the entity services, so formulas, rollups, uniques,
// checks, relation integrity and permissions all run): update, transition, setEnabled, delete (soft),
// create, automation. Presentation steps (executed by the client, never mutate): openForm, openRecord,
// openView, navigate, message, refresh. An action is business or presentation, never both.
// Expressions are the shared language (module-engine). Context names: the record's fields,
// record_id, user_id, user_name, user_is_admin, company_id, today, selected_count and param_<key>.
// There is no JavaScript anywhere: steps are data.
import {
  ExpressionError, FIELD_EXPRESSION_TYPE, analyzeExpression, expressionDependencies, fieldTypeMap, parseExpression,
} from '@runly/module-engine/browser'
import { isComputed, isRollup, isFormula, fieldName, restrictedFields } from './computed.js'

export const ACTION_VERSION = 1
export const ACTION_PLACEMENTS = ['row', 'detail', 'bulk', 'toolbar']
export const ACTION_VARIANTS = ['primary', 'secondary', 'outline', 'destructive', 'ghost']
export const BUSINESS_OPS = ['update', 'transition', 'setEnabled', 'delete', 'create', 'automation', 'emit']
export const PRESENTATION_OPS = ['openForm', 'openRecord', 'openView', 'navigate', 'message', 'refresh']
export const PARAM_TYPES = ['text', 'textarea', 'number', 'decimal', 'boolean', 'select', 'date']
// Lucide icons the renderer resolves for action buttons.
export const ACTION_ICON_NAMES = ['Check', 'CheckCircle', 'X', 'XCircle', 'Ban', 'Power', 'PowerOff', 'UserPlus', 'UserCheck', 'Users', 'MapPin', 'RotateCcw', 'Clock', 'Copy', 'Send', 'Plus', 'Pencil', 'Trash2', 'Archive', 'Download', 'Upload', 'Play', 'Pause', 'Flag', 'Star', 'Bell', 'Mail', 'Phone', 'FileText', 'Printer', 'Share2', 'Lock', 'Unlock', 'ThumbsUp', 'ThumbsDown', 'Truck', 'Package', 'DollarSign', 'Calendar', 'ArrowRight', 'RefreshCw', 'Eye', 'ExternalLink']
export const MAX_ACTIONS = 12
export const MAX_STEPS = 8
export const MAX_PARAMS = 6
export const MAX_BULK = 100
export const DEFAULT_BULK = 50
export const CONTEXT_NAMES = ['record_id', 'user_id', 'user_name', 'user_is_admin', 'company_id', 'today', 'selected_count']
const IDENTIFIER = /^[a-z][a-z0-9_]*$/
const WRITABLE_TYPES = new Set(['text', 'textarea', 'number', 'decimal', 'boolean', 'select', 'date', 'email', 'phone', 'color', 'relation', 'markdown'])
const SAFE_MODULE_PATH = /^\/app\/m\/[a-z][a-z0-9]*\.[a-z][a-z0-9_]*(?:\/[a-zA-Z0-9._~-]+)*\/?$/
const diagnostic = (path, code, message) => ({ path, code, message, severity: 'error' })

export const isPresentationOp = (op) => PRESENTATION_OPS.includes(op)
export const actionKind = (action) => ((action.steps ?? []).length && (action.steps ?? []).every((step) => isPresentationOp(step?.op)) ? 'presentation' : 'business')

// Template text with {{ expression }} segments: [{ text } | { expression }].
export function parseTemplate(text) {
  const parts = []
  let rest = String(text ?? '')
  for (;;) {
    const open = rest.indexOf('{{')
    if (open < 0) { if (rest) parts.push({ text: rest }); break }
    if (open > 0) parts.push({ text: rest.slice(0, open) })
    const close = rest.indexOf('}}', open)
    if (close < 0) throw new ExpressionError('EXPR_SYNTAX', 'Falta «}}» para cerrar la expresión del mensaje.')
    parts.push({ expression: rest.slice(open + 2, close).trim() })
    rest = rest.slice(close + 2)
  }
  return parts
}

function paramType(param) { return param.type === 'number' || param.type === 'decimal' ? 'number' : param.type === 'boolean' ? 'boolean' : param.type === 'date' ? 'date' : 'text' }

// Typed context for expressions of one action. withParams: parameters exist (steps, success, defaults of later params).
export function contextTypes(entity, action, { withParams = false } = {}) {
  const map = fieldTypeMap((entity.fields ?? []).map((f) => ({ name: fieldName(f), type: f.type, resultType: f.resultType })))
  for (const f of entity.fields ?? []) if (f.type === 'relation') map.set(fieldName(f), 'text')
  for (const [name, type] of [['record_id', 'text'], ['user_id', 'text'], ['user_name', 'text'], ['user_is_admin', 'boolean'], ['company_id', 'text'], ['today', 'date'], ['selected_count', 'number']]) map.set(name, type)
  if (withParams) for (const param of action.params ?? []) map.set(`param_${param.key}`, paramType(param))
  return map
}

function check(text, types, expected, path, errors, { allowEmpty = false } = {}) {
  if (text === undefined || text === null || text === '') { if (!allowEmpty) errors.push(diagnostic(path, 'EXPR_MISSING', 'Falta la expresión.')); return null }
  try {
    const tree = parseExpression(String(text))
    const { type, dependencies } = analyzeExpression(tree, { fields: types })
    if (expected && type !== 'any' && type !== expected) errors.push(diagnostic(path, 'EXPR_RESULT_MISMATCH', `La expresión devuelve ${type} y se esperaba ${expected}.`))
    return { tree, dependencies }
  } catch (error) {
    if (!(error instanceof ExpressionError)) throw error
    errors.push(diagnostic(path, error.code, error.message))
    return null
  }
}

function checkTemplate(text, types, path, errors) {
  try {
    for (const part of parseTemplate(text)) if (part.expression !== undefined) check(part.expression, types, null, path, errors)
  } catch (error) {
    if (!(error instanceof ExpressionError)) throw error
    errors.push(diagnostic(path, error.code, error.message))
  }
}

function checkSet(set, targetEntity, types, path, errors, { requireAll = false } = {}) {
  if (!set || typeof set !== 'object' || Array.isArray(set) || !Object.keys(set).length) { errors.push(diagnostic(path, 'ACTION_SET_REQUIRED', 'Indica al menos un campo y su valor.')); return }
  const fields = new Map((targetEntity.fields ?? []).map((f) => [fieldName(f), f]))
  for (const [name, expression] of Object.entries(set)) {
    const field = fields.get(name)
    const at = `${path}.${name}`
    if (!field) { errors.push(diagnostic(at, 'ACTION_UNKNOWN_FIELD', `El campo «${name}» no existe en ${targetEntity.label ?? targetEntity.key}.`)); continue }
    if (isComputed(field)) { errors.push(diagnostic(at, 'ACTION_COMPUTED_FIELD', `«${name}» es calculado: lo escribe el servidor.`)); continue }
    if (field.targetExternal) { errors.push(diagnostic(at, 'ACTION_EXTERNAL_RELATION', `«${name}» apunta a otro módulo del sistema: una acción no puede escribirlo (usa el formulario).`)); continue }
    if (!WRITABLE_TYPES.has(field.type)) { errors.push(diagnostic(at, 'ACTION_FIELD_TYPE', `Un campo ${field.type} no se puede asignar desde una acción.`)); continue }
    const expected = field.type === 'relation' ? 'text' : FIELD_EXPRESSION_TYPE[field.type]
    check(expression, types, expected === 'any' ? null : expected, at, errors)
  }
  if (requireAll) {
    for (const field of targetEntity.fields ?? []) {
      if (field.required && !isComputed(field) && !Object.hasOwn(set, fieldName(field)) && field.default === undefined && field.type !== 'boolean') errors.push(diagnostic(path, 'ACTION_REQUIRED_FIELD', `Falta asignar el campo obligatorio «${fieldName(field)}».`))
    }
  }
}

// context: { entities, definition, permissionKeys, viewKeys, automations }
export function validateEntityActions(entity, base, errors, context) {
  if (entity.actions === undefined) return
  if (!Array.isArray(entity.actions) || entity.actions.length > MAX_ACTIONS) { errors.push(diagnostic(`${base}.actions`, 'INVALID_ACTIONS', `actions debe ser una lista de máximo ${MAX_ACTIONS} acciones.`)); return }
  const keys = new Set()
  const fieldNames = new Set((entity.fields ?? []).map(fieldName))
  entity.actions.forEach((action, index) => {
    const path = `${base}.actions[${index}]`
    const fail = (sub, code, message) => errors.push(diagnostic(sub ? `${path}.${sub}` : path, code, message))
    if (!action || typeof action !== 'object' || Array.isArray(action)) { fail('', 'INVALID_ACTION', 'Una acción debe ser un objeto.'); return }
    if (!IDENTIFIER.test(action.key ?? '') || keys.has(action.key)) fail('key', 'INVALID_ACTION_KEY', 'La clave de la acción debe ser única, en minúsculas y guion bajo.')
    keys.add(action.key)
    if (!String(action.label ?? '').trim() || String(action.label).length > 60) fail('label', 'INVALID_ACTION_LABEL', 'La acción necesita un nombre de hasta 60 caracteres.')
    if (action.description !== undefined && String(action.description).length > 300) fail('description', 'INVALID_ACTION_DESCRIPTION', 'La descripción admite hasta 300 caracteres.')
    if (action.icon !== undefined && !ACTION_ICON_NAMES.includes(action.icon)) fail('icon', 'INVALID_ACTION_ICON', 'Icono no disponible en el catálogo.')
    if (action.variant !== undefined && !ACTION_VARIANTS.includes(action.variant)) fail('variant', 'INVALID_ACTION_VARIANT', `Apariencia: ${ACTION_VARIANTS.join(', ')}.`)
    if (!Array.isArray(action.placements) || !action.placements.length || action.placements.some((p) => !ACTION_PLACEMENTS.includes(p))) fail('placements', 'INVALID_ACTION_PLACEMENT', `Ubicaciones: ${ACTION_PLACEMENTS.join(', ')}.`)
    if (action.permission !== undefined && !context.permissionKeys.has(action.permission)) fail('permission', 'ACTION_PERMISSION_NOT_FOUND', `El permiso «${action.permission}» no está declarado por el módulo.`)
    if (!Array.isArray(action.steps) || !action.steps.length || action.steps.length > MAX_STEPS) { fail('steps', 'INVALID_ACTION_STEPS', `Una acción tiene de 1 a ${MAX_STEPS} pasos.`); return }
    const presentation = action.steps.filter((step) => isPresentationOp(step?.op)).length
    if (presentation && presentation !== action.steps.length) fail('steps', 'ACTION_MIXED_KINDS', 'Una acción es de presentación o de negocio, no ambas: separa la navegación de la operación.')
    const kind = actionKind(action)
    if (kind === 'presentation' && (action.placements ?? []).includes('bulk')) fail('placements', 'ACTION_BULK_PRESENTATION', 'Las acciones de presentación no se ejecutan sobre una selección.')
    if (kind === 'business' && (action.placements ?? []).includes('toolbar') && !action.steps.every((s) => s.op === 'create')) fail('placements', 'ACTION_TOOLBAR_RECORD', 'En la barra de la lista solo se ofrecen acciones que crean registros.')

    // Parameters: asked before running, validated in the browser and again on the server.
    const params = action.params ?? []
    if (!Array.isArray(params) || params.length > MAX_PARAMS) fail('params', 'INVALID_ACTION_PARAMS', `Máximo ${MAX_PARAMS} parámetros.`)
    const paramKeys = new Set()
    ;(Array.isArray(params) ? params : []).forEach((param, i) => {
      const at = `params[${i}]`
      if (!IDENTIFIER.test(param?.key ?? '') || paramKeys.has(param.key)) fail(`${at}.key`, 'INVALID_PARAM_KEY', 'Clave de parámetro única en minúsculas y guion bajo.')
      paramKeys.add(param?.key)
      if (!PARAM_TYPES.includes(param?.type)) fail(`${at}.type`, 'INVALID_PARAM_TYPE', `Tipos: ${PARAM_TYPES.join(', ')}.`)
      if (!String(param?.label ?? '').trim()) fail(`${at}.label`, 'REQUIRED', 'El parámetro necesita una etiqueta.')
      if (param?.type === 'select' && (!Array.isArray(param.options) || !param.options.length)) fail(`${at}.options`, 'INVALID_PARAM_OPTIONS', 'Un parámetro de selección necesita opciones.')
    })
    const types = contextTypes(entity, action)
    const typesWithParams = contextTypes(entity, action, { withParams: true })
    for (const name of CONTEXT_NAMES) if (fieldNames.has(name)) fail('', 'ACTION_CONTEXT_COLLISION', `El campo «${name}» choca con un nombre reservado del contexto de acciones.`)
    ;(Array.isArray(params) ? params : []).forEach((param, i) => { if (param?.default !== undefined && param.default !== '') check(param.default, types, paramType(param), `${path}.params[${i}].default`, errors) })

    check(action.visibleWhen, types, 'boolean', `${path}.visibleWhen`, errors, { allowEmpty: true })
    check(action.enabledWhen, types, 'boolean', `${path}.enabledWhen`, errors, { allowEmpty: true })
    if (action.disabledReason !== undefined) checkTemplate(action.disabledReason, types, `${path}.disabledReason`, errors)
    if (action.confirm !== undefined) {
      if (typeof action.confirm !== 'object' || Array.isArray(action.confirm)) fail('confirm', 'INVALID_ACTION_CONFIRM', 'confirm debe ser un objeto.')
      else for (const key of ['title', 'message']) if (action.confirm[key] !== undefined) checkTemplate(action.confirm[key], types, `${path}.confirm.${key}`, errors)
    }
    for (const key of ['success', 'failure']) if (action[key] !== undefined) checkTemplate(action[key], typesWithParams, `${path}.${key}`, errors)
    if (action.after !== undefined && !['refresh', 'close', 'list'].includes(action.after)) fail('after', 'INVALID_ACTION_AFTER', 'after: refresh, close o list.')
    if (action.bulk !== undefined) {
      if (action.bulk.mode !== undefined && !['partial', 'atomic'].includes(action.bulk.mode)) fail('bulk.mode', 'INVALID_BULK_MODE', 'mode: partial o atomic.')
      if (action.bulk.max !== undefined && !(Number.isInteger(action.bulk.max) && action.bulk.max >= 1 && action.bulk.max <= MAX_BULK)) fail('bulk.max', 'INVALID_BULK_MAX', `max: de 1 a ${MAX_BULK}.`)
    }

    action.steps.forEach((step, stepIndex) => {
      const at = `${path}.steps[${stepIndex}]`
      const sfail = (sub, code, message) => errors.push(diagnostic(sub ? `${at}.${sub}` : at, code, message))
      if (!step || ![...BUSINESS_OPS, ...PRESENTATION_OPS].includes(step.op)) { sfail('op', 'INVALID_STEP_OP', `Operación no permitida. Negocio: ${BUSINESS_OPS.join(', ')}. Presentación: ${PRESENTATION_OPS.join(', ')}.`); return }
      if (step.when !== undefined) check(step.when, typesWithParams, 'boolean', `${at}.when`, errors)
      switch (step.op) {
        case 'update': checkSet(step.set, entity, typesWithParams, `${at}.set`, errors); break
        case 'transition': {
          const field = (entity.fields ?? []).find((f) => fieldName(f) === step.field)
          if (!field || !['select', 'text'].includes(field.type)) sfail('field', 'INVALID_TRANSITION_FIELD', 'El campo de estado debe ser de selección o texto.')
          else if (field.type === 'select') {
            const values = new Set((field.options ?? []).map((o) => (typeof o === 'object' ? o.value : o)))
            if (!values.has(step.to)) sfail('to', 'INVALID_TRANSITION_VALUE', `«${step.to}» no es una opción de ${step.field}.`)
            for (const from of step.from ?? []) if (!values.has(from)) sfail('from', 'INVALID_TRANSITION_VALUE', `«${from}» no es una opción de ${step.field}.`)
          }
          if (typeof step.to !== 'string' || !step.to) sfail('to', 'INVALID_TRANSITION_VALUE', 'Indica el estado destino.')
          if (step.from !== undefined && !Array.isArray(step.from)) sfail('from', 'INVALID_TRANSITION_VALUE', 'from debe ser una lista de estados.')
          break
        }
        case 'setEnabled': if (typeof step.enabled !== 'boolean') sfail('enabled', 'INVALID_STEP', 'enabled debe ser verdadero o falso.'); if (entity.softDelete === false) sfail('', 'ACTION_NO_SOFT_DELETE', 'La entidad no tiene eliminación suave: no se puede activar o desactivar.'); break
        case 'delete': if (entity.softDelete === false) sfail('', 'ACTION_NO_SOFT_DELETE', 'La entidad no tiene eliminación suave: las acciones no borran registros definitivamente.'); break
        case 'create': {
          const target = context.entities.find((e) => (e.key ?? e.name) === step.entity)
          if (!target) sfail('entity', 'ACTION_ENTITY_NOT_FOUND', `La entidad «${step.entity}» no existe en el módulo.`)
          else checkSet(step.set, target, typesWithParams, `${at}.set`, errors, { requireAll: true })
          break
        }
        case 'automation': {
          const automation = (context.definition.automations ?? []).find((a) => a.key === step.key)
          if (!automation) sfail('key', 'ACTION_AUTOMATION_NOT_FOUND', `La automatización «${step.key}» no existe en el módulo.`)
          else if (automation.trigger?.entity !== (entity.key ?? entity.name) || !(automation.trigger.type === 'record' || (automation.trigger.type === 'action' && automation.trigger.action === action.key))) sfail('key', 'ACTION_AUTOMATION_TRIGGER', 'Solo se pueden iniciar automatizaciones de registro de esta entidad, o las que tienen esta acción como disparador.')
          break
        }
        case 'emit': {
          // Emits an event the module declared (definition.customEvents); the payload must match its declared fields and types.
          const declared = (context.definition.customEvents ?? []).find((event) => event.key === step.event)
          if (!declared) { sfail('event', 'ACTION_EVENT_NOT_FOUND', `El evento «${step.event}» no está declarado en customEvents.`); break }
          const payload = step.payload ?? {}
          for (const [name, type] of Object.entries(declared.payload ?? {})) {
            if (!Object.hasOwn(payload, name)) sfail('payload', 'ACTION_EVENT_PAYLOAD', `Falta el dato «${name}» del evento.`)
            else check(payload[name], typesWithParams, type, `${at}.payload.${name}`, errors)
          }
          for (const name of Object.keys(payload)) if (!Object.hasOwn(declared.payload ?? {}, name)) sfail(`payload.${name}`, 'ACTION_EVENT_PAYLOAD', `«${name}» no es un dato declarado del evento.`)
          break
        }
        case 'openForm': if (!['create', 'edit'].includes(step.mode)) sfail('mode', 'INVALID_STEP', 'mode: create o edit.'); break
        case 'openRecord': {
          if (step.field === undefined) break
          const relation = (entity.fields ?? []).find((f) => fieldName(f) === step.field)
          if (!relation || relation.type !== 'relation' || relation.targetExternal || !relation.targetEntity || !context.entities.some((e) => (e.key ?? e.name) === relation.targetEntity)) sfail('field', 'INVALID_STEP', 'field debe ser una relación a otra entidad de este módulo (los registros de módulos del sistema se abren desde su ficha).')
          break
        }
        case 'openView': if (!context.viewKeys.has(step.view)) sfail('view', 'ACTION_VIEW_NOT_FOUND', `La vista «${step.view}» no existe en el módulo.`); break
        case 'navigate': if (typeof step.path !== 'string' || !step.path.startsWith(`/app/m/${context.definition.key}/`) || step.path.includes('..') || !SAFE_MODULE_PATH.test(step.path)) sfail('path', 'UNSAFE_ROUTE_PATH', `Solo se puede navegar dentro del módulo (${`/app/m/${context.definition.key}/...`}).`); break
        case 'message': checkTemplate(step.text, typesWithParams, `${at}.text`, errors); if (step.tone !== undefined && !['success', 'info', 'warning', 'error'].includes(step.tone)) sfail('tone', 'INVALID_STEP', 'tone: success, info, warning o error.'); break
        default: break
      }
    })
    // Conditions may not read restricted derived values: a hidden/disabled button would reveal them.
    const restricted = restrictedFields(entity)
    for (const key of ['visibleWhen', 'enabledWhen']) {
      if (!action[key]) continue
      try {
        const leaks = expressionDependencies(parseExpression(action[key])).filter((name) => restricted.has(name))
        if (leaks.length) fail(key, 'ACTION_READS_RESTRICTED', `La condición lee «${leaks.join(', ')}», que depende de registros de otra entidad con permisos propios.`)
      } catch { /* reported above */ }
    }
  })
}

// Permissions the action needs on top of reading the entity: one per underlying operation.
export function requiredPermissions(action, slug, entityKey) {
  const set = new Set([`${slug}.${entityKey}.read`])
  for (const step of action.steps ?? []) {
    if (['update', 'transition', 'automation'].includes(step.op)) set.add(`${slug}.${entityKey}.update`)
    if (['setEnabled', 'delete'].includes(step.op)) set.add(`${slug}.${entityKey}.delete`)
    if (step.op === 'create') set.add(`${slug}.${step.entity}.create`)
    if (step.op === 'openForm') set.add(`${slug}.${entityKey}.${step.mode === 'create' ? 'create' : 'update'}`)
    // Opening a related record needs the right to read that entity (the destination page checks it again).
    if (step.op === 'openRecord' && step.related) set.add(`${slug}.${step.related}.read`)
  }
  if (action.permission) set.add(action.permission)
  return [...set]
}

// What the server executes and the client renders: texts parsed into trees, nothing else.
export function compileAction(entity, action, { slug, resolveView = () => null, relatedPath = () => null }) {
  const entityKey = entity.key ?? entity.name
  const tree = (text) => (text ? parseExpression(String(text)) : null)
  const template = (text) => (text === undefined ? null : parseTemplate(text).map((part) => (part.expression !== undefined ? { tree: parseExpression(part.expression), source: part.expression } : part)))
  const compiled = {
    version: ACTION_VERSION, key: action.key, label: action.label, description: action.description ?? null, icon: action.icon ?? null,
    variant: action.variant ?? 'secondary', placements: action.placements, kind: actionKind(action),
    requires: requiredPermissions(action, slug, entityKey),
    visibleWhen: tree(action.visibleWhen), enabledWhen: tree(action.enabledWhen), disabledReason: template(action.disabledReason),
    params: (action.params ?? []).map((param) => ({ key: param.key, label: param.label, type: param.type, required: Boolean(param.required), hint: param.hint ?? null, options: param.options ?? null, default: tree(param.default) })),
    confirm: action.confirm ? { title: template(action.confirm.title), message: template(action.confirm.message), destructive: Boolean(action.confirm.destructive) } : null,
    success: template(action.success), failure: template(action.failure), after: action.after ?? 'refresh',
    bulk: { mode: action.bulk?.mode ?? 'partial', max: action.bulk?.max ?? DEFAULT_BULK },
    steps: (action.steps ?? []).map((step) => ({
      ...step,
      ...(step.when ? { when: tree(step.when) } : {}),
      ...(step.payload ? { payload: Object.fromEntries(Object.entries(step.payload).map(([name, text]) => [name, tree(text)])) } : {}),
      ...(step.set ? { set: Object.fromEntries(Object.entries(step.set).map(([name, text]) => [name, tree(text)])) } : {}),
      ...(step.text !== undefined ? { text: template(step.text) } : {}),
      ...(step.op === 'openView' ? { path: resolveView(step.view) } : {}),
      ...(step.op === 'openRecord' && step.field ? { path: relatedPath(step.field) } : {}),
    })),
  }
  return compiled
}
export const entityActions = (entity) => entity.actions ?? []
export { isRollup, isFormula }
