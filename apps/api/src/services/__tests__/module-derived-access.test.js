import test from 'node:test'
import assert from 'node:assert/strict'
import { hiddenDerivedFields, referencedHiddenFields, assertDerivedAccess } from '../module-derived-access.js'
import { createModuleDashboardQueryService } from '../module-dashboard-query-service.js'

const schema = { fields: [
  { name: 'nombre', type: 'text' },
  { name: 'horas', type: 'rollup', rollup: { table: 'demo_tarea', aggregate: 'sum', source: 'h', field: 'p' } },
  { name: 'avance', type: 'formula', formula: { tree: { op: 'mul', args: [{ field: 'horas' }, { value: 2 }] } } },
  { name: 'doble', type: 'formula', formula: { tree: { op: 'add', args: [{ field: 'avance' }, { value: 1 }] } } },
  { name: 'libre', type: 'formula', formula: { tree: { value: 1 } } },
] }
const tenant = (...keys) => ({ isAdmin: false, permissionSet: new Set(keys) })

test('rollups and the formulas that read them (transitively) are hidden without the related entity permission', () => {
  const hidden = hiddenDerivedFields({ schema }, 'custom.demo', tenant('demo.proyecto.read'))
  assert.deepEqual([...hidden].sort(), ['avance', 'doble', 'horas'])
  assert.equal(hiddenDerivedFields({ schema }, 'custom.demo', tenant('demo.proyecto.read', 'demo.tarea.read')).size, 0)
  assert.equal(hiddenDerivedFields({ schema }, 'custom.demo', { isAdmin: true }).size, 0)
})

test('any mention in a widget or view definition blocks it (filters, groups, measures, order)', () => {
  const hidden = new Set(['horas'])
  assert.deepEqual(referencedHiddenFields({ source: { aggregate: 'sum', aggregateField: 'horas' } }, hidden), ['horas'])
  assert.deepEqual(referencedHiddenFields({ source: { filters: [{ field: 'horas', operator: 'gt', value: 5 }] } }, hidden), ['horas'])
  assert.deepEqual(referencedHiddenFields({ measures: [{ field: 'nombre' }], groupBy: 'estado' }, hidden), [])
})

test('dashboards refuse a widget over a restricted derived field and answer the rest', async () => {
  let queries = 0
  const prisma = {
    runlyModel: { findFirst: async () => ({ moduleKey: 'custom.demo', companyScoped: true, tableName: 'demo_proyecto', schema, fields: [{ name: 'horas', type: 'decimal' }, { name: 'nombre', type: 'text' }] }) },
    $queryRawUnsafe: async () => { queries++; return [{ value: 3 }] },
  }
  const service = createModuleDashboardQueryService({ prisma })
  const widgets = [
    { key: 'total', type: 'metric', source: { entity: 'proyecto', aggregate: 'sum', aggregateField: 'horas' } },
    { key: 'cuenta', type: 'metric', source: { entity: 'proyecto', aggregate: 'count' } },
    { key: 'filtrada', type: 'metric', source: { entity: 'proyecto', aggregate: 'count', filters: [{ field: 'horas', operator: 'gt', value: 10 }] } },
  ]
  const data = await service.executeDashboard({ moduleKey: 'custom.demo', widgets, companyId: '0192f000-0000-7000-8000-00000000000a', tenant: tenant('demo.proyecto.read') })
  assert.equal(data.total.status, 'error')
  assert.equal(data.total.error.code, 'FORBIDDEN_DERIVED_FIELD')
  assert.equal(data.filtrada.status, 'error', 'a count filtered by a restricted value is an inference channel')
  assert.equal(data.cuenta.status, 'success')
  assert.equal(queries, 1)
  const allowed = await service.executeDashboard({ moduleKey: 'custom.demo', widgets, companyId: '0192f000-0000-7000-8000-00000000000a', tenant: tenant('demo.proyecto.read', 'demo.tarea.read') })
  assert.equal(allowed.total.status, 'success')
  await assert.rejects(() => assertDerivedAccess({ prisma, moduleKey: 'custom.demo', entity: 'proyecto', definition: { groupBy: 'avance' }, tenant: tenant('demo.proyecto.read') }), { code: 'FORBIDDEN_DERIVED_FIELD' })
})

test('SUM/AVG accept rollups and numeric formulas (found in the real-stack run: dashboards rejected them)', async () => {
  const { isNumericModelField } = await import('../module-derived-access.js')
  const model = { schema: { fields: [{ name: 'f1', type: 'formula', resultType: 'number' }, { name: 'f2', type: 'formula', resultType: 'text' }] } }
  assert.equal(isNumericModelField(model, { name: 'f1', type: 'formula' }), true)
  assert.equal(isNumericModelField(model, { name: 'f2', type: 'formula' }), false)
  assert.equal(isNumericModelField(model, { name: 'r', type: 'rollup' }), true)
  assert.equal(isNumericModelField(model, { name: 'n', type: 'text' }), false)
})
