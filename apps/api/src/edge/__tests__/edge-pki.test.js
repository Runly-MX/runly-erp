// F03-A: the Edge PKI produces certificates that Node's X.509 parser and a real TLS handshake accept, chained to the
// CA and valid only for the names issued (the Rust terminal additionally pins the CA fingerprint, see edge-lab).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import { createServer } from 'node:https'
import { request } from 'node:https'
import { createEdgeCa, issueServerCert, fingerprintOf } from '../edge-pki.js'

test('CA and server certificate: chain, names, fingerprint, and a TLS handshake that trusts only this CA', async () => {
  const ca = createEdgeCa({ edgeId: 'e1' })
  const caX = new X509Certificate(ca.caCertPem)
  assert.equal(caX.ca, true)
  assert.equal(fingerprintOf(ca.caCertPem), ca.fingerprint)
  assert.equal(caX.fingerprint256.replace(/:/g, '').toLowerCase(), ca.fingerprint)
  const srv = issueServerCert({ ...ca, edgeId: 'e1', names: ['localhost', '127.0.0.1', 'runly-edge.local'] })
  const x = new X509Certificate(srv.certPem)
  assert.equal(x.ca, false)
  assert.ok(x.verify(caX.publicKey), 'signed by the Edge CA')
  assert.ok(x.checkIssued(caX))
  assert.ok(x.checkIP('127.0.0.1') && x.checkHost('runly-edge.local') && !x.checkHost('example.com'))

  const server = createServer({ key: srv.keyPem, cert: srv.chainPem }, (_, res) => res.end('ok'))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const get = (opts) => new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path: '/', agent: false, ...opts }, (res) => { res.resume(); res.on('end', () => resolve('ok')) })
    req.on('error', (e) => resolve(e.code)); req.end()
  })
  assert.equal(await get({ ca: ca.caCertPem }), 'ok')
  assert.equal(await get({}), 'SELF_SIGNED_CERT_IN_CHAIN', 'public roots do not know this CA')
  const other = createEdgeCa({ edgeId: 'e2' })
  assert.notEqual(await get({ ca: other.caCertPem }), 'ok', 'another Edge CA is refused')
  server.closeAllConnections(); server.close()
})
