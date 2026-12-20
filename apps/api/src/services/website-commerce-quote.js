// W6 quote: the one server-side computation of a cart (cart page, checkout and admin use it). The client sends ids, quantities,
// a coupon code, a shipping choice and, optionally, the unit prices it displayed; everything else is read here.
// Prices: catalog price, the variant's own price unless it inherits (risk 1), then the shared Catalog price rules (same engine as POS).
import { priceCart } from '@runly/local-identity'
import { createCatalogPriceRules } from '../routes/catalog/catalog-price-rules.js'
import { committedQuota } from '../routes/pos/pos-quota-service.js'
import { WebsiteServiceError } from '../routes/website/service-helpers.js'

export const MAX_LINES = 50
export const MAX_QTY = 99
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const fail = (message, status = 400, code = 'validation_failed') => new WebsiteServiceError(message, status, code)
export const cents = (value) => Math.round(Number(value) * 100)
export const money = (c) => Math.round(c) / 100
export const variantLabelOf = (v) => Object.values(v?.option_values ?? {}).filter((x) => typeof x === 'string' && x).join(' / ') || v?.sku || null

/** Normalizes untrusted cart input; throws on structure, never on business state (those become line issues). */
export function parseCartInput(body = {}) {
  const raw = Array.isArray(body.items) ? body.items : Array.isArray(body.lines) ? body.lines : null
  if (!raw?.length) throw fail('El carrito está vacío.')
  if (raw.length > MAX_LINES) throw fail(`El carrito admite hasta ${MAX_LINES} productos distintos.`)
  const merged = new Map()
  for (const item of raw) {
    const productId = String(item?.productId ?? ''), variantId = item?.variantId ? String(item.variantId) : null
    const qty = Number(item?.qty ?? item?.quantity)
    if (!UUID.test(productId) || (variantId && !UUID.test(variantId))) throw fail('Producto no válido en el carrito.')
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw fail(`Cada producto admite de 1 a ${MAX_QTY} piezas.`)
    const key = `${productId}:${variantId ?? ''}`
    const expected = item?.expectedUnitPrice ?? item?.price
    const prev = merged.get(key)
    merged.set(key, { productId, variantId, qty: Math.min(MAX_QTY, (prev?.qty ?? 0) + qty), expectedUnitPrice: Number.isFinite(Number(expected)) ? Number(expected) : prev?.expectedUnitPrice ?? null })
  }
  const couponCode = typeof body.couponCode === 'string' && body.couponCode.trim() ? body.couponCode.trim().toUpperCase().slice(0, 40) : null
  const shippingMethodId = UUID.test(String(body.shippingMethodId ?? '')) ? String(body.shippingMethodId) : null
  return { lines: [...merged.values()], couponCode, shippingMethodId }
}

