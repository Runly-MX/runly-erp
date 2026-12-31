// F01-C against a real PostgreSQL (scripts/test-sync-postgres.mjs): device provisioning, renewal, revocation,
// key rotation, and the database-managed contact revision used as the offline write version.
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { provisionMessage, renewMessage, verifyGrant, acceptEndorsement, b64urlEncode } from '@runly/local-identity'
import { generateKeyPair, signerFor, verifyEd25519 } from '@runly/local-identity/node'
import { createOfflineDeviceService } from '../offline-device-service.js'

const url = process.env.RUNLY_SYNC_TEST_DATABASE_URL
const marker = process.env.RUNLY_SYNC_TEST_DISPOSABLE
if (!url || !marker) { console.log('offline-device-postgres: skipped (run scripts/test-sync-postgres.mjs)'); process.exit(0) }
if (!/^runly-sync-test-[a-f0-9-]+$/.test(marker) || new URL(url).hostname !== '127.0.0.1') throw new Error('Refusing a database that is not the disposable loopback container')
if (execFileSync('docker', ['inspect', '--format', '{{index .Config.Labels "runly.test"}}', marker], { encoding: 'utf8' }).trim() !== 'sync') throw new Error('Not the labelled disposable container')

let db, seq = 0
const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text id`)[0].id
before(async () => {
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
  // The schema came from `migrate diff` (no triggers): install the row_version triggers from the real migration.
  const sql = readFileSync(new URL('../../../../../prisma/migrations/20270126000100_contact_row_version/migration.sql', import.meta.url), 'utf8')
  execFileSync('docker', ['exec', '-i', marker, 'psql', '-U', 'postgres', '-d', 'sync_test', '-v', 'ON_ERROR_STOP=1', '-q'], { input: sql.replace(/ALTER TABLE "contact" ADD COLUMN[^;]+;/, ''), encoding: 'utf8' })
  for (const key of ['identity.devices.read', 'identity.devices.provision', 'identity.devices.revoke']) {
    await db.permission.upsert({ where: { key }, update: {}, create: { key, name: key } })
  }
})
after(async () => { await db?.$disconnect() })

async function tenant() {
  const n = ++seq
  const company = await db.company.create({ data: { id: await uuid(), name: `Dev ${n}`, slug: `dev-${n}-${Date.now()}` } })
  const adminRole = await db.role.create({ data: { id: await uuid(), companyId: company.id, key: `devadmin-${n}`, name: 'Dispositivos' } })
  for (const key of ['identity.devices.read', 'identity.devices.provision', 'identity.devices.revoke']) {
    await db.rolePermission.create({ data: { roleId: adminRole.id, permissionId: (await db.permission.findUnique({ where: { key } })).id } })
  }
  const plainRole = await db.role.create({ data: { id: await uuid(), companyId: company.id, key: `cashier-${n}`, name: 'Cajero' } })
  const user = async (name, roleId) => {
    const profile = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), email: `${name}-${n}-${Date.now()}@example.test`, displayName: name } })
    await db.membership.create({ data: { companyId: company.id, userId: profile.id, roleId } })
    return profile.id
  }
  return { companyId: company.id, admin: await user('admin', adminRole.id), cashier: await user('cashier', plainRole.id) }
}

const svc = (opts = {}) => createOfflineDeviceService({ prisma: db, env: { RUNLY_OFFLINE_ALLOW_DB_KEY: 'true' }, ...opts })
async function provisionBody(service, t, { key = generateKeyPair(), requestId, users } = {}) {
  const provisionRequestId = requestId ?? await uuid()
  const instanceId = await service.instanceId()
  const proof = b64urlEncode(await signerFor(key.privateKey)(new TextEncoder().encode(provisionMessage({ instanceId, companyId: t.companyId, appId: 'runly.prototype', requestId: provisionRequestId, devicePublicKey: key.publicKey }))))
  return { key, body: { provisionRequestId, appId: 'runly.prototype', label: 'Caja 1', devicePublicKey: key.publicKey, proof, validity: '7d', users: users ?? [{ userId: t.cashier }, { userId: t.admin }] } }
}
const verifyFor = (grant, trust, deviceId, key, highestSerial = 0) => verifyGrant(grant, { trust, device: { deviceId, publicKey: key.publicKey }, state: { highestSerial }, verify: verifyEd25519 })
async function renewBody(service, deviceId, key, serial, timestamp = Date.now()) {
  const proof = b64urlEncode(await signerFor(key.privateKey)(new TextEncoder().encode(renewMessage({ instanceId: await service.instanceId(), deviceId, serial, timestamp }))))
  return { serial, timestamp, proof }
}

test('provisioning needs the permission and proof of the device key; the grant verifies against the published trust', async () => {
  const t = await tenant()
  const s = svc()
  const { key, body } = await provisionBody(s, t)
  await assert.rejects(s.provision({ companyId: t.companyId, actorId: t.cashier, body }), (e) => e.code === 'PERMISSION_DENIED')
  await assert.rejects(s.provision({ companyId: t.companyId, actorId: t.admin, body: { ...body, proof: body.proof.slice(0, -4) + 'AAAA' } }), (e) => e.code === 'BAD_PROOF')
  const r = await s.provision({ companyId: t.companyId, actorId: t.admin, body })
  const v = await verifyFor(r.grant, r.trust, r.device.id, key)
  assert.equal(v.ok, true)
  assert.deepEqual(v.claims.users.map((u) => u.userId).sort(), [t.admin, t.cashier].sort())
  assert.ok(v.claims.users.find((u) => u.userId === t.admin).capabilities.includes('device.recover'))
  assert.ok(!v.claims.users.find((u) => u.userId === t.cashier).capabilities.includes('device.recover'), 'recovery needs the provisioning permission')
  assert.equal(v.claims.exp - v.claims.iat, 7 * 86_400_000)
})

test('18: a lost provisioning answer is repeated safely; the same request with another key is refused', async () => {
  const t = await tenant()
  const s = svc()
  const { key, body } = await provisionBody(s, t)
  const first = await s.provision({ companyId: t.companyId, actorId: t.admin, body })
  const again = await s.provision({ companyId: t.companyId, actorId: t.admin, body })
  assert.equal(again.device.id, first.device.id)
  assert.equal(again.replayed, true)
  assert.equal(await db.offlineDevice.count({ where: { companyId: t.companyId } }), 1)
  const other = await provisionBody(s, t, { requestId: body.provisionRequestId })
  await assert.rejects(s.provision({ companyId: t.companyId, actorId: t.admin, body: other.body }), (e) => e.code === 'REQUEST_REUSED')
  assert.equal((await verifyFor(again.grant, again.trust, first.device.id, key)).ok, true)
})

test('23: users of another company never enter a grant', async () => {
  const a = await tenant(), b = await tenant()
  const s = svc()
  const { body } = await provisionBody(s, a, { users: [{ userId: a.cashier }, { userId: b.cashier }] })
  const r = await s.provision({ companyId: a.companyId, actorId: a.admin, body })
  assert.deepEqual(r.device.users.map((u) => u.userId), [a.cashier])
})

test('renewal: device proof required, serial grows (old grants become rollbacks), departures take effect, concurrent renewals never share a serial', async () => {
  const t = await tenant()
  const s = svc()
  const { key, body } = await provisionBody(s, t)
  const p = await s.provision({ companyId: t.companyId, actorId: t.admin, body })
  await assert.rejects(s.renew({ companyId: t.companyId, actorId: t.cashier, deviceId: p.device.id, body: await renewBody(s, p.device.id, generateKeyPair(), 1) }), (e) => e.code === 'BAD_PROOF')
  await assert.rejects(s.renew({ companyId: t.companyId, actorId: t.cashier, deviceId: p.device.id, body: await renewBody(s, p.device.id, key, 1, Date.now() - 3_600_000) }), (e) => e.code === 'CLOCK_SKEW')
  const r = await s.renew({ companyId: t.companyId, actorId: t.cashier, deviceId: p.device.id, body: await renewBody(s, p.device.id, key, 1) })
  assert.equal((await verifyFor(r.grant, r.trust, p.device.id, key, 1)).claims.serial, 2)
  assert.equal((await verifyFor(p.grant, r.trust, p.device.id, key, 2)).code, 'ROLLBACK')

  await db.membership.updateMany({ where: { companyId: t.companyId, userId: t.cashier }, data: { enabled: false } })
  const after = await s.renew({ companyId: t.companyId, actorId: t.admin, deviceId: p.device.id, body: await renewBody(s, p.device.id, key, 2) })
  assert.deepEqual(after.device.users.map((u) => u.userId), [t.admin], 'a user who left drops out at the next renewal')

  const [x, y] = await Promise.all([
    s.renew({ companyId: t.companyId, actorId: t.admin, deviceId: p.device.id, body: await renewBody(s, p.device.id, key, 3) }),
    svc().renew({ companyId: t.companyId, actorId: t.admin, deviceId: p.device.id, body: await renewBody(s, p.device.id, key, 3) }),
  ])
  assert.notEqual(x.device.grantSerial, y.device.grantSerial)
})

test('people of a register: only an administrator adds or takes out, sales on the way keep their author, a deactivation is known at once', async () => {
  const t = await tenant()
  const s = svc()
  const { key, body } = await provisionBody(s, t, { users: [{ userId: t.admin }] })
  const p = await s.provision({ companyId: t.companyId, actorId: t.admin, body })
  let serial = 0
  const change = async (actorId, extra = {}) => s.renew({ companyId: t.companyId, actorId, deviceId: p.device.id, body: { ...await renewBody(s, p.device.id, key, ++serial), ...extra } })
  const row = () => db.offlineDevice.findUnique({ where: { id: p.device.id } })
  const names = (r) => r.device.users.map((u) => u.userId).sort()

  assert.deepEqual(names(await change(t.admin, { addUsers: [t.cashier] })), [t.admin, t.cashier].sort())
  await assert.rejects(change(t.cashier, { removeUsers: [t.admin] }), (e) => e.code === 'PERMISSION_DENIED')
  await assert.rejects(change(t.admin, { addUsers: [(await tenant()).cashier] }), (e) => e.code === 'USER_NOT_ELIGIBLE', 'someone of another company')
  await assert.rejects(change(t.admin, { removeUsers: [t.admin, t.cashier] }), (e) => e.code === 'LAST_USER')

  const out = await change(t.admin, { removeUsers: [t.cashier] })
  assert.deepEqual(names(out), [t.admin])
  assert.deepEqual((await verifyFor(out.grant, out.trust, p.device.id, key)).claims.users.map((u) => u.userId), [t.admin], 'the signed grant leaves them out')
  assert.ok((await row()).users.find((u) => u.userId === t.cashier).capabilities.length, 'their pending sales can still be checked')
  assert.deepEqual(names(await change(t.admin)), [t.admin], 'a plain renewal never brings them back')
  assert.deepEqual(names(await change(t.admin, { addUsers: [t.cashier] })), [t.admin, t.cashier].sort())
  assert.equal((await row()).users.filter((u) => u.userId === t.cashier).length, 1)

  const access = (enabled) => db.membership.updateMany({ where: { companyId: t.companyId, userId: t.cashier }, data: { enabled } })
  await access(false)
  assert.deepEqual(await s.activePeople(await row()), [t.admin])
  assert.deepEqual(names(await change(t.admin)), [t.admin])
  await access(true)
  assert.deepEqual(names(await change(t.admin)), [t.admin, t.cashier].sort(), 'given access again, the next renewal brings them back')
  await db.userProfile.update({ where: { id: t.cashier }, data: { enabled: false } })
  assert.deepEqual(await s.activePeople(await row()), [t.admin], 'a user disabled in the whole instance too')
})

test('F02-E capability upgrade: never automatic, only by a device administrator, only capabilities the app declares', async () => {
  const t = await tenant()
  const s = svc()
  const { key, body } = await provisionBody(s, t)
  const p = await s.provision({ companyId: t.companyId, actorId: t.admin, body })
  // A device provisioned before a capability existed keeps its older set.
  await db.offlineDevice.update({ where: { id: p.device.id }, data: { capabilities: ['prototype.catalog.read'] } })
  const plain = await s.renew({ companyId: t.companyId, actorId: t.admin, deviceId: p.device.id, body: await renewBody(s, p.device.id, key, 1) })
  assert.deepEqual(plain.device.capabilities, ['prototype.catalog.read'], 'a renewal alone grants nothing new')
  await assert.rejects(s.renew({ companyId: t.companyId, actorId: t.cashier, deviceId: p.device.id, body: { ...await renewBody(s, p.device.id, key, 2), capabilityUpgrade: ['prototype.note.create'] } }), (e) => e.code === 'PERMISSION_DENIED')
  await assert.rejects(s.renew({ companyId: t.companyId, actorId: t.admin, deviceId: p.device.id, body: { ...await renewBody(s, p.device.id, key, 2), capabilityUpgrade: ['ledger.accounts.read'] } }), (e) => e.code === 'UNKNOWN_CAPABILITY')
  const up = await s.renew({ companyId: t.companyId, actorId: t.admin, deviceId: p.device.id, body: { ...await renewBody(s, p.device.id, key, 2), capabilityUpgrade: ['prototype.note.create'] } })
  assert.deepEqual([...up.device.capabilities].sort(), ['prototype.catalog.read', 'prototype.note.create'])
  assert.equal((await verifyFor(up.grant, up.trust, p.device.id, key, 2)).ok, true)
})

test('16: revocation takes effect at the next renewal; 17: a rotated key is accepted through its endorsement', async () => {
  const t = await tenant()
  const s = svc()
  const { key, body } = await provisionBody(s, t)
  const p = await s.provision({ companyId: t.companyId, actorId: t.admin, body })
  await s.rotateKey()
  const r = await s.renew({ companyId: t.companyId, actorId: t.cashier, deviceId: p.device.id, body: await renewBody(s, p.device.id, key, 1) })
  let trust = { instanceId: p.trust.instanceId, keys: p.trust.keys }
  assert.equal((await verifyFor(r.grant, trust, p.device.id, key, 1)).code, 'UNKNOWN_KEY', 'pinned trust does not know the new key yet')
  for (const e of r.trust.endorsements) { const res = await acceptEndorsement(e, trust, verifyEd25519); if (res.ok) trust = res.trust }
  assert.equal((await verifyFor(r.grant, trust, p.device.id, key, 1)).ok, true)

  await assert.rejects(s.revoke({ companyId: t.companyId, actorId: t.cashier, deviceId: p.device.id }), (e) => e.code === 'PERMISSION_DENIED')
  await s.revoke({ companyId: t.companyId, actorId: t.admin, deviceId: p.device.id, reason: 'equipo perdido' })
  const after = await s.renew({ companyId: t.companyId, actorId: t.cashier, deviceId: p.device.id, body: await renewBody(s, p.device.id, key, 2) })
  assert.equal(after.status, 'REVOKED')
  assert.equal(after.grant, undefined)
})

test('contact row_version: every writer and every child change moves it, including two changes in the same millisecond', async () => {
  const t = await tenant()
  const c = await db.contact.create({ data: { companyId: t.companyId, type: 'person', name: 'Ver' } })
  assert.equal(c.rowVersion, 0)
  const v = async () => (await db.contact.findUnique({ where: { id: c.id } })).rowVersion
  await db.contact.update({ where: { id: c.id }, data: { email: 'a@example.test' } })
  assert.equal(await v(), 1)
  await db.$executeRaw`UPDATE contact SET website = 'https://raw.example' WHERE id = ${c.id}::uuid`
  assert.equal(await v(), 2, 'a direct SQL write that does not touch updated_at still moves the version')
  const ch = await db.contactChannel.create({ data: { companyId: t.companyId, contactId: c.id, kind: 'phone', value: '555' } })
  assert.equal(await v(), 3, 'a new channel moves the parent version')
  assert.ok((await db.contact.findUnique({ where: { id: c.id } })).updatedAt > c.updatedAt, 'and its updated_at, so incremental pulls see it')
  await db.contactChannel.delete({ where: { id: ch.id } })
  assert.equal(await v(), 4)
  const fixed = new Date('2026-12-04T10:00:00.000Z')
  await db.$transaction([
    db.contact.update({ where: { id: c.id }, data: { name: 'A', updatedAt: fixed } }),
    db.contact.update({ where: { id: c.id }, data: { name: 'B', updatedAt: fixed } }),
  ])
  assert.equal(await v(), 6, 'same updated_at, different versions')
})

test('14 (F01-C): a channel changed by direct SQL after the device copied the contact makes the offline edit a conflict', async () => {
  const { createSyncPushService } = await import('../sync-push-service.js')
  const t = await tenant()
  const authUserId = (await db.userProfile.findUnique({ where: { id: t.admin } })).authUserId
  const push = createSyncPushService({ prisma: db })
  const created = JSON.parse(JSON.stringify(await push.push({ authUserId, companyId: t.companyId, mutations: [{ idempotencyKey: await uuid(), moduleKey: 'runly.contacts', entityType: 'contact', operation: 'CREATE', recordId: null, payload: { name: 'Canal', type: 'person' } }] }))).results[0].record
  assert.equal(created.rowVersion, 0)
  await db.$executeRaw`INSERT INTO contact_channel (id, company_id, contact_id, kind, value, updated_at) VALUES (uuidv7(), ${t.companyId}::uuid, ${created.id}::uuid, 'email', 'otro@example.test', now())`
  const edit = { idempotencyKey: await uuid(), moduleKey: 'runly.contacts', entityType: 'contact', operation: 'UPDATE', recordId: created.id,
    payload: { channels: [{ kind: 'email', value: 'mio@example.test' }] }, base: { channels: created.channels, enabled: true }, clientUpdatedAt: `r:${created.rowVersion}` }
  const r = (await push.push({ authUserId, companyId: t.companyId, mutations: [edit] })).results[0]
  assert.equal(r.status, 'CONFLICT', 'updatedAt of the contact never changed; the revision did')
  assert.deepEqual(r.conflict.fields, ['channels'])
})

test('unconfirmed create (F01-C): online create and later /sync/push resend with the same key apply once in every order', async () => {
  const { createSyncPushService, applyOnce } = await import('../sync-push-service.js')
  const { createContactsService } = await import('../contacts-service.js')
  const t = await tenant()
  const authUserId = (await db.userProfile.findUnique({ where: { id: t.admin } })).authUserId
  const online = (key, name) => applyOnce({ prisma: db, key, companyId: t.companyId, userId: t.admin, moduleKey: 'runly.contacts', entityType: 'contact',
    apply: (tx) => createContactsService({ prisma: tx }).create({ authUserId, companyId: t.companyId, payload: { name, type: 'person' } }) })
  const resend = (key, name) => createSyncPushService({ prisma: db }).push({ authUserId, companyId: t.companyId,
    mutations: [{ idempotencyKey: key, moduleKey: 'runly.contacts', entityType: 'contact', operation: 'CREATE', recordId: null, payload: { name, type: 'person' } }] })
  const count = (name) => db.contact.count({ where: { companyId: t.companyId, name } })

  const k1 = await uuid()
  await online(k1, 'Respuesta perdida') // applied; the device never saw the answer
  const r1 = (await resend(k1, 'Respuesta perdida')).results[0]
  assert.deepEqual([r1.status, r1.replayed], ['OK', true])
  assert.equal(await count('Respuesta perdida'), 1)

  const k2 = await uuid() // never reached the server; the device resends first, the original arrives late
  assert.equal((await resend(k2, 'Llegada tardía')).results[0].status, 'OK')
  assert.equal((await online(k2, 'Llegada tardía')).replayed, true)
  assert.equal(await count('Llegada tardía'), 1)

  const k3 = await uuid()
  await Promise.all([online(k3, 'Simultáneo'), resend(k3, 'Simultáneo')])
  assert.equal(await count('Simultáneo'), 1)

  await assert.rejects(applyOnce({ prisma: db, key: k3, companyId: t.companyId, userId: t.admin, moduleKey: 'runly.hr', entityType: 'department', apply: async () => ({}) }), (e) => e.status === 409)
})

test('linking a Runly POS register leaves the company able to receive cash sales, and respects a method disabled on purpose', async () => {
  const s = svc()
  const link = async (t) => {
    const roleId = (await db.membership.findFirst({ where: { companyId: t.companyId, userId: t.cashier } })).roleId
    for (const key of ['pos.orders.create']) {
      const p = await db.permission.upsert({ where: { key }, update: {}, create: { key, name: key } })
      await db.rolePermission.create({ data: { roleId, permissionId: p.id } })
    }
    const key = generateKeyPair(), provisionRequestId = await uuid()
    const proof = b64urlEncode(await signerFor(key.privateKey)(new TextEncoder().encode(provisionMessage({ instanceId: await s.instanceId(), companyId: t.companyId, appId: 'runly.pos', requestId: provisionRequestId, devicePublicKey: key.publicKey }))))
    await s.provision({ companyId: t.companyId, actorId: t.admin, body: { provisionRequestId, appId: 'runly.pos', devicePublicKey: key.publicKey, proof, users: [{ userId: t.cashier }] } })
    return db.posPaymentMethod.findMany({ where: { companyId: t.companyId }, select: { name: true, kind: true, enabled: true } })
  }
  assert.deepEqual(await link(await tenant()), [{ name: 'Efectivo', kind: 'CASH', enabled: true }])
  const t = await tenant()
  await db.posPaymentMethod.create({ data: { companyId: t.companyId, name: 'Caja', code: 'caja', kind: 'CASH', enabled: false } })
  assert.deepEqual(await link(t), [{ name: 'Caja', kind: 'CASH', enabled: false }])
})

test('POS staff enter the grant without a user, add to a user\'s permissions, drop out when HR deactivates them and keep their person id', async () => {
  const t = await tenant()
  const s = svc()
  const hire = async (firstName, role, extra = {}) => {
    const employee = await db.hrEmployee.create({ data: { id: await uuid(), companyId: t.companyId, firstName, lastName: 'Caja', ...extra } })
    await db.posStaff.create({ data: { companyId: t.companyId, employeeId: employee.id, personId: extra.userProfileId ?? employee.id, role } })
    return employee
  }
  const before = await s.provisionOptions({ actorId: t.admin, companyId: t.companyId, appId: 'runly.pos' })
  assert.deepEqual(before.users.map((u) => u.userId), [t.admin], 'without staff, every eligible user')
  const ana = await hire('Ana', 'CASHIER')
  await hire('Carlos', 'SUPERVISOR', { userProfileId: t.cashier })
  const roleId = (await db.membership.findFirst({ where: { companyId: t.companyId, userId: t.cashier } })).roleId
  const inventory = await db.permission.upsert({ where: { key: 'inventory.items.read' }, update: {}, create: { key: 'inventory.items.read', name: 'inventory.items.read' } })
  await db.rolePermission.create({ data: { roleId, permissionId: inventory.id } })

  const options = await s.provisionOptions({ actorId: t.admin, companyId: t.companyId, appId: 'runly.pos' })
  const byId = new Map(options.users.map((u) => [u.userId, u]))
  assert.deepEqual([...byId.keys()].sort(), [ana.id, t.cashier, t.admin].sort())
  assert.equal(byId.get(ana.id).name, 'Ana Caja')
  assert.ok(byId.get(ana.id).capabilities.includes('pos.sale.create') && !byId.get(ana.id).capabilities.includes('pos.discount.apply'))
  assert.ok(byId.get(t.cashier).capabilities.includes('pos.discount.apply'), 'staff role')
  if (options.capabilities.includes('inventory.items.read')) assert.ok(byId.get(t.cashier).capabilities.includes('inventory.items.read'), 'union with the permission')
  assert.ok(byId.get(ana.id).capabilities.every((c) => options.capabilities.includes(c)))

  const device = { companyId: t.companyId, users: options.users, capabilities: options.capabilities }
  await db.hrEmployee.update({ where: { id: ana.id }, data: { status: 'inactive' } })
  assert.ok(!(await s.activePeople(device)).includes(ana.id))
  await db.hrEmployee.update({ where: { id: ana.id }, data: { status: 'vacation' } })
  assert.ok((await s.activePeople(device)).includes(ana.id))

  // Linking an account later keeps the id the register and its sales know.
  const late = await db.userProfile.create({ data: { id: await uuid(), authUserId: await uuid(), email: `late-${Date.now()}@example.test`, displayName: 'Ana Usuario' } })
  await db.hrEmployee.update({ where: { id: ana.id }, data: { userProfileId: late.id } })
  assert.ok((await s.activePeople(device)).includes(ana.id))
  await db.userProfile.update({ where: { id: late.id }, data: { enabled: false } })
  assert.ok(!(await s.activePeople(device)).includes(ana.id), 'a disabled linked account stops the person')
})
