#!/usr/bin/env node
// F03-A: Runly Edge command line. Never reads .env or DATABASE_URL: the Edge database is passed explicitly.
//
//   node apps/api/scripts/edge.mjs init --data <dir> --custody <file outside dir> --database <url> --company <id> --outlet <id> --name <text> [--mode hybrid]
//   node apps/api/scripts/edge.mjs link --data <dir> --database <url> --url https://central --code <link code> [--ca <central CA pem>]   (hybrid only)
//   node apps/api/scripts/edge.mjs add-admin --data <dir> --identifier <login> --profile <userProfileId>   (password on stdin)
//   node apps/api/scripts/edge.mjs bootstrap --data <dir> --custody <file outside dir> --database <empty db url> --company-name <t> --outlet-name <t> --admin-name <t> --admin-email <e> --identifier <login> [--currency MXN] [--tax 16]   (password on stdin; PERMANENT, no cloud)
//   node apps/api/scripts/edge.mjs admin-reset --data <dir> --custody <file> --database <url> --identifier <login> [--profile <id>]   (password on stdin)
//   node apps/api/scripts/edge.mjs recover-key --data <dir> --custody <file> --database <url>   (Edge stopped; retires the operational key)
//   node apps/api/scripts/edge.mjs recovery-keygen --out <private file, kept offline> --public <public file>
//   node apps/api/scripts/edge.mjs backup --data <dir> --database <url> --out <dir> --recipient <public recovery file> [--keep N]
//   node apps/api/scripts/edge.mjs restore --data <NEW empty dir> --database <EMPTY db url> --backup <file> --recovery <private recovery file> --custody <file>
//     (verifies before touching anything, rotates the operational key and leaves the Edge in RECOVERY_REQUIRED)
//   EDGE_PG_DUMP / EDGE_PG_RESTORE: JSON argv with "{url}" or "{db}" (default pg_dump -Fc / pg_restore) for the database tools.
//   node apps/api/scripts/edge.mjs start --data <dir> --database <url> [--host 127.0.0.1] [--port 0] [--name extra.host]...
// `start` prints one JSON line {"ready":true,...} on stdout when it serves, and exits cleanly on SIGINT/SIGTERM.
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { initEdge, loadEdge, addAdmin, resetAdmin, recoverKey } from '../src/edge/edge-runtime.js'
import { bootstrapEstablishment } from '../src/edge/edge-bootstrap.js'
import { createOfflineDeviceService, TRUST_UPDATES_CONFIG } from '../src/services/offline-device-service.js'
import { signTrustUpdate } from '@runly/local-identity'
import { startEdgeServer } from '../src/edge/edge-server.js'
import { enrollEdge, createUpstream } from '../src/edge/edge-upstream.js'
import { formatFingerprint } from '@runly/local-identity'
import { rawPublicKey, privateKeyFromPkcs8 } from '@runly/local-identity/node'
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createBackup, openBackup, pruneBackups, generateRecoveryKey, verifyBackupFile } from '../src/edge/edge-backup.js'
import { join } from 'node:path'
import { createKeyStore, EDGE_SECRET_FILES, EDGE_PRIVATE_KEYS } from '../src/edge/edge-keystore.js'
import { RECOVERY_CONFIG } from '../src/edge/edge-recovery.js'

