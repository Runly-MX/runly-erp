import { createPurchasesService } from '../purchases-service.js';
import { createPurchaseRelationsService } from '../purchase-relations-service.js';
import { createRelationHydrator, READ_PERMISSION_BY_TYPE } from '../purchase-relation-hydration.js';
import { requireIntelligence as check } from './canonical.js';
const types = { purchase_order: 'purchaseOrder', purchase_invoice: 'purchaseInvoice', purchase_receipt: 'purchaseReceipt', purchase_request: 'purchaseRequest', purchase_quote: 'purchaseQuote', purchase_case: 'purchaseCase' };
export function createInventoryProcurement({ prisma }) {
  const workflow = createPurchasesService({ prisma });
  const relations = createPurchaseRelationsService({ prisma, workflowService: workflow });
  async function endpoint(ctx, type, id, write = false) {
    await ctx.assertModule?.('runly.purchases');
    check(ctx.readScopes?.includes('purchases:read') && ctx.can('purchases.relation.read') && ctx.can(READ_PERMISSION_BY_TYPE[type]), 'permission_denied', 'Se requieren consentimiento y permisos de Compras para esta relación.', 403);
    if (write) check(ctx.writeScopes?.includes('purchases:write') && ctx.can('purchases.relation.manage'), 'permission_denied', 'Se requiere gestión de relaciones de Compras.', 403);
    check(types[type], 'invalid_reference', 'Documento de Compras no admitido.');
    const row = await prisma[types[type]].findFirst({ where: { id, companyId: ctx.companyId } });
    check(row, 'not_found', 'Documento no disponible.', 404);
    return row;
  }
  async function where(ctx, field, id) {
    const type = field === 'purchaseOrderId' ? 'purchase_order' : 'purchase_invoice';
    await endpoint(ctx, type, id);
    const rows = await prisma.entityRelation.findMany({ where: { companyId: ctx.companyId, OR: [{ sourceType: type, sourceId: id, targetType: 'inventory_item' }, { targetType: type, targetId: id, sourceType: 'inventory_item' }] }, select: { sourceType: true, sourceId: true, targetId: true }, take: 10001 });
    check(rows.length <= 10000, 'query_budget', 'Acota la relación por documento.');
    return { id: { in: rows.map(r => r.sourceType === 'inventory_item' ? r.sourceId : r.targetId) } };
  }
  async function list(ctx, itemId) {
    await ctx.assertModule?.('runly.purchases');
    check(ctx.readScopes?.includes('purchases:read') && ctx.can('purchases.relation.read'), 'permission_denied', 'Se requiere lectura de relaciones de Compras.', 403);
    const hydrated = await createRelationHydrator({ prisma }).relationsFor(ctx.companyId, 'runly.inventory', 'inventory_item', itemId, type => Boolean(ctx.can(READ_PERMISSION_BY_TYPE[type])));
    return { itemId, relations: hydrated };
  }
  return { endpoint, where, list, link: (ctx, { type, documentId, itemId }) => relations.createRelation(ctx.companyId, ctx.actorProfileId, { sourceType: type, sourceId: documentId, targetType: 'inventory_item', targetId: itemId }) };
}
