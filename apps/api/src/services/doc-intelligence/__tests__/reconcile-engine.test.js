import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileTables } from '../reconcile-engine.js';
import { parseDecimal, formatDecimal } from '../decimal.js';
import { normalizeSerial } from '../serials.js';

const T = (rows) => ({ rows: rows.map((v, i) => ({ n: i + 1, v, ref: `r${i + 2}` })) });
const SER = [{ expected: 'serie', observed: 'serie', kind: 'serial' }];
const by = (r, s) => r.rows.filter((x) => x.status === s);

test('exact, case-only, missing, extra and empty keys; leading zeros and letters are never changed', () => {
  const r = reconcileTables(T([{ serie: '00123' }, { serie: 'ab-77' }, { serie: 'ZZ9' }, { serie: '' }]), T([{ serie: '00123' }, { serie: 'AB-77' }, { serie: '123' }]), { keys: SER });
  assert.deepEqual([r.rows[0].status, r.rows[1].status, r.rows[2].status, r.rows[3].status], ['exact', 'normalized', 'missing', 'ambiguous']);
  assert.equal(by(r, 'extra')[0].key[0], '123'); // 123 is NOT 00123
  assert.equal(normalizeSerial('AB-12'), 'AB-12'); assert.notEqual(normalizeSerial('AB-12'), normalizeSerial('AB12'));
});

test('look-alike and one-edit serials are candidates for review, never matches', () => {
  const r = reconcileTables(T([{ serie: 'SN0O1' }, { serie: 'ABC123' }]), T([{ serie: 'SNOO1' }, { serie: 'ABC124' }]), { keys: SER });
  assert.equal(r.summary.exact + r.summary.normalized, 0);
  assert.deepEqual(by(r, 'missing').map((x) => x.candidates[0].reason), ['lookalike', 'one-edit']);
  assert.ok(r.rows.every((x) => !x.candidates || x.candidates.every((c) => c.status === 'pending_review')));
});

test('duplicates stay as evidence on both sides; dedupe is explicit and still reports them', () => {
  const e = T([{ serie: 'A1' }, { serie: 'A1' }, { serie: 'B2' }]), o = T([{ serie: 'A1' }, { serie: 'B2' }, { serie: 'B2' }]);
  const r = reconcileTables(e, o, { keys: SER });
  assert.equal(r.rows.length, 3); assert.equal(r.summary.duplicate, 3);
  assert.deepEqual(r.rows.map((x) => x.observed.length), [1, 1, 2]); // every source row is still there
  const d = reconcileTables(e, o, { keys: SER, dedupe: true });
  assert.equal(d.rows.length, 3); assert.deepEqual(d.rows.map((x) => x.status), ['exact', 'duplicate', 'exact']);
  assert.ok(d.rows[0].flags.some((f) => f.startsWith('duplicates:')) && d.rows[1].duplicateOf === 1);
});

test('units and currencies are never mixed; totals are per unit and per currency; decimals are exact', () => {
  const props = [{ expected: 'u', observed: 'u', kind: 'unit' }, { expected: 'q', observed: 'q', kind: 'quantity' }, { expected: 'm', observed: 'm', kind: 'currency' }, { expected: 'imp', observed: 'imp', kind: 'amount' }];
  const key = [{ expected: 'k', observed: 'k', kind: 'text' }];
  const e = T([{ k: 'a', u: 'pza', q: '10', m: 'MXN', imp: '1,000.10' }, { k: 'b', u: 'm', q: '5', m: 'USD', imp: '20' }, { k: 'c', u: 'caja', q: '2', m: 'MXN', imp: '0.30' }]);
  const o = T([{ k: 'a', u: 'pza', q: '10.0', m: 'MXN', imp: '1000.10' }, { k: 'b', u: 'pza', q: '5', m: 'MXN', imp: '20' }, { k: 'c', u: 'caja', q: '3', m: 'MXN', imp: '0.1' }]);
  const r = reconcileTables(e, o, { keys: key, properties: props });
  assert.equal(r.rows[0].status, 'normalized'); // same value, different text: still reported
  assert.deepEqual(r.rows[1].diffs.map((d) => d.kind + (d.reason ? `:${d.reason}` : '')).sort(), ['currency', 'not_comparable:currency_mismatch', 'not_comparable:unit_mismatch', 'unit']);
  assert.equal(r.rows[2].diffs.find((d) => d.kind === 'quantity').delta, '1');
  assert.deepEqual(Object.keys(r.summary.totalsByUnit).sort(), ['caja', 'm', 'pza']);
  assert.equal(r.summary.totalsByCurrency.MXN.expected, '1000.40'); assert.equal(r.summary.totalsByCurrency.USD.expected, '20');
  assert.equal(formatDecimal(parseDecimal('0.1')), '0.1'); assert.equal(parseDecimal('abc'), null);
});

test('tolerance applies only when explicit and stays visible; model equivalence is user supplied and reported', () => {
  const key = [{ expected: 'k', observed: 'k' }];
  const e = T([{ k: 'a', p: '100.00', mod: 'Latitude 5420' }]), o = T([{ k: 'a', p: '100.50', mod: 'Dell Lat 5420' }]);
  const props = (tol) => [{ expected: 'p', observed: 'p', kind: 'price', tolerance: tol }, { expected: 'mod', observed: 'mod', kind: 'model' }];
  assert.equal(reconcileTables(e, o, { keys: key, properties: props() }).rows[0].status, 'difference');
  const r = reconcileTables(e, o, { keys: key, properties: props({ abs: '0.50' }), equivalences: [['Latitude 5420', 'Dell Lat 5420']] });
  assert.equal(r.rows[0].status, 'normalized'); assert.equal(r.rows[0].diffs.filter((d) => d.accepted).length, 2);
  assert.deepEqual(r.rules.equivalences, [['Latitude 5420', 'Dell Lat 5420']]); assert.deepEqual(r.rules.properties[0].tolerance, { abs: '0.50' });
});

test('limits are enforced and no model call is involved for thousands of rows', () => {
  const big = T(Array.from({ length: 5000 }, (_, i) => ({ serie: `SN${String(i).padStart(6, '0')}` })));
  const t0 = performance.now(), r = reconcileTables(big, T(big.rows.slice(100).map((x) => x.v)), { keys: SER });
  assert.equal(r.summary.missing, 100); assert.ok(performance.now() - t0 < 3000);
  assert.throws(() => reconcileTables(T(Array.from({ length: 10001 }, () => ({ serie: 'x' }))), T([]), { keys: SER }), /10000/);
});
