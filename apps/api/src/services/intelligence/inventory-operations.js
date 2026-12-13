import { z } from 'zod';
import { createInventoryService } from '../inventory-service.js';
import { canWriteArea } from '../inventory-scope.js';
import { createCommentsService } from '../comments-service.js';
import { INVENTORY_WRITE_FIELDS } from './inventory-schema.js';
import { inventoryRevision } from './inventory-selections.js';
import { requireIntelligence as check, contentFingerprint as hash } from './canonical.js';
import { inventoryBulkInput, inventoryCreateInput } from './inventory-contract.js';

const uuid = z.uuid();
const refs = { categoryId: 'invCategory', brandId: 'invBrand', locationId: 'invLocation', areaId: 'invArea', modelId: 'invModel' };
const dates = new Set(['purchaseDate', 'receivedAt', 'warrantyExpiry']);
export function createInventoryOperations({ prisma, metadata, query, selections, sourceReader, evidence, procurement, withinTransaction = false }) {
  // This bridge stores audit in the same DB client. It never sends realtime or
  // external side effects inside the proposal transaction; domain events use outbox.
  const inventory = createInventoryService({ prisma, withinTransaction, activityBridge: { logAndPublish: async ({ auditEntry, companyId }) => prisma.auditLog.create({ data: { ...auditEntry, companyId } }) } });
  async function changes(ctx, requested, record, schema, scope) {
    check(canWriteArea(scope, record ? record.areaId : requested.values.areaId ?? null), 'permission_denied', 'El área del activo no permite edición.', 403);
    check(new Set((requested.custom ?? []).map(f => f.fieldId)).size === (requested.custom ?? []).length, 'invalid_field', 'La propuesta repite una propiedad.');
    const data = {}, before = {};
    for (const [field, value] of Object.entries(requested.values ?? {})) {
      check(INVENTORY_WRITE_FIELDS.includes(field) && schema.standard.some(f => f.key === field), 'invalid_field', 'Campo no editable por este contrato.');
      if (refs[field] && value !== null) {
        uuid.parse(value);
        const key = `${field}:${value}`;
        if (!ctx.references.has(key)) ctx.references.set(key, prisma[refs[field]].findFirst({ where: { id: value, companyId: ctx.companyId, enabled: true } }));
        const row = await ctx.references.get(key);
        check(row, 'invalid_reference', 'Referencia no disponible.', 404);
      }
      if (field === 'areaId') check(canWriteArea(scope, value), 'permission_denied', 'El área de destino no permite edición.', 403);
      if (field === 'status') check(['available', 'maintenance'].includes(value), 'invalid_transition', 'Asignaciones y bajas requieren su acción de dominio.');
      if (dates.has(field) && value !== null) z.iso.date().parse(value);
      if (!refs[field] && value !== null) check(typeof value === 'string' && value.length <= (['description', 'notes'].includes(field) ? 2000 : 255), 'invalid_value', 'Valor de texto no válido.');
      if (field === 'modelId' && value) {
        const m = await ctx.references.get(`modelId:${value}`), brand = requested.values.brandId ?? record?.brandId, category = requested.values.categoryId ?? record?.categoryId;
        check(!brand || !m.brandId || m.brandId === brand, 'invalid_reference', 'El modelo no pertenece a la marca.');
        check(!category || !m.typeId || m.typeId === category, 'invalid_reference', 'El modelo no pertenece al tipo.');
      }
      before[field] = record?.[field] ?? null; data[field] = value;
    }
    const customValues = [];
    for (const update of requested.custom ?? []) {
      const f = schema.custom.find(f => f.id === update.fieldId);
      check(f?.supported && f.writable, 'invalid_field', 'Propiedad no disponible o restringida.', 403);
      check(update.mode === 'replace', 'unsupported_multivalue', 'La propiedad nativa es de un solo valor. Agregar/eliminar multivalores no está disponible.');
      check(!f.categoryIds?.length || f.onDemand || f.categoryIds.includes(data.categoryId ?? record?.categoryId), 'invalid_field', 'La propiedad no aplica al tipo de activo.');
      let value = update.value;
      if (f.required) check(value !== null && String(value).trim() !== '', 'required_field', 'Falta una propiedad obligatoria.');
      if (value !== null) {
        if (f.type === 'number') check(typeof value === 'number' && Number.isFinite(value), 'invalid_value', 'La propiedad requiere un número finito.');
        else if (f.type === 'boolean') check(typeof value === 'boolean', 'invalid_value', 'La propiedad requiere boolean.');
        else check(typeof value === 'string', 'invalid_value', 'La propiedad requiere texto.');
        if (f.type === 'date') z.iso.date().parse(value);
        if (f.type === 'url') check(/^https?:\/\//.test(value), 'invalid_value', 'URL no válida.');
        if (f.type === 'email') z.email().parse(value);
        if (f.type === 'select') check(f.options.some(o => (typeof o === 'string' ? o : o.value) === value), 'invalid_option', 'La opción no pertenece a esta propiedad. No se crearán opciones.');
        value = String(value); check(value.length <= 2000, 'invalid_value', 'La propiedad excede el límite.');
      }
      before[`custom:${f.id}`] = record?.customValues?.find(v => v.fieldId === f.id)?.value ?? null;
      customValues.push({ fieldId: f.id, value });
    }
    if (customValues.length) data.customValues = customValues;
    if (requested.conditions) {
      const wanted = [...new Set(requested.conditions.ids)], current = record?.conditions?.map(r => r.conditionId) ?? [];
      const valid = await prisma.invCondition.count({ where: { companyId: ctx.companyId, enabled: true, id: { in: wanted } } });
      check(valid === wanted.length, 'invalid_reference', 'Condición no disponible.');
      before.conditionIds = current;
      data.conditionIds = requested.conditions.mode === 'replace' ? wanted : requested.conditions.mode === 'add' ? [...new Set([...current, ...wanted])] : current.filter(id => !wanted.includes(id));
    }
    const unchanged = Object.entries(data).every(([key, value]) => key === 'customValues' ? value.every(v => before[`custom:${v.fieldId}`] === v.value) : key === 'conditionIds' ? hash([...value].sort()) === hash([...(before.conditionIds ?? [])].sort()) : String(before[key] ?? '') === String(value ?? ''));
    return { data, before, unchanged: Boolean(record) && unchanged };
  }
  const issue = error => ({ code: error.status === 403 ? 'permission_denied' : error.code ?? 'invalid_row', message: error.status === 403 || error.status === 404 ? 'Registro o referencia no disponible.' : error instanceof z.ZodError ? 'Valor incompatible con el campo.' : error.message });
  function prepared(action, plans, input, extra = {}) {
    const summary = { selected: plans.length, eligible: plans.filter(p => !p.issue && !p.unchanged).length, unchanged: plans.filter(p => p.unchanged).length, invalid: plans.filter(p => p.issue).length };
    return { input: { ...input, action, plans, ...extra }, preview: { title: `Inventarios: ${action} (${plans.length})`, fields: [{ label: 'Seleccionados', value: String(summary.selected) }, { label: 'Cambios elegibles', value: String(summary.eligible) }, { label: 'Sin cambios', value: String(summary.unchanged) }, { label: 'Conflictos/validaciones', value: String(summary.invalid) }, { label: 'Modo', value: input.mode ?? 'atomic' }, { label: 'Revisión', value: 'Abre Datos completos de la propuesta para revisar cada valor antes de aprobar.' }] }, summary };
  }
  async function prepareUpdate(ctx, input) {
    input = inventoryBulkInput.parse(input);
    ctx = { ...ctx, references: new Map() };
    check(ctx.can('inventory.item.update'), 'permission_denied', 'Se requiere edición de Inventarios.', 403);
    const schema = await metadata.schema(ctx), { scope } = await query.base(ctx, true), batch = await selections.batch(ctx, input.selectionId, input.offset, input.limit), plans = [];
    check(batch.records.length > 0, 'empty_batch', 'El lote no contiene registros.');
    for (const selected of batch.records) {
      const row = batch.found.get(selected.id);
      try { plans.push({ id: row.id, revision: selected.revision, ...await changes(ctx, input.changes, row, schema, scope) }); }
      catch (e) { plans.push({ id: row.id, revision: selected.revision, issue: issue(e) }); }
    }
    return prepared('update', plans, { selectionId: input.selectionId, selectionHash: batch.row.payload.selectionHash, offset: input.offset, limit: input.limit, mode: input.mode, nextOffset: batch.nextOffset }, { schemaHash: schema.fingerprint, sourceIds: batch.row.payload.dependencies });
  }
  async function prepareCreate(ctx, input) {
    input = inventoryCreateInput.parse(input);
    ctx = { ...ctx, references: new Map() };
    check(ctx.can('inventory.item.create'), 'permission_denied', 'Se requiere alta de Inventarios.', 403);
    const schema = await metadata.schema(ctx), { scope } = await query.base(ctx), source = input.sourceId ? await sourceReader(ctx, input.sourceId) : null;
    const originals = source?.document.rows ?? input.rows?.map(values => ({ values, rawValues: values, classification: 'provided' }));
    check(originals?.length && originals.length <= 10000, 'invalid_source', 'Extrae una fuente estructurada de hasta 10,000 filas.');
    check(!source || ['done', 'empty'].includes(source.document.state), 'source_incomplete', 'La fuente está incompleta.');
    const selected = originals.slice(input.offset, input.offset + input.limit), plans = [];
    const valuesFor = row => ({ ...input.defaults, ...(input.rows ? row.values : Object.fromEntries(Object.entries(input.mapping).map(([to, from]) => [to, row.values[from]]))) });
    const mapped = selected.map(valuesFor), serials = mapped.map(r => r.serialNumber).filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()), tags = mapped.map(r => r.assetTag).filter(v => typeof v === 'string' && v.trim()).map(v => v.trim());
    const existing = serials.length || tags.length ? await prisma.invItem.findMany({ where: { companyId: ctx.companyId, enabled: true, OR: [...(serials.length ? [{ serialNumber: { in: serials, mode: 'insensitive' } }] : []), ...(tags.length ? [{ assetTag: { in: tags, mode: 'insensitive' } }] : [])] }, select: { serialNumber: true, assetTag: true } }) : [];
    const existingSerials = new Set(existing.map(r => r.serialNumber?.trim().toUpperCase()).filter(Boolean)), existingTags = new Set(existing.map(r => r.assetTag?.trim().toUpperCase()).filter(Boolean));
    const seen = new Set();
    for (const [i, row] of selected.entries()) {
      const values = mapped[i];
      try {
        check(!['approximate', 'inferred'].includes(row.classification) && row.matchType !== 'approximate', 'review_required', 'Un candidato o dato inferido requiere revisión explícita antes de convertirlo en alta.');
        const custom = Object.entries(values).filter(([k]) => k.startsWith('custom:')).map(([k, value]) => {
          const f = schema.custom.find(f => f.id === k.slice(7));
          if (source && f?.type === 'number' && typeof value === 'string' && /^[+-]?[0-9]+([.][0-9]+)?$/.test(value)) value = Number(value);
          if (source && f?.type === 'boolean' && ['true', 'false'].includes(value)) value = value === 'true';
          return { fieldId: k.slice(7), value, mode: 'replace' };
        });
        const standard = Object.fromEntries(Object.entries(values).filter(([k]) => !k.startsWith('custom:')));
        check(standard.name || standard.model || standard.categoryId, 'required_field', 'Indica nombre, modelo o tipo; no se inventarán datos del equipo.');
        const normalized = await changes(ctx, { values: standard, custom }, null, { ...schema, custom: schema.custom.map(f => ({ ...f, writable: f.supported })) }, scope);
        for (const field of schema.custom.filter(f => f.required && !f.onDemand && (!f.categoryIds.length || f.categoryIds.includes(standard.categoryId)))) check(custom.some(c => c.fieldId === field.id && c.value !== null && c.value !== ''), 'required_field', 'Falta una propiedad obligatoria del tipo.');
        const keys = [standard.serialNumber && `serial:${standard.serialNumber.trim().toUpperCase()}`, standard.assetTag && `asset:${standard.assetTag.trim().toUpperCase()}`].filter(Boolean);
        check(keys.every(key => !seen.has(key)), 'duplicate_input', 'Identificador repetido dentro del lote.');
        for (const key of keys) seen.add(key);
        const duplicate = existingSerials.has(standard.serialNumber?.trim().toUpperCase()) || existingTags.has(standard.assetTag?.trim().toUpperCase());
        check(!duplicate, 'duplicate_existing', 'Existe un identificador activo; consulta su alcance autorizado antes de proponer otra alta.', 409);
        plans.push({ index: input.offset + i, data: normalized.data, provenance: { sourceId: input.sourceId ?? null, sourceRevision: source?.revision ?? null, sha256: source?.sha256 ?? null, row: row.provenance ?? { row: input.offset + i + 1 }, original: row.rawValues ?? row.values, classification: row.classification ?? 'extracted' } });
      } catch (e) { plans.push({ index: input.offset + i, issue: issue(e) }); }
    }
    return prepared('create', plans, { mode: input.mode, offset: input.offset, limit: input.limit, nextOffset: input.offset + selected.length < originals.length ? input.offset + selected.length : null }, { schemaHash: schema.fingerprint, sourceIds: input.sourceId ? [input.sourceId] : [] });
  }
  async function lock(ctx, p) {
    // Same ordering for every inventory command and the legacy intake; creation
    // uniqueness, catalog resolution, approved revisions and receipt share tx.
    await prisma.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`inventory-intake:${ctx.companyId}`},0))::text`;
    const ids = p.input.plans.map(p => p.id).filter(Boolean).sort();
    if (ids.length) await prisma.$queryRaw`SELECT id FROM inv_item WHERE company_id=${ctx.companyId}::uuid AND id=ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
    // Metadata is part of the approved fingerprint; locking prevents a change
    // between final validation and effect. All company fields are bounded by schema budgets.
    await prisma.$queryRaw`SELECT id FROM inv_custom_field WHERE company_id=${ctx.companyId}::uuid ORDER BY id FOR SHARE`;
    for (const sourceId of p.input.sourceIds ?? []) { const source = await sourceReader(ctx, sourceId); if (source.fileId) await prisma.$queryRaw`SELECT id FROM file_asset WHERE id=${source.fileId}::uuid FOR SHARE`; }
    for (const fileId of p.input.fileIds ?? []) await prisma.$queryRaw`SELECT id FROM file_asset WHERE id=${fileId}::uuid FOR SHARE`;
  }
  async function prepareAssignment(ctx, input) {
    check(Number.isInteger(input.limit) && input.limit > 0 && input.limit <= 200, 'batch_budget', 'Divide la asignación en lotes de hasta 200.');
    check(ctx.can('inventory.assignment.manage'), 'permission_denied', 'Se requiere asignación de Inventarios.', 403);
    const batch = await selections.batch(ctx, input.selectionId, input.offset, input.limit), { scope } = await query.base(ctx);
    const employee = input.employeeId ? await prisma.hrEmployee.findFirst({ where: { id: input.employeeId, companyId: ctx.companyId, enabled: true }, select: { id: true, firstName: true, lastName: true, updatedAt: true } }) : null;
    check(!input.employeeId || employee, 'invalid_reference', 'Colaborador no disponible.', 404);
    const assignments = await prisma.invAssignment.findMany({ where: { itemId: { in: batch.records.map(r => r.id) }, returnedAt: null }, orderBy: { id: 'asc' } });
    check(batch.records.length > 0, 'empty_batch', 'El lote no contiene registros.');
    const plans = batch.records.map(r => {
      const row = batch.found.get(r.id), active = assignments.filter(a => a.itemId === r.id);
      check(canWriteArea(scope, row.areaId), 'permission_denied', 'El área no permite asignación.', 403);
      check(input.employeeId ? !active.length && !['registration_pending', 'deregistered'].includes(row.adminStatus) : active.length === 1, 'invalid_transition', 'Revisa el estado y la asignación vigente del activo.', 409);
      return { id: r.id, revision: r.revision, before: { assignedToId: row.assignedToId, status: row.status, activeAssignments: active }, employee, notes: input.notes ?? null };
    });
    return prepared(input.employeeId ? 'assign' : 'return', plans, { ...input, mode: 'atomic', nextOffset: batch.nextOffset }, { sourceIds: batch.row.payload.dependencies, schemaHash: (await metadata.schema(ctx)).fingerprint });
  }
  async function execute(ctx, input) {
    check(withinTransaction, 'transaction_required', 'La ejecución requiere el cliente de la transacción aprobada.', 500);
    check(input.plans.length > 0 && input.plans.length <= 200, 'batch_budget', 'Divide la ejecución en lotes de hasta 200.');
    check(input.mode !== 'atomic' || input.plans.every(p => !p.issue), 'invalid_batch', 'El lote atómico contiene validaciones fallidas. Corrige la propuesta.', 409);
    const results = [], scope = (await query.base(ctx)).scope;
    const currentById = new Map((input.action === 'update' ? await selections.rows(ctx, input.plans.map(p => p.id)) : []).map(r => [r.id, r]));
    for (const [i, p] of input.plans.entries()) {
      if (p.issue || p.unchanged) { results.push({ index: p.index ?? i, id: p.id ?? null, status: p.unchanged ? 'unchanged' : 'rejected', ...(p.issue ? { code: p.issue.code } : {}) }); continue; }
      const partial = input.mode === 'partial';
      if (partial) await prisma.$executeRawUnsafe('SAVEPOINT inventory_operation_row');
      try {
        let row;
        if (input.action === 'create') row = await inventory.createItem(p.data, ctx.companyId, ctx.actorAuthUserId, { scope });
        if (input.action === 'update') {
          const current = currentById.get(p.id); check(current && inventoryRevision(current) === p.revision, 'record_changed', 'El registro cambió.', 409);
          row = await inventory.updateItem(p.id, { ...p.data, expectedUpdatedAt: current.updatedAt }, ctx.companyId, { actorAuthId: ctx.actorAuthUserId });
        }
        if (input.action === 'attach') { await inventory.addItemFile(p.id, p.fileId, ctx.companyId, p.label); row = { id: p.id }; }
        if (input.action === 'relate') { await procurement.link(ctx, { ...p, itemId: p.id }); row = { id: p.id }; }
        if (input.action === 'comment') { await createCommentsService({ prisma }).createComment('InvItem', p.id, ctx.actorAuthUserId, p.body, ctx.companyId); row = { id: p.id }; }
        if (input.action === 'assign') { await inventory.assignItem(p.id, p.employee.id, ctx.actorAuthUserId, p.notes, ctx.companyId); row = { id: p.id }; }
        if (input.action === 'return') { await inventory.returnItem(p.id, ctx.actorAuthUserId, p.notes, ctx.companyId); row = { id: p.id }; }
        check(row?.id, 'invalid_operation', 'Operación no disponible.');
        results.push({ index: p.index ?? i, id: row.id, status: 'applied', link: `/app/m/runly.inventory/inventory/${row.id}` });
        if (partial) await prisma.$executeRawUnsafe('RELEASE SAVEPOINT inventory_operation_row');
      } catch (e) {
        if (!partial) throw e;
        await prisma.$executeRawUnsafe('ROLLBACK TO SAVEPOINT inventory_operation_row');
        await prisma.$executeRawUnsafe('RELEASE SAVEPOINT inventory_operation_row');
        results.push({ index: p.index ?? i, id: p.id ?? null, status: 'failed', code: issue(e).code });
      }
    }
    return { action: input.action, total: results.length, applied: results.filter(r => r.status === 'applied').length, unchanged: results.filter(r => r.status === 'unchanged').length, rejected: results.filter(r => ['rejected', 'failed'].includes(r.status)).length, results, selectionId: input.selectionId ?? null, nextOffset: input.nextOffset ?? null };
  }
  return { prepareUpdate, prepareCreate, prepareAssignment, prepared, changes, lock, execute };
}
