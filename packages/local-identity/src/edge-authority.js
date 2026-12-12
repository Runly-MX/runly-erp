// F03-A: Runly Edge authority contracts (pure). Who may do what with each commercial resource in each topology, the
// signed identity of an Edge, the delegation a central instance grants a hybrid Edge, and generation fencing.
// ADR: docs/RUNLY_EDGE_F03A_LOCAL_AUTHORITY_FOUNDATION.md. A replicated catalog is NOT authority to sell it.
import { encodeSigned, decodeVerified } from './grant.js'

export const TOPOLOGIES = Object.freeze(['CENTRAL', 'STANDALONE_TERMINAL', 'EDGE_HYBRID', 'EDGE_PERMANENT'])
export const RESOURCES = Object.freeze(['identity', 'catalog', 'prices', 'taxes', 'inventory', 'folios', 'sales', 'cashSessions', 'refunds', 'authorizations', 'documentConfig', 'audit'])
export const OPERATIONS = Object.freeze(['read', 'configure', 'reserve', 'issue', 'consume', 'return', 'consolidate'])

// Holder of each operation: 'central' | 'edge' | 'terminal' | 'delegated' (the Edge, only inside a valid delegation
// that names it; otherwise central) | 'local' (whoever the topology's root is: central, or the permanent Edge).
// Missing = nobody (refused). Terminals always keep reading what they were given and issuing inside their own leases.
const M = (o) => Object.freeze(o)
export const AUTHORITY_MATRIX = Object.freeze({
  identity: M({ read: 'local', configure: 'local', issue: 'local' }), // devices, grants, revocation
  catalog: M({ read: 'local', configure: 'local' }),
  prices: M({ read: 'local', configure: 'local' }),
  taxes: M({ read: 'local', configure: 'local' }),
  // Stock: one transactional authority per unit. A terminal consumes only its quota; an Edge only what was delegated.
  inventory: M({ read: 'local', configure: 'local', reserve: 'local', consume: 'local', return: 'local', consolidate: 'central' }),
  folios: M({ read: 'local', configure: 'local', reserve: 'local', issue: 'terminal' }), // ADR-05 series and leases
  sales: M({ read: 'local', issue: 'terminal', consolidate: 'local' }),
  cashSessions: M({ read: 'local', issue: 'terminal', consolidate: 'local' }),
  refunds: M({ read: 'local', issue: 'terminal', return: 'local', consolidate: 'local' }), // exclusive refund authority (F02-E2)
  authorizations: M({ read: 'local', configure: 'local', issue: 'local' }), // supervisor policies, recovery
  documentConfig: M({ read: 'local', configure: 'local' }),
  audit: M({ read: 'local', issue: 'local', consolidate: 'central' }),
})

/** Who holds `op` on `resource` in `topology`. For EDGE_HYBRID, 'local' means central unless the delegation names it. */
export function authorityFor({ topology, resource, op, delegation = null }) {
  if (!TOPOLOGIES.includes(topology)) return { holder: null, code: 'UNKNOWN_TOPOLOGY' }
  const h = AUTHORITY_MATRIX[resource]?.[op]
  if (!h) return { holder: null, code: 'NO_AUTHORITY' }
  if (h === 'terminal') return { holder: 'terminal' }
  if (topology === 'CENTRAL' || topology === 'STANDALONE_TERMINAL') return { holder: 'central' }
  if (topology === 'EDGE_PERMANENT') return { holder: h === 'central' ? null : 'edge', ...(h === 'central' ? { code: 'NO_UPSTREAM' } : {}) }
  // EDGE_HYBRID: the Edge acts only on what the central instance delegated.
  return delegation?.resources?.[resource]?.includes(op) ? { holder: 'edge' } : { holder: 'central' }
}

// What the Edge service actually implements. Everything else answers EDGE_AUTHORITY_NOT_IMPLEMENTED even when the
// matrix gives it to the Edge. F03-B adds the shared commercial engine: terminal folio leases, shared stock (the ledger
// is the only authority; terminals never hold quotas under an Edge), consolidation of sales and cash sessions, and
// cross-register refunds. An EDGE_HYBRID Edge still needs a verified delegation naming each resource/operation
// (authorityFor), so none of this is reachable by a hybrid Edge until the central instance delegates it (F03-C).
export const EDGE_IMPLEMENTED = Object.freeze({
  identity: ['read', 'configure', 'issue'], catalog: ['read', 'configure'], prices: ['read', 'configure'], taxes: ['read', 'configure'],
  documentConfig: ['read', 'configure'], audit: ['read', 'issue'], // F05-B: receipt designs on a permanent Edge
  folios: ['reserve'], inventory: ['read', 'configure', 'reserve', 'consume', 'return'], sales: ['read', 'consolidate'], cashSessions: ['read', 'consolidate'],
  refunds: ['read', 'return', 'consolidate'],
})
/** The Edge may serve `op` on `resource` now: it holds the authority AND the operation is implemented. */
export function edgeMay({ topology, resource, op, delegation }) {
  const a = authorityFor({ topology, resource, op, delegation })
  if (a.holder !== 'edge') return { ok: false, code: a.code ?? 'NOT_EDGE_AUTHORITY' }
  if (!EDGE_IMPLEMENTED[resource]?.includes(op)) return { ok: false, code: 'EDGE_AUTHORITY_NOT_IMPLEMENTED' }
  return { ok: true }
}

