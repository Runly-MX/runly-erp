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

test("recording analysis: peaks, clipped samples and sounding segments", async () => {
  const { analysePcm, wavBytes } = await import("../pcmAnalysis.js");
  const sr = 48000, pcm = new Int16Array(sr * 2); // 1 s stereo: 100 ms tone, 400 ms quiet, 200 ms full-scale tone
  for (let n = 0; n < sr; n++) {
    const tone = n < 4800 ? 0.5 : n >= 24000 && n < 33600 ? 1 : 0;
    const v = Math.round(Math.sin((2 * Math.PI * 1000 * n) / sr) * tone * 32767);
    pcm[n * 2] = v; pcm[n * 2 + 1] = v;
  }
  const a = analysePcm(pcm, sr);
  assert.equal(a.peak, 1);
  assert.ok(a.clipped > 0);
  assert.ok(a.truePeakDbtp >= 0);
  assert.equal(a.segments.count, 2);
  assert.ok(Math.abs(a.segments.durationsMs[0] - 100) <= 2 && Math.abs(a.segments.durationsMs[1] - 200) <= 2, String(a.segments.durationsMs));
  const w = wavBytes(pcm, sr);
  assert.equal(w.length, 44 + pcm.byteLength);
  assert.equal(String.fromCharCode(...w.subarray(0, 4)), "RIFF");
});

test("nothing measured yet reads as empty, not as zero", () => {
  const d = createDiagnostics();
  const g = d.snapshot().graphics;
  assert.equal(g.fps, null); assert.equal(g.fpsAvg, null); assert.equal(g.p95, null); assert.equal(g.renderP95Ms, null);
  d.dispose();
});
