// apps/api/src/routes/purchases/mirai-inventory-actions.js
//
// MirAI actions that tie inventory to a purchase order or invoice, through
// the same services as the HTTP routes (relations-routes.js):
//   POST /purchases/lines/:lineId/inventory -> inventory.createInventoryFromLine()  perm purchases.relation.manage + inventory.item.create
//   POST /purchases/relations/bulk          -> relations.bulkRelate()               perm purchases.relation.manage
import { z } from "zod";

const KIND = {
  orders: { model: "purchaseOrder", ownerType: "PURCHASE_ORDER", entityType: "purchase_order", label: "Orden", path: "orders" },
  invoices: { model: "purchaseInvoice", ownerType: "PURCHASE_INVOICE", entityType: "purchase_invoice", label: "Factura", path: "invoices" },
};
const PREVIEW_MAX = 10;
const docArgs = {
  kind: z.enum(["orders", "invoices"]).default("orders"),
  documentId: z.string().min(1).optional(),
  documentNumber: z.string().trim().min(1).max(100).optional(),
};
const createArgs = z.object({
  ...docArgs,
  lineDescription: z.string().trim().max(255).optional(),
  items: z.array(z.object({
    serialNumber: z.string().trim().max(255).optional(),
    assetTag: z.string().trim().max(100).optional(),
    name: z.string().trim().max(255).optional(),
  })).min(1).max(100),
});
const linkArgs = z.object({ ...docArgs, identifiers: z.array(z.string().trim().min(1).max(255)).min(1).max(200) });

const DOC_PARAMS = {
  kind: { type: "string", enum: ["orders", "invoices"], description: "orders = orden de compra, invoices = factura (por defecto orders)." },
  documentId: { type: "string", description: "documentId de purchases_search_documents." },
  documentNumber: { type: "string", description: "Folio del documento, si no tienes el documentId." },
};

function preview(values) {
  const shown = values.slice(0, PREVIEW_MAX).join(", ");
  return values.length > PREVIEW_MAX ? `${shown} y ${values.length - PREVIEW_MAX} mas` : shown;
}

function duplicates(values) {
  const seen = new Set();
  return [...new Set(values.filter((v) => (seen.has(v) ? true : (seen.add(v), false))))];
}

