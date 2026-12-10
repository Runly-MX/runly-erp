#!/usr/bin/env node
// F03-A: Runly Edge service verification (Node side). A disposable PostgreSQL 18 (no Supabase services) seeded with
// a synthetic company, an Edge initialised as PERMANENT and started as its own process through the CLI, and
// synthetic terminals speaking the device protocol over HTTPS that trusts ONLY the Edge CA. Loopback only.
// The Windows terminals (Rust runtime) are exercised by apps/local-runtime/scripts/edge-lab.mjs.
//   node apps/api/scripts/verify-edge-service.mjs            -> RESULT: PASS|FAIL, metrics JSON
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startRealBackend } from './offline-real-backend.mjs'
import { edgeCall, adminLogin, provisionDevice, deviceGet, devicePost } from './edge-device-client.mjs'
import { createEdgeCa } from '../src/edge/edge-pki.js'

const here = dirname(fileURLToPath(import.meta.url))
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 260)}` : ''}`) }
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return Number(s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1)) }
const metrics = {}

/** Starts `edge.mjs start` as a separate process; resolves when it prints its ready line. */
export function startEdgeProcess({ dataDir, databaseUrl, port = 0, host = '127.0.0.1', names = [], env = {} }) {
  const args = [join(here, 'edge.mjs'), 'start', '--data', dataDir, '--database', databaseUrl, '--host', host, '--port', String(port), ...names.flatMap((n) => ['--name', n])]
  const child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'], cwd: resolve(here, '..'), env:{...process.env,...env} })
  let err = ''
  child.stderr.on('data', (d) => { err = (err+d).slice(-32768) })
  const stop=()=>{
    if(child.exitCode!==null||child.signalCode!==null)return Promise.resolve()
    return new Promise((resolve,reject)=>{
      const kill=setTimeout(()=>child.kill(),10000)
      const timeout=setTimeout(()=>reject(new Error('OWN_EDGE_STOP_FAILED')),20000)
      child.once('exit',()=>{clearTimeout(kill);clearTimeout(timeout);resolve()})
      child.stdin.write('stop\n',()=>{})
    })
  }
  return new Promise((res, rej) => {
    let buf = ''
    child.stdout.on('data', (d) => { buf += d; const line = buf.split('\n').find((l) => l.startsWith('{"ready"')); if (line) res({ child, ...JSON.parse(line), stop }) })
    child.once('exit', (code) => rej(new Error(`edge exited ${code}: ${err.slice(0, 400)}`)))
  })
}
export const runEdgeCli = (args, input) => JSON.parse(execFileSync(process.execPath, [join(here, 'edge.mjs'), ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], cwd: resolve(here, '..') }).trim().split('\n').pop())

/** Idle CPU (percent of one core) and RSS of a process, sampled over `ms` (Windows: PowerShell CIM). */
export function processUsage(pid, ms = 3000) {
  const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim()
  const sample = () => Number(ps(`(Get-Process -Id ${pid}).TotalProcessorTime.TotalMilliseconds`))
  const a = sample(); const t = Date.now(); execFileSync('powershell', ['-NoProfile', '-Command', `Start-Sleep -Milliseconds ${ms}`]); const b = sample()
  return { cpuPercent: Number(((b - a) / (Date.now() - t) * 100).toFixed(2)), rssMb: Math.round(Number(ps(`(Get-Process -Id ${pid}).WorkingSet64`)) / 1048576) }
}
export function containerUsage(name) {
  const s = execFileSync('docker', ['stats', '--no-stream', '--format', '{{.CPUPerc}}|{{.MemUsage}}', name], { encoding: 'utf8' }).trim().split('|')
  return { cpu: s[0], memory: s[1] }
}

