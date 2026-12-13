// inventory-service.test.js — unit tests for atlas.inventory business logic
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createInventoryService, InventoryServiceError, normalizeAcquisitionOrigin } from '../inventory-service.js'

const COMPANY_ID  = '01900000-0000-7000-8000-000000000001'
const USER_ID     = '01900000-0000-7000-8000-000000000002'
const ITEM_ID     = '01900000-0000-7000-8000-000000000003'
const EMPLOYEE_ID = '01900000-0000-7000-8000-000000000004'

// ---------------------------------------------------------------------------
// Prisma mock builder
// ---------------------------------------------------------------------------

function buildPrismaMock(overrides = {}) {
  // Default tx proxy — mirrors the top-level stubs
  const makeTx = (extra = {}) => ({
    invItem: {
      create: async (args) => ({ id: ITEM_ID, ...args.data }),
      findFirst: async () => ({ id: ITEM_ID }),
      update: async (args) => ({ id: args.where.id, ...args.data }),
    },
    invAssignment: {
      create: async (args) => ({ id: 'assign-1', ...args.data }),
      findFirst: async () => null,
      update: async (args) => ({ id: args.where.id, ...args.data }),
    },
    invCustomFieldValue: {
      create: async (args) => ({ ...args.data }),
    },
    ...extra,
  })

  const prisma = {
    userProfile: {
      findFirst: async () => ({ id: USER_ID }),
      ...(overrides.userProfile ?? {}),
    },
    // Catalog / FK-scope stubs used by assertRefInCompany + delete-in-use guards.
    invCategory: {
      findFirst: async () => ({ id: 'cat-1' }),
      updateMany: async () => ({ count: 1 }),
      update: async (args) => ({ id: args.where.id, ...args.data }),
      ...(overrides.invCategory ?? {}),
    },
    invBrand: {
      findFirst: async () => ({ id: 'brand-1' }),
      updateMany: async () => ({ count: 1 }),
      update: async (args) => ({ id: args.where.id, ...args.data }),
      ...(overrides.invBrand ?? {}),
    },
    invLocation: {
      findFirst: async () => ({ id: 'loc-1' }),
      updateMany: async () => ({ count: 1 }),
      update: async (args) => ({ id: args.where.id, ...args.data }),
      ...(overrides.invLocation ?? {}),
    },
    invCustomField: {
      findFirst: async () => ({ id: 'cf-1' }),
      updateMany: async () => ({ count: 1 }),
      update: async (args) => ({ id: args.where.id, ...args.data }),
      ...(overrides.invCustomField ?? {}),
    },
    hrEmployee: {
      findFirst: async () => ({ id: EMPLOYEE_ID }),
      ...(overrides.hrEmployee ?? {}),
    },
    invItem: {
      count: async () => 5,
      create: async (args) => ({ id: ITEM_ID, ...args.data }),
      findFirst: async () => null,
      findMany: async () => [],
      update: async (args) => ({ id: args.where.id, ...args.data }),
      ...(overrides.invItem ?? {}),
    },
    invAssignment: {
      create: async (args) => ({ id: 'assign-1', ...args.data }),
      findFirst: async () => null,
      update: async (args) => ({ id: args.where.id, ...args.data }),
      ...(overrides.invAssignment ?? {}),
    },
    invItemFile: {
      findFirst: async () => null,
      findMany: async () => [],
      updateMany: async () => ({ count: 0 }),
      ...(overrides.invItemFile ?? {}),
    },
    invModel: {
      findFirst: async () => ({ id: 'model-1' }),
      ...(overrides.invModel ?? {}),
    },
    $queryRaw: async () => [{ last_value: 1 }],
    auditLog: { create: async ({ data }) => data },
    $transaction: async (fnOrArray) =>
      Array.isArray(fnOrArray) ? Promise.all(fnOrArray) : fnOrArray({ ...prisma, ...makeTx({ ...prisma, ...(overrides._tx ?? {}) }) }),
    ...(overrides._root ?? {}),
  }
  return prisma
}

