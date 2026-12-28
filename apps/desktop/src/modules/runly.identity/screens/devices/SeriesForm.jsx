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
 */
export default function SeriesForm({ terminal, allowServer = false, onCreated }) {
  const { token } = useSession()
  const queryClient = useQueryClient()
  const [code, setCode] = useState(() => suggestSeriesCode(terminal))
  const [issuer, setIssuer] = useState('DEVICE')
  const create = useMutation({
    mutationFn: () => runly.posCommercial.createSeries({ outletId: terminal.outletId, terminalId: terminal.id, code, issuer }, token),
    onSuccess: () => { toast.success('Serie de folios creada.'); queryClient.invalidateQueries({ queryKey: ['pos-commercial'] }); queryClient.invalidateQueries({ queryKey: ['pos-series'] }); onCreated?.() },
    onError: (e) => toast.error(e?.message ?? 'No se pudo crear la serie.'),
  })
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (isSeriesCode(code)) create.mutate() }}>
      <TextField label="Código de la serie" required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Ej. CAJA1"
        hint="Aparece en cada comprobante. Mayúsculas y números, hasta 3 partes con guion (ej. SUC1-CAJA2). Es única en la empresa y no se puede cambiar." />
      {allowServer && <SelectField label="¿Dónde se cobra?" value={issuer} onChange={setIssuer} options={[{ value: 'DEVICE', label: 'En un equipo con Runly POS' }, { value: 'SERVER', label: 'En el navegador' }]} />}
      {issuer === 'DEVICE' && (
        <Alert variant="warning"><AlertTitle>Esta caja será solo para Runly POS instalado</AlertTitle><AlertDescription>Con serie de dispositivo ya no podrás abrir {terminal.name} desde el navegador. Si también cobras en la web, crea otra caja para el equipo.</AlertDescription></Alert>
      )}
      <Button type="submit" disabled={!isSeriesCode(code) || create.isPending} loading={create.isPending}>{issuer === 'DEVICE' ? 'Crear serie de dispositivo' : 'Crear serie'}</Button>
    </form>
  )
}
