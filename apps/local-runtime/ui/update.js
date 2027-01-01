// "There is a newer version": asks at start and every few hours, without interrupting. A dot on Más stays while an update is
// waiting; the note over the products only appears while nobody is selling (see airflow.js), so nothing moves under a finger.
// Nothing installs by itself: the button opens the download page and the person decides when.
(() => {
  const { h, icon, btn } = window.RunlyPosUI
  const invoke = (c, a) => window.__TAURI_INTERNALS__.invoke(c, a)
  const ANDROID = /Android/.test(navigator.userAgent), PAGE = 'runly.mx/runly-pos/descargar', LATER = 'runly.updateLater', DAY = 86_400_000
  let latest = null, current = null
  const later = () => { try { const l = JSON.parse(localStorage.getItem(LATER)); return l?.version === latest && Date.now() < l.until } catch { return false } }
  async function check() {
    const r = await invoke('shell_update_latest').catch(() => null)
    if (!r) return false
    ;({ latest, current } = r)
    document.querySelector('#nav [data-go=more]').toggleAttribute('data-update', !!latest)
    dispatchEvent(new CustomEvent('runly:update'))
    return true
  }
  async function open() {
    const box = h('dialog.dialog', { attrs: { 'aria-label': 'Actualizaciones' } }), body = h('div.dialog-body'), close = () => box.close()
    const show = (...kids) => body.replaceChildren(...kids)
    const msg = h('p.sub', { attrs: { role: 'status' } })
    const go = () => invoke('shell_update_open').then(close, (e) => { msg.textContent = /KIOSK/.test(String(e)) ? 'El modo kiosco está activo. Pide a un supervisor que lo desactive en Equipos para poder actualizar.' : `No se pudo abrir el navegador. Entra tú a ${PAGE}` })
    box.append(h('div.dialog-in', {}, h('header', {}, h('span.dialog-ic', {}, icon('download', 22)), h('div', {}, h('h2', {}, 'Actualizaciones'), h('p', {}, 'Versión de Runly POS en este equipo')), h('button.iconbtn', { type: 'button', onclick: close, attrs: { 'aria-label': 'Cerrar' } }, icon('x'))), body))
    box.onclose = () => box.remove()
    document.getElementById('app').append(box); box.showModal()
    show(h('p', {}, 'Buscando una versión nueva…'))
    const ok = await check()
    if (!latest) return show(h('p', {}, ok ? `Tienes la versión más reciente (${current}).` : 'No se pudo revisar. Comprueba que el equipo tenga internet e inténtalo de nuevo.'), h('div.row', {}, ok ? null : btn('Reintentar', () => { close(); open() }, { kind: 'primary' })))
    show(h('p', {}, `Ya está disponible la versión ${latest}.${current ? ` Este equipo tiene la ${current}.` : ''}`),
      h('ol.help-steps', {}, ['Termina la venta que tengas abierta.', 'Pulsa Descargar: se abre la página de Runly en el navegador.', ANDROID ? 'Abre el archivo descargado y pulsa Actualizar. No desinstales la aplicación.' : 'Abre el archivo descargado y sigue los pasos. No desinstales la versión actual.'].map((s) => h('li', {}, s))),
      h('div.note', {}, icon('info', 18), h('span', {}, 'Se instala encima: tus ventas, tus cortes y la configuración se conservan.')), msg,
      h('div.row', {}, btn('Más tarde', () => { localStorage.setItem(LATER, JSON.stringify({ version: latest, until: Date.now() + DAY })); dispatchEvent(new CustomEvent('runly:update')); close() }), btn('Descargar', go, { kind: 'primary' })))
  }
  window.runlyUpdate = { check, open, get latest() { return latest }, get notice() { return latest && !later() ? latest : null } }
  addEventListener('online', check)
  setInterval(check, 6 * 3_600_000)
  check()
})()
