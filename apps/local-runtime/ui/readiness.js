// Readiness of a terminal, as a pure function shared by the Windows wizard, the Android shell and the web shell
// (plain script: sets the global `runlyReadiness`; node tests import it for the side effect). It only EXPLAINS the state: the Rust runtime
// remains the authority that refuses sales (no sale offline without valid authority, catalog and folios).
(function (factory) { globalThis.runlyReadiness = factory() })(() => {
  const HOUR = 3_600_000
  // identity: identity_status; sync: sync_status().status; extra: { online, folio (pos_cart folio), quotasError, mode: 'CENTRAL'|'AUTONOMOUS'|'EDGE' }
  function readiness(identity, sync, extra = {}) {
    const items = []
    const add = (key, label, ok, detail, fix = null, blocking = true) => items.push({ key, label, ok, detail, fix, blocking })
    const id = identity ?? {}
    add('identity', 'Caja vinculada', !!id.provisioned && !id.revoked,
      id.revoked ? 'La autorizacion de esta caja fue revocada.' : id.provisioned ? 'Vinculada a la empresa y sucursal.' : 'Esta caja aun no esta vinculada.',
      id.revoked ? 'Pide a un administrador que la vuelva a vincular.' : 'Vincula la caja con un administrador de la instancia.')
    const exp = id.grant?.exp
    const left = exp ? (exp - Date.now()) / HOUR : null
    add('authority', 'Autorizacion para vender sin conexion', left !== null && left > 0 && !id.clockRollback,
      id.clockRollback ? 'El reloj del equipo retrocedio.' : left === null ? 'Sin autorizacion vigente.' : left <= 0 ? 'La autorizacion vencio.' : left < 24 ? `Vence en ${Math.round(left)} h.` : `Vigente ${Math.round(left / 24)} dias.`,
      id.clockRollback ? 'Corrige la fecha y hora del equipo y conectate para renovar.' : 'Conectate a la instancia para renovar la autorizacion.')
    add('storage', 'Almacenamiento protegido', id.storage?.ok === true && id.auditIntact !== false,
      id.storage?.ok === false ? (id.storage.error ?? 'Error de almacenamiento.') : id.auditIntact === false ? 'La bitacora local no es consistente.' : 'Correcto.',
      'No sigas vendiendo: restaura un respaldo o contacta soporte.')
    const pj = sync?.projection
    add('catalog', 'Catalogo y reglas comerciales', pj?.state === 'COMPLETE' && (sync?.catalogItems ?? 0) > 0,
      pj?.state === 'COMPLETE' ? `${sync.catalogItems} articulos.` : pj?.state ? `Descarga ${String(pj.state).toLowerCase()}.` : 'Aun no se descarga.', 'Conectate y pulsa Reintentar descarga.')
    if (extra.folio !== undefined) {
      const s = extra.folio?.series ?? []
      const remaining = s.reduce((n, x) => n + (x.remaining ?? 0), 0)
      add('folio', 'Folios', s.length > 0 && remaining > 0, s.length === 0 ? 'Sin serie de folios.' : remaining > 0 ? `${remaining} folios disponibles.` : 'Se agotaron los folios.', 'Conectate para recibir un nuevo bloque de folios.')
    }
    if (extra.quotasError) add('quotas', 'Cupos de existencias', false, String(extra.quotasError), 'Conectate para actualizar los cupos; sin ellos solo vendes lo no controlado.', false)
    add('sync', 'Sincronizacion', !sync?.reconcile, sync?.reconcile ? 'Hay operaciones que requieren conciliacion.' : (sync?.counts?.pending ? `${sync.counts.pending} pendientes.` : 'Al dia.'), 'Un supervisor revisa la conciliacion en el ERP.', false)
    if (extra.mode === 'EDGE') add('edge', 'Servidor Edge', !!id.edge, id.edge ? `Vinculado a ${id.edge.name ?? 'Edge'}.` : 'Esta caja no esta vinculada a un Edge.', 'Vincula el Edge con su huella.')
    add('connection', 'Conexion', extra.online !== false, extra.online === false ? 'Sin red: solo opera con lo ya descargado.' : 'Disponible.', 'Revisa la red.', false)
    const blocking = items.filter((i) => i.blocking && !i.ok)
    // `ready`: may sell (online or offline) . `identity`/`authority` missing means the wizard must restart at the connect step.
    return { ready: blocking.length === 0, blocking, items, needsLink: !id.provisioned || !!id.revoked }
  }
  return { readiness }
})
