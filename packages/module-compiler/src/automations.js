// Builder automations (definition.automations): a trigger (this module's record
// saved, or a system domain event) plus one module-service call with argument
// mapping. Spec docs/superpowers/specs/2026-10-04-builder-automations-design.md.
// Validated against the shared service contract; the manifest's `consumes` and
// `events.subscribes` are derived from them (never written by hand).
import { ExpressionError, analyzeExpression, parseExpression } from '@runly/module-engine/browser'
import { CUSTOM_EVENT_NAME } from './custom-events.js'
import { DATE_SOURCES, DOMAIN_EVENTS, DOMAIN_EVENT_PAYLOADS, EVENT_CATALOG, MAX_DATE_OFFSET_DAYS, SERVICE_CONTRACTS, validateServiceArgs } from '@runly/module-engine/contracts'

export const MAX_AUTOMATIONS = 20
export const AUTOMATION_ARG_SOURCES = Object.freeze(['value', 'field', 'template', 'recordId', 'actor', 'ref'])
export const STEP_ID = /^[a-z][a-z0-9_]{1,30}$/
// What an action-triggered automation can read besides the record: the validated inputs and the execution.
export const ACTION_CONTEXT_NAMES = Object.freeze(['action.key', 'action.executionId', 'selected.count', 'user.id', 'company.id'])
export const stepIdOf = (step, index) => step?.id ?? `paso${index + 1}`
export const RECORD_TRIGGER_ON = Object.freeze(['create', 'update', 'save'])
export const CONDITION_OPS = Object.freeze(['equals', 'not_equals', 'contains', 'not_contains', 'gt', 'gte', 'lt', 'lte', 'changed', 'filled', 'empty'])
export const MAX_STEPS = 12
export const MAX_BRANCHES = 3
export const MAX_CONDITIONS = 5
export const ON_ERROR = Object.freeze(['stop', 'continue'])
export const DELAY_UNITS = Object.freeze({ minutes: 60_000, hours: 3_600_000, days: 86_400_000 })
export const MAX_DELAY_MS = 30 * 86_400_000
export const MAX_DELAYS = 2
export const SCHEDULE_EVERY = Object.freeze(['hour', 'day', 'week', 'month'])
export const HTTP_METHODS = Object.freeze(['POST', 'PUT', 'PATCH'])
export const MAX_APPROVERS = 5
export const MAX_APPROVALS = 1
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BODY_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/
export const UI_LAYOUTS = Object.freeze(['horizontal', 'vertical', 'free'])
const UI_LIMIT = 20000

// Names a step makes available to the steps after it: paso<N>_<key> for each
// value its service returns (N counts from 1).
export function stepOutputKeys(stepIndex, contract) {
  return (contract?.returns ?? []).filter((key) => typeof key === 'string' && key !== 'items' && key !== 'total').map((key) => `paso${stepIndex + 1}_${key}`)
}

const validPoint = (point) => point && Number.isFinite(point.x) && Number.isFinite(point.y) && Math.abs(point.x) <= UI_LIMIT && Math.abs(point.y) <= UI_LIMIT

// Canvas layout the person chose (positions of the blocks). Cosmetic: never affects execution.
function validateUi(ui, { base, errors, stepCount }) {
  if (ui === undefined) return
  if (!ui || typeof ui !== 'object' || Array.isArray(ui)) { errors.push(diagnostic(`${base}.ui`, 'AUTOMATION_UI_INVALID', 'ui must be an object.')); return }
  if (ui.layout !== undefined && !UI_LAYOUTS.includes(ui.layout)) errors.push(diagnostic(`${base}.ui.layout`, 'AUTOMATION_UI_INVALID', `layout must be one of ${UI_LAYOUTS.join(', ')}.`))
  for (const name of ['trigger', 'conditions']) if (ui[name] !== undefined && ui[name] !== null && !validPoint(ui[name])) errors.push(diagnostic(`${base}.ui.${name}`, 'AUTOMATION_UI_INVALID', 'A position is { x, y } with finite numbers.'))
  if (ui.steps !== undefined && (!Array.isArray(ui.steps) || ui.steps.length > stepCount || ui.steps.some((point) => point !== null && !validPoint(point)))) {
    errors.push(diagnostic(`${base}.ui.steps`, 'AUTOMATION_UI_INVALID', 'steps must be a list of positions (or null), at most one per step.'))
  }
}

function normalizeUi(ui, stepCount) {
  if (!ui) return null
  const round = (point) => (validPoint(point) ? { x: Math.round(point.x), y: Math.round(point.y) } : null)
  const steps = Array.isArray(ui.steps) ? ui.steps.slice(0, stepCount).map(round) : []
  const out = {
    ...(UI_LAYOUTS.includes(ui.layout) ? { layout: ui.layout } : {}),
    ...(round(ui.trigger) ? { trigger: round(ui.trigger) } : {}),
    ...(round(ui.conditions) ? { conditions: round(ui.conditions) } : {}),
    ...(steps.some(Boolean) ? { steps } : {}),
  }
  return Object.keys(out).length ? out : null
}

export const MAX_WEBHOOK_FIELDS = 30
export const WEBHOOK_FIELD_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,60}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
// Filled in by the runtime, never required from the Builder user.
export const AUTOMATIC_ARGS = Object.freeze(['sourceEntityId', 'idempotencyKey'])

