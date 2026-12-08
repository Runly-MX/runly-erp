import { test } from "node:test";
import assert from "node:assert/strict";
import { segmentedFit, segmentedPresentation } from "../../lib/segmented-layout.js";

const opts = (...labels) => labels.map((label, i) => ({ value: String(i), label }));

test("row threshold grows with the labels and stays under 280px phones for short sets", () => {
  const yesNo = segmentedFit(opts("Sí", "No")).rowEm;
  const perfil = segmentedFit(opts("Económico", "Equilibrado", "Avanzado", "Personalizado")).rowEm;
  const sentences = segmentedFit(opts("Empresas heredan la configuración compartida", "Empresas sin IA hasta autorizarlas")).rowEm;
  assert.ok(yesNo < 6, `Sí/No ${yesNo}em`);
  assert.ok(yesNo < perfil && perfil < sentences);
  // MirAI examples need more than an iPhone-width card (about 300px at 14px = 21em) and less than a desktop form.
  assert.ok(perfil > 21 && perfil < 40, `Perfil ${perfil}em`);
  assert.ok(sentences > 21 && sentences < 50, `sentences ${sentences}em`);
});

test("longer labels get proportionally wider segments; non-text labels fall back to the value", () => {
  const { grow } = segmentedFit(opts("Mes", "Mes anterior"));
  assert.ok(grow[1] > grow[0]);
  assert.ok(segmentedFit([{ value: "color", label: { type: "svg" } }]).rowEm > 2);
});

test("presentation: auto collapses to a dropdown, navigation scrolls, explicit layouts are kept", () => {
  assert.equal(segmentedPresentation("auto", true), "segmented");
  assert.equal(segmentedPresentation("auto", false), "dropdown");
  assert.equal(segmentedPresentation("scroll", false), "segmented");
  assert.equal(segmentedPresentation("row", false), "segmented");
  assert.equal(segmentedPresentation("stack", true), "stack");
  assert.equal(segmentedPresentation("dropdown", true), "dropdown");
  assert.equal(segmentedPresentation("unknown", false), "dropdown");
});
