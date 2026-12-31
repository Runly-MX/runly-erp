// Texts and the "Ocultar" list of the relation suggestions (no React).
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`

export const invoicesText = (n) => count(n, 'factura', 'facturas')

export function reasonText({ code, count: n = 0 } = {}) {
  if (code === 'SHARED_ITEMS') return `Comparten ${count(n, 'inventario', 'inventarios')}`
  if (code === 'SAME_CASE') return 'Mismo expediente'
  if (code === 'SAME_SUPPLIER_TOTAL') return 'Mismo proveedor y total'
  if (code === 'MISSING_ITEMS') return n === 1 ? '1 inventario de la factura no tiene la orden' : `${n} inventarios de la factura no tienen la orden`
  return ''
}

export const takeText = (n) => (!n ? 'ningún inventario cambia' : n === 1 ? '1 inventario tomará la orden' : `${n} inventarios tomarán la orden`)

export function countsText({ invoicesWithoutOrder = 0, itemsWithoutOrder = 0 } = {}) {
  return [
    invoicesWithoutOrder && `${invoicesText(invoicesWithoutOrder)} sin orden`,
    itemsWithoutOrder && `${count(itemsWithoutOrder, 'inventario', 'inventarios')} con factura y sin orden`,
  ].filter(Boolean).join(' · ')
}

export function previewText(selected, { willTake = 0, keepOther = 0 } = {}) {
  return [invoicesText(selected), takeText(willTake), keepOther && `${keepOther} ${keepOther === 1 ? 'conserva' : 'conservan'} otra`].filter(Boolean).join(' · ')
}

// Hidden suggestions live in this browser only.
export const hiddenKey = (companyId) => `runly.purchases.relations.hidden${companyId ? `.${companyId}` : ''}`

export function readHidden(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key))
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

export function writeHidden(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* per-viewer convenience only */ }
}

export function splitHidden(suggestions = [], hidden = []) {
  const set = new Set(hidden)
  const visible = suggestions.filter((s) => !set.has(s.key))
  return { visible, hiddenCount: suggestions.length - visible.length }
}
