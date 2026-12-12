// F05-B: Ticket Designer admin surface (user session + one permission per action). Cashiers hold none of these.
import { Hono } from 'hono';
import { createPosReceiptTemplateService } from './pos-receipt-template-service.js';
import { getActorId, getCompanyId } from './service-helpers.js';
import { CommerceError } from './pos-contracts.js';

export const RECEIPT_DESIGN_PERMISSIONS = Object.freeze(['view', 'create', 'edit', 'publish', 'assign', 'archive', 'import', 'export', 'testPrint'].map((a) => `pos.receiptDesign.${a}`));

export function createPosReceiptTemplateRouter({ prisma, requirePermission }) {
  const app = new Hono();
  const svc = createPosReceiptTemplateService({ prisma });
  const may = (a) => requirePermission(`pos.receiptDesign.${a}`);
  const ctx = (c) => ({ companyId: getCompanyId(c), actorId: getActorId(c) });
  const body = (c) => c.req.json().catch(() => ({}));
  const run = (fn) => async (c) => {
    try { return c.json({ data: JSON.parse(JSON.stringify(await fn(c, ctx(c)))) }); }
    catch (err) {
      if (err instanceof CommerceError || (err?.status && err?.code)) return c.json({ error: err.message, code: err.code }, err.status);
      if (String(err?.message).includes('RECEIPT_TEMPLATE_VERSION_IMMUTABLE')) return c.json({ error: 'Una versión publicada no puede modificarse.', code: 'VERSION_IMMUTABLE' }, 409);
      console.error('[pos/receipt-templates]', err?.message ?? err);
      return c.json({ error: 'Error interno', code: 'INTERNAL_ERROR' }, 500);
    }
  };
  const B = '/pos/commercial/receipt-templates';
  app.get(B, may('view'), run((c, x) => svc.list(x)));
  app.post(B, may('create'), run(async (c, x) => svc.create({ ...x, input: await body(c) })));
  app.post(`${B}/import`, may('import'), run(async (c, x) => { const b = await body(c); return svc.create({ ...x, input: { import: b.file, name: b.name } }); }));
  app.put(`${B}/assignments`, may('assign'), run(async (c, x) => svc.assign({ ...x, input: await body(c) })));
  app.get(`${B}/:id`, may('view'), run((c, x) => svc.get({ ...x, id: c.req.param('id') })));
  app.put(`${B}/:id`, may('edit'), run(async (c, x) => svc.update({ ...x, id: c.req.param('id'), input: await body(c) })));
  app.post(`${B}/:id/publish`, may('publish'), run(async (c, x) => svc.publish({ ...x, id: c.req.param('id'), draftRevision: (await body(c)).draftRevision })));
  app.post(`${B}/:id/archive`, may('archive'), run((c, x) => svc.archive({ ...x, id: c.req.param('id') })));
  app.get(`${B}/:id/versions/:version`, may('view'), run((c, x) => svc.version({ ...x, id: c.req.param('id'), version: c.req.param('version') })));
  app.get(`${B}/:id/export`, may('export'), run((c, x) => svc.exportFile({ ...x, id: c.req.param('id'), version: c.req.query('version') ?? null })));
  return app;
}
