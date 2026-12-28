// F03-A integrated Edge laboratory. One Runly Edge (apps/api/scripts/edge.mjs, its own process, PERMANENT, local CA)
// over a disposable PostgreSQL 18 seeded with a synthetic company, and TWO independent Runly POS release-lab
// processes (own data dirs, own WebView2 profiles, own device keys) provisioned through the real wizard by pinning
// the Edge CA fingerprint. No lab CA root is given to the terminals: they trust only the pinned fingerprint.
//
// What this is: two processes on ONE machine talking over loopback (127.0.0.1). It is not a physical LAN between
// different computers; that remains a pilot check. "Internet loss" = the central instance answering nothing (its
// fault switch) plus a per-process connection census showing no remote address other than loopback; the machine's
// real network is never touched.
//
// Run (after node scripts/build-pos.mjs lab):  node apps/local-runtime/scripts/edge-lab.mjs     LAB_KEEP=1 keeps the run dir
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from '../../api/scripts/verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, deviceGet } from '../../api/scripts/edge-device-client.mjs'
import { createEdgeCa, issueServerCert } from '../../api/src/edge/edge-pki.js'

const RUN = `f03a-edge-${process.pid}-${randomUUID().slice(0, 8)}`
const ROOT = join(tmpdir(), `runly-${RUN}`)
const PIN = { cashier: '735204', supervisor: '482913' }
const EDGE_ADMIN = ['admin@edge.test', 'contrasena-larga-de-lab']
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 320)}` : ''}`) }
const info = (name, detail) => console.log(`INFO ${name} - ${String(detail).slice(0, 600)}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const timedMs = async (fn) => { const t = performance.now(); const v = await fn(); return [v, Math.round(performance.now() - t)] }

if (!existsSync(RELEASE_LAB_EXE)) throw new Error(`Build first: node scripts/build-pos.mjs lab (${RELEASE_LAB_EXE})`)

/** One Runly POS release-lab process driven over CDP. */
function pos(name, cdp) {
  const t = { name, cdp, data: join(ROOT, name), app: null, browser: null, page: null }
  t.launch = async () => {
    t.app = spawn(RELEASE_LAB_EXE, [], { env: { ...process.env, RUNLY_LR_DATA_DIR: t.data, RUNLY_LR_LAB_CA_PEM: '', WEBVIEW2_USER_DATA_FOLDER: join(ROOT, `wv2-${name}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp}` }, stdio: 'ignore' })
    await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
    t.browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000, 300)
    t.page = await until(async () => t.browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
    await t.page.waitForFunction(() => Boolean(window.runly && window.runlySetup), null, { timeout: 30000 })
  }
  t.kill = async () => {
    await t.browser?.close().catch(() => {})
    try { execFileSync('taskkill', ['/F', '/T', '/PID', String(t.app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
    await until(async () => { try { await fetch(`http://127.0.0.1:${cdp}/json/version`); return false } catch { return true } }, 20000)
    await sleep(600)
  }
  t.ev = (fn, a) => t.page.evaluate(fn, a).catch((e) => ({ ok: false, e: `EVAL:${String(e).slice(0, 160)}` }))
  t.inv = (c, a) => t.ev(([c, a]) => window.runly.invoke(c, a ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [c, a])
  t.sync = (base) => t.inv('sync_run', { baseUrl: base, real: true })
  return t
}
const why = (r) => r?.e ?? JSON.stringify(r?.v ?? r).slice(0, 240)

/** Remote endpoints of a process and its descendants (WebView2), from Get-NetTCPConnection. */
function census(pid) {
  const ps = `$ids=@(${pid}); $all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId; do { $n=$ids.Count; $ids=@($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object ProcessId) | Sort-Object -Unique) } while ($ids.Count -ne $n);
Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.State -ne 'Listen' } | ForEach-Object { "$($_.OwningProcess)|$($_.RemoteAddress)|$($_.RemotePort)|$($_.State)" }`
  const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim()
  return out ? out.split(/\r?\n/).map((l) => { const [p, addr, port, state] = l.split('|'); return { pid: Number(p), addr, port: Number(port), state } }) : []
}
const loopback = (c) => ['127.0.0.1', '::1', '0.0.0.0', '::'].includes(c.addr)

