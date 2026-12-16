// POS workspace (F02-B, charge hand-off F02-C). All authority is in Rust: this file shows state and sends intents (pos_cart).
// Amounts are rendered from what Rust returned; nothing is computed here.
(() => {
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const cart = (action, args) => invoke('pos_cart', { action, args: { opId: crypto.randomUUID(), ...args } })
  const ERR = {
    NO_VALID_QUOTA: 'Sin cupo vigente para este articulo en esta caja', QUOTA_EXCEEDED: 'No hay mas unidades en el cupo de esta caja', STOCK_UNKNOWN: 'Existencias desconocidas: no se puede vender sin conexion',
    ITEM_NOT_FOUND: 'Articulo no encontrado', ITEM_INACTIVE: 'Articulo inactivo', ITEM_NOT_COMMERCIAL: 'Articulo sin datos comerciales', INVALID_QTY: 'Cantidad invalida (usa hasta tres decimales)',
    REVIEW_REQUIRED: 'El catalogo cambio: revisa y acepta los cambios', PROJECTION_INCOMPLETE: 'Catalogo no utilizable: sincroniza primero', CART_NOT_EDITABLE: 'La venta ya esta preparada o suspendida',
    CART_OWNED_BY_OTHER: 'Esta venta pertenece a otro operador', DISCOUNT_NOT_AUTHORIZED: 'No tienes permiso para dar descuentos', SUPERVISOR_REQUIRED: 'Descuento mayor al limite: requiere supervisor',
    SUPERVISOR_MUST_DIFFER: 'El supervisor debe ser otra persona', DISCOUNT_EXCEEDS_LINE: 'El descuento excede la linea', INVALID_DISCOUNT: 'Descuento invalido', CART_EMPTY: 'La venta esta vacia',
    TOTAL_MISMATCH: 'El total cambio: vuelve a revisar', PREPARATION_ONLY: 'No disponible en esta entrega', CAPABILITY_DENIED: 'Sin permiso', NO_OPERATOR: 'Inicia sesion con tu PIN',
    CART_PAID: 'La venta ya esta cobrada', EXPIRED: 'Autorizacion vencida: renueva conectandote', REVOKED: 'Dispositivo revocado',
    CODE_AMBIGUOUS: 'Ese codigo corresponde a varios articulos: elige uno de la lista', INVALID_CODE: 'Codigo no valido',
  }
  const say = (m, cls = '') => { const e = $('posmsg'); e.textContent = m; e.className = `sub ${cls}` }
  const explain = (e) => { const code = String(e?.reason ?? e).replace(/^Error: /, ''); const base = code.split(':')[0]; return ERR[base] ?? ERR[code] ?? code }
  let current = null // the cart shown
  let seq = 0

  async function run(action, args, ok, itemId) {
    try {
      const r = await cart(action, args)
      if (r?.ok === false) { say(explain(r), 'bad'); return null }
      if (ok) say(ok, 'ok')
      return r
    } catch (e) {
      // A measured item scanned or picked without a quantity: ask for it explicitly, never assume one kilogram.
      if (action === 'add' && String(e?.reason ?? e).includes('QUANTITY_REQUIRED') && window.runlyPosQty) { say(explain(e), 'warn'); captureFor(args, itemId); return null }
      say(explain(e), 'bad'); return null
    }
  }
  async function captureFor(args, itemId) {
    const item = args.code ? await window.runlyPosQty.byCode(args.code) : null
    if (item) await window.runlyPosQty.capture(item); focusScan()
  }

  function render(c) {
    current = c
    $('cartTitle').textContent = c ? `Venta ${c.cartId.slice(-6)}` : 'Sin venta'
    const st = $('cartState'); st.textContent = c ? ({ DRAFT: 'Borrador', SUSPENDED: 'Suspendida', READY_FOR_PAYMENT: 'Lista para cobro', CANCELLED: 'Cancelada', PAID: 'Cobrada' }[c.state] ?? c.state) : ''; st.className = `pill ${c?.state === 'READY_FOR_PAYMENT' ? 'ok' : ''}`
    const ul = $('lines'); ul.textContent = ''
    const editable = c?.state === 'DRAFT' && !(c.review?.length)
    for (const l of c?.lines ?? []) {
      const li = document.createElement('li'); li.dataset.line = l.lineId
      const name = document.createElement('span'); name.className = 'line-name'
      name.textContent = `${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ''}`
      const meta = document.createElement('small'); meta.className = 'sub'
      meta.textContent = ` ${l.sku} · ${l.unitPrice}${l.discount?.amount && l.discount.amount !== '0' && l.discount.amount !== '0.00' ? ` · desc. -${l.discount.amount}` : ''}${l.pricing?.appliedRuleIds?.length ? ` · promo (${l.ruleDiscount})` : ''}`
      name.append(meta)
      const unit = window.runlyPosQty?.UNIT[l.unit]; const measured = unit && l.unit !== 'PIECE'
      const qty = document.createElement('input'); qty.className = 'qty'; qty.type = measured ? 'text' : 'number'; if (measured) qty.inputMode = 'decimal'; else { qty.min = '0'; qty.step = '1' } qty.value = l.qtyText ?? l.qty; qty.disabled = !editable; qty.setAttribute('aria-label', `Cantidad de ${l.name}${measured ? ` en ${unit.name}s` : ''}`)
      qty.onchange = async () => { const r = await run('setQty', { cartId: c.cartId, lineId: l.lineId, qty: String(qty.value).trim().replace(',', '.') }); if (r) render(r); else await reload(); focusScan() }
      if (measured) { const u = document.createElement('small'); u.className = 'sub'; u.textContent = `${unit.short}${l.qtySource?.kind === 'SCALE' ? (l.qtySource.simulated ? ' (bascula simulada)' : ' (bascula)') : l.qtySource?.kind === 'MIXED' ? ' (mixto)' : ''}`; name.append(u) }
      const tot = document.createElement('strong'); tot.textContent = l.totalAmount
      const disc = document.createElement('button'); disc.type = 'button'; disc.className = 'secondary'; disc.textContent = '%'; disc.title = 'Descuento'; disc.disabled = !editable
      disc.onclick = () => discount(l)
      const del = document.createElement('button'); del.type = 'button'; del.className = 'secondary'; del.textContent = '×'; del.title = 'Quitar'; del.setAttribute('aria-label', `Quitar ${l.name}`); del.disabled = !editable
      del.onclick = async () => { const r = await run('setQty', { cartId: c.cartId, lineId: l.lineId, qty: 0 }); if (r) render(r); focusScan() }
      li.append(name, qty, tot, disc, del); ul.append(li)
    }
    const t = c?.totals
    $('sums').textContent = t ? `Subtotal ${t.netBase} · Impuestos ${t.taxAmount} · ${t.lineCount} linea(s)${c.currency ? ` · ${c.currency}` : ''}` : ''
    $('total').textContent = t?.totalAmount ?? '0.00'
    const rv = $('review'); const reasons = c?.review ?? []
    rv.hidden = !reasons.length; $('accept').hidden = !reasons.length
    rv.textContent = reasons.length ? `Cambios que requieren revision: ${reasons.map((r) => r.reason).join(', ')}. Los importes no se han modificado hasta que los aceptes.` : ''
    $('prepare').disabled = !c || c.state !== 'DRAFT' || !c.lines.length || reasons.length > 0
    $('suspend').disabled = !c || !['DRAFT', 'READY_FOR_PAYMENT'].includes(c.state)
    $('cancelCart').disabled = !c || ['CANCELLED', 'PAID'].includes(c.state)
    $('charge').disabled = c?.state !== 'READY_FOR_PAYMENT'
  }

  async function reload() { if (current) { const r = await run('get', { cartId: current.cartId }); if (r) render(r) } }
  async function ensureCart() { if (current && current.state === 'DRAFT') return current; const r = await run('create', {}); if (r) render(r); return r }
  const focusScan = () => { const a = document.activeElement; if (!a || a === document.body || a.id === 'scan' || a.classList?.contains('pick') || a.tagName === 'BUTTON') $('scan').focus() }

  // F03-A: the add in flight. F8 pressed right after a scan used to be ignored while the add was still rendering.
  let adding = Promise.resolve()
  function addCode(code, itemId) {
    const job = (async () => {
      const c = await ensureCart(); if (!c) return
      const r = await run('add', { cartId: c.cartId, ...(itemId ? { itemId } : { code }) }, null, itemId)
      if (r) { render(r); $('scan').value = ''; $('found').textContent = ''; say(`Agregado: ${r.lines.at(-1)?.name ?? ''}`.trim(), 'ok') }
      return r
    })()
    adding = job.catch(() => null)
    return job
  }
  /** F8: waits for a scan still being added, then prepares; never fails silently. */
  async function prepareKey() {
    await adding
    if (!$('prepare').disabled) return $('prepare').click()
    const c = current
    say(!c || !c.lines?.length ? 'Agrega al menos un producto antes de cobrar (F8).' : c.review?.length ? 'Acepta los cambios pendientes antes de cobrar.' : 'Esta venta no se puede cobrar en su estado actual.', 'bad')
  }

  async function search(q) {
    const my = ++seq
    const res = await invoke('local_catalog_search', { query: q, limit: 12 }).catch((e) => ({ ok: false, reason: e }))
    if (my !== seq) return // a newer keystroke superseded this answer
    const ul = $('found'); ul.textContent = ''
    if (res?.ok === false) return say(explain(res), 'bad')
    for (const it of res.items ?? []) {
      const li = document.createElement('li'); li.className = 'pick'; li.tabIndex = 0; li.setAttribute('role', 'option')
      const n = document.createElement('span'); n.className = 'line-name'; n.textContent = `${it.name}${it.variantLabel ? ` (${it.variantLabel})` : ''}`
      const m = document.createElement('small'); m.className = 'sub'; m.textContent = ` ${it.sku}`; n.append(m)
      const p = document.createElement('strong'); p.textContent = `${it.price ?? (it.priceMinor / 100).toFixed(2)}${it.active === false ? ' INACTIVO' : ''}`
      li.append(n, p)
      const pick = () => (window.runlyPosQty?.isMeasured(it) ? window.runlyPosQty.capture(it) : addCode(null, it.id)).then(focusScan)
      li.onclick = pick; li.onkeydown = (e) => { if (e.key === 'Enter') pick(); if (e.key === 'ArrowDown') li.nextElementSibling?.focus(); if (e.key === 'ArrowUp') (li.previousElementSibling ?? $('scan')).focus() }
      ul.append(li)
    }
    if (!(res.items ?? []).length) say('Sin resultados', 'warn')
  }

  async function discount(l) {
    const v = await ask(`Descuento % para ${l.name}`)
    if (v == null) return focusScan()
    const approverNeeded = Number(v) > 10
    let approver
    if (approverNeeded) { const u = await ask('ID de supervisor'); const p = u && await ask('PIN del supervisor', true); if (u && p) approver = { userId: u, pin: p } }
    const r = await run('discount', { cartId: current.cartId, lineId: l.lineId, kind: Number(v) === 0 ? 'NONE' : 'PERCENT', value: Number(v).toFixed(4), approver }, 'Descuento aplicado')
    if (r) render(r); focusScan()
  }
  // Tiny non-native input row, reused for discount and supervisor approval.
  function ask(label, secret = false) {
    return new Promise((resolve) => {
      const row = document.createElement('div'); row.className = 'row'; row.dataset.scanSensitive = '1' // a read never answers an approval prompt
      const i = document.createElement('input'); i.type = secret ? 'password' : 'text'; i.setAttribute('aria-label', label); i.placeholder = label
      const ok = document.createElement('button'); ok.type = 'button'; ok.textContent = 'Aceptar'
      const no = document.createElement('button'); no.type = 'button'; no.className = 'secondary'; no.textContent = 'Cancelar'
      const done = (v) => { row.remove(); resolve(v) }
      ok.onclick = () => done(i.value); no.onclick = () => done(null); i.onkeydown = (e) => { if (e.key === 'Enter') done(i.value); if (e.key === 'Escape') done(null) }
      row.append(i, ok, no); $('lines').after(row); i.focus()
    })
  }

  async function renderHeld() {
    const r = await run('list', { states: ['SUSPENDED'] }); const ul = $('held'); ul.textContent = ''
    for (const h of r?.carts ?? []) {
      const li = document.createElement('li'); li.className = 'pick'; li.tabIndex = 0
      li.textContent = `Venta ${h.cartId.slice(-6)} · ${h.lineCount} linea(s) · ${h.total}${h.reservationReleased ? ' · reserva liberada' : ''}`
      const go = async () => { const x = await run('resume', { cartId: h.cartId }); if (x) { render(x); renderHeld() } }
      li.onclick = go; li.onkeydown = (e) => { if (e.key === 'Enter') go() }
      ul.append(li)
    }
  }

  // Typing searches after a short pause. Enter (a person) and every reader burst go through the Scan Engine (scan.js): the
  // sale context below receives them one at a time, in order; a reader's characters never trigger the per-key search.
  let pending = null
  $('scan').addEventListener('input', () => { clearTimeout(pending); const q = $('scan').value.trim(); if (q.length >= 2) pending = setTimeout(() => search(q), 110); else { $('found').textContent = ''; seq++ } })
  $('scan').addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') $('found').firstElementChild?.focus() })

  /** F04-C sale consumer: exact code first (Rust decides: SKU, barcode, ambiguity, inactive); a repeated read raises the
   *  same line. A read never touches stock, money or folios: only the cart; the sale still needs its commercial authority. */
  async function onScan(ev) {
    clearTimeout(pending); seq++; $('found').textContent = ''
    const job = (async () => {
      const before = new Map((current?.lines ?? []).map((l) => [l.lineId, l.qty]))
      const c = await ensureCart(); if (!c) return { status: 'REJECTED', message: 'No se pudo abrir la venta' }
      let r
      try { r = await cart('add', { cartId: c.cartId, code: ev.value }) } catch (e) { r = { ok: false, reason: String(e?.reason ?? e).replace(/^Error: /, '') } }
      if (r?.ok !== false) {
        render(r); $('scan').value = ''
        const l = r.lines.find((x) => (before.get(x.lineId) ?? 0) < x.qty) ?? r.lines.at(-1)
        say(`Agregado: ${l?.name ?? ''}${l?.qty > 1 ? ` (cantidad ${l.qty})` : ''}`, 'ok')
        return { status: 'ADDED' }
      }
      const code = String(r.reason).split(':')[0]
      if (code === 'QUANTITY_REQUIRED' && window.runlyPosQty) { say(ERR.QUANTITY_REQUIRED, 'warn'); const item = await window.runlyPosQty.byCode(ev.value); if (item) { await window.runlyPosQty.capture(item); $('scan').value = '' } return { status: 'ADDED', silent: true } }
      if (code === 'ITEM_NOT_FOUND' || code === 'CODE_AMBIGUOUS') {
        $('scan').value = ev.value; await search(ev.value)
        const message = code === 'CODE_AMBIGUOUS' ? ERR.CODE_AMBIGUOUS : ev.origin === 'MANUAL' ? 'Sin coincidencia exacta: elige de la lista' : `Codigo desconocido: ${ev.value}`
        say(message, 'bad'); return { status: 'UNKNOWN', message, silent: true }
      }
      const message = explain(r); say(message, 'bad'); return { status: 'REJECTED', message, silent: true }
    })()
    adding = job.catch(() => null)
    return job
  }
  const acquireSale = () => window.runlyScan?.engine.acquire({ id: 'pos.sale', kind: 'ADD_PRODUCT', consumer: 'runly.pos', input: $('scan'), blocked: window.runlyScan.sensitive, normalize: { trim: true }, onScan })
  $('newCart').onclick = async () => { current = null; const r = await run('create', {}); if (r) render(r); focusScan() }
  $('suspend').onclick = async () => { const r = await run('suspend', { cartId: current.cartId }, 'Venta suspendida'); if (r) { render(null); current = null; renderHeld() } focusScan() }
  $('cancelCart').onclick = async () => { const r = await run('cancel', { cartId: current.cartId }, 'Venta cancelada: reservas liberadas'); if (r) { render(null); current = null } focusScan() }
  $('accept').onclick = async () => { const r = await run('accept', { cartId: current.cartId }, 'Cambios aceptados'); if (r) render(r); focusScan() }
  $('prepare').onclick = async () => {
    const r = await run('prepare', { cartId: current.cartId, expectedTotal: $('total').textContent }, 'Venta lista para cobro')
    if (r) { render(r); window.runlyTill?.charge(r) } else await reload()
  }
  addEventListener('keydown', (e) => {
    if (window.runlyTill?.busy()) return // the charge panel owns the keyboard while open
    if (e.key === 'F2') { e.preventDefault(); $('scan').focus(); $('scan').select() }
    if (e.key === 'F4' && !$('suspend').disabled) { e.preventDefault(); $('suspend').click() }
    if (e.key === 'F8') { e.preventDefault(); prepareKey() }
    if (e.key === 'Escape' && document.activeElement === $('scan')) { $('scan').value = ''; $('found').textContent = '' }
  })

  window.runlyRefreshed.push(async (s) => {
    if (s.operator && s.appId === 'runly.pos') acquireSale() // after scan.js reset the contexts for this identity; same id = no duplicate
    const pj = (await invoke('sync_status').catch(() => null))?.status?.projection
    const pill = $('catpill')
    if (!pj) { pill.textContent = 'Catalogo: pendiente de descarga'; pill.className = 'pill warn' }
    else if (pj.state === 'COMPLETE') { pill.textContent = `Catalogo: ${new Date(pj.completedAt).toLocaleDateString('es-MX')}`; pill.className = 'pill ok' }
    else { pill.textContent = pj.state === 'DOWNLOADING' ? 'Catalogo: en descarga' : 'Catalogo: invalidado'; pill.className = 'pill bad' }
    if (s.operator && !current) { const open = await cart('list', { states: ['DRAFT'] }).catch(() => null); const mine = open?.carts?.find((x) => x.operatorId === s.operator); if (mine) { const r = await run('get', { cartId: mine.cartId }); if (r) render(r) } renderHeld() }
    if (!s.operator) { current = null; render(null) }
  })
  render(null)
  window.runlyPos = { cart, render, run, ask, say, explain, focusScan, ERR, ensureCart, get current() { return current }, clear() { current = null; render(null) } }
})()
