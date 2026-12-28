import { useState } from 'react'
import { Alert, AlertDescription, Card, CardContent, CardHeader, CardTitle, CardDescription, Button, ErrorState, Skeleton, Separator, TextField, SwitchField, SwatchField } from '@runly/ui'
import { usePosSettings, useUpdatePosSettings, usePosOutlets } from '../hooks/usePosSettings'
import { settingsPatch } from '../lib/posSettings.js'
import { MODE_LABELS } from './modes.js'
import { ModeTiles } from '../retail/components/PosQuickSetup.jsx'

// The operating screens' default AirFlow plum (@runly/pos-ui erp.css) first, then common brand colors (the POS orange among them).
const POS_DEFAULT_ACCENT = '#A21CAF'
const POS_ACCENT_SWATCHES = [POS_DEFAULT_ACCENT, '#F5411E', '#E11D48', '#D97706', '#16A34A', '#008C8C', '#4F46E5', '#7C3AED', '#0F172A']
const HEAD = {
  general: ['Tu negocio', 'Cómo vendes decide qué pantallas aparecen en el punto de venta.'],
  look: ['Apariencia', 'El color de los botones y de lo que está seleccionado.'],
  advanced: ['Impuestos', 'Se aplican a lo que vendes en mesas y mostrador.'],
}

// part: 'general' (business mode, tips, appointments), 'look' (accent) or 'advanced' (default tax rate).
export default function GeneralTab({ part = 'general' }) {
  const { data: settings, isLoading, isError, error, refetch } = usePosSettings()
  const { data: outlets = [] } = usePosOutlets()
  const update = useUpdatePosSettings()
  const [mode, setMode] = useState(null)
  const [tipsEnabled, setTipsEnabled] = useState(null)
  const [taxRate, setTaxRate] = useState(null)
  const [appointments, setAppointments] = useState(null)
  const [accent, setAccent] = useState(null)

  const currentMode = mode ?? settings?.mode ?? ''
  const currentTips = tipsEnabled ?? settings?.tipsEnabled ?? false
  const currentTaxRate = taxRate ?? (settings?.defaultTaxRate == null ? '' : String(settings.defaultTaxRate))
  const currentAccent = accent ?? settings?.accentColor ?? ''
  // Saving a mode applies it to every outlet, but each one can change later: say which ones differ.
  const different = settings?.mode ? outlets.filter((o) => o.enabled !== false && o.mode && o.mode !== settings.mode) : []
  let patch = {}, validationError = null
  try { patch = settingsPatch(part === 'look' ? 'general' : part, {mode,tipsEnabled,taxRate,appointmentsEnabled:appointments,accentColor:accent}) } catch (e) { validationError = e.message }

  if (isLoading) return <Skeleton className="h-48" aria-label="Cargando configuración" />
  if (isError) return <ErrorState title="No se pudo cargar la configuración" description={error?.message} onRetry={refetch} />

  return (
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
        {part === 'look' && (
        <div className="flex flex-col gap-3">
          <SwatchField
            id="pos-accent"
            label="Color de la caja"
            hint="Botones y acentos de todo el punto de venta y de las cajas abiertas por enlace."
            value={currentAccent || POS_DEFAULT_ACCENT}
            onChange={setAccent}
            swatches={POS_ACCENT_SWATCHES}
            disabled={update.isPending}
          />
          <div className="flex flex-wrap items-end gap-3">
            <TextField
              id="pos-accent-hex"
              label="Color personalizado"
              value={currentAccent}
              onChange={(e) => setAccent(e.target.value)}
              placeholder={POS_DEFAULT_ACCENT}
              maxLength={7}
              className="w-40"
            />
            {currentAccent && <Button variant="outline" onClick={() => setAccent('')} disabled={update.isPending}>Usar el color predeterminado</Button>}
          </div>
        </div>
        )}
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
            onClick={() => update.mutate(patch, {onSuccess:()=>{setMode(null);setTipsEnabled(null);setTaxRate(null);setAppointments(null);setAccent(null)}})}
            disabled={update.isPending || Boolean(validationError) || !Object.keys(patch).length}
          >
            {update.isPending ? 'Guardando...' : 'Guardar cambios'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
