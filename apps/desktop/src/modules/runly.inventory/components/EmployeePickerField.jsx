import { useEffect, useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ComboboxField } from '@runly/ui'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { intakeRequest } from '../lib/intake.js'

function useAssignees(params, enabled) {
  const token = useAuth().session?.access_token
  const { activeCompanyId } = useActiveCompany()
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()
  return useQuery({
    queryKey: ['inventory', 'assignees', activeCompanyId, query],
    queryFn: () => intakeRequest({ apiBaseUrl: getApiUrl(), token, companyId: activeCompanyId, path: `/inventory/assignees?${query}` }),
    enabled: Boolean(token && activeCompanyId) && enabled,
    staleTime: 60 * 1000,
    placeholderData: keepPreviousData,
  })
}

const toOption = (p) => ({
  value: p.id,
  label: p.name || p.email || p.id,
  avatar: { src: p.avatarUrl ?? undefined, name: p.name },
  description: [p.employeeCode ? `No. ${p.employeeCode}` : null, p.email].filter(Boolean).join(' · ') || undefined,
  keywords: [p.employeeCode, p.email, p.jobTitle].filter(Boolean).join(' '),
})

// Collaborator picker searched on the server (photo, employee number, email), so
// anyone can be found however many collaborators the company has. Same props as
// ComboboxField, minus options / loading; onPerson(person | null) also gets the
// picked row ({ id, name, employeeCode, email, avatarUrl }).
export function EmployeePickerField({ value, disabled, onChange, onValueChange, onPerson, ...props }) {
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 250)
    return () => clearTimeout(timer)
  }, [search])
  const results = useAssignees({ search: term }, !disabled)
  // The selected person may be outside the current results: resolve it by id.
  const selected = useAssignees({ ids: value || '' }, Boolean(value))
  const people = useMemo(() => {
    const rows = [...(selected.data ?? []), ...(results.data ?? [])]
    return rows.filter((row, i) => rows.findIndex((r) => r.id === row.id) === i)
  }, [results.data, selected.data])
  const emit = onChange ?? onValueChange
  const handleChange = (next) => { emit?.(next); onPerson?.(people.find((p) => p.id === next) ?? null) }
  return (
    <ComboboxField
      searchPlaceholder="Buscar por nombre, número o correo..."
      {...props}
      value={value}
      disabled={disabled}
      options={people.map(toOption)}
      onChange={handleChange}
      loading={results.isFetching && !results.data}
      filter={false}
      onSearchChange={setSearch}
      emptyText={term ? 'Ningún colaborador coincide' : 'Sin colaboradores'}
    />
  )
}
