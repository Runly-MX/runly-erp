import { Prisma } from '@prisma/client';
import { createInventoryCatalogService } from '../inventory-catalog-service.js';
import { contentFingerprint, requireIntelligence as check } from './canonical.js';
import { createInventoryScope } from '../inventory-scope.js';
import { ACQUISITION_ORIGINS } from '../inventory-service.js';

// Standard columns come from the installed generated client, narrowed to the
// operational API. Sensitive licensing/economics are never generic fields.
const READ = ['id', 'name', 'assetTag', 'folio', 'serialNumber', 'partNumber', 'description', 'notes', 'model', 'modelId', 'categoryId', 'brandId', 'locationId', 'areaId', 'assignedToId', 'createdById', 'status', 'adminStatus', 'purchaseDate', 'receivedAt', 'registeredAt', 'warrantyExpiry', 'createdAt', 'updatedAt', 'acquisitionOrigin'];
export const INVENTORY_WRITE_FIELDS = ['name', 'assetTag', 'serialNumber', 'partNumber', 'description', 'notes', 'model', 'modelId', 'categoryId', 'brandId', 'locationId', 'areaId', 'purchaseDate', 'receivedAt', 'warrantyExpiry', 'acquisitionOrigin', 'status'];
export const NATIVE_CUSTOM_TYPES = ['text', 'textarea', 'number', 'date', 'boolean', 'select', 'url', 'email'];
export function createInventorySchema({ prisma }) {
  const catalog = createInventoryCatalogService({ prisma });
  async function schema(ctx) {
    check(ctx.can('inventory.item.read'), 'permission_denied', 'Se requiere lectura de Inventarios.', 403);
    const fields = await catalog.listCustomFields(ctx.companyId, 'all');
    check(fields.length <= 1000 && Buffer.byteLength(JSON.stringify(fields)) <= 1048576, 'schema_budget', 'El esquema excede el presupuesto de esta capacidad. Acota las propiedades en la configuración de Inventarios.');
    const model = Prisma.dmmf.datamodel.models.find(m => m.name === 'InvItem');
    const standard = model.fields.filter(f => READ.includes(f.name)).map(f => ({ key: f.name, type: f.type, nullable: !f.isRequired, writable: INVENTORY_WRITE_FIELDS.includes(f.name) && ctx.can('inventory.item.update'), source: 'installed-native-model' }));
    const custom = fields.map(f => ({ key: `custom:${f.id}`, id: f.id, fieldKey: f.fieldKey, label: f.label, type: f.fieldType, options: Array.isArray(f.options) ? f.options : [], required: f.required, categoryIds: f.categoryIds, onDemand: f.onDemand,
      writable: ctx.can('inventory.item.update') && NATIVE_CUSTOM_TYPES.includes(f.fieldType), supported: NATIVE_CUSTOM_TYPES.includes(f.fieldType) }));
    return { moduleKey: 'runly.inventory', entity: 'InvItem', standard, custom, relations: ['category', 'brand', 'location', 'area', 'assignedTo', 'createdBy', 'conditions', 'files', 'purchases'],
      statuses: ['available', 'assigned', 'maintenance'], editableStatuses: ['available', 'maintenance'], adminStatuses: ['registration_pending', 'registered', 'deregistration_proposed', 'deregistered'], acquisitionOrigins: ACQUISITION_ORIGINS,
      customTypes: NATIVE_CUSTOM_TYPES, unavailableCustomTypes: ['group', 'multiselect', 'relation', 'record', 'file'],
      permissions: { read: ctx.can('inventory.item.read'), create: ctx.can('inventory.item.create'), update: ctx.can('inventory.item.update'), assign: ctx.can('inventory.assignment.manage') },
      fingerprint: contentFingerprint({ standard, custom }), limits: { maxSelection: 10000, maxBatch: 200, maxPage: 50, selectionSeconds: 900 }, untrusted: true };
  }
  async function catalogRows(ctx, { kind, search = '', offset = 0, limit = 25 }) {
    check(ctx.can('inventory.item.read'), 'permission_denied', 'Se requiere lectura de Inventarios.', 403);
    const table = { brand: 'invBrand', category: 'invCategory', location: 'invLocation', model: 'invModel', area: 'invArea', condition: 'invCondition' }[kind];
    check(table, 'invalid_reference', 'Catálogo no disponible.');
    const scope = kind === 'area' ? await createInventoryScope({ prisma }).resolve({ companyId: ctx.companyId, userId: ctx.actorProfileId, userContext: ctx }) : null;
    const where = { companyId: ctx.companyId, enabled: true, ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}), ...(scope && !scope.all ? { id: { in: [...scope.roles.keys()] } } : {}) };
    const [items, total] = await Promise.all([prisma[table].findMany({ where, select: { id: true, name: true, ...(kind === 'model' ? { typeId: true, brandId: true } : {}) }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: offset, take: limit }), prisma[table].count({ where })]);
    return { kind, total, items, nextOffset: offset + items.length < total ? offset + items.length : null, createsCatalog: false };
  }
  async function resolve(ctx, { kind, fieldId, name }) {
    if (kind === 'custom-option') {
      const field = (await schema(ctx)).custom.find(f => f.id === fieldId);
      check(field?.supported && field.type === 'select', 'unsupported_field', 'La propiedad no es una lista nativa compatible.');
      const options = field.options.map(o => typeof o === 'string' ? { value: o, label: o } : o);
      const matches = options.filter(o => o.label === name || o.value === name);
      check(matches.length === 1, 'ambiguous_reference', 'La opción no existe o es ambigua.', 409);
      return { fieldId, ...matches[0], createsOption: false };
    }
    const table = { brand: 'invBrand', category: 'invCategory', location: 'invLocation', model: 'invModel', area: 'invArea', condition: 'invCondition' }[kind];
    check(table, 'invalid_reference', 'Catálogo no disponible.');
    const scope = kind === 'area' ? await createInventoryScope({ prisma }).resolve({ companyId: ctx.companyId, userId: ctx.actorProfileId, userContext: ctx }) : null;
    const rows = await prisma[table].findMany({ where: { companyId: ctx.companyId, enabled: true, name: { equals: name, mode: 'insensitive' }, ...(scope && !scope.all ? { id: { in: [...scope.roles.keys()] } } : {}) }, select: { id: true, name: true }, take: 2 });
    check(rows.length === 1, 'ambiguous_reference', 'La referencia no existe o es ambigua.', 409);
    return { kind, ...rows[0], createsCatalog: false };
  }
  return { schema, resolve, catalogRows };
}
