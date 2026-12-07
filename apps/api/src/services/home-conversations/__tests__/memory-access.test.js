import test from "node:test";
import assert from "node:assert/strict";
import { applyTurn, contextOf, digestOf, memoryLine, readMemory, revalidateMemory, selectFragments, MAX_CONTEXTS } from "../memory.js";
import { accessView } from "../access.js";
import { modelTextOf } from "../service.js";

const plan = (entity = "item", extra = {}) => ({ v: 1, module: "runly.inventory", entity, op: "count", ...extra });
const ctxOf = (id, p = plan(), origin = "runly") => contextOf({ messageId: id, plan: p, sourceKey: `${p.module}/${p.entity}`, origin, at: "2026-12-06T10:00:00.000Z" });

test("v1 state reads as v2; a new result becomes active and the previous one an earlier context", () => {
  const v1 = { v: 1, active: { plan: plan(), sourceKey: "runly.inventory/item" } };
  assert.equal(readMemory(v1).active.sourceKey, "runly.inventory/item");
  const next = applyTurn(v1, { contexts: [ctxOf("m2", plan("item", { op: "group", groupBy: "brand" }))] });
  assert.equal(next.v, 2);
  assert.equal(next.active.id, "m2");
  assert.equal(next.contexts.length, 1);
  assert.equal(next.contexts[0].plan.op, "count");
});

test("a stale turn (older baseVersion) never replaces the newer active context", () => {
  const state = applyTurn({}, { contexts: [ctxOf("new")] });
  const after = applyTurn(state, { contexts: [ctxOf("late")], stale: true });
  assert.equal(after.active.id, "new");
  assert.equal(after.contexts[0].id, "late");
});

test("contexts are capped and de-duplicated; documents replace by refId", () => {
  let s = {};
  for (let i = 0; i < MAX_CONTEXTS + 5; i += 1) s = applyTurn(s, { contexts: [ctxOf(`m${i}`)] });
  assert.equal(s.contexts.length, MAX_CONTEXTS);
  s = applyTurn(s, { documents: [{ refId: "ref-aaaaaaaa", name: "a.pdf", jobId: "j1" }] });
  s = applyTurn(s, { documents: [{ refId: "ref-aaaaaaaa", name: "a.pdf", jobId: "j2" }] });
  assert.equal(s.documents.length, 1);
  assert.equal(s.documents[0].jobId, "j2");
});

test("revalidation drops plans of sources the reader lost and marks expired documents", () => {
  const s = applyTurn({}, { contexts: [ctxOf("m1"), ctxOf("m2", plan("order", { module: "runly.purchases" }))], documents: [{ refId: "ref-bbbbbbbb", name: "b", jobId: "j", expiresAt: "2020-01-01T00:00:00.000Z" }] });
  const view = revalidateMemory(s, { sourceAvailable: (k) => k.startsWith("runly.inventory") });
  assert.equal(view.active.unavailable, true);
  assert.equal(view.active.plan, undefined);
  assert.ok(view.contexts[0].plan);
  assert.equal(view.documents[0].expired, true);
  assert.equal(memoryLine(view).includes("refId"), false, "an expired document is not offered to the model");
});

test("digest is counts only, never text", () => {
  const d = digestOf([{ kind: "query", n: 5 }, { kind: "result", source_key: "runly.inventory/item", n: 4 }, { kind: "answer", n: 2 }]);
  assert.match(d, /5 preguntas/);
  assert.match(d, /4 resultados/);
  assert.match(d, /2 respuestas de MirAI/);
});

test("document fragments: relevant paragraphs, no markup", () => {
  const pages = [{ unit: 1, text: "Encabezado\n\nTotal a pagar: 1,200 MXN\n\n<script>x</script>Notas" }, { unit: 2, text: "Otra cosa" }];
  const out = selectFragments(pages, "cuanto es el total a pagar", 500);
  assert.match(out, /Total a pagar/);
  assert.doesNotMatch(out, /<script>/);
  assert.doesNotMatch(out, /Otra cosa/);
});

const access = ({ isAdmin = false, keys = {}, available = () => true } = {}) => ({ isAdmin, key: async (m) => keys[m] ?? null, sourceAvailable: available });
const result = (receiptAccess) => ({ id: "r", role: "assistant", body: "Inventario: 12 equipos", home: { v: 1, origin: "runly", kind: "result", plan: plan(), sourceKey: "runly.inventory/item", receipt: { kind: "number", total: 12, at: "2026-12-06T10:00:00.000Z", ...(receiptAccess ? { access: receiptAccess } : {}) } } });

test("historical counts: same access key shows them; changed or unknown key hides them; admin always sees", async () => {
  const [same] = await accessView([result("aaaaaaaaaaaaaaaa")], access({ keys: { "runly.inventory": "aaaaaaaaaaaaaaaa" } }));
  assert.equal(same.home.receipt.total, 12);
  const [changed] = await accessView([result("aaaaaaaaaaaaaaaa")], access({ keys: { "runly.inventory": "bbbbbbbbbbbbbbbb" } }));
  assert.equal(changed.home.restricted, "access-changed");
  assert.equal(changed.home.receipt.total, undefined);
  assert.doesNotMatch(changed.body, /12/);
  const [legacy] = await accessView([result(null)], access({ keys: { "runly.inventory": "aaaaaaaaaaaaaaaa" } }));
  assert.equal(legacy.home.restricted, "access-changed", "a receipt without key cannot be verified");
  const [admin] = await accessView([result(null)], access({ isAdmin: true }));
  assert.equal(admin.home.receipt.total, 12);
  const [gone] = await accessView([result("aaaaaaaaaaaaaaaa")], access({ available: () => false }));
  assert.equal(gone.home.restricted, "unavailable");
  assert.deepEqual(Object.keys(gone.home.plan).sort(), ["entity", "module", "op", "v"]);
  assert.equal(modelTextOf(gone), null, "restricted answers never reach the model");
});

test("a MirAI answer that read a module whose access changed loses its text and cards", async () => {
  const answer = { id: "a", role: "assistant", body: "Tienes 12 camaras Cisco.", home: { v: 1, origin: "mirai", kind: "answer", results: [{ plan: plan(), sourceKey: "runly.inventory/item", title: "Inventario" }], records: [], uses: [{ module: "runly.inventory", key: "aaaaaaaaaaaaaaaa" }] } };
  const [kept] = await accessView([answer], access({ keys: { "runly.inventory": "aaaaaaaaaaaaaaaa" } }));
  assert.equal(kept.body, answer.body);
  const [lost] = await accessView([answer], access({ keys: { "runly.inventory": "cccccccccccccccc" } }));
  assert.doesNotMatch(lost.body, /12/);
  assert.equal(lost.home.results.length, 0);
});
