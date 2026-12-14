// H3 contextual results for the universal input: document content / OCR hits,
// unread conversations from the Chat cache, and explicit actions on people.
// Pure (no React, no fetch): unit-tested under node --test.

const FILE_TARGET = (id) => `/app/m/runly.files/files/${id}`;
const CONTENT_LIMIT = 5;

function clip(text, max) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

// Short context around the first matched term ("...el contrato de renta vence...").
export function snippetAround(snippet, terms = [], max = 110) {
  const text = String(snippet ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const lower = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const at = Math.max(0, (terms.map((t) => lower.indexOf(t)).find((i) => i >= 0) ?? 0) - 30);
  const piece = text.slice(at, at + max);
  return `${at > 0 ? "…" : ""}${piece}${at + max < text.length ? "…" : ""}`;
}

// "OCR · p. 3" / "Contenido · p. 2" / "Nombre": which part of the file matched.
export function matchKind(contentMatch) {
  if (!contentMatch) return { badge: "Nombre", label: "Coincide en el nombre del archivo" };
  // Compact badge ("OCR · p. 3"); the full reference goes to the tooltip.
  const where = contentMatch.page != null ? `p. ${contentMatch.page}` : "";
  const kind = contentMatch.source === "ocr" ? "OCR" : "Contenido";
  const base = contentMatch.source === "ocr" ? "Coincide en el texto reconocido (OCR)" : "Coincide en el texto del documento";
  const label = contentMatch.reference ? `${base}, ${contentMatch.reference}` : base;
  return { badge: where ? `${kind} · ${where}` : kind, label: contentMatch.approximate ? `${label}, coincidencia aproximada` : label };
}

// Merges GET /content/search hits into the palette sections. A file that the
// regular search already lists by name is not repeated: its row gains the
// content badge instead. Only metadata and the server snippet are used; no
// file bytes, previews or signed URLs are requested.
export function mergeContentResults(sections, contentData, { color } = {}) {
  const hits = Array.isArray(contentData) ? contentData.filter((f) => f?.id && f.contentMatch) : [];
  if (!hits.length) return sections;
  const byId = new Map(hits.map((f) => [f.id, f]));
  const listed = new Set();
  const merged = sections.map((section) => {
    if (section.id !== "search:files") return section;
    return {
      ...section,
      items: section.items.map((item) => {
        const id = item.key?.startsWith("record:files:") ? item.key.slice("record:files:".length) : null;
        const hit = id && byId.get(id);
        if (!hit) return item;
        listed.add(id);
        const kind = matchKind(hit.contentMatch);
        return { ...item, badge: `Nombre + ${kind.badge}`, badgeLabel: `Coincide en el nombre. ${kind.label}`, matchedIn: snippetAround(hit.contentMatch.snippet, hit.contentMatch.terms) };
      }),
    };
  });
  const items = hits
    .filter((f) => !listed.has(f.id))
    .slice(0, CONTENT_LIMIT)
    .map((f) => {
      const kind = matchKind(f.contentMatch);
      return {
        key: `content:${f.id}`,
        kind: "record",
        title: clip(f.originalName ?? f.name ?? "Documento", 80),
        subtitle: snippetAround(f.contentMatch.snippet, f.contentMatch.terms),
        keywords: [],
        icon: f.contentMatch.source === "ocr" ? "ScanText" : "FileText",
        color,
        source: "files_content",
        badge: kind.badge,
        badgeLabel: kind.label,
        // A file that really belongs to one record opens that record; with none or several it opens the file itself.
        target: f.owners?.length === 1 ? f.owners[0].path : FILE_TARGET(f.id),
        blocked: false,
      };
    });
  if (!items.length) return merged;
  const section = { id: "content", title: "En el contenido de documentos", items };
  // Right after the regular file results when there are any, otherwise after all record groups.
  const filesAt = merged.findIndex((s) => s.id === "search:files");
  const lastSearch = merged.reduce((last, s, i) => (s.id.startsWith("search:") && s.id !== "search:help" ? i : last), -1);
  const at = filesAt >= 0 ? filesAt + 1 : lastSearch + 1;
  return [...merged.slice(0, at), section, ...merged.slice(at)];
}

// Unread, unmuted conversations from the cached Chat list (no history is loaded).
export function unreadItems(conversations, { nameOf, color, limit = 6 } = {}) {
  return (Array.isArray(conversations) ? conversations : [])
    .filter((c) => c?.id && (c.unread_count ?? 0) > 0 && !c.is_muted && c.type !== "mirai")
    .sort((a, b) => String(b.last_message_at ?? "").localeCompare(String(a.last_message_at ?? "")))
    .slice(0, limit)
    .map((c) => ({
      key: `unread:${c.id}`,
      kind: "record",
      title: clip(nameOf ? nameOf(c) : c.title ?? "Conversación", 80),
      subtitle: c.type === "direct" ? "Mensaje directo · Chat" : c.type === "channel" ? "Canal · Chat" : "Grupo · Chat",
      keywords: [],
      icon: "MessageSquareDot",
      color,
      badge: String(Math.min(c.unread_count, 99)),
      badgeLabel: `${c.unread_count} sin leer`,
      target: `/app/m/runly.chat/chat/inbox/${c.id}`,
      blocked: false,
    }));
}

// After each of the first users found, an explicit "Enviar mensaje" row. The
// user row itself keeps opening the profile. Nothing runs until it is picked.
export function withPeopleActions(sections, { chatAvailable, color, max = 3 } = {}) {
  if (!chatAvailable) return sections;
  return sections.map((section) => {
    if (section.id !== "search:users") return section;
    const items = [];
    let added = 0;
    for (const item of section.items) {
      items.push(item.kind === "record" ? { ...item, subtitle: item.subtitle ? `Ver perfil · ${item.subtitle}` : "Ver perfil" } : item);
      const id = item.key?.startsWith("record:users:") ? item.key.slice("record:users:".length) : null;
      if (!id || added >= max) continue;
      added += 1;
      items.push({
        key: `message:${id}`,
        kind: "intent",
        title: `Enviar mensaje a ${clip(item.title, 60)}`,
        subtitle: "Conversación directa · Chat",
        keywords: [],
        icon: "MessageSquare",
        color,
        action: { type: "message-user", moduleKey: "runly.chat", userId: id },
        text: "",
        target: null,
        blocked: false,
      });
    }
    return { ...section, items };
  });
}
