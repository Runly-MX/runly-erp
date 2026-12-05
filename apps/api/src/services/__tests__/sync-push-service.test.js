import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createSyncPushService, SyncPushServiceError } from '../sync-push-service.js'

const COMPANY_ID = '01900000-0000-7000-8000-000000000001'
const USER_ID = '01900000-0000-7000-8000-000000000002'
const IK = '01900000-0000-7000-8000-000000000099'
const RECORD_ID = '01900000-0000-7000-8000-000000000010'
const now = new Date()

function makePrisma(overrides = {}) {
  const prisma = {
    $queryRaw: async () => [{ locked: '' }],
    $transaction: async (fn) => fn(prisma),
    userProfile: {
      findUnique: async () => ({ id: USER_ID }),
      ...(overrides.userProfile ?? {}),
    },
    membership: {
      findFirst: async () => ({ companyId: COMPANY_ID }),
      ...(overrides.membership ?? {}),
    },
    syncMutationLog: {
      findUnique: async () => null,
      create: async (args) => ({ id: 'log-1', ...args.data }),
      ...(overrides.syncMutationLog ?? {}),
    },
    contact: {
      findUnique: async ({ where }) => ({
        id: where.id,
        companyId: COMPANY_ID,
        name: 'Ana',
        type: 'person',
        updatedAt: now,
        createdAt: now,
      }),
      create: async ({ data }) => ({ id: data.id ?? 'new-c1', updatedAt: now, ...data }),
      update: async ({ where, data }) => ({ id: where.id, companyId: COMPANY_ID, updatedAt: now, ...data }),
      ...(overrides.contact ?? {}),
    },
    hrEmployee: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id: 'e1', updatedAt: now, ...data }),
      update: async ({ where, data }) => ({ id: where.id, updatedAt: now, ...data }),
      ...(overrides.hrEmployee ?? {}),
    },
    hrDepartment: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id: 'd1', updatedAt: now, ...data }),
      update: async ({ where, data }) => ({ id: where.id, updatedAt: now, ...data }),
      ...(overrides.hrDepartment ?? {}),
    },
    hrJobTitle: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id: 'jt1', updatedAt: now, ...data }),
      update: async ({ where, data }) => ({ id: where.id, updatedAt: now, ...data }),
      ...(overrides.hrJobTitle ?? {}),
    },
    fleetVehicle: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id: 'v1', updatedAt: now, ...data }),
      update: async ({ where, data }) => ({ id: where.id, updatedAt: now, ...data }),
      ...(overrides.fleetVehicle ?? {}),
    },
    fleetDriver: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id: 'dr1', updatedAt: now, ...data }),
      update: async ({ where, data }) => ({ id: where.id, updatedAt: now, ...data }),
      ...(overrides.fleetDriver ?? {}),
    },
    catalogProduct: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id: 'p1', updatedAt: now, ...data }),
      update: async ({ where, data }) => ({ id: where.id, companyId: COMPANY_ID, updatedAt: now, ...data }),
      ...(overrides.catalogProduct ?? {}),
    },
    catalogCategory: {
      findUnique: async () => null,
      create: async ({ data }) => ({ id: 'cat1', updatedAt: now, ...data }),
      update: async ({ where, data }) => ({ id: where.id, companyId: COMPANY_ID, updatedAt: now, ...data }),
      ...(overrides.catalogCategory ?? {}),
    },
  }
  return prisma
}

