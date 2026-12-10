import { test } from "node:test";
import assert from "node:assert/strict";
import { createDiagnostics, labDiagnosticsOn } from "../diagnostics.js";

test("diagnostics stay off without the device lab's runtime config", () => {
  assert.equal(labDiagnosticsOn(), false);
});

test("the report keeps automatic values apart from the tester's notes and carries no ids", () => {
  let t = 0;
  const d = createDiagnostics({ now: () => t, clock: () => 1_700_000_000_000 });
  for (let i = 0; i < 100; i++) d.frame(i === 50 ? 80 : 16.7);
  d.sim(0.4, 3); d.render(5);
  const run = { online: true, id: "room-secret", conn: { status: "open", stats: { rtt: 42, reconnects: 1, connects: 2 } }, sync: { stats: { snapshots: 10, corrections: 2, correctionMax: 0.1, snaps: 0, acks: 4, ackMsSum: 200, ackMsMax: 80 } } };
  d.observeNet(run);
  t = 1000; run.sync.stats.snapshots = 30; d.observeNet(run);
  const r = d.report({ ctx: { run, graphics: { participants: 4 } }, human: { fluidity: "4" }, env: { sha: "abc", unavailable: ["temperatura"] } });
  assert.equal(r.format, "runly-bump-lab-session/1");
  assert.equal(r.automatic.graphics.longFrames, 1);
  assert.equal(r.automatic.graphics.participants, 4);
  assert.equal(r.automatic.graphics.p50, 16.7);
  assert.equal(r.automatic.simulation.steps, 3);
  assert.equal(r.automatic.network.rttMs, 42);
  assert.equal(r.automatic.network.snapshotsPerSecond, 20);
  assert.deepEqual(r.human, { fluidity: "4" });
  assert.equal(r.candidate.sha, "abc");
  assert.ok(!JSON.stringify(r).includes("room-secret"));
  d.dispose();
});
