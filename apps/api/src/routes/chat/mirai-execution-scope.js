// Shared execution scope for MirAI. The MCP intelligence store (selections, receipts) binds every row to an owner/company/grant
// triple. MirAI has no OAuth grant, so its triple is owner + company + conversation: grantId = "mirai:<conversationId>".
// Nothing is simulated: the store, the access fingerprint and the per-use revalidation are the existing ones, and a selection can
// only be read back by the same user, company and conversation (and only while its TTL lasts). Fails closed without a conversation.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function miraiBinding(ctx) {
  if (!ctx?.actorAuthUserId || !ctx.companyId || !UUID.test(String(ctx.conversationId ?? ""))) return null;
  return { ownerId: ctx.actorAuthUserId, grantId: `mirai:${ctx.conversationId}`, companyId: ctx.companyId };
}

// Reads that need that binding, per module. Document Intelligence operations (source, reconcile, result_*, content_*) stay out.
export const SELECTION_READS = Object.freeze({
  "runly.purchases": ["select", "selection_read", "selection_derive", "selection_renew", "selection_release", "schema", "history", "files"],
});
export const selectionBoundAllowed = (moduleKey, operation) => (SELECTION_READS[moduleKey] ?? []).some((op) => operation === `${moduleKey.slice(6)}_${op}`);
