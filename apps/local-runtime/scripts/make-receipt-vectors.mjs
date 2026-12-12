// Receipt layout vectors (F02-D): fixtures laid out by the JS reference (packages/local-identity/src/receipt-layout.js).
// The Rust port (src-tauri/src/receipt.rs) must produce exactly the same lines (src-tauri/tests/receipt.rs).
// Run: node apps/local-runtime/scripts/make-receipt-vectors.mjs
import { writeFileSync } from 'node:fs'
import { layoutReceipt, modelFromDeviceSnapshot, modelFromCashClose, modelFromDeviceRefund } from '../../../packages/local-identity/src/receipt-layout.js'
import { layoutTemplate, starterTemplate, validateTemplate, STARTER_DESIGNS } from '../../../packages/local-identity/src/receipt-template.js'

const line = (name, qty, price, total, tax, rate = '16.0000', extra = {}) => ({ quantity: qty, discountAmount: extra.discount ?? '0', taxAmount: tax, totalAmount: total,
  snapshot: { name, variantLabel: extra.variant ?? null, sku: extra.sku ?? 'SKU-000001', unitPrice: price, tax: { rate, included: true } } })
const base = { saleId: '1cdb22ed-de28-4573-a16b-06379f1b8007', folio: { series: 'LAB-C01', number: 1, text: 'LAB-C01-00000001' }, cashier: { id: 'u1', name: 'Ana Lopez' }, currency: 'MXN',
  notice: 'Comprobante de venta. No es un CFDI.', payments: [{ method: 'CASH', applied: '43.00', tendered: '50.00', change: '7.00' }] }
const header = { businessName: 'Cafeteria La Ñandú', address: 'Av. Reforma 123, Col. Centro, CDMX', phone: '55 1234 5678', taxId: 'XAXX010101000', outletName: 'Sucursal Centro', terminalName: 'Caja 1', logoSha256: 'ab'.repeat(32) }
const v2 = (o) => ({ contract: 'runly.receipt-snapshot/v2', schemaVersion: 2, localTime: '2026-12-06 14:03', header, presentation: { showLogo: true, showSku: false, showTaxBreakdown: false, showCashier: true, thanks: '¡Gracias por su compra!' }, ...base, ...o })

