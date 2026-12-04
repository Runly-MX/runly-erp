// Purchases as Home query sources: purchase orders and supplier invoices, each
// behind its own read permission (purchases.order.read / purchases.invoice.read,
// the rule the Purchases screens use). Documents are counted, listed and grouped;
// amounts are not shown here: Purchases separates currencies and the documentary
// profile has none, so the Home never adds them up. Cancelled documents are left
// out. "Sin factura" / "sin orden" follow the purchase case, the only link
// between both documents the module models.

const ORDER_STATUS = {
  DRAFT: 'Borrador', PENDING_APPROVAL: 'Por aprobar', APPROVED: 'Aprobada', ISSUED: 'Emitida',
  PARTIALLY_RECEIVED: 'Recibida parcial', RECEIVED: 'Recibida', CLOSED: 'Cerrada', REGISTERED: 'Referencia registrada',
};
const INVOICE_STATUS = {
  DRAFT: 'Borrador', PENDING_APPROVAL: 'Por aprobar', PENDING: 'Por pagar', PARTIALLY_PAID: 'Pago parcial', PAID: 'Pagada', REGISTERED: 'Referencia registrada',
};
const ORDER_OPEN = ['PENDING_APPROVAL', 'APPROVED', 'ISSUED', 'PARTIALLY_RECEIVED'];
const INVOICE_OPEN = ['PENDING', 'PARTIALLY_PAID'];
const supplierCatalog = { model: 'contact', where: (ctx) => ({ companyId: ctx.companyId }) };
const day = (d) => d?.toISOString().slice(0, 10) ?? null; // eslint-disable-line no-restricted-syntax -- @db.Date values

