// Point of Sale staff: HR employees who operate registers without a Runly account.
import { Hono } from 'hono';
import { CommerceError } from './pos-contracts.js';
import { createPosStaffService } from './pos-staff-service.js';
import { getActorId, getCompanyId } from './service-helpers.js';

export function createPosStaffRouter({ prisma, requireAnyPermission, service }) {
  const app = new Hono();
  const svc = service ?? createPosStaffService({ prisma });
  const read = requireAnyPermission(['pos.admin.read', 'pos.settings.manage']);
  const manage = requireAnyPermission(['pos.settings.manage']);
  const run = (fn) => async (c) => {
    try { return c.json({ data: await fn(c, getCompanyId(c), getActorId(c)) }); } catch (e) {
      if (e instanceof CommerceError) return c.json({ error: { code: e.code, message: e.message } }, e.status);
      console.error('[pos/staff]', e?.message ?? e);
      return c.json({ error: { code: 'INTERNAL_ERROR', message: 'No se pudo completar la operación.' } }, 500);
    }
  };
  const body = async (c) => (await c.req.json().catch(() => null)) ?? {};

  app.get('/pos/staff', read, run((_c, companyId) => svc.list(companyId)));
  app.get('/pos/staff/candidates', manage, run((c, companyId) => svc.candidates(companyId, c.req.query('q'))));
  app.post('/pos/staff', manage, run(async (c, companyId, actorId) => svc.add({ companyId, actorId, authUserId: c.get('authUserId'), body: await body(c) })));
  app.patch('/pos/staff/:id', manage, run(async (c, companyId, actorId) => svc.update({ companyId, actorId, id: c.req.param('id'), body: await body(c) })));
  app.delete('/pos/staff/:id', manage, run((c, companyId, actorId) => svc.remove({ companyId, actorId, id: c.req.param('id') })));
  return app;
}
