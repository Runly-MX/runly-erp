// Pure helpers of the document viewer (search inside the text, matching pieces, plain-text export). node --test.
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// -> [{ text, hit }] pieces of `text`; accents and case are ignored when matching (the shown text is untouched).
export function highlight(text, query) {
  const needle = fold(String(query ?? "").trim());
  if (!needle) return [{ text, hit: false }];
  // Folding can change the length of a character (not for Latin letters with accents), so it is given up on otherwise.
  const folded = fold(text);
  if (folded.length !== text.length) return [{ text, hit: false }];
  const out = [];
  let from = 0;
  for (const m of folded.matchAll(new RegExp(escape(needle), "g"))) {
    if (m.index > from) out.push({ text: text.slice(from, m.index), hit: false });
    out.push({ text: text.slice(m.index, m.index + needle.length), hit: true });
    from = m.index + needle.length;
  }
  if (from < text.length) out.push({ text: text.slice(from), hit: false });
  return out;
}

export const countHits = (text, query) => highlight(text, query).filter((p) => p.hit).length;

// pages: [{ label, text }] -> one plain text with the page references kept.
export function exportText(pages) {
  return pages.map((p) => `--- ${p.label} ---\n${p.text}`).join("\n\n");
}