// ---------------------------------------------------------------------------
// createItem
// ---------------------------------------------------------------------------

describe('createItem', () => {
  it('never generates an assetTag when none provided', async () => {
    let capturedData = null
    const prisma = buildPrismaMock({
      invItem: {
        count: async () => 7,
        create: async (args) => { capturedData = args.data; return { id: ITEM_ID, ...args.data } },
        findFirst: async () => null,
      },
    })
    const svc = createInventoryService({ prisma })
    await svc.createItem({ name: 'Laptop Test', assetTag: '  ' }, COMPANY_ID, USER_ID)

    assert.ok(capturedData, 'create was called')
    assert.equal(capturedData.assetTag, null)
  })

  it('uses provided assetTag when given', async () => {
    let capturedData = null
    const prisma = buildPrismaMock({
      invItem: {
        count: async () => 0,
        create: async (args) => { capturedData = args.data; return { id: ITEM_ID, ...args.data } },
      },
    })
    const svc = createInventoryService({ prisma })
    await svc.createItem({ name: 'Server', assetTag: 'SRV-001' }, COMPANY_ID, USER_ID)

    assert.equal(capturedData.assetTag, 'SRV-001')
  })

})

// ---------------------------------------------------------------------------
// assignItem
// ---------------------------------------------------------------------------

describe('assignItem', () => {
  it('assigns an available item successfully', async () => {
    let txCalled = false
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({ id: ITEM_ID, companyId: COMPANY_ID, status: 'available', enabled: true }),
      },
      _tx: {
        invItem: {
          update: async (args) => ({ id: args.where.id, status: 'assigned', ...args.data }),
        },
        invAssignment: {
          create: async (args) => { txCalled = true; return { id: 'assign-1', ...args.data } },
        },
      },
    })
    const svc = createInventoryService({ prisma })
    const result = await svc.assignItem(ITEM_ID, EMPLOYEE_ID, USER_ID, 'test note', COMPANY_ID)

    assert.ok(txCalled, '$transaction was called')
    assert.ok(result.item, 'result has item')
    assert.ok(result.assignment, 'result has assignment')
  })

  it('throws 404 if item not found', async () => {
    const prisma = buildPrismaMock({
      invItem: { findFirst: async () => null },
    })
    const svc = createInventoryService({ prisma })

    await assert.rejects(
      () => svc.assignItem(ITEM_ID, EMPLOYEE_ID, USER_ID, null, COMPANY_ID),
      (err) => {
        assert.ok(err instanceof InventoryServiceError)
        assert.equal(err.status, 404)
        return true
      },
    )
  })

  it('throws 409 if item has an active assignment row', async () => {
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({ id: ITEM_ID, companyId: COMPANY_ID, status: 'assigned', enabled: true }),
      },
      invAssignment: {
        findFirst: async () => ({ id: 'assign-1', returnedAt: null }),
      },
    })
    const svc = createInventoryService({ prisma })

    await assert.rejects(
      () => svc.assignItem(ITEM_ID, EMPLOYEE_ID, USER_ID, null, COMPANY_ID),
      (err) => {
        assert.ok(err instanceof InventoryServiceError)
        assert.equal(err.status, 409)
        return true
      },
    )
  })

  // Regression: the denormalized InvItem.status field can drift to 'assigned'
  // (e.g. a manual edit) without a real InvAssignment row ever being created.
  // The duplicate check must trust InvAssignment, not the stale status field,
  // or a genuinely unassigned item gets permanently blocked from assignment.
  it('does not throw when status is stale "assigned" but no active assignment row exists', async () => {
    let txCalled = false
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({ id: ITEM_ID, companyId: COMPANY_ID, status: 'assigned', enabled: true }),
      },
      invAssignment: {
        findFirst: async () => null,
      },
      _tx: {
        invItem: {
          update: async (args) => ({ id: args.where.id, status: 'assigned', ...args.data }),
        },
        invAssignment: {
          create: async (args) => { txCalled = true; return { id: 'assign-1', ...args.data } },
        },
      },
    })
    const svc = createInventoryService({ prisma })
    const result = await svc.assignItem(ITEM_ID, EMPLOYEE_ID, USER_ID, null, COMPANY_ID)

    assert.ok(txCalled, '$transaction was called')
    assert.ok(result.assignment, 'result has assignment')
  })
})

