import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHomeShortcuts, getGreeting, isTypingTarget, resolveHomeView } from "../homeViews.js";

test("resolveHomeView: URL first, then the saved view, then inicio", () => {
  assert.equal(resolveHomeView("apps", "space"), "apps");
  assert.equal(resolveHomeView(null, "space"), "space");
  assert.equal(resolveHomeView("bogus", "nope"), "inicio");
});

test("getGreeting by hour", () => {
  assert.equal(getGreeting(8), "Buenos días");
  assert.equal(getGreeting(15), "Buenas tardes");
  assert.equal(getGreeting(22), "Buenas noches");
});

test("isTypingTarget covers inputs and contenteditable", () => {
  assert.equal(isTypingTarget({ tagName: "INPUT" }), true);
  assert.equal(isTypingTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: "BUTTON" }), false);
  assert.equal(isTypingTarget(null), false);
});

test("buildHomeShortcuts only offers modules the person has, using the real quick actions", () => {
  const run = () => {};
  const qas = [{ moduleKey: "runly.notes", id: "quick-note", icon: "NotebookPen", run }];
  assert.deepEqual(buildHomeShortcuts([], qas).map((s) => s.id), ["work"]);
  const withNotes = buildHomeShortcuts(["runly.notes"], qas);
  assert.deepEqual(withNotes.map((s) => s.id), ["quick-note", "work"]);
  assert.equal(withNotes[0].run, run);
  // Chat installed but its quick action not registered: the link stays, the action is skipped.
  assert.deepEqual(buildHomeShortcuts(["runly.chat"], []).map((s) => s.id), ["messages", "work"]);
});
