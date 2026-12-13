import { createHomeSources } from '../../apps/api/src/services/home-query/sources/index.js';
import { vocabularyOf } from '../../apps/api/src/services/home-query/index.js';
import { matchTerms } from '../../apps/api/src/services/home-query/inventory-terms.js';
import { parseQueries, directQuery, continueQuery } from '../../apps/desktop/src/lib/universal/query/grammar.js';
import { corpus, continuations } from './corpus.mjs';

export const catalog = [
  { filterKey: 'brandId', id: 'demo-cisco', label: 'Cisco' },
  { filterKey: 'categoryId', id: 'demo-switch', label: 'Switch' },
  { filterKey: 'categoryId', id: 'demo-computer', label: 'Computadora' },
  { filterKey: 'modelId', id: 'demo-model', label: 'Catalyst 9300' },
];

export function baseline() {
  const sources = createHomeSources({ prisma: {} }).map(vocabularyOf);
  const rows = corpus.map(c => {
    const readings = parseQueries(c.text, sources), plan = readings[0]?.plan ?? null;
    const module = plan?.module === c.expected.module && plan?.entity === c.expected.entity;
    const operation = plan?.op === c.expected.op;
    const semantics = module && operation && Object.entries(c.expected).every(([key,value]) =>
      key === 'filters' ? Object.entries(value).every(([k,v]) => plan.filters?.[k] === v) : plan[key] === value);
    const terms = plan?.module === 'runly.inventory' ? matchTerms(plan.terms ?? [], catalog) : null;
    const resolved = { ...plan?.filters, ...Object.fromEntries(Object.entries(terms?.filters ?? {}).map(([k,v]) => [k,v.id])) };
    const filtersCorrect = c.expectedFilters ? module && Object.entries(c.expectedFilters).every(([k,v]) => resolved[k] === v)
      && !(terms?.ambiguities.length || terms?.unmatched.length) : null;
    return { ...c, plan, readings: readings.length, module, operation, semantics,
      terms, filtersCorrect, clarification: readings.length > 1 || Boolean(terms?.ambiguities.length || terms?.unmatched.length),
      direct: Boolean(directQuery(c.text, sources)) };
  });
  const previous = { v: 1, module: 'runly.inventory', entity: 'item', op: 'count', filters: { categoryId: 'demo-switch' } };
  const followups = continuations.map(c => ({ ...c, plan: continueQuery(c.text, previous, sources)?.plan ?? null }));
  const n = rows.length;
  return { methodology: 'Desired module/entity/op oracle, synthetic catalogs; parser and direct gate only. No database correctness or actual paid-call metric.',
    expressions: n + followups.length, independent: n, sources: sources.map(s => ({ module: s.module, entity: s.entity })),
    metrics: { moduleEntity: rows.filter(r => r.module).length, operation: rows.filter(r => r.operation).length,
      semanticShape: rows.filter(r => r.semantics).length, clarificationProxy: rows.filter(r => r.clarification).length,
      filterOracleCases: rows.filter(r => r.expectedFilters).length, filtersCorrect: rows.filter(r => r.filtersCorrect).length,
      directGateEligible: rows.filter(r => r.direct).length, directWrongModuleOrShape: rows.filter(r => r.direct && !r.semantics).length,
      continuationsParsed: followups.filter(r => r.plan).length, exactDatabaseResult: null, actualUnnecessaryAiCalls: null }, rows, followups };
}
if (process.argv[1]?.endsWith('baseline.mjs')) console.log(JSON.stringify(baseline(), null, 2));