// ---------------------------------------------------------------------------
// returnItem
// ---------------------------------------------------------------------------

describe('returnItem', () => {
  it('returns an assigned item successfully', async () => {
    let assignmentUpdated = false
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({ id: ITEM_ID, companyId: COMPANY_ID, status: 'assigned', enabled: true }),
      },
      invAssignment: {
        findFirst: async () => ({ id: 'assign-1', returnedAt: null }),
      },
      _tx: {
        invAssignment: {
          update: async (args) => { assignmentUpdated = true; return { id: args.where.id, ...args.data } },
        },
        invItem: {
          update: async (args) => ({ id: args.where.id, status: 'available', ...args.data }),
        },
      },
    })
    const svc = createInventoryService({ prisma })
    const result = await svc.returnItem(ITEM_ID, USER_ID, null, COMPANY_ID)

    assert.ok(result, 'returned updated item')
    assert.ok(assignmentUpdated, 'active assignment was closed')
  })

  it('throws 404 if item not found', async () => {
    const prisma = buildPrismaMock({
      invItem: { findFirst: async () => null },
    })
    const svc = createInventoryService({ prisma })

    await assert.rejects(
      () => svc.returnItem(ITEM_ID, USER_ID, null, COMPANY_ID),
      (err) => {
        assert.ok(err instanceof InventoryServiceError)
        assert.equal(err.status, 404)
        return true
      },
    )
  })

  it('throws 409 if item is not assigned', async () => {
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({ id: ITEM_ID, companyId: COMPANY_ID, status: 'available', enabled: true }),
      },
    })
    const svc = createInventoryService({ prisma })

    await assert.rejects(
      () => svc.returnItem(ITEM_ID, USER_ID, null, COMPANY_ID),
      (err) => {
        assert.ok(err instanceof InventoryServiceError)
        assert.equal(err.status, 409)
        return true
      },
    )
  })
})

// ---------------------------------------------------------------------------
// getItem
// ---------------------------------------------------------------------------