export function createPurchasesSources({ prisma }) {
  // Cases holding a live document of the other kind ("orders without invoice" = order whose case has none).
  // shortcut: loads the case ids into a NOT IN list; fine for thousands of cases, move to a NOT EXISTS view past that.
  const LIVE_CASES = {
    purchase_invoice: (companyId) => prisma.$queryRaw`SELECT DISTINCT case_id AS id FROM purchase_invoice WHERE company_id = ${companyId}::uuid AND status <> 'CANCELLED'`,
    purchase_order: (companyId) => prisma.$queryRaw`SELECT DISTINCT case_id AS id FROM purchase_order WHERE company_id = ${companyId}::uuid AND status <> 'CANCELLED'`,
  };
  const casesWith = async (table, companyId) => (await LIVE_CASES[table](companyId)).map((r) => r.id);

  async function supplierNames(rows) {
    const ids = [...new Set(rows.map((r) => r.supplierId).filter(Boolean))];
    if (!ids.length) return new Map();
    return new Map((await prisma.contact.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  }

  const common = (kind, statuses) => ({
    module: 'runly.purchases', tool: 'purchases_search_documents', icon: 'ShoppingCart', label: 'Compras',
    path: `/app/m/runly.purchases/purchases/${kind}`, record: `/app/m/runly.purchases/purchases/${kind}/{id}`,
    ops: ['count', 'list', 'group'],
    base: (ctx) => ({ companyId: ctx.companyId, status: { not: 'CANCELLED' } }),
    dimensions: {
      status: { label: 'Estado', field: 'status', labels: statuses, empty: 'Sin estado', filter: 'status' },
      supplier: { label: 'Proveedor', field: 'supplierId', catalog: supplierCatalog, empty: 'Sin proveedor', filter: 'supplierId' },
      month: { label: 'Mes', series: true },
    },
    quick: ['status', 'supplier', 'month'],
    period: { field: 'createdAt', label: 'Registro' },
    periodLabel: 'registradas',
  });

  const orders = {
    ...common('orders', ORDER_STATUS), entity: 'order', permission: 'purchases.order.read', priority: 4,
    noun: ['orden de compra', 'órdenes de compra'], countLabel: 'Total de órdenes de compra', note: 'órdenes sin canceladas',
    words: ['orden|ordenes de compra', 'orden|ordenes', 'oc', 'compra|compras'],
    model: 'purchaseOrder',
    filters: {
      status: { label: 'Estado', field: 'status', values: ORDER_STATUS },
      supplierId: { label: 'Proveedor', field: 'supplierId', catalog: 'supplier' },
      open: { label: 'Pendientes', flag: true, where: () => ({ status: { in: ORDER_OPEN } }) },
      withoutInvoice: { label: 'Sin factura', flag: true, where: async (_, ctx) => ({ caseId: { notIn: await casesWith('purchase_invoice', ctx.companyId) } }) },
    },
    rules: [
      { w: 'sin factura|facturar|facturas', f: { withoutInvoice: true } },
      { w: 'pendiente|pendientes|abierta|abiertas', f: { open: true } },
      { w: 'en curso', f: { open: true } },
      { w: 'por aprobar', f: { status: 'PENDING_APPROVAL' } },
      { w: 'aprobada|aprobadas', f: { status: 'APPROVED' } },
      { w: 'emitida|emitidas', f: { status: 'ISSUED' } },
      { w: 'recibida|recibidas', f: { status: 'RECEIVED' } },
      { w: 'borrador|borradores', f: { status: 'DRAFT' } },
      { w: 'proveedor|proveedores', d: 'supplier' },
      { w: 'estado|estatus', d: 'status' },
      { w: 'mes|mensual|evolucion|tendencia', d: 'month' },
    ],
    filterWords: { open: { true: 'pendientes' }, withoutInvoice: { true: 'sin factura' }, status: ORDER_STATUS },
    list: {
      select: { id: true, number: true, status: true, supplierId: true, issueDate: true, expectedDate: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      prepare: async (rows) => { const names = await supplierNames(rows); return rows.map((r) => ({ ...r, supplier: names.get(r.supplierId) })); },
      columns: [
        { key: 'number', label: 'Folio', link: true, mono: true, value: (r) => r.number },
        { key: 'supplier', label: 'Proveedor', value: (r) => r.supplier },
        { key: 'status', label: 'Estado', value: (r) => ORDER_STATUS[r.status] ?? r.status },
        { key: 'issueDate', label: 'Fecha', value: (r) => day(r.issueDate) },
        { key: 'expectedDate', label: 'Entrega esperada', value: (r) => day(r.expectedDate) },
      ],
    },
  };

  const invoices = {
    ...common('invoices', INVOICE_STATUS), entity: 'invoice', permission: 'purchases.invoice.read', priority: 5,
    noun: ['factura', 'facturas'], countLabel: 'Total de facturas de compra', note: 'facturas de proveedor sin canceladas',
    words: ['factura|facturas de compra|proveedor', 'factura|facturas'],
    model: 'purchaseInvoice',
    filters: {
      status: { label: 'Estado', field: 'status', values: INVOICE_STATUS },
      supplierId: { label: 'Proveedor', field: 'supplierId', catalog: 'supplier' },
      open: { label: 'Por pagar', flag: true, where: () => ({ status: { in: INVOICE_OPEN } }) },
      overdue: { label: 'Vencidas', flag: true, where: () => ({ status: { in: INVOICE_OPEN }, dueDate: { lt: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`) } }) }, // eslint-disable-line no-restricted-syntax -- @db.Date
      withoutOrder: { label: 'Sin orden de compra', flag: true, where: async (_, ctx) => ({ caseId: { notIn: await casesWith('purchase_order', ctx.companyId) } }) },
    },
    rules: [
      { w: 'sin orden|oc de compra', f: { withoutOrder: true } },
      { w: 'sin orden|oc', f: { withoutOrder: true } },
      { w: 'por pagar', f: { open: true } },
      { w: 'pendiente|pendientes', f: { open: true } },
      { w: 'vencida|vencidas|atrasada|atrasadas', f: { overdue: true } },
      { w: 'pagada|pagadas', f: { status: 'PAID' } },
      { w: 'pago parcial', f: { status: 'PARTIALLY_PAID' } },
      { w: 'proveedor|proveedores', d: 'supplier' },
      { w: 'estado|estatus', d: 'status' },
      { w: 'mes|mensual|evolucion|tendencia', d: 'month' },
    ],
    filterWords: { open: { true: 'por pagar' }, overdue: { true: 'vencidas' }, withoutOrder: { true: 'sin orden de compra' }, status: INVOICE_STATUS },
    list: {
      select: { id: true, number: true, status: true, supplierId: true, issueDate: true, dueDate: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      prepare: async (rows) => { const names = await supplierNames(rows); return rows.map((r) => ({ ...r, supplier: names.get(r.supplierId) })); },
      columns: [
        { key: 'number', label: 'Folio', link: true, mono: true, value: (r) => r.number },
        { key: 'supplier', label: 'Proveedor', value: (r) => r.supplier },
        { key: 'status', label: 'Estado', value: (r) => INVOICE_STATUS[r.status] ?? r.status },
        { key: 'issueDate', label: 'Fecha', value: (r) => day(r.issueDate) },
        { key: 'dueDate', label: 'Vencimiento', value: (r) => day(r.dueDate) },
      ],
    },
  };
  return [orders, invoices];
}