if (process.argv[1]?.endsWith('verify-edge-service.mjs')) {
  const work = mkdtempSync(join(tmpdir(), 'runly-f03a-edge-'))
  const dataDir = join(work, 'edge-data'), custody = join(work, 'custody', 'root.json')
  let B, edge
  try {
    B = await startRealBackend({ products: 300 })
    const A = B.company.id
    const T1 = await B.uuid(), T2 = await B.uuid()
    for (const [id, n] of [[T1, 'Caja 1'], [T2, 'Caja 2']]) await B.db.posTerminal.create({ data: { id, companyId: A, outletId: B.outletA, name: n } })
    // A second company in the same database: the Edge must never serve it.
    const other = await B.db.company.create({ data: { id: await B.uuid(), name: 'Otra empresa', slug: `otra-${Date.now()}` } })

    // ---- E1-E2: initialisation and verified identity ----
    const init = runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', B.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro'])
    const again = (() => { try { runEdgeCli(['init', '--data', dataDir, '--custody', join(work, 'c2.json'), '--database', B.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'x']); return 'reinitialised' } catch (e) { return `${e.stdout ?? ''}${e.stderr ?? ''}` } })()
    const insideCustody = (() => { try { runEdgeCli(['init', '--data', join(work, 'd3'), '--custody', join(work, 'd3', 'root.json'), '--database', B.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'x']); return 'accepted' } catch (e) { return `${e.stdout ?? ''}${e.stderr ?? ''}` } })()
    const edgeJson = readFileSync(join(dataDir, 'edge.json'), 'utf8')
    step('E1. init: PERMANENT Edge for company + outlet, root key only in the custody file outside the data dir, refuses to re-initialise or keep custody inside the data dir',
      init.ok && existsSync(custody) && !edgeJson.includes(JSON.parse(readFileSync(custody, 'utf8')).pkcs8) && /ALREADY_INITIALIZED/.test(again) && /CUSTODY_INSIDE_DATA/.test(insideCustody), `${init.edgeId} ${again.slice(0, 60)} ${insideCustody.slice(0, 60)}`)
    runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')

    const t0 = Date.now()
    edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl })
    metrics.startToReadyMs = Date.now() - t0
    metrics.startInternalMs = edge.startMs
    const caPem = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
    const url = edge.url
    const id = await edgeCall(`${url}/edge/identity`, { ca: caPem })
    step('E2. the Edge starts as its own process over HTTPS with its own CA; identity names company, outlet, mode and fingerprint; no internet upstream',
      id.status === 200 && id.body.data.mode === 'PERMANENT' && id.body.data.companyId === A && id.body.data.caFingerprint === init.fingerprint && id.body.data.upstream === 'none', `${url} ${metrics.startToReadyMs} ms`)
    const publicRoots = await edgeCall(`${url}/edge/identity`, {})
    const otherCa = await edgeCall(`${url}/edge/identity`, { ca: createEdgeCa({ edgeId: 'x' }).caCertPem })
    step('E3. a client without the pinned Edge CA (public roots, or another Edge CA) cannot even read the identity', !!publicRoots.error && !!otherCa.error, `${publicRoots.error} ${otherCa.error}`)

    // ---- E4-E7: administrator, trust, provisioning in scope ----
    const bad = await adminLogin(url, caPem, 'admin@edge.test', 'wrong-password-x')
    const token = await adminLogin(url, caPem, 'admin@edge.test', 'contrasena-larga-de-lab')
    step('E4. local administrator: wrong password refused, right one gets a session (no cloud session involved)', !bad && !!token)
    const users = [{ userId: B.users.cashier }, { userId: B.users.supervisor }]
    const d1 = await provisionDevice({ url, ca: caPem, token, companyId: A, outletId: B.outletA, terminalId: T1, users, label: 'Caja 1' })
    const d2 = await provisionDevice({ url, ca: caPem, token, companyId: A, outletId: B.outletA, terminalId: T2, users, label: 'Caja 2' })
    step('E5. two terminals provisioned by the Edge: trust = this Edge (instance id = edge id) with its recovery authority pinned',
      d1.status === 201 && d2.status === 201 && d1.trust.instanceId === init.edgeId && !!d1.trust.recoveryKey && d1.trust.trustVersion === 1, `${d1.status} ${d2.status} ${JSON.stringify(d1.body)?.slice(0, 120)}`)
    const wrongOutlet = await provisionDevice({ url, ca: caPem, token, companyId: A, outletId: B.outletB, terminalId: T1, users })
    const wrongCompany = await provisionDevice({ url, ca: caPem, token, companyId: other.id, outletId: B.outletA, terminalId: T1, users })
    const noSession = await provisionDevice({ url, ca: caPem, token: 'nope', companyId: A, outletId: B.outletA, terminalId: T1, users })
    step('E6. provisioning outside the Edge scope is refused: another outlet, another company (403 EDGE_SCOPE), no session (401)',
      wrongOutlet.status === 403 && wrongOutlet.body?.code === 'EDGE_SCOPE' && [401, 403].includes(wrongCompany.status) && noSession.status === 401, `${wrongOutlet.status} ${wrongCompany.status} ${noSession.status}`)

    // ---- E7-E9: shared catalog, blocked authority, unknown device ----
    const inst = init.edgeId
    const page = async (d) => (await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/catalog?limit=1000', device: d, instanceId: inst })).body
    const [p1, p2] = [await page(d1), await page(d2)]
    step('E7. both terminals read the SAME catalog from the Edge (same items, versions and manifest digest)', p1?.items?.length > 0 && JSON.stringify(p1.items) === JSON.stringify(p2.items) && p1.manifest?.digest === p2.manifest?.digest, `items=${p1?.items?.length}`)
    // F03-B: folio leases and commerce consolidation are now served by a PERMANENT Edge (the commercial engine is verified by
    // verify-edge-commerce.mjs). F03-D: stock-quotas is served too, but only returns contingency quotas the Edge reserved
    // from its own ledger (none here), so ordinary Edge sales still never consume a terminal quota.
    const lease = await devicePost({ url, ca: caPem, path: '/offline-devices/sync/folio-lease', device: d1, instanceId: inst, body: { requestId: 'x' } })
    const commerce = await devicePost({ url, ca: caPem, path: '/offline-devices/sync/commerce', device: d1, instanceId: inst, body: { ops: [] } })
    const quotaRes = await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/stock-quotas', device: d1, instanceId: inst }), quotaCode = quotaRes.body?.code ?? `${quotaRes.status}:${quotaRes.body?.quotas?.length}`
    step('E8. a permanent Edge serves folio leases and commerce consolidation (no longer 409 EDGE_AUTHORITY_NOT_IMPLEMENTED); stock-quotas returns no quota unless a contingency was reserved (F03-D)',
      lease.body?.code !== 'EDGE_AUTHORITY_NOT_IMPLEMENTED' && lease.status !== 404 && commerce.status === 200 && quotaCode === '200:0', `${lease.status} ${lease.body?.code} ${commerce.status} ${quotaCode}`)
    const ghost = { key: d1.key, deviceId: '01900000-0000-7000-8000-00000000dead' }
    const unknown = await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/catalog', device: ghost, instanceId: inst })
    const forged = await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/catalog', device: { key: d2.key, deviceId: d1.deviceId }, instanceId: inst })
    step('E9. unknown device and a device proving with another key are refused (401)', unknown.status === 401 && forged.status === 401, `${unknown.status} ${forged.status}`)

    // ---- E10: authorized catalog change reaches both terminals ----
    const productId = p1.items.find((i) => i.rows?.length)?.productId
    const ch = await edgeCall(`${url}/edge/catalog/products/${productId}`, { method: 'PATCH', ca: caPem, body: { price: '123.45' }, headers: { authorization: `Bearer ${token}` } })
    const noAdmin = await edgeCall(`${url}/edge/catalog/products/${productId}`, { method: 'PATCH', ca: caPem, body: { price: '1.00' } })
    const after = async (d, cursor) => (await deviceGet({ url, ca: caPem, path: `/offline-devices/sync/catalog?cursor=${encodeURIComponent(cursor)}&limit=1000`, device: d, instanceId: inst })).body
    const [a1, a2] = [await after(d1, p1.nextCursor), await after(d2, p2.nextCursor)]
    const priceIn = (pg) => pg?.items?.filter((i) => i.productId === productId).flatMap((i) => i.rows.map((r) => String(r.price)))
    step('E10. an authorized price change on the Edge reaches both terminals by cursor; without a session it is refused',
      ch.status === 200 && noAdmin.status === 401 && priceIn(a1)?.some((p) => p.startsWith('123.45')) && priceIn(a2)?.some((p) => p.startsWith('123.45')), `${ch.status} ${noAdmin.status} ${JSON.stringify(priceIn(a1))} ${JSON.stringify(ch.body)?.slice(0, 200)}`)

    // ---- E11: revocation ----
    const rv = await edgeCall(`${url}/offline-devices/${d2.deviceId}/revoke`, { method: 'POST', ca: caPem, body: { reason: 'Prueba' }, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': A } })
    const revoked = await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/catalog', device: d2, instanceId: inst })
    step('E11. a revoked terminal is refused (410 REVOKED) while the other keeps working', rv.status === 200 && revoked.status === 410 && (await deviceGet({ url, ca: caPem, path: '/offline-devices/sync/catalog?limit=1', device: d1, instanceId: inst })).status === 200, `${rv.status} ${revoked.status}`)

    // ---- E12: restart keeps identity; a tampered identity refuses to start ----
    await edge.stop()
    edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl })
    const id2 = await edgeCall(`${edge.url}/edge/identity`, { ca: caPem })
    const stillOk = (await deviceGet({ url: edge.url, ca: caPem, path: '/offline-devices/sync/catalog?limit=1', device: d1, instanceId: inst })).status
    const tampered = join(work, 'tampered'); execFileSync(process.platform === 'win32' ? 'xcopy' : 'cp', process.platform === 'win32' ? [dataDir, tampered, '/E', '/I', '/Q'] : ['-r', dataDir, tampered], { stdio: 'ignore' })
    const st = JSON.parse(readFileSync(join(tampered, "edge.json"), "utf8")); const [tp, ts] = st.identity.split(".")
    st.identity = `${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(tp, "base64url")), mode: "HYBRID" })).toString("base64url")}.${ts}`; writeFileSync(join(tampered, 'edge.json'), JSON.stringify(st))
    const refused = await startEdgeProcess({ dataDir: tampered, databaseUrl: B.databaseUrl }).then(() => 'started', (e) => e.message)
    step('E12. restart keeps identity and paired terminals; an edited identity (mode flipped) refuses to start', id2.body?.data?.edgeId === init.edgeId && stillOk === 200 && /IDENTITY_INVALID/.test(refused), `${stillOk} ${refused.slice(0, 120)}`)

    // ---- E13: status for the administrator; audit ----
    const s = await edgeCall(`${edge.url}/edge/status`, { ca: caPem, headers: { authorization: `Bearer ${await adminLogin(edge.url, caPem, 'admin@edge.test', 'contrasena-larga-de-lab')}` } })
    const audits = await B.db.auditLog.findMany({ where: { moduleKey: 'runly.edge' }, select: { action: true } })
    step('E13. administration status (identity, address, storage, terminals, catalog, capabilities, incidents) and audit trail',
      s.status === 200 && s.body.data.terminals.length === 2 && s.body.data.incidents.some((i) => i.action === 'edge.login.failed') && ['edge.terminal.provisioned', 'edge.catalog.changed', 'edge.login'].every((a) => audits.some((x) => x.action === a)), `${s.status} audits=${audits.map((a) => a.action).join(',')} terminals=${JSON.stringify(s.body?.data?.terminals)?.slice(0, 100)} incidents=${JSON.stringify(s.body?.data?.incidents)}`)

    // ---- Measurements ----
    const lat = (n, fn) => Promise.all(Array.from({ length: n }, fn)).then((rs) => rs.map((r) => r.ms))
    const seq = []; for (let i = 0; i < 50; i++) seq.push((await deviceGet({ url: edge.url, ca: caPem, path: '/offline-devices/sync/catalog?limit=100', device: d1, instanceId: inst })).ms)
    metrics.catalogPage100SequentialMs = { p50: pct(seq, 0.5), p95: pct(seq, 0.95) }
    const logins = []; for (let i = 0; i < 5; i++) { const t = performance.now(); await adminLogin(edge.url, caPem, 'admin@edge.test', 'contrasena-larga-de-lab'); logins.push(performance.now() - t) }
    metrics.adminLoginMs = { p50: pct(logins, 0.5) }
    const ident = await lat(50, () => edgeCall(`${edge.url}/edge/identity`, { ca: caPem }))
    metrics.identity50ConcurrentMs = { p50: pct(ident, 0.5), p95: pct(ident, 0.95) }
    const conc = await lat(40, () => deviceGet({ url: edge.url, ca: caPem, path: '/offline-devices/sync/catalog?limit=100', device: d1, instanceId: inst }))
    metrics.catalogPage100Concurrent40Ms = { p50: pct(conc, 0.5), p95: pct(conc, 0.95) }
    metrics.edgeIdle = processUsage(edge.pid)
    metrics.postgresContainer = (() => { try { const n = execFileSync('docker', ['ps', '--filter', 'label=runly.test=f01e', '--format', '{{.Names}}'], { encoding: 'utf8' }).trim().split('\n')[0]; return containerUsage(n) } catch { return null } })()
    metrics.databaseBytes = s.body.data.storage.bytes
    const du = (d) => readdirSync(d, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? du(join(d, e.name)) : statSync(join(d, e.name)).size), 0)
    metrics.edgeDataDirBytes = du(dataDir)
    console.log(`METRICS ${JSON.stringify(metrics)}`)
  } catch (err) {
    step('verification aborted', false, err?.stack ?? err)
  } finally {
    await edge?.stop?.().catch(() => {})
    await B?.stop?.().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }
  console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
  process.exit(failed ? 1 : 0)
}
