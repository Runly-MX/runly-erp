// F03-B: the Edge's read surface over the shared commercial state. Device routes (proof of possession, no user
// session) give a register what only the Edge knows: the establishment's live stock, a sale to refund (from any
// register of the outlet) and the sales history. Administrator routes (local session) give the establishment's
// stock, sales, cash sessions and series. Nothing here writes stock or money: every write goes through the inbox
// importer (the same transaction that consumes the ledger), so a read can never create a second authority.
import { Hono } from 'hono'
import { OfflineDeviceError } from '../services/offline-device-service.js'
import { createPosFolioService } from '../routes/pos/pos-folio-service.js'

const MAX = 200
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const lim = (v, d = 50) => Math.min(Math.max(Number(v) || d, 1), MAX)
// A register that may refund (pos.return.create) is trusted to look up sales of the whole outlet; any other only sees its own.
const outletReader = (device) => device.capabilities?.includes('pos.return.create')

export function createEdgeCommerceDeviceRouter({ prisma, projection }) {
  const app = new Hono()
  const fail = (c, err) => {
    if (err instanceof OfflineDeviceError || (err?.status && err?.code)) return c.json({ error: err.message, code: err.code }, err.status)
    console.error('[edge/commerce]', err?.message ?? err)
    return c.json({ error: 'Error interno' }, 500)
  }
  const deviceOf = (c) => {
    const u = new URL(c.req.url)
    return projection.authenticate({ deviceId: c.req.header('x-runly-device'), timestamp: c.req.header('x-runly-timestamp'), proof: c.req.header('x-runly-proof'), signed: Buffer.from(u.pathname + u.search) })
  }

  // Live availability of the outlet. `reserved` is 0 by policy: carts reserve nothing, the sale re-validates against the
  // ledger when it is confirmed (F03-B), so an abandoned cart can never hold goods. The figure can be stale by the time it is used.
  app.get('/offline-devices/sync/inventory', async (c) => {
    try {
      const device = await deviceOf(c)
      const rows = await prisma.catalogStockBalance.findMany({ where: { companyId: device.companyId, outletId: device.branchId }, orderBy: { id: 'asc' }, take: lim(c.req.query('limit'), 1000) })
      const items = rows.map((r) => ({ productId: r.productId, variantId: r.variantId ?? null, onHand: r.quantity, reserved: 0, sellable: r.quantity, updatedAt: r.updatedAt }))
      return c.json({ outletId: device.branchId, items, serverTime: Date.now() })
    } catch (err) { return fail(c, err) }
  })

  const saleView = (o) => ({
    saleId: o.id, orderNumber: o.orderNumber, status: o.status, terminalId: o.terminalId, deviceId: o.deviceId, sessionId: o.sessionId, outletId: o.outletId, currency: o.currency,
    total: String(o.totalAmount), paid: String(o.paidAmount), refunded: String(o.refundedAmount), refundAuthority: o.refundAuthority, paidAt: o.paidAt,
    folio: o.receipts?.find((r) => r.kind === 'SALE')?.folioText ?? null,
    lines: (o.lines ?? []).map((l) => ({ lineId: l.sourceLineId, productId: l.productId, variantId: l.variantId, sku: l.sku, name: l.productName, quantity: String(l.quantity), returnedQuantity: String(l.returnedQuantity),
      unitPrice: String(l.unitPrice), discountAmount: String(l.discountAmount), taxAmount: String(l.taxAmount), totalAmount: String(l.totalAmount), taxRate: String(l.taxRate), taxIncluded: l.taxIncluded })),
  })
  const include = { lines: true, receipts: { select: { kind: true, folioText: true } } }

  // A sale to refund: by id or by folio. Live counts (returnedQuantity) are what the refunding register must build against.
  app.get('/offline-devices/sync/sales/:id', async (c) => {
    try {
      const device = await deviceOf(c)
      const id = c.req.param('id')
      const where = UUID.test(id) ? { id } : { receipts: { some: { folioText: id, kind: 'SALE' } } }
      const o = await prisma.posOrder.findFirst({ where: { ...where, companyId: device.companyId, outletId: device.branchId }, include })
      if (!o || (!outletReader(device) && o.terminalId !== device.terminalId)) return c.json({ error: 'Venta no encontrada.', code: 'NOT_FOUND' }, 404)
      const original = await prisma.posReceipt.findFirst({ where: { companyId: device.companyId, orderId: o.id, kind: 'SALE' }, select: { payload: true } })
      const sale = await prisma.posCommerceInbox.findFirst({ where: { companyId: device.companyId, entityId: o.id, opType: 'SALE', state: 'APPLIED' }, select: { opId: true } })
      const refunds = await prisma.posReceipt.findMany({ where: { companyId: device.companyId, orderId: o.id, kind: 'REFUND' }, orderBy: { receiptNumber: 'asc' }, select: { folioText: true, payload: true } })
      return c.json({ sale: { ...saleView(o), saleOpId: sale?.opId, receipt: original?.payload?.deviceReceipt,
        refunds: refunds.map((r) => ({ folio: r.folioText, receipt: r.payload?.deviceReceipt })) }, serverTime: Date.now() })
    } catch (err) { return fail(c, err) }
  })
  // History: this register's by default; the outlet's only for a register allowed to refund. Paged by paidAt, newest first.
  app.get('/offline-devices/sync/history', async (c) => {
    try {
      const device = await deviceOf(c)
      const scope = c.req.query('scope') === 'outlet' ? 'outlet' : 'terminal'
      if (scope === 'outlet' && !outletReader(device)) return c.json({ error: 'Esta caja no puede consultar las ventas de otras cajas.', code: 'NO_CAPABILITY' }, 403)
      const before = c.req.query('before') ? new Date(c.req.query('before')) : null
      if (before && Number.isNaN(before.getTime())) return c.json({ error: 'Cursor inválido.', code: 'BAD_CURSOR' }, 400)
      const rows = await prisma.posOrder.findMany({ where: { companyId: device.companyId, outletId: device.branchId, ...(scope === 'terminal' ? { terminalId: device.terminalId } : {}), ...(before ? { paidAt: { lt: before } } : {}) },
        orderBy: { paidAt: 'desc' }, take: lim(c.req.query('limit')), include: { receipts: { select: { kind: true, folioText: true } } } })
      return c.json({ scope, items: rows.map((o) => ({ ...saleView({ ...o, lines: [] }), lines: undefined })), nextBefore: rows.length ? rows[rows.length - 1].paidAt : null })
    } catch (err) { return fail(c, err) }
  })
  return app
}

