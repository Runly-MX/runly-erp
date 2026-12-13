import { contentFingerprint as hash, requireIntelligence as check } from './canonical.js';

export const INVENTORY_REVISION_INCLUDE = { customValues: { orderBy: { fieldId: 'asc' } }, conditions: { orderBy: { conditionId: 'asc' } } };
export const inventoryRevision = row => hash(row);
export { recordBinding as inventoryBinding } from './native-selections.js';
import { createNativeSelections } from './native-selections.js';
export function createInventorySelections({ prisma, query, metadata, sourceReader }) {
  async function boundedRows(ctx, where) {
    const ids = (await prisma.invItem.findMany({ where, select: { id: true }, orderBy: { id: 'asc' }, take: 10001 })).map(r => r.id);
    check(ids.length <= 10000, 'selection_budget', 'El conjunto supera 10,000 registros. Divide por filtros explícitos.');
    if (!ids.length) return [];
    // Measure in PostgreSQL before transferring potentially large custom values
    // to Node. A row count alone does not bound memory with custom properties.
    const [size] = await prisma.$queryRaw`SELECT coalesce(sum(octet_length(row_to_json(i)::text)
      +(SELECT coalesce(sum(octet_length(coalesce(v.value,''))+128),0) FROM inv_custom_field_value v WHERE v.item_id=i.id)
      +(SELECT count(*)*128 FROM inv_item_condition c WHERE c.item_id=i.id)),0)::text AS bytes
      FROM inv_item i WHERE i.company_id=${ctx.companyId}::uuid AND i.id=ANY(${ids}::uuid[])`;
    check(Number(size.bytes) <= 33554432, 'selection_data_budget', 'Los registros exceden 32 MiB de datos. Divide la selección por filtros explícitos.');
    return prisma.invItem.findMany({ where: { AND: [(await query.base(ctx)).where, { id: { in: ids } }] }, include: INVENTORY_REVISION_INCLUDE, orderBy: { id: 'asc' } });
  }
  return createNativeSelections({ prisma, query, metadata, sourceReader, boundedRows, revision: inventoryRevision });
}
