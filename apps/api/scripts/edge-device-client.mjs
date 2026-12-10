// F03-A laboratory: a synthetic terminal that speaks the device protocol to an Edge over HTTPS, trusting ONLY the
// Edge CA it was given (no public roots, no relaxed verification). Used for scope/rejection checks and for load
// (many simulated terminals); the real Windows terminals are the Rust runtime (apps/local-runtime/scripts/edge-lab.mjs).
import { request } from 'node:https'
import { request as httpRequest } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { provisionMessage, b64urlEncode } from '@runly/local-identity'
import { generateKeyPair, signerFor } from '@runly/local-identity/node'

/** HTTPS call trusting only `ca` (PEM). Resolves { status, body, ms } or { error: code }. */
export function edgeCall(url, { method = 'GET', headers = {}, body, ca, servername } = {}) {
  const t = performance.now()
  return new Promise((resolve) => {
    const u = new URL(url)
    const data = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
    const req = (u.protocol === 'http:' ? httpRequest : request)({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, ca, servername, agent: false, headers: { ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...headers } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c))
      res.on('end', () => { let b = null; try { b = JSON.parse(Buffer.concat(chunks).toString() || 'null') } catch { b = null } resolve({ status: res.statusCode, body: b, ms: performance.now() - t }) })
    })
    req.on('error', (e) => resolve({ error: e.code ?? e.message, ms: performance.now() - t }))
    if (data) req.write(data)
    req.end()
  })
}

export async function adminLogin(url, ca, identifier, password) {
  const r = await edgeCall(`${url}/auth/login`, { method: 'POST', body: { identifier, password }, ca })
  return r.body?.data?.access_token ?? null
}

/** Provisions a synthetic device (own Ed25519 key) through the administrator's session. */
export async function provisionDevice({ url, ca, token, companyId, outletId, terminalId, users, label = 'Caja sintética', appId = 'runly.pos' }) {
  const key = generateKeyPair()
  const trust = (await edgeCall(`${url}/offline-devices/trust`, { ca, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': companyId } })).body?.data
  const provisionRequestId = randomUUID()
  const proof = b64urlEncode(await signerFor(key.privateKey)(new TextEncoder().encode(provisionMessage({ instanceId: trust?.instanceId, companyId, appId, requestId: provisionRequestId, devicePublicKey: key.publicKey }))))
  const r = await edgeCall(`${url}/offline-devices/provision`, { method: 'POST', ca, headers: { authorization: `Bearer ${token}`, 'x-runly-company-id': companyId },
    body: { provisionRequestId, appId, label, devicePublicKey: key.publicKey, proof, validity: '7d', users, branchId: outletId, terminalId } })
  return { key, trust, status: r.status, body: r.body, deviceId: r.body?.data?.device?.id }
}

/** Device-authenticated GET (runly.sync/v1 proof over path + query). */
export async function deviceGet({ url, ca, path, device, instanceId, now = Date.now() }) {
  const signed = createHash('sha256').update(Buffer.from(path)).digest('hex')
  const proof = b64urlEncode(await signerFor(device.key.privateKey)(new TextEncoder().encode(`runly.sync/v1|${instanceId}|${device.deviceId}|${now}|${signed}`)))
  return edgeCall(`${url}${path}`, { ca, headers: { 'x-runly-device': device.deviceId, 'x-runly-timestamp': String(now), 'x-runly-proof': proof } })
}
export async function devicePost({ url, ca, path, device, instanceId, body, now = Date.now() }) {
  const raw = Buffer.from(JSON.stringify(body ?? {}))
  const proof = b64urlEncode(await signerFor(device.key.privateKey)(new TextEncoder().encode(`runly.sync/v1|${instanceId}|${device.deviceId}|${now}|${createHash('sha256').update(raw).digest('hex')}`)))
  return edgeCall(`${url}${path}`, { method: 'POST', ca, body: raw, headers: { 'x-runly-device': device.deviceId, 'x-runly-timestamp': String(now), 'x-runly-proof': proof } })
}