describe('sync-push-service', () => {
  it('returns empty results when mutations array is empty', async () => {
    const svc = createSyncPushService({ prisma: makePrisma() })
    const result = await svc.push({ authUserId: USER_ID, mutations: [] })
    assert.deepEqual(result, { results: [] })
  })

  it('throws profile_not_found when user has no profile', async () => {
    const prisma = makePrisma({ userProfile: { findUnique: async () => null } })
    const svc = createSyncPushService({ prisma })
    await assert.rejects(
      () => svc.push({ authUserId: USER_ID, mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.contacts', entityType: 'contact', operation: 'CREATE', recordId: null, payload: { name: 'X', type: 'person' } }] }),
      (err) => err instanceof SyncPushServiceError && err.code === 'profile_not_found',
    )
  })

  it('throws no_active_company when user has no membership', async () => {
    const prisma = makePrisma({ membership: { findFirst: async () => null } })
    const svc = createSyncPushService({ prisma })
    await assert.rejects(
      () => svc.push({ authUserId: USER_ID, mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.contacts', entityType: 'contact', operation: 'CREATE', recordId: null, payload: {} }] }),
      (err) => err instanceof SyncPushServiceError && err.code === 'no_active_company',
    )
  })

  it('returns OK without re-applying when idempotencyKey already in SyncMutationLog', async () => {
    const prisma = makePrisma({
      syncMutationLog: { findUnique: async () => ({ id: 'log-1', idempotencyKey: IK, recordId: RECORD_ID, companyId: COMPANY_ID, moduleKey: 'atlas.contacts', entityType: 'contact', operation: 'UPDATE' }) },
      contact: { findUnique: async ({ where }) => ({ id: where.id, companyId: COMPANY_ID, name: 'Ana', updatedAt: now }) },
    })
    const svc = createSyncPushService({ prisma })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.contacts', entityType: 'contact', operation: 'UPDATE', recordId: RECORD_ID, payload: { name: 'Ana' } }],
    })
    assert.equal(result.results.length, 1)
    assert.equal(result.results[0].status, 'OK')
  })

  // Contacts are applied through the contacts service; that path is exercised on real PostgreSQL
  // (sync-postgres.test.js). The generic handlers below drain operations queued by older clients.
  it('CREATE through a generic handler returns OK with the created record', async () => {
    let createCalled = false
    const prisma = makePrisma({
      hrDepartment: { findUnique: async () => null, create: async ({ data }) => { createCalled = true; return { id: 'd-new', updatedAt: now, ...data } } },
    })
    const result = await createSyncPushService({ prisma }).push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'runly.hr', entityType: 'department', operation: 'CREATE', recordId: null, payload: { name: 'Ventas' } }],
    })
    assert.equal(result.results[0].status, 'OK')
    assert.ok(result.results[0].record)
    assert.ok(createCalled)
  })

  it('UPDATE with the current base version returns OK with the updated record', async () => {
    let updateCalled = false
    const prisma = makePrisma({
      hrDepartment: {
        findUnique: async ({ where }) => ({ id: where.id, companyId: COMPANY_ID, name: 'Old', updatedAt: now }),
        update: async ({ where, data }) => { updateCalled = true; return { id: where.id, companyId: COMPANY_ID, updatedAt: now, ...data } },
      },
    })
    const result = await createSyncPushService({ prisma }).push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'runly.hr', entityType: 'department', operation: 'UPDATE', recordId: RECORD_ID,
        payload: { name: 'New' }, base: { name: 'Old' }, clientUpdatedAt: now.toISOString() }],
    })
    assert.equal(result.results[0].status, 'OK')
    assert.equal(result.results[0].record.name, 'New')
    assert.ok(updateCalled)
  })

  it('UPDATE on nonexistent record returns NOT_FOUND', async () => {
    const prisma = makePrisma({
      contact: {
        findUnique: async () => null,
        create: async ({ data }) => ({ id: 'x', updatedAt: now, ...data }),
        update: async ({ where, data }) => ({ id: where.id, updatedAt: now, ...data }),
      },
    })
    const svc = createSyncPushService({ prisma })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.contacts', entityType: 'contact', operation: 'UPDATE', recordId: 'nonexistent-id', payload: {} }],
    })
    assert.equal(result.results[0].status, 'NOT_FOUND')
  })

  it('UPDATE on record from different company returns PERMISSION_DENIED', async () => {
    const OTHER_COMPANY = '01900000-0000-7000-8000-000000000999'
    const prisma = makePrisma({
      contact: {
        findUnique: async ({ where }) => ({ id: where.id, companyId: OTHER_COMPANY, name: 'X', updatedAt: now }),
        create: async ({ data }) => ({ id: 'x', updatedAt: now, ...data }),
        update: async ({ where, data }) => ({ id: where.id, updatedAt: now, ...data }),
      },
    })
    const svc = createSyncPushService({ prisma })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.contacts', entityType: 'contact', operation: 'UPDATE', recordId: RECORD_ID, payload: {} }],
    })
    assert.equal(result.results[0].status, 'PERMISSION_DENIED')
  })

  it('unknown moduleKey returns ERROR result', async () => {
    const svc = createSyncPushService({ prisma: makePrisma() })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.unknown_xyz', entityType: 'widget', operation: 'CREATE', recordId: null, payload: {} }],
    })
    assert.equal(result.results[0].status, 'ERROR')
  })

  it('unsupported operation returns ERROR result', async () => {
    const svc = createSyncPushService({ prisma: makePrisma() })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.contacts', entityType: 'contact', operation: 'DELETE', recordId: RECORD_ID, payload: {} }],
    })
    assert.equal(result.results[0].status, 'ERROR')
  })

  it('batch with CREATE + UPDATE returns two results in order', async () => {
    const IK2 = '01900000-0000-7000-8000-000000000098'
    const svc = createSyncPushService({ prisma: makePrisma() })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [
        { idempotencyKey: IK, moduleKey: 'runly.hr', entityType: 'department', operation: 'CREATE', recordId: null, payload: { name: 'New1' } },
        { idempotencyKey: IK2, moduleKey: 'atlas.contacts', entityType: 'contact', operation: 'UPDATE', recordId: RECORD_ID, payload: { name: 'Ana' }, base: { name: 'Ana' }, clientUpdatedAt: '2020-01-01T00:00:00.000Z' },
      ],
    })
    assert.equal(result.results.length, 2)
    assert.equal(result.results[0].status, 'OK')
    assert.equal(result.results[1].status, 'OK')
  })
})

