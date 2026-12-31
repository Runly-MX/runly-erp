// apps/api/src/routes/purchases/mirai-relation-actions.js
//
// MirAI action that relates existing invoices to an existing order, through
// the same service as POST /purchases/relations/invoices (perm purchases.relation.manage).
import { z } from "zod";
import { invoiceItemPlan } from "../../services/purchase-relation-gaps.js";

const relateArgs = z.object({
  invoiceNumbers: z.array(z.string().trim().min(1).max(100)).min(1).max(20),
  orderNumber: z.string().trim().min(1).max(100),
});
const folioOf = (row) => row.reference ?? row.number;

export function createPurchasesRelationMiraiActions({ prisma, relations, gaps }) {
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
    label: "Relacionar facturas con orden de compra",
    permission: "purchases.relation.manage",
    description: "Relaciona una o varias facturas existentes con una orden de compra existente, por folio. Los inventarios de las facturas toman también esa orden.",
    parameters: {
      type: "object",
      properties: {
        invoiceNumbers: { type: "array", items: { type: "string" }, maxItems: 20, description: "Folios de las facturas, tal como se escribieron." },
        orderNumber: { type: "string", description: "Folio de la orden de compra, tal como se escribió." },
      },
      required: ["invoiceNumbers", "orderNumber"],
    },
    async prepare(args, actx) {
      const parsed = relateArgs.safeParse(args ?? {});
      if (!parsed.success) return { error: "Indica los folios de las facturas y el de la orden de compra." };
      const invoices = new Map();
      for (const folio of parsed.data.invoiceNumbers) {
        const found = await findByFolio(actx.companyId, "invoice", folio, "factura");
        if (found.error) return found;
        invoices.set(found.doc.id, found.doc);
      }
      const orderFound = await findByFolio(actx.companyId, "order", parsed.data.orderNumber, "orden");
      if (orderFound.error) return orderFound;
      const order = orderFound.doc, orderNumber = folioOf(order);
      const docs = [...invoices.values()];
      const taken = docs.find((doc) => doc.order && doc.order.id !== order.id);
      if (taken) return { error: `La factura ${folioOf(taken)} ya está relacionada con la orden ${taken.order.number}. Quita esa relación en la factura antes de cambiarla.` };

      let pending = 0, kept = 0;
      for (const doc of docs) {
        const plan = await invoiceItemPlan(prisma, actx.companyId, doc.id, order.id);
        pending += plan.willTake; kept += plan.keepOther;
      }
      const numbers = docs.map(folioOf);
      const one = docs.length === 1;
      if (docs.every((doc) => doc.order) && !pending) {
        return { error: `${one ? "La factura" : "Las facturas"} ${numbers.join(", ")} ${one ? "ya está relacionada" : "ya están relacionadas"} con la orden ${orderNumber} y sus inventarios ya tienen esa orden.` };
      }
      return {
        input: { orderId: order.id, orderNumber, invoices: docs.map((doc) => ({ id: doc.id, number: folioOf(doc) })) },
        targetId: one ? docs[0].id : order.id,
        preview: {
          title: one ? "Relacionar factura con orden" : "Relacionar facturas con orden",
          fields: [
            { label: one ? "Factura" : "Facturas", value: numbers.join(", ") },
            { label: "Orden", value: `${orderNumber} · ${order.supplierName ?? "sin proveedor"}` },
            { label: "Inventarios que tomarán la orden", value: String(pending) },
            ...(kept ? [{ label: "Conservan otra orden", value: String(kept) }] : []),
          ],
        },
      };
    },
    async execute(input, actx) {
      const result = await gaps.relateInvoices(actx.companyId, actx.actorProfileId, { orderId: input.orderId, invoiceIds: input.invoices.map((i) => i.id) });
      const folio = new Map(input.invoices.map((i) => [i.id, i.number]));
      const failures = result.failed.map((f) => `${folio.get(f.id)}: ${f.message}`).join(" ");
      if (!result.related.length) throw new Error(`No se relacionó ninguna factura. ${failures}`);
      const done = result.related.map((r) => folio.get(r.id));
      const kept = result.skipped ? ` ${result.skipped} conservan otra orden.` : "";
      const summary = `${done.length === 1 ? "Factura" : "Facturas"} ${done.join(", ")} ${done.length === 1 ? "relacionada" : "relacionadas"} con la orden ${input.orderNumber}. ${result.linked} inventario(s) tomaron la orden.${kept}`;
      const one = input.invoices.length === 1;
      const out = { id: one ? input.invoices[0].id : input.orderId, summary, link: `/app/m/runly.purchases/purchases/${one ? "invoices" : "orders"}/${one ? input.invoices[0].id : input.orderId}` };
      if (result.failed.length) {
        const err = new Error(`${summary} No se pudieron relacionar: ${failures}`);
        err.partial = { ...out, outcome: "partial", applied: result.related.length, failed: result.failed.length };
        throw err;
      }
      return out;
    },
  };

  return [relateOrder];
}
