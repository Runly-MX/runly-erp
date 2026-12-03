// "Detener" (Home 2.0 H4): cancelling a running MirAI turn aborts the provider
// request in flight, does not retry, and leaves a short note instead of an answer.
import test from "node:test";
import assert from "node:assert/strict";
import { createMiraiService } from "../mirai-service.js";

function service(fetchImpl) {
  const inserted = [];
  const runs = [];
  const prisma = {
    $queryRaw: async () => [],
    $executeRaw: async () => 0,
    chatMiraiRun: { create: async ({ data }) => { runs.push(data); return {}; } },
  };
  const svc = createMiraiService({
    prisma, env: { GROQ_API_KEY: "k" }, fetchImpl, visionService: {}, chatSearchService: {},
    listMessages: async () => ({ data: [] }),
    insertAssistantMessage: async ({ body }) => { inserted.push(body); return { id: "botmsg1" }; },
    broadcaster: { broadcastToChannel: async () => {} },
  });
  return { svc, inserted, runs };
}

test("cancelTurn aborts the provider call in flight, no retry, leaves a note", async () => {
  let calls = 0;
  // A provider that only answers when aborted (rejects like fetch does).
  const fetchImpl = (_url, { signal }) => {
    calls += 1;
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  };
  const { svc, inserted, runs } = service(fetchImpl);
  const turn = svc.handleUserMessage({ companyId: "co1", conversationId: "mconv1", actorProfileId: "p1", actorAuthUserId: "a1", triggerMessageId: null });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(svc.cancelTurn("mconv1"), { cancelled: true });
  await turn;
  assert.equal(calls, 1);
  assert.equal(inserted.length, 1);
  assert.match(inserted[0], /Detuviste la respuesta/);
  assert.equal(runs[0].error, "cancelled");
  assert.deepEqual(svc.cancelTurn("mconv1"), { cancelled: false });
});

test("cancelTurn on a conversation with no running turn does nothing", () => {
  const { svc } = service(async () => { throw new Error("no call expected"); });
  assert.deepEqual(svc.cancelTurn("other"), { cancelled: false });
});

test("a cancel sent from another company does not stop the turn; the original company can", async () => {
  const fetchImpl = (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  const { svc, inserted } = service(fetchImpl);
  const turn = svc.handleUserMessage({ companyId: "co1", conversationId: "mconv2", actorProfileId: "p1", actorAuthUserId: "a1", triggerMessageId: null });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(svc.cancelTurn("mconv2", "co2"), { cancelled: false });
  assert.equal(inserted.length, 0);
  assert.deepEqual(svc.cancelTurn("mconv2", "co1"), { cancelled: true });
  await turn;
  assert.match(inserted[0], /Detuviste la respuesta/);
});
