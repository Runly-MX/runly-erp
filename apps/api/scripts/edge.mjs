#!/usr/bin/env node
// F03-A: Runly Edge command line. Never reads .env or DATABASE_URL: the Edge database is passed explicitly.
//
//   node apps/api/scripts/edge.mjs init --data <dir> --custody <file outside dir> --database <url> --company <id> --outlet <id> --name <text>
//   node apps/api/scripts/edge.mjs add-admin --data <dir> --identifier <login> --profile <userProfileId>   (password on stdin)
//   node apps/api/scripts/edge.mjs start --data <dir> --database <url> [--host 127.0.0.1] [--port 0] [--name extra.host]...
// `start` prints one JSON line {"ready":true,...} on stdout when it serves, and exits cleanly on SIGINT/SIGTERM.
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { initEdge, loadEdge, addAdmin } from '../src/edge/edge-runtime.js'
import { startEdgeServer } from '../src/edge/edge-server.js'

const argv = process.argv.slice(2)
const arg = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined }
const all = (n) => argv.flatMap((a, i) => (a === `--${n}` ? [argv[i + 1]] : []))
const need = (n) => { const v = arg(n); if (!v) { console.error(`--${n} is required`); process.exit(2) } return v }
const db = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: need('database') }) })
const t0 = performance.now()

try {
  if (argv[0] === 'init') {
    const prisma = db()
    const r = await initEdge({ dataDir: need('data'), custodyFile: need('custody'), prisma, companyId: need('company'), outletId: need('outlet'), name: need('name') })
    console.log(JSON.stringify({ ok: true, edgeId: r.edgeId, fingerprint: r.fingerprint }))
    await prisma.$disconnect()
  } else if (argv[0] === 'add-admin') {
    const chunks = []; for await (const ch of process.stdin) chunks.push(ch)
    addAdmin({ dataDir: need('data'), identifier: need('identifier'), profileId: need('profile'), password: Buffer.concat(chunks).toString().replace(/\r?\n$/, '') })
    console.log(JSON.stringify({ ok: true }))
  } else if (argv[0] === 'start') {
    const prisma = db()
    const edge = await loadEdge({ dataDir: need('data'), prisma })
    const srv = await startEdgeServer({ prisma, edge, host: arg('host') ?? '127.0.0.1', port: Number(arg('port') ?? 0), names: all('name') })
    console.log(JSON.stringify({ ready: true, pid: process.pid, url: srv.address.url, edgeId: edge.identity.edgeId, mode: edge.identity.mode, fingerprint: edge.identity.caFingerprint, startMs: Math.round(performance.now() - t0) }))
    const stop = async () => { await srv.close(); await prisma.$disconnect(); process.exit(0) }
    process.on('SIGINT', stop); process.on('SIGTERM', stop)
    // Windows has no SIGTERM for child processes: a line "stop" on stdin also ends it cleanly.
    process.stdin.on('data', (d) => { if (String(d).trim() === 'stop') stop() })
  } else {
    console.error('commands: init | add-admin | start'); process.exit(2)
  }
} catch (err) {
  console.error(JSON.stringify({ ok: false, code: err.code ?? 'ERROR', error: err.message }))
  process.exit(1)
}
