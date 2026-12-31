// A small Clip PinPad for tests and labs: same paths and states as its documentation, no network. It has no refunds and no
// request keys, like the real one.   RUNLY_CLIP_API_BASE points a running lab API at serveClipSim().
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

export const CLIP_TOKEN = 'bGFiLWtleTpsYWItc2VjcmV0LTAwMDA='
export const CLIP_READER = 'P8LAB0000000001'

export function createClipSim() {
  const payments = new Map(), sim = { payments, token: CLIP_TOKEN, drop: 0, down: 0, open: true, calls: [] }
  const same = (p) => ({ pinpad_request_id: p.pinpad_request_id, reference: p.reference, amount: p.amount, serial_number_pos: p.serial_number_pos })
  const row = (p, status, amount) => ({ id: randomUUID(), transaction_id: randomUUID(), type: 'pos', amount: Number(amount), tip_amount: 0, status, currency: 'MXN', payment_method: { id: 'visa', type: 'debit_card', card: { bin: '424242', issuer: 'LAB', last_digits: '4242' } } })
  sim.last = () => [...payments.values()].at(-1)
  /** What happens on the terminal: take (the customer is paying), approve, decline, cancel, empty. */
  sim.act = (what, p = sim.last()) => {
    if (what === 'take') { p.status = 'IN_PROCESS'; return }
    p.status = 'COMPLETED'
    if (what === 'approve') { p.amount_paid = p.amount; p.rows.push(row(p, 'approved', p.amount)) } else if (what !== 'empty') p.rows.push(row(p, what === 'decline' ? 'declined' : 'cancelled', p.amount))
  }
  const removed = [400, { code: 'PAYMENT_REQUEST_ISSUE', message: 'Payment request removed' }]
  function handle(method, path, headers, body) {
    if (headers.authorization !== `Basic ${sim.token}`) return [401, null]
    const url = new URL(path, 'http://sim'), base = '/f2f/pinpad/v1/payment'
    if (url.pathname === '/f2f/pinpad/v1/devices/status') return [200, [{ serial_number: CLIP_READER, status: sim.open ? 'active' : 'inactive', device_model: 'Clip Ultra' }]]
    if (method === 'POST' && url.pathname === base) {
      if (!sim.open || [...payments.values()].some((p) => p.status === 'IN_PROCESS')) return [400, { code: 'ERR10_04', message: 'Terminal not available' }]
      if (typeof body.amount !== 'string' || !/^[\w-]{1,100}$/.test(body.reference)) return [400, { code: 'ERROR_BODY_STRUCTURE' }]
      const p = { ...body, pinpad_request_id: `pinpad-${randomUUID()}`, status: 'PENDING', amount_paid: '0.00', rows: [] }
      payments.set(p.pinpad_request_id, p); return [200, same(p)]
    }
    if (method === 'GET' && url.pathname === base) {
      const p = payments.get(url.searchParams.get('pinpadRequestId'))
      return p ? [200, { ...same(p), amount_paid: p.amount_paid, status: p.status, ...(headers['pinpad-include-detail'] === 'true' ? { detail: { results: p.rows } } : {}) }] : [404, null]
    }
    if (method === 'DELETE') {
      const key = url.pathname.split('/').at(-1), p = [...payments.values()].find((x) => x.status === 'PENDING' && [x.pinpad_request_id, x.serial_number_pos].includes(key))
      if (!p) return removed
      payments.delete(p.pinpad_request_id); return [200, same(p)]
    }
    return [404, null]
  }
  sim.request = (method, path, headers, body) => { sim.calls.push(`${method} ${path}`); return handle(method, path, headers, body) }
  sim.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    if (sim.down > 0) { sim.down--; throw new Error('ECONNREFUSED') }
    const u = new URL(url), [status, data] = sim.request(method, u.pathname + u.search, Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])), body ? JSON.parse(body) : null)
    if (sim.drop > 0) { sim.drop--; throw new Error('ETIMEDOUT') }
    return new Response(data === null ? null : JSON.stringify(data), { status })
  }
  return sim
}

export function serveClipSim(port = 0, sim = createClipSim()) {
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    const [status, data] = sim.request(req.method, req.url, req.headers, raw ? JSON.parse(raw) : null)
    res.writeHead(status, { 'content-type': 'application/json' }).end(data === null ? '' : JSON.stringify(data))
  })
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ sim, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })))
}
