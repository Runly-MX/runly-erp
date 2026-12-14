// Deterministic runly.purchases reads for MirAI (order detail, pending receipt, quantity inconsistencies, price history).
// Every figure is computed in SQL or exact Decimal arithmetic over the filtered rows and returned per currency: currencies are never
// added together, and ordered / received / invoiced / paid stay separate quantities. Nothing here writes, and nothing returns a
// signed URL or file bytes: documents are listed by name only, through the files service so restricted files stay hidden.
import { Prisma } from "@prisma/client";
import { createFilesService } from "../../services/files-service.js";

const PAGE = 25;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN_STATES = ["ISSUED", "PARTIALLY_RECEIVED"];
const d = (v) => (v == null ? null : new Prisma.Decimal(v).toFixed(2));
const q4 = (v) => (v == null ? null : new Prisma.Decimal(v).toFixed(4).replace(/\.?0+$/, "") || "0");
const day = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ?? null); // eslint-disable-line no-restricted-syntax -- DATE columns are UTC midnight
const clamp = (v, lo, hi, dflt) => { const n = Number.isInteger(v) ? v : dflt; return Math.min(hi, Math.max(lo, n)); };
const like = (s) => `%${String(s).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function createPurchasesMiraiReads({ prisma, filesService = createFilesService({ prisma, supabaseAdmin: null }) }) {
  async function supplierIds(companyId, name) {
    if (!name) return { ids: null };
    const rows = await prisma.contact.findMany({ where: { companyId, enabled: true, name: { contains: String(name), mode: "insensitive" } }, select: { id: true, name: true }, take: 6 });
    if (!rows.length) return { error: `No encontre ningun proveedor llamado "${name}".` };
    if (rows.length > 1) return { error: `Hay varios proveedores que coinciden con "${name}": ${rows.map((r) => r.name).join(", ")}. Pregunta cual.` };
    return { ids: [rows[0].id] };
  }
  const supplierFilter = (ids) => (ids ? Prisma.sql`AND o.supplier_id = ANY(${ids}::uuid[])` : Prisma.empty);
  const mustRead = (actx) => (actx.can("purchases.order.read") ? null : { error: "No tienes permiso para consultar ordenes de compra." });

  const purchases_order_detail = {
    name: "purchases_order_detail",
    permission: "purchases.read",
    definition: {
      description: "Detalle de UNA orden de compra: proveedor, estado, moneda e importes, partidas con cantidad pedida/recibida/pendiente, recepciones, facturas relacionadas y documentos. Usa orderId o el numero de la orden.",
      parameters: { type: "object", properties: { orderId: { type: "string" }, orderNumber: { type: "string" } } },
    },
    async run(args, actx) {
      const denied = mustRead(actx); if (denied) return denied;
      const where = UUID.test(String(args?.orderId ?? "")) ? { id: args.orderId, companyId: actx.companyId } : args?.orderNumber ? { number: String(args.orderNumber), companyId: actx.companyId } : null;
      if (!where) return { error: "Indica orderId o el numero de la orden (de purchases_search_documents)." };
      const order = await prisma.purchaseOrder.findFirst({ where });
      if (!order) return { error: "No encontre esa orden de compra, o no pertenece a esta empresa." };
      const [lines, receipts, relations, supplier, fileLinks] = await Promise.all([
        prisma.purchaseLine.findMany({ where: { companyId: actx.companyId, ownerType: "PURCHASE_ORDER", ownerId: order.id }, orderBy: { sortOrder: "asc" } }),
        prisma.purchaseReceipt.findMany({ where: { companyId: actx.companyId, orderId: order.id }, orderBy: { receivedAt: "asc" }, select: { id: true, number: true, receivedAt: true, status: true } }),
        prisma.entityRelation.findMany({ where: { companyId: actx.companyId, sourceType: "purchase_order", sourceId: order.id, targetType: "purchase_invoice" }, select: { targetId: true, relationType: true, origin: true } }),
        order.supplierId ? prisma.contact.findFirst({ where: { id: order.supplierId, companyId: actx.companyId }, select: { name: true } }) : null,
        actx.can("files.assets.read") ? prisma.purchaseFile.findMany({ where: { companyId: actx.companyId, ownerType: "PURCHASE_ORDER", ownerId: order.id }, select: { fileAssetId: true }, take: 50 }) : [],
      ]);
      const invoices = relations.length && actx.can("purchases.invoice.read")
        ? await prisma.purchaseInvoice.findMany({ where: { companyId: actx.companyId, id: { in: relations.map((r) => r.targetId) } }, select: { id: true, number: true, status: true, total: true, paidAmount: true, currency: true } })
        : [];
      const origin = new Map(relations.map((r) => [r.targetId, r.origin]));
      let visible = [];
      if (fileLinks.length) {
        const ids = fileLinks.map((f) => f.fileAssetId);
        const ok = await filesService.getCompanyAssets({ authUserId: actx.actorAuthUserId, activeContext: { companyId: actx.companyId, profileId: actx.actorProfileId, isAdmin: actx.isAdmin, permissionSet: actx.permissionSet }, fileIds: ids });
        const allowed = new Set((ok ?? []).map((f) => f.id ?? f));
        visible = (await prisma.fileAsset.findMany({ where: { id: { in: ids.filter((id) => allowed.has(id)) } }, select: { id: true, originalName: true, mimeType: true } })).map((f) => ({ fileId: f.id, nombre: f.originalName, tipo: f.mimeType }));
      }
      const goods = lines.filter((l) => (l.itemKind ?? "GOODS") === "GOODS");
      return {
        orden: { orderId: order.id, numero: order.number, estado: order.status, proveedor: supplier?.name ?? null, moneda: order.currency, subtotal: d(order.subtotal), impuestos: d(order.tax), total: d(order.total), fecha: day(order.issueDate), entregaEsperada: day(order.expectedDate), link: `/app/m/runly.purchases/purchases/orders/${order.id}` },
        partidas: lines.slice(0, 60).map((l, i) => ({ n: i + 1, lineId: l.id, descripcion: l.description, tipo: l.itemKind, unidad: l.unit, pedida: q4(l.quantity), recibida: q4(l.receivedQuantity), pendiente: q4(Math.max(0, Number(l.quantity) - Number(l.receivedQuantity))), precioUnitario: d(l.unitAmount), impuesto: d(l.taxAmount), total: d(l.total) })),
        partidasTotales: lines.length,
        resumenRecepcion: { partidasDeBienes: goods.length, completas: goods.filter((l) => Number(l.receivedQuantity) + 1e-9 >= Number(l.quantity)).length, pendientes: goods.filter((l) => Number(l.receivedQuantity) + 1e-9 < Number(l.quantity)).length },
        recepciones: receipts.map((r) => ({ receiptId: r.id, numero: r.number, fecha: day(r.receivedAt), estado: r.status })),
        facturas: invoices.map((i) => ({ invoiceId: i.id, numero: i.number, estado: i.status, moneda: i.currency, facturado: d(i.total), pagado: d(i.paidAmount), relacion: origin.get(i.id) === "AUTOMATIC" ? "explicita (automatica)" : "explicita (manual)" })),
        documentos: { total: fileLinks.length, visibles: visible.length, archivos: visible },
        nota: "Las remisiones no son una entidad aparte en Compras: la recepcion es el documento de entrada.",
      };
    },
  };

  const purchases_pending_delivery = {
    name: "purchases_pending_delivery",
    permission: "purchases.read",
    definition: {
      description: "Ordenes emitidas o parcialmente recibidas con cantidades pedidas, recibidas y pendientes (solo partidas de bienes), calculadas en el servidor. Filtra por proveedor o estado (ISSUED, PARTIALLY_RECEIVED). Pagina con offset.",
      parameters: { type: "object", properties: { supplierName: { type: "string" }, status: { type: "string", enum: OPEN_STATES }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: PAGE } } },
    },
    async run(args, actx) {
      const denied = mustRead(actx); if (denied) return denied;
      const sup = await supplierIds(actx.companyId, args?.supplierName); if (sup.error) return sup;
      const states = OPEN_STATES.includes(args?.status) ? [args.status] : OPEN_STATES;
      const offset = clamp(args?.offset, 0, 100000, 0), limit = clamp(args?.limit, 1, PAGE, PAGE);
      const base = Prisma.sql`FROM purchase_order o JOIN purchase_line l ON l.owner_id = o.id AND l.owner_type = 'PURCHASE_ORDER' AND l.company_id = o.company_id
        WHERE o.company_id = ${actx.companyId}::uuid AND o.status = ANY(${states}) AND COALESCE(l.item_kind,'GOODS') = 'GOODS' ${supplierFilter(sup.ids)}`;
      const [rows, totals] = await Promise.all([
        prisma.$queryRaw`SELECT o.id, o.number, o.status, o.currency, o.supplier_id, o.expected_date, SUM(l.quantity) AS ordered, SUM(l.received_quantity) AS received,
            SUM(GREATEST(l.quantity - l.received_quantity, 0)) AS pending, COUNT(*) FILTER (WHERE l.received_quantity < l.quantity) AS pending_lines, COUNT(*) AS goods_lines
          ${base} GROUP BY o.id HAVING COUNT(*) FILTER (WHERE l.received_quantity < l.quantity) > 0 ORDER BY o.expected_date ASC NULLS LAST, o.number ASC OFFSET ${offset} LIMIT ${limit}`,
        prisma.$queryRaw`SELECT COUNT(*)::int AS n FROM (SELECT o.id ${base} GROUP BY o.id HAVING COUNT(*) FILTER (WHERE l.received_quantity < l.quantity) > 0) t`,
      ]);
      const names = rows.length ? new Map((await prisma.contact.findMany({ where: { companyId: actx.companyId, id: { in: rows.map((r) => r.supplier_id).filter(Boolean) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name])) : new Map();
      const total = totals[0]?.n ?? 0;
      return {
        total, offset, siguiente: offset + rows.length < total ? offset + rows.length : null,
        nota: "Las cantidades se suman entre partidas solo como referencia; pueden tener unidades distintas. Revisa el detalle por partida con purchases_order_detail.",
        ordenes: rows.map((r) => ({ orderId: r.id, numero: r.number, estado: r.status, proveedor: names.get(r.supplier_id) ?? null, moneda: r.currency, entregaEsperada: day(r.expected_date), partidasDeBienes: Number(r.goods_lines), partidasPendientes: Number(r.pending_lines), pedida: q4(r.ordered), recibida: q4(r.received), pendiente: q4(r.pending), link: `/app/m/runly.purchases/purchases/orders/${r.id}` })),
      };
    },
  };

  const purchases_quantity_issues = {
    name: "purchases_quantity_issues",
    permission: "purchases.read",
    definition: {
      description: "Inconsistencias de cantidades en ordenes: recibido mayor que lo pedido, cantidad recibida distinta de la suma de sus recepciones netas de reversos, ordenes RECEIVED con partidas pendientes y ordenes sin recibir con recepciones. Solo lectura.",
      parameters: { type: "object", properties: { supplierName: { type: "string" }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: PAGE } } },
    },
    async run(args, actx) {
      const denied = mustRead(actx); if (denied) return denied;
      const sup = await supplierIds(actx.companyId, args?.supplierName); if (sup.error) return sup;
      const offset = clamp(args?.offset, 0, 100000, 0), limit = clamp(args?.limit, 1, PAGE, PAGE);
      const rows = await prisma.$queryRaw`
        WITH rev AS (SELECT receipt_line_id, SUM(quantity) AS qty FROM purchase_receipt_reversal_line WHERE company_id = ${actx.companyId}::uuid GROUP BY receipt_line_id),
        net AS (
          SELECT rl.order_line_id, SUM(rl.quantity - COALESCE(rev.qty, 0)) AS qty
          FROM purchase_receipt_line rl LEFT JOIN rev ON rev.receipt_line_id = rl.id WHERE rl.company_id = ${actx.companyId}::uuid GROUP BY rl.order_line_id),
        issues AS (
          SELECT o.id, o.number, o.status, l.id AS line_id, l.description,
            CASE WHEN l.received_quantity > l.quantity THEN 'RECIBIDO_MAYOR_QUE_PEDIDO'
                 WHEN l.received_quantity <> COALESCE(n.qty, 0) THEN 'RECIBIDO_DISTINTO_DE_RECEPCIONES'
                 WHEN o.status = 'RECEIVED' AND COALESCE(l.item_kind,'GOODS') = 'GOODS' AND l.received_quantity < l.quantity THEN 'ORDEN_RECIBIDA_CON_PENDIENTES' END AS issue,
            l.quantity, l.received_quantity, n.qty AS receipts_qty
          FROM purchase_order o JOIN purchase_line l ON l.owner_id = o.id AND l.owner_type = 'PURCHASE_ORDER' AND l.company_id = o.company_id LEFT JOIN net n ON n.order_line_id = l.id
          WHERE o.company_id = ${actx.companyId}::uuid ${supplierFilter(sup.ids)})
        SELECT *, COUNT(*) OVER ()::int AS total FROM issues WHERE issue IS NOT NULL ORDER BY number, line_id OFFSET ${offset} LIMIT ${limit}`;
      const total = rows[0]?.total ?? 0;
      return { total, offset, siguiente: offset + rows.length < total ? offset + rows.length : null, incidencias: rows.map((r) => ({ orderId: r.id, numero: r.number, estadoOrden: r.status, lineId: r.line_id, partida: r.description, tipo: r.issue, pedida: q4(r.quantity), recibidaRegistrada: q4(r.received_quantity), recibidaSegunRecepciones: q4(r.receipts_qty ?? 0) })) };
    },
  };

  const purchases_price_history = {
    name: "purchases_price_history",
    permission: "purchases.read",
    definition: {
      description: "Precios historicos de un producto o concepto en ordenes de compra (excluye borradores y canceladas): ultimas compras con fecha, proveedor y precio unitario, y minimo/maximo/ultimo por moneda. Nunca mezcla monedas.",
      parameters: { type: "object", properties: { search: { type: "string", description: "Texto de la descripcion de la partida." }, supplierName: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: PAGE } }, required: ["search"] },
    },
    async run(args, actx) {
      const denied = mustRead(actx); if (denied) return denied;
      const term = String(args?.search ?? "").trim();
      if (term.length < 2) return { error: "Indica el producto o concepto a buscar." };
      const sup = await supplierIds(actx.companyId, args?.supplierName); if (sup.error) return sup;
      const limit = clamp(args?.limit, 1, PAGE, 10);
      const base = Prisma.sql`FROM purchase_line l JOIN purchase_order o ON o.id = l.owner_id AND o.company_id = l.company_id
        WHERE l.company_id = ${actx.companyId}::uuid AND l.owner_type = 'PURCHASE_ORDER' AND o.status NOT IN ('DRAFT','CANCELLED') AND l.description ILIKE ${like(term)} AND l.unit_amount IS NOT NULL ${supplierFilter(sup.ids)}`;
      const [recent, stats] = await Promise.all([
        prisma.$queryRaw`SELECT o.id, o.number, o.currency, o.issue_date, o.supplier_id, l.description, l.unit, l.unit_amount ${base} ORDER BY o.issue_date DESC NULLS LAST, o.number DESC LIMIT ${limit}`,
        prisma.$queryRaw`SELECT o.currency, COUNT(*)::int AS n, MIN(l.unit_amount) AS min, MAX(l.unit_amount) AS max, (ARRAY_AGG(l.unit_amount ORDER BY o.issue_date DESC NULLS LAST, o.number DESC))[1] AS last ${base} GROUP BY o.currency ORDER BY o.currency`,
      ]);
      const names = recent.length ? new Map((await prisma.contact.findMany({ where: { companyId: actx.companyId, id: { in: recent.map((r) => r.supplier_id).filter(Boolean) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name])) : new Map();
      return {
        porMoneda: stats.map((s) => ({ moneda: s.currency, compras: s.n, minimo: d(s.min), maximo: d(s.max), ultimo: d(s.last) })),
        recientes: recent.map((r) => ({ orderId: r.id, numero: r.number, fecha: day(r.issue_date), proveedor: names.get(r.supplier_id) ?? null, concepto: r.description, unidad: r.unit, precioUnitario: d(r.unit_amount), moneda: r.currency })),
        nota: "Precios sin impuestos tal como se capturaron en cada orden; unidades distintas no son comparables entre si.",
      };
    },
  };

  return [purchases_order_detail, purchases_pending_delivery, purchases_quantity_issues, purchases_price_history];
}
