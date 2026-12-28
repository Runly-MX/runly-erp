// Readiness of a terminal, as a pure function shared by the Windows wizard, the Android shell and the web shell
// (plain script: sets the global `runlyReadiness`; node tests import it for the side effect). It only EXPLAINS the state: the Rust runtime
// remains the authority that refuses sales (no sale offline without valid authority, catalog and folios).
(function (factory) { globalThis.runlyReadiness = factory() })(() => {
  const HOUR = 3_600_000
  // identity: identity_status; sync: sync_status().status; extra: { online, folio (pos_cart folio), quotasError, mode: 'CENTRAL'|'AUTONOMOUS'|'EDGE' }
  function readiness(identity, sync, extra = {}) {
    const items = []
    const add = (key, label, ok, detail, fix = null, blocking = true, action = null) => items.push({ key, label, ok, detail, fix, blocking, action })
    const id = identity ?? {}
    add('identity', 'Caja conectada a Runly', !!id.provisioned && !id.revoked,
      id.revoked ? 'Desconectada desde Runly' : id.provisioned ? 'Conectada' : 'Aún sin conectar',
      id.revoked ? 'Un administrador puede volver a conectarla. Tus ventas siguen guardadas aquí.' : 'Un administrador la conecta con su cuenta.', true, 'link')
    const exp = id.grant?.exp
    const left = exp ? (exp - Date.now()) / HOUR : null
    add('authority', 'Permiso para vender', left !== null && left > 0 && !id.clockRollback,
      id.clockRollback ? 'La hora del equipo retrocedió' : left === null ? 'Sin permiso todavía' : left <= 0 ? 'Venció' : left < 24 ? `Vence en ${Math.max(1, Math.round(left))} h` : `Vigente ${Math.round(left / 24)} días`,
      id.clockRollback ? 'Corrige la fecha y la hora de este equipo; después renueva el permiso.' : 'Un administrador lo renueva con su cuenta, en un minuto. Hace falta internet.', true, 'renew')
    if (id.provisioned && !id.revoked) {
      const n = (id.grant?.users ?? []).filter((u) => u.enrolled).length
      add('cashiers', 'Personas con PIN', n > 0, n > 0 ? `${n}` : 'Nadie tiene PIN', 'Crea el PIN de al menos una persona para poder entrar.', true, 'pin')
    }
    add('storage', 'Datos guardados en este equipo', id.storage?.ok === true && id.auditIntact !== false,
      id.storage?.ok === false ? (id.storage.error ?? 'No se pueden leer') : id.auditIntact === false ? 'Hay registros que no coinciden' : 'Correctos',
      'Deja de vender en este equipo y pide ayuda a soporte: hay un respaldo para recuperarlos.')
    const pj = sync?.projection
    add('catalog', 'Productos y precios', pj?.state === 'COMPLETE' && (sync?.catalogItems ?? 0) > 0,
      pj?.state === 'COMPLETE' ? (sync.catalogItems > 0 ? `${sync.catalogItems} artículos` : 'Sin productos') : pj?.state ? 'Descarga incompleta' : 'Aún no se descargan',
      pj?.state === 'COMPLETE' ? 'Agrega productos con precio en Runly y vuelve a descargar.' : 'Revisa el internet y pulsa Reintentar descarga.')
    if (extra.folio !== undefined) {
      const s = extra.folio?.series ?? []
      const remaining = s.reduce((n, x) => n + (x.remaining ?? 0), 0)
      add('folio', 'Folios de venta', s.length > 0 && remaining > 0, s.length === 0 ? 'Sin folios' : remaining > 0 ? `${remaining} disponibles` : 'Se terminaron',
        s.length === 0 ? 'Créalos en Runly: Punto de venta > Administración > Cajas y pagos, botón "Sin serie". Después reintenta la descarga.' : 'Conecta la caja a internet para recibir más.')
    }
    if (extra.quotasError) add('quotas', 'Existencias reservadas', false, 'Sin actualizar', 'Conecta la caja para actualizarlas. Mientras tanto puedes vender lo que no lleva control de existencias.', false)
    add('sync', 'Ventas enviadas a Runly', !sync?.reconcile, sync?.reconcile ? 'Hay ventas por revisar' : (sync?.counts?.pending ? `${sync.counts.pending} por enviar` : 'Al día'), 'Un supervisor las revisa en Runly: Punto de venta > Conciliación.', false)
    if (extra.mode === 'EDGE') add('edge', 'Servidor local (Edge)', !!id.edge, id.edge ? `Conectado a ${id.edge.name ?? 'Edge'}` : 'Sin conectar', 'Conecta la caja con la huella del servidor local.')
    add('connection', 'Internet', extra.online !== false, extra.online === false ? 'Sin conexión' : 'Disponible', 'Puedes vender con lo que ya está descargado.', false)
    const blocking = items.filter((i) => i.blocking && !i.ok)
    // `ready`: may sell (online or offline) . `identity`/`authority` missing means the wizard must restart at the connect step.
    return { ready: blocking.length === 0, blocking, items, needsLink: !id.provisioned || !!id.revoked }
  }
  return { readiness }
})
