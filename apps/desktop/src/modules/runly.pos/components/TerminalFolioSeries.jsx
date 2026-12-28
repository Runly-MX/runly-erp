// Administración > Cajas: the folio series a register emits with. Runly POS (Windows/Android) cannot sell without a
// DEVICE series, and before this the only way to create one was the API. The server keeps one active series per terminal.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle, Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, TextField } from '@runly/ui'
import { Hash } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { runly } from '../../../lib/runly'
import { POS_ADMIN_TOUCH } from './adminTouch.js'

const CODE = /^[A-Z0-9]{1,8}(-[A-Z0-9]{1,8}){0,2}$/
const suggest = (t) => (t.code || t.name || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').filter(Boolean).slice(0, 3).map((p) => p.slice(0, 8)).join('-')

export default function TerminalFolioSeries({ terminal }) {
  const { session } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const token = session?.access_token
  const qc = useQueryClient()
  const key = ['pos-series', activeCompanyId]
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const list = useQuery({ queryKey: key, queryFn: () => runly.posCommercial.listSeries({}, token), enabled: Boolean(token && activeCompanyId) })
  const active = (list.data?.data ?? []).find((s) => s.terminalId === terminal.id && s.status === 'ACTIVE')
  const create = useMutation({
    mutationFn: () => runly.posCommercial.createSeries({ outletId: terminal.outletId, terminalId: terminal.id, code, issuer: 'DEVICE' }, token),
    onSuccess: () => { qc.invalidateQueries({ queryKey: key }); toast.success('Serie de folios creada.'); setOpen(false) },
    onError: (e) => toast.error(e?.message ?? 'No se pudo crear la serie.'),
  })
  const valid = CODE.test(code)

  return (
    <>
      <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
        onClick={() => { setCode(suggest(terminal)); setOpen(true) }} aria-label={`Serie de folios de ${terminal.name}`}>
        <Hash size={13} />{active ? active.code : 'Crear folios'}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="md" className={POS_ADMIN_TOUCH}>
          <DialogHeader icon={Hash}>
            <DialogTitle>Serie de folios · {terminal.name}</DialogTitle>
            <DialogDescription>La serie numera los comprobantes de esta caja. Runly POS para Windows y Android necesita una serie de dispositivo para vender, con o sin conexión.</DialogDescription>
          </DialogHeader>
          {active ? (
            <div className="flex flex-col gap-2 py-2 text-sm">
              <div className="flex items-center gap-2"><span className="font-semibold">{active.code}</span><Badge variant="secondary">{active.issuer === 'DEVICE' ? 'Dispositivo' : 'Servidor'}</Badge></div>
              <p className="text-muted-foreground">Siguiente folio por asignar: {active.nextNumber}. Bloques entregados a dispositivos: {active.leases?.length ?? 0}.</p>
              {active.issuer !== 'DEVICE' && <p className="text-muted-foreground">Esta caja numera desde el servidor. Una caja de Runly POS necesita una serie de dispositivo; usa otra caja para el equipo.</p>}
            </div>
          ) : (
            <form id={`series-${terminal.id}`} onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate() }} className="flex flex-col gap-2 py-2">
              <TextField label="Código de la serie" required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Ej. CAJA1"
                hint="Mayúsculas y números, hasta 3 partes separadas por guion (ej. SUC1-CAJA2). Es único en la empresa y no se puede cambiar." />
              <Alert variant="warning"><AlertTitle>Esta caja será solo para Runly POS instalado</AlertTitle><AlertDescription>Con serie de dispositivo ya no podrás abrir {terminal.name} desde el navegador. Si también cobras en la web, crea otra caja para el equipo.</AlertDescription></Alert>
            </form>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>{active ? 'Cerrar' : 'Cancelar'}</Button>
            {!active && <Button type="submit" form={`series-${terminal.id}`} disabled={!valid || create.isPending}>{create.isPending ? 'Creando...' : 'Crear serie de dispositivo'}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
