// /public/website/services* — the site's services and appointments on its own host (W6).
// A thin site-scoped door into the existing Booking Portal service: the site lists which booking pages it shows
// (website_site.commerce_settings.bookingPageIds, same company only), and every call goes through the same
// availability, Booking Engine commands, policies and manage tokens as /public/bookings. No booking logic lives here.
import { Hono } from 'hono'
import { publicAvailabilityQuerySchema, publicBookingCreateSchema, publicManageAvailabilitySchema, publicRescheduleSchema } from '@runly/validators'
import { createTokenBucketLimiter } from '../../lib/token-bucket-limiter.js'
import { parseTrustedProxies, resolveClientIp } from '../../mcp/client-ip.js'
import { BookingError } from '../bookings/bookings-core.js'
import { hashToken, isTokenShape } from '../bookings/bookings-links.js'
import { createSharedBucket } from '../bookings/bookings-rate-limit.js'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const pageUnavailable = () => new BookingError('Este servicio no está disponible en este sitio.', 404, 'PAGE_UNAVAILABLE')
const stripEmbed = ({ embed, ...page }) => page

export function createPublicWebsiteServicesRouter({ prisma, portal, env = process.env, now = () => Date.now() }) {
  const app = new Hono()
  const trusted = parseTrustedProxies(env.RUNLY_TRUSTED_PROXIES || env.RUNLY_MCP_TRUSTED_PROXIES)
  const reads = createTokenBucketLimiter({ capacity: 120, refillPerSecond: 1, now })
  const creates = createSharedBucket({ prisma, capacity: 6, refillPerSecond: 1 / 120, now, namespace: 'creates' })
  const manageWrites = createSharedBucket({ prisma, capacity: 10, refillPerSecond: 1 / 60, now, namespace: 'manageWrites' })
  const ip = (c) => resolveClientIp(c.env?.incoming?.socket?.remoteAddress, c.req.header('x-forwarded-for'), trusted)
  const limited = (c, r) => { c.header('Retry-After', String(Math.ceil(r.retryAfter || 60))); return c.json({ error: 'Demasiadas solicitudes. Espera un momento e inténtalo de nuevo.', code: 'RATE_LIMITED' }, 429) }

  // Published site -> its allowed booking pages (id + slug), filtered to the site's company.
  async function sitePages(siteId) {
    if (!UUID.test(siteId ?? '')) throw new BookingError('Falta siteId', 400, 'VALIDATION')
    const site = await prisma.websiteSite.findFirst({ where: { id: siteId, enabled: true, status: 'published' }, select: { id: true, companyId: true, commerceSettings: true } })
    const ids = Array.isArray(site?.commerceSettings?.bookingPageIds) ? site.commerceSettings.bookingPageIds.filter((id) => UUID.test(String(id))) : []
    if (!site || !ids.length) return { site, pages: [] }
    const pages = await prisma.bookingPage.findMany({ where: { id: { in: ids }, companyId: site.companyId, enabled: true }, select: { id: true, slug: true } })
    return { site, pages: ids.map((id) => pages.find((p) => p.id === id)).filter(Boolean) }
  }
  async function pageOf(c) {
    const { pages } = await sitePages(c.req.header('X-Site-Id'))
    const page = pages.find((p) => p.slug === c.req.param('slug'))
    if (!page) throw pageUnavailable()
    return page
  }
  // A manage token is honored here only for a booking made on one of this site's pages.
  async function tokenOf(c) {
    const token = c.req.header('x-booking-token') ?? ''
    if (!isTokenShape(token)) throw new BookingError('El enlace no es válido o ya venció.', 404, 'LINK_INVALID')
    const { pages } = await sitePages(c.req.header('X-Site-Id'))
    const row = (await prisma.$queryRaw`SELECT page_id::text AS page_id FROM booking WHERE manage_token_hash = ${hashToken(token)}`)[0]
    if (!row?.page_id || !pages.some((p) => p.id === row.page_id)) throw new BookingError('El enlace no es válido o ya venció.', 404, 'LINK_INVALID')
    return token
  }
  async function parse(c, schema, source = 'json') {
    const raw = source === 'query' ? c.req.query() : await c.req.json().catch(() => ({}))
    const result = schema.safeParse(raw)
    if (!result.success) throw new BookingError(result.error.issues[0]?.message ?? 'Datos inválidos.', 400, 'VALIDATION')
    return result.data
  }
  const run = (fn) => async (c) => {
    try { return await fn(c) } catch (error) {
      if (error instanceof BookingError) return c.json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, error.status)
      console.error('[runly.website services]', error?.code ?? '', error?.message ?? 'error')
      return c.json({ error: 'No pudimos completar la solicitud. Inténtalo de nuevo.', code: 'UNAVAILABLE' }, 503)
    }
  }

  app.use('/services*', async (c, next) => {
    c.header('Cache-Control', 'no-store'); c.header('Referrer-Policy', 'no-referrer')
    const r = reads.consume(`ws:${ip(c)}`)
    if (!r.allowed) return limited(c, r)
    return next()
  })

  // Collection: every bookable page the site lists, with its services (no private resource or calendar data).
  app.get('/services', run(async (c) => {
    const { pages } = await sitePages(c.req.header('X-Site-Id'))
    const out = []
    for (const p of pages) { try { out.push(stripEmbed(await portal.getPage(p.slug))) } catch (error) { if (!(error instanceof BookingError)) throw error } }
    return c.json({ data: out })
  }))
  app.get('/services/booking', run(async (c) => c.json({ data: await portal.manage(await tokenOf(c)) })))
  app.get('/services/booking/availability', run(async (c) => c.json({ data: await portal.manageAvailability(await tokenOf(c), await parse(c, publicManageAvailabilitySchema, 'query')) })))
  app.post('/services/booking/cancel', run(async (c) => {
    const token = await tokenOf(c)
    const r = await manageWrites.consume(`m:${ip(c)}`); if (!r.allowed) return limited(c, r)
    return c.json({ data: await portal.cancel(token, { idempotencyKey: c.req.header('idempotency-key') }) })
  }))
  app.post('/services/booking/reschedule', run(async (c) => {
    const token = await tokenOf(c)
    const r = await manageWrites.consume(`m:${ip(c)}`); if (!r.allowed) return limited(c, r)
    return c.json({ data: await portal.reschedule(token, await parse(c, publicRescheduleSchema), { idempotencyKey: c.req.header('idempotency-key') }) })
  }))
  app.get('/services/:slug', run(async (c) => c.json({ data: stripEmbed(await portal.getPage((await pageOf(c)).slug)) })))
  app.get('/services/:slug/availability', run(async (c) => {
    const page = await pageOf(c)
    return c.json({ data: await portal.availability(page.slug, await parse(c, publicAvailabilityQuerySchema, 'query')) })
  }))
  app.post('/services/:slug/reservations', run(async (c) => {
    const page = await pageOf(c)
    const r = await creates.consume(`c:${ip(c)}:${page.slug}`); if (!r.allowed) return limited(c, r)
    const result = await portal.create(page.slug, await parse(c, publicBookingCreateSchema), { idempotencyKey: c.req.header('idempotency-key'), ip: ip(c) })
    // status PENDING = request the business still confirms; CONFIRMED = appointment booked (the service's policy decides).
    return c.json({ data: result.booking, manageToken: result.manageToken, replayed: result.replayed }, result.replayed ? 200 : 201)
  }))
  return app
}

