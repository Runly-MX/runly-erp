import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateTemplate, starterTemplate, exportTemplate, parseTemplateImport, layoutTemplate, TEMPLATE_LIMITS } from '../receipt-template.js'
import { modelFromDeviceSnapshot, receiptEscPos } from '../receipt-layout.js'

const base = starterTemplate('clasico', 'SALE', 80)
const withBlock = (b) => ({ ...base, blocks: [...base.blocks, b] })
const codes = (body) => validateTemplate(body).errors.map((e) => e.code)

// F05-B security: what a design may never carry to the paper or into another installation.
test('printer commands, control characters and forged values never pass the validator', () => {
  for (const text of ['\u001b@', 'a\u0000b', 'corte\u001dV', 'abc‮def', 'x\r\ny']) assert.ok(codes(withBlock({ id: 't', type: 'text', props: { text } })).includes('TEXT_CONTROL'), JSON.stringify(text))
  for (const text of ['TOTAL $0.00', 'Pagado 1,234.50', 'Cambio 10']) assert.ok(codes(withBlock({ id: 't', type: 'text', props: { text } })).length > 0, text)
  assert.ok(codes({ ...base, escpos: '\u001b@' }).length > 0, 'no raw ESC/POS field')
  assert.ok(codes(withBlock({ id: 'h', type: 'html' })).includes('UNKNOWN_BLOCK'))
  assert.ok(codes(withBlock({ id: 'l', type: 'logo', props: { src: 'https://x.example/l.png' } })).includes('UNKNOWN_PROP'), 'a logo never points to a URL')
  assert.ok(codes(withBlock({ id: 'q', type: 'qr', props: { content: 'https://x.example' } })).length > 0, 'QR content is a closed choice')
  assert.ok(codes(withBlock({ id: 't', type: 'text', props: { text: 'x'.repeat(TEMPLATE_LIMITS.text + 1) } })).includes('TEXT_TOO_LONG'))
  assert.ok(codes({ ...base, blocks: [...base.blocks, ...Array.from({ length: TEMPLATE_LIMITS.blocks }, (_, i) => ({ id: `s${i}`, type: 'spacer' }))] }).length > 0, 'block count bounded')
  assert.ok(codes({ ...base, documentType: 'QUOTE' }).length > 0, 'reserved document type')
})

test('literal text stays literal: no URL fetch, no variable substitution, amounts always from the sale', () => {
  const body = withBlock({ id: 't', type: 'text', props: { text: 'Pide {{total}} en tienda.example' } })
  assert.equal(validateTemplate(body).ok, true)
  const snap = { saleId: 's', folio: { text: 'A-1' }, currency: 'MXN', localTime: '2026-12-12 10:00', header: { businessName: 'Tienda' }, presentation: {}, cashier: { name: 'C' },
    lines: [{ quantity: '1', discountAmount: '0', taxAmount: '1.38', totalAmount: '10.00', snapshot: { name: 'P', unitPrice: '10.00', tax: { rate: '16.0000' } } }],
    totals: { netBase: '8.62', taxAmount: '1.38', totalAmount: '10.00' }, payments: [{ method: 'CASH', applied: '10.00', tendered: '10.00', change: '0.00' }], notice: 'Aviso' }
  const lines = layoutTemplate(modelFromDeviceSnapshot(snap), body, 48)
  const text = lines.map((l) => l.t ?? '').join('\n')
  assert.ok(text.includes('Pide {{total}} en tienda.example'), 'printed as written')
  assert.ok(/TOTAL.*10\.00/.test(text), 'the total comes from the snapshot')
  const bytes = receiptEscPos(lines, 48)
  assert.ok(!Buffer.from(bytes).includes(Buffer.from('{{total}}10')), 'nothing substituted')
})

test('import carries only name, description and a valid body; anything else is refused whole', () => {
  const file = exportTemplate({ name: 'Mostrador', description: '', body: base })
  assert.equal(parseTemplateImport(file).ok, true)
  for (const extra of [{ permissions: ['pos.receiptDesign.publish'] }, { printer: 'EPSON' }, { companyId: 'c' }, { host: '192.0.2.5' }, { token: 'x' }]) assert.equal(parseTemplateImport({ ...file, ...extra }).errors?.[0]?.code, 'IMPORT_FIELDS', Object.keys(extra)[0])
  for (const bad of [null, '{"format":', [], { ...file, format: 'other/v1' }]) assert.equal(parseTemplateImport(bad).ok, false, JSON.stringify(bad))
  assert.equal(parseTemplateImport({ ...file, body: { ...base, blocks: [...base.blocks, { id: 'h', type: 'html' }] } }).ok, false, 'body validated')
  assert.equal(parseTemplateImport({ ...file, name: 'x'.repeat(TEMPLATE_LIMITS.name + 1) }).ok, false, 'name bounded')
})
