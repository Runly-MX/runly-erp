// "Caja y Windows" tab: kiosk lock, start with Windows and the update contract. Rust authorizes every change (a signed-in
// supervisor); kiosk is a presentation lock, not an operating-system security boundary.
(() => {
  const P = window.runlyPos
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
  const btn = (text, onclick, secondary = true) => el('button', { type: 'button', textContent: text, onclick, className: secondary ? 'secondary' : '' })
  const pill = (t, kind = '') => el('span', { className: `pill ${kind}`, textContent: t })
  const WHY = { 'NOT_AUTHORIZED:NO_OPERATOR': 'Inicia sesion con un supervisor para cambiar esto.', 'NOT_AUTHORIZED:CAPABILITY': 'Solo un supervisor puede cambiar el modo kiosco y el inicio con Windows.', AUTOSTART_UNAVAILABLE: 'Este equipo no permite el inicio automatico.', AUTOSTART_FAILED: 'Windows no permitio cambiar el inicio automatico.' }
  const say = (e) => P.say(WHY[String(e).replace(/^Error: /, '')] ?? (WHY[String(e).replace(/^Error: /, '').split(':').slice(0, 2).join(':')]) ?? P.explain(e), 'bad')
  async function tab(render) {
    const [st, up, info] = await Promise.all([invoke('shell_status'), invoke('shell_update_check'), invoke('app_info')]).catch((e) => { say(e); return [] })
    const out = el('div')
    if (!st) return out
    const act = (cmd, args, msg) => async () => { try { await invoke(cmd, args); P.say(msg, 'ok'); render() } catch (e) { say(e) } }
    out.append(
      el('div', { className: 'panel' }, el('strong', { textContent: 'Modo kiosco' }), el('div', { className: 'sub', textContent: 'La ventana ocupa toda la pantalla y no se cierra con el teclado ni la barra de titulo. Es un bloqueo de la aplicacion, no de Windows: para impedir Alt+Tab o el escritorio usa una cuenta de Windows restringida.' }),
        el('div', { className: 'row' }, pill(st.kiosk ? 'Activo' : 'Inactivo', st.kiosk ? 'ok' : ''), st.kiosk ? btn('Salir del modo kiosco', act('shell_set_kiosk', { enabled: false }, 'Modo kiosco desactivado')) : btn('Activar modo kiosco', act('shell_set_kiosk', { enabled: true }, 'Modo kiosco activado'), false))),
      el('div', { className: 'panel' }, el('strong', { textContent: 'Inicio con Windows' }), el('div', { className: 'sub', textContent: 'Abre Runly POS al iniciar sesion en este usuario de Windows. Se puede quitar en cualquier momento.' }),
        el('div', { className: 'row' }, pill(st.autostart ? 'Activo' : 'Inactivo', st.autostart ? 'ok' : ''), btn(st.autostart ? 'Quitar' : 'Activar', act('shell_set_autostart', { enabled: !st.autostart }, st.autostart ? 'Inicio automatico desactivado' : 'Inicio automatico activado'), !!st.autostart))),
      el('div', { className: 'panel' }, el('strong', { textContent: 'Version y actualizaciones' }),
        el('div', { className: 'row' }, pill(`Version ${up?.version ?? info?.version ?? '-'}`), pill(`Datos v${up?.dataSchema ?? '-'}`), up?.upgraded ? pill(`Actualizada desde ${up.previous}`, 'ok') : '', up?.downgradeBlocked ? pill('Version mas antigua que los datos', 'bad') : ''),
        el('div', { className: 'sub', textContent: 'Las actualizaciones se instalan sobre la version actual: las ventas, cortes, la identidad y las operaciones pendientes se conservan. Esta version se actualiza con el instalador; la actualizacion firmada automatica llegara con la certificacion de distribucion.' })))
    return out
  }
  window.runlyHubShell = { tab }
})()