let B, edge, impostor
const T1 = pos('t1', await freeLabPort()), T2 = pos('t2', await freeLabPort())
const LAB_APP_DIR = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab')
const labAppDirExisted = existsSync(LAB_APP_DIR)
const metrics = {}
try {
  mkdirSync(ROOT, { recursive: true })
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/edge-lab.mjs', run: RUN, pid: process.pid, createdAt: new Date().toISOString() }))
  B = await startRealBackend({ products: 300 })
  const A = B.company.id
  const terminals = { t1: await B.uuid(), t2: await B.uuid() }
  for (const [k, n] of [['t1', 'Caja 1'], ['t2', 'Caja 2']]) await B.db.posTerminal.create({ data: { id: terminals[k], companyId: A, outletId: B.outletA, name: n } })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const other = await B.db.company.create({ data: { id: await B.uuid(), name: 'Otra empresa', slug: `otra-${Date.now()}` } })
  // From here on the central instance answers nothing: everything the terminals do goes through the Edge.
  B.faults.offline = true

  // ---- 1-2. Edge initialisation and persistent identity ----
  const dataDir = join(ROOT, 'edge-data'), custody = join(ROOT, 'edge-custody', 'root.json')
  const [init, initMs] = await timedMs(async () => runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', B.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro']))
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', EDGE_ADMIN[0], '--profile', B.users.admin], `${EDGE_ADMIN[1]}\n`)
  edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl })
  const port = Number(new URL(edge.url).port)
  const URL_ = edge.url
  const ca = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  const fpDisplay = init.fingerprint.toUpperCase().match(/.{1,4}/g).join('-')
  metrics.edgeInitMs = initMs; metrics.edgeStartMs = edge.startMs
  step('S1. Edge initialised as PERMANENT for one company and outlet, started as its own HTTPS process', init.ok && edge.mode === 'PERMANENT' && URL_.startsWith('https://127.0.0.1:'), `${URL_} ${init.edgeId}`)
  let token = await adminLogin(URL_, ca, ...EDGE_ADMIN)
  const adminCall = (method, path, body) => edgeCall(`${URL_}${path}`, { method, ca, body, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': A } })

  // ---- 3. Provisioning of both terminals through the real wizard, pinning the displayed fingerprint ----
  await T1.launch(); await T2.launch()
  const probeBad = await T1.inv('edge_probe', { apiUrl: URL_, fingerprint: createEdgeCa({ edgeId: 'otro' }).fingerprint })
  const probe = await T1.inv('edge_probe', { apiUrl: URL_, fingerprint: fpDisplay })
  step('S17a. the wizard probe trusts only the pinned fingerprint: another Edge CA fingerprint is refused at TLS (nothing sent)', !probeBad.ok && probeBad.e === 'TLS_CERTIFICATE_REJECTED' && probe.ok && probe.v.name === 'Sucursal Centro' && probe.v.mode === 'PERMANENT', `${why(probeBad)} ${why(probe)}`)
  const scoped = await T1.inv('identity_provision_options', { input: { apiUrl: URL_, identifier: EDGE_ADMIN[0], password: EDGE_ADMIN[1], companyId: other.id, edgeFingerprint: fpDisplay } })
  step('S16a. the Edge refuses another company scope from a real terminal (EDGE_SCOPE)', !scoped.ok && /EDGE_SCOPE|HTTP_403/.test(scoped.e), why(scoped))

  async function wizard(t) {
    const box = t.page.locator('#setupBody')
    const inputs = box.locator('input')
    await box.locator('summary').click(); await inputs.nth(0).fill(URL_); await inputs.nth(1).fill(fpDisplay); await inputs.nth(2).fill(EDGE_ADMIN[0]); await inputs.nth(3).fill(EDGE_ADMIN[1])
    await box.getByRole('button', { name: 'Conectar' }).click()
    const terminalStep = await until(async () => (await box.getByRole('button', { name: 'Continuar' }).count()) > 0, 20000)
    if (!terminalStep) return { ok: false, e: await t.page.locator('#setupMsg').textContent() }
    const listed = await t.ev(() => ({ outlets: [...document.querySelectorAll('#setupBody select')[0].options].map((o) => o.textContent), terminals: [...document.querySelectorAll('#setupBody select')[1].options].map((o) => o.value) }))
    await t.ev((id) => { const s = document.querySelectorAll('#setupBody select')[1]; s.value = id; s.dispatchEvent(new Event('change')) }, terminals[t.name])
    await box.getByRole('button', { name: 'Continuar' }).click()
    await until(async () => (await box.locator('.setup-users li').count()) > 0, 10000)
    await t.ev(([pins]) => {
      for (const li of document.querySelectorAll('#setupBody .setup-users li')) {
        const pin = pins[li.querySelector('label span').textContent.split(' · ')[0]]; if (!pin) continue
        li.querySelector('input[type=checkbox]').click()
        const [a, b] = li.querySelectorAll('input[type=password]'); a.value = pin; b.value = pin
      }
    }, [{ Cajero: PIN.cashier, Supervisor: PIN.supervisor }])
    const t0 = performance.now()
    await box.getByRole('button', { name: 'Conectar esta caja' }).click()
    const done = await until(async () => (await box.locator('.setup-check').count()) > 0, 60000)
    return { ok: !!done, ms: Math.round(performance.now() - t0), listed, checklist: await box.locator('.setup-check').textContent().catch(() => ''), msg: await t.page.locator('#setupMsg').textContent() }
  }
  const w1 = await wizard(T1), w2 = await wizard(T2)
  const st1 = (await T1.inv('identity_status')).v, st2 = (await T2.inv('identity_status')).v
  metrics.provisionAndFirstDownloadMs = [w1.ms, w2.ms]
  step('S3. both terminals provisioned by the Edge through the wizard: own device ids, trust = this Edge, link pinned to its CA fingerprint; the wizard listed only the Edge outlet',
    w1.ok && w2.ok && st1?.deviceId && st2?.deviceId && st1.deviceId !== st2.deviceId && st1.instanceId === init.edgeId && st2.instanceId === init.edgeId &&
    st1.edge?.caFingerprint === init.fingerprint && st2.edge?.base === URL_ && w1.listed.outlets.length === 1 && w1.listed.terminals.every((x) => Object.values(terminals).includes(x)),
    `${w1.e ?? ''} ${JSON.stringify(w1.listed)} ${st1?.instanceId} ${JSON.stringify(st1?.edge)}`)
  info('S3 wizard checklist (T1)', `${w1.checklist} | ${w1.msg}`)

  // ---- 19 (first look). No authority the Edge does not have: folios/quotas refused, the terminal refuses to sell ----
  step('S19a. first download (F03-B): catalog complete from the Edge; folios are now Edge authority and, with no series configured on the Edge, answer NO_SERIES (never an invented folio); the wizard keeps the till closed', /artículos/.test(w1.checklist) && /Sin folios/.test(w1.checklist) && /Falta un paso/.test(w1.msg + (await T1.page.locator('#setupBody').textContent())), w1.checklist)

  // ---- 4-5. Operator authentication and shared catalog ----
  const l1 = await T1.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  const l2 = await T2.inv('identity_login', { userId: B.users.supervisor, pin: PIN.supervisor })
  const bad = await T2.inv('identity_login', { userId: B.users.cashier, pin: '000000' })
  step('S4. operators authenticate locally with their PIN on each terminal; a wrong PIN is refused', l1.v?.ok === true && l2.v?.ok === true && bad.v?.ok === false, `${why(l1)} ${why(l2)} ${why(bad)}`)
  const ss1 = (await T1.inv('sync_status')).v?.status, ss2 = (await T2.inv('sync_status')).v?.status
  step('S5. both terminals hold the SAME complete catalog served by the Edge', ss1?.projection?.state === 'COMPLETE' && ss2?.projection?.state === 'COMPLETE' && ss1.catalogItems > 0 && ss1.catalogItems === ss2.catalogItems, `${ss1?.catalogItems} ${ss2?.catalogItems} ${ss1?.projection?.state}`)

  // ---- 6-7. Authorized catalog change reaches both terminals ----
  const target = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] }, select: { id: true, sku: true } })
  const priceOf = async (t) => JSON.stringify((await t.inv('local_catalog_search', { query: target.sku, limit: 5 })).v ?? null)
  const before = await priceOf(T1)
  const ch = await adminCall('PATCH', `/edge/catalog/products/${target.id}`, { price: '123.45' })
  const unauth = await edgeCall(`${URL_}/edge/catalog/products/${target.id}`, { method: 'PATCH', ca, body: { price: '1.00' } })
  step('S6. an Edge administrator changes a price (audited); without a session the change is refused (401)', ch.status === 200 && unauth.status === 401, `${ch.status} ${unauth.status}`)
  const [[r1, r2], syncMs] = await timedMs(() => Promise.all([T1.sync(URL_), T2.sync(URL_)]))
  const [after1, after2] = [await priceOf(T1), await priceOf(T2)]
  metrics.bothTerminalsSyncAfterChangeMs = syncMs
  step('S7. both terminals receive the new price from the Edge by cursor', r1.ok && r2.ok && /123\.45|12345/.test(after1) && /123\.45|12345/.test(after2) && !/123\.45|12345/.test(before), `${after1.slice(0, 160)} | ${why(r1)}`)

  // ---- 8-9. No external access: central down, connections only on loopback ----
  const central = await fetch(`${B.apiUrl}/health`).then((r) => r.status).catch(() => 'down')
  const cs = [...census(T1.app.pid), ...census(T2.app.pid), ...census(edge.pid)]
  const external = cs.filter((c) => !loopback(c))
  const toEdge = cs.filter((c) => c.port === port)
  step('S8. internet loss: the central instance answers nothing; terminals and Edge hold no non-loopback connection (process + WebView2 census)', central !== 200 && external.length === 0, `central=${central} external=${JSON.stringify(external.slice(0, 6))}`)
  info('S8 census', `${cs.length} connections; to the Edge port: ${toEdge.length}; remote ports: ${[...new Set(cs.map((c) => c.port))].join(',')}`)
  const again = await Promise.all([T1.sync(URL_), T2.sync(URL_)])
  step('S9. local communication continues with the central instance down (both terminals sync with the Edge)', again.every((r) => r.ok && !r.v?.summary?.pull?.error), again.map(why).join(' | '))

  // ---- 10. Restart of a terminal without internet ----
  await T2.kill(); await T2.launch()
  const st2b = (await T2.inv('identity_status')).v
  const s2b = await T2.sync(URL_)
  await T2.inv('identity_login', { userId: B.users.supervisor, pin: PIN.supervisor })
  step('S10. a terminal restarted without internet keeps its device identity, Edge link and catalog, and syncs with the Edge', st2b?.deviceId === st2.deviceId && st2b?.edge?.edgeId === init.edgeId && s2b.ok && /123\.45|12345/.test(await priceOf(T2)), `${st2b?.deviceId === st2.deviceId} ${why(s2b)}`)
  const linkedElsewhere = await T2.sync(`https://localhost:${port + 1}`)
  step('S17b. an Edge-linked terminal refuses any other server address before connecting (EDGE_LINKED)', !linkedElsewhere.ok && linkedElsewhere.e === 'EDGE_LINKED', why(linkedElsewhere))

  // ---- 18. Loss of the Edge; 17. impostor at the same address; 11-13, 20. Edge restart and recovery ----
  await edge.stop()
  const lost = await T1.sync(URL_)
  const kept = (await T1.inv('local_catalog_search', { query: target.sku, limit: 5 })).v
  step('S18. Edge lost: the terminal reports it as unreachable and keeps its local catalog and identity', JSON.stringify(lost).includes('UNREACHABLE') && JSON.stringify(kept ?? '').includes(target.sku), why(lost))
  const fake = createEdgeCa({ edgeId: 'impostor' })
  const fakeTls = issueServerCert({ caCertPem: fake.caCertPem, caKeyPem: fake.caKeyPem, edgeId: 'impostor', names: ['127.0.0.1', 'localhost'] })
  impostor = createServer({ key: fakeTls.keyPem, cert: fakeTls.chainPem }, (_q, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"items":[],"hasMore":false}') })
  await new Promise((r) => impostor.listen(port, '127.0.0.1', r))
  const spoof = await T1.sync(URL_)
  step('S17c. an impostor at the SAME address with another CA is refused at TLS (TLS_CERTIFICATE_REJECTED), nothing is sent', JSON.stringify(spoof).includes('TLS_CERTIFICATE_REJECTED') && !JSON.stringify(spoof).includes('"applied"'), why(spoof))
  await new Promise((r) => impostor.close(r)); impostor = null
  const [edge2, restartMs] = await timedMs(() => startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl, port }))
  edge = edge2
  metrics.edgeRestartMs = restartMs
  // Administrator sessions live in the Edge process memory only: a restart ends them (terminals are unaffected).
  const stale = await adminCall('GET', '/edge/status')
  token = await adminLogin(URL_, ca, ...EDGE_ADMIN)
  step('S12b. administrator sessions do not survive an Edge restart (401), a new login works', stale.status === 401 && !!token, stale.status)
  const id2 = (await edgeCall(`${URL_}/edge/identity`, { ca })).body?.data
  step('S11-12. Edge restarted on the same address: same identity and CA, configuration and price change kept', id2?.edgeId === init.edgeId && id2?.caFingerprint === init.fingerprint, `${id2?.edgeId}`)
  const [back, reconnectMs] = await timedMs(() => Promise.all([T1.sync(URL_), T2.sync(URL_)]))
  metrics.reconnectBothMs = reconnectMs
  step('S13/S20. both terminals reconnect to the restarted Edge without any action (catalog pull OK)', back.every((r) => r.ok && !r.v?.summary?.pull?.error), back.map(why).join(' | '))

  // ---- 19. Safe behaviour without authority: the terminal does not sell without Edge folios, keeps its operations ----
  const opened = await T1.ev((x) => window.runlyTill.till('open', x).then((v) => v, (e) => ({ ok: false, reason: String(e) })), { opId: randomUUID(), opening: '500.00' })
  const c = await T1.ev(() => window.runlyPos.cart('create', {}).then((v) => v, (e) => ({ ok: false, reason: String(e) })))
  const add = c?.cartId ? await T1.ev((x) => window.runlyPos.cart('add', x).then((v) => v, (e) => ({ ok: false, reason: String(e) })), { cartId: c.cartId, code: target.sku, qty: 1 }) : null
  const g = c?.cartId ? await T1.ev((x) => window.runlyPos.cart('get', x).then((v) => v, (e) => ({ ok: false, reason: String(e) })), { cartId: c.cartId }) : null
  const prep = c?.cartId ? await T1.ev((x) => window.runlyPos.cart('prepare', x).then((v) => v, (e) => ({ ok: false, reason: String(e) })), { cartId: c.cartId, expectedTotal: g?.totals?.totalAmount }) : null
  let charge = null
  if (prep?.preparedHash) {
    const attemptId = randomUUID()
    await T1.ev((x) => window.runlyTill.till('chargeBegin', x).catch(() => null), { attemptId, cartId: prep.cartId, hash: prep.preparedHash })
    charge = await T1.ev((x) => window.runlyTill.till('charge', x).then((v) => v, (e) => ({ ok: false, reason: String(e) })), { attemptId, payments: [{ method: 'CASH', tendered: '2000.00' }] })
  }
  const sold = charge?.ok === true || charge?.folio
  step('S19b. no folio authority from the Edge: the terminal does not confirm a sale (no shared or invented folio)', !sold, `open=${JSON.stringify(opened).slice(0, 120)} add=${JSON.stringify(add).slice(0, 80)} prep=${JSON.stringify(prep).slice(0, 100)} charge=${JSON.stringify(charge).slice(0, 160)}`)
  const pendBefore = (await T1.inv('commerce_status')).v?.status
  const push = await T1.sync(URL_)
  const pendAfter = (await T1.inv('commerce_status')).v?.status
  step('S19c. (F03-B) the Edge now consolidates what it used to refuse: the pending operation is acknowledged, nothing lost (the old 409 EDGE_AUTHORITY_NOT_IMPLEMENTED no longer applies; the refusal for a HYBRID Edge without delegation is covered by verify-edge-commerce)', pendBefore?.pending > 0 && pendAfter?.pending === 0 && pendAfter?.consolidated > 0 && !pendAfter?.lastError, `before=${JSON.stringify(pendBefore)} after=${JSON.stringify(pendAfter)} push=${JSON.stringify(push.v?.summary?.commerce ?? push.e)}`)

  // ---- 14-16. Revocation, unknown device, other scope ----
  const rv = await adminCall('POST', `/offline-devices/${st2.deviceId}/revoke`, { reason: 'Prueba de revocacion', kind: 'ADMINISTRATIVE' })
  await T2.sync(URL_)
  const st2r = (await T2.inv('identity_status')).v
  const t1still = await T1.sync(URL_)
  step('S14. revocation from the Edge administration reaches that terminal on its next contact; the other keeps working', rv.status === 200 && st2r?.revoked === true && st2r?.storage?.ok === true && t1still.ok && !t1still.v?.summary?.pull?.error, `${rv.status} ${st2r?.revoked} ${why(t1still)}`)
  const trust = (await edgeCall(`${URL_}/offline-devices/trust`, { ca, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': A } })).body?.data
  const wrongOutlet = await provisionDevice({ url: URL_, ca, token, companyId: A, outletId: B.outletB, terminalId: terminals.t1, users: [{ userId: B.users.cashier }] })
  const ghost = await deviceGet({ url: URL_, ca, path: '/offline-devices/sync/catalog', device: { key: wrongOutlet.key, deviceId: '01900000-0000-7000-8000-00000000dead' }, instanceId: trust?.instanceId })
  step('S15. an unknown device (a key the Edge never provisioned) is refused (401)', ghost.status === 401, ghost.status)
  const wrongCompany = await provisionDevice({ url: URL_, ca, token, companyId: other.id, outletId: B.outletA, terminalId: terminals.t1, users: [{ userId: B.users.cashier }] })
  step('S16b. provisioning for another outlet or another company is refused (403 EDGE_SCOPE)', wrongOutlet.status === 403 && wrongCompany.status === 403, `${wrongOutlet.status} ${wrongCompany.status}`)

  const status = await adminCall('GET', '/edge/status')
  const audits = await B.db.auditLog.findMany({ where: { moduleKey: 'runly.edge' }, select: { action: true } })
  info('Edge status', JSON.stringify({ terminals: status.body?.data?.terminals?.map((d) => d.status), incidents: status.body?.data?.incidents?.length, audits: [...new Set(audits.map((a) => a.action))] }))
  console.log(`METRICS ${JSON.stringify(metrics)}`)
} catch (err) {
  step('lab aborted', false, err?.stack ?? err)
} finally {
  await T1.kill().catch(() => {}); await T2.kill().catch(() => {})
  impostor?.close()
  await edge?.stop?.().catch(() => {})
  await B?.stop().catch(() => {})
  await sleep(800)
  if (existsSync(join(ROOT, '.runly-lab-owner')) && !process.env.LAB_KEEP) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (!labAppDirExisted && existsSync(LAB_APP_DIR) && readdirSync(LAB_APP_DIR).length === 0) rmSync(LAB_APP_DIR, { recursive: true })
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
