// Declarative presentation of an entity's generated TABLE (entity.list).
// Everything here maps onto what RunlyTable renders and what the generated
// list route serves; nothing is accepted that the runtime would ignore.
// Without `list` the entity compiles with suggestEntityList(); `list: {}` is the plain table.

import { displayType } from './computed.js'
import { isSameModuleRelation } from './relations.js'
import { isModuleIconName } from '@runly/module-engine/browser'

const IDENTIFIER = /^[a-z][a-z0-9_]*$/
export const LIST_MAX_COLUMNS = 8
export const LIST_MAX_FILTERS = 4
export const LIST_VIEW_MODES = ['table', 'cards', 'grid']
export const LIST_MAX_ALERTS = 6
export const LIST_MAX_FACTS = 4
export const LIST_MAX_DUE_DAYS = 365
export const LIST_ALERT_TONES = ['bad', 'warn', 'info']
export const LIST_ALERT_CONDITIONS = ['equals', 'in', 'blank', 'overdue', 'dueWithin']
// Keys that need a runtime with the shared record screens (feature listDesign).
export const LIST_DESIGN_KEYS = ['counters', 'folders', 'card', 'alerts']
export const LIST_SORT_SYSTEM_FIELDS = ['created_at', 'updated_at']
// Per field type: the formats a column may use (first one is the default).
export const LIST_FORMATS = Object.freeze({
  decimal: ['currency', 'number'],
  number: ['number', 'currency'],
  date: ['date', 'datetime'],
  datetime: ['datetime', 'date'],
})
const NOT_SORTABLE = new Set(['relation', 'file', 'json', 'multiselect', 'richtext', 'markdown'])
export const isListSortableField = (field) => !NOT_SORTABLE.has(field.type)
const NOT_COLUMN = new Set(['json'])

const diagnostic = (path, code, message) => ({ path, code, message, severity: 'error' })
const fieldKey = (field) => field.key ?? field.name
const isRelation = (field) => field.type === 'relation'
export const isListImageField = (field) => field?.type === 'file' && field.accept === 'image'

export function listFormatOptions(field) {
  return LIST_FORMATS[displayType(field ?? {})] ?? []
}

const isReadable = (field) => !NOT_COLUMN.has(field.type) && field.type !== 'file'
const isListDateField = (field) => ['date', 'datetime'].includes(displayType(field))
const isListFolderField = (field) => isSameModuleRelation(field)
const optionValuesOf = (field) => (field.type === 'boolean' ? [true, false] : (field.optionDetails ?? field.options ?? []).map((option) => (typeof option === 'object' ? option.value : option)))

export function listAlertConditions(field) {
  if (!field) return []
  return [
    ...(['select', 'boolean'].includes(field.type) ? ['equals', 'in'] : []),
    ...(isListDateField(field) ? ['overdue', 'dueWithin'] : []),
    'blank',
  ]
}

// Design of an entity that declares none: what a person would pick first.
export function suggestEntityList(entity) {
  const fields = entity?.fields ?? []
  const primary = fields.find((field) => ['text', 'email', 'phone'].includes(field.type)) ?? fields.find((field) => isReadable(field) && field.type !== 'relation')
  const selects = fields.filter((field) => field.type === 'select')
  const status = selects.find((field) => /^(estado|estatus|status|situacion)/.test(fieldKey(field))) ?? selects[0]
  const image = fields.find(isListImageField)
  const columns = fields.filter((field) => isReadable(field) && !['markdown', 'richtext'].includes(field.type)).slice(0, 5)
  if (status && !columns.includes(status)) columns.push(status)
  return {
    ...(primary ? { primaryField: fieldKey(primary) } : {}),
    ...(image ? { imageField: fieldKey(image) } : {}),
    ...(status ? { statusField: fieldKey(status), counters: fieldKey(status) } : {}),
    ...(columns.length ? { columns: columns.map((field) => ({ field: fieldKey(field) })) } : {}),
    ...(selects.length ? { filters: selects.slice(0, LIST_MAX_FILTERS).map(fieldKey) } : {}),
  }
}

export const resolveEntityList = (entity) => entity.list ?? suggestEntityList(entity)

