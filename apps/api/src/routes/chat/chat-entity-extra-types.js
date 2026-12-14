import { toLocalIso } from "@runly/core";

// Chat connectors for records that live in Prisma models without a dedicated
// getter the chat can reuse: purchase cases/orders/invoices and POS orders.
// Same normalized shapes as chat-entity-references-service.js (resolve) and
// chat-entity-search-service.js (search).

export const EXTRA_REFERENCE_PERMISSIONS = {
  purchase_case: "purchases.case.read",
  purchase_order: "purchases.order.read",
  purchase_invoice: "purchases.invoice.read",
  pos_order: "pos.orders.read",
  note: "notes.notes.read",
};

const STATUS_ES = {
  REGISTERED: "Referencia registrada",
  OPEN: "Abierto", CLOSED: "Cerrado", CANCELLED: "Cancelado", DRAFT: "Borrador", ISSUED: "Emitida",
  PENDING: "Pendiente", PAID: "Pagada", PARTIAL: "Pago parcial", APPROVED: "Aprobada", RECEIVED: "Recibida",
};
const statusLabel = (status) => STATUS_ES[String(status ?? "").toUpperCase()] ?? status ?? null;

function money(value, currency) {
  if (value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return `${n.toLocaleString("es-MX", { style: "currency", currency: currency || "MXN" })}`;
}

const dateOnly = (value) => (value ? toLocalIso(new Date(value)) : null);
const compact = (rows) => rows.filter((row) => row.value !== null && row.value !== undefined && row.value !== "");

export function createChatExtraEntityTypes({ prisma }) {
  const terms = (q) => String(q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 5);
  const containsAny = (fields, word) => ({ OR: fields.map((field) => ({ [field]: { contains: word, mode: "insensitive" } })) });
  const whereTerms = (q, fields) => (terms(q).length ? { AND: terms(q).map((word) => containsAny(fields, word)) } : {});

  const caseOption = (row) => ({
    entityType: "purchase_case", recordId: row.id, label: `${row.number} · ${row.title}`,
    subtitle: [statusLabel(row.status), money(row.estimatedTotal, row.currency)].filter(Boolean).join(" · ") || null,
  });
  const orderOption = (row) => ({
    entityType: "purchase_order", recordId: row.id, label: `Orden ${row.number}`,
    subtitle: [statusLabel(row.status), money(row.total, row.currency), row.supplierReference].filter(Boolean).join(" · ") || null,
  });
  const invoiceOption = (row) => ({
    entityType: "purchase_invoice", recordId: row.id, label: `Factura ${row.number}`,
    subtitle: [statusLabel(row.status), money(row.total, row.currency), row.fiscalUuid ? row.fiscalUuid.slice(0, 8) : null].filter(Boolean).join(" · ") || null,
  });
  const posOption = (row) => ({
    entityType: "pos_order", recordId: row.id, label: `Pedido #${row.orderNumber}${row.customerName ? ` · ${row.customerName}` : ""}`,
    subtitle: [row.status, money(row.totalAmount, "MXN")].filter(Boolean).join(" · ") || null,
  });

  const noteOption = (row) => ({
    entityType: "note", recordId: row.id, label: row.title || "Sin título",
    subtitle: row.content_text ? String(row.content_text).slice(0, 80) : null,
  });

  // Notes are private per user: only notes the actor owns or was shared, in
  // this company (or personal), never trashed.
  async function findNotes({ companyId, profileId, recordId = null, q = "", take }) {
    if (!profileId) return [];
    const pattern = `%${terms(q).join("%")}%`;
    return prisma.$queryRaw`
      SELECT n.id, n.title, LEFT(n.content_text, 300) AS content_text, n.updated_at
      FROM notes n
      WHERE n.deleted_at IS NULL AND n.is_trashed IS NOT TRUE
        AND (n.company_id = ${companyId}::uuid OR n.company_id IS NULL)
        AND (${recordId}::uuid IS NULL OR n.id = ${recordId}::uuid)
        AND (${pattern} = '%%' OR atlas_unaccent(n.title) ILIKE atlas_unaccent(${pattern}) OR atlas_unaccent(n.content_text) ILIKE atlas_unaccent(${pattern}))
        AND public.runly_note_user_access(n.id, ${profileId}::uuid, false)
      ORDER BY n.updated_at DESC
      LIMIT ${take}
    `;
  }

  async function search(entityType, companyId, q, limit, profileId) {
    const take = Math.min(Math.max(limit, 1), 30);
    if (entityType === "note") return (await findNotes({ companyId, profileId, q, take })).map(noteOption);
    if (entityType === "purchase_case") {
      const rows = await prisma.purchaseCase.findMany({
        where: { companyId, ...whereTerms(q, ["number", "title", "description"]) },
        orderBy: { createdAt: "desc" }, take,
      });
      return rows.map(caseOption);
    }
    if (entityType === "purchase_order") {
      const caseIds = terms(q).length
        ? (await prisma.purchaseCase.findMany({ where: { companyId, ...whereTerms(q, ["title", "number"]) }, select: { id: true }, take: 50 })).map((c) => c.id)
        : [];
      const rows = await prisma.purchaseOrder.findMany({
        where: terms(q).length
          ? { companyId, OR: [whereTerms(q, ["number", "supplierReference", "notes"]), ...(caseIds.length ? [{ caseId: { in: caseIds } }] : [])] }
          : { companyId },
        orderBy: { createdAt: "desc" }, take,
      });
      return rows.map(orderOption);
    }
    if (entityType === "purchase_invoice") {
      const rows = await prisma.purchaseInvoice.findMany({
        where: { companyId, ...whereTerms(q, ["number", "fiscalUuid", "notes", "paymentReference"]) },
        orderBy: { createdAt: "desc" }, take,
      });
      return rows.map(invoiceOption);
    }
    if (entityType === "pos_order") {
      const words = terms(q);
      const number = words.length === 1 && /^#?\d+$/.test(words[0]) ? Number(words[0].replace("#", "")) : null;
      const rows = await prisma.posOrder.findMany({
        where: words.length
          ? { companyId, OR: [
            ...(number !== null ? [{ orderNumber: number }] : []),
            whereTerms(q, ["customerName", "customerPhone", "externalOrderId", "notes"]),
          ] }
          : { companyId },
        orderBy: { openedAt: "desc" }, take,
      });
      return rows.map(posOption);
    }
    return null;
  }

  // Returns the card snapshot (+ `details` for the preview popover) or null.
  async function resolve(entityType, companyId, recordId, profileId) {
    if (entityType === "note") {
      const [row] = await findNotes({ companyId, profileId, recordId, take: 1 });
      if (!row) return null;
      return {
        ...noteOption(row), title: row.title || "Sin título",
        url: `/app/m/runly.notes/notes?note=${recordId}`,
        details: compact([{ label: "Actualizada", value: dateOnly(row.updated_at) }]),
      };
    }
    if (entityType === "purchase_case") {
      const row = await prisma.purchaseCase.findFirst({ where: { id: recordId, companyId } });
      if (!row) return null;
      return {
        ...caseOption(row), entityType, recordId, title: `${row.number} · ${row.title}`,
        url: `/app/m/runly.purchases/purchases/cases/${recordId}`, status: row.status, statusLabel: statusLabel(row.status),
        details: compact([
          { label: "Folio", value: row.number }, { label: "Estado", value: statusLabel(row.status) },
          { label: "Total estimado", value: money(row.estimatedTotal, row.currency) },
          { label: "Descripción", value: row.description }, { label: "Creado", value: dateOnly(row.createdAt) },
        ]),
      };
    }
    if (entityType === "purchase_order") {
      const row = await prisma.purchaseOrder.findFirst({ where: { id: recordId, companyId } });
      if (!row) return null;
      // Supplier and reception summary come from the order's own rows (never from text or OCR matches).
      const [supplier, lines] = await Promise.all([
        row.supplierId ? prisma.contact.findFirst({ where: { id: row.supplierId, companyId }, select: { name: true } }) : null,
        prisma.purchaseLine.findMany({ where: { companyId, ownerType: "PURCHASE_ORDER", ownerId: recordId }, select: { quantity: true, receivedQuantity: true, itemKind: true, unit: true } }),
      ]);
      const goods = lines.filter((l) => (l.itemKind ?? "GOODS") === "GOODS");
      const complete = goods.filter((l) => Number(l.receivedQuantity) + 1e-9 >= Number(l.quantity)).length;
      // Pending quantity per literal unit; different units are never added together.
      const pendingByUnit = new Map();
      for (const l of goods) { const left = Number(l.quantity) - Number(l.receivedQuantity); if (left > 1e-9) { const u = String(l.unit ?? "").trim().toLowerCase() || "sin unidad"; pendingByUnit.set(u, (pendingByUnit.get(u) ?? 0) + left); } }
      const pendingText = [...pendingByUnit].map(([u, q]) => `${Math.round(q * 10000) / 10000} ${u}`).join(" · ");
      return {
        ...orderOption(row), entityType, recordId, title: `Orden ${row.number}`,
        url: `/app/m/runly.purchases/purchases/orders/${recordId}`, status: row.status, statusLabel: statusLabel(row.status),
        details: compact([
          { label: "Folio", value: row.number }, { label: "Proveedor", value: supplier?.name }, { label: "Estado", value: statusLabel(row.status) },
          { label: "Moneda", value: row.currency }, { label: "Total", value: money(row.total, row.currency) }, { label: "Fecha", value: dateOnly(row.issueDate) },
          { label: "Partidas", value: lines.length ? String(lines.length) : null },
          { label: "Recepción", value: goods.length ? `${complete} de ${goods.length} partidas de bienes recibidas por completo` : null },
          { label: "Pendiente de recibir", value: pendingText || null },
          { label: "Entrega estimada", value: dateOnly(row.expectedDate) }, { label: "Referencia", value: row.supplierReference },
          { label: "Condiciones de pago", value: row.paymentTerms }, { label: "Notas", value: row.notes },
        ]),
      };
    }
    if (entityType === "purchase_invoice") {
      const row = await prisma.purchaseInvoice.findFirst({ where: { id: recordId, companyId } });
      if (!row) return null;
      return {
        ...invoiceOption(row), entityType, recordId, title: `Factura ${row.number}`,
        url: `/app/m/runly.purchases/purchases/invoices/${recordId}`, status: row.status, statusLabel: statusLabel(row.status),
        details: compact([
          { label: "Folio", value: row.number }, { label: "Estado", value: statusLabel(row.status) },
          { label: "Total", value: money(row.total, row.currency) }, { label: "Pagado", value: money(row.paidAmount, row.currency) },
          { label: "Fecha", value: dateOnly(row.issueDate) }, { label: "Vence", value: dateOnly(row.dueDate) },
          { label: "UUID fiscal", value: row.fiscalUuid }, { label: "Notas", value: row.notes },
        ]),
      };
    }
    if (entityType === "pos_order") {
      const row = await prisma.posOrder.findFirst({ where: { id: recordId, companyId } });
      if (!row) return null;
      return {
        ...posOption(row), entityType, recordId, title: `Pedido #${row.orderNumber}`,
        url: "/app/m/runly.pos/pos/orders", status: row.status, statusLabel: row.status,
        details: compact([
          { label: "Pedido", value: `#${row.orderNumber}` }, { label: "Estado", value: row.status },
          { label: "Total", value: money(row.totalAmount, "MXN") }, { label: "Pagado", value: money(row.paidAmount, "MXN") },
          { label: "Cliente", value: row.customerName }, { label: "Teléfono", value: row.customerPhone },
          { label: "Abierto", value: dateOnly(row.openedAt) }, { label: "Notas", value: row.notes },
        ]),
      };
    }
    return null;
  }

  return { search, resolve };
}
