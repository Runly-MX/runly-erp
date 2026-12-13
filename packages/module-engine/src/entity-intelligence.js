import { createHash } from 'node:crypto';

const canonical = v => v instanceof Date ? v.toJSON() : Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
export const entityRevision = row => createHash('sha256').update(JSON.stringify(canonical(row))).digest('hex');
const fail = (message, status = 422, code = 'INVALID_INTELLIGENCE_QUERY') => { throw Object.assign(new Error(message), { status, code }); };
const identifier = value => { if (!/^[a-z][a-z0-9_]*$/.test(value)) fail('Identificador de contrato inválido.', 500); return `"${value}"`; };
const own = (o, keys) => { if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).some(k => !keys.includes(k))) fail('Propiedades no admitidas.'); };

// Compiler-owned definition only. No table/column, permission, SQL or execution
// policy is accepted from a client. The generated router retains all guards.
export function createEntityIntelligence({ prisma, definition, createSchema, updateSchema }) {
  const table = identifier(definition.table), declared = new Map(definition.fields.map(f => [f.name, f]));
  const systems = [{ name: 'id', type: 'relation' }, { name: 'created_at', type: 'datetime' }, { name: 'updated_at', type: 'datetime' }];
  async function describe({ can, hidden = [] }) {
    const columns = await prisma.$queryRawUnsafe('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2', 'public', definition.table);
    const installed = new Set(columns.map(c => c.column_name));
    if ([...systems, ...definition.fields].some(f => !installed.has(f.name))) fail('El esquema instalado no coincide con el contrato de la entidad. Publica o migra la revisión antes de usarla.', 503, 'ENTITY_SCHEMA_DRIFT');
    const fields = [...systems, ...definition.fields].filter(f => !hidden.includes(f.name));
    return { version: 1, moduleKey: definition.moduleKey, entity: definition.entity, fields, revision: entityRevision({ definition, hidden }),
      operations: { read: can(definition.permissions.read), create: definition.safeWrites && can(definition.permissions.create), update: definition.safeWrites && can(definition.permissions.update), archive: definition.safeWrites && definition.softDelete && can(definition.permissions.delete), attach: definition.attachments && can(definition.permissions.update) && can('files.assets.read') && can('files.assets.create') },
      permissions: definition.permissions, attachments: definition.attachments, companyScoped: definition.companyScoped,
      guarantee: definition.safeWrites ? 'transactional-database-domain-receipt' : 'declared-actions-only', limits: { maxPage: 50, maxSelection: 10000, maxBytes: 33554432, maxBatch: 200 },
      restrictions: definition.safeWrites ? [] : ['CRUD no certificado para campos de archivo, automatizaciones o entidades globales; usar acciones declaradas seguras.'] };
  }
  async function query({ companyId, can, hidden = [], input = {} }) {
    own(input, ['where', 'ids', 'fields', 'sort', 'offset', 'limit', 'groupBy', 'measures', 'capture']);
    if (!definition.companyScoped || !can(definition.permissions.read)) fail('Lectura no autorizada.', 403);
    const schema = await describe({ can, hidden }), fields = new Map(schema.fields.map(f => [f.name, f])), values = [companyId];
    const param = value => { values.push(value); return `$${values.length}`; };
    const scalar = (field, value) => {
      if (value === null) return null;
      if (['integer', 'decimal', 'number', 'currency', 'percentage', 'rating'].includes(field.type)) { if (typeof value !== 'number' || !Number.isFinite(value) || field.type === 'integer' && !Number.isInteger(value)) fail('Número inválido.'); }
      else if (['boolean', 'checkbox'].includes(field.type)) { if (typeof value !== 'boolean') fail('Booleano requerido.'); }
      else { if (typeof value !== 'string' || value.length > 5000) fail('Texto requerido.'); if (['date', 'datetime'].includes(field.type) && !Number.isFinite(Date.parse(value))) fail('Fecha inválida.'); if (field.type === 'select' && field.options?.length && !field.options.some(o => (typeof o === 'string' ? o : o.value) === value)) fail('Valor fuera de catálogo.'); }
      return value;
    };
    let nodes = 0;
    function expression(node, depth = 0) {
      own(node, ['and', 'or', 'field', 'op', 'value']); if (++nodes > 60 || depth > 4) fail('Acota los filtros.');
      if (node.and || node.or) { const group = node.and ?? node.or; if (!Array.isArray(group) || !group.length || group.length > 20 || Object.keys(node).length !== 1) fail('Grupo inválido.'); return '(' + group.map(n => expression(n, depth + 1)).join(node.and ? ' AND ' : ' OR ') + ')'; }
      const field = fields.get(node.field); if (!field || ['json', 'multiselect', 'file'].includes(field.type)) fail('Campo no consultable o restringido.'); const col = identifier(node.field);
      if (node.op === 'exists') { if (typeof node.value !== 'boolean') fail('exists requiere booleano.'); return `${col} IS ${node.value ? 'NOT ' : ''}NULL`; }
      if (node.value === null && ['eq', 'ne'].includes(node.op)) return `${col} IS ${node.op === 'ne' ? 'NOT ' : ''}NULL`;
      if (['in', 'not_in', 'between'].includes(node.op)) { if (!Array.isArray(node.value) || !node.value.length || node.value.length > 1000 || node.op === 'between' && node.value.length !== 2) fail('Lista inválida.'); const p = node.value.map(v => param(scalar(field, v))); return node.op === 'between' ? `${col} BETWEEN ${p[0]} AND ${p[1]}` : `${col} ${node.op === 'not_in' ? 'NOT ' : ''}IN (${p.join(',')})`; }
      const ops = { eq: '=', ne: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
      if (['contains', 'text'].includes(node.op)) { if (!['text', 'textarea', 'email', 'phone', 'url', 'select'].includes(field.type) || typeof node.value !== 'string') fail('Búsqueda textual no disponible.'); return node.op === 'text' ? `to_tsvector('simple',coalesce(${col}::text,'')) @@ plainto_tsquery('simple',${param(node.value)})` : `${col} ILIKE ${param('%' + node.value.replace(/[\\%_]/g, '\\$&') + '%')}`; }
      if (!ops[node.op]) fail('Operador desconocido.'); return `${col} ${ops[node.op]} ${param(scalar(field, node.value))}`;
    }
    const predicates = ['company_id=$1::uuid', ...(definition.softDelete ? ['enabled=true'] : [])];
    if (input.where) predicates.push(expression(input.where));
    if (input.ids) { if (!Array.isArray(input.ids) || input.ids.length > 10000 || input.ids.some(id => !/^[a-f0-9-]{36}$/i.test(id))) fail('IDs inválidos.'); predicates.push(`id IN (${input.ids.map(id => `${param(id)}::uuid`).join(',') || 'NULL'})`); }
    const where = predicates.join(' AND '), offset = input.offset ?? 0, limit = input.capture ? 10000 : input.limit ?? 25;
    if (!Number.isInteger(offset) || offset < 0 || offset > 1000000 || !Number.isInteger(limit) || limit < 1 || limit > (input.capture ? 10000 : 50)) fail('Página fuera del presupuesto.');
    if (input.capture) { const [size] = await prisma.$queryRawUnsafe(`SELECT count(*)::text AS count,coalesce(sum(octet_length(row_to_json(t)::text)),0)::text AS bytes FROM ${table} t WHERE ${where}`, ...values); if (Number(size.count) > 10000 || Number(size.bytes) > 33554432) fail('La selección supera su presupuesto.', 413); }
    if (input.groupBy) {
      if (!Array.isArray(input.groupBy) || !input.groupBy.length || input.groupBy.length > 4 || input.groupBy.some(k => !fields.has(k) || ['json', 'multiselect', 'textarea', 'file'].includes(fields.get(k).type))) fail('Agrupación no disponible.');
      const groups = input.groupBy.map(identifier), measures = [];
      for (const m of input.measures ?? []) { own(m, ['field', 'op']); if (!['sum', 'avg', 'min', 'max'].includes(m.op) || !['integer', 'decimal', 'number', 'currency', 'percentage'].includes(fields.get(m.field)?.type) || measures.length >= 4) fail('Agregación no disponible.'); measures.push(`${m.op}(${identifier(m.field)})::text AS ${identifier(`${m.op}_${m.field}`)}`); }
      const rows = await prisma.$queryRawUnsafe(`SELECT ${[...groups, 'count(*)::text AS count', ...measures].join(',')} FROM ${table} WHERE ${where} GROUP BY ${groups.join(',')} ORDER BY ${groups.join(',')} LIMIT ${limit + 1} OFFSET ${offset}`, ...values);
      return { groups: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null, schemaRevision: schema.revision };
    }
    const projection = input.fields ?? schema.fields.map(f => f.name); if (!Array.isArray(projection) || projection.length > 100 || projection.some(k => !fields.has(k))) fail('Proyección no disponible.');
    const sort = input.sort ?? { field: 'id', direction: 'asc' }; own(sort, ['field', 'direction']); if (!fields.has(sort.field) || !['asc', 'desc'].includes(sort.direction)) fail('Ordenamiento no disponible.');
    // Read the full row only inside the server to compute an opaque revision.
    // Hidden fields never leave this function, including captures and aggregates.
    const [rows, counts] = await Promise.all([prisma.$queryRawUnsafe(`SELECT * FROM ${table} WHERE ${where} ORDER BY ${identifier(sort.field)} ${sort.direction},id ASC LIMIT ${limit} OFFSET ${offset}`, ...values), prisma.$queryRawUnsafe(`SELECT count(*)::text AS count FROM ${table} WHERE ${where}`, ...values)]);
    return { items: rows.map(row => ({ ...Object.fromEntries(['id', ...projection].map(k => [k, row[k]])), _revision: entityRevision(row) })), total: Number(counts[0].count), nextOffset: offset + rows.length < Number(counts[0].count) ? offset + rows.length : null, schemaRevision: schema.revision };
  }
  async function validate({ can, action, values, hidden = [] }) {
    if (action === 'attach') { if (!definition.attachments || !can(definition.permissions.update) || !can('files.assets.read') || !can('files.assets.create')) fail('Adjunto no autorizado.', 403); own(values, ['fileId']); if (!/^[a-f0-9-]{36}$/i.test(values.fileId ?? '')) fail('Archivo inválido.'); return values; }
    if (!definition.safeWrites || !['create', 'update', 'archive'].includes(action) || !can(definition.permissions[action === 'archive' ? 'delete' : action])) fail('Escritura no disponible.', 403);
    if (action === 'archive') { if (!definition.softDelete || Object.keys(values ?? {}).length) fail('Archivado no disponible.'); return {}; }
    own(values, [...declared.values()].filter(f => !f.readonly && !hidden.includes(f.name)).map(f => f.name));
    for (const f of definition.fields) if (f.targetEntity && values[f.name] != null && !can(`${definition.moduleKey.slice(7)}.${f.targetEntity}.read`)) fail('Falta lectura de una entidad relacionada.', 403);
    return (action === 'create' ? createSchema : updateSchema).parse(values);
  }
  async function operate({ companyId, actorId, can, hidden = [], operationId, action, rows, schemaRevision, invoke }) {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(operationId ?? '') || !Array.isArray(rows) || !rows.length || rows.length > 200) fail('Operación fuera del presupuesto.');
    const schema = await describe({ can, hidden }); if (schema.revision !== schemaRevision) fail('El esquema cambió. Revisa otra propuesta.', 409, 'SCHEMA_CHANGED');
    for (const row of rows) await validate({ can, action, values: row.values ?? {}, hidden });
    const scope = `${companyId}:${actorId}:${definition.entity}:${operationId}`, signature = entityRevision({ action, rows, schemaRevision });
    return prisma.$transaction(async raw => {
      const tx = new Proxy(raw, { get: (o, k) => k === '$transaction' ? fn => fn(tx) : o[k] });
      await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text', `entity-operation:${scope}`);
      const previous = await tx.auditLog.findFirst({ where: { companyId, actorId, moduleKey: definition.moduleKey, entityType: 'EntityOperationReceipt', metadata: { path: ['scope'], equals: scope } } });
      if (previous) { if (previous.metadata.signature !== signature) fail('La clave pertenece a otro contenido.', 409); return previous.after; }
      const results = [];
      for (const row of rows) {
        own(row, ['id', 'values', 'expectedRevision']); const values = await validate({ can, action, values: row.values ?? {}, hidden });
        if (action !== 'create') { if (!/^[a-f0-9-]{36}$/i.test(row.id ?? '')) fail('ID inválido.'); const found = await tx.$queryRawUnsafe(`SELECT * FROM ${table} WHERE company_id=$1::uuid AND id=$2::uuid${definition.softDelete ? ' AND enabled=true' : ''} FOR UPDATE`, companyId, row.id); if (!found[0] || entityRevision(found[0]) !== row.expectedRevision) fail('El registro cambió o no está disponible.', 409, 'RECORD_CHANGED'); }
        const response = await invoke(tx, action, row.id, values);
        if (response.status >= 400 || !response.body?.data?.id) fail(response.body?.error ?? 'El servicio rechazó la operación.', response.status >= 400 ? response.status : 500, 'DOMAIN_REJECTED');
        results.push({ id: response.body.data.id, status: 'applied' });
      }
      const result = { operationId, action, applied: results.length, results };
      await tx.auditLog.create({ data: { companyId, actorId, moduleKey: definition.moduleKey, entityType: 'EntityOperationReceipt', action: 'entity.operation.completed', metadata: { scope, signature }, after: result } });
      return result;
    }, { timeout: 30000, isolationLevel: 'Serializable' });
  }
  return { describe, query, validate, operate };
}
