import test from 'node:test'
import assert from 'node:assert/strict'
import { compileModule, validateModuleDefinition } from '../index.js'
import { normalizeModuleDefinition } from '../definition.js'
import { suggestEntityList } from '../list-config.js'
import { requiredFeatures } from '../features.js'

const BASE = {
  schemaVersion: 1, key: 'custom.taller', name: 'Taller', version: '1.0.0', icon: 'Wrench', color: '#2563EB',
  pwa: { shortName: 'Taller', startPath: '/ordenes' },
  entities: [{
    key: 'orden', label: 'Orden', pluralLabel: 'Ordenes',
    fields: [
      { key: 'nombre', type: 'text', label: 'Nombre', required: true },
      { key: 'monto', type: 'decimal', label: 'Monto' },
      { key: 'foto', type: 'file', label: 'Foto', accept: 'image' },
      { key: 'estado', type: 'select', label: 'Estado', options: [{ value: 'NEW', label: 'Nuevo', color: 'blue' }, { value: 'DONE', label: 'Hecho' }] },
      { key: 'entrega', type: 'date', label: 'Entrega' },
      { key: 'notas', type: 'textarea', label: 'Notas' },
      { key: 'extra', type: 'json', label: 'Extra' },
    ],
  }],
}
const LIST = {
  primaryField: 'nombre', imageField: 'foto', statusField: 'estado', subtitleField: 'notas', defaultView: 'cards',
  columns: [{ field: 'monto', format: 'number' }, { field: 'estado' }, { field: 'entrega', format: 'datetime' }],
  filters: ['estado'], defaultSort: { field: 'entrega', direction: 'asc' },
}
const withList = (list) => normalizeModuleDefinition({ ...structuredClone(BASE), entities: [{ ...structuredClone(BASE.entities[0]), list }] })
const codes = (list) => validateModuleDefinition(withList(list)).errors.map((error) => error.code)
const file = (list, name) => compileModule(withList(list)).files.find((item) => item.path.endsWith(name))?.content ?? ''

test('entity.list survives normalization and a valid list passes', () => {
  assert.deepEqual(withList(LIST).entities[0].list, LIST)
  assert.deepEqual(codes(LIST), [])
})

test('invalid presentation is rejected with specific codes', () => {
  assert.deepEqual(codes({ columns: [{ field: 'nope' }] }), ['LIST_UNKNOWN_FIELD'])
  assert.deepEqual(codes({ columns: [{ field: 'nombre', format: 'currency' }] }), ['LIST_INVALID_FORMAT'])
  assert.deepEqual(codes({ columns: [{ field: 'nombre' }, { field: 'nombre' }] }), ['LIST_DUPLICATE_COLUMN'])
  assert.deepEqual(codes({ filters: ['nombre'] }), ['LIST_FIELD_TYPE'])
  assert.deepEqual(codes({ statusField: 'nombre' }), ['LIST_FIELD_TYPE'])
  assert.deepEqual(codes({ defaultSort: { field: 'foto', direction: 'asc' } }), ['LIST_FIELD_TYPE'])
  assert.deepEqual(codes({ defaultSort: { field: 'monto', direction: 'up' } }), ['LIST_INVALID_SORT'])
  assert.deepEqual(codes({ defaultView: 'kanban' }), ['LIST_INVALID_VIEW'])
})

