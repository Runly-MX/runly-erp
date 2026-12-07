// F03-A: the Edge's own PKI, with node:crypto only (no openssl, no dependency). A local CA (ECDSA P-256) that exists
// only on this Edge, and a server certificate it issues for the Edge's current host names and LAN addresses.
// Terminals never trust this CA globally: they pin its SHA-256 fingerprint at authenticated pairing, for this Edge
// only (apps/local-runtime net.rs). The CA private key never leaves the Edge data directory.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { isIP } from 'node:net'

// OIDs are written as arc lists, not dotted strings: four-arc OIDs (2.5.4.3...) are not IPv4 addresses.
// ---- minimal DER -------------------------------------------------------------------------------------------------
const len = (n) => (n < 0x80 ? Buffer.from([n]) : (() => { const b = []; while (n > 0) { b.unshift(n & 0xff); n >>= 8 } return Buffer.from([0x80 | b.length, ...b]) })())
const tlv = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]) }
const seq = (...p) => tlv(0x30, ...p)
const set = (...p) => tlv(0x31, ...p)
const oid = (...n) => {
  const out = [40 * n[0] + n[1]]
  for (const v of n.slice(2)) { const b = [v & 0x7f]; let x = v >> 7; while (x > 0) { b.unshift((x & 0x7f) | 0x80); x >>= 7 } out.push(...b) }
  return tlv(0x06, Buffer.from(out))
}
const int = (buf) => tlv(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf)
const bool = (v) => tlv(0x01, Buffer.from([v ? 0xff : 0]))
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'))
const octet = (b) => tlv(0x04, b)
const bits = (b, unused = 0) => tlv(0x03, Buffer.from([unused]), b)
const explicit = (n, ...p) => tlv(0xa0 | n, ...p)
const time = (d) => {
  const iso = d.toISOString().replace(/[-:T]/g, '').slice(0, 14) // YYYYMMDDHHMMSS
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(`${iso.slice(2)}Z`)) : tlv(0x18, Buffer.from(`${iso}Z`))
}
const name = (cn) => seq(set(seq(oid(2, 5, 4, 3), utf8(cn))))
const ext = (id, critical, value) => seq(oid(...id), ...(critical ? [bool(true)] : []), octet(value))
const ECDSA_SHA256 = seq(oid(1, 2, 840, 10045, 4, 3, 2))
const sanEntry = (n) => {
  if (isIP(n) === 4) return tlv(0x87, Buffer.from(n.split('.').map(Number)))
  if (isIP(n) === 6) return null // shortcut: IPv4 and DNS names only; add IPv6 when an Edge needs it
  return tlv(0x82, Buffer.from(n, 'ascii'))
}

function certificate({ subject, issuer, publicKey, signingKey, days, ca, names = [] }) {
  const serial = randomBytes(16); serial[0] &= 0x7f; if (serial[0] === 0) serial[0] = 1
  const from = new Date(Date.now() - 5 * 60_000), to = new Date(Date.now() + days * 86_400_000)
  const extensions = ca
    ? [ext([2, 5, 29, 19], true, seq(bool(true))), ext([2, 5, 29, 15], true, bits(Buffer.from([0x06]), 1))]
    : [ext([2, 5, 29, 19], true, seq()), ext([2, 5, 29, 15], true, bits(Buffer.from([0x80]), 7)), ext([2, 5, 29, 37], false, seq(oid(1, 3, 6, 1, 5, 5, 7, 3, 1))),
      ext([2, 5, 29, 17], false, seq(...names.map(sanEntry).filter(Boolean)))]
  const tbs = seq(explicit(0, int(Buffer.from([2]))), int(serial), ECDSA_SHA256, name(issuer), seq(time(from), time(to)), name(subject),
    publicKey.export({ type: 'spki', format: 'der' }), explicit(3, seq(...extensions)))
  return seq(tbs, ECDSA_SHA256, bits(sign('sha256', tbs, { key: signingKey, dsaEncoding: 'der' })))
}

const pem = (label, der) => `-----BEGIN ${label}-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`
const derOf = (pemText) => Buffer.from(pemText.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64')
export const fingerprintOf = (certPem) => createHash('sha256').update(derOf(certPem)).digest('hex')

/** New Edge CA. Returns PEMs; the key is PKCS#8. */
export function createEdgeCa({ edgeId, days = 3650 }) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const cn = `Runly Edge CA ${edgeId}`
  const cert = certificate({ subject: cn, issuer: cn, publicKey, signingKey: privateKey, days, ca: true })
  return { caCertPem: pem('CERTIFICATE', cert), caKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }), fingerprint: createHash('sha256').update(cert).digest('hex') }
}

/** Server certificate for the Edge's names and addresses, issued by its CA (re-issued when an address changes). */
export function issueServerCert({ caCertPem, caKeyPem, edgeId, names, days = 30 }) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const cert = certificate({ subject: `Runly Edge ${edgeId}`, issuer: `Runly Edge CA ${edgeId}`, publicKey, signingKey: createPrivateKey(caKeyPem), days, ca: false, names })
  return { certPem: pem('CERTIFICATE', cert), keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }), chainPem: pem('CERTIFICATE', cert) + caCertPem }
}

export const publicKeyPemOf = (keyPem) => createPublicKey(keyPem).export({ type: 'spki', format: 'pem' })
