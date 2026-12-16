// F05-C0 CP3-C: supervised FRACTIONAL contingency, driven through the real Windows registers. One scenario shared by the permanent
// and the hybrid Edge labs. Oracle: Decimal (exact) over the rows the Edge (and, hybrid, the central) really hold; never Number.
//   Edge ledger L0 kg of the item; register A quota 3.000, register B quota 2.000; shared stock = L0 - 5.000.
export async function fractionalContingency(x) {
  const { mode, step, why, T1, T2, cart, till, sup, KILO, grant, stopEdge, startEdge, until, uuid, D, edgeDb, outletId, companyId, terminals, relaunch, consolidate, central, sell, resync, restart = 'A', KGP = null, display = null, docs = null, price = '89.90' } = x
  const kg = (n) => new D(n).toFixed(3)
  const level = async () => new D((await edgeDb.catalogStockBalance.findFirst({ where: { productId: KILO.id, outletId } }))?.quantity ?? 0)
  const qOf = async (T, P = KILO) => { const r = await cart(T, 'quotas'); const q = r.v?.quotas?.find((z) => z.itemId === P.id || z.sku === P.sku); return q ? { assigned: new D(String(q.assigned)), available: new D(String(q.available)) } : null }
  const sellLocal = async (T, qty, P = KILO) => {
    const c = (await cart(T, 'create')).v
    const a = await cart(T, 'add', { cartId: c.cartId, code: P.sku, qty })
    if (!a.ok || a.v?.ok === false) { await cart(T, 'cancel', { cartId: c.cartId }); return { refused: why(a) } }
    const g = (await cart(T, 'get', { cartId: c.cartId })).v
    const p = await cart(T, 'prepare', { cartId: c.cartId, expectedTotal: g.totals.totalAmount })
    if (!p.ok || p.v?.ok === false) { await cart(T, 'cancel', { cartId: c.cartId }); return { refused: why(p) } }
    const attemptId = uuid(), t0 = performance.now()
    await till(T, 'chargeBegin', { attemptId, cartId: p.v.cartId, hash: p.v.preparedHash })
    const ch = await till(T, 'charge', { attemptId, payments: [{ method: 'CASH', tendered: '9000.00' }] })
    const ms = performance.now() - t0
    return { ms, state: ch.v?.state, saleId: ch.v?.saleId, folio: ch.v?.folio, total: g.totals.totalAmount, raw: ch }
  }
  const money = (q) => new D(q).mul(price).toDecimalPlaces(2, D.ROUND_HALF_UP)
  const L0 = await level()
  // ---- grant: reserved in the Edge ledger now; more than the shared stock left is refused; no client header decides it ----
  const gA = await grant(terminals.t1, [{ productId: KILO.id, quantity: '3.000', requestId: uuid() }, ...(KGP ? [{ productId: KGP.id, quantity: '2.500', requestId: uuid() }] : [])])
  const gOver = await grant(terminals.t2, [{ productId: KILO.id, quantity: kg(L0.minus(3).plus('0.001')), requestId: uuid() }])
  const gB = await grant(terminals.t2, [{ productId: KILO.id, quantity: '2.000', requestId: uuid() }])
  const pA = await T1.inv('edge_contingency_prepare'), pB = await T2.inv('edge_contingency_prepare')
  const [qa0, qb0] = [await qOf(T1), await qOf(T2)]
  step(`CP3C-1 [${mode}]. contingency grant of a measured item: 3.000 kg for register A and 2.000 kg for register B reserved in the Edge ledger (ledger ${kg(L0)} kg, shared ${kg(L0.minus(5))} kg); a grant above the stock left is refused; each register installs its exact quota and its exclusive contingency lease`,
    gA.status === 201 && gB.status === 201 && gOver.status !== 201 && pA.ok && pA.v?.grant?.valid === true && pB.ok && pB.v?.grant?.valid === true && qa0?.assigned.eq('3') && qb0?.assigned.eq('2') && qa0.available.eq('3') && (await level()).eq(L0),
    `${gA.status}/${gB.status}/over=${gOver.status} pA=${why(pA)} qa=${qa0?.assigned}/${qa0?.available} qb=${qb0?.assigned} level=${await level()}`)

  await stopEdge()
  await T1.inv('edge_contingency_status'); await T2.inv('edge_contingency_status') // each register notices the Edge is gone
  const aA = await T1.inv('edge_contingency_activate', { args: { ...sup, declaredCash: '500.00' } }), aB = await T2.inv('edge_contingency_activate', { args: { ...sup, declaredCash: '300.00' } })
  // ---- cart reservation policy: an open cart holds its weight, an explicit cancel frees it locally ----
  const open = (await cart(T1, 'create')).v
  await cart(T1, 'add', { cartId: open.cartId, code: KILO.sku, qty: '0.500' })
  const held = await qOf(T1)
  // CP3-D: the customer display shows the measured line (quantity, unit) of the open cart while the Edge is down
  const shown = display ? await until(async () => { const t = JSON.stringify(await display()); return /0[.,]5(00)?\s*kg/i.test(t) ? t : null }, 15000, 1000) : null
  await cart(T1, 'cancel', { cartId: open.cartId })
  const freed = await qOf(T1)
  step(`CP3C-2 [${mode}]. both registers enter CONTINGENCY_ACTIVE with the supervisor PIN; an open cart of 0.500 kg holds it (available 2.500), cancelling frees it locally (available 3.000) and returns nothing to the Edge (ledger ${kg(L0)} kg)`,
    aA.v?.state === 'CONTINGENCY_ACTIVE' && aB.v?.state === 'CONTINGENCY_ACTIVE' && held?.available.eq('2.5') && freed?.available.eq('3') && (await level()).eq(L0), `${aA.v?.state ?? why(aA)} ${aB.v?.state ?? why(aB)} held=${held?.available} freed=${freed?.available}`)

  if (display) step(`CP3D-DISP [${mode}]. the customer display of the real register shows the 0.500 kg measured line while the cart is open in contingency`, !!shown, String(shown ?? JSON.stringify(await display())).slice(0, 220))

  // ---- sales within the quota: 0.850 kg = 76.42 ----
  const s1 = await sellLocal(T1, '0.850')
  const [qa1, qb1] = [await qOf(T1), await qOf(T2)]
  const stA = await T1.inv('edge_contingency_status') // a fractional remainder (2.150) is still a valid grant
  step(`CP3C-3 [${mode}]. register A sells 0.850 kg at ${price}/kg CONFIRMED_LOCAL for 76.42: quota A 2.150 kg, quota B untouched 2.000 kg, shared stock untouched (ledger ${kg(L0)} kg until it consolidates)`,
    s1.state === 'CONFIRMED_LOCAL' && new D(String(s1.total)).eq(money('0.850')) && money('0.850').eq('76.42') && qa1?.available.eq('2.15') && qb1?.available.eq('2') && (await level()).eq(L0) && stA.v?.grant?.valid === true, `grant=${stA.v?.grant?.valid} ${s1.state} total=${s1.total} qa=${qa1?.available} qb=${qb1?.available} ${s1.refused ?? ''}`)

  // ---- exceed, isolate and exhaust exactly ----
  const aOver = await sellLocal(T1, '2.151'), a2 = await sellLocal(T1, '2.150'), aMore = await sellLocal(T1, '0.050')
  const bOver = await sellLocal(T2, '2.001'), b1 = await sellLocal(T2, '2.000'), bMore = await sellLocal(T2, '0.050')
  const [qa2, qb2] = [await qOf(T1), await qOf(T2)]
  step(`CP3C-4 [${mode}]. above the quota is refused (A 2.151 of 2.150 although B still held 2.000: no register uses another's quota; B 2.001 of 2.000), exact exhaustion sells A 2.150 and B 2.000 CONFIRMED_LOCAL, and 0.050 more is refused on both`,
    !!aOver.refused && a2.state === 'CONFIRMED_LOCAL' && !!aMore.refused && !!bOver.refused && b1.state === 'CONFIRMED_LOCAL' && !!bMore.refused && qa2?.available.eq('0') && qb2?.available.eq('0'),
    `${aOver.refused ? 'refused' : aOver.state} ${a2.state} ${aMore.refused ? 'refused' : aMore.state} ${bOver.refused ? 'refused' : bOver.state} ${b1.state} ${bMore.refused ? 'refused' : bMore.state} qa=${qa2?.available} qb=${qb2?.available}`)

  // ---- release measurement: 50 verified contingency sales of 0.050 kg (a second measured item, quota 2.500 kg) ----
  const perf = []
  if (KGP) for (let i = 0; i < 50; i++) perf.push(await sellLocal(T1, '0.050', KGP))
  const pct = (a, p) => { const v = [...a].sort((m, n) => m - n); return Math.round(v[Math.min(v.length - 1, Math.floor(p * v.length))]) }
  const perfOk = perf.length === 50 && perf.every((r) => r.state === 'CONFIRMED_LOCAL')
  const perfMs = perf.map((r) => r.ms)
  if (KGP) {
    const qk = await qOf(T1, KGP)
    step(`CP3C-4b [${mode}]. release build, 50 verified contingency sales of 0.050 kg (quota 2.500 kg of a second measured item, exact exhaustion): all CONFIRMED_LOCAL, confirmation (chargeBegin + charge over the real IPC, Rust + SQLite + outbox) p50 ${perfOk ? pct(perfMs, 0.5) : '-'} ms, p95 ${perfOk ? pct(perfMs, 0.95) : '-'} ms (< 300), quota left 0`,
      perfOk && pct(perfMs, 0.95) < 300 && qk?.available.eq('0'), `n=${perf.length} ok=${perfOk} p50=${perfOk ? pct(perfMs, 0.5) : '-'} p95=${perfOk ? pct(perfMs, 0.95) : '-'} qk=${qk?.available}`)
  }

  // ---- restart with pending operations; refunds stay blocked ----
  const [RT, rSale] = restart === 'B' ? [T2, b1] : [T1, s1] // the lab may keep register A's customer display window alive
  const refund = await till(RT, 'refundBegin', { attemptId: uuid(), saleId: rSale.saleId })
  await relaunch(RT)
  const after = await RT.inv('edge_contingency_status'), qa3 = await qOf(RT)
  step(`CP3C-5 [${mode}]. register ${restart} restarts with its sales pending: still CONTINGENCY_ACTIVE, quota still exhausted (no resurrected cupo), refunds blocked during contingency (REFUND_BLOCKED_IN_CONTINGENCY)`,
    after.v?.state === 'CONTINGENCY_ACTIVE' && qa3?.available.eq('0') && refund.v?.reason === 'REFUND_BLOCKED_IN_CONTINGENCY', `${after.v?.state} qa=${qa3?.available} refund=${refund.v?.reason ?? why(refund)}`)

  // ---- recovery: the Edge returns and consolidates exactly once ----
  const tBack = performance.now()
  await startEdge()
  const rA = await until(async () => { const r = await T1.inv('edge_contingency_return'); return r.v?.state === 'EDGE_RESTORED' ? r : null }, 90000, 3000)
  const rB = await until(async () => { const r = await T2.inv('edge_contingency_return'); return r.v?.state === 'EDGE_RESTORED' ? r : null }, 90000, 3000)
  const ours = [s1.saleId, a2.saleId, b1.saleId]
  const snap = async () => {
    const q = await edgeDb.posTerminalStockQuota.findMany({ where: { companyId, productId: KILO.id, terminalId: { in: [terminals.t1, terminals.t2] } } })
    const orders = await edgeDb.posOrder.findMany({ where: { companyId, id: { in: ours } }, include: { payments: true, receipts: true } })
    const mv = await edgeDb.catalogStockMovement.findMany({ where: { productId: KILO.id, sourceType: 'POS_SALE', sourceId: { in: ours } } })
    return { q, orders, mv, level: await level() }
  }
  const perfIds = perf.map((r) => r.saleId).filter(Boolean)
  const drained = await until(async () => (await edgeDb.posOrder.count({ where: { id: { in: perfIds } } })) === perfIds.length ? true : null, 120000, 1000)
  const recoveryMs = Math.round(performance.now() - tBack)
  const one = await snap()
  await consolidate(); await consolidate()
  const two = await snap()
  const expectTotals = ['0.850', '2.150', '2.000'].map((q) => money(q)).sort((a, b) => a.cmp(b))
  const gotTotals = two.orders.map((o) => new D(o.totalAmount.toString())).sort((a, b) => a.cmp(b))
  const sumMv = two.mv.reduce((s, m) => s.plus(m.quantityDelta.toString()), new D(0))
  const quotasOk = two.q.length >= 2 && two.q.filter((r) => new D(r.assigned).gt(0)).length >= 2 && two.q.every((r) => new D(r.consumed).eq(r.assigned)) && two.q.reduce((s, r) => s.plus(r.consumed), new D(0)).eq('5')
  const stable = one.orders.length === two.orders.length && one.mv.length === two.mv.length && one.level.eq(two.level)
  step(`CP3C-6 [${mode}]. Edge back: both registers EDGE_RESTORED; consolidation is exact and once (repeated twice more changes nothing): 3 orders with 1 payment and 1 receipt each (totals 76.42 + 193.29 + 179.80), 3 distinct folios, quotas consumed 3.000 + 2.000, ledger ${kg(L0)} -> ${kg(L0.minus(5))} kg with one outflow per sale totalling -5.000`,
    !!rA && !!rB && two.orders.length === 3 && two.orders.every((o) => o.payments.length === 1 && o.receipts.length === 1 && o.status === 'PAID') && new Set(two.orders.map((o) => o.receipts[0].folioText ?? o.receipts[0].id)).size === 3
      && gotTotals.every((t, i) => t.eq(expectTotals[i])) && two.mv.length === 3 && sumMv.eq('-5') && quotasOk && two.level.eq(L0.minus(5)) && stable,
    `ret=${rA?.v?.state}/${rB?.v?.state} orders=${two.orders.length} totals=${gotTotals} mv=${two.mv.length}/${sumMv} quota=${two.q.map((r) => `${r.consumed}/${r.assigned}`)} level=${two.level} stable=${stable}`)

  if (KGP) {
    const mvk = await edgeDb.catalogStockMovement.findMany({ where: { productId: KGP.id, sourceType: 'POS_SALE', sourceId: { in: perfIds } } })
    const sumk = mvk.reduce((a, m) => a.plus(m.quantityDelta), new D(0))
    const nOrders = await edgeDb.posOrder.count({ where: { id: { in: perfIds } } })
    step(`CP3C-9 [${mode}]. the 50 perf sales are consolidated once after the Edge returns (release build): 50 orders and 50 outflows totalling -2.500 kg; Edge back + both registers restored + all 50 delivered in ${recoveryMs} ms (includes the supervised return handshake, not only the pure consolidation)`,
      !!drained && nOrders === 50 && mvk.length === 50 && sumk.eq('-2.5'), `drained=${!!drained} orders=${nOrders} mv=${mvk.length}/${sumk} recoveryMs=${recoveryMs}`)
  }
  if (central) {
    const c = await central()
    step(`CP3C-7 [${mode}]. central reconnected: the three contingency sales were consolidated once at the central and the delegation consumed exactly ${c.expectedConsumed} kg (central total ${c.expectedTotal} kg), three orders, three movements`,
      c.ok === true, c.detail)
  }
  // ---- unknown commercial result: a fractional sale pushed while the Edge is unreachable blocks contingency and is resolved exactly once ----
  await resync(T2)
  const before = await level()
  await stopEdge()
  const unk = await sell(T2, [[KILO.sku, '0.100']])
  const cs = await T2.inv('edge_contingency_status'), act = await T2.inv('edge_contingency_activate', { args: sup })
  await startEdge()
  const resolved = await until(async () => { const r = await T2.inv('edge_sale_commit', { saleId: unk.saleId }); return r.v?.state === 'CONFIRMED_EDGE' ? r : null }, 90000, 3000)
  await consolidate()
  const orderN = await edgeDb.posOrder.count({ where: { id: unk.saleId } }), mvN = await edgeDb.catalogStockMovement.findMany({ where: { productId: KILO.id, sourceId: unk.saleId, sourceType: 'POS_SALE' } })
  const levelAfter = await level()
  step(`CP3C-8 [${mode}]. UNKNOWN result: register B sells 0.100 kg through the Edge while it is unreachable (PENDING_VERIFICATION); it is BLOCKED (UNKNOWN_RESULTS_PENDING), cannot start a contingency that would sell the committed weight again; when the Edge returns the SAME sale is confirmed once (one order, one outflow of 0.100, ledger ${kg(before)} -> ${kg(before.minus('0.1'))}); no quota or ledger was touched by hand`,
    unk.commit?.state === 'PENDING_VERIFICATION' && cs.v?.state === 'BLOCKED' && cs.v?.reason === 'UNKNOWN_RESULTS_PENDING' && act.v?.ok === false && !!resolved && orderN === 1 && mvN.length === 1 && new D(mvN[0].quantityDelta).eq('-0.1') && levelAfter.eq(before.minus("0.1")),
    `${unk.commit?.state} ${cs.v?.state}/${cs.v?.reason} act=${act.v?.ok} resolved=${resolved?.v?.state} orders=${orderN} mv=${mvN.length} level=${levelAfter}/${before}`)
  await resync(T1); await resync(T2) // a fresh NORMAL folio range after a contingency (the unused remainder of the old one is an explained gap)
  // CP3-D documents: the contingency sale of 0.850 kg, as paper (preview with the design its snapshot names, copy) and in history
  if (docs) await docs({ saleId: s1.saleId, folio: s1.folio })
  return { L0, extraOrders: 4 }
}

