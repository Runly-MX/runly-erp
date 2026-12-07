#!/usr/bin/env node
// F03-A: tool of the offline recovery authority (runly.trust-update/v2). Signs ROTATE/RETIRE updates with the
// recovery private key, on a machine that is not the instance server. The signed update is a public document: the
// operator publishes it in instance_config.offline_trust_updates (see docs/RUNLY_EDGE_F03A_LOCAL_AUTHORITY_FOUNDATION.md,
// recovery custody). Laboratory keys only in this repository; never commit or print a real private key.
//
//   node scripts/offline-trust.mjs lab-keypair <new-file.json>            synthetic key pair (laboratory)
//   node scripts/offline-trust.mjs kid <publicKey>                        kid the instance uses for a public key
//   node scripts/offline-trust.mjs sign --recovery <keyfile.json> --instance <id> --version <n> --action RETIRE|ROTATE
//        [--retire kid,kid] [--keep kid,kid] [--add publicKey,publicKey] [--min-serial n] > update.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { signTrustUpdate } from '../packages/local-identity/src/index.js'
import { generateKeyPair, privateKeyFromPkcs8, signerFor } from '../packages/local-identity/src/node-crypto.js'

const kidOf = (publicKey) => createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined }
const list = (name) => (arg(name) ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const [cmd, first] = process.argv.slice(2)

if (cmd === 'lab-keypair') {
  if (!first || existsSync(first)) { console.error('usage: lab-keypair <new-file.json> (never overwrites)'); process.exit(2) }
  const k = generateKeyPair()
  writeFileSync(first, JSON.stringify({ lab: true, publicKey: k.publicKey, pkcs8: k.pkcs8 }), { mode: 0o600 })
  console.log(JSON.stringify({ publicKey: k.publicKey, kid: kidOf(k.publicKey), file: first }))
} else if (cmd === 'kid') {
  console.log(kidOf(first ?? ''))
} else if (cmd === 'sign') {
  const action = arg('action')
  const version = Number(arg('version'))
  if (!['ROTATE', 'RETIRE'].includes(action) || !Number.isInteger(version) || version < 2 || !arg('instance')) {
    console.error('sign needs --recovery --instance --version (>= 2) --action ROTATE|RETIRE'); process.exit(2)
  }
  const key = JSON.parse(readFileSync(arg('recovery'), 'utf8'))
  const update = {
    instanceId: arg('instance'), trustVersion: version, action, retireKids: list('retire'), keepKids: list('keep'),
    addKeys: list('add').map((publicKey) => ({ kid: kidOf(publicKey), publicKey })), minGrantSerial: Number(arg('min-serial') ?? 0),
  }
  console.log(JSON.stringify(await signTrustUpdate(update, signerFor(privateKeyFromPkcs8(key.pkcs8)))))
} else {
  console.error('commands: lab-keypair | kid | sign'); process.exit(2)
}
