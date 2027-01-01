// Schema of an entity's generated TABLE and of the parts of its record header that come from
// the list. Browser safe: the Builder previews the list with what the compiler will emit.
import { moduleSlug, permKey } from './helpers.js'
import { entityApiPath, entityFilePaths, relationLabelField } from './layout-views.js'
import { isSameModuleRelation } from '../relations.js'
import { isExternalRelation } from '../external-relations.js'
import { displayType } from '../computed.js'
import { isListImageField, isListSortableField, resolveEntityList } from '../list-config.js'

const COLUMN_TYPES = { boolean: 'boolean', date: 'date', datetime: 'datetime', decimal: 'currency', number: 'number', color: 'color' }
// Folder lists are short; a longer catalog belongs in a filter.
const MAX_FOLDERS = 100
const isLabelled = (field) => isSameModuleRelation(field) || isExternalRelation(field)
// Relations travel as an id plus `<field>__label`, which is what a person reads.
const shownAs = (field) => (isLabelled(field) ? `${field.name}__label` : field.name)
// Labels and colours of a select, so no screen shows the stored value.
export const selectOptions = (field) => (field.optionDetails ?? field.options ?? []).map((option) => (typeof option === 'string' ? { value: option, label: option } : option))

export function listColumn(config, entity, field, format, list) {
  const label = field.label || field.name
  const primary = list.primaryField === field.name ? { primary: true } : {}
  if (isLabelled(field)) return { field: shownAs(field), label, sortable: false, ...primary }
  if (isListImageField(field)) return { field: field.name, label, type: 'image-asset', signedUrlPath: entityFilePaths(config, entity).signedUrlPath }
  const base = { field: field.name, label, sortable: isListSortableField(field), ...primary }
  if (field.type === 'select') return { ...base, type: 'select', options: selectOptions(field) }
  const type = ['date', 'datetime', 'currency', 'number'].includes(format) ? format : COLUMN_TYPES[displayType(field)]
  return type ? { ...base, type } : base
}

// Columns RunlyTable receives. What the card or the header need but is not a picked column
// travels hidden, so the person can still turn it on.
export function listColumns(config, entity, list = resolveEntityList(entity)) {
  const fields = new Map(entity.fields.map((field) => [field.name, field]))
  const picked = list.columns?.map((column) => column.field) ?? entity.fields.slice(0, 5).map((field) => field.name)
  const formats = new Map((list.columns ?? []).map((column) => [column.field, column.format]))
  const ordered = [...[list.imageField, list.primaryField].filter((name) => name && !picked.includes(name)), ...picked]
  const extra = [list.statusField, ...(list.card?.facts ?? []), list.card?.footer?.start, list.card?.footer?.end]
    .filter((name, index, all) => name && !ordered.includes(name) && all.indexOf(name) === index)
  const columns = ordered.map((name) => listColumn(config, entity, fields.get(name), formats.get(name), list))
  // Next to the title: that is what a person looks for first.
  if (list.alerts?.length) columns.splice(ordered.indexOf(list.primaryField) + 1 || columns.length, 0, { field: 'alerts', label: 'Avisos', type: 'alerts', sortable: false })
  return [
    ...columns,
    ...extra.map((name) => ({ ...listColumn(config, entity, fields.get(name), undefined, list), ...(name === list.statusField ? {} : { defaultVisible: false }) })),
  ]
}

export function listSchemaExtras(config, entity, list = resolveEntityList(entity)) {
  const fields = new Map(entity.fields.map((field) => [field.name, field]))
  const shown = (name) => shownAs(fields.get(name))
  const extras = {}
  if (list.primaryField) extras.primaryField = shown(list.primaryField)
  if (list.subtitleField) extras.subtitleField = shown(list.subtitleField)
  if (list.statusField) extras.statusField = list.statusField
  if (list.defaultView) extras.defaultViewMode = list.defaultView
  if (list.filters?.length) extras.filters = list.filters.map((name) => ({ field: name, label: fields.get(name).label || name, type: 'select', options: selectOptions(fields.get(name)) }))
  if (list.counters) extras.counters = { field: list.counters, options: selectOptions(fields.get(list.counters)) }
  if (list.folders) extras.folders = folderSpec(config, fields.get(list.folders.field), list.folders)
  const icon = list.card?.icon ?? config.icon
  const card = {
    ...(icon ? { icon } : {}),
    ...(list.card?.facts?.length ? { facts: list.card.facts.map(shown) } : {}),
    ...(list.card?.footer ? { footer: Object.fromEntries(Object.entries(list.card.footer).filter(([, name]) => name).map(([side, name]) => [side, shown(name)])) } : {}),
  }
  if (Object.keys(card).length && Object.keys(list).length) extras.card = card
  if (list.alerts?.length) extras.alerts = list.alerts
  return extras
}

function folderSpec(config, field, folders) {
  const target = (config.entities ?? []).find((item) => item.name === field.targetEntity)
  const labelField = relationLabelField(config, field)
  return {
    param: field.name,
    apiPath: `${entityApiPath(config, { name: field.targetEntity })}?pageSize=${MAX_FOLDERS}&sortBy=${labelField}&sortDir=asc`,
    title: folders.title?.trim() || target?.labelPlural || target?.label || field.label || field.name,
    labelField,
  }
}

export function buildListSchema(config, entity) {
  const slug = moduleSlug(config.key)
  return {
    entity: entity.name,
    component: 'RunlyTable',
    apiPath: entityApiPath(config, entity),
    searchable: true,
    searchPlaceholder: `Buscar ${entity.label.toLowerCase()}...`,
    ...listSchemaExtras(config, entity),
    columns: listColumns(config, entity),
    actions: [{ label: `Crear ${entity.label.toLowerCase()}`, permission: permKey(slug, entity.name, 'create'), variant: 'primary' }],
    rowActions: [
      { label: 'Ver detalle', permission: permKey(slug, entity.name, 'read') },
      { label: 'Editar', permission: permKey(slug, entity.name, 'update') },
      { label: 'Desactivar', permission: permKey(slug, entity.name, 'delete') },
    ],
    emptyState: { message: `Aún no hay ${(entity.labelPlural || `${entity.label}s`).toLowerCase()}.` },
  }
}

// Record header of an entity whose detail declares none, and the alerts of its list.
export function recordHeaderSpec(config, entity, hero) {
  const list = resolveEntityList(entity)
  const icon = list.card?.icon ?? config.icon
  const base = hero ?? (list.primaryField ? {
    titleField: shownAs(entity.fields.find((field) => field.name === list.primaryField)),
    ...(list.statusField ? { statusField: list.statusField, statusOptions: selectOptions(entity.fields.find((field) => field.name === list.statusField)) } : {}),
    ...(list.imageField ? { imageField: list.imageField, signedUrlPath: entityFilePaths(config, entity).signedUrlPath } : {}),
  } : null)
  return {
    ...(base ? { hero: { ...base, ...(icon ? { fallbackIcon: icon } : {}) } } : {}),
    ...(list.alerts?.length ? { alerts: list.alerts.map((alert) => ({ ...alert, action: { label: 'Editar', edit: true } })) } : {}),
  }
}
