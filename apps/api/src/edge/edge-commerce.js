// F03-B: the Edge's read surface over the shared commercial state. Device routes (proof of possession, no user
// session) give a register what only the Edge knows: the establishment's live stock, a sale to refund (from any
// register of the outlet) and the sales history. Administrator routes (local session) give the establishment's
// stock, sales, cash sessions and series. Nothing here writes stock or money: every write goes through the inbox
// importer (the same transaction that consumes the ledger), so a read can never create a second authority.
import { Hono } from 'hono'
import { OfflineDeviceError } from '../services/offline-device-service.js'
import { createPosFolioService } from '../routes/pos/pos-folio-service.js'
import { createEdgeWorkspaceReads } from './edge-workspace-reads.js'
import { createPosCommerceImportService } from '../routes/pos/pos-commerce-import-service.js'
import { createPosCommerceReconciliationService } from '../routes/pos/pos-commerce-reconciliation-service.js'
import { createPosCommerceRecoveryService } from '../routes/pos/pos-commerce-recovery-service.js'
import { createPosQuotaService } from '../routes/pos/pos-quota-service.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// A register that may refund (pos.return.create) is trusted to look up sales of the whole outlet; any other only sees its own.
const outletReader = (device) => device.capabilities?.includes('pos.return.create')

export function createEdgeCommerceDeviceRouter({ prisma, projection }) {
  const app = new Hono()
  const reads = createEdgeWorkspaceReads({prisma})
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
      return c.json(await reads.inventory({companyId:device.companyId,outletId:device.branchId},c.req.query()))
    } catch (err) { return fail(c, err) }
  })

  const saleView = (o) => ({
    saleId: o.id, orderNumber: o.orderNumber, status: o.status, terminalId: o.terminalId, operatorId:o.createdById, deviceId: o.deviceId, sessionId: o.sessionId, outletId: o.outletId, currency: o.currency,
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
      const refunds = await prisma.posReceipt.findMany({ where: { companyId: device.companyId, orderId: o.id, kind: { in: ['REFUND', 'CANCELLATION'] } }, orderBy: { receiptNumber: 'asc' }, select: { folioText: true, payload: true } })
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
      const s={companyId:device.companyId,outletId:device.branchId,...(scope==='terminal'?{terminalId:device.terminalId}:{})}
      const kind=c.req.query('kind')??'sales'
      if(kind==='session')return c.json(await reads.session(s,c.req.query('id'),c.req.query()))
      if(!['sales','sessions'].includes(kind))return c.json({code:'BAD_QUERY'},400)
      return c.json({scope,...await reads[kind](s,c.req.query())})
    } catch (err) { return fail(c, err) }
  })
  return app
}

