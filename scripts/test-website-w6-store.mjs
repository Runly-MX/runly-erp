// W6 acceptance on the disposable lab (scripts/seed-website-w6-store.mjs first). One engine per run:
//   WEBSITE_TEST_BROWSER=chromium|webkit node scripts/test-website-w6-store.mjs
// Buyer (guest) at 390/834/1440: product -> cart -> coupon -> delivery -> simulated Stripe page -> thanks page (confirmed by
// the signed webhook and a provider read, never by the return URL alone). Adverse: cancel on the payment page, payment without
// webhook, replayed webhook, two buyers for the last piece. Account: sign up, buy, see the order, ask for a return.
// Admin (ERP): order detail, fulfillment with tracking, partial refund with restock; support reply in Solicitudes.
// Stripe is scripts/fixtures/website-w6/stripe-simulator.mjs: no real keys, no money.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright'
import http from 'node:http'

const privateDir = process.env.RUNLY_WEBSITE_PRIVATE_DIR ?? '.git/agent-sessions/website-w6-private'
const output = resolve(process.env.RUNLY_WEBSITE_REVIEW_DIR ?? '.artifacts/website-w6-review')
const engine = process.env.WEBSITE_TEST_BROWSER ?? 'chromium'
const shots = resolve(output, 'shots', `store-${engine}`); mkdirSync(shots, { recursive: true })
const lab = JSON.parse(readFileSync(`${privateDir}/lab.json`, 'utf8'))
const publicPort = JSON.parse(readFileSync(`${privateDir}/public.json`, 'utf8')).port
const store = JSON.parse(readFileSync(resolve(output, 'results/w6-store.json'), 'utf8'))
const SIM = 'http://127.0.0.1:4290', PAY = 'https://127.0.0.1:4292' // control API / payment page (lab self-signed TLS)
const origin = `http://${store.hostname}:${publicPort}`
// Node cannot resolve *.sites.localhost: ask the public proxy with the site's Host header.
const site = (path) => new Promise((done, fail) => http.get({ host: '127.0.0.1', port: publicPort, path, headers: { Host: `${store.hostname}:${publicPort}` } }, (res) => { let body = ''; res.on('data', (c) => { body += c }); res.on('end', () => done({ status: res.statusCode, body })) }).on('error', fail))
const results = [], serverErrors = [], browserErrors = [], leaks = []
const stamp = `${engine.slice(0, 2)}${Date.now().toString(36)}`

const login = await fetch(`${lab.urls.api}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: lab.admin.email, password: lab.admin.password }) }).then((r) => r.json())
const token = login.data.access_token
const api = async (path) => { const r = await fetch(`${lab.urls.api}${path}`, { headers: { Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': lab.company } }); return (await r.json()).data }
const orderByNumber = async (n) => (await api(`/website/sites/${store.siteId}/orders?search=${n}&limit=5`)).items.find((o) => o.number === Number(n))
const balance = async (productId) => (await api(`/catalog/products/${productId}/stock-balances`)).reduce((s, b) => s + Number(b.quantity), 0)

const browser = await ({ chromium, webkit }[engine]).launch()
const PRIVATE = ['company_id', 'companyId', 'cost', 'accessTokenHash', 'stripe_secret', 'stripeSecretKey', 'webhookSecret', 'passwordHash']
function watch(page) {
  page.on('pageerror', (e) => browserErrors.push(`${page.url()} ${e.message}`))
  page.on('response', async (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`)
    if (res.url().startsWith(origin) && /json/.test(res.headers()['content-type'] ?? '')) {
      const body = await res.text().catch(() => '')
      for (const key of PRIVATE) if (body.includes(`"${key}"`)) leaks.push(`${key} in ${res.url()}`)
    }
  })
}
let lastPage = null
async function context(width) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 1000 }, locale: 'es-MX', reducedMotion: 'reduce', ignoreHTTPSErrors: true })
  const page = await ctx.newPage(); watch(page); lastPage = page
  return { ctx, page }
}
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)
async function step(name, fn) {
  const t = Date.now()
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t }); console.log('ok  ', name) }
  catch (error) {
    await lastPage?.screenshot({ path: resolve(shots, `fail-${results.length}.png`), fullPage: true }).catch(() => {})
    results.push({ name, ok: false, error: String(error?.message ?? error).slice(0, 500) }); console.log('FAIL', name, String(error?.message ?? error).slice(0, 300)) }
}

