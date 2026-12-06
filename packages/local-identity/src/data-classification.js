// F01-E: what may be stored on a device, and under which protection. A resource whose class cannot be protected
// by what the runtime actually offers is NOT stored (the registry refuses it), instead of being stored in clear.
export const CLASSES = Object.freeze({
  PUBLIC: { rank: 0, needs: [], logs: 'allowed' },
  INTERNAL: { rank: 1, needs: [], logs: 'allowed', note: 'readable in the local database file; protected by the OS account only. Acceptable for data a till must search (price list).' },
  COMMERCIAL_CONFIDENTIAL: { rank: 2, needs: ['fieldEncryption'], logs: 'redacted', note: 'costs, margins, suppliers: sealed fields, never a searchable plain column; minimized out of till projections.' },
  PERSONAL: { rank: 3, needs: ['fieldEncryption'], logs: 'redacted', note: 'customer identity and contact data: sealed fields, searchable only through a separate keyed index (not built yet).' },
  FINANCIAL: { rank: 3, needs: ['fieldEncryption', 'journalSeal'], logs: 'redacted', note: 'amounts of operations live in sealed journal payloads.' },
  CREDENTIAL: { rank: 4, needs: ['vault'], logs: 'forbidden', note: 'PIN hashes, tokens, grants: only in the OS-bound vault, never in SQLite, logs or backups.' },
  CRYPTO_MATERIAL: { rank: 4, needs: ['vault'], logs: 'forbidden', note: 'device key, master key, pepper: vault only; excluded from backups.' },
  PAYMENT_CARD: { rank: 5, needs: ['never'], logs: 'forbidden', note: 'card numbers, CVV, tracks: never stored by Runly on any device.' },
})

// What the native runtime provides today (F01-D): sealed payloads and fields, an OS-bound vault, no page encryption.
export const RUNTIME_PROTECTION = Object.freeze({
  'tauri-windows': { fieldEncryption: true, journalSeal: true, vault: true, pageEncryption: false },
  'tauri-android': { fieldEncryption: false, journalSeal: false, vault: false, pageEncryption: false }, // not implemented: fails closed
  web: { fieldEncryption: false, journalSeal: false, vault: false, pageEncryption: false },
})

// A runtime that has no protected storage implementation serves nothing, whatever the class (Android today).
export const RUNTIME_IMPLEMENTED = Object.freeze({ 'tauri-windows': true, 'tauri-android': false, web: false })

/** { allow, missing } for storing `cls` on `runtime`. PAYMENT_CARD is never allowed. */
export function canStore(cls, runtime) {
  const c = CLASSES[cls]
  if (!c) return { allow: false, missing: ['unknown class'] }
  if (c.needs.includes('never')) return { allow: false, missing: ['never stored'] }
  const have = RUNTIME_PROTECTION[runtime] ?? {}
  const missing = c.needs.filter((n) => !have[n])
  return { allow: missing.length === 0, missing }
}
