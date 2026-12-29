// The Caja panel: one tool at a time, with its own title and a way back to the list. A tool is opened on purpose (its
// button, its key or the action that leads to it) and closing always closes: nothing written later brings the panel back.
(() => {
  const { h, icon } = window.RunlyPosUI
  const $ = (id) => document.getElementById(id)
  const app = $('app')
  // id: [icon, title, what it is for, width, key]. Widths: form (short), list, wide (settings and reports).
  const TOOLS = {
    tillOpen: ['wallet', 'Abrir caja', 'Anota el efectivo con el que empiezas.', 'form'],
    tillMove: ['arrow-left-right', 'Entradas y salidas', 'Efectivo que entra o sale de la caja sin ser una venta.', 'form', 'F6'],
    tillClose: ['calculator', 'Contar y cerrar caja', 'Cuenta el efectivo y compáralo con lo vendido.', 'form', 'F7'],
    tillSales: ['receipt-text', 'Ventas y comprobantes', 'Busca una venta para verla, imprimirla o devolverla.', 'list', 'F10'],
    tillRefund: ['rotate-ccw', 'Devolución', 'Devuelve productos de una venta de esta caja.', 'list', 'F12'],
    tillQuotes: ['file-text', 'Cotizaciones', 'Precios guardados para cobrar después. Necesita internet.', 'list'],
    tillJobs: ['printer', 'Impresiones', 'Lo que se mandó a la impresora y lo que falta.', 'list', 'F11'],
    tillCloses: ['calendar-check', 'Cortes anteriores', 'Consulta o imprime un corte de esta caja.', 'list'],
    tillIncidents: ['circle-alert', 'Incidencias', 'Diferencias de efectivo y cobros que alguien canceló.', 'list'],
    tillAnalytics: ['chart-no-axes-column', 'Resumen de ventas', 'Lo vendido en esta caja, por día y por producto.', 'wide'],
    tillPrinter: ['settings', 'Equipos', 'Impresoras, cajón, lector, báscula y lo demás que conectas.', 'wide'],
  }
  const CUSTOMER = ['user-round', 'Cliente de la venta', 'La venta usa los precios de su grupo.', 'form']
  let generation = 0

  $('tools').append(...Object.entries(TOOLS).map(([id, [ic, title, sub, , key]]) => h('button.tool', { type: 'button', id }, h('i', {}, icon(ic, 22)), h('span', {}, h('b', {}, title), h('small', {}, sub)), key ? h('kbd', {}, key) : null)))

  function clear() {
    generation++
    window.runlyForms.cancelAll()
    $('tillform').replaceChildren(); $('tillout').replaceChildren()
    window.runlyRefund?.reset()
    $('tillbar').querySelector('.sheet-body').scrollTop = 0
  }
  function head(def) {
    const [ic, title, sub, size] = def ?? ['wallet', 'Caja', '', 'list']
    $('sheetIcon').replaceChildren(icon(ic, 22)); $('sheetTitle').textContent = title; $('sheetSub').textContent = sub
    $('sheetSub').hidden = $('sheetBack').hidden = !def; $('tillstate').hidden = $('tools').hidden = !!def
    app.dataset.sheetSize = size
  }
  /** Money already on its way back: the person must see how it ends before leaving. */
  function held() { if (!window.runlyRefund?.busy) return false; window.runlyPos?.say('Espera: la devolución se está registrando', 'warn'); return true }
  function reveal(def, tool) {
    if (!['sale', 'sync'].includes(app.dataset.screen) || held()) return false
    window.runlyTill?.dismissDone() // a finished sale never hides the tool just opened
    clear(); head(def)
    app.dataset.sheet = 'till'; if (tool) app.dataset.tool = tool; else delete app.dataset.tool
    dispatchEvent(new CustomEvent('runly:sheet', { detail: { open: true } }))
    return true
  }
  const open = (tool) => reveal(tool === 'customer' ? CUSTOMER : TOOLS[tool], tool)
  const home = () => reveal(null, null)
  function close() {
    if (!app.dataset.sheet || held()) return
    clear(); delete app.dataset.sheet; delete app.dataset.tool
    dispatchEvent(new CustomEvent('runly:sheet', { detail: { open: false } }))
    window.runlyPos?.focusScan()
  }
  /** For work that waits for the runtime: `const live = runlySheet.live()`, then stop if the person already moved on. */
  function live() { const g = generation; return () => g === generation && !!app.dataset.sheet }

  // The panel is ready (title, empty body) before the tool's own handler runs; if it cannot open, the tool does not run.
  $('tools').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && b.id !== 'tillOpen' && !open(b.id)) e.stopPropagation() }, true)
  $('sheetBack').onclick = home
  $('sheetClose').onclick = close
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented && app.dataset.sheet && !document.querySelector('dialog[open]') && !window.runlyTill?.busy()) { e.preventDefault(); close() } })
  window.runlySheet = { open, home, close, live, TOOLS }
})()
