import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { canonicalJson, payloadHash, sealEnvelope, validateEnvelopeV2, classifyArrival, computeTotals } from '../commerce-v2.js'
import { decideLine, validateQuota } from '../stock-contracts.js'
import { assertQuantity } from '../units-contract.js'
import { initialTrust, applyTrustUpdate, trustUpdateMessage, grantAcceptable } from '../trust-recovery.js'
import { generateKeyPair, signerFor, verifyB64 } from '../node-crypto.js'
import { b64urlEncode } from '../grant.js'
import { canonicalJson as serverCanonical, payloadHash as serverHash } from '../../../../apps/api/src/routes/pos/pos-folio-service.js'

const sha = (s) => createHash('sha256').update(s).digest('hex')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const vectors = JSON.parse(readFileSync(new URL('../vectors/identity-vectors.json', import.meta.url), 'utf8'))

test('canonical JSON and its hash are the shared vectors (Rust runs the same file) and equal the server implementation', () => {
  for (const c of vectors.cases) { assert.equal(canonicalJson(c.value), c.canonical); assert.equal(sha(c.canonical), c.sha256); assert.equal(serverCanonical(c.value), c.canonical); assert.equal(serverHash(c.value), c.sha256) }
  assert.throws(() => canonicalJson({ a: 1.5 }), /NON_INTEGER_NUMBER/, 'floats never enter a hash')
})

const line = (n, qty = '2.000', price = '10.00', rate = '16.0000', included = false) => ({ quantity: qty, snapshot: { itemId: `it-${n}`, productId: `p-${n}`, sku: `S${n}`, name: `Producto ${n}`, currency: 'MXN', unitPrice: price, priceVersion: 3, tax: { rate, included } } })
function body(over = {}) {
  const t = computeTotals([line(1), line(2, '1.500', '33.33', '8.0000', true)])
  return { contractVersion: 2, kind: 'SALE', opId: id(1), saleId: id(2), deviceId: id(3), companyId: id(4), outletId: id(5), terminalId: id(6), operatorId: id(7), seriesId: id(8), leaseId: id(9),
    seq: 1, grantSerial: 4, policyVersion: 1, restoreEpoch: 0, seriesGeneration: 1, folio: { series: 'CTR-C01-A', number: 128, text: 'CTR-C01-A-00000128' }, localAt: 1_700_000_000_000, clockHighWater: 1_700_000_000_000,
    dependsOn: [id(10)], snapshotRef: { projectionVersion: 1, outletId: id(5), manifestDigest: 'a'.repeat(64), completedAt: 1_699_999_000_000 },
    lines: t.lines, totals: { netBase: t.netBase, taxAmount: t.taxAmount, totalAmount: t.totalAmount }, ...over }
}

test('envelope v2: a sealed sale validates; any tampering with lines, folio or totals is detected', () => {
  const env = sealEnvelope(body(), sha)
  assert.deepEqual(validateEnvelopeV2(env, { sha256Hex: sha }), [])
  const tamper = (f) => { const c = structuredClone(env); f(c); return validateEnvelopeV2(c, { sha256Hex: sha }) }
  assert.ok(tamper((c) => { c.lines[0].snapshot.unitPrice = '1.00' }).length, 'price changed')
  assert.ok(tamper((c) => { c.folio.number = 129 }).some((x) => x === 'folio' || x === 'integrity'))
  assert.ok(tamper((c) => { c.totals.totalAmount = '0.01' }).includes('totals do not match the lines'))
  assert.ok(validateEnvelopeV2({ ...env, kind: 'REFUND', dependsOn: [] }).includes('refund needs the original sale'))
  assert.ok(validateEnvelopeV2({ ...env, contractVersion: 1 }).includes('contractVersion'))
  const totals = env.totals
  assert.equal(totals.totalAmount, computeTotals(env.lines).totalAmount, 'the stored total is the exact arithmetic result, never recomputed from the current catalog')
})

