// Deterministic text matching for the universal input (Home composer + Ctrl+K).
// Accents, case, Spanish plurals, partial words and small typos, no AI.
// Pure: no JSX / Vite imports, unit-tested under `node --test`.
import { normalizeText } from "../commandPalette.js";

// Words that carry no intent ("mis mensajes" == "mensajes").
const STOPWORDS = new Set([
  "a", "al", "con", "de", "del", "el", "en", "la", "las", "lo", "los", "me", "mi", "mis", "para", "por", "favor",
  "que", "quiero", "un", "una", "unos", "unas", "y", "tu", "tus", "su", "sus", "porfa", "necesito", "dame",
]);

// Light symmetric stemmer for Spanish plurals, applied to both sides of a comparison:
// drop a final "s", then a final "e" after a consonant. "notas"/"nota" -> "nota",
// "pendientes"/"pendiente" -> "pendient", "reuniones"/"reunion" -> "reunion".
export function stem(word) {
  let w = word;
  if (w.length <= 3) return w;
  if (w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("e") && !/[aeiou]e$/.test(w)) w = w.slice(0, -1);
  return w;
}

export function tokenize(text) {
  return normalizeText(text)
    .split(/[^a-z0-9ñ@.#-]+/)
    .filter(Boolean);
}

export function meaningfulTokens(text) {
  return tokenize(text).filter((t) => !STOPWORDS.has(t));
}

// Bounded Damerau-Levenshtein (adjacent swaps count as one edit). Returns max + 1 when over the bound.
export function editDistance(a, b, max = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2 = new Array(b.length + 1).fill(0);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j += 1) prev2[j] = prev[j];
    prev = cur;
  }
  return prev[b.length];
}

// How well one typed token matches one known word: 1 exact (after plurals),
// 0.85 a prefix of it (partial typing), 0.7 a small typo; 0 otherwise.
export function tokenQuality(token, word) {
  const t = stem(token);
  const w = stem(word);
  if (t === w) return 1;
  if (t.length >= 3 && w.startsWith(t)) return 0.85;
  const allowed = t.length >= 8 ? 2 : t.length >= 4 ? 1 : 0;
  if (allowed && editDistance(t, w, allowed) <= allowed) return 0.7;
  return 0;
}

export function bestQuality(token, words) {
  let best = 0;
  for (const word of words) {
    const q = tokenQuality(token, word);
    if (q > best) best = q;
    if (best === 1) break;
  }
  return best;
}
