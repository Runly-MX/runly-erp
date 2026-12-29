import test from 'node:test'
import assert from 'node:assert/strict'
import { dayOrWeek, days, hours, keyLabel, rank, sumBy } from '../../analytics/chart-data.js'

const v = (r) => r.v

test('a day or an hour without sales is a zero, never a gap', () => {
  const d = days([{ key: '2026-02-28', v: '10.50' }, { key: '2026-03-02', v: '3' }], v, { from: '2026-02-27', to: '2026-03-02' })
  assert.deepEqual(d.map((p) => [p.key, p.value]), [['2026-02-27', 0], ['2026-02-28', 10.5], ['2026-03-01', 0], ['2026-03-02', 3]])
  assert.deepEqual(hours([{ key: '09', v: 2 }, { key: '11', v: 1 }], v).map((p) => [p.label, p.value]), [['09:00', 2], ['10:00', 0], ['11:00', 1]])
  assert.deepEqual(hours([], v), [])
})

test('a period longer than one page of days is drawn by week', () => {
  assert.equal(dayOrWeek({ from: '2026-01-01', to: '2026-07-19' }), 'day') // 200 days
  assert.equal(dayOrWeek({ from: '2026-01-01', to: '2026-07-20' }), 'week')
})

test('ranking keeps the ten largest and leaves out what has no figure', () => {
  const rows = [...Array.from({ length: 12 }, (_, i) => ({ key: `p${i}`, label: `P${i}`, v: String(i) })), { key: 'x', label: 'Sin costo', v: null }]
  const r = rank(rows, v)
  assert.equal(r.length, 10); assert.equal(r[0].value, 11); assert.equal(r.some((p) => p.key === 'x'), false)
})

test('amounts add up by reason, largest first; keys read as dates', () => {
  assert.deepEqual(sumBy([{ c: 'A', n: 1 }, { c: 'B', n: 5 }, { c: 'A', n: 2 }], (r) => r.c, (r) => r.n).map((p) => [p.label, p.value]), [['B', 5], ['A', 3]])
  assert.match(keyLabel('2026-12'), /2026/); assert.equal(keyLabel('07'), '07:00'); assert.equal(keyLabel('Pan'), 'Pan')
})
