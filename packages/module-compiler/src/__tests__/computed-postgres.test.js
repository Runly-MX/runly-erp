import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { generateCreateTableSql } from '@runly/module-engine'
import { compileModule } from '../index.js'
import { compras } from './fixtures/compras-demo.js'
import { proyectos } from './fixtures/proyectos-demo.js'
import { inventario } from './fixtures/inventario-demo.js'

// Explicit disposable PostgreSQL only (needs uuidv7(), PostgreSQL 18); never the ERP database.
const url = process.env.RUNLY_COMPUTED_TEST_DATABASE_URL
const A = '0192f000-0000-7000-8000-00000000000a'
const B = '0192f000-0000-7000-8000-00000000000b'


async function mount(pool, definition) {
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
  for (const entity of definition.entities) {
    const model = (await import(pathToFileURL(join(dir, `models/${entity.key}.model.js`)))).default
    await pool.query(`DROP TABLE IF EXISTS ${model.tableName}`)
    for (const statement of generateCreateTableSql(model).split(/;\n/).filter(Boolean)) await pool.query(statement)
    tables.push(model.tableName)
  }
  const build = (db) => ({
    $queryRaw: async (strings, ...values) => (await db.query(strings.reduce((text, part, i) => text + (i ? `$${i}` : '') + part, ''), values)).rows,
    $transaction: async (fn) => {
      const client = await pool.connect()
      try { await client.query('BEGIN'); const result = await fn(build(client)); await client.query('COMMIT'); return result } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
    },
    auditLog: { create: async () => ({}) }, activity: { create: async () => ({}) }, userProfile: { findUnique: async () => null },
  })
  const slug = definition.key.split('.').pop()
  // company: tenant id; permissions: undefined = administrator, otherwise the granted keys.
  const client = async (entity, company, permissions) => {
    const pascal = entity[0].toUpperCase() + entity.slice(1)
    const factory = (await import(pathToFileURL(join(dir, `api/${entity}-routes.js`))))[`create${pascal}Router`]
    const router = factory({ prisma: build(pool), requirePermission: () => async (c, next) => {
      c.set('companyId', company)
      c.set('tenantContext', { isAdmin: permissions === undefined, permissionSet: new Set(permissions ?? []) })
      await next()
    } })
    return async (method, path, body) => {
      const response = await router.request(`/${slug}/${entity}s${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      return { status: response.status, body: await response.json() }
    }
  }
  const cleanup = async () => { for (const table of tables) await pool.query(`DROP TABLE IF EXISTS ${table}`).catch(() => {}); await rm(dir, { recursive: true, force: true }) }
  return { client, cleanup, build }
}


const withPool = (fn) => async () => {
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  const pool = new pg.Pool({ connectionString: url, max: 20 })
  try { await fn(pool) } finally { await pool.end() }
}

test('generated service computes formulas, enforces checks and unique constraints under concurrency', { skip: !url }, withPool(async (pool) => {
  const definition = compras()
  definition.entities[0].fields.push({ key: 'serie', type: 'text', label: 'Serie' })
  definition.entities[0].uniques.push({ name: 'serie_unica', fields: ['serie'] })
  const mounted = await mount(pool, definition)
  try {
    const api = await mounted.client('orden', A)
    const created = await api('POST', '', { folio: 'F-1', cantidad: 3, precio: 19.99, descuento: 10, subtotal: 999, total: 999 })
    assert.equal(created.status, 201)
    assert.equal(Number(created.body.data.subtotal), 53.973)
    assert.equal(Number(created.body.data.total), 62.61)

    const id = created.body.data.id
    const patched = await api('PATCH', `/${id}`, { descuento: 0, total: 1 })
    assert.equal(patched.status, 200)
    assert.equal(Number(patched.body.data.subtotal), 59.97)
    assert.equal(Number(patched.body.data.total), 69.57)

    await Promise.all([api('PATCH', `/${id}`, { cantidad: 10 }), api('PATCH', `/${id}`, { precio: 2 }), api('PATCH', `/${id}`, { descuento: 50 })])
    const final = (await api('GET', `/${id}`)).body.data
    assert.equal(Number(final.subtotal), final.cantidad * Number(final.precio) * (1 - Number(final.descuento) / 100))
    assert.equal(final.cantidad, 10)

    const bad = await api('POST', '', { folio: 'F-NEG', cantidad: -1, precio: 1, descuento: 0 })
    assert.equal(bad.status, 422)
    assert.equal(bad.body.error, 'La cantidad no puede ser negativa.')
    assert.equal((await api('PATCH', `/${id}`, { cantidad: -5 })).status, 422)

    const races = await Promise.all(Array.from({ length: 10 }, () => api('POST', '', { folio: 'RACE', cantidad: 1, precio: 1, descuento: 0 })))
    assert.equal(races.filter((r) => r.status === 201).length, 1)
    for (const loser of races.filter((r) => r.status !== 201)) { assert.equal(loser.status, 409); assert.equal(loser.body.error, 'Ese folio ya existe.') }

    const other = await mounted.client('orden', B)
    assert.equal((await other('POST', '', { folio: 'RACE', cantidad: 1, precio: 1, descuento: 0 })).status, 201, 'same folio is free in another company')
    for (let i = 0; i < 2; i++) assert.equal((await api('POST', '', { folio: `N-${i}`, cantidad: 1, precio: 1, descuento: 0 })).status, 201, 'NULL serie never collides')

    const winner = races.find((r) => r.status === 201).body.data.id
    assert.equal((await api('PATCH', `/${winner}/enabled`, { enabled: false })).status, 200)
    assert.equal((await api('POST', '', { folio: 'RACE', cantidad: 2, precio: 1, descuento: 0 })).status, 201, 'disabling frees the value')
    const reenable = await api('PATCH', `/${winner}/enabled`, { enabled: true })
    assert.equal(reenable.status, 409)
    assert.equal(reenable.body.error, 'Ese folio ya existe.')

    const totals = (await api('GET', '?sortBy=total&sortDir=desc')).body.data.map((row) => Number(row.total))
    assert.deepEqual(totals, [...totals].sort((a, b) => b - a))
  } finally { await mounted.cleanup() }
}))

test('inventory demo: unique serial, unique code per branch, stock value and quantity rule', { skip: !url }, withPool(async (pool) => {
  const mounted = await mount(pool, inventario())
  try {
    const api = await mounted.client('articulo', A)
    const base = { codigo: 'C1', sucursal: 'Norte', serie: 'S-1', existencias: 4, costo: 12.5 }
    const created = await api('POST', '', base)
    assert.equal(created.status, 201)
    assert.equal(Number(created.body.data.valor), 50)
    assert.equal((await api('POST', '', { ...base, codigo: 'C2' })).body.error, 'Ese número de serie ya está registrado.')
    assert.equal((await api('POST', '', { ...base, serie: 'S-2' })).body.error, 'Ya existe ese código en la sucursal.')
    assert.equal((await api('POST', '', { ...base, serie: 'S-3', sucursal: 'Sur' })).status, 201, 'the same code in another branch is allowed')
    assert.equal((await api('POST', '', { ...base, codigo: 'C9', serie: 'S-9', existencias: -1 })).status, 422)
    assert.equal((await api('POST', '', { codigo: 'C10', sucursal: 'Norte' })).status, 201, 'optional fields can be empty')
    const id = created.body.data.id
    assert.equal((await api('PATCH', `/${id}`, { serie: 'S-3' })).status, 409)
    assert.equal(Number((await api('PATCH', `/${id}`, { existencias: 10 })).body.data.valor), 125)
  } finally { await mounted.cleanup() }
}))

test('projects demo: rollups refresh in the transaction of every task write and stay consistent under concurrency', { skip: !url }, withPool(async (pool) => {
  const mounted = await mount(pool, proyectos())
  try {
    const proyectosApi = await mounted.client('proyecto', A)
    const tareasApi = await mounted.client('tarea', A)
    const project = (await proyectosApi('POST', '', { nombre: 'P1', horas_estimadas: 40 })).body.data
    assert.equal(project.tareas, 0)
    assert.equal(Number(project.horas_reales), 0)
    const read = async () => (await proyectosApi('GET', `/${project.id}`)).body.data

    const first = (await tareasApi('POST', '', { titulo: 'T1', horas: 5, proyecto: project.id })).body.data
    await tareasApi('POST', '', { titulo: 'T2', horas: 7.5, proyecto: project.id })
    let now = await read()
    assert.equal(now.tareas, 2)
    assert.equal(Number(now.horas_reales), 12.5)
    assert.equal(Number(now.mayor_tarea), 7.5)
    assert.equal(Number(now.avance), 31.3, 'a formula that reads a rollup is recomputed with it')

    // 20 simultaneous task creations: no lost update
    await Promise.all(Array.from({ length: 20 }, (_, i) => tareasApi('POST', '', { titulo: `C${i}`, horas: 1, proyecto: project.id })))
    now = await read()
    assert.equal(now.tareas, 22)
    assert.equal(Number(now.horas_reales), 32.5)

    // editing hours, moving a task to another project and disabling it all refresh both sides
    await tareasApi('PATCH', `/${first.id}`, { horas: 15 })
    assert.equal(Number((await read()).horas_reales), 42.5)
    const other = (await proyectosApi('POST', '', { nombre: 'P2', horas_estimadas: 10 })).body.data
    await tareasApi('PATCH', `/${first.id}`, { proyecto: other.id })
    assert.equal(Number((await read()).horas_reales), 27.5)
    assert.equal(Number((await proyectosApi('GET', `/${other.id}`)).body.data.horas_reales), 15)
    await tareasApi('PATCH', `/${first.id}/enabled`, { enabled: false })
    assert.equal(Number((await proyectosApi('GET', `/${other.id}`)).body.data.horas_reales), 0)

    // clients cannot write a rollup
    const forced = await proyectosApi('PATCH', `/${project.id}`, { nombre: 'P1b', horas_reales: 999, tareas: 999 })
    assert.equal(forced.body.data.tareas, 21)

    // without permission to read tasks, the aggregates of tasks are hidden and cannot be used to sort
    const restricted = await mounted.client('proyecto', A, ['proyectos_demo.proyecto.read'])
    const hidden = (await restricted('GET', `/${project.id}`)).body.data
    assert.equal(hidden.horas_reales, null)
    assert.equal(hidden.tareas, null)
    assert.equal(hidden.avance, null, 'a formula that reads a restricted rollup is restricted too')
    assert.equal(hidden.mayor_tarea, null)
    const sortAttempt = await restricted('GET', '?sortBy=avance&sortDir=desc')
    assert.equal(sortAttempt.status, 200)
    assert.ok(sortAttempt.body.data.every((row) => row.avance === null), 'cannot sort by a restricted formula to infer its order')
    assert.equal(hidden.nombre, 'P1b')
    const allowed = await mounted.client('proyecto', A, ['proyectos_demo.proyecto.read', 'proyectos_demo.tarea.read'])
    assert.equal((await allowed('GET', `/${project.id}`)).body.data.tareas, 21)

    // another company cannot attach records to these rollups
    const foreign = await mounted.client('tarea', B)
    const foreignTask = await foreign('POST', '', { titulo: 'X', horas: 100, proyecto: project.id })
    assert.equal(foreignTask.status, 400, 'a task cannot point to a project of another company')
    assert.equal((await read()).tareas, 21)
  } finally { await mounted.cleanup() }
}))

test('refresh backfills formulas and rollups of rows written before they existed (definition change)', { skip: !url }, withPool(async (pool) => {
  const { createModuleComputedRefreshService } = await import('../../../../apps/api/src/services/module-computed-refresh-service.js')
  const definition = proyectos()
  const mounted = await mount(pool, definition)
  try {
    // Rows inserted by raw SQL: as if they predated the computed fields.
    const [project] = (await pool.query(`INSERT INTO proyectos_demo_proyecto (company_id, nombre, horas_estimadas) VALUES ($1, 'Viejo', 20) RETURNING id`, [A])).rows
    for (const hours of [4, 6]) await pool.query(`INSERT INTO proyectos_demo_tarea (company_id, titulo, horas, proyecto) VALUES ($1, 'T', $2, $3)`, [A, hours, project.id])
    await pool.query(`INSERT INTO proyectos_demo_tarea (company_id, titulo, horas, proyecto, enabled) VALUES ($1, 'Off', 50, $2, false)`, [A, project.id])
    const models = await Promise.all(definition.entities.map(async (entity) => {
      const compiled = compileModule(definition)
      const source = compiled.files.find((f) => f.path === `models/${entity.key}.model.js`).content
      const dir = await mkdtemp(join(process.cwd(), '.tmp-model-'))
      try {
        await writeFile(join(dir, 'm.mjs'), source)
        return (await import(pathToFileURL(join(dir, 'm.mjs')))).default
      } finally { await rm(dir, { recursive: true, force: true }) }
    }))
    const service = createModuleComputedRefreshService({ prisma: { $executeRawUnsafe: async (sql, ...v) => (await pool.query(sql, v)).rowCount, $queryRawUnsafe: async (sql, ...v) => (await pool.query(sql, v)).rows } })
    const report = await service.refreshModels({ models })
    assert.equal(report.proyectos_demo_proyecto.updated, 1)
    const row = (await pool.query('SELECT * FROM proyectos_demo_proyecto WHERE id = $1', [project.id])).rows[0]
    assert.equal(Number(row.horas_reales), 10)
    assert.equal(Number(row.tareas), 2)
    assert.equal(Number(row.avance), 50)
    assert.equal((await service.refreshModels({ models })).proyectos_demo_proyecto.updated, 0, 'a second unconditional run changes nothing')

    // Targeted: the same definition, or a purely visual change, recomputes nothing.
    const previous = new Map(models.map((m) => [m.tableName, JSON.parse(JSON.stringify(m))]))
    assert.deepEqual(await service.refreshModels({ models, previous }), {})
    const relabeled = JSON.parse(JSON.stringify(models))
    relabeled[0].label = 'Otro nombre'
    relabeled[0].fields.find((f) => f.name === 'nombre').label = 'Título'
    assert.deepEqual(await service.refreshModels({ models: relabeled, previous }), {})

    // A changed formula recomputes only that formula (and what reads it), over all existing rows.
    const edited = JSON.parse(JSON.stringify(models))
    const avance = edited[0].fields.find((f) => f.name === 'avance')
    avance.formula = { version: 1, tree: { op: 'mul', args: [{ field: 'horas_reales' }, { value: 2 }] } }
    const changedReport = await service.refreshModels({ models: edited, previous })
    assert.deepEqual(changedReport.proyectos_demo_proyecto.formulas, ['avance'])
    assert.deepEqual(changedReport.proyectos_demo_proyecto.rollups, [])
    assert.equal(changedReport.proyectos_demo_proyecto.updated, 1)
    assert.equal(Number((await pool.query('SELECT avance FROM proyectos_demo_proyecto WHERE id = $1', [project.id])).rows[0].avance), 20)

    // A changed rollup recomputes the rollup and the formulas that read it.
    const rolled = JSON.parse(JSON.stringify(models))
    rolled[0].fields.find((f) => f.name === 'horas_reales').rollup.aggregate = 'max'
    const rolledReport = await service.refreshModels({ models: rolled, previous })
    assert.deepEqual(rolledReport.proyectos_demo_proyecto.rollups, ['horas_reales'])
    assert.deepEqual(rolledReport.proyectos_demo_proyecto.formulas, ['avance'])
  } finally { await mounted.cleanup() }
}))

test('activating a unique constraint over duplicated data reports the conflicts and changes nothing', { skip: !url }, withPool(async (pool) => {
  const { createModuleSchemaMigrationService } = await import('../../../../apps/api/src/services/module-schema-migration-service.js')
  const withUniques = inventario()
  const without = inventario()
  delete without.entities[0].uniques
  const load = async (definition) => {
    const compiled = compileModule(definition)
    const dir = await mkdtemp(join(process.cwd(), '.tmp-model-'))
    try {
      await writeFile(join(dir, 'm.mjs'), compiled.files.find((f) => f.path === 'models/articulo.model.js').content)
      return (await import(pathToFileURL(join(dir, 'm.mjs')))).default
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
  const mounted = await mount(pool, without)
  try {
    const previous = await load(without)
    const desired = await load(withUniques)
    await pool.query(`INSERT INTO inventario_demo_articulo (company_id, codigo, sucursal, serie) VALUES ($1, 'A', 'N', 'DUP'), ($1, 'B', 'N', 'DUP'), ($1, 'C', 'N', 'OK'), ($1, 'D', 'N', NULL), ($1, 'E', 'N', NULL)`, [A])
    const db = {
      $queryRawUnsafe: async (sql, ...v) => (await pool.query(sql, v)).rows,
      runlyModel: { findMany: async () => [{ name: 'articulo', tableName: previous.tableName, schema: previous, fields: [] }] },
      moduleMigration: { findMany: async () => [] },
    }
    const service = createModuleSchemaMigrationService({ prisma: db })
    const plan = await service.planModuleSchemaMigration({ moduleKey: 'custom.inventario_demo', desiredModels: [desired], moduleRow: { status: 'INSTALLED', version: '1.0.0' } })
    const blocked = plan.operations.filter((op) => op.type === 'ADD_INDEX')
    assert.equal(blocked.length, 2)
    const serie = blocked.find((op) => op.index.fields.includes('serie'))
    assert.equal(serie.safety, 'NEEDS_CHECK')
    assert.equal(serie.failingRows, 1, 'one group of duplicated values (NULLs are not duplicates)')
    assert.equal(serie.conflicts[0].values[1], 'DUP')
    assert.equal(serie.conflicts[0].count, 2)
    assert.equal(serie.conflicts[0].ids.length, 2)
    assert.equal(plan.canAutoApply, false)
    assert.deepEqual(plan.sql, [])
    assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM inventario_demo_articulo`)).rows[0].n, 5, 'no record was touched')

    // once the owner fixes the data, the same plan applies and the live index matches the declaration
    await pool.query(`UPDATE inventario_demo_articulo SET serie = 'FIXED' WHERE codigo = 'B'`)
    const ready = await service.planModuleSchemaMigration({ moduleKey: 'custom.inventario_demo', desiredModels: [desired], moduleRow: { status: 'INSTALLED', version: '1.0.0' } })
    assert.equal(ready.canAutoApply, true)
    for (const statement of ready.sql) await pool.query(statement)
    assert.match(ready.sql.join('\n'), /WHERE "enabled"/)
    const again = await service.planModuleSchemaMigration({ moduleKey: 'custom.inventario_demo', desiredModels: [desired], moduleRow: { status: 'INSTALLED', version: '1.0.0' } })
    const pending = again.operations.filter((op) => op.type === 'ADD_INDEX' || op.type === 'DROP_INDEX')
    assert.deepEqual(pending, [], 'the partial unique index is recognised as already applied')
  } finally { await mounted.cleanup() }
}))
