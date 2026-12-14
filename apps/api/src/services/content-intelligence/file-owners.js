// Records a file really belongs to, for search hits: the inventory attachment join and explicit record links.
// Authorized per reader: inventory needs inventory.item.read plus the reader's area scope; links need their provider's
// permission. A match found only in the file's text is never an ownership (no serial-number guessing).
import { Prisma } from "@prisma/client";
import { createInventoryScope, scopeSql } from "../inventory-scope.js";

const MAX_OWNERS = 5;

export function createFileOwners({ prisma, inventoryScope = createInventoryScope({ prisma }) }) {
  const can = (ctx, key) => ctx.admin || ctx.permissionSet?.has?.(key);

  async function inventoryOwners(ctx, ids) {
    if (!can(ctx, "inventory.item.read")) return [];
    const scope = await inventoryScope.resolve({ companyId: ctx.companyId, userId: ctx.profileId, userContext: { isAdmin: ctx.admin, permissionSet: ctx.permissionSet } });
    return prisma.$queryRaw(Prisma.sql`SELECT f.file_asset_id AS "fileId", i.id AS "recordId", i.name, i.serial_number AS serial
      FROM inv_item_file f JOIN inv_item i ON i.id = f.item_id
      WHERE i.company_id = ${ctx.companyId}::uuid AND i.enabled = true AND f.file_asset_id = ANY(${ids}::uuid[]) AND ${scopeSql(scope, "i.")}
      ORDER BY f.created_at LIMIT 500`);
  }

  async function linkOwners(ctx, ids) {
    const rows = await prisma.$queryRaw(Prisma.sql`SELECT file_id AS "fileId", source, module_key AS "moduleKey", record_id AS "recordId", title, target, permission
      FROM runly_content.record_link WHERE company_id = ${ctx.companyId}::uuid AND file_id = ANY(${ids}::uuid[]) ORDER BY created_at LIMIT 500`);
    return rows.filter((r) => !r.permission || can(ctx, r.permission));
  }

  // -> Map(fileId -> [{ moduleKey, id, label, title, path }]). Failure to resolve leaves a file without owners.
  async function forFiles(ctx, files) {
    const ids = files.map((f) => f.id);
    const out = new Map();
    if (!ids.length) return out;
    const add = (fileId, owner) => {
      const list = out.get(fileId) ?? [];
      if (list.length < MAX_OWNERS && !list.some((o) => o.moduleKey === owner.moduleKey && o.id === owner.id)) out.set(fileId, [...list, owner]);
    };
    const [inventory, links] = await Promise.all([inventoryOwners(ctx, ids).catch(() => []), linkOwners(ctx, ids).catch(() => [])]);
    for (const r of inventory) add(r.fileId, { moduleKey: "runly.inventory", id: r.recordId, label: "Inventario", title: r.name || r.serial || "Equipo", path: `/app/m/runly.inventory/inventory/${r.recordId}` });
    for (const r of links) add(r.fileId, { moduleKey: r.moduleKey, id: r.recordId, label: r.moduleKey, title: r.title, path: r.target });
    return out;
  }

  async function attach(ctx, data) {
    const owners = await forFiles(ctx, data ?? []);
    return (data ?? []).map((file) => (owners.has(file.id) ? { ...file, owners: owners.get(file.id) } : file));
  }

  return { forFiles, attach };
}
