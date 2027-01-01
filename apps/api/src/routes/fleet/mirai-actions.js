// apps/api/src/routes/fleet/mirai-actions.js
//
// runly.fleet actions MirAI can propose (spec 2026-09-30-mirai-ledger-hr-fleet
// §5). prepare() validates and resolves plate/driver names -> ids without
// writing; execute() goes through fleet-service.js/insurance-service.js
// exactly like the HTTP routes in ./vehicles-routes.js and
// ./insurance-routes.js (same permissions). Both services already call
// their own logAudit() internally after every write (activityBridge for
// vehicles, direct prisma.auditLog for insurance) — no separate effects file
// is needed, same as those HTTP routes.
//
// Map (routes/fleet/vehicles-routes.js, insurance-routes.js -> services):
//   POST  /fleet/vehicles              -> fleetService.createVehicle()      perm fleet.vehicles.create
//   PATCH /fleet/vehicles/:id          -> fleetService.updateVehicle()      perm fleet.vehicles.update
//   PATCH /fleet/vehicles/:id/enabled  -> fleetService.setVehicleEnabled()  perm fleet.vehicles.delete
//   POST  /fleet/insurance             -> insuranceService.createPolicy()   perm fleet.insurance.create
//   PATCH /fleet/insurance/:id         -> insuranceService.updatePolicy()   perm fleet.insurance.update
//
//   POST  /fleet/log                   -> logService.saveEntry()             perm fleet.log.create
//   POST  /fleet/log/:id/finish        -> logService.finishTrip()            perm fleet.log.create
//
// A vehicle's odometer is not a column: it comes from the logbook (log-service.js)
// and from maintenance reports; "mileage" is recorded as a logbook reading.
//
// Omitted (documented, not wired to MirAI):
//   - Odometer replacement and logbook edits/deletes stay on the Fleet screen.
//   - Vehicle brand/model/type via catalog relation ids, and financing
//     fields: create/update only use the vehicle's own plain text
//     brand/model_name/color/status/driver/notes fields, matching what a
//     conversational edit needs; the relation-based catalog fields and
//     financing section stay on the Fleet screen.
//   - Insurance delete/disable: spec only asks for create/update "if the
//     service exposes a simple path" — it does for both, but not for
//     disable, which isn't requested and is left to the Fleet screen.
import { z } from "zod";
import { formatLocalDateTime, zonedLocalToDate } from "@runly/core";
import { normalizeSearchText, tokenizeSearch } from "../../lib/search-tokens.js";
import { matchesText, pickVehicle } from "./fleet-mirai-queries.js";
import { TANK_TOLERANCE } from "./log-service.js";
import { finishTripSchema, logEntrySchema } from "./validators.js";

const LOG_LINK = "/app/m/runly.fleet/logbook";
const LINK = (id) => `/app/m/runly.fleet/vehicles/${id}`;
const VEHICLE_STATUS_LABEL = { active: "activo", maintenance: "en mantenimiento", inactive: "inactivo", retired: "retirado" };

async function resolveVehicle(fleetService, actx, { vehicleId, plate }) {
  if (vehicleId) {
    const row = await fleetService.getVehicle({ companyId: actx.companyId, id: vehicleId }).catch(() => null);
    return row ? { vehicle: row } : { error: "No encontre ese vehiculo, o no pertenece a esta empresa. Usa fleet_vehicles_search para obtener su vehicleId." };
  }
  if (!plate) return { error: "Indica el vehicleId (de fleet_vehicles_search) o la matricula del vehiculo." };
  const { data } = await fleetService.listVehicles({ companyId: actx.companyId, search: plate, page: 1, pageSize: 10 });
  const q = plate.toLowerCase();
  const exact = data.filter((r) => String(r.plate).toLowerCase() === q);
  const matches = exact.length ? exact : data;
  if (matches.length === 1) {
    const row = await fleetService.getVehicle({ companyId: actx.companyId, id: matches[0].id }).catch(() => null);
    return row ? { vehicle: row } : { error: "No encontre ese vehiculo." };
  }
  if (!matches.length) return { error: `No encontre ningun vehiculo con matricula "${plate}".` };
  return { error: `Hay varios vehiculos que coinciden con "${plate}": ${matches.map((r) => r.plate).join(", ")}.` };
}

