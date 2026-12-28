import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog, SelectField } from '@runly/ui'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly'
import { useSession } from './useDevices.js'
import { KIND_LABELS } from '../commerceSyncShared.jsx'

const HINTS = {
  ADMINISTRATIVE: 'Cambio de equipo o ya no se usa. Sus ventas anteriores se podrán recuperar normalmente.',
  LOST: 'Alguien más podría tenerlo. Todo lo que entregue después se revisa a mano antes de contar.',
  COMPROMISED: 'Crees que alguien copió su clave. Todo lo que entregue después se revisa a mano antes de contar.',
}

export default function RevokeDialog({ device, onClose, onRevoked }) {
  const { token } = useSession()
  const queryClient = useQueryClient()
  const [kind, setKind] = useState('ADMINISTRATIVE')
  const close = () => { setKind('ADMINISTRATIVE'); onClose() }
  const revoke = useMutation({
    mutationFn: () => runly.offlineDevices.revoke(device.id, 'Revocado desde Identidad', token, kind),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['offline-devices'] }); queryClient.invalidateQueries({ queryKey: ['pos-sync'] }); close(); onRevoked?.(); toast.success('Equipo desconectado. Lo pendiente se conserva en el equipo.') },
    onError: () => toast.error('No se pudo desconectar el equipo'),
  })
  return (
    <ConfirmDialog open={Boolean(device)} onOpenChange={(o) => !o && close()} title="Desconectar equipo" confirmLabel="Desconectar" loading={revoke.isPending} onConfirm={() => revoke.mutate()}
      description={`"${device?.label ?? ''}" ya no podrá vender ni descargar datos. Lo que ya registró se conserva y habrá que revisarlo.`}>
      <SelectField label="¿Por qué lo desconectas?" value={kind} onChange={setKind} options={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))} hint={HINTS[kind]} />
    </ConfirmDialog>
  )
}