const sales = {
  'v1-single': { contract: 'runly.receipt-snapshot/v1', ...base, lines: [line('Producto 3', '1', '43.00', '43.00', '5.93')], totals: { netBase: '37.07', taxAmount: '5.93', totalAmount: '43.00' }, payments: [{ method: 'CASH', applied: '43.00', tendered: '43.00', change: '0.00' }] },
  'v2-full': v2({ presentation: { showLogo: true, showSku: true, showTaxBreakdown: true, showCashier: true, thanks: '¡Gracias por su compra!', promo: '2x1 en postres los martes', returnPolicy: 'Cambios dentro de 7 dias con este comprobante.' },
    lines: [line('Café americano grande con leche deslactosada extra caliente', '2', '14.00', '26.50', '3.66', '16.0000', { variant: 'Grande', sku: 'SKU-000004', discount: '1.50' }), line('Libro de cocina mexicana', '1', '1234567.00', '1234567.00', '0.00', '0.0000', { sku: 'LIB-1' })],
    totals: { netBase: '1234589.84', taxAmount: '3.66', totalAmount: '1234593.50' }, payments: [{ method: 'CASH', applied: '1234593.50', tendered: '1234600.00', change: '6.50' }] }),
  'v2-mixed-tax': v2({ presentation: { showTaxBreakdown: true }, lines: [line('Refresco', '3', '20.00', '60.00', '8.28'), line('Pan dulce', '2', '9.00', '18.00', '1.33', '8.0000'), line('Agua', '1', '12.00', '12.00', '0.00', '0.0000')],
    totals: { netBase: '80.39', taxAmount: '9.61', totalAmount: '90.00' }, payments: [{ method: 'CASH', applied: '90.00', tendered: '100.00', change: '10.00' }] }),
  'v2-many': v2({ lines: Array.from({ length: 40 }, (_, i) => line(`Producto ${i + 1}`, String((i % 3) + 1), '10.00', `${((i % 3) + 1) * 10}.00`, '1.38')), totals: { netBase: '700.00', taxAmount: '55.20', totalAmount: '800.00' }, payments: [{ method: 'CASH', applied: '800.00', tendered: '1000.00', change: '200.00' }] }),
  'v2-special': v2({ header: { ...header, businessName: 'Tienda <b>"Ñ"</b> & Cía\u202e\u0007', address: null, phone: null, taxId: null, logoSha256: null },
    lines: [line('Ⓡ Señal™ — piñata ÁÉÍÓÚ üñ ¿qué? <script>', '1', '99.90', '99.90', '13.78', '16.0000', { variant: 'Rojo/Azul' }), line('SUPERCALIFRAGILISTICOESPIALIDOSOSUPERCALIFRAGILISTICO', '1', '0.10', '0.10', '0.01')],
    totals: { netBase: '86.21', taxAmount: '13.79', totalAmount: '100.00' }, payments: [{ method: 'CASH', applied: '100.00', tendered: '100.00', change: '0.00' }] }),
}
const close = (o) => ({ contract: 'runly.cash-close/v2', sessionId: '01a24bea-0000-7000-8000-000000000123', currency: 'MXN', counted: '1653.00', difference: '-10.00', countedBy: 'u1', closedBy: 'u1', approvedBy: null, reason: 'Faltante en arqueo',
  summary: { opening: '500.00', cashSales: '1113.00', salesCount: 67, cashIn: '100.00', cashOut: '50.00', correctionsIn: '0.00', correctionsOut: '0.00', expected: '1663.00', movements: 70 }, ...o })
const closes = {
  'close-v2': close({ header, openedBy: 'u1', openedLocal: '2026-12-06 08:00', closedLocal: '2026-12-06 21:15', names: { u1: 'Ana Lopez', s1: 'Sara Supervisora' }, approvedBy: 's1', summary: { ...close({}).summary, correctionsIn: '20.00', correctionsOut: '5.00' } }),
  'close-v1': { ...close({}), contract: 'runly.cash-close/v1' },
  'close-v2-refunds': close({ header, names: { u1: 'Ana Lopez' }, summary: { ...close({}).summary, refundsOut: '43.00', refundsCount: 2, expected: '1620.00' }, counted: '1620.00', difference: '0.00', reason: null }),
}
const refunds = {
  'refund-partial': { contract: 'runly.refund-snapshot/v1', refundId: '01a24bea-0000-7000-8000-0000000000aa', saleId: base.saleId, saleFolio: 'LAB-C01-00000001', folio: { series: 'LAB-C01', number: 7, text: 'LAB-C01-00000007' },
    cashier: { id: 'u1', name: 'Ana Lopez' }, approver: { id: 's1', name: 'Sara Supervisora' }, currency: 'MXN', localTime: '2026-12-07 10:15', header, presentation: { showTaxBreakdown: true },
    reason: { code: 'DEFECT', label: 'Defecto', text: 'No enciende' }, lines: [{ ...line('Refresco', '1', '20.00', '20.00', '2.76'), amount: '20.00', taxAmount: '2.76', netBase: '17.24', disposition: 'DAMAGED' }],
    totals: { netBase: '17.24', taxAmount: '2.76', totalAmount: '20.00' }, payments: [{ method: 'CASH', amount: '20.00' }], notice: 'Comprobante de devolucion. No es un CFDI ni una nota de credito fiscal.' },
  'refund-no-approver': { contract: 'runly.refund-snapshot/v1', refundId: '01a24bea-0000-7000-8000-0000000000ab', saleId: base.saleId, saleFolio: 'LAB-C01-00000002', folio: { series: 'LAB-C01', number: 8, text: 'LAB-C01-00000008' },
    cashier: { id: 'u1', name: null }, approver: null, currency: 'MXN', header: { ...header, logoSha256: null }, reason: { code: 'OTHER', label: 'Otro motivo documentado' },
    lines: [line('Pan dulce', '2', '9.00', '18.00', '1.33', '8.0000'), line('Café americano grande con leche deslactosada', '1', '14.00', '12.50', '1.72')].map((l) => ({ ...l, amount: l.totalAmount, taxAmount: l.taxAmount, netBase: '0' })),
    totals: { netBase: '27.45', taxAmount: '3.05', totalAmount: '30.50' }, payments: [{ method: 'CASH', amount: '30.50' }], notice: 'Comprobante de devolucion. No es un CFDI ni una nota de credito fiscal.' },
}

