import { z } from 'zod';
import { createInventoryMcpCapabilities, rme3McpContract } from './adapters/inventory.js';
import { createCapabilityRegistry } from './registry.js';
import { createDomainRuntime } from './domain-runtime.js';
import { accessFor } from './access.js';
import { createMcpState } from './state.js';
import { insist } from './config.js';
import { parameterSchema } from './contracts.js';
import { createFileImport } from './file-import.js';
import { createMcpActivity } from './activity.js';
import { waitForApproval } from './approval-wait.js';
import { createStudioAccess } from '../routes/studio/studio-access.js';
import { createIntelligenceRuntime } from './intelligence-runtime.js';
import { createInventorySchema } from '../services/intelligence/inventory-schema.js';

export function createMcpCapabilities({ prisma, config, oauth, supabaseAdmin, broadcaster, downloadFile, approvalWaitMs = 0, invokeModule = null }) {
  const inventory = createInventoryMcpCapabilities({ prisma, config, oauth });
  const intelligence = createIntelligenceRuntime({ prisma, config, supabaseAdmin, download: downloadFile });
  const registry = createCapabilityRegistry({ prisma, supabaseAdmin, invokeModule, inventorySourceReader: async (a, sourceId) => {
    const c = await intelligence.context({ authUserId: a.actorAuthUserId, grantId: a.selectionBinding.grantId, scopes: a.readScopes }, a.companyId, { fresh: true });
    const s = await intelligence.load(c, sourceId); return { ...s.source, document: s.document };
  } });
  const runtime = createDomainRuntime({ prisma, config, registry });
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
      const parsed = rme3McpContract.safeParse(row.manifest?.mcp);
      if (parsed.success) modules.push({ moduleKey: row.key, name: row.name, discoveryOnly: true, entities: parsed.data.entities.filter(entity => actx.can(entity.permission)), operations: [] });
    }
    if (name === 'runly_modules_list') return { modules: modules.map(module => ({ ...module, operations: module.operations.map(({ inputSchema, ...operation }) => operation) })) };
    const result = modules.find(module => module.moduleKey === args.moduleKey);
    insist(result, 'not_found', 'Módulo no expuesto a MCP.', 404);
    if (args.capabilityId) {
      insist(result.capabilities?.some(c => c.id === args.capabilityId), 'not_found', 'Capacidad no disponible.', 404);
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
