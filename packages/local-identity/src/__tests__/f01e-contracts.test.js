import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  canStore, validateOfflineDeclaration, effectiveOfflineResource, validateRegistry, resolveAccess, NATIVE_RESOURCES, levelOfLegacy, nextFolio, canGrantLease, validateEnvelope, terminalAction, RUNLY_APPS,
} from '../index.js'

const U = (n) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`
const lease = { companyId: U(1), outletId: U(2), terminalId: U(3), series: 'A-T01', from: 1, to: 3, epoch: 0 }

test('classification: card data is never stored; credentials need the vault; Android refuses everything sensitive', () => {
  assert.equal(canStore('PAYMENT_CARD', 'tauri-windows').allow, false)
  assert.equal(canStore('CREDENTIAL', 'tauri-windows').allow, true)
  assert.equal(canStore('PERSONAL', 'tauri-android').allow, false)
  assert.equal(canStore('INTERNAL', 'web').allow, true)
  assert.equal(canStore('PERSONAL', 'web').allow, false)
})

test('registry is self-consistent; a declaration alone grants nothing', () => {
  assert.deepEqual(validateRegistry(), [])
  const grant = { appId: 'runly.pos', capabilities: ['pos.catalog.read'] }
  assert.equal(resolveAccess({ resourceId: 'runly.catalog/sellable', operation: 'read', runtime: 'tauri-windows', grant }).allow, true)
  const why = (o) => resolveAccess({ resourceId: 'runly.catalog/sellable', operation: 'read', runtime: 'tauri-windows', grant, ...o }).reason
  assert.equal(why({ grant: { appId: 'runly.pos', capabilities: [] } }), 'CAPABILITY_NOT_GRANTED')
  assert.equal(why({ grant: { appId: 'runly.inventory', capabilities: ['pos.catalog.read'] } }), 'APP_NOT_ALLOWED')
  assert.equal(why({ runtime: 'tauri-android' }), 'RUNTIME_NOT_IMPLEMENTED', 'Android fails closed until it has protected storage')
  assert.equal(why({ operation: 'write' }), 'LEVEL_TOO_LOW')
  assert.equal(why({ resourceId: 'runly.pos/sale' }), 'NOT_IMPLEMENTED', 'designed-only resources are refused even with the capability')
  assert.equal(why({ resourceId: 'nope' }), 'UNKNOWN_RESOURCE')
  assert.equal(levelOfLegacy({ read: true, write: ['CREATE'] }), 'OFFLINE_WRITE')
  assert.equal(levelOfLegacy({ read: true, write: [] }), 'OFFLINE_READ')
  const bad = [{ ...NATIVE_RESOURCES[0], classification: 'PERSONAL' }]
  assert.ok(validateRegistry(bad).some((e) => /cannot be protected/.test(e)) === false, 'windows can protect PERSONAL fields')
  assert.ok(validateRegistry([{ ...NATIVE_RESOURCES[0], runtimes: ['web'], classification: 'PERSONAL' }]).some((e) => /cannot be protected on web/.test(e)))
})

test('catalog projection never lists an excluded field', () => {
  const r = NATIVE_RESOURCES[0].projection
  for (const f of ['cost', 'stock', 'description']) assert.ok(!r.fields.includes(f) && r.excluded.includes(f))
})

test('folio leases: monotonic, exhausted, never reused after a restore, no overlap between terminals', () => {
  assert.equal(nextFolio(lease, 0).folio.text, 'A-T01-00000001')
  assert.equal(nextFolio(lease, 2).folio.number, 3)
  assert.equal(nextFolio(lease, 3).reason, 'LEASE_EXHAUSTED')
  // A backup restore raises the epoch: the old lease must not issue again even though lastUsed (rolled back) looks free.
  assert.equal(nextFolio(lease, 0, { restoreEpoch: 1 }).reason, 'LEASE_FROM_BEFORE_RESTORE')
  assert.equal(nextFolio({ ...lease, epoch: 1 }, 0, { restoreEpoch: 1 }).ok, true)
  assert.equal(canGrantLease([lease], { ...lease, terminalId: U(4), from: 3, to: 9 }).reason, 'OVERLAP')
  assert.equal(canGrantLease([lease], { ...lease, terminalId: U(4), from: 4, to: 9 }).ok, true)
  assert.equal(canGrantLease([], { ...lease, series: 'bad series' }).reason, 'INVALID_LEASE')
})

test('envelope: complete shape passes, missing snapshot or folio is refused; verdicts map to terminal actions', () => {
  const env = {
    contractVersion: 1, opId: U(10), saleId: U(11), deviceId: U(12), companyId: U(1), outletId: U(2), terminalId: U(3), operatorId: U(13), seq: 1, grantSerial: 1, restoreEpoch: 0,
    folio: { series: 'A-T01', number: 1 }, localAt: 1, snapshotRef: { projectionVersion: 1, outletId: U(2), manifestDigest: 'a'.repeat(64), completedAt: 5 },
    lines: [{ snapshot: { itemId: 'i', productId: 'p', sku: 's', name: 'n', currency: 'MXN', unitPrice: '10.0000', priceVersion: 2, tax: { rate: '0.1600', included: true } } }],
  }
  assert.deepEqual(validateEnvelope(env), [])
  assert.ok(validateEnvelope({ ...env, snapshotRef: null }).length > 0)
  assert.ok(validateEnvelope({ ...env, folio: { series: 'A', number: 0 } }).includes('folio'))
  assert.equal(terminalAction('DUPLICATE'), 'MARK_ACKNOWLEDGED')
  assert.equal(terminalAction('DEVICE_REVOKED'), 'KEEP_PENDING_FOR_RECOVERY')
  assert.equal(terminalAction('???'), 'RETRY_LATER')
  assert.ok(RUNLY_APPS.pos.capabilities['pos.catalog.read'])
})

test('RME3 reference declaration: classification and runtime are mandatory; sensitive classes the runtime cannot protect are refused', () => {
  const decl = { moduleKey: 'custom.fleet', resource: 'vehicle', permission: 'fleet.vehicles.read', fields: ['plate'], scope: 'company', access: 'read', maxAgeMs: 1000, maxBytes: 1000, usedBy: ['S'], classification: 'INTERNAL', minRuntimeVersion: 1 }
  assert.deepEqual(validateOfflineDeclaration(decl), [])
  assert.ok(validateOfflineDeclaration({ ...decl, classification: undefined }).some((e) => /classification/.test(e)))
  assert.ok(validateOfflineDeclaration({ ...decl, classification: 'PAYMENT_CARD' }).some((e) => /never/.test(e)))
  assert.ok(validateOfflineDeclaration({ ...decl, classification: 'CREDENTIAL' }).some((e) => /never/.test(e)))
  assert.ok(validateOfflineDeclaration({ ...decl, minRuntimeVersion: 0 }).length)
  // A manifest cannot approve itself: no approval, no resource.
  assert.equal(effectiveOfflineResource(decl, { moduleVersion: '1', digest: 'd', approval: undefined }), null)
})
