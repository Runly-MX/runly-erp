// F05-C0 CP2-C: quantity capture for items sold by weight, volume or length, and the confirmed scale weight. All authority is in Rust
// (pos_cart: add / addWeight / quoteLine); this file shows state, asks for an explicit quantity and sends intents. A scan or a scale
// reading never adds a quantity or confirms a charge by itself: the operator presses "Agregar" (or applies a shown weight).
(() => {
  const { money: fmt, keypad } = window.RunlyPosUI
  let close = null // the open capture row: there is never more than one, and it does not outlive its sale
  const P = window.runlyPos
  const $ = (id) => document.getElementById(id)
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const UNIT = { PIECE: { short: 'pz', name: 'pieza' }, KG: { short: 'kg', name: 'kilogramo' }, L: { short: 'L', name: 'litro' }, M: { short: 'm', name: 'metro' } }
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = true) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  Object.assign(P.ERR, {
    QUANTITY_REQUIRED: 'Este artículo se vende por peso, volumen o longitud: captura la cantidad', QTY_BELOW_MINIMUM: 'La cantidad es menor que el mínimo del artículo', QTY_NOT_MULTIPLE_OF_STEP: 'La cantidad debe ser multiplo del incremento del artículo',
    QTY_FRACTION_NOT_ALLOWED: 'Este artículo se vende por pieza entera', FRACTIONAL_NOT_AVAILABLE_IN_MODE: 'Este modo aun no vende por peso, volumen o longitud',
    WEIGHT_NOT_CURRENT: 'Esa lectura ya no es la actual: lee de nuevo', WEIGHT_STALE: 'La lectura caduco: lee de nuevo', WEIGHT_UNSTABLE: 'El peso no está estable: espera y lee de nuevo', WEIGHT_ZERO: 'La báscula marca cero',
    WEIGHT_UNIT_MISMATCH: 'La unidad de la báscula no coincide con la del artículo: no se convierte', WEIGHT_DISCONNECTED: 'Báscula desconectada: no hay peso', WEIGHT_TIMEOUT: 'La báscula no respondió', WEIGHT_MALFORMED: 'Respuesta inválida de la báscula',
    WEIGHT_ALREADY_APPLIED: 'Esa lectura ya se usó: pesa de nuevo', WEIGHT_PRECISION: 'El peso trae más decimales de los que admite la venta: no se redondea', WEIGHT_NEGATIVE: 'Peso negativo: revisa la tara', WEIGHT_BUSY: 'La báscula está ocupada',
    WEIGHT_OVERLOAD: 'Sobrecarga de la báscula', WEIGHT_UNDERLOAD: 'Peso por debajo del rango', WEIGHT_UNIT_UNKNOWN: 'Unidad de la báscula no reconocida', WEIGHT_DEVICE_ERROR: 'La báscula informó un error',
  })
  const isMeasured = (it) => it && it.quantityUnit && it.quantityUnit !== 'PIECE'
  const clean = (v) => String(v).trim().replace(',', '.')

  /** The scales this terminal has configured (read only): [{ deviceId, name }]. */
  async function scales() {
    const r = await invoke('pos_print', { action: 'peripherals', args: {} }).catch(() => null)
    return (r?.devices ?? []).filter((d) => d.kind === 'SCALE' && d.enabled !== false)
  }

  /** Opens the capture row for `item` (a catalog row). Resolves when the line was added or the operator cancelled. */
  async function capture(item) {
    const c = await P.ensureCart?.() ?? P.current
    if (!c) return null
    const unit = UNIT[item.quantityUnit] ?? UNIT.PIECE
    const [q, ss] = await Promise.all([P.cart('quotas', {}).catch(() => null), scales()])
    const quota = (q?.quotas ?? []).find((x) => x.itemId === item.id)
    return new Promise((resolve) => {
      const row = el('div', { className: 'panel qty-ask' }); row.dataset.scanSensitive = '1' // a reader never types into, nor answers, this row
      const input = el('input', { type: 'text', inputMode: matchMedia('(pointer: coarse)').matches ? 'none' : 'decimal', autocomplete: 'off', placeholder: `Cantidad en ${unit.short}` }); input.setAttribute('aria-label', `Cantidad de ${item.name} en ${unit.name}s`)
      const info = el('div', { className: 'sub', textContent: `${item.name} · $${fmt(item.price ?? (item.priceMinor / 100).toFixed(2))} por ${unit.short} · mínimo ${item.quantityMin ?? '1'} ${unit.short} · incremento ${item.quantityStep ?? '1'} ${unit.short}` })
      const avail = el('div', { className: 'sub', textContent: quota ? `Disponible en esta caja: ${quota.availableText} ${unit.short}` : 'Disponible: sin cupo vigente' })
      const amount = el('div', { className: 'sub', textContent: 'Importe: --' })
      const msg = el('div', { className: 'sub' })
      // On a phone the ticket is folded away: it opens while the quantity is asked, and folds back after.
      close?.()
      const cart = $('cart'), folded = !cart.hasAttribute('data-open'); cart.setAttribute('data-open', '')
      const dismiss = () => done(null)
      const done = (v) => { if (close === dismiss) close = null; row.remove(); if (folded) cart.removeAttribute('data-open'); resolve(v) }
      let timer = null
      const preview = () => { clearTimeout(timer); timer = setTimeout(async () => {
        const t = clean(input.value); if (!t) { amount.textContent = 'Importe: --'; return }
        const r = await P.cart('quoteLine', { itemId: item.id, qty: t }).catch((e) => ({ ok: false, reason: String(e?.reason ?? e).replace(/^Error: /, '') }))
        if (r?.ok === false) { amount.textContent = 'Importe: --'; msg.textContent = P.explain(r); msg.className = 'sub bad' } else { amount.textContent = `Importe: $${fmt(r.total)}`; msg.textContent = ''; msg.className = 'sub' }
      }, 120) }
      input.oninput = preview
      const add = async () => {
        const t = clean(input.value); if (!t) { msg.textContent = 'Captura la cantidad'; msg.className = 'sub bad'; return }
        const r = await P.run('add', { cartId: c.cartId, itemId: item.id, qty: t }); if (r) { P.render(r); done(r) }
      }
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add() } if (e.key === 'Escape') done(null) }
      const keys = keypad((k) => { input.value = k === 'back' ? input.value.slice(0, -1) : input.value + k; preview(); input.focus() })
      const actions = el('div', { className: 'row' }, btn('Agregar', add, false), btn('Cancelar', () => done(null)))
      row.append(info, avail, input, amount, msg, keys, actions)
      if (item.quantityUnit === 'KG' && ss.length) row.append(weighing(c, item, ss, (r) => { P.render(r); done(r) }, msg))
      close = dismiss
      $('lines').after(row); input.focus()
    })
  }

  /** "Leer bascula" shows the reading and where it comes from; only "Aplicar peso" (a second, deliberate press) adds it. */
  function weighing(c, item, ss, applied, msg) {
    const box = el('div', { className: 'panel' })
    const pick = el('select'); pick.setAttribute('aria-label', 'Báscula'); for (const d of ss) pick.append(el('option', { value: d.deviceId, textContent: d.name }))
    const out = el('div', { className: 'sub', textContent: 'Sin lectura' })
    let ev = null
    const apply = btn('Aplicar peso', async () => {
      const r = await P.run('addWeight', { cartId: c.cartId, itemId: item.id, deviceId: pick.value, readingId: ev.readingId }); if (r) applied(r); else { ev = null; apply.disabled = true }
    }, false)
    apply.disabled = true
    const read = btn('Leer báscula', async () => {
      apply.disabled = true; ev = null
      const r = await invoke('pos_print', { action: 'scaleRead', args: { deviceId: pick.value } }).catch((e) => ({ ok: false, reason: String(e?.reason ?? e).replace(/^Error: /, '') }))
      if (r?.ok === false) { out.textContent = P.explain(r); return }
      ev = r.event
      const ok = ev.status === 'OK' && ev.stability === 'STABLE' && !ev.stale
      out.textContent = `${ev.net != null ? `${ev.net} ${ev.unit}` : '--'} · ${ev.stability === 'STABLE' ? 'estable' : ev.stability === 'UNSTABLE' ? 'en movimiento' : 'sin dato'} · ${ev.status}${ev.simulated ? ' · SIMULADA (laboratorio)' : ' · reportada por la báscula'}`
      out.className = `sub ${ok ? 'ok' : 'bad'}`; apply.disabled = !ok
      if (ok) { msg.textContent = ''; msg.className = 'sub' } // a usable reading must not leave the previous refusal on screen
      if (!ok) { msg.textContent = 'La lectura no se puede aplicar: ' + (ev.status !== 'OK' ? ev.status : 'peso no estable'); msg.className = 'sub bad' }
    }, true)
    box.append(el('div', { className: 'row' }, pick, read, apply), out)
    return box
  }

  /** Scan or pick result: a measured item asks for its quantity; anything else keeps the fast path. */
  async function byCode(code) {
    const r = await invoke('local_catalog_search', { query: code, limit: 5 }).catch(() => null)
    return (r?.items ?? []).find((i) => i.sku === code || i.barcode === code) ?? null
  }
  window.runlyPosQty = { capture, byCode, isMeasured, UNIT, close: () => close?.() }
})()
