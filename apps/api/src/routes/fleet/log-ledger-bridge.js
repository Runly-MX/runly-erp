// Posts logbook fuel loads as withdrawals in runly.ledger.
// Spec: docs/superpowers/specs/2027-01-01-fleet-logbook-continuity-design.md §2
import { getConfiguredTimeZone } from "@runly/core";
import { createLedgerService } from "../ledger/ledger-service.js";
import { FleetServiceError } from "./fleet-service.js";

const configKey = (companyId) => `fleet.fuelLedger.${companyId}`;

export function createFleetLedgerBridge({ prisma, createLedger = createLedgerService }) {
  async function isAvailable(companyId) {
    const moduleRow = await prisma.runlyModule.findFirst({ where: { key: "runly.ledger" }, select: { id: true, status: true, enabled: true } });
    if (!moduleRow || moduleRow.status !== "INSTALLED" || moduleRow.enabled === false) return false;
    const disabled = await prisma.companyModule.findFirst({ where: { companyId, moduleId: moduleRow.id, enabled: false }, select: { moduleId: true } });
    return !disabled;
  }

  async function getConfig(companyId) {
    const row = await prisma.instanceConfig.findUnique({ where: { key: configKey(companyId) } });
    return row?.value ? JSON.parse(row.value) : null;
  }

  // Keeps the movement of one fuel load in step with it. Never throws: the load
  // is already saved. The row lock plus the link written in the same
  // transaction mean retries cannot post twice.
  async function sync({ companyId, entryId }) {
    try {
      if (!(await isAvailable(companyId))) return null;
      const config = await getConfig(companyId);
      const tz = getConfiguredTimeZone();
      return await prisma.$transaction(async (tx) => {
        const [entry] = await tx.$queryRaw`
          SELECT e.enabled, e.ledger_transaction_id::text, e.liters::float8 AS liters, e.total_cost::float8 AS total_cost,
                 e.odometer_km, e.station, (e.occurred_at AT TIME ZONE ${tz})::date::text AS day, fv.plate,
                 NULLIF(TRIM(CONCAT(fd.first_name, ' ', fd.last_name)), '') AS driver_name
          FROM fleet_log_entry e
          JOIN fleet_vehicle fv ON fv.id = e.vehicle_id AND fv.company_id = e.company_id
          LEFT JOIN fleet_driver fd ON fd.id = e.driver_id AND fd.company_id = e.company_id
          WHERE e.id = ${entryId}::uuid AND e.company_id = ${companyId}::uuid AND e.kind = 'fuel'
          FOR UPDATE OF e`;
        if (!entry) return null;

        const ledger = createLedger({ prisma: tx });
        const wanted = entry.enabled && entry.total_cost > 0;
        const data = {
          fecha: entry.day,
          nombre: `Combustible ${entry.plate}`,
          concepto: [
            entry.liters && `${entry.liters} L`, `km ${Number(entry.odometer_km).toLocaleString("es-MX")}`, entry.driver_name, entry.station,
          ].filter(Boolean).join(", "),
          retiro: entry.total_cost,
        };
        const link = (id) => tx.$executeRaw`
          UPDATE fleet_log_entry SET ledger_transaction_id = ${id}::uuid WHERE id = ${entryId}::uuid AND company_id = ${companyId}::uuid`;

        if (entry.ledger_transaction_id) {
          const [movement] = await tx.$queryRaw`
            SELECT account_id::text, enabled FROM ledger_transaction
            WHERE id = ${entry.ledger_transaction_id}::uuid AND company_id = ${companyId}::uuid`;
          // Voided by hand in Ledger: that decision stands.
          if (!movement?.enabled) return null;
          const target = { companyId, accountId: movement.account_id, transactionId: entry.ledger_transaction_id };
          if (wanted) {
            await ledger.updateTransaction({ ...target, data });
            return "updated";
          }
          await ledger.setTransactionEnabled({ ...target, enabled: false });
          await link(null);
          return "voided";
        }

        if (!wanted || !config || entry.day < config.since) return null;
        const movement = await ledger.createTransaction({
          companyId, accountId: config.accountId, data: { ...data, deposito: null, category_id: config.categoryId },
        });
        await link(movement.id);
        return "posted";
      });
    } catch (err) {
      console.error("[runly.fleet] ledger sync", err?.message);
      return "failed";
    }
  }

  const pendingRows = (companyId, since) => prisma.$queryRaw`
    SELECT id::text, total_cost::float8 AS total_cost FROM fleet_log_entry
    WHERE company_id = ${companyId}::uuid AND enabled AND kind = 'fuel' AND total_cost > 0 AND ledger_transaction_id IS NULL
      AND (occurred_at AT TIME ZONE ${getConfiguredTimeZone()})::date >= ${since}::date
    ORDER BY occurred_at, id`;

  async function pending({ companyId, since }) {
    const rows = await pendingRows(companyId, since);
    return { count: rows.length, total: rows.reduce((sum, row) => sum + row.total_cost, 0) };
  }

  // One by one on purpose: each load commits on its own.
  async function syncPending({ companyId, limit = 500 }) {
    const result = { posted: 0, failed: 0 };
    const config = await getConfig(companyId);
    if (!config) return result;
    for (const { id } of (await pendingRows(companyId, config.since)).slice(0, limit)) {
      const status = await sync({ companyId, entryId: id });
      if (status === "posted") result.posted += 1;
      if (status === "failed") result.failed += 1;
    }
    return result;
  }

  // The permission to post lives here, so drivers need no Ledger access later.
  async function setConfig({ companyId, actorId, accountId, categoryId = null, since }) {
    const key = configKey(companyId);
    const before = await getConfig(companyId);
    let after = null;
    if (accountId === null) {
      await prisma.instanceConfig.deleteMany({ where: { key } });
    } else {
      if (!(await isAvailable(companyId))) throw new FleetServiceError("Ledger no está activo en esta empresa.", 409);
      if (!(await createLedger({ prisma }).canWriteAccount({ companyId, accountId, actorId }))) {
        throw new FleetServiceError("No tienes permiso para registrar movimientos en esa cuenta.", 403);
      }
      if (categoryId) {
        const category = await prisma.$queryRaw`
          SELECT id FROM ledger_category WHERE id = ${categoryId}::uuid AND company_id = ${companyId}::uuid AND enabled
            AND (owner_id IS NULL OR owner_id = ${actorId}::uuid)`;
        if (!category.length) throw new FleetServiceError("Categoría no encontrada.", 400);
      }
      after = { accountId, categoryId, since, setBy: actorId };
      const value = JSON.stringify(after);
      await prisma.instanceConfig.upsert({ where: { key }, update: { value }, create: { key, value } });
    }
    await prisma.auditLog.create({
      data: {
        companyId, actorId: actorId ?? null, moduleKey: "runly.fleet", entityType: "FleetFuelLedger", entityId: companyId,
        action: "fleet.log.ledger", before: before ?? undefined, after: after ?? undefined,
      },
    });
  }

  // What the settings dialog shows.
  async function getStatus({ companyId, actorId }) {
    if (!(await isAvailable(companyId))) return { available: false, config: null, pending: null, accounts: [] };
    const ledger = createLedger({ prisma });
    const [config, list] = await Promise.all([getConfig(companyId), ledger.listAccounts({ companyId, actorId })]);
    const writable = await Promise.all(list.data.map((a) => ledger.canWriteAccount({ companyId, accountId: a.id, actorId })));
    const accounts = list.data.filter((_, i) => writable[i]).map(({ id, name, currency }) => ({ id, name, currency }));
    if (!config) return { available: true, config: null, pending: null, accounts };
    const [[account], waiting] = await Promise.all([
      prisma.$queryRaw`SELECT name FROM ledger_account WHERE id = ${config.accountId}::uuid AND company_id = ${companyId}::uuid`,
      pending({ companyId, since: config.since }),
    ]);
    const { accountId, categoryId, since } = config;
    return { available: true, config: { accountId, accountName: account?.name ?? null, categoryId, since }, pending: waiting, accounts };
  }

  return { getConfig, getStatus, setConfig, sync, pending, syncPending };
}
