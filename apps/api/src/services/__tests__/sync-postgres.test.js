// Offline sync against a real PostgreSQL (scripts/test-sync-postgres.mjs creates the disposable container).
// Real service + real Prisma client + the real client SyncEngine (fake-indexeddb), wire format through JSON.
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { createSyncService } from '../sync-service.js'
import { createSyncPushService } from '../sync-push-service.js'
import { createSyncRouter } from '../../routes/sync.js'

// fake-indexeddb is a dependency of packages/offline, not of the API: resolve it from there.
await import(pathToFileURL(createRequire(new URL('../../../../../packages/offline/package.json', import.meta.url)).resolve('fake-indexeddb/auto')).href)
// Dexie reads the global indexedDB when it is imported, so the client modules load after the polyfill.
const { RunlyOfflineDatabase } = await import('../../../../../packages/offline/src/db.js')
const { SyncEngine } = await import('../../../../../packages/offline/src/sync-engine.js')

const url = process.env.RUNLY_SYNC_TEST_DATABASE_URL
const marker = process.env.RUNLY_SYNC_TEST_DISPOSABLE
// Not configured (plain `node --test`): do nothing. Only scripts/test-sync-postgres.mjs provides a disposable loopback database.
if (!url || !marker) { console.log('sync-postgres: skipped (run scripts/test-sync-postgres.mjs)'); process.exit(0) }
if (!/^runly-sync-test-[a-f0-9-]+$/.test(marker) || new URL(url).hostname !== '127.0.0.1') throw new Error('Refusing a database that is not the disposable loopback container')
if (execFileSync('docker', ['inspect', '--format', '{{index .Config.Labels "runly.test"}}', marker], { encoding: 'utf8' }).trim() !== 'sync') throw new Error('Not the labelled disposable container')

