import { createCatalogPriceRules } from './catalog/catalog-price-rules.js'
import { Hono } from 'hono'
import { createOfflineDeviceService, OfflineDeviceError } from '../services/offline-device-service.js'
import { createOfflineCatalogProjectionService } from '../services/offline-catalog-projection-service.js'
import { createPosFolioService } from './pos/pos-folio-service.js'
import { createPosQuotaService } from './pos/pos-quota-service.js'
import { createPosReceiptProfileService } from './pos/pos-receipt-profile-service.js'
import { createHash } from 'node:crypto'
import { verifyB64 } from '@runly/local-identity/node'
import { createPosCommerceImportService } from './pos/pos-commerce-import-service.js'
import { createPosCommerceRecoveryService } from './pos/pos-commerce-recovery-service.js'
import { createPosCustomerService } from './pos/pos-customer-service.js'
import { createPosPaymentReviewService } from './pos/pos-payment-review-service.js'
import { createPosCardTerminalService } from './pos/pos-card-terminal-service.js'
import { createPosQuoteService } from './pos/pos-quote-service.js'
import { resolveCompanyPermissions, hasCompanyPermission } from '../lib/company-scoped-permissions.js'

// F01-C device provisioning. Every route needs a signed-in user and a resolved company; the service checks
// identity.devices.* (or, for renewal, that the caller is a user of the device's grant).
export function createOfflineDevicesRouter({ prisma, getUserContext, resolveTenantContext, service }) {
  const app = new Hono()
  const devices = service ?? createOfflineDeviceService({ prisma })

  async function context(c) {
    const ctx = await getUserContext(c)
    if (!ctx?.profile) return { error: c.json({ error: 'No autorizado.' }, 401) }
    const resolved = await resolveTenantContext(c, ctx)
    if (!resolved.ok) return { error: resolved.response }
    return { companyId: resolved.tenant.companyId, actorId: ctx.profile.id }
  }
  const run = (fn) => async (c) => {
    try {
      const ctx = await context(c)
      if (ctx.error) return ctx.error
      return await fn(c, ctx)
    } catch (err) {
      if (err instanceof OfflineDeviceError) return c.json({ error: err.message, code: err.code }, err.status)
      console.error('[offline-devices]', err?.message ?? err)
      return c.json({ error: 'Error interno' }, 500)
    }
  }
  const body = async (c) => c.req.json().catch(() => ({}))

  app.get('/offline-devices/trust', run(async (c) => c.json({ data: await devices.trust() })))
  // F02-F provisioning from the terminal: no company header needed for the first step (list of companies).
  app.get('/offline-devices/provision-options', async (c) => {
    try {
      const ctx = await getUserContext(c)
      if (!ctx?.profile) return c.json({ error: 'No autorizado.' }, 401)
      return c.json({ data: await devices.provisionOptions({ actorId: ctx.profile.id, companyId: c.req.query('companyId') || null, appId: c.req.query('appId') || 'runly.pos' }) })
    } catch (err) {
      if (err instanceof OfflineDeviceError) return c.json({ error: err.message, code: err.code }, err.status)
      console.error('[offline-devices]', err?.message ?? err)
      return c.json({ error: 'Error interno' }, 500)
    }
  })
  app.get('/offline-devices', run(async (c, ctx) => c.json({ data: await devices.list(ctx) })))
  app.post('/offline-devices/provision', run(async (c, ctx) => c.json({ data: await devices.provision({ ...ctx, body: await body(c) }) }, 201)))
  app.post('/offline-devices/:id/renew', run(async (c, ctx) => {
    const result = await devices.renew({ ...ctx, deviceId: c.req.param('id'), body: await body(c) })
    return c.json({ data: result }, result.status === 'REVOKED' ? 410 : 200)
  }))
  app.post('/offline-devices/:id/revoke', run(async (c, ctx) => c.json({ data: await devices.revoke({ ...ctx, deviceId: c.req.param('id'), ...(({ reason, kind }) => ({ reason, kind }))(await body(c)) }) })))
  return app
}

