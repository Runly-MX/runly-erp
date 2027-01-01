import { test } from "node:test";
import assert from "node:assert/strict";
import { applyOrder, coverTexts, galleryDrop, moveItem, orderPhotos, reorderPayload } from "../attachment-order.js";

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

const photos = [{ id: "a", isCover: true }, { id: "b" }, { id: "c" }];
const idsOf = (list) => list.map((x) => x.id);

test("galleryDrop: dropping on or dragging from position 0 changes the cover", () => {
  const up = galleryDrop(photos, 2, 0, true);
  assert.deepEqual(idsOf(up.files), ["c", "a", "b"]);
  assert.equal(up.cover.id, "c");
  assert.deepEqual(up.files.map((x) => x.isCover), [true, false, false]);
  assert.equal(galleryDrop(photos, 0, 2, true).cover.id, "b");
});

test("galleryDrop: other moves, or no cover support, only save the order", () => {
  assert.equal(galleryDrop(photos, 2, 1, true).cover, null);
  const plain = galleryDrop(photos, 2, 0, false);
  assert.equal(plain.cover, null);
  assert.deepEqual(plain.order, [{ id: "c", sortOrder: 0 }, { id: "a", sortOrder: 1 }, { id: "b", sortOrder: 2 }]);
});

test("galleryDrop: an external image never moves and is replaced by a drop on it", () => {
  const list = [{ id: "x", external: true }, { id: "a" }, { id: "b" }];
  assert.equal(galleryDrop(list, 0, 1, true), null);
  assert.equal(galleryDrop(list, 1, 0, false), null);
  assert.deepEqual(idsOf(galleryDrop(list, 2, 0, true).files), ["b", "a"]);
  assert.deepEqual(idsOf(galleryDrop(list, 2, 1, true).order), ["b", "a"]);
});
