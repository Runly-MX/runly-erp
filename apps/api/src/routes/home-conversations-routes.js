// Home 3 C1: the Home's persistent conversations. Company and person come from the session (requireActiveCompany),
// never from the body. Not gated by chat.mirai.use: the Home history works for everyone, with or without MirAI.
// Only an explicit MirAI turn (user.kind 'mirai') reaches a generative provider; the service checks chat.mirai.use and
// the provider for that turn alone. Every other turn runs the deterministic engine only.
import { Hono } from 'hono';
import { createHomeConversationsService, HomeConversationError } from '../services/home-conversations/service.js';

const TURN_TIMEOUT_MS = 10_000;
// A MirAI turn may need several model rounds (each one up to 25 s at the provider).
const MIRAI_TURN_TIMEOUT_MS = 90_000;
const MAX_TURNS_IN_FLIGHT = 3;

export function createHomeConversationsRouter({ prisma, requireActiveCompany, getQueryService, getMirai = () => null, resolveUserContext = null, service = createHomeConversationsService({ prisma, getQueryService, getMirai, resolveUserContext }) }) {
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
    return c.json(await service.list(ctxOf(c), { cursor, q, status: ['archived', 'deleted'].includes(status) ? status : 'active', limit }));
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
    let timer = null;
    try {
      const body = await c.req.json().catch(() => ({}));
      timer = setTimeout(() => abort.abort(), body?.user?.kind === 'mirai' ? MIRAI_TURN_TIMEOUT_MS : TURN_TIMEOUT_MS);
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

  // ?permanent=1 deletes for good at once (also a conversation already deleted); otherwise it waits 30 days.
  app.delete('/home/conversations/:id', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.remove(c.req.param('id'), ctxOf(c), { permanent: c.req.query('permanent') === '1' }) })));

  app.post('/home/conversations/:id/restore', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.restore(c.req.param('id'), ctxOf(c)) })));

  return app;
}
