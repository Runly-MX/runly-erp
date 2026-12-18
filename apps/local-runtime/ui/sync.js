// F02-E: commercial synchronization panel of the till. Shows what is consolidated in the instance, what waits, what
// needs a person in the ERP, and (when the device is revoked) the supervised recovery. All authority is in Rust: the
// recovery token is verified there against the pinned trust; this file only moves text and files.
(() => {
  const { invoke } = window.runly
  const $ = (id) => document.getElementById(id)
  const KEY = 'runly.instanceUrl'
  const AUTO_MS = 60_000
  const when = (t) => (t ? new Date(t).toLocaleString('es-MX') : 'nunca')
  const REASONS = { UNREACHABLE: 'sin conexion con la instancia', SCHEMA_INCOMPATIBLE: 'la instancia necesita actualizarse; las operaciones quedan guardadas en esta caja', TLS_CERTIFICATE_REJECTED: 'certificado de la instancia no valido para esta direccion; no se envio nada', TIMEOUT: 'la instancia no respondio a tiempo', REPLY_LOST: 'respuesta perdida; se reenviara igual', REVOKED: 'terminal revocada',
    INSTANCE_URL_MISSING: 'esta caja no tiene guardada la direccion de su instancia: escribela en Conexion; las ventas siguen guardadas aqui', INSTANCE_MISMATCH: 'esa direccion no es la guardada; no se envio nada. Si la instancia cambio de direccion, un supervisor autoriza el cambio abajo',
    INSTANCE_URL_REFUSED: 'esa direccion no acepto a esta caja: no es su instancia; se conserva la direccion anterior', APPROVER_PIN: 'PIN de supervisor incorrecto o bloqueado', APPROVER_NOT_AUTHORIZED: 'ese usuario no puede autorizar el cambio', SUPERVISOR_MUST_DIFFER: 'autoriza otra persona, no quien opera la caja',
    ACK_INVALID: 'confirmacion no verificable; se reenviara', NO_ANSWER: 'sin respuesta; se reenviara', SESSION_PENDING: 'espera la apertura de su caja', SALES_PENDING: 'el corte espera sus ventas' }
  const reason = (code) => (code ? REASONS[code] ?? (code.startsWith('AUTH_PAUSED') ? 'pausado: la instancia rechazo la autorizacion' : code.startsWith('HTTP_') ? `error de la instancia (${code.slice(5)})` : code) : '')
  const RECOVERY = { TOKEN_BAD_SIGNATURE: 'La autorizacion no esta firmada por esta instancia.', TOKEN_UNKNOWN_KEY: 'La autorizacion no esta firmada por esta instancia.', TOKEN_MALFORMED: 'La autorizacion esta incompleta.',
    TOKEN_OTHER_DEVICE: 'La autorizacion es para otra terminal.', TOKEN_EXPIRED: 'La autorizacion vencio: pide una nueva en el ERP.', TOKEN_INVALID: 'La autorizacion no es valida.', RECOVERY_USED: 'Esa autorizacion ya se uso con otro paquete.',
    RECOVERY_EXPIRED: 'La autorizacion vencio en la instancia.', UNREACHABLE: 'Sin conexion con la instancia: guarda el paquete y subelo en el ERP.', REPLY_LOST: 'Respuesta perdida: reenvia el mismo paquete.' }
  let busy = false
  let edge = null // F03-A: set when this till was linked to a Runly Edge (local server of the outlet)
  const EDGE_REASONS = { UNREACHABLE: 'Edge no disponible en la red local; las ventas quedan guardadas en esta caja', TIMEOUT: 'el Edge no respondio a tiempo; las ventas quedan guardadas en esta caja',
    TLS_CERTIFICATE_REJECTED: 'el servidor no presento el certificado del Edge vinculado; no se envio nada', EDGE_AUTHORITY_NOT_IMPLEMENTED: 'el Edge todavia no consolida ventas; quedan guardadas en esta caja', EDGE_LINKED: 'esta caja solo se sincroniza con su Edge' }
  const why = (code) => (edge && EDGE_REASONS[code]) || reason(code)

  function render(c, revoked) {
    const s = c ?? {}
    const bad = s.reconcile > 0 || s.rejected > 0
    const p = $('commercePill')
    p.textContent = revoked ? 'Terminal revocada: ventas pendientes requieren recuperacion' : `Por consolidar: ${s.pending ?? 0} · esperando: ${s.waiting ?? 0} · en conciliacion: ${s.reconcile ?? 0} · rechazadas: ${s.rejected ?? 0}`
    p.className = `pill ${revoked || bad ? 'bad' : s.pending || s.waiting ? 'warn' : 'ok'}`
    $('commerceInfo').textContent = `Consolidadas: ${s.consolidated ?? 0} · ventas sin consolidar: ${s.salesPending ?? 0} · pendiente mas antigua: ${when(s.oldestPendingAt)} · ultima confirmacion: ${when(s.lastAckAt)}${s.lastError ? ` · ultimo intento: ${why(s.lastError)}` : ''}`
    $('recoveryBox').hidden = !revoked
  }

  async function refresh(st) {
    if (!$('commercebar') || st?.appId !== 'runly.pos' || !st.deviceId) return
    $('commercebar').hidden = false
    edge = st.edge ?? null
    // D1: the runtime keeps the instance address; this field only shows it (a device linked before D1 types it once).
    if (!edge && st.instanceUrl && !changing) { $('instanceUrl').value = st.instanceUrl; $('instanceUrl').readOnly = true; localStorage.setItem(KEY, st.instanceUrl) }
    urlEdit.hidden = Boolean(edge) || !st.instanceUrl || changing
    $('commerceTitle').textContent = edge ? 'Confirmación comercial con Edge' : 'Sincronización con la instancia'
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
      $('commerceMsg').textContent = c.error ? `Sincronizacion: ${why(c.error)}` : `Sincronizado: ${c.acknowledged ?? 0} consolidadas, ${c.waiting ?? 0} en espera, ${c.reconcile ?? 0} en conciliacion.`
    } catch (err) {
      const code = String(err).replace(/^Error: /, '')
      $('commerceMsg').textContent = `Sincronizacion: ${why(code)}`
      if (code === 'INSTANCE_MISMATCH' && manual) askChange()
    } finally { busy = false; $('commerceSync').disabled = false; window.runly.refresh() }
  }

  // AirFlow closure: the instance moved (new domain, proxy). A supervisor approves; Rust keeps the new address only if it
  // accepts this register's signed request, so a typo or another instance never replaces the stored one.
  let changing = false
  const urlEdit = Object.assign(document.createElement('button'), { type: 'button', id: 'instanceUrlEdit', className: 'secondary', textContent: 'Cambiar direccion', hidden: true })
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
    box.append(Object.assign(document.createElement('strong'), { textContent: 'Cambiar la direccion de la instancia.' }), ' Un supervisor lo autoriza con su PIN. La caja guarda la nueva direccion solo si la instancia la acepta; las ventas no cambian.', row, msg)
    $('commerceMsg').after(box); who.focus()
    const close = () => { box.remove(); changing = false; window.runly.refresh() }
    cancel.onclick = close
    go.onclick = async () => {
      if (!who.value.trim() || !pin.value) { msg.textContent = 'Escribe el ID y el PIN del supervisor.'; return }
      go.disabled = true; msg.textContent = ''
      try {
        await invoke('sync_run', { baseUrl: $('instanceUrl').value.trim(), real: true, approver: { userId: who.value.trim(), pin: pin.value } })
        close(); $('commerceMsg').textContent = 'Direccion de la instancia actualizada y sincronizada.'
      } catch (err) { pin.value = ''; msg.textContent = why(String(err).replace(/^Error: /, '')) } finally { go.disabled = false }
    }
    pin.onkeydown = (e) => { if (e.key === 'Enter') go.click() }
  }

  async function recover(mode) {
    const token = $('recoveryToken').value.trim()
    if (!token) { $('recoveryMsg').textContent = 'Pega la autorizacion de recuperacion generada en el ERP.'; return }
    const r = await invoke('commerce_recovery', { token, mode, baseUrl: $('instanceUrl').value.trim() || null }).catch((e) => ({ ok: false, reason: String(e) }))
    if (!r.ok) { $('recoveryMsg').textContent = `${RECOVERY[r.reason] ?? r.reason}${r.ops != null ? ` (${r.ops} operaciones en el paquete)` : ''}`; if (r.reason === 'UNREACHABLE' || r.reason === 'REPLY_LOST') $('recoverySave').focus(); return }
    if (mode === 'file') {
      const blob = new Blob([JSON.stringify(r.package)], { type: 'application/json' })
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `runly-recuperacion-${r.recoveryId.slice(0, 8)}.json` })
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5_000)
      $('recoveryMsg').textContent = `Paquete cifrado con ${r.ops} operaciones. Subelo en el ERP: Identidad > Dispositivos offline > Recuperacion.`
    } else {
      const b = r.summary?.byState ?? {}
      $('recoveryMsg').textContent = `Recuperacion entregada: ${r.ops} operaciones. Aplicadas ${(b.APPLIED ?? 0) + (b.DUPLICATE ?? 0)}, en conciliacion ${b.RECONCILE ?? 0}, en espera ${b.WAITING_DEPENDENCY ?? 0}, rechazadas ${(b.REJECTED_INTEGRITY ?? 0) + (b.REJECTED_AUTH ?? 0)}.`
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
