// F03-E: database provisioning for a native Runly Edge. The REAL Prisma migration chain (never `migrate diff`), with
// the committed bytes of each migration (git blobs, LF) packed at build time, applied by `prisma migrate deploy`
// after the plain-PostgreSQL compatibility shim. A failed (partial) migration blocks the start: the Edge never serves
// commerce on an incompatible or half-migrated schema.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { createHash } from 'node:crypto'

/** Packs prisma/schema.prisma + every migration at `rev` from git objects (exact committed bytes) into `out`. */
export function packMigrations({ repo, rev = 'HEAD', out }) {
  const list = execFileSync('git', ['ls-tree', '-r', '--name-only', rev, 'prisma/migrations', 'prisma/schema.prisma'], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean)
  const blobs = execFileSync('git', ['cat-file', '--batch'], { cwd: repo, input: list.map((f) => `${rev}:${f}`).join('\n') + '\n', maxBuffer: 512 * 1024 * 1024 })
  let at = 0
  const manifest = []
  for (const f of list) {
    const nl = blobs.indexOf(0x0a, at), [, , size] = blobs.subarray(at, nl).toString().split(' ')
    const body = blobs.subarray(nl + 1, nl + 1 + Number(size)); at = nl + 1 + Number(size) + 1
    const dest = join(out, f.replace(/^prisma\//, ''))
    mkdirSync(dirname(dest), { recursive: true }); writeFileSync(dest, body)
    manifest.push({ file: f, sha256: createHash('sha256').update(body).digest('hex') })
  }
  writeFileSync(join(out, 'prisma.config.mjs'), 'export default { schema: "schema.prisma", migrations: { path: "migrations" }, datasource: { url: process.env.DIRECT_URL } };\n')
  writeFileSync(join(out, 'migrations.manifest.json'), JSON.stringify({ rev: execFileSync('git', ['rev-parse', rev], { cwd: repo, encoding: 'utf8' }).trim(), files: manifest }, null, 1))
  return { files: manifest.length, migrations: manifest.filter((m) => m.file.endsWith('migration.sql')).length }
}

/** Applies shim + `prisma migrate deploy`. `psql(sql)` runs SQL as the owner; returns { ok, applied, output }. */
export function deployMigrations({ dir, url, prismaCli, psql, shim }) {
  psql(readFileSync(shim, 'utf8'))
  const r = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy', '--config', join(dir, 'prisma.config.mjs')], { cwd: dir, env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const output = `${r.stdout}${r.stderr}`
  return { ok: r.status === 0, applied: (output.match(/migrations? have been applied|Applying migration/g) ?? []).length, output: output.trim().split('\n').slice(-6).join('\n') }
}

/** Migration state from _prisma_migrations: failed (partial) rows block; pending = packed but not applied. */
export async function migrationState({ query, dir }) {
  const packed = JSON.parse(readFileSync(join(dir, 'migrations.manifest.json'), 'utf8')).files.filter((f) => f.file.endsWith('migration.sql')).map((f) => f.file.split('/')[2])
  const exists = (await query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS e"))[0].e
  const rows = exists ? await query('SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations') : []
  const failed = rows.filter((r) => !r.finished_at && !r.rolled_back_at).map((r) => r.migration_name)
  const done = new Set(rows.filter((r) => r.finished_at).map((r) => r.migration_name))
  const unknown = [...done].filter((n) => !packed.includes(n))
  return { packed: packed.length, applied: done.size, pending: packed.filter((n) => !done.has(n)), failed, newerThanBinary: unknown, compatible: !failed.length && !unknown.length && packed.every((n) => done.has(n)) }
}
export const shimPath = (base) => join(base, 'sql', 'edge-postgres-compat.sql')
export const hasPacked = (dir) => existsSync(join(dir, 'migrations.manifest.json'))
