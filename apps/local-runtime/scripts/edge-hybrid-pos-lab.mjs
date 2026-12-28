// F03-C hybrid Edge POS laboratory. Two REAL Runly POS release-lab binaries sell through a HYBRID Edge that is linked to
// a central instance (verify-edge-central.mjs harness: central edge-central routers behind HTTPS with a lab CA, own
// PostgreSQL; the Edge has its own PostgreSQL and receives everything from the central). The central is disconnected
// while the registers sell; the Edge enforces the delegation it holds, and on reconnection the central applies every
// sale once (including a lost reply after its commit). Loopback only; synthetic keys and data.
//
// Run (after node scripts/build-pos.mjs lab):  node apps/local-runtime/scripts/edge-hybrid-pos-lab.mjs     LAB_KEEP=1 keeps the run dir
import { claimLabRoot } from './lab-owner.mjs'
import { fractionalContingency, fractionalDocs } from './lib/cp3c-fractional.mjs'
import { spawn, execFileSync, execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, freeLabPort, requireReleaseLab } from './lab-release.mjs'
import { LAB_SINK_PRINTER } from './lab-print-targets.mjs'
import { closeMainWindow, exited, windowsOf } from './lab-window.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from '../../api/scripts/verify-edge-service.mjs'
import { startCentral } from '../../api/scripts/verify-edge-central.mjs'
import { edgeCall, adminLogin } from '../../api/scripts/edge-device-client.mjs'
import { createPosReceiptTemplateService } from '../../api/src/routes/pos/pos-receipt-template-service.js'
import { tap } from './lab-ui.mjs'

const RUN = `f03c-hybrid-pos-${process.pid}-${randomUUID().slice(0, 8)}`
const ROOT = join(tmpdir(), `runly-${RUN}`)
const EVIDENCE = resolve('.artifacts', RUN)
const checks = []
const PIN = { cashier: '735204', supervisor: '482913' }
const EDGE_ADMIN = ['admin@edge.test', 'contrasena-larga-de-lab']
let failed = false
const step = (name, ok, detail = '') => { checks.push({ name, ok, detail: String(detail) }); if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 320)}` : ''}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const timedMs = async (fn) => { const t = performance.now(); const v = await fn(); return [v, Math.round(performance.now() - t)] }
const pctl = (a, p) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))]
const why = (r) => r?.e ?? JSON.stringify(r?.v ?? r).slice(0, 240)
const projection = () => readFileSync(resolve('prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [resolve('apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: resolve('apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))

requireReleaseLab()

/** One Runly POS release-lab process driven over CDP (same driver as edge-pos-lab.mjs). */
function pos(name, cdp) {
  const t = { name, cdp, data: join(ROOT, name), app: null, browser: null, page: null }
  t.launch = async () => {
    t.sink = join(ROOT, `sink-${name}`); mkdirSync(t.sink, { recursive: true })
    // F04-E: a lab-only simulated monitor for the customer display (no physical monitor of the owner is used).
    if (!existsSync(join(ROOT, 'monitors.json'))) writeFileSync(join(ROOT, 'monitors.json'), JSON.stringify(['LAB-MONITOR-2']))
    t.app = spawn(RELEASE_LAB_EXE, [], { env: { ...process.env, RUNLY_LR_DISPLAY_SIM_FILE: join(ROOT, 'monitors.json'), RUNLY_LR_DATA_DIR: t.data, RUNLY_LR_LAB_CA_PEM: '', RUNLY_LR_PRINT_OUTPUT_DIR: EVIDENCE, RUNLY_LR_RAW_SINK_DIR: t.sink, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, `wv2-${name}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp}` }, stdio: 'ignore' })
    await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
    t.browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000, 300)
    t.page = await until(async () => t.browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost') && !p.url().includes('customer.html')), 30000)
    t.page.setDefaultTimeout(20000)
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
  // F04-E customer display: windows seen by DevTools and what the customer reads.
  t.customers = async () => (await (await fetch(`http://127.0.0.1:${cdp}/json/list`)).json()).filter((x) => x.type === 'page' && x.url.includes('customer.html')).length
  t.customer = async () => { const p = t.browser.contexts().flatMap((c) => c.pages()).find((x) => x.url().includes('customer.html') && !x.isClosed()); return p ? p.evaluate(() => ({ phase: document.getElementById('screen').dataset.phase, text: document.body.innerText })).catch(() => ({})) : {} }
  t.waitPhase = (phase, ms = 8000) => until(async () => { const v = await t.customer(); return v.phase === phase && v }, ms, 30)
  return t
}

