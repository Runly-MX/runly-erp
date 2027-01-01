// AirFlow shell for the installed POS (Windows and Android): screens, navigation, visual and counter modes, catalogue
// grid, till opening, connection status and the tools sheet. It only arranges what the engine glue (pos.js, till.js,
// docs.js, devices*.js, refund.js) already shows and sends: no amount, stock or folio is decided here.
(() => {
  const { money: fmt } = window.RunlyPosUI
  const { h, icon, btn, keypad, applyKey, monogram, state } = window.RunlyPosUI
  const $ = (id) => document.getElementById(id)
  const app = $('app'), pos = $('pos')
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  // Display preferences only. WebView2 storage can lose them on a forced kill (D1): every change is also kept by the runtime,
  // which restores them at start (see the shell_prefs call below).
  const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(`runly.pos.${k}`); localStorage.setItem(`runly.pos.${k}`, v); invoke('shell_prefs', { set: { [k]: String(v) } }).catch(() => {}) } catch { return null } }
  let ident = null, session = null, view = 'sale', skipOpen = false, waitingSince = null

  // ---- icons and preferences --------------------------------------------------------------------------------------
  for (const e of document.querySelectorAll('[data-icon]')) e.prepend(icon(e.dataset.icon, Number(e.dataset.size ?? 20)))
  for (const b of document.querySelectorAll('#nav button')) b.prepend(h('i', {}, b.firstChild)) // the rail's icon sits in its pill
  $('navMark').append(window.runlyLogin.mark(28))
  for (const e of document.querySelectorAll('[data-mark]')) e.prepend(window.runlyLogin.mark(Number(e.dataset.mark) || 28))
  const dark = matchMedia('(prefers-color-scheme: dark)')
  function applyPrefs() {
    const t = pref('theme') ?? 'system'
    app.dataset.theme = t === 'system' ? (dark.matches ? 'dark' : 'light') : t
    app.dataset.density = pref('density') ?? 'standard'
    app.toggleAttribute('data-lite', pref('lite') === '1')
  }
  dark.addEventListener('change', applyPrefs); applyPrefs()
  /** Light/dark switch for the screens without the "Más" panel (linking and sign-in). The panel still offers "Sistema". */
  function themeButton() {
    const b = h('button.iconbtn.theme-switch', { type: 'button' })
    const draw = () => { const on = app.dataset.theme === 'dark', t = on ? 'Usar tema claro' : 'Usar tema oscuro'; b.replaceChildren(icon(on ? 'sun' : 'moon')); b.title = t; b.setAttribute('aria-label', t) }
    b.onclick = () => { pref('theme', app.dataset.theme === 'dark' ? 'light' : 'dark'); applyPrefs(); draw() }
    draw(); return b
  }
  for (const e of document.querySelectorAll('[data-theme-switch]')) e.replaceWith(themeButton())

  // Writing hidden with its current value still queues a mutation: only change it, or the screen observer loops.
  const show = (e, on) => { if (e.hidden === on) e.hidden = !on }
  // ---- screens ----------------------------------------------------------------------------------------------------
  /** One screen at a time, decided from the identity and from what the existing modules show. */
  function screen() {
    const s = ident
    let next
    if (!s || s.appId !== 'runly.pos') next = 'dev'
    else if (!$('setup').hidden) next = view === 'sync' ? 'sync' : 'setup' // a revoked register reaches its supervised recovery from the checklist
    else if (!$('diag').hidden) next = 'diag'
    else if (s.provisioned && !s.operator) next = 'login'
    else if (view === 'sync') next = 'sync'
    else next = 'sale'
    if (app.dataset.screen !== next) {
      app.dataset.screen = next
      if (next !== 'sale') closeSheet()
      if (next === 'sale') setTimeout(() => window.runlyPos?.focusScan(), 0)
    }
    show($('lock'), next === 'login'); show($('syncPage'), next === 'sync'); show($('nav'), ['sale', 'sync'].includes(next))
    // A closed till replaces the catalogue with the opening card; the tools and the navigation stay usable (printers first).
    const closed = !!(s?.operator && session?.state === 'NONE' && !skipOpen)
    if (pos.hasAttribute('data-closed') !== closed) pos.toggleAttribute('data-closed', closed)
    for (const b of document.querySelectorAll('#nav button')) b.toggleAttribute('aria-current', (b.dataset.go === 'sale' && next === 'sale' && !app.dataset.sheet) || (!!app.dataset.sheet && b.dataset.go === ({ tillSales: 'sales', tillPrinter: 'devices' }[app.dataset.tool] ?? 'till')))
    if (next === 'login') window.runlyLogin.render(s)
    if (next === 'sale' && closed) renderOpening()
  }
  new MutationObserver(screen).observe($('main'), { subtree: true, attributes: true, attributeFilter: ['hidden'] })

  // ---- navigation and the tools sheet -----------------------------------------------------------------------------
  const press = (id) => () => { go('sale'); $(id)?.click() }
  function go(to) { view = to === 'sync' ? 'sync' : 'sale'; screen() }
  const closeSheet = window.runlySheet.close
  addEventListener('runly:sheet', (e) => (e.detail.open ? go('sale') : screen()))
  const NAV = { sale: () => { closeSheet(); go('sale') }, till: () => (app.dataset.sheet && !app.dataset.tool ? closeSheet() : window.runlySheet.home()), sales: press('tillSales'), devices: press('tillPrinter'), more: () => more() }
  for (const b of document.querySelectorAll('#nav button')) b.onclick = () => NAV[b.dataset.go]()
  $('statusBtn').onclick = () => go('sync')
  // Edge queries start and show on this screen: a late answer never pulls the person away from what they are doing.
  $('syncClose').onclick = () => go('sale')

  const showOpening = () => { closeSheet(); skipOpen = false; go('sale'); $('openFund')?.focus() }

  // "Más": every tool of this terminal, grouped. Each one presses the existing control, so behaviour stays in its module.
  function more() {
    const d = $('moreDialog'), close = () => d.close()
    const item = (ic, text, fn, key) => h('button', { type: 'button', onclick: () => { close(); fn() } }, h('i', {}, icon(ic, 22)), h('span', {}, text), key ? h('kbd', {}, key) : null)
    const seg = (label, k, opts, cur) => h('div.field', {}, h('label', {}, label), window.runlyForms.choice(label, opts, cur, (v) => { pref(k, v); applyPrefs() }))
    const area = (title, ...kids) => h('section', {}, h('h3', {}, title), h('div.area', {}, ...kids))
    d.replaceChildren(h('div.dialog-in', {},
      h('header', {}, h('span.dialog-ic', {}, icon('layout-grid', 22)), h('div', {}, h('h2', {}, 'Todas las opciones'), h('p', {}, 'Lo que puedes hacer desde esta caja')), h('button.iconbtn', { type: 'button', onclick: close, attrs: { 'aria-label': 'Cerrar' } }, icon('x'))),
      h('div.dialog-body', {}, h('div.areas', {},
        area('Vender', item('shopping-bag', 'Venta', () => { closeSheet(); go('sale') }), item('receipt-text', 'Ventas y comprobantes', press('tillSales'), 'F10'), item('file-text', 'Cotizaciones', press('tillQuotes')), item('rotate-ccw', 'Devolución', press('tillRefund'), 'F12'), item('printer', 'Impresiones', press('tillJobs'), 'F11'), item('chart-no-axes-column', 'Resumen de ventas', press('tillAnalytics'))),
        area('Caja', ...(session?.state === 'NONE' ? [item('wallet', 'Abrir caja', showOpening)] : [item('arrow-left-right', 'Entradas y salidas', press('tillMove'), 'F6'), item('calculator', 'Contar y cerrar caja', press('tillClose'), 'F7')]), item('calendar-check', 'Cortes anteriores', press('tillCloses')), item('circle-alert', 'Incidencias', press('tillIncidents')), item('user-cog', 'Cambiar de cajero', () => $('switchOp').click(), 'F3')),
        area('Esta caja', item('settings', 'Equipos', press('tillPrinter')), item('wifi', 'Conexión con Runly', () => go('sync')), item('users', 'Cajeros', () => window.runlyPeople.open()), item('refresh-cw', 'Renovar el permiso para vender', () => window.runlyAccount.renew()), item('user-cog', 'Configuración de la caja', () => window.runlyConfig.open()), item('download', window.runlyUpdate?.latest ? 'Actualización disponible' : 'Actualizaciones', () => window.runlyUpdate.open()), item('life-buoy', 'Ayuda', () => window.runlyHelp.open()), item('stethoscope', 'Diagnóstico para soporte', () => $('diagOpen').click()))),
      h('section.looks', {}, h('h3', {}, 'Apariencia'), h('div.row', {},
        seg('Tema', 'theme', [['system', 'Sistema'], ['light', 'Claro'], ['dark', 'Oscuro']], pref('theme') ?? 'system'),
        seg('Tamaño de los botones', 'density', [['compact', 'Compacto'], ['standard', 'Normal'], ['touch', 'Grande']], pref('density') ?? 'standard'),
        seg('Efectos', 'lite', [['0', 'Completos'], ['1', 'Ligeros']], pref('lite') ?? '0'))))))
    if (!d.open) d.showModal()
  }

  // ---- sale modes -------------------------------------------------------------------------------------------------
  function setMode(m, persist = true) {
    pos.dataset.mode = m; if (persist) pref('mode', m) // start-up must not overwrite what the runtime kept
    for (const b of $('modeSeg').children) { b.setAttribute('aria-checked', String(b.dataset.mode === m)); b.tabIndex = b.dataset.mode === m ? 0 : -1 }
    // The same nodes move: the cart, its id, its lines and any open prompt are untouched by a mode change.
    if (m === 'counter') $('desk').append($('ticket')); else $('cart').prepend($('ticket'))
    renderKeybar(); window.runlyPos?.focusScan()
  }
  for (const b of $('modeSeg').children) b.onclick = () => setMode(b.dataset.mode)
  $('modeSeg').onkeydown = (e) => { if (['ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); setMode(pos.dataset.mode === 'visual' ? 'counter' : 'visual'); $('modeSeg').querySelector('[aria-checked=true]').focus() } }
  const KEYS = [['F2', 'Buscar'], ['F3', 'Cajero'], ['F4', 'En espera'], ['F6', 'Entrada o salida'], ['F7', 'Corte'], ['F10', 'Ventas'], ['F11', 'Impresiones'], ['F12', 'Devolución']]
  function renderKeybar() { $('keybar').replaceChildren(...KEYS.map(([k, t]) => h('button', { type: 'button', tabIndex: -1, onclick: () => dispatchEvent(new KeyboardEvent('keydown', { key: k })) }, h('kbd', {}, k), t))) }

  // ---- catalogue grid (visual mode) ------------------------------------------------------------------------------
  let items = [], next = null, cat = 'all', loadedFor = null, inCart = new Map(), promos = []
  // rc.4: photo ref per catalogue item (cart lines carry only the item id), filled by the grid and by line lookups.
  const refByItem = new Map()
  let catTurn = 0 // only the newest load counts: an answer from before a change of cashier is dropped
  async function loadCatalog(more = false) {
    const mine = ++catTurn
    const r = await invoke('local_catalog_search', { query: '', limit: 120, after: more ? next : null }).catch(() => null)
    if (mine !== catTurn) return
    if (!r || r.ok === false) { if (!more) { items = []; next = null; loadedFor = null } return renderGrid(r) } // the next refresh tries again
    items = more ? items.concat(r.items) : r.items; next = r.next
    if (!more) promos = r.promos ?? []
    for (const it of r.items) refByItem.set(it.id, it.imageRef ?? null)
    renderCats(); renderGrid(); loadPhotos(r.items)
  }
  // Product photos come from the register's verified cache (filled by sync); without one the tile keeps its monogram.
  const pics = new Map()
  async function loadPhotos(list, done = renderGrid) {
    const refs = [...new Set(list.map((i) => i.imageRef).filter((x) => x && !pics.has(x)))]
    if (!refs.length) return
    const r = await invoke('catalog_images', { refs }).catch(() => null)
    const got = Object.entries(r?.images ?? {}); for (const [k, v] of got) pics.set(k, v)
    if (got.length) done()
  }
  // Cart lines and the counter card: the product photo when the register has it, else the monogram.
  function lineArt(l) {
    const ref = refByItem.get(l.itemId)
    return ref && pics.has(ref) ? h('span.pic', {}, h('img', { src: pics.get(ref), alt: '', attrs: { decoding: 'async' } })) : monogram(l.name, l.categoryName)
  }
  /** Search results: remember their photos and load the ones still missing. */
  function seen(list, done) { for (const it of list) refByItem.set(it.id, it.imageRef ?? null); loadPhotos(list, done) }
  // A line whose item the grid has not loaded (read by code, found by search): look its photo up once.
  async function lookupLines(lines) {
    const missing = lines.filter((l) => !refByItem.has(l.itemId)); if (!missing.length) return
    for (const l of missing) {
      refByItem.set(l.itemId, null)
      const r = await invoke('local_catalog_search', { query: l.sku ?? l.name, limit: 10 }).catch(() => null)
      const it = r?.items?.find((x) => x.id === l.itemId); if (it) refByItem.set(it.id, it.imageRef ?? null)
    }
    const refs = missing.map((l) => refByItem.get(l.itemId)).filter(Boolean)
    const redraw = () => window.runlyPos?.current && window.runlyPos.render(window.runlyPos.current)
    if (refs.some((x) => pics.has(x))) redraw()
    await loadPhotos(refs.map((imageRef) => ({ imageRef })), redraw)
  }
  const promoFor = (it) => promos.find((p) => p.productIds?.includes(it.productId) || (it.categoryId && p.categoryIds?.includes(it.categoryId)))
  const ruleName = (ids) => ids?.map((id) => promos.find((p) => p.id === id)?.name).find(Boolean) ?? null
  function renderCats() {
    const cats = [...new Set(items.map((i) => i.categoryName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'))
    if (cat !== 'all' && !cats.includes(cat)) cat = 'all'
    $('cats').replaceChildren(...[['all', 'Todo'], ...cats.map((c) => [c, c])].map(([id, t]) => h('button', { type: 'button', attrs: { 'aria-pressed': String(cat === id) }, onclick: () => { cat = id; renderCats(); renderGrid() } }, t)))
  }
  const priceText = (it) => `$${fmt(it.price ?? (it.priceMinor / 100).toFixed(2))}`
  function renderGrid(err) {
    const grid = $('grid')
    if (err && err.ok === false) { grid.replaceChildren(); $('gridMore').replaceChildren(window.RunlyPosUI.empty('cloud-off', 'El catálogo no está listo', window.runlyPos?.explain(err) ?? 'Sincroniza la caja con la tienda.')); return }
    const list = items.filter((i) => cat === 'all' || i.categoryName === cat)
    grid.replaceChildren(...list.map((it) => {
      const q = inCart.get(it.id), unit = window.runlyPosQty?.UNIT[it.quantityUnit], measured = unit && it.quantityUnit !== 'PIECE', promo = promoFor(it)
      // Prototype structure: promotion badge on the photo, presentation (variant, "por kg" or "Pieza") under the name.
      const size = it.variantLabel ?? (measured ? `por ${unit.short}` : 'Pieza')
      return h('button.tile', { type: 'button', dataset: { item: it.id, ...(it.sku ? { sku: it.sku } : {}) }, onclick: () => window.runlyPos.pick(it), attrs: { 'aria-label': `${it.name}${it.variantLabel ? ` ${it.variantLabel}` : ''}, ${priceText(it)}${measured ? ` por ${unit.name}` : ''}${promo ? `, promoción ${promo.label}` : ''}` } },
        h('span.tile-art', {}, pics.has(it.imageRef) ? h('img.pic.tile-pic', { src: pics.get(it.imageRef), alt: '', attrs: { loading: 'lazy', decoding: 'async' } }) : monogram(it.name, it.categoryName), q ? h('b.tile-qty', {}, q) : null, promo ? h('em', { title: promo.name ?? '' }, promo.label) : null),
        h('span.tile-name', {}, it.name), h('span.tile-size', {}, size), h('span.tile-price', {}, priceText(it)))
    }))
    $('gridMore').replaceChildren(...(!items.length ? [window.RunlyPosUI.empty('package', 'Ningún producto está a la venta en esta sucursal', 'En Runly abre Catálogo, entra a cada producto y activa «Disponible en punto de venta». Aparecerá aquí en uno o dos minutos.')]
      : next ? [h('p.sub', {}, `Mostrando ${items.length} productos. Busca por nombre o código para encontrar cualquier otro.`), btn('Mostrar más productos', () => loadCatalog(true), { icon: 'plus' })]
        : !list.length ? [window.RunlyPosUI.empty('search-x', 'Nada en esta categoría', 'Elige otra categoría o busca por nombre.')] : []))
  }
  new MutationObserver(() => { $('matches').hidden = !$('found').childElementCount }).observe($('found'), { childList: true })
  // Each new status message shows for a few seconds (restart the animation); the text itself stays for screen readers.
  // It floats over every layer of the register (panel, charge), so a refusal is never hidden behind what is open.
  new MutationObserver(() => { const m = $('posmsg'); m.removeAttribute('data-flash'); void m.offsetWidth; m.setAttribute('data-flash', '') }).observe($('posmsg'), { childList: true, characterData: true, subtree: true })

  // ---- the cart, the last reading and the phone bar ---------------------------------------------------------------
  let prevLines = new Map()
  function cartChanged(c) {
    inCart = new Map((c?.lines ?? []).map((l) => [l.itemId, l.qtyText ?? l.qty])) // by item id: several products may have no SKU
    if (c?.lines?.length) lookupLines(c.lines)
    // Only the quantity badges change: rebuilding every tile on each scan would cost the cashier time.
    for (const tile of $('grid').children) { const q = inCart.get(tile.dataset.item), art = tile.firstChild, b = art.querySelector('.tile-qty'); if (!q) b?.remove(); else if (b) b.textContent = q; else art.append(h('b.tile-qty', {}, q)) }
    const changed = (c?.lines ?? []).find((l) => prevLines.get(l.lineId) !== (l.qtyText ?? String(l.qty))) ?? null
    prevLines = new Map((c?.lines ?? []).map((l) => [l.lineId, l.qtyText ?? String(l.qty)]))
    const ls = $('lastScan')
    if (!c?.lines?.length) { ls.setAttribute('data-idle', ''); ls.replaceChildren(icon('scan-barcode', 38), h('h3', {}, 'Listo para escanear'), h('p', {}, 'Pasa el código por el lector. El producto se agrega solo.')) }
    else if (changed) { ls.removeAttribute('data-idle'); ls.replaceChildren(lineArt(changed), h('div', {}, h('p.scan-ok', {}, icon('check', 16), 'Agregado a la venta'), h('h3', {}, changed.name), h('p', {}, changed.variantLabel ?? changed.sku ?? '')), h('strong', {}, `$${fmt(changed.totalAmount)}`, h('small', {}, `${changed.qtyText ?? changed.qty} en la venta`))) }
    const t = c?.totals
    $('cartbar').replaceChildren(...(t?.lineCount ? [h('button.cartbar-open', { type: 'button', onclick: () => $('cart').toggleAttribute('data-open') }, h('span', {}, h('strong', {}, `$${fmt(t.totalAmount)}`), h('small', {}, `${t.lineCount} ${t.lineCount === 1 ? 'partida' : 'partidas'}`)), h('em', {}, icon('chevron-down', 22))),
      h('button.btn.btn-pay', { type: 'button', onclick: () => ($('charge').hidden ? $('prepare') : $('charge')).click() }, 'Cobrar')] : []))
  }

  // ---- till opening -----------------------------------------------------------------------------------------------
  const opening = h('section.opening', { id: 'opening', attrs: { 'aria-label': 'Abrir caja' } }); $('catalog').before(opening)
  let fund = ''
  function renderOpening() {
    if (opening.childElementCount) return
    const input = h('input', { id: 'openFund', inputMode: matchMedia('(pointer: coarse)').matches ? 'none' : 'decimal', autocomplete: 'off', placeholder: '0.00', value: fund, attrs: { 'aria-label': 'Fondo inicial (ej. 500.00)' } })
    const msg = h('p.sub', { attrs: { role: 'status', 'aria-live': 'polite' } })
    const submit = async () => { const v = (input.value.trim() || '0') ; if (!/^\d{1,12}(\.\d{1,2})?$/.test(v)) { msg.textContent = 'Escribe un importe con hasta dos decimales, por ejemplo 500.00'; msg.className = 'sub bad'; return } ok.disabled = true; const done = await window.runlyTill.open(v.includes('.') ? v : `${v}.00`); ok.disabled = false; if (done) { fund = ''; opening.replaceChildren() } else { msg.textContent = $('posmsg').textContent || 'No se pudo abrir la caja'; msg.className = 'sub bad' } }
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit() } }
    input.oninput = () => { fund = input.value }
    const ok = h('button.btn.btn-pay.btn-xl', { type: 'button', onclick: submit }, 'Abrir caja')
    opening.replaceChildren(h('div.open-card', {},
      h('div.open-text', {}, h('span.dialog-ic', {}, icon('wallet', 24)), h('h1', {}, 'Abre la caja para empezar a vender'), h('p.lead', {}, 'Cuenta el efectivo con el que inicias el turno. El corte de caja compara contra este fondo.'),
        state(navigator.onLine ? 'ok' : 'warn', navigator.onLine ? 'Red disponible' : 'Sin internet: puedes vender en efectivo'),
        h('button.linkbtn', { type: 'button', onclick: () => { skipOpen = true; screen() } }, 'Ahora no, ir a la caja sin abrir')),
      h('div.open-form', {}, h('label.amount', {}, h('span', {}, 'Fondo inicial'), h('span.amount-in', {}, h('i', {}, '$'), input)), keypad((k) => { input.value = applyKey(input.value.trim(), k); fund = input.value }), ok, msg)))
    if (matchMedia('(pointer:fine)').matches) setTimeout(() => input.focus(), 0)
  }

  // ---- company logo and accent ------------------------------------------------------------------------------------
  const COLOUR = /^(#[0-9a-f]{6}|hsl\([\d.]+ [\d.]+% [\d.]+%\))$/i
  let brandKey = null
  function renderBrand(brand) {
    const k = JSON.stringify(brand ?? null)
    if (k === brandKey) return
    brandKey = k
    $('navMark').replaceChildren(window.runlyLogin.logo(brand) ?? window.runlyLogin.mark(28))
    const a = brand?.accent, ok = !!a && ['fill', 'on', 'ink', 'dark'].every((n) => COLOUR.test(a[n] ?? ''))
    app.toggleAttribute('data-accent', ok)
    for (const n of ['fill', 'on', 'ink', 'dark']) ok ? app.style.setProperty(`--co-${n}`, a[n]) : app.style.removeProperty(`--co-${n}`)
  }

  // ---- status, operator and the closed-till note ------------------------------------------------------------------
  let updateNote = false
  addEventListener('runly:update', () => { if (ident) renderTop(ident) })
  function renderTop(s) {
    const off = !navigator.onLine, pend = s.pending ?? 0, nodest = s.provisioned && !s.edge && !s.instanceUrl, bad = s.revoked || s.storage?.ok === false || nodest
    const b = $('statusBtn')
    // A sale takes seconds to travel: only one that stays behind for a minute is worth a warning.
    waitingSince = pend > 0 ? waitingSince ?? Date.now() : null
    b.toggleAttribute('data-off', off || bad || (pend > 0 && Date.now() - waitingSince > 60_000))
    b.replaceChildren(icon(bad ? 'circle-alert' : off ? 'cloud-off' : 'wifi'), h('span', {}, bad ? (s.revoked ? 'Caja desconectada' : nodest ? 'Falta la dirección de Runly' : 'Revisar almacenamiento') : off ? `Sin internet${pend ? ` · ${pend} por enviar` : ''}` : pend ? `${pend} por enviar` : 'En línea'))
    b.setAttribute('aria-label', `${b.textContent}. Ver conexión y sincronización`)
    const u = (s.grant?.users ?? []).find((x) => x.userId === s.operator)
    const name = u?.name ?? (s.operator ? `Cajero ${s.operator.slice(-4)}` : 'Sin cajero')
    $('switchOp').replaceChildren(h(`span.avatar.av-${'abcd'[[...String(s.operator ?? '')].reduce((a, c) => a + c.charCodeAt(0), 0) % 4]}`, { attrs: { 'aria-hidden': 'true' } }, name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')), h('span', {}, name.split(' ')[0], h('small', {}, s.edge?.name ? `Edge ${s.edge.name}` : (localStorage.getItem('runly.place') ?? '').split(' · ').pop() || 'Esta caja')))
    const gate = $('tillGate')
    // Latched while nobody is selling: the note never appears under a finger in the middle of a sale.
    if (!window.runlyUpdate?.notice) updateNote = false
    else if (!s.operator || session?.state === 'NONE') updateNote = true
    gate.replaceChildren(...(session?.state === 'CLOSING' && s.operator ? [h('div.note', {}, icon('calculator', 18), h('span', {}, 'El corte está a medias: mientras tanto no se puede cobrar.'), btn('Seguir vendiendo', () => window.runlyTill.resume(), { size: 'sm' }), btn('Continuar el corte', press('tillClose'), { kind: 'primary', size: 'sm' }))]
      : session?.state === 'NONE' && s.operator ? [h('div.note', {}, icon('lock-keyhole', 18), h('span', {}, 'La caja está cerrada: puedes preparar ventas, pero no cobrarlas.'), btn('Abrir caja', showOpening, { kind: 'primary', size: 'sm' }))]
      : updateNote ? [h('div.note.calm', {}, icon('download', 18), h('span', {}, `Hay una versión nueva de Runly POS (${window.runlyUpdate.notice}).`), btn('Ver', () => window.runlyUpdate.open(), { size: 'sm' }))] : []))
  }

  addEventListener('runly:till', (e) => { session = e.detail; if (session?.state !== 'NONE') opening.replaceChildren(); if (ident) renderTop(ident); screen() })
  window.runlyRefreshed.push(async (s) => {
    const was = ident?.operator
    ident = s
    renderBrand(s.brand)
    if (s.operator !== was) { skipOpen = false; loadedFor = null; window.runlyTill?.dismissDone(); window.runlyLogin.reset() }
    if (s.appId === 'runly.pos') {
      renderTop(s)
      const pj = s.provisioned ? (await invoke('sync_status').catch(() => null))?.status?.projection : null
      const k = pj?.state === 'COMPLETE' ? `${s.companyId}|${pj.completedAt}` : null
      if (s.operator && k && k !== loadedFor) { loadedFor = k; loadCatalog() }
      if (!k && loadedFor) { loadedFor = null; items = []; pics.clear(); renderGrid() }
    }
    screen()
  })
  setMode(pref('mode') === 'counter' ? 'counter' : 'visual', false)
  // Restore what the runtime kept when WebView2 storage lost it (or holds an older value): the runtime is the record.
  invoke('shell_prefs').then((kept) => {
    let changed = false
    for (const [k, v] of Object.entries(kept ?? {})) if (localStorage.getItem(`runly.pos.${k}`) !== v) { localStorage.setItem(`runly.pos.${k}`, v); changed = true }
    if (!changed) return
    applyPrefs(); if (kept.mode && kept.mode !== pos.dataset.mode) setMode(kept.mode, false)
  }).catch(() => {})
  cartChanged(null)
  window.runlyAirflow = { cartChanged, go, openSheet: window.runlySheet.home, closeSheet, showOpening, setMode, lineArt, seen, ruleName, themeButton }
  window.runly.refresh() // the first refresh (app.js) ran before the later modules registered: run one with all of them
})()
