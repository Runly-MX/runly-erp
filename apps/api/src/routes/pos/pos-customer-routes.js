// F05-C customers, credit book and points. Permissions are enforced here; the service owns every rule.
import { Hono } from 'hono';
import { CommerceError } from './pos-contracts.js';
import { createPosCustomerService } from './pos-customer-service.js';
import { createPosQuoteService } from './pos-quote-service.js';
import { createPosRecoveryService } from './pos-recovery-service.js';
import { createPosPaymentReviewService } from './pos-payment-review-service.js';
import { getActorId, getCompanyId } from './service-helpers.js';

export function createPosCustomerRouter({ prisma, requireAnyPermission }) {
  const app = new Hono();
  const svc = createPosCustomerService({ prisma });
  const quotes = createPosQuoteService({ prisma, recovery: createPosRecoveryService({ prisma }) });
  const view = requireAnyPermission(['pos.customers.read', 'pos.orders.read', 'pos.orders.create', 'pos.caja.read', 'pos.caja.operate']);
  const sell = requireAnyPermission(['pos.orders.create', 'pos.caja.operate', 'pos.comandas.create']);
  const ctxOf = (c) => ({ companyId: getCompanyId(c), actorId: getActorId(c) });
  const read = requireAnyPermission(['pos.customers.read', 'pos.customers.manage', 'pos.credit.collect']);
  const manage = requireAnyPermission(['pos.customers.manage']);
  const collect = requireAnyPermission(['pos.credit.collect']);
  const verify = requireAnyPermission(['pos.payments.verify']);
  const sellOrCollect = requireAnyPermission(['pos.orders.create', 'pos.caja.operate', 'pos.comandas.create', 'pos.credit.collect']);
  const reviews = createPosPaymentReviewService({ prisma });
  const run = (fn) => async (c) => {
    try { return c.json({ data: await fn(c) }); } catch (e) {
      if (e instanceof CommerceError) return c.json({ error: { code: e.code, message: e.message } }, e.status);
      console.error('[pos/customers]', e?.message ?? e);
      return c.json({ error: { code: 'INTERNAL_ERROR', message: 'No se pudo completar la operación.' } }, 500);
    }
  };
  app.get('/pos/customers', read, run((c) => svc.list(getCompanyId(c), c.req.query())));
  app.put('/pos/customers/:id/profile', manage, run(async (c) => svc.saveProfile(getCompanyId(c), getActorId(c), c.req.param('id'), await c.req.json())));
  app.get('/pos/customers/:id/statement', read, run((c) => svc.statement(getCompanyId(c), c.req.param('id'), c.req.query())));
  app.get('/pos/customers/:id/history', read, run((c) => svc.history(getCompanyId(c), c.req.param('id'))));
  app.post('/pos/customers/:id/payments', collect, run(async (c) => svc.payment(getCompanyId(c), getActorId(c), c.req.param('id'), await c.req.json(), c.req.header('Idempotency-Key'))));
  app.get('/pos/loyalty/settings', read, run(async (c) => (await svc.loyaltySetting(prisma, getCompanyId(c))) ?? { enabled: false, earnPer100: '5.00', redeemValue: '0.1000' }));
  app.put('/pos/loyalty/settings', manage, run(async (c) => svc.saveLoyaltySetting(getCompanyId(c), getActorId(c), await c.req.json())));
  // AirFlow closure D2/D3: transfers por verificar, cards por conciliar, register holds without a sale.
  app.get('/pos/payment-reviews', verify, run((c) => reviews.list(getCompanyId(c), c.req.query())));
  app.post('/pos/payment-reviews/reconcile', verify, run(async (c) => reviews.reconcile(getCompanyId(c), getActorId(c), await c.req.json())));
  app.post('/pos/payment-reviews/:id/decide', verify, run(async (c) => reviews.decide(getCompanyId(c), getActorId(c), c.req.param('id'), await c.req.json())));
  // ERP cashier: register a transfer for an order and poll it; it applies (addPayment with transferReviewId) once confirmed.
  app.post('/pos/orders/:id/transfer-requests', sell, run(async (c) => { const b = await c.req.json(); return reviews.requestErpTransfer({ companyId: getCompanyId(c), actorId: getActorId(c), orderId: c.req.param('id'), amount: b.amount, reference: b.reference }) }));
  app.post('/pos/customers/:id/transfer-requests', collect, run(async (c) => { const b = await c.req.json(); return reviews.requestAbonoTransfer({ companyId: getCompanyId(c), actorId: getActorId(c), contactId: c.req.param('id'), amount: b.amount, reference: b.reference }) }));
  app.get('/pos/transfer-requests/:id', sellOrCollect, run((c) => reviews.reviewStatus(getCompanyId(c), c.req.param('id'))));
  app.post('/pos/payment-reviews/:id/release', verify, run(async (c) => svc.releaseHold({ companyId: getCompanyId(c), actorId: getActorId(c), id: c.req.param('id'), note: (await c.req.json().catch(() => ({}))).note })));
  app.get('/pos/quotes', view, run((c) => quotes.list(getCompanyId(c), c.req.query())));
  app.post('/pos/quotes', sell, run(async (c) => quotes.create(getCompanyId(c), getActorId(c), await c.req.json())));
  app.post('/pos/quotes/:id/send', sell, run((c) => quotes.setStatus(getCompanyId(c), getActorId(c), c.req.param('id'), 'SENT')));
  app.post('/pos/quotes/:id/cancel', sell, run((c) => quotes.setStatus(getCompanyId(c), getActorId(c), c.req.param('id'), 'CANCELLED')));
  app.post('/pos/quotes/:id/convert', sell, run(async (c) => quotes.convert(ctxOf(c), c.req.param('id'), await c.req.json())));
  app.post('/pos/quotes/:id/refresh', sell, run(async (c) => quotes.refresh(getCompanyId(c), getActorId(c), c.req.param('id'), await c.req.json().catch(() => ({})))));
  app.post('/pos/layaways/:orderId/extend', sell, run(async (c) => quotes.extendLayaway(ctxOf(c), c.req.param('orderId'), (await c.req.json()).dueDate)));
  app.get('/pos/layaways', view, run((c) => quotes.listLayaways(getCompanyId(c), c.req.query())));
  app.post('/pos/layaways', sell, run(async (c) => quotes.createLayaway(ctxOf(c), await c.req.json())));
  app.post('/pos/layaways/:orderId/cancel', sell, run((c) => quotes.cancelLayaway(ctxOf(c), c.req.param('orderId'))));
  return app;
}