describe('version strategy', () => {
  const CONFLICT_REGISTRY = {
    'atlas.contacts': {
      strategy: 'version',
      handlers: {
        contact: {
          entityType: 'contact',
          async findById({ prisma, id }) { return prisma.contact.findUnique({ where: { id } }) },
          async create({ prisma, companyId, recordId, payload }) {
            const data = { ...payload, companyId }
            if (recordId) data.id = recordId
            return prisma.contact.create({ data })
          },
          async update({ prisma, recordId, payload }) {
            return prisma.contact.update({ where: { id: recordId }, data: payload })
          },
        },
      },
    },
  }

  it('returns CONFLICT when clientUpdatedAt differs from server updatedAt', async () => {
    const serverUpdatedAt = new Date('2026-06-06T10:00:00.000Z')
    let updateCalled = false
    const prisma = makePrisma({
      contact: {
        findUnique: async ({ where }) => ({
          id: where.id, companyId: COMPANY_ID, name: 'Server Name', updatedAt: serverUpdatedAt,
        }),
        update: async () => { updateCalled = true; return {} },
      },
    })

    const svc = createSyncPushService({ prisma, registry: CONFLICT_REGISTRY })
    const result = await svc.push({
      authUserId: 'auth-u1',
      mutations: [{
        idempotencyKey: IK,
        moduleKey: 'atlas.contacts',
        entityType: 'contact',
        operation: 'UPDATE',
        recordId: RECORD_ID,
        payload: { name: 'My Version' },
        base: { name: 'Base Name' },
        clientUpdatedAt: '2026-06-06T09:00:00.000Z', // older than server
      }],
    })

    assert.equal(result.results[0].status, 'CONFLICT')
    assert.ok(result.results[0].record, 'server record must be included')
    assert.equal(result.results[0].record.name, 'Server Name')
    assert.equal(updateCalled, false, 'update must not be called on CONFLICT')
  })

  it('applies UPDATE normally when clientUpdatedAt matches server updatedAt', async () => {
    const serverUpdatedAt = new Date('2026-06-06T10:00:00.000Z')
    let updateCalled = false
    const prisma = makePrisma({
      contact: {
        findUnique: async ({ where }) => ({
          id: where.id, companyId: COMPANY_ID, name: 'Server Name', updatedAt: serverUpdatedAt,
        }),
        update: async ({ where, data }) => {
          updateCalled = true
          return { id: where.id, companyId: COMPANY_ID, updatedAt: serverUpdatedAt, ...data }
        },
      },
    })

    const svc = createSyncPushService({ prisma, registry: CONFLICT_REGISTRY })
    const result = await svc.push({
      authUserId: 'auth-u1',
      mutations: [{
        idempotencyKey: IK,
        moduleKey: 'atlas.contacts',
        entityType: 'contact',
        operation: 'UPDATE',
        recordId: RECORD_ID,
        payload: { name: 'My Version' },
        base: { name: 'Server Name' },
        clientUpdatedAt: serverUpdatedAt.toISOString(), // exact match
      }],
    })

    assert.equal(result.results[0].status, 'OK')
    assert.equal(updateCalled, true)
  })
})

