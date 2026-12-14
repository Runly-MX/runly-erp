// MirAI document intelligence: read documents, structure them, reconcile them deterministically against other documents,
// Inventory and Purchases, and keep the results for the conversation. Everything is built on what already exists:
//   files service (authorization, storage)  Content Intelligence (published OCR)  Home attachment readers (sheet/PDF layout)
//   intelligence store (mcp_state, bound to owner + company + "mirai:<conversation>", TTL)  Home query service (inventory area scope)
// No model call happens here and no text of a document is ever treated as an instruction.
import { createHash } from 'node:crypto';
import { createIntelligenceStore } from '../intelligence/store.js';
import { createMcpAccess } from '../../mcp/access.js';
import { inspectAttachment, compareSerials, ATTACHMENT_LIMITS } from '../home-query/attachments.js';
import { miraiBinding } from '../../routes/chat/mirai-execution-scope.js';
import { tablesFromInspection, candidateTable, docxTables } from './structure.js';
import { reconcileTables } from './reconcile-engine.js';
import { exportTable, pickRows, toCsv, toXlsx, STATUS_LABEL } from './export.js';

const TTL = 45 * 60;
const MAX_BYTES = 10 * 1024 * 1024;
const HANDLE = /^[A-Za-z0-9_-]{43}$/;
const fail = (message, status = 422, code = 'document_error') => { throw Object.assign(new Error(message), { status, code }); };
const hash = (b) => createHash('sha256').update(b).digest('hex');
const DOC_OK = /\.(xlsx|csv|tsv|docx|pdf|txt|jpe?g|png|heic|heif|webp)$/i;

