import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPosNavigation, isActiveSection, navModes } from '../posNavigation.js'

const paths = ['caja', 'citas', 'comandero', 'reservas', 'cocina', 'orders', 'clientes', 'conciliacion', 'cotizaciones', 'analitica', 'cajas-conectadas', 'admin']
const pos = { key: 'runly.pos', navigation: paths.map((p) => ({ label: p, path: `/app/m/runly.pos/pos/${p}` })) }
const ids = (nav) => [nav.main.map((i) => i.id).join(), nav.more.map((i) => i.id).join()]

test('a shop sees no restaurant section, a restaurant or mixed outlet sees them all', () => {
  assert.deepEqual(ids(buildPosNavigation([pos], { modes: ['RETAIL'] })), ['caja,ventas,clientes,cotizaciones', 'conciliacion,analitica,cajas,admin'])
  for (const mode of ['RESTAURANT', 'HYBRID']) assert.deepEqual(ids(buildPosNavigation([pos], { modes: [mode] })), ['caja,mesas,cocina,ventas,clientes,cotizaciones', 'reservas,conciliacion,analitica,cajas,admin'])
})

test('unknown modes (loading, error, no outlets) never show restaurant sections', () => {
  for (const modes of [null, undefined, []]) assert.equal(buildPosNavigation([pos], { modes }).main.some((i) => i.restaurant), false)
})

test('the outlet the person works in decides; without one, every outlet counts', () => {
  const outlets = [{ id: 'a', mode: 'RETAIL' }, { id: 'b', mode: 'RESTAURANT' }]
  assert.deepEqual(navModes(outlets, 'a'), ['RETAIL'])
  assert.deepEqual(navModes(outlets, null), ['RETAIL', 'RESTAURANT'])
  assert.deepEqual(navModes(outlets, 'deleted'), ['RETAIL', 'RESTAURANT'])
  assert.equal(navModes(undefined, 'a'), null)
})

test('appointments are opt-in and kiosk keeps only the operating sections', () => {
  assert.equal(buildPosNavigation([pos], { modes: ['RETAIL'], appointments: true }).more[0].id, 'citas')
  assert.deepEqual(ids(buildPosNavigation([pos], { modes: ['HYBRID'], kiosk: true })), ['caja,mesas,cocina,ventas', 'reservas'])
})

test('permissions come from the API list: what it did not send is not invented', () => {
  const kitchen = { key: 'runly.pos', navigation: [{ label: 'Cocina', path: '/pos/cocina' }] }
  const nav = buildPosNavigation([kitchen], { modes: ['RESTAURANT'] })
  assert.deepEqual([nav.main.length, nav.more.length, nav.main[0].path], [1, 0, '/app/m/runly.pos/pos/cocina'])
})

test('entries of other modules never slip in; unknown entries of the POS stay reachable', () => {
  const odd = { key: 'runly.pos', navigation: [{ label: 'Intruso', path: '/app/m/runly.identity/users' }, { label: 'Desactivados', path: '/pos/trash', icon: 'Trash2' }] }
  const catalog = { key: 'runly.catalog', navigation: [{ label: 'Productos', path: '/' }] }
  assert.deepEqual(buildPosNavigation([odd, catalog, null], { modes: ['RETAIL'] }).more.map((i) => [i.label, i.path]), [['Desactivados', '/app/m/runly.pos/pos/trash'], ['Productos', '/app/m/runly.catalog']])
})

test('a detail page keeps its section selected, a similar path does not', () => {
  const tables = { path: '/app/m/runly.pos/pos/comandero' }
  assert.equal(isActiveSection(tables, '/app/m/runly.pos/pos/comandero/mesa/1'), true)
  assert.equal(isActiveSection(tables, '/app/m/runly.pos/pos/comandero2'), false)
})
