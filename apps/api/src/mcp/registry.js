import { z } from 'zod';
import { companyInput, operationRequest, resultSchema, proposalSchema, parameterSchema } from './contracts.js';
import { createHrAdapter } from './adapters/hr.js';
import { createFleetAdapter } from './adapters/fleet.js';
import { createNotesAdapter } from './adapters/notes.js';
import { createPfmAdapter } from './adapters/pfm.js';
import { createLedgerAdapter } from './adapters/ledger.js';
import { createProjectsAdapter } from './adapters/projects.js';
import { createCalendarAdapter } from './adapters/calendar.js';
import { insist } from './config.js';
import { inventoryDescriptors, toolOutputFor } from './adapters/inventory.js';
import { createContactsAdapter } from './adapters/contacts.js';
import { createPurchasesAdapter } from './adapters/purchases.js';
import { createCanvasAdapter } from './adapters/canvas.js';
import { createAttendanceAdapter } from './adapters/attendance.js';
import { createFilesAdapter, createIdentityAdapter, createActivityAdapter, createChatAdapter } from './adapters/readonly.js';
import { fileImportTools } from './file-import.js';
import { createWebsiteAdapter } from './adapters/website.js';
import { createCatalogAdapter } from './adapters/catalog.js';
import { createLmsAdapter } from './adapters/lms.js';
import { createAutomationsAdapter } from './adapters/automations.js';
import { createDocumentsAdapter } from './adapters/documents.js';
import { createStudioAdapter } from './adapters/studio.js';
import { createModuleActionsAdapter } from './adapters/module-actions.js';
import { withRme3Intelligence } from './adapters/rme3-intelligence.js';
import { withOperationPlans } from './adapters/operation-plans.js';
import { createUniversalRegistry } from '../services/intelligence/capability-registry.js';
import { createHomeSources } from '../services/home-query/sources/index.js';
import { annotateTransportCatalog, declareHomeCapabilities } from '../services/intelligence/capability-catalog.js';
import { intelligenceTools } from './intelligence-tools.js';
import { createInventoryOperationsAdapter } from './adapters/inventory-operations.js';

const factories = new Map(Object.entries({ hr: createHrAdapter, fleet: createFleetAdapter, notes: createNotesAdapter, pfm: createPfmAdapter, ledger: createLedgerAdapter, projects: createProjectsAdapter, calendar: createCalendarAdapter,
  contacts: createContactsAdapter, purchases: createPurchasesAdapter, canvas: createCanvasAdapter, attendance: createAttendanceAdapter, files: createFilesAdapter, documents: createDocumentsAdapter, identity: createIdentityAdapter, activity: createActivityAdapter, chat: createChatAdapter, website: createWebsiteAdapter, catalog: createCatalogAdapter, lms: createLmsAdapter,
  studio: createStudioAdapter, core: createModuleActionsAdapter, inventory: createInventoryOperationsAdapter,
}).map(([domain, factory]) => [`runly.${domain}`, factory]));
export const MCP_DOMAINS = [...factories.keys()].map(key => key.slice(6));

