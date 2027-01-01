import test from "node:test";
import assert from "node:assert/strict";
import { createFleetMiraiQueries } from "../fleet-mirai-queries.js";
import { createFleetMiraiActions } from "../mirai-actions.js";
import { createFleetMiraiCapabilities } from "../mirai-capabilities.js";
import { createPublicLookup } from "../../../services/ai/public-lookup.js";
import { panelActionVisible, tierOf } from "../../chat/mirai-enterprise-catalog.js";

const actx = { companyId: "co1", actorProfileId: "me", actorAuthUserId: "auth1" };

function fakeFleetService({ vehicles = [], byId = new Map() } = {}) {
  return {
    async listVehicles({ search }) {
      const q = String(search ?? "").toLowerCase();
      const filtered = q ? vehicles.filter((v) => v.plate.toLowerCase().includes(q)) : vehicles;
      return { data: filtered, pagination: { total: filtered.length } };
    },
    async getVehicle({ id }) {
      const row = byId.get(id);
      if (!row) throw new Error("not found");
      return row;
    },
    async createVehicle({ data }) {
      return { id: "new1", plate: data.plate };
    },
    async updateVehicle({ id, data }) {
      return { ...byId.get(id), ...data, id };
    },
    async setVehicleEnabled({ id, enabled }) {
      return { ...byId.get(id), id, enabled };
    },
  };
}

function fakeDriverService({ drivers = [] } = {}) {
  return {
    async listDrivers({ search }) {
      const q = String(search ?? "").toLowerCase();
      const filtered = q ? drivers.filter((d) => d.full_name.toLowerCase().includes(q)) : drivers;
      return { data: filtered, pagination: { total: filtered.length } };
    },
  };
}

function fakeInsuranceService({ byId = new Map() } = {}) {
  return {
    async createPolicy({ data }) {
      return { id: "pol1", insurer_name: data.insurer_name, policy_number: data.policy_number };
    },
    async getPolicy({ id }) {
      const row = byId.get(id);
      if (!row) throw new Error("not found");
      return row;
    },
    async updatePolicy({ id, data }) {
      return { ...byId.get(id), ...data, id };
    },
  };
}

test("fleet_vehicles_search: filters by text and caps stable ids", async () => {
  const vehicles = [{ id: "v1", plate: "ABC-123", vehicle_brand_name: "Nissan", vehicle_model_name: "NP300", status: "active" }];
  const [search] = createFleetMiraiQueries({ prisma: {}, fleetService: fakeFleetService({ vehicles }), driverService: fakeDriverService() });
  const out = await search.run({ search: "abc" }, actx);
  assert.equal(out.total, 1);
  assert.equal(out.vehiculos[0].vehicleId, "v1");
  assert.equal(out.vehiculos[0].estado, "activo");
});

test("fleet_vehicle_detail: returns an error when the vehicle is not accessible", async () => {
  const [, detail] = createFleetMiraiQueries({ prisma: {}, fleetService: fakeFleetService(), driverService: fakeDriverService() });
  const out = await detail.run({ vehicleId: "nope" }, actx);
  assert.ok(out.error);
});

test("fleet_vehicle_detail: surfaces the active insurance policy with its polizaId", async () => {
  const byId = new Map([
    ["v1", { id: "v1", plate: "ABC-123", status: "active", active_insurance_policy: { id: "pol1", insurer_name: "GNP", policy_number: "P-1", expiry_date: "2026-12-01", coverage_type_label: "Integral" } }],
  ]);
  const [, detail] = createFleetMiraiQueries({ prisma: {}, fleetService: fakeFleetService({ byId }), driverService: fakeDriverService() });
  const out = await detail.run({ vehicleId: "v1" }, actx);
  assert.equal(out.seguroActivo.polizaId, "pol1");
  assert.equal(out.seguroActivo.aseguradora, "GNP");
});

