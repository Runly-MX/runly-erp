import { test } from "node:test";
import assert from "node:assert/strict";
import { segmentedLayout } from "../../lib/segmented-layout.js";

const opts = (...labels) => labels.map((label, i) => ({ value: String(i), label }));

test("segmented options keep a regular layout on phones and never overflow", () => {
  assert.equal(segmentedLayout(opts("Sí", "No")), "grid-flow-col auto-cols-fr");
  // Perfil: four medium labels -> 2x2 on phones, one row from 640px.
  assert.match(segmentedLayout(opts("Económico", "Equilibrado", "Avanzado", "Personalizado")), /^grid-cols-2 /);
  // Long sentences -> one column on phones.
  assert.match(segmentedLayout(opts("Empresas heredan la configuración compartida", "Empresas sin IA hasta autorizarlas")), /^grid-cols-1 /);
  assert.equal(segmentedLayout(opts("Día", "Semana", "Mes")), "grid-flow-col auto-cols-fr");
});
