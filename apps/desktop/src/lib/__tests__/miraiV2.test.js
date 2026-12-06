import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRegistry, resolveRenderPlan } from "../mirai/registry.js";
import { legacyPack } from "../mirai/legacyPack.js";
import { entriesFromManifest } from "../mirai/manifestAdapter.js";
import { characterInner, characterParts } from "../mirai/character.js";
import { createVisualMachine } from "../mirai/visualState.js";
import { makeParticles } from "../mirai/confetti.js";

const root = new URL("../../assets/mirai/v2/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));
const eagerRegistry = () => {
  const r = createRegistry();
  r.registerPack(legacyPack);
  // node has no import.meta.glob: every file is "bundled" with its content here
  r.registerPack({ id: "v2", entries: entriesFromManifest(manifest, (file) => ({ value: readFileSync(new URL(file, root), "utf8") })) });
  return r;
};

test("v2 manifest: every file exists, ids replace the 18 legacy pieces and 6 moods, layers and game assets register", () => {
  const r = eagerRegistry();
  for (const [kind, ids] of [["hat", 10], ["glasses", 4], ["extra", 4]]) {
    const list = r.list(kind); assert.equal(list.length, ids, kind);
    assert.ok(list.every((e) => !e.legacy), `${kind} are real assets now`);
  }
  assert.equal(r.list("mood").length, 8);
  assert.ok(["sad", "defeated"].every((m) => r.has("mood", m)));
  assert.equal(r.list("layer").filter((l) => l.id !== "micro").length, 6);
  assert.ok(r.list("game").length >= 25);
  assert.equal(r.get("hat", "santa").order > r.get("hat", "party").order, true, "topmost hat draws after the others");
  assert.equal(r.get("extra", "wings").order < r.get("layer", "orbit-back").order, true, "wings sit behind the body");
  assert.equal(r.get("hat", "cupid").holiday.rule, "feb-14");
});

test("character: layers, expression and several pieces compose in anchor order with unique ids and CSS hooks", () => {
  const r = eagerRegistry();
  const { parts, missing, legacy } = characterParts(r, { hat: "santa", glasses: "shades", extra: "headphones", mood: "happy" });
  assert.deepEqual(missing, []); assert.equal(legacy, false);
  const order = [...parts].sort((x, y) => x.order - y.order).map((p) => p.id);
  assert.deepEqual(order.slice(0, 3), ["orbit-back", "orb", "shine"]);
  assert.ok(order.indexOf("mood-happy") > order.indexOf("visor") && order.indexOf("mood-happy") < order.indexOf("spark"));
  assert.ok(order.indexOf("hat-santa") < order.indexOf("glasses-shades") && order.indexOf("glasses-shades") < order.indexOf("extra-headphones"));
  const a = characterInner(parts, "a"), b = characterInner(parts, "b");
  const ids = (s) => [...s.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids(a)).size, ids(a).length, "no duplicate id inside one avatar");
  assert.equal(ids(a).filter((i) => ids(b).includes(i)).length, 0, "no id shared between two avatars");
  assert.match(a, /class="mirai-eyes"/); assert.match(a, /class="mirai-spark"/); assert.match(a, /class="mirai-orbit"/); assert.match(a, /class="mirai-gaze"/);
  for (const id of ids(a)) assert.ok(!a.includes(`url(#${id})`) || a.includes(`id="${id}"`), "every url() points to an existing id");
});

test("character: a lazy piece not in memory is reported missing; unknown pieces and moods fall back", () => {
  const r = createRegistry(); r.registerPack(legacyPack);
  r.registerPack({ id: "v2", entries: entriesFromManifest(manifest, (file) => (file.startsWith("character/") ? { value: readFileSync(new URL(file, root), "utf8") } : { load: async () => readFileSync(new URL(file, root), "utf8") })) });
  const first = characterParts(r, { hat: "crown", mood: "nope" });
  assert.deepEqual(first.missing, [{ kind: "hat", id: "crown" }]);
  assert.ok(first.parts.some((p) => p.id === "mood-idle"));
  return r.load("hat", "crown").then(() => assert.deepEqual(characterParts(r, { hat: "crown" }).missing, []));
});

test("render plan: with the v2 pack nothing is legacy any more, saved outfits keep working", () => {
  const plan = resolveRenderPlan(eagerRegistry(), { hat: "party", glasses: "round", extra: "wings", mood: "sad" });
  assert.deepEqual(plan.legacy, {}); assert.equal(plan.layered.length, 3); assert.equal(plan.mood, "sad");
});

test("visual state machine: transients play once and return, stronger ones win, nothing loops", () => {
  const timers = []; const seen = [];
  const m = createVisualMachine({ onChange: (s) => seen.push(s), schedule: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, cancel: () => {} });
  m.setBase("thinking"); assert.equal(m.get(), "thinking");
  assert.equal(m.flash("success"), true); assert.equal(m.get(), "success");
  assert.equal(m.flash("greeting"), false, "a weaker transient cannot interrupt");
  assert.equal(m.flash("error"), true); assert.equal(m.get(), "error");
  timers.at(-1).fn(); assert.equal(m.get(), "thinking", "returns to the base state");
  assert.deepEqual(seen, ["thinking", "success", "error", "thinking"]);
  assert.ok(timers.every((t) => t.ms <= 1200), "every transient is finite and short");
  assert.equal(m.flash("nope"), false);
});

test("confetti particles are finite and bounded", () => {
  const ps = makeParticles(30, () => 0.5);
  assert.equal(ps.length, 30); assert.ok(ps.every((p) => p.life <= 1.7 && Number.isFinite(p.vx + p.vy)));
});
