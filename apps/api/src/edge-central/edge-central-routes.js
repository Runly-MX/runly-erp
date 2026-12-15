// F03-C: HTTP surface of the central side. Two routers:
//  - createEdgeCentralAdminRouter: the administrator's (user session + identity.devices.* permissions), under /edge-central/admin.
//  - createEdgeCentralSyncRouter: what an Edge calls, authenticated by its operational key over every request
//    (requestMessage), never by a user credential; enrollment is the only call authenticated by the one-time code.
import { Hono } from 'hono'
import { verifyB64 } from '@runly/local-identity/node'
import { CommerceError } from '../routes/pos/pos-contracts.js'
import { OfflineDeviceError, createOfflineDeviceService } from '../services/offline-device-service.js'
import { resolveCompanyPermissions, hasCompanyPermission } from '../lib/company-scoped-permissions.js'
import { createEdgeCentralService } from './edge-central-service.js'
import { createEdgeCentralImport } from './edge-central-import.js'
import { requestMessage, sha256, REQUEST_SKEW_MS } from '../edge/edge-sync-protocol.js'

const errorOf = (c, err, tag) => {
  if (err instanceof CommerceError || err instanceof OfflineDeviceError || (err?.status && err?.code)) return c.json({ error: err.message, code: err.code }, err.status ?? 409)
  console.error(`[edge-central/${tag}]`, err?.message ?? err)
  return c.json({ error: 'Error interno' }, 500)
}

export function createEdgeCentral({ prisma, devices = null, now = () => Date.now(), delegationTtlMs }) {
  const deviceService = devices ?? createOfflineDeviceService({ prisma, now })
  const service = createEdgeCentralService({ prisma, devices: deviceService, now, ...(delegationTtlMs ? { delegationTtlMs } : {}) })
  const importer = createEdgeCentralImport({ prisma, devices: deviceService, now })
  return { service, importer, devices: deviceService }
}

export function createEdgeCentralAdminRouter({ prisma, getUserContext, resolveTenantContext, central }) {
  const app = new Hono()
  const { service, importer } = central
  const run = (permission, fn) => async (c) => {
    try {
      const ctx = await getUserContext(c)
      if (!ctx?.profile) return c.json({ error: 'No autorizado.' }, 401)
      const resolved = await resolveTenantContext(c, ctx)
      if (!resolved.ok) return resolved.response
      const companyId = resolved.tenant.companyId, actorId = ctx.profile.id
      if (!hasCompanyPermission(await resolveCompanyPermissions({ prisma, profileId: actorId, companyId }), permission)) return c.json({ error: 'No tienes permiso para administrar Edge.', code: 'PERMISSION_DENIED' }, 403)
      return await fn(c, { companyId, actorId }, await c.req.json().catch(() => ({})))
    } catch (err) { return errorOf(c, err, 'admin') }
  }
  const READ = 'identity.devices.read', MANAGE = 'identity.devices.provision', REVOKE = 'identity.devices.revoke'
  app.get('/edge-central/admin/edges', run(READ, async (c, ctx) => c.json({ data: await service.list(ctx) })))
  app.post('/edge-central/admin/edges', run(MANAGE, async (c, ctx, b) => c.json({ data: await service.register({ ...ctx, outletId: b.outletId, name: b.name }) }, 201)))
  app.post('/edge-central/admin/edges/:id/approve', run(MANAGE, async (c, ctx, b) => c.json({ data: await service.approve({ ...ctx, installationId: c.req.param('id'), caFingerprint: b.caFingerprint }) })))
  app.post('/edge-central/admin/edges/:id/revoke', run(REVOKE, async (c, ctx, b) => c.json({ data: await service.revoke({ ...ctx, installationId: c.req.param('id'), kind: b.kind, reason: b.reason }) })))
  app.post('/edge-central/admin/edges/:id/replace', run(REVOKE, async (c, ctx, b) => c.json({ data: await service.replaceServer({ ...ctx, installationId: c.req.param('id'), identity: b.identity, signingKey: b.signingKey, reason: b.reason }) })))
  app.post('/edge-central/admin/edges/:id/rotate', run(REVOKE, async (c, ctx, b) => c.json({ data: await service.rotateGeneration({ ...ctx, installationId: c.req.param('id'), reason: b.reason }) })))
  app.post('/edge-central/admin/edges/:id/recovery', run(REVOKE, async (c, ctx, b) => c.json({ data: await service.authorizeRecovery({ ...ctx, installationId: c.req.param('id'), reason: b.reason }) })))
  app.post('/edge-central/admin/edges/:id/stock', run(MANAGE, async (c, ctx, b) => c.json({ data: await service.assignStock({ ...ctx, installationId: c.req.param('id'), productId: b.productId, variantId: b.variantId ?? null, quantity: b.quantity, requestId: b.requestId }) })))
  app.post('/edge-central/admin/stock/:id/release', run(MANAGE, async (c, ctx, b) => c.json({ data: await service.requestRelease({ ...ctx, delegationId: c.req.param('id'), quantity: b.quantity, requestId: b.requestId }) })))
  app.post('/edge-central/admin/edges/:id/folios', run(MANAGE, async (c, ctx, b) => c.json({ data: await service.delegateFolios({ ...ctx, installationId: c.req.param('id'), terminalId: b.terminalId, code: b.code, size: b.size ?? 500, requestId: b.requestId }) })))
  app.get('/edge-central/admin/receipts', run(READ, async (c, ctx) => {
    const q = c.req.query()
    const rows = await prisma.edgeSyncReceipt.findMany({ where: { companyId: ctx.companyId, ...(q.edgeId ? { edgeId: q.edgeId } : {}), ...(q.state ? { state: q.state } : {}) }, orderBy: { cursor: 'desc' }, take: Math.min(Number(q.limit) || 50, 200),
      select: { id: true, edgeId: true, eventId: true, cursor: true, opId: true, opType: true, terminalId: true, state: true, reasonCode: true, centralRef: true, localAt: true, receivedAt: true, appliedAt: true } })
    return c.json({ data: rows.map((r) => ({ ...r, cursor: String(r.cursor) })) })
  }))
  app.post('/edge-central/admin/receipts/:id/resolve', run(MANAGE, async (c, ctx, b) => c.json({ data: await importer.resolve({ ...ctx, receiptId: c.req.param('id'), action: b.action, note: b.note }) })))
  return app
}

