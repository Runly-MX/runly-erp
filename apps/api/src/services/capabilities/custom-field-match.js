// CIA02: resolves a spoken custom-field name against the company's existing fields. Exact (accent/space/underscore
// insensitive) first; otherwise ONE unambiguous near match (typo, transposition) so "sububicaicon" finds "Sub ubicación".
export const fieldKey = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Optimal string alignment distance (insert, delete, replace, adjacent swap).
export function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

// -> { field } | { ambiguous: [labels] } | { none: true }. fields: [{ label, fieldKey }].
export function matchField(fields, name) {
  const q = fieldKey(name);
  if (!q) return { none: true };
  const exact = fields.filter((f) => fieldKey(f.label) === q || fieldKey(f.fieldKey) === q);
  if (exact.length) return exact.length === 1 ? { field: exact[0] } : { ambiguous: exact.map((f) => f.label) };
  const max = q.length >= 8 ? 2 : q.length >= 4 ? 1 : 0;
  const scored = fields.map((f) => ({ f, d: Math.min(editDistance(q, fieldKey(f.label)), editDistance(q, fieldKey(f.fieldKey))) })).filter((x) => x.d <= max).sort((a, b) => a.d - b.d);
  if (!scored.length) return { none: true };
  const best = scored.filter((x) => x.d === scored[0].d);
  return best.length === 1 ? { field: best[0].f, fuzzy: true } : { ambiguous: best.map((x) => x.f.label) };
}
