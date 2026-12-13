import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutReceipt, modelFromDeviceSnapshot, modelFromDeviceRefund, modelFromCashClose } from '../receipt-layout.js'
import { validateTemplate, layoutTemplate, starterTemplate, STARTER_DESIGNS, TEMPLATE_DOC_TYPES, exportTemplate, parseTemplateImport, newBlock } from '../receipt-template.js'

const line = (name, qty, price, total, tax, discount = '0') => ({ quantity: qty, discountAmount: discount, taxAmount: tax, totalAmount: total, snapshot: { name, sku: 'SKU-1', unitPrice: price, tax: { rate: '16.0000' } } })
const header = { businessName: 'Cafetería Ñandú', address: 'Av. Reforma 123', phone: '55 1234', taxId: 'XAXX010101000', outletName: 'Centro', terminalName: 'Caja 1', logoSha256: 'ab'.repeat(32) }
const sale = { saleId: 's1', folio: { text: 'LAB-C01-00000001' }, cashier: { name: 'Ana' }, currency: 'MXN', localTime: '2026-12-12 10:00', header, notice: 'Comprobante de venta. No es un CFDI.',
  presentation: { showLogo: true, showSku: false, showTaxBreakdown: false, showCashier: true, thanks: 'Gracias', promo: '2x1 martes', returnPolicy: '7 dias' },
  lines: [line('Café americano grande', '2', '14.00', '26.50', '3.66', '1.50'), line('Pan', '1', '9.00', '9.00', '1.24')], totals: { netBase: '30.60', taxAmount: '4.90', totalAmount: '35.50' },
  payments: [{ method: 'CASH', applied: '35.50', tendered: '50.00', change: '14.50' }] }
const refund = { refundId: 'r1', saleFolio: 'LAB-C01-00000001', folio: { text: 'LAB-C01-00000002' }, cashier: { name: 'Ana' }, currency: 'MXN', header, presentation: {}, reason: { label: 'Defecto' },
  lines: [{ ...line('Pan', '1', '9.00', '9.00', '1.24'), amount: '9.00' }], totals: { netBase: '7.76', taxAmount: '1.24', totalAmount: '9.00' }, payments: [{ method: 'CASH', amount: '9.00' }], notice: 'Devolucion.' }
const close = { sessionId: '01a24bea-0000', header, counted: '100.00', difference: '0.00', summary: { opening: '50.00', cashSales: '50.00', salesCount: 1, cashIn: '0.00', cashOut: '0.00', expected: '100.00', movements: 2 } }

test('the untouched classic design prints exactly what layout v1 printed', () => {
  const cases = [['SALE', modelFromDeviceSnapshot(sale)], ['SALE', modelFromDeviceSnapshot(sale, { copy: true, copyNote: 'Reimpresion' })], ['REFUND', modelFromDeviceRefund(refund)], ['CASH_CLOSE', modelFromCashClose(close)]]
  for (const [type, m] of cases) for (const cols of [32, 48]) assert.deepEqual(layoutTemplate(m, starterTemplate('clasico', type, cols === 32 ? 58 : 80), cols), layoutReceipt(m, cols), `${type}@${cols}`)
})

test('every starter design is valid for every document type and paper', () => {
  for (const d of Object.keys(STARTER_DESIGNS)) for (const t of TEMPLATE_DOC_TYPES) for (const p of [58, 80]) assert.deepEqual(validateTemplate(starterTemplate(d, t, p)).errors, [], `${d}/${t}/${p}`)
})

test('protected blocks cannot be removed, repeated or conditioned, and custom text cannot forge values', () => {
  const base = starterTemplate('clasico', 'SALE', 58)
  const codes = (body) => validateTemplate(body).errors.map((e) => e.code)
  assert.ok(codes({ ...base, blocks: base.blocks.filter((b) => b.type !== 'total') }).includes('REQUIRED_MISSING'))
  assert.ok(codes({ ...base, blocks: [...base.blocks, { id: 'folio-x', type: 'folio' }] }).includes('PROTECTED_REPEATED'))
  assert.ok(codes({ ...base, blocks: base.blocks.map((b) => (b.type === 'notice' ? { ...b, when: 'IS_COPY' } : b)) }).includes('PROTECTED_CONDITION'))
  for (const text of ['TOTAL $0.00', 'Pagado 1,234.50', 'Folio falso', 'hola\u0007', 'x'.repeat(161)]) assert.ok(codes({ ...base, blocks: [...base.blocks, { id: 't1', type: 'text', props: { text } }] }).some((c) => c.startsWith('TEXT_')), text)
  assert.ok(codes({ ...base, blocks: [...base.blocks, { id: 'h1', type: 'html', props: { html: '<script>' } }] }).includes('UNKNOWN_BLOCK'))
  assert.ok(codes({ ...base, blocks: [...base.blocks, { id: 'q1', type: 'qr', props: { content: 'https://x.example' } }] }).includes('PROP_INVALID'))
  assert.ok(codes({ ...base, blocks: [...base.blocks, { id: 'q2', type: 'qr', props: { url: 'https://x.example' } }] }).includes('UNKNOWN_PROP'))
  assert.ok(codes({ ...base, documentType: 'QUOTE' }).includes('DOC_TYPE_NOT_AVAILABLE'))
  assert.ok(codes({ ...base, escpos: '\x1b@' }).includes('UNKNOWN_FIELD'))
})

test('conditions, alignment, tall text and codes lay out from the snapshot only', () => {
  const body = { ...starterTemplate('moderno', 'SALE', 80) }
  body.blocks = [...body.blocks, { id: 'd1', type: 'text', props: { text: 'Ahorraste hoy', align: 'R' }, when: 'HAS_DISCOUNT' }, { id: 'c1', type: 'text', props: { text: 'Copia controlada' }, when: 'IS_COPY' }, { id: 'b1', type: 'barcode' }]
  const lines = layoutTemplate(modelFromDeviceSnapshot(sale), body, 48)
  assert.ok(lines.some((l) => l.t === `${' '.repeat(48 - 13)}Ahorraste hoy`))
  assert.ok(!lines.some((l) => l.t?.includes('Copia controlada')))
  assert.ok(lines.some((l) => l.b === 3 && l.t.includes('TOTAL MXN') && l.t.endsWith('$35.50')))
  assert.deepEqual(lines.filter((l) => l.code).map((l) => l.kind), ['QR', 'CODE128'])
})

test('import refuses foreign fields and starts from a validated body', () => {
  const body = starterTemplate('minimalista', 'SALE', 58)
  const file = exportTemplate({ name: 'Mi diseño', body })
  assert.equal(parseTemplateImport(file).ok, true)
  assert.equal(parseTemplateImport({ ...file, printer: '192.0.2.5:9100' }).errors[0].code, 'IMPORT_FIELDS')
  assert.equal(parseTemplateImport({ ...file, body: { ...body, blocks: [] } }).ok, false)
  assert.equal(newBlock('text', body.blocks).props.text, 'Texto')
})
