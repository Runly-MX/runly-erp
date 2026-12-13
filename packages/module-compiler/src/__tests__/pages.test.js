import test from 'node:test'
import assert from 'node:assert/strict'
import { compileModule, validateModuleDefinition, featureGaps } from '../index.js'

const BASE = {
  schemaVersion: 1, key: 'custom.agenda', name: 'Agenda', version: '1.0.0', icon: 'Calendar', color: '#2563EB',
  pwa: { shortName: 'Agenda', startPath: '/citas' },
  entities: [{
    key: 'cita', label: 'Cita', pluralLabel: 'Citas',
    fields: [{ key: 'nombre', type: 'text', label: 'Nombre', required: true }, { key: 'monto', type: 'decimal', label: 'Monto' }, { key: 'estado', type: 'text', label: 'Estado' }],
    actions: [{ key: 'cerrar', label: 'Cerrar', placements: ['row', 'detail', 'bulk'], steps: [{ op: 'update', set: { estado: "'DONE'" } }] }],
  }],
}
const page = (root, extra = {}) => ({ key: 'agenda.resumen', kind: 'COMPOSED', schema: { title: 'Resumen', path: '/app/m/custom.agenda/resumen', root, ...extra } })
const withPages = (...views) => ({ ...structuredClone(BASE), views })
const codes = (definition) => validateModuleDefinition(definition).errors.map((e) => e.code)

test('a composed page compiles into a manifest-listed view file and needs the pages feature', () => {
  const definition = withPages(page([
    { id: 'h', type: 'heading', props: { text: 'Resumen' } },
    { id: 'tabla', type: 'recordTable', props: { columns: ['nombre', 'monto'] }, source: { entity: 'cita', pageSize: 10 }, actions: { row: [{ type: 'entityAction', entity: 'cita', action: 'cerrar' }], bulk: [{ type: 'entityAction', entity: 'cita', action: 'cerrar' }] } },
    { id: 'total', type: 'stat', props: { label: 'Monto' }, source: { entity: 'cita', aggregate: 'sum', aggregateField: 'monto' } },
  ]))
  const pre = validateModuleDefinition(definition); assert.deepEqual(pre.errors, [])
  const result = compileModule(definition)
  const files = result.files.map((f) => f.path)
  assert.ok(files.includes('views/resumen.page-composed.js'))
  assert.match(result.files.find((f) => f.path === 'module.manifest.js').content, /resumen\.page-composed\.js/)
  assert.ok(featureGaps(definition, {}).some((g) => g.feature === 'pages'))
  assert.deepEqual(featureGaps(definition, { pages: 1, expressions: 1, actions: 1, entityIntelligence: 1 }), [])
})

test('references are checked: entity, field, action, placement, page link and parameter', () => {
  const bad = withPages(
    page([
      { id: 'a', type: 'recordTable', props: { columns: ['nope'] }, source: { entity: 'cita' } },
      { id: 'b', type: 'stat', props: { label: 'x' }, source: { entity: 'fantasma', aggregate: 'count' } },
      { id: 'c', type: 'stat', props: { label: 'x' }, source: { entity: 'cita', aggregate: 'sum', aggregateField: 'nombre' } },
      { id: 'd', type: 'actionButton', props: { label: 'x' }, actions: { type: 'entityAction', entity: 'cita', action: 'inexistente' } },
      { id: 'e', type: 'recordTable', props: { columns: ['nombre'], open: { page: 'agenda.detalle', params: { zzz: 'id' } } }, source: { entity: 'cita' } },
      { id: 'f', type: 'actionButton', props: { label: 'x' }, actions: { type: 'navigate', page: 'agenda.no_existe' } },
    ]),
    { key: 'agenda.detalle', kind: 'COMPOSED', schema: { title: 'D', path: '/app/m/custom.agenda/detalle/:citaId', root: [{ id: 'x', type: 'separator' }] } },
  )
  const found = codes(bad)
  for (const code of ['UNKNOWN_FIELD', 'UNKNOWN_ENTITY', 'AGGREGATE_TYPE_MISMATCH', 'UNKNOWN_ACTION', 'PAGE_PARAM_UNKNOWN', 'PAGE_LINK_NOT_FOUND']) assert.ok(found.includes(code), code)
})

test('unsafe or unknown page content is rejected with stable codes, navigation can target a page', () => {
  const bad = withPages(page([{ id: 'a', type: 'stat', props: { label: 'x' }, source: { entity: 'cita', aggregate: 'count', sql: 'select 1' } }, { id: 'b', type: 'script', props: {} }]))
  const found = codes(bad)
  assert.ok(found.includes('UNSAFE_PAGE_CONTROL') && found.includes('UNKNOWN_PAGE_COMPONENT'))
  const ok = withPages(page([{ id: 'h', type: 'heading', props: { text: 'Hola' } }]))
  ok.navigation = [{ label: 'Resumen', page: 'agenda.resumen', path: '/app/m/custom.agenda/resumen', permission: 'agenda.cita.read' }]
  assert.deepEqual(codes(ok), [])
})

test('the assets and maintenance demo application is a valid, compilable definition using every phase', async () => {
  const { readFile } = await import('node:fs/promises')
  const definition = JSON.parse(await readFile(new URL('./fixtures/assets-maintenance.definition.json', import.meta.url), 'utf8'))
  const result = validateModuleDefinition(definition)
  assert.deepEqual(result.errors, [])
  const used = new Set(featureGaps(definition, {}).map((g) => g.feature))
  for (const feature of ['formulas', 'rollups', 'uniqueConstraints', 'checks', 'actions', 'customEvents', 'automationRefs', 'pages']) assert.ok(used.has(feature), feature)
  const compiled = compileModule(definition)
  assert.equal(compiled.files.filter((f) => /page-composed\.js$/.test(f.path)).length, 3)
})

test('a page with route parameters is authorized through routePermissions, not the menu', () => {
  const definition = withPages(
    page([{ id: 'h', type: 'heading', props: { text: 'x' } }]),
    { key: 'agenda.detalle', kind: 'COMPOSED', schema: { title: 'D', path: '/app/m/custom.agenda/detalle/:citaId', root: [{ id: 'x', type: 'separator' }] } },
  )
  const manifest = compileModule(definition).files.find((f) => f.path === 'module.manifest.js').content
  assert.match(manifest, /routePermissions: \[.*"path":"\/detalle\/:citaId","permissions":\["agenda\.cita\.read"\]/)
})
