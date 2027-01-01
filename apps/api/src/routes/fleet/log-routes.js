import { Hono } from "hono";
import { resolveCompanyBranding } from "../../services/pdf-branding-service.js";
import { MAX_EXPORT_ROWS } from "./export-request.js";
import { FleetServiceError } from "./fleet-service.js";
import { buildLogExcelBuffer, buildLogPdfBuffer } from "./log-export.js";
import { createFleetLedgerBridge } from "./log-ledger-bridge.js";
import { createFleetLogService } from "./log-service.js";
import { finishTripSchema, logEntrySchema, logLedgerSchema, logQuerySchema } from "./validators.js";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function parse(schema, value) {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new FleetServiceError(issue.code === "custom" ? issue.message : `Revisa el dato ${issue.path.join(".") || "enviado"}: ${issue.message}`, 400);
}

export function createFleetLogRouter({ prisma, requirePermission }) {
  const app = new Hono();
  const ledger = createFleetLedgerBridge({ prisma });
  const service = createFleetLogService({ prisma, ledger });

  const handle = (fallback, run) => async (c) => {
    try {
      const companyId = c.get("companyId");
      if (typeof companyId !== "string" || !companyId.trim()) throw new FleetServiceError("Empresa activa requerida.", 400);
      const context = { companyId: companyId.trim(), actorId: c.get("userContext")?.profile?.id ?? null, id: c.req.param("id") };
      const result = await run(c, context);
      return result instanceof Response ? result : c.json(result);
    } catch (err) {
      if (err instanceof FleetServiceError) return c.json({ error: err.message }, err.status);
      console.error("[runly.fleet] log error", { path: c.req.path, message: err?.message });
      return c.json({ error: fallback }, 500);
    }
  };
  const body = (c, schema) => c.req.json().catch(() => null).then((value) => parse(schema, value));

  app.get("/fleet/log", requirePermission("fleet.log.read"), handle("No se pudo cargar la bitácora.", (c, { companyId }) =>
    service.listEntries({ companyId, filters: parse(logQuerySchema, c.req.query()), page: c.req.query("page"), pageSize: c.req.query("pageSize") })));

  app.get("/fleet/log/summary", requirePermission("fleet.log.read"), handle("No se pudo calcular el resumen de la bitácora.", async (c, { companyId }) => ({
    data: await service.getSummary({ companyId, filters: parse(logQuerySchema, c.req.query()) }),
  })));

  app.get("/fleet/log/options", requirePermission("fleet.log.read"), handle("No se pudieron cargar los vehículos.", async (_c, { companyId }) => ({
    data: await service.getOptions({ companyId }),
  })));

  app.get("/fleet/log/export", requirePermission("fleet.log.read"), handle("No se pudo generar el reporte.", async (c, { companyId }) => {
    const filters = parse(logQuerySchema, c.req.query());
    const pdf = c.req.query("format") === "pdf";
    const [summary, list, branding] = await Promise.all([
      service.getSummary({ companyId, filters }),
      service.listEntries({ companyId, filters, page: 1, pageSize: MAX_EXPORT_ROWS, maxPageSize: MAX_EXPORT_ROWS }),
      resolveCompanyBranding({ prisma, companyId }),
    ]);
    const report = { filters, summary, entries: list.data, totalEntries: list.pagination.total, branding };
    const buffer = pdf ? await buildLogPdfBuffer(report) : await buildLogExcelBuffer(report);
    return new Response(buffer, {
      headers: {
        "Content-Type": pdf ? "application/pdf" : XLSX,
        "Content-Disposition": `attachment; filename="bitacora-${filters.from}-${filters.to}.${pdf ? "pdf" : "xlsx"}"`,
      },
    });
  }));

  // Sending fuel loads to Ledger: fleet rights plus the Ledger ones.
  const post = [requirePermission("fleet.log.update"), requirePermission("ledger.transactions.create")];

  app.get("/fleet/log/ledger", requirePermission("fleet.log.update"), requirePermission("ledger.accounts.read"), handle("No se pudo cargar la conexión con Ledger.", async (_c, context) => ({
    data: await ledger.getStatus(context),
  })));

  app.put("/fleet/log/ledger", ...post, handle("No se pudo guardar la conexión con Ledger.", async (c, context) => {
    await ledger.setConfig({ ...context, ...(await body(c, logLedgerSchema)) });
    return { data: { ok: true } };
  }));

  app.post("/fleet/log/ledger/sync", ...post, handle("No se pudieron pasar las cargas a Ledger.", async (_c, { companyId }) => ({
    data: await ledger.syncPending({ companyId }),
  })));

  app.get("/fleet/log/:id", requirePermission("fleet.log.read"), handle("No se pudo abrir el registro.", async (_c, context) => ({
    data: await service.getEntry(context),
  })));

  app.post("/fleet/log", requirePermission("fleet.log.create"), handle("No se pudo guardar el registro.", async (c, context) =>
    c.json({ data: await service.saveEntry({ ...context, id: null, data: await body(c, logEntrySchema) }) }, 201)));

  app.patch("/fleet/log/:id", requirePermission("fleet.log.update"), handle("No se pudo guardar el registro.", async (c, context) => ({
    data: await service.saveEntry({ ...context, data: await body(c, logEntrySchema) }),
  })));

  app.post("/fleet/log/:id/finish", requirePermission("fleet.log.create"), handle("No se pudo recibir el vehículo.", async (c, context) => ({
    data: await service.finishTrip({ ...context, data: await body(c, finishTripSchema) }),
  })));

  app.delete("/fleet/log/:id", requirePermission("fleet.log.delete"), handle("No se pudo eliminar el registro.", async (_c, context) => ({
    data: await service.removeEntry(context),
  })));

  return app;
}
