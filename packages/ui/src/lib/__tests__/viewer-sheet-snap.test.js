import { test } from "node:test";
import assert from "node:assert/strict";
import { pickSheetSnap } from "../viewer-sheet-snap.js";

test("slow release settles on the nearest position", () => {
  assert.equal(pickSheetSnap({ from: "mid", height: 90, parent: 800 }), "compact");
  assert.equal(pickSheetSnap({ from: "mid", height: 360, parent: 800 }), "mid");
  assert.equal(pickSheetSnap({ from: "mid", height: 650, parent: 800 }), "full");
});

test("a flick moves one position in its direction and stops at the ends", () => {
  assert.equal(pickSheetSnap({ from: "mid", height: 340, parent: 800, velocity: -1 }), "full");
  assert.equal(pickSheetSnap({ from: "mid", height: 340, parent: 800, velocity: 1 }), "compact");
  assert.equal(pickSheetSnap({ from: "full", height: 700, parent: 800, velocity: -2 }), "full");
  assert.equal(pickSheetSnap({ from: "compact", height: 72, parent: 800, velocity: 2 }), "compact");
});
