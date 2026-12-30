// Mercado Pago Point (Orders API), the only file that knows its format. Another provider is another file with these methods.
// Docs read 2026-12-30: mercadopago.com.mx/developers/en/docs/mp-point. Lab only: RUNLY_MP_API_BASE points at a simulator.
const BASE = 'https://api.mercadopago.com'
const TIMEOUT_MS = 12_000
// 423 and 5xx say nothing about the request having been applied: same as no answer.
const UNKNOWN = new Set([408, 423, 425])

/** `definite`: the provider refused it and nothing was created. Otherwise the result is unknown and must be asked again. */
export class CardProviderError extends Error {
  constructor(code, { definite = false, status = null } = {}) {
    super(code)
    this.name = 'CardProviderError'
    this.code = code
    this.definite = definite
    this.status = status
  }
}

function baseOf(env) {
  if (!env.RUNLY_MP_API_BASE) return BASE
  if (env.NODE_ENV === 'production') throw Error('RUNLY_MP_API_BASE_LAB_ONLY')
  return env.RUNLY_MP_API_BASE
}

const STATE = { created: 'WAITING', at_terminal: 'WAITING', action_required: 'WAITING', processed: 'APPROVED', failed: 'DECLINED', canceled: 'CANCELLED', expired: 'EXPIRED', refunded: 'REFUNDED' }

export function readOrder(order) {
  const pay = order?.transactions?.payments?.[0] ?? {}
  const state = STATE[order?.status]
  if (!order?.id || !state) throw new CardProviderError('BAD_ANSWER')
  const last4 = String(pay.card?.last_digits ?? '')
  return {
    externalId: String(order.id), state, detail: pay.status_detail ?? order.status_detail ?? null, currency: order.currency ?? null,
    paymentId: pay.id ? String(pay.id) : null, amount: String(pay.paid_amount ?? pay.amount ?? ''),
    last4: /^\d{4}$/.test(last4) ? last4 : null, brand: pay.payment_method?.id ? String(pay.payment_method.id).slice(0, 40) : null,
  }
}

export function createMercadoPagoPoint({ token, fetchImpl = fetch, env = process.env }) {
  async function call(method, path, { body, key, headers } = {}) {
    let res
    try {
      res = await fetchImpl(`${baseOf(env)}${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), body: body === undefined ? undefined : JSON.stringify(body),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(key ? { 'X-Idempotency-Key': key } : {}), ...headers } })
    } catch { throw new CardProviderError('NO_ANSWER') }
    const data = await res.json().catch(() => null)
    if (res.ok) return data
    const code = String(data?.errors?.[0]?.code ?? data?.errorKey ?? `http_${res.status}`)
    throw new CardProviderError(code, { status: res.status, definite: res.status < 500 && !UNKNOWN.has(res.status) && code !== 'idempotency_key_already_used' })
  }

  return {
    async listReaders() {
      const out = []
      for (let offset = 0; offset < 1000; offset += 50) {
        const page = await call('GET', `/terminals/v1/list?limit=50&offset=${offset}`)
        const rows = page?.data?.terminals
        if (!Array.isArray(rows)) throw new CardProviderError('BAD_ANSWER')
        out.push(...rows.map((t) => ({ externalId: String(t.id), mode: t.operating_mode ?? null })))
        if (rows.length < 50) break
      }
      return out
    },
    /** integrated: Runly sends the amount. Otherwise the terminal works on its own again. */
    setIntegrated: (externalId, integrated) => call('PATCH', '/terminals/v1/setup', { body: { terminals: [{ id: externalId, operating_mode: integrated ? 'PDV' : 'STANDALONE' }] } }),
    /** The same key and body return the order already created, so a lost answer is asked again with this same call. */
    charge: async ({ id, readerExternalId, amount }) => readOrder(await call('POST', '/v1/orders', { key: id, body: {
      type: 'point', external_reference: id, expiration_time: 'PT5M', description: 'Venta en Runly POS',
      transactions: { payments: [{ amount }] }, config: { point: { terminal_id: readerExternalId, print_on_terminal: 'seller_ticket' } } } })),
    status: async (externalId) => readOrder(await call('GET', `/v1/orders/${encodeURIComponent(externalId)}`)),
    cancel: (externalId, key) => call('POST', `/v1/orders/${encodeURIComponent(externalId)}/cancel`, { key, headers: { 'x-allow-cancelable-status': 'at_terminal' } }),
    async refund({ id, externalId, paymentId, amount, full }) {
      const r = await call('POST', `/v1/orders/${encodeURIComponent(externalId)}/refund`, { key: id, ...(full ? {} : { body: { transactions: [{ id: paymentId, amount }] } }) })
      const row = r?.transactions?.refunds?.[0]
      return { externalId: row?.id ? String(row.id) : null }
    },
    /** Only a virtual test terminal: what the customer would do on a real one. */
    simulate: (externalId, approved) => call('POST', `/v1/orders/${encodeURIComponent(externalId)}/events`, { body: approved
      ? { status: 'processed', payment_method_type: 'debit_card', payment_method_id: 'debvisa', status_detail: 'accredited' }
      : { status: 'failed', payment_method_type: 'debit_card', payment_method_id: 'debvisa', status_detail: 'insufficient_amount' } }),
  }
}

export const isTestReader = (externalId) => String(externalId).includes('__SBX')