export function createEdgeCentralSyncRouter({ prisma, central, now = () => Date.now() }) {
  const app = new Hono()
  const { service, importer, devices } = central
  const MAX_BODY = 32 * 1024 * 1024

  app.post('/edge-central/enroll', async (c) => {
    try { return c.json({ data: await service.enroll(await c.req.json().catch(() => ({}))) }) } catch (err) { return errorOf(c, err, 'enroll') }
  })

  /** Proof over the exact path+query and body. Revoked Edges only reach the event inbox inside an authorized recovery window. */
  async function authenticate(c, raw, { allowRecovery = false } = {}) {
    const edgeId = c.req.header('x-runly-edge') ?? '', ts = Number(c.req.header('x-runly-timestamp')), proof = c.req.header('x-runly-proof') ?? ''
    const row = edgeId ? await prisma.edgeInstallation.findUnique({ where: { edgeId } }) : null
    if (!row?.signingKey || !Number.isFinite(ts) || Math.abs(now() - ts) > REQUEST_SKEW_MS) return { error: c.json({ error: 'Edge no autenticado.', code: 'EDGE_UNAUTHENTICATED' }, 401) }
    const u = new URL(c.req.url)
    const message = requestMessage({ centralInstanceId: await devices.instanceId(), edgeId, timestamp: ts, path: u.pathname + u.search, bodyHash: sha256(raw) })
    if (!await verifyB64(row.signingKey, message, proof)) return { error: c.json({ error: 'Edge no autenticado.', code: 'EDGE_UNAUTHENTICATED' }, 401) }
    if (row.status === 'AWAITING_APPROVAL' || row.status === 'PENDING_ENROLLMENT') return { error: c.json({ error: 'El Edge espera la aprobación del administrador.', code: 'EDGE_NOT_APPROVED' }, 403) }
    if (row.status === 'REVOKED' && !(allowRecovery && row.recoveryUntil && row.recoveryUntil.getTime() > now())) {
      return { error: c.json({ error: 'El Edge fue revocado.', code: 'EDGE_REVOKED', revokedAt: row.revokedAt, kind: row.revocationKind }, 403) }
    }
    return { row }
  }
  const route = (fn, opts) => async (c) => {
    try {
      const raw = Buffer.from(await c.req.arrayBuffer())
      if (raw.length > MAX_BODY) return c.json({ error: 'Solicitud demasiado grande.', code: 'TOO_LARGE' }, 413)
      const auth = await authenticate(c, raw, opts)
      if (auth.error) return auth.error
      let body = {}
      if (raw.length) { try { body = JSON.parse(raw.toString('utf8')) } catch { return c.json({ error: 'JSON inválido.', code: 'BAD_JSON' }, 400) } }
      await prisma.edgeInstallation.update({ where: { id: auth.row.id }, data: { lastSeenAt: new Date(now()) } })
      return await fn(c, auth.row, body)
    } catch (err) { return errorOf(c, err, 'sync') }
  }
  app.get('/edge-central/edge/state', route(async (c, row) => c.json({ data: await service.state(row, { exact: c.req.header('x-runly-quantity') === 'exact-v1' }) })))
  app.get('/edge-central/edge/bundle', route(async (c, row) => {
    const b = await service.bundle(row)
    if (c.req.query('have') === b.version) return c.json({ data: { version: b.version, unchanged: true } })
    await prisma.edgeInstallation.update({ where: { id: row.id }, data: { bundleVersion: b.version } })
    return c.json({ data: b })
  }))
  app.post('/edge-central/edge/events', route(async (c, row, b) => c.json({ data: { acks: await importer.ingest(row, b.events) } }), { allowRecovery: true }))
  app.post('/edge-central/edge/events/status', route(async (c, row, b) => c.json({ data: { acks: await importer.status(row, b.eventIds) } }), { allowRecovery: true }))
  app.post('/edge-central/edge/stock/release', route(async (c, row, b) => c.json({ data: await service.applyRelease(row, b) })))
  return app
}
