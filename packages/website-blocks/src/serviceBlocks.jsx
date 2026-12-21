// W6 services on the site: a designable services collection, a booking flow (service, day, slot, details, policies)
// and booking management (view, cancel, reschedule) through the site's door into runly.bookings. The Booking Engine
// decides availability, request vs confirmed and every policy; nothing here exposes resources' calendars or ids
// beyond what the business lets customers choose. The manage token stays in the URL fragment, never in a request path.
import { useEffect, useMemo, useState } from 'react'
import { defineBlock } from '@raulbellosom/atlas-web-builder'
import { readAtlasConfig } from './catalogPublicClient.js'
import { newKey, services } from './commercePublicClient.js'
import { ACCENT, INK, LINE, MUTED, PAPER, SANS, SERIF, CARD_BG, RADIUS_LG, RADIUS_MD, RADIUS_PILL, SKELETON_BG, Styles, button, useHydrated } from './storeUi.jsx'

const live = () => Boolean(readAtlasConfig()?.apiUrl)
const box = { padding: 20, borderRadius: RADIUS_LG, background: CARD_BG, border: `1px solid ${LINE}`, display: 'grid', gap: 12 }
const h2 = { margin: 0, fontFamily: SERIF, fontWeight: 500, fontSize: 26, color: INK }
const text = { margin: 0, fontFamily: SANS, fontSize: 15, lineHeight: 1.6, color: MUTED }
const CSS = `.rv-input{width:100%;box-sizing:border-box;min-height:46px;padding:11px 14px;border-radius:${RADIUS_MD};border:1.5px solid ${LINE};background:${CARD_BG};color:${INK};font:inherit;font-family:${SANS}}.rv-input:focus{outline:none;border-color:${ACCENT};box-shadow:0 0 0 3px color-mix(in srgb,${ACCENT} 22%,transparent)}.rs-btn:disabled{opacity:.55;cursor:not-allowed}`
const Section = ({ title, children, wide }) => <section style={{ padding: 'clamp(24px, 4cqw, 56px) 24px', background: PAPER }}><Styles /><style>{CSS}</style><div style={{ maxWidth: wide ? 1100 : 760, marginInline: 'auto', display: 'grid', gap: 16 }}>{title && <h2 style={h2}>{title}</h2>}{children}</div></section>
const Alert = ({ children }) => (children ? <p role="alert" style={{ ...text, color: '#b42318' }}>{children}</p> : null)
const safeHref = (href, fallback) => (typeof href === 'string' && /^\/(?!\/)/.test(href) ? href : fallback)
const minutes = (n) => (n >= 60 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}` : `${n} min`)
const fmt = (iso, tz, opts) => { try { return new Date(iso).toLocaleString('es-MX', { timeZone: tz, ...opts }) } catch { return new Date(iso).toLocaleString('es-MX', opts) } }

const SAMPLE_PAGES = [{ slug: 'estetica', title: 'Estética', description: 'Cortes y peinados', space: { timezone: 'America/Mexico_City' }, policies: { requiresApproval: false }, services: [{ id: 's1', name: 'Corte de cabello', description: 'Lavado, corte y peinado.', kind: 'appointment', durationMinutes: 45 }, { id: 's2', name: 'Tinte completo', description: 'Incluye diagnóstico.', kind: 'appointment', durationMinutes: 120 }] }]

function ServicesCollection({ title, detailHref, ctaLabel, columns }) {
  const [pages, setPages] = useState(live() ? null : SAMPLE_PAGES)
  const [error, setError] = useState('')
  useEffect(() => { if (live()) services.list().then(setPages).catch((e) => setError(e.message || 'No pudimos cargar los servicios.')) }, [])
  const href = safeHref(detailHref, '/reservar')
  const cards = (pages ?? []).flatMap((p) => p.services.map((s) => ({ ...s, page: p })))
  return <Section title={title} wide>
    <Alert>{error}</Alert>
    {!pages ? <div aria-busy="true" style={{ minHeight: 160, borderRadius: RADIUS_LG, background: SKELETON_BG }} /> : !cards.length ? <p style={text}>Por ahora no hay servicios disponibles para reservar.</p>
      : <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 16, gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${Math.round(1000 / Math.min(4, Math.max(1, Number(columns) || 3)))}px), 1fr))` }}>
        {cards.map((s) => <li key={`${s.page.slug}-${s.id}`} className="rs-card" style={{ ...box, alignContent: 'space-between' }}>
          <div style={{ display: 'grid', gap: 6 }}>
            <h3 style={{ ...h2, fontSize: 21 }}>{s.name}</h3>
            {s.description && <p style={text}>{s.description}</p>}
            <p style={{ ...text, fontSize: 13 }}>{s.kind === 'session' ? 'Sesión con cupo' : minutes(s.durationMinutes)}{pages.length > 1 ? ` · ${s.page.title}` : ''}{s.page.policies?.requiresApproval ? ' · Sujeto a confirmación' : ''}</p>
          </div>
          <a className="rs-btn" href={`${href}?s=${encodeURIComponent(s.page.slug)}&servicio=${encodeURIComponent(s.id)}`} style={button(true)}>{ctaLabel || 'Reservar'}</a>
        </li>)}
      </ul>}
  </Section>
}

