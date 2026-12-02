import test from 'node:test'
import assert from 'node:assert/strict'
import { createModuleDashboardQueryService } from '../module-dashboard-query-service.js'
import { createModulePageQueryService, resolveParams, pageReadEntities } from '../module-page-query-service.js'

const COMPANY = '00000000-0000-4000-8000-000000000001'
const ASSET = '11111111-1111-4111-8111-111111111111'
const model = {
  moduleKey: 'custom.assets', name: 'assets.work_order', tableName: 'assets_work_order', companyScoped: true,
  schema: { softDelete: true, fields: [{ name: 'asset', type: 'text' }, { name: 'cost', type: 'rollup', rollup: { table: 'assets_part' } }] },
  fields: [{ name: 'title', type: 'text' }, { name: 'asset', type: 'text' }, { name: 'cost', type: 'rollup' }, { name: 'status', type: 'text' }],
}
const schema = {
  title: 'Activo', path: '/app/m/custom.assets/activo/:assetId', root: [
    { id: 'orders', type: 'recordTable', props: { columns: ['title', 'status'] }, source: { entity: 'work_order', filters: [{ field: 'asset', operator: 'eq', value: { param: 'assetId' } }], pageSize: 5 } },
    { id: 'total', type: 'stat', props: { label: 'Total' }, source: { entity: 'work_order', aggregate: 'count' } },
    { id: 'spend', type: 'stat', props: { label: 'Costo' }, source: { entity: 'work_order', aggregate: 'sum', aggregateField: 'cost' } },
    { id: 'one', type: 'recordDetail', props: { fields: ['title'] }, source: { entity: 'work_order', recordParam: 'assetId' } },
  ],
}

function service() {
  const calls = []
  const prisma = {
    runlyModel: { findFirst: async () => model },
    $queryRawUnsafe: async (sql, ...values) => { calls.push({ sql, values }); return /COUNT\(\*\)::float8 AS total/.test(sql) ? [{ total: 12 }] : /LIMIT/.test(sql) ? [{ id: 'a', title: 't' }] : [{ value: 3 }] },
  }
  return { calls, pages: createModulePageQueryService({ dashboardQuery: createModuleDashboardQueryService({ prisma }) }) }
}

test('params are typed and undeclared ones dropped; read entities come from the requested nodes', () => {
  const typed = resolveParams({ ...schema, params: [{ name: 'assetId', type: 'uuid' }] }, { assetId: ASSET.toUpperCase(), evil: '1' })
  assert.deepEqual(typed, { assetId: ASSET })
  assert.equal(resolveParams({ ...schema, params: [{ name: 'assetId', type: 'uuid' }] }, { assetId: "x'; drop" }).assetId, undefined)
  assert.deepEqual(pageReadEntities(schema, ['total']), ['work_order'])
})

test('a table node is company scoped, filtered by the typed param, paged and counted', async () => {
  const { pages, calls } = service()
  const data = await pages.executePage({ moduleKey: 'custom.assets', schema, nodeIds: ['orders'], params: { assetId: ASSET }, paging: { orders: 3 }, companyId: COMPANY, tenant: { isAdmin: true } })
  assert.equal(data.orders.data.total, 12)
  assert.match(calls[0].sql, /"company_id" = \$1::uuid[\s\S]*"asset" = \$2[\s\S]*LIMIT 5 OFFSET 10/)
  assert.deepEqual(calls[0].values, [COMPANY, ASSET])
})

test('missing params fail that node only; unknown nodes and invalid params never reach SQL', async () => {
  const { pages, calls } = service()
  const data = await pages.executePage({ moduleKey: 'custom.assets', schema: { ...schema, params: [{ name: 'assetId', type: 'uuid' }] }, params: { assetId: 'nope' }, companyId: COMPANY, tenant: { isAdmin: true } })
  assert.equal(data.orders.error.code, 'PARAM_REQUIRED')
  assert.equal(data.one.error.code, 'PARAM_REQUIRED')
  assert.equal(data.total.status, 'success')
  assert.ok(calls.every((call) => !call.values.includes('nope')))
  await assert.rejects(pages.executePage({ moduleKey: 'custom.assets', schema, nodeIds: ['ghost'], params: {}, companyId: COMPANY }), { code: 'UNKNOWN_NODE' })
})

test('a person without access to the rolled-up entity gets no total, no rows and no inference', async () => {
  const { pages } = service()
  const tenant = { isAdmin: false, permissionSet: new Set(['assets.work_order.read']) }
  const limited = JSON.parse(JSON.stringify(schema))
  limited.root[0].props.columns = ['title', 'cost']
  const data = await pages.executePage({ moduleKey: 'custom.assets', schema: limited, params: { assetId: ASSET }, companyId: COMPANY, tenant })
  assert.equal(data.spend.status, 'error')
  assert.equal(data.orders.status, 'error')
  assert.ok(!('data' in data.spend) && !('data' in data.orders))
  assert.equal(data.total.status, 'success')
})
