import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectEnvironment, createLocalClient, createNativeAdapter, createRemoteAdapter, toSdkError, COMMANDS, ENVIRONMENTS } from '../local-runtime.js'

const nativeScope = { __TAURI_INTERNALS__: {}, location: { hostname: 'tauri.localhost' }, runly: { invoke: async () => ({}) } }

test('environment detection: trusted shell vs remote origin with Tauri vs plain web vs nothing', () => {
  assert.equal(detectEnvironment(nativeScope), ENVIRONMENTS.NATIVE_APP)
  // The current remote-origin host also has __TAURI_INTERNALS__ but is not the trusted shell: never native-app.
  assert.equal(detectEnvironment({ __TAURI_INTERNALS__: {}, location: { hostname: 'app.example.test' }, fetch() {} }), ENVIRONMENTS.WEB_REMOTE)
  assert.equal(detectEnvironment({ indexedDB: {}, navigator: { serviceWorker: {} }, location: {} }), ENVIRONMENTS.WEB_OFFLINE)
  assert.equal(detectEnvironment({ __RUNLY_EDGE__: {} }), ENVIRONMENTS.EDGE)
  assert.equal(detectEnvironment({}), ENVIRONMENTS.NONE)
})

test('native adapter only calls the closed command list and maps denials and errors to stable codes', async () => {
  const calls = []
  const invoke = async (cmd, args) => {
    calls.push(cmd)
    if (cmd === 'identity_status') return { appId: 'runly.pos', provisioned: true, operator: 'u1', companyId: 'c', deviceId: 'd', grant: { exp: 5 }, storage: { ok: true }, pending: 2 }
    if (cmd === 'local_catalog_search') return args.query === 'x' ? { ok: false, reason: 'NO_OPERATOR' } : { ok: true, items: [{ sku: 'A' }], next: null }
    if (cmd === 'sync_status') return { ok: true, status: { projection: { state: 'COMPLETE' } } }
    if (cmd === 'sync_run') { if (!args.real) throw new Error('should be real'); return { ok: true, summary: { pull: {} } } }
    throw new Error(`unexpected ${cmd}`)
  }
  const c = createLocalClient({ scope: nativeScope, invoke, baseUrl: 'https://erp.example.test' })
  assert.equal(c.environment, 'native-app')
  assert.equal((await c.capabilities()).pending, 2)
  assert.deepEqual((await c.search('SKU')).items, [{ sku: 'A' }])
  await assert.rejects(c.search('x'), (e) => e.code === 'NO_OPERATOR')
  assert.equal((await c.syncStatus()).projection.state, 'COMPLETE')
  await c.syncNow()
  assert.ok(calls.every((n) => Object.values(COMMANDS).includes(n)), 'no command outside the closed list')
  await assert.rejects(c.execute('pos.sale.create'), (e) => e.code === 'NOT_AVAILABLE_OFFLINE', 'sales are not an executable offline operation yet')
})

test('error mapping and inputs', async () => {
  assert.equal(toSdkError('PROJECTION_INCOMPLETE').code, 'PROJECTION_INCOMPLETE')
  assert.equal(toSdkError(new Error('HTTP_410')).code, 'HTTP_410')
  assert.equal(toSdkError('boom').code, 'UNKNOWN')
  assert.throws(() => createNativeAdapter({}), (e) => e.code === 'NO_BRIDGE')
  let seen
  const a = createNativeAdapter({ invoke: async (c, args) => { seen = args; return { ok: true, items: [] } } })
  await a.search('y'.repeat(500))
  assert.equal(seen.query.length, 80, 'query is bounded before it reaches the runtime')
  const none = createLocalClient({ scope: {} })
  await assert.rejects(none.search('a'), (e) => e.code === 'NO_LOCAL_CAPABILITY')
})

test('remote adapter uses the online sellables contract; watch emits only on change', async () => {
  const get = async (path, q) => ({ data: [{ sku: 'R', q }], pagination: { hasMore: false } })
  const c = createLocalClient({ scope: { location: {}, fetch() {} }, remote: createRemoteAdapter({ get, outletId: 'o' }) })
  assert.equal(c.environment, 'web-remote')
  assert.equal((await c.search('z')).items[0].sku, 'R')
  await assert.rejects(c.execute('x'), (e) => e.code === 'NOT_AVAILABLE_OFFLINE')
  const seen = []
  let n = 0
  const w = createLocalClient({ scope: {}, remote: { syncStatus: async () => ({ n: n++ < 2 ? 1 : 2 }) } })
  const stop = w.watch((s) => seen.push(s), { intervalMs: 5 })
  await new Promise((r) => setTimeout(r, 60)); stop()
  assert.deepEqual(seen, [{ n: 1 }, { n: 2 }])
})
