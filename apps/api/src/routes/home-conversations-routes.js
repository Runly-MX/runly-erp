// Home 3 C1: the Home's persistent conversations. Company and person come from the session (requireActiveCompany),
// never from the body. Not gated by chat.mirai.use: the Home history works for everyone, with or without MirAI.
// Only an explicit MirAI turn (user.kind 'mirai') reaches a generative provider; the service checks chat.mirai.use and
// the provider for that turn alone. Every other turn runs the deterministic engine only.
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { bodyLimit } from 'hono/body-limit';
import { getConfiguredTimeZone } from '@runly/core';
import { createHomeConversationsService, HomeConversationError } from '../services/home-conversations/service.js';
import { renderReportPdf } from '../services/home-query/exports.js';
import { resolveCompanyBranding } from '../services/pdf-branding-service.js';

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
  // Up to two downscaled photos (Block E2) plus the text.
  const turnBody = bodyLimit({ maxSize: 5 * 1024 * 1024, onError: (c) => c.json({ error: 'Las imágenes son demasiado grandes.' }, 413) });
  app.post('/home/conversations/:id/turns', requireActiveCompany, turnBody, (c) => handle(c, async () => {
    const key = c.get('userId');
    const n = inFlight.get(key) ?? 0;
    if (n >= MAX_TURNS_IN_FLIGHT) return c.json({ error: 'Espera a que terminen tus consultas en curso.' }, 429);
    inFlight.set(key, n + 1);
    const abort = new AbortController();
    const onGone = () => abort.abort();
    c.req.raw?.signal?.addEventListener('abort', onGone, { once: true });
    let timer = null;
    const release = () => {
      clearTimeout(timer);
      c.req.raw?.signal?.removeEventListener('abort', onGone);
      const left = (inFlight.get(key) ?? 1) - 1;
      if (left > 0) inFlight.set(key, left); else inFlight.delete(key);
    };
    let streaming = false;
    try {
      const body = await c.req.json().catch(() => ({}));
      timer = setTimeout(() => abort.abort(new DOMException('Tiempo de operación agotado.', 'TimeoutError')), body?.user?.kind === 'mirai' ? MIRAI_TURN_TIMEOUT_MS : TURN_TIMEOUT_MS);
      // Block E1: a MirAI turn asked as text/event-stream gets real progress (stage, delta, reset) and then the same
      // result as the JSON answer (done) or the same error (error). Closing the stream cancels the turn.
      if (body?.user?.kind === 'mirai' && /text\/event-stream/.test(c.req.header('Accept') ?? '')) {
        streaming = true;
        return streamSSE(c, async (stream) => {
          stream.onAbort(() => abort.abort());
          const send = (event, data) => (stream.aborted ? null : stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {}));
          try {
            const out = await service.turn(c.req.param('id'), body, ctxOf(c), { signal: abort.signal, onEvent: (e) => send(e.type, e) });
            await send('done', { data: out });
          } catch (err) {
            if (!(err instanceof HomeConversationError)) console.error('[home-conversations]', err?.message);
            await send('error', err instanceof HomeConversationError ? { status: err.status, error: err.message } : { status: 500, error: 'No se pudo completar la operación.' });
          } finally {
            release();
          }
        });
      }
      const out = await service.turn(c.req.param('id'), body, ctxOf(c), { signal: abort.signal });
      return c.json({ data: out }, out.replayed ? 200 : 201);
    } finally {
      if (!streaming) release();
    }
  }));

  app.patch('/home/conversations/:id', requireActiveCompany, (c) => handle(c, async () => {
    const body = await c.req.json().catch(() => ({}));
    return c.json({ data: await service.update(c.req.param('id'), body, ctxOf(c)) });
  }));

  // ?permanent=1 deletes for good at once (also a conversation already deleted); otherwise it waits 30 days.
  app.delete('/home/conversations/:id', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.remove(c.req.param('id'), ctxOf(c), { permanent: c.req.query('permanent') === '1' }) })));

  app.post('/home/conversations/:id/share', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.share(c.req.param('id'), ctxOf(c)) })));
  app.delete('/home/conversations/:id/share', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.unshare(c.req.param('id'), ctxOf(c)) })));
  app.get('/home/shared/:token', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.sharedView(c.req.param('token'), ctxOf(c)) })));
  app.post('/home/shared/:token/continue', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.forkShared(c.req.param('token'), ctxOf(c)) }, 201)));

  app.post('/home/conversations/:id/restore', requireActiveCompany, (c) => handle(c, async () => c.json({ data: await service.restore(c.req.param('id'), ctxOf(c)) })));

  // Block E4: "Descargar informe" of a MirAI answer. Typed blocks only: MirAI's stored text labeled as generated, then
  // every result it showed computed again here by Runly with the caller's current permissions (with its source and
  // filters). Nothing goes to a model: no AI cost, no new text.
  app.post('/home/conversations/:id/messages/:messageId/report', requireActiveCompany, (c) => handle(c, async () => {
    const ctx = ctxOf(c);
    const answer = await service.answerOf(c.req.param('id'), c.req.param('messageId'), ctx);
    const query = await getQueryService();
    const blocks = [{ kind: 'narrative', text: answer.body }];
    for (const r of answer.results.slice(0, 5)) {
      const response = await query.run({ ...r.plan, page: 1, limit: 50 }, ctx).catch(() => null);
      if (response?.status !== 'ok') { blocks.push({ kind: 'note', text: `«${r.title}» ya no está disponible con tus permisos actuales; no se incluye.` }); continue; }
      blocks.push({ kind: 'result', response, heading: r.title, chips: (response.chips ?? []).map((ch) => ch.label), sourceLabel: `${response.source.label} (Runly)` });
    }
    if (!answer.results.length) blocks.push({ kind: 'note', text: 'Esta respuesta no incluyó cifras calculadas por Runly.' });
    const branding = await resolveCompanyBranding({ prisma, companyId: ctx.companyId });
    const pdf = await renderReportPdf({ branding, blocks, meta: { title: 'Informe de MirAI', subtitle: answer.body.split('\n')[0].slice(0, 120), generatedAt: new Date(), timeZone: getConfiguredTimeZone() } });
    return c.body(pdf, 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="informe-mirai-${new Date().toLocaleDateString('sv-SE', { timeZone: getConfiguredTimeZone() })}.pdf"` });
  }));

  return app;
}
