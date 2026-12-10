// F03-D/F03-E: key-storage abstraction for the Edge data directory. Identity, backup, restore and key recovery read
// and write secrets ONLY through this interface.
//
// Separation of key material (F03-E):
//   secrets/signing.key  operational Ed25519 key (grants, acks, folio-grant evidence)      -> this store
//   secrets/ca.key       Edge CA key that issues the TLS server certificate                -> this store
//   root custody         re-signs the identity, retires keys, authorizes restore/admin reset -> OUTSIDE the server
//   backup recovery key  decrypts backups; only its PUBLIC half is ever on the server        -> offline custody
//   TLS server key       generated in memory at every start from ca.key                     -> never on disk
//   secrets/db.password  native PostgreSQL owner password (machine-local, not in backups)   -> this store
//
// Stores:
//   'file'  owner-only files (0600 where the OS honors it). Linux/containers: run the service as a dedicated user.
//   'dpapi' Windows DPAPI, CurrentUser scope of the account that runs the service, with per-entry entropy (a protected
//           file renamed to the other entry does not open). Another Windows account or another machine cannot open it.
// Whatever the store, backups never depend on it: secrets travel inside the backup encrypted to the independent
// recovery key (edge-backup.js), so losing the machine (and its DPAPI master keys) never makes a backup unrecoverable.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

/** Files that make up an Edge installation's identity and keys (paths relative to the data directory). */
export const EDGE_SECRET_FILES = Object.freeze(['edge.json', 'secrets/signing.key', 'secrets/ca.key'])
/** Machine-local service secrets (native install): NOT part of backups; a restored machine generates its own. */
export const EDGE_SERVICE_SECRETS = Object.freeze(['secrets/db.password'])
/** Entries that hold private material (edge.json holds public identity and password hashes only). */
export const EDGE_PRIVATE_KEYS = Object.freeze(['secrets/signing.key', 'secrets/ca.key', 'secrets/db.password'])
const DPAPI_HEADER = 'RUNLY-DPAPI/1\n'
const ENTROPY = (name) => `runly.edge/${name}`

// One PowerShell process per batch: lines "P|entropy|base64" (protect) or "U|entropy|base64" (unprotect).
const PS = 'Add-Type -AssemblyName System.Security; $s=[Security.Cryptography.DataProtectionScope]::CurrentUser; '
  + 'foreach($l in [Console]::In.ReadToEnd().Split("`n")){ $l=$l.Trim(); if(!$l){continue}; $p=$l.Split("|"); $e=[Text.Encoding]::UTF8.GetBytes($p[1]); $b=[Convert]::FromBase64String($p[2]); '
  + 'if($p[0] -eq "P"){$r=[Security.Cryptography.ProtectedData]::Protect($b,$e,$s)}else{$r=[Security.Cryptography.ProtectedData]::Unprotect($b,$e,$s)}; [Console]::Out.WriteLine([Convert]::ToBase64String($r)) }'
export function dpapi(ops) {
  if (process.platform !== 'win32') throw Object.assign(new Error('DPAPI solo existe en Windows.'), { code: 'KEYSTORE_UNAVAILABLE' })
  if (!ops.length) return []
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS], { input: ops.map(([op, name, bytes]) => `${op}|${ENTROPY(name)}|${Buffer.from(bytes).toString('base64')}`).join('\n'), encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  const out = String(r.stdout ?? '').split(/\r?\n/).filter(Boolean)
  if (r.status !== 0 || out.length !== ops.length) throw Object.assign(new Error('No se pudo abrir la clave protegida con la cuenta actual de Windows.'), { code: 'KEYSTORE_DPAPI_FAILED' })
  return out.map((b) => Buffer.from(b, 'base64'))
}

const isProtected = (bytes) => bytes.subarray(0, DPAPI_HEADER.length).toString('latin1') === DPAPI_HEADER

/**
 * Key store for a data directory. `kind` defaults to RUNLY_EDGE_KEYSTORE (installer sets 'dpapi' on Windows) or 'file'.
 * Reading auto-detects DPAPI-protected entries, so a store switch never strands an installation.
 */
export function createKeyStore(dataDir, kind = process.env.RUNLY_EDGE_KEYSTORE || 'file') {
  if (!['file', 'dpapi'].includes(kind)) throw Object.assign(new Error(`Almacén de claves desconocido: ${kind}`), { code: 'KEYSTORE_UNKNOWN' })
  const path = (name) => {
    if (!EDGE_SECRET_FILES.includes(name) && !EDGE_SERVICE_SECRETS.includes(name)) throw new Error(`KEYSTORE_UNKNOWN_ENTRY:${name}`)
    return join(dataDir, normalize(name))
  }
  const put = (name, bytes) => {
    const file = path(name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(`${file}.tmp`, bytes, { mode: 0o600 })
    renameSync(`${file}.tmp`, file)
  }
  const readMany = (names) => {
    const raw = names.map((n) => readFileSync(path(n)))
    const sealed = names.map((n, i) => [n, raw[i]]).filter(([, b]) => isProtected(b))
    const opened = dpapi(sealed.map(([n, b]) => ['U', n, Buffer.from(b.subarray(DPAPI_HEADER.length).toString('latin1'), 'base64')]))
    const map = new Map(sealed.map(([n], i) => [n, opened[i]]))
    return names.map((n, i) => map.get(n) ?? raw[i])
  }
  const writeMany = (entries) => {
    const seal = kind === 'dpapi' ? entries.filter(([n]) => EDGE_PRIVATE_KEYS.includes(n)) : []
    const sealed = dpapi(seal.map(([n, b]) => ['P', n, Buffer.from(b)]))
    const map = new Map(seal.map(([n], i) => [n, Buffer.concat([Buffer.from(DPAPI_HEADER, 'latin1'), Buffer.from(sealed[i].toString('base64'), 'latin1')])]))
    for (const [n, b] of entries) put(n, map.get(n) ?? Buffer.from(b))
  }
  return {
    kind,
    has: (name) => existsSync(path(name)),
    read: (name) => readMany([name])[0],
    readMany,
    write: (name, bytes) => writeMany([[name, bytes]]),
    writeMany,
    /** Whether an entry is stored protected (for diagnostics; never reveals content). */
    protectedEntry: (name) => existsSync(path(name)) && isProtected(readFileSync(path(name))),
  }
}

/** F03-D name kept for callers and labs: the plain file store. */
export const createFileKeyStore = (dataDir) => createKeyStore(dataDir, 'file')