// ---- Signed documents -------------------------------------------------------------------------------------------
export const EDGE_IDENTITY_VERSION = 'runly.edge-identity/v1'
export const EDGE_DELEGATION_VERSION = 'runly.edge-delegation/v1'

/**
 * Identity of an Edge installation. Permanent: signed by the Edge's own root key (held offline after init).
 * Hybrid: the identity is the central instance's delegation (below); this document still names the Edge.
 * claims = { edgeId, mode: 'PERMANENT'|'HYBRID', name, companyId, outletId, signingKid, caFingerprint, generation, createdAt }
 */
export async function signEdgeIdentity(claims, { kid, sign }) {
  return encodeSigned({ v: EDGE_IDENTITY_VERSION, iss: { instanceId: claims.edgeId, kid }, ...claims }, sign)
}
export async function verifyEdgeIdentity(token, { rootKey, verify }) {
  const r = await decodeVerified(token, [rootKey], verify)
  if (!r.ok) return r
  const c = r.claims
  if (c.v !== EDGE_IDENTITY_VERSION || !['PERMANENT', 'HYBRID'].includes(c.mode) || !c.edgeId || !c.companyId || !c.outletId || !Number.isInteger(c.generation)) return { ok: false, code: 'MALFORMED' }
  return { ok: true, identity: c }
}

/**
 * Delegation from a central instance to a hybrid Edge, signed with a key the central trust holds (same keys as grants).
 * claims = { centralInstanceId, edgeId, edgeKey, companyId, outletId, generation, resources: { catalog: ['read'] }, notBefore, notAfter }
 */
export async function signDelegation(claims, { kid, sign }) {
  return encodeSigned({ v: EDGE_DELEGATION_VERSION, iss: { instanceId: claims.centralInstanceId, kid }, ...claims }, sign)
}
/**
 * Verifies against the central trust ({ instanceId, keys }), the expected Edge, the clock and the fencing floor.
 * A delegation never lives forever: notAfter is required (a permanent installation uses EDGE_PERMANENT instead).
 */
export async function verifyDelegation(token, { trust, edgeId, now, minGeneration = 0, verify }) {
  const r = await decodeVerified(token, trust.keys, verify)
  if (!r.ok) return r
  const c = r.claims
  if (c.v !== EDGE_DELEGATION_VERSION) return { ok: false, code: 'WRONG_VERSION' }
  if (c.centralInstanceId !== trust.instanceId || c.iss?.instanceId !== trust.instanceId) return { ok: false, code: 'WRONG_INSTANCE' }
  if (c.edgeId !== edgeId) return { ok: false, code: 'WRONG_EDGE' }
  if (!Number.isFinite(c.notAfter) || !Number.isFinite(c.notBefore) || c.notAfter <= c.notBefore) return { ok: false, code: 'NO_EXPIRY' }
  if (now < c.notBefore) return { ok: false, code: 'NOT_YET_VALID' }
  if (now >= c.notAfter) return { ok: false, code: 'EXPIRED' }
  if (!Number.isInteger(c.generation) || c.generation < minGeneration) return { ok: false, code: 'FENCED' }
  for (const [res, ops] of Object.entries(c.resources ?? {})) {
    if (!RESOURCES.includes(res) || !Array.isArray(ops) || ops.some((o) => !OPERATIONS.includes(o))) return { ok: false, code: 'MALFORMED' }
  }
  return { ok: true, delegation: c }
}

/**
 * Fencing: an operation stamped with an authority generation older than the current one is refused, so a former
 * holder (an Edge whose delegation was transferred, a restored backup) cannot keep issuing on the same resource.
 */
export const fenced = ({ opGeneration, currentGeneration }) => !Number.isInteger(opGeneration) || opGeneration < currentGeneration

/** Fingerprint of a DER certificate as shown to administrators: SHA-256, upper-case hex in groups of 4. */
export const formatFingerprint = (hex) => hex.toUpperCase().replace(/[^0-9A-F]/g, '').match(/.{1,4}/g)?.join('-') ?? ''
export const normalizeFingerprint = (s) => String(s ?? '').toLowerCase().replace(/[^0-9a-f]/g, '')
