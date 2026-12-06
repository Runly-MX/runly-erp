import test from "node:test";
import assert from "node:assert/strict";
import { refreshAssistantRefs } from "../chat-assistant-refs.js";

const prisma = { $queryRaw: async () => [{ company_id: "c1" }] };

test("MirAI record cards are resolved with the reader's current permissions; lost ones disappear", async () => {
  let asked;
  const entityReferencesService = { resolveReferences: async ({ authUserId, companyId, refs }) => {
    asked = { authUserId, companyId, refs };
    return [{ entityType: "inventory_item", recordId: "r1", title: "Cámara hoy" }];
  } };
  const messages = [
    { id: "a", sender_type: "assistant", metadata: { entityRefs: [{ entityType: "inventory_item", recordId: "r1", title: "Nombre viejo" }, { entityType: "contact", recordId: "r2", title: "Ya no visible" }] } },
    { id: "u", sender_type: "user", metadata: { entityRefs: [{ entityType: "contact", recordId: "r2", title: "Compartido por una persona" }] } },
  ];
  const out = await refreshAssistantRefs({ prisma, entityReferencesService, authUserId: "auth-1", conversationId: "conv", messages });
  assert.deepEqual(asked, { authUserId: "auth-1", companyId: "c1", refs: [{ entityType: "inventory_item", recordId: "r1" }, { entityType: "contact", recordId: "r2" }] });
  assert.deepEqual(out[0].metadata.entityRefs, [{ entityType: "inventory_item", recordId: "r1", title: "Cámara hoy" }]);
  assert.equal(out[1], messages[1], "people's own references are untouched");
});

test("no assistant refs means no extra query", async () => {
  const msgs = [{ sender_type: "assistant", metadata: {} }];
  assert.equal(await refreshAssistantRefs({ prisma: { $queryRaw: () => { throw new Error("should not query"); } }, entityReferencesService: {}, authUserId: "x", conversationId: "c", messages: msgs }), msgs);
});
