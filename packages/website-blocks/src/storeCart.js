// Browser cart for the store blocks. Lines hold display data only; the checkout endpoint re-derives price/name server side.
import { useEffect, useState } from 'react'
import { readAtlasConfig } from './catalogPublicClient.js'
import { startCheckout as startW6 } from './commercePublicClient.js'

const EVENT = 'runly-cart-change'
const keyFor = () => `runly-cart:${readAtlasConfig()?.siteId ?? 'site'}`

export function readCart() {
  try {
    const lines = JSON.parse(window.localStorage.getItem(keyFor()) ?? '[]')
    return Array.isArray(lines) ? lines.filter((l) => l?.productId && Number(l.qty) > 0) : []
  } catch { return [] }
}

function writeCart(lines) {
  try { window.localStorage.setItem(keyFor(), JSON.stringify(lines)) } catch { /* private mode: cart stays in memory only for this call */ }
  window.dispatchEvent(new Event(EVENT))
}

const same = (a, b) => a.productId === b.productId && (a.variantId ?? '') === (b.variantId ?? '')

export function addToCart(line, qty = 1) {
  const lines = readCart()
  const found = lines.find((l) => same(l, line))
  if (found) found.qty = Math.min(99, found.qty + qty)
  else lines.push({ productId: line.productId, variantId: line.variantId ?? '', name: line.name, slug: line.slug ?? '', price: Number(line.price) || 0, currency: line.currency ?? '', variantLabel: line.variantLabel ?? '', qty })
  writeCart(lines)
}

export function setQty(line, qty) {
  writeCart(readCart().map((l) => (same(l, line) ? { ...l, qty: Math.max(1, Math.min(99, qty)) } : l)))
}

export function removeLine(line) { writeCart(readCart().filter((l) => !same(l, line))) }
export function clearCart() { writeCart([]) }

export function useCartLines() {
  const [lines, setLines] = useState([])
  useEffect(() => {
    const sync = () => setLines(readCart())
    sync()
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', sync) }
  }, [])
  return lines
}

/** Replaces the browser cart (after merging with the signed-in customer's saved cart). Keeps display data it already had. */
export function replaceCart(next) {
  const known = readCart()
  writeCart(next.map((l) => ({ ...(known.find((k) => same(k, l)) ?? { name: '', slug: '', price: '', currency: '', variantLabel: '' }), productId: l.productId, variantId: l.variantId ?? '', qty: Math.max(1, Math.min(99, Number(l.qty) || 1)) })))
}

/** Stores the price the buyer has now seen, so the next quote does not flag it again. */
export function acceptPrices(quoteLines) {
  writeCart(readCart().map((l) => { const q = quoteLines.find((x) => same(x, l)); return q && q.unitPrice != null ? { ...l, price: q.unitPrice, name: q.name ?? l.name, currency: l.currency } : l }))
}

// Legacy entry (W4 cart): the W6 checkout revalidates on the server and keeps one idempotency key per attempt.
export const startCheckout = (lines) => startW6({ lines })
