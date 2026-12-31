// Help that works without internet, for whoever sells: one short answer per question, in plain words, with the button
// that solves it when the register can. Screens that stop someone open the exact answer (window.runlyHelp.open('renovar')).
(() => {
  const { h, icon, btn } = window.RunlyPosUI
  const A = () => window.runlyAccount
  const TOPICS = [
    { id: 'conectar', ic: 'link', q: 'Conectar esta caja por primera vez', steps: ['Ten a la mano el correo y la contraseña de un administrador de Runly.', 'Escribe la dirección que ves en el navegador cuando entras a Runly, por ejemplo https://tu-tienda.com.', 'Elige la sucursal y la caja que será este equipo.', 'Marca quién va a vender y pídele que escriba su PIN.'], note: 'Si la caja no aparece o le faltan folios, créalos en Runly: Punto de venta > Administración > Cajas.' },
    { id: 'reconectar', ic: 'plug', q: 'La caja dice que está desconectada', steps: ['Alguien la desconectó desde Runly. Tus ventas siguen guardadas en este equipo.', 'Si quedaron ventas por enviar, primero pulsa Recuperar ventas pendientes.', 'Después pulsa Vincular de nuevo y entra con la cuenta de un administrador.'], note: 'No desinstales la aplicación ni borres sus archivos: ahí están las ventas que falten por enviar.' },
    { id: 'renovar', ic: 'refresh-cw', q: 'Venció el permiso para vender', steps: ['Cada caja recibe un permiso por algunos días para poder vender sin internet. Es una protección por si el equipo se pierde.', 'Conecta el equipo a internet.', 'Pulsa Renovar y entra con la cuenta de un administrador.'], act: ['Renovar', () => A().renew()] },
    { id: 'pin', ic: 'key-round', q: 'Olvidé mi PIN', steps: ['Pide a un administrador que venga a la caja.', 'Pulsa Crear un PIN nuevo, elige tu nombre y escribe el PIN dos veces.', 'El administrador lo autoriza con su cuenta. Hace falta internet.'], note: 'El PIN lleva de 6 a 12 números y no pueden ser todos iguales.', act: ['Crear un PIN nuevo', () => A().pin()] },
    { id: 'cajeros', ic: 'users', q: 'Agregar o quitar a un cajero', steps: ['La persona debe existir en Runly, con un rol que le permita vender. Un administrador la crea en la web: Identidad > Usuarios.', 'En esta caja pulsa Cajeros > Agregar cajero y entra con la cuenta de un administrador.', 'Elige a la persona y pídele que escriba su PIN dos veces.', 'Para que deje de usar esta caja, pulsa Quitar junto a su nombre.'], note: 'Si desactivas a alguien en la web, deja de entrar aquí en cuanto la caja se conecta a internet.', act: ['Ver cajeros', () => window.runlyPeople.open()] },
    { id: 'internet', ic: 'cloud-off', q: 'No hay internet', steps: ['Puedes seguir vendiendo en efectivo con los productos que ya están en la caja.', 'Las ventas se guardan aquí y se envían solas cuando vuelve la conexión.', 'Tarjeta, transferencia y crédito necesitan internet.'], note: 'No apagues el equipo por más días de los que dura el permiso para vender.' },
    { id: 'enviar', ic: 'cloud-upload', q: 'Hay ventas por enviar', steps: ['Revisa que el equipo tenga internet.', 'Entra a Conexión y pulsa Actualizar ahora.', 'Si alguna sigue sin enviarse, compártele a soporte el diagnóstico desde Más > Diagnóstico para soporte.'], note: 'Mientras aparezcan aquí, están a salvo en este equipo.' },
    { id: 'impresora', ic: 'printer', q: 'El ticket no se imprime', steps: ['Revisa que la impresora esté encendida, con papel y conectada.', 'Entra a Equipos e imprime una prueba.', 'Cuando funcione, reimprime el ticket desde Ventas. La venta ya quedó cobrada: no la repitas.'] },
    { id: 'cambiar', ic: 'settings', q: 'Usar este equipo con otra empresa u otro Runly', steps: ['Cierra la caja y espera a que se envíen todas las ventas.', 'Entra a Más > Configuración de la caja.', 'Guarda tu configuración si quieres conservar impresoras y lectores.', 'Pulsa Empezar de cero y conecta la caja como si fuera nueva.'] },
  ]
  let d = null
  function open(id = null) {
    d?.close()
    const box = h('dialog.dialog', { attrs: { 'aria-label': 'Ayuda' } }), body = h('div.dialog-body'), head = h('h2', {}, 'Ayuda'), sub = h('p', {}, 'Funciona aunque no haya internet')
    d = box
    const list = () => { head.textContent = 'Ayuda'; sub.textContent = 'Funciona aunque no haya internet'; body.replaceChildren(h('div.help-list', {}, TOPICS.map((t) => h('button.help-q', { type: 'button', onclick: () => topic(t) }, icon(t.ic), h('span', {}, t.q), icon('chevron-right', 18))))) }
    const topic = (t) => {
      head.textContent = t.q; sub.textContent = 'Paso a paso'
      body.replaceChildren(h('ol.help-steps', {}, t.steps.map((s) => h('li', {}, s))), t.note ? h('div.note', {}, icon('info', 18), h('span', {}, t.note)) : null,
        h('div.row', {}, btn('Ver todas las preguntas', list), t.act ? btn(t.act[0], () => { box.close(); t.act[1]() }, { kind: 'primary' }) : null))
      body.scrollTop = 0
    }
    box.append(h('div.dialog-in', {}, h('header', {}, h('span.dialog-ic', {}, icon('life-buoy', 22)), h('div', {}, head, sub), h('button.iconbtn', { type: 'button', onclick: () => box.close(), attrs: { 'aria-label': 'Cerrar' } }, icon('x'))), body))
    box.onclose = () => { box.remove(); if (d === box) d = null }
    const t = TOPICS.find((x) => x.id === id); if (t) topic(t); else list()
    document.getElementById('app').append(box); box.showModal()
  }
  for (const e of document.querySelectorAll('[data-help]')) e.replaceWith(h('button.linkbtn', { type: 'button', textContent: 'Ayuda', onclick: () => open(e.dataset.help || null) }))
  window.runlyHelp = { open, topics: TOPICS.map((t) => t.id) }
})()