describe('atlas.catalog push', () => {
  const PRODUCT_ID = '01900000-0000-7000-8000-000000000020'
  const CATEGORY_ID = '01900000-0000-7000-8000-000000000021'

  it('CREATE product returns OK with created record', async () => {
    let createCalled = false
    const prisma = makePrisma({
      catalogProduct: {
        findUnique: async () => null,
        create: async ({ data }) => { createCalled = true; return { id: 'p-new', updatedAt: now, ...data } },
        update: async ({ where, data }) => ({ id: where.id, updatedAt: now, ...data }),
      },
    })
    const svc = createSyncPushService({ prisma })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.catalog', entityType: 'product', operation: 'CREATE', recordId: null, payload: { name: 'Widget', sku: 'W-001' } }],
    })
    assert.equal(result.results[0].status, 'OK')
    assert.ok(result.results[0].record)
    assert.ok(createCalled)
  })

  it('CREATE category returns OK with created record', async () => {
    let createCalled = false
    const prisma = makePrisma({
      catalogCategory: {
        findUnique: async () => null,
        create: async ({ data }) => { createCalled = true; return { id: 'cat-new', updatedAt: now, ...data } },
        update: async ({ where, data }) => ({ id: where.id, updatedAt: now, ...data }),
      },
    })
    const svc = createSyncPushService({ prisma })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.catalog', entityType: 'category', operation: 'CREATE', recordId: null, payload: { name: 'Herramientas' } }],
    })
    assert.equal(result.results[0].status, 'OK')
    assert.ok(result.results[0].record)
    assert.ok(createCalled)
  })

  it('UPDATE product returns OK with updated record', async () => {
    let updateCalled = false
    const prisma = makePrisma({
      catalogProduct: {
        findUnique: async ({ where }) => ({ id: where.id, companyId: COMPANY_ID, name: 'Old', sku: 'W-001', updatedAt: now }),
        create: async ({ data }) => ({ id: 'x', updatedAt: now, ...data }),
        update: async ({ where, data }) => { updateCalled = true; return { id: where.id, companyId: COMPANY_ID, updatedAt: now, ...data } },
      },
    })
    const svc = createSyncPushService({ prisma })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.catalog', entityType: 'product', operation: 'UPDATE', recordId: PRODUCT_ID, payload: { name: 'Widget Pro' }, base: { name: 'Old' }, clientUpdatedAt: now.toISOString() }],
    })
    assert.equal(result.results[0].status, 'OK')
    assert.equal(result.results[0].record.name, 'Widget Pro')
    assert.ok(updateCalled)
  })

  it('UPDATE category returns OK with updated record', async () => {
    let updateCalled = false
    const prisma = makePrisma({
      catalogCategory: {
        findUnique: async ({ where }) => ({ id: where.id, companyId: COMPANY_ID, name: 'Old', updatedAt: now }),
        create: async ({ data }) => ({ id: 'x', updatedAt: now, ...data }),
        update: async ({ where, data }) => { updateCalled = true; return { id: where.id, companyId: COMPANY_ID, updatedAt: now, ...data } },
      },
    })
    const svc = createSyncPushService({ prisma })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.catalog', entityType: 'category', operation: 'UPDATE', recordId: CATEGORY_ID, payload: { name: 'Herramientas Pro' }, base: { name: 'Old' }, clientUpdatedAt: now.toISOString() }],
    })
    assert.equal(result.results[0].status, 'OK')
    assert.equal(result.results[0].record.name, 'Herramientas Pro')
    assert.ok(updateCalled)
  })

  it('unknown entityType for atlas.catalog returns ERROR', async () => {
    const svc = createSyncPushService({ prisma: makePrisma() })
    const result = await svc.push({
      authUserId: USER_ID,
      mutations: [{ idempotencyKey: IK, moduleKey: 'atlas.catalog', entityType: 'widget', operation: 'CREATE', recordId: null, payload: {} }],
    })
    assert.equal(result.results[0].status, 'ERROR')
  })
})


describe('commerce isolation - sync replay', () => {
  it('never returns a foreign record when an idempotency key belongs to another company', async () => {
    let read=false;
    const svc=createSyncPushService({prisma:makePrisma({
      syncMutationLog:{findUnique:async()=>({companyId:'other-company',moduleKey:'atlas.contacts',entityType:'contact',operation:'UPDATE',recordId:RECORD_ID})},
      contact:{findUnique:async()=>{read=true;return {id:RECORD_ID,companyId:'other-company'}}},
    })});
    const result=await svc.push({authUserId:USER_ID,companyId:COMPANY_ID,mutations:[{idempotencyKey:IK,moduleKey:'atlas.contacts',entityType:'contact',operation:'UPDATE',recordId:RECORD_ID,payload:{}}]});
    assert.equal(result.results[0].status,'PERMISSION_DENIED');assert.equal(result.results[0].record,null);assert.equal(read,false);
  });
});