const KEY = /^[a-z][a-z0-9_]{1,40}$/
const UNSAFE_TEXT = /[\r\n`]/
const fieldKey = (field) => field.key ?? field.name
const entityKey = (entity) => entity.key ?? entity.name

function diagnostic(path, code, message) {
  return { path, code, message, severity: 'error' }
}

// v1 definitions carry one `action`; v2 an ordered `steps` list. Everything
// downstream reads steps.
export function stepsOf(automation) {
  if (Array.isArray(automation?.steps)) return automation.steps
  return automation?.action ? [automation.action] : []
}

export const isDelayStep = (step) => step?.type === 'delay'
export const isHttpStep = (step) => step?.type === 'http'
export const isApprovalStep = (step) => step?.type === 'approval'
export const isBranchStep = (step) => step?.type === 'branch'
// "Para cada uno": a search service, an optional filter and 1-3 actions per item.
export const isLoopStep = (step) => step?.type === 'loop'
// Steps that call a module service (everything else is built into the runtime).
export const isServiceStep = (step) => !isDelayStep(step) && !isHttpStep(step) && !isApprovalStep(step) && !isBranchStep(step) && !isLoopStep(step)
export const MAX_LOOP_ACTIONS = 3
export const MAX_LOOP_ITEMS = 50
// A read of one record by id (its results feed the next blocks); everything else that
// does not write is a list and only a loop can use it.
export const isRecordRead = (contract) => Boolean(contract) && !contract.mutates && Object.hasOwn(contract.args ?? {}, 'id') && !(contract.returns ?? []).includes('items')
export const isSearchService = (contract) => Boolean(contract) && !contract.mutates && Array.isArray(contract.itemReturns)
// Every service an automation calls, including the search and actions of its loops.
export function serviceStepsOf(automation) {
  return stepsOf(automation).flatMap((step) => (isLoopStep(step) ? [{ service: step.service }, ...(Array.isArray(step.do) ? step.do : [])] : isServiceStep(step) ? [step] : []))
}
// Names the actions of a loop can read for the current item: elemento_<key>.
export const loopItemKeys = (contract) => (contract?.itemReturns ?? []).map((key) => `elemento_${key}`)
// Steps that end the current pass and continue later, in the background.
export const isPauseStep = (step) => isDelayStep(step) || isApprovalStep(step)
// A branch splits the flow in two lanes kept flat in the steps list: the `yes` steps
// right after it are the "Sí" lane, the next `no` steps the "No" lane, and the flow
// joins again after both. Returns [from, to) index ranges.
export function branchLanes(step, index) {
  const yes = Number(step?.yes) || 0
  const no = Number(step?.no) || 0
  return { yes: [index + 1, index + 1 + yes], no: [index + 1 + yes, index + 1 + yes + no] }
}
// Index of the branch whose lane contains the step at `index`, or -1.
export function laneOwner(steps, index) {
  for (let at = index - 1; at >= 0; at -= 1) {
    if (!isBranchStep(steps[at])) continue
    const { yes, no } = branchLanes(steps[at], at)
    if (index >= yes[0] && index < no[1]) return at
  }
  return -1
}
export const delayMs = (step) => (Number(step?.amount) || 0) * (DELAY_UNITS[step?.unit] ?? 0)

export function conditionsOf(when) {
  if (when === undefined || when === null) return []
  return Array.isArray(when) ? when : [when]
}

// Services an automation can call: writes and reads of one record (`read: true`);
// event triggers need system ones. `search: true` lists the ones a loop can go over.
export function automationServices({ trigger = 'record', afterDelay = false, search = false } = {}) {
  return Object.entries(SERVICE_CONTRACTS)
    .filter(([, contract]) => (search ? isSearchService(contract) : contract.mutates || isRecordRead(contract)) && (((trigger === 'record' || trigger === 'action') && !afterDelay) || contract.system))
    .map(([key, contract]) => ({ key, label: contract.label, args: contract.args, system: Boolean(contract.system), ...(contract.mutates ? {} : { read: true }) }))
}

// Events a person can pick as a trigger (internal ones stay out).
export const INTERNAL_EVENTS = Object.freeze(['automations.webhook.received'])
// Published but not offered as triggers yet (runly.ticketing joined the pickers in F6E).
export const HIDDEN_PREFIXES = Object.freeze([])

export function automationEvents() {
  return Object.entries(DOMAIN_EVENTS).filter(([key]) => !INTERNAL_EVENTS.includes(key) && !HIDDEN_PREFIXES.some((prefix) => key.startsWith(prefix))).map(([key, label]) => ({
    key, label, module: EVENT_CATALOG[key]?.module ?? '', description: EVENT_CATALOG[key]?.description ?? '', link: EVENT_CATALOG[key]?.link ?? null,
    payload: [...(DOMAIN_EVENT_PAYLOADS[key] ?? [])], fields: (EVENT_CATALOG[key]?.fields ?? []).map((item) => ({ ...item })),
  }))
}

// Dates of records a company automation can be triggered by (same shape as automationEvents).
export function automationDateSources() {
  return Object.entries(DATE_SOURCES).map(([key, source]) => ({ key, label: source.label, module: source.module, date: source.date, description: source.description, link: source.link, fields: source.fields.map((item) => ({ ...item })) }))
}

// { 'runly.calendar': ['events.create'], ... } from the automations' services.
export function automationConsumes(definition) {
  const consumes = {}
  for (const automation of definition.automations ?? []) {
    for (const step of serviceStepsOf(automation)) {
      const [owner, name] = String(step?.service ?? '').split(':')
      if (!Object.hasOwn(SERVICE_CONTRACTS, step?.service ?? '')) throw new Error('AUTOMATION_SERVICE_UNKNOWN')
      consumes[owner] ??= []
      if (!consumes[owner].includes(name)) consumes[owner].push(name)
    }
  }
  return consumes
}

export function automationServiceKeys(definition) {
  return [...new Set((definition.automations ?? []).flatMap((automation) => serviceStepsOf(automation).map((step) => step?.service)).filter(Boolean))]
}

// Schedule triggers the worker has to fire (manifest `schedules`).
export function automationSchedules(definition) {
  return (definition.automations ?? [])
    .filter((automation) => automation?.trigger?.type === 'schedule' && automation.enabled !== false)
    .map((automation) => {
      const { every, at, weekday, day } = automation.trigger
      return { key: automation.key, every, ...(at ? { at } : {}), ...(weekday !== undefined ? { weekday } : {}), ...(day !== undefined ? { day } : {}) }
    })
}

export function automationEventKeys(definition) {
  return [...new Set((definition.automations ?? []).filter((a) => a?.trigger?.type === 'event').map((a) => a.trigger.event))]
}

function validateCondition(when, { base, fieldNames, trigger, errors, path = `${base}.trigger.when` }) {
  if (when === undefined || when === null) return
  const list = conditionsOf(when)
  if (list.length > MAX_CONDITIONS) errors.push(diagnostic(path, 'AUTOMATION_CONDITION_INVALID', `At most ${MAX_CONDITIONS} conditions.`))
  list.forEach((condition, index) => {
    const at = Array.isArray(when) ? `${path}[${index}]` : path
    if (!condition || typeof condition !== 'object' || Array.isArray(condition)) { errors.push(diagnostic(at, 'AUTOMATION_CONDITION_INVALID', 'Condition must be an object.')); return }
    if (condition.expression !== undefined) {
      // An expression of the shared language over what is available at this point; it must give true or false.
      try {
        const { type } = analyzeExpression(parseExpression(String(condition.expression)), { fields: fieldNames })
        if (type !== 'any' && type !== 'boolean') errors.push(diagnostic(`${at}.expression`, 'AUTOMATION_CONDITION_INVALID', 'The expression must evaluate to true or false.'))
      } catch (error) {
        if (!(error instanceof ExpressionError)) throw error
        errors.push(diagnostic(`${at}.expression`, error.code === 'EXPR_UNKNOWN_FIELD' ? 'AUTOMATION_REF_UNAVAILABLE' : 'AUTOMATION_CONDITION_INVALID', error.message))
      }
      return
    }
    if (!fieldNames.has(condition.field)) errors.push(diagnostic(`${at}.field`, 'AUTOMATION_FIELD_NOT_FOUND', `Field "${condition.field}" is not available for this trigger.`))
    if (!CONDITION_OPS.includes(condition.op)) errors.push(diagnostic(`${at}.op`, 'AUTOMATION_CONDITION_INVALID', `Condition must be one of ${CONDITION_OPS.join(', ')}.`))
    if (condition.op === 'changed' && (trigger.type !== 'record' || trigger.on === 'create')) {
      errors.push(diagnostic(`${at}.op`, 'AUTOMATION_CONDITION_INVALID', '"changed" only applies when a record is updated.'))
    }
    if (['equals', 'not_equals'].includes(condition.op) && !['string', 'number', 'boolean'].includes(typeof condition.value)) {
      errors.push(diagnostic(`${at}.value`, 'AUTOMATION_CONDITION_INVALID', `"${condition.op}" needs a text, number or boolean value.`))
    }
    if (['contains', 'not_contains'].includes(condition.op) && (typeof condition.value !== 'string' || !condition.value)) {
      errors.push(diagnostic(`${at}.value`, 'AUTOMATION_CONDITION_INVALID', `"${condition.op}" needs a text value.`))
    }
    if (['gt', 'gte', 'lt', 'lte'].includes(condition.op) && !Number.isFinite(condition.value)) {
      errors.push(diagnostic(`${at}.value`, 'AUTOMATION_CONDITION_INVALID', `"${condition.op}" needs a number.`))
    }
  })
}

// Company automations only (spec 2026-10-31-automations-calls-chat-autoreply §C):
// `active` limits the days it runs, `once` runs it at most once per value of a trigger
// field every N hours (one answer per conversation a day...).
export const MAX_ONCE_HOURS = 720
const DAY = /^\d{4}-\d{2}-\d{2}$/
function validateWindow(automation, { base, fieldNames, errors, allowed }) {
  const { active, once } = automation
  if ((active !== undefined || once !== undefined) && !allowed) {
    errors.push(diagnostic(`${base}.active`, 'AUTOMATIONS_INVALID', 'active and once are only available in company automations.'))
    return
  }
  if (active !== undefined) {
    const valid = active && typeof active === 'object' && !Array.isArray(active)
      && (active.from === undefined || DAY.test(active.from)) && (active.until === undefined || DAY.test(active.until))
      && (active.from || active.until) && !(active.from && active.until && active.from > active.until)
    if (!valid) errors.push(diagnostic(`${base}.active`, 'AUTOMATION_ACTIVE_INVALID', 'active is { from?, until? } with dates YYYY-MM-DD, from not after until.'))
  }
  if (once !== undefined) {
    if (!once || typeof once !== 'object' || !fieldNames.has(once.field)) errors.push(diagnostic(`${base}.once.field`, 'AUTOMATION_FIELD_NOT_FOUND', `Field "${once?.field}" is not available for this trigger.`))
    if (!Number.isInteger(once?.hours) || once.hours < 1 || once.hours > MAX_ONCE_HOURS) errors.push(diagnostic(`${base}.once.hours`, 'AUTOMATION_ONCE_INVALID', `once.hours must be 1 to ${MAX_ONCE_HOURS}.`))
  }
}

// One argument source ({ from: value | field | template | recordId | actor }).
function validateSource(source, { path, fieldNames, trigger, errors, literal }) {
  if (!source || !AUTOMATION_ARG_SOURCES.includes(source.from)) { errors.push(diagnostic(path, 'AUTOMATION_ARG_INVALID', `Source must be one of ${AUTOMATION_ARG_SOURCES.join(', ')}.`)); return }
  if (source.from === 'ref' && !fieldNames.has(source.ref)) errors.push(diagnostic(path, 'AUTOMATION_REF_UNAVAILABLE', `"${source.ref}" is not available here: it must come from the trigger, the input or an earlier step that always runs on this path.`))
  if (source.from === 'field' && !fieldNames.has(source.field)) errors.push(diagnostic(path, 'AUTOMATION_FIELD_NOT_FOUND', `Field "${source.field}" is not available for this trigger.`))
  if (source.from === 'template') validateTemplate(source.template, { path, fieldNames, errors, max: 1000, code: 'AUTOMATION_ARG_INVALID' })
  if (source.from === 'actor' && trigger.type !== 'record' && trigger.type !== 'action') errors.push(diagnostic(path, 'AUTOMATION_ARG_INVALID', 'The current user is only known when a record is saved.'))
  if (source.from === 'value') {
    const problem = literal(source.value)
    if (problem) errors.push(diagnostic(path, 'AUTOMATION_ARG_INVALID', `Value: ${problem}.`))
  }
}

function validateTemplate(template, { path, fieldNames, errors, max, code }) {
  if (typeof template !== 'string' || !template.trim() || template.length > max || UNSAFE_TEXT.test(template)) {
    errors.push(diagnostic(path, code, `Template must be a single line of text (max ${max}).`))
    return
  }
  for (const [, ref] of template.matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)) {
    if (!fieldNames.has(ref) && ref !== 'id') errors.push(diagnostic(path, 'AUTOMATION_FIELD_NOT_FOUND', `Template field "${ref}" is not available for this trigger.`))
  }
}

function validateArgs(step, { base, fieldNames, trigger, contract, errors }) {
  const args = step?.args === undefined ? {} : step.args
  if (!args || typeof args !== 'object' || Array.isArray(args)) { errors.push(diagnostic(`${base}.args`, 'AUTOMATION_ARGS_INVALID', 'Args must be an object.')); return }
  for (const [name, source] of Object.entries(args)) {
    const path = `${base}.args.${name}`
    if (!Object.hasOwn(contract.args, name) || name === 'idempotencyKey') { errors.push(diagnostic(path, 'AUTOMATION_ARG_UNKNOWN', `The service does not accept "${name}".`)); continue }
    // A sentence cannot stand for a person, an id list, a number or a yes/no.
    if (source?.from === 'template' && (/(\[\]|^uuid)$/.test(contract.args[name].type) || ['number', 'integer', 'boolean'].includes(contract.args[name].type))) {
      errors.push(diagnostic(path, 'AUTOMATION_ARG_INVALID', `"${name}" cannot be built from a text with data; choose a fixed value or an available field.`))
      continue
    }
    validateSource(source, { path, fieldNames, trigger, errors, literal: (value) => validateServiceArgs(step.service, { [name]: value }).errors[name] ?? null })
  }
  for (const [name, spec] of Object.entries(contract.args)) {
    if (spec.required && !AUTOMATIC_ARGS.includes(name) && !args[name]) {
      errors.push(diagnostic(`${base}.args.${name}`, 'AUTOMATION_ARG_REQUIRED', `"${name}" is required by the service.`))
    }
  }
}

// { type: 'http', method, url, body: { key: source } } (spec stage C, C2).
function validateHttpStep(step, { base, fieldNames, trigger, errors }) {
  if (!HTTP_METHODS.includes(step.method)) errors.push(diagnostic(`${base}.method`, 'AUTOMATION_HTTP_INVALID', `method must be one of ${HTTP_METHODS.join(', ')}.`))
  let url = null
  try { url = new URL(String(step.url ?? '')) } catch { /* reported below */ }
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || String(step.url).length > 300 || /[\s{}`]/.test(String(step.url))) {
    errors.push(diagnostic(`${base}.url`, 'AUTOMATION_HTTP_INVALID', 'url must be a fixed https address without credentials or port (max 300).'))
  }
  const body = step.body === undefined ? {} : step.body
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length > 20) {
    errors.push(diagnostic(`${base}.body`, 'AUTOMATION_HTTP_INVALID', 'body must be an object with at most 20 entries.'))
    return
  }
  const literal = (value) => {
    const json = JSON.stringify(value)
    const simple = (item) => ['string', 'number', 'boolean'].includes(typeof item)
    return json && json.length <= 1000 && (simple(value) || (Array.isArray(value) && value.every(simple))) ? null : 'must be text, number, yes/no or a short list (max 1000)'
  }
  for (const [name, source] of Object.entries(body)) {
    if (!BODY_KEY.test(name)) { errors.push(diagnostic(`${base}.body.${name}`, 'AUTOMATION_HTTP_INVALID', 'Body keys are letters, digits and underscore (max 41).')); continue }
    validateSource(source, { path: `${base}.body.${name}`, fieldNames, trigger, errors, literal })
  }
}

