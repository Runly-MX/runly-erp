import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SECTION, SECTIONS, parseWorkspaceLocation, sectionById, workspaceSearch } from "../builderWorkspaceNav.js";
import { describeDiagnostic } from "../builderDiagnostics.js";

test("parses section and item, falling back to the overview", () => {
  assert.deepEqual(parseWorkspaceLocation("?section=data&item=activo"), { section: "data", item: "activo" });
  assert.deepEqual(parseWorkspaceLocation("?tab=pages"), { section: "pages", item: null });
  assert.equal(parseWorkspaceLocation("?section=nope").section, DEFAULT_SECTION);
  assert.equal(parseWorkspaceLocation("").section, DEFAULT_SECTION);
});

test("builds a search string that keeps other params and drops a null item", () => {
  assert.equal(workspaceSearch("?x=1&item=a", "views"), "?x=1&section=views");
  assert.equal(workspaceSearch("", "data", "activo"), "?section=data&item=activo");
});

test("every section a diagnostic can point to exists in the workspace", () => {
  for (const root of ["entities", "views", "navigation", "permissions", "publicLinks", "connections", "extensions", "name"]) {
    const tab = describeDiagnostic({ path: `${root}[0]`, code: "X" }, {}).tab;
    assert.ok(SECTIONS.some((section) => section.id === tab), root);
  }
  assert.equal(sectionById("zzz").id, DEFAULT_SECTION);
});

test("section ids are unique", () => {
  assert.equal(new Set(SECTIONS.map((section) => section.id)).size, SECTIONS.length);
});

test("counts items per section from the definition", async () => {
  const { sectionCounts } = await import("../builderWorkspaceNav.js");
  const counts = sectionCounts({
    entities: [{ key: "a", actions: [{}, {}] }, { key: "b" }],
    views: [{ kind: "TABLE", generated: true }, { kind: "DASHBOARD" }, { kind: "COMPOSED" }],
    automations: [{}],
  });
  assert.deepEqual([counts.data, counts.views, counts.pages, counts.actions, counts.automations, counts.public], [2, 1, 1, 2, 1, 0]);
});
