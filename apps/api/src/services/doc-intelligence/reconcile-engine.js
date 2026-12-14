// Deterministic table reconciliation. No model, no float arithmetic, no silent row loss.
//   expected / observed: { rows: [{ n, v: { column: text }, ref }] }  (text exactly as read; ref points to sheet/page/row)
//   keys: [{ expected, observed, kind: 'serial' | 'text', level }]    properties: [{ expected, observed, kind, tolerance }]
// Row statuses: exact | normalized | difference | missing | extra | duplicate | ambiguous. "candidates" are look-alike or one-edit
// serials found among the unmatched rows of the other side: review material, never a match.
import { parseDecimal, cmpDecimal, subDecimal, addDecimal, absDecimal, formatDecimal, ZERO } from './decimal.js';
import { normalizeSerial, createNearIndex } from './serials.js';

export const STATUSES = ['exact', 'normalized', 'difference', 'missing', 'extra', 'duplicate', 'ambiguous'];
export const LIMITS = Object.freeze({ rows: 10000, keys: 4, properties: 16 });
const fail = (message, status = 422) => { throw Object.assign(new Error(message), { status }); };
const text = (v) => (v == null ? '' : String(v));
const fold = (v) => text(v).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function keyOf(row, specs, side) {
  const raw = specs.map((k) => text(row.v?.[k[side]]));
  if (raw.some((r) => !r.trim())) return { raw, norm: null };
  return { raw, norm: JSON.stringify(specs.map((k, i) => (k.kind === 'serial' ? normalizeSerial(raw[i], k.level ?? 'case') : fold(raw[i])))) };
}
function group(rows, specs, side) {
  const map = new Map(), incomplete = [];
  rows.forEach((row, index) => { const k = keyOf(row, specs, side); if (k.norm == null) incomplete.push({ index, k }); else { const g = map.get(k.norm); if (g) g.push({ index, k }); else map.set(k.norm, [{ index, k }]); } });
  return { map, incomplete };
}

function equivIndex(groups = []) {
  const m = new Map();
  groups.forEach((g, i) => g.forEach((v) => m.set(fold(v), i)));
  return (a, b) => { const x = m.get(fold(a)), y = m.get(fold(b)); return x !== undefined && x === y; };
}
function within(delta, expected, tol) {
  if (!tol) return false;
  const d = absDecimal(delta);
  if (tol.abs != null) { const t = parseDecimal(tol.abs); if (t && cmpDecimal(d, t) <= 0) return true; }
  if (tol.pct != null) { const p = parseDecimal(tol.pct); if (p) { const lhs = { coef: d.coef * 100n, scale: d.scale }, rhs = { coef: absDecimal(expected).coef * p.coef, scale: expected.scale + p.scale }; if (cmpDecimal(lhs, rhs) <= 0) return true; } }
  return false;
}

