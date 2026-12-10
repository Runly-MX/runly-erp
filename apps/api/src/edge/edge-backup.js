// F03-D checkpoint 3: encrypted, authenticated Edge backups with an independent recovery authority.
//
// A backup holds the Edge database (pg_dump custom format) and the data directory files (identity, CA, keys) through
// the key store. Protection:
//   - confidentiality: AES-256-GCM with a random data key; the data key is wrapped (X25519 + HKDF-SHA256 + AES-256-GCM)
//     to a RECOVERY public key whose private half is generated once and kept offline, apart from the Edge machine and
//     apart from the root custody. Nothing ties the backup to this Windows machine (no DPAPI), so it restores elsewhere.
//   - authenticity: the manifest is signed with the Edge operational key; the manifest carries the root-signed identity
//     that names that key, so a restore verifies it against the root custody's public key (another Edge's or another
//     company's backup is refused before anything is decrypted).
//   - integrity: SHA-256 of the ciphertext and of the plaintext in the signed manifest, plus the GCM tags.
// Restoring needs THREE things: the backup file, the recovery private key and the root custody. Holding only the backup
// (or only the data directory) is not enough to read it or to stand up a second authority.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import { readFileSync, readdirSync, rmSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { verifyEdgeIdentity } from '@runly/local-identity'
import { verifyEd25519, signerFor, privateKeyFromPkcs8, rawPublicKey } from '@runly/local-identity/node'
import { EdgeError } from './edge-runtime.js'
import { EDGE_SECRET_FILES } from './edge-keystore.js'

export const BACKUP_VERSION = 'runly.edge-backup/v1'
export const RECOVERY_KEY_VERSION = 'runly.edge-backup-recovery/v1'
const sha = (b) => createHash('sha256').update(b).digest('hex')
const kidOf = (b64) => sha(Buffer.from(b64, 'base64')).slice(0, 16)
const edgeKid = (publicKey) => createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)
const claimsOf = (token) => JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'))
const fail = (message, code) => { throw new EdgeError(message, code) }

/** Generates the recovery authority: { private: file content to keep offline, public: file content for the Edge }. */
export function generateRecoveryKey() {
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const kid = kidOf(pub)
  return { kid, public: { v: RECOVERY_KEY_VERSION, kid, publicKey: pub }, private: { v: RECOVERY_KEY_VERSION, kid, publicKey: pub, pkcs8: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') } }
}

const kek = (shared, salt) => Buffer.from(hkdfSync('sha256', shared, Buffer.from(salt), Buffer.from(`${BACKUP_VERSION} data-key`), 32))
const seal = (key, plain, aad) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad)); const ct = Buffer.concat([c.update(plain), c.final()]); return { iv, tag: c.getAuthTag(), ct } }
const open = (key, iv, tag, ct, aad) => { const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64')); d.setAAD(Buffer.from(aad)); d.setAuthTag(Buffer.from(tag, 'base64')); return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]) }

/**
 * Writes one backup file into `outDir` and returns its manifest. `dump` = database bytes, `keyStore` = edge key store,
 * `edge` = loaded Edge (identity, rootKey, signingPkcs8), `recipient` = public recovery key file content.
 */
export async function createBackup({ outDir, edge, keyStore, dump, recipient, schema, now = Date.now() }) {
  if (recipient?.v !== RECOVERY_KEY_VERSION || !recipient.publicKey || recipient.pkcs8) fail('La clave pública de recuperación no es válida (nunca la privada).', 'RECOVERY_KEY_INVALID')
  const id = edge.identity, backupId = randomUUID(), aad = `${BACKUP_VERSION}|${backupId}|${id.edgeId}`
  const files = Object.fromEntries(EDGE_SECRET_FILES.map((f) => [f, keyStore.read(f).toString('base64')]))
  const plain = gzipSync(Buffer.from(JSON.stringify({ files, dump: dump.toString('base64') })))
  const dataKey = randomBytes(32)
  const body = seal(dataKey, plain, aad)
  const eph = generateKeyPairSync('x25519')
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: createPublicKey({ key: Buffer.from(recipient.publicKey, 'base64'), format: 'der', type: 'spki' }) })
  const wrap = seal(kek(shared, backupId), dataKey, aad)
  const manifest = JSON.stringify({
    backupId, edgeId: id.edgeId, companyId: id.companyId, outletId: id.outletId, mode: id.mode, generation: id.generation, createdAt: now, schema,
    identity: edge.identityToken, rootPublicKey: edge.rootKey.publicKey, signingPublicKey: rawPublicKey(privateKeyFromPkcs8(edge.signingPkcs8)),
    recipient: { kid: recipient.kid ?? kidOf(recipient.publicKey), epk: eph.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), iv: wrap.iv.toString('base64'), tag: wrap.tag.toString('base64'), wrapped: wrap.ct.toString('base64') },
    payload: { iv: body.iv.toString('base64'), tag: body.tag.toString('base64'), cipherSha256: sha(body.ct), plainSha256: sha(plain), bytes: body.ct.length },
  })
  return signerFor(privateKeyFromPkcs8(edge.signingPkcs8))(Buffer.from(manifest)).then((sig) => {
    mkdirSync(outDir, { recursive: true })
    const name = `runly-edge-${id.edgeId.slice(-8)}-${new Date(now).toISOString().replace(/[:.]/g, '-')}.rbk`
    const tmp = join(outDir, `${name}.tmp`)
    writeFileSync(tmp, JSON.stringify({ v: BACKUP_VERSION, manifest, sig: Buffer.from(sig).toString('base64'), ct: body.ct.toString('base64') }), { mode: 0o600 })
    renameSync(tmp, join(outDir, name)) // a crash never leaves a half backup under the final name
    return { file: join(outDir, name), ...JSON.parse(manifest) }
  })
}

