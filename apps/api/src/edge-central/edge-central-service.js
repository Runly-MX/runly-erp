// F03-C: what a central Runly instance knows and decides about the establishment Edges linked to it: registration and
// enrollment, approval, revocation and recovery windows, signed delegations, stock held by each Edge, folio ranges
// delegated to it and the signed downstream bundle. Spec: docs/superpowers/specs/2026-12-09-edge-f03c-central-sync-design.md
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { verifyEdgeIdentity, EDGE_DELEGATION_VERSION, normalizeFingerprint } from '@runly/local-identity'
import { verifyEd25519, verifyB64 } from '@runly/local-identity/node'
import { createPosCommandService } from '../routes/pos/pos-command-service.js'
import { createPosFolioService } from '../routes/pos/pos-folio-service.js'
import { committedQuota } from '../routes/pos/pos-quota-service.js'
import { CommerceError } from '../routes/pos/pos-contracts.js'
import { sha256, kidOf, enrollMessage, bundleMessage, releaseMessage, EDGE_BUNDLE_VERSION } from '../edge/edge-sync-protocol.js'

const D = Prisma.Decimal
// F05-C0 CP3-B: delegation quantities are exact decimals (scale 3). Accepts a number or a decimal string, never more than 3 decimals.
export const exactQty = (v) => { try { const q = new D(String(v ?? '').trim()); return q.isFinite() && q.decimalPlaces() <= 3 ? q : null } catch { return null } }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NIL = '00000000-0000-0000-0000-000000000000'
const fail = (code, message, status = 409) => { throw new CommerceError(code, message, status) }
const need = (v, what) => { if (!UUID.test(v ?? '')) fail('VALIDATION_ERROR', `${what} inválido.`, 400) }
const plain = (v) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)))
export const REVOCATION_KINDS = Object.freeze(['ADMINISTRATIVE', 'LOST', 'COMPROMISED'])
const ENROLLMENT_TTL_MS = 24 * 3600_000
const RECOVERY_TTL_MS = 72 * 3600_000

/** What a central instance delegates to a hybrid Edge: the whole commercial engine of its outlet, nothing to configure. */
export const DELEGATED_RESOURCES = Object.freeze({
  identity: ['read', 'issue'], catalog: ['read'], prices: ['read'], taxes: ['read'], documentConfig: ['read'], audit: ['read', 'issue'],
  folios: ['reserve'], inventory: ['read', 'reserve', 'consume', 'return'], sales: ['read', 'consolidate'], cashSessions: ['read', 'consolidate'],
  refunds: ['read', 'return', 'consolidate'],
})
export const held = (d) => new D(d.assigned).minus(d.released).minus(d.consumed).plus(d.returned)

