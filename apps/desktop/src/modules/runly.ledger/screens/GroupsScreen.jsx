import { companyFetch } from '../../../lib/companyFetch.js'
// apps/desktop/src/modules/runly.ledger/screens/GroupsScreen.jsx
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader, Button, EmptyState, ErrorState, TextField, Card, Badge } from '@runly/ui'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@runly/ui'
import { Plus, FolderOpen, ChevronRight, Users, Landmark } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { LedgerListSkeleton, LedgerStatStrip } from '../components/LedgerStatCard.jsx'

const API_BASE = getApiUrl()

export default function GroupsScreen() {
  const navigate    = useNavigate()
  const { session } = useAuth()
  const token       = session?.access_token ?? null
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName]       = useState('')

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['ledger-groups', token],
    queryFn: async () => {
      const res = await companyFetch(`${API_BASE}/ledger/groups`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error('No se pudieron cargar los grupos.')
      return res.json()
    },
    enabled: !!token,
  })

  async function handleCreate(e) {
    e.preventDefault()
    if (!newName.trim()) return
    const res = await companyFetch(`${API_BASE}/ledger/groups`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      toast.error(err.error ?? 'No se pudo crear el grupo.')
      return
    }
    toast.success('Grupo creado.')
    setNewName('')
    setCreateOpen(false)
    queryClient.invalidateQueries({ queryKey: ['ledger-groups'] })
  }

  const groups = data?.data ?? []

  if (isLoading) {
    return <LedgerListSkeleton stats={3} cards={3} />
  }

  if (isError) return <ErrorState description="No se pudieron cargar los grupos." onRetry={refetch} />

  return (
    <div className="flex flex-col">
      <div className="px-4 sm:px-6 pt-4 sm:pt-5">
        <PageHeader
          eyebrow="Runly Ledger"
          title="Grupos"
          description="Espacios compartidos para colaborar en cuentas bancarias."
          actions={
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus size={14} className="mr-1" /> Nuevo grupo
            </Button>
          }
        />

        {groups.length > 0 && (
          <LedgerStatStrip
            className="mb-2"
            items={[
              { key: 'groups', label: 'Grupos', value: groups.length, icon: FolderOpen, tone: 'brand' },
              { key: 'members', label: 'Miembros totales', value: groups.reduce((sum, g) => sum + Number(g.member_count ?? 0), 0), icon: Users, tone: 'violet' },
              { key: 'accounts', label: 'Cuentas en grupos', value: groups.reduce((sum, g) => sum + Number(g.account_count ?? 0), 0), icon: Landmark, tone: 'amber' },
            ]}
          />
        )}
      </div>

      <div className="px-4 sm:px-6 pb-6 pt-4">
        {groups.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title="Sin grupos"
            description="Crea un grupo para empezar a colaborar en cuentas compartidas."
            action={{ label: 'Nuevo grupo', onClick: () => setCreateOpen(true) }}
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {groups.map((group) => (
              <Card
                key={group.id}
                variant="interactive"
                className="flex items-center gap-4 p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
                onClick={() => navigate(`/app/m/runly.ledger/groups/${group.id}`)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && navigate(`/app/m/runly.ledger/groups/${group.id}`)}
              >
                <div className="media-placeholder flex h-12 w-12 shrink-0 items-center justify-center rounded-xl">
                  <FolderOpen size={20} aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-semibold">{group.name}</div>
                  <div className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5">
                    {group.member_count} miembro{Number(group.member_count) !== 1 ? 's' : ''} · {group.account_count} cuenta{Number(group.account_count) !== 1 ? 's' : ''}
                  </div>
                </div>
                <Badge variant="secondary" className="shrink-0 capitalize">{group.my_role}</Badge>
                <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-[hsl(var(--muted-foreground))]" />
              </Card>
            ))}
          </div>
        )}
      </div>

      <Dialog open={createOpen} onOpenChange={(v) => { if (!v) setCreateOpen(false) }}>
        <DialogContent size="sm" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Nuevo grupo</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4 pt-2">
            <TextField
              label="Nombre del grupo"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ej. Finanzas Q2"
              autoFocus
              maxLength={128}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>Cancelar</Button>
              <Button type="submit" variant="primary" size="sm" disabled={!newName.trim()}>Crear</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
