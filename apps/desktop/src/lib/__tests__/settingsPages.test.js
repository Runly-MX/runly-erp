import test from "node:test";
import assert from "node:assert/strict";
import { visibleSettingsPages } from "../settingsPages.js";
import { buildCommandItems } from "../commandPalette.js";

const core = [{ key: "runly.core", name: "Runly Core", color: "#111" }];

test("admins find Archivos y OCR by typing ocr", () => {
  const settingsPages = visibleSettingsPages(core, { canManage: true });
  const { sections } = buildCommandItems({ availableModules: core, query: "ocr", settingsPages });
  const hit = sections.flatMap((s) => s.items).find((i) => i.title === "Archivos y OCR");
  assert.equal(hit?.target, "/app/m/runly.core/settings/ocr");
});

test("people without core.manage or the module do not see settings pages", () => {
  assert.equal(visibleSettingsPages(core, { canManage: false }).length, 0);
  assert.equal(visibleSettingsPages([], { canManage: true }).length, 0);
});
