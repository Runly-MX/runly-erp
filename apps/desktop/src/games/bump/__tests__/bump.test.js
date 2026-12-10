import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARENA_ART, CHARACTERS, EFFECT_ANCHORS, IDENTITY, QUALITIES, SUPPRESS_SEPARATE_EFFECT, characterAtlas, characterManifest, clipEffect, effectKind } from "../catalog.js";
import { DIRECTIONS, bodyRegion, clipFor, directionOf, keyframeAt } from "../render/animation.js";
import { createCamera } from "../render/projection.js";
import { SHAPES } from "../render/identity.js";
import { axesOf, createControls, frameOf, keyDown, keyUp, stickVector } from "../controls.js";
import { buildTiles } from "../../../../../shared/games/bump/arena.js";
import { INPUT } from "../../../../../shared/games/bump/constants.js";

const ASSETS = fileURLToPath(new URL("../../../assets/games/bump/", import.meta.url));
const json = (p) => JSON.parse(readFileSync(join(ASSETS, p), "utf8"));

test("imported assets are byte-identical to the pinned Founder E09 hashes, and nothing else is there", () => {
  const pinned = readFileSync(join(ASSETS, "SOURCE.sha256"), "utf8").trim().split(/\r?\n/).map((l) => l.split(/\s+\*?/));
  for (const [hash, path] of pinned) assert.equal(createHash("sha256").update(readFileSync(join(ASSETS, path.replace(/^\.\//, "")))).digest("hex"), hash, path);
  // brand/, fx/ and audio/ are the separately pinned brand pack and premium collections (test below); the rest is RC2.1.
  const walk = (d) => readdirSync(d).flatMap((f) => (["brand", "fx", "audio"].includes(f) && d === ASSETS ? [] : statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const files = walk(ASSETS).filter((f) => !f.endsWith("SOURCE.sha256"));
  assert.equal(files.length, pinned.length);
  assert.ok(files.every((f) => /\.(webp|json)$/.test(f)), "runtime files only");
});

test("brand, fx, audio and audio/sfx hold only pinned files, each with its source in PROVENANCE.json", () => {
  for (const sub of ["brand", "fx", "audio", "audio/sfx"]) {
    const dir = join(ASSETS, sub);
    const pinned = readFileSync(join(dir, "SOURCE.sha256"), "utf8").trim().split(/\r?\n/).map((l) => l.split(/\s+\*?/));
    const prov = json(`${sub}/PROVENANCE.json`);
    for (const [hash, path] of pinned) {
      const name = path.replace(/^\.\//, "");
      assert.equal(createHash("sha256").update(readFileSync(join(dir, name))).digest("hex"), hash, `${sub}/${name}`);
      assert.match(prov.files[name]?.sourceSha256 ?? "", /^[0-9a-f]{64}$/, `${sub}/${name} provenance`);
    }
    const files = readdirSync(dir).filter((f) => /\.(webp|svg|ogg|m4a)$/.test(f));
    assert.deepEqual(files.sort(), pinned.map(([, p]) => p.replace(/^\.\//, "")).sort(), `nothing unpinned in ${sub}/`);
  }
});

test("every catalog character has both qualities with all 8 directions, 14 clips and anchored effects", () => {
  for (const c of CHARACTERS) for (const q of Object.keys(QUALITIES)) {
    const m = json(characterManifest(c.id, q));
    assert.equal(m.quality, QUALITIES[q].size);
    statSync(join(ASSETS, characterAtlas(c.id, q)));
    for (const d of DIRECTIONS) assert.ok(m.regions[`${c.id}_direction_${d}`], `${c.id} ${d}`);
    assert.equal(Object.keys(m.clips).length, 14);
    for (const clip of Object.values(m.clips)) {
      assert.ok(clip.body === "directional" || m.regions[clip.body]);
      if (clip.effect) assert.ok(EFFECT_ANCHORS[effectKind(clip.effect)], `no anchor for ${clip.effect}`);
    }
  }
});

test("RC2 render policy (D6): Grape/Sunny victory skips the separate splash, the other three keep it", () => {
  const policy = json("art-render-policy.json");
  assert.deepEqual(SUPPRESS_SEPARATE_EFFECT, policy.suppressSeparateEffect);
  for (const c of CHARACTERS) for (const q of Object.keys(QUALITIES)) {
    const m = json(characterManifest(c.id, q));
    const suppressed = policy.suppressSeparateEffect[c.id]?.includes("victory");
    assert.equal(clipEffect(c.id, "victory", m.clips.victory), suppressed ? null : m.clips.victory.effect, `${c.id} ${q}`);
    assert.ok(suppressed || m.clips.victory.effect, `${c.id} keeps its victory effect`);
    assert.equal(clipEffect(c.id, "brace", m.clips.brace), m.clips.brace.effect, "other clips untouched");
  }
});

test("arena art: every frame the renderer uses exists; no square collapse frame is referenced", () => {
  const a = ARENA_ART["crystal-islands"];
  const used = [a.tile.inner, a.tile.outer, a.tile.warning, a.tile.crack, a.tile.shards, a.crystal.frame];
  for (const q of Object.keys(QUALITIES)) { const m = json(a.manifest(q)); for (const f of used) assert.ok(m.frames[f], f); }
  assert.ok(!used.some((f) => f.includes("square")));
  const contract = json("arenas/crystal-islands/arena-contract.json");
  assert.equal(contract.tileRender.widthWorld, a.tile.widthWorld);
  assert.equal(contract.geometry.projection.yCompression, a.projection.yCompression);
});

test("directions follow the contract sectors; clips derive from sim state", () => {
  assert.equal(directionOf(0, 1), "front"); assert.equal(directionOf(1, 0), "right"); assert.equal(directionOf(0, -1), "back");
  assert.equal(directionOf(-1, 0), "left"); assert.equal(directionOf(1, 1), "front_right"); assert.equal(directionOf(1, -1), "back_right");
  assert.equal(directionOf(-1, -1), "back_left"); assert.equal(directionOf(-1, 1), "front_left");
  const p = (state, vx = 0) => ({ state, vx, vy: 0, stateTicks: 0 });
  assert.equal(clipFor(p("idle")), "idle"); assert.equal(clipFor(p("move", 1)), "walk"); assert.equal(clipFor(p("move", 3)), "run");
  assert.equal(clipFor(p("dash")), "bump_dash"); assert.equal(clipFor(p("brace")), "brace"); assert.equal(clipFor(p("falling")), "falling");
  assert.equal(clipFor(p("stunned"), { kind: "hit", ageMs: 100 }), "heavy_hit"); assert.equal(clipFor(p("stunned"), { kind: "hit", ageMs: 400 }), "stunned");
  assert.equal(bodyRegion("mint", { body: "directional" }, "left"), "mint_direction_left");
  const clip = { durationMs: 300, loop: true, frames: [{ durationMs: 100, sx: 1 }, { durationMs: 200, sx: 2 }] };
  assert.equal(keyframeAt(clip, 50).sx, 1); assert.equal(keyframeAt(clip, 350).sx, 1); assert.equal(keyframeAt(clip, 250).sx, 2);
  assert.equal(keyframeAt({ ...clip, loop: false }, 9999).sx, 2);
});

test("camera frames the whole arena in portrait and landscape (L3)", () => {
  for (const [w, h] of [[390, 844], [844, 390], [1280, 800], [320, 480]]) {
    const cam = createCamera(w, h, 3);
    for (const t of buildTiles(3)) {
      const [sx, sy] = cam.toScreen(t.x, t.y);
      assert.ok(sx - cam.scale >= -1 && sx + cam.scale <= w + 1, `x ${w}x${h}`);
      assert.ok(sy - cam.scale * 0.6 >= -1 && sy + cam.scale * 0.9 <= h + 1, `y ${w}x${h}`);
    }
    const [x, y] = cam.toWorld(...cam.toScreen(1.5, -2));
    assert.ok(Math.abs(x - 1.5) < 1e-9 && Math.abs(y + 2) < 1e-9);
  }
});

test("identity: 8 distinct colours and shapes (L5)", () => {
  assert.equal(new Set(IDENTITY.map((i) => i.color)).size, 8);
  assert.equal(new Set(IDENTITY.map((i) => i.shape)).size, 8);
  assert.ok(IDENTITY.every((i) => SHAPES.includes(i.shape)));
});

test("controls: dead zone, diagonal keys normalized, one-frame pulse", () => {
  assert.deepEqual(stickVector(3, 0, 60), [0, 0]);
  const [x] = stickVector(120, 0, 60); assert.equal(x, 1);
  const c = createControls();
  c.keys.add("KeyD"); c.keys.add("KeyS");
  const [ax, ay] = axesOf(c); assert.ok(Math.abs(Math.hypot(ax, ay) - 1) < 1e-9);
  c.keys.clear(); c.pulse = INPUT.BUMP;
  assert.equal(frameOf(c).buttons, INPUT.BUMP);
  assert.equal(frameOf(c).buttons, 0);
  keyDown(c, "Space"); keyUp(c, "Space"); // released before the next tick
  assert.equal(frameOf(c).buttons, INPUT.BUMP);
});

test("the lab stays hidden from the catalog outside development unless the local flag is set", async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null };
  const { visibleGames } = await import("../../catalog.js").catch(() => ({}));
  if (!visibleGames) return; // catalog imports app modules unavailable under node; covered by the browser script
  assert.ok(!visibleGames().some((g) => g.id === "bump"));
  store.set("runly.games.labs", "1");
  assert.ok(visibleGames().some((g) => g.id === "bump"));
});
