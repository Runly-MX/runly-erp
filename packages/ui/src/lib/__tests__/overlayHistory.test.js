import { test } from "node:test";
import assert from "node:assert/strict";

// A browser-like history: pushState is immediate; back() lands later with a popstate, and (as Chromium does) its target
// is fixed when it is called, so an entry pushed meanwhile is skipped over.
const entries = [{ state: null }];
let index = 0;
const listeners = [];
const queue = [];
globalThis.window = {
  matchMedia: () => ({ matches: true }),
  addEventListener: (type, fn) => { if (type === "popstate") listeners.push(fn); },
  history: {
    get state() { return entries[index].state; },
    get length() { return entries.length; },
    pushState(state) { entries.splice(index + 1); entries.push({ state }); index += 1; },
    back() { const target = index - 1; queue.push(() => { if (target >= 0) { index = target; for (const fn of listeners) fn({ state: entries[index].state }); } }); },
  },
};
const flush = () => { while (queue.length) queue.shift()(); };
const userBack = () => { window.history.back(); flush(); };
const { registerOverlay } = await import("../overlayHistory.js");

test("an overlay opened while the previous one is closing keeps its own history entry", () => {
  const closed = [];
  const offCatalog = registerOverlay(() => closed.push("catalog"));
  // Same commit: the catalog closes (its back is still in flight) and the game opens.
  offCatalog();
  registerOverlay(() => closed.push("game"));
  flush();
  assert.equal(window.history.state?.runlyOverlay, true, "the game owns the current entry");
  userBack();
  assert.deepEqual(closed, ["game"], "Back closes the game, not the page");
  assert.equal(index, 0);
});

test("an overlay that closes before its delayed entry existed leaves history untouched", () => {
  const offA = registerOverlay(() => {});
  offA();
  const offB = registerOverlay(() => {});
  offB(); // closed in the same tick
  flush();
  assert.equal(index, 0);
  assert.notEqual(window.history.state?.runlyOverlay, true);
});
