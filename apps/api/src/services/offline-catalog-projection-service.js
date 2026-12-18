// F01-E: the cashier-scoped catalog projection a provisioned device downloads. The device authenticates with a
// proof of possession of its provisioned key (no user session): it may only read the catalog of ITS company and
// outlet (grant branchId), only while ACTIVE, and only with a catalog-read capability. Cost, margins, suppliers and
// stock are never part of it. A change cursor (version, product id) pages by product so a product's sellable rows
// always arrive together; the last page carries a manifest (count + sha256 of every product id) so the device can
// prove it is complete and notice hard deletions.
import { createHash } from 'node:crypto'
import { verifyB64 } from '@runly/local-identity/node'
import { createCatalogSellablesService } from '../routes/catalog/catalog-sellables-service.js'
import { OfflineDeviceError } from './offline-device-service.js'

export const PROJECTION_VERSION = 1
const CATALOG_CAPS = ['pos.catalog.read', 'prototype.catalog.read']
const PROOF_WINDOW_MS = 5 * 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CURSOR = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6})\|([0-9a-f-]{36})$/
const sha = (b) => createHash('sha256').update(b).digest('hex')
const minor = (price, scale = 2) => Math.round(Number(price) * 10 ** scale)

export function createOfflineCatalogProjectionService({ prisma, instanceId, now = () => Date.now(), supabaseAdmin = null }) {
  const sellables = createCatalogSellablesService({ prisma, supabaseAdmin })

  async function authenticate({ deviceId, timestamp, proof, signed }) {
    if (!UUID.test(deviceId ?? '')) throw new OfflineDeviceError('Dispositivo desconocido.', 401, 'BAD_PROOF')
    const ts = Number(timestamp)
    if (!Number.isFinite(ts) || Math.abs(now() - ts) > PROOF_WINDOW_MS) throw new OfflineDeviceError('Hora del dispositivo fuera de rango.', 401, 'CLOCK_SKEW')
    const device = await prisma.offlineDevice.findUnique({ where: { id: deviceId } })
    if (!device || !(await verifyB64(device.publicKey, `runly.sync/v1|${await instanceId()}|${device.id}|${ts}|${sha(signed)}`, String(proof ?? '')))) throw new OfflineDeviceError('Prueba del dispositivo inválida.', 401, 'BAD_PROOF')
    if (device.status !== 'ACTIVE') throw new OfflineDeviceError('El dispositivo fue revocado.', 410, 'REVOKED')
    if (!device.capabilities.some((c) => CATALOG_CAPS.includes(c))) throw new OfflineDeviceError('Sin capacidad de catálogo.', 403, 'NO_CAPABILITY')
    if (!device.branchId) throw new OfflineDeviceError('El dispositivo no tiene sucursal asignada.', 409, 'NO_OUTLET')
    return device
  }

  /** @returns {{items, nextCursor, hasMore, manifest?, projectionVersion}} */
  async function page({ device, cursor, limit, exact = false }) {
    const m = cursor ? CURSOR.exec(cursor) : null
    if (cursor && !m) throw new OfflineDeviceError('Cursor inválido.', 400, 'BAD_CURSOR')
    const { companyId } = device, outletId = device.branchId
    const n = Math.min(Math.max(Number(limit) || 500, 1), 1000)
    const [afterTs, afterId] = m ? [m[1], m[2]] : ['1970-01-01T00:00:00.000000', '00000000-0000-0000-0000-000000000000']
    // Version of a product = the latest change among everything that shapes its sellable rows for this outlet.
    const rows = await prisma.$queryRaw`
      SELECT id::text AS id, to_char(ver, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS ver FROM (
        SELECT p.id, GREATEST(p.updated_at, COALESCE(v.mx, p.updated_at), COALESCE(a.mx, p.updated_at),
               COALESCE(k.mx, p.updated_at), COALESCE(cat.updated_at, p.updated_at), COALESCE(s.updated_at, p.updated_at)) AS ver
        FROM catalog_product p
        LEFT JOIN (SELECT product_id, max(updated_at) mx FROM catalog_product_variant WHERE company_id = ${companyId}::uuid GROUP BY product_id) v ON v.product_id = p.id
        LEFT JOIN (SELECT product_id, max(updated_at) mx FROM catalog_pos_availability WHERE company_id = ${companyId}::uuid AND outlet_id = ${outletId}::uuid GROUP BY product_id) a ON a.product_id = p.id
        LEFT JOIN (SELECT product_id, max(updated_at) mx FROM pos_product_config WHERE company_id = ${companyId}::uuid GROUP BY product_id) k ON k.product_id = p.id
        LEFT JOIN catalog_category cat ON cat.id = p.category_id AND cat.company_id = p.company_id
        LEFT JOIN pos_settings s ON s.company_id = p.company_id
        WHERE p.company_id = ${companyId}::uuid
      ) t WHERE (ver, id) > (${afterTs}::timestamp, ${afterId}::uuid) ORDER BY ver, id LIMIT ${n + 1}`
    const hasMore = rows.length > n
    const slice = rows.slice(0, n)
    const projected = slice.length ? await sellables.project(companyId, outletId, slice.map((r) => r.id), { exact }) : { currency: null, products: [] }
    const byProduct = new Map(projected.products.map((p) => [p.productId, p.rows]))
    const covers = await coverRefs(companyId, slice.map((r) => r.id))
    const items = slice.map((r) => ({
      productId: r.id, ver: r.ver,
      rows: (byProduct.get(r.id) ?? []).map((d) => ({
        id: d.id, productId: d.productId, variantId: d.variantId, sku: d.sku ?? '', barcode: d.barcode ?? null, name: d.name,
        variantLabel: d.variantLabel, categoryId: d.categoryId ?? null, categoryName: d.categoryName ?? null,
        priceMinor: minor(d.price), priceScale: 2, price: d.price, currency: d.currency, priceVersion: d.priceVersion,
        tax: d.tax, active: d.available || d.unavailableReason === 'OUT_OF_STOCK_AT_OUTLET', requiresPreparation: d.requiresPreparation, trackStock: d.trackStock === true,
        imageUrl: null,
        // AirFlow D2 photos: a reference (asset id + content revision), never a URL; the device fetches a bounded thumbnail.
        imageRef: covers.get(r.id) ?? null,
        // Only for a terminal that declared the exact-quantity contract: an older one never sees a unit rule it cannot honor.
        ...(exact ? { quantityUnit: d.quantityUnit ?? 'PIECE', quantityMin: d.quantityMin ?? '1.000', quantityStep: d.quantityStep ?? '1.000' } : {}),
      })),
    }))
    const last = slice.at(-1)
    const out = { items, nextCursor: last ? `${last.ver}|${last.id}` : (cursor ?? null), hasMore, projectionVersion: PROJECTION_VERSION, outletId, currency: projected.currency }
    if (!hasMore) {
      const [mf] = await prisma.$queryRaw`SELECT count(*)::int AS count, encode(sha256(convert_to(COALESCE(string_agg(id::text, ',' ORDER BY id), ''), 'UTF8')), 'hex') AS digest FROM catalog_product WHERE company_id = ${companyId}::uuid`
      // Variants too: a hard-deleted variant changes no version stamp, only the set of ids.
      const [vf] = await prisma.$queryRaw`SELECT count(*)::int AS count, encode(sha256(convert_to(COALESCE(string_agg(id::text, ',' ORDER BY id), ''), 'UTF8')), 'hex') AS digest FROM catalog_product_variant WHERE company_id = ${companyId}::uuid`
      out.manifest = { count: mf.count, digest: mf.digest, variantCount: vf.count, variantDigest: vf.digest }
    }
    return out
  }

  /** productId -> "<assetId>.<revision>" of its enabled cover image. Only where photos can be served (an Edge has no storage). */
  async function coverRefs(companyId, productIds) {
    if (!supabaseAdmin || !productIds.length) return new Map()
    const rows = await prisma.$queryRaw`SELECT p.id::text AS id, f.id::text AS asset, f.content_revision AS rev FROM catalog_product p JOIN file_asset f ON f.id = p.cover_asset_id
      WHERE p.company_id = ${companyId}::uuid AND f.entity_id = ${companyId}::uuid AND f.enabled = true AND f.mime_type LIKE 'image/%' AND p.id = ANY(${productIds}::uuid[])`
    return new Map(rows.map((r) => [r.id, `${r.asset}.${r.rev ?? 0}`]))
  }

  /** A square WebP thumbnail of a product cover of the device's company, for the register's bounded photo cache. */
  async function image({ device, ref }) {
    const m = /^([0-9a-f-]{36})\.(\d{1,9})$/i.exec(ref ?? '')
    if (!m || !supabaseAdmin) throw new OfflineDeviceError('Foto no disponible.', 404, 'IMAGE_UNAVAILABLE')
    const [a] = await prisma.$queryRaw`SELECT f.bucket, f.object_key, f.content_revision AS rev, f.size_bytes FROM file_asset f
      WHERE f.id = ${m[1]}::uuid AND f.entity_id = ${device.companyId}::uuid AND f.enabled = true AND f.mime_type LIKE 'image/%'
        AND EXISTS (SELECT 1 FROM catalog_product p WHERE p.company_id = ${device.companyId}::uuid AND p.cover_asset_id = f.id)`
    if (!a) throw new OfflineDeviceError('Foto no disponible.', 404, 'IMAGE_UNAVAILABLE')
    if (String(a.rev ?? 0) !== m[2]) throw new OfflineDeviceError('La foto cambió: sincroniza el catálogo.', 409, 'IMAGE_STALE')
    if (Number(a.size_bytes) > 25 * 1024 * 1024) throw new OfflineDeviceError('Foto demasiado grande.', 413, 'IMAGE_TOO_LARGE')
    const { data, error } = await supabaseAdmin.storage.from(a.bucket).download(a.object_key)
    if (error || !data) throw new OfflineDeviceError('Foto no disponible.', 404, 'IMAGE_UNAVAILABLE')
    const sharp = (await import('sharp')).default
    const bytes = await sharp(Buffer.from(await data.arrayBuffer()), { limitInputPixels: 50_000_000 }).rotate().resize(320, 320, { fit: 'cover' }).webp({ quality: 72 }).toBuffer()
    return { bytes, sha256: sha(bytes) }
  }

  return { authenticate, page, image }
}