async function addToCart(page, product, qty = 1) {
  await page.goto(`${origin}/producto?p=${encodeURIComponent(product.slug)}`)
  await page.getByRole('heading', { name: product.name }).first().waitFor({ timeout: 30000 })
  for (let i = 1; i < qty; i++) await page.getByRole('button', { name: 'Más' }).click()
  await page.getByRole('button', { name: 'Agregar al carrito' }).click()
}
async function fillCheckout(page, { email, coupon = true } = {}) {
  await page.goto(`${origin}/carrito`)
  await page.getByRole('button', { name: 'Pagar' }).waitFor({ timeout: 30000 })
  if (coupon) {
    await page.getByPlaceholder('Escribe tu código').fill('AURUM10'); await page.getByRole('button', { name: 'Aplicar' }).click()
    await page.getByText('Cupón AURUM10 aplicado').waitFor({ timeout: 15000 })
  }
  await page.getByRole('radio').first().check()
  if (email) { await page.getByLabel('Correo', { exact: true }).fill(email); await page.getByLabel('Nombre', { exact: true }).fill('Cliente de laboratorio') }
  for (const [label, value] of [['Nombre de quien recibe', 'Cliente de laboratorio'], ['Calle y número', 'Av. Laboratorio 100'], ['Ciudad', 'Guadalajara'], ['Estado', 'Jalisco'], ['Código postal', '44100']]) await page.getByLabel(label).fill(value)
}
async function payOnSimulator(page) {
  await page.getByRole('button', { name: 'Pagar' }).click()
  await page.waitForURL((u) => u.href.startsWith(`${PAY}/pay/`), { timeout: 30000 })
  const session = new URL(page.url()).pathname.split('/').pop()
  await page.getByRole('button', { name: 'Pagar con tarjeta de prueba' }).click()
  await page.waitForURL((u) => u.pathname === '/gracias', { timeout: 30000 })
  await page.getByRole('heading', { name: 'Gracias por tu compra' }).waitFor({ timeout: 30000 })
  return { session, number: new URL(page.url()).searchParams.get('pedido') }
}