describe('getItem', () => {
  it('computes categoryName/brandName/locationName/assignedToName like listItems does', async () => {
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({
          id: ITEM_ID,
          companyId: COMPANY_ID,
          enabled: true,
          category: { id: 'cat-1', name: 'Laptops' },
          brand: { id: 'brand-1', name: 'Dell' },
          location: { id: 'loc-1', name: 'Oficina Centro' },
          assignedTo: { id: EMPLOYEE_ID, firstName: 'Ana', lastName: 'Lopez' },
        }),
      },
    })
    const svc = createInventoryService({ prisma })
    const result = await svc.getItem(ITEM_ID, COMPANY_ID)
    assert.equal(result.categoryName, 'Laptops')
    assert.equal(result.brandName, 'Dell')
    assert.equal(result.locationName, 'Oficina Centro')
    assert.equal(result.assignedToName, 'Ana Lopez')
  })

  it('flat fields are null when relations are missing', async () => {
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({
          id: ITEM_ID,
          companyId: COMPANY_ID,
          enabled: true,
          category: null,
          brand: null,
          location: null,
          assignedTo: null,
        }),
      },
    })
    const svc = createInventoryService({ prisma })
    const result = await svc.getItem(ITEM_ID, COMPANY_ID)
    assert.equal(result.categoryName, null)
    assert.equal(result.brandName, null)
    assert.equal(result.locationName, null)
    assert.equal(result.assignedToName, null)
  })

  it('throws 404 if item not found', async () => {
    const prisma = buildPrismaMock({ invItem: { findFirst: async () => null } })
    const svc = createInventoryService({ prisma })
    await assert.rejects(
      () => svc.getItem(ITEM_ID, COMPANY_ID),
      (err) => {
        assert.ok(err instanceof InventoryServiceError)
        assert.equal(err.status, 404)
        return true
      },
    )
  })

  it('coverImageFileId resolves to the file marked isCover', async () => {
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({
          id: ITEM_ID,
          companyId: COMPANY_ID,
          enabled: true,
          category: null, brand: null, location: null, assignedTo: null,
        }),
      },
      invItemFile: {
        findMany: async () => [
          { id: 'f1', itemId: ITEM_ID, fileAssetId: 'asset-1', isCover: false, sortOrder: 0, createdAt: new Date('2026-01-01'), fileAsset: { mimeType: 'image/png' } },
          { id: 'f2', itemId: ITEM_ID, fileAssetId: 'asset-2', isCover: true, sortOrder: 1, createdAt: new Date('2026-01-02'), fileAsset: { mimeType: 'image/png' } },
        ],
      },
    })
    const svc = createInventoryService({ prisma })
    const result = await svc.getItem(ITEM_ID, COMPANY_ID)
    assert.equal(result.coverImageFileId, 'asset-2')
  })

  it('coverImageFileId falls back to the earliest image when nothing is marked cover', async () => {
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({
          id: ITEM_ID, companyId: COMPANY_ID, enabled: true,
          category: null, brand: null, location: null, assignedTo: null,
        }),
      },
      invItemFile: {
        findMany: async () => [
          { id: 'f1', itemId: ITEM_ID, fileAssetId: 'pdf-1', isCover: false, sortOrder: 0, createdAt: new Date('2026-01-01'), fileAsset: { mimeType: 'application/pdf' } },
          { id: 'f2', itemId: ITEM_ID, fileAssetId: 'asset-2', isCover: false, sortOrder: 1, createdAt: new Date('2026-01-02'), fileAsset: { mimeType: 'image/png' } },
        ],
      },
    })
    const svc = createInventoryService({ prisma })
    const result = await svc.getItem(ITEM_ID, COMPANY_ID)
    assert.equal(result.coverImageFileId, 'asset-2')
  })

  it('coverImageFileId is null when the item has no image attachments', async () => {
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({
          id: ITEM_ID, companyId: COMPANY_ID, enabled: true,
          category: null, brand: null, location: null, assignedTo: null,
        }),
      },
      invItemFile: { findMany: async () => [] },
    })
    const svc = createInventoryService({ prisma })
    const result = await svc.getItem(ITEM_ID, COMPANY_ID)
    assert.equal(result.coverImageFileId, null)
  })
})

// ---------------------------------------------------------------------------
// deleteItem
// ---------------------------------------------------------------------------

describe('deleteItem', () => {
  it('soft-disables the item and logs an inventory.item.deleted audit entry with the item name', async () => {
    let capturedAudit = null
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({ id: ITEM_ID, companyId: COMPANY_ID, enabled: true, name: 'Laptop XPS' }),
        update: async (args) => ({ id: args.where.id, enabled: false, name: 'Laptop XPS' }),
        updateMany: async () => ({ count: 0 }),
      },
    })
    const activityBridge = {
      logAndPublish: async (args) => { capturedAudit = args },
    }
    const svc = createInventoryService({ prisma, activityBridge })
    const result = await svc.deleteItem(ITEM_ID, COMPANY_ID)

    assert.equal(result.enabled, false)
    assert.ok(capturedAudit, 'logAndPublish was called')
    assert.equal(capturedAudit.auditEntry.action, 'inventory.item.deleted')
    assert.equal(capturedAudit.auditEntry.entityId, ITEM_ID)
    assert.equal(capturedAudit.auditEntry.entityType, 'InvItem')
    assert.equal(capturedAudit.auditEntry.after.name, 'Laptop XPS')
    assert.equal(capturedAudit.companyId, COMPANY_ID)
  })

  it('throws 404 if item not found', async () => {
    const prisma = buildPrismaMock({ invItem: { findFirst: async () => null } })
    const svc = createInventoryService({ prisma })
    await assert.rejects(
      () => svc.deleteItem(ITEM_ID, COMPANY_ID),
      (err) => {
        assert.ok(err instanceof InventoryServiceError)
        assert.equal(err.status, 404)
        return true
      },
    )
  })
})

