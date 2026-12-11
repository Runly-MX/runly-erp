import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkDeviceRequest, DEVICE_OPERATIONS, FORBIDDEN_KEYS } from '../index.js'

const DOC = '01900000-0000-7000-8000-000000000001'
const pos = { surface: 'runly-pos-windows', granted: new Set(['pos.receipt.read']) }

test('a granted POS may print an issued document by id and read jobs', () => {
  assert.deepEqual(checkDeviceRequest({ op: 'printDocument', kind: 'SALE', documentId: DOC }, pos), { ok: true, capability: 'pos.receipt.read', effect: 'physical' })
  assert.equal(checkDeviceRequest({ op: 'jobStatus', jobId: DOC }, pos).ok, true)
})

test('configuring or testing needs pos.printer.manage; the module cannot grant itself anything', () => {
  assert.equal(checkDeviceRequest({ op: 'configure' }, pos).reason, 'PERMISSION_DENIED')
  assert.equal(checkDeviceRequest({ op: 'testPrint' }, pos).reason, 'PERMISSION_DENIED')
  assert.equal(checkDeviceRequest({ op: 'testPrint', granted: ['pos.printer.manage'] }, pos).reason, 'PERMISSION_DENIED', 'a grant written inside the request is ignored')
  assert.equal(checkDeviceRequest({ op: 'testPrint' }, { ...pos, granted: ['pos.printer.manage'] }).ok, true)
})

test('browsers and RME3 custom views have no native runtime: nothing prints silently from them', () => {
  for (const surface of ['browser', 'rme3-custom-view', 'runly-edge-host']) assert.equal(checkDeviceRequest({ op: 'list' }, { ...pos, surface }).reason, 'NO_NATIVE_RUNTIME')
  assert.equal(checkDeviceRequest({ op: 'list' }, { ...pos, surface: 'unknown' }).reason, 'UNKNOWN_SURFACE')
})

test('there is no way to carry bytes, ports, paths, URLs or commands, even nested', () => {
  for (const k of FORBIDDEN_KEYS) {
    assert.equal(checkDeviceRequest({ op: 'printDocument', kind: 'SALE', documentId: DOC, [k]: 'x' }, pos).reason, 'FORBIDDEN_FIELD', k)
    assert.equal(checkDeviceRequest({ op: 'printDocument', kind: 'SALE', documentId: DOC, options: { deep: { [k]: 1 } } }, pos).reason, 'FORBIDDEN_FIELD', k)
  }
  for (const op of ['writeUsb', 'sendBytes', 'openDrawer', 'toString', '__proto__']) assert.equal(checkDeviceRequest({ op }, pos).reason, 'UNKNOWN_OPERATION', op)
  assert.equal(checkDeviceRequest(null, pos).reason, 'BAD_REQUEST')
})

test('documents are named by kind and id, never carried', () => {
  assert.equal(checkDeviceRequest({ op: 'printDocument', kind: 'RAW', documentId: DOC }, pos).reason, 'BAD_DOCUMENT')
  assert.equal(checkDeviceRequest({ op: 'printDocument', kind: 'SALE', documentId: 'not-an-id' }, pos).reason, 'BAD_DOCUMENT')
  assert.equal(checkDeviceRequest({ op: 'jobStatus', jobId: 'x' }, pos).reason, 'BAD_JOB')
  assert.ok(Object.values(DEVICE_OPERATIONS).every((o) => o.capability.startsWith('pos.')))
})
