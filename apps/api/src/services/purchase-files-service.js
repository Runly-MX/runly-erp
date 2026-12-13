import { requireIntelligence as check } from './intelligence/canonical.js';
import { createCompanyModuleService } from './company-module-service.js';

// Existing PurchaseFile is the native many-to-many association. FileAsset stays
// in its original owner/module/folder; linking never copies bytes or grants ACL.
export const PURCHASE_FILE_KINDS = {
  purchase_request: ['purchaseRequest', 'purchases.request.read', 'purchases.request.update'],
  purchase_quote: ['purchaseQuote', 'purchases.quote.read', 'purchases.quote.manage'],
  purchase_order: ['purchaseOrder', 'purchases.order.read', 'purchases.order.update'],
  purchase_invoice: ['purchaseInvoice', 'purchases.invoice.read', 'purchases.invoice.update'],
  purchase_receipt: ['purchaseReceipt', 'purchases.receipt.read', 'purchases.receipt.create'],
};
export function createPurchaseFilesService({ prisma }) {
  async function existingIds({ companyId, entityType, recordId, can }) {
    const spec = PURCHASE_FILE_KINDS[entityType];
    check(spec && can(spec[1]), 'permission_denied', 'No tienes lectura de este documento.', 403);
    const installed = await prisma.runlyModule.findMany({ where: { key: { in: ['runly.purchases', 'atlas.purchases'] }, enabled: true, status: 'INSTALLED' } });
    const disabled = await createCompanyModuleService({ prisma }).listDisabledModuleIds(companyId, { installedModules: installed });
    check(installed.some(m => !disabled.has(m.id)), 'module_disabled', 'Compras no está disponible.', 403);
    check(await prisma[spec[0]].findFirst({ where: { companyId, id: recordId }, select: { id: true } }), 'not_found', 'Documento no disponible.', 404);
    const links = await prisma.purchaseFile.findMany({ where: { companyId, ownerType: entityType, ownerId: recordId }, select: { fileAssetId: true }, take: 201 });
    check(links.length <= 200, 'file_budget', 'El documento excede el presupuesto de vínculos.');
    return links.map(r => r.fileAssetId);
  }
  async function link({ companyId, entityType, recordId, file, actorId, can }) {
    const spec = PURCHASE_FILE_KINDS[entityType];
    check(spec && can(spec[2]), 'permission_denied', 'Se requiere edición de este documento.', 403);
    await existingIds({ companyId, entityType, recordId, can });
    check(file.enabled && file.entityId === companyId, 'not_found', 'Archivo no disponible.', 404);
    const where = { ownerType_ownerId_fileAssetId: { ownerType: entityType, ownerId: recordId, fileAssetId: file.id } };
    const previous = await prisma.purchaseFile.findUnique({ where }); if (previous) return previous;
    const created = await prisma.purchaseFile.create({ data: { companyId, ownerType: entityType, ownerId: recordId, fileAssetId: file.id, label: file.originalName.slice(0, 100) } });
    await prisma.auditLog.create({ data: { companyId, actorId, moduleKey: 'runly.purchases', entityType, entityId: recordId, action: 'purchase.file.linked', after: { fileId: file.id, checksum: file.checksum, contentRevision: file.contentRevision } } });
    return created;
  }
  return { existingIds, link };
}