// ---------------------------------------------------------------------------
// updateItem
// ---------------------------------------------------------------------------

describe('updateItem', () => {
  it('publishes persisted full before/after snapshots after the transaction', async () => {
    let capturedAudit = null
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async () => ({
          id: ITEM_ID, companyId: COMPANY_ID, enabled: true,
          name: 'Laptop XPS', purchasePrice: 100,
          category: null, brand: null, location: null,
        }),
        update: async () => ({
          id: ITEM_ID, name: 'Laptop XPS', purchasePrice: 150,
          category: null, brand: null, location: null,
        }),
      },
    })
    const activityBridge = {
      publishFromAudit: async (args) => { capturedAudit = args },
    }
    const svc = createInventoryService({ prisma, activityBridge })
    await svc.updateItem(ITEM_ID, { purchasePrice: 150 }, COMPANY_ID)

    assert.ok(capturedAudit, 'publishFromAudit was called')
    assert.equal(capturedAudit.auditEntry.action, 'inventory.item.updated')
    assert.equal(capturedAudit.auditEntry.before.purchasePrice, 100)
    assert.equal(capturedAudit.auditEntry.after.purchasePrice, 150)
    assert.equal(capturedAudit.auditEntry.before.name, 'Laptop XPS')
    assert.equal(capturedAudit.auditEntry.after.name, 'Laptop XPS')
  })
})

// ---------------------------------------------------------------------------
// setItemFileCover / reorderItemFiles
// ---------------------------------------------------------------------------

describe('setItemFileCover', () => {
  it('marks the target file as cover and clears any other cover on the same item', async () => {
    let updateManyArgs = null
    let updateArgs = null
    const prisma = buildPrismaMock({
      invItem: { findFirst: async () => ({ id: ITEM_ID, companyId: COMPANY_ID, enabled: true }) },
      _tx: {
        invItemFile: {
          findFirst: async () => ({ id: 'file-1', itemId: ITEM_ID }),
          updateMany: async (args) => { updateManyArgs = args; return { count: 2 } },
          update: async (args) => { updateArgs = args; return { id: args.where.id, isCover: true } },
        },
      },
    })
    const svc = createInventoryService({ prisma })
    const result = await svc.setItemFileCover(ITEM_ID, 'file-1', COMPANY_ID)

    assert.equal(result.isCover, true)
    assert.deepEqual(updateManyArgs.where, { itemId: ITEM_ID, isCover: true, id: { not: 'file-1' } })
    assert.deepEqual(updateManyArgs.data, { isCover: false })
    assert.equal(updateArgs.where.id, 'file-1')
    assert.equal(updateArgs.data.isCover, true)
  })

  it('throws 404 if the item does not belong to the company', async () => {
    const prisma = buildPrismaMock({ invItem: { findFirst: async () => null } })
    const svc = createInventoryService({ prisma })
    await assert.rejects(
      () => svc.setItemFileCover(ITEM_ID, 'file-1', COMPANY_ID),
      (err) => { assert.ok(err instanceof InventoryServiceError); assert.equal(err.status, 404); return true },
    )
  })

  it('throws 404 if the file association does not belong to the item', async () => {
    const prisma = buildPrismaMock({
      invItem: { findFirst: async () => ({ id: ITEM_ID, companyId: COMPANY_ID, enabled: true }) },
      _tx: { invItemFile: { findFirst: async () => null } },
    })
    const svc = createInventoryService({ prisma })
    await assert.rejects(
      () => svc.setItemFileCover(ITEM_ID, 'file-1', COMPANY_ID),
      (err) => { assert.ok(err instanceof InventoryServiceError); assert.equal(err.status, 404); return true },
    )
  })
})

