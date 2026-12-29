// F05-A Commerce Analytics routes. Permissions are enforced here (never only in the UI); the service restricts every
// query (aggregates, lists, details, exports) to the actor's own operations unless pos.analytics.all (or admin).
import { Hono } from 'hono';
import ExcelJS from 'exceljs';
import { createPosAnalyticsService } from './pos-analytics-service.js';
import { createPosCostService } from './pos-cost-service.js';
import { getActorId, getCompanyId, PosServiceError } from './service-helpers.js';

const csvCell = (v) => {
  if (v == null) return '';
  let s = String(v);
  // Spreadsheet formula injection: a leading = + - @ is neutralised with a quote.
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// Column titles of the exported files, in the words of the screen. A key without a title keeps its own name.
const EXPORT_HEADINGS = {
  id: 'ID', key: 'Clave', label: 'Nombre', section: 'Sección', concept: 'Concepto', amount: 'Importe', transactions: 'Transacciones', quantities: 'Cantidades',
  grossSales: 'Ventas brutas sin impuestos', discounts: 'Descuentos', salesAfterDiscounts: 'Ventas con descuento', tax: 'Impuestos', salesTotal: 'Ventas brutas con impuestos',
  'returns.documents': 'Devoluciones (número)', 'returns.subtotal': 'Devoluciones sin impuestos', 'returns.tax': 'Impuestos devueltos', 'returns.total': 'Devoluciones',
  'cancellations.documents': 'Cancelaciones (número)', 'cancellations.subtotal': 'Cancelaciones sin impuestos', 'cancellations.tax': 'Impuestos cancelados', 'cancellations.total': 'Cancelaciones',
  netSales: 'Ventas netas sin impuestos', netTax: 'Impuestos netos', netTotal: 'Ventas netas', cancelledTransactions: 'Transacciones canceladas', avgTicket: 'Ticket promedio',
  'cost.status': 'Información de costo', 'cost.coverage': 'Cobertura de costo (%)', 'cost.coveredRevenue': 'Venta con costo conocido', 'cost.cost': 'Costo histórico', 'cost.grossProfit': 'Utilidad bruta', 'cost.margin': 'Margen (%)',
  collected: 'Cobrado', refunded: 'Devuelto', net: 'Neto', name: 'Nombre', kind: 'Tipo',
  orderNumber: 'Número de venta', folio: 'Folio', paidAt: 'Fecha de cobro', outlet: 'Sucursal', terminal: 'Caja', operator: 'Operador', channel: 'Canal', source: 'Origen', status: 'Estado', currency: 'Moneda', total: 'Total', discount: 'Descuento', returned: 'Devuelto', cancelledAt: 'Fecha de cancelación',
  createdAt: 'Fecha', reason: 'Motivo', reasonCode: 'Código de motivo', saleFolio: 'Folio de la venta', orderId: 'ID de la venta', saleAt: 'Fecha de la venta', saleOperator: 'Quién vendió', documentOperator: 'Quién registró', coverage: 'Alcance',
  openedAt: 'Apertura', closedAt: 'Cierre', openedBy: 'Abrió', closedBy: 'Cerró', opening: 'Fondo inicial', cashSales: 'Cobros en efectivo', otherSales: 'Otros cobros', cashIn: 'Entradas', cashOut: 'Salidas', deliveries: 'Entregas de meseros', refundOut: 'Devoluciones en efectivo', expected: 'Esperado', counted: 'Contado', difference: 'Diferencia', returnedTotal: 'Devuelto en el turno', cancelledTotal: 'Cancelado en el turno', consistent: 'Cuadra con sus movimientos',
  sku: 'SKU', brand: 'Marca', unit: 'Unidad', category: 'Categoría', stock: 'Existencia', delegated: 'Apartado en cajas', availableCentral: 'Disponible central', soldInPeriod: 'Vendido en el periodo', noSales: 'Sin ventas', minStock: 'Existencia mínima', low: 'Existencia baja', lowRotation: 'Baja rotación', unitCost: 'Costo unitario', value: 'Valor',
  at: 'Fecha', product: 'Producto', quantity: 'Cantidad', code: 'Motivo', note: 'Nota', by: 'Registró',
};

export function createPosAnalyticsRouter({ prisma, requireAnyPermission }) {
  const app = new Hono();
  const svc = createPosAnalyticsService({ prisma });
  const costSvc = createPosCostService({ prisma });
  const can = (c, key) => { const u = c.get('userContext'); return Boolean(u?.isAdmin || u?.permissionSet?.has(key)); };
  const scopeOf = (c) => ({ actorId: getActorId(c), all: can(c, 'pos.analytics.all'), costs: can(c, 'pos.analytics.costs') });
  const guard = requireAnyPermission(['pos.analytics.read']);
  const run = (fn) => async (c) => {
    try { return c.json({ data: await fn(getCompanyId(c), c.req.query(), scopeOf(c), c) }); }
    catch (err) {
      if (err instanceof PosServiceError) return c.json({ error: err.message }, err.status);
      console.error('[pos/analytics]', err?.message ?? err);
      return c.json({ error: 'No se pudo generar el reporte.' }, 500);
    }
  };
  // Cost fields only travel to actors who may read them.
  const withoutCost = (scope, data) => { if (!scope.costs && data && typeof data === 'object') { const { cost: _c, ...rest } = data; return rest; } return data; };

  app.get('/pos/analytics/overview', guard, run(async (id, q, s) => withoutCost(s, await svc.overview(id, q, s))));
  app.get('/pos/analytics/sales', guard, run(async (id, q, s) => withoutCost(s, await svc.sales(id, q, s))));
  app.get('/pos/analytics/transactions', guard, run((id, q, s) => svc.transactions(id, q, s, { query: q })));
  app.get('/pos/analytics/transactions/:id', guard, run((id, _q, s, c) => svc.transactionDetail(id, c.req.param('id'), s)));
  app.get('/pos/analytics/returns', guard, run((id, q, s) => svc.returns(id, q, s)));
  app.get('/pos/analytics/cancellations', guard, run((id, q, s) => svc.cancellations(id, q, s)));
  app.get('/pos/analytics/cash', guard, run((id, q, s) => svc.cash(id, q, s)));
  app.get('/pos/analytics/inventory', guard, run((id, q, s) => svc.inventory(id, q, s)));
  app.get('/pos/analytics/waste', guard, run((id, q, s) => svc.waste(id, q, s)));
  app.get('/pos/analytics/profitability', requireAnyPermission(['pos.analytics.costs']), run((id, q, s) => svc.profitability(id, q, s)));

  // Cost management (pos.costs.manage): history is append-only, brand/minimum stock are analytics-only product fields.
  const manage = requireAnyPermission(['pos.costs.manage']);
  const act = (fn) => async (c) => {
    try { return c.json({ data: await fn(getCompanyId(c), getActorId(c), c) }); }
    catch (err) {
      if (err instanceof PosServiceError) return c.json({ error: err.message }, err.status);
      console.error('[pos/analytics/costs]', err?.message ?? err);
      return c.json({ error: 'No se pudo completar la operacion.' }, 500);
    }
  };
  const body = (c) => c.req.json().catch(() => ({}));
  app.get('/pos/analytics/costs', manage, act((id, _a, c) => costSvc.list(id, c.req.query())));
  app.put('/pos/analytics/costs/:productId', manage, act(async (id, a, c) => costSvc.setCost(id, a, c.req.param('productId'), await body(c))));
  app.patch('/pos/analytics/products/:productId', manage, act(async (id, a, c) => costSvc.setMeta(id, a, c.req.param('productId'), await body(c))));
  app.post('/pos/analytics/costs/backfill', manage, act(async (id, a, c) => costSvc.backfill(id, a, await body(c))));

  app.get('/pos/analytics/export', requireAnyPermission(['pos.analytics.export']), async (c) => {
    try {
      const scope = scopeOf(c);
      const q = c.req.query();
      const format = q.format === 'xlsx' ? 'xlsx' : 'csv';
      const out = await svc.exportRows(getCompanyId(c), q.report, q, scope);
      const columns = out.rows.length ? Object.keys(out.rows[0]) : [];
      const headings = columns.map((k) => EXPORT_HEADINGS[k] ?? k);
      const head = [`Reporte,${csvCell(out.title)}`, `Periodo,${out.filters.from} a ${out.filters.to}`, `Alcance,${out.scope.partial ? 'Parcial' : 'Completo'}${out.scope.pendingSync ? ` (${out.scope.pendingSync} operaciones pendientes de sincronizar)` : ''}`];
      const name = `analitica-${q.report}-${out.filters.from}-${out.filters.to}`;
      if (format === 'csv') {
        const lines = [...head, '', headings.map(csvCell).join(','), ...out.rows.map((r) => columns.map((k) => csvCell(r[k])).join(','))];
        return new Response(`﻿${lines.join('\r\n')}\r\n`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"`, 'Cache-Control': 'no-store' } });
      }
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(out.title.slice(0, 31));
      ws.addRow([out.title]); ws.addRow([`Periodo: ${out.filters.from} a ${out.filters.to}`]); ws.addRow([head[2].replace('Alcance,', 'Alcance: ')]); ws.addRow([]);
      ws.addRow(headings).font = { bold: true };
      // Text cells keep exact decimals as written; formula-looking text is neutralised like CSV.
      for (const r of out.rows) ws.addRow(columns.map((k) => { const v = r[k]; return typeof v === 'string' && /^[=+\-@]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v; }));
      const buffer = await wb.xlsx.writeBuffer();
      return new Response(buffer, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"`, 'Cache-Control': 'no-store' } });
    } catch (err) {
      if (err instanceof PosServiceError) return c.json({ error: err.message }, err.status);
      console.error('[pos/analytics/export]', err?.message ?? err);
      return c.json({ error: 'No se pudo exportar el reporte.' }, 500);
    }
  });
  return app;
}
