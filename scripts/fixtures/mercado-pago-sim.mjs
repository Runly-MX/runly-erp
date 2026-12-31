// A small Mercado Pago Point (Orders API) for tests and labs: same paths, keys and states as its documentation, no network.
//   import { createMercadoPagoSim } ...      sim.fetch goes in place of fetch
//   node scripts/fixtures/mercado-pago-sim.mjs 4899      the same over HTTP for a running API (RUNLY_MP_API_BASE)
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

export const SIM_TOKEN = 'APP_USR-lab-0000000000000000-lab'
export const SIM_READER = 'NEWLAND_N950__SBX0000001'

export function createMercadoPagoSim({ readers = [SIM_READER, 'PAX_A910__LAB0000002'] } = {}) {
  const terminals = readers.map((id) => ({ id, pos_id: 1, store_id: '1', external_pos_id: 'LAB', operating_mode: 'STANDALONE' }))
  const orders = new Map(), byKey = new Map()
  let seq = 0
  // drop: how many next calls lose their answer after being applied. down: calls that never arrive.
  const sim = { orders, terminals, drop: 0, down: 0, calls: [], token: SIM_TOKEN }
  // Like the real ones (a ULID): the last characters are what tells two operations apart.
  const id = (p) => `${p}01${String(++seq).padStart(4, '0')}${randomUUID().replaceAll('-', '').toUpperCase()}`.slice(0, 29)
  const err = (status, code, details) => [status, { errors: [{ code, message: code, ...(details ? { details } : {}) }] }]
  const pay = (o) => o.transactions.payments[0]
  const set = (o, status, detail = status) => { o.status = status; o.status_detail = detail; pay(o).status = status; pay(o).status_detail = detail }
  /** What the customer does on the terminal. */
  sim.act = (orderId, what, over = {}) => {
    const o = orders.get(orderId)
    if (what === 'approve') { set(o, 'processed', 'accredited'); Object.assign(pay(o), { paid_amount: pay(o).amount, payment_method: { id: 'debvisa', type: 'debit_card' }, card: { last_digits: '4242' }, ...over }) } else if (what === 'decline') set(o, 'failed', 'insufficient_amount')
    else set(o, what)
  }
  sim.last = () => [...orders.values()].at(-1)

  function handle(method, path, headers, body) {
    if (headers.authorization !== `Bearer ${sim.token}`) return err(401, 'invalid_credentials')
    const url = new URL(path, 'http://sim'), key = headers['x-idempotency-key']
    if (url.pathname === '/terminals/v1/list') return [200, { data: { terminals }, paging: { total: terminals.length, offset: 0, limit: 50 } }]
    if (url.pathname === '/terminals/v1/setup') { for (const t of body.terminals) terminals.find((x) => x.id === t.id).operating_mode = t.operating_mode; return [200, body] }
    if (method === 'POST' && url.pathname === '/v1/orders') {
      if (!key) return err(400, 'empty_required_header')
      if (byKey.has(key)) return [201, orders.get(byKey.get(key))]
      const terminal = terminals.find((t) => t.id === body.config.point.terminal_id)
      if (!terminal) return err(403, 'forbidden_checking_terminal_owner')
      const queued = [...orders.values()].find((o) => o.config.point.terminal_id === terminal.id && ['created', 'at_terminal'].includes(o.status))
      if (queued) return err(409, 'already_queued_order_on_terminal', [`order_id: ${queued.id}`])
      const o = { ...body, id: id('ORD'), currency: 'MXN', country_code: 'MEX', transactions: { payments: [{ id: id('PAY'), amount: body.transactions.payments[0].amount }], refunds: [] } }
      set(o, 'created'); orders.set(o.id, o); byKey.set(key, o.id)
      return [201, o]
    }
    const [, orderId, verb] = url.pathname.match(/^\/v1\/orders\/([^/]+)(?:\/(\w+))?$/) ?? []
    const o = orders.get(orderId)
    if (!o) return err(404, 'order_not_found')
    if (!verb) return [200, o]
    if (verb === 'cancel') {
      if (!['created', 'at_terminal'].includes(o.status)) return err(409, 'cannot_cancel_order')
      if (o.status === 'at_terminal' && headers['x-allow-cancelable-status'] !== 'at_terminal') return err(409, 'cannot_cancel_order')
      set(o, 'canceled', 'canceled_by_api'); return [200, o]
    }
    if (verb === 'events') { sim.act(orderId, body.status === 'processed' ? 'approve' : 'decline'); return [204, null] }
    if (verb === 'refund') {
      const done = byKey.get(key)
      if (done) return [201, { id: o.id, status: o.status, transactions: { refunds: [o.transactions.refunds.find((r) => r.id === done)] } }]
      const amount = Number(body?.transactions?.[0]?.amount ?? pay(o).amount)
      if (o.transactions.refunds.reduce((n, r) => n + Number(r.amount), amount) > Number(pay(o).amount)) return err(400, 'refund_amount_exceeds')
      const r = { id: id('REF'), transaction_id: pay(o).id, amount: amount.toFixed(2), status: 'processed' }
      o.transactions.refunds.push(r); byKey.set(key, r.id)
      return [201, { id: o.id, status: o.status, transactions: { refunds: [r] } }]
    }
    return err(404, 'not_found')
  }
  sim.request = (method, path, headers, body) => { sim.calls.push(`${method} ${path}`); return handle(method, path, headers, body) }
  sim.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    if (sim.down > 0) { sim.down--; throw new Error('ECONNREFUSED') }
    const low = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
    const u = new URL(url), [status, data] = sim.request(method, u.pathname + u.search, low, body ? JSON.parse(body) : null)
    if (sim.drop > 0) { sim.drop--; throw new Error('ETIMEDOUT') }
    return new Response(status === 204 ? null : JSON.stringify(data), { status })
  }
  return sim
}

export function serveMercadoPagoSim(port, sim = createMercadoPagoSim()) {
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    // Lab controls, outside the provider's paths: POST /lab {"act":"approve"|"decline"|"canceled"} on the last order; {"drop":1}; {"down":1}
    if (req.url === '/lab') { const b = JSON.parse(raw || '{}'); if (b.act) sim.act(sim.last().id, b.act); if (b.drop) sim.drop = b.drop; if (b.down) sim.down = b.down; return res.end(JSON.stringify({ orders: [...sim.orders.values()], terminals: sim.terminals })) }
    if (sim.down > 0) { sim.down--; return req.socket.destroy() }
    const [status, data] = sim.request(req.method, req.url, req.headers, raw ? JSON.parse(raw) : null)
    if (sim.drop > 0) { sim.drop--; return req.socket.destroy() }
    res.writeHead(status, { 'content-type': 'application/json' }).end(status === 204 ? '' : JSON.stringify(data))
  })
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ sim, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })))
}

if (process.argv[1]?.endsWith('mercado-pago-sim.mjs')) console.log((await serveMercadoPagoSim(Number(process.argv[2] ?? 4899))).url)
