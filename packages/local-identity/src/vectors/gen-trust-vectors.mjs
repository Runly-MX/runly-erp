// Regenerates trust-vectors.json: JS reference results for the Rust runtime to reproduce (laboratory keys only).
import { writeFileSync } from 'node:fs'
import { generateKeyPair, signerFor, verifyB64 } from '../node-crypto.js'
import { b64urlEncode } from '../grant.js'
import { initialTrust, applyTrustUpdate, trustUpdateMessage } from '../trust-recovery.js'
const sign = async (kp, msg) => b64urlEncode(await signerFor(kp.privateKey)(new TextEncoder().encode(msg)))
const root = generateKeyPair(), recovery = generateKeyPair(), next = generateKeyPair(), other = generateKeyPair()
const s0 = initialTrust({ instanceId: 'inst', keys: [{ kid: 'k1', publicKey: root.publicKey }], recoveryKey: recovery.publicKey })
const mk = async (o, signer) => { const u = { instanceId: 'inst', trustVersion: 2, action: 'ROTATE', addKeys: [{ kid: 'k2', publicKey: next.publicKey }], retireKids: [], minGrantSerial: 0, signedBy: 'k1', ...o }; return { ...u, signature: await sign(signer, trustUpdateMessage(u)) } }
const cases = []
const run = async (name, state, update) => { const r = await applyTrustUpdate(state, update, verifyB64); cases.push({ name, state, update, expect: r.ok ? { ok: true, state: r.state } : { ok: false, code: r.code } }); return r }
const r1 = await run('rotate by trusted key', s0, await mk({}, root))
await run('retire needs recovery (root cannot)', r1.state, await mk({ trustVersion: 3, action: 'RETIRE', retireKids: ['k1'], addKeys: [], minGrantSerial: 50 }, root))
await run('ordinary retirement without keepKids takes the endorsed key too', r1.state, await mk({ trustVersion: 3, action: 'RETIRE', retireKids: ['k1'], addKeys: [], minGrantSerial: 50 }, recovery))
const r3 = await run('retire by recovery keeping the endorsed successor', r1.state, await mk({ trustVersion: 3, action: 'RETIRE', retireKids: ['k1'], keepKids: ['k2'], addKeys: [], minGrantSerial: 50 }, recovery))
await run('rollback refused', r3.state, await mk({ trustVersion: 2 }, recovery))
await run('version gap refused', r3.state, await mk({ trustVersion: 9, addKeys: [{ kid: 'k3', publicKey: other.publicKey }] }, recovery))
await run('other instance refused', r3.state, await mk({ instanceId: 'other', trustVersion: 4 }, recovery))
await run('unknown signer refused', r3.state, await mk({ trustVersion: 4, signedBy: 'zz' }, other))
await run('would leave no key', r3.state, await mk({ trustVersion: 4, action: 'RETIRE', retireKids: ['k2'], addKeys: [] }, recovery))
await run('rotate cannot retire', r1.state, await mk({ trustVersion: 3, retireKids: ['k1'], addKeys: [] }, root))
await run('rotate cannot keep', r1.state, await mk({ trustVersion: 3, keepKids: ['k2'] }, root))
// F03-A: a compromised k2 endorses k3 (attacker key) before the retirement reaches the device; retiring k2 removes k3 too.
const r4 = await run('rotate by k2 adds k3 endorsed by k2', r3.state, await mk({ trustVersion: 4, signedBy: 'k2', addKeys: [{ kid: 'k3', publicKey: other.publicKey }] }, next))
const fresh = generateKeyPair()
const r5 = await run('retire cascades to keys the retired key endorsed', r4.state, await mk({ trustVersion: 5, action: 'RETIRE', retireKids: ['k2'], addKeys: [{ kid: 'k4', publicKey: fresh.publicKey }], signedBy: undefined }, recovery))
await run('a retired key cannot come back', r5.state, await mk({ trustVersion: 6, signedBy: 'k4', addKeys: [{ kid: 'k3', publicKey: other.publicKey }] }, fresh))
await run('retired key cannot sign a rotation', r5.state, await mk({ trustVersion: 6, signedBy: 'k2', addKeys: [{ kid: 'k9', publicKey: other.publicKey }] }, next))
await run('legacy device without recovery authority', { ...s0, recoveryKey: undefined }, await mk({}, root))
writeFileSync(new URL('./trust-vectors.json', import.meta.url), JSON.stringify({ version: 1, cases }, null, 1))
console.log(cases.length, 'trust vectors')