export function createEdgeCentralService({ prisma, devices, now = () => Date.now(), delegationTtlMs = Number(process.env.EDGE_DELEGATION_TTL_MS ?? 24 * 3600_000) }) {
  const commands = createPosCommandService({ prisma })
  const folios = createPosFolioService({ prisma })
  const at = () => new Date(now())
  const audit = (tx, companyId, actorId, action, entityId, metadata = {}) =>
    tx.auditLog.create({ data: { companyId, actorId: actorId ?? null, moduleKey: 'runly.edge', entityType: 'edge_installation', entityId, action, metadata } })

  async function get(companyId, id) {
    need(id, 'Edge')
    const row = await prisma.edgeInstallation.findFirst({ where: { id, companyId } })
    if (!row) fail('NOT_FOUND', 'Edge no encontrado.', 404)
    return row
  }

  // ---------- registration, enrollment, approval ----------
  /** The administrator registers the establishment's Edge and gets a one-time enrollment code (shown once). */
  async function register({ companyId, actorId, outletId, name }) {
    need(outletId, 'Sucursal')
    const label = String(name ?? '').trim().slice(0, 80)
    if (label.length < 2) fail('VALIDATION_ERROR', 'Indica un nombre para el Edge.', 400)
    return prisma.$transaction(async (tx) => {
      if (!await tx.posOutlet.findFirst({ where: { id: outletId, companyId, enabled: true } })) fail('NOT_FOUND', 'Sucursal no encontrada.', 404)
      // One authority per establishment: a second Edge for the same outlet needs the first one revoked.
      await commands.lock(tx, `edge-outlet:${companyId}:${outletId}`)
      if (await tx.edgeInstallation.findFirst({ where: { companyId, outletId, status: { not: 'REVOKED' } } })) fail('EDGE_EXISTS', 'La sucursal ya tiene un Edge vinculado o pendiente.')
      const code = randomBytes(18).toString('base64url')
      const row = await tx.edgeInstallation.create({ data: { companyId, outletId, name: label, createdBy: actorId, enrollmentHash: sha256(code), enrollmentExpiresAt: new Date(now() + ENROLLMENT_TTL_MS) } })
      await audit(tx, companyId, actorId, 'edge.registered', row.id, { outletId, name: label })
      const centralInstanceId = await devices.instanceId()
      // One string the installer pastes into `edge link`: what to enroll, with whom, and the one-time secret.
      return { installationId: row.id, enrollmentCode: code, linkCode: `${row.id}.${centralInstanceId}.${code}`, expiresAt: row.enrollmentExpiresAt, centralInstanceId }
    })
  }

  /**
   * The Edge presents its identity (signed by its own root), its operational key and a proof of possession bound to this
   * registration. Nothing here grants authority: the administrator still approves after comparing the fingerprint.
   */
  async function enroll(b = {}) {
    need(b.installationId, 'Registro')
    const row = await prisma.edgeInstallation.findUnique({ where: { id: b.installationId } })
    const given = Buffer.from(sha256(String(b.code ?? ''))), stored = Buffer.from(row?.enrollmentHash ?? '0'.repeat(64))
    const codeOk = given.length === stored.length && timingSafeEqual(given, stored) && !!row?.enrollmentHash
    if (!row || row.status !== 'PENDING_ENROLLMENT' || !codeOk || row.enrollmentExpiresAt < at()) fail('ENROLLMENT_INVALID', 'El código de vinculación no es válido o venció.', 403)
    const v = await verifyEdgeIdentity(String(b.identity ?? ''), { rootKey: { kid: 'root', publicKey: String(b.rootKey ?? '') }, verify: verifyEd25519 })
    if (!v.ok) fail('IDENTITY_INVALID', 'La identidad del Edge no es válida.', 403)
    const id = v.identity
    if (id.mode !== 'HYBRID' || id.companyId !== row.companyId || id.outletId !== row.outletId) fail('EDGE_SCOPE', 'La identidad del Edge no corresponde a esta empresa y sucursal.', 403)
    if (kidOf(String(b.signingKey ?? '')) !== id.signingKid) fail('IDENTITY_INVALID', 'La clave operativa no corresponde a la identidad.', 403)
    const centralInstanceId = await devices.instanceId()
    const message = enrollMessage({ centralInstanceId, installationId: row.id, edgeId: id.edgeId, signingKey: b.signingKey, identityHash: sha256(b.identity) })
    if (!await verifyB64(b.signingKey, message, String(b.proof ?? ''))) fail('PROOF_INVALID', 'La prueba de posesión de la clave no es válida.', 403)
    if (await prisma.edgeInstallation.findFirst({ where: { edgeId: id.edgeId, id: { not: row.id } }, select: { id: true } })) fail('EDGE_ID_TAKEN', 'Este Edge ya está registrado en otra vinculación.')
    const done = await prisma.edgeInstallation.updateMany({ where: { id: row.id, status: 'PENDING_ENROLLMENT' }, data: { status: 'AWAITING_APPROVAL', edgeId: id.edgeId, rootKey: b.rootKey,
      signingKey: b.signingKey, signingKid: id.signingKid, caFingerprint: id.caFingerprint, edgeVersion: String(b.edgeVersion ?? '').slice(0, 40) || null,
      protocolVersion: String(b.protocolVersion ?? '').slice(0, 40) || null, enrollmentHash: null, updatedAt: at() } })
    if (!done.count) fail('ENROLLMENT_INVALID', 'El código de vinculación ya se usó.', 403)
    return { installationId: row.id, status: 'AWAITING_APPROVAL', companyId: row.companyId, outletId: row.outletId, trust: await devices.trust() }
  }

  /** The administrator compares the fingerprint the Edge displays with the one received; only then the Edge is ACTIVE. */
  async function approve({ companyId, actorId, installationId, caFingerprint }) {
    const row = await get(companyId, installationId)
    if (row.status !== 'AWAITING_APPROVAL') fail('INVALID_TRANSITION', 'El Edge no está esperando aprobación.')
    if (normalizeFingerprint(caFingerprint) !== normalizeFingerprint(row.caFingerprint)) fail('FINGERPRINT_MISMATCH', 'La huella no coincide con la que presentó el Edge.')
    return prisma.$transaction(async (tx) => {
      const r = await tx.edgeInstallation.updateMany({ where: { id: row.id, status: 'AWAITING_APPROVAL' }, data: { status: 'ACTIVE', approvedBy: actorId, approvedAt: at(), updatedAt: at() } })
      if (!r.count) fail('INVALID_TRANSITION', 'El Edge cambió de estado.')
      await audit(tx, companyId, actorId, 'edge.approved', row.id, { edgeId: row.edgeId })
      return publicRow(await tx.edgeInstallation.findUniqueOrThrow({ where: { id: row.id } }))
    })
  }

  /**
   * Revocation stops renewals and ordinary sync; it never deletes or rewrites what the Edge already did, and its held
   * stock stays held until reconciled. A disconnected Edge learns it only on its next contact (bounded by notAfter).
   */
  async function revoke({ companyId, actorId, installationId, kind = 'ADMINISTRATIVE', reason }) {
    if (!REVOCATION_KINDS.includes(kind)) fail('VALIDATION_ERROR', 'Tipo de revocación inválido.', 400)
    const row = await get(companyId, installationId)
    return prisma.$transaction(async (tx) => {
      if (row.status === 'REVOKED') {
        if (REVOCATION_KINDS.indexOf(kind) > REVOCATION_KINDS.indexOf(row.revocationKind ?? 'ADMINISTRATIVE')) await tx.edgeInstallation.update({ where: { id: row.id }, data: { revocationKind: kind, updatedAt: at() } })
      } else {
        await tx.edgeInstallation.update({ where: { id: row.id }, data: { status: 'REVOKED', revocationKind: kind, revokedAt: at(), revokedBy: actorId, revokeReason: String(reason ?? '').slice(0, 300) || null, updatedAt: at() } })
        await tx.edgeDelegation.updateMany({ where: { edgeId: row.edgeId ?? NIL, status: { in: ['ACTIVE', 'SUPERSEDED'] } }, data: { status: 'REVOKED', revokedAt: at() } })
        await tx.edgeFolioDelegation.updateMany({ where: { edgeId: row.edgeId ?? NIL, status: 'ACTIVE' }, data: { status: 'REVOKED' } })
      }
      await audit(tx, companyId, actorId, 'edge.revoked', row.id, { kind, reason: String(reason ?? '').slice(0, 300) })
      return publicRow(await tx.edgeInstallation.findUniqueOrThrow({ where: { id: row.id } }))
    })
  }

  /** A revoked Edge may deliver what it did, once, inside a window an administrator opens (channel RECOVERY). */
  async function authorizeRecovery({ companyId, actorId, installationId, reason }) {
    const row = await get(companyId, installationId)
    if (row.status !== 'REVOKED') fail('INVALID_TRANSITION', 'Solo se recupera un Edge revocado; uno activo sincroniza normalmente.')
    if (String(reason ?? '').trim().length < 3) fail('VALIDATION_ERROR', 'Indica el motivo de la recuperación.', 400)
    return prisma.$transaction(async (tx) => {
      const r = await tx.edgeInstallation.update({ where: { id: row.id }, data: { recoveryUntil: new Date(now() + RECOVERY_TTL_MS), updatedAt: at() } })
      await audit(tx, companyId, actorId, 'edge.recovery.authorized', row.id, { reason: String(reason).slice(0, 300), kind: row.revocationKind })
      return publicRow(r)
    })
  }

  /**
   * F03-D: real generation rotation. The Edge's authority moves to generation n+1: every delegation of an older generation
   * is RETIRED at this instant (revoked_at = retirement time) and a new one is signed. Operations the Edge stamped with the
   * old generation BEFORE the retirement still consolidate (historical, legitimate); anything stamped with it afterwards
   * goes to reconciliation. Rotating never frees held stock or delegated folio ranges: units the old generation may have
   * consumed stay held until the Edge's events say otherwise.
   */
  async function rotateGeneration({ companyId, actorId, installationId, reason }) {
    const row = await get(companyId, installationId)
    if (row.status !== 'ACTIVE') fail('EDGE_NOT_ACTIVE', 'Solo se rota la generación de un Edge activo.')
    if (String(reason ?? '').trim().length < 3) fail('VALIDATION_ERROR', 'Indica el motivo de la rotación.', 400)
    const rotated = await prisma.$transaction(async (tx) => {
      await commands.lock(tx, `edge-delegation:${row.edgeId}`)
      const cur = await tx.edgeInstallation.findUniqueOrThrow({ where: { id: row.id } })
      const next = await tx.edgeInstallation.update({ where: { id: row.id }, data: { generation: cur.generation + 1, updatedAt: at() } })
      const retired = await tx.edgeDelegation.updateMany({ where: { edgeId: row.edgeId, generation: { lt: next.generation }, status: { in: ['ACTIVE', 'SUPERSEDED'] } }, data: { status: 'RETIRED', revokedAt: at() } })
      await audit(tx, companyId, actorId, 'edge.generation.rotated', row.id, { from: cur.generation, to: next.generation, retiredDelegations: retired.count, reason: String(reason).slice(0, 300) })
      return next
    })
    const d = await issueDelegation(rotated, actorId)
    return { ...publicRow(rotated), delegation: { generation: d.generation, notAfter: d.notAfter } }
  }

  /**
   * F03-D: server replacement. The Edge was restored on a new machine and its operational key rotated with the root
   * custody. The new root-signed identity (verified against the root key enrolled at linking) names the new key; the
   * central swaps the key, moves to the next generation (every older delegation RETIRED) and delegates to the new key
   * only. The old machine, if it comes back, holds a key the central no longer accepts and a retired generation.
   */
  async function replaceServer({ companyId, actorId, installationId, identity, signingKey, reason }) {
    const row = await get(companyId, installationId)
    if (row.status !== 'ACTIVE') fail('EDGE_NOT_ACTIVE', 'Solo se reemplaza el servidor de un Edge activo.')
    if (String(reason ?? '').trim().length < 3) fail('VALIDATION_ERROR', 'Indica el motivo del reemplazo.', 400)
    const v = await verifyEdgeIdentity(String(identity ?? ''), { rootKey: { kid: 'root', publicKey: row.rootKey }, verify: verifyEd25519 })
    if (!v.ok || v.identity.edgeId !== row.edgeId || v.identity.companyId !== row.companyId || v.identity.outletId !== row.outletId || v.identity.mode !== 'HYBRID') fail('IDENTITY_INVALID', 'La identidad no es la de este Edge (firma raíz).', 403)
    if (kidOf(String(signingKey ?? '')) !== v.identity.signingKid) fail('IDENTITY_INVALID', 'La clave operativa no corresponde a la identidad.', 403)
    if (signingKey === row.signingKey) fail('SAME_KEY', 'La clave operativa no cambió: un reemplazo exige la clave rotada al restaurar.')
    const replaced = await prisma.$transaction(async (tx) => {
      await commands.lock(tx, `edge-delegation:${row.edgeId}`)
      const cur = await tx.edgeInstallation.findUniqueOrThrow({ where: { id: row.id } })
      const next = await tx.edgeInstallation.update({ where: { id: row.id }, data: { signingKey, signingKid: v.identity.signingKid, generation: cur.generation + 1, updatedAt: at() } })
      const retired = await tx.edgeDelegation.updateMany({ where: { edgeId: row.edgeId, generation: { lt: next.generation }, status: { in: ['ACTIVE', 'SUPERSEDED'] } }, data: { status: 'RETIRED', revokedAt: at() } })
      await audit(tx, companyId, actorId, 'edge.server.replaced', row.id, { from: cur.generation, to: next.generation, oldKid: cur.signingKid, newKid: v.identity.signingKid, identityGeneration: v.identity.generation, retiredDelegations: retired.count, reason: String(reason).slice(0, 300) })
      return next
    })
    const d = await issueDelegation(replaced, actorId)
    return { ...publicRow(replaced), delegation: { generation: d.generation, notAfter: d.notAfter } }
  }

  // ---------- delegations ----------
  /** Signs a new delegation for the Edge's current generation and supersedes older ones (they stay valid as history). */
  async function issueDelegation(row, actorId = null) {
    const centralInstanceId = await devices.instanceId()
    const notBefore = now() - 60_000, notAfter = now() + delegationTtlMs
    const token = await devices.signToken({ v: EDGE_DELEGATION_VERSION, centralInstanceId, edgeId: row.edgeId, edgeKey: row.signingKey, companyId: row.companyId,
      outletId: row.outletId, generation: row.generation, resources: DELEGATED_RESOURCES, notBefore, notAfter, iat: now() })
    return prisma.$transaction(async (tx) => {
      await commands.lock(tx, `edge-delegation:${row.edgeId}`)
      const created = await tx.edgeDelegation.create({ data: { companyId: row.companyId, outletId: row.outletId, installationId: row.id, edgeId: row.edgeId, generation: row.generation,
        resources: DELEGATED_RESOURCES, notBefore: new Date(notBefore), notAfter: new Date(notAfter), tokenHash: sha256(token), token, issuedBy: actorId } })
      await tx.edgeDelegation.updateMany({ where: { edgeId: row.edgeId, status: 'ACTIVE', id: { not: created.id } }, data: { status: 'SUPERSEDED' } })
      return created
    })
  }
  /** Renewal: reuse the current delegation until half its life is gone. Only an ACTIVE Edge is ever renewed. */
  async function currentDelegation(row) {
    if (row.status !== 'ACTIVE') return null
    const d = await prisma.edgeDelegation.findFirst({ where: { edgeId: row.edgeId, status: 'ACTIVE', generation: row.generation }, orderBy: { createdAt: 'desc' } })
    if (d && d.notAfter.getTime() - now() > delegationTtlMs / 2) return d
    return issueDelegation(row)
  }

  // ---------- stock held by an Edge ----------
  async function stockRow(tx, edgeId, productId, variantId) {
    const [r] = await tx.$queryRaw`SELECT id::text AS id FROM edge_stock_delegation WHERE edge_id = ${edgeId}::uuid AND product_id = ${productId}::uuid
      AND COALESCE(variant_id, ${NIL}::uuid) = COALESCE(${variantId ?? null}::uuid, ${NIL}::uuid) FOR UPDATE`
    return r ? tx.edgeStockDelegation.findUniqueOrThrow({ where: { id: r.id } }) : null
  }
  /** Carves `quantity` units out of the outlet's FREE stock (after quotas and other Edges) for this Edge. Idempotent by requestId. */
  async function assignStock({ companyId, actorId, installationId, productId, variantId = null, quantity, requestId }) {
    need(productId, 'Producto'); need(requestId, 'Solicitud'); if (variantId) need(variantId, 'Variante')
    quantity = exactQty(quantity)
    if (!quantity || quantity.lte(0) || quantity.gt(1_000_000)) fail('VALIDATION_ERROR', 'Cantidad positiva con hasta 3 decimales requerida.', 400)
    const row = await get(companyId, installationId)
    if (row.status !== 'ACTIVE') fail('EDGE_NOT_ACTIVE', 'Solo se delegan existencias a un Edge activo.')
    return prisma.$transaction(async (tx) => {
      const product = await tx.catalogProduct.findFirst({ where: { id: productId, companyId } })
      if (!product) fail('NOT_FOUND', 'Producto no encontrado.', 404)
      if (!product.trackStock) fail('VALIDATION_ERROR', 'El artículo no controla existencias: no requiere delegación.', 400)
      if (product.productType === 'VARIABLE' && !variantId) fail('VARIANT_REQUIRED', 'Selecciona una variante.')
      // Same lock as the stock ledger, terminal quotas and online sales: the last unit has exactly one holder.
      await commands.lock(tx, `catalog:item:${companyId}:${productId}:${variantId ?? 'base'}`)
      const dup = await tx.edgeStockDelegationEvent.findUnique({ where: { companyId_requestId: { companyId, requestId } } })
      if (dup) return { replayed: true, delegation: await tx.edgeStockDelegation.findUniqueOrThrow({ where: { id: dup.delegationId } }) }
      const bal = await tx.catalogStockBalance.findFirst({ where: { companyId, productId, variantId, outletId: row.outletId } })
      if (product.quantityUnit === 'PIECE' && !quantity.isInteger()) fail('VALIDATION_ERROR', 'Este artículo se delega por piezas enteras.', 400)
      const free = new D(bal?.quantity ?? 0).minus(await committedQuota(tx, companyId, row.outletId, productId, variantId))
      if (free.lt(quantity)) fail('INSUFFICIENT_STOCK', `La sucursal solo tiene ${D.max(free, 0).toString()} unidades libres para delegar.`)
      const d = await stockRow(tx, row.edgeId, productId, variantId)
        ?? await tx.edgeStockDelegation.create({ data: { companyId, outletId: row.outletId, edgeId: row.edgeId, productId, variantId } })
      await tx.edgeStockDelegationEvent.create({ data: { companyId, delegationId: d.id, requestId, kind: 'ASSIGN', delta: quantity, actorId } })
      return { replayed: false, delegation: await tx.edgeStockDelegation.update({ where: { id: d.id }, data: { assigned: { increment: quantity }, version: { increment: 1 }, updatedAt: at() } }) }
    })
  }
  /** Asks the Edge to give units back. Nothing is freed here: only the Edge's signed release (after it removed them locally) frees them. */
  async function requestRelease({ companyId, actorId, delegationId, quantity, requestId }) {
    need(delegationId, 'Delegación'); need(requestId, 'Solicitud')
    quantity = exactQty(quantity)
    if (!quantity || quantity.lte(0)) fail('VALIDATION_ERROR', 'Cantidad positiva con hasta 3 decimales requerida.', 400)
    return prisma.$transaction(async (tx) => {
      const found = await tx.edgeStockDelegation.findFirst({ where: { id: delegationId, companyId } })
      if (!found) fail('NOT_FOUND', 'Delegación no encontrada.', 404)
      await commands.lock(tx, `catalog:item:${companyId}:${found.productId}:${found.variantId ?? 'base'}`)
      if (await tx.edgeStockDelegationEvent.findUnique({ where: { companyId_requestId: { companyId, requestId } } })) return { replayed: true }
      const d = await tx.edgeStockDelegation.findUniqueOrThrow({ where: { id: delegationId } })
      if (quantity.gt(held(d).minus(d.releaseRequested))) fail('VALIDATION_ERROR', 'No se puede pedir más de lo que el Edge conserva.', 400)
      await tx.edgeStockDelegationEvent.create({ data: { companyId, delegationId, requestId, kind: 'RELEASE_REQUEST', delta: quantity, actorId } })
      return { replayed: false, delegation: await tx.edgeStockDelegation.update({ where: { id: delegationId }, data: { releaseRequested: { increment: quantity }, version: { increment: 1 }, updatedAt: at() } }) }
    })
  }
  /** The Edge removed `quantity` units from its ledger and reports it (signed request). Idempotent by requestId. */
  async function applyRelease(row, { requestId, delegationId, quantity }) {
    need(requestId, 'Solicitud'); need(delegationId, 'Delegación')
    const asked = quantity, qty = exactQty(quantity)
    if (!qty || qty.lte(0)) fail('VALIDATION_ERROR', 'Cantidad inválida.', 400)
    const companyId = row.companyId
    const result = await prisma.$transaction(async (tx) => {
      const found = await tx.edgeStockDelegation.findFirst({ where: { id: delegationId, companyId, edgeId: row.edgeId } })
      if (!found) fail('NOT_FOUND', 'Delegación no encontrada.', 404)
      await commands.lock(tx, `catalog:item:${companyId}:${found.productId}:${found.variantId ?? 'base'}`)
      if (await tx.edgeStockDelegationEvent.findUnique({ where: { companyId_requestId: { companyId, requestId } } })) return 'RELEASED'
      const d = await tx.edgeStockDelegation.findUniqueOrThrow({ where: { id: delegationId } })
      if (qty.gt(held(d))) fail('RELEASE_EXCEEDS', 'El Edge libera más de lo que conserva: requiere conciliación.')
      await tx.edgeStockDelegationEvent.create({ data: { companyId, delegationId, requestId, kind: 'RELEASED', delta: qty } })
      await tx.edgeStockDelegation.update({ where: { id: delegationId }, data: { released: { increment: qty }, releaseRequested: D.max(0, new D(d.releaseRequested).minus(qty)), version: { increment: 1 }, updatedAt: at() } })
      return 'RELEASED'
    })
    const r = { centralInstanceId: await devices.instanceId(), edgeId: row.edgeId, requestId, delegationId, quantity: asked, state: result }
    return { ...r, ...(await devices.sign(releaseMessage(r))) }
  }

  // ---------- folios ----------
  /** Delegates a range of a terminal's DEVICE series to the Edge (ADR-05 lease without device). Idempotent by requestId. */
  async function delegateFolios({ companyId, actorId, installationId, terminalId, code, size = 500, requestId }) {
    need(terminalId, 'Terminal'); need(requestId, 'Solicitud')
    const row = await get(companyId, installationId)
    if (row.status !== 'ACTIVE') fail('EDGE_NOT_ACTIVE', 'Solo se delegan folios a un Edge activo.')
    if (!await prisma.posTerminal.findFirst({ where: { id: terminalId, companyId, outletId: row.outletId, enabled: true } })) fail('NOT_FOUND', 'Terminal no encontrada en la sucursal del Edge.', 404)
    const series = await folios.deviceSeries({ companyId, terminalId })
      ?? await folios.createSeries({ companyId, outletId: row.outletId, terminalId, code: String(code ?? '').toUpperCase(), issuer: 'DEVICE' })
    const lease = await folios.grantLease({ companyId, seriesId: series.id, deviceId: null, size, requestId })
    const existing = await prisma.edgeFolioDelegation.findUnique({ where: { leaseId: lease.leaseId } })
    const d = existing ?? await prisma.edgeFolioDelegation.create({ data: { companyId, edgeId: row.edgeId, seriesId: series.id, leaseId: lease.leaseId, rangeFrom: lease.from, rangeTo: lease.to, generation: row.generation } })
    if (!existing) await audit(prisma, companyId, actorId, 'edge.folios.delegated', row.id, { terminalId, series: series.code, from: lease.from, to: lease.to })
    return plain({ ...d, series: series.code, terminalId })
  }

  // ---------- downstream ----------
  /** What the Edge downloads each cycle: status, renewed delegation, held stock and delegated folios. */
  async function state(row, { exact = false } = {}) {
    const delegation = await currentDelegation(row)
    const [stock, folioRanges, trust] = await Promise.all([
      prisma.edgeStockDelegation.findMany({ where: { edgeId: row.edgeId }, orderBy: { createdAt: 'asc' } }),
      prisma.edgeFolioDelegation.findMany({ where: { edgeId: row.edgeId }, orderBy: { rangeFrom: 'asc' } }),
      devices.trust(),
    ])
    const measured = new Set((await prisma.catalogProduct.findMany({ where: { id: { in: [...new Set(stock.map((d) => d.productId))] }, quantityUnit: { not: 'PIECE' } }, select: { id: true } })).map((p) => p.id))
    return plain({ status: row.status, generation: row.generation, serverTime: now(), delegation: delegation?.token ?? null, trust,
      // F05-C0 CP3-B: an Edge that did not declare exact-v1 gets whole numbers and ONLY the delegations it can honor (a fractional
      // concession is withheld, never shown as pieces); one that did gets scale-3 decimal strings and learns the central speaks exact-v1.
      quantityContract: 'exact-v1',
      stock: stock.filter((d) => exact || (new D(d.assigned).isInteger() && new D(d.releaseRequested).isInteger() && !measured.has(d.productId)))
        .map((d) => ({ delegationId: d.id, productId: d.productId, variantId: d.variantId, assigned: exact ? new D(d.assigned).toFixed(3) : Number(d.assigned),
          releaseRequested: exact ? new D(d.releaseRequested).toFixed(3) : Number(d.releaseRequested), status: d.status })),
      folios: folioRanges.map((f) => ({ seriesId: f.seriesId, leaseId: f.leaseId, from: f.rangeFrom, to: f.rangeTo, generation: f.generation, status: f.status })) })
  }

  /**
   * Signed, versioned downstream bundle: the company, the outlet and its registers, settings, payment methods, receipt
   * profile, roles of POS operators, the catalog and its outlet availability, and the delegated series. Versioned by the
   * canonical hash of its content; the Edge applies it atomically.
   * shortcut: the whole bundle is rebuilt and sent when the version changes; for very large catalogs, page by updatedAt.
   */
  async function bundle(row) {
    const { companyId, outletId } = row
    const roles = await prisma.role.findMany({ where: { companyId }, orderBy: { id: 'asc' } })
    const rolePermissions = await prisma.rolePermission.findMany({ where: { roleId: { in: roles.map((r) => r.id) } }, orderBy: { id: 'asc' } })
    const permissions = await prisma.permission.findMany({ where: { id: { in: [...new Set(rolePermissions.map((x) => x.permissionId))] } }, orderBy: { id: 'asc' } })
    const posRoles = new Set(rolePermissions.filter((x) => permissions.find((p) => p.id === x.permissionId)?.key.startsWith('pos.')).map((x) => x.roleId))
    const memberships = (await prisma.membership.findMany({ where: { companyId }, orderBy: { id: 'asc' } })).filter((m) => posRoles.has(m.roleId))
    const users = await prisma.userProfile.findMany({ where: { id: { in: memberships.map((m) => m.userId) } }, orderBy: { id: 'asc' } })
    const products = await prisma.catalogProduct.findMany({ where: { companyId }, orderBy: { id: 'asc' } })
    const ranges = await prisma.edgeFolioDelegation.findMany({ where: { edgeId: row.edgeId }, orderBy: { rangeFrom: 'asc' } })
    const series = await prisma.posReceiptSeries.findMany({ where: { id: { in: [...new Set(ranges.map((r) => r.seriesId))] } }, orderBy: { id: 'asc' } })
    const content = plain({
      v: EDGE_BUNDLE_VERSION, companyId, outletId, edgeId: row.edgeId,
      company: await prisma.company.findUnique({ where: { id: companyId } }),
      // deletesAt stays central: an Edge on an older version does not know the column.
      outlet: await prisma.posOutlet.findFirst({ where: { id: outletId, companyId }, omit: { deletesAt: true } }),
      terminals: await prisma.posTerminal.findMany({ where: { companyId, outletId, deletesAt: null }, orderBy: { id: 'asc' }, omit: { deletesAt: true } }),
      settings: await prisma.posSettings.findFirst({ where: { companyId } }),
      paymentMethods: await prisma.posPaymentMethod.findMany({ where: { companyId }, orderBy: { id: 'asc' }, omit: { deletesAt: true } }),
      receiptProfile: await prisma.posReceiptProfile.findFirst({ where: { companyId } }).then((p) => (p?.logoPng ? { ...p, logoPng: Buffer.from(p.logoPng).toString('base64') } : p)), // the logo travels as base64 (a raw Buffer would serialize as {type,data})
      // F05-B: published templates only (never drafts) with every version, and the assignments; the Edge serves them read-only.
      receiptTemplates: (await prisma.posReceiptTemplate.findMany({ where: { companyId, publishedVersion: { not: null } }, orderBy: { id: 'asc' } })).map((t) => ({ ...t, draftBody: {}, draftRevision: 0 })),
      receiptTemplateVersions: await prisma.posReceiptTemplateVersion.findMany({ where: { companyId }, orderBy: [{ templateId: 'asc' }, { version: 'asc' }] }),
      receiptTemplateAssignments: await prisma.posReceiptTemplateAssignment.findMany({ where: { companyId }, orderBy: { id: 'asc' } }),
      permissions: permissions.map((p) => ({ ...p, moduleId: null })), roles, rolePermissions, // Minimum operator identity only: no address, phone, birth date or avatar leaves the central instance.
      users: users.map((u) => ({ id: u.id, authUserId: u.authUserId, displayName: u.displayName, firstName: u.firstName, lastName: u.lastName, email: u.email, username: u.username, isBot: u.isBot, enabled: u.enabled })), memberships,
      categories: await prisma.catalogCategory.findMany({ where: { companyId }, orderBy: { id: 'asc' } }),
      products, variants: await prisma.catalogProductVariant.findMany({ where: { productId: { in: products.map((p) => p.id) } }, orderBy: { id: 'asc' } }),
      availability: await prisma.catalogPosAvailability.findMany({ where: { companyId, outletId }, orderBy: { id: 'asc' } }),
      // F05-C: the company's price rules travel with the catalog; versions keep their bodies so offline sales verify on the Edge too.
      priceRules: await prisma.catalogPriceRule.findMany({ where: { companyId }, orderBy: { id: 'asc' } }),
      priceRuleSet: await prisma.catalogPriceRuleSet.findUnique({ where: { companyId } }),
      priceRuleSetVersions: await prisma.catalogPriceRuleSetVersion.findMany({ where: { companyId }, orderBy: { version: 'asc' } }),
      // The Edge leases only inside delegated ranges: its copy of a series starts at the first delegated number.
      series: series.map((s) => { const rs = ranges.filter((r) => r.seriesId === s.id && r.status === 'ACTIVE'); return { id: s.id, companyId, outletId: s.outletId, terminalId: s.terminalId, code: s.code, issuer: 'DEVICE', generation: s.generation,
        status: rs.length ? 'ACTIVE' : 'REVOKED', from: rs[0]?.rangeFrom ?? null, to: rs.at(-1)?.rangeTo ?? null } }),
    })
    const version = sha256(content)
    const centralInstanceId = await devices.instanceId()
    return { version, content, signature: await devices.sign(bundleMessage({ centralInstanceId, edgeId: row.edgeId, version })) }
  }

  // ---------- administration reads ----------
  function publicRow(r) {
    const { enrollmentHash: _h, rootKey: _r, ...rest } = r
    return plain(rest)
  }
  async function list({ companyId }) {
    const rows = await prisma.edgeInstallation.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 200 })
    const out = []
    for (const r of rows) {
      const [stock, folioRanges, receipts, delegation] = await Promise.all([
        r.edgeId ? prisma.edgeStockDelegation.findMany({ where: { edgeId: r.edgeId } }) : [],
        r.edgeId ? prisma.edgeFolioDelegation.findMany({ where: { edgeId: r.edgeId } }) : [],
        r.edgeId ? prisma.edgeSyncReceipt.groupBy({ by: ['state'], where: { edgeId: r.edgeId }, _count: true }) : [],
        r.edgeId ? prisma.edgeDelegation.findFirst({ where: { edgeId: r.edgeId }, orderBy: { createdAt: 'desc' }, select: { generation: true, notAfter: true, status: true } }) : null,
      ])
      out.push({ ...publicRow(r), delegation: plain(delegation), stock: plain(stock.map((d) => ({ ...d, held: held(d) }))), folios: plain(folioRanges),
        receipts: Object.fromEntries(receipts.map((x) => [x.state, x._count])) })
    }
    return out
  }

  return { register, enroll, approve, revoke, authorizeRecovery, rotateGeneration, replaceServer, issueDelegation, currentDelegation, assignStock, requestRelease, applyRelease, delegateFolios, state, bundle, list, get, publicRow }
}
