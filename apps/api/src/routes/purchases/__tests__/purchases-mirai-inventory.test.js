import test from "node:test";
import assert from "node:assert/strict";
import { createPurchasesInventoryMiraiActions } from "../mirai-inventory-actions.js";
import { searchTerms } from "../../../services/purchases-shared.js";

const actx = { companyId: "co1", actorProfileId: "p1", actorAuthUserId: "a1", isAdmin: false, permissionSet: new Set(["purchases.relation.manage", "inventory.item.create"]) };
const order = { id: "o1", number: "OC-0007", status: "ISSUED" };

function fakePrisma({ lines = [], used = [], items = [] } = {}) {
  return {
    purchaseOrder: { findFirst: async () => order },
    purchaseInvoice: { findFirst: async () => null },
    purchaseLine: { findMany: async () => lines },
    purchaseAllocation: { groupBy: async () => used },
    invItem: { findMany: async () => items },
  };
}

test("searchTerms splits commas, semicolons and newlines, dedupes", () => {
  assert.deepEqual(searchTerms(" SN1, SN2;SN3\nSN1 ,, "), ["SN1", "SN2", "SN3"]);
  assert.deepEqual(searchTerms(""), []);
});

test("create_from_document picks the only goods line with room and creates through the bridge", async () => {
  let call;
  const inventory = { createInventoryFromLine: async (...args) => { call = args; return [{ id: "i1" }, { id: "i2" }]; } };
  const prisma = fakePrisma({ lines: [{ id: "l1", description: "Laptop", quantity: 3 }, { id: "l2", description: "Mouse", quantity: 1 }], used: [{ purchaseLineId: "l1", _count: { _all: 1 } }] });
  const [create] = createPurchasesInventoryMiraiActions({ prisma, inventory, relations: {} });
  const prepared = await create.prepare({ documentNumber: "oc-0007", items: [{ serialNumber: "A1" }, { serialNumber: "A2" }] }, actx);
  assert.equal(prepared.input.lineId, "l1");
  const out = await create.execute(prepared.input, actx);
  assert.equal(call[2], "l1");
  assert.deepEqual(call[1], { profileId: "p1", authUserId: "a1" });
  assert.match(out.summary, /2 inventario/);
});

test("create_from_document refuses repeated serials, ambiguous lines and missing inventory permission", async () => {
  const lines = [{ id: "l1", description: "Laptop", quantity: 5 }, { id: "l2", description: "Monitor", quantity: 5 }];
  const [create] = createPurchasesInventoryMiraiActions({ prisma: fakePrisma({ lines }), inventory: {}, relations: {} });
  assert.match((await create.prepare({ documentId: "o1", items: [{ serialNumber: "a" }, { serialNumber: "A" }] }, actx)).error, /repetidas/);
  assert.match((await create.prepare({ documentId: "o1", items: [{ serialNumber: "x" }] }, actx)).error, /lineDescription/);
  assert.equal((await create.prepare({ documentId: "o1", lineDescription: "moni", items: [{ serialNumber: "x" }] }, actx)).input.lineId, "l2");
  const noPerm = { ...actx, permissionSet: new Set(["purchases.relation.manage"]) };
  assert.match((await create.prepare({ documentId: "o1", items: [{ serialNumber: "x" }] }, noPerm)).error, /permiso/);
});

test("link_existing resolves exact serials and reports the missing ones", async () => {
  let bulk;
  const relations = { bulkRelate: async (...args) => { bulk = args; return { created: 2, skipped: 0 }; } };
  const items = [{ id: "i1", serialNumber: "SN1" }, { id: "i2", assetTag: "AF-2" }];
  const [, link] = createPurchasesInventoryMiraiActions({ prisma: fakePrisma({ items }), inventory: {}, relations });
  assert.match((await link.prepare({ documentId: "o1", identifiers: ["SN1", "NOPE"] }, actx)).error, /NOPE/);
  const prepared = await link.prepare({ documentId: "o1", identifiers: ["sn1", "AF-2"] }, actx);
  await link.execute(prepared.input, actx);
  assert.deepEqual(bulk[2], { sourceType: "purchase_order", sourceId: "o1", targetType: "inventory_item", targetIds: ["i1", "i2"] });
});
