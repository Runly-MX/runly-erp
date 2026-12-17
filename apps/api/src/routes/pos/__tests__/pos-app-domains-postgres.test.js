import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { createPosAppDomainService } from '../../../services/pos-app-domain-service.js'

const url = process.env.RUNLY_POSDOMAIN_TEST_DATABASE_URL
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || new URL(url).pathname !== '/posdomain_test')) throw new Error('Usa exclusivamente la base local desechable posdomain_test.')

describe('POS app domains on PostgreSQL (F06a)', { skip: !url }, () => {
  let db, clock = Date.now(), n = 0, txt = {}
  const batch = Date.now()
  const uuid = async () => (await db.$queryRaw`SELECT uuidv7()::text AS id`)[0].id
  const svc = (extra = {}) => createPosAppDomainService({
    prisma: db, officialHost: 'pos.runly.test', namespaceRoot: 'pos.test.runly.test', adminHosts: ['app.runly.test'], target: 'edge.runly.test',
    resolveTxt: async (name) => { if (!txt[name]) { const e = new Error('nodata'); e.code = 'ENODATA'; throw e } return [[txt[name]]] },
    resolveAddresses: async () => ({ addresses: [], cnames: ['edge.runly.test'] }), probeHttps: async () => 'ok', now: () => new Date(clock), ...extra,
  })
  const company = async () => db.company.create({ data: { id: await uuid(), name: 'Dom test', slug: `dom-${batch}-${++n}` } })
  before(() => { db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }) })
  after(async () => { await db?.$disconnect() })

  it('claims a platform subdomain once, resolves it to its company and refuses reserved or taken names', async () => {
    const s = svc(), a = await company(), b = await company(), slug = `tienda-${batch}`
    const row = await s.claimSubdomain({ companyId: a.id, slug })
    assert.equal(row.state, 'assigned')
    const host = `${slug}.pos.test.runly.test`
    assert.deepEqual(await s.resolveHost(host), { kind: 'platform', hostname: host, companyId: a.id, companySlug: a.slug })
    assert.equal((await s.claimSubdomain({ companyId: a.id, slug })).hostname, host, 'idempotent for the owner')
    await assert.rejects(s.claimSubdomain({ companyId: b.id, slug }), (e) => e.code === 'hostname_taken')
    await assert.rejects(s.claimSubdomain({ companyId: b.id, slug: 'admin' }), (e) => e.code === 'slug_invalid')
  })

  it('a custom domain only resolves after DNS proof, never before, and stops after release', async () => {
    const s = svc(), a = await company(), host = `caja-${batch}.cliente.test`
    const added = await s.addCustom({ companyId: a.id, hostname: host })
    assert.equal(added.state, 'pending')
    assert.equal(await s.resolveHost(host), null, 'pending hosts never resolve')
    const token = added.dnsRecords.find((r) => r.type === 'TXT').value
    const miss = await s.verify({ companyId: a.id, hostname: host })
    assert.equal(miss.state, 'pending'); assert.ok(miss.lastError)
    clock += 11_000
    txt[`_runly-verify.${host}`] = token
    assert.equal((await s.verify({ companyId: a.id, hostname: host })).state, 'assigned')
    clock += 20_000
    assert.equal((await s.resolveHost(host)).companyId, a.id)
    assert.equal((await s.checkHttps({ companyId: a.id, hostname: host })).httpsState, 'ok')
    await s.release({ companyId: a.id, hostname: host })
    assert.equal(await s.resolveHost(host), null, 'released at once on this instance')
  })

  it('another company cannot verify, read or release a host it does not own', async () => {
    const s = svc(), a = await company(), b = await company(), host = `ajeno-${batch}.cliente.test`
    await s.addCustom({ companyId: a.id, hostname: host })
    for (const op of ['verify', 'status', 'release', 'checkHttps']) await assert.rejects(s[op]({ companyId: b.id, hostname: host }), (e) => e.status === 404, op)
    await assert.rejects(s.addCustom({ companyId: b.id, hostname: host }), (e) => ['hostname_taken', 'claim_in_progress'].includes(e.code))
  })

  it('the official host has no company; admin hosts, unknown hosts and bad authorities never resolve', async () => {
    const s = svc()
    assert.deepEqual(await s.resolveHost('pos.runly.test'), { kind: 'official', hostname: 'pos.runly.test', companyId: null })
    for (const h of ['app.runly.test', 'nunca-visto.test', 'a b', '', null, 'x@y.test']) assert.equal(await s.resolveHost(h), null, String(h))
    await assert.rejects(s.addCustom({ companyId: (await company()).id, hostname: 'app.runly.test' }), (e) => e.code === 'hostname_reserved')
    await assert.rejects(s.addCustom({ companyId: (await company()).id, hostname: 'x.pos.test.runly.test' }), (e) => e.code === 'hostname_reserved')
  })

  it('a hostname lives either in website_domain or here: both directions refuse, and an ambiguous host never resolves', async () => {
    const s = svc(), a = await company(), mine = `mixto-${batch}.cliente.test`, theirs = `sitio-${batch}.cliente.test`
    await db.$executeRaw`INSERT INTO website_domain(hostname,kind,state,ready) VALUES (${theirs},'reserved','reserved',false)`
    await assert.rejects(s.addCustom({ companyId: a.id, hostname: theirs }), (e) => e.code === 'hostname_taken')
    await s.addCustom({ companyId: a.id, hostname: mine })
    await assert.rejects(db.$executeRaw`INSERT INTO website_domain(hostname,kind,state,ready) VALUES (${mine},'reserved','reserved',false)`, /belongs to the POS shell|23505/)
    // Defence in depth: force the clash past the triggers; resolution still refuses.
    txt[`_runly-verify.${mine}`] = (await db.posAppDomain.findUnique({ where: { hostname: mine } })).verificationToken
    clock += 11_000; await s.verify({ companyId: a.id, hostname: mine })
    await db.$executeRaw`ALTER TABLE website_domain DISABLE TRIGGER website_domain_pos_exclusive`
    try {
      await db.$executeRaw`INSERT INTO website_domain(hostname,kind,state,ready) VALUES (${mine},'reserved','reserved',false)`
      clock += 20_000
      assert.equal(await s.resolveHost(mine), null)
    } finally { await db.$executeRaw`ALTER TABLE website_domain ENABLE TRIGGER website_domain_pos_exclusive` }
  })

  it('a disabled company stops resolving', async () => {
    const s = svc(), a = await company(), slug = `baja-${batch}`
    await s.claimSubdomain({ companyId: a.id, slug })
    const host = `${slug}.pos.test.runly.test`
    assert.ok(await s.resolveHost(host))
    await db.company.update({ where: { id: a.id }, data: { enabled: false } })
    clock += 20_000
    assert.equal(await s.resolveHost(host), null)
  })
})
