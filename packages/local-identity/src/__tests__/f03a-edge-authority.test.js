// F03-A: Edge authority matrix, signed Edge identity, central delegation with expiry and fencing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authorityFor, edgeMay, signEdgeIdentity, verifyEdgeIdentity, signDelegation, verifyDelegation, fenced, RESOURCES, OPERATIONS, AUTHORITY_MATRIX } from '../index.js'
import { generateKeyPair, signerFor, verifyEd25519 } from '../node-crypto.js'

test('authority matrix: one holder per operation, terminals only inside their leases, a replicated catalog is not authority to sell', () => {
  for (const [res, ops] of Object.entries(AUTHORITY_MATRIX)) { assert.ok(RESOURCES.includes(res)); for (const op of Object.keys(ops)) assert.ok(OPERATIONS.includes(op)) }
  assert.equal(authorityFor({ topology: 'CENTRAL', resource: 'inventory', op: 'consume' }).holder, 'central')
  assert.equal(authorityFor({ topology: 'EDGE_PERMANENT', resource: 'inventory', op: 'consume' }).holder, 'edge')
  // Hybrid: central keeps everything not delegated; a catalog read delegation does not make the Edge a stock authority.
  const delegation = { resources: { catalog: ['read'] } }
  assert.equal(authorityFor({ topology: 'EDGE_HYBRID', resource: 'catalog', op: 'read', delegation }).holder, 'edge')
  assert.equal(authorityFor({ topology: 'EDGE_HYBRID', resource: 'inventory', op: 'consume', delegation }).holder, 'central')
  assert.equal(authorityFor({ topology: 'EDGE_HYBRID', resource: 'sales', op: 'issue', delegation }).holder, 'terminal')
  assert.equal(authorityFor({ topology: 'EDGE_PERMANENT', resource: 'audit', op: 'consolidate' }).code, 'NO_UPSTREAM')
  assert.equal(authorityFor({ topology: 'CENTRAL', resource: 'sales', op: 'reserve' }).code, 'NO_AUTHORITY')
  // F03-B serves shared stock, folio leases, sales/cash consolidation and refunds for a PERMANENT Edge only; terminal
  // stock quotas (inventory.reserve) stay unimplemented under an Edge: the ledger is the only stock authority.
  assert.deepEqual(edgeMay({ topology: 'EDGE_PERMANENT', resource: 'catalog', op: 'read' }), { ok: true })
  for (const [resource, op] of [['inventory', 'consume'], ['inventory', 'return'], ['folios', 'reserve'], ['sales', 'consolidate'], ['cashSessions', 'consolidate'], ['refunds', 'return'], ['refunds', 'consolidate']]) {
    assert.deepEqual(edgeMay({ topology: 'EDGE_PERMANENT', resource, op }), { ok: true }, `${resource}.${op}`)
    // A hybrid Edge with no delegation, or with an unrelated one, never gets the same authority.
    assert.equal(edgeMay({ topology: 'EDGE_HYBRID', resource, op }).code, 'NOT_EDGE_AUTHORITY', `hybrid ${resource}.${op}`)
    assert.equal(edgeMay({ topology: 'EDGE_HYBRID', resource, op, delegation }).code, 'NOT_EDGE_AUTHORITY')
  }
  // F03-D: reserving stock for contingency quotas is implemented. F05-B: a permanent Edge configures receipt designs; a
  // hybrid one never does unless delegated (the central bundle only names documentConfig/read).
  assert.deepEqual(edgeMay({ topology: 'EDGE_PERMANENT', resource: 'inventory', op: 'reserve' }), { ok: true })
  assert.deepEqual(edgeMay({ topology: 'EDGE_PERMANENT', resource: 'documentConfig', op: 'configure' }), { ok: true })
  assert.equal(edgeMay({ topology: 'EDGE_HYBRID', resource: 'documentConfig', op: 'configure', delegation: { resources: { documentConfig: ['read'] } } }).code, 'NOT_EDGE_AUTHORITY')
  assert.deepEqual(edgeMay({ topology: 'EDGE_HYBRID', resource: 'sales', op: 'consolidate', delegation: { resources: { sales: ['consolidate'] } } }), { ok: true })
  assert.equal(edgeMay({ topology: 'EDGE_HYBRID', resource: 'catalog', op: 'configure', delegation }).code, 'NOT_EDGE_AUTHORITY')
})

