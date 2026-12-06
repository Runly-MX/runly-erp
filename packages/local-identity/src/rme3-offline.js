// Preliminary contract for RME3 offline resources (F01-E will implement the runtime).
// A manifest may DECLARE what it would like offline; that alone grants nothing. Only an approval issued by
// the instance's trust authority for exactly this declaration (same digest, same module version) enables it,
// and then only within the user's permissions and the company scope.

import { CLASSES, canStore } from './data-classification.js'

const FIELD = /^[a-z][a-zA-Z0-9_]*$/
const MAX_BYTES = 50 * 1024 * 1024

export function validateOfflineDeclaration(decl) {
  const errors = []
  if (!/^custom\.[a-z0-9_-]+$/.test(decl?.moduleKey ?? '')) errors.push('moduleKey must be a custom module key')
  if (!decl?.resource || !FIELD.test(decl.resource)) errors.push('resource must be a model name')
  if (!decl?.permission || !decl.permission.startsWith(`${decl.moduleKey?.slice('custom.'.length)}.`)) errors.push('permission must belong to the module')
  if (!Array.isArray(decl?.fields) || !decl.fields.length || decl.fields.some((f) => !FIELD.test(f))) errors.push('fields must list explicit column names (no wildcard)')
  if (!['company', 'user'].includes(decl?.scope)) errors.push('scope must be company or user')
  if (!['read', 'read-write'].includes(decl?.access)) errors.push('access must be read or read-write')
  if (decl?.access === 'read-write' && !['version', 'version-merge'].includes(decl?.conflicts)) errors.push('read-write needs a version conflict strategy')
  if (!(decl?.maxAgeMs > 0 && decl.maxAgeMs <= 30 * 86_400_000)) errors.push('maxAgeMs must be between 1 ms and 30 days')
  if (!(decl?.maxBytes > 0 && decl.maxBytes <= MAX_BYTES)) errors.push(`maxBytes must be between 1 and ${MAX_BYTES}`)
  // F01-E: the module states how sensitive its data is; the runtime refuses what it cannot protect.
  if (!(decl?.classification in CLASSES)) errors.push('classification is required (PUBLIC, INTERNAL, COMMERCIAL_CONFIDENTIAL, PERSONAL, FINANCIAL)')
  else if (['CREDENTIAL', 'CRYPTO_MATERIAL', 'PAYMENT_CARD'].includes(decl.classification)) errors.push(`${decl.classification} data is never an offline resource`)
  else if (!canStore(decl.classification, 'tauri-windows').allow) errors.push(`${decl.classification} cannot be protected by the runtime`)
  if (!Number.isInteger(decl?.minRuntimeVersion) || decl.minRuntimeVersion < 1) errors.push('minRuntimeVersion must be a positive integer')
  if (!decl?.usedBy?.length) errors.push('usedBy must name the screens that read it (nothing is downloaded for nobody)')
  return errors
}

/**
 * approval = { moduleKey, moduleVersion, digest, access } issued by the trust authority (signature checked by
 * the caller with the instance keys). Returns the effective offline resource, or null.
 */
export function effectiveOfflineResource(decl, { moduleVersion, digest, approval }) {
  if (validateOfflineDeclaration(decl).length) return null
  if (!approval || approval.moduleKey !== decl.moduleKey || approval.moduleVersion !== moduleVersion || approval.digest !== digest) return null
  const access = approval.access === 'read' ? 'read' : decl.access
  return { ...decl, access, approvedDigest: digest }
}
