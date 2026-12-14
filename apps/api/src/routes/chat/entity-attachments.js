// Files really attached to a record, for the cards of Home and MirAI. Ownership is only a real relation: the inventory
// attachment join, the file's own entity link (metadata.sourceEntityId) or an explicit record link. A match found only in
// OCR text is never a relation. The record itself is authorized by the caller; every file is checked again with the
// reader's files visibility, and a file the reader cannot open is dropped, never named.
import { Prisma } from "@prisma/client";
import { createFileVisibility } from "../../services/files/visibility.js";

const MAX_FILES = 60;
// Card entity type -> how its files are linked. `native` is FileAsset.entityType (record id in metadata.sourceEntityId).
const SOURCES = {
  inventory_item: { join: true, native: "InvItem" },
  contact: { native: "Contact" },
  hr_employee: { native: "HrEmployee" },
  vehicle: { native: "FleetVehicle" },
  // Purchases keep their own explicit file join (purchase_file): that join, and nothing inferred from text or OCR, is the relation.
  purchase_order: { purchase: "PURCHASE_ORDER" },
  purchase_invoice: { purchase: "PURCHASE_INVOICE" },
};
export const ATTACHMENT_ENTITY_TYPES = Object.keys(SOURCES);

export function createEntityAttachments({ prisma, visibility = createFileVisibility({ prisma }) }) {
  // -> [{ id, originalName, mimeType, sizeBytes, contentRevision, createdAt, isImage }] ordered cover first, never duplicated.
  async function list({ companyId, profileId, admin, permissions, entityType, recordId }) {
    const source = SOURCES[entityType];
    if (!source || !/^[0-9a-f-]{36}$/i.test(String(recordId))) return [];
    const order = new Map();
    const add = (id, rank) => { if (!order.has(id)) order.set(id, rank); };
    const can = (key) => admin || permissions?.has?.(key);
    const [joined, native, links] = await Promise.all([
      source.purchase
        ? prisma.$queryRaw(Prisma.sql`SELECT f.file_asset_id AS id FROM purchase_file f
            WHERE f.company_id = ${companyId}::uuid AND f.owner_type = ${source.purchase} AND f.owner_id = ${recordId}::uuid ORDER BY f.created_at LIMIT ${MAX_FILES}`)
        : source.join
        ? prisma.$queryRaw(Prisma.sql`SELECT f.file_asset_id AS id, f.is_cover AS cover FROM inv_item_file f
            WHERE f.item_id = ${recordId}::uuid ORDER BY f.is_cover DESC, f.sort_order, f.created_at LIMIT ${MAX_FILES}`)
        : [],
      source.native
        ? prisma.$queryRaw(Prisma.sql`SELECT id FROM file_asset WHERE entity_id = ${companyId}::uuid AND entity_type = ${source.native}
          AND enabled = true AND metadata->>'sourceEntityId' = ${recordId} ORDER BY is_cover DESC, sort_order, created_at LIMIT ${MAX_FILES}`)
        : [],
      prisma.$queryRaw(Prisma.sql`SELECT file_id AS id, permission FROM runly_content.record_link
        WHERE company_id = ${companyId}::uuid AND record_id = ${recordId} ORDER BY created_at LIMIT ${MAX_FILES}`).catch(() => []),
    ]);
    joined.forEach((r) => add(r.id, 0));
    native.forEach((r) => add(r.id, 1));
    links.filter((r) => !r.permission || can(r.permission)).forEach((r) => add(r.id, 2));
    if (!order.size) return [];
    const readable = await visibility.listWhere({ admin, profileId, companyId, permissions });
    const rows = await prisma.fileAsset.findMany({
      where: { id: { in: [...order.keys()] }, entityId: companyId, enabled: true, AND: [readable] },
      select: { id: true, originalName: true, mimeType: true, sizeBytes: true, contentRevision: true, createdAt: true },
    });
    const rank = (id) => [...order.keys()].indexOf(id);
    return rows.sort((a, b) => rank(a.id) - rank(b.id)).slice(0, MAX_FILES)
      .map((f) => ({ ...f, isImage: String(f.mimeType).startsWith("image/") }));
  }
  return { list };
}
