// Serial numbers are identifiers, not words or numbers. Normalization is deliberately conservative and always reported:
//   exact     the text as read
//   trim      Unicode NFKC, outer whitespace removed
//   case      trim + upper case (default for keys): "ab12" and "AB12" are the same serial, "AB-12" and "AB12" are not
//   compact   case + inner spaces, hyphens, dots and slashes removed (only when the person asks for it)
// Look-alike characters (O/0, I/1, S/5, B/8) are NEVER folded into a match: a near hit is only a candidate for human review.
export const LEVELS = ['exact', 'trim', 'case', 'compact'];
export function normalizeSerial(value, level = 'case') {
  if (value == null) return '';
  let s = String(value);
  if (level === 'exact') return s;
  s = s.normalize('NFKC').trim();
  if (level === 'trim') return s;
  s = s.toUpperCase();
  return level === 'compact' ? s.replace(/[\s\-./_]+/g, '') : s;
}
const LOOKALIKE = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6' };
const fold = (s) => s.replace(/[OQDILSBZG]/g, (c) => LOOKALIKE[c]);
const MAX_LEN = 48;

// Index of the unmatched side; query(value) -> [{ item, reason }] (reason: 'lookalike' | 'one-edit'), never exact.
export function createNearIndex(items, keyOf) {
  const byFold = new Map(), byDeletion = new Map();
  const push = (m, k, it) => { const a = m.get(k); if (a) a.push(it); else m.set(k, [it]); };
  for (const item of items) {
    const k = keyOf(item); if (!k || k.length > MAX_LEN) continue;
    push(byFold, fold(k), item);
    push(byDeletion, k, item); // the value itself (for one-insertion queries)
    for (let i = 0; i < k.length; i++) push(byDeletion, k.slice(0, i) + k.slice(i + 1), item);
  }
  return (value) => {
    if (!value || value.length > MAX_LEN) return [];
    const out = new Map();
    const add = (item, reason) => { if (keyOf(item) !== value && !out.has(item)) out.set(item, reason); };
    for (const it of byFold.get(fold(value)) ?? []) add(it, 'lookalike');
    // one substitution/insertion/deletion apart: they share a deletion variant (or one is the other with a char removed)
    for (const k of [value, ...Array.from({ length: value.length }, (_, i) => value.slice(0, i) + value.slice(i + 1))]) for (const it of byDeletion.get(k) ?? []) add(it, 'one-edit');
    return [...out].slice(0, 3).map(([item, reason]) => ({ item, reason }));
  };
}
