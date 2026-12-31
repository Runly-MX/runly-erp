// Deterministic runly.purchases reads for MirAI (order detail, pending receipt, quantity inconsistencies, price history).
// Every figure is computed in SQL or exact Decimal arithmetic over the filtered rows and returned per currency: currencies are never
// added together, and ordered / received / invoiced / paid stay separate quantities. Nothing here writes, and nothing returns a
// signed URL or file bytes: documents are listed by name only, through the files service so restricted files stay hidden.
import { Prisma } from "@prisma/client";
import { createFilesService } from "../../services/files-service.js";
import { orderSummaryOfInvoice } from "../../services/purchase-relation-cascade.js";
import { documentsByFolio } from "../../services/purchase-relation-gaps.js";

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
  const mustRead = (actx) => (actx.can("purchases.order.read") ? null : { error: "No tienes permiso para consultar órdenes de compra." });
  const noun = { order: "la orden", invoice: "la factura" };
  // One document by folio (case-insensitive, internal number or documentary reference), or a readable error.
  async function oneByFolio(companyId, kind, folio) {
    const rows = await documentsByFolio(prisma, companyId, kind, folio);
    if (!rows.length) return { error: `No encontré ${noun[kind]} ${folio}.` };
    if (rows.length > 1) return { error: `Hay ${rows.length} documentos con el folio ${folio}. Ábrelo desde Compras para elegir el correcto.` };
    return { doc: rows[0] };
  }
  const orderWhere = async (args, companyId) => {
    if (UUID.test(String(args?.orderId ?? ""))) return { where: { id: args.orderId, companyId } };
    if (!args?.orderNumber) return { error: "Indica orderId o el número de la orden (de purchases_search_documents)." };
    const found = await oneByFolio(companyId, "order", String(args.orderNumber));
    return found.error ? found : { where: { id: found.doc.id, companyId } };
  };

  const purchases_order_detail = {
    name: "purchases_order_detail",
    permission: "purchases.read",
    definition: {
      description: "Detalle de UNA orden de compra: proveedor, estado, moneda e importes, partidas con cantidad pedida/recibida/pendiente, recepciones, facturas relacionadas y documentos. Usa orderId o el numero de la orden.",
      parameters: { type: "object", properties: { orderId: { type: "string" }, orderNumber: { type: "string" } } },
    },
    async run(args, actx) {
      const denied = mustRead(actx); if (denied) return denied;
      const target = await orderWhere(args, actx.companyId); if (target.error) return target;
      const { where } = target;
      const order = await prisma.purchaseOrder.findFirst({ where });
      if (!order) return { error: "No encontre esa orden de compra, o no pertenece a esta empresa." };
      const [lines, receipts, relations, supplier, fileLinks] = await Promise.all([
        prisma.purchaseLine.findMany({ where: { companyId: actx.companyId, ownerType: "PURCHASE_ORDER", ownerId: order.id }, orderBy: { sortOrder: "asc" } }),
        prisma.purchaseReceipt.findMany({ where: { companyId: actx.companyId, orderId: order.id }, orderBy: { receivedAt: "asc" }, select: { id: true, number: true, receivedAt: true, status: true } }),
        prisma.entityRelation.findMany({ where: { companyId: actx.companyId, sourceType: "purchase_invoice", targetType: "purchase_order", targetId: order.id, relationType: "BILLED_FROM" }, select: { sourceId: true, relationType: true, origin: true } }),
        order.supplierId ? prisma.contact.findFirst({ where: { id: order.supplierId, companyId: actx.companyId }, select: { name: true } }) : null,
        actx.can("files.assets.read") ? prisma.purchaseFile.findMany({ where: { companyId: actx.companyId, ownerType: "PURCHASE_ORDER", ownerId: order.id }, select: { fileAssetId: true }, take: 50 }) : [],
      ]);
      const invoices = relations.length && actx.can("purchases.invoice.read")
        ? await prisma.purchaseInvoice.findMany({ where: { companyId: actx.companyId, id: { in: relations.map((r) => r.sourceId) } }, select: { id: true, number: true, status: true, total: true, paidAmount: true, currency: true } })
        : [];
      const origin = new Map(relations.map((r) => [r.sourceId, r.origin]));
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
      description: "Ordenes emitidas o parcialmente recibidas con cantidades pedidas, recibidas y pendientes POR UNIDAD DE MEDIDA (solo partidas de bienes), calculadas en el servidor; nunca suma unidades distintas ni convierte entre ellas. Incluye totales por unidad, ordenes afectadas y el detalle exacto de partidas pendientes. Filtra por proveedor o estado (ISSUED, PARTIALLY_RECEIVED). Pagina con offset.",
      parameters: { type: "object", properties: { supplierName: { type: "string" }, status: { type: "string", enum: OPEN_STATES }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: PAGE } } },
    },
    async run(args, actx) {
      const denied = mustRead(actx); if (denied) return denied;
      const sup = await supplierIds(actx.companyId, args?.supplierName); if (sup.error) return sup;
      const states = OPEN_STATES.includes(args?.status) ? [args.status] : OPEN_STATES;
      const offset = clamp(args?.offset, 0, 100000, 0), limit = clamp(args?.limit, 1, PAGE, PAGE);
      // One row per (order, unit key). The unit key is the literal unit text (trimmed, case-folded); there is no unit-equivalence table in the ERP, so no conversion exists.
      const grouped = Prisma.sql`WITH g AS (
          SELECT o.id, o.number, o.status, o.currency, o.supplier_id, o.expected_date, COALESCE(NULLIF(lower(btrim(l.unit)), ''), '(sin unidad)') AS unit,
            SUM(l.quantity) AS ordered, SUM(l.received_quantity) AS received, SUM(GREATEST(l.quantity - l.received_quantity, 0)) AS pending,
            COUNT(*) FILTER (WHERE l.received_quantity < l.quantity) AS pending_lines
          FROM purchase_order o JOIN purchase_line l ON l.owner_id = o.id AND l.owner_type = 'PURCHASE_ORDER' AND l.company_id = o.company_id
          WHERE o.company_id = ${actx.companyId}::uuid AND o.status = ANY(${states}) AND COALESCE(l.item_kind,'GOODS') = 'GOODS' ${supplierFilter(sup.ids)}
          GROUP BY o.id, 7 HAVING COUNT(*) FILTER (WHERE l.received_quantity < l.quantity) > 0)`;
      const [rows, units, count] = await Promise.all([
        prisma.$queryRaw`${grouped} SELECT id, number, status, currency, supplier_id, expected_date, SUM(pending_lines)::int AS pending_lines,
            jsonb_agg(jsonb_build_object('unidad', unit, 'pedida', ordered, 'recibida', received, 'pendiente', pending, 'partidasPendientes', pending_lines) ORDER BY unit) AS units
          FROM g GROUP BY id, number, status, currency, supplier_id, expected_date ORDER BY expected_date ASC NULLS LAST, number ASC OFFSET ${offset} LIMIT ${limit}`,
        prisma.$queryRaw`${grouped} SELECT unit, SUM(pending) AS pending, SUM(pending_lines)::int AS pending_lines, COUNT(DISTINCT id)::int AS orders FROM g GROUP BY unit ORDER BY unit`,
        prisma.$queryRaw`${grouped} SELECT COUNT(DISTINCT id)::int AS n FROM g`,
      ]);
      const ids = rows.map((r) => r.id);
      const [names, lineRows] = await Promise.all([
        rows.length ? prisma.contact.findMany({ where: { companyId: actx.companyId, id: { in: rows.map((r) => r.supplier_id).filter(Boolean) } }, select: { id: true, name: true } }).then((cs) => new Map(cs.map((c) => [c.id, c.name]))) : new Map(),
        ids.length ? prisma.$queryRaw`SELECT l.id, l.owner_id, l.description, l.unit, l.quantity, l.received_quantity, l.sort_order FROM purchase_line l
          WHERE l.company_id = ${actx.companyId}::uuid AND l.owner_type = 'PURCHASE_ORDER' AND l.owner_id = ANY(${ids}::uuid[]) AND COALESCE(l.item_kind,'GOODS') = 'GOODS' AND l.received_quantity < l.quantity
          ORDER BY l.owner_id, l.sort_order LIMIT 300` : [],
      ]);
      const byOrder = new Map();
      for (const l of lineRows) (byOrder.get(l.owner_id) ?? byOrder.set(l.owner_id, []).get(l.owner_id)).push({ lineId: l.id, partida: l.description, unidad: l.unit ?? "(sin unidad)", pedida: q4(l.quantity), recibida: q4(l.received_quantity), pendiente: q4(Number(l.quantity) - Number(l.received_quantity)) });
      const total = count[0]?.n ?? 0;
      return {
        total, offset, siguiente: offset + rows.length < total ? offset + rows.length : null,
        totalesPorUnidad: units.map((u) => ({ unidad: u.unit, pendiente: q4(u.pending), partidasPendientes: u.pending_lines, ordenes: u.orders })),
        nota: "Las cantidades se agrupan por unidad de medida tal como se capturo; no se suman unidades distintas ni se convierten (el ERP no define equivalencias).",
        ordenes: rows.map((r) => ({ orderId: r.id, numero: r.number, estado: r.status, proveedor: names.get(r.supplier_id) ?? null, moneda: r.currency, entregaEsperada: day(r.expected_date), partidasPendientes: r.pending_lines,
          porUnidad: r.units.map((u) => ({ unidad: u.unidad, pedida: q4(u.pedida), recibida: q4(u.recibida), pendiente: q4(u.pendiente), partidasPendientes: u.partidasPendientes })),
          partidas: byOrder.get(r.id) ?? [], link: `/app/m/runly.purchases/purchases/orders/${r.id}` })),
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

  const purchases_order_items = {
    name: "purchases_order_items",
    permission: "purchases.read",
    definition: {
      description: "Equipos recibidos de UNA orden de compra (vinculo real orden -> equipo creado desde la partida): nombre, numero de serie, numero de activo, estado y partida de origen. Usa orderId o el numero de la orden. Si no hay vinculos lo dice: nunca se infieren por nombre.",
      parameters: { type: "object", properties: { orderId: { type: "string" }, orderNumber: { type: "string" }, offset: { type: "integer", minimum: 0 } } },
    },
    async run(args, actx) {
      const denied = mustRead(actx); if (denied) return denied;
      const target = await orderWhere(args, actx.companyId); if (target.error) return target;
      const { where } = target;
      const order = await prisma.purchaseOrder.findFirst({ where, select: { id: true, number: true } });
      if (!order) return { error: "No encontre esa orden de compra, o no pertenece a esta empresa." };
      const rels = await prisma.entityRelation.findMany({ where: { companyId: actx.companyId, sourceType: "purchase_order", sourceId: order.id, targetType: "inventory_item" }, select: { targetId: true, metadata: true }, take: 500 });
      if (!rels.length) return { orden: order.number, total: 0, equipos: [], nota: "Esta orden no tiene articulos de inventario vinculados: la recepcion por si sola no crea articulos ni numeros de serie." };
      if (!actx.can("inventory.item.read")) return { orden: order.number, total: rels.length, equipos: [], nota: "Hay articulos vinculados, pero no tienes permiso para ver Inventario." };
      const offset = clamp(args?.offset, 0, 100000, 0);
      const items = await prisma.invItem.findMany({ where: { companyId: actx.companyId, id: { in: rels.map((r) => r.targetId) }, enabled: true }, select: { id: true, name: true, serialNumber: true, assetTag: true, adminStatus: true }, orderBy: { name: "asc" }, skip: offset, take: PAGE });
      const line = new Map(rels.map((r) => [r.targetId, r.metadata?.purchaseLineId ?? null]));
      return { orden: order.number, total: rels.length, siguiente: offset + items.length < rels.length ? offset + items.length : null,
        equipos: items.map((i) => ({ itemId: i.id, nombre: i.name, serie: i.serialNumber, activo: i.assetTag, estado: i.adminStatus, partida: line.get(i.id) })) };
    },
  };

  const purchases_document_links = {
    name: "purchases_document_links",
    permission: "purchases.read",
    definition: {
      description: "De UNA factura u orden de compra, por folio: la orden que factura (si es factura) y los inventarios que tiene relacionados.",
      parameters: { type: "object", properties: { kind: { type: "string", enum: ["order", "invoice"] }, number: { type: "string" } }, required: ["kind", "number"] },
    },
    async run(args, actx) {
      const kind = args?.kind === "invoice" ? "invoice" : "order";
      if (!actx.can(`purchases.${kind}.read`)) return { error: `No tienes permiso para consultar ${kind === "order" ? "órdenes" : "facturas"} de compra.` };
      const found = await oneByFolio(actx.companyId, kind, String(args?.number ?? "").trim()); if (found.error) return found;
      const { doc } = found;
      const out = { documento: { id: doc.id, numero: doc.reference ?? doc.number, estado: doc.status } };
      if (kind === "invoice" && actx.can("purchases.order.read")) {
        const order = await orderSummaryOfInvoice(prisma, actx.companyId, doc.id);
        out.orden = order && { id: order.id, numero: order.number, proveedor: order.supplierName };
      }
      if (actx.can("inventory.item.read")) {
        const rels = await prisma.entityRelation.findMany({
          where: { companyId: actx.companyId, sourceType: `purchase_${kind}`, sourceId: doc.id, targetType: "inventory_item", relationType: kind === "order" ? "PURCHASED_IN" : "INVOICED_ITEM" },
          select: { targetId: true },
        });
        const where = { companyId: actx.companyId, id: { in: rels.map((r) => r.targetId) }, enabled: true };
        const [total, items] = rels.length ? await Promise.all([
          prisma.invItem.count({ where }),
          prisma.invItem.findMany({ where, select: { id: true, name: true, serialNumber: true, assetTag: true }, orderBy: { name: "asc" }, take: 20 }),
        ]) : [0, []];
        out.equipos = { total, lista: items.map((i) => ({ id: i.id, nombre: i.name, serie: i.serialNumber, activo: i.assetTag })) };
      }
      return out;
    },
  };

  return [purchases_document_links, purchases_order_detail, purchases_order_items, purchases_pending_delivery, purchases_quantity_issues, purchases_price_history];
}
