// Live reads stay in memory; the native intent/result store is the only local recovery source.
(() => {
  const $ = (id) => document.getElementById(id)
  const P = window.runlyPos
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const [k, v] of Object.entries(props)) if (k.startsWith('aria-')) e.setAttribute(k, v); e.append(...kids); return e }
  const button = (text, onclick) => el('button', { type: 'button', className: 'secondary', textContent: text, onclick })
  const invoke = async (cmd, args) => { const r = await window.runly.invoke(cmd, args); if (r?.ok === false) throw r; return r }
  const watch = (p) => (window.runlyHub ? window.runlyHub.watch(p) : p)
  const read = async (kind, arg, query = {}) => (await invoke('edge_read', { kind, arg, query })).edge
  const when = (at) => at ? new Date(at).toLocaleString('es-MX') : '—'
  const states = { CONFIRMED_EDGE: 'Confirmada por Edge', REJECTED_EDGE: 'Rechazada por Edge', PENDING_VERIFICATION: 'Resultado pendiente de verificar', IN_RECONCILIATION: 'Requiere revisión administrativa' }
  let identity = null, kind = null, after = null, next = null, busy = false, queued = false, last = null, lastUser = null
  const canReturn = () => identity?.grant?.users?.find((u) => u.userId === identity.operator)?.capabilities?.includes('pos.return.create')
  const message = (text) => { $('edgeWorkspaceMessage').textContent = text }
  async function detail(id) {
    try {
      if (!canReturn()) { await window.runlyDocs.showSale(id); return }
      const { sale } = await read('sale', id)
      const body = $('edgeWorkspaceBody'); body.textContent = ''
      body.append(el('strong', { textContent: `Venta ${sale.folio} · caja de origen ${sale.terminalId}` }), el('p', { textContent: `${sale.total} ${sale.currency} · devuelto ${sale.refunded} · ${sale.status}` }))
      const ul = el('ul')
      for (const l of sale.lines) ul.append(el('li', { textContent: `${l.name}${l.sku ? ` (${l.sku})` : ''} · vendidas ${l.quantity} · devueltas ${l.returnedQuantity} · importe histórico ${l.totalAmount} · descuento ${l.discountAmount} · impuesto ${l.taxAmount}` }))
      for (const r of sale.refunds ?? []) ul.append(el('li', { textContent: `Devolución ${r.folio} · ${r.receipt?.totals?.totalAmount ?? ''} · caja ${r.receipt?.terminalId ?? ''} · motivo ${r.receipt?.reason?.label ?? ''}` }))
      body.append(ul, button('Devolver esta venta', () => window.runlyRefund.start(sale.saleId)))
      message(`Consulta autorizada al Edge · ${when(Date.now())}`)
    } catch (e) { message(P.explain(e)) }
  }
  async function session(id, cursor = null) {
    try {
      const r = await read('session', id, { after: cursor, limit: 50 })
      const body = $('edgeWorkspaceBody'); body.textContent = ''
      body.append(el('strong', { textContent: `Sesión ${id} · caja ${r.terminalId} · ${r.status}` }))
      const ul = el('ul')
      for (const m of r.movements) ul.append(el('li', { textContent: `${when(m.at)} · ${m.kind} · ${m.amount} · ${m.reason ?? ''} · operador ${m.operatorId}` }))
      if (r.close) ul.append(el('li', { textContent: `Corte: esperado ${r.close.summary?.expected} · contado ${r.close.counted} · diferencia ${r.close.difference} · cerrado ${when(r.close.closedAt)}` }))
      body.append(ul)
      if (r.nextAfter) body.append(button('Más movimientos', () => session(id, r.nextAfter)))
      message(r.close ? 'Corte confirmado por Edge.' : 'La sesión no tiene un corte confirmado.')
    } catch (e) { message(P.explain(e)) }
  }
  async function recover(item) {
    try {
      const result = await watch(item.kind === 'SALE' ? invoke('edge_sale_commit', { saleId: item.entityId }) : invoke('edge_refund', { action: 'recover', args: { attemptId: item.attemptId } }))
      await load(false)
      message(`${states[result.state] ?? result.state}. Se consultó la identidad original. Nunca entregues efectivo otra vez por recuperar un resultado.`)
      window.runly.refresh()
    } catch (e) { message(P.explain(e)) }
  }
  async function preview(item) {
    try { const p = await window.runlyDocs.preview(item.kind, item.entityId); if (p) { $('edgeWorkspaceBody').textContent = ''; $('edgeWorkspaceBody').append(p) } } catch (e) { message(P.explain(e)) }
  }
  async function load(reset = true) {
    if (!kind || !identity?.operator) return
    if (busy) { if (reset) queued = true; return }
    if (reset) after = null
    busy = true; $('edgeRefresh').disabled = true
    const requestedUser = identity.operator
    try {
      const query = { after, limit: 50, search: $('edgeSearch').value.trim() }
      const r = kind === 'operations' ? await invoke('pos_till', { action: 'edgeOperations', args: { after, limit: 50 } }) : await read(kind, ['history', 'sessions'].includes(kind) ? $('edgeScope').value : null, query)
      if (identity.operator !== requestedUser) return
      const body = $('edgeWorkspaceBody'); body.textContent = ''
      const ul = el('ul')
      for (const item of r.items ?? []) {
        const row = el('li')
        if (kind === 'inventory') row.append(el('span', { className: 'line-name', textContent: `${item.name} ${item.variantLabel ?? ''} · SKU ${item.sku ?? '—'} · código ${item.barcode ?? '—'} · disponibles ${item.sellable} · ${item.available ? 'Disponible' : 'No vendible'} (${item.status})` }))
        else if (kind === 'history') row.append(el('span', { className: 'line-name', textContent: `${item.folio} · ${when(item.paidAt)} · caja ${item.terminalId} · operador ${item.operatorId} · ${item.total} ${item.currency} · ${item.status} · devuelto ${item.refunded}` }), button('Ver venta y devoluciones', () => detail(item.saleId)))
        else if (kind === 'sessions') row.append(el('span', { className: 'line-name', textContent: `${when(item.openedAt)} · caja ${item.terminalId} · operador ${item.operatorId} · ${item.status} · fondo ${item.opening} · contado ${item.counted ?? '—'}` }), button('Ver movimientos y corte', () => session(item.sessionId)))
        else {
          row.append(el('span', { className: 'line-name', textContent: `${item.kind === 'SALE' ? 'Venta' : 'Devolución'} · ${when(item.at)} · ${item.total} · caja ${item.terminalId} · intento ${item.attemptId} · ${states[item.state] ?? item.state}${item.folio ? ` · folio ${item.folio}` : ''}${item.error ? ` · ${item.error}` : ''}${item.cashIncident ? ' · INCIDENCIA: efectivo entregado con resultado incierto' : ''}` }))
          if (item.recoverable) row.append(button('Consultar resultado original', () => recover(item)))
          if (item.state === 'CONFIRMED_EDGE') row.append(button('Ver comprobante', () => preview(item)))
          if (item.kind === 'REFUND' && item.recoverable) row.append(button('Reportar efectivo entregado', () => window.runlyRefund.reportIncident(item.attemptId, body)))
        }
        ul.append(row)
      }
      if (!ul.children.length) ul.append(el('li', { textContent: 'Sin resultados para esta consulta autorizada.' }))
      body.append(ul); next = r.nextAfter ?? r.next ?? null; $('edgeNext').hidden = !next
      last = r.serverTime ?? Date.now()
      message(kind === 'operations' ? 'Intenciones y resultados persistidos en esta caja. Consultar no genera otro cobro ni reembolso.' : `Consulta al Edge: ${when(last)}${kind === 'inventory' ? '. No reserva unidades ni autoriza una venta.' : ''}`)
    } catch (e) { message(`${P.explain(e)}${last ? ` · Datos de la última consulta: ${when(last)}; pueden estar desactualizados.` : ''}`) }
    finally { busy = false; $('edgeRefresh').disabled = false; if (queued) { queued = false; load(true) } }
  }
  // F03-D: supervised contingency. The register shows its state; activating needs a supervisor PIN on this register.
  const CONTINGENCY = { EDGE_CONNECTED: 'Conectada al Edge', EDGE_UNREACHABLE: 'Edge no disponible', RECOVERY_REQUIRED: 'Requiere recuperación', CONTINGENCY_READY: 'Lista para contingencia',
    CONTINGENCY_ACTIVE: 'Contingencia activa: ventas locales dentro del cupo reservado', RECONCILING: 'Entregando ventas de contingencia al Edge', EDGE_RESTORED: 'Edge restablecido', BLOCKED: 'Bloqueada: hay operaciones sin resultado confirmado' }
  const REASONS = { NO_CONTINGENCY_GRANT: 'sin cupo de contingencia preparado', UNKNOWN_RESULTS_PENDING: 'espera el resultado de operaciones enviadas', LEASE_FROM_BEFORE_RESTORE: 'folios de antes de una restauración' }
  async function contingency(quiet = false) {
    kind = null
    const body = $('edgeWorkspaceBody'); body.textContent = ''
    try {
      const s = await invoke('edge_contingency_status')
      body.append(el('strong', { textContent: CONTINGENCY[s.state] ?? s.state }), el('p', { textContent: `${s.reason ? `Motivo: ${REASONS[s.reason] ?? s.reason}. ` : ''}Cupos vigentes: ${s.grant?.quotas ?? 0} · folios de contingencia disponibles: ${s.grant?.leaseRemaining ?? 0}` }))
      const act = async (cmd, args, ok) => { try { const r = await invoke(cmd, args); window.runly.refresh(); await contingency(true); message(ok(r)) } catch (e) { message(P.explain(e)) } }
      if (s.state === 'EDGE_CONNECTED') body.append(button('Preparar contingencia', () => act('edge_contingency_prepare', {}, () => 'Cupo y folios de contingencia instalados en esta caja.')))
      if (s.state === 'CONTINGENCY_READY') body.append(button('Activar con supervisor', async () => {
        const u = await P.ask('ID de supervisor', false, body); const p = u && await P.ask('PIN del supervisor', true, body) // asked where the person is: the connection screen
        if (u && p) await act('edge_contingency_activate', { args: { approver: { userId: u, pin: p } } }, (r) => r.ok === false ? P.explain(r) : 'Contingencia activa. Las devoluciones quedan bloqueadas hasta volver al Edge.')
      }))
      if (['CONTINGENCY_ACTIVE', 'RECONCILING'].includes(s.state)) body.append(button('Volver al Edge', () => act('edge_contingency_return', {}, (r) => CONTINGENCY[r.state] ?? r.state)))
      if (!quiet) message('Estado de contingencia consultado en esta caja.') // F03-E: an action's result stays on screen
    } catch (e) { message(P.explain(e)) }
  }
  $('edgeContingency').onclick = () => contingency()
  function choose(k) { kind = k; last = null; $('edgeSearch').hidden = !['inventory', 'history'].includes(k); $('edgeScope').disabled = !['history', 'sessions'].includes(k); load(true) }
  $('edgeHistory').onclick = () => choose('history')
  $('edgeInventory').onclick = () => choose('inventory')
  $('edgeSessions').onclick = () => choose('sessions')
  $('edgeConfirmations').onclick = () => choose('operations')
  $('edgeRefresh').onclick = () => load(false)
  $('edgeFirst').onclick = () => load(true)
  $('edgeNext').onclick = () => { after = next; load(false) }
  $('edgeScope').onchange = () => load(true)
  $('edgeSearch').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); load(true) } }
  window.runlyRefreshed.push((s) => {
    identity = s; $('edgeWorkspace').hidden = !s.edge || !s.operator
    if (lastUser !== s.operator) { lastUser = s.operator; last = null; kind = null; $('edgeWorkspaceBody').textContent = ''; $('edgeScope').value = 'terminal'; message('Elige una consulta.'); $('edgeNext').hidden = true }
    $('edgeScope').options[1].disabled = !canReturn()
  })
  setInterval(() => { if (kind === 'inventory' && !document.hidden && !$('edgeWorkspace').hidden) load(false) }, 5000)
})()
