// F03-E: small pieces of the Runly Edge service host: layout, config, status, rotating logs, redaction.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, rmSync, statfsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Installed layout: <install>/app/runly-edge.mjs (this bundle), <install>/pgsql, <install>/runtime/node.exe. */
export function layout(appDir = dirname(fileURLToPath(import.meta.url))) {
  const install = dirname(appDir)
  return {
    install, app: appDir, pgHome: join(install, 'pgsql'), edgeCli: join(appDir, 'edge.mjs'), ui: join(appDir, 'ui'),
    migrations: join(appDir, 'migrations'), shim: join(appDir, 'sql', 'edge-postgres-compat.sql'), prismaCli: join(appDir, 'node_modules', 'prisma', 'build', 'index.js'),
    manifest: join(install, 'manifest.json'),
  }
}
export function dataLayout(data) {
  return { data, config: join(data, 'config.json'), status: join(data, 'status.json'), edge: join(data, 'edge'), pg: join(data, 'pg'), logs: join(data, 'logs'),
    control: join(data, 'control'), setupState: join(data, 'setup-state.json'), token: join(data, 'admin.token'), recoveryPub: join(data, 'recovery.pub.json'), upgrade: join(data, 'upgrade') }
}
export const readJson = (f, fallback = null) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return fallback } }
export const writeJson = (f, v) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 1)); renameSync(`${f}.tmp`, f) }

export const DEFAULT_CONFIG = Object.freeze({ v: 1, edgePort: 8443, adminPort: 8640, pgPort: 55432, host: '0.0.0.0', keystore: process.platform === 'win32' ? 'dpapi' : 'file', backup: null })

/** Size-rotated log (5 files x 5 MB): never grows without bound, never blocks the service on a full log. */
export function rotatingLog(file, { max = 5 * 1024 * 1024, keep = 5 } = {}) {
  mkdirSync(dirname(file), { recursive: true })
  return (line) => {
    try {
      if (existsSync(file) && statSync(file).size > max) {
        for (let i = keep - 1; i >= 1; i--) if (existsSync(`${file}.${i}`)) renameSync(`${file}.${i}`, `${file}.${i + 1}`)
        if (existsSync(`${file}.${keep}`)) rmSync(`${file}.${keep}`)
        renameSync(file, `${file}.1`)
      }
      appendFileSync(file, `${new Date().toISOString()} ${redact(String(line)).trimEnd()}\n`)
    } catch { /* a log problem never stops the service */ }
  }
}

/** Removes anything that looks like a secret before it is logged or exported. */
export function redact(text) {
  return String(text)
    .replace(/postgres(ql)?:\/\/([^:@/\s]+):[^@\s]+@/gi, 'postgresql://$2:***@')
    .replace(/(authorization|bearer|password|pin|token|pkcs8|secret|PGPASSWORD)(["'\s:=]+)[^\s"',}]+/gi, '$1$2***')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[clave privada omitida]')
    .replace(/MC4CAQAw[A-Za-z0-9+/=_-]{20,}/g, '[clave privada omitida]')
}

export function freeBytes(dir) {
  try { const s = statfsSync(existsSync(dir) ? dir : dirname(dir)); return Number(s.bavail) * Number(s.bsize) } catch { return null }
}
