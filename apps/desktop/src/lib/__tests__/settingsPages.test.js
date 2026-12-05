import test from "node:test";
import assert from "node:assert/strict";
import { visibleSettingsPages } from "../settingsPages.js";
import { buildCommandItems } from "../commandPalette.js";

const core = [{
  key: "runly.core", name: "Runly Core", color: "#111",
  manifest: { homeSearch: { pages: [{ id: "ocr", title: "Archivos y OCR", path: "/settings/ocr", permission: "core.manage", terms: ["ocr", "escaneo"] }] } },
}];

test("a person with the permission finds Archivos y OCR by typing ocr", () => {
  const settingsPages = visibleSettingsPages(core, { permissions: ["core.manage"] });
  const { sections } = buildCommandItems({ availableModules: core, query: "ocr", settingsPages });
  const hit = sections.flatMap((s) => s.items).find((i) => i.title === "Archivos y OCR");
  assert.equal(hit?.target, "/app/m/runly.core/settings/ocr");
});

test("no permission or no module means no shortcut", () => {
  assert.equal(visibleSettingsPages(core, { permissions: [] }).length, 0);
  assert.equal(visibleSettingsPages([], { isAdmin: true }).length, 0);
});
