// F03-A: Runly Edge installation state. An Edge is the commercial authority of one establishment (company + outlet)
// for the terminals paired with it, over the LAN, without needing the internet.
//
// Data directory (never served, never shared with terminals):
//   edge.json            identity token (signed by the Edge root key), root PUBLIC key, CA certificate, local admins
//   secrets/signing.key  operational Ed25519 key (PKCS#8): signs grants and acks, like a central instance's key
//   secrets/ca.key       the Edge CA private key (ECDSA P-256): issues the server certificate for current addresses
// The root PRIVATE key is written once to a custody file OUTSIDE the data directory and is not needed to run: it
// only re-signs the identity (new generation) and signs trust updates (retirement of the operational key).
// The mode comes from the signed identity, never from an environment variable.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { signEdgeIdentity, verifyEdgeIdentity } from '@runly/local-identity'
import { generateKeyPair, privateKeyFromPkcs8, rawPublicKey, signerFor, verifyEd25519 } from '@runly/local-identity/node'
import { createEdgeCa, fingerprintOf } from './edge-pki.js'
import { createKeyStore } from './edge-keystore.js'

export const EDGE_VERSION = '0.1.0-f03a'
const kidOf = (publicKey) => createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)
const write = (file, data) => { mkdirSync(resolve(file, '..'), { recursive: true }); writeFileSync(file, data, { mode: 0o600 }) }
const inside = (dir, file) => { const r = relative(resolve(dir), resolve(file)); return !r.startsWith('..') && !isAbsolute(r) }

export class EdgeError extends Error { constructor(message, code) { super(message); this.code = code } }

/**
 * Creates an Edge. PERMANENT: for an existing company and outlet of this Edge's database. HYBRID (F03-C): the database
 * may be empty; company, outlet and catalog arrive from the central instance after linking and approval, and the
 * identity only CLAIMS the scope until the central registration confirms it. The mode is signed; it never changes later.
 */
export async function initEdge({ dataDir, custodyFile, prisma, companyId, outletId, name, mode = 'PERMANENT', now = Date.now() }) {
  if (!['PERMANENT', 'HYBRID'].includes(mode)) throw new EdgeError('Modo inválido.', 'INVALID_MODE')
  if (existsSync(join(dataDir, 'edge.json'))) throw new EdgeError('Este directorio ya tiene un Edge inicializado.', 'ALREADY_INITIALIZED')
  if (!custodyFile || inside(dataDir, custodyFile)) throw new EdgeError('La custodia de la clave raíz debe quedar fuera del directorio de datos.', 'CUSTODY_INSIDE_DATA')
  if (existsSync(custodyFile)) throw new EdgeError('El archivo de custodia ya existe.', 'CUSTODY_EXISTS')
  const outlet = mode === 'HYBRID' ? true : await prisma.posOutlet.findFirst({ where: { id: outletId, companyId } })
  if (!outlet) throw new EdgeError('La sucursal no pertenece a la empresa en esta base de datos.', 'SCOPE_NOT_FOUND')
  const existing = await prisma.instanceConfig.findUnique({ where: { key: 'instance_id' } })
  const [{ id }] = existing ? [{ id: existing.value }] : await prisma.$queryRaw`SELECT uuidv7()::text AS id`
  if (existing) {
    const prior = await prisma.instanceConfig.findUnique({ where: { key: 'edge_id' } })
    if (prior?.value !== existing.value) throw new EdgeError('Esta base de datos ya pertenece a otra instancia.', 'DATABASE_OWNED')
  }
  const root = generateKeyPair(), signing = generateKeyPair()
  const ca = createEdgeCa({ edgeId: id })
  const identity = await signEdgeIdentity({ edgeId: id, mode, name, companyId, outletId, signingKid: kidOf(signing.publicKey), caFingerprint: ca.fingerprint, generation: 1, createdAt: now },
    { kid: 'root', sign: signerFor(root.privateKey) })
  write(custodyFile, JSON.stringify({ v: 'runly.edge-root-custody/v1', edgeId: id, publicKey: root.publicKey, pkcs8: root.pkcs8 }))
  createKeyStore(dataDir).writeMany([['secrets/signing.key', signing.pkcs8], ['secrets/ca.key', ca.caKeyPem]])
  write(join(dataDir, 'edge.json'), JSON.stringify({ v: 1, identity, rootKey: { kid: 'root', publicKey: root.publicKey }, caCertPem: ca.caCertPem, admins: [] }, null, 1))
  for (const [key, value] of [['instance_id', id], ['edge_id', id]]) await prisma.instanceConfig.upsert({ where: { key }, update: { value }, create: { key, value } })
  return { edgeId: id, fingerprint: ca.fingerprint, rootPublicKey: root.publicKey }
}