/** Administrator routes. `admin` is the Edge's session middleware; `scope` = { companyId, outletId }. */
export function createEdgeCommerceAdminRouter({ prisma, admin, scope, audit }) {
  const app = new Hono()
  const folios = createPosFolioService({ prisma })
  app.get('/edge/inventory', admin, async (c) => {
    const rows = await prisma.catalogStockBalance.findMany({ where: { companyId: scope.companyId, outletId: scope.outletId }, orderBy: { id: 'asc' }, take: lim(c.req.query('limit'), 500) })
    const products = await prisma.catalogProduct.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.productId))] } }, select: { id: true, name: true, sku: true } })
    const by = new Map(products.map((p) => [p.id, p]))
    const refunded = await prisma.posRefundLine.groupBy({ by: ['disposition'], where: { refund: { companyId: scope.companyId } }, _sum: { quantity: true } })
    return c.json({ data: { items: rows.map((r) => ({ productId: r.productId, variantId: r.variantId, name: by.get(r.productId)?.name, sku: by.get(r.productId)?.sku, onHand: r.quantity, sellable: r.quantity })),
      returnedByDisposition: Object.fromEntries(refunded.map((r) => [r.disposition ?? 'UNKNOWN', Number(r._sum.quantity ?? 0)])) } })
  })
  app.get('/edge/sales', admin, async (c) => {
    const rows = await prisma.posOrder.findMany({ where: { companyId: scope.companyId, outletId: scope.outletId }, orderBy: { paidAt: 'desc' }, take: lim(c.req.query('limit')), include: { receipts: { select: { kind: true, folioText: true } } } })
    return c.json({ data: rows.map((o) => ({ saleId: o.id, terminalId: o.terminalId, status: o.status, total: String(o.totalAmount), refunded: String(o.refundedAmount), folio: o.receipts.find((r) => r.kind === 'SALE')?.folioText ?? null, paidAt: o.paidAt })) })
  })
  app.get('/edge/sessions', admin, async (c) => {
    const rows = await prisma.posSession.findMany({ where: { companyId: scope.companyId, outletId: scope.outletId }, orderBy: { openedAt: 'desc' }, take: lim(c.req.query('limit')) })
    return c.json({ data: rows.map((s) => ({ sessionId: s.id, terminalId: s.terminalId, status: s.status, openedAt: s.openedAt, closedAt: s.closedAt, opening: String(s.openingCashAmount), counted: s.countedCashAmount == null ? null : String(s.countedCashAmount) })) })
  })
  // Folio series of a register (ADR-05). The Edge creates only its own outlet's series; a terminal gets one DEVICE series.
  app.post('/edge/terminals/:id/series', admin, async (c) => {
    const terminal = await prisma.posTerminal.findFirst({ where: { id: c.req.param('id'), companyId: scope.companyId, outletId: scope.outletId } })
    if (!terminal) return c.json({ error: 'Terminal no encontrada en esta sucursal.', code: 'NOT_FOUND' }, 404)
    if (await folios.deviceSeries({ companyId: scope.companyId, terminalId: terminal.id })) return c.json({ error: 'La terminal ya tiene su serie.', code: 'SERIES_EXISTS' }, 409)
    const b = await c.req.json().catch(() => ({}))
    const code = String(b.code ?? `E${terminal.id.replace(/-/g, '').slice(-5).toUpperCase()}`).toUpperCase()
    if (!/^[A-Z0-9]{1,8}$/.test(code)) return c.json({ error: 'Serie inválida.', code: 'INVALID_SERIES' }, 400)
    const series = await folios.createSeries({ companyId: scope.companyId, outletId: scope.outletId, terminalId: terminal.id, code, issuer: 'DEVICE' })
    await audit('edge.series.created', c.get('actorId'), { terminalId: terminal.id, code })
    return c.json({ data: { seriesId: series.id, code: series.code, terminalId: terminal.id } }, 201)
  })
  return app
}
