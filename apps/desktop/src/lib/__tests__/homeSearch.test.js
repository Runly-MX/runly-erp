import test from "node:test";
import assert from "node:assert/strict";
import { highlightParts, parseSearch, parseSearchRefinement, refineSearch } from "../universal/query/search.js";

test("highlightParts: accent- and case-insensitive, positions kept", () => {
  assert.deepEqual(highlightParts("La Garantía vence", ["garantia"]), [
    { text: "La ", hit: false }, { text: "Garantía", hit: true }, { text: " vence", hit: false },
  ]);
  assert.deepEqual(highlightParts("abc", []), [{ text: "abc", hit: false }]);
});

test("parseSearch: explicit phrasings only", () => {
  assert.deepEqual(parseSearch("busca factura 123"), { q: "factura 123", scope: "all", fileKind: null });
  assert.deepEqual(parseSearch("documentos que mencionen garantía"), { q: "garantía", scope: "content", fileKind: null });
  assert.deepEqual(parseSearch("PDFs que digan «orden de compra»"), { q: "orden de compra", scope: "content", fileKind: "pdf" });
  assert.deepEqual(parseSearch("fotografías donde aparezca el número de serie"), { q: "el número de serie", scope: "content", fileKind: "image" });
  assert.deepEqual(parseSearch("busca Cisco en inventario"), { q: "Cisco", scope: "inventory", fileKind: null });
  assert.deepEqual(parseSearch("contrato en el contenido de los archivos"), { q: "contrato", scope: "content", fileKind: null });
  assert.equal(parseSearch("ventas por mes"), null);
  assert.equal(parseSearch("busca "), null);
});

test("refinement: only the change, file kinds move record scopes to files", () => {
  assert.deepEqual(parseSearchRefinement("solo las imágenes"), { fileKind: "image" });
  assert.deepEqual(parseSearchRefinement("solo en inventario"), { scope: "inventory", fileKind: null });
  assert.equal(parseSearchRefinement("solo Cisco"), null);
  assert.deepEqual(refineSearch({ q: "x", scope: "modules", fileKind: null }, { fileKind: "pdf" }), { q: "x", scope: "files", fileKind: "pdf" });
});

test("an informal identifier sentence searches the identifier alone", () => {
  assert.deepEqual(parseSearch("Hay una laptop que termina en 52NT al final"), { q: "52NT", scope: "all", fileKind: null, match: "suffix" });
  assert.deepEqual(parseSearch("busca una laptop que termina en 52NT"), { q: "52NT", scope: "all", fileKind: null, match: "suffix" });
});
