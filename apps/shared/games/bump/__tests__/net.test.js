import { test } from "node:test";
import assert from "node:assert/strict";
import { createMatch, forfeit, hasForfeited, stepMatch } from "../modes/last-bump-standing.js";
import { createBotSquad } from "../bots/brain.js";
import { setInput, takeEvents } from "../sim.js";
import { snapshot } from "../snapshot.js";
import { createWireState, diff, toWire } from "../net/codec.js";
import { parseClientMessage, inputMessage, authMessage, MAX_MESSAGE_BYTES } from "../net/protocol.js";
import { createSync } from "../net/sync.js";

const people = (n) => Array.from({ length: n }, (_, i) => ({ characterId: "berry", name: `P${i + 1}` }));
const until = (st, pred, max = 100000) => { const ev = []; for (let i = 0; i < max && !pred(st); i++) { stepMatch(st); ev.push(...takeEvents(st)); } return ev; };

test("forfeit: eliminated now, out of later rounds, the others play on; no forfeit keeps the F03 state", () => {
  const plain = createMatch({ seed: 9, participants: people(3) });
  assert.equal("forfeit" in plain.mode, false);
  const st = createMatch({ seed: 9, participants: people(3) });
  until(st, (s) => s.mode.phase === "playing");
  assert.equal(forfeit(st, 1), true);
  assert.equal(forfeit(st, 1), false, "idempotent");
  assert.ok(hasForfeited(st, 1));
  const ev = takeEvents(st);
  assert.deepEqual(ev.filter((e) => e.type === "eliminated").map((e) => [e.slot, e.reason]), [[1, "forfeit"]]);
  assert.equal(st.players[1].state, "out");
  until(st, (s) => s.mode.round === 2 && s.mode.phase === "playing");
  assert.equal(st.players[1].state, "out", "stays out in the next round");
  assert.ok(st.mode.outAt[1] >= 0);
  assert.equal(st.mode.outAt[0], -1);
  const end = until(st, (s) => s.mode.phase === "matchEnd").find((e) => e.type === "matchEnd");
  assert.ok(end, "the match still ends");
  assert.notEqual(end.winner, 1);
});

test("forfeit leaving one participant gives them the rounds by last standing", () => {
  const st = createMatch({ seed: 4, participants: people(2), roundsToWin: 2 });
  forfeit(st, 0);
  const end = until(st, (s) => s.mode.phase === "matchEnd").find((e) => e.type === "matchEnd");
  assert.equal(end.winner, 1);
});

test("protocol: accepts well-formed messages and rejects hostile ones", () => {
  assert.deepEqual(parseClientMessage(inputMessage(10, [{ mx: 127, my: -3, buttons: 1 }, { mx: 0, my: 0, buttons: 7 }])).frames,
    [{ seq: 10, mx: 127, my: -3, buttons: 1 }, { seq: 11, mx: 0, my: 0, buttons: 3 }]);
  assert.equal(parseClientMessage(authMessage("x".repeat(40))).t, "auth");
  const bad = [
    "not json", "[]", "null", JSON.stringify({ t: "i", s: 1, f: [128, 0, 0] }), JSON.stringify({ t: "i", s: 1, f: [1.5, 0, 0] }),
    JSON.stringify({ t: "i", s: -1, f: [0, 0, 0] }), JSON.stringify({ t: "i", s: 1, f: [0, 0] }), JSON.stringify({ t: "i", s: 1, f: Array(15).fill(0) }),
    JSON.stringify({ t: "i", s: 1, f: ["1", 0, 0] }), JSON.stringify({ t: "pick", characterId: "__proto__" }), JSON.stringify({ t: "bots", count: 8, level: "normal", rounds: 2 }),
    JSON.stringify({ t: "bots", count: 2, level: "god", rounds: 2 }), JSON.stringify({ t: "auth", p: 2, ticket: "x".repeat(40) }), JSON.stringify({ t: "state", x: 1 }),
    JSON.stringify({ t: "ready", on: "yes" }), "x".repeat(MAX_MESSAGE_BYTES + 1), JSON.stringify({ t: "result", winner: 0 }),
  ];
  for (const m of bad) assert.equal(parseClientMessage(m), null, m.slice(0, 40));
});