describe('reorderItemFiles', () => {
  it('scopes each updateMany by itemId, not companyId', async () => {
    const calls = []
    const prisma = buildPrismaMock({
      invItem: { findFirst: async () => ({ id: ITEM_ID, companyId: COMPANY_ID, enabled: true }) },
      invItemFile: {
        updateMany: async (args) => { calls.push(args); return { count: 1 } },
      },
    })
    const svc = createInventoryService({ prisma })
    await svc.reorderItemFiles(ITEM_ID, COMPANY_ID, [
      { id: 'file-1', sortOrder: 0 },
      { id: 'file-2', sortOrder: 1 },
    ])

    assert.equal(calls.length, 2)
    assert.deepEqual(calls[0].where, { id: 'file-1', itemId: ITEM_ID })
    assert.deepEqual(calls[0].data, { sortOrder: 0 })
    assert.deepEqual(calls[1].where, { id: 'file-2', itemId: ITEM_ID })
  })

  it('throws 404 if the item does not belong to the company', async () => {
    const prisma = buildPrismaMock({ invItem: { findFirst: async () => null } })
    const svc = createInventoryService({ prisma })
    await assert.rejects(
      () => svc.reorderItemFiles(ITEM_ID, COMPANY_ID, [{ id: 'file-1', sortOrder: 0 }]),
      (err) => { assert.ok(err instanceof InventoryServiceError); assert.equal(err.status, 404); return true },
    )
  })
})

describe('normalizeAcquisitionOrigin', () => {
  it('keeps undefined, defaults blank to OTHER, uppercases known values and rejects unknown ones', () => {
    assert.equal(normalizeAcquisitionOrigin(undefined), undefined)
    assert.equal(normalizeAcquisitionOrigin(null), 'OTHER')
    assert.equal(normalizeAcquisitionOrigin('donation'), 'DONATION')
    assert.throws(() => normalizeAcquisitionOrigin('GIFT'), (err) => err instanceof InventoryServiceError && err.status === 400)
  })
})

// ---------------------------------------------------------------------------
// folio
// ---------------------------------------------------------------------------

describe('item folio', () => {
  it('generates a folio on create', async () => {
    let capturedData = null
    const prisma = buildPrismaMock({
      invCategory: { findFirst: async () => ({ id: 'cat-1', name: 'Teléfono', code: null }) },
      invBrand: { findFirst: async () => ({ id: 'brand-1', name: 'Cisco', code: null }) },
      invItem: { count: async () => 0, create: async (args) => { capturedData = args.data; return { id: ITEM_ID, ...args.data } }, findFirst: async () => null },
    })
    const svc = createInventoryService({ prisma })
    await svc.createItem({ name: 'Tel', categoryId: 'cat-1', brandId: 'brand-1', model: 'cp7821' }, COMPANY_ID, USER_ID)
    assert.equal(capturedData.folio, 'TEL-CIS-CP7-1')
  })

  it('keeps a manual folio, normalized, and rejects a duplicate', async () => {
    let capturedData = null
    const prisma = buildPrismaMock({
      invItem: { count: async () => 0, create: async (args) => { capturedData = args.data; return { id: ITEM_ID, ...args.data } }, findFirst: async () => null },
    })
    await createInventoryService({ prisma }).createItem({ name: 'A', folio: ' tel-cis-cp7-158 ' }, COMPANY_ID, USER_ID)
    assert.equal(capturedData.folio, 'TEL-CIS-CP7-158')

    const taken = buildPrismaMock({ invItem: { count: async () => 0, findFirst: async () => ({ id: 'other' }) } })
    await assert.rejects(
      () => createInventoryService({ prisma: taken }).createItem({ name: 'B', folio: 'TEL-CIS-CP7-158' }, COMPANY_ID, USER_ID),
      (err) => err instanceof InventoryServiceError && err.status === 409,
    )
  })

  it('updates the folio only when it really changes and never blanks it', async () => {
    let updated = null
    const existing = { id: ITEM_ID, companyId: COMPANY_ID, enabled: true, name: 'X', folio: 'INV-1', category: null, brand: null, location: null }
    const prisma = buildPrismaMock({
      invItem: {
        findFirst: async (args) => (args?.where?.folio ? null : existing),
        update: async (args) => { updated = args.data; return { ...existing, ...args.data } },
      },
    })
    const svc = createInventoryService({ prisma, activityBridge: { logAndPublish: async () => {} } })
    await svc.updateItem(ITEM_ID, { folio: 'INV-1', notes: 'n' }, COMPANY_ID)
    assert.equal(updated.folio, undefined)
    await svc.updateItem(ITEM_ID, { folio: ' inv-9 ' }, COMPANY_ID)
    assert.equal(updated.folio, 'INV-9')
    await assert.rejects(() => svc.updateItem(ITEM_ID, { folio: '  ' }, COMPANY_ID), (err) => err.status === 400)
  })
})

