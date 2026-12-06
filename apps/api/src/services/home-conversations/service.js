// Home 3 C1: the Home's persistent conversations. They are MirAI conversations (chat_conversations type 'mirai') on
// the 'home' surface: Chat's inbox, Chat search, the enterprise search and the MirAI sidebar leave them out, and a
// turn written here never reaches MirAI or the Chat notifications (it does not go through POST /chat/.../messages).
// Each conversation belongs to one person in one company; every query checks owner, company, surface and deletion.
// Results keep the plan and a receipt (counts), never records: the browser re-runs the plan when it shows it.
import { Prisma } from '@prisma/client';
import { homeMessageSchema, homeTurnSchema, homeConversationPatchSchema, HOME_MESSAGE_VERSION } from '@runly/validators';
import { autoTitleFrom } from '../../routes/chat/mirai-threads-service.js';

export const DEFAULT_TITLE = 'Nueva conversación';
const PAGE = 30;
const PINNED_MAX = 20;
const MESSAGES_PAGE = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class HomeConversationError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const iso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

// ---- pure helpers (unit-tested) --------------------------------------------------------------------------------

export function encodeCursor(at, id) {
  return Buffer.from(`${iso(at)}|${id}`).toString('base64url');
}

export function decodeCursor(raw) {
  if (!raw) return null;
  const [at, id] = Buffer.from(String(raw), 'base64url').toString().split('|');
  if (!UUID.test(id ?? '') || Number.isNaN(Date.parse(at ?? ''))) throw new HomeConversationError('Cursor no válido.', 400);
  return { at: new Date(at), id };
}

// What the person saw, as counts only: enough to describe the answer in the history and to MirAI, never the records.
export function receiptOf(result, at = new Date()) {
  const groupCount = result?.groupTotal ?? result?.groups?.length;
  return {
    kind: result.kind,
    total: typeof result.total === 'number' ? result.total : null,
    ...(typeof groupCount === 'number' ? { groupCount } : {}),
    ...(typeof result.value === 'number' ? { value: result.value } : {}),
    at: iso(at),
  };
}

const fmt = (n) => new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 }).format(n ?? 0);

// Plain-text answer of a query: the message preview, "Copiar", and the only part MirAI reads later.
export function summaryOf(response) {
  const { source, result } = response;
  const noun = (n) => source?.noun?.[n === 1 ? 0 : 1] ?? 'registros';
  const label = source?.label ? `${source.label}: ` : '';
  const total = result.total ?? 0;
  if (result.duplicates) return `${label}${fmt(result.groups?.length ?? 0)} identificadores repetidos`;
  if (result.kind === 'number') return `${label}${fmt(total)} ${noun(total)}${typeof result.value === 'number' && result.measure ? ` · ${result.measure.label.toLowerCase()}: ${fmt(result.value)}` : ''}`;
  if (result.kind === 'list') return `${label}${fmt(total)} ${noun(total)} (lista)`;
  const groups = result.groupTotal ?? result.groups?.length ?? 0;
  return `${label}${fmt(total)} ${noun(total)} por ${String(result.dimensionLabel ?? 'grupo').toLowerCase()} (${fmt(groups)} ${groups === 1 ? 'grupo' : 'grupos'})`;
}

// A stored row -> the message the browser renders. An unknown or damaged payload renders as unsupported, never raw.
export function messageOf(row) {
  const raw = row.metadata?.home;
  const parsed = raw ? homeMessageSchema.safeParse(raw) : null;
  const home = parsed?.success
    ? parsed.data
    : raw
      ? { v: HOME_MESSAGE_VERSION, origin: row.sender_type === 'user' ? 'user' : 'runly', kind: 'unsupported' }
      : { v: HOME_MESSAGE_VERSION, origin: row.sender_type === 'user' ? 'user' : 'mirai', kind: 'text' };
  return { id: row.id, clientKey: row.client_key ?? null, role: row.sender_type === 'user' ? 'user' : 'assistant', body: row.body ?? '', home, createdAt: iso(row.created_at) };
}

