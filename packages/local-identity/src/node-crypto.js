// Node adapters (server and tests). Raw 32-byte Ed25519 keys travel as base64url.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign as nodeSign, verify as nodeVerify } from 'node:crypto'
import { b64urlDecode, b64urlEncode } from './grant.js'

const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export function publicKeyFromRaw(raw) {
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(raw)]), format: 'der', type: 'spki' })
}
export function rawPublicKey(keyObject) {
  return b64urlEncode(new Uint8Array(createPublicKey(keyObject).export({ format: 'der', type: 'spki' }).subarray(SPKI_PREFIX.length)))
}
export async function verifyEd25519(rawKey, data, signature) {
  try { return nodeVerify(null, Buffer.from(data), publicKeyFromRaw(rawKey), Buffer.from(signature)) } catch { return false }
}
export function signerFor(privateKey) {
  return async (data) => new Uint8Array(nodeSign(null, Buffer.from(data), privateKey))
}
export function generateKeyPair() {
  const { privateKey } = generateKeyPairSync('ed25519')
  return { privateKey, publicKey: rawPublicKey(privateKey), pkcs8: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') }
}
export const privateKeyFromPkcs8 = (b64) => createPrivateKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'pkcs8' })
export const verifyB64 = (publicKey, message, signature) => verifyEd25519(b64urlDecode(publicKey), new TextEncoder().encode(message), b64urlDecode(signature))
