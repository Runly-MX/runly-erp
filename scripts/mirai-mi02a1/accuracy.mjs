// Real-catalog discovery accuracy on labelled queries written independently of the vocabulary tables.
import { writeFileSync, readFileSync } from 'node:fs';
import { load, ctxFor } from './lib.mjs';
const { universal } = load();
const qs = JSON.parse(readFileSync(new URL('./queries.json', import.meta.url), 'utf8'));
const hit = (items, q) => items.findIndex(i => i.moduleKey === q.module && (!q.op || i.operation === q.op));
const k = { 1: 0, 3: 0, 5: 0 }; let pos = 0, neg = 0, negOk = 0, amb = 0, ambOk = 0; const misses = [];
for (const q of qs) {
  const r = universal.search(ctxFor('mcp'), { query: q.q, limit: 5 });
  if (q.kind === 'negative') { neg++; if (!r.items.length) negOk++; else misses.push({ q: q.q, issue: 'false-positive', got: r.items[0].capabilityId }); continue; }
  if (q.kind === 'ambiguous') { amb++; const mods = new Set(r.items.map(i => i.moduleKey)); if (mods.has(q.module) && mods.has(q.alsoModule)) ambOk++; else misses.push({ q: q.q, issue: 'ambiguity-not-surfaced', mods: [...mods] }); continue; }
  pos++; const i = hit(r.items, q);
  for (const n of [1, 3, 5]) if (i >= 0 && i < n) k[n]++;
  if (i < 0) misses.push({ q: q.q, issue: 'miss', expected: q.module, got: r.items.map(x => x.moduleKey).slice(0, 3) });
}
const out = { positives: pos, top1: +(k[1] / pos).toFixed(2), top3: +(k[3] / pos).toFixed(2), top5: +(k[5] / pos).toFixed(2), negatives: neg, negativeRejected: negOk, ambiguous: amb, ambiguitySurfaced: ambOk, misses };
const suffix = process.argv.includes('--current') ? '-current' : '';
writeFileSync(new URL(`../../docs/mirai-3/evidence/mi02a1-accuracy${suffix}.json`, import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out, null, 1));
