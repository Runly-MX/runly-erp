import test from "node:test";
import assert from "node:assert/strict";
import { countHits, exportText, highlight } from "../universal/documentText.js";

test("search ignores case and accents but returns the original text", () => {
  const parts = highlight("Número de SERIE 0045 y numero 2", "numero");
  assert.deepEqual(parts.filter((p) => p.hit).map((p) => p.text), ["Número", "numero"]);
  assert.equal(parts.map((p) => p.text).join(""), "Número de SERIE 0045 y numero 2");
});
test("special characters in the query are literal, empty query hits nothing", () => {
  assert.equal(countHits("a.b (c) a.b", "a.b"), 2);
  assert.equal(countHits("abc", "(c"), 0);
  assert.equal(countHits("abc", "  "), 0);
});
test("export keeps the page references", () => {
  assert.equal(exportText([{ label: "Página 1", text: "uno" }, { label: "Página 2", text: "dos" }]), "--- Página 1 ---\nuno\n\n--- Página 2 ---\ndos");
});