test("fleet_summary: groupBy status uses Prisma's exact groupBy, and exact expiring-insurance count", async () => {
  const prisma = {
    fleetVehicle: { groupBy: async () => [{ status: "active", _count: { id: 5 } }, { status: "retired", _count: { id: 1 } }] },
    $queryRaw: async (strings) => (String(strings[0]).includes("COUNT(*)::int AS total") ? [{ total: 2 }] : [{ policyId: "p1", plate: "ABC-123", expiryDate: "2026-10-01" }]),
  };
  const [, , summary] = createFleetMiraiQueries({ prisma, fleetService: fakeFleetService(), driverService: fakeDriverService() });
  const out = await summary.run({ groupBy: "status" }, actx);
  assert.equal(out.totalVehiculos, 6);
  assert.equal(out.segurosPorVencer.total, 2);
  assert.equal(out.segurosPorVencer.polizas.length, 1);
});

test("fleet_drivers_search: returns stable ids and the exact total", async () => {
  const drivers = [{ id: "d1", full_name: "Juan Perez", phone: "555", license_number: "L1", status: "active" }];
  const [, , , driversSearch] = createFleetMiraiQueries({ prisma: {}, fleetService: fakeFleetService(), driverService: fakeDriverService({ drivers }) });
  const out = await driversSearch.run({ search: "juan" }, actx);
  assert.equal(out.total, 1);
  assert.equal(out.choferes[0].driverId, "d1");
});

test("fleet_public_vehicle_info: errors when lookup is not configured, and when brand/model are missing", async () => {
  const byId = new Map([["v1", { id: "v1", plate: "ABC-123", brand: null, model_name: null }]]);
  const disabled = createPublicLookup({ search: null, env: {} });
  const [, , , , lookupTool] = createFleetMiraiQueries({ prisma: {}, fleetService: fakeFleetService({ byId }), driverService: fakeDriverService(), publicLookup: disabled });
  assert.ok((await lookupTool.run({ vehicleId: "v1" }, actx)).error);

  const enabled = createPublicLookup({ search: async () => ({ results: [] }) });
  const [, , , , lookupTool2] = createFleetMiraiQueries({ prisma: {}, fleetService: fakeFleetService({ byId }), driverService: fakeDriverService(), publicLookup: enabled });
  const out = await lookupTool2.run({ vehicleId: "v1" }, { ...actx, turn: {} });
  assert.ok(out.error); // missing brand/model
});

test("describeContext returns null when the vehicle is not found", async () => {
  const cap = createFleetMiraiCapabilities({ prisma: {} });
  const line = await cap.describeContext({ recordType: "vehicle", recordId: "v1" }, actx);
  assert.equal(line, null);
});

test("create vehicle: prepare writes nothing; execute calls the service", async () => {
  const actions = Object.fromEntries(createFleetMiraiActions({ fleetService: fakeFleetService(), driverService: fakeDriverService(), insuranceService: fakeInsuranceService() }).map((a) => [a.key, a]));
  const prepared = await actions["fleet.vehicle.create"].prepare({ plate: "XYZ-999" }, actx);
  assert.equal(prepared.input.plate, "XYZ-999");
  const res = await actions["fleet.vehicle.create"].execute(prepared.input, actx);
  assert.equal(res.id, "new1");
});

test("update vehicle: ambiguous plate lists the matches instead of guessing", async () => {
  const vehicles = [{ id: "v1", plate: "ABC-111", status: "active" }, { id: "v2", plate: "ABC-222", status: "active" }];
  const actions = Object.fromEntries(createFleetMiraiActions({ fleetService: fakeFleetService({ vehicles }), driverService: fakeDriverService(), insuranceService: fakeInsuranceService() }).map((a) => [a.key, a]));
  const out = await actions["fleet.vehicle.update"].prepare({ plate: "ABC", status: "maintenance" }, actx);
  assert.ok(out.error.includes("ABC-111"));
  assert.ok(out.error.includes("ABC-222"));
});