async function resolveDriver(driverService, actx, name) {
  if (name === undefined) return { skip: true };
  if (name === null) return { id: null, name: null };
  const { data } = await driverService.listDrivers({ companyId: actx.companyId, search: name, page: 1, pageSize: 10 });
  const q = name.toLowerCase();
  const exact = data.filter((r) => r.full_name.toLowerCase() === q);
  const matches = exact.length ? exact : data;
  if (matches.length === 1) return { id: matches[0].id, name: matches[0].full_name };
  if (!matches.length) return { error: `No encontre ningun chofer llamado "${name}".` };
  return { error: `Hay varios choferes que coinciden con "${name}": ${matches.map((r) => r.full_name).join(", ")}.` };
}

const createArgs = z.object({
  plate: z.string().trim().min(1).max(20),
  brand: z.string().trim().max(100).optional(),
  model: z.string().trim().max(100).optional(),
  year: z.number().int().min(1900).max(2100).optional(),
  color: z.string().trim().max(100).optional(),
  status: z.enum(["active", "maintenance", "inactive", "retired"]).optional(),
  driver: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(5000).optional(),
});
const updateArgs = z.object({
  vehicleId: z.string().min(1).optional(),
  plate: z.string().trim().min(1).max(20).optional(),
  status: z.enum(["active", "maintenance", "inactive", "retired"]).optional(),
  driver: z.string().trim().max(200).nullable().optional(),
  color: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(5000).optional(),
});
const targetArgs = z.object({ vehicleId: z.string().min(1).optional(), plate: z.string().trim().min(1).max(20).optional() });

const insuranceCreateArgs = z.object({
  vehicleId: z.string().min(1).optional(),
  plate: z.string().trim().min(1).max(20).optional(),
  insurer: z.string().trim().min(1).max(100),
  policyNumber: z.string().trim().min(1).max(50),
  coverageType: z.enum(["basic", "comprehensive", "third_party", "other"]).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  premium: z.number().min(0).optional(),
  currency: z.string().length(3).optional(),
  notes: z.string().trim().max(3000).optional(),
});
const insuranceUpdateArgs = z.object({
  policyId: z.string().min(1),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  premium: z.number().min(0).optional(),
  coverageType: z.enum(["basic", "comprehensive", "third_party", "other"]).optional(),
  notes: z.string().trim().max(3000).optional(),
});

const logTargetArgs = {
  vehicleId: z.string().min(1).optional(),
  vehicle: z.string().trim().min(1).max(100).optional(),
  occurredAt: z.string().trim().min(1).optional(),
};
const logTargetParams = {
  vehicleId: { type: "string" },
  vehicle: { type: "string", description: "Matricula o modelo, por ejemplo Hilux." },
  occurredAt: { type: "string", description: "Fecha y hora local YYYY-MM-DDTHH:mm; omite si es ahora." },
};
const km = (n) => `${Number(n).toLocaleString("es-MX")} km`;

// A time without offset is the instance's local time; none means now.
function moment(value) {
  if (!value) return new Date().toISOString();
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value;
  return zonedLocalToDate(value)?.toISOString() ?? value;
}

function validate(schema, value) {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { data: parsed.data };
  const issue = parsed.error.issues[0];
  return { error: issue.code === "custom" ? issue.message : `Revisa el dato ${issue.path.join(".") || "enviado"}: ${issue.message}` };
}

function pickDriver(drivers, name) {
  const active = drivers.filter((d) => d.status === "active");
  const exact = active.filter((d) => d.name.toLowerCase() === name.toLowerCase());
  // Whole words first: "Ana" is Ana Ruiz, not Mariana.
  const tokens = tokenizeSearch(name);
  const byWord = active.filter((d) => {
    const words = normalizeSearchText(d.name).split(/\s+/);
    return tokens.length > 0 && tokens.every((token) => words.includes(token));
  });
  const matches = [exact, byWord].find((found) => found.length) ?? active.filter((d) => matchesText(name, d.name));
  if (matches.length === 1) return { driver: matches[0] };
  if (!matches.length) return { error: `No encontre ningun chofer activo llamado "${name}".` };
  return { error: `Hay varios choferes que coinciden con "${name}": ${matches.map((d) => d.name).join(", ")}.` };
}