const argv = process.argv.slice(2)
const arg = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined }
const all = (n) => argv.flatMap((a, i) => (a === `--${n}` ? [argv[i + 1]] : []))
// F03-E: the native service passes the database URL (with its generated password) by environment, never on argv.
const need = (n) => { const v = arg(n) ?? (n === 'database' ? process.env.RUNLY_EDGE_DATABASE_URL : undefined); if (!v) { console.error(`--${n} is required`); process.exit(2) } return v }
const db = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: need('database') }) })
const t0 = performance.now()
const stdinText = async () => { const chunks = []; for await (const ch of process.stdin) chunks.push(ch); return Buffer.concat(chunks).toString().replace(/\r?\n$/, '') }
const tool = (envName, fallback, url) => { const argvT = JSON.parse(process.env[envName] ?? JSON.stringify(fallback)).map((a) => a.replace('{url}', url).replace('{db}', new URL(url).pathname.slice(1))); return (input) => execFileSync(argvT[0], argvT.slice(1), { input, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'] }) }
const schemaPrint = async (prisma) => (await prisma.$queryRaw`SELECT md5(COALESCE(string_agg(table_name || '.' || column_name || ':' || data_type, ',' ORDER BY table_name, column_name), '')) AS h FROM information_schema.columns WHERE table_schema = 'public'`)[0].h
const readJson = (file, code) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { throw Object.assign(new Error(`No se pudo leer ${code === 'CUSTODY_UNREADABLE' ? 'la custodia' : 'el archivo'}.`), { code }) } }
/** Retires the operational key with the root custody (shared by recover-key and restore). */
async function rotateKey(prisma, edge, dataDir, custodyFile) {
  const service = createOfflineDeviceService({ prisma, env: { RUNLY_OFFLINE_SIGNING_KEY: edge.signingPkcs8, RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY: edge.rootKey.publicKey } })
  const value = (list) => JSON.stringify(list)
  return recoverKey({ dataDir, custodyFile, trust: await service.trust(), signTrustUpdate,
    storeUpdates: (list) => prisma.instanceConfig.upsert({ where: { key: TRUST_UPDATES_CONFIG }, update: { value: value(list) }, create: { key: TRUST_UPDATES_CONFIG, value: value(list) } }) })
}
const audit = (prisma, edge, action, metadata) => prisma.auditLog.create({ data: { companyId: edge.identity.companyId, actorId: null, moduleKey: 'runly.edge', entityType: 'edge', action, metadata: { edgeId: edge.identity.edgeId, via: 'custody', ...metadata } } })

try {
  if (argv[0] === 'init') {
    const prisma = db()
    const r = await initEdge({ dataDir: need('data'), custodyFile: need('custody'), prisma, companyId: need('company'), outletId: need('outlet'), name: need('name'), mode: (arg('mode') ?? 'permanent').toUpperCase() })
    console.log(JSON.stringify({ ok: true, edgeId: r.edgeId, fingerprint: r.fingerprint }))
    await prisma.$disconnect()
  } else if (argv[0] === 'link') {
    const prisma = db()
    const edge = await loadEdge({ dataDir: need('data'), prisma })
    const r = await enrollEdge({ edge, url: need('url'), caPem: arg('ca') ? readFileSync(arg('ca'), 'utf8') : null, linkCode: need('code') })
    // The administrator approves in the central instance after comparing this fingerprint.
    console.log(JSON.stringify({ ok: true, ...r, fingerprint: formatFingerprint(r.caFingerprint) }))
    await prisma.$disconnect()
  } else if (argv[0] === 'add-admin') {
    const chunks = []; for await (const ch of process.stdin) chunks.push(ch)
    addAdmin({ dataDir: need('data'), identifier: need('identifier'), profileId: need('profile'), password: Buffer.concat(chunks).toString().replace(/\r?\n$/, '') })
    console.log(JSON.stringify({ ok: true }))
  } else if (argv[0] === 'bootstrap') {
    const password = await stdinText()
    if (password.length < 10) throw Object.assign(new Error('La contraseña debe tener al menos 10 caracteres.'), { code: 'WEAK_PASSWORD' })
    const prisma = db(), dataDir = need('data'), custodyFile = need('custody')
    // F03-E: resumable. An interrupted setup resumes from what is durable: the establishment created in the database
    // (recorded in edge_bootstrap) is never created twice, and an identity is created only once edge.json exists.
    if (existsSync(join(dataDir, 'edge.json'))) {
      const e = await loadEdge({ dataDir, prisma })
      console.log(JSON.stringify({ ok: true, already: true, edgeId: e.identity.edgeId, fingerprint: e.identity.caFingerprint, companyId: e.identity.companyId, outletId: e.identity.outletId }))
      await prisma.$disconnect(); process.exit(0)
    }
    let b = JSON.parse((await prisma.instanceConfig.findUnique({ where: { key: 'edge_bootstrap' } }))?.value ?? 'null')
    if (b && await prisma.instanceConfig.findUnique({ where: { key: 'edge_id' } })) throw Object.assign(new Error('Esta base de datos ya pertenece a un Edge inicializado.'), { code: 'DATABASE_NOT_EMPTY' })
    if (!b) {
      b = await bootstrapEstablishment({ prisma, companyName: need('company-name'), outletName: need('outlet-name'), adminName: need('admin-name'), adminEmail: need('admin-email'), currency: arg('currency') ?? 'MXN', taxRate: Number(arg('tax') ?? 16) })
      await prisma.instanceConfig.create({ data: { key: 'edge_bootstrap', value: JSON.stringify({ companyId: b.companyId, outletId: b.outletId, adminProfileId: b.adminProfileId }) } })
    }
    // A custody file left by an interrupted identity creation belongs to an identity that never existed: set aside, not reused.
    if (existsSync(custodyFile)) renameSync(custodyFile, `${custodyFile}.incomplete-${Date.now()}`)
    const r = await initEdge({ dataDir, custodyFile, prisma, companyId: b.companyId, outletId: b.outletId, name: need('outlet-name'), mode: 'PERMANENT' })
    addAdmin({ dataDir, identifier: need('identifier'), profileId: b.adminProfileId, password })
    await prisma.auditLog.create({ data: { companyId: b.companyId, actorId: b.adminProfileId, moduleKey: 'runly.edge', entityType: 'edge', action: 'edge.bootstrapped', metadata: { edgeId: r.edgeId } } })
    console.log(JSON.stringify({ ok: true, edgeId: r.edgeId, fingerprint: r.fingerprint, companyId: b.companyId, outletId: b.outletId, adminProfileId: b.adminProfileId }))
    await prisma.$disconnect()
  } else if (argv[0] === 'admin-reset') {
    const password = await stdinText()
    const prisma = db()
    const edge = await loadEdge({ dataDir: need('data'), prisma })
    const r = resetAdmin({ dataDir: need('data'), custodyFile: need('custody'), identifier: need('identifier'), password, profileId: arg('profile') })
    await audit(prisma, edge, 'edge.admin.reset', { identifier: r.identifier.slice(0, 80), replaced: r.replaced })
    console.log(JSON.stringify({ ok: true, ...r }))
    await prisma.$disconnect()
  } else if (argv[0] === 'recover-key') {
    const prisma = db()
    const edge = await loadEdge({ dataDir: need('data'), prisma })
    const r = await rotateKey(prisma, edge, need('data'), need('custody'))
    await audit(prisma, edge, 'edge.key.recovered', r)
    console.log(JSON.stringify({ ok: true, ...r }))
    await prisma.$disconnect()
  } else if (argv[0] === 'recovery-keygen') {
    const out = need('out'), pub = need('public')
    if (existsSync(out) || existsSync(pub)) throw Object.assign(new Error('El archivo de destino ya existe.'), { code: 'FILE_EXISTS' })
    const k = generateRecoveryKey()
    writeFileSync(out, JSON.stringify(k.private), { mode: 0o600, flag: 'wx' }); writeFileSync(pub, JSON.stringify(k.public), { flag: 'wx' })
    console.log(JSON.stringify({ ok: true, kid: k.kid }))
  } else if (argv[0] === 'backup') {
    const prisma = db(), url = need('database'), dataDir = need('data')
    const edge = await loadEdge({ dataDir, prisma })
    const dump = tool('EDGE_PG_DUMP', ['pg_dump', '-Fc', '--no-owner', '--no-privileges', '--dbname', '{url}'], url)()
    const b = await createBackup({ outDir: need('out'), edge, keyStore: createKeyStore(dataDir), dump, recipient: readJson(need('recipient'), 'RECOVERY_KEY_INVALID'), schema: await schemaPrint(prisma) })
    // F03-E: the new copy is verified (signature chain + ciphertext hash) BEFORE retention may remove older ones.
    await verifyBackupFile(b.file, { rootPublicKey: edge.rootKey.publicKey, edgeId: edge.identity.edgeId })
    const retention = arg('keep') ? pruneBackups({ dir: need('out'), edgeId: edge.identity.edgeId, keep: Number(arg('keep')) }) : null
    await audit(prisma, edge, 'edge.backup.created', { backupId: b.backupId, bytes: b.payload.bytes, recipientKid: b.recipient.kid, removed: retention?.removed.length ?? 0 })
    console.log(JSON.stringify({ ok: true, file: b.file, backupId: b.backupId, createdAt: b.createdAt, bytes: b.payload.bytes, retention, ms: Math.round(performance.now() - t0) }))
    await prisma.$disconnect()
  } else if (argv[0] === 'restore') {
    const dataDir = need('data'), url = need('database'), custodyFile = need('custody')
    // Authenticity and decryption first: nothing on disk or in the database changes for a foreign or damaged backup.
    const b = await openBackup({ file: need('backup'), custody: readJson(custodyFile, 'CUSTODY_UNREADABLE'), recovery: readJson(need('recovery'), 'RECOVERY_KEY_MISMATCH') })
    const store = createKeyStore(dataDir)
    if (EDGE_SECRET_FILES.some((f) => store.has(f))) throw Object.assign(new Error('El directorio de destino ya contiene un Edge.'), { code: 'ALREADY_INITIALIZED' })
    const prisma = db()
    const [{ n }] = await prisma.$queryRaw`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`
    if (n > 0) throw Object.assign(new Error('La base de datos de destino no está vacía.'), { code: 'DATABASE_NOT_EMPTY' })
    tool('EDGE_PG_RESTORE', ['pg_restore', '--no-owner', '--no-privileges', '--exit-on-error', '--dbname', '{url}'], url)(b.dump)
    store.writeMany(EDGE_SECRET_FILES.map((f) => [f, b.files[f]]))
    const restored = await loadEdge({ dataDir, prisma })
    const backupGeneration = restored.identity.generation
    // A replacement server must not coexist with the old one as a second authority: new operational key, next
    // generation, and a RETIRE trust update that registers apply at renewal (the old machine's acks stop counting).
    const rotated = await rotateKey(prisma, restored, dataDir, custodyFile)
    const recovery = { state: 'RECOVERY_REQUIRED', restoreId: randomUUID(), backupId: b.manifest.backupId, since: b.manifest.createdAt, restoredAt: Date.now(), generation: rotated.generation, backupGeneration, schemaMatches: (await schemaPrint(prisma)) === b.manifest.schema }
    await prisma.instanceConfig.upsert({ where: { key: RECOVERY_CONFIG }, update: { value: JSON.stringify(recovery) }, create: { key: RECOVERY_CONFIG, value: JSON.stringify(recovery) } })
    await audit(prisma, restored, 'edge.restored', { restoreId: recovery.restoreId, backupId: recovery.backupId, generation: rotated.generation })
    // Hybrid: the central administrator approves the replacement with this (public) root-signed identity and key.
    const now2 = await loadEdge({ dataDir, prisma })
    const replacement = now2.identity.mode === 'HYBRID' ? { identity: now2.identityToken, signingKey: rawPublicKey(privateKeyFromPkcs8(now2.signingPkcs8)) } : null
    console.log(JSON.stringify({ ok: true, ...recovery, kid: rotated.kid, replacement, ms: Math.round(performance.now() - t0) }))
    await prisma.$disconnect()
  } else if (argv[0] === 'verify-backup') {
    const state = JSON.parse(readFileSync(join(need('data'), 'edge.json'), 'utf8'))
    const claims = JSON.parse(Buffer.from(state.identity.split('.')[0], 'base64url').toString('utf8'))
    const { m } = await verifyBackupFile(need('backup'), { rootPublicKey: state.rootKey.publicKey, edgeId: claims.edgeId })
    console.log(JSON.stringify({ ok: true, backupId: m.backupId, createdAt: m.createdAt, generation: m.generation, bytes: m.payload.bytes, schema: m.schema }))
  } else if (argv[0] === 'keystore-protect') {
    // F03-E: moves an existing installation's private keys into the protected store (DPAPI on Windows) in place.
    const dataDir = need('data'), to = createKeyStore(dataDir, arg('kind') ?? 'dpapi')
    to.writeMany(EDGE_PRIVATE_KEYS.filter((f) => to.has(f)).map((f) => [f, to.read(f)]))
    const prisma = db(); await loadEdge({ dataDir, prisma }); await prisma.$disconnect()
    console.log(JSON.stringify({ ok: true, kind: to.kind, protected: EDGE_PRIVATE_KEYS.filter((f) => to.has(f) && to.protectedEntry(f)) }))
  } else if (argv[0] === 'start') {
    const prisma = db()
    const edge = await loadEdge({ dataDir: need('data'), prisma })
    const upstream = edge.identity.mode === 'HYBRID' && edge.upstream ? createUpstream({ prisma, edge, ...(arg('sync-interval') ? { intervalMs: Number(arg('sync-interval')) } : {}) }) : null
    if (upstream) await upstream.init()
    const srv = await startEdgeServer({ prisma, edge, host: arg('host') ?? '127.0.0.1', port: Number(arg('port') ?? 0), names: all('name'), upstream })
    upstream?.start()
    console.log(JSON.stringify({ ready: true, pid: process.pid, url: srv.address.url, edgeId: edge.identity.edgeId, mode: edge.identity.mode, linkState: upstream?.linkState ?? null, fingerprint: edge.identity.caFingerprint, startMs: Math.round(performance.now() - t0) }))
    const stop = async () => { upstream?.stop(); await srv.close(); await prisma.$disconnect(); process.exit(0) }
    process.on('SIGINT', stop); process.on('SIGTERM', stop)
    // Windows has no SIGTERM for child processes: a line "stop" on stdin also ends it cleanly.
    process.stdin.on('data', (d) => { if (String(d).trim() === 'stop') stop() })
  } else {
    console.error('commands: init | bootstrap | link | add-admin | admin-reset | recover-key | recovery-keygen | backup | restore | keystore-protect | start'); process.exit(2)
  }
} catch (err) {
  console.error(JSON.stringify({ ok: false, code: err.code ?? 'ERROR', error: err.message }))
  process.exit(1)
}
