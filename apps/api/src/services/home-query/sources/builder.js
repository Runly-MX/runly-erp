// Home query sources declared by Builder (RME3) modules through manifest.homeQueries
// (Home 2.1 §16, contract in packages/module-engine/src/manifest-home-queries.js).
// The manifest only names fields; this file checks each one against the Runly ORM
// metadata (type, options, label) and the real table, then answers with SQL it builds
// itself: identifiers come from that checked metadata and pass a plain-identifier
// test, every value is bound, and the company condition is always first. A query
// whose fields no longer exist is dropped, never run half-checked.
import { z } from 'zod';
import { toLocalIso } from '@runly/core';
import { homeQueryProblems } from '@runly/module-engine/browser';
import { MAX_GROUPS, periodDays } from '../plan.js';
import { SourceInputError } from './inventory.js';
import { SECRET_FIELD } from '../../search/custom-module-providers.js';

const IDENT = /^[a-z][a-z0-9_]*$/;
const FILTER_TYPES = new Set(['select', 'boolean']);
const DIMENSION_TYPES = new Set(['select', 'boolean', 'text']);
const MEASURE_TYPES = new Set(['number', 'decimal']);
const PERIOD_TYPES = new Set(['date', 'datetime']);
const MAX_LIST = 50;
const EXPORT_ROWS = 5000;
const MONTHS = 12;

// Labels as the grammar compares them: lower case, no accents, letters and digits only.
const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const optionsOf = (field) => (Array.isArray(field.options) ? field.options : []).map((o) => (typeof o === 'object' && o ? { value: String(o.value ?? ''), label: String(o.label ?? o.value ?? '') } : { value: String(o), label: String(o) })).filter((o) => o.value);
const q = (name) => `"${name}"`;
const num = (v) => (v === null || v === undefined ? 0 : Number(v));