test("deactivate vehicle: calls setVehicleEnabled(false)", async () => {
  const byId = new Map([["v1", { id: "v1", plate: "ABC-123", status: "active" }]]);
  const actions = Object.fromEntries(createFleetMiraiActions({ fleetService: fakeFleetService({ byId }), driverService: fakeDriverService(), insuranceService: fakeInsuranceService() }).map((a) => [a.key, a]));
  const prepared = await actions["fleet.vehicle.deactivate"].prepare({ vehicleId: "v1" }, actx);
  assert.equal(prepared.targetId, "v1");
  const res = await actions["fleet.vehicle.deactivate"].execute(prepared.input, actx);
  assert.equal(res.id, "v1");
});

test("insurance create: resolves the vehicle by plate and validates the date range", async () => {
  const byId = new Map([["v1", { id: "v1", plate: "ABC-123", status: "active" }]]);
  const vehicles = [{ id: "v1", plate: "ABC-123" }];
  const actions = Object.fromEntries(createFleetMiraiActions({ fleetService: fakeFleetService({ byId, vehicles }), driverService: fakeDriverService(), insuranceService: fakeInsuranceService() }).map((a) => [a.key, a]));
  const badRange = await actions["fleet.insurance.create"].prepare({ plate: "ABC-123", insurer: "GNP", policyNumber: "P-1", startDate: "2026-12-01", expiryDate: "2026-01-01" }, actx);
  assert.ok(badRange.error);
  const prepared = await actions["fleet.insurance.create"].prepare({ plate: "ABC-123", insurer: "GNP", policyNumber: "P-1", startDate: "2026-01-01", expiryDate: "2026-12-01" }, actx);
  assert.equal(prepared.input.vehicle_id, "v1");
  const res = await actions["fleet.insurance.create"].execute(prepared.input, actx);
  assert.equal(res.id, "pol1");
});

test("insurance update: no-op change is rejected", async () => {
  const byId = new Map([["pol1", { id: "pol1", insurer_name: "GNP", policy_number: "P-1", expiry_date: "2026-12-01", premium: 100, coverage_type: "basic", coverage_type_label: "Básica", notes: null }]]);
  const actions = Object.fromEntries(createFleetMiraiActions({ fleetService: fakeFleetService(), driverService: fakeDriverService(), insuranceService: fakeInsuranceService({ byId }) }).map((a) => [a.key, a]));
  const out = await actions["fleet.insurance.update"].prepare({ policyId: "pol1", expiryDate: "2026-12-01" }, actx);
  assert.ok(out.error);
});

function fakeLogService({ writes = [] } = {}) {
  const vehicles = [
    { id: "0199c000-0000-7000-8000-000000000001", plate: "ABC-123", model: "Toyota Hilux", driver_id: "0199c000-0000-7000-8000-00000000000a", odometer_km: 1000, odometer_day: "2026-12-30", tank_capacity_liters: 80, open_trip: null },
    { id: "0199c000-0000-7000-8000-000000000002", plate: "XYZ-987", model: "Nissan NP300", driver_id: null, odometer_km: 5000, odometer_day: "2026-12-31", tank_capacity_liters: null,
      open_trip: { id: "0199c000-0000-7000-8000-0000000000f1", driver_id: "0199c000-0000-7000-8000-00000000000b", driver_name: "Ana López", occurred_at: "2026-12-31T15:00:00Z", odometer_km: 4900, destination: "Obra" } },
    { id: "0199c000-0000-7000-8000-000000000003", plate: "NIS-000", model: "Nissan Versa", driver_id: null, odometer_km: null, odometer_day: null, tank_capacity_liters: null, open_trip: null },
  ];
  const drivers = [
    { id: "0199c000-0000-7000-8000-00000000000a", name: "Juan Pérez", status: "active" },
    { id: "0199c000-0000-7000-8000-00000000000b", name: "Ana López", status: "active" },
    { id: "0199c000-0000-7000-8000-00000000000c", name: "Mariana Ortega", status: "active" },
  ];
  return {
    async getOptions() { return { vehicles, drivers }; },
    async saveEntry({ data }) { writes.push(data); return { id: "e1", plate: "ABC-123", ...data }; },
    async finishTrip({ id, data }) { writes.push({ id, ...data }); return { id, plate: "XYZ-987" }; },
  };
}