test("codec: keyframe + deltas reproduce the wire state of a whole bot match exactly", () => {
  const st = createMatch({ seed: 21, participants: people(6), roundsToWin: 1 });
  const squad = createBotSquad(21, [0, 1, 2, 3, 4, 5].map((slot) => ({ slot, level: "hard" })));
  let prev = toWire(snapshot(st));
  const client = createWireState(JSON.parse(JSON.stringify(prev)));
  let bytes = 0, deltas = 0, replaced = 0;
  for (let t = 0; t < 40000 && st.mode.phase !== "matchEnd"; t++) {
    squad.drive(st, (slot, f) => setInput(st, slot, f));
    stepMatch(st); takeEvents(st);
    if (t % 3) continue;
    forfeitOnce(st, t);
    const next = toWire(snapshot(st));
    const d = diff(prev, next);
    if (d) { const text = JSON.stringify(d); bytes += text.length; deltas++; replaced += d.r.length; client.apply(JSON.parse(text)); }
    assert.deepEqual(client.state, next);
    prev = next;
  }
  assert.equal(st.mode.phase, "matchEnd");
  assert.ok(replaced > 0, "shape changes were exercised");
  assert.ok(bytes / deltas < 3000, `mean delta ${Math.round(bytes / deltas)} B`);
});
const forfeitOnce = (st, t) => { if (t === 900) forfeit(st, 5); };

test("sync: with no latency the prediction equals the server and nothing is corrected", () => {
  const server = createMatch({ seed: 8, participants: people(3), countdownTicks: 0 });
  const sync = createSync({ slot: 0 });
  const squad = createBotSquad(8, [{ slot: 1, level: "normal" }, { slot: 2, level: "normal" }]);
  sync.onServer(toWire(snapshot(server)), 0);
  let seq = 0;
  for (let t = 1; t <= 600; t++) {
    const frame = { seq: ++seq, mx: Math.round(Math.sin(t / 30) * 100), my: 60, buttons: t % 90 === 0 ? 1 : 0 };
    sync.localTick(frame);
    setInput(server, 0, frame);
    squad.drive(server, (slot, f) => setInput(server, slot, f));
    stepMatch(server); takeEvents(server);
    if (t % 3 === 0) {
      sync.onServer(toWire(snapshot(server)), t * 1000 / 60);
      assert.equal(sync.pending, 0);
      const a = sync.world.players[0], b = server.players[0];
      assert.ok(Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.y - b.y) < 1e-3);
    }
  }
  assert.ok(sync.stats.correctionMax < 0.01, `max correction ${sync.stats.correctionMax}`);
  const view = sync.compose(10000);
  assert.equal(view.players.length, 3);
});

test("sync: replays unacknowledged inputs so a delayed server state does not pull the player back", () => {
  const server = createMatch({ seed: 2, participants: people(2), countdownTicks: 0 });
  const sync = createSync({ slot: 0 });
  sync.onServer(toWire(snapshot(server)), 0);
  const delay = 9; // ticks of input in flight
  const frames = [];
  for (let t = 1; t <= 45; t++) {
    const f = { seq: t, mx: 127, my: 0, buttons: 0 };
    frames.push(f); sync.localTick(f);
    const arrived = frames[t - 1 - delay];
    if (arrived) { setInput(server, 0, arrived); stepMatch(server); takeEvents(server); }
    if (t % 3 === 0 && arrived) sync.onServer(toWire(snapshot(server)), t * 16.7);
  }
  assert.ok(sync.pending >= delay - 1 && sync.pending <= delay + 3, `pending ${sync.pending}`);
  assert.ok(sync.world.players[0].x > server.players[0].x + 0.3, "prediction stays ahead of the delayed server");
  assert.ok(sync.stats.correctionMax < 0.05, `max correction ${sync.stats.correctionMax}`);
});
