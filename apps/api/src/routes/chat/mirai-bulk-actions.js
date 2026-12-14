// MI02-D: one bulk Inventory action proposed from Home over a persisted ResultSet (MI01-C), confirmed by the person on the
// existing proposal card. Reuses ResultSets (frozen selection), inventoryService.updateItem (audit + events per record) and the
// proposal lifecycle. No arbitrary column editing: only status, location, or ONE existing custom field value.
//
// Atomicity (explicit): everything is validated first (selection hash/vigencia, per-record version, area permission); any mismatch
// aborts with NO write. Writes then run record by record through the service (each one audited); if one fails mid-way the proposal
// ends `failed` carrying result {outcome:'partial', applied, failed} so the card never reports total success.
import { z } from 'zod';
import { createInventoryService } from '../../services/inventory-service.js';
import { createInventoryAccess } from '../../services/inventory-access.js';
import { canWriteArea } from '../../services/inventory-scope.js';

export const MAX_BULK = 200;
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const args = z.object({
  resultSetId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  exclude: z.array(z.string().uuid()).max(MAX_BULK).default([]),
  set: z.object({
    status: z.enum(['available', 'maintenance']).optional(),
    location: z.string().trim().min(1).max(120).optional(),
    customField: z.object({ field: z.string().trim().min(1).max(100), value: z.string().trim().min(1).max(2000) }).strict().optional(),
  }).strict().refine((v) => Object.keys(v).length === 1, 'Indica exactamente un cambio: estado, ubicacion o un campo personalizado.'),
  onExisting: z.enum(['skip', 'replace']).default('skip'),
}).strict();

