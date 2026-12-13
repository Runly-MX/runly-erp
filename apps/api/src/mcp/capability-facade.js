import { z } from 'zod';
import { createInventoryMcpCapabilities, rme3McpContract } from './adapters/inventory.js';
import { createCapabilityRegistry } from './registry.js';
import { createDomainRuntime } from './domain-runtime.js';
import { accessFor, liveGrant } from './access.js';
import { createMcpState } from './state.js';
import { insist } from './config.js';
import { parameterSchema } from './contracts.js';
import { createFileImport } from './file-import.js';
import { createMcpActivity } from './activity.js';
import { waitForApproval } from './approval-wait.js';
import { createStudioAccess } from '../routes/studio/studio-access.js';
import { createIntelligenceRuntime } from './intelligence-runtime.js';
import { createInventorySchema } from '../services/intelligence/inventory-schema.js';
import { rme3Context } from './adapters/rme3-intelligence.js';
import { invokeRme3 } from './adapters/rme3-intelligence.js';
import { createCrossDomainIntelligence } from '../services/intelligence/cross-domain.js';

export function createMcpCapabilities({ prisma, config, oauth, supabaseAdmin, broadcaster, downloadFile, approvalWaitMs = 0, invokeModule = null }) {
  const inventory = createInventoryMcpCapabilities({ prisma, config, oauth });
  const planCallbacks = {};
  const intelligence = createIntelligenceRuntime({ prisma, config, supabaseAdmin, download: downloadFile, invokeModule, readServiceQuery: (a, i) => planCallbacks.sourceQuery(a, i) });
  const registry = createCapabilityRegistry({ prisma, supabaseAdmin, invokeModule, planCallbacks, inventorySourceReader: async (a, sourceId) => {
    const c = await intelligence.context({ authUserId: a.actorAuthUserId, grantId: a.selectionBinding.grantId, scopes: a.readScopes }, a.companyId, { fresh: true });
    const s = await intelligence.load(c, sourceId); return { ...s.source, document: s.document };
  } });
  const runtime = createDomainRuntime({ prisma, config, registry });
  const planAuth = a => ({ authUserId: a.actorAuthUserId, grantId: a.selectionBinding.grantId, scopes: a.mcpScopes, resource: config.resource, companyIds: [a.companyId] });
  planCallbacks.authorizeStep = async (a, step) => {
    insist(registry.moduleKeys.includes(`runly.${step.domain}`) && !step.operation.startsWith('operation_plan_'), 'invalid_plan_step', 'El plan solo admite operaciones registradas y no puede invocar otro plan.', 422);
    const adapter = registry.create(`runly.${step.domain}`), definition = (step.kind === 'write' ? adapter.actions : adapter.queries).find(d => (d.key ?? d.name) === step.operation);
    insist(definition, 'invalid_plan_step', 'Operación no registrada.', 422);
    const auth = planAuth(a), grant = await liveGrant(auth, prisma, prisma), scope = `${step.domain}:${step.kind === 'write' ? 'write' : 'read'}`;
    insist(grant && !grant.payload.revoked && grant.payload.resource === config.resource && grant.payload.authUserId === auth.authUserId && grant.payload.companyIds.includes(a.companyId) && grant.payload.scopes.includes(scope) && auth.scopes.includes(scope), 'permission_denied', 'Falta consentimiento de un dominio del plan.', 403);
    const access = accessFor(auth, prisma, prisma), actor = await access.company(auth.authUserId, a.companyId, definition.permission); await access.module(actor, `runly.${step.domain}`);
    insist(!definition.readPermission || actor.can(definition.readPermission), 'permission_denied', 'Falta lectura de una operación del plan.', 403);
    const current = { ...actor, mcpScopes: a.mcpScopes, mcpIdentity: a.selectionBinding };
    await adapter.authorizePlanStep?.(definition, step.resolvedInput ?? step.input, current);
    if (step.proposal && adapter.authorizeReceipt) {
      const kind = adapter.receiptKind ?? 'inventory-receipt', receipt = await createMcpState(prisma).get(kind, `${kind}:${step.proposal.proposalId}`, { expired: true });
      if (receipt) { insist(receipt.payload.authUserId === auth.authUserId && receipt.payload.grantId === auth.grantId && receipt.payload.companyId === a.companyId, 'permission_denied', 'Recibo no autorizado.', 403); await adapter.authorizeReceipt(receipt.payload, current); }
    }
  };
  planCallbacks.prepareStep = async (a, s) => runtime.run(s.domain, 'prepare', { companyId: a.companyId, request: { operation: s.operation, input: s.input } }, planAuth(a));
  planCallbacks.queryStep = async (a, s) => (await runtime.run(s.domain, 'query', { companyId: a.companyId, request: { operation: s.operation, input: s.input } }, planAuth(a))).result;
  planCallbacks.approvalStep = (a, s) => runtime.proposalInfo(a.actorAuthUserId, s.proposal.proposalId);
  const fullStepResult = async (a, s, response) => {
    const result = response.result;
    if (result?.receiptOperation) {
      let page, offset = 0; const rows = [];
      do { page = (await runtime.run(s.domain, 'query', { companyId: a.companyId, request: { operation: result.receiptOperation, input: { operationId: s.proposal.proposalId, offset, limit: 50 } } }, planAuth(a))).result; rows.push(...page.results); offset = page.nextOffset; insist(rows.length <= 200, 'receipt_budget', 'Divide el plan en lotes menores.'); } while (offset != null);
      return { ...page, results: rows, nextOffset: null };
    }
    return result;
  };
  planCallbacks.executeStep = async (a, s) => { const response = await runtime.run(s.domain, 'commit', { companyId: a.companyId, proposalId: s.proposal.proposalId }, planAuth(a)); return { confirmed: response.result?.state !== 'reconciliation_required', result: await fullStepResult(a, s, response) }; };
  planCallbacks.recoverStep = async (a, s) => {
    await planCallbacks.authorizeStep(a, s);
    const state = createMcpState(prisma), proposal = await state.get('proposal', s.proposal.proposalId, { expired: true }), adapter = registry.create(`runly.${s.domain}`);
    const receipt = adapter.receiptKind || adapter.persistentReceipt ? await state.get(adapter.receiptKind ?? 'inventory-receipt', `${adapter.receiptKind ?? 'inventory-receipt'}:${s.proposal.proposalId}`, { expired: true }) : null;
    const durable = await state.get('operation', `operation:${s.proposal.proposalId}`, { expired: true });
    const payload = receipt?.payload ?? durable?.payload ?? proposal?.payload;
    insist(!payload || payload.authUserId === a.actorAuthUserId && payload.grantId === a.selectionBinding.grantId && payload.companyId === a.companyId, 'permission_denied', 'Recibo ajeno.', 403);
    if (!receipt && !proposal?.payload.result && durable?.payload.state !== 'completed') return null;
    // A confirmed receipt is proof that commit cannot redispatch. Never call
    // commit for recovery without this proof, including claims still running.
    const response = await runtime.run(s.domain, 'commit', { companyId: a.companyId, proposalId: s.proposal.proposalId }, planAuth(a));
    return response.result?.state === 'reconciliation_required' ? null : fullStepResult(a, s, response);
  };
  planCallbacks.graph = async (a, input) => {
    const access = accessFor(planAuth(a), prisma, prisma);
    return createCrossDomainIntelligence({ prisma, supabaseAdmin, invoke: (ctx, key, request) => invokeRme3(invokeModule, ctx, key, request),
      sourceReader: async () => { throw new Error('No source required for relation traversal'); },
      readHr: async (ctx, id) => (await runtime.run('hr', 'query', { companyId: ctx.companyId, request: { operation: 'hr_employee_detail', input: { employeeId: id } } }, planAuth(ctx))).result,
    }).graph({ ...a, assertModule: key => access.module(a, key) }, input);
  };
  planCallbacks.sourceQuery = async (a, step) => {
    insist(a.mcpScopes.includes('core:read') && a.can('core.access'), 'insufficient_scope', 'Falta consentimiento y acceso al puente de fuentes.', 403);
    insist(!['core', 'inventory', 'purchases', 'fleet'].includes(step.domain), 'specialized_source_required', 'Este dominio tiene su contrato de fuentes y selecciones propio.');
    await planCallbacks.authorizeStep(a, { ...step, kind: 'query' });
    const definition = registry.create(`runly.${step.domain}`).queries.find(q => q.name === step.operation);
    const schema = definition.inputSchema ?? parameterSchema(definition.definition?.parameters ?? definition.parameters);
    const data = (await runtime.run(step.domain, 'query', { companyId: a.companyId, request: { operation: step.operation, input: schema.parse(step.input) } }, planAuth(a))).result;
    return { data, contractHash: JSON.stringify(z.toJSONSchema(schema, { io: 'input' })) };
  };
  planCallbacks.coverage = async a => {
    const access = accessFor(planAuth(a), prisma, prisma), rows = await access.modules(a), modules = [];
    for (const row of rows) {
      const key = row.key.replace(/^atlas\./, 'runly.');
      if (!registry.moduleKeys.includes(key)) { if (key.startsWith('custom.') && a.mcpScopes.includes('core:read')) modules.push({ moduleKey: key, integration: 'dynamic-rme3', schemaOperation: 'module_schema', perEntityGuaranteesRequired: true }); else modules.push({ moduleKey: key, integration: 'not-exposed', limitations: ['Sin adaptador MCP autorizado; no se anuncia lectura o escritura.'] }); continue; }
      const adapter = registry.create(key), available = await adapter.availableOperations?.(a), allowed = d => a.can(d.permission) && (!d.readPermission || a.can(d.readPermission)) && (!available || available.has(d.key ?? d.name));
      const queries = a.mcpScopes.includes(`${key.slice(6)}:read`) ? adapter.queries.filter(allowed).map(d => d.name) : [], writes = a.mcpScopes.includes(`${key.slice(6)}:write`) ? adapter.actions.filter(allowed).map(d => d.key) : [];
      modules.push({ moduleKey: key, read: queries.length > 0, queries, writes, deepSearch: queries.some(n => n.endsWith('_deep_search')), reconciliation: queries.some(n => n.endsWith('_reconcile')), serviceSource: !['runly.core', 'runly.inventory', 'runly.purchases', 'runly.fleet'].includes(key) && queries.length > 0, sourceRestriction: 'Solo respuestas de consulta autorizadas en forma de array, hasta 200 filas/20 campos escalares; una página incompleta no prueba faltantes.', bulk: writes.some(n => /bulk_|records\./.test(n)), actions: writes.length > 0, guarantee: adapter.execution ?? 'transactional-database', limitations: ['Únicamente operaciones y propiedades del contrato efectivo; no implica CRUD universal de cada entidad.'] });
    }
    return { modules, toolCount: registry.tools.length, universalWrite: false, discovery: 'effective-installed-modules-and-consent' };
  };
  const imports = createFileImport({ prisma, config, supabaseAdmin, download: downloadFile });
  async function discovery(name, args, auth) {
    insist(auth.companyIds.includes(args.companyId), 'company_not_granted', 'Empresa no autorizada.', 403);
    const access = accessFor(auth, prisma, prisma), actx =await access.company(auth.authUserId, args.companyId);
    const rows = await access.modules(actx), modules = [];
    for (const row of rows) {
      if (['runly.inventory', 'atlas.inventory'].includes(row.key)) {
        const modern = registry.tools.filter(t => t.domain === 'inventory' && auth.scopes.includes(t.scope));
        const operations = modern.flatMap(t => t.operations.filter(o => actx.can(o.permission) && (!o.readPermission || actx.can(o.readPermission))).map(o => ({ name: t.name, operation: o.name ?? o.key, mode: t.mode, scope: t.scope, permission: o.permission, approvalPolicy: t.approvalPolicy, inputSchema: z.toJSONSchema(o.inputSchema, { io: 'input' }) })));
        const legacy = await inventory.run('runly_module_schema', { ...args, moduleKey: row.key }, auth);
        const schema = auth.scopes.includes('inventory:read') && actx.can('inventory.item.read') ? await createInventorySchema({ prisma }).schema(actx) : null;
        modules.push({ ...legacy, operations: [...legacy.operations, ...operations], contractVersion: 2,
          entities: schema ? [{ key: 'InvItem', schemaRef: 'runly_inventory_query:inventory_schema', schemaFingerprint: schema.fingerprint, standardFields: schema.standard.length, customFields: schema.custom.length, limits: schema.limits }] : [],
          capabilities: registry.universal.list({ moduleKey: 'runly.inventory', can: actx.can, scopes: auth.scopes }) });
        continue;
      }
      const canonicalKey = row.key.replace(/^atlas\./, 'runly.');
      const tools = registry.tools.filter(tool => tool.moduleKey === canonicalKey && auth.scopes.includes(tool.scope));
      if (registry.moduleKeys.includes(canonicalKey)) {
        const available = await registry.create(canonicalKey).availableOperations?.(actx);
        const operations = tools.flatMap(tool => tool.fileImport ? actx.can('files.assets.create') && actx.can('files.assets.read') ? [{ name: tool.name, operation: 'files.import', description: tool.description, scope: tool.scope, permission: 'files.assets.create', readPermission: 'files.assets.read', approvalPolicy: tool.approvalPolicy, mode: tool.mode, inputSchema: z.toJSONSchema(tool.inputSchema, { io: 'input' }) }] : [] : tool.operations.filter(operation => actx.can(operation.permission) && (!operation.readPermission || actx.can(operation.readPermission)) && (!available || available.has(operation.name ?? operation.key))).map(operation => ({
          name: tool.name, operation: operation.name ?? operation.key, description: operation.definition?.description ?? operation.description ?? operation.label,
          scope: tool.scope, permission: operation.permission, readPermission: operation.readPermission, approvalPolicy: tool.approvalPolicy, mode: tool.mode,
          inputSchema: z.toJSONSchema(tool.mode === 'commit' ? tool.inputSchema : operation.inputSchema ?? parameterSchema(operation.definition?.parameters ?? operation.parameters), { io: 'input' }),
        })));
        if (operations.length) modules.push({ moduleKey: row.key, name: row.name, operations, contractVersion: 1,
          capabilities: registry.universal.list({ moduleKey: canonicalKey, can: actx.can, scopes: auth.scopes, available }) });
        continue;
      }
      if (row.key.startsWith('custom.') && auth.scopes.includes('core:read')) {
        const entities = await registry.create('runly.core').rme3.schema(rme3Context({ ...actx, mcpScopes: auth.scopes }), { moduleKey: row.key });
        if (entities.total) { const executable = actx.can('core.access'); modules.push({ moduleKey: row.key, name: row.name, contractVersion: 3, discoveryOnly: !executable, entities: entities.entities,
          capabilities: entities.entities.map(e => ({ id: `rme3:${row.key}:${e.entity}`, moduleKey: row.key, entity: e.entity, contractHash: e.revision, permission: e.permissions.read, effectivePermission: true, operations: e.operations, guarantee: e.guarantee })),
          operations: executable ? [{ name: 'runly_core_query', operation: 'module_deep_search', scope: 'core:read' }, ...(auth.scopes.includes('core:write') && entities.entities.some(e => Object.entries(e.operations).some(([k, v]) => k !== 'read' && v)) ? [{ name: 'runly_core_prepare', operation: 'module_records', scope: 'core:write', approvalPolicy: 'web-session-explicit' }] : [])] : [] }); continue; }
      }
      const parsed = rme3McpContract.safeParse(row.manifest?.mcp);
      if (parsed.success) modules.push({ moduleKey: row.key, name: row.name, discoveryOnly: true, entities: parsed.data.entities.filter(entity => actx.can(entity.permission)), operations: [] });
    }
    if (name === 'runly_modules_list') return { modules: modules.map(module => ({ ...module, operations: module.operations.map(({ inputSchema, ...operation }) => operation) })) };
    const result = modules.find(module => module.moduleKey === args.moduleKey);
    insist(result, 'not_found', 'Módulo no expuesto a MCP.', 404);
    if (args.capabilityId) {
      insist(result.capabilities?.some(c => c.id === args.capabilityId), 'not_found', 'Capacidad no disponible.', 404);
      if (result.contractVersion === 3) { const capability = result.capabilities.find(c => c.id === args.capabilityId); return { ...result, entities: result.entities.filter(e => e.entity === capability.entity), capabilities: [capability] }; }
      const capability = registry.universal.list({ moduleKey: args.moduleKey.replace(/^atlas\./, 'runly.'), can: actx.can, scopes: auth.scopes, detail: true }).find(c => c.id === args.capabilityId);
      return { ...result, operations: result.operations.filter(o => (o.operation ?? o.name) === capability.operation), capabilities: [capability] };
    }
    return result;
  }
  async function run(name, args, auth) {
    const tool = registry.tools.find(tool => tool.name === name);
    insist(tool, 'not_found', 'Herramienta no disponible.', 404);
    if (tool.intelligence) return intelligence.run(name, args, auth);
    if (name.endsWith('_commit')) {
      const state = createMcpState(prisma);
      await waitForApproval(id => state.get('proposal', id), args?.proposalId, auth, { waitMs: approvalWaitMs });
    }
    if (tool.fileImport) return imports[tool.fileImport](args, auth);
    if (tool?.domain) {
      const result=await runtime.run(tool.domain, tool.mode, args, auth);
      // Publish only AFTER the MCP transaction committed. Do not inject a
      // broadcaster into adapters running inside the serializable transaction.
      if(tool.domain==='studio'&&tool.mode==='commit'&&['studio_update_design','studio_apply_changes'].includes(result.operation)&&broadcaster){
        await broadcaster.broadcastToChannel(`studio:design:${result.result.id}`,'changed',{designId:result.result.id,revision:result.result.revision},{authorize:async()=>{
          try{const a=await accessFor(auth,prisma,prisma).company(auth.authUserId,args.companyId);await createStudioAccess({prisma}).get(args.companyId,a.actorProfileId,result.result.id);return true}catch{return false}
        }}).catch(()=>{});
      }
      return result;
    }
    if (name === 'runly_modules_list' || name === 'runly_module_schema') return discovery(name, args, auth);
    return inventory.run(name, args, auth);
  }
  async function handler(method, authUserId, id, ...args) {
    const row = await createMcpState(prisma).get('proposal', id);
    return (row?.payload.version === 3 ? imports : row?.payload.version === 2 ? runtime : inventory)[method](authUserId, id, ...args);
  }
  async function approve(user, id, approved, acknowledgeSensitive) {
    const store = createMcpState(prisma), proposal = (await store.get('proposal', id))?.payload;
    const result = await handler('approve', user, id, approved, acknowledgeSensitive);
    if (proposal?.authUserId === user) {
      const grant = proposal.grantId ? (await store.get('grant', proposal.grantId, { expired: true }))?.payload : null;
      await createMcpActivity(prisma).record({ type: 'approval', authUserId: user, grantId: proposal.grantId, clientName: grant?.clientName, moduleKey: proposal.moduleKey ?? null, operation: proposal.operation, companyId: proposal.companyId, status: approved ? 'approved' : 'rejected' });
    }
    return result;
  }
  return { run, tools: registry.tools, proposalInfo: (user, id) => handler('proposalInfo', user, id), approve };
}
