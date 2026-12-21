import { Eye } from 'lucide-react'
import { paletteOf } from '../../../website/siteTheme.js'

const FALLBACK = { primary: '#6366f1', secondary: '#64748b', accent: '#f59e0b', background: '#ffffff', surface: '#f8fafc', text: '#111827', muted: '#6b7280', border: '#e2e8f0' }

// Sample of the theme painted with the unsaved edits. It uses placeholder content; the real pages open through `realPreview`.
export function ThemePreviewCard({ tokens = {}, typography = {}, isDirty, realPreview = null }) {
  // One palette from either theme shape (builder tokens.color or flat keys), the same mapping the renderer uses.
  const p = paletteOf(tokens, {})
  const t = { ...FALLBACK, primary: p.primary ?? FALLBACK.primary, secondary: p.fg ?? p.secondary ?? FALLBACK.secondary, accent: p.accent ?? FALLBACK.accent, background: p.bg ?? p.background ?? FALLBACK.background, surface: p.surface ?? p.bg ?? p.background ?? FALLBACK.surface, text: p.fg ?? p.text ?? FALLBACK.text, muted: p.muted ?? FALLBACK.muted, border: p.border ?? FALLBACK.border }
  // Builder themes keep their families in tokens.font (what the renderer reads); older themes in typography.
  const heading = { fontFamily: tokens.font?.heading ?? typography.headingFont, fontWeight: typography.headingWeight }
  const body = { fontFamily: tokens.font?.sans ?? tokens.font?.body ?? typography.bodyFont }
  const swatches = [['primary', 'Principal'], ['accent', 'Acento'], ['background', 'Fondo'], ['surface', 'Superficie'], ['text', 'Texto'], ['muted', 'Atenuado']]

  return (
    <section aria-label="Vista previa del tema" className="overflow-hidden rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] lg:sticky lg:top-6">
      <div className="flex items-center justify-between gap-2 border-b border-[hsl(var(--border))] px-4 py-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Eye className="h-4 w-4 text-[hsl(var(--muted-foreground))]" aria-hidden />Muestra del tema</h3>
        <span className="text-xs text-[hsl(var(--muted-foreground))]">{isDirty ? 'Cambios sin guardar' : 'Tema guardado'}</span>
      </div>
      <div className="p-4">
        <div className="overflow-hidden rounded-xl border shadow-sm" style={{ background: t.background, color: t.text, borderColor: t.border, ...body }} aria-hidden>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-4 py-3" style={{ borderColor: t.border }}>
            <span className="text-sm" style={{ ...heading, color: t.primary }}>Tu marca</span>
            <span className="flex gap-3 text-xs" style={{ color: t.muted }}><span>Inicio</span><span>Servicios</span><span>Contacto</span></span>
          </div>
          <div className="space-y-3 px-4 py-6">
            <p className="text-2xl leading-tight" style={heading}>Un título que llama la atención</p>
            <p className="text-sm" style={{ color: t.muted }}>Así se verán los textos de tu sitio con los colores y fuentes elegidos.</p>
            <div className="flex flex-wrap gap-2">
              <span className="rounded-md px-3 py-1.5 text-xs font-semibold" style={{ background: t.primary, color: t.background }}>Botón principal</span>
              <span className="rounded-md border px-3 py-1.5 text-xs font-semibold" style={{ borderColor: t.secondary, color: t.secondary }}>Secundario</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 px-4 pb-4">
            {['Producto', 'Servicio'].map((label, i) => (
              <div key={label} className="rounded-lg border p-3" style={{ background: t.surface, borderColor: t.border }}>
                <span className="mb-2 block h-1.5 w-8 rounded-full" style={{ background: i ? t.accent : t.primary }} />
                <p className="text-xs" style={heading}>{label}</p>
                <p className="text-[11px]" style={{ color: t.muted }}>Descripción breve</p>
              </div>
            ))}
          </div>
        </div>
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Paleta">
          {swatches.map(([key, label]) => (
            <li key={key} title={label} className="inline-flex items-center gap-1.5 rounded-full border border-[hsl(var(--border))] py-0.5 pl-0.5 pr-2 text-[11px] font-mono text-[hsl(var(--muted-foreground))]">
              <span className="h-4 w-4 rounded-full border border-black/10" style={{ background: t[key] }} aria-hidden /><span className="font-sans">{label}</span>{t[key]}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">Es una muestra con contenido de ejemplo, no las páginas de tu sitio.</p>
        {realPreview && <div className="mt-3">{realPreview}</div>}
      </div>
    </section>
  )
}