export function createBulkInventoryAction({ prisma, getResultSets }) {
  const inventoryService = createInventoryService({ prisma });
  const access = createInventoryAccess({ prisma });
  const scopeOf = (actx) => access.scopeFor({ companyId: actx.companyId, actorId: actx.actorProfileId });
  const rsCtx = (actx, conversationId) => ({ companyId: actx.companyId, actorProfileId: actx.actorProfileId, actorAuthUserId: actx.actorAuthUserId, conversationId });

  async function resolveField(actx, name, value) {
    const q = norm(name);
    const fields = await prisma.invCustomField.findMany({ where: { companyId: actx.companyId, enabled: true }, select: { id: true, label: true, fieldKey: true, fieldType: true, options: true } });
    const hit = fields.filter((f) => norm(f.label) === q || norm(f.fieldKey) === q);
    if (hit.length !== 1) return { error: hit.length ? `Hay varios campos llamados "${name}".` : `No existe el campo personalizado "${name}". No se crea desde aqui: crealo en Inventario.` };
    const f = hit[0];
    if (f.fieldType === 'select') {
      const opts = (f.options ?? []).map((o) => (typeof o === 'string' ? o : o.value));
      const exact = opts.find((o) => norm(o) === norm(value));
      if (!exact) return { error: `"${value}" no es una opcion del campo "${f.label}". Opciones: ${opts.slice(0, 10).join(', ') || '(ninguna)'}. No se crean opciones desde aqui.` };
      return { field: f, value: exact };
    }
    if (['number', 'boolean', 'date', 'email', 'url'].includes(f.fieldType)) return { error: `El campo "${f.label}" es de tipo ${f.fieldType}; desde aqui solo se asignan campos de texto o de seleccion.` };
    return { field: f, value };
  }

  async function resolveLocation(actx, name) {
    const rows = await prisma.invLocation.findMany({ where: { companyId: actx.companyId, enabled: true, name: { contains: name, mode: 'insensitive' } }, take: 5, select: { id: true, name: true } });
    const exact = rows.filter((l) => norm(l.name) === norm(name));
    const c = exact.length ? exact : rows;
    if (c.length === 1) return { location: c[0] };
    return { error: c.length ? `Hay varias ubicaciones que coinciden: ${c.map((l) => l.name).join(', ')}.` : `No encontre la ubicacion "${name}".` };
  }

  const load = (actx, ids) => prisma.invItem.findMany({ where: { id: { in: ids }, companyId: actx.companyId, enabled: true }, select: { id: true, name: true, assetTag: true, status: true, locationId: true, areaId: true, updatedAt: true, customValues: { select: { fieldId: true, value: true } } } });

  return {
    key: 'inventory.items.bulk_update',
    moduleKey: 'runly.inventory',
    operation: 'update',
    label: 'Cambio masivo de equipos',
    permission: 'inventory.item.update',
    description: 'Cambia el estado, la ubicacion o UN campo personalizado (campo y opcion que ya existen) de los equipos de un resultado guardado (resultSetId de show_query_result). exclude: ids que no deben cambiar. onExisting: skip (default, conserva valores distintos ya capturados) o replace. Maximo 200 equipos. Requiere un resultado completo.',
    parameters: { type: 'object', properties: {
      resultSetId: { type: 'string' }, exclude: { type: 'array', items: { type: 'string' } },
      set: { type: 'object', properties: { status: { type: 'string', enum: ['available', 'maintenance'] }, location: { type: 'string' }, customField: { type: 'object', properties: { field: { type: 'string' }, value: { type: 'string' } } } } },
      onExisting: { type: 'string', enum: ['skip', 'replace'] } }, required: ['resultSetId', 'set'] },

    async prepare(raw, actx) {
      const parsed = args.safeParse(raw);
      if (!parsed.success) return { error: parsed.error.issues[0]?.message?.slice(0, 160) ?? 'Parametros no validos.' };
      const a = parsed.data;
      const conversationId = actx.turn?.conversationId;
      const rs = await getResultSets?.();
      if (!rs || !conversationId) return { error: 'Los cambios masivos necesitan un resultado guardado de esta conversacion.' };
      const ctx = rsCtx(actx, conversationId);
      let frozen, records, header;
      try {
        const base = await rs.describe(ctx, a.resultSetId);
        if (base.sourceModule !== 'runly.inventory' || base.entityType !== 'item') return { error: 'Ese resultado no es de Inventario.' };
        const picked = await rs.select(ctx, a.resultSetId, { exclude: a.exclude });
        header = picked.header;
        const v = await rs.validateSelection(ctx, header.resultSetId);
        frozen = v; records = v.records;
      } catch (err) { return { error: String(err?.message ?? 'No se pudo usar ese resultado.').slice(0, 200) }; }
      if (!records.length) return { error: 'La seleccion quedo vacia.' };
      if (records.length > MAX_BULK) return { error: `Son ${records.length} equipos; el maximo por propuesta es ${MAX_BULK}. Filtra mas el resultado.` };

      const ids = records.map((r) => r.id);
      const items = await load(actx, ids);
      if (items.length !== ids.length) return { error: 'Algunos equipos del resultado ya no existen; vuelve a consultar.' };
      const scope = await scopeOf(actx);
      const set = a.set; let change, label;
      if (set.status) { change = { status: set.status }; label = `Estado: ${set.status === 'maintenance' ? 'Mantenimiento' : 'Disponible'}`; }
      else if (set.location) { const l = await resolveLocation(actx, set.location); if (l.error) return { error: l.error }; change = { locationId: l.location.id }; label = `Ubicacion: ${l.location.name}`; }
      else { const f = await resolveField(actx, set.customField.field, set.customField.value); if (f.error) return { error: f.error }; change = { fieldId: f.field.id, value: f.value }; label = `${f.field.label}: ${f.value}`; }

      const tally = { change: [], already: 0, kept: 0, noArea: 0 };
      for (const it of items) {
        if (!canWriteArea(scope, it.areaId)) { tally.noArea++; continue; }
        if (change.status !== undefined) { it.status === change.status ? tally.already++ : tally.change.push(it); }
        else if (change.locationId !== undefined) { it.locationId === change.locationId ? tally.already++ : tally.change.push(it); }
        else {
          const cur = it.customValues.find((c) => c.fieldId === change.fieldId)?.value ?? null;
          if (cur === change.value) tally.already++;
          else if (cur && a.onExisting === 'skip') tally.kept++;
          else tally.change.push(it);
        }
      }
      if (!tally.change.length) return { error: `Nada que cambiar: ${tally.already} ya cumplen${tally.kept ? `, ${tally.kept} tienen otro valor y se conservan` : ''}${tally.noArea ? `, ${tally.noArea} sin permiso de area` : ''}.` };
      return {
        targetId: header.resultSetId,
        input: { conversationId, resultSetId: header.resultSetId, selectionHash: frozen.selectionHash, change, onExisting: a.onExisting, ids: tally.change.map((i) => i.id), versions: Object.fromEntries(tally.change.map((i) => [i.id, i.updatedAt.toISOString()])) },
        preview: {
          title: 'Cambio masivo de equipos',
          resultSetId: header.resultSetId,
          fields: [
            { label: 'Cambio', value: label },
            { label: 'Seleccionados', value: String(records.length) },
            { label: 'Se modificaran', value: String(tally.change.length) },
            { label: 'Ya cumplen', value: String(tally.already) },
            tally.kept ? { label: 'Con otro valor (se conservan)', value: String(tally.kept) } : null,
            tally.noArea ? { label: 'Sin permiso de area (no se tocan)', value: String(tally.noArea) } : null,
            a.exclude.length ? { label: 'Excluidos', value: String(a.exclude.length) } : null,
            a.onExisting === 'replace' && change.fieldId ? { label: 'Valores existentes', value: 'Se reemplazan' } : null,
          ].filter(Boolean),
        },
      };
    },

    async execute(input, actx) {
      const rs = await getResultSets?.();
      if (!rs) throw new Error('Resultados no disponibles.');
      const v = await rs.validateSelection(rsCtx(actx, input.conversationId), input.resultSetId).catch(() => { throw new Error('La seleccion ya no es valida (vencio o cambio). No se modifico nada; vuelve a pedirlo.'); });
      if (v.selectionHash !== input.selectionHash) throw new Error('La seleccion cambio. No se modifico nada; vuelve a pedirlo.');
      const members = new Set(v.records.map((r) => r.id));
      if (input.ids.some((id) => !members.has(id)) || input.ids.length > MAX_BULK) throw new Error('La propuesta no coincide con la seleccion. No se modifico nada.');
      const scope = await scopeOf(actx);
      const items = await load(actx, input.ids);
      if (items.length !== input.ids.length) throw new Error('Algunos equipos ya no existen. No se modifico nada; vuelve a pedirlo.');
      const stale = items.filter((i) => i.updatedAt.toISOString() !== input.versions[i.id]);
      if (stale.length) throw new Error(`${stale.length} equipo(s) cambiaron despues de preparar la propuesta. No se modifico nada; vuelve a pedirlo.`);
      if (items.some((i) => !canWriteArea(scope, i.areaId))) throw new Error('Ya no tienes permiso de edicion sobre todos los equipos. No se modifico nada.');
      // The frozen selection did its job once applied (it also counts against the conversation's ResultSet quota).
      const release = () => rs.remove(rsCtx(actx, input.conversationId), input.resultSetId).catch(() => null);
      const c = input.change, applied = [], failed = [], labels = new Map(items.map((i) => [i.id, i.name ?? i.assetTag ?? null]));
      for (const id of input.ids) {
        try {
          const data = c.status !== undefined ? { status: c.status } : c.locationId !== undefined ? { locationId: c.locationId } : { customValues: [{ fieldId: c.fieldId, value: c.value }] };
          await inventoryService.updateItem(id, data, actx.companyId, { actorAuthId: actx.actorAuthUserId ?? null });
          applied.push(id);
        } catch (err) { failed.push({ id, label: labels.get(id) ?? null, error: String(err?.message ?? err).slice(0, 120) }); }
      }
      if (failed.length) {
        const e = new Error(`Se modificaron ${applied.length} de ${input.ids.length} equipos; no se modifico ${failed.length === 1 ? '1' : failed.length} (${failed[0].error}).`);
        e.partial = { outcome: 'partial', applied, failed };
        await release();
        throw e;
      }
      await release();
      return { id: input.resultSetId, summary: `Se modificaron ${applied.length} equipos.`, applied: applied.length };
    },
  };
}