const vectors = []
for (const [name, snapshot] of Object.entries(sales)) for (const columns of [32, 42, 48]) for (const copy of name === 'v2-full' ? [false, true] : [false]) {
  const opts = { copy, copyNote: copy ? 'Reimpresion 2026-12-06 15:00 por Ana' : null, localTime: '2026-12-06 13:59' }
  vectors.push({ name, kind: 'SALE', columns, opts, snapshot, lines: layoutReceipt(modelFromDeviceSnapshot(snapshot, opts), columns) })
}
for (const [name, snapshot] of Object.entries(closes)) for (const columns of [32, 48]) {
  const opts = { copy: false, copyNote: null, syncLabel: 'Pendiente de sincronizar' }
  vectors.push({ name, kind: 'CASH_CLOSE', columns, opts, snapshot, lines: layoutReceipt(modelFromCashClose(snapshot, opts), columns) })
}
for (const [name, snapshot] of Object.entries(refunds)) for (const columns of [32, 48]) for (const copy of [false, true]) {
  const opts = { copy, copyNote: copy ? 'Reimpresion por Ana' : null, localTime: '2026-12-07 10:14' }
  vectors.push({ name, kind: 'REFUND', columns, opts, snapshot, lines: layoutReceipt(modelFromDeviceRefund(snapshot, opts), columns) })
}
writeFileSync(new URL('../src-tauri/tests/receipt_vectors.json', import.meta.url), `${JSON.stringify(vectors, null, 1)}\n`)
console.log(`${vectors.length} receipt vectors`)