test('the generated table and list query follow entity.list', () => {
  const table = file(LIST, 'orden.table.js')
  assert.match(table, /primaryField: "nombre"/)
  assert.match(table, /defaultViewMode: "cards"/)
  assert.match(table, /filters: \[\{"field":"estado"/)
  assert.ok(table.indexOf("field: 'foto'") < table.indexOf("field: 'nombre'") && table.indexOf("field: 'nombre'") < table.indexOf("field: 'monto'"))
  assert.match(table, /field: 'estado'.*type: 'select', options: \[\{"value":"NEW","label":"Nuevo","color":"blue"\}/)
  assert.match(table, /field: 'entrega'.*type: 'datetime'/)
  assert.match(file(LIST, 'orden-service.js'), /t\.entrega ASC NULLS LAST, t\.created_at DESC, t\.id DESC/)
})

test('without entity.list the table is designed from the fields, and an empty list opts out', () => {
  const entity = withList(undefined).entities[0]
  assert.equal(entity.list, undefined)
  assert.deepEqual(suggestEntityList(entity), {
    primaryField: 'nombre', imageField: 'foto', statusField: 'estado', counters: 'estado', filters: ['estado'],
    columns: ['nombre', 'monto', 'estado', 'entrega', 'notas'].map((field) => ({ field })),
  })
  const table = file(undefined, 'orden.table.js')
  assert.match(table, /counters: \{"field":"estado"/)
  assert.match(table, /card: \{"icon":"Wrench"\}/)
  assert.match(file(undefined, 'orden.detail.js'), /hero: \{"titleField":"nombre","statusField":"estado","statusOptions":\[.*"imageField":"foto"/)
  assert.doesNotMatch(file({}, 'orden.table.js'), /primaryField|filters:|counters|card:/)
  assert.match(file({}, 'orden-service.js'), /SELECT COUNT\(\*\)::bigint AS total FROM/)
  assert.match(file(undefined, 'orden-service.js'), /t\.created_at DESC, t\.id DESC\n/)
})

test('counters, card and alerts reach the table and the record header', () => {
  const list = {
    primaryField: 'nombre', columns: [{ field: 'nombre' }], counters: 'estado', statusField: 'estado',
    card: { icon: 'Package', facts: ['entrega'], footer: { end: 'monto' } },
    alerts: [{ field: 'entrega', overdue: true, label: 'Entrega vencida', tone: 'bad', unless: { field: 'estado', in: ['DONE'] } }, { field: 'entrega', dueWithin: 7, label: 'Entrega próxima' }],
  }
  assert.deepEqual(codes(list), [])
  const table = file(list, 'orden.table.js')
  assert.match(table, /field: 'monto'.*defaultVisible: false/)
  assert.doesNotMatch(table, /field: 'estado'.*defaultVisible/)
  assert.match(table, /alerts: \[\{"field":"entrega","overdue":true/)
  assert.match(table, /field: 'nombre'.*\n.*field: 'alerts'|"field":"nombre"[^}]*\},?\s*\{[^}]*"field":"alerts"/)
  assert.match(file(list, 'orden.detail.js'), /"action":\{"label":"Editar","edit":true\}/)
  // Options keep their labels everywhere, never the stored value.
  for (const view of ['detail', 'form']) assert.match(file(list, `orden.${view}.js`), /options: \[\{\s*"value":"NEW","label":/)
  const service = file(list, 'orden-service.js')
  assert.match(service, /SELECT t\.estado AS value, COUNT\(\*\)::bigint AS total/)
  const grouped = service.slice(service.indexOf('SELECT t.estado AS value'), service.indexOf('GROUP BY t.estado'))
  assert.doesNotMatch(grouped, /estadoFilter/)
  assert.deepEqual(requiredFeatures(withList(list)).filter((need) => need.feature === 'listDesign').length, 1)
  assert.equal(requiredFeatures(withList(undefined)).some((need) => need.feature === 'listDesign'), false)
})

test('invalid counters, card, folders and alerts are located', () => {
  assert.deepEqual(codes({ counters: 'nombre' }), ['LIST_FIELD_TYPE'])
  assert.deepEqual(codes({ folders: { field: 'estado' } }), ['LIST_FIELD_TYPE'])
  assert.deepEqual(codes({ card: { icon: 'NoExiste', facts: ['foto'] } }), ['INVALID_ICON', 'LIST_FIELD_TYPE'])
  assert.deepEqual(codes({ alerts: [{ field: 'nombre', overdue: true, label: 'x' }] }), ['LIST_FIELD_TYPE'])
  assert.deepEqual(codes({ alerts: [{ field: 'estado', equals: 'NOPE', label: 'x' }] }), ['LIST_UNKNOWN_OPTION'])
  assert.deepEqual(codes({ alerts: [{ field: 'estado', equals: 'NEW', blank: true, label: 'x' }] }), ['LIST_INVALID_ALERT'])
  assert.deepEqual(codes({ alerts: [{ field: 'entrega', dueWithin: -1, label: '' }] }), ['REQUIRED', 'LIST_INVALID_ALERT'])
})

test('folders list the related records by name', () => {
  const definition = structuredClone(BASE)
  definition.entities.push({ key: 'area', label: 'Área', pluralLabel: 'Áreas', fields: [{ key: 'titulo', type: 'text', label: 'Título' }] })
  definition.entities[0].fields.push({ key: 'area', type: 'relation', label: 'Área', targetEntity: 'area' })
  definition.entities[0].list = { primaryField: 'nombre', folders: { field: 'area' } }
  const normalized = normalizeModuleDefinition(definition)
  assert.deepEqual(validateModuleDefinition(normalized).errors, [])
  const table = compileModule(normalized).files.find((item) => item.path.endsWith('orden.table.js')).content
  assert.match(table, /folders: \{"param":"area","apiPath":"\/taller\/areas\?pageSize=100&sortBy=titulo&sortDir=asc","title":"Áreas","labelField":"titulo"\}/)
})

test('sort controls match generated request parameters and supported SQL fields', () => {
  const service = file(LIST, 'orden-service.js')
  assert.match(file(LIST, 'orden-routes.js'), /sortBy: c.req.query\('sortBy'\)/)
  assert.match(file(LIST, 'orden-routes.js'), /sortDir: c.req.query\('sortDir'\)/)
  assert.match(service, /CASE WHEN \$\{sortBy\}::text = 'monto' AND \$\{sortDir\}::text = 'asc' THEN t.monto END ASC NULLS LAST/)
  assert.doesNotMatch(service, /THEN t\.(foto|extra) END/)
  assert.doesNotMatch(file(LIST, 'orden.table.js'), /field: 'foto'.*sortable: true/)
})
