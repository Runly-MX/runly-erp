import { test } from "node:test";
import assert from "node:assert/strict";
import { identifierMatch, parseIdentifierQuery } from "../identifier-query.js";

test("informal identifier searches are read without a model", () => {
  assert.deepEqual(parseIdentifierQuery("Hay una laptop que termina en 52NT al final"), { q: "52NT", match: "suffix", entity: "laptop" });
  assert.deepEqual(parseIdentifierQuery("Busca una computadora que tiene 52NT al final"), { q: "52NT", match: "suffix", entity: "computadora" });
  assert.deepEqual(parseIdentifierQuery("¿Tenemos algún equipo que empiece por ABC?"), { q: "ABC", match: "prefix", entity: "equipo" });
  assert.deepEqual(parseIdentifierQuery("No recuerdo la serie completa, pero contiene 1234"), { q: "1234", match: "contains", entity: null });
  assert.deepEqual(parseIdentifierQuery("@mirai ¿tenemos el equipo 5CD1234XYZ?"), { q: "5CD1234XYZ", match: "contains", entity: "equipo" });
  assert.deepEqual(parseIdentifierQuery("número de serie «PF-3K52NT»"), { q: "PF-3K52NT", match: "contains", entity: null });
});

test("ordinary questions are not identifier searches", () => {
  for (const t of ["¿Dónde está?", "Busca un switch Cisco que compramos hace poco", "cuantos equipos hay en 2025", "la impresora tiene una falla", "Hola", "Encuentra las fotos del equipo"]) {
    assert.equal(parseIdentifierQuery(t), null, t);
  }
});

test("identifierMatch places the identifier without rewriting the value", () => {
  assert.equal(identifierMatch("PF3K52NT", "52nt"), "suffix");
  assert.equal(identifierMatch("ABC-123", "abc"), "prefix");
  assert.equal(identifierMatch("X52NTY", "52NT"), "contains");
  assert.equal(identifierMatch("52 NT", "52NT"), "exact");
  assert.equal(identifierMatch("ZZZ", "52NT"), null);
});

test("a long statement that mentions equipment and a code is not a lookup", () => {
  assert.equal(parseIdentifierQuery("Mi equipo xmals19212 está ahora en el área T7 del almacén"), null);
  assert.deepEqual(parseIdentifierQuery("¿tenemos el equipo 5CD1234XYZ?")?.q, "5CD1234XYZ");
});
