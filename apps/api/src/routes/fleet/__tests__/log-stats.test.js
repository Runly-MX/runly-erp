import test from "node:test";
import assert from "node:assert/strict";
import { findConflict, fuelStretches, roadPieces, summarizeDrivers, summarizeVehicle } from "../log-stats.js";

const day = (n) => new Date(Date.UTC(2026, 11, n, 12));
const fuel = (id, km, liters, extra = {}) => ({ id, kind: "fuel", occurred_at: day(Number(id)), odometer_km: km, liters, full_tank: true, missed_previous: false, total_cost: liters * 24, driver_id: null, ...extra });
const trip = (id, from, to, driver = "a") => ({ id, kind: "trip", occurred_at: day(1), ended_at: to === null ? null : day(2), odometer_km: from, end_odometer_km: to, driver_id: driver, driver_name: driver });

test("consumption needs two full tanks and adds the partial loads between them", () => {
  assert.deepEqual(fuelStretches([fuel("1", 1000, 40)]), []);
  const [s] = fuelStretches([fuel("3", 1500, 30), fuel("1", 1000, 40), fuel("2", 1200, 20, { full_tank: false })]);
  assert.equal(s.km, 500);
  assert.equal(s.liters, 50);
  assert.equal(s.kmPerLiter, 10);
});

test("a load that was never recorded breaks the measurement instead of inflating it", () => {
  const out = fuelStretches([fuel("1", 1000, 40), fuel("2", 2000, 40, { missed_previous: true }), fuel("3", 2400, 40)]);
  assert.deepEqual(out.map((s) => s.entryId), ["3"]);
});

test("high consumption compares with at least three earlier stretches of the same vehicle", () => {
  const loads = [fuel("1", 0, 40), fuel("2", 400, 40), fuel("3", 800, 40), fuel("4", 1200, 40), fuel("5", 1480, 40)];
  assert.deepEqual(fuelStretches(loads).map((s) => s.high), [false, false, false, true]);
  assert.equal(fuelStretches(loads.slice(1)).some((s) => s.high), false);
});

test("the road marks the kilometres without a trip and runs an open trip to the last reading", () => {
  const pieces = roadPieces([trip("t2", 150, null, "b"), trip("t1", 90, 120)], 100, 200);
  assert.deepEqual(pieces.map((p) => [p.type, p.fromKm, p.toKm]), [["trip", 100, 120], ["gap", 120, 150], ["trip", 150, 200]]);
  assert.equal(pieces[2].open, true);
});

test("a vehicle without readings has no kilometres, consumption or cost per km", () => {
  const s = summarizeVehicle({ entries: [], fuelHistory: [], fromKm: null, toKm: null, from: day(1) });
  assert.deepEqual([s.km, s.kmPerLiter, s.costPerKm, s.untrackedKm], [0, null, null, 0]);
});

test("period totals: stretches that close in the period, cost per km and driver kilometres", () => {
  const entries = [fuel("10", 1500, 50, { driver_id: "a", driver_name: "a" }), trip("t", 1100, 1400)];
  const s = summarizeVehicle({ entries, fuelHistory: [fuel("1", 1000, 40), entries[0]], fromKm: 1000, toKm: 1500, from: day(5) });
  assert.equal(s.kmPerLiter, 10);
  assert.equal(s.costPerKm, 2.4);
  assert.equal(s.untrackedKm, 200);
  const [driver] = summarizeDrivers(entries, s.pieces);
  assert.deepEqual([driver.km, driver.trips, driver.liters, driver.minutes], [300, 1, 50, 1440]);
});

test("the odometer never goes down, in either direction of time", () => {
  const others = [fuel("10", 1000, 40), fuel("20", 2000, 40)];
  assert.equal(findConflict(others, fuel("15", 1500, 40)), null);
  assert.equal(findConflict(others, fuel("15", 900, 40)).reason, "below");
  assert.equal(findConflict(others, fuel("15", 2100, 40)).reason, "above");
  assert.equal(findConflict(others, fuel("21", 1999, 40)).other.km, 2000);
  const now = [fuel("15", 1500, 40)];
  assert.equal(findConflict(now, fuel("15", 900, 40), { isNew: true }).reason, "below");
  assert.equal(findConflict(now, fuel("15", 1600, 40), { isNew: true }), null);
});

test("a vehicle cannot make two trips at the same time, but one may start when the other ends", () => {
  const first = { ...trip("t1", 100, 200), occurred_at: day(1), ended_at: day(3) };
  const next = (start, from) => ({ ...trip("t2", from, null), occurred_at: day(start) });
  assert.equal(findConflict([first], next(2, 200)).reason, "overlap");
  assert.equal(findConflict([first], next(3, 200)), null);
  assert.equal(findConflict([{ ...first, ended_at: null, end_odometer_km: null }], next(5, 300)).reason, "overlap");
});