/** CP3-D documents of a fractional sale issued in contingency, read from the real register: the design its snapshot names lays out the measured line. */
export async function fractionalDocs({ mode, step, doc, saleId, folio }) {
  const pv = await doc('preview', { kind: 'SALE', id: saleId }), cp = await doc('preview', { kind: 'SALE', id: saleId, copy: true }), hs = await doc('history', { limit: 500 })
  const t = (x) => JSON.stringify(x?.v?.lines ?? x?.lines ?? [])
  const a = t(pv), b = t(cp)
  step(`CP3D-DOC [${mode}]. the fractional contingency sale (0.8500 kg x 89.90 = 76.42): its receipt preview shows the folio, the exact quantity with its unit and the amount, with no fallback notice; the reprint copy carries the same lines plus its copy mark; the history lists the sale`,
    pv.ok && cp.ok && a.includes(folio) && /0\.850 kg x 89\.90/.test(a) && a.includes('76.42') && !/no es compatible|original no esta/.test(a) && /0\.850 kg x 89\.90/.test(b) && b.includes('76.42') && b !== a && JSON.stringify(hs).includes(saleId),
    `ok=${pv.ok}/${cp.ok} folio=${a.includes(folio)} line=${/0\.850 kg x 89\.90/.test(a)} amount=${a.includes('76.42')} copyDiffers=${b !== a} history=${JSON.stringify(hs).includes(saleId)} ${a.slice(0, 200)}`)
}
