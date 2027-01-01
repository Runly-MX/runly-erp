import { createInventoryEconomicProjection } from './inventory-economic-projection.js';
// inventory-service.js — business logic layer for runly.inventory module
import { createActivityService } from './activity-service.js';
import { createActivityBridge } from './activity-bridge.js';
import { buildInventoryWhere } from './inventory-query.js';
import { canViewItem, scopeWhere } from './inventory-scope.js';
import { createInventorySearch } from './inventory-search-service.js';
import { InventoryServiceError, assertCompany, createRefGuard } from './inventory-guards.js';
import { createInventoryCatalogService } from './inventory-catalog-service.js';
import { DEFAULT_LISTED_ADMIN_STATUSES } from './inventory-admin-service.js';
import { assertNoActiveDuplicates, cleanIdentifier } from './inventory-identifiers.js';
import { publishDomainEvent } from './domain-events/events.js';
import { FOLIO_MAX, createFolioAllocator, normalizeFolio } from './inventory-folio.js';
import { assignItemTx, returnItemTx } from './inventory-assignment-tx.js';
import { normalizeGeoPoint } from '../lib/geo-point.js';
import { CONDITIONS_INCLUDE, conditionFields, conditionNameOf, conditionIdsInput, assertConditionsInCompany, conditionsWrite } from './inventory-conditions.js';

function geoPointOf(data) {
  try { return normalizeGeoPoint(data.latitude, data.longitude); } catch (err) { throw new InventoryServiceError(err.message, 400); }
}

// Operational statuses a user can set by hand; `assigned` only comes from
// the assign/return flow, bajas from the administrative transitions.
const EDITABLE_STATUSES = new Set(['available', 'maintenance']);
const CREATABLE_ADMIN_STATUSES = new Set(['registered', 'registration_pending']);
// How the company came to own the item (Compras owns the commercial data).
export const ACQUISITION_ORIGINS = ['PURCHASE', 'DONATION', 'TRANSFER', 'LEASE', 'INTERNAL', 'INITIAL_STOCK', 'OTHER'];
const ACQUISITION_ORIGIN_SET = new Set(ACQUISITION_ORIGINS);
// undefined = untouched; blank = OTHER (the column default); unknown value = 400.
export function normalizeAcquisitionOrigin(value) {
  if (value === undefined) return undefined;
  const origin = String(value ?? '').trim().toUpperCase();
  if (!origin) return 'OTHER';
  if (!ACQUISITION_ORIGIN_SET.has(origin)) throw new InventoryServiceError('Origen de adquisición no válido.', 400);
  return origin;
}
const todayDate = () => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); };

export { InventoryServiceError };