const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
function ServiceBooking({ pageSlug, title, manageHref }) {
  const hydrated = useHydrated()
  const params = hydrated ? new URLSearchParams(window.location.search) : new URLSearchParams()
  const slug = live() ? (params.get('s') || pageSlug || '') : 'estetica'
  const [page, setPage] = useState(live() ? null : SAMPLE_PAGES[0])
  const [serviceId, setServiceId] = useState(live() ? '' : 's1')
  useEffect(() => { const chosen = new URLSearchParams(window.location.search).get('servicio'); if (chosen) setServiceId(chosen) }, [])
  const [day, setDay] = useState(() => dayStart(new Date()))
  const [slots, setSlots] = useState(null)
  const [slot, setSlot] = useState(null)
  const [form, setForm] = useState({ guestName: '', guestEmail: '', guestPhone: '', notes: '', accept: false })
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const key = useMemo(() => newKey('bk'), [serviceId, slot?.startsAt, slot?.id]) // one key per chosen slot: a retry never books twice
  useEffect(() => { if (live() && slug) services.page(slug).then((p) => { setPage(p); if (!serviceId && p.services.length === 1) setServiceId(p.services[0].id) }).catch((e) => setError(e.status === 404 ? 'Este servicio no está disponible.' : e.message)) }, [slug]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live() || !page || !serviceId) return
    setSlots(null); setSlot(null)
    const from = day, to = new Date(day.getTime() + 86400000)
    services.availability(slug, { serviceId, from: from.toISOString(), to: to.toISOString() }).then((a) => setSlots(a.kind === 'session' ? a.sessions : a.slots)).catch((e) => { setSlots([]); setError(e.message) })
  }, [page, serviceId, day]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!slug) return <Section title={title}><p style={text}>Elige un servicio desde la lista de servicios.</p></Section>
  if (error && !page) return <Section title={title}><Alert>{error}</Alert></Section>
  if (!page) return <Section title={title}><div aria-busy="true" style={{ minHeight: 200, borderRadius: RADIUS_LG, background: SKELETON_BG }} /></Section>
  const tz = page.space?.timezone
  const service = page.services.find((s) => s.id === serviceId)
  if (result) {
    const confirmed = result.data.status === 'CONFIRMED'
    const manage = `${safeHref(manageHref, '/mi-reserva')}#t=${encodeURIComponent(result.manageToken)}`
    return <Section title={confirmed ? 'Tu cita está confirmada' : 'Recibimos tu solicitud'}>
      <div style={box}>
        <p style={{ ...text, color: INK }}><strong>{result.data.service?.name}</strong> · {fmt(result.data.startsAt, tz, { dateStyle: 'full', timeStyle: 'short' })}</p>
        <p style={text}>{confirmed ? 'Te enviamos la confirmación por correo.' : 'El negocio revisará tu solicitud y te avisará por correo cuando la confirme.'} Referencia {result.data.reference}.</p>
        <a className="rs-btn" href={manage} style={button(false)}>Ver o cambiar mi reserva</a>
      </div>
    </Section>
  }
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const body = { serviceId, ...(service.kind === 'session' ? { sessionId: slot.id } : { startsAt: slot.startsAt }), partySize: 1, guestName: form.guestName, guestEmail: form.guestEmail, ...(form.guestPhone ? { guestPhone: form.guestPhone } : {}), ...(form.notes ? { notes: form.notes } : {}), acceptedPolicyVersion: page.policies.version }
      setResult(await services.reserve(slug, body, key))
    } catch (err) {
      setError(err.code === 'POLICY_CHANGED' ? 'Las políticas cambiaron. Revísalas de nuevo.' : err.code === 'SLOT_TAKEN' || err.status === 409 ? 'Ese horario acaba de ocuparse. Elige otro.' : err.message)
      if (err.status === 409) setDay(new Date(day))
    } finally { setBusy(false) }
  }
  const days = Array.from({ length: 14 }, (_, i) => new Date(dayStart(new Date()).getTime() + i * 86400000))
  const p = page.policies ?? {}
  return <Section title={title || page.title}>
    {page.description && <p style={text}>{page.description}</p>}
    <form onSubmit={submit} style={{ display: 'grid', gap: 16 }}>
      <fieldset style={{ ...box, margin: 0 }}><legend style={{ ...text, color: INK, fontWeight: 700, float: 'left', width: '100%' }}>Servicio</legend>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{page.services.map((s) => <button key={s.id} type="button" className="rs-chip" aria-pressed={s.id === serviceId} onClick={() => setServiceId(s.id)} style={{ ...button(s.id === serviceId), minHeight: 44 }}>{s.name} · {s.kind === 'session' ? 'sesión' : minutes(s.durationMinutes)}</button>)}</div>
      </fieldset>
      {service && <fieldset style={{ ...box, margin: 0 }}><legend style={{ ...text, color: INK, fontWeight: 700, float: 'left', width: '100%' }}>Día y hora</legend>
        <div role="group" aria-label="Día" style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>{days.map((d) => <button key={d.getTime()} type="button" className="rs-chip" aria-pressed={d.getTime() === day.getTime()} onClick={() => setDay(d)} style={{ ...button(d.getTime() === day.getTime()), minHeight: 56, padding: '0 14px', flex: '0 0 auto', flexDirection: 'column', gap: 0 }}><span style={{ fontSize: 12, fontWeight: 600 }}>{d.toLocaleDateString('es-MX', { weekday: 'short' })}</span><span>{d.getDate()}</span></button>)}</div>
        {slots === null ? <p style={text}>Buscando horarios…</p> : !slots.length ? <p style={text}>No hay horarios disponibles este día.</p>
          : <div role="group" aria-label="Hora" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{slots.map((s) => { const k = s.id ?? s.startsAt; const on = (slot?.id ?? slot?.startsAt) === k; return <button key={k} type="button" className="rs-chip" aria-pressed={on} onClick={() => setSlot(s)} style={{ ...button(on), minHeight: 44, padding: '0 16px' }}>{fmt(s.startsAt, tz, { timeStyle: 'short' })}{s.seatsLeft != null ? ` · ${s.seatsLeft} lugares` : ''}</button> })}</div>}
      </fieldset>}
      {slot && <fieldset style={{ ...box, margin: 0 }}><legend style={{ ...text, color: INK, fontWeight: 700, float: 'left', width: '100%' }}>Tus datos</legend>
        {[['guestName', 'Nombre', 'text', 'name', true], ['guestEmail', 'Correo', 'email', 'email', true], ['guestPhone', page.requirePhone ? 'Teléfono' : 'Teléfono (opcional)', 'tel', 'tel', page.requirePhone]].map(([k, label, type, auto, req]) => <label key={k} style={{ display: 'grid', gap: 6, fontFamily: SANS, fontSize: 14, fontWeight: 600, color: INK }}>{label}<input className="rv-input" type={type} autoComplete={auto} required={req} maxLength={k === 'guestEmail' ? 254 : 160} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></label>)}
        <label style={{ display: 'grid', gap: 6, fontFamily: SANS, fontSize: 14, fontWeight: 600, color: INK }}>Notas (opcional)<textarea className="rv-input" rows={3} maxLength={500} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        {(p.cancellationPolicy || p.reschedulePolicy || p.privacyNotice) && <details style={{ fontFamily: SANS, fontSize: 14, color: MUTED }}><summary style={{ minHeight: 44, lineHeight: '44px', cursor: 'pointer', color: INK }}>Políticas del servicio</summary>{[p.cancellationPolicy, p.reschedulePolicy, p.punctualityPolicy, p.privacyNotice].filter(Boolean).map((t, i) => <p key={i} style={{ ...text, whiteSpace: 'pre-wrap' }}>{t}</p>)}</details>}
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 44, fontFamily: SANS, color: INK }}><input type="checkbox" required checked={form.accept} onChange={(e) => setForm({ ...form, accept: e.target.checked })} />Acepto las políticas del servicio</label>
        <p style={{ ...text, fontSize: 13 }}>{p.requiresApproval ? 'Enviarás una solicitud: el negocio la confirmará por correo.' : 'Tu cita quedará confirmada al enviar.'}</p>
        <Alert>{error}</Alert>
        <button type="submit" className="rs-btn" disabled={busy || !live()} style={button(true)}>{busy ? 'Enviando…' : p.requiresApproval ? 'Enviar solicitud' : 'Confirmar cita'}</button>
      </fieldset>}
      {!slot && <Alert>{error}</Alert>}
    </form>
  </Section>
}

