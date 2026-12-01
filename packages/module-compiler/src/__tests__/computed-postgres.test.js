import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { generateCreateTableSql } from '@runly/module-engine'
import { compileModule } from '../index.js'
import { compras } from './fixtures/compras-demo.js'

// Explicit disposable PostgreSQL only (needs uuidv7(), PostgreSQL 18); never the ERP database.
const url = process.env.RUNLY_COMPUTED_TEST_DATABASE_URL
const A = '0192f000-0000-7000-8000-00000000000a'
const B = '0192f000-0000-7000-8000-00000000000b'

test('generated service computes formulas, enforces checks and unique constraints under concurrency', { skip: !url }, async () => {
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  const pool = new pg.Pool({ connectionString: url, max: 20 })
  pg.types.setTypeParser(1082, (value) => value)
  const dir = await mkdtemp(join(process.cwd(), '.tmp-computed-'))
  try {
    const definition = compras()
    definition.entities[0].fields.push({ key: 'serie', type: 'text', label: 'Serie' })
    definition.entities[0].uniques.push({ name: 'serie_por_sucursal', fields: ['serie'] })
    const compiled = compileModule(definition)
    for (const file of compiled.files.filter((f) => /^(api|validators|models)\//.test(f.path))) {
      const path = join(dir, file.path)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, file.content)
    }
    const model = (await import(pathToFileURL(join(dir, 'models/orden.model.js')))).default
    for (const role of ['anon', 'authenticated']) await pool.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF; END $$`)
    await pool.query('CREATE EXTENSION IF NOT EXISTS unaccent')
    await pool.query('CREATE OR REPLACE FUNCTION public.atlas_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT public.unaccent($1) $$')
    await pool.query('DROP TABLE IF EXISTS compras_demo_orden')
    for (const statement of generateCreateTableSql(model).split(/;\n/).filter(Boolean)) await pool.query(statement)

    const build = (db) => ({
      $queryRaw: async (strings, ...values) => (await db.query(strings.reduce((text, part, i) => text + (i ? `$${i}` : '') + part, ''), values)).rows,
      $transaction: async (fn) => {
        const client = await pool.connect()
        try { await client.query('BEGIN'); const result = await fn(build(client)); await client.query('COMMIT'); return result } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
      },
      auditLog: { create: async () => ({}) }, activity: { create: async () => ({}) }, userProfile: { findUnique: async () => null },
    })
    const { createOrdenRouter } = await import(pathToFileURL(join(dir, 'api/orden-routes.js')))
    const app = (company) => createOrdenRouter({ prisma: build(pool), requirePermission: () => async (c, next) => { c.set('companyId', company); await next() } })
    const api = app(A)
    const send = async (router, method, path, body) => {
      const response = await router.request(`/compras_demo/ordens${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      return { status: response.status, body: await response.json() }
    }

    // create: formulas computed on the server, a client-sent value is ignored
    const created = await send(api, 'POST', '', { folio: 'F-1', cantidad: 3, precio: 19.99, descuento: 10, subtotal: 999, total: 999 })
    assert.equal(created.status, 201)
    assert.equal(Number(created.body.data.subtotal), 53.973)
    assert.equal(Number(created.body.data.total), 62.61)

    // update recomputes from the stored row plus the change
    const id = created.body.data.id
    const patched = await send(api, 'PATCH', `/${id}`, { descuento: 0, total: 1 })
    assert.equal(patched.status, 200)
    assert.equal(Number(patched.body.data.subtotal), 59.97)
    assert.equal(Number(patched.body.data.total), 69.57)

    // concurrent updates of different fields end up consistent with the final record
    await Promise.all([send(api, 'PATCH', `/${id}`, { cantidad: 10 }), send(api, 'PATCH', `/${id}`, { precio: 2 }), send(api, 'PATCH', `/${id}`, { descuento: 50 })])
    const final = (await send(api, 'GET', `/${id}`)).body.data
    assert.equal(Number(final.subtotal), final.cantidad * Number(final.precio) * (1 - Number(final.descuento) / 100))
    assert.equal(final.cantidad, 10)
    assert.equal(Number(final.precio), 2)

    // check rule
    const bad = await send(api, 'POST', '', { folio: 'F-NEG', cantidad: -1, precio: 1, descuento: 0 })
    assert.equal(bad.status, 422)
    assert.equal(bad.body.error, 'La cantidad no puede ser negativa.')
    assert.equal((await send(api, 'PATCH', `/${id}`, { cantidad: -5 })).status, 422)

    // unique: ten simultaneous creates, exactly one wins, the rest get the declared message
    const races = await Promise.all(Array.from({ length: 10 }, () => send(api, 'POST', '', { folio: 'RACE', cantidad: 1, precio: 1, descuento: 0 })))
    assert.equal(races.filter((r) => r.status === 201).length, 1)
    for (const loser of races.filter((r) => r.status !== 201)) { assert.equal(loser.status, 409); assert.equal(loser.body.error, 'Ese folio ya existe.') }

    // tenant isolation: the same folio is free in another company
    assert.equal((await send(app(B), 'POST', '', { folio: 'RACE', cantidad: 1, precio: 1, descuento: 0 })).status, 201)

    // NULLs do not collide
    for (let i = 0; i < 2; i++) assert.equal((await send(api, 'POST', '', { folio: `N-${i}`, cantidad: 1, precio: 1, descuento: 0 })).status, 201)

    // soft delete frees the value; re-enabling the old record while another holds it fails with the message
    const winner = races.find((r) => r.status === 201).body.data.id
    assert.equal((await send(api, 'PATCH', `/${winner}/enabled`, { enabled: false })).status, 200)
    const reuse = await send(api, 'POST', '', { folio: 'RACE', cantidad: 2, precio: 1, descuento: 0 })
    assert.equal(reuse.status, 201)
    const reenable = await send(api, 'PATCH', `/${winner}/enabled`, { enabled: true })
    assert.equal(reenable.status, 409)
    assert.equal(reenable.body.error, 'Ese folio ya existe.')

    // computed columns sort in SQL because they are stored
    const sorted = await send(api, 'GET', '?sortBy=total&sortDir=desc')
    const totals = sorted.body.data.map((row) => Number(row.total))
    assert.deepEqual(totals, [...totals].sort((a, b) => b - a))
  } finally {
    await pool.query('DROP TABLE IF EXISTS compras_demo_orden').catch(() => {})
    await pool.end()
    await rm(dir, { recursive: true, force: true })
  }
})
