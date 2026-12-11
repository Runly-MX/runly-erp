import { createInventoryEconomicProjection, isEconomicInventoryField } from './inventory-economic-projection.js';
// inventory-catalog-service.js — runly.inventory catalogs: types (InvCategory),
// brands, locations, conditions and custom fields. Extracted from inventory-service.js.
import { InventoryServiceError, assertCompany, createRefGuard } from './inventory-guards.js';
import { normalizeCode } from './inventory-folio.js';
import { scopeWhere } from './inventory-scope.js';
import { normalizeGeoPoint } from '../lib/geo-point.js';

// Seeded once per company (see listCategories) and by the 20260928120000 migration.
export const DEFAULT_INVENTORY_TYPES = [
  { name: 'Laptop', icon: 'Laptop' },
  { name: 'Computadora de escritorio', icon: 'Cpu' },
  { name: 'Monitor', icon: 'Monitor' },
  { name: 'Celular', icon: 'Smartphone' },
  { name: 'Tablet', icon: 'Tablet' },
  { name: 'Impresora', icon: 'Printer' },
  { name: 'Equipo de red', icon: 'Router' },
  { name: 'Periférico', icon: 'Keyboard' },
  { name: 'Licencia de software', icon: 'KeyRound' },
  { name: 'Mobiliario', icon: 'Armchair' },
  { name: 'Herramienta', icon: 'Wrench' },
  { name: 'Vehículo', icon: 'Car' },
];

// Physical conditions seeded the first time a company lists them.
export const DEFAULT_INVENTORY_CONDITIONS = [
  { name: 'Nuevo', color: '#16a34a' },
  { name: 'Semi nuevo', color: '#22c55e' },
  { name: 'Sin usar', color: '#0ea5e9' },
  { name: 'En uso', color: '#6366f1' },
  { name: 'En desuso', color: '#a3a3a3' },
  { name: 'Instalado', color: '#8b5cf6' },
  { name: 'Descompuesto', color: '#dc2626' },
  { name: 'Otros', color: '#78716c' },
];

const enabledOnly = { where: { enabled: true } };

// Custom fields a type may carry: its own (categoryIds has it) plus the all-types ones (empty list).
// On-demand fields have an empty list too, so callers that only want automatic ones add onDemand: false.
export const typeFieldsWhere = (categoryId) => ({ OR: [{ categoryIds: { isEmpty: true } }, ...(categoryId ? [{ categoryIds: { has: categoryId } }] : [])] });

// API payload -> categoryIds. Accepts the legacy single `categoryId` (chat actions, inline creator).
function categoryIdsOf(data) {
  if (Array.isArray(data.categoryIds)) return [...new Set(data.categoryIds.filter((id) => typeof id === 'string' && id))];
  if (data.categoryId !== undefined) return data.categoryId ? [String(data.categoryId)] : [];
  return undefined;
}

