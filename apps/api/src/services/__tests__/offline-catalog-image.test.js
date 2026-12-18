// AirFlow D2 photos: the device gets a bounded WebP thumbnail of a product cover of ITS company, verified by SHA-256;
// a stale revision or an asset that is not a product cover of the company is refused. Fakes only, no database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { createOfflineCatalogProjectionService } from '../offline-catalog-projection-service.js'

const CO = '11111111-1111-4111-8111-111111111111', ASSET = '22222222-2222-4222-8222-222222222222'
async function service({ rows }) {
  const png = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#c33' } }).png().toBuffer()
  const prisma = { $queryRaw: async () => rows }
  const supabaseAdmin = { storage: { from: () => ({ download: async () => ({ data: new Blob([png]), error: null }) }) } }
  return createOfflineCatalogProjectionService({ prisma, instanceId: async () => 'inst', supabaseAdmin })
}
const device = { companyId: CO }

test('a product cover comes back as a 320x320 WebP with its SHA-256', async () => {
  const s = await service({ rows: [{ bucket: 'b', object_key: 'k', rev: 3, size_bytes: 1000 }] })
  const { bytes, sha256 } = await s.image({ device, ref: `${ASSET}.3` })
  const meta = await sharp(bytes).metadata()
  assert.deepEqual([meta.format, meta.width, meta.height], ['webp', 320, 320])
  assert.equal(sha256, createHash('sha256').update(bytes).digest('hex'))
  assert.ok(bytes.length < 40_000)
})

test('a stale revision, a foreign asset and a malformed ref are refused', async () => {
  const stale = await service({ rows: [{ bucket: 'b', object_key: 'k', rev: 4, size_bytes: 1000 }] })
  await assert.rejects(stale.image({ device, ref: `${ASSET}.3` }), { code: 'IMAGE_STALE' })
  const foreign = await service({ rows: [] })
  await assert.rejects(foreign.image({ device, ref: `${ASSET}.3` }), { code: 'IMAGE_UNAVAILABLE' })
  await assert.rejects(foreign.image({ device, ref: '../etc/passwd' }), { code: 'IMAGE_UNAVAILABLE' })
})
