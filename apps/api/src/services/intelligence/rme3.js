import { createHash } from 'node:crypto';
import { createNativeSelections, recordBinding } from './native-selections.js';
import { createNativeDomainIntelligence } from './native-domain.js';
import { createCompanyModuleService } from '../company-module-service.js';
import { contentFingerprint as hash, requireIntelligence as check } from './canonical.js';
import { createInventoryEvidence } from './inventory-evidence.js';
import { canReadModule } from './module-access.js';

// One transport-neutral boundary around the installed generated routes. The
// host supplies its own current identity, consent and trusted route invocation.
export function createRme3Intelligence({ prisma, invoke, sourceReader, supabaseAdmin }) {
  const evidence = createInventoryEvidence({ prisma, supabaseAdmin, allowCustomModules: true, originModules: [] });
  async function entries(ctx, moduleKey) {
    check(ctx.readScopes?.includes('core:read'), 'permission_denied', 'Se requiere consentimiento para módulos.', 403);
    const mods = await prisma.runlyModule.findMany({ where: { key: moduleKey ?? { startsWith: 'custom.' }, enabled: true, status: 'INSTALLED' }, select: { id: true, key: true, core: true, version: true, updatedAt: true, manifest: true } });
    const disabled = await createCompanyModuleService({ prisma }).listDisabledModuleIds(ctx.companyId, { installedModules: mods });
    const active = mods.filter(m => m.key.startsWith('custom.') && !disabled.has(m.id) && canReadModule(m, ctx.can));
    if (!active.length) return [];
    const views = await prisma.runlyView.findMany({ where: { moduleKey: { in: active.map(m => m.key) }, type: 'TABLE', enabled: true }, select: { moduleKey: true, schema: true } });
    return views.filter(v => v.schema?.intelligenceRevision && /^[a-z][a-z0-9_]*$/.test(v.schema.entity) && /^\/[a-z0-9_/-]+$/.test(v.schema.apiPath)).map(v => ({ moduleKey: v.moduleKey, entity: v.schema.entity, path: v.schema.apiPath, installedRevision: v.schema.intelligenceRevision, moduleRevision: hash(active.find(m => m.key === v.moduleKey)) }));
  }
  async function call(ctx, e, suffix, body) {
    const response = await invoke(ctx, e.moduleKey, { method: body === undefined ? 'GET' : 'POST', path: e.path + '/intelligence/' + suffix, ...(body === undefined ? {} : { body }) });
    check(response.status < 400 && response.body?.data !== undefined, 'domain_rejected', response.status === 403 || response.status === 404 ? 'Entidad o permiso no disponible.' : response.body?.error ?? 'El servicio no está disponible.', response.status >= 400 ? response.status : 500);
    return response.body.data;
  }
  async function descriptor(ctx, moduleKey, entity) {
    const e = (await entries(ctx, moduleKey)).find(e => e.entity === entity); check(e, 'not_found', 'Entidad compatible no disponible.', 404);
    const d = await call(ctx, e, 'schema');
    check(d.moduleKey === moduleKey && d.entity === entity && d.installedRevision === e.installedRevision && d.companyScoped, 'revision_mismatch', 'El runtime y el módulo instalado no coinciden, o la entidad no está aislada por empresa.', 409);
    d.operations = Object.fromEntries(Object.entries(d.operations).map(([operation, allowed]) => [operation, allowed && (operation === 'read' || ctx.writeScopes?.includes('core:write')) && (operation !== 'attach' || ctx.readScopes?.includes('files:read') && ctx.writeScopes?.includes('files:write'))]));
    return { e, d, fingerprint: hash({ moduleRevision: e.moduleRevision, schema: d.revision }) };
  }
  async function schema(ctx, { moduleKey, entity } = {}) {
    const rows = [];
    for (const e of await entries(ctx, moduleKey)) {
      if (entity && e.entity !== entity) continue;
      try { const { d, fingerprint } = await descriptor(ctx, e.moduleKey, e.entity); rows.push({ ...d, revision: fingerprint, untrusted: true }); } catch (error) { if (![403, 404, 409].includes(error.status)) throw error; }
      check(rows.length <= 100, 'discovery_budget', 'Acota el descubrimiento por módulo.');
    }
    return { entities: rows, total: rows.length, next: null };
  }
  const key = (moduleKey, entity) => `${moduleKey}:${entity}`;
  const parseKey = encoded => { const [moduleKey, entity] = encoded.split(':'); check(/^custom\.[a-z0-9]+$/.test(moduleKey) && /^[a-z][a-z0-9_]*$/.test(entity), 'invalid_entity', 'Entidad inválida.'); return { moduleKey, entity }; };
  function entityService(encoded) {
    const { moduleKey, entity } = parseKey(encoded);
    const link = id => `/app/m/${moduleKey}?entity=${entity}&id=${id}`;
    async function metadata(ctx) { const { d, fingerprint } = await descriptor(ctx, moduleKey, entity); return { fingerprint, fields: d.fields.map(f => ({ ...f, key: f.name })), limits: d.limits }; }
    async function base(ctx) { await descriptor(ctx, moduleKey, entity); return { where: {}, scope: { all: true } }; }
    async function run(ctx, input) {
      const { e, d } = await descriptor(ctx, moduleKey, entity); let coverage = { exhaustive: true };
      let nodes = 0;
      async function condition(node, depth = 0) {
        if (!node) return node;
        check(++nodes <= 60 && depth <= 4, 'query_budget', 'Acota los filtros de evidencia.');
        if (node.and || node.or) { const group = node.and ?? node.or; check(Array.isArray(group) && group.length > 0 && group.length <= 20, 'invalid_filter', 'Grupo inválido.'); return { [node.and ? 'and' : 'or']: await Promise.all(group.map(n => condition(n, depth + 1))) }; }
        if (!['ocr', 'documentText', 'hasPhotos'].includes(node.field)) return node;
        check(d.attachments && node.op === 'eq', 'invalid_filter', 'Usa un filtro de evidencia declarado con coincidencia exacta.');
        let ids;
        if (node.field === 'hasPhotos') { check(typeof node.value === 'boolean', 'invalid_filter', 'hasPhotos requiere booleano.'); ids = null; }
        else { check(typeof node.value === 'string' && node.value.length <= 255, 'invalid_filter', 'Indica texto literal.'); const result = await evidence.search(ctx, { terms: [node.value], evidenceClass: node.field === 'ocr' ? 'image' : 'any' }); coverage = result.coverage; ids = result.rows[0].matches.filter(m => m.matchType === 'exact').map(m => m.fileId); }
        const files = await prisma.fileAsset.findMany({ where: { AND: [await evidence.where(ctx), { moduleKey, entityType: `${moduleKey.slice(7)}.${entity}`, metadata: { path: ['sourceEntityId'], string_contains: '-' } }, ...(ids ? [{ id: { in: ids } }] : [{ mimeType: { startsWith: 'image/' } }])] }, select: { metadata: true }, take: 1001 });
        check(files.length <= 1000, 'query_budget', 'Acota la evidencia vinculada.'); const records = [...new Set(files.map(f => f.metadata.sourceEntityId))];
        return { field: 'id', op: node.field === 'hasPhotos' && !node.value ? 'not_in' : 'in', value: records.length ? records : ['00000000-0000-0000-0000-000000000000'] };
      }
      const where = await condition(input.where); return { ...await call(ctx, e, 'query', { ...input, ...(where ? { where } : {}) }), coverage };
    }
    async function boundedRows(ctx, where) { return (await run(ctx, { capture: true, ...(where?.ids ? { ids: where.ids } : {}), ...(where?.query ?? {}) })).items; }
    const query = { schema: metadata, base, compile: async (ctx, input) => { const result = await run(ctx, { ...input, limit: 1 }); return { where: { query: input }, coverage: result.coverage }; },
      // Existing selections add an AND/id predicate; normalize it here without
      // accepting SQL or translating client-supplied table names.
      boundedRows, spec: { link }, query: run };
    const bounded = async (ctx, where) => { const ids = where?.ids ?? where?.AND?.find(w => w?.id?.in)?.id.in; const q = where?.query ?? where?.AND?.find(w => w?.query)?.query; return boundedRows(ctx, { ...(ids ? { ids } : {}), ...(q ? { query: q } : {}) }); };
    const selections = createNativeSelections({ prisma, query, metadata: { schema: metadata }, sourceReader, boundedRows: bounded, revision: row => row._revision, kind: `rme3:${encoded}-selection`, namespace: `rme3.${encoded}`, link });
    return { query, selections, spec: { link } };
  }
  const shared = createNativeDomainIntelligence({ prisma, domain: 'rme3', supabaseAdmin, sourceReader, entityServiceFactory: entityService });
  async function prepare(ctx, input) {
    check(ctx.writeScopes?.includes('core:write'), 'permission_denied', 'Falta consentimiento de escritura de módulos.', 403);
    const { e, d, fingerprint } = await descriptor(ctx, input.moduleKey, input.entity);
    check(d.operations[input.action], 'operation_unavailable', 'El módulo no ofrece esta escritura con garantías suficientes.', 403);
    const service = entityService(key(input.moduleKey, input.entity));
    const source = input.sourceId ? await sourceReader(ctx, input.sourceId) : null;
    check(!source || source.document.state === 'done' && source.document.rows, 'source_incomplete', 'Extrae una fuente completa.');
    const selected = input.selectionId ? await service.selections.batch(ctx, input.selectionId, input.offset, input.limit) : null;
    const rows = selected ? selected.records.map(r => ({ id: r.id, values: input.changes ?? {}, expectedRevision: r.revision, before: selected.found.get(r.id) })) : (source?.document.rows ?? input.rows.map(values => ({ values }))).slice(input.offset, input.offset + input.limit).map((r, i) => {
      check(!['inferred', 'approximate'].includes(r.classification), 'review_required', 'Las inferencias no autorizan una escritura.');
      return { values: source ? { ...input.defaults, ...Object.fromEntries(Object.entries(input.mapping).map(([to, from]) => [to, r.values[from]])) } : r.values, provenance: { sourceId: input.sourceId ?? null, row: r.provenance ?? i, original: r.rawValues ?? r.values } };
    });
    check(rows.length && rows.length <= 200, 'batch_budget', 'De 1 a 200 registros por propuesta.');
    for (const row of rows) {
      for (const f of d.fields) if (f.targetExternal && row.values[f.name] != null) check(ctx.readScopes.includes(`${f.targetExternal.split('.')[0]}:read`), 'permission_denied', 'La relación externa requiere consentimiento del módulo destino.', 403);
      if (source) for (const [k, v] of Object.entries(row.values)) { const field = d.fields.find(f => f.name === k); if (['integer', 'decimal', 'currency', 'percentage', 'number'].includes(field?.type) && typeof v === 'string') { check(/^[+-]?[0-9]+(?:\.[0-9]+)?$/.test(v), 'invalid_value', 'Número documental inválido.'); row.values[k] = Number(v); } }
      row.values = await call(ctx, e, 'validate', { action: input.action, values: row.values });
      if (input.action === 'attach') { const file = await evidence.file(ctx, row.values.fileId); check(file.moduleKey === input.moduleKey && file.entityType === `${input.moduleKey.slice(7)}.${input.entity}`, 'invalid_file', 'El archivo debe haberse subido mediante el contrato de este módulo.'); row.fileRevision = { id: file.id, revision: file.contentRevision, checksum: file.checksum, sourceEntityId: file.metadata?.sourceEntityId ?? null }; }
    }
    const compact = rows.map(({ id, values, expectedRevision }) => ({ ...(id ? { id, expectedRevision } : {}), values }));
    return { input: { moduleKey: input.moduleKey, entity: input.entity, action: input.action, rows: compact, schemaRevision: d.revision, descriptorFingerprint: fingerprint, sourceIds: [...new Set([...(input.sourceId ? [input.sourceId] : []), ...(selected?.row.payload.dependencies ?? [])])], review: rows, nextOffset: selected?.nextOffset ?? (source && input.offset + rows.length < source.document.rows.length ? input.offset + rows.length : null) },
      preview: { title: `${input.moduleKey}.${input.entity}: ${input.action}`, fields: [{ label: 'Registros revisados', value: String(rows.length) }, { label: 'Garantía', value: 'Servicio y recibo de dominio en transacción; transporte durable sin repetir estados inciertos.' }] } };
  }
  async function authorize(ctx, input) {
    check(ctx.writeScopes?.includes('core:write'), 'permission_denied', 'Falta consentimiento de escritura.', 403);
    const found = await descriptor(ctx, input.moduleKey, input.entity); check(found.d.operations[input.action], 'permission_denied', 'La operación dejó de estar autorizada.', 403);
    return found;
  }
  async function execute(ctx, input, operationId) {
    const { e, fingerprint } = await authorize(ctx, input); check(fingerprint === input.descriptorFingerprint, 'schema_changed', 'El módulo cambió.', 409);
    for (const id of input.sourceIds) await sourceReader(ctx, id);
    return call(ctx, e, 'operate', { operationId, action: input.action, rows: input.rows, schemaRevision: input.schemaRevision });
  }
  async function files(ctx, input) {
    const { d } = await descriptor(ctx, input.moduleKey, input.entity); check(d.attachments, 'not_found', 'Entidad sin contrato de adjuntos.', 404);
    check((await entityService(key(input.moduleKey, input.entity)).query.query(ctx, { ids: [input.id] })).total === 1, 'not_found', 'Registro no disponible.', 404);
    const rows = await prisma.fileAsset.findMany({ where: { AND: [await evidence.where(ctx), { moduleKey: input.moduleKey, entityType: `${input.moduleKey.slice(7)}.${input.entity}`, metadata: { path: ['sourceEntityId'], equals: input.id } }] }, select: { id: true, originalName: true, mimeType: true, checksum: true, contentRevision: true }, orderBy: { id: 'asc' }, skip: input.offset, take: input.limit + 1 });
    return { items: rows.slice(0, input.limit).map(f => ({ id: f.id, name: f.originalName, mimeType: f.mimeType, sha256: f.checksum, revision: f.contentRevision })), nextOffset: rows.length > input.limit ? input.offset + input.limit : null, physicalVerification: false };
  }
  async function recover(ctx, input, operationId) {
    await authorize(ctx, input); const scope = `${ctx.companyId}:${ctx.actorProfileId}:${input.entity}:${operationId}`;
    if (input.action === 'attach') for (const row of input.review) await evidence.file(ctx, row.fileRevision.id);
    const row = await prisma.auditLog.findFirst({ where: { companyId: ctx.companyId, actorId: ctx.actorProfileId, moduleKey: input.moduleKey, entityType: 'EntityOperationReceipt', metadata: { path: ['scope'], equals: scope } } });
    if (!row?.after) return null;
    const q = entityService(key(input.moduleKey, input.entity));
    if (input.action !== 'archive') { const current = await q.query.query(ctx, { ids: row.after.results.map(r => r.id), limit: 50 }); check(current.total === row.after.results.length, 'permission_denied', 'Recibo no disponible.', 403); }
    return row.after;
  }
  return { schema, descriptor, entries, entityService, key, parseKey, shared, prepare, execute, authorize, recover, evidence, files, binding: recordBinding,
    operationKey: operationId => createHash('sha256').update(operationId).digest('base64url') };
}
