import { useRef, useState } from 'react'
import { ImageDown } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@runly/ui'
import { POS_CARD } from '../components/PosListPage.jsx'

const slug = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

async function downloadCard(node, name) {
  const { domToBlob } = await import('modern-screenshot')
  const blob = await domToBlob(node, { scale: 2, backgroundColor: getComputedStyle(node).backgroundColor, filter: (el) => !(el instanceof Element && el.hasAttribute('data-no-image')) })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = `${name}.png`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// One chart with its title, what it covers and a button that saves it as an image, exactly as it is on screen.
export default function ChartCard({ title, subtitle, period, legend, children }) {
  const ref = useRef(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await downloadCard(ref.current, `${slug(title)}-${slug(period)}`) } catch { toast.error('No se pudo guardar la imagen. Inténtalo de nuevo.') } finally { setBusy(false) }
  }
  return (
    <section ref={ref} aria-label={title} className={`min-w-0 break-inside-avoid p-4 sm:p-5 ${POS_CARD}`}>
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-[hsl(var(--foreground))]">{title}</h2>
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{[period, subtitle].filter(Boolean).join(' · ')}</p>
        </div>
        <Button data-no-image type="button" variant="ghost" size="sm" className="shrink-0 print:hidden" disabled={busy} onClick={save} aria-label={`Guardar la gráfica ${title} como imagen`} title="Guardar como imagen">
          <ImageDown className="h-4 w-4" aria-hidden="true" /><span className="max-sm:sr-only">Imagen</span>
        </Button>
      </header>
      {legend ? <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[hsl(var(--foreground))]">{legend.map((l) => <li key={l.label} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: l.color }} aria-hidden="true" />{l.label}</li>)}</ul> : null}
      {children}
    </section>
  )
}