/** Administrator routes. `admin` is the Edge's session middleware; `scope` = { companyId, outletId }. */
export function createEdgeCommerceAdminRouter({ prisma, exactShared = false, admin, scope, audit, devices, commercialAuthority, mayManageFolios, mayReserve = () => ({ ok: false, code: 'NOT_EDGE_AUTHORITY' }) }) {
  const app = new Hono()
  const reads=createEdgeWorkspaceReads({prisma})
  app.onError((err,c)=>{if(err.status&&err.code)return c.json({error:err.message,code:err.code},err.status);console.error('[edge/admin]',err.message);return c.json({error:'Error interno'},500)})
  const folios = createPosFolioService({ prisma })
  const importer=createPosCommerceImportService({prisma,sign:devices.sign,instanceId:devices.instanceId,sharedStock:true,exactShared,commercialAuthority})
  const reconciliation=createPosCommerceReconciliationService({prisma,importer})
  const recovery=createPosCommerceRecoveryService({prisma,devices,importer})
  const ownInbox=async(id)=>{
    if(!UUID.test(id??''))throw new OfflineDeviceError('Operación inválida.',400,'BAD_QUERY')
    const row=await prisma.posCommerceInbox.findFirst({where:{id,companyId:scope.companyId},select:{terminalId:true}})
    if(!row?.terminalId||!await prisma.posTerminal.findFirst({where:{id:row.terminalId,...scope}}))throw new OfflineDeviceError('Operación no encontrada.',404,'NOT_FOUND')
  }
  const folioAuthority=(c)=>{const may=mayManageFolios();return may.ok?null:c.json({code:may.code,error:'Este Edge no tiene autoridad para gestionar estos folios.'},409)}
  app.get('/edge/inventory', admin, async (c) => {
    const inventory=await reads.inventory(scope,c.req.query())
    const refunded = await prisma.posRefundLine.groupBy({ by: ['disposition'], where: { refund: { companyId: scope.companyId, order:{outletId:scope.outletId} } }, _sum: { quantity: true } })
    return c.json({ data: { ...inventory,
      returnedByDisposition: Object.fromEntries(refunded.map((r) => [r.disposition ?? 'UNKNOWN', Number(r._sum.quantity ?? 0)])) } })
  })
  app.get('/edge/sales', admin, async (c) => {
    const result=await reads.sales(scope,c.req.query());return c.json({data:c.req.query('paged')==='1'?result:result.items})
  })
  app.get('/edge/sales/:id',admin,async(c)=>c.json({data:await reads.sale(scope,c.req.param('id'))}))
  app.get('/edge/sessions', admin, async (c) => {
    const result=await reads.sessions(scope,c.req.query());return c.json({data:c.req.query('paged')==='1'?result:result.items})
  })
  app.get('/edge/sessions/:id',admin,async(c)=>c.json({data:await reads.session(scope,c.req.param('id'),c.req.query())}))
  app.get('/edge/refunds',admin,async(c)=>c.json({data:await reads.refunds(scope,c.req.query())}))
  app.get('/edge/series',admin,async(c)=>c.json({data:await folios.listSeries(scope)}))
  app.get('/edge/terminals',admin,async(c)=>{
    const terminals=await prisma.posTerminal.findMany({where:scope,orderBy:{name:'asc'},take:200,select:{id:true,name:true}})
    return c.json({data:terminals})
  })
  app.post('/edge/series/:id/revoke',admin,async(c)=>{
    const denied=folioAuthority(c);if(denied)return denied
    const id=c.req.param('id');if(!UUID.test(id))return c.json({code:'BAD_QUERY'},400)
    if(!await prisma.posReceiptSeries.findFirst({where:{id,...scope,issuer:'DEVICE'}}))return c.json({code:'NOT_FOUND'},404)
    const b=await c.req.json().catch(()=>({}));const reason=String(b.reason??'').trim();if(reason.length<3||reason.length>500)return c.json({code:'REASON_REQUIRED'},400)
    const result=await folios.revokeSeries({companyId:scope.companyId,seriesId:id})
    await audit('edge.series.revoked',c.get('actorId'),{seriesId:id,reason});return c.json({data:result})
  })
  app.get('/edge/incidents',admin,async(c)=>{
    const terminals=await prisma.posTerminal.findMany({where:scope,select:{id:true}})
    return c.json({data:await reconciliation.list({...c.req.query(),companyId:scope.companyId,state:'ATTENTION',terminalIds:terminals.map((t)=>t.id)})})
  })
  app.get('/edge/incidents/:id',admin,async(c)=>{await ownInbox(c.req.param('id'));return c.json({data:await reconciliation.detail({companyId:scope.companyId,id:c.req.param('id')})})})
  app.post('/edge/incidents/:id/resolve',admin,async(c)=>{
    await ownInbox(c.req.param('id'));const b=await c.req.json().catch(()=>({}))
    if(!['RETRY','REJECT','NOTE'].includes(b.action))return c.json({code:'INVALID_ACTION'},400)
    return c.json({data:await reconciliation.resolve({companyId:scope.companyId,actorId:c.get('actorId'),id:c.req.param('id'),action:b.action,note:b.note})})
  })
  app.post('/edge/devices/:id/recovery',admin,async(c)=>{
    const id=c.req.param('id');if(!UUID.test(id))return c.json({code:'BAD_QUERY'},400)
    if(!await prisma.offlineDevice.findFirst({where:{id,companyId:scope.companyId,branchId:scope.outletId}}))return c.json({code:'NOT_FOUND'},404)
    const b=await c.req.json().catch(()=>({}));return c.json({data:await recovery.authorize({companyId:scope.companyId,actorId:c.get('actorId'),deviceId:id,reason:b.reason})})
  })
  // Folio series of a register (ADR-05). The Edge creates only its own outlet's series; a terminal gets one DEVICE series.
  app.post('/edge/terminals/:id/series', admin, async (c) => {
    const denied=folioAuthority(c);if(denied)return denied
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
  // F03-D: contingency grant for a register. The quotas are RESERVED in the Edge ledger now (connected sales can no longer
  // take them) and are released only by consolidation or an explicit return, never by expiry. The register installs them
  // with an exclusive contingency lease (edge_contingency_prepare) before any outage.
  app.post('/edge/terminals/:id/contingency', admin, async (c) => {
    const may = mayReserve(); if (!may.ok) return c.json({ code: may.code, error: 'Este Edge no puede reservar existencias para contingencia.' }, 409)
    const terminal = await prisma.posTerminal.findFirst({ where: { id: c.req.param('id'), companyId: scope.companyId, outletId: scope.outletId } })
    if (!terminal) return c.json({ error: 'Terminal no encontrada en esta sucursal.', code: 'NOT_FOUND' }, 404)
    const b = await c.req.json().catch(() => ({}))
    const hours = Number(b.hours ?? 24)
    if (!Array.isArray(b.quotas) || !b.quotas.length || b.quotas.length > 200 || !Number.isFinite(hours) || hours < 1 || hours > 168) return c.json({ error: 'Cupos y vigencia (1 a 168 horas) requeridos.', code: 'VALIDATION_ERROR' }, 400)
    const quotas = createPosQuotaService({ prisma }), out = []
    // CP3-C: a measured (kg, L, m) contingency quota is granted only while this Edge's ledger speaks exact quantities end to end (a permanent Edge, or a hybrid one whose central proved exact-v1); never because a client asked for it.
    const exactOk = typeof exactShared === 'function' ? exactShared() : Boolean(exactShared)
    for (const q of b.quotas) {
      if (!UUID.test(q?.productId ?? '') || !UUID.test(q?.requestId ?? '')) return c.json({ error: 'Producto y solicitud requeridos.', code: 'VALIDATION_ERROR' }, 400)
      const unit = (await prisma.catalogProduct.findFirst({ where: { id: q.productId, companyId: scope.companyId }, select: { quantityUnit: true } }))?.quantityUnit ?? 'PIECE'
      if (unit !== 'PIECE' && !exactOk) return c.json({ error: 'Este Edge aún no admite cupos de contingencia por peso, volumen o longitud.', code: 'UNIT_NOT_SUPPORTED_OFFLINE' }, 409)
      out.push(await quotas.assign({ companyId: scope.companyId, actorId: c.get('actorId'), outletId: scope.outletId, terminalId: terminal.id, productId: q.productId, variantId: q.variantId ?? null, quantity: String(q.quantity), requestId: q.requestId, expiresAt: new Date(Date.now() + hours * 3600_000) }))
    }
    await audit('edge.contingency.granted', c.get('actorId'), { terminalId: terminal.id, items: out.length, hours })
    return c.json({ data: out }, 201)
  })
  return app
}
