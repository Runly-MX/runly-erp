// F03-E checkpoint 0: folio grant evidence and the clock-free quarantine decision.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { initEdge, loadEdge, recoverKey } from '../edge-runtime.js'
import { createGrantSigner, verifyGrantEvidence, createEdgeRecovery, RECOVERY_CONFIG } from '../edge-recovery.js'

function fakePrisma(cfg = new Map()) {
  return {
    cfg,
    instanceConfig: {
      findUnique: async ({ where }) => (cfg.has(where.key) ? { value: cfg.get(where.key) } : null),
      upsert: async ({ where, create }) => cfg.set(where.key, create.value),
      update: async ({ where, data }) => cfg.set(where.key, data.value),
    },
    $queryRaw: async () => [{ id: randomUUID() }],
    posCommerceInbox: { findMany: async () => [] },
    offlineDevice: { findMany: async () => [] },
  }
}
async function edgeAt(root, companyId = randomUUID(), outletId = randomUUID()) {
  const prisma = fakePrisma()
  const dataDir = join(root, 'data'), custodyFile = join(root, 'custody.json')
  await initEdge({ dataDir, custodyFile, prisma, companyId, outletId, name: 'Lab', mode: 'HYBRID' })
  return { edge: await loadEdge({ dataDir, prisma }), prisma, dataDir, custodyFile }
}

test('grant evidence: genuine verifies; manipulated, invented, foreign, other terminal and stale are refused', async t => {
  const root = mkdtempSync(join(tmpdir(), 'edge-f03e-'))
  t.after(() => { assert.equal(dirname(root), tmpdir()); rmSync(root, { recursive: true }) })
  const a = await edgeAt(join(root, 'a'))
  const other = await edgeAt(join(root, 'b'), a.edge.identity.companyId, a.edge.identity.outletId)
  const device = { id: randomUUID(), companyId: a.edge.identity.companyId, terminalId: randomUUID() }
  const lease = { leaseId: randomUUID(), seriesId: randomUUID(), series: 'T1', outletId: a.edge.identity.outletId, terminalId: device.terminalId, from: 501, to: 1000, epoch: 0, purpose: 'NORMAL' }
  const ev = await createGrantSigner(a.edge)(lease, device)
  const declared = { leaseId: lease.leaseId, seriesId: lease.seriesId, from: 501, to: 1000, epoch: 0, purpose: 'NORMAL' }
  const check = (e, d = declared, dev = device, edge = a.edge, minGeneration = 1) => verifyGrantEvidence(e, { edge, device: dev, lease: d, minGeneration })
  assert.equal(await check(ev), null)
  assert.equal(await check(null), 'EVIDENCE_REQUIRED', 'a range with no evidence is never accepted on the register\'s word')
  assert.equal(await check(ev, { ...declared, to: 2000 }), 'EVIDENCE_RANGE_MISMATCH', 'widened range')
  assert.equal(await check(ev, { ...declared, from: 400 }), 'EVIDENCE_RANGE_MISMATCH', 'moved lower bound')
  assert.equal(await check({ ...ev, doc: { ...ev.doc, to: 2000 } }, { ...declared, to: 2000 }), 'EVIDENCE_SIGNATURE', 'edited signed document')
  assert.equal(await check(ev, declared, { ...device, id: randomUUID() }), 'EVIDENCE_OTHER_TERMINAL', 'another register presenting it')
  assert.equal(await check(ev, declared, { ...device, terminalId: randomUUID() }), 'EVIDENCE_OTHER_TERMINAL')
  const foreign = await createGrantSigner(other.edge)(lease, device)
  assert.equal(await check(foreign), 'EVIDENCE_FOREIGN_ISSUER', 'signed by another Edge of the same company and outlet')
  assert.equal(await check({ ...ev, publicKey: foreign.publicKey }), 'EVIDENCE_KEY_MISMATCH')
  assert.equal(await check(ev, declared, device, a.edge, 2), 'EVIDENCE_STALE_GENERATION', 'generation older than the backup')
  // After a key rotation (what a restore does) the earlier generation's evidence still verifies through the root.
  await recoverKey({ dataDir: a.dataDir, custodyFile: a.custodyFile, trust: { instanceId: 'i', trustVersion: 1, keys: [] }, storeUpdates: async () => {}, signTrustUpdate: async (u) => u })
  const rotated = await loadEdge({ dataDir: a.dataDir, prisma: a.prisma })
  assert.equal(rotated.identity.generation, 2)
  assert.equal(await check(ev, declared, device, rotated, 1), null)
})