// The reply Runly writes for a query turn, from the engine's response (or its refusal).
export function replyForQuery(response, at = new Date()) {
  if (response.status === 'needs_input') {
    return {
      body: 'Antes de consultar, aclara lo siguiente.',
      home: {
        v: HOME_MESSAGE_VERSION, origin: 'runly', kind: 'clarify', plan: response.plan,
        ambiguities: (response.ambiguities ?? []).slice(0, 6).map((a) => ({
          term: String(a.term).slice(0, 200), reason: String(a.reason ?? '').slice(0, 40),
          options: (a.options ?? []).slice(0, 20).map((o) => ({ filterKey: o.filterKey, id: String(o.id).slice(0, 255), dimension: String(o.dimension).slice(0, 200), label: String(o.label).slice(0, 200) })),
        })),
        unmatched: (response.unmatched ?? []).slice(0, 6).map((w) => String(w).slice(0, 60)),
      },
    };
  }
  return {
    body: summaryOf(response),
    home: {
      v: HOME_MESSAGE_VERSION, origin: 'runly', kind: 'result', plan: response.plan, sourceKey: `${response.source.module}/${response.source.entity}`,
      receipt: receiptOf(response.result, at), ...(response.plan?.present ? { presentation: response.plan.present } : {}),
    },
  };
}

// The person's side of a turn, as stored (origin is always 'user').
export function userMessageOf(user) {
  const base = { v: HOME_MESSAGE_VERSION, origin: 'user' };
  if (user.kind === 'query') {
    return { ...base, kind: 'query', plan: user.plan, continuation: user.continuation, ...(user.action ? { action: user.action, format: user.format ?? null } : {}) };
  }
  if (user.kind === 'attachments') return { ...base, kind: 'attachments', files: user.files };
  return { ...base, kind: 'text' };
}

// ---- service ---------------------------------------------------------------------------------------------------