// `build` turns the parsed args and the resolved vehicle into { input, fields } without writing.
function logAction({ logService, key, label, description, properties, required, shape, missing, build, operation = "create" }) {
  const schema = z.object({ ...logTargetArgs, ...shape });
  return {
    key,
    moduleKey: "runly.fleet",
    operation,
    label,
    permission: "fleet.log.create",
    description,
    parameters: { type: "object", properties: { ...logTargetParams, ...properties }, required },
    async prepare(args, actx) {
      const parsed = schema.safeParse(args);
      if (!parsed.success) return { error: missing };
      const a = parsed.data;
      const options = await logService.getOptions({ companyId: actx.companyId });
      const found = pickVehicle(options.vehicles, a);
      if (found.error) return { error: found.error };
      const built = build(a, found.vehicle, options);
      if (built.error) return { error: built.error };
      const { plate, model } = found.vehicle;
      const fields = [{ label: "Vehiculo", value: model ? `${plate} (${model})` : plate }, ...built.fields];
      if (a.occurredAt) fields.push({ label: "Fecha", value: formatLocalDateTime(moment(a.occurredAt)) });
      return { input: built.input, targetId: built.targetId, preview: { title: label, fields } };
    },
  };
}

// Execute for the actions that add a logbook row.
const saveAction = (logService, summary) => async (input, actx) => {
  const row = await logService.saveEntry({ companyId: actx.companyId, actorId: actx.actorProfileId, id: null, data: logEntrySchema.parse(input) });
  return { id: row.id, summary: summary(row), link: LOG_LINK };
};

// The odometer can only be compared with the current one for something happening now.
const below = (a, vehicle, odometerKm) => !a.occurredAt && vehicle.odometer_km !== null && odometerKm < vehicle.odometer_km
  ? `El odometro no puede bajar: la ultima lectura de ${vehicle.plate} es ${km(vehicle.odometer_km)}.`
  : null;
const askOdometer = (vehicle) => `Indica el odometro de ${vehicle.plate}${vehicle.odometer_km === null ? "" : ` (la ultima lectura es ${km(vehicle.odometer_km)})`}.`;

