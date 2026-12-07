// F02-F: diagnostics for authorized support. Available before provisioning and without an operator session.
// The report is sanitized by construction: it is built from an allow-list of fields, never by dumping state.
// It carries no PIN, token, key, credential, user name or id, and no sale contents (counts and states only).
(() => {
  const { invoke } = window.runly
  const $ = (id) => document.getElementById(id)
  const tail = (v) => (typeof v === 'string' && v.length > 6 ? `...${v.slice(-6)}` : v ?? null)
  const iso = (t) => (t ? new Date(t).toISOString() : null)

  async function build() {
    const [info, id, sync, com] = await Promise.all(['app_info', 'identity_status', 'sync_status', 'commerce_status'].map((c) => invoke(c).catch((e) => ({ error: String(e) }))))
    const users = id.grant?.users ?? []
    const st = sync?.status ?? {}
    const c = com?.status ?? {}
    return {
      kind: 'runly.pos-diagnostics/v1', generatedAt: new Date().toISOString(),
      app: { product: info.product, version: info.version, identifier: info.identifier, build: info.build, appId: info.appId, localSchema: info.localSchema, sqlite: info.sqlite, protocols: info.protocols, tls: info.tls },
      os: { userAgent: navigator.userAgent, online: navigator.onLine, language: navigator.language, screen: `${screen.width}x${screen.height}@${devicePixelRatio}` },
      identity: { provisioned: !!id.provisioned, revoked: !!id.revoked, device: tail(id.deviceId), company: tail(id.companyId), instance: tail(id.instanceId), clockRollback: !!id.clockRollback,
        grant: id.grant ? { serial: id.grant.serial, issuedAt: iso(id.grant.iat), expiresAt: iso(id.grant.exp), capabilities: id.grant.capabilities?.length ?? 0, operators: users.length, enrolled: users.filter((u) => u.enrolled).length } : null,
        operatorSignedIn: !!id.operator, protectedStorage: id.protectedStorage, auditIntact: id.auditIntact },
      storage: id.storage ? { ok: id.storage.ok, schemaVersion: id.storage.schemaVersion, error: id.storage.error ?? null } : null,
      catalog: { state: st.projection?.state ?? null, items: st.catalogItems ?? null, completedAt: iso(st.projection?.completedAt), lastAckAt: iso(st.lastAckAt), reconcile: st.reconcile ?? null },
      commerce: { pending: c.pending, waiting: c.waiting, reconcile: c.reconcile, rejected: c.rejected, consolidated: c.consolidated, salesPending: c.salesPending, oldestPendingAt: iso(c.oldestPendingAt), lastAckAt: iso(c.lastAckAt), lastError: c.lastError ?? null },
      localPending: id.pending ?? null,
      instanceUrlSet: !!localStorage.getItem('runly.instanceUrl'),
    }
  }

  async function open() {
    const box = $('diag')
    box.hidden = false
    const pre = $('diagOut')
    pre.textContent = 'Generando...'
    const report = await build()
    const text = JSON.stringify(report, null, 2)
    pre.textContent = text
    $('diagCopy').onclick = async () => { await navigator.clipboard.writeText(text).then(() => ($('diagMsg').textContent = 'Copiado. Envialo solo al soporte autorizado.'), () => ($('diagMsg').textContent = 'No se pudo copiar; selecciona el texto.')) }
    $('diagSave').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = `runly-pos-diagnostico-${Date.now()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }
  }

  $('diagOpen').onclick = open
  $('diagClose').onclick = () => { $('diag').hidden = true }
  window.runlyDiag = { build }
})()
