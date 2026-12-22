// Filters a shopper can share or reload: ?category=anillos&q=oro&brand=X&sort=price-asc&page=2&stock=1&oferta=1. Values are validated
// here; the catalog API validates them again. Only keys the user changes are written back (history.replaceState).
export function readUrlFilters(search, { sorts } = {}) {
  const params = new URLSearchParams(search ?? ''), out = {}
  const category = params.get('category'), brand = params.get('brand'), q = params.get('q'), sort = params.get('sort'), page = Number.parseInt(params.get('page') ?? '', 10)
  if (category && /^[a-z0-9][a-z0-9-]{0,79}$/.test(category)) out.category = category
  if (brand && brand.length <= 120) out.brand = brand
  if (q) out.search = q.trim().slice(0, 100)
  if (sort && (sorts ?? []).some((s) => s.value === sort)) out.sort = sort
  if (Number.isInteger(page) && page > 1 && page <= 1000) out.page = page
  if (params.get('stock') === '1') out.inStock = true
  if (params.get('oferta') === '1') out.onSale = true
  return out
}
export function writeUrlFilters(search, query) {
  const params = new URLSearchParams(search ?? '')
  const set = (key, value) => { if (value) params.set(key, String(value)); else params.delete(key) }
  set('category', query.category); set('brand', query.brand); set('q', query.search); set('sort', query.sort)
  set('page', query.page > 1 ? query.page : ''); set('stock', query.inStock ? '1' : ''); set('oferta', query.onSale ? '1' : '')
  const out = params.toString()
  return out ? `?${out}` : ''
}

/** Results page of a search form: same-site paths only, so a query is never sent to another origin. */
export const searchAction = (value) => (typeof value === 'string' && /^\/(?!\/)[^?#\s]*$/.test(value.trim()) ? value.trim() : '/buscar')
