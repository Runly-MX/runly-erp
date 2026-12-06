// F01-E: per-resource offline registry for the native runtime and future consumers. A declaration here grants
// NOTHING: `resolveAccess` also needs the capability in the signed grant and a runtime that can protect the data.
// Levels: ONLINE_ONLY (default for anything absent), OFFLINE_READ, OFFLINE_WRITE, LOCAL_AUTONOMOUS.
import { canStore, RUNTIME_IMPLEMENTED } from './data-classification.js'

export const LEVELS = Object.freeze({ ONLINE_ONLY: 'ONLINE_ONLY', OFFLINE_READ: 'OFFLINE_READ', OFFLINE_WRITE: 'OFFLINE_WRITE', LOCAL_AUTONOMOUS: 'LOCAL_AUTONOMOUS' })
const RANK = { ONLINE_ONLY: 0, OFFLINE_READ: 1, OFFLINE_WRITE: 2, LOCAL_AUTONOMOUS: 3 }

// status: 'implemented' (code + tests exist) or 'designed' (contract only; resolveAccess refuses it).
export const NATIVE_RESOURCES = Object.freeze([
  {
    id: 'runly.catalog/sellable', moduleKey: 'runly.catalog', level: LEVELS.OFFLINE_READ, status: 'implemented',
    classification: 'INTERNAL', scope: ['company', 'outlet'], runtimes: ['tauri-windows', 'tauri-android'],
    capabilities: { read: 'pos.catalog.read' }, apps: ['runly.pos'],
    maxAgeMs: null, // readable until the grant's read grace ends; the manifest decides completeness, not age
    projection: {
      version: 1, conflicts: 'server-wins',
      fields: ['id', 'productId', 'variantId', 'sku', 'barcode', 'name', 'variantLabel', 'categoryId', 'categoryName', 'price', 'priceMinor', 'currency', 'priceVersion', 'tax', 'active', 'requiresPreparation'],
      excluded: ['description', 'comparePrice', 'weight', 'stock', 'attributes', 'images', 'cost', 'supplier'],
    },
  },
  {
    id: 'runly.pos/sale', moduleKey: 'runly.pos', level: LEVELS.LOCAL_AUTONOMOUS, status: 'designed',
    classification: 'FINANCIAL', scope: ['company', 'outlet', 'terminal'], runtimes: ['tauri-windows'],
    capabilities: { read: 'pos.history.read', write: 'pos.sale.create' }, apps: ['runly.pos'],
    projection: { version: 0, conflicts: 'commercial-reconciliation (F02-E)', fields: [], excluded: [] },
  },
  {
    id: 'runly.contacts/customer', moduleKey: 'runly.contacts', level: LEVELS.OFFLINE_READ, status: 'designed',
    classification: 'PERSONAL', scope: ['company'], runtimes: ['tauri-windows'], capabilities: { read: 'pos.customer.read' }, apps: ['runly.pos'],
    projection: { version: 0, conflicts: 'server-wins', fields: [], excluded: ['email', 'phone', 'taxId'] },
  },
])

/** Registry self-check: every implemented resource can be protected on each runtime it claims. */
export function validateRegistry(list = NATIVE_RESOURCES) {
  const errors = []
  const seen = new Set()
  for (const r of list) {
    if (seen.has(r.id)) errors.push(`${r.id}: duplicated`)
    seen.add(r.id)
    if (!(r.level in RANK)) errors.push(`${r.id}: unknown level ${r.level}`)
    if (!r.capabilities?.read) errors.push(`${r.id}: needs a read capability`)
    if (RANK[r.level] >= RANK.OFFLINE_WRITE && !r.capabilities?.write) errors.push(`${r.id}: ${r.level} needs a write capability`)
    if (!r.scope?.includes('company')) errors.push(`${r.id}: must be company scoped`)
    if (r.status === 'implemented') for (const rt of r.runtimes) {
      const s = canStore(r.classification, rt)
      // Android is declared but not implemented: it is refused at access time, not a registry error.
      if (!s.allow && rt !== 'tauri-android') errors.push(`${r.id}: ${r.classification} cannot be protected on ${rt} (${s.missing})`)
    }
    const overlap = (r.projection?.fields ?? []).filter((f) => (r.projection.excluded ?? []).includes(f))
    if (overlap.length) errors.push(`${r.id}: fields also excluded: ${overlap}`)
  }
  return errors
}

/**
 * Decision for an operation on a resource. `grant` = { appId, capabilities } of the operator (from the signed grant).
 * Fails closed on anything unknown, designed-only, unprotected, above its level, or not in the grant.
 */
export function resolveAccess({ resourceId, operation, runtime, grant, registry = NATIVE_RESOURCES }) {
  const r = registry.find((x) => x.id === resourceId)
  if (!r) return { allow: false, reason: 'UNKNOWN_RESOURCE' }
  if (r.status !== 'implemented') return { allow: false, reason: 'NOT_IMPLEMENTED' }
  if (!r.runtimes.includes(runtime)) return { allow: false, reason: 'RUNTIME_NOT_SUPPORTED' }
  if (!RUNTIME_IMPLEMENTED[runtime]) return { allow: false, reason: 'RUNTIME_NOT_IMPLEMENTED' }
  if (!canStore(r.classification, runtime).allow) return { allow: false, reason: 'UNPROTECTED_RUNTIME' }
  if (r.apps && !r.apps.includes(grant?.appId)) return { allow: false, reason: 'APP_NOT_ALLOWED' }
  const need = operation === 'read' ? LEVELS.OFFLINE_READ : LEVELS.OFFLINE_WRITE
  if (RANK[r.level] < RANK[need]) return { allow: false, reason: 'LEVEL_TOO_LOW' }
  const cap = r.capabilities[operation === 'read' ? 'read' : 'write']
  if (!cap || !grant?.capabilities?.includes(cap)) return { allow: false, reason: 'CAPABILITY_NOT_GRANTED' }
  return { allow: true, resource: r.id, capability: cap }
}

/** Bridge for the F01-B web registry (packages/offline OFFLINE_RESOURCES) so both speak the same levels. */
export const levelOfLegacy = (r) => (r.write?.length ? LEVELS.OFFLINE_WRITE : r.read ? LEVELS.OFFLINE_READ : LEVELS.ONLINE_ONLY)
