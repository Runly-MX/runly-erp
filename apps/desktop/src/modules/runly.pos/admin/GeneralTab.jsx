import { useState } from 'react'
import { Alert, AlertDescription, Card, CardContent, CardHeader, CardTitle, CardDescription, Button, ErrorState, Skeleton, Separator, TextField, SwitchField } from '@runly/ui'
import { usePosSettings, useUpdatePosSettings, usePosOutlets } from '../hooks/usePosSettings'
import { CompanyDeletionPanel } from '../../../company/CompanyDeletionPanel.jsx'
import { settingsPatch } from '../lib/posSettings.js'
import { MODE_LABELS } from './modes.js'
import { ModeTiles } from '../retail/components/PosQuickSetup.jsx'

const HEAD = {
  general: ['Tu negocio', 'Cómo vendes decide qué pantallas aparecen en el punto de venta.'],
  advanced: ['Impuestos', 'Se aplican a lo que vendes en mesas y mostrador.'],
}

// part: 'general' (business mode, tips, appointments) or 'advanced' (default tax rate).
export default function GeneralTab({ part = 'general' }) {
  const { data: settings, isLoading, isError, error, refetch } = usePosSettings()
  const { data: outlets = [] } = usePosOutlets()
  const update = useUpdatePosSettings()
  const [mode, setMode] = useState(null)
  const [tipsEnabled, setTipsEnabled] = useState(null)
  const [taxRate, setTaxRate] = useState(null)
  const [appointments, setAppointments] = useState(null)

  const currentMode = mode ?? settings?.mode ?? ''
  const currentTips = tipsEnabled ?? settings?.tipsEnabled ?? false
  const currentTaxRate = taxRate ?? (settings?.defaultTaxRate == null ? '' : String(settings.defaultTaxRate))
  // Saving a mode applies it to every outlet, but each one can change later: say which ones differ.
  const different = settings?.mode ? outlets.filter((o) => o.enabled !== false && o.mode && o.mode !== settings.mode) : []
  let patch = {}, validationError = null
  try { patch = settingsPatch(part, {mode,tipsEnabled,taxRate,appointmentsEnabled:appointments}) } catch (e) { validationError = e.message }

  if (isLoading) return <Skeleton className="h-48" aria-label="Cargando configuración" />
  if (isError) return <ErrorState title="No se pudo cargar la configuración" description={error?.message} onRetry={refetch} />

  return (
    <div className="flex flex-col gap-6">
    <Card>
      <CardHeader>
        <CardTitle>{HEAD[part][0]}</CardTitle>
        <CardDescription>{HEAD[part][1]}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {part === 'general' && (<>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-[hsl(var(--foreground))]">Cómo vendes</p>
          <ModeTiles value={currentMode} onChange={setMode} disabled={update.isPending} />
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Se aplica a todas las sucursales. Tienda oculta Mesas, Reservas y Cocina.</p>
          {different.length > 0 && (
            <Alert variant="warning">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>No todas venden igual. {different.map((o) => `${o.name}: ${MODE_LABELS[o.mode] ?? o.mode}`).join(' · ')}.</span>
                <Button variant="outline" size="sm" disabled={update.isPending} onClick={() => update.mutate({ mode: settings.mode })}>Usar {MODE_LABELS[settings.mode] ?? settings.mode} en todas</Button>
              </AlertDescription>
            </Alert>
          )}
        </div>
        <Separator />
        {(currentMode !== 'RETAIL' || currentTips) && <SwitchField touchTarget
          id="tips-enabled"
          label="Propinas habilitadas"
          description="Permite que los operadores registren propinas al momento del cobro."
          checked={currentTips}
          onChange={setTipsEnabled}
        />}
        <SwitchField touchTarget
          id="appointments-enabled"
          label="Citas"
          description="Agenda citas con cliente y servicios, y cóbralas desde la caja. Se ven también en el calendario."
          checked={appointments ?? settings?.appointmentsEnabled ?? false}
          onChange={setAppointments}
        />
        </>)}
        {part === 'advanced' && (
        <TextField
          label="Tasa de impuesto (%)"
          type="number"
          min={0}
          max={100}
          step={0.01}
          value={currentTaxRate}
          onChange={(e) => setTaxRate(e.target.value)}
          placeholder="0"
          hint="Por ejemplo 16. Usa 0 si no cobras IVA."
        />
        )}
        {validationError && <p role="alert" className="text-sm text-destructive">{validationError}</p>}
        <div className="flex justify-end">
          <Button
            onClick={() => update.mutate(patch, {onSuccess:()=>{setMode(null);setTipsEnabled(null);setTaxRate(null);setAppointments(null)}})}
            disabled={update.isPending || Boolean(validationError) || !Object.keys(patch).length}
          >
            {update.isPending ? 'Guardando...' : 'Guardar cambios'}
          </Button>
        </div>
      </CardContent>
    </Card>
    {/* Deleting the business itself: 72 hours to recover it, only for whoever administers the company. */}
    {part === 'general' && <CompanyDeletionPanel />}
    </div>
  )
}