/** Loads and VERIFIES an Edge: identity signature, operational key, CA, and that the database is this Edge's. */
export async function loadEdge({ dataDir, prisma }) {
  const file = join(dataDir, 'edge.json')
  if (!existsSync(file)) throw new EdgeError('Edge sin inicializar.', 'NOT_INITIALIZED')
  const state = JSON.parse(readFileSync(file, 'utf8'))
  const v = await verifyEdgeIdentity(state.identity, { rootKey: state.rootKey, verify: verifyEd25519 })
  if (!v.ok) throw new EdgeError(`Identidad del Edge inválida (${v.code}).`, 'IDENTITY_INVALID')
  const [signingBytes, caKeyBytes] = createKeyStore(dataDir).readMany(['secrets/signing.key', 'secrets/ca.key'])
  const signingPkcs8 = signingBytes.toString('utf8').trim()
  if (kidOf(rawPublicKey(privateKeyFromPkcs8(signingPkcs8))) !== v.identity.signingKid) throw new EdgeError('La clave operativa no corresponde a la identidad.', 'SIGNING_KEY_MISMATCH')
  if (fingerprintOf(state.caCertPem) !== v.identity.caFingerprint) throw new EdgeError('La CA no corresponde a la identidad.', 'CA_MISMATCH')
  const dbEdge = await prisma.instanceConfig.findUnique({ where: { key: 'edge_id' } })
  const dbInstance = await prisma.instanceConfig.findUnique({ where: { key: 'instance_id' } })
  if (dbEdge?.value !== v.identity.edgeId || dbInstance?.value !== v.identity.edgeId) throw new EdgeError('La base de datos no pertenece a este Edge.', 'DATABASE_MISMATCH')
  if (state.upstream && v.identity.mode !== 'HYBRID') throw new EdgeError('Un Edge permanente no tiene instancia superior.', 'MODE_MISMATCH')
  return {
    identity: v.identity, identityToken: state.identity, rootKey: state.rootKey, caCertPem: state.caCertPem, caKeyPem: caKeyBytes.toString('utf8'),
    signingPkcs8, admins: state.admins ?? [], dataDir, upstream: state.upstream ?? null,
  }
}

/**
 * F03-C: persists the hybrid Edge's link to its central instance (url, pinned CA, central trust, registration, link
 * state, last accepted delegation). Atomic replace, so a crash never leaves a half-written edge.json.
 */
export function saveUpstream(dataDir, upstream) {
  const file = join(dataDir, 'edge.json'), state = JSON.parse(readFileSync(file, 'utf8'))
  if (!['HYBRID'].includes(JSON.parse(Buffer.from(state.identity.split('.')[0], 'base64url').toString('utf8')).mode)) throw new EdgeError('Solo un Edge híbrido se vincula a una instancia superior.', 'MODE_MISMATCH')
  write(`${file}.tmp`, JSON.stringify({ ...state, upstream }, null, 1))
  renameSync(`${file}.tmp`, file)
}

