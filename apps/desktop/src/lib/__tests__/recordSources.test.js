import test from "node:test";
import assert from "node:assert/strict";
import { recordRefOf } from "../universal/recordSources.js";

test("a search record maps to its preview entity; unknown sources and non-records navigate", () => {
  assert.deepEqual(recordRefOf({ kind: "record", key: "record:inventory:0190-abc" }), { entityType: "inventory_item", recordId: "0190-abc" });
  assert.deepEqual(recordRefOf({ kind: "record", key: "record:fleet_vehicles:v1:2" }), { entityType: "vehicle", recordId: "v1" });
  assert.equal(recordRefOf({ kind: "record", key: "record:help:inventory" }), null);
  assert.equal(recordRefOf({ kind: "module", key: "module:runly.inventory" }), null);
});
