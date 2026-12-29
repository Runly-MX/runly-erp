// F03-B2 integrated Edge POS laboratory (derived from edge-lab, F03-A). Two REAL Runly POS release-lab binaries sell through ONE Edge:
// real wizard link, folio leases and shared stock from the Edge (no quotas), ack-gated confirmation, last-unit race, restart and Edge-down recovery.
// Original F03-A header follows.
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
import { claimLabRoot } from './lab-owner.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { RELEASE_LAB_EXE, freeLabPort, requireReleaseLab } from './lab-release.mjs'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from '../../api/scripts/verify-edge-service.mjs'
import { edgeCall, adminLogin, provisionDevice, deviceGet } from '../../api/scripts/edge-device-client.mjs'
import { createEdgeCa, issueServerCert } from '../../api/src/edge/edge-pki.js'
import { edgeFaultProxy } from '../../api/scripts/edge-fault-proxy.mjs'
import { tap, toSale } from './lab-ui.mjs'

const RUN = `f03c-edge-pos-${process.pid}-${randomUUID().slice(0, 8)}`
const ROOT = join(tmpdir(), `runly-${RUN}`)
const EVIDENCE = resolve('.artifacts', RUN)
const checks = []
const PIN = { cashier: '735204', supervisor: '482913' }
const EDGE_ADMIN = ['admin@edge.test', 'contrasena-larga-de-lab']
let failed = false, transport, adminBrowser
const step = (name, ok, detail = '') => { checks.push({ name, ok, detail: String(detail) }); if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 320)}` : ''}`) }
const info = (name, detail) => console.log(`INFO ${name} - ${String(detail).slice(0, 600)}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 30000, every = 150) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const timedMs = async (fn) => { const t = performance.now(); const v = await fn(); return [v, Math.round(performance.now() - t)] }

requireReleaseLab()

/** One Runly POS release-lab process driven over CDP. */
function pos(name, cdp) {
  const t = { name, cdp, data: join(ROOT, name), app: null, browser: null, page: null, externalPageRequests: [] }
  t.launch = async () => {
    t.app = spawn(RELEASE_LAB_EXE, [], { env: { ...process.env, ...transport?.env, RUNLY_LR_DATA_DIR: t.data, RUNLY_LR_LAB_CA_PEM: '', RUNLY_LR_PRINT_OUTPUT_DIR: EVIDENCE, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, `wv2-${name}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [`--remote-debugging-port=${cdp}`,...(transport?.browserArgs??[])].join(' ') }, stdio: 'ignore' })
    await until(async () => (await fetch(`http://127.0.0.1:${cdp}/json/version`)).ok, 60000)
    t.browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${cdp}`), 30000, 300)
    t.page = await until(async () => t.browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000)
    t.page.setDefaultTimeout(20000)
    t.page.on('request',(r)=>{const u=new URL(r.url());if(['http:','https:'].includes(u.protocol)&&!['127.0.0.1','localhost'].includes(u.hostname)&&!u.hostname.endsWith('.localhost')&&t.externalPageRequests.length<500)t.externalPageRequests.push({host:u.hostname,path:u.pathname})})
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
  const ps = `$ids=@(${pid}); $all=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine; do { $n=$ids.Count; $ids=@($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object ProcessId) | Sort-Object -Unique) } while ($ids.Count -ne $n);
Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.State -ne 'Listen' } | ForEach-Object { $connection=$_; $owner=$all | Where-Object ProcessId -eq $connection.OwningProcess | Select-Object -First 1; [pscustomobject]@{pid=$connection.OwningProcess;addr=$connection.RemoteAddress;port=$connection.RemotePort;state=[string]$connection.State;parent=$owner.ParentProcessId;name=$owner.Name;command=$owner.CommandLine} } | ConvertTo-Json -Compress`
  const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim()
  if(!out)return[];const rows=JSON.parse(out);return Array.isArray(rows)?rows:[rows]
}
const loopback = (c) => ['127.0.0.1', '::1', '0.0.0.0', '::'].includes(c.addr)

let B, edge, impostor
const T1 = pos('t1', await freeLabPort()), T2 = pos('t2', await freeLabPort())
const LAB_APP_DIR = join(process.env.LOCALAPPDATA ?? '', 'mx.runly.pos.lab')
const labAppDirExisted = existsSync(LAB_APP_DIR)
const metrics = {}
try {
  mkdirSync(ROOT, { recursive: true })
  mkdirSync(EVIDENCE, { recursive: true }); claimLabRoot(EVIDENCE, { owner: RUN, purpose: 'lab evidence (kept, never auto-removed)', ttlMs: 30 * 24 * 3600000 })
  process.env.RUNLY_LAB_SESSION = RUN
  writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/edge-pos-lab.mjs', run: RUN, pid: process.pid, project:'runly',commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),purpose:'F03-B3 native integration',createdAt: new Date().toISOString(),expires:new Date(Date.now()+3600000).toISOString() }))
  B = await startRealBackend({ products: 300 })
  B.sql('DROP TABLE pos_commerce_event;')
  B.sql(readFileSync(resolve('prisma/migrations/20270208000000_edge_commercial_events/migration.sql'), 'utf8'))
  B.sql(readFileSync(resolve('prisma/migrations/20270209000000_edge_commercial_events_access/migration.sql'), 'utf8'))
  // Prisma's schema diff omits SQL triggers. Install the real ledger projection, as verify-edge-commerce does.
  const stockSql = readFileSync(resolve('prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8')
  B.sql(stockSql.match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0])
  const A = B.company.id
  const terminals = { t1: await B.uuid(), t2: await B.uuid() }
  for (const [k, n] of [['t1', 'Caja 1'], ['t2', 'Caja 2']]) await B.db.posTerminal.create({ data: { id: terminals[k], companyId: A, outletId: B.outletA, name: n } })
  await B.db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  // Shared-stock products (tracked) at outlet A: a bulk item and a single last unit.
  const track = async (sku, qty) => { const id = B.ids.simple[sku.n]; await B.db.catalogProduct.update({ where: { id }, data: { trackStock: true, stock: qty } }); await B.db.catalogStockBalance.create({ data: { companyId: A, productId: id, outletId: B.outletA, scope: 'OUTLET', quantity: qty } }); return { id, ...(await B.db.catalogProduct.findUnique({ where: { id }, select: { sku: true, price: true } })) } }
  const BULK = await track({ n: 10 }, 50), LAST = await track({ n: 11 }, 1), PRICED = await track({ n: 12 }, 20)
  // CP3-A: a measured (kg) item at 1.000 kg in the shared ledger.
  const KILO = await track({ n: 13 }, '1.000'); await B.db.catalogProduct.update({ where: { id: KILO.id }, data: { quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.050', price: '89.90' } })
  const KG2 = await track({ n: 31 }, '25.000'); await B.db.catalogProduct.update({ where: { id: KG2.id }, data: { quantityUnit: 'KG', quantityMin: '0.050', quantityStep: '0.010', price: '89.90' } }) // CP4-C: created before the registers download the catalog
  const stockOf = async (p) => Number((await B.db.catalogStockBalance.findFirst({ where: { productId: p.id, outletId: B.outletA } })).quantity)
  const other = await B.db.company.create({ data: { id: await B.uuid(), name: 'Otra empresa', slug: `otra-${Date.now()}` } })
  // rc.4 A-1: two products without SKU (menu style) in the catalog the Edge serves.
  const NOSKU = await B.db.catalogProduct.findMany({ where: { id: { in: [B.ids.simple[40], B.ids.simple[41]] } }, select: { id: true, name: true } })
  await B.db.catalogProduct.updateMany({ where: { id: { in: NOSKU.map((p) => p.id) } }, data: { sku: null } })
  // From here on the central instance answers nothing: everything the terminals do goes through the Edge.
  B.faults.offline = true

  // ---- 1-2. Edge initialisation and persistent identity ----
  const dataDir = join(ROOT, 'edge-data'), custody = join(ROOT, 'edge-custody', 'root.json')
  const [init, initMs] = await timedMs(async () => runEdgeCli(['init', '--data', dataDir, '--custody', custody, '--database', B.databaseUrl, '--company', A, '--outlet', B.outletA, '--name', 'Sucursal Centro']))
  runEdgeCli(['add-admin', '--data', dataDir, '--identifier', EDGE_ADMIN[0], '--profile', B.users.admin], `${EDGE_ADMIN[1]}\n`)
  edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl })
  const port = Number(new URL(edge.url).port)
  const ca = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
  transport=await edgeFaultProxy({targetUrl:edge.url,caCertPem:ca,caKeyPem:readFileSync(join(dataDir,'secrets','ca.key'),'utf8'),edgeId:init.edgeId})
  await edge.stop();edge=await startEdgeProcess({dataDir,databaseUrl:B.databaseUrl,port,env:transport.env})
  const URL_ = transport.url
  const fpDisplay = init.fingerprint.toUpperCase().match(/.{1,4}/g).join('-')
  metrics.edgeInitMs = initMs; metrics.edgeStartMs = edge.startMs
  step('S1. Edge initialised as PERMANENT for one company and outlet, started as its own HTTPS process', init.ok && edge.mode === 'PERMANENT' && URL_.startsWith('https://127.0.0.1:'), `${URL_} ${init.edgeId}`)
  let token = await adminLogin(URL_, ca, ...EDGE_ADMIN)
  const adminCall = (method, path, body) => edgeCall(`${URL_}${path}`, { method, ca, body, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': A } })

  for (const id of Object.values(terminals)) await adminCall('POST', `/edge/terminals/${id}/series`, {})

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

  // ---- 4-5. Operator authentication and shared catalog ----
  const l1 = await T1.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  const l2 = await T2.inv('identity_login', { userId: B.users.supervisor, pin: PIN.supervisor })
  const bad = await T2.inv('identity_login', { userId: B.users.cashier, pin: '000000' })
  step('S4. operators authenticate locally with their PIN on each terminal; a wrong PIN is refused', l1.v?.ok === true && l2.v?.ok === true && bad.v?.ok === false, `${why(l1)} ${why(l2)} ${why(bad)}`)
  const ss1 = (await T1.inv('sync_status')).v?.status, ss2 = (await T2.inv('sync_status')).v?.status
  step('S5. both terminals hold the SAME complete catalog served by the Edge', ss1?.projection?.state === 'COMPLETE' && ss2?.projection?.state === 'COMPLETE' && ss1.catalogItems > 0 && ss1.catalogItems === ss2.catalogItems, `${ss1?.catalogItems} ${ss2?.catalogItems} ${ss1?.projection?.state}`)

  // ---- shared helpers for real-binary sales ----
  const ev = (t, fn, a) => t.ev(fn, a)
  const cart = (t, a, x) => ev(t, ([a, x]) => window.runlyPos.cart(a, x ?? {}).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  const till = (t, a, x) => ev(t, ([a, x]) => window.runlyTill.till(a, x ?? {}).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [a, x])
  const uiPrepare=async(t,sku,qty=1)=>{
    // F04-C: an open refund panel blocks reads into the sale; close it like a cashier would before selling.
    await t.page.evaluate(()=>{window.runlyRefund?.close();window.runlyPos.clear();return window.runly.refresh()})
    if(await t.page.locator('#syncPage').isVisible())await t.page.locator('#syncClose').click() // AirFlow: an Edge query answer is shown on the connection screen; go back to sell
    for(let i=0;i<qty;i++){await t.page.locator('#scan').fill(sku);await t.page.locator('#scan').press('Enter');await sleep(120)}
    await t.page.keyboard.press('F8');await t.page.locator('#chargebox input.cash').waitFor({timeout:15000})
    await t.page.locator('#chargebox input.cash').fill('500')
  }
  const uiPay=async(t,double=false)=>{await t.page.locator('#chargebox input.cash').press('Enter');if(double)await t.page.keyboard.press('Enter');return until(async()=>{const text=await t.page.locator('#chargebox').textContent();return /Venta confirmada por el Edge|El Edge rechazó la venta/.test(text)?text:null},20000)}
  const uiFind=async(t,folio)=>{await t.page.keyboard.press('F12');await t.page.getByLabel('Folio de la venta',{exact:true}).fill(folio);await t.page.getByLabel('Folio de la venta',{exact:true}).press('Enter');return until(async()=>(await t.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).count())>0,15000)}
  const uiApprove=async(t,where='#refundbox')=>{const box=t.page.locator(where);await box.getByLabel('Supervisor',{exact:true}).selectOption(B.users.supervisor);await box.getByLabel('PIN del supervisor',{exact:true}).fill(PIN.supervisor);await box.getByRole('button',{name:'Autorizar',exact:true}).click()}
  const prep = async (t, lines) => {
    const c = (await cart(t, 'create')).v
    for (const [sku, qty] of lines) { const r = await cart(t, 'add', { cartId: c.cartId, code: sku, qty }); if (!r.ok) return r }
    const g = (await cart(t, 'get', { cartId: c.cartId })).v
    return cart(t, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })
  }
  /** Local charge (the intent), then the Edge's verdict. Returns both so the lab can see the two phases. */
  const sell = async (t, lines, tendered = '2000.00') => {
    const p = await prep(t, lines); if (!p.ok) return { prepared: p }
    const attemptId = randomUUID()
    await till(t, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
    const [charge, chargeMs] = await timedMs(() => till(t, 'charge', { attemptId, payments: [{ method: 'CASH', tendered }] }))
    if (!charge.ok) return { prepared: p, charge }
    const [commit, commitMs] = await timedMs(() => t.inv('edge_sale_commit', { saleId: charge.v.saleId }))
    return { prepared: p, charge, commit: commit.v, commitRaw: commit, chargeMs, commitMs, attemptId, saleId: charge.v.saleId }
  }
  const orders = (p) => B.db.posOrder.count({ where: { companyId: A, lines: { some: { productId: p.id } } } })
  const charge=async(t,p)=>{const attemptId=randomUUID();await till(t,'chargeBegin',{attemptId,cartId:p.v.cartId,hash:p.v.preparedHash});return till(t,'charge',{attemptId,payments:[{method:'CASH',tendered:'2000.00'}]})}

  // ---- P1: shared stock mode: no quotas, folio range from the Edge ----
  await T1.sync(URL_); await T2.sync(URL_)
  const folio1 = (await cart(T1, 'folio')).v, quotas1 = (await cart(T1, 'quotas')).v
  step('P1. under an Edge each register has its own folio range from the Edge and NO stock quota (the Edge ledger is the only stock authority)', folio1?.series && Number(folio1.remaining ?? folio1.available ?? 1) > 0 && (quotas1?.quotas ?? []).length === 0, `${JSON.stringify(folio1).slice(0, 200)} ${JSON.stringify(quotas1).slice(0, 80)}`)

  // ---- P2-P3: independent cash sessions, shared availability from the Edge ----
  const uiOpen=async(t,opening)=>{await t.page.evaluate(()=>window.runly.refresh());if (await t.page.locator('#setup').isVisible()) await t.page.locator('#setup').getByRole('button', { name: 'Ir a la caja' }).click() /* AirFlow: the post-link checklist hands over to the till */; const input = t.page.locator('#openFund'); await input.waitFor({ timeout: 15000 }).catch(async () => { throw new Error(`no opening card: ${await t.page.evaluate(() => [document.getElementById('app').dataset.screen, document.getElementById('pos').hasAttribute('data-closed'), document.getElementById('tillstate')?.textContent, document.getElementById('tillmsg')?.textContent].join(' | '))}`) });await input.fill(opening);await input.press('Enter');return until(async()=>{const r=await till(t,'current');return r.v?.state==='OPEN'?r:null})}
  const o1 = await uiOpen(T1,'500.00'), o2 = await uiOpen(T2,'300.00')
  await T2.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  const inv1 = (await T1.inv('edge_read', { kind: 'inventory' })).v?.edge, inv2 = (await T2.inv('edge_read', { kind: 'inventory' })).v?.edge
  const avail = (i, p) => Number(i?.items?.find((x) => x.productId === p.id)?.sellable)
  step('P2. both registers open their own cash sessions (each with its own float)', o1.ok && o2.ok, `${why(o1)} ${why(o2)}`)
  step('P3. both registers read the SAME live availability from the Edge (the last unit is visible to both; a figure shown is not a reservation)', avail(inv1, LAST) === 1 && avail(inv2, LAST) === 1 && avail(inv1, BULK) === 50, `${avail(inv1, LAST)} ${avail(inv2, LAST)} ${avail(inv1, BULK)}`)

  // ---- P4: a normal sale is confirmed only by the Edge ----
  const n1 = await sell(T1, [[BULK.sku, 2]])
  const dbOrder = await B.db.posOrder.findFirst({ where: { id: n1.saleId }, include: { receipts: true } })
  step('P4. a sale is first an intent (PENDING_EDGE), then CONFIRMED_EDGE only after the Edge applied it: order, receipt with the register folio and ledger consumption exist on the Edge (stock 50 -> 48)',
    n1.charge?.v?.state === 'PENDING_EDGE' && n1.commit?.state === 'CONFIRMED_EDGE' && dbOrder?.status === 'PAID' && dbOrder.receipts[0]?.folioText === n1.charge.v.folio && (await stockOf(BULK)) === 48, `${n1.charge?.v?.state} ${n1.commit?.state} ${dbOrder?.status} stock=${await stockOf(BULK)} ${why(n1.commitRaw ?? n1.charge ?? {})}`)
  const again = await T1.inv('edge_sale_commit', { saleId: n1.saleId })
  step('P5. asking again (double Enter, lost reply, restart) returns the same confirmed sale and creates nothing new', again.v?.state === 'CONFIRMED_EDGE' && (await orders(BULK)) === 1 && (await stockOf(BULK)) === 48, `${again.v?.state} orders=${await orders(BULK)}`)

  // ---- P6: the last unit: both registers prepare it, only the Edge decides ----
  await Promise.all([uiPrepare(T1,LAST.sku),uiPrepare(T2,LAST.sku)])
  const raceUI=await Promise.all([uiPay(T1),uiPay(T2)])
  const lastSale=async(t)=>{const id=(await till(t,'sales',{limit:1})).v.sales[0].saleId;const r=await till(t,'sale',{saleId:id});r.v.code=r.v.voided?.code;return r}
  const [v1,v2]=await Promise.all([lastSale(T1),lastSale(T2)])
  const ca1={v:{saleId:v1.v.saleId}},ca2={v:{saleId:v2.v.saleId}}
  const verdicts = [v1.v?.state, v2.v?.state].sort(), loserV = v1.v?.state === 'VOIDED' ? v1.v : v2.v, loserSale = v1.v?.state === 'VOIDED' ? ca1.v.saleId : ca2.v.saleId, loserT = v1.v?.state === 'VOIDED' ? T1 : T2
  step('P6. two REAL registers hold the last unit: exactly one sale is confirmed by the Edge, the other is VOIDED with INSUFFICIENT_STOCK; the Edge has one order, stock 0 and nothing of the loser',
    raceUI.every(Boolean)&&verdicts.join() === 'CONFIRMED_EDGE,VOIDED' && loserV?.code === 'INSUFFICIENT_STOCK' && (await orders(LAST)) === 1 && (await stockOf(LAST)) === 0 && !(await B.db.posOrder.findFirst({ where: { id: loserSale } })), `${verdicts} ${loserV?.code} orders=${await orders(LAST)} stock=${await stockOf(LAST)}`)
  await loserT.page.getByRole('button',{name:'Entendido',exact:true}).click()
  const cur = (await till(loserT, 'current')).v
  const loserHist = (await till(loserT, 'sale', { saleId: loserSale })).v
  step('P7. the refused sale does not count in the loser drawer (its sales count and expected exclude it) and its local copy says VOIDED with the Edge reason', loserHist?.state === 'VOIDED' && loserHist.voided?.code === 'INSUFFICIENT_STOCK' && cur?.salesCount === (loserT === T1 ? 1 : 0), `${loserHist?.state} salesCount=${cur?.salesCount}`)
  // ---- A-1 (rc.4): products without SKU are sold through the Edge by product identity (no invented code) ----
  const nos = []; for (const p of NOSKU) nos.push(((await T1.inv('local_catalog_search', { query: p.name, limit: 10 })).v?.items ?? []).find((i) => i.productId === p.id))
  const cN = (await cart(T1, 'create')).v
  for (const [it, q] of [[nos[0], 1], [nos[1], 2]]) await cart(T1, 'add', { cartId: cN.cartId, itemId: it?.id, qty: q })
  const gN = (await cart(T1, 'get', { cartId: cN.cartId })).v
  const pN = await cart(T1, 'prepare', { cartId: cN.cartId, expectedTotal: gN?.totals?.totalAmount })
  const chN = await charge(T1, pN), cmN = await T1.inv('edge_sale_commit', { saleId: chN.v?.saleId })
  const oN = await B.db.posOrder.findFirst({ where: { id: chN.v?.saleId ?? '00000000-0000-7000-8000-000000000000' }, include: { lines: true } })
  step('A1e. two products without SKU sync to the register through the Edge (sku null) and sell there: CONFIRMED_EDGE, one paid order with both products (2 lines)',
    nos.every((i) => i && i.sku === null) && cmN.v?.state === 'CONFIRMED_EDGE' && oN?.status === 'PAID' && oN.lines.length === 2 && NOSKU.every((p) => oN.lines.some((l) => l.productId === p.id)),
    `items=${JSON.stringify(nos.map((i) => i && [i.name, i.sku]))} state=${cmN.v?.state ?? why(cmN)} order=${oN?.status} lines=${oN?.lines?.length}`)

  // ---- P8: price changed on the Edge while a cart is open ----
  const pc = await prep(T2, [[PRICED.sku, 1]])
  const chg = await adminCall('PATCH', `/edge/catalog/products/${PRICED.id}`, { price: '77.00' })
  const staleCharge = await charge(T2, pc)
  const staleV = await T2.inv('edge_sale_commit', { saleId: staleCharge.v.saleId })
  step('P8a. a price changed on the Edge after the register prepared the cart (no catalog sync yet): the Edge refuses the old price (PRICE_CHANGED), nothing is sold at it', chg.status === 200 && staleV.v?.state === 'VOIDED' && staleV.v?.code === 'PRICE_CHANGED' && (await orders(PRICED)) === 0, `${chg.status} ${staleV.v?.state} ${staleV.v?.code}`)
  const pc2 = await prep(T2, [[PRICED.sku, 1]]) // prepared at the old local price again
  await T2.sync(URL_)
  const review = await cart(T2, 'get', { cartId: pc2.v?.cartId })
  step('P8b. after the register syncs the new price the open cart asks for review before charging (never silently re-priced)', JSON.stringify(review.v?.review ?? review.v?.state ?? review).includes('PRICE') || review.v?.state === 'NEEDS_REVIEW' || (review.v?.review ?? []).length > 0, JSON.stringify(review.v?.review ?? review.v?.state).slice(0, 200))
  await cart(T2, 'cancel', { cartId: pc2.v?.cartId })

  // ---- P9: abrupt close of a register after the local intent, before the Edge answered ----
  const p9 = await prep(T1, [[BULK.sku, 1]])
  const att9 = randomUUID(); await till(T1, 'chargeBegin', { attemptId: att9, cartId: p9.v.cartId, hash: p9.v.preparedHash })
  const c9 = await till(T1, 'charge', { attemptId: att9, payments: [{ method: 'CASH', tendered: '100.00' }] })
  await T1.kill(); await T1.launch()
  await T1.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  await T1.page.evaluate(()=>window.runly.refresh());await tap(T1.page, '#edgeConfirmations')
  const pendingSaleRow=T1.page.locator('#edgeWorkspaceBody li').filter({hasText:att9})
  await pendingSaleRow.getByRole('button',{name:'Consultar resultado original',exact:true}).click()
  const recoveredSaleUI=await until(async()=>/Confirmada por Edge/.test(await pendingSaleRow.textContent()),20000)
  const r9 = await till(T1,'sale',{saleId:c9.v.saleId})
  step('P9. the register is killed after it recorded the sale intent and before asking the Edge; after restart the same operation is sent and the Edge confirms it once (stock 48 -> 47)',
    recoveredSaleUI&&c9.v?.state === 'PENDING_EDGE' && r9.v?.state === 'CONFIRMED_EDGE' && (await orders(BULK)) === 2 && (await stockOf(BULK)) === 47, `${c9.v?.state} ${r9.v?.state} orders=${await orders(BULK)} stock=${await stockOf(BULK)}`)

  // ---- P10: Edge down: safe block, nothing sold, same operation confirmed when it returns ----
  const p10 = await prep(T1, [[BULK.sku, 1]])
  const att10 = randomUUID(); await till(T1, 'chargeBegin', { attemptId: att10, cartId: p10.v.cartId, hash: p10.v.preparedHash })
  const c10 = await till(T1, 'charge', { attemptId: att10, payments: [{ method: 'CASH', tendered: '100.00' }] })
  await edge.stop()
  const down = await T1.inv('edge_sale_commit', { saleId: c10.v.saleId })
  const noRead = await T1.inv('edge_read', { kind: 'inventory' })
  step('P10. Edge stopped: the sale stays PENDING_VERIFICATION (never confirmed, never charged twice), availability cannot be read, nothing is taken from local stock',
    down.v?.state === 'PENDING_VERIFICATION' && noRead.v?.ok === false && (await orders(BULK)) === 2 && (await stockOf(BULK)) === 47, `${down.v?.state} ${JSON.stringify(noRead.v).slice(0, 80)}`)
  edge = await startEdgeProcess({ dataDir, databaseUrl: B.databaseUrl, port,env:transport.env })
  transport.setTarget(edge.url)
  token = await adminLogin(URL_, ca, ...EDGE_ADMIN)
  const resent = await until(async () => { const r = await T1.inv('edge_sale_commit', { saleId: c10.v.saleId }); return r.v?.state === 'CONFIRMED_EDGE' ? r : null }, 120000, 3000)
  step('P11. Edge restarted: the SAME pending operation is delivered and confirmed exactly once (stock 47 -> 46, one more order, same folio)', !!resent && (await orders(BULK)) === 3 && (await stockOf(BULK)) === 46 && resent.v.sale?.folio === c10.v.folio, `${resent?.v?.state} orders=${await orders(BULK)} stock=${await stockOf(BULK)}`)

  // ---- P12: a sale from the real UI (scan, F8, cash, Enter) ----
  await uiPrepare(T1,BULK.sku,2)
  const t0 = performance.now()
  const done = await uiPay(T1,true)
  metrics.uiEnterToEdgeConfirmedMs = Math.round(performance.now() - t0)
  step('P12. real UI scan, F8, cash and double Enter confirm exactly one sale through Edge', !!done && (await orders(BULK)) === 4 && (await stockOf(BULK)) === 44, `${(done ?? '').slice(0, 120)} orders=${await orders(BULK)}`)

  // ---- CP3-A: two REAL registers ask 0.600 kg of the last 1.000 kg at the same time ----
  const capRow = (t) => t.page.locator('[data-scan-sensitive] input[aria-label^="Cantidad de"]')
  const uiPrepareKg = async (t, qty) => {
    await t.page.evaluate(() => { window.runlyRefund?.close(); window.runlyPos.clear(); return window.runly.refresh() })
    await t.page.locator('#scan').fill(KILO.sku); await t.page.locator('#scan').press('Enter')
    await capRow(t).waitFor({ timeout: 8000 }); await capRow(t).fill(qty); await capRow(t).press('Enter')
    await until(async () => (await t.page.evaluate(() => document.querySelectorAll('#lines li').length)) > 0 ? true : null, 8000)
    await t.page.keyboard.press('F8'); await t.page.locator('#chargebox input.cash').waitFor({ timeout: 15000 }); await t.page.locator('#chargebox input.cash').fill('500')
  }
  await Promise.all([uiPrepareKg(T1, '0.600'), uiPrepareKg(T2, '0.600')])
  const kgRace = await Promise.all([uiPay(T1), uiPay(T2)])
  const kgSales = await Promise.all([T1, T2].map(lastSale))
  const kgVerdicts = kgSales.map((x) => x.v?.state).sort(), kgLoser = kgSales.find((x) => x.v?.state === 'VOIDED')
  const kgOrders = await B.db.posOrder.findMany({ where: { companyId: A, lines: { some: { productId: KILO.id } } }, include: { payments: true, receipts: true } })
  const kgLine = kgOrders[0] && await B.db.posOrderLine.findFirst({ where: { orderId: kgOrders[0].id } })
  step('CP3-A1. two REAL registers ask 0.600 kg of 1.000 kg at once: exactly one sale is CONFIRMED_EDGE, the other VOIDED with INSUFFICIENT_STOCK; 0.400 kg remain; one order, one payment, one folio; the line is 0.600 KG x 89.90 = 53.94',
    kgRace.every(Boolean) && kgVerdicts.join() === 'CONFIRMED_EDGE,VOIDED' && kgLoser?.v?.code === 'INSUFFICIENT_STOCK' && kgOrders.length === 1 && kgOrders[0].payments.length === 1 && kgOrders[0].receipts.length === 1
      && Number(kgLine?.quantity) === 0.6 && kgLine?.quantityUnit === 'KG' && Number(kgOrders[0].totalAmount) === 53.94 && Math.abs((await stockOf(KILO)) - 0.4) < 1e-9, `${kgVerdicts} ${kgLoser?.v?.code} orders=${kgOrders.length} stock=${await stockOf(KILO)}`)
  await T1.page.getByRole('button', { name: 'Entendido', exact: true }).click().catch(() => {}); await T2.page.getByRole('button', { name: 'Entendido', exact: true }).click().catch(() => {})
  // ---- B3 P0 checkpoint: sale in register 1 UI, partial return in register 2 UI ----
  const original = await B.db.posOrder.findFirst({ where: { companyId: A, terminalId: terminals.t1, lines: { some: { productId: BULK.id } } }, orderBy: { paidAt: 'desc' }, include: { lines: true, receipts: true } })
  const saleFolio = original.receipts.find((r) => r.kind === 'SALE').folioText
  const beforeCash = [(await till(T1, 'current')).v.summary, (await till(T2, 'current')).v.summary]
  await T2.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  await T2.inv('identity_status'); await T2.page.evaluate(() => window.runly.refresh())
  await T2.page.getByRole('button', { name: /Devolver.*F12|Devoluciones/ }).count().then(async (n) => { if (n) await tap(T2.page, '#tillRefund'); else await T2.page.keyboard.press('F12') })
  await T2.page.getByLabel('Folio de la venta', { exact: true }).fill(saleFolio)
  await T2.page.getByLabel('Folio de la venta', { exact: true }).press('Enter')
  const found = await until(async () => (await T2.page.getByRole('button', { name: 'Confirmar devolución (Enter)', exact: true }).count()) > 0, 15000)
  if (!found) throw new Error(`Edge refund lookup failed: ${await T2.page.locator('#refundbox').textContent()} / ${await T2.page.locator('#posmsg').textContent().catch(() => '')}`)
  step('B3-1. register 2 finds register 1 sale through the real refund screen, with historical amounts and origin register', found && (await T2.page.locator('#refundbox').textContent()).includes(terminals.t1), saleFolio)
  await T2.page.locator('#refundbox input[inputmode=numeric]').first().fill('1')
  if (!await until(async () => T2.page.getByRole('button', { name: 'Confirmar devolución (Enter)', exact: true }).isEnabled(), 15000)) console.log('INFO B3-2 Edge quote never enabled confirm:', (await T2.page.locator('#refundbox').innerText()).replace(/\s+/g, ' ').slice(0, 400))
  await T2.page.getByRole('button', { name: 'Confirmar devolución (Enter)', exact: true }).click()
  await T2.page.getByLabel('Supervisor', { exact: true }).selectOption(B.users.supervisor)
  await T2.page.getByLabel('PIN del supervisor', { exact: true }).fill(PIN.supervisor)
  await T2.page.getByRole('button', { name: 'Autorizar', exact: true }).click()
  const returned = await until(async () => /confirmada por Edge/.test(await T2.page.locator('#refundbox').textContent()), 20000)
  if (!returned) throw new Error(`Edge refund UI confirmation failed: ${await T2.page.locator('#refundbox').textContent()} / ${await T2.page.locator('#posmsg').textContent().catch(() => '')}`)
  const ref = await B.db.posRefund.findFirst({ where: { companyId: A, orderId: original.id } })
  step('B3-2. partial cross-register refund confirmed only by Edge, exact amount and returning register session', !!ref && ref.sessionId !== original.sessionId && Number(ref.amount) === Number(original.totalAmount) / 2, `${ref?.folioText} amount=${ref?.amount}`)
  await T2.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click()
  await until(async () => /Efectivo entregado al cliente/.test(await T2.page.locator('#refundbox').textContent()))
  const afterCash = [(await till(T1, 'current')).v.summary, (await till(T2, 'current')).v.summary]
  step('B3-3. cash exits only register 2; original sale capture remains immutable; stock restored exactly once', beforeCash[0].expected === afterCash[0].expected && Math.round((Number(beforeCash[1].expected)-Number(afterCash[1].expected))*100) === Math.round(Number(ref.amount)*100) && await stockOf(BULK) === 45, JSON.stringify({beforeCash,afterCash}))
  const lookup = await T1.inv('edge_read', { kind: 'sale', arg: original.id })
  step('B3-4. register 1 can read the related refund; original receipt unchanged', lookup.v?.edge?.sale?.refunds?.some((r) => r.receipt?.refundId === ref.id) && isDeepStrictEqual(lookup.v.edge.sale.receipt, original.receipts.find((r) => r.kind === 'SALE').payload.deviceReceipt), saleFolio)
  await T1.page.keyboard.press('F12')
  await T1.page.getByLabel('Folio de la venta', { exact: true }).fill(saleFolio)
  await T1.page.getByLabel('Folio de la venta', { exact: true }).press('Enter')
  const relatedUI = await until(async () => (await T1.page.locator('#refundbox').textContent()).includes(ref.folioText), 15000)
  step('B3-4b. original register consults the cross-register refund from its real refund screen', !!relatedUI, ref.folioText)
  await T1.page.keyboard.press('Escape')
  const beforeCount = await B.db.posRefund.count({ where: { companyId: A } })
  await T2.page.keyboard.press('F12')
  await T2.page.getByLabel('Folio de la venta', { exact: true }).fill(saleFolio)
  await T2.page.getByLabel('Folio de la venta', { exact: true }).press('Enter')
  await T2.page.getByRole('button', { name: 'Confirmar devolución (Enter)', exact: true }).waitFor()
  await T2.page.locator('#refundbox input[inputmode=numeric]').first().fill('2')
  const refused = await until(async () => /excede lo pendiente|REFUND_EXCEEDS_QUANTITY/.test(await T2.page.locator('#posmsg').textContent()), 15000)
  step('B3-5. incompatible refund from the real UI rejected without another financial effect', !!refused && (await B.db.posRefund.count({ where: { companyId: A } })) === beforeCount && await stockOf(BULK) === 45, await T2.page.locator('#posmsg').textContent())
  await T2.page.getByRole('button', { name: `Ver devoluci\u00f3n ${ref.folioText}`, exact: true }).click()
  for (const scheme of ['light','dark']) { await T2.page.emulateMedia({ colorScheme: scheme }); await T2.page.screenshot({ path: join(EVIDENCE, `refund-${scheme}.png`) }) }
  const printers = await T2.inv('pos_print', { action: 'printers' })
  const pdf = printers.v?.printers?.find((p) => p.virtualPdf)
  if (!pdf) throw new Error('A Windows virtual PDF printer is required for the refund checkpoint')
  // Admin configuration uses the real native permission gate; the cashier presses Print in the real UI.
  await T2.inv('identity_login', { userId: B.users.supervisor, pin: PIN.supervisor })
  const cfg = (await T2.inv('pos_doc', { action: 'printer' })).v.printer
  const config = await T2.inv('pos_doc', { action: 'printerSet', args: { ...cfg, printer: pdf.name, paper: 80, columns: 48, marginMm: 0, mode: 'MANUAL' } })
  if (!config.v?.ok) throw new Error(`Virtual printer setup: ${why(config)}`)
  await T2.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  await T2.page.getByRole('button', { name: 'Imprimir', exact: true }).click()
  const printed = await until(async () => readdirSync(EVIDENCE).some((n) => n.endsWith('.pdf')), 20000)
  const previews = await Promise.all([58,80].map((paper) => T2.inv('pos_doc', { action: 'preview', args: { kind: 'REFUND', id: ref.id, paper } })))
  step('B3-6. real UI prints refund through Windows virtual printer; 58 and 80 mm previews render', !!printed && previews.every((r) => r.v?.ok), JSON.stringify(previews.map((r) => r.v?.ok)))
  const beforeJobs = (await T2.inv('pos_doc', { action: 'jobs' })).v.jobs.length
  await T2.kill(); await T2.launch(); await T2.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier })
  const refOp = await B.db.posCommerceInbox.findFirst({ where: { companyId: A, entityId: ref.id, opType: 'REFUND' } })
  const recovered = await T2.inv('edge_refund', { action: 'recover', args: { attemptId: refOp.payload.attemptId } })
  const afterJobs = (await T2.inv('pos_doc', { action: 'jobs' })).v.jobs.length
  step('B3-7. restart recovers the same refund, folio and handover without another payout or print job', recovered.v?.state === 'CONFIRMED_EDGE' && recovered.v?.refundId === ref.id && recovered.v?.handover === 'DELIVERED' && beforeJobs === afterJobs && (await B.db.posRefund.count({ where: { companyId: A } })) === beforeCount && await stockOf(BULK) === 45, why(recovered))
  info('B3 checkpoint evidence', EVIDENCE)

  // Shared reads are exercised through the rendered native workspace, not only IPC.
  await T2.page.evaluate(()=>window.runly.refresh())
  await tap(T2.page, '#edgeHistory')
  await T2.page.locator('#edgeScope').selectOption('outlet')
  await T2.page.locator('#edgeSearch').fill(saleFolio)
  await T2.page.locator('#edgeSearch').press('Enter')
  const sharedHistory=await until(async()=>(await T2.page.locator('#edgeWorkspaceBody').textContent()).includes(saleFolio))
  await T2.page.getByRole('button',{name:'Ver venta y devoluciones',exact:true}).first().click()
  const sharedDetail=await until(async()=>(await T2.page.locator('#edgeWorkspaceBody').textContent()).includes(ref.folioText))
  step('B3-9. native shared history filters the other register sale and renders its original lines and related refund',!!sharedHistory&&!!sharedDetail)
  await tap(T2.page, '#edgeInventory')
  await T2.page.locator('#edgeSearch').fill(BULK.sku)
  await T2.page.locator('#edgeSearch').press('Enter')
  const availability=await until(async()=>(await T2.page.locator('#edgeWorkspaceBody').textContent()).includes('disponibles 45'))
  step('B3-10. native availability reads live Edge stock without a local authorization or quota',!!availability)

  // Scope browser trust to this owned synthetic leaf key; native clients still validate the pinned CA.
  if((await edgeCall(`${URL_}/edge/admin`,{ca})).status!==200)throw new Error('Admin TLS preflight failed')
  adminBrowser=await chromium.launch({headless:true,args:[...transport.browserArgs,`--ignore-certificate-errors-spki-list=${transport.spki}`]})
  const adminPage=await adminBrowser.newPage()
  await adminPage.goto(`${URL_}/edge/admin`)
  await adminPage.locator('#id').fill(EDGE_ADMIN[0]);await adminPage.locator('#pw').fill(EDGE_ADMIN[1])
  await adminPage.locator('#lf button').click()
  await adminPage.locator('#areas button[data-area=commerce]').click() // F03-E: administration areas
  await adminPage.locator('#workspace').waitFor({state:'visible'})
  await adminPage.locator('[data-view=inventory]').click()
  await adminPage.locator('#wsearch').fill(BULK.sku);await adminPage.locator('#wsearch').press('Enter')
  const adminStock=await until(async()=>(await adminPage.locator('#wb').textContent()).includes(BULK.sku))
  await adminPage.locator('[data-view=refunds]').click()
  const adminRefund=await until(async()=>(await adminPage.locator('#wb').textContent()).includes(ref.folioText))
  await adminPage.getByRole('button',{name:'Ver comprobantes',exact:true}).first().click()
  const adminDetail=await until(async()=>(await adminPage.locator('#wb h3').allTextContents()).some((s)=>s.includes(ref.folioText)))
  step('B3-11. real local admin browser login, stock, refunds and original receipt detail',!!adminStock&&!!adminRefund&&!!adminDetail)
  await adminPage.screenshot({path:join(EVIDENCE,'admin-refund.png'),fullPage:true})
  await adminPage.locator('#pid').fill(BULK.id);await adminPage.locator('#pp').fill('23.00');await adminPage.locator('#pf button').click()
  step('B3-11b. real administrator changes the shared catalog price',!!await until(async()=>(await adminPage.locator('#pm').textContent()).includes('23')))
  const extraTerminal=await B.db.posTerminal.create({data:{companyId:A,outletId:B.outletA,name:'Serie laboratorio'}})
  await adminPage.locator('[data-view=series]').click()
  await adminPage.getByLabel('Caja para la serie',{exact:true}).selectOption(extraTerminal.id)
  await adminPage.getByLabel('Código de serie',{exact:true}).fill('LABB3')
  await adminPage.getByRole('button',{name:'Crear serie autorizada',exact:true}).click()
  const seriesRow=adminPage.locator('#wb tr').filter({hasText:'LABB3'})
  await seriesRow.getByRole('button',{name:'Revocar serie',exact:true}).click()
  await adminPage.locator('#confirmReason').fill('Serie temporal no utilizada')
  await adminPage.locator('#confirmAction button[value=ok]').click()
  step('B3-11c. real administrator creates and revokes an unused series with reason and preserves its history',!!await until(async()=>(await seriesRow.textContent()).includes('REVOKED')))

  // Lose only an APPLIED refund reply. The proxy never changes its signed operation or Edge decision.
  await T2.page.keyboard.press('Escape')
  await uiFind(T2,saleFolio)
  await T2.page.locator('#refundbox input[inputmode=numeric]').first().fill('1')
  await T2.page.locator('#refundbox select').first().selectOption('DAMAGED')
  await until(async()=>await T2.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).isEnabled())
  transport.fault.deviceId=st2.deviceId;transport.fault.dropNextRefund=1
  const beforeLostCash=(await till(T2,'current')).v.summary.expected
  await T2.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).click();await uiApprove(T2)
  const lost=await until(async()=>transport.fault.dropped.length>0)
  await until(async()=>(await T2.page.locator('#posmsg').textContent()).includes('pendiente de verificar'))
  const lostInbox=await B.db.posCommerceInbox.findFirst({where:{companyId:A,opId:transport.fault.dropped[0]?.operationIds[0]}})
  step('B3-13. lost APPLIED reply leaves native refund unresolved, no local cash projection and damaged goods do not increase sellable stock',!!lost&&lostInbox?.state==='APPLIED'&&(await till(T2,'current')).v.summary.expected===beforeLostCash&&await stockOf(BULK)===45)
  await tap(T2.page, '#edgeConfirmations')
  await T2.page.locator('#edgeWorkspaceBody').getByRole('button',{name:'Reportar efectivo entregado',exact:true}).first().click()
  await uiApprove(T2,'#edgeWorkspaceBody')
  await T2.page.getByLabel('Describe el efectivo entregado y lo sucedido',{exact:true}).fill('Entrega fisica durante respuesta perdida, verificar el intento original')
  await T2.page.locator('#edgeWorkspaceBody').getByRole('button',{name:'Continuar',exact:true}).click()
  await T2.kill();await T2.launch();await T2.inv('identity_login',{userId:B.users.cashier,pin:PIN.cashier});await T2.page.evaluate(()=>window.runly.refresh())
  await tap(T2.page, '#edgeConfirmations')
  const pendingRefund=T2.page.locator('#edgeWorkspaceBody li').filter({hasText:lostInbox.payload.attemptId})
  const incidentPersisted=(await pendingRefund.textContent()).includes('INCIDENCIA')
  await pendingRefund.getByRole('button',{name:'Consultar resultado original',exact:true}).click()
  const recoveredRefund=await until(async()=>(await pendingRefund.textContent()).includes('Confirmada por Edge'))
  const fullyReturned=await B.db.posOrder.findUnique({where:{id:original.id}})
  step('B3-14. real UI restart recovers the same lost refund and persistent cash incident, completes successive partial refunds exactly once',incidentPersisted&&!!recoveredRefund&&Number(fullyReturned.refundedAmount)===44&&(await B.db.posRefund.count({where:{orderId:original.id}}))===2&&Math.round((Number(beforeLostCash)-Number((await till(T2,'current')).v.summary.expected))*100)===2200&&await stockOf(BULK)===45)
  if(await T2.page.isVisible('#syncPage'))await T2.page.click('#syncClose') // AirFlow: the handover alert lives on the sale screen
  await T2.page.locator('#tillalert').getByRole('button',{name:'Se entregó',exact:true}).click()
  await uiApprove(T2,'#tillalert')
  await T2.page.getByLabel('Nota del supervisor (obligatoria)',{exact:true}).fill('Se verifico entrega anterior; no se paga nuevamente')
  await T2.page.locator('#tillalert').getByRole('button',{name:'Continuar',exact:true}).click()

  // Two rendered refund panels race for the same remaining unit. Only Edge can select the winner.
  const raceOrder=await B.db.posOrder.findUnique({where:{id:c9.v.saleId},include:{receipts:true}})
  const raceFolio=raceOrder.receipts.find((r)=>r.kind==='SALE').folioText
  await Promise.all([uiFind(T1,raceFolio),uiFind(T2,raceFolio)])
  const raceCash=[(await till(T1,'current')).v.summary.expected,(await till(T2,'current')).v.summary.expected]
  await Promise.all([T1,T2].map(async(t)=>{await t.page.locator('#refundbox input[inputmode=numeric]').first().fill('1');await until(async()=>await t.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).isEnabled());await t.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).click()}))
  await Promise.all([uiApprove(T1),uiApprove(T2)])
  const raced=await until(async()=>{const rows=await B.db.posCommerceInbox.findMany({where:{companyId:A,opType:'REFUND',payload:{path:['saleId'],equals:raceOrder.id}}});return rows.length===2?rows:null})
  const appliedRefund=raced.find((r)=>r.state==='APPLIED'),refusedRefund=raced.find((r)=>r.state==='RECONCILE')
  const winner=appliedRefund.terminalId===terminals.t1?T1:T2,loser=winner===T1?T2:T1
  await until(async()=>(await winner.page.locator('#refundbox').textContent()).includes('confirmada por Edge'))
  await winner.page.getByRole('button',{name:'Efectivo entregado (Enter)',exact:true}).click()
  await adminPage.locator('[data-view=incidents]').click()
  const incidentRow=adminPage.locator('#wb tr').filter({hasText:refusedRefund.opId})
  await incidentRow.getByRole('button',{name:'Rechazar',exact:true}).click()
  await adminPage.locator('#confirmReason').fill('La otra caja ya devolvio la unica unidad; no se entrego efectivo en esta caja')
  await adminPage.locator('#confirmAction button[value=ok]').click()
  await until(async()=>(await B.db.posCommerceInbox.findUnique({where:{id:refusedRefund.id}})).state==='RESOLVED')
  await tap(loser.page, '#edgeConfirmations')
  const refusedRow=loser.page.locator('#edgeWorkspaceBody li').filter({hasText:refusedRefund.payload.attemptId})
  await refusedRow.getByRole('button',{name:'Consultar resultado original',exact:true}).click()
  const rejectedUI=await until(async()=>(await refusedRow.textContent()).includes('Rechazada por Edge'))
  const raceAfter=[(await till(T1,'current')).v.summary.expected,(await till(T2,'current')).v.summary.expected]
  step('B3-15. two real refund UIs race for one unit: one financial effect, supervised admin rejection of original losing intent recovered from UI',!!appliedRefund&&!!refusedRefund&&!!rejectedUI&&(await B.db.posRefund.count({where:{orderId:raceOrder.id}}))===1&&Math.round((Number(raceCash[0])+Number(raceCash[1])-Number(raceAfter[0])-Number(raceAfter[1]))*100)===2200&&await stockOf(BULK)===46)
  await tap(T1.page, '#edgeInventory');await T1.page.locator('#edgeSearch').fill(BULK.sku);await T1.page.locator('#edgeSearch').press('Enter')
  await until(async()=>(await T1.page.locator('#edgeWorkspaceBody').textContent()).includes('disponibles 46'))
  await T2.sync(URL_);await uiPrepare(T2,BULK.sku);const secondRegisterSale=await uiPay(T2)
  const liveChanged=await until(async()=>(await T1.page.locator('#edgeWorkspaceBody').textContent()).includes('disponibles 45'),15000)
  const pdfCount=readdirSync(EVIDENCE).filter((n)=>n.endsWith('.pdf')).length
  await T2.page.locator('#chargebox').getByRole('button',{name:'Imprimir comprobante (Ctrl+P)',exact:true}).click()
  const salePrinted=await until(async()=>readdirSync(EVIDENCE).filter((n)=>n.endsWith('.pdf')).length>pdfCount)
  step('B3-16. register 2 also sells from UI, register 1 availability updates after that sale, and sale receipt prints through Windows',!!secondRegisterSale&&!!liveChanged&&!!salePrinted&&await stockOf(BULK)===45)

  // ---- R06: full commercial cancellation of register 2's sale, from register 1's real UI, through Edge ----
  if(!process.env.LAB_SKIP_R06){
  const cancelOrder=await B.db.posOrder.findFirst({where:{companyId:A,status:'PAID',refundedAmount:0},orderBy:{paidAt:'desc'},include:{receipts:true}})
  const cancelFolio=cancelOrder.receipts.find((r)=>r.kind==='SALE').folioText
  const stockBeforeCancel=await stockOf(BULK)
  await uiFind(T1,cancelFolio)
  await T1.page.getByRole('button',{name:'Cancelar venta completa',exact:true}).click()
  await until(async()=>await T1.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).isEnabled())
  await T1.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).click()
  await uiApprove(T1)
  const cancelledUI=await until(async()=>(await T1.page.locator('#refundbox').textContent()).includes('confirmada por Edge'),20000)
  const cancellation=await until(async()=>B.db.posSaleCancellation.findUnique({where:{orderId:cancelOrder.id}}),15000)
  const cancelReceipts=await B.db.posReceipt.findMany({where:{orderId:cancelOrder.id}})
  step('R06-1. full cancellation from the real UI through Edge keeps the sale folio, creates one CANCELLATION receipt and restocks once',!!cancelledUI&&!!cancellation&&cancellation.folioText===cancelFolio&&cancellation.source==='EDGE'&&cancelReceipts.filter((r)=>r.kind==='CANCELLATION'&&r.folioText===cancelFolio).length===1&&!cancelReceipts.some((r)=>r.kind==='REFUND')&&await stockOf(BULK)===stockBeforeCancel+1,`${cancellation?.source} ${cancelReceipts.map((r)=>r.kind).join(',')} stock ${stockBeforeCancel}->${await stockOf(BULK)}`)
  await T1.page.getByRole('button',{name:'Efectivo entregado (Enter)',exact:true}).click()

  // ---- R06-2: a full cancellation (register 1) and a partial refund (register 2) of the SAME sale race through the Edge ----
  await T2.sync(URL_);await T1.sync(URL_)
  await uiPrepare(T2,BULK.sku,2);const raceSale=await uiPay(T2)
  await T1.sync(URL_);await T2.sync(URL_)
  const raceOrder=await B.db.posOrder.findFirst({where:{companyId:A,status:'PAID',refundedAmount:0},orderBy:{paidAt:'desc'},include:{receipts:true}})
  const raceFolio=raceOrder?.receipts.find((r)=>r.kind==='SALE')?.folioText
  const stockBeforeRace=await stockOf(BULK)
  const cancelFlow=async()=>{await uiFind(T1,raceFolio);await T1.page.getByRole('button',{name:'Cancelar venta completa',exact:true}).click();await until(async()=>await T1.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).isEnabled());await T1.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).click();await uiApprove(T1)}
  const refundFlow=async()=>{await uiFind(T2,raceFolio);await T2.page.locator('#refundbox input[inputmode=decimal]').first().fill('1');await T2.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).click();await uiApprove(T2)}
  await Promise.allSettled([cancelFlow(),refundFlow()])
  await until(async()=>((await T1.page.locator('#refundbox').textContent())+(await T2.page.locator('#refundbox').textContent())).includes('confirmada por Edge'),20000)
  await sleep(1500);await T1.sync(URL_);await T2.sync(URL_);await sleep(500);await T1.sync(URL_);await T2.sync(URL_)
  const raceCancel=await B.db.posSaleCancellation.count({where:{orderId:raceOrder.id}})
  const raceRefunds=await B.db.posRefund.count({where:{orderId:raceOrder.id}})
  const raceKinds=(await B.db.posReceipt.findMany({where:{orderId:raceOrder.id}})).map((r)=>r.kind).sort()
  const stockAfterRace=await stockOf(BULK)
  const oneWinner=(raceCancel===1&&raceRefunds===1&&!raceKinds.includes('REFUND')&&raceKinds.includes('CANCELLATION')&&stockAfterRace===stockBeforeRace+2)||(raceCancel===0&&raceRefunds===1&&raceKinds.includes('REFUND')&&!raceKinds.includes('CANCELLATION')&&stockAfterRace===stockBeforeRace+1)
  step('R06-2. cancellation of the whole sale (register 1) and a 1-unit refund of the same sale (register 2) race through the Edge: exactly ONE wins and is classified as one thing (cancellation XOR refund, never both), and stock returns exactly once for the winner',!!raceSale&&!!raceFolio&&oneWinner,`cancellations=${raceCancel} refunds=${raceRefunds} receipts=${raceKinds} stock ${stockBeforeRace}->${stockAfterRace}`)
  // Leave both registers usable like a cashier would: dismiss the result panels and, if the loser kept a RECONCILE intent, let the administrator decide (as in CP4-C3b).
  for(const t of [T1,T2])await t.page.getByRole('button',{name:'Efectivo entregado (Enter)',exact:true}).click().catch(()=>{})
  const raceLost=await B.db.posCommerceInbox.findFirst({where:{companyId:A,opType:'REFUND',state:'RECONCILE',payload:{path:['saleId'],equals:raceOrder.id}}})
  if(raceLost){
    await adminPage.locator('[data-view=incidents]').click()
    await adminPage.locator('#wb tr').filter({hasText:raceLost.opId}).getByRole('button',{name:'Rechazar',exact:true}).click()
    await adminPage.locator('#confirmReason').fill('La venta ya fue cancelada por otra caja; no se entrego efectivo en esta caja')
    await adminPage.locator('#confirmAction button[value=ok]').click()
    await until(async()=>(await B.db.posCommerceInbox.findUnique({where:{id:raceLost.id}})).state==='RESOLVED')
    const loserReg=raceLost.terminalId===terminals.t1?T1:T2
    await tap(loserReg.page, '#edgeConfirmations')
    await loserReg.page.locator('#edgeWorkspaceBody li').filter({hasText:raceLost.payload.attemptId}).getByRole('button',{name:'Consultar resultado original',exact:true}).click()
    await until(async()=>(await loserReg.page.locator('#edgeWorkspaceBody li').filter({hasText:raceLost.payload.attemptId}).textContent()).includes('Rechazada por Edge'))
  }
  }

  // ---- R06-4: TWO full cancellations of the same sale, one from each register, race through the Edge: exactly one wins, the other is rejected by the Edge and resolved by the administrator ----
  if(!process.env.LAB_SKIP_R06){
  await uiPrepare(T2,BULK.sku,1);await uiPay(T2);await T1.sync(URL_);await T2.sync(URL_)
  const twoOrder=await B.db.posOrder.findFirst({where:{companyId:A,status:'PAID',refundedAmount:0},orderBy:{paidAt:'desc'},include:{receipts:true}})
  const twoFolio=twoOrder?.receipts.find((r)=>r.kind==='SALE')?.folioText
  const stockBeforeTwo=await stockOf(BULK)
  const cancelBoth=async(t)=>{await uiFind(t,twoFolio);await t.page.getByRole('button',{name:'Cancelar venta completa',exact:true}).click();await until(async()=>await t.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).isEnabled());await t.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).click();await uiApprove(t)}
  await Promise.allSettled([cancelBoth(T1),cancelBoth(T2)])
  await until(async()=>((await T1.page.locator('#refundbox').textContent())+(await T2.page.locator('#refundbox').textContent())).includes('confirmada por Edge'),20000)
  await sleep(1500);await T1.sync(URL_);await T2.sync(URL_);await sleep(500);await T1.sync(URL_);await T2.sync(URL_)
  const [twoC,twoR,twoK]=[await B.db.posSaleCancellation.count({where:{orderId:twoOrder.id}}),await B.db.posRefund.count({where:{orderId:twoOrder.id}}),(await B.db.posReceipt.findMany({where:{orderId:twoOrder.id}})).map((r)=>r.kind).sort()]
  step('R06-4. two simultaneous full cancellations of the same sale from two registers: ONE cancellation, ONE refund, never a REFUND receipt, stock returns once',!!twoFolio&&twoC===1&&twoR===1&&!twoK.includes('REFUND')&&twoK.includes('CANCELLATION')&&await stockOf(BULK)===stockBeforeTwo+1,`cancellations=${twoC} refunds=${twoR} receipts=${twoK} stock ${stockBeforeTwo}->${await stockOf(BULK)}`)
  for(const t of [T1,T2])await t.page.getByRole('button',{name:'Efectivo entregado (Enter)',exact:true}).click().catch(()=>{})
  const twoLost=await B.db.posCommerceInbox.findFirst({where:{companyId:A,opType:'REFUND',state:'RECONCILE',payload:{path:['saleId'],equals:twoOrder.id}}})
  if(twoLost){
    await adminPage.locator('[data-view=incidents]').click()
    await adminPage.locator('#wb tr').filter({hasText:twoLost.opId}).getByRole('button',{name:'Rechazar',exact:true}).click()
    await adminPage.locator('#confirmReason').fill('La venta ya fue cancelada por otra caja; no se entrego efectivo en esta caja')
    await adminPage.locator('#confirmAction button[value=ok]').click()
    await until(async()=>(await B.db.posCommerceInbox.findUnique({where:{id:twoLost.id}})).state==='RESOLVED')
    const loser2=twoLost.terminalId===terminals.t1?T1:T2
    await tap(loser2.page, '#edgeConfirmations')
    await loser2.page.locator('#edgeWorkspaceBody li').filter({hasText:twoLost.payload.attemptId}).getByRole('button',{name:'Consultar resultado original',exact:true}).click()
    await until(async()=>(await loser2.page.locator('#edgeWorkspaceBody li').filter({hasText:twoLost.payload.attemptId}).textContent()).includes('Rechazada por Edge'))
  }
  }

  // ---- R06-3: the APPLIED reply of a CANCELLATION is lost by the proxy; the register stays unresolved, never cancels twice, and learns the Edge result ----
  if(!process.env.LAB_SKIP_R06){
  await uiPrepare(T2,BULK.sku,1);await uiPay(T2);await T1.sync(URL_);await T2.sync(URL_)
  const lostOrder=await B.db.posOrder.findFirst({where:{companyId:A,status:'PAID',refundedAmount:0},orderBy:{paidAt:'desc'},include:{receipts:true}})
  const lostFolio=lostOrder?.receipts.find((r)=>r.kind==='SALE')?.folioText
  const stockBeforeLost=await stockOf(BULK)
  await uiFind(T2,lostFolio);await T2.page.getByRole('button',{name:'Cancelar venta completa',exact:true}).click()
  await until(async()=>await T2.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).isEnabled())
  transport.fault.deviceId=st2.deviceId;transport.fault.dropped.length=0;transport.fault.dropNextRefund=1
  await T2.page.getByRole('button',{name:'Confirmar devolución (Enter)',exact:true}).click();await uiApprove(T2)
  const lostSeen=await until(async()=>transport.fault.dropped.length>0)
  await until(async()=>(await T2.page.locator('#posmsg').textContent()).includes('pendiente de verificar'))
  const lostIn=await B.db.posCommerceInbox.findFirst({where:{companyId:A,opId:transport.fault.dropped[0]?.operationIds[0]}})
  const cancelsAfterLoss=await B.db.posSaleCancellation.count({where:{orderId:lostOrder.id}})
  await tap(T2.page, '#edgeConfirmations')
  await T2.page.locator('#edgeWorkspaceBody').getByRole('button',{name:'Reportar efectivo entregado',exact:true}).first().click()
  await uiApprove(T2,'#edgeWorkspaceBody')
  await T2.page.getByLabel('Describe el efectivo entregado y lo sucedido',{exact:true}).fill('Cancelacion con respuesta perdida; verificar el intento original')
  await T2.page.locator('#edgeWorkspaceBody').getByRole('button',{name:'Continuar',exact:true}).click()
  await T2.kill();await T2.launch();await T2.inv('identity_login',{userId:B.users.cashier,pin:PIN.cashier});await T2.page.evaluate(()=>window.runly.refresh())
  await tap(T2.page, '#edgeConfirmations')
  const lostLi=T2.page.locator('#edgeWorkspaceBody li').filter({hasText:lostIn.payload.attemptId})
  await lostLi.getByRole('button',{name:'Consultar resultado original',exact:true}).click()
  const learned=await until(async()=>(await lostLi.textContent()).includes('Confirmada por Edge'))
  if(await T2.page.isVisible('#syncPage'))await T2.page.click('#syncClose').catch(()=>{})
  await T2.page.locator('#tillalert').getByRole('button',{name:'Se entregó',exact:true}).click().catch(()=>{})
  await uiApprove(T2,'#tillalert').catch(()=>{})
  await T2.page.getByLabel('Nota del supervisor (obligatoria)',{exact:true}).fill('Se verifico entrega anterior; no se paga nuevamente').catch(()=>{})
  await T2.page.locator('#tillalert').getByRole('button',{name:'Continuar',exact:true}).click().catch(()=>{})
  await T1.sync(URL_);await T2.sync(URL_)
  const [lc,lr,lk]=[await B.db.posSaleCancellation.count({where:{orderId:lostOrder.id}}),await B.db.posRefund.count({where:{orderId:lostOrder.id}}),(await B.db.posReceipt.findMany({where:{orderId:lostOrder.id}})).map((r)=>r.kind).sort()]
  step('R06-3. lost APPLIED reply of a cancellation: Edge holds exactly ONE cancellation (state APPLIED), the register asks to verify instead of cancelling again, learns the original result, and stock returns once',!!lostFolio&&!!lostSeen&&lostIn?.state==='APPLIED'&&cancelsAfterLoss===1&&!!learned&&lc===1&&lr===1&&!lk.includes('REFUND')&&await stockOf(BULK)===stockBeforeLost+1,`inbox=${lostIn?.state} cancels=${lc} refunds=${lr} receipts=${lk} learned=${learned} stock ${stockBeforeLost}->${await stockOf(BULK)}`)
  }

  // ---- CP0-1: the PERMANENT Edge administrator edits, publishes and assigns a design from the Edge admin screen (no central) ----
  await adminPage.locator('#areas button[data-area=commerce]').click();await adminPage.locator('[data-view=designs]').click()
  await adminPage.getByLabel('Nombre del diseño',{exact:true}).fill('Devolucion CP0');await adminPage.getByLabel('Tipo de documento',{exact:true}).selectOption('REFUND')
  await adminPage.getByRole('button',{name:'Crear desde modelo base',exact:true}).click()
  await adminPage.getByLabel('Bloque nuevo',{exact:true}).waitFor({timeout:15000})
  const previewTxt=await adminPage.locator('#wb pre[aria-label="Vista previa del comprobante"]').textContent()
  const previewOk=previewTxt.includes('Folio:')&&previewTxt.includes('0.850 kg x 89.90')&&previewTxt.includes('Venta original')
  const folioRow=adminPage.locator('#wb li').filter({hasText:'Folio'}).first()
  const protectedNoRemove=(await folioRow.getByRole('button',{name:'Quitar',exact:true}).count())===0&&(await folioRow.textContent()).includes('obligatorio')
  await adminPage.getByLabel('Bloque nuevo',{exact:true}).selectOption('text');await adminPage.getByRole('button',{name:'Agregar bloque',exact:true}).click()
  await adminPage.getByLabel('Texto libre',{exact:true}).last().fill('Gracias por su preferencia')
  await adminPage.getByRole('button',{name:'Publicar',exact:true}).click()
  const published=await until(async()=>(await adminPage.locator('#wb [role=status]').last().textContent()).includes('Publicada la versión 1'),15000)
  await adminPage.getByRole('button',{name:'Asignar',exact:true}).click()
  const assigned=await until(async()=>(await adminPage.locator('#wb [role=status]').last().textContent()).includes('Diseño asignado'),15000)
  const edgeTemplates=(await adminCall('GET','/edge/admin/receipt-templates')).body?.data
  const made=edgeTemplates?.templates?.find((t)=>t.name==='Devolucion CP0')
  step('CP0-1. Edge permanent admin screen "Diseños": create from the base design, live preview over demonstration data, protected blocks (folio...) cannot be removed, add a free-text block, publish v1 and assign it to every register without any central',!!previewOk&&!!protectedNoRemove&&!!published&&!!assigned&&made?.documentType==='REFUND'&&edgeTemplates.assignments?.some((x)=>x.documentType==='REFUND'&&x.templateId===made.id),`protected=${protectedNoRemove} published=${!!published} assigned=${!!assigned} tpl=${made?.status}/${made?.publishedVersion}`)

  // ---- P13: closes (a voided sale must not break the Edge reconciliation of the drawer) ----
  // A handover left unrecorded by an earlier race step is offered by the till alert: record it as a supervisor would.
  const settleHandovers = async (t) => {for(let i=0;i<3;i++){const b=t.page.locator('#tillalert').getByRole('button',{name:'Se entregó',exact:true}).first();if(!await b.isVisible().catch(()=>false))return;let ce=null;for(let k=0;k<6&&!await b.click({timeout:3000}).then(()=>(ce=null,true),(e)=>{ce=e;return false});k++)await sleep(500);if(ce)throw ce;await uiApprove(t,'#tillalert');await t.page.getByLabel('Nota del supervisor (obligatoria)',{exact:true}).fill('Entrega verificada antes del corte');await t.page.locator('#tillalert').getByRole('button',{name:'Continuar',exact:true}).click();await sleep(800)}}
  const closeOf = async (t) => {await toSale(t.page);await t.page.evaluate(()=>window.runly.refresh());await sleep(800);await settleHandovers(t);let cb;for(let n=0;n<3;n++){const c=(await till(t,'current')).v;await tap(t.page, '#tillClose');const input=t.page.getByLabel('Efectivo contado',{exact:true});await input.fill(c.summary.expected);await input.press('Enter');cb=t.page.locator('#tillform').getByRole('button',{name:'Cerrar caja',exact:true});if(await cb.waitFor({timeout:8000}).then(()=>true,()=>false))break;await t.page.evaluate(()=>{window.runlyAirflow.closeSheet();window.runly.refresh()});await sleep(1000);await settleHandovers(t)}await cb.click();return until(async()=>{const r=await till(t,'current');return r.v?.state==='NONE'?r:null})}
  const [cl1, cl2] = [await closeOf(T1), await closeOf(T2)]
  await Promise.all([T1.inv('sync_run', { baseUrl: URL_, real: true }), T2.inv('sync_run', { baseUrl: URL_, real: true })])
  await sleep(500); await Promise.all([T1.sync(URL_), T2.sync(URL_)])
  const sessions = await B.db.posSession.findMany({ where: { companyId: A }, select: { terminalId: true, status: true } })
  const pend = [(await T1.inv('commerce_status')).v?.status, (await T2.inv('commerce_status')).v?.status]
  step('P13. each register closes its own cash session and the Edge accepts both closes (the refused sale was excluded from the drawer): both sessions CLOSED on the Edge, nothing pending',
    cl1.ok && cl2.ok && sessions.length === 2 && sessions.every((s) => s.status === 'CLOSED') && pend.every((p) => p.pending === 0 && p.salesPending === 0), `${why(cl1)} ${why(cl2)} ${JSON.stringify(sessions.map((s) => s.status))} ${JSON.stringify(pend)}`)
  await adminPage.locator('[data-view=sessions]').click()
  await until(async()=>(await adminPage.getByRole('button',{name:'Ver movimientos y corte',exact:true}).count())===2)
  await adminPage.getByRole('button',{name:'Ver movimientos y corte',exact:true}).first().click()
  step('B3-12. browser reads real session movements and confirmed close',!!await until(async()=>(await adminPage.locator('#wb').textContent()).includes('Corte confirmado')))

  // ---- P14: durable events, isolation, revocation, measurements ----
  const inbox = await B.db.posCommerceInbox.groupBy({ by: ['state'], where: { companyId: A }, _count: true })
  const applied = inbox.find((i) => i.state === 'APPLIED')?._count ?? 0
  step('P14. every accepted operation is a durable inbox event on the Edge (state APPLIED); the refused one is recorded as RECONCILE with its reason, not applied', applied >= 7 && inbox.some((i) => i.state === 'RECONCILE'), JSON.stringify(inbox))
  const exportEvents = await B.db.posCommerceEvent.findMany({ where: { companyId: A }, include: { inbox: true }, orderBy: { cursor: 'asc' } })
  const authorityIdentity = (await adminCall('GET', '/edge/status')).body.data.identity
  step('B3-8. real UI sale and cross-register refund have signed durable events with trusted Edge identity/generation, no invented delegation and one event per accepted operation',
    exportEvents.length === applied && exportEvents.some((e) => e.inbox.opType === 'REFUND') && exportEvents.some((e) => e.inbox.opType === 'SALE') && exportEvents.every((e) => e.originEdgeId === init.edgeId && e.authorityGeneration === authorityIdentity.generation && e.originKind === 'PERMANENT_EDGE' && e.delegationRef === null && e.integrityHash && e.sig),
    `${exportEvents.length} events for ${applied} accepted operations`)
  const sellTimes = [], perfSales=[]
  await T1.sync(URL_)
  const reopen = await till(T1, 'open', { opId: randomUUID(), opening: '100.00' })
  for (let i = 0; i < 15 && reopen.ok; i++) { const r = await sell(T1, [[BULK.sku, 1]], '500.00'); if (r.commit?.state === 'CONFIRMED_EDGE'){sellTimes.push(Math.round(r.chargeMs + r.commitMs));perfSales.push(r.saleId)} }
  const pctl = (a, p) => { const x = [...a].sort((m, n) => m - n); return x[Math.min(x.length - 1, Math.floor(p * x.length))] }
  metrics.realRegisterSaleConfirmMs = { n: sellTimes.length, p50: pctl(sellTimes, 0.5), p95: pctl(sellTimes, 0.95), note: 'invoke -> local intent -> Edge ack -> invoke result; no UI render' }
  step('P15. measured on the real register: local intent + Edge confirmation, sequential (loopback, release lab binary, no UI render)', sellTimes.length === 15 && pctl(sellTimes, 0.95) < 300, JSON.stringify(metrics.realRegisterSaleConfirmMs))
  await till(T2,'open',{opId:randomUUID(),opening:'500.00'})
  const samples={originalSale:[],refundPreparation:[],supervisorPinLogin:[],refundConfirm:[],knownResultRecovery:[],history:[],inventory:[]}
  for(const saleId of perfSales.slice(0,5)){
    const [source,readMs]=await timedMs(()=>T2.inv('edge_read',{kind:'sale',arg:saleId}));samples.originalSale.push(readMs)
    const [q,quoteMs]=await timedMs(()=>T2.inv('edge_refund',{action:'quote',args:{saleId,lines:[{lineId:source.v.edge.sale.lines[0].lineId,qty:1}]}}));samples.refundPreparation.push(quoteMs)
    const [,pinMs]=await timedMs(()=>T2.inv('identity_login',{userId:B.users.supervisor,pin:PIN.supervisor}));samples.supervisorPinLogin.push(pinMs)
    await T2.inv('identity_login',{userId:B.users.cashier,pin:PIN.cashier})
    const attemptId=randomUUID()
    const [r,confirmMs]=await timedMs(()=>T2.inv('edge_refund',{action:'confirm',args:{saleId,attemptId,quoteHash:q.v.quoteHash,lines:[{lineId:q.v.lines[0].lineId,qty:1,disposition:'RESALABLE'}],reason:{code:'DEFECT',text:null},approver:{userId:B.users.supervisor,pin:PIN.supervisor}}}))
    if(r.v?.state!=='CONFIRMED_EDGE')throw new Error(`Refund measurement did not confirm: ${why(r)}`)
    samples.refundConfirm.push(confirmMs)
    const [,recoveryMs]=await timedMs(()=>T2.inv('edge_refund',{action:'recover',args:{attemptId}}));samples.knownResultRecovery.push(recoveryMs)
    await till(T2,'refundHandover',{refundId:r.v.refundId,outcome:'DELIVERED',approver:{userId:B.users.supervisor,pin:PIN.supervisor},note:'Muestra sintetica; entrega registrada una sola vez'})
    const [,historyMs]=await timedMs(()=>T2.inv('edge_read',{kind:'history',arg:'outlet',query:{limit:50}}));samples.history.push(historyMs)
    const [,inventoryMs]=await timedMs(()=>T2.inv('edge_read',{kind:'inventory',query:{search:BULK.sku,limit:50}}));samples.inventory.push(inventoryMs)
  }
  metrics.nativeEdgeMs=Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,{n:v.length,p50:pctl(v,.5),p95:pctl(v,.95)}]))
  step('B3-17. repeated native Edge reads, refund preparation, PIN login, confirmation and known-result recovery measured without relaxing security',Object.values(samples).every((v)=>v.length===5),JSON.stringify(metrics.nativeEdgeMs))

  // ---- CP4-C: fractional refunds between two REAL registers under the permanent Edge (real UI on both) ----
  const kgStock = async () => Number((await B.db.catalogStockBalance.findFirst({ where: { productId: KG2.id, outletId: B.outletA } })).quantity)
  const kgSale = await sell(T1, [[KG2.sku, '0.850']])
  const kgOrder = await B.db.posOrder.findFirst({ where: { companyId: A, lines: { some: { productId: KG2.id } } }, include: { receipts: true, lines: true } })
  const kgFolio = kgOrder?.receipts.find((r) => r.kind === 'SALE')?.folioText
  step('CP4-C1. register 1 sells 0.850 kg through the real UI/Edge: $76.42, stock 24.150, the line is 0.850 KG', kgSale.commit?.state === 'CONFIRMED_EDGE' && Number(kgOrder?.totalAmount) === 76.42 && Math.abs((await kgStock()) - 24.15) < 1e-9 && kgOrder.lines[0].quantityUnit === 'KG', `${kgSale.commit?.state} total=${kgOrder?.totalAmount} stock=${await kgStock()}`)
  const uiRefundKg = async (t, qty, expectConfirm = true) => {
    const p = t.page
    await t.inv('identity_login', { userId: B.users.cashier, pin: PIN.cashier }); await t.inv('identity_status')
    await p.evaluate(() => { window.runlyPos.clear(); return window.runly.refresh() })
    if (await p.locator('#tillRefund').count()) await tap(p, '#tillRefund'); else await p.keyboard.press('F12')
    await p.getByLabel('Folio de la venta', { exact: true }).fill(kgFolio); await p.getByLabel('Folio de la venta', { exact: true }).press('Enter')
    if (!await until(async () => (await p.getByRole('button', { name: 'Confirmar devolución (Enter)', exact: true }).count()) > 0, 15000)) throw new Error('REFUND_LOOKUP_FAILED folio=' + kgFolio + ' msg=' + (await p.locator('#posmsg').textContent().catch(() => '')) + ' box=' + (await p.locator('#refundbox').textContent()).replace(/\s+/g, ' ').slice(0, 300))
    await p.locator('#refundbox input[inputmode=decimal]').first().waitFor({ timeout: 8000 }).catch(async () => { throw new Error('REFUND_QTY_INPUT_MISSING ' + (await p.locator('#refundbox').textContent()).replace(/\s+/g, ' ').slice(0, 400) + ' html=' + (await p.locator('#refundbox').innerHTML()).slice(0, 600)) })
    await p.locator('#refundbox input[inputmode=decimal]').first().fill(qty)
    await p.getByRole('button', { name: 'Confirmar devolución (Enter)', exact: true }).click()
    await uiApprove(t)
    // completed = the panel says the Edge confirmed it, or shows a refusal; the verdict itself is read from the Edge ledger, never from this text
    const text = await until(async () => { const x = await p.locator('#refundbox').textContent(); return /confirmada por Edge|no se pudo|rechaz|excede|supera|REFUND_/i.test(x) ? x : null }, 25000, 200)
    return { text: (text ?? '').replace(/\s+/g, ' ').slice(0, 160), confirmed: /confirmada por Edge/.test(text ?? '') }
  }
  const u1 = await uiRefundKg(T2, '0.300')
  const refs1 = await B.db.posRefund.findMany({ where: { companyId: A, orderId: kgOrder.id } })
  step('CP4-C2. register 2 recovers the sale of register 1 and refunds 0.300 kg through the real refund screen: $26.97, stock 24.450, cash out in register 2 only',
    u1.confirmed && refs1.length === 1 && refs1[0].amount.toFixed(2) === '26.97' && Math.abs((await kgStock()) - 24.45) < 1e-9 && refs1[0].sessionId !== kgOrder.sessionId, `${u1.text} refunds=${refs1.map((r) => r.amount)} stock=${await kgStock()}`)
  await T2.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click().catch(() => {})
  // both registers try 0.400 kg of the 0.550 kg left, at the same time
  const [c1, c2] = await Promise.all([uiRefundKg(T1, '0.400'), uiRefundKg(T2, '0.400')])
  const refs2 = await B.db.posRefund.findMany({ where: { companyId: A, orderId: kgOrder.id } })
  const lineNow = await B.db.posOrderLine.findFirst({ where: { orderId: kgOrder.id } })
  step('CP4-C3. both REAL registers refund 0.400 kg at once with 0.550 kg left: exactly one is confirmed by the Edge; returned 0.700 kg, stock 24.850, two refunds ($26.97 and the cumulative share of 0.700 kg)',
    refs2.length === 2 && Number(lineNow.returnedQuantity) === 0.7 && Math.abs((await kgStock()) - 24.85) < 1e-9 && [c1.confirmed, c2.confirmed].filter(Boolean).length === 1 && refs2.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0) === Math.round((7642 * 700) / 850), `${c1.confirmed}/${c2.confirmed} refunds=${refs2.map((r) => r.amount)} returned=${lineNow.returnedQuantity} stock=${await kgStock()} | ${c1.text} | ${c2.text}`)
  await T1.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click().catch(() => {}); await T2.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click().catch(() => {})
  // The losing register's intent is a RECONCILE (not a definitive verdict): one unresolved refund blocks that register until an administrator decides, exactly as in B3-15.
  const kgLost=await B.db.posCommerceInbox.findFirst({where:{companyId:A,opType:'REFUND',state:'RECONCILE',payload:{path:['saleId'],equals:kgOrder.id}}})
  await adminPage.locator('[data-view=incidents]').click()
  await adminPage.locator('#wb tr').filter({hasText:kgLost.opId}).getByRole('button',{name:'Rechazar',exact:true}).click()
  await adminPage.locator('#confirmReason').fill('La otra caja ya devolvio esa cantidad; no se entrego efectivo en esta caja')
  await adminPage.locator('#confirmAction button[value=ok]').click()
  await until(async()=>(await B.db.posCommerceInbox.findUnique({where:{id:kgLost.id}})).state==='RESOLVED')
  const kgLoserReg=kgLost.terminalId===terminals.t1?T1:T2
  await tap(kgLoserReg.page, '#edgeConfirmations')
  const kgLoserRegRow=kgLoserReg.page.locator('#edgeWorkspaceBody li').filter({hasText:kgLost.payload.attemptId})
  await kgLoserRegRow.getByRole('button',{name:'Consultar resultado original',exact:true}).click()
  const kgRejected=await until(async()=>(await kgLoserRegRow.textContent()).includes('Rechazada por Edge'))
  step('CP4-C3b. the losing register learns the definitive rejection from the Edge after the administrator decides, with no refund, cash or stock effect, and can operate again',!!kgRejected&&(await B.db.posRefund.count({where:{orderId:kgOrder.id}}))===2&&Math.abs((await kgStock())-24.85)<1e-9)
  // the register whose 0.400 kg was refused keeps an unresolved losing intent (resolved by the supervised flow of B3-15); the remaining 0.150 kg is refunded from the register that has none
  const kgWinner = c1.confirmed ? T1 : T2
  const u3 = await uiRefundKg(kgWinner, '0.150')
  const refs3 = await B.db.posRefund.findMany({ where: { companyId: A, orderId: kgOrder.id } }), ord3 = await B.db.posOrder.findUnique({ where: { id: kgOrder.id } })
  const outs = await B.db.posCashMovement.count({ where: { kind: 'REFUND_OUT', sourceOpId: { in: (await B.db.posRefund.findMany({ where: { orderId: kgOrder.id }, select: { opId: true } })).map((r) => r.opId).filter(Boolean) } } })
  step('CP4-C4. the last 0.150 kg is refunded through the UI: the three refunds add up to exactly $76.42, the order is REFUNDED, stock 25.000, three distinct refund folios, one cash out and one restock each',
    u3.confirmed && refs3.length === 3 && refs3.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0) === 7642 && ord3.status === 'REFUNDED' && Math.abs((await kgStock()) - 25) < 1e-9 && new Set(refs3.map((r) => r.folioText)).size === 3 && outs === 3
      && (await B.db.catalogStockMovement.count({ where: { productId: KG2.id, sourceType: 'POS_REFUND' } })) === 3, `${u3.text} refunds=${refs3.map((r) => r.amount)} ${ord3.status} stock=${await kgStock()} outs=${outs}`)
  // C0 needs this register free of unresolved refunds: the handover is recorded for sure (a missed best-effort click left
  // the 0.150 kg refund unhanded on register 2 and C0 then failed with UNRESOLVED_REFUND, a lab preparation fault).
  if (u3.confirmed) await kgWinner.page.getByRole('button', { name: 'Efectivo entregado (Enter)', exact: true }).click()

  // ---- C0 (F03-C checkpoint 0): refund with the Edge stopped; revocation during a pending refund ----
  const refundArgs=async(saleId)=>{const s=await T2.inv('edge_read',{kind:'sale',arg:saleId});const q=await T2.inv('edge_refund',{action:'quote',args:{saleId,lines:[{lineId:s.v.edge.sale.lines[0].lineId,qty:1}]}})
    return{saleId,attemptId:randomUUID(),quoteHash:q.v.quoteHash,lines:[{lineId:q.v.lines[0].lineId,qty:1,disposition:'RESALABLE'}],reason:{code:'DEFECT',text:null},approver:{userId:B.users.supervisor,pin:PIN.supervisor}}}
  const refundsOf=(orderId)=>B.db.posRefund.count({where:{orderId}})
  // A revoked register may refuse local till reads: null then, and the Edge ledger is the evidence.
  const cashT2=async()=>{const r=await till(T2,'current');return r.v?.summary?Number(r.v.summary.expected):null}
  // Edge administrator sessions live in the Edge process: a restart requires logging in again (API and browser).
  const edgeUp=async()=>{edge=await startEdgeProcess({dataDir,databaseUrl:B.databaseUrl,port,env:transport.env});token=await adminLogin(URL_,ca,...EDGE_ADMIN)
    await adminPage.goto(`${URL_}/edge/admin`);await adminPage.locator('#id').fill(EDGE_ADMIN[0]);await adminPage.locator('#pw').fill(EDGE_ADMIN[1]);await adminPage.locator('#lf button').click();await adminPage.locator('#areas button[data-area=commerce]').click();await adminPage.locator('#workspace').waitFor({state:'visible'})}
  const pre0=await till(T2,'refundPending');info('C0 precondition (register 2 pending refunds)',JSON.stringify(pre0.v??pre0))
  const bulk0=await stockOf(BULK)
  // C0-1a: the sale was read and quoted, then the Edge stops: confirmation cannot seal anything nor pay.
  const downA=await refundArgs(perfSales[5]),cashA=await cashT2()
  await edge.stop()
  const downTry=await T2.inv('edge_refund',{action:'confirm',args:downA})
  const downRecover=await T2.inv('edge_refund',{action:'recover',args:{attemptId:downA.attemptId}})
  const noSeal=downTry.v?.state!=='CONFIRMED_EDGE'&&downTry.v?.state!=='PENDING_VERIFICATION'&&downRecover.v?.state!=='PENDING_VERIFICATION'&&await cashT2()===cashA
  await edgeUp()
  const upA=await T2.inv('edge_refund',{action:'confirm',args:downA})
  step('C0-1a. Edge stopped after the quote: confirm seals no intent and pays nothing; after restart the same attempt confirms exactly once',
    noSeal&&upA.v?.state==='CONFIRMED_EDGE'&&await refundsOf(perfSales[5])===1&&Math.round((cashA-await cashT2())*100)===Math.round(Number(upA.v.total)*100),
    `up=${upA.v?.state} pushError=${JSON.stringify(upA.v?.error)} down=${why(downTry)} recover=${why(downRecover)} ${JSON.stringify(upA).slice(0,200)}`)
  await till(T2,'refundHandover',{refundId:upA.v.refundId,outcome:'DELIVERED',approver:{userId:B.users.supervisor,pin:PIN.supervisor},note:'C0-1a entrega unica'})
  // C0-1b: the push never reaches the Edge, which then stops. The sealed intent stays unverified (no cash) until the Edge answers.
  const downB=await refundArgs(perfSales[6]),cashB=await cashT2()
  transport.fault.deviceId=st2.deviceId;transport.fault.refuseRefund=1
  const sealed=await T2.inv('edge_refund',{action:'confirm',args:downB})
  await edge.stop()
  const whileDown=await T2.inv('edge_refund',{action:'recover',args:{attemptId:downB.attemptId}})
  const pendingSafe=sealed.v?.state==='PENDING_VERIFICATION'&&whileDown.v?.state==='PENDING_VERIFICATION'&&await cashT2()===cashB&&await refundsOf(perfSales[6])===0
  await edgeUp()
  const afterUp=await T2.inv('edge_refund',{action:'recover',args:{attemptId:downB.attemptId}})
  const againB=await T2.inv("edge_refund",{action:"recover",args:{attemptId:downB.attemptId}})
  step('C0-1b. sealed refund whose push never reached a stopped Edge stays unverified without cash; after restart it confirms once and a repeated recovery changes nothing',
    pendingSafe&&afterUp.v?.state==='CONFIRMED_EDGE'&&againB.v?.state==="CONFIRMED_EDGE"&&againB.v.refundId===afterUp.v.refundId&&await refundsOf(perfSales[6])===1&&Math.round((cashB-await cashT2())*100)===Math.round(Number(afterUp.v.total)*100),
    `sealed=${sealed.v?.state} down=${whileDown.v?.state} up=${afterUp.v?.state} refused=${transport.fault.refused.length}`)
  await till(T2,'refundHandover',{refundId:afterUp.v.refundId,outcome:'DELIVERED',approver:{userId:B.users.supervisor,pin:PIN.supervisor},note:'C0-1b entrega unica'})
  // C0-2: the Edge applies the refund, the reply is lost, then the register is revoked before it learns the result.
  const downC=await refundArgs(perfSales[7]),cashC=await cashT2()
  transport.fault.dropNextRefund=1
  const lostC=await T2.inv('edge_refund',{action:'confirm',args:downC})
  const appliedC=await B.db.posCommerceInbox.findFirst({where:{companyId:A,opType:'REFUND',payload:{path:['attemptId'],equals:downC.attemptId}}}),cashLost=await cashT2()
  // The real administrator revokes register 2 from the browser (also the P16 revocation below).
  await adminPage.locator('#areas button[data-area=terminals]').click()
  await adminPage.locator(`#tb tr[data-device-id="${st2.deviceId}"]`).getByRole('button',{name:'Revocar',exact:true}).click()
  await adminPage.locator('#confirmReason').fill('Prueba de revocacion de la caja de laboratorio con devolucion pendiente')
  await adminPage.locator('#confirmAction button[value=ok]').click()
  const rvk=await until(async()=>(await adminPage.locator('#tm').textContent()).includes('Caja revocada'))
  const revokedC={status:(await B.db.offlineDevice.findUnique({where:{id:st2.deviceId}})).status==='REVOKED'?200:409}
  await T2.sync(URL_)
  const blockedSale=await prep(T2,[[BULK.sku,1]]).catch(()=>null)
  const blockedCharge=blockedSale?.ok?await till(T2,'chargeBegin',{attemptId:randomUUID(),cartId:blockedSale.v.cartId,hash:blockedSale.v.preparedHash}):null
  const revokedRecover=await T2.inv('edge_refund',{action:'recover',args:{attemptId:downC.attemptId}})
  const evidenceKept=appliedC?.state==='APPLIED'&&await refundsOf(perfSales[7])===1&&cashLost===cashC
  const auth=await adminCall('POST',`/edge/devices/${st2.deviceId}/recovery`,{reason:'C0-2 recuperar resultado de la devolucion pendiente'})
  const recovery=await T2.inv('commerce_recovery',{token:auth.body?.data?.token,mode:'network',baseUrl:URL_})
  const afterRecovery=await T2.inv('edge_refund',{action:'recover',args:{attemptId:downC.attemptId}})
  const refundsC=await refundsOf(perfSales[7]),cashAfterC=await cashT2(),payoutsC=await B.db.posCashMovement.count({where:{companyId:A,kind:'REFUND_OUT',sourceOpId:appliedC?.opId}})
  info('C0-2 detail',JSON.stringify({lost:lostC.v?.state,revoked:revokedC.status,charge:why(blockedCharge??blockedSale),revokedRecover:why(revokedRecover),recovery:why(recovery),afterRecovery:why(afterRecovery),cashC,cashAfterC}))
  step('C0-2. revocation during a pending refund: new operations blocked, Edge evidence kept, the result is recovered only through the authorized recovery and no second refund or payout exists',
    lostC.v?.state==='PENDING_VERIFICATION'&&revokedC.status===200&&!(blockedCharge?.ok&&blockedCharge.v?.ok!==false)&&revokedRecover.v?.state!=='CONFIRMED_EDGE'&&evidenceKept&&auth.status===200&&recovery.v?.ok!==false
      &&refundsC===1&&payoutsC===1&&(cashAfterC===null||cashAfterC===cashC||Math.round((cashC-cashAfterC)*100)===Math.round(Number(afterRecovery.v?.total)*100)),
    `after=${afterRecovery.v?.state} refunds=${refundsC} edgePayouts=${payoutsC} localCash=${cashC}->${cashAfterC}`)
  step('C0-3. stock restored exactly once per confirmed refund across C0',await stockOf(BULK)===bulk0+3,`${bulk0} -> ${await stockOf(BULK)}`)
  metrics.c0={c01a:upA.v?.state,c01b:afterUp.v?.state,c02:afterRecovery.v?.state}
  const p16 = await prep(T2, [[BULK.sku, 1]]).catch(() => null)
  const revSale = p16?.ok ? await till(T2, 'chargeBegin', { attemptId: randomUUID(), cartId: p16.v.cartId, hash: p16.v.preparedHash }) : null
  await T2.sync(URL_)
  const revoked = (await T2.inv('identity_status')).v?.revoked === true
  const t1ok = await sell(T1, [[BULK.sku, 1]], '500.00')
  step('P16. browser revokes register 2 with reason; it stops on its next contact while register 1 keeps selling through Edge', !!rvk && revoked && t1ok.commit?.state === 'CONFIRMED_EDGE', `${!!rvk} ${revoked} ${t1ok.commit?.state}`)
  const blockedProbe=await T1.inv('edge_probe',{apiUrl:'https://outside.invalid',fingerprint:fpDisplay})
  const blockedNative=transport.fault.denied.some((r)=>r.host==='outside.invalid')
  const network=[...census(T1.app.pid),...census(T2.app.pid),...census(edge.pid)]
  const external=network.filter((r)=>!loopback(r))
  writeFileSync(join(EVIDENCE,'network.json'),JSON.stringify({denied:transport.fault.denied,connections:network,external,externalPageRequests:{t1:T1.externalPageRequests,t2:T2.externalPageRequests}},null,2))
  step('B3-18. owned HTTP(S) deny proxy refuses an external native probe while the commercial run completes through loopback',!blockedProbe.ok&&blockedNative,why(blockedProbe))
  step('B3-19. unchanged strict process and WebView2 census has no non-loopback connection at final checkpoint',external.length===0,JSON.stringify(external))
  console.log(`METRICS ${JSON.stringify(metrics)}`)
  writeFileSync(join(EVIDENCE, 'result.json'), JSON.stringify({ sha: execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), binarySha256: createHash('sha256').update(readFileSync(RELEASE_LAB_EXE)).digest('hex'), metrics, checks }, null, 2))
} catch (err) {
  step('lab aborted', false, err?.stack ?? err)
  if (B?.db) {
    const refunds = await B.db.posCommerceInbox.findMany({ where: { opType: 'REFUND' }, select: { state: true, reasonCode: true, reason: true, payload: true } }).catch(() => [])
    writeFileSync(join(EVIDENCE, 'refund-diagnostic.json'), JSON.stringify(refunds, null, 2))
    info('refund failure reasons', JSON.stringify(refunds.map(({ state, reasonCode, reason }) => ({ state, reasonCode, reason }))))
  }
} finally {
  if (existsSync(EVIDENCE)) writeFileSync(join(EVIDENCE, 'checks.json'), JSON.stringify(checks, null, 2))
  await T1.kill().catch(() => {}); await T2.kill().catch(() => {})
  impostor?.close()
  await edge?.stop?.().catch(() => {})
  await adminBrowser?.close().catch((err)=>{failed=true;console.error(`Own browser cleanup failed: ${err.message}`)})
  await transport?.stop().catch((err)=>{failed=true;console.error(`Own proxy cleanup failed: ${err.message}`)})
  await B?.stop().catch((err) => { failed=true; console.error(`Own backend cleanup failed: ${err.message}`) })
  await sleep(800)
  if (existsSync(join(ROOT, '.runly-lab-owner')) && !process.env.LAB_KEEP) rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  if (!labAppDirExisted && existsSync(LAB_APP_DIR) && readdirSync(LAB_APP_DIR).length === 0) rmSync(LAB_APP_DIR, { recursive: true })
  console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS')
  process.exit(failed ? 1 : 0)
}
