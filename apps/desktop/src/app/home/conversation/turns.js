// Pure helpers of the Home conversations (Home 3 Block B): turn keys, optimistic messages, history grouping,
// the attachment reference sent to the server and a small concurrency gate. No React, unit-tested with node --test.
import { fileTypeOf } from "../../../lib/fileType.js";

// Idempotency key of a turn (server regex ^[A-Za-z0-9_:-]{8,80}$); the same key is reused on every retry.
export function newClientKey(rand = () => Math.random().toString(36).slice(2, 10)) {
  return `h-${Date.now().toString(36)}-${rand()}${rand()}`;
}

// The person's message as it will be stored, shown at once while the server confirms it.
export function optimisticUser(turn, now = new Date()) {
  const { user } = turn;
  const home = user.kind === "query"
    ? { v: 1, origin: "user", kind: "query", plan: user.plan, continuation: Boolean(user.continuation), ...(user.action ? { action: user.action, format: user.format ?? null } : {}) }
    : user.kind === "attachments" ? { v: 1, origin: "user", kind: "attachments", files: user.files }
      : { v: 1, origin: "user", kind: user.kind === "mirai" ? "mirai" : "text" };
  const files = user.kind === "attachments" ? user.files : [];
  const body = turn.text?.trim() || (files.length === 1 ? `Adjunto: ${files[0].name}` : files.length ? `${files.length} archivos adjuntos` : "");
  // The quote shows at once, as the person picked it; the server's stored (and revalidated) reference replaces it.
  const ref = turn.replyView ? { messageId: turn.replyView.messageId, author: turn.replyView.author, kind: turn.replyView.kind, excerpt: turn.replyView.excerpt, ...(turn.replyView.part ? { part: turn.replyView.part } : {}) } : null;
  return { id: `pending:${turn.clientKey}`, clientKey: turn.clientKey, role: "user", body, home: ref ? { ...home, ref } : home, createdAt: now.toISOString(), pending: true };
}

// Server file kinds of the turn contract (sheet, csv, pdf, word, text, image) from the shared file-type rule.
export function attachedFileOf(entry) {
  const t = fileTypeOf(entry.file.type, entry.file.name);
  const csv = /\.csv$/i.test(entry.file.name) || entry.file.type === "text/csv";
  const fileKind = t === "sheet" ? (csv ? "csv" : "sheet") : ["pdf", "word", "image", "text"].includes(t) ? t : "text";
  return { refId: entry.id, name: entry.file.name.slice(0, 160), fileKind, bytes: entry.file.size };
}

// History sections by last activity: Hoy, Ayer, Últimos 7 días, Anteriores (local calendar days).
export function groupByDate(items, now = new Date()) {
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const today = day(now);
  const DAY = 86_400_000;
  const label = (iso) => {
    const t = day(new Date(iso));
    if (t >= today) return "Hoy";
    if (t >= today - DAY) return "Ayer";
    if (t >= today - 7 * DAY) return "Últimos 7 días";
    return "Anteriores";
  };
  const out = [];
  for (const item of items) {
    const name = label(item.lastActivityAt ?? item.createdAt);
    const last = out[out.length - 1];
    if (last?.label === name) last.items.push(item);
    else out.push({ label: name, items: [item] });
  }
  return out;
}

// Messages of the infinite query (pages newest first, each page oldest -> newest) plus the turns still in flight,
// without duplicates: a confirmed turn replaces its optimistic copy by clientKey.
export function mergeMessages(pages, pending) {
  const stored = [...(pages ?? [])].reverse().flatMap((p) => p.items ?? []);
  const seen = new Set(stored.map((m) => m.clientKey).filter(Boolean));
  const ids = new Set();
  const out = [];
  for (const m of stored) if (!ids.has(m.id)) { ids.add(m.id); out.push(m); }
  for (const p of pending) if (!seen.has(p.clientKey)) out.push(p.message);
  return out;
}

// At most `max` tasks at once (live re-runs of historical results and MirAI cards); an aborted waiter leaves the queue.
export function createGate(max) {
  let running = 0;
  const queue = [];
  const next = () => {
    while (running < max && queue.length) {
      const job = queue.shift();
      if (job.signal?.aborted) { job.reject(job.signal.reason ?? new DOMException("Aborted", "AbortError")); continue; }
      running += 1;
      job.fn().then(job.resolve, job.reject).finally(() => { running -= 1; next(); });
    }
  };
  return (fn, signal) => new Promise((resolve, reject) => {
    const job = { fn, signal, resolve, reject };
    queue.push(job);
    signal?.addEventListener("abort", () => {
      const i = queue.indexOf(job);
      if (i >= 0) { queue.splice(i, 1); reject(signal.reason ?? new DOMException("Aborted", "AbortError")); }
    }, { once: true });
    next();
  });
}

// Live re-runs of results already in a conversation (and MirAI cards): three at a time for the whole tab.
export const liveQueries = createGate(3);

// Block C: which result a continuation ("solo Cisco") applies to. The active context of the server memory is the
// default. It is ambiguous only when the conversation moved on since that result (the last answer is not it: a MirAI
// reply, a document...) and an earlier context from another source accepts the same continuation too. Then the person
// chooses; no model decides. memory: state of GET /home/conversations/:id (v2); items: messages on screen;
// apply: (plan) => query | null (continueQuery with the text). -> null (use the active one) or [{ id, plan, q }].
export function continuationChoices(memory, items, apply) {
  const active = memory?.active;
  if (!active?.plan) return null;
  const lastReply = [...(items ?? [])].reverse().find((m) => m.role === "assistant" && !m.pending);
  if (!lastReply || lastReply.id === active.id) return null;
  const seen = new Set([active.sourceKey]);
  const options = [];
  for (const c of [active, ...(memory.contexts ?? [])]) {
    if (!c?.plan || (options.length && seen.has(c.sourceKey))) continue;
    seen.add(c.sourceKey);
    const q = apply(c.plan);
    if (q) options.push({ id: c.id, plan: c.plan, title: c.title ?? null, sourceKey: c.sourceKey, q });
    if (options.length === 4) break;
  }
  return options.length > 1 ? options : null;
}
