// F01-B, D3: what a device may show from its own copy while the instance is unreachable.
import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { RunlyOfflineDatabase } from '../db.js'
import { createLocalReader } from '../local-reader.js'
import { createInstanceFetch } from '../instance-fetch.js'

const CO = '01900000-0000-7000-8000-0000000000c1'
const id = (n) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`
const session = (permissions = ['contacts.contacts.read', 'hr.employee.read', 'hr.department.read']) =>
  ({ companyId: CO, userProfile: { id: 'u1', permissions } })
let n = 0

async function seedContacts(db, rows) {
  await db.offline_records.bulkPut(rows.map((data) => ({ moduleKey: 'runly.contacts', entityType: 'contact', id: data.id, data: { companyId: CO, enabled: true, ...data }, companyId: CO, dirty: false })))
}

describe('local reader', () => {
  let db, coverage, current, served
  const reader = () => createLocalReader({ db, getSession: async () => current, getCoverage: async () => coverage, onServe: (i) => served.push(i) })
  const get = async (path, headers = {}) => {
    const r = reader()
    const res = await r.respond(r.match(path), { companyHeader: headers.company ?? null })
    return { status: res.status, body: await res.json(), headers: res.headers }
  }
  beforeEach(async () => {
    db = new RunlyOfflineDatabase(`local-reader-${++n}`)
    await db.open()
    coverage = { syncedAt: new Date().toISOString(), complete: true }
    current = session()
    served = []
    await seedContacts(db, [
      { id: id(1), name: 'Óscar Ávila', type: 'person', email: 'oscar@ejemplo.mx', tags: ['vip'], createdAt: '2026-01-01T00:00:00Z', channels: [{ kind: 'phone', value: '5550001' }], persons: [] },
      { id: id(2), name: 'Comercial Norte', type: 'company', taxId: 'CNO010101AAA', createdAt: '2026-02-01T00:00:00Z', persons: [{ name: 'Lucía Pérez' }] },
      { id: id(3), name: 'Proveedor Viejo', type: 'company', enabled: false, createdAt: '2026-03-01T00:00:00Z' },
    ])
  })
  afterEach(async () => { await db.delete().catch(() => {}) })

  it('scenario 8: lists previously downloaded records with the online envelope and offline headers', async () => {
    const { status, body, headers } = await get('/contacts?page=1&pageSize=20')
    assert.equal(status, 200)
    assert.deepEqual(body.data.map((r) => r.name), ['Comercial Norte', 'Óscar Ávila'], 'active only, newest first')
    assert.deepEqual(body.pagination, { page: 1, pageSize: 20, total: 2 })
    assert.equal(headers.get('X-Runly-Offline'), 'local')
    assert.equal(headers.get('X-Runly-Offline-Complete'), 'true')
    assert.equal(served[0].moduleKey, 'runly.contacts')
  })

  it('scenario 9: search is accent-insensitive across fields, channels and people; filters and sort apply', async () => {
    assert.deepEqual((await get('/contacts?search=oscar')).body.data.map((r) => r.id), [id(1)])
    assert.deepEqual((await get('/contacts?search=5550001')).body.data.map((r) => r.id), [id(1)])
    assert.deepEqual((await get('/contacts?search=lucia')).body.data.map((r) => r.id), [id(2)])
    assert.deepEqual((await get('/contacts?type=company')).body.data.map((r) => r.id), [id(2)])
    assert.deepEqual((await get('/contacts?enabled=false')).body.data.map((r) => r.id), [id(3)])
    assert.deepEqual((await get('/contacts?tag=vip')).body.data.map((r) => r.id), [id(1)])
    assert.deepEqual((await get('/contacts?sortBy=name&sortDir=asc')).body.data.map((r) => r.name), ['Comercial Norte', 'Óscar Ávila'])
    assert.deepEqual((await get('/contacts/summary')).body.data, { total: 2, inactive: 1, byType: { person: 1, company: 1 } })
  })

  it('detail and profile come from the same record; a missing one is 404 only when the copy is complete', async () => {
    assert.equal((await get(`/contacts/${id(2)}/profile`)).body.data.taxId, 'CNO010101AAA')
    assert.equal((await get(`/contacts/${id(9)}`)).status, 404)
    coverage = { ...coverage, complete: false }
    assert.equal((await get(`/contacts/${id(9)}`)).body.code, 'OFFLINE_INCOMPLETE')
  })

  it('scenario 10: an incomplete copy shows what it has but never claims there are no records', async () => {
    coverage = { syncedAt: coverage.syncedAt, complete: false }
    const partial = await get('/contacts')
    assert.equal(partial.status, 200)
    assert.equal(partial.headers.get('X-Runly-Offline-Complete'), 'false')
    const empty = await get('/contacts?search=nadie')
    assert.equal(empty.status, 503)
    assert.equal(empty.body.code, 'OFFLINE_INCOMPLETE')
  })

  it('never downloaded or too old: an explicit unavailable answer, not an empty list', async () => {
    coverage = null
    assert.equal((await get('/contacts')).body.code, 'OFFLINE_NOT_DOWNLOADED')
    coverage = { syncedAt: new Date(Date.now() - 8 * 86_400_000).toISOString(), complete: true }
    assert.equal((await get('/contacts')).body.code, 'OFFLINE_EXPIRED')
  })

  it('permission and company are enforced on every local answer', async () => {
    current = session([])
    assert.equal((await get('/contacts')).status, 403)
    current = session()
    assert.equal((await get('/contacts', { company: 'otra-empresa' })).status, 409)
    current = null
    assert.equal((await get('/contacts')).status, 503)
  })

  it('HR answers with the directory only: sensitive fields are absent, relations are derived locally', async () => {
    await db.offline_records.bulkPut([
      { moduleKey: 'runly.hr', entityType: 'department', id: id(20), data: { id: id(20), name: 'Ventas', enabled: true, companyId: CO }, companyId: CO },
      { moduleKey: 'runly.hr', entityType: 'employee', id: id(21), data: { id: id(21), firstName: 'Ana', lastName: 'Ruiz', status: 'active', enabled: true, departmentId: id(20), updatedAt: '2026-05-01T00:00:00Z', companyId: CO }, companyId: CO },
      { moduleKey: 'runly.hr', entityType: 'employee', id: id(22), data: { id: id(22), firstName: 'Beto', lastName: 'Sol', status: 'active', enabled: true, supervisorEmployeeId: id(21), updatedAt: '2026-05-02T00:00:00Z', companyId: CO }, companyId: CO },
    ])
    const list = await get('/hr/employees?page=1&pageSize=20&sortBy=full_name')
    assert.deepEqual(list.body.data.map((r) => r.full_name), ['Ana Ruiz', 'Beto Sol'])
    assert.equal(list.body.data[0].personal_email, null)
    const detail = await get(`/hr/employees/${id(21)}`)
    assert.equal(detail.body.data.departmentRef.name, 'Ventas')
    assert.deepEqual(detail.body.data.reportees.map((r) => r.id), [id(22)])
    assert.deepEqual((await get('/hr/departments?q=vent')).body.data.map((d) => d.name), ['Ventas'])
    assert.equal((await get('/hr/job-titles')).status, 403, 'job titles need their own permission')
  })

  it('only declared reads are served locally', async () => {
    const r = reader()
    assert.equal(r.match('/contacts/picker'), null)
    assert.equal(r.match('/contacts/duplicates?email=a'), null)
    assert.equal(r.match('/catalog/products'), null)
    assert.equal(r.match('/contacts', 'PUT'), null)
  })

  it('a long-lived reader caches the copy but sees every later write, delete and other company', async () => {
    const r = reader()
    const ask = async (path) => (await (await r.respond(r.match(path))).json())
    assert.equal((await ask('/contacts')).pagination.total, 2)
    await seedContacts(db, [{ id: id(9), name: 'Nuevo', type: 'person', createdAt: '2026-04-01T00:00:00Z' }])
    assert.equal((await ask('/contacts')).data[0].name, 'Nuevo')
    await db.offline_records.update(['runly.contacts', 'contact', id(9)], { data: { id: id(9), companyId: CO, enabled: true, name: 'Editado', type: 'person', createdAt: '2026-04-01T00:00:00Z' } })
    assert.equal((await ask('/contacts')).data[0].name, 'Editado')
    await db.offline_records.delete(['runly.contacts', 'contact', id(9)])
    assert.equal((await ask('/contacts')).pagination.total, 2)
    assert.equal((await ask(`/contacts/${id(2)}`)).data.name, 'Comercial Norte', 'detail reads the single record')
    current = { ...session(), companyId: '01900000-0000-7000-8000-0000000000c2' }
    assert.equal((await ask('/contacts')).pagination.total, 0, 'another company never sees the cached copy')
  })
})

describe('instance fetch', () => {
  const api = 'http://lan-server:4010'
  function runtime({ online = true } = {}) {
    const calls = { failure: 0, success: 0 }
    const reader = { match: (path, method) => (method === 'GET' && path.startsWith('/contacts') ? { path } : null), respond: async (m) => new Response(JSON.stringify({ local: m.path }), { status: 200 }) }
    return { calls, rt: { apiBaseUrl: api, reader, connectivity: { isOnline: () => online, reportFailure: () => calls.failure++, reportSuccess: () => calls.success++ } } }
  }

  it('scenario 1: instance unreachable -> declared reads are answered locally without touching the network', async () => {
    let network = 0
    const f = createInstanceFetch({ baseFetch: async () => { network++; return new Response('{}') } })
    const { rt } = runtime({ online: false })
    f.attach(rt)
    assert.deepEqual(await (await f(`${api}/contacts?page=1`)).json(), { local: '/contacts?page=1' })
    assert.equal(network, 0)
    await f(`${api}/files/x`)
    assert.equal(network, 1, 'undeclared reads still try the network')
  })

  it('a request that fails or hits a gateway error falls back locally and asks for a probe; answers mark it reachable', async () => {
    let mode = 'throw'
    const f = createInstanceFetch({ baseFetch: async () => { if (mode === 'throw') throw new TypeError('Failed to fetch'); return new Response('{}', { status: mode }) } })
    const { rt, calls } = runtime()
    f.attach(rt)
    assert.ok((await (await f(`${api}/contacts`)).json()).local)
    mode = 502
    assert.ok((await (await f(`${api}/contacts`)).json()).local)
    assert.equal(calls.failure, 2)
    mode = 403
    assert.equal((await f(`${api}/contacts`)).status, 403, 'a permission error is the answer, never replaced by local data')
    assert.equal(calls.success, 1)
    await assert.rejects(f(`${api}/chat/x`, { method: 'POST' }).then(() => { mode = 'throw'; return f(`${api}/chat/x`, { method: 'POST' }) }))
  })

  it('other origins and caller aborts pass through; detaching stops all local answers', async () => {
    const f = createInstanceFetch({ baseFetch: async () => { throw new TypeError('down') } })
    const { rt, calls } = runtime({ online: false })
    f.attach(rt)
    await assert.rejects(f('https://cdn.example/x.js'))
    const controller = new AbortController()
    controller.abort()
    f.detach(rt)
    await assert.rejects(f(`${api}/contacts`, { signal: controller.signal }))
    assert.equal(calls.failure, 0)
  })
})
