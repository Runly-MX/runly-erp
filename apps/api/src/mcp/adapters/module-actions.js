// Declarative actions of installed modules (entities[].actions) for external AI clients.
// Discovery shows only what the identity may run today; running goes prepare -> web approval -> commit.
// The approved content (module, entity, action, exact records, parameters, identity, company) is
// fingerprinted by the domain runtime: if anything changes the approval is void. Execution goes through
// the module's own route (route-loader invokeModule), so the action runner re-checks permissions, record
// conditions, the bulk limit, idempotency and audit exactly as for a person using the interface.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { actionContext, actionFieldTypes, evaluateCondition, validateActionParams } from '@runly/module-engine/browser';
import { createCompanyModuleService } from '../../services/company-module-service.js';
import { insist } from '../config.js';
import { createRecordSets } from '../record-sets.js';
import { fingerprint } from '../domain-runtime.js';
import { defineOperation, createOperationContract, OPERATION_KINDS, FIELD_KINDS } from '../operation-contract.js';

const HARD_LIMIT = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const label = (row) => { for (const key of ['name', 'title', 'folio', 'nombre', 'codigo', 'label']) if (typeof row?.[key] === 'string' && row[key]) return row[key]; return row?.id ?? 'Registro'; };
const executionSummary = data => ({ executionId: data.executionId ?? null, total: data.total, succeeded: data.succeeded, failed: data.failed, message: data.message,
  results: (data.results ?? []).map(({ id, ok, code, message }) => ({ id, ok, ...(code ? { code } : {}), ...(message ? { message } : {}) })) });

