import test from "node:test";
import assert from "node:assert/strict";
import { resolveMiraiCommands } from "../universal/miraiCommands.js";
import { sanitizeCostume } from "../miraiCostume.js";

test("commands answer in Spanish and English by prefix", () => {
  assert.equal(resolveMiraiCommands("hat")[0].costume.hat, "party");
  assert.equal(resolveMiraiCommands("christ")[0].costume.hat, "santa");
  assert.equal(resolveMiraiCommands("glass")[0].costume.glasses, "round");
  assert.equal(resolveMiraiCommands("juga")[0].play, true);
  assert.equal(resolveMiraiCommands("").length, 22)
  assert.equal(resolveMiraiCommands("cupi")[0].costume.extra, "wings");
  assert.equal(resolveMiraiCommands("vaq")[0].costume.hat, "cowboy");
  assert.equal(resolveMiraiCommands("colo")[0].color, true);;
  assert.equal(resolveMiraiCommands("zzz").length, 0);
});

test("a stored costume only keeps known pieces", () => {
  assert.deepEqual(sanitizeCostume({ hat: "crown", glasses: "laser" }), { hat: "crown", glasses: null, extra: null, color: null });
  assert.equal(sanitizeCostume({ extra: "wings" }).extra, "wings");
  assert.equal(sanitizeCostume({ extra: "x" }).extra, null);
  assert.equal(sanitizeCostume({ color: "#12abEF" }).color, "#12abEF");
  assert.equal(sanitizeCostume({ color: "red; x" }).color, null);
  assert.deepEqual(sanitizeCostume(null), { hat: null, glasses: null, extra: null, color: null });
});

test("the games command is offered without MirAI, the wardrobe is not", async () => {
  const { buildUniversal } = await import("../universal/universalItems.js");
  const keys = (text) => buildUniversal({ mode: "modules", text, miraiAvailable: false }).top.flatMap((g) => g.items).map((i) => i.key);
  assert.ok(keys("jugar").includes("mirai-command:play"));
  assert.ok(!keys("hat").some((k) => k.startsWith("mirai-command:")));
});