// { type: 'approval', approvers: [profile ids], message } (spec stage C, C3).
function validateApprovalStep(step, { base, fieldNames, errors }) {
  const approvers = step.approvers
  if (!Array.isArray(approvers) || approvers.length < 1 || approvers.length > MAX_APPROVERS || new Set(approvers).size !== approvers.length || !approvers.every((id) => UUID.test(String(id)))) {
    errors.push(diagnostic(`${base}.approvers`, 'AUTOMATION_APPROVAL_INVALID', `Choose 1 to ${MAX_APPROVERS} different people.`))
  }
  validateTemplate(step.message, { path: `${base}.message`, fieldNames, errors, max: 200, code: 'AUTOMATION_APPROVAL_INVALID' })
  // Optional chat channel (name or id) where the request is also posted with Aprobar / Rechazar buttons.
  if (step.channel !== undefined && step.channel !== null && (typeof step.channel !== 'string' || step.channel.length > 120)) {
    errors.push(diagnostic(`${base}.channel`, 'AUTOMATION_APPROVAL_INVALID', 'The channel must be a name up to 120 characters.'))
  }
}

export function validateDefinitionAutomations(definition, errors, { allowWebhook = false } = {}) {
  const list = definition.automations
  if (list === undefined) return
  if (!Array.isArray(list)) { errors.push(diagnostic('automations', 'AUTOMATIONS_INVALID', 'automations must be an array.')); return }
  if (list.length > MAX_AUTOMATIONS) errors.push(diagnostic('automations', 'AUTOMATIONS_LIMIT', `At most ${MAX_AUTOMATIONS} automations.`))
  const entities = new Map((definition.entities ?? []).map((entity) => [entityKey(entity), entity]))
  const keys = new Set()
  list.forEach((automation, index) => {
    const base = `automations[${index}]`
    if (!automation || typeof automation !== 'object') { errors.push(diagnostic(base, 'AUTOMATIONS_INVALID', 'Automation must be an object.')); return }
    if (!KEY.test(automation.key ?? '')) errors.push(diagnostic(`${base}.key`, 'AUTOMATION_KEY_INVALID', 'Key must be lowercase snake_case (2-41 chars).'))
    if (keys.has(automation.key)) errors.push(diagnostic(`${base}.key`, 'AUTOMATION_KEY_DUPLICATE', `Duplicate automation key "${automation.key}".`))
    keys.add(automation.key)
    if (typeof automation.label !== 'string' || !automation.label.trim() || automation.label.length > 120 || UNSAFE_TEXT.test(automation.label)) errors.push(diagnostic(`${base}.label`, 'AUTOMATION_LABEL_INVALID', 'Label is required (one line, max 120).'))
    if (automation.enabled !== undefined && typeof automation.enabled !== 'boolean') errors.push(diagnostic(`${base}.enabled`, 'AUTOMATIONS_INVALID', 'enabled must be boolean.'))

    const trigger = automation.trigger ?? {}
    let fieldNames = new Set()
    if (trigger.type === 'record') {
      const entity = entities.get(trigger.entity)
      if (!entity) errors.push(diagnostic(`${base}.trigger.entity`, 'AUTOMATION_ENTITY_NOT_FOUND', `Entity "${trigger.entity}" does not exist.`))
      else fieldNames = new Set((entity.fields ?? []).map(fieldKey))
      if (!RECORD_TRIGGER_ON.includes(trigger.on)) errors.push(diagnostic(`${base}.trigger.on`, 'AUTOMATION_TRIGGER_INVALID', `on must be one of ${RECORD_TRIGGER_ON.join(', ')}.`))
    } else if (trigger.type === 'action') {
      // A button of the module starts it: the flow only receives the record, the validated inputs and the execution identity.
      const entity = entities.get(trigger.entity)
      const declared = (entity?.actions ?? []).find((action) => action.key === trigger.action)
      if (!entity) errors.push(diagnostic(`${base}.trigger.entity`, 'AUTOMATION_ENTITY_NOT_FOUND', `Entity "${trigger.entity}" does not exist.`))
      else if (!declared) errors.push(diagnostic(`${base}.trigger.action`, 'AUTOMATION_ACTION_NOT_FOUND', `Entity "${trigger.entity}" has no action "${trigger.action}".`))
      else if (!(declared.steps ?? []).some((step) => step?.op === 'automation' && step.key === automation.key)) errors.push(diagnostic(`${base}.trigger.action`, 'AUTOMATION_ACTION_NOT_LINKED', `Action "${trigger.action}" must contain a step { op: "automation", key: "${automation.key}" } to start this automation.`))
      if (entity) fieldNames = new Set([...(entity.fields ?? []).map(fieldKey), ...(declared?.params ?? []).map((param) => `input.${param.key}`), ...ACTION_CONTEXT_NAMES])
    } else if (trigger.type === 'event' && CUSTOM_EVENT_NAME.test(String(trigger.event ?? ''))) {
      // An event another module declared ("<module>:<event>"): its payload is declared here by the consumer, never guessed.
      const fields = trigger.fields
      if (!Array.isArray(fields) || !fields.length || fields.length > 20 || fields.some((name) => !/^[a-z][a-z0-9_]{0,30}$/.test(String(name)))) errors.push(diagnostic(`${base}.trigger.fields`, 'AUTOMATION_TRIGGER_INVALID', 'An event of another module needs the list of payload fields this automation reads (1 to 20 names).'))
      fieldNames = new Set(Array.isArray(fields) ? fields.map(String) : [])
    } else if (trigger.type === 'event') {
      if (!Object.hasOwn(DOMAIN_EVENTS, trigger.event ?? '')) errors.push(diagnostic(`${base}.trigger.event`, 'AUTOMATION_EVENT_UNKNOWN', `Unknown event "${trigger.event}".`))
      fieldNames = new Set(Object.hasOwn(DOMAIN_EVENT_PAYLOADS, trigger.event ?? '') ? DOMAIN_EVENT_PAYLOADS[trigger.event] : [])
    } else if (trigger.type === 'schedule') {
      if (!SCHEDULE_EVERY.includes(trigger.every)) errors.push(diagnostic(`${base}.trigger.every`, 'AUTOMATION_TRIGGER_INVALID', `every must be one of ${SCHEDULE_EVERY.join(', ')}.`))
      if (trigger.every !== 'hour' && !TIME.test(trigger.at ?? '')) errors.push(diagnostic(`${base}.trigger.at`, 'AUTOMATION_TRIGGER_INVALID', 'at must be a time like "08:00".'))
      if (trigger.every === 'week' && !(Number.isInteger(trigger.weekday) && trigger.weekday >= 0 && trigger.weekday <= 6)) errors.push(diagnostic(`${base}.trigger.weekday`, 'AUTOMATION_TRIGGER_INVALID', 'weekday must be 0 (Sunday) to 6.'))
      if (trigger.every === 'month' && !(Number.isInteger(trigger.day) && trigger.day >= 1 && trigger.day <= 28)) errors.push(diagnostic(`${base}.trigger.day`, 'AUTOMATION_TRIGGER_INVALID', 'day must be 1 to 28.'))
      if (trigger.entity !== undefined) {
        const entity = entities.get(trigger.entity)
        if (!entity) errors.push(diagnostic(`${base}.trigger.entity`, 'AUTOMATION_ENTITY_NOT_FOUND', `Entity "${trigger.entity}" does not exist.`))
        else fieldNames = new Set((entity.fields ?? []).map(fieldKey))
      } else if (trigger.when !== undefined) {
        errors.push(diagnostic(`${base}.trigger.when`, 'AUTOMATION_CONDITION_INVALID', 'Conditions on a schedule need an entity.'))
      }
    } else if (trigger.type === 'date' && allowWebhook) {
      // Company automations only (same flag as webhooks): a date of a record, N days before or after.
      const source = Object.hasOwn(DATE_SOURCES, trigger.source ?? '') ? DATE_SOURCES[trigger.source] : null
      if (!source) errors.push(diagnostic(`${base}.trigger.source`, 'AUTOMATION_TRIGGER_INVALID', `Unknown date "${trigger.source}".`))
      else fieldNames = new Set(source.fields.map((item) => item.key))
      if (!Number.isInteger(trigger.offsetDays) || Math.abs(trigger.offsetDays) > MAX_DATE_OFFSET_DAYS) errors.push(diagnostic(`${base}.trigger.offsetDays`, 'AUTOMATION_TRIGGER_INVALID', `offsetDays must be a whole number from -${MAX_DATE_OFFSET_DAYS} to ${MAX_DATE_OFFSET_DAYS}.`))
      if (!TIME.test(trigger.at ?? '')) errors.push(diagnostic(`${base}.trigger.at`, 'AUTOMATION_TRIGGER_INVALID', 'at must be a time like "08:00".'))
    } else if (trigger.type === 'webhook' && allowWebhook) {
      const fields = trigger.fields === undefined ? [] : trigger.fields
      if (!Array.isArray(fields) || fields.length > MAX_WEBHOOK_FIELDS) {
        errors.push(diagnostic(`${base}.trigger.fields`, 'AUTOMATION_TRIGGER_INVALID', `fields must be a list of at most ${MAX_WEBHOOK_FIELDS} items.`))
      } else {
        const seen = new Set()
        fields.forEach((field, fieldIndex) => {
          const at = `${base}.trigger.fields[${fieldIndex}]`
          if (!field || !WEBHOOK_FIELD_KEY.test(field.key ?? '')) errors.push(diagnostic(`${at}.key`, 'AUTOMATION_TRIGGER_INVALID', 'Field keys are letters, digits and underscore, starting with a letter (max 61).'))
          else if (seen.has(field.key)) errors.push(diagnostic(`${at}.key`, 'AUTOMATION_TRIGGER_INVALID', `Duplicate field "${field.key}".`))
          else seen.add(field.key)
          if (field?.label !== undefined && (typeof field.label !== 'string' || field.label.length > 80 || UNSAFE_TEXT.test(field.label))) errors.push(diagnostic(`${at}.label`, 'AUTOMATION_TRIGGER_INVALID', 'Field label must be one line (max 80).'))
          if (field?.sample !== undefined && (typeof field.sample !== 'string' || field.sample.length > 200)) errors.push(diagnostic(`${at}.sample`, 'AUTOMATION_TRIGGER_INVALID', 'Field sample must be text (max 200).'))
        })
        fieldNames = new Set(fields.map((field) => field?.key).filter(Boolean))
      }
    } else {
      errors.push(diagnostic(`${base}.trigger.type`, 'AUTOMATION_TRIGGER_INVALID', 'Trigger type must be record, action, event or schedule.'))
    }
    validateCondition(trigger.when, { base, fieldNames, trigger, errors })
    validateWindow(automation, { base, fieldNames, errors, allowed: allowWebhook })

    if (automation.onError !== undefined && !ON_ERROR.includes(automation.onError)) errors.push(diagnostic(`${base}.onError`, 'AUTOMATIONS_INVALID', `onError must be one of ${ON_ERROR.join(', ')}.`))
    if (automation.retry !== undefined && typeof automation.retry !== 'boolean') errors.push(diagnostic(`${base}.retry`, 'AUTOMATIONS_INVALID', 'retry must be boolean.'))
    if (automation.action !== undefined && automation.steps !== undefined) {
      errors.push(diagnostic(`${base}.steps`, 'AUTOMATION_STEPS_INVALID', 'Use either action or steps, not both.'))
      return
    }
    const usesSteps = automation.steps !== undefined
    if (usesSteps && (!Array.isArray(automation.steps) || !automation.steps.length || automation.steps.length > MAX_STEPS)) {
      errors.push(diagnostic(`${base}.steps`, 'AUTOMATION_STEPS_INVALID', `steps must be a list of 1 to ${MAX_STEPS} blocks.`))
      return
    }
    const steps = stepsOf(automation)
    if (!steps.length) { errors.push(diagnostic(`${base}.action`, 'AUTOMATION_SERVICE_UNKNOWN', 'The automation has no action.')); return }
    const delays = steps.filter(isDelayStep)
    if (delays.length > MAX_DELAYS) errors.push(diagnostic(`${base}.steps`, 'AUTOMATION_DELAY_INVALID', `At most ${MAX_DELAYS} waits per automation.`))
    if (steps.filter(isApprovalStep).length > MAX_APPROVALS) errors.push(diagnostic(`${base}.steps`, 'AUTOMATION_APPROVAL_INVALID', `At most ${MAX_APPROVALS} approval per automation.`))
    if (steps.filter(isBranchStep).length > MAX_BRANCHES) errors.push(diagnostic(`${base}.steps`, 'AUTOMATION_BRANCH_INVALID', `At most ${MAX_BRANCHES} conditions that split the flow.`))
    validateUi(automation.ui, { base, errors, stepCount: steps.length })
    // Each service step also offers its results (paso1_id...) to the steps after it.
    const available = new Set(fieldNames)
    // Results of the steps inside a branch lane exist only inside that lane: they leave scope where the paths join.
    const laneScoped = new Map()
    const seenIds = new Set()
    let afterDelay = false
    steps.forEach((step, stepIndex) => {
      const stepBase = usesSteps ? `${base}.steps[${stepIndex}]` : `${base}.action`
      for (const [end, names] of laneScoped) if (stepIndex >= end) { for (const name of names) available.delete(name); laneScoped.delete(end) }
      if (step?.id !== undefined) {
        const reserved = /^paso\d+$/.test(step.id) && step.id !== `paso${stepIndex + 1}`
        if (!STEP_ID.test(String(step.id)) || reserved || seenIds.has(step.id)) errors.push(diagnostic(`${stepBase}.id`, 'AUTOMATION_STEP_ID_INVALID', 'A step id is unique, lowercase snake_case (2-31 characters) and cannot reuse the paso<N> of another position.'))
        seenIds.add(step.id)
      }
      const exposeSteps = (stepId, names) => {
        const owner = laneOwner(steps, stepIndex)
        const scoped = names.map((name) => `steps.${stepId}.${name}`)
        for (const name of scoped) available.add(name)
        if (owner >= 0) { const end = branchLanes(steps[owner], owner).no[1]; laneScoped.set(end, [...(laneScoped.get(end) ?? []), ...scoped]) }
      }
      if (isDelayStep(step)) {
        const ms = delayMs(step)
        if (!Number.isInteger(step.amount) || step.amount < 1 || !Object.hasOwn(DELAY_UNITS, step.unit ?? '') || ms < 60_000 || ms > MAX_DELAY_MS) {
          errors.push(diagnostic(stepBase, 'AUTOMATION_DELAY_INVALID', 'A wait is 1 minute to 30 days (amount + minutes, hours or days).'))
        }
        if (stepIndex === 0 || stepIndex === steps.length - 1 || isPauseStep(steps[stepIndex - 1])) {
          errors.push(diagnostic(stepBase, 'AUTOMATION_DELAY_INVALID', 'A wait goes between two actions.'))
        }
        afterDelay = true
        return
      }
      if (isApprovalStep(step)) {
        validateApprovalStep(step, { base: stepBase, fieldNames: available, errors })
        if (stepIndex === 0 || stepIndex === steps.length - 1 || isPauseStep(steps[stepIndex - 1])) {
          errors.push(diagnostic(stepBase, 'AUTOMATION_APPROVAL_INVALID', 'An approval goes between two actions.'))
        }
        afterDelay = true
        return
      }
      if (isBranchStep(step)) {
        const yes = step.yes
        const no = step.no
        if (!Number.isInteger(yes) || !Number.isInteger(no) || yes < 0 || no < 0 || yes + no < 1) {
          errors.push(diagnostic(stepBase, 'AUTOMATION_BRANCH_INVALID', 'A condition needs at least one block in its "Sí" or "No" path.'))
        } else if (stepIndex + yes + no >= steps.length - 1) {
          errors.push(diagnostic(stepBase, 'AUTOMATION_BRANCH_INVALID', 'A condition needs a block after its paths, where both join again.'))
        } else if (steps.slice(stepIndex + 1, stepIndex + 1 + yes + no).some(isBranchStep)) {
          errors.push(diagnostic(stepBase, 'AUTOMATION_BRANCH_INVALID', 'A condition cannot be placed inside the path of another one.'))
        } else if (steps.slice(stepIndex + 1, stepIndex + 1 + yes + no).some(isLoopStep)) {
          errors.push(diagnostic(stepBase, 'AUTOMATION_LOOP_INVALID', 'A "for each" block cannot be placed inside the path of a condition.'))
        }
        if (step.when === undefined || (Array.isArray(step.when) && !step.when.length)) {
          errors.push(diagnostic(`${stepBase}.when`, 'AUTOMATION_CONDITION_INVALID', 'A condition needs something to check.'))
        }
        validateCondition(step.when, { base: stepBase, fieldNames: available, trigger: { type: 'event' }, errors, path: `${stepBase}.when` })
        return
      }
      if (isHttpStep(step)) {
        validateHttpStep(step, { base: stepBase, fieldNames: available, trigger: afterDelay ? { type: 'event' } : trigger, errors })
        return
      }
      // A service the step may call: writes and reads of one record, and only the ones
      // that run without a person when nobody saved anything (events, schedules, after a wait).
      const serviceOf = (key, path, allow) => {
        const contract = Object.hasOwn(SERVICE_CONTRACTS, key ?? '') ? SERVICE_CONTRACTS[key] : null
        if (!contract) { errors.push(diagnostic(`${path}.service`, 'AUTOMATION_SERVICE_UNKNOWN', `Unknown service "${key}".`)); return null }
        if (!allow(contract)) errors.push(diagnostic(`${path}.service`, 'AUTOMATION_SERVICE_READONLY', 'Automations can only call services that create or change records, or read one record.'))
        if (((trigger.type !== 'record' && trigger.type !== 'action') || afterDelay) && !contract.system) {
          errors.push(diagnostic(`${path}.service`, 'AUTOMATION_SERVICE_NEEDS_USER', `"${contract.label}" needs a person and cannot run ${afterDelay ? 'after a wait' : trigger.type === 'schedule' ? 'on a schedule' : 'from a system event'}.`))
        }
        return contract
      }
      if (isLoopStep(step)) {
        if (laneOwner(steps, stepIndex) >= 0) errors.push(diagnostic(stepBase, 'AUTOMATION_LOOP_INVALID', 'A "for each" block cannot be placed inside the path of a condition.'))
        const search = serviceOf(step.service, stepBase, isSearchService)
        if (!search) return
        validateArgs(step, { base: stepBase, fieldNames: available, trigger, contract: search, errors })
        const itemFields = new Set(search.itemReturns)
        validateCondition(step.when, { base: stepBase, fieldNames: itemFields, trigger: { type: 'event' }, errors, path: `${stepBase}.when` })
        const actions = step.do
        if (!Array.isArray(actions) || !actions.length || actions.length > MAX_LOOP_ACTIONS) {
          errors.push(diagnostic(`${stepBase}.do`, 'AUTOMATION_LOOP_INVALID', `A "for each" block does 1 to ${MAX_LOOP_ACTIONS} actions with each item.`))
          return
        }
        const inside = new Set([...available, ...loopItemKeys(search)])
        actions.forEach((action, actionIndex) => {
          const actionBase = `${stepBase}.do[${actionIndex}]`
          if (!action || !isServiceStep(action)) { errors.push(diagnostic(actionBase, 'AUTOMATION_LOOP_INVALID', 'Only actions of a module can be repeated for each item.')); return }
          const contract = serviceOf(action.service, actionBase, (item) => item.mutates || isRecordRead(item))
          if (contract) validateArgs(action, { base: actionBase, fieldNames: inside, trigger, contract, errors })
        })
        available.add(`paso${stepIndex + 1}_count`)
        exposeSteps(stepIdOf(step, stepIndex), ['count', 'ok'])
        return
      }
      const contract = serviceOf(step?.service, stepBase, (item) => item.mutates || isRecordRead(item))
      if (!contract) return
      validateArgs(step, { base: stepBase, fieldNames: available, trigger, contract, errors })
      for (const name of stepOutputKeys(stepIndex, contract)) available.add(name)
      exposeSteps(stepIdOf(step, stepIndex), [...stepOutputKeys(stepIndex, contract).map((name) => name.replace(/^paso\d+_/, '')), 'ok'])
    })
  })
}

