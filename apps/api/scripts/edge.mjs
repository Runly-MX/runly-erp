#!/usr/bin/env node
// F03-A: Runly Edge command line. Never reads .env or DATABASE_URL: the Edge database is passed explicitly.
//
//   node apps/api/scripts/edge.mjs init --data <dir> --custody <file outside dir> --database <url> --company <id> --outlet <id> --name <text> [--mode hybrid]
//   node apps/api/scripts/edge.mjs link --data <dir> --database <url> --url https://central --code <link code> [--ca <central CA pem>]   (hybrid only)
//   node apps/api/scripts/edge.mjs add-admin --data <dir> --identifier <login> --profile <userProfileId>   (password on stdin)
//   node apps/api/scripts/edge.mjs bootstrap --data <dir> --custody <file outside dir> --database <empty db url> --company-name <t> --outlet-name <t> --admin-name <t> --admin-email <e> --identifier <login> [--currency MXN] [--tax 16]   (password on stdin; PERMANENT, no cloud)
//   node apps/api/scripts/edge.mjs admin-reset --data <dir> --custody <file> --database <url> --identifier <login> [--profile <id>]   (password on stdin)
//   node apps/api/scripts/edge.mjs recover-key --data <dir> --custody <file> --database <url>   (Edge stopped; retires the operational key)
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
import { readFileSync } from 'node:fs'

const argv = process.argv.slice(2)
const arg = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined }
const all = (n) => argv.flatMap((a, i) => (a === `--${n}` ? [argv[i + 1]] : []))
const need = (n) => { const v = arg(n); if (!v) { console.error(`--${n} is required`); process.exit(2) } return v }
const db = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: need('database') }) })
const t0 = performance.now()
const stdinText = async () => { const chunks = []; for await (const ch of process.stdin) chunks.push(ch); return Buffer.concat(chunks).toString().replace(/\r?\n$/, '') }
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
    const prisma = db()
    const b = await bootstrapEstablishment({ prisma, companyName: need('company-name'), outletName: need('outlet-name'), adminName: need('admin-name'), adminEmail: need('admin-email'), currency: arg('currency') ?? 'MXN', taxRate: Number(arg('tax') ?? 16) })
    const r = await initEdge({ dataDir: need('data'), custodyFile: need('custody'), prisma, companyId: b.companyId, outletId: b.outletId, name: need('outlet-name'), mode: 'PERMANENT' })
    addAdmin({ dataDir: need('data'), identifier: need('identifier'), profileId: b.adminProfileId, password })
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
    const service = createOfflineDeviceService({ prisma, env: { RUNLY_OFFLINE_SIGNING_KEY: edge.signingPkcs8, RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY: edge.rootKey.publicKey } })
    const value = (list) => JSON.stringify(list)
    const r = await recoverKey({ dataDir: need('data'), custodyFile: need('custody'), trust: await service.trust(), signTrustUpdate,
      storeUpdates: (list) => prisma.instanceConfig.upsert({ where: { key: TRUST_UPDATES_CONFIG }, update: { value: value(list) }, create: { key: TRUST_UPDATES_CONFIG, value: value(list) } }) })
    await audit(prisma, edge, 'edge.key.recovered', r)
    console.log(JSON.stringify({ ok: true, ...r }))
    await prisma.$disconnect()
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
    console.error('commands: init | bootstrap | link | add-admin | admin-reset | recover-key | start'); process.exit(2)
  }
} catch (err) {
  console.error(JSON.stringify({ ok: false, code: err.code ?? 'ERROR', error: err.message }))
  process.exit(1)
}
