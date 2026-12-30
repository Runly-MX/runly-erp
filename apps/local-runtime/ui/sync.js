// F02-E: commercial synchronization panel of the till. Shows what is consolidated in the instance, what waits, what
// needs a person in the ERP, and (when the device is revoked) the supervised recovery. All authority is in Rust: the
// recovery token is verified there against the pinned trust; this file only moves text and files.
(() => {
  const { when: fmtWhen } = window.RunlyPosUI
  const { invoke } = window.runly
  const $ = (id) => document.getElementById(id)
  const KEY = 'runly.instanceUrl'
  const AUTO_MS = 60_000
  const when = (t) => (t ? fmtWhen(t) : 'nunca')
  const REASONS = { UNREACHABLE: 'sin conexión con Runly', SCHEMA_INCOMPATIBLE: 'tu Runly necesita actualizarse; las ventas quedan guardadas en esta caja', TLS_CERTIFICATE_REJECTED: 'no pudimos comprobar que ese servidor sea el tuyo; no se envió nada', TIMEOUT: 'Runly tardó en responder; se reintenta solo', REPLY_LOST: 'se cortó la respuesta; se reenvía sin duplicar', REVOKED: 'esta caja fue desconectada desde Runly',
    INSTANCE_URL_MISSING: 'falta escribir la dirección de tu Runly aquí arriba; las ventas siguen guardadas', INSTANCE_MISMATCH: 'esa dirección no es la guardada; no se envió nada. Si tu Runly cambió de dirección, un supervisor lo autoriza abajo',
    INSTANCE_URL_REFUSED: 'ahí no reconocen a esta caja; se conserva la dirección anterior', APPROVER_PIN: 'PIN de supervisor incorrecto o bloqueado', APPROVER_NOT_AUTHORIZED: 'ese usuario no puede autorizar el cambio', SUPERVISOR_MUST_DIFFER: 'autoriza otra persona, no quien opera la caja',
    ACK_INVALID: 'no se pudo comprobar la confirmación; se reenvía', NO_ANSWER: 'sin respuesta; se reenvía', SESSION_PENDING: 'espera la apertura de su caja', SALES_PENDING: 'el corte espera sus ventas' }
  const reason = (code) => (code ? REASONS[code] ?? (code.startsWith('AUTH_PAUSED') ? 'en pausa: Runly no aceptó el permiso de esta caja' : code.startsWith('HTTP_') ? `Runly respondió con un error (${code.slice(5)})` : code) : '')
  const RECOVERY = { TOKEN_BAD_SIGNATURE: 'Esa autorización no es de tu Runly.', TOKEN_UNKNOWN_KEY: 'Esa autorización no es de tu Runly.', TOKEN_MALFORMED: 'La autorización está incompleta: cópiala completa.',
    TOKEN_OTHER_DEVICE: 'Esa autorización es para otra caja.', TOKEN_EXPIRED: 'La autorización venció: pide una nueva en Runly.', TOKEN_INVALID: 'La autorización no es válida.', RECOVERY_USED: 'Esa autorización ya se usó.',
    RECOVERY_EXPIRED: 'La autorización venció: pide una nueva en Runly.', UNREACHABLE: 'Sin conexión con Runly: guarda el archivo y súbelo desde otro equipo.', REPLY_LOST: 'Se cortó la respuesta: envíalo otra vez, no se duplica.' }
  let busy = false
  let edge = null // F03-A: set when this till was linked to a Runly Edge (local server of the outlet)
  const EDGE_REASONS = { UNREACHABLE: 'El servidor local no está disponible; las ventas quedan guardadas en esta caja', TIMEOUT: 'el Edge no respondió a tiempo; las ventas quedan guardadas en esta caja',
    TLS_CERTIFICATE_REJECTED: 'el servidor no es el que está conectado a esta caja; no se envió nada', EDGE_AUTHORITY_NOT_IMPLEMENTED: 'el Edge todavía no consolida ventas; quedan guardadas en esta caja', EDGE_LINKED: 'esta caja solo se sincroniza con su Edge' }
  const why = (code) => (edge && EDGE_REASONS[code]) || reason(code)

  function render(c, revoked) {
    const s = c ?? {}
    const bad = s.reconcile > 0 || s.rejected > 0
    const p = $('commercePill')
    p.textContent = revoked ? 'Desconectada: recupera las ventas pendientes' : bad ? `${(s.reconcile ?? 0) + (s.rejected ?? 0)} por revisar` : s.pending || s.waiting ? `${(s.pending ?? 0) + (s.waiting ?? 0)} por enviar` : 'Todo enviado'
    p.className = `pill ${revoked || bad ? 'bad' : s.pending || s.waiting ? 'warn' : 'ok'}`
    $('commerceInfo').textContent = `Enviadas: ${s.consolidated ?? 0} · ventas por enviar: ${s.salesPending ?? 0} · última confirmación: ${when(s.lastAckAt)}${s.oldestPendingAt ? ` · la más antigua espera desde ${when(s.oldestPendingAt)}` : ''}${s.lastError ? ` · último intento: ${why(s.lastError)}` : ''}`
    $('recoveryBox').hidden = !revoked
    const n = (s.reconcile ?? 0) + (s.rejected ?? 0)
    $('commerceReview').hidden = !n || revoked
    $('commerceReview').textContent = `${n === 1 ? 'Un movimiento llegó' : `${n} movimientos llegaron`} a Runly y ${n === 1 ? 'necesita' : 'necesitan'} que alguien lo revise. No se pierde nada y puedes seguir vendiendo. Un supervisor lo resuelve en Runly: Punto de venta > Conciliación, donde se explica el motivo.`
  }

  async function refresh(st) {
    if (!$('commercebar') || st?.appId !== 'runly.pos' || !st.deviceId) return
    $('commercebar').hidden = false
    edge = st.edge ?? null
    // D1: the runtime keeps the instance address; this field only shows it (a device linked before D1 types it once).
    if (!edge && st.instanceUrl && !changing) { $('instanceUrl').value = st.instanceUrl; $('instanceUrl').readOnly = true; localStorage.setItem(KEY, st.instanceUrl) }
    urlEdit.hidden = Boolean(edge) || !st.instanceUrl || changing
    $('commerceTitle').textContent = edge ? 'Confirmación comercial con Edge' : 'Ventas enviadas a Runly'
    $('edgeInfo').hidden = !edge
    if (edge) {
      $('edgeInfo').textContent = `Conectado a Edge ${edge.name ?? edge.edgeId} (red local de la sucursal; no requiere internet)`
      $('instanceUrl').value = edge.base; $('instanceUrl').readOnly = true
      $('posAuthorityNotice').textContent = 'Edge es la autoridad comercial de esta sucursal. Cada venta o devolución requiere su confirmación. La consulta de disponibilidad no reserva existencias. No se necesita una instancia central en modo permanente.'
    }
    const r = await invoke('commerce_status').catch(() => null)
    render(r?.status, Boolean(st.revoked || r?.revoked))
  }

  async function syncNow(manual) {
    const url = $('instanceUrl').value.trim()
    if (busy || !navigator.onLine) return
    // An empty field still asks the runtime, which uses the stored address or answers INSTANCE_URL_MISSING on screen.
    busy = true
    $('commerceSync').disabled = true
    try {
      const r = await invoke('sync_run', { baseUrl: url, real: true })
      if (url) localStorage.setItem(KEY, url)
      const c = r?.summary?.commerce ?? {}
      $('commerceMsg').textContent = c.error ? `Sincronización: ${why(c.error)}` : `Sincronizado: ${c.acknowledged ?? 0} enviadas, ${c.waiting ?? 0} en espera, ${c.reconcile ?? 0} por revisar.`
    } catch (err) {
      const code = String(err).replace(/^Error: /, '')
      $('commerceMsg').textContent = `Sincronización: ${why(code)}`
      if (code === 'INSTANCE_MISMATCH' && manual) askChange()
    } finally { busy = false; $('commerceSync').disabled = false; window.runly.refresh() }
  }

  // AirFlow closure: the instance moved (new domain, proxy). A supervisor approves; Rust keeps the new address only if it
  // accepts this register's signed request, so a typo or another instance never replaces the stored one.
  let changing = false
  const urlEdit = Object.assign(document.createElement('button'), { type: 'button', id: 'instanceUrlEdit', className: 'secondary', textContent: 'Cambiar dirección', hidden: true })
  $('commerceSync').before(urlEdit)
  urlEdit.onclick = () => { changing = true; urlEdit.hidden = true; $('instanceUrl').readOnly = false; $('instanceUrl').select(); $('instanceUrl').focus() }
  function askChange() {
    $('urlChange')?.remove()
    const box = Object.assign(document.createElement('div'), { id: 'urlChange', className: 'alert' })
    const field = (id, label, type) => Object.assign(document.createElement('input'), { id, type, autocomplete: 'off', placeholder: label, ariaLabel: label })
    const who = field('urlChangeUser', 'ID de supervisor', 'text'), pin = field('urlChangePin', 'PIN del supervisor', 'password')
    const go = Object.assign(document.createElement('button'), { type: 'button', id: 'urlChangeGo', textContent: 'Autorizar cambio' })
    const cancel = Object.assign(document.createElement('button'), { type: 'button', className: 'secondary', textContent: 'Cancelar' })
    const msg = Object.assign(document.createElement('div'), { className: 'sub', role: 'status' })
    const row = Object.assign(document.createElement('div'), { className: 'row' }); row.style.marginTop = '8px'; row.append(who, pin, go, cancel)
    box.append(Object.assign(document.createElement('strong'), { textContent: 'Cambiar la dirección de tu Runly.' }), ' Un supervisor lo autoriza con su PIN. La caja guarda la nueva dirección solo si tu Runly la reconoce; las ventas no cambian.', row, msg)
    $('commerceMsg').after(box); who.focus()
    const close = () => { box.remove(); changing = false; window.runly.refresh() }
    cancel.onclick = close
    go.onclick = async () => {
      if (!who.value.trim() || !pin.value) { msg.textContent = 'Escribe el ID y el PIN del supervisor.'; return }
      go.disabled = true; msg.textContent = ''
      try {
        await invoke('sync_run', { baseUrl: $('instanceUrl').value.trim(), real: true, approver: { userId: who.value.trim(), pin: pin.value } })
        close(); $('commerceMsg').textContent = 'Dirección actualizada y caja sincronizada.'
      } catch (err) { pin.value = ''; msg.textContent = why(String(err).replace(/^Error: /, '')) } finally { go.disabled = false }
    }
    pin.onkeydown = (e) => { if (e.key === 'Enter') go.click() }
  }

  async function recover(mode) {
    const token = $('recoveryToken').value.trim()
    if (!token) { $('recoveryMsg').textContent = 'Pega la autorización que te dio un administrador desde Runly.'; return }
    const r = await invoke('commerce_recovery', { token, mode, baseUrl: $('instanceUrl').value.trim() || null }).catch((e) => ({ ok: false, reason: String(e) }))
    if (!r.ok) { $('recoveryMsg').textContent = `${RECOVERY[r.reason] ?? r.reason}${r.ops != null ? ` (${r.ops} operaciones en el archivo)` : ''}`; if (r.reason === 'UNREACHABLE' || r.reason === 'REPLY_LOST') $('recoverySave').focus(); return }
    if (mode === 'file') {
      const blob = new Blob([JSON.stringify(r.package)], { type: 'application/json' })
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `runly-recuperacion-${r.recoveryId.slice(0, 8)}.json` })
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5_000)
      $('recoveryMsg').textContent = `Archivo cifrado con ${r.ops} operaciones. Súbelo en Runly: Punto de venta > Cajas conectadas.`
    } else {
      const b = r.summary?.byState ?? {}
      $('recoveryMsg').textContent = `Recuperación entregada: ${r.ops} operaciones. Aplicadas ${(b.APPLIED ?? 0) + (b.DUPLICATE ?? 0)}, por revisar ${b.RECONCILE ?? 0}, en espera ${b.WAITING_DEPENDENCY ?? 0}, rechazadas ${(b.REJECTED_INTEGRITY ?? 0) + (b.REJECTED_AUTH ?? 0)}.`
    }
    window.runly.refresh()
  }

  $('instanceUrl').value = localStorage.getItem(KEY) ?? ''
  $('commerceSync').onclick = () => syncNow(true)
  $('recoverySend').onclick = () => recover('network')
  $('recoverySave').onclick = () => recover('file')
  window.runlyRefreshed.push(refresh)
  // Automatic delivery while connected; the engine itself backs off per operation, so this is only a heartbeat.
  setInterval(() => { if (!$('commercebar').hidden && $('recoveryBox').hidden) syncNow(false) }, AUTO_MS)
  addEventListener('online', () => syncNow(false))
})()
