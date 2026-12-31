import { useSearchParams } from 'react-router-dom'
import { ChevronRight, CreditCard, Globe, Link2, MonitorSmartphone, Nfc, Palette, Percent, Printer, Store, Users, UtensilsCrossed, CalendarClock, Warehouse } from 'lucide-react'
import { PageHeader, cn } from '@runly/ui'
import { usePosSettings, usePosOutlets } from '../hooks/usePosSettings'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { useAuth } from '../../../auth/AuthProvider'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'
import PosDeviceAccess from '../components/PosDeviceAccess.jsx'
import PosDomainsTab from '../components/PosDomainsTab.jsx'
import { useCan } from '../../../auth/useCan.js'
import PosBookingsLinkPanel from '../components/PosBookingsLinkPanel.jsx'
import PrintPolicyTab from '../components/PrintPolicyTab.jsx'
import AppearanceTab from '../admin/AppearanceTab.jsx'
import GeneralTab from '../admin/GeneralTab.jsx'
import OutletsTab from '../admin/OutletsTab.jsx'
import PaymentMethodsTab from '../admin/PaymentMethodsTab.jsx'
import CardTerminalsTab from '../admin/CardTerminalsTab.jsx'
import RestaurantAdmin from '../admin/RestaurantAdmin.jsx'
import StaffTab from '../admin/StaffTab.jsx'

// One section at a time. On a phone the list is the first screen and each section goes back to it; the section travels in
// the address (?s=), so the browser's Back works and other screens can link to one.
function PosSettingsView() {
  const [params, setParams] = useSearchParams()
  const { data: settings } = usePosSettings()
  const { data: outlets = [] } = usePosOutlets()
  const canManage = useCan('pos.settings.manage')
  // Restaurant tools only show when the business (or any outlet) serves tables.
  const restaurant = (settings?.mode ?? 'RESTAURANT') !== 'RETAIL' || outlets.some((o) => ['RESTAURANT', 'HYBRID'].includes(o.mode))
  const appointments = Boolean(settings?.appointmentsEnabled)
  const open = (id) => setParams(id ? { s: id } : {})
  const sections = [
    { id: 'negocio', icon: Store, title: 'Tu negocio', text: 'Tienda, restaurante o mixto', body: <GeneralTab part="general" /> },
    { id: 'sucursales', icon: Warehouse, title: 'Sucursales', text: 'Los lugares donde vendes', body: <OutletsTab section="outlets" /> },
    { id: 'cajas', icon: MonitorSmartphone, title: 'Cajas', text: 'Donde cobras y sus folios', body: <OutletsTab section="terminals" /> },
    { id: 'cajeros', icon: Users, title: 'Cajeros', text: 'Quién cobra y quién autoriza', body: <StaffTab /> },
    { id: 'pagos', icon: CreditCard, title: 'Formas de pago', text: 'Efectivo, tarjeta, transferencia', body: <PaymentMethodsTab /> },
    canManage && { id: 'terminales', icon: Nfc, title: 'Terminales de tarjeta', text: 'Cobra sin escribir el importe', body: <CardTerminalsTab /> },
    restaurant && { id: 'restaurante', icon: UtensilsCrossed, title: 'Restaurante', text: 'Mesas, cocina y modificadores', body: <RestaurantAdmin onEditOutlets={() => open('sucursales')} /> },
    (restaurant || appointments) && { id: 'reservas', icon: CalendarClock, title: 'Reservas y citas', text: 'Horarios y capacidad', body: <PosBookingsLinkPanel outlets={outlets} appointmentsEnabled={appointments} /> },
    { id: 'impresion', icon: Printer, title: 'Impresión', text: 'Cuándo se imprime el ticket', body: <PrintPolicyTab /> },
    // Like Asistencia's kiosks: each register opens apart at /app/p/pos/<link>, outside the ERP.
    { id: 'enlaces', icon: Link2, title: 'Cajas por enlace', text: 'Cobrar desde una tableta con PIN', body: <PosDeviceAccess /> },
    { id: 'apariencia', icon: Palette, title: 'Apariencia', text: 'Tu logo y tu color', body: <AppearanceTab /> },
    canManage && { id: 'dominios', icon: Globe, title: 'Dominios', text: 'Tu propia dirección web', body: <PosDomainsTab /> },
    { id: 'impuestos', icon: Percent, title: 'Impuestos', text: 'La tasa que se aplica', body: <GeneralTab part="advanced" /> },
  ].filter(Boolean)
  const chosen = sections.find((s) => s.id === params.get('s'))
  const current = chosen ?? sections[0]
  return (
    <div className={`min-h-full bg-[hsl(var(--background))] p-4 sm:p-6 lg:p-8 ${POS_ADMIN_TOUCH}`}>
      <div className="mx-auto w-full max-w-6xl">
        <div className={cn(chosen && 'max-lg:hidden')}><PageHeader title="Administración" description="Elige qué quieres ajustar." className="pb-5" /></div>
        <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <nav aria-label="Secciones de administración" className={cn('flex flex-col gap-1 self-start max-lg:rounded-lg max-lg:border max-lg:border-[hsl(var(--border))] max-lg:bg-[hsl(var(--card))] max-lg:p-2 lg:sticky lg:top-6', chosen && 'max-lg:hidden')}>
            {sections.map(({ id, icon: Icon, title, text }) => {
              const active = id === current.id
              return (
                <button key={id} type="button" onClick={() => open(id)} aria-current={active ? 'page' : undefined}
                  className={cn('flex min-h-14 items-center gap-3 rounded-md px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]', active ? 'lg:bg-(--brand-soft)' : 'hover:bg-[hsl(var(--muted))]')}>
                  <Icon className={cn('h-5 w-5 shrink-0 text-[hsl(var(--muted-foreground))]', active && 'lg:text-(--brand-primary-text) lg:dark:text-(--brand-primary-on-dark)')} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block font-semibold text-[hsl(var(--foreground))]', active && 'lg:text-(--brand-primary-text) lg:dark:text-(--brand-primary-on-dark)')}>{title}</span>
                    <span className="block truncate text-sm text-[hsl(var(--muted-foreground))]">{text}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))] lg:hidden" aria-hidden="true" />
                </button>
              )
            })}
          </nav>
          <section aria-label={current.title} className={cn('min-w-0', !chosen && 'max-lg:hidden')}>
            {chosen && <button type="button" onClick={() => open(null)} className="mb-3 flex min-h-11 items-center gap-1 font-semibold text-(--brand-primary-text) lg:hidden dark:text-(--brand-primary-on-dark)"><ChevronRight className="h-4 w-4 rotate-180" aria-hidden="true" />Administración</button>}
            {current.body}
          </section>
        </div>
      </div>
    </div>
  )
}

export default function PosSettingsScreen() {
  const {activeCompanyId}=useActiveCompany()
  const {userProfile}=useAuth()
  return <PosSettingsView key={`${userProfile?.id}:${activeCompanyId}`} />
}
