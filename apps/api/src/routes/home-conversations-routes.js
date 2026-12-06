// Home 3 C1: the Home's persistent conversations. Company and person come from the session (requireActiveCompany),
// never from the body. Not gated by chat.mirai.use: the Home history works for everyone, with or without MirAI.
// Nothing here reaches a generative provider; a query turn runs the deterministic engine only.
import { Hono } from 'hono';
import { createHomeConversationsService, HomeConversationError } from '../services/home-conversations/service.js';

const TURN_TIMEOUT_MS = 10_000;
const MAX_TURNS_IN_FLIGHT = 3;

export function createHomeConversationsRouter({ prisma, requireActiveCompany, getQueryService, service = createHomeConversationsService({ prisma, getQueryService }) }) {
  const app = new Hono();
  const inFlight = new Map();
  // X-Work-Session: the tab's work session, only used to reference its temporary recognitions (never a credential).
  const ctxOf = (c) => ({ actorAuthUserId: c.get('authUserId'), companyId: c.get('companyId'), actorProfileId: c.get('userId'), workSession: c.req.header('X-Work-Session') ?? null });

  async function handle(c, work) {
    c.header('Cache-Control', 'private, no-store');
    try {
      return await work();
    } catch (err) {
      if (err instanceof HomeConversationError) return c.json({ error: err.message }, err.status);
      console.error('[home-conversations]', err?.message);
      return c.json({ error: 'No se pudo completar la operación.' }, 500);
    }
  }

  app.get('/home/conversations', requireActiveCompany, (c) => handle(c, async () => {
    const { cursor, q, status, limit } = c.req.query();
    return c.json(await service.list(ctxOf(c), { cursor, q, status: status === 'archived' ? 'archived' : 'active', limit }));
  }));

  app.get('/home/conversations/:id', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.get(c.req.param('id'), ctxOf(c)) })));

  app.get('/home/conversations/:id/messages', requireActiveCompany, (c) => handle(c, async () => {
    const { before, limit } = c.req.query();
    return c.json(await service.messages(c.req.param('id'), ctxOf(c), { before, limit }));
  }));

  // body: homeTurnSchema. :id 'new' starts a conversation with this turn. A repeated clientKey returns what was stored.
  app.post('/home/conversations/:id/turns', requireActiveCompany, (c) => handle(c, async () => {
    const key = c.get('userId');
    const n = inFlight.get(key) ?? 0;
    if (n >= MAX_TURNS_IN_FLIGHT) return c.json({ error: 'Espera a que terminen tus consultas en curso.' }, 429);
    inFlight.set(key, n + 1);
    const abort = new AbortController();
    const onGone = () => abort.abort();
    c.req.raw?.signal?.addEventListener('abort', onGone, { once: true });
    const timer = setTimeout(() => abort.abort(), TURN_TIMEOUT_MS);
    try {
      const body = await c.req.json().catch(() => ({}));
      const out = await service.turn(c.req.param('id'), body, ctxOf(c), { signal: abort.signal });
      return c.json({ data: out }, out.replayed ? 200 : 201);
    } finally {
      clearTimeout(timer);
      c.req.raw?.signal?.removeEventListener('abort', onGone);
      const left = (inFlight.get(key) ?? 1) - 1;
      if (left > 0) inFlight.set(key, left); else inFlight.delete(key);
    }
  }));

  app.patch('/home/conversations/:id', requireActiveCompany, (c) => handle(c, async () => {
    const body = await c.req.json().catch(() => ({}));
    return c.json({ data: await service.update(c.req.param('id'), body, ctxOf(c)) });
  }));

  app.delete('/home/conversations/:id', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.remove(c.req.param('id'), ctxOf(c)) })));

  return app;
}