// One checked manifest entry + its model metadata and real columns -> a source, or null.
export function builderSource(mod, entry, model, columns, prisma) {
  if (homeQueryProblems(entry).length || !model?.companyScoped || !IDENT.test(model.tableName ?? '')) return null;
  const fields = new Map((model.fields ?? []).map((f) => [f.name, f]));
  fields.set('created_at', { name: 'created_at', label: 'Fecha de alta', type: 'datetime' });
  const usable = (name, types) => IDENT.test(name) && columns.has(name) && fields.has(name) && types.has(fields.get(name).type);
  const all = [...(entry.filters ?? []), ...(entry.dimensions ?? []), ...(entry.measures ?? []), ...entry.columns, entry.period ?? 'created_at'];
  if (!all.every((name) => IDENT.test(name) && columns.has(name) && fields.has(name))) return null;
  // Same rule as global search: fields named like credentials are never counted, grouped, listed or exported.
  if (all.some((name) => SECRET_FIELD.test(name))) return null;
  if (!(entry.filters ?? []).every((f) => usable(f, FILTER_TYPES)) || !(entry.dimensions ?? []).every((f) => usable(f, DIMENSION_TYPES))
    || !(entry.measures ?? []).every((f) => usable(f, MEASURE_TYPES)) || !usable(entry.period ?? 'created_at', PERIOD_TYPES)) return null;

  const valuesOf = (field) => (field.type === 'boolean' ? [{ value: 'true', label: 'Sí' }, { value: 'false', label: 'No' }] : optionsOf(field));
  const filters = {};
  const filterWords = {};
  const rules = [];
  for (const name of entry.filters ?? []) {
    const field = fields.get(name);
    const values = Object.fromEntries(valuesOf(field).map((o) => [o.value, o.label]));
    filters[name] = { label: field.label, values };
    filterWords[name] = values;
    if (field.type === 'boolean') {
      if (norm(field.label)) rules.push({ w: `con ${norm(field.label)}`, f: { [name]: 'true' } }, { w: `sin ${norm(field.label)}`, f: { [name]: 'false' } });
    } else {
      for (const o of valuesOf(field)) if (norm(o.label) && norm(o.label).split(' ').length <= 3) rules.push({ w: norm(o.label), f: { [name]: o.value } });
    }
  }
  const dimensions = {};
  for (const name of entry.dimensions ?? []) {
    const field = fields.get(name);
    dimensions[name] = { label: field.label, field: name, labels: Object.fromEntries(valuesOf(field).map((o) => [o.value, o.label])) };
    if (norm(field.label)) rules.push({ w: norm(field.label), d: name });
  }
  const periodField = fields.get(entry.period ?? 'created_at');
  dimensions.month = { label: 'Mes', series: true, field: periodField.name };
  rules.push({ w: 'mes|mensual|evolucion|tendencia', d: 'month' });
  const measures = {};
  for (const name of entry.measures ?? []) {
    measures[name] = { label: fields.get(name).label, field: name };
    if (norm(fields.get(name).label)) rules.push({ w: norm(fields.get(name).label), measure: name });
  }
  const listColumns = entry.columns.map((name) => ({ key: name, label: fields.get(name).label }));
  const many = entry.noun[1];
  const nav = (mod.manifest?.navigation ?? []).find((n) => typeof n?.path === 'string' && n.path.startsWith(`/app/m/${mod.key}/`));

  const schema = z.object(Object.fromEntries(Object.entries(filters).map(([k, f]) => [k, z.enum(Object.keys(f.values)).optional()]))).strict();

  // Read on every use (no cache): a module uninstalled, disabled, or switched off for the company stops answering at once.
  async function assertLive(ctx) {
    const rows = await prisma.$queryRaw`SELECT 1 AS ok FROM runly_module m WHERE m.key = ${mod.key} AND m.status = 'INSTALLED' AND m.enabled
      AND NOT EXISTS (SELECT 1 FROM company_module cm WHERE cm.module_id = m.id AND cm.company_id = ${ctx.companyId}::uuid AND cm.enabled = false) LIMIT 1`;
    if (!rows.length) throw new SourceInputError('Este módulo no está disponible.', 404);
  }

  async function prepare(plan, ctx) {
    await assertLive(ctx);
    if (plan.terms?.length) {
      return { needsInput: { plan: { ...plan, terms: undefined }, ambiguities: [], unmatched: plan.terms } };
    }
    if (plan.op === 'group' && !dimensions[plan.groupBy]) throw new SourceInputError('Dimensión no permitida.', 400);
    if (plan.measure && !measures[plan.measure]) throw new SourceInputError('Medida no disponible.', 400);
    const checked = schema.safeParse(plan.filters ?? {});
    if (!checked.success) throw new SourceInputError('Filtros no válidos.', 400);
    const chips = Object.entries(checked.data).map(([k, v]) => ({ key: k, label: `${filters[k].label}: ${filters[k].values[v]}` }));
    if (plan.period) chips.push({ key: 'period', label: { today: 'Hoy', tomorrow: 'Mañana', week: 'Esta semana', next7: 'Próximos 7 días', month: 'Este mes', last30: 'Últimos 30 días', year: 'Este año' }[plan.period], period: true });
    return { plan: { ...plan, filters: checked.data, terms: undefined }, filters: checked.data, chips };
  }

  // WHERE built from checked names only; values bound as $n.
  function whereOf(ctx, filterValues, period) {
    const params = [ctx.companyId];
    const parts = [`${q('company_id')} = $1::uuid`];
    if (columns.has('enabled')) parts.push(`${q('enabled')} = true`);
    for (const [k, v] of Object.entries(filterValues)) {
      params.push(String(v));
      parts.push(`${q(k)}::text = $${params.length}`);
    }
    // shortcut: a datetime period compares its UTC date; switch to the instance zone if Builder datetimes need local-day precision.
    const days = periodDays(period);
    if (days) {
      params.push(days.from, days.to);
      parts.push(`${q(periodField.name)}::date BETWEEN $${params.length - 1}::date AND $${params.length}::date`);
    }
    return { clause: parts.join(' AND '), params };
  }

  async function execute(prepared, ctx, { exportAll = false } = {}) {
    await assertLive(ctx);
    const { plan, filters: values } = prepared;
    const { clause, params } = whereOf(ctx, values, plan.period);
    const m = plan.measure ? measures[plan.measure] : null;
    const sum = m ? `, COALESCE(sum(${q(m.field)}), 0)::float8 AS value` : '';
    const table = q(model.tableName);
    const [totals] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS total${sum} FROM ${table} WHERE ${clause}`, ...params);
    const measured = m ? { measure: { key: plan.measure, label: m.label, value: num(totals.value) } } : {};
    if (plan.op === 'count') return { kind: 'number', total: totals.total, ...measured };
    if (plan.op === 'list') {
      const limit = exportAll ? EXPORT_ROWS : Math.min(plan.limit ?? 20, MAX_LIST);
      const page = exportAll ? 1 : plan.page ?? 1;
      const rows = await prisma.$queryRawUnsafe(
        `SELECT ${q('id')}, ${entry.columns.map((c) => `${q(c)}`).join(', ')} FROM ${table} WHERE ${clause} ORDER BY ${q('created_at')} DESC, ${q('id')} DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        ...params,
      );
      const shown = rows.map((r) => ({ id: r.id, ...Object.fromEntries(entry.columns.map((c) => {
        const v = r[c];
        const labels = dimensions[c]?.labels ?? filters[c]?.values;
        if (v instanceof Date) return [c, fields.get(c).type === 'date' ? v.toISOString().slice(0, 10) : toLocalIso(v)]; // eslint-disable-line no-restricted-syntax -- DATE columns arrive as UTC midnight
        return [c, labels?.[String(v)] ?? (v === null ? null : typeof v === 'object' ? String(v) : v)];
      })) }));
      return { kind: 'list', total: totals.total, page, rows: shown, more: page * limit < totals.total, ...measured };
    }
    const dim = dimensions[plan.groupBy];
    if (dim.series) {
      const rows = await prisma.$queryRawUnsafe(
        `SELECT to_char(${q(dim.field)}, 'YYYY-MM') AS key, count(*)::int AS count${sum} FROM ${table} WHERE ${clause} AND ${q(dim.field)} IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT ${MONTHS}`,
        ...params,
      );
      return { kind: 'series', dimension: plan.groupBy, dimensionLabel: dim.label, total: totals.total, ...measured,
        groups: rows.reverse().map((r) => ({ key: r.key, label: r.key, count: r.count, ...(m ? { value: num(r.value) } : {}), drill: null })) };
    }
    const order = m ? 'value' : 'count';
    const rows = await prisma.$queryRawUnsafe(
      `SELECT ${q(dim.field)}::text AS key, count(*)::int AS count${sum} FROM ${table} WHERE ${clause} GROUP BY 1 ORDER BY ${order} ${plan.order === 'asc' ? 'ASC' : 'DESC'}, 1 ASC LIMIT ${MAX_GROUPS + 1}`,
      ...params,
    );
    const more = rows.length > MAX_GROUPS;
    return {
      kind: 'groups', dimension: plan.groupBy, dimensionLabel: dim.label, total: totals.total, more, ...measured,
      groups: rows.slice(0, MAX_GROUPS).map((r) => ({
        key: r.key, label: r.key === null || r.key === '' ? `Sin ${dim.label.toLowerCase()}` : dim.labels[r.key] ?? r.key, count: r.count,
        ...(m ? { value: num(r.value) } : {}),
        // Only declared filters can drill (the list must be reachable through the same closed contract).
        drill: r.key !== null && filters[plan.groupBy]?.values[r.key] ? { filters: { [plan.groupBy]: r.key } } : null,
      })),
    };
  }

  return {
    module: mod.key, entity: entry.key, permission: entry.permission, label: entry.label, icon: entry.icon ?? 'Boxes',
    noun: entry.noun, countLabel: `Total de ${many}`, path: nav?.path ?? `/app/m/${mod.key}`, record: null,
    note: `${many} de ${mod.name ?? mod.key}`, priority: 50, ops: ['count', 'list', 'group'], records: true, builder: true,
    words: entry.words.map(norm).filter(Boolean), rules, filterWords, filters,
    dimensions, measures, quick: [...(entry.dimensions ?? []).slice(0, 3), 'month'].slice(0, 3),
    period: { label: periodField.label, field: periodField.name, date: periodField.type === 'date' }, periodLabel: '',
    columns: listColumns,
    custom: { prepare, execute, filterSchema: schema },
  };
}