// F05-B: template vectors (src-tauri/tests/receipt_template.rs): every starter design per document, custom blocks with
// conditions, alignment, sizes and codes, and validation verdicts the Rust validator must reproduce.
const custom = (type) => {
  const b = starterTemplate('detallado', type, 80)
  b.blocks.push({ id: 'x1', type: 'text', props: { text: 'Ahorraste hoy', align: 'R', size: 'T', bold: true }, when: 'HAS_DISCOUNT' }, { id: 'x2', type: 'text', props: { text: 'Ejemplar controlado', align: 'L' }, when: 'IS_COPY' },
    { id: 'x3', type: 'qr', props: { content: 'DOCUMENT_ID' } }, { id: 'x4', type: 'spacer', props: { lines: 2 } }, { id: 'x5', type: 'separator', props: { char: '*' } }, { id: 'x6', type: 'text', props: { text: 'Síguenos @cafeteria · ¡Vuelve pronto!' }, when: 'CASH_PAYMENT' })
  return b
}
const docs = [...Object.entries(sales).map(([n, s]) => ['SALE', n, s, modelFromDeviceSnapshot]), ...Object.entries(refunds).map(([n, s]) => ['REFUND', n, s, modelFromDeviceRefund]), ...Object.entries(closes).map(([n, s]) => ['CASH_CLOSE', n, s, modelFromCashClose])]
const tvectors = []
for (const [kind, name, snapshot, model] of docs) for (const columns of [32, 48]) for (const copy of [false, true]) {
  const opts = { copy, copyNote: copy ? 'Reimpresion por Ana' : null, localTime: '2026-12-12 09:00', syncLabel: kind === 'CASH_CLOSE' ? 'Pendiente de sincronizar' : null }
  const bodies = [...Object.keys(STARTER_DESIGNS).map((d) => [d, starterTemplate(d, kind, columns === 32 ? 58 : 80)]), ...(kind === 'CASH_CLOSE' ? [] : [['custom', custom(kind)]])]
  for (const [design, template] of bodies) if (!validateTemplate(template).ok) throw new Error(`invalid ${design}`); else tvectors.push({ name: `${name}/${design}`, kind, columns, opts, snapshot, template, lines: layoutTemplate(model(snapshot, opts), template, columns) })
}
const tb = starterTemplate('clasico', 'SALE', 58)
const bad = {
  'missing-total': { ...tb, blocks: tb.blocks.filter((b) => b.type !== 'total') },
  'repeated-folio': { ...tb, blocks: [...tb.blocks, { id: 'f2', type: 'folio' }] },
  'conditioned-notice': { ...tb, blocks: tb.blocks.map((b) => (b.type === 'notice' ? { ...b, when: 'IS_COPY' } : b)) },
  'unknown-block': { ...tb, blocks: [...tb.blocks, { id: 'h', type: 'html' }] },
  'unknown-prop': { ...tb, blocks: [...tb.blocks, { id: 'q', type: 'qr', props: { url: 'https://x.example' } }] },
  'bad-enum': { ...tb, blocks: [...tb.blocks, { id: 'q', type: 'qr', props: { content: 'URL' } }] },
  'forged-amount': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'Pagado 1,234.50' } }] },
  'forged-sign': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'Solo $ 5 hoy' } }] },
  'forged-label': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'Total pagado' } }] },
  'control-char': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'hola\u001b@' } }] },
  'long-text': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'x'.repeat(161) } }] },
  'empty-text': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text' }] },
  'escpos-field': { ...tb, escpos: '\u001b@' },
  'reserved-doc': { ...tb, documentType: 'QUOTE' },
  'bad-paper': { ...tb, paper: 72 },
  'dup-id': { ...tb, blocks: [...tb.blocks, { ...tb.blocks[0] }] },
  'block-not-for-doc': { ...starterTemplate('clasico', 'CASH_CLOSE', 58), blocks: [...starterTemplate('clasico', 'CASH_CLOSE', 58).blocks, { id: 'z', type: 'payments' }] },
  'spacer-range': { ...tb, blocks: [...tb.blocks, { id: 's', type: 'spacer', props: { lines: 9 } }] },
  'too-many': { ...tb, blocks: [...tb.blocks, ...Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, type: 'spacer' }))] },
  'ok-text-digits': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'Abierto de 9 a 18 h, tel. 55 1234' } }] },
  'ok-totalmente': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'Totalmente artesanal' } }] },
  // F05-B security: printer commands, NUL and bidi overrides never reach paper; a logo cannot point anywhere; a URL or
  // braces are literal text (nothing is fetched, nothing is substituted).
  'nul-char': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'a\u0000b' } }] },
  'gs-cut': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'corte\u001dV\u0000' } }] },
  'bidi-override': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'abc\u202edef' } }] },
  'logo-src': { ...tb, blocks: [...tb.blocks.filter((b) => b.type !== 'logo'), { id: 'l', type: 'logo', props: { src: 'https://x.example/logo.png' } }] },
  'ok-url-literal': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'Visitanos en tienda.example' } }] },
  'ok-braces-literal': { ...tb, blocks: [...tb.blocks, { id: 't', type: 'text', props: { text: 'Pide {{codigo}} en caja' } }] },
}
const validation = Object.entries(bad).map(([name, body]) => { const v = validateTemplate(body); return { name, body, ok: v.ok, codes: v.errors.map((e) => e.code) } })
writeFileSync(new URL('../src-tauri/tests/receipt_template_vectors.json', import.meta.url), `${JSON.stringify({ layout: tvectors, validation }, null, 1)}\n`)
console.log(`${tvectors.length} template vectors, ${validation.length} validation cases`)