// One condition stays an object, several a list (same shape as the trigger's).
function normalizeWhen(when) {
  return Array.isArray(when) && when.length === 1 ? when[0] : when
}

// Expression conditions carry their parsed tree, so the runtime never parses text.
function withTrees(when) {
  if (when === undefined || when === null) return when
  const map = (condition) => (condition?.expression !== undefined ? { expression: String(condition.expression), tree: parseExpression(String(condition.expression)) } : condition)
  return Array.isArray(when) ? when.map(map) : map(when)
}

function normalizeStep(step) {
  if (isDelayStep(step)) return { type: 'delay', amount: step.amount, unit: step.unit }
  if (isHttpStep(step)) return { type: 'http', method: step.method, url: step.url, body: step.body ?? {} }
  if (isApprovalStep(step)) return { type: 'approval', approvers: step.approvers, message: step.message.trim(), ...(step.channel?.trim() ? { channel: step.channel.trim() } : {}) }
  if (isBranchStep(step)) return { type: 'branch', when: normalizeWhen(withTrees(step.when)), yes: step.yes, no: step.no }
  if (isLoopStep(step)) {
    const when = conditionsOf(withTrees(step.when))
    return { ...(step.id ? { id: step.id } : {}), type: 'loop', service: step.service, args: step.args ?? {}, ...(when.length ? { when: normalizeWhen(when) } : {}), do: step.do.map((action) => ({ service: action.service, args: action.args ?? {} })) }
  }
  return { ...(step.id ? { id: step.id } : {}), service: step.service, args: step.args ?? {} }
}