// ---- local administrators (no cloud session needed) ----------------------------------------------------------
const hash = (password, salt) => scryptSync(password, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
export function addAdmin({ dataDir, identifier, password, profileId }) {
  if (String(password ?? '').length < 10) throw new EdgeError('La contraseña debe tener al menos 10 caracteres.', 'WEAK_PASSWORD')
  const file = join(dataDir, 'edge.json'), state = JSON.parse(readFileSync(file, 'utf8'))
  const salt = randomBytes(16)
  state.admins = [...(state.admins ?? []).filter((a) => a.identifier !== identifier), { identifier, profileId, salt: salt.toString('base64'), hash: hash(password, salt).toString('base64') }]
  write(file, JSON.stringify(state, null, 1))
}
export function checkAdmin(admins, identifier, password) {
  const a = admins.find((x) => x.identifier === identifier)
  const expected = a ? Buffer.from(a.hash, 'base64') : Buffer.alloc(32)
  const got = hash(String(password ?? ''), a ? Buffer.from(a.salt, 'base64') : Buffer.alloc(16)) // same cost for unknown users
  return a && timingSafeEqual(expected, got) ? a : null
}

// ---- custody-authorized recovery (F03-D checkpoint 1) -------------------------------------------------------------
// Both operations need the root custody file, which lives OUTSIDE the data directory: whoever only has the data
// directory or the database cannot reset an administrator or replace the operational key. There is no universal
// credential. Run them with the Edge service stopped for recover-key (it rewrites the identity and the signing key).
export function openCustody(dataDir, custodyFile) {
  if (!custodyFile || inside(dataDir, custodyFile)) throw new EdgeError('La custodia de la clave raíz debe quedar fuera del directorio de datos.', 'CUSTODY_INSIDE_DATA')
  const state = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8'))
  let custody
  try { custody = JSON.parse(readFileSync(custodyFile, 'utf8')) } catch { throw new EdgeError('No se pudo leer la custodia.', 'CUSTODY_UNREADABLE') }
  const claims = JSON.parse(Buffer.from(state.identity.split('.')[0], 'base64url').toString('utf8'))
  if (custody?.v !== 'runly.edge-root-custody/v1' || custody.edgeId !== claims.edgeId || custody.publicKey !== state.rootKey.publicKey) throw new EdgeError('La custodia no corresponde a este Edge.', 'CUSTODY_MISMATCH')
  const privateKey = privateKeyFromPkcs8(custody.pkcs8)
  if (rawPublicKey(privateKey) !== custody.publicKey) throw new EdgeError('La custodia está dañada.', 'CUSTODY_CORRUPT')
  return { state, claims, privateKey }
}

/** Replaces (or creates) a local administrator's password, authorized by the root custody. */
export function resetAdmin({ dataDir, custodyFile, identifier, password, profileId }) {
  const { state } = openCustody(dataDir, custodyFile)
  const existing = (state.admins ?? []).find((a) => a.identifier === identifier)
  const profile = existing?.profileId ?? profileId
  if (!profile) throw new EdgeError('Indica el perfil del administrador nuevo.', 'PROFILE_REQUIRED')
  addAdmin({ dataDir, identifier, password, profileId: profile })
  return { identifier, profileId: profile, replaced: Boolean(existing) }
}

/**
 * Retires the operational key: new key, identity re-signed by the root with the next generation, and a RETIRE trust
 * update signed by the root (the recovery authority terminals pinned) that retires every earlier key and adds the new
 * one. Terminals apply it at their next renewal; anything signed later by an old key is refused.
 * `trust` is the instance's current trust view (offline-device-service trust()) and `storeUpdates(list)` persists it.
 */
export async function recoverKey({ dataDir, custodyFile, trust, storeUpdates, signTrustUpdate, now = Date.now() }) {
  const { state, claims, privateKey } = openCustody(dataDir, custodyFile)
  const next = generateKeyPair(), kid = kidOf(next.publicKey)
  const update = await signTrustUpdate({ instanceId: trust.instanceId, trustVersion: trust.trustVersion + 1, action: 'RETIRE', retireKids: trust.keys.map((k) => k.kid), keepKids: [], addKeys: [{ kid, publicKey: next.publicKey }], minGrantSerial: 0 }, signerFor(privateKey))
  const identity = await signEdgeIdentity({ edgeId: claims.edgeId, mode: claims.mode, name: claims.name, companyId: claims.companyId, outletId: claims.outletId, signingKid: kid, caFingerprint: claims.caFingerprint, generation: claims.generation + 1, createdAt: now },
    { kid: 'root', sign: signerFor(privateKey) })
  // Order: the update is published first (verify-only until the new key is in place), then key and identity swap atomically.
  await storeUpdates([...(trust.trustUpdates ?? []), update])
  // Key first, identity second (each an atomic replace): a crash in between fails closed at load (SIGNING_KEY_MISMATCH)
  // and is repaired by running recover-key again with the custody.
  const ks = createKeyStore(dataDir)
  ks.write('secrets/signing.key', next.pkcs8)
  ks.write('edge.json', JSON.stringify({ ...state, identity }, null, 1))
  return { generation: claims.generation + 1, kid, retired: trust.keys.map((k) => k.kid), trustVersion: update.trustVersion }
}
