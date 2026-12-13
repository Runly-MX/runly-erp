import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { generateCreateTableSql } from '@runly/module-engine'
import { compileModule } from '../../index.js'

// Explicit disposable PostgreSQL only (needs uuidv7(), PostgreSQL 18); never the ERP database.
export const url = process.env.RUNLY_COMPUTED_TEST_DATABASE_URL
export const A = '0192f000-0000-7000-8000-00000000000a'
export const B = '0192f000-0000-7000-8000-00000000000b'

export async function mount(pool, definition, { auditBackend = null } = {}) {
  pg.types.setTypeParser(1082, (value) => value)
  const dir = await mkdtemp(join(process.cwd(), '.tmp-computed-'))
  const compiled = compileModule(definition)
  for (const file of compiled.files.filter((f) => /^(api|validators|models)\//.test(f.path))) {
    const path = join(dir, file.path)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, file.content)
  }
  for (const role of ['anon', 'authenticated']) await pool.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF; END $$`)
  await pool.query('CREATE EXTENSION IF NOT EXISTS unaccent')
  await pool.query('CREATE OR REPLACE FUNCTION public.atlas_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT public.unaccent($1) $$')
  const tables = []
  await pool.query('CREATE TABLE IF NOT EXISTS domain_event_outbox (id uuid PRIMARY KEY DEFAULT uuidv7(), company_id uuid, event text NOT NULL, payload jsonb, created_at timestamptz NOT NULL DEFAULT now())')
  await pool.query('TRUNCATE domain_event_outbox')
  for (const entity of definition.entities) {
    const model = (await import(pathToFileURL(join(dir, `models/${entity.key}.model.js`)))).default
    await pool.query(`DROP TABLE IF EXISTS ${model.tableName}`)
    for (const statement of generateCreateTableSql(model).split(/;\n/).filter(Boolean)) await pool.query(statement)
    tables.push(model.tableName)
  }
  // In-memory audit trail (the disposable database has no ERP tables) and a recording service double
  // for automations: what the tests assert on besides the rows.
  const audit = []
  const calls = []
  const build = (db) => ({
    $queryRaw: async (strings, ...values) => (await db.query(strings.reduce((text, part, i) => text + (i ? `$${i}` : '') + part, ''), values)).rows,
    $queryRawUnsafe: async (sql, ...values) => (await db.query(sql, values)).rows,
    $transaction: async (fn) => {
      const client = await pool.connect()
      try { await client.query('BEGIN'); const result = await fn(build(client)); await client.query('COMMIT'); return result } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
    },
    auditLog: auditBackend ? auditBackend(db) : {
      create: async ({ data }) => { const row = { id: `a${audit.length + 1}`, createdAt: new Date(), ...data }; audit.push(row); return row },
      update: async ({ where, data }) => Object.assign(audit.find((row) => row.id === where.id), data),
      findFirst: async ({ where }) => audit.filter((row) => row.entityType === where.entityType && row.companyId === where.companyId && row.metadata?.scope === where.metadata?.equals).at(-1) ?? null,
    },
    // A real table, so the outbox write rolls back with the transaction it belongs to.
    domainEventOutbox: { create: async ({ data }) => (await db.query('INSERT INTO domain_event_outbox (company_id, event, payload) VALUES ($1, $2, $3) RETURNING *', [data.companyId, data.event, JSON.stringify(data.payload)])).rows[0] },
    activity: { create: async () => ({}) }, userProfile: { findUnique: async () => null },
  })
  const services = { forRequest: () => ({ call: async (key, args) => { calls.push({ key, args }); return { ok: true } } }) }
  const slug = definition.key.split('.').pop()
  // company: tenant id; permissions: undefined = administrator, otherwise the granted keys.
  const client = async (entity, company, permissions, user = { id: '0192f000-0000-7000-8000-0000000000aa', displayName: 'Ana Pruebas' }, vars = {}) => {
    const pascal = entity[0].toUpperCase() + entity.slice(1)
    const factory = (await import(pathToFileURL(join(dir, `api/${entity}-routes.js`))))[`create${pascal}Router`]
    const router = factory({ prisma: build(pool), moduleContext: { moduleKey: definition.key, services }, requirePermission: () => async (c, next) => {
      c.set('companyId', company)
      c.set('userContext', { profile: user })
      c.set('userId', user.id)
      c.set('tenantContext', { isAdmin: permissions === undefined, permissionSet: new Set(permissions ?? []) })
      for (const [key, value] of Object.entries(vars)) c.set(key, value)
      await next()
    } })
    return async (method, path, body) => {
      const response = await router.request(`/${slug}/${entity}s${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      return { status: response.status, body: await response.json() }
    }
  }
  const cleanup = async () => { for (const table of tables) await pool.query(`DROP TABLE IF EXISTS ${table}`).catch(() => {}); await rm(dir, { recursive: true, force: true }) }
  const outbox = async () => (await pool.query('SELECT event, payload, company_id FROM domain_event_outbox ORDER BY created_at, id')).rows
  return { client, cleanup, build, audit, calls, outbox }
}



export const withPool = (fn) => async () => {
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  const pool = new pg.Pool({ connectionString: url, max: 20 })
  try { await fn(pool) } finally { await pool.end() }
}

