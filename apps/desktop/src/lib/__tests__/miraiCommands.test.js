import test from "node:test";
import assert from "node:assert/strict";
import { resolveMiraiCommands } from "../universal/miraiCommands.js";
import { sanitizeCostume } from "../miraiCostume.js";

test("commands answer in Spanish and English by prefix", () => {
  assert.equal(resolveMiraiCommands("hat")[0].costume.hat, "party");
  assert.equal(resolveMiraiCommands("christ")[0].costume.hat, "santa");
  assert.equal(resolveMiraiCommands("glass")[0].costume.glasses, "round");
  assert.equal(resolveMiraiCommands("juga")[0].play, true);
  assert.equal(resolveMiraiCommands("").length, 8);
  assert.equal(resolveMiraiCommands("zzz").length, 0);
});

test("a stored costume only keeps known pieces", () => {
  assert.deepEqual(sanitizeCostume({ hat: "crown", glasses: "laser" }), { hat: "crown", glasses: null });
  assert.deepEqual(sanitizeCostume(null), { hat: null, glasses: null });
});
