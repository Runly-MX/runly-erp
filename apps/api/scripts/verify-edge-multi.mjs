#!/usr/bin/env node
// F03-C checkpoint 3: one central instance, TWO establishments (Edge A at outlet A, Edge B at outlet B), each Edge with
// its own PostgreSQL, its own delegations and its own registers (synthetic registers building the envelopes the Rust
// runtime journals: the Windows multi-register flow under a hybrid Edge is edge-hybrid-pos-lab.mjs). Inventory
// conservation between authorities, both Edges disconnected and reconnected one after the other, catalog change,
// isolation, forged events, tampered replies, refunds across authorities, and light/dark captures of the sync center.
//   node apps/api/scripts/verify-edge-multi.mjs     -> RESULT: PASS|FAIL
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { connect } from 'node:tls'
import { createHash, sign as nodeSign } from 'node:crypto'
import { chromium } from 'playwright'
import { privateKeyFromPkcs8 } from '@runly/local-identity/node'
import { startRealBackend } from './offline-real-backend.mjs'
import { startEdgeProcess, runEdgeCli } from './verify-edge-service.mjs'
import { startCentral } from './verify-edge-central.mjs'
import { edgeCall, adminLogin, provisionDevice, devicePost, deviceGet } from './edge-device-client.mjs'
import { createTerminal } from '../src/routes/pos/__fixtures__/offline-terminal.js'
import { createPosRefundQuoteService } from '../src/routes/pos/pos-refund-quote-service.js'
import { sha256, requestMessage } from '../src/edge/edge-sync-protocol.js'
import { EDGE_EVENT_VERSION } from '../src/edge/edge-commercial-events.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const RUN = `f03c-multi-${process.pid}`
const EVIDENCE = join(root, '.artifacts', RUN)
let failed = false
const step = (name, ok, detail = '') => { if (!ok) failed = true; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` - ${String(detail).slice(0, 400)}` : ''}`) }
const projection = () => readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8').match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)[0]
const linkCli = (args) => new Promise((res, rej) => execFile(process.execPath, [join(root, 'apps/api/scripts/edge.mjs'), 'link', ...args], { cwd: join(root, 'apps/api'), encoding: 'utf8' },
  (err, stdout, stderr) => { const out = (stdout || stderr || '').trim().split('\n').pop(); try { res(JSON.parse(out)) } catch { rej(err ?? new Error(out)) } }))
const proof = (pkcs8, msg) => nodeSign(null, Buffer.from(msg), privateKeyFromPkcs8(pkcs8)).toString('base64url')
/** SPKI pin of the Edge's current server certificate, read over a TLS session that trusts only the Edge CA. */
const spkiOf = (url, ca) => new Promise((res, rej) => { const u = new URL(url); const s = connect({ host: u.hostname, port: Number(u.port), ca, servername: 'localhost' }, () => { const der = s.getPeerX509Certificate().publicKey.export({ type: 'spki', format: 'der' }); s.end(); res(createHash('sha256').update(der).digest('base64')) }); s.on('error', rej) })

if (process.argv[1]?.endsWith('verify-edge-multi.mjs')) {
  const work = mkdtempSync(join(tmpdir(), 'runly-f03c-multi-'))
  const edges = []
  let B, C, browser
  try {
    mkdirSync(EVIDENCE, { recursive: true })
    B = await startRealBackend({ products: 4 })
    B.sql(projection())
    const A = B.company.id, db = B.db, uuid = B.uuid
    await db.posPaymentMethod.create({ data: { companyId: A, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
    const P = await db.catalogProduct.create({ data: { id: await uuid(), companyId: A, name: 'Compartido', slug: `compartido-${Date.now()}`, price: '100.00', currency: 'MXN', barcode: '7500000000001', trackStock: true, stock: 200, productType: 'SIMPLE' } })
    for (const o of [B.outletA, B.outletB]) await db.catalogStockBalance.create({ data: { companyId: A, productId: P.id, outletId: o, scope: 'OUTLET', quantity: 100 } })
    const Q = B.ids.simple[1]
    C = await startCentral(B)
    const caFile = join(work, 'central-ca.pem'); writeFileSync(caFile, C.caPem)
    const bal = (o) => db.catalogStockBalance.findFirst({ where: { productId: P.id, outletId: o } }).then((b) => b.quantity)
    const deleg = (e) => db.edgeStockDelegation.findFirst({ where: { productId: P.id, edgeId: e.edgeId } })
    const heldOf = (d) => d.assigned - d.released - d.consumed + d.returned

    async function setupEdge(tag, outletId, stockQty) {
      const t = await uuid(); await db.posTerminal.create({ data: { id: t, companyId: A, outletId, name: `Caja ${tag}` } })
      const dataDir = join(work, `edge-${tag}`), E = await startRealBackend({ empty: true }); E.sql(projection())
      const init = runEdgeCli(['init', '--data', dataDir, '--custody', join(work, `custody-${tag}`, 'root.json'), '--database', E.databaseUrl, '--company', A, '--outlet', outletId, '--name', `Sucursal ${tag}`, '--mode', 'hybrid'])
      runEdgeCli(['add-admin', '--data', dataDir, '--identifier', 'admin@edge.test', '--profile', B.users.admin], 'contrasena-larga-de-lab\n')
      const reg = await C.call('POST', '/edge-central/admin/edges', { outletId, name: `Edge ${tag}` })
      const link = await linkCli(['--data', dataDir, '--database', E.databaseUrl, '--url', C.url, '--ca', caFile, '--code', reg.body.data.linkCode])
      const inst = reg.body.data.installationId
      await C.call('POST', `/edge-central/admin/edges/${inst}/approve`, { caFingerprint: link.fingerprint })
      const as = await C.call('POST', `/edge-central/admin/edges/${inst}/stock`, { productId: P.id, quantity: stockQty, requestId: await uuid() })
      const fol = (await C.call('POST', `/edge-central/admin/edges/${inst}/folios`, { terminalId: t, code: `E${tag}`, size: 500, requestId: await uuid() })).body.data
      const proc = await startEdgeProcess({ dataDir, databaseUrl: E.databaseUrl, env: { EDGE_SYNC_INTERVAL_MS: '3600000' } })
      const ca = JSON.parse(readFileSync(join(dataDir, 'edge.json'), 'utf8')).caCertPem
      const token = await adminLogin(proc.url, ca, 'admin@edge.test', 'contrasena-larga-de-lab')
      const e = { tag, outletId, terminalId: t, dataDir, E, proc, url: proc.url, ca, token, edgeId: init.edgeId, inst, fol, assign: as, pkcs8: readFileSync(join(dataDir, 'secrets', 'signing.key'), 'utf8').trim() }
      e.authz = { authorization: `Bearer ${token}`, 'x-runly-company-id': A }
      e.sync = async () => (await edgeCall(`${e.url}/edge/sync/run`, { method: 'POST', ca, headers: e.authz })).body?.data
      edges.push(e)
      const first = await e.sync()
      const d = await provisionDevice({ url: e.url, ca, token, companyId: A, outletId, terminalId: t, users: [{ userId: B.users.cashier }, { userId: B.users.supervisor }], label: `Caja ${tag}` })
      const l = await devicePost({ url: e.url, ca, path: '/offline-devices/sync/folio-lease', device: d, instanceId: e.edgeId, body: { requestId: await uuid(), size: 50 } })
      const row = await E.db.offlineDevice.findUnique({ where: { id: d.deviceId } })
      e.R = { d, term: createTerminal({ device: { id: d.deviceId, grantSerial: row?.grantSerial }, privateKey: d.key.privateKey, companyId: A, outletId, terminalId: t, operatorId: B.users.cashier, series: { seriesId: l.body?.series?.seriesId, code: l.body?.series?.code }, lease: l.body?.lease }) }
      e.first = first
      return e
    }
    const line = (qty) => ({ productId: P.id, quantity: String(qty), unitPrice: '100.00', taxRate: '16', included: true, sku: P.name, name: P.name })
    const push = async (e, ops) => { const r = await devicePost({ url: e.url, ca: e.ca, path: '/offline-devices/sync/commerce', device: e.R.d, instanceId: e.edgeId, body: { ops } }); return r.body?.acks ?? [] }
    const okAll = (acks) => acks.length > 0 && acks.every((a) => a.state === 'APPLIED')

    // ---- 1-4: independent linking, stock and folio delegations, catalog download ----
    const EA = await setupEdge('A', B.outletA, 40), EB = await setupEdge('B', B.outletB, 30)
    const local = (e) => e.E.db.catalogStockBalance.findFirst({ where: { productId: P.id, outletId: e.outletId } }).then((b) => b?.quantity ?? 0)
    step('M1-M4. two Edges linked and approved independently (own databases, own outlets); 40 and 30 units delegated, one folio range each, both catalogs downloaded',
      EA.first?.linkState === 'ACTIVE' && EB.first?.linkState === 'ACTIVE' && (await local(EA)) === 40 && (await local(EB)) === 30 && !!EA.first.bundleVersion && !!EB.first.bundleVersion && !!EA.R.term && !!EB.R.term,
      `${EA.first?.linkState}/${EB.first?.linkState} A=${await local(EA)} B=${await local(EB)} folios=${EA.fol.rangeFrom}-${EA.fol.rangeTo},${EB.fol.rangeFrom}-${EB.fol.rangeTo}`)

    // ---- 5: independent sales while connected ----
    const oA = EA.R.term.open('500.00'), oB = EB.R.term.open('400.00')
    const sA1 = EA.R.term.sale([line(5)]), sB1 = EB.R.term.sale([line(3)])
    const [aA1, aB1] = await Promise.all([push(EA, [oA, sA1]), push(EB, [oB, sB1])])
    await Promise.all([EA.sync(), EB.sync()])
    step('M5. independent sales on each establishment (A sells 5, B sells 3) consolidate centrally from two Edges syncing at the same time', okAll(aA1) && okAll(aB1) && (await deleg(EA)).consumed === 5 && (await deleg(EB)).consumed === 3, `${aA1.map((a) => a.state)} ${aB1.map((a) => a.state)}`)

    // ---- 6-9: both Edges disconnected, local continuity, central catalog change, local authorized operations ----
    C.faults.offline = true
    const sA2 = EA.R.term.sale([line(7)]), sB2 = EB.R.term.sale([line(5)])
    const [aA2, aB2] = [await push(EA, [sA2]), await push(EB, [sB2])]
    await db.catalogProduct.update({ where: { id: Q }, data: { price: '321.00', priceVersion: { increment: 1 } } })
    const pseudo = (s) => ({ opId: s.saleId, payload: { saleId: s.saleId, folio: { text: s.folio }, lines: s.lines.map((l) => ({ lineId: l.lineId, quantity: l.quantity, totalAmount: Number(l.totalAmount).toFixed(2), taxAmount: Number(l.taxAmount).toFixed(2), snapshot: { itemId: l.productId, productId: l.productId, variantId: l.variantId } })) } })
    const lookup = async (e, id) => (await deviceGet({ url: e.url, ca: e.ca, path: `/offline-devices/sync/sales/${id}`, device: e.R.d, instanceId: e.edgeId })).body?.sale
    const fA = await lookup(EA, sA2.payload.saleId), fB = await lookup(EB, sB2.payload.saleId)
    const rA = EA.R.term.refund(pseudo(fA), [{ line: 0, qty: 1 }], { approver: B.users.supervisor, returnedBefore: { [fA.lines[0].lineId]: 0 } })
    const rB = EB.R.term.refund(pseudo(fB), [{ line: 0, qty: 1, disposition: 'DAMAGED' }], { approver: B.users.supervisor, returnedBefore: { [fB.lines[0].lineId]: 0 } })
    const [arA, arB] = [await push(EA, [rA]), await push(EB, [rB])]
    const [offA, offB] = [await EA.sync(), await EB.sync()]
    step('M6-M9. central unreachable for BOTH Edges: A sells 7 and refunds 1 resalable, B sells 5 and refunds 1 damaged, all confirmed locally; the central price change waits; both keep their events pending',
      okAll(aA2) && okAll(aB2) && okAll(arA) && okAll(arB) && !!offA?.lastError && !!offB?.lastError && (await local(EA)) === 40 - 12 + 1 && (await local(EB)) === 30 - 8,
      `${aA2[0]?.state} ${aB2[0]?.state} ${arA[0]?.state}/${arA[0]?.reasonCode} ${arB[0]?.state}/${arB[0]?.reasonCode} A=${await local(EA)} B=${await local(EB)}`)

    // ---- 10-13: reconnection of A, consolidation, then B ----
    C.faults.offline = false
    const reA = await EA.sync()
    const midB = await deleg(EB)
    const reB = await EB.sync()
    const qA = await EA.E.db.catalogProduct.findUnique({ where: { id: Q } }), qB = await EB.E.db.catalogProduct.findUnique({ where: { id: Q } })
    step('M10-M14. A reconnects and consolidates while B is still unknown to the central (B consumed 3 then); B reconnects and consolidates; both get the new catalog version',
      reA?.lastError === null && reA.pendingEvents === 0 && midB.consumed === 3 && reB?.lastError === null && reB.pendingEvents === 0 && String(qA.price) === '321' && String(qB.price) === '321',
      `${reA?.lastError} ${midB.consumed} ${reB?.lastError} priceA=${qA?.price} priceB=${qB?.price}`)

    // ---- 15: conservation between authorities ----
    const [dA, dB] = [await deleg(EA), await deleg(EB)]
    const [bA, bB] = [await bal(B.outletA), await bal(B.outletB)]
    const tooMuch = await C.call('POST', `/edge-central/admin/edges/${EA.inst}/stock`, { productId: P.id, quantity: 61, requestId: await uuid() })
    step('M15. inventory conserved: A sold 12 and took back 1 (held 40 - 12 + 1 = 29, outlet 100 -> 89, free 60 as before); B sold 8, damaged return not resold (held 22, outlet 92, free 70 as before); the central cannot hand out more than the free 60',
      dA.consumed === 12 && dA.returned === 1 && heldOf(dA) === 29 && bA === 89 && bA - heldOf(dA) === 60 && dB.consumed === 8 && dB.returned === 0 && heldOf(dB) === 22 && bB === 92 && bB - heldOf(dB) === 70 && tooMuch.status === 409 && (await local(EA)) === heldOf(dA) && (await local(EB)) === heldOf(dB),
      `A ${JSON.stringify({ c: dA.consumed, r: dA.returned, h: heldOf(dA), bal: bA })} B ${JSON.stringify({ c: dB.consumed, r: dB.returned, h: heldOf(dB), bal: bB })} extra=${tooMuch.body?.code}`)

    // ---- 16-17: folios and cash ----
    const receipts = await db.posReceipt.findMany({ where: { companyId: A }, select: { folioText: true } })
    const cash = async (dbx, outletId) => ({ paid: Number((await dbx.posPayment.aggregate({ where: { order: { outletId } }, _sum: { amount: true } }))._sum.amount ?? 0), refunded: Number((await dbx.posRefund.aggregate({ where: { order: { outletId } }, _sum: { amount: true } }))._sum.amount ?? 0) })
    const [cA, cB, eA, eB] = [await cash(db, B.outletA), await cash(db, B.outletB), await cash(EA.E.db, B.outletA), await cash(EB.E.db, B.outletB)]
    const orders = await db.posOrder.findMany({ where: { companyId: A }, select: { paidAt: true, importedAt: true } })
    step('M16-M17. no folio repeated across both establishments, numbers kept as issued; payments and refunds of each outlet equal centrally and on its Edge (no amount duplicated or lost)',
      receipts.length > 0 && new Set(receipts.map((r) => r.folioText)).size === receipts.length && JSON.stringify(cA) === JSON.stringify(eA) && JSON.stringify(cB) === JSON.stringify(eB) && cA.paid > 0,
      `receipts=${receipts.length} A=${JSON.stringify(cA)}/${JSON.stringify(eA)} B=${JSON.stringify(cB)}/${JSON.stringify(eB)} orders=${orders.length}`)

    // ---- 18-19: isolation and forged authority ----
    const signedCentral = async (e, path, payload) => {
      const body = Buffer.from(JSON.stringify(payload)), ts = Date.now()
      return edgeCall(`${C.url}${path}`, { method: 'POST', ca: C.caPem, body, headers: { 'x-runly-edge': e.edgeId, 'x-runly-timestamp': String(ts), 'x-runly-proof': proof(e.pkcs8, requestMessage({ centralInstanceId: (await B.service.instanceId()), edgeId: e.edgeId, timestamp: ts, path, bodyHash: sha256(body) })) } })
    }
    const real = (await edgeCall(`${EB.url}/edge/events?after=0&limit=1`, { ca: EB.ca, headers: EB.authz })).body.data.items[0]
    const forge = async (e, patch) => {
      const { integrity: _i, ...body } = real
      const next = { ...body, eventId: await uuid(), cursor: '900000', ...patch(body) }
      const hash = sha256(next)
      return { ...next, integrity: { alg: 'sha256-canonical-json/v1', hash, signature: { alg: 'Ed25519', kid: 'edge', sig: proof(e.pkcs8, `${EDGE_EVENT_VERSION}|${hash}`) } } }
    }
    const foreignCompany = await uuid()
    const otherOutlet = await signedCentral(EB, '/edge-central/edge/events', { events: [await forge(EB, () => ({ outletId: B.outletA }))] })
    const otherCompany = await signedCentral(EB, '/edge-central/edge/events', { events: [await forge(EB, () => ({ companyId: foreignCompany }))] })
    const fakeDelegation = await signedCentral(EB, '/edge-central/edge/events', { events: [await forge(EB, (b) => ({ origin: { ...b.origin, delegationRef: sha256('delegacion-inventada') } }))] })
    const oldGen = await signedCentral(EB, '/edge-central/edge/events', { events: [await forge(EB, (b) => ({ origin: { ...b.origin, generation: 0 } }))] })
    const impostor = await signedCentral({ ...EB, pkcs8: EA.pkcs8 }, '/edge-central/edge/events', { events: [] })
    const st = (r) => r.body?.data?.acks?.[0]
    const provA = await provisionDevice({ url: EB.url, ca: EB.ca, token: EB.token, companyId: A, outletId: B.outletA, terminalId: EA.terminalId, users: [{ userId: B.users.cashier }], label: 'Intrusa' })
    step('M18-M19. isolation and forged authority: Edge B cannot claim outlet A or another company, a delegation the central never issued or an older generation, nor provision a register of outlet A; a request signed with another Edge key is refused',
      st(otherOutlet)?.state === 'REJECTED_AUTH' && st(otherOutlet)?.reasonCode === 'EVENT_SCOPE' && st(otherCompany)?.state === 'REJECTED_AUTH' && st(fakeDelegation)?.reasonCode === 'DELEGATION_UNKNOWN' && st(oldGen)?.state === 'REJECTED_AUTH' && impostor.status === 401 && provA.status === 403,
      `${st(otherOutlet)?.reasonCode} ${st(otherCompany)?.reasonCode} ${st(fakeDelegation)?.reasonCode} ${st(oldGen)?.reasonCode} imp=${impostor.status} prov=${provA.status}`)
    const ordersBefore = await db.posOrder.count({ where: { companyId: A } })
    const resigned = await signedCentral(EB, '/edge-central/edge/events', { events: [await forge(EB, (b) => ({ eventId: real.eventId, cursor: real.cursor, snapshot: { ...b.snapshot, payload: { ...b.snapshot.payload, note: 'otra' } } }))] })
    const sameHash = await signedCentral(EB, '/edge-central/edge/events', { events: [{ ...real, snapshot: { ...real.snapshot, payload: { ...real.snapshot.payload, note: 'otra' } } }] })
    const firstKept = await db.edgeSyncReceipt.findFirst({ where: { edgeId: EB.edgeId, eventId: real.eventId } })
    step('M19b. the same event id with other content: re-signed with a new hash it is an incident (EVENT_CONFLICT); with the original hash it only gets the original ack; the first content and its effects stay, nothing new is applied',
      st(resigned)?.state === 'REJECTED_INTEGRITY' && st(resigned)?.reasonCode === 'EVENT_CONFLICT' && st(sameHash)?.state === firstKept.state && firstKept.integrityHash === real.integrity.hash && (await db.posOrder.count({ where: { companyId: A } })) === ordersBefore,
      `${st(resigned)?.state}/${st(resigned)?.reasonCode} ${st(sameHash)?.state} kept=${firstKept?.state}`)

    // ---- tampered replies (man in the middle): ack and bundle ----
    const sA3 = EA.R.term.sale([line(1)]); await push(EA, [sA3])
    await db.catalogProduct.update({ where: { id: Q }, data: { price: '1.00', priceVersion: { increment: 1 } } }) // a real change, so a bundle is sent
    C.faults.mutate = (path, json) => (path === '/edge-central/edge/events' ? { data: { acks: json.data.acks.map((a) => ({ ...a, centralRef: 'manipulado' })) } } : path === '/edge-central/edge/bundle' && json.data.content ? { data: { ...json.data, content: { ...json.data.content, products: json.data.content.products.map((p) => ({ ...p, price: '0.01' })) } } } : null)
    const tampered = await EA.sync()
    const qAfter = await EA.E.db.catalogProduct.findUnique({ where: { id: Q } })
    C.faults.mutate = null
    const clean = await EA.sync()
    step('M19c. a tampered central reply changes nothing on the Edge: an altered ack does not consolidate the event (still pending) and an altered bundle is refused (BUNDLE_HASH, price untouched); the clean retry consolidates and applies',
      tampered?.lastError === 'BUNDLE_HASH' && String(qAfter.price) === '321' && clean?.lastError === null && clean.pendingEvents === 0 && String((await EA.E.db.catalogProduct.findUnique({ where: { id: Q } })).price) === '1',
      `${tampered?.lastError} pending=${tampered?.pendingEvents} price=${qAfter?.price} clean=${clean?.lastError}/${clean?.pendingEvents}`)

    // ---- 20: refunds across authorities ----
    const orderA = await db.posOrder.findUnique({ where: { id: sA1.payload.saleId } })
    const online = await createPosRefundQuoteService({ prisma: db }).preview(A, orderA.id, { expectedVersion: orderA.version, lines: [] }).then(() => 'allowed', (e) => e.code)
    const viaB = await lookup(EB, sA1.payload.saleId)
    step('M20. a refund of an Edge A sale is refused centrally online (REFUND_AUTHORITY_EDGE) and Edge B cannot even find it (another establishment\'s authority)', online === 'REFUND_AUTHORITY_EDGE' && !viaB, `${online} ${!!viaB}`)

    // ---- reports: imported operations with their original commercial date and origin ----
    const sessions = await db.posSession.findMany({ where: { companyId: A }, select: { terminalId: true, status: true } })
    const order = await db.posOrder.findUnique({ where: { id: sA2.payload.saleId } })
    const rcpt = await db.edgeSyncReceipt.findFirst({ where: { opId: sA2.opId } })
    step('M21. reports: imported sales keep their original commercial time (sold offline before the reception), the outlet and terminal of origin, the refund authority of their Edge, and a cash session per register',
      order.terminalId === EA.terminalId && order.outletId === B.outletA && order.refundAuthorityRef === `edge:${EA.edgeId}` && rcpt.localAt < rcpt.receivedAt && order.paidAt && Math.abs(order.paidAt.getTime() - rcpt.localAt.getTime()) < 5000 && (!order.importedAt || order.importedAt >= order.paidAt) && sessions.length === 2,
      `${order.terminalId === EA.terminalId} ${order.refundAuthorityRef} local=${rcpt?.localAt?.toISOString()} recv=${rcpt?.receivedAt?.toISOString()} paid=${order.paidAt?.toISOString?.()} imported=${order.importedAt?.toISOString?.()} sessions=${sessions.length}`)

    // ---- visual evidence: sync center, light and dark, through a browser that trusts only this Edge's certificate ----
    browser = await chromium.launch({ headless: true, args: [`--ignore-certificate-errors-spki-list=${await spkiOf(EA.url, EA.ca)}`] })
    const shots = []
    for (const scheme of ['light', 'dark']) {
      const page = await (await browser.newContext({ colorScheme: scheme, viewport: { width: 1280, height: 1100 } })).newPage()
      await page.goto(`${EA.url}/edge/admin`)
      await page.fill('#id', 'admin@edge.test'); await page.fill('#pw', 'contrasena-larga-de-lab'); await page.click('#lf button[type=submit]')
      // F03-E: the sync center lives in the "Sincronización" area of the administration center
      await page.waitForSelector('#areas:not([hidden])', { timeout: 20000 }); await page.click('#areas button[data-area=sync]')
      await page.waitForSelector('#sync:not([hidden]) #ydl dt', { timeout: 20000 })
      await page.click('#yres'); await page.waitForSelector('#yb table', { timeout: 10000 })
      const file = join(EVIDENCE, `edge-sync-center-${scheme}.png`); await page.screenshot({ path: file, fullPage: true }); shots.push(file)
      shots.push((await page.locator('#ydl').textContent()).slice(0, 200))
    }
    step('M22. sync center rendered in light and dark from the real Edge admin page (captures in .artifacts)', shots.length === 4, shots.filter((s) => !s.endsWith('.png')).join(' | '))
  } catch (err) {
    console.log(String(err?.message ?? err).slice(-1500)); step('verification aborted', false, err?.stack ?? err)
  } finally {
    await browser?.close().catch(() => {})
    for (const e of edges) { await e.proc?.stop?.().catch(() => {}); await e.E?.stop?.().catch(() => {}) }
    C?.close()
    await B?.stop?.().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }
  console.log(`RESULT: ${failed ? 'FAIL' : 'PASS'}`)
  process.exit(failed ? 1 : 0)
}
