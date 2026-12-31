// apps/api/src/routes/purchases/mirai-relation-actions.js
//
// MirAI action that relates an existing invoice to an existing order, through
// the same service as POST /purchases/relations (perm purchases.relation.manage).
import { z } from "zod";
import { invoiceItemIds } from "../../services/purchase-relation-cascade.js";
import { itemsWithOtherDocument } from "../../services/inventory-purchase-uniqueness.js";

const relateArgs = z.object({
  invoiceNumber: z.string().trim().min(1).max(100),
  orderNumber: z.string().trim().min(1).max(100),
});
const folioOf = (row) => row.reference ?? row.number;

export function createPurchasesRelationMiraiActions({ prisma, relations }) {
  // The search also matches supplier and linked document: only folio matches count here.
  async function findByFolio(companyId, type, folio, noun) {
    const { data } = await relations.searchDocuments(companyId, { type, search: folio, pageSize: 50 });
    const wanted = folio.toLowerCase();
    const values = (row) => [row.number, row.reference].filter(Boolean).map((v) => String(v).toLowerCase());
    const partial = data.filter((row) => values(row).some((v) => v.includes(wanted)));
    const exact = partial.filter((row) => values(row).includes(wanted));
    const matches = exact.length ? exact : partial;
    if (!matches.length) return { error: `No encontré la ${noun} ${folio}.` };
    if (matches.length > 1) {
      const list = matches.slice(0, 5).map((row) => `${folioOf(row)} (${row.supplierName ?? "sin proveedor"})`).join("; ");
      return { error: `Hay varias coincidencias para la ${noun} ${folio}: ${list}. ¿Cuál es?` };
    }
    return { doc: matches[0] };
  }

  const relateOrder = {
    key: "purchases.invoice.relate_order",
    moduleKey: "runly.purchases",
    operation: "update",
    label: "Relacionar factura con orden de compra",
    permission: "purchases.relation.manage",
    description: "Relaciona una factura existente con una orden de compra existente, por folio. Los inventarios de la factura toman también esa orden.",
    parameters: {
      type: "object",
      properties: {
        invoiceNumber: { type: "string", description: "Folio de la factura, tal como se escribió." },
        orderNumber: { type: "string", description: "Folio de la orden de compra, tal como se escribió." },
      },
      required: ["invoiceNumber", "orderNumber"],
    },
    async prepare(args, actx) {
      const parsed = relateArgs.safeParse(args ?? {});
      if (!parsed.success) return { error: "Indica el folio de la factura y el de la orden de compra." };
      const invoiceFound = await findByFolio(actx.companyId, "invoice", parsed.data.invoiceNumber, "factura");
      if (invoiceFound.error) return invoiceFound;
      const orderFound = await findByFolio(actx.companyId, "order", parsed.data.orderNumber, "orden");
      if (orderFound.error) return orderFound;
      const invoice = invoiceFound.doc, order = orderFound.doc;
      const invoiceNumber = folioOf(invoice), orderNumber = folioOf(order);
      if (invoice.order && invoice.order.id !== order.id) {
        return { error: `La factura ${invoiceNumber} ya está relacionada con la orden ${invoice.order.number}. Quita esa relación en la factura antes de cambiarla.` };
      }

      const ids = await invoiceItemIds(prisma, actx.companyId, invoice.id);
      const kept = new Set(await itemsWithOtherDocument(prisma, actx.companyId, "PURCHASED_IN", ids, order.id));
      const already = new Set((ids.length ? await prisma.entityRelation.findMany({
        where: { companyId: actx.companyId, sourceType: "purchase_order", sourceId: order.id, targetType: "inventory_item", relationType: "PURCHASED_IN", targetId: { in: ids } },
        select: { targetId: true },
      }) : []).map((row) => row.targetId));
      const pending = ids.filter((id) => !kept.has(id) && !already.has(id)).length;
      if (invoice.order && !pending) {
        return { error: `La factura ${invoiceNumber} ya está relacionada con la orden ${orderNumber} y sus inventarios ya tienen esa orden.` };
      }
      return {
        input: { invoiceId: invoice.id, orderId: order.id, invoiceNumber, orderNumber },
        targetId: invoice.id,
        preview: {
          title: "Relacionar factura con orden",
          fields: [
            { label: "Factura", value: invoiceNumber },
            { label: "Orden", value: `${orderNumber} · ${order.supplierName ?? "sin proveedor"}` },
            { label: "Inventarios que tomarán la orden", value: String(pending) },
            ...(kept.size ? [{ label: "Conservan otra orden", value: String(kept.size) }] : []),
          ],
        },
      };
    },
    async execute(input, actx) {
      const result = await relations.createRelation(actx.companyId, actx.actorProfileId, {
        sourceType: "purchase_invoice", sourceId: input.invoiceId, targetType: "purchase_order", targetId: input.orderId,
      });
      const { linked = 0, skipped = 0 } = result.cascade ?? {};
      const kept = skipped ? ` ${skipped} conservan otra orden.` : "";
      return {
        id: input.invoiceId,
        summary: `Factura ${input.invoiceNumber} relacionada con la orden ${input.orderNumber}. ${linked} inventario(s) tomaron la orden.${kept}`,
        link: `/app/m/runly.purchases/purchases/invoices/${input.invoiceId}`,
      };
    },
  };

  return [relateOrder];
}
