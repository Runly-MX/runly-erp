// F05-A: Commerce Analytics for an Edge, served from its OWN local database (same service and contract as central; no second
// ledger, no central history download). The Edge administrator sees the establishment's data only: the outlet filter is forced.
// A hybrid Edge reports what is still waiting to reach central; a permanent Edge has no central to wait for.
import { Hono } from 'hono'
import { createPosAnalyticsService } from '../routes/pos/pos-analytics-service.js'
import { PosServiceError } from '../routes/pos/service-helpers.js'

export function createEdgeAnalyticsRouter({ prisma, admin, scope, mode, upstreamStatus = null }) {
  const app = new Hono()
  const hybrid = mode !== 'PERMANENT'
  const svc = createPosAnalyticsService({ prisma, scopeProvider: async () => {
    const st = hybrid && upstreamStatus ? await upstreamStatus().catch(() => null) : null
    return { kind: hybrid ? 'EDGE_HYBRID' : 'EDGE_PERMANENT', localOnly: true, pendingSync: hybrid ? (st?.pendingEvents ?? 0) : 0, lastSyncAt: st?.lastSuccessAt ? new Date(st.lastSuccessAt).toISOString() : null,
      partial: hybrid && (st == null || st.pendingEvents > 0), note: hybrid ? 'Solo las operaciones de esta sucursal; las pendientes aun no estan en la central.' : 'Solo las operaciones de esta sucursal, sin Runly central.' }
  } })
  const run = (fn) => async (c) => {
    try {
      const actor = { actorId: c.get('actorId'), all: true, costs: false, outletId: scope.outletId }
      return c.json({ data: await fn(scope.companyId, { ...c.req.query(), outletId: scope.outletId }, actor, c) })
    } catch (err) {
      if (err instanceof PosServiceError) return c.json({ error: err.message }, err.status)
      console.error('[edge/analytics]', err?.message ?? err)
      return c.json({ error: 'No se pudo generar el reporte.' }, 500)
    }
  }
  const strip = (d) => { const { cost: _c, ...rest } = d; return rest }
  app.get('/edge/analytics/overview', admin, run(async (id, q, s) => strip(await svc.overview(id, q, s))))
  app.get('/edge/analytics/sales', admin, run(async (id, q, s) => strip(await svc.sales(id, q, s))))
  app.get('/edge/analytics/transactions', admin, run((id, q, s) => svc.transactions(id, q, s, { query: q })))
  app.get('/edge/analytics/transactions/:id', admin, run((id, _q, s, c) => svc.transactionDetail(id, c.req.param('id'), s)))
  app.get('/edge/analytics/returns', admin, run((id, q, s) => svc.returns(id, q, s)))
  app.get('/edge/analytics/cancellations', admin, run((id, q, s) => svc.cancellations(id, q, s)))
  app.get('/edge/analytics/cash', admin, run((id, q, s) => svc.cash(id, q, s)))
  app.get('/edge/analytics/inventory', admin, run((id, q, s) => svc.inventory(id, q, s)))
  return app
}
