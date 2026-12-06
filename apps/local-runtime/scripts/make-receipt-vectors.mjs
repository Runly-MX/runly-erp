// Receipt layout vectors (F02-D): fixtures laid out by the JS reference (packages/local-identity/src/receipt-layout.js).
// The Rust port (src-tauri/src/receipt.rs) must produce exactly the same lines (src-tauri/tests/receipt.rs).
// Run: node apps/local-runtime/scripts/make-receipt-vectors.mjs
import { writeFileSync } from 'node:fs'
import { layoutReceipt, modelFromDeviceSnapshot, modelFromCashClose } from '../../../packages/local-identity/src/receipt-layout.js'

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
writeFileSync(new URL('../src-tauri/tests/receipt_vectors.json', import.meta.url), `${JSON.stringify(vectors, null, 1)}\n`)
console.log(`${vectors.length} receipt vectors`)
