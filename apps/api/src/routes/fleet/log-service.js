// Vehicle logbook: fuel loads, trips and odometer readings.
// Spec: docs/superpowers/specs/2027-01-01-fleet-logbook-design.md
import { Prisma } from "@prisma/client";
import { getConfiguredTimeZone } from "@runly/core";
import { createActivityBridge } from "../../services/activity-bridge.js";
import { createActivityService } from "../../services/activity-service.js";
import { FleetServiceError } from "./fleet-service.js";
import { dialKm, findConflict, laterThan, odometerDials, summarizeDrivers, summarizeVehicle, withTotalKm } from "./log-stats.js";
import { firstRow, isUniqueViolation, normalizePagination } from "./service-helpers.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OPEN_TRIP_ERROR = "Este vehículo ya está en uso. Recíbelo antes de darle otra salida.";
const km = (n) => Number(n).toLocaleString("es-MX");
// Tanks take a little more than their nominal capacity.
export const TANK_TOLERANCE = 1.05;

// Kilometres that earlier odometer replacements add to what was read at a
// moment (SQL side of log-stats odometerOffset). Arguments are SQL fragments.
const offsetSql = (vehicleId, at, id) => Prisma.sql`COALESCE((
  SELECT SUM(x.odometer_km - x.new_odometer_km) FROM fleet_log_entry x
  WHERE x.vehicle_id = ${vehicleId} AND x.kind = 'replacement' AND x.enabled AND (x.occurred_at, x.id) < (${at}, ${id})), 0)::int`;
// Reports only carry a day: one of the same day as a replacement counts as read before it.
const reportOffsetSql = (tz) => Prisma.sql`COALESCE((
  SELECT SUM(x.odometer_km - x.new_odometer_km) FROM fleet_log_entry x
  WHERE x.vehicle_id = r.vehicle_id AND x.kind = 'replacement' AND x.enabled AND (x.occurred_at AT TIME ZONE ${tz})::date < r.report_date::date), 0)::int`;

