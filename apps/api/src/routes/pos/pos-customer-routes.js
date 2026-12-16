// F05-C customers, credit book and points. Permissions are enforced here; the service owns every rule.
import { Hono } from 'hono';
import { CommerceError } from './pos-contracts.js';
import { createPosCustomerService } from './pos-customer-service.js';
import { getActorId, getCompanyId } from './service-helpers.js';

export function createPosCustomerRouter({ prisma, requireAnyPermission }) {
  const app = new Hono();
  const svc = createPosCustomerService({ prisma });
  const read = requireAnyPermission(['pos.customers.read', 'pos.customers.manage', 'pos.credit.collect']);
  const manage = requireAnyPermission(['pos.customers.manage']);
  const collect = requireAnyPermission(['pos.credit.collect']);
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
  return app;
}
