// apps/api/src/routes/inventory/mirai-actions.js
//
// runly.inventory actions MirAI can propose (spec 2026-09-30-mirai-inventory-
// capability §4): inventory.plan.create wraps the existing intake plan
// (inventory-chat-actions.js, unchanged) exactly as inventory-chat-service.js's
// decide() executed a confirmed plan — same transaction + advisory lock.
// inventory.item.update/delete go through the same inventoryService functions
// the HTTP routes use (routes/inventory/index.js), with the same permissions.
import { z } from 'zod';
import { createInventoryChatActions, INVENTORY_ACTION_TOOLS } from '../inventory-chat-actions.js';
import { createInventoryAccess } from '../inventory-access.js';
import { canWriteArea } from '../inventory-scope.js';
import { createInventoryCatalogService } from '../inventory-catalog-service.js';
import { fieldKey, matchField } from './custom-field-match.js';

const LINK = (id) => `/app/m/runly.inventory/inventory/${id}`;
const KIND_LABEL = { brand: 'Marca', category: 'Tipo', location: 'Ubicacion', model: 'Modelo', customField: 'Campo personalizado', item: 'Equipo' };
const optText = (max) => z.string().trim().max(max).nullable().optional();
function dayKey(value) {
  if (!value) return null;
  // eslint-disable-next-line no-restricted-syntax -- deliberate UTC: @db.Date purchaseDate/warrantyExpiry
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

const updateArgs = z.object({
  itemId: z.string().min(1),
  name: z.string().trim().min(1).max(255).optional(),
  status: z.enum(['available', 'maintenance']).optional(),
  location: optText(120),
  serialNumber: optText(255),
  assetTag: optText(100),
  notes: optText(2000),
  model: z.string().trim().max(255).optional(),
  purchaseDate: z.iso.date().nullable().optional(),
  warrantyExpiry: z.iso.date().nullable().optional(),
  customField: z.object({ field: z.string().trim().min(1).max(100), value: z.string().trim().max(2000).nullable(), create: z.boolean().optional() }).strict().optional(),
}).strict();
const deleteArgs = z.object({ itemId: z.string().min(1) }).strict();

const prepareCreateDef = INVENTORY_ACTION_TOOLS.find((t) => t.function.name === 'inventory_prepare_create').function;

// Identity rows of the record a card is about (marked subject: the card shows them apart from the changes).
// Where the card opens the record (new tab) and what its hover preview loads.
export const itemMeta = (item) => ({ entity: { type: 'inventory_item', id: item.id }, link: LINK(item.id) });
export const itemSubject = (item) => [
  { label: 'Equipo', value: item.name },
  item.serialNumber ? { label: 'Serie', value: item.serialNumber } : null,
  item.assetTag ? { label: 'Número de activo', value: item.assetTag } : null,
  item.model ? { label: 'Modelo', value: item.model } : null,
  item.locationName ? { label: 'Ubicación', value: item.locationName } : null,
].filter(Boolean).map((f) => ({ ...f, subject: true }));

export function createInventoryMiraiActions({ prisma, inventoryService }) {
  const chatActions = createInventoryChatActions({ prisma });
  const catalog = createInventoryCatalogService({ prisma });
  const access = createInventoryAccess({ prisma });
  const scopeOf = (actx) => access.scopeFor({ companyId: actx.companyId, actorId: actx.actorProfileId });
  const READ_ONLY_AREA = 'No tienes permiso de edicion en el area de ese equipo.';

  async function resolveLocation(actx, name) {
    if (!name) return { location: null };
    const matches = await prisma.invLocation.findMany({ where: { companyId: actx.companyId, enabled: true, name: { contains: name, mode: 'insensitive' } }, take: 5, select: { id: true, name: true } });
    const exact = matches.filter((l) => l.name.toLowerCase() === name.toLowerCase());
    const candidates = exact.length ? exact : matches;
    if (candidates.length === 1) return { location: candidates[0] };
    if (!candidates.length) return { error: `No encontre la ubicacion "${name}".` };
    return { error: `Hay varias ubicaciones que coinciden: ${candidates.map((l) => l.name).join(', ')}.` };
  }

  async function loadItem(actx, itemId) {
    try {
      const scope = await scopeOf(actx);
      const item = await inventoryService.getItem(itemId, actx.companyId, scope);
      if (!canWriteArea(scope, item.areaId ?? null)) return { error: READ_ONLY_AREA };
      return { item };
    } catch {
      return { error: 'No encontre ese equipo. Usa inventory_search para obtener su itemId.' };
    }
  }

  // Re-checked at confirm time: the actor may have lost the area since the proposal was prepared.
  async function assertWritable(actx, itemId) {
    const scope = await scopeOf(actx);
    if (scope.all) return;
    const row = await prisma.invItem.findFirst({ where: { id: itemId, companyId: actx.companyId, enabled: true }, select: { areaId: true } });
    if (!row || !canWriteArea(scope, row.areaId)) throw new Error(READ_ONLY_AREA);
  }

  const planCreate = {
    key: 'inventory.plan.create',
    moduleKey: 'runly.inventory',
    operation: 'create',
    label: 'Dar de alta equipos',
    permission: 'inventory.item.read', // per-kind permissions are checked by prepare()/execute() below, like the assistant did.
    description: prepareCreateDef.description,
    parameters: prepareCreateDef.parameters,
    async prepare(args, actx) {
      const scope = { companyId: actx.companyId, actorId: actx.actorProfileId };
      let proposal;
      try {
        proposal = await chatActions.prepare(args, scope);
      } catch (err) {
        return { error: String(err?.message ?? err).slice(0, 300) };
      }
      return {
        input: proposal,
        preview: {
          title: 'Dar de alta equipos',
          fields: proposal.actions.map((a) => ({
            label: KIND_LABEL[a.kind] ?? a.kind,
            value: a.data.name || [a.data.model, a.data.serialNumber].filter(Boolean).join(' / ') || '(sin nombre)',
          })),
        },
      };
    },
    async execute(input, actx) {
      const scope = { companyId: actx.companyId, actorId: actx.actorProfileId, authUserId: actx.actorAuthUserId };
      // Same transaction + advisory-lock call inventory-chat-service.js's decide()
      // used to execute a confirmed plan (chatActions.execute acquires the lock).
      const results = await actx.prisma.$transaction((db) => chatActions.execute(input, scope, db), { timeout: 30000 });
      const created = results.filter((r) => r.kind === 'item');
      return {
        summary: `Creados ${results.length} registro(s)${created.length ? `: ${created.map((r) => r.assetTag || r.name).join(', ')}` : ''}.`,
        results,
        link: '/app/m/runly.inventory',
      };
    },
  };

  const update = {
    key: 'inventory.item.update',
    moduleKey: 'runly.inventory',
    operation: 'update',
    label: 'Editar equipo',
    permission: 'inventory.item.update',
    description: 'Cambia un equipo existente (nombre, estado, ubicacion, serie, numero de activo, notas, modelo, fechas de compra/garantia). Requiere el itemId de inventory_search; envia solo los campos que cambian.',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        name: { type: 'string' },
        status: { type: 'string', enum: ['available', 'maintenance'] },
        location: { type: 'string' },
        serialNumber: { type: 'string' },
        assetTag: { type: 'string' },
        notes: { type: 'string' },
        model: { type: 'string' },
        purchaseDate: { type: 'string', description: 'YYYY-MM-DD' },
        warrantyExpiry: { type: 'string', description: 'YYYY-MM-DD' },
        customField: { type: 'object', description: 'Valor de un campo personalizado: { field: nombre, value, create }. value=null vacia el campo ("elimina el valor"). create=true SOLO si el usuario pide agregar/crear un campo que no existe (requiere permiso de administrar campos).', properties: { field: { type: 'string' }, value: { type: 'string' }, create: { type: 'boolean' } } },
      },
      required: ['itemId'],
    },
    async prepare(args, actx) {
      const parsed = updateArgs.safeParse(args);
      if (!parsed.success) return { error: 'Indica el itemId (de inventory_search) y los campos a cambiar.' };
      const a = parsed.data;
      const found = await loadItem(actx, a.itemId);
      if (found.error) return { error: found.error };
      const { item } = found;
      const data = {};
      const same = []; // what was asked but is already so: reported as such, never as "you indicated no change"
      const fields = itemSubject(item);

      if (a.name !== undefined && a.name !== item.name) { data.name = a.name; fields.push({ label: 'Nombre', before: item.name, value: a.name }); }
      if (a.status !== undefined && a.status !== item.status) { data.status = a.status; fields.push({ label: 'Estado', before: item.status, value: a.status }); }
      if (a.location !== undefined) {
        const loc = await resolveLocation(actx, a.location);
        if (loc.error) return { error: loc.error };
        const newId = loc.location?.id ?? null;
        if (newId !== (item.locationId ?? null)) { data.locationId = newId; fields.push({ label: 'Ubicacion', before: item.locationName ?? '(sin ubicacion)', value: loc.location?.name ?? '(sin ubicacion)' }); }
      }
      if (a.serialNumber !== undefined && (a.serialNumber ?? null) !== (item.serialNumber ?? null)) { data.serialNumber = a.serialNumber ?? null; fields.push({ label: 'Serie', before: item.serialNumber ?? '(vacio)', value: a.serialNumber ?? '(vacio)' }); }
      if (a.assetTag !== undefined && (a.assetTag ?? null) !== (item.assetTag ?? null)) { data.assetTag = a.assetTag ?? null; fields.push({ label: 'Número de activo', before: item.assetTag ?? '(vacio)', value: a.assetTag ?? '(vacio)' }); }
      if (a.notes !== undefined && (a.notes ?? null) !== (item.notes ?? null)) { data.notes = a.notes ?? null; fields.push({ label: 'Notas', before: item.notes ?? '(vacio)', value: a.notes ?? '(vacio)' }); }
      if (a.model !== undefined && a.model !== (item.model ?? '')) { data.model = a.model; fields.push({ label: 'Modelo', before: item.model ?? '(vacio)', value: a.model }); }
      if (a.purchaseDate !== undefined && a.purchaseDate !== dayKey(item.purchaseDate)) { data.purchaseDate = a.purchaseDate; fields.push({ label: 'Compra', before: dayKey(item.purchaseDate) ?? '(vacio)', value: a.purchaseDate ?? '(vacio)' }); }
      if (a.warrantyExpiry !== undefined && a.warrantyExpiry !== dayKey(item.warrantyExpiry)) { data.warrantyExpiry = a.warrantyExpiry; fields.push({ label: 'Garantia', before: dayKey(item.warrantyExpiry) ?? '(vacio)', value: a.warrantyExpiry ?? '(vacio)' }); }

      if (a.customField) {
        const defs = await prisma.invCustomField.findMany({ where: { companyId: actx.companyId, enabled: true }, select: { id: true, label: true, fieldKey: true, fieldType: true, options: true } });
        const m = matchField(defs, a.customField.field);
        let value = a.customField.value?.length ? a.customField.value : null;
        if (m.ambiguous) return { error: `Hay varios campos que coinciden con "${a.customField.field}": ${m.ambiguous.join(', ')}. Dime cual.` };
        if (m.none && value === null) return { error: `No existe el campo personalizado "${a.customField.field}"; no hay valor que quitar.` };
        if (m.none) {
          if (!a.customField.create) return { error: `No existe el campo personalizado "${a.customField.field}". Puedo crearlo si me lo pides (requiere permiso para administrar campos).` };
          if (!actx.isAdmin && !actx.permissionSet?.has?.('inventory.customfield.manage')) return { error: 'No tienes permiso para crear campos personalizados (inventory.customfield.manage).' };
          const label = a.customField.field.replace(/^./, (c) => c.toUpperCase());
          data.newField = { label, fieldKey: fieldKey(label).slice(0, 50) };
          data.newFieldValue = value;
          fields.push({ label: 'Campo nuevo', value: `${label} (texto, se asigna por equipo)` }, { label, before: '(vacio)', value });
        } else {
          const f = m.field;
          if (value === null) { /* clearing: no option or type check */ }
          else if (f.fieldType === 'select') {
            const opts = (f.options ?? []).map((o) => (typeof o === 'string' ? o : o.value));
            const exact = opts.find((o) => fieldKey(o) === fieldKey(value));
            if (!exact) return { error: `"${value}" no es una opcion del campo "${f.label}". Opciones: ${opts.slice(0, 10).join(', ') || '(ninguna)'}.` };
            value = exact;
          } else if (['number', 'boolean', 'date', 'email', 'url'].includes(f.fieldType)) return { error: `El campo "${f.label}" es de tipo ${f.fieldType}; desde aqui solo se asignan campos de texto o de seleccion.` };
          const row = await prisma.invItem.findFirst({ where: { id: item.id, companyId: actx.companyId }, select: { customValues: { select: { fieldId: true, value: true } } } });
          const current = row?.customValues?.find((c) => c.fieldId === f.id)?.value ?? null;
          if (current !== value) { data.customValues = [{ fieldId: f.id, value }]; fields.push({ label: f.label, before: current ?? '(vacio)', value: value ?? '(vacio)' }); }
          else same.push(`«${f.label}» ya es ${value ?? '(vacio)'}`);
        }
      }

      if (!Object.keys(data).length) {
        const given = Object.keys(a).some((k) => k !== 'itemId' && a[k] !== undefined);
        if (same.length || given) return { error: `Sin cambios: ${same.length ? same.join('; ') : 'el equipo ya tiene esos datos'}.` };
        return { error: 'Falta indicar que cambiar: nombre, estado, ubicacion, serie, numero de activo, notas, modelo, fechas o un campo personalizado.' };
      }
      return { input: { itemId: item.id, data }, targetId: item.id, preview: { title: 'Editar equipo', ...itemMeta(item), fields } };
    },
    async execute(input, actx) {
      await assertWritable(actx, input.itemId);
      const { newField, newFieldValue, ...data } = input.data;
      if (newField) {
        // Re-checked at confirm time: another person may have created it since (no duplicates).
        const defs = await prisma.invCustomField.findMany({ where: { companyId: actx.companyId, enabled: true }, select: { id: true, label: true, fieldKey: true } });
        const m = matchField(defs, newField.label);
        if (m.ambiguous) throw new Error('Hay varios campos con ese nombre; revisalo en Inventario.');
        if (!m.field && !actx.isAdmin && !actx.permissionSet?.has?.('inventory.customfield.manage')) throw new Error('Ya no tienes permiso para crear campos personalizados.');
        const def = m.field ?? await catalog.createCustomField({ label: newField.label, fieldKey: newField.fieldKey, fieldType: 'text', onDemand: true }, actx.companyId);
        data.customValues = [{ fieldId: def.id, value: newFieldValue }];
      }
      const item = await inventoryService.updateItem(input.itemId, data, actx.companyId, { actorAuthId: actx.actorAuthUserId ?? null });
      return { id: item.id, summary: `Equipo actualizado: ${item.name}`, link: LINK(item.id) };
    },
  };

  const remove = {
    key: 'inventory.item.delete',
    moduleKey: 'runly.inventory',
    operation: 'delete',
    label: 'Eliminar equipo',
    permission: 'inventory.item.delete',
    description: 'Elimina (da de baja logica) un equipo existente. Requiere el itemId de inventory_search.',
    parameters: { type: 'object', properties: { itemId: { type: 'string' } }, required: ['itemId'] },
    async prepare(args, actx) {
      const parsed = deleteArgs.safeParse(args);
      if (!parsed.success) return { error: 'Indica el itemId (de inventory_search).' };
      const found = await loadItem(actx, parsed.data.itemId);
      if (found.error) return { error: found.error };
      const { item } = found;
      return {
        input: { itemId: item.id },
        targetId: item.id,
        preview: {
          title: 'Eliminar equipo',
          ...itemMeta(item),
          fields: itemSubject(item),
        },
      };
    },
    async execute(input, actx) {
      await assertWritable(actx, input.itemId);
      await inventoryService.deleteItem(input.itemId, actx.companyId);
      return { id: input.itemId, summary: 'Equipo eliminado.' };
    },
  };

  return [planCreate, update, remove];
}
