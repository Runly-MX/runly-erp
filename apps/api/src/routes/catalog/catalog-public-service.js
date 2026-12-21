// apps/api/src/routes/catalog/catalog-public-service.js
import { createCatalogProductService } from './catalog-product-service.js'

// supabaseAdmin adds image_url (the storefront blocks render it): permanent
// for PUBLIC covers, short-lived signed for older private ones.
export function createCatalogPublicService({ prisma, supabaseAdmin = null }) {
  const selection=(parameter)=>`(${parameter}::uuid IS NULL OR EXISTS(SELECT 1 FROM website_site s WHERE s.id=${parameter}::uuid AND s.company_id=p.company_id AND s.enabled=true AND s.status='published' AND s.source_type<>'none' AND (NOT s.release_managed OR s.active_release_id IS NOT NULL) AND COALESCE((SELECT l.included FROM website_catalog_product l WHERE l.company_id=p.company_id AND l.site_id=s.id AND l.product_id=p.id),s.catalog_mode='legacy_all')))`
  const images = createCatalogProductService({ prisma, supabaseAdmin })
  // Editor preview (authenticated, W5): same shape and inclusion rules, without requiring the site to be published yet.
  const previewSelection=(parameter)=>`EXISTS(SELECT 1 FROM website_site s WHERE s.id=${parameter}::uuid AND s.company_id=p.company_id AND s.enabled=true AND COALESCE((SELECT l.included FROM website_catalog_product l WHERE l.company_id=p.company_id AND l.site_id=s.id AND l.product_id=p.id),s.catalog_mode='legacy_all'))`

  async function activeStore(companyId, siteId) {
    if (!siteId) return true // Historical company-only SDK consumers.
    const rows = await prisma.$queryRaw`
      SELECT s.id FROM website_site s
      LEFT JOIN website_release r ON r.id=s.active_release_id AND r.site_id=s.id AND r.company_id=s.company_id
      WHERE s.id=${siteId}::uuid AND s.company_id=${companyId}::uuid AND s.enabled=true
        AND s.status='published' AND s.source_type<>'none'
        AND CASE WHEN s.release_managed THEN r.manifest->'identity'->>'siteType' ELSE s.site_type END = 'ecommerce'
      LIMIT 1`
    return rows.length > 0
  }

  // Shopper-facing sort orders (W5). Only these fragments ever reach ORDER BY.
  const SORTS = {
    newest: 'p.created_at DESC',
    'price-asc': 'p.price ASC, p.created_at DESC',
    'price-desc': 'p.price DESC, p.created_at DESC',
    name: 'p.name ASC, p.created_at DESC',
  }
  // A product with enabled variants keeps its stock in the variants (the product row stays at 0): it is available when any
  // enabled variant has units. Same rule as the detail page and the checkout reservation (per-variant stock).
  const HAS_VARIANTS = 'EXISTS(SELECT 1 FROM catalog_product_variant v WHERE v.product_id=p.id AND v.company_id=p.company_id AND v.enabled=true)'
  const VARIANT_AVAILABLE = 'EXISTS(SELECT 1 FROM catalog_product_variant v WHERE v.product_id=p.id AND v.company_id=p.company_id AND v.enabled=true AND v.stock > 0)'
  // Variant summary for cards: count, option names and the real price range (inherited prices resolve to the product).
  const VARIANT_SUMMARY = `
    (SELECT COUNT(*)::int FROM catalog_product_variant v WHERE v.product_id=p.id AND v.company_id=p.company_id AND v.enabled=true) AS variant_count,
    (SELECT MIN(CASE WHEN v.price_inherited THEN p.price ELSE v.price END) FROM catalog_product_variant v WHERE v.product_id=p.id AND v.company_id=p.company_id AND v.enabled=true) AS price_min,
    (SELECT MAX(CASE WHEN v.price_inherited THEN p.price ELSE v.price END) FROM catalog_product_variant v WHERE v.product_id=p.id AND v.company_id=p.company_id AND v.enabled=true) AS price_max,
    (SELECT string_agg(o.name, ', ' ORDER BY o.position, o.name) FROM catalog_product_option o WHERE o.product_id=p.id AND o.company_id=p.company_id) AS option_names,
    ${VARIANT_AVAILABLE} AS variant_in_stock`

  // Secondary images: product `images` holds file ids; only enabled files of the same company resolve (resolveImageUrls).
  async function withGallery(rows, companyId) {
    const lists = rows.map((row) => (Array.isArray(row.images) ? row.images : []).filter((id) => typeof id === 'string' && id !== row.cover_asset_id).slice(0, 8))
    const ids = [...new Set(lists.flat())]
    const resolved = ids.length ? await images.resolveImageUrls(ids.map((id) => ({ cover_asset_id: id })), { companyId }) : []
    const urls = new Map(resolved.filter((r) => r.image_url).map((r) => [r.cover_asset_id, r.image_url]))
    return rows.map(({ images: _ids, ...row }, i) => ({ ...row, gallery: lists[i].map((id) => urls.get(id)).filter(Boolean) }))
  }

  // On sale: same rule as the storefront card (productScope): compare price above the selling price, which for a product
  // with variants is its lowest variant price (inherited prices resolve to the product).
  const ON_SALE = `p.compare_price IS NOT NULL AND p.compare_price > COALESCE((SELECT MIN(CASE WHEN v.price_inherited THEN p.price ELSE v.price END) FROM catalog_product_variant v WHERE v.product_id=p.id AND v.company_id=p.company_id AND v.enabled=true), p.price)`

  async function listPublicProducts({ companyId, siteId = null, categorySlug, search, brand, inStock = false, onSale = false, sort = 'newest', limit = 20, offset = 0, preview = false }) {
    if (preview ? !siteId : !await activeStore(companyId, siteId)) return { data: [], total: 0 }
    const safeLimit  = Math.min(Math.max(Number.parseInt(String(limit  ?? 20),  10) || 20,  1), 200)
    const safeOffset = Math.min(Math.max(Number.parseInt(String(offset ?? 0), 10) || 0, 0), 100000)
    const likeSearch = search ? `%${String(search).trim().slice(0, 100)}%` : null
    const catSlug    = categorySlug ?? null
    const brandName  = brand ? String(brand).trim().slice(0, 120) : null
    const order      = SORTS[sort] ?? SORTS.newest
    const filters = `p.company_id = $1::uuid
         AND p.enabled = true
         AND p.published = true
         AND ($2::text IS NULL OR c.slug = $2)
         AND ($3::text IS NULL OR atlas_unaccent(p.name) ILIKE atlas_unaccent($3))
         AND ($5::text IS NULL OR p.brand = $5)
         AND ($6::boolean IS NOT TRUE OR p.track_stock = false OR CASE WHEN ${HAS_VARIANTS} THEN ${VARIANT_AVAILABLE} ELSE p.stock > 0 END)
         AND ($7::boolean IS NOT TRUE OR (${ON_SALE}))
         AND ${(preview ? previewSelection : selection)('$4')}`

    const rows = await prisma.$queryRawUnsafe(
      `SELECT p.id, p.name, p.slug, p.description, p.product_type, p.brand,
              p.price, p.compare_price, p.currency,
              p.stock::float8 AS stock, p.track_stock, p.cover_asset_id, p.images,
              p.category_id, c.name AS category_name, c.slug AS category_slug, ${VARIANT_SUMMARY}
       FROM catalog_product p
       LEFT JOIN catalog_category c ON c.id = p.category_id AND c.company_id = p.company_id
       WHERE ${filters}
       ORDER BY ${order}
       LIMIT $8 OFFSET $9`,
      companyId, catSlug, likeSearch, siteId, brandName, inStock === true, onSale === true, safeLimit, safeOffset,
    )

    const [{ total }] = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::int AS total
       FROM catalog_product p
       LEFT JOIN catalog_category c ON c.id = p.category_id AND c.company_id = p.company_id
       WHERE ${filters}`,
      companyId, catSlug, likeSearch, siteId, brandName, inStock === true, onSale === true,
    )

    return { data: await withGallery(await images.resolveImageUrls(rows, { companyId }), companyId), total }
  }

  // Brands of the eligible products (W5 collection filter). Text values only; empty brands are skipped.
  async function listPublicBrands({ companyId, siteId = null }) {
    if (!await activeStore(companyId, siteId)) return []
    return prisma.$queryRawUnsafe(
      `SELECT p.brand AS name, COUNT(*)::int AS product_count
       FROM catalog_product p
       WHERE p.company_id = $1::uuid AND p.enabled = true AND p.published = true AND NULLIF(btrim(p.brand), '') IS NOT NULL AND ${selection('$2')}
       GROUP BY p.brand ORDER BY p.brand ASC LIMIT 200`,
      companyId, siteId,
    )
  }

  // Products of the same category (or newest products when it has none), never the product itself.
  async function listRelatedPublicProducts({ companyId, siteId = null, slug, limit = 4, preview = false }) {
    const product = await getPublicProductBySlug({ companyId, siteId, slug, preview })
    if (!product) return null
    const size = Math.min(Math.max(Number.parseInt(String(limit), 10) || 4, 1), 12)
    const { data } = await listPublicProducts({ companyId, siteId, categorySlug: product.category_slug ?? undefined, limit: size + 1, preview })
    return data.filter((row) => row.id !== product.id).slice(0, size)
  }

  async function getPublicProductBySlug({ companyId, siteId = null, slug, preview = false }) {
    if (preview ? !siteId : !await activeStore(companyId, siteId)) return null
    // Public storefront endpoint (no auth): expose only shopper-facing columns,
    // never company_id / internal SEO / stock-tracking flags.
    // Accepts either the product slug or its id, since the SDK's getProduct(id)
    // and slug-based storefront links both resolve through this one lookup.
    const rows = await prisma.$queryRawUnsafe(`
      SELECT p.id, p.name, p.slug, p.description, p.product_type, p.brand,
             p.price, p.compare_price, p.currency, p.weight,
             p.stock::float8 AS stock, p.track_stock, p.attributes, p.cover_asset_id, p.images,
             p.category_id, p.created_at,
             c.name AS category_name, c.slug AS category_slug
      FROM catalog_product p
      LEFT JOIN catalog_category c ON c.id = p.category_id AND c.company_id = p.company_id
      WHERE p.company_id = $1::uuid
        AND (p.slug = $2 OR p.id::text = $2)
        AND p.enabled = true
        AND p.published = true
        AND ${(preview ? previewSelection : selection)('$3')}
      LIMIT 1
    `,companyId,slug,siteId)
    if (!rows[0]) return null

    const [product] = await withGallery(await images.resolveImageUrls(rows, { companyId }), companyId)
    product.options = await prisma.$queryRaw`
      SELECT o.name, COALESCE(json_agg(v.value ORDER BY v.position, v.value) FILTER (WHERE v.id IS NOT NULL), '[]'::json) AS values
      FROM catalog_product_option o
      LEFT JOIN catalog_product_option_value v ON v.option_id = o.id AND v.company_id = o.company_id
      WHERE o.product_id = ${product.id}::uuid AND o.company_id = ${companyId}::uuid
      GROUP BY o.id, o.name, o.position ORDER BY o.position, o.name`
    if (product.product_type === 'VARIABLE') {
      product.variants = await prisma.$queryRaw`
        SELECT id, option_values, CASE WHEN price_inherited THEN (SELECT p.price FROM catalog_product p WHERE p.id=product_id AND p.company_id=${companyId}::uuid) ELSE price END AS price, compare_price, stock::float8 AS stock, cover_asset_id, sku
        FROM catalog_product_variant
        WHERE product_id = ${product.id}::uuid
          AND company_id = ${companyId}::uuid
          AND enabled = true
        ORDER BY created_at ASC
      `
    }
    return product
  }

  async function listPublicCategories({ companyId, siteId = null }) {
    if (!await activeStore(companyId, siteId)) return []
    const rows = await prisma.$queryRaw`
      SELECT c.id, c.name, c.slug, c.description, c.parent_id,
             c.cover_asset_id, c.position,
             COUNT(p.id)::int AS product_count
      FROM catalog_category c
      LEFT JOIN catalog_product p
        ON p.category_id = c.id AND p.company_id = c.company_id AND p.enabled = true AND p.published = true
        AND (${siteId}::uuid IS NULL OR EXISTS(SELECT 1 FROM website_site s WHERE s.id=${siteId}::uuid AND s.company_id=p.company_id AND s.enabled=true AND s.site_type='ecommerce' AND s.status='published' AND COALESCE((SELECT l.included FROM website_catalog_product l WHERE l.company_id=p.company_id AND l.site_id=s.id AND l.product_id=p.id),s.catalog_mode='legacy_all')))
      WHERE c.company_id = ${companyId}::uuid AND c.enabled = true
      GROUP BY c.id, c.name, c.slug, c.description, c.parent_id, c.cover_asset_id, c.position
      ORDER BY c.position ASC, c.name ASC
    `
    const roots = rows.filter(r => r.parent_id === null)
    return roots.map(r => ({
      ...r,
      children: rows.filter(c => String(c.parent_id) === String(r.id)),
    }))
  }

  // Sitemap (W6): slugs and last change of the products a published site shows; same inclusion rule as the listing.
  async function listPublicProductSlugs({ companyId, siteId, limit = 5000 }) {
    if (!siteId || !await activeStore(companyId, siteId)) return []
    return prisma.$queryRawUnsafe(`SELECT p.slug, p.updated_at FROM catalog_product p WHERE p.company_id = $1::uuid AND p.enabled = true AND p.published = true AND p.slug IS NOT NULL AND ${selection('$2')} ORDER BY p.updated_at DESC LIMIT ${Math.min(Math.max(1, Number(limit) || 1), 5000)}`, companyId, siteId)
  }

  return {
    listPublicProducts,
    listPublicProductSlugs,
    getPublicProductBySlug,
    listPublicCategories,
    listPublicBrands,
    listRelatedPublicProducts,
  }
}