export function createDocumentIntelligence({ prisma, filesService, content = null, getHomeQuery = null, readBytes, store = createIntelligenceStore(prisma), inspect = inspectAttachment, access = createMcpAccess(prisma) }) {
  const scopeOf = (ctx) => { const s = miraiBinding(ctx); if (!s) fail('Los documentos necesitan una conversación activa.', 409, 'no_conversation'); return s; };
  const actorArgs = (ctx, a) => ({ authUserId: ctx.actorAuthUserId, activeContext: { companyId: ctx.companyId, profileId: a?.actorProfileId ?? ctx.actorProfileId, isAdmin: a?.isAdmin, permissionSet: a?.permissionSet } });

  async function authorizedFile(ctx, fileId) {
    const a = await access.company(ctx.actorAuthUserId, ctx.companyId, 'files.assets.read');
    const file = await filesService.getById({ ...actorArgs(ctx, a), id: fileId }).catch((e) => fail(e.status === 403 ? 'No tienes acceso a ese archivo.' : 'Archivo no disponible.', e.status === 403 ? 403 : 404, 'file_unavailable'));
    if (!file?.enabled && file?.enabled !== undefined) fail('Archivo no disponible.', 404, 'file_unavailable');
    return { file, a };
  }
  async function handles(scope) {
    const rows = await prisma.mcpState.findMany({ where: { kind: 'intelligence', expiresAt: { gt: new Date() }, AND: [{ payload: { path: ['grantId'], equals: scope.grantId } }, { payload: { path: ['ownerId'], equals: scope.ownerId } }, { payload: { path: ['companyId'], equals: scope.companyId } }] }, orderBy: { createdAt: 'desc' }, take: 48 }).catch(() => []);
    return rows.filter((r) => r.payload?.docKind);
  }
  // A reference is the 43-char handle returned when it was created, or its short alias in this conversation (F1, R2): only the hash of a
  // handle is stored, so the alias is what survives into later turns.
  async function load(scope, ref, docKind) {
    const id = String(ref ?? '').trim();
    const row = HANDLE.test(id) ? await store.get(scope, id) : (await handles(scope)).find((r) => r.payload.docKind === docKind && r.payload.alias === id.toUpperCase());
    if (!row || row.payload.docKind !== docKind) fail('Fuente o resultado no disponible o caducado.', 404, 'not_found');
    return row;
  }
  async function putDoc(scope, payload) {
    const mine = (await handles(scope)).filter((r) => r.payload.docKind === payload.docKind), prefix = payload.docKind === 'source' ? 'F' : 'R';
    const alias = `${prefix}${Math.max(0, ...mine.map((r) => Number(String(r.payload.alias ?? '').slice(1)) || 0)) + 1}`;
    const body = { ...payload, alias }, id = await store.put(scope, body, TTL);
    return { id, alias, body };
  }
  const sourceSummary = (id, p, extra = {}) => ({ sourceId: id, alias: p.alias, name: p.name, format: p.format, method: p.method, version: p.version, state: p.state, fileId: p.fileId ?? null, revision: p.revision ?? null, sha256: p.sha256 ?? null,
    tables: p.tables.map((t) => ({ index: t.index, name: t.name, headers: t.headers, rows: t.rowCount, approximate: t.approximate || undefined, warnings: t.warnings?.length ? t.warnings : undefined })), warnings: p.warnings, ...extra });

  // ---- sources -------------------------------------------------------------------------------------------------------------------
  async function list(ctx) {
    const scope = scopeOf(ctx), rows = await handles(scope);
    const docs = (ctx.documents ?? []).map((d) => ({ refId: d.refId, name: d.name, kind: 'temporal', note: 'Texto reconocido de un adjunto temporal; usa extract con refId.' }));
    return { fuentes: rows.filter((r) => r.payload.docKind === 'source').map((r) => ({ kind: 'fuente', name: r.payload.name, version: r.payload.version, method: r.payload.method, tables: r.payload.tables.length, supersededBy: r.payload.supersededBy ?? undefined, expiresAt: r.expiresAt })),
      resultados: rows.filter((r) => r.payload.docKind === 'result').map((r) => ({ kind: 'resultado', title: r.payload.title, summary: r.payload.summary && { expected: r.payload.summary.expectedRows, observed: r.payload.summary.observedRows, exact: r.payload.summary.exact, difference: r.payload.summary.difference, missing: r.payload.summary.missing, extra: r.payload.summary.extra }, expiresAt: r.expiresAt })),
      adjuntosTemporales: docs, note: 'Los identificadores (sourceId/resultId) los devuelve cada operación; no los inventes.' };
  }

  async function bytesOf(file) { const b = await readBytes(file); if (!b?.length) fail('No se pudo leer el archivo.', 503, 'storage_unavailable'); if (b.length > MAX_BYTES) fail('El archivo supera 10 MB.', 413, 'file_too_large'); return b; }
  async function fromBytes(buffer, name, mime) {
    const lower = String(name).toLowerCase();
    if (/\.docx$/.test(lower) || /wordprocessingml/.test(mime ?? '')) { const d = await docxTables(buffer); return { format: 'docx', method: 'docx-xml', tables: d.tables, pages: [{ unit: 1, text: d.text }], warnings: d.tables.length ? [] : ['NO_TABLES_FOUND'], scanned: false }; }
    const out = await inspect({ buffer, name });
    if (out.kind === 'image') return { format: 'image', method: 'needs-ocr', tables: [], pages: [], warnings: ['IMAGE_REQUIRES_PUBLISHED_OCR'], needsOcr: true };
    const t = tablesFromInspection(out, name);
    const pages = out.kind === 'document' ? (out.pages ?? [{ page: 1, text: out.text }]).map((p) => ({ unit: p.page ?? 1, text: p.text })) : [];
    return { format: out.kind === 'sheet' ? (/\.csv$/i.test(name) ? 'csv' : 'xlsx') : (out.format ?? 'document'), method: out.kind === 'sheet' ? 'sheet-reader' : out.scanned ? 'needs-ocr' : 'pdf-layout', tables: t.tables, pages, warnings: [...t.warnings, ...(out.truncated ? ['TEXT_TRUNCATED'] : [])], needsOcr: Boolean(out.scanned) };
  }
  async function publishedOcr(ctx, a, file) {
    if (!content?.result) return null;
    const d = await content.result({ ...actorArgs(ctx, a), id: file.id }).catch(() => null);
    return d && ['done', 'empty'].includes(d.state) && !d.showingPreviousResult ? d : null;
  }

  async function extract(ctx, { fileId, refId, force = false }) {
    const scope = scopeOf(ctx);
    if (fileId) {
      const { file, a } = await authorizedFile(ctx, fileId);
      if (!force) for (const r of await handles(scope)) if (r.payload.docKind === 'source' && r.payload.fileId === file.id && r.payload.revision === file.contentRevision && !r.payload.supersededBy && r.payload.state !== 'pending_processing')
        return { ...sourceSummary(r.payload.alias, r.payload), reused: true, note: 'Se reutilizó la extracción vigente; no se procesó de nuevo.' };
      const name = file.originalName ?? 'archivo';
      if (!DOC_OK.test(name)) fail('Formato no compatible. Usa PDF, XLSX, CSV, DOCX o imágenes.', 415, 'unsupported_format');
      let doc, method, state = 'ready';
      const bytes = await bytesOf(file);
      doc = await fromBytes(bytes, name, file.mimeType);
      if (doc.needsOcr) {
        const d = await publishedOcr(ctx, a, file);
        if (d) { doc = { ...doc, method: 'ocr-published', tables: [candidateTable(d.pages ?? [], { method: 'OCR publicado' })], pages: (d.pages ?? []).map((p) => ({ unit: p.unit, text: p.text })), warnings: [...doc.warnings.filter((w) => !/REQUIRES|NEEDS/.test(w)), 'OCR_CANDIDATES_NOT_CONFIRMED'] }; }
        else { state = 'pending_processing'; doc = { ...doc, tables: [], pages: [] }; }
      }
      method = doc.method;
      const payload = { docKind: 'source', name, format: doc.format, method, state, version: 1, fileId: file.id, revision: file.contentRevision ?? null, sha256: hash(bytes), tables: doc.tables, pageCount: doc.pages.length, warnings: doc.warnings };
      const previous = [...await handles(scope)].find((r) => r.payload.docKind === 'source' && r.payload.fileId === file.id && !r.payload.supersededBy);
      if (previous) payload.version = previous.payload.version + 1;
      const put = await putDoc(scope, payload);
      if (previous) await prisma.mcpState.update({ where: { id: previous.id }, data: { payload: { ...previous.payload, supersededBy: put.alias } } });
      return { ...sourceSummary(put.id, put.body), ...(state === 'pending_processing' ? { note: 'Sin texto reconocido vigente: este archivo necesita procesamiento de texto en Runly (Content Intelligence). No se ejecutó OCR aquí.' } : {}) };
    }
    if (refId) {
      const d = (ctx.documents ?? []).find((x) => x.refId === refId); if (!d) fail('Ese adjunto temporal no está disponible en esta conversación.', 404, 'not_found');
      const pages = await prisma.$queryRaw`SELECT p.unit, p.text FROM runly_content.temp_page p JOIN runly_content.temp_job j ON j.id = p.job_id WHERE j.id = ${d.jobId}::uuid AND j.company_id = ${ctx.companyId}::uuid AND j.owner_id = ${ctx.actorProfileId}::uuid AND j.session_id = ${String(ctx.workSession ?? '')} AND j.expires_at > now() ORDER BY p.unit LIMIT 200`;
      if (!pages.length) fail('El texto reconocido expiró o es de otra sesión de trabajo. Vuelve a adjuntar el archivo.', 410, 'expired');
      const payload = { docKind: 'source', name: d.name, format: 'ocr-text', method: 'ocr-temporary', state: 'ready', version: 1, tables: [candidateTable(pages, { method: 'OCR temporal' })], pageCount: pages.length, warnings: ['OCR_CANDIDATES_NOT_CONFIRMED'] };
      const put = await putDoc(scope, payload); return sourceSummary(put.id, put.body);
    }
    return fail('Indica fileId (archivo guardado en Runly) o refId (adjunto temporal).', 400);
  }

  async function table(ctx, { sourceId, table: t = 0, offset = 0, limit = 15, q = '' }) {
    const scope = scopeOf(ctx), row = await load(scope, sourceId, 'source');
    await revalidateSource(ctx, row.payload);
    const tb = row.payload.tables[t]; if (!tb) fail('No hay una tabla en esa posición.', 404);
    const needle = String(q).trim().toLowerCase(), rows = needle ? tb.rows.filter((r) => Object.values(r.v).some((x) => x.toLowerCase().includes(needle))) : tb.rows;
    const page = rows.slice(offset, offset + Math.min(limit, 25));
    return { name: tb.name, headers: tb.headers, total: rows.length, offset, rows: page.map((r) => ({ n: r.n, ...r.v, _ref: r.ref })), nextOffset: offset + page.length < rows.length ? offset + page.length : null, warnings: tb.warnings, untrusted: true };
  }
  async function revalidateSource(ctx, p) { if (p.fileId) await authorizedFile(ctx, p.fileId); }

  // Supersede: the new version becomes the one reconciliations use when the person says "la versión corregida".
  async function replace(ctx, { oldSourceId, newSourceId }) {
    const scope = scopeOf(ctx), a = await load(scope, oldSourceId, 'source'), b = await load(scope, newSourceId, 'source');
    await prisma.mcpState.update({ where: { id: a.id }, data: { payload: { ...a.payload, supersededBy: b.payload.alias } } });
    await prisma.mcpState.update({ where: { id: b.id }, data: { payload: { ...b.payload, supersedes: a.payload.name, version: Math.max(b.payload.version, a.payload.version + 1) } } });
    return { replaced: a.payload.name, by: b.payload.name, note: 'Las siguientes comparaciones usan la versión nueva; la anterior se conserva como evidencia hasta caducar.' };
  }

  // ---- sides of a reconciliation ---------------------------------------------------------------------------------------------------
  const rowsOf = (tb) => tb.rows.map((r) => ({ n: r.n, v: r.v, ref: r.ref }));
  async function docSide(ctx, scope, spec) {
    const row = await load(scope, spec.sourceId, 'source');
    if (row.payload.supersededBy && !spec.allowSuperseded) fail(`«${row.payload.name}» tiene una versión más reciente en esta conversación; usa esa o indica allowSuperseded.`, 409, 'superseded');
    await revalidateSource(ctx, row.payload);
    const tb = row.payload.tables[spec.table ?? 0]; if (!tb) fail('No hay una tabla en esa posición.', 404);
    return { rows: rowsOf(tb), source: { name: row.payload.name, kind: 'document', fileId: row.payload.fileId ?? null, table: tb.name, version: row.payload.version, method: row.payload.method }, headers: tb.headers };
  }
  async function inventorySide(ctx, scope, spec) {
    if (!getHomeQuery) fail('Inventarios no está disponible para comparar.', 503);
    const doc = await docSide(ctx, scope, spec), col = spec.column;
    if (!doc.headers.includes(col)) fail(`La columna «${col}» no existe en la tabla.`, 400);
    const service = await getHomeQuery(), inventory = service.sourceOf('runly.inventory', 'item');
    if (!inventory) fail('Inventarios no está disponible en esta instancia.', 503);
    const hctx = await service.authorize({ actorAuthUserId: ctx.actorAuthUserId, companyId: ctx.companyId, actorProfileId: ctx.actorProfileId }, inventory);
    const iscope = await inventory.custom.scopeOf(hctx);
    const values = doc.rows.map((r) => ({ row: r.n, value: r.v[col] }));
    const cmp = await compareSerials(prisma, { companyId: ctx.companyId, scope: iscope, values });
    const ids = [...new Set(cmp.rows.flatMap((r) => (r.items ?? []).map((i) => i.id)))];
    const models = new Map((ids.length ? await prisma.invItem.findMany({ where: { companyId: ctx.companyId, id: { in: ids } }, select: { id: true, model: true } }) : []).map((m) => [m.id, m.model ?? '']));
    const seen = new Set(), rows = [];
    for (const r of cmp.rows) for (const it of r.items ?? []) { if (seen.has(it.id)) continue; seen.add(it.id);
      rows.push({ n: rows.length + 1, v: { serie: it.serialNumber ?? '', activo: it.assetTag ?? '', nombre: it.name ?? '', marca: it.brand ?? '', modelo: models.get(it.id) ?? '', ubicacion: it.location ?? '', area: it.area ?? '', estado: it.adminStatus ?? '' }, ref: `Inventario ${it.assetTag || it.serialNumber || it.id}`, meta: { entity: { entityType: 'inventory_item', recordId: it.id } } }); }
    return { rows, headers: ['serie', 'activo', 'nombre', 'marca', 'modelo', 'ubicacion', 'area', 'estado'], source: { name: 'Inventario (registros que puedes ver)', kind: 'inventory', scopeNote: 'Solo se comprobó tu conjunto autorizado (empresa, áreas y permisos); no prueba que un equipo no exista en otra área.' } };
  }
  async function purchaseSide(ctx, spec) {
    const a = await access.company(ctx.actorAuthUserId, ctx.companyId, 'purchases.order.read'); await access.module(a, 'runly.purchases');
    const order = await prisma.purchaseOrder.findFirst({ where: { companyId: ctx.companyId, number: String(spec.purchaseOrder) } });
    if (!order) fail('No encontré esa orden de compra en tu empresa.', 404);
    const lines = await prisma.purchaseLine.findMany({ where: { companyId: ctx.companyId, ownerType: 'PURCHASE_ORDER', ownerId: order.id }, orderBy: { sortOrder: 'asc' } });
    const dec = (d) => (d == null ? '' : d.toString());
    const rows = lines.map((l, i) => ({ n: i + 1, v: { partida: String(i + 1), descripcion: l.description ?? '', cantidad: dec(l.quantity), unidad: l.unit ?? '', precio_unitario: dec(l.unitAmount), importe: dec(l.total), moneda: order.currency, recibida: dec(l.receivedQuantity), pendiente: l.quantity == null ? '' : l.quantity.minus(l.receivedQuantity ?? 0).toString() }, ref: `${order.number} partida ${i + 1}`, meta: { entity: { entityType: 'purchase_order', recordId: order.id } } }));
    return { rows, headers: ['partida', 'descripcion', 'cantidad', 'unidad', 'precio_unitario', 'importe', 'moneda', 'recibida', 'pendiente'], source: { name: `Orden de compra ${order.number}`, kind: 'purchase_order', orderId: order.id, status: order.status, currency: order.currency } };
  }
  const sideOf = (ctx, scope, spec) => spec?.inventory ? inventorySide(ctx, scope, spec.inventory) : spec?.purchaseOrder ? purchaseSide(ctx, spec) : spec?.sourceId ? docSide(ctx, scope, spec) : fail('Cada lado necesita sourceId, inventory o purchaseOrder.', 400);

  async function reconcile(ctx, args) {
    const scope = scopeOf(ctx);
    const exp = await sideOf(ctx, scope, args.expected), obs = await sideOf(ctx, scope, args.observed);
    const need = (side, col, name) => { if (!side.headers.includes(col)) fail(`La columna «${col}» no existe en ${name}. Columnas: ${side.headers.join(', ')}.`, 400); };
    const keys = (args.keys ?? []).map((k) => ({ kind: 'text', ...k })); if (!keys.length) fail('Indica las columnas clave (keys).', 400);
    for (const k of keys) { need(exp, k.expected, exp.source.name); need(obs, k.observed, obs.source.name); }
    const properties = args.properties ?? []; for (const p of properties) { need(exp, p.expected, exp.source.name); need(obs, p.observed, obs.source.name); }
    const result = reconcileTables({ rows: exp.rows }, { rows: obs.rows }, { keys, properties, equivalences: args.equivalences ?? [], dedupe: Boolean(args.dedupe) });
    const sources = [exp.source, obs.source];
    const payload = { docKind: 'result', title: args.title || `${exp.source.name} contra ${obs.source.name}`, summary: result.summary, rules: result.rules, rows: result.rows, sources, algorithmVersion: result.algorithmVersion,
      checks: { fileIds: sources.map((s) => s.fileId).filter(Boolean), inventory: sources.some((s) => s.kind === 'inventory'), purchaseOrders: sources.filter((s) => s.orderId).map((s) => s.orderId) } };
    const put = await putDoc(scope, payload), id = put.id;
    return { resultId: id, alias: put.alias, title: payload.title, summary: result.summary, rules: result.rules, sources: sources.map(({ name, kind, scopeNote }) => ({ name, kind, scopeNote })), candidatesNote: result.summary.withCandidates ? 'Hay candidatos por revisar (caracteres parecidos o un carácter de diferencia). No son coincidencias.' : undefined };
  }

  async function revalidateResult(ctx, p) {
    for (const f of p.checks?.fileIds ?? []) await authorizedFile(ctx, f);
    if (p.checks?.purchaseOrders?.length) { const a = await access.company(ctx.actorAuthUserId, ctx.companyId, 'purchases.order.read'); await access.module(a, 'runly.purchases'); }
    if (p.checks?.inventory) { if (!getHomeQuery) fail('Resultado no disponible.', 404); const s = await getHomeQuery(); await s.authorize({ actorAuthUserId: ctx.actorAuthUserId, companyId: ctx.companyId, actorProfileId: ctx.actorProfileId }, s.sourceOf('runly.inventory', 'item')); }
  }
  async function resultRow(ctx, resultId) {
    const row = await load(scopeOf(ctx), resultId, 'result');
    try { await revalidateResult(ctx, row.payload); } catch { fail('Resultado no disponible: ya no tienes acceso a sus fuentes.', 404, 'not_found'); }
    return row.payload;
  }
  function filterRows(p, { view = 'full', q = '' }) {
    let rows = pickRows(p, view); const n = String(q).trim().toLowerCase();
    if (n) rows = rows.filter((r) => JSON.stringify([r.key, r.expected?.values, r.observed?.map((o) => o.values)]).toLowerCase().includes(n));
    return rows;
  }
  async function result(ctx, { resultId, view = 'full', q = '', offset = 0, limit = 10 }) {
    const p = await resultRow(ctx, resultId), rows = filterRows(p, { view, q }), take = Math.min(Math.max(limit, 1), 50);
    return { title: p.title, summary: p.summary, view, total: rows.length, offset, nextOffset: offset + take < rows.length ? offset + take : null, sources: p.sources.map((s) => ({ name: s.name, kind: s.kind, scopeNote: s.scopeNote })),
      rows: rows.slice(offset, offset + take).map((r) => ({ n: r.n, estado: STATUS_LABEL[r.status], key: r.key, expected: r.expected?.values, observed: r.observed?.[0]?.values, observedCount: r.observed?.length, diffs: r.diffs.length ? r.diffs : undefined, flags: r.flags?.length ? r.flags : undefined, candidates: r.candidates,
        refs: [r.expected?.ref, ...(r.observed ?? []).map((o) => o.ref)].filter(Boolean), entities: (r.observed ?? []).map((o) => o.meta?.entity).filter(Boolean).slice(0, 3) })), rules: p.rules, untrusted: true };
  }
  async function exportResult(ctx, { resultId, view = 'full', format = 'xlsx' }) {
    const p = await resultRow(ctx, resultId);
    if (format === 'csv') return { contentType: 'text/csv; charset=utf-8', ext: 'csv', body: toCsv(exportTable(p, view)) };
    return { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx', body: await toXlsx(p, view) };
  }
  async function release(ctx, { id }) {
    const sc = scopeOf(ctx), alias = String(id).toUpperCase(), found = (await handles(sc)).find((r) => r.payload.alias === alias) ?? (HANDLE.test(id) ? await store.get(sc, id) : null);
    if (!found) fail('Fuente o resultado no disponible o caducado.', 404, 'not_found');
    await prisma.mcpState.delete({ where: { id: found.id } }); return { released: true };
  }
  return { list, extract, table, replace, reconcile, result, exportResult, release, handles, load };
}