export function createInventoryCatalogService({ prisma }) {
  const assertRefInCompany = createRefGuard(prisma);

  async function assertUnused(where, label) {
    const [items, models] = await Promise.all([
      prisma.invItem.count({ where: { ...where, enabled: true } }),
      where.categoryId || where.brandId
        ? prisma.invModel.count({ where: { companyId: where.companyId, enabled: true, ...(where.categoryId ? { typeId: where.categoryId } : { brandId: where.brandId }) } })
        : 0,
    ]);
    if (models > 0) throw new InventoryServiceError(`No se puede eliminar: ${models} modelo(s) usan ${label}. Muévelos o desactívalos primero.`, 409);
    if (items > 0) throw new InventoryServiceError(`No se puede eliminar: ${items} activo(s) usan ${label}.`, 409);
  }

  // ── Types (InvCategory) ────────────────────────────────────────────────────

  async function ensureDefaultTypes(companyId) {
    // Counts disabled rows too, so a company that removed every type is not re-seeded.
    if (await prisma.invCategory.count({ where: { companyId } }) > 0) return;
    await prisma.invCategory.createMany({
      data: DEFAULT_INVENTORY_TYPES.map((type, index) => ({ companyId, name: type.name, icon: type.icon, sortOrder: index * 10 })),
      skipDuplicates: true,
    });
  }

  async function listCategories(companyId) {
    assertCompany(companyId);
    await ensureDefaultTypes(companyId);
    const rows = await prisma.invCategory.findMany({
      where: { companyId, enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { items: enabledOnly, models: enabledOnly } } },
    });
    const fieldTypes = await prisma.invCustomField.findMany({ where: { companyId, enabled: true, onDemand: false }, select: { categoryIds: true } });
    const fieldCount = new Map();
    for (const { categoryIds } of fieldTypes) for (const id of categoryIds) fieldCount.set(id, (fieldCount.get(id) ?? 0) + 1);
    return rows.map(({ _count, ...row }) => ({ ...row, itemCount: _count?.items ?? 0, customFieldCount: fieldCount.get(row.id) ?? 0, modelCount: _count?.models ?? 0 }));
  }

  async function createCategory(data, companyId) {
    assertCompany(companyId);
    const { name, code, description, icon, color, parentId, sortOrder } = data;
    await assertRefInCompany('invCategory', parentId, companyId, 'El tipo padre');
    const createData = { companyId, name };
    if (code !== undefined) createData.code = normalizeCode(code);
    if (description !== undefined) createData.description = description;
    if (icon !== undefined) createData.icon = icon;
    if (color !== undefined) createData.color = color;
    if (parentId !== undefined) createData.parentId = parentId;
    if (sortOrder !== undefined) createData.sortOrder = sortOrder;
    return prisma.invCategory.create({ data: createData });
  }

  async function updateCategory(id, data, companyId) {
    assertCompany(companyId);
    const existing = await prisma.invCategory.findFirst({ where: { id, companyId, enabled: true } });
    if (!existing) throw new InventoryServiceError('Category not found', 404);
    const { name, code, description, icon, color, parentId, sortOrder } = data;
    if (parentId !== undefined && parentId !== null && parentId === id) {
      throw new InventoryServiceError('Un tipo no puede ser su propio padre.', 400);
    }
    await assertRefInCompany('invCategory', parentId, companyId, 'El tipo padre');
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (code !== undefined) updateData.code = normalizeCode(code);
    if (description !== undefined) updateData.description = description;
    if (icon !== undefined) updateData.icon = icon;
    if (color !== undefined) updateData.color = color;
    if (parentId !== undefined) updateData.parentId = parentId;
    if (sortOrder !== undefined) updateData.sortOrder = sortOrder;
    return prisma.invCategory.update({ where: { id }, data: updateData });
  }

  async function deleteCategory(id, companyId) {
    assertCompany(companyId);
    const existing = await prisma.invCategory.findFirst({ where: { id, companyId, enabled: true } });
    if (!existing) throw new InventoryServiceError('Category not found', 404);
    await assertUnused({ companyId, categoryId: id }, 'este tipo');
    return prisma.invCategory.update({ where: { id }, data: { enabled: false } });
  }

  // ── Brands ─────────────────────────────────────────────────────────────────

  async function listBrands(companyId) {
    assertCompany(companyId);
    const rows = await prisma.invBrand.findMany({
      where: { companyId, enabled: true },
      orderBy: { name: 'asc' },
      include: { _count: { select: { items: enabledOnly, models: enabledOnly } } },
    });
    return rows.map(({ _count, ...row }) => ({ ...row, itemCount: _count?.items ?? 0, modelCount: _count?.models ?? 0 }));
  }

  async function createBrand(data, companyId) {
    assertCompany(companyId);
    const { name, code, description, website } = data;
    const createData = { companyId, name };
    if (code !== undefined) createData.code = normalizeCode(code);
    if (description !== undefined) createData.description = description;
    if (website !== undefined) createData.website = website;
    return prisma.invBrand.create({ data: createData });
  }

  async function updateBrand(id, data, companyId) {
    assertCompany(companyId);
    const existing = await prisma.invBrand.findFirst({ where: { id, companyId, enabled: true } });
    if (!existing) throw new InventoryServiceError('Brand not found', 404);
    const { name, code, description, website } = data;
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (code !== undefined) updateData.code = normalizeCode(code);
    if (description !== undefined) updateData.description = description;
    if (website !== undefined) updateData.website = website;
    return prisma.invBrand.update({ where: { id }, data: updateData });
  }

  async function deleteBrand(id, companyId) {
    assertCompany(companyId);
    const brand = await prisma.invBrand.findFirst({ where: { id, companyId, enabled: true } });
    if (!brand) throw new InventoryServiceError('Brand not found', 404);
    await assertUnused({ companyId, brandId: id }, 'esta marca');
    return prisma.invBrand.update({ where: { id }, data: { enabled: false } });
  }

  // ── Locations ──────────────────────────────────────────────────────────────

  async function listLocations(companyId) {
    assertCompany(companyId);
    const rows = await prisma.invLocation.findMany({
      where: { companyId, enabled: true },
      orderBy: { name: 'asc' },
      include: { _count: { select: { items: enabledOnly } } },
    });
    return rows.map(({ _count, ...row }) => ({ ...row, itemCount: _count?.items ?? 0 }));
  }

  // Optional GPS point (both or neither); items without their own point inherit it.
  function locationGeo(data) {
    try { return normalizeGeoPoint(data.latitude, data.longitude); } catch (err) { throw new InventoryServiceError(err.message, 400); }
  }

  async function createLocation(data, companyId) {
    assertCompany(companyId);
    const { name, description, address } = data;
    const createData = { companyId, name, ...locationGeo(data) };
    if (description !== undefined) createData.description = description;
    if (address !== undefined) createData.address = address;
    return prisma.invLocation.create({ data: createData });
  }

  async function updateLocation(id, data, companyId) {
    assertCompany(companyId);
    const existing = await prisma.invLocation.findFirst({ where: { id, companyId, enabled: true } });
    if (!existing) throw new InventoryServiceError('Location not found', 404);
    const { name, description, address } = data;
    const updateData = { ...locationGeo(data) };
    if (name !== undefined) updateData.name = name;
    if (description !== undefined) updateData.description = description;
    if (address !== undefined) updateData.address = address;
    return prisma.invLocation.update({ where: { id }, data: updateData });
  }

  async function deleteLocation(id, companyId) {
    assertCompany(companyId);
    const location = await prisma.invLocation.findFirst({ where: { id, companyId, enabled: true } });
    if (!location) throw new InventoryServiceError('Location not found', 404);
    await assertUnused({ companyId, locationId: id }, 'esta ubicación');
    return prisma.invLocation.update({ where: { id }, data: { enabled: false } });
  }

  // ── Conditions ─────────────────────────────────────────────────────────────

  async function listConditions(companyId) {
    assertCompany(companyId);
    // Counts disabled rows too, so a company that removed every condition is not re-seeded.
    if (await prisma.invCondition.count({ where: { companyId } }) === 0) {
      await prisma.invCondition.createMany({
        data: DEFAULT_INVENTORY_CONDITIONS.map((c, index) => ({ companyId, name: c.name, color: c.color, sortOrder: index * 10 })),
        skipDuplicates: true,
      });
    }
    const rows = await prisma.invCondition.findMany({
      where: { companyId, enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { items: { where: { item: { enabled: true } } } } } },
    });
    return rows.map(({ _count, ...row }) => ({ ...row, itemCount: _count?.items ?? 0 }));
  }

  async function createCondition(data, companyId) {
    assertCompany(companyId);
    const { name, description, color } = data;
    if (!String(name ?? '').trim()) throw new InventoryServiceError('Indica el nombre de la condición.', 400);
    return prisma.invCondition.create({ data: { companyId, name: String(name).trim(), description: description ?? null, color: color ?? null } });
  }

  async function updateCondition(id, data, companyId) {
    assertCompany(companyId);
    const existing = await prisma.invCondition.findFirst({ where: { id, companyId, enabled: true } });
    if (!existing) throw new InventoryServiceError('Condición no encontrada.', 404);
    const updateData = {};
    for (const field of ['name', 'description', 'color']) if (data[field] !== undefined) updateData[field] = data[field];
    return prisma.invCondition.update({ where: { id }, data: updateData });
  }

  async function deleteCondition(id, companyId) {
    assertCompany(companyId);
    const condition = await prisma.invCondition.findFirst({ where: { id, companyId, enabled: true } });
    if (!condition) throw new InventoryServiceError('Condición no encontrada.', 404);
    await assertUnused({ companyId, conditions: { some: { conditionId: id } } }, 'esta condición');
    return prisma.invCondition.update({ where: { id }, data: { enabled: false } });
  }

  // ── Custom Fields ──────────────────────────────────────────────────────────

  // categoryId: a type id (its fields + global ones), 'all' (every field —
  // the library the item form searches) or empty (global fields only).
  // On-demand fields are never part of a type's automatic set.
  // Distinct values other items already hold for a field, most used first
  // (the form suggests them so "Sub ubicacion" etc. stay consistent).
  async function listCustomFieldValues(companyId, fieldId, search = '') {
    if (await createInventoryEconomicProjection({ prisma }).mode(companyId) === 'DOCUMENTARY') {
      const field = await prisma.invCustomField.findFirst({ where: { id: fieldId, companyId } });
      if (isEconomicInventoryField(field)) return [];
    }
    assertCompany(companyId);
    const term = String(search ?? '').trim();
    const rows = await prisma.invCustomFieldValue.groupBy({
      by: ['value'],
      where: {
        fieldId,
        field: { companyId },
        item: { enabled: true },
        value: { not: null, ...(term ? { contains: term, mode: 'insensitive' } : {}) },
      },
      _count: { _all: true },
      orderBy: { _count: { value: 'desc' } },
      take: 30,
    });
    return rows.map((row) => row.value).filter((value) => value && String(value).trim() !== '');
  }

  async function listCustomFields(companyId, categoryId) {
    assertCompany(companyId);
    const where = { companyId, enabled: true };
    if (categoryId === 'all') {
      // no type filter
    } else {
      Object.assign(where, typeFieldsWhere(categoryId), { onDemand: false });
    }
    const fields = await prisma.invCustomField.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] });
    return await createInventoryEconomicProjection({ prisma }).mode(companyId) === 'DOCUMENTARY' ? fields.filter(f => !isEconomicInventoryField(f)) : fields;
  }

  async function assertTypesInCompany(categoryIds, companyId) {
    for (const id of categoryIds ?? []) await assertRefInCompany('invCategory', id, companyId, 'El tipo');
  }

  async function createCustomField(data, companyId) {
    assertCompany(companyId);
    const { label, fieldKey, fieldType, options, required, sortOrder, onDemand } = data;
    const categoryIds = categoryIdsOf(data);
    await assertTypesInCompany(categoryIds, companyId);
    const createData = { companyId, label, fieldKey, fieldType };
    // An on-demand field belongs to no type: it is added per item.
    if (onDemand !== undefined) createData.onDemand = Boolean(onDemand);
    if (categoryIds !== undefined) createData.categoryIds = createData.onDemand ? [] : categoryIds;
    if (options !== undefined) createData.options = options;
    if (required !== undefined) createData.required = required;
    if (sortOrder !== undefined) createData.sortOrder = sortOrder;
    return prisma.invCustomField.create({ data: createData });
  }

  async function updateCustomField(id, data, companyId) {
    assertCompany(companyId);
    const existing = await prisma.invCustomField.findFirst({ where: { id, companyId, enabled: true } });
    if (!existing) throw new InventoryServiceError('Custom field not found', 404);
    const { label, fieldKey, fieldType, options, required, sortOrder, onDemand } = data;
    const categoryIds = categoryIdsOf(data);
    await assertTypesInCompany(categoryIds, companyId);
    const updateData = {};
    if (onDemand !== undefined) updateData.onDemand = Boolean(onDemand);
    if (label !== undefined) updateData.label = label;
    if (fieldKey !== undefined) updateData.fieldKey = fieldKey;
    if (fieldType !== undefined) updateData.fieldType = fieldType;
    if (categoryIds !== undefined) updateData.categoryIds = categoryIds;
    if (options !== undefined) updateData.options = options;
    if (required !== undefined) updateData.required = required;
    if (sortOrder !== undefined) updateData.sortOrder = sortOrder;
    if (updateData.onDemand) updateData.categoryIds = [];
    return prisma.invCustomField.update({ where: { id }, data: updateData });
  }

  // Items that carry the field (a value row, even empty: on-demand fields stay on the item's form).
  async function listCustomFieldItems(id, companyId, scope) {
    assertCompany(companyId);
    const rows = await prisma.invCustomFieldValue.findMany({
      where: { fieldId: id, field: { companyId }, item: { companyId, enabled: true, ...(scopeWhere(scope) ?? {}) } },
      select: { itemId: true },
    });
    return rows.map((row) => row.itemId);
  }

  // Bulk add/remove of a field on selected items (Catálogos > Campos > Activos). Adding creates
  // an empty value so the field shows on each item's form; removing deletes the stored value.
  async function setCustomFieldItems(id, { add, remove } = {}, companyId, scope) {
    assertCompany(companyId);
    const field = await prisma.invCustomField.findFirst({ where: { id, companyId, enabled: true }, select: { id: true } });
    if (!field) throw new InventoryServiceError('Campo no encontrado.', 404);
    const ids = (list) => [...new Set((Array.isArray(list) ? list : []).filter((v) => typeof v === 'string'))];
    const [toAdd, toRemove] = [ids(add), ids(remove)];
    if (toAdd.length + toRemove.length > 5000) throw new InventoryServiceError('Selecciona como máximo 5000 activos a la vez.', 400);
    const visible = new Set((await prisma.invItem.findMany({
      where: { id: { in: [...toAdd, ...toRemove] }, companyId, enabled: true, ...(scopeWhere(scope) ?? {}) },
      select: { id: true },
    })).map((row) => row.id));
    const addIds = toAdd.filter((itemId) => visible.has(itemId));
    const removeIds = toRemove.filter((itemId) => visible.has(itemId) && !addIds.includes(itemId));
    const [added, removed] = await prisma.$transaction([
      prisma.invCustomFieldValue.createMany({ data: addIds.map((itemId) => ({ itemId, fieldId: id, value: null })), skipDuplicates: true }),
      prisma.invCustomFieldValue.deleteMany({ where: { fieldId: id, itemId: { in: removeIds } } }),
    ]);
    return { added: added.count, removed: removed.count };
  }

  async function deleteCustomField(id, companyId) {
    assertCompany(companyId);
    const existing = await prisma.invCustomField.findFirst({ where: { id, companyId, enabled: true } });
    if (!existing) throw new InventoryServiceError('Custom field not found', 404);
    return prisma.invCustomField.update({ where: { id }, data: { enabled: false } });
  }

  // Reorder helpers scope every write by companyId (via updateMany) so a
  // payload referencing another company's rows is a silent no-op, never a write.
  async function reorderCatalog(model, companyId, items) {
    assertCompany(companyId);
    if (!Array.isArray(items)) return;
    await prisma.$transaction(
      items
        .filter((entry) => entry && typeof entry.id === 'string')
        .map(({ id, sortOrder }) => prisma[model].updateMany({ where: { id, companyId }, data: { sortOrder: Number(sortOrder) || 0 } })),
    );
  }

  return {
    listCategories, createCategory, updateCategory, deleteCategory,
    listBrands, createBrand, updateBrand, deleteBrand,
    listLocations, createLocation, updateLocation, deleteLocation,
    listConditions, createCondition, updateCondition, deleteCondition,
    listCustomFields, listCustomFieldValues, createCustomField, updateCustomField, deleteCustomField,
    listCustomFieldItems, setCustomFieldItems,
    reorderCategories: (companyId, items) => reorderCatalog('invCategory', companyId, items),
    reorderBrands: (companyId, items) => reorderCatalog('invBrand', companyId, items),
    reorderLocations: (companyId, items) => reorderCatalog('invLocation', companyId, items),
    reorderConditions: (companyId, items) => reorderCatalog('invCondition', companyId, items),
    reorderModels: (companyId, items) => reorderCatalog('invModel', companyId, items),
    reorderCustomFields: (companyId, items) => reorderCatalog('invCustomField', companyId, items),
  };
}