function createLogActions(logService) {
  const fuel = {
    ...logAction({
      logService,
      key: "fleet.log.fuel",
      label: "Registrar carga de combustible",
      description: "Anota en la bitacora una carga de combustible (litros, importe, odometro). Sin chofer se usa quien trae el vehiculo o su chofer habitual.",
      properties: {
        liters: { type: "number" }, totalCost: { type: "number" }, odometerKm: { type: "number" }, driver: { type: "string" },
        fullTank: { type: "boolean", description: "Tanque lleno (por defecto si)." }, station: { type: "string" }, notes: { type: "string" },
      },
      required: ["liters"],
      shape: {
        liters: z.number().positive(), totalCost: z.number().min(0).optional(), odometerKm: z.number().int().min(0).optional(),
        driver: z.string().trim().min(1).max(200).optional(), fullTank: z.boolean().optional(), station: z.string().optional(), notes: z.string().optional(),
      },
      missing: "Indica el vehiculo y los litros cargados.",
      build(a, vehicle, { drivers }) {
        if (a.odometerKm === undefined) return { error: askOdometer(vehicle) };
        const low = below(a, vehicle, a.odometerKm);
        if (low) return { error: low };
        let driver = drivers.find((d) => d.id === (vehicle.open_trip?.driver_id ?? vehicle.driver_id)) ?? null;
        if (a.driver) {
          const found = pickDriver(drivers, a.driver);
          if (found.error) return found;
          driver = found.driver;
        }
        const { data, error } = validate(logEntrySchema, {
          kind: "fuel", vehicle_id: vehicle.id, driver_id: driver?.id ?? null, occurred_at: moment(a.occurredAt), odometer_km: a.odometerKm,
          liters: a.liters, total_cost: a.totalCost ?? null, full_tank: a.fullTank ?? true, station: a.station, notes: a.notes,
        });
        if (error) return { error };
        const capacity = vehicle.tank_capacity_liters;
        return {
          input: data,
          fields: [
            { label: "Litros", value: `${data.liters} L` },
            { label: "Importe", value: data.total_cost ?? "(sin importe)" },
            { label: "Odometro", value: km(data.odometer_km) },
            { label: "Chofer", value: driver?.name ?? "(sin chofer)" },
            { label: "Tanque lleno", value: data.full_tank ? "Si" : "No" },
            ...(capacity && data.liters > capacity * TANK_TOLERANCE ? [{ label: "Revisa", value: `Al tanque le caben ${capacity} L` }] : []),
          ],
        };
      },
    }),
    execute: saveAction(logService, (row) => `Carga registrada: ${row.plate}, ${row.liters} L${row.ledger_status === "failed" ? " (no paso a Ledger)" : ""}`),
  };

  const tripStart = {
    ...logAction({
      logService,
      key: "fleet.log.trip_start",
      label: "Dar salida a un vehiculo",
      description: "Entrega un vehiculo a un chofer (abre un viaje en la bitacora).",
      properties: { driver: { type: "string" }, destination: { type: "string" }, odometerKm: { type: "number" }, notes: { type: "string" } },
      required: ["driver"],
      shape: { driver: z.string().trim().min(1).max(200), destination: z.string().optional(), odometerKm: z.number().int().min(0).optional(), notes: z.string().optional() },
      missing: "Indica el vehiculo y el chofer que se lo lleva.",
      build(a, vehicle, { drivers }) {
        if (vehicle.open_trip) return { error: `${vehicle.plate} ya esta en uso: lo trae ${vehicle.open_trip.driver_name}. Recibelo antes de darle otra salida.` };
        const found = pickDriver(drivers, a.driver);
        if (found.error) return found;
        const odometerKm = a.odometerKm ?? vehicle.odometer_km;
        if (odometerKm === null) return { error: askOdometer(vehicle) };
        const low = below(a, vehicle, odometerKm);
        if (low) return { error: low };
        const { data, error } = validate(logEntrySchema, {
          kind: "trip", vehicle_id: vehicle.id, driver_id: found.driver.id, destination: a.destination, occurred_at: moment(a.occurredAt), odometer_km: odometerKm, notes: a.notes,
        });
        if (error) return { error };
        return {
          input: data,
          fields: [
            { label: "Chofer", value: found.driver.name },
            { label: "Destino", value: data.destination ?? "(sin destino)" },
            { label: "Odometro", value: km(data.odometer_km) },
          ],
        };
      },
    }),
    execute: saveAction(logService, (row) => `Salida registrada: ${row.plate}, ${row.driver_name}`),
  };

  const tripFinish = {
    ...logAction({
      logService,
      key: "fleet.log.trip_finish",
      operation: "update",
      label: "Recibir un vehiculo",
      description: "Recibe un vehiculo que esta fuera (cierra el viaje con el odometro de llegada).",
      properties: { odometerKm: { type: "number" }, notes: { type: "string" } },
      required: ["odometerKm"],
      shape: { odometerKm: z.number().int().min(0), notes: z.string().optional() },
      missing: "Indica el vehiculo y el odometro de llegada.",
      build(a, vehicle) {
        const trip = vehicle.open_trip;
        if (!trip) return { error: `${vehicle.plate} no esta fuera: no hay un viaje abierto.` };
        if (a.odometerKm < trip.odometer_km) return { error: `El odometro de llegada no puede ser menor que el de salida (${km(trip.odometer_km)}).` };
        const { data, error } = validate(finishTripSchema, { ended_at: moment(a.occurredAt), end_odometer_km: a.odometerKm, notes: a.notes });
        if (error) return { error };
        return {
          input: { tripId: trip.id, data },
          targetId: trip.id,
          fields: [
            { label: "Chofer", value: trip.driver_name },
            { label: "Odometro", before: km(trip.odometer_km), value: km(a.odometerKm) },
            { label: "Recorrido", value: km(a.odometerKm - trip.odometer_km) },
          ],
        };
      },
    }),
    async execute(input, actx) {
      const row = await logService.finishTrip({ companyId: actx.companyId, actorId: actx.actorProfileId, id: input.tripId, data: finishTripSchema.parse(input.data) });
      return { id: row.id, summary: `Vehiculo recibido: ${row.plate}`, link: LOG_LINK };
    },
  };

  const reading = {
    ...logAction({
      logService,
      key: "fleet.log.reading",
      label: "Anotar odometro",
      description: "Anota una lectura de odometro (kilometraje) de un vehiculo en la bitacora.",
      properties: { odometerKm: { type: "number" }, notes: { type: "string" } },
      required: ["odometerKm"],
      shape: { odometerKm: z.number().int().min(0), notes: z.string().optional() },
      missing: "Indica el vehiculo y el odometro.",
      build(a, vehicle) {
        const low = below(a, vehicle, a.odometerKm);
        if (low) return { error: low };
        const { data, error } = validate(logEntrySchema, { kind: "reading", vehicle_id: vehicle.id, occurred_at: moment(a.occurredAt), odometer_km: a.odometerKm, notes: a.notes });
        if (error) return { error };
        return {
          input: data,
          fields: [{ label: "Odometro", before: vehicle.odometer_km === null ? "(sin lectura)" : km(vehicle.odometer_km), value: km(data.odometer_km) }],
        };
      },
    }),
    execute: saveAction(logService, (row) => `Odometro anotado: ${row.plate}, ${km(row.odometer_km)}`),
  };

  return [fuel, tripStart, tripFinish, reading];
}

