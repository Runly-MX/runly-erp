import assert from "node:assert/strict";
import { test } from "node:test";
import { colorName } from "../color-name.js";

test("colorName picks the nearest Spanish name", () => {
  assert.equal(colorName("#f8fafc"), "Blanco");
  assert.equal(colorName("#0f172a"), "Negro");
  assert.equal(colorName("#dc2626"), "Rojo");
  assert.equal(colorName("#1e40af"), "Azul");
  assert.match(colorName("#f59e0b"), /^(Amarillo|Naranja)$/);
  assert.equal(colorName("#64748b"), "Gris");
  assert.equal(colorName("#000"), "Negro");
  assert.equal(colorName("verde oliva"), null);
});
