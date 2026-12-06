import { Hono } from 'hono'
import { createOfflineDeviceService, OfflineDeviceError } from '../services/offline-device-service.js'
import { createOfflineCatalogProjectionService } from '../services/offline-catalog-projection-service.js'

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
  return app
}