// Installed + enabled modules with homeQueries -> checked sources. `signature` changes whenever
// one of those modules is installed, updated, disabled or removed (the catalog rebuilds then).
export async function loadBuilderSources(prisma) {
  const mods = await prisma.runlyModule.findMany({ where: { status: 'INSTALLED', enabled: true }, select: { key: true, name: true, manifest: true, updatedAt: true } });
  const withQueries = mods.filter((m) => Array.isArray(m.manifest?.homeQueries) && m.manifest.homeQueries.length).sort((a, b) => a.key.localeCompare(b.key));
  const signature = withQueries.map((m) => `${m.key}@${m.updatedAt?.toISOString?.() ?? ''}`).join('|');
  const sources = [];
  for (const mod of withQueries) {
    const models = await prisma.runlyModel.findMany({
      where: { moduleKey: mod.key, enabled: true },
      select: { name: true, tableName: true, companyScoped: true, fields: { select: { name: true, label: true, type: true, options: true } } },
    });
    for (const entry of mod.manifest.homeQueries.slice(0, 4)) {
      const model = models.find((m) => m.name === entry.model || m.name.endsWith(`.${entry.model}`));
      if (!model) continue;
      const columns = new Set((await prisma.$queryRawUnsafe('SELECT column_name FROM information_schema.columns WHERE table_name = $1', model.tableName)).map((r) => r.column_name));
      const source = builderSource(mod, entry, model, columns, prisma);
      if (source) sources.push(source);
    }
  }
  return { signature, sources };
}
