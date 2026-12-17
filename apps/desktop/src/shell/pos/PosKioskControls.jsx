import { useState } from 'react'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, TextField } from '@runly/ui'
import { Lock, LogOut, ShieldCheck } from 'lucide-react'
import { runly } from '../../lib/runly.js'

// The signed-in user's own password proves who is at the screen. The returned session is discarded: this only verifies.
async function verifyPassword(email, password) {
  if (!email || !password) throw new Error('Escribe tu contraseña.')
  try { await runly.auth.login({ identifier: email, password }) } catch { throw new Error('Contraseña incorrecta.') }
}

export function KioskLockScreen({ company, operator, email, onUnlock, onSwitchOperator }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault()
    setBusy(true); setError('')
    try { await verifyPassword(email, password); setPassword(''); onUnlock() } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return (
    <div role="dialog" aria-modal="true" aria-label="Caja bloqueada" className="fixed inset-0 z-[100] flex items-center justify-center bg-[hsl(var(--background))] p-4">
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-6 shadow-sm">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-(--brand-primary) text-(--brand-primary-foreground)"><Lock className="h-7 w-7" aria-hidden="true" /></span>
          <p className="text-sm font-medium text-[hsl(var(--muted-foreground))]">{company ?? 'Runly POS'}</p>
          <h1 className="text-xl font-bold">Caja bloqueada</h1>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">Operador: {operator ?? email}</p>
        </div>
        <TextField label="Contraseña" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} error={error} />
        <Button type="submit" size="lg" loading={busy}>Desbloquear</Button>
        <Button type="button" variant="ghost" onClick={onSwitchOperator}><LogOut className="mr-2 h-4 w-4" aria-hidden="true" />Cambiar de operador</Button>
      </form>
    </div>
  )
}

// Leaving kiosk mode needs the administration permission AND the password again.
export function ExitKioskDialog({ open, onOpenChange, email, canExit, onExit }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit() {
    setBusy(true); setError('')
    try {
      if (!canExit) throw new Error('Tu usuario no puede salir del modo kiosco.')
      await verifyPassword(email, password); setPassword(''); onExit()
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader icon={ShieldCheck}><DialogTitle>Salir del modo kiosco</DialogTitle><DialogDescription>Solo un administrador del punto de venta puede salir. Confirma con tu contraseña.</DialogDescription></DialogHeader>
        <TextField label="Contraseña" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" loading={busy} onClick={submit}>Salir del modo kiosco</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