test('server verdicts: accepted, duplicate months later, grave identity/folio conflicts, out of order, revoked', () => {
  const env = sealEnvelope(body(), sha), h = env.integrity.payloadHash
  const known = (o = {}) => ({ byIdentity: null, byOp: null, byFolio: null, lastSeq: 0, series: { status: 'ACTIVE' }, leaseCovers: true, dependenciesKnown: true, deviceRevoked: false, ...o })
  assert.equal(classifyArrival(env, known()).verdict, 'ACKED')
  assert.equal(classifyArrival(env, known({ byIdentity: { payloadHash: h } })).verdict, 'DUPLICATE')
  const g = classifyArrival(env, known({ byIdentity: { payloadHash: 'f'.repeat(64) } }))
  assert.deepEqual([g.verdict, g.severity], ['IDENTITY_CONFLICT', 'GRAVE'])
  assert.equal(classifyArrival(env, known({ byOp: { saleId: id(99) } })).verdict, 'IDENTITY_CONFLICT')
  assert.equal(classifyArrival(env, known({ byFolio: { saleId: id(99) } })).verdict, 'FOLIO_CONFLICT')
  assert.equal(classifyArrival(env, known({ dependenciesKnown: false })).verdict, 'RECONCILE')
  assert.equal(classifyArrival(env, known({ lastSeq: 5 })).outOfOrder, true)
  assert.equal(classifyArrival(env, known({ leaseCovers: false })).verdict, 'LEASE_INVALID')
  assert.equal(classifyArrival(env, known({ series: { status: 'REVOKED' } })).verdict, 'LEASE_INVALID', 'a clone-revoked series is not accepted')
  assert.equal(classifyArrival(env, known({ series: { status: 'REVOKED', acceptsLate: true } })).verdict, 'ACKED', 'a legitimately replaced device can still deliver its old pending sales')
  assert.equal(classifyArrival(env, known({ deviceRevoked: true })).verdict, 'DEVICE_REVOKED')
})

test('stock contract: absence of information is never unlimited stock; quotas bound disconnected tills', () => {
  const quota = { itemId: 'i', terminalId: 't', assignmentId: 'a', assigned: '5.000', version: 1, expiresAt: 2000 }
  assert.deepEqual(validateQuota(quota), [])
  const d = (o) => decideLine({ qty: '1', now: 1000, ...o })
  assert.equal(d({ item: { trackStock: false } }).allow, true)
  assert.equal(d({ item: {} }).availability, 'UNKNOWN', 'missing trackStock flag does not mean unlimited')
  assert.equal(d({ item: { trackStock: true } }).allow, false, 'tracked item with no quota is blocked')
  assert.equal(d({ item: { trackStock: true, informative: '99' } }).availability, 'INFORMATIVE')
  assert.equal(d({ item: { trackStock: true }, quota, soldLocal: '4' }).allow, true, 'the last unit of the quota')
  assert.equal(d({ item: { trackStock: true }, quota, soldLocal: '5' }).reason, 'QUOTA_EXCEEDED')
  assert.equal(d({ item: { trackStock: true }, quota, now: 3000 }).allow, false, 'expired quota')
  const neg = d({ item: { trackStock: true, policy: 'ALLOW_NEGATIVE' }, quota, soldLocal: '5' })
  assert.deepEqual([neg.allow, neg.availability, neg.reconcile], [true, 'EXCEPTION_ALLOWED', true])
  assert.equal(d({ item: { trackStock: true, policy: 'ONLINE_ONLY' }, quota }).reason, 'REQUIRES_CONNECTION')
  assert.equal(d({ item: { trackStock: false }, qty: '0' }).reason, 'INVALID_QUANTITY')
  // Two disconnected tills each holding 5: together they can never sell more than the 10 assigned.
  let a = 0, b = 0; for (let i = 0; i < 20; i++) { if (d({ item: { trackStock: true }, quota, soldLocal: String(a) }).allow) a++; if (d({ item: { trackStock: true }, quota, soldLocal: String(b) }).allow) b++ }
  assert.equal(a + b, 10)
})

test('units: only whole pieces are enabled until Commerce Pro / Device Hub', () => {
  assert.equal(assertQuantity('3').ok, true)
  assert.equal(assertQuantity('1.500').reason, 'FRACTION_NOT_ALLOWED')
  assert.equal(assertQuantity('1', 'KG').reason, 'UNIT_NOT_ENABLED')
  assert.equal(assertQuantity('0').reason, 'INVALID_QUANTITY')
  assert.equal(assertQuantity('1', 'XX').reason, 'UNKNOWN_UNIT')
})

