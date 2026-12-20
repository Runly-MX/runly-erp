// Lab-only Stripe stand-in for Website W6 (no network, no money). The API reaches it through RUNLY_STRIPE_API_BASE
// (refused in production). It implements only what website-payments-service calls: coupons, checkout sessions
// (create/retrieve/expire), refunds, idempotency keys, and webhooks signed exactly like Stripe (t=..,v1=HMAC-SHA256).
// Browser: GET /pay/<session> shows a test payment page. Adverse cases: POST /__control/<session>/{pay-silently,webhook,expire}.
// The storefront only follows https payment URLs, so the payment page is also served over TLS on <port>+2 when a lab
// certificate is given (SIM_TLS_KEY / SIM_TLS_CERT, self-signed, lab only).
//   node scripts/fixtures/website-w6/stripe-simulator.mjs <port> <apiBase> <whsec_secret> [stopFile]
import http from 'node:http'
import https from 'node:https'
import { readFileSync } from 'node:fs'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'

export function createStripeSimulator({ apiBase, webhookSecret, tls = null }) {
  const sessions = new Map(), coupons = new Map(), refunds = new Map(), idem = new Map(), events = []
  const id = (prefix) => `${prefix}_test_${randomBytes(12).toString('hex')}`

  // Stripe form encoding: a[0][b][c]=v -> nested objects/arrays.
  function parseForm(body) {
    const out = {}
    for (const [raw, value] of new URLSearchParams(body)) {
      const keys = raw.replace(/\]/g, '').split('[')
      let node = out
      keys.forEach((k, i) => {
        if (i === keys.length - 1) { node[k] = value; return }
        node[k] ??= /^\d+$/.test(keys[i + 1]) ? [] : {}
        node = node[k]
      })
    }
    return out
  }

  async function sendWebhook(type, object, { replayOf } = {}) {
    const evt = replayOf ?? { id: id('evt'), object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object } }
    events.push(evt)
    const payload = JSON.stringify(evt), t = Math.floor(Date.now() / 1000)
    const signature = `t=${t},v1=${createHmac('sha256', webhookSecret).update(`${t}.${payload}`).digest('hex')}`
    const siteId = object.metadata?.siteId
    const res = await fetch(`${apiBase}/public/website/payments/stripe/${siteId}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature }, body: payload })
    return { status: res.status, event: evt }
  }

  function pay(s) {
    Object.assign(s, { status: 'complete', payment_status: 'paid', payment_intent: s.payment_intent ?? id('pi'), customer_details: { email: s.customer_email ?? 'comprador@example.test', name: 'Cliente de prueba' } })
  }

  const routes = {
    'POST /v1/coupons': (form) => { const c = { id: id('co'), object: 'coupon', amount_off: Number(form.amount_off), currency: form.currency }; coupons.set(c.id, c); return c },
    'POST /v1/checkout/sessions': (form) => {
      const items = form.line_items ?? []
      const gross = items.reduce((sum, li) => sum + Number(li.quantity) * Number(li.price_data.unit_amount), 0)
      const off = (form.discounts ?? []).reduce((sum, d) => sum + (coupons.get(d.coupon)?.amount_off ?? 0), 0)
      const s = { id: id('cs'), object: 'checkout.session', status: 'open', payment_status: 'unpaid', amount_subtotal: gross, amount_total: gross - off, currency: form.currency ?? items[0]?.price_data?.currency,
        client_reference_id: form.client_reference_id, customer_email: form.customer_email ?? null, success_url: form.success_url, cancel_url: form.cancel_url,
        expires_at: Number(form.expires_at), metadata: form.metadata ?? {}, payment_intent: null, amount_refunded: 0 }
      s.url = `${payBase || base}/pay/${s.id}`
      sessions.set(s.id, s); return s
    },
    'POST /v1/refunds': (form) => {
      const s = [...sessions.values()].find((x) => x.payment_intent === form.payment_intent)
      if (!s) return [404, { error: { type: 'invalid_request_error', message: 'No such payment_intent' } }]
      const amount = Number(form.amount ?? s.amount_total - s.amount_refunded)
      if (amount + s.amount_refunded > s.amount_total) return [400, { error: { type: 'invalid_request_error', message: 'Refund exceeds charge' } }]
      s.amount_refunded += amount
      const r = { id: id('re'), object: 'refund', amount, status: 'succeeded', payment_intent: s.payment_intent }
      refunds.set(r.id, r); return r
    },
  }

  let base = '', payBase = ''
  const handler = async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c)
    const body = Buffer.concat(chunks).toString()
    const url = new URL(req.url, 'http://sim')
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    const html = (status, markup) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pago de prueba</title><body style="font-family:system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem">${markup}`) }
    try {
      const sessionPath = url.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/)
      if (sessionPath) {
        const s = sessions.get(sessionPath[1])
        if (!s) return json(404, { error: { type: 'invalid_request_error', message: 'No such checkout.session' } })
        if (sessionPath[2] && req.method === 'POST') { if (s.status === 'open') s.status = 'expired'; else return json(400, { error: { type: 'invalid_request_error', message: 'Session is not open' } }) }
        return json(200, s)
      }
      const route = routes[`${req.method} ${url.pathname}`]
      if (route) {
        const key = req.headers['idempotency-key']
        if (key && idem.has(key)) return json(200, idem.get(key))
        const out = route(parseForm(body))
        const [status, data] = Array.isArray(out) ? out : [200, out]
        if (key && status === 200) idem.set(key, data)
        return json(status, data)
      }
      const page = url.pathname.match(/^\/pay\/([^/]+)(\/cancel)?$/)
      if (page) {
        const s = sessions.get(page[1])
        if (!s) return html(404, '<h1>Sesión no encontrada</h1>')
        if (req.method === 'GET') {
          if (s.status !== 'open') return html(410, '<h1>Esta sesión de pago ya no está abierta</h1>')
          return html(200, `<h1>Pago de prueba</h1><p>Simulador local: no se cobra dinero real.</p><p>Total: <strong>${(s.amount_total / 100).toFixed(2)} ${String(s.currency).toUpperCase()}</strong></p>
            <form method="post"><button type="submit">Pagar con tarjeta de prueba</button></form><form method="post" action="/pay/${s.id}/cancel"><button type="submit">Volver a la tienda</button></form>`)
        }
        if (page[2]) { res.writeHead(303, { Location: s.cancel_url }); return res.end() }
        if (s.status !== 'open') return html(410, '<h1>Esta sesión de pago ya no está abierta</h1>')
        pay(s)
        await sendWebhook('checkout.session.completed', s)
        res.writeHead(303, { Location: s.success_url.replace('{CHECKOUT_SESSION_ID}', s.id) }); return res.end()
      }
      const control = url.pathname.match(/^\/__control\/([^/]+)\/(pay-silently|webhook|expire|replay-last)$/)
      if (control && req.method === 'POST') {
        const s = sessions.get(control[1])
        if (!s) return json(404, { error: 'unknown session' })
        if (control[2] === 'pay-silently') { pay(s); return json(200, s) }
        if (control[2] === 'expire') { if (s.status === 'open') s.status = 'expired'; return json(200, await sendWebhook('checkout.session.expired', s)) }
        if (control[2] === 'replay-last') { const last = [...events].reverse().find((e) => e.data.object.id === s.id); return json(200, await sendWebhook(last.type, s, { replayOf: last })) }
        return json(200, await sendWebhook(url.searchParams.get('type') ?? 'checkout.session.completed', s))
      }
      json(404, { error: { type: 'invalid_request_error', message: `Unrecognized request URL (${req.method}: ${url.pathname})` } })
    } catch (error) { json(500, { error: { type: 'api_error', message: String(error?.message ?? error) } }) }
  }
  const server = http.createServer(handler)
  const secure = tls ? https.createServer(tls, handler) : null
  return {
    sessions, events,
    listen: (port) => new Promise((done) => server.listen(port, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`
      if (!secure) return done(base)
      secure.listen(port ? port + 2 : 0, '127.0.0.1', () => { payBase = `https://127.0.0.1:${secure.address().port}`; done(base) })
    })),
    payBase: () => payBase || base,
    close: () => new Promise((done) => { secure?.close(); server.close(done) }),
  }
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/').replace(/^\//, '')}`) {
  const [port, apiBase, webhookSecret, stopFile] = process.argv.slice(2)
  const tls = process.env.SIM_TLS_KEY ? { key: readFileSync(process.env.SIM_TLS_KEY), cert: readFileSync(process.env.SIM_TLS_CERT) } : null
  const sim = createStripeSimulator({ apiBase, webhookSecret, tls })
  console.log('STRIPE SIMULATOR', await sim.listen(Number(port)), 'payment page', sim.payBase())
  if (stopFile) setInterval(() => { if (existsSync(stopFile)) { sim.close(); process.exit(0) } }, 2000)
}