export function reconcileTables(expected, observed, { keys, properties = [], equivalences = [], dedupe = false } = {}) {
  if (!Array.isArray(keys) || !keys.length || keys.length > LIMITS.keys) fail('Indica de 1 a 4 columnas clave.');
  if (properties.length > LIMITS.properties) fail('Demasiadas columnas a comparar.');
  if (expected.rows.length > LIMITS.rows || observed.rows.length > LIMITS.rows) fail(`Cada lado admite hasta ${LIMITS.rows} filas; compara por lotes.`, 413);
  const eq = equivIndex(equivalences), usedEquivalences = new Set();
  const unitProp = properties.find((p) => p.kind === 'unit'), curProp = properties.find((p) => p.kind === 'currency');
  const left = group(expected.rows, keys, 'expected'), right = group(observed.rows, keys, 'observed');
  const rows = [], matchedObserved = new Set();
  const totals = { quantity: new Map(), amount: new Map() };
  const addTotal = (bucket, label, side, value) => { const d = parseDecimal(value); if (!d) return; const m = bucket.get(label) ?? { expected: ZERO, observed: ZERO, expectedRows: 0, observedRows: 0 }; m[side] = addDecimal(m[side], d); m[`${side}Rows`]++; bucket.set(label, m); };

  function compare(er, orow) {
    const diffs = []; let normalizedOnly = false;
    const unitMismatch = unitProp && fold(er.v?.[unitProp.expected]) !== fold(orow.v?.[unitProp.observed]);
    const curMismatch = curProp && text(er.v?.[curProp.expected]).trim().toUpperCase() !== text(orow.v?.[curProp.observed]).trim().toUpperCase();
    for (const p of properties) {
      const a = er.v?.[p.expected], b = orow.v?.[p.observed], ra = text(a), rb = text(b);
      const kind = p.kind ?? 'text';
      if (kind === 'quantity' || kind === 'price' || kind === 'amount') {
        if (kind === 'quantity' && unitMismatch) { diffs.push({ field: p.expected, kind: 'not_comparable', reason: 'unit_mismatch', expected: ra, observed: rb }); continue; }
        if (kind !== 'quantity' && curMismatch) { diffs.push({ field: p.expected, kind: 'not_comparable', reason: 'currency_mismatch', expected: ra, observed: rb }); continue; }
        const x = parseDecimal(a), y = parseDecimal(b);
        if (!x || !y) { if (ra.trim() !== rb.trim()) diffs.push({ field: p.expected, kind: 'not_numeric', expected: ra, observed: rb }); continue; }
        if (cmpDecimal(x, y) === 0) { if (ra !== rb) normalizedOnly = true; continue; }
        const delta = subDecimal(y, x);
        if (within(delta, x, p.tolerance)) { normalizedOnly = true; diffs.push({ field: p.expected, kind, expected: ra, observed: rb, delta: formatDecimal(delta), withinTolerance: p.tolerance }); diffs.at(-1).accepted = true; continue; }
        diffs.push({ field: p.expected, kind, expected: ra, observed: rb, delta: formatDecimal(delta) });
      } else if (kind === 'unit') {
        if (fold(a) !== fold(b)) diffs.push({ field: p.expected, kind: 'unit', expected: ra, observed: rb }); else if (ra !== rb) normalizedOnly = true;
      } else if (kind === 'currency') {
        if (ra.trim().toUpperCase() !== rb.trim().toUpperCase()) diffs.push({ field: p.expected, kind: 'currency', expected: ra, observed: rb }); else if (ra !== rb) normalizedOnly = true;
      } else if (ra === rb) { /* identical */ } else if (fold(a) === fold(b)) normalizedOnly = true;
      else if (kind === 'model' && eq(a, b)) { usedEquivalences.add(fold(a)); usedEquivalences.add(fold(b)); diffs.push({ field: p.expected, kind: 'model', expected: ra, observed: rb, accepted: true, via: 'equivalence' }); }
      else diffs.push({ field: p.expected, kind: kind === 'model' ? 'model' : 'text', expected: ra, observed: rb });
    }
    return { diffs: diffs, real: diffs.filter((d) => !d.accepted), normalizedOnly: normalizedOnly || diffs.some((d) => d.accepted) };
  }

  for (const [index, er] of expected.rows.entries()) {
    const k = keyOf(er, keys, 'expected');
    const unit = unitProp ? text(er.v?.[unitProp.expected]).trim().toLowerCase() || '(sin unidad)' : '(sin unidad)', cur = curProp ? text(er.v?.[curProp.expected]).trim().toUpperCase() || '(sin moneda)' : '(sin moneda)';
    for (const p of properties) { if (p.kind === 'quantity') addTotal(totals.quantity, unit, 'expected', er.v?.[p.expected]); if (p.kind === 'amount') addTotal(totals.amount, cur, 'expected', er.v?.[p.expected]); }
    const base = { n: index + 1, key: k.raw, expected: { values: er.v, ref: er.ref ?? null, meta: er.meta }, observed: [], diffs: [], flags: [] };
    if (k.norm == null) { rows.push({ ...base, status: 'ambiguous', flags: ['empty_key'] }); continue; }
    const eg = left.map.get(k.norm), og = right.map.get(k.norm) ?? [];
    if (!og.length) { rows.push({ ...base, status: 'missing', flags: eg.length > 1 ? ['duplicate_expected'] : [] }); continue; }
    og.forEach((o) => matchedObserved.add(o.index));
    base.observed = og.map((o) => ({ values: observed.rows[o.index].v, ref: observed.rows[o.index].ref ?? null, meta: observed.rows[o.index].meta }));
    const dup = eg.length > 1 || og.length > 1;
    if (dup && !dedupe) { rows.push({ ...base, status: 'duplicate', flags: [eg.length > 1 ? 'duplicate_expected' : null, og.length > 1 ? 'duplicate_observed' : null, eg.length === og.length ? null : 'count_differs'].filter(Boolean), duplicateCount: { expected: eg.length, observed: og.length } }); continue; }
    if (dup && eg[0].index !== index) { rows.push({ ...base, status: 'duplicate', flags: ['deduplicated_into_first'], duplicateOf: eg[0].index + 1 }); continue; }
    const c = compare(er, observed.rows[og[0].index]);
    const flags = dup ? ['deduplicated', `duplicates:${eg.length}+${og.length}`] : [];
    rows.push({ ...base, diffs: c.diffs, flags, status: c.real.length ? 'difference' : c.normalizedOnly || k.raw.some((r, i) => r !== text(observed.rows[og[0].index].v?.[keys[i].observed])) ? 'normalized' : 'exact' });
  }
  for (const [index, o] of observed.rows.entries()) {
    const k = keyOf(o, keys, 'observed');
    const unit = unitProp ? text(o.v?.[unitProp.observed]).trim().toLowerCase() || '(sin unidad)' : '(sin unidad)', cur = curProp ? text(o.v?.[curProp.observed]).trim().toUpperCase() || '(sin moneda)' : '(sin moneda)';
    for (const p of properties) { if (p.kind === 'quantity') addTotal(totals.quantity, unit, 'observed', o.v?.[p.observed]); if (p.kind === 'amount') addTotal(totals.amount, cur, 'observed', o.v?.[p.observed]); }
    if (k.norm == null) { rows.push({ n: expected.rows.length + index + 1, key: k.raw, status: 'ambiguous', flags: ['empty_key', 'observed'], expected: null, observed: [{ values: o.v, ref: o.ref ?? null, meta: o.meta }], diffs: [] }); continue; }
    if (matchedObserved.has(index)) continue;
    rows.push({ n: expected.rows.length + index + 1, key: k.raw, status: 'extra', expected: null, observed: [{ values: o.v, ref: o.ref ?? null, meta: o.meta }], diffs: [], flags: (right.map.get(k.norm)?.length ?? 0) > 1 ? ['duplicate_observed'] : [] });
  }
  // Candidates for unmatched rows (look-alike or one-edit serials): review material only.
  const kind0 = keys[0].kind === 'serial' && keys.length === 1;
  if (kind0) {
    const norm = (r) => normalizeSerial(r.key[0], keys[0].level ?? 'case');
    const missing = rows.filter((r) => r.status === 'missing'), extras = rows.filter((r) => r.status === 'extra');
    const nearExtra = createNearIndex(extras, norm), nearMissing = createNearIndex(missing, norm);
    for (const r of missing) { const c = nearExtra(norm(r)); if (c.length) r.candidates = c.map(({ item, reason }) => ({ value: item.key[0], reason, ref: item.observed[0].ref, status: 'pending_review' })); }
    for (const r of extras) { const c = nearMissing(norm(r)); if (c.length) r.candidates = c.map(({ item, reason }) => ({ value: item.key[0], reason, ref: item.expected.ref, status: 'pending_review' })); }
  }
  const counts = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]));
  const bucket = (m) => Object.fromEntries([...m].map(([k, v]) => [k, { expected: formatDecimal(v.expected), observed: formatDecimal(v.observed), expectedRows: v.expectedRows, observedRows: v.observedRows, difference: formatDecimal(subDecimal(v.observed, v.expected)) }]));
  return { rows, summary: { expectedRows: expected.rows.length, observedRows: observed.rows.length, ...counts, withCandidates: rows.filter((r) => r.candidates?.length).length,
    differenceKinds: rows.flatMap((r) => r.diffs.filter((d) => !d.accepted).map((d) => d.kind)).reduce((a, k) => ({ ...a, [k]: (a[k] ?? 0) + 1 }), {}),
    totalsByUnit: bucket(totals.quantity), totalsByCurrency: bucket(totals.amount), note: 'Las cantidades se suman solo dentro de la misma unidad y los importes solo dentro de la misma moneda; no hay conversiones.' },
  rules: { keys: keys.map((k) => ({ expected: k.expected, observed: k.observed, kind: k.kind ?? 'text', level: k.kind === 'serial' ? (k.level ?? 'case') : 'fold' })), properties: properties.map((p) => ({ expected: p.expected, observed: p.observed, kind: p.kind ?? 'text', tolerance: p.tolerance ?? null })),
    equivalences: equivalences.filter((g) => g.some((v) => usedEquivalences.has(fold(v)))), equivalencesOffered: equivalences.length, dedupe }, algorithmVersion: 'doc-recon-1' };
}
