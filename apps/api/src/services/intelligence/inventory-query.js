import { Prisma } from '@prisma/client';
import { getConfiguredTimeZone } from '@runly/core';
import { inventoryDayStart, buildInventoryWhere } from '../inventory-query.js';
import { createInventoryScope } from '../inventory-scope.js';
import { inventoryQueryInput } from './inventory-contract.js';
import { requireIntelligence as check } from './canonical.js';

const dateOnly = new Set(['purchaseDate', 'receivedAt', 'registeredAt', 'warrantyExpiry']);
export function inventoryTimeRange(input, now = new Date()) {
  const timeZone = input.timeZone ?? getConfiguredTimeZone();
  let local;
  try { local = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now); } catch { check(false, 'invalid_timezone', 'Zona horaria no válida.'); }
  const [y, m, d] = local.split('-').map(Number);
  // eslint-disable-next-line no-restricted-syntax -- UTC-constructed calendar arithmetic only; timezone is applied to each interpreted interval below.
  const iso = value => new Date(value).toISOString().slice(0, 10);
  let ranges;
  if (input.relative === 'this_week') { const today = Date.UTC(y, m - 1, d), weekday = (new Date(today).getUTCDay() + 6) % 7; ranges = [[iso(today - weekday * 86400000), iso(today + (7 - weekday) * 86400000)]]; }
  else if (input.relative === 'last_month') ranges = [[iso(Date.UTC(y, m - 2, 1)), iso(Date.UTC(y, m - 1, 1))]];
  else { check(input.months?.length, 'invalid_period', 'Indica meses explícitos.'); ranges = [...new Set(input.months)].sort((a, b) => a - b).map(month => [iso(Date.UTC(input.year ?? y, month - 1, 1)), iso(Date.UTC(input.year ?? y, month, 1))]); }
  const convert = day => dateOnly.has(input.field) ? new Date(`${day}T00:00:00Z`) : inventoryDayStart(day, 0, timeZone);
  return { field: input.field, timeZone, ranges: ranges.map(([from, until]) => ({ from, until, gte: convert(from), lt: convert(until) })), endExclusive: true };
}

