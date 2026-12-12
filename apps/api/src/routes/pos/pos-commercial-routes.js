// F02-B admin surface for ADR-05 series/leases and terminal stock quotas (user session + permissions).
// The device-facing counterparts (proof of possession, no user session) live in routes/offline-devices.js.
import { Hono } from 'hono';
import { createPosFolioService } from './pos-folio-service.js';
import { createPosQuotaService } from './pos-quota-service.js';
import { createPosReceiptProfileService } from './pos-receipt-profile-service.js';
import { createPosReceiptTemplateRouter } from './pos-receipt-template-routes.js';
import { getActorId, getCompanyId } from './service-helpers.js';
import { CommerceError } from './pos-contracts.js';
import { createOfflineDeviceService } from '../../services/offline-device-service.js';
import { createPosCommerceImportService } from './pos-commerce-import-service.js';
import { createPosCommerceReconciliationService } from './pos-commerce-reconciliation-service.js';
import { createPosCommerceRecoveryService } from './pos-commerce-recovery-service.js';

const ser = (v) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? Number(x) : x)));

// offlineDevices: optional injected device service (labs pass theirs, configured with a lab signing key).
export function createPosCommercialRouter({ prisma, requirePermission, offlineDevices = null }) {
  const app = new Hono();
  const folios = createPosFolioService({ prisma });
  const quotas = createPosQuotaService({ prisma });
  const profiles = createPosReceiptProfileService({ prisma });
  const ctx = (c) => ({ companyId: getCompanyId(c), actorId: getActorId(c) });
  const run = (fn) => async (c) => {
    try { return c.json({ data: ser(await fn(c, ctx(c))) }); }
    catch (err) {
      if (err instanceof CommerceError || (err?.status && err?.code)) return c.json({ error: err.message, code: err.code }, err.status);
      console.error('[pos/commercial]', err?.message ?? err);
      return c.json({ error: 'Error interno', code: 'INTERNAL_ERROR' }, 500);
    }
  };
  const body = (c) => c.req.json().catch(() => ({}));
  // F02-E: offline terminal synchronization, reconciliation center and revoked-device recovery.
  const devices = offlineDevices ?? createOfflineDeviceService({ prisma });
  const importer = createPosCommerceImportService({ prisma, sign: devices.sign, instanceId: devices.instanceId });
  const recon = createPosCommerceReconciliationService({ prisma, importer });
  const recovery = createPosCommerceRecoveryService({ prisma, devices, importer });
  app.get('/pos/commercial/sync/terminals', requirePermission('pos.admin.read'), run((c, x) => recon.terminals(x)));
  app.get('/pos/commercial/sync/inbox', requirePermission('pos.admin.read'), run((c, x) => recon.list({ ...x, ...c.req.query() })));
  app.get('/pos/commercial/sync/inbox/:id', requirePermission('pos.admin.read'), run((c, x) => recon.detail({ ...x, id: c.req.param('id') })));
  app.post('/pos/commercial/sync/inbox/:id/resolve', requirePermission('pos.admin.update'), run(async (c, x) => { const b = await body(c); return recon.resolve({ ...x, id: c.req.param('id'), action: b.action, note: b.note }); }));
  // F02-E2: refund authority of an offline sale moves to the instance only by this explicit, audited decision (or the device's release).
  app.post('/pos/commercial/sync/orders/:id/refund-authority', requirePermission('identity.devices.revoke'), run(async (c, x) => { const b = await body(c);
    return recon.transferRefundAuthority({ ...x, orderId: c.req.param('id'), note: b.note, acceptUnrecovered: b.acceptUnrecovered }); }));
  app.get('/pos/commercial/sync/recoveries', requirePermission('pos.admin.read'), run((c, x) => recovery.list({ ...x, deviceId: c.req.query('deviceId') })));
  app.post('/pos/commercial/sync/recoveries', requirePermission('identity.devices.revoke'), run(async (c, x) => { const b = await body(c); return recovery.authorize({ ...x, deviceId: b.deviceId, reason: b.reason }); }));
  app.post('/pos/commercial/sync/recoveries/:id/cancel', requirePermission('identity.devices.revoke'), run((c, x) => recovery.cancel({ ...x, recoveryId: c.req.param('id') })));
  app.post('/pos/commercial/sync/recoveries/:id/package', requirePermission('identity.devices.revoke'), run(async (c, x) => {
    const { acks: _acks, ...result } = await recovery.receive({ companyId: x.companyId, pkg: await body(c), recoveryId: c.req.param('id') });
    return result;
  }));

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
  app.route('', createPosReceiptTemplateRouter({ prisma, requirePermission }));
  app.post('/pos/commercial/receipt-profile/preview', requirePermission('pos.admin.read'), run(async (c) => { const b = await body(c); return profiles.preview({ input: b, logoPngBase64: b.logoPngBase64 ?? null }); }));
  return app;
}
