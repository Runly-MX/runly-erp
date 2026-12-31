import { createPurchasesMiraiCapabilities } from '../../routes/purchases/mirai-capabilities.js';
import { hasCapability } from '../../services/purchases-service.js';
import { createPurchasesServices } from '../../routes/purchases/index.js';
import { insist } from '../config.js';
import { createPurchasesImportAction } from './purchases-import.js';
import { createPurchaseEconomicMode } from '../../services/purchase-economic-mode.js';
import { withNativeDomain } from './native-domain.js';

export function createPurchasesAdapter(dependencies) {
  const { prisma } = dependencies;
  const capability = createPurchasesMiraiCapabilities({ prisma });
  const importAction = createPurchasesImportAction({ prisma, ...createPurchasesServices({ prisma }) });
  const workflow = companyId => prisma.purchaseWorkflow.findFirst({ where: { companyId, enabled: true, isDefault: true }, orderBy: { createdAt: 'asc' } });
  async function availableOperations(a) {
    // Reads cover history, so they never depend on the workflow or its capabilities; only writes and the approvals inbox do.
    const current = await workflow(a.companyId), keys = new Set(['purchases_pending', 'purchases_search_documents', 'purchases_spend_summary', 'purchases_order_detail', 'purchases_pending_delivery', 'purchases_quantity_issues', 'purchases_price_history', 'purchases_order_items']);
    if (!current) return keys;
    if (await createPurchaseEconomicMode({ prisma }).companyMode(a.companyId) !== 'DOCUMENTARY' && hasCapability(current.capabilities, ['invoices', 'purchaseOrders'])) keys.add('purchases.documents.import');
    if (hasCapability(current.capabilities, 'requests')) keys.add('purchases.request.create');
    if (hasCapability(current.capabilities, 'approvals')) { keys.add('purchases_list_approvals'); keys.add('purchases.approval.decide'); }
    return keys;
  }
  return withNativeDomain({ moduleKey: capability.moduleKey, label: capability.label, queries: capability.tools.filter(tool => !tool.name.includes('_public_') && tool.name !== 'purchases_document_links'), // MirAI chat only for now
    // Keep procurement workflow transitions explicit. No automatic payment,
    // inventory receipt, invoice mutation, or external supplier communication.
    // The import only creates drafts / reuses documents and adds relations.
    actions: [...capability.actions.filter(action => ['purchases.request.create', 'purchases.approval.decide'].includes(action.key)), importAction],
    availableOperations,
    async guard(definition, _input, a) { insist((await availableOperations(a)).has(definition.key ?? definition.name), 'capability_disabled', 'Configura y habilita esta operación en el flujo de Compras.', 409); },
    revision: async (_definition, prepared, a) => ({ workflow: await workflow(a.companyId), resource: prepared.targetId ? await prisma.purchaseApproval.findFirst({ where: { id: prepared.targetId, companyId: a.companyId } }) : null }),
    // Spend requests and approval decisions.
    sensitive: true,
    effects: ['Crear solicitud en borrador, decidir una aprobación pendiente, o registrar órdenes/facturas en borrador (y proveedores nuevos) con sus relaciones a inventario, con el permiso ERP específico. Sin pagos, emisión ni recepción automática de inventario.'],
  }, dependencies, 'purchases');
}