const orders = {}
try {
  for (const width of [390, 834, 1440]) {
    await step(`buyer ${width}: product -> cart -> coupon -> delivery -> simulated payment -> thanks`, async () => {
      const { ctx, page } = await context(width)
      await addToCart(page, store.products.earrings, 2)
      await fillCheckout(page, { email: `comprador-${stamp}-${width}@example.test` })
      assert.ok(await noOverflow(page), 'cart fits the viewport')
      await page.screenshot({ path: resolve(shots, `cart-${width}.png`), fullPage: true })
      const { number } = await payOnSimulator(page)
      assert.ok(await noOverflow(page), 'thanks page fits the viewport')
      await page.screenshot({ path: resolve(shots, `thanks-${width}.png`), fullPage: true })
      const order = await orderByNumber(number)
      assert.equal(order.status, 'paid')
      assert.equal(order.total, Math.round((1000 - 100 + 99) * 100) / 100, 'coupon and delivery on the recorded total')
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('runly-cart') ?? localStorage.getItem('runly-store-cart') ?? '[]').length ?? 0), 0, 'cart emptied after a confirmed payment')
      orders[width] = number
      await ctx.close()
    })
  }

  await step('adverse: leaving the payment page creates no charge and keeps the cart', async () => {
    const { ctx, page } = await context(1440)
    await addToCart(page, store.products.necklace)
    await fillCheckout(page, { email: `arrepentido-${stamp}@example.test`, coupon: false })
    await page.getByRole('button', { name: 'Pagar' }).click()
    await page.waitForURL((u) => u.href.startsWith(`${PAY}/pay/`))
    await page.getByRole('button', { name: 'Volver a la tienda' }).click()
    await page.waitForURL((u) => u.pathname === '/carrito')
    await page.getByRole('button', { name: 'Pagar' }).waitFor()
    assert.ok(await page.getByText('Collar Umbral').first().isVisible(), 'the cart still has the item')
    await ctx.close()
  })

  await step('adverse: payment without webhook is confirmed by asking the provider; a replayed webhook changes nothing', async () => {
    const { ctx, page } = await context(1440)
    await addToCart(page, store.products.necklace)
    await fillCheckout(page, { email: `sin-webhook-${stamp}@example.test`, coupon: false })
    await page.getByRole('button', { name: 'Pagar' }).click()
    await page.waitForURL((u) => u.href.startsWith(`${PAY}/pay/`))
    const session = new URL(page.url()).pathname.split('/').pop()
    const s = await (await fetch(`${SIM}/__control/${session}/pay-silently`, { method: 'POST' })).json()
    await page.goto(s.success_url.replace('{CHECKOUT_SESSION_ID}', session))
    await page.getByRole('heading', { name: 'Gracias por tu compra' }).waitFor({ timeout: 30000 })
    const number = new URL(page.url()).searchParams.get('pedido')
    assert.equal((await orderByNumber(number)).status, 'paid')
    const sent = await (await fetch(`${SIM}/__control/${session}/webhook`, { method: 'POST' })).json()
    const replay = await (await fetch(`${SIM}/__control/${session}/replay-last`, { method: 'POST' })).json()
    assert.equal(sent.status, 200); assert.equal(replay.status, 200)
    const detail = await api(`/website/sites/${store.siteId}/orders/${(await orderByNumber(number)).id}`)
    assert.equal(detail.events.filter((e) => e.kind === 'payment.paid').length, 1, 'paid exactly once')
    await ctx.close()
  })

  if (engine === 'chromium') await step('adverse: two buyers for the last piece, one wins, the other is told before paying', async () => {
    const a = await context(1440), b = await context(390)
    for (const { page } of [a, b]) { await addToCart(page, store.products.lastPiece); await fillCheckout(page, { email: `ultima-${stamp}-${page.viewportSize().width}@example.test`, coupon: false }) }
    await Promise.all([a.page.getByRole('button', { name: 'Pagar' }).click(), b.page.getByRole('button', { name: 'Pagar' }).click()])
    await Promise.race([a.page.waitForURL((u) => u.href.startsWith(PAY), { timeout: 20000 }), b.page.waitForURL((u) => u.href.startsWith(PAY), { timeout: 20000 })])
    await a.page.waitForTimeout(2500)
    const onPay = [a.page, b.page].filter((p) => p.url().startsWith(PAY))
    assert.equal(onPay.length, 1, 'exactly one buyer reaches the payment page')
    const loser = [a.page, b.page].find((p) => !p.url().startsWith(PAY))
    await loser.getByText(/agot|existencias|Solo qued/i).first().waitFor({ timeout: 15000 })
    await loser.screenshot({ path: resolve(shots, 'last-piece-loser.png'), fullPage: true })
    assert.equal(await balance(store.products.lastPiece.id), 0, 'held, never negative')
    await a.ctx.close(); await b.ctx.close()
  })

  await step('account: sign up, buy signed in, see the order and ask for a return', async () => {
    const { ctx, page } = await context(1440)
    const email = `cuenta-${stamp}@example.test`
    await page.goto(`${origin}/cuenta`)
    await page.getByRole('button', { name: 'Crear cuenta' }).first().click()
    await page.getByLabel('Nombre').first().fill('Cuenta de laboratorio'); await page.getByLabel('Correo').first().fill(email); await page.getByLabel('Contraseña').first().fill('Laboratorio-2026!')
    await page.getByRole('button', { name: 'Crear cuenta' }).last().click()
    await page.getByRole('button', { name: 'Cerrar sesión' }).waitFor({ timeout: 30000 })
    await addToCart(page, store.products.earrings)
    await fillCheckout(page, { coupon: false })
    const { number } = await payOnSimulator(page)
    await page.goto(`${origin}/cuenta`)
    await page.getByRole('button', { name: new RegExp(`Pedido n\\.º ${number}\\b`) }).click()
    await page.getByRole('button', { name: /Solicitar devolución o cancelación/ }).click()
    await page.getByPlaceholder('Cuéntanos el motivo').fill('La talla no me quedó. Prueba de laboratorio.')
    await page.getByRole('button', { name: 'Enviar solicitud' }).click()
    await page.getByText('Recibimos tu solicitud').waitFor({ timeout: 15000 })
    assert.ok(await noOverflow(page))
    await page.screenshot({ path: resolve(shots, 'account-order.png'), fullPage: true })
    orders.account = number
    await ctx.close()
  })

  await step('admin (ERP): order detail, fulfillment with tracking, partial refund with restock, support reply', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'es-MX' })
    await ctx.addInitScript((id) => { try { localStorage.setItem('runly-active-company', id) } catch { /* storage off */ } }, lab.company)
    const page = await ctx.newPage(); watch(page); lastPage = page
    await page.goto(`${lab.urls.web}/app/login`)
    await page.locator('#identifier').fill(lab.admin.email); await page.locator('#password').fill(lab.admin.password)
    await page.getByRole('button', { name: /^(Acceder al sistema|Iniciar sesión)$/ }).click()
    await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
    const before = await balance(store.products.earrings.id)
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${store.siteId}/orders`)
    await page.getByRole('button', { name: `#${orders[1440]}` }).click()
    await page.getByRole('button', { name: 'Marcar: En preparación' }).click()
    await page.getByText('Entrega actualizada').first().waitFor()
    await page.getByLabel('Paquetería').fill('Estafeta'); await page.getByLabel('Número de guía').fill(`LAB${stamp}`); await page.getByLabel('Enlace de rastreo (https)').fill('https://rastreo.example.test/lab')
    await page.getByRole('button', { name: 'Marcar: Enviado' }).click()
    await page.getByText(/guía LAB/).first().waitFor()
    await page.getByRole('button', { name: 'Reembolsar' }).click()
    await page.getByLabel('Importe').fill('500')
    await page.getByLabel(/Piezas a reponer de Aretes Arco/).fill('1')
    await page.screenshot({ path: resolve(shots, 'admin-refund.png') })
    await page.getByRole('button', { name: /^Reembolsar \$/ }).click()
    await page.getByText('Reembolso emitido').first().waitFor()
    const order = await orderByNumber(orders[1440])
    assert.equal(order.status, 'partially_refunded'); assert.equal(order.fulfillmentStatus, 'shipped')
    assert.equal(await balance(store.products.earrings.id), before + 1, 'restocked one unit')
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${store.siteId}/requests`)
    await page.getByRole('button', { name: /^n\.º \d+$/ }).first().click()
    await page.getByLabel('Respuesta al cliente').fill('Recibimos tu solicitud; te enviamos la guía de devolución. Prueba de laboratorio.')
    await page.getByRole('button', { name: 'Enviar respuesta' }).click()
    await page.getByText('Respuesta enviada').first().waitFor()
    await page.screenshot({ path: resolve(shots, 'admin-request.png') })
    await ctx.close()
  })

  await step('SEO and privacy: product page has server head, a missing product is 404, sitemap lists products', async () => {
    const { body: html } = await site(`/producto?p=${store.products.earrings.slug}`)
    assert.match(html, /<title>[^<]*Aretes Arco/, html.match(/<title>[^<]*<\/title>/)?.[0]); assert.match(html, /application\/ld\+json/)
    assert.equal((await site(`/producto?p=no-existe-${stamp}`)).status, 404)
    const { body: sitemap } = await site('/sitemap.xml')
    assert.match(sitemap, new RegExp(store.products.earrings.slug))
    for (const key of PRIVATE) assert.ok(!html.includes(key), `${key} in SSR`)
  })
} finally {
  await browser.close()
  const out = { engine, results, serverErrors, browserErrors, leaks, orders, payments: 'simulated' }
  mkdirSync(resolve(output, 'results'), { recursive: true })
  writeFileSync(resolve(output, `results/store-${engine}.json`), JSON.stringify(out, null, 2))
  const failed = results.filter((r) => !r.ok).length
  console.log(`${engine}: ${results.length - failed}/${results.length} passed, ${serverErrors.length} 5xx, ${browserErrors.length} browser errors, ${leaks.length} private fields`)
  if (failed || serverErrors.length || leaks.length) process.exitCode = 1
}
