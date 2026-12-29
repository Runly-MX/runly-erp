import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { layoutReceipt, modelFromDeviceSnapshot, modelFromCashClose, modelFromDeviceRefund, modelFromServerDocument, receiptHtml, receiptText, receiptEscPos, groupAmount } from '../receipt-layout.js'

const vectors = JSON.parse(readFileSync(new URL('../../../../apps/local-runtime/src-tauri/tests/receipt_vectors.json', import.meta.url), 'utf8'))
const width = (s) => [...s].length

test('vectors are current: the JS reference still produces every pinned layout', () => {
  for (const v of vectors) {
    const model = v.kind === 'CASH_CLOSE' ? modelFromCashClose(v.snapshot, v.opts) : v.kind === 'REFUND' ? modelFromDeviceRefund(v.snapshot, v.opts) : modelFromDeviceSnapshot(v.snapshot, v.opts)
    assert.deepEqual(layoutReceipt(model, v.columns), v.lines, `${v.name}@${v.columns}`)
  }
})

test('no line exceeds the paper width and no control or bidi character survives', () => {
  for (const v of vectors) for (const l of v.lines.filter((x) => !x.logo)) {
    assert.ok(width(l.t) <= v.columns, `${v.name}@${v.columns}: "${l.t}"`)
    assert.ok(!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(l.t))
  }
})

test('every amount of the snapshot appears intact (grouped, never cut) at every width', () => {
  for (const v of vectors.filter((x) => x.kind === 'SALE')) {
    const text = v.lines.map((l) => l.t ?? '').join('\n'), s = v.snapshot
    for (const a of [s.totals.totalAmount, s.totals.netBase, s.payments[0].tendered, s.payments[0].change, ...s.lines.map((l) => l.totalAmount)]) assert.ok(text.includes(groupAmount(a)), `${v.name}@${v.columns} lost ${a}`)
    assert.ok(text.includes(s.folio.text), 'folio is printed whole')
  }
})

test('a copy is marked as such; the original is not', () => {
  const copy = vectors.find((v) => v.name === 'v2-full' && v.opts.copy), orig = vectors.find((v) => v.name === 'v2-full' && !v.opts.copy && v.columns === copy.columns)
  assert.ok(copy.lines.some((l) => l.t?.includes('*** COPIA ***')))
  assert.ok(!orig.lines.some((l) => l.t?.includes('COPIA')))
})

test('server documents: the new series folio is primary and the legacy number a labelled secondary reference', () => {
  const doc = { kind: 'SALE', header: { receiptNumber: 41, folioText: 'CTR-C01-00000007', companyName: 'Empresa', currency: 'MXN', issuedAt: '2026-12-06T20:03:00.000Z' }, lines: [], payments: [], totals: { subtotalAmount: '0.00', taxAmount: '0.00', totalAmount: '0.00', capturedAmount: '0.00', refundedAmount: '0.00', netPaidAmount: '0.00' }, notice: 'x' }
  const t = receiptText(layoutReceipt(modelFromServerDocument(doc), 32))
  assert.match(t, /Folio\s+CTR-C01-00000007/)
  assert.match(t, /Ref\. anterior\s+#41/)
  const legacy = receiptText(layoutReceipt(modelFromServerDocument({ ...doc, header: { ...doc.header, folioText: null } }), 32))
  assert.match(legacy, /Folio\s+#41/)
  assert.ok(!/Ref\. anterior/.test(legacy))
})

test('server documents show the time of the outlet; without a known zone they say UTC', () => {
  const at = (timezone) => modelFromServerDocument({ kind: 'SALE', header: { receiptNumber: 1, issuedAt: '2026-12-06T03:05:00.000Z', timezone }, lines: [], payments: [], totals: {} }).localTime
  assert.equal(at('America/Mexico_City'), '2026-12-05 21:05')
  assert.equal(at(undefined), '2026-12-06 03:05 UTC')
  assert.equal(at('Not/AZone'), '2026-12-06 03:05 UTC')
})

test('HTML escapes everything, carries a CSP and only accepts a PNG data URL for the logo', () => {
  const lines = [{ logo: 'x' }, { t: '<script>alert(1)</script>', b: 1 }]
  const h = receiptHtml(lines, { logoDataUrl: 'https://evil.example/x.png' })
  assert.ok(!h.includes('<script>alert') && h.includes('&lt;script&gt;') && !h.includes('evil.example') && h.includes("default-src 'none'"))
  assert.ok(receiptHtml(lines, { logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=' }).includes('<img alt="" src="data:image/png;base64,iVBORw0KGgo=">'))
})

test('ESC/POS reference bytes: init, bold toggles, ASCII only, feed and cut', () => {
  const b = receiptEscPos([{ t: 'Señal', b: 1 }, { t: 'ok', b: 0 }])
  assert.deepEqual([...b.slice(0, 5)], [0x1b, 0x40, 0x1b, 0x45, 1])
  assert.ok([...b].every((x) => x < 0x80))
  assert.deepEqual([...b.slice(-7)], [0x1b, 0x64, 4, 0x1d, 0x56, 0x42, 0])
})
