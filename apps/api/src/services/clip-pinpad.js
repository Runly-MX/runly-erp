// Clip PinPad API, the only file that knows its format. Docs read 2026-12-30: developer.clip.mx/reference (cp-pdv-*).
// Two limits of the provider shape this file: it has no request key, so a charge is never sent twice, and it has no refund
// for these charges, so money goes back from the Clip account. Lab only: RUNLY_CLIP_API_BASE points at a simulator.
import { CardProviderError } from './mercado-pago-point.js'

const BASE = 'https://api.payclip.io'
const PAYMENT = '/f2f/pinpad/v1/payment'
const TIMEOUT_MS = 12_000

function baseOf(env) {
  if (!env.RUNLY_CLIP_API_BASE) return BASE
  if (env.NODE_ENV === 'production') throw Error('RUNLY_CLIP_API_BASE_LAB_ONLY')
  return env.RUNLY_CLIP_API_BASE
}

export function readPayment(p) {
  if (!p?.pinpad_request_id || !['PENDING', 'IN_PROCESS', 'COMPLETED'].includes(p.status)) throw new CardProviderError('BAD_ANSWER')
  const rows = Array.isArray(p.detail?.results) ? p.detail.results : []
  const paid = rows.find((r) => r.status === 'approved')
  // Finished without a single transaction, or money without its detail, says nothing certain: a person looks.
  const state = p.status !== 'COMPLETED' ? 'WAITING' : paid ? 'APPROVED' : !rows.length || Number(p.amount_paid) > 0 ? 'REVIEW' : rows.some((r) => r.status === 'declined') ? 'DECLINED' : 'CANCELLED'
  const last4 = String(paid?.payment_method?.card?.last_digits ?? '')
  return {
    externalId: String(p.pinpad_request_id), state, detail: state === 'REVIEW' ? 'UNCONFIRMED' : rows.at(-1)?.status ?? null, currency: paid?.currency ?? null,
    paymentId: paid?.transaction_id ? String(paid.transaction_id) : null, amount: String(p.amount_paid ?? ''),
    last4: /^\d{4}$/.test(last4) ? last4 : null, brand: paid?.payment_method?.id ? String(paid.payment_method.id).slice(0, 40) : null,
  }
}

export function createClipPinpad({ token, fetchImpl = fetch, env = process.env }) {
  const credential = String(token).trim().replace(/^basic\s+/i, '')
  async function call(method, path, body) {
    let res
    try {
      res = await fetchImpl(`${baseOf(env)}${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), body: body === undefined ? undefined : JSON.stringify(body),
        headers: { Authorization: `Basic ${credential}`, 'Content-Type': 'application/json', 'Pinpad-Include-Detail': 'true' } })
    } catch { throw new CardProviderError('NO_ANSWER') }
    const data = await res.json().catch(() => null)
    if (res.ok) return data
    throw new CardProviderError(res.status === 401 ? 'invalid_credentials' : `http_${res.status}`, { status: res.status, definite: res.status < 500 && ![408, 425].includes(res.status) })
  }

  return {
    async listReaders() {
      const rows = await call('GET', '/f2f/pinpad/v1/devices/status')
      if (!Array.isArray(rows)) throw new CardProviderError('BAD_ANSWER')
      return rows.filter((r) => r.serial_number).map((r) => ({ externalId: String(r.serial_number), mode: null }))
    },
    /** Nothing to change on Clip: its PinPad app always receives the amounts. */
    setIntegrated: async () => {},
    async charge({ id, readerExternalId, amount }) {
      try {
        const p = await call('POST', PAYMENT, { reference: id, amount, serial_number_pos: readerExternalId, preferences: { is_retry_enabled: false, is_tip_enabled: false, is_split_payment_enabled: false } })
        if (!p?.pinpad_request_id) throw new CardProviderError('BAD_ANSWER')
        return { externalId: String(p.pinpad_request_id), state: 'WAITING', detail: null, currency: null, paymentId: null, amount: '', last4: null, brand: null }
      } catch (e) {
        if (e.status === 400) e.code = 'reader_unavailable' // off, PinPad app closed, or busy with another charge
        throw e
      }
    },
    /** A charge whose answer was lost: true only when Clip removed this very request before the terminal took it. */
    async withdraw({ id, readerExternalId }) {
      try { return (await call('DELETE', `${PAYMENT}/serial-number/${encodeURIComponent(readerExternalId)}`))?.reference === id } catch (e) {
        if (e.status === 400 || e.status === 404) return false
        throw e
      }
    },
    status: async (externalId) => readPayment(await call('GET', `${PAYMENT}?pinpadRequestId=${encodeURIComponent(externalId)}`)),
    cancel: (externalId) => call('DELETE', `${PAYMENT}/${encodeURIComponent(externalId)}`),
  }
}
