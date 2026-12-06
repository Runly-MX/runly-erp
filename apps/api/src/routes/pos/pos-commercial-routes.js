// F02-B admin surface for ADR-05 series/leases and terminal stock quotas (user session + permissions).
// The device-facing counterparts (proof of possession, no user session) live in routes/offline-devices.js.
import { Hono } from 'hono';
import { createPosFolioService } from './pos-folio-service.js';
import { createPosQuotaService } from './pos-quota-service.js';
import { createPosReceiptProfileService } from './pos-receipt-profile-service.js';
import { getActorId, getCompanyId } from './service-helpers.js';
import { CommerceError } from './pos-contracts.js';

const ser = (v) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? Number(x) : x)));

export function createPosCommercialRouter({ prisma, requirePermission }) {
  const app = new Hono();
  const folios = createPosFolioService({ prisma });
  const quotas = createPosQuotaService({ prisma });
  const profiles = createPosReceiptProfileService({ prisma });
  const ctx = (c) => ({ companyId: getCompanyId(c), actorId: getActorId(c) });
  const run = (fn) => async (c) => {
    try { return c.json({ data: ser(await fn(c, ctx(c))) }); }
    catch (err) {
      if (err instanceof CommerceError) return c.json({ error: err.message, code: err.code }, err.status);
      console.error('[pos/commercial]', err?.message ?? err);
      return c.json({ error: 'Error interno', code: 'INTERNAL_ERROR' }, 500);
    }
  };
  const body = (c) => c.req.json().catch(() => ({}));

  app.get('/pos/commercial/series', requirePermission('pos.admin.read'), run((c, x) => folios.listSeries({ companyId: x.companyId, outletId: c.req.query('outletId') })));
  app.post('/pos/commercial/series', requirePermission('pos.admin.update'), run(async (c, x) => folios.createSeries({ companyId: x.companyId, ...(await body(c)) })));
  app.post('/pos/commercial/series/:id/revoke', requirePermission('pos.admin.update'), run((c, x) => folios.revokeSeries({ companyId: x.companyId, seriesId: c.req.param('id') })));

  app.get('/pos/commercial/quotas', requirePermission('pos.admin.read'), run((c, x) => quotas.list({ companyId: x.companyId, outletId: c.req.query('outletId'), terminalId: c.req.query('terminalId') })));
  app.get('/pos/commercial/quotas/:id/events', requirePermission('pos.admin.read'), run((c, x) => quotas.events({ companyId: x.companyId, quotaId: c.req.param('id') })));
  app.post('/pos/commercial/quotas', requirePermission('pos.admin.update'), run(async (c, x) => quotas.assign({ ...x, ...(await body(c)) })));
  app.post('/pos/commercial/quotas/:id/return', requirePermission('pos.admin.update'), run(async (c, x) => quotas.giveBack({ ...x, quotaId: c.req.param('id'), ...(await body(c)) })));
  app.post('/pos/commercial/quotas/:id/close-write-off', requirePermission('pos.admin.update'), run(async (c, x) => quotas.closeWithWriteOff({ ...x, quotaId: c.req.param('id'), ...(await body(c)) })));

  // F02-D: receipt profile (basic ticket customization). Edits only affect documents issued afterwards.
  app.get('/pos/commercial/receipt-profile', requirePermission('pos.admin.read'), run((c, x) => profiles.get(x)));
  app.put('/pos/commercial/receipt-profile', requirePermission('pos.admin.update'), run(async (c, x) => profiles.update({ ...x, input: await body(c) })));
  app.post('/pos/commercial/receipt-profile/preview', requirePermission('pos.admin.read'), run(async (c) => { const b = await body(c); return profiles.preview({ input: b, logoPngBase64: b.logoPngBase64 ?? null }); }));
  return app;
}
