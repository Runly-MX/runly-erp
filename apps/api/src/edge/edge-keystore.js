// F03-D: key-storage abstraction for the Edge data directory. Backup, restore and recovery read and write secrets ONLY
// through this interface, so the file store used today (0600 files in the data directory) can be replaced by an
// OS-protected store (Windows DPAPI/TPM, a hardware module) without touching them. Whatever the store, a backup never
// depends on it: secrets travel inside the backup encrypted to the independent recovery key (edge-backup.js).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

/** Files that make up an Edge installation's identity and keys (paths relative to the data directory). */
export const EDGE_SECRET_FILES = Object.freeze(['edge.json', 'secrets/signing.key', 'secrets/ca.key'])

/** File-backed store: atomic replace, owner-only mode, and only the known names (no arbitrary paths). */
export function createFileKeyStore(dataDir) {
  const path = (name) => {
    if (!EDGE_SECRET_FILES.includes(name)) throw new Error(`KEYSTORE_UNKNOWN_ENTRY:${name}`)
    return join(dataDir, normalize(name))
  }
  return {
    kind: 'file',
    has: (name) => existsSync(path(name)),
    read: (name) => readFileSync(path(name)),
    write: (name, bytes) => {
      const file = path(name)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(`${file}.tmp`, bytes, { mode: 0o600 })
      renameSync(`${file}.tmp`, file)
    },
  }
}
