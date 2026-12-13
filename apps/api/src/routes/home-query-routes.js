// Home 2.1 deterministic workspace: /home/query (runly.query/v1 plans) and its
// exports. Company and user come from the session (requireActiveCompany), never
// from the body; module + permission + area scope are checked per request.
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { getConfiguredTimeZone } from '@runly/core';
import { createHomeQueryService, HomeQueryError, vocabularyOf } from '../services/home-query/index.js';
import { buildReportPdf, tableOf, tableToCsv, tableToXlsx } from '../services/home-query/exports.js';
import { createInventoryExportService } from '../services/inventory-export-service.js';
import { ADMIN_STATUSES } from '../services/capabilities/inventory-analytics.js';
import { InventoryServiceError } from '../services/inventory-guards.js';
import { resolveCompanyBranding } from '../services/pdf-branding-service.js';
import { ATTACHMENT_LIMITS, compareSerials, comparisonTable, inspectAttachment, RESULT_LABELS } from '../services/home-query/attachments.js';
import { ResultSetError } from '../services/result-sets/index.js';

const QUERY_TIMEOUT_MS = 10_000;
const EXPORT_TIMEOUT_MS = 60_000;
const ATTACHMENT_TIMEOUT_MS = 30_000;
const MAX_IN_FLIGHT_PER_USER = 3;
const STAMP = () => new Date().toLocaleDateString('sv-SE', { timeZone: getConfiguredTimeZone() });

