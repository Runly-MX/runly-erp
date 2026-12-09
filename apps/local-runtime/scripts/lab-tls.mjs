// F02-F laboratory TLS: per-run PKI and a TLS terminator in front of the plain-HTTP lab backend.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:https'
import { join, dirname, resolve } from 'node:path'

/** Per-run lab PKI in `d` (openssl from Git for Windows): a CA, a localhost certificate it issues, one it issues for
 * another host name, and a self-signed localhost certificate. Nothing goes to the Windows certificate store. */
export function labCerts(d, label) {
  mkdirSync(d, { recursive: true })
  let openssl=process.env.RUNLY_LAB_OPENSSL??'openssl'
  if(!process.env.RUNLY_LAB_OPENSSL&&process.platform==='win32'&&spawnSync(openssl,['version'],{stdio:'ignore'}).status!==0){
    const git=execFileSync('where.exe',['git'],{encoding:'utf8'}).trim().split(/\r?\n/)[0]
    const bundled=resolve(dirname(git),'..','usr','bin','openssl.exe')
    if(existsSync(bundled))openssl=bundled
  }
  const o = (...a) => execFileSync(openssl, a, { cwd: d, stdio: 'pipe' })
  writeFileSync(join(d, 'good.ext'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n')
  writeFileSync(join(d, 'wrong.ext'), 'subjectAltName=DNS:wrong-host.example\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n')
  writeFileSync(join(d, 'ca.ext'), 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n')
  o('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', `/CN=Runly F02-F lab CA ${label}`, '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
  for (const [n, cn] of [['good', 'localhost'], ['wrong', 'wrong-host.example']]) {
    o('req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', `${n}.key`, '-out', `${n}.csr`, '-subj', `/CN=${cn}`)
    o('x509', '-req', '-in', `${n}.csr`, '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${n}.pem`, '-days', '2', '-extfile', `${n}.ext`)
  }
  o('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', 'self.key', '-out', 'self.pem', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1')
  const r = (f) => readFileSync(join(d, f))
  return { ca: join(d, 'ca.pem'), good: { key: r('good.key'), cert: r('good.pem') }, wrong: { key: r('wrong.key'), cert: r('wrong.pem') }, self: { key: r('self.key'), cert: r('self.pem') } }
}

/** TLS terminator in front of the plain-HTTP lab backend. */
export async function labTlsProxy(target, tls) {
  const s = createServer(tls, async (req, res) => {
    const chunks = []; for await (const ch of req) chunks.push(ch)
    try {
      const r = await fetch(target + req.url, { method: req.method, headers: { ...req.headers, host: new URL(target).host }, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) })
      res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !['content-encoding', 'transfer-encoding', 'content-length'].includes(k)))); res.end(Buffer.from(await r.arrayBuffer()))
    } catch { req.socket.destroy() }
  })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  return { server: s, port: s.address().port }
}
