// Inventory as a Home query source. Its declaration (words, filters, dimensions,
// columns) follows the shared contract; its execution keeps the inventory
// analytics MirAI also uses (`inventory_group`): area scope, admin status rule,
// repeated identifiers and the full records export.
import { InventoryServiceError } from '../../inventory-guards.js';
import { createInventoryAccess } from '../../inventory-access.js';
import { ADMIN_STATUS_LABELS, DUPLICATE_FIELDS, GROUP_DIMENSIONS, STATUS_LABELS, analyticsFiltersSchema, analyticsWhere, countItems, duplicateIdentifiers, groupItems, listItems } from '../../capabilities/inventory-analytics.js';
import { periodRange } from '../plan.js';
import { TERM_DIMENSIONS, labelIdFilters, loadCatalogEntries, matchTerms } from '../inventory-terms.js';

const FLAG_LABELS = {
  missingSerial: () => 'Sin número de serie',
  status: (v) => `Estado: ${STATUS_LABELS[v] ?? v}`,
  adminStatus: (v) => (v === 'all' ? 'Incluye bajas' : `Estado administrativo: ${ADMIN_STATUS_LABELS[v] ?? v}`),
  createdFrom: (v) => `Alta desde ${v}`,
  createdTo: (v) => `Alta hasta ${v}`,
  serialNumber: (v) => `Número de serie: ${v}`,
  assetTag: (v) => `Número de activo: ${v}`,
};

const DRILL = {
  brand: (k) => (k ? { brandId: k } : null),
  category: (k) => (k ? { categoryId: k } : null),
  location: (k) => (k ? { locationId: k } : null),
  area: (k) => ({ areaId: k ?? '__none__' }),
  status: (k) => (k ? { status: k } : null),
  adminStatus: (k) => (k ? { adminStatus: k } : null),
};

export class SourceInputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function createInventorySource({ prisma, access = createInventoryAccess({ prisma }) }) {
  async function scopeOf(ctx) {
    try {
      return await access.scopeFor({ companyId: ctx.companyId, actorId: ctx.actorProfileId });
    } catch (err) {
      if (err instanceof InventoryServiceError) throw new SourceInputError(err.message, 403);
      throw err;
    }
  }

  // -> { plan, filters, chips, scope } | { needsInput }
  async function prepare(plan, ctx) {
    if (plan.op === 'duplicates' && (plan.terms?.length || plan.period || Object.keys(plan.filters).some((k) => k !== 'adminStatus'))) {
      throw new SourceInputError('Los repetidos se buscan en todo tu inventario visible; quita los demás filtros.');
    }
    if (plan.op === 'duplicates' && plan.field && !DUPLICATE_FIELDS[plan.field]) throw new SourceInputError('Campo no permitido.');
    if (plan.op === 'group' && !GROUP_DIMENSIONS[plan.groupBy]) throw new SourceInputError('Dimensión no permitida.');
    // Closed values first: nothing malformed ever reaches a catalog lookup.
    if (!analyticsFiltersSchema.safeParse(plan.filters).success) throw new SourceInputError('Filtros no válidos.');
    const scope = await scopeOf(ctx);
    let filters = { ...plan.filters, ...periodRange(plan.period) };
    const labels = await labelIdFilters(prisma, ctx.companyId, filters, scope);
    if (Object.values(labels).some((l) => l === null)) throw new SourceInputError('Uno de los filtros ya no está disponible. Quítalo y vuelve a consultar.');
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
    if (!checked.success) throw new SourceInputError('Filtros no válidos.');
    filters = checked.data;
    const next = { ...plan, filters: { ...plan.filters, ...Object.fromEntries(Object.keys(labels).map((k) => [k, filters[k]])) }, terms: undefined };
    const chips = [
      ...Object.entries(labels).map(([key, label]) => ({ key, label: `${TERM_DIMENSIONS[key]}: ${label}` })),
      ...Object.entries(filters).filter(([k, v]) => FLAG_LABELS[k] && v !== undefined && v !== false).map(([key, v]) => ({ key, label: FLAG_LABELS[key](v), period: Boolean(plan.period && (key === 'createdFrom' || key === 'createdTo')) })),
    ];
    return { plan: next, filters, chips, scope };
  }

