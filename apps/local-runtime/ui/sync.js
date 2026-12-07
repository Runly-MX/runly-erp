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
    ACK_INVALID: 'confirmacion no verificable; se reenviara', NO_ANSWER: 'sin respuesta; se reenviara', SESSION_PENDING: 'espera la apertura de su caja', SALES_PENDING: 'el corte espera sus ventas' }
  const reason = (code) => (code ? REASONS[code] ?? (code.startsWith('AUTH_PAUSED') ? 'pausado: la instancia rechazo la autorizacion' : code.startsWith('HTTP_') ? `error de la instancia (${code.slice(5)})` : code) : '')
  const RECOVERY = { TOKEN_BAD_SIGNATURE: 'La autorizacion no esta firmada por esta instancia.', TOKEN_UNKNOWN_KEY: 'La autorizacion no esta firmada por esta instancia.', TOKEN_MALFORMED: 'La autorizacion esta incompleta.',
    TOKEN_OTHER_DEVICE: 'La autorizacion es para otra terminal.', TOKEN_EXPIRED: 'La autorizacion vencio: pide una nueva en el ERP.', TOKEN_INVALID: 'La autorizacion no es valida.', RECOVERY_USED: 'Esa autorizacion ya se uso con otro paquete.',
    RECOVERY_EXPIRED: 'La autorizacion vencio en la instancia.', UNREACHABLE: 'Sin conexion con la instancia: guarda el paquete y subelo en el ERP.', REPLY_LOST: 'Respuesta perdida: reenvia el mismo paquete.' }
  let busy = false

  function render(c, revoked) {
    const s = c ?? {}
    const bad = s.reconcile > 0 || s.rejected > 0
    const p = $('commercePill')
    p.textContent = revoked ? 'Terminal revocada: ventas pendientes requieren recuperacion' : `Por consolidar: ${s.pending ?? 0} · esperando: ${s.waiting ?? 0} · en conciliacion: ${s.reconcile ?? 0} · rechazadas: ${s.rejected ?? 0}`
    p.className = `pill ${revoked || bad ? 'bad' : s.pending || s.waiting ? 'warn' : 'ok'}`
    $('commerceInfo').textContent = `Consolidadas: ${s.consolidated ?? 0} · ventas sin consolidar: ${s.salesPending ?? 0} · pendiente mas antigua: ${when(s.oldestPendingAt)} · ultima confirmacion: ${when(s.lastAckAt)}${s.lastError ? ` · ultimo intento: ${reason(s.lastError)}` : ''}`
    $('recoveryBox').hidden = !revoked
  }

  async function refresh(st) {
    if (!$('commercebar') || st?.appId !== 'runly.pos' || !st.deviceId) return
    $('commercebar').hidden = false
    const r = await invoke('commerce_status').catch(() => null)
    render(r?.status, Boolean(st.revoked || r?.revoked))
  }

  async function syncNow(manual) {
    const url = $('instanceUrl').value.trim()
    if (!url || busy || !navigator.onLine) { if (manual && !url) $('commerceMsg').textContent = 'Indica la URL de la instancia.'; return }
    busy = true
    $('commerceSync').disabled = true
    try {
      localStorage.setItem(KEY, url)
      const r = await invoke('sync_run', { baseUrl: url, real: true })
      const c = r?.summary?.commerce ?? {}
      $('commerceMsg').textContent = c.error ? `Sincronizacion: ${reason(c.error)}` : `Sincronizado: ${c.acknowledged ?? 0} consolidadas, ${c.waiting ?? 0} en espera, ${c.reconcile ?? 0} en conciliacion.`
    } catch (err) { $('commerceMsg').textContent = `Sincronizacion: ${err}` } finally { busy = false; $('commerceSync').disabled = false; window.runly.refresh() }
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