function normalizeTrigger(trigger, condition) {
  if (trigger.type === 'action') return { type: 'action', entity: trigger.entity, action: trigger.action, ...condition }
  if (trigger.type === 'record') return { type: 'record', entity: trigger.entity, on: trigger.on, ...condition }
  if (trigger.type === 'schedule') {
    return {
      type: 'schedule', every: trigger.every,
      ...(trigger.every !== 'hour' ? { at: trigger.at } : {}),
      ...(trigger.every === 'week' ? { weekday: trigger.weekday } : {}),
      ...(trigger.every === 'month' ? { day: trigger.day } : {}),
      ...(trigger.entity ? { entity: trigger.entity } : {}),
      ...(trigger.entity ? condition : {}),
    }
  }
  if (trigger.type === 'webhook') {
    return {
      type: 'webhook',
      fields: (trigger.fields ?? []).map((field) => ({ key: field.key, ...(field.label ? { label: field.label.trim() } : {}), ...(field.sample ? { sample: field.sample } : {}) })),
      ...condition,
    }
  }
  if (trigger.type === 'date') return { type: 'date', source: trigger.source, offsetDays: trigger.offsetDays, at: trigger.at, ...condition }
  return { type: 'event', event: trigger.event, ...(CUSTOM_EVENT_NAME.test(String(trigger.event ?? '')) ? { fields: trigger.fields } : {}), ...condition }
}