export function createModuleActionsAdapter({ prisma, invokeModule }) {
  const recordSets = createRecordSets(prisma);
  async function entities(actx, moduleKey = null) {
    const disabled = await createCompanyModuleService({ prisma }).listDisabledModuleIds(actx.companyId);
    const modules = await prisma.runlyModule.findMany({ where: { enabled: true, status: 'INSTALLED', key: moduleKey ? moduleKey : { startsWith: 'custom.' } }, select: { id: true, key: true, name: true, version: true, updatedAt: true, manifest: true } });
    const active = modules.filter((m) => !disabled.has(m.id) && m.key.startsWith('custom.'));
    if (!active.length) return [];
    const views = await prisma.runlyView.findMany({ where: { moduleKey: { in: active.map((m) => m.key) }, type: 'TABLE', enabled: true }, select: { moduleKey: true, schema: true } });
    return views.filter((v) => v.schema?.entityActions && v.schema?.apiPath && v.schema?.entity).map((v) => {
      const module = active.find(m => m.key === v.moduleKey);
      return { moduleKey: v.moduleKey, moduleName: module?.name, moduleRevision: [module?.version ?? null, module?.updatedAt ?? null, createHash('sha256').update(JSON.stringify(module?.manifest ?? null)).digest('hex')], entity: v.schema.entity, apiPath: v.schema.apiPath };
    });
  }
  const vars = (actx) => {
    const tenant = { companyId: actx.companyId, permissionSet: actx.permissionSet, isAdmin: actx.isAdmin, isCompanyAdmin: actx.isAdmin, activeMembership: actx.memberships.find((m) => m.companyId === actx.companyId) ?? null };
    return { companyId: actx.companyId, tenantContext: tenant, userContext: { profile: actx.profile, memberships: actx.memberships, isAdmin: actx.isAdmin, permissionSet: actx.permissionSet }, userId: actx.profile.id,
      ...(actx.mcpOperationId ? { mcpExecution: { operationId: actx.mcpOperationId, recordFingerprints: actx.mcpRecordFingerprints ?? {} } } : {}) };
  };
  const call = (actx, moduleKey, method, path, body) => invokeModule(moduleKey, { method, path, body, vars: vars(actx), headers: { 'X-Runly-Company-Id': actx.companyId } });
  async function entry(actx, input) {
    const found = (await entities(actx, input.moduleKey)).find((e) => e.entity === input.entity);
    insist(found, 'not_found', 'Ese módulo o entidad no tiene acciones disponibles para esta empresa.', 404);
    return found;
  }
  async function descriptor(actx, e) {
    const res = await call(actx, e.moduleKey, 'GET', `${e.apiPath}/actions`);
    insist(res.status === 200, 'permission_denied', 'No tienes acceso a las acciones de esta entidad.', 403);
    return res.body.data;
  }
  const evaluate = (actx, desc, action, record, selected = 1) => {
    const types = actionFieldTypes(desc.fields ?? [], action.params);
    const context = actionContext({ record, user: { id: actx.profile.id, name: actx.profile.displayName ?? null, isAdmin: actx.isAdmin }, companyId: actx.companyId, params: {}, selectedCount: selected, today: new Date().toLocaleDateString('en-CA') });
    const visible = evaluateCondition(action.visibleWhen, context, types) === true;
    return { visible, enabled: visible && evaluateCondition(action.enabledWhen, context, types) === true };
  };
  const limitOf = (action) => Math.min(action.bulk?.max ?? 50, HARD_LIMIT);
  const executionKey = (input, actx) => actx.mcpOperationId ? `mcp-${createHash('sha256').update(actx.mcpOperationId).digest('hex').slice(0, 40)}` : input.idempotencyKey;
  const business = (desc, key) => { const action = (desc.actions ?? []).find((a) => a.key === key); insist(action && action.kind === 'business', 'not_found', 'La acción no existe o solo se ejecuta en la pantalla.', 404); return action; };

  const queries = [
    {
      name: 'operations_contract', permission: 'core.access', inputSchema: z.strictObject({}),
      async run(_input, actx) { return { version: 1, operations: OPERATION_KINDS, fieldTypes: FIELD_KINDS, registered: operationContract.describe(actx), approval: 'web-session-explicit', exposure: 'declared-domain-services-only', ambiguousOutcome: 'read-receipt-or-reconcile-never-auto-redispatch' }; },
    },
    {
      name: 'module_record_set_create', permission: 'core.access',
      inputSchema: z.strictObject({ moduleKey: z.string().max(120), entity: z.string().max(80), ids: z.array(z.uuid()).min(1).max(100), origin: z.enum(['snapshot', 'explicit', 'interface', 'dynamic']).default('explicit') }),
      async run(input, actx) {
        const e = await entry(actx, input);
        await descriptor(actx, e);
        return recordSets.create(actx.mcpIdentity, input, id => readRecord(actx, e, id));
      },
    },
    {
      name: 'module_record_set_read', permission: 'core.access',
      inputSchema: z.strictObject({ moduleKey: z.string().max(120), entity: z.string().max(80), selectionId: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
      async run(input, actx) {
        const e = await entry(actx, input);
        await descriptor(actx, e);
        return recordSets.read(actx.mcpIdentity, input.selectionId, id => readRecord(actx, e, id), input);
      },
    },
    {
      name: 'module_record_set_release', permission: 'core.access',
      inputSchema: z.strictObject({ selectionId: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
      async run(input, actx) { await recordSets.release(actx.mcpIdentity, input.selectionId); return { released: true }; },
    },
    {
      name: 'module_actions_list', permission: 'core.access',
      definition: { description: 'Acciones declarativas que la identidad puede ejecutar hoy en los módulos propios de la empresa: entidad, parámetros, ubicaciones, límite de registros, confirmación y tipo (negocio).', parameters: { type: 'object', properties: { moduleKey: { type: 'string' } } } },
      async run(args, actx) {
        const rows = [];
        for (const e of await entities(actx, args?.moduleKey ?? null)) {
          const res = await call(actx, e.moduleKey, 'GET', `${e.apiPath}/actions`);
          if (res.status !== 200) continue;
          for (const action of res.body.data.actions ?? []) {
            if (action.kind !== 'business') continue;
            rows.push({ moduleKey: e.moduleKey, entity: e.entity, action: action.key, label: action.label, description: action.description ?? null, placements: action.placements, params: (action.params ?? []).map((p) => ({ key: p.key, label: p.label, type: p.type, required: Boolean(p.required) })),
              maxRecords: limitOf(action), bulk: action.placements?.includes('bulk') ? (action.bulk?.mode ?? 'partial') : null, confirms: Boolean(action.confirm), destructive: Boolean(action.confirm?.destructive) || action.variant === 'destructive', createsRecordsOnly: action.placements?.includes('toolbar') });
          }
        }
        return { total: rows.length, actions: rows.slice(0, 100) };
      },
    },
    {
      name: 'module_action_eligible', permission: 'core.access',
      definition: { description: 'Registros recientes sobre los que la identidad puede ejecutar una acción ahora (condiciones evaluadas con los datos reales). Máximo 100.', parameters: { type: 'object', properties: { moduleKey: { type: 'string' }, entity: { type: 'string' }, action: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['moduleKey', 'entity', 'action'] } },
      async run(args, actx) {
        const e = await entry(actx, args), desc = await descriptor(actx, e), action = business(desc, args.action);
        const res = await call(actx, e.moduleKey, 'GET', `${e.apiPath}?limit=${Math.min(args.limit ?? 50, HARD_LIMIT)}`);
        insist(res.status === 200, 'permission_denied', 'No tienes acceso a estos registros.', 403);
        const eligible = (res.body.data ?? []).filter((row) => { const s = evaluate(actx, desc, action, row); return s.visible && s.enabled; });
        return { total: eligible.length, records: eligible.map((row) => ({ id: row.id, label: label(row) })) };
      },
    },
  ];

  async function readRecord(actx, e, id) {
    const res = await call(actx, e.moduleKey, 'GET', `${e.apiPath}/${id}`);
    insist(res.status === 200 && res.body?.data, 'permission_denied', 'No tienes acceso al registro.', 403);
    return res.body.data;
  }

  async function prepare(input, actx) {
    const e = await entry(actx, input), desc = await descriptor(actx, e), action = business(desc, input.action);
    if (input.selectionId) {
      insist(!input.ids?.length, 'selection_mismatch', 'Usa una selección o ids, no ambos.');
      const selected = await recordSets.read(actx.mcpIdentity, input.selectionId, id => readRecord(actx, e, id), { forWrite: true, moduleKey: input.moduleKey, entity: input.entity });
      input = { ...input, ids: selected.records.map(r => r.id) };
    }
    const toolbar = action.placements?.includes('toolbar') && !input.ids?.length;
    const ids = [...new Set((input.ids ?? []).map((id) => String(id).toLowerCase()))].sort();
    if (ids.some((id) => !UUID.test(id))) return { error: 'Hay identificadores no válidos.' };
    if (ids.length > limitOf(action)) return { error: `Esta acción admite hasta ${limitOf(action)} registros por operación.` };
    if (ids.length > 1 && !action.placements?.includes('bulk')) return { error: 'La acción no admite varios registros.' };
    if (!ids.length && !toolbar) return { error: 'Indica al menos un registro.' };
    const checked = validateActionParams(action.params, input.params ?? {});
    if (!checked.ok) return { error: `Parámetros inválidos: ${(Array.isArray(checked.errors) ? checked.errors : Object.values(checked.errors ?? {})).map((x) => x.message ?? x).join('; ')}`.slice(0, 300) };
    const records = [];
    for (const id of ids) {
      const res = await call(actx, e.moduleKey, 'GET', `${e.apiPath}/${id}`);
      if (res.status !== 200) return { error: 'Un registro no existe o no tienes acceso.' };
      records.push(res.body.data);
    }
    const status = records.map((record) => ({ record, ...evaluate(actx, desc, action, record, records.length) }));
    const eligible = status.filter((s) => s.visible && s.enabled);
    insist(!input.selectionId || eligible.length === records.length, 'selection_stale', 'La acción ya no aplica a toda la selección. Revisa una selección nueva.', 409);
    if (!toolbar && !eligible.length) return { error: 'La acción no aplica a ninguno de los registros indicados.' };
    const eligibleIds = eligible.map((s) => s.record.id).sort();
    const idempotencyKey = `mcp-${createHash('sha256').update(JSON.stringify([actx.companyId, actx.profile.id, e.moduleKey, e.entity, action.key, eligibleIds, Object.keys(checked.values).sort().map((k) => [k, checked.values[k]])])).digest('hex').slice(0, 40)}`;
    return {
      moduleRevision: e.moduleRevision,
      actionDescriptor: action,
      input: { moduleKey: e.moduleKey, entity: e.entity, action: action.key, ids: eligibleIds, params: checked.values, idempotencyKey, recordFingerprints: Object.fromEntries(eligible.map(s => [s.record.id, fingerprint(s.record)])) },
      versions: eligible.map((s) => [s.record.id, s.record.updated_at ?? s.record.updatedAt ?? null]),
      preview: { title: `${action.label}${eligible.length > 1 ? ` (${eligible.length} registros)` : ''}`, fields: [
        { label: 'Módulo', value: e.moduleName ?? e.moduleKey }, { label: 'Entidad', value: e.entity },
        ...eligible.slice(0, 10).map((s, i) => ({ label: i === 0 ? 'Registros' : '', value: label(s.record) })),
        ...(eligible.length > 10 ? [{ label: '', value: `y ${eligible.length - 10} más` }] : []),
        ...(status.length > eligible.length ? [{ label: 'Omitidos', value: `${status.length - eligible.length} no cumplen las condiciones` }] : []),
        ...Object.entries(checked.values).map(([k, v]) => ({ label: `Parámetro ${k}`, value: String(v).slice(0, 200) })),
      ] },
    };
  }

  const actions = [{
    key: 'module_action_run', permission: 'core.access',
    description: 'Ejecuta una acción declarativa de un módulo sobre hasta 100 registros, con la identidad aprobadora. Requiere aprobación en Runly del contenido exacto.',
    inputSchema: z.object({ moduleKey: z.string().min(1).max(120), entity: z.string().min(1).max(80), action: z.string().min(1).max(80), ids: z.array(z.uuid()).max(HARD_LIMIT).optional(), selectionId: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(), params: z.record(z.string().max(60), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])).optional() }).strict(),
    prepare,
    async execute(prepared, actx) {
      actx = { ...actx, mcpRecordFingerprints: prepared.recordFingerprints };
      const e = await entry(actx, prepared);
      const res = await call(actx, e.moduleKey, 'POST', `${e.apiPath}/actions/${prepared.action}`, { ids: prepared.ids, params: prepared.params, idempotencyKey: executionKey(prepared, actx) });
      insist(res.status < 400 || res.body?.data, 'action_failed', res.body?.error ?? 'No se pudo ejecutar la acción.', res.status === 403 ? 403 : 422);
      const data = res.body.data;
      return { ...executionSummary(data), replayed: Boolean(data.replayed) };
    },
  }];

  const operationContract = createOperationContract();
  operationContract.register('runly.core', defineOperation({ key: 'module_action_run', kind: 'domain_action', permission: 'core.access', scope: 'core:write', inputSchema: actions[0].inputSchema, guarantee: 'durable-dispatch', effects: ['Ejecutar únicamente la acción declarada mediante su servicio de dominio.'], prepare, execute: actions[0].execute }));

  return {
    operationContract,
    execution: 'durable-dispatch',
    async authorizeRecovery(input, actx) {
      const e = await entry(actx, input);
      business(await descriptor(actx, e), input.action);
      for (const id of input.ids) {
        const res = await call(actx, e.moduleKey, 'GET', `${e.apiPath}/${id}`);
        insist(res.status === 200, 'permission_denied', 'No tienes acceso al registro de esta operación.', 403);
      }
    },
    async recover(input, actx) {
      const scope = `${actx.companyId}:${actx.profile.id}:${input.entity}:${input.action}:${executionKey(input, actx)}`;
      const row = await prisma.auditLog.findFirst({ where: { moduleKey: input.moduleKey, companyId: actx.companyId, actorId: actx.profile.id, entityType: 'ActionExecution', metadata: { path: ['scope'], equals: scope } }, orderBy: { createdAt: 'desc' } });
      if (row?.metadata?.status !== 'done' || !row.after) return null;
      const data = row.after;
      return { ...executionSummary(data), replayed: true };
    },
    moduleKey: 'runly.core', label: 'Acciones de módulos', queries, actions, sensitive: true,
    effects: ['Ejecutar una acción declarativa de un módulo de la empresa sobre los registros indicados; puede modificar datos, iniciar automatizaciones y emitir eventos. Los permisos y condiciones se revalidan al ejecutar; máximo 100 registros.'],
  };
}
