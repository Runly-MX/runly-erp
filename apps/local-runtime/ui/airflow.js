// AirFlow shell for the installed POS (Windows and Android): screens, navigation, visual and counter modes, catalogue
// grid, till opening, connection status and the tools sheet. It only arranges what the engine glue (pos.js, till.js,
// docs.js, devices*.js, refund.js) already shows and sends: no amount, stock or folio is decided here.
(() => {
  const { h, icon, btn, keypad, applyKey, monogram, state } = window.RunlyPosUI
  const $ = (id) => document.getElementById(id)
  const app = $('app'), pos = $('pos')
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  // Display preferences only. WebView2 storage can lose them on a forced kill (D1): every change is also kept by the runtime,
  // which restores them at start (see the shell_prefs call below).
  const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(`runly.pos.${k}`); localStorage.setItem(`runly.pos.${k}`, v); invoke('shell_prefs', { set: { [k]: String(v) } }).catch(() => {}) } catch { return null } }
  let ident = null, session = null, view = 'sale', skipOpen = false

  // ---- icons and preferences --------------------------------------------------------------------------------------
  for (const e of document.querySelectorAll('[data-icon]')) e.prepend(icon(e.dataset.icon, Number(e.dataset.size ?? 20)))
  for (const b of document.querySelectorAll('#nav button')) b.prepend(h('i', {}, b.firstChild)) // the rail's icon sits in its pill
  $('navMark').append(window.runlyLogin.mark(28))
  for (const e of document.querySelectorAll('[data-mark]')) e.prepend(window.runlyLogin.mark(28))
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
    for (const b of document.querySelectorAll('#nav button')) b.toggleAttribute('aria-current', (b.dataset.go === 'sale' && next === 'sale' && !app.dataset.sheet) || (b.dataset.go === 'till' && !!app.dataset.sheet))
    if (next === 'login') window.runlyLogin.render(s)
    if (next === 'sale' && closed) renderOpening()
  }
  new MutationObserver(screen).observe($('main'), { subtree: true, attributes: true, attributeFilter: ['hidden'] })

  // ---- navigation and the tools sheet -----------------------------------------------------------------------------
  const press = (id) => () => { go('sale'); $(id)?.click() }
  function go(to) { view = to === 'sync' ? 'sync' : 'sale'; screen() }
  function openSheet() { window.runlyTill?.dismissDone(); app.dataset.sheet = 'till'; screen() } // a finished sale never hides the tool just opened
  // Closing dismisses the sheet's lists and an idle refund panel (an unrecorded handover stays in the till alert): left behind, any later refresh of the sheet would bring it back over the cart.
  function closeSheet() { if (!app.dataset.sheet) return; delete app.dataset.sheet; $('tillout').textContent = ''; if (!window.runlyRefund?.busy) window.runlyRefund?.close(); screen(); window.runlyPos?.focusScan() }
  $('sheetClose').onclick = closeSheet
  const NAV = { sale: () => { closeSheet(); go('sale') }, till: () => (app.dataset.sheet ? closeSheet() : (go('sale'), openSheet())), sales: press('tillSales'), devices: press('tillPrinter'), more: () => more() }
  for (const b of document.querySelectorAll('#nav button')) b.onclick = () => NAV[b.dataset.go]()
  // Any tool that writes into the sheet (prompts, lists, refunds, printer, Device Hub) brings it into view by itself.
  const hasContent = () => $('tillform').childElementCount || $('tillout').childElementCount || !$('refundbox').hidden
  // From the connection screen too: a shortcut (F12, F6...) must never act out of sight.
  new MutationObserver(() => { if (!hasContent() || !['sale', 'sync'].includes(app.dataset.screen)) return; if (app.dataset.screen === 'sync') go('sale'); openSheet() }).observe($('tillbar'), { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] })
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && app.dataset.sheet && !e.target.closest?.('#tillform, #refundbox, [data-scan-sensitive]') && !window.runlyRefund?.busy) closeSheet()
  })
  $('statusBtn').onclick = () => go('sync')
  // Edge workspace queries are always a person's request: show their answer where it is written.
  new MutationObserver(() => { if (app.dataset.screen === 'sale') go('sync') }).observe($('edgeWorkspaceBody'), { childList: true })
  $('syncClose').onclick = () => go('sale')

  // "Más": every tool of this terminal, grouped. Each one presses the existing control, so behaviour stays in its module.
  function more() {
    const d = $('moreDialog'), close = () => d.close()
    const item = (ic, text, fn, key) => h('button', { type: 'button', onclick: () => { close(); fn() } }, icon(ic), h('span', {}, text), key ? h('kbd', {}, key) : null)
    const seg = (label, k, opts, cur) => h('div.field', {}, h('label', {}, label), h('div.seg.seg-fill', { attrs: { role: 'radiogroup', 'aria-label': label } }, opts.map(([v, t]) => h('button', { type: 'button', attrs: { role: 'radio', 'aria-checked': String(cur === v) }, onclick: () => { pref(k, v); applyPrefs(); more() } }, t))))
    d.replaceChildren(h('div.dialog-in', {},
      h('header', {}, h('span.dialog-ic', {}, icon('layout-grid', 22)), h('div', {}, h('h2', {}, 'Ir a'), h('p', {}, 'Todo lo que puedes hacer desde esta caja')), h('button.iconbtn', { type: 'button', onclick: close, attrs: { 'aria-label': 'Cerrar' } }, icon('x'))),
      h('div.dialog-body', {}, h('div.areas', {},
        h('section', {}, h('h3', {}, 'Vender'), item('shopping-bag', 'Venta', () => go('sale')), item('receipt-text', 'Ventas y comprobantes', press('tillSales'), 'F10'), item('rotate-ccw', 'Devolución', press('tillRefund'), 'F12'), item('printer', 'Impresiones', press('tillJobs'), 'F11')),
        h('section', {}, h('h3', {}, 'Caja'), ...(session?.state === 'NONE' ? [item('wallet', 'Abrir caja', () => { skipOpen = false; go('sale') })] : [item('arrow-left-right', 'Entradas y salidas', press('tillMove'), 'F6'), item('calculator', 'Contar y cerrar caja', press('tillClose'), 'F7')]), item('file-text', 'Cortes anteriores', press('tillCloses')), item('circle-alert', 'Incidencias', press('tillIncidents'))),
        h('section', {}, h('h3', {}, 'Tienda'), item('chart-no-axes-column', 'Analítica', press('tillAnalytics')), item('printer', 'Equipos y periféricos', press('tillPrinter')), item('wifi', 'Conexión y sincronización', () => go('sync')), item('settings', 'Configuración de la caja', () => window.runlyConfig.open()), item('life-buoy', 'Ayuda', () => window.runlyHelp.open()), item('stethoscope', 'Diagnóstico para soporte', () => $('diagOpen').click()), item('user-cog', 'Cambiar de cajero', () => $('switchOp').click(), 'F3'), item('key-round', 'Crear o cambiar un PIN', () => window.runlyAccount.pin()), item('refresh-cw', 'Renovar el permiso para vender', () => window.runlyAccount.renew())),
        h('section', {}, h('h3', {}, 'Apariencia'),
          seg('Tema', 'theme', [['system', 'Sistema'], ['light', 'Claro'], ['dark', 'Oscuro']], pref('theme') ?? 'system'),
          seg('Tamaño de controles', 'density', [['compact', 'Compacto'], ['standard', 'Estándar'], ['touch', 'Táctil']], pref('density') ?? 'standard'),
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
  async function loadCatalog(more = false) {
    const r = await invoke('local_catalog_search', { query: '', limit: 120, after: more ? next : null }).catch(() => null)
    if (!r || r.ok === false) { if (!more) { items = []; next = null } return renderGrid(r) }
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
  const priceText = (it) => `$${it.price ?? (it.priceMinor / 100).toFixed(2)}`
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
    $('gridMore').replaceChildren(...(!items.length ? [window.RunlyPosUI.empty('package', 'Sin productos en esta caja', 'Cuando la tienda publique su catálogo y la caja se sincronice, los productos aparecen aquí.')]
      : next ? [h('p.sub', {}, `Mostrando ${items.length} productos. Busca por nombre o código para encontrar cualquier otro.`), btn('Mostrar más productos', () => loadCatalog(true), { icon: 'plus' })]
        : !list.length ? [window.RunlyPosUI.empty('search-x', 'Nada en esta categoría', 'Elige otra categoría o busca por nombre.')] : []))
  }
  new MutationObserver(() => { $('matches').hidden = !$('found').childElementCount }).observe($('found'), { childList: true })
  // Each new status message shows for a few seconds (restart the animation); the text itself stays for screen readers.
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
    else if (changed) { ls.removeAttribute('data-idle'); ls.replaceChildren(lineArt(changed), h('div', {}, h('p.scan-ok', {}, icon('check', 16), 'Agregado a la venta'), h('h3', {}, changed.name), h('p', {}, changed.variantLabel ?? changed.sku ?? '')), h('strong', {}, `$${changed.totalAmount}`, h('small', {}, `${changed.qtyText ?? changed.qty} en la venta`))) }
    const t = c?.totals
    $('cartbar').replaceChildren(...(t?.lineCount ? [h('button.cartbar-open', { type: 'button', onclick: () => $('cart').toggleAttribute('data-open') }, h('span', {}, h('strong', {}, `$${t.totalAmount}`), h('small', {}, `${t.lineCount} ${t.lineCount === 1 ? 'partida' : 'partidas'}`)), h('em', {}, icon('chevron-down', 22))),
      h('button.btn.btn-pay', { type: 'button', onclick: () => ($('charge').hidden ? $('prepare') : $('charge')).click() }, 'Cobrar')] : []))
  }

  // ---- till opening -----------------------------------------------------------------------------------------------
  const opening = h('section.opening', { id: 'opening', attrs: { 'aria-label': 'Abrir caja' } }); $('catalog').before(opening)
  let fund = ''
  function renderOpening() {
    if (opening.childElementCount) return
    const input = h('input', { id: 'openFund', inputMode: 'decimal', autocomplete: 'off', placeholder: '0.00', value: fund, attrs: { 'aria-label': 'Fondo inicial (ej. 500.00)' } })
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

  // ---- status, operator and the closed-till note ------------------------------------------------------------------
  function renderTop(s) {
    const off = !navigator.onLine, pend = s.pending ?? 0, nodest = s.provisioned && !s.edge && !s.instanceUrl, bad = s.revoked || s.storage?.ok === false || nodest
    const b = $('statusBtn')
    b.toggleAttribute('data-off', off || bad || pend > 0)
    b.replaceChildren(icon(bad ? 'circle-alert' : off ? 'cloud-off' : 'wifi'), h('span', {}, bad ? (s.revoked ? 'Caja desconectada' : nodest ? 'Falta la dirección de Runly' : 'Revisar almacenamiento') : off ? `Sin internet${pend ? ` · ${pend} por enviar` : ''}` : pend ? `${pend} por enviar` : 'En línea'))
    b.setAttribute('aria-label', `${b.textContent}. Ver conexión y sincronización`)
    const u = (s.grant?.users ?? []).find((x) => x.userId === s.operator)
    const name = u?.name ?? (s.operator ? `Cajero ${s.operator.slice(-4)}` : 'Sin cajero')
    $('switchOp').replaceChildren(h(`span.avatar.av-${'abcd'[[...String(s.operator ?? '')].reduce((a, c) => a + c.charCodeAt(0), 0) % 4]}`, { attrs: { 'aria-hidden': 'true' } }, name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')), h('span', {}, name.split(' ')[0], h('small', {}, s.edge?.name ? `Edge ${s.edge.name}` : (localStorage.getItem('runly.place') ?? '').split(' · ').pop() || 'Esta caja')))
    const gate = $('tillGate')
    gate.replaceChildren(...(session?.state === 'NONE' && s.operator ? [h('div.note', {}, icon('lock-keyhole', 18), h('span', {}, 'La caja está cerrada: puedes preparar ventas, pero no cobrarlas.'), btn('Abrir caja', () => { skipOpen = false; screen() }, { kind: 'primary', size: 'sm' }))] : []))
  }

  addEventListener('runly:till', (e) => { session = e.detail; if (session?.state !== 'NONE') opening.replaceChildren(); if (ident) renderTop(ident); screen() })
  window.runlyRefreshed.push(async (s) => {
    const was = ident?.operator
    ident = s
    if (s.operator !== was) { skipOpen = false; window.runlyLogin.reset() }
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
  window.runlyAirflow = { cartChanged, go, openSheet, closeSheet, setMode, lineArt, ruleName, themeButton }
  window.runly.refresh() // the first refresh (app.js) ran before the later modules registered: run one with all of them
})()