export function createPurchasesInventoryMiraiActions({ prisma, inventory, relations }) {
  async function resolveDocument(companyId, a) {
    const def = KIND[a.kind];
    const where = a.documentId ? { id: a.documentId, companyId }
      : a.documentNumber ? { companyId, number: { equals: a.documentNumber, mode: "insensitive" } } : null;
    if (!where) return { error: "Indica el documentId o el folio del documento (de purchases_search_documents)." };
    const doc = await prisma[def.model].findFirst({ where });
    if (!doc) return { error: `No encontre esa ${def.label.toLowerCase()}, o no pertenece a esta empresa.` };
    if (doc.status === "CANCELLED") return { error: "El documento esta cancelado." };
    return { doc, def };
  }

  const createFromDocument = {
    key: "purchases.inventory.create_from_document",
    moduleKey: "runly.purchases",
    operation: "create",
    label: "Crear inventarios desde compra",
    permission: "purchases.relation.manage",
    description: "Crea uno o varios inventarios (uno por pieza, con su serie o numero de activo) desde un concepto de bienes de una orden de compra o factura, y los deja vinculados al documento. Si el documento tiene varios conceptos de bienes, indica lineDescription.",
    parameters: {
      type: "object",
      properties: {
        ...DOC_PARAMS,
        lineDescription: { type: "string", description: "Parte de la descripcion del concepto, cuando hay varios." },
        items: {
          type: "array",
          description: "Una entrada por pieza (maximo 100).",
          items: { type: "object", properties: { serialNumber: { type: "string" }, assetTag: { type: "string", description: "Numero de activo." }, name: { type: "string", description: "Por defecto, la descripcion del concepto." } } },
        },
      },
      required: ["items"],
    },
    async prepare(args, actx) {
      if (!actx.isAdmin && !actx.permissionSet?.has("inventory.item.create")) return { error: "No tienes permiso para crear inventarios." };
      const parsed = createArgs.safeParse(args ?? {});
      if (!parsed.success) return { error: "Indica el documento y al menos una pieza en items (maximo 100)." };
      const a = parsed.data;
      const found = await resolveDocument(actx.companyId, a);
      if (found.error) return found;
      const { doc, def } = found;
      const repeated = duplicates(a.items.map((i) => i.serialNumber?.toUpperCase()).filter(Boolean));
      if (repeated.length) return { error: `Series repetidas en la lista: ${repeated.join(", ")}.` };

      const lines = await prisma.purchaseLine.findMany({ where: { companyId: actx.companyId, ownerType: def.ownerType, ownerId: doc.id, itemKind: { not: "SERVICE" } } });
      const used = lines.length
        ? await prisma.purchaseAllocation.groupBy({ by: ["purchaseLineId"], where: { companyId: actx.companyId, targetType: "inventory_item", purchaseLineId: { in: lines.map((l) => l.id) } }, _count: { _all: true } })
        : [];
      const withRoom = lines.map((line) => ({
        line,
        room: Math.ceil(Number(line.quantity)) - (used.find((u) => u.purchaseLineId === line.id)?._count._all ?? 0),
      }));
      const wanted = a.lineDescription?.toLowerCase();
      const matching = withRoom.filter(({ line, room }) => room >= a.items.length && (!wanted || String(line.description ?? "").toLowerCase().includes(wanted)));
      const list = withRoom.map(({ line, room }) => `"${line.description}" (admite ${Math.max(0, room)} mas)`).join("; ");
      if (!lines.length) return { error: "Ese documento no tiene conceptos de bienes." };
      if (!matching.length) return { error: `Ningun concepto admite ${a.items.length} inventario(s). Conceptos: ${list}.` };
      if (matching.length > 1) return { error: `Hay varios conceptos posibles; indica lineDescription. Conceptos: ${list}.` };
      const { line } = matching[0];

      const items = a.items.map((i) => ({ serialNumber: i.serialNumber || undefined, assetTag: i.assetTag || undefined, name: i.name || undefined }));
      const labels = items.map((i) => i.serialNumber ?? i.assetTag ?? "(sin serie)");
      return {
        input: { lineId: line.id, items, documentId: doc.id, path: def.path },
        targetId: doc.id,
        preview: {
          title: "Crear inventarios",
          fields: [
            { label: def.label, value: doc.number },
            { label: "Concepto", value: line.description },
            { label: "Piezas", value: String(items.length) },
            { label: "Series", value: preview(labels) },
          ],
        },
      };
    },
    async execute(input, actx) {
      const created = await inventory.createInventoryFromLine(actx.companyId, { profileId: actx.actorProfileId, authUserId: actx.actorAuthUserId }, input.lineId, { items: input.items });
      return { id: input.documentId, summary: `${created.length} inventario(s) creados y vinculados.`, link: `/app/m/runly.purchases/${input.path}/${input.documentId}` };
    },
  };

  const linkExisting = {
    key: "purchases.inventory.link_existing",
    moduleKey: "runly.purchases",
    operation: "update",
    label: "Vincular inventarios a compra",
    permission: "purchases.relation.manage",
    description: "Vincula inventarios que ya existen a una orden de compra o factura, buscandolos por numero de serie, numero de activo o folio exactos.",
    parameters: {
      type: "object",
      properties: {
        ...DOC_PARAMS,
        identifiers: { type: "array", items: { type: "string" }, description: "Series, numeros de activo o folios (maximo 200)." },
      },
      required: ["identifiers"],
    },
    async prepare(args, actx) {
      const parsed = linkArgs.safeParse(args ?? {});
      if (!parsed.success) return { error: "Indica el documento y las series o numeros de activo (maximo 200)." };
      const a = parsed.data;
      const found = await resolveDocument(actx.companyId, a);
      if (found.error) return found;
      const { doc, def } = found;
      const ids = [...new Set(a.identifiers)];
      const exact = (field) => ids.map((value) => ({ [field]: { equals: value, mode: "insensitive" } }));
      const items = await prisma.invItem.findMany({
        where: { companyId: actx.companyId, enabled: true, OR: [...exact("serialNumber"), ...exact("assetTag"), ...exact("folio")] },
        select: { id: true, serialNumber: true, assetTag: true, folio: true },
      });
      const hit = (value) => items.filter((i) => [i.serialNumber, i.assetTag, i.folio].some((v) => v && v.toLowerCase() === value.toLowerCase()));
      const missing = ids.filter((value) => !hit(value).length);
      const ambiguous = ids.filter((value) => hit(value).length > 1);
      if (missing.length) return { error: `No encontre estos inventarios: ${preview(missing)}.` };
      if (ambiguous.length) return { error: `Estos valores coinciden con mas de un inventario: ${preview(ambiguous)}.` };
      const targetIds = [...new Set(ids.map((value) => hit(value)[0].id))];
      return {
        input: { sourceType: def.entityType, sourceId: doc.id, targetIds, path: def.path },
        targetId: doc.id,
        preview: {
          title: "Vincular inventarios",
          fields: [
            { label: def.label, value: doc.number },
            { label: "Inventarios", value: String(targetIds.length) },
            { label: "Series", value: preview(ids) },
          ],
        },
      };
    },
    async execute(input, actx) {
      const result = await relations.bulkRelate(actx.companyId, actx.actorProfileId, { sourceType: input.sourceType, sourceId: input.sourceId, targetType: "inventory_item", targetIds: input.targetIds });
      const skipped = result.skipped ? ` (${result.skipped} ya estaban vinculados)` : "";
      return { id: input.sourceId, summary: `${result.created} inventario(s) vinculados${skipped}.`, link: `/app/m/runly.purchases/${input.path}/${input.sourceId}` };
    },
  };

  return [createFromDocument, linkExisting];
}
