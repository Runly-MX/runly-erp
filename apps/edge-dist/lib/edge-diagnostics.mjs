// F03-E: sanitized support report. Contains NO private key, password, token, database URL or business data:
// only versions, states, counters, public identifiers and the redacted tail of the logs.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { cpus, freemem, release, totalmem, uptime, platform, arch } from 'node:os'
import { readJson, redact, freeBytes } from './edge-supervisor-util.mjs'
import { migrationState } from './edge-migrations.mjs'

const tail = (file, lines = 80) => { try { return redact(readFileSync(file, 'utf8')).split('\n').slice(-lines).join('\n') } catch { return null } }

export async function diagnostics({ D, L, status, query, config, version }) {
  const edgeState = readJson(join(D.edge, 'edge.json'))
  let claims = null
  try { claims = JSON.parse(Buffer.from(edgeState.identity.split('.')[0], 'base64url').toString('utf8')) } catch { /* no identity yet */ }
  const backups = config.backup?.dir && existsSync(config.backup.dir) ? readdirSync(config.backup.dir).filter((f) => f.endsWith('.rbk')).map((f) => ({ name: f, bytes: statSync(join(config.backup.dir, f)).size })) : []
  const report = {
    kind: 'runly.edge.diagnostics/v1', generatedAt: new Date().toISOString(), version, manifest: readJson(L.manifest) ? { version: readJson(L.manifest).version, commit: readJson(L.manifest).commit } : null,
    host: { platform: platform(), arch: arch(), release: release(), cpus: cpus().length, memoryBytes: totalmem(), freeMemoryBytes: freemem(), uptimeS: Math.round(uptime()), node: process.version },
    config: { edgePort: config.edgePort, adminPort: config.adminPort, pgPort: config.pgPort, host: config.host, keystore: config.keystore, backup: config.backup ? { everyHours: config.backup.everyHours, keep: config.backup.keep, dirSet: true } : null },
    service: status ? { state: status.state, blocked: status.blocked ?? null, startedAt: status.startedAt, pg: status.pg, edge: status.edge ? { restarts: status.edge.restarts, mode: status.edge.mode, startMs: status.edge.startMs } : null, backup: status.backup ? { ok: status.backup.ok, at: status.backup.at, bytes: status.backup.bytes, ms: status.backup.ms, code: status.backup.code ?? null } : null, errors: status.errors ?? [] } : null,
    identity: claims ? { edgeId: claims.edgeId, mode: claims.mode, generation: claims.generation, fingerprint: edgeState.caFingerprint ?? null } : null,
    setup: readJson(D.setupState)?.steps ? Object.fromEntries(Object.entries(readJson(D.setupState).steps).map(([k, v]) => [k, { at: v.at }])) : null,
    storage: { dataFreeBytes: freeBytes(D.data), backupFreeBytes: config.backup?.dir ? freeBytes(config.backup.dir) : null, backups: backups.length, backupBytes: backups.reduce((s, b) => s + b.bytes, 0) },
    schema: null,
    logs: { service: tail(join(D.logs, 'service.log')), edge: tail(join(D.logs, 'edge.log'), 120), postgres: tail(join(D.pg, 'log', 'postgresql.log'), 40) ?? tail(join(D.logs, 'postgres-start.log'), 40) },
  }
  if (query) { try { const s = await migrationState({ query, dir: L.migrations }); report.schema = { packed: s.packed, applied: s.applied, pending: s.pending.length, failed: s.failed, newerThanBinary: s.newerThanBinary, compatible: s.compatible } } catch (e) { report.schema = { error: redact(e.message) } } }
  return report
}