function conflictMessage(conflict) {
  if (conflict.reason === "overlap") {
    return conflict.other.entry.ended_at ? "Ya hay un viaje de este vehículo en ese horario." : OPEN_TRIP_ERROR;
  }
  if (conflict.reason === "replaced-in-trip") {
    return conflict.other.entry.kind === "replacement"
      ? "Durante ese viaje se cambió el odómetro. Registra un viaje antes y otro después del cambio."
      : "El vehículo estaba en un viaje a esa hora. Recíbelo antes de registrar el cambio de odómetro.";
  }
  if (conflict.reason === "not-latest") return "Hay registros posteriores de este vehículo. El cambio de odómetro tiene que ser el más reciente.";
  const when = new Date(conflict.other.at).toLocaleString("es-MX", {
    timeZone: getConfiguredTimeZone(), day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  return conflict.reason === "below"
    ? `El odómetro no puede bajar: ${km(conflict.km)} km es menos que los ${km(conflict.other.km)} km registrados antes, el ${when}.`
    : `El odómetro no cuadra: ${km(conflict.km)} km es más que los ${km(conflict.other.km)} km registrados después, el ${when}.`;
}

// `ledger` posts fuel loads to runly.ledger (log-ledger-bridge.js); without it nothing is posted.
export function createFleetLogService({ prisma, activityBridge, ledger = null }) {
  const bridge = activityBridge ?? createActivityBridge({ prisma, activityService: createActivityService({ prisma }) });

  const logAudit = ({ companyId, actorId, action, before = null, after = null }) => bridge.logAndPublish({
    auditEntry: {
      actorId: actorId ?? null, moduleKey: "runly.fleet", entityType: "FleetLogEntry",
      entityId: (after ?? before).id, action, before, after, metadata: { vehicleId: (after ?? before).vehicle_id },
    },
    companyId,
  });

  // Filters are all optional; `id` reads one entry.
  const selectEntries = ({ companyId, id = null, range = null, vehicleId = null, driverId = null, kind = null, limit = null, offset = 0 }) => {
    const tz = getConfiguredTimeZone();
    const from = range?.from ?? null;
    const to = range?.to ?? null;
    return prisma.$queryRaw`
      SELECT e.id::text, e.kind, e.vehicle_id::text, fv.plate, e.driver_id::text,
             NULLIF(TRIM(CONCAT(fd.first_name, ' ', fd.last_name)), '') AS driver_name,
             e.occurred_at, e.odometer_km, e.ended_at, e.end_odometer_km, e.destination,
             e.liters::float8 AS liters, e.full_tank, e.missed_previous, e.total_cost::float8 AS total_cost,
             e.station, e.receipt_file_asset_id::text, e.new_odometer_km, e.ledger_transaction_id::text, lt.account_id::text AS ledger_account_id, e.notes, e.created_at,
             COALESCE(e.liters > fv.tank_capacity_liters * ${TANK_TOLERANCE}::numeric, false) AS over_tank,
             COUNT(*) OVER ()::int AS total_rows
      FROM fleet_log_entry e
      JOIN fleet_vehicle fv ON fv.id = e.vehicle_id AND fv.company_id = e.company_id
      LEFT JOIN fleet_driver fd ON fd.id = e.driver_id AND fd.company_id = e.company_id
      LEFT JOIN ledger_transaction lt ON lt.id = e.ledger_transaction_id AND lt.company_id = e.company_id AND lt.enabled
      WHERE e.company_id = ${companyId}::uuid AND e.enabled AND fv.enabled
        AND (${id}::uuid IS NULL OR e.id = ${id}::uuid)
        AND (${vehicleId}::uuid IS NULL OR e.vehicle_id = ${vehicleId}::uuid)
        AND (${driverId}::uuid IS NULL OR e.driver_id = ${driverId}::uuid)
        AND (${kind}::text IS NULL OR e.kind = ${kind})
        AND (${to}::date IS NULL OR e.occurred_at < ((${to}::date + 1)::timestamp AT TIME ZONE ${tz}))
        AND (${from}::date IS NULL OR COALESCE(e.ended_at, CASE WHEN e.kind = 'trip' THEN now() END, e.occurred_at) >= (${from}::date::timestamp AT TIME ZONE ${tz}))
      ORDER BY e.occurred_at DESC, e.id DESC
      LIMIT ${limit}::int OFFSET ${offset}::int`;
  };

  const withoutTotal = (rows) => rows.map(({ total_rows: _total, ...row }) => row);

  async function getEntry({ companyId, id }) {
    const row = UUID_REGEX.test(String(id ?? "")) ? firstRow(withoutTotal(await selectEntries({ companyId, id }))) : null;
    if (!row) throw new FleetServiceError("Registro de bitácora no encontrado.", 404);
    return row;
  }

  async function listEntries({ companyId, filters, page, pageSize, maxPageSize }) {
    const paging = normalizePagination({ page, pageSize, maxPageSize });
    const rows = await selectEntries({
      companyId, range: filters, vehicleId: filters.vehicle_id, driverId: filters.driver_id, kind: filters.kind,
      limit: paging.pageSize, offset: paging.offset,
    });
    return { data: withoutTotal(rows), pagination: { page: paging.page, pageSize: paging.pageSize, total: rows[0]?.total_rows ?? 0 } };
  }

  // Latest known odometer per vehicle: what it shows (`odometer_km`) and the
  // vehicle's total (`total_km`, the same unless it was replaced). Maintenance
  // reports count: they carry a date without time, so on the same day the
  // highest reading is the latest.
  const currentOdometers = (companyId) => {
    const tz = getConfiguredTimeZone();
    return prisma.$queryRaw`
      SELECT DISTINCT ON (vehicle_id) vehicle_id::text, odometer_km, (odometer_km + extra)::int AS total_km, day::text FROM (
        SELECT e.vehicle_id, e.id, e.occurred_at AS at, COALESCE(e.new_odometer_km, e.odometer_km) AS odometer_km,
               ${offsetSql(Prisma.sql`e.vehicle_id`, Prisma.sql`e.occurred_at`, Prisma.sql`e.id`)} + COALESCE(e.odometer_km - e.new_odometer_km, 0) AS extra,
               (e.occurred_at AT TIME ZONE ${tz})::date AS day
        FROM fleet_log_entry e WHERE e.company_id = ${companyId}::uuid AND e.enabled
        UNION ALL
        SELECT e.vehicle_id, e.id, e.ended_at, e.end_odometer_km, ${offsetSql(Prisma.sql`e.vehicle_id`, Prisma.sql`e.ended_at`, Prisma.sql`e.id`)},
               (e.ended_at AT TIME ZONE ${tz})::date
        FROM fleet_log_entry e WHERE e.company_id = ${companyId}::uuid AND e.enabled AND e.ended_at IS NOT NULL
        UNION ALL
        SELECT r.vehicle_id, r.id, NULL, r.odometer_km, ${reportOffsetSql(tz)}, r.report_date::date FROM fleet_report r
        WHERE r.company_id = ${companyId}::uuid AND r.enabled AND r.odometer_km IS NOT NULL
      ) readings
      ORDER BY vehicle_id, day DESC, odometer_km + extra DESC, at DESC NULLS LAST, id DESC`;
  };

  // Services whose next odometer is known, with the kilometres left on the vehicle's total.
  const nextServices = (companyId) => prisma.$queryRaw`
    SELECT DISTINCT ON (r.vehicle_id) r.vehicle_id::text AS "vehicleId", fv.plate, r.next_service_odometer AS "nextKm",
           (r.next_service_odometer + ${reportOffsetSql(getConfiguredTimeZone())})::int AS "nextTotalKm"
    FROM fleet_report r
    JOIN fleet_vehicle fv ON fv.id = r.vehicle_id AND fv.company_id = r.company_id AND fv.enabled = true AND fv.status <> 'retired'
    WHERE r.company_id = ${companyId}::uuid AND r.enabled = true AND r.next_service_odometer IS NOT NULL
    ORDER BY r.vehicle_id, r.report_date DESC, r.created_at DESC`;

  const replacementsOf = (companyId, vehicleId = null) => prisma.$queryRaw`
    SELECT id::text, vehicle_id::text, kind, occurred_at, odometer_km, new_odometer_km FROM fleet_log_entry
    WHERE company_id = ${companyId}::uuid AND enabled AND kind = 'replacement' AND (${vehicleId}::uuid IS NULL OR vehicle_id = ${vehicleId}::uuid)`;

  // What the capture dialogs need: every usable vehicle with its odometer,
  // usual driver and open trip, and the drivers.
  async function getOptions({ companyId }) {
    const [vehicles, drivers, odometers, openTrips] = await Promise.all([
      prisma.$queryRaw`
        SELECT fv.id::text, fv.plate, fv.status, fv.driver_id::text, fv.tank_capacity_liters::float8 AS tank_capacity_liters,
               NULLIF(TRIM(CONCAT(COALESCE(vb_m.name, vb.name, fv.brand), ' ', COALESCE(vm.name, fv.model_name))), '') AS model
        FROM fleet_vehicle fv
        LEFT JOIN fleet_vehicle_model vm ON vm.id = fv.vehicle_model_id
        LEFT JOIN fleet_vehicle_brand vb_m ON vb_m.id = vm.brand_id
        LEFT JOIN fleet_vehicle_brand vb ON vb.id = fv.vehicle_brand_id
        WHERE fv.company_id = ${companyId}::uuid AND fv.enabled ORDER BY fv.plate`,
      prisma.$queryRaw`
        SELECT id::text, TRIM(CONCAT(first_name, ' ', last_name)) AS name, status FROM fleet_driver
        WHERE company_id = ${companyId}::uuid AND enabled ORDER BY 2`,
      currentOdometers(companyId),
      prisma.$queryRaw`
        SELECT e.id::text, e.vehicle_id::text, e.driver_id::text, TRIM(CONCAT(fd.first_name, ' ', fd.last_name)) AS driver_name,
               e.occurred_at, e.odometer_km, e.destination
        FROM fleet_log_entry e LEFT JOIN fleet_driver fd ON fd.id = e.driver_id AND fd.company_id = e.company_id
        WHERE e.company_id = ${companyId}::uuid AND e.enabled AND e.kind = 'trip' AND e.ended_at IS NULL`,
    ]);
    const odometerOf = new Map(odometers.map((o) => [o.vehicle_id, o]));
    const tripOf = new Map(openTrips.map((t) => [t.vehicle_id, t]));
    return {
      vehicles: vehicles.map((v) => ({
        ...v,
        odometer_km: odometerOf.get(v.id)?.odometer_km ?? null,
        odometer_day: odometerOf.get(v.id)?.day ?? null,
        open_trip: tripOf.get(v.id) ?? null,
      })),
      drivers,
    };
  }

  async function getSummary({ companyId, filters }) {
    const tz = getConfiguredTimeZone();
    const vehicleId = filters.vehicle_id ?? null;
    const [entries, edges, history, services, replacements, fromRows] = await Promise.all([
      selectEntries({ companyId, range: filters, vehicleId }),
      // Odometer when the period starts (last reading before it, or its first one) and when it ends.
      prisma.$queryRaw`
        WITH r AS (
          SELECT e.vehicle_id, e.occurred_at AS at, e.odometer_km + ${offsetSql(Prisma.sql`e.vehicle_id`, Prisma.sql`e.occurred_at`, Prisma.sql`e.id`)} AS km
          FROM fleet_log_entry e
          WHERE e.company_id = ${companyId}::uuid AND e.enabled AND (${vehicleId}::uuid IS NULL OR e.vehicle_id = ${vehicleId}::uuid)
          UNION ALL
          SELECT e.vehicle_id, e.ended_at, e.end_odometer_km + ${offsetSql(Prisma.sql`e.vehicle_id`, Prisma.sql`e.ended_at`, Prisma.sql`e.id`)}
          FROM fleet_log_entry e
          WHERE e.company_id = ${companyId}::uuid AND e.enabled AND e.ended_at IS NOT NULL AND (${vehicleId}::uuid IS NULL OR e.vehicle_id = ${vehicleId}::uuid)
        )
        SELECT vehicle_id::text,
               COALESCE(MAX(km) FILTER (WHERE at < (${filters.from}::date::timestamp AT TIME ZONE ${tz})), MIN(km)) AS from_km,
               MAX(km) AS to_km
        FROM r WHERE at < ((${filters.to}::date + 1)::timestamp AT TIME ZONE ${tz})
        GROUP BY vehicle_id`,
      // shortcut: "usual consumption" looks back 12 months, widen it if units load very rarely.
      prisma.$queryRaw`
        SELECT id::text, vehicle_id::text, occurred_at, odometer_km, liters::float8 AS liters, full_tank, missed_previous
        FROM fleet_log_entry
        WHERE company_id = ${companyId}::uuid AND enabled AND kind = 'fuel' AND (${vehicleId}::uuid IS NULL OR vehicle_id = ${vehicleId}::uuid)
          AND occurred_at >= (${filters.from}::date::timestamp AT TIME ZONE ${tz}) - interval '12 months'
          AND occurred_at < ((${filters.to}::date + 1)::timestamp AT TIME ZONE ${tz})`,
      prisma.$queryRaw`
        SELECT r.id::text, r.vehicle_id::text, r.report_type AS type, r.title, r.odometer_km, r.report_date::text AS day,
               (r.odometer_km + ${reportOffsetSql(tz)})::int AS "totalKm"
        FROM fleet_report r
        WHERE r.company_id = ${companyId}::uuid AND r.enabled AND r.odometer_km IS NOT NULL
          AND (${vehicleId}::uuid IS NULL OR r.vehicle_id = ${vehicleId}::uuid)
          AND r.report_date BETWEEN ${filters.from}::date AND ${filters.to}::date`,
      replacementsOf(companyId, vehicleId),
      prisma.$queryRaw`SELECT (${filters.from}::date::timestamp AT TIME ZONE ${tz}) AS at`,
    ]);
    const group = (rows) => Map.groupBy(rows, (row) => row.vehicle_id);
    const [entriesOf, historyOf, servicesOf, replacedOf] = [entries, history, services, replacements].map(group);
    const edgeOf = new Map(edges.map((e) => [e.vehicle_id, e]));

    // Positions (fromKm, pieces, fuel.km, services.totalKm) are total kilometres; `dials` turns them into what the odometer showed.
    const vehicles = [...entriesOf].map(([id, own]) => {
      const replaced = replacedOf.get(id) ?? [];
      const dials = odometerDials(replaced);
      const totals = withTotalKm(own, replaced);
      const [fromKm, toKm] = [edgeOf.get(id)?.from_km ?? null, edgeOf.get(id)?.to_km ?? null];
      return {
        vehicleId: id,
        plate: own[0].plate,
        ...summarizeVehicle({ entries: totals, fuelHistory: withTotalKm(historyOf.get(id) ?? [], replaced), from: new Date(fromRows[0].at), fromKm, toKm }),
        dials,
        fromOdometer: fromKm === null ? null : dialKm(dials, fromKm),
        toOdometer: toKm === null ? null : dialKm(dials, toKm),
        fuel: totals.flatMap((e, i) => (e.kind !== "fuel" ? [] : [{
          entryId: e.id, km: e.odometer_km, odometerKm: own[i].odometer_km, liters: e.liters, cost: e.total_cost, occurredAt: e.occurred_at, driverId: e.driver_id, overTank: e.over_tank,
        }])),
        replacements: totals.flatMap((e, i) => (e.kind !== "replacement" ? [] : [{
          entryId: e.id, km: e.odometer_km, oldKm: own[i].odometer_km, newKm: e.new_odometer_km, occurredAt: e.occurred_at,
        }])),
        services: servicesOf.get(id) ?? [],
      };
    }).sort((a, b) => b.km - a.km || a.plate.localeCompare(b.plate));

    const total = (key) => vehicles.reduce((acc, v) => acc + (v[key] ?? 0), 0);
    const totals = Object.fromEntries(["km", "liters", "cost", "trips", "fuelLoads", "untrackedKm"].map((key) => [key, total(key)]));
    const measuredLiters = total("measuredLiters");
    totals.kmPerLiter = measuredLiters ? total("measuredKm") / measuredLiters : null;
    totals.costPerKm = totals.km && totals.cost ? totals.cost / totals.km : null;
    return { totals, vehicles, drivers: summarizeDrivers(entries, vehicles.flatMap((v) => v.pieces)) };
  }

  // Validates against the vehicle's other entries while holding its row, so two
  // people saving at once cannot leave an odometer that goes down.
  async function saveEntry({ companyId, actorId, id = null, data }) {
    const before = id ? await getEntry({ companyId, id }) : null;
    if (before && before.kind !== data.kind) throw new FleetServiceError("No se puede cambiar el tipo de registro.", 400);
    if (before?.kind === "replacement" && before.vehicle_id !== data.vehicle_id) throw new FleetServiceError("Un cambio de odómetro no se puede pasar a otro vehículo. Elimínalo y regístralo en el correcto.", 400);
    let savedId;
    try {
      savedId = await prisma.$transaction(async (tx) => {
        // A corrected entry may move to another vehicle; the destination row is the one to hold.
        const vehicle = await tx.$queryRaw`
          SELECT id FROM fleet_vehicle WHERE id = ${data.vehicle_id}::uuid AND company_id = ${companyId}::uuid AND enabled FOR UPDATE`;
        if (!vehicle.length) throw new FleetServiceError("Vehículo no encontrado.", 404);
        if (data.driver_id && data.driver_id !== before?.driver_id) {
          const driver = await tx.$queryRaw`
            SELECT id FROM fleet_driver WHERE id = ${data.driver_id}::uuid AND company_id = ${companyId}::uuid AND enabled`;
          if (!driver.length) throw new FleetServiceError("Chofer no encontrado.", 404);
        }
        // Uploads keep the company in entity_id and the record in metadata.sourceEntityId.
        if (data.receipt_file_asset_id) {
          const file = await tx.$queryRaw`
            SELECT id FROM file_asset WHERE id::text = ${data.receipt_file_asset_id} AND enabled
              AND entity_type = 'FleetVehicle' AND entity_id = ${companyId}::uuid AND metadata->>'sourceEntityId' = ${data.vehicle_id}`;
          if (!file.length) throw new FleetServiceError("El ticket no pertenece a este vehículo. Súbelo de nuevo.", 400);
        }
        const others = await tx.$queryRaw`
          SELECT id::text, kind, occurred_at, odometer_km, ended_at, end_odometer_km, new_odometer_km FROM fleet_log_entry
          WHERE vehicle_id = ${data.vehicle_id}::uuid AND company_id = ${companyId}::uuid AND enabled
            AND (${id}::uuid IS NULL OR id <> ${id}::uuid)`;
        const conflict = findConflict(others, data, { before });
        if (conflict) throw new FleetServiceError(conflictMessage(conflict), 409);

        const rows = id
          ? await tx.$queryRaw`
              UPDATE fleet_log_entry SET
                vehicle_id = ${data.vehicle_id}::uuid, driver_id = ${data.driver_id ?? null}::uuid,
                occurred_at = ${data.occurred_at}::timestamptz, odometer_km = ${data.odometer_km}::int,
                ended_at = ${data.ended_at ?? null}::timestamptz, end_odometer_km = ${data.end_odometer_km ?? null}::int,
                destination = ${data.destination ?? null}, liters = ${data.liters ?? null}::numeric,
                full_tank = ${data.full_tank ?? true}, missed_previous = ${data.missed_previous ?? false},
                total_cost = ${data.total_cost ?? null}::numeric, station = ${data.station ?? null},
                receipt_file_asset_id = ${data.receipt_file_asset_id ?? null}::uuid, new_odometer_km = ${data.new_odometer_km ?? null}::int, notes = ${data.notes ?? null}, updated_at = now()
              WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid AND enabled RETURNING id::text`
          : await tx.$queryRaw`
              INSERT INTO fleet_log_entry (company_id, kind, vehicle_id, driver_id, occurred_at, odometer_km, ended_at, end_odometer_km,
                destination, liters, full_tank, missed_previous, total_cost, station, receipt_file_asset_id, new_odometer_km, notes, created_by_profile_id)
              VALUES (${companyId}::uuid, ${data.kind}, ${data.vehicle_id}::uuid, ${data.driver_id ?? null}::uuid,
                ${data.occurred_at}::timestamptz, ${data.odometer_km}::int, ${data.ended_at ?? null}::timestamptz, ${data.end_odometer_km ?? null}::int,
                ${data.destination ?? null}, ${data.liters ?? null}::numeric, ${data.full_tank ?? true}, ${data.missed_previous ?? false},
                ${data.total_cost ?? null}::numeric, ${data.station ?? null}, ${data.receipt_file_asset_id ?? null}::uuid,
                ${data.new_odometer_km ?? null}::int, ${data.notes ?? null}, ${actorId}::uuid)
              RETURNING id::text`;
        if (!rows.length) throw new FleetServiceError("Registro de bitácora no encontrado.", 404);
        return rows[0].id;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new FleetServiceError(OPEN_TRIP_ERROR, 409);
      throw err;
    }
    // After the entry is safe: a Ledger failure never loses a fuel load.
    const ledgerStatus = data.kind === "fuel" ? await ledger?.sync({ companyId, entryId: savedId }) ?? null : null;
    const after = await getEntry({ companyId, id: savedId });
    await logAudit({ companyId, actorId, action: id ? "fleet.log.update" : "fleet.log.create", before, after });
    return { ...after, ledger_status: ledgerStatus };
  }

  async function finishTrip({ companyId, actorId, id, data }) {
    const trip = await getEntry({ companyId, id });
    if (trip.kind !== "trip" || trip.ended_at) throw new FleetServiceError("Este vehículo ya fue recibido.", 409);
    if (data.end_odometer_km < trip.odometer_km) {
      throw new FleetServiceError(`El odómetro de llegada no puede ser menor que el de salida (${km(trip.odometer_km)} km).`, 400);
    }
    if (new Date(data.ended_at) < new Date(trip.occurred_at)) throw new FleetServiceError("La llegada no puede ser antes de la salida.", 400);
    return saveEntry({
      companyId, actorId, id,
      data: { ...trip, ended_at: data.ended_at, end_odometer_km: data.end_odometer_km, notes: data.notes ?? trip.notes },
    });
  }

  async function removeEntry({ companyId, actorId, id }) {
    const before = await getEntry({ companyId, id });
    await prisma.$transaction(async (tx) => {
      if (before.kind === "replacement") {
        await tx.$queryRaw`SELECT id FROM fleet_vehicle WHERE id = ${before.vehicle_id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
        const others = await tx.$queryRaw`
          SELECT id::text, occurred_at, ended_at FROM fleet_log_entry
          WHERE vehicle_id = ${before.vehicle_id}::uuid AND company_id = ${companyId}::uuid AND enabled AND id <> ${id}::uuid`;
        if (laterThan(others, before).length) throw new FleetServiceError("Ya hay registros con el odómetro nuevo. Elimínalos antes de quitar el cambio.", 409);
      }
      await tx.$executeRaw`
        UPDATE fleet_log_entry SET enabled = false, updated_at = now() WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid`;
    });
    if (before.kind === "fuel") await ledger?.sync({ companyId, entryId: id });
    await logAudit({ companyId, actorId, action: "fleet.log.delete", before });
    return { id };
  }

  return { currentOdometers, nextServices, replacementsOf, getEntry, listEntries, getOptions, getSummary, saveEntry, finishTrip, removeEntry };
}