let B, E, C, edge
const T1 = pos('t1', await freeLabPort()), T2 = pos('t2', await freeLabPort())
const LAB_APP_DIR = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab')
const labAppDirExisted = existsSync(LAB_APP_DIR)
const metrics = {}
try {
  mkdirSync(ROOT, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true }); claimLabRoot(EVIDENCE, { owner: RUN, purpose: 'lab evidence (kept, never auto-removed)', ttlMs: 30 * 24 * 3600000 })
  process.env.RUNLY_LAB_SESSION = RUN
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/edge-hybrid-pos-lab.mjs', run: RUN, pid: process.pid, project: 'runly', purpose: 'F03-C hybrid native integration', createdAt: new Date().toISOString(), expires: new Date(Date.now() + 3600000).toISOString() }))
  B = await startRealBackend({ products: 300 })
  E = await startRealBackend({ empty: true })
  B.sql(projection()); E.sql(projection())
  B.faults.offline = true // the central's device routes are never used: registers talk only to the Edge
  const A = B.company.id
  const terminals = { t1: await B.uuid(), t2: await B.uuid() }
  for (const [k, n] of [['t1', 'Caja 1'], ['t2', 'Caja 2']]) await B.db.posTerminal.create({ data: { id: terminals[k], companyId: A, outletId: B.outletA, name: n } })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const track = async (n, qty) => { const id = B.ids.simple[n]; await B.db.catalogProduct.update({ where: { id }, data: { trackStock: true, stock: qty } }); await B.db.catalogStockBalance.create({ data: { companyId: A, productId: id, outletId: B.outletA, scope: 'OUTLET', quantity: qty } }); return { id, ...(await B.db.catalogProduct.findUnique({ where: { id }, select: { sku: true, price: true } })) } }
  const BULK = await track(10, 50), LAST = await track(11, 1)
  // CP3-B: a measured (kg) item: 25.000 kg at the central, 10.000 delegated to the hybrid Edge.
  const KILO = await track(13, '25.000'); await B.db.catalogProduct.update({ where: { id: KILO.id }, data: { quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010', price: '89.90' } })
  C = await startCentral(B)
  const caFile = join(ROOT, 'central-ca.pem'); writeFileSync(caFile, C.caPem)
  // Decimal oracles (exact) for the CP3-B steps; the older steps compare whole numbers.
  const centralD = (p) => B.db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } }).then((b) => b.quantity)
  const localD = (p) => E.db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } }).then((b) => b?.quantity ?? 0)
  const central = (p) => centralD(p).then(Number)
  const local = (p) => localD(p).then(Number)

  // ---- hybrid Edge: init, link, approval, delegations ----
  const dataDir = join(ROOT, 'edge-data'), custody = join(ROOT, 'edge-custody', 'root.json')
  const init = runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', E.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro', '--mode', 'hybrid'])
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', EDGE_ADMIN[0], '--profile', B.users.admin], `${EDGE_ADMIN[1]}\n`)
  const reg = await C.call('POST', '/edge-central/admin/edges', { outletId: B.outletA, name: 'Edge Centro' })
  const link = await linkCli(['--data', dataDir, '--database', E.databaseUrl, '--url', C.url, '--ca', caFile, '--code', reg.body.data.linkCode])
  const inst = reg.body.data.installationId
  await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: link.fingerprint })
  await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: BULK.id, quantity: 30, requestId: await B.uuid() })
  await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: LAST.id, quantity: 1, requestId: await B.uuid() })
  const kgAssign = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: KILO.id, quantity: '10.000', requestId: await B.uuid() })
  const fol = {}
  for (const [k, code] of [['t1', 'HA'], ['t2', 'HB']]) fol[k] = (await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: terminals[k], code, size: 1000, requestId: await B.uuid() })).body.data
  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  const URL_ = edge.url, port = Number(new URL(URL_).port)
  const ca = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  let token = await adminLogin(URL_, ca, ...EDGE_ADMIN)
  const adminCall = (method, path, body) => edgeCall(`${URL_}${path}`, { method, ca, body, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': A } })
  const sync = async () => (await adminCall('POST', '/edge/sync/run')).body?.data
  // F05-B: the central publishes a receipt design and assigns it before the Edge's first bundle (real service, real DB).
  const tplSvc = createPosReceiptTemplateService({ prisma: B.db })
  const ct = await tplSvc.create({ companyId: A, actorId: B.users.admin, input: { design: 'detallado', documentType: 'SALE', paper: 80, name: 'Central detallado' } })
  await tplSvc.publish({ companyId: A, actorId: B.users.admin, id: ct.id, draftRevision: ct.draftRevision })
  await tplSvc.assign({ companyId: A, actorId: B.users.admin, input: { documentType: 'SALE', scope: 'COMPANY', templateId: ct.id, pinnedVersion: null, revision: 0 } })
  const s1 = await sync()
  step('H1. hybrid Edge linked over pinned HTTPS and approved by fingerprint; it holds a delegation, the signed bundle, 30 + 1 delegated units and one folio range per register (central free stock 50 - 30 - 1 committed)',
    init.ok && link.linkState === 'AWAITING_APPROVAL' && s1?.linkState === 'ACTIVE' && s1.delegation && (await local(BULK)) === 30 && (await local(LAST)) === 1 && (await central(BULK)) === 50,
    `${s1?.linkState} ${s1?.lastError} bulk=${await local(BULK)} last=${await local(LAST)}`)

  // ---- two Windows registers through the real wizard, pinned to the Edge fingerprint ----
  const fpDisplay = init.fingerprint.toUpperCase().match(/.{1,4}/g).join('-')
  await T1.launch(); await T2.launch()
  const probe = await T1.inv('edge_probe', { apiUrl: URL_, fingerprint: fpDisplay })
  async function wizard(t) {
    const box = t.page.locator('#setupBody'), inputs = box.locator('input')
    await box.locator('summary').click(); await inputs.nth(0).fill(URL_); await inputs.nth(1).fill(fpDisplay); await inputs.nth(2).fill(EDGE_ADMIN[0]); await inputs.nth(3).fill(EDGE_ADMIN[1])
    await box.getByRole('button', { name: 'Conectar' }).click()
    if (!await until(async () => (await box.getByRole('button', { name: 'Continuar' }).count()) > 0, 20000)) return { ok: false, e: await t.page.locator('#setupMsg').textContent() }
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
    await box.getByRole('button', { name: 'Vincular esta caja' }).click()
    return { ok: !!await until(async () => (await box.locator('.setup-check').count()) > 0, 60000), e: await t.page.locator('#setupMsg').textContent() }
  }
  const w1 = await wizard(T1), w2 = await wizard(T2)
  const st1 = (await T1.inv('identity_status')).v
  await T1.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await T2.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  step('H2. two release-lab Windows registers provisioned by the HYBRID Edge through the real wizard (probe shows mode HYBRID; trust = the Edge)',
    probe.ok && probe.v.mode === 'HYBRID' && w1.ok && w2.ok && st1?.instanceId === init.edgeId, `${why(probe)} ${w1.e} ${w2.e} ${st1?.instanceId}`)

  const ev = (t, fn, a) => t.ev(fn, a)
  const cart = (t, a, x) => ev(t, ([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  const till = (t, a, x) => ev(t, ([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  const prep = async (t, lines) => {
    const c = (await cart(t, 'create')).v
    for (const [sku, qty] of lines) { const r = await cart(t, 'add', { cartId: c.cartId, code: sku, qty }); if (!r.ok) return r }
    const g = (await cart(t, 'get', { cartId: c.cartId })).v
    return cart(t, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })
  }
  const sell = async (t, lines, tendered = '9000.00') => {
    const p = await prep(t, lines); if (!p.ok) return { prepared: p }
    const attemptId = randomUUID()
    await till(t, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
    const charge = await till(t, 'charge', { attemptId, payments: [{ method: 'CASH', tendered }] })
    if (!charge.ok) return { prepared: p, charge }
    const [commit, commitMs] = await timedMs(() => t.inv('edge_sale_commit', { saleId: charge.v.saleId }))
    return { charge, commit: commit.v, commitRaw: commit, commitMs, saleId: charge.v.saleId }
  }
  await T1.sync(URL_); await T2.sync(URL_)
  const openTill = async (t, amount) => { await t.page.evaluate(() => window.runly.refresh()); if (await t.page.locator('#setup').isVisible()) await t.page.locator('#setup').getByRole('button', { name: 'Ir a la caja' }).click() /* AirFlow: the post-link checklist hands over to the till */; const input = t.page.locator('#openFund'); await input.waitFor({ timeout: 15000 }).catch(async () => { throw new Error(`no opening card: ${await t.page.evaluate(() => [document.getElementById('app').dataset.screen, document.getElementById('pos').hasAttribute('data-closed'), document.getElementById('tillstate')?.textContent, document.getElementById('tillmsg')?.textContent].join(' | '))}`) }); await input.fill(amount); await input.press('Enter'); return until(async () => { const r = await till(t, 'current'); return r.v?.state === 'OPEN' ? r : null }) }
  await openTill(T1, '500.00'); await openTill(T2, '300.00')
  // ---- F04-E: customer display on register 1 (supervisor configures it; lab-only simulated monitor) ----
  await T1.inv('identity_login', { userId: B.users.supervisor, pin: PIN.supervisor })
  const dispSave = await T1.inv('pos_print', { action: 'peripheralSave', args: { kind: 'DISPLAY', name: 'Pantalla del cliente', target: 'LAB-MONITOR-2', options: { mode: 'WINDOW', welcomeTitle: 'Bienvenido', welcomeMessage: '', returnAfterMs: 60000 } } })
  const dispOpen = await T1.inv('pos_print', { action: 'displayOpen', args: {} })
  await T1.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  await until(async () => (await T1.customers()) === 1, 8000)

  // ---- central disconnected: the Edge alone, bounded by its delegation ----
  C.faults.offline = true
  const h3 = await sell(T1, [[BULK.sku, 2]])
  const folioNo = Number(String(h3.charge?.v?.folio ?? '').split('-').pop())
  step('H3. central DISCONNECTED: register 1 sells 2 under the delegation; the Edge confirms it with a folio inside the range the central delegated (Edge stock 30 -> 28)',
    h3.commit?.state === 'CONFIRMED_EDGE' && folioNo >= Number(fol.t1.rangeFrom) && folioNo <= Number(fol.t1.rangeTo) && (await local(BULK)) === 28, `${h3.commit?.state} folio=${h3.charge?.v?.folio} range=${fol.t1.rangeFrom}-${fol.t1.rangeTo} edge=${await local(BULK)} ${why(h3.commitRaw ?? h3.charge ?? {})}`)
  // ---- HT1. F05-B: the central's design reaches the register through the hybrid Edge; the Edge cannot author designs ----
  const posDoc = (t, a, x) => t.ev(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_doc', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  const htState = (await posDoc(T1, 'templates')).v?.templates
  const h3Sale = (await posDoc(T1, 'sale', { saleId: h3.saleId })).v
  const edgeList = await adminCall('GET', '/edge/admin/receipt-templates')
  const edgeCreate = await adminCall('POST', '/edge/admin/receipt-templates', { design: 'moderno', documentType: 'SALE', paper: 80 })
  const edgeAssign = await adminCall('PUT', '/edge/admin/receipt-templates-assignments', { documentType: 'SALE', scope: 'COMPANY', templateId: null, revision: 1 })
  const edgeVersions = await E.db.posReceiptTemplateVersion.count(), edgeDrafts = await E.db.posReceiptTemplate.findMany({ select: { draftBody: true } })
  step('HT1. F05-B under a HYBRID Edge: the design the central published reaches the Edge in its signed bundle (published version only, no draft content) and register 1 through the Edge; the Edge sale names that version; the Edge refuses to create or assign designs (central authority)',
    htState?.active?.SALE?.version === 1 && htState.active.SALE.templateId === ct.id && h3Sale?.receipt?.presentation?.template?.version === 1 && edgeList.status === 200 && edgeCreate.status === 409 && edgeAssign.status === 409 && edgeVersions === 1 && edgeDrafts.every((d) => !d.draftBody?.blocks?.length),
    `register=${JSON.stringify(htState?.active?.SALE ?? null).slice(0, 90)} sale=v${h3Sale?.receipt?.presentation?.template?.version} list=${edgeList.status} create=${edgeCreate.status}/${edgeCreate.body?.code} assign=${edgeAssign.status} versions=${edgeVersions}`)
  const hx1 = await T1.waitPhase('CONFIRMED')
  step('HX1. F04-E Edge sale on the customer display: the screen leaves "processing" only with the Edge verdict and shows success with the totals and change Rust confirmed (CONFIRMED_EDGE)',
    dispSave.v?.ok !== false && dispOpen.v?.ok === true && !!hx1 && hx1.text.includes(h3.commit?.sale?.change ?? '-') && hx1.text.includes(h3.commit?.sale?.total ?? '-'), `save=${why(dispSave)} open=${why(dispOpen)} view=${JSON.stringify(hx1 || await T1.customer()).slice(0, 200)}`)
  const h4 = await sell(T2, [[BULK.sku, 29]])
  step('H4. register 2 tries 29 units: more than the Edge holds (28) although the central outlet has 50; the Edge refuses it (VOIDED INSUFFICIENT_STOCK), nothing moves',
    h4.commit?.state === 'VOIDED' && h4.commit?.code === 'INSUFFICIENT_STOCK' && (await local(BULK)) === 28, `${h4.commit?.state} ${h4.commit?.code} ${why(h4.commitRaw ?? h4.charge ?? {})}`)
  const [r1, r2] = await Promise.all([sell(T1, [[LAST.sku, 1]]), sell(T2, [[LAST.sku, 1]])])
  const verdicts = [r1.commit?.state, r2.commit?.state].sort()
  step('H5. both registers race for the single delegated unit: exactly one CONFIRMED_EDGE, the other VOIDED', verdicts.join() === 'CONFIRMED_EDGE,VOIDED' && (await local(LAST)) === 0, `${verdicts} edge=${await local(LAST)}`)
  const t1v = r1.commit?.state === 'CONFIRMED_EDGE' ? await T1.waitPhase('CONFIRMED') : await until(async () => { const v = await T1.customer(); return v.phase === 'CART' && /El pago no se completo/.test(v.text) && v }, 8000, 30)
  step('HX2. the race verdict reaches register 1\'s customer: CONFIRMED_EDGE shows success, VOIDED shows the cart again with "El pago no se completo" (never success)', !!t1v, `${r1.commit?.state} ${JSON.stringify(await T1.customer()).slice(0, 160)}`)
  const sellTimes = []
  for (let i = 0; i < 15; i++) { const r = await sell(i % 2 ? T2 : T1, [[BULK.sku, 1]]); if (r.commit?.state !== 'CONFIRMED_EDGE') throw new Error(`perf sale ${why(r.commitRaw ?? r.charge)}`); sellTimes.push(r.commitMs) }
  metrics.hybridRegisterConfirmMs = { n: 15, p50: pctl(sellTimes, 0.5), p95: pctl(sellTimes, 0.95) }
  const offline = await sync()
  step('H6. measured on the real registers with the central down: Edge confirmation p95 < 300 ms; the sync center shows the central unreachable and the events pending',
    pctl(sellTimes, 0.95) < 300 && !!offline?.lastError && offline.pendingEvents >= 19, `${JSON.stringify(metrics.hybridRegisterConfirmMs)} err=${offline?.lastError} pending=${offline?.pendingEvents}`)

  // ---- Edge restart with pending events, then the central returns and loses one reply ----
  await edge.stop(); edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  token = await adminLogin(URL_, ca, ...EDGE_ADMIN)
  C.faults.offline = false; C.faults.dropEventsReply = 1
  const lost = await sync()
  const back = await sync()
  const edgeOrders = await E.db.posOrder.count({ where: { companyId: A } }), centralOrders = await B.db.posOrder.count({ where: { companyId: A } })
  const held = await B.db.edgeStockDelegation.findFirst({ where: { productId: BULK.id } })
  const receipts = await B.db.edgeSyncReceipt.groupBy({ by: ['state'], _count: true })
  const sold = 2 + 15
  step('H7. Edge restarted with events pending; the central returns, commits a batch whose reply is lost, and the resend gets the same acks: every Edge order exists centrally once, the delegation consumed exactly what was sold, central stock 50 -> 33, refund authority EDGE',
    !!lost?.lastError && back?.lastError === null && back.pendingEvents === 0 && edgeOrders === centralOrders && Number(held.consumed) === sold && (await central(BULK)) === 50 - sold && (await B.db.posOrder.count({ where: { companyId: A, refundAuthority: { not: 'EDGE' } } })) === 0,
    `lost=${lost?.lastError} back=${back?.lastError} pending=${back?.pendingEvents} orders=${edgeOrders}/${centralOrders} consumed=${held?.consumed} central=${await central(BULK)} receipts=${JSON.stringify(receipts)}`)
  const after = await sell(T1, [[BULK.sku, 1]])
  step('H8. after reconnection the registers keep selling through the Edge with no change on their side', after.commit?.state === 'CONFIRMED_EDGE', why(after.commitRaw ?? after.charge ?? {}))
  // ---- CP3-B: exact kg delegation on the REAL registers: sell with the central down, reconnect, consolidate once, resend, release ----
  const Decimal = (await centralD(KILO)).constructor
  C.faults.offline = true
  const kSale = await sell(T1, [[KILO.sku, '0.850']], '100.00')
  const kOrderEdge = await E.db.posOrder.findFirst({ where: { id: kSale.saleId } })
  step('CP3B-1. central DISCONNECTED: the real register sells 0.850 kg of the 10.000 kg delegated to the hybrid Edge: CONFIRMED_EDGE, 76.42, Edge ledger 9.150, central untouched at 25.000',
    kgAssign.status === 200 && kSale.commit?.state === 'CONFIRMED_EDGE' && new Decimal(kOrderEdge.totalAmount.toString()).eq('76.42') && (await localD(KILO)).eq('9.15') && (await centralD(KILO)).eq('25'), `${kgAssign.status} ${kSale.commit?.state} ${kOrderEdge?.totalAmount} edge=${await localD(KILO)} central=${await centralD(KILO)} ${why(kSale.commitRaw ?? kSale.charge ?? {})}`)
  const kBad = await cart(T1, 'add', { cartId: (await cart(T1, 'create')).v.cartId, code: KILO.sku, qty: '0.855' })
  const FREE = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[14] } }) // an untracked piece: the mixed cart must not move BULK's later expectations
  const kMixed = await sell(T1, [[KILO.sku, '0.100'], [FREE.sku, 1]], '9000.00')
  step('CP3B-2. a quantity off the increment (0.855 with step 0.010) is refused by the register; a mixed cart (0.100 kg + 1 piece) is CONFIRMED_EDGE and consumes exactly 0.100 kg', kBad.ok === false && kMixed.commit?.state === 'CONFIRMED_EDGE' && (await localD(KILO)).eq('9.05'), `${JSON.stringify(kBad).slice(0, 100)} ${kMixed.commit?.state} edge=${await localD(KILO)}`)
  C.faults.offline = false
  const kS1 = await sync(), kS2 = await sync(), kS3 = await sync()
  const kDeleg = await B.db.edgeStockDelegation.findFirst({ where: { productId: KILO.id } })
  const kOrders = await B.db.posOrder.count({ where: { lines: { some: { productId: KILO.id } } } })
  const kMv = await B.db.catalogStockMovement.findMany({ where: { productId: KILO.id, sourceType: 'POS_SALE' } })
  step('CP3B-3. reconnection: the Edge consolidates both sales once and a resend changes nothing: delegation consumed 0.950, held 9.050, central total 24.050 (25.000 - 0.950), 2 orders, 2 ledger outflows; free central stock 15.000',
    [kS1, kS2, kS3].every((x) => x?.lastError === null) && new Decimal(kDeleg.consumed).eq('0.95') && (await centralD(KILO)).eq('24.05') && kOrders === 2 && kMv.length === 2
      && (await centralD(KILO)).minus(new Decimal(kDeleg.assigned).minus(kDeleg.consumed).minus(kDeleg.released).plus(kDeleg.returned)).eq('15'), `${[kS1, kS2, kS3].map((x) => x?.lastError)} consumed=${kDeleg?.consumed} central=${await centralD(KILO)} orders=${kOrders} mv=${kMv.length}`)
  const kRel = await C.call('POST', `/edge-central/admin/stock/${kDeleg.id}/release`, { quantity: '2.500', requestId: await B.uuid() })
  await sync(); const kS4 = await sync()
  const kD2 = await B.db.edgeStockDelegation.findFirst({ where: { productId: KILO.id } })
  step('CP3B-4. the central asks 2.500 kg back: the Edge ledger gives them up once (signed ack): released 2.500, Edge 6.550, central total 24.050 unchanged, free central 17.500',
    kRel.status === 200 && kS4?.lastError === null && new Decimal(kD2.released).eq('2.5') && (await localD(KILO)).eq('6.55') && (await centralD(KILO)).eq('24.05'), `${kRel.status} released=${kD2?.released} edge=${await localD(KILO)} central=${await centralD(KILO)}`)
  // ---- CP4-C hybrid: fractional refunds between the two REAL registers with the central DISCONNECTED, then consolidation ----
  C.faults.offline = true
  const hSale = await sell(T1, [[KILO.sku, '0.850']], '100.00')
  const hOrder = await E.db.posOrder.findFirst({ where: { id: hSale.saleId }, include: { receipts: true } })
  const hFolio = hOrder?.receipts.find((r) => r.kind === 'SALE')?.folioText
  const uiApproveH = async (t) => { const box = t.page.locator('#refundbox'); await box.getByLabel('Supervisor', { exact: true }).selectOption(B.users.supervisor); await box.getByLabel('PIN del supervisor', { exact: true }).fill(PIN.supervisor); await box.getByRole('button', { name: 'Autorizar', exact: true }).click() }
  const uiRefundH = async (t, qty) => {
    const p = t.page
    await t.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await t.inv('identity_status')
    await p.evaluate(() => { window.runlyPos.clear(); return window.runly.refresh() })
    if (await p.locator('#tillRefund').count()) await tap(p, '#tillRefund'); else await p.keyboard.press('F12')
    await p.getByLabel('Folio de la venta', { exact: true }).fill(hFolio); await p.getByLabel('Folio de la venta', { exact: true }).press('Enter')
    if (!await until(async () => (await p.getByRole('button', { name: 'Confirmar devolucion (Enter)', exact: true }).count()) > 0, 15000)) throw new Error('REFUND_LOOKUP_FAILED ' + (await p.locator('#posmsg').textContent().catch(() => '')))
    await p.locator('#refundbox input[inputmode=decimal]').first().waitFor({ timeout: 8000 })
    await p.locator('#refundbox input[inputmode=decimal]').first().fill(qty)
    // Under an Edge the button turns on only after the Edge quotes the amount: if it never does, say why (the panel's own text).
    if (!await until(async () => p.getByRole('button', { name: 'Confirmar devolucion (Enter)', exact: true }).isEnabled(), 20000, 200)) throw new Error('REFUND_QUOTE_FAILED ' + (await p.locator('#refundbox [role=status]').first().textContent().catch(() => '')) + ' | ' + (await p.locator('#posmsg').textContent().catch(() => '')))
    await p.getByRole('button', { name: 'Confirmar devolucion (Enter)', exact: true }).click()
    await uiApproveH(t)
    const text = await until(async () => { const x = await p.locator('#refundbox').textContent(); return /confirmada por Edge|no se pudo|rechaz|excede|supera|REFUND_/i.test(x) ? x : null }, 25000, 200)
    return { text: (text ?? '').replace(/\s+/g, ' ').slice(0, 140), confirmed: /confirmada por Edge/.test(text ?? '') }
  }
  const hStock = async () => await localD(KILO)
  const hh1 = await uiRefundH(T2, '0.300')
  const hr1 = await E.db.posRefund.findMany({ where: { orderId: hSale.saleId } })
  step('CP4H-1. central DISCONNECTED: register 2 recovers register 1\'s 0.850 kg sale and refunds 0.300 kg through the real UI: confirmed by the Edge, $26.97, Edge ledger 6.550 - 0.850 + 0.300 = 6.000, central untouched',
    hh1.confirmed && hr1.length === 1 && hr1[0].amount.toFixed(2) === '26.97' && (await hStock()).eq('6') && (await centralD(KILO)).eq('24.05'), `${hh1.text} refunds=${hr1.map((r) => r.amount)} edge=${await hStock()} central=${await centralD(KILO)}`)
  await T2.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click().catch(() => {})
  const [hc1, hc2] = await Promise.all([uiRefundH(T1, '0.400'), uiRefundH(T2, '0.400')])
  const hr2 = await E.db.posRefund.findMany({ where: { orderId: hSale.saleId } })
  step('CP4H-2. both REAL registers refund 0.400 kg at once with 0.550 kg left (central down): exactly one is confirmed; returned 0.700 kg, Edge ledger 6.400',
    hr2.length === 2 && [hc1.confirmed, hc2.confirmed].filter(Boolean).length === 1 && (await hStock()).eq('6.4') && hr2.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0) === Math.round((7642 * 700) / 850), `${hc1.confirmed}/${hc2.confirmed} refunds=${hr2.map((r) => r.amount)} edge=${await hStock()}`)
  await T1.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click().catch(() => {}); await T2.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click().catch(() => {})
  const hWinner = hc1.confirmed ? T1 : T2
  const hh3 = await uiRefundH(hWinner, '0.150')
  const hr3 = await E.db.posRefund.findMany({ where: { orderId: hSale.saleId } })
  step('CP4H-3. the last 0.150 kg exhausts the line at the Edge: three refunds add up to exactly $76.42, Edge ledger back to 6.550, central still untouched',
    hh3.confirmed && hr3.length === 3 && hr3.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0) === 7642 && (await hStock()).eq('6.55') && (await centralD(KILO)).eq('24.05'), `${hh3.text} refunds=${hr3.map((r) => r.amount)} edge=${await hStock()}`)
  await hWinner.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click().catch(() => {})
  C.faults.offline = false
  const hs1 = await sync(), hs2 = await sync(), hs3 = await sync()
  const hDeleg = await B.db.edgeStockDelegation.findFirst({ where: { productId: KILO.id } })
  const hCentralRefunds = await B.db.posRefund.findMany({ where: { orderId: hSale.saleId } }), hCentralOrder = await B.db.posOrder.findUnique({ where: { id: hSale.saleId } })
  step('CP4H-4. reconnection (three syncs): the central holds ONE order and 3 refunds of exactly $76.42 (REFUNDED), the delegation consumed 1.800 and returned 0.850 (held 6.550, never credited twice), central total 24.050, Edge ledger 6.550',
    [hs1, hs2, hs3].every((x) => x?.lastError === null) && hCentralRefunds.length === 3 && hCentralOrder.status === 'REFUNDED' && hCentralOrder.refundedAmount.toFixed(2) === '76.42' && new Decimal(hDeleg.consumed).eq('1.8') && new Decimal(hDeleg.returned).eq('0.85')
      && new Decimal(hDeleg.assigned).minus(hDeleg.consumed).minus(hDeleg.released).plus(hDeleg.returned).eq('6.55') && (await centralD(KILO)).eq('24.05') && (await hStock()).eq('6.55'), `${[hs1, hs2, hs3].map((x) => x?.lastError)} refunds=${hCentralRefunds.length} ${hCentralOrder?.status} consumed=${hDeleg?.consumed} returned=${hDeleg?.returned} central=${await centralD(KILO)} edge=${await hStock()}`)
  // ---- R06-H: commercial cancellation in the HYBRID Edge with the central DISCONNECTED, from the real UI of register 2 (same proven flow as CP4H); register 1's second attempt is refused; reconnection consolidates it once ----
  C.faults.offline = true
  const rhSale = await sell(T1, [[BULK.sku, 2]], '500.00')
  const rhOrder = await E.db.posOrder.findFirst({ where: { id: rhSale.saleId }, include: { receipts: true } })
  const rhFolio = rhOrder?.receipts.find((r) => r.kind === 'SALE')?.folioText
  const rhBefore = await localD(BULK)
  const uiCancelH = async (t) => {
    const p = t.page
    await t.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await t.inv('identity_status')
    await p.evaluate(() => { window.runlyPos.clear(); return window.runly.refresh() })
    // A finished refund still on screen waits for its cash handover: the cashier closes it before a new return (D3: real path).
    const handover = p.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true })
    if (await handover.isVisible().catch(() => false)) { await handover.click(); await sleep(300) }
    if (await p.locator('#tillRefund').count()) await tap(p, '#tillRefund'); else await p.keyboard.press('F12')
    await p.getByLabel('Folio de la venta', { exact: true }).fill(rhFolio); await p.getByLabel('Folio de la venta', { exact: true }).press('Enter')
    const lookedUp = await until(async () => (await p.getByRole('button', { name: 'Confirmar devolucion (Enter)', exact: true }).count()) > 0, 15000)
    if (!lookedUp) return { stage: 'lookup', confirmed: false, text: ((await p.locator('#refundbox').textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 120) }
    if (!(await p.getByRole('button', { name: 'Cancelar venta completa', exact: true }).count())) return { stage: 'no-cancel-button', confirmed: false, text: ((await p.locator('#refundbox').textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 120) }
    await p.getByRole('button', { name: 'Cancelar venta completa', exact: true }).click()
    if (!(await until(async () => await p.getByRole('button', { name: 'Confirmar devolucion (Enter)', exact: true }).isEnabled(), 30000, 200))) return { stage: 'quote', confirmed: false, text: `QUOTE_NOT_READY status=${((await p.locator('#refundbox [role=status]').first().textContent().catch(() => '')) ?? '').slice(0, 160)} posmsg=${((await p.locator('#posmsg').textContent().catch(() => '')) ?? '').slice(0, 160)}` } // Edge quote after "Cancelar venta completa" is asynchronous: wait for it, report if it never comes
    await p.getByRole('button', { name: 'Confirmar devolucion (Enter)', exact: true }).click()
    await uiApproveH(t)
    const text = await until(async () => { const x = await p.locator('#refundbox').textContent(); return /confirmada por Edge|no se pudo|rechaz|ya fue|REFUND_/i.test(x) ? x : null }, 25000, 200)
    const dom = text ? '' : await p.evaluate(() => { const b = document.querySelector('#refundbox'); return JSON.stringify({ buttons: [...b.querySelectorAll('button')].map((x) => `${x.textContent.trim().slice(0, 28)}${x.disabled ? '(off)' : ''}`), inputs: [...b.querySelectorAll('input,select')].map((x) => `${x.getAttribute('aria-label') ?? x.type}=${String(x.value).slice(0, 12)}`), status: b.querySelector('[role=status]')?.textContent?.slice(0, 80) }) }).catch(() => '')
    const shown = text ?? `NO_RESULT posmsg=${(await p.locator('#posmsg').textContent().catch(() => '')) ?? ''} dom=${dom} ${((await p.locator('#refundbox').textContent().catch(() => '')) ?? '').slice(150, 520)} || posmsg=${(await p.locator('#posmsg').textContent().catch(() => '')) ?? ''}`
    return { stage: 'result', text: shown.replace(/\s+/g, ' ').slice(0, 600), confirmed: /confirmada por Edge/.test(text ?? '') }
  }
  // The loser of CP4H-2 may hold an interrupted refund intent (by design: one unresolved refund blocks that register until it
  // is resolved). Whether it does depends on the race: if its refund was refused cleanly before the commit, there is nothing
  // to block and the step is SKIPPED with that reason (never faked); edge-pos-lab CP4-C3b covers the blocked case deterministically.
  const rhLoser = hWinner === T1 ? T2 : T1
  const interrupted = await E.db.posCommerceInbox.count({ where: { opType: 'REFUND', state: 'RECONCILE' } })
  if (interrupted) {
    const rhBlocked = await uiCancelH(rhLoser)
    const rhPanelSays = await rhLoser.page.locator('#refundbox').textContent().catch(() => '')
    step('R06-H0. a register holding an interrupted refund is refused a new cancellation EXPLICITLY inside the refund panel (not only in the message bar), and nothing is applied', !rhBlocked.confirmed && /sin resolver/.test(rhPanelSays ?? '') && (await E.db.posSaleCancellation.count({ where: { orderId: rhSale.saleId } })) === 0, `${rhBlocked.stage}: ${(rhPanelSays ?? '').replace(/\s+/g, ' ').slice(-170)}`)
    await rhLoser.page.keyboard.press('Escape').catch(() => {})
  } else console.log('SKIP R06-H0. CP4H-2 left no interrupted refund this run (the losing refund was refused before its commit); covered by edge-pos-lab CP4-C3b')
  // The Edge administrator decides the losing refund of CP4H-2 (it needs a person: no cash was handed out on that register), exactly as in edge-pos-lab CP4-C3b.
  const rhStuck = await E.db.posCommerceInbox.findMany({ where: { opType: 'REFUND', state: 'RECONCILE' } })
  const rhRejected = []; for (const x of rhStuck) rhRejected.push((await adminCall('POST', `/edge/incidents/${x.id}/resolve`, { action: 'REJECT', note: 'La otra caja ya devolvio esas piezas; no se entrego efectivo en esta caja' })).status)
  step('R06-H0b. the Edge administrator rejects the losing interrupted refund(s) of CP4H-2 from the incidents API (no script, no manual database edit)', rhRejected.every((x) => x === 200), `incidents=${rhStuck.length} statuses=${rhRejected}`)
  for (const t of [T1, T2]) { // the administrator-visible way to settle an interrupted intent: ask the Edge for the original result
    await tap(t.page, '#edgeConfirmations').catch(() => {}); await sleep(600)
    const asks = t.page.locator('#edgeWorkspaceBody').getByRole('button', { name: 'Consultar resultado original', exact: true })
    for (let n = 0; n < 6 && await asks.count(); n++) { await asks.first().click().catch(() => {}); await sleep(1500) }
    await t.page.keyboard.press('Escape').catch(() => {})
  }
  const [rhA, rhB] = [T2, T1] // the register that did NOT sell goes first: a cross-register cancellation must complete
  const rhk1 = await uiCancelH(rhA) // the register that SOLD cancels first (diagnosis: the register called first stalled in earlier runs, whichever it was)
  await rhA.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click().catch(() => {})
  const rhk2 = await uiCancelH(rhB)
  await rhB.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click().catch(() => {})
  const rhE = [await E.db.posSaleCancellation.count({ where: { orderId: rhSale.saleId } }), await E.db.posRefund.count({ where: { orderId: rhSale.saleId } }), (await E.db.posReceipt.findMany({ where: { orderId: rhSale.saleId } })).map((r) => r.kind).sort()]
  const rhCentralBefore = await B.db.posSaleCancellation.count({ where: { orderId: rhSale.saleId } })
  step('R06-H1. central DISCONNECTED: register 2 cancels register 1\'s sale from the real UI (confirmed by the Edge, sale folio kept, CANCELLATION receipt and no REFUND receipt, stock +2 once); register 1\'s second cancellation of the same sale is not applied; the central knows nothing yet',
    rhk1.confirmed && !rhk2.confirmed && rhE[0] === 1 && rhE[1] === 1 && rhE[2].includes('CANCELLATION') && !rhE[2].includes('REFUND') && (await localD(BULK)).minus(rhBefore).eq(2) && rhCentralBefore === 0,
    `${rhk1.stage}:${rhk1.text} | ${rhk2.stage}:${rhk2.text} edge=${rhE} stock ${rhBefore}->${await localD(BULK)} central=${rhCentralBefore}`)
  C.faults.offline = false
  const [rs1, rs2, rs3] = [await sync(), await sync(), await sync()]
  await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: terminals.t1, code: 'HA', size: 1000, requestId: await B.uuid() }); await sync() // the R06-H sale and its cancellation spent folios of register 1's window: delegate another range, as the lab does for register 2 below
  const rhC = [await B.db.posSaleCancellation.count({ where: { orderId: rhSale.saleId } }), await B.db.posRefund.count({ where: { orderId: rhSale.saleId } }), (await B.db.posReceipt.findMany({ where: { orderId: rhSale.saleId } })).map((r) => r.kind).sort()]
  step('R06-H2. reconnection (three syncs): the central holds exactly ONE cancellation and ONE internal refund for that sale, a CANCELLATION receipt and never a REFUND receipt; classification is by the cancellation row',
    [rs1, rs2, rs3].every((x) => x?.lastError === null) && rhC[0] === 1 && rhC[1] === 1 && rhC[2].includes('CANCELLATION') && !rhC[2].includes('REFUND'), `${[rs1, rs2, rs3].map((x) => x?.lastError)} central=${rhC}`)
  // F04-E: customer display update measured on the release-lab binary (cart change -> Rust push -> render, observed over CDP).
  const dc = (await cart(T1, 'create')).v, first = await cart(T1, 'add', { cartId: dc.cartId, code: BULK.sku, qty: 1 }), lineId = first.v?.lines?.[0]?.lineId
  const dLat = []
  for (let i = 0; i < 20; i++) {
    const q = i % 2 ? 1 : 2
    const t0 = performance.now(); await cart(T1, 'setQty', { cartId: dc.cartId, lineId, qty: q })
    if (await until(async () => { const v = await T1.customer(); return v.phase === 'CART' && v.text.includes(`${q} x`) }, 3000, 5)) dLat.push(Math.round(performance.now() - t0))
  }
  await cart(T1, 'cancel', { cartId: dc.cartId })
  metrics.customerDisplayUpdateReleaseMs = { n: dLat.length, p50: pctl(dLat, 0.5), p95: pctl(dLat, 0.95), note: 'release-lab, setQty invoke + Rust push + render, observed over CDP' }
  step('HX3. customer display update on the release-lab binary: 20/20 cart changes reached the customer screen, p95 under 300 ms', dLat.length === 20 && pctl(dLat, 0.95) < 300 && !!await T1.waitPhase('WELCOME'), JSON.stringify(metrics.customerDisplayUpdateReleaseMs))

  // ---- F03-D: supervised contingency under a HYBRID Edge, consolidated at the central afterwards ----
  const sellLocal = async (t, lines) => {
    const p = await prep(t, lines); if (!p.ok || p.v?.ok === false) return { prepared: p }
    const attemptId = randomUUID()
    await till(t, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
    return { charge: await till(t, 'charge', { attemptId, payments: [{ method: 'CASH', tendered: '9000.00' }] }) }
  }
  const grant = await adminCall('POST', `/edge/terminals/${terminals.t1}/contingency`, { hours: 24, quotas: [{ productId: BULK.id, quantity: 4, requestId: randomUUID() }] })
  const prepared = await T1.inv('edge_contingency_prepare')
  step('HC1. the hybrid Edge reserves 4 delegated units for register 1 (inventory.reserve is delegated by the central) and the register installs its quota and an exclusive contingency lease',
    grant.status === 201 && prepared.ok && prepared.v?.grant?.valid === true, `grant=${grant.status} ${JSON.stringify(grant.body).slice(0, 160)} prep=${why(prepared)}`)
  await edge.stop()
  const hAct = await T1.inv('edge_contingency_activate', { args: { approver: { userId: B.users.supervisor, pin: PIN.supervisor } } })
  const hc = [await sellLocal(T1, [[BULK.sku, 1]]), await sellLocal(T1, [[BULK.sku, 1]])]
  step('HC2. Edge down: register 1 enters CONTINGENCY_ACTIVE with the supervisor PIN and sells 2 units CONFIRMED_LOCAL from its contingency folios',
    hAct.v?.state === 'CONTINGENCY_ACTIVE' && hc.every((r) => r.charge?.v?.state === 'CONFIRMED_LOCAL'), `act=${hAct.v?.state ?? why(hAct)} ${hc.map((r) => r.charge?.v?.state ?? why(r.charge ?? r.prepared)).join(',')}`)
  const hcSale = (await posDoc(T1, 'sale', { saleId: hc[0].charge?.v?.saleId })).v
  step('HT2. F05-B in contingency under the hybrid Edge (Edge down): the CONFIRMED_LOCAL sale is issued with the design the register holds (central V1)', hcSale?.receipt?.presentation?.template?.version === 1, JSON.stringify(hcSale?.receipt?.presentation?.template ?? null).slice(0, 120))
  // ---- F04-B: Device Hub printer + drawer on register 1 through a supervised contingency (real binary, controlled receiver) ----
  const rc = { conns: [] }
  const rcSrv = net.createServer((so) => { const c = { chunks: [] }; rc.conns.push(c); so.on('data', (d) => c.chunks.push(d)); const fin = () => { c.buf ??= Buffer.concat(c.chunks) }; so.on('end', fin); so.on('close', fin); so.on('error', () => {}) }).listen(9105, '127.0.0.1')
  const pulses = () => rc.conns.filter((c) => c.buf && c.buf.length <= 12 && c.buf[0] === 0x1b && c.buf[1] === 0x70).length
  const docsWith = (folio) => rc.conns.filter((c) => c.buf && c.buf.length > 12 && c.buf.toString('latin1').includes(folio)).length
  const D1 = (a, x) => T1.inv('pos_doc', { action: a, args: x ?? {} }), P1 = (a, x) => T1.inv('pos_print', { action: a, args: x ?? {} })
  const as = async (user, pin) => { await T1.inv('identity_login', { userId: user, pin }); await T1.page.evaluate(() => window.runly.refresh()); await sleep(400) }
  await as(B.users.supervisor, PIN.supervisor)
  const lan = (await P1('deviceSave', { kind: 'PRINTER', name: 'Caja LAN', transport: 'TCP', host: '127.0.0.1', port: 9105, profile: 'generic-80' })).v?.device
  const roleOk = lan && (await D1('roleSet', { purpose: 'SALE', deviceId: lan.deviceId })).v?.ok !== false
  const cur = (await D1('printer')).v?.printer
  // Lab hygiene: the terminal's own printer is the controlled sink (RUNLY_LR_RAW_SINK_DIR), never a Windows printer.
  const auto = cur ? await D1('printerSet', { printer: LAB_SINK_PRINTER, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'AUTO', version: cur.version }) : { ok: false, e: 'NO_PRINTER_CONFIG' }
  // The drawer through the Device Hub screen (same clicks as the F04-B lab).
  await tap(T1.page, '#tillPrinter'); await T1.page.waitForSelector('#devicesHub button[role="tab"]', { timeout: 10000 }); await sleep(400)
  await T1.page.click('#devicesHub button[role="tab"]:has-text("Cajon de dinero")'); await sleep(500)
  if (lan) await T1.page.selectOption('#devicesHub select[aria-label="Impresora asociada"]', lan.deviceId)
  await T1.page.click('#devicesHub button:has-text("Configurar cajon")')
  const drawer = await until(async () => ((await D1('deviceRegistry')).v?.devices ?? []).find((d) => d.kind === 'DRAWER'), 8000)
  const contState = (await T1.inv('edge_contingency_status')).v?.state ?? (await T1.inv('identity_status')).v?.contingency?.state
  step('HP1. register 1 (Edge down, contingency active) gets a LAN printer for sales, AUTO printing and a cash drawer wired to it through the Device Hub (screen for the drawer, Hub commands for the printer); a supervisor configures it',
    !!lan && roleOk && auto.v?.ok !== false && !!auto.v && drawer?.parentDeviceId === lan?.deviceId && drawer?.openOn?.includes('SALE'), `lan=${lan?.deviceId?.slice(0, 8)} role=${roleOk} auto=${why(auto)} drawer=${JSON.stringify(drawer ?? null).slice(0, 120)} cont=${contState}`)
  await T1.page.locator('#tillform button:has-text("Cerrar")').first().click() // F04-C: an open Device Hub blocks reads into the sale
  for (const t of [T1, T2]) { await t.page.keyboard.press('Escape'); await t.page.evaluate(() => { const b = document.getElementById('refundbox'); if (b) { b.hidden = true; b.textContent = '' } }) } // CP4H: close the refund panels left open by the refund block
  await as(B.users.cashier, PIN.cashier)
  const salesN = async () => (await till(T1, 'sales', { limit: 200 })).v?.sales ?? []
  const hpBefore = (await salesN()).length
  await T1.page.evaluate(() => window.runlyPos.clear()); await T1.page.focus('#scan'); await T1.page.fill('#scan', ''); await T1.page.keyboard.type(BULK.sku, { delay: 0 }); await T1.page.keyboard.press('Enter'); await sleep(200)
  await T1.page.keyboard.press('F8'); await T1.page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await T1.page.click('#chargebox button:has-text("Exacto")'); await T1.page.focus('#chargebox input.cash'); await T1.page.keyboard.press('Enter'); await T1.page.keyboard.press('Enter')
  const hpSale = await until(async () => { const l = await salesN(); return l.length > hpBefore && l[0] }, 15000, 100)
  await until(async () => pulses() >= 1 && docsWith(hpSale?.folio ?? '-') >= 1, 10000, 100); await sleep(1500)
  const hpJobs = hpSale ? (await D1('jobs', { docId: hpSale.saleId, limit: 20 })).v?.jobs ?? [] : []
  const hpActs = ((await D1('actionsList', { limit: 20 })).v?.actions ?? []).filter((a) => a.triggerKind === 'SALE')
  const hpAll = await salesN()
  const hx4 = await T1.waitPhase('CONFIRMED')
  step('HP2. a cash sale through the screen under contingency (double Enter): exactly one sale CONFIRMED_LOCAL; exactly ONE drawer pulse at the moment of the sale; the receipt (its folio) reached the LAN receiver once, job SUBMITTED (sent, not "printed")',
    !!hpSale && hpAll.length === hpBefore + 1 && pulses() === 1 && hpActs.length === 1 && hpActs[0].state === 'DELIVERED' && docsWith(hpSale.folio) === 1 && hpJobs.length === 1 && hpJobs[0].state === 'SUBMITTED',
    `sale=${hpSale?.folio} state=${hpSale?.state ?? '-'} n=${hpAll.length - hpBefore} pulses=${pulses()} acts=${hpActs.map((a) => a.state)} docs=${docsWith(hpSale?.folio ?? '-')} jobs=${hpJobs.map((j) => j.state)}`)
  step('HX4. contingency sale (Edge down, CONFIRMED_LOCAL through the screen) on the customer display: success with the total and change of that sale, one customer window',
    !!hx4 && !!hpSale && hx4.text.includes(hpSale.total ?? '-') && (await T1.customers()) === 1, `${JSON.stringify(hx4 || await T1.customer()).slice(0, 200)} total=${hpSale?.total}`)
  // R08: a mandatory print policy beats the terminal's MANUAL mode and asks for 2 copies; the controlled sink (never a Windows printer) receives them.
  await as(B.users.supervisor, PIN.supervisor)
  const r8cur = (await D1('printer')).v?.printer
  const r8man = await D1('printerSet', { printer: LAB_SINK_PRINTER, adapter: 'ESCPOS_RAW', profile: 'generic-80', mode: 'MANUAL', version: r8cur.version })
  const r8pol0 = (await D1('printPolicy')).v?.policy ?? (await D1('printPolicy')).v
  const r8set = await D1('printPolicySet', { version: r8pol0?.version ?? 0, mandatory: { SALE: true, CANCELLATION: true, REFUND: true }, copies: 2, primaryPrinter: LAB_SINK_PRINTER })
  await as(B.users.cashier, PIN.cashier)
  const r8n = (await salesN()).length
  await T1.page.evaluate(() => window.runlyPos.clear()); await T1.page.focus('#scan'); await T1.page.fill('#scan', ''); await T1.page.keyboard.type(BULK.sku, { delay: 0 }); await T1.page.keyboard.press('Enter'); await sleep(200)
  await T1.page.keyboard.press('F8'); await T1.page.waitForSelector('#chargebox:not([hidden]) input.cash', { timeout: 8000 })
  await T1.page.click('#chargebox button:has-text("Exacto")'); await T1.page.focus('#chargebox input.cash'); await T1.page.keyboard.press('Enter'); await T1.page.keyboard.press('Enter')
  const r8sale = await until(async () => { const l = await salesN(); return l.length > r8n && l[0] }, 15000, 100)
  const r8jobs = await until(async () => { const j = r8sale ? (await D1('jobs', { docId: r8sale.saleId, limit: 20 })).v?.jobs ?? [] : []; return j.length && j[0].state === 'SUBMITTED' ? j : null }, 15000, 200) ?? []
  await sleep(800)
  const r8docs = docsWith(r8sale?.folio ?? '-') // the sale role points at the LAN receiver (HP1), one connection per copy
  const r8reprint = r8sale ? await D1('enqueue', { kind: 'SALE', docId: r8sale.saleId, origin: 'REPRINT' }) : null
  step('R08-1. a MANDATORY sale policy with 2 copies beats the register\'s MANUAL mode: the real sale sends exactly ONE automatic job with two per-copy results (sent to the spooler, never "physically printed") and the controlled LAN receiver gets the receipt twice; a supervisor-set local policy persists',
    r8man.v?.ok !== false && r8set.v?.ok === true && !!r8sale && r8jobs.length === 1 && r8jobs[0].origin === 'AUTO' && r8jobs[0].copies === 2 && (r8jobs[0].copyResults ?? []).length === 2 && r8jobs[0].copyResults.every((c) => c.state === 'SUBMITTED')
      && r8docs === 2,
    `set=${why(r8set)} sale=${r8sale?.folio} jobs=${JSON.stringify(r8jobs.map((j) => [j.origin, j.state, j.copies, (j.copyResults ?? []).map((c) => c.state)]))} receiverDocs=${r8docs}`)
  step('R08-2. the cashier (no reprint capability in this grant) cannot enqueue a REPRINT of that sale: initial print and policy copies never needed it, a manual copy does',
    !!r8reprint && (r8reprint.v?.ok === false || r8reprint.e !== undefined), `reprint=${why(r8reprint)}`)

  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  token = await adminLogin(URL_, ca, ...EDGE_ADMIN)
  const hRet = await until(async () => { const r = await T1.inv('edge_contingency_return'); return r.v?.state === 'EDGE_RESTORED' ? r : null }, 90000, 3000)
  const final = await sync()
  let eo = await E.db.posOrder.count({ where: { companyId: A } }); const co = await B.db.posOrder.count({ where: { companyId: A } })
  const held2 = await B.db.edgeStockDelegation.findFirst({ where: { productId: BULK.id } })
  const total = sold + 1 + 2 + 1 + 1 // + the HP2 sale + the R08 sale
  step('HC3. Edge back: the register returns (EDGE_RESTORED), the Edge consolidates both contingency sales, and the central applies them once: orders equal, delegation consumed 17 + 1 + 2 + 1 (HP2) + 2 (R06-H, cancelled and returned), central stock 50 -> 29',
    !!hRet && final?.lastError === null && final.pendingEvents === 0 && eo === co && Number(held2.consumed) === total + 2 /* R06-H sale: 2 units consumed, then returned by its cancellation */ && (await central(BULK)) === 50 - total,
    `ret=${hRet?.v?.state} err=${final?.lastError} pending=${final?.pendingEvents} orders=${eo}/${co} consumed=${held2?.consumed} central=${await central(BULK)}`)

  // F04-B: recovery and consolidation never repeat the physical effects of the contingency sale.
  await T1.page.evaluate(() => window.runly.refresh()); await P1('actionsFlush'); await sleep(2500); await P1('actionsFlush'); await sleep(1000)
  const hpJobs2 = hpSale ? (await D1('jobs', { docId: hpSale.saleId, limit: 20 })).v?.jobs ?? [] : []
  const hpActs2 = ((await D1('actionsList', { limit: 20 })).v?.actions ?? []).filter((a) => a.triggerKind === 'SALE')
  const hpOrder = hpSale ? await B.db.posOrder.count({ where: { companyId: A, id: hpSale.saleId } }).catch(() => -1) : -1
  step('HP3. after the Edge returns and consolidates the contingency sale (central applied it once): still ONE pulse and ONE receipt on the receiver, one job and one drawer action for that sale; nothing reopened or reprinted automatically',
    !!hRet && pulses() === 2 /* HP2 + the R08 sale */ && docsWith(hpSale?.folio ?? '-') === 1 && hpJobs2.length === 1 && hpActs2.length === 2 /* HP2 + the R08 sale, one action each */ && hpOrder === 1,
    `pulses=${pulses()} docs=${docsWith(hpSale?.folio ?? '-')} jobs=${hpJobs2.map((j) => j.state)} acts=${hpActs2.map((a) => a.state)} centralOrder=${hpOrder}`)
  rcSrv.close()

  // ---- CP3-C: supervised FRACTIONAL contingency under the HYBRID Edge (kg delegated by the central; quotas 3.000 + 2.000 reserved from the Edge ledger) ----
  const kBase = { deleg: await B.db.edgeStockDelegation.findFirst({ where: { productId: KILO.id } }), total: await centralD(KILO), orders: await B.db.posOrder.count({ where: { lines: { some: { productId: KILO.id } } } }), mv: await B.db.catalogStockMovement.count({ where: { productId: KILO.id, sourceType: 'POS_SALE' } }) }
  const fcOut = await fractionalContingency({ mode: 'hybrid', step, why, T1, T2, cart, till, sup: { approver: { userId: B.users.supervisor, pin: PIN.supervisor } }, KILO, uuid: randomUUID, D: Decimal, edgeDb: E.db, outletId: B.outletA, companyId: A, terminals, until,
    grant: (tid, quotas) => adminCall('POST', `/edge/terminals/${tid}/contingency`, { hours: 24, quotas }),
    stopEdge: async () => { await edge.stop() },
    startEdge: async () => { edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } }); token = await adminLogin(URL_, ca, ...EDGE_ADMIN) },
    restart: 'B', relaunch: async (t) => { await t.kill(); await t.launch(); await t.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }) },
    consolidate: async () => { await sync() }, sell, resync: async (t) => { await t.sync(URL_) },
    display: async () => T1.customer(),
    docs: async (x) => fractionalDocs({ mode: 'hybrid', step, doc: async (a, y) => { const r = await posDoc(T1, a, y); return { ok: r.ok, v: r.v } }, ...x }),
    central: async () => {
      const d = await B.db.edgeStockDelegation.findFirst({ where: { productId: KILO.id } })
      const orders = await B.db.posOrder.count({ where: { lines: { some: { productId: KILO.id } } } }), mv = await B.db.catalogStockMovement.count({ where: { productId: KILO.id, sourceType: 'POS_SALE' } })
      const total = await centralD(KILO), consumedDelta = new Decimal(d.consumed).minus(kBase.deleg.consumed)
      return { expectedConsumed: new Decimal(kBase.deleg.consumed).plus(5).toFixed(3), expectedTotal: kBase.total.minus(5).toFixed(3),
        ok: consumedDelta.eq('5') && total.eq(kBase.total.minus(5)) && orders - kBase.orders === 3 && mv - kBase.mv === 3 && new Decimal(d.assigned).eq(kBase.deleg.assigned) && new Decimal(d.released).eq(kBase.deleg.released),
        detail: `consumed +${consumedDelta} total=${total} orders +${orders - kBase.orders} mv +${mv - kBase.mv}` }
    } })

  eo += 4 // the four sales (three contingency + one unknown-result) of the fractional scenario now exist at the Edge

  // ---- F03-D: hybrid disaster recovery: backup, loss, restore on a replacement server, central approval ----
  const ePort = new URL(E.databaseUrl).port
  const container = execFileSync('docker', ['ps', '--filter', `label=runly.session=${RUN}`, '--format', '{{.ID}} {{.Ports}}'], { encoding: 'utf8' }).trim().split('\n').find((l) => l.includes(`:${ePort}->`)).split(' ')[0]
  const psql = (dbName, sql) => execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql], { encoding: 'utf8' }).trim()
  process.env.EDGE_PG_DUMP = JSON.stringify(['docker', 'exec', '-i', container, 'pg_dump', '-U', 'postgres', '-Fc', '--no-owner', '--no-privileges', '-d', '{db}'])
  process.env.EDGE_PG_RESTORE = JSON.stringify(['docker', 'exec', '-i', container, 'pg_restore', '-U', 'postgres', '--no-owner', '--no-privileges', '--exit-on-error', '-d', '{db}'])
  const cli = (args, input) => { try { return runEdgeCli(args, input) } catch (e) { const l = String(e.stderr ?? e.stdout ?? e.message).trim().split('\n').pop(); try { return JSON.parse(l) } catch { return { ok: false, code: 'CLI', error: l } } } }
  const recPriv = join(ROOT, 'recovery-offline', 'recovery.json'), recPub = join(ROOT, 'recovery.pub.json'); mkdirSync(join(ROOT, 'recovery-offline'))
  cli(['recovery-keygen', '--out', recPriv, '--public', recPub])
  // CP3-D: a measured contingency quota (0.600 kg, register 2) granted and installed BEFORE the backup (the backup knows it)
  const rk0 = { deleg: await B.db.edgeStockDelegation.findFirst({ where: { productId: KILO.id } }), total: await centralD(KILO), orders: await B.db.posOrder.count({ where: { lines: { some: { productId: KILO.id } } } }), mv: await B.db.catalogStockMovement.count({ where: { productId: KILO.id, sourceType: 'POS_SALE' } }) }
  // register 2's Edge folio window (1000) is spent by the earlier scenarios (SERIES_EXHAUSTED is the product's answer): the central administrator delegates another range, then the Edge pulls it
  const more = await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: terminals.t2, code: 'HB', size: 1000, requestId: await B.uuid() }); await sync()
  const gq = await adminCall('POST', `/edge/terminals/${terminals.t2}/contingency`, { hours: 24, quotas: [{ productId: KILO.id, quantity: '0.600', requestId: randomUUID() }] })
  const pq = await T2.inv('edge_contingency_prepare')
  const bk = cli(['backup', '--data', dataDir, '--database', E.databaseUrl, '--out', join(ROOT, 'backups'), '--recipient', recPub])
  await T1.sync(URL_)
  const postSale = await sell(T1, [[BULK.sku, 2]])
  await sync()
  const hx5 = await T1.waitPhase('CONFIRMED')
  step('HX5. display recovery after the Edge returned from contingency: the same single window follows the first Edge sale (CONFIRMED_EDGE with its change)',
    postSale.commit?.state === 'CONFIRMED_EDGE' && !!hx5 && hx5.text.includes(postSale.commit?.sale?.change ?? '-') && (await T1.customers()) === 1, JSON.stringify(hx5 || await T1.customer()).slice(0, 200))
  const kSaleA = await sell(T1, [[KILO.sku, '0.350']]); await sync() // AFTER the backup: a fractional Edge sale that reaches the central before the loss
  const centralOrdersAtLoss = await B.db.posOrder.count({ where: { companyId: A } }), consumedAtLoss = Number((await B.db.edgeStockDelegation.findFirst({ where: { productId: BULK.id } })).consumed)
  step('HD1. encrypted backup of the hybrid Edge; a sale made after it reaches the central before the server is lost',
    bk.ok && postSale.commit?.state === 'CONFIRMED_EDGE' && consumedAtLoss === total + 4, /* +2 post-backup sale, +2 R06-H sale (cancelled: central stock unaffected) */ `backup=${bk.ok ? bk.bytes : why(bk)} sale=${postSale.commit?.state} ${why(postSale.commitRaw ?? postSale.charge ?? postSale.prepared ?? {})} consumed=${consumedAtLoss}`)
  await edge.stop()
  // CP3-D: with the Edge lost, register 2 sells 0.400 kg in supervised contingency against the quota the backup knows
  let lastAct = null, lastSt = null
  const actQ = await until(async () => { lastSt = await T2.inv('edge_contingency_status'); const r = lastAct = await T2.inv('edge_contingency_activate', { args: { approver: { userId: B.users.supervisor, pin: PIN.supervisor }, declaredCash: '100.00' } }); return r.v?.state === 'CONTINGENCY_ACTIVE' ? r : null }, 60000, 2500) ?? { v: { state: 'NOT_ACTIVATED' } }
  if (actQ.v?.state === 'NOT_ACTIVATED') console.log('INFO HD3b activation', `grant=${gq.status}/${JSON.stringify(gq.body).slice(0, 200)} prepare=${JSON.stringify(pq.v ?? pq).slice(0, 500)} status=${JSON.stringify(lastSt?.v ?? lastSt).slice(0, 300)} act=${why(lastAct)}`)
  const kLocal = await (async () => {
    const c = (await cart(T2, 'create')).v; await cart(T2, 'add', { cartId: c.cartId, code: KILO.sku, qty: '0.300' })
    const g = (await cart(T2, 'get', { cartId: c.cartId })).v, p = await cart(T2, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })
    const attemptId = randomUUID()
    await till(T2, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
    const ch = await till(T2, 'charge', { attemptId, payments: [{ method: 'CASH', tendered: '9000.00' }] })
    return { state: ch.v?.state, saleId: ch.v?.saleId, folio: ch.v?.folio }
  })()
  psql('f01e', 'CREATE DATABASE edge_new')
  const newDir = join(ROOT, 'edge-data-new'), newUrl = E.databaseUrl.replace(/\/[^/]+$/, '/edge_new')
  const tR = performance.now()
  const restored = cli(['restore', '--data', newDir, '--database', newUrl, '--backup', bk.file, '--recovery', recPriv, '--custody', custody])
  edge = await startEdgeProcess({ dataDir: newDir, databaseUrl: newUrl, port, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  metrics.hybridRto = { restoreMs: Math.round(performance.now() - tR) }
  token = await adminLogin(URL_, ca, ...EDGE_ADMIN)
  const before = await sync()
  const rep = await C.call('POST', `/edge-central/admin/edges/${inst}/replace`, { ...restored.replacement, reason: 'Servidor reemplazado tras falla' })
  const replay = await C.call('POST', `/edge-central/admin/edges/${inst}/replace`, { ...restored.replacement, reason: 'Repetido' })
  const synced = await sync()
  step('HD2. restore on a replacement server (new directory, empty database): RECOVERY_REQUIRED, key rotated; the central refuses its sync until an administrator approves the replacement with the root-signed identity (generation + 1, older delegations retired); a repeated approval is refused',
    restored.ok && restored.state === 'RECOVERY_REQUIRED' && !!restored.replacement && !!before?.lastError && rep.status === 200 && replay.status !== 200 && synced?.lastError === null && synced.linkState === 'ACTIVE',
    `restore=${restored.state ?? why(restored)} before=${before?.lastError} replace=${rep.status} ${rep.body?.code ?? ''} replay=${replay.status}/${replay.body?.code} after=${synced?.linkState}/${synced?.lastError}`)

  const rdb = new (E.db.constructor)({ adapter: new (await import('@prisma/adapter-pg')).PrismaPg({ connectionString: newUrl }) })
  const ren1 = await T1.inv('identity_renew', { apiUrl: URL_, identifier: EDGE_ADMIN[0], password: EDGE_ADMIN[1] }); await T2.inv('identity_renew', { apiUrl: URL_, identifier: EDGE_ADMIN[0], password: EDGE_ADMIN[1] })
  const redelivered = await until(async () => { await T1.sync(URL_); await T2.sync(URL_); return (await rdb.posOrder.count({ where: { companyId: A } })) >= eo + 3 }, 120000, 3000)
  await adminCall('POST', '/edge/admin/recovery/complete')
  const final2 = await sync()
  const centralOrders2 = await B.db.posOrder.count({ where: { companyId: A } }), consumed2 = Number((await B.db.edgeStockDelegation.findFirst({ where: { productId: BULK.id } })).consumed)
  step('HD3. registers renew (trust moves to the new key) and re-deliver the post-backup sale; the restored Edge re-sends it to the central, which applies nothing twice (same orders, same consumption); recovery closed',
    !!redelivered && final2?.pendingEvents === 0 && centralOrders2 === centralOrdersAtLoss + 1 && consumed2 === consumedAtLoss,
    `renew=${why(ren1)} push=${why(await T1.sync(URL_))} edgeOrders=${await rdb.posOrder.count({ where: { companyId: A } })}/${eo + 1} central=${centralOrders2}/${centralOrdersAtLoss} consumed=${consumed2}/${consumedAtLoss} pending=${final2?.pendingEvents} err=${final2?.lastError}`)

  // CP3-D: the register that sold in contingency returns; central oracle for the two fractional sales made after the backup
  const retQ = await until(async () => { const r = await T2.inv('edge_contingency_return'); return r.v?.state === 'EDGE_RESTORED' ? r : null }, 120000, 3000)
  const csnap = async () => { const d = await B.db.edgeStockDelegation.findFirst({ where: { productId: KILO.id } }); return { consumed: new Decimal(d.consumed).minus(rk0.deleg.consumed).toFixed(3), total: (await centralD(KILO)).toFixed(3), orders: (await B.db.posOrder.count({ where: { lines: { some: { productId: KILO.id } } } })) - rk0.orders, mv: (await B.db.catalogStockMovement.count({ where: { productId: KILO.id, sourceType: 'POS_SALE' } })) - rk0.mv } }
  const kc1 = await until(async () => { await T2.sync(URL_); await sync(); const c = await csnap(); return c.orders === 2 ? c : null }, 120000, 3000)
  for (let i = 0; i < 3; i++) { await T1.sync(URL_); await T2.sync(URL_); await sync() }
  const kc2 = await csnap()
  step('HD3b [CP3-D fractional]. hybrid Edge restored from a backup older than a fractional Edge sale (0.350 kg, register 1, already at the central) and a supervised contingency sale (0.300 kg, register 2, quota granted before the backup): the central ends with exactly 2 orders, 2 outflows, delegation consumed +0.650 kg and central stock -0.650 kg versus the oracle; repeated syncs change nothing',
    kSaleA.commit?.state === 'CONFIRMED_EDGE' && kLocal.state === 'CONFIRMED_LOCAL' && actQ.v?.state === 'CONTINGENCY_ACTIVE' && gq.status === 201 && pq.ok && !!retQ && !!kc1 && kc2.orders === 2 && kc2.mv === 2 && kc2.consumed === '0.650' && kc2.total === rk0.total.minus('0.650').toFixed(3) && JSON.stringify(kc1) === JSON.stringify(kc2),
    `sale=${kSaleA.commit?.state} local=${kLocal.state}/${kLocal.folio} act=${actQ.v?.state ?? why(actQ)} ret=${retQ?.v?.state ?? 'none'} kc1=${JSON.stringify(kc1)} kc2=${JSON.stringify(kc2)} oracleTotal=${rk0.total.minus('0.650').toFixed(3)}`)

  const oldEdge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
  const oldToken = await adminLogin(oldEdge.url, ca, ...EDGE_ADMIN)
  const oldSync = (await edgeCall(`${oldEdge.url}/edge/sync/run`, { method: 'POST', ca, headers: { authorization: `Bearer ${oldToken}`, 'x-runly-company-id': A } })).body?.data
  await oldEdge.stop()
  const fresh = await sell(T1, [[BULK.sku, 1]]); const end = await sync()
  step('HD4. the OLD server comes back: the central refuses it (replaced key, retired generation); the replacement keeps selling and consolidating',
    !!oldSync?.lastError && fresh.commit?.state === 'CONFIRMED_EDGE' && end?.lastError === null && Number((await B.db.edgeStockDelegation.findFirst({ where: { productId: BULK.id } })).consumed) === consumedAtLoss + 1,
    `old=${oldSync?.linkState}/${oldSync?.lastError} sale=${fresh.commit?.state} ${why(fresh.commitRaw ?? fresh.charge ?? {})} end=${end?.lastError}`)
  await rdb.$disconnect()
  // F04-E: the person closes the POS window (WM_CLOSE to this lab's own process, like the title bar X): the customer window
  // goes with it and the process ends; nothing is left on the customer monitor.
  const winsBefore = windowsOf(T1.app.pid)
  await T1.browser?.close().catch(() => {})
  closeMainWindow(T1.app.pid)
  const gone = await until(async () => exited(T1.app.pid), 20000, 300)
  step('HX6. the operator closes the POS window: the customer display is destroyed with it and the process exits (no orphan window)',
    winsBefore.some((w) => w.title === 'Pantalla del cliente') && winsBefore.some((w) => /Runly POS/.test(w.title)) && !!gone && windowsOf(T1.app.pid).length === 0, `before=${JSON.stringify(winsBefore.map((w) => w.title))} exited=${!!gone}`)

  console.log(`METRICS ${JSON.stringify(metrics)}`)
  writeFileSync(join(EVIDENCE, 'result.json'), JSON.stringify({ sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), binarySha256: createHash('sha256').update(readFileSync(RELEASE_LAB_EXE)).digest('hex'), metrics, checks }, null, 2))
} catch (err) {
  step('lab aborted', false, err?.stack ?? err)
} finally {
  if (existsSync(EVIDENCE)) writeFileSync(join(EVIDENCE, 'checks.json'), JSON.stringify(checks, null, 2))
  await T1.kill().catch(() => {}); await T2.kill().catch(() => {})
  await edge?.stop?.().catch(() => {})
  C?.close()
  await E?.stop().catch((err) => { failed = true; console.error(`Own Edge database cleanup failed: ${err.message}`) })
  await B?.stop().catch((err) => { failed = true; console.error(`Own backend cleanup failed: ${err.message}`) })
  await sleep(800)
  if (existsSync(join(ROOT, '.runly-lab-owner')) && !process.env.LAB_KEEP) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (!labAppDirExisted && existsSync(LAB_APP_DIR) && readdirSync(LAB_APP_DIR).length === 0) rmSync(LAB_APP_DIR, { recursive: true })
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
