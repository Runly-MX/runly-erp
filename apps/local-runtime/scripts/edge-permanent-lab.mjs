// F03-D checkpoint 1: a PERMANENT Edge from scratch, with no cloud at all. An empty PostgreSQL (current schema), the Edge
// command line bootstraps company, outlet, initial administrator, roles, settings and payment method; the Edge's local
// administration creates operators and supervisors, terminals, products with price and tax, stock by ledger adjustment
// and folio series; two REAL Runly POS release-lab binaries are provisioned through the real wizard, renew without any
// central instance, sell, and survive an Edge restart. Then the custody-authorized recoveries: an administrator password
// reset (no universal credential) and the retirement of the Edge's operational key, which the registers apply at their
// next renewal. Outbound access is denied by an owned proxy (registers and Edge); the machine's network is not touched.
// Loopback only; synthetic keys and data. Not a physical LAN.
//
// Run (after node scripts/build-pos.mjs lab):  node apps/local-runtime/scripts/edge-permanent-lab.mjs     LAB_KEEP=1 keeps the run dir
import { claimLabRoot } from './lab-owner.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, freeLabPort } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from '../../api/scripts/verify-edge-service.mjs'
import { edgeCall, adminLogin } from '../../api/scripts/edge-device-client.mjs'
import { fractionalContingency, fractionalDocs } from './lib/cp3c-fractional.mjs'
import { edgeFaultProxy } from '../../api/scripts/edge-fault-proxy.mjs'

const RUN = `f03d-permanent-${process.pid}-${randomUUID().slice(0, 8)}`
const ROOT = join(tmpdir(), `runly-${RUN}`)
const EVIDENCE = resolve('.artifacts', RUN)
const checks = []
const PIN = { cashier: '735204', supervisor: '482913' }
const ADMIN = ['dueno@sucursal.test', 'contrasena-larga-de-lab'], NEW_PASSWORD = 'otra-contrasena-de-lab'
let failed = false, transport
const step = (name, ok, detail = '') => { checks.push({ name, ok, detail: String(detail) }); if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 320)}` : ''}`) }
class CompatDone extends Error {}
const info = (name, detail) => console.log(`INFO ${name} - ${String(detail).slice(0, 600)}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const why = (r) => r?.e ?? JSON.stringify(r?.v ?? r).slice(0, 240)
const projection = () => readFileSync(resolve('prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]
const cli = (args, input) => { try { return runEdgeCli(args, input) } catch (e) { const last = String(e.stderr ?? e.stdout ?? e.message).trim().split('\n').pop(); try { return JSON.parse(last) } catch { return { ok: false, code: 'CLI', error: last } } } }

if (!existsSync(RELEASE_LAB_EXE)) throw new Error(`Build first: node scripts/build-pos.mjs lab (${RELEASE_LAB_EXE})`)

/** One Runly POS release-lab process driven over CDP (same driver as edge-pos-lab.mjs). */
function pos(name, cdp, extraEnv = {}) {
  const t = { name, cdp, data: join(ROOT, name), app: null, browser: null, page: null }
  t.launch = async () => {
    t.app = spawn(process.env.LAB_POS_EXE ?? RELEASE_LAB_EXE, [], { env: { ...process.env, ...transport.env, ...extraEnv, RUNLY_LR_DATA_DIR: t.data, RUNLY_LR_LAB_CA_PEM: '', RUNLY_LR_PRINT_OUTPUT_DIR: EVIDENCE, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, `wv2-${name}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [`--remote-debugging-port=${cdp}`, ...(transport.browserArgs ?? [])].join(' ') }, stdio: 'ignore' })
    await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
    t.browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000, 300)
    t.page = await until(async () => t.browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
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
  return t
}

