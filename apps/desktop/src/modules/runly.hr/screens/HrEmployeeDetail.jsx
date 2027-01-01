import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RunlyDetail, ConfirmDialog, RecordHeader, DetailSkeleton, NotFoundState } from '@runly/ui'
import { ArrowLeft, ShieldBan } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { runly } from '../../../lib/runly'
import { HR_EMPLOYEE_DETAIL } from '../blueprints/hr-employee-detail.blueprint.js'
import { componentRegistry } from '../../../lib/moduleComponentRegistry.js'
import { useMiraiRecordContext } from '../../runly.chat/lib/miraiPageContext'
import { ConnectionSections } from '../../../shell/connections/ConnectionSections.jsx'
import { RecordTasks } from '../../../components/RecordTasks.jsx'
import { RecordScreenSplit } from '../../../components/RecordScreenSplit.jsx'
import { useRecordViewDesign } from '../../../hooks/useRecordViewDesign.jsx'
import { HR_EMPLOYEES_BLUEPRINT } from '../blueprints/hr-employee-table.blueprint.js'

const API_BASE = getApiUrl()

// Mounted by HrScreen.jsx, which owns the actual /hr/* route parsing and
// passes the resolved employeeId down as a prop (this screen is never
// route-matched directly — see HrScreen.jsx's detailEmployeeId branch).
export default function HrEmployeeDetail({ employeeId }) {
  const [listSignal, setListSignal] = useState(0)
  return (
    <RecordScreenSplit blueprint={HR_EMPLOYEES_BLUEPRINT} storageKey="hr" listPath="/app/m/runly.hr/hr/employees" activeId={employeeId} refreshSignal={listSignal}>
      {(showListAction) => (
        <EmployeeRecord key={employeeId} employeeId={employeeId} showListAction={showListAction} onChanged={() => setListSignal((n) => n + 1)} />
      )}
    </RecordScreenSplit>
  )
}

function EmployeeRecord({ employeeId, showListAction, onChanged }) {
  const { session, userProfile } = useAuth()
  const token = session?.access_token
  const navigate = useNavigate()
  const { activeCompanyId } = useActiveCompany()
  const queryClient = useQueryClient()
  const [enabledConfirm, setEnabledConfirm] = useState(false)
  const design = useRecordViewDesign(HR_EMPLOYEE_DETAIL.key, HR_EMPLOYEE_DETAIL)

  const permissions = userProfile?.permissions ?? []
  const hasPermission = (k) => Boolean(userProfile?.isAdmin || permissions.includes(k))
  const canUpdate = hasPermission('hr.employee.update')
  const canDelete = hasPermission('hr.employee.delete')

  const employeeQuery = useQuery({
    queryKey: ['hr-employee', employeeId],
    queryFn: () => runly.hr.getEmployee(employeeId, token),
    enabled: Boolean(token && employeeId),
  })
  const employee = employeeQuery.data?.data ?? null

  useMiraiRecordContext({
    recordType: 'employee',
    recordId: employee?.id,
    label: employee ? `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() : undefined,
  })

  const toggleEnabledMutation = useMutation({
    mutationFn: (enabled) => runly.hr.setEmployeeEnabled(employeeId, enabled, token),
    onMutate: (enabled) =>
      toast.loading(enabled ? 'Habilitando colaborador...' : 'Deshabilitando colaborador...'),
    onSuccess: (_, enabled, toastId) => {
      toast.success(enabled ? 'Colaborador habilitado' : 'Colaborador deshabilitado', { id: toastId })
      queryClient.invalidateQueries({ queryKey: ['hr-employees'] })
      queryClient.invalidateQueries({ queryKey: ['hr-employee', employeeId] })
      setEnabledConfirm(false)
      onChanged()
    },
    onError: (_, enabled, toastId) =>
      toast.error(
        enabled ? 'No se pudo habilitar el colaborador' : 'No se pudo deshabilitar el colaborador',
        { id: toastId },
      ),
  })

  if (employeeQuery.isLoading) {
    return (
      <div className="p-4 md:p-6">
        <DetailSkeleton />
      </div>
    )
  }

  if (!employee) {
    return (
      <NotFoundState title="Este colaborador no existe" description="Puede que se haya eliminado o que pertenezca a otra empresa." back={{ label: "Ver colaboradores", onClick: () => navigate("/app/m/runly.hr/hr/employees") }} home={{ label: "Ir al inicio", onClick: () => navigate("/app/home") }} />
    )
  }

  const fullName = `${employee.firstName} ${employee.lastName}`.trim()

  const listPath = '/app/m/runly.hr/hr/employees'
  const isDisabled = employee.enabled === false

  return (
    <div className="px-4 pb-6 md:px-6 space-y-6 min-h-dvh">
      <RecordHeader
        bleed
        titleOnScroll
        crumbs={[
          { label: 'Colaboradores', onClick: () => navigate(listPath) },
          { label: fullName || 'Colaborador' },
        ]}
        title={fullName || 'Colaborador'}
        share={{ title: fullName || 'Colaborador' }}
        actions={[
          showListAction,
          design.action,
          { key: 'back', label: 'Volver', icon: <ArrowLeft className="h-4 w-4" />, placement: 'collapse', onClick: () => navigate(listPath) },
          {
            key: 'toggle',
            label: isDisabled ? 'Habilitar' : 'Deshabilitar',
            icon: <ShieldBan className="h-4 w-4" />,
            placement: isDisabled ? 'bar' : 'menu',
            destructive: !isDisabled,
            hidden: !canDelete,
            loading: toggleEnabledMutation.isPending,
            onClick: () => setEnabledConfirm(true),
          },
          { key: 'edit', label: 'Editar', variant: 'default', hidden: !canUpdate, onClick: () => navigate(`${listPath}/${employeeId}/edit`) },
        ]}
      />
      <RunlyDetail
        blueprint={design.blueprint}
        data={{ ...employee, fullName }}
        onFill={canUpdate ? () => navigate(`${listPath}/${employeeId}/edit`) : undefined}
        extras={{
          related: <ConnectionSections targetType="hr_employee" targetId={employeeId} />,
          activity: <RecordTasks type="hr_employee" id={employeeId} />,
        }}
        token={token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE}
        componentRegistry={componentRegistry}
        onAttachmentsChange={() => queryClient.invalidateQueries({ queryKey: ['hr-employee', employeeId] })}
        heroActions={false}
      />

      {design.dialog}
      <ConfirmDialog
        open={enabledConfirm}
        onOpenChange={setEnabledConfirm}
        title={employee.enabled === false ? 'Habilitar colaborador' : 'Deshabilitar colaborador'}
        description={
          employee.enabled === false
            ? `¿Deseas habilitar nuevamente a ${fullName}?`
            : `¿Deseas deshabilitar a ${fullName}? No podrá acceder al sistema mientras esté deshabilitado.`
        }
        confirmLabel={employee.enabled === false ? 'Habilitar' : 'Deshabilitar'}
        onConfirm={() => toggleEnabledMutation.mutate(employee.enabled === false)}
        loading={toggleEnabledMutation.isPending}
      />
    </div>
  )
}