export function createCapabilityRegistry({ prisma, supabaseAdmin = null, invokeModule = null, inventorySourceReader = null, planCallbacks = {} }) {
  function create(moduleKey, db = prisma) {
    const factory = factories.get(moduleKey);
    insist(factory, 'not_found', 'Módulo no disponible.', 404);
    const dependencies = { prisma: db, supabaseAdmin, invokeModule, inventorySourceReader, planCallbacks, withinTransaction: db !== prisma };
    const initial = factory(dependencies);
    const adapter = moduleKey === 'runly.core' ? withOperationPlans(withRme3Intelligence(initial, dependencies), dependencies) : initial;
    // Every write-capable domain must decide explicitly whether its proposals
    // need the extra sensitive confirmation; a missing declaration is a bug.
    insist(!adapter.actions.length || typeof adapter.sensitive === 'boolean' || typeof adapter.sensitive === 'function', 'invalid_adapter', `${moduleKey} debe declarar sensitive.`, 500);
    adapter.actions =adapter.actions.map(action => ({ ...action, readPermission: action.readPermission ?? (moduleKey === 'runly.canvas' ? 'canvas.view' : action.key.startsWith('pfm.budget.') ? 'pfm.wallets.read' : action.permission.replace(/\.(create|update)$/, '.read')) }));
    return adapter;
  }
  const adapters = [...factories.keys()].map(key => create(key));
  const legacy = [
    ['runly_whoami', 'Identidad de la conexión', {}, 'runly:read'],
    ['runly_companies_list', 'Empresas autorizadas', {}, 'runly:read'],
    ['runly_modules_list', 'Capacidades ejecutables de los módulos autorizados', companyInput, 'runly:read'],
    ['runly_module_schema', 'Contrato de capacidades de un módulo; capabilityId selecciona un contrato detallado', { ...companyInput, moduleKey: z.string().min(1).max(120), capabilityId: z.string().min(1).max(240).optional() }, 'runly:read'],
    ...inventoryDescriptors(),
  ].map(([name, description, shape, scope]) => ({ name, description, scope, moduleKey: name.startsWith('runly_inventory_') ? 'runly.inventory' : null,
    inputSchema: z.object(shape).strict(), outputSchema: toolOutputFor(name),
    permission: name.startsWith('runly_inventory_') ? name.includes('_create_') ? 'inventory.item.create' : name.includes('_update_') ? 'inventory.item.update' : 'inventory.item.read' : null,
    operations: [], approvalPolicy: name.endsWith('_prepare') || name.endsWith('_commit') ? 'web-session-explicit' : 'none',
    annotations: { readOnlyHint: !name.endsWith('_commit') && !name.endsWith('_prepare'), destructiveHint: name.includes('_update_commit'), idempotentHint: !name.endsWith('_prepare'), openWorldHint: false },
  }));
  const tools = [...legacy, ...fileImportTools, ...intelligenceTools(), ...adapters.flatMap(adapter => {
    const domain = adapter.moduleKey.slice(6);
    return (adapter.actions.length ? ['query', 'prepare', 'commit'] : ['query']).map(mode => ({
      name: `runly_${domain}_${mode}`, moduleKey: adapter.moduleKey, mode, domain,
      description: `${adapter.label}: ${mode === 'query' ? 'consultar recursos accesibles; selecciona una operación de request' : mode === 'prepare' ? 'preparar cambios; revisar y aprobar approvalUrl en Runly antes del commit' : 'ejecutar una propuesta aprobada; llámalo justo después de mostrar approvalUrl: espera la aprobación unos segundos; reintentos devuelven el resultado guardado'}.`,
      scope: `${domain}:${mode === 'query' ? 'read' : 'write'}`,
      inputSchema: z.object({ ...companyInput, ...(mode === 'commit' ? { proposalId: z.string().regex(/^[A-Za-z0-9_-]{43}$/) } : { request: operationRequest(mode === 'query' ? adapter.queries : adapter.actions) }) }).strict(),
      outputSchema: mode === 'prepare' ? proposalSchema : resultSchema,
      operations: mode === 'query' ? adapter.queries : adapter.actions,
      annotations: { readOnlyHint: mode === 'query', destructiveHint: mode === 'commit', idempotentHint: mode !== 'prepare', openWorldHint: false },
      approvalPolicy: mode === 'query' ? 'none' : 'web-session-explicit',
      effects: adapter.effects ?? [],
      executionGuarantee: mode === 'query' ? 'read-only' : adapter.execution ?? 'transactional-database',
    }));
  })];
  const universal = createUniversalRegistry();
  for (const tool of tools) for (const operation of tool.operations.length ? tool.operations : tool.permission ? [{ name: tool.name, permission: tool.permission, inputSchema: tool.inputSchema }] : []) {
    universal.register({ id: `${tool.name}:${operation.name ?? operation.key}`, moduleKey: tool.moduleKey,
      operation: operation.name ?? operation.key, mode: tool.mode, transportTool: tool.name, scope: tool.scope,
      permission: operation.permission, readPermission: operation.readPermission,
      approvalPolicy: tool.approvalPolicy, inputSchema: z.toJSONSchema(operation.inputSchema ?? parameterSchema(operation.definition?.parameters ?? operation.parameters), { io: 'input' }),
      outputSchema: z.toJSONSchema(tool.outputSchema, { io: 'output' }),
      entities: operation.entities ?? [], relationships: operation.relationships ?? [], limits: operation.limits ?? {},
      attachments: operation.attachments ?? [], effects: operation.effects ?? tool.effects ?? [], schemaRef: `${tool.name}:${operation.name ?? operation.key}`,
      guarantee: operation.guarantee ?? tool.executionGuarantee ?? 'read-only',
    });
  }
  annotateTransportCatalog(universal, tools);
  declareHomeCapabilities(universal, createHomeSources({ prisma }));
  return { create, tools, moduleKeys: [...factories.keys()], universal };
}
