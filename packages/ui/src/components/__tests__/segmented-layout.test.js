import { test } from "node:test";
import assert from "node:assert/strict";
import { segmentedBasis, segmentedFit } from "../../lib/segmented-layout.js";

const opts = (...labels) => labels.map((label, i) => ({ value: String(i), label }));

test("row threshold grows with the labels and stays under 280px phones for short sets", () => {
  const yesNo = segmentedFit(opts("Sí", "No")).rowEm;
  const perfil = segmentedFit(opts("Económico", "Equilibrado", "Avanzado", "Personalizado")).rowEm;
  const sentences = segmentedFit(opts("Empresas heredan la configuración compartida", "Empresas sin IA hasta autorizarlas")).rowEm;
  assert.ok(yesNo < 6, `Sí/No ${yesNo}em`);
  assert.ok(yesNo < perfil && perfil < sentences);
  // MirAI examples stack on an iPhone-width card (about 300px of control at 14px = 21em) and share a row on desktop.
  assert.ok(perfil > 21 && perfil < 40, `Perfil ${perfil}em`);
  assert.ok(sentences > 21 && sentences < 50, `sentences ${sentences}em`);
});

test("longer labels get proportionally wider segments; non-text labels fall back to the value", () => {
  const { grow } = segmentedFit(opts("Mes", "Mes anterior"));
  assert.ok(grow[1] > grow[0]);
  assert.ok(segmentedFit([{ value: "color", label: { type: "svg" } }]).rowEm > 2);
});

test("layout picks the flex-basis: auto switches at the threshold, row and stack are fixed", () => {
  assert.equal(segmentedBasis("auto", 20), "calc((20em - 100%) * 999)");
  assert.equal(segmentedBasis("row", 20), "0%");
  assert.equal(segmentedBasis("stack", 20), "100%");
});
