// runly.pos capability for MirAI (contract: docs/ai-context/mirai-module-capabilities.md).
// Read-only over the analytics service of the Analitica screen, so MirAI never says a figure the screen does not show.
// Same scope rule: without pos.analytics.all a person only gets their own sales, and the answer says so. Costs never travel.
// No actions: sales, refunds and shifts are done at the register. publicLookup: not applicable (private figures).
import { toLocalIso } from "@runly/core";
import { createPosAnalyticsService } from "./pos-analytics-service.js";
import { PosServiceError } from "./service-helpers.js";

const LIST_MAX = 30;
const TOP = 5;
const PERMISSION = "pos.analytics.read";
const GROUPS = { producto: "product", categoria: "category", dia: "day", semana: "week", mes: "month", hora: "hour", sucursal: "outlet", caja: "terminal", vendedor: "operator", forma_de_pago: "payment" };
const PERIOD = {
  from: { type: "string", description: "YYYY-MM-DD inclusive. Por defecto, hoy." },
  to: { type: "string", description: "YYYY-MM-DD inclusive. Por defecto, hoy." },
};

const figures = (r) => ({ ventasNetas: r.netTotal, numeroDeVentas: r.transactions, ticketPromedio: r.avgTicket });

export function createPosMiraiCapabilities({ prisma, analytics = createPosAnalyticsService({ prisma }), today = toLocalIso }) {
  const read = (fn) => async (args, actx) => {
    const scope = { actorId: actx.actorProfileId, all: Boolean(actx.isAdmin || actx.permissionSet?.has("pos.analytics.all")), costs: false };
    const day = today();
    const to = args?.to || (args?.from > day ? args.from : day);
    try {
      const out = await fn({ from: args?.from || to, to }, args ?? {}, actx.companyId, scope);
      return { ...out, ...(scope.all ? {} : { alcance: "Solo las operaciones de esta persona; no tiene permiso para ver las de todos." }) };
    } catch (err) {
      if (err instanceof PosServiceError) return { error: err.message };
      throw err;
    }
  };

  const pos_sales_summary = {
    name: "pos_sales_summary",
    permission: PERMISSION,
    definition: {
      description: "Cuanto se vendio en el punto de venta en un periodo (hoy si no se indica): total exacto con impuestos y ya sin devoluciones, numero de ventas, ticket promedio, comparacion con el periodo anterior igual de largo, formas de pago, sucursales y productos mas vendidos.",
      parameters: { type: "object", properties: PERIOD },
    },
    run: read(async (period, _args, companyId, scope) => {
      const r = await analytics.overview(companyId, period, scope);
      return {
        periodo: period, ...figures(r.current), impuestosIncluidos: r.current.netTax, devolucionesYCancelaciones: { devuelto: r.current.returns.total, cancelado: r.current.cancellations.total },
        periodoAnterior: { ...r.previousPeriod, ...figures(r.previous) },
        formasDePago: r.payments.map((p) => ({ nombre: p.name, cobrado: p.net })),
        sucursales: r.outlets.slice(0, TOP).map((o) => ({ nombre: o.label, ventasNetas: o.netTotal })),
        productosMasVendidos: r.topProducts.slice(0, TOP).map((p) => ({ nombre: p.label, ventasNetas: p.netTotal })),
        ...(r.scope.pendingSync ? { aviso: `${r.scope.pendingSync} operaciones de cajas instaladas aun no se envian y no estan sumadas.` } : {}),
      };
    }),
  };

  const pos_sales_by = {
    name: "pos_sales_by",
    permission: PERMISSION,
    definition: {
      description: "Ventas del punto de venta agrupadas (por producto, categoria, dia, hora, sucursal, caja, vendedor o forma de pago) en un periodo (hoy si no se indica). Sirve para saber que se vendio mas, a que hora o quien vendio. Devuelve el total exacto de grupos y hasta 30.",
      parameters: {
        type: "object",
        properties: { groupBy: { type: "string", enum: Object.keys(GROUPS) }, ...PERIOD, search: { type: "string", description: "Nombre del producto (solo con groupBy producto)." } },
        required: ["groupBy"],
      },
    },
    run: read(async (period, args, companyId, scope) => {
      const group = GROUPS[args.groupBy];
      if (!group) return { error: `groupBy debe ser uno de: ${Object.keys(GROUPS).join(", ")}.` };
      const r = await analytics.sales(companyId, { ...period, group, ...(args.search ? { search: String(args.search) } : {}) }, scope, { limit: LIST_MAX });
      return {
        periodo: period, agrupadoPor: args.groupBy, total: r.total,
        grupos: r.rows.slice(0, LIST_MAX).map((g) => (group === "payment" ? { nombre: g.label, cobrado: g.net } : { nombre: g.label, ...figures(g), ...(group === "product" ? { cantidades: g.quantities } : {}) })),
        // The service's totals cover the whole period, not only the searched product.
        ...(r.totals && !args.search ? { totales: figures(r.totals) } : {}),
      };
    }),
  };

  const pos_cash_shifts = {
    name: "pos_cash_shifts",
    permission: PERMISSION,
    definition: {
      description: "Turnos de caja abiertos en un periodo (hoy si no se indica): caja, quien abrio y cerro, si sigue abierta, efectivo esperado, contado y diferencia del corte. Total exacto y hasta 30.",
      parameters: { type: "object", properties: PERIOD },
    },
    run: read(async (period, _args, companyId, scope) => {
      const r = await analytics.cash(companyId, period, scope, { limit: LIST_MAX });
      return {
        periodo: period, total: r.total,
        turnos: r.rows.map((s) => ({ sessionId: s.id, caja: s.terminal, sucursal: s.outlet, estado: s.status === "OPEN" ? "abierta" : "cerrada", abrio: s.openedBy, apertura: s.openedAt, cerro: s.closedBy, cierre: s.closedAt, efectivoEsperado: s.expected, efectivoContado: s.counted, diferencia: s.difference })),
      };
    }),
  };

  return {
    moduleKey: "runly.pos",
    label: "Punto de venta",
    summary: "Ventas de las cajas: cuanto se vendio, comparacion con antes, productos, horas, vendedores, formas de pago y cortes de caja.",
    tools: [pos_sales_summary, pos_sales_by, pos_cash_shifts],
    actions: [],
    describeContext: async () => null,
  };
}
