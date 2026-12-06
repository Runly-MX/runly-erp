import { test } from "node:test";
import assert from "node:assert/strict";

const data = new Map();
globalThis.sessionStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
const fresh = async () => import(`../universal/workSession.js?t=${Math.random()}`); // a new module = a reloaded tab

test("a reload keeps the same person's work session; logout and another person do not", async () => {
  let ws = await fresh();
  ws.bindWorkSession("user-a");
  const first = ws.workSessionId();
  assert.match(first, /^ws-[0-9a-f]{32}$/);

  ws = await fresh(); // reload
  ws.bindWorkSession("user-a");
  assert.equal(ws.workSessionId(), first);

  ws = await fresh(); // reload signed in as somebody else in the same tab
  ws.bindWorkSession("user-b");
  assert.notEqual(ws.workSessionId(), first);

  ws.resetWorkSession(); // logout
  assert.equal(data.size, 0);
  ws = await fresh();
  ws.bindWorkSession("user-b");
  assert.notEqual(ws.workSessionId(), first);
});

test("no identity means no stored session", async () => {
  const ws = await fresh();
  ws.bindWorkSession("user-c");
  ws.bindWorkSession(null);
  assert.equal(data.size, 0);
});
