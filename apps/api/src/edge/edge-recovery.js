// F03-D checkpoint 3: an Edge restored from a backup starts in RECOVERY_REQUIRED (quarantine).
//
// The restored database is the backup's: sales the registers made after the backup exist only on the registers. The
// Edge therefore publishes the restore (restoreId + backup time) on its public identity, every register re-delivers
// the operations acknowledged after that time (idempotent by operation id: what the backup already had is DUPLICATE,
// the rest is APPLIED again with the same folio and payload), and until an administrator closes the recovery:
//   - NEW commercial operations (made after the restore) get no answer and stay pending on the register, so nothing
//     new consumes stock that a not-yet-re-delivered sale had already taken;
//   - stock, catalog, contingency and folio administration is refused (EDGE_RECOVERY_REQUIRED).
// Folio ranges cannot repeat either way: every lease request carries the register's high-water mark, and while
// quarantined a register re-declares the leases it holds, so ranges granted after the backup are known again.
import { Hono } from 'hono'
import { OP_TYPES, localAtOf } from '../routes/pos/pos-commerce-import-service.js'
import { createPosFolioService } from '../routes/pos/pos-folio-service.js'

export const RECOVERY_CONFIG = 'edge_recovery'

export function createEdgeRecovery({ prisma, now = () => Date.now(), audit = async () => {} }) {
  let cached
  const load = async () => (cached ??= JSON.parse((await prisma.instanceConfig.findUnique({ where: { key: RECOVERY_CONFIG } }))?.value ?? 'null'))
  const quarantined = async () => (await load())?.state === 'RECOVERY_REQUIRED'
  return {
    load,
    quarantined,
    /** Public part for registers: they compare restoreId with the last one they handled. */
    publicView: async () => { const r = await load(); return r ? { restoreId: r.restoreId, since: r.since, state: r.state } : null },
    /** Commerce ops the Edge must not process yet: created after the restore while quarantined. */
    hold: async (op) => {
      const r = await load()
      if (r?.state !== 'RECOVERY_REQUIRED') return false
      const t = Number(localAtOf(OP_TYPES[op?.opType], op?.payload ?? {}))
      return !Number.isFinite(t) || t >= r.restoredAt
    },
    /** A register re-declares its leases (the backup may have lost ranges granted after it). null = not in recovery. */
    async reattest(device, leases) {
      if (!(await quarantined()) || !device.terminalId) return null
      const folios = createPosFolioService({ prisma })
      const results = []
      for (const lease of (Array.isArray(leases) ? leases : []).slice(0, 20)) results.push(await folios.reattestLease({ companyId: device.companyId, deviceId: device.id, terminalId: device.terminalId, lease }))
      if (results.some((r) => r.state === 'REATTESTED')) await audit('edge.recovery.lease_reattested', null, { deviceId: device.id, leases: results.filter((r) => r.state === 'REATTESTED').map((r) => ({ leaseId: r.leaseId, from: r.from, to: r.to })) })
      return results
    },
    async complete(actorId) {
      const r = await load()
      if (r?.state !== 'RECOVERY_REQUIRED') return null
      const next = { ...r, state: 'RECOVERED', completedAt: now(), completedBy: actorId ?? null }
      await prisma.instanceConfig.update({ where: { key: RECOVERY_CONFIG }, data: { value: JSON.stringify(next) } })
      cached = next
      return next
    },
  }
}

/** Middleware: administrative writes are refused while quarantined (the recovery routes themselves stay open). */
export function recoveryGuard(recovery) {
  return async (c, next) => {
    const p = c.req.path
    if (c.req.method !== 'GET' && (p.startsWith('/edge/admin/') || p.startsWith('/edge/terminals/') || p.startsWith('/edge/catalog/')) && !p.startsWith('/edge/admin/recovery') && await recovery.quarantined())
      return c.json({ error: 'El Edge fue restaurado y espera que las cajas entreguen sus operaciones. Cierra la recuperación primero.', code: 'EDGE_RECOVERY_REQUIRED' }, 409)
    await next()
  }
}

/** Administrator view: restore facts plus per-register delivered operations since the backup. */
export function createEdgeRecoveryRouter({ prisma, admin, recovery, scope, audit }) {
  const app = new Hono()
  app.get('/edge/admin/recovery', admin, async (c) => {
    const r = await recovery.load()
    if (!r) return c.json({ data: { state: 'NONE' } })
    const since = new Date(r.since)
    const orders = await prisma.posOrder.groupBy({ by: ['terminalId'], where: { companyId: scope.companyId, openedAt: { gte: since } }, _count: true }).catch(() => [])
    return c.json({ data: { ...r, deliveredSinceBackup: orders.map((o) => ({ terminalId: o.terminalId, orders: o._count })) } })
  })
  app.post('/edge/admin/recovery/complete', admin, async (c) => {
    const done = await recovery.complete(c.get('actorId'))
    if (!done) return c.json({ error: 'No hay una recuperación pendiente.', code: 'NO_RECOVERY' }, 409)
    await audit('edge.recovery.completed', c.get('actorId'), { restoreId: done.restoreId, backupId: done.backupId })
    return c.json({ data: done })
  })
  return app
}
