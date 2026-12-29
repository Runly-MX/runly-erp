// Home query engine (Home 2.1 Q1, generalized in Q4): validates a runly.query/v1
// plan, finds the declared source it names, checks module + permission through
// the same capability registry MirAI uses, validates filters against that
// source's closed declaration, resolves catalog words and runs the shared
// executor (or the source's own analytics). No model, internet or generative
// tool is reachable here.
import { createHash } from 'node:crypto';
import { parsePlan, PERIODS } from './plan.js';
import { matchTerms } from './inventory-terms.js';
import { countOf, filterSchema, groupOf, listOf, loadRows, memoryResult, whereOf } from './sources/executor.js';
import { createHomeSources, sourceKey, sourceTool, supportsPersistentResultSet } from './sources/index.js';
import { SourceInputError } from './sources/inventory.js';
import { SEARCH_PROVIDERS } from '../search-providers.js';
import { analyticsWhere, listItems, groupItems } from '../capabilities/inventory-analytics.js';
import { createResultSets, ResultSetError } from '../result-sets/index.js';
import { digest } from '../result-sets/store.js';

export class HomeQueryError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const PERIOD_CHIPS = { today: 'Hoy', tomorrow: 'Mañana', week: 'Esta semana', next7: 'Próximos 7 días', month: 'Este mes', last30: 'Últimos 30 días', year: 'Este año' };
const CATALOG_LIMIT = 2000;
const EXPORT_ROWS = 5000;

// What the browser needs to render a source's results (no functions, no SQL).
export function describeSource(s) {
  return {
    module: s.module, entity: s.entity, key: sourceKey(s), label: s.label, icon: s.icon, noun: s.noun, countLabel: s.countLabel,
    path: s.path, record: s.record, note: s.note, ops: s.ops, records: Boolean(s.records || s.model || s.memory),
    catalogsLabel: s.catalogsLabel ?? null,
    columns: (s.columns ?? s.list?.columns ?? []).map(({ key, label, link, mono, number }) => ({ key, label, ...(link ? { link } : {}), ...(mono ? { mono } : {}), ...(number ? { number } : {}) })),
    dimensions: Object.entries(s.dimensions ?? {}).map(([key, d]) => ({ key, label: d.label, series: Boolean(d.series) })),
    quick: s.quick ?? [],
    measures: Object.entries(s.measures ?? {}).map(([key, m]) => ({ key, label: m.label })),
    period: s.period ? { label: s.period.label, future: Boolean(s.period.future), required: Boolean(s.memory) } : (s.module === 'runly.inventory' ? { label: 'Alta', future: false } : null),
  };
}

// The words a source answers to, for the browser grammar (phrases: words separated by spaces, alternatives by |).
export function vocabularyOf(s) {
  return { ...describeSource(s), priority: s.priority ?? 99, words: s.words ?? [], rules: s.rules ?? [], filterWords: s.filterWords ?? {}, periodLabel: s.periodLabel ?? '' };
}

