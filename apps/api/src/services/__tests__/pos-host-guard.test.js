import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import { createPosHostGuard, posApiPathAllowed, posShellStaticAllowed } from '../pos-host-guard.js'
import { createPosHostPublicRoutes, posShellGateDecision } from '../../routes/pos/pos-app-domain-routes.js'

const HOSTS = {
  'caja.empresa-a.test': { kind: 'custom', hostname: 'caja.empresa-a.test', companyId: 'A', companySlug: 'empresa-a' },
  'pos.runly.test': { kind: 'official', hostname: 'pos.runly.test', companyId: null, companySlug: null },
}
const domains = { resolveHost: async (host) => HOSTS[host] ?? null }
const gateway = { authority: async (c) => c.req.header('host') }

function appWith() {
  const app = new Hono()
  app.use('*', createPosHostGuard({ domains, gateway }))
  app.all('*', (c) => c.json({ ok: true, posHost: c.get('posHost')?.hostname ?? null }))
  return app
}
const call = (path, { host = 'api.runly.test', origin, headers = {}, method = 'GET' } = {}) =>
  appWith().request(`http://${host}${path}`, { method, headers: { host, ...(origin ? { Origin: origin } : {}), ...headers } })

describe('POS host guard (F06a)', () => {
  it('allows only the POS API surface and nothing administrative', () => {
    for (const path of ['/pos/v2/sync', '/catalog/products', '/public/pos/host', '/auth/login', '/user/me', '/files/abc/signed-url']) assert.ok(posApiPathAllowed(path), path)
    for (const path of ['/identity/users', '/modules', '/website/sites', '/chat/rooms', '/public/site/', '/pos', '/pos/../identity/users', '//pos/x', '/ledger/accounts']) assert.ok(!posApiPathAllowed(path), path)
  })

  it('serves only shell files to the nginx gate, never ERP routes or traversal', () => {
    for (const uri of ['/', '/app/', '/app/assets/index-abc.js', '/app/m/runly.pos/pos/caja', '/app/m/runly.pos', '/app/m/runly.catalog', '/app/login', '/app/p/pos/token', '/runtime-config.js', '/app/bootstrap.css']) assert.ok(posShellStaticAllowed(uri), uri)
    for (const uri of ['/app/m/runly.core/modules', '/app/home', '/app/profile', '/app/m/runly.pos/../runly.core', '/app/%2e%2e/home', '/app/assets//x', '/shims/react.js', '', '/app/m/runly.pos-evil', '/app/m/runly.identity/identity/users']) assert.ok(!posShellStaticAllowed(uri), uri)
    assert.equal(posShellGateDecision({ posHost: null, originalUri: '/app/assets/a.js' }), false)
    assert.equal(posShellGateDecision({ posHost: HOSTS['pos.runly.test'], originalUri: '/app/m/runly.core/modules' }), false)
    assert.equal(posShellGateDecision({ posHost: HOSTS['pos.runly.test'], originalUri: '/app/assets/a.js' }), true)
  })

  it('narrows a cross-origin request from a bound host and rejects other paths with a uniform 404', async () => {
    const origin = 'https://caja.empresa-a.test'
    assert.equal((await call('/pos/v2/sync', { origin })).status, 200)
    const blocked = await call('/identity/users', { origin })
    assert.equal(blocked.status, 404)
    assert.deepEqual(await blocked.json(), { error: 'Recurso no encontrado.' })
  })

  it('a company-bound host never names another company, by id or by slug', async () => {
    const origin = 'https://caja.empresa-a.test'
    assert.equal((await call('/pos/v2/sync', { origin, headers: { 'X-Runly-Company-Id': 'A' } })).status, 200)
    const other = await call('/pos/v2/sync', { origin, headers: { 'X-Runly-Company-Id': 'B' } })
    assert.equal(other.status, 403)
    assert.equal((await other.json()).code, 'host_company_mismatch')
    assert.equal((await call('/pos/v2/sync', { origin, headers: { 'X-Runly-Company': 'empresa-b' } })).status, 403)
    assert.equal((await call('/pos/v2/sync', { origin, headers: { 'X-Runly-Company': 'empresa-a' } })).status, 200)
  })

  it('the official host is not tied to a company but still restricted', async () => {
    const origin = 'https://pos.runly.test'
    assert.equal((await call('/pos/v2/sync', { origin, headers: { 'X-Runly-Company-Id': 'B' } })).status, 200)
    assert.equal((await call('/modules', { origin })).status, 404)
  })

  it('unknown Origins and hosts are untouched by this guard; preflights pass through', async () => {
    const plain = await (await call('/identity/users', { origin: 'https://evil.test' })).json()
    assert.equal(plain.posHost, null)
    assert.equal((await call('/identity/users', { origin: 'not a url' })).status, 200)
    assert.equal((await call('/identity/users', { origin: 'https://caja.empresa-a.test', method: 'OPTIONS' })).status, 200)
  })

  it('an ordinary ERP host and a disabled company get the same normal answer, not an error', async () => {
    const ask = async (host, company) => {
      const app = new Hono()
      app.use('*', createPosHostGuard({ domains, gateway }))
      app.route('/', createPosHostPublicRoutes({ prisma: { company: { findFirst: async () => company } } }))
      const r = await app.request(`http://${host}/public/pos/host`, { headers: { host } })
      return [r.status, await r.json()]
    }
    assert.deepEqual(await ask('api.runly.test', null), [200, { data: null }])
    assert.deepEqual(await ask('caja.empresa-a.test', null), [200, { data: null }])
    assert.equal((await ask('caja.empresa-a.test', { id: 'A', name: 'A', slug: 'a' }))[1].data.company.id, 'A')
  })

  it('same-origin: the request authority also selects the POS surface', async () => {
    assert.equal((await call('/identity/users', { host: 'caja.empresa-a.test' })).status, 404)
    assert.equal((await call('/pos/v2/sync', { host: 'caja.empresa-a.test' })).status, 200)
  })
})
