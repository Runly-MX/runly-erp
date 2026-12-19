// F03-A: the Runly Edge HTTP surface. It serves terminals the SAME protocol a central instance serves (provisioning,
// grants, trust, device-authenticated catalog), reusing the instance's own routers and services on the Edge's
// PostgreSQL, so there is no third implementation of the commercial rules. Every route is gated by the authority
// matrix (packages/local-identity edge-authority.js): what F03-A does not implement answers 409
// EDGE_AUTHORITY_NOT_IMPLEMENTED. No SQL, shell, file or generic command endpoint exists here.
import { Hono } from 'hono'
import { randomBytes, createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { createServer } from 'node:https'
import { edgeMay, EDGE_IMPLEMENTED, verifyDelegation } from '@runly/local-identity'
import { verifyEd25519, rawPublicKey, privateKeyFromPkcs8 } from '@runly/local-identity/node'
import { createEdgeCommercialEvents } from './edge-commercial-events.js'
import { createOfflineDevicesRouter, createOfflineDeviceSyncRouter } from '../routes/offline-devices.js'
import { createOfflineCatalogProjectionService } from '../services/offline-catalog-projection-service.js'
import { createEdgeCommerceDeviceRouter, createEdgeCommerceAdminRouter } from './edge-commerce.js'
import { createOfflineDeviceService } from '../services/offline-device-service.js'
import { checkAdmin, EDGE_VERSION } from './edge-runtime.js'
import { issueServerCert } from './edge-pki.js'
import { createEdgeAnalyticsRouter } from './edge-analytics.js'
import { createEdgeLocalAdminRouter } from './edge-local-admin.js'
import { createEdgeRecovery, createGrantSigner, recoveryGuard, createEdgeRecoveryRouter } from './edge-recovery.js'
import { join } from 'node:path'

const SESSION_MS = 8 * 3600_000
// Device sync routes -> every resource/operation they exercise (the Edge must hold ALL of them). The ledger is the only
// stock authority: a register under an Edge holds stock quotas only as a contingency grant the Edge reserved from that
// ledger (F03-D, inventory.reserve). One commerce batch may carry sales, cash sessions and refunds, so it needs all three.
const COMMERCE = [['sales', 'consolidate'], ['cashSessions', 'consolidate'], ['refunds', 'consolidate'], ['inventory', 'consume']]
const SYNC_AUTHORITY = {
  '/offline-devices/sync/catalog': [['catalog', 'read']],
  '/offline-devices/sync/receipt-profile': [['documentConfig', 'read']],
  '/offline-devices/sync/folio-lease': [['folios', 'reserve']],
  '/offline-devices/sync/folio-reattest': [['folios', 'reserve']],
  '/offline-devices/sync/stock-quotas': [['inventory', 'reserve']],
  '/offline-devices/sync/price-rules': [['catalog', 'read']],
  '/offline-devices/sync/commerce': COMMERCE,
  '/offline-devices/sync/commerce-recovery': COMMERCE,
  '/offline-devices/sync/restore-reconcile': COMMERCE,
  '/offline-devices/sync/inventory': [['inventory', 'read']],
  '/offline-devices/sync/history': [['sales', 'read']],
}
const authorityOf = (path) => SYNC_AUTHORITY[path] ?? (path.startsWith('/offline-devices/sync/sales/') ? [['sales', 'read'], ['refunds', 'read']] : null)

/** Fixed-window limiter per client address (login is the expensive and sensitive one). */
function limiter(max, windowMs, now) {
  const hits = new Map()
  return (key) => {
    const t = now(), h = hits.get(key)
    if (!h || t - h.start >= windowMs) { hits.set(key, { start: t, n: 1 }); return true }
    h.n += 1
    return h.n <= max
  }
}

export function createEdgeApp({ prisma, edge, now = () => Date.now(), address = {}, upstream = null }) {
  const { identity } = edge
  const topology = identity.mode === 'PERMANENT' ? 'EDGE_PERMANENT' : 'EDGE_HYBRID'
  const env = { RUNLY_OFFLINE_SIGNING_KEY: edge.signingPkcs8, RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY: edge.rootKey.publicKey }
  const service = createOfflineDeviceService({ prisma, now, env })
  // F03-C: a linked hybrid Edge acts on the delegation its upstream verified and renews; edge.delegation* stay for labs.
  const delegationNow = () => (upstream ? upstream.delegation() : edge.delegation ?? null)
  const commercialAuthority = async () => {
    const base = { edgeId: identity.edgeId, companyId: identity.companyId, outletId: identity.outletId }
    if (identity.mode === 'PERMANENT') return { ...base, kind: 'PERMANENT_EDGE', generation: identity.generation }
    const cur = upstream ? upstream.current() : { token: edge.delegationToken, trust: edge.centralTrust, minGeneration: edge.minAuthorityGeneration ?? 0 }
    // An arbitrary resources object cannot stamp a commercial event: only a delegation signed by the central trust.
    if (!cur?.token || !cur.trust) throw new Error('EDGE_EVENT_VERIFIED_DELEGATION_REQUIRED')
    const verified = await verifyDelegation(cur.token, { trust: cur.trust, edgeId: identity.edgeId, now: cur.now ?? now(), minGeneration: cur.minGeneration, verify: verifyEd25519 })
    const d = verified.delegation
    if (!verified.ok || d.edgeKey !== rawPublicKey(privateKeyFromPkcs8(edge.signingPkcs8)) || d.companyId !== identity.companyId || d.outletId !== identity.outletId || !COMMERCE.every(([resource, op]) => edgeMay({ topology, resource, op, delegation: d }).ok)) throw new Error('EDGE_EVENT_VERIFIED_DELEGATION_REQUIRED')
    return { ...base, kind: 'DELEGATED_EDGE', generation: d.generation, delegationRef: createHash('sha256').update(cur.token).digest('hex') }
  }
  const recovery = createEdgeRecovery({ prisma, edge, now, audit: (...a) => audit(...a) })
  const commercialEvents = createEdgeCommercialEvents({ prisma, authority: commercialAuthority, sign: service.sign })
  const sessions = new Map()
  const loginOk = limiter(10, 60_000, now), requestOk = limiter(600, 60_000, now)
  const peers = new Map() // remote address -> requests (laboratory evidence of who talks to the Edge; no payloads)
  const app = new Hono()
  const peer = (c) => c.env?.incoming?.socket?.remoteAddress ?? 'unknown'
  const audit = (action, actorId, metadata = {}) =>
    prisma.auditLog.create({ data: { companyId: identity.companyId, actorId: actorId ?? null, moduleKey: 'runly.edge', entityType: 'edge', action, metadata: { edgeId: identity.edgeId, ...metadata } } }).catch((e) => console.error('[edge] audit', e?.message))

  app.use('*', async (c, next) => {
    const p = peer(c); peers.set(p, (peers.get(p) ?? 0) + 1)
    if (!requestOk(p)) return c.json({ error: 'Demasiadas solicitudes.', code: 'RATE_LIMITED' }, 429)
    await next()
    c.header('Cache-Control', 'no-store')
  })
  app.use('*', recoveryGuard(recovery))

  // ---- public identity (what a terminal shows before pairing; verified by the pinned CA, never trusted alone) ----
  app.get('/edge/identity', async (c) => c.json({ data: {
    edgeId: identity.edgeId, name: identity.name, mode: identity.mode, companyId: identity.companyId, outletId: identity.outletId,
    caFingerprint: identity.caFingerprint, generation: identity.generation, version: EDGE_VERSION, upstream: identity.mode === 'PERMANENT' ? 'none' : 'central',
    capabilities: EDGE_IMPLEMENTED, restore: await recovery.publicView(),
  } }))

  // ---- local administrator session ----
  app.post('/auth/login', async (c) => {
    if (!loginOk(peer(c))) return c.json({ error: 'Demasiados intentos. Espera un minuto.', code: 'RATE_LIMITED' }, 429)
    const b = await c.req.json().catch(() => ({}))
    let admins = edge.admins
    try { admins = JSON.parse(readFileSync(join(edge.dataDir, 'edge.json'), 'utf8')).admins ?? admins } catch { /* keep the loaded list */ }
    const admin = checkAdmin(admins, b.identifier, b.password)
    if (!admin) { await audit('edge.login.failed', null, { identifier: String(b.identifier ?? '').slice(0, 80) }); return c.json({ error: 'Credenciales inválidas.' }, 401) }
    const token = randomBytes(32).toString('base64url')
    sessions.set(token, { profileId: admin.profileId, exp: now() + SESSION_MS })
    await audit('edge.login', admin.profileId)
    return c.json({ data: { access_token: token, expires_in: SESSION_MS / 1000 } })
  })
  const session = (c) => {
    const t = (c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, '')
    const s = sessions.get(t)
    if (!s || s.exp <= now()) { sessions.delete(t); return null }
    return s
  }
  const getUserContext = async (c) => { const s = session(c); return s ? { profile: { id: s.profileId } } : null }
  // One company, one outlet: anything else is another scope.
  const resolveTenantContext = async (c) => {
    const company = c.req.header('x-runly-company-id')
    if (company && company !== identity.companyId) return { ok: false, response: c.json({ error: 'Este Edge pertenece a otra empresa.', code: 'EDGE_SCOPE' }, 403) }
    return { ok: true, tenant: { companyId: identity.companyId } }
  }
  const admin = async (c, next) => {
    const s = session(c)
    if (!s) return c.json({ error: 'No autorizado.' }, 401)
    const scope = await resolveTenantContext(c)
    if (!scope.ok) return scope.response
    c.set('actorId', s.profileId)
    return next()
  }
  app.use('/offline-devices/:id/*',async(c,next)=>{
    const match=new URL(c.req.url).pathname.match(/^\/offline-devices\/([0-9a-f-]{36})\//i)
    if(match&&!await prisma.offlineDevice.findFirst({where:{id:match[1],companyId:identity.companyId,branchId:identity.outletId},select:{id:true}}))return c.json({error:'Dispositivo no encontrado en esta sucursal.',code:'NOT_FOUND'},404)
    return next()
  })
  app.get('/offline-devices',async(c,next)=>{
    await next()
    if(c.res.status>=300)return
    const body=await c.res.json()
    if(Array.isArray(body.data))body.data=body.data.filter((d)=>d.branchId===identity.outletId)
    c.res=new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json'}})
  })

  // Provisioning stays inside this Edge's outlet; renew/revoke/list reuse the instance service and its permission checks.
  app.post('/offline-devices/provision', async (c, next) => {
    const b = await c.req.json().catch(() => ({}))
    if (b.branchId !== identity.outletId) return c.json({ error: 'La caja debe pertenecer a la sucursal de este Edge.', code: 'EDGE_SCOPE' }, 403)
    if (!edgeMay({ topology, resource: 'identity', op: 'issue', delegation: delegationNow() }).ok) return c.json({ code: 'NOT_EDGE_AUTHORITY' }, 409)
    await next()
    if (c.res.status < 300) await audit('edge.terminal.provisioned', session(c)?.profileId, { label: String(b.label ?? '').slice(0, 80) })
  })
  // The wizard lists only what this Edge can provision: its company, its outlet and that outlet's terminals.
  app.get('/offline-devices/provision-options', async (c, next) => {
    const q = c.req.query('companyId')
    if (q && q !== identity.companyId) return c.json({ error: 'Este Edge pertenece a otra empresa.', code: 'EDGE_SCOPE' }, 403)
    await next()
    if (c.res.status !== 200) return
    const { data } = await c.res.json()
    const scoped = { ...data, companies: (data.companies ?? []).filter((x) => x.id === identity.companyId) }
    if (data.outlets) scoped.outlets = data.outlets.filter((o) => o.id === identity.outletId)
    if (data.terminals) scoped.terminals = data.terminals.filter((t) => t.outletId === identity.outletId)
    c.res = new Response(JSON.stringify({ data: scoped }), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  // Device-authenticated sync: only what the matrix gives this Edge AND F03-A implements.
  app.use('/offline-devices/sync/*', async (c, next) => {
    const requestUrl=new URL(c.req.url)
    const baseNeeds = authorityOf(requestUrl.pathname)
    if (!baseNeeds) return c.json({ error: 'No encontrado.', code: 'NOT_FOUND' }, 404)
    const needs=[...baseNeeds]
    if(requestUrl.pathname==='/offline-devices/sync/history'&&['sessions','session'].includes(requestUrl.searchParams.get('kind')))needs.push(['cashSessions','read'])
    for (const [resource, op] of needs) {
      const may = edgeMay({ topology, resource, op, delegation: delegationNow() })
      if (!may.ok) return c.json({ error: 'Este Edge todavía no tiene autoridad para esta operación; los datos de la caja se conservan.', code: may.code, resource, op }, 409)
    }
    return next()
  })
  const projection = createOfflineCatalogProjectionService({ prisma, instanceId: service.instanceId, now })
  app.route('/', createEdgeCommerceDeviceRouter({ prisma, projection }))
  app.route('/', createOfflineDeviceSyncRouter({ prisma, service, projection, now, sharedStock: true, exactShared: () => topology === 'EDGE_PERMANENT' || Boolean(edge.upstream?.centralExact), commercialAuthority, commerceHold: recovery.hold, leaseReattest: (device, leases) => recovery.reattest(device, leases), restoreReconcile: recovery.reconcile, signGrant: createGrantSigner(edge) }))
  app.route('/', createOfflineDevicesRouter({ prisma, service, getUserContext, resolveTenantContext }))

  // ---- administration ----
  app.get('/edge/events', admin, async (c) => {
    try {
      return c.json({ data: await commercialEvents.page({ companyId: identity.companyId, outletId: identity.outletId, edgeId: identity.edgeId, after: c.req.query('after') ?? '0', limit: c.req.query('limit') ? Number(c.req.query('limit')) : 50 }) })
    } catch (err) {
      if (err.status === 400) return c.json({ error: err.message, code: err.code }, 400)
      throw err
    }
  })
  app.get('/edge/status', admin, async (c) => {
    const [devices, products, latest, size, incidents] = await Promise.all([
      service.list({ companyId: identity.companyId, actorId: c.get('actorId') }).catch((e) => ({ error: e.code ?? 'ERROR' })),
      prisma.catalogProduct.count({ where: { companyId: identity.companyId } }),
      prisma.catalogProduct.aggregate({ where: { companyId: identity.companyId }, _max: { updatedAt: true } }),
      prisma.$queryRaw`SELECT pg_database_size(current_database())::bigint AS bytes`,
      prisma.auditLog.findMany({ where: { companyId: identity.companyId, moduleKey: 'runly.edge', action: { endsWith: 'failed' } }, orderBy: { createdAt: 'desc' }, take: 10, select: { action: true, createdAt: true } }),
    ])
    return c.json({ data: {
      identity: { edgeId: identity.edgeId, name: identity.name, mode: identity.mode, companyId: identity.companyId, outletId: identity.outletId, version: EDGE_VERSION, generation: identity.generation, caFingerprint: identity.caFingerprint },
      address, service: { state: 'RUNNING', uptimeSec: Math.round(process.uptime()), memoryMb: Math.round(process.memoryUsage().rss / 1048576) },
      storage: { database: 'postgresql', bytes: Number(size[0]?.bytes ?? 0) },
      terminals: Array.isArray(devices)?devices.filter((d)=>d.branchId===identity.outletId):devices, catalog: { products, lastChangeAt: latest._max.updatedAt },
      connectivity: { upstream: identity.mode === 'PERMANENT' ? 'none' : 'central', internetRequired: false, linkState: upstream?.linkState ?? (identity.mode === 'PERMANENT' ? null : 'UNLINKED') },
      capabilities: EDGE_IMPLEMENTED, incidents, recovery: await recovery.load(),
    } })
  })
  // F03-C sync center: link state, delegation window, pending events and acks, and a manual "sync now".
  app.get('/edge/sync', admin, async (c) => c.json({ data: upstream ? await upstream.status() : { linkState: identity.mode === 'PERMANENT' ? 'NONE' : 'UNLINKED' } }))
  app.post('/edge/sync/run', admin, async (c) => {
    if (!upstream) return c.json({ error: 'Este Edge no está vinculado a una instancia central.', code: 'NOT_LINKED' }, 409)
    await upstream.cycle()
    await audit('edge.sync.manual', c.get('actorId'))
    return c.json({ data: await upstream.status() })
  })
  // Sanitized diagnostic: states, counters and reason codes only (no tokens, keys, payloads or personal data).
  app.get('/edge/sync/diagnostic', admin, async (c) => {
    const s = upstream ? await upstream.status() : null
    const { url: _url, ...safe } = s ?? {}
    await audit('edge.sync.diagnostic', c.get('actorId'))
    c.header('content-disposition', `attachment; filename="runly-edge-diagnostico.json"`)
    return c.json({ v: 'runly.edge-diagnostic/v1', at: new Date(now()).toISOString(), edgeId: identity.edgeId, mode: identity.mode, version: EDGE_VERSION, sync: s ? safe : null,
      recentFailures: await prisma.auditLog.count({ where: { companyId: identity.companyId, moduleKey: 'runly.edge', action: { endsWith: 'failed' } } }) })
  })
  app.get('/edge/sync/acks', admin, async (c) => {
    const state = c.req.query('state')
    const rows = await prisma.edgeUpstreamAck.findMany({ where: state ? { state } : {}, orderBy: { cursor: 'desc' }, take: 100, select: { eventId: true, cursor: true, opId: true, state: true, reasonCode: true, centralRef: true, updatedAt: true } })
    return c.json({ data: rows.map((r) => ({ ...r, cursor: String(r.cursor) })) })
  })
  // Authorized catalog change (price, availability). Terminals pick it up through the same projection cursor.
  app.patch('/edge/catalog/products/:id', admin, async (c) => {
    const b = await c.req.json().catch(() => ({}))
    for (const [res, op] of [['catalog', 'configure'], ...(b.price !== undefined ? [['prices', 'configure']] : [])]) {
      const may = edgeMay({ topology, resource: res, op, delegation: delegationNow() })
      if (!may.ok) return c.json({ code: may.code, resource: res, op }, 409)
    }
    const data = {}
    if (b.price !== undefined) { if (!/^\d{1,8}(\.\d{1,4})?$/.test(String(b.price))) return c.json({ error: 'Precio inválido.', code: 'INVALID_PRICE' }, 400); data.price = String(b.price); data.priceVersion = { increment: 1 } }
    if (b.enabled !== undefined) data.enabled = b.enabled === true
    if (!Object.keys(data).length) return c.json({ error: 'Nada que cambiar.', code: 'EMPTY' }, 400)
    const before = await prisma.catalogProduct.findFirst({ where: { id: c.req.param('id'), companyId: identity.companyId }, select: { id: true, price: true, enabled: true } })
    if (!before) return c.json({ error: 'Producto no encontrado.', code: 'NOT_FOUND' }, 404)
    const after = await prisma.catalogProduct.update({ where: { id: before.id }, data, select: { id: true, price: true, enabled: true, priceVersion: true } })
    await audit('edge.catalog.changed', c.get('actorId'), { productId: before.id, before: { price: String(before.price), enabled: before.enabled }, after: { price: String(after.price), enabled: after.enabled } })
    return c.json({ data: { id: after.id, price: String(after.price), enabled: after.enabled, priceVersion: after.priceVersion } })
  })
  // Shared commercial state for the establishment's administrator (inventory, sales, cash sessions, folio series).
  app.route('/', createEdgeCommerceAdminRouter({ prisma, exactShared: () => topology === 'EDGE_PERMANENT' || Boolean(edge.upstream?.centralExact), admin, scope: { companyId: identity.companyId, outletId: identity.outletId }, audit,devices:service,commercialAuthority,mayManageFolios:()=>topology==='EDGE_HYBRID'?{ok:false,code:'CENTRAL_AUTHORITY'}:edgeMay({topology,resource:'folios',op:'reserve',delegation:null}),mayReserve:()=>edgeMay({topology,resource:'inventory',op:'reserve',delegation:delegationNow()}) }))
  app.route('/', createEdgeAnalyticsRouter({ prisma, admin, scope: { companyId: identity.companyId, outletId: identity.outletId }, mode: identity.mode, upstreamStatus: upstream ? () => upstream.status() : null }))
  app.route('/', createEdgeLocalAdminRouter({ prisma, admin, scope: { companyId: identity.companyId, outletId: identity.outletId }, topology, delegation: delegationNow, audit }))
  app.route('/', createEdgeRecoveryRouter({ prisma, admin, recovery, scope: { companyId: identity.companyId, outletId: identity.outletId }, audit }))
  app.get('/edge/admin', (c) => c.html(readFileSync(new URL('./edge-admin.html', import.meta.url), 'utf8')))
  // AirFlow tokens and font for the admin page: next to the bundle in the distribution, the package in the repo.
  const posUi = [new URL('./pos-ui/', import.meta.url), new URL('../../../../packages/pos-ui/', import.meta.url)].find((u) => existsSync(new URL('src/tokens.css', u)))
  app.get('/edge/pos-ui/tokens.css', (c) => (posUi ? c.body(readFileSync(new URL('src/tokens.css', posUi)), 200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' }) : c.notFound()))
  app.get('/edge/pos-ui/fonts/sn-pro.woff2', (c) => (posUi ? c.body(readFileSync(new URL('fonts/sn-pro.woff2', posUi)), 200, { 'content-type': 'font/woff2', 'cache-control': 'max-age=86400' }) : c.notFound()))

  app.notFound((c) => c.json({ error: 'No encontrado.', code: 'NOT_FOUND' }, 404))
  return { app, peers, sessions }
}

/** HTTPS server for the Edge's current names and addresses; the certificate is re-issued at every start. */
export async function startEdgeServer({ prisma, edge, host = '127.0.0.1', port = 0, names = [], upstream = null }) {
  const all = [...new Set(['localhost', '127.0.0.1', hostname().toLowerCase(), host, ...names].filter((n) => n && n !== '0.0.0.0'))]
  const tls = issueServerCert({ caCertPem: edge.caCertPem, caKeyPem: edge.caKeyPem, edgeId: edge.identity.edgeId, names: all })
  const address = {}
  const { app, peers } = createEdgeApp({ prisma, edge, address, upstream })
  const server = createServer({ key: tls.keyPem, cert: tls.chainPem, minVersion: 'TLSv1.2' }, async (req, res) => {
    try {
      const chunks = []; for await (const ch of req) chunks.push(ch)
      const r = await app.fetch(new Request(`https://${req.headers.host ?? 'edge'}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), { incoming: req })
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()))
    } catch (err) { console.error('[edge]', err?.message ?? err); res.writeHead(500); res.end() }
  })
  await new Promise((r, j) => { server.once('error', j); server.listen(port, host, r) })
  Object.assign(address, { host, port: server.address().port, names: all, url: `https://${host}:${server.address().port}` })
  return { server, address, peers, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r) }) }
}
