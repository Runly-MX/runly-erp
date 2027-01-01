// POS workspace (F02-B, charge hand-off F02-C). All authority is in Rust: this file shows state and sends intents (pos_cart).
// Amounts are rendered from what Rust returned; nothing is computed here.
(() => {
  const { money: fmt, day: fmtDay } = window.RunlyPosUI
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const cart = (action, args) => invoke('pos_cart', { action, args: { opId: crypto.randomUUID(), ...args } })
  const ERR = {
    NO_VALID_QUOTA: 'Sin cupo vigente para este artículo en esta caja', QUOTA_EXCEEDED: 'No hay más unidades en el cupo de esta caja', STOCK_UNKNOWN: 'Existencias desconocidas: no se puede vender sin conexión',
    ITEM_NOT_FOUND: 'Artículo no encontrado', ITEM_INACTIVE: 'Artículo inactivo', ITEM_NOT_COMMERCIAL: 'Artículo sin datos comerciales', INVALID_QTY: 'Cantidad inválida (usa hasta tres decimales)',
    REVIEW_REQUIRED: 'El catálogo cambió: revisa y acepta los cambios', PROJECTION_INCOMPLETE: 'Catálogo no utilizable: sincroniza primero', CART_NOT_EDITABLE: 'La venta ya está preparada o suspendida',
    CHARGE_IN_PROGRESS: 'Hay un cobro en curso sobre esta venta', CART_OWNED_BY_OTHER: 'Esta venta pertenece a otro operador', DISCOUNT_NOT_AUTHORIZED: 'No tienes permiso para dar descuentos', SUPERVISOR_REQUIRED: 'Descuento mayor al limite: requiere supervisor',
    SUPERVISOR_MUST_DIFFER: 'El supervisor debe ser otra persona', DISCOUNT_EXCEEDS_LINE: 'El descuento excede la línea', INVALID_DISCOUNT: 'Descuento inválido', CART_EMPTY: 'La venta está vacía',
    TOTAL_MISMATCH: 'El total cambió: vuelve a revisar', PREPARATION_ONLY: 'No disponible en esta entrega', CAPABILITY_DENIED: 'Sin permiso', NO_OPERATOR: 'Inicia sesión con tu PIN',
    CART_PAID: 'La venta ya está cobrada', EXPIRED: 'Autorización vencida: renueva conectandote', REVOKED: 'Dispositivo revocado',
    // AirFlow closure: credit, points and transfers, decided by the central instance (the register only records its answer).
    EDGE_ONLINE_ONLY: 'Crédito, puntos y transferencias solo se cobran con conexión a la instancia central (no con el Edge)', INSTANCE_URL_MISSING: 'La caja no conoce la dirección de su instancia: vincúlala o sincroniza una vez',
    UNREACHABLE: 'Sin conexión con la instancia: cobra con otro método', TENDER_EXCEEDS_DUE: 'El importe excede lo que falta por cobrar', CREDIT_NOT_ENABLED: 'El cliente no tiene crédito habilitado',
    CREDIT_LIMIT_EXCEEDED: 'La venta excede el límite de crédito del cliente', CREDIT_OVERDUE: 'El cliente tiene saldo vencido: cobra su abono antes de vender a crédito', INSUFFICIENT_POINTS: 'El cliente no tiene puntos suficientes',
    LOYALTY_DISABLED: 'El cliente no participa en puntos', METHOD_DISABLED: 'La empresa no tiene activo este método de pago', CUSTOMER_CHANGED: 'El cliente de la venta cambió: quita la autorización y pídela de nuevo',
    REFUND_AT_INSTANCE: 'Esta venta se pagó con crédito, puntos o transferencia: la devolución se hace en la instancia', IDEMPOTENCY_CONFLICT: 'Este cobro ya tiene otra autorización con otros datos', TENDER_CONFLICT: 'Este pago ya se registró con otros datos',
    CODE_AMBIGUOUS: 'Ese código corresponde a varios artículos: elige uno de la lista', CUSTOMER_NOT_FOUND: 'Ese cliente ya no está en la lista de la tienda: sincroniza', CUSTOMERS_NOT_ENABLED: 'La tienda no tiene clientes para esta caja', INVALID_CODE: 'Código no válido',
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

  const { h, icon, monogram } = window.RunlyPosUI
  const nonZero = (a) => a && !/^0(\.0+)?$/.test(String(a))
  $('saleHead').onclick = () => $('saleHead').toggleAttribute('data-full')
  let selLine = null // line whose actions are open (AirFlow: one selected line, arrows move it)
  function render(c) {
    if (c?.cartId !== current?.cartId) window.runlyPosQty?.close()
    current = c
    $('cartTitle').textContent = c ? (c.customer?.name ?? 'Público en general') : 'Sin venta' // the customer leads, never the internal cart id
    $('saleHead').title = $('cartTitle').textContent // full name on hover; a tap shows it whole when a narrow panel cuts it
    window.runlyCustomer?.update(c)
    const st = $('cartState'); st.textContent = c ? ({ DRAFT: 'En captura', SUSPENDED: 'Suspendida', READY_FOR_PAYMENT: 'Lista para cobro', CANCELLED: 'Cancelada', PAID: 'Cobrada' }[c.state] ?? c.state) : 'Sin productos'; st.className = c?.state === 'READY_FOR_PAYMENT' ? 'ok' : ''
    const ul = $('lines'); ul.textContent = ''
    const editable = c?.state === 'DRAFT' && !(c.review?.length)
    if (!c?.lines?.some((l) => l.lineId === selLine)) selLine = null
    for (const l of c?.lines ?? []) {
      const unit = window.runlyPosQty?.UNIT[l.unit]; const measured = unit && l.unit !== 'PIECE'
      const sel = editable && selLine === l.lineId
      // discount.amount is the whole line discount (promotion first, then the manual part): show each part once.
      const manual = (Math.round(Number(l.discount?.amount ?? 0) * 100) - Math.round(Number(l.ruleDiscount ?? 0) * 100)) / 100
      const saved = [manual > 0 ? `Descuento${l.discount.type === 'PERCENT' && l.discount.value ? ` ${Number(l.discount.value)} %` : ''}, ahorra $${fmt(manual.toFixed(2))}` : null, l.pricing?.appliedRuleIds?.length && nonZero(l.ruleDiscount) ? `${window.runlyAirflow?.ruleName?.(l.pricing.appliedRuleIds) ?? 'Promoción'}, ahorra $${fmt(l.ruleDiscount)}` : null].filter(Boolean).join(' · ')
      const source = measured ? `${l.qtySource?.kind === 'SCALE' ? (l.qtySource.simulated ? ' (báscula simulada)' : ' (báscula)') : l.qtySource?.kind === 'MIXED' ? ' (mixto)' : ''}` : ''
      const qtyText = `${l.qtyText ?? l.qty}${measured ? ` ${unit.short}` : ''}${source}`
      const main = h('button.line-main', { type: 'button', attrs: { 'aria-expanded': String(sel) }, onclick: () => { selLine = sel ? null : l.lineId; render(current) } },
        window.runlyAirflow?.lineArt?.(l) ?? monogram(l.name, l.categoryName), h('span.line-name', {}, `${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ''}`, h('small', {}, l.sku ?? '')),
        // A discounted line shows what it would have cost, struck through (prototype).
        h('span.line-qty', {}, qtyText), h('span.line-unit', {}, fmt(l.unitPrice)), h('span.line-net', {}, fmt(l.totalAmount), nonZero(l.discount?.amount) ? h('s.line-was', {}, `$${fmt(((Math.round(Number(l.totalAmount) * 100) + Math.round(Number(l.discount.amount) * 100)) / 100).toFixed(2))}`) : null),
        l.quote ? h('span.line-note', {}, icon('file-text', 15), `Cotización ${l.quote.number}: precio fijo${nonZero(l.quote.discountAmount) ? `, ahorra $${fmt(l.quote.discountAmount)}` : ''}`) : saved ? h('span.line-note', {}, icon('badge-percent', 15), saved) : null)
      const li = h('li.line', { dataset: { line: l.lineId, ...(sel ? { sel: '' } : {}) } }, main)
      if (sel && l.quote) li.append(h('div.line-acts', {}, h('span.sub', {}, 'Línea de cotización: cantidad y precio no se modifican. Para cambiarla, cancela la venta y actualiza la cotización.')))
      else if (sel) {
        const setQty = async (q) => { const r = await run('setQty', { cartId: c.cartId, lineId: l.lineId, qty: q }); if (r) render(r); else await reload(); focusScan() }
        const qty = h('input.qty', { type: measured ? 'text' : 'number', value: l.qtyText ?? l.qty, attrs: { 'aria-label': `Cantidad de ${l.name}${measured ? ` en ${unit.name}s` : ''}` } })
        if (measured) qty.inputMode = 'decimal'; else { qty.min = '0'; qty.step = '1' }
        qty.onchange = () => setQty(String(qty.value).trim().replace(',', '.'))
        const stepper = measured ? h('span.stepper', {}, qty) : h('span.stepper', {},
          h('button.iconbtn', { type: 'button', title: 'Restar uno', attrs: { 'aria-label': 'Restar uno' }, onclick: () => setQty(String(Math.max(0, Number(l.qty) - 1))) }, icon('minus')), qty,
          h('button.iconbtn', { type: 'button', title: 'Sumar uno', attrs: { 'aria-label': 'Sumar uno' }, onclick: () => setQty(String(Number(l.qty) + 1)) }, icon('plus')))
        li.append(h('div.line-acts', {}, stepper,
          h('button.btn.btn-soft.btn-sm', { type: 'button', title: 'Descuento', onclick: () => discount(l) }, icon('badge-percent'), h('span', {}, 'Descuento')),
          h('button.iconbtn.danger', { type: 'button', title: 'Quitar', attrs: { 'aria-label': `Quitar ${l.name}` }, onclick: () => setQty(0) }, icon('trash'))))
      }
      ul.append(li)
    }
    const t = c?.totals
    $('sums').replaceChildren(...(t ? [h('span', {}, nonZero(t.taxAmount) ? 'Impuestos incluidos' : 'Subtotal'), h('span', {}, `$${fmt(nonZero(t.taxAmount) ? t.taxAmount : t.netBase)}`)] : []))
    $('countText').textContent = t?.lineCount ? `${t.lineCount} ${t.lineCount === 1 ? 'producto' : 'productos'}${c.currency ? ` · ${c.currency}` : ''}` : 'Sin productos'
    $('total').textContent = fmt(t?.totalAmount ?? '0.00'); $('total').dataset.amount = t?.totalAmount ?? '0.00'
    const rv = $('review'); const reasons = c?.review ?? []
    rv.hidden = !reasons.length; $('accept').hidden = !reasons.length
    rv.textContent = reasons.length ? `Cambios que requieren revisión: ${reasons.map((r) => r.reason).join(', ')}. Los importes no se han modificado hasta que los aceptes.` : ''
    $('prepare').disabled = !c || c.state !== 'DRAFT' || !c.lines.length || reasons.length > 0
    $('suspend').disabled = !c || !['DRAFT', 'READY_FOR_PAYMENT'].includes(c.state)
    $('cancelCart').disabled = !c || ['CANCELLED', 'PAID'].includes(c.state)
    $('charge').disabled = c?.state !== 'READY_FOR_PAYMENT'
    $('charge').hidden = $('charge').disabled; $('prepare').hidden = !$('charge').hidden // one "Cobrar": prepare first, or open the prepared one
    window.runlyAirflow?.cartChanged(c)
  }
  /** Counter keys on the selected line (arrows, + and -, Delete). Quantities always go through Rust (setQty). */
  function lineKey(e) {
    const c = current; if (!c || c.state !== 'DRAFT' || c.review?.length || !c.lines.length) return false
    const a = document.activeElement; if (a && ((a.tagName === 'INPUT' && a.value) || a.closest?.('#found, #tillbar, #chargebox, dialog, [data-scan-sensitive]'))) return false
    const i = c.lines.findIndex((l) => l.lineId === selLine)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { selLine = c.lines[(i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + c.lines.length) % c.lines.length].lineId; render(c); $('lines').querySelector('[data-sel]')?.scrollIntoView({ block: 'nearest' }); return true }
    if (i < 0) return false
    const l = c.lines[i], measured = l.unit && l.unit !== 'PIECE'
    const set = (q) => run('setQty', { cartId: c.cartId, lineId: l.lineId, qty: q }).then((r) => { if (r) render(r) })
    if ((e.key === '+' || e.key === '-') && !measured) { set(String(Math.max(0, Number(l.qty) + (e.key === '+' ? 1 : -1)))); return true }
    if (e.key === 'Delete') { set(0); return true }
    return false
  }

  async function reload() { if (current) { const r = await run('get', { cartId: current.cartId }); if (r) render(r) } }
  async function ensureCart() { if (current && current.state === 'DRAFT') return current; const r = await run('create', {}); if (r) render(r); return r }
  // On touch the search field takes the focus by itself (so a reader always types into the sale) without opening the keyboard: only a tap on it does.
  const touch = matchMedia('(pointer: coarse)').matches, quiet = () => { if (touch) $('scan').inputMode = 'none' }
  quiet(); $('scan').addEventListener('pointerdown', () => { $('scan').inputMode = 'search' }); $('scan').addEventListener('blur', quiet)
  const focusScan = () => { quiet(); const a = document.activeElement; if (!a || a === document.body || a.id === 'scan' || a.classList?.contains('pick') || a.tagName === 'BUTTON') $('scan').focus() }

  // F03-A: the add in flight. F8 pressed right after a scan used to be ignored while the add was still rendering.
  // Acceptance 2026-12-19: every add (tile, pick, read) runs in ONE chain, so two adds never race to create two carts.
  let adding = Promise.resolve()
  let preparing = false // a read arriving while the sale is being prepared is refused (like during the charge), never put in a new cart
  function addCode(code, itemId) {
    const asked = $('scan').value // only the search that led here is cleared, never a read typed meanwhile
    const job = adding.then(async () => {
      const c = await ensureCart(); if (!c) return
      const r = await run('add', { cartId: c.cartId, ...(itemId ? { itemId } : { code }) }, null, itemId)
      if (r) { render(r); if ($('scan').value === asked) $('scan').value = ''; $('found').textContent = ''; say(`Agregado: ${r.lines.at(-1)?.name ?? ''}`.trim(), 'ok') }
      return r
    })
    adding = job.catch(() => null)
    return job
  }
  /** Every read submitted before this moment (even one still queued in the Scan Engine) and every add has reached the cart. */
  const settled = async () => { await window.runlyScan?.engine?.idle?.(); await adding }
  /** F8 and F9: waits for the reads and adds before it, then prepares; never fails silently. */
  async function prepareKey() {
    await settled()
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
    const found = (it) => ({ itemId: it.id, name: it.name, categoryName: it.categoryName })
    window.runlyAirflow?.seen?.(res.items ?? [], () => { if (my === seq) [...ul.children].forEach((li, i) => li.firstElementChild.replaceWith(window.runlyAirflow.lineArt(found(res.items[i])))) })
    for (const it of res.items ?? []) {
      const unit = window.runlyPosQty?.UNIT[it.quantityUnit]
      const li = h('li.pick', { tabIndex: 0, attrs: { role: 'option' }, dataset: it.active === false ? { out: '' } : {} },
        window.runlyAirflow?.lineArt?.(found(it)) ?? monogram(it.name, it.categoryName),
        h('span.line-name', {}, `${it.name}${it.variantLabel ? ` (${it.variantLabel})` : ''}`, h('small', {}, [it.sku, it.barcode].filter(Boolean).join(' · '))),
        h('small', {}, it.active === false ? 'Inactivo' : unit && it.quantityUnit !== 'PIECE' ? `Por ${unit.name}` : it.categoryName ?? ''),
        h('strong', {}, `$${fmt(it.price ?? (it.priceMinor / 100).toFixed(2))}${it.active === false ? ' INACTIVO' : ''}`))
      const pick = () => (window.runlyPosQty?.isMeasured(it) ? window.runlyPosQty.capture(it) : addCode(null, it.id)).then(focusScan)
      li.onclick = pick; li.onkeydown = (e) => { if (e.key === 'Enter') pick(); if (e.key === 'ArrowDown') li.nextElementSibling?.focus(); if (e.key === 'ArrowUp') (li.previousElementSibling ?? $('scan')).focus() }
      ul.append(li)
    }
    if (!(res.items ?? []).length) say('Sin resultados', 'warn')
  }

  /** Percent off one line. Over 10 % another person authorizes it, by name and PIN. */
  async function discount(l) {
    const F = window.runlyForms, at = $('lines').parentElement
    const v = await ask(`Descuento % para ${l.name}`)
    if (v == null) return focusScan()
    if (!/^\d{1,3}(\.\d+)?$/.test(v) || Number(v) > 100) { say('Escribe un porcentaje entre 0 y 100', 'bad'); return focusScan() }
    const approver = Number(v) > 10 ? await F.supervisor('discount.apply', { into: at }) : undefined
    if (approver === null) return focusScan()
    const r = await run('discount', { cartId: current.cartId, lineId: l.lineId, kind: Number(v) === 0 ? 'NONE' : 'PERCENT', value: Number(v).toFixed(4), approver }, 'Descuento aplicado')
    if (r) render(r); focusScan()
  }
  /** One question under the cart lines (percent, weight or length). */
  const ask = (label) => window.runlyForms.text(label, { into: $('lines').parentElement })

  async function renderHeld() {
    const r = await run('list', { states: ['SUSPENDED'] }); const ul = $('held'); ul.textContent = ''
    for (const h of r?.carts ?? []) {
      const li = document.createElement('li'); li.className = 'pick'; li.tabIndex = 0
      li.textContent = `Venta ${h.cartId.slice(-6)} · ${h.lineCount} ${Number(h.lineCount) === 1 ? 'producto' : 'productos'} · ${h.total}${h.reservationReleased ? ' · reserva liberada' : ''}`
      const go = async () => { const x = await run('resume', { cartId: h.cartId }); if (x) { render(x); renderHeld() } }
      li.onclick = go; li.onkeydown = (e) => { if (e.key === 'Enter') go() }
      ul.append(li)
    }
    const n = r?.carts?.length ?? 0
    $('heldBox').hidden = !n; $('heldBtn').hidden = !n
    $('heldBtn').replaceChildren(icon('clock', 18), h('span', {}, String(n))); $('heldBtn').title = `${n} ${n === 1 ? 'venta' : 'ventas'} en espera`; $('heldBtn').setAttribute('aria-label', $('heldBtn').title)
  }
  $('heldBtn').onclick = () => { $('heldBox').scrollIntoView({ block: 'nearest' }); $('held').firstElementChild?.focus() }

  // Typing searches after a short pause. Enter (a person) and every reader burst go through the Scan Engine (scan.js): the
  // sale context below receives them one at a time, in order; a reader's characters never trigger the per-key search.
  let pending = null
  $('scan').addEventListener('input', () => { clearTimeout(pending); const q = $('scan').value.trim(); if (q.length >= 2) pending = setTimeout(() => search(q), 110); else { $('found').textContent = ''; seq++ } })
  $('scan').addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') $('found').firstElementChild?.focus() })

  /** F04-C sale consumer: exact code first (Rust decides: SKU, barcode, ambiguity, inactive); a repeated read raises the
   *  same line. A read never touches stock, money or folios: only the cart; the sale still needs its commercial authority. */
  // Only an unknown code is written back to the field. Any other text there is the NEXT read: when the same product is read
  // twice it is identical, and clearing it by comparing values lost that piece on a slow computer.
  let unknown = null
  const clearUnknown = (v) => { if (unknown === v && $('scan').value === v) $('scan').value = ''; unknown = null }
  async function onScan(ev) {
    clearTimeout(pending); seq++; $('found').textContent = ''
    const job = adding.then(async () => {
      const before = new Map((current?.lines ?? []).map((l) => [l.lineId, l.qty]))
      const c = await ensureCart(); if (!c) return { status: 'REJECTED', message: 'No se pudo abrir la venta' }
      let r
      try { r = await cart('add', { cartId: c.cartId, code: ev.value }) } catch (e) { r = { ok: false, reason: String(e?.reason ?? e).replace(/^Error: /, '') } }
      if (r?.ok !== false) {
        // keyboard.js already cleared the field at Enter; clearing it now would erase the NEXT read being typed (acceptance C7).
        render(r); clearUnknown(ev.value)
        const l = r.lines.find((x) => (before.get(x.lineId) ?? 0) < x.qty) ?? r.lines.at(-1)
        say(`Agregado: ${l?.name ?? ''}${l?.qty > 1 ? ` (cantidad ${l.qty})` : ''}`, 'ok')
        return { status: 'ADDED' }
      }
      const code = String(r.reason).split(':')[0]
      if (code === 'QUANTITY_REQUIRED' && window.runlyPosQty) { say(ERR.QUANTITY_REQUIRED, 'warn'); const item = await window.runlyPosQty.byCode(ev.value); if (item) { await window.runlyPosQty.capture(item); clearUnknown(ev.value) } return { status: 'ADDED', silent: true } }
      if (code === 'ITEM_NOT_FOUND' || code === 'CODE_AMBIGUOUS') {
        $('scan').value = unknown = ev.value; await search(ev.value)
        const message = code === 'CODE_AMBIGUOUS' ? ERR.CODE_AMBIGUOUS : ev.origin === 'MANUAL' ? 'Sin coincidencia exacta: elige de la lista' : `Código desconocido: ${ev.value}`
        say(message, 'bad'); return { status: 'UNKNOWN', message, silent: true }
      }
      const message = explain(r); say(message, 'bad'); return { status: 'REJECTED', message, silent: true }
    })
    adding = job.catch(() => null)
    return job
  }
  const acquireSale = () => window.runlyScan?.engine.acquire({ id: 'pos.sale', kind: 'ADD_PRODUCT', consumer: 'runly.pos', input: $('scan'), blocked: window.runlyScan.sensitive, normalize: { trim: true }, onScan })
  $('newCart').onclick = async () => { current = null; const r = await run('create', {}); if (r) render(r); focusScan() }
  $('suspend').onclick = async () => { const r = await run('suspend', { cartId: current.cartId }, 'Venta suspendida'); if (r) { render(null); current = null; renderHeld() } focusScan() }
  const cancelSale = async () => { const r = await run('cancel', { cartId: current.cartId }, 'Venta cancelada. Los productos quedaron disponibles.'); if (r) { render(null); current = null } focusScan() }
  // One tap must not throw away a sale already captured; an empty one goes without asking.
  $('cancelCart').onclick = () => { const n = current?.lines?.length ?? 0; if (!n) return cancelSale(); window.runlyAccount.dialog({ ic: 'trash', title: '¿Cancelar esta venta?', text: `Se quitan ${n === 1 ? 'su producto' : `sus ${n} productos`}. No se cobra nada.`, action: 'Sí, cancelar', keep: 'Seguir vendiendo', body: [], submit: cancelSale }) }
  $('accept').onclick = async () => { const r = await run('accept', { cartId: current.cartId }, 'Cambios aceptados'); if (r) render(r); focusScan() }
  $('prepare').onclick = async () => {
    await settled() // the mouse "Cobrar" and F9 wait for the reads like F8
    if (preparing || !current || current.state !== 'DRAFT' || !current.lines?.length) return
    preparing = true
    const blocked0 = window.runlyScan?.engine?.stats?.().blocked ?? 0
    try {
      const r = await run('prepare', { cartId: current.cartId, expectedTotal: $('total').dataset.amount }) // the charge screen says it
      if (r) { render(r); await window.runlyTill?.charge(r) } else await reload() // awaited: no gap between preparing and charging
    } finally { preparing = false }
    // A read refused while preparing must stay visible: the success message would hide the scanner's refusal.
    if ((window.runlyScan?.engine?.stats?.().blocked ?? 0) > blocked0) say('Lectura rechazada: llegó mientras se preparaba el cobro. Vuelve a escanearla al terminar', 'bad')
  }
  addEventListener('keydown', (e) => {
    if (window.runlyTill?.busy()) return // the charge panel owns the keyboard while open
    if (e.key === 'F2') { e.preventDefault(); $('scan').focus(); $('scan').select() }
    if (e.key === 'F4' && !$('suspend').disabled) { e.preventDefault(); $('suspend').click() }
    if (e.key === 'F8') { e.preventDefault(); prepareKey() }
    if (e.key === 'Escape' && document.activeElement === $('scan')) { $('scan').value = ''; $('found').textContent = '' }
    if (['ArrowDown', 'ArrowUp', '+', '-', 'Delete'].includes(e.key) && !e.ctrlKey && !e.altKey && !document.querySelector('.app[data-sheet]') && lineKey(e)) e.preventDefault()
  })

  window.runlyRefreshed.push(async (s) => {
    if (s.operator && s.appId === 'runly.pos') acquireSale() // after scan.js reset the contexts for this identity; same id = no duplicate
    const pj = (await invoke('sync_status').catch(() => null))?.status?.projection
    const pill = $('catpill')
    if (!pj) { pill.textContent = 'Catálogo: pendiente de descarga'; pill.className = 'pill warn' }
    else if (pj.state === 'COMPLETE') { pill.textContent = `Catálogo: ${fmtDay(pj.completedAt)}`; pill.className = 'pill ok' }
    else { pill.textContent = pj.state === 'DOWNLOADING' ? 'Catálogo: en descarga' : 'Catálogo: invalidado'; pill.className = 'pill bad' }
    if (s.operator && !current) { const open = await cart('list', { states: ['DRAFT', 'READY_FOR_PAYMENT'] }).catch(() => null); const mine = open?.carts?.find((x) => x.operatorId === s.operator); if (mine) { const r = await run('get', { cartId: mine.cartId }); if (r) render(r) } renderHeld() }
    if (!s.operator) { current = null; render(null) }
  })
  render(null)
  window.runlyPos = { key: (k) => (/Android/i.test(navigator.userAgent) ? '' : ` (${k})`), cart, render, run, ask, say, explain, focusScan, ERR, ensureCart, pay: prepareKey, pick: (it) => (window.runlyPosQty?.isMeasured(it) ? window.runlyPosQty.capture(it) : addCode(null, it.id)).then(focusScan), get current() { return current }, get preparing() { return preparing }, clear() { current = null; render(null) } }
})()
