import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle, Button, SelectField, TextField } from '@runly/ui'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly'
import { useSession } from './useDevices.js'
import { isSeriesCode, suggestSeriesCode } from './deviceState.js'

/**
 * Creates the folio series of a register. A device series takes the register off the browser (same warning as
 * runly.pos/components/TerminalFolioSeries.jsx); `allowServer` offers the server series for registers without a device.
 * With `formId` the button lives outside (the footer of a step).
 */
export default function SeriesForm({ terminal, allowServer = false, formId, onCreated }) {
  const { token } = useSession()
  const queryClient = useQueryClient()
  const [code, setCode] = useState(() => suggestSeriesCode(terminal))
  const [issuer, setIssuer] = useState('DEVICE')
  const create = useMutation({
    mutationFn: () => runly.posCommercial.createSeries({ outletId: terminal.outletId, terminalId: terminal.id, code, issuer }, token),
    onSuccess: () => { toast.success('Folios creados.'); queryClient.invalidateQueries({ queryKey: ['pos-commercial'] }); queryClient.invalidateQueries({ queryKey: ['pos-series'] }); onCreated?.() },
    onError: (e) => toast.error(e?.message ?? 'No se pudieron crear los folios.'),
  })
  return (
    <form id={formId} className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (isSeriesCode(code)) create.mutate() }}>
      <TextField label="Letras de los folios" required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Ej. CAJA1"
        hint={`Sus tickets se numerarán ${code || 'CAJA1'}-00000001, 00000002... Puedes dejar las que sugerimos; después ya no se cambian.`} />
      {allowServer && <SelectField label="¿Dónde se cobra?" value={issuer} onChange={setIssuer} options={[{ value: 'DEVICE', label: 'En un equipo con Runly POS' }, { value: 'SERVER', label: 'En el navegador' }]} />}
      {issuer === 'DEVICE' && (
        <Alert variant="warning"><AlertTitle>{terminal.name} cobrará solo desde el programa instalado</AlertTitle><AlertDescription>Para cobrar también desde el navegador, usa otra caja.</AlertDescription></Alert>
      )}
      {!formId && <Button type="submit" disabled={!isSeriesCode(code) || create.isPending} loading={create.isPending}>Crear folios</Button>}
    </form>
  )
}
