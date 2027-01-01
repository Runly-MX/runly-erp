import { test } from "node:test";
import assert from "node:assert/strict";
import { applyOrder, coverTexts, moveItem, orderPhotos, reorderPayload } from "../attachment-order.js";

const items = [{ associationId: "a" }, { associationId: "doc" }, { associationId: "b" }, { associationId: "c" }];

test("moveItem moves and ignores out of range", () => {
  assert.deepEqual(moveItem([1, 2, 3], 2, 0), [3, 1, 2]);
  assert.deepEqual(moveItem([1, 2, 3], 0, 3), [1, 2, 3]);
});

test("reorderPayload and applyOrder keep unlisted items in place", () => {
  const payload = reorderPayload(moveItem([items[0], items[2], items[3]], 2, 0));
  assert.deepEqual(payload, [{ id: "c", sortOrder: 0 }, { id: "a", sortOrder: 1 }, { id: "b", sortOrder: 2 }]);
  assert.deepEqual(applyOrder(items, payload).map((i) => i.associationId), ["c", "doc", "a", "b"]);
});

test("orderPhotos: marked cover, then declared image, unless an order was saved", () => {
  const f = (id, extra) => ({ fileAssetId: id, ...extra });
  const ids = (list) => list.map((x) => x.fileAssetId);
  assert.deepEqual(ids(orderPhotos([f("1"), f("2", { isCover: true })], "1")), ["2", "1"]);
  assert.deepEqual(ids(orderPhotos([f("1"), f("2")], "2")), ["2", "1"]);
  assert.deepEqual(ids(orderPhotos([f("1", { sortOrder: 0 }), f("2", { sortOrder: 1 })], "2")), ["1", "2"]);
  assert.deepEqual(ids(orderPhotos([f("1")], "9")), ["9", "1"]);
});

test("coverTexts", () => {
  assert.deepEqual(coverTexts(), { action: "Usar como portada", pill: "Portada" });
  assert.deepEqual(coverTexts("Foto de perfil"), { action: "Usar como foto de perfil", pill: "Perfil" });
});
