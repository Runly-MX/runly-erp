import test from "node:test";
import assert from "node:assert/strict";
import { firstTabWithError, resolveRecordTabs, resolveSchemaTabs, tabOfSection, tabsWithErrors } from "../schema-tabs.js";

const TABS = [{ key: "general", label: "General" }, { key: "docs", label: "Documentos" }];

test("resolveSchemaTabs only returns tabs when there are two or more", () => {
  assert.deepEqual(resolveSchemaTabs({}), []);
  assert.deepEqual(resolveSchemaTabs({ tabs: [TABS[0]] }), []);
  assert.deepEqual(resolveSchemaTabs({ tabs: [...TABS, { label: "sin key" }] }), TABS);
});

test("sections without a known tab fall into the first tab", () => {
  assert.equal(tabOfSection({ tab: "docs" }, TABS), "docs");
  assert.equal(tabOfSection({ tab: "missing" }, TABS), "general");
  assert.equal(tabOfSection({}, []), null);
});

test("resolveRecordTabs: declared tabs win, else hero records group sections by kind", () => {
  const sections = [
    { type: "fields" },
    { type: "attachments" },
    { type: "component", id: "x", icon: "MessageSquare" },
    { type: "relation-list" },
    { type: "fields", tab: "related" },
  ];
  assert.equal(resolveRecordTabs({ hero: {}, tabs: TABS }, sections).derived, false);
  const derived = resolveRecordTabs({ hero: {} }, sections);
  assert.deepEqual(derived.tabs.map((t) => t.key), ["summary", "files", "activity", "related"]);
  assert.deepEqual(sections.map(derived.tabOf), ["summary", "files", "activity", "related", "related"]);
  assert.deepEqual(resolveRecordTabs({}, sections).tabs, []);
  assert.deepEqual(resolveRecordTabs({ hero: {}, recordTabs: false }, sections).tabs, []);
  assert.deepEqual(resolveRecordTabs({ hero: {} }, [{ type: "fields" }]).tabs, []);
  assert.deepEqual(
    resolveRecordTabs({ hero: {} }, [{ type: "fields" }], { hasRelatedExtra: true }).tabs.map((t) => t.label),
    ["Resumen", "Relacionados"],
  );
  assert.deepEqual(
    resolveRecordTabs({ hero: {} }, [{ type: "fields" }, { type: "component", id: "log", tab: "logbook" }]).tabs.map((t) => t.label),
    ["Resumen", "Bitácora"],
  );
});

test("error helpers find the tabs holding invalid fields in tab order", () => {
  const sections = [{ tab: "general", fields: ["nombre"] }, { tab: "docs", fields: ["contrato"] }];
  assert.deepEqual([...tabsWithErrors(sections, TABS, { contrato: {} })], ["docs"]);
  assert.equal(firstTabWithError(sections, TABS, { contrato: {}, nombre: {} }), "general");
  assert.equal(firstTabWithError(sections, TABS, {}), null);
});