function validateAlerts(list, base, errors, need) {
  const path = `${base}.list.alerts`
  if (!Array.isArray(list.alerts) || list.alerts.length > LIST_MAX_ALERTS) { errors.push(diagnostic(path, 'LIST_ALERTS_RANGE', `alerts accepts up to ${LIST_MAX_ALERTS} entries.`)); return }
  list.alerts.forEach((alert, index) => {
    const at = `${path}[${index}]`
    const field = need(alert?.field, `${at}.field`)
    if (!String(alert?.label ?? '').trim()) errors.push(diagnostic(`${at}.label`, 'REQUIRED', 'Every alert needs a label.'))
    if (alert?.tone !== undefined && !LIST_ALERT_TONES.includes(alert.tone)) errors.push(diagnostic(`${at}.tone`, 'LIST_INVALID_ALERT', `tone must be ${LIST_ALERT_TONES.join(', ')}.`))
    const used = LIST_ALERT_CONDITIONS.filter((condition) => alert?.[condition] !== undefined)
    if (used.length !== 1) { errors.push(diagnostic(at, 'LIST_INVALID_ALERT', `An alert needs exactly one of ${LIST_ALERT_CONDITIONS.join(', ')}.`)); return }
    if (!field) return
    const [condition] = used
    const value = alert[condition]
    if (!listAlertConditions(field).includes(condition)) errors.push(diagnostic(`${at}.${condition}`, 'LIST_FIELD_TYPE', `"${condition}" does not apply to ${field.type}.`))
    else if (['blank', 'overdue'].includes(condition) && value !== true) errors.push(diagnostic(`${at}.${condition}`, 'LIST_INVALID_ALERT', `${condition} only accepts true.`))
    else if (condition === 'dueWithin' && !(Number.isInteger(value) && value >= 0 && value <= LIST_MAX_DUE_DAYS)) errors.push(diagnostic(`${at}.dueWithin`, 'LIST_INVALID_ALERT', `dueWithin must be 0 to ${LIST_MAX_DUE_DAYS} days.`))
    else if (['equals', 'in'].includes(condition)) checkOptions(field, condition === 'in' ? value : [value], `${at}.${condition}`, errors)
    if (alert.unless !== undefined) {
      const other = need(alert.unless?.field, `${at}.unless.field`, (candidate) => ['select', 'boolean'].includes(candidate.type))
      if (other) checkOptions(other, alert.unless.in, `${at}.unless.in`, errors)
    }
  })
}

function checkOptions(field, values, path, errors) {
  if (!Array.isArray(values) || !values.length) { errors.push(diagnostic(path, 'LIST_INVALID_ALERT', 'Pick at least one value.')); return }
  const allowed = optionValuesOf(field)
  for (const value of values) if (!allowed.includes(value)) errors.push(diagnostic(path, 'LIST_UNKNOWN_OPTION', `"${value}" is not an option of "${fieldKey(field)}".`))
}

function validateCard(card, base, errors, need) {
  const path = `${base}.list.card`
  if (!card || typeof card !== 'object' || Array.isArray(card)) { errors.push(diagnostic(path, 'LIST_INVALID_CARD', 'card must be an object.')); return }
  if (card.icon !== undefined && !isModuleIconName(card.icon)) errors.push(diagnostic(`${path}.icon`, 'INVALID_ICON', 'Icon is not supported by the module catalog.'))
  if (card.facts !== undefined) {
    if (!Array.isArray(card.facts) || card.facts.length > LIST_MAX_FACTS) errors.push(diagnostic(`${path}.facts`, 'LIST_INVALID_CARD', `facts accepts up to ${LIST_MAX_FACTS} fields.`))
    else card.facts.forEach((name, index) => need(name, `${path}.facts[${index}]`, isReadable))
  }
  for (const side of ['start', 'end']) if (card.footer?.[side] !== undefined) need(card.footer[side], `${path}.footer.${side}`, isReadable)
}