describe('F01-B offline update contract', () => {
  const at = (iso) => new Date(iso)
  const V1 = '2026-06-06T09:00:00.000Z'
  const V2 = '2026-06-06T10:00:00.000Z'
  function registry(strategy, server) {
    const calls = []
    const handler = {
      entityType: 'thing',
      async findById() { return server },
      async create() { return null },
      async update({ payload }) { calls.push(payload); return { ...server, ...payload, updatedAt: at(V2) } },
    }
    return { calls, registry: { 'test.mod': { strategy, handlers: { thing: handler } } } }
  }
  const push = (reg, mutation, extra = {}) => createSyncPushService({ prisma: makePrisma(), registry: reg }).push({
    authUserId: USER_ID, mutations: [{ idempotencyKey: IK, moduleKey: 'test.mod', entityType: 'thing', operation: 'UPDATE', recordId: RECORD_ID, ...mutation }], ...extra })
  const server = { id: RECORD_ID, companyId: COMPANY_ID, name: 'Ana', email: 'srv@x.mx', phone: '1', enabled: true, updatedAt: at(V2) }

  it('rejects tenancy and identity fields in any payload', async () => {
    const { registry: reg, calls } = registry('version', { ...server, updatedAt: at(V1) })
    const result = await push(reg, { payload: { name: 'X', companyId: 'other' }, base: { name: 'Ana' }, clientUpdatedAt: V1 })
    assert.equal(result.results[0].status, 'PERMISSION_DENIED')
    assert.equal(calls.length, 0)
  })

  it('an update without a base version is never applied over a newer record', async () => {
    const { registry: reg, calls } = registry('version', server)
    const result = await push(reg, { payload: { name: 'Mine' } })
    assert.equal(result.results[0].status, 'CONFLICT')
    assert.equal(result.results[0].conflict.reason, 'NO_BASE')
    assert.equal(calls.length, 0)
  })

  it('a resend whose values the server already holds is acknowledged without writing or side effects', async () => {
    const { registry: reg, calls } = registry('version', server)
    let applied = 0
    const result = await push(reg, { payload: { name: 'Ana' }, base: { name: 'Old' }, clientUpdatedAt: V1 }, { onApplied: async () => { applied++ } })
    assert.equal(result.results[0].status, 'OK')
    assert.equal(calls.length, 0)
    assert.equal(applied, 0)
  })

  it('version-merge combines changes to different fields and sends only the local ones', async () => {
    const { registry: reg, calls } = registry('version-merge', server)
    const result = await push(reg, { payload: { name: 'Ana', phone: '2' }, base: { name: 'Ana', phone: '1', enabled: true }, clientUpdatedAt: V1 })
    assert.equal(result.results[0].status, 'OK')
    assert.equal(result.results[0].merged, true)
    assert.deepEqual(calls, [{ phone: '2' }])
  })

  it('the same field changed on both sides is a conflict naming that field, even where merging is allowed', async () => {
    const { registry: reg, calls } = registry('version-merge', server)
    const result = await push(reg, { payload: { email: 'mine@x.mx' }, base: { email: 'old@x.mx', enabled: true }, clientUpdatedAt: V1 })
    assert.equal(result.results[0].status, 'CONFLICT')
    assert.deepEqual(result.results[0].conflict, { reason: 'CHANGED', fields: ['email'], serverVersion: V2 })
    assert.equal(result.results[0].record.email, 'srv@x.mx')
    assert.equal(calls.length, 0)
  })

  it('editing a record another user deactivated is a conflict, never a silent revival', async () => {
    const { registry: reg, calls } = registry('version-merge', { ...server, enabled: false })
    const result = await push(reg, { payload: { phone: '2' }, base: { phone: '1', enabled: true }, clientUpdatedAt: V1 })
    assert.equal(result.results[0].conflict.reason, 'DELETED')
    assert.equal(calls.length, 0)
  })

  it('a version strategy resource treats any concurrent change as a conflict', async () => {
    const { registry: reg, calls } = registry('version', server)
    const result = await push(reg, { payload: { phone: '2' }, base: { phone: '1', enabled: true }, clientUpdatedAt: V1 })
    assert.equal(result.results[0].status, 'CONFLICT')
    assert.equal(calls.length, 0)
  })
})
