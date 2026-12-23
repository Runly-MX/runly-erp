import test from "node:test";
import assert from "node:assert/strict";
import { extractIdentifiers, createRecordLinks } from "./record-links.js";

test("filesFor lists a record's linked files, dropping links the reader lacks permission for", async () => {
  const a = "11111111-1111-1111-1111-111111111111", b = "22222222-2222-2222-2222-222222222222";
  let where;
  const prisma = {
    $queryRaw: async () => [{ id: a, permission: null }, { id: b, permission: "fleet.vehicles.read" }],
    fileAsset: { findMany: async (q) => { where = q.where; return [{ id: a, originalName: "foto.jpg" }]; } },
  };
  const links = createRecordLinks({ prisma, customProviders: async () => [], visibility: { listWhere: async () => ({ visible: true }) } });
  const rows = await links.filesFor({ companyId: "c", profileId: "p", isAdmin: false, permissionSet: new Set() }, "rec-1");
  assert.deepEqual(where.id.in, [a]);
  assert.deepEqual(where.AND, [{ visible: true }]);
  assert.equal(rows[0].originalName, "foto.jpg");
});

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