const STATUS = { PENDING: 'Por confirmar', HELD: 'Apartada', CONFIRMED: 'Confirmada', CANCELLED: 'Cancelada', COMPLETED: 'Atendida', NO_SHOW: 'No asististe' }
function BookingManage({ title, servicesHref }) {
  const hydrated = useHydrated()
  const token = hydrated ? new URLSearchParams(window.location.hash.slice(1)).get('t') ?? '' : ''
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [mode, setMode] = useState('view')
  const [day, setDay] = useState(() => dayStart(new Date()))
  const [slots, setSlots] = useState(null)
  const [busy, setBusy] = useState(false)
  const cancelKey = useMemo(() => newKey('bc'), [])
  const load = () => services.booking(token).then(setData).catch((e) => setError(e.status === 404 ? 'El enlace no es válido o ya venció.' : e.message))
  useEffect(() => { if (live() && token) load() }, [token]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (mode !== 'reschedule') return
    setSlots(null)
    services.manageAvailability(token, { from: day.toISOString(), to: new Date(day.getTime() + 86400000).toISOString() }).then((a) => setSlots(a.kind === 'session' ? a.sessions : a.slots)).catch((e) => { setSlots([]); setError(e.message) })
  }, [mode, day]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!live()) return <Section title={title}><div style={box}><p style={{ ...text, color: INK }}><strong>Corte de cabello</strong> · sábado 28 de diciembre, 11:00</p><p style={text}>Confirmada · referencia RB-1024</p></div></Section>
  if (!hydrated) return <Section title={title}><p style={text}>Cargando…</p></Section>
  if (!token) return <Section title={title}><p style={text}>Abre el enlace del correo de tu reserva para verla o cambiarla.</p><a className="rs-btn" href={safeHref(servicesHref, '/servicios')} style={button(false)}>Ver servicios</a></Section>
  if (error && !data) return <Section title={title}><Alert>{error}</Alert></Section>
  if (!data) return <Section title={title}><div aria-busy="true" style={{ minHeight: 160, borderRadius: RADIUS_LG, background: SKELETON_BG }} /></Section>
  const b = data.booking, tz = b.timezone
  const act = async (fn) => { setBusy(true); setError(''); try { setData(await fn()); setMode('view') } catch (e) { setError(e.message) } finally { setBusy(false) } }
  return <Section title={title}>
    <div style={box}>
      <p style={{ ...text, color: INK }}><strong>{b.service?.name}</strong> · {fmt(b.startsAt, tz, { dateStyle: 'full', timeStyle: 'short' })}</p>
      <p style={text}>{STATUS[b.status] ?? b.status} · referencia {b.reference}{data.page?.location ? ` · ${data.page.location}` : ''}</p>
      {b.meeting?.url && /^https:\/\//.test(b.meeting.url) && <a href={b.meeting.url} style={{ fontFamily: SANS, color: ACCENT }}>Entrar a la videollamada</a>}
      {b.calendar?.ics && <a href={b.calendar.ics} style={{ fontFamily: SANS, color: ACCENT }}>Agregar a mi calendario</a>}
      <Alert>{error}</Alert>
      {mode === 'view' && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {data.actions.includes('reschedule') && <button type="button" className="rs-btn" onClick={() => setMode('reschedule')} style={button(false)}>Cambiar horario</button>}
        {data.actions.includes('cancel') && <button type="button" className="rs-btn" onClick={() => setMode('confirm-cancel')} style={button(false)}>Cancelar reserva</button>}
        {!data.actions.length && <p style={text}>Esta reserva ya no se puede cambiar en línea.</p>}
      </div>}
      {mode === 'confirm-cancel' && <div role="alertdialog" aria-label="Confirmar cancelación" style={{ display: 'grid', gap: 8 }}>
        <p style={{ ...text, color: INK }}>¿Seguro que quieres cancelar esta reserva?</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" className="rs-btn" disabled={busy} onClick={() => act(() => services.cancel(token, cancelKey))} style={button(true)}>Sí, cancelar</button><button type="button" className="rs-btn" onClick={() => setMode('view')} style={button(false)}>No</button></div>
      </div>}
      {mode === 'reschedule' && <div style={{ display: 'grid', gap: 10 }}>
        <div role="group" aria-label="Día" style={{ display: 'flex', gap: 8, overflowX: 'auto' }}>{Array.from({ length: 14 }, (_, i) => new Date(dayStart(new Date()).getTime() + i * 86400000)).map((d) => <button key={d.getTime()} type="button" className="rs-chip" aria-pressed={d.getTime() === day.getTime()} onClick={() => setDay(d)} style={{ ...button(d.getTime() === day.getTime()), minHeight: 44, padding: '0 12px', flex: '0 0 auto' }}>{d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric' })}</button>)}</div>
        {slots === null ? <p style={text}>Buscando horarios…</p> : !slots.length ? <p style={text}>No hay horarios este día.</p> : <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{slots.map((s) => <button key={s.id ?? s.startsAt} type="button" className="rs-chip" disabled={busy} onClick={() => act(() => services.reschedule(token, s.id ? { sessionId: s.id } : { startsAt: s.startsAt }, newKey('br')))} style={{ ...button(false), minHeight: 44 }}>{fmt(s.startsAt, tz, { timeStyle: 'short' })}</button>)}</div>}
        <button type="button" onClick={() => setMode('view')} style={{ background: 'none', border: 0, minHeight: 44, color: MUTED, fontFamily: SANS, cursor: 'pointer', textAlign: 'left' }}>Volver</button>
      </div>}
    </div>
  </Section>
}

export const ServicesCollectionBlock = defineBlock({ type: 'ServicesCollectionBlock', label: 'Servicios reservables', category: 'atlas-bookings', defaultProps: { title: 'Nuestros servicios', detailHref: '/reservar', ctaLabel: 'Reservar', columns: 3 }, fields: { title: { type: 'text', label: 'Título' }, detailHref: { type: 'link', label: 'Página para reservar' }, ctaLabel: { type: 'text', label: 'Texto del botón' }, columns: { type: 'number', label: 'Columnas', min: 1, max: 4 } }, groups: [{ label: 'Contenido', fields: ['title', 'detailHref', 'ctaLabel', 'columns'] }], render: (p) => <ServicesCollection {...p} /> })
export const ServiceBookingBlock = defineBlock({ type: 'ServiceBookingBlock', label: 'Reservar un servicio', category: 'atlas-bookings', defaultProps: { title: '', pageSlug: '', manageHref: '/mi-reserva' }, fields: { title: { type: 'text', label: 'Título (vacío usa el de la página de reservas)' }, pageSlug: { type: 'text', label: 'Página de reservas fija (vacío usa la del enlace)' }, manageHref: { type: 'link', label: 'Página para consultar la reserva' } }, groups: [{ label: 'Contenido', fields: ['title', 'pageSlug', 'manageHref'] }], render: (p) => <ServiceBooking {...p} /> })
export const BookingManageBlock = defineBlock({ type: 'BookingManageBlock', label: 'Consultar mi reserva', category: 'atlas-bookings', defaultProps: { title: 'Mi reserva', servicesHref: '/servicios' }, fields: { title: { type: 'text', label: 'Título' }, servicesHref: { type: 'link', label: 'Página de servicios' } }, groups: [{ label: 'Contenido', fields: ['title', 'servicesHref'] }], render: (p) => <BookingManage {...p} /> })

export const serviceBlocks = [ServicesCollectionBlock, ServiceBookingBlock, BookingManageBlock]
