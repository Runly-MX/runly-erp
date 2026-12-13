import { normalizeValue } from './structured.js';
import { evidenceQuality } from './evidence-quality.js';

export const tokens = text => String(text ?? '').match(/[\p{L}\p{N}][\p{L}\p{N}._/-]*/gu) ?? [];
const confusionKey = text => text.replace(/[O0]/g, '0').replace(/[I1]/g, '1').replace(/[S5]/g, '5').replace(/[B8]/g, '8');
export function findEvidence(terms, pages, { match = 'exact', rules = {}, approximate = false } = {}) {
  const index = new Map(), confusion = new Map(), truncatedKeys = new Set();
  let limited = false, evidenceCount = 0;
  if (match !== 'exact' && pages.reduce((n, p) => n + p.text.length, 0) * terms.length > 32 * 1024 * 1024) throw Object.assign(new Error('Acota la búsqueda de texto o utiliza coincidencia exacta.'), { code: 'comparison_budget', status: 422 });
  outer: for (const page of pages) {
    const reference = { ...page }; delete reference.text; delete reference.codes;
    for (const raw of new Set([...tokens(page.text), ...(page.codes ?? []).map(c => c.value)])) {
      const key = normalizeValue(raw, rules);
      if (index.size >= 50000 && !index.has(key) || evidenceCount >= 100000) { limited = true; break outer; }
      const evidence = { ...reference, rawValue: raw, validation: page.source === 'ocr' ? 'ocr-text-only' : page.source === 'metadata' ? 'metadata-only' : 'extracted-text-only' };
      const at = Math.max(0, page.text.indexOf(raw));
      evidence.snippet = page.text.slice(Math.max(0, at - 60), at + raw.length + 100);
      if (!index.has(key)) index.set(key, []);
      if (index.get(key).length < 100) { index.get(key).push(evidence); evidenceCount++; }
      else truncatedKeys.add(key);
      if (page.source === 'ocr') {
        const ckey = confusionKey(key);
        if (!confusion.has(ckey)) confusion.set(ckey, new Set());
        confusion.get(ckey).add(key);
      }
    }
  }
  const results = terms.map(value => {
    const key = normalizeValue(value, rules), hits = [];
    if (truncatedKeys.has(key)) limited = true;
    const add = evidence => { if (hits.length < 100) hits.push(evidence); else limited = true; };
    if (match === 'exact') {
      for (const e of index.get(key) ?? []) add({ ...e, matchType: e.rawValue === value ? 'exact' : 'normalized_exact' });
    } else if (match === 'contains') {
      for (const e of index.get(key) ?? []) add({ ...e, matchType: e.rawValue === value ? 'exact' : 'normalized_exact' });
      for (const [token, evidence] of index) if (token !== key && token.includes(key)) {
        if (truncatedKeys.has(token)) limited = true;
        for (const e of evidence) add({ ...e, matchType: 'partial' });
      }
    } else {
      for (const page of pages) {
        const text = normalizeValue(page.text, rules);
        const textTokens = match === 'fulltext' ? new Set(tokens(text)) : null;
        const found = match === 'phrase' ? text.includes(key) : tokens(key).every(t => textTokens.has(t));
        if (found) { const reference = { ...page }; delete reference.text; delete reference.codes; add({ ...reference, rawValue: value, matchType: match, validation: page.source === 'ocr' ? 'ocr-text-only' : page.source === 'metadata' ? 'metadata-only' : 'extracted-text-only' }); }
      }
    }
    if (approximate && key.length >= 4 && match === 'exact') {
      for (const candidate of confusion.get(confusionKey(key)) ?? []) {
        if (candidate === key || candidate.length !== key.length || [...candidate].filter((c, i) => c !== key[i]).length !== 1) continue;
        if (truncatedKeys.has(candidate)) limited = true;
        for (const e of index.get(candidate) ?? []) if (e.source === 'ocr') add({ ...e, matchType: 'approximate', reason: 'one_ocr_confusable_character' });
      }
    }
    // A stable bound is visible, never silently interpreted as exhaustion.
    const priority = { exact: 0, normalized_exact: 1, phrase: 2, fulltext: 3, partial: 4, approximate: 5 };
    hits.sort((a, b) => priority[a.matchType] - priority[b.matchType] || String(a.fileId ?? '').localeCompare(String(b.fileId ?? '')) || (a.unit ?? 0) - (b.unit ?? 0));
    if (hits.length > 50 || (index.get(key)?.length ?? 0) === 100) limited = true;
    const selected = []; let bytes = 0;
    for (const hit of hits.slice(0, 50)) {
      const size = Buffer.byteLength(JSON.stringify(hit));
      if (bytes + size > 24000) { limited = true; break; }
      selected.push(hit); bytes += size;
    }
    return { value, matches: selected, evidenceQuality: evidenceQuality(selected) };
  });
  return { results, limited };
}