test('quarantine hold uses the register boundary sequence, never timestamps', async () => {
  const prisma = fakePrisma()
  const restore = { state: 'RECOVERY_REQUIRED', restoreId: randomUUID(), since: 1000, restoredAt: 2000, backupGeneration: 1 }
  prisma.cfg.set(RECOVERY_CONFIG, JSON.stringify(restore))
  const rec = createEdgeRecovery({ prisma })
  const dev = { id: randomUUID(), companyId: randomUUID(), terminalId: randomUUID() }
  const sale = (seq, localAt) => ({ seq, opType: 'commerce.sale.commit', payload: { localAt } })
  assert.equal(await rec.hold(sale(3, 0), dev), true, 'a register that has not reported is held, whatever its clock says')
  assert.equal((await rec.reconcile(dev, { restoreId: restore.restoreId, boundarySeq: 10, ops: [], last: false })).boundarySeq, 10)
  assert.equal((await rec.reconcile(dev, { restoreId: restore.restoreId, boundarySeq: 99, ops: [], last: true })).boundarySeq, 10, 'the first boundary wins')
  for (const localAt of [0, 1999, 2000, 9e12]) {
    assert.equal(await rec.hold(sale(10, localAt), dev), false, `prior work processes (localAt ${localAt})`)
    assert.equal(await rec.hold(sale(11, localAt), dev), true, `new work waits (localAt ${localAt})`)
  }
  assert.equal(await rec.hold(sale(10, 5), dev), false, 'equal timestamps decide nothing')
  assert.equal(await rec.hold({ opType: 'commerce.sale.commit', payload: {} }, dev), true, 'no sequence: held')
  assert.equal((await rec.reconcile(dev, { restoreId: randomUUID(), boundarySeq: 1 })).code, 'NO_RECOVERY', 'another restore id')
  prisma.offlineDevice.findMany = async () => [{ id: dev.id, terminalId: dev.terminalId }, { id: 'lost', terminalId: 't' }]
  assert.deepEqual((await rec.complete('admin', { companyId: dev.companyId })).missing, ['lost'], 'a register that never reported blocks the close')
  const done = await rec.complete('admin', { companyId: dev.companyId, acceptMissing: ['lost'] })
  assert.deepEqual(done.data.acceptedMissing, ['lost'])
  assert.equal(await rec.hold(sale(50, 0), dev), false, 'after the close nothing is held')
})

test('reconcile answers unknown and divergent operations from the restored inbox', async () => {
  const prisma = fakePrisma()
  const restore = { state: 'RECOVERY_REQUIRED', restoreId: randomUUID() }
  prisma.cfg.set(RECOVERY_CONFIG, JSON.stringify(restore))
  const dev = { id: randomUUID(), companyId: randomUUID(), terminalId: randomUUID() }
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()]
  prisma.posCommerceInbox.findMany = async () => [{ opId: a, payloadHash: 'h-a', seq: 1 }, { opId: b, payloadHash: 'other', seq: 2 }]
  const r = await createEdgeRecovery({ prisma }).reconcile(dev, { restoreId: restore.restoreId, boundarySeq: 3, last: true, ops: [{ opId: a, seq: 1, hash: 'h-a' }, { opId: b, seq: 2, hash: 'h-b' }, { opId: c, seq: 3, hash: 'h-c' }] })
  assert.deepEqual(r.unknown, [c])
  assert.deepEqual(r.divergent, [b])
  assert.equal(JSON.parse(prisma.cfg.get(RECOVERY_CONFIG)).devices[dev.id].done, true)
})