export function normalizeAutomations(list) {
  return list.map((automation) => {
    const when = withTrees(automation.trigger.when)
    const condition = Array.isArray(when) ? (when.length ? { when: when.length === 1 ? when[0] : when } : {}) : (when ? { when } : {})
    return {
      key: automation.key,
      label: automation.label.trim(),
      enabled: automation.enabled !== false,
      ...(automation.onError === 'continue' ? { onError: 'continue' } : {}),
      // Automatic retries of a failed service are on unless turned off (company automations).
      ...(automation.retry === false ? { retry: false } : {}),
      ...(automation.active ? { active: { ...(automation.active.from ? { from: automation.active.from } : {}), ...(automation.active.until ? { until: automation.active.until } : {}) } } : {}),
      ...(automation.once ? { once: { field: automation.once.field, hours: automation.once.hours } } : {}),
      trigger: normalizeTrigger(automation.trigger, condition),
      steps: stepsOf(automation).map(normalizeStep),
      ...(normalizeUi(automation.ui, stepsOf(automation).length) ? { ui: normalizeUi(automation.ui, stepsOf(automation).length) } : {}),
    }
  })
}

// Steps with what the runtime needs: contract info for service steps, parsed
// durations for waits. v1 `action` definitions are normalized here.
export function toRuntimeSteps(automation) {
  return stepsOf(automation).map((step) => {
    if (isDelayStep(step)) return { type: 'delay', amount: step.amount, unit: step.unit, ms: delayMs(step) }
    if (isHttpStep(step)) return { type: 'http', method: step.method, url: step.url, body: step.body ?? {} }
    if (isApprovalStep(step)) return { type: 'approval', approvers: step.approvers, message: step.message, ...(step.channel?.trim() ? { channel: step.channel.trim() } : {}) }
    if (isBranchStep(step)) return { type: 'branch', when: withTrees(step.when), yes: step.yes, no: step.no }
    if (isLoopStep(step)) return { ...serviceRuntime(step), ...(step.id ? { id: step.id } : {}), type: 'loop', outputs: [], ...(step.when ? { when: step.when } : {}), max: MAX_LOOP_ITEMS, do: step.do.map(serviceRuntime) }
    return serviceRuntime(step)
  })
}

