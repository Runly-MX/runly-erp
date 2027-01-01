import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { UserPlus } from 'lucide-react'
import { Button, PageHeader, RunlyTable, SegmentedControl } from '@runly/ui'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider.jsx'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { SUPPLIER_TABLE } from '../blueprints/supplier-table.blueprint.js'
import { ROOT } from '../lib/purchases-constants.js'

const API_BASE = getApiUrl()
const SCOPES = [{ value: 'suppliers', label: 'Proveedores' }, { value: 'all', label: 'Todo el directorio' }]

// Suppliers are directory contacts; Compras adds a profile, spend and history.
export default function PurchaseSuppliersScreen() {
  const navigate = useNavigate()
  const { session } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const [filters, setFilters] = useState(SUPPLIER_TABLE.schema.defaultFilters)
  // The table restores the remembered view on Volver; mirror what it reports.
  const onContextChange = useCallback(({ filters: reported }) => {
    const scope = reported.scope || 'suppliers'
    setFilters((current) => (current.scope === scope ? current : { scope }))
  }, [])

  return (
    <div className="min-h-dvh space-y-5 p-4 pb-24 md:p-6 md:pb-24">
      <PageHeader eyebrow="Compras" title="Proveedores" description="Tus proveedores vienen del directorio de contactos; aquí ves cuánto les compras y en qué condiciones."
        actions={<Button variant="outline" onClick={() => navigate('/app/m/runly.contacts/contacts/new')}><UserPlus className="h-4 w-4" />Nuevo contacto</Button>} />

      <SegmentedControl className="sm:w-80" ariaLabel="Contactos a mostrar" options={SCOPES} value={filters.scope} onChange={(scope) => setFilters({ scope })} />

      <RunlyTable
        key={activeCompanyId}
        blueprint={SUPPLIER_TABLE}
        token={session?.access_token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE}
        externalFilters={filters}
        onContextChange={onContextChange}
        onView={(row) => navigate(`${ROOT}/suppliers/${row.id}`)}
        rowHref={(row) => `${ROOT}/suppliers/${row.id}`}
      />
    </div>
  )
}
