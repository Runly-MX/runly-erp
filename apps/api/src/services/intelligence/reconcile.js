import { normalizeValue } from './structured.js';

function group(rows, fields, rules) {
  const map = new Map(), incomplete = [];
  for (const [index, row] of rows.entries()) {
    const values = fields.map(f => Object.hasOwn(row.values ?? {}, f) ? row.values[f] : undefined);
    if (values.some(v => v == null || v === '')) { incomplete.push(index); continue; }
    const key = JSON.stringify(values.map(v => normalizeValue(v, rules)));
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(index);
  }
  return { map, incomplete };
}
export function reconcileRows(expected, observed, { keys, properties = [], rules = {} }) {
  if (!keys?.length || keys.length > 8 || expected.length > 10000 || observed.length > 10000) throw Object.assign(new Error('Límites de conciliación excedidos.'), { status: 422 });
  const left = group(expected, keys.map(k => k.expected), rules), right = group(observed, keys.map(k => k.observed), rules);
  const rows = [], extras = [], duplicates = { expected: [], observed: [] };
  let resultBytes = 0;
  for (const [key, indices] of left.map) if (indices.length > 1) duplicates.expected.push({ key: JSON.parse(key), rows: indices.slice(0, 100), total: indices.length, indicesOmitted: indices.length > 100 });
  for (const [key, indices] of right.map) {
    if (indices.length > 1) duplicates.observed.push({ key: JSON.parse(key), rows: indices.slice(0, 100), total: indices.length, indicesOmitted: indices.length > 100 });
    if (!left.map.has(key)) for (const i of indices) extras.push({ index: i, values: observed[i].values, provenance: observed[i].provenance });
  }
  for (const [index, row] of expected.entries()) {
    const values = keys.map(k => Object.hasOwn(row.values ?? {}, k.expected) ? row.values[k.expected] : undefined);
    const incomplete = values.some(v => v == null || v === '');
    const key = JSON.stringify(values.map(v => normalizeValue(v, rules))), candidates = incomplete ? [] : right.map.get(key) ?? [];
    const differences = [];
    let propertyIncomplete = false;
    for (const i of candidates.slice(0, 50)) for (const p of properties) {
      const hasExpected = Object.hasOwn(row.values ?? {}, p.expected), hasObserved = Object.hasOwn(observed[i].values ?? {}, p.observed);
      const before = hasExpected ? row.values[p.expected] : undefined, actual = hasObserved ? observed[i].values[p.observed] : undefined;
      propertyIncomplete ||= !hasExpected || !hasObserved;
      if (differences.length < 20 && normalizeValue(before, rules) !== normalizeValue(actual, rules)) differences.push({ observedIndex: i, expectedField: p.expected, observedField: p.observed, expected: before ?? null, observed: actual ?? null });
    }
    const literal = candidates.slice(0, 50).some(i => keys.every(k => (row.rawValues ?? row.values)?.[k.expected] === (observed[i].rawValues ?? observed[i].values)?.[k.observed]));
    const duplicate = (left.map.get(key)?.length ?? 0) > 1 || candidates.length > 1;
    rows.push({ index, key: values, values: row.values, rawValues: row.rawValues ?? row.values, provenance: row.provenance,
      status: incomplete || propertyIncomplete ? 'incomplete' : !candidates.length ? 'missing' : differences.length ? 'discrepancy' : duplicate ? 'review_required' : literal ? 'exact' : 'normalized_exact',
      duplicate, observedCount: candidates.length, candidatesLimited: candidates.length > 50,
      observed: candidates.slice(0, 50).map(i => ({ index: i, provenance: observed[i].provenance })), differences });
    resultBytes += Buffer.byteLength(JSON.stringify(rows.at(-1)));
    if (resultBytes > 3 * 1024 * 1024) throw Object.assign(new Error('Resultado excesivo. Concila por lotes con expectedOffset/expectedLimit.'), { status: 413, code: 'result_limit' });
  }
  const counts = Object.fromEntries(['exact', 'normalized_exact', 'discrepancy', 'missing', 'incomplete', 'review_required'].map(s => [s, rows.filter(r => r.status === s).length]));
  return { rows, extras, duplicates, summary: { expectedTotal: expected.length, observedTotal: observed.length, uniqueExpected: left.map.size,
    ...counts, unexpected: extras.length, duplicateExpectedKeys: duplicates.expected.length, duplicateObservedKeys: duplicates.observed.length,
    incompleteObserved: right.incomplete.length }, rules, algorithmVersion: 'deterministic-1' };
}
