import test from "node:test";
import assert from "node:assert/strict";
import { readUrlView, resolveInitialView, writeUrlView } from "../table-view-state.js";
import { buildExportRequest, buildListParams, fileNameFrom, withParams } from "../table-query.js";
import { buildCounterItems, readCounts, resolveCounters } from "../table-counters.js";

const SPECS = [
  { key: "status", type: "select", options: [{ value: "maintenance" }, { value: "active" }] },
  { key: "tag", type: "multiselect", options: [{ value: "a" }, { value: "b" }] },
  { key: "created", type: "daterange", fromKey: "createdFrom", toKey: "createdTo" },
];

test("URL filters: only declared params with known values", () => {
  assert.deepEqual(readUrlView("?status=maintenance&q=abc&tag=a,zz,b&createdFrom=2026-01-02&other=1", SPECS), {
    filters: { status: "maintenance", tag: ["a", "b"], createdFrom: "2026-01-02" },
    search: "abc",
  });
  assert.equal(readUrlView("?status=bogus&createdTo=ayer&other=1", SPECS), null);
});

test("URL follows the filters and keeps unrelated params", () => {
  assert.equal(writeUrlView("?tab=2&status=active&q=x", SPECS, { status: "maintenance", tag: ["a", "b"] }, ""), "?tab=2&status=maintenance&tag=a%2Cb");
  assert.equal(writeUrlView("?status=active", SPECS, { status: "" }, " "), "");
});

test("a link wins for the visit; the saved view returns whole when the URL matches it", () => {
  const saved = { page: 3, search: "", filters: { status: "active", tag: "" }, sortBy: "plate", sortDir: "desc", selectedIds: ["1"] };
  assert.deepEqual(resolveInitialView(saved, null, SPECS), { view: saved, fromUrl: false });
  assert.deepEqual(resolveInitialView(saved, { filters: { status: "active" }, search: "" }, SPECS), { view: saved, fromUrl: false });
  assert.deepEqual(resolveInitialView(saved, { filters: { status: "maintenance" }, search: "" }, SPECS), {
    view: { filters: { status: "maintenance" }, search: "", page: 1, sortBy: "plate", sortDir: "desc", selectedIds: [] },
    fromUrl: true,
  });
});

test("export sends the list query, and ids in the body for a selection", () => {
  const query = String(buildListParams({ search: " abc ", filters: { status: "active", driver: "" }, sortBy: "plate", sortDir: "asc" }));
  assert.equal(query, "search=abc&status=active&sortBy=plate&sortDir=asc");
  assert.deepEqual(buildExportRequest({ url: "/x/export?type=repair", format: "xlsx", query: "status=draft" }), {
    url: "/x/export?type=repair&status=draft&format=xlsx", method: "GET", body: undefined,
  });
  const selected = buildExportRequest({ url: "/x/export", format: "xlsx", query: "", ids: ["1"] });
  assert.equal(selected.method, "POST");
  assert.equal(selected.body, '{"ids":["1"]}');
  assert.equal(withParams("/x", new URLSearchParams()), "/x");
  assert.equal(fileNameFrom('attachment; filename="seguros.xlsx"', "x"), "seguros.xlsx");
  assert.equal(fileNameFrom(null, "x.xlsx"), "x.xlsx");
});

test("counters take options from the column, with total and share", () => {
  const columns = [{ field: "status", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] }];
  const counters = resolveCounters({ counters: { field: "status" } }, columns);
  assert.equal(counters.param, "status");
  assert.equal(resolveCounters({}, columns), null);
  assert.deepEqual(readCounts({ meta: { counts: { a: 1 } } }), { a: 1 });
  assert.equal(readCounts({ data: [] }), null);
  assert.deepEqual(
    buildCounterItems({ a: 3, b: 1 }, counters).map((i) => [i.value, i.label, i.count, i.percent]),
    [["", "Todos", 4, null], ["a", "A", 3, 75], ["b", "B", 1, 25]],
  );
});
