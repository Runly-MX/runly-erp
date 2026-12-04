// Home query engine (Home 2.1 Q1): validates a runly.query/v1 plan, checks the
// module and permission through the same capability registry MirAI uses,
// resolves catalog words, and runs the shared inventory analytics with the
// caller's area scope. No model, internet or generative tool is reachable here.
import { createInventoryAccess } from '../inventory-access.js';
import { InventoryServiceError } from '../inventory-guards.js';
import { ADMIN_STATUS_LABELS, GROUP_DIMENSIONS, STATUS_LABELS, analyticsFiltersSchema, analyticsWhere, countItems, duplicateIdentifiers, groupItems, listItems } from '../capabilities/inventory-analytics.js';
import { parsePlan, periodRange } from './plan.js';
import { TERM_DIMENSIONS, labelIdFilters, loadCatalogEntries, matchTerms } from './inventory-terms.js';

// Closed list: the Home may only rely on these registry tools (no *_public_*, web_search, describe_image, read_attachment).
export const HOME_TOOLS = new Set(['inventory_group']);
const SOURCE = { module: 'runly.inventory', label: 'Inventario', path: '/inventory' };

export class HomeQueryError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const FLAG_LABELS = {
  missingSerial: () => 'Sin número de serie',
  status: (v) => `Estado: ${STATUS_LABELS[v] ?? v}`,
  adminStatus: (v) => (v === 'all' ? 'Incluye bajas' : `Estado administrativo: ${ADMIN_STATUS_LABELS[v] ?? v}`),
  createdFrom: (v) => `Alta desde ${v}`,
  createdTo: (v) => `Alta hasta ${v}`,
  serialNumber: (v) => `Número de serie: ${v}`,
  assetTag: (v) => `Número de activo: ${v}`,
};

export function createHomeQueryService({ prisma, registry, access = createInventoryAccess({ prisma }) }) {
  async function authorize(ctx, moduleKey) {
    const out = await registry.getModule(ctx, moduleKey);
    if (out.error || !out.module.tools.some((t) => HOME_TOOLS.has(t.name))) {
      throw new HomeQueryError('No tienes acceso a Inventario en esta empresa.', 403);
    }
  }

  async function scopeOf(ctx) {
    try {
      return await access.scopeFor({ companyId: ctx.companyId, actorId: ctx.actorProfileId });
    } catch (err) {
      if (err instanceof InventoryServiceError) throw new HomeQueryError(err.message, 403);
      throw err;
    }
  }

  // -> { plan, filters, chips, scope } | { needsInput } ; throws HomeQueryError
  async function prepare(raw, ctx) {
    const parsed = parsePlan(raw);
    if (parsed.error) throw new HomeQueryError(parsed.error, 400);
    let plan = parsed.plan;
    // Repeated identifiers are looked up across the caller's whole visible inventory: other filters would not apply.
    if (plan.op === 'duplicates' && (plan.terms?.length || plan.period || Object.keys(plan.filters).some((k) => k !== 'adminStatus'))) {
      throw new HomeQueryError('Los repetidos se buscan en todo tu inventario visible; quita los demás filtros.', 400);
    }
    await authorize(ctx, plan.module);
    const scope = await scopeOf(ctx);
    let filters = { ...plan.filters, ...periodRange(plan.period) };
    const labels = await labelIdFilters(prisma, ctx.companyId, filters, scope);
    if (Object.values(labels).some((l) => l === null)) throw new HomeQueryError('Uno de los filtros ya no está disponible. Quítalo y vuelve a consultar.', 400);
    if (plan.terms?.length) {
      const match = matchTerms(plan.terms, await loadCatalogEntries(prisma, ctx.companyId, scope));
      for (const [key, value] of Object.entries(match.filters)) {
        // A word names the value it wants: it replaces an earlier filter of the same dimension ("solo HP" after "solo Cisco").
        filters[key] = value.id;
        labels[key] = value.label;
      }
      if (match.ambiguities.length || match.unmatched.length) {
        return { needsInput: { plan: { ...plan, filters: { ...plan.filters, ...Object.fromEntries(Object.entries(match.filters).map(([k, v]) => [k, v.id])) }, terms: undefined }, ambiguities: match.ambiguities, unmatched: match.unmatched } };
      }
    }
    const checked = analyticsFiltersSchema.safeParse(filters);
    if (!checked.success) throw new HomeQueryError('Filtros no válidos.', 400);
    filters = checked.data;
    plan = { ...plan, filters: { ...plan.filters, ...Object.fromEntries(Object.keys(labels).map((k) => [k, filters[k]])) }, terms: undefined };
    const chips = [
      ...Object.entries(labels).map(([key, label]) => ({ key, label: `${TERM_DIMENSIONS[key]}: ${label}` })),
      ...Object.entries(filters).filter(([k, v]) => FLAG_LABELS[k] && v !== undefined && v !== false).map(([key, v]) => ({ key, label: FLAG_LABELS[key](v), period: Boolean(plan.period && (key === 'createdFrom' || key === 'createdTo')) })),
    ];
    return { plan, filters, chips, scope };
  }

  async function run(raw, ctx) {
    const prepared = await prepare(raw, ctx);
    if (prepared.needsInput) return { status: 'needs_input', ...prepared.needsInput, source: SOURCE };
    const { plan, filters, chips, scope } = prepared;
    const where = analyticsWhere(ctx.companyId, filters, scope);
    let result;
    if (plan.op === 'count') result = { kind: 'number', total: await countItems(prisma, where) };
    else if (plan.op === 'duplicates') result = await duplicateIdentifiers(prisma, { companyId: ctx.companyId, field: plan.field, adminStatus: filters.adminStatus, scope });
    else if (plan.op === 'list') result = await listItems(prisma, { where, page: plan.page, limit: plan.limit ?? 20 });
    else result = await groupItems(prisma, { companyId: ctx.companyId, where, groupBy: plan.groupBy, filters, page: plan.page, limit: plan.limit ?? 20, order: plan.order });
    return { status: 'ok', plan, chips, result, source: SOURCE, dimensions: Object.entries(GROUP_DIMENSIONS).map(([key, d]) => ({ key, label: d.label })) };
  }

  return { run, prepare, scopeOf, authorize };
}
