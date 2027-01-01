import test from "node:test";
import assert from "node:assert/strict";
import { dialKm, dialTicks, driverColors, formatDuration, roadTicks } from "../lib/fleet-log.js";

test("road ticks are round and stay inside the stretch", () => {
  assert.deepEqual(roadTicks(45120, 46010), [45200, 45400, 45600, 45800, 46000]);
  assert.deepEqual(roadTicks(10, 13), [10, 11, 12, 13]);
  assert.deepEqual(roadTicks(500, 500), []);
});

test("after a replaced odometer the marks are what each one showed", () => {
  const dials = [{ fromKm: 0, offset: 0 }, { fromKm: 45500, offset: 45500 }];
  assert.deepEqual([dialKm(dials, 45500), dialKm(dials, 45500, { closing: true }), dialKm(dials, 45800)], [0, 45500, 300]);
  assert.deepEqual(dialTicks(dials, 45120, 46010).map((t) => [t.km, t.label]), [[45200, 45200], [45400, 45400], [45500, 0], [45700, 200], [45900, 400]]);
  assert.deepEqual(dialTicks([dials[0]], 45120, 46010).map((t) => t.label), roadTicks(45120, 46010));
});

test("a driver keeps the same colour whatever the order of the list", () => {
  const drivers = [{ driverId: "b" }, { driverId: "a" }, { driverId: "c" }];
  assert.deepEqual(driverColors(drivers), driverColors([...drivers].reverse()));
  const many = driverColors(Array.from({ length: 9 }, (_, i) => ({ driverId: `d${i}` })));
  assert.equal(many.get("d8"), "var(--viz-other)");
  const company = ["a", "b", "c"].map((id) => ({ id }));
  assert.equal(driverColors([{ driverId: "c" }], company).get("c"), "var(--viz-3)");
});

test("durations read in the largest useful unit", () => {
  assert.deepEqual([45, 60, 135, 1440, 1620].map(formatDuration), ["45 min", "1 h", "2 h 15 min", "1 d", "1 d 3 h"]);
});