let E, edge
// F03-E: the two registers run with WRONG clocks the whole time (4 minutes behind / ahead of the Edge, inside the
// 5-minute request-proof window); recovery after a restore must not depend on them.
const SKEW = { t1: -240_000, t2: 240_000 }
const T1 = pos('t1', await freeLabPort(), { RUNLY_LR_CLOCK_OFFSET_MS: String(SKEW.t1) }), T2 = pos('t2', await freeLabPort(), { RUNLY_LR_CLOCK_OFFSET_MS: String(SKEW.t2) })
const LAB_APP_DIR = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab')
const labAppDirExisted = existsSync(LAB_APP_DIR)
const metrics = {}
try {
  mkdirSync(ROOT, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true }); claimLabRoot(EVIDENCE, { owner: RUN, purpose: 'lab evidence (kept, never auto-removed)', ttlMs: 30 * 24 * 3600000 })
  process.env.RUNLY_LAB_SESSION = RUN
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/edge-permanent-lab.mjs', run: RUN, pid: process.pid, project: 'runly', purpose: 'F03-D permanent Edge from scratch', createdAt: new Date().toISOString(), expires: new Date(Date.now() + 3600000).toISOString() }))
  E = await startRealBackend({ empty: true }); E.sql(projection())
  const db = E.db

  // ---- P1. bootstrap from an empty database, no cloud ----
  const dataDir = join(ROOT, 'edge-data'), custody = join(ROOT, 'edge-custody', 'root.json')
  const boot = ['bootstrap', '--data', dataDir, '--custody', custody, '--database', E.databaseUrl, '--company-name', 'Abarrotes La Esquina', '--outlet-name', 'Sucursal Esquina', '--admin-name', 'Dueno', '--admin-email', ADMIN[0], '--identifier', ADMIN[0], '--tax', '16']
  const t0 = performance.now()
  const b = cli(boot, `${ADMIN[1]}\n`)
  metrics.bootstrapMs = Math.round(performance.now() - t0)
  const again = cli(['bootstrap', '--data', join(ROOT, 'edge-data-2'), '--custody', join(ROOT, 'edge-custody-2', 'root.json'), ...boot.slice(5)], `${ADMIN[1]}\n`)
  const weak = cli(['bootstrap', '--data', join(ROOT, 'edge-data-3'), '--custody', join(ROOT, 'edge-custody-3', 'root.json'), ...boot.slice(5)], 'corta\n')
  const roles = await db.role.findMany({ where: { companyId: b.companyId }, select: { key: true } })
  step('P1. bootstrap on an EMPTY database creates company, outlet, initial administrator, three POS roles, settings and cash; PERMANENT identity; a second bootstrap on the same database and a weak password are refused',
    b.ok && roles.length === 3 && (await db.posSettings.count()) === 1 && (await db.posPaymentMethod.count()) === 1 && again.code === 'DATABASE_NOT_EMPTY' && weak.code === 'WEAK_PASSWORD',
    `${b.edgeId} roles=${roles.map((r) => r.key)} again=${again.code} weak=${weak.code} ${metrics.bootstrapMs}ms`)

  // ---- Edge behind the owned deny proxy (outbound HTTP(S) refused for the Edge and both registers) ----
  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl })
  const port = Number(new URL(edge.url).port)
  const ca = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  transport = await edgeFaultProxy({ targetUrl: edge.url, caCertPem: ca, caKeyPem: readFileSync(join(dataDir, 'secrets', 'ca.key'), 'utf8'), edgeId: b.edgeId })
  await edge.stop(); edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: transport.env })
  const URL_ = transport.url
  let token = await adminLogin(URL_, ca, ...ADMIN)
  const call = (method, path, body, tk = token) => edgeCall(`${URL_}${path}`, { method, ca, body, headers: { authorization: `Bearer ${tk}`, 'x-runly-company-id': b.companyId } })
  const identity = (await edgeCall(`${URL_}/edge/identity`, { ca })).body?.data

  // ---- P2. local administration: operators, terminals, catalog with price and tax, stock by ledger, series ----
  const cashier = (await call('POST', '/edge/admin/operators', { name: 'Cajero', role: 'cashier' })).body?.data
  const supervisor = (await call('POST', '/edge/admin/operators', { name: 'Supervisor', role: 'supervisor' })).body?.data
  const badRole = await call('POST', '/edge/admin/operators', { name: 'Raro', role: 'root' })
  const terminals = {}
  for (const [k, n] of [['t1', 'Caja 1'], ['t2', 'Caja 2']]) terminals[k] = (await call('POST', '/edge/admin/terminals', { name: n })).body?.data?.id
  const product = async (name, sku, price, taxRate) => (await call('POST', '/edge/admin/products', { name, sku, barcode: `750${Date.now().toString().slice(-9)}${sku.length}`, price, taxRate })).body?.data
  const BULK = { ...(await product('Refresco 600', 'REF600', '25.00', 16)), sku: 'REF600' }
  const LAST = { ...(await product('Pastel unico', 'PASTEL', '120.00', 16)), sku: 'PASTEL' }
  const EXEMPT = { ...(await product('Tortilla kilo', 'TORKG', '22.00', 0)), sku: 'TORKG' }
  const adjust = (p, quantityDelta, requestId = randomUUID()) => call('POST', `/edge/admin/products/${p.id}/stock`, { quantityDelta, reason: 'Inventario inicial', requestId })
  const rid = randomUUID()
  const a1 = await adjust(BULK, 40, rid), a1again = await adjust(BULK, 40, rid)
  await adjust(LAST, 1); await adjust(EXEMPT, 30)
  const over = await adjust(BULK, -100)
  const series = {}
  for (const [k, code] of [['t1', 'EA'], ['t2', 'EB']]) series[k] = (await call('POST', `/edge/terminals/${terminals[k]}/series`, { code })).body?.data
  const level = (p) => db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: b.outletId } }).then((x) => (x ? Number(x.quantity) : null))
  const moves = await db.catalogStockMovement.count({ where: { companyId: b.companyId, sourceType: 'MANUAL_ADJUSTMENT' } })
  step('P2. local administration with no cloud: operator and supervisor (roles), two terminals, three products with price and tax (16% and exempt), stock entered only by idempotent ledger adjustment (same request twice = once; overdraw refused), one folio series per register',
    cashier?.id && supervisor?.id && badRole.status === 400 && terminals.t1 && terminals.t2 && BULK.id && EXEMPT.taxRate === 0 && a1.status === 200 && a1again.status === 200 && (await level(BULK)) === 40 && over.status === 409 && moves === 3 && series.t1 && series.t2 && identity?.mode === 'PERMANENT' && identity.upstream === 'none',
    `stock=${await level(BULK)} moves=${moves} over=${over.status}/${over.body?.code} series=${series.t1?.code ?? JSON.stringify(series.t1)},${series.t2?.code} mode=${identity?.mode}`)

  // ---- P3. two Windows registers through the real wizard, pinned to the Edge fingerprint ----
  const fpDisplay = b.fingerprint.toUpperCase().match(/.{1,4}/g).join('-')
  await T1.launch(); await T2.launch()
  const probe = await T1.inv('edge_probe', { apiUrl: URL_, fingerprint: fpDisplay })
  async function wizard(t) {
    const box = t.page.locator('#setupBody'), inputs = box.locator('input')
    await box.locator('summary').click(); await inputs.nth(0).fill(URL_); await inputs.nth(1).fill(fpDisplay); await inputs.nth(2).fill(ADMIN[0]); await inputs.nth(3).fill(token ? ADMIN[1] : NEW_PASSWORD)
    await box.getByRole('button', { name: 'Conectar' }).click()
    if (!await until(async () => (await box.getByRole('button', { name: 'Continuar' }).count()) > 0, 20000)) return { ok: false, e: await t.page.locator('#setupMsg').textContent() }
    await t.ev((id) => { const s = document.querySelectorAll('#setupBody select')[1]; s.value = id; s.dispatchEvent(new Event('change')) }, terminals[t.name])
    await box.getByRole('button', { name: 'Continuar' }).click()
    await until(async () => (await box.locator('.setup-users li').count()) > 0, 10000)
    await t.ev(([pins]) => {
      for (const li of document.querySelectorAll('#setupBody .setup-users li')) {
        const pin = pins[li.querySelector('label span').textContent.split(' · ')[0]]; if (!pin) continue
        li.querySelector('input[type=checkbox]').click()
        const [x, y] = li.querySelectorAll('input[type=password]'); x.value = pin; y.value = pin
      }
    }, [{ Cajero: PIN.cashier, Supervisor: PIN.supervisor }])
    await box.getByRole('button', { name: 'Vincular esta caja' }).click()
    return { ok: !!await until(async () => (await box.locator('.setup-check').count()) > 0, 60000), e: await t.page.locator('#setupMsg').textContent() }
  }
  const w1 = await wizard(T1), w2 = await wizard(T2)
  const st1 = (await T1.inv('identity_status')).v
  step('P3. two release-lab Windows registers provisioned by the PERMANENT Edge through the real wizard (probe shows PERMANENT; trust = the Edge; operators from the local administration)',
    probe.ok && probe.v.mode === 'PERMANENT' && w1.ok && w2.ok && st1?.instanceId === b.edgeId, `${why(probe)} ${w1.e} ${w2.e} ${st1?.instanceId}`)

  const cart = (t, a, x) => t.ev(([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  const till = (t, a, x) => t.ev(([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  const sell = async (t, lines, tendered = '9000.00') => {
    const c = (await cart(t, 'create')).v
    for (const [sku, qty] of lines) { const r = await cart(t, 'add', { cartId: c.cartId, code: sku, qty }); if (!r.ok) return { prepared: r } }
    const g = (await cart(t, 'get', { cartId: c.cartId })).v
    const p = await cart(t, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount }); if (!p.ok) return { prepared: p }
    const attemptId = randomUUID()
    await till(t, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
    const charge = await till(t, 'charge', { attemptId, payments: [{ method: 'CASH', tendered }] })
    if (!charge.ok) return { prepared: p, charge }
    const tc = performance.now(), commit = await t.inv('edge_sale_commit', { saleId: charge.v.saleId })
    return { charge, commit: commit.v, commitRaw: commit, commitMs: Math.round(performance.now() - tc), saleId: charge.v.saleId }
  }
  const login = (t) => t.inv('identity_login', { userId: cashier.id, pin: PIN.cashier })
  await login(T1); await login(T2)
  await T1.sync(URL_); await T2.sync(URL_)
  const openTill = async (t, amount) => { await t.page.evaluate(() => window.runly.refresh()); if (await t.page.locator('#setup').isVisible()) await t.page.locator('#setup').getByRole('button', { name: 'Ir a la caja' }).click() /* AirFlow: the post-link checklist hands over to the till */; const input = t.page.locator('#openFund'); await input.waitFor({ timeout: 15000 }).catch(async () => { throw new Error(`no opening card: ${await t.page.evaluate(() => [document.getElementById('app').dataset.screen, document.getElementById('pos').hasAttribute('data-closed'), document.getElementById('tillstate')?.textContent, document.getElementById('tillmsg')?.textContent].join(' | '))}`) }); await input.fill(amount); await input.press('Enter'); return until(async () => { const r = await till(t, 'current'); return r.v?.state === 'OPEN' ? r : null }) }
  await openTill(T1, '500.00'); await openTill(T2, '300.00')

  // ---- P4. selling: price, tax, folios, shared stock, last unit ----
  const s1 = await sell(T1, [[BULK.sku, 2]]), s2 = await sell(T2, [[EXEMPT.sku, 1]])
  const o1 = s1.saleId && await db.posOrder.findFirst({ where: { companyId: b.companyId, terminalId: terminals.t1 }, orderBy: { id: 'desc' } })
  const o2 = s2.saleId && await db.posOrder.findFirst({ where: { companyId: b.companyId, terminalId: terminals.t2 }, orderBy: { id: 'desc' } })
  const [r1, r2] = await Promise.all([sell(T1, [[LAST.sku, 1]]), sell(T2, [[LAST.sku, 1]])])
  const race = [r1.commit?.state, r2.commit?.state].sort().join()
  step('P4. registers sell through the Edge: 2 x 25.00 with 16% included (tax 6.90), an exempt item (tax 0.00), folios of each register\'s own series, stock 40 -> 38, and the single last unit goes to exactly one register',
    s1.commit?.state === 'CONFIRMED_EDGE' && s2.commit?.state === 'CONFIRMED_EDGE' && String(o1?.taxAmount) === '6.9' && String(o1?.totalAmount) === '50' && String(o2?.taxAmount) === '0' && String(s1.charge?.v?.folio ?? '').startsWith('EA') && String(s2.charge?.v?.folio ?? '').startsWith('EB') && (await level(BULK)) === 38 && race === 'CONFIRMED_EDGE,VOIDED' && (await level(LAST)) === 0,
    `${s1.commit?.state}/${s2.commit?.state} tax=${o1?.taxAmount}/${o2?.taxAmount} total=${o1?.totalAmount} folios=${s1.charge?.v?.folio},${s2.charge?.v?.folio} stock=${await level(BULK)} race=${race} ${why(s1.commitRaw ?? s1.charge ?? s1.prepared ?? {})}`)

  if (process.env.LAB_COMPAT_OLD) {
    // CP3-D compatibility: the register is an OLDER release-lab build (pieces only, LAB_POS_EXE) against the NEW Edge; it stops after this block.
    const KGc = { ...(await product('Frijol granel', 'FRIJOLKG', '89.90', 16)), sku: 'FRIJOLKG' }
    await db.catalogProduct.update({ where: { id: KGc.id }, data: { quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010' } })
    await adjust(KGc, '25.000')
    await T1.sync(URL_)
    const refused = (r) => !r.ok || r.v?.ok === false
    const cc = (await cart(T1, 'create')).v
    const k1 = await cart(T1, 'add', { cartId: cc.cartId, code: KGc.sku, qty: '1' }), k2 = await cart(T1, 'add', { cartId: cc.cartId, code: KGc.sku, qty: '0.850' })
    const cart2 = (await cart(T1, 'get', { cartId: cc.cartId })).v
    const piece = await sell(T1, [[BULK.sku, 1]])
    const kgOrders = await db.posOrder.count({ where: { companyId: b.companyId, lines: { some: { productId: KGc.id } } } })
    step(`CMP1 [old register ${process.env.LAB_POS_EXE ? 'LAB_POS_EXE' : 'current'}]. an OLD register (pieces only) against the NEW Edge: the measured item is NOT sellable (adding it as 1 piece or 0.850 is refused, the cart holds no line of it), whole-piece sales still work (CONFIRMED_EDGE), the 25.000 kg are untouched and no order contains kg`,
      refused(k1) && refused(k2) && (cart2?.lines?.length ?? 0) === 0 && piece.commit?.state === 'CONFIRMED_EDGE' && (await level(KGc)) === 25 && kgOrders === 0, `k1=${why(k1)} k2=${why(k2)} lines=${cart2?.lines?.length} piece=${piece.commit?.state} kg=${await level(KGc)} orders=${kgOrders}`)
    throw new CompatDone()
  }

  // ---- PT1. F05-B: receipt designs administered on the PERMANENT Edge (no central anywhere) ----
  const posDoc = (t, a, x) => t.ev(([a, x]) => window.__TAURI_INTERNALS__.invoke('pos_doc', { action: a, args: x ?? {} }).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  const TPL = '/edge/admin/receipt-templates'
  const tc = await call('POST', TPL, { design: 'minimalista', documentType: 'SALE', paper: 80, name: 'Esquina' })
  const tg = (await call('GET', `${TPL}/${tc.body?.data?.id}`)).body?.data
  const forged = await call('PUT', `${TPL}/${tg?.id}`, { draftRevision: tg?.draftRevision, draftBody: { ...tg?.draftBody, blocks: [...(tg?.draftBody?.blocks ?? []), { id: 'forge', type: 'text', props: { text: 'TOTAL $0.00' } }] } })
  const tgu = (await call('GET', `${TPL}/${tg?.id}`)).body?.data
  const forgedPublish = await call('POST', `${TPL}/${tg?.id}/publish`, { draftRevision: tgu?.draftRevision })
  const fixed = await call('PUT', `${TPL}/${tg?.id}`, { draftRevision: tgu?.draftRevision, draftBody: { ...tg?.draftBody, blocks: [{ id: 'mark', type: 'text', props: { text: 'DISENO EDGE V1' } }, ...tg.draftBody.blocks] } })
  const tp = await call('POST', `${TPL}/${tg?.id}/publish`, { draftRevision: fixed.body?.data?.draftRevision })
  const ta = await call('PUT', `${TPL}-assignments`, { documentType: 'SALE', scope: 'COMPANY', templateId: tg?.id, pinnedVersion: null, revision: 0 })
  const ts = await T1.sync(URL_)
  const pt = await sell(T1, [[BULK.sku, 1]])
  const ptSale = (await posDoc(T1, 'sale', { saleId: pt.saleId })).v
  const ptText = ((await posDoc(T1, 'preview', { kind: 'SALE', id: pt.saleId, paper: 80 })).v?.lines ?? []).map((l) => l.t ?? '').join('\n')
  const tAudit = await db.auditLog.count({ where: { companyId: b.companyId, action: 'edge.receipt-template.published' } })
  step('PT1. F05-B on the PERMANENT Edge with no central: the administrator creates a design from the Minimalista starter, a forged amount is saved as an invalid draft but cannot be published, the fixed draft publishes V1 (audited) and is assigned; register 1 installs it from the Edge and its Edge-confirmed sale names V1 and prints the design',
    tc.status === 200 && forged.status === 200 && forgedPublish.status === 400 && tp.body?.data?.published?.version === 1 && ta.status === 200 && ts.v?.summary?.commercial?.receiptProfile?.templates?.installed === true && pt.commit?.state === 'CONFIRMED_EDGE' && ptSale?.receipt?.presentation?.template?.version === 1 && ptText.includes('DISENO EDGE V1') && tAudit === 1,
    `create=${tc.status} forged=${forged.status}/${forgedPublish.status}:${forgedPublish.body?.code} publish=${tp.status} v${tp.body?.data?.published?.version} assign=${ta.status} install=${JSON.stringify(ts.v?.summary?.commercial?.receiptProfile?.templates ?? null)} sale=${pt.commit?.state} tpl=${JSON.stringify(ptSale?.receipt?.presentation?.template ?? null).slice(0, 80)} audit=${tAudit}`)

  // ---- P5. renewal with no cloud, restart, sessions ----
  const ren = await T1.inv('identity_renew', { apiUrl: URL_, identifier: ADMIN[0], password: ADMIN[1] })
  await edge.stop(); edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: transport.env })
  const staleSession = await call('GET', '/edge/status')
  token = await adminLogin(URL_, ca, ...ADMIN)
  const afterRestart = await sell(T2, [[BULK.sku, 1]])
  step('P5. a register renews its grant against the Edge with no central instance; after an Edge restart the old administrator session is gone (401) and the registers keep selling',
    ren.ok && ren.v?.status === 'ACTIVE' && staleSession.status === 401 && afterRestart.commit?.state === 'CONFIRMED_EDGE', `${why(ren)} stale=${staleSession.status} ${afterRestart.commit?.state}`)

  // ---- P6. administrator recovery by custody; no universal credential ----
  const universal = await Promise.all([['admin', 'admin'], ['admin@runly', 'runly12345'], [ADMIN[0], '']].map(([i, p]) => edgeCall(`${URL_}/auth/login`, { method: 'POST', ca, body: { identifier: i, password: p } })))
  const strayCustody = join(ROOT, 'otra-custodia.json')
  writeFileSync(strayCustody, JSON.stringify({ ...JSON.parse(readFileSync(custody, 'utf8')), publicKey: JSON.parse(readFileSync(custody, 'utf8')).publicKey.replace(/^./, (ch) => (ch === 'A' ? 'B' : 'A')) }))
  const resetArgs = (file) => ['admin-reset', '--data', dataDir, '--custody', file, '--database', E.databaseUrl, '--identifier', ADMIN[0]]
  const noCustody = cli(resetArgs(join(ROOT, 'no-existe.json')), `${NEW_PASSWORD}\n`)
  const wrong = cli(resetArgs(strayCustody), `${NEW_PASSWORD}\n`)
  const inside = cli(resetArgs(join(dataDir, 'edge.json')), `${NEW_PASSWORD}\n`)
  const reset = cli(resetArgs(custody), `${NEW_PASSWORD}\n`)
  const oldPass = await edgeCall(`${URL_}/auth/login`, { method: 'POST', ca, body: { identifier: ADMIN[0], password: ADMIN[1] } })
  token = await adminLogin(URL_, ca, ADMIN[0], NEW_PASSWORD)
  const resetAudit = await db.auditLog.count({ where: { companyId: b.companyId, action: 'edge.admin.reset' } })
  step('P6. administrator recovery: common or empty credentials are refused; a reset without custody, with another custody or with a "custody" inside the data directory is refused; with the root custody the password is replaced, the old one stops working with no restart, audited',
    universal.every((r) => r.status === 401) && noCustody.code === 'CUSTODY_UNREADABLE' && wrong.code === 'CUSTODY_MISMATCH' && inside.code === 'CUSTODY_INSIDE_DATA' && reset.ok && oldPass.status === 401 && !!token && resetAudit === 1,
    `universal=${universal.map((r) => r.status)} none=${noCustody.code} wrong=${wrong.code} inside=${inside.code} reset=${reset.ok} old=${oldPass.status} audit=${resetAudit}`)

  // ---- P7. retirement of the operational key (custody), applied by the registers at renewal ----
  const oldKid = ren.v?.kid
  await edge.stop()
  const rk = cli(['recover-key', '--data', dataDir, '--custody', custody, '--database', E.databaseUrl])
  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: transport.env })
  token = await adminLogin(URL_, ca, ADMIN[0], NEW_PASSWORD)
  const id2 = (await edgeCall(`${URL_}/edge/identity`, { ca })).body?.data
  const beforeRenew = await sell(T2, [[BULK.sku, 1]])
  info('P7 register 2 before renewing', `${beforeRenew.commit?.state ?? 'none'} ${why(beforeRenew.commitRaw ?? beforeRenew.charge ?? beforeRenew.prepared ?? {})}`)
  const ren1 = await T1.inv('identity_renew', { apiUrl: URL_, identifier: ADMIN[0], password: NEW_PASSWORD })
  const ren2 = await T2.inv('identity_renew', { apiUrl: URL_, identifier: ADMIN[0], password: NEW_PASSWORD })
  const afterKey = await sell(T1, [[BULK.sku, 1]])
  // The sale register 2 made before renewing could not verify the new key's ack: it stays pending, never confirmed blindly.
  const resolved = beforeRenew.saleId ? await until(async () => { const r = await T2.inv('edge_sale_commit', { saleId: beforeRenew.saleId }); return r.v?.state === 'CONFIRMED_EDGE' ? r : null }, 120000, 3000) : null
  const t2Orders = await db.posOrder.count({ where: { companyId: b.companyId, terminalId: terminals.t2 } }), t2Expected = 1 + (r2.commit?.state === 'CONFIRMED_EDGE' ? 1 : 0) + 1 + 1
  step('P7b. the sale register 2 made after the retirement but before renewing stayed PENDING_VERIFICATION (the new key was not yet trusted); after renewing, the same sale is verified once (register 2 has exactly one Edge order per sale it made)',
    beforeRenew.commit?.state === 'PENDING_VERIFICATION' && resolved?.v?.state === 'CONFIRMED_EDGE' && t2Orders === t2Expected, `${beforeRenew.commit?.state} -> ${resolved?.v?.state ?? why(resolved)} orders=${t2Orders}/${t2Expected}`)
  const keyAudit = await db.auditLog.count({ where: { companyId: b.companyId, action: 'edge.key.recovered' } })
  step('P7. recover-key with the root custody: identity generation 1 -> 2, a recovery-signed RETIRE retires the old key; both registers renew and their new grant is signed by the new key (not the retired one); sales continue; audited',
    rk.ok && rk.retired?.includes(oldKid) && id2?.generation === 2 && ren1.ok && ren1.v?.kid === rk.kid && ren2.ok && ren2.v?.kid === rk.kid && rk.kid !== oldKid && afterKey.commit?.state === 'CONFIRMED_EDGE' && keyAudit === 1,
    `gen=${id2?.generation} old=${oldKid} new=${rk.kid} r1=${ren1.v?.kid ?? why(ren1)} r2=${ren2.v?.kid ?? why(ren2)} sale=${afterKey.commit?.state} ${why(afterKey.commitRaw ?? afterKey.charge ?? {})}`)

  // ---- P8. outbound access denied in a controlled way ----
  const outside = await T1.inv('edge_probe', { apiUrl: 'https://outside.invalid', fingerprint: fpDisplay })
  const denied = transport.fault.denied.some((r) => r.host === 'outside.invalid')
  step('P8. the owned deny proxy refuses an external probe from a register while everything above ran over loopback with no central instance anywhere', !outside.ok && denied, why(outside))
  info('B3-19 (unchanged, not reinterpreted)', 'the strict process/WebView2 connection census stays as reported in F03-B3')

  // ---- C. supervised contingency: the register falls back to the F02 autonomous engine while the Edge is down ----
  const sellLocal = async (t, lines) => {
    const c = (await cart(t, 'create')).v
    for (const [sku, qty] of lines) { const r = await cart(t, 'add', { cartId: c.cartId, code: sku, qty }); if (!r.ok || r.v?.ok === false) return { prepared: r } }
    const g = (await cart(t, 'get', { cartId: c.cartId })).v
    const p = await cart(t, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount }); if (!p.ok || p.v?.ok === false) return { prepared: p }
    const attemptId = randomUUID()
    await till(t, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
    return { charge: await till(t, 'charge', { attemptId, payments: [{ method: 'CASH', tendered: '9000.00' }] }) }
  }
  const sup = { approver: { userId: supervisor.id, pin: PIN.supervisor } }
  const g1 = await call('POST', `/edge/terminals/${terminals.t1}/contingency`, { hours: 24, quotas: [{ productId: BULK.id, quantity: 5, requestId: randomUUID() }] })
  const g2 = await call('POST', `/edge/terminals/${terminals.t2}/contingency`, { hours: 24, quotas: [{ productId: BULK.id, quantity: 3, requestId: randomUUID() }] })
  const ledgerBefore = await level(BULK), free = ledgerBefore - 8
  const overReserved = await sell(T2, [[BULK.sku, free + 1]])
  const p1 = await T1.inv('edge_contingency_prepare'), p2 = await T2.inv('edge_contingency_prepare')
  const up = await T1.inv('edge_contingency_status')
  const normalTo = Math.max(...((await cart(T1, 'folio')).v?.series?.[0]?.leases ?? []).filter((l) => l.purpose === 'NORMAL').map((l) => l.to))
  step('C1. contingency grant: the Edge reserves 5 + 3 units for the two registers (connected sales can no longer take them: selling free + 1 is refused), each register installs its quotas and an exclusive contingency lease beyond its normal range; Edge reachable = EDGE_CONNECTED',
    g1.status === 201 && g2.status === 201 && overReserved.commit?.state === 'VOIDED' && p1.ok && p1.v?.grant?.valid === true && p2.ok && up.v?.state === 'EDGE_CONNECTED' && p1.v.lease.from > normalTo,
    `g=${g1.status}/${g2.status} over=${overReserved.commit?.state} p1=${why(p1)} state=${up.v?.state} lease=${p1.v?.lease?.from}-${p1.v?.lease?.to} normalTo=${normalTo}`)

  await edge.stop()
  const unknown = await sell(T2, [[EXEMPT.sku, 1]])
  const cs2 = await T2.inv('edge_contingency_status')
  const act2 = await T2.inv('edge_contingency_activate', { args: sup })
  const cs1 = await T1.inv('edge_contingency_status')
  const noSup = await T1.inv('edge_contingency_activate', { args: {} })
  const badPin = await T1.inv('edge_contingency_activate', { args: { approver: { userId: supervisor.id, pin: '000000' } } })
  const act1 = await T1.inv('edge_contingency_activate', { args: { ...sup, declaredCash: '500.00' } })
  step('C2. Edge down: register 2 has a sale with an unknown result, so it is BLOCKED (UNKNOWN_RESULTS_PENDING) and cannot activate; register 1 is CONTINGENCY_READY, activation without a supervisor or with a wrong PIN is refused, with the supervisor PIN it becomes CONTINGENCY_ACTIVE',
    unknown.commit?.state === 'PENDING_VERIFICATION' && cs2.v?.state === 'BLOCKED' && cs2.v?.reason === 'UNKNOWN_RESULTS_PENDING' && act2.v?.ok === false && cs1.v?.state === 'CONTINGENCY_READY' && noSup.v?.ok === false && badPin.v?.ok === false && act1.v?.state === 'CONTINGENCY_ACTIVE',
    `t2=${cs2.v?.state}/${cs2.v?.reason} a2=${act2.v?.state ?? why(act2)} t1=${cs1.v?.state} noSup=${noSup.v?.reason} badPin=${badPin.v?.reason} a1=${act1.v?.state ?? why(act1)}`)

  const c1 = await sellLocal(T1, [[BULK.sku, 2]])
  const cFolio = Number(String(c1.charge?.v?.folio ?? '').split('-').pop())
  const beyond = await sellLocal(T1, [[BULK.sku, 4]])
  const refund = await till(T1, 'refundBegin', { attemptId: randomUUID(), saleId: c1.charge?.v?.saleId })
  await T1.kill(); await T1.launch(); await login(T1)
  const afterRelaunch = await T1.inv('edge_contingency_status')
  const c2 = await sellLocal(T1, [[BULK.sku, 1]])
  step('C3. in contingency register 1 sells 2 units CONFIRMED_LOCAL with a folio from its contingency range, cannot exceed its quota (4 more of the 3 left), cannot refund; after a register restart it is still CONTINGENCY_ACTIVE and sells 1 more',
    c1.charge?.v?.state === 'CONFIRMED_LOCAL' && cFolio >= p1.v.lease.from && cFolio <= p1.v.lease.to && !beyond.charge?.ok && refund.v?.reason === 'REFUND_BLOCKED_IN_CONTINGENCY' && afterRelaunch.v?.state === 'CONTINGENCY_ACTIVE' && c2.charge?.v?.state === 'CONFIRMED_LOCAL',
    `${c1.charge?.v?.state} folio=${c1.charge?.v?.folio} beyond=${why(beyond.charge ?? beyond.prepared)} refund=${refund.v?.reason} relaunch=${afterRelaunch.v?.state} c2=${c2.charge?.v?.state ?? why(c2.charge ?? c2.prepared)}`)

  const ctSale = (await posDoc(T1, 'sale', { saleId: c2.charge?.v?.saleId })).v
  step('PT2. F05-B in contingency (Edge down): the contingency sale is issued with the design the register already holds (V1), never blocked by the missing Edge',
    c2.charge?.v?.state === 'CONFIRMED_LOCAL' && ctSale?.receipt?.presentation?.template?.version === 1, JSON.stringify(ctSale?.receipt?.presentation?.template ?? why(c2.charge ?? {})).slice(0, 160))

  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: transport.env })
  token = await adminLogin(URL_, ca, ADMIN[0], NEW_PASSWORD)
  const t1Before = await db.posOrder.count({ where: { companyId: b.companyId, terminalId: terminals.t1 } })
  const ret = await until(async () => { const r = await T1.inv('edge_contingency_return'); return r.v?.state === 'EDGE_RESTORED' ? r : null }, 90000, 3000)
  const resolvedT2 = await until(async () => { const r = await T2.inv('edge_sale_commit', { saleId: unknown.saleId }); return r.v?.state === 'CONFIRMED_EDGE' ? r : null }, 90000, 3000)
  const quota = await db.posTerminalStockQuota.findFirst({ where: { companyId: b.companyId, terminalId: terminals.t1, productId: BULK.id } })
  const t1After = await db.posOrder.count({ where: { companyId: b.companyId, terminalId: terminals.t1 } })
  const local = await T1.inv('pos_till', { action: 'sale', args: { saleId: c1.charge?.v?.saleId } })
  step('C4. Edge back: register 1 returns, every contingency sale is consolidated once (2 sales, 2 orders), the Edge consumed 3 units of its 5-unit contingency quota and the ledger fell by 3; register 2\'s unknown sale is delivered unchanged and confirmed; register 1 back to EDGE_CONNECTED',
    !!ret && !!resolvedT2 && Number(quota?.consumed) === 3 && t1After - t1Before === 2 && (await level(BULK)) === ledgerBefore - 3 && (await T1.inv('edge_contingency_status')).v?.state === 'EDGE_CONNECTED',
    `ret=${ret?.v?.state} t2=${resolvedT2?.v?.state} quota=${quota?.consumed}/${quota?.assigned} orders=${t1After - t1Before} ledger=${await level(BULK)} (before ${ledgerBefore})`)

  await T1.sync(URL_)
  const back = await sell(T1, [[BULK.sku, 1]])
  const backFolio = Number(String(back.charge?.v?.folio ?? '').split('-').pop())
  step('C5. after the return register 1 sells through the Edge again (CONFIRMED_EDGE) with a NORMAL folio above every contingency folio (numbers only grow; the unused normal remainder is an explained gap)',
    back.commit?.state === 'CONFIRMED_EDGE' && backFolio > cFolio, `${back.commit?.state} folio=${back.charge?.v?.folio} ${why(back.commitRaw ?? back.charge ?? back.prepared ?? {})}`)
  info('C local sale view', why(local))

  // ---- CP3-C: supervised FRACTIONAL contingency under the permanent Edge (25.000 kg; quotas 3.000 + 2.000; shared 20.000) ----
  const KG = { ...(await product('Frijol granel', 'FRIJOLKG', '89.90', 16)), sku: 'FRIJOLKG' }
  await db.catalogProduct.update({ where: { id: KG.id }, data: { quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010' } })
  const kgAdj = await adjust(KG, '25.000')
  const KGP = { ...(await product('Arroz granel', 'ARROZKG', '40.00', 16)), sku: 'ARROZKG' }
  await db.catalogProduct.update({ where: { id: KGP.id }, data: { quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010' } })
  await adjust(KGP, '10.000')
  await T1.sync(URL_); await T2.sync(URL_)
  info('CP3C setup', `kg stock=${kgAdj.status} level=${await level(KG)}`)
  await fractionalContingency({ mode: 'permanent', step, why, T1, T2, cart, till, sup, KILO: KG, KGP, uuid: randomUUID, D: (await db.catalogStockBalance.findFirst({ where: { productId: KG.id } })).quantity.constructor, edgeDb: db, outletId: b.outletId, companyId: b.companyId, terminals, until,
    grant: (tid, quotas) => call('POST', `/edge/terminals/${tid}/contingency`, { hours: 24, quotas }),
    stopEdge: async () => { await edge.stop() },
    startEdge: async () => { edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: transport.env }); token = await adminLogin(URL_, ca, ADMIN[0], NEW_PASSWORD) },
    relaunch: async (t) => { await t.kill(); await t.launch(); await login(t) },
    consolidate: async () => { await sleep(2500) }, sell, resync: async (t) => { await t.sync(URL_) },
    docs: async (x) => fractionalDocs({ mode: 'permanent', step, doc: async (a, y) => { const r = await posDoc(T1, a, y); return { ok: r.ok, v: r.v } }, ...x }) })

  // ---- D. backups and disaster recovery (F03-D checkpoint 3) ----
  const container = execFileSync('docker', ['ps', '-q', '--filter', `label=runly.session=${RUN}`], { encoding: 'utf8' }).trim().split('\n')[0]
  const pg = (args, input) => execFileSync('docker', ['exec', '-i', container, ...args], { input, maxBuffer: 1 << 30 })
  const psql = (dbName, sql) => pg(['psql', '-U', 'postgres', '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql]).toString().trim()
  process.env.EDGE_PG_DUMP = JSON.stringify(['docker', 'exec', '-i', container, 'pg_dump', '-U', 'postgres', '-Fc', '--no-owner', '--no-privileges', '-d', '{db}'])
  process.env.EDGE_PG_RESTORE = JSON.stringify(['docker', 'exec', '-i', container, 'pg_restore', '-U', 'postgres', '--no-owner', '--no-privileges', '--exit-on-error', '-d', '{db}'])
  const urlOf = (dbName) => E.databaseUrl.replace(/\/[^/]+$/, `/${dbName}`)
  const offline = join(ROOT, 'recovery-offline'); mkdirSync(offline)
  const recPriv = join(offline, 'recovery.json'), recPub = join(ROOT, 'recovery.pub.json')
  const keygen = cli(['recovery-keygen', '--out', recPriv, '--public', recPub])
  const wrongPriv = join(offline, 'other-recovery.json'); cli(['recovery-keygen', '--out', wrongPriv, '--public', join(ROOT, 'other-recovery.pub.json')])
  // CP3-D: a measured contingency quota (1.000 kg of KG for register 2) is granted and installed BEFORE the backup, so the backup knows it
  const kgBefore = (await db.catalogStockBalance.findFirst({ where: { productId: KG.id, outletId: b.outletId } })).quantity
  const gq = await call('POST', `/edge/terminals/${terminals.t2}/contingency`, { hours: 24, quotas: [{ productId: KG.id, quantity: '1.000', requestId: randomUUID() }] })
  const pq = await T2.inv('edge_contingency_prepare')
  const backups = join(ROOT, 'backups')
  const backupArgs = ['backup', '--data', dataDir, '--database', E.databaseUrl, '--out', backups, '--recipient', recPub, '--keep', '2']
  const bk = []
  for (let i = 0; i < 3; i++) { bk.push(cli(backupArgs)); await sleep(20) }
  const last = bk[2]
  const fileText = readFileSync(last.file, 'latin1')
  step('D1. three encrypted backups to the recovery key (generated apart from the Edge, private half kept offline) with retention 2: the oldest is removed, no product name or administrator in clear, audited',
    keygen.ok && bk.every((x) => x.ok) && readdirSync(backups).length === 2 && last.retention?.removed?.length === 1 && !fileText.includes('Refresco') && !fileText.includes(ADMIN[0]) && (await db.auditLog.count({ where: { action: 'edge.backup.created' } })) === 3,
    `files=${readdirSync(backups).length} bytes=${last.bytes} ms=${last.ms} removed=${JSON.stringify(last.retention?.removed)} ${bk.map((x) => x.code ?? '').join(',')}`)
  metrics.backup = { bytes: last.bytes, ms: last.ms }

  // operations AFTER the backup: they exist only on the registers once the server is lost. F03-E: register 1 also gets a
  // NEW folio range after the backup (its exclusive contingency lease; the grant itself carries no stock and the Edge
  // answers it 400, which does not matter here), which the restored Edge cannot know.
  const lateGrant = await call('POST', `/edge/terminals/${terminals.t1}/contingency`, { hours: 24, quotas: [{ productId: KG.id, quantity: '0.600', requestId: randomUUID() }] }) // CP4 final: a FRACTIONAL quota granted AFTER the backup
  const latePrep = await T1.inv('edge_contingency_prepare')
  const post = [await sell(T1, [[BULK.sku, 2]]), await sell(T2, [[EXEMPT.sku, 1]])]
  // CP3-D: AFTER the backup a fractional sale confirmed by the Edge (0.500 kg, register 1), then the Edge is lost and register 2 sells 0.400 kg
  // in supervised contingency against the quota the backup knows (it exists only on register 2)
  const kgSaleA = await sell(T1, [[KG.sku, '0.500']])
  const crashKg = await level(KG)
  const crashOrders = await db.posOrder.count({ where: { companyId: b.companyId } }), crashBulk = await level(BULK), crashExempt = await level(EXEMPT)
  const crashLeases = await db.posFolioLease.findMany({ select: { id: true, rangeFrom: true, rangeTo: true } })
  await edge.stop()
  await T2.inv('edge_contingency_status')
  const actQ = await T2.inv('edge_contingency_activate', { args: { ...sup, declaredCash: '100.00' } })
  const contSale = async (T, qty) => {
    const c = (await cart(T, 'create')).v, a = await cart(T, 'add', { cartId: c.cartId, code: KG.sku, qty })
    if (!a.ok) { await cart(T, 'cancel', { cartId: c.cartId }); return { state: 'REFUSED', added: false, code: a.v?.code ?? a.code } } // the quota refuses the line itself
    const g = (await cart(T, 'get', { cartId: c.cartId })).v, p = await cart(T, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })
    const attemptId = randomUUID()
    await till(T, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
    const ch = await till(T, 'charge', { attemptId, payments: [{ method: 'CASH', tendered: '9000.00' }] })
    return { state: ch.v?.state, saleId: ch.v?.saleId, folio: ch.v?.folio, total: g.totals.totalAmount, added: a.ok }
  }
  const kgLocal = await contSale(T2, '0.400')
  // CP4 final: register 1 sells 0.250 kg in contingency against the quota granted AFTER the backup (it exists only on the register), then 0.400 kg more is refused by the quota
  const actLate = await T1.inv('edge_contingency_activate', { args: { ...sup, declaredCash: '100.00' } })
  const kgLate = await contSale(T1, '0.250')
  const kgLateOver = await contSale(T1, '0.400')
  info('late quota', `grant=${lateGrant.status}/${JSON.stringify(lateGrant.body).slice(0,200)} act=${why(actLate)} late=${JSON.stringify(kgLate)} over=${JSON.stringify(kgLateOver)}`)
  info('late range', `grant=${lateGrant.status}/${lateGrant.body?.code ?? ''} prepare=${why(latePrep)}`)

  // refusals: damaged backup, another company's backup, wrong recovery key, non-empty targets
  const damagedFile = join(ROOT, 'damaged.rbk'), doc = JSON.parse(readFileSync(last.file, 'utf8'))
  writeFileSync(damagedFile, JSON.stringify({ ...doc, ct: doc.ct.slice(0, 100) + (doc.ct[100] === 'A' ? 'B' : 'A') + doc.ct.slice(101) }))
  psql('f01e', 'CREATE DATABASE other_co'); pg(['psql', '-U', 'postgres', '-d', 'other_co', '-v', 'ON_ERROR_STOP=1', '-q'], pg(['pg_dump', '-U', 'postgres', '-s', '--no-owner', '-d', 'f01e']))
  const otherDir = join(ROOT, 'other-data'), otherCustody = join(ROOT, 'other-custody', 'root.json')
  const ob = cli(['bootstrap', '--data', otherDir, '--custody', otherCustody, '--database', urlOf('other_co'), '--company-name', 'Otra Empresa', '--outlet-name', 'Otra', '--admin-name', 'Otro', '--admin-email', 'otro@otra.test', '--identifier', 'otro@otra.test'], 'contrasena-de-otra-empresa\n')
  const otherBk = cli(['backup', '--data', otherDir, '--database', urlOf('other_co'), '--out', join(ROOT, 'other-backups'), '--recipient', recPub])
  psql('f01e', 'CREATE DATABASE edge_new')
  const newDir = join(ROOT, 'edge-data-new')
  const restoreArgs = (file, rec = recPriv, dbName = 'edge_new', dir = newDir) => ['restore', '--data', dir, '--database', urlOf(dbName), '--backup', file, '--recovery', rec, '--custody', custody]
  const rDamaged = cli(restoreArgs(damagedFile)), rOther = cli(restoreArgs(otherBk.file)), rWrongKey = cli(restoreArgs(last.file, wrongPriv)), rBusyDb = cli(restoreArgs(last.file, recPriv, 'f01e', join(ROOT, 'edge-data-x')))
  const untouched = !existsSync(join(newDir, 'edge.json')) && psql('edge_new', "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'") === '0'
  step('D2. restore refusals before anything changes: a damaged backup (BACKUP_DAMAGED), another company\'s backup (BACKUP_OTHER_EDGE), a wrong recovery key (RECOVERY_KEY_MISMATCH), a non-empty target database (DATABASE_NOT_EMPTY); the new directory and database stay empty',
    ob.ok && otherBk.ok && rDamaged.code === 'BACKUP_DAMAGED' && rOther.code === 'BACKUP_OTHER_EDGE' && rWrongKey.code === 'RECOVERY_KEY_MISMATCH' && rBusyDb.code === 'DATABASE_NOT_EMPTY' && untouched,
    `damaged=${rDamaged.code} other=${rOther.code} key=${rWrongKey.code} busy=${rBusyDb.code} untouched=${untouched}`)

  // server replacement: a new directory and an empty database, same address and CA (registers keep their pin)
  const tR = performance.now()
  const restored = cli(restoreArgs(last.file))
  const restoreMs = Math.round(performance.now() - tR)
  edge = await startEdgeProcess({ dataDir: newDir, databaseUrl: urlOf('edge_new'), port, env: transport.env })
  const id3 = await until(async () => (await edgeCall(`${URL_}/edge/identity`, { ca })).body?.data, 30000)
  metrics.rto = { restoreMs, serviceMs: Math.round(performance.now() - tR) }
  const rdb = new (db.constructor)({ adapter: new (await import('@prisma/adapter-pg')).PrismaPg({ connectionString: urlOf('edge_new') }) })
  step('D3. restore on the replacement server: verified, decrypted, database and identity restored, operational key rotated (generation 2 -> 3), the Edge starts in RECOVERY_REQUIRED and publishes the restore; RTO measured',
    restored.ok && restored.state === 'RECOVERY_REQUIRED' && id3?.generation === 3 && id3?.restore?.restoreId === restored.restoreId && id3.restore.since === last.createdAt && restored.schemaMatches === true,
    `${why(restored)} gen=${id3?.generation} restore=${JSON.stringify(id3?.restore)} rto=${JSON.stringify(metrics.rto)}`)

  token = await adminLogin(URL_, ca, ADMIN[0], NEW_PASSWORD)
  const blockedAdjust = await adjust(BULK, 5)
  const lostBefore = await rdb.posOrder.count({ where: { companyId: b.companyId } })
  const rr1 = await T1.inv('identity_renew', { apiUrl: URL_, identifier: ADMIN[0], password: NEW_PASSWORD })
  const rr2 = await T2.inv('identity_renew', { apiUrl: URL_, identifier: ADMIN[0], password: NEW_PASSWORD })
  await T1.sync(URL_); await T2.sync(URL_)
  const recovered = await until(async () => { await T1.sync(URL_); await T2.sync(URL_); return (await rdb.posOrder.count({ where: { companyId: b.companyId } })) >= crashOrders + 1 }, 120000, 3000)
  const rpo = { afterBackup: crashOrders - lostBefore, recovered: (await rdb.posOrder.count({ where: { companyId: b.companyId } })) - lostBefore }
  metrics.rpo = { ...rpo, lostRegisterOperations: crashOrders + 1 - (await rdb.posOrder.count({ where: { companyId: b.companyId } })) }
  const rlevel = (p) => rdb.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: b.outletId } }).then((x) => (x ? Number(x.quantity) : null))
  const rLeases = await rdb.posFolioLease.findMany({ select: { id: true, rangeFrom: true, rangeTo: true } })
  const sameLeases = crashLeases.every((l) => rLeases.some((r) => r.id === l.id && r.rangeFrom === l.rangeFrom && r.rangeTo === l.rangeTo))
  const reattested = await rdb.auditLog.count({ where: { action: 'edge.recovery.lease_reattested' } })
  step('D4b. F03-E with real registers whose clocks are 4 minutes behind and ahead: every folio range granted after the backup (the late contingency range included) is re-declared with the Edge-signed evidence and recorded again; nothing was refused',
    latePrep.ok && latePrep.v?.lease?.ok === true && crashLeases.some((l) => String(l.id) === latePrep.v.lease.leaseId) && sameLeases && reattested >= 1 && (await rdb.auditLog.count({ where: { action: 'edge.recovery.lease_conflict' } })) === 0,
    `crash=${crashLeases.length} restored=${rLeases.length} same=${sameLeases} reattested=${reattested} skew=${JSON.stringify(SKEW)}`)
  step('D4. registers migrate their trust (renewal applies the root-signed RETIRE, new grants signed by the restored server\'s new key) and re-deliver what the Edge acknowledged after the backup: every order and stock level is back as before the loss; in quarantine stock administration is refused',
    rr1.ok && rr1.v?.kid === restored.kid && rr2.ok && rr2.v?.kid === restored.kid && !!recovered && rpo.afterBackup >= 2 && metrics.rpo.lostRegisterOperations === 0 && (await rlevel(BULK)) === crashBulk && (await rlevel(EXEMPT)) === crashExempt && blockedAdjust.status === 409 && blockedAdjust.body?.code === 'EDGE_RECOVERY_REQUIRED',
    `kid=${rr1.v?.kid ?? why(rr1)}/${restored.kid} rpo=${JSON.stringify(metrics.rpo)} bulk=${await rlevel(BULK)}/${crashBulk} exempt=${await rlevel(EXEMPT)}/${crashExempt} adjust=${blockedAdjust.status}/${blockedAdjust.body?.code} post=${post.map((x, i) => `${i}:${x.commit?.state ?? `NOCOMMIT ${JSON.stringify([x.prepared?.e, x.prepared?.v?.reason, x.prepared?.v?.ok, x.charge?.e, x.charge?.v?.reason, x.charge?.v?.state]).slice(0, 160)}`}`)}`)

  const quarantined = await sell(T1, [[BULK.sku, 1]])
  const view = (await call('GET', '/edge/admin/recovery')).body?.data
  const done = await call('POST', '/edge/admin/recovery/complete')
  const released = quarantined.saleId ? await until(async () => { const r = await T1.inv('edge_sale_commit', { saleId: quarantined.saleId }); return r.v?.state === 'CONFIRMED_EDGE' ? r : null }, 120000, 3000) : null
  const adjustAfter = await adjust(BULK, 5)
  step('D5. a NEW sale during quarantine (register 1, clock 4 minutes behind: its timestamp is BEFORE the restore) is held by sequence (PENDING_VERIFICATION, nothing consumed); the administrator sees both registers reported and closes the recovery (audited); the held sale is then confirmed once and administration works again',
    quarantined.commit?.state === 'PENDING_VERIFICATION' && view?.state === 'RECOVERY_REQUIRED' && view.registers?.filter((r) => r.reported).length === 2 && done.status === 200 && done.body?.data?.state === 'RECOVERED' && released?.v?.state === 'CONFIRMED_EDGE' && adjustAfter.status === 200 && (await rdb.auditLog.count({ where: { action: 'edge.recovery.completed' } })) === 1,
    `held=${quarantined.commit?.state} view=${view?.state} registers=${JSON.stringify(view?.registers?.map((r) => ({ b: r.boundarySeq, req: r.unknown, ok: r.reported })))} done=${done.status} released=${released?.v?.state ?? why(released)} adjust=${adjustAfter.status}`)

  // CP3-D: the register that sold in contingency after the backup returns; its sale is consolidated once against the quota the backup knew
  const kgIds = [kgSaleA.saleId, kgLocal.saleId].filter(Boolean)
  const retQ = await until(async () => { const r = await T2.inv('edge_contingency_return'); return r.v?.state === 'EDGE_RESTORED' ? r : null }, 120000, 3000)
  const kgDone = await until(async () => { await T1.sync(URL_); await T2.sync(URL_); return (await rdb.posOrder.count({ where: { id: { in: kgIds } } })) === 2 }, 120000, 3000)
  const snap = async () => ({ orders: await rdb.posOrder.count({ where: { companyId: b.companyId } }), mv: await rdb.catalogStockMovement.count({ where: { productId: KG.id, sourceType: 'POS_SALE', sourceId: { in: kgIds } } }), lvl: (await rdb.catalogStockBalance.findFirst({ where: { productId: KG.id, outletId: b.outletId } })).quantity.toFixed(3) })
  const k1 = await snap(); for (let i = 0; i < 3; i++) { await T1.sync(URL_); await T2.sync(URL_) } const k2 = await snap()
  const sumQ = (await rdb.catalogStockMovement.findMany({ where: { productId: KG.id, sourceType: 'POS_SALE', sourceId: { in: kgIds } } })).reduce((a, m) => a.plus(m.quantityDelta), new kgBefore.constructor(0))
  const expectLvl = kgBefore.minus('0.900').toFixed(3)
  step('D5b [CP3-D fractional]. Edge restored from a backup that predates a fractional sale (0.500 kg, register 1, confirmed by the lost Edge) and a supervised contingency sale (0.400 kg, register 2, quota granted before the backup): both are re-delivered and consolidated exactly once: 2 orders, 2 outflows totalling -0.900 kg, ledger = oracle (initial minus 0.900), repeated syncs change nothing, the contingency folio is preserved',
    kgSaleA.commit?.state === 'CONFIRMED_EDGE' && kgLocal.state === 'CONFIRMED_LOCAL' && actQ.v?.state === 'CONTINGENCY_ACTIVE' && gq.status === 201 && pq.ok && !!retQ && !!kgDone && k1.mv === 2 && sumQ.toFixed(3) === '-0.900' && k1.lvl === expectLvl && JSON.stringify(k1) === JSON.stringify(k2) && !!kgLocal.folio && (await rdb.posOrder.count({ where: { id: kgLocal.saleId } })) === 1,
    `sale=${kgSaleA.commit?.state} local=${kgLocal.state}/${kgLocal.folio} act=${actQ.v?.state ?? why(actQ)} ret=${retQ?.v?.state ?? 'none'} done=${!!kgDone} k1=${JSON.stringify(k1)} k2=${JSON.stringify(k2)} sum=${sumQ.toFixed(3)} oracle=${expectLvl} crashKg=${crashKg}`)

  // CP4 final: a quota granted AFTER the backup is unknown to the restored Edge. The register's 0.250 kg contingency sale against it must NOT
  // consume stock or be accepted: the Edge holds it in reconciliation (QUOTA_EXCEEDED), the ledger stays at the oracle and the register stays RECONCILING
  const lateCommit = await T1.inv('edge_sale_commit', { saleId: kgLate.saleId })
  const lateRet = await T1.inv('edge_contingency_return')
  const lateOrders = await rdb.posOrder.count({ where: { id: kgLate.saleId } })
  const lateLvl = (await rdb.catalogStockBalance.findFirst({ where: { productId: KG.id, outletId: b.outletId } })).quantity.toFixed(3)
  step('D5c [CP4 recovery]. fractional quota granted AFTER the backup (0.600 kg, register 1): the register sells 0.250 kg in contingency (CONFIRMED_LOCAL) and the line above the quota is refused; after restoring the OLDER backup the Edge does not know that quota, so it HOLDS the sale (IN_RECONCILIATION, QUOTA_EXCEEDED) instead of consuming stock or inventing authority: no order, ledger still at the oracle, the register remains RECONCILING. Safe but NOT automatically recoverable: the quota must be re-granted by the administrator (documented limit)',
    kgLate.state === 'CONFIRMED_LOCAL' && actLate.v?.state === 'CONTINGENCY_ACTIVE' && kgLateOver.state === 'REFUSED' && lateCommit.v?.state === 'IN_RECONCILIATION' && lateCommit.v?.code === 'QUOTA_EXCEEDED' && lateOrders === 0 && lateLvl === expectLvl && lateRet.v?.state === 'RECONCILING',
    `late=${kgLate.state}/${kgLate.folio} over=${kgLateOver.state}/${kgLateOver.code ?? ''} commit=${lateCommit.v?.state}/${lateCommit.v?.code} orders=${lateOrders} ledger=${lateLvl}/${expectLvl} return=${lateRet.v?.state}`)

  // Entrega 1 / D5c recovery procedure: the administrator re-grants the missing quota (the ledger must hold the stock) and retries the held incident.
  const incidents = (await call('GET', '/edge/incidents')).body?.data
  const held = (incidents?.items ?? incidents ?? []).find((i) => i.entityId === kgLate.saleId)
  const noNote = held ? await call('POST', `/edge/incidents/${held.id}/resolve`, { action: 'RETRY' }) : null
  const retryEarly = held ? await call('POST', `/edge/incidents/${held.id}/resolve`, { action: 'RETRY', note: 'retry before re-granting the quota' }) : null
  const earlyOrders = await rdb.posOrder.count({ where: { id: kgLate.saleId } })
  // no authority to give: a quota larger than the free stock is refused, nothing is reserved and the held sale stays recoverable
  const overGrant = await call('POST', `/edge/terminals/${terminals.t1}/contingency`, { hours: 24, quotas: [{ productId: KG.id, quantity: '100000.000', requestId: randomUUID() }] })
  const lvlAfterOver = (await rdb.catalogStockBalance.findFirst({ where: { productId: KG.id, outletId: b.outletId } })).quantity.toFixed(3)
  const retryNoStock = held ? await call('POST', `/edge/incidents/${held.id}/resolve`, { action: 'RETRY', note: 'retry after a refused oversized grant' }) : null
  const noStockOrders = await rdb.posOrder.count({ where: { id: kgLate.saleId } })
  step('D5e [Entrega 1 no stock]. an administrator cannot grant authority that does not exist: a 100000 kg quota is refused (4xx, no quota reserved, ledger unchanged), a retry keeps the sale held with its reason (no order), and the sale is still recoverable afterwards (D5d)',
    overGrant.status >= 400 && overGrant.status < 500 && lvlAfterOver === lateLvl && retryNoStock?.body?.data?.state === 'RECONCILE' && !!retryNoStock?.body?.data?.reason && noStockOrders === 0,
    `over=${overGrant.status}/${overGrant.body?.code ?? ''} ledger=${lvlAfterOver}/${lateLvl} retry=${retryNoStock?.body?.data?.state} reason=${retryNoStock?.body?.data?.reason ?? ''} orders=${noStockOrders}`)
  const regrant = await call('POST', `/edge/terminals/${terminals.t1}/contingency`, { hours: 24, quotas: [{ productId: KG.id, quantity: '0.600', requestId: randomUUID() }] })
  const retryOk = held ? await call('POST', `/edge/incidents/${held.id}/resolve`, { action: 'RETRY', note: 'quota re-granted by the administrator after the restore' }) : null
  const retryAgain = held ? await call('POST', `/edge/incidents/${held.id}/resolve`, { action: 'RETRY', note: 'second retry must change nothing' }) : null
  const lateMoves = await rdb.catalogStockMovement.count({ where: { productId: KG.id, sourceType: 'POS_SALE', sourceId: kgLate.saleId } })
  const lateOrders2 = await rdb.posOrder.count({ where: { id: kgLate.saleId } })
  const resolutions = held ? (await call('GET', `/edge/incidents/${held.id}`)).body?.data?.resolutions?.length : 0
  step('D5d [Entrega 1 recovery procedure]. the held 0.250 kg sale is recovered by the administrator: a note is mandatory (400), a retry BEFORE re-granting the quota keeps it held (no order), after re-granting the quota the retry applies it ONCE (1 order, 1 stock movement, same sale id and folio), a second retry changes nothing, and every decision is recorded',
    !!held && noNote?.status === 400 && earlyOrders === 0 && regrant.status === 201 && lateOrders2 === 1 && lateMoves === 1 && retryAgain?.status >= 400 && resolutions >= 2,
    `held=${held?.id ?? 'none'}/${held?.state} noNote=${noNote?.status} early=${retryEarly?.status}/${retryEarly?.body?.data?.state} regrant=${regrant.status}/${regrant.body?.code ?? ''} ok=${retryOk?.status}/${retryOk?.body?.data?.state} again=${retryAgain?.status}/${retryAgain?.body?.code ?? ''} orders=${lateOrders2} moves=${lateMoves} resolutions=${resolutions}`)

  // the lost server comes back: its key was retired, so nothing it acknowledges counts any more
  await edge.stop()
  edge = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, port, env: transport.env })
  const ghost = await sell(T2, [[EXEMPT.sku, 1]])
  await edge.stop()
  edge = await startEdgeProcess({ dataDir: newDir, databaseUrl: urlOf('edge_new'), port, env: transport.env })
  const settled = ghost.saleId ? await until(async () => { const r = await T2.inv('edge_sale_commit', { saleId: ghost.saleId }); return r.v?.state === 'CONFIRMED_EDGE' ? r : null }, 120000, 3000) : null
  step('D6. double authority prevented: the OLD server started again (generation 2, retired key) cannot confirm a register sale (it stays PENDING_VERIFICATION); back on the replacement server the same sale is confirmed once',
    ghost.commit?.state === 'PENDING_VERIFICATION' && settled?.v?.state === 'CONFIRMED_EDGE', `old=${ghost.commit?.state} ${why(ghost.commitRaw ?? ghost.charge ?? ghost.prepared ?? {})} new=${settled?.v?.state ?? why(settled)}`)
  await rdb.$disconnect()

  metrics.saleCommitMs = [s1.commitMs, s2.commitMs, afterRestart.commitMs, afterKey.commitMs]
  console.log(`METRICS ${JSON.stringify(metrics)}`)
  writeFileSync(join(EVIDENCE, 'result.json'), JSON.stringify({ sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), binarySha256: createHash('sha256').update(readFileSync(RELEASE_LAB_EXE)).digest('hex'), metrics, checks }, null, 2))
} catch (err) {
  if (!(err instanceof CompatDone)) step('lab aborted', false, err?.stack ?? err)
} finally {
  if (existsSync(EVIDENCE)) writeFileSync(join(EVIDENCE, 'checks.json'), JSON.stringify(checks, null, 2))
  await T1.kill().catch(() => {}); await T2.kill().catch(() => {})
  await edge?.stop?.().catch(() => {})
  await transport?.stop().catch(() => {})
  await E?.stop().catch((err) => { failed = true; console.error(`Own Edge database cleanup failed: ${err.message}`) })
  await sleep(800)
  if (existsSync(join(ROOT, '.runly-lab-owner')) && !process.env.LAB_KEEP) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (!labAppDirExisted && existsSync(LAB_APP_DIR) && readdirSync(LAB_APP_DIR).length === 0) rmSync(LAB_APP_DIR, { recursive: true })
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
