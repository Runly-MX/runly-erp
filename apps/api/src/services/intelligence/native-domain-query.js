import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { inventoryExpression } from './inventory-contract.js';
import { inventoryTimeRange } from './inventory-query.js';
import { nativeSpec, NATIVE_DOMAINS, ECONOMIC_FIELDS } from './native-domain-specs.js';
import { createPurchaseEconomicMode } from '../purchase-economic-mode.js';
import { contentFingerprint as hash, requireIntelligence as check } from './canonical.js';

export const nativeQueryInput = z.strictObject({ entity: z.string().max(40), where: inventoryExpression.optional(), ids: z.array(z.uuid()).max(1000).optional(),
  fields: z.array(z.string().max(60)).min(1).max(20).optional(), time: z.strictObject({ field: z.string().max(60), relative: z.enum(['this_week', 'last_month', 'months']), months: z.array(z.number().int().min(1).max(12)).max(12).optional(), year: z.number().int().min(1900).max(2200).optional(), timeZone: z.string().max(100).optional() }).optional(),
  sort: z.strictObject({ field: z.string().max(60), direction: z.enum(['asc', 'desc']) }).optional(), offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(25) });
export function createNativeDomainQuery({ prisma, domain, entity, relatedWhere }) {
  const spec = nativeSpec(domain, entity), model = prisma[spec.accessor], economics = createPurchaseEconomicMode({ prisma });
  async function base(ctx) {
    check(ctx.can(spec.permission) && ctx.readScopes?.includes(`${domain}:read`), 'permission_denied', 'Se requiere consentimiento y lectura de esta entidad.', 403);
    await ctx.assertModule?.(`runly.${domain}`);
    return { scope: { all: true }, where: { companyId: ctx.companyId, ...(spec.modelInfo.fields.some(f => f.name === 'enabled') ? { enabled: true } : {}), ...spec.fixed } };
  }
  async function schema(ctx) {
    await base(ctx);
    const economicMode = domain === 'purchases' ? await economics.companyMode(ctx.companyId) : null;
    const fields = spec.modelInfo.fields.filter(f => f.kind === 'scalar' && spec.fields.includes(f.name) && (economicMode !== 'DOCUMENTARY' || !ECONOMIC_FIELDS.has(f.name))).map(f => ({ key: f.name, type: f.type, nullable: !f.isRequired, list: f.isList, column: f.dbName ?? f.name, dateOnly: ['issueDate', 'neededBy', 'receivedAt', 'expectedDate', 'dueDate', 'validUntil', 'reportDate', 'nextServiceDate', 'repairStartDate', 'repairCompletionDate', 'startDate', 'expiryDate', 'licenseExpiryDate'].includes(f.name) }));
    return { moduleKey: `runly.${domain}`, entity, fields, customFields: [], unavailable: domain === 'fleet' ? ['vin', 'location', 'custom-properties', 'vehicle-odometer-column'] : ['custom-properties'], economicMode, fingerprint: hash({ entity, fields, economicMode, read: true }), limits: { maxPage: 50, maxSelection: 10000, maxBatch: 200, maxSelectionBytes: 33554432 } };
  }
  async function compile(ctx, raw) {
    const input = nativeQueryInput.parse({ ...raw, entity }), s = await schema(ctx), fields = new Map(s.fields.map(f => [f.key, f]));
    let nodes = 0; const dependencies = [], coverage = { exhaustive: true, reasons: [] };
    async function expression(node, depth = 0) {
      check(++nodes <= 60 && depth <= 4, 'query_budget', 'Acota los filtros combinados.');
      if (node.and || node.or) return { [node.and ? 'AND' : 'OR']: await Promise.all((node.and ?? node.or).map(n => expression(n, depth + 1))) };
      const f = fields.get(node.field);
      if (!f && relatedWhere) { const related = await relatedWhere(ctx, spec, node); if (related) { if (related.coverage) { coverage.exhaustive &&= related.coverage.exhaustive; coverage.reasons.push(...related.coverage.reasons); } return related.where ?? related; } }
      check(f && !f.list, 'invalid_field', 'Campo no disponible o restringido.');
      const convert = value => {
        if (value === null) { check(f.nullable, 'invalid_value', 'El campo no admite null.'); return null; }
        if (f.type === 'DateTime') { check(typeof value === 'string' && Number.isFinite(Date.parse(value)), 'invalid_value', 'Fecha no válida.'); return new Date(value); }
        if (['Int', 'Decimal', 'Float'].includes(f.type)) { check(typeof value === 'number' && Number.isFinite(value), 'invalid_value', 'Número no válido.'); return value; }
        if (f.type === 'Boolean') { check(typeof value === 'boolean', 'invalid_value', 'Boolean requerido.'); return value; }
        check(typeof value === 'string', 'invalid_value', 'Este identificador conserva texto.'); return value;
      };
      const { op, value } = node; let condition;
      if (op === 'exists') { check(typeof value === 'boolean', 'invalid_value', 'exists requiere boolean.'); if (!f.nullable) return value ? {} : { id: { in: [] } }; condition = value ? { not: null } : null; }
      else if (['in', 'not_in', 'between'].includes(op)) { check(Array.isArray(value) && value.length && (op !== 'between' || value.length === 2), 'invalid_value', 'Indica valores válidos.'); const v = value.map(convert); condition = op === 'between' ? { gte: v[0], lte: v[1] } : { [op === 'in' ? 'in' : 'notIn']: v }; }
      else { check(value !== undefined && !Array.isArray(value), 'invalid_value', 'Indica un escalar.'); if (op === 'contains') check(f.type === 'String', 'invalid_filter', 'contains requiere texto.'); condition = { [{ eq: 'equals', ne: 'not', contains: 'contains', gt: 'gt', gte: 'gte', lt: 'lt', lte: 'lte' }[op]]: convert(value), ...(op === 'contains' ? { mode: 'insensitive' } : {}) }; }
      return { [f.key]: condition };
    }
    const where = { AND: [(await base(ctx)).where] };
    if (input.where) where.AND.push(await expression(input.where));
    if (input.ids) where.AND.push({ id: { in: input.ids } });
    let interpretedTime;
    if (input.time) { const f = fields.get(input.time.field); check(f?.type === 'DateTime', 'invalid_field', 'Fecha no disponible.'); interpretedTime = inventoryTimeRange({ ...input.time, field: f.dateOnly ? 'purchaseDate' : 'createdAt' }); interpretedTime.field = f.key; where.AND.push({ OR: interpretedTime.ranges.map(r => ({ [f.key]: { gte: r.gte, lt: r.lt } })) }); }
    const projected = input.fields ?? s.fields.filter(f => ['id', 'name', 'number', 'plate', 'title', 'status', 'policyNumber'].includes(f.key)).map(f => f.key);
    check(projected.every(f => fields.has(f)), 'invalid_field', 'Proyección no disponible.');
    if (input.sort) check(fields.has(input.sort.field), 'invalid_field', 'Ordenamiento no disponible.');
    return { input: { ...input, fields: projected }, schema: s, where, dependencies, coverage, interpretedTime };
  }
  async function query(ctx, raw) {
    const c = await compile(ctx, raw), q = c.input;
    const [items, total] = await Promise.all([model.findMany({ where: c.where, select: Object.fromEntries(['id', ...q.fields].map(f => [f, true])), skip: q.offset, take: q.limit, orderBy: q.sort ? [{ [q.sort.field]: q.sort.direction }, { id: 'asc' }] : { id: 'asc' } }), model.count({ where: c.where })]);
    return { total, items: items.map(r => ({ ...r, link: spec.link(r.id) })), nextOffset: q.offset + items.length < total ? q.offset + items.length : null, coverage: c.coverage, interpretedTime: c.interpretedTime };
  }
  async function boundedRows(ctx, where) {
    const ids = (await model.findMany({ where, select: { id: true }, take: 10001, orderBy: { id: 'asc' } })).map(r => r.id);
    check(ids.length <= 10000, 'selection_budget', 'Divide el conjunto de más de 10,000 registros.'); if (!ids.length) return [];
    const [size] = await prisma.$queryRaw`SELECT coalesce(sum(octet_length(row_to_json(t)::text)),0)::text AS bytes FROM ${Prisma.raw(spec.table)} t WHERE company_id=${ctx.companyId}::uuid AND id=ANY(${ids}::uuid[])`;
    check(Number(size.bytes) <= 33554432, 'selection_data_budget', 'Divide el conjunto que supera 32 MiB.');
    const rows = await model.findMany({ where: { AND: [(await base(ctx)).where, { id: { in: ids } }] }, orderBy: { id: 'asc' } });
    // Revisions include child lines and linked metadata, including edits that do
    // not update a document's timestamp. No child content is exposed generically.
    if (domain === 'purchases' && ['orders', 'invoices', 'requests'].includes(entity)) {
      const ownerType = { orders: 'PURCHASE_ORDER', invoices: 'PURCHASE_INVOICE', requests: 'PURCHASE_REQUEST' }[entity];
      const [childSize] = await prisma.$queryRaw`SELECT coalesce(sum(octet_length(row_to_json(t)::text)),0)::text AS bytes FROM purchase_line t WHERE company_id=${ctx.companyId}::uuid AND owner_type=${ownerType} AND owner_id=ANY(${ids}::uuid[])`;
      check(Number(size.bytes) + Number(childSize.bytes) <= 33554432, 'selection_data_budget', 'Divide el conjunto y sus partidas que superan 32 MiB.');
      const lines = await prisma.purchaseLine.findMany({ where: { companyId: ctx.companyId, ownerType, ownerId: { in: ids } }, orderBy: { id: 'asc' } });
      const byOwner = new Map(); for (const line of lines) { if (!byOwner.has(line.ownerId)) byOwner.set(line.ownerId, []); byOwner.get(line.ownerId).push(line); }
      for (const row of rows) row._lines = byOwner.get(row.id) ?? [];
    }
    return rows;
  }
  async function aggregate(ctx, { query: raw, groupBy, offset = 0, limit = 50 }) {
    const c = await compile(ctx, raw); check(groupBy.length > 0 && groupBy.length <= 4 && groupBy.every(k => c.schema.fields.some(f => f.key === k && !f.list && f.type !== 'DateTime') && !['notes', 'description', 'justification'].includes(k)), 'invalid_field', 'Agrupación no disponible.');
    const groups = await model.groupBy({ by: groupBy, where: c.where, _count: { _all: true }, orderBy: groupBy.map(f => ({ [f]: 'asc' })), skip: offset, take: limit + 1 });
    return { total: await model.count({ where: c.where }), groups: groups.slice(0, limit), nextOffset: groups.length > limit ? offset + limit : null, coverage: c.coverage };
  }
  return { spec, schema, base, compile, query, boundedRows, aggregate };
}
export function domainEntities(domain) { return Object.keys(NATIVE_DOMAINS[domain] ?? {}); }
