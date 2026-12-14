// Records a file really belongs to, for search hits: the inventory attachment join and explicit record links.
// Authorized per reader: inventory needs inventory.item.read plus the reader's area scope; links need their provider's
// permission. A match found only in the file's text is never an ownership (no serial-number guessing).
import { Prisma } from "@prisma/client";
import { createInventoryScope, scopeSql } from "../inventory-scope.js";

const MAX_OWNERS = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// FileAsset.entityType -> table checked in the reader's company, the module permission, and the route. A type whose file
// visibility already requires access to that very record (Task, CanvasBoard: FILE_ACCESS_RULES.can) has no permission here.
// metadata.sourceEntityId is never trusted alone: the record must exist in the company and the reader must hold the permission.
const NATIVE = {
  InvCustody: { table: "inv_custody", permission: "inventory.custody.read", path: (id) => `/app/m/runly.inventory/inventory/custodies/${id}`, moduleKey: "runly.inventory", title: "el resguardo" },
  Contact: { table: "contact", permission: "contacts.contacts.read", path: (id) => `/app/m/runly.contacts/contacts/${id}`, moduleKey: "runly.contacts", title: "el contacto" },
  HrEmployee: { table: "hr_employee", permission: "hr.employee.read", path: (id) => `/app/m/runly.hr/hr/employees/${id}`, moduleKey: "runly.hr", title: "el colaborador" },
  FleetVehicle: { table: "fleet_vehicle", permission: "fleet.vehicles.read", path: (id) => `/app/m/runly.fleet/vehicles/${id}`, moduleKey: "runly.fleet", title: "el vehículo" },
  FleetDriver: { table: "fleet_driver", permission: "fleet.drivers.read", path: (id) => `/app/m/runly.fleet/drivers/${id}`, moduleKey: "runly.fleet", title: "el conductor" },
  purchase_order: { table: "purchase_order", permission: "purchases.order.read", path: (id) => `/app/m/runly.purchases/purchases/orders/${id}`, moduleKey: "runly.purchases", title: "la orden de compra" },
  purchase_invoice: { table: "purchase_invoice", permission: "purchases.invoice.read", path: (id) => `/app/m/runly.purchases/purchases/invoices/${id}`, moduleKey: "runly.purchases", title: "la factura de compra" },
};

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

  // One query per entity type present in the page (never per file).
  async function nativeOwners(ctx, files) {
    const byType = new Map();
    for (const f of files) {
      const rule = NATIVE[f.entityType], id = f.metadata?.sourceEntityId;
      if (rule && UUID.test(String(id ?? "")) && can(ctx, rule.permission)) byType.set(f.entityType, [...(byType.get(f.entityType) ?? []), { fileId: f.id, recordId: id }]);
    }
    const found = [];
    for (const [type, refs] of byType) {
      const rule = NATIVE[type];
      const ok = new Set((await prisma.$queryRaw(Prisma.sql`SELECT id FROM ${Prisma.raw(rule.table)} WHERE company_id = ${ctx.companyId}::uuid AND id = ANY(${refs.map((r) => r.recordId)}::uuid[])`)).map((r) => r.id));
      for (const r of refs) if (ok.has(r.recordId)) found.push({ ...r, rule });
    }
    return found;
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
    const [inventory, links, natives] = await Promise.all([inventoryOwners(ctx, ids).catch(() => []), linkOwners(ctx, ids).catch(() => []), nativeOwners(ctx, files).catch(() => [])]);
    for (const r of inventory) add(r.fileId, { moduleKey: "runly.inventory", id: r.recordId, label: "Inventario", title: r.name || r.serial || "Equipo", path: `/app/m/runly.inventory/inventory/${r.recordId}` });
    for (const r of natives) add(r.fileId, { moduleKey: r.rule.moduleKey, id: r.recordId, label: r.rule.moduleKey, title: r.rule.title, path: r.rule.path(r.recordId) });
    for (const r of links) add(r.fileId, { moduleKey: r.moduleKey, id: r.recordId, label: r.moduleKey, title: r.title, path: r.target });
    return out;
  }

  async function attach(ctx, data) {
    const owners = await forFiles(ctx, data ?? []);
    return (data ?? []).map((file) => (owners.has(file.id) ? { ...file, owners: owners.get(file.id) } : file));
  }

  return { forFiles, attach };
}
