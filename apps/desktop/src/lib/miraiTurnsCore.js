// MirAI turns the person is waiting on, with the company and token they started under.
// When the company changes, the authorization changes or the person logs out, every one of
// them is cancelled against ITS OWN company (never the new active one), so a stale turn
// cannot keep running tools or land an answer in a context the person has left.
// A turn that already finished server-side answers cancelled:false; it is reported as is.
const TTL_MS = 5 * 60_000;

export function createMiraiTurns({ cancel, getCompany }) {
  const turns = new Map();
  return {
    track(conversationId, token, now = Date.now()) {
      if (conversationId && token && !turns.has(conversationId)) turns.set(conversationId, { companyId: getCompany(), token, at: now });
    },
    untrack: (conversationId) => turns.delete(conversationId),
    size: () => turns.size,
    // Resolves with [{ conversationId, cancelled }] once every request settled or `waitMs` passed.
    async cancelAll({ waitMs = 1500, now = Date.now() } = {}) {
      const list = [...turns].filter(([, t]) => now - t.at < TTL_MS);
      turns.clear();
      if (!list.length) return [];
      const work = Promise.all(list.map(async ([conversationId, t]) => {
        try {
          const res = await cancel(conversationId, t.token, { companyId: t.companyId });
          return { conversationId, cancelled: Boolean(res?.data?.cancelled) };
        } catch {
          return { conversationId, cancelled: false, error: true };
        }
      }));
      const timeout = new Promise((r) => setTimeout(() => r(list.map(([conversationId]) => ({ conversationId, cancelled: false, pending: true }))), waitMs));
      return Promise.race([work, timeout]);
    },
  };
}