export function createHomeQueryRouter({ prisma, registry, requireActiveCompany, supabaseAdmin = null, sources, service = createHomeQueryService({ prisma, registry, ...(sources ? { sources } : {}) }) }) {
  const app = new Hono();
  // A service, or a function returning the current one (the catalog that follows Builder installs).
  const serviceOf = typeof service === 'function' ? service : async () => service;
  const exporter = createInventoryExportService({ prisma, supabaseAdmin });
  const inFlight = new Map();

  const ctxOf = (c) => ({ actorAuthUserId: c.get('authUserId'), companyId: c.get('companyId'), actorProfileId: c.get('userId') });

  // Bounded work per person: a stuck or repeated request cannot pile up database load.
  // `work(signal)` gets an AbortSignal that fires on client disconnect and on timeout. The slot is freed only when the work
  // has really settled (an aborted worker thread has exited), never while it still consumes resources.
  async function guarded(c, ms, work) {
    const key = c.get('userId');
    const n = inFlight.get(key) ?? 0;
    if (n >= MAX_IN_FLIGHT_PER_USER) return c.json({ error: 'Espera a que terminen tus consultas en curso.' }, 429);
    inFlight.set(key, n + 1);
    const release = () => { const left = (inFlight.get(key) ?? 1) - 1; if (left > 0) inFlight.set(key, left); else inFlight.delete(key); };
    const abort = new AbortController();
    const clientSignal = c.req.raw?.signal;
    const onClientGone = () => abort.abort();
    clientSignal?.addEventListener('abort', onClientGone, { once: true });
    const job = Promise.resolve().then(() => work(abort.signal));
    job.then(release, release);
    let timer;
    try {
      return await Promise.race([
        job,
        new Promise((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(new HomeQueryError('La consulta tardó demasiado. Agrega un filtro e inténtalo de nuevo.', 504)); }, ms); }),
      ]);
    } catch (err) {
      if (err instanceof HomeQueryError || err instanceof InventoryServiceError || err instanceof ResultSetError) return c.json({ error: err.message, ...(err.code?{code:err.code}:{}) }, err.status);
      console.error('[home-query]', err?.message);
      return c.json({ error: 'No se pudo completar la consulta.' }, 500);
    } finally {
      clearTimeout(timer);
      clientSignal?.removeEventListener('abort', onClientGone);
    }
  }

  // Sources the caller may query in the active company, with their words (no counts, no records).
  app.get('/home/query/sources', requireActiveCompany, (c) => guarded(c, QUERY_TIMEOUT_MS, async () => {
    c.header('Cache-Control', 'private, no-store');
    return c.json({ sources: (await (await serviceOf()).available(ctxOf(c))).map(vocabularyOf) });
  }));

  app.post('/home/query', requireActiveCompany, (c) => guarded(c, QUERY_TIMEOUT_MS, async () => {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await (await serviceOf()).run(body?.plan, ctxOf(c)));
  }));

  // All context values except conversation come from the authenticated request; the service reauthorizes it.
  const resultContext=(c,conversationId)=>({...ctxOf(c),conversationId});
  app.get('/home/result-sets',requireActiveCompany,c=>guarded(c,QUERY_TIMEOUT_MS,async()=>{
    c.header('Cache-Control','private, no-store');const sets=(await serviceOf()).resultSets;if(!sets)throw new ResultSetError();
    return c.json(await sets.list(resultContext(c,c.req.query('conversationId'))));
  }));
  app.get('/home/result-sets/:id',requireActiveCompany,c=>guarded(c,QUERY_TIMEOUT_MS,async()=>{
    c.header('Cache-Control','private, no-store');
    const sets=(await serviceOf()).resultSets;if(!sets)throw new ResultSetError();
    return c.json(await sets.read(resultContext(c,c.req.query('conversationId')),c.req.param('id'),c.req.query()));
  }));
  for(const action of ['derive','select','refresh','aggregate','invalidate','remove'])app.post(`/home/result-sets/:id/${action}`,requireActiveCompany,c=>guarded(c,QUERY_TIMEOUT_MS,async()=>{
    c.header('Cache-Control','private, no-store');
    const body=await c.req.json().catch(()=>({}));
    const sets=(await serviceOf()).resultSets;if(!sets)throw new ResultSetError();
    const ctx=resultContext(c,body.conversationId);
    const result=await sets[action](ctx,c.req.param('id'),action==='derive'?{filters:body.filters,terms:body.terms}:action==='select'?{ids:body.ids,exclude:body.exclude??[],scope:body.scope??'all'}:undefined);
    return c.json(result??{ok:true});
  }));

  // body: { plan, format: 'xlsx'|'csv'|'pdf', target: 'table'|'records' }
  app.post('/home/query/export', requireActiveCompany, (c) => guarded(c, EXPORT_TIMEOUT_MS, async () => {
    const body = await c.req.json().catch(() => ({}));
    const format = ['xlsx', 'csv', 'pdf'].includes(body?.format) ? body.format : null;
    if (!format) throw new HomeQueryError('Formato no válido.', 400);
    const ctx = ctxOf(c);
    const service = await serviceOf();

    if (body?.target === 'records') {
      if (format === 'pdf') throw new HomeQueryError('Los registros se exportan en Excel o CSV.', 400);
      const prepared = await service.prepare({ ...body.plan, op: 'list', groupBy: undefined, measure: undefined, page: undefined }, ctx);
      if (prepared.needsInput) throw new HomeQueryError('Aclara la consulta antes de exportar.', 400);
      if (!prepared.scope) {
        // Every other source: the matching records (up to 5000) with the columns its declaration lists.
        const response = await service.run({ ...body.plan, op: 'list', groupBy: undefined, measure: undefined, page: undefined }, ctx, { exportAll: true });
        const table = tableOf(response);
        const name = `${response.source.entity}-registros-${STAMP()}`;
        const headers = { 'X-Export-Count': String(response.result.rows.length) };
        if (format === 'csv') return c.body(tableToCsv(table), 200, { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` });
        return c.body(await tableToXlsx(table, response.source.label), 200, { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` });
      }
      const { filters, scope } = prepared;
      const { adminStatus, ...rest } = filters;
      const catalog = await exporter.columnCatalog(ctx.companyId);
      const file = await exporter.exportItems(ctx.companyId, {
        format, columns: catalog.columns.filter((col) => col.default).map((col) => col.key),
        filters: { ...rest, ...(adminStatus === 'all' ? { adminStatus: ADMIN_STATUSES } : adminStatus ? { adminStatus } : {}) },
      }, scope);
      return c.body(Readable.toWeb(file.stream), 200, {
        'Content-Type': file.contentType, 'Content-Disposition': `attachment; filename="${file.filename}"`, 'X-Export-Count': String(file.total),
      });
    }

    const response = await service.run({ ...body?.plan, page: 1, limit: 50 }, ctx);
    if (response.status !== 'ok') throw new HomeQueryError('Aclara la consulta antes de exportar.', 400);
    const label = response.source.label;
    const name = `${label.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-')}-consulta-${STAMP()}`;
    if (format === 'pdf') {
      const branding = await resolveCompanyBranding({ prisma, companyId: ctx.companyId });
      const subtitle = String(body?.title ?? '').slice(0, 120) || `Consulta de ${label.toLowerCase()}`;
      const pdf = await buildReportPdf({ branding, response, meta: { title: `Informe de ${label.toLowerCase()}`, subtitle, chips: response.chips.map((ch) => ch.label), sourceLabel: `${label} (Runly)`, generatedAt: new Date(), timeZone: getConfiguredTimeZone() } });
      return c.body(pdf, 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="informe-${name}.pdf"` });
    }
    const table = tableOf(response);
    if (format === 'csv') return c.body(tableToCsv(table), 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` });
    return c.body(await tableToXlsx(table), 200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` });
  }));

  // Content Intelligence is the only OCR: the Home just says whether its worker is connected.
  async function contentWorkerOnline() {
    try {
      const [row] = await prisma.$queryRaw`SELECT 1 AS ok FROM runly_content.worker WHERE heartbeat_at > now() - interval '90 seconds' LIMIT 1`;
      return Boolean(row);
    } catch { return false; }
  }

  // multipart: file. Read and discarded: nothing is stored, nothing goes to an AI provider.
  app.post('/home/attachments/inspect', requireActiveCompany, (c) => guarded(c, ATTACHMENT_TIMEOUT_MS, async (signal) => {
    if (Number(c.req.header('content-length') ?? 0) > ATTACHMENT_LIMITS.fileBytes + 64 * 1024) throw new HomeQueryError('El archivo supera el límite de 10 MB.', 413);
    const body = await c.req.parseBody().catch(() => ({}));
    const file = body?.file;
    if (!file || typeof file.arrayBuffer !== 'function') throw new HomeQueryError('Adjunta un archivo.', 400);
    const name = String(file.name ?? 'archivo').slice(0, 200);
    const out = await inspectAttachment({ buffer: Buffer.from(await file.arrayBuffer()), name, signal });
    if (out.kind === 'image' || out.scanned) out.contentIntelligence = await contentWorkerOnline();
    return c.json({ name, ...out });
  }));

  async function comparison(c) {
    const body = await c.req.json().catch(() => ({}));
    const service = await serviceOf();
    const inventory = service.sourceOf('runly.inventory', 'item');
    const ctx = await service.authorize(ctxOf(c), inventory);
    const scope = await inventory.custom.scopeOf(ctx).catch((err) => { throw new HomeQueryError(err.message, err.status ?? 403); });
    return { body, result: await compareSerials(prisma, { companyId: ctx.companyId, scope, values: body?.values }) };
  }

  // body: { values: [{ row, value }] } -> categories per row; only permitted items are ever looked at.
  app.post('/home/inventory/serials/compare', requireActiveCompany, (c) => guarded(c, QUERY_TIMEOUT_MS, async () => c.json((await comparison(c)).result)));

  // body: { values, format: 'xlsx'|'csv', only?: category } -> the comparison recomputed now, as a file.
  app.post('/home/inventory/serials/export', requireActiveCompany, (c) => guarded(c, EXPORT_TIMEOUT_MS, async () => {
    const { body, result } = await comparison(c);
    const format = body?.format === 'csv' ? 'csv' : 'xlsx';
    const only = Object.hasOwn(RESULT_LABELS, body?.only) ? body.only : null;
    const table = comparisonTable(result, only);
    const name = `comparacion-series-${STAMP()}`;
    if (format === 'csv') return c.body(tableToCsv(table), 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` });
    return c.body(await tableToXlsx(table, 'Comparación'), 200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` });
  }));

  return app;
}
