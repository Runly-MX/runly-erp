// apps/api/src/routes/purchases/purchases-mirai-queries.js
//
// Exact runly.purchases tools for MirAI (spec 2026-09-30-mirai-remaining-
// modules §3 purchases): pending actions, document search, the approvals
// inbox and a spend summary with period comparison. Aggregates are computed
// in SQL/Prisma or exact JS arithmetic over the filtered rows, never left
// for the model to add up from a partial list.
import { Prisma } from "@prisma/client";
import { toLocalIso } from "@runly/core";
import { KINDS, supplierNames } from "../../services/purchases-shared.js";
import { hasCapability } from "../../services/purchases-service.js";
import { createPublicLookup } from "../../services/ai/public-lookup.js";

const LIST_MAX = 30;
const CASE_GATE = ["requests", "quotes", "approvals"];
const SEARCHABLE_KINDS = ["requests", "quotes", "orders", "receipts", "invoices", "cases"];
const day = (v) => v.toISOString().slice(0, 10); // eslint-disable-line no-restricted-syntax -- UTC-midnight DATE bounds
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function gateFor(kind) {
  return kind === "cases" ? CASE_GATE : KINDS[kind].capability;
}

function parseDateOnly(value) {
  if (!DATE_RE.test(String(value ?? ""))) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Current quarter (or the explicit from/to) and the immediately preceding
// period of the same length, for "este trimestre vs el anterior" questions.
function resolveRange(from, to) {
  if (from || to) {
    const start = parseDateOnly(from);
    const toDate = parseDateOnly(to ?? from);
    if (!start || !toDate) return { error: "Fechas invalidas; usa YYYY-MM-DD." };
    const end = new Date(toDate.getTime() + 24 * 60 * 60 * 1000);
    const prevEnd = start;
    const prevStart = new Date(start.getTime() - (end.getTime() - start.getTime()));
    return { current: { start, end }, previous: { start: prevStart, end: prevEnd } };
  }
  const today = new Date(`${toLocalIso()}T00:00:00.000Z`);
  const quarter = Math.floor(today.getUTCMonth() / 3);
  const start = new Date(Date.UTC(today.getUTCFullYear(), quarter * 3, 1));
  const end = new Date(Date.UTC(today.getUTCFullYear(), quarter * 3 + 3, 1));
  const prevStart = new Date(Date.UTC(today.getUTCFullYear(), quarter * 3 - 3, 1));
  return { current: { start, end }, previous: { start: prevStart, end: start } };
}

// Totals stay per currency: different currencies are never added. `rows` come from SQL aggregation (one row per group + currency).
const money = (v) => new Prisma.Decimal(v ?? 0).toFixed(2);
function foldGroups(rows, names) {
  const totals = new Map();
  const grupos = rows.map((r) => {
    const t = totals.get(r.currency) ?? { moneda: r.currency, total: new Prisma.Decimal(0), pagado: new Prisma.Decimal(0), documentos: 0 };
    t.total = t.total.plus(r.total ?? 0); t.pagado = t.pagado.plus(r.paid ?? 0); t.documentos += Number(r.n); totals.set(r.currency, t);
    return { grupo: r.grp == null ? "(sin dato)" : (names?.get(r.grp) ?? String(r.grp)), moneda: r.currency, total: money(r.total), pagado: r.paid == null ? undefined : money(r.paid), documentos: Number(r.n) };
  }).sort((x, y) => x.moneda.localeCompare(y.moneda) || Number(y.total) - Number(x.total));
  return { totalesPorMoneda: [...totals.values()].map((t) => ({ moneda: t.moneda, total: money(t.total), pagado: t.pagado.isZero() && !rows.some((r) => r.paid != null) ? undefined : money(t.pagado), documentos: t.documentos })), grupos };
}

export function createPurchasesMiraiQueries({ prisma, workflow, procurement, listing, assistantContext, publicLookup = createPublicLookup({ env: process.env }) }) {
  async function resolveSupplier(companyId, supplierName) {
    if (!supplierName) return { supplierId: undefined };
    const matches = await prisma.contact.findMany({
      where: { companyId, enabled: true, name: { contains: String(supplierName), mode: "insensitive" } },
      select: { id: true, name: true },
      take: 5,
    });
    if (matches.length === 1) return { supplierId: matches[0].id };
    if (!matches.length) return { error: `No encontre ningun proveedor llamado "${supplierName}".` };
    return { error: `Hay varios proveedores que coinciden con "${supplierName}": ${matches.map((m) => m.name).join(", ")}.` };
  }

  const purchases_pending = {
    name: "purchases_pending",
    permission: "purchases.read",
    definition: {
      description: "Que hay pendiente en Compras: aprobaciones por decidir, ordenes en borrador, facturas vencidas y ordenes por recibir.",
      parameters: { type: "object", properties: {} },
    },
    async run(args, actx) {
      const data = await assistantContext.pendingActions(actx.companyId);
      return {
        aprobacionesPendientes: data.pendingApprovals,
        ordenesEnBorrador: data.draftOrders,
        facturasVencidas: data.overdueInvoices,
        ordenesPorRecibir: data.awaitingReceipt,
      };
    },
  };

  const purchases_search_documents = {
    name: "purchases_search_documents",
    permission: "purchases.read",
    definition: {
      description: "Busca expedientes, solicitudes, cotizaciones, ordenes, recepciones o facturas de compras por numero, proveedor o estado. En ordenes, recepciones y facturas tambien encuentra el documento por el numero de activo, serie, modelo o numero de parte de sus inventarios.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: SEARCHABLE_KINDS, description: "Tipo de documento (por defecto orders)." },
          search: { type: "string", description: "Texto libre: folio, referencia, notas, serie o modelo. Varios valores separados por coma devuelven los documentos que coincidan con cualquiera." },
          status: { type: "string", description: "Uno o varios estados separados por coma (ej. DRAFT,ISSUED)." },
          supplierName: { type: "string", description: "Nombre del proveedor." },
        },
      },
    },
    async run(args, actx) {
      const kind = SEARCHABLE_KINDS.includes(args?.kind) ? args.kind : "orders";
      const supplier = await resolveSupplier(actx.companyId, args?.supplierName);
      if (supplier.error) return { error: supplier.error };
      // History stays searchable when the capability is off; the answer says so.
      const { capabilities } = await workflow.getCapabilities(actx.companyId);
      const capabilityEnabled = hasCapability(capabilities, gateFor(kind));
      const result = await listing.list(kind, actx.companyId, { search: args?.search, status: args?.status, supplierId: supplier.supplierId, pageSize: LIST_MAX });
      return {
        total: result.total,
        ...(capabilityEnabled ? {} : { nota: "Esta funcion esta desactivada en el flujo de compras: son documentos historicos de solo lectura." }),
        documentos: result.data.slice(0, LIST_MAX).map((row) => ({
          documentId: row.id,
          numero: row.reference ?? row.number,
          economicMode: row.economicMode,
          estado: row.status,
          proveedor: row.supplierName ?? null,
          total: row.total ?? null,
          moneda: row.currency ?? null,
          fecha: row.date ?? null,
          link: row.path,
        })),
      };
    },
  };

  const purchases_list_approvals = {
    name: "purchases_list_approvals",
    permission: "purchases.approval.decide",
    definition: {
      description: "Lista las aprobaciones de compras pendientes de decision, con su id, documento, proveedor y motivo.",
      parameters: { type: "object", properties: {} },
    },
    async run(args, actx) {
      let result;
      try {
        result = await procurement.listApprovals(actx.companyId, { status: "PENDING", pageSize: LIST_MAX });
      } catch (err) {
        return { error: err.message ?? "No se pudieron cargar las aprobaciones." };
      }
      return {
        total: result.total,
        aprobaciones: result.data.slice(0, LIST_MAX).map((a) => ({
          approvalId: a.id,
          tipo: a.ownerKind,
          numero: a.ownerNumber,
          proveedor: a.supplierName,
          total: a.ownerTotal,
          moneda: a.currency,
          motivo: a.reason,
          expediente: a.caseNumber,
          link: a.ownerPath,
        })),
      };
    },
  };

  const purchases_spend_summary = {
    name: "purchases_spend_summary",
    permission: "purchases.read",
    definition: {
      description: "Totales exactos de compras (facturadas u ordenadas), comparados contra el periodo anterior de la misma duracion (por defecto, este trimestre vs el anterior). Agrupa por proveedor, mes o estado.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["invoices", "orders"], description: "Documento a sumar (por defecto facturas, si estan habilitadas)." },
          supplierName: { type: "string" },
          from: { type: "string", description: "Fecha local YYYY-MM-DD, inicio del periodo actual (opcional)." },
          to: { type: "string", description: "Fecha local YYYY-MM-DD, fin del periodo actual (opcional)." },
          groupBy: { type: "string", enum: ["supplier", "month", "status"], description: "Como agrupar (por defecto supplier)." },
        },
      },
    },
    async run(args, actx) {
      const caps = await workflow.getCapabilities(actx.companyId).catch(() => ({ capabilities: {} }));
      const kind = ["invoices", "orders"].includes(args?.kind) ? args.kind : (caps.capabilities.invoices !== false ? "invoices" : "orders");
      const groupBy = ["supplier", "month", "status"].includes(args?.groupBy) ? args.groupBy : "supplier";
      const supplier = await resolveSupplier(actx.companyId, args?.supplierName);
      if (supplier.error) return { error: supplier.error };
      const range = resolveRange(args?.from, args?.to);
      if (range.error) return { error: range.error };

      const table = Prisma.raw(kind === "invoices" ? "purchase_invoice" : "purchase_order");
      const paid = kind === "invoices" ? Prisma.sql`SUM(paid_amount)` : Prisma.sql`NULL::numeric`;
      const dim = groupBy === "supplier" ? Prisma.sql`supplier_id::text` : groupBy === "status" ? Prisma.sql`status` : Prisma.sql`to_char(issue_date, 'YYYY-MM')`;
      const period = (r) => prisma.$queryRaw`SELECT ${dim} AS grp, currency, SUM(total) AS total, ${paid} AS paid, COUNT(*) AS n FROM ${table}
        WHERE company_id = ${actx.companyId}::uuid AND total IS NOT NULL AND status NOT IN ('CANCELLED','DRAFT') AND issue_date >= ${r.start} AND issue_date < ${r.end}
        ${supplier.supplierId ? Prisma.sql`AND supplier_id = ${supplier.supplierId}::uuid` : Prisma.empty} GROUP BY 1, 2`;
      const [currentRows, previousRows] = await Promise.all([period(range.current), period(range.previous)]);
      const names = groupBy === "supplier" ? await supplierNames(prisma, actx.companyId, [...currentRows, ...previousRows].map((r) => r.grp).filter(Boolean)) : null;
      const actual = foldGroups(currentRows, names), anterior = foldGroups(previousRows, names);
      const prev = new Map(anterior.totalesPorMoneda.map((t) => [t.moneda, Number(t.total)]));
      const variacionPorMoneda = actual.totalesPorMoneda.map((t) => ({ moneda: t.moneda, variacionPct: prev.get(t.moneda) > 0 ? Math.round(((Number(t.total) - prev.get(t.moneda)) / prev.get(t.moneda)) * 10000) / 100 : null }));
      return { documento: kind, significado: kind === "invoices" ? "Importe facturado (y pagado) de facturas no canceladas ni en borrador." : "Importe ORDENADO en ordenes emitidas (no implica recepcion, factura ni pago).", periodo: { actual: [day(range.current.start), day(range.current.end)], anterior: [day(range.previous.start), day(range.previous.end)] }, actual, anterior, variacionPorMoneda };
    },
  };

  const purchases_public_supplier_info = {
    name: "purchases_public_supplier_info",
    permission: "purchases.supplier.read",
    definition: {
      description: "Busca en internet informacion publica (sitio web) de un proveedor. Solo cuando el usuario lo pida explicitamente; nunca envia correos ni telefonos.",
      parameters: { type: "object", properties: { supplierId: { type: "string" } }, required: ["supplierId"] },
    },
    async run(args, actx) {
      if (!publicLookup?.enabled) return { error: "La busqueda en internet no esta configurada." };
      const supplier = await prisma.contact.findFirst({ where: { id: String(args?.supplierId ?? ""), companyId: actx.companyId }, select: { id: true, name: true, website: true } });
      if (!supplier) return { error: "No encontre ese proveedor, o no pertenece a esta empresa." };
      actx.turn ??= {};
      actx.turn.purchasesPublicLookupBudget ??= publicLookup.createTurnBudget();
      return publicLookup.lookup({ subject: { name: supplier.name, website: supplier.website }, budget: actx.turn.purchasesPublicLookupBudget });
    },
  };

  return [purchases_pending, purchases_search_documents, purchases_list_approvals, purchases_spend_summary, purchases_public_supplier_info];
}