export function createInventoryQuery({ prisma, metadata, sourceReader, filesWhere, procurementWhere, ocrWhere }) {
  const scopes = createInventoryScope({ prisma });
  async function base(ctx, write = false) {
    check(ctx.can(write ? 'inventory.item.update' : 'inventory.item.read'), 'permission_denied', 'Permiso de Inventarios requerido.', 403);
    const scope = await scopes.resolve({ companyId: ctx.companyId, userId: ctx.actorProfileId, userContext: ctx });
    return { scope, where: buildInventoryWhere(ctx.companyId, {}, scope) };
  }
  async function compile(ctx, rawInput) {
    const input = inventoryQueryInput.parse(rawInput), schema = await metadata.schema(ctx), { scope, where: baseline } = await base(ctx), coverage = { exhaustive: true, reasons: [] }, standard = new Map(schema.standard.map(f => [f.key, f]));
    let leaves = 0;
    async function leaf(node, depth = 0) {
      check(depth <= 4 && ++leaves <= 60, 'query_budget', 'Acota los filtros combinados.');
      if (node.and || node.or) return { [node.and ? 'AND' : 'OR']: await Promise.all((node.and ?? node.or).map(n => leaf(n, depth + 1))) };
      const { field, op } = node; let value = node.value;
      if (field === 'hasPhotos') { check(op === 'eq' && typeof value === 'boolean', 'invalid_filter', 'Usa hasPhotos eq boolean.'); return { files: { [value ? 'some' : 'none']: { fileAsset: { AND: [await filesWhere(ctx), { mimeType: { startsWith: 'image/' } }, { mimeType: { not: 'image/svg+xml' } }] } } } }; }
      if (field === 'ocr') { check(op === 'eq' && typeof value === 'string', 'invalid_filter', 'Usa ocr eq texto literal.'); const found = await ocrWhere(ctx, value); coverage.exhaustive &&= found.coverage.exhaustive; coverage.reasons.push(...found.coverage.reasons); return found.where; }
      if (field === 'purchaseOrderId' || field === 'purchaseInvoiceId') { check(op === 'eq', 'invalid_filter', 'La relación requiere un ID exacto.'); return procurementWhere(ctx, field, value); }
      if (field === 'comment') { check(op === 'contains' && typeof value === 'string', 'invalid_filter', 'Usa comment contains texto.'); const rows = await prisma.entityComment.findMany({ where: { companyId: ctx.companyId, entityType: 'InvItem', body: { contains: value, mode: 'insensitive' } }, select: { entityId: true }, distinct: ['entityId'], take: 10001 }); check(rows.length <= 10000, 'query_budget', 'Acota la búsqueda de comentarios.'); return { id: { in: rows.map(r => r.entityId) } }; }
      const custom = field.startsWith('custom:') ? schema.custom.find(f => f.key === field) : null;
      check(custom?.supported || standard.has(field) || ['brand', 'category', 'location', 'area'].includes(field), 'invalid_field', 'Campo no disponible o restringido.');
      const definition = custom ?? standard.get(field), relation = !definition;
      const convert = v => {
        if (v === null) return null;
        if (definition?.type === 'DateTime' || custom?.type === 'date') { check(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(v) && Number.isFinite(Date.parse(v)), 'invalid_value', 'Fecha no válida.'); return custom ? v : new Date(v); }
        if (definition?.type === 'String' || relation || custom) { check(typeof v === 'string' || custom && ['number', 'boolean'].includes(typeof v), 'invalid_value', 'Este campo conserva valores de texto.'); return String(v); }
        return v;
      };
      if (custom?.type === 'number' && ['between', 'gt', 'gte', 'lt', 'lte'].includes(op)) {
        const vals = Array.isArray(value) ? value : [value]; check(vals.length === (op === 'between' ? 2 : 1) && vals.every(v => typeof v === 'number' && Number.isFinite(v)), 'invalid_value', 'Indica números finitos.');
        const number = Prisma.sql`CASE WHEN v.value ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN v.value::numeric END`;
        const condition = op === 'between' ? Prisma.sql`${number} BETWEEN ${vals[0]} AND ${vals[1]}` : Prisma.sql`${number} ${Prisma.raw({ gt: '>', gte: '>=', lt: '<', lte: '<=' }[op])} ${vals[0]}`;
        const rows = await prisma.$queryRaw`SELECT v.item_id AS id FROM inv_custom_field_value v JOIN inv_item i ON i.id=v.item_id WHERE i.company_id=${ctx.companyId}::uuid AND v.field_id=${custom.id}::uuid AND ${condition} LIMIT 10001`;
        check(rows.length <= 10000, 'query_budget', 'Acota el filtro numérico.'); return { id: { in: rows.map(r => r.id) } };
      }
      let condition;
      if (op === 'exists') { check(typeof value === 'boolean', 'invalid_value', 'exists requiere boolean.'); condition = value ? { not: null } : null; }
      else if (op === 'in' || op === 'not_in') { check(Array.isArray(value) && value.length, 'invalid_value', 'Indica valores.'); condition = { [op === 'in' ? 'in' : 'notIn']: value.map(convert) }; }
      else if (op === 'between') { check(Array.isArray(value) && value.length === 2, 'invalid_value', 'Indica dos extremos.'); check(!custom || custom.type === 'date', 'unsupported_filter', 'El rango solo está disponible en números o fechas nativas.'); condition = { gte: convert(value[0]), lte: convert(value[1]) }; }
      else { check(!Array.isArray(value) && value !== undefined, 'invalid_value', 'Indica un valor escalar.'); if (op === 'contains') check((!definition || definition.type === 'String' || custom) && typeof value === 'string', 'invalid_filter', 'contains requiere texto.'); condition = { [{ eq: 'equals', ne: 'not', contains: 'contains', gt: 'gt', gte: 'gte', lt: 'lt', lte: 'lte' }[op]]: convert(value), ...(op === 'contains' ? { mode: 'insensitive' } : {}) }; }
      if (custom) return op === 'exists' && value === false ? { customValues: { none: { fieldId: custom.id, value: { not: null } } } } : { customValues: { some: { fieldId: custom.id, value: condition } } };
      return relation ? { [field]: { name: condition } } : { [field]: condition };
    }
    const constraints = [baseline];
    if (input.where) constraints.push(await leaf(input.where));
    let interpretedTime;
    if (input.time) { interpretedTime = inventoryTimeRange(input.time); constraints.push({ OR: interpretedTime.ranges.map(r => ({ [input.time.field]: { gte: r.gte, lt: r.lt } })) }); }
    if (input.createdByMe) constraints.push({ createdById: ctx.actorProfileId });
    let dependencies = [];
    if (input.serialsSourceId) { const source = await sourceReader(ctx, input.serialsSourceId); dependencies = [input.serialsSourceId]; const serials = source.document.rows?.map(r => r.values[input.serialField]); check(serials?.length && serials.length <= 10000 && serials.every(v => typeof v === 'string'), 'invalid_source', 'Extrae una columna de series como texto antes de consultar.'); constraints.push({ serialNumber: { in: [...new Set(serials)] } }); check(['done', 'empty'].includes(source.document.state), 'source_incomplete', 'La fuente está incompleta.'); }
    for (const f of input.fields) check(standard.has(f) || schema.custom.some(c => c.key === f && c.supported), 'invalid_field', 'Proyección no disponible o restringida.');
    if (input.sort) check(standard.has(input.sort.field), 'invalid_sort', 'Ordenamiento no disponible.');
    return { input, schema, scope, where: { AND: constraints }, coverage, interpretedTime, dependencies };
  }
  async function query(ctx, input) {
    const compiled = await compile(ctx, input), { where, input: q } = compiled;
    const select = { id: true, ...Object.fromEntries(q.fields.filter(f => !f.startsWith('custom:')).map(f => [f, true])), ...(q.fields.some(f => f.startsWith('custom:')) ? { customValues: { where: { fieldId: { in: q.fields.filter(f => f.startsWith('custom:')).map(f => f.slice(7)) } }, select: { fieldId: true, value: true } } } : {}) };
    const [rows, total] = await Promise.all([prisma.invItem.findMany({ where, select, skip: q.offset, take: q.limit, orderBy: q.sort ? [{ [q.sort.field]: q.sort.direction }, { id: 'asc' }] : { id: 'asc' } }), prisma.invItem.count({ where })]);
    return { total, items: rows.map(({ customValues, ...r }) => ({ ...r, ...Object.fromEntries((customValues ?? []).map(v => [`custom:${v.fieldId}`, v.value])), link: `/app/m/runly.inventory/inventory/${r.id}` })), nextOffset: q.offset + rows.length < total ? q.offset + rows.length : null, coverage: compiled.coverage, interpretedTime: compiled.interpretedTime, fields: q.fields };
  }
  return { base, compile, query };
}
