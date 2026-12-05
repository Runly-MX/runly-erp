// F01-D reference servers (laboratory only, loopback only): a stub instance API (login, trust, provision, renew)
// signing real grants with @runly/local-identity, and an isolated reference sync service ("/ref-sync/*")
// with idempotency by op id, cursors, tombstones and fault injection. Neither touches a database.
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { encodeSigned, GRANT_VERSION, provisionMessage, renewMessage, findApp, offlineCapabilities } from '../../../packages/local-identity/src/index.js'
import { generateKeyPair, signerFor, verifyB64 } from '../../../packages/local-identity/src/node-crypto.js'

const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
const readBody = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c))) })
const sha = (b) => createHash('sha256').update(b).digest('hex')

export async function startRefServers({ companyId, users, now = () => Date.now() }) {
  const key = generateKeyPair()
  const instanceId = '01900000-0000-7000-8000-00000000f01d'
  const kid = 'lab-key-1'
  const devices = new Map() // id -> { publicKey, status, serial, requestId }
  const sync = {
    items: new Map(), log: [], ops: new Map(), seqs: new Map(), maxSeq: new Map(), pushes: 0,
    faults: { dropReplyOnce: false, failOnce: false, hangMs: 0, offline: false, noSeqCheck: false }, applied: 0,
  }
  const stub = { revoked: new Set(), loginOk: (id, pw) => id === 'admin@example.test' && pw === 'lab-pass' }

  const issue = async (device) => {
    const iat = now()
    const app = findApp('runly.prototype')
    const caps = offlineCapabilities(app)
    return encodeSigned({
      v: GRANT_VERSION, iss: { instanceId, kid }, instanceId, companyId, appId: app.appId, deviceId: device.id, deviceKey: device.publicKey,
      mode: 'OFFLINE_AUTHORIZED', serial: device.serial, iat, nbf: iat, exp: iat + 7 * 86_400_000, readGraceMs: 3 * 86_400_000, maxClockSkewMs: 600_000,
      operatorValidityMs: 7 * 86_400_000, policyVersion: 1, permissionsVersion: 'lab', branchId: null, terminalId: null, capabilities: caps,
      users: users.map((u) => ({ userId: u.userId, name: u.name, capabilities: u.capabilities })),
    }, signerFor(key.privateKey))
  }
  const trust = () => ({ instanceId, keys: [{ kid, publicKey: key.publicKey }], endorsements: [] })

  const stubApi = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const body = JSON.parse((await readBody(req)).toString() || '{}')
    if (url.pathname === '/auth/login') return stub.loginOk(body.identifier, body.password) ? json(res, 200, { data: { access_token: 'lab-token' } }) : json(res, 401, {})
    if (req.headers.authorization !== 'Bearer lab-token') return json(res, 401, {})
    if (url.pathname === '/offline-devices/trust') return json(res, 200, { data: trust() })
    if (url.pathname === '/offline-devices/provision') {
      const msg = provisionMessage({ instanceId, companyId, appId: 'runly.prototype', requestId: body.provisionRequestId, devicePublicKey: body.devicePublicKey })
      if (!(await verifyB64(body.devicePublicKey, msg, body.proof))) return json(res, 400, { code: 'BAD_PROOF' })
      const device = { id: `01900000-0000-7000-8000-${String(devices.size + 1).padStart(12, '0')}`, publicKey: body.devicePublicKey, serial: 1 }
      devices.set(device.id, device)
      return json(res, 201, { data: { device: { id: device.id }, grant: await issue(device), trust: trust() } })
    }
    const m = url.pathname.match(/^\/offline-devices\/([^/]+)\/renew$/)
    if (m) {
      const device = devices.get(m[1])
      if (!device || stub.revoked.has(m[1])) return json(res, 410, { data: { status: 'REVOKED' } })
      if (!(await verifyB64(device.publicKey, renewMessage({ instanceId, deviceId: device.id, serial: body.serial, timestamp: body.timestamp }), body.proof))) return json(res, 400, { code: 'BAD_PROOF' })
      device.serial += 1
      return json(res, 200, { data: { status: 'ACTIVE', grant: await issue(device), trust: trust(), serverTime: now(), staleSerial: body.serial < device.serial - 1 } })
    }
    json(res, 404, {})
  })

  const authed = async (req, bodyOrPath) => {
    const dev = devices.get(req.headers['x-runly-device'])
    if (!dev) return false
    const ts = Number(req.headers['x-runly-timestamp'])
    if (!Number.isFinite(ts) || Math.abs(now() - ts) > 5 * 60_000) return false
    return verifyB64(dev.publicKey, `runly.sync/v1|${instanceId}|${dev.id}|${ts}|${sha(bodyOrPath)}`, String(req.headers['x-runly-proof'] ?? ''))
  }
  const syncApi = createServer(async (req, res) => {
    if (sync.faults.offline) return req.socket.destroy()
    if (sync.faults.hangMs) await new Promise((r) => setTimeout(r, sync.faults.hangMs))
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/ref-sync/catalog') {
      if (!(await authed(req, Buffer.from(url.pathname + url.search)))) return json(res, 401, { code: 'BAD_PROOF' })
      const from = Number(url.searchParams.get('cursor') ?? 0), limit = Math.min(Number(url.searchParams.get('limit') ?? 500), 5000)
      const slice = sync.log.slice(from, from + limit)
      return json(res, 200, { items: slice.filter((c) => c.item).map((c) => c.item), tombstones: slice.filter((c) => c.tombstone).map((c) => c.tombstone), nextCursor: String(from + slice.length), hasMore: from + slice.length < sync.log.length })
    }
    if (url.pathname === '/ref-sync/push') {
      const raw = await readBody(req)
      if (!(await authed(req, raw))) return json(res, 401, { code: 'BAD_PROOF' })
      if (sync.faults.failOnce) { sync.faults.failOnce = false; return json(res, 503, { code: 'DOWN' }) }
      sync.pushes += 1
      const { deviceId, ops } = JSON.parse(raw.toString())
      const results = []
      for (const op of ops) {
        const seen = sync.ops.get(op.opId)
        if (seen) { results.push({ opId: op.opId, status: 'DUPLICATE', remoteRef: seen.ref }); continue }
        const prior = sync.seqs.get(`${deviceId}:${op.seq}`)
        if (prior && prior !== op.opId && !sync.faults.noSeqCheck) { results.push({ opId: op.opId, status: 'CONFLICT', code: 'SEQ_REUSED', detail: 'seq already used by another operation' }); continue }
        const item = sync.items.get(op.payload?.itemId)
        if (!item || !item.active) { results.push({ opId: op.opId, status: 'CONFLICT', code: 'ITEM_INACTIVE', detail: op.payload?.sku }); continue }
        const ref = `R-${sync.ops.size + 1}`
        sync.ops.set(op.opId, { ref, op }); sync.seqs.set(`${deviceId}:${op.seq}`, op.opId); sync.applied += 1
        sync.maxSeq.set(deviceId, Math.max(sync.maxSeq.get(deviceId) ?? 0, op.seq))
        results.push({ opId: op.opId, status: 'ACKED', remoteRef: ref })
      }
      const reply = { results, maxSeq: sync.maxSeq.get(deviceId) ?? 0 }
      if (sync.faults.dropReplyOnce) { sync.faults.dropReplyOnce = false; return req.socket.destroy() } // applied, answer lost
      return json(res, 200, reply)
    }
    json(res, 404, {})
  })

  const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)))
  const [apiPort, syncPort] = [await listen(stubApi), await listen(syncApi)]
  const upsert = (item) => { const prev = sync.items.get(item.id); const rev = (prev?.rev ?? 0) + 1; const full = { active: true, ...item, rev }; sync.items.set(item.id, full); sync.log.push({ item: full }) }
  return {
    apiUrl: `http://127.0.0.1:${apiPort}`, syncUrl: `http://127.0.0.1:${syncPort}`, sync, stub, devices,
    seed(n) { for (let i = 0; i < n; i++) upsert({ id: `it-${i}`, sku: `SKU-${String(i).padStart(6, '0')}`, barcode: `750${String(i).padStart(10, '0')}`, name: `Producto ${i} Ñandú`, priceMinor: 1000 + i }) },
    upsert, remove(id) { sync.items.delete(id); sync.log.push({ tombstone: id }) },
    close() { stubApi.close(); syncApi.close(); stubApi.closeAllConnections?.(); syncApi.closeAllConnections?.() },
  }
}
