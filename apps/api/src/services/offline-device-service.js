// F01-C: provisioning, renewal and revocation of local app installations, and the offline grants the instance
// signs for them. Contract and verifier: packages/local-identity. The private key of a device never reaches
// the server; the instance signing key never reaches a device.
import { createHash } from 'node:crypto'
import {
  GRANT_VERSION, ENDORSEMENT_VERSION, encodeSigned, provisionMessage, renewMessage, findApp, offlineCapabilities,
  normalizePolicy, normalizeRefundPolicy, VALIDITY_PRESETS, trustUpdateMessage, b64urlDecode,
} from '@runly/local-identity'
import { generateKeyPair, privateKeyFromPkcs8, rawPublicKey, signerFor, verifyB64 } from '@runly/local-identity/node'
import { printPolicyClaim } from '../routes/pos/pos-print-policy-service.js'
import { resolveCompanyPermissions, hasCompanyPermission } from '../lib/company-scoped-permissions.js'
import { createPosPeople } from './pos-people.js'

const KEYS_CONFIG = 'offline_signing_keys'
// F03-A: signed trust updates (rotation/retirement by the recovery authority). Public, signed documents: a database
// writer cannot forge one, because the instance and every device verify them with the recovery PUBLIC key.
export const TRUST_UPDATES_CONFIG = 'offline_trust_updates'
const INSTANCE_CONFIG = 'instance_id'
const PROOF_WINDOW_MS = 5 * 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const B64_KEY = /^[A-Za-z0-9_-]{43}$/
export const REVOCATION_KINDS = Object.freeze(['ADMINISTRATIVE', 'LOST', 'COMPROMISED'])

// App capability -> ERP permission a user must hold for it to enter their grant. Unlisted = never granted.
// null = company membership is enough (synthetic prototype data only).
export const CAPABILITY_PERMISSION = Object.freeze({
  'prototype.catalog.read': null,
  'prototype.note.create': null,
  'prototype.sim.create': null,
  'device.recover': 'identity.devices.provision',
  'pos.catalog.read': 'pos.terminal.use',
  'pos.sale.create': 'pos.orders.create',
  'pos.discount.apply': 'pos.discounts.apply',
  // F02-C till on the device: the same permissions the online caja screens require.
  'pos.session.open': 'pos.caja.operate',
  'pos.session.close': 'pos.caja.close',
  'pos.cash.movement': 'pos.cash.manage',
  'pos.receipt.read': 'pos.orders.read',
  // R08: new copies of an issued receipt need their own permission; reading a receipt never grants it.
  'pos.receipt.reprint': 'pos.receipts.reprint',
  'pos.print.exception': 'pos.print.exception',
  'pos.printer.manage': 'pos.settings.manage',
  'pos.receipt.designTest': 'pos.receiptDesign.testPrint',
  'pos.return.create': 'pos.refunds.create',
  'inventory.items.read': 'inventory.items.read',
  'inventory.count.create': 'inventory.items.update',
  'ledger.accounts.read': 'ledger.accounts.read',
  'attendance.punch.create': null,
})

export class OfflineDeviceError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code }
}

// Someone who left a register stays in its list with `endedAt` (and `removed` when an administrator took them out): their
// sales may still be on the way and the import checks who made them. Only the current ones are signed, shown or counted.
const current = (users) => (users ?? []).filter((u) => !u.endedAt)

const kidOf = (publicKey) => createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)