const logActions = (logService) => Object.fromEntries(createFleetMiraiActions({ logService }).map((a) => [a.key, a]));

test("logbook tools and actions carry their permissions and are visible in the panel", () => {
  const tools = createFleetMiraiQueries({ prisma: {}, logService: fakeLogService() }).slice(-2);
  assert.deepEqual(tools.map((t) => [t.name, t.permission]), [["fleet_vehicles_in_use", "fleet.log.read"], ["fleet_log_summary", "fleet.log.read"]]);
  const actions = logActions(fakeLogService());
  for (const key of ["fleet.log.fuel", "fleet.log.trip_start", "fleet.log.trip_finish", "fleet.log.reading"]) {
    assert.equal(actions[key].permission, "fleet.log.create");
    assert.equal(tierOf(key), "staged");
    assert.ok(panelActionVisible(key, null, {}));
  }
});

test("fleet_vehicles_in_use: answers who has a vehicle, ignoring accents", async () => {
  const tool = createFleetMiraiQueries({ prisma: {}, logService: fakeLogService() }).find((t) => t.name === "fleet_vehicles_in_use");
  const out = await tool.run({ search: "lopez" }, actx);
  assert.equal(out.total, 1);
  assert.equal(out.vehiculos[0].loTrae, "Ana López");
  assert.equal(out.vehiculos[0].placa, "XYZ-987");
  assert.equal((await tool.run({ onlyInUse: true }, actx)).enUso, 1);
});

test("fuel: resolves the Hilux, uses its usual driver, warns over the tank and writes only on execute", async () => {
  const writes = [];
  const fuel = logActions(fakeLogService({ writes }))["fleet.log.fuel"];
  const prepared = await fuel.prepare({ vehicle: "hilux", liters: 90, odometerKm: 1200, totalCost: 2000 }, actx);
  assert.equal(writes.length, 0);
  const field = (label) => prepared.preview.fields.find((f) => f.label === label)?.value;
  assert.equal(field("Vehiculo"), "ABC-123 (Toyota Hilux)");
  assert.equal(field("Chofer"), "Juan Pérez");
  assert.equal(field("Revisa"), "Al tanque le caben 80 L");
  const res = await fuel.execute(prepared.input, actx);
  assert.equal(writes[0].kind, "fuel");
  assert.equal(res.link, "/app/m/runly.fleet/logbook");
  assert.match((await fuel.prepare({ vehicle: "hilux", liters: 40 }, actx)).error, /1,000 km/);
  assert.match((await fuel.prepare({ vehicle: "hilux", liters: 40, odometerKm: 900 }, actx)).error, /no puede bajar/);
});

test("logbook: ambiguous vehicle lists plates; trips are refused when out and measured on return", async () => {
  const writes = [];
  const actions = logActions(fakeLogService({ writes }));
  const ambiguous = await actions["fleet.log.reading"].prepare({ vehicle: "nissan", odometerKm: 9000 }, actx);
  assert.match(ambiguous.error, /XYZ-987, NIS-000/);
  const out = await actions["fleet.log.trip_start"].prepare({ vehicle: "XYZ-987", driver: "juan" }, actx);
  assert.match(out.error, /Ana López/);
  const start = await actions["fleet.log.trip_start"].prepare({ vehicle: "ABC-123", driver: "juan" }, actx);
  assert.equal(start.input.odometer_km, 1000);
  const ana = await actions["fleet.log.trip_start"].prepare({ vehicle: "ABC-123", driver: "ana" }, actx);
  assert.equal(ana.preview.fields.find((f) => f.label === "Chofer").value, "Ana López", "not Mariana");
  const back = await actions["fleet.log.trip_finish"].prepare({ vehicle: "np300", odometerKm: 5100 }, actx);
  assert.equal(back.preview.fields.find((f) => f.label === "Recorrido").value, "200 km");
  await actions["fleet.log.trip_finish"].execute(back.input, actx);
  assert.equal(writes[0].id, "0199c000-0000-7000-8000-0000000000f1");
  assert.equal(writes[0].end_odometer_km, 5100);
});
