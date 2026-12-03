import test from "node:test";
import assert from "node:assert/strict";
import { createMiraiTurns } from "../miraiTurnsCore.js";

function setup(cancelImpl) {
  let company = "co1";
  const calls = [];
  const turns = createMiraiTurns({ getCompany: () => company, cancel: async (id, token, opts) => { calls.push({ id, token, ...opts }); return cancelImpl(id); } });
  return { turns, calls, switchTo: (c) => { company = c; } };
}

test("a switch cancels each turn in the company it started in, not the new one", async () => {
  const { turns, calls, switchTo } = setup(() => ({ data: { cancelled: true } }));
  turns.track("c1", "tok");
  switchTo("co2");
  turns.track("c2", "tok");
  const res = await turns.cancelAll();
  assert.deepEqual(calls.map((c) => [c.id, c.companyId]), [["c1", "co1"], ["c2", "co2"]]);
  assert.ok(res.every((r) => r.cancelled));
  assert.equal(turns.size(), 0);
});

test("an answered turn is not cancelled; a turn the server already finished is reported as not cancelled", async () => {
  const { turns, calls } = setup(() => ({ data: { cancelled: false } }));
  turns.track("done", "tok");
  turns.untrack("done");
  turns.track("late", "tok");
  const res = await turns.cancelAll();
  assert.deepEqual(calls.map((c) => c.id), ["late"]);
  assert.equal(res[0].cancelled, false);
});

test("failures and slow servers never block the switch or the logout; stale entries are ignored", async () => {
  const { turns } = setup(() => new Promise(() => {}));
  turns.track("slow", "tok");
  const res = await turns.cancelAll({ waitMs: 20 });
  assert.equal(res[0].pending, true);
  const failing = setup(() => { throw new Error("offline"); });
  failing.turns.track("x", "tok");
  assert.equal((await failing.turns.cancelAll())[0].error, true);
  const old = setup(() => ({ data: { cancelled: true } }));
  old.turns.track("old", "tok", 0);
  assert.deepEqual(await old.turns.cancelAll({ now: 10 * 60_000 }), []);
});