/** "Mis reservas" for a signed-in customer: bookings made on this site's pages with the account's verified email. */
export function createWebsiteCustomerBookings({ prisma }) {
  return {
    async mine({ site, account }) {
      const ids = Array.isArray(site.commerceSettings?.bookingPageIds) ? site.commerceSettings.bookingPageIds.filter((id) => UUID.test(String(id))) : []
      const full = await prisma.externalAccount.findFirst({ where: { id: account.id }, select: { email: true, emailVerifiedAt: true } })
      if (!ids.length || !full?.emailVerifiedAt) return { bookings: [], emailVerified: Boolean(full?.emailVerifiedAt) }
      const rows = await prisma.$queryRaw`
        SELECT b.status, b.starts_at AS "startsAt", b.ends_at AS "endsAt", b.party_size AS "partySize", s.name AS service, p.title AS page, p.slug
          FROM booking b JOIN booking_service s ON s.id = b.service_id AND s.company_id = b.company_id
          JOIN booking_page p ON p.id = b.page_id AND p.company_id = b.company_id
         WHERE b.company_id = ${site.companyId}::uuid AND b.page_id = ANY(${ids}::uuid[]) AND lower(b.guest_email) = lower(${full.email})
         ORDER BY b.starts_at DESC LIMIT 100`
      return { bookings: rows, emailVerified: true }
    },
  }
}