// Hooks for the proposal service: a cancelled/superseded proposal frees its frozen selection (it is private to the proposal, so no shared reference
// breaks); an interrupted execution gets evidence of which records already changed (updated_at differs from the version stored at prepare).
export function createBulkLifecycle({ prisma, getResultSets }) {
  return {
    'inventory.items.bulk_update': {
      async onClose(row) {
        const rs = await getResultSets?.(); const id = row.input?.resultSetId;
        if (rs && id) await rs.remove({ companyId: row.company_id, actorProfileId: row.actor_profile_id, conversationId: row.conversation_id }, id);
      },
      async evidence(row) {
        const ids = row.input?.ids ?? [], v = row.input?.versions ?? {};
        if (!ids.length) return null;
        const cur = await prisma.$queryRaw`SELECT id::text AS id, updated_at FROM inv_item WHERE id = ANY(${ids}::uuid[]) AND company_id = ${row.company_id}::uuid`;
        const changed = cur.filter((r) => new Date(r.updated_at).toISOString() !== v[r.id]).length;
        return { selected: ids.length, changedSincePrepare: changed, note: 'Estimado por fecha de modificacion; verifica en Inventario antes de repetir.' };
      },
    },
  };
}

export function addBulkActions(capabilities, deps) {
  const cap = capabilities.find((c) => c.moduleKey === 'runly.inventory');
  if (cap) cap.actions = [...(cap.actions ?? []), createBulkInventoryAction(deps)];
  return capabilities;
}