export function createWebsiteCommerceQuote({ prisma, priceRules = createCatalogPriceRules({ prisma }) }) {
  // Free stock of an item where the site sells from: outlet balance minus terminal quotas, delegations and layaways; or the unallocated balance.
  async function freeStock(db, { companyId, outletId, productId, variantId }) {
    const balance = await db.catalogStockBalance.findFirst({ where: { companyId, productId, variantId: variantId ?? null, outletId: outletId ?? null } })
    const onHand = Number(balance?.quantity ?? 0)
    return outletId ? onHand - Number(await committedQuota(db, companyId, outletId, productId, variantId)) : onHand
  }

  async function couponFor(db, site, code, subtotalCents, now) {
    if (!code) return null
    const coupon = await db.websiteCoupon.findFirst({ where: { siteId: site.id, companyId: site.companyId, code } })
    const reject = (reason) => ({ code, valid: false, reason, discountCents: 0 })
    if (!coupon || !coupon.active) return reject('El cupón no existe o no está activo.')
    if (coupon.validFrom && now < coupon.validFrom) return reject('El cupón todavía no está vigente.')
    if (coupon.validTo && now >= coupon.validTo) return reject('El cupón ya venció.')
    if (coupon.maxRedemptions != null && coupon.redeemedCount >= coupon.maxRedemptions) return reject('El cupón ya alcanzó su límite de usos.')
    if (subtotalCents < cents(coupon.minSubtotal)) return reject(`El cupón requiere una compra mínima de ${money(cents(coupon.minSubtotal)).toFixed(2)}.`)
    const value = Number(coupon.value)
    const discountCents = Math.min(subtotalCents, coupon.kind === 'percent' ? Math.round(subtotalCents * value / 100) : cents(value))
    return { id: coupon.id, code, valid: true, reason: null, kind: coupon.kind, value, discountCents }
  }

  async function shippingFor(db, site, methodId, afterDiscountCents) {
    const methods = await db.websiteShippingMethod.findMany({ where: { siteId: site.id, companyId: site.companyId, active: true }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] })
    const pickupEnabled = site.commerceSettings?.pickupEnabled !== false
    const available = methods.filter((m) => m.kind !== 'pickup' || pickupEnabled).map((m) => {
      const free = m.freeOver != null && afterDiscountCents >= cents(m.freeOver)
      return { id: m.id, name: m.name, description: m.description ?? null, kind: m.kind, outletId: m.outletId ?? null, priceCents: free ? 0 : cents(m.price), freeOver: m.freeOver != null ? Number(m.freeOver) : null }
    })
    const chosen = methodId ? available.find((m) => m.id === methodId) ?? null : null
    return { available, chosen, required: available.length > 0 }
  }

  /**
   * site: { id, companyId, stockOutletId, commerceSettings }. Returns money as numbers with 2 decimals plus `issues`;
   * `payable` is false while any line, the coupon or the shipping choice needs the buyer's attention.
   */
  async function quote({ site, lines, couponCode = null, shippingMethodId = null, now = new Date(), db = prisma, checkStock = true }) {
    const productIds = [...new Set(lines.map((l) => l.productId))]
    const products = await db.$queryRaw`
      SELECT p.id::text, p.name, p.slug, p.price, p.currency, p.product_type, p.track_stock, p.category_id::text AS category_id, p.brand
      FROM catalog_product p
      WHERE p.id = ANY(${productIds}::uuid[]) AND p.company_id = ${site.companyId}::uuid AND p.enabled = true AND p.published = true
        AND COALESCE((SELECT l.included FROM website_catalog_product l WHERE l.company_id = p.company_id AND l.site_id = ${site.id}::uuid AND l.product_id = p.id),
          (SELECT s.catalog_mode = 'legacy_all' FROM website_site s WHERE s.id = ${site.id}::uuid AND s.company_id = p.company_id))`
    const productById = new Map(products.map((p) => [p.id, p]))
    const variantIds = lines.map((l) => l.variantId).filter(Boolean)
    const variants = variantIds.length ? await db.$queryRaw`
      SELECT v.id::text, v.product_id::text, v.price, v.price_inherited, v.option_values, v.sku
      FROM catalog_product_variant v WHERE v.id = ANY(${variantIds}::uuid[]) AND v.company_id = ${site.companyId}::uuid AND v.enabled = true` : []
    const variantById = new Map(variants.map((v) => [v.id, v]))

    const resolved = []
    const issues = []
    for (const line of lines) {
      const product = productById.get(line.productId)
      const base = { productId: line.productId, variantId: line.variantId, qty: line.qty, expectedUnitPrice: line.expectedUnitPrice ?? null, issues: [] }
      if (!product) { resolved.push({ ...base, unavailable: true, issues: [{ code: 'unavailable', message: 'Este producto ya no está disponible.' }] }); continue }
      let unitPrice = Number(product.price), variantLabel = null
      if (line.variantId) {
        const variant = variantById.get(line.variantId)
        if (!variant || variant.product_id !== product.id) { resolved.push({ ...base, name: product.name, unavailable: true, issues: [{ code: 'unavailable', message: 'La variante elegida ya no está disponible.' }] }); continue }
        if (!variant.price_inherited) unitPrice = Number(variant.price)
        variantLabel = variantLabelOf(variant)
      } else if (product.product_type === 'VARIABLE') {
        resolved.push({ ...base, name: product.name, unavailable: true, issues: [{ code: 'variant_required', message: 'Elige una variante de este producto.' }] }); continue
      }
      resolved.push({ ...base, name: product.name, slug: product.slug, variantLabel, currency: String(product.currency).toLowerCase(), catalogUnitCents: cents(unitPrice), trackStock: Boolean(product.track_stock), categoryId: product.category_id ?? undefined, brand: product.brand ?? undefined })
    }

    const priced = resolved.filter((l) => !l.unavailable)
    const currencies = [...new Set(priced.map((l) => l.currency))]
    if (currencies.length > 1) issues.push({ code: 'mixed_currency', message: 'Todos los productos del carrito deben usar la misma moneda.' })
    let ruleSetVersion = null
    if (priced.length) {
      const set = await priceRules.ruleSet(site.companyId, db)
      ruleSetVersion = set.version
      const out = priceCart(set, { at: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), outletId: site.stockOutletId ?? undefined },
        priced.map((l, i) => ({ lineId: String(i), productId: l.productId, categoryId: l.categoryId, brand: l.brand, quantity: String(l.qty), unitPrice: (l.catalogUnitCents / 100).toFixed(2) })))
      priced.forEach((l, i) => {
        const o = out.lines[i]
        l.unitCents = cents(o.unitPrice)
        l.discountCents = cents(o.discountAmount)
        l.appliedRuleIds = o.appliedRuleIds
        l.lineCents = l.unitCents * l.qty - l.discountCents
      })
    }

    for (const l of priced) {
      if (l.expectedUnitPrice == null) continue
      if (cents(l.expectedUnitPrice) !== l.unitCents) l.issues.push({ code: 'price_changed', message: `El precio cambió a ${money(l.unitCents).toFixed(2)}.`, previous: Number(l.expectedUnitPrice), current: money(l.unitCents) })
    }
    if (checkStock) {
      for (const l of priced) {
        if (!l.trackStock) { l.available = null; continue }
        const free = await freeStock(db, { companyId: site.companyId, outletId: site.stockOutletId ?? null, productId: l.productId, variantId: l.variantId })
        l.available = Math.max(0, Math.floor(free))
        if (free <= 0) l.issues.push({ code: 'out_of_stock', message: 'Agotado.' })
        else if (free < l.qty) l.issues.push({ code: 'insufficient_stock', message: Math.floor(free) === 1 ? 'Solo queda 1 pieza.' : `Solo quedan ${Math.floor(free)} piezas.`, available: Math.floor(free) })
      }
    }

    const subtotalCents = priced.reduce((sum, l) => sum + l.unitCents * l.qty, 0)
    const ruleDiscountCents = priced.reduce((sum, l) => sum + l.discountCents, 0)
    const coupon = await couponFor(db, site, couponCode, subtotalCents - ruleDiscountCents, now)
    if (coupon && !coupon.valid) issues.push({ code: 'coupon_invalid', message: coupon.reason })
    const couponCents = coupon?.valid ? coupon.discountCents : 0
    // The coupon discount is spread over lines in proportion to their totals (last line takes the rounding), so line totals always add up.
    let remaining = couponCents
    const base = subtotalCents - ruleDiscountCents
    priced.forEach((l, i) => {
      const share = i === priced.length - 1 ? remaining : (base > 0 ? Math.floor(couponCents * l.lineCents / base) : 0)
      const applied = Math.min(share, l.lineCents)
      l.couponCents = applied; remaining -= applied
      l.lineCents -= applied
    })
    const afterDiscountCents = base - couponCents
    const shipping = await shippingFor(db, site, shippingMethodId, afterDiscountCents)
    if (shippingMethodId && !shipping.chosen) issues.push({ code: 'shipping_invalid', message: 'El método de envío elegido ya no está disponible.' })
    const shippingCents = shipping.chosen?.priceCents ?? 0
    const totalCents = afterDiscountCents + shippingCents

    const outLines = resolved.map((l) => ({
      productId: l.productId, variantId: l.variantId, name: l.name ?? null, slug: l.slug ?? null, variantLabel: l.variantLabel ?? null, qty: l.qty,
      unitPrice: l.unitCents != null ? money(l.unitCents) : null, catalogUnitPrice: l.catalogUnitCents != null ? money(l.catalogUnitCents) : null,
      discount: l.unitCents != null ? money(l.discountCents + (l.couponCents ?? 0)) : 0, lineTotal: l.lineCents != null ? money(l.lineCents) : null,
      trackStock: l.trackStock ?? false, available: l.available ?? null, appliedRuleIds: l.appliedRuleIds ?? [], issues: l.issues,
    }))
    const lineIssues = outLines.some((l) => l.issues.length)
    return {
      currency: currencies[0] ?? null, lines: outLines,
      subtotal: money(subtotalCents), ruleDiscount: money(ruleDiscountCents), couponDiscount: money(couponCents), discount: money(ruleDiscountCents + couponCents),
      shipping: money(shippingCents), total: money(totalCents),
      coupon: coupon ? { code: coupon.code, valid: coupon.valid, reason: coupon.reason, id: coupon.id ?? null } : null,
      shippingMethods: shipping.available.map(({ priceCents, ...m }) => ({ ...m, price: money(priceCents) })),
      shippingMethod: shipping.chosen ? { id: shipping.chosen.id, name: shipping.chosen.name, kind: shipping.chosen.kind, outletId: shipping.chosen.outletId, price: money(shipping.chosen.priceCents) } : null,
      shippingRequired: shipping.required, ruleSetVersion, issues,
      payable: priced.length > 0 && !lineIssues && !issues.length && (!shipping.required || Boolean(shipping.chosen)),
      _internal: { priced, couponId: coupon?.valid ? coupon.id : null, totalCents, subtotalCents, discountCents: ruleDiscountCents + couponCents, shippingCents },
    }
  }

  return { quote, freeStock }
}

/** Drops the internal part before a quote leaves the server. */
export const publicQuote = ({ _internal, ...rest }) => rest