test('Edge identity: signed by its root key; any edit, another key or a missing field is refused', async () => {
  const root = generateKeyPair(), other = generateKeyPair()
  const claims = { edgeId: 'e1', mode: 'PERMANENT', name: 'Sucursal', companyId: 'c1', outletId: 'o1', signingKid: 'k', caFingerprint: 'ab', generation: 1, createdAt: 1 }
  const token = await signEdgeIdentity(claims, { kid: 'root', sign: signerFor(root.privateKey) })
  const rootKey = { kid: 'root', publicKey: root.publicKey }
  assert.equal((await verifyEdgeIdentity(token, { rootKey, verify: verifyEd25519 })).identity.mode, 'PERMANENT')
  assert.equal((await verifyEdgeIdentity(token, { rootKey: { kid: 'root', publicKey: other.publicKey }, verify: verifyEd25519 })).code, 'BAD_SIGNATURE')
  const [p, s] = token.split('.'); const edited = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), mode: 'HYBRID' })).toString('base64url')
  assert.equal((await verifyEdgeIdentity(`${edited}.${s}`, { rootKey, verify: verifyEd25519 })).code, 'BAD_SIGNATURE', 'the mode cannot be flipped without the root key')
  const bad = await signEdgeIdentity({ ...claims, outletId: undefined }, { kid: 'root', sign: signerFor(root.privateKey) })
  assert.equal((await verifyEdgeIdentity(bad, { rootKey, verify: verifyEd25519 })).code, 'MALFORMED')
})

test('delegation: central key only, this Edge only, always expires, and an older generation is fenced', async () => {
  const central = generateKeyPair(), rogue = generateKeyPair()
  const trust = { instanceId: 'central', keys: [{ kid: 'c1', publicKey: central.publicKey }] }
  const base = { centralInstanceId: 'central', edgeId: 'e1', edgeKey: 'x', companyId: 'c', outletId: 'o', generation: 3, resources: { catalog: ['read'], identity: ['read', 'issue'] }, notBefore: 1000, notAfter: 2000 }
  const sign = (c, k = central, kid = 'c1') => signDelegation(c, { kid, sign: signerFor(k.privateKey) })
  const v = (t, o = {}) => verifyDelegation(t, { trust, edgeId: 'e1', now: 1500, minGeneration: 3, verify: verifyEd25519, ...o })
  assert.equal((await v(await sign(base))).ok, true)
  assert.equal((await v(await sign(base, rogue))).code, 'BAD_SIGNATURE')
  assert.equal((await v(await sign(base, rogue, 'zz'))).code, 'UNKNOWN_KEY')
  assert.equal((await v(await sign({ ...base, edgeId: 'e2' }))).code, 'WRONG_EDGE')
  assert.equal((await v(await sign({ ...base, notAfter: undefined }))).code, 'NO_EXPIRY', 'no permanent remote authority')
  assert.equal((await v(await sign(base), { now: 2000 })).code, 'EXPIRED')
  assert.equal((await v(await sign({ ...base, generation: 2 }))).code, 'FENCED')
  assert.equal((await v(await sign({ ...base, resources: { stock: ['steal'] } }))).code, 'MALFORMED')
  assert.equal(fenced({ opGeneration: 2, currentGeneration: 3 }), true)
  assert.equal(fenced({ opGeneration: 3, currentGeneration: 3 }), false)
  assert.equal(fenced({ opGeneration: undefined, currentGeneration: 1 }), true)
})
