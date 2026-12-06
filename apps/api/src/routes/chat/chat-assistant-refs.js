// MirAI's record cards (metadata.entityRefs on assistant messages) are resolved again every time messages are read,
// with the reader's current permissions: a record the reader can no longer see disappears from the card list instead
// of showing the name it had when MirAI answered. Stored refs keep only { entityType, recordId } (show_records and the
// 20270201120000 redaction); people's own references in Chat are a shared snapshot by design and are not touched.
const keyOf = (r) => `${r.entityType}:${r.recordId}`;

export async function refreshAssistantRefs({ prisma, entityReferencesService, authUserId, conversationId, messages }) {
  const targets = new Set(messages.filter((m) => m.sender_type === "assistant" && Array.isArray(m.metadata?.entityRefs) && m.metadata.entityRefs.length));
  if (!targets.size || !entityReferencesService?.resolveReferences) return messages;
  const [conv] = await prisma.$queryRaw`SELECT company_id FROM chat_conversations WHERE id = ${conversationId}::uuid`;
  const refs = [...new Map([...targets].flatMap((m) => m.metadata.entityRefs)
    .filter((r) => r?.entityType && r?.recordId)
    .map((r) => [keyOf(r), { entityType: r.entityType, recordId: r.recordId }])).values()];
  const resolved = conv?.company_id && refs.length
    ? await entityReferencesService.resolveReferences({ authUserId, companyId: conv.company_id, refs }).catch(() => [])
    : [];
  const live = new Map(resolved.map((r) => [keyOf(r), r]));
  return messages.map((m) => (targets.has(m)
    ? { ...m, metadata: { ...m.metadata, entityRefs: m.metadata.entityRefs.map((r) => live.get(keyOf(r))).filter(Boolean) } }
    : m));
}
