// Card terminals: Administración connects the account and gives each register its terminal; the web register charges on it.
import { Hono } from 'hono';
import { CommerceError, decimal } from './pos-contracts.js';
import { createPosCardTerminalService } from './pos-card-terminal-service.js';
import { getActorId, getCompanyId } from './service-helpers.js';

export function createPosCardTerminalRouter({ prisma, requireAnyPermission, service }) {
  const app = new Hono();
  const svc = service ?? createPosCardTerminalService({ prisma });
  const manage = requireAnyPermission(['pos.settings.manage']);
  const charge = requireAnyPermission(['pos.payments.create', 'pos.caja.operate']);
  const refund = requireAnyPermission(['pos.refunds.create']);
  const verify = requireAnyPermission(['pos.payments.verify']);
  const run = (fn) => async (c) => {
    try { return c.json({ data: await fn(c, getCompanyId(c), getActorId(c)) }); } catch (e) {
      if (e instanceof CommerceError) return c.json({ error: { code: e.code, message: e.message } }, e.status);
      console.error('[pos/card-terminals]', e?.message ?? e);
      return c.json({ error: { code: 'INTERNAL_ERROR', message: 'No se pudo completar la operación.' } }, 500);
    }
  };
  const body = (c) => c.req.json().catch(() => ({}));
  const uuid = (v) => (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v ?? '') ? v : null);
  const need = (v) => { const id = uuid(v); if (!id) throw new CommerceError('VALIDATION_ERROR', 'Identificador inválido.', 400); return id; };

  app.get('/pos/card-terminals', manage, run((c, companyId) => svc.settings(companyId)));
  app.put('/pos/card-terminals/account', manage, run(async (c, companyId, actorId) => svc.connect(companyId, actorId, await body(c))));
  app.delete('/pos/card-terminals/account', manage, run((c, companyId, actorId) => svc.disconnect(companyId, actorId)));
  app.post('/pos/card-terminals/sync', manage, run((c, companyId) => svc.sync(companyId)));
  app.put('/pos/card-terminals/readers/:id', manage, run(async (c, companyId, actorId) => svc.assign(companyId, actorId, need(c.req.param('id')), (await body(c)).terminalId ?? null)));

  // The register of a web sale is the one of its open session, never what the browser says.
  async function sale(companyId, orderId, sessionId) {
    const [order, session] = await Promise.all([
      prisma.posOrder.findFirst({ where: { id: need(orderId), companyId }, select: { id: true, status: true, currency: true, outletId: true, totalAmount: true, paidAmount: true, refundedAmount: true } }),
      prisma.posSession.findFirst({ where: { id: need(sessionId), companyId, status: 'OPEN' }, select: { terminalId: true, outletId: true } }),
    ]);
    if (!order) throw new CommerceError('NOT_FOUND', 'Orden no encontrada.', 404);
    if (!session || session.outletId !== order.outletId) throw new CommerceError('SESSION_REQUIRED', 'Abre la caja para cobrar con terminal.', 409);
    return { order, terminalId: session.terminalId };
  }
  app.get('/pos/card-charges/context', charge, run(async (c, companyId) => {
    const { order, terminalId } = await sale(companyId, c.req.query('orderId'), c.req.query('sessionId'));
    return svc.context({ companyId, orderId: order.id, terminalId });
  }));
  app.post('/pos/card-charges', charge, run(async (c, companyId, actorId) => {
    const b = await body(c);
    const { order, terminalId } = await sale(companyId, b.orderId, b.sessionId);
    if (['PAID', 'CANCELLED', 'REFUNDED'].includes(order.status)) throw new CommerceError('INVALID_TRANSITION', 'La orden no admite pagos.');
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(String(b.amount ?? ''))) throw new CommerceError('VALIDATION_ERROR', 'Importe inválido.', 400);
    if (decimal(b.amount).gt(decimal(order.totalAmount).minus(order.paidAmount).plus(order.refundedAmount))) throw new CommerceError('VALIDATION_ERROR', 'El pago excede el saldo pendiente.', 400);
    return svc.start({ companyId, actorId, terminalId, orderId: order.id, amount: b.amount, currency: order.currency ?? 'MXN' });
  }));
  const web = (c, companyId) => ({ id: need(c.req.param('id')), companyId, deviceId: null });
  app.get('/pos/card-charges/pending', verify, run((c, companyId) => svc.pending(companyId)));
  app.get('/pos/card-charges/:id', charge, run((c, companyId) => svc.status(web(c, companyId))));
  app.post('/pos/card-charges/:id/cancel', charge, run((c, companyId) => svc.cancel(web(c, companyId))));
  app.post('/pos/card-charges/:id/simulate', charge, run(async (c, companyId) => svc.simulate(web(c, companyId), (await body(c)).approved === true)));
  // Conciliación: money without a sale goes back whole; a doubt is closed by a person with a note.
  app.post('/pos/card-charges/:id/refund', verify, run((c, companyId, actorId) => svc.refund({ companyId, actorId, where: { id: need(c.req.param('id')), paymentId: null }, note: 'Cobro sin venta' })));
  app.post('/pos/card-charges/:id/close', verify, run(async (c, companyId, actorId) => svc.close(companyId, actorId, need(c.req.param('id')), await body(c))));
  // A refund of a sale: the money first, then the refund document with the reference this returns.
  app.get('/pos/payments/:id/card-charge', refund, run(async (c, companyId) => ({ available: Boolean(await prisma.posCardCharge.findFirst({ where: { companyId, kind: 'CHARGE', state: 'APPROVED', paymentId: need(c.req.param('id')) }, select: { id: true } })) })));
  app.post('/pos/payments/:id/card-refund', refund, run(async (c, companyId, actorId) => svc.refund({ companyId, actorId, where: { paymentId: need(c.req.param('id')) }, amount: String((await body(c)).amount ?? '') })));
  return app;
}