export function createOfflineDeviceService({ prisma, now = () => Date.now(), env = process.env }) {
  async function config(key) { return (await prisma.instanceConfig.findUnique({ where: { key } }))?.value ?? null }
  async function setConfig(key, value) {
    await prisma.instanceConfig.upsert({ where: { key }, update: { value }, create: { key, value } })
  }

  async function instanceId() {
    const existing = await config(INSTANCE_CONFIG)
    if (existing) return existing
    const [{ id }] = await prisma.$queryRaw`SELECT uuidv7()::text AS id`
    // Concurrent first calls: the unique key keeps the first writer.
    await prisma.instanceConfig.upsert({ where: { key: INSTANCE_CONFIG }, update: {}, create: { key: INSTANCE_CONFIG, value: id } })
    return config(INSTANCE_CONFIG)
  }

  // Signing keys (F01-D P0). Production: RUNLY_OFFLINE_SIGNING_KEY (PKCS8 base64, from the host's secret store).
  // A private key kept in instance_config is readable by anyone with database access, so it is only used when
  // RUNLY_OFFLINE_ALLOW_DB_KEY=true (lab/tests). Without either, issuing fails closed (KEY_NOT_CONFIGURED) and a
  // legacy stored key is verify-only: its public half stays trusted so earlier grants keep verifying until `exp`.
  // When the env key is set and a legacy private key exists, the legacy key endorses the new one once (devices
  // accept it at their next renewal) and its private half is then erased. RUNLY_OFFLINE_SIGNING_KEY_RETIRING
  // (the previous env key) does the same endorsement for an env-to-env rotation and is never stored.
  const labKeyAllowed = () => env.RUNLY_OFFLINE_ALLOW_DB_KEY === 'true'
  const notConfigured = () => new OfflineDeviceError('La firma de concesiones offline no está configurada en esta instancia.', 503, 'KEY_NOT_CONFIGURED')
  const readStored = async () => JSON.parse((await config(KEYS_CONFIG)) ?? 'null')

  async function endorse(signer, kid, publicKey) {
    const inst = await instanceId()
    return encodeSigned({ v: ENDORSEMENT_VERSION, iss: { instanceId: inst, kid: signer.kid }, instanceId: inst, key: { kid, publicKey }, iat: now() }, signerFor(signer.privateKey))
  }

  async function keyring() {
    const stored = await readStored()
    if (env.RUNLY_OFFLINE_SIGNING_KEY) {
      const privateKey = privateKeyFromPkcs8(env.RUNLY_OFFLINE_SIGNING_KEY)
      const publicKey = rawPublicKey(privateKey)
      const current = { kid: kidOf(publicKey), privateKey, publicKey }
      const previous = [], endorsements = [...(stored?.endorsements ?? [])]
      const retiring = []
      if (env.RUNLY_OFFLINE_SIGNING_KEY_RETIRING) {
        const pk = privateKeyFromPkcs8(env.RUNLY_OFFLINE_SIGNING_KEY_RETIRING)
        retiring.push({ kid: kidOf(rawPublicKey(pk)), privateKey: pk, publicKey: rawPublicKey(pk) })
      }
      if (stored?.current?.pkcs8) retiring.push({ kid: stored.current.kid, privateKey: privateKeyFromPkcs8(stored.current.pkcs8), publicKey: stored.current.publicKey })
      let changed = false
      for (const old of retiring) {
        if (old.kid === current.kid) continue
        endorsements.unshift(await endorse(old, current.kid, current.publicKey))
        previous.push({ kid: old.kid, publicKey: old.publicKey })
        changed = true
      }
      for (const p of [...(stored?.previous ?? []), ...(stored?.current && stored.current.kid !== current.kid ? [{ kid: stored.current.kid, publicKey: stored.current.publicKey }] : [])]) {
        if (p.kid !== current.kid && !previous.some((x) => x.kid === p.kid)) previous.push({ kid: p.kid, publicKey: p.publicKey })
      }
      if (changed || stored?.current?.pkcs8) {
        // Public halves only: the legacy private key is erased in the same write that stores its endorsement.
        await setConfig(KEYS_CONFIG, JSON.stringify({ current: { kid: current.kid, publicKey: current.publicKey }, previous: previous.slice(0, 5), endorsements: endorsements.slice(0, 5) }))
        console.warn('[offline-devices] signing key moved to the managed secret; legacy private key erased')
      }
      return { current, previous: previous.slice(0, 5), endorsements: endorsements.slice(0, 5), source: 'env' }
    }
    if (stored && !labKeyAllowed()) {
      return { current: { kid: stored.current.kid, publicKey: stored.current.publicKey, privateKey: null }, previous: stored.previous ?? [], endorsements: stored.endorsements ?? [], source: 'verify-only' }
    }
    if (!stored && !labKeyAllowed()) throw notConfigured()
    let ring = stored
    if (!ring) {
      const k = generateKeyPair()
      await prisma.instanceConfig.upsert({ where: { key: KEYS_CONFIG }, update: {}, create: { key: KEYS_CONFIG, value: JSON.stringify({ current: { kid: kidOf(k.publicKey), pkcs8: k.pkcs8, publicKey: k.publicKey }, previous: [], endorsements: [] }) } })
      ring = await readStored()
    }
    if (!ring.current.pkcs8) return { current: { ...ring.current, privateKey: null }, previous: ring.previous, endorsements: ring.endorsements, source: 'verify-only' }
    return { current: { ...ring.current, privateKey: privateKeyFromPkcs8(ring.current.pkcs8) }, previous: ring.previous, endorsements: ring.endorsements, source: 'instance_config' }
  }

  async function signingRing() {
    const ring = await keyring()
    if (!ring.current.privateKey) throw notConfigured()
    // Fail closed: a key the recovery authority retired never signs again, even if it is still configured.
    if (retiredKids(await trustUpdates(), ring.endorsements).has(ring.current.kid)) {
      throw new OfflineDeviceError('La clave de firma fue retirada por la autoridad de recuperación. Configure la nueva clave.', 503, 'KEY_RETIRED')
    }
    return ring
  }

  // ---- Trust updates (F03-A) ---------------------------------------------------------------------------------
  // RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY: public half of the recovery authority (the private half never reaches this
  // server, see docs/RUNLY_EDGE_F03A_LOCAL_AUTHORITY_FOUNDATION.md). Only recovery-signed updates are published here;
  // ordinary rotation keeps using endorsements. The longest valid sequential prefix counts; anything else is ignored.
  const recoveryKey = () => (B64_KEY.test(env.RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY ?? '') ? env.RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY : null)
  async function trustUpdates() {
    const rk = recoveryKey()
    if (!rk) return []
    const inst = await instanceId()
    const all = JSON.parse((await config(TRUST_UPDATES_CONFIG)) ?? '[]').sort((a, b) => a.trustVersion - b.trustVersion)
    const out = []
    for (const u of all) {
      if (u.instanceId !== inst || u.trustVersion !== out.length + 2 || !['ROTATE', 'RETIRE'].includes(u.action)) break
      if (!(await verifyB64(rk, trustUpdateMessage(u), u.signature ?? ''))) { console.warn(`[offline-devices] trust update v${u.trustVersion} ignored: bad recovery signature`); break }
      out.push(u)
    }
    return out
  }
  const claimsOf = (token) => { try { return JSON.parse(new TextDecoder().decode(b64urlDecode(token.split('.')[0]))) } catch { return null } }
  /** Retired kids: every RETIRE plus, transitively, the keys a retired key endorsed (unless kept by that update). */
  function retiredKids(updates, endorsements) {
    const endorsedBy = new Map()
    for (const e of endorsements) { const c = claimsOf(e); if (c?.key?.kid && c?.iss?.kid) endorsedBy.set(c.key.kid, c.iss.kid) }
    const out = new Set()
    for (const u of updates.filter((x) => x.action === 'RETIRE')) {
      const keep = new Set(u.keepKids ?? [])
      for (const kid of u.retireKids ?? []) out.add(kid)
      for (let grew = true; grew;) {
        grew = false
        for (const [kid, by] of endorsedBy) if (out.has(by) && !out.has(kid) && !keep.has(kid)) { out.add(kid); grew = true }
      }
    }
    return out
  }

  async function trust() {
    const ring = await keyring()
    const updates = await trustUpdates()
    const retired = retiredKids(updates, ring.endorsements)
    const all = [{ kid: ring.current.kid, publicKey: ring.current.publicKey }, ...ring.previous.map(({ kid, publicKey }) => ({ kid, publicKey })), ...updates.flatMap((u) => u.addKeys ?? [])]
    const unique = all.filter((k, i) => all.findIndex((x) => x.kid === k.kid) === i)
    const alive = (e) => { const c = claimsOf(e); return !!c && !retired.has(c.iss?.kid) && !retired.has(c.key?.kid) }
    return {
      instanceId: await instanceId(),
      keys: unique.filter((k) => !retired.has(k.kid)),
      retired: unique.filter((k) => retired.has(k.kid)),
      endorsements: ring.endorsements.filter(alive),
      ...(recoveryKey() ? { recoveryKey: recoveryKey() } : {}),
      trustVersion: updates.length ? updates.at(-1).trustVersion : 1,
      trustUpdates: updates,
    }
  }

  /** New signing key, endorsed by the current one so provisioned devices accept it at their next renewal. */
  async function rotateKey() {
    const ring = await signingRing()
    if (ring.source === 'env') throw new OfflineDeviceError('La clave de firma la administra el servidor (variable de entorno).', 409, 'KEY_MANAGED_BY_ENV')
    const next = generateKeyPair()
    const kid = kidOf(next.publicKey)
    const endorsement = await encodeSigned({ v: ENDORSEMENT_VERSION, iss: { instanceId: await instanceId(), kid: ring.current.kid }, instanceId: await instanceId(), key: { kid, publicKey: next.publicKey }, iat: now() }, signerFor(ring.current.privateKey))
    await setConfig(KEYS_CONFIG, JSON.stringify({
      current: { kid, pkcs8: next.pkcs8, publicKey: next.publicKey },
      previous: [{ kid: ring.current.kid, publicKey: ring.current.publicKey }, ...ring.previous].slice(0, 3),
      endorsements: [endorsement, ...ring.endorsements].slice(0, 3),
    }))
    return { kid }
  }

  const people = createPosPeople({ prisma })

  // Current people and their capabilities: permissions of a member plus the POS staff role (no account needed). Whoever
  // lost both drops out.
  async function grantUsers(companyId, requested, capabilities) {
    const users = []
    const staff = new Map((await people.staffFor(companyId, requested.map((r) => r.userId))).map((s) => [s.personId, s]))
    for (const { userId } of requested) {
      const profile = await prisma.userProfile.findUnique({ where: { id: userId }, select: { id: true, displayName: true, isBot: true, enabled: true } })
      if (profile && (profile.isBot || !profile.enabled)) continue
      const person = staff.get(userId)
      const member = profile && await prisma.membership.findFirst({ where: { userId, companyId, enabled: true }, select: { id: true } })
      const perms = member ? await resolveCompanyPermissions({ prisma, profileId: userId, companyId }) : null
      const caps = capabilities.filter((cap) => person?.capabilities.includes(cap)
        || (member && (CAPABILITY_PERMISSION[cap] === null || (CAPABILITY_PERMISSION[cap] && hasCompanyPermission(perms, CAPABILITY_PERMISSION[cap])))))
      if (caps.length) users.push({ userId, name: profile?.displayName ?? person?.name ?? null, capabilities: caps })
    }
    return users
  }

  async function issue(device, users, serial) {
    const ring = await signingRing()
    const inst = await instanceId()
    const issuedAt = now()
    const policy = normalizePolicy(device.policy)
    const printing = printPolicyClaim(await prisma.posPrintPolicy.findMany({ where: { companyId: device.companyId } }), { outletId: device.branchId, terminalId: device.terminalId })
    // AirFlow D2 (I8): a register records externally approved cards only if this instance imports them into an enabled card method.
    const card = Boolean(await prisma.posPaymentMethod.findFirst({ where: { companyId: device.companyId, kind: 'CARD', enabled: true }, select: { id: true } }))
    // AirFlow D2: sales may name a customer (id + price group) only where this instance has customers to import them against (never an Edge's own store).
    const customers = Boolean(await prisma.posCustomerProfile.findFirst({ where: { companyId: device.companyId, enabled: true }, select: { contactId: true } }))
    const posPolicy = { ...(device.capabilities?.includes('pos.return.create') ? { refunds: normalizeRefundPolicy(device.policy?.refunds) } : {}), ...(printing ? { printing } : {}), ...(card ? { payments: { card: true } } : {}), ...(customers ? { customers: true } : {}) }
    const claims = {
      v: GRANT_VERSION, iss: { instanceId: inst, kid: ring.current.kid }, instanceId: inst, companyId: device.companyId,
      appId: device.appId, deviceId: device.id, deviceKey: device.publicKey, mode: 'OFFLINE_AUTHORIZED', serial,
      iat: issuedAt, nbf: issuedAt, exp: issuedAt + policy.deviceValidityMs, readGraceMs: policy.readGraceMs,
      maxClockSkewMs: policy.maxClockSkewMs, operatorValidityMs: policy.operatorValidityMs,
      policyVersion: 1, permissionsVersion: createHash('sha256').update(JSON.stringify(users)).digest('base64url').slice(0, 16),
      branchId: device.branchId ?? null, terminalId: device.terminalId ?? null,
      capabilities: device.capabilities, users,
      // F02-E2: the refund policy travels signed; only grants that carry the refund capability get it.
      ...(Object.keys(posPolicy).length ? { posPolicy } : {}),
    }
    return encodeSigned(claims, signerFor(ring.current.privateKey))
  }

  async function assertManage(companyId, actorId, key) {
    const perms = await resolveCompanyPermissions({ prisma, profileId: actorId, companyId })
    if (!hasCompanyPermission(perms, key)) throw new OfflineDeviceError('No tienes permiso para administrar dispositivos.', 403, 'PERMISSION_DENIED')
  }

  /**
   * body: { provisionRequestId, appId, label, devicePublicKey, proof, users:[{userId}], validity, capabilities?,
   * branchId?, terminalId? }. The proof is the device's signature over provisionMessage(): possession of the key.
   * Repeating the same request (lost answer) returns the same device and a fresh copy of its grant.
   */
  async function provision({ companyId, actorId, body }) {
    await assertManage(companyId, actorId, 'identity.devices.provision')
    // Fail closed before any write: without a signing key no device row may exist (the sync routes trust the row).
    await signingRing()
    const app = findApp(body?.appId)
    if (!app) throw new OfflineDeviceError('Aplicación desconocida.', 400, 'UNKNOWN_APP')
    if (!UUID.test(body?.provisionRequestId ?? '')) throw new OfflineDeviceError('provisionRequestId inválido.', 400, 'INVALID')
    if (!B64_KEY.test(body?.devicePublicKey ?? '')) throw new OfflineDeviceError('Clave pública inválida.', 400, 'INVALID')
    const inst = await instanceId()
    const message = provisionMessage({ instanceId: inst, companyId, appId: app.appId, requestId: body.provisionRequestId, devicePublicKey: body.devicePublicKey })
    if (!(await verifyB64(body.devicePublicKey, message, body.proof ?? ''))) throw new OfflineDeviceError('La prueba de posesión de la clave no es válida.', 400, 'BAD_PROOF')
    const allowed = offlineCapabilities(app)
    const capabilities = (body.capabilities ?? allowed).filter((c) => allowed.includes(c))
    if (!capabilities.length) throw new OfflineDeviceError('Sin capacidades offline válidas para esta aplicación.', 400, 'NO_CAPABILITIES')
    const requested = (Array.isArray(body.users) ? body.users : []).filter((u) => UUID.test(u?.userId ?? '')).slice(0, 50)

    const existing = await prisma.offlineDevice.findUnique({ where: { companyId_provisionRequestId: { companyId, provisionRequestId: body.provisionRequestId } } })
    if (existing) {
      if (existing.publicKey !== body.devicePublicKey) throw new OfflineDeviceError('Esa solicitud ya se usó con otra clave.', 409, 'REQUEST_REUSED')
      if (existing.status !== 'ACTIVE') throw new OfflineDeviceError('El dispositivo fue revocado.', 410, 'REVOKED')
      return { device: publicDevice(existing), grant: await issue(existing, current(existing.users), existing.grantSerial), trust: await trust(), replayed: true }
    }
    const preset = VALIDITY_PRESETS[body.validity] ?? VALIDITY_PRESETS['7d']
    const policy = normalizePolicy({ deviceValidityMs: preset, operatorValidityMs: Math.min(preset, VALIDITY_PRESETS['7d']) })
    const users = await grantUsers(companyId, requested, capabilities)
    if (!users.length) throw new OfflineDeviceError('Ningún usuario indicado puede operar esta aplicación.', 400, 'NO_USERS')
    // An offline register always sells in cash. A company that never set up payment methods would see its first sale land
    // in reconciliation (NO_CASH_METHOD); one it disabled on purpose is respected.
    if (app.appId === 'runly.pos' && !await prisma.posPaymentMethod.findFirst({ where: { companyId, deletesAt: null, OR: [{ kind: 'CASH' }, { code: 'cash' }] }, select: { id: true } })) {
      await prisma.posPaymentMethod.create({ data: { companyId, name: 'Efectivo', code: 'cash', kind: 'CASH' } }).catch((err) => { if (err?.code !== 'P2002') throw err })
    }
    const device = await prisma.offlineDevice.create({
      data: {
        companyId, appId: app.appId, label: String(body.label ?? app.appId).slice(0, 80), publicKey: body.devicePublicKey,
        provisionRequestId: body.provisionRequestId, grantSerial: 1, policy, users, capabilities,
        branchId: UUID.test(body.branchId ?? '') ? body.branchId : null, terminalId: UUID.test(body.terminalId ?? '') ? body.terminalId : null,
        createdBy: actorId,
      },
    }).catch((err) => {
      if (err?.code === 'P2002') throw new OfflineDeviceError('Esa clave ya pertenece a otro dispositivo.', 409, 'KEY_IN_USE')
      throw err
    })
    return { device: publicDevice(device), grant: await issue(device, users, 1), trust: await trust() }
  }

  /**
   * The device signs renewMessage(serial, timestamp) and a signed-in user of the grant (or an administrator)
   * calls this. Users and capabilities are recomputed, so permission changes and departures take effect.
   */
  async function renew({ companyId, actorId, deviceId, body }) {
    const device = await prisma.offlineDevice.findFirst({ where: { id: deviceId, companyId } })
    if (!device) throw new OfflineDeviceError('Dispositivo no encontrado.', 404, 'NOT_FOUND')
    if (device.status !== 'ACTIVE') return { status: 'REVOKED', revokedAt: device.revokedAt, trust: await trust() }
    const timestamp = Number(body?.timestamp)
    if (!Number.isFinite(timestamp) || Math.abs(now() - timestamp) > PROOF_WINDOW_MS) throw new OfflineDeviceError('La hora del dispositivo difiere demasiado de la del servidor.', 400, 'CLOCK_SKEW')
    const message = renewMessage({ instanceId: await instanceId(), deviceId, serial: body?.serial, timestamp })
    if (!(await verifyB64(device.publicKey, message, body?.proof ?? ''))) throw new OfflineDeviceError('La firma del dispositivo no es válida.', 400, 'BAD_PROOF')
    const perms = await resolveCompanyPermissions({ prisma, profileId: actorId, companyId })
    const isListed = current(device.users).some((u) => u.userId === actorId)
    if (!isListed && !hasCompanyPermission(perms, 'identity.devices.provision')) throw new OfflineDeviceError('No puedes renovar este dispositivo.', 403, 'PERMISSION_DENIED')
    // F02-E: devices provisioned before a capability existed keep their set; an administrator may extend it explicitly
    // (never automatically, never beyond what the app declares). Users are then recomputed against the new set.
    let capabilities = device.capabilities
    if (Array.isArray(body?.capabilityUpgrade)) {
      if (!hasCompanyPermission(perms, 'identity.devices.provision')) throw new OfflineDeviceError('Ampliar capacidades requiere administrar dispositivos.', 403, 'PERMISSION_DENIED')
      const allowed = offlineCapabilities(findApp(device.appId))
      const extra = body.capabilityUpgrade.filter((c) => typeof c === 'string')
      if (extra.some((c) => !allowed.includes(c))) throw new OfflineDeviceError('Capacidad no declarada por la aplicación.', 400, 'UNKNOWN_CAPABILITY')
      capabilities = [...new Set([...device.capabilities, ...extra])]
    }
    const ids = (v) => (Array.isArray(v) ? v : []).filter((x) => UUID.test(x ?? '')).slice(0, 50)
    const add = ids(body?.addUsers), remove = ids(body?.removeUsers)
    if ((add.length || remove.length) && !hasCompanyPermission(perms, 'identity.devices.provision')) throw new OfflineDeviceError('No tienes permiso para administrar dispositivos.', 403, 'PERMISSION_DENIED')
    const known = device.users ?? []
    const wanted = [...known.filter((u) => !u.removed && !add.includes(u.userId)), ...add.map((userId) => ({ userId }))].filter((u) => !remove.includes(u.userId))
    const users = await grantUsers(companyId, wanted, capabilities)
    if (add.some((id) => !users.some((u) => u.userId === id))) throw new OfflineDeviceError('Esa persona no tiene permiso para vender en esta empresa.', 400, 'USER_NOT_ELIGIBLE')
    if (remove.length && !users.length) throw new OfflineDeviceError('La caja necesita al menos una persona.', 409, 'LAST_USER')
    const left = known.filter((u) => !users.some((x) => x.userId === u.userId))
      .map((u) => ({ ...u, endedAt: u.endedAt ?? now(), ...(remove.includes(u.userId) ? { removed: true } : {}) }))
    // Serial and renewal commit together; a concurrent renewal gets the next serial, never the same one.
    const updated = await prisma.offlineDevice.update({ where: { id: device.id }, data: { grantSerial: { increment: 1 }, users: [...users, ...left], capabilities, lastRenewedAt: new Date(now()) } })
    // A serial behind the issued one means the device state was restored from a backup (or copied).
    const staleSerial = Number(body?.serial) < device.grantSerial
    if (staleSerial) console.warn('[offline-devices] renewal from an older grant serial', device.id)
    return { status: 'ACTIVE', device: publicDevice(updated), grant: await issue(updated, users, updated.grantSerial), trust: await trust(), serverTime: now(), staleSerial }
  }

  /**
   * F02-E: the kind decides how the device's pending operations are treated when recovered. ADMINISTRATIVE (retired,
   * replaced): operations before the revocation and inside granted folio ranges import normally. LOST and COMPROMISED:
   * everything goes to reinforced review; nothing signed by that key is accepted automatically. A kind can only be
   * escalated later (administrative -> lost -> compromised), never relaxed.
   */
  async function revoke({ companyId, actorId, deviceId, reason, kind = 'ADMINISTRATIVE' }) {
    await assertManage(companyId, actorId, 'identity.devices.revoke')
    if (!REVOCATION_KINDS.includes(kind)) throw new OfflineDeviceError('Tipo de revocación inválido.', 400, 'INVALID')
    const device = await prisma.offlineDevice.findFirst({ where: { id: deviceId, companyId } })
    if (!device) throw new OfflineDeviceError('Dispositivo no encontrado.', 404, 'NOT_FOUND')
    if (device.status === 'REVOKED') {
      if (REVOCATION_KINDS.indexOf(kind) <= REVOCATION_KINDS.indexOf(device.revocationKind ?? 'ADMINISTRATIVE')) return publicDevice(device)
      return publicDevice(await prisma.offlineDevice.update({ where: { id: device.id }, data: { revocationKind: kind } }))
    }
    return publicDevice(await prisma.offlineDevice.update({ where: { id: device.id }, data: { status: 'REVOKED', revocationKind: kind, revokedAt: new Date(now()), revokedBy: actorId, revokeReason: String(reason ?? '').slice(0, 200) || null } }))
  }

  /** Instance signature over a message (commerce acks). Ed25519 with the current signing key. */
  async function sign(message) {
    const ring = await signingRing()
    if (!ring.current.privateKey) throw new OfflineDeviceError('La instancia no tiene clave de firma activa.', 503, 'NO_SIGNING_KEY')
    return { kid: ring.current.kid, sig: Buffer.from(await signerFor(ring.current.privateKey)(new TextEncoder().encode(message))).toString('base64url') }
  }
  /** Instance-signed token (recovery authorizations), same format as grants. */
  async function signToken(claims) {
    const ring = await signingRing()
    const inst = await instanceId()
    return encodeSigned({ ...claims, iss: { instanceId: inst, kid: ring.current.kid }, instanceId: inst }, signerFor(ring.current.privateKey))
  }

  async function list({ companyId, actorId }) {
    await assertManage(companyId, actorId, 'identity.devices.read')
    const rows = await prisma.offlineDevice.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 200 })
    return rows.map(publicDevice)
  }

  /**
   * F02-F: what a terminal shows while an administrator provisions it (no ids typed by hand). Companies where the
   * actor may provision; for the chosen one, POS outlets, terminals (with whether a device folio series exists) and
   * the users that would enter the grant (same rule as grantUsers). Bots never appear.
   */
  async function provisionOptions({ actorId, companyId, appId }) {
    const memberships = await prisma.membership.findMany({ where: { userId: actorId, enabled: true }, select: { companyId: true, company: { select: { name: true } } }, take: 100 })
    const companies = []
    for (const m of memberships) {
      const perms = await resolveCompanyPermissions({ prisma, profileId: actorId, companyId: m.companyId })
      if (hasCompanyPermission(perms, 'identity.devices.provision')) companies.push({ id: m.companyId, name: m.company?.name ?? null })
    }
    if (!companyId) return { companies }
    if (!companies.some((x) => x.id === companyId)) throw new OfflineDeviceError('No tienes permiso para administrar dispositivos.', 403, 'PERMISSION_DENIED')
    const app = findApp(appId)
    if (!app) throw new OfflineDeviceError('Aplicación desconocida.', 400, 'UNKNOWN_APP')
    const capabilities = offlineCapabilities(app)
    const [outlets, terminals, series, members, staff] = await Promise.all([
      prisma.posOutlet.findMany({ where: { companyId, enabled: true }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 200 }),
      prisma.posTerminal.findMany({ where: { companyId, enabled: true }, select: { id: true, name: true, outletId: true }, orderBy: { name: 'asc' }, take: 500 }),
      prisma.posReceiptSeries.findMany({ where: { companyId, issuer: 'DEVICE', status: 'ACTIVE' }, select: { terminalId: true, code: true } }),
      prisma.membership.findMany({ where: { companyId, enabled: true }, select: { userId: true }, take: 300 }),
      people.staffFor(companyId),
    ])
    // A company with POS staff offers them (and whoever is connecting); otherwise every eligible user.
    const offered = staff.length ? [...new Set([...staff.map((s) => s.personId), actorId])] : members.map((m) => m.userId)
    const users = await grantUsers(companyId, offered.map((userId) => ({ userId })), capabilities)
    return { companies, outlets, terminals: terminals.map((t) => ({ ...t, deviceSeries: series.find((s) => s.terminalId === t.id)?.code ?? null })), users, capabilities }
  }

  /** Who of this register's people may still use it now: deactivated in Runly, or without permission, are not here. */
  async function activePeople(device) {
    return (await grantUsers(device.companyId, current(device.users), device.capabilities)).map((u) => u.userId)
  }

  return { instanceId, trust, rotateKey, provision, provisionOptions, renew, activePeople, revoke, list, sign, signToken }
}

function publicDevice(d) {
  return {
    id: d.id, companyId: d.companyId, appId: d.appId, label: d.label, status: d.status, grantSerial: d.grantSerial,
    capabilities: d.capabilities, users: current(d.users).map((u) => ({ userId: u.userId, name: u.name ?? null, capabilities: u.capabilities })),
    policy: d.policy, createdAt: d.createdAt, lastRenewedAt: d.lastRenewedAt, revokedAt: d.revokedAt, revocationKind: d.revocationKind ?? null,
    branchId: d.branchId ?? null, terminalId: d.terminalId ?? null,
  }
}