test('trust recovery: rotation extends; retirement needs the independent recovery authority; no rollback', async () => {
  const sign = async (kp, msg) => b64urlEncode(await signerFor(kp.privateKey)(new TextEncoder().encode(msg)))
  const root = generateKeyPair(), recovery = generateKeyPair(), next = generateKeyPair(), attacker = generateKeyPair()
  const s0 = initialTrust({ instanceId: 'inst', keys: [{ kid: 'k1', publicKey: root.publicKey }], recoveryKey: recovery.publicKey })
  const upd = async (o, signer, extra = {}) => { const u = { instanceId: 'inst', trustVersion: 2, action: 'ROTATE', addKeys: [{ kid: 'k2', publicKey: next.publicKey }], retireKids: [], minGrantSerial: 0, signedBy: 'k1', ...o }; return { ...u, signature: await sign(signer, trustUpdateMessage(u)), ...extra } }
  const r1 = await applyTrustUpdate(s0, await upd({}, root), verifyB64)
  assert.equal(r1.ok, true); assert.equal(r1.state.keys.length, 2)
  // The compromised key cannot retire itself, nor anything else.
  const bad = await applyTrustUpdate(r1.state, await upd({ trustVersion: 3, action: 'RETIRE', retireKids: ['k1'], minGrantSerial: 50 }, root), verifyB64)
  assert.equal(bad.code, 'RECOVERY_SIGNATURE_REQUIRED')
  const noRetireViaRotate = await applyTrustUpdate(r1.state, await upd({ trustVersion: 3, retireKids: ['k1'], addKeys: [] }, root), verifyB64)
  assert.equal(noRetireViaRotate.code, 'ROTATE_CANNOT_RETIRE')
  // F03-A (v2): k2 was endorsed by k1, so it falls with k1 unless the recovery authority keeps it explicitly.
  assert.equal((await applyTrustUpdate(r1.state, await upd({ trustVersion: 3, action: 'RETIRE', retireKids: ['k1'], addKeys: [], minGrantSerial: 50 }, recovery), verifyB64)).code, 'WOULD_LEAVE_NO_KEY')
  const ok = await applyTrustUpdate(r1.state, await upd({ trustVersion: 3, action: 'RETIRE', retireKids: ['k1'], keepKids: ['k2'], addKeys: [], minGrantSerial: 50 }, recovery), verifyB64)
  assert.equal(ok.ok, true); assert.deepEqual(ok.state.keys.map((k) => k.kid), ['k2'])
  assert.equal(grantAcceptable(ok.state, { kid: 'k1', serial: 99 }), false, 'a grant signed by the retired key is refused')
  assert.equal(grantAcceptable(ok.state, { kid: 'k2', serial: 49 }), false, 'below the recovery floor')
  assert.equal(grantAcceptable(ok.state, { kid: 'k2', serial: 50 }), true)
  // Anti-rollback, gaps, wrong instance, unknown signer, and leaving no key.
  assert.equal((await applyTrustUpdate(ok.state, await upd({ trustVersion: 2 }, recovery), verifyB64)).code, 'ROLLBACK')
  assert.equal((await applyTrustUpdate(ok.state, await upd({ trustVersion: 9, addKeys: [{ kid: 'k3', publicKey: attacker.publicKey }] }, recovery, {}), verifyB64)).code, 'VERSION_GAP')
  assert.equal((await applyTrustUpdate(ok.state, await upd({ instanceId: 'other', trustVersion: 4 }, recovery), verifyB64)).code, 'OTHER_INSTANCE')
  assert.equal((await applyTrustUpdate(ok.state, await upd({ trustVersion: 4, signedBy: 'zz' }, attacker), verifyB64)).code, 'BAD_SIGNATURE')
  assert.equal((await applyTrustUpdate(ok.state, await upd({ trustVersion: 4, action: 'RETIRE', retireKids: ['k2'], addKeys: [] }, recovery), verifyB64)).code, 'WOULD_LEAVE_NO_KEY')
  assert.equal((await applyTrustUpdate({ ...s0, recoveryKey: undefined }, await upd({}, root), verifyB64)).code, 'NO_RECOVERY_AUTHORITY', 'legacy devices fall back to re-provisioning')
  assert.equal(s0.keys.length, 1, 'input state is never mutated')
})

test('rc.4 A-1: a line snapshot without SKU is valid (catalog contract), an empty or blank SKU is not', async () => {
  const { validateLineSnapshot } = await import('../commerce-contracts.js')
  const base = { itemId: 'i', productId: 'p', name: 'Chilaquiles', currency: 'MXN', unitPrice: '129.00', priceVersion: 1, tax: { rate: '0.1600', included: true } }
  assert.deepEqual(validateLineSnapshot({ ...base, sku: null }), [])
  assert.deepEqual(validateLineSnapshot(base), [])
  assert.deepEqual(validateLineSnapshot({ ...base, sku: 'CAFE-1' }), [])
  assert.deepEqual(validateLineSnapshot({ ...base, sku: '' }), ['sku'])
  assert.deepEqual(validateLineSnapshot({ ...base, sku: '  ' }), ['sku'])
  assert.deepEqual(validateLineSnapshot({ ...base, sku: 7 }), ['sku'])
})
