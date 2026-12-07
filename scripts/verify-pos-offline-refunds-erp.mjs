// F02-E2 ERP verification on a disposable full stack: real Supabase auth, every migration + seed, API and web of
// the working tree, real roles, real browser. Offline sales and refunds enter through the real commerce importer
// (signed by a synthetic terminal); the ERP screens are then read and driven as a person would.
// Nothing touches 4010/5173 or the regular database.
//   node scripts/verify-pos-offline-refunds-erp.mjs [--keep]
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { generateKeyPairSync, randomUUID, sign as edSign } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { bootBookingsStack } from './fixtures/bookings/bookings-stack.mjs'
import { createPosFolioService } from '../apps/api/src/routes/pos/pos-folio-service.js'
import { createPosCommerceImportService } from '../apps/api/src/routes/pos/pos-commerce-import-service.js'
import { createTerminal } from '../apps/api/src/routes/pos/__fixtures__/offline-terminal.js'

const results = [], errors = []
const ok = (name, cond, detail = '') => { results.push({ name, ok: Boolean(cond) }); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 240)}` : ''}`) }
const s = await bootBookingsStack({ keep: process.argv.includes('--keep') })
const shots = process.env.LAB_SHOTS ?? join(s.stack.directory, 'shots')
await mkdir(shots, { recursive: true })
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: s.dbUrl }) })
const PW = `Rf-${s.run}-Aa1!x`
const raw = (pub) => pub.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url')
const watch = (page, who) => {
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`))
  page.on('response', (r) => { if (r.url().startsWith(s.urls.api) && r.status() >= 500) errors.push(`${who}: ${r.status()} ${r.url()}`) })
  return page
}
// The shared fixture's loginPage still looks for an older button label; same flow, current label.
async function loginPage(who, companyId, options = {}) {
  const context = await s.newContext(options)
  await context.addInitScript(([id, isDark]) => { try { localStorage.setItem('runly-active-company', id); localStorage.setItem('runly-theme', JSON.stringify({ state: { isDark }, version: 0 })) } catch { /* ignore */ } }, [companyId, Boolean(options.dark)])
  const page = await context.newPage()
  await page.goto(`${s.urls.web}/app/login`)
  await page.locator('#identifier').fill(who.email); await page.locator('#password').fill(who.password)
  await page.locator('button[type="submit"]').first().click()
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
  return page
}
const visible = (locator, timeout = 20000) => locator.first().waitFor({ timeout }).then(() => true, () => false)
const overflow = (page) => page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth)

try {
  // ---- Company, roles, people --------------------------------------------------------------
  const A = await s.createCompany('Tienda Verificacion F02-E2')
  const adminRole = (await s.q(`INSERT INTO role(id,company_id,key,name,updated_at) VALUES(uuidv7(),$1,'runly.admin','Administrador',now()) RETURNING id`, [A])).rows[0].id
  const clerkRole = await s.createRole(A, 'f02e2-orders', ['pos.access', 'pos.orders.read', 'pos.refunds.create'])
  const admin = await s.createUser(`f02e2-admin-${s.run}@example.test`, PW, A, adminRole, 'Administradora')
  const clerk = await s.createUser(`f02e2-clerk-${s.run}@example.test`, PW, A, clerkRole, 'Encargado de ventas')
  const boss = await s.createUser(`f02e2-boss-${s.run}@example.test`, PW, A, clerkRole, 'Supervisora')

  // ---- POS and two offline terminals (synthetic devices; the commerce import is the real one) --------------------
  await db.posSettings.create({ data: { companyId: A, currency: 'MXN', defaultTaxRate: 16, pricesIncludeTax: false } })
  const outlet = await db.posOutlet.create({ data: { companyId: A, name: 'Centro', mode: 'RETAIL' } })
  await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
  const product = await db.catalogProduct.create({ data: { id: randomUUID(), companyId: A, name: 'Taza de barro', slug: 'taza', price: 100, currency: 'MXN', barcode: `75${s.run}01`, trackStock: false, stock: 0, productType: 'SIMPLE' } })
  const folios = createPosFolioService({ prisma: db })
  const instance = generateKeyPairSync('ed25519')
  const importer = createPosCommerceImportService({ prisma: db, sign: async (m) => ({ kid: 'k1', sig: edSign(null, Buffer.from(m), instance.privateKey).toString('base64url') }), instanceId: async () => 'inst-verify' })
  async function terminal(name, code) {
    const t = await db.posTerminal.create({ data: { companyId: A, outletId: outlet.id, name } })
    const keys = generateKeyPairSync('ed25519')
    const device = await db.offlineDevice.create({ data: { companyId: A, appId: 'runly.pos', label: `${name} (Windows)`, publicKey: raw(keys.publicKey), provisionRequestId: randomUUID(), grantSerial: 1, policy: {}, users: [],
      capabilities: ['pos.sale.create', 'pos.session.open', 'pos.return.create'], branchId: outlet.id, terminalId: t.id, createdBy: admin.id } })
    const series = await folios.createSeries({ companyId: A, outletId: outlet.id, terminalId: t.id, code, issuer: 'DEVICE' })
    const lease = await folios.grantLease({ companyId: A, seriesId: series.id, deviceId: device.id, size: 50, requestId: randomUUID() })
    return { device, term: createTerminal({ device, privateKey: keys.privateKey, companyId: A, outletId: outlet.id, terminalId: t.id, operatorId: admin.id, series: { seriesId: series.id, code: series.code }, lease }) }
  }
  const line = (quantity) => ({ productId: product.id, quantity, unitPrice: '100.00', taxRate: '16', tracked: false, sku: 'TAZ-1', name: 'Taza de barro' })
  const t1 = await terminal('Caja 1', 'VER-C01'), t2 = await terminal('Caja 2', 'VER-C02')
  t1.term.open('500.00')
  const saleA = t1.term.sale([line('3')]) // stays with the device: one partial refund
  t1.term.refund(saleA, [{ line: 0, qty: 1, disposition: 'RESALABLE' }], { approver: boss.id })
  const saleB = t1.term.sale([line('2')]) // released by its terminal: the instance may refund it
  t1.term.refund(saleB, [{ line: 0, qty: 1, disposition: 'DAMAGED' }], { approver: boss.id })
  t1.term.release(saleB, { approver: boss.id })
  const lateB = t1.term.refund(saleB, [{ line: 0, qty: 1 }], { approver: boss.id }) // restored backup after the release
  const acks1 = await importer.ingest(t1.device, t1.term.ops)
  t2.term.open('300.00')
  const saleC = t2.term.sale([line('1')]) // its terminal is lost: the authority is transferred from the ERP
  const acks2 = await importer.ingest(t2.device, t2.term.ops)
  await db.offlineDevice.update({ where: { id: t2.device.id }, data: { status: 'REVOKED', revocationKind: 'LOST', revokedAt: new Date() } })
  const states = [...acks1, ...acks2].map((a) => `${a.state}${a.reasonCode ? `:${a.reasonCode}` : ''}`)
  ok('offline sales, refunds and a release enter through the real importer; the refund after the release is a conflict', states.filter((x) => x === 'APPLIED').length === 8 && states.includes('RECONCILE:REFUND_AUTHORITY_CONFLICT'), states.join(' '))
  const [oA, oB] = await Promise.all([db.posOrder.findUnique({ where: { id: saleA.payload.saleId } }), db.posOrder.findUnique({ where: { id: saleB.payload.saleId } })])
  ok('authorities after import: sale A DEVICE, sale B CENTRAL (released)', oA.refundAuthority === 'DEVICE' && oB.refundAuthority === 'CENTRAL', `${oA.refundAuthority} ${oB.refundAuthority}`)

  // ---- API with real roles ------------------------------------------------------------------
  const adminApi = s.client(await s.login(admin), A), clerkApi = s.client(await s.login(clerk), A)
  const prev = await adminApi('POST', `/pos/v2/orders/${saleA.payload.saleId}/refunds/preview`, { expectedVersion: oA.version, lines: [{ orderLineId: (await db.posOrderLine.findFirst({ where: { orderId: oA.id } })).id, quantity: '1', restock: false }] })
  ok('API: the online refund quote of a device-held sale is refused (REFUND_AUTHORITY_DEVICE)', prev.status >= 400 && JSON.stringify(prev.body).includes('REFUND_AUTHORITY_DEVICE'), `${prev.status} ${JSON.stringify(prev.body).slice(0, 160)}`)
  const denied = await clerkApi('POST', `/pos/commercial/sync/orders/${saleC.payload.saleId}/refund-authority`, { note: 'Intento sin permiso de dispositivos', acceptUnrecovered: true })
  ok('API: a role without identity.devices.revoke cannot transfer the authority', denied.status === 403, String(denied.status))

  // ---- Browser: orders history and detail ---------------------------------------------------------------
  for (const [tag, opts] of [['light-desktop', {}], ['dark-mobile', { dark: true, phone: true }]]) {
    const page = watch(await loginPage(admin, A, opts), `admin-${tag}`)
    await page.goto(`${s.urls.web}/app/m/runly.pos/pos/orders`)
    const listed = await visible(page.getByText(`#${oA.orderNumber}`, { exact: false }), 40000)
    await page.screenshot({ path: join(shots, `f02e2-erp-orders-${tag}.png`), fullPage: true })
    await page.getByRole('button', { name: new RegExp(`#${oA.orderNumber}\\b`) }).first().click()
    const dlg = page.getByRole('dialog')
    const pill = await visible(dlg.getByText('Devoluciones sólo en su caja'))
    const refundsList = await visible(dlg.getByRole('region', { name: 'Devoluciones' }).getByText(/en caja sin conexi/))
    const noRefundBtn = !(await dlg.getByRole('button', { name: 'Devolver', exact: true }).count())
    const transferBtn = await visible(dlg.getByRole('button', { name: /Transferir/ }))
    await page.screenshot({ path: join(shots, `f02e2-erp-order-device-${tag}.png`) })
    ok(`[${tag}] order detail: device authority pill, offline refund listed with its folio, no Devolver, transfer offered to the admin`, listed && pill && refundsList && noRefundBtn && transferBtn, `${listed} ${pill} ${refundsList} ${noRefundBtn} ${transferBtn}`)
    ok(`[${tag}] no horizontal overflow`, (await overflow(page)) <= 1)
    await page.context().close()
  }

  // Transfer from the ERP for the lost terminal's sale, through the real dialog.
  const page = watch(await loginPage(admin, A), 'admin-transfer')
  const oC = await db.posOrder.findUnique({ where: { id: saleC.payload.saleId } })
  await page.goto(`${s.urls.web}/app/m/runly.pos/pos/orders`)
  await visible(page.getByText(`#${oC.orderNumber}`), 40000)
  await page.getByRole('button', { name: new RegExp(`#${oC.orderNumber}\\b`) }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: /Transferir/ }).click()
  const tdlg = page.getByRole('dialog', { name: /Transferir autoridad/ })
  await tdlg.getByLabel('Motivo').fill('Caja 2 robada; devoluciones las atiende la tienda')
  await tdlg.getByText(/La caja se perdi/).click()
  await page.screenshot({ path: join(shots, 'f02e2-erp-transfer-dialog.png') })
  await tdlg.getByRole('button', { name: 'Transferir', exact: true }).click()
  await visible(page.getByText('Autoridad transferida a la instancia'), 15000)
  const after = await db.posOrder.findUnique({ where: { id: oC.id } })
  const audit = await db.auditLog.count({ where: { action: 'pos.refund.authority.transfer', entityId: oC.id } }).catch(() => -1)
  const nowRefundable = await visible(page.getByRole('dialog').getByRole('button', { name: 'Devolver', exact: true }), 15000)
  ok('transfer dialog: the lost terminal sale moves to CENTRAL with the actor in the ref, audited, and Devolver appears', after.refundAuthority === 'CENTRAL' && after.refundAuthorityRef === `transfer:${admin.id}` && audit !== 0 && nowRefundable, `${after.refundAuthority} ${after.refundAuthorityRef} audit=${audit} ${nowRefundable}`)
  await page.context().close()

  // A clerk (no identity.devices.revoke) sees the pill but not the transfer.
  const cpage = watch(await loginPage(clerk, A), 'clerk')
  await cpage.goto(`${s.urls.web}/app/m/runly.pos/pos/orders`)
  await visible(cpage.getByText(`#${oA.orderNumber}`), 40000)
  await cpage.getByRole('button', { name: new RegExp(`#${oA.orderNumber}\\b`) }).first().click()
  const cpill = await visible(cpage.getByRole('dialog').getByText('Devoluciones sólo en su caja'))
  ok('clerk role: pill shown, no transfer button', cpill && !(await cpage.getByRole('dialog').getByRole('button', { name: /Transferir/ }).count()))
  await cpage.context().close()

  // ---- Browser: sync center (refund and release operations, the conflict) -------------------------------
  for (const [tag, opts] of [['light-desktop', {}], ['dark-mobile', { dark: true, phone: true }]]) {
    const sp = watch(await loginPage(admin, A, opts), `sync-${tag}`)
    await sp.goto(`${s.urls.web}/app/m/runly.identity/identity/devices`)
    const center = await visible(sp.getByText('Sincronizacion de terminales offline'), 40000)
    await sp.getByText('Sincronizacion de terminales offline').scrollIntoViewIfNeeded().catch(() => {})
    // The attention filter (default) lists the conflicting refund; its row opens the operation detail.
    const reviewBtn = sp.getByRole('button', { name: 'Revisar' })
    const hasConflict = await visible(reviewBtn)
    await sp.screenshot({ path: join(shots, `f02e2-erp-sync-${tag}.png`), fullPage: true })
    let detail = false
    if (hasConflict) {
      await reviewBtn.first().click()
      detail = await visible(sp.getByRole('dialog').getByText(/Venta original/), 10000) && await visible(sp.getByRole('dialog').getByText(/1 x Taza de barro/), 5000)
      await sp.screenshot({ path: join(shots, `f02e2-erp-sync-op-${tag}.png`) })
    }
    ok(`[${tag}] sync center lists the refund conflict and its detail shows the original sale and the returned item by name`, center && hasConflict && detail, `${center} ${hasConflict} ${detail}`)
    ok(`[${tag}] sync center: no horizontal overflow`, (await overflow(sp)) <= 1)
    await sp.context().close()
  }
  ok('no page errors or 5xx', errors.length === 0, errors.slice(0, 4).join(' | '))
} catch (e) {
  ok('verification ran to the end', false, e?.stack ?? e)
} finally {
  await db.$disconnect().catch(() => {})
  await s.close()
  const failed = results.filter((r) => !r.ok).length
  console.log(`${results.length - failed}/${results.length} passed; shots in ${shots}`)
  process.exitCode = failed ? 1 : 0
}
