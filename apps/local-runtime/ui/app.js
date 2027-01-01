const { when: fmtWhen } = window.RunlyPosUI
// Packaged local shell (reference terminal). All authority is in Rust: this file only shows state and sends
// intents. The lab drives the same commands through window.runly.
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
const $ = (id) => document.getElementById(id)
let selected = null
const pill = (id, text, cls = '') => { const e = $(id); e.textContent = text; e.className = `pill ${cls}` }
const when = (t) => (t ? fmtWhen(t) : 'nunca')
const newOpId = () => crypto.randomUUID()
let isPos = false
let bootTries = 0
// Product builds ship without the development section (scripts/build-pos.mjs strips it): every dev element is optional.
const dev = !!$('devmain')
const out = (text) => { if (dev) $('out').textContent = text }
const hide = (id, v) => { const e = $(id); if (e) e.hidden = v }
let pendingOpId = null // one id per intent: a double click or a retry after an error reuses it

async function call(cmd, args) {
  try {
    const result = await invoke(cmd, args)
    out(JSON.stringify(result, null, 2))
    return result
  } catch (err) {
    out(`Error: ${err}`)
    throw err
  } finally {
    refresh()
  }
}

async function refresh() {
  try {
    const s = await invoke('identity_status')
    window.runly.identity = s
    isPos = s.appId === 'runly.pos'
    hide('prep', !isPos)
    hide('devmain', isPos)
    if ($('pos')) $('pos').hidden = !isPos
    hide('register', isPos)
    hide('qty', isPos)
    pill('p-device', `Dispositivo: ${s.deviceId ? s.deviceId.slice(-6) : 'sin conectar'}`, s.provisioned ? 'ok' : 'warn')
    pill('p-company', `Empresa: ${s.companyId ? s.companyId.slice(-6) : '-'}`)
    pill('p-operator', `Operador: ${s.operator ? s.operator.slice(-6) : 'sin sesión'}`, s.operator ? 'ok' : '')
    pill('p-conn', `Internet: ${navigator.onLine ? 'disponible' : 'sin conexión'}`, navigator.onLine ? 'ok' : 'warn')
    pill('p-pending', s.pending ? `Por enviar: ${s.pending}` : 'Nada por enviar', s.pending ? 'warn' : 'ok')
    const exp = s.grant?.exp
    const left = exp ? Math.round((exp - Date.now()) / 3_600_000) : null
    pill('p-grant', s.revoked ? 'Permiso: desconectada' : exp ? `Permiso: ${left <= 0 ? 'vencido' : left < 48 ? `vence en ${left} h` : `vigente ${Math.round(left / 24)} días`}` : 'Permiso: -', s.revoked || (left !== null && left < 24) ? 'bad' : 'ok')
    const st = s.storage
    $('p-storage').hidden = st.ok // only worth reading when something is wrong; support finds it in Diagnóstico
    pill('p-storage', st.ok ? `Almacenamiento: ok (v${st.schemaVersion})` : `Almacenamiento: ${st.error ?? 'error'}`, st.ok ? 'ok' : 'bad')
    if (s.provisioned) {
      const sync = await invoke('sync_status').catch(() => null)
      const stat = sync?.status
      const pj = stat?.projection
      if (isPos && pj) pill('p-sync', `Productos: ${pj.state === 'COMPLETE' ? `${stat.catalogItems} al ${when(pj.completedAt)}` : 'descarga incompleta'}`, pj.state === 'COMPLETE' ? 'ok' : 'bad')
      else pill('p-sync', stat ? `Sincronización: ${when(stat.lastAckAt)}${stat.reconcile ? ' (hay ventas por revisar)' : ''}` : 'Sincronización: -', stat?.reconcile ? 'bad' : '')
      if (dev) renderHistory(await invoke('local_history', { limit: 15 }).catch(() => null))
    }
    for (const f of window.runlyRefreshed) f(s)
  } catch (err) {
    out(`Error: ${err}`)
    // Nothing else repaints the start screen: without this retry one early failure left it there until the app was reopened.
    if ($('app').dataset.screen === 'boot') { if (++bootTries === 10) $('bootMsg').textContent = 'Está tardando más de lo normal. Si no abre, cierra la aplicación y vuelve a abrirla.'; setTimeout(refresh, 1000) }
  }
}

function renderHistory(h) {
  const ul = $('history')
  ul.textContent = ''
  for (const it of h?.items ?? []) {
    const li = document.createElement('li')
    li.textContent = `#${it.seq} ${it.type} ${it.payload?.sku ?? ''} x${it.payload?.qty ?? ''} - ${it.state}${it.lastError ? ` (${it.lastError})` : ''}`
    ul.append(li)
  }
}

async function search() {
  const r = await call('local_catalog_search', { query: $('q').value, limit: 8 }).catch(() => ({ items: [] }))
  const ul = $('results')
  ul.textContent = ''
  for (const it of r.items ?? []) {
    const li = document.createElement('li')
    li.textContent = `${it.sku} ${it.name}${it.variantLabel ? ` (${it.variantLabel})` : ''} - ${(it.priceMinor / 100).toFixed(2)}${it.currency ? ` ${it.currency}` : ''}${it.active === false ? ' - INACTIVO' : ''}`
    li.onclick = () => { selected = it; $('selected').textContent = `Seleccionado: ${it.sku} ${it.name}`; pendingOpId = null }
    ul.append(li)
  }
}

window.runly = { invoke, call, refresh, newOpId }
window.runlyRefreshed = []
if (dev) {
$('login').onclick = () => call('identity_login', { userId: $('user').value.trim(), pin: $('pin').value })
$('logout').onclick = () => call('identity_logout')
$('search').onclick = search
$('q').onkeydown = (e) => { if (e.key === 'Enter') search() }
$('register').onclick = () => {
  if (!selected) return out('Selecciona un producto')
  pendingOpId ??= newOpId()
  call('local_sim_create', { opId: pendingOpId, code: selected.sku, qty: Number($('qty').value) }).then(() => { pendingOpId = null })
}
$('sync').onclick = () => call('sync_run', { baseUrl: $('syncUrl').value.trim(), real: isPos })
$('recover').onclick = () => call('identity_recover_export')
$('backup').onclick = () => call('storage_backup')
$('restore').onclick = () => call('storage_restore', { name: $('backupName').value.trim() })
$('verify').onclick = () => call('storage_verify')
}
addEventListener('online', refresh)
addEventListener('offline', refresh)
refresh()
