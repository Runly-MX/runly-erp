import { normalizeValue } from './structured.js';

export const tokens = text => String(text ?? '').match(/[\p{L}\p{N}][\p{L}\p{N}._/-]*/gu) ?? [];
const confusionKey = text => text.replace(/[O0]/g, '0').replace(/[I1]/g, '1').replace(/[S5]/g, '5').replace(/[B8]/g, '8');
export function findEvidence(terms, pages, { match = 'exact', rules = {}, approximate = false } = {}) {
  const index = new Map(), confusion = new Map();
  for (const page of pages) {
    for (const raw of new Set([...tokens(page.text), ...(page.codes ?? []).map(c => c.value)])) {
      const key = normalizeValue(raw, rules), evidence = { ...page, rawValue: raw };
      delete evidence.text; delete evidence.codes;
      const at = Math.max(0, page.text.indexOf(raw));
      evidence.snippet = page.text.slice(Math.max(0, at - 60), at + raw.length + 100);
      if (!index.has(key)) index.set(key, []);
      if (index.get(key).length < 100) index.get(key).push(evidence);
      if (page.source === 'ocr') {
        const ckey = confusionKey(key);
        if (!confusion.has(ckey)) confusion.set(ckey, new Set());
        confusion.get(ckey).add(key);
      }
    }
  }
  let limited = false;
  const results = terms.map(value => {
    const key = normalizeValue(value, rules), hits = [];
    if (match === 'exact') {
      for (const e of index.get(key) ?? []) hits.push({ ...e, matchType: e.rawValue === value ? 'exact' : 'normalized_exact' });
    } else if (match === 'contains') {
      for (const [token, evidence] of index) if (token.includes(key)) for (const e of evidence) hits.push({ ...e, matchType: e.rawValue === value ? 'exact' : 'partial' });
    } else {
      for (const page of pages) {
        const text = normalizeValue(page.text, rules);
        const found = match === 'phrase' ? text.includes(key) : tokens(key).every(t => new Set(tokens(text)).has(t));
        if (found) { const { text: _text, codes: _codes, ...reference } = page; hits.push({ ...reference, rawValue: value, matchType: match }); }
      }
    }
    if (approximate && key.length >= 4 && match === 'exact') {
      for (const candidate of confusion.get(confusionKey(key)) ?? []) {
        if (candidate === key || candidate.length !== key.length || [...candidate].filter((c, i) => c !== key[i]).length !== 1) continue;
        for (const e of index.get(candidate) ?? []) if (e.source === 'ocr') hits.push({ ...e, matchType: 'approximate', reason: 'one_ocr_confusable_character' });
      }
    }
    // A stable bound is visible, never silently interpreted as exhaustion.
    const priority = { exact: 0, normalized_exact: 1, phrase: 2, fulltext: 3, partial: 4, approximate: 5 };
    hits.sort((a, b) => priority[a.matchType] - priority[b.matchType] || String(a.fileId ?? '').localeCompare(String(b.fileId ?? '')) || (a.unit ?? 0) - (b.unit ?? 0));
    if (hits.length > 50 || (index.get(key)?.length ?? 0) === 100) limited = true;
    return { value, matches: hits.slice(0, 50) };
  });
  return { results, limited };
}
