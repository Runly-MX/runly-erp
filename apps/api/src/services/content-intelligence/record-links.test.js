import test from "node:test";
import assert from "node:assert/strict";
import { extractIdentifiers } from "./record-links.js";

test("extractIdentifiers keeps serials, codes and long numbers; drops dates, years and words", () => {
  const ids = extractIdentifiers([
    { text: "Laptop HP S/N: 5CD1234XYZ fecha 12/05/2026 año 2024 modelo EliteBook folio 00123456 lote A1", codes: [{ format: "QR", value: "INV-000042" }] },
  ]);
  assert.equal(ids[0], "INV-000042");
  assert.ok(ids.includes("5CD1234XYZ"));
  assert.ok(ids.includes("00123456"));
  assert.ok(!ids.includes("12/05/2026"));
  assert.ok(!ids.includes("2024"));
  assert.ok(!ids.includes("A1"));
  assert.ok(!ids.some((t) => /EliteBook|Laptop/.test(t)));
});

test("extractIdentifiers dedupes case-insensitively and caps the list", () => {
  const text = Array.from({ length: 10 }, (_, i) => `ABC${1000 + i}`).join(" ") + " abc1000";
  const ids = extractIdentifiers([{ text }]);
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids.map((t) => t.toLowerCase())).size, 6);
});