describe('area scope', () => {
  const limited = { all: false, roles: new Map([['area-a', 'viewer']]) }

  it('listItems adds the scope fragment to findMany and count', async () => {
    const wheres = []
    const prisma = buildPrismaMock({
      invItem: {
        findMany: async (q) => { wheres.push(q.where); return [] },
        count: async (q) => { wheres.push(q.where); return 0 },
      },
    })
    const svc = createInventoryService({ prisma })
    await svc.listItems({ companyId: COMPANY_ID, scope: limited })
    assert.equal(wheres.length, 2)
    for (const where of wheres) assert.deepEqual(where.AND, [{ areaId: { in: ['area-a'] } }])
    wheres.length = 0
    await svc.listItems({ companyId: COMPANY_ID })
    for (const where of wheres) assert.equal(where.AND, undefined)
  })

  it('getItem answers 404 for an item outside the scope and passes inside it', async () => {
    const item = (areaId) => ({ id: ITEM_ID, companyId: COMPANY_ID, enabled: true, areaId })
    const svc = (areaId) => createInventoryService({ prisma: buildPrismaMock({ invItem: { findFirst: async () => item(areaId) } }) })
    await assert.rejects(svc('area-b').getItem(ITEM_ID, COMPANY_ID, limited), (e) => e.status === 404)
    await assert.rejects(svc(null).getItem(ITEM_ID, COMPANY_ID, limited), (e) => e.status === 404)
    assert.equal((await svc('area-a').getItem(ITEM_ID, COMPANY_ID, limited)).id, ITEM_ID)
    assert.equal((await svc('area-b').getItem(ITEM_ID, COMPANY_ID, { all: true })).id, ITEM_ID)
    assert.equal((await svc('area-b').getItem(ITEM_ID, COMPANY_ID)).id, ITEM_ID)
  })

  it('assignment readers filter through the item relation', async () => {
    const seen = []
    const prisma = buildPrismaMock({
      invItem: { findMany: async (q) => { seen.push(q.where); return [] } },
      _root: { invAssignment: { findMany: async (q) => { seen.push(q.where); return [] }, count: async () => 0 } },
    })
    const svc = createInventoryService({ prisma })
    await svc.listAllAssignments({ companyId: COMPANY_ID, scope: limited })
    await svc.getItemsByEmployee(EMPLOYEE_ID, COMPANY_ID, limited)
    assert.deepEqual(seen[0].item.areaId, { in: ['area-a'] })
    assert.deepEqual(seen[1].areaId, { in: ['area-a'] })
  })

  it('createItem validates and stores the area', async () => {
    let created
    const prisma = buildPrismaMock({
      invItem: { create: async (args) => { created = args.data; return { id: ITEM_ID, ...args.data } } },
      _root: { invArea: { findFirst: async ({ where }) => (where.id === 'area-a' ? { id: 'area-a' } : null) } },
    })
    const svc = createInventoryService({ prisma })
    await svc.createItem({ name: 'Mesa', areaId: 'area-a' }, COMPANY_ID, USER_ID)
    assert.equal(created.areaId, 'area-a')
    await assert.rejects(svc.createItem({ name: 'Mesa', areaId: 'foreign' }, COMPANY_ID, USER_ID), (e) => e.status === 400)
  })
})
