import { Hono } from 'hono'
import { createOfflineDeviceService, OfflineDeviceError } from '../services/offline-device-service.js'
import { createOfflineCatalogProjectionService } from '../services/offline-catalog-projection-service.js'
import { createPosFolioService } from './pos/pos-folio-service.js'
import { createPosQuotaService } from './pos/pos-quota-service.js'
import { createPosReceiptProfileService } from './pos/pos-receipt-profile-service.js'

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
  app.get('/offline-devices', run(async (c, ctx) => c.json({ data: await devices.list(ctx) })))
  app.post('/offline-devices/provision', run(async (c, ctx) => c.json({ data: await devices.provision({ ...ctx, body: await body(c) }) }, 201)))
  app.post('/offline-devices/:id/renew', run(async (c, ctx) => {
    const result = await devices.renew({ ...ctx, deviceId: c.req.param('id'), body: await body(c) })
    return c.json({ data: result }, result.status === 'REVOKED' ? 410 : 200)
  }))
  app.post('/offline-devices/:id/revoke', run(async (c, ctx) => c.json({ data: await devices.revoke({ ...ctx, deviceId: c.req.param('id'), reason: (await body(c)).reason }) })))
  return app
}

// F01-E: device-authenticated read of the cashier catalog projection. NO user session (the device proves possession
// of its provisioned key); mount it without the user auth middleware.
export function createOfflineDeviceSyncRouter({ prisma, service, projection, supabaseAdmin, now }) {
  const app = new Hono()
  const devices = service ?? createOfflineDeviceService({ prisma })
  const catalog = projection ?? createOfflineCatalogProjectionService({ prisma, instanceId: devices.instanceId, supabaseAdmin, ...(now ? { now } : {}) })
  app.get('/offline-devices/sync/catalog', async (c) => {
    try {
      const u = new URL(c.req.url)
      const device = await catalog.authenticate({
        deviceId: c.req.header('x-runly-device'), timestamp: c.req.header('x-runly-timestamp'), proof: c.req.header('x-runly-proof'), signed: Buffer.from(u.pathname + u.search),
      })
      return c.json(await catalog.page({ device, cursor: u.searchParams.get('cursor'), limit: u.searchParams.get('limit') }))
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
      const { requestId, restoreEpoch, size } = JSON.parse(raw.toString() || '{}')
      if (!device.terminalId) throw new OfflineDeviceError('El dispositivo no tiene terminal asignada.', 409, 'NO_TERMINAL')
      const folios = createPosFolioService({ prisma })
      const series = await folios.deviceSeries({ companyId: device.companyId, terminalId: device.terminalId })
      if (!series) throw new OfflineDeviceError('La terminal no tiene una serie de folios para dispositivo.', 409, 'NO_SERIES')
      const lease = await folios.grantLease({ companyId: device.companyId, seriesId: series.id, deviceId: device.id, size: Number(size) || 500, restoreEpoch: Number(restoreEpoch) || 0, requestId })
      return c.json({ series: { seriesId: series.id, code: series.code, outletId: series.outletId, terminalId: series.terminalId, generation: series.generation, status: series.status },
        lease: { leaseId: lease.leaseId, seriesId: series.id, from: lease.from, to: lease.to, epoch: lease.epoch }, replayed: Boolean(lease.replayed) })
    } catch (err) { return fail(c, err) }
  })
  app.get('/offline-devices/sync/stock-quotas', async (c) => {
    try {
      const device = await deviceFor(c)
      if (!device.terminalId) throw new OfflineDeviceError('El dispositivo no tiene terminal asignada.', 409, 'NO_TERMINAL')
      return c.json({ quotas: await createPosQuotaService({ prisma }).forDevice({ companyId: device.companyId, terminalId: device.terminalId }), serverTime: Date.now() })
    } catch (err) { return fail(c, err) }
  })
  // F02-D: receipt profile + outlet/terminal names for offline receipts (signed read, no user session).
  app.get('/offline-devices/sync/receipt-profile', async (c) => {
    try {
      const device = await deviceFor(c)
      return c.json(await createPosReceiptProfileService({ prisma }).forDevice({ companyId: device.companyId, outletId: device.branchId, terminalId: device.terminalId }))
    } catch (err) { return fail(c, err) }
  })
  return app
}
