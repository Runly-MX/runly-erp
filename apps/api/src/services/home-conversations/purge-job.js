// Retention of deleted Home conversations (Home 3 Block C): a conversation deleted more than RETENTION_DAYS ago is
// removed for good, with its messages, members and memory (FK cascade), its pending proposals, and any temporary
// recognition it still referenced. Run by the worker (apps/worker), in batches.
import { RETENTION_DAYS } from './service.js';
import { createResultSetStore } from '../result-sets/store.js';

export async function purgeDeletedHomeConversations(prisma, { days = RETENTION_DAYS, limit = 200 } = {}) {
  if(prisma.mcpState)await createResultSetStore(prisma).cleanup();
  const rows = await prisma.$queryRaw`
    SELECT id FROM chat_conversations
    WHERE surface = 'home' AND deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => ${days}::int)
    ORDER BY deleted_at LIMIT ${limit}`;
  if (!rows.length) return { purged: 0 };
  const ids = rows.map((r) => r.id);
  await prisma.$transaction([
    prisma.$executeRaw`
      UPDATE runly_content.temp_job SET expires_at = now()
      WHERE expires_at > now() AND id IN (SELECT (m.metadata->'home'->>'jobId')::uuid FROM chat_messages m
        WHERE m.conversation_id = ANY(${ids}::uuid[]) AND m.metadata->'home'->>'kind' = 'document' AND m.metadata->'home'->>'jobId' IS NOT NULL)`,
    prisma.$executeRaw`DELETE FROM mirai_action_proposals WHERE conversation_id = ANY(${ids}::uuid[])`,
    prisma.$executeRaw`DELETE FROM chat_conversations WHERE id = ANY(${ids}::uuid[]) AND surface = 'home' AND deleted_at IS NOT NULL`,
  ]);
  return { purged: ids.length };
}