function normalizeLimit(limit, fallback = 50, max = 200) {
  const parsed = Number.parseInt(String(limit ?? fallback), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function normalizePage(page) {
  const parsed = Number.parseInt(String(page ?? 1), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return parsed;
}

// Table sort keys -> Prisma orderBy. Relation name columns sort by the related
// row's name; unknown keys fall back to most recently updated first.
const ITEM_SORTS = {
  assetTag: (dir) => ({ assetTag: dir }),
  folio: (dir) => ({ folio: dir }),
  name: (dir) => ({ name: dir }),
  status: (dir) => ({ status: dir }),
  adminStatus: (dir) => ({ adminStatus: dir }),
  model: (dir) => ({ model: dir }),
  serialNumber: (dir) => ({ serialNumber: dir }),
  purchaseDate: (dir) => ({ purchaseDate: { sort: dir, nulls: 'last' } }),
  warrantyExpiry: (dir) => ({ warrantyExpiry: { sort: dir, nulls: 'last' } }),
  createdAt: (dir) => ({ createdAt: dir }),
  updatedAt: (dir) => ({ updatedAt: dir }),
  categoryName: (dir) => ({ category: { name: dir } }),
  brandName: (dir) => ({ brand: { name: dir } }),
  locationName: (dir) => ({ location: { name: dir } }),
  areaName: (dir) => ({ area: { name: dir } }),
  assignedToName: (dir) => [{ assignedTo: { firstName: dir } }, { assignedTo: { lastName: dir } }],
};

// Payload of every inventory.item.* event. Keep in sync with INVENTORY_ITEM_FIELDS in
// packages/module-engine/src/event-catalog.js. Relation names are null when the row was read without includes.
export function itemEventPayload(item) {
  return {
    id: item.id,
    name: item.name ?? null,
    assetTag: item.assetTag ?? null,
    status: item.status ?? null,
    serialNumber: item.serialNumber ?? null,
    categoryId: item.categoryId ?? null,
    categoryName: item.category?.name ?? null,
    brandName: item.brand?.name ?? null,
    locationId: item.locationId ?? null,
    locationName: item.location?.name ?? null,
  };
}

export function itemOrderBy(sortBy, sortDir) {
  const dir = sortDir === 'asc' ? 'asc' : 'desc';
  const build = ITEM_SORTS[sortBy];
  if (!build) return [{ updatedAt: 'desc' }, { createdAt: 'desc' }];
  return [build(dir), { updatedAt: 'desc' }].flat();
}

// Name is optional for users: a blank name is generated from what the item
// is — "Marca Modelo", else "Tipo Modelo"/"Tipo", else "Activo <etiqueta>".
export function buildAutoItemName({ brandName, typeName, model, assetTag }) {
  const clean = (v) => String(v ?? '').trim();
  const modelText = clean(model);
  const brand = clean(brandName);
  const type = clean(typeName);
  // Avoid "Dell Dell XPS" when the model text already starts with the brand.
  const withBrand = brand && modelText.toLocaleLowerCase('es').startsWith(brand.toLocaleLowerCase('es')) ? modelText : [brand, modelText].filter(Boolean).join(' ');
  const name = (brand && modelText ? withBrand : '') || [type, modelText].filter(Boolean).join(' ') || brand || '';
  return (name || `Activo ${clean(assetTag)}`.trim()).slice(0, 255);
}

export function createInventoryService({ prisma, activityBridge, withinTransaction = false }) {
  const economicProjection = createInventoryEconomicProjection({ prisma });
  const inventorySearch = createInventorySearch({ prisma });
  const bridge =
    activityBridge ??
    createActivityBridge({
      prisma,
      activityService: createActivityService({ prisma }),
    });

  const assertRefInCompany = createRefGuard(prisma);
  const folios = createFolioAllocator();

  // Throws when another active item of the company already uses this folio.
  async function assertFolioFree(folio, companyId, excludeId = null) {
    if (folio.length > FOLIO_MAX) throw new InventoryServiceError(`El folio admite hasta ${FOLIO_MAX} caracteres.`, 400);
    const taken = await prisma.invItem.findFirst({
      where: { companyId, folio, enabled: true, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    });
    if (taken) throw new InventoryServiceError(`El folio ${folio} ya existe.`, 409);
  }

  // A manual folio wins (and moves the counter past it); otherwise one is generated.
  async function resolveCreateFolio(data, companyId) {
    const manual = normalizeFolio(data.folio);
    if (!manual) return folios.forItem(prisma, companyId, data);
    await assertFolioFree(manual, companyId);
    await folios.observe(prisma, companyId, manual);
    return manual;
  }

  // Custom field ids from a request that really belong to this company.
  async function companyFieldIds(db, companyId, values) {
    const ids = [...new Set((values ?? []).map((cv) => cv?.fieldId).filter((v) => typeof v === 'string'))];
    if (!ids.length) return new Set();
    const rows = await db.invCustomField.findMany({ where: { id: { in: ids }, companyId }, select: { id: true } });
    return new Set(rows.map((row) => row.id));
  }

  // ── Resolve Supabase auth UUID → UserProfile.id ───────────────────────────
  async function resolveProfileId(authUserId) {
    if (!authUserId) return null;
    const profile = await prisma.userProfile.findFirst({
      where: { authUserId },
      select: { id: true },
    });
    return profile?.id ?? null;
  }

  async function autoItemName({ brandId, categoryId, model, assetTag }) {
    const [brand, type] = await Promise.all([
      brandId ? prisma.invBrand.findFirst({ where: { id: brandId }, select: { name: true } }) : null,
      categoryId ? prisma.invCategory.findFirst({ where: { id: categoryId }, select: { name: true } }) : null,
    ]);
    return buildAutoItemName({ brandName: brand?.name, typeName: type?.name, model, assetTag });
  }

  // ── Items ──────────────────────────────────────────────────────────────────

  async function listItems({
    companyId,
    search,
    // Item ids matched by connected fields (Connections search); OR-ed with
    // the item's own search while every other filter still applies.
    connectionMatchIds = [],
    categoryId,
    brandId,
    locationId,
    status,
    assignedToId,
    unassigned,
    modelId,
    model,
    folio,
    assetTag,
    serialNumber,
    partNumber,
    conditionId,
    adminStatus,
    createdFrom,
    createdTo,
    purchaseFrom,
    purchaseTo,
    labeled,
    link,
    areaId,
    customField,
    mine = null,
    sortBy,
    sortDir,
    page = 1,
    limit = 50,
    scope = null,
  }) {
    assertCompany(companyId);
    const take = normalizeLimit(limit);
    const skip = (normalizePage(page) - 1) * take;

    const term = String(search ?? '').trim();
    // A text search looks through bajas too (their notes and actas are searchable); only the plain list hides them.
    const defaultAdminStatuses = term ? undefined : DEFAULT_LISTED_ADMIN_STATUSES;
    const filters = {
      categoryId, brandId, locationId, conditionId, status, assignedToId, unassigned, modelId, model, folio, assetTag, serialNumber, partNumber, createdFrom, createdTo, purchaseFrom, purchaseTo, labeled, link, areaId, customField, mine: mine ? true : undefined,
      adminStatus: adminStatus === 'all' ? undefined : (adminStatus || defaultAdminStatuses),
    };
    let where;
    let searchIds = null;
    if (term) {
      try {
        searchIds = [...new Set([...(await inventorySearch.searchItemIds(companyId, term)), ...connectionMatchIds])];
      } catch (error) {
        // Search must never fail the list: fall back to the 3-column contains.
        console.warn('[inventory] search failed, using basic search:', error?.code ?? error?.name ?? 'error');
      }
    }
    if (searchIds) where = buildInventoryWhere(companyId, { ...filters, searchIds }, scope, mine);
    else if (term && connectionMatchIds.length) {
      where = { AND: [buildInventoryWhere(companyId, filters, scope, mine), { OR: [buildInventoryWhere(companyId, { ...filters, search }, scope, mine), { id: { in: connectionMatchIds } }] }] };
    } else where = buildInventoryWhere(companyId, { ...filters, search }, scope, mine);

    const [data, total] = await Promise.all([
      prisma.invItem.findMany({
        where,
        include: {
          category: { select: { id: true, name: true, icon: true, color: true } },
          brand: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
          area: { select: { id: true, name: true } },
          ...CONDITIONS_INCLUDE,
          assignedTo: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        },
        orderBy: itemOrderBy(sortBy, sortDir),
        skip,
        take,
      }),
      prisma.invItem.count({ where }),
    ]);

    const covers = await resolveCoverImageFileIds(data.map((item) => item.id));
    const enriched = data.map((item) => ({
      ...item,
      categoryName: item.category?.name ?? null,
      brandName: item.brand?.name ?? null,
      locationName: item.location?.name ?? null,
      areaName: item.areaId ? (item.area?.name ?? null) : 'General',
      ...conditionFields(item),
      assignedToName: item.assignedTo
        ? [item.assignedTo.firstName, item.assignedTo.lastName].filter(Boolean).join(' ')
        : null,
      coverImageFileId: covers.get(item.id) ?? null,
    }));

    return { data: await economicProjection.many(companyId, enriched), total, page: normalizePage(page), limit: take };
  }

  // Resolves the "cover photo" for an inventory item: the file explicitly
  // marked isCover, else the earliest-uploaded image attachment, else null.
  // Only selects mimeType (not the full FileAsset row) to keep this cheap.
  async function resolveCoverImageFileId(itemId) {
    return (await resolveCoverImageFileIds([itemId])).get(itemId) ?? null;
  }

  // One query for a whole page of items (the list used to run one per row).
  async function resolveCoverImageFileIds(itemIds) {
    const covers = new Map();
    if (!itemIds.length) return covers;
    const files = await prisma.invItemFile.findMany({
      where: { itemId: { in: itemIds } },
      select: {
        itemId: true,
        fileAssetId: true,
        isCover: true,
        sortOrder: true,
        createdAt: true,
        fileAsset: { select: { mimeType: true } },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    for (const itemId of itemIds) {
      const own = files.filter((f) => f.itemId === itemId);
      const pick = own.find((f) => f.isCover) ?? own.find((f) => String(f.fileAsset?.mimeType ?? '').startsWith('image/'));
      if (pick) covers.set(itemId, pick.fileAssetId);
    }
    return covers;
  }

  // Same flat shape getItem()/listItems() already expose (relation IDs
  // resolved to names), used to build before/after audit snapshots so
  // activity-bridge.js's computeFieldChanges can diff them into readable
  // field-level changes instead of raw category/brand/location UUIDs.
  function toFlatSnapshot(item) {
    if (!item) return null
    return {
      name: item.name ?? null,
      assetTag: item.assetTag ?? null,
      folio: item.folio ?? null,
      itemType: item.itemType ?? null,
      categoryName: item.category?.name ?? null,
      brandName: item.brand?.name ?? null,
      locationName: item.location?.name ?? null,
      conditionName: conditionNameOf(item),
      areaName: item.areaId ? (item.area?.name ?? null) : 'General',
      model: item.model ?? null,
      serialNumber: item.serialNumber ?? null,
      partNumber: item.partNumber ?? null,
      status: item.status ?? null,
      purchaseDate: item.purchaseDate ?? null,
      purchasePrice: item.purchasePrice != null ? Number(item.purchasePrice) : null,
      vendorName: item.vendorName ?? null,
      invoiceNumber: item.invoiceNumber ?? null,
      acquisitionOrigin: item.acquisitionOrigin ?? 'OTHER',
      receivedAt: item.receivedAt ?? null,
      warrantyExpiry: item.warrantyExpiry ?? null,
      warrantyNotes: item.warrantyNotes ?? null,
      geolocation: item.latitude != null && item.longitude != null ? `${Number(item.latitude)}, ${Number(item.longitude)}` : null,
      notes: item.notes ?? null,
      ...customValueSnapshot(item),
    }
  }

  // One "custom:<label>" key per filled custom field so the audit diff lists
  // added, edited and removed values (the UI shows the part after "custom:").
  function customValueSnapshot(item) {
    const out = {}
    for (const cv of item?.customValues ?? []) {
      const label = cv.field?.label
      if (!label || cv.value == null || String(cv.value).trim() === '') continue
      out[`custom:${label}`] = String(cv.value)
    }
    return out
  }

  const AUDIT_INCLUDE = {
    category: { select: { id: true, name: true } },
    brand: { select: { id: true, name: true } },
    location: { select: { id: true, name: true } },
    ...CONDITIONS_INCLUDE,
    area: { select: { id: true, name: true } },
    customValues: { include: { field: { select: { id: true, label: true } } } },
  }

  // scope (optional): an item outside the caller's areas answers 404, same as a missing one.
  async function getItem(id, companyId, scope = null) {
    assertCompany(companyId);
    const item = await prisma.invItem.findFirst({
      where: { id, companyId, enabled: true },
      include: {
        category: { select: { id: true, name: true, icon: true, color: true, description: true } },
        brand:    { select: { id: true, name: true, website: true } },
        location: { select: { id: true, name: true, address: true } },
        ...CONDITIONS_INCLUDE,
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, employeeCode: true, userProfileId: true },
        },
        createdBy: { select: { id: true, firstName: true, lastName: true } },
        customValues: {
          include: {
            field: { select: { id: true, label: true, fieldKey: true, fieldType: true, options: true, categoryIds: true, onDemand: true } },
          },
        },
        // full file list intentionally omitted here — fetched separately by
        // /items/:id/files; only resolveCoverImageFileId below queries InvItemFile,
        // and only for mimeType/isCover/sortOrder, not the full row.
      },
    });
    if (!item || (scope && !canViewItem(scope, item))) throw new InventoryServiceError('Item not found', 404);
    const coverImageFileId = await resolveCoverImageFileId(id);
    return economicProjection.one(companyId, {
      ...item,
      categoryName: item.category?.name ?? null,
      brandName: item.brand?.name ?? null,
      locationName: item.location?.name ?? null,
      ...conditionFields(item),
      assignedToName: item.assignedTo
        ? ([item.assignedTo.firstName, item.assignedTo.lastName].filter(Boolean).join(' ') || null)
        : null,
      coverImageFileId,
      // Drives the read-only "Datos de compra heredados" detail section.
      hasLegacyPurchaseData: Boolean(item.purchaseDate || item.purchasePrice != null || item.vendorName || item.invoiceNumber),
      // Drives the detail's "Campos personalizados" section.
      hasCustomValues: (item.customValues ?? []).some((cv) => cv.value != null && String(cv.value).trim() !== '' && !(cv.field?.fieldType === 'boolean' && String(cv.value).toLowerCase() === 'false')),
    });
  }

  // afterWrite(tx, item): extra writes that must commit together with the item
  // (connection sections from the item form, spec 2026-10-03-rme3-module-platform-v2 D3).
  async function writeWith(afterWrite, op, forceTransaction = false) {
    if (!afterWrite && !forceTransaction) return op(prisma);
    return prisma.$transaction(async (tx) => {
      const result = await op(tx);
      if (afterWrite) await afterWrite(tx, result);
      return result;
    }, { timeout: 30_000 });
  }

  async function createItem(data, companyId, creatorId, { afterWrite = null, scope = null } = {}) {
    assertCompany(companyId);
    if (!withinTransaction) {
      const afterCommit = [];
      const item = await prisma.$transaction(tx => createItemInTransaction(tx, data, companyId, creatorId, afterCommit, { afterWrite, scope }), { timeout: 30000 });
      for (const publish of afterCommit) { try { await publish(); } catch { /* Realtime remains best effort after the durable audit. */ } }
      return item;
    }
    await prisma.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`inventory-intake:${companyId}`},0))::text`;
    await assertRefInCompany('invCategory', data.categoryId, companyId, 'El tipo');
    await assertRefInCompany('invBrand', data.brandId, companyId, 'La marca');
    await assertRefInCompany('invLocation', data.locationId, companyId, 'La ubicacion');
    const conditionIds = conditionIdsInput(data);
    await assertConditionsInCompany(prisma, conditionIds, companyId);
    await assertRefInCompany('invArea', data.areaId, companyId, 'El area');
    if (data.status !== undefined && data.status !== null && !EDITABLE_STATUSES.has(data.status)) {
      throw new InventoryServiceError('Estado no válido: usa Disponible o Mantenimiento. Las bajas se registran desde la ficha del activo.', 400);
    }
    const adminStatus = data.adminStatus ?? 'registered';
    if (!CREATABLE_ADMIN_STATUSES.has(adminStatus)) throw new InventoryServiceError('Un activo nuevo solo puede registrarse como Alta o Pendiente de alta.', 400);
    const creatorProfileId = await resolveProfileId(creatorId);
    await assertNoActiveDuplicates(prisma, companyId, { assetTag: data.assetTag, serialNumber: data.serialNumber, scope });
    // The asset number is optional and only what the user typed; it is never generated.
    const assetTag = cleanIdentifier(data.assetTag);
    const folio = await resolveCreateFolio(data, companyId);
    const geo = geoPointOf(data);

    const {
      name,
      description,
      categoryId,
      brandId,
      locationId,
      serialNumber,
      model,
      modelId,
      partNumber,
      status,
      purchaseDate,
      purchasePrice,
      vendorName,
      invoiceNumber,
      acquisitionOrigin,
      warrantyExpiry,
      warrantyNotes,
      licenseKey,
      licenseExpiry,
      licenseSeats,
      notes,
      customValues,
    } = data;

    const itemData = {
      companyId,
      assetTag,
      folio,
      name: String(name ?? '').trim() || await autoItemName({ brandId, categoryId, model, assetTag }),
      status: status ?? 'available',
      adminStatus,
      registeredAt: adminStatus === 'registered' ? todayDate() : null,
      createdById: creatorProfileId ?? undefined,
      areaId: data.areaId || null,
    };
    if (description !== undefined) itemData.description = description;
    if (categoryId !== undefined) itemData.categoryId = categoryId;
    if (brandId !== undefined) itemData.brandId = brandId;
    if (locationId !== undefined) itemData.locationId = locationId;
    if (conditionIds?.length) itemData.conditions = conditionsWrite(conditionIds);
    if (serialNumber !== undefined) itemData.serialNumber = serialNumber;
    if (model !== undefined) itemData.model = model;
    if (modelId !== undefined) itemData.modelId = modelId || null;
    if (partNumber !== undefined) itemData.partNumber = partNumber;
    if (purchaseDate !== undefined) itemData.purchaseDate = purchaseDate ? new Date(purchaseDate) : null;
    if (purchasePrice !== undefined) itemData.purchasePrice = purchasePrice;
    if (vendorName !== undefined) itemData.vendorName = vendorName;
    if (invoiceNumber !== undefined) itemData.invoiceNumber = invoiceNumber;
    if (acquisitionOrigin !== undefined) itemData.acquisitionOrigin = normalizeAcquisitionOrigin(acquisitionOrigin);
    if (data.receivedAt !== undefined) itemData.receivedAt = data.receivedAt ? new Date(data.receivedAt) : null;
    if (warrantyExpiry !== undefined) itemData.warrantyExpiry = warrantyExpiry ? new Date(warrantyExpiry) : null;
    if (warrantyNotes !== undefined) itemData.warrantyNotes = warrantyNotes;
    if (licenseKey !== undefined) itemData.licenseKey = licenseKey;
    if (licenseExpiry !== undefined) itemData.licenseExpiry = licenseExpiry ? new Date(licenseExpiry) : null;
    if (licenseSeats !== undefined) itemData.licenseSeats = licenseSeats;
    if (notes !== undefined) itemData.notes = notes;
    if (geo) Object.assign(itemData, geo);

    if (customValues && Array.isArray(customValues) && customValues.length > 0) {
      const created = await prisma.$transaction(async (tx) => {
        const item = await tx.invItem.create({ data: itemData });
        const allowed = await companyFieldIds(tx, companyId, customValues);
        for (const cv of customValues) {
          if (!allowed.has(cv.fieldId)) continue;
          await tx.invCustomFieldValue.create({
            data: { itemId: item.id, fieldId: cv.fieldId, value: cv.value ?? null },
          });
        }
        if (afterWrite) await afterWrite(tx, item);
        return tx.invItem.findFirst({
          where: { id: item.id },
          include: {
            category: { select: { id: true, name: true, icon: true, color: true } },
            brand: { select: { id: true, name: true } },
            location: { select: { id: true, name: true } },
            customValues: { include: { field: { select: { id: true, label: true, fieldKey: true, fieldType: true, options: true, categoryIds: true, onDemand: true } } } },
          },
        });
      });
      await bridge.logAndPublish({
        auditEntry: {
          actorId: creatorProfileId ?? null,
          moduleKey: 'runly.inventory',
          entityType: 'InvItem',
          entityId: created.id,
          action: 'inventory.item.created',
          after: { name: created.name, assetTag: created.assetTag, folio: created.folio ?? null },
        },
        hint: { verb: 'created', label: created.name },
        companyId,
      }).catch(() => {});
      return created;
    }

    const created = await writeWith(afterWrite, (db) => db.invItem.create({
      data: itemData,
      include: {
        category: { select: { id: true, name: true, icon: true, color: true } },
        brand: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
      },
    }));
    await bridge.logAndPublish({
      auditEntry: {
        actorId: creatorProfileId ?? null,
        moduleKey: 'runly.inventory',
        entityType: 'InvItem',
        entityId: created.id,
        action: 'inventory.item.created',
        after: { name: created.name, assetTag: created.assetTag, folio: created.folio ?? null },
      },
      hint: { verb: 'created', label: created.name },
      companyId,
    }).catch(() => {});
    await publishDomainEvent(prisma, { companyId, event: 'inventory.item.created', payload: itemEventPayload(created) });
    return economicProjection.one(companyId, created);
  }

  // Same creation rules, with all reads, folio allocation, writes and outbox
  // inside the caller's transaction. Activity is published only after commit.
  async function createItemInTransaction(tx, data, companyId, creatorId, afterCommit, options = {}) {
    const pending = [];
    const client = new Proxy(tx, { get(target, prop) {
      if (prop === '$transaction') return fn => fn(tx);
      return target[prop];
    } });
    const service = createInventoryService({ prisma: client, withinTransaction: true, activityBridge: {
      logAndPublish: async entry => { pending.push(bridge.prepareAudit?.(entry) ?? entry); },
    } });
    const item = await service.createItem(data, companyId, creatorId, options);
    for (const { auditEntry, hint } of pending) {
      const audit = await tx.auditLog.create({ data: { ...auditEntry, companyId } });
      afterCommit.push(async () => bridge.publishFromAudit?.({ auditEntry: audit, hint, companyId }));
    }
    return item;
  }

  // actorAuthId: the editor's auth user id (audit trail actor).
  async function updateItem(id, data, companyId, { afterWrite = null, actorAuthId = null, scope = null } = {}) {
    assertCompany(companyId);
    if (!withinTransaction) {
      const pending = [], afterCommit = [];
      const updated = await prisma.$transaction(async tx => {
        const client = new Proxy(tx, { get(target, prop) { return prop === '$transaction' ? fn => fn(tx) : target[prop]; } });
        const service = createInventoryService({ prisma: client, withinTransaction: true, activityBridge: { logAndPublish: async entry => { pending.push(bridge.prepareAudit?.(entry) ?? entry); } } });
        const item = await service.updateItem(id, data, companyId, { afterWrite, actorAuthId, scope });
        for (const { auditEntry, hint } of pending) {
          const audit = await tx.auditLog.create({ data: { ...auditEntry, companyId } });
          afterCommit.push(() => bridge.publishFromAudit?.({ auditEntry: audit, hint, companyId }));
        }
        return item;
      }, { timeout: 30000 });
      for (const publish of afterCommit) { try { await publish(); } catch { /* Realtime remains best effort after the durable audit. */ } }
      return updated;
    }
    await prisma.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`inventory-intake:${companyId}`},0))::text`;
    const actorProfileId = await resolveProfileId(actorAuthId);
    const existing = await prisma.invItem.findFirst({
      where: { id, companyId, enabled: true },
      include: AUDIT_INCLUDE,
    });
    if (!existing) throw new InventoryServiceError('Item not found', 404);
    if (existing.adminStatus === 'deregistered') {
      throw new InventoryServiceError('El activo está dado de baja; revierte la baja para editarlo.', 409);
    }
    const expectedAt = data.expectedUpdatedAt == null ? null : new Date(data.expectedUpdatedAt);
    if (expectedAt && Number.isNaN(expectedAt.getTime())) throw new InventoryServiceError('La versión del activo no es válida.', 400);
    const stale = () => new InventoryServiceError('El activo cambió en otra sesión. Recarga sus datos antes de guardar.', 409, 'STALE_ITEM');
    if (expectedAt && expectedAt.getTime() !== new Date(existing.updatedAt).getTime()) throw stale();
    // Optional precondition for callers editing a snapshot. Keep old clients
    // compatible; guarded writes and their readback share one transaction.
    async function updateRecord(db, args) {
      if (!expectedAt) return db.invItem.update(args);
      // updateMany takes no nested writes: conditions go in a second update of the same transaction.
      const { conditions, ...data } = args.data;
      const { count } = await db.invItem.updateMany({
        where: { id, companyId, enabled: true, assetTag: existing.assetTag,
          updatedAt: { gte: expectedAt, lt: new Date(expectedAt.getTime() + 1) } },
        data,
      });
      if (count !== 1) throw stale();
      if (conditions) await db.invItem.update({ where: { id }, data: { conditions } });
      return db.invItem.findFirst({ where: { id, companyId }, include: args.include });
    }
    await assertRefInCompany('invCategory', data.categoryId, companyId, 'El tipo');
    await assertRefInCompany('invBrand', data.brandId, companyId, 'La marca');
    await assertRefInCompany('invLocation', data.locationId, companyId, 'La ubicacion');
    const conditionIds = conditionIdsInput(data);
    await assertConditionsInCompany(prisma, conditionIds, companyId);
    await assertRefInCompany('invArea', data.areaId, companyId, 'El area');

    const {
      name,
      assetTag,
      description,
      categoryId,
      brandId,
      locationId,
      serialNumber,
      model,
      modelId,
      partNumber,
      status,
      purchaseDate,
      purchasePrice,
      vendorName,
      invoiceNumber,
      acquisitionOrigin,
      warrantyExpiry,
      warrantyNotes,
      licenseKey,
      licenseExpiry,
      licenseSeats,
      notes,
      customValues,
      removedCustomFieldIds,
    } = data;

    const serialChanged = serialNumber !== undefined && cleanIdentifier(serialNumber) !== cleanIdentifier(existing.serialNumber);
    const tagChanged = assetTag !== undefined && cleanIdentifier(assetTag) !== cleanIdentifier(existing.assetTag);
    if (serialChanged || tagChanged) {
      await assertNoActiveDuplicates(prisma, companyId, { assetTag: tagChanged ? assetTag : null, serialNumber: serialChanged ? serialNumber : null, excludeId: id, scope });
    }

    // Forms resend the current folio; only a real change is validated. An item
    // without folio (pre-backfill) ignores a blank value.
    let nextFolio;
    if (data.folio !== undefined) {
      const wanted = normalizeFolio(data.folio);
      if (!wanted && existing.folio) throw new InventoryServiceError('El folio no puede quedar vacío.', 400);
      if (wanted && wanted !== existing.folio) {
        await assertFolioFree(wanted, companyId, id);
        nextFolio = wanted;
      }
    }

    const updateData = {};
    if (name !== undefined) {
      updateData.name = String(name ?? '').trim() || await autoItemName({
        brandId: brandId !== undefined ? brandId : existing.brandId,
        categoryId: categoryId !== undefined ? categoryId : existing.categoryId,
        model: model !== undefined ? model : existing.model,
        assetTag: assetTag || existing.assetTag,
      });
    }
    if (assetTag !== undefined) updateData.assetTag = cleanIdentifier(assetTag);
    if (nextFolio) {
      updateData.folio = nextFolio;
      await folios.observe(prisma, companyId, nextFolio);
    }
    if (description !== undefined) updateData.description = description;
    if (categoryId !== undefined) updateData.categoryId = categoryId;
    if (brandId !== undefined) updateData.brandId = brandId;
    if (locationId !== undefined) updateData.locationId = locationId;
    if (serialNumber !== undefined) updateData.serialNumber = serialNumber;
    if (model !== undefined) updateData.model = model;
    if (modelId !== undefined) updateData.modelId = modelId || null;
    if (partNumber !== undefined) updateData.partNumber = partNumber;
    // Forms resend the current status; only a real change is validated.
    if (status !== undefined && status !== existing.status) {
      if (!EDITABLE_STATUSES.has(status)) throw new InventoryServiceError('Estado no válido: usa Disponible o Mantenimiento.', 400);
      if (existing.status === 'assigned') throw new InventoryServiceError('Registra la devolución del activo antes de cambiar su estado.', 409);
      updateData.status = status;
    }
    if (conditionIds !== undefined) updateData.conditions = conditionsWrite(conditionIds, { replace: true });
    if (data.areaId !== undefined) updateData.areaId = data.areaId || null;
    if (purchaseDate !== undefined) updateData.purchaseDate = purchaseDate ? new Date(purchaseDate) : null;
    if (purchasePrice !== undefined) updateData.purchasePrice = purchasePrice;
    if (vendorName !== undefined) updateData.vendorName = vendorName;
    if (invoiceNumber !== undefined) updateData.invoiceNumber = invoiceNumber;
    if (acquisitionOrigin !== undefined) updateData.acquisitionOrigin = normalizeAcquisitionOrigin(acquisitionOrigin);
    if (data.receivedAt !== undefined) updateData.receivedAt = data.receivedAt ? new Date(data.receivedAt) : null;
    if (warrantyExpiry !== undefined) updateData.warrantyExpiry = warrantyExpiry ? new Date(warrantyExpiry) : null;
    if (warrantyNotes !== undefined) updateData.warrantyNotes = warrantyNotes;
    if (licenseKey !== undefined) updateData.licenseKey = licenseKey;
    if (licenseExpiry !== undefined) updateData.licenseExpiry = licenseExpiry ? new Date(licenseExpiry) : null;
    if (licenseSeats !== undefined) updateData.licenseSeats = licenseSeats;
    if (notes !== undefined) updateData.notes = notes;
    const geo = geoPointOf(data);
    if (geo) Object.assign(updateData, geo);

    // Fields detached from this item (form's "Quitar"): drop their values.
    const removedIds = Array.isArray(removedCustomFieldIds) ? removedCustomFieldIds.filter((v) => typeof v === 'string') : [];
    const hasCustomValues = Array.isArray(customValues) && customValues.length > 0;
    if (hasCustomValues || removedIds.length > 0) {
      const result = await prisma.$transaction(async (tx) => {
        await updateRecord(tx, { where: { id }, data: updateData });
        if (removedIds.length > 0) {
          await tx.invCustomFieldValue.deleteMany({ where: { itemId: id, fieldId: { in: removedIds } } });
        }
        const allowed = await companyFieldIds(tx, companyId, hasCustomValues ? customValues : []);
        for (const cv of hasCustomValues ? customValues : []) {
          if (removedIds.includes(cv.fieldId) || !allowed.has(cv.fieldId)) continue;
          await tx.invCustomFieldValue.upsert({
            where: { itemId_fieldId: { itemId: id, fieldId: cv.fieldId } },
            update: { value: cv.value ?? null },
            create: { itemId: id, fieldId: cv.fieldId, value: cv.value ?? null },
          });
        }
        if (afterWrite) await afterWrite(tx, { id });
        return tx.invItem.findFirst({
          where: { id },
          include: {
            category: { select: { id: true, name: true, icon: true, color: true } },
            brand: { select: { id: true, name: true } },
            location: { select: { id: true, name: true } },
            ...CONDITIONS_INCLUDE,
            area: { select: { id: true, name: true } },
            customValues: { include: { field: { select: { id: true, label: true, fieldKey: true, fieldType: true, options: true, categoryIds: true, onDemand: true } } } },
          },
        });
      });
      await bridge.logAndPublish({
        auditEntry: {
          actorId: actorProfileId ?? null,
          moduleKey: 'runly.inventory',
          entityType: 'InvItem',
          entityId: id,
          action: 'inventory.item.updated',
          before: toFlatSnapshot(existing),
          after: toFlatSnapshot(result),
        },
        hint: { verb: 'updated', label: result?.name ?? id },
        companyId,
      }).catch(() => {});
      await publishDomainEvent(prisma, { companyId, event: 'inventory.item.updated', payload: itemEventPayload(result ?? { id }) });
      return economicProjection.one(companyId, { ...result, ...conditionFields(result) });
    }

    const updated = await writeWith(afterWrite, (db) => updateRecord(db, {
      where: { id },
      data: updateData,
      include: {
        category: { select: { id: true, name: true, icon: true, color: true } },
        brand: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
        ...CONDITIONS_INCLUDE,
        area: { select: { id: true, name: true } },
        customValues: { include: { field: { select: { id: true, label: true } } } },
      },
    }), Boolean(expectedAt));
    await bridge.logAndPublish({
      auditEntry: {
        actorId: actorProfileId ?? null,
        moduleKey: 'runly.inventory',
        entityType: 'InvItem',
        entityId: id,
        action: 'inventory.item.updated',
        before: toFlatSnapshot(existing),
        after: toFlatSnapshot(updated),
      },
      hint: { verb: 'updated', label: updated.name ?? id },
      companyId,
    }).catch(() => {});
    await publishDomainEvent(prisma, { companyId, event: 'inventory.item.updated', payload: itemEventPayload(updated) });
    return economicProjection.one(companyId, { ...updated, ...conditionFields(updated) });
  }

  async function deleteItem(id, companyId, actorAuthId = null) {
    assertCompany(companyId);
    const actorProfileId = await resolveProfileId(actorAuthId);
    const existing = await prisma.invItem.findFirst({ where: { id, companyId, enabled: true } });
    if (!existing) throw new InventoryServiceError('Item not found', 404);
    const updated = await prisma.invItem.update({ where: { id }, data: { enabled: false } });
    // Its components become independent items again (a deactivated main item cannot keep them).
    await prisma.invItem.updateMany({ where: { companyId, parentItemId: id }, data: { parentItemId: null } });
    await bridge.logAndPublish({
      auditEntry: {
        actorId: actorProfileId ?? null,
        moduleKey: 'runly.inventory',
        entityType: 'InvItem',
        entityId: id,
        action: 'inventory.item.deleted',
        after: { enabled: false, name: existing.name ?? null },
      },
      hint: { verb: 'deleted', label: existing.name ?? id },
      companyId,
    }).catch(() => {});
    await publishDomainEvent(prisma, { companyId, event: 'inventory.item.deleted', payload: itemEventPayload(existing) });
    return updated;
  }

  // ── Assignments ────────────────────────────────────────────────────────────

  async function assignItem(itemId, employeeId, assignedByAuthId, notes, companyId) {
    assertCompany(companyId);
    const actorProfileId = await resolveProfileId(assignedByAuthId);
    if (!actorProfileId) throw new InventoryServiceError('Usuario no encontrado.', 400);
    const item = await prisma.invItem.findFirst({ where: { id: itemId, companyId, enabled: true } });
    if (!item) throw new InventoryServiceError('Item not found', 404);
    if (item.adminStatus === 'registration_pending') throw new InventoryServiceError('El activo está pendiente de alta; confirma el alta antes de asignarlo.', 409);
    if (item.adminStatus === 'deregistered') throw new InventoryServiceError('El activo está dado de baja y no se puede asignar.', 409);
    await assertRefInCompany('hrEmployee', employeeId, companyId, 'El colaborador');
    const activeAssignment = await prisma.invAssignment.findFirst({ where: { itemId, returnedAt: null } });
    if (activeAssignment) throw new InventoryServiceError('Item is already assigned', 409);

    const result = await prisma.$transaction((tx) => assignItemTx(tx, {
      itemId,
      employeeId,
      assignedById: actorProfileId,
      notes,
      include: {
        category: { select: { id: true, name: true, icon: true, color: true } },
        brand: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
        assignedTo: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
    }));
    await bridge.logAndPublish({
      auditEntry: {
        actorId: actorProfileId ?? null,
        moduleKey: 'runly.inventory',
        entityType: 'InvItem',
        entityId: itemId,
        action: 'inventory.item.assigned',
        after: { employeeId, name: item?.name ?? null },
      },
      hint: { verb: 'assigned', label: item.name ?? itemId },
      companyId,
    }).catch(() => {});
    return result;
  }

  async function returnItem(itemId, assignedById, notes, companyId) {
    assertCompany(companyId);
    const actorProfileId = await resolveProfileId(assignedById);
    const item = await prisma.invItem.findFirst({ where: { id: itemId, companyId, enabled: true } });
    if (!item) throw new InventoryServiceError('Item not found', 404);
    const activeAssignment = await prisma.invAssignment.findFirst({
      where: { itemId, returnedAt: null },
      orderBy: { assignedAt: 'desc' },
    });
    if (!activeAssignment) throw new InventoryServiceError('Item is not currently assigned', 409);

    const result = await prisma.$transaction(async (tx) => (await returnItemTx(tx, {
      assignmentId: activeAssignment.id,
      itemId,
      notes,
      include: {
        category: { select: { id: true, name: true, icon: true, color: true } },
        brand: { select: { id: true, name: true } },
        location: { select: { id: true, name: true } },
      },
    })).item);
    await bridge.logAndPublish({
      auditEntry: {
        actorId: actorProfileId ?? null,
        moduleKey: 'runly.inventory',
        entityType: 'InvItem',
        entityId: itemId,
        action: 'inventory.item.returned',
        after: { status: 'available', name: item?.name ?? null },
      },
      hint: { verb: 'returned', label: item.name ?? itemId },
      companyId,
    }).catch(() => {});
    return result;
  }

  async function getAssignmentHistory(itemId, companyId) {
    assertCompany(companyId);
    const item = await prisma.invItem.findFirst({ where: { id: itemId, companyId, enabled: true } });
    if (!item) throw new InventoryServiceError('Item not found', 404);

    return prisma.invAssignment.findMany({
      where: { itemId },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true, userProfileId: true } },
        assignedBy: { select: { id: true, firstName: true, lastName: true, avatarFileId: true } },
      },
      orderBy: { assignedAt: 'desc' },
    });
  }

  async function listAllAssignments({
    companyId,
    employeeId,
    itemId,
    active,
    page = 1,
    limit = 50,
    scope = null,
  }) {
    assertCompany(companyId);
    const take = normalizeLimit(limit);
    const skip = (normalizePage(page) - 1) * take;

    const where = {
      item: { companyId, enabled: true, ...(scopeWhere(scope) ?? {}) },
    };
    if (employeeId) where.employeeId = employeeId;
    if (itemId) where.itemId = itemId;
    if (active === true || active === 'true') where.returnedAt = null;

    const [data, total] = await Promise.all([
      prisma.invAssignment.findMany({
        where,
        include: {
          item: {
            select: {
              id: true,
              name: true,
              assetTag: true,
              category: { select: { id: true, name: true, icon: true, color: true } },
            },
          },
          employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
          assignedBy: { select: { id: true, firstName: true, lastName: true } },
          // Resguardos that produced / closed this assignment (inv_custody_item.assignment_id).
          custodyItems: { select: { custody: { select: { id: true, folio: true, status: true, kind: true } } } },
        },
        orderBy: { assignedAt: 'desc' },
        skip,
        take,
      }),
      prisma.invAssignment.count({ where }),
    ]);

    return { data, total, page: normalizePage(page), limit: take };
  }

  async function getItemsByEmployee(employeeId, companyId, scope = null) {
    assertCompany(companyId);
    return prisma.invItem.findMany({
      where: { assignedToId: employeeId, companyId, enabled: true, status: 'assigned', ...(scopeWhere(scope) ?? {}) },
      include: {
        category: { select: { id: true, name: true, icon: true, color: true } },
      },
      orderBy: { assignedAt: 'desc' },
    });
  }

  async function listItemFiles(itemId, companyId) {
    assertCompany(companyId);
    const item = await prisma.invItem.findFirst({ where: { id: itemId, companyId, enabled: true }, select: { id: true } });
    if (!item) throw new InventoryServiceError('Item not found', 404);
    return prisma.invItemFile.findMany({
      where: { itemId },
      include: { fileAsset: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true, bucket: true, objectKey: true } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async function addItemFile(itemId, fileAssetId, companyId, label) {
    assertCompany(companyId);
    const item = await prisma.invItem.findFirst({ where: { id: itemId, companyId, enabled: true }, select: { id: true } });
    if (!item) throw new InventoryServiceError('Item not found', 404);
    return prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`inventory-files:${itemId}`}, 0))::text AS locked`;
      const include = { fileAsset: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true } } };
      const previous = await tx.invItemFile.findFirst({ where: { itemId, fileAssetId }, include });
      if (previous) return previous;
      const count = await tx.invItemFile.count({ where: { itemId } });
      if (count >= 20) throw new InventoryServiceError('El equipo admite hasta 20 archivos.', 400);
      // Goes last: after a reorder, 0 would jump to the front.
      return tx.invItemFile.create({ data: { itemId, fileAssetId, label: label ?? null, sortOrder: count }, include });
    });
  }

  async function removeItemFile(itemId, docId, companyId) {
    assertCompany(companyId);
    const item = await prisma.invItem.findFirst({ where: { id: itemId, companyId, enabled: true }, select: { id: true } });
    if (!item) throw new InventoryServiceError('Item not found', 404);
    const row = await prisma.invItemFile.findFirst({ where: { id: docId, itemId } });
    if (!row) throw new InventoryServiceError('File association not found', 404);
    await prisma.invItemFile.delete({ where: { id: docId } });
    return { success: true };
  }

  async function setItemFileCover(itemId, docId, companyId) {
    assertCompany(companyId);
    const item = await prisma.invItem.findFirst({
      where: { id: itemId, companyId, enabled: true },
      select: { id: true },
    });
    if (!item) throw new InventoryServiceError('Item not found', 404);
    return prisma.$transaction(async (tx) => {
      const row = await tx.invItemFile.findFirst({ where: { id: docId, itemId } });
      if (!row) throw new InventoryServiceError('File association not found', 404);
      // Only touch the current cover: every row write fires the per-row company lifecycle trigger (~80 ms).
      await tx.invItemFile.updateMany({ where: { itemId, isCover: true, id: { not: docId } }, data: { isCover: false } });
      return tx.invItemFile.update({ where: { id: docId }, data: { isCover: true } });
    });
  }

  async function reorderItemFiles(itemId, companyId, items) {
    assertCompany(companyId);
    const item = await prisma.invItem.findFirst({
      where: { id: itemId, companyId, enabled: true },
      select: { id: true },
    });
    if (!item) throw new InventoryServiceError('Item not found', 404);
    if (!Array.isArray(items)) return;
    await prisma.$transaction(
      items
        .filter((entry) => entry && typeof entry.id === 'string')
        .map(({ id, sortOrder }) =>
          prisma.invItemFile.updateMany({
            where: { id, itemId },
            data: { sortOrder: Number(sortOrder) || 0 },
          }),
        ),
    );
  }

  return {
    // Items
    listItems,
    getItem,
    createItem,
    createItemInTransaction,
    updateItem,
    deleteItem,
    // Files
    listItemFiles,
    addItemFile,
    removeItemFile,
    setItemFileCover,
    reorderItemFiles,
    // Assignments
    assignItem,
    returnItem,
    getAssignmentHistory,
    listAllAssignments,
    getItemsByEmployee,
    ...createInventoryCatalogService({ prisma }),
  };
}