  async function execute({ plan, filters, scope }, ctx) {
    const where = analyticsWhere(ctx.companyId, filters, scope);
    if (plan.op === 'count') return { kind: 'number', total: await countItems(prisma, where) };
    if (plan.op === 'duplicates') {
      const out = await duplicateIdentifiers(prisma, { companyId: ctx.companyId, field: plan.field, adminStatus: filters.adminStatus, scope });
      return { ...out, groups: out.groups.map((g) => ({ ...g, drill: { filters: { [out.dimension]: g.key, ...(filters.adminStatus ? { adminStatus: filters.adminStatus } : {}) }, replace: true } })) };
    }
    if (plan.op === 'list') return listItems(prisma, { where, page: plan.page, limit: plan.limit ?? 20 });
    const out = await groupItems(prisma, { companyId: ctx.companyId, where, groupBy: plan.groupBy, filters, page: plan.page, limit: plan.limit ?? 20, order: plan.order });
    return {
      ...out,
      groups: out.groups.map((g) => {
        if (out.kind === 'series') {
          const [y, m] = String(g.key).split('-').map(Number);
          const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
          return { ...g, drill: { filters: { createdFrom: `${g.key}-01`, createdTo: `${g.key}-${String(last).padStart(2, '0')}` }, clearPeriod: true } };
        }
        const add = DRILL[plan.groupBy]?.(g.key);
        return { ...g, drill: add ? { filters: add } : null };
      }),
    };
  }

  return {
    module: 'runly.inventory', entity: 'item', permission: 'inventory.item.read',
    label: 'Inventario', icon: 'Package', noun: ['activo', 'activos'], countLabel: 'Total de activos',
    path: '/app/m/runly.inventory/inventory', record: '/app/m/runly.inventory/inventory/{id}',
    note: 'solo activos que puedes ver', priority: 1, records: true, catalogsLabel: 'tus marcas, tipos, modelos, ubicaciones ni áreas',
    ops: ['count', 'list', 'group', 'duplicates'],
    words: ['equipo|activo|inventario|articulo|bien|dispositivo|item'],
    rules: [
      { w: 'sin numero|num|no|n de serie', f: { missingSerial: true } },
      { w: 'sin numero|num|no serie', f: { missingSerial: true } },
      { w: 'sin serie|serial|sn', f: { missingSerial: true } },
      { w: 'sin s n', f: { missingSerial: true } },
      { w: 'propuesto|propuesta para|de|a baja', f: { adminStatus: 'deregistration_proposed' } },
      { w: 'para baja', f: { adminStatus: 'deregistration_proposed' } },
      { w: 'dado|dada de baja', f: { adminStatus: 'deregistered' } },
      { w: 'pendiente de alta', f: { adminStatus: 'registration_pending' } },
      { w: 'incluir|incluyendo|incluye|con baja', f: { adminStatus: 'all' } },
      { w: 'baja', f: { adminStatus: 'deregistered' } },
      { w: 'estado|estatus|status|administrativo alta|registrado|registrada', f: { adminStatus: 'registered' } },
      { w: 'condicion|condiciones|condition|conditions', prop: true },
      { w: 'disponible|libre', f: { status: 'available' } },
      { w: 'asignado|asignada|prestado|prestada', f: { status: 'assigned' } },
      { w: 'mantenimiento|reparacion|taller', f: { status: 'maintenance' } },
      { w: 'estado administrativo', d: 'adminStatus' },
      { w: 'marca|fabricante', d: 'brand' },
      { w: 'tipo|categoria|clase', d: 'category' },
      { w: 'modelo', d: 'model' },
      { w: 'ubicacion|lugar|sitio|sede|localidad', d: 'location' },
      { w: 'area|departamento', d: 'area' },
      { w: 'estado|estatus|status', d: 'status' },
      { w: 'mes|mensual|evolucion|tendencia', d: 'createdMonth' },
      { w: 'numero|num|no de serie', id: 'serialNumber' },
      { w: 'numero|num|no de activo', id: 'assetTag' },
      { w: 'serie|serial', id: 'serialNumber' },
    ],
    dimensions: Object.fromEntries(Object.entries(GROUP_DIMENSIONS).map(([k, d]) => [k, { label: d.label, series: Boolean(d.series) }])),
    quick: ['brand', 'category', 'location', 'status'],
    periodLabel: 'registrados',
    filterWords: {
      missingSerial: { true: 'sin número de serie' },
      status: { available: 'disponibles', assigned: 'asignados', maintenance: 'en mantenimiento' },
      adminStatus: { registered: 'en alta', deregistration_proposed: 'propuestos para baja', deregistered: 'dados de baja', registration_pending: 'pendientes de alta', all: 'incluidas las bajas' },
    },
    columns: [
      { key: 'name', label: 'Activo', link: true }, { key: 'assetTag', label: 'Número de activo', mono: true },
      { key: 'serialNumber', label: 'Número de serie', mono: true }, { key: 'brand', label: 'Marca' }, { key: 'category', label: 'Tipo' },
      { key: 'model', label: 'Modelo' }, { key: 'location', label: 'Ubicación' }, { key: 'area', label: 'Área' }, { key: 'status', label: 'Estado' },
      { key: 'adminStatus', label: 'Estado administrativo' },
    ],
    custom: { prepare, execute, scopeOf, filterSchema: analyticsFiltersSchema },
  };
}