export function createHomeQueryService({ prisma, registry, sources = createHomeSources({ prisma }) }) {
  const byKey = new Map(sources.map((s) => [sourceKey(s), s]));
  const schemas = new Map(sources.filter((s) => !s.custom).map((s) => [sourceKey(s), filterSchema(s)]));

  // Sources available to the caller in the active company.
  async function available(ctx) {
    const out = await registry.listModules(ctx);
    if (out.error) return [];
    const tools = new Set(out.modules.flatMap((m) => m.tools.map((t) => t.name)));
    return sources.filter((s) => tools.has(sourceTool(s)));
  }

  async function authorize(ctx, source) {
    const out = await registry.getModule(ctx, source.module);
    if (out.error || !out.module.tools.some((t) => t.name === sourceTool(source))) {
      throw new HomeQueryError(`No tienes acceso a ${source.label} en esta empresa.`, 403);
    }
    return { ...ctx, isAdmin: Boolean(out.scope.isAdmin), permissionSet: out.scope.permissionSet ?? new Set(), memo: new Map() };
  }

  // Home 3 Block C: what the caller may see now, to decide whether a stored answer can still be shown. key(module) is a
  // short hash of the admin flag, the whole permission set and the module's own scope (inventory areas): any change
  // gives another key, so a historical figure computed under different access is hidden (never recomputed silently).
  // Changing permissions unrelated to the module also changes it: conservative on purpose.
  async function access(rawCtx) {
    const out = await registry.listModules(rawCtx);
    if (out.error) return { isAdmin: false, key: async () => null, sourceAvailable: () => false };
    const tools = new Set(out.modules.flatMap((m) => m.tools.map((t) => t.name)));
    const modules = new Set(out.modules.map((m) => m.moduleKey));
    const isAdmin = Boolean(out.scope.isAdmin);
    const permissionSet = out.scope.permissionSet ?? new Set();
    const perms = [...permissionSet].sort().join(',');
    const keys = new Map();
    const plain = (_k, v) => (v instanceof Set ? [...v].sort() : v instanceof Map ? [...v.entries()] : v);
    // Modules MirAI reads through search_runly (contacts, users, employees...) have no query tools, but an answer that
    // used them must also be hidden once the person loses that access.
    const searchable = (moduleKey) => SEARCH_PROVIDERS.some((p) => p.moduleKey === moduleKey && (isAdmin || permissionSet.has(p.permission)));
    async function key(moduleKey) {
      if (!modules.has(moduleKey) && !searchable(moduleKey)) return null;
      if (!keys.has(moduleKey)) {
        const custom = sources.find((s) => s.module === moduleKey && s.custom?.scopeOf);
        let scope = null;
        if (custom) {
          try { scope = await custom.custom.scopeOf({ ...rawCtx, isAdmin, permissionSet }); } catch { scope = 'unresolved'; }
        }
        keys.set(moduleKey, createHash('sha256').update(JSON.stringify([isAdmin, perms, moduleKey, scope], plain)).digest('hex').slice(0, 16));
      }
      return keys.get(moduleKey);
    }
    const sourceAvailable = (slashKey) => {
      const s = byKey.get(String(slashKey ?? '').replace('/', ':'));
      return Boolean(s && tools.has(sourceTool(s)));
    };
    return { isAdmin, key, sourceAvailable };
  }

  async function catalogOf(source, ctx, dimKey) {
    const { model, label = 'name', where } = source.dimensions[dimKey].catalog;
    return { model, label, where: await where(ctx) };
  }

  // -> { source, plan, filters, chips, ctx } | { source, needsInput }
  async function prepare(raw, rawCtx) {
    const parsed = parsePlan(raw);
    if (parsed.error) throw new HomeQueryError(parsed.error, 400);
    let plan = parsed.plan;
    const source = byKey.get(`${plan.module}:${plan.entity}`);
    if (!source) throw new HomeQueryError('Esa consulta no está disponible.', 400);
    const ctx = await authorize(rawCtx, source);
    if (!source.ops.includes(plan.op)) throw new HomeQueryError('Esa operación no está disponible para esta consulta.', 400);
    if (source.custom) {
      try {
        return { source, ctx, ...(await source.custom.prepare(plan, ctx)) };
      } catch (err) {
        if (err instanceof SourceInputError) throw new HomeQueryError(err.message, err.status);
        throw err;
      }
    }
    if (plan.op === 'group' && !source.dimensions[plan.groupBy]) throw new HomeQueryError('Dimensión no permitida.', 400);
    if (plan.measure && !source.measures?.[plan.measure]) throw new HomeQueryError('Medida no disponible.', 400);
    if (plan.period && !source.period) throw new HomeQueryError('Esta consulta no admite periodos.', 400);
    const filters = { ...plan.filters };
    // Catalog words ("Cisco", "Bodega", a project name) resolve against what the caller may see.
    if (plan.terms?.length) {
      const entries = [];
      for (const [key, f] of Object.entries(source.filters ?? {})) {
        if (!f.catalog) continue;
        const c = await catalogOf(source, ctx, f.catalog);
        const rows = await prisma[c.model].findMany({ where: c.where, select: { id: true, [c.label]: true }, take: CATALOG_LIMIT });
        for (const r of rows) if (r[c.label]) entries.push({ filterKey: key, id: r.id, label: r[c.label], dimension: f.label });
      }
      const match = matchTerms(plan.terms, entries);
      for (const [key, value] of Object.entries(match.filters)) filters[key] = value.id;
      if (match.ambiguities.length || match.unmatched.length) {
        return { source, needsInput: { plan: { ...plan, filters, terms: undefined }, ambiguities: match.ambiguities, unmatched: match.unmatched } };
      }
    }
    const checked = schemas.get(sourceKey(source)).safeParse(filters);
    if (!checked.success) {
      // The caller that guessed a key (MirAI) learns the ones this source has.
      throw Object.assign(new HomeQueryError('Filtros no válidos.', 400), { validFilters: Object.fromEntries(Object.entries(source.filters ?? {}).map(([k, f]) => [k, f.flag ? `${f.label} (true)` : f.values ? `${f.label}: ${Object.keys(f.values).join('|')}` : f.label])) });
    }
    plan = { ...plan, filters: checked.data, terms: undefined };
    const chips = [];
    for (const [key, value] of Object.entries(checked.data)) {
      const f = source.filters?.[key];
      if (key === 'from' || key === 'to') { chips.push({ key, label: `${source.period.label} ${key === 'from' ? 'desde' : 'hasta'} ${value}` }); continue; }
      if (f.values) chips.push({ key, label: `${f.label}: ${f.values[value]}` });
      else if (f.flag) chips.push({ key, label: f.label });
      else if (f.catalog) {
        const c = await catalogOf(source, ctx, f.catalog);
        const row = await prisma[c.model].findFirst({ where: { AND: [c.where, { id: value }] }, select: { [c.label]: true } });
        // A value outside what the caller may see reads exactly like one that does not exist.
        if (!row) throw new HomeQueryError('Uno de los filtros ya no está disponible. Quítalo y vuelve a consultar.', 400);
        chips.push({ key, label: `${f.label}: ${row[c.label]}` });
      }
    }
    if (plan.period) chips.push({ key: 'period', label: PERIOD_CHIPS[plan.period], period: true });
    return { source, plan, filters: checked.data, chips, ctx };
  }

  async function execute(prepared, { exportAll = false } = {}) {
    const { source, plan, filters, ctx } = prepared;
    if (source.custom) return source.custom.execute(prepared, ctx, { exportAll });
    if (source.memory) {
      const loaded = await loadRows(source, ctx, filters, plan.period);
      if (loaded.error) throw new HomeQueryError(loaded.error, 400);
      return memoryResult(source, loaded.rows, exportAll ? { ...plan, page: 1, limit: EXPORT_ROWS } : plan);
    }
    const where = await whereOf(source, ctx, filters, plan.period);
    if (plan.op === 'count') return countOf(prisma, source, where, plan.measure);
    if (plan.op === 'list') return listOf(prisma, { ...source, list: { ...source.list, max: exportAll ? EXPORT_ROWS : source.list.max } }, ctx, { where, page: exportAll ? 1 : plan.page, limit: exportAll ? EXPORT_ROWS : plan.limit ?? 20 });
    return groupOf(prisma, source, ctx, { where, groupBy: plan.groupBy, filters, period: plan.period, measure: plan.measure, page: plan.page, limit: plan.limit ?? 20, order: plan.order });
  }

  async function run(raw, ctx, options) {
    const prepared = await prepare(raw, ctx);
    if (prepared.needsInput) return { status: 'needs_input', ...prepared.needsInput, source: describeSource(prepared.source) };
    let result;
    try {
      result = await execute(prepared, options);
    } catch (err) {
      if (err instanceof SourceInputError) throw new HomeQueryError(err.message, err.status);
      throw err;
    }
    return { status: 'ok', plan: prepared.plan, chips: prepared.chips, result, source: describeSource(prepared.source) };
  }

  async function resultSetSource(raw, rawCtx) {
    const p=await prepare(raw,rawCtx);
    if(p.needsInput)throw new ResultSetError('Aclara los filtros antes de conservar el resultado.',400);
    const {source,ctx,plan}=p;
    const inventory=source.module==='runly.inventory'&&source.entity==='item';
    if(!supportsPersistentResultSet(source))throw new ResultSetError('Esta fuente todavía no admite conjuntos persistentes.',400,'unsupported_result_source');
    const where=inventory?analyticsWhere(ctx.companyId,p.filters,p.scope):await whereOf(source,ctx,p.filters,plan.period);
    const model=inventory?'invItem':source.model;
    const restricted=ids=>ids==null?where:{AND:[where,{id:{in:ids}}]};
    async function identities(ids=null,max=20001){
      const out=[];
      if(ids!==null){
        for(let i=0;i<ids.length&&out.length<max;i+=500){
          const rows=await prisma[model].findMany({where:restricted(ids.slice(i,i+500)),orderBy:{id:'asc'},take:500,select:{id:true,updatedAt:true}});
          for(const r of rows)out.push({id:r.id,revision:digest([r.id,r.updatedAt??null])});
        }
        return out.sort((a,b)=>a.id.localeCompare(b.id)).slice(0,max);
      }
      // Keyset pages bound both database work and transient row payload. Never query one record at a time.
      let after=null;
      while(out.length<max){
        const take=Math.min(500,max-out.length);
        const rows=await prisma[model].findMany({where:after?{AND:[restricted(ids),{id:{gt:after}}]}:restricted(ids),
          orderBy:{id:'asc'},take,select:{id:true,updatedAt:true}});
        for(const r of rows)out.push({id:r.id,revision:digest([r.id,r.updatedAt??null])});
        if(rows.length<take)break;
        after=rows.at(-1)?.id;if(!after)break;
      }
      return out;
    }
    async function page(ids){
      const result=inventory?await listItems(prisma,{where:restricted(ids),page:1,limit:50})
        :await listOf(prisma,source,ctx,{where:restricted(ids),page:1,limit:50});
      const positions=new Map(ids.map((id,index)=>[id,index]));
      result.rows.sort((a,b)=>positions.get(a.id)-positions.get(b.id));
      return {status:'ok',plan,source:describeSource(source),result};
    }
    async function aggregate(ids,page=1,limit=20){
      const w=restricted(ids);
      const result=plan.op!=='group'?{kind:'number',total:ids.length}:inventory
        ?await groupItems(prisma,{companyId:ctx.companyId,where:w,groupBy:plan.groupBy,filters:p.filters,page,limit})
        :await groupOf(prisma,source,ctx,{where:w,groupBy:plan.groupBy,filters:p.filters,period:plan.period,measure:plan.measure,page,limit});
      return {status:'ok',plan,source:describeSource(source),result};
    }
    return {plan,sort:[{id:'asc'}],identities,page,aggregate};
  }
  const service={ run, prepare, available, authorize, access, resultSetSource, sourceOf: (module, entity) => byKey.get(`${module}:${entity}`), periods: PERIODS };
  service.resultSets=prisma.mcpState?createResultSets({prisma,getQueryService:async()=>service}):null;
  return service;
}