export function createFleetMiraiActions({ fleetService, driverService, insuranceService, logService }) {
  const createVehicle = {
    key: "fleet.vehicle.create",
    moduleKey: "runly.fleet",
    operation: "create",
    label: "Crear vehiculo",
    permission: "fleet.vehicles.create",
    description: "Da de alta un vehiculo (matricula, marca, modelo, anio, color, estado, conductor asignado).",
    parameters: {
      type: "object",
      properties: {
        plate: { type: "string" },
        brand: { type: "string" },
        model: { type: "string" },
        year: { type: "number" },
        color: { type: "string" },
        status: { type: "string", enum: ["active", "maintenance", "inactive", "retired"] },
        driver: { type: "string", description: "Nombre del chofer a asignar." },
        notes: { type: "string" },
      },
      required: ["plate"],
    },
    async prepare(args, actx) {
      const parsed = createArgs.safeParse(args);
      if (!parsed.success) return { error: "Indica al menos la matricula del vehiculo." };
      const a = parsed.data;
      const driver = await resolveDriver(driverService, actx, a.driver);
      if (driver.error) return { error: driver.error };
      const payload = {
        plate: a.plate, brand: a.brand, model_name: a.model, year: a.year, color: a.color,
        status: a.status, driver_id: driver.skip ? undefined : driver.id, notes: a.notes,
      };
      return {
        input: payload,
        preview: {
          title: "Crear vehiculo",
          fields: [
            { label: "Matricula", value: a.plate },
            a.brand ? { label: "Marca", value: a.brand } : null,
            a.model ? { label: "Modelo", value: a.model } : null,
            a.driver ? { label: "Conductor", value: a.driver } : null,
            a.status ? { label: "Estado", value: VEHICLE_STATUS_LABEL[a.status] } : null,
          ].filter(Boolean),
        },
      };
    },
    async execute(input, actx) {
      const row = await fleetService.createVehicle({ companyId: actx.companyId, data: input, actorId: actx.actorProfileId });
      return { id: row.id, summary: `Vehiculo creado: ${row.plate}`, link: LINK(row.id) };
    },
  };

  const updateVehicle = {
    key: "fleet.vehicle.update",
    moduleKey: "runly.fleet",
    operation: "update",
    label: "Editar vehiculo",
    permission: "fleet.vehicles.update",
    description: "Cambia el estado, conductor asignado, color o notas de un vehiculo existente. Usa el vehicleId de fleet_vehicles_search o la matricula; envia solo los campos que cambian.",
    parameters: {
      type: "object",
      properties: {
        vehicleId: { type: "string" },
        plate: { type: "string" },
        status: { type: "string", enum: ["active", "maintenance", "inactive", "retired"] },
        driver: { type: "string", description: "Nombre del chofer a asignar; usa null/omite para no tocarlo." },
        color: { type: "string" },
        notes: { type: "string" },
      },
    },
    async prepare(args, actx) {
      const parsed = updateArgs.safeParse(args);
      if (!parsed.success) return { error: "Indica el vehiculo a editar y los campos a cambiar." };
      const a = parsed.data;
      const found = await resolveVehicle(fleetService, actx, a);
      if (found.error) return { error: found.error };
      const row = found.vehicle;
      const data = {};
      const fields = [{ label: "Vehiculo", value: row.plate }];

      if (a.status !== undefined && a.status !== row.status) {
        data.status = a.status;
        fields.push({ label: "Estado", before: VEHICLE_STATUS_LABEL[row.status] ?? row.status, value: VEHICLE_STATUS_LABEL[a.status] });
      }
      if (a.color !== undefined && a.color !== (row.color ?? "")) {
        data.color = a.color;
        fields.push({ label: "Color", before: row.color ?? "(vacio)", value: a.color });
      }
      if (a.notes !== undefined && a.notes !== (row.notes ?? "")) {
        data.notes = a.notes;
        fields.push({ label: "Notas", before: row.notes ? "(con contenido)" : "(vacio)", value: a.notes ? "(con contenido)" : "(vacio)" });
      }
      if (a.driver !== undefined) {
        const driver = a.driver === null ? { id: null, name: null } : await resolveDriver(driverService, actx, a.driver);
        if (driver.error) return { error: driver.error };
        const before = row.driver_name ?? null;
        if ((driver.name ?? null) !== before) {
          data.driver_id = driver.id;
          fields.push({ label: "Conductor", before: before ?? "(sin conductor)", value: driver.name ?? "(sin conductor)" });
        }
      }

      if (!Object.keys(data).length) return { error: "No indicaste ningun cambio respecto al vehiculo actual." };
      return { input: { vehicleId: row.id, data }, targetId: row.id, preview: { title: "Editar vehiculo", fields } };
    },
    async execute(input, actx) {
      const row = await fleetService.updateVehicle({ companyId: actx.companyId, id: input.vehicleId, data: input.data, actorId: actx.actorProfileId });
      return { id: row.id, summary: `Vehiculo actualizado: ${row.plate}`, link: LINK(row.id) };
    },
  };

  const deactivateVehicle = {
    key: "fleet.vehicle.deactivate",
    moduleKey: "runly.fleet",
    operation: "delete",
    label: "Desactivar vehiculo",
    permission: "fleet.vehicles.delete",
    description: "Desactiva (da de baja logica) a un vehiculo existente. Usa el vehicleId de fleet_vehicles_search o la matricula.",
    parameters: { type: "object", properties: { vehicleId: { type: "string" }, plate: { type: "string" } } },
    async prepare(args, actx) {
      const parsed = targetArgs.safeParse(args);
      if (!parsed.success) return { error: "Indica el vehiculo a desactivar." };
      const found = await resolveVehicle(fleetService, actx, parsed.data);
      if (found.error) return { error: found.error };
      return {
        input: { vehicleId: found.vehicle.id },
        targetId: found.vehicle.id,
        preview: { title: "Desactivar vehiculo", fields: [{ label: "Vehiculo", value: found.vehicle.plate }, { label: "Estado actual", value: VEHICLE_STATUS_LABEL[found.vehicle.status] ?? found.vehicle.status }] },
      };
    },
    async execute(input, actx) {
      const row = await fleetService.setVehicleEnabled({ companyId: actx.companyId, id: input.vehicleId, enabled: false, actorId: actx.actorProfileId });
      return { id: row.id, summary: `Vehiculo desactivado: ${row.plate}` };
    },
  };

  const createInsurancePolicy = {
    key: "fleet.insurance.create",
    moduleKey: "runly.fleet",
    operation: "create",
    label: "Crear poliza de seguro",
    permission: "fleet.insurance.create",
    description: "Crea una poliza de seguro para un vehiculo (aseguradora, numero, vigencia). Usa el vehicleId de fleet_vehicles_search o la matricula.",
    parameters: {
      type: "object",
      properties: {
        vehicleId: { type: "string" },
        plate: { type: "string" },
        insurer: { type: "string" },
        policyNumber: { type: "string" },
        coverageType: { type: "string", enum: ["basic", "comprehensive", "third_party", "other"] },
        startDate: { type: "string", description: "YYYY-MM-DD" },
        expiryDate: { type: "string", description: "YYYY-MM-DD" },
        premium: { type: "number" },
        currency: { type: "string", description: "Codigo de 3 letras, por defecto MXN." },
        notes: { type: "string" },
      },
      required: ["insurer", "policyNumber", "startDate", "expiryDate"],
    },
    async prepare(args, actx) {
      const parsed = insuranceCreateArgs.safeParse(args);
      if (!parsed.success) return { error: "Indica el vehiculo, la aseguradora, el numero de poliza y la vigencia (inicio y vencimiento)." };
      const a = parsed.data;
      const found = await resolveVehicle(fleetService, actx, a);
      if (found.error) return { error: found.error };
      if (a.expiryDate < a.startDate) return { error: "La fecha de vencimiento debe ser igual o posterior al inicio de vigencia." };
      const payload = {
        vehicle_id: found.vehicle.id, insurer_name: a.insurer, policy_number: a.policyNumber,
        coverage_type: a.coverageType ?? null, start_date: a.startDate, expiry_date: a.expiryDate,
        premium: a.premium ?? null, currency: a.currency ?? "MXN", notes: a.notes ?? null,
      };
      return {
        input: payload,
        preview: {
          title: "Crear poliza de seguro",
          fields: [
            { label: "Vehiculo", value: found.vehicle.plate },
            { label: "Aseguradora", value: a.insurer },
            { label: "Poliza", value: a.policyNumber },
            { label: "Vigencia", value: `${a.startDate} a ${a.expiryDate}` },
          ],
        },
      };
    },
    async execute(input, actx) {
      const row = await insuranceService.createPolicy({ companyId: actx.companyId, actorId: actx.actorProfileId, data: input });
      return { id: row.id, summary: `Poliza creada: ${row.insurer_name} ${row.policy_number}`, link: LINK(input.vehicle_id) };
    },
  };

  const updateInsurancePolicy = {
    key: "fleet.insurance.update",
    moduleKey: "runly.fleet",
    operation: "update",
    label: "Editar poliza de seguro",
    permission: "fleet.insurance.update",
    description: "Cambia el vencimiento, la prima, la cobertura o las notas de una poliza existente. Usa el polizaId que devuelve fleet_vehicle_detail.",
    parameters: {
      type: "object",
      properties: {
        policyId: { type: "string" },
        expiryDate: { type: "string", description: "YYYY-MM-DD" },
        premium: { type: "number" },
        coverageType: { type: "string", enum: ["basic", "comprehensive", "third_party", "other"] },
        notes: { type: "string" },
      },
      required: ["policyId"],
    },
    async prepare(args, actx) {
      const parsed = insuranceUpdateArgs.safeParse(args);
      if (!parsed.success) return { error: "Indica el polizaId (de fleet_vehicle_detail) y los campos a cambiar." };
      const a = parsed.data;
      const before = await insuranceService.getPolicy({ companyId: actx.companyId, id: a.policyId }).catch(() => null);
      if (!before) return { error: "No encontre esa poliza, o no pertenece a esta empresa." };
      const data = {};
      const fields = [{ label: "Poliza", value: `${before.insurer_name} ${before.policy_number}` }];
      if (a.expiryDate !== undefined && a.expiryDate !== before.expiry_date) {
        data.expiry_date = a.expiryDate;
        fields.push({ label: "Vencimiento", before: before.expiry_date, value: a.expiryDate });
      }
      if (a.premium !== undefined && a.premium !== (before.premium != null ? Number(before.premium) : null)) {
        data.premium = a.premium;
        fields.push({ label: "Prima", before: before.premium ?? "(vacio)", value: a.premium });
      }
      if (a.coverageType !== undefined && a.coverageType !== before.coverage_type) {
        data.coverage_type = a.coverageType;
        fields.push({ label: "Cobertura", before: before.coverage_type_label ?? before.coverage_type ?? "(vacio)", value: a.coverageType });
      }
      if (a.notes !== undefined && a.notes !== (before.notes ?? "")) {
        data.notes = a.notes;
        fields.push({ label: "Notas", before: before.notes ? "(con contenido)" : "(vacio)", value: a.notes ? "(con contenido)" : "(vacio)" });
      }
      if (!Object.keys(data).length) return { error: "No indicaste ningun cambio respecto a la poliza actual." };
      return { input: { policyId: a.policyId, data }, targetId: a.policyId, preview: { title: "Editar poliza de seguro", fields } };
    },
    async execute(input, actx) {
      const row = await insuranceService.updatePolicy({ companyId: actx.companyId, actorId: actx.actorProfileId, id: input.policyId, data: input.data });
      return { id: row.id, summary: `Poliza actualizada: ${row.insurer_name} ${row.policy_number}` };
    },
  };

  return [createVehicle, updateVehicle, deactivateVehicle, createInsurancePolicy, updateInsurancePolicy, ...createLogActions(logService)];
}