// getQueryService: () => Promise<HomeQueryService> (the catalog that follows Builder installs).
export function createHomeConversationsService({ prisma, getQueryService }) {
  function actor(ctx) {
    if (!ctx?.actorProfileId || !ctx?.companyId) throw new HomeConversationError('Sesión o empresa activa requerida.', 401);
    return ctx;
  }

  const OWNED = (ctx) => Prisma.sql`c.type = 'mirai' AND c.surface = 'home' AND c.deleted_at IS NULL
    AND c.company_id = ${ctx.companyId}::uuid AND c.created_by_user_id = ${ctx.actorProfileId}::uuid`;

  function conversationOf(r) {
    return { id: r.id, title: r.title || DEFAULT_TITLE, createdAt: iso(r.created_at), lastActivityAt: iso(r.last_at), status: r.archived_at ? 'archived' : 'active', pinned: Boolean(r.pinned_at), preview: r.preview ?? '' };
  }

  const SELECT = (ctx) => Prisma.sql`
    SELECT c.id, c.title, c.created_at, COALESCE(c.last_message_at, c.created_at) AS last_at, cm.pinned_at, cm.archived_at,
      (SELECT LEFT(m.body, 120) FROM chat_messages m WHERE m.conversation_id = c.id AND m.deleted_at IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS preview
    FROM chat_conversations c
    JOIN chat_conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ${ctx.actorProfileId}::uuid AND cm.left_at IS NULL`;

  async function owned(id, ctx, db = prisma) {
    if (!UUID.test(String(id ?? ''))) throw new HomeConversationError('Conversación no encontrada.', 404);
    const [row] = await db.$queryRaw`${SELECT(ctx)} WHERE c.id = ${id}::uuid AND ${OWNED(ctx)} LIMIT 1`;
    if (!row) throw new HomeConversationError('Conversación no encontrada.', 404);
    return row;
  }

  // First page: pinned ones apart (up to 20), then the rest newest first with a cursor. q filters by title.
  async function list(ctx, { cursor = null, q = '', status = 'active', limit = PAGE } = {}) {
    actor(ctx);
    const after = decodeCursor(cursor);
    const take = Math.min(Math.max(Number(limit) || PAGE, 1), 50);
    const archived = status === 'archived' ? Prisma.sql`cm.archived_at IS NOT NULL` : Prisma.sql`cm.archived_at IS NULL`;
    const term = String(q ?? '').trim().slice(0, 80);
    const search = term ? Prisma.sql`AND c.title ILIKE ${`%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`}` : Prisma.empty;
    const page = after ? Prisma.sql`AND (COALESCE(c.last_message_at, c.created_at), c.id) < (${after.at}, ${after.id}::uuid)` : Prisma.empty;
    const unpinned = status === 'archived' || term ? Prisma.empty : Prisma.sql`AND cm.pinned_at IS NULL`;
    const rows = await prisma.$queryRaw`${SELECT(ctx)} WHERE ${OWNED(ctx)} AND ${archived} ${search} ${unpinned} ${page}
      ORDER BY COALESCE(c.last_message_at, c.created_at) DESC, c.id DESC LIMIT ${take + 1}`;
    const more = rows.length > take;
    const items = rows.slice(0, take).map(conversationOf);
    const last = items.at(-1);
    let pinned = [];
    if (!after && !term && status !== 'archived') {
      pinned = (await prisma.$queryRaw`${SELECT(ctx)} WHERE ${OWNED(ctx)} AND cm.archived_at IS NULL AND cm.pinned_at IS NOT NULL
        ORDER BY cm.pinned_at DESC LIMIT ${PINNED_MAX}`).map(conversationOf);
    }
    return { pinned, items, nextCursor: more && last ? encodeCursor(last.lastActivityAt, last.id) : null };
  }

  async function get(id, ctx) {
    actor(ctx);
    const row = await owned(id, ctx);
    const [memory] = await prisma.$queryRaw`SELECT state, version, updated_at FROM chat_conversation_memory WHERE conversation_id = ${id}::uuid`;
    return { ...conversationOf(row), memory: memory ? { state: memory.state ?? {}, version: memory.version, updatedAt: iso(memory.updated_at) } : { state: {}, version: 0, updatedAt: null } };
  }

  // Newest page first; `before` (a message id of this conversation) pages back. Returned oldest -> newest.
  async function messages(id, ctx, { before = null, limit = MESSAGES_PAGE } = {}) {
    actor(ctx);
    await owned(id, ctx);
    const take = Math.min(Math.max(Number(limit) || MESSAGES_PAGE, 1), 100);
    let older = Prisma.empty;
    if (before) {
      if (!UUID.test(String(before))) throw new HomeConversationError('Cursor no válido.', 400);
      older = Prisma.sql`AND (m.created_at, m.id) < (SELECT b.created_at, b.id FROM chat_messages b WHERE b.id = ${before}::uuid AND b.conversation_id = ${id}::uuid)`;
    }
    const rows = await prisma.$queryRaw`
      SELECT m.id, m.client_key, m.sender_type, m.body, m.metadata, m.created_at FROM chat_messages m
      WHERE m.conversation_id = ${id}::uuid AND m.deleted_at IS NULL AND m.thread_root_id IS NULL ${older}
      ORDER BY m.created_at DESC, m.id DESC LIMIT ${take + 1}`;
    const more = rows.length > take;
    return { items: rows.slice(0, take).reverse().map(messageOf), hasMore: more };
  }

  // A stored turn for this key, wherever it landed (a retried first turn has no conversation id yet).
  async function storedTurn(clientKey, ctx, db = prisma) {
    const rows = await db.$queryRaw`
      SELECT m.id, m.client_key, m.sender_type, m.body, m.metadata, m.created_at, m.conversation_id
      FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id
      WHERE m.client_key IN (${clientKey}, ${`${clientKey}:r`}) AND ${OWNED(ctx)}
      ORDER BY m.created_at, m.id`;
    const user = rows.find((r) => r.client_key === clientKey);
    if (!user) return null;
    const reply = rows.find((r) => r.client_key === `${clientKey}:r` && r.conversation_id === user.conversation_id);
    return { conversationId: user.conversation_id, user: messageOf(user), reply: reply ? messageOf(reply) : null };
  }

  // The reply for a turn, computed before anything is written (a query may take seconds; no transaction is held).
  async function replyFor(input, ctx, signal) {
    if (input.user.kind === 'query') {
      try {
        const service = await getQueryService();
        const response = await service.run(input.user.plan, { actorAuthUserId: ctx.actorAuthUserId, companyId: ctx.companyId, actorProfileId: ctx.actorProfileId }, signal ? { signal } : undefined);
        return { ...replyForQuery(response), response };
      } catch (err) {
        if (typeof err?.status !== 'number' || err.status >= 500) console.error('[home-conversations] query', err?.message);
        const message = typeof err?.status === 'number' && err.status < 500 ? String(err.message).slice(0, 300) : 'No se pudo completar la consulta.';
        return { body: message, home: { v: HOME_MESSAGE_VERSION, origin: 'runly', kind: 'error', code: 'query', message } };
      }
    }
    if (!input.reply) return null;
    const { body = '', ...rest } = input.reply;
    const parsed = homeMessageSchema.safeParse({ ...rest, v: HOME_MESSAGE_VERSION, origin: 'runly' });
    if (!parsed.success) throw new HomeConversationError('Respuesta no válida.', 400);
    const home = parsed.data;
    // A temporary recognition is referenced only if it is this person's, in this company and work session, and alive;
    // its expiry is the server's, not the browser's.
    if (home.kind === 'document' && home.jobId) {
      const [job] = await prisma.$queryRaw`
        SELECT expires_at FROM runly_content.temp_job
        WHERE id = ${home.jobId}::uuid AND company_id = ${ctx.companyId}::uuid AND owner_id = ${ctx.actorProfileId}::uuid
          AND session_id = ${String(ctx.workSession ?? '')} AND expires_at > now()`;
      if (!job) throw new HomeConversationError('El reconocimiento temporal no existe o ya expiró.', 404);
      home.expiresAt = iso(job.expires_at);
    }
    return { body: String(body).slice(0, 4000), home };
  }

  async function insertMessage(db, { conversationId, clientKey, senderType, senderId, body, home }) {
    const [row] = await db.$queryRaw`
      INSERT INTO chat_messages (conversation_id, sender_user_id, sender_type, body, message_type, metadata, client_key)
      VALUES (${conversationId}::uuid, ${senderId}::uuid, ${senderType}, ${body}, 'text', ${JSON.stringify({ home })}::jsonb, ${clientKey})
      RETURNING id, client_key, sender_type, body, metadata, created_at`;
    return row;
  }

  // POST /home/conversations/:id/turns — id 'new' creates the conversation with its first turn (no empty conversations).
  async function turn(id, rawInput, ctx, { signal = null } = {}) {
    actor(ctx);
    const parsed = homeTurnSchema.safeParse(rawInput);
    if (!parsed.success) throw new HomeConversationError(parsed.error.issues[0]?.message ?? 'Turno no válido.', 400);
    const input = parsed.data;
    const isNew = id === 'new';
    if (!isNew) await owned(id, ctx);

    const again = await storedTurn(input.clientKey, ctx);
    if (again) {
      if (!isNew && again.conversationId !== id) throw new HomeConversationError('La clave del turno ya se usó en otra conversación.', 409);
      return { conversation: conversationOf(await owned(again.conversationId, ctx)), user: again.user, reply: again.reply, replayed: true };
    }

    const reply = await replyFor(input, ctx, signal);
    if (signal?.aborted) throw new HomeConversationError('Consulta cancelada.', 499);
    const userHome = userMessageOf(input.user);
    const files = input.user.kind === 'attachments' ? input.user.files : [];
    const text = input.text.trim() || (files.length ? (files.length === 1 ? `Adjunto: ${files[0].name}` : `${files.length} archivos adjuntos`) : '');

    try {
      const out = await prisma.$transaction(async (tx) => {
        let conversationId = id;
        if (isNew) {
          const [conv] = await tx.$queryRaw`
            INSERT INTO chat_conversations (type, surface, title, created_by_user_id, company_id, is_public)
            VALUES ('mirai', 'home', ${autoTitleFrom(text) ?? DEFAULT_TITLE}, ${ctx.actorProfileId}::uuid, ${ctx.companyId}::uuid, false)
            RETURNING id`;
          conversationId = conv.id;
          await tx.$executeRaw`
            INSERT INTO chat_conversation_members (conversation_id, user_id, role) VALUES (${conversationId}::uuid, ${ctx.actorProfileId}::uuid, 'owner')`;
        }
        const user = await insertMessage(tx, { conversationId, clientKey: input.clientKey, senderType: 'user', senderId: ctx.actorProfileId, body: text, home: userHome });
        const stored = reply ? await insertMessage(tx, { conversationId, clientKey: `${input.clientKey}:r`, senderType: 'assistant', senderId: null, body: reply.body, home: reply.home }) : null;
        const last = stored ?? user;
        await tx.$executeRaw`
          UPDATE chat_conversations SET last_message_id = ${last.id}::uuid, last_message_at = ${last.created_at}, updated_at = NOW()
          WHERE id = ${conversationId}::uuid`;
        // Structured memory follows the last answered query (C4 extends it); a new conversation starts empty.
        if (reply?.home.kind === 'result') {
          const state = { v: 1, active: { plan: reply.home.plan, sourceKey: reply.home.sourceKey } };
          await tx.$executeRaw`
            INSERT INTO chat_conversation_memory (conversation_id, company_id, owner_profile_id, state, version, updated_at)
            VALUES (${conversationId}::uuid, ${ctx.companyId}::uuid, ${ctx.actorProfileId}::uuid, ${JSON.stringify(state)}::jsonb, 1, NOW())
            ON CONFLICT (conversation_id) DO UPDATE SET state = chat_conversation_memory.state || EXCLUDED.state,
              version = chat_conversation_memory.version + 1, updated_at = NOW()`;
        }
        return { conversationId, user, stored };
      });
      if (!isNew) {
        // An untouched default title takes the first words, as MirAI threads do (no model).
        const title = autoTitleFrom(text);
        if (title) await prisma.$executeRaw`UPDATE chat_conversations SET title = ${title} WHERE id = ${out.conversationId}::uuid AND title = ${DEFAULT_TITLE}`;
      }
      return {
        conversation: conversationOf(await owned(out.conversationId, ctx)),
        user: messageOf(out.user),
        reply: out.stored ? messageOf(out.stored) : null,
        ...(reply?.response ? { response: reply.response } : {}),
      };
    } catch (err) {
      // Two devices sent the same turn at once: the other one stored it first.
      if (err?.code === 'P2010' && /client_key/.test(String(err?.meta?.message ?? err?.message))) {
        const winner = await storedTurn(input.clientKey, ctx);
        if (winner) return { conversation: conversationOf(await owned(winner.conversationId, ctx)), user: winner.user, reply: winner.reply, replayed: true };
      }
      throw err;
    }
  }

  async function update(id, rawPatch, ctx) {
    actor(ctx);
    const parsed = homeConversationPatchSchema.safeParse(rawPatch);
    if (!parsed.success) throw new HomeConversationError(parsed.error.issues[0]?.message ?? 'Cambio no válido.', 400);
    const patch = parsed.data;
    await owned(id, ctx);
    if (patch.title !== undefined) {
      await prisma.$executeRaw`UPDATE chat_conversations SET title = ${patch.title.replace(/\s+/g, ' ')}, updated_at = NOW() WHERE id = ${id}::uuid`;
    }
    if (patch.pinned !== undefined) {
      await prisma.$executeRaw`UPDATE chat_conversation_members SET pinned_at = ${patch.pinned ? new Date() : null}
        WHERE conversation_id = ${id}::uuid AND user_id = ${ctx.actorProfileId}::uuid`;
    }
    if (patch.archived !== undefined) {
      await prisma.$executeRaw`UPDATE chat_conversation_members SET archived_at = ${patch.archived ? new Date() : null}
        WHERE conversation_id = ${id}::uuid AND user_id = ${ctx.actorProfileId}::uuid`;
    }
    return conversationOf(await owned(id, ctx));
  }

  // Hidden at once; its structured memory goes with it (the messages wait for the retention purge).
  async function remove(id, ctx) {
    actor(ctx);
    await owned(id, ctx);
    await prisma.$transaction([
      prisma.$executeRaw`UPDATE chat_conversations SET deleted_at = NOW(), updated_at = NOW() WHERE id = ${id}::uuid`,
      prisma.$executeRaw`DELETE FROM chat_conversation_memory WHERE conversation_id = ${id}::uuid`,
      prisma.$executeRaw`UPDATE mirai_action_proposals SET status = 'cancelled', decided_at = NOW() WHERE conversation_id = ${id}::uuid AND status = 'pending'`,
    ]);
    return { deleted: true };
  }

  return { list, get, messages, turn, update, remove };
}
