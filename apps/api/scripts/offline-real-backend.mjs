// F01-E laboratory backend: the REAL offline-device service/routers and the REAL catalog projection against a
// disposable PostgreSQL (own container, label runly.test=f01e, loopback only, tmpfs) carrying the current Prisma
// schema. Only the user session is stubbed (a fixed bearer token resolves to the seeded administrator).
// Never reads DATABASE_URL or .env. Synthetic data only.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { Hono } from 'hono'
import { createOfflineDevicesRouter, createOfflineDeviceSyncRouter } from '../src/routes/offline-devices.js'
import { createOfflineDeviceService } from '../src/services/offline-device-service.js'
import { createPosCommercialRouter } from '../src/routes/pos/pos-commercial-routes.js'
import { createPosCustomerRouter } from '../src/routes/pos/pos-customer-routes.js'
import { createPosStaffRouter } from '../src/routes/pos/pos-staff-routes.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const docker = (args, opts = {}) => execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts })

export async function startRealBackend({ products = 300, variableEvery = 10, empty = false, storage = null } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'runly-f01e-'))
  const name = `runly-f01e-${randomUUID().slice(0, 10)}`
  const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()
  docker(['run', '--pull=never', '--detach', '--rm', '--name', name, '--label', 'runly.test=f01e', '--label', `runly.session=${process.env.RUNLY_LAB_SESSION ?? name}`, '--label', 'runly.project=runly', '--label', `runly.commit=${commit}`, '--label', 'runly.purpose=offline-pos-test', '--label', `runly.expires=${new Date(Date.now() + 3600000).toISOString()}`, '--log-opt', 'max-size=10m', '--log-opt', 'max-file=3', '--tmpfs', '/var/lib/postgresql:rw', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=f01e', '-p', '127.0.0.1::5432', 'postgres:18-alpine'])
  const psql = (sql) => docker(['exec', '-i', name, 'psql', '-U', 'postgres', '-d', 'f01e', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql })
  let db, server
  const stop = async () => {
    await db?.$disconnect().catch(() => {})
    server?.close(); server?.closeAllConnections?.()
    const inspect=()=>spawnSync('docker',['inspect','--format','{{index .Config.Labels "runly.test"}}',name],{encoding:'utf8'})
    const current=inspect()
    if(current.status===0){
      if(current.stdout.trim()!=='f01e')throw new Error('LAB_CONTAINER_OWNER_MISMATCH')
      docker(['stop',name])
      // `--rm` removes the container asynchronously after `docker stop` returns: wait for it (up to 10 s).
      let remaining=inspect()
      for(let i=0;i<20&&remaining.status===0;i++){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500);remaining=inspect()}
      if(remaining.status===0||!/No such (object|container)/i.test(remaining.stderr))throw new Error('LAB_CONTAINER_CLEANUP_FAILED')
    }else if(!/No such (object|container)/i.test(current.stderr))throw new Error('LAB_CONTAINER_INSPECTION_FAILED')
    rmSync(temp, { recursive: true, force: true })
  }
  try {
    for (let i = 0; i < 120; i++) { if (spawnSync('docker', ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'f01e'], { stdio: 'ignore' }).status === 0) break; await new Promise((r) => setTimeout(r, 250)) }
    const port = docker(['port', name, '5432/tcp']).trim()
    if (!/^127\.0\.0\.1:\d+$/.test(port)) throw new Error('Non-loopback test binding')
    writeFileSync(join(temp, 'prisma.config.mjs'), `export default { schema: ${JSON.stringify(join(root, 'prisma/schema.prisma'))}, datasource: { url: "postgresql://postgres@127.0.0.1:1/f01e" } };`)
    psql(execFileSync(process.execPath, [join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', join(root, 'prisma/schema.prisma'), '--script', '--config', join(temp, 'prisma.config.mjs')], { cwd: temp, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }))
    // The schema diff carries no triggers: add the F05-B guard that keeps published template versions immutable.
    const tpl = readFileSync(join(root, 'prisma/migrations/20270216000000_pos_receipt_templates/migration.sql'), 'utf8')
    psql(tpl.slice(tpl.indexOf('CREATE FUNCTION pos_receipt_template_version_immutable'), tpl.indexOf('CREATE TABLE "pos_receipt_template_assignment"')))
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres@${port}/f01e` }) })
    const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text id`)[0].id
    // F03-C: a bare database with the current schema (a hybrid Edge receives everything from its central instance).
    if (empty) return { databaseUrl: `postgresql://postgres@${port}/f01e`, db, uuid, stop, sql: psql }

    // Tenant: administrator (can provision/revoke), supervisor and cashier (terminal use), outlets, settings, catalog.
    const perm = {}
    for (const key of ['identity.devices.read', 'identity.devices.provision', 'identity.devices.revoke', 'pos.terminal.use', 'pos.orders.create', 'pos.discounts.apply', 'pos.caja.operate', 'pos.caja.close', 'pos.cash.manage', 'pos.orders.read', 'pos.settings.manage', 'pos.admin.read', 'pos.admin.update', 'pos.refunds.create', 'pos.receipts.reprint', 'pos.print.exception']) perm[key] = await db.permission.upsert({ where: { key }, update: {}, create: { key, name: key } })
    const company = await db.company.create({ data: { id: await uuid(), name: 'Empresa de laboratorio', slug: `lab-${Date.now()}` } })
    const role = async (key, keys) => { const r = await db.role.create({ data: { id: await uuid(), companyId: company.id, key, name: key } }); for (const k of keys) await db.rolePermission.create({ data: { roleId: r.id, permissionId: perm[k].id } }); return r }
    const adminRole = await role('lab-admin', ['identity.devices.read', 'identity.devices.provision', 'identity.devices.revoke', 'pos.terminal.use', 'pos.orders.create', 'pos.discounts.apply', 'pos.caja.operate', 'pos.caja.close', 'pos.cash.manage', 'pos.orders.read', 'pos.settings.manage', 'pos.admin.read', 'pos.admin.update', 'pos.refunds.create', 'pos.receipts.reprint', 'pos.print.exception'])
    const cashRole = await role('lab-cashier', ['pos.terminal.use', 'pos.orders.create', 'pos.discounts.apply', 'pos.caja.operate', 'pos.caja.close', 'pos.cash.manage', 'pos.orders.read', 'pos.refunds.create'])
    const plainRole = await role('lab-cashier-plain', ['pos.terminal.use', 'pos.orders.create', 'pos.caja.operate'])
    const noRole = await role('lab-none', [])
    const user = async (displayName, r) => { const p = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), email: `${displayName}-${Date.now()}@example.test`, displayName } }); await db.membership.create({ data: { companyId: company.id, userId: p.id, roleId: r.id } }); return p.id }
    const users = { admin: await user('Administrador', adminRole), supervisor: await user('Supervisor', adminRole), cashier: await user('Cajero', cashRole), plain: await user('Cajero sin descuentos', plainRole), nobody: await user('Sin permiso', noRole) }
    const outletA = await db.posOutlet.create({ data: { id: await uuid(), companyId: company.id, name: 'Sucursal Centro', mode: 'RETAIL' } })
    const outletB = await db.posOutlet.create({ data: { id: await uuid(), companyId: company.id, name: 'Sucursal Norte', mode: 'RETAIL' } })
    await db.posSettings.create({ data: { companyId: company.id, mode: 'RETAIL', currency: 'MXN', defaultTaxRate: 16, pricesIncludeTax: true } })
    const cat = await db.catalogCategory.create({ data: { id: await uuid(), companyId: company.id, name: 'Abarrotes', slug: 'abarrotes' } })
    const pad = (i) => String(i).padStart(6, '0')
    const ids = { simple: [], variable: [] }
    const rows = [], vrows = []
    for (let i = 0; i < products; i++) {
      const id = await uuid()
      const variable = i % variableEvery === 0
      rows.push({ id, companyId: company.id, categoryId: cat.id, productType: variable ? 'VARIABLE' : 'SIMPLE', name: `Producto ${i} Ñandú`, slug: `p-${i}`, sku: variable ? null : `SKU-${pad(i)}`, barcode: variable ? null : `750${String(i).padStart(10, '0')}`, price: 10 + (i % 90), comparePrice: 99, currency: 'MXN', description: 'texto interno', weight: 1.5, stock: 7 + i, trackStock: false, attributes: [] })
      ;(variable ? ids.variable : ids.simple).push(id)
      if (variable) for (const [k, size] of ['Chica', 'Grande'].entries()) vrows.push({ id: null, companyId: company.id, productId: id, optionValues: { Talla: size }, sku: `SKU-${pad(i)}-${k}`, barcode: `751${String(i).padStart(7, '0')}${k}`, price: 20 + k, priceInherited: false })
    }
    for (let i = 0; i < rows.length; i += 2000) await db.catalogProduct.createMany({ data: rows.slice(i, i + 2000) })
    for (const v of vrows) v.id = await uuid()
    for (let i = 0; i < vrows.length; i += 2000) await db.catalogProductVariant.createMany({ data: vrows.slice(i, i + 2000) })
    await db.catalogProduct.update({ where: { id: ids.simple[1] }, data: { enabled: false } }) // inactive from the start
    await db.catalogPosAvailability.create({ data: { companyId: company.id, productId: ids.simple[2], outletId: outletA.id, enabled: false } }) // hidden at outlet A only

    // F05-B CP0: a second synthetic company on the same instance; `tenant.companyId` says which one the stubbed
    // session (administrator login, admin surface) acts in. Defaults keep every existing lab on the first company.
    const tenant = { companyId: company.id }
    const addCompany = async (name, n = 6) => {
      const co = await db.company.create({ data: { id: await uuid(), name, slug: `lab-${Date.now()}-${n}` } })
      const roleIn = async (key, keys) => { const r = await db.role.create({ data: { id: await uuid(), companyId: co.id, key, name: key } }); for (const k of keys) await db.rolePermission.create({ data: { roleId: r.id, permissionId: perm[k].id } }); return r }
      const a = await roleIn('lab-admin', Object.keys(perm)), cr = await roleIn('lab-cashier', ['pos.terminal.use', 'pos.orders.create', 'pos.caja.operate', 'pos.caja.close', 'pos.cash.manage', 'pos.orders.read', 'pos.refunds.create'])
      const userIn = async (displayName, r) => { const p = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), email: `${displayName}-${Date.now()}@example.test`, displayName } }); await db.membership.create({ data: { companyId: co.id, userId: p.id, roleId: r.id } }); return p.id }
      const coUsers = { supervisor: await userIn(`Supervisor ${name}`, a), cashier: await userIn(`Cajero ${name}`, cr) }
      await db.membership.create({ data: { companyId: co.id, userId: users.admin, roleId: a.id } })
      const outlet = await db.posOutlet.create({ data: { id: await uuid(), companyId: co.id, name: `Sucursal ${name}`, mode: 'RETAIL' } })
      await db.posSettings.create({ data: { companyId: co.id, mode: 'RETAIL', currency: 'MXN', defaultTaxRate: 16, pricesIncludeTax: true } })
      const c2 = await db.catalogCategory.create({ data: { id: await uuid(), companyId: co.id, name: 'General', slug: 'general' } })
      const pids = []
      for (let i = 0; i < n; i++) { const id = await uuid(); pids.push(id); await db.catalogProduct.create({ data: { id, companyId: co.id, categoryId: c2.id, productType: 'SIMPLE', name: `Articulo ${name} ${i}`, slug: `b-${i}`, sku: `BSKU-${pad(i)}`, barcode: `760${String(i).padStart(10, '0')}`, price: 50 + i, comparePrice: 99, currency: 'MXN', stock: 9, trackStock: false, attributes: [] } }) }
      return { company: co, users: coUsers, outlet: outlet.id, ids: pids }
    }

    // The real routers; only the session is replaced.
    const clock = { offset: 0 }, now = () => Date.now() + clock.offset
    const service = createOfflineDeviceService({ prisma: db, now, env: { RUNLY_OFFLINE_ALLOW_DB_KEY: 'true' } })
    const app = new Hono()
    const api = createOfflineDevicesRouter({ prisma: db, service, getUserContext: async () => ({ profile: { id: users.admin } }), resolveTenantContext: async () => ({ ok: true, tenant: { companyId: tenant.companyId } }) })
    const guarded = new Hono()
    guarded.use('*', async (c, next) => (c.req.header('authorization') === 'Bearer lab-token' ? next() : c.json({ error: 'No autorizado.' }, 401)))
    guarded.use('*', async (c, next) => (faults.refuse?.test(c.req.path) ? c.json({ error: 'Lab.', code: 'LAB_REFUSED' }, 404) : next()))
    guarded.route('/', api)
    // F02-B admin surface (series, leases, quotas) as the administrator; the lab stubs only the session.
    const posAdmin = new Hono()
    const adminAuth = (await db.userProfile.findUnique({ where: { id: users.admin } })).authUserId
    posAdmin.use('*', async (c, next) => { c.set('companyId', tenant.companyId); c.set('userId', users.admin); c.set('authUserId', adminAuth); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next() })
    posAdmin.route('/', createPosCommercialRouter({ prisma: db, requirePermission: () => async (c, next) => next(), offlineDevices: service }))
    // AirFlow closure: the ERP customer, credit and payment-review routes (transfer verification, reconciliation) as the administrator.
    posAdmin.route('/', createPosCustomerRouter({ prisma: db, requireAnyPermission: () => async (c, next) => next() }))
    posAdmin.route('/', createPosStaffRouter({ prisma: db, requireAnyPermission: () => async (c, next) => next() }))
    guarded.route('/', posAdmin)
    app.get('/health', (c) => c.json({ ok: true, name: 'Runly API' }))
    app.post('/auth/login', async (c) => { const b = await c.req.json().catch(() => ({})); return b.identifier === 'admin@example.test' && b.password === 'lab-pass' ? c.json({ data: { access_token: 'lab-token' } }) : c.json({}, 401) })
    // AirFlow D2 photo labs: an in-memory object store (Map "bucket/key" -> Buffer) in place of Supabase Storage.
    const supabaseAdmin = storage ? { storage: { from: (bucket) => ({ download: async (key) => { const b = storage.get(`${bucket}/${key}`); return b ? { data: new Blob([b]), error: null } : { data: null, error: { message: 'not found' } } } }) } } : undefined
    app.route('/', createOfflineDeviceSyncRouter({ prisma: db, service, now, supabaseAdmin }))
    app.route('/', guarded)
    // dropCommerceReply (F02-E): the server COMMITS the batch, then the connection dies before the reply reaches the device.
    const faults = { offline: false, cutNthSync: 0, dropCommerceReply: 0, dropTenderReply: 0, refuse: null }
    server = createServer(async (req, res) => {
      if (faults.offline) return req.socket.destroy()
      if (faults.cutNthSync && req.url.startsWith('/offline-devices/sync/catalog') && --faults.cutNthSync === 0) return req.socket.destroy()
      const chunks = []; for await (const ch of req) chunks.push(ch)
      const r = await app.request(`http://127.0.0.1${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) })
      if (faults.dropCommerceReply > 0 && req.url.startsWith('/offline-devices/sync/commerce')) { faults.dropCommerceReply--; await r.arrayBuffer(); return req.socket.destroy() }
      // The central applied the hold, the register never hears it (lost answer).
      if (faults.dropTenderReply > 0 && req.url.startsWith('/offline-devices/sync/tender-authorize')) { faults.dropTenderReply--; await r.arrayBuffer(); return req.socket.destroy() }
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()))
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    return { apiUrl: `http://127.0.0.1:${server.address().port}`, databaseUrl: `postgresql://postgres@${port}/f01e`, db, service, company, users, outletA: outletA.id, outletB: outletB.id, ids, vrows, faults, clock, uuid, stop, sql: psql, tenant, addCompany }
  } catch (err) { await stop(); throw err }
}
