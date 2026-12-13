import { createHash } from 'node:crypto';
import { createMcpAccess } from './access.js';
import { createMcpState } from './state.js';
import { insist, McpError } from './config.js';
import { createFilesService } from '../services/files-service.js';
import { createContentIntelligence } from '../services/content-intelligence/service.js';
import { readCatalogBytes } from '../services/catalog/catalog-download.js';
import { extractIsolated } from '../services/intelligence/extraction.js';
import { createIntelligenceStore } from '../services/intelligence/store.js';
import { extractRows } from '../services/intelligence/structured.js';
import { createFileDiscovery } from '../services/intelligence/file-discovery.js';
import { extractIdentifiers } from '../services/content-intelligence/record-links.js';
import { intelligenceTools } from './intelligence-tools.js';
import { createIntelligenceJobs, pageRows } from './intelligence-jobs.js';
import { ATTACHMENT_TARGETS, createAttachmentTargets } from './attachment-targets.js';
import { createInventorySchema } from '../services/intelligence/inventory-schema.js';
import { createInventoryQuery } from '../services/intelligence/inventory-query.js';
import { createInventorySelections } from '../services/intelligence/inventory-selections.js';
import { nativeEntityService } from '../services/intelligence/native-domain.js';
import { createRme3Intelligence } from '../services/intelligence/rme3.js';
import { invokeRme3 } from './adapters/rme3-intelligence.js';
import { createServiceSources } from '../services/intelligence/service-sources.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function createIntelligenceRuntime({ prisma, config, supabaseAdmin, download = readCatalogBytes, invokeModule = null, readServiceQuery = null }) {
  const files = createFilesService({ prisma, supabaseAdmin });
  const content = createContentIntelligence({ prisma, filesService: files, supabaseAdmin });
  const store = createIntelligenceStore(prisma);
  const discovery = createFileDiscovery({ prisma, files });
  const jobs = createIntelligenceJobs({ prisma, store, discovery, content, load, context });
  const attachments = createAttachmentTargets({ prisma });
  async function context(auth, companyId, { fresh = false } = {}) {
    // Initial checks may reuse this HTTP request's authorization. Delivery,
    // publication and external I/O always request a separate fresh snapshot.
    const row = await createMcpState(prisma).get('grant', auth.grantId);
    insist(row && !row.payload.revoked && row.payload.authUserId === auth.authUserId && row.payload.resource === config.resource, 'invalid_token', 'Conexión revocada.', 401);
    insist(row.payload.companyIds.includes(companyId), 'company_not_granted', 'Empresa no autorizada.', 403);
    insist(auth.scopes.includes('files:read') && row.payload.scopes.includes('files:read'), 'insufficient_scope', 'Se requiere files:read.', 403);
    const access = !fresh && auth.access ? auth.access : createMcpAccess(prisma, new Map()), a = await access.company(auth.authUserId, companyId, 'files.assets.read');
    await access.module(a, 'runly.files');
    return { a, access, loadedSources: new Map(), loadedResults: new Map(), auth: { ...auth, scopes: auth.scopes.filter(s => row.payload.scopes.includes(s)) }, scope: { ownerId: auth.authUserId, grantId: auth.grantId, companyId }, args: { authUserId: auth.authUserId, activeContext: { companyId, profileId: a.actorProfileId, isAdmin: a.isAdmin, permissionSet: a.permissionSet } } };
  }
  async function authorizedFile(ctx, id) {
    const f = await files.getById({ ...ctx.args, id });
    insist(f.enabled && f.entityId === ctx.scope.companyId, 'not_found', 'Archivo no disponible.', 404);
    if (f.moduleKey && !['runly.files', 'atlas.files'].includes(f.moduleKey)) {
      const key = f.moduleKey.replace(/^atlas\./, 'runly.');
      insist(ctx.auth.scopes.includes(`${key.slice(6)}:read`), 'insufficient_scope', 'Autoriza también el módulo de origen.', 403);
      await createMcpAccess(prisma).module(ctx.a, key);
    }
    return f;
  }
  async function load(ctx, sourceId, { unit = null, depth = 0 } = {}) {
    insist(depth <= 8, 'dependency_limit', 'La fuente tiene demasiadas dependencias.');
    // Deduplicate dependency traversal only inside this authorization snapshot.
    // Final publication/read creates a separate fresh context, with empty maps.
    const cacheKey = `${sourceId}:${unit ?? ''}`, cached = ctx.loadedSources.get(cacheKey);
    if (cached?.row.expiresAt > new Date()) return cached;
    const row = await store.get(ctx.scope, sourceId), s = row.payload;
    insist(s.document && s.kind !== 'result', 'not_found', 'Fuente no disponible.', 404);
    for (const id of s.dependencies ?? []) await load(ctx, id, { depth: depth + 1 });
    if (s.fileId) {
      const f = await authorizedFile(ctx, s.fileId);
      insist(f.contentRevision === s.revision, 'source_changed', 'El archivo cambió. Analízalo de nuevo.', 409);
    }
    if (s.inventorySelection) {
      insist(ctx.auth.scopes.includes('inventory:read'), 'insufficient_scope', 'Se requiere inventory:read para esta fuente.', 403);
      await ctx.access.module(ctx.a, 'runly.inventory');
      const metadata = createInventorySchema({ prisma }), scopedQuery = createInventoryQuery({ prisma, metadata });
      const selections = createInventorySelections({ prisma, metadata, query: scopedQuery, sourceReader: async (_a, id) => { const v = await load(ctx, id, { depth: depth + 1 }); return { ...v.source, document: v.document }; } });
      const b = await selections.batch({ ...ctx.a, selectionBinding: ctx.scope }, s.inventorySelection.selectionId, s.inventorySelection.offset, s.inventorySelection.limit);
      insist(b.row.payload.selectionHash === s.inventorySelection.selectionHash, 'source_changed', 'La selección de Inventarios cambió.', 409);
    }
    if (s.nativeSelection) {
      const n = s.nativeSelection;
      if (n.domain === 'rme3') {
        insist(ctx.auth.scopes.includes('core:read'), 'insufficient_scope', 'Se requiere consentimiento de módulos.', 403);
        const service = createRme3Intelligence({ prisma, supabaseAdmin, invoke: (a, key, request) => invokeRme3(invokeModule, a, key, request), sourceReader: async (_a, id) => { const r = await load(ctx, id, { depth: depth + 1 }); return { ...r.source, document: r.document }; } });
        const b = await service.entityService(n.entity).selections.batch({ ...ctx.a, readScopes: ctx.auth.scopes, selectionBinding: ctx.scope }, n.selectionId, n.offset, n.limit);
        insist(b.row.payload.selectionHash === n.selectionHash, 'source_changed', 'La selección cambió.', 409);
      } else {
      insist(['purchases', 'fleet'].includes(n.domain) && ctx.auth.scopes.includes(`${n.domain}:read`), 'insufficient_scope', 'Se requiere consentimiento del dominio de la fuente.', 403);
      const service = nativeEntityService({ prisma, domain: n.domain, entity: n.entity, sourceReader: async (_a, id) => { const r = await load(ctx, id, { depth: depth + 1 }); return { ...r.source, document: r.document }; } });
      const b = await service.selections.batch({ ...ctx.a, readScopes: ctx.auth.scopes, selectionBinding: ctx.scope, assertModule: key => ctx.access.module(ctx.a, key) }, n.selectionId, n.offset, n.limit);
      insist(b.row.payload.selectionHash === n.selectionHash, 'source_changed', 'La selección cambió.', 409);
      }
    }
    if (s.serviceQuery) {
      insist(readServiceQuery, 'source_unavailable', 'No hay lector de consultas autorizado.', 403);
      await createServiceSources({ prisma, readQuery: readServiceQuery }).revalidate({ ...ctx.a, selectionBinding: ctx.scope, mcpScopes: ctx.auth.scopes }, s.serviceQuery);
    }
    let document = s.document;
    if (s.tempJobId) document = { ...document, ...await content.temp.status({ companyId: ctx.scope.companyId, profileId: ctx.a.actorProfileId }, hash(ctx.auth.grantId), s.tempJobId, { unit, includeGeometry: unit != null }) };
    if (s.indexed) document = { ...document, ...await content.result({ ...ctx.args, id: s.fileId }, { unit }) };
    if (s.fileId && (s.tempJobId || s.indexed)) insist((await authorizedFile(ctx, s.fileId)).contentRevision === s.revision, 'source_changed', 'El archivo cambió.', 409);
    const result = { row, source: s, document };
    ctx.loadedSources.set(cacheKey, result);
    return result;
  }
  const summary = (id, s, document, expiresAt) => ({ sourceId: id, fileId: s.fileId ?? null, name: s.name, mimeType: s.mimeType, sha256: s.sha256 ?? null,
    sizeBytes: s.sizeBytes, revision: s.revision ?? null, format: s.format, state: document.state, totalUnits: document.totalUnits ?? document.pages?.length ?? null,
    warnings: document.warnings ?? [], errorCode: document.errorCode ?? null, expiresAt, untrusted: true });
  async function analyze(args, ctx) {
    const refs = args.files ?? [], ids = args.request.input.fileIds;
    insist(refs.length + ids.length > 0 && refs.length + ids.length <= 5, 'invalid_sources', 'Selecciona entre uno y cinco archivos.');
    let bytesTotal = 0;
    const results = [];
    const policy = await content.effective(ctx.scope.companyId);
    const maxBytes = Math.min(10 * 1024 * 1024, policy.maxFileBytes);
    for (const input of [...refs.map(ref => ({ ref })), ...ids.map(fileId => ({ fileId }))]) {
      try {
      let bytes, name, file, declaredMime;
      if (input.ref) {
        const u = new URL(input.ref.download_url);
        insist(u.protocol === 'https:' && !u.username && !u.password && !u.hash, 'file_source_rejected', 'Usa una referencia HTTPS de archivo.');
        ({ buffer: bytes } = await download(u.href, { maxBytes, httpsOnly: true }));
        name = input.ref.file_name ?? input.ref.file_id; declaredMime = input.ref.mime_type ?? '';
      } else {
        file = await authorizedFile(ctx, input.fileId); name = file.originalName; declaredMime = file.mimeType;
        const document = await content.result({ ...ctx.args, id: file.id });
        // The text index is not a substitute for typed original tables. CSV,
        // XLSX, JSON and XML must retain their cells/columns and original values.
        const structuredOriginal = /(?:csv|tab-separated-values|spreadsheetml\.sheet|json|xml)$/.test(file.mimeType) || /\.(?:csv|tsv|xlsx|json|xml)$/i.test(name);
        if (!structuredOriginal && ['done', 'empty'].includes(document.state) && !document.showingPreviousResult) {
          const s = { fileId: file.id, revision: file.contentRevision, name, mimeType: file.mimeType, sizeBytes: Number(file.sizeBytes), sha256: /^[a-f0-9]{64}$/i.test(file.checksum ?? '') ? file.checksum : null, format: 'indexed', indexed: true, document: { state: document.state } };
          const sourceId = await store.put(ctx.scope, s); results.push(summary(sourceId, s, document)); continue;
        }
        insist(Number(file.sizeBytes) <= maxBytes, 'file_too_large', 'El archivo supera el límite de procesamiento.');
        const read = await supabaseAdmin.storage.from(file.bucket).download(file.objectKey);
        insist(!read.error && read.data, 'storage_unavailable', 'No se pudo leer el archivo.', 503);
        insist(read.data.size <= maxBytes, 'file_too_large', 'El objeto supera el límite de procesamiento.');
        bytes = Buffer.from(await read.data.arrayBuffer());
      }
      insist(name && !/[\x00-\x1f\x7f/\\]/.test(name), 'invalid_filename', 'Nombre de archivo inválido.');
      bytesTotal += bytes.length;
      insist(bytes.length && bytes.length <= 10 * 1024 * 1024 && bytesTotal <= 30 * 1024 * 1024, 'file_too_large', 'Máximo 10 MiB por archivo y 30 MiB por lote.');
      const document = await extractIsolated(bytes, { ...args.request.input.options, name, declaredMime });
      insist(document.needsOcr || policy.digitalExtraction, 'processing_disabled', 'La extracción digital está desactivada.', 409);
      insist(!policy.noAllowedTypes && (!policy.allowedMimeTypes.length || policy.allowedMimeTypes.includes(document.mimeType)), 'format_policy', 'La política no permite analizar este formato.', 409);
      const s = { name, mimeType: document.mimeType, sizeBytes: bytes.length, sha256: hash(bytes), format: document.format, document,
        ...(file ? { fileId: file.id, revision: file.contentRevision } : {}) };
      if (document.needsOcr) {
        try {
          const job = await content.temp.create({ companyId: ctx.scope.companyId, profileId: ctx.a.actorProfileId }, hash(ctx.auth.grantId), { buffer: bytes, name });
          s.tempJobId = job.id; s.document = { state: job.state, pages: [], warnings: document.warnings };
        } catch (error) {
          if (![409, 429, 415].includes(error.status)) throw error;
          s.document.state = 'partial'; s.document.errorCode = error.code ?? 'OCR_UNAVAILABLE';
          s.document.warnings.push('OCR_NOT_STARTED');
        }
      }
      let sourceId;
      try { sourceId = await store.put(ctx.scope, s); }
      catch (error) { if (s.tempJobId) await content.temp.discard({ companyId: ctx.scope.companyId, profileId: ctx.a.actorProfileId }, hash(ctx.auth.grantId), s.tempJobId); throw error; }
      // Revalidate after network/storage work before exposing the result.
      const fresh = await context(ctx.auth, ctx.scope.companyId, { fresh: true });
      if (file) await authorizedFile(fresh, file.id);
      results.push(summary(sourceId, s, s.document));
      } catch (error) {
        if ([401, 403].includes(error.status)) throw error;
        results.push({ state: 'failed', inputIndex: results.length, errorCode: error.code ?? 'analysis_failed' });
      }
    }
    const finalContext = await context(ctx.auth, ctx.scope.companyId, { fresh: true });
    for (const s of results) if (s.sourceId) await load(finalContext, s.sourceId);
    await prisma.auditLog.create({ data: { companyId: ctx.scope.companyId, actorId: ctx.a.actorProfileId, moduleKey: 'runly.files', action: 'intelligence.analyze', metadata: { count: results.length } } });
    return { sources: results, permanentImport: 'runly_files_import_prepare', partialBatch: results.some(s => s.state === 'failed') };
  }
  async function run(name, args, auth) {
    const tool = intelligenceTools().find(t => t.name === name);
    insist(tool, 'not_found', 'Herramienta no disponible.', 404);
    args = tool.inputSchema.parse(args);
    const op = args.request.operation, input = args.request.input;
    const ctx = await context(auth, args.companyId, { fresh: ['result_read','result_status','result_export'].includes(op) });
    insist(!args.files?.length || op === 'sources_analyze', 'invalid_sources', 'Los archivos solo se transfieren a sources_analyze.');
    if (op === 'intelligence_capabilities') {
      const policy = await content.effective(args.companyId);
      return { operation: op, result: { contractVersion: 1, modes: ['temporary', 'existing', 'combined'],
        formats: { digitalFixtureTested: ['pdf', 'xlsx', 'csv', 'tsv', 'docx', 'pptx', 'text', 'markdown', 'json', 'xml', 'zip-digital-entries'],
          requiresContentWorker: ['scanned-pdf', 'jpeg', 'png', 'webp', 'heic', 'heif', 'tiff', 'avif'],
          unsupported: ['xls-binary', 'audio-upload', 'video-upload', 'nested-zip', 'zip-with-ocr-entries'] },
        limits: { maxFiles: 5, maxFileBytes: Math.min(10485760, policy.maxFileBytes), maxBatchBytes: 31457280, retainedPerUser: 16, retentionMinutes: 45,
          maxRows: 10000, maxInlineRows: 200, maxScopeFiles: 1000, maxPageRows: 50, resultPageBytes: 32000, contentBudgetBytes: 2097152 },
        processing: { profile: policy.profile, digitalExtraction: policy.digitalExtraction, searchEnabled: policy.searchEnabled, paused: policy.paused,
          ocrPolicyPermits: policy.profile !== 'OFF' && !policy.paused && policy.manualOcr, workerReadiness: 'not-certified-by-this-operation' },
        permanentImport: { prepare: 'runly_files_import_prepare', commit: 'runly_files_import_commit', scope: 'files:write', approval: 'web-session-explicit' },
        clients: { chatgpt: 'fileParams-declared-account-transfer-not-certified', claudeCustomRemote: 'use-existing-runly-files-if-transfer-unavailable' } } };
    }
    if (op === 'sources_analyze') return { operation: op, result: await analyze(args, ctx) };
    if (jobs.operations.has(op)) return jobs.run(op, input, ctx);
    if (op === 'folders_list') return { operation: op, result: await discovery.list(ctx, input) };
    if (op === 'folder_resolve') return { operation: op, result: await discovery.resolve(ctx, input.path) };
    if (op === 'folder_items') return { operation: op, result: await discovery.items(ctx, input) };
    if (['file_details', 'content_status', 'content_read'].includes(op)) {
      const f = await authorizedFile(ctx, input.fileId);
      if (op === 'file_details') {
        const result = await discovery.details(ctx, f), specs = [];
        if (f.metadata?.mcpTarget) specs.push(f.metadata.mcpTarget);
        else if (f.metadata?.sourceEntityId) for (const spec of ATTACHMENT_TARGETS.filter(t => t.mode === 'native' && t.moduleKey === f.moduleKey && t.entityType === f.entityType)) specs.push({ type: spec.type, id: f.metadata.sourceEntityId });
        for (const spec of specs) {
          try {
            const target = await attachments.resolve(spec, { ...ctx.a, mcpScopes: ctx.auth.scopes }, { write: false, scopes: ctx.auth.scopes });
            result.relations.push({ type: target.spec.type, id: target.spec.id, name: target.snapshot.name, mode: target.mode, link: target.link });
          } catch (error) { if (![403, 404].includes(error.status) && error.name !== 'ZodError') throw error; }
        }
        result.relationsNotice = 'Solo destinos declarados y autorizados; no es un grafo universal de relaciones.';
        const fresh = await context(auth, args.companyId, { fresh: true });
        await authorizedFile(fresh, f.id);
        return { operation: op, result };
      }
      const data = await content.result({ ...ctx.args, id: f.id }, { unit: input.unit });
      let olderRevision = false;
      if (data.state === 'unprocessed') {
        const [previous] = await prisma.$queryRaw`SELECT EXISTS(SELECT 1 FROM runly_content.job WHERE file_id=${f.id}::uuid AND revision<>${f.contentRevision}) AS older`;
        olderRevision = Boolean(previous?.older);
      }
      const out = { fileId: f.id, revision: f.contentRevision, state: data.state, progress: data.progress ?? null, errorCode: data.errorCode ?? null,
        errorDetail: data.errorDetail ?? null, totalUnits: data.totalUnits ?? null, completedUnits: data.completedUnits ?? 0,
        indexConsistency: data.showingPreviousResult ? 'previous-publication' : olderRevision ? 'older-revision' : ['unprocessed', 'disabled'].includes(data.state) ? 'unindexed-current-revision' : 'current',
        candidates: extractIdentifiers(data.pages ?? []).map(value => ({ value, classification: 'extracted-candidate', confirmed: false })), untrusted: true };
      if (op === 'content_read') {
        const p = data.pages?.find(p => p.unit === input.unit);
        out.page = p ? { unit: p.unit, reference: p.reference, source: p.source, text: p.text.slice(input.textOffset, input.textOffset + 16000),
          nextTextOffset: p.text.length > input.textOffset + 16000 ? input.textOffset + 16000 : null,
          words: (p.words ?? []).slice(input.offset, input.offset + input.limit), confidence: p.confidence, engine: p.engine,
          nextRegionOffset: (p.words ?? []).length > input.offset + input.limit ? input.offset + input.limit : null, codes: (p.codes ?? []).slice(0, 50) } : null;
      }
      const fresh = await context(auth, args.companyId, { fresh: true });
      insist((await authorizedFile(fresh, f.id)).contentRevision === f.contentRevision, 'source_changed', 'El archivo cambió.', 409);
      return { operation: op, result: out };
    }
    if (op === 'source_release') {
      const source = (await store.get(ctx.scope, input.sourceId)).payload;
      if (source.tempJobId) await content.temp.discard({ companyId: ctx.scope.companyId, profileId: ctx.a.actorProfileId }, hash(auth.grantId), source.tempJobId);
      await store.remove(ctx.scope, input.sourceId);
      return { operation: op, result: { released: true } };
    }
    const { source, document, row } = await load(ctx, input.sourceId, { unit: input.unit });
    if (op === 'source_extract') {
      const extracted = extractRows(document, input, input.sourceId);
      const derived = { name: source.name, mimeType: 'application/json', format: 'structured', sizeBytes: source.sizeBytes, sha256: source.sha256,
        dependencies: [input.sourceId], document: extracted };
      const sourceId = await store.put(ctx.scope, derived, Math.max(1, Math.floor((row.expiresAt - Date.now()) / 1000)));
      return { operation: op, result: { ...summary(sourceId, derived, extracted, row.expiresAt), totalRows: extracted.rows.length, rules: input.rules } };
    }
    const result = summary(input.sourceId, source, document, row.expiresAt);
    if (op === 'source_read') {
      const unit = document.pages?.find(p => p.unit === input.unit);
      result.page = unit ? { unit: unit.unit, reference: unit.reference, source: unit.source, text: unit.text.slice(input.textOffset, input.textOffset + 16000),
        nextTextOffset: unit.text.length > input.textOffset + 16000 ? input.textOffset + 16000 : null, confidence: unit.confidence ?? null,
        coordinateSpace: unit.coordinateSpace ?? unit.engine?.canvas?.coordinateSpace ?? null, canvas: unit.engine?.canvas ?? null,
        words: (unit.words ?? unit.regions ?? []).slice(input.offset, input.offset + input.limit), codes: (unit.codes ?? []).slice(0, 50),
        nextRegionOffset: (unit.words ?? unit.regions ?? []).length > input.offset + input.limit ? input.offset + input.limit : null } : null;
      result.tables = (document.tables ?? []).slice(input.table, input.table + 1).map(t => { const p = pageRows(t.rows ?? t.records ?? [], input.offset, input.limit); return { reference: t.reference, headers: t.headers ?? [], rows: p.items, totalRows: p.total, nextOffset: p.nextOffset }; });
      if (document.rows) { const p = pageRows(document.rows, input.offset, input.limit); result.rows = p.items; result.totalRows = p.total; result.nextOffset = p.nextOffset; }
    }
    return { operation: op, result };
  }
  return { run: async (...args) => {
    try { return await run(...args); }
    catch (error) {
      if (error.status >= 400 && error.status < 500) throw error;
      if (error.name === 'ZodError') throw new McpError('invalid_request', 'Parámetros inválidos.', 400);
      // Never pass parser/driver errors with source text or signed URLs to the
      // transport's generic error logger.
      throw new McpError('intelligence_unavailable', 'La inteligencia documental no está disponible.', 503);
    }
  }, load, context, authorizedFile, store, content, files, discovery };
}