/** Keeps the newest `keep` backups of THIS Edge in `dir`; other files (and other Edges' backups) are never touched. */
export function pruneBackups({ dir, edgeId, keep }) {
  if (!Number.isInteger(keep) || keep < 1) fail('La retención debe conservar al menos un respaldo.', 'VALIDATION_ERROR')
  const mine = readdirSync(dir).filter((f) => f.endsWith('.rbk')).flatMap((f) => {
    try { const m = JSON.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')).manifest); return m.edgeId === edgeId ? [{ f, at: m.createdAt }] : [] } catch { return [] }
  }).sort((a, b) => b.at - a.at)
  const removed = mine.slice(keep).map((x) => x.f)
  for (const f of removed) rmSync(join(dir, f))
  return { kept: mine.length - removed.length, removed }
}

/**
 * Verifies and decrypts a backup. `custody` = root custody file content, `recovery` = private recovery key content.
 * Order: authenticity (root -> identity -> signing key -> manifest signature) BEFORE any decryption.
 */
/**
 * F03-E: authenticity and integrity WITHOUT decrypting (no recovery key needed): root -> identity -> signing key ->
 * manifest signature -> ciphertext hash. Used after every scheduled backup and before retention removes older ones.
 * `rootPublicKey`/`edgeId` come from the custody file or from the running Edge's public state.
 */
export async function verifyBackupFile(file, { rootPublicKey, edgeId }) {
  let doc, m
  try { doc = JSON.parse(readFileSync(file, 'utf8')); m = JSON.parse(doc.manifest) } catch { fail('El respaldo está dañado o no es un respaldo de Runly Edge.', 'BACKUP_DAMAGED') }
  if (doc.v !== BACKUP_VERSION) fail('Versión de respaldo no soportada.', 'BACKUP_VERSION')
  if (m.rootPublicKey !== rootPublicKey || m.edgeId !== edgeId) fail('El respaldo pertenece a otro Edge u otra empresa.', 'BACKUP_OTHER_EDGE')
  const v = await verifyEdgeIdentity(m.identity, { rootKey: { kid: 'root', publicKey: rootPublicKey }, verify: verifyEd25519 })
  if (!v.ok || v.identity.edgeId !== m.edgeId || v.identity.companyId !== m.companyId || v.identity.signingKid !== edgeKid(m.signingPublicKey)) fail('La identidad del respaldo no es válida.', 'BACKUP_SIGNATURE_INVALID')
  const b64u = (s) => Buffer.from(s, 'base64url')
  if (!await verifyEd25519(b64u(m.signingPublicKey), Buffer.from(doc.manifest), Buffer.from(doc.sig ?? '', 'base64'))) fail('La firma del respaldo no es válida.', 'BACKUP_SIGNATURE_INVALID')
  const ct = Buffer.from(doc.ct ?? '', 'base64')
  if (sha(ct) !== m.payload.cipherSha256 || ct.length !== m.payload.bytes) fail('El respaldo está dañado (contenido alterado o incompleto).', 'BACKUP_DAMAGED')
  return { doc, m }
}

export async function openBackup({ file, custody, recovery }) {
  if (custody?.v !== 'runly.edge-root-custody/v1') fail('La custodia no es válida.', 'CUSTODY_UNREADABLE')
  const { doc, m } = await verifyBackupFile(file, { rootPublicKey: custody.publicKey, edgeId: custody.edgeId })
  if (recovery?.v !== RECOVERY_KEY_VERSION || !recovery.pkcs8 || (recovery.kid ?? kidOf(recovery.publicKey)) !== m.recipient.kid) fail('La clave de recuperación no corresponde a este respaldo.', 'RECOVERY_KEY_MISMATCH')
  const aad = `${BACKUP_VERSION}|${m.backupId}|${m.edgeId}`
  let dataKey
  try {
    const shared = diffieHellman({ privateKey: createPrivateKey({ key: Buffer.from(recovery.pkcs8, 'base64'), format: 'der', type: 'pkcs8' }), publicKey: createPublicKey({ key: Buffer.from(m.recipient.epk, 'base64'), format: 'der', type: 'spki' }) })
    dataKey = open(kek(shared, m.backupId), m.recipient.iv, m.recipient.tag, m.recipient.wrapped, aad)
  } catch { fail('La clave de recuperación no corresponde a este respaldo.', 'RECOVERY_KEY_MISMATCH') }
  let plain
  try { plain = open(dataKey, m.payload.iv, m.payload.tag, doc.ct, aad) } catch { fail('El respaldo está dañado (autenticación fallida).', 'BACKUP_DAMAGED') }
  if (sha(plain) !== m.payload.plainSha256) fail('El respaldo está dañado.', 'BACKUP_DAMAGED')
  const body = JSON.parse(gunzipSync(plain).toString('utf8'))
  const edgeJson = JSON.parse(Buffer.from(body.files['edge.json'] ?? '', 'base64').toString('utf8') || '{}')
  if (!edgeJson.identity || claimsOf(edgeJson.identity).edgeId !== m.edgeId) fail('El respaldo es incoherente.', 'BACKUP_DAMAGED')
  return { manifest: m, files: Object.fromEntries(Object.entries(body.files).map(([k, b]) => [k, Buffer.from(b, 'base64')])), dump: Buffer.from(body.dump, 'base64') }
}

