// Structured memory of a Home conversation (Home 3 Block C), kept in chat_conversation_memory.state by the server in
// the same transaction as each turn. No model is involved. Several work contexts per conversation: `active` is the one
// a continuation uses (same key as v1, so older clients keep working), `contexts` the earlier ones (newest first),
// `documents` the temporary recognitions referenced by the conversation. Plans and references only, never records.
export const MEMORY_VERSION = 2;
export const MAX_CONTEXTS = 8;
export const MAX_DOCUMENTS = 8;

const isContext = (c) => Boolean(c && typeof c === "object" && (c.plan || c.unavailable));

// v1 ({ v: 1, active: { plan, sourceKey } }) and empty states read as v2.
export function readMemory(state) {
  const s = state && typeof state === "object" ? state : {};
  return {
    v: MEMORY_VERSION,
    active: isContext(s.active) ? { ...s.active } : null,
    contexts: Array.isArray(s.contexts) ? s.contexts.filter(isContext) : [],
    documents: Array.isArray(s.documents) ? s.documents.filter((d) => d?.refId) : [],
  };
}

// One result context: the reply message it came from, its recipe and who answered it.
export function contextOf({ messageId, plan, sourceKey, resultSetId = null, presentation = null, origin = "runly", title = null, at = new Date() }) {
  return {
    id: messageId, plan, sourceKey, origin, ...(resultSetId?{resultSetId}:{}),
    ...(presentation ? { presentation } : {}),
    ...(title ? { title: String(title).slice(0, 200) } : {}),
    at: at instanceof Date ? at.toISOString() : at,
  };
}

// contexts: result contexts produced by this turn, in order (the last one becomes active). stale: the turn was
// composed on an older memory version than the stored one, so it never replaces the newer active context; its
// results are kept as earlier contexts and remain reachable with "Continuar desde aquí".
export function applyTurn(state, { contexts = [], documents = [], stale = false } = {}) {
  const m = readMemory(state);
  let active = m.active;
  let earlier = [...m.contexts];
  for (const c of contexts) {
    if (stale) { earlier.unshift(c); continue; }
    if (active) earlier.unshift(active);
    active = c;
  }
  const seen = new Set(active?.id ? [active.id] : []);
  earlier = earlier.filter((c) => {
    const key = c.id ?? JSON.stringify(c.plan);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, MAX_CONTEXTS);
  const docs = [...documents, ...m.documents.filter((d) => !documents.some((n) => n.refId === d.refId))].slice(0, MAX_DOCUMENTS);
  return { v: MEMORY_VERSION, active, contexts: earlier, documents: docs };
}

// Reader's view of the memory: contexts whose source the reader can no longer query lose their plan; expired documents
// are marked. sourceAvailable: (sourceKey) => boolean (home-query access()).
export function revalidateMemory(state, { sourceAvailable }, now = Date.now()) {
  const m = readMemory(state);
  const check = (c) => (c.plan && sourceAvailable(c.sourceKey) ? c : { id: c.id, sourceKey: c.sourceKey, origin: c.origin, unavailable: true });
  return {
    ...m,
    active: m.active ? check(m.active) : null,
    contexts: m.contexts.map(check),
    documents: m.documents.map((d) => (d.expiresAt && Date.parse(d.expiresAt) <= now ? { ...d, expired: true } : d)),
  };
}

const planLine = (plan) => {
  const parts = [`${plan.module}/${plan.entity}`, plan.op];
  if (plan.groupBy) parts.push(`agrupado por ${plan.groupBy}`);
  const filters = Object.keys(plan.filters ?? {});
  if (filters.length) parts.push(`filtros: ${filters.join(", ")}`);
  if (plan.period) parts.push(`periodo: ${plan.period}`);
  if (plan.measure) parts.push(`medida: ${plan.measure}`);
  return parts.join(" · ");
};

// One deterministic line for the model, from the reader's revalidated memory (never from stored text).
export function memoryLine(memory, labelOf = (k) => k) {
  const out = [];
  if (memory.active?.plan) {
    out.push(`Resultado activo: ${memory.active.title ?? labelOf(memory.active.sourceKey)} (${planLine(memory.active.plan)}; plan: ${JSON.stringify(memory.active.plan).slice(0, 400)}).`);
  }
  const earlier = memory.contexts.filter((c) => c.plan).slice(0, 4);
  if (earlier.length) out.push(`Resultados anteriores: ${earlier.map((c) => c.title ?? labelOf(c.sourceKey)).join("; ")}.`);
  const docs = memory.documents.filter((d) => !d.expired);
  if (docs.length) out.push(`Documentos con texto reconocido vigente (usa read_home_document): ${docs.map((d) => `«${d.name}» (refId ${d.refId})`).join(", ")}.`);
  return out.join(" ") || null;
}

// Deterministic digest of the turns left out of the recent window: counts by kind and source (one SQL aggregate),
// no message text, so it cannot carry anything the reader may no longer see.
export function digestOf(rows, labelOf = (k) => k) {
  let results = 0; let answers = 0; let documents = 0; let questions = 0;
  const bySource = new Map();
  for (const r of rows) {
    const n = Number(r.n) || 0;
    if (r.kind === "result") {
      results += n;
      if (r.source_key) bySource.set(r.source_key, (bySource.get(r.source_key) ?? 0) + n);
    } else if (r.kind === "answer") answers += n;
    else if (r.kind === "document") documents += n;
    else if (r.kind === "query" || r.kind === "mirai" || r.kind === "text") questions += n;
  }
  if (!results && !answers && !documents && !questions) return null;
  const sources = [...bySource.entries()].map(([k, n]) => `${labelOf(k)} x${n}`).join(", ");
  return [
    `Antes de los mensajes recientes hubo ${questions} preguntas de la persona`,
    results ? `${results} resultados de consultas${sources ? ` (${sources})` : ""}` : null,
    answers ? `${answers} respuestas de MirAI` : null,
    documents ? `${documents} documentos reconocidos` : null,
  ].filter(Boolean).join(", ") + ".";
}

const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Recognized text is untrusted content: no markup, no control characters; it reaches the model as plain text only.
export const cleanText = (s) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/[ \t]+/g, " ");

// The paragraphs of a recognized document that match the question, in reading order, up to maxChars. Without a match,
// the beginning of the document. pages: [{ unit, text }].
export function selectFragments(pages, query, maxChars = 2400) {
  const terms = [...new Set(fold(query).split(/[^a-z0-9]+/).filter((w) => w.length >= 3))];
  const paragraphs = [];
  for (const p of pages) {
    for (const para of cleanText(p.text).split(/\n\s*\n|\n(?=\S)/)) {
      const text = para.trim();
      if (text) paragraphs.push({ unit: p.unit, text, score: terms.reduce((n, t) => n + (fold(text).includes(t) ? 1 : 0), 0), order: paragraphs.length });
    }
  }
  const ranked = terms.length && paragraphs.some((p) => p.score) ? [...paragraphs].sort((a, b) => b.score - a.score || a.order - b.order) : paragraphs;
  const picked = [];
  let used = 0;
  for (const p of ranked) {
    if (terms.length && ranked !== paragraphs && !p.score) break;
    const piece = `[pagina ${p.unit}] ${p.text}`;
    if (used + piece.length > maxChars) { if (!picked.length) picked.push({ ...p, text: p.text.slice(0, maxChars - 20) }); break; }
    picked.push(p);
    used += piece.length;
  }
  return picked.sort((a, b) => a.order - b.order).map((p) => `[pagina ${p.unit}] ${p.text}`).join("\n");
}
