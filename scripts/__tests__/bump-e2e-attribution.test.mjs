import { test } from "node:test";
import assert from "node:assert/strict";
import { attributable } from "../lib/bump-e2e-attribution.mjs";

test("cleanup only takes records whose every person is a test user", () => {
  const T = new Set(["t1", "t2"]), N = new Set(["Prueba Uno", "Prueba Dos"]);
  const hit = attributable({
    results: [
      { id: "r1", participants: [{ userId: "t1", bot: null }, { userId: null, bot: "normal" }] },
      { id: "r2", participants: [{ userId: "t1", bot: null }, { userId: "real", bot: null }] },
      { id: "r3", participants: [{ userId: null, bot: "easy" }] },
      { id: "r4", participants: null },
    ],
    notifications: [
      { id: "n1", userId: "t2", eventType: "games.bump.invite", title: "Prueba Uno te invita a Runly Bump" },
      { id: "n2", userId: "t2", eventType: "games.bump.invite", title: "Alguien Real te invita a Runly Bump" },
      { id: "n3", userId: "real", eventType: "games.bump.invite", title: "Prueba Uno te invita a Runly Bump" },
      { id: "n4", userId: "t2", eventType: "system.general", title: "Prueba Uno te invita a Runly Bump" },
    ],
    prefs: [{ id: "p1", userId: "t1" }, { id: "p2", userId: "real" }],
  }, T, N);
  assert.deepEqual(hit.results.map((r) => r.id), ["r1"]);
  assert.deepEqual(hit.notifications.map((r) => r.id), ["n1"]);
  assert.deepEqual(hit.prefs.map((r) => r.id), ["p1"]);
});
