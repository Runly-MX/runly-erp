import test from "node:test";
import assert from "node:assert/strict";
import { attachedFileOf, continuationChoices, createGate, groupByDate, mergeMessages, newClientKey, optimisticUser } from "../turns.js";

test("client keys fit the server contract and differ", () => {
  const a = newClientKey();
  assert.match(a, /^[A-Za-z0-9_:-]{8,80}$/);
  assert.notEqual(a, newClientKey());
});

test("optimistic message mirrors what the server stores", () => {
  const plan = { v: 1, module: "runly.inventory", entity: "item", op: "count", filters: {} };
  const m = optimisticUser({ clientKey: "k-12345678", text: " exporta ", user: { kind: "query", plan, continuation: true, action: "export", format: "xlsx" } });
  assert.equal(m.body, "exporta");
  assert.deepEqual([m.home.kind, m.home.action, m.home.format, m.pending], ["query", "export", "xlsx", true]);
  const files = [{ refId: "f-12345678", name: "a.csv", fileKind: "csv", bytes: 3 }];
  assert.equal(optimisticUser({ clientKey: "k-12345679", text: "", user: { kind: "attachments", files } }).body, "Adjunto: a.csv");
});

test("attachment references carry no content and map file kinds", () => {
  const ref = (name, type) => attachedFileOf({ id: "f-12345678", file: { name, type, size: 10 } });
  assert.deepEqual(ref("x.csv", ""), { refId: "f-12345678", name: "x.csv", fileKind: "csv", bytes: 10 });
  assert.equal(ref("x.xlsx", "").fileKind, "sheet");
  assert.equal(ref("x.docx", "").fileKind, "word");
  assert.equal(ref("Captura 10.00.00.png", "image/png").fileKind, "image");
});

test("history groups by local day", () => {
  const now = new Date(2026, 11, 6, 12);
  const at = (d) => new Date(2026, 11, d, 9).toISOString();
  const out = groupByDate([{ id: 1, lastActivityAt: at(6) }, { id: 2, lastActivityAt: at(5) }, { id: 3, lastActivityAt: at(2) }, { id: 4, lastActivityAt: at(1) }, { id: 5, lastActivityAt: new Date(2026, 9, 1).toISOString() }], now);
  assert.deepEqual(out.map((g) => [g.label, g.items.map((i) => i.id)]), [["Hoy", [1]], ["Ayer", [2]], ["Últimos 7 días", [3, 4]], ["Anteriores", [5]]]);
});

test("merged messages: pages in order, no duplicates, confirmed turns replace their optimistic copy", () => {
  const pages = [{ items: [{ id: "c", clientKey: "k1" }, { id: "d", clientKey: "k1:r" }] }, { items: [{ id: "a" }, { id: "b" }] }];
  const pending = [{ clientKey: "k1", message: { id: "pending:k1" } }, { clientKey: "k2", message: { id: "pending:k2" } }];
  assert.deepEqual(mergeMessages(pages, pending).map((m) => m.id), ["a", "b", "c", "d", "pending:k2"]);
});

test("the gate runs at most N at once and drops aborted waiters", async () => {
  const gate = createGate(2);
  let live = 0;
  let peak = 0;
  const job = () => gate(async () => { live += 1; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); live -= 1; return 1; });
  const ctrl = new AbortController();
  const runs = [job(), job(), job()];
  const aborted = gate(async () => 2, ctrl.signal);
  ctrl.abort();
  await assert.rejects(aborted);
  assert.deepEqual(await Promise.all(runs), [1, 1, 1]);
  assert.equal(peak, 2);
});

test("ambiguous continuation: asks only when the latest reply is not the active result and sources differ", () => {
  const p = (entity) => ({ v: 1, module: "runly.inventory", entity, op: "count" });
  const memory = { active: { id: "r1", plan: p("item"), sourceKey: "runly.inventory/item" }, contexts: [{ id: "r0", plan: p("loan"), sourceKey: "runly.inventory/loan" }] };
  const apply = (plan) => ({ ...plan, op: "list" });
  assert.equal(continuationChoices(memory, [{ id: "r1", role: "assistant" }], apply), null, "latest reply is the active result");
  const opts = continuationChoices(memory, [{ id: "r1", role: "assistant" }, { id: "a2", role: "assistant" }], apply);
  assert.deepEqual(opts.map((o) => o.id), ["r1", "r0"]);
  assert.equal(continuationChoices({ ...memory, contexts: [] }, [{ id: "a2", role: "assistant" }], apply), null, "one context: no question");
});