let db, svc, seq = 0
const T = Date.parse('2026-03-01T12:00:00.000Z')
const iso = (ms) => new Date(T + ms).toISOString()
const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text id`)[0].id

before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }); svc = createSyncService({ prisma: db }) })
after(async () => { await db?.$disconnect() })

async function tenant() {
  const n = ++seq
  const company = await db.company.create({ data: { id: await uuid(), name: `Sync ${n}`, slug: `sync-${n}` } })
  const authUserId = await uuid()
  await db.userProfile.create({ data: { id: await uuid(), authUserId, email: `sync-${n}@example.test`, displayName: 'Sync tester' } })
  return { companyId: company.id, authUserId }
}
// Bulk insert with explicit updated_at so ties and order are controlled; stamp(i) returns milliseconds from T.
async function seedDepartments(companyId, count, stamp, prefix = 'd') {
  await db.$executeRawUnsafe(
    `INSERT INTO hr_department (id, company_id, name, enabled, created_at, updated_at)
     SELECT uuidv7(), $1::uuid, $2 || g, true, now(), ($3::timestamp + ((${stamp}) * interval '1 millisecond'))
     FROM generate_series(1, $4) g`, companyId, prefix, '2026-03-01 12:00:00', count)
}
async function seedJobTitles(companyId, count, stamp) {
  await db.$executeRawUnsafe(
    `INSERT INTO hr_job_title (id, company_id, name, enabled, created_at, updated_at)
     SELECT uuidv7(), $1::uuid, 'j' || g, true, now(), ($2::timestamp + ((${stamp}) * interval '1 millisecond'))
     FROM generate_series(1, $3) g`, companyId, '2026-03-01 12:00:00', count)
}

let dbCounter = 0
async function engineFor(t, { fetchImpl, name } = {}) {
  const local = new RunlyOfflineDatabase(name ?? `sync-pg-${++dbCounter}`)
  await local.open()
  const engine = new SyncEngine({
    companyId: t.companyId, db: local, apiBaseUrl: 'http://api.test', getToken: async () => 'tok',
    fetchImpl: fetchImpl ?? (async (u) => {
      const q = new URL(u).searchParams
      const body = await svc.pull({ authUserId: t.authUserId, companyId: t.companyId, modules: q.get('modules').split(','), cursor: q.get('cursor') })
      return { ok: true, json: async () => JSON.parse(JSON.stringify(body)) } // the wire turns Dates into strings
    }),
  })
  return { engine, local }
}
const count = (local, entityType) => local.offline_records.where('entityType').equals(entityType).count()

test('every synced table keeps millisecond timestamps, so JS Dates round-trip exactly (cursor equality is sound)', async () => {
  const rows = await db.$queryRaw`SELECT table_name, data_type, datetime_precision FROM information_schema.columns WHERE column_name='updated_at' AND table_name IN ('contact','hr_employee','hr_department','hr_job_title','fleet_vehicle','fleet_driver','calendar_calendar','calendar_event','catalog_product','catalog_category','ledger_account','ledger_transaction','ledger_category','ledger_transaction_type')`
  assert.ok(rows.length >= 12, `found ${rows.length} tables`)
  for (const r of rows) assert.equal(Number(r.datetime_precision), 3, `${r.table_name}.updated_at is ${r.data_type}(${r.datetime_precision})`)
})

test('610 rows of one entity plus newer rows of another are all delivered (real ordering)', async () => {
  const t = await tenant()
  await seedDepartments(t.companyId, 610, `g`)
  await seedJobTitles(t.companyId, 10, `100000 + g`)
  const { engine, local } = await engineFor(t)
  const result = await engine.pull({ modules: ['runly.hr'] })
  assert.equal(result.complete, true)
  assert.equal(await count(local, 'department'), 610)
  assert.equal(await count(local, 'job_title'), 10)
})

test('1200 rows with exactly the same updatedAt page through the composite cursor without loss or repetition', async () => {
  const t = await tenant()
  await seedDepartments(t.companyId, 1200, `0`)
  const pages = []
  const { engine, local } = await engineFor(t, {
    fetchImpl: async (u) => {
      const q = new URL(u).searchParams
      const body = JSON.parse(JSON.stringify(await svc.pull({ authUserId: t.authUserId, companyId: t.companyId, modules: ['runly.hr'], cursor: q.get('cursor') })))
      pages.push({ cursor: q.get('cursor'), n: body.records.length, hasMore: body.hasMore })
      return { ok: true, json: async () => body }
    },
  })
  const result = await engine.pull({ modules: ['runly.hr'] })
  assert.equal(result.complete, true)
  assert.equal(await count(local, 'department'), 1200)
  assert.equal(pages.length, 3, JSON.stringify(pages))
  assert.match(pages[1].cursor, /^[^~]+~runly\.hr\/department~[0-9a-f-]{36}$/) // composite cursor in use
})

test('two entities truncated at once, interleaved timestamps', async () => {
  const t = await tenant()
  await seedDepartments(t.companyId, 700, `g * 2`)
  await seedJobTitles(t.companyId, 650, `g * 3`)
  const { engine, local } = await engineFor(t)
  assert.equal((await engine.pull({ modules: ['runly.hr'] })).complete, true)
  assert.equal(await count(local, 'department'), 700)
  assert.equal(await count(local, 'job_title'), 650)
})

test('more rows than the page cap: the pull reports incomplete, persists the cursor and a new engine finishes', async () => {
  const t = await tenant()
  await seedDepartments(t.companyId, 10_700, `g`)
  const name = `sync-pg-resume-${++dbCounter}`
  const first = await engineFor(t, { name })
  const r1 = await first.engine.pull({ modules: ['runly.hr'] })
  assert.equal(r1.complete, false)
  assert.equal(r1.pulled, 10_000)
  const states = await first.local.sync_state.toArray()
  assert.ok(states.every((s) => s.serverCursor), 'cursor persisted')
  first.local.close()
  const second = await engineFor(t, { name }) // same IndexedDB: resumes from the persisted cursor
  const r2 = await second.engine.pull({ modules: ['runly.hr'] })
  assert.equal(r2.complete, true)
  assert.equal(await count(second.local, 'department'), 10_700)
})

test('an interrupted pull resumes from the last completed page', async () => {
  const t = await tenant()
  await seedDepartments(t.companyId, 1300, `g`)
  const name = `sync-pg-interrupt-${++dbCounter}`
  let calls = 0
  const flaky = await engineFor(t, {
    name,
    fetchImpl: async (u) => {
      if (++calls === 2) throw new Error('network dropped')
      const q = new URL(u).searchParams
      const body = await svc.pull({ authUserId: t.authUserId, companyId: t.companyId, modules: ['runly.hr'], cursor: q.get('cursor') })
      return { ok: true, json: async () => JSON.parse(JSON.stringify(body)) }
    },
  })
  await assert.rejects(flaky.engine.pull({ modules: ['runly.hr'] }), /network dropped/)
  assert.equal(await count(flaky.local, 'department'), 500) // page 1 committed atomically
  flaky.local.close()
  const resumed = await engineFor(t, { name })
  assert.equal((await resumed.engine.pull({ modules: ['runly.hr'] })).complete, true)
  assert.equal(await count(resumed.local, 'department'), 1300)
})

test('incremental pulls bring only changes; a local pending change is not overwritten; plain ISO cursors still work', async () => {
  const t = await tenant()
  await seedDepartments(t.companyId, 5, `g`)
  const { engine, local } = await engineFor(t)
  await engine.pull({ modules: ['runly.hr'] })
  const [target] = await db.$queryRaw`SELECT id::text FROM hr_department WHERE company_id=${t.companyId}::uuid ORDER BY name LIMIT 1`
  await local.offline_records.update(['runly.hr', 'department', target.id], { dirty: true, data: { id: target.id, name: 'Local edit', companyId: t.companyId } })
  await db.$executeRaw`UPDATE hr_department SET name = 'Server edit', updated_at = ${new Date(T + 50_000)} WHERE id = ${target.id}::uuid`
  await seedDepartments(t.companyId, 1, `60000`, 'new')
  const result = await engine.pull({ modules: ['runly.hr'] })
  assert.equal(result.complete, true)
  assert.ok(result.pulled <= 4, `incremental pull returned ${result.pulled} rows`)
  assert.equal((await local.offline_records.get(['runly.hr', 'department', target.id])).data.name, 'Local edit') // pending change kept
  assert.equal(await count(local, 'department'), 6)
  // Older clients send a plain ISO cursor and ignore hasMore: still correct (rows strictly after the cursor).
  const old = await svc.pull({ authUserId: t.authUserId, companyId: t.companyId, modules: ['runly.hr'], cursor: iso(55_000) })
  assert.equal(old.records.length, 1)
})

test('another company never appears, and an unauthorised request is stopped before the service', async () => {
  const a = await tenant(), b = await tenant()
  await seedDepartments(a.companyId, 3, `g`, 'a')
  await seedDepartments(b.companyId, 4, `g`, 'b')
  const { engine, local } = await engineFor(a)
  await engine.pull({ modules: ['runly.hr'] })
  assert.equal(await count(local, 'department'), 3)
  assert.ok((await local.offline_records.toArray()).every((r) => r.data.companyId === a.companyId))
  // Route level: a revoked or foreign membership makes resolveTenantContext reject and no rows are read.
  let reads = 0
  const guarded = { ...db, hrDepartment: { findMany: async () => { reads++; return [] } } }
  const router = createSyncRouter({
    prisma: guarded,
    getUserContext: async () => ({ profile: { id: 'p' } }),
    resolveTenantContext: async (c) => ({ ok: false, response: c.json({ error: 'Sin acceso a la empresa.' }, 403) }),
  })
  const res = await router.request('/sync/pull?modules=runly.hr', { headers: { Authorization: 'Bearer x' } })
  assert.equal(res.status, 403)
  assert.equal(reads, 0)
})

test('calendar tombstones: a disabled calendar is sent as deleted after the first pull', async () => {
  const t = await tenant()
  const [profile] = await db.$queryRaw`SELECT id::text FROM user_profile WHERE auth_user_id=${t.authUserId}::uuid`
  const calendarId = await uuid()
  await db.$executeRaw`INSERT INTO calendar_calendar (id, company_id, owner_id, name, enabled, updated_at) VALUES (${calendarId}::uuid, ${t.companyId}::uuid, ${profile.id}::uuid, 'Mine', true, ${new Date(T)})`
  const { engine, local } = await engineFor(t)
  await engine.pull({ modules: ['runly.calendar'] })
  assert.equal(await count(local, 'calendar'), 1)
  await db.$executeRaw`UPDATE calendar_calendar SET enabled = false, updated_at = ${new Date(T + 1000)} WHERE id = ${calendarId}::uuid`
  await engine.pull({ modules: ['runly.calendar'] })
  assert.equal(await count(local, 'calendar'), 0)
})

// F01-A: a resend of the same idempotency key (two tabs, lost response, restart) is applied once,
// and a failure after the change rolls back both the change and its key.
const departments = (companyId, name) => db.$queryRaw`SELECT id::text FROM hr_department WHERE company_id=${companyId}::uuid AND name=${name}`
const createDept = (key, name) => ({ idempotencyKey: key, moduleKey: 'runly.hr', entityType: 'department', operation: 'CREATE', recordId: null, payload: { name } })

test('concurrent pushes of the same key create one row and both answer OK', async () => {
  const t = await tenant()
  const peer = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
  try {
    const key = await uuid()
    const [a, b] = await Promise.all([
      createSyncPushService({ prisma: db }).push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [createDept(key, 'Twice')] }),
      createSyncPushService({ prisma: peer }).push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [createDept(key, 'Twice')] }),
    ])
    assert.equal(a.results[0].status, 'OK')
    assert.equal(b.results[0].status, 'OK')
    assert.equal(a.results[0].record.id, b.results[0].record.id)
    assert.equal((await departments(t.companyId, 'Twice')).length, 1)
  } finally { await peer.$disconnect() }
})

test('a failure after applying rolls the change back with its key, so the same key applies once later', async () => {
  const t = await tenant()
  const key = await uuid()
  const failing = { 'runly.hr': { strategy: 'last-write-wins', handlers: { department: {
    findById: async () => null,
    create: async ({ prisma, companyId, payload }) => { await prisma.hrDepartment.create({ data: { ...payload, companyId } }); throw new Error('crash after write') },
  } } } }
  const first = await createSyncPushService({ prisma: db, registry: failing }).push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [createDept(key, 'Rolled')] })
  assert.equal(first.results[0].status, 'ERROR')
  assert.equal((await departments(t.companyId, 'Rolled')).length, 0)
  assert.equal(await db.syncMutationLog.count({ where: { idempotencyKey: key } }), 0)
  const again = await createSyncPushService({ prisma: db }).push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [createDept(key, 'Rolled')] })
  assert.equal(again.results[0].status, 'OK')
  assert.equal((await departments(t.companyId, 'Rolled')).length, 1)
})

test('client end to end: a lost response and an engine restart resend the same key once', async () => {
  const t = await tenant()
  const push = createSyncPushService({ prisma: db })
  const server = async (o) => JSON.parse(JSON.stringify(await push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: JSON.parse(o.body).mutations })))
  const local = new RunlyOfflineDatabase(`sync-pg-lost-${++dbCounter}`)
  await local.open()
  const { MutationQueue } = await import('../../../../../packages/offline/src/mutation-queue.js')
  await new MutationQueue({ db: local }).enqueue({ id: 'm-lost', idempotencyKey: await uuid(), moduleKey: 'runly.hr', entityType: 'department', operation: 'CREATE', payload: { name: 'Lost answer' }, companyId: t.companyId, userId: 'u' })
  const engine = (fetchImpl) => new SyncEngine({ companyId: t.companyId, db: local, apiBaseUrl: 'http://api.test', getToken: async () => 'tok', fetchImpl })
  await assert.rejects(() => engine(async (_u, o) => { await server(o); throw new TypeError('connection reset') }).push())
  assert.equal((await local.mutation_queue.get('m-lost')).status, 'PENDING')
  const result = await engine(async (_u, o) => ({ ok: true, json: async () => server(o) })).push()
  assert.deepEqual(result, { pushed: 1, failed: 0 })
  assert.equal((await departments(t.companyId, 'Lost answer')).length, 1)
  local.close()
})

// F01-B: offline contact writes go through the contacts service and an UPDATE carries the version it
// started from; the server applies, merges or reports the conflict, never overwriting silently.
const wire = (v) => JSON.parse(JSON.stringify(v))
const contactOp = (key, operation, recordId, payload, extra = {}) => ({ idempotencyKey: key, moduleKey: 'runly.contacts', entityType: 'contact', operation, recordId, payload, ...extra })
async function newContact(t, push, payload = { name: 'Base', type: 'person', email: 'base@example.test', website: 'https://base.example' }) {
  const r = wire(await push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [contactOp(await uuid(), 'CREATE', null, payload)] }))
  assert.equal(r.results[0].status, 'OK', JSON.stringify(r.results[0]))
  return r.results[0].record
}
const editFrom = async (record, payload) => contactOp(await uuid(), 'UPDATE', record.id, payload, {
  clientUpdatedAt: record.updatedAt, base: Object.fromEntries([...Object.keys(payload), 'enabled'].map((k) => [k, record[k] ?? null])),
})

test('F01-B: an offline contact create runs through the contacts service and a resend of its key creates nothing more', async () => {
  const t = await tenant()
  const push = createSyncPushService({ prisma: db })
  const key = await uuid()
  const op = contactOp(key, 'CREATE', null, { name: 'Cliente Offline', type: 'company', email: 'ventas@example.test' })
  const first = wire(await push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [op] }))
  assert.equal(first.results[0].status, 'OK')
  assert.ok(Array.isArray(first.results[0].record.channels), 'the answer is the full offline record shape')
  const again = wire(await push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [op] }))
  assert.equal(again.results[0].replayed, true)
  assert.equal(await db.contact.count({ where: { companyId: t.companyId, name: 'Cliente Offline' } }), 1)
})

test('F01-B scenario 12: two people edit one contact offline at the same time, different fields merge and the same field conflicts', async () => {
  const t = await tenant()
  const push = createSyncPushService({ prisma: db })
  const peer = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
  try {
    const base = await newContact(t, push)
    const [a, b] = await Promise.all([
      push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [await editFrom(base, { email: 'a@example.test' })] }),
      createSyncPushService({ prisma: peer }).push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [await editFrom(base, { website: 'https://b.example' })] }),
    ])
    assert.deepEqual([a.results[0].status, b.results[0].status], ['OK', 'OK'])
    assert.equal([a.results[0], b.results[0]].filter((r) => r.merged).length, 1, 'the second one was checked against the first, then merged')
    const row = await db.contact.findUnique({ where: { id: base.id } })
    assert.deepEqual([row.email, row.website], ['a@example.test', 'https://b.example'])

    const [c, d] = await Promise.all([
      push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [await editFrom(base, { name: 'Nombre C' })] }),
      createSyncPushService({ prisma: peer }).push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [await editFrom(base, { name: 'Nombre D' })] }),
    ])
    const statuses = [c.results[0].status, d.results[0].status].sort()
    assert.deepEqual(statuses, ['CONFLICT', 'OK'], 'never two silent writes of the same field')
    const lost = [c.results[0], d.results[0]].find((r) => r.status === 'CONFLICT')
    assert.deepEqual([lost.conflict.reason, lost.conflict.fields], ['CHANGED', ['name']])
  } finally { await peer.$disconnect() }
})

test('F01-B scenarios 13-14: an edit of a contact deactivated meanwhile, or changed meanwhile, is a conflict and changes nothing', async () => {
  const t = await tenant()
  const push = createSyncPushService({ prisma: db })
  const base = await newContact(t, push)
  await db.contact.update({ where: { id: base.id }, data: { email: 'server@example.test' } })
  const changed = wire(await push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [await editFrom(base, { email: 'mine@example.test' })] }))
  assert.equal(changed.results[0].status, 'CONFLICT')
  assert.equal(changed.results[0].record.email, 'server@example.test', 'the answer carries the current server values')
  assert.equal(await db.syncMutationLog.count({ where: { idempotencyKey: changed.results[0].idempotencyKey } }), 0, 'a conflict is not consumed: the same key can be resent after resolving')

  const fresh = await newContact(t, push)
  await db.contact.update({ where: { id: fresh.id }, data: { enabled: false } })
  const deleted = wire(await push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [await editFrom(fresh, { email: 'mine@example.test' })] }))
  assert.deepEqual([deleted.results[0].status, deleted.results[0].conflict.reason], ['CONFLICT', 'DELETED'])
  assert.equal((await db.contact.findUnique({ where: { id: fresh.id } })).email, 'base@example.test')
})

test('F01-B: a change the server already has (sent online, answer lost) is confirmed without writing again', async () => {
  const t = await tenant()
  const push = createSyncPushService({ prisma: db })
  const base = await newContact(t, push)
  await db.contact.update({ where: { id: base.id }, data: { email: 'same@example.test' } })
  const before = (await db.contact.findUnique({ where: { id: base.id } })).updatedAt
  const r = wire(await push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: [await editFrom(base, { email: 'same@example.test' })] }))
  assert.deepEqual([r.results[0].status, r.results[0].replayed], ['OK', true])
  assert.equal((await db.contact.findUnique({ where: { id: base.id } })).updatedAt.getTime(), before.getTime())
})

test('F01-B scenario 15 end to end: the client stores the conflict, a person applies the change on the new version, the same operation succeeds', async () => {
  const t = await tenant()
  const push = createSyncPushService({ prisma: db })
  const base = await newContact(t, push)
  const local = new RunlyOfflineDatabase(`sync-pg-conflict-${++dbCounter}`)
  await local.open()
  const { createOfflineTransport } = await import('../../../../../packages/offline/src/offline-transport.js')
  const session = { companyId: t.companyId, userProfile: { id: 'u', permissions: ['contacts.contacts.update'] } }
  await local.offline_records.put({ moduleKey: 'runly.contacts', entityType: 'contact', id: base.id, companyId: t.companyId, data: base, dirty: false })
  const transport = createOfflineTransport({ db: local, getSession: async () => session })
  await transport.queue(`/contacts/${base.id}`, { method: 'PUT', body: JSON.stringify({ name: 'Mi nombre' }) })
  await db.contact.update({ where: { id: base.id }, data: { name: 'Nombre del servidor' } })
  const engine = new SyncEngine({ companyId: t.companyId, db: local, apiBaseUrl: 'http://api.test', getToken: async () => 'tok',
    fetchImpl: async (_u, o) => ({ ok: true, json: async () => wire(await push.push({ authUserId: t.authUserId, companyId: t.companyId, mutations: JSON.parse(o.body).mutations })) }) })
  await engine.push()
  const [item] = await local.mutation_queue.toArray()
  assert.equal(item.status, 'CONFLICT')
  const conflict = await local.conflicts.get(item.id)
  assert.deepEqual([conflict.baseData.name, conflict.localData.name, conflict.serverData.name], ['Base', 'Mi nombre', 'Nombre del servidor'])
  await transport.mutationQueue.rebase(item.id, { serverData: conflict.serverData, actorId: 'u' })
  await engine.push()
  assert.equal((await local.mutation_queue.get(item.id)).status, 'DONE')
  assert.equal((await db.contact.findUnique({ where: { id: base.id } })).name, 'Mi nombre')
  assert.equal(await db.syncMutationLog.count({ where: { idempotencyKey: item.idempotencyKey } }), 1)
  local.close()
})