// F01-E: device-authenticated read of the cashier catalog projection. NO user session (the device proves possession
// of its provisioned key); mount it without the user auth middleware.
export function createOfflineDeviceSyncRouter({ prisma, service, projection, supabaseAdmin, now, sharedStock = false, exactShared = false, commercialAuthority = null, commerceHold = null, leaseReattest = null, restoreReconcile = null, signGrant = null }) {
  const app = new Hono()
  const devices = service ?? createOfflineDeviceService({ prisma })
  const catalog = projection ?? createOfflineCatalogProjectionService({ prisma, instanceId: devices.instanceId, supabaseAdmin, ...(now ? { now } : {}) })
  app.get('/offline-devices/sync/catalog', async (c) => {
    try {
      const u = new URL(c.req.url)
      const device = await catalog.authenticate({
        deviceId: c.req.header('x-runly-device'), timestamp: c.req.header('x-runly-timestamp'), proof: c.req.header('x-runly-proof'), signed: Buffer.from(u.pathname + u.search),
      })
      const page = await catalog.page({ device, cursor: u.searchParams.get('cursor'), limit: u.searchParams.get('limit'), exact: c.req.header('x-runly-quantity') === 'exact-v1' && (!sharedStock || (typeof exactShared === 'function' ? exactShared() : exactShared)) })
      // Someone deactivated in Runly stops on the register at its next sync, not when the authorization is renewed.
      return c.json(page.hasMore || !devices.activePeople ? page : { ...page, people: await devices.activePeople(device) })
    } catch (err) {
      if (err instanceof OfflineDeviceError) return c.json({ error: err.message, code: err.code }, err.status)
      if (err?.status && err?.code) return c.json({ error: err.message, code: err.code }, err.status)
      console.error('[offline-devices/sync]', err?.message ?? err)
      return c.json({ error: 'Error interno' }, 500)
    }
  })
  // ---- F02-B: folio leases and terminal stock quotas, authenticated by the device's proof (no user session) ----
  const fail = (c, err) => {
    if (err instanceof OfflineDeviceError || (err?.status && err?.code)) return c.json({ error: err.message, code: err.code }, err.status)
    console.error('[offline-devices/sync]', err?.message ?? err)
    return c.json({ error: 'Error interno' }, 500)
  }
  const deviceFor = async (c, raw) => {
    const u = new URL(c.req.url)
    return catalog.authenticate({ deviceId: c.req.header('x-runly-device'), timestamp: c.req.header('x-runly-timestamp'), proof: c.req.header('x-runly-proof'), signed: raw ?? Buffer.from(u.pathname + u.search) })
  }
  app.post('/offline-devices/sync/folio-lease', async (c) => {
    try {
      const raw = Buffer.from(await c.req.arrayBuffer())
      const device = await deviceFor(c, raw)
      const { requestId, restoreEpoch, size, purpose, highWater } = JSON.parse(raw.toString() || '{}')
      if (!device.terminalId) throw new OfflineDeviceError('El dispositivo no tiene terminal asignada.', 409, 'NO_TERMINAL')
      const folios = createPosFolioService({ prisma })
      const series = await folios.deviceSeries({ companyId: device.companyId, terminalId: device.terminalId })
      if (!series) throw new OfflineDeviceError('La terminal no tiene una serie de folios para dispositivo.', 409, 'NO_SERIES')
      const lease = await folios.grantLease({ companyId: device.companyId, seriesId: series.id, deviceId: device.id, size: Number(size) || 500, restoreEpoch: Number(restoreEpoch) || 0, requestId, floor: Number(highWater) || 0 })
      const out = { leaseId: lease.leaseId, seriesId: series.id, from: lease.from, to: lease.to, epoch: lease.epoch, purpose: purpose === 'CONTINGENCY' ? 'CONTINGENCY' : 'NORMAL' }
      // F03-E: an Edge signs the grant; the register keeps it as the only accepted evidence after a restore.
      if (signGrant) out.evidence = await signGrant({ ...out, series: series.code, outletId: series.outletId, terminalId: series.terminalId }, device)
      return c.json({ series: { seriesId: series.id, code: series.code, outletId: series.outletId, terminalId: series.terminalId, generation: series.generation, status: series.status },
        lease: out, replayed: Boolean(lease.replayed) })
    } catch (err) { return fail(c, err) }
  })
  app.get('/offline-devices/sync/stock-quotas', async (c) => {
    try {
      const device = await deviceFor(c)
      if (!device.terminalId) throw new OfflineDeviceError('El dispositivo no tiene terminal asignada.', 409, 'NO_TERMINAL')
      return c.json({ quotas: await createPosQuotaService({ prisma }).forDevice({ companyId: device.companyId, terminalId: device.terminalId, exact: c.req.header('x-runly-quantity') === 'exact-v1' }), serverTime: Date.now() })
    } catch (err) { return fail(c, err) }
  })
  // AirFlow D2: the company's POS customers, minimal (id, display name, price group): no phone, email, address, credit or points.
  app.get('/offline-devices/sync/customers', async (c) => {
    try {
      const device = await deviceFor(c)
      // shortcut: full list capped at 5000 on every sync; page it by cursor when a company has more POS customers.
      const rows = await prisma.$queryRaw`SELECT p.contact_id::text AS id, c.name, p.price_group AS "priceGroup" FROM pos_customer_profile p JOIN contact c ON c.id = p.contact_id
        WHERE p.company_id = ${device.companyId}::uuid AND p.enabled = true AND c.company_id = ${device.companyId}::uuid AND c.enabled = true ORDER BY c.name, p.contact_id LIMIT 5000`
      return c.json({ customers: rows, serverTime: Date.now() })
    } catch (err) { return fail(c, err) }
  })
  // AirFlow D2: one product photo as a small WebP for the register's cache (verified by the SHA-256 it is sent with).
  app.get('/offline-devices/sync/catalog-image', async (c) => {
    try {
      const device = await deviceFor(c)
      if (!catalog.image) throw new OfflineDeviceError('Foto no disponible.', 404, 'IMAGE_UNAVAILABLE')
      const { bytes, sha256 } = await catalog.image({ device, ref: new URL(c.req.url).searchParams.get('ref') })
      return new Response(bytes, { headers: { 'content-type': 'image/webp', 'x-runly-sha256': sha256, 'cache-control': 'no-store' } })
    } catch (err) { return fail(c, err) }
  })
  // F05-C: the company's versioned price rule set (public commercial data, like the catalog); the register evaluates it offline.
  app.get('/offline-devices/sync/price-rules', async (c) => {
    try {
      const device = await deviceFor(c)
      return c.json({ ...(await createCatalogPriceRules({ prisma }).ruleSet(device.companyId)), serverTime: Date.now() })
    } catch (err) { return fail(c, err) }
  })
  // ---- F02-E: commercial synchronization and revoked-device recovery (device proof over the exact body) ----
  const COMMERCE_CAPS = ['pos.sale.create', 'pos.session.open']
  const MAX_SYNC_BYTES = 16 * 1024 * 1024
  const clock = now ?? (() => Date.now())
  const importer = createPosCommerceImportService({ prisma, sign: devices.sign, instanceId: devices.instanceId, now: clock, sharedStock, exactShared, commercialAuthority })
  const recovery = createPosCommerceRecoveryService({ prisma, devices, importer, now: clock })
  // Same proof as every sync route; a REVOKED device may still prove possession, but only the recovery route accepts it.
  async function proven(c, raw, { allowRevoked = false } = {}) {
    const deviceId = c.req.header('x-runly-device'), ts = Number(c.req.header('x-runly-timestamp'))
    if (!/^[0-9a-f-]{36}$/i.test(deviceId ?? '')) throw new OfflineDeviceError('Dispositivo desconocido.', 401, 'BAD_PROOF')
    if (!Number.isFinite(ts) || Math.abs(clock() - ts) > 5 * 60_000) throw new OfflineDeviceError('Hora del dispositivo fuera de rango.', 401, 'CLOCK_SKEW')
    const device = await prisma.offlineDevice.findUnique({ where: { id: deviceId } })
    const signed = `runly.sync/v1|${await devices.instanceId()}|${deviceId}|${ts}|${createHash('sha256').update(raw).digest('hex')}`
    if (!device || !(await verifyB64(device.publicKey, signed, String(c.req.header('x-runly-proof') ?? '')))) throw new OfflineDeviceError('Prueba del dispositivo inválida.', 401, 'BAD_PROOF')
    if (device.status !== 'ACTIVE' && !allowRevoked) throw new OfflineDeviceError('El dispositivo fue revocado.', 410, 'REVOKED')
    if (!device.capabilities.some((x) => COMMERCE_CAPS.includes(x))) throw new OfflineDeviceError('Sin capacidad comercial.', 403, 'NO_CAPABILITY')
    if (!device.terminalId) throw new OfflineDeviceError('El dispositivo no tiene terminal asignada.', 409, 'NO_TERMINAL')
    return device
  }
  const rawBody = async (c) => {
    if (Number(c.req.header('content-length') ?? 0) > MAX_SYNC_BYTES) throw new OfflineDeviceError('Lote demasiado grande.', 413, 'TOO_LARGE')
    const raw = Buffer.from(await c.req.arrayBuffer())
    if (raw.length > MAX_SYNC_BYTES) throw new OfflineDeviceError('Lote demasiado grande.', 413, 'TOO_LARGE')
    return raw
  }
  const parse = (raw) => { try { return JSON.parse(raw.toString('utf8') || '{}') } catch { throw new OfflineDeviceError('JSON inválido.', 400, 'INVALID') } }
  app.post('/offline-devices/sync/commerce', async (c) => {
    try {
      const raw = await rawBody(c)
      const device = await proven(c, raw)
      const { ops } = parse(raw)
      // F03-D: a restored Edge in quarantine leaves new operations unanswered (they stay pending on the register).
      const held = commerceHold && Array.isArray(ops) ? await Promise.all(ops.map((op) => commerceHold(op, device))) : []
      const acks = await importer.ingest(device, held.length ? ops.filter((_, i) => !held[i]) : ops)
      return c.json({ acks, held: held.filter(Boolean).length, serverTime: clock() })
    } catch (err) { return fail(c, err) }
  })
  // F03-D: only a restored Edge in quarantine passes leaseReattest; everywhere else this route does not exist.
  app.post('/offline-devices/sync/folio-reattest', async (c) => {
    if (!leaseReattest) return c.json({ error: 'No encontrado.', code: 'NOT_FOUND' }, 404)
    try {
      const raw = await rawBody(c)
      const device = await proven(c, raw)
      const r = await leaseReattest(device, parse(raw).leases)
      return r ? c.json({ results: r, serverTime: clock() }) : c.json({ error: 'No hay una recuperación en curso.', code: 'NO_RECOVERY' }, 409)
    } catch (err) { return fail(c, err) }
  })
  // F03-E: clock-free restore reconciliation (boundary sequence + which acknowledged operations the restore lacks).
  app.post('/offline-devices/sync/restore-reconcile', async (c) => {
    if (!restoreReconcile) return c.json({ error: 'No encontrado.', code: 'NOT_FOUND' }, 404)
    try {
      const raw = await rawBody(c)
      const device = await proven(c, raw)
      const r = await restoreReconcile(device, parse(raw))
      if (r.code === 'NO_RECOVERY') return c.json({ error: 'No hay una recuperación en curso.', code: 'NO_RECOVERY' }, 409)
      if (r.code) return c.json({ error: 'Solicitud inválida.', code: r.code }, 400)
      return c.json({ ...r, serverTime: clock() })
    } catch (err) { return fail(c, err) }
  })
  app.post('/offline-devices/sync/commerce-recovery', async (c) => {
    try {
      const raw = await rawBody(c)
      const device = await proven(c, raw, { allowRevoked: true })
      return c.json({ ...(await recovery.receive({ companyId: device.companyId, pkg: parse(raw), expectDeviceId: device.id })), serverTime: clock() })
    } catch (err) { return fail(c, err) }
  })
  // ---- AirFlow closure D1/D2: online-only tenders. The device proof covers the body (operator included); the central still
  // checks that operator's permission and that the company has the method enabled. An Edge never mounts these paths.
  const customers = createPosCustomerService({ prisma })
  const reviews = createPosPaymentReviewService({ prisma })
  const tenderGate = async (device, operatorId, kind) => {
    if (!/^[0-9a-f-]{36}$/i.test(operatorId ?? '')) throw new OfflineDeviceError('Operador inválido.', 400, 'VALIDATION_ERROR')
    if (!hasCompanyPermission(await resolveCompanyPermissions({ prisma, profileId: operatorId, companyId: device.companyId }), 'pos.payments.create')) throw new OfflineDeviceError('El operador no puede cobrar con este método.', 403, 'CAPABILITY_DENIED')
    if (!await prisma.posPaymentMethod.findFirst({ where: { companyId: device.companyId, kind, enabled: true }, select: { id: true } })) throw new OfflineDeviceError('La empresa no tiene activo este método de pago.', 409, 'METHOD_DISABLED')
  }
  const signedRoute = (path, fn) => app.post(path, async (c) => {
    try {
      const raw = await rawBody(c)
      const device = await proven(c, raw)
      return c.json({ ...(await fn(device, parse(raw))), serverTime: clock() })
    } catch (err) { return fail(c, err) }
  })
  signedRoute('/offline-devices/sync/tender-authorize', async (device, b) => {
    await tenderGate(device, b.operatorId, b.method)
    return { hold: await customers.authorizeHold({ companyId: device.companyId, deviceId: device.id, operatorId: b.operatorId, attemptId: b.attemptId, method: b.method, contactId: b.contactId, amount: b.amount }) }
  })
  signedRoute('/offline-devices/sync/tender-release', async (device, b) => ({ hold: await customers.releaseHold({ companyId: device.companyId, actorId: null, deviceId: device.id, attemptId: String(b.attemptId ?? ''), method: b.method === 'POINTS' ? 'POINTS' : 'CREDIT', note: 'Liberada por la caja' }) }))
  signedRoute('/offline-devices/sync/transfer-request', async (device, b) => {
    await tenderGate(device, b.operatorId, 'TRANSFER')
    return { transfer: await reviews.requestTransfer({ companyId: device.companyId, deviceId: device.id, operatorId: b.operatorId, attemptId: b.attemptId, amount: b.amount, reference: b.reference, bank: b.bank }) }
  })
  // Charges on the terminal connected to this register. The sale keeps the code of the approved charge, and its import matches both.
  const cards = createPosCardTerminalService({ prisma })
  const cardScope = (device, b) => {
    if (!/^[0-9a-f-]{36}$/i.test(b.attemptId ?? '')) throw new OfflineDeviceError('Intento de cobro inválido.', 400, 'VALIDATION_ERROR')
    return { companyId: device.companyId, deviceId: device.id, attemptId: b.attemptId }
  }
  const usedCodes = (b) => (Array.isArray(b.used) ? b.used.slice(0, 20).map(String) : [])
  signedRoute('/offline-devices/sync/card-context', async (device, b) => cards.context({ ...cardScope(device, b), terminalId: device.terminalId, used: usedCodes(b) }))
  signedRoute('/offline-devices/sync/card-charge', async (device, b) => {
    await tenderGate(device, b.operatorId, 'CARD')
    return { charge: await cards.start({ ...cardScope(device, b), terminalId: device.terminalId, actorId: b.operatorId, used: usedCodes(b), amount: b.amount }) }
  })
  signedRoute('/offline-devices/sync/card-status', async (device, b) => ({ charge: await cards.status({ ...cardScope(device, b), id: String(b.chargeId ?? '') }) }))
  signedRoute('/offline-devices/sync/card-cancel', async (device, b) => ({ charge: await cards.cancel({ ...cardScope(device, b), id: String(b.chargeId ?? '') }) }))
  signedRoute('/offline-devices/sync/card-simulate', async (device, b) => ({ charge: await cards.simulate({ ...cardScope(device, b), id: String(b.chargeId ?? '') }, b.approved === true) }))
  // Returns the money to the card; the register then records its refund with the code this gives back.
  signedRoute('/offline-devices/sync/card-refund', async (device, b) => {
    if (!/^[0-9a-f-]{36}$/i.test(b.operatorId ?? '') || !/^[A-Z0-9]{4,12}$/.test(b.authCode ?? '') || !/^\d{1,10}(\.\d{1,2})?$/.test(b.amount ?? '')) throw new OfflineDeviceError('Devolución inválida.', 400, 'VALIDATION_ERROR')
    if (!hasCompanyPermission(await resolveCompanyPermissions({ prisma, profileId: b.operatorId, companyId: device.companyId }), 'pos.refunds.create')) throw new OfflineDeviceError('El operador no puede devolver.', 403, 'CAPABILITY_DENIED')
    return { refund: await cards.refund({ companyId: device.companyId, actorId: b.operatorId, where: { deviceId: device.id, code: b.authCode }, amount: b.amount }) }
  })
  // AirFlow closure D: quotes from the register. The central prices them (historic snapshot) and keeps them; the register
  // lists, refreshes and charges them online. Charging pins the quoted lines; the import verifies them against the quote.
  const quotes = createPosQuoteService({ prisma, recovery: null })
  const quoteGate = async (device, operatorId) => {
    if (!/^[0-9a-f-]{36}$/i.test(operatorId ?? '')) throw new OfflineDeviceError('Operador inválido.', 400, 'VALIDATION_ERROR')
    const perms = await resolveCompanyPermissions({ prisma, profileId: operatorId, companyId: device.companyId })
    if (!['pos.orders.create', 'pos.caja.operate'].some((k) => hasCompanyPermission(perms, k))) throw new OfflineDeviceError('El operador no puede cotizar.', 403, 'CAPABILITY_DENIED')
  }
  const wire = (v) => ({ ...v, validUntilMs: new Date(v.validUntil).getTime() }) // the register compares integers, never parses dates
  const ownQuote = async (device, id) => {
    const q = /^[0-9a-f-]{36}$/i.test(id ?? '') ? await prisma.posQuote.findFirst({ where: { id, companyId: device.companyId, outletId: device.branchId } }) : null
    if (!q) throw new OfflineDeviceError('Cotización no encontrada en esta sucursal.', 404, 'NOT_FOUND')
    return q
  }
  signedRoute('/offline-devices/sync/quote-create', async (device, b) => {
    await quoteGate(device, b.operatorId)
    return { quote: wire(await quotes.create(device.companyId, b.operatorId, { outletId: device.branchId, contactId: b.contactId ?? null, lines: b.lines, validDays: b.validDays, note: b.note ?? null })) }
  })
  signedRoute('/offline-devices/sync/quotes', async (device, b) => {
    await quoteGate(device, b.operatorId)
    const n = Number.parseInt(b.number, 10)
    const rows = await prisma.posQuote.findMany({ where: { companyId: device.companyId, outletId: device.branchId, ...(Number.isInteger(n) && n > 0 ? { number: n } : {}) }, orderBy: { number: 'desc' }, take: 30 })
    return { quotes: rows.map((q) => wire(quotes.view(q))) }
  })
  signedRoute('/offline-devices/sync/quote-get', async (device, b) => { await quoteGate(device, b.operatorId); return { quote: wire(quotes.view(await ownQuote(device, b.quoteId))) } })
  signedRoute('/offline-devices/sync/quote-refresh', async (device, b) => { await quoteGate(device, b.operatorId); await ownQuote(device, b.quoteId); return { quote: wire(await quotes.refresh(device.companyId, b.operatorId, b.quoteId, { validDays: b.validDays })) } })
  signedRoute('/offline-devices/sync/quote-cancel', async (device, b) => { await quoteGate(device, b.operatorId); await ownQuote(device, b.quoteId); return { quote: wire(await quotes.setStatus(device.companyId, b.operatorId, b.quoteId, 'CANCELLED')) } })
  signedRoute('/offline-devices/sync/transfer-status', async (device, b) => ({ transfer: await reviews.transferStatus({ companyId: device.companyId, deviceId: device.id, attemptId: b.attemptId }) }))
  // F02-D: receipt profile + outlet/terminal names for offline receipts (signed read, no user session).
  app.get('/offline-devices/sync/receipt-profile', async (c) => {
    try {
      const device = await deviceFor(c)
      return c.json(await createPosReceiptProfileService({ prisma, supabaseAdmin }).forDevice({ companyId: device.companyId, outletId: device.branchId, terminalId: device.terminalId, need: (c.req.query('need') ?? '').split(',').filter(Boolean).slice(0, 20), needLogo: (c.req.query('needLogo') ?? '').split(',').filter(Boolean).slice(0, 10) }))
    } catch (err) { return fail(c, err) }
  })
  return app
}
