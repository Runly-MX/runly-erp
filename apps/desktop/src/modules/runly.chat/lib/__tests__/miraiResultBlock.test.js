import { test } from "node:test";
import assert from "node:assert/strict";
import { cardFrom, isLiveBlock } from "../miraiResultBlock.js";

const block = { v: 2, plan: { v: 1, module: "runly.inventory", entity: "item", op: "list" }, source: { columns: [{ key: "name" }, { key: "brand" }] } };

test("only v2 cards with a plan are drawn live; stored rows of old cards never count", () => {
  assert.equal(isLiveBlock(block), true);
  assert.equal(isLiveBlock({ v: 1, rows: [{ id: "x" }], source: {} }), false);
  assert.equal(isLiveBlock({ redacted: true, source: {} }), false);
});

test("a fresh run is cut like the stored card used to be", () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, name: `Cam ${i}`, brand: "Axis", secret: "no" }));
  const card = cardFrom(block, { status: "ok", result: { kind: "list", total: 12, more: true, rows } });
  assert.equal(card.rows.length, 8);
  assert.deepEqual(card.rows[0], { id: "r0", name: "Cam 0", brand: "Axis" });
  const groups = cardFrom(block, { status: "ok", result: { kind: "groups", total: 30, groups: Array.from({ length: 10 }, (_, i) => ({ label: `G${i}`, count: 3 })) } });
  assert.equal(groups.groups.length, 8);
  assert.equal(groups.more, true);
  assert.equal(cardFrom(block, { status: "needs_input" }).state, "changed");
});
