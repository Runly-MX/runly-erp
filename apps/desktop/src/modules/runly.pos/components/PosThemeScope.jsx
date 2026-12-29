import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import { Button, cn, useViewMode } from '@runly/ui'
import { deriveBrandVars } from '../../../lib/brandTheme.js'
import { usePosSettings } from '../hooks/usePosSettings'
import PosDeviceLinksDialog from './PosDeviceLinksDialog.jsx'
import '../pos-theme.css'

// The POS look (AirFlow palette, radii, tabular numerals, light and dark) goes on <body>, so dialogs, menus and toasts
// portaled outside a screen keep it too. The counter lets the frame and a screen ask for it at the same time.
let users = 0
function useBodyTheme(accent) {
  const style = useMemo(() => accentVars(accent), [accent])
  useEffect(() => {
    const body = document.body
    users += 1
    body.classList.add('pos-theme')
    Object.entries(style ?? {}).forEach(([k, v]) => body.style.setProperty(k, v))
    return () => {
      users -= 1
      Object.keys(style ?? {}).forEach((k) => body.style.removeProperty(k))
      if (!users) body.classList.remove('pos-theme')
    }
  }, [style])
  return style
}

// Every POS section inside a shell: the accent is the company's own (Administración > General) or the POS one.
export function usePosTheme() {
  const { data: settings } = usePosSettings()
  useBodyTheme(settings?.accentColor ?? null)
}

// The register opened by link has no shell around it: it brings the look itself.
export default function PosThemeScope({ className, accent = null, children }) {
  const style = useBodyTheme(accent)
  return <div className={cn('pos-theme flex h-full min-h-0 flex-col', className)} style={style ?? undefined}>{children}</div>
}

const PosViewContext = createContext(null)
// null on the register opened by link (it is already a screen of its own).
export const usePosView = () => useContext(PosViewContext)

// Operating screens (Caja, Mesas, Cocina): full height, full screen on demand and the registers opened by link.
export function PosOperatingScope({ children }) {
  const { isFullscreen, setMode } = useViewMode('clean')
  const [linksOpen, setLinksOpen] = useState(false)
  const value = useMemo(() => ({ isFullscreen, toggle: () => setMode(isFullscreen ? 'clean' : 'fullscreen'), openLinks: () => setLinksOpen(true) }), [isFullscreen, setMode])
  return (
    <PosViewContext.Provider value={value}>
      <div className="flex h-full min-h-0 flex-col">{children}</div>
      <PosDeviceLinksDialog open={linksOpen} onOpenChange={setLinksOpen} />
    </PosViewContext.Provider>
  )
}

export function PosViewToggle() {
  const view = usePosView()
  if (!view || !document.documentElement.requestFullscreen) return null
  const Icon = view.isFullscreen ? Minimize2 : Maximize2
  const label = view.isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'
  return (
    <Button variant="outline" size="lg" className="h-11 w-11 shrink-0 px-0 max-sm:hidden" onClick={view.toggle} aria-label={label} title={label}>
      <Icon className="h-5 w-5" aria-hidden="true" />
    </Button>
  )
}

// pos-theme.css reads these and falls back to the blue when they are unset.
export function accentVars(accent) {
  const vars = accent ? deriveBrandVars(accent, { strictContrast: true }) : null
  if (!vars) return null
  return {
    '--pos-accent': vars['--brand-primary'],
    '--pos-accent-hover': vars['--brand-primary-hover'],
    '--pos-accent-foreground': vars['--brand-primary-foreground'],
    '--pos-accent-text': vars['--brand-primary-text'],
    '--pos-accent-on-dark': vars['--brand-primary-on-dark'],
    '--pos-accent-ring': vars['--ring'],
    '--pos-accent-soft': `color-mix(in srgb, ${vars['--brand-primary']} 11%, white)`,
    '--pos-accent-soft-dark': `color-mix(in srgb, ${vars['--brand-primary']} 30%, #1a242e)`,
  }
}