function serviceRuntime(step) {
  const args = SERVICE_CONTRACTS[step.service]?.args ?? {}
  return {
    ...(step.id ? { id: step.id } : {}),
    service: step.service,
    args: step.args ?? {},
    outputs: (SERVICE_CONTRACTS[step.service]?.returns ?? []).filter((key) => typeof key === 'string' && key !== 'items' && key !== 'total'),
    runtime: {
      arrayArgs: Object.entries(args).filter(([, spec]) => spec.type.endsWith('[]')).map(([name]) => name),
      acceptsSource: Boolean(args.sourceEntityId),
    },
  }
}

// Automations of a company (not tied to a module): triggered by a system event or a
// schedule, never by a record, and without entities. Spec
// docs/superpowers/specs/2026-10-25-system-automations-design.md.
export function validateSystemAutomation(automation) {
  const errors = []
  const type = automation?.trigger?.type
  if (type !== 'event' && type !== 'schedule' && type !== 'webhook' && type !== 'date') {
    errors.push(diagnostic('automations[0].trigger.type', 'AUTOMATION_TRIGGER_INVALID', 'Automations of the company react to a system event, a webhook, a date of a record or run on a schedule.'))
    return errors
  }
  validateDefinitionAutomations({ entities: [], automations: [automation] }, errors, { allowWebhook: true })
  return errors
}