export function validateEntityList(entity, base, errors) {
  const list = entity.list
  if (list === undefined) return
  if (!list || typeof list !== 'object' || Array.isArray(list)) { errors.push(diagnostic(`${base}.list`, 'INVALID_LIST', 'list must be an object.')); return }
  const fields = new Map((entity.fields ?? []).map((field) => [fieldKey(field), field]))
  const need = (name, path, accept) => {
    const field = fields.get(name)
    if (!IDENTIFIER.test(name ?? '') || !field) { errors.push(diagnostic(path, 'LIST_UNKNOWN_FIELD', `"${name}" is not a field of this entity.`)); return null }
    if (accept && !accept(field)) { errors.push(diagnostic(path, 'LIST_FIELD_TYPE', `"${name}" (${field.type}) cannot be used here.`)); return null }
    return field
  }
  if (list.primaryField !== undefined) need(list.primaryField, `${base}.list.primaryField`, (field) => !NOT_COLUMN.has(field.type) && field.type !== 'file')
  if (list.subtitleField !== undefined) need(list.subtitleField, `${base}.list.subtitleField`, (field) => !NOT_COLUMN.has(field.type) && field.type !== 'file')
  if (list.statusField !== undefined) need(list.statusField, `${base}.list.statusField`, (field) => field.type === 'select')
  if (list.imageField !== undefined) need(list.imageField, `${base}.list.imageField`, isListImageField)
  if (list.counters !== undefined) need(list.counters, `${base}.list.counters`, (field) => field.type === 'select')
  if (list.folders !== undefined) need(list.folders?.field, `${base}.list.folders.field`, isListFolderField)
  if (list.card !== undefined) validateCard(list.card, base, errors, need)
  if (list.alerts !== undefined) validateAlerts(list, base, errors, need)
  if (list.defaultView !== undefined && !LIST_VIEW_MODES.includes(list.defaultView)) errors.push(diagnostic(`${base}.list.defaultView`, 'LIST_INVALID_VIEW', `defaultView must be ${LIST_VIEW_MODES.join(', ')}.`))
  if (list.columns !== undefined) {
    if (!Array.isArray(list.columns) || !list.columns.length || list.columns.length > LIST_MAX_COLUMNS) errors.push(diagnostic(`${base}.list.columns`, 'LIST_COLUMNS_RANGE', `columns needs 1 to ${LIST_MAX_COLUMNS} entries.`))
    else {
      const seen = new Set()
      list.columns.forEach((column, index) => {
        const path = `${base}.list.columns[${index}]`
        const field = need(column?.field, `${path}.field`, (candidate) => !NOT_COLUMN.has(candidate.type))
        if (seen.has(column?.field)) errors.push(diagnostic(`${path}.field`, 'LIST_DUPLICATE_COLUMN', `Column "${column.field}" is repeated.`))
        seen.add(column?.field)
        if (column?.format !== undefined && field && !listFormatOptions(field).includes(column.format)) errors.push(diagnostic(`${path}.format`, 'LIST_INVALID_FORMAT', `Format "${column.format}" does not apply to ${field.type}.`))
      })
    }
  }
  if (list.filters !== undefined) {
    // The generated list route only filters by select values.
    if (!Array.isArray(list.filters) || list.filters.length > LIST_MAX_FILTERS) errors.push(diagnostic(`${base}.list.filters`, 'LIST_FILTERS_RANGE', `filters accepts up to ${LIST_MAX_FILTERS} select fields.`))
    else list.filters.forEach((name, index) => need(name, `${base}.list.filters[${index}]`, (field) => field.type === 'select'))
  }
  if (list.defaultSort !== undefined) {
    const sort = list.defaultSort
    const path = `${base}.list.defaultSort`
    if (!sort || typeof sort !== 'object' || !['asc', 'desc'].includes(sort.direction)) errors.push(diagnostic(`${path}.direction`, 'LIST_INVALID_SORT', 'direction must be asc or desc.'))
    if (!LIST_SORT_SYSTEM_FIELDS.includes(sort?.field)) need(sort?.field, `${path}.field`, (field) => !NOT_SORTABLE.has(field.type))
  }
}

// SQL ORDER BY for the generated list function; identifiers are validated
// against the entity's own fields, so they are safe to inline.
export function listOrderBy(entity) {
  const sort = entity.list?.defaultSort
  if (!sort) return 't.created_at DESC'
  const direction = sort.direction === 'asc' ? 'ASC' : 'DESC'
  return `t.${sort.field} ${direction} NULLS LAST, t.created_at DESC`
}

// Separate CASE expressions preserve each column's SQL type. Request values
// stay bound parameters; only compiler-validated field names enter SQL.
export function listRequestedOrderBy(entity) {
  const fields = [...new Set([...entity.fields.filter(isListSortableField).map(fieldKey), ...LIST_SORT_SYSTEM_FIELDS])]
  return fields.flatMap((field) => ['asc', 'desc'].map((direction) =>
    `CASE WHEN \${sortBy}::text = '${field}' AND \${sortDir}::text = '${direction}' THEN t.${field} END ${direction.toUpperCase()} NULLS LAST`,
  )).join(',\n        ')
}
