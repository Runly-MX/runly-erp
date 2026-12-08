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

test("nested overlays: each Back closes only the topmost one", () => {
  const closed = [];
  const offA = registerOverlay(() => closed.push("A"));
  const offB = registerOverlay(() => closed.push("B"));
  userBack();
  assert.deepEqual(closed, ["B"]);
  offB(); // the owner's cleanup after the back gesture is a no-op
  userBack();
  assert.deepEqual(closed, ["B", "A"]);
  offA();
  flush();
  assert.equal(index, 0, "no entry left behind and nothing popped beyond the page");
});

test("closing the inner overlay by Escape drops its entry; Back then closes the outer one", () => {
  const closed = [];
  const offA = registerOverlay(() => closed.push("A"));
  const offB = registerOverlay(() => closed.push("B"));
  offB(); // Escape or a close button: unregister, which removes B's entry
  flush();
  assert.equal(index, 1, "only A's entry remains");
  assert.deepEqual(closed, [], "removing B's entry does not close A");
  userBack();
  assert.deepEqual(closed, ["A"]);
  offA();
  flush();
  assert.equal(index, 0);
});

test("re-registering after a handled Back (rearm) keeps catching the next Back", () => {
  let backs = 0;
  let off = registerOverlay(() => { backs += 1; });
  userBack(); // the owner pauses instead of closing, then claims a new entry
  off();
  off = registerOverlay(() => { backs += 1; });
  assert.equal(index, 1);
  userBack();
  assert.equal(backs, 2, "the second Back is caught, not a page exit");
  off();
  flush();
  assert.equal(index, 0);
});

test("an overlay closed after the app navigated on top of it does not pop that navigation", () => {
  const off = registerOverlay(() => {});
  window.history.pushState({ route: "/elsewhere" }, "");
  off();
  flush();
  assert.equal(index, 2, "the route entry is kept");
  entries.splice(1); index = 0; // reset the shared fake history
});
