import { useState } from 'react'
import { PageHeader, Tabs, TabsList, TabsTrigger, TabsContent } from '@runly/ui'
import { usePosSettings, usePosOutlets } from '../hooks/usePosSettings'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { useAuth } from '../../../auth/AuthProvider'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'
import PosDeviceAccess from '../components/PosDeviceAccess.jsx'
import PosDomainsTab from '../components/PosDomainsTab.jsx'
import { useCan } from '../../../auth/useCan.js'
import PosBookingsLinkPanel from '../components/PosBookingsLinkPanel.jsx'
import PrintPolicyTab from '../components/PrintPolicyTab.jsx'
import GeneralTab from '../admin/GeneralTab.jsx'
import OutletsTab from '../admin/OutletsTab.jsx'
import PaymentMethodsTab from '../admin/PaymentMethodsTab.jsx'
import RestaurantAdmin from '../admin/RestaurantAdmin.jsx'

function PosSettingsView() {
  const [tab, setTab] = useState('general')
  const { data: settings } = usePosSettings()
  const { data: outlets = [] } = usePosOutlets()
  const canManage = useCan('pos.settings.manage')
  // Restaurant tools only show when the business (or any outlet) serves tables.
  const restaurant = (settings?.mode ?? 'RESTAURANT') !== 'RETAIL' || outlets.some((o) => ['RESTAURANT', 'HYBRID'].includes(o.mode))
  return (
    <div className={`min-h-full bg-[hsl(var(--background))] p-4 sm:p-6 lg:p-8 ${POS_ADMIN_TOUCH}`}>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <PageHeader
          title="Administración del punto de venta"
          description="Tu negocio, sus sucursales, cajas y formas de pago. Lo de restaurante aparece solo si lo necesitas."
        />
        <Tabs value={restaurant || tab !== 'restaurant' ? tab : 'general'} onValueChange={setTab}>
          <div className="overflow-x-auto pb-0.5">
            <TabsList className="mb-2 w-full min-w-max">
              <TabsTrigger value="general">General</TabsTrigger>
              <TabsTrigger value="cajas">
                <span className="sm:hidden">Cajas</span>
                <span className="hidden sm:inline">Cajas y pagos</span>
              </TabsTrigger>
              <TabsTrigger value="links">
                <span className="sm:hidden">Enlaces</span>
                <span className="hidden sm:inline">Cajas por enlace</span>
              </TabsTrigger>
              {restaurant && <TabsTrigger value="restaurant">Restaurante</TabsTrigger>}
              <TabsTrigger value="print">Impresión</TabsTrigger>
              <TabsTrigger value="bookings">Reservas</TabsTrigger>
              {canManage && <TabsTrigger value="domains">Dominios</TabsTrigger>}
              <TabsTrigger value="advanced">Avanzado</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="general">
            <div className="flex flex-col gap-6">
              <GeneralTab part="general" />
              <OutletsTab section="outlets" />
            </div>
          </TabsContent>
          <TabsContent value="cajas">
            <div className="flex flex-col gap-6">
              <OutletsTab section="terminals" />
              <PaymentMethodsTab />
            </div>
          </TabsContent>
          {/* Like Asistencia's kiosks: each register opens apart at /app/p/pos/<link>, outside the ERP. */}
          <TabsContent value="links"><PosDeviceAccess /></TabsContent>
          {restaurant && <TabsContent value="restaurant"><RestaurantAdmin onEditOutlets={() => setTab('general')} /></TabsContent>}
          <TabsContent value="print"><PrintPolicyTab /></TabsContent>
          <TabsContent value="bookings"><PosBookingsLinkPanel outlets={outlets} appointmentsEnabled={Boolean(settings?.appointmentsEnabled)} /></TabsContent>
          {canManage && <TabsContent value="domains"><PosDomainsTab /></TabsContent>}
          <TabsContent value="advanced"><GeneralTab part="advanced" /></TabsContent>
        </Tabs>
      </div>
    </div>
  )
}

export default function PosSettingsScreen() {
  const {activeCompanyId}=useActiveCompany()
  const {userProfile}=useAuth()
  return <PosSettingsView key={`${userProfile?.id}:${activeCompanyId}`} />
}
