// B3-19 step 7: with the firewall rule on, the register itself still works for the dedicated account. Run by b319-check.ps1, in two halves:
//   node b319-works.mjs server <dir>        the owner's session: disposable backend (Docker) behind lab TLS; fictitious data
//   node b319-works.mjs client <exe> <dir>  the dedicated account: links, sells with and without network, sends, against that backend
// They talk through files in <dir>. The backend is on loopback, which a firewall may treat apart, so the client also proves that the
// register's own process reaches a public host at the same moment its WebView2 cannot.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [half, ...args] = process.argv.slice(2), DIR = args.at(-1)
const PIN = { cashier: '735204', supervisor: '482913' }, PUBLIC = 'https://one.one.one.one'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 20000, every = 200) { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(every) } }
const at = (name) => join(DIR, name), save = (name, v) => writeFileSync(at(name), JSON.stringify(v, null, 2))

async function server() {
  const { startRealBackend } = await import('../../api/scripts/offline-real-backend.mjs'), { labCerts, labTlsProxy } = await import('./lab-tls.mjs')
  const pkiDir = join(tmpdir(), `runly-b319s-${randomUUID().slice(0, 8)}`), pki = labCerts(pkiDir, 'b319')
  const B = await startRealBackend({ products: 20 })
  let proxy
  try {
    const companyId = B.company.id, terminalId = await B.uuid()
    await B.db.posTerminal.create({ data: { id: terminalId, companyId, outletId: B.outletA, name: 'Caja 1' } })
    await B.db.posPaymentMethod.create({ data: { companyId, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
    await fetch(`${B.apiUrl}/pos/commercial/series`, { method: 'POST', headers: { authorization: 'Bearer lab-token', 'content-type': 'application/json' }, body: JSON.stringify({ outletId: B.outletA, terminalId, code: 'LAB-B319', issuer: 'DEVICE' }) })
    proxy = await labTlsProxy(B.apiUrl, pki.good)
    writeFileSync(at('ca.pem'), readFileSync(pki.ca))
    const { sku } = await B.db.catalogProduct.findUnique({ where: { id: B.ids.simple[3] } })
    save('servidor.json', { apiUrl: `https://localhost:${proxy.port}`, companyId, terminalId, outletId: B.outletA, users: { cashier: B.users.cashier, supervisor: B.users.supervisor }, sku })
    const end = Date.now() + 280_000
    while (!existsSync(at('parar')) && Date.now() < end) { B.faults.offline = existsSync(at('sin-red')); await sleep(100) }
    save('central.json', { sales: await B.db.posOrder.count({ where: { companyId, terminalId, status: 'PAID' } }) })
  } finally { proxy?.server.closeAllConnections(); proxy?.server.close(); await B.stop(); rmSync(pkiDir, { recursive: true, force: true }) }
}

async function client(exe) {
  const { chromium } = await import('playwright'), { freeLabPort } = await import('./lab-release.mjs')
  const cfg = JSON.parse(readFileSync(at('servidor.json'), 'utf8')), ROOT = join(tmpdir(), `runly-b319w-${randomUUID().slice(0, 8)}`), steps = []
  mkdirSync(ROOT, { recursive: true }); writeFileSync(join(ROOT, '.runly-lab-owner'), JSON.stringify({ owner: 'apps/local-runtime/scripts/b319-works.mjs', pid: process.pid }))
  const cdp = await freeLabPort()
  const app = spawn(exe, [], { stdio: 'ignore', env: { ...process.env, RUNLY_LR_LAB_CA_PEM: at('ca.pem'), RUNLY_LR_DATA_DIR: join(ROOT, 'data'), WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'wv2'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp} --proxy-server=direct:// --host-resolver-rules="MAP none.invalid 127.0.0.1"` } })
  let page
  const step = (name, ok, detail) => { steps.push({ name, ok: Boolean(ok), ...(ok ? {} : { detail: String(JSON.stringify(detail) ?? '').slice(0, 300) }) }); if (!ok) throw new Error(name) }
  const call = (kind) => (a, x) => page.evaluate(([kind, a, x]) => (kind === 'inv' ? window.runly.invoke(a, x) : kind === 'cart' ? window.runlyPos.cart(a, x) : window.runlyTill.till(a, x)).then((v) => ({ ok: v?.ok !== false, v }), (e) => ({ ok: false, e: String(e) })), [kind, a, x ?? {}])
  const inv = call('inv'), cart = call('cart'), till = call('till')
  const sell = async () => {
    const c = (await cart('create')).v; await cart('add', { cartId: c.cartId, code: cfg.sku, qty: 1 })
    const p = (await cart('prepare', { cartId: c.cartId, expectedTotal: (await cart('get', { cartId: c.cartId })).v.totals.totalAmount })).v, attemptId = randomUUID()
    await till('chargeBegin', { attemptId, cartId: p.cartId, hash: p.preparedHash })
    return till('charge', { attemptId, payments: [{ method: 'CASH', tendered: '2000.00' }] })
  }
  const sync = () => inv('sync_run', { baseUrl: cfg.apiUrl, real: true }), pending = async () => (await inv('commerce_status')).v?.status
  try {
    page = await until(async () => (await chromium.connectOverCDP(`http://127.0.0.1:${cdp}`)).contexts().flatMap((c) => c.pages()).find((p) => p.url().includes('tauri.localhost')), 30000, 500)
    step('abre', page); await page.waitForFunction(() => window.runly && window.runlyTill && window.runlyPos)
    const s = await page.context().newCDPSession(page); await s.send('Page.setBypassCSP', { enabled: true }); await page.reload(); await page.waitForFunction(() => window.runly && window.runlyTill && window.runlyPos); await sleep(800)
    const out = await page.evaluate((u) => fetch(u, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(() => true, () => false), `${PUBLIC}/`)
    // INSTANCE_NOT_FOUND: the host answered and is not a Runly. Any network refusal has another code.
    const own = await inv('identity_provision_options', { input: { apiUrl: PUBLIC, identifier: 'x', password: 'x' } })
    step('la caja llega a internet por si misma', /INSTANCE_NOT_FOUND/.test(own.e ?? ''), own)
    const link = await inv('identity_provision', { input: { apiUrl: cfg.apiUrl, identifier: 'admin@example.test', password: 'lab-pass', companyId: cfg.companyId, label: 'Caja 1', validity: '30d', branchId: cfg.outletId, terminalId: cfg.terminalId, operators: [{ userId: cfg.users.cashier, pin: PIN.cashier }, { userId: cfg.users.supervisor, pin: PIN.supervisor }] } })
    step('se vincula', link.ok, link)
    const first = await sync(); step('descarga productos', first.ok, first)
    const who = await inv('identity_login', { userId: cfg.users.cashier, pin: PIN.cashier }); await page.evaluate(() => window.runly.refresh()); step('entra con PIN', who.ok, who)
    const open = await till('open', { opId: randomUUID(), opening: '0.00' }); step('abre la caja', open.ok, open)
    const s1 = await sell(); await sync(); const p1 = await pending(); step('vende y envia con red', s1.ok && p1?.salesPending === 0, [s1, p1])
    writeFileSync(at('sin-red'), ''); await sleep(400)
    const s2 = await sell(); await sync(); const p2 = await pending(); step('vende sin red y guarda', s2.ok && p2?.salesPending === 1, [s2, p2])
    rmSync(at('sin-red')); await sleep(400)
    const p3 = await until(async () => { await sync(); const p = await pending(); return p?.salesPending === 0 && p }, 40000, 1500); step('envia al volver la red', p3 && p3.rejected === 0 && p3.reconcile === 0, p3 ?? await pending())
    save('trabajo.json', { ok: true, webviewOut: out, steps })
  } catch (e) { save('trabajo.json', { ok: false, error: String(e).slice(0, 200), steps }) } finally {
    try { execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' }) } catch { /* gone */ }
    await sleep(1200); rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 })
  }
}
if (half === 'server') { if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) { save('servidor.json', { error: 'Docker Desktop no esta abierto.' }); process.exit(1) } await server() } else await client(args[0])
process.exit(0)
